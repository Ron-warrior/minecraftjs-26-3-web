// Item 11 webcraft-derived checks: real 26.3 ore/scattered-ore behaviour,
// sculk_patch (SculkSpreader) behaviour and Rust/JS parity, aquifer semantics
// and JS/Rust parity, and the 26.3 stronghold concentric-ring placement data.
// Run: node tests/test-webcraft-gaps263.mjs
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';

const ROOT = process.cwd() + '/';
const load = (p) => JSON.parse(fs.readFileSync(ROOT + p, 'utf8'));
const shared = await import(ROOT + 'app/js/modules/shared.js');
const {
  initBlocks263, defaultState263, stateWith263, properties263, valueOfState263,
  blockForState, isAir263,
} = shared;

let checks = 0, fails = 0;
const bad = [];
const ok = (cond, msg) => {
  checks++;
  if (!cond) { fails++; bad.push(msg); console.error('FAIL ' + msg); }
};

const blocks263 = load('app/data/mc263-blocks.json');
initBlocks263(blocks263);
const data = load('app/data/gen263.json');
const tags = new Map();
for (const [k, arr] of Object.entries(data.featureTags)) tags.set(k, new Set(arr));

const strip = (s) => String(s).replace(/^minecraft:/, '');
const nameOf = (st) => { const b = blockForState(st); return b ? String(b.name).replace(/^minecraft:/, '') : ''; };
const S = (n) => defaultState263(strip(n));
const AIR = S('air');
const CAVE_AIR = S('cave_air');
const STONE = S('stone');
const DEEPSLATE = S('deepslate');
const SCULK = S('sculk');
const VEIN = S('sculk_vein');

function makeWorld() {
  const map = new Map();
  const key = (x, y, z) => x + ',' + y + ',' + z;
  return {
    map, minY: -64, height: 384, tags,
    stateAt(x, y, z) { return map.has(key(x, y, z)) ? map.get(key(x, y, z)) : AIR; },
    setState(x, y, z, st) { map.set(key(x, y, z), st); return true; },
    ensureCanWrite() { return true; },
    heightAt() { return 100; },
    isOutsideBuildHeight() { return false; },
    count() { return map.size; },
  };
}

function makeApi(world) {
  return {
    blockForState, isAir: isAir263,
    stateFor: (n) => defaultState263(strip(n)),
    defaultState: (n) => defaultState263(strip(n)),
    stateWith: (n, p) => stateWith263(strip(n), p),
    withProperty: (st, prop, val) => {
      const n = nameOf(st);
      const p = {};
      for (const q of properties263(n)) p[q.name] = q.name === prop ? val : valueOfState263(st, q.name);
      return stateWith263(n, p);
    },
    properties: (n) => properties263(strip(n)),
    valueOfState: (st, p) => valueOfState263(st, p),
    isSolidBlock: (st) => blockForState(st)?.boundingBox === 'block',
    stateTag: (st, w, tag) => (w.tags.get(tag) || new Set()).has(nameOf(st)),
    fluidNameAt: (w, x, y, z) => {
      const n = nameOf(w.stateAt(x, y, z));
      return n === 'water' ? 'water' : n === 'lava' ? 'lava' : 'empty';
    },
    stateFromProvider: (p, w, r, pos) => (typeof p === 'string' ? defaultState263(strip(p)) : null),
  };
}

// A deterministic Java Random (only the methods the sculk/ore code uses).
function javaRandom(seed) {
  let s = BigInt.asUintN(48, BigInt(seed) ^ 0x5DEECE66Dn);
  const next = (bits) => {
    s = (s * 0x5DEECE66Dn + 0xBn) & ((1n << 48n) - 1n);
    return Number(s >> BigInt(48 - bits));
  };
  return {
    nextInt(bound) {
      if (bound <= 0) return 0;
      if ((bound & -bound) === bound) return next(31) >>> (31 - Math.round(Math.log2(bound)));
      let bits = next(31), val = bits % bound;
      while (bits - val + (bound - 1) < 0) { bits = next(31); val = bits % bound; }
      return val;
    },
    nextFloat() { return next(24) / 16777216; },
    nextDouble() { return ((next(26) * 134217728) + next(27)) / 9007199254740992; },
    nextBoolean() { return next(1) !== 0; },
  };
}
function scriptedRng(bounds) {
  const queue = bounds.slice();
  const calls = [];
  let floatQ = [];
  return {
    calls,
    setFloats(a) { floatQ = a.slice(); },
    nextInt(n) { calls.push(n); return queue.length ? queue.shift() : 0; },
    nextFloat() { return floatQ.length ? floatQ.shift() : 0.25; },
    nextDouble() { return 0.5; },
    nextBoolean() { return false; },
  };
}

