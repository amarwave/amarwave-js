import type { BeamsConfig, BeamsState } from './types';
/** Sends a request to /api/v1/beams/browser. @internal */
export type BeamsRequest = (path: string, body: Record<string, unknown>) => Promise<Response>;
/** An error from Beams. `status` is the HTTP status, or 0 when there was no answer. */
export declare class BeamsError extends Error {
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
export declare class Beams {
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
