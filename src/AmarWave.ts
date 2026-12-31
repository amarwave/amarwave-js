import { EventEmitter }    from './EventEmitter';
import { Channel }         from './Channel';
import { Connection }      from './Connection';
import { User, USER_CHANNEL } from './User';
import { hmacSHA256, uid } from './crypto';
import { CLUSTERS }        from './clusters';
import { Beams }           from './Beams';
import { isLocalServer }   from './tls';
import { BLOCKED_FOR, isBlocked, PollSocket, setBlocked } from './PollSocket';
import type {
  AmarWaveConfig,
  BeamsConfig,
  ResolvedConfig,
  ConnectionState,
  EventListener,
  Member,
  CallAuth, CallRequest, UserAuth,
  UserData,
} from './types';

function checkUserId(value: unknown): string {
  const id = String(value ?? '');
  if (!id || new TextEncoder().encode(id).length > 164) throw new Error('The user needs an id of 1 to 164 characters');
  return id;
}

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
  private _ws:          WebSocket | PollSocket | null = null;
  /** The connection without WebSocket: in use, or still trying next to a slow WebSocket. */
  private _poll:        PollSocket | null = null;
  private _pollTimer:   ReturnType<typeof setTimeout> | null = null;
  private _probe:       WebSocket | null = null;
  private _probeTimer:  ReturnType<typeof setTimeout> | null = null;
  private _fallbackAfter: number = 5000;
  private _probeAfter:  number = 60000;
  private _channels:    Record<string, Channel> = {};
  private _retries:     number = 0;
  /** `connect()` was called, and nobody disconnected since. */
  private _wanted:      boolean = false;
  private _connTimer:   ReturnType<typeof setTimeout> | null = null;
  private _actTimer:    ReturnType<typeof setTimeout> | null = null;
  private _pongTimer:   ReturnType<typeof setTimeout> | null = null;
  private _reTimer:     ReturnType<typeof setTimeout> | null = null;
  private _beams:       Beams | null = null;
  private _signin:      boolean = false;
  private _signingIn:   string | null = null;
  private _unlisten:    (() => void) | null = null;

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
      maxRetries:        config.maxRetries         ?? 0,
      activityTimeout:   config.activityTimeout    ?? 25000,
      pongTimeout:       config.pongTimeout        ?? 15000,
      connectTimeout:    config.connectTimeout     ?? 20000,
      fallback:          config.fallback           ?? true,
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
    this._reset();
    this._wanted  = true;
    this._retries = 0;
    this._listen();
    this._openSocket();
    return this;
  }

  /**
   * Close the connection. No auto-reconnect will fire after this.
   * Returns `this` for chaining.
   */
  disconnect(): this {
    this._wanted = false;
    this._unlisten?.();
    this._drop('user');
    return this;
  }

  /** How it is connected now: `'http'` on a network that blocks WebSocket. */
  get transport(): 'websocket' | 'http' | null {
    if (this.state !== 'connected') return null;
    return this._ws === this._poll ? 'http' : 'websocket';
  }

  /**
   * See now whether the connection still works, and connect again if not. The
   * package does this by itself when the internet returns and when the page is
   * shown again.
   */
  checkConnection(): this {
    if (!this._wanted) return this;
    if (!this._ws) {
      this._clearTimers();
      this._retries = 0;
      this._openSocket();
    } else if (this.state === 'connected' && this._pongTimer === null) {
      this._ping();
    }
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
    const id = checkUserId(user?.id);
    const user_data = JSON.stringify({ ...user, id });
    const signature = await hmacSHA256(this._cfg.appSecret, `${socketId}::user::${user_data}`);
    return { auth: `${this._cfg.appKey}:${signature}`, user_data };
  }

  /**
   * The answer of the `authEndpoint` of `amarwave-js/calls`. For your server: needs
   * the App Secret. Take the user from your own login, never from the request, and
   * check first whether this user may call everybody in `to`.
   *
   * @example
   * app.post('/call/auth', async (req, res) => {
   *   if (!req.body.to.every((id) => mayCall(req.user, id))) return res.sendStatus(403);
   *   res.json(await aw.authorizeCall(req.body, req.user.id));
   * });
   */
  async authorizeCall(request: CallRequest, userId: string | number): Promise<CallAuth> {
    if (!this._cfg.appSecret) throw new Error('authorizeCall() needs appSecret');
    const to = Array.isArray(request?.to) ? request.to.map(String) : [];
    if (to.length < 1 || to.length > 49) throw new Error('to must have 1 to 49 user IDs');
    const bytes = new TextEncoder().encode(JSON.stringify({
      user_id: checkUserId(userId), to: to.map(checkUserId), video: request.video === true,
      call_id: String(request.call_id ?? ''), time: Math.floor(Date.now() / 1000),
    }));
    // As base64url it never contains a ":", so it can never pass as the signature of a channel.
    const call = btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    return { auth: `${this._cfg.appKey}:${await hmacSHA256(this._cfg.appSecret, `call|${call}`)}`, call };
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

  /** Protocol, host and port of the HTTP API, as `https://amarwave.com`. */
  get apiUrl(): string {
    return this._apiOrigin();
  }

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
    if (!this._wanted) return; // a listener called disconnect()
    this._connTimer = setTimeout(() => {
      this._onError(new Error('Connecting took too long'));
      this._drop();
    }, this._cfg.connectTimeout);

    const fallback = this._cfg.fallback && typeof fetch === 'function';
    if (fallback && isBlocked(this._cfg.wsHost)) {
      this._openPoll();
      return;
    }
    let ws: WebSocket;
    try {
      ws = new WebSocket(this._buildWsURL());
    } catch (e) {
      if (fallback) {
        this._openPoll();
      } else {
        this._clearConnTimer();
        this._onError(e as Error);
      }
      return;
    }
    this._ws = ws;
    // A socket that was given up can still report something later.
    const failed = () => fallback && this.socketId === null;
    ws.onopen    = ()  => { if (ws === this._ws) this._onOpen(); };
    ws.onmessage = (e) => { if (ws === this._ws) this._onRawMessage(e); };
    ws.onerror   = ()  => { if (ws === this._ws && !failed()) this._onError(new Error('WebSocket error')); };
    ws.onclose   = (e) => {
      if (ws !== this._ws) return;
      if (failed()) this._openPoll();
      else this._onClose(e?.code);
    };
    // Some networks do not refuse a WebSocket, it just never opens.
    if (fallback) this._pollTimer = setTimeout(() => this._openPoll(ws), this._fallbackAfter);
  }

  /** Connects without WebSocket. Next to `slow`, a WebSocket that may still open: the first one wins. */
  private _openPoll(slow: WebSocket | null = null): void {
    if (this._pollTimer !== null) { clearTimeout(this._pollTimer); this._pollTimer = null; }
    const poll = this._poll ??= this._newPoll();
    this._ws = slow ?? poll;
  }

  private _newPoll(): PollSocket {
    const poll = new PollSocket(this._buildWsURL(), this._cfg.connectTimeout);
    poll.onopen = () => {
      if (poll !== this._poll) return;
      const slow = this._ws;
      this._ws = poll;
      if (slow !== poll) slow?.close();
      setBlocked(this._cfg.wsHost, true);
      this._probeTimer = setTimeout(() => this._probeWebSocket(), this._probeAfter);
      this._onOpen();
    };
    poll.onmessage = (e) => { if (poll === this._ws) this._onRawMessage(e); };
    poll.onalive   = ()  => { if (poll === this._ws) { this._clearPongTimer(); this._resetActivity(); } };
    poll.onerror   = (e) => { if (poll === this._ws) this._onError(e); };
    poll.onclose   = (e) => {
      if (poll !== this._poll) return;
      this._poll = null;
      if (this.socketId === null) setBlocked(this._cfg.wsHost, false); // no better: begin with WebSocket next time
      if (poll === this._ws) this._onClose(e.code);
    };
    return poll;
  }

  /** Changes back when WebSocket works again, for example on another network. */
  private _probeWebSocket(): void {
    const again = () => {
      this._endProbe();
      setBlocked(this._cfg.wsHost, true);
      this._probeTimer = setTimeout(() => this._probeWebSocket(), BLOCKED_FOR);
    };
    this._probeTimer = setTimeout(again, this._cfg.connectTimeout);
    try {
      const probe = this._probe = new WebSocket(this._buildWsURL());
      probe.onerror = () => {}; // onclose follows
      probe.onclose = () => { if (probe === this._probe) again(); };
      probe.onmessage = () => {
        if (probe !== this._probe) return;
        setBlocked(this._cfg.wsHost, false);
        this._drop();
        this.checkConnection();
      };
    } catch {
      again();
    }
  }

  private _endProbe(): void {
    if (this._probeTimer !== null) { clearTimeout(this._probeTimer); this._probeTimer = null; }
    const probe = this._probe;
    this._probe = null;
    probe?.close();
  }

  /** Closes the socket without waiting for the answer, which a dead one never gives. */
  private _drop(reason?: string): void {
    const ws = this._ws;
    this._onClose();
    if (reason) ws?.close(1000, reason);
    else ws?.close();
  }

  private _onOpen(): void {
    this._resetActivity();
  }

  private _onRawMessage(raw: { data: unknown }): void {
    this._clearPongTimer(); // any message shows that the connection works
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
        this._clearConnTimer();
        this._keepOnly(this._ws);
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
        if ((msg.data as { code?: number } | null)?.code === USER_DISCONNECTED) this._wanted = false;
        this._emit(msg.event, { channel: msg.channel, data: msg.data });
        break;

      case 'amarwave:pong':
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
    this._reset();
    if (code === USER_DISCONNECTED) this._wanted = false;
    const max = this._cfg.maxRetries;
    if (!this._wanted) {
      // Nothing to do until the next connect().
    } else if (max > 0 && this._retries >= max) {
      console.warn('[AmarWave] Max reconnect attempts reached.');
    } else {
      this._reTimer = setTimeout(() => this._openSocket(), this._delay(this._retries++));
    }
    this._setState('disconnected'); // last, because a listener may call connect()
  }

  /** Ends the attempt without WebSocket, unless it is `socket`. */
  private _keepOnly(socket: WebSocket | PollSocket | null): void {
    const poll = this._poll;
    if (poll === null || poll === socket) return;
    this._poll = null;
    poll.close();
  }

  /** Forgets the socket and everything that belongs to it. */
  private _reset(): void {
    this._clearTimers();
    this._endProbe();
    this._keepOnly(this._ws);
    this._poll = null;
    this._ws = null;
    this.socketId = null;
    this.user._left();
    Object.values(this._channels).forEach(ch => { ch.subscribed = false; ch.subscriptionCount = null; });
  }

  /** Doubles with each try. Partly random, so that not everybody comes back at the same moment. */
  private _delay(tries: number): number {
    const delay = Math.min(this._cfg.reconnectDelay * 2 ** tries, this._cfg.maxReconnectDelay);
    return delay * (0.5 + Math.random() / 2);
  }

  /** Notices that the internet is back or that the page is shown again. */
  private _listen(): void {
    const target = globalThis as Partial<Pick<Window, 'addEventListener' | 'removeEventListener' | 'document'>>;
    if (this._unlisten || typeof target.addEventListener !== 'function') return; // Node.js
    const check = () => { this.checkConnection(); };
    const shown = () => { if (target.document?.visibilityState === 'visible') check(); };
    target.addEventListener('online', check);
    target.addEventListener('pageshow', check);
    target.document?.addEventListener('visibilitychange', shown);
    this._unlisten = () => {
      target.removeEventListener?.('online', check);
      target.removeEventListener?.('pageshow', check);
      target.document?.removeEventListener('visibilitychange', shown);
      this._unlisten = null;
    };
  }

  // ─── User sign-in ─────────────────────────────────────────────────────────

  private async _doSignin(): Promise<void> {
    const socketId = this.socketId;
    if (this._signingIn === socketId) return;
    this._signingIn = socketId;
    const signed = await this._askServer(
      this._cfg.userAuthEndpoint, {}, () => this._signin, (message) => this.user._failed(message),
    );
    if (this._signingIn === socketId) this._signingIn = null;
    if (signed) this._rawSend({ event: 'amarwave:signin', data: { auth: signed['auth'], user_data: signed['user_data'] } });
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
          if (!await this._serverAuth(ch, payload)) return;
        }
      } else if (name.startsWith('private-')) {
        if (this._cfg.appSecret) {
          const sig = await hmacSHA256(
            this._cfg.appSecret,
            `${this.socketId}:${name}`,
          );
          payload.data['auth'] = `${this._cfg.appKey}:${sig}`;
        } else {
          if (!await this._serverAuth(ch, payload)) return;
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
  ): Promise<boolean> {
    const signed = await this._askServer(
      this._cfg.authEndpoint, { channel_name: ch.name },
      () => this._channels[ch.name] === ch, (message) => ch._fireEvent('error', message),
    );
    if (signed) Object.assign(payload.data, signed);
    return signed !== null;
  }

  /**
   * Asks the website's own server for a signature. On a bad network it asks again, as
   * long as the connection is the same and `wanted`. A refusal is final. `failed`
   * hears about the first problem and about a refusal.
   */
  private async _askServer(
    url: string,
    body: Record<string, unknown>,
    wanted: () => boolean,
    failed: (message: string) => void,
  ): Promise<Record<string, string> | null> {
    const socketId = this.socketId;
    const same = () => socketId !== null && socketId === this.socketId && wanted();
    for (let tries = 0; same(); tries++) {
      let refused = false;
      const abort = new AbortController();
      const timer = setTimeout(() => abort.abort(), this._cfg.connectTimeout);
      try {
        const res = await fetch(url, {
          method:  'POST',
          headers: { 'Content-Type': 'application/json', ...(this._cfg.auth?.headers ?? {}) },
          body:    JSON.stringify({ socket_id: socketId, ...body }),
          signal:  abort.signal,
        });
        if (res.ok) {
          const signed = await res.json() as Record<string, string>;
          return same() ? signed : null; // connected again meanwhile
        }
        refused = res.status < 500 && res.status !== 408 && res.status !== 429;
        throw new Error(`Auth failed: ${res.status}`);
      } catch (e) {
        if (!same()) return null;
        const message = abort.signal.aborted ? 'Auth took too long' : (e as Error).message;
        if (tries === 0 || refused) failed(message);
        if (refused) return null;
        console.warn(`[AmarWave] ${message}, trying again`);
      } finally {
        clearTimeout(timer);
      }
      await new Promise((resolve) => setTimeout(resolve, this._delay(tries)));
    }
    return null;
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
    this._actTimer = setTimeout(() => this._ping(), this._cfg.activityTimeout);
  }

  private _ping(): void {
    this._clearPongTimer();
    this._rawSend({ event: 'amarwave:ping', data: this._cfg.disableStats ? { stats: false } : {} });
    this._pongTimer = setTimeout(() => {
      console.warn('[AmarWave] Pong timeout — reconnecting');
      this._drop();
    }, this._cfg.pongTimeout);
  }

  private _clearConnTimer(): void {
    if (this._connTimer !== null) {
      clearTimeout(this._connTimer);
      this._connTimer = null;
    }
    if (this._pollTimer !== null) { clearTimeout(this._pollTimer); this._pollTimer = null; }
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
    this._clearConnTimer();
    this._clearActivityTimer();
    this._clearPongTimer();
    if (this._reTimer !== null) {
      clearTimeout(this._reTimer);
      this._reTimer = null;
    }
  }
}
