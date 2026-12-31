# amarwave-js

Official JavaScript / TypeScript client for **AmarWave** — real-time WebSocket messaging for browsers, Node.js, and Deno.

Zero config · Full TypeScript support · Public, private & presence channels

[![npm](https://img.shields.io/npm/v/amarwave-js)](https://www.npmjs.com/package/amarwave-js)
[![CI](https://github.com/amarwave/amarwave-js/actions/workflows/ci.yml/badge.svg)](https://github.com/amarwave/amarwave-js/actions/workflows/ci.yml)
[![license](https://img.shields.io/npm/l/amarwave-js)](LICENSE)

---

## Install

```bash
npm install amarwave-js
```

---

## Table of Contents

- [CDN (Browser)](#cdn-browser)
- [React](#react)
- [Vue 3](#vue-3)
- [Svelte](#svelte)
- [Next.js](#nextjs)
- [Angular](#angular)
- [Node.js](#nodejs)
- [Deno](#deno)
- [Connection Events](#connection-events)
- [Publishing Events](#publishing-events)
- [Channel Types](#channel-types)
- [Configuration](#configuration)

---

## CDN (Browser)

No build step. Drop into any HTML file and open directly in a browser.

```html
<!DOCTYPE html>
<html>
<head>
  <script src="https://unpkg.com/amarwave-js@2.2.1/dist/amarwave.min.js"></script>
</head>
<body>
<script>
  const aw = new AmarWave({
    appKey:    'YOUR_APP_KEY',
    appSecret: 'YOUR_APP_SECRET',
    cluster:   'default',
    forceTLS:  true,
  });

  aw.connection.bind('connected', () => {
    console.log('Connected:', aw.connection.socket_id);
  });

  const ch = aw.subscribe('public-chat');

  ch.bind('message', (data) => {
    console.log('📨', data.user, ':', data.text);
  });

  ch.bind('subscribed', async () => {
    await ch.publish('message', { user: 'Alice', text: 'Hello!' });
  });
</script>
</body>
</html>
```

---

## React

```bash
npm install amarwave-js
```

```tsx
// src/App.tsx
import { useEffect, useRef, useState } from 'react';
import AmarWave from 'amarwave-js';

const aw = new AmarWave({
  appKey:    'YOUR_APP_KEY',
  appSecret: 'YOUR_APP_SECRET',
  cluster:   'default',
  forceTLS:  true,
});

interface Msg { user: string; text: string }

export default function App() {
  const [state,    setState]    = useState(aw.connection.state);
  const [socketId, setSocketId] = useState<string | null>(null);
  const [messages, setMessages] = useState<Msg[]>([]);
  const [text,     setText]     = useState('');
  const chRef = useRef(aw.subscribe('public-chat'));

  useEffect(() => {
    const ch = chRef.current;

    aw.connection.bind('connecting',   () => setState('connecting'));
    aw.connection.bind('connected',    () => { setState('connected'); setSocketId(aw.connection.socket_id); });
    aw.connection.bind('disconnected', () => { setState('disconnected'); setSocketId(null); });

    ch.bind<Msg>('message', (d) => setMessages(p => [...p, d]));

    return () => { aw.unsubscribe('public-chat'); };
  }, []);

  async function send() {
    if (!text.trim()) return;
    await chRef.current.publish('message', { user: 'React User', text });
    setText('');
  }

  return (
    <div>
      <p>Status: {state} {socketId && `| socket_id: ${socketId}`}</p>
      <ul>{messages.map((m, i) => <li key={i}><b>{m.user}:</b> {m.text}</li>)}</ul>
      <input value={text} onChange={e => setText(e.target.value)} onKeyDown={e => e.key === 'Enter' && send()} />
      <button onClick={send}>Send</button>
    </div>
  );
}
```

---

## Vue 3

```bash
npm install amarwave-js
```

```vue
<!-- src/App.vue -->
<template>
  <div>
    <p>Status: {{ state }} <span v-if="socketId">| socket_id: {{ socketId }}</span></p>
    <ul>
      <li v-for="(m, i) in messages" :key="i"><b>{{ m.user }}:</b> {{ m.text }}</li>
    </ul>
    <input v-model="text" @keydown.enter="send" placeholder="Type a message…" />
    <button @click="send">Send</button>
  </div>
</template>

<script setup lang="ts">
import { ref, onMounted, onUnmounted } from 'vue';
import AmarWave from 'amarwave-js';

interface Msg { user: string; text: string }

const aw = new AmarWave({
  appKey:    'YOUR_APP_KEY',
  appSecret: 'YOUR_APP_SECRET',
  cluster:   'default',
  forceTLS:  true,
});

const state    = ref(aw.connection.state);
const socketId = ref<string | null>(null);
const messages = ref<Msg[]>([]);
const text     = ref('');
const ch       = aw.subscribe('public-chat');

onMounted(() => {
  aw.connection.bind('connecting',   () => state.value = 'connecting');
  aw.connection.bind('connected',    () => { state.value = 'connected'; socketId.value = aw.connection.socket_id; });
  aw.connection.bind('disconnected', () => { state.value = 'disconnected'; socketId.value = null; });

  ch.bind<Msg>('message', (d) => messages.value.push(d));
});

onUnmounted(() => aw.unsubscribe('public-chat'));

async function send() {
  if (!text.value.trim()) return;
  await ch.publish('message', { user: 'Vue User', text: text.value });
  text.value = '';
}
</script>
```

---

## Svelte

```bash
npm install amarwave-js
```

```svelte
<!-- src/App.svelte -->
<script>
  import { onMount, onDestroy } from 'svelte';
  import AmarWave from 'amarwave-js';

  const aw = new AmarWave({
    appKey:    'YOUR_APP_KEY',
    appSecret: 'YOUR_APP_SECRET',
    cluster:   'default',
    forceTLS:  true,
  });

  let state    = aw.connection.state;
  let socketId = null;
  let messages = [];
  let text     = '';
  const ch     = aw.subscribe('public-chat');

  onMount(() => {
    aw.connection.bind('connecting',   () => state = 'connecting');
    aw.connection.bind('connected',    () => { state = 'connected'; socketId = aw.connection.socket_id; });
    aw.connection.bind('disconnected', () => { state = 'disconnected'; socketId = null; });

    ch.bind('message', (d) => messages = [...messages, d]);
  });

  onDestroy(() => aw.unsubscribe('public-chat'));

  async function send() {
    if (!text.trim()) return;
    await ch.publish('message', { user: 'Svelte User', text });
    text = '';
  }
</script>

<p>Status: {state} {socketId ? `| socket_id: ${socketId}` : ''}</p>
<ul>{#each messages as m}<li><b>{m.user}:</b> {m.text}</li>{/each}</ul>
<input bind:value={text} on:keydown={e => e.key === 'Enter' && send()} placeholder="Type a message…" />
<button on:click={send}>Send</button>
```

---

## Next.js

```bash
npm install amarwave-js
```

```tsx
// app/components/Chat.tsx
'use client';

import { useEffect, useRef, useState } from 'react';
import AmarWave from 'amarwave-js';

// Singleton — prevents re-creating on every render
let _aw: AmarWave | null = null;
function getAW() {
  if (!_aw) _aw = new AmarWave({
    appKey:    'YOUR_APP_KEY',
    appSecret: 'YOUR_APP_SECRET',
    cluster:   'default',
    forceTLS:  true,
  });
  return _aw;
}

interface Msg { user: string; text: string }

export default function Chat() {
  const [state,    setState]    = useState('initialized');
  const [socketId, setSocketId] = useState<string | null>(null);
  const [messages, setMessages] = useState<Msg[]>([]);
  const [text,     setText]     = useState('');
  const chRef = useRef<ReturnType<AmarWave['subscribe']> | null>(null);

  useEffect(() => {
    const aw = getAW();
    const ch = aw.subscribe('public-chat');
    chRef.current = ch;

    aw.connection.bind('connecting',   () => setState('connecting'));
    aw.connection.bind('connected',    () => { setState('connected'); setSocketId(aw.connection.socket_id); });
    aw.connection.bind('disconnected', () => { setState('disconnected'); setSocketId(null); });

    ch.bind<Msg>('message', (d) => setMessages(p => [...p, d]));

    return () => { aw.unsubscribe('public-chat'); };
  }, []);

  async function send() {
    if (!text.trim() || !chRef.current) return;
    await chRef.current.publish('message', { user: 'Next.js User', text });
    setText('');
  }

  return (
    <div>
      <p>Status: {state} {socketId && `| socket_id: ${socketId}`}</p>
      <ul>{messages.map((m, i) => <li key={i}><b>{m.user}:</b> {m.text}</li>)}</ul>
      <input value={text} onChange={e => setText(e.target.value)} onKeyDown={e => e.key === 'Enter' && send()} />
      <button onClick={send}>Send</button>
    </div>
  );
}
```

```tsx
// app/page.tsx
import Chat from './components/Chat';
export default function Page() { return <Chat />; }
```

---

## Angular

```bash
npm install amarwave-js
```

```typescript
// src/app/app.component.ts
import { Component, OnInit, OnDestroy } from '@angular/core';
import AmarWave from 'amarwave-js';

const aw = new AmarWave({
  appKey:    'YOUR_APP_KEY',
  appSecret: 'YOUR_APP_SECRET',
  cluster:   'default',
  forceTLS:  true,
});

@Component({
  selector: 'app-root',
  template: `
    <p>Status: {{ state }} <span *ngIf="socketId">| socket_id: {{ socketId }}</span></p>
    <ul>
      <li *ngFor="let m of messages"><b>{{ m.user }}:</b> {{ m.text }}</li>
    </ul>
    <input [(ngModel)]="text" (keydown.enter)="send()" placeholder="Type a message…" />
    <button (click)="send()">Send</button>
  `,
})
export class AppComponent implements OnInit, OnDestroy {
  state    = aw.connection.state;
  socketId: string | null = null;
  messages: { user: string; text: string }[] = [];
  text = '';
  private ch = aw.subscribe('public-chat');

  ngOnInit() {
    aw.connection.bind('connecting',   () => this.state = 'connecting');
    aw.connection.bind('connected',    () => { this.state = 'connected'; this.socketId = aw.connection.socket_id; });
    aw.connection.bind('disconnected', () => { this.state = 'disconnected'; this.socketId = null; });
    aw.connection.bind('error', (e: unknown) => console.error('[AmarWave]', (e as Error).message));

    this.ch.bind('message', (d: { user: string; text: string }) => this.messages.push(d));
  }

  ngOnDestroy() { aw.unsubscribe('public-chat'); }

  async send() {
    if (!this.text.trim()) return;
    await this.ch.publish('message', { user: 'Angular User', text: this.text });
    this.text = '';
  }
}
```

---

## Node.js

Works out of the box — no WebSocket polyfill needed.

- **Node.js 21+**: uses the built-in global `WebSocket`
- **Node.js < 21**: `amarwave-js` auto-injects the `ws` polyfill (install `ws` alongside)

**ESM:**
```js
// app.mjs
import AmarWave from 'amarwave-js';

const aw = new AmarWave({
  appKey:    'YOUR_APP_KEY',
  appSecret: 'YOUR_APP_SECRET',
  cluster:   'default',
  forceTLS:  true,
});

aw.connection.bind('connected', () => console.log('Connected:', aw.connection.socket_id));

const ch = aw.subscribe('public-chat');

ch.bind('subscribed', async () => {
  await ch.publish('message', { user: 'Server', text: 'Hello from Node.js!' });
});

ch.bind('message', (data) => console.log('📨', data));
```

**CJS:**
```js
// app.cjs
const { AmarWave } = require('amarwave-js');

const aw = new AmarWave({
  appKey:    'YOUR_APP_KEY',
  appSecret: 'YOUR_APP_SECRET',
  cluster:   'default',
  forceTLS:  true,
});

aw.connection.bind('connected', () => console.log('Connected:', aw.connection.socket_id));

const ch = aw.subscribe('public-chat');

ch.bind('subscribed', async () => {
  await ch.publish('message', { user: 'Server', text: 'Hello from Node.js!' });
});

ch.bind('message', (data) => console.log('📨', data));
```

---

## Deno

No install needed — import directly from npm.

```ts
// app.ts
import AmarWave from 'npm:amarwave-js@2.2.1';

const aw = new AmarWave({
  appKey:    'YOUR_APP_KEY',
  appSecret: 'YOUR_APP_SECRET',
  cluster:   'default',
  forceTLS:  true,
});

aw.connection.bind('connected', () => console.log('Connected:', aw.connection.socket_id));

const ch = aw.subscribe('public-chat');

ch.bind('subscribed', async () => {
  await ch.publish('message', { user: 'Deno', text: 'Hello from Deno!' });
});

ch.bind('message', (data) => console.log('📨', data));
```

```bash
deno run --allow-net app.ts
```

---

## Connection Events

```ts
aw.connection.bind('connecting',   () => console.log('Connecting…'));
aw.connection.bind('connected',    () => console.log('Connected:', aw.connection.socket_id));
aw.connection.bind('disconnected', () => console.log('Disconnected — retrying…'));
aw.connection.bind('error',        (e) => console.error('Error:', e.message));

// Read current state at any time
console.log(aw.connection.state);      // 'initialized' | 'connecting' | 'connected' | 'disconnected'
console.log(aw.connection.socket_id);  // string | null
```

---

## Bad network

After a lost connection the package connects again by itself and never gives up. The wait grows from 1 to 30 seconds and is partly random. Then it subscribes again, signs the user in again and gets the events it missed. A dead connection is noticed after about 40 seconds.

It comes back at once when the internet returns and when the page is shown again. `aw.checkConnection()` does the same by hand.

A channel or `aw.user` gets `error` when your auth endpoint cannot be reached; the package asks again. Only a refusal, such as 403, is final.

### Networks that block WebSocket

Some office, school and hotel networks block WebSocket. When it does not open within 5 seconds, the package connects with normal HTTPS requests instead, by itself. Everything works the same. On a busy channel the events then arrive in groups, up to one second late.

It remembers this for an hour, so the next page connects at once. It goes back to WebSocket when that works again.

```ts
aw.transport; // 'websocket', 'http' or null when not connected

new AmarWave({ appKey: 'YOUR_APP_KEY', fallback: false }); // only WebSocket
```

If your website sends a Content-Security-Policy, its `connect-src` needs both `wss://amarwave.com` and `https://amarwave.com`.

---

## Publishing Events

**From the client:**
```ts
// via channel
await ch.publish('message', { user: 'Alice', text: 'Hello!' });

// top-level shortcut
await aw.publish('public-chat', 'message', { user: 'Alice', text: 'Hello!' });
```

**From the server (HTTP API):**
```bash
curl -X POST https://amarwave.com/api/v1/trigger \
  -H "Content-Type: application/json" \
  -d '{
    "app_key":    "YOUR_APP_KEY",
    "app_secret": "YOUR_APP_SECRET",
    "channel":    "public-chat",
    "name":       "message",
    "data":       { "user": "Server", "text": "Hello from server!" }
  }'
```

---

## Channel Types

| Prefix | Type | Auth required |
|---|---|---|
| *(none)* | Public | No |
| `private-` | Private | Yes — HMAC signed |
| `presence-` | Presence | Yes — tracks members |
| `cache-` | Cache (also `private-cache-`, `presence-cache-`) | Like the type without `cache-` |

```ts
aw.subscribe('public-chat');     // public
aw.subscribe('private-orders');  // private — needs appSecret or authEndpoint
aw.subscribe('presence-lobby');  // presence — needs appSecret or authEndpoint
```

---

## Who is online, client events and missed events

```js
const room = aw.subscribe('presence-room');

room.bind('subscribed', () => console.log(room.memberCount, room.members, room.me));
room.bind('member_added', ({ user_id, user_info }) => console.log('Joined', user_id, user_info));
room.bind('member_removed', ({ user_id }) => console.log('Left', user_id));

room.sendClientEvent('typing', { on: true });
room.bind('client-typing', (data) => console.log(data.on));
```

`sendClientEvent` sends to the other members without your server. It works on `private-` and `presence-` channels and gives `false` when you are not subscribed yet.

After a lost connection the package joins your channels again and gets the events it missed. AmarWave keeps about the last 500 events of a channel, for up to 24 hours.

## Send to one user

```js
aw.user.bind('signed_in', (user) => console.log('Signed in', user.id));
aw.user.bind('new-order', (order) => console.log(order));
aw.user.bind('error', (message) => console.log('Sign-in failed:', message));
aw.signin();
```

The sign-in uses `userAuthEndpoint` (default `/broadcasting/user-auth`) on your server, with the headers of `auth`. Your server answers with `{"auth": "...", "user_data": "..."}`; the AmarWave server packages make this for you with `authenticateUser`. See [Users](https://amarwave.com/docs/users).

After a reconnect the package signs in again and gets the events it missed. Use `aw.connect()` to come back after your server disconnected the user.

On your Node.js server:

```js
const aw = new AmarWave({ appKey: 'YOUR_APP_KEY', appSecret: 'YOUR_APP_SECRET' });

// The page asks this address when it calls aw.signin()
app.post('/broadcasting/user-auth', requireLogin, async (req, res) => {
  res.json(await aw.authenticateUser(req.body.socket_id, { id: String(req.user.id), name: req.user.name }));
});

await aw.sendToUser('42', 'new-order', { total: 90 });
await aw.disconnectUser('42');
```

Take the user from your own login, never from the request: whoever gets a signature for user 42 also gets the messages of user 42.

`disconnectUser` closes every connection of the user on all devices, and the package does not reconnect by itself. The user can sign in again, unless your server refuses it.

## Online status

Your server gives the IDs of up to 100 users in `watchlist` when it confirms the sign-in. The app first learns who of them is online, then every change.

```js
aw.user.watchlist.bind('online', (ids) => console.log('Online:', ids));
aw.user.watchlist.bind('offline', (ids) => console.log('Offline:', ids));
aw.signin();
```

`aw.user.watchlist.online` has the IDs that are online now. See [Online Status](https://amarwave.com/docs/online-status).

## Live subscriber count

Turn on "Live subscriber count" in the settings of your app.

```js
const live = aw.subscribe('live-match');
live.bind('subscription_count', (count) => console.log(count + ' watching now'));
```

It counts connections and works on all channels except presence channels. See [Live Subscriber Count](https://amarwave.com/docs/live-count).

## Cache channels

Put `cache-` in front of a channel name, or `private-cache-` and `presence-cache-`. AmarWave keeps the last event for 30 minutes, and a new subscriber gets it at once. If there is none, you get `cache_miss`.

```js
const price = aw.subscribe('cache-price');
price.bind('update', (data) => console.log(data));
price.bind('cache_miss', () => console.log('No price yet'));
```

---

## Audio and video calls

For two people or a group, on websites. AmarWave rings the others and carries the picture and sound. You need no video server and no other package: import `amarwave-js/calls`. The big video part (about 160 KB) loads only when there is a call.

> Calls are in preview. They do not work for every app yet.

Open your app in the dashboard, then **Calls**, and turn on the switch. Then open **App Keys** and choose what the key of your server allows: audio calls only, or audio and video calls. The full guide is at [amarwave.com/docs/calls-guide](https://amarwave.com/docs/calls-guide).

### 1. Your server

AmarWave does not know your users. Two addresses on your server say who the user is, and whom they may call. For Node.js, with `amarwave-node`:

```js
const aw = new AmarWave({ appKey: 'YOUR_APP_KEY', appSecret: 'YOUR_APP_SECRET' });

// Who is this user? Asked by aw.signin()
app.post('/broadcasting/user-auth', requireLogin, async (req, res) => {
  res.json(await aw.authenticateUser(req.body.socket_id, { id: String(req.user.id) }));
});

// May this user call these people? Asked before every call
app.post('/call/auth', requireLogin, async (req, res) => {
  if (!req.body.to?.every((id) => mayCall(req.user, id))) return res.sendStatus(403); // your own rule
  res.json(await aw.authorizeCall(req.body, req.user.id));
});
```

PHP, Laravel, Python and Go have the same function: `authorizeCall`, `authorize_call` or `AuthorizeCall`.

### 2. Your page

```js
import { AmarWave } from 'amarwave-js';
import { AmarWaveCalls } from 'amarwave-js/calls';

const aw = new AmarWave({ appKey: 'YOUR_APP_KEY' });
aw.connect();
aw.signin();

const calls = new AmarWaveCalls(aw, { authEndpoint: '/call/auth' });

function show(call) {
  call.showIn('#videos');
  call.on('ended', (reason) => console.log('Call ended:', reason));
  hangUpButton.onclick = () => call.hangUp();
  muteButton.onclick = () => (call.muted ? call.unmute() : call.mute());
}

// I call somebody
callButton.onclick = async () => {
  try {
    show(await calls.start(['karim'], { video: true }));
  } catch (e) {
    alert(e.message); // no camera, not allowed, ...
  }
};

// Somebody calls me
calls.on('incoming', (call) => {
  ringBox.hidden = false;
  ringText.textContent = `${call.from} is calling`;
  acceptButton.onclick = async () => { await call.accept(); show(call); };
  rejectButton.onclick = () => call.reject();
  call.on('state', () => { ringBox.hidden = true; }); // answered, rejected or missed
});
```

Without npm:

```html
<script src="https://cdn.jsdelivr.net/npm/amarwave-js@2/dist/amarwave.min.js"></script>
<script src="https://cdn.jsdelivr.net/npm/amarwave-js@2/dist/calls.min.js"></script>
```

### Calls

| | |
|---|---|
| `calls.start(to, { video })` | Call one user or a list. Without `video`, a call with sound only |
| `calls.on('incoming', fn)` | Somebody calls |
| `calls.current` | The call that rings or runs in this tab, or `null` |
| `AmarWaveCalls.isSupported()` | Can this browser make calls? |

### One call

| | |
|---|---|
| `accept()`, `reject()`, `hangUp()` | Answer or leave |
| `mute()`, `unmute()`, `muted` | Own microphone |
| `cameraOn()`, `cameraOff()`, `cameraIsOn` | Own camera |
| `changeToVideo()` | Change an audio call to video. The others turn on their camera with `cameraOn()` |
| `add(to)` | Ring more people. A call of two becomes a group |
| `muteUser(id)`, `removeUser(id)`, `endForAll()` | Only for the user who started the call |
| `showIn(element, { name })` | Show everybody as a grid. `name` turns a user ID into a name |
| `videoOf(id)`, `isMuted(id)` | For a design of your own |
| `id`, `from`, `video`, `state`, `people`, `endReason` | What is going on |

`state` is `incoming`, `connecting`, `connected`, `reconnecting` or `ended`. `people` has the place of everybody: `ringing`, `in`, `rejected`, `busy`, `missed`, `left` or `removed`.

| Event | |
|---|---|
| `state`, `people` | `call.state` or `call.people` changed |
| `media` | The picture or microphone of a user changed |
| `speaking` | IDs of the users who speak now |
| `sound-blocked` | The browser waits for a click. Call `call.startSound()` in one |
| `ended` | With the reason: `hung up`, `rejected`, `busy`, `no answer`, `missed`, `cancelled`, `ended`, `removed`, `connection lost`, `could not connect`, `answered on another device`, ... |

### Good to know

- The page needs HTTPS. Without it a browser gives no camera, except on `localhost`.
- The browser asks for camera and microphone before anybody rings.
- A user rings only while your page is open and signed in. After 30 seconds the call is missed.
- When a page is closed or loaded again, this user leaves the call.
- A video call can have 12 people, an audio call 50.
- On a bad network the call comes back by itself. After 30 seconds without network it ends.
- Only people who were called can see and hear a call.

To host the files yourself, put `calls.min.js` and `calls-engine.esm.js` in the same folder. The software inside the video part: [THIRD-PARTY.md](THIRD-PARTY.md).

## Beams — push notifications

Notifications in the browser, also when your website is closed. Needs a key with **Beams** turned on in the dashboard.

1. Copy `node_modules/amarwave-js/dist/amarwave-sw.js` to the main folder of your website, so that it opens at `https://your-site.com/amarwave-sw.js`.
2. Start it from a click, because the browser asks for permission:

```ts
const beams = aw.beams();
await beams.start();
await beams.addInterest('news');   // a topic you choose
await beams.setUser('user-123');   // confirmed by your server at /beams/auth
```

How to send, and how your server confirms a user: [Push Notifications guide](https://amarwave.com/docs/beams-guide).

The dashboard shows how many notifications arrived and were opened. `amarwave-sw.js` reports this since version 2.4.0, so copy the file again after an update.

---

## Configuration

| Option | Type | Default | Description |
|---|---|---|---|
| `appKey` | `string` | — | App key **(required)** |
| `appSecret` | `string` | — | App secret — for client-side HMAC auth |
| `cluster` | `string` | `"default"` | `"default"` → amarwave.com |
| `forceTLS` | `boolean` | `true` | Use `wss://` and `https://`. Off by default only for a [local server](#local-development) |
| `apiPath` | `string` | `"/api/v1/trigger"` | Trigger endpoint path |
| `wsPath` | `string` | `"/ws"` | WebSocket upgrade path |
| `authEndpoint` | `string` | `"/broadcasting/auth"` | Server URL for private/presence auth |
| `auth.headers` | `object` | `{}` | Extra headers sent to auth endpoint |
| `maxRetries` | `number` | `0` | Max reconnect attempts. `0` never gives up |
| `reconnectDelay` | `number` | `1000` | Base delay ms (exponential backoff) |
| `maxReconnectDelay` | `number` | `30000` | Max delay ms |
| `activityTimeout` | `number` | `25000` | Ping after this time without messages, ms |
| `pongTimeout` | `number` | `15000` | Connect again if the ping gets no answer in this time, ms |
| `connectTimeout` | `number` | `20000` | How long connecting, or one request to your auth endpoint, may take, ms |
| `fallback` | `boolean` | `true` | Connect with HTTPS requests when the network blocks WebSocket |

---

## Local development

TLS (`wss://` and `https://`) is on by default. So this code works the same on `localhost` and in production:

```js
const aw = new AmarWave({ appKey: 'YOUR_APP_KEY', cluster: 'default' });
```

What counts is the server that you connect to, not where your app runs. TLS is off by default only for a server on your own PC or network:

- `localhost`, and names that end with `.localhost`
- `127.x.x.x` and `::1`
- `10.x.x.x`, `172.16.x.x` to `172.31.x.x` and `192.168.x.x`

```js
const aw = new AmarWave({ appKey: 'YOUR_APP_KEY', wsHost: 'localhost', wsPort: 3001, apiPort: 8000 });
```

For any other server without TLS, also a name like `mypc.local`, set `forceTLS: false`. Your own `true` or `false` always wins.

## CI / CD

Releases are published automatically to npm when a `v*` tag is pushed to `main`.

```bash
# bump version, tag, push → CI builds and publishes
npm version patch   # or minor / major
git push origin main --tags
```

The publish job uses npm's **OIDC Trusted Publisher** — no token is stored in GitHub secrets.

---

## License

MIT © AmarWave
