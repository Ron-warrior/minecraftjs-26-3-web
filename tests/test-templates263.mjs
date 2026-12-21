// Real 26.3 structure NBT template pipeline checks.
// Run: node tests/test-templates263.mjs
//
// Covers the packed jar data (1,511 templates / 245 pools / 40 processor
// lists), rotation and mirror transforms, processors, the jigsaw assembler,
// the single-template structure families, and the template-backed features.
import fs from 'node:fs';

import {
  tryLoadDefaultPackNode, hasTemplatePack, setTemplatePack, packStats,
  listTemplateIds, getTemplate, getTemplateRaw, getPool, getProcessorList,
  getStructureDef, getBlockTag, transformPosition, transformedSize,
  orientStateFor, applyProcessors, placeTemplate, parseBlockStateString,
  getJigsawBlocks,
} from '../app/js/local/vanilla26/template263.js';
import {
  pickStartTemplate, assembleJigsaw, pieceWorldBlocks, startRecordFromPieces,
} from '../app/js/local/vanilla26/jigsaw263.js';
import {
  TEMPLATE_PIECE_TYPES, assembleTemplateStructure,
} from '../app/js/local/vanilla26/template-structures263.js';
import { makeGapG3 } from '../app/js/local/vanilla26/features-gap-g3-263.js';
import { makeGapG4 } from '../app/js/local/vanilla26/features-gap-g4-263.js';
import { CarverRandom } from '../app/js/local/vanilla26/carver263.js';
import {
  blockForState, stateWith263, valueOfState263, describeState263,
  initBlocks263,
} from '../app/js/world/blocks263.js';

const root = process.cwd() + '/';
let fails = 0;
const ok = (c, m) => {
  if (c) console.log('PASS ' + m);
  else { console.error('FAIL ' + m); fails++; }
};
const t0 = Date.now();

// Make sure the block registry is ready even if pack parsing initialises it
// lazily (template263 auto-loads mc263-blocks.json in Node).
if (!blockForState(0)) initBlocks263(JSON.parse(fs.readFileSync(root + 'app/data/mc263-blocks.json', 'utf8')));

// ---- 1. Pack and data invariants ---------------------------------------
const packPath = root + 'app/assets/minecraft/structure-templates.bin';
ok(fs.existsSync(packPath), 'structure-templates.bin exists');
const packBuf = fs.readFileSync(packPath);
{
  const magic = packBuf.subarray(0, 8).toString('latin1');
  const hlen = packBuf.readUInt32LE(8);
  const header = JSON.parse(packBuf.subarray(12, 12 + hlen).toString('utf8'));
  const keys = Object.keys(header.entries);
  const count = (re) => keys.filter((k) => re.test(k)).length;
  ok(magic === 'MCT263P1', 'pack magic is MCT263P1');
  ok(count(/^structure\/.+\.nbt$/) === 1511, 'pack has 1,511 structure NBT templates');
  ok(count(/^worldgen\/template_pool\/.+\.json$/) === 245, 'pack has 245 template pools');
  ok(count(/^worldgen\/processor_list\/.+\.json$/) === 40, 'pack has 40 processor lists');
  ok(count(/^worldgen\/structure\/.+\.json$/) === 52, 'pack has 52 structure definitions');
  ok(count(/^worldgen\/structure_set\/.+\.json$/) === 21, 'pack has 21 structure sets');
  ok(count(/^tags\/block\/.+\.json$/) === 300, 'pack has 300 block tags');
}
ok(tryLoadDefaultPackNode(), 'tryLoadDefaultPackNode loads the pack in Node');
ok(hasTemplatePack(), 'hasTemplatePack is true');
const ps = packStats();
ok(ps.loaded && ps.templates === 1511 && ps.pools === 245 && ps.processors === 40
  && ps.structures === 52 && ps.sets === 21 && ps.tags === 300,
  'packStats matches the pack header (' + JSON.stringify(ps) + ')');