// ---- 1. scattered_ore: real 26.3 ScatteredOreFeature ----------------------
{
  const { makeGapG4 } = await import(ROOT + 'app/js/local/vanilla26/features-gap-g4-263.js');
  const world = makeWorld();
  const api = makeApi(world);
  // Fill a 17x17 stone floor at y=0; every stone is a valid target.
  for (let x = -8; x <= 8; x++) for (let z = -8; z <= 8; z++) world.setState(x, 0, z, STONE);
  const cfg = {
    type: 'minecraft:scattered_ore', size: 7, discard_chance_on_air_exposure: 0,
    targets: [{ target: { predicate_type: 'minecraft:block_match', block: 'minecraft:stone' }, state: 'minecraft:gold_ore' }],
  };
  const feat = makeGapG4(cfg, api);
  // Fixed floats exercise Java Math.round((a-b)*maxDist), including negatives.
  // try 0: nextInt(8)=3 tries; maxDist 0,1,2; 6 nextFloat per try.
  const rng = scriptedRng([3]);
  rng.setFloats([
    0.5, 0.5, 0.5, 0.5, 0.5, 0.5,             // i=0 maxDist=0 -> (0,0,0)
    0.25, 0.99, 0.5, 0.5, 0.75, 0.25,          // i=1 maxDist=1 -> (-1, 0, 1)
    0.25, 0.75, 0.5, 0.5, 0.25, 0.99,          // i=2 maxDist=2 -> (-1, 0, -1)
  ]);
  feat.place({ world, featureId: 'minecraft:scattered_ore', decorChunk: [0, 0] }, rng, { x: 0, y: 0, z: 0 });
  ok(rng.calls[0] === 8, 'scattered_ore draws nextInt(size + 1) first');
  ok(nameOf(world.stateAt(0, 0, 0)) === 'gold_ore', 'scattered_ore places try 0 at the origin');
  ok(nameOf(world.stateAt(-1, 0, 1)) === 'gold_ore', 'scattered_ore places try 1 at Math.round(-0.74), Math.round(0.5)');
  ok(nameOf(world.stateAt(-1, 0, -1)) === 'gold_ore', 'scattered_ore places try 2 with Math.round of negative and positive offsets');
  let goldCount = 0;
  for (const [, st] of world.map) if (nameOf(st) === 'gold_ore') goldCount++;
  ok(goldCount === 3 && world.map.size === 17 * 17, 'scattered_ore only replaces matching targets');

  // Target order: the first matching target wins, the second is not used.
  const w2 = makeWorld();
  const api2 = makeApi(w2);
  w2.setState(0, 0, 0, STONE);
  const feat2 = makeGapG4({
    type: 'minecraft:scattered_ore', size: 1, discard_chance_on_air_exposure: 0,
    targets: [
      { target: { predicate_type: 'minecraft:block_match', block: 'minecraft:stone' }, state: 'minecraft:dirt' },
      { target: { predicate_type: 'minecraft:block_match', block: 'minecraft:stone' }, state: 'minecraft:gold_ore' },
    ],
  }, api2);
  feat2.place({ world: w2, featureId: 'minecraft:scattered_ore', decorChunk: [0, 0] },
    scriptedRng([1, 0, 0, 0]), { x: 0, y: 0, z: 0 });
  ok(nameOf(w2.stateAt(0, 0, 0)) === 'dirt', 'scattered_ore uses targets in order and stops at the first match');

  // discard_chance_on_air_exposure = 1: a block next to air (including
  // cave_air, BlockState.isAir()) is rejected; a covered block is placed.
  const w3 = makeWorld();
  const api3 = makeApi(w3);
  for (let x = -2; x <= 2; x++) for (let z = -2; z <= 2; z++) for (let y = -1; y <= 1; y++) w3.setState(x, y, z, STONE);
  w3.setState(1, 0, 0, CAVE_AIR);
  const feat3 = makeGapG4({
    type: 'minecraft:scattered_ore', size: 2, discard_chance_on_air_exposure: 1,
    targets: [{ target: { predicate_type: 'minecraft:block_match', block: 'minecraft:stone' }, state: 'minecraft:gold_ore' }],
  }, api3);
  // one try at origin (0,0,0): next to cave_air at (1,0,0) -> rejected.
  feat3.place({ world: w3, featureId: 'minecraft:scattered_ore', decorChunk: [0, 0] },
    scriptedRng([1, 0, 0, 0]), { x: 0, y: 0, z: 0 });
  ok(nameOf(w3.stateAt(0, 0, 0)) === 'stone', 'scattered_ore rejects a stone next to cave_air when discard=1');
  // Force a try at (-1,0,-1): all six neighbours are stone -> placed.
  const feat4 = makeGapG4({
    type: 'minecraft:scattered_ore', size: 4, discard_chance_on_air_exposure: 1,
    targets: [{ target: { predicate_type: 'minecraft:block_match', block: 'minecraft:stone' }, state: 'minecraft:gold_ore' }],
  }, api3);
  feat4.place({ world: w3, featureId: 'minecraft:scattered_ore', decorChunk: [0, 0] },
    scriptedRng([1, 0, 0, 0, 0, 0]), { x: -1, y: 0, z: -1 });
  ok(nameOf(w3.stateAt(-1, 0, -1)) === 'gold_ore', 'scattered_ore places a covered stone with discard=1');
}

