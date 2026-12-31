/** Allowed WebSocket transport protocols. */
type Transport = 'ws' | 'wss';
/** All possible states of an AmarWave connection. */
type ConnectionState = 'initialized' | 'connecting' | 'connected' | 'disconnected';
/**
 * Named cluster shorthand. Resolves wsHost, wsPort, wssPort, apiHost, apiPort
 * automatically. Ignored if `wsHost` is also explicitly set.
 */
type ClusterName = 'default' | 'local' | 'ap1' | 'ap2' | 'eu' | 'us' | (string & {});
/** Extra options sent to the `authEndpoint` for private/presence auth. */
interface AuthOptions {
    /** Additional HTTP headers included in every auth request. */
    headers?: Record<string, string>;
}
/**
 * Full configuration object for `new AmarWave(config)`.
 * Only `appKey` is required. Everything else has a sensible default.
 */
interface AmarWaveConfig {
    /** Your AmarWave application key (required). */
    appKey: string;
    /**
     * Your AmarWave application secret.
     * Used for client-side HMAC signing of private/presence channels.
     * ⚠️  Do not expose in production — use `authEndpoint` instead.
     */
    appSecret?: string;
    /** WebSocket server hostname. @default "localhost" */
    wsHost?: string;
    /** WebSocket plain port (ws://). @default 3001 */
    wsPort?: number;
    /** WebSocket TLS port (wss://). Used when forceTLS=true. @default 443 */
    wssPort?: number;
    /**
     * HTTP API hostname for publishing events.
     * Defaults to the same value as `wsHost`.
     */
    apiHost?: string;
    /** HTTP API port. Used internally by channel.publish(). @default 8000 */
    apiPort?: number;
    /**
     * HTTP API path for the trigger endpoint.
     * @default "/api/v1/trigger"
     */
    apiPath?: string;
    /**
     * WebSocket upgrade path on the server.
     * @default "/ws"
     */
    wsPath?: string;
    /**
     * `true`: always `wss://` and `https://`. `false`: plain `ws://` and `http://`.
     * @default true, and false only for a local server (localhost or a private network IP address)
     */
    forceTLS?: boolean;
    /**
     * Named cluster shorthand. Automatically sets wsHost, wsPort, wssPort,
     * apiHost, apiPort. Ignored when `wsHost` is explicitly provided.
     * @default "default"
     */
    cluster?: ClusterName;
    /**
     * Server endpoint for private/presence channel auth when appSecret is
     * not set client-side.
     * @default "/broadcasting/auth"
     */
    authEndpoint?: string;
    /**
     * Server endpoint that confirms the user for `signin()`.
     * @default "/broadcasting/user-auth"
     */
    userAuthEndpoint?: string;
    /**
     * Extra options (e.g. custom headers) sent to `authEndpoint` and `userAuthEndpoint`.
     * @default {}
     */
    auth?: AuthOptions;
    /**
     * Base delay (ms) before the first reconnect attempt.
     * Doubles on each retry (exponential backoff).
     * @default 1000
     */
    reconnectDelay?: number;
    /**
     * Maximum delay (ms) between reconnect attempts.
     * @default 30000
     */
    maxReconnectDelay?: number;
    /**
     * Maximum number of reconnect attempts before giving up. `0` never gives up.
     * @default 0
     */
    maxRetries?: number;
    /**
     * Inactivity timeout (ms). If no message is received, a ping is sent
     * to verify the connection is alive.
     * @default 25000
     */
    activityTimeout?: number;
    /**
     * How long (ms) to wait for a pong before closing and reconnecting.
     * @default 15000
     */
    pongTimeout?: number;
    /**
     * How long (ms) connecting may take before it is tried again. Also for one
     * request to your auth endpoints.
     * @default 20000
     */
    connectTimeout?: number;
    /**
     * On a network that blocks WebSocket, connect with normal HTTPS requests instead.
     * @default true
     */
    fallback?: boolean;
    /**
     * Disable usage stat reporting to the server.
     * Ping frames still fire for keepalive, but include `{ stats: false }`.
     * @default false
     */
    disableStats?: boolean;
    /**
     * Allowed transport protocols.
     * - `["ws"]`      — plain WebSocket only (default)
     * - `["wss"]`     — TLS WebSocket only
     * - `["ws","wss"]`— both allowed; ws preferred
     * @default ["ws"]
     */
    enabledTransports?: Transport[];
}
/** Internal resolved config (all fields filled in). */
interface ResolvedConfig extends Required<AmarWaveConfig> {
    apiHost: string;
    apiPath: string;
    wsPath: string;
}
/** A user, as your server signs them. Everything but `id` is up to you. */
interface UserData {
    id: string | number;
    [key: string]: unknown;
}
/** What `userAuthEndpoint` answers. */
interface UserAuth {
    auth: string;
    user_data: string;
}
/** What the browser asks before a call. `call_id` is set to add people to a running call. */
interface CallRequest {
    to: (string | number)[];
    video?: boolean;
    call_id?: string;
}
/** What your server answers with `authorizeCall()`. */
interface CallAuth {
    auth: string;
    call: string;
}
/** Events emitted on the AmarWave instance (connection-level). */
interface AmarWaveEventMap {
    connecting: undefined;
    connected: undefined;
    disconnected: undefined;
    error: Error;
    [event: string]: unknown;
}
/** Events emitted on a Channel instance. */
interface ChannelEventMap {
    /** Fired when the server confirms the subscription. */
    subscribed: unknown;
    /** Somebody joined a presence channel. */
    member_added: Member;
    /** Somebody left a presence channel. */
    member_removed: Member;
    /** A `cache-` channel has no last event for you. */
    cache_miss: undefined;
    /** How many connections are on the channel now. */
    subscription_count: number;
    /** Fired when subscription fails (server rejected). */
    error: string | Error;
    /** Fired on reconnect re-subscription confirmation. */
    amarwave_internal__subscription_succeeded: unknown;
    amarwave_internal__subscription_error: string;
    [event: string]: unknown;
}
/** Options of `aw.beams()`. */
interface BeamsConfig {
    /** Where `amarwave-sw.js` is on your website. @default "/amarwave-sw.js" */
    serviceWorker?: string;
    /** URL on your server that confirms the user for `setUser()`. @default "/beams/auth" */
    authEndpoint?: string;
    /** Extra headers for `authEndpoint`. */
    auth?: AuthOptions;
}
/** What AmarWave knows about this browser. */
interface BeamsState {
    deviceId: string;
    userId: string | null;
    interests: string[];
}
/** A person on a `presence-` channel, as in `member_added` and `member_removed`. */
interface Member<T = unknown> {
    user_id: string;
    /** What your server signed. Not there in `member_removed`. */
    user_info?: T;
}
type EventListener<T = unknown> = (data: T) => void;
type GlobalEventListener = (event: string, data: unknown) => void;

