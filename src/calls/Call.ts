import type * as LiveKit from 'livekit-client';
import type * as Engine from './engine';
import type { AmarWaveCalls } from './AmarWaveCalls';
import { Emitter } from './Emitter';
import { Tiles, type ShowOptions } from './Tiles';
import { CallsError, type CallState, type CallView, type MediaOptions, type Pass, type PersonState } from './types';

/** Without network for so long, the call is over. */
const GIVE_UP = 30_000;
/** AmarWave ends a ring after 45 seconds. This is for when that news never arrives. */
const RING = 55_000;
/** After the media server closed the connection, so long for the news why. */
const WHY = 3_000;

export interface CallEvents {
  /** `state` changed. */
  state: [CallState];
  /** Somebody rings, joined, left, or the call changed to video. See `people` and `video`. */
  people: [Record<string, PersonState>];
  /** The picture or microphone of a user changed. See `videoOf()` and `isMuted()`. */
  media: [userId: string];
  /** The users who speak now. */
  speaking: [userIds: string[]];
  /** The browser blocks the sound until a click. Call `startSound()` in one. */
  'sound-blocked': [];
  /** The call is over. Also sent to listeners that come too late. */
  ended: [reason: string];
}

/**
 * One call. You get it from `calls.start()` or from the event `incoming`.
 *
 * @example
 * call.showIn('#videos');
 * call.on('ended', (reason) => console.log(reason));
 * hangUpButton.onclick = () => call.hangUp();
 */
export class Call extends Emitter<CallEvents> {
  readonly id: string;
  /** The user who started the call. */
  readonly from: string;
  /** Is this a video call? A call with sound only can change to video. */
  video: boolean;
  state: CallState;
  /** Everybody who was called, with where they are. */
  people: Record<string, PersonState>;
  /** Why the call ended: `hung up`, `rejected`, `busy`, `no answer`, `cancelled`, `ended`, `removed`, `connection lost`, ... */
  endReason: string | null = null;

  private _version: number;
  private _key: string;
  private _room: LiveKit.Room | null = null;
  private _lk: typeof Engine | null = null;
  private _own: LiveKit.LocalTrack[] = [];
  private _videos = new Map<string, HTMLVideoElement>();
  private _sounds = new Set<HTMLMediaElement>();
  private _tiles: Tiles | null = null;
  private _timer: ReturnType<typeof setTimeout> | undefined;
  private _accepting = false;

  /** @internal */
  constructor(private _calls: AmarWaveCalls, view: CallView, readonly me: string, state: CallState) {
    super();
    this.id = view.id;
    this.from = view.by;
    this.video = view.video;
    this.people = view.people;
    this.state = state;
    this._version = view.version;
    this._key = view.key ?? '';
    if (state === 'incoming') this._timer = setTimeout(() => this._end('missed'), RING);
  }

  override on<K extends keyof CallEvents>(event: K, fn: (...args: CallEvents[K]) => void): this {
    super.on(event, fn);
    if (event === 'ended' && this.state === 'ended') {
      queueMicrotask(() => (fn as (reason: string) => void)(this.endReason!));
    }
    return this;
  }

  // ─── Answer and leave ──────────────────────────────────────────────────────

  /** Answer. Asks for the microphone, and the camera in a video call, first. */
  async accept(options: MediaOptions = {}): Promise<void> {
    if (this.state !== 'incoming' || this._accepting) throw new CallsError('This call is not ringing');
    this._accepting = true;
    try {
      const lk = await this._calls._livekit();
      const tracks = await getTracks(lk, this.video, options.tracks);
      try {
        // It may have ended while the browser asked for the camera.
        if ((this.state as CallState) !== 'incoming') throw new CallsError('This call is over');
        const { call, pass } = await this._do('accept');
        if ((this.state as CallState) !== 'ended') this._set('connecting');
        this._apply(call);
        if ((this.state as CallState) === 'ended') throw new CallsError('This call is over');
        void this._join(lk, pass!, tracks);
      } catch (e) {
        tracks.forEach((t) => t.stop());
        throw e;
      }
    } finally {
      this._accepting = false;
    }
  }

