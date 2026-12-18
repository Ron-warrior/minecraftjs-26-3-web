// structures2-diff.mjs — harness for the new modern structures in
// rustcore/src/structures2.rs (stronghold, ancient city, woodland mansion,
// trail ruins, nether fortress, bastion remnant, nether fossil, end city).
//
//   node rustcore/tools/structures2-diff.mjs [--quick] [--json]
//
// What it checks, for seeds 42, 0 and 263 (seed 42 only with --quick):
//   1. Placement rules. A JS reference computes, from the same seed, which
//      chunks must hold a start of each type (random_spread sets, concentric
//      stronghold rings with the 57x57 biome reservoir, weighted
//      nether_complexes pick, biome tags, heightmap / y rules). Rust runs
//      through structures2_start_count / start_fields with the same host data
//      and the start lists (count + type, in order) must agree.
//   2. Determinism. For one start of each type the chunk is rendered twice
//      (fresh context) and the block volume hash and block count must match.
//   3. Report. For every type the harness prints sample starts: chunk,
//      bounding box, piece count, piece names, non-air block count.
//
// Host data:
//   overworld: real gen263 terrain (raw biomeAtQuart + chunk heightmaps from
//              genChunkBase) for biomes and heights;
//   nether / end: deterministic synthetic biome + height functions (gen263 has
//              no nether or end dimension).
//
// Data requests (wasm -> host): kind 1 biome at chunk centre quart
// (cx*4+2, a, cz*4+2); kind 2 heightmap 256 i32 of chunk (cx, cz), mode a
// (0 = top non-air y); kind 3 biome at quart (cx, a, cz); kind 4 57x57 biome
// square around ring chunk (cx, cz) at quart y 0.
import fs from 'node:fs';

const ROOT = new URL('../../', import.meta.url).pathname;
const QUICK = process.argv.includes('--quick');
const JSON_OUT = process.argv.includes('--json');
globalThis.__MCRS_WASM_BYTES__ = new Uint8Array(fs.readFileSync(ROOT + 'app/mcrs/pkg/mcjs_core.wasm'));

const { loadMcrs } = await import(ROOT + 'app/mcrs/loader.js');
const { createGenerator263Adapter } = await import(ROOT + 'app/js/local/gen263.js');
const { JavaRandom } = await import(ROOT + 'app/js/util/jrandom.js');
const { isAir263 } = await import(ROOT + 'app/js/world/blocks263.js');

const load = (p) => JSON.parse(fs.readFileSync(ROOT + p, 'utf8'));
const data = load('app/data/gen263.json');
const blocks263 = load('app/data/mc263-blocks.json');
const biomes263 = load('app/data/mc263-biomes.json');
const blocks18 = load('app/data/blocks.json');
const biomes18 = load('app/data/biomes.json');
const biomeId = new Map(biomes263.biomes.map((b) => [b.name, b.id]));
const bId = (n) => {
  const k = String(n).replace(/^minecraft:/, '');
  const v = biomeId.get(k);
  return v === undefined ? -1 : v;
};
const tagIds = (name) => new Set((data.biomeTags[name] || []).map(bId));
const TAGS = {
  ancient: tagIds('minecraft:has_structure/ancient_city'),
  trail: tagIds('minecraft:has_structure/trail_ruins'),
  mansion: tagIds('minecraft:has_structure/woodland_mansion'),
  fortress: tagIds('minecraft:has_structure/nether_fortress'),
  bastion: tagIds('minecraft:has_structure/bastion_remnant'),
  fossil: tagIds('minecraft:has_structure/nether_fossil'),
  end: tagIds('minecraft:has_structure/end_city'),
  biased: tagIds('minecraft:stronghold_biased_to'),
};

const api = await loadMcrs();
const raw = api && api.raw;
if (!api || api.impl !== 'wasm' || !raw || !raw.structures2_setup) {
  console.error('structures2-diff: core has no structures2 exports (' + (api && api.impl) + ')');
  process.exit(1);
}
const table = fs.readFileSync(ROOT + 'app/data/mc263-structures2.bin');
const TABLE_OFF = 24 * 1024 * 1024;
if (new Uint8Array(raw.memory.buffer).length < TABLE_OFF + table.length + 4096) {
  console.error('structures2-diff: wasm memory too small for the table');
  process.exit(1);
}
new Uint8Array(raw.memory.buffer).set(table, TABLE_OFF);

