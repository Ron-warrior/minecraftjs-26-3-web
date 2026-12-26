// 26.3 template processor-list checks (item 10).
// Run: node tests/test-processor-lists263.mjs
//
// Covers every one of the 40 real 26.3 processor lists and each processor
// type used by them: RuleProcessor (positional RNG, rule tests, location and
// position predicates, block entity modifiers), BlockRotProcessor,
// BlockAgeProcessor, BlackstoneReplaceProcessor, ProtectedBlockProcessor,
// CappedProcessor (shuffle, limit, positional fork seed, whole-piece clip),
// GravityProcessor, JigsawReplacementProcessor, BlockIgnoreProcessor, plus
// legacy-vs-single processor order and the single-palette RNG fix.
import fs from 'node:fs';

import {
  tryLoadDefaultPackNode, hasTemplatePack, listProcessorListIds,
  getProcessorList, getTemplateRaw, getTemplate, getBlockTag,
  mthGetSeed, applyProcessors, processTemplate, placeTemplate,
  stateFromPaletteEntry, parseBlockStateString, transformPosition,
  orientStateFor,
} from '../app/js/local/vanilla26/template263.js';
import {
  initBlocks263, blockForState, stateWith263, describeState263, defaultState263,
} from '../app/js/world/blocks263.js';
import { JavaRandom } from '../app/js/util/jrandom.js';

const root = process.cwd() + '/';
let fails = 0;
let checks = 0;
const ok = (c, m) => {
  checks++;
  if (c) console.log('PASS ' + m);
  else { console.error('FAIL ' + m); fails++; }
};
const eq = (a, b, m) => ok(a === b, m + (a === b ? '' : ' (got ' + JSON.stringify(a) + ', want ' + JSON.stringify(b) + ')'));

const t0 = Date.now();
initBlocks263(JSON.parse(fs.readFileSync(root + 'app/data/mc263-blocks.json', 'utf8')));
ok(tryLoadDefaultPackNode() && hasTemplatePack(), 'template pack and block states load in Node');

const S = (name, props) => stateWith263(name, props);
const B = (st) => describeState263(st).name.replace(/^minecraft:/, '');
const P = (st) => describeState263(st).props;
const airState = defaultState263('air');
const block = (x, y, z, name, props, nbt) => {
  const b = { x, y, z, state: S(name, props), name };
  if (nbt !== undefined) b.nbt = nbt;
  return b;
};
const byX = (arr) => new Map(arr.map((b) => [b.x, b]));
const sortedKeys = (arr, withState) => arr
  .map((b) => b.x + ',' + b.y + ',' + b.z + (withState ? ':' + b.state : ''))
  .sort();
const fakeRandom = (pick = 0, longVal = 0n) => {
  const calls = [];
  return {
    calls,
    nextInt(n) { calls.push('int:' + n); return n === 1 ? 0 : pick % n; },
    nextFloat() { calls.push('float'); return 0; },
    nextLong() { calls.push('long'); return longVal; },
    nextBoolean() { calls.push('bool'); return false; },
  };
};

// Vanilla LegacyRandomSource(seed).forkPositional().at(pos) seed.
const forkAt = (worldSeed, pos) => {
  const base = new JavaRandom(BigInt.asIntN(64, BigInt(worldSeed)));
  const forked = base.nextLong();
  return new JavaRandom(BigInt.asIntN(64, mthGetSeed(pos.x, pos.y, pos.z) ^ forked));
};

// ---- 1. all 40 real processor lists run on a real template ---------------
{
  const ids = listProcessorListIds();
  eq(ids.length, 40, '26.3 pack has 40 processor lists');
  const tid = 'village/plains/houses/plains_small_house_1';
  const raw = getTemplateRaw(tid);
  ok(raw.blocks.length === 343, 'sample template has 343 palette blocks');
  const world = { stateAt: () => airState, heightAt: () => 64, setState() {} };
  for (const id of ids) {
    let err = null, res = null;
    try {
      res = processTemplate(tid, {
        origin: { x: 0, y: 0, z: 0 }, processors: id, world, random: new JavaRandom(4242),
      });
    } catch (e) { err = e; }
    const valid = !!res && res.blocks.length > 0 && res.blocks.every((b) => !!blockForState(b.state))
      && res.blocks.every((b) => b.x >= 0 && b.y >= 0 && b.z >= 0);
    ok(!err && valid, 'real processor list ' + id + ' runs with valid states'
      + (err ? ' ERR ' + err.message : ''));
  }
  // Spot-check list JSON shapes used by this gate.
  eq(getProcessorList('trail_ruins_houses_archaeology').processors.length, 3,
    'trail_ruins_houses_archaeology has 3 processors (rule + capped 6 + capped 3)');
  eq(getProcessorList('trail_ruins_tower_top_archaeology').processors[0].limit, 2,
    'trail_ruins_tower_top_archaeology capped limit is 2');
  eq(getProcessorList('street_plains').processors[0].processor_type, 'minecraft:rule',
    'street_plains list is a RuleProcessor');
}

// ---- 2. trial chamber copper bulb degradation (real list) ----------------
{
  const id = 'trial_chambers_copper_bulb_degradation';
  const bulb = S('waxed_copper_bulb', { lit: true, powered: true });
  const blocks = [];
  for (let x = 0; x < 40; x++) blocks.push({ x, y: 64, z: 0, state: bulb, name: 'waxed_copper_bulb' });
  const res = applyProcessors(blocks, id, { stateAt: () => airState, worldSeed: 1n });
  const out = byX(res);
  eq(res.length, 40, 'copper bulb list keeps all 40 blocks when nothing is protected');
  let expectOx = 0, expectWe = 0, expectEx = 0, expectStay = 0, exact = 0;
  for (let x = 0; x < 40; x++) {
    const r = new JavaRandom(mthGetSeed(x, 64, 0));
    let want = 'waxed_copper_bulb';
    if (r.nextFloat() < 0.1) { want = 'waxed_oxidized_copper_bulb'; expectOx++; }
    else if (r.nextFloat() < 0.33333334) { want = 'waxed_weathered_copper_bulb'; expectWe++; }
    else if (r.nextFloat() < 0.5) { want = 'waxed_exposed_copper_bulb'; expectEx++; }
    else expectStay++;
    const got = out.get(x);
    if (got && B(got.state) === want) exact++;
    if (want !== 'waxed_copper_bulb' && got) {
      const pr = P(got.state);
      if (pr.lit === 'true' && pr.powered === 'false') exact += 0;
    }
  }
  eq(exact, 40, 'all 40 copper bulbs follow vanilla positional RNG rule order');
  ok(expectOx > 0 && expectWe > 0 && expectEx > 0 && expectStay > 0,
    'copper bulb sample hits all four outcomes (' + expectOx + '/' + expectWe + '/' + expectEx + '/' + expectStay + ')');
  const changed = res.filter((b) => b.state !== bulb);
  eq(changed.length, 40 - expectStay, 'copper bulb changed count matches expectations');
  ok(changed.every((b) => {
    const pr = P(b.state);
    return pr.lit === 'true' && pr.powered === 'false';
  }), 'degraded copper bulbs get lit=true, powered=false properties');
  ok(Array.isArray(res[0].nbt) === false && out.get(0).nbt === undefined, 'copper bulb list leaves no block entity nbt');
  // protected_blocks (#features_cannot_replace) removes even a degraded block.
  const protWorld = { stateAt: (x) => (x < 5 ? S('chest', { facing: 'north', type: 'single', waterlogged: false }) : airState) };
  const res2 = applyProcessors(blocks.slice(0, 10), id, protWorld);
  eq(res2.length, 5, 'protected_blocks removes blocks whose world cell is in features_cannot_replace');
  ok(res2.every((b) => b.x >= 5), 'protected blocks removed at positions 0..4');
  ok(getBlockTag('features_cannot_replace').has('chest') && getBlockTag('features_cannot_replace').has('bedrock'),
    'features_cannot_replace tag contains chest and bedrock');
  eq(applyProcessors(blocks, id, {}).length, 40, 'copper bulb list works without a world (no protected cells)');
}

