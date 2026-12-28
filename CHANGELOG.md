# Changelog

## 2.2.1

- Fix: TLS (`wss://` and `https://`) is now on by default. Before, a client without `forceTLS: true` tried plain `ws://` and could not connect to amarwave.com.
- TLS is off by default only for a local server: `localhost`, `*.localhost`, `127.x.x.x`, `::1`, `10.x.x.x`, `172.16.x.x` to `172.31.x.x` and `192.168.x.x`.
- Do you connect to a public host without TLS? Set `forceTLS: false`. Your own `true` or `false` always wins.