const allIds = listTemplateIds();
ok(allIds.length === 1511, 'listTemplateIds returns 1,511 ids');
{
  const header = JSON.parse(packBuf.subarray(12, 12 + packBuf.readUInt32LE(8)).toString('utf8'));
  const poolIds = Object.keys(header.entries)
    .filter((k) => k.startsWith('worldgen/template_pool/'))
    .map((k) => k.slice('worldgen/template_pool/'.length, -5));
  let poolBad = 0;
  for (const id of poolIds) if (!getPool(id)) poolBad++;
  ok(poolBad === 0 && poolIds.length === 245, 'all 245 template pools load');

  const procIds = Object.keys(header.entries)
    .filter((k) => k.startsWith('worldgen/processor_list/'))
    .map((k) => k.slice('worldgen/processor_list/'.length, -5));
  let procBad = 0;
  for (const id of procIds) if (!getProcessorList(id)) procBad++;
  ok(procBad === 0 && procIds.length === 40, 'all 40 processor lists load');

  const structIds = Object.keys(header.entries)
    .filter((k) => k.startsWith('worldgen/structure/'))
    .map((k) => k.slice('worldgen/structure/'.length, -5));
  let structBad = 0;
  for (const id of structIds) if (!getStructureDef(id)) structBad++;
  ok(structBad === 0 && structIds.length === 52, 'all 52 structure definitions load');
}
{
  let blocks = 0, jig = 0, bad = 0;
  for (const id of allIds) {
    try {
      const t = getTemplate(id);
      if (!t || !Array.isArray(t.size) || t.blocks.length === 0) bad++;
      else {
        blocks += t.blocks.length;
        for (const b of t.blocks) if (b.name === 'jigsaw') jig++;
      }
    } catch (e) {
      bad++;
      if (bad === 1) console.error('template parse failure:', id, e.message);
    }
  }
  ok(bad === 0, 'all 1,511 templates parse and resolve palette states');
  ok(blocks === 1170664, 'template block total is 1,170,664 (got ' + blocks + ')');
  ok(jig === 4272, 'template jigsaw block total is 4,272 (got ' + jig + ')');
}
{
  const prefixes = [
    'village/', 'trial_chambers/', 'abandoned_camp/', 'ancient_city/',
    'bastion/', 'trail_ruins/', 'pillager_outpost/', 'shipwreck/',
    'underwater_ruin/', 'ruined_portal/', 'igloo/', 'nether_fossils/',
    'end_city/', 'woodland_mansion/', 'desert_well/well', 'fossil/',
    'spring/sulfur_spring_',
  ];
  const missing = prefixes.filter((p) => !allIds.some((id) => id === p || id.startsWith(p)));
  ok(missing.length === 0, 'all key template families exist' + (missing.length ? ' missing=' + missing.join(',') : ''));
}