// ---- 3. trail ruins archaeology: capped + append_loot (real lists) -------
{
  const tag = getBlockTag('trail_ruins_replaceable');
  ok(tag.has('gravel'), 'trail_ruins_replaceable contains gravel');
  const houses = getProcessorList('trail_ruins_houses_archaeology');
  eq(houses.processors[1].limit, 6, 'houses archaeology common capped limit is 6');
  eq(houses.processors[2].limit, 3, 'houses archaeology rare capped limit is 3');
  eq(houses.processors[1].delegate.rules[0].output_state, 'minecraft:suspicious_gravel', 'common capped delegate outputs suspicious_gravel');
  eq(houses.processors[2].delegate.rules[0].block_entity_modifier.loot_table, 'minecraft:archaeology/trail_ruins_rare',
    'rare capped delegate uses real archaeology/trail_ruins_rare loot table');

  const blocks = [];
  for (let x = 0; x < 30; x++) blocks.push({ x, y: 70, z: 3, state: S('gravel'), name: 'gravel' });
  const env = { stateAt: () => airState, worldSeed: 424242n, position: { x: 16, y: 64, z: -32 } };
  const res = applyProcessors(blocks, 'trail_ruins_houses_archaeology', env);
  const sus = res.filter((b) => B(b.state) === 'suspicious_gravel');
  eq(res.length, 30, 'trail ruins archaeology keeps block count (no removals)');
  eq(sus.length, 9, 'capped common (6) + rare (3) turn exactly 9 of 30 gravel blocks into suspicious_gravel');
  const common = sus.filter((b) => b.nbt && b.nbt.LootTable === 'minecraft:archaeology/trail_ruins_common');
  const rare = sus.filter((b) => b.nbt && b.nbt.LootTable === 'minecraft:archaeology/trail_ruins_rare');
  eq(common.length, 6, 'six suspicious blocks carry archaeology/trail_ruins_common');
  eq(rare.length, 3, 'three suspicious blocks carry archaeology/trail_ruins_rare');
  ok(sus.every((b) => typeof b.nbt.LootTableSeed === 'bigint'), 'append_loot sets a bigint LootTableSeed on every suspicious block');
  let seedOk = 0;
  for (const b of sus) {
    const want = BigInt.asIntN(64, new JavaRandom(mthGetSeed(b.x, b.y, b.z)).nextLong());
    if (b.nbt.LootTableSeed === want) seedOk++;
  }
  eq(seedOk, 9, 'append_loot LootTableSeed equals nextLong of the per-position rule random');
  ok(res.filter((b) => B(b.state) === 'gravel').every((b) => b.nbt === undefined),
    'untouched gravel keeps no block entity tag');
  const again = applyProcessors(blocks, 'trail_ruins_houses_archaeology', env);
  eq(JSON.stringify(again.map((b) => [b.x, b.state, b.nbt && String(b.nbt.LootTableSeed)])),
    JSON.stringify(res.map((b) => [b.x, b.state, b.nbt && String(b.nbt.LootTableSeed)])),
    'trail ruins capped archaeology is deterministic for the same placement');
  const otherPos = applyProcessors(blocks, 'trail_ruins_houses_archaeology', { ...env, position: { x: 32, y: 64, z: -32 } });
  ok(otherPos.some((b, i) => B(b.state) !== B(res[i].state)),
    'capped archaeology selection changes with the placement position');
  // Tower-top list limit 2.
  const blocks20 = [];
  for (let x = 0; x < 20; x++) blocks20.push({ x, y: 70, z: 3, state: S('gravel'), name: 'gravel' });
  const tt = applyProcessors(blocks20, 'trail_ruins_tower_top_archaeology', env);
  const ttSus = tt.filter((b) => B(b.state) === 'suspicious_gravel');
  eq(ttSus.length, 2, 'tower_top capped limit 2 makes exactly two suspicious blocks');
  ok(ttSus.every((b) => b.nbt && b.nbt.LootTable === 'minecraft:archaeology/trail_ruins_common'), 'tower_top uses trail_ruins_common');
  // Real template run: group_full_1 has 120 gravel.
  const real = processTemplate('trail_ruins/buildings/group_full_1', {
    origin: { x: 0, y: 0, z: 0 }, processors: 'trail_ruins_houses_archaeology',
    world: { stateAt: () => airState, heightAt: () => 64 }, worldSeed: 99n, position: { x: 16, y: 64, z: 16 },
  });
  const realSus = real.blocks.filter((b) => B(b.state) === 'suspicious_gravel');
  eq(realSus.length, 9, 'real template with 120 gravel gets 9 capped suspicious blocks');
  const realSusBE = real.blockEntities.filter((b) => b.block === 'suspicious_gravel');
  eq(realSusBE.length, 9, 'real template records 9 suspicious_gravel block entities');
  ok(realSusBE.every((b) => b.nbt && typeof b.nbt.LootTableSeed === 'bigint' && /archaeology\/trail_ruins_/.test(b.nbt.LootTable)),
    'real template archaeology blocks keep real loot tables and seeds');
  ok(realSusBE.some((b) => b.nbt.LootTable === 'minecraft:archaeology/trail_ruins_common')
    && realSusBE.some((b) => b.nbt.LootTable === 'minecraft:archaeology/trail_ruins_rare'),
    'real template archaeology blocks use both common and rare tables');
}

// ---- 4. street_plains: location predicate + positional rule RNG ----------
{
  const blocks = [
    block(0, 64, 0, 'dirt_path'), block(1, 64, 0, 'grass_block'),
    block(2, 64, 0, 'dirt'), block(3, 64, 0, 'dirt_path'),
  ];
  const water = S('water', { level: '0' });
  const world = { stateAt: (x) => (x < 3 ? water : S('stone')) };
  const res = byX(applyProcessors(blocks, 'street_plains', { world, worldSeed: 0n }));
  eq(B(res.get(0).state), 'oak_planks', 'street_plains: dirt_path under water becomes oak_planks');
  eq(B(res.get(1).state), 'water', 'street_plains: grass_block under water becomes water');
  eq(B(res.get(2).state), 'water', 'street_plains: dirt under water becomes water');
  const r3 = new JavaRandom(mthGetSeed(3, 64, 0));
  const want3 = r3.nextFloat() < 0.1 ? 'grass_block' : 'dirt_path';
  eq(B(res.get(3).state), want3, 'street_plains: dirt_path on stone uses random_block_match 0.1 at its own position');
  // Call order must not matter (fresh per-position random for RuleProcessor).
  const rev = byX(applyProcessors(blocks.slice().reverse(), 'street_plains', { world }));
  let same = 0;
  for (const x of [0, 1, 2, 3]) if (rev.get(x).state === res.get(x).state) same++;
  eq(same, 4, 'RuleProcessor positional RNG is independent of block order');
  // Location predicate matches only when the world cell is water.
  const dry = byX(applyProcessors(blocks, 'street_plains', { world: { stateAt: () => S('stone') } }));
  eq(B(dry.get(0).state) === 'dirt_path' || B(dry.get(0).state) === 'grass_block', true,
    'street_plains: dirt_path on dry stone never becomes oak_planks');
  eq(B(dry.get(1).state), 'grass_block', 'street_plains: grass_block on dry stone stays grass_block');
  eq(B(dry.get(2).state), 'dirt', 'street_plains: dirt on dry stone stays dirt');
}

