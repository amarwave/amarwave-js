// Tests aw.beams() and amarwave-sw.js with a pretend browser and a pretend AmarWave.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';

const { AmarWave, Beams, BeamsError } = createRequire(import.meta.url)('../dist/amarwave.cjs');
const PUBLIC_KEY = 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4';

/** A browser and a server that remembers devices. */
function setup() {
  const env = { permission: 'granted', calls: [], devices: new Map(), nextId: 1, subscription: null, publicKey: PUBLIC_KEY };
  const store = new Map();
  const reply = (status, data, message = '') => ({ ok: status < 300, status, json: async () => ({ message, data }) });

  const registration = {
    active: { state: 'activated' },
    pushManager: {
      getSubscription: async () => env.subscription,
      subscribe: async ({ applicationServerKey }) => {
        const endpoint = `https://push.test/${env.nextId++}`;
        env.subscription = {
          endpoint,
          options: { applicationServerKey: applicationServerKey.buffer },
          toJSON: () => ({ endpoint, keys: {} }),
          unsubscribe: async () => { env.subscription = null; },
        };
        return env.subscription;
      },
    },
  };
  const define = (name, value) => Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  define('window', { isSecureContext: true, PushManager: class {}, Notification: class {} });
  define('location', { href: 'https://shop.example/page/1' });
  define('Notification', { requestPermission: async () => env.permission });
  define('localStorage', {
    getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k),
  });
  define('navigator', {
    serviceWorker: {
      register: async (url, { scope }) => { env.registered = { url, scope }; return registration; },
      getRegistration: async () => registration,
    },
  });
  define('fetch', async (url, init) => {
    const body = JSON.parse(init.body);
    const path = url.replace('https://amarwave.com/api/v1/beams/browser', '');
    env.calls.push(path);
    if (url === '/beams/auth') return { ok: env.user === body.user_id, status: 403, json: async () => ({ auth: `k:${body.device_id}` }) };
    assert.equal(body.app_key, 'k');
    if (path === '/config') return reply(200, { public_key: env.publicKey });
    if (path === '/devices') {
      let device = env.devices.get(body.device_id);
      if (!device || device.token !== body.token) {
        device = { device_id: String(env.nextId++), token: `t${env.nextId++}`, user_id: '', interests: [] };
        env.devices.set(device.device_id, device);
      }
      return reply(200, structuredClone(device));
    }
    const [, , id, action] = path.split('/');
    const device = env.devices.get(id);
    if (!device || device.token !== body.token) return reply(404, null, 'device not found');
    if (action === 'delete') env.devices.delete(id);
    if (action === 'interests') {
      device.interests = [...new Set([...device.interests, ...(body.add ?? [])])].filter((n) => !body.remove?.includes(n));
    }
    if (action === 'user') {
      if (body.user_id && body.auth !== `k:${id}`) return reply(403, null, 'the signature from your server is not valid');
      device.user_id = body.user_id;
    }
    const { token, ...rest } = structuredClone(device);
    return reply(200, rest);
  });
  env.take = () => env.calls.splice(0);
  return env;
}

const open = () => new AmarWave({ appKey: 'k' }).beams();

test('start, interests, user and stop', async () => {
  const env = setup();
  const beams = open();
  await assert.rejects(beams.addInterest('news'), /start\(\) first/);
  const state = await beams.start();
  assert.equal(state.userId, null);
  // Its own scope: a service worker of the website itself is not replaced.
  assert.deepEqual(env.registered, { url: '/amarwave-sw.js', scope: 'https://shop.example/amarwave-beams/' });
  assert.deepEqual(env.take(), ['/config', '/devices']);

  await Promise.all([beams.addInterest('news'), beams.addInterest('sport'), beams.addInterest('news')]);
  assert.equal(env.take().length, 2);
  await beams.removeInterest('sport');
  assert.deepEqual(beams.state.interests, ['news']);

  await assert.rejects(beams.setUser('ali'), (e) => e instanceof BeamsError && e.status === 403);
  env.user = 'ali';
  await beams.setUser('ali');
  env.take();
  await beams.setUser('ali');
  assert.deepEqual(env.take(), []);
  assert.equal(beams.state.userId, 'ali');

  // The next page needs no request at all.
  const next = open();
  assert.deepEqual(await next.start(), { deviceId: state.deviceId, userId: 'ali', interests: ['news'] });
  assert.deepEqual(env.take(), []);

  await next.clearUser();
  assert.equal(next.state.userId, null);
  await next.stop();
  assert.equal(next.state, null);
  assert.equal(env.subscription, null);
  assert.equal(env.devices.size, 0);
});

