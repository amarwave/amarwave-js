/**
 * A connection over normal HTTPS requests, for networks that block WebSocket.
 * It is used like a WebSocket: one request waits for messages, then the next one.
 */
/** How long the package does not try WebSocket first, after it was blocked. */
export declare const BLOCKED_FOR = 3600000;
/** Whether this network blocked WebSocket a short time ago, also on an earlier page. */
export declare function isBlocked(host: string): boolean;
export declare function setBlocked(host: string, is: boolean): void;
export declare class PollSocket {
    readyState: number;
    onopen: (() => void) | null;
    onmessage: ((e: {
        data: string;
    }) => void) | null;
    /** The server answered, without a message. */
    onalive: (() => void) | null;
    onerror: ((e: Error) => void) | null;
    onclose: ((e: {
        code?: number;
    }) => void) | null;
    private _url;
    private _session;
    private _n;
    private _queue;
    private _sending;
    private _requests;
    private _hidden;
    /** `wsURL` is the address of the WebSocket. */
    constructor(wsURL: string, openTimeout: number);
    send(message: string): void;
    close(): void;
    private _run;
    private _take;
    /** One request at a time, so that the messages arrive in order. */
    private _flush;
    private _body;
    private _ask;
    private _post;
    private _ended;
}