const TYPE_NAMES = ['stronghold', 'ancient_city', 'mansion', 'trail_ruins', 'fortress', 'bastion_remnant', 'nether_fossil', 'end_city'];
const tyName = (i) => TYPE_NAMES[i] || ('?' + i);
const strOf = (idx) => {
  const p = raw.structures2_str_ptr(idx), l = raw.structures2_str_len(idx);
  if (p < 0 || l < 0) return '?';
  return Buffer.from(new Uint8Array(raw.memory.buffer, p, l)).toString('utf8');
};

// ---- JS random helpers (match rustcore structures2.rs) ---------------------
function largeFeatureRandom(seed, cx, cz) {
  const r = new JavaRandom(0);
  const s = BigInt.asIntN(64, BigInt(seed));
  r.setSeed(s);
  const a = BigInt.asIntN(64, r.nextLong());
  const b = BigInt.asIntN(64, r.nextLong());
  r.setSeed(BigInt.asIntN(64, BigInt(cx) * a ^ BigInt(cz) * b ^ s));
  return r;
}
function potentialOf(seed, set, cx, cz) {
  const rx = Math.floor(cx / set.spacing), rz = Math.floor(cz / set.spacing);
  const r = new JavaRandom(0);
  r.setSeed(BigInt(rx) * 341873128712n + BigInt(rz) * 132897987541n + BigInt(seed) + BigInt(set.salt));
  const range = set.spacing - set.separation;
  const ox = set.triangular ? (r.nextInt(range) + r.nextInt(range)) >> 1 : r.nextInt(range);
  const oz = set.triangular ? (r.nextInt(range) + r.nextInt(range)) >> 1 : r.nextInt(range);
  return [rx * set.spacing + ox, rz * set.spacing + oz];
}
const S_ANCIENT = { spacing: 24, separation: 8, salt: 20083232 };
const S_TRAIL = { spacing: 34, separation: 8, salt: 83469867 };
const S_MANSION = { spacing: 80, separation: 20, salt: 10387319, triangular: true };
const S_COMPLEX = { spacing: 27, separation: 4, salt: 30084232 };
const S_FOSSIL = { spacing: 2, separation: 1, salt: 14357921 };
const S_END = { spacing: 20, separation: 11, salt: 10387313, triangular: true };

// ---- host data providers ---------------------------------------------------
function makeOverworld(seed) {
  const adapter = createGenerator263Adapter({
    seed: String(seed), data, blocks263, biomes263, blocks18, biomes18,
    terrainPath: 'auto', featuresPath: 'auto', structuresPath: 'js',
  });
  const gen = adapter._raw();
  const hcache = new Map();
  const heights = (cx, cz, mode) => {
    const key = cx + ',' + cz + ',' + mode;
    let out = hcache.get(key);
    if (out) return out;
    const ch = adapter.genChunkBase(cx, cz);
    out = new Int32Array(256);
    const native = Array.isArray(ch.sections263);
    const secs = native ? ch.sections263 : ch.sections;
    const solidAt = (v) => (native ? v && !isAir263(v) : !!v);
    for (let lz = 0; lz < 16; lz++) {
      for (let lx = 0; lx < 16; lx++) {
        let found = -64;
        if (mode === 0) {
          for (let yy = 319; yy >= -64; yy--) {
            const s = secs[(yy + 64) >> 4];
            if (!s) continue;
            if (solidAt(s[(((yy + 64) & 15) << 8) | (lz << 4) | lx])) { found = yy; break; }
          }
        } else {
          for (let yy = -64; yy <= 319; yy++) {
            const s = secs[(yy + 64) >> 4];
            if (!s) continue;
            if (solidAt(s[(((yy + 64) & 15) << 8) | (lz << 4) | lx])) { found = yy; break; }
          }
        }
        out[lz * 16 + lx] = found;
      }
    }
    hcache.set(key, out);
    return out;
  };
  const biomeAt = (qx, qy, qz) => bId(gen.biomeAtQuart(qx, qy, qz));
  const biomeName = (qx, qy, qz) => gen.biomeAtQuart(qx, qy, qz);
  const sqCache = new Map();
  const square = (rx, rz) => {
    const k = rx + ',' + rz;
    let out = sqCache.get(k);
    if (out) return out;
    out = new Int32Array(57 * 57);
    const qx0 = rx * 4 + 2, qz0 = rz * 4 + 2;
    for (let dz = -28; dz <= 28; dz++) {
      for (let dx = -28; dx <= 28; dx++) {
        out[(dz + 28) * 57 + (dx + 28)] = bId(gen.biomeAtQuart(qx0 + dx, 0, qz0 + dz));
      }
    }
    sqCache.set(k, out);
    return out;
  };
  const hAt = (x, z) => heights(x >> 4, z >> 4, 0)[(z & 15) * 16 + (x & 15)];
  return { kind: 'overworld', heights, biomeAt, biomeName, square, hAt };
}

