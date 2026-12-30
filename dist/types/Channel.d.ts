import { EventEmitter } from './EventEmitter';
import type { EventListener, GlobalEventListener, Member } from './types';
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
export declare class Channel extends EventEmitter {
    /** The channel name (e.g. "public-chat", "private-orders"). */
    readonly name: string;
    /** `true` once the server has confirmed the subscription. */
    subscribed: boolean;
    /**
     * Who is on a `presence-` channel: `user_info` by `user_id`. Filled when
     * `subscribed` fires and kept up to date. Empty for other channels.
     */
    members: Record<string, unknown>;
    /** You on a `presence-` channel, as your server signed it. */
    me: Member | null;
    /**
     * How many connections are on this channel now. `null` until the server tells
     * it, which needs "Live subscriber count" in the settings of your app.
     */
    subscriptionCount: number | null;
    /** @internal The last event received, or where the subscription started. */
    _lastEventId?: string;
    /** @internal Back-reference to the parent AmarWave client. */
    private _aw;
    /** @internal Publishes queued before subscription was confirmed. */
    private _queue;
    /** @internal */
    constructor(name: string, client: {
        _httpPublish(channel: string, event: string, data: unknown): Promise<boolean>;
        _sendClientEvent(channel: string, event: string, data: unknown): boolean;
    });
    /**
     * Listen for a specific event on this channel.
     * The generic `T` types the `data` argument in the callback.
     *
     * @example
     * ch.bind<{ user: string; text: string }>('message', data => {
     *   console.log(data.user, data.text);
     * });
     */
    bind<T = unknown>(event: string, fn: EventListener<T>): this;
    /** Alias for `bind`. */
    on<T = unknown>(event: string, fn: EventListener<T>): this;
    /** Listen for every event on this channel. */
    bind_global(fn: GlobalEventListener): this;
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
    publish<T = unknown>(event: string, data: T): Promise<boolean>;
    /**
     * Alias for `publish`. Kept for backwards compatibility.
     * @deprecated Use `publish()` instead.
     */
    trigger<T = unknown>(event: string, data: T): Promise<boolean>;
    /** How many people are on this `presence-` channel. */
    get memberCount(): number;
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
    sendClientEvent<T = unknown>(event: string, data: T): boolean;
    /** @internal Called by AmarWave when subscription_succeeded arrives. */
    _flushQueue(): void;
    /** @internal Delegate to base emitter. */
    _fireEvent(event: string, data?: unknown): void;
    /** @internal Reads who this user is from the signed channel_data. */
    _setMe(channelData?: string): void;
    /** @internal Replaces the member list after a subscription. */
    _setMembers(data: unknown): void;
    /** @internal */
    _memberEvent(added: boolean, member: Member): void;
}
