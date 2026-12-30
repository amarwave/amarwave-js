import { EventEmitter }    from './EventEmitter';
import { Channel }         from './Channel';
import { Connection }      from './Connection';
import { User, USER_CHANNEL } from './User';
import { hmacSHA256, uid } from './crypto';
import { CLUSTERS }        from './clusters';
import { Beams }           from './Beams';
import { isLocalServer }   from './tls';
import type {
  AmarWaveConfig,
  BeamsConfig,
  ResolvedConfig,
  ConnectionState,
  EventListener,
  Member,
  UserAuth,
  UserData,
} from './types';

/** Close code of the server after `disconnectUser()`. */
const USER_DISCONNECTED = 4009;

interface WsMessage {
  event:    string;
  channel?: string;
  data?:    unknown;
  /** Place of the event in the channel, for getting missed events later. */
  id?:      string;
}

/**
 * AmarWave real-time WebSocket client.
 *
 * @example
 * const aw = new AmarWave({ appKey: 'KEY', appSecret: 'SECRET' });
 * const ch = aw.subscribe('public-chat');
 * ch.bind('message', data => console.log(data));
 * ch.publish('message', { user: 'Ali', text: 'Hello!' });
 */
export class AmarWave extends EventEmitter {

  // ── Public ────────────────────────────────────────────────────────────────

  /** Socket ID assigned by the server. `null` when disconnected. */
  socketId: string | null = null;

  /** Current connection state. */
  state: ConnectionState = 'initialized';

  /** Pusher-compatible connection proxy. Exposes `.state` and `.socket_id`. */
  readonly connection: Connection;

  /** The signed-in user. See `signin()`. */
  readonly user: User = new User();

  // ── Private ───────────────────────────────────────────────────────────────

  private _cfg:         ResolvedConfig;
  private _apiTLS:      boolean;
  private _ws:          WebSocket | null = null;
  private _channels:    Record<string, Channel> = {};
  private _retries:     number = 0;
  private _intentional: boolean = false;
  private _actTimer:    ReturnType<typeof setTimeout> | null = null;
  private _pongTimer:   ReturnType<typeof setTimeout> | null = null;
  private _reTimer:     ReturnType<typeof setTimeout> | null = null;
  private _beams:       Beams | null = null;
  private _signin:      boolean = false;

  // ─── Constructor ──────────────────────────────────────────────────────────