/**
 * Minimal typed event emitter.
 * Used as the base class for both AmarWave and Channel.
 */
declare class EventEmitter {
    private _listeners;
    private _globals;
    /** Add a listener for `event`. Returns `this` for chaining. */
    bind<T = unknown>(event: string, fn: EventListener<T>): this;
    /** Alias for `bind`. */
    on<T = unknown>(event: string, fn: EventListener<T>): this;
    /**
     * Remove a listener for `event`.
     * If `fn` is omitted, all listeners for that event are removed.
     */
    unbind(event: string, fn?: EventListener): this;
    /** Alias for `unbind`. */
    off(event: string, fn?: EventListener): this;
    /** Listen to every event emitted on this emitter. */
    bind_global(fn: GlobalEventListener): this;
    /** Remove a global listener (or all if `fn` is omitted). */
    unbind_global(fn?: GlobalEventListener): this;
    /** @internal Emit an event to all registered listeners. */
    protected _emit(event: string, data?: unknown): void;
    /**
     * Returns a Promise that resolves with the next emission of `event`.
     * Automatically removes itself after firing once.
     */
    once<T = unknown>(event: string): Promise<T>;
}

/**
 * Represents a subscription to a named channel on the AmarWave server.
 *
 * Obtained via `aw.subscribe('channel-name')` — never constructed directly.
 *
 * @example
 * const ch = aw.subscribe('public-chat');
 * ch.bind('message', (data: MessagePayload) => console.log(data));
 * ch.publish('message', { user: 'Ali', text: 'Hello!' });
 */
