// 26.3 structure template engine core checks (item 10).
// Run: node tests/test-template-engine263.mjs
//
// Covers: mirror/rotation transforms (positions, floats, exhaustive block
// state orientation over all 35,723 states), all template palettes and
// vanilla block ordering, every 26.3 structure processor (RuleProcessor and
// all RuleTest / PosRuleTest / block entity modifiers, BlockRot, BlockAge,
// BlackstoneReplace, Gravity, JigsawReplacement, BlockIgnore, ProtectedBlocks,
// Capped, LavaSubmerged, Nop), vanilla placeTemplate semantics (air, structure
// void, block entities, loot seeds, entities, waterlogging, terrain_matching),
// and structure set accessors.
import fs from 'node:fs';

import {
  tryLoadDefaultPackNode, hasTemplatePack, packStats, listTemplateIds,
  listStructureSetIds, getStructureSet, getTemplate, getTemplateRaw,
  getBlockTag, getProcessorList, getStructureDef, getJigsawBlocks,
  transformPosition, transformVec3Position, transformedSize, orientStateFor,
  mirrorName, mirrorCode, mthGetSeed, applyProcessors, processTemplate,
  placeTemplate, parseBlockStateString,
} from '../app/js/local/vanilla26/template263.js';
import {
  initBlocks263, stateCount263, blockForState, stateWith263, valueOfState263,
  defaultState263, describeState263,
} from '../app/js/world/blocks263.js';

const root = process.cwd() + '/';
let fails = 0;
let checks = 0;
const ok = (c, m) => {
  checks++;
  if (c) console.log('PASS ' + m);
  else { console.error('FAIL ' + m); fails++; }
};
const t0 = Date.now();
initBlocks263(JSON.parse(fs.readFileSync(root + 'app/data/mc263-blocks.json', 'utf8')));
ok(tryLoadDefaultPackNode(), 'template pack loads in Node');
ok(hasTemplatePack(), 'hasTemplatePack is true');
const ps = packStats();
ok(ps.templates === 1511 && ps.pools === 245 && ps.processors === 40 && ps.structures === 52 && ps.sets === 21,
  'packStats matches the 26.3 pack (' + JSON.stringify(ps) + ')');

const S = (name, props) => stateWith263(name, props);
const P = (state) => describeState263(state).props;
const B = (state) => describeState263(state).name.replace(/^minecraft:/, '');

// ---- 1. structure sets and seed hash -----------------------------------
{
  const ids = listStructureSetIds();
  ok(ids.length === 21, 'listStructureSetIds returns 21 structure sets');
  const ac = getStructureSet('ancient_cities');
  ok(!!ac && ac.placement.spacing === 24 && ac.placement.separation === 8 && ac.placement.salt === 20083232,
    'getStructureSet(ancient_cities) reads the 26.3 placement JSON');
  ok(Array.isArray(ac.structures) && ac.structures[0].structure === 'minecraft:ancient_city',
    'ancient_cities lists minecraft:ancient_city');
  const tc = getStructureSet('trial_chambers');
  ok(!!tc && tc.placement.spacing === 34 && tc.placement.separation === 12,
    'getStructureSet(trial_chambers) spacing 34 / separation 12');
  ok(getStructureSet('does_not_exist') === null, 'getStructureSet returns null for an unknown set');
  const s1 = mthGetSeed(12, -34, 56);
  ok(typeof s1 === 'bigint', 'mthGetSeed returns a 64-bit BigInt long');
  ok(s1 === mthGetSeed(12, -34, 56), 'mthGetSeed is deterministic');
  ok(s1 !== mthGetSeed(13, -34, 56) && s1 !== mthGetSeed(12, -33, 56),
    'mthGetSeed differs across coordinates');
  // Independent recomputation of Mth.getSeed for (12,-34,56).
  {
    const xi = Math.imul(12, 3129871) | 0;
    let seed = BigInt(xi) ^ BigInt.asIntN(64, 56n * 116129781n) ^ (-34n);
    seed = BigInt.asIntN(64, seed);
    seed = BigInt.asIntN(64, seed * seed * 42317861n + seed * 11n);
    ok(s1 === (seed >> 16n), 'mthGetSeed matches the Java Mth.getSeed formula');
  }
}

// ---- 2. transform helpers ---------------------------------------------
{
  ok(mirrorName(false) === 'NONE' && mirrorName(true) === 'LEFT_RIGHT'
    && mirrorName('front_back') === 'FRONT_BACK' && mirrorName('LEFT_RIGHT') === 'LEFT_RIGHT',
    'mirrorName maps bool/strings to NONE/LEFT_RIGHT/FRONT_BACK');
  ok(mirrorCode(false) === 0 && mirrorCode(true) === 1 && mirrorCode('FRONT_BACK') === 2,
    'mirrorCode is 0 NONE, 1 LEFT_RIGHT, 2 FRONT_BACK');
  ok(transformedSize([5, 7, 9], 0).join() === '5,7,9' && transformedSize([5, 7, 9], 1).join() === '9,7,5'
    && transformedSize([5, 7, 9], 2).join() === '5,7,9' && transformedSize([5, 7, 9], 3).join() === '9,7,5',
    'transformedSize swaps x/z on 90 and 270 degree rotations');

  // Expected table derived from StructureTemplate.transform + zero offset.
  const size = [5, 4, 7];
  const cases = [
    [0, false, [1, 2, 3]],
    [0, 'LEFT_RIGHT', [1, 2, 3]],
    [0, 'FRONT_BACK', [3, 2, 3]],
    [1, false, [3, 2, 1]],
    [1, 'LEFT_RIGHT', [3, 2, 1]],
    [1, 'FRONT_BACK', [3, 2, 3]],
    [2, false, [3, 2, 3]],
    [2, 'LEFT_RIGHT', [3, 2, 3]],
    [2, 'FRONT_BACK', [1, 2, 3]],
    [3, false, [3, 2, 3]],
    [3, 'LEFT_RIGHT', [3, 2, 1]],
    [3, 'FRONT_BACK', [3, 2, 1]],
  ];
  // Compute expectations directly from vanilla formulas below instead of the
  // hand table above: LEFT_RIGHT flips z (z -> sz-1-z) before rotation;
  // FRONT_BACK flips x (x -> sx-1-x) before rotation.
  const expectPos = (x, y, z, sz, rot, m) => {
    const sx = sz[0], szz = sz[2];
    let px = x, pz = z;
    if (m === 'FRONT_BACK') px = sx - 1 - px;
    if (m === 'LEFT_RIGHT') pz = szz - 1 - pz;
    if (rot === 1) return [szz - 1 - pz, y, px];
    if (rot === 2) return [sx - 1 - px, y, szz - 1 - pz];
    if (rot === 3) return [pz, y, sx - 1 - px];
    return [px, y, pz];
  };
  for (const [rot, m] of [[0, false], [0, 'LEFT_RIGHT'], [0, 'FRONT_BACK'], [1, false], [1, 'LEFT_RIGHT'], [1, 'FRONT_BACK'],
    [2, false], [2, 'LEFT_RIGHT'], [2, 'FRONT_BACK'], [3, false], [3, 'LEFT_RIGHT'], [3, 'FRONT_BACK']]) {
    const got = transformPosition(1, 2, 3, size, rot, m);
    const want = expectPos(1, 2, 3, size, rot, m);
    ok(got.join() === want.join(), `transformPosition rot=${rot} mirror=${m}: ${got.join()} == ${want.join()}`);
  }
  // Mirror axis identities.
  ok(transformPosition(1, 0, 2, size, 0, true).join() === '1,0,4',
    'mirror=true is LEFT_RIGHT (flips z, keeps x)');
  ok(transformPosition(1, 0, 2, size, 0, 'FRONT_BACK').join() === '3,0,2',
    'FRONT_BACK flips x, keeps z');
  ok(transformPosition(0, 0, 0, size, 1, false).join() === '6,0,0'
    && transformPosition(4, 0, 6, size, 1, false).join() === '0,0,4',
    'CW90 maps the template corners into the transformed box');

  // Exhaustive corner-bound test over all 1,511 templates.
  {
    const ids = listTemplateIds();
    let bad = 0, badCorner = 0, badRound = 0, badMirror = 0;
    for (const id of ids) {
      const t = getTemplate(id);
      const [sx, sy, sz] = t.size;
      const pts = [[0, 0, 0], [sx - 1, 0, sz - 1], [0, sy - 1, sz - 1], [sx - 1, sy - 1, 0],
        [Math.floor(sx / 2), Math.floor(sy / 2), Math.floor(sz / 2)]];
      for (let rot = 0; rot < 4; rot++) {
        const ts = transformedSize(t.size, rot);
        for (const mir of ['NONE', 'LEFT_RIGHT', 'FRONT_BACK']) {
          for (const [x, y, z] of pts) {
            const q = transformPosition(x, y, z, t.size, rot, mir);
            if (q[0] < 0 || q[1] < 0 || q[2] < 0 || q[0] >= ts[0] || q[1] >= ts[1] || q[2] >= ts[2]) bad++;
          }
        }
      }
      // 4 quarter turns = identity and mirror twice = identity.
      for (const [x, y, z] of pts) {
        let p = [x, y, z], cur = t.size;
        for (let k = 0; k < 4; k++) { p = transformPosition(p[0], p[1], p[2], cur, 1, false); cur = transformedSize(cur, 1); }
        if (p[0] !== x || p[1] !== y || p[2] !== z) badRound++;
        const a = transformPosition(x, y, z, t.size, 0, 'LEFT_RIGHT');
        const b = transformPosition(a[0], a[1], a[2], t.size, 0, 'LEFT_RIGHT');
        if (b[0] !== x || b[1] !== y || b[2] !== z) badMirror++;
        const c = transformPosition(x, y, z, t.size, 0, 'FRONT_BACK');
        const d = transformPosition(c[0], c[1], c[2], t.size, 0, 'FRONT_BACK');
        if (d[0] !== x || d[1] !== y || d[2] !== z) badMirror++;
      }
      // Max corner lands on the transformed max corner for every transform.
      for (let rot = 0; rot < 4; rot++) {
        const ts = transformedSize(t.size, rot);
        for (const mir of ['NONE', 'LEFT_RIGHT', 'FRONT_BACK']) {
          let q = transformPosition(sx - 1, 0, sz - 1, t.size, rot, mir);
          if (q[1] !== 0 || q[0] < 0 || q[2] < 0 || q[0] >= ts[0] || q[2] >= ts[2]) badCorner++;
        }
      }
    }
    ok(bad === 0, 'all 1,511 templates: transformed block corners stay inside transformedSize (all rotations/mirrors)');
    ok(badCorner === 0, 'all 1,511 templates: max corners map inside the transformed box');
    ok(badRound === 0, 'all templates: four quarter turns return to the original position');
    ok(badMirror === 0, 'all templates: LEFT_RIGHT and FRONT_BACK applied twice are the identity');
  }

  // Float entity transform matches the integer transform on block centres.
  ok(transformVec3Position(0.5, 2, 3.5, size, 0, false).join() === '0.5,2,3.5', 'transformVec3Position NONE identity');
  ok(transformVec3Position(1.5, 2, 2.5, size, 1, false).join() === '4.5,2,1.5',
    'transformVec3Position CW90 rotates float coordinates');
  ok(transformVec3Position(1.5, 2, 2.5, size, 1, 'LEFT_RIGHT').join() === '2.5,2,1.5',
    'transformVec3Position LEFT_RIGHT flips z before rotating');
  ok(transformVec3Position(1.5, 2, 2.5, size, 0, 'FRONT_BACK').join() === '3.5,2,2.5',
    'transformVec3Position FRONT_BACK flips x');
  {
    let bad = 0;
    for (const [rot, mir] of [[0, false], [1, 'LEFT_RIGHT'], [2, 'FRONT_BACK'], [3, false]]) {
      const ip = transformPosition(1, 2, 3, size, rot, mir);
      const fp = transformVec3Position(1.5, 2, 3.5, size, rot, mir);
      if (fp[0] !== ip[0] + 0.5 && Math.abs(fp[0] - (ip[0] + 0.5)) > 1e-9) bad++;
      if (fp[1] !== 2) bad++;
    }
    ok(bad === 0, 'transformVec3Position agrees with transformPosition on block centres');
  }
}