test('a device that the server deleted comes back with its interests', async () => {
  const env = setup();
  const beams = open();
  await beams.start();
  await beams.addInterest('news');
  env.devices.clear();
  await beams.addInterest('sport');
  assert.deepEqual(beams.state.interests, ['news', 'sport']);
  assert.equal(env.devices.size, 1);
});

test('a new address from the browser keeps the device', async () => {
  const env = setup();
  const beams = open();
  const { deviceId } = await beams.start();
  await beams.addInterest('news');
  env.subscription = null;
  assert.deepEqual(await beams.start(), { deviceId, userId: null, interests: ['news'] });
});

test('refused permission and missing support are clear errors', async () => {
  const env = setup();
  env.permission = 'denied';
  await assert.rejects(open().start(), /not allowed/);
  assert.deepEqual(env.take(), []);
  window.isSecureContext = false;
  assert.equal(Beams.isSupported(), false);
  await assert.rejects(open().start(), /HTTPS/);
});

test('amarwave-sw.js shows the notification and opens its link', async () => {
  const handlers = {}, shown = [], opened = [], reports = [];
  let online = true;
  let tabs = [];
  vm.runInNewContext(readFileSync(new URL('../dist/amarwave-sw.js', import.meta.url), 'utf8'), {
    URL,
    fetch: async (url, init) => {
      if (!online) throw new TypeError('Failed to fetch');
      assert.equal(init.mode, 'no-cors');
      reports.push([url, JSON.parse(init.body)]);
    },
    self: {
      addEventListener: (name, fn) => { handlers[name] = fn; },
      location: { origin: 'https://shop.example' },
      registration: { showNotification: async (title, options) => shown.push({ title, ...options }) },
      clients: { matchAll: async () => tabs, openWindow: async (url) => opened.push(url) },
    },
  });
  const fire = async (name, event) => {
    const work = [];
    handlers[name]({ ...event, waitUntil: (p) => work.push(p) });
    await Promise.all(work);
  };
  await fire('push', { data: { json: () => ({ id: '7', title: 'Hi', body: 'b', url: '/inbox' }) } });
  assert.equal(JSON.stringify(shown[0]), JSON.stringify({ title: 'Hi', body: 'b', tag: 'amarwave-7', data: { url: '/inbox' } }));
  await fire('push', { data: null });
  assert.equal(shown.length, 2);

  const notification = { data: { url: '/inbox' }, close: () => {} };
  await fire('notificationclick', { notification });
  assert.deepEqual(opened, ['https://shop.example/inbox']);
  let focused = 0;
  tabs = [{ url: 'https://shop.example/inbox', focus: async () => { focused++; } }];
  await fire('notificationclick', { notification });
  assert.equal(focused, 1);
  assert.equal(opened.length, 1);
  assert.deepEqual(reports, []); // these messages had no code

  const url = 'https://amarwave.com/api/v1/beams/browser/reports';
  await fire('push', { data: { json: () => ({ id: '8', title: 'Hi', report: 'code', report_url: url }) } });
  assert.deepEqual(reports.splice(0), [[url, { report: 'code', event: 'delivered' }]]);
  await fire('notificationclick', { notification: { data: shown[2].data, close: () => {} } });
  assert.deepEqual(reports.splice(0), [[url, { report: 'code', event: 'opened' }]]);
  assert.equal(opened.length, 2);
  online = false;
  await fire('push', { data: { json: () => ({ id: '9', title: 'Hi', report: 'code', report_url: url }) } });
  assert.equal(shown.length, 4);
});
