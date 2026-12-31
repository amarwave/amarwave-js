// Sign-in, events for one user and cache channels, against a small local server.
import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { WebSocketServer } from 'ws';
import { AmarWave } from '../dist/amarwave.node.mjs';

const local = (port, more) => new AmarWave({
  appKey: 'test-key', wsHost: '127.0.0.1', wsPort: port, apiPort: port, forceTLS: false, reconnectDelay: 10, ...more,
});

async function start(t, onMessage) {
  const posts = [];
  const signer = new AmarWave({ appKey: 'test-key', appSecret: 'test-secret' });
  let sockets = 0;
  const http = createServer(async (req, res) => {
    if (req.url.startsWith('/ws/')) return res.writeHead(404).end();
    let raw = '';
    for await (const part of req) raw += part;
    const body = JSON.parse(raw);
    posts.push([req.url, body]);
    if (req.url === '/refuse') res.statusCode = 403;
    res.end(JSON.stringify(req.url === '/user-auth' ? await signer.authenticateUser(body.socket_id, { id: 7, name: 'Ali' }) : {}));
  }).listen(0, '127.0.0.1');
  await once(http, 'listening');
  const wss = new WebSocketServer({ server: http });
  wss.on('connection', (ws) => {
    const send = (event, data, more) => ws.send(JSON.stringify({ event, data: JSON.stringify(data), ...more }));
    send('amarwave:connection_established', { socket_id: `${++sockets}.5` });
    ws.on('message', (m) => onMessage(JSON.parse(m), send, ws));
  });
  t.after(() => { wss.clients.forEach((c) => c.terminate()); wss.close(); http.close(); http.closeAllConnections(); });
  return { port: http.address().port, posts, sockets: () => sockets, clients: wss.clients };
}

test('signs in, gets its events, again after a reconnect, and stays away when disconnected', { timeout: 10000 }, async (t) => {
  const seen = [];
  const server = await start(t, (msg, send, ws) => {
    seen.push(msg);
    if (msg.event === 'amarwave:signin') send('amarwave:signin_success', { user_data: msg.data.user_data });
    if (msg.event !== 'amarwave:subscribe') return;
    const channel = msg.data.channel;
    send('amarwave_internal:subscription_succeeded', {}, { channel, id: '5-0' });
    if (msg.data.last_event_id) {
      send('amarwave:disconnected', { reason: 'user_disconnected', code: 4009 });
      ws.close(4009);
    } else send('order', { n: 1 }, { channel, id: '6-0' });
  });
  const aw = local(server.port, { userAuthEndpoint: `http://127.0.0.1:${server.port}/user-auth` });
  const got = [];
  aw.user.bind_global((event, data) => got.push([event, data]));
  const order = aw.user.once('order');
  aw.signin();
  assert.deepEqual(await order, { n: 1 });
  assert.equal(aw.user.id, '7');
  assert.deepEqual(got[0], ['signed_in', { id: '7', name: 'Ali' }]);
  assert.equal(aw.channel('#server-to-user-7'), null);

  server.clients.forEach((c) => c.terminate());
  await new Promise((r) => setTimeout(r, 300));
  const subs = seen.filter((m) => m.event === 'amarwave:subscribe').map((m) => m.data);
  assert.deepEqual(subs, [{ channel: '#server-to-user-7' }, { channel: '#server-to-user-7', last_event_id: '6-0' }]);
  assert.equal(server.sockets(), 2, 'must not come back after the server disconnected the user');
  assert.equal(aw.state, 'disconnected');
  assert.equal(aw.user.id, null);
});

test('tells when the sign-in fails', { timeout: 10000 }, async (t) => {
  const server = await start(t, (msg, send) => {
    if (msg.event === 'amarwave:signin') send('amarwave:error', { message: 'user sign-in failed', code: 4009 });
  });
  for (const [path, want] of [['refuse', 'Auth failed: 403'], ['user-auth', 'user sign-in failed']]) {
    const aw = local(server.port, { userAuthEndpoint: `http://127.0.0.1:${server.port}/${path}` });
    aw.bind('error', () => {});
    const failed = aw.user.once('error');
    aw.signin();
    assert.equal(await failed, want);
    aw.disconnect();
  }
});

