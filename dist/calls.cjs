/*! AmarWave Calls v2.8.3 - MIT License */
'use strict';

Object.defineProperty(exports, '__esModule', { value: true });

/** Typed events. `E` maps the name of an event to the arguments of its listeners. */
class Emitter {
    constructor() {
        this._listeners = new Map();
    }
    /** Add a listener. Returns `this` for chaining. */
    on(event, fn) {
        this._listeners.set(event, [...(this._listeners.get(event) ?? []), fn]);
        return this;
    }
    /** Remove a listener, or all listeners of the event. */
    off(event, fn) {
        this._listeners.set(event, fn ? (this._listeners.get(event) ?? []).filter((f) => f !== fn) : []);
        return this;
    }
    /** @internal An error in one listener must not stop the call or the other listeners. */
    _emit(event, ...args) {
        for (const fn of this._listeners.get(event) ?? []) {
            try {
                fn(...args);
            }
            catch (e) {
                console.error(e);
            }
        }
    }
}

/**
 * Fills the box with the picture, but shows it whole when more than 30% would
 * be cut off: a phone held upright in a wide box looks zoomed otherwise.
 */
function fit(box) {
    const video = box.querySelector('video');
    if (!video?.videoWidth || !box.clientHeight)
        return;
    const ratio = (video.videoWidth / video.videoHeight) / (box.clientWidth / box.clientHeight);
    video.style.objectFit = Math.min(ratio, 1 / ratio) < 0.7 ? 'contain' : 'cover';
}
/**
 * The simple grid of `showIn()`. Change the look with CSS: `.aw-call`,
 * `.aw-call-person` (with `data-user`, `data-speaking`, `data-muted`) and `.aw-call-name`.
 */
class Tiles {
    constructor(_call, parent, _options) {
        this._call = _call;
        this._options = _options;
        this._grid = document.createElement('div');
        this._tiles = new Map();
        this._sizes = typeof ResizeObserver === 'undefined' ? null
            : new ResizeObserver((changes) => changes.forEach((c) => fit(c.target)));
        this._grid.className = 'aw-call';
        this._grid.style.cssText = 'display:grid;gap:8px;grid-template-columns:repeat(auto-fit,minmax(min(100%,240px),1fr))';
        parent.append(this._grid);
    }
    update() {
        const call = this._call;
        const shown = Object.keys(call.people).filter((id) => call.people[id] === 'in' || call.people[id] === 'ringing');
        // The own picture comes last.
        shown.sort((a, b) => Number(a === call.me) - Number(b === call.me));
        for (const [id, tile] of this._tiles) {
            if (!shown.includes(id)) {
                this._sizes?.unobserve(tile.box);
                tile.box.remove();
                this._tiles.delete(id);
            }
        }
        shown.forEach((id, i) => {
            const { box, name } = this._tiles.get(id) ?? this._add(id);
            if (this._grid.children[i] !== box)
                this._grid.insertBefore(box, this._grid.children[i] ?? null);
            const muted = call.people[id] === 'in' && call.isMuted(id);
            box.toggleAttribute('data-muted', muted);
            name.textContent = (this._options.name?.(id) ?? id) + (call.people[id] === 'ringing' ? ' …' : muted ? ' 🔇' : '');
            const video = call.videoOf(id);
            const old = box.querySelector('video');
            if (old !== video) {
                old?.remove();
                if (video) {
                    video.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;object-fit:cover' + (id === call.me ? ';transform:scaleX(-1)' : '');
                    box.prepend(video);
                    video.onresize = () => fit(box); // also when a phone is turned
                    fit(box);
                    void video.play?.()?.catch(() => { });
                }
            }
        });
    }
    _add(id) {
        const box = document.createElement('div');
        box.className = 'aw-call-person';
        box.dataset.user = id;
        box.style.cssText = 'position:relative;aspect-ratio:16/9;overflow:hidden;border-radius:10px;background:#111827';
        const name = document.createElement('span');
        name.className = 'aw-call-name';
        name.style.cssText = 'position:absolute;left:8px;bottom:8px;padding:2px 8px;border-radius:6px;background:rgba(0,0,0,.65);color:#fff;font:14px system-ui,sans-serif';
        box.append(name);
        const tile = { box, name };
        this._tiles.set(id, tile);
        this._sizes?.observe(box);
        return tile;
    }
    speaking(ids) {
        for (const [id, { box }] of this._tiles) {
            const on = ids.includes(id);
            box.toggleAttribute('data-speaking', on);
            box.style.boxShadow = on ? 'inset 0 0 0 3px #10b981' : '';
        }
    }
    remove() {
        this._sizes?.disconnect();
        this._grid.remove();
    }
}

