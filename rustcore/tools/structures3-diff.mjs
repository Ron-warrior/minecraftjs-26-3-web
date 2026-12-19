// structures3-diff.mjs — fixture-driven placement + parity harness for the
// 26.3 structure sets, with focus on the two sets added in structures3:
// trial_chambers and abandoned_camp.
//
//   node rustcore/tools/structures3-diff.mjs [--quick] [--json] [--seed=62]
//
// What it checks:
//   A. Fixture inventory / generator coverage: reads all 21 vanilla 26.3
//      structure_set JSONs and all 52 structure JSONs from
//      tests/fixtures/263-data, plus biome tags from app/data/gen263.json.
//      Every fixture set and structure type must be covered by the live
//      generator (structures263.js SETS + structures2 types). Set placement
//      parameters and entry lists are compared against the fixture JSON.
//   B. structures26 sets (the 12 old sets + trial_chambers + abandoned_camp):
//      for real seeds (62, 42, 0, 263; --quick uses 62 and 42) the tool
//      computes expected potential chunks from the fixture placement rules
//      (random_spread salt/spacing/separation/spread_type/frequency and the
//      outpost exclusion zone), checks biome tags at the fixture height
//      (trial uniform -40..-20, camp WORLD_SURFACE_WG, old sets y=64), then
//      probes the live Rust generator (createGenerator263Adapter,
//      structuresPath 'auto') with generateStructures() and compares the
//      Rust starts against the fixture expectation. It also compares every
//      Rust start record against the JS fallback (structuresPath 'js').
//      For the new jigsaw sets it checks the fixture jigsaw rules against the
//      Rust start records: start_pool root piece, max_distance_from_center,
//      size/piece count, start_height, biome tag, terrain adaptation
//      (encapsulate ring solid for trial; beard_thin ground under camp).
//   C. structures2 sets (strongholds, ancient_cities, woodland_mansions,
//      trail_ruins, nether_complexes, nether_fossils, end_cities): validates
//      the Rust structures2 bridge against the fixture placement rules on
//      the same seeds. Overworld ancient cities / trail ruins / mansions use
//      the real gen263 biome + height providers; strongholds use the real
//      seed ring geometry with a constant stronghold-biased biome square
//      (the real 57x57 sampling costs ~30 s per seed and is already covered
//      by structures2-diff); nether/end use the deterministic synthetic
//      providers from structures2-diff because gen263 has no nether/end
//      dimension source.
//   D. Rust vs JS fallback parity for trial_chambers and abandoned_camp on
//      real starts: starts and the block volume inside the new structure
//      bounding boxes must match byte-for-byte, and the special blocks
//      (trial_spawner, vault, chest, dispenser; camp chest) must be present
//      with the expected 26.3 block states.
//
// No Mojang template NBT is vendored in the repo, so the fixture expectation
// is placement/pool/processor/state level, not template block geometry.
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(new URL('../../', import.meta.url).pathname) + path.sep;
const QUICK = process.argv.includes('--quick');
const JSON_OUT = process.argv.includes('--json');
const seedArg = process.argv.find((a) => a.startsWith('--seed='));
const SEEDS = seedArg
  ? [seedArg.slice('--seed='.length)]
  : (QUICK ? ['62', '42'] : ['62', '42', '0', '263']);

globalThis.__MCRS_WASM_BYTES__ = new Uint8Array(fs.readFileSync(ROOT + 'app/mcrs/pkg/mcjs_core.wasm'));

const { loadMcrs } = await import(ROOT + 'app/mcrs/loader.js');
const { createGenerator263Adapter } = await import(ROOT + 'app/js/local/gen263.js');
const { createWasmStructures2_263 } = await import(ROOT + 'app/js/local/vanilla26/structures2-wasm263.js');
const { JavaRandom } = await import(ROOT + 'app/js/util/jrandom.js');
const shared = await import(ROOT + 'app/js/modules/shared.js');
const { initBlocks263, isAir263, blockForState, valueOfState263 } = shared;
const { SETS, structureTag } = await import(ROOT + 'app/js/local/vanilla26/structures263.js');

const load = (p) => JSON.parse(fs.readFileSync(ROOT + p, 'utf8'));
const data = load('app/data/gen263.json');
const blocks263 = load('app/data/mc263-blocks.json');
const biomes263 = load('app/data/mc263-biomes.json');
const blocks18 = load('app/data/blocks.json');
const biomes18 = load('app/data/biomes.json');
initBlocks263(blocks263);

const api = await loadMcrs();
if (!api || api.impl !== 'wasm' || !api.structures26 || !api.structures2) {
  console.error('structures3-diff: wasm core missing structures26/structures2 exports');
  process.exit(1);
}

const FIX_DIR = 'tests/fixtures/263-data/data/minecraft/worldgen';
const fixtureSets = new Map();
for (const f of fs.readdirSync(ROOT + FIX_DIR + '/structure_set').sort()) {
  if (!f.endsWith('.json')) continue;
  fixtureSets.set(f.replace(/\.json$/, ''), load(FIX_DIR + '/structure_set/' + f));
}
const fixtureStructures = new Map();
for (const f of fs.readdirSync(ROOT + FIX_DIR + '/structure').sort()) {
  if (!f.endsWith('.json')) continue;
  fixtureStructures.set('minecraft:' + f.replace(/\.json$/, ''), load(FIX_DIR + '/structure/' + f));
}

const biomeTags = new Map();
for (const [k, v] of Object.entries(data.biomeTags || {})) {
  biomeTags.set(k, new Set((v || []).map((n) => String(n).replace(/^minecraft:/, ''))));
}
const biomeIdByName = new Map();
for (const b of biomes263.biomes) biomeIdByName.set(String(b.name).replace(/^minecraft:/, ''), b.id | 0);
const biomeNameById = new Map();
for (const b of biomes263.biomes) biomeNameById.set(b.id | 0, String(b.name).replace(/^minecraft:/, ''));

