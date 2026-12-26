// Gate: real 26.3 TemplateFeature and FossilFeature behaviour for the 16
// template/fossil placed entries (desert well, fossils, rooted sulfur spring).
//
// Checks the vanilla algorithms against the decompiled 26.3 client classes:
//   * weighted template pick, per-entry rotations, RNG draw order
//   * template half-size centring offsets for all four rotations
//   * StructurePlaceSettings.getRandomPalette draw (also for one palette)
//   * desert well rule processor + append_loot block-entity record
//   * fossil shared base/overlay index, OCEAN_FLOOR_WG target height,
//     bounding-box corner gate, shared targetPos, clipping,
//     fossil_rot/fossil_coal/fossil_diamonds processors from the feature RNG
//   * FeatureWorld263 block-entity record hand-off
//
// Run: node tests/test-template-features263.mjs
import fs from 'node:fs';
import {
  tryLoadDefaultPackNode, getTemplate, placeTemplate, processTemplate, transformPosition, mthGetSeed,
  setTemplateShapeTable263, templateBlockIsFullCube263,
} from '../app/js/local/vanilla26/template263.js';
import {
  initBlocks263, stateWith263, defaultState263,
  blockForState,
} from '../app/js/world/blocks263.js';
import { makeGapG3 } from '../app/js/local/vanilla26/features-gap-g3-263.js';
import { makeGapG4 } from '../app/js/local/vanilla26/features-gap-g4-263.js';
import { FeatureWorld263 } from '../app/js/local/vanilla26/features263.js';
import { JavaRandom } from '../app/js/util/jrandom.js';

const root = process.cwd() + '/';
let checks = 0;
let fails = 0;
const ok = (cond, msg) => {
  checks++;
  if (!cond) { console.error('FAIL ' + msg); fails++; }
  else console.log('PASS ' + msg);
};
const eq = (a, b, msg) => ok(a === b, msg + ' (got ' + JSON.stringify(a) + ', want ' + JSON.stringify(b) + ')');

if (!blockForState(0)) initBlocks263(JSON.parse(fs.readFileSync(root + 'app/data/mc263-blocks.json', 'utf8')));
ok(tryLoadDefaultPackNode(), 'real 26.3 template pack loads');

const AIR = defaultState263('air');
const STONE = stateWith263('stone');
const BEDROCK = stateWith263('bedrock');
const WATER = defaultState263('water');
const gen = JSON.parse(fs.readFileSync(root + 'app/data/gen263.json', 'utf8'));

// Scripted RandomSource: logs every nextInt(bound) and returns scripted values.
class ScriptRng {
  constructor(ints = [], opts = {}) {
    this.ints = ints.slice();
    this.intLog = [];
    this.floatCalls = 0;
    this.float = opts.float ?? 0;
  }
  nextInt(bound) {
    if (bound === undefined) return 0;
    this.intLog.push(bound);
    const v = this.ints.length ? this.ints.shift() : 0;
    return ((v % bound) + bound) % bound;
  }
  nextFloat() { this.floatCalls++; return this.float; }
  nextDouble() { return this.nextFloat(); }
  nextLong() { return 0n; }
  nextBoolean() { return false; }
}

function fakeWorld(opts = {}) {
  const cells = new Map();
  const overrides = opts.overrides || new Map();
  const groundY = opts.groundY ?? 20;
  const heightFn = opts.heightAt || (() => 20);
  return {
    minY: -64, height: 384, cells, overrides,
    heightAt(x, z) { return heightFn(x, z); },
    stateAt(x, y, z) {
      const k = x + ',' + y + ',' + z;
      if (cells.has(k)) return cells.get(k);
      if (overrides.has(k)) return overrides.get(k);
      return y <= groundY ? STONE : AIR;
    },
    setState(x, y, z, s) { cells.set(x + ',' + y + ',' + z, s); return true; },
  };
}

function cellSig(cells) {
  return [...cells.entries()].sort((a, b) => a[0] < b[0] ? -1 : 1).map(([k, v]) => k + '=' + v).join(';');
}

function cellsFromStates(entries) {
  const m = new Map();
  for (const [x, y, z, s] of entries) m.set(x + ',' + y + ',' + z, s);
  return m;
}

