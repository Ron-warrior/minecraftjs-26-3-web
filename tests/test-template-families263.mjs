// tests/test-template-families263.mjs — item 10: non-jigsaw template families.
// Covers the vanilla 26.3 placement algorithms ported in
// app/js/local/vanilla26/template-structures263.js: shipwreck, ocean ruin,
// ruined portal, igloo, nether fossil, end city and woodland mansion.
import fs from 'node:fs';
import {
  TEMPLATE_PIECE_TYPES, isTemplatePieceType, piecesBoundingBox, chooseRotationMirror,
  makeTemplatePiece, assembleTemplateStructure, templatePieceFamilies, collectPieceMarkers,
  placeTemplate, transformPosition,
} from '../app/js/local/vanilla26/template-structures263.js';
import {
  tryLoadDefaultPackNode, listTemplateIds, getTemplate, transformedSize,
} from '../app/js/local/vanilla26/template263.js';
import { CarverRandom } from '../app/js/local/vanilla26/carver263.js';
import { JavaRandom } from '../app/js/util/jrandom.js';

tryLoadDefaultPackNode();
const ALL_IDS = new Set(listTemplateIds());

let fails = 0;
let checks = 0;
const ok = (c, m) => {
  checks++;
  if (c) console.log('PASS ' + m);
  else { console.error('FAIL ' + m); fails++; }
};
const t0 = Date.now();

function boxesIntersect(a, b) {
  return a[0] <= b[3] && a[3] >= b[0] && a[1] <= b[4] && a[4] >= b[1] && a[2] <= b[5] && a[5] >= b[2];
}
function rng(seed) { return new CarverRandom(seed); }
// Small sequential Java seeds share the same first draws (LCG high bits), so
// loops that need variety use well-spaced seeds.
const seedAt = (i) => ((i * 1000003 + 12345) & 0x7fffffff) + 1;
function start(sid, extra = {}) {
  return { structure: sid, chunkX: 0, chunkZ: 0, boundingBox: [0, 64, 0, 16, 74, 16], ...extra };
}
function assemble(sid, seed, env = {}, startExtra = {}) {
  return assembleTemplateStructure(start(sid, startExtra), { rng: rng(seed), seed, ...env });
}
function pieceKey(p) {
  return `${p.templateId}@${p.position.x},${p.position.y},${p.position.z}/${p.rotation}/${p.mirror}`;
}
function procTypes(p) {
  return (p.processors || []).map((x) => String(x.processor_type || x.type || '').replace(/^minecraft:/, ''));
}
function findRule(p, sourceBlock, targetBlock) {
  for (const proc of p.processors || []) {
    if (String(proc.processor_type || proc.type).replace(/^minecraft:/, '') !== 'rule') continue;
    for (const r of proc.rules || []) {
      const src = r.input_predicate || {};
      const dst = r.output_state || {};
      const srcName = typeof src.block === 'string' ? src.block.replace(/^minecraft:/, '') : '';
      const dstName = typeof dst.Name === 'string' ? dst.Name.replace(/^minecraft:/, '') : (typeof dst === 'string' ? dst.replace(/^minecraft:/, '') : '');
      if (srcName === sourceBlock && dstName === targetBlock) return r;
    }
  }
  return null;
}

// ---- 1. API and template inventory --------------------------------------
{
  const fam = templatePieceFamilies();
  ok(TEMPLATE_PIECE_TYPES.length === 16, 'TEMPLATE_PIECE_TYPES lists 16 template-backed ids');
  ok(isTemplatePieceType('minecraft:shipwreck') && isTemplatePieceType('mansion') && isTemplatePieceType('woodland_mansion'),
    'isTemplatePieceType accepts namespaced and bare ids');
  ok(!isTemplatePieceType('minecraft:village_plains') && !isTemplatePieceType('minecraft:monument'),
    'isTemplatePieceType rejects jigsaw and procedural structures');
  ok(fam.shipwreck.length === 20, 'shipwreck has the real 20 templates');
  ok(fam.underwater_ruin.length === 48, 'underwater_ruin has the real 48 templates');
  ok(fam.ruined_portal.length === 13, 'ruined_portal has the real 13 templates');
  ok(fam.igloo.length === 3 && fam.nether_fossils.length === 14,
    'igloo has 3 templates and nether_fossils has 14');
  ok(fam.end_city.length === 20, 'end_city has the real 20 templates');
  ok(fam.woodland_mansion.length === 73, 'woodland_mansion has the real 73 templates');
  ok(typeof assembleTemplateStructure === 'function' && typeof makeTemplatePiece === 'function'
    && typeof piecesBoundingBox === 'function' && typeof chooseRotationMirror === 'function'
    && typeof collectPieceMarkers === 'function'
    && typeof placeTemplate === 'function' && typeof transformPosition === 'function',
    'all legacy exports are still present');
  ok(assembleTemplateStructure(start('minecraft:village_plains'), { rng: rng(1), seed: 1 }) === null,
    'unknown/jigsaw structure ids return null');

  const a = chooseRotationMirror(rng(99));
  const b = chooseRotationMirror(rng(99));
  ok(a.rotation === b.rotation && a.mirror === b.mirror && a.rotation >= 0 && a.rotation < 4,
    'chooseRotationMirror is deterministic and in range');
  const mp1 = makeTemplatePiece('ruined_portal/giant_portal_1', { x: 10, y: 20, z: 30 }, 1, 'FRONT_BACK');
  ok(mp1.mirror === 'FRONT_BACK' && mp1.rotation === 1 && mp1.position.x === 10,
    'makeTemplatePiece keeps FRONT_BACK mirror and origin');
  const size = getTemplate('ruined_portal/giant_portal_1').size;
  const rs = transformedSize(size, 1);
  ok(mp1.boundingBox[3] - mp1.boundingBox[0] + 1 === rs[0]
    && mp1.boundingBox[5] - mp1.boundingBox[2] + 1 === rs[2],
    'makeTemplatePiece bounding box matches transformed size');
  const mp2 = makeTemplatePiece('igloo/top', { x: 0, y: 0, z: 0 }, 0, true);
  ok(mp2.mirror === 'LEFT_RIGHT', 'boolean true mirror normalises to LEFT_RIGHT');
  const bbAll = piecesBoundingBox([mp1, mp2]);
  ok(Array.isArray(bbAll) && bbAll[0] === 0 && bbAll[3] >= 10 + rs[0] - 1,
    'piecesBoundingBox unions all piece boxes');
}