// ---- 2. OreFeature: adjacent air uses BlockState.isAir() ------------------
{
  const { makeOreFeature } = await import(ROOT + 'app/js/local/vanilla26/features263.js');
  function oreRun(discard, airState) {
    const map = new Map();
    const key = (x, y, z) => x + ',' + y + ',' + z;
    // Checkerboard stone / cave_air: every stone touches six air blocks.
    const world = {
      minY: -64, height: 384, tags,
      stateAt(x, y, z) {
        const k = key(x, y, z);
        if (map.has(k)) return map.get(k);
        return ((x + y + z) & 1) === 0 ? STONE : airState;
      },
      setState(x, y, z, st) { map.set(key(x, y, z), st); return true; },
      ensureCanWrite() { return true; },
      heightAt() { return 64; },
      isOutsideBuildHeight() { return false; },
    };
    const feat = makeOreFeature({
      size: 8, discard_chance_on_air_exposure: discard,
      targets: [{ target: { predicate_type: 'minecraft:block_match', block: 'minecraft:stone' }, state: 'minecraft:gold_ore' }],
    }, (n) => S(n));
    feat.place({ world, featureId: 'minecraft:ore', decorChunk: [0, 0] }, javaRandom(7), { x: 0, y: 0, z: 0 });
    return map.size;
  }
  ok(oreRun(1, CAVE_AIR) === 0, 'ore_feature with discard=1 rejects stone next to cave_air (BlockState.isAir)');
  ok(oreRun(1, AIR) === 0, 'ore_feature with discard=1 rejects stone next to air');
  ok(oreRun(0, CAVE_AIR) > 0, 'ore_feature with discard=0 replaces stone ignoring cave_air neighbours');
}