function normBiome(name) { return String(name || '').replace(/^minecraft:/, ''); }
function tagName(tag) { return String(tag || '').replace(/^#/, ''); }
function tagHas(tag, biomeName) {
  const set = biomeTags.get(tagName(tag));
  return !!set && set.has(normBiome(biomeName));
}
function tagHasId(tag, id) {
  const set = biomeTags.get(tagName(tag));
  if (!set) return false;
  const n = biomeNameById.get(id | 0);
  return n !== undefined && set.has(n);
}
function tagIds(tag) {
  const out = new Set();
  const set = biomeTags.get(tagName(tag));
  if (!set) return out;
  for (const n of set) {
    const id = biomeIdByName.get(n);
    if (id !== undefined) out.add(id);
  }
  return out;
}
function biomeAtName(raw, qx, qy, qz) {
  return normBiome(raw.biomeAtQuart(qx, qy, qz));
}

// ---- random / placement helpers -------------------------------------------
function floorDiv(a, b) { return Math.floor(a / b); }

function largeFeatureRandom(seed, cx, cz) {
  const r = new JavaRandom(0);
  const s = BigInt.asIntN(64, BigInt(seed));
  r.setSeed(s);
  const a = BigInt.asIntN(64, r.nextLong());
  const b = BigInt.asIntN(64, r.nextLong());
  r.setSeed(BigInt.asIntN(64, BigInt(cx) * a ^ BigInt(cz) * b ^ s));
  return r;
}

// Vanilla RandomSpreadStructurePlacement potential chunk. Triangular spread
// uses integer division (Mth.floor / Java int division) of the two draws.
function potentialChunk(set, seed, cx, cz) {
  const spacing = set.spacing | 0;
  const separation = set.separation | 0;
  const salt = set.salt | 0;
  const rx = floorDiv(cx, spacing);
  const rz = floorDiv(cz, spacing);
  const r = new JavaRandom(0);
  r.setSeed(BigInt(rx) * 341873128712n + BigInt(rz) * 132897987541n + BigInt(seed) + BigInt(salt));
  const range = spacing - separation;
  const tri = set.spread_type === 'triangular';
  const ox = tri ? (r.nextInt(range) + r.nextInt(range)) >> 1 : r.nextInt(range);
  const oz = tri ? (r.nextInt(range) + r.nextInt(range)) >> 1 : r.nextInt(range);
  return [rx * spacing + ox, rz * spacing + oz];
}

function frequencyPass(set, seed, cx, cz) {
  const freq = set.frequency === undefined ? 1 : +set.frequency;
  if (freq >= 1) return true;
  const red = set.frequency_reduction_method || 'default';
  const r = new JavaRandom(0);
  if (red === 'legacy_type_1') {
    const i = cx >> 4, j = cz >> 4;
    r.setSeed(BigInt(i) ^ (BigInt(j) << 4n) ^ BigInt(seed));
    r.nextInt();
    return r.nextInt(Math.trunc(1 / freq)) === 0;
  }
  if (red === 'legacy_type_2') {
    r.setSeed(BigInt(cx) * 341873128712n + BigInt(cz) * 132897987541n + BigInt(seed) + 10387320n);
    return r.nextFloat() < freq;
  }
  if (red === 'legacy_type_3') {
    r.setSeed(BigInt(seed));
    const a = r.nextLong(), b = r.nextLong();
    r.setSeed(BigInt(cx) * a ^ BigInt(cz) * b ^ BigInt(seed));
    return r.nextDouble() < freq;
  }
  r.setSeed(BigInt(set.salt | 0) * 341873128712n + BigInt(cx) * 132897987541n + BigInt(seed) + BigInt(cz));
  return r.nextFloat() < freq;
}

function exclusionExcluded(set, seed, cx, cz) {
  const ez = set.exclusion_zone;
  if (!ez) return false;
  const cc = ez.chunk_count | 0;
  const otherName = String(ez.other_set || '').replace(/^minecraft:/, '');
  const other = fixtureSets.get(otherName);
  if (!other) return false;
  const op = other.placement || {};
  for (let dx = -cc; dx <= cc; dx++) {
    for (let dz = -cc; dz <= cc; dz++) {
      if (Math.max(Math.abs(dx), Math.abs(dz)) > cc) continue;
      const px = cx + dx, pz = cz + dz;
      const pc = potentialChunk(op, seed, px, pz);
      if (pc[0] === px && pc[1] === pz && frequencyPass(op, seed, px, pz)) return true;
    }
  }
  return false;
}

// ---- terrain helpers ------------------------------------------------------
function makeTerrainCache(raw) {
  const cache = new Map();
  return function getTerrain(cx, cz) {
    const k = cx + ',' + cz;
    let c = cache.get(k);
    if (!c) {
      c = raw.generateChunk(cx, cz);
      cache.set(k, c);
      if (cache.size > 96) cache.delete(cache.keys().next().value);
    }
    return c;
  };
}

function topNonAirY(getTerrain, x, z) {
  const cx = x >> 4, cz = z >> 4;
  const ch = getTerrain(cx, cz);
  const lx = x & 15, lz = z & 15;
  const minY = ch.minY | 0;
  const height = ch.height | 0;
  for (let yi = height - 1; yi >= 0; yi--) {
    const s = ch.blocks[(yi << 8) | (lz << 4) | lx];
    if (s && !isAir263(s)) return minY + yi;
  }
  return minY;
}
function surfaceHeight(getTerrain, x, z) {
  return topNonAirY(getTerrain, x, z) + 1;
}

// ---- coverage / fixture config checks -------------------------------------
const failures = [];
const warnings = [];
let checks = 0;
function fail(msg) { failures.push(msg); }
function ok(cond, msg) { checks++; if (!cond) fail(msg); return !!cond; }

const S2_TYPE_IDS = ['stronghold', 'ancient_city', 'mansion', 'trail_ruins',
  'fortress', 'bastion_remnant', 'nether_fossil', 'end_city'].map((t) => 'minecraft:' + t);
const S2_SET_NAMES = new Set(['strongholds', 'ancient_cities', 'woodland_mansions',
  'trail_ruins', 'nether_complexes', 'nether_fossils', 'end_cities']);
const genSets = new Map(SETS.map((s) => [s.name, s]));
const genSetNames = new Set([...genSets.keys(), ...S2_SET_NAMES]);
const genStructureIds = new Set([
  ...SETS.flatMap((s) => s.entries.map((e) => e.structure)),
  ...S2_TYPE_IDS,
]);

const coverage = {
  fixtureSets: fixtureSets.size,
  fixtureStructures: fixtureStructures.size,
  generatorSets: genSetNames.size,
  generatorStructures: genStructureIds.size,
  missingSets: [],
  missingTypes: [],
  setConfigDiffs: [],
};
for (const name of fixtureSets.keys()) {
  if (!genSetNames.has(name)) coverage.missingSets.push(name);
}
for (const id of fixtureStructures.keys()) {
  if (!genStructureIds.has(id)) coverage.missingTypes.push(id);
}
ok(fixtureSets.size === 21, `fixture structure_set count is ${fixtureSets.size}, expected 21`);
ok(fixtureStructures.size === 52, `fixture structure count is ${fixtureStructures.size}, expected 52`);
ok(coverage.missingSets.length === 0, `generator missing fixture sets: ${coverage.missingSets.join(', ')}`);
ok(coverage.missingTypes.length === 0, `generator missing fixture structure types: ${coverage.missingTypes.join(', ')}`);

// Compare structures263 SETS config with fixture placement + entries.
for (const [name, fx] of fixtureSets) {
  const gs = genSets.get(name);
  if (!gs) continue;
  const pl = fx.placement || {};
  const diffs = [];
  if ((pl.type || '') !== 'minecraft:random_spread') diffs.push(`placement type ${pl.type}`);
  if ((pl.spacing | 0) !== (gs.spacing | 0)) diffs.push(`spacing fixture=${pl.spacing} gen=${gs.spacing}`);
  if ((pl.separation | 0) !== (gs.separation | 0)) diffs.push(`separation fixture=${pl.separation} gen=${gs.separation}`);
  if ((pl.salt | 0) !== (gs.salt | 0)) diffs.push(`salt fixture=${pl.salt} gen=${gs.salt}`);
  const fxSpread = pl.spread_type === 'triangular' ? 'triangular' : 'linear';
  if (fxSpread !== (gs.spread || 'linear')) diffs.push(`spread fixture=${fxSpread} gen=${gs.spread}`);
  const fxFreq = pl.frequency === undefined ? 1 : +pl.frequency;
  if (Math.abs(fxFreq - (+gs.frequency)) > 1e-12) diffs.push(`frequency fixture=${fxFreq} gen=${gs.frequency}`);
  const fxRed = pl.frequency_reduction_method || 'default';
  if (fxRed !== (gs.reduction || 'default')) diffs.push(`reduction fixture=${fxRed} gen=${gs.reduction}`);
  if (pl.exclusion_zone) {
    const ez = gs.exclusionZone;
    if (!ez) diffs.push('missing exclusion zone');
    else {
      if ((pl.exclusion_zone.chunk_count | 0) !== (ez.chunkCount | 0)) diffs.push('exclusion chunk_count');
      if (String(pl.exclusion_zone.other_set).replace(/^minecraft:/, '') !== ez.otherSet) diffs.push('exclusion other_set');
    }
  }
  const fxEntries = (fx.structures || []).map((e) => [e.structure, e.weight | 0]);
  const gEntries = (gs.entries || []).map((e) => [e.structure, e.weight | 0]);
  if (JSON.stringify(fxEntries) !== JSON.stringify(gEntries)) {
    diffs.push(`entries fixture=${JSON.stringify(fxEntries)} gen=${JSON.stringify(gEntries)}`);
  }
  if (diffs.length) {
    coverage.setConfigDiffs.push({ set: name, diffs });
    fail(`set ${name} config differs from fixture: ${diffs.join('; ')}`);
  } else checks++;
}

// structures2 fixture placement constants must match the fixture JSON.
const S2_EXPECT = {
  strongholds: { type: 'minecraft:concentric_rings', count: 128, distance: 32, spread: 3, salt: 0 },
  ancient_cities: { type: 'minecraft:random_spread', spacing: 24, separation: 8, salt: 20083232 },
  woodland_mansions: { type: 'minecraft:random_spread', spacing: 80, separation: 20, salt: 10387319, spread_type: 'triangular' },
  trail_ruins: { type: 'minecraft:random_spread', spacing: 34, separation: 8, salt: 83469867 },
  nether_complexes: { type: 'minecraft:random_spread', spacing: 27, separation: 4, salt: 30084232 },
  nether_fossils: { type: 'minecraft:random_spread', spacing: 2, separation: 1, salt: 14357921 },
  end_cities: { type: 'minecraft:random_spread', spacing: 20, separation: 11, salt: 10387313, spread_type: 'triangular' },
};
for (const [name, exp] of Object.entries(S2_EXPECT)) {
  const fx = fixtureSets.get(name);
  if (!fx) continue;
  const pl = fx.placement || {};
  const diffs = [];
  for (const [k, v] of Object.entries(exp)) {
    if (pl[k] !== v) diffs.push(`${k} fixture=${pl[k]} expected=${v}`);
  }
  if (diffs.length) fail(`structures2 set ${name} fixture placement unexpected: ${diffs.join('; ')}`);
  else checks++;
}

// ---- structures26 fixture expectation -------------------------------------
const S26_SET_NAMES = SETS.map((s) => s.name);
const NEW_SETS = ['trial_chambers', 'abandoned_camp'];

function expectedForSetAtChunk(setName, seed, raw, getTerrain, cx, cz) {
  const fx = fixtureSets.get(setName);
  const gs = genSets.get(setName);
  if (!fx || !gs) return { potential: false, freq: false, excluded: false, expectedIds: [], note: 'missing set' };
  const pl = fx.placement || {};
  const pc = potentialChunk(pl, seed, cx, cz);
  const potential = pc[0] === cx && pc[1] === cz;
  if (!potential) return { potential: false, freq: false, excluded: false, expectedIds: [] };
  const freq = frequencyPass(pl, seed, cx, cz);
  if (!freq) return { potential: true, freq: false, excluded: false, expectedIds: [] };
  const excluded = exclusionExcluded(pl, seed, cx, cz);
  if (excluded) return { potential: true, freq: true, excluded: true, expectedIds: [] };
  const entries = fx.structures || [];
  const entryIds = entries.map((e) => e.structure);
  const centerX = cx * 16 + 8, centerZ = cz * 16 + 8;
  if (setName === 'trial_chambers') {
    const r = largeFeatureRandom(seed, cx, cz);
    const startY = -40 + r.nextInt(21);
    const biome = biomeAtName(raw, centerX >> 2, startY >> 2, centerZ >> 2);
    const tag = fixtureStructures.get('minecraft:trial_chambers')?.biomes;
    const match = tagHas(tag, biome);
    return {
      potential: true, freq: true, excluded: false,
      expectedIds: match ? ['minecraft:trial_chambers'] : [],
      startY, biome, tag, entryIds,
    };
  }
  if (setName === 'abandoned_camp') {
    const startY = surfaceHeight(getTerrain, centerX, centerZ);
    const biome = biomeAtName(raw, centerX >> 2, startY >> 2, centerZ >> 2);
    let expectedId = null;
    for (const e of entries) {
      const def = fixtureStructures.get(e.structure);
      if (def && tagHas(def.biomes, biome)) { expectedId = e.structure; break; }
    }
    return {
      potential: true, freq: true, excluded: false,
      expectedIds: expectedId ? [expectedId] : [],
      startY, biome, entryIds,
    };
  }
  if (setName === 'mineshafts') {
    // Mineshaft biome validation uses an internal y; the fixture expectation
    // is the potential + frequency pass, exact id is checked against JS.
    return { potential: true, freq: true, excluded: false, expectedIds: entryIds.slice(), entryIds, mineshaft: true };
  }
  // Old simple sets: generator checks the biome tag at chunk centre quart y=16.
  const biome = biomeAtName(raw, centerX >> 2, 16, centerZ >> 2);
  const matching = [];
  for (const e of entries) {
    const def = fixtureStructures.get(e.structure);
    if (def && tagHas(def.biomes, biome)) matching.push(e.structure);
  }
  return {
    potential: true, freq: true, excluded: false,
    expectedIds: matching, biome, entryIds,
  };
}

function findPotentialChunks(setName, seed, raw, getTerrain, opts) {
  const fx = fixtureSets.get(setName);
  const pl = fx.placement || {};
  const spacing = pl.spacing | 0;
  const want = opts.want || 1;
  const maxRegions = opts.maxRegions || 40;
  const out = [];
  const fallback = [];
  if (setName === 'mineshafts') {
    // spacing 1: every chunk is a potential chunk; frequency 0.004.
    const R = opts.maxRadius || 220;
    for (let r = 0; r <= R && out.length < want; r++) {
      for (let x = -r; x <= r && out.length < want; x++) {
        for (let z = -r; z <= r && out.length < want; z++) {
          if (Math.max(Math.abs(x), Math.abs(z)) !== r) continue;
          if (!frequencyPass(pl, seed, x, z)) continue;
          out.push([x, z]);
        }
      }
    }
    return out;
  }
  const campTagUnion = new Set();
  if (setName === 'abandoned_camp') {
    for (const e of fx.structures || []) {
      const def = fixtureStructures.get(e.structure);
      if (!def) continue;
      for (const n of biomeTags.get(tagName(def.biomes)) || []) campTagUnion.add(n);
    }
  }
  let terrainTries = 0;
  for (let r = 0; r <= maxRegions && out.length < want; r++) {
    for (let rx = -r; rx <= r && out.length < want; rx++) {
      for (let rz = -r; rz <= r && out.length < want; rz++) {
        if (Math.max(Math.abs(rx), Math.abs(rz)) !== r) continue;
        const cx = rx * spacing, cz = rz * spacing;
        const pc = potentialChunk(pl, seed, cx, cz);
        const x = pc[0], z = pc[1];
        if (floorDiv(x, spacing) !== rx || floorDiv(z, spacing) !== rz) continue;
        if (!frequencyPass(pl, seed, x, z)) continue;
        if (exclusionExcluded(pl, seed, x, z)) continue;
        if (fallback.length < 2) fallback.push([x, z]);
        const centerX = x * 16 + 8, centerZ = z * 16 + 8;
        if (setName === 'trial_chambers') {
          const rr = largeFeatureRandom(seed, x, z);
          const startY = -40 + rr.nextInt(21);
          const biome = biomeAtName(raw, centerX >> 2, startY >> 2, centerZ >> 2);
          const tag = fixtureStructures.get('minecraft:trial_chambers')?.biomes;
          if (tagHas(tag, biome)) out.push([x, z]);
        } else if (setName === 'abandoned_camp') {
          if (terrainTries >= (opts.maxTerrainTries || 10)) continue;
          const b16 = biomeAtName(raw, centerX >> 2, 16, centerZ >> 2);
          if (!campTagUnion.has(b16)) continue;
          terrainTries++;
          const startY = surfaceHeight(getTerrain, centerX, centerZ);
          const biome = biomeAtName(raw, centerX >> 2, startY >> 2, centerZ >> 2);
          let match = false;
          for (const e of fx.structures || []) {
            const def = fixtureStructures.get(e.structure);
            if (def && tagHas(def.biomes, biome)) { match = true; break; }
          }
          if (match) out.push([x, z]);
        } else {
          const biome = biomeAtName(raw, centerX >> 2, 16, centerZ >> 2);
          let match = false;
          for (const e of fx.structures || []) {
            const def = fixtureStructures.get(e.structure);
            if (def && tagHas(def.biomes, biome)) { match = true; break; }
          }
          if (match) out.push([x, z]);
        }
      }
    }
  }
  if (out.length === 0 && fallback.length) out.push(fallback[0]);
  return out;
}

function checkJigsawStart(setName, start, exp, cx, cz, chunkBlocks) {
  const def = fixtureStructures.get(start.id) || fixtureStructures.get('minecraft:' + setName);
  const children = start.Children || start.pieces || [];
  const centerX = cx * 16 + 8, centerZ = cz * 16 + 8;
  const maxDepth = children.reduce((m, p) => Math.max(m, p.GD | 0), 0);
  const sizeLimit = def && def.size ? (def.size | 0) : 20;
  if (setName === 'trial_chambers') {
    ok(children.length >= 1 && children.length <= 512 && maxDepth <= sizeLimit,
      `trial_chambers ${cx},${cz}: template piece count ${children.length} / max depth ${maxDepth} outside fixture size ${sizeLimit}`);
    const root = children[0];
    ok(root && String(root.id).startsWith('trial_chambers/'),
      `trial_chambers ${cx},${cz}: root piece id ${root && root.id} is not a trial_chambers piece`);
    ok(root && String(root.id).includes('end'),
      `trial_chambers ${cx},${cz}: root piece ${root && root.id} does not match start_pool ${def && def.start_pool}`);
    const rootY = root && root.BB ? root.BB[1] : NaN;
    ok(rootY === exp.startY && rootY >= -40 && rootY <= -20,
      `trial_chambers ${cx},${cz}: start y ${rootY} != fixture uniform -40..-20 (${exp.startY})`);
    let maxDist = 0;
    for (const p of children) {
      const b = p.BB;
      if (!b) continue;
      for (const x of [b[0], b[3]]) for (const z of [b[2], b[5]]) {
        const d = Math.max(Math.abs(x - centerX), Math.abs(z - centerZ));
        if (d > maxDist) maxDist = d;
      }
    }
    ok(maxDist <= 116, `trial_chambers ${cx},${cz}: piece corner distance ${maxDist} > max_distance_from_center 116`);
    ok(def && def.terrain_adaptation === 'encapsulate', 'trial_chambers fixture terrain_adaptation is not encapsulate');
    // encapsulate: the 1-block ring outside each piece must not stay air/water
    // inside the probed chunk.
    let ringBad = 0, ringChecked = 0;
    if (chunkBlocks) {
      const minY = -64, height = 384;
      for (let pi = 0; pi < children.length; pi++) {
        const p = children[pi];
        const b = p.BB;
        if (!b) continue;
        for (let wy = b[1] - 1; wy <= b[4] + 1; wy++) {
          if (wy < minY || wy >= minY + height) continue;
          for (let wz = b[2] - 1; wz <= b[5] + 1; wz++) {
            for (let wx = b[0] - 1; wx <= b[3] + 1; wx++) {
              if (wx >= b[0] && wx <= b[3] && wz >= b[2] && wz <= b[5] && wy >= b[1] && wy <= b[4]) continue;
              if ((wx >> 4) !== cx || (wz >> 4) !== cz) continue;
              let inOther = false;
              for (let oi = 0; oi < children.length; oi++) {
                if (oi === pi) continue;
                const ob = children[oi].BB;
                if (ob && wx >= ob[0] && wx <= ob[3] && wz >= ob[2] && wz <= ob[5] && wy >= ob[1] && wy <= ob[4]) { inOther = true; break; }
              }
              if (inOther) continue;
              ringChecked++;
              const s = chunkBlocks[((wy - minY) << 8) | ((wz & 15) << 4) | (wx & 15)];
              const nm = blockForState(s)?.name || '';
              if (!s || nm === 'air' || nm === 'cave_air' || nm === 'water' || nm === 'lava') ringBad++;
            }
          }
        }
      }
    }
    ok(ringBad === 0, `trial_chambers ${cx},${cz}: encapsulate ring has ${ringBad}/${ringChecked} air/water cells`);
  } else if (setName === 'abandoned_camp') {
    const variant = String(start.id).replace(/^minecraft:abandoned_camp_/, '');
    ok(children.length >= 1 && children.length <= 16 && maxDepth <= sizeLimit,
      `abandoned_camp ${cx},${cz}: piece count ${children.length} / max depth ${maxDepth} outside fixture size ${sizeLimit}`);
    const root = children[0];
    const poolPrefix = `abandoned_camp/tent/${variant}/tent_${variant}_`;
    ok(root && String(root.id).startsWith(poolPrefix),
      `abandoned_camp ${cx},${cz}: root piece ${root && root.id} does not match start_pool ${def && def.start_pool}`);
    const rootY = root && root.BB ? root.BB[1] : NaN;
    ok(rootY === exp.startY,
      `abandoned_camp ${cx},${cz}: start y ${rootY} != WORLD_SURFACE_WG height ${exp.startY}`);
    let maxDist = 0;
    for (const p of children) {
      const b = p.BB;
      if (!b) continue;
      for (const x of [b[0], b[3]]) for (const z of [b[2], b[5]]) {
        const d = Math.max(Math.abs(x - centerX), Math.abs(z - centerZ));
        if (d > maxDist) maxDist = d;
      }
    }
    ok(maxDist <= 80, `abandoned_camp ${cx},${cz}: piece corner distance ${maxDist} > max_distance_from_center 80`);
    ok(def && def.terrain_adaptation === 'beard_thin', 'abandoned_camp fixture terrain_adaptation is not beard_thin');
    // beard_thin: ground directly under the tent footprint must be solid.
    let underBad = 0, underChecked = 0;
    if (chunkBlocks && root && root.BB) {
      const b = root.BB;
      for (let wz = b[2]; wz <= b[5]; wz++) {
        for (let wx = b[0]; wx <= b[3]; wx++) {
          if ((wx >> 4) !== cx || (wz >> 4) !== cz) continue;
          const wy = b[1] - 1;
          if (wy < -64 || wy > 319) continue;
          underChecked++;
          const s = chunkBlocks[((wy + 64) << 8) | ((wz & 15) << 4) | (wx & 15)];
          const nm = blockForState(s)?.name || '';
          if (!s || nm === 'air' || nm === 'cave_air') underBad++;
        }
      }
    }
    ok(underBad === 0, `abandoned_camp ${cx},${cz}: beard_thin ground under tent has ${underBad}/${underChecked} air/water cells`);
  }
}

// ---- structures2 fixture expectation --------------------------------------
const S_ANCIENT = { spacing: 24, separation: 8, salt: 20083232 };
const S_TRAIL = { spacing: 34, separation: 8, salt: 83469867 };
const S_MANSION = { spacing: 80, separation: 20, salt: 10387319, spread_type: 'triangular' };
const S_COMPLEX = { spacing: 27, separation: 4, salt: 30084232 };
const S_FOSSIL = { spacing: 2, separation: 1, salt: 14357921 };
const S_END = { spacing: 20, separation: 11, salt: 10387313, spread_type: 'triangular' };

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

function mix32(x, y, z) {
  let h = (Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791)) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
  return (h ^ (h >>> 16)) >>> 0;
}
const NETHER_IDS = ['nether_wastes', 'soul_sand_valley', 'crimson_forest', 'warped_forest', 'basalt_deltas']
  .map((n) => biomeIdByName.get(n));
const END_IDS = ['end_highlands', 'end_midlands', 'end_barrens', 'small_end_islands']
  .map((n) => biomeIdByName.get(n));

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
  const heights = (cx, cz) => {
    const out = new Int32Array(256);
    for (let lz = 0; lz < 16; lz++) {
      for (let lx = 0; lx < 16; lx++) {
        const x = cx * 16 + lx, z = cz * 16 + lz;
        out[lz * 16 + lx] = dim === 1 ? 40 + ((x * 3 + z * 5) & 31) : 80 + ((x * 3 + z * 7) & 31);
      }
    }
    return out;
  };
  const heightChunk = (cx, cz) => {
    const blocks = new Uint16Array(16 * 384 * 16);
    const hs = heights(cx, cz);
    for (let lz = 0; lz < 16; lz++) {
      for (let lx = 0; lx < 16; lx++) {
        const h = hs[lz * 16 + lx];
        blocks[((h + 64) << 8) | (lz << 4) | lx] = 1;
      }
    }
    return { blocks, minY: -64, height: 384 };
  };
  const hAt = (x, z) => heights(x >> 4, z >> 4)[(z & 15) * 16 + (x & 15)];
  return { biomeAt, heights, heightChunk, hAt };
}

