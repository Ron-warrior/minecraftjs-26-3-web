// Native 26.3 live-path test: generator -> wire bytes -> client Chunk -> slice.
// Checks that real 26.3 state ids (deepslate, ores) survive the adapter's
// legacy+25.3 output and the client slice sees them with legacy light.
import fs from 'node:fs';
import { createGenerator263Adapter } from '../app/js/local/gen263.js';
import { serializeChunk, serializeNativeSections } from '../app/js/local/chunkio.js';
import { Chunk } from '../app/js/world/chunk.js';
import { World } from '../app/js/world/world.js';
import { buildSlice } from '../app/js/world/slice.js';
import { initBlocks263, blockForState } from '../app/js/world/blocks263.js';
import { initBlocks } from '../app/js/world/blocks.js';

const root = process.cwd() + '/';
const load = (p) => JSON.parse(fs.readFileSync(root + p, 'utf8'));
const blocks263 = load('app/data/mc263-blocks.json');
const biomes263 = load('app/data/mc263-biomes.json');
const blocks18 = load('app/data/blocks.json');
const biomes18 = load('app/data/biomes.json');
const data = load('app/data/gen263.json');
initBlocks263(blocks263);
initBlocks(blocks18, load('app/data/blockCollisionShapes.json'));

let fails = 0;
const ok = (c, m) => { if (c) console.log('ok   ' + m); else { console.error('FAIL ' + m); fails++; } };

const a = createGenerator263Adapter({ seed: '42', data, blocks263, biomes263, blocks18, biomes18 });
const ch = a.genChunkBase(0, 0);
ok(ch.sections.length === 24 && Array.isArray(ch.sections263), 'generator returns 24 legacy + native 26.3 sections');
ok(ch.sections263.length === 24, 'native sections cover 24 sections');
let nativeDeep = 0, legacyDeep = 0, deepName = null;
for (let s = 0; s < 24; s++) {
  const n = ch.sections263[s], l = ch.sections[s];
  if (!n) continue;
  for (let i = 0; i < 4096; i++) {
    const y = s * 16 + (i >> 8) - 64;
    if (!n[i]) continue;
    if (y < 0) {
      const b = blockForState(n[i]);
      if (b && /deepslate/.test(b.name)) { nativeDeep++; if (!deepName) deepName = b.name; }
      if (l && l[i] && (l[i] >> 4) === 1) legacyDeep++;
    }
  }
}
ok(nativeDeep > 0, 'native sections contain deepslate states below y=0 (' + nativeDeep + ', ' + deepName + ')');
ok(legacyDeep > 0, 'legacy cells still populated (stone fallback below 0: ' + legacyDeep + ')');

const legacy = serializeChunk({ sections: ch.sections, biomes: ch.biomes });
const nat = serializeNativeSections(ch.sections263);
const c = new Chunk(0, 0, true);
c.load(legacy.data, 0, legacy.bitMap, true, true);
const loaded = c.loadNative(nat.data, nat.bitMap);
ok(loaded && c.stateFormat === 'mc263' && c.sections263 && c.sections263.length === 24, 'client Chunk loads native sections');
let same = 0, total = 0;
for (let s = 0; s < 24; s++) {
  const a1 = ch.sections263[s], a2 = c.sections263 && c.sections263[s];
  if (!a1 || !a2) continue;
  for (let i = 0; i < 4096; i++) { total++; if (a1[i] === a2[i]) same++; }
}
ok(total > 0 && same === total, 'native state ids round-trip byte for byte (' + same + '/' + total + ')');

const w = new World();
w.chunks.set('0,0', c);
const sl = buildSlice(w, 0, 3, 0);
ok(sl.stateFormat === 'mc263', 'slice selects native 26.3 format');
let nativeAtDeep = 0, skyAtDeep = 0;
for (let z = 0; z < 16; z++) for (let x = 0; x < 16; x++) {
  const y = -10, si = (y + 64) >> 4, i = ((y + 64) & 15) << 8 | z << 4 | x;
  const st = sl.states[(y - sl.oy) * 400 + (z - sl.oz) * 20 + (x - sl.ox)];
  if (sl.states.length && ch.sections263[si] && st === ch.sections263[si][i]) nativeAtDeep++;
  const li = sl.light[(y - sl.oy) * 400 + (z - sl.oz) * 20 + (x - sl.ox)];
  if ((li >> 4) < 15) skyAtDeep++;
}
ok(nativeAtDeep === 256, 'slice copies native deepslate states at y=-10');
ok(skyAtDeep > 0, 'slice uses computed legacy light (not full sky underground)');

// Local edit falls back to legacy palette for the whole column.
w.setState(0, 300, 0, 1 << 4);
ok(c.sections263 === null && buildSlice(w, 0, 22, 0).stateFormat !== 'mc263', 'local edit falls back to legacy meshing');
console.log(fails ? fails + ' failure(s)' : 'native263 path: all checks passed');
process.exit(fails ? 1 : 0);