  constructor(config: AmarWaveConfig) {
    super();

    const cluster = config.cluster ?? 'default';

    const raw: ResolvedConfig = {
      appKey:            config.appKey             ?? '',
      appSecret:         config.appSecret          ?? '',
      wsHost:            config.wsHost             ?? 'localhost',
      wsPort:            config.wsPort             ?? 3001,
      wssPort:           config.wssPort            ?? 443,
      apiHost:           config.apiHost            ?? '',
      apiPort:           config.apiPort            ?? 8000,
      apiPath:           config.apiPath            ?? '/api/v1/trigger',
      wsPath:            config.wsPath             ?? '/ws',
      // A cluster that is not in the list is used as the hostname
      forceTLS:          config.forceTLS           ?? !isLocalServer(cluster, config.wsHost || cluster),
      cluster,
      authEndpoint:      config.authEndpoint       ?? '/broadcasting/auth',
      userAuthEndpoint:  config.userAuthEndpoint   ?? '/broadcasting/user-auth',
      auth:              config.auth               ?? { headers: {} },
      reconnectDelay:    config.reconnectDelay     ?? 1000,
      maxReconnectDelay: config.maxReconnectDelay  ?? 30000,
      maxRetries:        config.maxRetries         ?? 5,
      activityTimeout:   config.activityTimeout    ?? 120000,
      pongTimeout:       config.pongTimeout        ?? 30000,
      disableStats:      config.disableStats       ?? false,
      enabledTransports: config.enabledTransports  ?? ['ws'],
    };

    // Resolve cluster → fill wsHost/wsPort/wssPort/apiHost/apiPort
    // Only when the caller did NOT explicitly provide wsHost.
    if (!config.wsHost) {
      const clusterKey = (raw.cluster ?? 'default').toLowerCase();
      const clusterCfg = CLUSTERS[clusterKey];
      const useTLS     = raw.forceTLS || raw.enabledTransports.includes('wss');

      if (clusterCfg) {
        // Named cluster (e.g. 'default', 'local', 'ap1')
        const baseUrl = useTLS ? clusterCfg.wss : clusterCfg.ws;
        try {
          const parsed = new URL(baseUrl);
          raw.wsHost  = parsed.hostname;
          raw.wsPort  = parseInt(parsed.port) || (useTLS ? 443 : 80);
          raw.wssPort = parseInt(new URL(clusterCfg.wss).port) || 443;
          if (!config.apiHost) {
            const apiParsed = new URL(clusterCfg.api);
            raw.apiHost = apiParsed.hostname;
            raw.apiPort = parseInt(apiParsed.port) ||
                          (clusterCfg.api.startsWith('https') ? 443 : 80);
          }
        } catch { /* leave defaults if URL parse fails */ }
      } else if (raw.cluster && raw.cluster !== 'default') {
        // Raw hostname passed as cluster (e.g. 'amarwave.com', 'localhost')
        raw.wsHost  = raw.cluster;
        raw.wssPort = 443;
        raw.wsPort  = useTLS ? 443 : 3001;
        if (!config.apiHost) {
          raw.apiHost = raw.cluster;
          raw.apiPort = useTLS ? 443 : 8000;
        }
      }
    }

    if (!raw.apiHost) raw.apiHost = raw.wsHost;

    this._cfg       = raw;
    this._apiTLS    = config.forceTLS ?? !isLocalServer(cluster, raw.apiHost);
    this.connection = new Connection(() => this.socketId);
  }

  // ─── Public API ───────────────────────────────────────────────────────────

  /**
   * Open the WebSocket. No-op if already connected/connecting.
   * Returns `this` for chaining.
   */
  connect(): this {
    if (
      this._ws &&
      (this._ws.readyState === WebSocket.OPEN ||
       this._ws.readyState === WebSocket.CONNECTING)
    ) return this;
    this._intentional = false;
    this._openSocket();
    return this;
  }

  /**
   * Close the connection. No auto-reconnect will fire after this.
   * Returns `this` for chaining.
   */
  disconnect(): this {
    this._intentional = true;
    this._clearTimers();
    this._ws?.close(1000, 'user');
    this._setState('disconnected');
    return this;
  }

  /**
   * Subscribe to a channel. Auto-connects if needed.
   * Returns a `Channel` immediately — safe to `.bind()` and `.publish()` at once.
   *
   * @example
   * const ch = aw.subscribe('public-chat');
   * ch.bind('message', console.log);
   */
  subscribe(channelName: string): Channel {
    if (this._channels[channelName]) return this._channels[channelName];
    const ch = new Channel(channelName, this);
    this._channels[channelName] = ch;
    if (this.state === 'connected') {
      void this._doSubscribe(ch);
    } else {
      this.connect();
    }
    return ch;
  }

  /**
   * Unsubscribe from a channel and remove it.
   */
  unsubscribe(channelName: string): this {
    if (!this._channels[channelName]) return this;
    this._rawSend({ event: 'amarwave:unsubscribe', data: { channel: channelName } });
    delete this._channels[channelName];
    return this;
  }

  /**
   * Get an already-subscribed channel by name. Returns `null` if not found.
   */
  channel(channelName: string): Channel | null {
    return this._channels[channelName] ?? null;
  }

