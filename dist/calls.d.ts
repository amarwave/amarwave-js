/** Typed events. `E` maps the name of an event to the arguments of its listeners. */
declare class Emitter<E extends {
    [K in keyof E]: unknown[];
}> {
    private _listeners;
    /** Add a listener. Returns `this` for chaining. */
    on<K extends keyof E>(event: K, fn: (...args: E[K]) => void): this;
    /** Remove a listener, or all listeners of the event. */
    off<K extends keyof E>(event: K, fn?: (...args: E[K]) => void): this;
}

interface ShowOptions {
    /** The name to show for a user ID. */
    name?: (userId: string) => string;
}

/** Where a user is in a call. */
type PersonState = 'ringing' | 'in' | 'rejected' | 'busy' | 'missed' | 'left' | 'removed';
/**
 * - `incoming`: somebody calls, and you did not answer yet
 * - `connecting`: you called or accepted, picture and sound are being connected
 * - `connected`: you are in the call. The others may still ring, see `people`
 * - `reconnecting`: the network is gone, it comes back by itself
 * - `ended`: over, see `endReason`
 */
type CallState = 'incoming' | 'connecting' | 'connected' | 'reconnecting' | 'ended';
interface MediaOptions {
    /**
     * Your own microphone or camera tracks, in place of the ones the browser asks
     * for. You stop them yourself.
     */
    tracks?: MediaStreamTrack[];
}
interface StartOptions extends MediaOptions {
    /** A video call. Without it, a call with sound only. */
    video?: boolean;
}
interface CallsConfig {
    /**
     * The address on your server that allows a call. It gets `{ to, video, call_id }`
     * and answers with `authorizeCall()`.
     * @default "/call/auth"
     */
    authEndpoint?: string;
    /** Extra headers for `authEndpoint`, as for a CSRF token. */
    auth?: {
        headers?: Record<string, string>;
    };
}
/** What this package uses of `amarwave-js`. */
interface AmarWaveClient {
    readonly apiUrl: string;
    readonly user: {
        readonly id: string | null;
        bind(event: string, fn: (data: any) => void): unknown;
    };
}
declare class CallsError extends Error {
    readonly status?: number | undefined;
    /** `status` is the HTTP status when a server refused. */
    constructor(message: string, status?: number | undefined);
}

interface CallEvents {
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
declare class Call extends Emitter<CallEvents> {
    private _calls;
    readonly me: string;
    readonly id: string;
    /** The user who started the call. */
    readonly from: string;
    /** Is this a video call? A call with sound only can change to video. */
    video: boolean;
    state: CallState;
    /** Everybody who was called, with where they are. */
    people: Record<string, PersonState>;
    /** Why the call ended: `hung up`, `rejected`, `busy`, `no answer`, `cancelled`, `ended`, `removed`, `connection lost`, ... */
    endReason: string | null;
    private _version;
    private _key;
    private _room;
    private _lk;
    private _own;
    private _videos;
    private _sounds;
    private _tiles;
    private _timer;
    private _accepting;
    on<K extends keyof CallEvents>(event: K, fn: (...args: CallEvents[K]) => void): this;
    /** Answer. Asks for the microphone, and the camera in a video call, first. */
    accept(options?: MediaOptions): Promise<void>;
    /** Do not answer. */
    reject(): Promise<void>;
    /** Leave the call. It goes on when two others are still in it. */
    hangUp(): Promise<void>;
    mute(): Promise<void>;
    unmute(): Promise<void>;
    get muted(): boolean;
    cameraOff(): Promise<void>;
    /** Only in a video call. See `changeToVideo()`. */
    cameraOn(options?: MediaOptions): Promise<void>;
    get cameraIsOn(): boolean;
    /** Make this a video call for everybody and turn on the own camera. The others turn on theirs with `cameraOn()`. */
    changeToVideo(options?: MediaOptions): Promise<void>;
    private _setMicrophone;
    private _setCamera;
    /** Ring more users. Your server is asked first, as for a new call. */
    add(to: string | number | (string | number)[]): Promise<void>;
    /** Mute somebody, who can unmute again. Only for the user who started the call. */
    muteUser(userId: string | number): Promise<void>;
    /** Take somebody out of the call, or stop ringing. Only for the user who started the call. */
    removeUser(userId: string | number): Promise<void>;
    /** End the call for everybody. Only for the user who started it. */
    endForAll(): Promise<void>;
    /**
     * Show everybody as a grid in an element, and keep it up to date. The sound
     * does not need this. For a design of your own use `videoOf()`.
     */
    showIn(element: string | HTMLElement, options?: ShowOptions): this;
    /** The `<video>` element of a user, or `null` without a picture. Put it anywhere on your page. */
    videoOf(userId: string): HTMLVideoElement | null;
    /** Is this user connected without sound? */
    isMuted(userId: string): boolean;
    /** After `sound-blocked`: call this in a click. */
    startSound(): Promise<void>;
    private _person;
    private _need;
    private _do;
    private _set;
    private _lost;
    private _giveUp;
    private _show;
    private _hide;
}

interface CallsEvents {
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
declare class AmarWaveCalls extends Emitter<CallsEvents> {
    private _aw;
    private _config;
    /** The call that rings or runs in this tab. */
    current: Call | null;
    private _starting;
    /** News of calls that `start()` does not know yet, as an answer can be faster. */
    private _early;
    constructor(_aw: AmarWaveClient, _config?: CallsConfig);
    /** Can this browser make calls? Also `false` on a page without HTTPS. */
    static isSupported(): boolean;
    /**
     * Call one user or a group. Asks for the microphone, and the camera in a video
     * call, before anybody rings. When everybody is busy, the call is `ended` at once.
     */
    start(to: string | number | (string | number)[], options?: StartOptions): Promise<Call>;
    private _news;
}

export { AmarWaveCalls, Call, CallsError, AmarWaveCalls as default };
export type { AmarWaveClient, CallEvents, CallState, CallsConfig, CallsEvents, MediaOptions, PersonState, ShowOptions, StartOptions };