// ---- 3. sculk_patch: real 26.3 SculkPatchFeature / SculkSpreader ----------
{
  const { makeSculkPatch263 } = await import(ROOT + 'app/js/local/vanilla26/sculk-patch263.js');
  const startConfig = { charge_count: 0, amount_per_charge: 0, spread_attempts: 0, growth_rounds: 0, spread_rounds: 0 };
  const startOk = (originState, neighbors = {}) => {
    const w = makeWorld();
    const api = makeApi(w);
    if (originState != null) w.setState(0, 0, 0, originState);
    for (const [k, v] of Object.entries(neighbors)) {
      const [x, y, z] = k.split(',').map(Number);
      w.setState(x, y, z, v);
    }
    const f = makeSculkPatch263(startConfig, api);
    return f.place({ world: w, featureId: 'minecraft:sculk_patch', decorChunk: [0, 0] },
      scriptedRng([]), { x: 0, y: 0, z: 0 });
  };
  ok(startOk(SCULK) === true, 'sculk_patch can start on a SculkBehaviour block');
  ok(startOk(strip('sculk_vein') && VEIN) === true, 'sculk_patch can start on sculk_vein');
  ok(startOk(DEEPSLATE) === false, 'sculk_patch cannot start on deepslate');
  ok(startOk(AIR, { '0,-1,0': DEEPSLATE }) === true, 'sculk_patch starts on air next to a full collision block');
  ok(startOk(AIR) === false, 'sculk_patch cannot start on air with no full neighbour');
  ok(startOk(S('water'), { '0,-1,0': DEEPSLATE }) === true, 'sculk_patch starts on source water next to a full block');
  const flowingWater = stateWith263('water', { level: '1' });
  ok(startOk(flowingWater, { '0,-1,0': DEEPSLATE }) === false, 'sculk_patch rejects flowing water (FluidState.isSource)');

  // Deterministic deep-dark style floor: sculk/vein spread and stay valid.
  function runSculk(seed, extra = null) {
    const w = makeWorld();
    const api = makeApi(w);
    for (let x = -24; x <= 24; x++) for (let z = -24; z <= 24; z++) w.setState(x, -20, z, DEEPSLATE);
    if (extra) extra(w);
    const f = makeSculkPatch263({
      charge_count: 10, amount_per_charge: 32, spread_attempts: 64, growth_rounds: 0, spread_rounds: 1,
    }, api);
    const rng = javaRandom(seed);
    const ret = f.place({ world: w, featureId: 'minecraft:sculk_patch_deep_dark', decorChunk: [0, 0] }, rng, { x: 0, y: -19, z: 0 });
    return { ret, w };
  }
  const A = runSculk(11);
  const B = runSculk(11);
  const cntA = new Map();
  for (const [k, st] of A.w.map) {
    const y = Number(k.split(',')[1]);
    if (y <= -20) continue;
    const n = nameOf(st);
    cntA.set(n, (cntA.get(n) || 0) + 1);
  }
  ok(A.ret === true, 'sculk_patch deep_dark config places on a deepslate floor');
  ok((cntA.get('sculk_vein') || 0) > 0, 'sculk_patch spreads sculk veins (got ' + (cntA.get('sculk_vein') || 0) + ')');
  ok([...cntA.keys()].every((n) => ['sculk_vein', 'sculk', 'sculk_sensor', 'sculk_shrieker'].includes(n)),
    'sculk_patch only writes sculk-family blocks');
  let same = A.w.map.size === B.w.map.size;
  if (same) for (const [k, v] of A.w.map) if (B.w.map.get(k) !== v) { same = false; break; }
  ok(same, 'sculk_patch is deterministic for the same seed and world');

  // RNG order: SculkBlock.attemptUseCharge (nextInt(5), nextInt(10) at the
  // origin) then getValidMovementPos shuffles 18 offsets (nextInt(18..2)).
  {
    const w = makeWorld();
    const api = makeApi(w);
    for (let x = -3; x <= 3; x++) for (let z = -3; z <= 3; z++) w.setState(x, -1, z, DEEPSLATE);
    w.setState(0, 0, 0, SCULK);
    const f = makeSculkPatch263({ charge_count: 1, amount_per_charge: 10, spread_attempts: 1, growth_rounds: 0, spread_rounds: 1 }, api);
    const rng = scriptedRng([]);
    f.place({ world: w, featureId: 'minecraft:sculk_patch', decorChunk: [0, 0] }, rng, { x: 0, y: 0, z: 0 });
    const expect = [5, 10, ...Array.from({ length: 17 }, (_, i) => 18 - i)];
    ok(JSON.stringify(rng.calls) === JSON.stringify(expect),
      'sculk block charge + movement RNG order matches 26.3 (got ' + rng.calls.join(',') + ')');
  }
  // RNG order on a face-less sculk vein: attemptPlaceSculk shuffles 6 dirs
  // (nextInt(6..2)), then nextInt(5), then the 18-offset movement shuffle.
  {
    const w = makeWorld();
    const api = makeApi(w);
    w.setState(0, 0, 0, VEIN);
    const f = makeSculkPatch263({ charge_count: 1, amount_per_charge: 10, spread_attempts: 1, growth_rounds: 0, spread_rounds: 1 }, api);
    const rng = scriptedRng([]);
    f.place({ world: w, featureId: 'minecraft:sculk_patch', decorChunk: [0, 0] }, rng, { x: 0, y: 0, z: 0 });
    const expect = [6, 5, 4, 3, 2, 5, ...Array.from({ length: 17 }, (_, i) => 18 - i)];
    ok(JSON.stringify(rng.calls) === JSON.stringify(expect),
      'sculk vein charge + movement RNG order matches 26.3 (got ' + rng.calls.join(',') + ')');
  }
}