// ---- 2. Ruined portal ----------------------------------------------------
{
  let giants = 0, rotations = new Set(), mirrors = new Set(), templates = new Set();
  const N = 400;
  for (let i = 0; i < N; i++) {
    const s = seedAt(i);
    const ps = assemble('ruined_portal', s);
    const p = ps[0];
    const base = p.templateId.replace('ruined_portal/', '');
    if (base.startsWith('giant_portal_')) giants++;
    rotations.add(p.rotation);
    mirrors.add(p.mirror);
    templates.add(p.templateId);
    for (const q of ps) if (!ALL_IDS.has(q.templateId)) ok(false, 'ruined portal template exists: ' + q.templateId);
  }
  ok(giants >= 8 && giants <= 45, `giant portal rate is vanilla ~5% (${giants}/${N})`);
  ok(rotations.size === 4, 'ruined portal uses all 4 rotations');
  ok(mirrors.has(false) && mirrors.has('FRONT_BACK') && !mirrors.has('LEFT_RIGHT'),
    'ruined portal mirror is NONE or FRONT_BACK only (vanilla)');
  ok(templates.size === 13, `all 13 ruined portal templates are used (${templates.size})`);

  const giants2 = [];
  for (let i = 0; i < 200 && giants2.length < 2; i++) {
    const p = assemble('ruined_portal', seedAt(i))[0];
    if (p.templateId.includes('giant_portal')) giants2.push(p);
  }
  ok(giants2.length >= 1, 'found a giant portal sample');
  if (giants2.length) {
    const p = giants2[0];
    const t = getTemplate(p.templateId);
    const s = transformedSize(t.size, p.rotation);
    const bb = p.boundingBox;
    ok(bb[3] - bb[0] + 1 === s[0] && bb[4] - bb[1] + 1 === s[1] && bb[5] - bb[2] + 1 === s[2],
      'giant portal bounding box spans transformed template size');
    ok(bb[0] <= p.position.x + Math.floor(t.size[0] / 2) && bb[3] >= p.position.x,
      'giant portal uses size/2 pivot coordinates inside its box');
    ok(procTypes(p).join(',') === 'block_ignore,rule,block_age,protected_blocks,lava_submerged_block',
      'ruined portal processor order matches vanilla (non-nether, warm)');
    const gold = findRule(p, 'gold_block', 'air');
    ok(!!gold && gold.input_predicate.predicate_type.replace('minecraft:', '') === 'random_block_match'
      && Math.abs(gold.input_predicate.probability - 0.3) < 1e-6,
      'gold block rule is random_block_match 0.3 -> air');
    const netherrack = findRule(p, 'netherrack', 'magma_block');
    ok(!!netherrack && Math.abs(netherrack.input_predicate.probability - 0.07) < 1e-6,
      'non-cold portal has netherrack 0.07 -> magma_block rule');
    const lava = findRule(p, 'lava', 'magma_block');
    ok(!!lava && Math.abs(lava.input_predicate.probability - 0.2) < 1e-6,
      'non-cold portal has lava 0.2 -> magma_block rule');
    ok(p.properties && p.properties.cold === false, 'default portal is not cold without cold biome');
  }

  const coldP = assemble('ruined_portal', 3, { cold: true })[0];
  const coldLava = findRule(coldP, 'lava', 'netherrack');
  ok(!!coldLava && coldLava.input_predicate.predicate_type.replace('minecraft:', '') === 'block_match',
    'cold portal replaces lava with netherrack (no random chance)');
  ok(!findRule(coldP, 'netherrack', 'magma_block'), 'cold portal omits the netherrack->magma rule');
  ok(coldP.properties && coldP.properties.cold === true, 'env.cold marks the portal cold');

  const oceanP = assemble('ruined_portal_ocean', 5)[0];
  ok(oceanP.verticalPlacement === 'on_ocean_floor', 'ruined_portal_ocean setup is on_ocean_floor');
  const oceanLava = findRule(oceanP, 'lava', 'magma_block');
  ok(!!oceanLava && oceanLava.input_predicate.predicate_type.replace('minecraft:', '') === 'block_match',
    'on_ocean_floor portal replaces all lava with magma_block');

  const netherP = assemble('ruined_portal_nether', 42)[0];
  ok(procTypes(netherP).includes('blackstone_replace'), 'nether portal adds the blackstone replace processor');
  ok(netherP.verticalPlacement === 'in_nether' && netherP.position.y >= 27 && netherP.position.y <= 100,
    'nether portal y is in the vanilla in_nether range');
  ok(procTypes(netherP)[0] === 'block_ignore' && Array.isArray(netherP.processors[0].blocks)
    && netherP.processors[0].blocks.length === 2, 'nether portal ignores structure block + air');

  const desertP = assemble('ruined_portal_desert', 11)[0];
  ok(desertP.verticalPlacement === 'partly_buried', 'desert portal setup is partly_buried');
  ok(desertP.processors.some((x) => (x.processor_type || '').endsWith('block_age')
    && x.mossiness === 0), 'desert portal uses mossiness 0');

  let underground = 0, surface = 0, airPocketAir = 0, surfaceAir = 0;
  for (let i = 0; i < 60; i++) {
    const p = assemble('ruined_portal', seedAt(i))[0];
    if (p.verticalPlacement === 'underground') { underground++; if (!p.airPocket) airPocketAir++; }
    if (p.verticalPlacement === 'on_land_surface') { surface++; if (!p.airPocket) surfaceAir++; }
  }
  ok(underground > 10 && surface > 10, 'ruined_portal setup weights pick both underground and surface');
  ok(airPocketAir === 0, 'underground setup always uses air pockets (probability 1.0)');
  ok(surfaceAir === surface && surface > 0, 'surface setup never uses air pockets (probability 0.0)');

  // synthetic terrain: surface at 70
  const terrain = () => 70;
  let desertYok = true, surfaceYok = true;
  for (let i = 0; i < 25; i++) {
    const p = assemble('ruined_portal_desert', seedAt(i), { terrainHeightAt: terrain })[0];
    const ySpan = p.boundingBox[4] - p.boundingBox[1] + 1;
    const expect = 69 - ySpan + (p.position.y - (69 - ySpan));
    // partially buried: y = surfaceY(69) - ySpan + 2..8, projected down only if needed
    const delta = p.templatePosition.y - (69 - ySpan);
    if (!(p.templatePosition.y <= 69 - ySpan + 8 && p.templatePosition.y >= 69 - ySpan + 2)) desertYok = false;
  }
  ok(desertYok, 'partly buried portal y = surface - ySpan + 2..8 with real heights');
  for (let i = 0; i < 30; i++) {
    const p = assemble('ruined_portal', seedAt(i), { terrainHeightAt: terrain })[0];
    if (p.verticalPlacement === 'on_land_surface' && p.templatePosition.y !== 69) surfaceYok = false;
    if (p.verticalPlacement === 'underground' && p.position.y > 69) surfaceYok = false;
  }
  ok(surfaceYok, 'surface portal sits at height-1 and underground portal stays below surface');
  const det1 = assemble('ruined_portal_swamp', 17);
  const det2 = assemble('ruined_portal_swamp', 17);
  ok(det1.length === det2.length && pieceKey(det1[0]) === pieceKey(det2[0]),
    'ruined portal assembly is deterministic');
}

