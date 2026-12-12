// Focused checks for the fluidTick setBlock pass: getBlock chunk cache and
// tick-scoped block_change batching. Run: node tests/test-batch-cache.mjs
import { LocalServer } from '../app/js/local/server.js';

const assert = (c, m) => { if (!c) { console.error('FAIL:', m); process.exitCode = 1; } else console.log('ok  ', m); };
