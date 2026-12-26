import type { BeamsConfig, BeamsState } from './types';

/** Sends a request to /api/v1/beams/browser. @internal */
export type BeamsRequest = (path: string, body: Record<string, unknown>) => Promise<Response>;

interface Saved extends BeamsState {
  token:    string;
  endpoint: string;
  savedAt:  number;
}

interface ServerDevice {
  device_id: string;
  token?:    string;
  user_id:   string;
  interests: string[];
}

/** Known devices tell the server once a day that they still exist. */
const REFRESH_MS = 24 * 60 * 60 * 1000;

/** An error from Beams. `status` is the HTTP status, or 0 when there was no answer. */
export class BeamsError extends Error {
  constructor(message: string, readonly status: number = 0) {
    super(message);
    this.name = 'BeamsError';
  }
}

/**
 * Push notifications in the browser. They arrive also when the page is closed.
 *
 * @example
 * const beams = aw.beams();
 * await beams.start();             // asks for permission
 * await beams.addInterest('news');
 */
export class Beams {
  private readonly _cfg: Required<BeamsConfig>;
  private readonly _storageKey: string;
  private _queue: Promise<unknown> = Promise.resolve();

  /** @internal Use `aw.beams()`. */
  constructor(private readonly _request: BeamsRequest, appKey: string, config: BeamsConfig = {}) {
    this._cfg = {
      serviceWorker: config.serviceWorker ?? '/amarwave-sw.js',
      authEndpoint:  config.authEndpoint  ?? '/beams/auth',
      auth:          config.auth          ?? {},
    };
    this._storageKey = `amarwave-beams:${appKey}`;
  }