const NETHER_IDS = ['nether_wastes', 'soul_sand_valley', 'crimson_forest', 'warped_forest', 'basalt_deltas'].map(bId);
const END_IDS = ['end_highlands', 'end_midlands', 'end_barrens', 'small_end_islands'].map(bId);
function mix32(x, y, z) {
  let h = (Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791)) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
  return (h ^ (h >>> 16)) >>> 0;
}
function makeSynthetic(dim) {
  const biomeAt = dim === 1
    ? (qx, qy, qz) => {
        if (((qx + qz) & 3) === 0) return NETHER_IDS[1];
        const h = mix32(qx, qy, qz);
        if (h % 9 === 0) return NETHER_IDS[4];
        return NETHER_IDS[[0, 2, 3][h % 3]];
      }
    : (qx, qy, qz) => {
        const h = mix32(qx, qy, qz);
        if (h % 11 === 0) return END_IDS[2];
        if (h % 5 === 0) return END_IDS[1];
        if (h % 17 === 0) return END_IDS[3];
        return END_IDS[0];
      };
  const biomeName = (qx, qy, qz) => {
    const id = biomeAt(qx, qy, qz);
    return biomes263.biomes.find((b) => b.id === id).name;
  };
  const heights = (cx, cz, mode) => {
    const out = new Int32Array(256);
    for (let lz = 0; lz < 16; lz++) {
      for (let lx = 0; lx < 16; lx++) {
        const x = cx * 16 + lx, z = cz * 16 + lz;
        out[lz * 16 + lx] = dim === 1 ? 40 + ((x * 3 + z * 5) & 31) : 80 + ((x * 3 + z * 7) & 31);
      }
    }
    return out;
  };
  const sqCache = new Map();
  const square = (rx, rz) => {
    const k = rx + ',' + rz;
    let out = sqCache.get(k);
    if (out) return out;
    out = new Int32Array(57 * 57);
    const qx0 = rx * 4 + 2, qz0 = rz * 4 + 2;
    for (let dz = -28; dz <= 28; dz++) {
      for (let dx = -28; dx <= 28; dx++) out[(dz + 28) * 57 + (dx + 28)] = biomeAt(qx0 + dx, 0, qz0 + dz);
    }
    sqCache.set(k, out);
    return out;
  };
  const hAt = (x, z) => heights(x >> 4, z >> 4, 0)[(z & 15) * 16 + (x & 15)];
  return { kind: dim === 1 ? 'nether' : 'end', heights, biomeAt, biomeName, square, hAt };
}