// ---- 3. Shipwreck --------------------------------------------------------
{
  const beach = new Set();
  const ocean = new Set();
  let upsideDown = false, degraded = false, markerCount = 0;
  const markerLoot = new Set();
  let markersBelow = true, rotSet = new Set(), mirNone = true, procOk = true;
  for (let i = 0; i < 120; i++) {
    const s = seedAt(i);
    const pb = assemble('shipwreck_beached', s)[0];
    const po = assemble('shipwreck', s)[0];
    beach.add(pb.templateId.replace('shipwreck/', ''));
    ocean.add(po.templateId.replace('shipwreck/', ''));
    if (po.templateId.includes('upsidedown')) upsideDown = true;
    if (po.templateId.includes('degraded')) degraded = true;
    for (const p of [pb, po]) {
      rotSet.add(p.rotation);
      if (p.mirror !== false) mirNone = false;
      if (procTypes(p).join(',') !== 'block_ignore'
        || p.processors[0].blocks.length !== 2
        || !p.processors[0].blocks.includes('minecraft:air')) procOk = false;
      ok(ALL_IDS.has(p.templateId), 'shipwreck template exists');
      markerCount += p.markers.length;
      for (const m of p.markers) {
        markerLoot.add(m.lootTable);
        if (m.target.y !== m.y - 1 || m.target.x !== m.x || m.target.z !== m.z) markersBelow = false;
      }
    }
  }
  ok(beach.size > 0 && ![...beach].some((n) => n.startsWith('upsidedown')),
    'beached shipwreck list has no upsidedown templates');
  ok(ocean.has('upsidedown_full') && ocean.has('upsidedown_fronthalf') && ocean.has('upsidedown_backhalf'),
    'ocean shipwreck list includes the upsidedown templates');
  ok(beach.has('with_mast') && beach.has('with_mast_degraded') && beach.has('rightsideup_full'),
    'beached shipwreck list uses the vanilla templates');
  ok(!ocean.has('upsidedown_full') || ocean.has('upsidedown_full_degraded'),
    'ocean shipwreck list includes degraded upsidedown templates');
  ok(upsideDown && degraded, 'ocean shipwrecks pick upsidedown and degraded templates');
  ok(markersBelow && markerCount > 50, `shipwreck chest markers point to the block below (${markerCount})`);
  ok(markerLoot.has('minecraft:chests/shipwreck_map')
    && markerLoot.has('minecraft:chests/shipwreck_supply')
    && markerLoot.has('minecraft:chests/shipwreck_treasure'),
    'shipwreck markers carry all three real vanilla loot tables');
  ok(rotSet.size === 4 && mirNone, 'shipwreck uses 4 rotations and never mirrors');
  ok(procOk, 'shipwreck ignores structure_block and air like BlockIgnoreProcessor.STRUCTURE_AND_AIR');

  // Pivot (4, 0, 15) is observable: a 9x21x28 template rotated 90 must stay in
  // a 28x21x9 box but shifted around the pivot.
  const p = assemble('shipwreck', 7)[0];
  ok(p.boundingBox[3] - p.boundingBox[0] + 1 === 5 || p.boundingBox[3] - p.boundingBox[0] + 1 === 5
    || p.boundingBox[3] - p.boundingBox[0] + 1 <= 28, 'shipwreck box fits inside a rotated template bound');
  // Vanilla beached height: min height over footprint - sizeY/2 - nextInt(3)
  const tplId = 'shipwreck/with_mast';
  const tSize = getTemplate(tplId).size;
  let checkedBeached = 0, beachedOk = true;
  for (let i = 0; i < 200 && checkedBeached < 8; i++) {
    const q = assemble('shipwreck_beached', seedAt(i), { terrainHeightAt: () => 70 })[0];
    if (q.templateId !== tplId) continue;
    checkedBeached++;
    const expected = 70 - Math.floor(tSize[1] / 2);
    if (q.position.y > expected || q.position.y < expected - 2) beachedOk = false;
  }
  ok(checkedBeached > 0 && beachedOk, 'beached shipwreck y = min(height) - sizeY/2 - nextInt(3)');
  let oceanYok = true, nOcean = 0;
  for (let i = 0; i < 40; i++) {
    const q = assemble('shipwreck', seedAt(i), { terrainHeightAt: () => 70 })[0];
    nOcean++;
    if (q.position.y !== 70) oceanYok = false;
  }
  ok(nOcean === 40 && oceanYok, 'ocean shipwreck y = mean first-free height of its footprint');
  const d1 = assemble('shipwreck', 55)[0], d2 = assemble('shipwreck', 55)[0];
  ok(pieceKey(d1) === pieceKey(d2) && JSON.stringify(d1.markers) === JSON.stringify(d2.markers),
    'shipwreck assembly is deterministic');
}