// ---- 1. The 16 placed template/fossil entries and support table -----------
{
  const b = fs.readFileSync(root + 'app/data/mc263-features.bin');
  let o = 4;
  const u32 = () => { const v = b.readUInt32LE(o); o += 4; return v; };
  u32(); // version
  const nS = u32(); o += nS * 4;
  const nStr = u32();
  for (let i = 0; i < nStr; i++) { const l = u32(); o += l; }
  const stateN = u32(); o += stateN * 2;
  const nB = u32(); o += nB * 24;
  const nP = u32(); o += nP * 16;
  const nPV = u32(); o += nPV * 4;
  const s1 = u32(); o += s1;
  const s2 = u32(); o += s2;
  const tagWords = u32(); o += stateN * tagWords * 4;
  const nTagNames = u32(); o += nTagNames * 4;
  const nProv = u32(); o += nProv * 8;
  const nNodes = u32(); o += nNodes * 48;
  const nDoubles = u32(); o += nDoubles * 8;
  const nInts = u32(); o += nInts * 4;
  const placedCount = u32();
  const placedKeys = Object.keys(gen.placed);
  const unsupported = [];
  for (let i = 0; i < placedCount; i++) {
    u32(); u32(); u32();
    if (!u32()) unsupported.push(i);
  }
  eq(placedCount, 373, 'feature table has 373 placed entries');
  const topExpect = ['minecraft:desert_well', 'minecraft:fossil_lower', 'minecraft:fossil_upper', 'minecraft:rooted_sulfur_spring'];
  eq(topExpect.filter((k) => placedKeys.includes(k)).length, 4,
    'the four top-level template/fossil entries are desert_well, fossil_lower, fossil_upper and rooted_sulfur_spring');
  eq(unsupported.length, 0, 'Rust feature table marks all placed entries supported (including template/fossil)');
  const templateConfigs = [gen.features['minecraft:sulfur_spring'].features.length,
    gen.features['minecraft:fossil_coal'].fossil_structures.length,
    gen.features['minecraft:fossil_diamonds'].fossil_structures.length];
  ok(templateConfigs.every((n) => n > 0), 'template/fossil feature data is present for the JS exact path');
}

// ---- 2. Real templates referenced by the 16 features ---------------------
{
  const desertWell = JSON.parse(fs.readFileSync(root + 'tests/fixtures/263-data/data/minecraft/worldgen/feature/desert_well.json', 'utf8'));
  const sulfur = gen.features['minecraft:sulfur_spring'];
  const fossilCoal = gen.features['minecraft:fossil_coal'];
  const fossilDiamonds = gen.features['minecraft:fossil_diamonds'];
  const ids = new Set();
  const addTemplateConfig = (cfg) => {
    const arr = cfg.templates || cfg.template || [];
    for (const e of (Array.isArray(arr) ? arr : [arr])) {
      const d = e && e.data !== undefined ? e.data : e;
      if (d && typeof d === 'object' && d.id) ids.add(String(d.id).replace(/^minecraft:/, ''));
    }
  };
  for (const f of desertWell.features) addTemplateConfig(f.feature);
  for (const e of sulfur.features) {
    const seq = e.data.feature;
    for (const child of seq.features) if (child.feature && child.feature.type === 'minecraft:template') addTemplateConfig(child.feature);
  }
  for (const id of [...fossilCoal.fossil_structures, ...fossilCoal.overlay_structures,
    ...fossilDiamonds.fossil_structures, ...fossilDiamonds.overlay_structures]) {
    ids.add(String(id).replace(/^minecraft:/, ''));
  }
  eq(ids.size, 28, 'the 16 features reference 28 distinct real .nbt templates');
  let loaded = 0;
  for (const id of ids) {
    try { if (getTemplate(id)) loaded++; } catch { /* counted as missing */ }
  }
  eq(loaded, ids.size, 'all 28 referenced .nbt templates load from the real 26.3 pack');
}

const desertWell = JSON.parse(fs.readFileSync(root + 'tests/fixtures/263-data/data/minecraft/worldgen/feature/desert_well.json', 'utf8'));
const fossilCoal = gen.features['minecraft:fossil_coal'];
const fossilDiamonds = gen.features['minecraft:fossil_diamonds'];
const sulfur = gen.features['minecraft:sulfur_spring'];