  /**
   * Top-level publish shortcut. No need to hold a channel reference.
   * POSTs to the HTTP API. Returns `Promise<boolean>`.
   *
   * @example
   * aw.publish('public-chat', 'message', { user: 'Ali', text: 'Hi' });
   */
  publish<T = unknown>(channelName: string, event: string, data: T): Promise<boolean> {
    return this._httpPublish(channelName, event, data);
  }

  /**
   * Say which user is on this connection. Your server at `userAuthEndpoint`
   * confirms it, with `authenticateUser()`. After a reconnect it is done again.
   * Auto-connects if needed.
   *
   * @example
   * aw.user.bind('new-order', order => console.log(order));
   * aw.signin();
   */
  signin(): this {
    this._signin = true;
    if (this.state !== 'connected') this.connect();
    else if (this.user.id === null) void this._doSignin();
    return this;
  }

  /**
   * Send an event to every device on which a user is signed in. For your server:
   * needs the App Secret.
   *
   * @example
   * await aw.sendToUser('user-12', 'new-order', { id: 5 });
   */
  sendToUser<T = unknown>(userId: string, event: string, data: T): Promise<boolean> {
    return this._httpPublish(USER_CHANNEL + userId, event, data);
  }

  /**
   * Close every connection on which a user is signed in. For your server: needs
   * the App Secret. The user can connect again, unless your `userAuthEndpoint`
   * refuses them.
   */
  disconnectUser(userId: string): Promise<boolean> {
    return this._httpPost('/api/v1/users/disconnect', { user_id: userId }, 'disconnectUser');
  }

  /**
   * The answer of your `userAuthEndpoint`. For your server: needs the App Secret.
   * Take the user from your own login, never from the request.
   *
   * @example
   * app.post('/broadcasting/user-auth', async (req, res) => {
   *   res.json(await aw.authenticateUser(req.body.socket_id, { id: req.user.id }));
   * });
   */
  async authenticateUser(socketId: string, user: UserData): Promise<UserAuth> {
    // The browser sends the socket ID. With a ":" it could change what is signed.
    if (!/^[\w-]+\.[\w-]+$/.test(socketId)) throw new Error('Invalid socket ID');
    if (!this._cfg.appSecret) throw new Error('authenticateUser() needs appSecret');
    const id = String(user?.id ?? '');
    if (!id || id.length > 164) throw new Error('The user needs an id of 1 to 164 characters');
    const user_data = JSON.stringify({ ...user, id });
    const signature = await hmacSHA256(this._cfg.appSecret, `${socketId}::user::${user_data}`);
    return { auth: `${this._cfg.appKey}:${signature}`, user_data };
  }

