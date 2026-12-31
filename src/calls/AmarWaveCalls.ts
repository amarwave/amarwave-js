import type * as Engine from './engine';
import { Call, getTracks } from './Call';
import { Emitter } from './Emitter';
import { CallsError, type AmarWaveClient, type CallsConfig, type CallView, type Pass, type StartOptions } from './types';

const TIMEOUT = 20_000;

interface Answer {
  call:  CallView;
  pass?: Pass | null;
}

export interface CallsEvents {
  /** Somebody calls. Answer with `call.accept()` or `call.reject()`. */
  incoming: [Call];
}

/**
 * Audio and video calls, for two people or a group.
 *
 * The user must be signed in on the AmarWave connection, because the calls come
 * in on the user's own channel.
 *
 * @example
 * const aw = new AmarWave({ appKey: 'YOUR_APP_KEY' });
 * aw.signin();
 * const calls = new AmarWaveCalls(aw, { authEndpoint: '/call/auth' });
 *
 * calls.on('incoming', (call) => { ... });
 * const call = await calls.start(['karim'], { video: true });
 */
export class AmarWaveCalls extends Emitter<CallsEvents> {
  /** The call that rings or runs in this tab. */
  current: Call | null = null;

  private _starting = false;
  /** News of calls that `start()` does not know yet, as an answer can be faster. */
  private _early: CallView[] = [];

  constructor(private _aw: AmarWaveClient, private _config: CallsConfig = {}) {
    super();
    if (typeof _aw?.apiUrl !== 'string') throw new CallsError('AmarWaveCalls needs the client of amarwave-js 2.8 or newer');
    _aw.user.bind('aw-call', (view: CallView) => this._news(view));
    _aw.user.bind('signed_in', () => { void this.current?._refresh(); });
  }

  /** Can this browser make calls? Also `false` on a page without HTTPS. */
  static isSupported(): boolean {
    return typeof RTCPeerConnection !== 'undefined' && !!globalThis.navigator?.mediaDevices?.getUserMedia;
  }

  /**
   * Call one user or a group. Asks for the microphone, and the camera in a video
   * call, before anybody rings. When everybody is busy, the call is `ended` at once.
   */
  async start(to: string | number | (string | number)[], options: StartOptions = {}): Promise<Call> {
    const me = this._aw.user.id;
    if (!me) throw new CallsError('Sign in first: aw.signin()');
    if (this._starting || this.current) throw new CallsError('There is a call already');
    this._starting = true;
    this._early = [];
    try {
      const video = options.video === true;
      const lk = await this._livekit();
      const tracks = await getTracks(lk, video, options.tracks);
      try {
        const { call: view, pass } = await this._order([to].flat(), video);
        const call = new Call(this, view, me, 'connecting');
        if (view.ended || !pass) {
          tracks.forEach((t) => t.stop());
          call._end(view.ended ?? 'ended');
          return call;
        }
        this.current = call;
        this._early.filter((v) => v.id === call.id).forEach((v) => call._apply(v));
        if (call.state === 'ended') tracks.forEach((t) => t.stop());
        else void call._join(lk, pass, tracks);
        return call;
      } catch (e) {
        tracks.forEach((t) => t.stop());
        throw e;
      }
    } finally {
      this._starting = false;
      this._early = [];
    }
  }

  private _news(view: CallView): void {
    const me = this._aw.user.id;
    if (!me) return;
    if (this.current?.id === view.id) return this.current._apply(view);
    if (this._starting) this._early.push(view);
    // In another call AmarWave does not ring. An old call of this tab may still be open here.
    if (view.ended || view.people[me] !== 'ringing' || this.current) return;
    this.current = new Call(this, view, me, 'incoming');
    void this._livekit().catch(() => { /* accept() tries again */ });
    this._emit('incoming', this.current);
  }

  /** @internal */
  _over(call: Call): void {
    if (this.current === call) this.current = null;
  }

  /** @internal The big part, loaded only when there is a call. */
  _livekit(): Promise<typeof Engine> {
    return import('./engine');
  }

  /** @internal Asks the customer's server, then AmarWave rings. */
  async _order(to: (string | number)[], video: boolean, callId?: string): Promise<Answer> {
    const signed = await send(this._config.authEndpoint ?? '/call/auth',
      { to: to.map(String), video, ...(callId ? { call_id: callId } : {}) }, this._config.auth?.headers);
    if (!signed?.auth || !signed?.call) throw new CallsError('Your server did not answer with authorizeCall()');
    return this._post('', { auth: signed.auth, call: signed.call });
  }

  /** @internal */
  async _post(path: string, body: Record<string, unknown>): Promise<Answer> {
    return (await send(`${this._aw.apiUrl}/api/v1/calls${path}`, body)).data;
  }
}

async function send(url: string, body: unknown, headers?: Record<string, string>): Promise<any> {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), TIMEOUT);
  try {
    const res = await fetch(url, {
      method: 'POST', signal: abort.signal, body: JSON.stringify(body),
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...headers },
    });
    const answer = await res.json().catch(() => null);
    if (!res.ok) throw new CallsError(String(answer?.message || answer?.error || `The server answered ${res.status}`), res.status);
    return answer;
  } catch (e) {
    if (e instanceof CallsError) throw e;
    throw new CallsError(abort.signal.aborted ? 'The server does not answer' : 'The server cannot be reached');
  } finally {
    clearTimeout(timer);
  }
}