declare class Channel extends EventEmitter {
    /** The channel name (e.g. "public-chat", "private-orders"). */
    readonly name: string;
    /** `true` once the server has confirmed the subscription. */
    subscribed: boolean;
    /**
     * Who is on a `presence-` channel: `user_info` by `user_id`. Filled when
     * `subscribed` fires and kept up to date. Empty for other channels.
     */
    members: Record<string, unknown>;
    /** You on a `presence-` channel, as your server signed it. */
    me: Member | null;
    /**
     * How many connections are on this channel now. `null` until the server tells
     * it, which needs "Live subscriber count" in the settings of your app.
     */
    subscriptionCount: number | null;
    /** @internal The last event received, or where the subscription started. */
    _lastEventId?: string;
    /** @internal Back-reference to the parent AmarWave client. */
    private _aw;
    /** @internal Publishes queued before subscription was confirmed. */
    private _queue;
    /** @internal */
    constructor(name: string, client: {
        _httpPublish(channel: string, event: string, data: unknown): Promise<boolean>;
        _sendClientEvent(channel: string, event: string, data: unknown): boolean;
    });
    /**
     * Listen for a specific event on this channel.
     * The generic `T` types the `data` argument in the callback.
     *
     * @example
     * ch.bind<{ user: string; text: string }>('message', data => {
     *   console.log(data.user, data.text);
     * });
     */
    bind<T = unknown>(event: string, fn: EventListener<T>): this;
    /** Alias for `bind`. */
    on<T = unknown>(event: string, fn: EventListener<T>): this;
    /** Listen for every event on this channel. */
    bind_global(fn: GlobalEventListener): this;
    /**
     * Publish an event to this channel via the HTTP API.
     *
     * - Safe to call before `subscribed` — calls are queued and flushed
     *   automatically once the subscription is confirmed.
     * - Returns `Promise<boolean>` — `true` on success, `false` on failure.
     *
     * @example
     * await ch.publish('message', { user: 'Ali', text: 'Hello!' });
     */
    publish<T = unknown>(event: string, data: T): Promise<boolean>;
    /**
     * Alias for `publish`. Kept for backwards compatibility.
     * @deprecated Use `publish()` instead.
     */
    trigger<T = unknown>(event: string, data: T): Promise<boolean>;
    /** How many people are on this `presence-` channel. */
    get memberCount(): number;
    /**
     * Send an event straight to the others on this `private-` or `presence-`
     * channel, for example "is typing". Needs no App Secret. You do not get your
     * own event, and it is not sent again after a reconnect.
     *
     * The name gets `client-` in front if it is not there yet, so the others bind
     * `client-typing` here. Returns `false` when not subscribed.
     *
     * @example
     * ch.sendClientEvent('typing', { name: 'Ali' });
     */
    sendClientEvent<T = unknown>(event: string, data: T): boolean;
    /** @internal Called by AmarWave when subscription_succeeded arrives. */
    _flushQueue(): void;
    /** @internal Delegate to base emitter. */
    _fireEvent(event: string, data?: unknown): void;
    /** @internal Reads who this user is from the signed channel_data. */
    _setMe(channelData?: string): void;
    /** @internal Replaces the member list after a subscription. */
    _setMembers(data: unknown): void;
    /** @internal */
    _memberEvent(added: boolean, member: Member): void;
}

