// SkyLight / BlockLight per section.
// Run: node tests/test-light.mjs
import fs from 'node:fs';

import { writeRegions, readRegion, computeLights } from '../app/js/world/anvil.js';
import { readNbt, plain } from '../app/js/world/nbt.js';
import { inflate } from '../app/js/lib/pako.esm.mjs';

const blocks18 = JSON.parse(fs.readFileSync(new URL('../app/data/blocks.json', import.meta.url), 'utf8'));
const nameForId = (id) => (blocks18[id] && blocks18[id].name) || 'stone';
// filterLight / emitLight lookups from blocks.json
const filterLight = (id) => (blocks18[id] && blocks18[id].filterLight) || 0;
const emitLight = (id) => (blocks18[id] && blocks18[id].emitLight) || 0;

let fails = 0;
const ok = (c, m) => { if (c) console.log('ok   ' + m); else { console.error('FAIL ' + m); fails++; } };
const eq = (a, b, m) => ok(a === b, m + ' (got ' + a + ', want ' + b + ')');

function makeChunk(cx, cz) {
  const sections = new Array(24).fill(null);
  for (let sy = 0; sy < 24; sy++) {
    const sec = new Uint16Array(4096);
    for (let i = 0; i < 4096; i++) {
      const y = (sy << 4) + (i >> 8) - 64;
      // stone floor at y<60, torch at (1,60,1) -> emit 14
      let st = (y < 60 ? 1 : 0) << 4;
      if (y === 60 && (i & 15) === 1 && ((i >> 4) & 15) === 1) st = 50 << 4; // torch id 50
      sec[i] = st;
    }
    sections[sy] = sec;
  }
  const biomes = new Uint8Array(256);
  for (let i = 0; i < 256; i++) biomes[i] = 1;
  return { cx, cz, sections, biomes };
}

// torch id check
console.log('torch filter/emit', filterLight(50), emitLight(50));

const chunk = makeChunk(0, 0);
const regions = writeRegions([chunk], { nameForId, filterLight: (id) => filterLight(id), emitLight: (id) => emitLight(id), now: 1700000000000 });
const raw = regions.get('region/r.0.0.mca');

// inspect NBT directly
function inflateRaw(r) {
  const dv = new DataView(r.buffer, r.byteOffset, r.byteLength);
  const start = (dv.getUint32(0) >>> 8) * 4096;
  const len = dv.getUint32(start);
  return inflate(r.subarray(start + 5, start + 4 + len));
}
const { value } = readNbt(inflateRaw(raw));
const v = plain(value);
ok(Array.isArray(v.sections) && v.sections.length === 24, '24 sections');
for (let i = 0; i < 24; i++) {
  const sec = v.sections[i];
  ok(sec && sec.SkyLight, 'section ' + i + ' has SkyLight');
  ok(sec && sec.BlockLight, 'section ' + i + ' has BlockLight');
  ok(sec.SkyLight && sec.SkyLight.length === 2048, 'section ' + i + ' SkyLight 2048 bytes');
  ok(sec.BlockLight && sec.BlockLight.length === 2048, 'section ' + i + ' BlockLight 2048 bytes');
}
// sky light at top section should be 15 somewhere (open sky)
const topSec = v.sections[23];
let maxSky = 0;
for (const b of topSec.SkyLight) { const lo = b & 15, hi = (b >> 4) & 15; maxSky = Math.max(maxSky, lo, hi); }
ok(maxSky === 15, 'top section has sky light 15 (got ' + maxSky + ')');
// block light near torch: section at y=60 is section 3 (sy=3, y 48-63). Check block light > 0 there.
const sec3 = v.sections[7];
let maxBlk = 0;
for (const b of sec3.BlockLight) { const lo = b & 15, hi = (b >> 4) & 15; maxBlk = Math.max(maxBlk, lo, hi); }
ok(maxBlk > 0, 'torch section has block light > 0 (got ' + maxBlk + ')');

// computeLights sanity
const cl = computeLights(chunk, { nameForId, filterLight: (id) => filterLight(id), emitLight: (id) => emitLight(id) });
ok(cl.sky.length === 98304, 'computeLights sky length');
ok(cl.block.length === 98304, 'computeLights block length');

if (fails) { console.error(fails + ' failure(s)'); process.exit(1); }
console.log('light: all checks passed');
