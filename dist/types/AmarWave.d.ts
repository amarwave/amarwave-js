import { EventEmitter } from './EventEmitter';
import { Channel } from './Channel';
import { Connection } from './Connection';
import { User } from './User';
import { Beams } from './Beams';
import type { AmarWaveConfig, BeamsConfig, ConnectionState, EventListener, CallAuth, CallRequest, UserAuth, UserData } from './types';
/**
 * AmarWave real-time WebSocket client.
 *
 * @example
 * const aw = new AmarWave({ appKey: 'KEY', appSecret: 'SECRET' });
 * const ch = aw.subscribe('public-chat');
 * ch.bind('message', data => console.log(data));
 * ch.publish('message', { user: 'Ali', text: 'Hello!' });
 */
export declare class AmarWave extends EventEmitter {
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