// ---- 2. Rotation / mirror / jigsaw replacement -------------------------
{
  const samples = ['igloo/top', 'shipwreck/with_mast', 'trial_chambers/reward/vault',
    'village/plains/town_centers/plains_fountain_01', 'desert_well/well'];
  let bad = 0, roundBad = 0, mirrorBad = 0;
  for (const id of samples) {
    const t = getTemplate(id);
    const [sx, sy, sz] = t.size;
    const pts = [[0, 0, 0], [sx - 1, 0, sz - 1], [0, sy - 1, 0], [sx - 1, sy - 1, sz - 1],
      [Math.floor(sx / 2), Math.floor(sy / 2), Math.floor(sz / 2)]];
    for (let rot = 0; rot < 4; rot++) {
      const ts = transformedSize(t.size, rot);
      for (const mir of [false, true]) {
        for (const [x, y, z] of pts) {
          const q = transformPosition(x, y, z, t.size, rot, mir);
          if (q[0] < 0 || q[1] < 0 || q[2] < 0 || q[0] >= ts[0] || q[1] >= ts[1] || q[2] >= ts[2]) bad++;
        }
      }
    }
    // Four quarter turns around the current box size are the identity.
    for (const [x, y, z] of pts) {
      let p = [x, y, z];
      let cur = t.size;
      for (let k = 0; k < 4; k++) {
        p = transformPosition(p[0], p[1], p[2], cur, 1, false);
        cur = transformedSize(cur, 1);
      }
      if (p[0] !== x || p[1] !== y || p[2] !== z) roundBad++;
    }
    // Mirror twice is identity (rotation 0).
    for (const [x, y, z] of pts) {
      const a = transformPosition(x, y, z, t.size, 0, true);
      const b = transformPosition(a[0], a[1], a[2], t.size, 0, true);
      if (b[0] !== x || b[1] !== y || b[2] !== z) mirrorBad++;
    }
  }
  ok(bad === 0, 'transformed positions stay inside transformedSize for all rotations/mirrors');
  ok(roundBad === 0, 'four quarter turns return to the original position');
  ok(mirrorBad === 0, 'mirror applied twice is the identity');
}
{
  const stair = stateWith263('oak_stairs', { facing: 'east', half: 'bottom', shape: 'straight', waterlogged: false });
  const cw = orientStateFor(stair, 1, false);
  ok(valueOfState263(cw, 'facing') === 'south', 'orientStateFor CW90 turns east facing to south');
  const mir = orientStateFor(stair, 0, 'FRONT_BACK');
  ok(valueOfState263(mir, 'facing') === 'west', 'orientStateFor mirror turns east facing to west');
  const pil = stateWith263('oak_log', { axis: 'x' });
  ok(valueOfState263(orientStateFor(pil, 1, false), 'axis') === 'z', 'orientStateFor CW90 swaps log axis x -> z');
  ok(valueOfState263(orientStateFor(pil, 0, true), 'axis') === 'x', 'orientStateFor mirror keeps log axis x');
  const rail = stateWith263('rail', { shape: 'ascending_north', waterlogged: false });
  ok(valueOfState263(orientStateFor(rail, 1, false), 'shape') === 'ascending_east',
    'orientStateFor CW90 rotates ascending rail shape');
}
{
  const tplId = 'village/plains/town_centers/plains_fountain_01';
  const jb = getJigsawBlocks(tplId);
  ok(jb.length > 0 && jb.every((b) => b.nbt && b.nbt.final_state), 'fountain template has jigsaw blocks with final_state');
  for (const [rot, mir] of [[0, false], [1, false], [2, true], [3, true]]) {
    const emitted = [];
    placeTemplate(tplId, {
      origin: { x: 0, y: 0, z: 0 }, rotation: rot, mirror: mir,
      emit: (x, y, z, state) => emitted.push(blockForState(state)?.name || '?'),
    });
    const bad = emitted.filter((n) => n === 'jigsaw' || n === 'structure_block' || n === 'structure_void');
    ok(emitted.length > 0 && bad.length === 0,
      `placeTemplate skips jigsaw/structure blocks and structure_void final_state (rot=${rot} mirror=${mir}, bad=${bad.length})`);
  }
}
{
  const t = getTemplate('desert_well/well');
  const full = [];
  placeTemplate('desert_well/well', { origin: { x: 0, y: 0, z: 0 }, rotation: 0, mirror: false, emit: (x, y, z, s) => full.push([x, y, z, s]) });
  const clipped = [];
  const clip = [1, 0, 1, 2, 3, 2];
  placeTemplate('desert_well/well', { origin: { x: 0, y: 0, z: 0 }, rotation: 0, mirror: false, clip, emit: (x, y, z, s) => clipped.push([x, y, z, s]) });
  const inside = full.every(([x, y, z]) => x >= 0 && y >= 0 && z >= 0 && x < t.size[0] && y < t.size[1] && z < t.size[2]);
  ok(inside, 'placeTemplate emits only blocks inside the template box');
  ok(clipped.length > 0 && clipped.length < full.length
    && clipped.every(([x, y, z]) => x >= clip[0] && x <= clip[3] && y >= clip[1] && y <= clip[4] && z >= clip[2] && z <= clip[5]),
    'placeTemplate clip limits emitted blocks (' + clipped.length + '/' + full.length + ')');
}