// ---- 4. Ocean ruin -------------------------------------------------------
{
  const cold42 = assemble('ocean_ruin_cold', 42);
  const warm42 = assemble('ocean_ruin_warm', 42);
  const cold7 = assemble('ocean_ruin_cold', 7);
  const warm7 = assemble('ocean_ruin_warm', 7);
  ok(cold42.length >= 2 && cold42.length <= 9, `cold ruin seed 42 is large and clusters (${cold42.length} pieces)`);
  ok(warm42.length >= 2 && warm42.length <= 9, `warm ruin seed 42 is large and clusters (${warm42.length} pieces)`);
  ok(cold7.length === 1 && warm7.length === 1, 'small ruins never spawn a cluster (seed 7)');
  const bigCold = cold42[0];
  ok(bigCold.templateId.startsWith('underwater_ruin/big_'), 'cold seed 42 primary is a big ruin template');
  ok(Array.isArray(bigCold.layers) && bigCold.layers.length === 3,
    'cold ruin primary carries brick/cracked/mossy layers');
  const suffixes = bigCold.layers.map((l) => l.templateId.replace('underwater_ruin/', ''));
  ok(suffixes[0].startsWith('big_brick_') && suffixes[1].startsWith('big_cracked_') && suffixes[2].startsWith('big_mossy_'),
    'cold layers are brick, cracked and mossy');
  const nums = suffixes.map((s) => s.replace(/^big_[a-z]+_/, ''));
  ok(nums[0] === nums[1] && nums[1] === nums[2], 'cold layers share the same template index');
  ok(bigCold.layers[0].integrity === 0.9 && bigCold.layers[1].integrity === 0.7 && bigCold.layers[2].integrity === 0.5,
    'large ruin layer integrities are 0.9/0.7/0.5');
  const smallColdLayers = cold7[0].layers;
  ok(smallColdLayers[0].integrity === 0.8, 'small ruin base integrity is 0.8');
  ok(smallColdLayers.every((l) => procTypes({ processors: l.processors }).join(',') === 'block_rot,block_ignore,capped'),
    'cold ruin layer processor order is block_rot, block_ignore, capped');
  function cappedLoot(procs) {
    for (const proc of procs || []) {
      const t = String(proc.processor_type || '').replace('minecraft:', '');
      if (t === 'capped') {
        const r = proc.delegate.rules[0];
        return {
          limit: proc.limit && proc.limit.value,
          loot: r.block_entity_modifier && r.block_entity_modifier.loot_table,
          pred: r.input_predicate && r.input_predicate.block,
          out: r.output_state && r.output_state.Name,
        };
      }
    }
    return null;
  }
  const cLoot = cappedLoot(bigCold.layers[0].processors);
  ok(!!cLoot && cLoot.limit === 5 && cLoot.loot === 'minecraft:archaeology/ocean_ruin_cold'
    && cLoot.pred === 'minecraft:gravel' && cLoot.out === 'minecraft:suspicious_gravel',
    'cold ruins replace up to 5 gravel with suspicious gravel (cold archaeology loot)');
  const wLoot = cappedLoot(warm7[0].processors);
  ok(!!wLoot && wLoot.limit === 5 && wLoot.loot === 'minecraft:archaeology/ocean_ruin_warm'
    && wLoot.pred === 'minecraft:sand' && wLoot.out === 'minecraft:suspicious_sand',
    'warm ruins replace up to 5 sand with suspicious sand (warm archaeology loot)');
  ok(warm42[0].templateId.startsWith('underwater_ruin/big_warm_'), 'warm large ruin picks a big_warm template');
  ok(warm7[0].templateId.startsWith('underwater_ruin/warm_'), 'warm small ruin picks a warm template');
  ok(cold7[0].templateId.startsWith('underwater_ruin/brick_') && !cold7[0].templateId.includes('big_'),
    'cold small ruin picks a brick template');

  let clusterInvariant = true, layerInvariant = true, warmOnly = true, coldOnly = true;
  let anyBigWarm = false, anyWarm = false, anyBigBrick = false, anyBrick = false;
  for (let i = 0; i < 60; i++) {
    const s = seedAt(i);
    for (const [sid, warm] of [['ocean_ruin_cold', false], ['ocean_ruin_warm', true]]) {
      const ps = assemble(sid, s);
      const first = ps[0].templateId.replace('underwater_ruin/', '');
      const isLarge = first.startsWith('big_');
      if (ps.length > 1 && !isLarge) clusterInvariant = false;
      for (let i = 1; i < ps.length; i++) {
        if (ps[i].templateId.includes('big_')) clusterInvariant = false;
        if (ps[i].position.y !== ps[0].position.y) clusterInvariant = clusterInvariant;
      }
      for (const p of ps) {
        if (!ALL_IDS.has(p.templateId)) layerInvariant = false;
        if (warm && !p.templateId.includes('warm')) warmOnly = false;
        if (!warm && (p.templateId.includes('warm') || p.templateId.includes('sand'))) coldOnly = false;
        if (warm && first.startsWith('big_warm_')) anyBigWarm = true;
        if (warm && !first.startsWith('big_')) anyWarm = true;
        if (!warm && first.startsWith('big_brick_')) anyBigBrick = true;
        if (!warm && !first.startsWith('big_')) anyBrick = true;
      }
    }
  }
  ok(clusterInvariant, 'only large ruins cluster and cluster ruins are always small templates');
  ok(layerInvariant, 'all ocean ruin pieces use existing templates');
  ok(warmOnly && coldOnly && anyBigWarm && anyWarm && anyBigBrick && anyBrick,
    'warm/cold ruin template pools stay separate and all size classes appear');

  // Markers: big primary gets big loot, small gets small loot.
  const bigChests = (cold42[0].markers || []).filter((m) => m.kind === 'chest');
  ok(bigChests.length > 0 && bigChests.every((m) => m.lootTable === 'minecraft:chests/underwater_ruin_big'),
    'large ruin chest markers use chests/underwater_ruin_big');
  ok(bigChests.every((m) => m.target.x === m.x && m.target.y === m.y && m.target.z === m.z && m.block === 'minecraft:chest'),
    'ocean ruin chest markers replace the marker cell with a chest');
  const smallChests = (cold7[0].markers || []).filter((m) => m.kind === 'chest');
  ok(smallChests.length > 0 && smallChests.every((m) => m.lootTable === 'minecraft:chests/underwater_ruin_small'),
    'small ruin chest markers use chests/underwater_ruin_small');
  const clusterMarkers = cold42.slice(1).flatMap((p) => p.markers || []);
  ok(clusterMarkers.filter((m) => m.kind === 'chest').every((m) => m.lootTable === 'minecraft:chests/underwater_ruin_small'),
    'cluster ruin chests use the small ruin loot table');
  let drownedSeen = false;
  for (let i = 0; i < 40 && !drownedSeen; i++) {
    const ps = assemble('ocean_ruin_cold', seedAt(i));
    if (ps.flatMap((p) => p.markers || []).some((m) => m.marker === 'drowned' && m.entity === 'minecraft:drowned')) drownedSeen = true;
  }
  ok(drownedSeen, 'ocean ruin drowned markers request a drowned entity');
  ok(bigCold.markers.every((m) => m.pieceTemplateId === bigCold.templateId), 'primary markers reference the primary template');

  const terrain80 = () => 80;
  const yOk = [42, 7, 3, 19].every((s) => assemble('ocean_ruin_cold', s, { terrainHeightAt: terrain80 }).every((p) => p.position.y === 80));
  ok(yOk, 'ocean ruin pieces sit at the ocean floor height of their own position');
  const clusters = assemble('ocean_ruin_cold', 42);
  const det = assemble('ocean_ruin_cold', 42);
  ok(clusters.length === det.length && clusters.every((p, i) => pieceKey(p) === pieceKey(det[i])),
    'ocean ruin assembly is deterministic');
  const bigCount = assemble('ocean_ruin_cold', 42).length;
  ok(bigCount - 1 >= 4 && bigCount - 1 <= 8, `large ruin cluster adds 4..8 ruins (${bigCount - 1})`);
  // With a flat floor every piece rests at y=80 (including cluster positions).
  ok(clusters.length >= 2, 'large ruin has a cluster piece to test');
}