  /** Do not answer. */
  async reject(): Promise<void> {
    if (this.state !== 'incoming') return;
    this._end('rejected');
    await this._do('reject').catch(ignoreOver);
  }

  /** Leave the call. It goes on when two others are still in it. */
  async hangUp(): Promise<void> {
    if (this.state === 'incoming') return this.reject();
    if (this.state === 'ended') return;
    this._end('hung up');
    await this._do('leave').catch(ignoreOver);
  }

  // ─── Microphone and camera ─────────────────────────────────────────────────

  mute(): Promise<void> { return this._setMicrophone(false); }
  unmute(): Promise<void> { return this._setMicrophone(true); }
  get muted(): boolean { return this.isMuted(this.me); }

  cameraOff(): Promise<void> { return this._setCamera(false); }

  /** Only in a video call. See `changeToVideo()`. */
  async cameraOn(options: MediaOptions = {}): Promise<void> {
    if (!this.video) throw new CallsError('This is an audio call. Use changeToVideo().');
    await this._setCamera(true, options.tracks);
  }

  get cameraIsOn(): boolean {
    const pub = this._person(this.me)?.getTrackPublication(this._lk!.Track.Source.Camera);
    return !!pub && !pub.isMuted;
  }

  /** Make this a video call for everybody and turn on the own camera. The others turn on theirs with `cameraOn()`. */
  async changeToVideo(options: MediaOptions = {}): Promise<void> {
    this._need();
    if (!this.video) this._apply((await this._do('video')).call);
    await this.cameraOn(options);
  }

  private async _setMicrophone(on: boolean): Promise<void> {
    await this._need().localParticipant.setMicrophoneEnabled(on);
  }

  private async _setCamera(on: boolean, own?: MediaStreamTrack[]): Promise<void> {
    const room = this._need();
    const me = room.localParticipant;
    const Source = this._lk!.Track.Source;
    if (!on || me.getTrackPublication(Source.Camera)) {
      await me.setCameraEnabled(on);
      return;
    }
    // The permission comes from the media server, a moment after the change to video.
    const allowed = () => { const s = me.permissions?.canPublishSources ?? []; return s.length === 0 || s.includes(1); };
    for (let i = 0; !allowed() && i < 50; i++) await new Promise((r) => setTimeout(r, 100));
    const [track] = await getTracks(this._lk!, true, own, false);
    if (!track) throw new CallsError('No camera');
    if (this._room !== room) return track.stop();
    this._own.push(track);
    await me.publishTrack(track);
  }

  // ─── Others ────────────────────────────────────────────────────────────────

  /** Ring more users. Your server is asked first, as for a new call. */
  async add(to: string | number | (string | number)[]): Promise<void> {
    this._need();
    const { call } = await this._calls._order([to].flat(), this.video, this.id);
    this._apply(call);
  }

  /** Mute somebody, who can unmute again. Only for the user who started the call. */
  async muteUser(userId: string | number): Promise<void> {
    await this._do('mute', { who: String(userId) });
  }

  /** Take somebody out of the call, or stop ringing. Only for the user who started the call. */
  async removeUser(userId: string | number): Promise<void> {
    this._apply((await this._do('remove', { who: String(userId) })).call);
  }

  /** End the call for everybody. Only for the user who started it. */
  async endForAll(): Promise<void> {
    this._apply((await this._do('end')).call);
  }

  // ─── Picture and sound ─────────────────────────────────────────────────────

  /**
   * Show everybody as a grid in an element, and keep it up to date. The sound
   * does not need this. For a design of your own use `videoOf()`.
   */
  showIn(element: string | HTMLElement, options: ShowOptions = {}): this {
    const box = typeof element === 'string' ? document.querySelector<HTMLElement>(element) : element;
    if (!box) throw new CallsError(`No element for ${String(element)}`);
    this._tiles?.remove();
    this._tiles = null;
    if (this.state !== 'ended') {
      this._tiles = new Tiles(this, box, options);
      this._tiles.update();
    }
    return this;
  }