// ---- 3. Processors ------------------------------------------------------
{
  const st = stateWith263('oak_stairs', { facing: 'east', half: 'top', shape: 'inner_left', waterlogged: true });
  const desc = describeState263(st);
  const str = desc.name + '[' + Object.entries(desc.props).map(([k, v]) => k + '=' + v).join(',') + ']';
  const parsed = parseBlockStateString(str);
  ok(parsed === st, 'parseBlockStateString round-trips ' + str);

  const planks = getBlockTag('minecraft:planks');
  ok(planks && planks.size >= 13 && planks.has('oak_planks') && planks.has('spruce_planks'),
    'getBlockTag(minecraft:planks) expands the block tag');

  const input = [
    { x: 0, y: 0, z: 0, state: stateWith263('stone'), name: 'stone' },
    { x: 1, y: 0, z: 0, state: stateWith263('oak_planks'), name: 'oak_planks' },
    { x: 2, y: 0, z: 0, state: stateWith263('dirt'), name: 'dirt' },
  ];
  const rules = [{ processor_type: 'minecraft:rule', rules: [
    {
      input_predicate: { predicate_type: 'minecraft:block_match', block: 'minecraft:stone' },
      location_predicate: { predicate_type: 'minecraft:always_true' },
      output_state: 'minecraft:dirt',
    },
    {
      input_predicate: { predicate_type: 'minecraft:tag_match', tag: 'minecraft:planks' },
      location_predicate: { predicate_type: 'minecraft:always_true' },
      output_state: 'minecraft:stone',
    },
  ] }];
  const out = applyProcessors(input, rules, {});
  ok(out.length === 3, 'rule processor keeps all blocks');
  ok(out[0].name === 'dirt' && out[1].name === 'stone' && out[2].name === 'dirt',
    'rule processor applies block_match and tag_match predicates (' + out.map((b) => b.name).join(',') + ')');

  const rotProc = [{ processor_type: 'minecraft:block_rot', integrity: 0.5 }];
  const a = applyProcessors(input, rotProc, { rng: new CarverRandom(4242) });
  const b = applyProcessors(input, rotProc, { rng: new CarverRandom(4242) });
  ok(a.length === b.length && a.map((x) => x.x).join(',') === b.map((x) => x.x).join(','),
    'block_rot processor is deterministic with the same rng seed (kept ' + a.length + '/3)');
  const none = applyProcessors(input, [{ processor_type: 'minecraft:block_rot', integrity: 0 }], { rng: new CarverRandom(1) });
  ok(none.length === 0, 'block_rot integrity 0 removes every block');

  const fossilProc = getProcessorList('fossil_coal');
  ok(!!fossilProc && Array.isArray(fossilProc.processors) && fossilProc.processors.length > 0,
    'fossil_coal processor list loads with processors');
  // Run every real processor list over a sample block set to make sure no
  // processor shape throws.
  const sample = [
    { x: 0, y: 0, z: 0, state: stateWith263('stone'), name: 'stone' },
    { x: 1, y: 0, z: 0, state: stateWith263('coal_ore'), name: 'coal_ore' },
    { x: 2, y: 0, z: 0, state: stateWith263('oak_planks'), name: 'oak_planks' },
    { x: 3, y: 0, z: 0, state: stateWith263('deepslate'), name: 'deepslate' },
  ];
  const header2 = JSON.parse(packBuf.subarray(12, 12 + packBuf.readUInt32LE(8)).toString('utf8'));
  const procIds2 = Object.keys(header2.entries)
    .filter((k) => k.startsWith('worldgen/processor_list/'))
    .map((k) => k.slice('worldgen/processor_list/'.length, -5));
  let procBad = 0;
  for (const id of procIds2) {
    try { applyProcessors(sample, id, { rng: new CarverRandom(7), seed: 7 }); } catch (e) { procBad++; }
  }
  ok(procBad === 0, 'all 40 real processor lists run without errors');
}