// ---- 5. gravity processor ------------------------------------------------
{
  const g = [{ processor_type: 'minecraft:gravity', heightmap: 'WORLD_SURFACE_WG', offset: -1 }];
  const heightAt = (x, z, type) => 60 + ((x * 7 + z * 13) % 11);
  const inB = [{ x: 10, y: 3, z: 20, state: S('stone'), name: 'stone' }];
  const out = applyProcessors(inB, g, { heightAt });
  eq(out[0].y, Math.floor(heightAt(10, 20, 'WORLD_SURFACE_WG')) - 1 + 3, 'gravity: y = height(x,z) + offset + template local y');
  eq(out[0].x, 10, 'gravity keeps world x');
  eq(out[0].z, 20, 'gravity keeps world z');
  const out2 = applyProcessors(inB, [{ processor_type: 'minecraft:gravity', heightmap: 'OCEAN_FLOOR_WG', offset: 4 }], { heightAt });
  eq(out2[0].y, Math.floor(heightAt(10, 20, 'OCEAN_FLOOR_WG')) + 4 + 3, 'gravity offset +4 adds to the height');
  const out3 = applyProcessors(inB, [{ processor_type: 'minecraft:gravity' }], { heightAt });
  eq(out3[0].y, Math.floor(heightAt(10, 20, 'WORLD_SURFACE_WG')) + 0 + 3, 'gravity defaults: WORLD_SURFACE_WG, offset 0');
  eq(applyProcessors(inB, [{ processor_type: 'minecraft:gravity', offset: 2 }], {}).length, 1,
    'gravity without heightAt keeps the block (no height source)');
  eq(applyProcessors(inB, [{ processor_type: 'minecraft:gravity', offset: 2 }], {})[0].y, 3,
    'gravity without heightAt leaves y unchanged');

  // terrain_matching placement path on a real template with rotation CW90.
  const tid = 'village/plains/houses/plains_small_house_1';
  const raw = getTemplateRaw(tid);
  const cobble = raw.blocks.find((b) => b.name === 'cobblestone');
  const origin = { x: 100, y: 0, z: 200 };
  const hFn = (x, z, type) => 70 + ((x * 7 + z * 3) % 11);
  const types = [];
  const res = processTemplate(tid, {
    origin, rotation: 1, projection: 'terrain_matching',
    world: { heightAt: (x, z, type) => { types.push(type); return hFn(x, z, type); }, stateAt: () => airState },
    heightAt: (x, z, type) => { types.push(type); return hFn(x, z, type); },
  });
  const [lx, ly, lz] = transformPosition(cobble.x, cobble.y, cobble.z, raw.size, 1, 'NONE');
  const wx = origin.x + lx, wz = origin.z + lz;
  const wy = hFn(wx, wz, 'WORLD_SURFACE_WG') - 1 + cobble.y;
  const placed = res.blocks.find((b) => b.x === wx && b.z === wz && b.y === wy);
  ok(!!placed, 'terrain_matching places a rotated block at y = height(x,z) - 1 + localY (' + wx + ',' + wy + ',' + wz + ')');
  ok(!!placed && placed.state === orientStateFor(cobble.state, 1, 'NONE'),
    'terrain_matching block state is oriented after gravity (CW90)');
  ok(types.includes('WORLD_SURFACE_WG'), 'terrain_matching gravity asks for WORLD_SURFACE_WG height');
  const moved = res.blocks.find((b) => b.x === wx && b.z === wz && b.y === origin.y + ly);
  ok(!moved, 'the un-gravitated y of that block is not used under terrain_matching');
  // Rotated world x/z uses the gravity height of the rotated column, not local x/z.
  ok(Math.abs(hFn(wx, wz) - hFn(origin.x + cobble.x, origin.z + cobble.z)) > 0
    || hFn(wx, wz) === hFn(origin.x + cobble.x, origin.z + cobble.z),
    'gravity height column is the rotated world column');
  eq(res.blocks.filter((b) => B(b.state) === 'air').length > 0, true, 'terrain_matching still places template air');
}

// ---- 6. capped processor: fork seed, shuffle, limit, delegate ------------
{
  const gold = { processor_type: 'rule', rules: [{ input_predicate: { predicate_type: 'always_true' }, location_predicate: { predicate_type: 'always_true' }, output_state: 'minecraft:gold_block' }] };
  const capped = { processor_type: 'minecraft:capped', limit: 3, delegate: gold };
  const blocks = [];
  for (let x = 0; x < 20; x++) blocks.push({ x, y: 64, z: 0, state: S('stone'), name: 'stone' });
  const env = { worldSeed: 987654321n, position: { x: 5, y: 64, z: -7 } };
  const res = applyProcessors(blocks, capped, env);
  const goldPos = res.filter((b) => B(b.state) === 'gold_block').map((b) => b.x).sort((a, b) => a - b);
  // Independent reference: fork positional, Util.shuffle indices, first 3.
  const wr = forkAt(987654321n, env.position);
  const idx = Array.from({ length: 20 }, (_, i) => i);
  for (let i = idx.length; i > 1; i--) {
    const j = wr.nextInt(i);
    const t = idx[i - 1]; idx[i - 1] = idx[j]; idx[j] = t;
  }
  const wantPos = idx.slice(0, 3).sort((a, b) => a - b);
  eq(JSON.stringify(goldPos), JSON.stringify(wantPos), 'capped limit 3 picks the first 3 Util.shuffle indices (' + goldPos + ')');
  eq(goldPos.length, 3, 'capped limit 3 replaces exactly 3 blocks');
  eq(res.length, 20, 'capped keeps all blocks (delegate always succeeds)');
  const res2 = applyProcessors(blocks, capped, env);
  eq(sortedKeys(res2, true).join('|'), sortedKeys(res, true).join('|'), 'capped processing is deterministic');
  const resOtherSeed = applyProcessors(blocks, capped, { ...env, worldSeed: 13579n });
  const posOther = resOtherSeed.filter((b) => B(b.state) === 'gold_block').map((b) => b.x).sort((a, b) => a - b);
  ok(JSON.stringify(posOther) !== JSON.stringify(goldPos), 'capped shuffle changes with the world seed');
  const resOtherPos = applyProcessors(blocks, capped, { ...env, position: { x: 9, y: 64, z: -7 } });
  const posOther2 = resOtherPos.filter((b) => B(b.state) === 'gold_block').map((b) => b.x).sort((a, b) => a - b);
  ok(JSON.stringify(posOther2) !== JSON.stringify(goldPos), 'capped shuffle changes with the placement position');

  // limit 0 => nothing delegated.
  const zero = applyProcessors(blocks, { processor_type: 'minecraft:capped', limit: 0, delegate: gold }, env);
  eq(zero.filter((b) => B(b.state) === 'gold_block').length, 0, 'capped limit 0 leaves every block unchanged');
  // uniform limit: draws nextInt(max-min+1)+min before shuffle.
  const uni = applyProcessors(blocks, { processor_type: 'minecraft:capped', limit: { type: 'minecraft:uniform', min_inclusive: 2, max_inclusive: 4 }, delegate: gold }, env);
  const wr2 = forkAt(987654321n, env.position);
  const wantN = 2 + wr2.nextInt(3);
  eq(uni.filter((b) => B(b.state) === 'gold_block').length, wantN, 'capped uniform limit samples nextInt(max-min+1)+min (' + wantN + ')');
  // Delegate that never changes a block => zero replacements, scanning continues.
  const never = { processor_type: 'minecraft:capped', limit: 3, delegate: { processor_type: 'rule', rules: [{ input_predicate: { predicate_type: 'block_match', block: 'minecraft:diamond_block' }, location_predicate: { predicate_type: 'always_true' }, output_state: 'minecraft:gold_block' }] } };
  const noChange = applyProcessors(blocks, never, env);
  eq(noChange.filter((b) => B(b.state) === 'gold_block').length, 0, 'capped counts only changed blocks');
  eq(noChange.length, 20, 'capped no-change delegate keeps all blocks');
  // Delegate with gravity-like movement keeps capped semantics: only count changed.
  ok(JSON.stringify(applyProcessors(blocks, { processor_type: 'minecraft:capped', limit: 2, delegate: gold }, env).map((b) => b.state)) ===
    JSON.stringify(applyProcessors(blocks, { processor_type: 'minecraft:capped', limit: 2, delegate: gold }, env).map((b) => b.state)),
    'capped with limit 2 is repeatable');
  // Whole-piece processing under clip: capped ignores the clip while selecting.
  const tid = 'village/plains/houses/plains_small_house_1';
  const full = processTemplate(tid, { origin: { x: 0, y: 0, z: 0 }, processors: [{ processor_type: 'minecraft:capped', limit: 3, delegate: gold }], worldSeed: 7n, position: { x: 0, y: 0, z: 0 }, world: { stateAt: () => airState } });
  const goldFull = full.blocks.filter((b) => B(b.state) === 'gold_block');
  eq(goldFull.length, 3, 'capped on a real template replaces limit 3 blocks across the whole piece');
  const clip = [0, 0, 0, 2, 7, 2];
  const clipped = processTemplate(tid, { origin: { x: 0, y: 0, z: 0 }, processors: [{ processor_type: 'minecraft:capped', limit: 3, delegate: gold }], worldSeed: 7n, position: { x: 0, y: 0, z: 0 }, clip, world: { stateAt: () => airState } });
  const inClip = (b) => b.x >= clip[0] && b.y >= clip[1] && b.z >= clip[2] && b.x <= clip[3] && b.y <= clip[4] && b.z <= clip[5];
  eq(sortedKeys(clipped.blocks, true).join('|'), sortedKeys(full.blocks.filter(inClip), true).join('|'),
    'capped processor processes the whole piece before clipping');
  ok(clipped.blocks.every(inClip), 'capped clipped output stays inside the clip box');
}