// ---- 3. TemplateFeature: weighted pick, rotations, RNG order -------------
{
  const cfg = {
    type: 'minecraft:template',
    templates: [
      { weight: 1, data: { id: 'minecraft:desert_well/well' } },
      { weight: 3, data: { id: 'minecraft:spring/sulfur_spring_small_1' } },
    ],
  };
  const w = fakeWorld();
  const rng = new ScriptRng([2, 0, 0]);
  const f = makeGapG3(cfg, {});
  const placed = f.place({ world: w }, rng, { x: 0, y: 64, z: 0 });
  ok(placed, 'weighted TemplateFeature places the selected template');
  eq(rng.intLog.join(','), '4,4,1',
    'TemplateFeature draws: weighted total (4), rotation (4), palette (1) in vanilla order');
  let hasSulfur = false, hasSandstone = false;
  for (const s of w.cells.values()) {
    const n = blockForState(s)?.name;
    if (n === 'sulfur') hasSulfur = true;
    if (n === 'sandstone') hasSandstone = true;
  }
  ok(hasSulfur && !hasSandstone, 'weighted pick selected the weight-3 sulfur spring template');
}
{
  const cfg = {
    type: 'minecraft:template',
    templates: [
      { weight: 0, data: { id: 'minecraft:desert_well/well' } },
      { weight: 1, data: { id: 'minecraft:igloo/top' } },
    ],
  };
  const w = fakeWorld();
  const rng = new ScriptRng([0, 0, 0]);
  const f = makeGapG3(cfg, {});
  ok(f.place({ world: w }, rng, { x: 0, y: 64, z: 0 }), 'zero-weight TemplateFeature entry is skipped');
  eq(rng.intLog[0], 1, 'WeightedList total weight excludes zero-weight entries');
  let sandstone = 0;
  for (const s of w.cells.values()) if (blockForState(s)?.name === 'sandstone') sandstone++;
  eq(sandstone, 0, 'zero-weight desert well template was not placed');
}
{
  // Per-entry rotations list and the vanilla half-size centre offset for CW90.
  const id = 'minecraft:spring/sulfur_spring_small_1';
  const cfg = { type: 'minecraft:template', templates: [{ weight: 1, data: { id, rotations: ['clockwise_90'] } }] };
  const origin = { x: 10, y: 40, z: -6 };
  const w = fakeWorld();
  const rng = new ScriptRng([0, 0, 0]);
  const f = makeGapG3(cfg, {});
  ok(f.place({ world: w }, rng, origin), 'TemplateFeature with a one-entry rotation list places');
  eq(rng.intLog.join(','), '1,1,1', 'one-entry rotation list still draws nextInt(1) after the weighted pick');
  const t = getTemplate(id);
  // sx=8, sz=9 -> CW90 offset pos=(+sz/2, 0, -sx/2)=(4,0,-4),
  // zeroShift=(sz-1,0,0)=(8,0,0) -> JS min corner origin = (-4,0,-4).
  const expectedOrigin = { x: origin.x - 4, y: origin.y, z: origin.z - 4 };
  const direct = new Map();
  placeTemplate(id, {
    origin: expectedOrigin, rotation: 1, mirror: 'NONE', palette: 0,
    world: { stateAt: () => AIR, setState: (x, y, z, s) => { direct.set(x + ',' + y + ',' + z, s); return true; } },
    noDefaultProcessors: true,
  });
  ok(cellSig(w.cells) === cellSig(direct),
    'TemplateFeature CW90 placement matches the vanilla centred min-corner transform (' + t.size.join('x') + ')');
  const xs = [...w.cells.keys()].map((k) => +k.split(',')[0]);
  const zs = [...w.cells.keys()].map((k) => +k.split(',')[2]);
  ok(Math.min(...xs) === origin.x - 4 && Math.max(...xs) === origin.x + 4,
    'CW90 rotated 8x9 template spans 9 blocks centred on origin.x (' + Math.min(...xs) + '..' + Math.max(...xs) + ')');
  ok(Math.min(...zs) === origin.z - 4 && Math.max(...zs) === origin.z + 3,
    'CW90 rotated 8x9 template spans 8 blocks centred on origin.z (' + Math.min(...zs) + '..' + Math.max(...zs) + ')');
}
{
  // Rotation list with two entries picks by nextInt(2), mapping names exactly.
  const cfg = {
    type: 'minecraft:template',
    templates: [{ weight: 1, data: { id: 'minecraft:desert_well/well', rotations: ['clockwise_180', 'counterclockwise_90'] } }],
  };
  const origin = { x: 5, y: 64, z: 5 };
  const w = fakeWorld();
  const rng = new ScriptRng([0, 1, 0]);
  makeGapG3(cfg, {}).place({ world: w }, rng, origin);
  eq(rng.intLog.join(','), '1,2,1', 'custom rotation list draws nextInt(2) after the weighted pick');
  const direct = new Map();
  placeTemplate('desert_well/well', {
    origin: { x: origin.x - 2, y: origin.y, z: origin.z - 2 }, rotation: 3, mirror: 'NONE', palette: 0,
    world: { stateAt: () => AIR, setState: (x, y, z, s) => { direct.set(x + ',' + y + ',' + z, s); return true; } },
    noDefaultProcessors: true,
  });
  ok(cellSig(w.cells) === cellSig(direct), 'counterclockwise_90 rotation mapping matches vanilla CCW90');
}