// ---- 4. Single-template structure families ------------------------------
function namesFromPlacement(pieces) {
  const m = new Map();
  for (const p of pieces) {
    if (!p.templateId) continue;
    placeTemplate(p.templateId, {
      origin: p.position, rotation: p.rotation, mirror: p.mirror, processors: p.processors || null,
      emit: (x, y, z, s) => {
        const n = blockForState(s)?.name || '?';
        m.set(n, (m.get(n) || 0) + 1);
      },
    });
  }
  return m;
}
function boxesIntersect(a, b) {
  return a[0] <= b[3] && a[3] >= b[0] && a[1] <= b[4] && a[4] >= b[1] && a[2] <= b[5] && a[5] >= b[2];
}
{
  const cases = [
    ['minecraft:shipwreck', 40, ['spruce_planks', 'spruce_stairs'], null],
    ['minecraft:shipwreck_beached', 64, ['spruce_planks', 'spruce_stairs'], null],
    ['minecraft:ocean_ruin_cold', 40, ['stone_bricks'], ['cobblestone', 'mossy_cobblestone']],
    ['minecraft:ocean_ruin_warm', 40, [], ['cut_sandstone', 'sandstone', 'sandstone_stairs']],
    ['minecraft:ruined_portal', 64, ['obsidian'], null],
    ['minecraft:igloo', 64, ['snow_block', 'ladder'], null],
    ['minecraft:nether_fossil', 40, ['bone_block'], null],
    ['minecraft:end_city', 64, ['purpur_block'], null],
    ['minecraft:mansion', 64, ['dark_oak_planks', 'oak_planks'], null],
  ];
  let allTplExist = true, anyOverlap = false, unexpectedOverlap = false, badCount = 0;
  // Vanilla End City and Woodland Mansion layouts nest pieces on purpose
  // (base floor under second floor, walls/roofs/carpets); the other families
  // must not overlap.
  const nestedFamilies = new Set(['minecraft:end_city', 'minecraft:mansion']);
  for (const [sid, baseY, must, anyOf] of cases) {
    let okCase = false;
    try {
      const start = { structure: sid, chunkX: 0, chunkZ: 0, boundingBox: [8, baseY, 8, 24, baseY + 10, 24] };
      const pieces = assembleTemplateStructure(start, { rng: new CarverRandom(42), seed: 42 });
      if (!pieces || !pieces.length) { badCount++; continue; }
      for (const p of pieces) {
        if (!allIds.includes(String(p.templateId).replace(/^minecraft:/, ''))) allTplExist = false;
        for (const q of pieces) {
          if (p !== q && boxesIntersect(p.boundingBox, q.boundingBox)) {
            anyOverlap = true;
            if (!nestedFamilies.has(sid)) unexpectedOverlap = true;
          }
        }
      }
      const names = namesFromPlacement(pieces);
      const hasMust = must.every((n) => (names.get(n) || 0) > 0);
      const hasAny = !anyOf || anyOf.some((n) => (names.get(n) || 0) > 0);
      okCase = hasMust && hasAny && pieces.length >= 1;
      ok(okCase, `${sid}: ${pieces.length} real template piece(s), blocks ${[...names.keys()].slice(0, 5).join(',')}`);
    } catch (e) {
      console.error('  ' + sid + ' error:', e.message);
    }
    if (!okCase && badCount === 0) badCount++;
  }
  ok(TEMPLATE_PIECE_TYPES.length >= 16, 'TEMPLATE_PIECE_TYPES lists all template-backed structure ids');
  ok(allTplExist, 'all piece templates exist in the pack');
  ok(!unexpectedOverlap, 'shipwreck/ocean_ruin/ruined_portal/igloo/nether_fossil pieces do not overlap');
  ok(anyOverlap, 'vanilla End City / Mansion nested pieces overlap as in 26.3');
  ok(badCount === 0, 'all single-template structure families assemble and place real blocks');
}

