# Changelog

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