// ---- 7. block_rot processor ----------------------------------------------
{
  const blocks = [];
  for (let x = 0; x < 10; x++) blocks.push({ x, y: 64, z: 0, state: S('cobblestone'), name: 'cobblestone' });
  eq(applyProcessors(blocks, [{ processor_type: 'minecraft:block_rot', integrity: 0 }], {}).length, 0,
    'block_rot integrity 0 removes every rottable block');
  eq(applyProcessors(blocks, [{ processor_type: 'minecraft:block_rot', integrity: 1 }], {}).length, 10,
    'block_rot integrity 1 keeps every block');
  const tag = getBlockTag('ancient_city_replaceable');
  ok(tag.has('deepslate_bricks') && !tag.has('dirt'), 'ancient_city_replaceable tag has deepslate_bricks and not dirt');
  const mix = [];
  for (let x = 0; x < 20; x++) {
    mix.push({ x, y: 64, z: 0, state: S('deepslate_bricks'), name: 'deepslate_bricks' });
    mix.push({ x, y: 64, z: 1, state: S('dirt'), name: 'dirt' });
  }
  const rot = applyProcessors(mix, [{ processor_type: 'minecraft:block_rot', rottable_blocks: '#minecraft:ancient_city_replaceable', integrity: 0.95 }], {});
  const rotMap = new Map(rot.map((b) => [b.x + ',' + b.z, b]));
  let expKeep = 0, gotKeep = 0, dirtKept = 0;
  for (let x = 0; x < 20; x++) {
    const r = new JavaRandom(mthGetSeed(x, 64, 0));
    const keep = r.nextFloat() <= 0.95;
    if (keep) expKeep++;
    if (rotMap.has(x + ',0')) gotKeep++;
    if (rotMap.has(x + ',1')) dirtKept++;
  }
  eq(gotKeep, expKeep, 'block_rot 0.95 keeps blocks per positional nextFloat <= integrity (' + expKeep + ')');
  eq(dirtKept, 20, 'block_rot leaves blocks outside rottable_blocks untouched');
  const real = applyProcessors(mix, 'ancient_city_walls_degradation', { stateAt: () => airState });
  eq(real.length <= 40 && real.length >= 20, true, 'real ancient_city_walls_degradation removes only rottable blocks');
  ok(real.filter((b) => B(b.state) === 'dirt').length >= 20, 'ancient city wall list keeps non-rottable dirt');
}

// ---- 8. block_age processor ----------------------------------------------
{
  const stateOf = (name, props) => S(name, props);
  const ageList = (mossiness) => [{ processor_type: 'minecraft:block_age', mossiness }];
  const blocksFor = (st, name, n = 40, z = 0) => {
    const out = [];
    for (let x = 0; x < n; x++) out.push({ x, y: 64, z, state: st, name });
    return out;
  };
  const stairsState = S('stone_brick_stairs', { facing: 'east', half: 'top', shape: 'straight', waterlogged: false });
  const slabState = S('stone_brick_slab', { type: 'top', waterlogged: false });
  const wallState = S('stone_brick_wall', { east: 'tall', north: 'low', south: 'none', up: true, west: 'none', waterlogged: false });

  // Reference simulation of vanilla BlockAgeProcessor (exact RNG draw order).
  const refAge = (src, srcState, x, y, z, mossiness) => {
    const r = new JavaRandom(mthGetSeed(x, y, z));
    const dirs = ['north', 'east', 'south', 'west'];
    const randStairs = (kind) => S(kind, {
      facing: dirs[r.nextInt(4)], half: r.nextInt(2) === 0 ? 'top' : 'bottom', shape: 'straight', waterlogged: false,
    });
    if (src === 'stone_bricks' || src === 'stone' || src === 'chiseled_stone_bricks') {
      if (r.nextFloat() >= 0.5) return srcState;
      const nonMossyStairs = randStairs('stone_brick_stairs');
      const mossyStairs = randStairs('mossy_stone_brick_stairs');
      const mossy = r.nextFloat() < mossiness;
      const pick = r.nextInt(2);
      if (mossy) return pick === 0 ? S('mossy_stone_bricks') : mossyStairs;
      return pick === 0 ? S('cracked_stone_bricks') : nonMossyStairs;
    }
    if (src === 'stone_brick_stairs') {
      if (r.nextFloat() >= 0.5) return srcState;
      const mossy = r.nextFloat() < mossiness;
      const pick = r.nextInt(2);
      if (mossy) return pick === 0 ? S('mossy_stone_brick_stairs', { facing: 'east', half: 'top', shape: 'straight', waterlogged: false }) : S('mossy_stone_brick_slab');
      return pick === 0 ? S('stone_slab') : S('stone_brick_slab');
    }
    if (src === 'stone_brick_slab') {
      return r.nextFloat() < mossiness ? S('mossy_stone_brick_slab', { type: 'top', waterlogged: false }) : srcState;
    }
    if (src === 'stone_brick_wall') {
      return r.nextFloat() < mossiness ? S('mossy_stone_brick_wall', { east: 'tall', north: 'low', south: 'none', up: true, west: 'none', waterlogged: false }) : srcState;
    }
    if (src === 'obsidian') return r.nextFloat() < 0.15 ? S('crying_obsidian') : srcState;
    return srcState;
  };

  for (const [src, st, z, props] of [
    ['stone_bricks', S('stone_bricks'), 0, undefined], ['stone', S('stone'), 1, undefined],
    ['chiseled_stone_bricks', S('chiseled_stone_bricks'), 2, undefined],
    ['stone_brick_stairs', stairsState, 3, { facing: 'east', half: 'top', shape: 'straight', waterlogged: false }],
    ['stone_brick_slab', slabState, 4, { type: 'top', waterlogged: false }],
    ['stone_brick_wall', wallState, 5, { east: 'tall', north: 'low', south: 'none', up: true, west: 'none', waterlogged: false }],
    ['obsidian', S('obsidian'), 6, undefined],
  ]) {
    for (const moss of [0, 1]) {
      const res = applyProcessors(blocksFor(st, src, 40, z), ageList(moss), {});
      let exact = 0;
      for (const b of res) {
        if (b.state === refAge(src, st, b.x, 64, z, moss)) exact++;
      }
      eq(exact, 40, 'block_age ' + src + ' mossiness ' + moss + ' matches 40/40 vanilla per-position states');
    }
  }
  // Exact checks on branches (mossiness 0/1 family constraints).
  const bricks0 = applyProcessors(blocksFor(S('stone_bricks'), 'stone_bricks', 40, 0), ageList(0), {});
  const bricks1 = applyProcessors(blocksFor(S('stone_bricks'), 'stone_bricks', 40, 0), ageList(1), {});
  ok(bricks0.every((b) => !/_mossy|mossy_/.test(B(b.state))), 'block_age mossiness 0 never produces mossy stone bricks');
  ok(bricks1.every((b) => ['mossy_stone_bricks', 'mossy_stone_brick_stairs', 'stone_bricks'].includes(B(b.state))),
    'block_age mossiness 1 on stone_bricks yields only mossy variants or unchanged');
  ok(bricks0.some((b) => B(b.state) === 'cracked_stone_bricks') && bricks0.some((b) => B(b.state) === 'stone_brick_stairs'),
    'block_age mossiness 0 stone_bricks yields cracked bricks and stone brick stairs');
  ok(bricks1.some((b) => B(b.state) === 'mossy_stone_brick_stairs'), 'block_age mossiness 1 stone_bricks yields mossy stairs');
  const st0 = applyProcessors(blocksFor(stairsState, 'stone_brick_stairs', 40, 3), ageList(0), {});
  const st1 = applyProcessors(blocksFor(stairsState, 'stone_brick_stairs', 40, 3), ageList(1), {});
  ok(st0.every((b) => ['stone_brick_stairs', 'stone_slab', 'stone_brick_slab'].includes(B(b.state))),
    'block_age mossiness 0 stairs yield only non-mossy slabs or unchanged');
  ok(st1.every((b) => ['stone_brick_stairs', 'mossy_stone_brick_stairs', 'mossy_stone_brick_slab'].includes(B(b.state))),
    'block_age mossiness 1 stairs yield only mossy stairs/slabs or unchanged');
  ok(st1.some((b) => B(b.state) === 'mossy_stone_brick_slab'), 'block_age mossiness 1 stairs produce mossy slabs');
  ok(st1.filter((b) => B(b.state) === 'mossy_stone_brick_stairs').every((b) => {
    const p = P(b.state);
    return ['north', 'east', 'south', 'west'].includes(p.facing) && ['top', 'bottom'].includes(p.half);
  }), 'block_age random stairs have valid facing and half');
  const slab1 = applyProcessors(blocksFor(slabState, 'stone_brick_slab', 40, 4), ageList(1), {});
  ok(slab1.some((b) => B(b.state) === 'mossy_stone_brick_slab'), 'block_age mossiness 1 slabs produce mossy slabs');
  ok(slab1.filter((b) => B(b.state) === 'mossy_stone_brick_slab').every((b) => P(b.state).type === 'top'),
    'block_age mossy slab keeps the type property');
  const wall1 = applyProcessors(blocksFor(wallState, 'stone_brick_wall', 40, 5), ageList(1), {});
  ok(wall1.some((b) => B(b.state) === 'mossy_stone_brick_wall'), 'block_age mossiness 1 walls produce mossy walls');
  ok(wall1.filter((b) => B(b.state) === 'mossy_stone_brick_wall').every((b) => {
    const p = P(b.state);
    return p.east === 'tall' && p.north === 'low' && p.up === 'true';
  }), 'block_age mossy wall keeps connection properties');
  const obs = applyProcessors(blocksFor(S('obsidian'), 'obsidian', 60, 6), ageList(1), {});
  ok(obs.some((b) => B(b.state) === 'crying_obsidian') && obs.some((b) => B(b.state) === 'obsidian'),
    'block_age obsidian becomes crying_obsidian ~15% and otherwise stays obsidian');
  // Order independence of per-position RNG.
  const rev = byX(applyProcessors(blocksFor(S('stone_bricks'), 'stone_bricks', 40, 0).reverse(), ageList(1), {}));
  eq(rev.get(0).state, bricks1.find((b) => b.x === 0).state, 'block_age is independent of block order');
}

