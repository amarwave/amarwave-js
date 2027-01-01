// The rules of a call, with a small imitation of AmarWave and the media server.
// Picture, sound and showIn() need a real browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { AmarWaveCalls, CallsError } from '../dist/calls.esm.js';

const tick = () => new Promise((r) => setImmediate(r));
const later = async (n = 5) => { for (let i = 0; i < n; i++) await tick(); };

class FakeRoom {
  static all = [];
  handlers = {}; published = []; remoteParticipants = new Map(); closed = false;
  localParticipant = {
    identity: 'ali', getTrackPublication: () => undefined,
    publishTrack: async (t) => { this.published.push(t); },
  };
  constructor() { FakeRoom.all.push(this); }
  on(e, fn) { this.handlers[e] = fn; return this; }
  async connect(url, token) { this.at = [url, token]; if (FakeRoom.broken) throw new Error('no way'); }
  async disconnect() { this.closed = true; }
}

function setup(t, { deny, answer } = {}) {
  FakeRoom.all = []; FakeRoom.broken = false;
  const binds = {}, posts = [], tracks = [];
  const aw = { apiUrl: 'https://api.test', user: { id: 'ali', bind: (e, fn) => { binds[e] = fn; } } };
  const real = globalThis.fetch;
  t.after(() => { globalThis.fetch = real; });
  const view = (more) => ({ id: 'c1', video: false, by: 'ali', people: { ali: 'in', sara: 'ringing' }, version: 1, key: 'KEY', ...more });
  globalThis.fetch = async (url, init) => {
    const body = JSON.parse(init.body);
    posts.push([url, body, init.headers]);
    const [status, json] = await answer?.(url, body, view) || (url === '/call/auth'
      ? [200, { auth: 'k:sig', call: 'ORDER' }]
      : [200, { data: { call: view(), pass: { url: 'wss://media', token: 'PASS' } } }]);
    return { ok: status < 300, status, json: async () => json };
  };
  const calls = new AmarWaveCalls(aw, { auth: { headers: { 'X-Token': 'T' } } });
  const names = new Proxy({}, { get: (_, k) => k });
  calls._livekit = async () => ({
    Room: FakeRoom, RoomEvent: names, Track: { Source: names }, VideoPresets: { h540: { resolution: {} } },
    createLocalTracks: async (o) => {
      if (deny) throw Object.assign(new Error('x'), { name: deny });
      const made = ['audio', 'video'].filter((k) => o[k]).map((kind) => ({ kind, stopped: false, stop() { this.stopped = true; } }));
      tracks.push(...made);
      return made;
    },
  });
  Object.defineProperty(globalThis, 'navigator', { value: { mediaDevices: { getUserMedia() {} } }, configurable: true });
  return { calls, posts, tracks, view, news: (more) => binds['aw-call'](view(more)), signedIn: () => binds.signed_in(), aw };
}

test('a call: asks the own server, rings, connects, hears the answer, hangs up', async (t) => {
  const x = setup(t);
  const call = await x.calls.start('sara', { video: true });
  assert.deepEqual(x.posts.map((p) => [p[0], p[1]]), [
    ['/call/auth', { to: ['sara'], video: true }],
    ['https://api.test/api/v1/calls', { auth: 'k:sig', call: 'ORDER' }],
  ]);
  assert.equal(x.posts[0][2]['X-Token'], 'T');
  assert.equal(x.posts[1][2]['X-Token'], undefined, 'headers of the website do not go to AmarWave');
  assert.equal(x.calls.current, call);
  await later();
  assert.equal(call.state, 'connected');
  assert.deepEqual(FakeRoom.all[0].at, ['wss://media', 'PASS']);
  assert.deepEqual(FakeRoom.all[0].published.map((p) => p.kind), ['audio', 'video']);

  const people = [];
  call.on('people', (p) => people.push(p.sara));
  x.news({ version: 3, people: { ali: 'in', sara: 'in' } });
  x.news({ version: 2, people: { ali: 'in', sara: 'ringing' } }); // came too late
  assert.deepEqual(people, ['in']);
  await assert.rejects(x.calls.start('nila'), /call already/);

  let reason;
  call.on('ended', (r) => { reason = r; });
  await call.hangUp();
  assert.equal(reason, 'hung up');
  assert.deepEqual(x.posts.at(-1).slice(0, 2), ['https://api.test/api/v1/calls/c1/leave', { user_id: 'ali', key: 'KEY' }]);
  assert.ok(FakeRoom.all[0].closed && x.tracks.every((k) => k.stopped));
  assert.equal(x.calls.current, null);
  x.news({ version: 4, ended: 'hung up' });
  assert.equal(x.calls.current, null);
});