// ---- 5. Jigsaw assembly -------------------------------------------------
function partialOverlap(a, b) {
  if (!boxesIntersect(a, b)) return false;
  const aInB = a[0] >= b[0] && a[3] <= b[3] && a[1] >= b[1] && a[4] <= b[4] && a[2] >= b[2] && a[5] <= b[5];
  const bInA = b[0] >= a[0] && b[3] <= a[3] && b[1] >= a[1] && b[4] <= a[4] && b[2] >= a[2] && b[5] <= a[5];
  return !(aInB || bInA);
}
function jigsawBlockNames(pieces) {
  const m = new Map();
  const states = [];
  for (const p of pieces) {
    if (!p.templateId) continue;
    for (const [x, y, z, s] of pieceWorldBlocks(p)) {
      const n = blockForState(s)?.name || '?';
      m.set(n, (m.get(n) || 0) + 1);
      states.push([n, s]);
    }
  }
  return { m, states };
}
{
  const specs = [
    ['village_plains', 0, 0, 64],
    ['trial_chambers', 0, 0, -30],
    ['abandoned_camp_forest', 0, 0, 64],
    ['pillager_outpost', 0, 0, 64],
    ['ancient_city', 0, 0, -40],
    ['trail_ruins', 0, 0, 50],
  ];
  let badAssembly = 0;
  let trialRes = null, campRes = null, villageRes = null;
  for (const [sid, cx, cz, y] of specs) {
    try {
      const pick = pickStartTemplate(sid, new CarverRandom(12345));
      ok(!!pick && !!pick.templateId, `${sid}: pickStartTemplate returns a start template`);
      const sz = transformedSize(getTemplate(pick.templateId).size, 0);
      const tJ = Date.now();
      const res = assembleJigsaw({
        structureId: sid, templateId: pick.templateId,
        position: { x: cx * 16 + 8 - Math.floor(sz[0] / 2), y, z: cz * 16 + 8 - Math.floor(sz[2] / 2) },
        rotation: 0, mirror: false,
      }, { rng: new CarverRandom(77), terrainHeightAt: () => 70 });
      const ms = Date.now() - tJ;
      const allPieces = res.pieces;
      const pieces = allPieces.filter((p) => p.templateId);
      // Parent/child and list-group members may nest (vanilla jigsaw allows
      // attachments inside the parent box); count overlaps only between
      // unrelated pieces.
      const related = (a, b) => {
        for (let p = b; p; p = p.parent || null) if (p === a) return true;
        for (let p = a; p; p = p.parent || null) if (p === b) return true;
        return !!(a.group && b.group && a.group === b.group);
      };
      let partial = 0;
      for (let i = 0; i < allPieces.length; i++) {
        for (let j = i + 1; j < allPieces.length; j++) {
          const a = allPieces[i], b = allPieces[j];
          if (related(a, b)) continue;
          if (partialOverlap(a.boundingBox, b.boundingBox)) partial++;
        }
      }
      const known = pieces.every((p) => allIds.includes(String(p.templateId).replace(/^minecraft:/, '')));
      const pass = pieces.length >= 2 && partial === 0 && known;
      ok(pass, `${sid}: ${pieces.length} pieces, ${partial} partial overlaps, ${ms} ms`);
      if (!pass) badAssembly++;
      if (sid === 'trial_chambers') {
        trialRes = { res, ms };
        ok(ms < 3000, `trial_chambers assembly under 3000 ms (${ms} ms)`);
      } else if (sid === 'abandoned_camp_forest') campRes = res;
      else if (sid === 'village_plains') villageRes = res;
    } catch (e) {
      badAssembly++;
      console.error('  ' + sid + ' assembly error:', e.message);
      ok(false, `${sid}: jigsaw assembly threw`);
    }
  }
  ok(badAssembly === 0, 'all six jigsaw families assemble cleanly');

  if (trialRes) {
    const { m, states } = jigsawBlockNames(trialRes.res.pieces);
    const want = ['trial_spawner', 'vault', 'chest', 'dispenser', 'tuff_bricks', 'polished_tuff'];
    const missing = want.filter((n) => (m.get(n) || 0) === 0);
    ok(missing.length === 0, 'trial_chambers pieces contain spawner/vault/chest/dispenser/tuff palette'
      + (missing.length ? ' missing=' + missing.join(',') : ''));
    const bulb = ['waxed_copper_bulb', 'waxed_exposed_copper_bulb', 'waxed_weathered_copper_bulb',
      'waxed_oxidized_copper_bulb'].reduce((n, k) => n + (m.get(k) || 0), 0);
    ok(bulb > 0, 'trial_chambers pieces contain copper bulbs (' + bulb + ')');
    let spawnerOk = true, vaultOk = true;
    const spawnerStates = new Set();
    for (const [n, s] of states) {
      if (n === 'trial_spawner') {
        const st = valueOfState263(s, 'trial_spawner_state');
        const om = valueOfState263(s, 'ominous');
        spawnerStates.add(st);
        if (!st || st !== 'inactive' && st !== 'waiting_for_players' && st !== 'active') spawnerOk = false;
        if (om !== 'false' && om !== 'true') spawnerOk = false;
      } else if (n === 'vault') {
        const vs = valueOfState263(s, 'vault_state');
        const om = valueOfState263(s, 'ominous');
        const facing = valueOfState263(s, 'facing');
        if (vs !== 'inactive' || (om !== 'true' && om !== 'false')
          || !['north', 'east', 'south', 'west'].includes(facing)) vaultOk = false;
      }
    }
    ok(spawnerOk && spawnerStates.size > 0,
      'trial_spawner states carry 26.3 properties (' + [...spawnerStates].join(',') + ')');
    ok(vaultOk, 'vault states carry inactive/ominous/facing properties');
    const tpls = new Set(trialRes.res.pieces.map((p) => p.templateId).filter(Boolean));
    ok([...tpls].some((t) => t.startsWith('trial_chambers/chamber/') || t.startsWith('trial_chambers/atrium'))
      || [...tpls].some((t) => t.startsWith('trial_chambers/corridor/')),
      'trial_chambers pieces come from the real trial_chambers templates');
    const sr = startRecordFromPieces('minecraft:trial_chambers', 0, 0, trialRes.res.pieces);
    ok(sr && sr.id === 'minecraft:trial_chambers' && Array.isArray(sr.Children)
      && sr.Children.length === trialRes.res.pieces.length && sr.BB[0] <= sr.BB[3],
      'startRecordFromPieces builds a valid trial_chambers start record');
  }
  if (campRes) {
    const { m } = jigsawBlockNames(campRes.pieces);
    const ids = campRes.pieces.map((p) => p.templateId || '');
    ok(ids.some((id) => id.includes('/tent/')) && ids.some((id) => id.includes('/camp/')),
      'abandoned_camp pieces include /tent/ and /camp/ templates');
    ok((m.get('campfire') || 0) >= 1 && (m.get('chest') || 0) >= 1,
      'abandoned_camp pieces place a campfire and a chest');
  }
  if (villageRes) {
    const ids = villageRes.pieces.map((p) => p.templateId || '');
    ok(ids.some((id) => id.startsWith('village/plains/')), 'village_plains pieces are real village/plains templates');
  }

  // Determinism: the same seeds produce the same pieces.
  {
    const run = () => assembleJigsaw({ structureId: 'village_plains', position: { x: 0, y: 64, z: 0 } }, { rng: new CarverRandom(99), terrainHeightAt: () => 70 });
    const sig = (r) => JSON.stringify(r.pieces.map((p) => [p.templateId, p.position, p.rotation, p.mirror, p.boundingBox]));
    const a = run(), b = run();
    ok(sig(a) === sig(b) && a.pieces.length === b.pieces.length,
      'assembly is deterministic for the same seed (' + a.pieces.length + ' pieces)');
    // Rotation varies with the seed.
    const rots = new Set();
    for (let s = 1; s <= 8; s++) {
      const r = assembleJigsaw({ structureId: 'village_plains', position: { x: 0, y: 64, z: 0 } }, { rng: new CarverRandom(s * 13), terrainHeightAt: () => 70 });
      if (r.startPiece) rots.add(r.startPiece.rotation);
    }
    ok(rots.size >= 2, 'start rotation varies across seeds (' + [...rots].join(',') + ')');
  }
}

