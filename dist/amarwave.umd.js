/*!
 * AmarWave JS Client v2.2.1
 * Real-time WebSocket client for AmarWave servers
 * (c) 2024 AmarWave — MIT License
 * https://amarwave.io
 */
(function (global, factory) {
    typeof exports === 'object' && typeof module !== 'undefined' ? module.exports = factory() :
    typeof define === 'function' && define.amd ? define(factory) :
    (global = typeof globalThis !== 'undefined' ? globalThis : global || self, global.AmarWave = factory());
})(this, (function () { 'use strict';

    /**
     * Minimal typed event emitter.
     * Used as the base class for both AmarWave and Channel.
     */
    class EventEmitter {
        constructor() {
            this._listeners = {};
            this._globals = [];
        }
        /** Add a listener for `event`. Returns `this` for chaining. */
        bind(event, fn) {
            if (!this._listeners[event])
                this._listeners[event] = [];
            this._listeners[event].push(fn);
            return this;
        }
        /** Alias for `bind`. */
        on(event, fn) {
            return this.bind(event, fn);
        }
        /**
         * Remove a listener for `event`.
         * If `fn` is omitted, all listeners for that event are removed.
         */
        unbind(event, fn) {
            var _a;
            if (!fn) {
                delete this._listeners[event];
            }
            else {
                this._listeners[event] = ((_a = this._listeners[event]) !== null && _a !== void 0 ? _a : []).filter(f => f !== fn);
            }
            return this;
        }
        /** Alias for `unbind`. */
        off(event, fn) {
            return this.unbind(event, fn);
        }
        /** Listen to every event emitted on this emitter. */
        bind_global(fn) {
            this._globals.push(fn);
            return this;
        }
        /** Remove a global listener (or all if `fn` is omitted). */
        unbind_global(fn) {
            if (!fn)
                this._globals = [];
            else
                this._globals = this._globals.filter(f => f !== fn);
            return this;
        }
        /** @internal Emit an event to all registered listeners. */
        _emit(event, data) {
            var _a;
            ((_a = this._listeners[event]) !== null && _a !== void 0 ? _a : []).slice().forEach(fn => fn(data));
            this._globals.slice().forEach(fn => fn(event, data));
        }
        /**
         * Returns a Promise that resolves with the next emission of `event`.
         * Automatically removes itself after firing once.
         */
        once(event) {
            return new Promise(resolve => {
                const fn = (data) => {
                    this.unbind(event, fn);
                    resolve(data);
                };
                this.bind(event, fn);
            });
        }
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
    class Channel extends EventEmitter {
        /** @internal */
        constructor(name, client) {
            super();
            /** `true` once the server has confirmed the subscription. */
            this.subscribed = false;
            /**
             * Who is on a `presence-` channel: `user_info` by `user_id`. Filled when
             * `subscribed` fires and kept up to date. Empty for other channels.
             */
            this.members = {};
            /** You on a `presence-` channel, as your server signed it. */
            this.me = null;
            /**
             * How many connections are on this channel now. `null` until the server tells
             * it, which needs "Live subscriber count" in the settings of your app.
             */
            this.subscriptionCount = null;
            /** @internal Publishes queued before subscription was confirmed. */
            this._queue = [];
            this.name = name;
            this._aw = client;
        }
        // ── Bind overloads ────────────────────────────────────────────────────────
        /**
         * Listen for a specific event on this channel.
         * The generic `T` types the `data` argument in the callback.
         *
         * @example
         * ch.bind<{ user: string; text: string }>('message', data => {
         *   console.log(data.user, data.text);
         * });
         */
        bind(event, fn) {
            return super.bind(event, fn);
        }
        /** Alias for `bind`. */
        on(event, fn) {
            return super.on(event, fn);
        }
        /** Listen for every event on this channel. */
        bind_global(fn) {
            return super.bind_global(fn);
        }
        // ── Publish ───────────────────────────────────────────────────────────────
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
        publish(event, data) {
            if (!this.subscribed) {
                return new Promise(resolve => {
                    this._queue.push({ event, data, resolve });
                });
            }
            return this._aw._httpPublish(this.name, event, data);
        }
        /**
         * Alias for `publish`. Kept for backwards compatibility.
         * @deprecated Use `publish()` instead.
         */
        trigger(event, data) {
            return this.publish(event, data);
        }
        /** How many people are on this `presence-` channel. */
        get memberCount() {
            return Object.keys(this.members).length;
        }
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
        sendClientEvent(event, data) {
            if (!/^(private|presence)-/.test(this.name)) {
                throw new Error('Client events work only on private- and presence- channels');
            }
            if (!this.subscribed)
                return false;
            return this._aw._sendClientEvent(this.name, event.startsWith('client-') ? event : `client-${event}`, data !== null && data !== void 0 ? data : {});
        }
        // ── Internal ──────────────────────────────────────────────────────────────
        /** @internal Called by AmarWave when subscription_succeeded arrives. */
        _flushQueue() {
            this._queue.splice(0).forEach(({ event, data, resolve }) => {
                this._aw._httpPublish(this.name, event, data).then(resolve);
            });
        }
        /** @internal Delegate to base emitter. */
        _fireEvent(event, data) {
            this._emit(event, data);
        }
        /** @internal Reads who this user is from the signed channel_data. */
        _setMe(channelData) {
            if (!channelData)
                return;
            try {
                const { user_id, user_info } = JSON.parse(channelData);
                this.me = { user_id: String(user_id), user_info };
            }
            catch ( /* the server will refuse it */_a) { /* the server will refuse it */ }
        }
        /** @internal Replaces the member list after a subscription. */
        _setMembers(data) {
            const presence = data === null || data === void 0 ? void 0 : data.presence;
            if (presence)
                this.members = Object.assign({}, presence.hash);
        }
        /** @internal */
        _memberEvent(added, member) {
            var _a;
            if (added)
                this.members[member.user_id] = (_a = member.user_info) !== null && _a !== void 0 ? _a : null;
            else
                delete this.members[member.user_id];
            this._fireEvent(added ? 'member_added' : 'member_removed', member);
        }
    }

    /**
     * Connection proxy object exposed as `aw.connection`.
     * Mirrors state and socket_id from the parent AmarWave instance.
     * Provided for Pusher-compatible API compatibility.
     */
    class Connection extends EventEmitter {
        constructor(getSocketId) {
            super();
            /** @internal Mutable state — set by AmarWave. */
            this._state = 'initialized';
            this._getSocketId = getSocketId;
        }
        /** Current connection state. */
        get state() {
            return this._state;
        }
        /** The socket ID assigned by the server. `null` when disconnected. */
        get socket_id() {
            return this._getSocketId();
        }
        /** @internal Fire a state event on this proxy. */
        _fireState(state, data) {
            this._state = state;
            this._emit(state, data);
        }
        /** @internal Forward an error to connection-level listeners. */
        _fireError(err) {
            this._emit('error', err);
        }
    }

    /** Start of the channel that carries the events for one user. */
    const USER_CHANNEL = '#server-to-user-';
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
    class Watchlist extends EventEmitter {
        constructor() {
            super(...arguments);
            /** IDs of the watched users that are online now. Empty when disconnected. */
            this.online = [];
        }
        /** @internal */
        _changed(events) {
            for (const { name, user_ids: ids } of events) {
                const others = this.online.filter((id) => !ids.includes(id));
                this.online = name === 'online' ? [...others, ...ids] : others;
                this._emit(name, ids);
            }
        }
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
    class User extends EventEmitter {
        constructor() {
            super(...arguments);
            /** Who is online of the users your server put into the `watchlist`. */
            this.watchlist = new Watchlist();
            /** ID of the signed-in user. `null` before the sign-in and when disconnected. */
            this.id = null;
            /** Everything your server signed about the user. */
            this.data = null;
            /** @internal Kept over a reconnect, so that missed events arrive. */
            this._channel = null;
        }
        /** @internal */
        _signedIn(data, client) {
            var _a;
            this.id = String(data['id']);
            this.data = data;
            const name = USER_CHANNEL + this.id;
            if (((_a = this._channel) === null || _a === void 0 ? void 0 : _a.name) !== name) {
                this._channel = new Channel(name, client).bind_global((event, d) => {
                    if (event === 'subscribed')
                        this._emit('signed_in', this.data);
                    else if (!event.startsWith('amarwave'))
                        this._emit(event, d);
                });
            }
            return this._channel;
        }
        /** @internal */
        _left() {
            this.id = null;
            this.data = null;
            this.watchlist.online = [];
            if (this._channel)
                this._channel.subscribed = false;
        }
        /** @internal */
        _failed(message) {
            this._emit('error', message);
        }
    }

    /**
     * Compute HMAC-SHA256 and return as lowercase hex string.
     * Uses the WebCrypto API (available in all modern browsers and Node 18+).
     */
    async function hmacSHA256(secret, message) {
        const enc = new TextEncoder();
        const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
        const buf = await crypto.subtle.sign('HMAC', key, enc.encode(message));
        return Array.from(new Uint8Array(buf))
            .map(b => b.toString(16).padStart(2, '0'))
            .join('');
    }
    /** Generate a short random ID string. */
    function uid() {
        return Math.random().toString(36).slice(2, 10) +
            Math.random().toString(36).slice(2, 10);
    }

    /**
     * Maps cluster shorthand names to their WS and API base URLs.
     * Both "default" and "local" resolve to localhost for development.
     */
    const CLUSTERS = {
        default: {
            ws: 'ws://amarwave.com',
            wss: 'wss://amarwave.com',
            api: 'https://amarwave.com',
        },
        local: {
            ws: 'ws://localhost:3001',
            wss: 'wss://localhost:3001',
            api: 'http://localhost:8000',
        },
        ap1: {
            ws: 'ws://amarwave.com',
            wss: 'wss://amarwave.com',
            api: 'https://amarwave.com',
        },
        ap2: {
            ws: 'ws://amarwave.com',
            wss: 'wss://amarwave.com',
            api: 'https://amarwave.com',
        },
        eu: {
            ws: 'ws://amarwave.com',
            wss: 'wss://amarwave.com',
            api: 'https://amarwave.com',
        },
        us: {
            ws: 'ws://amarwave.com',
            wss: 'wss://amarwave.com',
            api: 'https://amarwave.com',
        },
    };

    /** Known devices tell the server once a day that they still exist. */
    const REFRESH_MS = 24 * 60 * 60 * 1000;
    /** An error from Beams. `status` is the HTTP status, or 0 when there was no answer. */
    class BeamsError extends Error {
        constructor(message, status = 0) {
            super(message);
            this.status = status;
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
    class Beams {
        /** @internal Use `aw.beams()`. */
        constructor(_request, appKey, config = {}) {
            var _a, _b, _c;
            this._request = _request;
            this._queue = Promise.resolve();
            this._cfg = {
                serviceWorker: (_a = config.serviceWorker) !== null && _a !== void 0 ? _a : '/amarwave-sw.js',
                authEndpoint: (_b = config.authEndpoint) !== null && _b !== void 0 ? _b : '/beams/auth',
                auth: (_c = config.auth) !== null && _c !== void 0 ? _c : {},
            };
            this._storageKey = `amarwave-beams:${appKey}`;
        }
        /** Whether this browser can show push notifications. */
        static isSupported() {
            return typeof window !== 'undefined' && window.isSecureContext &&
                'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
        }
        /** The saved state of this browser, or `null` before `start()`. */
        get state() {
            const s = this._load();
            return s && { deviceId: s.deviceId, userId: s.userId, interests: [...s.interests] };
        }
        /**
         * Ask for permission and save this browser. Call it from a click: some
         * browsers show no question otherwise. Safe to call on every visit.
         */
        async start() {
            if (!Beams.isSupported()) {
                throw new BeamsError('This browser does not support push notifications, or the page is not opened with HTTPS.');
            }
            // First of all, as Safari allows the question only directly after a click.
            if (await Notification.requestPermission() !== 'granted') {
                throw new BeamsError('Notifications are not allowed in this browser.');
            }
            return this._run(async () => {
                await this._save();
                return this.state;
            });
        }
        /** Follow an interest (a topic such as "news"). */
        addInterest(name) {
            return this._run(async () => {
                if (!this._need().interests.includes(name))
                    await this._change('interests', { add: [name] });
            });
        }
        /** Stop following an interest. */
        removeInterest(name) {
            return this._run(async () => {
                if (this._need().interests.includes(name))
                    await this._change('interests', { remove: [name] });
            });
        }
        /**
         * Link this browser to a user. Your server confirms it: `authEndpoint` gets
         * `{ user_id, device_id }` and returns `{ auth }`.
         */
        setUser(userId) {
            return this._run(async () => {
                if (this._need().userId === userId)
                    return;
                await this._change('user', async (deviceId) => ({ user_id: userId, auth: await this._sign(userId, deviceId) }));
            });
        }
        /** Unlink the user, for example when they log out. */
        clearUser() {
            return this._run(async () => {
                if (this._need().userId !== null)
                    await this._change('user', { user_id: '' });
            });
        }
        /** Stop notifications and forget this browser. */
        stop() {
            return this._run(async () => {
                var _a;
                const saved = this._load();
                if (Beams.isSupported()) {
                    const registration = await navigator.serviceWorker.getRegistration(this._scope());
                    await ((_a = (await (registration === null || registration === void 0 ? void 0 : registration.pushManager.getSubscription()))) === null || _a === void 0 ? void 0 : _a.unsubscribe());
                }
                localStorage.removeItem(this._storageKey);
                if (saved) {
                    try {
                        await this._post(`/devices/${saved.deviceId}/delete`, { token: saved.token });
                    }
                    catch (e) {
                        if (e.status !== 404)
                            throw e;
                    }
                }
            });
        }
        // ─── Device ───────────────────────────────────────────────────────────────
        /** Create or refresh the push subscription and tell the server about it. */
        async _save() {
            const registration = await this._registration();
            let subscription = await registration.pushManager.getSubscription();
            const saved = this._load();
            if (saved && (subscription === null || subscription === void 0 ? void 0 : subscription.endpoint) === saved.endpoint && Date.now() - saved.savedAt < REFRESH_MS)
                return;
            const { public_key } = await this._post('/config', {});
            if (subscription && encode(subscription.options.applicationServerKey) !== public_key) {
                await subscription.unsubscribe();
                subscription = null;
            }
            subscription !== null && subscription !== void 0 ? subscription : (subscription = await registration.pushManager.subscribe({
                userVisibleOnly: true,
                applicationServerKey: decode(public_key),
            }));
            const device = await this._post('/devices', Object.assign({ subscription: subscription.toJSON() }, (saved && { device_id: saved.deviceId, token: saved.token })));
            this._store(device, { token: '', endpoint: subscription.endpoint });
        }
        /** Change the device. A device that the server deleted is saved again first. */
        async _change(what, body) {
            const send = async () => {
                const saved = this._need();
                const change = typeof body === 'function' ? await body(saved.deviceId) : body;
                this._store(await this._post(`/devices/${saved.deviceId}/${what}`, Object.assign({ token: saved.token }, change)), saved);
            };
            try {
                await send();
            }
            catch (e) {
                if (e.status !== 404)
                    throw e;
                const { interests } = this._need();
                this._patch({ savedAt: 0 });
                await this._save();
                if (interests.length) {
                    const saved = this._need();
                    this._store(await this._post(`/devices/${saved.deviceId}/interests`, { token: saved.token, add: interests }), saved);
                }
                await send();
            }
        }
        async _sign(userId, deviceId) {
            let res;
            try {
                res = await fetch(this._cfg.authEndpoint, {
                    method: 'POST',
                    headers: Object.assign({ 'Content-Type': 'application/json' }, this._cfg.auth.headers),
                    body: JSON.stringify({ user_id: userId, device_id: deviceId }),
                });
            }
            catch (e) {
                throw new BeamsError(`Your server did not answer at ${this._cfg.authEndpoint}: ${e.message}`);
            }
            const json = await res.json().catch(() => ({}));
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
        _scope() {
            return new URL('./amarwave-beams/', new URL(this._cfg.serviceWorker, location.href)).href;
        }
        async _registration() {
            var _a, _b;
            let registration;
            try {
                registration = await navigator.serviceWorker.register(this._cfg.serviceWorker, { scope: this._scope() });
            }
            catch (e) {
                throw new BeamsError(`Could not load ${this._cfg.serviceWorker}. Add amarwave-sw.js to your website. (${e.message})`);
            }
            const worker = (_b = (_a = registration.active) !== null && _a !== void 0 ? _a : registration.waiting) !== null && _b !== void 0 ? _b : registration.installing;
            if (worker && worker.state !== 'activated') {
                await new Promise((resolve, reject) => {
                    const check = () => {
                        if (worker.state === 'activated')
                            resolve();
                        if (worker.state === 'redundant')
                            reject(new BeamsError(`${this._cfg.serviceWorker} could not start.`));
                    };
                    worker.addEventListener('statechange', check);
                    check();
                });
            }
            return registration;
        }
        // ─── Utilities ────────────────────────────────────────────────────────────
        /** One change at a time, also between tabs, as all of them share one device. */
        _run(task) {
            const locked = () => typeof navigator !== 'undefined' && navigator.locks
                ? navigator.locks.request(this._storageKey, task)
                : task();
            const result = this._queue.then(locked, locked);
            this._queue = result.catch(() => undefined);
            return result;
        }
        async _post(path, body) {
            var _a;
            let res;
            try {
                res = await this._request(path, body);
            }
            catch (e) {
                throw new BeamsError(`Could not reach AmarWave: ${e.message}`);
            }
            const json = await res.json().catch(() => ({}));
            if (!res.ok)
                throw new BeamsError((_a = json.message) !== null && _a !== void 0 ? _a : `Request failed (${res.status})`, res.status);
            return json.data;
        }
        _need() {
            const saved = this._load();
            if (!saved)
                throw new BeamsError('Call start() first.');
            return saved;
        }
        _load() {
            var _a;
            try {
                return JSON.parse((_a = localStorage.getItem(this._storageKey)) !== null && _a !== void 0 ? _a : 'null');
            }
            catch (_b) {
                return null;
            }
        }
        _store(device, known) {
            var _a;
            const saved = {
                deviceId: device.device_id,
                token: (_a = device.token) !== null && _a !== void 0 ? _a : known.token,
                endpoint: known.endpoint,
                userId: device.user_id || null,
                interests: device.interests,
                savedAt: Date.now(),
            };
            localStorage.setItem(this._storageKey, JSON.stringify(saved));
        }
        _patch(change) {
            localStorage.setItem(this._storageKey, JSON.stringify(Object.assign(Object.assign({}, this._need()), change)));
        }
    }
    function decode(base64url) {
        const text = atob(base64url.replace(/-/g, '+').replace(/_/g, '/'));
        const bytes = new Uint8Array(text.length);
        for (let i = 0; i < text.length; i++)
            bytes[i] = text.charCodeAt(i);
        return bytes;
    }
    function encode(buffer) {
        return btoa(String.fromCharCode(...new Uint8Array(buffer !== null && buffer !== void 0 ? buffer : new ArrayBuffer(0))))
            .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    }

    /** 10.x.x.x, 127.x.x.x, 172.16.x.x to 172.31.x.x and 192.168.x.x */
    const LOCAL_IPV4 = /^(?:(?:10|127)(?:\.\d{1,3}){3}|172\.(?:1[6-9]|2\d|3[01])(?:\.\d{1,3}){2}|192\.168(?:\.\d{1,3}){2})$/;
    /**
     * True for a server on the developer's own PC or local network. TLS is off by default
     * only for these. Looks at the text of the host and makes no DNS lookup.
     */
    function isLocalServer(cluster, host) {
        const h = host.toLowerCase().replace(/^\[|\]$/g, '');
        return cluster.toLowerCase() === 'local' ||
            h === 'localhost' || h.endsWith('.localhost') || h === '::1' || LOCAL_IPV4.test(h);
    }

    /**
     * A connection over normal HTTPS requests, for networks that block WebSocket.
     * It is used like a WebSocket: one request waits for messages, then the next one.
     */
    const RECEIVE_TIMEOUT = 35000; // the server answers after 20 seconds at the latest
    const GIVE_UP_AFTER = 20000; // the server forgets a client that does not ask for 30 seconds
    const MAX_SEND = 200000;
    /** How long the package does not try WebSocket first, after it was blocked. */
    const BLOCKED_FOR = 3600000;
    const blocked = {}; // host → until when
    function storage() {
        var _a;
        try {
            return (_a = globalThis.window) === null || _a === void 0 ? void 0 : _a.localStorage;
        }
        catch (_b) {
            return undefined;
        } // not allowed
    }
    /** Whether this network blocked WebSocket a short time ago, also on an earlier page. */
    function isBlocked(host) {
        var _a, _b, _c;
        let until = (_a = blocked[host]) !== null && _a !== void 0 ? _a : 0;
        try {
            until = Math.max(until, Number((_c = (_b = storage()) === null || _b === void 0 ? void 0 : _b.getItem(`amarwave-blocked-${host}`)) !== null && _c !== void 0 ? _c : 0));
        }
        catch ( /* not needed */_d) { /* not needed */ }
        return until > Date.now() && until <= Date.now() + BLOCKED_FOR;
    }
    function setBlocked(host, is) {
        var _a, _b;
        const key = `amarwave-blocked-${host}`;
        blocked[host] = is ? Date.now() + BLOCKED_FOR : 0;
        try {
            if (is)
                (_a = storage()) === null || _a === void 0 ? void 0 : _a.setItem(key, String(blocked[host]));
            else
                (_b = storage()) === null || _b === void 0 ? void 0 : _b.removeItem(key);
        }
        catch ( /* not needed */_c) { /* not needed */ }
    }
    /** The server said no, or the connection has ended there. Asking again would not help. */
    class Refused extends Error {
    }
    class PollSocket {
        /** `wsURL` is the address of the WebSocket. */
        constructor(wsURL, openTimeout) {
            this.readyState = 0; // CONNECTING, then 1 OPEN, then 3 CLOSED, like a WebSocket
            this.onopen = null;
            this.onmessage = null;
            /** The server answered, without a message. */
            this.onalive = null;
            this.onerror = null;
            this.onclose = null;
            this._session = '';
            this._n = 0;
            this._queue = [];
            this._sending = false;
            this._requests = new Set();
            this._hidden = () => this._ended();
            const [path, query] = wsURL.replace(/^ws/, 'http').split('?');
            this._url = `${path}/poll/`;
            void this._run(`open?${query}`, openTimeout);
        }
        send(message) {
            this._queue.push(message);
            if (!this._sending)
                void this._flush();
        }
        close() {
            var _a;
            if (this.readyState === 3)
                return;
            this.readyState = 3;
            this._requests.forEach((r) => r.abort());
            const target = globalThis;
            (_a = target.removeEventListener) === null || _a === void 0 ? void 0 : _a.call(target, 'pagehide', this._hidden);
            if (this._session)
                this._post('close', this._body(), 5000, true).catch(() => { });
        }
        async _run(open, openTimeout) {
            var _a, _b, _c;
            try {
                const first = await this._ask(open, '', openTimeout);
                if (!first.session)
                    throw new Error('Invalid answer');
                this._session = first.session;
                if (this.readyState === 3) {
                    this._post('close', this._body(), 5000, true).catch(() => { });
                    return;
                }
                this.readyState = 1;
                const target = globalThis;
                (_a = target.addEventListener) === null || _a === void 0 ? void 0 : _a.call(target, 'pagehide', this._hidden);
                (_b = this.onopen) === null || _b === void 0 ? void 0 : _b.call(this);
                this._take(first);
            }
            catch (e) {
                if (this.readyState === 3)
                    return;
                (_c = this.onerror) === null || _c === void 0 ? void 0 : _c.call(this, e);
                this._ended();
                return;
            }
            for (let failing = 0; this.readyState === 1;) {
                try {
                    const answer = await this._ask('receive', this._body(`"n":${this._n}`), RECEIVE_TIMEOUT);
                    failing = 0;
                    this._take(answer);
                }
                catch (e) {
                    failing || (failing = Date.now());
                    if (e instanceof Refused || Date.now() - failing > GIVE_UP_AFTER)
                        this._ended();
                    else
                        await new Promise((resolve) => setTimeout(resolve, 1000));
                }
            }
        }
        _take(answer) {
            var _a, _b;
            this._n = answer.n; // confirmed with the next request
            if (answer.messages.length === 0 && this.readyState === 1)
                (_a = this.onalive) === null || _a === void 0 ? void 0 : _a.call(this);
            for (const message of answer.messages) {
                if (this.readyState !== 1)
                    return;
                (_b = this.onmessage) === null || _b === void 0 ? void 0 : _b.call(this, { data: JSON.stringify(message) });
            }
            if (answer.closed)
                this._ended(answer.closed);
        }
        /** One request at a time, so that the messages arrive in order. */
        async _flush() {
            this._sending = true;
            try {
                while (this.readyState === 1) {
                    await null; // what is sent in the same moment goes together
                    let count = 0;
                    for (let size = 0; count < this._queue.length; count++) {
                        size += this._queue[count].length;
                        if (count > 0 && size > MAX_SEND)
                            break;
                    }
                    if (count === 0)
                        break;
                    await this._post('send', this._body(`"messages":[${this._queue.splice(0, count).join(',')}]`), 15000);
                }
            }
            catch (_a) {
                this._ended(); // nobody knows whether it arrived: start again
            }
            finally {
                this._sending = false;
            }
        }
        _body(rest) {
            return `{"session":${JSON.stringify(this._session)}${rest ? `,${rest}` : ''}}`;
        }
        async _ask(action, body, timeout) {
            const answer = JSON.parse(await this._post(action, body, timeout)); // not JSON: a login page
            if (typeof (answer === null || answer === void 0 ? void 0 : answer.n) !== 'number' || !Array.isArray(answer.messages))
                throw new Error('Invalid answer');
            return answer;
        }
        async _post(action, body, timeout, keepalive = false) {
            var _a;
            const abort = new AbortController();
            const timer = setTimeout(() => abort.abort(), timeout);
            if (!keepalive)
                this._requests.add(abort);
            try {
                // Text needs no extra request to ask for permission (CORS).
                const res = await fetch(this._url + action, {
                    method: 'POST', headers: { 'Content-Type': 'text/plain' }, body, keepalive, signal: abort.signal,
                });
                const text = await res.text();
                if (res.ok)
                    return text;
                let reason = '';
                try {
                    reason = (_a = JSON.parse(text).error) !== null && _a !== void 0 ? _a : '';
                }
                catch ( /* not from us */_b) { /* not from us */ }
                const error = `Connection refused: ${reason || res.status}`;
                throw reason && res.status < 500 ? new Refused(error) : new Error(error);
            }
            finally {
                clearTimeout(timer);
                this._requests.delete(abort);
            }
        }
        _ended(code) {
            var _a;
            if (this.readyState === 3)
                return;
            this.close();
            (_a = this.onclose) === null || _a === void 0 ? void 0 : _a.call(this, { code });
        }
    }

    function checkUserId(value) {
        const id = String(value !== null && value !== void 0 ? value : '');
        if (!id || new TextEncoder().encode(id).length > 164)
            throw new Error('The user needs an id of 1 to 164 characters');
        return id;
    }
    /** Close code of the server after `disconnectUser()`. */
    const USER_DISCONNECTED = 4009;
    /**
     * AmarWave real-time WebSocket client.
     *
     * @example
     * const aw = new AmarWave({ appKey: 'KEY', appSecret: 'SECRET' });
     * const ch = aw.subscribe('public-chat');
     * ch.bind('message', data => console.log(data));
     * ch.publish('message', { user: 'Ali', text: 'Hello!' });
     */
    class AmarWave extends EventEmitter {
        // ─── Constructor ──────────────────────────────────────────────────────────
        constructor(config) {
            var _a, _b, _c, _d, _e, _f, _g, _h, _j, _k, _l, _m, _o, _p, _q, _r, _s, _t, _u, _v, _w, _x, _y, _z, _0;
            super();
            // ── Public ────────────────────────────────────────────────────────────────
            /** Socket ID assigned by the server. `null` when disconnected. */
            this.socketId = null;
            /** Current connection state. */
            this.state = 'initialized';
            /** The signed-in user. See `signin()`. */
            this.user = new User();
            this._ws = null;
            /** The connection without WebSocket: in use, or still trying next to a slow WebSocket. */
            this._poll = null;
            this._pollTimer = null;
            this._probe = null;
            this._probeTimer = null;
            this._fallbackAfter = 5000;
            this._probeAfter = 60000;
            this._channels = {};
            this._retries = 0;
            /** `connect()` was called, and nobody disconnected since. */
            this._wanted = false;
            this._connTimer = null;
            this._actTimer = null;
            this._pongTimer = null;
            this._reTimer = null;
            this._beams = null;
            this._signin = false;
            this._signingIn = null;
            this._unlisten = null;
            const cluster = (_a = config.cluster) !== null && _a !== void 0 ? _a : 'default';
            const raw = {
                appKey: (_b = config.appKey) !== null && _b !== void 0 ? _b : '',
                appSecret: (_c = config.appSecret) !== null && _c !== void 0 ? _c : '',
                wsHost: (_d = config.wsHost) !== null && _d !== void 0 ? _d : 'localhost',
                wsPort: (_e = config.wsPort) !== null && _e !== void 0 ? _e : 3001,
                wssPort: (_f = config.wssPort) !== null && _f !== void 0 ? _f : 443,
                apiHost: (_g = config.apiHost) !== null && _g !== void 0 ? _g : '',
                apiPort: (_h = config.apiPort) !== null && _h !== void 0 ? _h : 8000,
                apiPath: (_j = config.apiPath) !== null && _j !== void 0 ? _j : '/api/v1/trigger',
                wsPath: (_k = config.wsPath) !== null && _k !== void 0 ? _k : '/ws',
                // A cluster that is not in the list is used as the hostname
                forceTLS: (_l = config.forceTLS) !== null && _l !== void 0 ? _l : !isLocalServer(cluster, config.wsHost || cluster),
                cluster,
                authEndpoint: (_m = config.authEndpoint) !== null && _m !== void 0 ? _m : '/broadcasting/auth',
                userAuthEndpoint: (_o = config.userAuthEndpoint) !== null && _o !== void 0 ? _o : '/broadcasting/user-auth',
                auth: (_p = config.auth) !== null && _p !== void 0 ? _p : { headers: {} },
                reconnectDelay: (_q = config.reconnectDelay) !== null && _q !== void 0 ? _q : 1000,
                maxReconnectDelay: (_r = config.maxReconnectDelay) !== null && _r !== void 0 ? _r : 30000,
                maxRetries: (_s = config.maxRetries) !== null && _s !== void 0 ? _s : 0,
                activityTimeout: (_t = config.activityTimeout) !== null && _t !== void 0 ? _t : 25000,
                pongTimeout: (_u = config.pongTimeout) !== null && _u !== void 0 ? _u : 15000,
                connectTimeout: (_v = config.connectTimeout) !== null && _v !== void 0 ? _v : 20000,
                fallback: (_w = config.fallback) !== null && _w !== void 0 ? _w : true,
                disableStats: (_x = config.disableStats) !== null && _x !== void 0 ? _x : false,
                enabledTransports: (_y = config.enabledTransports) !== null && _y !== void 0 ? _y : ['ws'],
            };
            // Resolve cluster → fill wsHost/wsPort/wssPort/apiHost/apiPort
            // Only when the caller did NOT explicitly provide wsHost.
            if (!config.wsHost) {
                const clusterKey = ((_z = raw.cluster) !== null && _z !== void 0 ? _z : 'default').toLowerCase();
                const clusterCfg = CLUSTERS[clusterKey];
                const useTLS = raw.forceTLS || raw.enabledTransports.includes('wss');
                if (clusterCfg) {
                    // Named cluster (e.g. 'default', 'local', 'ap1')
                    const baseUrl = useTLS ? clusterCfg.wss : clusterCfg.ws;
                    try {
                        const parsed = new URL(baseUrl);
                        raw.wsHost = parsed.hostname;
                        raw.wsPort = parseInt(parsed.port) || (useTLS ? 443 : 80);
                        raw.wssPort = parseInt(new URL(clusterCfg.wss).port) || 443;
                        if (!config.apiHost) {
                            const apiParsed = new URL(clusterCfg.api);
                            raw.apiHost = apiParsed.hostname;
                            raw.apiPort = parseInt(apiParsed.port) ||
                                (clusterCfg.api.startsWith('https') ? 443 : 80);
                        }
                    }
                    catch ( /* leave defaults if URL parse fails */_1) { /* leave defaults if URL parse fails */ }
                }
                else if (raw.cluster && raw.cluster !== 'default') {
                    // Raw hostname passed as cluster (e.g. 'amarwave.com', 'localhost')
                    raw.wsHost = raw.cluster;
                    raw.wssPort = 443;
                    raw.wsPort = useTLS ? 443 : 3001;
                    if (!config.apiHost) {
                        raw.apiHost = raw.cluster;
                        raw.apiPort = useTLS ? 443 : 8000;
                    }
                }
            }
            if (!raw.apiHost)
                raw.apiHost = raw.wsHost;
            this._cfg = raw;
            this._apiTLS = (_0 = config.forceTLS) !== null && _0 !== void 0 ? _0 : !isLocalServer(cluster, raw.apiHost);
            this.connection = new Connection(() => this.socketId);
        }
        // ─── Public API ───────────────────────────────────────────────────────────
        /**
         * Open the WebSocket. No-op if already connected/connecting.
         * Returns `this` for chaining.
         */
        connect() {
            if (this._ws &&
                (this._ws.readyState === WebSocket.OPEN ||
                    this._ws.readyState === WebSocket.CONNECTING))
                return this;
            this._reset();
            this._wanted = true;
            this._retries = 0;
            this._listen();
            this._openSocket();
            return this;
        }
        /**
         * Close the connection. No auto-reconnect will fire after this.
         * Returns `this` for chaining.
         */
        disconnect() {
            var _a;
            this._wanted = false;
            (_a = this._unlisten) === null || _a === void 0 ? void 0 : _a.call(this);
            this._drop('user');
            return this;
        }
        /** How it is connected now: `'http'` on a network that blocks WebSocket. */
        get transport() {
            if (this.state !== 'connected')
                return null;
            return this._ws === this._poll ? 'http' : 'websocket';
        }
        /**
         * See now whether the connection still works, and connect again if not. The
         * package does this by itself when the internet returns and when the page is
         * shown again.
         */
        checkConnection() {
            if (!this._wanted)
                return this;
            if (!this._ws) {
                this._clearTimers();
                this._retries = 0;
                this._openSocket();
            }
            else if (this.state === 'connected' && this._pongTimer === null) {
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
        subscribe(channelName) {
            if (this._channels[channelName])
                return this._channels[channelName];
            const ch = new Channel(channelName, this);
            this._channels[channelName] = ch;
            if (this.state === 'connected') {
                void this._doSubscribe(ch);
            }
            else {
                this.connect();
            }
            return ch;
        }
        /**
         * Unsubscribe from a channel and remove it.
         */
        unsubscribe(channelName) {
            if (!this._channels[channelName])
                return this;
            this._rawSend({ event: 'amarwave:unsubscribe', data: { channel: channelName } });
            delete this._channels[channelName];
            return this;
        }
        /**
         * Get an already-subscribed channel by name. Returns `null` if not found.
         */
        channel(channelName) {
            var _a;
            return (_a = this._channels[channelName]) !== null && _a !== void 0 ? _a : null;
        }
        /**
         * Top-level publish shortcut. No need to hold a channel reference.
         * POSTs to the HTTP API. Returns `Promise<boolean>`.
         *
         * @example
         * aw.publish('public-chat', 'message', { user: 'Ali', text: 'Hi' });
         */
        publish(channelName, event, data) {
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
        signin() {
            this._signin = true;
            if (this.state !== 'connected')
                this.connect();
            else if (this.user.id === null)
                void this._doSignin();
            return this;
        }
        /**
         * Send an event to every device on which a user is signed in. For your server:
         * needs the App Secret.
         *
         * @example
         * await aw.sendToUser('user-12', 'new-order', { id: 5 });
         */
        sendToUser(userId, event, data) {
            return this._httpPublish(USER_CHANNEL + userId, event, data);
        }
        /**
         * Close every connection on which a user is signed in. For your server: needs
         * the App Secret. The user can connect again, unless your `userAuthEndpoint`
         * refuses them.
         */
        disconnectUser(userId) {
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
        async authenticateUser(socketId, user) {
            // The browser sends the socket ID. With a ":" it could change what is signed.
            if (!/^[\w-]+\.[\w-]+$/.test(socketId))
                throw new Error('Invalid socket ID');
            if (!this._cfg.appSecret)
                throw new Error('authenticateUser() needs appSecret');
            const id = checkUserId(user === null || user === void 0 ? void 0 : user.id);
            const user_data = JSON.stringify(Object.assign(Object.assign({}, user), { id }));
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
        async authorizeCall(request, userId) {
            var _a;
            if (!this._cfg.appSecret)
                throw new Error('authorizeCall() needs appSecret');
            const to = Array.isArray(request === null || request === void 0 ? void 0 : request.to) ? request.to.map(String) : [];
            if (to.length < 1 || to.length > 49)
                throw new Error('to must have 1 to 49 user IDs');
            const bytes = new TextEncoder().encode(JSON.stringify({
                user_id: checkUserId(userId), to: to.map(checkUserId), video: request.video === true,
                call_id: String((_a = request.call_id) !== null && _a !== void 0 ? _a : ''), time: Math.floor(Date.now() / 1000),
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
        beams(config) {
            var _a;
            return (_a = this._beams) !== null && _a !== void 0 ? _a : (this._beams = new Beams((path, body) => fetch(`${this._apiOrigin()}/api/v1/beams/browser${path}`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(Object.assign({ app_key: this._cfg.appKey }, body)),
            }), this._cfg.appKey, config));
        }
        bind(event, fn) {
            return super.bind(event, fn);
        }
        /** Protocol, host and port of the HTTP API, as `https://amarwave.com`. */
        get apiUrl() {
            return this._apiOrigin();
        }
        _apiOrigin() {
            const c = this._cfg;
            // Port 443 implies HTTPS regardless of forceTLS (cloud cluster resolves to 443)
            const useTLS = this._apiTLS || c.apiPort === 443;
            const proto = useTLS ? 'https' : 'http';
            const defaultPort = useTLS ? 443 : 80;
            const portStr = c.apiPort === defaultPort ? '' : `:${c.apiPort}`;
            return `${proto}://${c.apiHost}${portStr}`;
        }
        // ─── HTTP publish ─────────────────────────────────────────────────────────
        /** @internal Called by Channel.publish() and aw.publish(). */
        async _httpPublish(channelName, event, data) {
            return this._httpPost(this._cfg.apiPath, { channel: channelName, name: event, data }, 'publish');
        }
        async _httpPost(path, body, what) {
            const c = this._cfg;
            try {
                const res = await fetch(this._apiOrigin() + path, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(Object.assign({ app_key: c.appKey, app_secret: c.appSecret }, body)),
                });
                if (!res.ok) {
                    const j = await res.json().catch(() => ({}));
                    console.warn(`[AmarWave] ${what} failed`, res.status, j);
                    return false;
                }
                return true;
            }
            catch (e) {
                console.warn(`[AmarWave] ${what} error:`, e.message);
                return false;
            }
        }
        /** @internal Called by Channel.sendClientEvent(). */
        _sendClientEvent(channel, event, data) {
            var _a;
            if (((_a = this._ws) === null || _a === void 0 ? void 0 : _a.readyState) !== WebSocket.OPEN)
                return false;
            this._ws.send(JSON.stringify({ event, channel, data }));
            return true;
        }
        // ─── WebSocket lifecycle ──────────────────────────────────────────────────
        _buildWsURL() {
            const c = this._cfg;
            const useTLS = c.forceTLS ||
                (Array.isArray(c.enabledTransports) &&
                    c.enabledTransports.includes('wss') &&
                    !c.enabledTransports.includes('ws'));
            const proto = useTLS ? 'wss' : 'ws';
            const port = useTLS ? c.wssPort : c.wsPort;
            const defaultPort = useTLS ? 443 : 80;
            const portStr = port === defaultPort ? '' : `:${port}`;
            return `${proto}://${c.wsHost}${portStr}${c.wsPath}?app_key=${encodeURIComponent(c.appKey)}&members=1`;
        }
        _openSocket() {
            this._setState('connecting');
            if (!this._wanted)
                return; // a listener called disconnect()
            this._connTimer = setTimeout(() => {
                this._onError(new Error('Connecting took too long'));
                this._drop();
            }, this._cfg.connectTimeout);
            const fallback = this._cfg.fallback && typeof fetch === 'function';
            if (fallback && isBlocked(this._cfg.wsHost)) {
                this._openPoll();
                return;
            }
            let ws;
            try {
                ws = new WebSocket(this._buildWsURL());
            }
            catch (e) {
                if (fallback) {
                    this._openPoll();
                }
                else {
                    this._clearConnTimer();
                    this._onError(e);
                }
                return;
            }
            this._ws = ws;
            // A socket that was given up can still report something later.
            const failed = () => fallback && this.socketId === null;
            ws.onopen = () => { if (ws === this._ws)
                this._onOpen(); };
            ws.onmessage = (e) => { if (ws === this._ws)
                this._onRawMessage(e); };
            ws.onerror = () => { if (ws === this._ws && !failed())
                this._onError(new Error('WebSocket error')); };
            ws.onclose = (e) => {
                if (ws !== this._ws)
                    return;
                if (failed())
                    this._openPoll();
                else
                    this._onClose(e === null || e === void 0 ? void 0 : e.code);
            };
            // Some networks do not refuse a WebSocket, it just never opens.
            if (fallback)
                this._pollTimer = setTimeout(() => this._openPoll(ws), this._fallbackAfter);
        }
        /** Connects without WebSocket. Next to `slow`, a WebSocket that may still open: the first one wins. */
        _openPoll(slow = null) {
            var _a;
            if (this._pollTimer !== null) {
                clearTimeout(this._pollTimer);
                this._pollTimer = null;
            }
            const poll = (_a = this._poll) !== null && _a !== void 0 ? _a : (this._poll = this._newPoll());
            this._ws = slow !== null && slow !== void 0 ? slow : poll;
        }
        _newPoll() {
            const poll = new PollSocket(this._buildWsURL(), this._cfg.connectTimeout);
            poll.onopen = () => {
                if (poll !== this._poll)
                    return;
                const slow = this._ws;
                this._ws = poll;
                if (slow !== poll)
                    slow === null || slow === void 0 ? void 0 : slow.close();
                setBlocked(this._cfg.wsHost, true);
                this._probeTimer = setTimeout(() => this._probeWebSocket(), this._probeAfter);
                this._onOpen();
            };
            poll.onmessage = (e) => { if (poll === this._ws)
                this._onRawMessage(e); };
            poll.onalive = () => { if (poll === this._ws) {
                this._clearPongTimer();
                this._resetActivity();
            } };
            poll.onerror = (e) => { if (poll === this._ws)
                this._onError(e); };
            poll.onclose = (e) => {
                if (poll !== this._poll)
                    return;
                this._poll = null;
                if (this.socketId === null)
                    setBlocked(this._cfg.wsHost, false); // no better: begin with WebSocket next time
                if (poll === this._ws)
                    this._onClose(e.code);
            };
            return poll;
        }
        /** Changes back when WebSocket works again, for example on another network. */
        _probeWebSocket() {
            const again = () => {
                this._endProbe();
                setBlocked(this._cfg.wsHost, true);
                this._probeTimer = setTimeout(() => this._probeWebSocket(), BLOCKED_FOR);
            };
            this._probeTimer = setTimeout(again, this._cfg.connectTimeout);
            try {
                const probe = this._probe = new WebSocket(this._buildWsURL());
                probe.onerror = () => { }; // onclose follows
                probe.onclose = () => { if (probe === this._probe)
                    again(); };
                probe.onmessage = () => {
                    if (probe !== this._probe)
                        return;
                    setBlocked(this._cfg.wsHost, false);
                    this._drop();
                    this.checkConnection();
                };
            }
            catch (_a) {
                again();
            }
        }
        _endProbe() {
            if (this._probeTimer !== null) {
                clearTimeout(this._probeTimer);
                this._probeTimer = null;
            }
            const probe = this._probe;
            this._probe = null;
            probe === null || probe === void 0 ? void 0 : probe.close();
        }
        /** Closes the socket without waiting for the answer, which a dead one never gives. */
        _drop(reason) {
            const ws = this._ws;
            this._onClose();
            if (reason)
                ws === null || ws === void 0 ? void 0 : ws.close(1000, reason);
            else
                ws === null || ws === void 0 ? void 0 : ws.close();
        }
        _onOpen() {
            this._resetActivity();
        }
        _onRawMessage(raw) {
            this._clearPongTimer(); // any message shows that the connection works
            this._resetActivity();
            let msg;
            try {
                msg = JSON.parse(raw.data);
            }
            catch (_a) {
                return;
            }
            if (typeof msg.data === 'string') {
                try {
                    msg.data = JSON.parse(msg.data);
                }
                catch ( /* leave as string */_b) { /* leave as string */ }
            }
            this._handleMessage(msg);
        }
        /** The channel of a message, also the one with the events for the user. */
        _channelOf(msg) {
            var _a, _b, _c;
            const name = (_a = msg.channel) !== null && _a !== void 0 ? _a : '';
            return (_b = this._channels[name]) !== null && _b !== void 0 ? _b : (((_c = this.user._channel) === null || _c === void 0 ? void 0 : _c.name) === name ? this.user._channel : undefined);
        }
        _handleMessage(msg) {
            var _a, _b, _c, _d, _e;
            switch (msg.event) {
                case 'amarwave:connection_established': {
                    const d = msg.data;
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
                    if (this._signin)
                        void this._doSignin();
                    break;
                }
                case 'amarwave:error': {
                    const errData = msg.data;
                    const errMsg = typeof errData === 'object' ? errData.message : errData;
                    if (errMsg === null || errMsg === void 0 ? void 0 : errMsg.startsWith('user sign-in'))
                        this.user._failed(errMsg);
                    this._onError(new Error(errMsg !== null && errMsg !== void 0 ? errMsg : 'Server error'));
                    break;
                }
                case 'amarwave:signin_success': {
                    const user = JSON.parse(msg.data.user_data);
                    void this._doSubscribe(this.user._signedIn(user, this));
                    break;
                }
                case 'amarwave_internal:watchlist_events':
                    this.user.watchlist._changed(msg.data.events);
                    break;
                case 'amarwave_internal:subscription_count': {
                    const ch = this._channelOf(msg);
                    if (ch) {
                        ch.subscriptionCount = msg.data.subscription_count;
                        ch._fireEvent('subscription_count', ch.subscriptionCount);
                    }
                    break;
                }
                case 'amarwave:cache_miss':
                    (_a = this._channelOf(msg)) === null || _a === void 0 ? void 0 : _a._fireEvent('cache_miss');
                    break;
                case 'amarwave:disconnected':
                    // The server closed the connections of this user: do not come back.
                    if (((_b = msg.data) === null || _b === void 0 ? void 0 : _b.code) === USER_DISCONNECTED)
                        this._wanted = false;
                    this._emit(msg.event, { channel: msg.channel, data: msg.data });
                    break;
                case 'amarwave:pong':
                    break;
                case 'amarwave_internal:subscription_succeeded': {
                    const ch = this._channelOf(msg);
                    if (ch) {
                        ch.subscribed = true;
                        (_c = ch._lastEventId) !== null && _c !== void 0 ? _c : (ch._lastEventId = msg.id);
                        ch._setMembers(msg.data);
                        ch._fireEvent('subscribed', msg.data);
                        ch._fireEvent('amarwave_internal:subscription_succeeded', msg.data);
                        ch._flushQueue();
                    }
                    break;
                }
                case 'amarwave_internal:subscription_error': {
                    const ch = this._channels[(_d = msg.channel) !== null && _d !== void 0 ? _d : ''];
                    if (ch)
                        ch._fireEvent('error', msg.data);
                    break;
                }
                case 'amarwave_internal:member_added':
                case 'amarwave_internal:member_removed': {
                    const ch = this._channels[(_e = msg.channel) !== null && _e !== void 0 ? _e : ''];
                    if (ch)
                        ch._memberEvent(msg.event.endsWith('added'), msg.data);
                    break;
                }
                default:
                    {
                        const ch = this._channelOf(msg);
                        if (ch) {
                            if (msg.id)
                                ch._lastEventId = msg.id;
                            ch._fireEvent(msg.event, msg.data);
                        }
                    }
                    // Bubble to instance listeners
                    this._emit(msg.event, { channel: msg.channel, data: msg.data });
            }
        }
        _onError(err) {
            this._emit('error', err);
            this.connection._fireError(err);
            this.connection._fireState(this.state);
        }
        _onClose(code) {
            this._reset();
            if (code === USER_DISCONNECTED)
                this._wanted = false;
            const max = this._cfg.maxRetries;
            if (!this._wanted) ;
            else if (max > 0 && this._retries >= max) {
                console.warn('[AmarWave] Max reconnect attempts reached.');
            }
            else {
                this._reTimer = setTimeout(() => this._openSocket(), this._delay(this._retries++));
            }
            this._setState('disconnected'); // last, because a listener may call connect()
        }
        /** Ends the attempt without WebSocket, unless it is `socket`. */
        _keepOnly(socket) {
            const poll = this._poll;
            if (poll === null || poll === socket)
                return;
            this._poll = null;
            poll.close();
        }
        /** Forgets the socket and everything that belongs to it. */
        _reset() {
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
        _delay(tries) {
            const delay = Math.min(this._cfg.reconnectDelay * 2 ** tries, this._cfg.maxReconnectDelay);
            return delay * (0.5 + Math.random() / 2);
        }
        /** Notices that the internet is back or that the page is shown again. */
        _listen() {
            var _a;
            const target = globalThis;
            if (this._unlisten || typeof target.addEventListener !== 'function')
                return; // Node.js
            const check = () => { this.checkConnection(); };
            const shown = () => { var _a; if (((_a = target.document) === null || _a === void 0 ? void 0 : _a.visibilityState) === 'visible')
                check(); };
            target.addEventListener('online', check);
            target.addEventListener('pageshow', check);
            (_a = target.document) === null || _a === void 0 ? void 0 : _a.addEventListener('visibilitychange', shown);
            this._unlisten = () => {
                var _a, _b, _c;
                (_a = target.removeEventListener) === null || _a === void 0 ? void 0 : _a.call(target, 'online', check);
                (_b = target.removeEventListener) === null || _b === void 0 ? void 0 : _b.call(target, 'pageshow', check);
                (_c = target.document) === null || _c === void 0 ? void 0 : _c.removeEventListener('visibilitychange', shown);
                this._unlisten = null;
            };
        }
        // ─── User sign-in ─────────────────────────────────────────────────────────
        async _doSignin() {
            const socketId = this.socketId;
            if (this._signingIn === socketId)
                return;
            this._signingIn = socketId;
            const signed = await this._askServer(this._cfg.userAuthEndpoint, {}, () => this._signin, (message) => this.user._failed(message));
            if (this._signingIn === socketId)
                this._signingIn = null;
            if (signed)
                this._rawSend({ event: 'amarwave:signin', data: { auth: signed['auth'], user_data: signed['user_data'] } });
        }
        // ─── Channel subscribe ────────────────────────────────────────────────────
        async _doSubscribe(ch) {
            const name = ch.name;
            const payload = {
                event: 'amarwave:subscribe',
                data: { channel: name },
            };
            try {
                if (name.startsWith('presence-')) {
                    if (this._cfg.appSecret) {
                        const cd = JSON.stringify({ user_id: uid(), user_info: {} });
                        const sig = await hmacSHA256(this._cfg.appSecret, `${this.socketId}:${name}:${cd}`);
                        payload.data['auth'] = `${this._cfg.appKey}:${sig}`;
                        payload.data['channel_data'] = cd;
                    }
                    else {
                        if (!await this._serverAuth(ch, payload))
                            return;
                    }
                }
                else if (name.startsWith('private-')) {
                    if (this._cfg.appSecret) {
                        const sig = await hmacSHA256(this._cfg.appSecret, `${this.socketId}:${name}`);
                        payload.data['auth'] = `${this._cfg.appKey}:${sig}`;
                    }
                    else {
                        if (!await this._serverAuth(ch, payload))
                            return;
                    }
                }
            }
            catch (e) {
                ch._fireEvent('error', e.message);
                return;
            }
            // After a reconnect the server first sends what this channel missed.
            if (ch._lastEventId)
                payload.data['last_event_id'] = ch._lastEventId;
            ch._setMe(payload.data['channel_data']);
            this._rawSend(payload);
        }
        async _serverAuth(ch, payload) {
            const signed = await this._askServer(this._cfg.authEndpoint, { channel_name: ch.name }, () => this._channels[ch.name] === ch, (message) => ch._fireEvent('error', message));
            if (signed)
                Object.assign(payload.data, signed);
            return signed !== null;
        }
        /**
         * Asks the website's own server for a signature. On a bad network it asks again, as
         * long as the connection is the same and `wanted`. A refusal is final. `failed`
         * hears about the first problem and about a refusal.
         */
        async _askServer(url, body, wanted, failed) {
            var _a, _b;
            const socketId = this.socketId;
            const same = () => socketId !== null && socketId === this.socketId && wanted();
            for (let tries = 0; same(); tries++) {
                let refused = false;
                const abort = new AbortController();
                const timer = setTimeout(() => abort.abort(), this._cfg.connectTimeout);
                try {
                    const res = await fetch(url, {
                        method: 'POST',
                        headers: Object.assign({ 'Content-Type': 'application/json' }, ((_b = (_a = this._cfg.auth) === null || _a === void 0 ? void 0 : _a.headers) !== null && _b !== void 0 ? _b : {})),
                        body: JSON.stringify(Object.assign({ socket_id: socketId }, body)),
                        signal: abort.signal,
                    });
                    if (res.ok) {
                        const signed = await res.json();
                        return same() ? signed : null; // connected again meanwhile
                    }
                    refused = res.status < 500 && res.status !== 408 && res.status !== 429;
                    throw new Error(`Auth failed: ${res.status}`);
                }
                catch (e) {
                    if (!same())
                        return null;
                    const message = abort.signal.aborted ? 'Auth took too long' : e.message;
                    if (tries === 0 || refused)
                        failed(message);
                    if (refused)
                        return null;
                    console.warn(`[AmarWave] ${message}, trying again`);
                }
                finally {
                    clearTimeout(timer);
                }
                await new Promise((resolve) => setTimeout(resolve, this._delay(tries)));
            }
            return null;
        }
        // ─── Utilities ────────────────────────────────────────────────────────────
        _rawSend(payload) {
            var _a;
            if (((_a = this._ws) === null || _a === void 0 ? void 0 : _a.readyState) === WebSocket.OPEN) {
                this._ws.send(JSON.stringify(payload));
            }
        }
        _setState(s) {
            this.state = s;
            this._emit(s);
            this.connection._fireState(s);
        }
        _resetActivity() {
            this._clearActivityTimer();
            this._actTimer = setTimeout(() => this._ping(), this._cfg.activityTimeout);
        }
        _ping() {
            this._clearPongTimer();
            this._rawSend({ event: 'amarwave:ping', data: this._cfg.disableStats ? { stats: false } : {} });
            this._pongTimer = setTimeout(() => {
                console.warn('[AmarWave] Pong timeout — reconnecting');
                this._drop();
            }, this._cfg.pongTimeout);
        }
        _clearConnTimer() {
            if (this._connTimer !== null) {
                clearTimeout(this._connTimer);
                this._connTimer = null;
            }
            if (this._pollTimer !== null) {
                clearTimeout(this._pollTimer);
                this._pollTimer = null;
            }
        }
        _clearActivityTimer() {
            if (this._actTimer !== null) {
                clearTimeout(this._actTimer);
                this._actTimer = null;
            }
        }
        _clearPongTimer() {
            if (this._pongTimer !== null) {
                clearTimeout(this._pongTimer);
                this._pongTimer = null;
            }
        }
        _clearTimers() {
            this._clearConnTimer();
            this._clearActivityTimer();
            this._clearPongTimer();
            if (this._reTimer !== null) {
                clearTimeout(this._reTimer);
                this._reTimer = null;
            }
        }
    }

    return AmarWave;

}));
//# sourceMappingURL=amarwave.umd.js.map