  /** The `<video>` element of a user, or `null` without a picture. Put it anywhere on your page. */
  videoOf(userId: string): HTMLVideoElement | null {
    return this._videos.get(userId) ?? null;
  }

  /** Is this user connected without sound? */
  isMuted(userId: string): boolean {
    const pub = this._person(userId)?.getTrackPublication(this._lk!.Track.Source.Microphone);
    return !pub || pub.isMuted;
  }

  /** After `sound-blocked`: call this in a click. */
  async startSound(): Promise<void> {
    await this._room?.startAudio();
  }

  // ─── Inside ────────────────────────────────────────────────────────────────

  private _person(userId: string): LiveKit.Participant | undefined {
    return userId === this.me ? this._room?.localParticipant : this._room?.remoteParticipants.get(userId);
  }

  private _need(): LiveKit.Room {
    if (!this._room) throw new CallsError('You are not in this call');
    return this._room;
  }

  private _do(action: string, more?: Record<string, unknown>) {
    return this._calls._post(`/${this.id}/${action}`, { ...more, user_id: this.me, key: this._key });
  }

  /** @internal Takes over news of AmarWave. Older news than known is ignored. */
  _apply(view: CallView): void {
    if (this.state === 'ended' || (view.version <= this._version && !view.ended)) return;
    this._version = view.version;
    this._key = view.key || this._key;
    this.people = view.people;
    this.video = view.video;
    const mine = view.people[this.me];
    if (view.ended) return this._end(this.state === 'incoming' && mine === 'missed' ? 'missed' : view.ended);
    if (this.state === 'incoming') {
      if (mine === 'missed') return this._end('missed');
      if (mine !== 'ringing' && !this._accepting) return this._end('answered on another device');
    } else if (mine !== 'in') {
      return this._end(mine === 'removed' ? 'removed' : 'connection lost');
    }
    this._emit('people', this.people);
    this._tiles?.update();
  }

  /** @internal The connection to AmarWave is back: ask what happened in between. */
  async _refresh(): Promise<void> {
    if (this.state === 'ended' || this._accepting) return;
    try {
      this._apply((await this._do('state')).call);
    } catch (e) {
      if ((e as CallsError).status === 410) this._end(this.state === 'incoming' ? 'missed' : 'ended');
    }
  }

  private _set(state: CallState): void {
    if (this.state === state || this.state === 'ended') return;
    this.state = state;
    this._emit('state', state);
  }

  /** @internal */
  async _join(lk: typeof Engine, pass: Pass, tracks: LiveKit.LocalTrack[]): Promise<void> {
    clearTimeout(this._timer);
    this._lk = lk;
    this._own = tracks;
    const room = this._room = new lk.Room({ adaptiveStream: true, dynacast: true });
    const E = lk.RoomEvent;
    const news = (p: LiveKit.Participant) => { this._emit('media', p.identity); this._tiles?.update(); };
    room
      .on(E.TrackSubscribed, (track, _pub, p) => this._show(track, p))
      .on(E.TrackUnsubscribed, (track, _pub, p) => this._hide(track, p))
      .on(E.LocalTrackPublished, (pub, p) => { if (pub.videoTrack) this._show(pub.videoTrack, p); else news(p); })
      .on(E.TrackMuted, (_pub, p) => news(p))
      .on(E.TrackUnmuted, (_pub, p) => news(p))
      .on(E.ParticipantConnected, news)
      .on(E.ParticipantDisconnected, news)
      .on(E.ActiveSpeakersChanged, (list) => {
        const ids = list.map((p) => p.identity);
        this._emit('speaking', ids);
        this._tiles?.speaking(ids);
      })
      .on(E.AudioPlaybackStatusChanged, () => { if (!room.canPlaybackAudio) this._emit('sound-blocked'); })
      .on(E.SignalReconnecting, () => this._lost())
      .on(E.Reconnecting, () => this._lost())
      .on(E.Reconnected, () => { clearTimeout(this._timer); this._set('connected'); })
      .on(E.Disconnected, () => {
        if (this._room !== room || this.state === 'ended') return;
        // Mostly the call ended or this user was removed, and AmarWave says so in a moment.
        clearTimeout(this._timer);
        this._timer = setTimeout(() => this._giveUp('connection lost'), this.state === 'connecting' ? 0 : WHY);
      });
    try {
      await room.connect(pass.url, pass.token);
      for (const track of tracks) {
        if (this._room !== room) return;
        await room.localParticipant.publishTrack(track);
      }
      if (this._room !== room) return;
      clearTimeout(this._timer);
      this._set('connected');
      this._tiles?.update();
    } catch (e) {
      if (this._room !== room) return;
      console.warn('[AmarWave] call:', e);
      this._giveUp('could not connect');
    }
  }