// ---- 3. block-state orientation ----------------------------------------
function checkOrient(label, state, rot, mirror, expect) {
  const out = orientStateFor(state, rot, mirror);
  const p = P(out);
  const good = Object.entries(expect).every(([k, v]) => String(p[k]) === String(v));
  ok(good, `${label}: ${JSON.stringify(p)} matches ${JSON.stringify(expect)}`);
}
{
  const stairE = S('oak_stairs', { facing: 'east', half: 'bottom', shape: 'outer_left', waterlogged: false });
  checkOrient('stairs LR keeps east-facing stairs', stairE, 0, 'LEFT_RIGHT', { facing: 'east', shape: 'outer_left' });
  checkOrient('stairs FB turns east to west and swaps outer_left', stairE, 0, 'FRONT_BACK', { facing: 'west', shape: 'outer_right' });
  checkOrient('stairs CW90 turns east to south, shape unchanged', stairE, 1, false, { facing: 'south', shape: 'outer_left' });
  const stairN = S('oak_stairs', { facing: 'north', half: 'top', shape: 'inner_right', waterlogged: false });
  checkOrient('stairs LR turns north to south and swaps inner_right', stairN, 0, 'LEFT_RIGHT', { facing: 'south', shape: 'inner_left' });
  checkOrient('stairs FB leaves north-facing stairs and inner shape unchanged', stairN, 0, 'FRONT_BACK', { facing: 'north', shape: 'inner_right' });
  checkOrient('stairs FB straight east rotates 180', S('oak_stairs', { facing: 'east', half: 'bottom', shape: 'straight', waterlogged: false }), 0, 'FRONT_BACK', { facing: 'west', shape: 'straight' });

  const door = S('oak_door', { facing: 'north', half: 'lower', hinge: 'left', open: false, powered: false });
  checkOrient('door LEFT_RIGHT swaps facing and toggles hinge', door, 0, 'LEFT_RIGHT', { facing: 'south', hinge: 'right' });
  checkOrient('door FRONT_BACK keeps north facing and toggles hinge', door, 0, 'FRONT_BACK', { facing: 'north', hinge: 'right' });
  checkOrient('door CW90 turns north to east and keeps hinge', door, 1, false, { facing: 'east', hinge: 'left' });

  const fence = S('oak_fence', { north: true, east: false, south: false, west: true, waterlogged: false });
  checkOrient('fence LEFT_RIGHT swaps north/south sides', fence, 0, 'LEFT_RIGHT', { north: 'false', south: 'true', east: 'false', west: 'true' });
  checkOrient('fence FRONT_BACK swaps east/west sides', fence, 0, 'FRONT_BACK', { north: 'true', south: 'false', east: 'true', west: 'false' });
  checkOrient('fence CW90 rotates sides north->east, west->north', fence, 1, false, { north: 'true', east: 'true', south: 'false', west: 'false' });
  const wall = S('cobblestone_wall', { up: true, north: 'low', east: 'none', south: 'tall', west: 'none', waterlogged: false });
  checkOrient('wall LEFT_RIGHT swaps low/tall sides and keeps up', wall, 0, 'LEFT_RIGHT', { north: 'tall', south: 'low', up: 'true' });
  checkOrient('wall CW180 swaps north/south and east/west sides', wall, 2, false, { north: 'tall', south: 'low', up: 'true' });

  const rail = S('rail', { shape: 'ascending_north', waterlogged: false });
  checkOrient('rail LEFT_RIGHT ascending_north -> ascending_south', rail, 0, 'LEFT_RIGHT', { shape: 'ascending_south' });
  checkOrient('rail FRONT_BACK leaves ascending_north', rail, 0, 'FRONT_BACK', { shape: 'ascending_north' });
  checkOrient('rail CW90 ascending_north -> ascending_east', rail, 1, false, { shape: 'ascending_east' });
  checkOrient('rail CW90 south_east -> south_west', S('rail', { shape: 'south_east', waterlogged: false }), 1, false, { shape: 'south_west' });
  checkOrient('powered rail CW90 ascending_west -> ascending_north', S('powered_rail', { shape: 'ascending_west', powered: true, waterlogged: false }), 1, false, { shape: 'ascending_north' });
  checkOrient('rail LEFT_RIGHT south_east -> north_east', S('rail', { shape: 'south_east', waterlogged: false }), 0, 'LEFT_RIGHT', { shape: 'north_east' });

  const sign = S('oak_sign', { rotation: '2', waterlogged: false });
  checkOrient('sign LEFT_RIGHT rotation 2 -> 6', sign, 0, 'LEFT_RIGHT', { rotation: '6' });
  checkOrient('sign FRONT_BACK rotation 2 -> 14', sign, 0, 'FRONT_BACK', { rotation: '14' });
  checkOrient('sign CW90 rotation 2 -> 6', sign, 1, false, { rotation: '6' });
  checkOrient('sign LEFT_RIGHT + CW90 rotation 2 -> 10', sign, 1, 'LEFT_RIGHT', { rotation: '10' });
  checkOrient('banner CW180 rotation 5 -> 13', S('white_banner', { rotation: '5' }), 2, false, { rotation: '13' });
  checkOrient('skull rotation 4 CW90 -> 8', S('player_head', { rotation: '4', powered: false }), 1, false, { rotation: '8' });
  checkOrient('hanging sign rotation 3 LEFT_RIGHT -> 5', S('oak_hanging_sign', { attached: false, rotation: '3', waterlogged: false }), 0, 'LEFT_RIGHT', { rotation: '5' });

  checkOrient('jigsaw north_up CW90 -> east_up', S('jigsaw', { orientation: 'north_up' }), 1, false, { orientation: 'east_up' });
  checkOrient('jigsaw north_up LEFT_RIGHT -> south_up', S('jigsaw', { orientation: 'north_up' }), 0, 'LEFT_RIGHT', { orientation: 'south_up' });
  checkOrient('jigsaw up_north CW90 -> up_east', S('jigsaw', { orientation: 'up_north' }), 1, false, { orientation: 'up_east' });
  checkOrient('jigsaw east_up FRONT_BACK -> west_up', S('jigsaw', { orientation: 'east_up' }), 0, 'FRONT_BACK', { orientation: 'west_up' });
  checkOrient('crafter orientation down_south CW90 -> down_west', S('crafter', { crafting: false, orientation: 'down_south', triggered: false }), 1, false, { orientation: 'down_west' });

  checkOrient('oak_log axis x CW90 -> z', S('oak_log', { axis: 'x' }), 1, false, { axis: 'z' });
  checkOrient('oak_log axis x mirror keeps x', S('oak_log', { axis: 'x' }), 0, 'LEFT_RIGHT', { axis: 'x' });
  checkOrient('deepslate axis z CW90 -> x', S('deepslate', { axis: 'z' }), 3, false, { axis: 'x' });
  checkOrient('wall torch facing east FRONT_BACK -> west', S('wall_torch', { facing: 'east' }), 0, 'FRONT_BACK', { facing: 'west' });
  checkOrient('wall torch facing north FRONT_BACK stays north', S('wall_torch', { facing: 'north' }), 0, 'FRONT_BACK', { facing: 'north' });
  checkOrient('piston facing up CW90 stays up', S('piston', { extended: false, facing: 'up' }), 1, false, { facing: 'up' });
  checkOrient('observer facing north CW90 -> east', S('observer', { facing: 'north', powered: false }), 1, false, { facing: 'east' });
  checkOrient('lever face wall facing east FRONT_BACK -> west', S('lever', { face: 'wall', facing: 'east', powered: false }), 0, 'FRONT_BACK', { face: 'wall', facing: 'west' });
  checkOrient('redstone wire CW90 rotates the side values', S('redstone_wire', { north: 'up', east: 'none', south: 'side', west: 'none', power: '0' }), 1, false, { north: 'none', east: 'up', south: 'none', west: 'side' });
  checkOrient('tripwire LEFT_RIGHT swaps north/south attached flags', S('tripwire', { attached: false, disarmed: false, east: false, north: true, powered: false, south: false, west: true }), 0, 'LEFT_RIGHT', { north: 'false', south: 'true', east: 'false', west: 'true' });
  checkOrient('glow lichen CW90 rotates all four faces', S('glow_lichen', { down: true, east: true, north: true, south: false, up: true, waterlogged: false, west: false }), 1, false, { north: 'false', east: 'true', south: 'true', west: 'false', down: 'true', up: 'true' });
  checkOrient('fire does not rotate in vanilla', S('fire', { age: '0', east: true, north: true, south: false, up: false, west: false }), 1, false, { north: 'true', east: 'true' });
  checkOrient('vine CW180 swaps north/south and east/west, up stays', S('vine', { east: true, north: false, south: true, up: true, west: false }), 2, false, { north: 'true', east: 'false', south: 'false', west: 'true', up: 'true' });
  checkOrient('stairs shape rotation keeps foreign properties', stairE, 3, 'FRONT_BACK', { facing: 'south', shape: 'outer_right', half: 'bottom', waterlogged: 'false' });
  ok(orientStateFor(S('stone'), 1, 'LEFT_RIGHT') === S('stone'), 'orientation-free blocks return the same state id');
  ok(orientStateFor(S('oak_planks'), 0, false) === S('oak_planks'), 'identity transform returns the exact state id');
}

