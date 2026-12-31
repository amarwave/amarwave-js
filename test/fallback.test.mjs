// Networks that block WebSocket, against a small local server.
import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { WebSocketServer } from 'ws';
import { AmarWave } from '../dist/amarwave.node.mjs';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (what, check, ms = 5000) => {
  for (const end = Date.now() + ms; !check(); await wait(5)) assert.ok(Date.now() < end, `timeout: ${what}`);
};
let hosts = 1; // the package remembers a blocked host, so every test has its own

/** `ws`: 'refuse', 'hang' or 'ok'. Can change while it runs. */
async function start(t, options = {}) {
  const server = { ws: 'refuse', poll: true, tries: 0, polls: [], subs: [], events: [], ...options };
  const hello = (n) => ({ event: 'amarwave:connection_established', data: JSON.stringify({ socket_id: `${n}.5` }) });
  const onMessage = ({ event, channel, data }, send) => {
    if (event === 'amarwave:ping') send({ event: 'amarwave:pong' });
    if (event.startsWith('client-')) server.events.push([event, channel, data]);
    if (event !== 'amarwave:subscribe') return;
    server.subs.push(data);
    send({ event: 'amarwave_internal:subscription_succeeded', channel: data.channel, data: '{}' });
  };

  const http = createServer(async (req, res) => {
    let raw = '';
    for await (const part of req) raw += part;
    const [path] = req.url.split('?');
    const fail = (status, error) => { res.statusCode = status; res.end(error ? JSON.stringify({ error }) : '<html>'); };
    if (!server.poll) return fail(403);
    if (server.refuse) return fail(401, server.refuse);
    if (path === '/ws/poll/open') {
      await wait(server.openAfter ?? 0);
      const poll = { id: `s${server.polls.length}`, n: 1, last: [hello(server.polls.length)], waiting: [], receives: 0 };
      poll.send = (...m) => { poll.waiting.push(...m); poll.wake?.(); };
      poll.end = (code) => { poll.closed = code; poll.wake?.(); };
      server.polls.push(poll);
      return res.end(JSON.stringify({ session: poll.id, n: 1, messages: poll.last }));
    }
    const body = JSON.parse(raw);
    const poll = server.polls.find((p) => p.id === body.session && !p.gone);
    if (!poll) return fail(410, 'this connection has ended');
    if (path === '/ws/poll/close') { poll.gone = 'close'; return res.end(); }
    if (path === '/ws/poll/send') {
      body.messages.forEach((m) => onMessage(m, poll.send));
      return res.writeHead(204).end();
    }
    poll.receives++;
    if (body.n === poll.n) {
      poll.last = [];
      if (!poll.waiting.length && !poll.closed) await new Promise((r) => { poll.wake = r; setTimeout(r, server.pollWait ?? 2000).unref(); });
      if (poll.gone) return fail(410, 'this connection has ended');
      poll.last = poll.waiting.splice(0);
      if (poll.last.length) poll.n++;
    } else assert.equal(body.n, poll.n - 1);
    if (server.lose > 0 && poll.last.length) { server.lose--; return res.destroy(); }
    res.end(JSON.stringify({ n: poll.n, messages: poll.last, closed: poll.closed }));
  }).listen(0, '0.0.0.0');
  await once(http, 'listening');

  const wss = new WebSocketServer({ noServer: true });
  http.on('upgrade', async (req, socket, head) => {
    server.tries++;
    socket.on('error', () => {});
    if (server.ws === 'refuse') return socket.end('HTTP/1.1 403 Forbidden\r\n\r\n');
    if (server.ws === 'hang') return;
    await wait(server.wsAfter ?? 0);
    wss.handleUpgrade(req, socket, head, (ws) => {
      const send = (m) => ws.send(JSON.stringify(m));
      send(hello(`w${server.tries}`));
      ws.on('message', (m) => onMessage(JSON.parse(m), send));
    });
  });

  const host = `127.0.0.${++hosts}`;
  t.after(() => {
    server.polls.forEach((p) => p.wake?.());
    wss.clients.forEach((c) => c.terminate());
    http.close(); http.closeAllConnections();
  });
  server.client = (more) => {
    const aw = new AmarWave({ appKey: 'k', wsHost: host, wsPort: http.address().port, forceTLS: false, reconnectDelay: 5, maxReconnectDelay: 20, ...more });
    aw.errors = [];
    aw.bind('error', (e) => aw.errors.push(e.message));
    t.after(() => aw.disconnect());
    return aw;
  };
  return server;
}