  private _lost(): void {
    if (this.state !== 'connected') return;
    this._set('reconnecting');
    clearTimeout(this._timer);
    this._timer = setTimeout(() => this._giveUp('connection lost'), GIVE_UP);
  }

  private _giveUp(reason: string): void {
    if (this.state === 'ended') return;
    this._end(reason);
    void this._do('leave').catch(() => { /* AmarWave notices it by itself */ });
  }

  private _show(track: LiveKit.Track, p: LiveKit.Participant): void {
    const element = track.attach();
    if (track.kind === 'video') {
      const video = element as HTMLVideoElement;
      video.playsInline = true;
      if (p.identity === this.me) video.muted = true;
      this._videos.set(p.identity, video);
    } else {
      element.style.display = 'none';
      document.body.append(element);
      this._sounds.add(element);
    }
    this._emit('media', p.identity);
    this._tiles?.update();
  }

  private _hide(track: LiveKit.Track, p: LiveKit.Participant): void {
    for (const element of track.detach()) {
      element.remove();
      this._sounds.delete(element);
      if (this._videos.get(p.identity) === element) this._videos.delete(p.identity);
    }
    this._emit('media', p.identity);
    this._tiles?.update();
  }

  /** @internal */
  _end(reason: string): void {
    if (this.state === 'ended') return;
    clearTimeout(this._timer);
    const room = this._room;
    this._room = null;
    this._own.forEach((t) => t.stop());
    this._own = [];
    void room?.disconnect().catch(() => { /* gone anyway */ });
    this._videos.forEach((v) => v.remove());
    this._videos.clear();
    this._sounds.forEach((s) => s.remove());
    this._sounds.clear();
    this._tiles?.remove();
    this._tiles = null;
    this._calls._over(this);
    this.endReason = reason;
    this._set('ended');
    this._emit('ended', reason);
  }
}

function ignoreOver(e: CallsError): void {
  if (e.status !== 410) throw e;
}

/** The microphone, and with `video` the camera. The browser asks the user. */
export async function getTracks(
  lk: typeof Engine, video: boolean, own?: MediaStreamTrack[], audio = true,
): Promise<LiveKit.LocalTrack[]> {
  if (own) {
    const S = lk.Track.Source;
    return own.filter((t) => (t.kind === 'video' ? video : audio)).map((t) => {
      const track = t.kind === 'video' ? new lk.LocalVideoTrack(t, undefined, true) : new lk.LocalAudioTrack(t, undefined, true);
      track.source = t.kind === 'video' ? S.Camera : S.Microphone;
      track.stop = () => { /* the caller of the package stops it */ };
      return track;
    });
  }
  if (!globalThis.navigator?.mediaDevices?.getUserMedia) {
    throw new CallsError('The browser gives camera and microphone only to pages with HTTPS, or on localhost.');
  }
  try {
    return await lk.createLocalTracks({ audio, video: video ? { resolution: lk.VideoPresets.h540.resolution } : false });
  } catch (e) {
    const what = !audio ? 'camera' : video ? 'camera or microphone' : 'microphone';
    const { name } = e as Error;
    if (name === 'NotAllowedError' || name === 'SecurityError') throw new CallsError(`The ${what} is not allowed in this browser.`);
    if (name === 'NotFoundError') throw new CallsError(`No ${what} found.`);
    if (name === 'NotReadableError') throw new CallsError(`The ${what} is in use by another program.`);
    throw e;
  }
}