// ---- 4. TemplateFeature processors / desert well loot --------------------
{
  const cfg = desertWell.features[1].feature; // suspicious_sand with rule append_loot
  const w = fakeWorld();
  const records = [];
  const api = { recordBlockEntity: (ctx, x, y, z, nbt, block) => records.push({ x, y, z, nbt, block }) };
  const rng = new ScriptRng([0, 0, 0]);
  const origin = { x: 5, y: 64, z: 5 };
  const okPlace = makeGapG3(cfg, api).place({ world: w }, rng, origin);
  ok(okPlace, 'desert well suspicious_sand template feature places through its processor');
  eq(w.cells.get('5,64,5'), stateWith263('suspicious_sand'), 'rule processor output_state is suspicious_sand');
  eq(records.length, 1, 'append_loot emits one block-entity record');
  eq(records[0].nbt.LootTable, 'minecraft:archaeology/desert_well', 'append_loot sets the real desert_well loot table');
  const wantSeed = BigInt.asIntN(64, new JavaRandom(mthGetSeed(origin.x, origin.y, origin.z)).nextLong());
  ok(BigInt(records[0].nbt.LootTableSeed) === wantSeed,
    'append_loot LootTableSeed is the positional JavaRandom nextLong (' + String(wantSeed) + ')');
  eq(records[0].block, 'suspicious_sand', 'block-entity record carries the block name');
}
{
  // All 4 sulfur spring template configs (10 weighted template ids) work.
  const leaves = [];
  const leafIds = new Set();
  for (const e of sulfur.features) {
    const seq = e.data.feature;
    for (const child of seq.features) {
      if (child.feature && child.feature.type === 'minecraft:template') {
        leaves.push(child.feature);
        for (const te of child.feature.templates || []) {
          leafIds.add(String(te.data.id).replace(/^minecraft:/, ''));
        }
      }
    }
  }
  eq(leaves.length, 4, 'sulfur_spring has 4 template feature configs across its 4 weighted sizes');
  eq(leafIds.size, 10, 'those 4 configs reference 10 sulfur spring templates');
  let leafOk = 0;
  for (const cfg of leaves) {
    const w = fakeWorld();
    const rng = new ScriptRng([0, 0, 0]);
    const placed = makeGapG3(cfg, {}).place({ world: w }, rng, { x: 0, y: 10, z: 0 });
    if (placed && w.cells.size > 0) leafOk++;
  }
  eq(leafOk, 4, 'all 4 sulfur spring template configs place real blocks');
  let eachOk = 0;
  for (const id of leafIds) {
    const w = fakeWorld();
    const rng = new ScriptRng([0, 0, 0]);
    const cfg = { type: 'minecraft:template', templates: [{ weight: 1, data: { id: 'minecraft:' + id } }] };
    if (makeGapG3(cfg, {}).place({ world: w }, rng, { x: 0, y: 10, z: 0 }) && w.cells.size > 0) eachOk++;
  }
  eq(eachOk, 10, 'all 10 sulfur spring templates place real blocks individually');
}

// ---- 5. FossilFeature: index, rotation, height, shared targetPos ---------
{
  const origin = { x: 0, y: 64, z: 0 };
  const w = fakeWorld();
  const rng = new ScriptRng([1, 0, 0, 0, 0]); // rotation CW90, index 0, targetY 0, two palettes
  const placed = makeGapG4(fossilCoal, {}).place({ world: w }, rng, origin);
  ok(placed, 'fossil_coal places with solid corners');
  eq(rng.intLog.join(','), '4,8,10,1,1',
    'FossilFeature draws rotation(4), shared index(8), targetY(10), base palette(1), overlay palette(1)');
  eq(rng.floatCalls, 74, 'block_rot draws nextFloat from the feature RNG for all 37+37 blocks');
  const names = new Map();
  for (const s of w.cells.values()) names.set(blockForState(s)?.name, (names.get(blockForState(s)?.name) || 0) + 1);
  eq(names.get('coal_ore') || 0, 37, 'overlay uses the same index and overwrites all 37 base bone blocks with coal_ore');
  eq(names.get('bone_block') || 0, 0, 'overlay is placed at the same targetPos as the base (no offset)');
  // spine_1 raw [3,3,13], CW90 -> footprint 13x3; lowCorner = (-6,5,-1).
  // First palette block (0,0,1) transforms to (11,0,0) -> world (5,5,-1).
  const t0 = getTemplate('fossil/spine_1');
  const b0 = t0.palettes[0].blocks[0];
  const tp = transformPosition(b0.x, b0.y, b0.z, t0.size, 1, 'NONE');
  eq(w.cells.get((-6 + tp[0]) + ',' + (5 + tp[1]) + ',' + (-1 + tp[2])), stateWith263('coal_ore'),
    'first rotated spine_1 block maps to coal_ore through the shared overlay targetPos');
  const xs = [...w.cells.keys()].map((k) => +k.split(',')[0]);
  const ys = [...w.cells.keys()].map((k) => +k.split(',')[1]);
  const zs = [...w.cells.keys()].map((k) => +k.split(',')[2]);
  ok(Math.min(...xs) === -6 && Math.max(...xs) === 6 && Math.min(...zs) === -1 && Math.max(...zs) === 1,
    'CW90 fossil footprint is centred by getSize(rotation)/2 (' + Math.min(...xs) + '..' + Math.max(...xs) + ', ' + Math.min(...zs) + '..' + Math.max(...zs) + ')');
  ok(Math.min(...ys) === 5 && Math.max(...ys) === 7,
    'targetY = OCEAN_FLOOR_WG 20 - 15 - 0 = 5 (y ' + Math.min(...ys) + '..' + Math.max(...ys) + ')');
}
{
  // The paired list index is one draw: a different index selects matching base/overlay.
  const w = fakeWorld();
  const rng = new ScriptRng([0, 4, 0, 0, 0]); // rotation 0, index 4 = skull_1 + skull_1_coal
  const placed = makeGapG4(fossilCoal, {}).place({ world: w }, rng, { x: 0, y: 64, z: 0 });
  ok(placed, 'fossil_coal places skull pair index 4');
  const names = new Map();
  for (const s of w.cells.values()) names.set(blockForState(s)?.name, (names.get(blockForState(s)?.name) || 0) + 1);
  ok((names.get('coal_ore') || 0) > 0 && (names.get('bone_block') || 0) === 0,
    'index 4 uses the skull_1 base with skull_1_coal overlay (' + (names.get('coal_ore') || 0) + ' coal)');
  eq(rng.intLog.join(','), '4,8,10,1,1', 'single nextInt(8) chooses the paired fossil index');
}
{
  // OCEAN_FLOOR_WG height scan takes the minimum over the footprint.
  const origin = { x: 0, y: 64, z: 0 };
  const w = fakeWorld({ heightAt: (x, z) => (x === 0 && z === 0 ? 10 : 30) });
  const rng = new ScriptRng([0, 0, 3, 0, 0]); // targetY = 10 - 15 - 3 = -8
  ok(makeGapG4(fossilCoal, {}).place({ world: w }, rng, origin), 'fossil places using lowest OCEAN_FLOOR_WG column');
  const ys = [...w.cells.keys()].map((k) => +k.split(',')[1]);
  eq(Math.min(...ys), -8, 'targetY uses lowest footprint height (10) minus 15 and nextInt(10) (3)');
}
{
  // fossil_diamonds overlay rule converts coal_ore to deepslate_diamond_ore.
  const w = fakeWorld();
  const rng = new ScriptRng([0, 0, 0, 0, 0]);
  ok(makeGapG4(fossilDiamonds, {}).place({ world: w }, rng, { x: 0, y: 64, z: 0 }), 'fossil_diamonds places');
  const names = new Map();
  for (const s of w.cells.values()) names.set(blockForState(s)?.name, (names.get(blockForState(s)?.name) || 0) + 1);
  eq(names.get('deepslate_diamond_ore') || 0, 37, 'overlay rule turns all 37 coal_ore blocks into deepslate_diamond_ore');
  eq((names.get('coal_ore') || 0) + (names.get('bone_block') || 0), 0, 'no coal_ore or bone_block remains');
}