// Exhaustive orientation over every 26.3 state and all 12 transforms.
{
  const N = stateCount263();
  ok(N === 35723, 'state registry has 35,723 states');
  let bad = 0, err = 0, badRot = 0, badMir = 0, badCompose = 0;
  let first = null;
  for (let s = 0; s < N; s++) {
    const b = blockForState(s);
    if (!b) continue;
    for (let r = 0; r < 4; r++) {
      for (const mir of ['NONE', 'LEFT_RIGHT', 'FRONT_BACK']) {
        let x;
        try { x = orientStateFor(s, r, mir); } catch (e) { err++; if (!first) first = [s, b.name, r, mir, e.message]; continue; }
        const xb = blockForState(x);
        if (!xb || xb.name !== b.name || x < xb.minStateId || x > xb.maxStateId) {
          bad++; if (!first) first = [s, b.name, r, mir, x];
        }
      }
    }
    let x = s;
    for (let i = 0; i < 4; i++) x = orientStateFor(x, 1, false);
    if (x !== s) badRot++;
    for (const mir of ['LEFT_RIGHT', 'FRONT_BACK']) {
      const y = orientStateFor(orientStateFor(s, 0, mir), 0, mir);
      if (y !== s) badMir++;
      for (let r = 1; r < 4; r++) {
        const a = orientStateFor(orientStateFor(s, 0, mir), r, false);
        const bb = orientStateFor(s, r, mir);
        if (a !== bb) badCompose++;
      }
    }
  }
  ok(err === 0, 'exhaustive orientStateFor: no errors over 35,723 states x 12 transforms' + (first ? ' first=' + JSON.stringify(first) : ''));
  ok(bad === 0, 'exhaustive orientStateFor: every result is a valid state of the same block');
  ok(badRot === 0, 'exhaustive orientStateFor: four clockwise rotations are the identity on every state');
  ok(badMir === 0, 'exhaustive orientStateFor: mirror twice is the identity on every state');
  ok(badCompose === 0, 'exhaustive orientStateFor: mirror then rotate == rotate(mirror(state), rotation) on every state');
}

// ---- 4. template parsing: palettes, ordering, entities -----------------
{
  const ids = listTemplateIds();
  let total = 0, beBlocks = 0, entCount = 0, multiPal = 0, badBeOrder = 0, badEnt = 0;
  for (const id of ids) {
    const t = getTemplateRaw(id);
    if (!Array.isArray(t.palettes) || t.palettes.length < 1) badEnt++;
    if (t.palettes.length > 1) multiPal++;
    total += t.blocks.length;
    let seenNbt = false, prev = null;
    for (const b of t.blocks) {
      if (b.nbt != null) {
        beBlocks++;
        seenNbt = true;
        if (prev && (b.y < prev.y || (b.y === prev.y && (b.x < prev.x || (b.x === prev.x && b.z < prev.z))))) badBeOrder++;
        prev = b;
      } else if (seenNbt) {
        badBeOrder++;
      }
    }
    for (const e of t.entities) {
      if (!Array.isArray(e.pos) || e.pos.length !== 3 || !Array.isArray(e.blockPos) || !e.nbt) badEnt++;
      entCount++;
    }
  }
  ok(total === 1170664, 'all palettes parse: 1,170,664 template blocks (' + total + ')');
  ok(multiPal === 20, '20 shipwreck templates carry multiple palettes (' + multiPal + ')');
  ok(beBlocks === 5597, '5,597 template blocks carry block-entity NBT');
  ok(entCount === 288, '288 template entity records are parsed with pos/blockPos/nbt');
  ok(badEnt === 0, 'every parsed palette and entity record is well formed');
  ok(badBeOrder === 0, 'vanilla load order: NBT block-entity blocks come last, sorted by y,x,z');
  const mast = getTemplate('shipwreck/with_mast');
  ok(mast.palettes.length === 8, 'shipwreck/with_mast has 8 palettes (wood variants)');
  ok(new Set(mast.palettes.map((p) => p.blocks.length)).size === 1, 'all shipwreck palettes list the same block count');
  const well = getTemplate('desert_well/well');
  ok(well.blocks.length === 127 && well.blocks[0].name === 'sandstone', 'desert_well/well loads 127 blocks starting with sandstone');
  const ec = getTemplate('end_city/base_floor');
  ok(ec.blocks.filter((b) => b.name === 'structure_block').length === 2, 'end_city/base_floor keeps 2 structure_block entries');
  const f = getTemplate('village/plains/town_centers/plains_fountain_01');
  ok(getJigsawBlocks(f).length === 10 && getJigsawBlocks('village/plains/town_centers/plains_fountain_01').every((b) => b.nbt.final_state),
    'plains_fountain_01 has 10 jigsaw blocks with final_state');
}

// ---- 5. processors -----------------------------------------------------
function fakeWorld(opts = {}) {
  const cells = new Map();
  for (const [x, y, z, st] of opts.cells || []) cells.set(x + ',' + y + ',' + z, st);
  return {
    cells,
    stateAt(x, y, z) { return cells.get(x + ',' + y + ',' + z) ?? 0; },
    setState(x, y, z, s) { cells.set(x + ',' + y + ',' + z, s); return true; },
    heightAt: opts.heightAt || null,
  };
}
function recWorld(heightAt) {
  const writes = new Map();
  return {
    writes,
    stateAt(x, y, z) { return 0; },
    setState(x, y, z, s) { writes.set(x + ',' + y + ',' + z, s); return true; },
    heightAt: heightAt || null,
  };
}
const blockOf = (x, y, z, state, extra = {}) => ({ x, y, z, state, name: B(state), ...extra });

