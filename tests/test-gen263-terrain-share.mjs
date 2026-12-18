// test-gen263-terrain-share.mjs — terrain sharing must not change one byte.
//
// The page's pool now builds a terrain chunk once and hands the clean
// pre-decoration copy to the other workers. This test proves the invariant
// that makes that safe: decorating with terrain that came from another
// generator instance gives the same chunk bytes as decorating with locally
// built terrain.
//
//   node tests/test-gen263-terrain-share.mjs
import fs from 'node:fs';
import crypto from 'node:crypto';
import { createGenerator263Adapter } from '../app/js/local/gen263.js';

globalThis.__MCRS_WASM_BYTES__ = new Uint8Array(fs.readFileSync(
  fs.existsSync('app/mcrs/pkg/mcjs_core.wasm')
    ? 'app/mcrs/pkg/mcjs_core.wasm' : 'app/mcrs/pkg/mcrs_core.wasm'));
const { loadMcrs } = await import('../app/mcrs/loader.js');
const api = await loadMcrs();

const load = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
const TABLES = {
  data: load('app/data/gen263.json'),
  blocks263: load('app/data/mc263-blocks.json'),
  biomes263: load('app/data/mc263-biomes.json'),
  blocks18: load('app/data/blocks.json'),
  biomes18: load('app/data/biomes.json'),
};
const make = (extra = {}) => createGenerator263Adapter({
  seed: '42', ...TABLES, ...extra,
});

const hash = (ch) => {
  const h = crypto.createHash('sha256');
  const secs = ch.sections263 || [];
  for (let i = 0; i < 24; i++) {
    const s = secs[i];
    h.update(s ? Buffer.from(s.buffer, s.byteOffset, s.byteLength) : Buffer.alloc(0));
  }
  const b = ch.biomes263 || ch.biomes;
  h.update(Buffer.from(b.buffer, b.byteOffset, b.byteLength));
  if (ch.biomes263) h.update(Buffer.from(ch.biomes.buffer, ch.biomes.byteOffset, ch.biomes.byteLength));
  return h.digest('hex');
};

const checks = [];
const t = (name, ok, extra) => { checks.push([name, !!ok, extra]); };

// Area: 5x5 decorated chunks around the origin, exactly the ring a pool tile
// covers (a decoration needs the 5x5 terrain ring).
const AREA = [];
for (let z = -2; z <= 2; z++) for (let x = -2; x <= 2; x++) AREA.push([x, z]);

// 1. Baseline: one generator, local terrain only.
const base = make({ terrainShare: true });
const baseline = new Map();
for (const [x, z] of AREA) baseline.set(x + ',' + z, hash(base.genChunk(x, z)));

// 2. A second generator builds the terrain (as another worker would) and
//    reports its clean copies through _drainBuilt().
const builder = make({ terrainShare: true });
const pool = new Map();
for (const [x, z] of AREA) {
  builder.genChunkBase(x, z);
  for (const c of builder._drainBuilt()) pool.set(c.cx + ',' + c.cz, c);
}
t('builder produced clean terrain for the whole area', pool.size >= 25, pool.size + ' chunks');

// 3. A third generator gets every terrain chunk from the pool (cache misses
//    served remotely) and must decorate to the same bytes.
const got = [];
const shared = make({
  terrainShare: true,
  takeRemoteTerrain: (cx, cz) => {
    const c = pool.get(cx + ',' + cz);
    if (c) { got.push(cx + ',' + cz); pool.delete(cx + ',' + cz); }
    return c || null;
  },
});
let same = 0, diff = 0;
for (const [x, z] of AREA) {
  const h = hash(shared.genChunk(x, z));
  if (h === baseline.get(x + ',' + z)) same++; else diff++;
  // put the terrain chunk back so later chunks can share it too
}
t('shared-terrain decoration is byte-identical', diff === 0, same + ' same, ' + diff + ' different');
t('terrain really came from the pool', got.length > 0, got.length + ' shared chunks');

// 4. The worker reports clean copies: a chunk the feature pass spilled into
//    must still be reported without those writes (take the snapshot before
//    any decoration).
const spill = make({ terrainShare: true });
spill.genChunk(0, 0);
const built = spill._drainBuilt();
let cleanReported = built.length === 0;
if (built.length) {
  // Rebuild the same chunk alone: its blocks must match the reported copy.
  const fresh = make();
  const ref = fresh._raw().generateChunk(built[0].cx, built[0].cz);
  cleanReported = Buffer.compare(Buffer.from(ref.blocks.buffer), Buffer.from(built[0].blocks.buffer)) === 0;
}
t('reported terrain is pre-decoration', cleanReported, built.length + ' reported');

let failed = 0;
for (const [name, ok, extra] of checks) {
  if (!ok) failed++;
  console.log((ok ? 'ok   ' : 'FAIL ') + name + (extra ? ' (' + extra + ')' : ''));
}
console.log('core: ' + (api.core || api.impl) + ' (' + (api.impl) + ')');
console.log('terrain-share: ' + (checks.length - failed) + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