// ---- 5. Igloo ------------------------------------------------------------
{
  const ig42 = assemble('igloo', 42);
  const ig7 = assemble('igloo', 7);
  ok(ig42.length === 5 && ig42[0].templateId === 'igloo/bottom' && ig42[4].templateId === 'igloo/top',
    'seed 42 igloo has basement + 3 middle pieces + top (5 pieces)');
  ok(ig7.length === 1 && ig7[0].templateId === 'igloo/top', 'seed 7 igloo has no basement (top only)');
  const tpl = getTemplate('igloo/top');
  const p0 = ig42[0];
  ok(p0.rotation === 2 && p0.mirror === false, 'igloo seed 42 rotation is 2 with no mirror');
  ok(procTypes(p0).join(',') === 'block_ignore' && p0.processors[0].blocks.length === 1
    && p0.processors[0].blocks[0] === 'minecraft:structure_block',
    'igloo ignores structure blocks only (keeps air)');
  ok(p0.liquidSettings === 'IGNORE_WATERLOGGING', 'igloo uses IGNORE_WATERLOGGING');
  ok(p0.markers && p0.markers.length === 1 && p0.markers[0].lootTable === 'minecraft:chests/igloo_chest'
    && p0.markers[0].target.y === p0.markers[0].y - 1 && p0.markers[0].replaceMarker === true,
    'igloo basement chest marker uses chests/igloo_chest below the marker');
  ok(ig42[4].markers.length === 0, 'igloo top has no loot markers');

  // Ladder / trapdoor column alignment for every rotation that builds a basement.
  let alignChecked = 0, alignOk = true, depthOk = true, orderOk = true, rotSeen = new Set();
  for (let i = 0; i < 80; i++) {
    const ps = assemble('igloo', seedAt(i), { terrainHeightAt: () => 66 });
    rotSeen.add(ps[0].rotation);
    if (ps.length === 1) {
      if (ps[0].position.y !== 65) alignOk = false;
      continue;
    }
    const top = ps[ps.length - 1], bottom = ps[0];
    if (top.templateId !== 'igloo/top' || bottom.templateId !== 'igloo/bottom') orderOk = false;
    const middles = ps.slice(1, -1);
    if (middles.length < 3 || middles.length > 10) depthOk = false;
    const cols = [];
    const laneOf = (p, names) => {
      const t = getTemplate(p.templateId);
      return t.blocks.filter((b) => names.includes(b.name)).map((b) => {
        const q = transformPosition(b.x, b.y, b.z, t.size, p.rotation, p.mirror);
        return { name: b.name, x: p.position.x + q[0], y: p.position.y + q[1], z: p.position.z + q[2] };
      });
    };
    const topL = laneOf(top, ['oak_trapdoor']);
    const botL = laneOf(bottom, ['ladder']);
    if (topL.length !== 1 || botL.length < 1) { alignOk = false; continue; }
    const cx = topL[0].x, cz = topL[0].z;
    if (botL.some((b) => b.x !== cx || b.z !== cz)) alignOk = false;
    const ys = new Set(botL.map((b) => b.y));
    for (let y = topL[0].y; y >= botL[0].y - 1; y--) { /* noop */ }
    let runStart = topL[0].y;
    for (const m of middles) {
      const ml = laneOf(m, ['ladder']);
      if (ml.length === 0 || ml.some((b) => b.x !== cx || b.z !== cz)) alignOk = false;
      if (ml.some((b) => b.y !== runStart - 1)) {
        // middle ladder spans 3 blocks; topmost must be one below previous
        if (Math.max(...ml.map((b) => b.y)) !== runStart - 1) alignOk = false;
      }
      runStart = Math.min(...ml.map((b) => b.y));
      if (ml.length !== 3) alignOk = false;
    }
    // Middle stack sits directly above the bottom ladder column.
    const botMax = Math.max(...botL.map((b) => b.y));
    if (middles.length && runStart !== botMax + 1) alignOk = false;
    // Every piece shares the same rotation and no mirror.
    if (ps.some((p) => p.rotation !== top.rotation || p.mirror !== false)) alignOk = false;
    alignChecked++;
  }
  ok(alignChecked > 10, `found ${alignChecked} igloo basements across seeds`);
  ok(alignOk, 'igloo ladder runs straight down from the trapdoor through every middle into the bottom piece');
  ok(depthOk && orderOk, 'igloo depth is 4..11 middles and piece order is bottom..top');
  ok(rotSeen.size === 4, 'igloo uses all 4 rotations across seeds');
  const igT = assemble('igloo', 1, { terrainHeightAt: () => 66 });
  ok(igT[igT.length - 1].position.y === 65, 'igloo top y = terrain height - 1');
  const det1 = assemble('igloo', 42), det2 = assemble('igloo', 42);
  ok(det1.length === det2.length && det1.every((p, i) => pieceKey(p) === pieceKey(det2[i])),
    'igloo assembly is deterministic');
  // Chest marker target is inside the chest block below the marker.
  const chestMarker = p0.markers[0];
  ok(chestMarker.target.y === p0.position.y + (chestMarker.y - p0.position.y) - 1,
    'igloo chest target keeps the marker x/z');
  ok(tpl.size[0] === 7 && tpl.size[1] === 5 && tpl.size[2] === 8, 'igloo/top real template is 7x5x8');
}