// ---- 4. deep_dark region: Rust vs JS decoration parity (sculk + ores) ----
{
  globalThis.__MCRS_WASM_BYTES__ = new Uint8Array(fs.readFileSync(ROOT + 'app/mcrs/pkg/mcjs_core.wasm'));
  const { createGenerator263Adapter } = await import(ROOT + 'app/js/local/gen263.js');
  const blocksJson = load('app/data/mc263-blocks.json');
  const biomes263 = load('app/data/mc263-biomes.json');
  const blocks18 = load('app/data/blocks.json');
  const biomes18 = load('app/data/biomes.json');
  const mk = (path) => createGenerator263Adapter({
    seed: '42', data, blocks263: blocksJson, biomes263, blocks18, biomes18,
    terrainPath: path === 'js' ? 'js' : 'auto', featuresPath: path, structures: false,
  });
  const genJs = mk('js'), genRust = mk('auto');
  const rawRust = genRust._raw(), rawJs = genJs._raw();
  const biomes = new Map();
  for (const b of (Array.isArray(biomes263) ? biomes263 : biomes263.biomes || [])) {
    if (b && b.id !== undefined) biomes.set(b.id, b.name);
  }
  // Find a deep_dark chunk near spawn.
  let hit = null;
  for (let r = 0; r <= 80 && !hit; r++) {
    for (let x = -r; x <= r && !hit; x++) {
      for (let z = -r; z <= r; z++) {
        if (Math.max(Math.abs(x), Math.abs(z)) !== r) continue;
        let b = '';
        try { b = rawJs.biomeAtQuart(x * 4 + 2, 4, z * 4 + 2) || ''; } catch { b = ''; }
        if (/deep_dark/.test(b)) { hit = [x, z]; break; }
      }
    }
  }
  ok(!!hit, 'deep_dark chunk found for the feature parity check');
  if (hit) {
    const [cx, cz] = hit;
    const template = new Map();
    const origRust = rawRust.generateChunk.bind(rawRust);
    const terrain = (x, z) => {
      const k = x + ',' + z;
      let t = template.get(k);
      if (!t) {
        const c = origRust(x, z);
        t = { blocks: c.blocks.slice(), biomes: c.biomes.slice() };
        template.set(k, t);
      }
      return { blocks: t.blocks.slice(), biomes: t.biomes.slice(), minY: -64, height: 384, structures: { starts: {}, References: {} } };
    };
    rawRust.generateChunk = terrain;
    rawJs.generateChunk = terrain;
    const ra = rawJs.generateRegionDecorated(cx, cz, cx, cz, { order: 'x', spawnChunk: [cx, cz] });
    const rb = rawRust.generateRegionDecorated(cx, cz, cx, cz, { order: 'x', spawnChunk: [cx, cz] });
    const ca = ra.get(cx, cz), cb = rb.get(cx, cz);
    let diffs = 0, sculkBlocks = 0;
    for (let i = 0; i < ca.blocks.length; i++) {
      if (ca.blocks[i] !== cb.blocks[i]) diffs++;
      const n = nameOf(ca.blocks[i]);
      if (n === 'sculk' || n === 'sculk_vein' || n === 'sculk_sensor' || n === 'sculk_shrieker') sculkBlocks++;
    }
    ok(diffs === 0, 'deep_dark decorated chunk: Rust and JS agree block for block (diffs=' + diffs + ')');
    ok(sculkBlocks > 0, 'deep_dark decorated chunk contains sculk-family blocks (got ' + sculkBlocks + ')');
  }
}

