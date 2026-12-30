import { EventEmitter }           from './EventEmitter';
import type { EventListener, GlobalEventListener, Member } from './types';

interface QueuedPublish {
  event:   string;
  data:    unknown;
  resolve: (ok: boolean) => void;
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
export class Channel extends EventEmitter {
  /** The channel name (e.g. "public-chat", "private-orders"). */
  readonly name: string;

  /** `true` once the server has confirmed the subscription. */
  subscribed: boolean = false;

  /**
   * Who is on a `presence-` channel: `user_info` by `user_id`. Filled when
   * `subscribed` fires and kept up to date. Empty for other channels.
   */
  members: Record<string, unknown> = {};

  /** You on a `presence-` channel, as your server signed it. */
  me: Member | null = null;

  /**
   * How many connections are on this channel now. `null` until the server tells
   * it, which needs "Live subscriber count" in the settings of your app.
   */
  subscriptionCount: number | null = null;

  /** @internal The last event received, or where the subscription started. */
  _lastEventId?: string;

  /** @internal Back-reference to the parent AmarWave client. */
  private _aw: {
    _httpPublish(channel: string, event: string, data: unknown): Promise<boolean>;
    _sendClientEvent(channel: string, event: string, data: unknown): boolean;
  };

  /** @internal Publishes queued before subscription was confirmed. */
  private _queue: QueuedPublish[] = [];

  /** @internal */
  constructor(
    name: string,
    client: {
      _httpPublish(channel: string, event: string, data: unknown): Promise<boolean>;
      _sendClientEvent(channel: string, event: string, data: unknown): boolean;
    },
  ) {
    super();
    this.name = name;
    this._aw  = client;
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
  bind<T = unknown>(event: string, fn: EventListener<T>): this {
    return super.bind(event, fn);
  }

  /** Alias for `bind`. */
  on<T = unknown>(event: string, fn: EventListener<T>): this {
    return super.on(event, fn);
  }

  /** Listen for every event on this channel. */
  bind_global(fn: GlobalEventListener): this {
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
  publish<T = unknown>(event: string, data: T): Promise<boolean> {
    if (!this.subscribed) {
      return new Promise<boolean>(resolve => {
        this._queue.push({ event, data, resolve });
      });
    }
    return this._aw._httpPublish(this.name, event, data);
  }

  /**
   * Alias for `publish`. Kept for backwards compatibility.
   * @deprecated Use `publish()` instead.
   */
  trigger<T = unknown>(event: string, data: T): Promise<boolean> {
    return this.publish(event, data);
  }

  /** How many people are on this `presence-` channel. */
  get memberCount(): number {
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
  sendClientEvent<T = unknown>(event: string, data: T): boolean {
    if (!/^(private|presence)-/.test(this.name)) {
      throw new Error('Client events work only on private- and presence- channels');
    }
    if (!this.subscribed) return false;
    return this._aw._sendClientEvent(this.name, event.startsWith('client-') ? event : `client-${event}`, data ?? {});
  }

  // ── Internal ──────────────────────────────────────────────────────────────

  /** @internal Called by AmarWave when subscription_succeeded arrives. */
  _flushQueue(): void {
    this._queue.splice(0).forEach(({ event, data, resolve }) => {
      this._aw._httpPublish(this.name, event, data).then(resolve);
    });
  }

  /** @internal Delegate to base emitter. */
  _fireEvent(event: string, data?: unknown): void {
    this._emit(event, data);
  }

  /** @internal Reads who this user is from the signed channel_data. */
  _setMe(channelData?: string): void {
    if (!channelData) return;
    try {
      const { user_id, user_info } = JSON.parse(channelData) as Member;
      this.me = { user_id: String(user_id), user_info };
    } catch { /* the server will refuse it */ }
  }

  /** @internal Replaces the member list after a subscription. */
  _setMembers(data: unknown): void {
    const presence = (data as { presence?: { hash?: Record<string, unknown> } } | null)?.presence;
    if (presence) this.members = { ...presence.hash };
  }

  /** @internal */
  _memberEvent(added: boolean, member: Member): void {
    if (added) this.members[member.user_id] = member.user_info ?? null;
    else delete this.members[member.user_id];
    this._fireEvent(added ? 'member_added' : 'member_removed', member);
  }
}