function jsStrongholdRings(seed, squareFn) {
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
    const sq = squareFn(x, z);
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

function s2ExpectedOverworld(setName, seed, raw, getTerrain, cx, cz) {
  if (setName === 'ancient_cities') {
    const pc = potentialChunk(S_ANCIENT, seed, cx, cz);
    if (pc[0] !== cx || pc[1] !== cz) return [];
    const b = biomeIdByName.get(biomeAtName(raw, cx * 4 + 2, -7, cz * 4 + 2));
    return TAGS.ancient.has(b) ? ['minecraft:ancient_city'] : [];
  }
  if (setName === 'trail_ruins') {
    const pc = potentialChunk(S_TRAIL, seed, cx, cz);
    if (pc[0] !== cx || pc[1] !== cz) return [];
    const surf = topNonAirY(getTerrain, cx * 16 + 8, cz * 16 + 8);
    const startY = surf - 15;
    const b = biomeIdByName.get(biomeAtName(raw, cx * 4 + 2, Math.floor(startY / 4), cz * 4 + 2));
    return TAGS.trail.has(b) ? ['minecraft:trail_ruins'] : [];
  }
  if (setName === 'woodland_mansions') {
    const pc = potentialChunk(S_MANSION, seed, cx, cz);
    if (pc[0] !== cx || pc[1] !== cz) return [];
    const b = biomeIdByName.get(biomeAtName(raw, cx * 4 + 2, 16, cz * 4 + 2));
    if (!TAGS.mansion.has(b)) return [];
    const sx = cx * 16 + 7, sz = cz * 16 + 7;
    const r = largeFeatureRandom(seed, cx, cz);
    const rot = r.nextInt(4);
    const off = [[5, 5], [-5, 5], [-5, -5], [5, -5]][rot];
    let ymin = Infinity;
    for (const [x, z] of [[sx, sz], [sx + off[0], sz], [sx, sz + off[1]], [sx + off[0], sz + off[1]]]) {
      const h = topNonAirY(getTerrain, x, z);
      if (h < ymin) ymin = h;
    }
    return ymin >= 60 ? ['minecraft:mansion'] : [];
  }
  return [];
}

function s2ExpectedSynthetic(setName, seed, prov, cx, cz) {
  if (setName === 'nether_complexes') {
    const pc = potentialChunk(S_COMPLEX, seed, cx, cz);
    if (pc[0] !== cx || pc[1] !== cz) return [];
    const r0 = largeFeatureRandom(seed, cx, cz);
    const pick = r0.nextInt(5);
    const b = prov.biomeAt(cx * 4 + 2, 8, cz * 4 + 2);
    if (pick < 2) return TAGS.fortress.has(b) ? ['minecraft:fortress'] : [];
    return TAGS.bastion.has(b) ? ['minecraft:bastion_remnant'] : [];
  }
  if (setName === 'nether_fossils') {
    const pc = potentialChunk(S_FOSSIL, seed, cx, cz);
    if (pc[0] !== cx || pc[1] !== cz) return [];
    const r = largeFeatureRandom(seed, cx, cz);
    const x = cx * 16 + r.nextInt(16);
    const z = cz * 16 + r.nextInt(16);
    const y0 = 32 + r.nextInt(223);
    const floorY = prov.hAt(x, z);
    const y = y0 > floorY ? floorY + 1 : y0;
    if (y > 32 && TAGS.fossil.has(prov.biomeAt(x >> 2, y >> 2, z >> 2))) return ['minecraft:nether_fossil'];
    return [];
  }
  if (setName === 'end_cities') {
    const pc = potentialChunk(S_END, seed, cx, cz);
    if (pc[0] !== cx || pc[1] !== cz) return [];
    const sx = cx * 16 + 7, sz = cz * 16 + 7;
    if (!TAGS.end.has(prov.biomeAt(sx >> 2, 0, sz >> 2))) return [];
    const r = largeFeatureRandom(seed, cx, cz);
    const rot = r.nextInt(4);
    const off = [[5, 5], [-5, 5], [-5, -5], [5, -5]][rot];
    let ymin = Infinity;
    for (const [x, z] of [[sx, sz], [sx + off[0], sz], [sx, sz + off[1]], [sx + off[0], sz + off[1]]]) {
      const h = prov.hAt(x, z);
      if (h < ymin) ymin = h;
    }
    return ymin >= 60 ? ['minecraft:end_city'] : [];
  }
  return [];
}

// ---- special block helpers ------------------------------------------------
function stateName(state) {
  return blockForState(state)?.name || '';
}
function stateProp(state, prop) {
  try { return valueOfState263(state, prop); } catch { return undefined; }
}

// ---- main -----------------------------------------------------------------
const tStart = performance.now();
const report = {
  quick: QUICK,
  seeds: SEEDS,
  coverage,
  structures26: { chunksProbed: 0, startsChecked: 0, rustJsStartDiffs: 0, perSet: {} },
  structures2: { chunksProbed: 0, startsChecked: 0, perSet: {} },
  parity: { chunksCompared: 0, blockDiffs: 0, startDiffs: 0, special: {} },
  checks: 0,
  failures,
  warnings,
  ok: false,
};

for (const seed of SEEDS) {
  const tSeed = performance.now();
  const mk = (structuresPath) => createGenerator263Adapter({
    seed: String(seed), data, blocks263, biomes263, blocks18, biomes18,
    terrainPath: 'auto', featuresPath: 'auto', structuresPath,
  });
  const rawA = mk('auto')._raw();
  const rawJ = mk('js')._raw();
  const getTerrainA = makeTerrainCache(rawA);
  const getTerrainJ = makeTerrainCache(rawJ);

  // ---- A/B: structures26 fixture placement + Rust/JS start parity -------
  const probeChunks = new Map(); // key -> {cx,cz,reasons:[]}
  const addProbe = (cx, cz, reason) => {
    const k = cx + ',' + cz;
    let p = probeChunks.get(k);
    if (!p) { p = { cx, cz, reasons: [] }; probeChunks.set(k, p); }
    if (reason && !p.reasons.includes(reason)) p.reasons.push(reason);
  };
  addProbe(0, 0, 'spawn');
  addProbe(1, 1, 'spawn');
  if (!QUICK) addProbe(-2, 3, 'spawn');

  const wantNew = QUICK ? 2 : 3;
  for (const setName of S26_SET_NAMES) {
    const want = NEW_SETS.includes(setName) ? wantNew : 1;
    const maxRegions = setName === 'trial_chambers' ? 80
      : setName === 'abandoned_camp' ? 80
      : setName === 'mineshafts' ? 0
      : 40;
    const chunks = findPotentialChunks(setName, seed, rawA, getTerrainA, {
      want, maxRegions, maxTerrainTries: QUICK ? 6 : 12,
    });
    for (const [cx, cz] of chunks) addProbe(cx, cz, setName);
  }

  const probeResults = new Map();
  const foundNew = { trial_chambers: [], abandoned_camp: [] };
  for (const p of probeChunks.values()) {
    const { cx, cz } = p;
    const chunkA = rawA.generateStructures(cx, cz);
    if (!chunkA || !chunkA.structures || !chunkA.structures.starts) {
      fail(`seed ${seed} chunk ${cx},${cz}: Rust generateStructures returned no starts (${JSON.stringify(rawA.structuresInfo)})`);
      continue;
    }
    probeResults.set(cx + ',' + cz, chunkA);
    report.structures26.chunksProbed++;
    const startsA = chunkA.structures.starts;

    // Fixture expectation for every structures26 set at this chunk.
    for (const setName of S26_SET_NAMES) {
      const fx = fixtureSets.get(setName);
      const entryIds = (fx.structures || []).map((e) => e.structure);
      const actualIds = entryIds.filter((id) => startsA[id]);
      const exp = expectedForSetAtChunk(setName, seed, rawA, getTerrainA, cx, cz);
      const per = report.structures26.perSet[setName] || (report.structures26.perSet[setName] = { probed: 0, starts: 0 });
      per.probed++;
      if (actualIds.length) per.starts++;
      if (!exp.potential || !exp.freq || exp.excluded) {
        ok(actualIds.length === 0,
          `seed ${seed} ${setName} ${cx},${cz}: unexpected Rust start ${actualIds.join(',')} (potential=${exp.potential} freq=${exp.freq} excluded=${exp.excluded})`);
      } else if (exp.expectedIds.length === 0) {
        ok(actualIds.length === 0,
          `seed ${seed} ${setName} ${cx},${cz}: Rust start ${actualIds.join(',')} but biome ${exp.biome} fails fixture tag`);
      } else if (exp.mineshaft) {
        ok(actualIds.length <= 1 && actualIds.every((id) => exp.expectedIds.includes(id)),
          `seed ${seed} ${setName} ${cx},${cz}: unexpected mineshaft id ${actualIds.join(',')}`);
      } else {
        ok(actualIds.length === 1 && exp.expectedIds.includes(actualIds[0]),
          `seed ${seed} ${setName} ${cx},${cz}: Rust starts [${actualIds.join(',')}] expected one of [${exp.expectedIds.join(',')}] (biome=${exp.biome})`);
        if (actualIds.length === 1) {
          report.structures26.startsChecked++;
          const st = startsA[actualIds[0]];
          ok(st && st.id === actualIds[0] && st.ChunkX === cx && st.ChunkZ === cz,
            `seed ${seed} ${setName} ${cx},${cz}: bad start record ${JSON.stringify(st && { id: st.id, cx: st.ChunkX, cz: st.ChunkZ })}`);
          if (NEW_SETS.includes(setName)) {
            checkJigsawStart(setName, st, exp, cx, cz, chunkA.blocks);
            if (foundNew[setName].length < (QUICK ? 2 : 3)) {
              foundNew[setName].push({ cx, cz, start: st });
            }
          }
        }
      }
    }

    // Rust vs JS fallback start parity for every structures26 structure id.
    const ids = rawJ.structureCtx.structureIds();
    for (const sid of ids) {
      const jsStart = rawJ.structureCtx.startForChunk(sid, cx, cz);
      const jsSer = jsStart ? rawJ.structureCtx.serializeStart(jsStart) : null;
      const rustRaw = rawA.structureCtx.startForChunk(sid, cx, cz);
      const rustSer = rustRaw ? rawA.structureCtx.serializeStart(rustRaw) : null;
      const ja = rustSer ? JSON.stringify(rustSer) : null;
      const jb = jsSer ? JSON.stringify(jsSer) : null;
      if (ja !== jb) {
        report.structures26.rustJsStartDiffs++;
        fail(`seed ${seed} chunk ${cx},${cz} start ${sid}: Rust != JS fallback`);
      } else checks++;
    }
  }

  // ---- C: structures2 fixture placement ---------------------------------
  const realBiomeAtQuartId = (qx, qy, qz) => {
    const n = biomeAtName(rawA, qx, qy, qz);
    return biomeIdByName.get(n) ?? -1;
  };
  const biasedId = [...TAGS.biased][0] ?? biomeIdByName.get('plains') ?? 0;
  const constSquare = new Int32Array(57 * 57).fill(biasedId);
  const tables2 = new Uint8Array(fs.readFileSync(ROOT + 'app/data/mc263-structures2.bin'));
  const s2ow = createWasmStructures2_263({
    seed: String(seed), tables: tables2, minY: -64, height: 384,
    biomeAtQuart: realBiomeAtQuartId,
    biomeSquare: () => constSquare,
    heightChunk: (cx, cz) => getTerrainA(cx, cz),
    isAir: isAir263, dim: 0,
  });
  if (!s2ow.ready) fail(`seed ${seed}: structures2 overworld bridge not ready: ${s2ow.info.error}`);

  const s2Check = (setName, cx, cz, expectedIds, starts) => {
    const fx = fixtureSets.get(setName);
    const entryIds = (fx.structures || []).map((e) => e.structure);
    const actual = starts.filter((s) => entryIds.includes(s.id)).map((s) => s.id);
    report.structures2.chunksProbed++;
    const per = report.structures2.perSet[setName] || (report.structures2.perSet[setName] = { probed: 0, starts: 0 });
    per.probed++;
    if (actual.length) per.starts++;
    const same = actual.length === expectedIds.length && expectedIds.every((id) => actual.includes(id));
    ok(same, `seed ${seed} structures2 ${setName} ${cx},${cz}: Rust starts [${actual.join(',')}] expected [${expectedIds.join(',')}]`);
    if (actual.length) report.structures2.startsChecked++;
    for (const s of starts) {
      if (!entryIds.includes(s.id)) continue;
      ok(s.ChunkX === cx && s.ChunkZ === cz && Array.isArray(s.BB) && s.BB[0] <= s.BB[3] && s.BB[1] <= s.BB[4] && s.BB[2] <= s.BB[5],
        `seed ${seed} structures2 ${setName} ${cx},${cz}: bad start fields for ${s.id}`);
    }
  };

  // Strongholds: real seed ring geometry with a constant stronghold-biased
  // biome square (see header note).
  if (s2ow.ready) {
    const rings = jsStrongholdRings(seed, () => constSquare);
    let checked = 0;
    for (const [cx, cz] of rings.list) {
      if (Math.abs(cx) > 500 || Math.abs(cz) > 500) continue;
      const starts = s2ow.startsForChunk(cx, cz);
      s2Check('strongholds', cx, cz, ['minecraft:stronghold'], starts);
      if (++checked >= (QUICK ? 1 : 2)) break;
    }
    ok(checked > 0, `seed ${seed}: no stronghold ring chunk within |chunk|<=500`);
    const zero = s2ow.startsForChunk(0, 0);
    s2Check('strongholds', 0, 0, [], zero);
  }

  // Overworld structures2 sets with real biome/height providers.
  if (s2ow.ready) {
    for (const setName of ['ancient_cities', 'trail_ruins', 'woodland_mansions']) {
      const fx = fixtureSets.get(setName);
      const pl = fx.placement;
      const spacing = pl.spacing | 0;
      const want = QUICK ? 1 : 2;
      const found = [];
      const fallback = [];
      const maxR = setName === 'woodland_mansions' ? 12 : 30;
      for (let r = 0; r <= maxR && found.length < want; r++) {
        for (let rx = -r; rx <= r && found.length < want; rx++) {
          for (let rz = -r; rz <= r && found.length < want; rz++) {
            if (Math.max(Math.abs(rx), Math.abs(rz)) !== r) continue;
            const cx = rx * spacing, cz = rz * spacing;
            const pc = potentialChunk(pl, seed, cx, cz);
            const x = pc[0], z = pc[1];
            if (floorDiv(x, spacing) !== rx || floorDiv(z, spacing) !== rz) continue;
            if (fallback.length < 2) fallback.push([x, z]);
            const exp = s2ExpectedOverworld(setName, seed, rawA, getTerrainA, x, z);
            if (exp.length) found.push([x, z]);
          }
        }
      }
      if (!found.length && fallback.length) found.push(fallback[0]);
      for (const [cx, cz] of found) {
        const starts = s2ow.startsForChunk(cx, cz);
        const exp = s2ExpectedOverworld(setName, seed, rawA, getTerrainA, cx, cz);
        s2Check(setName, cx, cz, exp, starts);
      }
    }
  }

  // Nether / End structures2 sets with the deterministic synthetic providers.
  for (const dim of [1, 2]) {
    const prov = makeSynthetic(dim);
    const bridge = createWasmStructures2_263({
      seed: String(seed), tables: tables2, minY: -64, height: 384,
      biomeAtQuart: prov.biomeAt,
      heightChunk: prov.heightChunk,
      isAir: (s) => s === 0, dim,
    });
    if (!bridge.ready) {
      fail(`seed ${seed}: structures2 dim ${dim} bridge not ready: ${bridge.info.error}`);
      continue;
    }
    const setNames = dim === 1 ? ['nether_complexes', 'nether_fossils'] : ['end_cities'];
    for (const setName of setNames) {
      const fx = fixtureSets.get(setName);
      const pl = fx.placement;
      const spacing = pl.spacing | 0;
      const want = QUICK ? 1 : 2;
      const found = [];
      const fallback = [];
      const maxR = setName === 'nether_fossils' ? 24 : 12;
      for (let r = 0; r <= maxR && found.length < want; r++) {
        for (let rx = -r; rx <= r && found.length < want; rx++) {
          for (let rz = -r; rz <= r && found.length < want; rz++) {
            if (Math.max(Math.abs(rx), Math.abs(rz)) !== r) continue;
            const cx = rx * spacing, cz = rz * spacing;
            const pc = potentialChunk(pl, seed, cx, cz);
            const x = pc[0], z = pc[1];
            if (floorDiv(x, spacing) !== rx || floorDiv(z, spacing) !== rz) continue;
            if (fallback.length < 2) fallback.push([x, z]);
            const exp = s2ExpectedSynthetic(setName, seed, prov, x, z);
            if (exp.length) found.push([x, z]);
          }
        }
      }
      if (!found.length && fallback.length) found.push(fallback[0]);
      for (const [cx, cz] of found) {
        const starts = bridge.startsForChunk(cx, cz);
        const exp = s2ExpectedSynthetic(setName, seed, prov, cx, cz);
        s2Check(setName, cx, cz, exp, starts);
      }
    }
  }

  // ---- D: Rust vs JS fallback parity + special blocks for new sets ------
  // Make sure we have at least one trial chunk with a chest_supply piece and
  // one camp chunk whose camp pool element is a chest variant, so the chest
  // placement is actually exercised.
  const hasTrialChest = () => foundNew.trial_chambers.some((f) =>
    (f.start.Children || []).some((p) => /chest_supply|\/chests\/|cache_/.test(String(p.id))));
  const hasCampChest = () => foundNew.abandoned_camp.some((f) =>
    (f.start.Children || []).some((p) => String(p.id).includes('_chest_')));
  if (!hasTrialChest()) {
    const extra = findPotentialChunks('trial_chambers', seed, rawA, getTerrainA, { want: 6, maxRegions: 80 });
    for (const [cx, cz] of extra) {
      if (foundNew.trial_chambers.some((f) => f.cx === cx && f.cz === cz)) continue;
      const ch = rawA.generateStructures(cx, cz);
      const st = ch && ch.structures.starts['minecraft:trial_chambers'];
      if (!st) continue;
      foundNew.trial_chambers.push({ cx, cz, start: st });
      if (hasTrialChest()) break;
    }
  }
  if (!hasCampChest()) {
    const extra = findPotentialChunks('abandoned_camp', seed, rawA, getTerrainA, { want: 8, maxRegions: 80, maxTerrainTries: 20 });
    for (const [cx, cz] of extra) {
      if (foundNew.abandoned_camp.some((f) => f.cx === cx && f.cz === cz)) continue;
      const ch = rawA.generateStructures(cx, cz);
      const fx = fixtureSets.get('abandoned_camp');
      let st = null;
      for (const e of fx.structures) {
        if (ch && ch.structures.starts[e.structure]) { st = ch.structures.starts[e.structure]; break; }
      }
      if (!st) continue;
      foundNew.abandoned_camp.push({ cx, cz, start: st });
      if (hasCampChest()) break;
    }
  }

  const chunkCacheA = new Map();
  const chunkCacheJ = new Map();
  const getChunkA = (x, z) => {
    const k = x + ',' + z;
    let c = chunkCacheA.get(k);
    if (!c) { c = probeResults.get(k) || rawA.generateStructures(x, z); chunkCacheA.set(k, c); }
    return c;
  };
  const getChunkJ = (x, z) => {
    const k = x + ',' + z;
    let c = chunkCacheJ.get(k);
    if (!c) { c = rawJ.generateStructures(x, z); chunkCacheJ.set(k, c); }
    return c;
  };
  for (const setName of NEW_SETS) {
    const list = foundNew[setName];
    ok(list.length > 0, `seed ${seed}: no ${setName} start found on real seed`);
    for (const f of list) {
      const { cx, cz, start } = f;
      const id = start.id;
      const children = start.Children || [];
      // Union of the new start piece boxes (+2 ring for terrain adaptation).
      let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
      for (const p of children) {
        const b = p.BB;
        if (!b) continue;
        if (b[0] < minX) minX = b[0]; if (b[1] < minY) minY = b[1]; if (b[2] < minZ) minZ = b[2];
        if (b[3] > maxX) maxX = b[3]; if (b[4] > maxY) maxY = b[4]; if (b[5] > maxZ) maxZ = b[5];
      }
      minX -= 2; maxX += 2; minZ -= 2; maxZ += 2;
      minY = Math.max(-64, minY - 2); maxY = Math.min(319, maxY + 2);
      // Inspect the start chunk plus the chunks that hold the special pieces
      // (chambers, reward, chest supply, dispensers, camp).
      const inspect = new Map();
      const addInspect = (x, z) => {
        const ccx = x >> 4, ccz = z >> 4;
        const k = ccx + ',' + ccz;
        if (!inspect.has(k)) inspect.set(k, { cx: ccx, cz: ccz });
      };
      addInspect(cx * 16 + 8, cz * 16 + 8);
      for (const p of children) {
        const pid = String(p.id);
        const special = setName === 'trial_chambers'
          ? (pid.startsWith('trial_chambers/chamber/') || pid === 'trial_chambers/atrium'
            || pid.includes('/reward/') || /chest_supply|\/chests\/|cache_/.test(pid)
            || /dispensers\/|arrow_dispenser|hallway\/encounter|eruption\/center/.test(pid))
          : /\/camp\//.test(pid);
        if (!special || !p.BB) continue;
        const b = p.BB;
        if (setName === 'trial_chambers' && /dispensers\/|arrow_dispenser|hallway\/encounter|eruption\/center/.test(pid)) {
          for (let ccx = b[0] >> 4; ccx <= b[3] >> 4; ccx++) {
            for (let ccz = b[2] >> 4; ccz <= b[5] >> 4; ccz++) addInspect(ccx * 16 + 8, ccz * 16 + 8);
          }
          continue;
        }
        addInspect(Math.floor((b[0] + b[3]) / 2), Math.floor((b[2] + b[5]) / 2));
      }
      let diffs = 0;
      let first = null;
      const counts = {};
      let spawnerStateOk = true, vaultStateOk = true;
      for (const ic of inspect.values()) {
        const chunkA = getChunkA(ic.cx, ic.cz);
        const chunkJ = getChunkJ(ic.cx, ic.cz);
        if (!chunkA || !chunkJ) {
          fail(`seed ${seed} ${setName} ${cx},${cz}: parity chunk ${ic.cx},${ic.cz} missing`);
          continue;
        }
        report.parity.chunksCompared++;
        if (ic.cx === cx && ic.cz === cz) {
          const sa = chunkA.structures.starts[id];
          const sj = chunkJ.structures.starts[id];
          if (JSON.stringify(sa) !== JSON.stringify(sj)) {
            report.parity.startDiffs++;
            fail(`seed ${seed} ${setName} ${cx},${cz}: Rust/JS start record differs for ${id}`);
          } else checks++;
        }
        const x0 = Math.max(ic.cx * 16, minX), x1 = Math.min(ic.cx * 16 + 15, maxX);
        const z0 = Math.max(ic.cz * 16, minZ), z1 = Math.min(ic.cz * 16 + 15, maxZ);
        for (let wy = minY; wy <= maxY; wy++) {
          for (let wz = z0; wz <= z1; wz++) {
            for (let wx = x0; wx <= x1; wx++) {
              const idx = ((wy + 64) << 8) | ((wz & 15) << 4) | (wx & 15);
              const a = chunkA.blocks[idx] | 0;
              const b = chunkJ.blocks[idx] | 0;
              if (a !== b) {
                diffs++;
                if (!first) first = { x: wx, y: wy, z: wz, rust: stateName(a), js: stateName(b) };
              }
              const nm = stateName(a);
              if (nm) counts[nm] = (counts[nm] || 0) + 1;
              if (nm === 'trial_spawner' && !['waiting_for_players', 'inactive'].includes(stateProp(a, 'trial_spawner_state'))) spawnerStateOk = false;
              if (nm === 'vault' && stateProp(a, 'vault_state') !== 'inactive') vaultStateOk = false;
            }
          }
        }
      }
      report.parity.blockDiffs += diffs;
      ok(diffs === 0, `seed ${seed} ${setName} ${cx},${cz}: Rust/JS block parity ${diffs} diffs, first=${JSON.stringify(first)}`);
      const sp = report.parity.special[setName] || (report.parity.special[setName] = {});
      for (const [k, v] of Object.entries(counts)) sp[k] = (sp[k] || 0) + v;
      if (setName === 'trial_chambers') {
        const hasChamberPiece = children.some((p) => {
          const pid = String(p.id);
          return pid.startsWith('trial_chambers/chamber/') || pid === 'trial_chambers/atrium';
        });
        if (hasChamberPiece) ok((counts.trial_spawner || 0) >= 1, `seed ${seed} trial_chambers ${cx},${cz}: chamber piece but no trial_spawner block`);
        ok((counts.vault || 0) >= 1, `seed ${seed} trial_chambers ${cx},${cz}: no vault block`);
        const hasChestPiece = children.some((p) => /chest_supply|\/chests\/|cache_/.test(String(p.id)));
        if (hasChestPiece) ok((counts.chest || 0) >= 1, `seed ${seed} trial_chambers ${cx},${cz}: chest piece but no chest block`);
        const hasDispPiece = children.some((p) => /dispensers\/|arrow_dispenser|hallway\/encounter|eruption\/center/.test(String(p.id)));
        if (hasDispPiece) ok((counts.dispenser || 0) >= 1, `seed ${seed} trial_chambers ${cx},${cz}: dispenser piece but no dispenser block`);
        ok(spawnerStateOk, `seed ${seed} trial_chambers ${cx},${cz}: trial_spawner state is not a generated 26.3 state`);
        ok(vaultStateOk, `seed ${seed} trial_chambers ${cx},${cz}: vault state is not inactive`);
      } else if (setName === 'abandoned_camp') {
        const hasChestPiece = children.some((p) => String(p.id).includes('_chest_'));
        if (hasChestPiece) ok((counts.chest || 0) >= 1, `seed ${seed} abandoned_camp ${cx},${cz}: chest camp piece but no chest block`);
        ok((counts.campfire || 0) >= 1, `seed ${seed} abandoned_camp ${cx},${cz}: no campfire block`);
      }
    }
  }
  report.structures26.perSeed = report.structures26.perSeed || {};
  report.structures26.perSeed[seed] = Math.round(performance.now() - tSeed);
}

// Aggregate special-block coverage across all seeds.
const spTrial = report.parity.special.trial_chambers || {};
const spCamp = report.parity.special.abandoned_camp || {};
ok((spTrial.trial_spawner || 0) >= 1, 'no trial_spawner block found in any sampled trial_chambers start');
ok((spTrial.vault || 0) >= 1, 'no vault block found in any sampled trial_chambers start');
ok((spTrial.chest || 0) >= 1, 'no chest block found in any sampled trial_chambers start');
ok((spCamp.chest || 0) >= 1, 'no chest block found in any sampled abandoned_camp start');

report.checks = checks;
report.ok = failures.length === 0;
report.ms = Math.round(performance.now() - tStart);

if (JSON_OUT) {
  console.log(JSON.stringify(report, null, 2));
} else {
  console.log(`structures3-diff: seeds ${SEEDS.join(', ')}${QUICK ? ' (quick)' : ''}`);
  console.log(`coverage: ${coverage.fixtureSets} fixture sets / ${coverage.fixtureStructures} structures; ` +
    `generator ${coverage.generatorSets} sets / ${coverage.generatorStructures} structures; ` +
    `missing sets=${coverage.missingSets.length} types=${coverage.missingTypes.length} configDiffs=${coverage.setConfigDiffs.length}`);
  console.log(`structures26: ${report.structures26.chunksProbed} chunks probed, ${report.structures26.startsChecked} starts checked, ` +
    `${report.structures26.rustJsStartDiffs} Rust/JS start diffs`);
  console.log('  per set: ' + Object.entries(report.structures26.perSet)
    .map(([k, v]) => `${k} ${v.starts}/${v.probed}`).join(', '));
  console.log(`structures2: ${report.structures2.chunksProbed} chunks probed, ${report.structures2.startsChecked} starts checked`);
  console.log('  per set: ' + Object.entries(report.structures2.perSet)
    .map(([k, v]) => `${k} ${v.starts}/${v.probed}`).join(', '));
  console.log(`parity: ${report.parity.chunksCompared} new-set chunks compared, ` +
    `${report.parity.blockDiffs} block diffs, ${report.parity.startDiffs} start diffs`);
  console.log('special blocks: ' + JSON.stringify(report.parity.special));
  console.log(`checks: ${checks}, failures: ${failures.length}, time: ${report.ms} ms`);
  if (failures.length) {
    console.log('FAILURES:');
    for (const f of failures.slice(0, 40)) console.log('  ' + f);
    if (failures.length > 40) console.log(`  ... ${failures.length - 40} more`);
  }
  if (warnings.length) {
    console.log('WARNINGS:');
    for (const w of warnings) console.log('  ' + w);
  }
  console.log(report.ok ? 'PASS' : 'FAIL');
}
process.exit(report.ok ? 0 : 1);