// ---- JS reference placement ------------------------------------------------
function jsStrongholdRings(seed, prov) {
  const r = new JavaRandom(0);
  r.setSeed(BigInt.asIntN(64, BigInt(seed)));
  let angle = r.nextDouble() * Math.PI * 2;
  let inCircle = 0, circle = 0, spread = 3;
  const landed = new Map();
  const list = [];
  for (let i = 0; i < 128; i++) {
    const dist = 4 * 32 + 32 * circle * 6 + (r.nextDouble() - 0.5) * (32 * 2.5);
    const x = Math.floor(Math.cos(angle) * dist + 0.5);
    const z = Math.floor(Math.sin(angle) * dist + 0.5);
    const sr = new JavaRandom(0);
    sr.s0 = r.s0; sr.s1 = r.s1; sr.s2 = r.s2;
    angle += (Math.PI * 2) / spread;
    inCircle++;
    if (inCircle === spread) {
      circle++; inCircle = 0;
      spread += Math.trunc((2 * spread) / (circle + 1));
      const left = 128 - i;
      if (spread > left) spread = left;
      angle += r.nextDouble() * Math.PI * 2;
    }
    const sq = prov.square(x, z);
    const cqx = (x * 16 + 8) >> 2, cqz = (z * 16 + 8) >> 2;
    let found = 0, res = null;
    for (let dz = -28; dz <= 28; dz++) {
      for (let dx = -28; dx <= 28; dx++) {
        const b = sq[(dz + 28) * 57 + (dx + 28)];
        if (TAGS.biased.has(b)) {
          if (res === null || sr.nextInt(found + 1) === 0) res = [cqx + dx, cqz + dz];
          found++;
        }
      }
    }
    const lx = res ? res[0] >> 2 : x, lz = res ? res[1] >> 2 : z;
    const key = lx + ',' + lz;
    if (!landed.has(key)) landed.set(key, []);
    landed.get(key).push(0);
    list.push([lx, lz]);
  }
  return { landed, list };
}

function jsExpected(seed, dim, prov, cx, cz, rings) {
  const out = [];
  if (dim === 0) {
    const rk = rings.landed.get(cx + ',' + cz);
    if (rk) out.push(0);
    if (potentialOf(seed, S_ANCIENT, cx, cz)[0] === cx && potentialOf(seed, S_ANCIENT, cx, cz)[1] === cz) {
      if (TAGS.ancient.has(prov.biomeAt(cx * 4 + 2, -7, cz * 4 + 2))) out.push(1);
    }
    if (potentialOf(seed, S_TRAIL, cx, cz)[0] === cx && potentialOf(seed, S_TRAIL, cx, cz)[1] === cz) {
      const surf = prov.heights(cx, cz, 0)[8 * 16 + 8];
      const startY = surf - 15;
      if (TAGS.trail.has(prov.biomeAt(cx * 4 + 2, Math.floor(startY / 4), cz * 4 + 2))) out.push(3);
    }
    if (potentialOf(seed, S_MANSION, cx, cz)[0] === cx && potentialOf(seed, S_MANSION, cx, cz)[1] === cz) {
      if (TAGS.mansion.has(prov.biomeAt(cx * 4 + 2, 16, cz * 4 + 2))) {
        const sx = cx * 16 + 7, sz = cz * 16 + 7;
        const r = largeFeatureRandom(seed, cx, cz);
        const rot = r.nextInt(4);
        const off = [[5, 5], [-5, 5], [-5, -5], [5, -5]][rot];
        let ymin = Infinity;
        for (const [x, z] of [[sx, sz], [sx + off[0], sz], [sx, sz + off[1]], [sx + off[0], sz + off[1]]]) {
          const h = prov.hAt(x, z);
          if (h < ymin) ymin = h;
        }
        if (ymin >= 60) out.push(2);
      }
    }
  } else if (dim === 1) {
    if (potentialOf(seed, S_COMPLEX, cx, cz)[0] === cx && potentialOf(seed, S_COMPLEX, cx, cz)[1] === cz) {
      const r0 = largeFeatureRandom(seed, cx, cz);
      const pick = r0.nextInt(5);
      const b = prov.biomeAt(cx * 4 + 2, 8, cz * 4 + 2);
      if (pick < 2) {
        if (TAGS.fortress.has(b)) out.push(4);
      } else if (TAGS.bastion.has(b)) out.push(5);
    }
    if (potentialOf(seed, S_FOSSIL, cx, cz)[0] === cx && potentialOf(seed, S_FOSSIL, cx, cz)[1] === cz) {
      const r = largeFeatureRandom(seed, cx, cz);
      const x = cx * 16 + r.nextInt(16);
      const z = cz * 16 + r.nextInt(16);
      const y0 = 32 + r.nextInt(223);
      const floorY = prov.heights(x >> 4, z >> 4, 1)[(z & 15) * 16 + (x & 15)];
      const y = y0 > floorY ? floorY + 1 : y0;
      if (y > 32 && TAGS.fossil.has(prov.biomeAt(x >> 2, y >> 2, z >> 2))) out.push(6);
    }
  } else if (dim === 2) {
    if (potentialOf(seed, S_END, cx, cz)[0] === cx && potentialOf(seed, S_END, cx, cz)[1] === cz) {
      const sx = cx * 16 + 7, sz = cz * 16 + 7;
      if (TAGS.end.has(prov.biomeAt(sx >> 2, 0, sz >> 2))) {
        const r = largeFeatureRandom(seed, cx, cz);
        const rot = r.nextInt(4);
        const off = [[5, 5], [-5, 5], [-5, -5], [5, -5]][rot];
        let ymin = Infinity;
        for (const [x, z] of [[sx, sz], [sx + off[0], sz], [sx, sz + off[1]], [sx + off[0], sz + off[1]]]) {
          const h = prov.hAt(x, z);
          if (h < ymin) ymin = h;
        }
        if (ymin >= 60) out.push(7);
      }
    }
  }
  return out;
}