// ---- 6. Fossil empty-corner gate, block_rot, protected_blocks ------------
{
  const origin = { x: 0, y: 64, z: 0 };
  // Rotation 0, index 0 (spine_1 [3,3,13]): lowCorner (-1,5,-6), box 3x3x13.
  const corners = [];
  for (const x of [-1, 1]) for (const y of [5, 7]) for (const z of [-6, 6]) corners.push(x + ',' + y + ',' + z);
  eq(corners.length, 8, 'fossil bounding box has 8 corners');
  for (const airN of [4, 5]) {
    const overrides = new Map();
    for (let i = 0; i < airN; i++) {
      const [x, y, z] = corners[i].split(',').map(Number);
      overrides.set(corners[i], AIR);
      void x; void y; void z;
    }
    const w = fakeWorld({ overrides });
    const rng = new ScriptRng([0, 0, 0, 0, 0]);
    const placed = makeGapG4(fossilCoal, {}).place({ world: w }, rng, origin);
    if (airN === 4) {
      ok(placed && w.cells.size > 0, '4 empty corners are allowed (max_empty_corners_allowed=4)');
    } else {
      ok(!placed && w.cells.size === 0, '5 empty corners reject the fossil before any block is placed');
      eq(rng.intLog.join(','), '4,8,10', 'corner rejection happens before palette draws');
    }
  }
  {
    // Water and lava corners count as empty: 3 water + 2 lava = 5 empty.
    const overrides = new Map();
    for (let i = 0; i < 5; i++) {
      overrides.set(corners[i], i < 3 ? WATER : defaultState263('lava'));
    }
    const w = fakeWorld({ overrides });
    const rng = new ScriptRng([0, 0, 0, 0, 0]);
    ok(!makeGapG4(fossilCoal, {}).place({ world: w }, rng, origin),
      'water and lava corners count as empty corners');
  }
}
{
  // block_rot integrity removal: nextFloat 1.0 fails <= 0.9 and <= 0.1.
  const w = fakeWorld();
  const rng = new ScriptRng([0, 0, 0, 0, 0], { float: 1.0 });
  const placed = makeGapG4(fossilCoal, {}).place({ world: w }, rng, { x: 0, y: 64, z: 0 });
  ok(placed, 'fossil still returns true when block_rot removes every block');
  eq(w.cells.size, 0, 'fossil_rot 0.9 and fossil_coal 0.1 remove all blocks when nextFloat()=1.0');
  eq(rng.floatCalls, 74, 'block_rot still consumes one feature nextFloat per block when removing');
}
{
  // protected_blocks (#minecraft:features_cannot_replace) removes a template block
  // when the world cell already holds bedrock.
  const template = getTemplate('fossil/spine_1');
  const first = template.palettes[0].blocks[0];
  const wx = -1 + first.x, wy = 5 + first.y, wz = -6 + first.z;
  const key = wx + ',' + wy + ',' + wz;
  const w = fakeWorld();
  w.cells.set(key, BEDROCK);
  const rng = new ScriptRng([0, 0, 0, 0, 0]);
  ok(makeGapG4(fossilCoal, {}).place({ world: w }, rng, { x: 0, y: 64, z: 0 }), 'fossil with a protected cell places');
  eq(w.stateAt(wx, wy, wz), BEDROCK, 'protected_blocks keeps world bedrock instead of placing the fossil block');
  let coal = 0, bone = 0;
  for (const [k, s] of w.cells) {
    if (k === key) continue;
    const n = blockForState(s)?.name;
    if (n === 'coal_ore') coal++;
    if (n === 'bone_block') bone++;
  }
  ok(coal === 36 && bone === 0, 'protected_blocks drops that cell from base and overlay (36 coal, 0 bone)');
}