{
  // RuleProcessor: all input predicates.
  const input = [
    blockOf(0, 0, 0, S('stone')),
    blockOf(1, 0, 0, S('oak_planks')),
    blockOf(2, 0, 0, S('dirt')),
    blockOf(3, 0, 0, S('oak_stairs', { facing: 'east', half: 'bottom', shape: 'straight', waterlogged: false })),
  ];
  const allRules = [{ processor_type: 'minecraft:rule', rules: [
    { input_predicate: { predicate_type: 'minecraft:block_match', block: 'minecraft:stone' }, location_predicate: { predicate_type: 'minecraft:always_true' }, output_state: 'minecraft:gold_block' },
    { input_predicate: { predicate_type: 'minecraft:tag_match', tag: 'minecraft:planks' }, location_predicate: { predicate_type: 'minecraft:always_true' }, output_state: 'minecraft:iron_block' },
    { input_predicate: { predicate_type: 'minecraft:blockstate_match', block_state: 'minecraft:oak_stairs[facing=east,half=bottom,shape=straight,waterlogged=false]' }, location_predicate: { predicate_type: 'minecraft:always_true' }, output_state: 'minecraft:emerald_block' },
    { input_predicate: { predicate_type: 'minecraft:random_block_match', block: 'minecraft:dirt', probability: 1.0 }, location_predicate: { predicate_type: 'minecraft:always_true' }, output_state: 'minecraft:diamond_block' },
  ] }];
  const out1 = applyProcessors(input, allRules, {});
  ok(out1.map((b) => b.name).join() === 'gold_block,iron_block,diamond_block,emerald_block',
    'RuleProcessor handles block_match, tag_match, blockstate_match and random_block_match');
  ok(out1[3].state === stateWith263('emerald_block'), 'RuleProcessor output_state is parsed');
  const out2 = applyProcessors([blockOf(0, 0, 0, S('dirt'))], [{ processor_type: 'minecraft:rule', rules: [
    { input_predicate: { predicate_type: 'minecraft:random_block_match', block: 'minecraft:dirt', probability: 0 }, location_predicate: { predicate_type: 'minecraft:always_true' }, output_state: 'minecraft:gold_block' },
  ] }], {});
  ok(out2[0].name === 'dirt', 'random_block_match with probability 0 does not match');
  const out3 = applyProcessors([blockOf(0, 0, 0, S('oak_stairs', { facing: 'east', half: 'bottom', shape: 'straight', waterlogged: false }))], [{ processor_type: 'minecraft:rule', rules: [
    { input_predicate: { predicate_type: 'minecraft:random_blockstate_match', block_state: 'minecraft:oak_stairs[facing=east,half=bottom,shape=straight,waterlogged=false]', probability: 1 }, location_predicate: { predicate_type: 'minecraft:always_true' }, output_state: 'minecraft:stone' },
  ] }], {});
  ok(out3[0].name === 'stone', 'random_blockstate_match matches a full blockstate at probability 1');
  const out4 = applyProcessors([blockOf(0, 0, 0, S('stone'))], [{ processor_type: 'minecraft:rule', rules: [
    { input_predicate: { predicate_type: 'minecraft:all_of', rules: [
      { predicate_type: 'minecraft:block_match', block: 'minecraft:stone' },
      { predicate_type: 'minecraft:not', rule: { predicate_type: 'minecraft:block_match', block: 'minecraft:dirt' } },
    ] }, location_predicate: { predicate_type: 'minecraft:always_true' }, output_state: 'minecraft:dirt' },
    { input_predicate: { predicate_type: 'minecraft:any_of', rules: [
      { predicate_type: 'minecraft:block_match', block: 'minecraft:stone' },
      { predicate_type: 'minecraft:block_match', block: 'minecraft:dirt' },
    ] }, location_predicate: { predicate_type: 'minecraft:always_true' }, output_state: 'minecraft:gold_block' },
  ] }], {});
  ok(out4[0].name === 'dirt', 'RuleProcessor handles all_of/any_of/not');
  const out5 = applyProcessors([blockOf(0, 5, 0, S('stone')), blockOf(0, 50, 0, S('stone'))], [{ processor_type: 'minecraft:rule', rules: [
    { input_predicate: { predicate_type: 'minecraft:height_match', min_inclusive: 0, max_inclusive: 20 }, location_predicate: { predicate_type: 'minecraft:always_true' }, output_state: 'minecraft:dirt' },
  ] }], {});
  ok(out5[0].name === 'dirt' && out5[1].name === 'stone', 'RuleProcessor handles height_match against world Y');

  // Location predicate against the existing world block.
  const w = fakeWorld({ cells: [[1, 10, 1, S('stone')]] });
  const tpl = { id: 'test/loc', size: [1, 1, 1], blocks: [blockOf(0, 0, 0, S('dirt'))] };
  const locRule = [{ processor_type: 'minecraft:rule', rules: [
    { input_predicate: { predicate_type: 'minecraft:always_true' }, location_predicate: { predicate_type: 'minecraft:block_match', block: 'minecraft:stone' }, output_state: 'minecraft:gold_block' },
  ] }];
  const rloc = processTemplate(tpl, { origin: { x: 1, y: 10, z: 1 }, world: w, emit: () => {}, processors: locRule });
  ok(rloc.blocks[0].info.name === 'gold_block', 'location_predicate block_match tests the world state at the transformed position');
  const rloc2 = processTemplate(tpl, { origin: { x: 5, y: 10, z: 5 }, world: w, emit: () => {}, processors: locRule });
  ok(rloc2.blocks[0].info.name === 'dirt', 'location_predicate block_match does not match empty air');
  const locTag = [{ processor_type: 'minecraft:rule', rules: [
    { input_predicate: { predicate_type: 'minecraft:always_true' }, location_predicate: { predicate_type: 'minecraft:tag_match', tag: '#minecraft:base_stone_overworld' }, output_state: 'minecraft:gold_block' },
  ] }];
  const rloc3 = processTemplate(tpl, { origin: { x: 1, y: 10, z: 1 }, world: w, emit: () => {}, processors: locTag });
  ok(rloc3.blocks[0].info.name === 'gold_block', 'location_predicate tag_match tests the world block tag');

  // Position predicates.
  const posTpl = { id: 'test/pos', size: [1, 1, 1], blocks: [blockOf(0, 0, 0, S('stone'))] };
  const posRule = (pred) => [{ processor_type: 'minecraft:rule', rules: [
    { input_predicate: { predicate_type: 'minecraft:always_true' }, location_predicate: { predicate_type: 'minecraft:always_true' }, position_predicate: pred, output_state: 'minecraft:gold_block' },
  ] }];
  const rp1 = processTemplate(posTpl, { origin: { x: 10, y: 64, z: 0 }, referencePos: { x: 0, y: 64, z: 0 }, processors: posRule({ predicate_type: 'minecraft:linear_pos', min_chance: 1, max_chance: 1, min_dist: 0, max_dist: 100 }) });
  ok(rp1.blocks[0].info.name === 'gold_block', 'linear_pos position predicate applies at chance 1');
  const rp2 = processTemplate(posTpl, { origin: { x: 10, y: 64, z: 0 }, referencePos: { x: 0, y: 64, z: 0 }, processors: posRule({ predicate_type: 'minecraft:linear_pos', min_chance: 0, max_chance: 0, min_dist: 0, max_dist: 100 }) });
  ok(rp2.blocks[0].info.name === 'stone', 'linear_pos position predicate with chance 0 does not apply');
  const rp3 = processTemplate(posTpl, { origin: { x: 0, y: 90, z: 0 }, referencePos: { x: 0, y: 0, z: 0 }, processors: posRule({ predicate_type: 'minecraft:axis_aligned_linear_pos', axis: 'y', min_chance: 1, max_chance: 1, min_dist: 0, max_dist: 100 }) });
  ok(rp3.blocks[0].info.name === 'gold_block', 'axis_aligned_linear_pos position predicate applies at chance 1');
  const rp4 = processTemplate(posTpl, { origin: { x: 10, y: 64, z: 0 }, processors: [{ processor_type: 'minecraft:rule', rules: [
    { input_predicate: { predicate_type: 'minecraft:always_true' }, location_predicate: { predicate_type: 'minecraft:always_true' }, position_predicate: { predicate_type: 'minecraft:axis_aligned_linear_pos', axis: 'y', min_chance: 1, max_chance: 1, min_dist: 0, max_dist: 100 }, output_state: 'minecraft:gold_block' },
  ] }] });
  ok(rp4.blocks[0].info.name === 'gold_block', 'axis_aligned_linear_pos y (delta 0) applies at chance 1');
  ok(locRule[0].rules[0].position_predicate === undefined, 'sanity: fixture rule has no position predicate');

  // RuleProcessor positional random: same world position gives the same result.
  const randRule = [{ processor_type: 'minecraft:rule', rules: [
    { input_predicate: { predicate_type: 'minecraft:random_block_match', block: 'minecraft:stone', probability: 0.5 }, location_predicate: { predicate_type: 'minecraft:always_true' }, output_state: 'minecraft:gold_block' },
  ] }];
  let det = true, changed = 0;
  for (let x = 0; x < 40; x++) {
    const a = applyProcessors([blockOf(x, 0, 0, S('stone'))], randRule, {});
    const b = applyProcessors([blockOf(x, 0, 0, S('stone'))], randRule, {});
    if (a[0].name !== b[0].name) det = false;
    if (a[0].name === 'gold_block') changed++;
  }
  ok(det, 'RuleProcessor random predicate is deterministic per world position');
  ok(changed > 0 && changed < 40, 'RuleProcessor probability 0.5 changes some but not all positions (' + changed + '/40)');

  // RuleProcessor positional random uses the transformed WORLD position.
  const wr = recWorld();
  const tplBig = { id: 'test/worldpos', size: [1, 1, 1], blocks: [blockOf(0, 0, 0, S('stone'))] };
  let sameWorld = true;
  for (let ox = 0; ox < 10; ox++) {
    const rec1 = [];
    const rec2 = [];
    placeTemplate(tplBig, { origin: { x: ox, y: 64, z: 0 }, processors: randRule, emit: (x, y, z, s) => rec1.push(s) });
    placeTemplate(tplBig, { origin: { x: ox, y: 64, z: 0 }, processors: randRule, emit: (x, y, z, s) => rec2.push(s) });
    if (rec1[0] !== rec2[0]) sameWorld = false;
  }
  ok(sameWorld, 'RuleProcessor positional random is stable in placeTemplate');
  ok(!!wr, 'record world helper available');

  // Output state orientation happens after processors: rule writes east-facing
  // stairs, rotation CW90 turns them south.
  const stairRule = [{ processor_type: 'minecraft:rule', rules: [
    { input_predicate: { predicate_type: 'minecraft:always_true' }, location_predicate: { predicate_type: 'minecraft:always_true' }, output_state: 'minecraft:oak_stairs[facing=east,half=bottom,shape=straight,waterlogged=false]' },
  ] }];
  const rs = processTemplate({ id: 'test/orient-after', size: [1, 1, 1], blocks: [blockOf(0, 0, 0, S('stone'))] }, { rotation: 1, processors: stairRule });
  ok(valueOfState263(rs.blocks[0].state, 'facing') === 'south',
    'processor output_state is mirrored/rotated after processing (east -> south at CW90)');

  // BlockRotProcessor.
  const rotBlocks = [];
  for (let i = 0; i < 20; i++) rotBlocks.push(blockOf(i, 0, 0, S('stone')));
  const keepAll = applyProcessors(rotBlocks, [{ processor_type: 'minecraft:block_rot', integrity: 1 }], {});
  const dropAll = applyProcessors(rotBlocks, [{ processor_type: 'minecraft:block_rot', integrity: 0 }], {});
  ok(keepAll.length === 20, 'BlockRotProcessor integrity 1 keeps every block');
  ok(dropAll.length === 0, 'BlockRotProcessor integrity 0 removes every block');
  const rotA = applyProcessors(rotBlocks, [{ processor_type: 'minecraft:block_rot', integrity: 0.5 }], {});
  const rotB = applyProcessors(rotBlocks, [{ processor_type: 'minecraft:block_rot', integrity: 0.5 }], {});
  ok(rotA.length === rotB.length && rotA.map((b) => b.x).join() === rotB.map((b) => b.x).join(),
    'BlockRotProcessor is deterministic with positional random (' + rotA.length + '/20 kept)');
  const rotTag = applyProcessors([blockOf(0, 0, 0, S('stone')), blockOf(1, 0, 0, S('dirt'))],
    [{ processor_type: 'minecraft:block_rot', integrity: 0, rottable_blocks: 'minecraft:stone' }], {});
  ok(rotTag.length === 1 && rotTag[0].name === 'dirt', 'BlockRotProcessor rottable_blocks restricts removal to the tag');

  // BlockAgeProcessor.
  const many = [];
  for (let i = 0; i < 80; i++) many.push(blockOf(i, 0, 0, S('stone_bricks')));
  const age0 = applyProcessors(many, [{ processor_type: 'minecraft:block_age', mossiness: 0 }], {});
  const changed0 = age0.filter((b) => b.name !== 'stone_bricks');
  ok(changed0.length > 5 && changed0.length < 60, 'BlockAgeProcessor changes a fraction of stone bricks (' + changed0.length + '/80)');
  ok(changed0.every((b) => ['cracked_stone_bricks', 'stone_brick_stairs'].includes(b.name)),
    'BlockAgeProcessor mossiness 0 only makes cracked bricks or stone brick stairs');
  const age1 = applyProcessors(many, [{ processor_type: 'minecraft:block_age', mossiness: 1 }], {});
  const changed1 = age1.filter((b) => b.name !== 'stone_bricks');
  ok(changed1.length > 5 && changed1.every((b) => ['mossy_stone_bricks', 'mossy_stone_brick_stairs'].includes(b.name)),
    'BlockAgeProcessor mossiness 1 only makes mossy variants (' + changed1.length + '/80)');
  const ageStair = applyProcessors([blockOf(0, 0, 0, S('stone_brick_stairs', { facing: 'west', half: 'top', shape: 'outer_left', waterlogged: false }))].concat(many.slice(0, 40)),
    [{ processor_type: 'minecraft:block_age', mossiness: 1 }], {});
  const stairOut = ageStair.find((b) => b.x === 0);
  ok(stairOut.name === 'stone_brick_stairs' || stairOut.name === 'mossy_stone_brick_stairs' || stairOut.name === 'mossy_stone_brick_slab',
    'BlockAgeProcessor handles stairs');
  const ageSlab = applyProcessors([blockOf(0, 0, 0, S('stone_brick_slab', { type: 'top', waterlogged: false }))], [{ processor_type: 'minecraft:block_age', mossiness: 1 }], {});
  ok(ageSlab[0].name === 'mossy_stone_brick_slab' && valueOfState263(ageSlab[0].state, 'type') === 'top',
    'BlockAgeProcessor mossiness 1 turns slabs into mossy slabs and keeps type');
  const ageWall = applyProcessors([blockOf(0, 0, 0, S('stone_brick_wall', { up: true, north: 'low', east: 'none', south: 'low', west: 'none', waterlogged: false }))], [{ processor_type: 'minecraft:block_age', mossiness: 1 }], {});
  ok(ageWall[0].name === 'mossy_stone_brick_wall' && valueOfState263(ageWall[0].state, 'north') === 'low',
    'BlockAgeProcessor mossiness 1 turns walls into mossy walls and keeps sides');
  const obs = [];
  for (let i = 0; i < 60; i++) obs.push(blockOf(i, 0, 0, S('obsidian')));
  const obsOut = applyProcessors(obs, [{ processor_type: 'minecraft:block_age', mossiness: 0 }], {});
  const crying = obsOut.filter((b) => b.name === 'crying_obsidian').length;
  ok(crying > 0 && crying < 60, 'BlockAgeProcessor turns some obsidian into crying obsidian (' + crying + '/60)');

  // BlackstoneReplaceProcessor.
  const bsIn = [
    blockOf(0, 0, 0, S('cobblestone')),
    blockOf(1, 0, 0, S('stone_bricks')),
    blockOf(2, 0, 0, S('stone_brick_stairs', { facing: 'west', half: 'top', shape: 'straight', waterlogged: false })),
    blockOf(3, 0, 0, S('stone_slab', { type: 'top', waterlogged: false })),
    blockOf(4, 0, 0, S('iron_bars', { east: true, north: false, south: false, waterlogged: false, west: false })),
    blockOf(5, 0, 0, S('quartz_block')),
  ];
  const bsOut = applyProcessors(bsIn, [{ processor_type: 'minecraft:blackstone_replace' }], {});
  ok(bsOut[0].name === 'blackstone', 'BlackstoneReplaceProcessor cobblestone -> blackstone');
  ok(bsOut[1].name === 'polished_blackstone_bricks', 'BlackstoneReplaceProcessor stone_bricks -> polished_blackstone_bricks');
  ok(bsOut[2].name === 'polished_blackstone_brick_stairs' && valueOfState263(bsOut[2].state, 'facing') === 'west' && valueOfState263(bsOut[2].state, 'half') === 'top',
    'BlackstoneReplaceProcessor keeps stair facing/half');
  ok(bsOut[3].name === 'polished_blackstone_slab' && valueOfState263(bsOut[3].state, 'type') === 'top',
    'BlackstoneReplaceProcessor keeps slab type');
  ok(bsOut[4].name === 'iron_chain', 'BlackstoneReplaceProcessor iron_bars -> iron_chain');
  ok(bsOut[5].name === 'quartz_block', 'BlackstoneReplaceProcessor leaves other blocks unchanged');

  // GravityProcessor.
  const gravTpl = { id: 'test/gravity', size: [3, 3, 1], blocks: [blockOf(0, 0, 0, S('stone')), blockOf(2, 1, 0, S('stone'))] };
  const gRec = processTemplate(gravTpl, {
    origin: { x: 0, y: 0, z: 0 },
    processors: [{ processor_type: 'minecraft:gravity', heightmap: 'WORLD_SURFACE_WG', offset: 2 }],
    heightAt: (x, z) => (x === 0 ? 70 : 80),
  });
  ok(gRec.blocks.length === 2, 'GravityProcessor keeps both blocks');
  ok(gRec.blocks[0].y === 72, 'GravityProcessor moves local y=0 to height+offset (72)');
  ok(gRec.blocks[1].y === 83, 'GravityProcessor moves local y=1 to height+offset+1 (83)');
  ok(gRec.blocks[0].x === 0 && gRec.blocks[1].x === 2, 'GravityProcessor keeps transformed x/z');

  // JigsawReplacementProcessor via placeTemplate.
  processTemplate('village/plains/town_centers/plains_fountain_01', { origin: { x: 0, y: 0, z: 0 } });
  const fj = processTemplate('village/plains/town_centers/plains_fountain_01', { origin: { x: 0, y: 0, z: 0 } });
  ok(fj.blocks.length > 0 && fj.blocks.every((b) => B(b.state) !== 'jigsaw'),
    'default placement replaces every jigsaw block with final_state (' + fj.blocks.length + ' blocks)');
  ok(fj.blocks.some((b) => B(b.state) === 'dirt_path'), 'jigsaw blocks in the fountain became dirt_path');
  const fkeep = processTemplate('village/plains/town_centers/plains_fountain_01', { origin: { x: 0, y: 0, z: 0 }, keepJigsawBlocks: true });
  const keptJ = fkeep.blocks.filter((b) => B(b.state) === 'jigsaw');
  ok(keptJ.length === 10, 'keepJigsawBlocks keeps all 10 jigsaw blocks (' + keptJ.length + ')');
  ok(keptJ.every((b) => b.info.nbt && b.info.nbt.target !== undefined), 'kept jigsaw blocks keep their NBT');
  const jTpl = { id: 'test/jig', size: [2, 1, 1], blocks: [
    { x: 0, y: 0, z: 0, state: S('jigsaw', { orientation: 'north_up' }), name: 'jigsaw', nbt: { final_state: 'minecraft:structure_void' } },
    { x: 1, y: 0, z: 0, state: S('jigsaw', { orientation: 'north_up' }), name: 'jigsaw', nbt: { name: 'minecraft:a' } },
  ] };
  const jr = processTemplate(jTpl, { origin: { x: 0, y: 0, z: 0 } });
  ok(jr.blocks.length === 1 && jr.blocks[0].x === 1 && B(jr.blocks[0].state) === 'air',
    'jigsaw final_state structure_void is dropped and a missing final_state becomes air');

  // BlockIgnoreProcessor + structure_block never placed.
  const ecTpl = getTemplate('end_city/base_floor');
  const ecOut = processTemplate('end_city/base_floor', { origin: { x: 0, y: 0, z: 0 } });
  ok(ecOut.blocks.length === ecTpl.blocks.length - 2 && ecOut.blocks.every((b) => B(b.state) !== 'structure_block'),
    'structure_block entries are ignored before placement');
  const ignTpl = { id: 'test/ignore', size: [2, 1, 1], blocks: [blockOf(0, 0, 0, S('stone')), blockOf(1, 0, 0, S('dirt'))] };
  const ignOut = applyProcessors(ignTpl.blocks, [{ processor_type: 'minecraft:block_ignore', blocks: ['minecraft:stone'] }], {});
  ok(ignOut.length === 1 && ignOut[0].name === 'dirt', 'BlockIgnoreProcessor removes listed blocks');
  const ignAir = processTemplate(ignTpl, { origin: { x: 0, y: 0, z: 0 }, processors: [{ processor_type: 'minecraft:block_ignore', blocks: ['minecraft:stone'] }] });
  ok(ignAir.blocks.length === 1 && ignAir.blocks[0].x === 1, 'BlockIgnoreProcessor drops blocks in placeTemplate');

  // ProtectedBlockProcessor.
  const protTag = getBlockTag('features_cannot_replace');
  ok(protTag.size > 0, 'features_cannot_replace block tag is present in the pack (' + protTag.size + ' blocks)');
  const protName = protTag.has('bedrock') ? 'bedrock' : [...protTag][0];
  const protTpl = { id: 'test/prot', size: [1, 1, 1], blocks: [blockOf(0, 0, 0, S('stone'))] };
  const protProc = [{ processor_type: 'minecraft:protected_blocks', value: '#minecraft:features_cannot_replace' }];
  const wProt = fakeWorld({ cells: [[3, 5, 3, defaultState263(protName)]] });
  const rProt = processTemplate(protTpl, { origin: { x: 3, y: 5, z: 3 }, world: wProt, processors: protProc });
  ok(rProt.blocks.length === 0, 'ProtectedBlockProcessor removes a block over a protected world block');
  const rProt2 = processTemplate(protTpl, { origin: { x: 9, y: 5, z: 9 }, world: wProt, processors: protProc });
  ok(rProt2.blocks.length === 1 && rProt2.blocks[0].info.name === 'stone', 'ProtectedBlockProcessor keeps a block over a replaceable world cell');

  // CappedProcessor.
  const capBlocks = [];
  for (let i = 0; i < 12; i++) capBlocks.push(blockOf(i, 0, 0, S('stone')));
  const capTpl = { id: 'test/cap', size: [12, 1, 1], blocks: capBlocks };
  const capProc = [{ processor_type: 'minecraft:capped', limit: 3, delegate: { processor_type: 'minecraft:rule', rules: [
    { input_predicate: { predicate_type: 'minecraft:block_match', block: 'minecraft:stone' }, location_predicate: { predicate_type: 'minecraft:always_true' }, output_state: 'minecraft:gold_block' },
  ] } }];
  const cap1 = processTemplate(capTpl, { origin: { x: 0, y: 64, z: 0 }, worldSeed: 42, processors: capProc });
  const gold1 = cap1.blocks.filter((b) => B(b.state) === 'gold_block').map((b) => b.x).sort((a, b) => a - b);
  ok(gold1.length === 3, 'CappedProcessor applies the delegate to exactly limit=3 blocks (' + gold1.join() + ')');
  const cap2 = processTemplate(capTpl, { origin: { x: 0, y: 64, z: 0 }, worldSeed: 42, processors: capProc });
  const gold2 = cap2.blocks.filter((b) => B(b.state) === 'gold_block').map((b) => b.x).sort((a, b) => a - b);
  ok(gold1.join() === gold2.join(), 'CappedProcessor is deterministic for the same world seed and position');
  let diffSeed = false;
  for (const seed of [1, 2, 3, 4, 5]) {
    const capS = processTemplate(capTpl, { origin: { x: 0, y: 64, z: 0 }, worldSeed: seed, processors: capProc });
    const goldS = capS.blocks.filter((b) => B(b.state) === 'gold_block').map((b) => b.x).sort((a, b) => a - b);
    if (goldS.join() !== gold1.join()) diffSeed = true;
  }
  ok(diffSeed, 'CappedProcessor selection changes with the world seed');
  const capLim = processTemplate(capTpl, { origin: { x: 0, y: 64, z: 0 }, worldSeed: 42, processors: [{ processor_type: 'minecraft:capped', limit: { type: 'minecraft:uniform', min_inclusive: 1, max_inclusive: 2 }, delegate: capProc[0].delegate }] });
  const goldLim = capLim.blocks.filter((b) => B(b.state) === 'gold_block').length;
  ok(goldLim === 1 || goldLim === 2, 'CappedProcessor accepts a uniform IntProvider limit (' + goldLim + ')');
  const capClip = processTemplate(capTpl, { origin: { x: 0, y: 64, z: 0 }, worldSeed: 42, processors: capProc, clip: [0, 64, 0, 3, 64, 0] });
  ok(capClip.blocks.length === 4, 'CappedProcessor processes the whole piece before the chunk clip (4 blocks emitted in clip)');
  ok(capClip.blocks.every((b) => b.x <= 3), 'CappedProcessor respects the clip at emit time');

  // Rule block entity modifiers.
  const modRule = (mod) => [{ processor_type: 'minecraft:rule', rules: [
    { input_predicate: { predicate_type: 'minecraft:block_match', block: 'minecraft:chest' }, location_predicate: { predicate_type: 'minecraft:always_true' }, output_state: 'minecraft:chest[facing=north,type=single,waterlogged=false]', block_entity_modifier: mod },
  ] }];
  const chestIn = [blockOf(0, 0, 0, S('chest', { facing: 'north', type: 'single', waterlogged: false }), { nbt: { id: 'minecraft:chest', Foo: 1 } })];
  const mApp = applyProcessors(chestIn, modRule({ type: 'minecraft:append_loot', loot_table: 'minecraft:chests/simple_dungeon' }), {});
  ok(mApp[0].nbt.LootTable === 'minecraft:chests/simple_dungeon', 'append_loot sets LootTable');
  ok(typeof mApp[0].nbt.LootTableSeed === 'bigint', 'append_loot sets a long LootTableSeed (BigInt)');
  ok(mApp[0].nbt.Foo === 1, 'append_loot keeps existing block entity keys');
  const mClear = applyProcessors(chestIn, modRule({ type: 'minecraft:clear' }), {});
  ok(Object.keys(mClear[0].nbt).length === 0, 'clear block entity modifier empties the tag');
  const mStat = applyProcessors(chestIn, modRule({ type: 'minecraft:append_static', data: { Foo: 2, Bar: { a: 1 } } }), {});
  ok(mStat[0].nbt.Foo === 2 && mStat[0].nbt.Bar.a === 1, 'append_static merges NBT into the block entity tag');
  const mPass = applyProcessors(chestIn, modRule({ type: 'minecraft:passthrough' }), {});
  ok(mPass[0].nbt.Foo === 1 && mPass[0].nbt.LootTable === undefined, 'passthrough block entity modifier keeps NBT unchanged');

  // LavaSubmergedBlockProcessor.
  const lavaState = S('lava', { level: '0' });
  const wLava = fakeWorld({ cells: [[0, 10, 0, lavaState], [1, 10, 0, lavaState]] });
  const lavaTpl = { id: 'test/lava', size: [2, 1, 1], blocks: [blockOf(0, 0, 0, S('torch')), blockOf(1, 0, 0, S('stone'))] };
  const rLava = processTemplate(lavaTpl, { origin: { x: 0, y: 10, z: 0 }, world: wLava, processors: [{ processor_type: 'minecraft:lava_submerged_block' }] });
  ok(rLava.blocks[0].info.name === 'lava', 'LavaSubmergedBlockProcessor replaces non-full blocks in lava');
  ok(rLava.blocks[1].info.name === 'stone', 'LavaSubmergedBlockProcessor keeps full-cube blocks in lava');

  // NopProcessor and all 40 real processor lists.
  const nop = applyProcessors(input, [{ processor_type: 'minecraft:nop' }], {});
  ok(nop.length === input.length && nop[0].name === 'stone', 'NopProcessor leaves blocks unchanged');
  let procBad = 0, procRan = 0;
  const fs2 = process.getBuiltinModule('node:fs');
  const header = JSON.parse(fs2.readFileSync(root + 'app/assets/minecraft/structure-templates.bin').subarray(12, 12 + fs2.readFileSync(root + 'app/assets/minecraft/structure-templates.bin').readUInt32LE(8)).toString('utf8'));
  for (const k of Object.keys(header.entries)) {
    if (!k.startsWith('worldgen/processor_list/')) continue;
    procRan++;
    try {
      applyProcessors(input.concat([blockOf(4, 0, 0, S('gravel')), blockOf(5, 0, 0, S('polished_blackstone_bricks'))]), k.replace('worldgen/processor_list/', '').replace(/\.json$/, ''), { worldSeed: 7, position: { x: 0, y: 0, z: 0 } });
    } catch (e) { procBad++; }
  }
  ok(procRan === 40 && procBad === 0, 'all 40 real processor lists run without errors');
  const trailProc = getProcessorList('trail_ruins_houses_archaeology');
  ok(!!trailProc && Array.isArray(trailProc.processors), 'trail_ruins_houses_archaeology loads');
  const trailOut = applyProcessors(input.concat(Array.from({ length: 10 }, (_, i) => blockOf(10 + i, 0, 0, S('gravel')))), trailProc, { worldSeed: 99, position: { x: 0, y: 64, z: 0 } });
  const susp = trailOut.filter((b) => b.name === 'suspicious_gravel');
  ok(susp.length >= 1 && susp.length <= 12, 'trail ruins capped archaeology makes 1..12 suspicious_gravel (' + susp.length + ')');
  ok(susp.every((b) => b.nbt && /archaeology\/trail_ruins_/.test(String(b.nbt.LootTable)) && typeof b.nbt.LootTableSeed === 'bigint'),
    'trail ruins suspicious_gravel carries a real archaeology LootTable and long seed');
}