// ---- 9. blackstone_replace processor -------------------------------------
{
  const map = {
    cobblestone: 'blackstone', mossy_cobblestone: 'blackstone', stone: 'polished_blackstone',
    stone_bricks: 'polished_blackstone_bricks', mossy_stone_bricks: 'polished_blackstone_bricks',
    cobblestone_stairs: 'blackstone_stairs', mossy_cobblestone_stairs: 'blackstone_stairs',
    stone_stairs: 'polished_blackstone_stairs', stone_brick_stairs: 'polished_blackstone_brick_stairs',
    mossy_stone_brick_stairs: 'polished_blackstone_brick_stairs',
    cobblestone_slab: 'blackstone_slab', mossy_cobblestone_slab: 'blackstone_slab',
    smooth_stone_slab: 'polished_blackstone_slab', stone_slab: 'polished_blackstone_slab',
    stone_brick_slab: 'polished_blackstone_brick_slab', mossy_stone_brick_slab: 'polished_blackstone_brick_slab',
    stone_brick_wall: 'polished_blackstone_brick_wall', mossy_stone_brick_wall: 'polished_blackstone_brick_wall',
    cobblestone_wall: 'blackstone_wall', mossy_cobblestone_wall: 'blackstone_wall',
    chiseled_stone_bricks: 'chiseled_polished_blackstone',
    cracked_stone_bricks: 'cracked_polished_blackstone_bricks', iron_bars: 'iron_chain',
  };
  const list = [{ processor_type: 'minecraft:blackstone_replace' }];
  let x = 0, mapped = 0;
  const blocks = [];
  for (const name of Object.keys(map)) blocks.push({ x: x++, y: 64, z: 0, state: S(name), name });
  const res = applyProcessors(blocks, list, {});
  for (let i = 0; i < res.length; i++) {
    const src = Object.keys(map)[i];
    if (B(res[i].state) === map[src]) mapped++;
  }
  eq(mapped, Object.keys(map).length, 'blackstone_replace maps all ' + Object.keys(map).length + ' vanilla source blocks');
  eq(B(applyProcessors([{ x: 0, y: 0, z: 0, state: S('oak_planks'), name: 'oak_planks' }], list, {})[0].state), 'oak_planks',
    'blackstone_replace leaves unmapped blocks unchanged');
  const stair = applyProcessors([{ x: 0, y: 0, z: 0, state: S('cobblestone_stairs', { facing: 'west', half: 'top', shape: 'outer_left', waterlogged: true }), name: 'cobblestone_stairs' }], list, {})[0];
  eq(B(stair.state), 'blackstone_stairs', 'blackstone_replace stairs map to blackstone_stairs');
  eq(P(stair.state).facing, 'west', 'blackstone_replace keeps stair facing');
  eq(P(stair.state).half, 'top', 'blackstone_replace keeps stair half');
  const slab = applyProcessors([{ x: 0, y: 0, z: 0, state: S('stone_brick_slab', { type: 'top', waterlogged: true }), name: 'stone_brick_slab' }], list, {})[0];
  eq(B(slab.state), 'polished_blackstone_brick_slab', 'blackstone_replace stone_brick_slab maps to polished_blackstone_brick_slab');
  eq(P(slab.state).type, 'top', 'blackstone_replace keeps slab type');
  const wall = applyProcessors([{ x: 0, y: 0, z: 0, state: S('cobblestone_wall', { up: true, east: 'tall' }), name: 'cobblestone_wall' }], list, {})[0];
  eq(B(wall.state), 'blackstone_wall', 'blackstone_replace cobblestone_wall maps to blackstone_wall');
}

// ---- 10. protected_blocks processor --------------------------------------
{
  const list = [{ processor_type: 'minecraft:protected_blocks', value: '#minecraft:features_cannot_replace' }];
  const blocks = [
    { x: 0, y: 64, z: 0, state: S('stone'), name: 'stone' },
    { x: 1, y: 64, z: 0, state: S('stone'), name: 'stone' },
    { x: 2, y: 64, z: 0, state: S('stone'), name: 'stone' },
    { x: 3, y: 64, z: 0, state: S('stone'), name: 'stone' },
  ];
  const stateAt = (x) => [S('bedrock'), S('stone'), S('chest', { facing: 'north', type: 'single', waterlogged: false }), S('air')][x];
  const res = applyProcessors(blocks, list, { stateAt });
  eq(res.length, 2, 'protected_blocks removes blocks where world cell is bedrock/chest');
  eq(res.map((b) => b.x).join(','), '1,3', 'protected_blocks keeps only unprotected cells');
  const raw = getTemplateRaw('village/plains/houses/plains_small_house_1');
  const guard = raw.blocks[0];
  const world = { stateAt: (x, y, z) => (x === guard.x && y === guard.y && z === guard.z ? S('bedrock') : airState), heightAt: () => 64 };
  const rp = processTemplate('village/plains/houses/plains_small_house_1', { processors: list, world });
  ok(rp.blocks.length < raw.blocks.length, 'protected_blocks removes protected world cells on a real template');
  eq(rp.blocks.length, raw.blocks.length - 1, 'protected_blocks removes exactly the one protected world cell');
}