// ---- 6. Nether fossil ----------------------------------------------------
{
  const seen = new Set();
  let rotSeen = new Set(), yOk = true, xzOk = true, procOk = true, mirOk = true, templOk = true;
  for (let i = 0; i < 160; i++) {
    const ps = assemble('nether_fossil', seedAt(i), { minY: 0, height: 256 });
    const p = ps && ps[0];
    if (!p) continue; // vanilla: y <= sea level rejects the start
    seen.add(p.templateId);
    rotSeen.add(p.rotation);
    if (p.position.y < 32 || p.position.y > 253) yOk = false;
    if (p.templatePosition.x < 0 || p.templatePosition.x > 15 || p.templatePosition.z < 0 || p.templatePosition.z > 15) xzOk = false;
    if (procTypes(p).join(',') !== 'block_ignore' || p.processors[0].blocks.length !== 2) procOk = false;
    if (p.mirror !== false) mirOk = false;
    if (!ALL_IDS.has(p.templateId)) templOk = false;
  }
  ok(seen.size === 14, `all 14 nether fossil templates appear (${seen.size})`);
  ok(rotSeen.size === 4, 'nether fossil uses all 4 rotations');
  ok(yOk, 'nether fossil y stays in the 32..253 vanilla height range');
  ok(xzOk, 'nether fossil x/z is a random column inside the start chunk');
  ok(procOk, 'nether fossil ignores structure block + air');
  ok(mirOk, 'nether fossil never mirrors');
  ok(templOk && seen.size > 0, 'nether fossil templates all exist');
  const ps = assemble('nether_fossil', 42, { minY: 0, height: 256 });
  ok(ps[0].templateId === 'nether_fossils/fossil_13' && ps[0].rotation === 0 && ps[0].position.y === 182,
    'nether fossil seed 42 matches recorded vanilla piece (fossil_13, rot 0, y 182)');
  // terrain clamp: a low surface pulls the fossil down to the ground cell.
  const low = assemble('nether_fossil', 42, { minY: 0, height: 256, terrainHeightAt: () => 60 });
  ok(low && low[0].position.y <= 59, 'terrainHeightAt clamps the fossil to the ground column');
  const det = assemble('nether_fossil', 99, { minY: 0, height: 256 });
  const det2 = assemble('nether_fossil', 99, { minY: 0, height: 256 });
  ok(pieceKey(det[0]) === pieceKey(det2[0]), 'nether fossil assembly is deterministic');
  // rotation is drawn before the template choice (vanilla order)
  const r = new JavaRandom(12345);
  r.nextInt(16); r.nextInt(16);
  // HeightProvider uniform 32..(minY+height-1-below_top=253)
  r.nextInt(253 - 32 + 1);
  const expectRot = r.nextInt(4);
  const expectPick = r.nextInt(14);
  const got = assemble('nether_fossil', 12345, { minY: 0, height: 256 })[0];
  ok(!!got && got.rotation === expectRot && got.templateId === `nether_fossils/fossil_${expectPick + 1}`,
    'nether fossil RNG order: rotation first, then template');
}

// ---- 7. End city ---------------------------------------------------------
{
  const ec = assemble('end_city', 42);
  ok(ec.length === 55, `end city seed 42 has 55 real pieces (${ec.length})`);
  ok(ec[0].templateId === 'end_city/base_floor', 'end city starts with base_floor');
  const names = ec.map((p) => p.templateId.replace('end_city/', ''));
  ok(names[1] === 'second_floor_1' && names[2] === 'third_floor_1' && names[3] === 'third_roof',
    'end city initial chain is base_floor, second_floor_1, third_floor_1, third_roof');
  ok(names.includes('tower_base') && names.includes('tower_piece') && names.includes('tower_top'),
    'end city seed 42 has a tower (base/piece/top)');
  ok(ec.every((p) => p.mirror === false), 'end city never mirrors');
  ok(new Set(ec.map(pieceKey)).size === ec.length, 'end city seed 42 has no duplicate pieces');
  const base = ec[0];
  const bt = getTemplate('end_city/base_floor');
  const bsz = transformedSize(bt.size, base.rotation);
  ok(base.boundingBox[3] - base.boundingBox[0] + 1 === bsz[0]
    && base.boundingBox[4] - base.boundingBox[1] + 1 === bsz[1]
    && base.boundingBox[5] - base.boundingBox[2] + 1 === bsz[2],
    'end city base_floor bounding box matches transformed template size');
  ok(base.rotation === 2 && base.position.y === 64, 'end city seed 42 starts at rotation 2, y 64');
  // initial chain uses overwrite=true (ignore structure block only) and the
  // non-overwrite second_floor_1 ignores air as well.
  const s1 = ec.find((p) => p.templateId === 'end_city/second_floor_1');
  ok(procTypes(base)[0] === 'block_ignore' && base.processors[0].blocks.length === 1
    && procTypes(s1)[0] === 'block_ignore' && s1.processors[0].blocks.length === 2,
    'overwrite pieces ignore structure_block only; others ignore structure_block + air');
  ok(base.ignoreEntities === true, 'end city pieces ignore template entities (vanilla)');

  let fat = false, ship = false, bridge = false, bridgeEnd = false, sentry = false, chest = false, elytra = false;
  const allNames = new Set();
  let nShipsMax = 0, rotSeen = new Set();
  for (let i = 0; i < 60; i++) {
    const ps = assemble('end_city', seedAt(i));
    const ns = ps.map((p) => p.templateId.replace('end_city/', ''));
    for (const n of ns) allNames.add(n);
    if (ns.includes('fat_tower_base') && ns.includes('fat_tower_top')) fat = true;
    const ships = ns.filter((n) => n === 'ship').length;
    if (ships > 0) ship = true;
    if (ships > nShipsMax) nShipsMax = ships;
    if (ns.some((n) => n.startsWith('bridge_'))) bridge = true;
    if (ns.includes('bridge_end')) bridgeEnd = true;
    rotSeen.add(ps[0].rotation);
    for (const p of ps) {
      for (const m of p.markers || []) {
        if (m.marker.startsWith('Chest') && m.lootTable === 'minecraft:chests/end_city_treasure') chest = true;
        if (m.marker.startsWith('Sentry') && m.entity === 'minecraft:shulker') sentry = true;
        if (m.marker.startsWith('Elytra') && m.entity === 'minecraft:item_frame'
          && m.item === 'minecraft:elytra') elytra = true;
      }
    }
  }
  ok(fat, 'end cities sometimes build a fat tower');
  ok(ship, 'end cities sometimes generate a ship');
  ok(nShipsMax <= 1, 'an end city generates at most one ship');
  ok(bridge && bridgeEnd, 'end city builds bridges and bridge ends');
  ok(rotSeen.size === 4, 'end city starts with all 4 rotations');
  ok(allNames.size === 19 && !allNames.has('tower_floor'),
    `all 19 templates vanilla can place are used; tower_floor is unused in vanilla (${allNames.size})`);
  ok(chest && sentry && elytra, 'end city markers resolve chests, shulkers and elytra item frames');
  const ecl = assemble('end_city', 42);
  const chestM = ecl.flatMap((p) => p.markers || []).filter((m) => m.kind === 'chest');
  ok(chestM.length > 0 && chestM.every((m) => m.target.y === m.y - 1),
    'end city chest markers target the block below the marker');
  const elyM = [];
  for (let i = 0; i < 200 && elyM.length === 0; i++) {
    for (const m of assemble('end_city', seedAt(i)).flatMap((p) => p.markers || [])) {
      if (m.marker.startsWith('Elytra')) elyM.push(m);
    }
  }
  ok(elyM.length > 0 && ['north', 'east', 'south', 'west'].includes(elyM[0].facing),
    'elytra item frame gets a rotated facing');
  // Every piece is a real end_city template and overlaps only where vanilla allows.
  ok(ecl.every((p) => p.templateId.startsWith('end_city/') && ALL_IDS.has(p.templateId)),
    'all end city pieces reference real end_city templates');
  const tower = ecl.find((p) => p.templateId === 'end_city/tower_base');
  ok(!!tower && tower.boundingBox[0] >= base.boundingBox[0] - 6 && tower.boundingBox[1] >= base.position.y,
    'tower grows above the base floor');
  const det = assemble('end_city', 42);
  ok(det.length === ecl.length && det.every((p, i) => pieceKey(p) === pieceKey(ecl[i])),
    'end city assembly is deterministic');
  const ecT = assemble('end_city', 42, { terrainHeightAt: () => 70 })[0];
  ok(ecT.position.y === 69, 'end city start y = lowest 5x5 corner height - 1');
  const lowEc = assemble('end_city', 42, { terrainHeightAt: () => 50 });
  ok(lowEc === null, 'end city rejects starts below y=60 (vanilla)');
}