// ---- Rust driver -----------------------------------------------------------
class Driver {
  constructor(seed, dim, prov) {
    this.seed = seed; this.dim = dim; this.prov = prov;
    this.ctx = 0;
  }
  setup() {
    const s = BigInt(this.seed);
    const rc = raw.structures2_setup(TABLE_OFF, table.length,
      Number(BigInt.asIntN(32, s)), Number(BigInt.asIntN(32, s >> 32n)), this.dim);
    if (rc !== 0) throw new Error('structures2_setup failed rc=' + rc);
    raw.structures2_reset(0);
    this.ctx = 0;
  }
  provide() {
    const kind = raw.structures2_req_kind();
    const cx = raw.structures2_req_cx(), cz = raw.structures2_req_cz(), a = raw.structures2_req_a();
    const sp = raw.structures2_scratch_ptr();
    const len = kind === 4 ? 3249 : kind === 2 ? 256 : 1;
    const buf = new Int32Array(raw.memory.buffer, sp, len);
    if (kind === 1) {
      buf[0] = this.prov.biomeAt(cx * 4 + 2, a, cz * 4 + 2);
    } else if (kind === 2) {
      buf.set(this.prov.heights(cx, cz, a));
    } else if (kind === 3) {
      buf[0] = this.prov.biomeAt(cx, a, cz);
    } else if (kind === 4) {
      buf.set(this.prov.square(cx, cz));
    } else {
      throw new Error('unknown request kind ' + kind);
    }
    raw.structures2_provide();
  }
  run(fn, ...args) {
    for (let n = 0; n < 50000; n++) {
      const rc = fn(...args);
      if (raw.structures2_req_kind() !== 0) { this.provide(); continue; }
      return rc;
    }
    throw new Error('data request loop stuck');
  }
  startCount(cx, cz) { return this.run(raw.structures2_start_count, this.ctx, cx, cz); }
  startFields(cx, cz, si) {
    const rc = this.run(raw.structures2_start_fields, this.ctx, cx, cz, si);
    if (rc !== 0) throw new Error('start_fields rc=' + rc);
    return Array.from(new Int32Array(raw.memory.buffer, raw.structures2_ser_ptr(), 12));
  }
  pieceFields(cx, cz, si, pi) {
    const rc = this.run(raw.structures2_piece_fields, this.ctx, cx, cz, si, pi);
    if (rc !== 1) throw new Error('piece_fields rc=' + rc);
    return Array.from(new Int32Array(raw.memory.buffer, raw.structures2_ser_ptr(), 16));
  }
  countStart(cx, cz, si) { return this.run(raw.structures2_count_start, this.ctx, cx, cz, si); }
  chunk(cx, cz) { return this.run(raw.structures2_chunk, this.ctx, cx, cz); }
  outHash() {
    const ptr = raw.structures2_out_ptr(this.ctx);
    const u16 = new Uint16Array(raw.memory.buffer, ptr, 16 * 16 * 384);
    let h = 0xcbf29ce484222325n;
    for (let i = 0; i < u16.length; i++) {
      const v = u16[i];
      if (!v) continue;
      h = BigInt.asUintN(64, (h ^ BigInt(v)) * 0x100000001b3n);
    }
    return h.toString(16).padStart(16, '0');
  }
  blockCount() { return raw.structures2_block_count(this.ctx); }
}