class CallsError extends Error {
    /** `status` is the HTTP status when a server refused. */
    constructor(message, status) {
        super(message);
        this.status = status;
        this.name = 'CallsError';
    }
}

/** Without network for so long, the call is over. */
const GIVE_UP = 30000;
/** AmarWave ends a ring after 45 seconds. This is for when that news never arrives. */
const RING = 55000;
/** After the media server closed the connection, so long for the news why. */
const WHY = 3000;
/**
 * One call. You get it from `calls.start()` or from the event `incoming`.
 *
 * @example
 * call.showIn('#videos');
 * call.on('ended', (reason) => console.log(reason));
 * hangUpButton.onclick = () => call.hangUp();
 */
class Call extends Emitter {
    /** @internal */
    constructor(_calls, view, me, state) {
        super();
        this._calls = _calls;
        this.me = me;
        /** Why the call ended: `hung up`, `rejected`, `busy`, `no answer`, `cancelled`, `ended`, `removed`, `connection lost`, ... */
        this.endReason = null;
        this._room = null;
        this._lk = null;
        this._own = [];
        this._videos = new Map();
        this._sounds = new Set();
        this._tiles = null;
        this._accepting = false;
        this.id = view.id;
        this.from = view.by;
        this.video = view.video;
        this.people = view.people;
        this.state = state;
        this._version = view.version;
        this._key = view.key ?? '';
        if (state === 'incoming')
            this._timer = setTimeout(() => this._end('missed'), RING);
    }
    on(event, fn) {
        super.on(event, fn);
        if (event === 'ended' && this.state === 'ended') {
            queueMicrotask(() => fn(this.endReason));
        }
        return this;
    }
    // ─── Answer and leave ──────────────────────────────────────────────────────
    /** Answer. Asks for the microphone, and the camera in a video call, first. */
    async accept(options = {}) {
        if (this.state !== 'incoming' || this._accepting)
            throw new CallsError('This call is not ringing');
        this._accepting = true;
        try {
            const lk = await this._calls._livekit();
            const tracks = await getTracks(lk, this.video, options.tracks);
            try {
                // It may have ended while the browser asked for the camera.
                if (this.state !== 'incoming')
                    throw new CallsError('This call is over');
                const { call, pass } = await this._do('accept');
                if (this.state !== 'ended')
                    this._set('connecting');
                this._apply(call);
                if (this.state === 'ended')
                    throw new CallsError('This call is over');
                void this._join(lk, pass, tracks);
            }
            catch (e) {
                tracks.forEach((t) => t.stop());
                throw e;
            }
        }
        finally {
            this._accepting = false;
        }
    }
    /** Do not answer. */
    async reject() {
        if (this.state !== 'incoming')
            return;
        this._end('rejected');
        await this._do('reject').catch(ignoreOver);
    }
    /** Leave the call. It goes on when two others are still in it. */
    async hangUp() {
        if (this.state === 'incoming')
            return this.reject();
        if (this.state === 'ended')
            return;
        this._end('hung up');
        await this._do('leave').catch(ignoreOver);
    }
    // ─── Microphone and camera ─────────────────────────────────────────────────
    mute() { return this._setMicrophone(false); }
    unmute() { return this._setMicrophone(true); }
    get muted() { return this.isMuted(this.me); }
    cameraOff() { return this._setCamera(false); }
    /** Only in a video call. See `changeToVideo()`. */
    async cameraOn(options = {}) {
        if (!this.video)
            throw new CallsError('This is an audio call. Use changeToVideo().');
        await this._setCamera(true, options.tracks);
    }
    get cameraIsOn() {
        const pub = this._person(this.me)?.getTrackPublication(this._lk.Track.Source.Camera);
        return !!pub && !pub.isMuted;
    }
    /** Make this a video call for everybody and turn on the own camera. The others turn on theirs with `cameraOn()`. */
    async changeToVideo(options = {}) {
        this._need();
        if (!this.video)
            this._apply((await this._do('video')).call);
        await this.cameraOn(options);
    }
    async _setMicrophone(on) {
        await this._need().localParticipant.setMicrophoneEnabled(on);
    }
    async _setCamera(on, own) {
        const room = this._need();
        const me = room.localParticipant;
        const Source = this._lk.Track.Source;
        if (!on || me.getTrackPublication(Source.Camera)) {
            await me.setCameraEnabled(on);
            return;
        }
        // The permission comes from the media server, a moment after the change to video.
        const allowed = () => { const s = me.permissions?.canPublishSources ?? []; return s.length === 0 || s.includes(1); };
        for (let i = 0; !allowed() && i < 50; i++)
            await new Promise((r) => setTimeout(r, 100));
        const [track] = await getTracks(this._lk, true, own, false);
        if (!track)
            throw new CallsError('No camera');
        if (this._room !== room)
            return track.stop();
        this._own.push(track);
        await me.publishTrack(track);
    }
    // ─── Others ────────────────────────────────────────────────────────────────
    /** Ring more users. Your server is asked first, as for a new call. */
    async add(to) {
        this._need();
        const { call } = await this._calls._order([to].flat(), this.video, this.id);
        this._apply(call);
    }
    /** Mute somebody, who can unmute again. Only for the user who started the call. */
    async muteUser(userId) {
        await this._do('mute', { who: String(userId) });
    }
    /** Take somebody out of the call, or stop ringing. Only for the user who started the call. */
    async removeUser(userId) {
        this._apply((await this._do('remove', { who: String(userId) })).call);
    }
    /** End the call for everybody. Only for the user who started it. */
    async endForAll() {
        this._apply((await this._do('end')).call);
    }
    // ─── Picture and sound ─────────────────────────────────────────────────────
    /**
     * Show everybody as a grid in an element, and keep it up to date. The sound
     * does not need this. For a design of your own use `videoOf()`.
     */
    showIn(element, options = {}) {
        const box = typeof element === 'string' ? document.querySelector(element) : element;
        if (!box)
            throw new CallsError(`No element for ${String(element)}`);
        this._tiles?.remove();
        this._tiles = null;
        if (this.state !== 'ended') {
            this._tiles = new Tiles(this, box, options);
            this._tiles.update();
        }
        return this;
    }
    /** The `<video>` element of a user, or `null` without a picture. Put it anywhere on your page. */
    videoOf(userId) {
        return this._videos.get(userId) ?? null;
    }
    /** Is this user connected without sound? */
    isMuted(userId) {
        const pub = this._person(userId)?.getTrackPublication(this._lk.Track.Source.Microphone);
        return !pub || pub.isMuted;
    }
    /** After `sound-blocked`: call this in a click. */
    async startSound() {
        await this._room?.startAudio();
    }
    // ─── Inside ────────────────────────────────────────────────────────────────
    _person(userId) {
        return userId === this.me ? this._room?.localParticipant : this._room?.remoteParticipants.get(userId);
    }
    _need() {
        if (!this._room)
            throw new CallsError('You are not in this call');
        return this._room;
    }
    _do(action, more) {
        return this._calls._post(`/${this.id}/${action}`, { ...more, user_id: this.me, key: this._key });
    }
    /** @internal Takes over news of AmarWave. Older news than known is ignored. */
    _apply(view) {
        if (this.state === 'ended' || (view.version <= this._version && !view.ended))
            return;
        this._version = view.version;
        this._key = view.key || this._key;
        this.people = view.people;
        this.video = view.video;
        const mine = view.people[this.me];
        if (view.ended)
            return this._end(this.state === 'incoming' && mine === 'missed' ? 'missed' : view.ended);
        if (this.state === 'incoming') {
            if (mine === 'missed')
                return this._end('missed');
            if (mine !== 'ringing' && !this._accepting)
                return this._end('answered on another device');
        }
        else if (mine !== 'in') {
            return this._end(mine === 'removed' ? 'removed' : 'connection lost');
        }
        this._emit('people', this.people);
        this._tiles?.update();
    }
    /** @internal The connection to AmarWave is back: ask what happened in between. */
    async _refresh() {
        if (this.state === 'ended' || this._accepting)
            return;
        try {
            this._apply((await this._do('state')).call);
        }
        catch (e) {
            if (e.status === 410)
                this._end(this.state === 'incoming' ? 'missed' : 'ended');
        }
    }
    _set(state) {
        if (this.state === state || this.state === 'ended')
            return;
        this.state = state;
        this._emit('state', state);
    }
    /** @internal */
    async _join(lk, pass, tracks) {
        clearTimeout(this._timer);
        this._lk = lk;
        this._own = tracks;
        const room = this._room = new lk.Room({ adaptiveStream: true, dynacast: true });
        const E = lk.RoomEvent;
        const news = (p) => { this._emit('media', p.identity); this._tiles?.update(); };
        room
            .on(E.TrackSubscribed, (track, _pub, p) => this._show(track, p))
            .on(E.TrackUnsubscribed, (track, _pub, p) => this._hide(track, p))
            .on(E.LocalTrackPublished, (pub, p) => { if (pub.videoTrack)
            this._show(pub.videoTrack, p);
        else
            news(p); })
            .on(E.TrackMuted, (_pub, p) => news(p))
            .on(E.TrackUnmuted, (_pub, p) => news(p))
            .on(E.ParticipantConnected, news)
            .on(E.ParticipantDisconnected, news)
            .on(E.ActiveSpeakersChanged, (list) => {
            const ids = list.map((p) => p.identity);
            this._emit('speaking', ids);
            this._tiles?.speaking(ids);
        })
            .on(E.AudioPlaybackStatusChanged, () => { if (!room.canPlaybackAudio)
            this._emit('sound-blocked'); })
            .on(E.SignalReconnecting, () => this._lost())
            .on(E.Reconnecting, () => this._lost())
            .on(E.Reconnected, () => { clearTimeout(this._timer); this._set('connected'); })
            .on(E.Disconnected, () => {
            if (this._room !== room || this.state === 'ended')
                return;
            // Mostly the call ended or this user was removed, and AmarWave says so in a moment.
            clearTimeout(this._timer);
            this._timer = setTimeout(() => this._giveUp('connection lost'), this.state === 'connecting' ? 0 : WHY);
        });
        try {
            await room.connect(pass.url, pass.token);
            for (const track of tracks) {
                if (this._room !== room)
                    return;
                await room.localParticipant.publishTrack(track);
            }
            if (this._room !== room)
                return;
            clearTimeout(this._timer);
            this._set('connected');
            this._tiles?.update();
        }
        catch (e) {
            if (this._room !== room)
                return;
            console.warn('[AmarWave] call:', e);
            this._giveUp('could not connect');
        }
    }
    _lost() {
        if (this.state !== 'connected')
            return;
        this._set('reconnecting');
        clearTimeout(this._timer);
        this._timer = setTimeout(() => this._giveUp('connection lost'), GIVE_UP);
    }
    _giveUp(reason) {
        if (this.state === 'ended')
            return;
        this._end(reason);
        void this._do('leave').catch(() => { });
    }
    _show(track, p) {
        const element = track.attach();
        if (track.kind === 'video') {
            const video = element;
            video.playsInline = true;
            if (p.identity === this.me)
                video.muted = true;
            this._videos.set(p.identity, video);
        }
        else {
            element.style.display = 'none';
            document.body.append(element);
            this._sounds.add(element);
        }
        this._emit('media', p.identity);
        this._tiles?.update();
    }
    _hide(track, p) {
        for (const element of track.detach()) {
            element.remove();
            this._sounds.delete(element);
            if (this._videos.get(p.identity) === element)
                this._videos.delete(p.identity);
        }
        this._emit('media', p.identity);
        this._tiles?.update();
    }
    /** @internal */
    _end(reason) {
        if (this.state === 'ended')
            return;
        clearTimeout(this._timer);
        const room = this._room;
        this._room = null;
        this._own.forEach((t) => t.stop());
        this._own = [];
        void room?.disconnect().catch(() => { });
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
function ignoreOver(e) {
    if (e.status !== 410)
        throw e;
}
/** The microphone, and with `video` the camera. The browser asks the user. */
async function getTracks(lk, video, own, audio = true) {
    if (own) {
        const S = lk.Track.Source;
        return own.filter((t) => (t.kind === 'video' ? video : audio)).map((t) => {
            const track = t.kind === 'video' ? new lk.LocalVideoTrack(t, undefined, true) : new lk.LocalAudioTrack(t, undefined, true);
            track.source = t.kind === 'video' ? S.Camera : S.Microphone;
            track.stop = () => { };
            return track;
        });
    }
    if (!globalThis.navigator?.mediaDevices?.getUserMedia) {
        throw new CallsError('The browser gives camera and microphone only to pages with HTTPS, or on localhost.');
    }
    try {
        return await lk.createLocalTracks({ audio, video: video ? { resolution: lk.VideoPresets.h540.resolution } : false });
    }
    catch (e) {
        const what = !audio ? 'camera' : video ? 'camera or microphone' : 'microphone';
        const { name } = e;
        if (name === 'NotAllowedError' || name === 'SecurityError')
            throw new CallsError(`The ${what} is not allowed in this browser.`);
        if (name === 'NotFoundError')
            throw new CallsError(`No ${what} found.`);
        if (name === 'NotReadableError')
            throw new CallsError(`The ${what} is in use by another program.`);
        throw e;
    }
}

const TIMEOUT = 20000;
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
class AmarWaveCalls extends Emitter {
    constructor(_aw, _config = {}) {
        super();
        this._aw = _aw;
        this._config = _config;
        /** The call that rings or runs in this tab. */
        this.current = null;
        this._starting = false;
        /** News of calls that `start()` does not know yet, as an answer can be faster. */
        this._early = [];
        if (typeof _aw?.apiUrl !== 'string')
            throw new CallsError('AmarWaveCalls needs the client of amarwave-js 2.8 or newer');
        _aw.user.bind('aw-call', (view) => this._news(view));
        _aw.user.bind('signed_in', () => { void this.current?._refresh(); });
    }
    /** Can this browser make calls? Also `false` on a page without HTTPS. */
    static isSupported() {
        return typeof RTCPeerConnection !== 'undefined' && !!globalThis.navigator?.mediaDevices?.getUserMedia;
    }
    /**
     * Call one user or a group. Asks for the microphone, and the camera in a video
     * call, before anybody rings. When everybody is busy, the call is `ended` at once.
     */
    async start(to, options = {}) {
        const me = this._aw.user.id;
        if (!me)
            throw new CallsError('Sign in first: aw.signin()');
        if (this._starting || this.current)
            throw new CallsError('There is a call already');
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
                if (call.state === 'ended')
                    tracks.forEach((t) => t.stop());
                else
                    void call._join(lk, pass, tracks);
                return call;
            }
            catch (e) {
                tracks.forEach((t) => t.stop());
                throw e;
            }
        }
        finally {
            this._starting = false;
            this._early = [];
        }
    }
    _news(view) {
        const me = this._aw.user.id;
        if (!me)
            return;
        if (this.current?.id === view.id)
            return this.current._apply(view);
        if (this._starting)
            this._early.push(view);
        // In another call AmarWave does not ring. An old call of this tab may still be open here.
        if (view.ended || view.people[me] !== 'ringing' || this.current)
            return;
        this.current = new Call(this, view, me, 'incoming');
        void this._livekit().catch(() => { });
        this._emit('incoming', this.current);
    }
    /** @internal */
    _over(call) {
        if (this.current === call)
            this.current = null;
    }
    /** @internal The big part, loaded only when there is a call. */
    _livekit() {
        return import('./calls-engine.esm.js');
    }
    /** @internal Asks the customer's server, then AmarWave rings. */
    async _order(to, video, callId) {
        const signed = await send(this._config.authEndpoint ?? '/call/auth', { to: to.map(String), video, ...(callId ? { call_id: callId } : {}) }, this._config.auth?.headers);
        if (!signed?.auth || !signed?.call)
            throw new CallsError('Your server did not answer with authorizeCall()');
        return this._post('', { auth: signed.auth, call: signed.call });
    }
    /** @internal */
    async _post(path, body) {
        return (await send(`${this._aw.apiUrl}/api/v1/calls${path}`, body)).data;
    }
}
async function send(url, body, headers) {
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), TIMEOUT);
    try {
        const res = await fetch(url, {
            method: 'POST', signal: abort.signal, body: JSON.stringify(body),
            headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...headers },
        });
        const answer = await res.json().catch(() => null);
        if (!res.ok)
            throw new CallsError(String(answer?.message || answer?.error || `The server answered ${res.status}`), res.status);
        return answer;
    }
    catch (e) {
        if (e instanceof CallsError)
            throw e;
        throw new CallsError(abort.signal.aborted ? 'The server does not answer' : 'The server cannot be reached');
    }
    finally {
        clearTimeout(timer);
    }
}

exports.AmarWaveCalls = AmarWaveCalls;
exports.Call = Call;
exports.CallsError = CallsError;
exports.default = AmarWaveCalls;