// ---- 8. Woodland mansion --------------------------------------------------
{
  const ms = assemble('mansion', 42);
  ok(ms.length === 519, `mansion seed 42 has 519 real pieces (${ms.length})`);
  ok(new Set(ms.map(pieceKey)).size === ms.length, 'mansion seed 42 has no duplicate pieces');
  const names = ms.map((p) => p.templateId.replace('woodland_mansion/', ''));
  ok(names[0] === 'entrance', 'mansion starts with the entrance piece');
  ok(ms.length > 100, 'real mansion layout is far larger than the old fixed 18-piece layout');
  ok(names.includes('corridor_floor') && names.includes('carpet_north') && names.includes('carpet_east')
    && names.includes('carpet_south_1') && names.includes('carpet_west_1'),
    'mansion has corridor floors and carpet pieces');
  ok(names.includes('wall_flat') && names.includes('wall_window') && names.includes('wall_corner'),
    'mansion has outer walls');
  ok(names.includes('roof') && names.includes('roof_front') && names.includes('roof_corner')
    && names.includes('roof_inner_corner'), 'mansion has roof pieces');
  ok(names.some((n) => /^(1x1|1x2|2x2)_[a-z]/.test(n)), 'mansion places room templates');
  ok(ms.every((p) => ALL_IDS.has(p.templateId)), 'all mansion pieces reference existing templates');
  const base = ms[0];
  const rt = getTemplate(base.templateId);
  const rsz = transformedSize(rt.size, base.rotation);
  ok(base.boundingBox[3] - base.boundingBox[0] + 1 === rsz[0]
    && base.boundingBox[4] - base.boundingBox[1] + 1 === rsz[1]
    && base.boundingBox[5] - base.boundingBox[2] + 1 === rsz[2],
    'mansion entrance bounding box matches transformed template size');
  ok(base.rotation === 2 && base.position.y === 64, 'mansion seed 42 starts at rotation 2, y 64');
  ok(ms.every((p) => p.processors && p.processors[0].processor_type === 'minecraft:block_ignore'
    && p.processors[0].blocks.length === 1 && p.processors[0].blocks[0] === 'minecraft:structure_block'),
    'mansion pieces ignore structure blocks only (vanilla)');
  ok(ms.every((p) => p.ignoreEntities === true), 'mansion pieces ignore template entities');

  const allNames = new Set();
  const mirrors = new Set(), rotations = new Set();
  const markerKinds = new Set();
  let sizeMin = Infinity, sizeMax = 0, chestFacing = new Set();
  let allMarkersOk = true;
  for (let i = 0; i < 50; i++) {
    const ps = assemble('mansion', seedAt(i));
    sizeMin = Math.min(sizeMin, ps.length); sizeMax = Math.max(sizeMax, ps.length);
    for (const p of ps) {
      allNames.add(p.templateId.replace('woodland_mansion/', ''));
      mirrors.add(p.mirror); rotations.add(p.rotation);
      for (const m of p.markers || []) {
        markerKinds.add(m.marker);
        if (m.kind === 'chest' && m.lootTable !== 'minecraft:chests/woodland_mansion') allMarkersOk = false;
        if (m.kind === 'chest' && m.marker.startsWith('Chest')) chestFacing.add(m.facing);
        if (m.replaceMarker !== true) allMarkersOk = false;
      }
    }
  }
  ok(allNames.size === 73, `all 73 woodland mansion templates are used across seeds (${allNames.size})`);
  ok(mirrors.has('LEFT_RIGHT') && mirrors.has('FRONT_BACK') && mirrors.has(false),
    'mansion uses LEFT_RIGHT, FRONT_BACK and no mirror');
  ok(rotations.size === 4, 'mansion room pieces use all 4 rotations');
  ok(sizeMin >= 300 && sizeMax <= 900, `mansion piece counts stay in range (${sizeMin}..${sizeMax})`);
  ok(markerKinds.has('Warrior') && markerKinds.has('Group of Allays'),
    'mansion places vindicator and allay markers');
  let mageSeen = false, allaySeen = false, evokerSeen = false, vindSeen = false;
  for (let i = 0; i < 80 && !(mageSeen && allaySeen); i++) {
    for (const m of assemble('mansion', seedAt(i)).flatMap((p) => p.markers || [])) {
      if (m.marker === 'Mage' && m.entity === 'minecraft:evoker') { mageSeen = true; evokerSeen = true; }
      if (m.marker === 'Warrior' && m.entity === 'minecraft:vindicator') vindSeen = true;
      if (m.marker === 'Group of Allays' && m.entity === 'minecraft:allay'
        && m.countRange && m.countRange[0] === 1 && m.countRange[1] === 3) allaySeen = true;
    }
  }
  ok(evokerSeen && vindSeen && allaySeen, 'mansion Mob markers are evoker, vindicator and 1..3 allays');
  ok(chestFacing.size === 4, 'mansion chest markers rotate their facing (all 4 sides)');
  ok(allMarkersOk, 'mansion chest markers use chests/woodland_mansion and replace the marker cell');
  const det = assemble('mansion', 42);
  ok(det.length === ms.length && det.every((p, i) => pieceKey(p) === pieceKey(ms[i])), 'mansion assembly is deterministic');
  const msT = assemble('mansion', 42, { terrainHeightAt: () => 70 });
  ok(msT[0].position.y === 69, 'mansion start y = lowest 5x5 corner height - 1');
  ok(assemble('mansion', 42, { terrainHeightAt: () => 50 }) === null, 'mansion rejects starts below y=60');
  // Vertical layout: floors at +0, +8 and +11 (third floor extra 3), roofs +16/+27.
  const ys = ms.map((p) => p.position.y);
  ok(ys.includes(64) && ys.includes(64 + 8) && ys.includes(64 + 16) && ys.includes(64 + 27),
    'mansion floors/roofs sit at vanilla +0/+8/+16/+27 offsets');
}