// ---- 6. Template-backed features ---------------------------------------
function fakeWorld() {
  const cells = new Map();
  return {
    cells,
    stateAt(x, y, z) { return cells.get(x + ',' + y + ',' + z) || 0; },
    setState(x, y, z, s) { cells.set(x + ',' + y + ',' + z, s); },
    names() {
      const m = new Map();
      for (const s of cells.values()) {
        const n = blockForState(s)?.name || '?';
        m.set(n, (m.get(n) || 0) + 1);
      }
      return m;
    },
  };
}
{
  const desertWell = JSON.parse(fs.readFileSync(root + 'tests/fixtures/263-data/data/minecraft/worldgen/feature/desert_well.json', 'utf8'));
  const w1 = fakeWorld();
  const wellFeature = makeGapG3(desertWell.features[0].feature, {});
  ok(!!wellFeature && typeof wellFeature.place === 'function', 'makeGapG3 builds the template feature');
  const ok1 = wellFeature.place({ world: w1 }, new CarverRandom(42), { x: 0, y: 60, z: 0 });
  const n1 = w1.names();
  ok(ok1 && (n1.get('sandstone') || 0) > 0 && (n1.get('sand') || 0) > 0,
    'desert_well template feature places real sandstone/sand blocks (' + w1.cells.size + ')');

  const w2 = fakeWorld();
  const suspiciousFeature = makeGapG3(desertWell.features[1].feature, {});
  const ok2 = suspiciousFeature.place({ world: w2 }, new CarverRandom(42), { x: 0, y: 60, z: 0 });
  const n2 = w2.names();
  ok(ok2 && (n2.get('suspicious_sand') || 0) > 0,
    'desert_well suspicious_sand template feature places suspicious_sand');

  const sulfurId = allIds.find((id) => id.startsWith('spring/sulfur_spring_large_')) || 'spring/sulfur_spring_large_1';
  const w3 = fakeWorld();
  const sulfurFeature = makeGapG3({
    type: 'minecraft:template',
    templates: [{ data: { id: 'minecraft:' + sulfurId }, weight: 1 }],
  }, {});
  const ok3 = sulfurFeature.place({ world: w3 }, new CarverRandom(42), { x: 0, y: 10, z: 0 });
  const n3 = w3.names();
  ok(ok3 && (n3.get('tuff') || 0) > 0 && [...n3.keys()].some((n) => n.includes('sulfur')),
    'sulfur spring template feature places tuff and sulfur blocks (' + [...n3.keys()].slice(0, 5).join(',') + ')');

  // Rotation from rng chooses a different orientation (at least 2 over
  // seeds). Use an asymmetric 7x5x8 template so the footprint changes.
  const shapes = new Set();
  const iglooFeature = makeGapG3({
    type: 'minecraft:template',
    templates: [{ data: { id: 'minecraft:igloo/top' }, weight: 1 }],
  }, {});
  for (let s = 0; s < 4; s++) {
    const w = fakeWorld();
    const rotRng = { nextInt: (n) => s % n, nextFloat: () => 0.5, nextBoolean: () => false };
    iglooFeature.place({ world: w }, rotRng, { x: 0, y: 0, z: 0 });
    const keys = [...w.cells.entries()].sort((a, b) => a[0] < b[0] ? -1 : 1).map(([k, v]) => k + '=' + v).join(';');
    shapes.add(keys);
  }
  ok(shapes.size >= 2, 'template feature rotation changes with the rng seed (' + shapes.size + ' shapes)');

  const fossilCfg = JSON.parse(fs.readFileSync(root + 'tests/fixtures/263-data/data/minecraft/worldgen/feature/fossil_coal.json', 'utf8'));
  const w4 = fakeWorld();
  // Real FossilFeature checks the 8 bounding-box corners against the world;
  // give the test world a solid ground volume and an OCEAN_FLOOR_WG height.
  w4.minY = -64; w4.height = 384; w4.heightAt = () => 10;
  const stone4 = stateWith263('stone');
  const rawStateAt4 = w4.stateAt.bind(w4);
  w4.stateAt = (x, y, z) => rawStateAt4(x, y, z) || (y <= 20 ? stone4 : 0);
  const fossilFeature = makeGapG4(fossilCfg, {});
  ok(!!fossilFeature && typeof fossilFeature.place === 'function', 'makeGapG4 builds the fossil feature');
  const ok4 = fossilFeature.place({ world: w4 }, new CarverRandom(42), { x: 0, y: 10, z: 0 });
  const n4 = w4.names();
  ok(ok4 && (n4.get('bone_block') || 0) > 0
    && ((n4.get('coal_ore') || 0) + (n4.get('deepslate_coal_ore') || 0) > 0),
    'fossil feature places bone_block and coal ore from real templates (' + w4.cells.size + ')');
}

// ---- 7. Cache and bad pack fallback ------------------------------------
{
  const id = allIds[0];
  const a = getTemplate(id);
  const b = getTemplate(id);
  ok(a === b, 'getTemplate returns the cached object on repeat calls');
  let threw = false;
  try { setTemplatePack(new Uint8Array(32)); } catch { threw = true; }
  ok(threw, 'setTemplatePack throws on bad magic');
  ok(hasTemplatePack() && listTemplateIds().length === 1511 && getTemplate(id) === a,
    'bad pack does not destroy the loaded pack or cache');
  ok(getTemplateRaw('igloo/top').blocks.length > 0, 'getTemplateRaw parses without the LRU cache');
}

console.log(`\ntemplates263: ${fails === 0 ? 'all checks passed' : fails + ' failure(s)'} in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
if (fails) process.exit(1);
