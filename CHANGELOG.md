# Changelog

## 2.8.3

- A call rings for 45 seconds now, as on phones. Before, the page stopped ringing after 40 seconds.

## 2.8.2

- Audio and video calls work for every app now. They are no longer in preview. No change in the code.

## 2.8.1

- Fixed: in the call view of `showIn()` a phone held upright looked zoomed on a wide screen. A picture that would lose more than 30% is now shown whole.

## 2.8.0

- New: audio and video calls on websites, for two people or a group: `import { AmarWaveCalls } from 'amarwave-js/calls'`. Only pages that import it get bigger. In preview, not for every app yet.
- New on your server: `authorizeCall()` says whom a user may call.
- New: `aw.apiUrl`, the address of the HTTP API.
- `authenticateUser()` counts the 164 characters of a user ID as bytes, as AmarWave does.

## 2.7.0

- New: works on networks that block WebSocket. When it does not open within 5 seconds, the client connects with normal HTTPS requests, and goes back to WebSocket when that works again. Turn it off with `fallback: false`.
- New: `aw.transport` tells how it is connected: `'websocket'`, `'http'` or `null`.
- When the server refuses the connection, `error` now says why, for example `invalid app_key`.

## 2.6.0

- The client never gives up. Before, it stopped after 5 failed tries and stayed offline. `maxRetries` still sets a limit; its default is now 0, no limit.
- It comes back at once when the internet returns and when the page is shown again. `aw.checkConnection()` does the same by hand.
- A dead connection is noticed after about 40 seconds. Before, it took up to 150 seconds. The defaults are now `activityTimeout: 25000` and `pongTimeout: 15000`.
- New: `connectTimeout`, 20 seconds. Connecting, or asking your auth endpoint, no longer waits forever on a bad network.
- The login of a private channel and the user sign-in are tried again when your server cannot be reached or answers 5xx, 408 or 429. A refusal, such as 403, is final.
- The wait between tries is partly random, so that not everybody comes back at the same moment.

## 2.5.0

- New: `subscriptionCount` and the event `subscription_count` on a channel, the live number of subscribers. Turn it on in the settings of your app.
- New: `aw.user.watchlist` tells which users are online, with the events `online` and `offline`. Your server says whom a user may watch.

## 2.4.0

- New: `amarwave-sw.js` tells AmarWave that a notification arrived and was opened. You see the numbers in the dashboard. **Replace the copy of this file on your website** to get them; the old file keeps working.

## 2.3.0

- New: `aw.signin()` says which user is on the connection, and `aw.user` gets the events your server sends to this user.
- New: when your server disconnects the user, the client stays away until `connect()`.
- New: cache channels tell `cache_miss` when there is no last event.
- New on your server: `sendToUser()`, `disconnectUser()` and `authenticateUser()`.

## 2.2.1

- Fix: TLS (`wss://` and `https://`) is now on by default. Before, a client without `forceTLS: true` tried plain `ws://` and could not connect to amarwave.com.
- TLS is off by default only for a local server: `localhost`, `*.localhost`, `127.x.x.x`, `::1`, `10.x.x.x`, `172.16.x.x` to `172.31.x.x` and `192.168.x.x`.
- Do you connect to a public host without TLS? Set `forceTLS: false`. Your own `true` or `false` always wins.