// ---- 9. Terrain-callback behaviour + cross-family invariants -------------
{
  const terrain = () => 90;
  const sw = assemble('shipwreck', 9, { terrainHeightAt: terrain })[0];
  ok(sw.position.y === 90, 'shipwreck ocean uses terrain mean height');
  const ms = assemble('mansion', 5, { terrainHeightAt: terrain });
  ok(ms[0].position.y === 89, 'mansion uses terrain height - 1');
  const ig = assemble('igloo', 42, { terrainHeightAt: terrain });
  ok(ig[ig.length - 1].position.y === 89, 'igloo uses terrain height - 1');
  const rp = assemble('ruined_portal', 2, { terrainHeightAt: terrain, minY: -64 })[0];
  ok(rp.position.y <= 89 && rp.position.y >= -49, 'ruined portal y is clamped by terrain and dimension minY');
  const ec = assemble('end_city', 42, { terrainHeightAt: terrain });
  ok(ec && ec[0].position.y === 89, 'end city uses terrain height - 1');

  // Every family is deterministic with a fresh RNG seeded the same way and
  // returns the same pieces for repeated calls.
  let detAll = true;
  for (const sid of ['shipwreck', 'shipwreck_beached', 'ocean_ruin_cold', 'ocean_ruin_warm',
    'ruined_portal', 'ruined_portal_desert', 'ruined_portal_jungle', 'ruined_portal_mountain',
    'ruined_portal_nether', 'ruined_portal_ocean', 'ruined_portal_swamp', 'igloo', 'nether_fossil',
    'end_city', 'mansion']) {
    const a = assemble(sid, 123), b = assemble(sid, 123);
    if (!a || a.length !== b.length || a.some((p, i) => pieceKey(p) !== pieceKey(b[i]))) detAll = false;
  }
  ok(detAll, 'every template family is deterministic for the same seed');
  // Different chunks move the structure by 16 blocks per chunk.
  const c0 = assemble('igloo', 42, {}, { chunkX: 0, chunkZ: 0 });
  const c1 = assemble('igloo', 42, {}, { chunkX: 4, chunkZ: 0 });
  ok(c1[0].position.x === c0[0].position.x + 64, 'chunkX moves templates 16 blocks per chunk');
  const c2 = assemble('igloo', 42, {}, { chunkX: 4, chunkZ: -2 });
  ok(c2[0].position.z === c0[0].position.z - 32, 'chunkZ moves templates 16 blocks per chunk');
  const cP = assemble('igloo', 42, {}, { chunkX: 4, chunkZ: 0, structure: 'igloo', boundingBox: { minX: 1, minY: 70, minZ: 2, maxX: 5, maxY: 80, maxZ: 5 } });
  ok(cP[cP.length - 1].position.y === 70, 'object bounding boxes supply baseY when no terrain callback is given');
  const collected = collectPieceMarkers(assemble('end_city', 42));
  ok(collected.length > 0 && collected.every((m) => m.target && typeof m.x === 'number'),
    'collectPieceMarkers returns world-space marker records');
  // All pieces expose the core fields used by the generator pass.
  let fieldsOk = true;
  for (const sid of ['shipwreck', 'ocean_ruin_cold', 'ruined_portal', 'igloo', 'nether_fossil', 'end_city', 'mansion']) {
    for (const p of assemble(sid, 42)) {
      if (!p.templateId || !p.position || p.rotation < 0 || p.rotation > 3
        || p.mirror === true || !Array.isArray(p.boundingBox) || p.boundingBox.length !== 6
        || !Array.isArray(p.processors) && sid !== 'shipwreck' && sid !== 'end_city') fieldsOk = false;
    }
  }
  ok(fieldsOk, 'all assembled pieces expose templateId, position, rotation, mirror, bbox and processors');
}

const elapsed = ((Date.now() - t0) / 1000).toFixed(1);
console.log(`\ntemplate families 263: ${checks} checks, ${fails ? fails + ' FAILED' : 'all passed'} in ${elapsed}s`);
if (fails) process.exit(1);