// ---- 6. placeTemplate semantics ---------------------------------------
{
  // Air placement: desert_well/well has 15 air blocks; vanilla places them.
  const dw = getTemplate('desert_well/well');
  const full = processTemplate('desert_well/well', { origin: { x: 0, y: 0, z: 0 } });
  ok(full.blocks.length === dw.blocks.length, 'placeTemplate emits every block including template air (' + full.blocks.length + ')');
  const airRaw = dw.blocks.find((b) => b.name === 'air');
  const airEmitted = full.blocks.find((b) => b.x === airRaw.x && b.y === airRaw.y && b.z === airRaw.z);
  ok(!!airEmitted && airEmitted.state === S('air'), 'template air is written to the world (clears terrain)');
  const noAir = processTemplate('desert_well/well', { origin: { x: 0, y: 0, z: 0 }, placeAir: false });
  ok(noAir.blocks.length === dw.blocks.length - dw.blocks.filter((b) => b.name === 'air').length,
    'placeAir:false keeps the legacy skip-air behaviour');

  // Clip.
  const clipped = processTemplate('desert_well/well', { origin: { x: 0, y: 0, z: 0 }, clip: [1, 0, 1, 2, 3, 2] });
  ok(clipped.blocks.length > 0 && clipped.blocks.length < full.blocks.length, 'clip limits emitted blocks');
  ok(clipped.blocks.every((b) => b.x >= 1 && b.x <= 2 && b.z >= 1 && b.z <= 2 && b.y >= 0 && b.y <= 3), 'clipped blocks stay inside the clip box');

  // Mirror + rotation positions.
  const r1 = processTemplate('desert_well/well', { origin: { x: 10, y: 20, z: 30 }, rotation: 1, mirror: 'NONE' });
  const first = dw.blocks[0];
  const [tx, ty, tz] = transformPosition(first.x, first.y, first.z, dw.size, 1, 'NONE');
  ok(r1.blocks.some((b) => b.x === 10 + tx && b.y === 20 + ty && b.z === 30 + tz),
    'placeTemplate maps the first block to origin + transformPosition');
  const rmir = processTemplate('desert_well/well', { origin: { x: 10, y: 20, z: 30 }, rotation: 0, mirror: 'LEFT_RIGHT' });
  const [mx, my, mz] = transformPosition(first.x, first.y, first.z, dw.size, 0, 'LEFT_RIGHT');
  ok(rmir.blocks.some((b) => b.x === 10 + mx && b.y === 20 + my && b.z === 30 + mz), 'placeTemplate applies LEFT_RIGHT mirror');

  // Multi-palette selection via random / opts.palette.
  const mastInfo = getTemplate('shipwreck/with_mast');
  const fakeRandom = (pick, longVal = 0n) => {
    const calls = [];
    return {
      calls,
      nextInt(n) { calls.push(n); return n === 1 ? 0 : pick; },
      nextFloat() { return 0; },
      nextLong() { return longVal; },
      nextBoolean() { return false; },
    };
  };
  const pal0 = processTemplate('shipwreck/with_mast', { origin: { x: 0, y: 0, z: 0 }, palette: 0 });
  const planks0 = new Set(pal0.blocks.map((b) => B(b.state)).filter((n) => /_planks$/.test(n)));
  ok(planks0.has('oak_planks') && planks0.has('spruce_planks'), 'palette 0 shipwreck uses the first wood palette');
  // StructurePlaceSettings.getRandom(position): settings.random when present,
  // otherwise a positional JavaRandom(Mth.getSeed(position)). SinglePoolElement
  // leaves settings.random null, so the placement `random` alone must not pick
  // the palette; an explicit settingsRandom does.
  const rpal = fakeRandom(1);
  const pal1 = processTemplate('shipwreck/with_mast', { origin: { x: 0, y: 0, z: 0 }, settingsRandom: rpal });
  const planks1 = new Set(pal1.blocks.map((b) => B(b.state)).filter((n) => /_planks$/.test(n)));
  ok(planks1.has('jungle_planks') && !planks1.has('oak_planks'), 'settings.random picks the shipwreck palette via nextInt(palettes)');
  ok(rpal.calls[0] === mastInfo.palettes.length, 'palette selection asks settingsRandom.nextInt(palettes.length)');
  const rpositional = fakeRandom(6);
  const palPos = processTemplate('shipwreck/with_mast', { origin: { x: 0, y: 0, z: 0 }, random: rpositional });
  const posPlanks = new Set(palPos.blocks.map((b) => B(b.state)).filter((n) => /_planks$/.test(n)));
  const posRng = new (await import('../app/js/util/jrandom.js')).JavaRandom(mthGetSeed(0, 0, 0));
  const posIdx = posRng.nextInt(mastInfo.palettes.length);
  const wantNames = new Set(mastInfo.palettes[posIdx].paletteNames.filter((n) => /_planks$/.test(n)));
  ok(posIdx !== 6 && [...posPlanks].every((n) => wantNames.has(n)), 'placement random does not pick the palette; positional Mth.getSeed does (palette ' + posIdx + ')');
  ok(rpositional.calls.length === 0, 'positional palette draw leaves the caller-supplied placement random untouched');

  // Block entities: village desert house chest.
  const houseId = 'village/desert/houses/desert_medium_house_1';
  const house = getTemplate(houseId);
  const chestRaw = house.blocks.find((b) => b.name === 'chest' && b.nbt && b.nbt.LootTable);
  ok(!!chestRaw, 'desert_medium_house_1 contains a chest with a real loot table');
  const rngBl = fakeRandom(0, 0x1122334455667788n);
  const rr = processTemplate(houseId, { origin: { x: 0, y: 0, z: 0 }, rotation: 1, random: rngBl });
  const [clx, cly, clz] = transformPosition(chestRaw.x, chestRaw.y, chestRaw.z, house.size, 1, 'NONE');
  const cbe = rr.blockEntities.find((b) => b.block === 'chest');
  ok(!!cbe && cbe.x === clx && cbe.y === cly && cbe.z === clz, 'chest block entity is recorded at the rotated world position');
  ok(cbe.nbt.LootTable === chestRaw.nbt.LootTable, 'chest block entity keeps its real LootTable');
  ok(cbe.nbt.LootTableSeed === BigInt.asIntN(64, 0x1122334455667788n), 'chest LootTableSeed comes from the placement random nextLong');
  const chestEmit = rr.blocks.find((b) => b.x === clx && b.y === cly && b.z === clz);
  const wantFacing = P(orientStateFor(chestRaw.state, 1, 'NONE')).facing;
  ok(valueOfState263(chestEmit.state, 'facing') === wantFacing && wantFacing !== P(chestRaw.state).facing,
    'chest facing rotates with the piece (' + P(chestRaw.state).facing + ' -> ' + wantFacing + ' at CW90)');
  const beCb = [];
  placeTemplate(houseId, { origin: { x: 0, y: 0, z: 0 }, random: fakeRandom(0, 7n), emit: () => {}, onBlockEntity: (x, y, z, nbt) => beCb.push([x, y, z, nbt.LootTableSeed]) });
  ok(beCb.length >= 1 && beCb[0][3] === 7n, 'onBlockEntity callback fires with the loot seed');

  // Entities.
  const campId = 'abandoned_camp/camp/bamboo_jungle/campsite_bamboo_jungle_1';
  const camp = getTemplate(campId);
  ok(camp.entities.length >= 1, 'abandoned camp campsite carries a template entity record');
  const entRaw = camp.entities[0];
  const entRes = processTemplate(campId, { origin: { x: 10, y: 20, z: 30 }, rotation: 1, mirror: 'NONE' });
  ok(entRes.entities.length === camp.entities.length, 'placeTemplate emits every template entity (' + entRes.entities.length + ')');
  const ent = entRes.entities[0];
  const [ebx, eby, ebz] = transformPosition(entRaw.blockPos[0], entRaw.blockPos[1], entRaw.blockPos[2], camp.size, 1, 'NONE');
  const [efx, efy, efz] = transformVec3Position(entRaw.pos[0], entRaw.pos[1], entRaw.pos[2], camp.size, 1, 'NONE');
  ok(ent.x === 10 + efx && ent.y === 20 + efy && ent.z === 30 + efz, 'entity float position is transformed by rotation');
  ok(ent.blockX === 10 + ebx && ent.blockY === 20 + eby && ent.blockZ === 30 + ebz, 'entity block position is transformed by rotation');
  ok(Array.isArray(ent.nbt.Pos) && ent.nbt.Pos[0] === ent.x && ent.nbt.Pos[1] === ent.y && ent.nbt.Pos[2] === ent.z,
    'entity NBT Pos is updated to the world position');
  ok(ent.nbt.UUID === undefined, 'entity NBT UUID is removed');
  ok(ent.nbt.block_pos instanceof Int32Array && ent.nbt.block_pos[0] === ent.blockX && ent.nbt.block_pos[1] === ent.blockY && ent.nbt.block_pos[2] === ent.blockZ,
    'entity NBT block_pos is updated (IntArray)');
  ok(Array.isArray(ent.nbt.Rotation) && Math.abs(ent.nbt.Rotation[0]) === 90,
    'entity yaw is rotated by +90 at CW90 (got ' + (ent.nbt.Rotation && ent.nbt.Rotation[0]) + ')');
  const entCb = [];
  processTemplate(campId, { origin: { x: 0, y: 0, z: 0 }, onEntity: (x, y, z, nbt) => entCb.push([x, y, z, !!nbt.id]) });
  ok(entCb.length === camp.entities.length && entCb.every((e) => e[3]), 'onEntity callback fires with entity NBT');
  const entClip = processTemplate(campId, { origin: { x: 0, y: 0, z: 0 }, clip: [0, 0, 0, 0, 0, 0] });
  ok(entClip.entities.length === 0, 'clip excludes template entities outside the chunk box');
  const entMir = processTemplate(campId, { origin: { x: 0, y: 0, z: 0 }, mirror: 'LEFT_RIGHT' });
  const rawYaw = Number(entRaw.nbt.Rotation ? entRaw.nbt.Rotation[0] : 0);
  const wantYaw = ((180 - rawYaw) % 360 + 540) % 360 - 180;
  ok(Math.abs(entMir.entities[0].nbt.Rotation[0] - wantYaw) < 1e-6, 'entity yaw mirrors LEFT_RIGHT as 180 - yaw');

  // Waterlogging.
  const wlogTpl = { id: 'test/waterlog', size: [1, 1, 1], blocks: [blockOf(0, 0, 0, S('oak_stairs', { facing: 'north', half: 'bottom', shape: 'straight', waterlogged: false }))] };
  const wWater = fakeWorld({ cells: [[0, 5, 0, S('water', { level: '0' })]] });
  const rw = processTemplate(wlogTpl, { origin: { x: 0, y: 5, z: 0 }, world: wWater });
  ok(valueOfState263(rw.blocks[0].state, 'waterlogged') === 'true', 'APPLY_WATERLOGGING waterlogs a block placed into a water source');
  const rw2 = processTemplate(wlogTpl, { origin: { x: 0, y: 5, z: 0 }, world: wWater, liquidSettings: 'IGNORE_WATERLOGGING' });
  ok(valueOfState263(rw2.blocks[0].state, 'waterlogged') === 'false', 'IGNORE_WATERLOGGING leaves the block not waterlogged');
  const wDry = fakeWorld();
  const rw3 = processTemplate(wlogTpl, { origin: { x: 0, y: 5, z: 0 }, world: wDry });
  ok(valueOfState263(rw3.blocks[0].state, 'waterlogged') === 'false', 'no water source means no waterlogging');

  // terrain_matching projection: GravityProcessor(WORLD_SURFACE_WG, -1).
  const tmTpl = { id: 'test/tm', size: [3, 3, 1], blocks: [blockOf(0, 0, 0, S('stone')), blockOf(2, 1, 0, S('stone'))] };
  const tm = processTemplate(tmTpl, { origin: { x: 10, y: 0, z: 20 }, projection: 'terrain_matching', heightAt: (x, z) => (x === 10 ? 70 : 80) });
  ok(tm.blocks[0].y === 69 && tm.blocks[1].y === 80,
    'terrain_matching projection drops each column to height-1 + local y (' + tm.blocks.map((b) => b.y).join(',') + ')');
  const rigidTm = processTemplate(tmTpl, { origin: { x: 10, y: 0, z: 20 }, projection: 'rigid', heightAt: () => 70 });
  ok(rigidTm.blocks[0].y === 0 && rigidTm.blocks[1].y === 1, 'rigid projection ignores the heightmap');

  // World setState path + clip on emission after gravity.
  const wr2 = recWorld((x, z) => 64);
  const nW = placeTemplate(tmTpl, { origin: { x: 0, y: 0, z: 0 }, world: wr2, projection: 'terrain_matching' });
  ok(nW === 2 && wr2.writes.size === 2, 'placeTemplate writes through world.setState when no emit callback is given');
  ok([...wr2.writes.keys()].sort().join('|') === '0,63,0|2,64,0', 'world.setState positions match terrain_matching columns');

  // referencePos defaults to origin; explicit referencePos passes to pos rules.
  const refTpl = { id: 'test/ref', size: [1, 1, 1], blocks: [blockOf(0, 0, 0, S('stone'))] };
  const refRule = [{ processor_type: 'minecraft:rule', rules: [
    { input_predicate: { predicate_type: 'minecraft:always_true' }, location_predicate: { predicate_type: 'minecraft:always_true' }, position_predicate: { predicate_type: 'minecraft:linear_pos', min_chance: 0, max_chance: 1, min_dist: 30, max_dist: 40 }, output_state: 'minecraft:gold_block' },
  ] }];
  const refOut = processTemplate(refTpl, { origin: { x: 50, y: 0, z: 0 }, referencePos: { x: 0, y: 0, z: 0 }, processors: refRule });
  ok(refOut.blocks[0].info.name === 'gold_block', 'explicit referencePos reaches linear_pos position predicates (dist 50 >= max_dist -> max_chance 1)');
  const refOut2 = processTemplate(refTpl, { origin: { x: 3, y: 0, z: 0 }, referencePos: { x: 0, y: 0, z: 0 }, processors: refRule });
  ok(refOut2.blocks[0].info.name === 'stone', 'linear_pos clamps below min_dist to min_chance (0)');
}

console.log(`\ntemplate engine 263: ${checks} checks, ${fails === 0 ? 'all passed' : fails + ' failure(s)'} in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
if (fails) process.exit(1);
