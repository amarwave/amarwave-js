import { EventEmitter } from './EventEmitter';
import { Channel }      from './Channel';

/** Start of the channel that carries the events for one user. */
export const USER_CHANNEL = '#server-to-user-';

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
export class Watchlist extends EventEmitter {
  /** IDs of the watched users that are online now. Empty when disconnected. */
  online: string[] = [];

  /** @internal */
  _changed(events: { name: string; user_ids: string[] }[]): void {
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
export class User extends EventEmitter {
  /** Who is online of the users your server put into the `watchlist`. */
  readonly watchlist = new Watchlist();

  /** ID of the signed-in user. `null` before the sign-in and when disconnected. */
  id: string | null = null;

  /** Everything your server signed about the user. */
  data: Record<string, unknown> | null = null;

  /** @internal Kept over a reconnect, so that missed events arrive. */
  _channel: Channel | null = null;

  /** @internal */
  _signedIn(data: Record<string, unknown>, client: ConstructorParameters<typeof Channel>[1]): Channel {
    this.id   = String(data['id']);
    this.data = data;
    const name = USER_CHANNEL + this.id;
    if (this._channel?.name !== name) {
      this._channel = new Channel(name, client).bind_global((event, d) => {
        if (event === 'subscribed') this._emit('signed_in', this.data);
        else if (!event.startsWith('amarwave')) this._emit(event, d);
      });
    }
    return this._channel;
  }

  /** @internal */
  _left(): void {
    this.id   = null;
    this.data = null;
    this.watchlist.online = [];
    if (this._channel) this._channel.subscribed = false;
  }

  /** @internal */
  _failed(message: string): void {
    this._emit('error', message);
  }
}
