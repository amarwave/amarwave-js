import { AmarWaveCalls } from './AmarWaveCalls';

// In a script from another address, such as a CDN, import() does not know where
// that script came from. The <script> tag does.
const src = (globalThis.document?.currentScript as HTMLScriptElement | null)?.src;
if (src) AmarWaveCalls.prototype._livekit = () => import(new URL('calls-engine.esm.js', src).href);

export default AmarWaveCalls;