  /**
   * Push notifications in the browser. Needs a key with Beams turned on, and
   * `amarwave-sw.js` on your website. Does not open a WebSocket.
   *
   * @example
   * const beams = aw.beams();
   * await beams.start();
   * await beams.addInterest('news');
   */
  beams(config?: BeamsConfig): Beams {
    return this._beams ??= new Beams(
      (path, body) => fetch(`${this._apiOrigin()}/api/v1/beams/browser${path}`, {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ app_key: this._cfg.appKey, ...body }),
      }),
      this._cfg.appKey,
      config,
    );
  }

  // Overloaded bind for better IDE autocomplete on connection events
  bind(event: 'connected' | 'disconnected' | 'connecting', fn: () => void): this;
  bind(event: 'error', fn: EventListener<Error>): this;
  bind<T = unknown>(event: string, fn: EventListener<T>): this {
    return super.bind(event, fn as EventListener);
  }

  /** Protocol, host and port of the HTTP API. */
  private _apiOrigin(): string {
    const c = this._cfg;
    // Port 443 implies HTTPS regardless of forceTLS (cloud cluster resolves to 443)
    const useTLS      = this._apiTLS || c.apiPort === 443;
    const proto       = useTLS ? 'https' : 'http';
    const defaultPort = useTLS ? 443 : 80;
    const portStr     = c.apiPort === defaultPort ? '' : `:${c.apiPort}`;
    return `${proto}://${c.apiHost}${portStr}`;
  }

  // ─── HTTP publish ─────────────────────────────────────────────────────────

  /** @internal Called by Channel.publish() and aw.publish(). */
  async _httpPublish(channelName: string, event: string, data: unknown): Promise<boolean> {
    return this._httpPost(this._cfg.apiPath, { channel: channelName, name: event, data }, 'publish');
  }

  private async _httpPost(path: string, body: Record<string, unknown>, what: string): Promise<boolean> {
    const c = this._cfg;
    try {
      const res = await fetch(this._apiOrigin() + path, {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ app_key: c.appKey, app_secret: c.appSecret, ...body }),
      });
      if (!res.ok) {
        const j = await res.json().catch(() => ({})) as Record<string, unknown>;
        console.warn(`[AmarWave] ${what} failed`, res.status, j);
        return false;
      }
      return true;
    } catch (e) {
      console.warn(`[AmarWave] ${what} error:`, (e as Error).message);
      return false;
    }
  }

  /** @internal Called by Channel.sendClientEvent(). */
  _sendClientEvent(channel: string, event: string, data: unknown): boolean {
    if (this._ws?.readyState !== WebSocket.OPEN) return false;
    this._ws.send(JSON.stringify({ event, channel, data }));
    return true;
  }

  // ─── WebSocket lifecycle ──────────────────────────────────────────────────

  private _buildWsURL(): string {
    const c      = this._cfg;
    const useTLS = c.forceTLS ||
      (Array.isArray(c.enabledTransports) &&
       c.enabledTransports.includes('wss') &&
       !c.enabledTransports.includes('ws'));
    const proto       = useTLS ? 'wss' : 'ws';
    const port        = useTLS ? c.wssPort : c.wsPort;
    const defaultPort = useTLS ? 443 : 80;
    const portStr     = port === defaultPort ? '' : `:${port}`;
    return `${proto}://${c.wsHost}${portStr}${c.wsPath}?app_key=${encodeURIComponent(c.appKey)}&members=1`;
  }

  private _openSocket(): void {
    this._setState('connecting');
    try {
      this._ws = new WebSocket(this._buildWsURL());
    } catch (e) {
      this._onError(e as Error);
      return;
    }
    this._ws.onopen    = ()  => this._onOpen();
    this._ws.onmessage = (e) => this._onRawMessage(e);
    this._ws.onerror   = ()  => this._onError(new Error('WebSocket error'));
    this._ws.onclose   = (e) => this._onClose(e?.code);
  }

  private _onOpen(): void {
    this._resetActivity();
  }

  private _onRawMessage(raw: MessageEvent): void {
    this._resetActivity();
    let msg: WsMessage;
    try {
      msg = JSON.parse(raw.data as string) as WsMessage;
    } catch {
      return;
    }
    if (typeof msg.data === 'string') {
      try { msg.data = JSON.parse(msg.data); } catch { /* leave as string */ }
    }
    this._handleMessage(msg);
  }

  /** The channel of a message, also the one with the events for the user. */
  private _channelOf(msg: WsMessage): Channel | undefined {
    const name = msg.channel ?? '';
    return this._channels[name] ?? (this.user._channel?.name === name ? this.user._channel : undefined);
  }

  private _handleMessage(msg: WsMessage): void {
    switch (msg.event) {

      case 'amarwave:connection_established': {
        const d = msg.data as { socket_id: string };
        this.socketId = d.socket_id;
        this._retries = 0;
        this._setState('connected');
        // Re-subscribe all channels (also handles reconnect)
        Object.values(this._channels).forEach(ch => {
          ch.subscribed = false;
          void this._doSubscribe(ch);
        });
        if (this._signin) void this._doSignin();
        break;
      }

      case 'amarwave:error': {
        const errData = msg.data as { message?: string } | string;
        const errMsg  = typeof errData === 'object' ? errData.message : errData;
        if (errMsg?.startsWith('user sign-in')) this.user._failed(errMsg);
        this._onError(new Error(errMsg ?? 'Server error'));
        break;
      }

      case 'amarwave:signin_success': {
        const user = JSON.parse((msg.data as { user_data: string }).user_data) as Record<string, unknown>;
        void this._doSubscribe(this.user._signedIn(user, this));
        break;
      }

      case 'amarwave_internal:watchlist_events':
        this.user.watchlist._changed((msg.data as { events: { name: string; user_ids: string[] }[] }).events);
        break;

      case 'amarwave_internal:subscription_count': {
        const ch = this._channelOf(msg);
        if (ch) {
          ch.subscriptionCount = (msg.data as { subscription_count: number }).subscription_count;
          ch._fireEvent('subscription_count', ch.subscriptionCount);
        }
        break;
      }

      case 'amarwave:cache_miss':
        this._channelOf(msg)?._fireEvent('cache_miss');
        break;

      case 'amarwave:disconnected':
        // The server closed the connections of this user: do not come back.
        if ((msg.data as { code?: number } | null)?.code === USER_DISCONNECTED) this._intentional = true;
        this._emit(msg.event, { channel: msg.channel, data: msg.data });
        break;

      case 'amarwave:pong':
        this._clearPongTimer();
        break;

      case 'amarwave_internal:subscription_succeeded': {
        const ch = this._channelOf(msg);
        if (ch) {
          ch.subscribed = true;
          ch._lastEventId ??= msg.id;
          ch._setMembers(msg.data);
          ch._fireEvent('subscribed', msg.data);
          ch._fireEvent('amarwave_internal:subscription_succeeded', msg.data);
          ch._flushQueue();
        }
        break;
      }

      case 'amarwave_internal:subscription_error': {
        const ch = this._channels[msg.channel ?? ''];
        if (ch) ch._fireEvent('error', msg.data);
        break;
      }

      case 'amarwave_internal:member_added':
      case 'amarwave_internal:member_removed': {
        const ch = this._channels[msg.channel ?? ''];
        if (ch) ch._memberEvent(msg.event.endsWith('added'), msg.data as Member);
        break;
      }

      default:
        {
          const ch = this._channelOf(msg);
          if (ch) {
            if (msg.id) ch._lastEventId = msg.id;
            ch._fireEvent(msg.event, msg.data);
          }
        }
        // Bubble to instance listeners
        this._emit(msg.event, { channel: msg.channel, data: msg.data });
    }
  }

  private _onError(err: Error): void {
    this._emit('error', err);
    this.connection._fireError(err);
    this.connection._fireState(this.state);
  }

  private _onClose(code?: number): void {
    this._clearTimers();
    this.socketId = null;
    this.user._left();
    if (code === USER_DISCONNECTED) this._intentional = true;
    Object.values(this._channels).forEach(ch => { ch.subscribed = false; ch.subscriptionCount = null; });

    if (this._intentional) {
      this._setState('disconnected');
      return;
    }

    this._setState('disconnected');

    const max = this._cfg.maxRetries;
    if (max > 0 && this._retries >= max) {
      console.warn('[AmarWave] Max reconnect attempts reached.');
      return;
    }

    const delay = Math.min(
      this._cfg.reconnectDelay * Math.pow(2, this._retries),
      this._cfg.maxReconnectDelay,
    );
    this._retries++;
    this._reTimer = setTimeout(() => this._openSocket(), delay);
  }

  // ─── User sign-in ─────────────────────────────────────────────────────────

  private async _doSignin(): Promise<void> {
    const socketId = this.socketId;
    try {
      const signed = await this._askServer(this._cfg.userAuthEndpoint, { socket_id: socketId });
      if (socketId !== this.socketId) return; // connected again meanwhile
      this._rawSend({ event: 'amarwave:signin', data: { auth: signed['auth'], user_data: signed['user_data'] } });
    } catch (e) {
      if (socketId === this.socketId) this.user._failed((e as Error).message);
    }
  }

  // ─── Channel subscribe ────────────────────────────────────────────────────

  private async _doSubscribe(ch: Channel): Promise<void> {
    const name    = ch.name;
    const payload: { event: string; data: Record<string, string> } = {
      event: 'amarwave:subscribe',
      data:  { channel: name },
    };

    try {
      if (name.startsWith('presence-')) {
        if (this._cfg.appSecret) {
          const cd  = JSON.stringify({ user_id: uid(), user_info: {} });
          const sig = await hmacSHA256(
            this._cfg.appSecret,
            `${this.socketId}:${name}:${cd}`,
          );
          payload.data['auth']         = `${this._cfg.appKey}:${sig}`;
          payload.data['channel_data'] = cd;
        } else {
          await this._serverAuth(ch, payload);
        }
      } else if (name.startsWith('private-')) {
        if (this._cfg.appSecret) {
          const sig = await hmacSHA256(
            this._cfg.appSecret,
            `${this.socketId}:${name}`,
          );
          payload.data['auth'] = `${this._cfg.appKey}:${sig}`;
        } else {
          await this._serverAuth(ch, payload);
        }
      }
    } catch (e) {
      ch._fireEvent('error', (e as Error).message);
      return;
    }

    // After a reconnect the server first sends what this channel missed.
    if (ch._lastEventId) payload.data['last_event_id'] = ch._lastEventId;
    ch._setMe(payload.data['channel_data']);
    this._rawSend(payload);
  }

  private async _serverAuth(
    ch: Channel,
    payload: { data: Record<string, string> },
  ): Promise<void> {
    Object.assign(payload.data, await this._askServer(this._cfg.authEndpoint, {
      socket_id:    this.socketId,
      channel_name: ch.name,
    }));
  }

  /** Asks the website's own server for a signature. */
  private async _askServer(url: string, body: unknown): Promise<Record<string, string>> {
    const res = await fetch(url, {
      method:  'POST',
      headers: { 'Content-Type': 'application/json', ...(this._cfg.auth?.headers ?? {}) },
      body:    JSON.stringify(body),
    });
    if (!res.ok) throw new Error(`Auth failed: ${res.status}`);
    return await res.json() as Record<string, string>;
  }

  // ─── Utilities ────────────────────────────────────────────────────────────

  private _rawSend(payload: unknown): void {
    if (this._ws?.readyState === WebSocket.OPEN) {
      this._ws.send(JSON.stringify(payload));
    }
  }

  private _setState(s: ConnectionState): void {
    this.state = s;
    this._emit(s);
    this.connection._fireState(s);
  }

  private _resetActivity(): void {
    this._clearActivityTimer();
    this._actTimer = setTimeout(() => {
      const ping = this._cfg.disableStats
        ? { event: 'amarwave:ping', data: { stats: false } }
        : { event: 'amarwave:ping', data: {} };
      this._rawSend(ping);
      this._pongTimer = setTimeout(() => {
        console.warn('[AmarWave] Pong timeout — reconnecting');
        this._ws?.close();
      }, this._cfg.pongTimeout);
    }, this._cfg.activityTimeout);
  }

  private _clearActivityTimer(): void {
    if (this._actTimer !== null) {
      clearTimeout(this._actTimer);
      this._actTimer = null;
    }
  }

  private _clearPongTimer(): void {
    if (this._pongTimer !== null) {
      clearTimeout(this._pongTimer);
      this._pongTimer = null;
    }
  }

  private _clearTimers(): void {
    this._clearActivityTimer();
    this._clearPongTimer();
    if (this._reTimer !== null) {
      clearTimeout(this._reTimer);
      this._reTimer = null;
    }
  }
}
