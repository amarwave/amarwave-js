import typescript  from '@rollup/plugin-typescript';
import resolve     from '@rollup/plugin-node-resolve';
import dts         from 'rollup-plugin-dts';
import { minify }  from 'terser';
import { readFileSync }  from 'node:fs';
import { fileURLToPath } from 'node:url';

const banner = `/*!
 * AmarWave JS Client v2.2.1
 * Real-time WebSocket client for AmarWave servers
 * (c) 2024 AmarWave — MIT License
 * https://amarwave.io
 */`;

// Prepended only to the CJS build — auto-injects the ws WebSocket polyfill
// when running in Node.js < 21 (which has no global WebSocket).
// In Node.js 21+ and all browsers, globalThis.WebSocket is already defined
// so this block is skipped entirely.
const nodeCjsPreamble = `
if (typeof globalThis.crypto === 'undefined') {
  try {
    // Node.js 18 has WebCrypto but does not expose it as a global.
    globalThis.crypto = require('crypto').webcrypto;
  } catch (_) { /* not running in Node.js */ }
}
if (typeof globalThis.WebSocket === 'undefined') {
  try {
    var _WS = require('ws');
    globalThis.WebSocket = class AmarWaveWebSocket extends _WS {
      constructor(url, protocols) {
        super(url, protocols, {
          headers: {
            Origin: 'https://amarwave.com',
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
          },
          perMessageDeflate: false,
        });
      }
    };
  } catch (_) { /* ws not installed — Node.js 21+ has WebSocket built-in */ }
}
`;

// Emits dist/amarwave.node.mjs — the entry Node.js uses for `import`.
// It re-exports the CJS build so that `import` gets the same Node.js polyfills
// as `require`, while browsers and bundlers keep using the clean ESM build.
const nodeEsmEntry = () => ({
  name: 'amarwave-node-esm-entry',
  generateBundle(_options, bundle) {
    const cjs   = bundle['amarwave.cjs'];
    const names = cjs.exports.filter(name => name !== 'default');
    this.emitFile({
      type:     'asset',
      fileName: 'amarwave.node.mjs',
      source:
        "import * as all from './amarwave.cjs';\n\n" +
        '// Node.js puts everything in the default export. Bundlers such as Next.js do not.\n' +
        'const cjs = all.default.default ? all.default : all;\n' +
        `export const { ${names.join(', ')} } = cjs;\n` +
        'export default cjs.default;\n',
    });
  },
});

// ── Shared TS plugin config ───────────────────────────────────────────────────
const tsPlugin = () => typescript({
  tsconfig: './tsconfig.json',
  compilerOptions: { declaration: false },
  sourceMap: true,
});

// ── Calls: amarwave-js/calls ──────────────────────────────────────────────────
// The big video part is dist/calls-engine.esm.js. All builds of the calls load
// that one file with import(), so that a page gets it only when there is a call.
const { version } = JSON.parse(readFileSync('package.json', 'utf8'));
const callsBanner = `/*! AmarWave Calls v${version} - MIT License */`;
const engine = fileURLToPath(new URL('src/calls/engine.ts', import.meta.url));
const callsTs = () => typescript({ tsconfig: './tsconfig.calls.json', compilerOptions: { sourceMap: false } });
const min = { name: 'min', renderChunk: (code, chunk, { format }) => minify(code, { module: format === 'es', format: { comments: /^!/ } }) };
const callsBuild = (input, ...output) => ({
  input,
  external: [engine],
  output: output.map((o) => ({ banner: callsBanner, paths: { [engine]: './calls-engine.esm.js' }, ...o })),
  plugins: [callsTs()],
});

export default [
  callsBuild('src/calls/index.ts', { file: 'dist/calls.esm.js', format: 'esm' }, { file: 'dist/calls.cjs', format: 'cjs', exports: 'named' }),
  // For a <script> tag. Gives window.AmarWaveCalls.
  callsBuild('src/calls/cdn.ts', { file: 'dist/calls.min.js', format: 'iife', name: 'AmarWaveCalls', plugins: [min] }),
  {
    input: 'src/calls/engine.ts',
    output: {
      file: 'dist/calls-engine.esm.js', format: 'esm', plugins: [min],
      banner: '/*! Contains livekit-client, (c) LiveKit, Inc., Apache License 2.0. All licenses: THIRD-PARTY.md of amarwave-js */',
    },
    plugins: [resolve({ browser: true }), callsTs()],
  },
  {
    input: 'src/calls/index.ts',
    output: { file: 'dist/calls.d.ts', format: 'esm' },
    plugins: [dts({ tsconfig: './tsconfig.calls.json', compilerOptions: { stripInternal: true } })],
  },

  // ── UMD bundle for CDN / <script> tag ─────────────────────────────────────
  // Entry: src/cdn.ts  →  single default export
  // Result: window.AmarWave = AmarWave class  (used directly in HTML)
  {
    input: 'src/cdn.ts',
    output: {
      file:      'dist/amarwave.umd.js',
      format:    'umd',
      name:      'AmarWave',   // ← window.AmarWave = the class itself
      banner,
      exports:   'default',
      sourcemap: true,
    },
    plugins: [resolve(), tsPlugin()],
  },

  // ── ESM bundle (import AmarWave from 'amarwave' / bundlers) ───────────────
  // Entry: src/index.ts  →  all named + default exports
  {
    input: 'src/index.ts',
    output: {
      file:      'dist/amarwave.esm.js',
      format:    'esm',
      banner,
      sourcemap: true,
    },
    plugins: [resolve(), tsPlugin()],
  },

  // ── CJS bundle (const { AmarWave } = require('amarwave')) ─────────────────
  // Includes the Node.js WebSocket polyfill preamble — auto-skipped in browsers
  // and Node.js 21+ where WebSocket is already globally available.
  {
    input: 'src/index.ts',
    output: {
      file:      'dist/amarwave.cjs',
      format:    'cjs',
      banner:    banner + nodeCjsPreamble,
      exports:   'named',
      sourcemap: true,
    },
    plugins: [resolve(), tsPlugin(), nodeEsmEntry()],
  },

  // ── Type declarations bundle (single dist/index.d.ts) ─────────────────────
  {
    input:  'dist/types/index.d.ts',
    output: { file: 'dist/index.d.ts', format: 'esm' },
    plugins: [dts()],
  },
];
