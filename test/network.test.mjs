// A bad network, against small local servers that fail in different ways.
import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { createServer as createTcpServer } from 'node:net';
import { WebSocketServer } from 'ws';
import { AmarWave } from '../dist/amarwave.node.mjs';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (what, check, ms = 3000) => {
  for (const end = Date.now() + ms; !check(); await wait(5)) assert.ok(Date.now() < end, `timeout: ${what}`);
};
const client = (port, more) => {
  const aw = new AmarWave({ appKey: 'k', wsHost: '127.0.0.1', wsPort: port, forceTLS: false, reconnectDelay: 5, maxReconnectDelay: 20, ...more });
  aw.errors = [];
  aw.bind('error', (e) => aw.errors.push(e.message));
  return aw;
};

/** `answer` false: a connection that is open but dead. */
async function start(t, { port = 0, auth, answer = () => true } = {}) {
  const server = { sockets: 0, subs: [], asked: 0 };
  const http = createServer((req, res) => {
    if (req.url.startsWith('/ws/')) return res.writeHead(404).end(); // a server without the fallback
    auth(++server.asked, res);
  }).listen(port, '127.0.0.1');
  await once(http, 'listening');
  const wss = new WebSocketServer({ server: http });
  wss.on('connection', (ws) => {
    const n = ++server.sockets;
    const send = (m) => ws.send(JSON.stringify(m));
    send({ event: 'amarwave:connection_established', data: { socket_id: `${n}.5` } });
    ws.on('message', (raw) => {
      const { event, data } = JSON.parse(raw);
      if (!answer(n)) return ws._socket.pause();
      if (event === 'amarwave:ping') send({ event: 'amarwave:pong', data: {} });
      if (event === 'amarwave:signin') send({ event: 'amarwave:signin_success', data: { user_data: data.user_data } });
      if (event === 'amarwave:subscribe') {
        server.subs.push(data);
        send({ event: 'amarwave_internal:subscription_succeeded', channel: data.channel, data: {}, id: `${n}-0` });
      }
    });
  });
  server.port = http.address().port;
  server.open = () => wss.clients.size;
  server.drop = () => wss.clients.forEach((c) => c.terminate());
  server.stop = () => { server.drop(); wss.close(); http.close(); http.closeAllConnections(); };
  t.after(server.stop);
  return server;
}

test('comes back after a long outage and asks for what it missed', { timeout: 10000 }, async (t) => {
  const first = await start(t);
  const aw = client(first.port);
  t.after(() => aw.disconnect());
  let tries = 0;
  aw.bind('connecting', () => tries++);
  const news = aw.subscribe('news');
  await until('subscribed', () => news.subscribed);
  first.stop();
  await until('many tries', () => tries > 12);
  assert.equal(news.subscribed, false);
  const second = await start(t, { port: first.port });
  await until('subscribed again', () => news.subscribed);
  assert.deepEqual(second.subs, [{ channel: 'news', last_event_id: '1-0' }]);
});

test('still gives up with maxRetries', { timeout: 10000 }, async (t) => {
  const server = await start(t);
  const aw = client(server.port, { maxRetries: 2 });
  t.after(() => aw.disconnect());
  let tries = 0;
  aw.bind('connecting', () => tries++);
  aw.connect();
  await until('connected', () => aw.state === 'connected');
  server.stop();
  await wait(300);
  assert.equal(tries, 3);
  assert.equal(aw.state, 'disconnected');
});

test('leaves a dead connection that never answers', { timeout: 10000 }, async (t) => {
  const server = await start(t, { answer: (n) => n > 1 });
  const aw = client(server.port, { activityTimeout: 50, pongTimeout: 50 });
  t.after(() => aw.disconnect());
  aw.connect();
  await until('a second connection', () => server.sockets === 2);
  await wait(400);
  assert.equal(server.sockets, 2, 'the good connection stays');
  assert.equal(aw.state, 'connected');
});