// ---- reporting -------------------------------------------------------------
let failures = 0, checks = 0, totalMs = 0;
const bad = [];
const samples = []; // { seed, dim, ty, cx, cz, bbox, pieces, blocks, names }
function fail(msg) {
  failures++;
  if (bad.length < 40) bad.push(msg);
}

function chunkListFor(seed, dim, prov, rings) {
  const chunks = new Map(); // "cx,cz" -> { expected, label }
  const add = (cx, cz, label) => {
    const key = cx + ',' + cz;
    const exp = jsExpected(seed, dim, prov, cx, cz, rings);
    if (!chunks.has(key)) chunks.set(key, { cx, cz, expected: exp, labels: [label] });
    return chunks.get(key);
  };
  if (dim === 0) {
    // strongholds: landed chunks (up to 4) and a couple of non-landed chunks
    let n = 0;
    for (const [cx, cz] of rings.list) {
      if (Math.abs(cx) > 500 || Math.abs(cz) > 500) continue;
      add(cx, cz, 'stronghold');
      if (++n >= (QUICK ? 3 : 4)) break;
    }
    add(0, 0, 'probe');
    add(5, 5, 'probe');
    // ancient cities
    n = 0;
    for (let rz = -14; rz <= 14 && n < (QUICK ? 3 : 5); rz++) {
      for (let rx = -14; rx <= 14 && n < (QUICK ? 3 : 5); rx++) {
        const p = potentialOf(seed, S_ANCIENT, rx * S_ANCIENT.spacing, rz * S_ANCIENT.spacing);
        const cx = p[0], cz = p[1];
        if (Math.floor(cx / S_ANCIENT.spacing) !== rx || Math.floor(cz / S_ANCIENT.spacing) !== rz) continue;
        if (chunks.has(cx + ',' + cz)) continue;
        if (!TAGS.ancient.has(prov.biomeAt(cx * 4 + 2, -7, cz * 4 + 2))) continue;
        add(cx, cz, 'ancient_city');
        n++;
      }
    }
    // trail ruins: prefilter with surface-ish biome at quart y 12, then check heights
    n = 0;
    for (let rz = -12; rz <= 12 && n < (QUICK ? 2 : 4); rz++) {
      for (let rx = -12; rx <= 12 && n < (QUICK ? 2 : 4); rx++) {
        const p = potentialOf(seed, S_TRAIL, rx * S_TRAIL.spacing, rz * S_TRAIL.spacing);
        const cx = p[0], cz = p[1];
        if (chunks.has(cx + ',' + cz)) continue;
        if (Math.floor(cx / S_TRAIL.spacing) !== rx || Math.floor(cz / S_TRAIL.spacing) !== rz) continue;
        const b = prov.biomeAt(cx * 4 + 2, 12, cz * 4 + 2);
        if (!TAGS.trail.has(b)) continue;
        const exp = jsExpected(seed, 0, prov, cx, cz, rings);
        if (exp.length) { add(cx, cz, 'trail_ruins'); n++; }
      }
    }
    // woodland mansions: prefilter with biome at quart y 16, then heights
    n = 0;
    for (let rz = -16; rz <= 16 && n < (QUICK ? 2 : 4); rz++) {
      for (let rx = -16; rx <= 16 && n < (QUICK ? 2 : 4); rx++) {
        const p = potentialOf(seed, S_MANSION, rx * S_MANSION.spacing, rz * S_MANSION.spacing);
        const cx = p[0], cz = p[1];
        if (chunks.has(cx + ',' + cz)) continue;
        if (Math.floor(cx / S_MANSION.spacing) !== rx || Math.floor(cz / S_MANSION.spacing) !== rz) continue;
        const b = prov.biomeAt(cx * 4 + 2, 16, cz * 4 + 2);
        if (!TAGS.mansion.has(b)) continue;
        const exp = jsExpected(seed, 0, prov, cx, cz, rings);
        if (exp.length) { add(cx, cz, 'mansion'); n++; }
      }
    }
  } else if (dim === 1) {
    let n = 0;
    for (let rz = -4; rz <= 4 && n < (QUICK ? 6 : 9); rz++) {
      for (let rx = -4; rx <= 4 && n < (QUICK ? 6 : 9); rx++) {
        const p = potentialOf(seed, S_COMPLEX, rx * S_COMPLEX.spacing, rz * S_COMPLEX.spacing);
        const cx = p[0], cz = p[1];
        if (Math.floor(cx / S_COMPLEX.spacing) !== rx || Math.floor(cz / S_COMPLEX.spacing) !== rz) continue;
        if (!chunks.has(cx + ',' + cz)) { add(cx, cz, 'nether_complexes'); n++; }
      }
    }
    n = 0;
    for (let rz = -8; rz <= 8 && n < (QUICK ? 5 : 8); rz++) {
      for (let rx = -8; rx <= 8 && n < (QUICK ? 5 : 8); rx++) {
        const pz = rz * S_FOSSIL.spacing, px = rx * S_FOSSIL.spacing;
        const p = potentialOf(seed, S_FOSSIL, px, pz);
        const cx = p[0], cz = p[1];
        if (Math.floor(cx / S_FOSSIL.spacing) !== rx || Math.floor(cz / S_FOSSIL.spacing) !== rz) continue;
        const exp = jsExpected(seed, 1, prov, cx, cz, rings);
        if (exp.length && !chunks.has(cx + ',' + cz)) { add(cx, cz, 'nether_fossil'); n++; }
      }
    }
  } else {
    let n = 0;
    for (let rz = -5; rz <= 5 && n < (QUICK ? 5 : 8); rz++) {
      for (let rx = -5; rx <= 5 && n < (QUICK ? 5 : 8); rx++) {
        const p = potentialOf(seed, S_END, rx * S_END.spacing, rz * S_END.spacing);
        const cx = p[0], cz = p[1];
        if (Math.floor(cx / S_END.spacing) !== rx || Math.floor(cz / S_END.spacing) !== rz) continue;
        if (!chunks.has(cx + ',' + cz)) { add(cx, cz, 'end_city'); n++; }
      }
    }
  }
  return [...chunks.values()];
}

