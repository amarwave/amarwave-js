/** Where a user is in a call. */
export type PersonState = 'ringing' | 'in' | 'rejected' | 'busy' | 'missed' | 'left' | 'removed';

/**
 * - `incoming`: somebody calls, and you did not answer yet
 * - `connecting`: you called or accepted, picture and sound are being connected
 * - `connected`: you are in the call. The others may still ring, see `people`
 * - `reconnecting`: the network is gone, it comes back by itself
 * - `ended`: over, see `endReason`
 */
export type CallState = 'incoming' | 'connecting' | 'connected' | 'reconnecting' | 'ended';

export interface MediaOptions {
  /**
   * Your own microphone or camera tracks, in place of the ones the browser asks
   * for. You stop them yourself.
   */
  tracks?: MediaStreamTrack[];
}

export interface StartOptions extends MediaOptions {
  /** A video call. Without it, a call with sound only. */
  video?: boolean;
}

export interface CallsConfig {
  /**
   * The address on your server that allows a call. It gets `{ to, video, call_id }`
   * and answers with `authorizeCall()`.
   * @default "/call/auth"
   */
  authEndpoint?: string;
  /** Extra headers for `authEndpoint`, as for a CSRF token. */
  auth?: { headers?: Record<string, string> };
}

/** @internal A call as AmarWave sends it. */
export interface CallView {
  id:      string;
  video:   boolean;
  by:      string;
  people:  Record<string, PersonState>;
  version: number;
  ended?:  string;
  key?:    string;
}

/** @internal */
export interface Pass {
  url:   string;
  token: string;
}

/** What this package uses of `amarwave-js`. */
export interface AmarWaveClient {
  readonly apiUrl: string;
  readonly user: {
    readonly id: string | null;
    bind(event: string, fn: (data: any) => void): unknown;
  };
}

export class CallsError extends Error {
  /** `status` is the HTTP status when a server refused. */
  constructor(message: string, readonly status?: number) {
    super(message);
    this.name = 'CallsError';
  }
}
