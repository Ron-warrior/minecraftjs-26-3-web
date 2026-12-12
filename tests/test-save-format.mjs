// Save format gaps: block entities, structures.starts, per-section biomes.
// Run: node tests/test-save-format.mjs
import fs from 'node:fs';
import crypto from 'node:crypto';

import {
  Byte, Short, Int, Long, Float, Double, ByteArray, IntArray, LongArray, ListTag, TAG,
  writeNbt, readNbt, plain,
} from '../app/js/world/nbt.js';
import { writeRegions, readRegion, unpackLongs } from '../app/js/world/anvil.js';
import { inflate } from '../app/js/lib/pako.esm.mjs';

const blocks18 = JSON.parse(fs.readFileSync(new URL('../app/data/blocks.json', import.meta.url), 'utf8'));
const nameForId = (id) => (blocks18[id] && blocks18[id].name) || 'stone';

let fails = 0;
const ok = (c, m) => { if (c) console.log('ok   ' + m); else { console.error('FAIL ' + m); fails++; } };
const eq = (a, b, m) => ok(a === b, m + ' (got ' + a + ', want ' + b + ')');

function makeChunk(cx, cz) {
  const sections = new Array(24).fill(null);
  for (let sy = 0; sy < 24; sy++) {
    const sec = new Uint16Array(4096);
    for (let i = 0; i < 4096; i++) {
      const y = (sy << 4) + (i >> 8) - 64;
      sec[i] = (y < 60 ? 1 : 0) << 4;
    }
    sections[sy] = sec;
  }
  const biomes = new Uint8Array(256);
  for (let i = 0; i < 256; i++) biomes[i] = i % 5 === 0 ? 12 : 1;
  return { cx, cz, sections, biomes };
}

// ---- 1. block entities round trip -----------------------------------------
{
  const chunk = makeChunk(0, 0);
  const extras = {
    blockEntities: [
      { id: 'minecraft:spawner', x: new Int(5), y: new Int(70), z: new Int(6),
        EntityId: 'minecraft:zombie', Delay: new Int(20), SpawnData: { id: 'minecraft:zombie' },
        MinSpawnDelay: new Int(200), MaxSpawnDelay: new Int(800), SpawnCount: new Int(4),
        MaxNearbyEntities: new Int(6), RequiredPlayerRange: new Int(16), SpawnRange: new Int(4) },
      { id: 'minecraft:banner', x: new Int(1), y: new Int(70), z: new Int(1),
        Base: new Int(4), Patterns: [{ Pattern: 'cre', Color: new Int(1) }] },
      { id: 'minecraft:skull', x: new Int(2), y: new Int(70), z: new Int(1),
        SkullType: new Byte(1), Rot: new Byte(4) },
      { id: 'minecraft:jukebox', x: new Int(3), y: new Int(70), z: new Int(1),
        Record: new Int(2257), RecordItem: { id: 'minecraft:music_disc_cat', Count: new Byte(1) } },
      { id: 'minecraft:daylight_detector', x: new Int(4), y: new Int(70), z: new Int(1),
        inverted: new Byte(1) },
    ],
  };
  const regions = writeRegions([chunk], { nameForId, extras: () => extras, now: 1700000000000 });
  const raw = regions.get('region/r.0.0.mca');
  const back = readRegion(raw)[0];
  ok(Array.isArray(back.blockEntities), 'block_entities read back as array');
  eq(back.blockEntities.length, 5, 'all 5 block entities survive');
  const sp = back.blockEntities.find((b) => b.id === 'minecraft:spawner');
  ok(!!sp, 'spawner present');
  eq(sp.EntityId, 'minecraft:zombie', 'spawner EntityId');
  eq(sp.Delay, 20, 'spawner Delay');
  ok(sp.SpawnData && sp.SpawnData.id === 'minecraft:zombie', 'spawner SpawnData');
  const bn = back.blockEntities.find((b) => b.id === 'minecraft:banner');
  eq(bn.Base, 4, 'banner Base');
  ok(Array.isArray(bn.Patterns) && bn.Patterns.length === 1, 'banner patterns survive');
  eq(bn.Patterns[0].Pattern, 'cre', 'banner pattern name');
  const sk = back.blockEntities.find((b) => b.id === 'minecraft:skull');
  eq(sk.SkullType, 1, 'skull type');
  eq(sk.Rot, 4, 'skull rotation');
  const jk = back.blockEntities.find((b) => b.id === 'minecraft:jukebox');
  eq(jk.Record, 2257, 'jukebox record id');
  ok(jk.RecordItem && jk.RecordItem.id === 'minecraft:music_disc_cat', 'jukebox record item');
  const dd = back.blockEntities.find((b) => b.id === 'minecraft:daylight_detector');
  eq(dd.inverted, 1, 'daylight detector inverted flag');
}

// ---- 2. structures.starts filled -----------------------------------------
{
  const chunk = makeChunk(0, 0);
  const extras = {
    structures: {
      References: { 'minecraft:village': [123] },
      starts: {
        'minecraft:village': {
          id: 'minecraft:village', ChunkX: new Int(0), ChunkZ: new Int(0),
          references: [123], pieces: [{ x: new Int(1), y: new Int(2), z: new Int(3) }],
        },
      },
    },
  };
  const regions = writeRegions([chunk], { nameForId, extras: () => extras, now: 1700000000000 });
  const raw = regions.get('region/r.0.0.mca');
  const { value } = readNbt(inflateRaw(raw));
  const v = plain(value);
  ok(v.structures && v.structures.starts, 'structures.starts present');
  const starts = v.structures.starts;
  ok(Object.keys(starts).length > 0, 'structures.starts is not empty');
  ok(starts['minecraft:village'], 'village start entry present');
  eq(starts['minecraft:village'].ChunkX, 0, 'start ChunkX');
  const back = readRegion(raw)[0];
  ok(back.structures && back.structures.starts && Object.keys(back.structures.starts).length > 0, 'structures survive readRegion');
}

// ---- 3. per-section biomes 4x4x4 -----------------------------------------
{
  const chunk = makeChunk(0, 0);
  const regions = writeRegions([chunk], { nameForId, now: 1700000000000 });
  const raw = regions.get('region/r.0.0.mca');
  const { value } = readNbt(inflateRaw(raw));
  const v = plain(value);
  ok(Array.isArray(v.sections) && v.sections.length === 16, '16 sections');
  for (let i = 0; i < 16; i++) {
    const sec = v.sections[i];
    ok(sec && sec.biomes, 'section ' + i + ' has biomes');
    ok(Array.isArray(sec.biomes.palette) && sec.biomes.palette.length >= 1, 'section ' + i + ' biome palette');
    // 64 entries -> if data present, unpack; if single (empty data) that's 1 palette entry
    if (sec.biomes.palette.length > 1) {
          const longs = sec.biomes.data.map((x) => BigInt(x));
      const bits = Math.max(1, Math.ceil(Math.log2(sec.biomes.palette.length)));
      const vals = unpackLongs(longs, bits, 64);
      ok(vals.length === 64, 'section ' + i + ' has 64 biome entries');
    }
  }
  // Heightmaps and sections are siblings (biomes next to them)
  ok(v.Heightmaps && v.Heightmaps.MOTION_BLOCKING, 'heightmap present');
}

function inflateRaw(raw) {
  const dv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  const start = (dv.getUint32(0) >>> 8) * 4096;
  const len = dv.getUint32(start);
  return inflate(raw.subarray(start + 5, start + 4 + len));
}

if (fails) { console.error(fails + ' failure(s)'); process.exit(1); }
console.log('save-format: all checks passed');