test('does not wait forever while connecting', { timeout: 10000 }, async (t) => {
  let opened = 0;
  const tcp = createTcpServer((s) => { opened++; s.on('error', () => {}); }).listen(0, '127.0.0.1');
  await once(tcp, 'listening');
  const aw = client(tcp.address().port, { connectTimeout: 60 });
  t.after(() => { aw.disconnect(); tcp.close(); });
  aw.connect();
  await until('three tries', () => opened >= 3);
  assert.equal(aw.errors[0], 'Connecting took too long');
});

test('asks the auth endpoint again, but not after a refusal', { timeout: 10000 }, async (t) => {
  const signed = JSON.stringify({ auth: 'k:sig', user_data: '{"id":"7"}' });
  const server = await start(t, {
    auth(n, res) {
      if (n === 1) { res.statusCode = 503; res.end(); }
      if (n === 2) return; // no answer at all
      if (n === 3) res.end('<html>'); // the login page of a public Wi-Fi
      if (n === 4) res.end(signed);
      if (n > 4) { res.statusCode = 403; res.end(); }
    },
  });
  const url = `http://127.0.0.1:${server.port}/auth`;
  const aw = client(server.port, { authEndpoint: url, userAuthEndpoint: url, connectTimeout: 80 });
  t.after(() => aw.disconnect());
  const errors = [];
  const orders = aw.subscribe('private-orders').bind('error', (m) => errors.push(m));
  await until('subscribed', () => orders.subscribed);
  assert.equal(server.asked, 4);
  assert.deepEqual(errors, ['Auth failed: 503']);
  assert.equal(server.subs[0].auth, 'k:sig');

  const failed = aw.user.once('error');
  aw.signin();
  aw.signin();
  assert.equal(await failed, 'Auth failed: 403');
  await wait(100);
  assert.equal(server.asked, 5);
});

test('comes back at once when the internet returns or the page is shown', { timeout: 10000 }, async (t) => {
  const target = new EventTarget();
  const document = Object.assign(new EventTarget(), { visibilityState: 'hidden' });
  globalThis.addEventListener = target.addEventListener.bind(target);
  globalThis.removeEventListener = target.removeEventListener.bind(target);
  globalThis.document = document;
  t.after(() => { delete globalThis.addEventListener; delete globalThis.removeEventListener; delete globalThis.document; });
  const online = () => target.dispatchEvent(new Event('online'));

  const first = await start(t, { answer: (n) => n !== 1 });
  const aw = client(first.port, { reconnectDelay: 60000, maxReconnectDelay: 60000, pongTimeout: 60 });
  t.after(() => aw.disconnect());
  online(); // not connected on purpose yet
  assert.equal(aw.state, 'initialized');
  aw.connect();
  await until('connected', () => aw.state === 'connected');

  document.dispatchEvent(new Event('visibilitychange')); // hidden now: nothing to check
  await wait(120);
  assert.equal(aw.state, 'connected');
  document.visibilityState = 'visible';
  document.dispatchEvent(new Event('visibilitychange'));
  await until('the dead connection is noticed', () => aw.state === 'disconnected');
  online();
  await until('back at once', () => aw.state === 'connected', 1000);
  assert.equal(first.sockets, 2);
  online(); // a working connection stays
  await wait(150);
  assert.equal(first.sockets, 2);

  aw.disconnect();
  online();
  await wait(50);
  assert.equal(aw.state, 'disconnected');
});

test('disconnect and connect directly after each other', { timeout: 10000 }, async (t) => {
  const server = await start(t);
  const aw = client(server.port);
  t.after(() => aw.disconnect());
  const news = aw.subscribe('news');
  await until('subscribed', () => news.subscribed);
  aw.disconnect().connect();
  await until('subscribed again', () => news.subscribed);
  let again = true;
  aw.bind('disconnected', () => { if (again) aw.connect(); }); // some pages do this themselves
  server.drop();
  await until('one more', () => server.sockets === 3 && news.subscribed);
  await wait(150);
  again = false;
  assert.equal(server.sockets, 3);
  assert.equal(server.open(), 1);
});
