// Checks when the client uses TLS. Opens no connection.
import test from 'node:test';
import assert from 'node:assert/strict';
import AmarWave from '../dist/amarwave.node.mjs';

test('TLS is on by default, and off only for a local server', () => {
  const urls = (config) => {
    const aw = new AmarWave({ appKey: 'k', ...config });
    return [aw._buildWsURL().split('/ws?')[0], aw._apiOrigin()];
  };
  const tls = (config) => urls(config).map((url) => /^(wss|https):/.test(url));
  const on = [true, true];
  const off = [false, false];

  assert.deepEqual(urls({}), ['wss://amarwave.com', 'https://amarwave.com']);
  assert.deepEqual(urls({ cluster: 'default' }), ['wss://amarwave.com', 'https://amarwave.com']);
  assert.deepEqual(urls({ cluster: 'local' }), ['ws://localhost:3001', 'http://localhost:8000']);
  for (const host of ['localhost', 'app.localhost', '127.0.0.1', '127.8.8.8', '::1', '10.0.2.2', '192.168.1.5', '172.16.0.9', '172.31.255.1']) {
    assert.deepEqual(tls({ wsHost: host, apiHost: host, apiPort: 8000 }), off, host);
    assert.deepEqual(tls({ wsHost: host, apiHost: host, apiPort: 8000, forceTLS: true }), on, host);
  }
  for (const host of ['realtime.example.com', '172.15.0.1', '172.32.0.1', '11.0.0.1', '192.169.1.1', '10.example.com', 'localhost.example.com', '10.0.0.1.example.com']) {
    assert.deepEqual(tls({ wsHost: host, apiHost: host, apiPort: 8000 }), on, host);
    assert.deepEqual(tls({ wsHost: host, apiHost: host, apiPort: 8000, forceTLS: false }), off, host);
  }
  // Each address is checked by itself
  assert.deepEqual(tls({ apiHost: 'localhost', apiPort: 8000 }), [true, false]);
  assert.equal(urls({ forceTLS: false })[0], 'ws://amarwave.com');
  // A hostname given as the cluster
  assert.deepEqual(urls({ cluster: '192.168.1.5' }), ['ws://192.168.1.5:3001', 'http://192.168.1.5:8000']);
  assert.deepEqual(urls({ cluster: 'realtime.example.com' }), ['wss://realtime.example.com', 'https://realtime.example.com']);
});
