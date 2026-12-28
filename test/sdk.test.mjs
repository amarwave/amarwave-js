// Tests the built files against a small local server, nothing reaches AmarWave.
import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import { WebSocketServer } from 'ws';

const builds = {
  require: createRequire(import.meta.url)('../dist/amarwave.cjs'),
  import: await import('../dist/amarwave.node.mjs'),
};

for (const [name, { AmarWave }] of Object.entries(builds)) {
  test(`${name}: connects, signs a private channel and receives an event`, { timeout: 10000 }, async (t) => {
    const server = new WebSocketServer({ port: 0, host: '127.0.0.1' });
    await once(server, 'listening');
    const received = [];
    server.on('connection', (ws) => {
      ws.send(JSON.stringify({ event: 'amarwave:connection_established', data: { socket_id: '123.456' } }));
      ws.on('message', (raw) => {
        const msg = JSON.parse(raw);
        if (msg.event !== 'amarwave:subscribe') return;
        received.push(msg.data);
        const { channel } = msg.data;
        ws.send(JSON.stringify({ event: 'amarwave_internal:subscription_succeeded', channel, data: {} }));
        ws.send(JSON.stringify({ event: 'message', channel, data: { text: 'hi' } }));
      });
    });

    const aw = new AmarWave({
      appKey: 'test-key',
      appSecret: 'test-secret',
      wsHost: '127.0.0.1',
      wsPort: server.address().port,
    });
    t.after(() => {
      aw.disconnect();
      for (const ws of server.clients) ws.terminate();
      server.close();
    });

    const event = new Promise((resolve) => aw.subscribe('private-chat').bind('message', resolve));
    aw.connect();

    assert.deepEqual(await event, { text: 'hi' });
    assert.equal(received[0].auth, 'test-key:3bc65d5cd0a0506fdf791b8ac17654fcca6e5d98675585bcd4744a165f51146b');
  });
}

for (const [name, { AmarWave }] of Object.entries(builds)) {
  test(`${name}: members, client events and missed events`, { timeout: 10000 }, async (t) => {
    const server = new WebSocketServer({ port: 0, host: '127.0.0.1' });
    await once(server, 'listening');
    const subscribed = [];
    const clientEvents = [];
    let gotBoth;
    const both = new Promise((resolve) => { gotBoth = resolve; });
    server.on('connection', (ws, req) => {
      assert.match(req.url, /[?&]members=1/);
      const send = (msg) => ws.send(JSON.stringify({ channel: 'presence-room', ...msg }));
      send({ event: 'amarwave:connection_established', data: { socket_id: '1.2' } });
      ws.on('message', (raw) => {
        const msg = JSON.parse(raw);
        if (msg.event.startsWith('client-') && clientEvents.push(msg) === 2) gotBoth();
        if (msg.event !== 'amarwave:subscribe' || msg.data.channel !== 'presence-room') return;
        subscribed.push(msg.data);
        const { user_id } = JSON.parse(msg.data.channel_data);
        send({ event: 'amarwave_internal:subscription_succeeded', id: '5-0',
          data: JSON.stringify({ presence: { count: 1, ids: [user_id], hash: { [user_id]: {} } } }) });
        if (subscribed.length > 1) return;
        send({ event: 'amarwave_internal:member_added', data: { user_id: 'ali', user_info: { name: 'Ali' } } });
        send({ event: 'amarwave_internal:member_added', data: { user_id: 'sara', user_info: null } });
        send({ event: 'amarwave_internal:member_removed', data: { user_id: 'sara' } });
        send({ event: 'message', id: '7-0', data: {} });
      });
    });
    const aw = new AmarWave({
      appKey: 'k', appSecret: 's', wsHost: '127.0.0.1', wsPort: server.address().port, reconnectDelay: 10,
    });
    t.after(() => {
      aw.disconnect();
      for (const ws of server.clients) ws.terminate();
      server.close();
    });

    const room = aw.subscribe('presence-room');
    assert.equal(room.sendClientEvent('typing', {}), false);
    const log = [];
    room.bind('subscribed', () => log.push(`me ${room.me.user_id in room.members}`));
    room.bind('member_added', (m) => log.push(`+${m.user_id} ${room.memberCount}`));
    room.bind('member_removed', (m) => log.push(`-${m.user_id} ${room.memberCount}`));
    await new Promise((resolve) => room.bind('message', resolve));
    assert.deepEqual(log, ['me true', '+ali 2', '+sara 3', '-sara 2']);
    assert.deepEqual(room.members.ali, { name: 'Ali' });

    assert.equal(room.sendClientEvent('typing', { on: true }), true);
    assert.equal(room.sendClientEvent('client-stop', null), true);
    assert.throws(() => aw.subscribe('public').sendClientEvent('typing', {}));
    aw.unsubscribe('public');

    await both;
    for (const ws of server.clients) ws.terminate();
    await new Promise((resolve) => room.bind('subscribed', resolve));
    assert.deepEqual(subscribed.map((s) => s.last_event_id), [undefined, '7-0']);
    assert.equal(room.memberCount, 1);
    assert.deepEqual(clientEvents, [
      { event: 'client-typing', channel: 'presence-room', data: { on: true } },
      { event: 'client-stop', channel: 'presence-room', data: {} },
    ]);
  });
}