test('nobody rings when the microphone is not allowed', async (t) => {
  for (const [name, text] of [['NotAllowedError', /not allowed/], ['NotFoundError', /No microphone/], ['NotReadableError', /in use/]]) {
    const x = setup(t, { deny: name });
    await assert.rejects(x.calls.start(['sara']), (e) => e instanceof CallsError && text.test(e.message));
    assert.equal(x.posts.length, 0);
    assert.equal(x.calls.current, null);
  }
});

test('refused by the own server or by AmarWave: the microphone is off again', async (t) => {
  const own = setup(t, { answer: (url) => url === '/call/auth' && [403, { message: 'sara blocked you' }] });
  await assert.rejects(own.calls.start('sara'), (e) => e.status === 403 && e.message === 'sara blocked you');
  assert.ok(own.tracks[0].stopped);
  const strange = setup(t, { answer: () => [200, null] });
  await assert.rejects(strange.calls.start('sara'), /authorizeCall/);
  const aw = setup(t, { answer: (url) => url !== '/call/auth' && [409, { message: 'you are in another call' }] });
  await assert.rejects(aw.calls.start('sara'), (e) => e.status === 409);
  assert.ok(aw.tracks[0].stopped && !aw.calls.current);
});

test('everybody busy: ended at once, also for a listener that comes later', async (t) => {
  const x = setup(t, { answer: (url, _b, view) => url !== '/call/auth' && [200, { data: { call: view({ ended: 'busy' }), pass: null } }] });
  const call = await x.calls.start('sara');
  assert.deepEqual([call.state, call.endReason], ['ended', 'busy']);
  assert.ok(x.tracks[0].stopped);
  assert.equal(await new Promise((r) => call.on('ended', r)), 'busy');
});

test('an answer that is faster than the start is not lost', async (t) => {
  let x;
  x = setup(t, { answer: (url) => { if (url !== '/call/auth') x.news({ version: 2, people: { ali: 'in', sara: 'in' } }); } });
  const call = await x.calls.start('sara');
  assert.equal(call.people.sara, 'in');
  x = setup(t, { answer: (url) => { if (url !== '/call/auth') x.news({ version: 2, ended: 'rejected' }); } });
  const over = await x.calls.start('sara');
  assert.equal(over.endReason, 'rejected');
  assert.ok(x.tracks[0].stopped && FakeRoom.all.length === 0);
});

const ring = { by: 'sara', people: { ali: 'ringing', sara: 'in' } };

test('an incoming call: accept, and removed by the caller', async (t) => {
  const x = setup(t, { answer: (url, _b, view) => url.endsWith('/accept') && [200, { data: { call: view({ version: 2, people: { ali: 'in', sara: 'in' } }), pass: { url: 'u', token: 't' } } }] });
  let call;
  x.calls.on('incoming', (c) => { call = c; });
  x.news(ring);
  assert.deepEqual([call.from, call.state, call.video], ['sara', 'incoming', false]);
  const accepting = call.accept();
  await assert.rejects(call.accept(), /not ringing/); // a second click
  await accepting;
  await later();
  assert.equal(call.state, 'connected');
  x.news({ version: 3, people: { ali: 'removed', sara: 'in' } });
  assert.equal(call.endReason, 'removed');
  assert.ok(FakeRoom.all[0].closed);
});

test('an incoming call that nobody answers here', async (t) => {
  for (const [more, reason] of [
    [{ version: 2, people: { ali: 'missed', sara: 'left' }, ended: 'cancelled' }, 'missed'],
    [{ version: 2, people: { ali: 'missed', sara: 'in', nila: 'in' } }, 'missed'],
    [{ version: 2, people: { ali: 'in', sara: 'in' } }, 'answered on another device'],
  ]) {
    const x = setup(t);
    x.news(ring);
    const { current } = x.calls;
    x.news({ ...ring, ...more });
    assert.equal(current.endReason, reason);
    assert.equal(x.calls.current, null);
  }
  const x = setup(t);
  x.news(ring);
  await x.calls.current.reject();
  assert.match(x.posts[0][0], /c1\/reject$/);
  x.news({ ...ring, version: 1, ended: 'ended' }); // old news rings nobody
  assert.equal(x.calls.current, null);
});