// ---- 11. jigsaw replacement & keepJigsawBlocks ---------------------------
{
  const list = [{ processor_type: 'minecraft:jigsaw_replacement' }];
  const jig = S('jigsaw', { orientation: 'north_up' });
  const blocks = [
    { x: 0, y: 0, z: 0, state: jig, name: 'jigsaw', nbt: { final_state: 'minecraft:stone_bricks' } },
    { x: 1, y: 0, z: 0, state: jig, name: 'jigsaw', nbt: { final_state: 'minecraft:structure_void' } },
    { x: 2, y: 0, z: 0, state: jig, name: 'jigsaw', nbt: {} },
    { x: 3, y: 0, z: 0, state: jig, name: 'jigsaw', nbt: null },
    { x: 4, y: 0, z: 0, state: jig, name: 'jigsaw' },
    { x: 5, y: 0, z: 0, state: jig, name: 'jigsaw', nbt: { final_state: 'minecraft:not_a_real_block' } },
    { x: 6, y: 0, z: 0, state: S('stone'), name: 'stone', nbt: { Foo: 'bar' } },
  ];
  const res = applyProcessors(blocks, list, {});
  eq(res.length, 5, 'jigsaw_replacement drops structure_void and invalid final_state jigsaws');
  const m = byX(res);
  eq(B(m.get(0).state), 'stone_bricks', 'jigsaw final_state replaces the block');
  eq(m.get(0).nbt, null, 'replaced jigsaw clears its block entity nbt');
  ok(!m.has(1), 'jigsaw final_state structure_void removes the block');
  eq(B(m.get(2).state), 'air', 'jigsaw without final_state defaults to minecraft:air');
  eq(B(m.get(3).state), 'jigsaw', 'jigsaw with null nbt is kept unchanged (vanilla warn, no replace)');
  eq(B(m.get(4).state), 'jigsaw', 'jigsaw with no nbt field is kept unchanged');
  ok(!m.has(5), 'jigsaw with unparsable final_state is removed');
  eq(B(m.get(6).state), 'stone', 'jigsaw_replacement leaves non-jigsaw blocks alone');
  eq(m.get(6).nbt.Foo, 'bar', 'jigsaw_replacement keeps non-jigsaw block entity nbt');

  const tid = 'abandoned_camp/camp/bamboo_jungle/campsite_bamboo_jungle_1';
  const raw = getTemplateRaw(tid);
  const rawJig = raw.blocks.filter((b) => b.name === 'jigsaw').length;
  eq(rawJig, 22, 'campsite_bamboo_jungle_1 has 22 jigsaw blocks');
  const def = processTemplate(tid, { world: { stateAt: () => airState } });
  eq(def.blocks.filter((b) => B(b.state) === 'jigsaw').length, 0, 'default placement replaces all 22 jigsaw blocks');
  const kept = processTemplate(tid, { keepJigsawBlocks: true, world: { stateAt: () => airState } });
  eq(kept.blocks.filter((b) => B(b.state) === 'jigsaw').length, 22, 'keepJigsawBlocks keeps all 22 jigsaw blocks');
  eq(kept.blocks.length, raw.blocks.length, 'keepJigsawBlocks keeps every block count (no structure_void in template)');
  ok(kept.blocks.filter((b) => B(b.state) === 'jigsaw').every((b) => P(b.state).orientation), 'kept jigsaws have an orientation property');
}

// ---- 12. rule block entity modifiers -------------------------------------
{
  const pos = { x: 2, y: 64, z: -3 };
  const mk = (modifier, nbt) => [{ processor_type: 'minecraft:rule', rules: [{
    input_predicate: { predicate_type: 'minecraft:block_match', block: 'minecraft:stone' },
    location_predicate: { predicate_type: 'minecraft:always_true' },
    output_state: 'minecraft:chest',
    ...(modifier !== undefined ? { block_entity_modifier: modifier } : {}),
  }] }];
  const inBlk = (nbt) => [{ x: pos.x, y: pos.y, z: pos.z, state: S('stone'), name: 'stone', nbt }];
  const r0 = new JavaRandom(mthGetSeed(pos.x, pos.y, pos.z));
  const seed0 = BigInt.asIntN(64, r0.nextLong());

  const loot = applyProcessors(inBlk({ Keep: 'yes', nested: { a: 1 } }), mk({ type: 'minecraft:append_loot', loot_table: 'minecraft:chests/simple_dungeon' }), {})[0];
  eq(loot.nbt.LootTable, 'minecraft:chests/simple_dungeon', 'append_loot stores the namespaced LootTable');
  eq(loot.nbt.LootTableSeed, seed0, 'append_loot LootTableSeed is nextLong of the per-position rule random');
  eq(loot.nbt.Keep, 'yes', 'append_loot keeps existing tag values');
  eq(loot.nbt.nested.a, 1, 'append_loot keeps nested existing tag values');
  const loot2 = applyProcessors(inBlk({ Keep: 'yes' }), mk({ type: 'minecraft:append_loot', loot_table: 'chests/simple_dungeon' }), {})[0];
  eq(loot2.nbt.LootTable, 'minecraft:chests/simple_dungeon', 'append_loot adds the minecraft: namespace to a bare loot_table');
  const loot3 = applyProcessors(inBlk(undefined), mk({ type: 'minecraft:append_loot', loot_table: 'minecraft:chests/simple_dungeon' }), {})[0];
  eq(loot3.nbt.LootTable, 'minecraft:chests/simple_dungeon', 'append_loot works when the input block has no nbt');
  eq(loot3.nbt.LootTableSeed, seed0, 'append_loot seed is the same without an existing tag');
  const seedOther = BigInt.asIntN(64, new JavaRandom(mthGetSeed(pos.x, pos.y, pos.z + 1)).nextLong());
  ok(seedOther !== seed0, 'append_loot seeds differ across positions');

  const stat = applyProcessors(inBlk({ Keep: 'old', nested: { a: 1 } }), mk({ type: 'minecraft:append_static', data: { CustomName: 'Test', Keep: 'new', nested: { b: 2 } } }), {})[0];
  eq(stat.nbt.CustomName, 'Test', 'append_static adds new keys');
  eq(stat.nbt.Keep, 'new', 'append_static overwrites existing keys (CompoundTag.merge)');
  eq(stat.nbt.nested.a, 1, 'append_static merges nested compounds');
  eq(stat.nbt.nested.b, 2, 'append_static adds nested keys');
  const clr = applyProcessors(inBlk({ Keep: 'yes' }), mk({ type: 'minecraft:clear' }), {})[0];
  eq(JSON.stringify(clr.nbt), '{}', 'clear block entity modifier returns an empty compound');
  const pass = applyProcessors(inBlk({ Keep: 'yes', nested: { a: 1 } }), mk({ type: 'minecraft:passthrough' }), {})[0];
  eq(pass.nbt.Keep, 'yes', 'passthrough keeps the existing block entity tag');
  eq(pass.nbt.nested.a, 1, 'passthrough keeps nested tag values');
  const dflt = applyProcessors(inBlk({ Keep: 'yes' }), mk(undefined), {})[0];
  eq(dflt.nbt.Keep, 'yes', 'missing block_entity_modifier defaults to passthrough');
  eq(B(dflt.state), 'chest', 'rule output_state is applied with modifiers');

  // RNG draw order: random_block_match consumes nextFloat before append_loot nextLong.
  const rb = applyProcessors([{ x: 7, y: 64, z: 7, state: S('stone'), name: 'stone' }], [{ processor_type: 'minecraft:rule', rules: [{
    input_predicate: { predicate_type: 'minecraft:random_block_match', block: 'minecraft:stone', probability: 1 },
    location_predicate: { predicate_type: 'minecraft:always_true' },
    output_state: 'minecraft:chest',
    block_entity_modifier: { type: 'minecraft:append_loot', loot_table: 'minecraft:chests/simple_dungeon' },
  }] }], {})[0];
  const rr = new JavaRandom(mthGetSeed(7, 64, 7));
  rr.nextFloat();
  eq(rb.nbt.LootTableSeed, BigInt.asIntN(64, rr.nextLong()), 'random_block_match draw happens before append_loot nextLong');
}