test('server methods', async (t) => {
  const server = await start(t, () => {});
  const aw = local(server.port, { appSecret: 'test-secret' });
  assert.deepEqual(await aw.authenticateUser('123.456', { id: 7 }), { auth: 'test-key:ed3fae321a2d967c2a12a36e18839ca46ef2126617d0ccd8e2637f9803fcd72c', user_data: '{"id":"7"}' });
  for (const [socket, user] of [['1.2:presence-x', { id: 7 }], ['1.2', {}], ['1.2', { id: 'x'.repeat(165) }]]) {
    await assert.rejects(aw.authenticateUser(socket, user));
  }
  await assert.rejects(local(server.port).authenticateUser('1.2', { id: 7 }), /appSecret/);
  assert.equal(await aw.sendToUser('7', 'order', { n: 1 }), true);
  assert.equal(await aw.disconnectUser('7'), true);
  const keys = { app_key: 'test-key', app_secret: 'test-secret' };
  assert.deepEqual(server.posts, [
    ['/api/v1/trigger', { ...keys, channel: '#server-to-user-7', name: 'order', data: { n: 1 } }],
    ['/api/v1/users/disconnect', { ...keys, user_id: '7' }],
  ]);
});

test('live subscriber count and who is online', { timeout: 10000 }, async (t) => {
  const server = await start(t, (msg, send) => {
    if (msg.event === 'amarwave:signin') {
      send('amarwave:signin_success', { user_data: msg.data.user_data });
      send('amarwave_internal:watchlist_events', { events: [{ name: 'online', user_ids: ['1', '2'] }, { name: 'offline', user_ids: ['3'] }] });
      send('amarwave_internal:watchlist_events', { events: [{ name: 'offline', user_ids: ['1'] }] });
      send('amarwave_internal:watchlist_events', { events: [{ name: 'online', user_ids: ['2'] }] });
    }
    if (msg.event !== 'amarwave:subscribe') return;
    const channel = msg.data.channel;
    send('amarwave_internal:subscription_succeeded', {}, { channel });
    send('amarwave_internal:subscription_count', { subscription_count: 125 }, { channel });
  });
  const aw = local(server.port, { userAuthEndpoint: `http://127.0.0.1:${server.port}/user-auth` });
  const news = aw.subscribe('news');
  assert.equal(news.subscriptionCount, null);
  assert.equal(await news.once('subscription_count'), 125);
  assert.equal(news.subscriptionCount, 125);

  const seen = [];
  aw.user.watchlist.bind_global((event, ids) => seen.push([event, ids]));
  aw.signin();
  while (seen.length < 4) await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(seen, [['online', ['1', '2']], ['offline', ['3']], ['offline', ['1']], ['online', ['2']]]);
  assert.deepEqual(aw.user.watchlist.online, ['2']);
  aw.disconnect();
  await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual(aw.user.watchlist.online, []);
  assert.equal(news.subscriptionCount, null);
});

test('cache channel', { timeout: 10000 }, async (t) => {
  const server = await start(t, (msg, send) => {
    if (msg.event !== 'amarwave:subscribe') return;
    const channel = msg.data.channel;
    send('amarwave_internal:subscription_succeeded', {}, { channel });
    if (channel === 'cache-empty') send('amarwave:cache_miss', {}, { channel });
    else send('price', { v: 2 }, { channel, id: '3-0' });
  });
  const aw = local(server.port);
  t.after(() => aw.disconnect());
  await aw.subscribe('cache-empty').once('cache_miss');
  assert.deepEqual(await aw.subscribe('cache-btc').once('price'), { v: 2 });
});

test('authorizeCall signs who may call whom', async () => {
  const { createHmac } = await import('node:crypto');
  const aw = new AmarWave({ appKey: 'k', appSecret: 's' });
  const { auth, call } = await aw.authorizeCall({ to: [8, 'সারা'], video: true, call_id: 'c1', user_id: 'admin' }, 7);
  assert.equal(auth, 'k:' + createHmac('sha256', 's').update(`call|${call}`).digest('hex'));
  assert.match(call, /^[\w-]+$/); // no ":", so it is never the signature of a channel
  const { time, ...order } = JSON.parse(Buffer.from(call, 'base64url'));
  assert.ok(Math.abs(Date.now() / 1000 - time) < 2);
  assert.deepEqual(order, { user_id: '7', to: ['8', 'সারা'], video: true, call_id: 'c1' });
  for (const [request, user] of [[{}, 7], [undefined, 7], [{ to: [] }, 7], [{ to: 'x' }, 7], [{ to: [''] }, 7],
    [{ to: Array(50).fill('x') }, 7], [{ to: ['8'] }, ''], [{ to: ['8'] }, undefined], [{ to: ['x'.repeat(165)] }, 7]]) {
    await assert.rejects(aw.authorizeCall(request, user));
  }
  await assert.rejects(new AmarWave({ appKey: 'k' }).authorizeCall({ to: ['8'] }, 7), /appSecret/);
  assert.equal(aw.apiUrl, 'https://amarwave.com');
});