/**
 * Connection proxy object exposed as `aw.connection`.
 * Mirrors state and socket_id from the parent AmarWave instance.
 * Provided for Pusher-compatible API compatibility.
 */
declare class Connection extends EventEmitter {
    /** @internal Mutable state — set by AmarWave. */
    _state: ConnectionState;
    /** @internal Getter/setter backed by AmarWave.socketId. */
    private _getSocketId;
    constructor(getSocketId: () => string | null);
    /** Current connection state. */
    get state(): ConnectionState;
    /** The socket ID assigned by the server. `null` when disconnected. */
    get socket_id(): string | null;
    /** @internal Fire a state event on this proxy. */
    _fireState(state: ConnectionState, data?: unknown): void;
    /** @internal Forward an error to connection-level listeners. */
    _fireError(err: Error): void;
}

/**
 * The users that the signed-in user may watch, as `aw.user.watchlist`. Your
 * server gives their IDs in `watchlist` when it confirms the user.
 *
 * - `online`: these users came online. Also sent after the sign-in, for those who are.
 * - `offline`: these users went offline, or were not online at the sign-in.
 *
 * @example
 * aw.user.watchlist.bind<string[]>('online', ids => console.log(ids));
 */
declare class Watchlist extends EventEmitter {
    /** IDs of the watched users that are online now. Empty when disconnected. */
    online: string[];
    /** @internal */
    _changed(events: {
        name: string;
        user_ids: string[];
    }[]): void;
}
/**
 * The signed-in user, as `aw.user`. Bind the events here that your server sends
 * with `sendToUser()`.
 *
 * - `signed_in`: the server confirmed the user, events can arrive now.
 * - `error`: the sign-in failed.
 *
 * @example
 * aw.user.bind('new-order', order => console.log(order));
 * aw.signin();
 */
declare class User extends EventEmitter {
    /** Who is online of the users your server put into the `watchlist`. */
    readonly watchlist: Watchlist;
    /** ID of the signed-in user. `null` before the sign-in and when disconnected. */
    id: string | null;
    /** Everything your server signed about the user. */
    data: Record<string, unknown> | null;
    /** @internal Kept over a reconnect, so that missed events arrive. */
    _channel: Channel | null;
    /** @internal */
    _signedIn(data: Record<string, unknown>, client: ConstructorParameters<typeof Channel>[1]): Channel;
    /** @internal */
    _left(): void;
    /** @internal */
    _failed(message: string): void;
}

/** Sends a request to /api/v1/beams/browser. @internal */
type BeamsRequest = (path: string, body: Record<string, unknown>) => Promise<Response>;
/** An error from Beams. `status` is the HTTP status, or 0 when there was no answer. */
declare class BeamsError extends Error {
    readonly status: number;
    constructor(message: string, status?: number);
}
/**
 * Push notifications in the browser. They arrive also when the page is closed.
 *
 * @example
 * const beams = aw.beams();
 * await beams.start();             // asks for permission
 * await beams.addInterest('news');
 */