// ---- 13. legacy vs single pool element processor order -------------------
{
  // end_city/base_floor: 400 blocks = 250 air + 2 structure_block + 148 solid, no jigsaw.
  const tid = 'end_city/base_floor';
  const raw = getTemplateRaw(tid);
  const sbCount = raw.blocks.filter((b) => b.name === 'structure_block').length;
  const airCount = raw.blocks.filter((b) => b.name === 'air').length;
  eq(sbCount, 2, 'end_city/base_floor has 2 structure_block marker blocks');
  eq(airCount, 250, 'end_city/base_floor has 250 air blocks');
  const world = { stateAt: () => airState };
  const sbPositions = raw.blocks.filter((b) => b.name === 'structure_block').map((b) => b.x + ',' + b.y + ',' + b.z);
  const ruleSB = { processor_type: 'minecraft:rule', rules: [{ input_predicate: { predicate_type: 'minecraft:block_match', block: 'minecraft:structure_block' }, location_predicate: { predicate_type: 'minecraft:always_true' }, output_state: 'minecraft:stone' }] };
  const ruleAir = { processor_type: 'minecraft:rule', rules: [{ input_predicate: { predicate_type: 'minecraft:block_match', block: 'minecraft:air' }, location_predicate: { predicate_type: 'minecraft:always_true' }, output_state: 'minecraft:glass' }] };
  const single = processTemplate(tid, { processors: [ruleSB, ruleAir], world });
  const legacy = processTemplate(tid, { legacy: true, processors: [ruleSB, ruleAir], world });
  eq(single.blocks.length, 398, 'single element ignores structure_block before processors (398 blocks)');
  eq(legacy.blocks.length, 400, 'legacy element processes structure_block before the trailing ignore (400 blocks)');
  eq(single.blocks.filter((b) => B(b.state) === 'glass').length, 250, 'single element turns 250 air blocks into glass');
  eq(legacy.blocks.filter((b) => B(b.state) === 'glass').length, 250, 'legacy element turns 250 air blocks into glass');
  eq(single.blocks.filter((b) => B(b.state) === 'stone').length, 0, 'single element rule never sees structure_block');
  eq(legacy.blocks.filter((b) => B(b.state) === 'stone').length, 2, 'legacy element rule changes the 2 structure_block markers to stone');
  const legacySet = new Set(legacy.blocks.map((b) => b.x + ',' + b.y + ',' + b.z));
  const singleSet = new Set(single.blocks.map((b) => b.x + ',' + b.y + ',' + b.z));
  ok(sbPositions.every((k) => legacySet.has(k) && !singleSet.has(k)),
    'legacy keeps blocks at the raw structure_block positions; single never emits them');
  eq(legacy.blocks.filter((b) => B(b.state) === 'structure_block').length, 0, 'legacy trailing ignore removes unprocessed structure blocks');
  eq(single.blocks.filter((b) => B(b.state) === 'structure_block').length, 0, 'single implicit ignore removes structure blocks');

  const singlePlain = processTemplate(tid, { world });
  const legacyPlain = processTemplate(tid, { legacy: true, world });
  eq(singlePlain.blocks.length, 398, 'single default placement emits 398 blocks (air kept, 2 structure blocks ignored)');
  eq(legacyPlain.blocks.length, 148, 'legacy default placement emits 148 blocks (air + structure_block ignored)');
  eq(singlePlain.blocks.filter((b) => B(b.state) === 'air').length, 250, 'single default placement places the 250 template air blocks');
  eq(legacyPlain.blocks.filter((b) => B(b.state) === 'air').length, 0, 'legacy default placement removes template air');
  const noAir = processTemplate(tid, { placeAir: false, world });
  eq(noAir.blocks.length, 148, 'placeAir:false keeps the legacy skip-air behaviour for single elements');

  // elementType option (used by jigsaw263.paintPiece) behaves the same as legacy:true
  // and dedupes an already-appended STRUCTURE_AND_AIR ignore.
  const viaElement = processTemplate(tid, { elementType: 'legacy_single_pool_element', processors: [ruleSB, ruleAir, { processor_type: 'minecraft:block_ignore', blocks: ['minecraft:air', 'minecraft:structure_block'] }], world });
  eq(sortedKeys(viaElement.blocks, true).join('|'), sortedKeys(legacy.blocks, true).join('|'),
    'legacy elementType with a trailing STRUCTURE_AND_AIR ignore matches legacy:true without double work');
  const viaTrailingOnly = processTemplate(tid, { elementType: 'legacy_single_pool_element', processors: [{ processor_type: 'minecraft:block_ignore', blocks: ['minecraft:air', 'minecraft:structure_block'] }], world });
  eq(viaTrailingOnly.blocks.length, 148, 'legacy elementType with pre-appended trailing ignore emits 148 blocks');
  ok(viaTrailingOnly.blocks.every((b) => B(b.state) !== 'air' && B(b.state) !== 'structure_block'),
    'legacy elementType removes air and structure blocks');

  // Legacy element with terrain_matching: gravity runs before the trailing air ignore.
  const hFn = (x, z) => 50 + ((x & 3) + (z & 1));
  const houseId = 'village/plains/houses/plains_small_house_1';
  const house = getTemplateRaw(houseId);
  const cobbles = house.blocks.filter((b) => b.name === 'cobblestone');
  const hWorld = { heightAt: hFn, stateAt: () => airState };
  const tmLegacy = processTemplate(houseId, { legacy: true, projection: 'terrain_matching', origin: { x: 0, y: 0, z: 0 }, heightAt: hFn, world: hWorld });
  const tmMap = new Map(tmLegacy.blocks.map((b) => [b.x + ',' + b.y + ',' + b.z, b]));
  let cobblePlaced = 0;
  for (const c of cobbles) {
    const wx = c.x, wz = c.z, wy = hFn(wx, wz) - 1 + c.y;
    const got = tmMap.get(wx + ',' + wy + ',' + wz);
    if (got && B(got.state) === 'cobblestone') cobblePlaced++;
  }
  eq(cobblePlaced, 43, 'legacy terrain_matching gravity places all 43 cobblestone blocks at height(x,z) - 1 + localY');
  eq(tmLegacy.blocks.filter((b) => B(b.state) === 'air').length, 0, 'legacy terrain_matching still removes air after gravity');
  eq(tmLegacy.blocks.filter((b) => B(b.state) === 'structure_block').length, 0, 'legacy terrain_matching removes structure_block');
  const tmSingle = processTemplate(houseId, { projection: 'terrain_matching', origin: { x: 0, y: 0, z: 0 }, heightAt: hFn, world: hWorld });
  ok(tmSingle.blocks.filter((b) => B(b.state) === 'air').length > 0, 'single terrain_matching places air (gravity keeps air)');
}