test('rings until AmarWave says stop, and ends by itself only when that news never comes', async (t) => {
  const x = setup(t);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  x.news(ring);
  const call = x.calls.current;
  t.mock.timers.tick(50_000); // AmarWave stops after 45 seconds, this can come a bit late
  assert.equal(call.state, 'incoming');
  t.mock.timers.tick(5_000);
  assert.equal(call.endReason, 'missed');
});

test('the microphone is refused on accept: it still rings', async (t) => {
  const x = setup(t, { deny: 'NotAllowedError' });
  x.news(ring);
  await assert.rejects(x.calls.current.accept(), /not allowed/);
  assert.equal(x.calls.current.state, 'incoming');
  await x.calls.current.reject();
});

test('bad network: comes back, or gives up after 30 seconds', async (t) => {
  const x = setup(t);
  const call = await x.calls.start('sara');
  await later();
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const room = FakeRoom.all[0].handlers;
  room.Reconnecting();
  assert.equal(call.state, 'reconnecting');
  t.mock.timers.tick(29_000);
  room.Reconnected();
  t.mock.timers.tick(60_000);
  assert.equal(call.state, 'connected');
  room.SignalReconnecting();
  t.mock.timers.tick(30_000);
  assert.equal(call.endReason, 'connection lost');
  assert.match(x.posts.at(-1)[0], /leave$/);
});

test('the media server closes: waits a moment for the real reason', async (t) => {
  for (const news of [true, false]) {
    const x = setup(t);
    const call = await x.calls.start('sara');
    await later();
    t.mock.timers.enable({ apis: ['setTimeout'] });
    FakeRoom.all[0].handlers.Disconnected();
    if (news) x.news({ version: 2, ended: 'ended' });
    t.mock.timers.tick(3000);
    assert.equal(call.endReason, news ? 'ended' : 'connection lost');
    t.mock.timers.reset();
  }
  FakeRoom.broken = false;
  const x = setup(t);
  FakeRoom.broken = true;
  const warn = console.warn; console.warn = () => {};
  const call = await x.calls.start('sara');
  await later();
  console.warn = warn;
  assert.equal(call.endReason, 'could not connect');
});

test('after a reconnect to AmarWave it asks what happened', async (t) => {
  const x = setup(t, { answer: (url, _b, view) => url.endsWith('/state') && (x.over ? [410, { message: 'this call is over' }] : [200, { data: { call: view({ version: 5, people: { ali: 'in', sara: 'in' } }) } }]) });
  const call = await x.calls.start('sara');
  x.signedIn(); await later();
  assert.equal(call.people.sara, 'in');
  x.over = true;
  x.signedIn(); await later();
  assert.equal(call.endReason, 'ended');
});

test('says what is missing', async (t) => {
  assert.throws(() => new AmarWaveCalls({ user: {} }), /amarwave-js 2.8/);
  const x = setup(t);
  x.aw.user.id = null;
  await assert.rejects(x.calls.start('sara'), /signin/);
  assert.equal(AmarWaveCalls.isSupported(), false);
});

test('an error in the page does not stop the call', async (t) => {
  const x = setup(t);
  const error = console.error; console.error = () => {};
  const call = await x.calls.start('sara');
  call.on('people', () => { throw new Error('page'); });
  x.news({ version: 2, people: { ali: 'in', sara: 'in' } });
  console.error = error;
  assert.equal(call.people.sara, 'in');
});

test('as a script tag, the video part comes from the address of the script', async () => {
  const seen = [];
  const window = { URL, load: async (address) => { seen.push(address); }, document: { currentScript: { src: 'https://cdn.test/amarwave-js@2/dist/calls.min.js' } } };
  const code = readFileSync(new URL('../dist/calls.min.js', import.meta.url), 'utf8').replaceAll('import(', 'load(');
  vm.runInNewContext(`${code};this.Calls=AmarWaveCalls`, window);
  await window.Calls.prototype._livekit();
  assert.deepEqual(seen, ['https://cdn.test/amarwave-js@2/dist/calls-engine.esm.js']);
});
