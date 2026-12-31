/**
 * A connection over normal HTTPS requests, for networks that block WebSocket.
 * It is used like a WebSocket: one request waits for messages, then the next one.
 */

const RECEIVE_TIMEOUT = 35000; // the server answers after 20 seconds at the latest
const GIVE_UP_AFTER   = 20000; // the server forgets a client that does not ask for 30 seconds
const MAX_SEND        = 200000;

/** How long the package does not try WebSocket first, after it was blocked. */
export const BLOCKED_FOR = 3600000;
const blocked: Record<string, number> = {}; // host → until when

function storage(): Storage | undefined {
  try { return (globalThis as { window?: Window }).window?.localStorage; } catch { return undefined; } // not allowed
}

/** Whether this network blocked WebSocket a short time ago, also on an earlier page. */
export function isBlocked(host: string): boolean {
  let until = blocked[host] ?? 0;
  try { until = Math.max(until, Number(storage()?.getItem(`amarwave-blocked-${host}`) ?? 0)); } catch { /* not needed */ }
  return until > Date.now() && until <= Date.now() + BLOCKED_FOR;
}

export function setBlocked(host: string, is: boolean): void {
  const key = `amarwave-blocked-${host}`;
  blocked[host] = is ? Date.now() + BLOCKED_FOR : 0;
  try {
    if (is) storage()?.setItem(key, String(blocked[host]));
    else storage()?.removeItem(key);
  } catch { /* not needed */ }
}

interface Answer {
  session?: string;
  n: number;
  messages: unknown[];
  closed?: number;
}

/** The server said no, or the connection has ended there. Asking again would not help. */
class Refused extends Error {}

export class PollSocket {
  readyState: number = 0; // CONNECTING, then 1 OPEN, then 3 CLOSED, like a WebSocket

  onopen:    (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  /** The server answered, without a message. */
  onalive:   (() => void) | null = null;
  onerror:   ((e: Error) => void) | null = null;
  onclose:   ((e: { code?: number }) => void) | null = null;

  private _url:      string;
  private _session:  string = '';
  private _n:        number = 0;
  private _queue:    string[] = [];
  private _sending:  boolean = false;
  private _requests: Set<AbortController> = new Set();
  private _hidden:   () => void = () => this._ended();

  /** `wsURL` is the address of the WebSocket. */
  constructor(wsURL: string, openTimeout: number) {
    const [path, query] = wsURL.replace(/^ws/, 'http').split('?');
    this._url = `${path}/poll/`;
    void this._run(`open?${query}`, openTimeout);
  }

  send(message: string): void {
    this._queue.push(message);
    if (!this._sending) void this._flush();
  }

  close(): void {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this._requests.forEach((r) => r.abort());
    const target = globalThis as Partial<Pick<Window, 'removeEventListener'>>;
    target.removeEventListener?.('pagehide', this._hidden);
    if (this._session) this._post('close', this._body(), 5000, true).catch(() => {});
  }

  private async _run(open: string, openTimeout: number): Promise<void> {
    try {
      const first = await this._ask(open, '', openTimeout);
      if (!first.session) throw new Error('Invalid answer');
      this._session = first.session;
      if (this.readyState === 3) { this._post('close', this._body(), 5000, true).catch(() => {}); return; }
      this.readyState = 1;
      const target = globalThis as Partial<Pick<Window, 'addEventListener'>>;
      target.addEventListener?.('pagehide', this._hidden);
      this.onopen?.();
      this._take(first);
    } catch (e) {
      if (this.readyState === 3) return;
      this.onerror?.(e as Error);
      this._ended();
      return;
    }

    for (let failing = 0; this.readyState === 1;) {
      try {
        const answer = await this._ask('receive', this._body(`"n":${this._n}`), RECEIVE_TIMEOUT);
        failing = 0;
        this._take(answer);
      } catch (e) {
        failing ||= Date.now();
        if (e instanceof Refused || Date.now() - failing > GIVE_UP_AFTER) this._ended();
        else await new Promise((resolve) => setTimeout(resolve, 1000));
      }
    }
  }

  private _take(answer: Answer): void {
    this._n = answer.n; // confirmed with the next request
    if (answer.messages.length === 0 && this.readyState === 1) this.onalive?.();
    for (const message of answer.messages) {
      if (this.readyState !== 1) return;
      this.onmessage?.({ data: JSON.stringify(message) });
    }
    if (answer.closed) this._ended(answer.closed);
  }

  /** One request at a time, so that the messages arrive in order. */
  private async _flush(): Promise<void> {
    this._sending = true;
    try {
      while (this.readyState === 1) {
        await null; // what is sent in the same moment goes together
        let count = 0;
        for (let size = 0; count < this._queue.length; count++) {
          size += this._queue[count]!.length;
          if (count > 0 && size > MAX_SEND) break;
        }
        if (count === 0) break;
        await this._post('send', this._body(`"messages":[${this._queue.splice(0, count).join(',')}]`), 15000);
      }
    } catch {
      this._ended(); // nobody knows whether it arrived: start again
    } finally {
      this._sending = false;
    }
  }

  private _body(rest?: string): string {
    return `{"session":${JSON.stringify(this._session)}${rest ? `,${rest}` : ''}}`;
  }

  private async _ask(action: string, body: string, timeout: number): Promise<Answer> {
    const answer = JSON.parse(await this._post(action, body, timeout)) as Answer; // not JSON: a login page
    if (typeof answer?.n !== 'number' || !Array.isArray(answer.messages)) throw new Error('Invalid answer');
    return answer;
  }

  private async _post(action: string, body: string, timeout: number, keepalive = false): Promise<string> {
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), timeout);
    if (!keepalive) this._requests.add(abort);
    try {
      // Text needs no extra request to ask for permission (CORS).
      const res = await fetch(this._url + action, {
        method: 'POST', headers: { 'Content-Type': 'text/plain' }, body, keepalive, signal: abort.signal,
      });
      const text = await res.text();
      if (res.ok) return text;
      let reason = '';
      try { reason = (JSON.parse(text) as { error?: string }).error ?? ''; } catch { /* not from us */ }
      const error = `Connection refused: ${reason || res.status}`;
      throw reason && res.status < 500 ? new Refused(error) : new Error(error);
    } finally {
      clearTimeout(timer);
      this._requests.delete(abort);
    }
  }

  private _ended(code?: number): void {
    if (this.readyState === 3) return;
    this.close();
    this.onclose?.({ code });
  }
}