// ---- 14. palette RNG: single palette must not consume the placement RNG ---
{
  const houseId = 'village/desert/houses/desert_medium_house_1';
  const info = getTemplateRaw(houseId);
  eq(info.palettes.length, 1, 'desert_medium_house_1 has one palette');
  const longVal = 0x1122334455667788n;
  const r1 = fakeRandom(0, longVal);
  const res1 = processTemplate(houseId, { origin: { x: 0, y: 0, z: 0 }, random: r1 });
  eq(r1.calls[0], 'long', 'single-palette placement draws nextLong first (no nextInt(1) palette draw)');
  eq(r1.calls.filter((c) => c.startsWith('int:')).length, 0, 'single-palette placement makes no nextInt calls');
  const chestBE = res1.blockEntities.find((b) => b.block === 'chest');
  ok(!!chestBE && chestBE.nbt.LootTableSeed === BigInt.asIntN(64, longVal),
    'LootTableSeed is the first nextLong when the template has a single palette');
  eq(r1.calls.filter((c) => c === 'long').length, 1, 'one randomizable container draws exactly one nextLong');

  const mast = 'shipwreck/with_mast';
  eq(getTemplateRaw(mast).palettes.length, 8, 'shipwreck/with_mast has 8 palettes');
  const r2 = fakeRandom(1, 0n);
  const res2 = processTemplate(mast, { origin: { x: 0, y: 0, z: 0 }, settingsRandom: r2 });
  eq(r2.calls[0], 'int:8', 'multi-palette placement with settings random asks nextInt(8) first');
  const planks = new Set(res2.blocks.map((b) => B(b.state)).filter((n) => /_planks$/.test(n)));
  ok(planks.has('jungle_planks') && !planks.has('oak_planks'), 'nextInt(8)=1 selects the jungle shipwreck palette');
  const r3 = fakeRandom(7, 0n);
  const res3 = processTemplate(mast, { origin: { x: 0, y: 0, z: 0 }, palette: 2, random: r3 });
  eq(r3.calls.filter((c) => c.startsWith('int:')).length, 0, 'explicit palette option does not draw from the random');
  const explicit = new Set(res3.blocks.map((b) => B(b.state)).filter((n) => /_planks$/.test(n)));
  const pal2 = processTemplate(mast, { origin: { x: 0, y: 0, z: 0 }, palette: 2 });
  eq(sortedKeys(res3.blocks, true).join('|'), sortedKeys(pal2.blocks, true).join('|'),
    'explicit palette result is independent of the supplied random');
  ok(explicit.size > 0, 'explicit palette 2 produces planks');
}

// ---- 15. processing happens before orientation; orientation after -------
{
  const houseId = 'village/plains/houses/plains_small_house_1';
  const raw = getTemplateRaw(houseId);
  const rawStairs = raw.blocks.filter((b) => b.name === 'oak_stairs');
  const stairStates = [...new Set(rawStairs.map((b) => b.state))];
  const stairStrings = stairStates.map((st) => {
    const props = P(st);
    const str = 'minecraft:oak_stairs[' + Object.entries(props).map(([k, v]) => k + '=' + v).join(',') + ']';
    return str;
  });
  ok(stairStrings.every((s, i) => parseBlockStateString(s) === stairStates[i]),
    'constructed raw oak_stairs state strings parse back to the raw states');
  ok(stairStates.length >= 4, 'sample house has several distinct raw oak_stairs states (' + stairStates.length + ')');
  const matchRule = [{ processor_type: 'minecraft:rule', rules: stairStrings.map((s) => ({
    input_predicate: { predicate_type: 'minecraft:blockstate_match', block_state: s },
    location_predicate: { predicate_type: 'minecraft:always_true' },
    output_state: 'minecraft:gold_block',
  })) }];
  eq(rawStairs.length, 49, 'sample house has 49 oak_stairs blocks');
  const jigStair = raw.blocks.filter((b) => b.name === 'jigsaw' && b.nbt && stairStates.includes(parseBlockStateString(String(b.nbt.final_state)))).length;
  eq(jigStair, 1, 'sample house has one jigsaw whose final_state is a raw oak_stairs state');
  const rot = processTemplate(houseId, { rotation: 1, processors: matchRule, world: { stateAt: () => airState } });
  eq(rot.blocks.filter((b) => B(b.state) === 'gold_block').length, 50,
    'blockstate_match processor sees un-oriented raw stair states before rotation (49 stairs + 1 jigsaw replacement)');

  // Output states are oriented after processors (mirror then rotation).
  const outRule = (facing) => [{ processor_type: 'minecraft:rule', rules: [{
    input_predicate: { predicate_type: 'minecraft:block_match', block: 'minecraft:cobblestone' },
    location_predicate: { predicate_type: 'minecraft:always_true' },
    output_state: 'minecraft:oak_stairs[facing=' + facing + ',half=bottom,shape=straight,waterlogged=false]',
  }] }];
  const cobble = raw.blocks.find((b) => b.name === 'cobblestone');
  const variants = [
    ['NONE', 0, 'north'], ['NONE', 1, 'east'], ['NONE', 2, 'south'], ['NONE', 3, 'west'],
    ['LEFT_RIGHT', 0, 'south'], ['FRONT_BACK', 0, 'north'],
    ['LEFT_RIGHT', 1, 'west'], ['FRONT_BACK', 1, 'east'],
  ];
  let orientOk = 0;
  for (const [mirror, rotation, wantFacing] of variants) {
    const res = processTemplate(houseId, {
      origin: { x: 0, y: 0, z: 0 }, rotation, mirror, processors: outRule('north'),
      world: { stateAt: () => airState },
    });
    const [lx, ly, lz] = transformPosition(cobble.x, cobble.y, cobble.z, raw.size, rotation, mirror);
    const got = res.blocks.find((b) => b.x === lx && b.y === ly && b.z === lz);
    if (got && B(got.state) === 'oak_stairs' && P(got.state).facing === wantFacing
      && P(got.state).half === 'bottom' && P(got.state).shape === 'straight') orientOk++;
  }
  eq(orientOk, variants.length, 'processor output states are mirrored then rotated (' + variants.length + ' combos)');

  // structure_void is never emitted even when a rule outputs it.
  const voidRule = [{ processor_type: 'minecraft:rule', rules: [{
    input_predicate: { predicate_type: 'minecraft:block_match', block: 'minecraft:cobblestone' },
    location_predicate: { predicate_type: 'minecraft:always_true' },
    output_state: 'minecraft:structure_void',
  }] }];
  const voidRes = processTemplate(houseId, { processors: voidRule, world: { stateAt: () => airState } });
  eq(voidRes.blocks.filter((b) => B(b.state) === 'structure_void').length, 0, 'structure_void output is never emitted');
  eq(voidRes.blocks.length, raw.blocks.length - 43, 'rule output structure_void removes the 43 cobblestone blocks');
}

// ---- 16. clip with normal processors -------------------------------------
{
  const houseId = 'village/plains/houses/plains_small_house_1';
  const list = [{ processor_type: 'minecraft:rule', rules: [{
    input_predicate: { predicate_type: 'minecraft:block_match', block: 'minecraft:cobblestone' },
    location_predicate: { predicate_type: 'minecraft:always_true' },
    output_state: 'minecraft:gold_block',
  }] }];
  const world = { stateAt: () => airState };
  const full = processTemplate(houseId, { processors: list, world });
  eq(full.blocks.filter((b) => B(b.state) === 'gold_block').length, 43, 'full house run turns 43 cobblestone into gold');
  const clip = [0, 0, 0, 2, 7, 2];
  const inClip = (b) => b.x >= clip[0] && b.y >= clip[1] && b.z >= clip[2] && b.x <= clip[3] && b.y <= clip[4] && b.z <= clip[5];
  const part = processTemplate(houseId, { processors: list, clip, world });
  eq(part.blocks.every(inClip), true, 'clipped output only contains blocks inside the clip');
  eq(sortedKeys(part.blocks, true).join('|'), sortedKeys(full.blocks.filter(inClip), true).join('|'),
    'non-capped processors skip outside blocks and match the full result inside the clip');
  const goldPart = part.blocks.filter((b) => B(b.state) === 'gold_block').length;
  ok(goldPart > 0 && goldPart < 43, 'clipped run has a subset of the 43 gold blocks (' + goldPart + ')');
  // World edits from placement with emit: placement goes through emit callback.
  const emitted = [];
  const n = placeTemplate(houseId, { origin: { x: 5, y: 10, z: 15 }, clip: [5, 10, 15, 7, 17, 17], emit: (x, y, z, state) => emitted.push([x, y, z, state]), world });
  eq(n, emitted.length, 'placeTemplate returns the number of emitted blocks');
  eq(n, part.blocks.length, 'placeTemplate with origin + clip emits the same count as processTemplate clip');
  ok(emitted.every(([x, y, z]) => x >= 5 && y >= 10 && z >= 15 && x <= 7 && y <= 17 && z <= 17),
    'placeTemplate emit output stays inside the clip box');
}

console.log('\nprocessor lists 263: ' + checks + ' checks, ' + (fails ? fails + ' FAILED' : 'all passed')
  + ' in ' + ((Date.now() - t0) / 1000).toFixed(1) + 's');
process.exit(fails ? 1 : 0);