// ---- 7. FeatureWorld263 block-entity hand-off ----------------------------
{
  const chunk = { blocks: new Uint16Array(16 * 384 * 16), biomes: new Uint8Array(24 * 64) };
  const chunks = new Map([['0,0', chunk]]);
  chunks._peek = chunks.get.bind(chunks);
  const world = new FeatureWorld263({
    chunks, minY: -64, height: 384, tags: new Map(), providers: new Map(),
    biomeTags: null, biomeZoomSeed: 0n,
  });
  world.recordFeatureBlockEntity(5, 64, 5, 'minecraft:suspicious_sand',
    { LootTable: 'minecraft:archaeology/desert_well', LootTableSeed: 123n });
  world.recordFeatureBlockEntity(1000, 64, 1000, 'suspicious_sand', { LootTable: 'x' });
  const recs = world.takeFeatureBlockEntities(0, 0);
  eq(recs.length, 1, 'FeatureWorld263 stores feature block-entity records by chunk');
  eq(recs[0].block, 'suspicious_sand', 'record stores the bare block name');
  eq(recs[0].nbt.LootTable, 'minecraft:archaeology/desert_well', 'record keeps LootTable NBT');
  eq(recs[0].nbt.LootTableSeed, 123, 'record converts safe BigInt NBT to a plain number');
  eq(world.takeFeatureBlockEntities(0, 0).length, 0, 'takeFeatureBlockEntities consumes the chunk records');
  eq(world.takeFeatureBlockEntities(62, 62).length, 0, 'records outside the loaded chunk volume are ignored');
}
{
  // Real desert-well suspicious_sand feature into a FeatureWorld263 volume:
  // the block write and the block-entity record both land in chunk (0,0).
  const chunk = { blocks: new Uint16Array(16 * 384 * 16), biomes: new Uint8Array(24 * 64), _dirty: false };
  const chunks = new Map([['0,0', chunk]]);
  chunks._peek = chunks.get.bind(chunks);
  const world = new FeatureWorld263({
    chunks, minY: -64, height: 384, tags: new Map(), providers: new Map(),
    biomeTags: null, biomeZoomSeed: 0n,
  });
  const rng = new ScriptRng([0, 0, 0]);
  const placed = makeGapG3(desertWell.features[1].feature, {}).place({ world }, rng, { x: 5, y: 64, z: 5 });
  ok(placed, 'desert well suspicious_sand places into FeatureWorld263');
  const recs = world.takeFeatureBlockEntities(0, 0);
  eq(recs.length, 1, 'feature-written suspicious_sand block entity reaches takeFeatureBlockEntities');
  eq(recs[0].x + ',' + recs[0].y + ',' + recs[0].z, '5,64,5', 'record has the world block position');
  eq(recs[0].nbt.LootTable, 'minecraft:archaeology/desert_well', 'record keeps the real archaeology loot table');
  const idx = (5 & 15) + ((5 & 15) << 4) + ((64 + 64) << 8);
  eq(chunk.blocks[idx], stateWith263('suspicious_sand'), 'FeatureWorld263 block volume holds suspicious_sand');
}