// ---- 5. Aquifer: cache rounding / FluidStatus / pressure semantics -------
{
  const { Aquifer263 } = await import(ROOT + 'app/js/local/vanilla26/aquifer263.js');
  const { Xoroshiro263 } = await import(ROOT + 'app/js/local/vanilla26/noise263.js');
  let surfaceCalls = 0;
  const ctx = {
    rootFactory: Xoroshiro263.fromSeed(123n).forkPositional(),
    parse(node) {
      if (node === 'surface') return { sample: (_c, x, y, z) => { surfaceCalls++; return 40 + ((x / 4) | 0) * 0.25; } };
      return { sample: () => 0.25 };
    },
  };
  const states = { air: 0, water: S('water'), lava: S('lava') };
  const config = {
    barrier: 'b', fluid_level_floodedness: 'f', fluid_level_spread: 's', lava: 'l', exclusion: 'e', surface_level: 'surface',
  };
  const aq = new Aquifer263({ ctx, config, minY: -64, height: 384, seaLevel: 63, states, minBlockX: 0, minBlockZ: 0 });
  ok(aq.surfaceLevel(5, 7) === aq.surfaceLevel(4, 4), 'aquifer surfaceLevel rounds block coords to QuartPos.toBlock (x & ~3)');
  const calls0 = surfaceCalls;
  aq.surfaceLevel(6, 9);
  ok(surfaceCalls === calls0, 'aquifer surfaceLevel uses its cache for the same quart cell');
  ok(aq.surfaceLevel(-1, -1) === aq.surfaceLevel(-4, -4), 'aquifer surfaceLevel rounds negative coords the same way');
  ok(aq.status(63, states.water).at(62) === states.water && aq.status(63, states.water).at(63) === states.air,
    'FluidStatus.at uses y < fluidLevel (BlockPos y == seaLevel is air)');
  ok(aq.computeSubstance(0, 0, 0, 0.01) === null, 'aquifer computeSubstance returns null when density > 0');
  ok(aq.globalStatus(0, -55, 0) === aq.globalLava && aq.globalStatus(0, -54, 0) === aq.globalWater,
    'aquifer global fluid is lava below min(-54, seaLevel) and water at/above it');
  const aqLow = new Aquifer263({ ctx, config, minY: -64, height: 384, seaLevel: -64, states, minBlockX: 0, minBlockZ: 0 });
  ok(aqLow.globalStatus(0, -60, 0) === aqLow.globalWater, 'aquifer uses min(-54, seaLevel): floating_islands seaLevel -64 has no lava band');
  ok(aq.status(63, states.water).at(63) === states.air, 'aquifer air status is the air state at/above fluid level');
}

// JS/Rust aquifer parity on the shipped tool/diff corpus (420 chunks).
{
  const r = spawnSync(process.execPath, ['rustcore/tools/aquifer-diff.mjs'], { cwd: process.cwd(), encoding: 'utf8', timeout: 120000 });
  ok(r.status === 0 && /0 blocks differ/.test(r.stdout || ''),
    'aquifer26 Rust vs JS: 0 blocks differ over the diff corpus (' + (r.stdout || r.stderr || '').split('\n')[0].trim().slice(0, 90) + ')');
}

// ---- 6. ConcentricRingsStructurePlacement / stronghold set data ----------
{
  const rawSet = load('app/assets/minecraft/worldgen/structure_set/strongholds.json');
  const p = rawSet.placement;
  ok(p.type === 'minecraft:concentric_rings', 'strongholds uses concentric_rings placement');
  ok(p.distance === 32 && p.spread === 3 && p.count === 128 && p.salt === 0,
    'strongholds concentric ring parameters match 26.3 (distance 32, spread 3, count 128, salt 0)');
  ok(p.preferred_biomes === '#minecraft:stronghold_biased_to', 'strongholds keeps preferred_biomes #stronghold_biased_to');
  const { refreshSets263 } = await import(ROOT + 'app/js/local/vanilla26/structures263.js');
  refreshSets263();
  const { SETS } = await import(ROOT + 'app/js/local/vanilla26/structures263.js');
  const s = SETS.find((x) => x.name === 'strongholds');
  ok(!!s && s.placementType === 'concentric_rings' && s.distance === 32 && s.count === 128 && s.ringSpread === 3 && s.salt === 0,
    'structures263 strongholds set carries the 26.3 ring configuration');
  ok(!!s && s.preferredBiomes === '#minecraft:stronghold_biased_to', 'structures263 strongholds set keeps preferredBiomes');
  ok(!!load('tests/fixtures/263-data/data/minecraft/tags/worldgen/biome/stronghold_biased_to.json'),
    'stronghold_biased_to biome tag is present for the ring biome search');
}

const ms = 0;
console.log(`webcraft gaps 263: ${checks} checks, ${fails ? fails + ' failed' : 'all passed'}${ms ? ' in ' + ms + 'ms' : ''}`);
if (fails) {
  console.log(bad.join('\n'));
  process.exit(1);
}
