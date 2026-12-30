import * as all from './amarwave.cjs';

// Node.js puts everything in the default export. Bundlers such as Next.js do not.
const cjs = all.default.default ? all.default : all;
export const { AmarWave, Beams, BeamsError, CLUSTERS, Channel, Connection, EventEmitter, User, Watchlist } = cjs;
export default cjs.default;