const SEEDS = QUICK ? [42] : [42, 0, 263];
const tAll = performance.now();
const summary = [];

for (const seed of SEEDS) {
  for (const dim of [0, 1, 2]) {
    const prov = dim === 0 ? makeOverworld(seed) : makeSynthetic(dim);
    const t0 = performance.now();
    const rings = dim === 0 ? jsStrongholdRings(seed, prov) : { landed: new Map(), list: [] };
    const tRings = performance.now() - t0;
    const drv = new Driver(seed, dim, prov);
    const tSetup = performance.now();
    drv.setup();
    const tStart = performance.now();
    const chunks = chunkListFor(seed, dim, prov, rings);
    const chunkMs = performance.now() - tStart;
    let startsChecked = 0, blockSamples = 0;
    // determinism samples: one chunk per type
    const det = new Map();
    for (const ch of chunks) {
      const { cx, cz, expected } = ch;
      const tq = performance.now();
      const cnt = drv.startCount(cx, cz);
      checks++;
      if (cnt < 0) {
        fail(`seed ${seed} dim ${dim} chunk ${cx},${cz}: start_count rc=${cnt}`);
        continue;
      }
      if (cnt !== expected.length) {
        fail(`seed ${seed} dim ${dim} chunk ${cx},${cz} (${ch.labels.join(',')}): rust starts=${cnt} js=${expected.length} [${expected.map(tyName)}]`);
        continue;
      }
      startsChecked += cnt;
      for (let si = 0; si < cnt; si++) {
        const f = drv.startFields(cx, cz, si);
        if (f[0] !== expected[si]) {
          fail(`seed ${seed} dim ${dim} chunk ${cx},${cz} start ${si}: type rust=${tyName(f[0])} js=${tyName(expected[si])}`);
          continue;
        }
        if (f[1] !== cx || f[2] !== cz || f[3] > f[6] || f[4] > f[7] || f[5] > f[8]) {
          fail(`seed ${seed} dim ${dim} chunk ${cx},${cz} start ${si}: bad fields ${JSON.stringify(f)}`);
        }
        if (chunkMs > 15000 && !det.has(f[0])) det.set(f[0], { cx, cz, si });
      }
      if (chunkMs <= 15000) {
        for (let si = 0; si < cnt; si++) {
          const f = drv.startFields(cx, cz, si);
          const ty = f[0];
          if (!det.has(ty)) det.set(ty, { cx, cz, si });
          if (blockSamples < 40) {
            const blocks = drv.countStart(cx, cz, si);
            checks++;
            if (blocks <= 0) fail(`seed ${seed} dim ${dim} chunk ${cx},${cz} start ${si} ${tyName(ty)}: zero blocks`);
            const names = [];
            for (let pi = 0; pi < f[10]; pi++) {
              const pf = drv.pieceFields(cx, cz, si, pi);
              names.push(strOf(pf[1]));
            }
            const uniq = [...new Set(names)];
            samples.push({
              seed, dim, ty: tyName(ty), cx, cz,
              bbox: [f[3], f[4], f[5], f[6], f[7], f[8]],
              pieces: f[10], blocks, names: uniq.slice(0, 8),
            });
            blockSamples++;
          }
        }
      }
    }
    // determinism: render each sampled chunk twice in fresh contexts
    const detResults = [];
    for (const [ty, d] of det) {
      drv.chunk(d.cx, d.cz);
      const h1 = drv.outHash(), b1 = drv.blockCount();
      drv.setup();
      drv.chunk(d.cx, d.cz);
      const h2 = drv.outHash(), b2 = drv.blockCount();
      checks++;
      if (h1 !== h2 || b1 !== b2 || b1 <= 0) {
        fail(`seed ${seed} dim ${dim} ${tyName(ty)} chunk ${d.cx},${d.cz}: determinism hash ${h1}/${h2} blocks ${b1}/${b2}`);
      }
      detResults.push({ ty: tyName(ty), chunk: [d.cx, d.cz], hash: h1, blocks: b1 });
    }
    const ms = performance.now() - t0;
    totalMs += ms;
    const row = {
      seed, dim, kind: prov.kind, chunks: chunks.length, startsChecked,
      jsRingsMs: Math.round(tRings), setupMs: Math.round(tStart - tSetup),
      chunkMs: Math.round(chunkMs), totalMs: Math.round(ms), determinism: detResults,
    };
    summary.push(row);
    if (!JSON_OUT) {
      console.log(`[seed ${seed} dim ${dim} ${prov.kind}] chunks=${row.chunks} starts=${startsChecked} ` +
        `rings(js)=${row.jsRingsMs}ms setup=${row.setupMs}ms placement=${row.chunkMs}ms total=${row.totalMs}ms`);
      for (const d of detResults) {
        console.log(`  deterministic ${d.ty} @ ${d.chunk[0]},${d.chunk[1]}: blocks=${d.blocks} hash=${d.hash}`);
      }
    }
  }
}