test('WebSocket is refused: works without it, and begins without it the next time', { timeout: 10000 }, async (t) => {
  const server = await start(t);
  const aw = server.client();
  const got = [];
  const room = aw.subscribe('private-room-without-secret'); // no auth endpoint: only public below
  aw.unsubscribe(room.name);
  const news = aw.subscribe('news').bind('order', (d) => got.push(d.n));
  await until('subscribed', () => news.subscribed);
  assert.equal(aw.transport, 'http');
  assert.deepEqual(aw.errors.filter((e) => !/URL/.test(e)), []);
  const [poll] = server.polls;
  poll.send({ event: 'order', channel: 'news', data: '{"n":1}', id: '1-0' }, { event: 'order', channel: 'news', data: '{"n":2}', id: '2-0' });
  await until('two events', () => got.length === 2);
  poll.send({ event: 'order', channel: 'news', data: '{"n":3}', id: '3-0' });
  await until('three events', () => got.length === 3);
  assert.deepEqual(got, [1, 2, 3]);
  aw._sendClientEvent('news', 'client-a', 1);
  aw._sendClientEvent('news', 'client-b', 2);
  await until('client events', () => server.events.length === 2);
  assert.deepEqual(server.events, [['client-a', 'news', 1], ['client-b', 'news', 2]]);

  const second = server.client();
  second.connect();
  await until('the second client', () => second.state === 'connected');
  assert.equal(server.tries, 1);
  aw.disconnect();
  assert.equal(aw.transport, null);
  await until('the server knows', () => poll.gone === 'close');
});

test('WebSocket never opens: works without it after a few seconds', { timeout: 10000 }, async (t) => {
  const server = await start(t, { ws: 'hang' });
  const aw = server.client();
  aw._fallbackAfter = 80;
  const news = aw.subscribe('news');
  await wait(40);
  assert.equal(server.polls.length, 0);
  await until('subscribed', () => news.subscribed);
  assert.equal(aw.transport, 'http');
  assert.deepEqual(aw.errors, []);
});

test('a slow WebSocket that opens first is used', { timeout: 10000 }, async (t) => {
  const server = await start(t, { ws: 'ok', wsAfter: 100, openAfter: 250 });
  const aw = server.client();
  aw._fallbackAfter = 20;
  const news = aw.subscribe('news');
  await until('subscribed', () => news.subscribed);
  assert.equal(aw.transport, 'websocket');
  await wait(400);
  assert.equal(aw.transport, 'websocket');
  assert.equal(server.subs.length, 1);
  assert.equal(aw.socketId, 'w1.5');
  const next = server.client();
  next.connect();
  await until('connected', () => next.state === 'connected');
  assert.equal(next.transport, 'websocket', 'it is not taken for a blocked network');
});

test('an answer that gets lost loses no event and doubles none', { timeout: 10000 }, async (t) => {
  const server = await start(t);
  const aw = server.client();
  const got = [];
  const news = aw.subscribe('news').bind('order', (d) => got.push(d.n));
  await until('subscribed', () => news.subscribed);
  server.lose = 1;
  server.polls[0].send({ event: 'order', channel: 'news', data: '{"n":1}', id: '1-0' });
  await wait(50);
  server.polls[0].send({ event: 'order', channel: 'news', data: '{"n":2}', id: '2-0' });
  await until('both', () => got.length === 2);
  assert.deepEqual(got, [1, 2]);
  assert.equal(server.polls.length, 1, 'the same connection');
});