// ---- 8. Exact StructureTemplate full-cube classification -----------------
// Vanilla StructureTemplate.addToLists: NBT -> block entities; else
// !hasDynamicShape() && isCollisionShapeFullBlock(EmptyBlockGetter) -> full;
// else other. The browser gets mc263-shapes.json through setTemplateShapeTable263.
{
  const shapes = JSON.parse(fs.readFileSync(root + 'app/data/mc263-shapes.json', 'utf8'));
  setTemplateShapeTable263(shapes);
  const dyn = new Set(['bamboo', 'scaffolding', 'moving_piston', 'powder_snow', 'pointed_dripstone',
    'shulker_box', 'white_shulker_box', 'orange_shulker_box', 'magenta_shulker_box',
    'light_blue_shulker_box', 'yellow_shulker_box', 'lime_shulker_box', 'pink_shulker_box',
    'gray_shulker_box', 'light_gray_shulker_box', 'cyan_shulker_box', 'purple_shulker_box',
    'blue_shulker_box', 'brown_shulker_box', 'green_shulker_box', 'red_shulker_box', 'black_shulker_box']);
  const blocksJson = JSON.parse(fs.readFileSync(root + 'app/data/mc263-blocks.json', 'utf8'));
  const blockRows = new Map(blocksJson.blocks.map((b) => [b.name, b]));
  let mismatch = 0, fullStates = 0, checked = 0;
  for (let st = 0; st < 35723; st++) {
    const b = blockForState(st);
    if (!b) continue;
    const row = blockRows.get(b.name);
    const raw = shapes.blocks[b.name];
    const local = st - row.minStateId;
    const sid = Array.isArray(raw) ? raw[local] : raw;
    const boxes = sid == null ? [] : (shapes.shapes[sid] || []);
    const shapeFull = boxes.length === 1 && boxes[0].length === 6 &&
      boxes[0][0] === 0 && boxes[0][1] === 0 && boxes[0][2] === 0 &&
      boxes[0][3] === 1 && boxes[0][4] === 1 && boxes[0][5] === 1;
    const want = !dyn.has(b.name) && shapeFull;
    const got = templateBlockIsFullCube263(st);
    if (!!got !== want) mismatch++;
    if (want) fullStates++;
    checked++;
  }
  eq(checked, 35723, 'full-cube classification checked every 26.3 state');
  eq(mismatch, 0, 'all 35,723 states match real collision shapes with dynamic-shape blocks excluded');
  eq(fullStates, 3348, '3,348 states are full cubes under vanilla addToLists');

  // Real block tag #minecraft:slabs + the type property.
  const slabBottom = stateWith263('oak_slab', { type: 'bottom', waterlogged: false });
  const slabTop = stateWith263('oak_slab', { type: 'top', waterlogged: true });
  const slabDouble = stateWith263('oak_slab', { type: 'double', waterlogged: false });
  ok(templateBlockIsFullCube263(slabDouble), '#minecraft:slabs type=double is a full cube');
  ok(!templateBlockIsFullCube263(slabBottom), '#minecraft:slabs type=bottom is not full');
  ok(!templateBlockIsFullCube263(slabTop), '#minecraft:slabs type=top is not full');
  // PistonBaseBlock extended property: retracted is full, extended is not.
  const pistonRetracted = stateWith263('piston', { extended: 'false', facing: 'north' });
  const pistonExtended = stateWith263('piston', { extended: 'true', facing: 'north' });
  ok(templateBlockIsFullCube263(pistonRetracted), 'retracted piston base is a full cube');
  ok(!templateBlockIsFullCube263(pistonExtended), 'extended piston base is not full');
  // hasDynamicShape excludes shulker boxes even though their shape is 1x1x1.
  ok(!templateBlockIsFullCube263(stateWith263('shulker_box', { facing: 'north' })), 'shulker box has dynamic shape and is not full');
  ok(!templateBlockIsFullCube263(stateWith263('red_shulker_box', { facing: 'up' })), 'dyed shulker box has dynamic shape and is not full');
  ok(!templateBlockIsFullCube263(stateWith263('oak_stairs', { facing: 'north', half: 'bottom', shape: 'straight', waterlogged: false })), 'stairs tag member is not full');
  ok(!templateBlockIsFullCube263(stateWith263('oak_fence', { north: 'true', east: 'false', south: 'false', west: 'false', waterlogged: false })), 'fence tag member is not full');
  ok(!templateBlockIsFullCube263(stateWith263('oak_door', { facing: 'north', half: 'lower', hinge: 'left', open: 'false', powered: 'false' })), 'door tag member is not full');
  ok(!templateBlockIsFullCube263(stateWith263('farmland', { moisture: '0' })), '15/16-high farmland is not full');
  ok(templateBlockIsFullCube263(STONE), 'stone is full');
  ok(templateBlockIsFullCube263(stateWith263('glass')), 'glass collision box is full');
  ok(!templateBlockIsFullCube263(stateWith263('snow', { layers: '8' })), '8-layer snow (14/16 collision) is not full');
  ok(!templateBlockIsFullCube263(stateWith263('snow', { layers: '7' })), '7-layer snow is not full');

  // No block-name regexes remain; ordering uses the exact state predicate.
  const tsrc = fs.readFileSync(root + 'app/js/local/vanilla26/template263.js', 'utf8');
  ok(!/NON_FULL_RE/.test(tsrc), 'template263 has no block-name regex heuristic');
  ok(/classifyFullBlock\(b\.state, b\.name\)/.test(tsrc), 'template ordering classifies by block state, not block name only');
  ok(/getBlockTag\('slabs'\)/.test(tsrc) && /valueOfState263\(state, 'extended'\)/.test(tsrc),
    'slab/piston classification uses the real block tag and state properties');
  ok(/setTemplateShapeTable263/.test(fs.readFileSync(root + 'app/js/local/gen263.js', 'utf8')),
    'gen263 passes the real shape table into the template engine');

  // Without a shape table, the fallback still uses real tags and properties.
  setTemplateShapeTable263(null);
  ok(templateBlockIsFullCube263(slabDouble), 'fallback: #minecraft:slabs + type=double is full');
  ok(!templateBlockIsFullCube263(slabBottom), 'fallback: #minecraft:slabs + type=bottom is not full');
  ok(templateBlockIsFullCube263(pistonRetracted) && !templateBlockIsFullCube263(pistonExtended),
    'fallback: piston extended property is checked');
  ok(!templateBlockIsFullCube263(stateWith263('oak_stairs', { facing: 'north', half: 'bottom', shape: 'straight', waterlogged: false })) &&
    !templateBlockIsFullCube263(stateWith263('red_shulker_box', { facing: 'up' })),
    'fallback: real stairs/shulker tags and dynamic-shape checks exclude non-full blocks');
  setTemplateShapeTable263(shapes);
}