  /** Whether this browser can show push notifications. */
  static isSupported(): boolean {
    return typeof window !== 'undefined' && window.isSecureContext &&
      'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  }

  /** The saved state of this browser, or `null` before `start()`. */
  get state(): BeamsState | null {
    const s = this._load();
    return s && { deviceId: s.deviceId, userId: s.userId, interests: [...s.interests] };
  }

  /**
   * Ask for permission and save this browser. Call it from a click: some
   * browsers show no question otherwise. Safe to call on every visit.
   */
  async start(): Promise<BeamsState> {
    if (!Beams.isSupported()) {
      throw new BeamsError('This browser does not support push notifications, or the page is not opened with HTTPS.');
    }
    // First of all, as Safari allows the question only directly after a click.
    if (await Notification.requestPermission() !== 'granted') {
      throw new BeamsError('Notifications are not allowed in this browser.');
    }
    return this._run(async () => {
      await this._save();
      return this.state!;
    });
  }

  /** Follow an interest (a topic such as "news"). */
  addInterest(name: string): Promise<void> {
    return this._run(async () => {
      if (!this._need().interests.includes(name)) await this._change('interests', { add: [name] });
    });
  }

  /** Stop following an interest. */
  removeInterest(name: string): Promise<void> {
    return this._run(async () => {
      if (this._need().interests.includes(name)) await this._change('interests', { remove: [name] });
    });
  }

  /**
   * Link this browser to a user. Your server confirms it: `authEndpoint` gets
   * `{ user_id, device_id }` and returns `{ auth }`.
   */
  setUser(userId: string): Promise<void> {
    return this._run(async () => {
      if (this._need().userId === userId) return;
      await this._change('user', async (deviceId) => ({ user_id: userId, auth: await this._sign(userId, deviceId) }));
    });
  }

  /** Unlink the user, for example when they log out. */
  clearUser(): Promise<void> {
    return this._run(async () => {
      if (this._need().userId !== null) await this._change('user', { user_id: '' });
    });
  }

  /** Stop notifications and forget this browser. */
  stop(): Promise<void> {
    return this._run(async () => {
      const saved = this._load();
      if (Beams.isSupported()) {
        const registration = await navigator.serviceWorker.getRegistration(this._scope());
        await (await registration?.pushManager.getSubscription())?.unsubscribe();
      }
      localStorage.removeItem(this._storageKey);
      if (saved) {
        try {
          await this._post(`/devices/${saved.deviceId}/delete`, { token: saved.token });
        } catch (e) {
          if ((e as BeamsError).status !== 404) throw e;
        }
      }
    });
  }

  // ─── Device ───────────────────────────────────────────────────────────────

  /** Create or refresh the push subscription and tell the server about it. */
  private async _save(): Promise<void> {
    const registration = await this._registration();
    let subscription   = await registration.pushManager.getSubscription();
    const saved        = this._load();
    if (saved && subscription?.endpoint === saved.endpoint && Date.now() - saved.savedAt < REFRESH_MS) return;

    const { public_key } = await this._post<{ public_key: string }>('/config', {});
    if (subscription && encode(subscription.options.applicationServerKey) !== public_key) {
      await subscription.unsubscribe();
      subscription = null;
    }
    subscription ??= await registration.pushManager.subscribe({
      userVisibleOnly:      true,
      applicationServerKey: decode(public_key),
    });
    const device = await this._post<ServerDevice>('/devices', {
      subscription: subscription.toJSON(),
      ...(saved && { device_id: saved.deviceId, token: saved.token }),
    });
    this._store(device, { token: '', endpoint: subscription.endpoint });
  }

  /** Change the device. A device that the server deleted is saved again first. */
  private async _change(
    what: string,
    body: Record<string, unknown> | ((deviceId: string) => Promise<Record<string, unknown>>),
  ): Promise<void> {
    const send = async () => {
      const saved  = this._need();
      const change = typeof body === 'function' ? await body(saved.deviceId) : body;
      this._store(await this._post<ServerDevice>(`/devices/${saved.deviceId}/${what}`, { token: saved.token, ...change }), saved);
    };
    try {
      await send();
    } catch (e) {
      if ((e as BeamsError).status !== 404) throw e;
      const { interests } = this._need();
      this._patch({ savedAt: 0 });
      await this._save();
      if (interests.length) {
        const saved = this._need();
        this._store(await this._post<ServerDevice>(`/devices/${saved.deviceId}/interests`, { token: saved.token, add: interests }), saved);
      }
      await send();
    }
  }

  private async _sign(userId: string, deviceId: string): Promise<string> {
    let res: Response;
    try {
      res = await fetch(this._cfg.authEndpoint, {
        method:  'POST',
        headers: { 'Content-Type': 'application/json', ...this._cfg.auth.headers },
        body:    JSON.stringify({ user_id: userId, device_id: deviceId }),
      });
    } catch (e) {
      throw new BeamsError(`Your server did not answer at ${this._cfg.authEndpoint}: ${(e as Error).message}`);
    }
    const json = await res.json().catch(() => ({})) as { auth?: string };
    if (!res.ok || !json.auth) {
      throw new BeamsError(`Your server did not confirm the user at ${this._cfg.authEndpoint}.`, res.status);
    }
    return json.auth;
  }

  // ─── Service worker ───────────────────────────────────────────────────────

  /**
   * Its own scope, so that it never replaces a service worker of the website.
   * Push needs no control over pages.
   */
  private _scope(): string {
    return new URL('./amarwave-beams/', new URL(this._cfg.serviceWorker, location.href)).href;
  }

  private async _registration(): Promise<ServiceWorkerRegistration> {
    let registration: ServiceWorkerRegistration;
    try {
      registration = await navigator.serviceWorker.register(this._cfg.serviceWorker, { scope: this._scope() });
    } catch (e) {
      throw new BeamsError(`Could not load ${this._cfg.serviceWorker}. Add amarwave-sw.js to your website. (${(e as Error).message})`);
    }
    const worker = registration.active ?? registration.waiting ?? registration.installing;
    if (worker && worker.state !== 'activated') {
      await new Promise<void>((resolve, reject) => {
        const check = () => {
          if (worker.state === 'activated') resolve();
          if (worker.state === 'redundant') reject(new BeamsError(`${this._cfg.serviceWorker} could not start.`));
        };
        worker.addEventListener('statechange', check);
        check();
      });
    }
    return registration;
  }

  // ─── Utilities ────────────────────────────────────────────────────────────

  /** One change at a time, also between tabs, as all of them share one device. */
  private _run<T>(task: () => Promise<T>): Promise<T> {
    const locked = () => typeof navigator !== 'undefined' && navigator.locks
      ? navigator.locks.request(this._storageKey, task) as Promise<T>
      : task();
    const result = this._queue.then(locked, locked);
    this._queue  = result.catch(() => undefined);
    return result;
  }

  private async _post<T>(path: string, body: Record<string, unknown>): Promise<T> {
    let res: Response;
    try {
      res = await this._request(path, body);
    } catch (e) {
      throw new BeamsError(`Could not reach AmarWave: ${(e as Error).message}`);
    }
    const json = await res.json().catch(() => ({})) as { message?: string; data?: T };
    if (!res.ok) throw new BeamsError(json.message ?? `Request failed (${res.status})`, res.status);
    return json.data as T;
  }

  private _need(): Saved {
    const saved = this._load();
    if (!saved) throw new BeamsError('Call start() first.');
    return saved;
  }

  private _load(): Saved | null {
    try {
      return JSON.parse(localStorage.getItem(this._storageKey) ?? 'null') as Saved | null;
    } catch {
      return null;
    }
  }

  private _store(device: ServerDevice, known: { token: string; endpoint: string }): void {
    const saved: Saved = {
      deviceId:  device.device_id,
      token:     device.token ?? known.token,
      endpoint:  known.endpoint,
      userId:    device.user_id || null,
      interests: device.interests,
      savedAt:   Date.now(),
    };
    localStorage.setItem(this._storageKey, JSON.stringify(saved));
  }

  private _patch(change: Partial<Saved>): void {
    localStorage.setItem(this._storageKey, JSON.stringify({ ...this._need(), ...change }));
  }
}

function decode(base64url: string): Uint8Array<ArrayBuffer> {
  const text  = atob(base64url.replace(/-/g, '+').replace(/_/g, '/'));
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i);
  return bytes;
}

function encode(buffer: ArrayBuffer | null): string {
  return btoa(String.fromCharCode(...new Uint8Array(buffer ?? new ArrayBuffer(0))))
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