declare class Beams {
    private readonly _request;
    private readonly _cfg;
    private readonly _storageKey;
    private _queue;
    /** @internal Use `aw.beams()`. */
    constructor(_request: BeamsRequest, appKey: string, config?: BeamsConfig);
    /** Whether this browser can show push notifications. */
    static isSupported(): boolean;
    /** The saved state of this browser, or `null` before `start()`. */
    get state(): BeamsState | null;
    /**
     * Ask for permission and save this browser. Call it from a click: some
     * browsers show no question otherwise. Safe to call on every visit.
     */
    start(): Promise<BeamsState>;
    /** Follow an interest (a topic such as "news"). */
    addInterest(name: string): Promise<void>;
    /** Stop following an interest. */
    removeInterest(name: string): Promise<void>;
    /**
     * Link this browser to a user. Your server confirms it: `authEndpoint` gets
     * `{ user_id, device_id }` and returns `{ auth }`.
     */
    setUser(userId: string): Promise<void>;
    /** Unlink the user, for example when they log out. */
    clearUser(): Promise<void>;
    /** Stop notifications and forget this browser. */
    stop(): Promise<void>;
    /** Create or refresh the push subscription and tell the server about it. */
    private _save;
    /** Change the device. A device that the server deleted is saved again first. */
    private _change;
    private _sign;
    /**
     * Its own scope, so that it never replaces a service worker of the website.
     * Push needs no control over pages.
     */
    private _scope;
    private _registration;
    /** One change at a time, also between tabs, as all of them share one device. */
    private _run;
    private _post;
    private _need;
    private _load;
    private _store;
    private _patch;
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
declare class AmarWave extends EventEmitter {
    /** Socket ID assigned by the server. `null` when disconnected. */
    socketId: string | null;
    /** Current connection state. */
    state: ConnectionState;
    /** Pusher-compatible connection proxy. Exposes `.state` and `.socket_id`. */
    readonly connection: Connection;
    /** The signed-in user. See `signin()`. */
    readonly user: User;
    private _cfg;
    private _apiTLS;
    private _ws;
    /** The connection without WebSocket: in use, or still trying next to a slow WebSocket. */
    private _poll;
    private _pollTimer;
    private _probe;
    private _probeTimer;
    private _fallbackAfter;
    private _probeAfter;
    private _channels;
    private _retries;
    /** `connect()` was called, and nobody disconnected since. */
    private _wanted;
    private _connTimer;
    private _actTimer;
    private _pongTimer;
    private _reTimer;
    private _beams;
    private _signin;
    private _signingIn;
    private _unlisten;
    constructor(config: AmarWaveConfig);
    /**
     * Open the WebSocket. No-op if already connected/connecting.
     * Returns `this` for chaining.
     */
    connect(): this;
    /**
     * Close the connection. No auto-reconnect will fire after this.
     * Returns `this` for chaining.
     */
    disconnect(): this;
    /** How it is connected now: `'http'` on a network that blocks WebSocket. */
    get transport(): 'websocket' | 'http' | null;
    /**
     * See now whether the connection still works, and connect again if not. The
     * package does this by itself when the internet returns and when the page is
     * shown again.
     */
    checkConnection(): this;
    /**
     * Subscribe to a channel. Auto-connects if needed.
     * Returns a `Channel` immediately — safe to `.bind()` and `.publish()` at once.
     *
     * @example
     * const ch = aw.subscribe('public-chat');
     * ch.bind('message', console.log);
     */
    subscribe(channelName: string): Channel;
    /**
     * Unsubscribe from a channel and remove it.
     */
    unsubscribe(channelName: string): this;
    /**
     * Get an already-subscribed channel by name. Returns `null` if not found.
     */
    channel(channelName: string): Channel | null;
    /**
     * Top-level publish shortcut. No need to hold a channel reference.
     * POSTs to the HTTP API. Returns `Promise<boolean>`.
     *
     * @example
     * aw.publish('public-chat', 'message', { user: 'Ali', text: 'Hi' });
     */
    publish<T = unknown>(channelName: string, event: string, data: T): Promise<boolean>;
    /**
     * Say which user is on this connection. Your server at `userAuthEndpoint`
     * confirms it, with `authenticateUser()`. After a reconnect it is done again.
     * Auto-connects if needed.
     *
     * @example
     * aw.user.bind('new-order', order => console.log(order));
     * aw.signin();
     */
    signin(): this;
    /**
     * Send an event to every device on which a user is signed in. For your server:
     * needs the App Secret.
     *
     * @example
     * await aw.sendToUser('user-12', 'new-order', { id: 5 });
     */
    sendToUser<T = unknown>(userId: string, event: string, data: T): Promise<boolean>;
    /**
     * Close every connection on which a user is signed in. For your server: needs
     * the App Secret. The user can connect again, unless your `userAuthEndpoint`
     * refuses them.
     */
    disconnectUser(userId: string): Promise<boolean>;
    /**
     * The answer of your `userAuthEndpoint`. For your server: needs the App Secret.
     * Take the user from your own login, never from the request.
     *
     * @example
     * app.post('/broadcasting/user-auth', async (req, res) => {
     *   res.json(await aw.authenticateUser(req.body.socket_id, { id: req.user.id }));
     * });
     */
    authenticateUser(socketId: string, user: UserData): Promise<UserAuth>;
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
    authorizeCall(request: CallRequest, userId: string | number): Promise<CallAuth>;
    /**
     * Push notifications in the browser. Needs a key with Beams turned on, and
     * `amarwave-sw.js` on your website. Does not open a WebSocket.
     *
     * @example
     * const beams = aw.beams();
     * await beams.start();
     * await beams.addInterest('news');
     */
    beams(config?: BeamsConfig): Beams;
    bind(event: 'connected' | 'disconnected' | 'connecting', fn: () => void): this;
    bind(event: 'error', fn: EventListener<Error>): this;
    /** Protocol, host and port of the HTTP API, as `https://amarwave.com`. */
    get apiUrl(): string;
    private _apiOrigin;
    /** @internal Called by Channel.publish() and aw.publish(). */
    _httpPublish(channelName: string, event: string, data: unknown): Promise<boolean>;
    private _httpPost;
    /** @internal Called by Channel.sendClientEvent(). */
    _sendClientEvent(channel: string, event: string, data: unknown): boolean;
    private _buildWsURL;
    private _openSocket;
    /** Connects without WebSocket. Next to `slow`, a WebSocket that may still open: the first one wins. */
    private _openPoll;
    private _newPoll;
    /** Changes back when WebSocket works again, for example on another network. */
    private _probeWebSocket;
    private _endProbe;
    /** Closes the socket without waiting for the answer, which a dead one never gives. */
    private _drop;
    private _onOpen;
    private _onRawMessage;
    /** The channel of a message, also the one with the events for the user. */
    private _channelOf;
    private _handleMessage;
    private _onError;
    private _onClose;
    /** Ends the attempt without WebSocket, unless it is `socket`. */
    private _keepOnly;
    /** Forgets the socket and everything that belongs to it. */
    private _reset;
    /** Doubles with each try. Partly random, so that not everybody comes back at the same moment. */
    private _delay;
    /** Notices that the internet is back or that the page is shown again. */
    private _listen;
    private _doSignin;
    private _doSubscribe;
    private _serverAuth;
    /**
     * Asks the website's own server for a signature. On a bad network it asks again, as
     * long as the connection is the same and `wanted`. A refusal is final. `failed`
     * hears about the first problem and about a refusal.
     */
    private _askServer;
    private _rawSend;
    private _setState;
    private _resetActivity;
    private _ping;
    private _clearConnTimer;
    private _clearActivityTimer;
    private _clearPongTimer;
    private _clearTimers;
}

interface ClusterEntry {
    ws: string;
    wss: string;
    api: string;
}
/**
 * Maps cluster shorthand names to their WS and API base URLs.
 * Both "default" and "local" resolve to localhost for development.
 */
declare const CLUSTERS: Partial<Record<ClusterName, ClusterEntry>>;

export { AmarWave, Beams, BeamsError, CLUSTERS, Channel, Connection, EventEmitter, User, Watchlist, AmarWave as default };
export type { AmarWaveConfig, AmarWaveEventMap, AuthOptions, BeamsConfig, BeamsState, CallAuth, CallRequest, ChannelEventMap, ClusterName, ConnectionState, EventListener, GlobalEventListener, Member, ResolvedConfig, Transport, UserAuth, UserData };