// ---- 9. Vanilla random for palette selection ------------------------------
// StructurePlaceSettings.getRandom(position): settings.random when set, else
// a positional JavaRandom(Mth.getSeed(position)). getRandomPalette always
// draws nextInt(palettes.size()) (also for one palette). TemplateFeature and
// FossilFeature call settings.setRandom(random); SinglePoolElement leaves it
// null, so jigsaw pieces use the positional random and not the caller random.
{
  const mast = getTemplate('shipwreck/with_mast');
  const origin = { x: 11, y: 64, z: -7 };
  const expectedIdx = new JavaRandom(mthGetSeed(origin.x, origin.y, origin.z)).nextInt(mast.palettes.length);
  const caller = new ScriptRng([(expectedIdx + 1) % mast.palettes.length]);
  const res = processTemplate('shipwreck/with_mast', { origin, random: caller });
  const planks = new Set(res.blocks.map((b) => blockForState(b.state)?.name).filter((n) => /_planks$/.test(n)));
  const wantNames = new Set(mast.palettes[expectedIdx].paletteNames.filter((n) => /_planks$/.test(n)));
  ok(planks.size > 0 && [...planks].every((n) => wantNames.has(n)),
    'jigsaw/default palette comes from Mth.getSeed(position), not caller placement random (palette ' + expectedIdx + ')');
  eq(caller.intLog.length, 0, 'caller placement random is not drawn for the default palette selection');

  const one = new ScriptRng([0]);
  processTemplate('desert_well/well', { origin: { x: 0, y: 64, z: 0 }, settingsRandom: one });
  eq(one.intLog.join(','), '1', 'settings.random still draws nextInt(1) for a single-palette template');
  const multi = new ScriptRng([3]);
  const forced = processTemplate('shipwreck/with_mast', { origin, settingsRandom: multi });
  eq(multi.intLog.join(','), String(mast.palettes.length), 'settings.random draws nextInt(palettes.length) when set');
  const forcedPlanks = new Set(forced.blocks.map((b) => blockForState(b.state)?.name).filter((n) => /_planks$/.test(n)));
  const want3 = new Set(mast.palettes[3].paletteNames.filter((n) => /_planks$/.test(n)));
  ok(forcedPlanks.size > 0 && [...forcedPlanks].every((n) => want3.has(n)), 'settings.random=3 selects palette 3');

  // FossilFeature draw order: rotation, index, targetY, base palette, base
  // block_rot floats (37), overlay palette, overlay block_rot floats (37).
  const ev = [];
  let ints = [0, 0, 0, 0, 0];
  let lastIntIndex = -1;
  const intAt = [];
  const erng = {
    nextInt(n) { ev.push('i' + n); ints.shift(); intAt.push(lastIntIndex = ev.length - 1); return 0; },
    nextFloat() { ev.push('f'); return 0.05; },
    nextDouble() { return 0.05; },
    nextLong() { return 0n; },
    nextBoolean() { return false; },
  };
  ok(makeGapG4(fossilCoal, {}).place({ world: fakeWorld() }, erng, { x: 0, y: 64, z: 0 }),
    'fossil_coal places with the draw-order logger');
  eq(ev.slice(0, 3).join(','), 'i4,i8,i10', 'fossil draws rotation(4), index(8), targetY(10) first');
  eq(ev[3], 'i1', 'base palette draw comes after targetY and before base processors');
  eq(ev.slice(4, 41).every((x) => x === 'f'), true, 'base block_rot consumes 37 nextFloat draws after base palette');
  eq(ev[41], 'i1', 'overlay palette draw comes after all 37 base block_rot draws');
  eq(ev.slice(42).every((x) => x === 'f') && ev.length === 79, true, 'overlay block_rot consumes the final 37 nextFloat draws');

  const tsrc = fs.readFileSync(root + 'app/js/local/vanilla26/templates-pass263.js', 'utf8');
  ok(/new JavaRandom\(mthGetSeed\(origin\.x, origin\.y, origin\.z\)\)\.nextInt\(palN\)/.test(tsrc),
    'Rust template painter picks palettes from positional Mth.getSeed(origin)');
}

console.log('template features 263: ' + checks + ' checks, ' + fails + ' failed');
if (fails) process.exit(1);
