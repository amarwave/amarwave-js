import { EventEmitter } from './EventEmitter';
import { Channel } from './Channel';
/** Start of the channel that carries the events for one user. */
export declare const USER_CHANNEL = "#server-to-user-";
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
export declare class User extends EventEmitter {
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