test('connects again when the server forgot it, and asks for what it missed', { timeout: 10000 }, async (t) => {
  const server = await start(t);
  const aw = server.client();
  const news = aw.subscribe('news');
  await until('subscribed', () => news.subscribed);
  const event = news.once('order');
  server.polls[0].send({ event: 'order', channel: 'news', data: '{}', id: '7-0' });
  await event;
  server.polls[0].gone = true;
  server.polls[0].wake();
  await until('again', () => server.subs.length === 2 && news.subscribed);
  assert.deepEqual(server.subs[1], { channel: 'news', last_event_id: '7-0' });
  assert.equal(aw.transport, 'http');
});

test('no extra pings while the server answers, and a dead one is noticed', { timeout: 10000 }, async (t) => {
  const server = await start(t, { pollWait: 40 });
  const aw = server.client({ activityTimeout: 150, pongTimeout: 150 });
  let pings = 0;
  const raw = aw._ping.bind(aw);
  aw._ping = () => { pings++; raw(); };
  aw.connect();
  await until('connected', () => aw.state === 'connected');
  await wait(500);
  assert.equal(pings, 0);
  assert.equal(server.polls.length, 1);
  server.pollWait = 60000;
  server.polls[0].send = () => {}; // no pong either
  await until('a new connection', () => server.polls.length === 2);
});

test('goes back to WebSocket when it works again', { timeout: 10000 }, async (t) => {
  const server = await start(t);
  const aw = server.client();
  aw._probeAfter = 100;
  const news = aw.subscribe('news');
  await until('subscribed', () => news.subscribed);
  assert.equal(aw.transport, 'http');
  server.ws = 'ok';
  await until('websocket', () => aw.transport === 'websocket' && news.subscribed);
  await until('the server knows', () => server.polls[0].gone === 'close');
});

test('still blocked: stays, without a new try before an hour', { timeout: 10000 }, async (t) => {
  const server = await start(t);
  const aw = server.client();
  aw._probeAfter = 30;
  aw.connect();
  await until('a second try', () => server.tries === 2);
  await wait(200);
  assert.equal(server.tries, 2);
  assert.equal(aw.transport, 'http');
  assert.equal(server.polls.length, 1);
});

test('both ways fail: says why, tries on, and begins with WebSocket', { timeout: 10000 }, async (t) => {
  const server = await start(t, { refuse: 'invalid app_key' });
  const aw = server.client();
  aw.connect();
  await until('three tries', () => server.tries >= 3);
  assert.equal(aw.errors[0], 'Connection refused: invalid app_key');
  server.ws = 'ok';
  await until('connected', () => aw.state === 'connected');
  assert.equal(aw.transport, 'websocket');
});

test('a user disconnected by the server stays away', { timeout: 10000 }, async (t) => {
  const server = await start(t);
  const aw = server.client();
  aw.connect();
  await until('connected', () => aw.state === 'connected');
  server.polls[0].end(4009);
  await until('disconnected', () => aw.state === 'disconnected');
  await wait(100);
  assert.equal(server.polls.length, 1);
});

test('can be turned off', { timeout: 10000 }, async (t) => {
  const server = await start(t);
  const aw = server.client({ fallback: false });
  aw.connect();
  await until('three tries', () => server.tries >= 3);
  assert.equal(server.polls.length, 0);
  assert.equal(aw.errors[0], 'WebSocket error');
});

test('a page that is left ends its connection, and comes back when shown again', { timeout: 10000 }, async (t) => {
  const target = new EventTarget();
  globalThis.addEventListener = target.addEventListener.bind(target);
  globalThis.removeEventListener = target.removeEventListener.bind(target);
  t.after(() => { delete globalThis.addEventListener; delete globalThis.removeEventListener; });
  const server = await start(t);
  const aw = server.client({ reconnectDelay: 60000, maxReconnectDelay: 60000 });
  aw.connect();
  await until('connected', () => aw.state === 'connected');
  target.dispatchEvent(new Event('pagehide'));
  await until('the server knows', () => server.polls[0].gone === 'close');
  target.dispatchEvent(new Event('pageshow'));
  await until('connected again', () => aw.state === 'connected' && server.polls.length === 2);
});