if (!JSON_OUT) {
  // per-structure sample report: starts, bboxes, block counts
  const byType = new Map();
  for (const s of samples) {
    const key = s.ty;
    if (!byType.has(key)) byType.set(key, []);
    byType.get(key).push(s);
  }
  console.log('\nPer-structure samples (starts, bounding boxes, block counts):');
  for (const ty of ['stronghold', 'ancient_city', 'mansion', 'trail_ruins', 'fortress', 'bastion_remnant', 'nether_fossil', 'end_city']) {
    const arr = byType.get(ty) || [];
    if (!arr.length) { console.log(`  ${ty}: (no sample in the tested chunks)`); continue; }
    const seen = new Set();
    for (const s of arr) {
      const k = s.seed;
      if (seen.has(k) && seen.size >= 4) continue;
      seen.add(k);
      console.log(`  ${ty} seed=${s.seed} chunk=${s.cx},${s.cz} bbox=[${s.bbox.join(', ')}] pieces=${s.pieces} blocks=${s.blocks} names=${s.names.join('+')}`);
    }
  }
  console.log(`\nplacement checks: ${checks} start lists/determinism checks, ${failures} failures (${Math.round(totalMs)} ms total)`);
  if (failures) {
    console.log('FAILURES:');
    for (const b of bad) console.log('  ' + b);
  }
} else {
  console.log(JSON.stringify({ summary, samples, checks, failures, bad }, null, 2));
}
process.exit(failures ? 1 : 0);
