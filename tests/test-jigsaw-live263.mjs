// 26.3 jigsaw/template live pass gate (item 10).
// Run: node tests/test-jigsaw-live263.mjs
//
// Covers the real structure_set parameters, biome/dimension gates for all 52
// structure defs, fixed-seed real starts and jigsaw assembly (village, trial
// chambers, pillager outpost, ancient city, trail ruins, abandoned camp), the
// chunk side-channel records (block entities, chests, trial spawners, vaults,
// template entities), terrain adaptation, the Rust template painter fallback
// flag, and Nether/End dimension gating.
import fs from 'node:fs';

const root = process.cwd() + '/';
globalThis.__MCRS_WASM_BYTES__ = new Uint8Array(fs.readFileSync(root + 'app/mcrs/pkg/mcjs_core.wasm'));
const { loadMcrs } = await import(root + 'app/mcrs/loader.js');
await loadMcrs();
const { createGenerator263Adapter } = await import(root + 'app/js/local/gen263.js');
const { createTemplatePass263 } = await import(root + 'app/js/local/vanilla26/templates-pass263.js');
const { FeatureWorld263 } = await import(root + 'app/js/local/vanilla26/features263.js');
const T = await import(root + 'app/js/local/vanilla26/template263.js');
const J = await import(root + 'app/js/local/vanilla26/jigsaw263.js');
const S = await import(root + 'app/js/local/vanilla26/structures263.js');
const B = await import(root + 'app/js/local/vanilla26/beardifier263.js');
const { templatePaintStats } = await import(root + 'app/js/local/vanilla26/templates-wasm263.js');
const { blockForState, defaultState263, initBlocks263, isAir263 } = await import(root + 'app/js/modules/shared.js');

const load = (p) => JSON.parse(fs.readFileSync(root + p, 'utf8'));
const data = load('app/data/gen263.json');
const blocks263 = load('app/data/mc263-blocks.json');
const biomes263 = load('app/data/mc263-biomes.json');
const blocks18 = load('app/data/blocks.json');
const biomes18 = load('app/data/biomes.json');
const structure2Tables = new Uint8Array(fs.readFileSync(root + 'app/data/mc263-structures2.bin'));
const lootTables = load('app/data/mc263-structure-loot.json').tables;
initBlocks263(blocks263);
T.tryLoadDefaultPackNode();

const FIX = 'tests/fixtures/263-data/data/minecraft/worldgen/';
const biomeTags = new Map(Object.entries(data.biomeTags).map(([k, v]) => [k, new Set(v)]));
const stripNs = (s) => String(s ?? '').replace(/^minecraft:/, '');
const bare = stripNs;
const templateIds = new Set(T.listTemplateIds());
const KNOWN_MISSING = new Set(['ancient_city/walls/intact_horizontal_wall_stairs_5']);

let checks = 0, fails = 0;
const t0 = Date.now();
const ok = (c, m) => {
  checks++;
  if (c) console.log('PASS ' + m);
  else { console.error('FAIL ' + m); fails++; }
};

function makeAdapter(seed, withS2 = true) {
  return createGenerator263Adapter({
    seed: String(seed), data, blocks263, biomes263, blocks18, biomes18,
    structure2Tables: withS2 ? structure2Tables : null,
  });
}
const adapters = new Map();
function adapterFor(seed, withS2 = true) {
  const key = seed + '|' + (withS2 ? 1 : 0);
  if (!adapters.has(key)) adapters.set(key, makeAdapter(seed, withS2));
  return adapters.get(key);
}
const chunkCache = new Map();
function chunkOf(adapter, seed, cx, cz) {
  const k = seed + '|' + cx + ',' + cz;
  let c = chunkCache.get(k);
  if (!c) { c = adapter.genChunkNative(cx, cz); chunkCache.set(k, c); }
  return c;
}

function stateAtNative(ch, x, y, z) {
  if (y < -64 || y > 319) return 0;
  const sec = (ch.sections263 || ch.sections)[(y + 64) >> 4];
  if (!sec) return 0;
  return sec[(((y + 64) & 15) << 8) | ((z & 15) << 4) | (x & 15)] | 0;
}
function nameAt(ch, x, y, z) {
  return stripNs(blockForState(stateAtNative(ch, x, y, z))?.name || '');
}
function countInChunk(ch, name) {
  let n = 0;
  for (let y = -64; y <= 319; y++) {
    for (let z = 0; z < 16; z++) for (let x = 0; x < 16; x++) {
      if (nameAt(ch, x, y, z) === name) n++;
    }
  }
  return n;
}
function topNames(ch, limit = 8) {
  const m = new Map();
  for (let y = -64; y <= 319; y++) {
    for (let z = 0; z < 16; z++) for (let x = 0; x < 16; x++) {
      const s = stateAtNative(ch, x, y, z);
      if (!s || isAir263(s)) continue;
      const n = stripNs(blockForState(s)?.name || '');
      if (n) m.set(n, (m.get(n) || 0) + 1);
    }
  }
  return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, limit);
}
const tplBlockCache = new Map();
function templateHasBlock(id, name) {
  const k = id + '|' + name;
  if (tplBlockCache.has(k)) return tplBlockCache.get(k);
  let has = false;
  try { has = (T.getTemplate(id).blocks || []).some((b) => b.name === name); } catch { has = false; }
  tplBlockCache.set(k, has);
  return has;
}
function pieceChunkKeys(pieces, filterFn = null) {
  const keys = new Set();
  for (const p of pieces || []) {
    if (filterFn && !filterFn(p)) continue;
    const b = p.boundingBox;
    if (!b) continue;
    for (let cx = b[0] >> 4; cx <= b[3] >> 4; cx++) {
      for (let cz = b[2] >> 4; cz <= b[5] >> 4; cz++) keys.add(cx + ',' + cz);
    }
  }
  return keys;
}
function jsonSafe(v) {
  try { return JSON.stringify(v) !== undefined; } catch { return false; }
}
function recursiveCheck(v, bad) {
  if (typeof v === 'bigint') { bad.push('bigint'); return; }
  if (typeof v === 'function' || typeof v === 'symbol') { bad.push(typeof v); return; }
  if (v && typeof v === 'object') {
    if (ArrayBuffer.isView(v)) { bad.push('typed-array'); return; }
    for (const k of Object.keys(v)) recursiveCheck(v[k], bad);
  }
}
// ---- 1. real structure_set parameters -------------------------------------
{
  const setFiles = fs.readdirSync(FIX + 'structure_set').filter((f) => f.endsWith('.json')).sort();
  ok(setFiles.length === 21, 'fixture has 21 real structure sets');
  ok(S.SETS.length === 21, 'SETS exports 21 real structure sets from the template pack');
  const byName = new Map(S.SETS.map((s) => [s.name, s]));
  const bad = [];
  for (const f of setFiles) {
    const name = f.replace(/\.json$/, '');
    const j = load(FIX + 'structure_set/' + f);
    const s = byName.get(name);
    const p = j.placement || {};
    if (!s) { bad.push(name + ':missing'); continue; }
    const spread = stripNs(p.spread_type || 'linear') === 'triangular' ? 'triangular' : 'linear';
    const reduction = stripNs(p.frequency_reduction_method || 'default');
    const entries = (j.structures || []).map((e) => ({ structure: 'minecraft:' + stripNs(e.structure), weight: e.weight ?? 1 }));
    const excl = p.exclusion_zone ? { chunkCount: p.exclusion_zone.chunk_count | 0, otherSet: stripNs(p.exclusion_zone.other_set) } : undefined;
    if (s.spacing !== (p.spacing ?? 1)) bad.push(name + ':spacing');
    if (s.separation !== (p.separation ?? 0)) bad.push(name + ':separation');
    if (s.salt !== (p.salt ?? 0)) bad.push(name + ':salt');
    if (s.frequency !== (p.frequency ?? 1)) bad.push(name + ':frequency');
    if (s.reduction !== reduction) bad.push(name + ':reduction');
    if (s.spread !== spread) bad.push(name + ':spread');
    if (JSON.stringify(s.entries) !== JSON.stringify(entries)) bad.push(name + ':entries');
    if (JSON.stringify(s.exclusionZone) !== JSON.stringify(excl)) bad.push(name + ':exclusion_zone');
    if (name === 'buried_treasures' && JSON.stringify(s.locateOffset) !== JSON.stringify(p.locate_offset)) bad.push(name + ':locate_offset');
    if (name === 'strongholds' && (s.placementType !== 'concentric_rings' || s.distance !== (p.distance | 0) || s.count !== (p.count | 0))) bad.push(name + ':concentric_rings');
    if (name !== 'strongholds' && s.placementType !== 'random_spread') bad.push(name + ':type');
  }
  ok(bad.length === 0, 'all 21 SETS match their real structure_set JSON (spacing/separation/salt/frequency/reduction/spread/entries/exclusion zone)' + (bad.length ? ' bad=' + bad.slice(0, 6).join(',') : ''));
  ok(S.SETS.slice(0, 14).map((s) => s.name).join(',') ===
    'mineshafts,buried_treasures,desert_pyramids,jungle_temples,igloos,swamp_huts,ocean_monuments,ocean_ruins,shipwrecks,ruined_portals,pillager_outposts,villages,trial_chambers,abandoned_camp',
    'first 14 set names keep the existing feature-seed order');
  ok(S.S2_OWNED_SETS.size === 7 && S.S2_OWNED_SETS.has('ancient_cities') && S.S2_OWNED_SETS.has('end_cities') && S.S2_OWNED_SETS.has('nether_complexes'),
    'the 7 structures2-owned sets are marked so JS placement does not duplicate them');
  ok(byName.get('trial_chambers').spacing === 34 && byName.get('trial_chambers').separation === 12 && byName.get('trial_chambers').salt === 94251327,
    'trial_chambers set keeps spacing 34 / separation 12 / salt 94251327');
  ok(byName.get('pillager_outposts').frequency === 0.2 && byName.get('pillager_outposts').reduction === 'legacy_type_1' &&
    byName.get('pillager_outposts').exclusionZone.chunkCount === 10 && byName.get('pillager_outposts').exclusionZone.otherSet === 'villages',
    'pillager_outposts keeps frequency 0.2, legacy_type_1 and the 10-chunk villages exclusion zone');
  ok(byName.get('nether_complexes').entries.some((e) => e.structure === 'minecraft:bastion_remnant' && e.weight === 3) &&
    byName.get('nether_complexes').entries.some((e) => e.structure === 'minecraft:fortress' && e.weight === 2),
    'nether_complexes weights are fortress 2 / bastion_remnant 3');
  ok(S.refreshSets263() === true && S.SETS.length === 21, 'refreshSets263 rebuilds from the pack in place');
}

// ---- 2. biome and dimension gates for all 52 structure defs --------------
{
  const defs = S.structureDefs263();
  ok(Object.keys(defs).length === 52, 'structureDefs263 returns all 52 real structure definitions');
  ok(defs.trial_chambers.biomes === '#minecraft:has_structure/trial_chambers' &&
    defs.village_plains.biomes === '#minecraft:has_structure/village_plains' &&
    defs.bastion_remnant.biomes === '#minecraft:has_structure/bastion_remnant' &&
    defs.end_city.biomes === '#minecraft:has_structure/end_city',
    'structure defs carry their real biomes tag');
  const bad = [];
  for (const id of Object.keys(defs)) {
    const info = S.structureDefBiomes263(id, biomeTags);
    if (!info.tag || !info.biomes.length) { bad.push(id + ':empty'); continue; }
    if (!data.biomeTags[info.tag]) bad.push(id + ':tag-missing');
    if (S.structureTag(id) !== info.tag) bad.push(id + ':tag-mismatch');
    for (const b of info.biomes) {
      if (!S.biomeAllowedForStructure263(id, b, biomeTags)) bad.push(id + ':self-reject:' + b);
    }
    const wrong = ['ocean', 'badlands', 'the_void', 'nether_wastes', 'plains', 'taiga']
      .find((b) => !info.biomes.includes(b) && !S.biomeAllowedForStructure263(id, b, biomeTags));
    if (!wrong) bad.push(id + ':no-wrong-biome');
  }
  ok(bad.length === 0, 'every one of the 52 structure defs accepts its tag biomes and rejects other biomes' + (bad.length ? ' bad=' + bad.slice(0, 6).join(',') : ''));

  const dims = [
    ['minecraft:bastion_remnant', [1]], ['minecraft:nether_fossil', [1]],
    ['minecraft:ruined_portal_nether', [1]], ['minecraft:end_city', [2]],
    ['minecraft:fortress', [1]], ['minecraft:village_plains', [0]],
  ];
  let dimBad = [];
  for (const [id, want] of dims) {
    const got = S.structureDimensions263(id);
    if (JSON.stringify(got) !== JSON.stringify(want)) dimBad.push(id + ':' + got.join(','));
    for (const d of [0, 1, 2]) {
      if (S.dimensionAllowsStructure263(id, d) !== (d === want[0])) dimBad.push(id + ':dim' + d);
    }
  }
  ok(dimBad.length === 0, 'Nether/End-only structure types are restricted to their dimension' + (dimBad.length ? ' bad=' + dimBad.join(',') : ''));
  ok(S.dimensionAllowsStructure263('minecraft:bastion_remnant', 1) && !S.dimensionAllowsStructure263('minecraft:bastion_remnant', 0) &&
    !S.dimensionAllowsStructure263('minecraft:nether_fossil', 0) && !S.dimensionAllowsStructure263('minecraft:ruined_portal_nether', 0) &&
    !S.dimensionAllowsStructure263('minecraft:end_city', 0) && !S.dimensionAllowsStructure263('minecraft:end_city', 1) &&
    S.dimensionAllowsStructure263('minecraft:end_city', 2),
    'the four Nether/End-only types reject the Overworld (and end_city rejects the Nether)');
  const vTag = S.structureDefBiomes263('village_plains', biomeTags);
  ok(vTag.tag === 'minecraft:has_structure/village_plains' && vTag.biomes.includes('plains') && vTag.biomes.includes('meadow') &&
    S.biomeAllowedForStructure263('village_plains', 'plains', biomeTags) && !S.biomeAllowedForStructure263('village_plains', 'desert', biomeTags),
    'village_plains accepts plains/meadow and rejects desert');
  const pTag = S.structureDefBiomes263('pillager_outpost', biomeTags);
  ok(pTag.biomes.includes('desert') && pTag.biomes.includes('taiga') && !S.biomeAllowedForStructure263('pillager_outpost', 'ocean', biomeTags),
    'pillager_outpost uses its own has_structure/pillager_outpost tag');
}

// ---- 3. fixed-seed real starts and jigsaw assembly -----------------------
const a42 = adapterFor(42, true);
const raw42 = a42._raw();
const tp42 = raw42.templatePass;
let trialEntry = null, villageEntry = null, ancientEntry = null, trailEntry = null, campEntry = null;
{
  // trial chambers: seed 42, potential chunk 19,-15
  const cx = 19, cz = -15;
  const ch = chunkOf(a42, 42, cx, cz);
  const st = ch.structures && ch.structures.starts && ch.structures.starts['minecraft:trial_chambers'];
  ok(!!st && st.id === 'minecraft:trial_chambers', 'seed 42: trial_chambers start exists at (19,-15)');
  ok(!!st && st.ChunkX === cx && st.ChunkZ === cz, 'trial_chambers start records ChunkX/ChunkZ 19,-15');
  ok(!!st && st.BB[1] >= -40 && st.BB[1] <= -20, 'trial_chambers start y ' + (st && st.BB[1]) + ' is in the fixture uniform range -40..-20');
  ok(!!st && Array.isArray(st.Children) && st.Children.length === 259, 'seed 42: trial_chambers assembles 259 real jigsaw pieces (got ' + (st && st.Children && st.Children.length) + ')');
  ok(!!st && st.Children[0].id === 'trial_chambers/corridor/end_1', 'trial_chambers start piece is trial_chambers/corridor/end_1');
  const trialBiome = stripNs(raw42.biomeAtQuart((cx * 16 + 8) >> 2, st.BB[1] >> 2, (cz * 16 + 8) >> 2));
  ok(biomeTags.get('minecraft:has_structure/trial_chambers').has(trialBiome), 'trial_chambers biome ' + trialBiome + ' is in its fixture biome tag');
  trialEntry = tp42.debugEntry('s26', 'minecraft:trial_chambers', cx, cz);
  ok(!!trialEntry && trialEntry.pieces.length === 259, 'template pass caches the same 259 trial chamber pieces');
  ok(!!trialEntry && JSON.stringify(trialEntry.record.BB) === '[293,-49,-292,384,18,-192]', 'trial_chambers real record BB is [293,-49,-292,384,18,-192]');
  let maxDist = 0;
  for (const p of (st.Children || [])) {
    const b = p.BB;
    maxDist = Math.max(maxDist, Math.abs(b[0] - (cx * 16 + 8)), Math.abs(b[3] - (cx * 16 + 8)), Math.abs(b[2] - (cz * 16 + 8)), Math.abs(b[5] - (cz * 16 + 8)));
  }
  ok(maxDist <= 116, 'trial_chambers pieces stay within max_distance_from_center 116 (max ' + maxDist + ')');
  const chInfo = ch.templateInfo || {};
  ok(chInfo.rustBlocks > 0 && chInfo.jsBlocks > 0 && chInfo.jsFallbacks > 0, 'trial chamber chunk mixes Rust-painted and JS-fallback pieces (rust ' + chInfo.rustBlocks + ', js ' + chInfo.jsBlocks + ', fallbacks ' + chInfo.jsFallbacks + ')');
  ok(Array.isArray(chInfo.fallbackTemplates) && chInfo.fallbackTemplates.includes('trial_chambers/chamber/eruption'),
    'chunk templateInfo lists the JS-fallback template trial_chambers/chamber/eruption');

  // village: seed 42, potential chunk 41,-19
  {
    const vx = 41, vz = -19;
    const vch = chunkOf(a42, 42, vx, vz);
    const vst = vch.structures.starts['minecraft:village_plains'];
    ok(!!vst && vst.id === 'minecraft:village_plains', 'seed 42: village_plains start exists at (41,-19)');
    ok(!!vst && vst.Children.length === 186, 'seed 42: village_plains assembles 186 real jigsaw pieces (got ' + (vst && vst.Children.length) + ')');
    ok(!!vst && vst.Children[0].id === 'village/plains/town_centers/plains_meeting_point_1', 'village_plains start piece is plains_meeting_point_1');
    const vBiome = stripNs(raw42.biomeAtQuart((vx * 16 + 8) >> 2, 16, (vz * 16 + 8) >> 2));
    ok(vBiome === 'plains', 'village_plains candidate chunk biome is plains');
    villageEntry = tp42.debugEntry('s26', 'minecraft:village_plains', vx, vz);
    ok(!!villageEntry && villageEntry.pieces.length === 186, 'template pass caches the 186 village pieces');
    ok(!!villageEntry && villageEntry.adaptation === 'beard_thin', 'village_plains terrain adaptation is beard_thin');
    ok(!!villageEntry && vst.Children.every((p, i) => {
      const e = villageEntry.pieces[i];
      return !e || !e.templateId || templateIds.has(p.id);
    }) && vst.Children.length === villageEntry.record.Children.length,
      'every village template child uses a real template id (feature children use feature ids)');
    ok((vch.templateInfo?.fallbackTemplates || []).includes('village/plains/town_centers/plains_meeting_point_1'),
      'village processor-list template is flagged as a JS fallback');
  }

  // pillager outpost: seed 42, potential chunk 86,-46
  {
    const px = 86, pz = -46;
    const pch = chunkOf(a42, 42, px, pz);
    const pst = pch.structures.starts['minecraft:pillager_outpost'];
    ok(!!pst && pst.Children.length === 15, 'seed 42: pillager_outpost assembles 15 real template pieces');
    ok(!!pst && pst.Children[0].id === 'pillager_outpost/base_plate', 'pillager_outpost start piece is base_plate');
    const pe = tp42.debugEntry('s26', 'minecraft:pillager_outpost', px, pz);
    ok(!!pe && pe.pieces.length === 15 && pe.adaptation === 'beard_thin', 'pillager_outpost entry has 15 pieces and beard_thin adaptation');
    const wt = (pst.Children || []).find((p) => p.id === 'pillager_outpost/watchtower');
    ok(!!wt, 'pillager_outpost places the watchtower piece');
    if (wt) {
      const wcx = Math.floor((wt.BB[0] + wt.BB[3]) / 2) >> 4, wcz = Math.floor((wt.BB[2] + wt.BB[5]) / 2) >> 4;
      const wch = chunkOf(a42, 42, wcx, wcz);
      ok(countInChunk(wch, 'dark_oak_log') > 0 && countInChunk(wch, 'cobblestone') > 0,
        'pillager_outpost watchtower chunk (' + wcx + ',' + wcz + ') paints dark_oak_log and cobblestone');
      const wNames = topNames(wch, 40).map((x) => x[0]);
      ok(wNames.includes('dark_oak_planks') && wNames.includes('dark_oak_log'), 'watchtower chunk has dark_oak watchtower blocks');
    }
  }

  // abandoned camp: seed 42, potential chunk -70,25
  {
    const kx = -70, kz = 25;
    const kch = chunkOf(a42, 42, kx, kz);
    const cid = Object.keys(kch.structures.starts).find((k) => k.startsWith('minecraft:abandoned_camp_'));
    ok(cid === 'minecraft:abandoned_camp_old_growth_birch_forest', 'seed 42: abandoned camp picks its biome variant old_growth_birch_forest');
    const cst = kch.structures.starts[cid];
    ok(!!cst && cst.Children.length === 2, 'abandoned camp assembles 2 real pieces (tent + camp)');
    ok(!!cst && cst.Children.some((p) => p.id.includes('/tent/')) && cst.Children.some((p) => p.id.includes('/camp/')), 'abandoned camp has a tent piece and a camp piece');
    campEntry = tp42.debugEntry('s26', cid, kx, kz);
    ok(!!campEntry && campEntry.pieces.length === 2 && campEntry.adaptation === 'beard_thin', 'abandoned camp entry has 2 pieces and beard_thin adaptation');
  }

  // ancient city: seed 42, potential chunk 51,-47 (structures2 jigsaw + city_anchor)
  {
    const ax = 51, az = -47;
    const ach = chunkOf(a42, 42, ax, az);
    const ast = ach.structures.starts['minecraft:ancient_city'];
    ok(!!ast && ast.Children.length === 91, 'seed 42: ancient_city assembles 91 real jigsaw pieces (got ' + (ast && ast.Children.length) + ')');
    ancientEntry = tp42.debugEntry('s2', 'minecraft:ancient_city', ax, az);
    ok(!!ancientEntry && ancientEntry.pieces.length === 91, 'template pass caches 91 ancient_city pieces');
    ok(!!ancientEntry && JSON.stringify(ancientEntry.record.BB) === '[722,-52,-858,928,-22,-644]', 'ancient_city real record BB is [722,-52,-858,928,-22,-644]');
    const p0 = ancientEntry && ancientEntry.pieces[0];
    ok(!!p0 && /^ancient_city\/city_center\/city_center_\d+$/.test(p0.templateId), 'ancient_city starts at a city_center template');
    if (p0) {
      const anchor = J.rawConnectors(p0.templateId).find((c) => c.name === 'city_anchor');
      ok(!!anchor, 'city_center template carries the city_anchor jigsaw');
      if (anchor) {
        const size = T.getTemplate(p0.templateId).size;
        const mir = p0.mirror === true ? 'LEFT_RIGHT' : (p0.mirror || false);
        const [lx, ly, lz] = T.transformPosition(anchor.x, anchor.y, anchor.z, size, p0.rotation | 0, mir);
        const wx = p0.position.x + lx, wy = p0.position.y + ly, wz = p0.position.z + lz;
        ok(wx === ax * 16 && wz === az * 16 && wy >= -30 && wy <= -26,
          'city_anchor jigsaw lands on the start chunk anchor column (' + wx + ',' + wy + ',' + wz + ')');
      }
    }
    ok(stripNs(raw42.biomeAtQuart((ax * 16 + 8) >> 2, -7, (az * 16 + 8) >> 2)) === 'deep_dark', 'ancient_city candidate biome is deep_dark');
    ok(countInChunk(ach, 'deepslate_tiles') > 0 && countInChunk(ach, 'deepslate_bricks') > 0, 'ancient_city chunk paints deepslate_tiles and deepslate_bricks');
    ok(tp42.stats.biomeRejected === 0, 'no valid start was wrongly rejected by the template pass biome gate');
  }

  // trail ruins: seed 42, potential chunk 2,-34 (structures2 jigsaw)
  {
    const tx = 2, tz = -34;
    const tch = chunkOf(a42, 42, tx, tz);
    const tst = tch.structures.starts['minecraft:trail_ruins'];
    ok(!!tst && tst.Children.length === 17, 'seed 42: trail_ruins assembles 17 real jigsaw pieces (got ' + (tst && tst.Children.length) + ')');
    trailEntry = tp42.debugEntry('s2', 'minecraft:trail_ruins', tx, tz);
    ok(!!trailEntry && trailEntry.pieces.length === 17, 'template pass caches 17 trail_ruins pieces');
    ok(!!trailEntry && JSON.stringify(trailEntry.record.BB) === '[21,80,-583,44,102,-534]', 'trail_ruins real record BB is [21,80,-583,44,102,-534]');
    ok(!!trailEntry && trailEntry.adaptation === 'bury', 'trail_ruins terrain adaptation is bury');
    const tNames = topNames(tch, 40).map((x) => x[0]);
    ok(tNames.some((n) => ['bricks', 'mud_bricks', 'terracotta', 'white_terracotta', 'coarse_dirt', 'gravel', 'candle'].includes(n)),
      'trail_ruins chunk (' + tx + ',' + tz + ') paints its ruin palette');
  }

  // all start children use real templates and valid orientation records
  const allStarts = [trialEntry, villageEntry, ancientEntry, trailEntry, campEntry].filter(Boolean);
  let childBad = 0, orientBad = 0, bbBad = 0;
  for (const e of allStarts) {
    const ch = e.record.Children;
    if (ch.length !== e.pieces.length) childBad++;
    for (let i = 0; i < ch.length; i++) {
      const c = ch[i];
      const pe = e.pieces[i];
      const wantId = pe.templateId ? bare(pe.templateId) : (pe.feature ? bare(pe.feature) : 'empty');
      if (c.id !== wantId) childBad++;
      if (pe.templateId && !templateIds.has(bare(pe.templateId)) && !KNOWN_MISSING.has(bare(pe.templateId))) childBad++;
      if (!['NONE', 'CLOCKWISE_90', 'CLOCKWISE_180', 'COUNTERCLOCKWISE_90'].includes(c.Rot)) orientBad++;
      if (!['NONE', 'LEFT_RIGHT', 'FRONT_BACK'].includes(c.Mirror)) orientBad++;
      if (!Array.isArray(c.BB) || c.BB.length !== 6 || c.BB.some((v) => !Number.isInteger(v))) bbBad++;
      const pb = e.pieces[i].boundingBox;
      if (JSON.stringify(c.BB) !== JSON.stringify(pb)) bbBad++;
    }
  }
  ok(childBad === 0, 'every start child of the 5 fixed structures uses a real 26.3 template id');
  ok(orientBad === 0, 'every start child carries a valid Rot and Mirror record');
  ok(bbBad === 0, 'every start child BB equals its assembled piece bounding box');
}

// ---- other seeds: starts and piece counts (run last; see runOtherSeeds) ---
function runOtherSeeds() {
  const seeds = [
    [62, 'trial_chambers', -29, -30, 233, 'abandoned_camp', -164, -161, 3],
    [0, 'trial_chambers', -22, -20, 254, 'abandoned_camp', 11, -11, 3],
    [263, 'trial_chambers', -26, -23, 237, 'abandoned_camp', -62, 102, 2],
  ];
  for (const [seed, tsid, tcx, tcz, tcount, csid, ccx, ccz, ccount] of seeds) {
    const ad = adapterFor(seed, false);
    const raw = ad._raw();
    const tch = chunkOf(ad, seed, tcx, tcz);
    const tst = tch.structures.starts['minecraft:trial_chambers'];
    ok(!!tst && tst.Children.length === tcount && tst.BB[1] >= -40 && tst.BB[1] <= -20,
      'seed ' + seed + ': trial_chambers at (' + tcx + ',' + tcz + ') has ' + tcount + ' pieces with start y in -40..-20');
    const tBiome = stripNs(raw.biomeAtQuart((tcx * 16 + 8) >> 2, tst.BB[1] >> 2, (tcz * 16 + 8) >> 2));
    ok(biomeTags.get('minecraft:has_structure/trial_chambers').has(tBiome), 'seed ' + seed + ': trial_chambers biome ' + tBiome + ' matches its tag');
    const cch = chunkOf(ad, seed, ccx, ccz);
    const cid = Object.keys(cch.structures.starts).find((k) => k.startsWith('minecraft:abandoned_camp_'));
    ok(!!cid && cch.structures.starts[cid].Children.length === ccount, 'seed ' + seed + ': abandoned_camp at (' + ccx + ',' + ccz + ') has ' + ccount + ' pieces');
    ok(!!cid && cch.structures.starts[cid].Children.some((p) => p.id.includes('/tent/')) &&
      cch.structures.starts[cid].Children.some((p) => p.id.includes('/camp/')), 'seed ' + seed + ': abandoned_camp keeps tent and camp pieces');
  }
}

// ---- 5. chunk side-channel records: block entities, chests, spawners, entities
{
  const ch = chunkOf(a42, 42, 19, -15);
  const pieceChunks = new Set(['19,-15']);
  const containerChunks = pieceChunkKeys(trialEntry.pieces, (p) =>
    templateHasBlock(p.templateId, 'trial_spawner') || templateHasBlock(p.templateId, 'vault') ||
    templateHasBlock(p.templateId, 'chest') || templateHasBlock(p.templateId, 'barrel') ||
    templateHasBlock(p.templateId, 'dispenser'));
  for (const k of containerChunks) pieceChunks.add(k);
  const rec = { chests: [], spawners: [], blockEntities: [], entities: [], chunks: 0, badTables: [], badSeed: 0, badPlain: 0, dup: 0 };
  const spawnerEntities = new Set();
  const lootSeen = new Set();
  for (const k of pieceChunks) {
    const [cx, cz] = k.split(',').map(Number);
    const c = chunkOf(a42, 42, cx, cz);
    rec.chunks++;
    for (const field of ['structureBlockEntities', 'structureChests', 'structureSpawners', 'structureEntities']) {
      if (!Array.isArray(c[field])) { rec.badPlain++; }
    }
    if (!c.templateInfo || typeof c.templateInfo !== 'object') rec.badPlain++;
    const seen = new Set();
    for (const b of c.structureChests || []) {
      rec.chests.push(b);
      lootSeen.add(b.lootTable);
      if (!lootTables[b.lootTable]) rec.badTables.push(b.lootTable);
      if (!Number.isInteger(b.seedLo) || !Number.isInteger(b.seedHi)) rec.badSeed++;
      const pk = b.x + ',' + b.y + ',' + b.z;
      if (seen.has(pk)) rec.dup++; seen.add(pk);
      rec.blockEntities.push(...(c.structureBlockEntities || []).filter((e) => e.x === b.x && e.y === b.y && e.z === b.z));
    }
    for (const s of c.structureSpawners || []) {
      rec.spawners.push(s);
      if (s.entity) spawnerEntities.add(s.entity);
    }
    rec.blockEntities.push(...(c.structureBlockEntities || []));
    rec.entities.push(...(c.structureEntities || []));
  }
  ok(rec.chunks >= 3, 'trial chamber container/spawner pieces cover ' + rec.chunks + ' chunk(s)');
  ok(rec.chests.length >= 10, 'trial chamber chunks carry ' + rec.chests.length + ' real container records');
  ok(rec.spawners.length >= 10, 'trial chamber chunks carry ' + rec.spawners.length + ' trial_spawner/vault records');
  ok(rec.blockEntities.length >= 20, 'trial chamber chunks carry ' + rec.blockEntities.length + ' template block entity records');
  ok(rec.badTables.length === 0, 'every trial container loot table is one of the real 26.3 structure loot tables' + (rec.badTables.length ? ' bad=' + [...new Set(rec.badTables)].join(',') : ''));
  ok(rec.badSeed === 0 && rec.chests.some((b) => b.seedLo !== 0 || b.seedHi !== 0), 'structureChests records carry 64-bit seeds split into seedLo/seedHi');
  ok(rec.dup === 0, 'no duplicate container records inside a chunk');
  ok(lootSeen.has('chests/trial_chambers/corridor') || lootSeen.has('chests/trial_chambers/reward'),
    'trial chamber chests use real chests/trial_chambers/* tables (' + [...lootSeen].slice(0, 4).join(', ') + ')');
  ok([...lootSeen].some((t) => /^(dispensers|barrels)\//.test(t)), 'trial chamber non-chest containers use their real dispensers/barrels tables');
  ok(spawnerEntities.size >= 2 && [...spawnerEntities].every((e) => /^minecraft:[a-z_]+$/.test(e)),
    'trial spawners carry real 26.3 mob ids (' + [...spawnerEntities].sort().join(', ') + ')');
  let trialSpawnerOk = 0, trialSpawnerBad = 0, vaultOk = 0, vaultBad = 0;
  for (const s of rec.spawners) {
    if (s.block === 'trial_spawner') {
      const cfg = s.nbt && (s.nbt.normal_config || s.nbt.ominous_config);
      const token = typeof cfg === 'string' ? cfg.split('/').slice(-2)[0] : null;
      if (token && s.entity === 'minecraft:' + token) trialSpawnerOk++; else trialSpawnerBad++;
    } else if (s.block === 'vault') {
      if (s.entity === null && s.nbt && s.nbt.config && typeof s.nbt.config.loot_table === 'string') vaultOk++; else vaultBad++;
    } else if (s.block !== 'spawner') trialSpawnerBad++;
  }
  ok(trialSpawnerOk >= 1 && trialSpawnerBad === 0, 'trial_spawner records (' + trialSpawnerOk + ') derive their mob from normal_config');
  ok(vaultOk >= 1 && vaultBad === 0, 'vault records (' + vaultOk + ') keep their config.loot_table NBT');
  const plainBad = [];
  recursiveCheck(ch.structureBlockEntities, plainBad);
  recursiveCheck(ch.structureSpawners, plainBad);
  ok(plainBad.length === 0 && jsonSafe(ch.structureBlockEntities) && jsonSafe(ch.structureSpawners) && jsonSafe(rec.chests),
    'chunk template records are plain JSON/structured-clone-safe (no BigInt, typed arrays or functions)');
  let posMismatch = 0;
  for (const c of rec.chests.slice(0, 12)) {
    const [cx, cz] = [Math.floor(c.x / 16), Math.floor(c.z / 16)];
    const ch = chunkOf(a42, 42, cx, cz);
    if (nameAt(ch, c.x, c.y, c.z) !== c.block) posMismatch++;
  }
  ok(posMismatch === 0, 'every sampled structureChests record sits on its real container block in the chunk');
  const chestRecSample = rec.chests[0];
  ok(!!chestRecSample && ['chest', 'trapped_chest', 'barrel', 'dispenser', 'dropper', 'hopper', 'furnace'].some((b) => chestRecSample.block === b || chestRecSample.block.endsWith('copper_chest')),
    'container record sample has a real container block name (' + (chestRecSample && chestRecSample.block) + ')');
  ok(rec.blockEntities.some((b) => b.block === 'chest' && b.nbt && /chests\//.test(String(b.nbt.LootTable || ''))),
    'chest block entity records keep their LootTable NBT');

  // camp records: cushions, real camp chest tables, block entities
  {
    const kx = -70, kz = 25;
    const cid = 'minecraft:abandoned_camp_old_growth_birch_forest';
    const keys = pieceChunkKeys(campEntry.pieces);
    keys.add(kx + ',' + kz);
    const ce = [], cc = [], cb = [];
    for (const k of keys) {
      const [cx, cz] = k.split(',').map(Number);
      const c = chunkOf(a42, 42, cx, cz);
      ce.push(...(c.structureEntities || []));
      cc.push(...(c.structureChests || []));
      cb.push(...(c.structureBlockEntities || []));
    }
    ok(ce.length >= 2 && ce.every((e) => typeof e.nbt?.id === 'string') && ce.some((e) => e.nbt.id === 'minecraft:cushion'),
      'abandoned camp template entities are recorded (' + ce.length + ', e.g. ' + (ce[0]?.nbt?.id || 'none') + ')');
    const campTables = new Set(cc.map((x) => x.lootTable));
    ok(campTables.has('chests/abandoned_camp_common_chest') && campTables.has('barrels/abandoned_camp_barrel') && campTables.has('chests/abandoned_camp_secret_chest'),
      'abandoned camp containers use the three real abandoned_camp tables');
    ok(cc.every((x) => !!lootTables[x.lootTable]), 'every abandoned camp container table exists in mc263-structure-loot.json');
    ok(cb.length >= 2 && cb.some((b) => b.block === 'chest' && b.nbt && typeof b.nbt.LootTable === 'string'),
      'abandoned camp block entity records (' + cb.length + ') include the chest NBT');
  }

  // shipwreck marker chest record (seed 42, chunk 1,130)
  {
    const sch = chunkOf(a42, 42, 1, 130);
    const sc = (sch.structureChests || []).find((x) => x.lootTable === 'chests/shipwreck_supply');
    ok(!!sc && sc.block === 'chest' && nameAt(sch, sc.x, sc.y, sc.z) === 'chest',
      'shipwreck supply marker chest is a real chest block with a structureChests record');
    ok(!!sc && (sc.seedLo !== 0 || sc.seedHi !== 0) && !!lootTables[sc.lootTable], 'shipwreck chest record has a real loot table and non-zero seed');
    ok((sch.structureBlockEntities || []).some((b) => b.x === sc.x && b.y === sc.y && b.z === sc.z),
      'shipwreck marker chest also has a block entity record');
  }

  // ocean ruin marker chest + drowned (seed 42, chunk 3,10)
  {
    const och = chunkOf(a42, 42, 3, 10);
    const ost = och.structures.starts['minecraft:ocean_ruin_cold'];
    ok(!!ost && (ost.Children || []).length >= 1, 'seed 42: ocean_ruin_cold start exists at (3,10)');
    const oc = (och.structureChests || []).find((x) => /^chests\/underwater_ruin_/.test(x.lootTable));
    ok(!!oc && oc.block === 'chest' && nameAt(och, oc.x, oc.y, oc.z) === 'chest' && !!lootTables[oc.lootTable],
      'ocean ruin marker replaces the marker with a real chest block and underwater_ruin loot table');
    const drowned = (och.structureEntities || []).filter((e) => e.nbt && e.nbt.id === 'minecraft:drowned');
    ok(drowned.length >= 1, 'ocean ruin marker records drowned template entities (' + drowned.length + ')');
  }

  // trail ruins archaeology block entities (suspicious gravel/sand)
  {
    const tch = chunkOf(a42, 42, 2, -34);
    const bes = tch.structureBlockEntities || [];
    const arch = bes.filter((b) => ['suspicious_gravel', 'suspicious_sand'].includes(b.block));
    ok(arch.length >= 2, 'trail ruins chunk records suspicious gravel/sand block entities (' + arch.length + ')');
    ok(arch.every((b) => /^minecraft:archaeology\/trail_ruins_/.test(String(b.nbt?.LootTable || '')) && !!lootTables[bare(b.nbt.LootTable)] && b.nbt.LootTableSeed !== undefined),
      'archaeology block entities keep real trail_ruins loot tables and LootTableSeed');
    ok(Array.isArray(tch.structureEntities) && Array.isArray(tch.structureChests) && tch.templateInfo,
      'trail ruins chunk carries all structure* arrays and templateInfo');
  }

  // ancient city chest block entities
  {
    const ach = chunkOf(a42, 42, 51, -47);
    ok((ach.structureBlockEntities || []).length >= 1, 'ancient city chunk records its template chest block entities');
    ok((ach.structureBlockEntities || []).length > 0 && (ach.structureBlockEntities || []).every((b) => typeof b.block === 'string' && b.nbt && typeof b.nbt === 'object'),
      'ancient city block entity records carry block name and NBT');
  }

  // template entities live: pillager outpost banner / camp etc. and pass stats
  ok(tp42.fallbackFlag === true && tp42.stats.jsFallback > 0, 'template pass exposes its JS fallback flag and count');
  ok(tp42.stats.rustPainted > 0 && tp42.stats.rustBlocks > 0 && tp42.stats.jsBlocks > 0,
    'template pass uses both the Rust painter and the JS fallback (' + tp42.stats.rustPainted + ' Rust pieces, ' + tp42.stats.jsPainted + ' JS pieces)');
  ok(tp42.stats.fallbackTemplates.includes('village/plains/town_centers/plains_meeting_point_1'),
    'pass stats list processor-list templates that fell back to JS');
  const paintStats = templatePaintStats();
  ok(paintStats.ready === true && paintStats.templates === 1511 && paintStats.rustPainted > 0,
    'Rust template painter is loaded and painted templates live (' + paintStats.rustPainted + ')');
  ok(!!tp42.templateInfo && tp42.templateInfo.rustPainted > 0 && tp42.templateInfo.jsPainted > 0 && typeof tp42.templateInfo.paintReady === 'boolean',
    'template pass exposes live templateInfo counters');
  ok(tp42.takeChunkRecords(999, 999) === null && tp42.recordForS26('minecraft:village_desert', 0, 0) === null,
    'unknown chunk/start lookups return null');
}

// Sample solid template blocks from ancient city pieces across their chunks:
// terrain adaptation must never overwrite non-air template blocks.
const ANCIENT_SAMPLE = new Set(['deepslate_tiles', 'deepslate_bricks', 'deepslate', 'gray_wool', 'glass', 'redstone_lamp', 'deepslate_tile_slab']);
function ancientBlocksChecked(entry, cap) {
  let checked = 0, bad = 0;
  for (const p of entry.pieces) {
    if (checked >= cap) break;
    if (!p || !p.templateId || (p.projection || 'rigid') !== 'rigid') continue;
    let t;
    try { t = T.getTemplate(p.templateId); } catch { continue; }
    const mir = p.mirror === true ? 'LEFT_RIGHT' : (p.mirror || false);
    for (const blk of t.blocks) {
      if (!ANCIENT_SAMPLE.has(blk.name) || checked >= cap) continue;
      const [lx, ly, lz] = T.transformPosition(blk.x, blk.y, blk.z, t.size, p.rotation | 0, mir);
      const wx = p.position.x + lx, wy = p.position.y + ly, wz = p.position.z + lz;
      const c = chunkOf(a42, 42, wx >> 4, wz >> 4);
      checked++;
      if (nameAt(c, wx, wy, wz) !== blk.name) bad++;
      if (checked >= cap) break;
    }
  }
  return { checked, bad };
}

// ---- 6. terrain adaptation ------------------------------------------------
function footprintGaps(entry, ch, cx, cz) {
  let cols = 0, gaps = 0;
  for (const p of entry.pieces) {
    if (!p || !p.boundingBox) continue;
    if ((p.projection || 'rigid') !== 'rigid') continue;
    const b = p.boundingBox;
    if (b[3] < cx * 16 || b[0] > cx * 16 + 15 || b[5] < cz * 16 || b[2] > cz * 16 + 15) continue;
    const x0 = Math.max(b[0], cx * 16), x1 = Math.min(b[3], cx * 16 + 15);
    const z0 = Math.max(b[2], cz * 16), z1 = Math.min(b[5], cz * 16 + 15);
    for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) {
      cols++;
      const nm = nameAt(ch, x, b[1] - 1, z);
      if (!nm || nm === 'air' || nm === 'cave_air' || nm === 'void_air' || nm === 'water') gaps++;
    }
  }
  return { cols, gaps };
}
// Decorations placed after structures (grass, flowers, snow) can sit in a
// template air cell without the structure being buried by terrain.
const SOFT_AIR_COVER = new Set([
  'short_grass', 'tall_grass', 'fern', 'large_fern', 'dead_bush', 'snow', 'seagrass',
  'tall_seagrass', 'kelp', 'kelp_plant', 'vine', 'glow_lichen', 'moss_carpet',
  'pale_moss_carpet', 'pink_petals', 'wildflowers', 'leaf_litter', 'bush', 'firefly_bush',
  'short_dry_grass', 'tall_dry_grass', 'dandelion', 'poppy', 'blue_orchid', 'allium',
  'azure_bluet', 'red_tulip', 'orange_tulip', 'white_tulip', 'pink_tulip', 'oxeye_daisy',
  'cornflower', 'lily_of_the_valley', 'wither_rose', 'torchflower', 'closed_eyeblossom',
  'open_eyeblossom', 'sugar_cane', 'sweet_berry_bush', 'hanging_roots', 'spore_blossom',
]);
function templateAirBad(entry, ch, cx, cz, cap = 12) {
  let checked = 0, bad = 0;
  for (const p of entry.pieces) {
    if (!p || !p.templateId || (p.projection || 'rigid') !== 'rigid') continue;
    const b = p.boundingBox;
    if (!b || b[3] < cx * 16 || b[0] > cx * 16 + 15 || b[5] < cz * 16 || b[2] > cz * 16 + 15) continue;
    let t;
    try { t = T.getTemplate(p.templateId); } catch { continue; }
    const mir = p.mirror === true ? 'LEFT_RIGHT' : (p.mirror || false);
    for (const blk of t.blocks) {
      if (blk.name !== 'air' || checked >= cap) continue;
      const [lx, ly, lz] = T.transformPosition(blk.x, blk.y, blk.z, t.size, p.rotation | 0, mir);
      const wx = p.position.x + lx, wy = p.position.y + ly, wz = p.position.z + lz;
      if (wx < cx * 16 || wx > cx * 16 + 15 || wz < cz * 16 || wz > cz * 16 + 15) continue;
      checked++;
      const nm = nameAt(ch, wx, wy, wz);
      if (nm && nm !== 'air' && nm !== 'cave_air' && nm !== 'void_air' && !SOFT_AIR_COVER.has(nm)) bad++;
    }
  }
  return { checked, bad };
}
function rawNameAt(ch, x, y, z) {
  if (y < ch.minY || y >= ch.minY + ch.height) return '';
  const lx = x & 15, lz = z & 15, iy = y - ch.minY;
  const s = ch.blocks[(iy << 8) | (lz << 4) | lx] | 0;
  return stripNs(blockForState(s)?.name || '');
}
function rawFootprintGaps(entry, ch, cx, cz) {
  let cols = 0, gaps = 0;
  for (const p of entry.pieces) {
    if (!p || !p.boundingBox || (p.projection || 'rigid') !== 'rigid') continue;
    const b = p.boundingBox;
    if (b[3] < cx * 16 || b[0] > cx * 16 + 15 || b[5] < cz * 16 || b[2] > cz * 16 + 15) continue;
    const x0 = Math.max(b[0], cx * 16), x1 = Math.min(b[3], cx * 16 + 15);
    const z0 = Math.max(b[2], cz * 16), z1 = Math.min(b[5], cz * 16 + 15);
    for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) {
      cols++;
      const nm = rawNameAt(ch, x, b[1] - 1, z);
      if (!nm || nm === 'air' || nm === 'cave_air' || nm === 'void_air' || nm === 'water') gaps++;
    }
  }
  return { cols, gaps };
}
function rawFillable(s) {
  const nm = stripNs(blockForState(s | 0)?.name || '');
  return !nm || nm === 'air' || nm === 'cave_air' || nm === 'void_air' || nm === 'water' || nm === 'lava';
}
// Terrain-only before/after the Beardifier density pass (no decoration).
function terrainDelta(entry, cx, cz) {
  const before = raw42.generateChunk(cx, cz, { noBeard: true });
  const after = raw42.generateChunk(cx, cz);
  let diffs = 0, fills = 0, carves = 0;
  for (let i = 0; i < before.blocks.length; i++) {
    const a = before.blocks[i] | 0, b = after.blocks[i] | 0;
    if (a === b) continue;
    diffs++;
    if (rawFillable(a) && !rawFillable(b)) fills++;
    else if (!rawFillable(a) && rawFillable(b)) carves++;
  }
  return { before, after, diffs, fills, carves };
}
function ownBeard(entry, sid, cx, cz) {
  const near = tp42.beardifierNear(cx, cz, 0);
  return {
    near,
    rigids: (near.rigids || []).filter((r) => bare(r.structureId) === bare(sid)),
  };
}
{
  const vch = chunkOf(a42, 42, 41, -19);
  const vbeard = ownBeard(villageEntry, 'minecraft:village_plains', 41, -19);
  ok(vbeard.rigids.length > 0 && vbeard.rigids.every((r) => r.terrainAdjustment === 'beard_thin'),
    'village beard_thin: beardifierNear exports beard_thin rigids (' + vbeard.rigids.length + ')');
  const vd = terrainDelta(villageEntry, 41, -19);
  const vgB = rawFootprintGaps(villageEntry, vd.before, 41, -19);
  const vgA = rawFootprintGaps(villageEntry, vd.after, 41, -19);
  ok(vgB.cols >= 20 && vgA.gaps < vgB.gaps && vgA.gaps <= Math.floor(vgB.gaps / 2),
    'village beard_thin: terrain is filled under rigid piece footprints (' + vgB.gaps + '/' + vgB.cols + ' -> ' + vgA.gaps + '/' + vgA.cols + ')');
  ok(vd.fills > 0 && vd.diffs > 0,
    'village beard_thin: Beardifier adds density below pieces (fills ' + vd.fills + ', diffs ' + vd.diffs + ')');
  const va = templateAirBad(villageEntry, vch, 41, -19, 12);
  ok(va.checked >= 8 && va.bad === 0, 'village houses are not buried: template air interiors stay air (' + va.checked + ' sampled, ' + va.bad + ' bad)');
  ok(countInChunk(vch, 'dirt_path') > 0, 'village terrain-matching streets paint dirt_path on the surface');
  ok(countInChunk(vch, 'oak_planks') > 0 || countInChunk(vch, 'cobblestone') > 0 || countInChunk(vch, 'dirt') > 0, 'village chunk has real template blocks and ground fill');

  const tch = chunkOf(a42, 42, 19, -15);
  const tbeard = ownBeard(trialEntry, 'minecraft:trial_chambers', 19, -15);
  ok(tbeard.rigids.length > 0 && tbeard.rigids.every((r) => r.terrainAdjustment === 'encapsulate'),
    'trial chambers encapsulate: beardifierNear exports encapsulate rigids (' + tbeard.rigids.length + ')');
  const td = terrainDelta(trialEntry, 19, -15);
  ok(td.fills > 0 && td.diffs > 0,
    'trial chambers encapsulate: Beardifier densifies terrain around rigid pieces (fills ' + td.fills + ', diffs ' + td.diffs + ')');
  {
    const r0 = tbeard.rigids[0], b = r0.box;
    const px = (b[0] + b[3]) >> 1, py = b[1] + 1, pz = (b[2] + b[5]) >> 1;
    const f = B.sampleBeardifier([r0], [], px, py, pz);
    ok(Math.abs(f - 0.8) < 1e-3, 'trial chambers encapsulate: interior field is getBuryContribution(0,0,0)*0.8 (' + f.toFixed(4) + ')');
  }
  const tgA = rawFootprintGaps(trialEntry, td.after, 19, -15);
  ok(tgA.cols >= 100 && tgA.gaps === 0, 'trial chambers encapsulate: raw terrain has no air gaps under rigid piece footprints (' + tgA.gaps + '/' + tgA.cols + ')');
  ok(countInChunk(tch, 'tuff') >= 100, 'trial chambers chunk sits in natural tuff/deepslate layers (' + countInChunk(tch, 'tuff') + ' tuff)');
  const ta = templateAirBad(trialEntry, tch, 19, -15, 12);
  ok(ta.checked >= 8 && ta.bad === 0, 'trial chambers keep template air cells inside pieces air (' + ta.checked + ' sampled, ' + ta.bad + ' bad)');

  const ach = chunkOf(a42, 42, 51, -47);
  const abeard = ownBeard(ancientEntry, 'minecraft:ancient_city', 51, -47);
  ok(abeard.rigids.length > 0 && abeard.rigids.every((r) => r.terrainAdjustment === 'beard_box'),
    'ancient city beard_box: beardifierNear exports beard_box rigids (' + abeard.rigids.length + ')');
  const ad = terrainDelta(ancientEntry, 51, -47);
  ok(ad.diffs > 0 && ad.carves > 0,
    'ancient city beard_box: Beardifier reduces density outside the piece box (carves ' + ad.carves + ', diffs ' + ad.diffs + ')');
  {
    const r0 = abeard.rigids[0], b = r0.box;
    const px = (b[0] + b[3]) >> 1, pz = (b[2] + b[5]) >> 1, gy = b[1] + (r0.groundLevelDelta | 0);
    const below = B.sampleBeardifier([r0], [], px, gy - 1, pz);
    const above = B.sampleBeardifier([r0], [], px, b[4] + 1, pz);
    ok(below > 0 && above < 0, 'ancient city beard_box: field is positive below ground level and negative above the box (' + below.toFixed(3) + ' / ' + above.toFixed(3) + ')');
  }
  const ag = footprintGaps(ancientEntry, ach, 51, -47);
  ok(ag.cols >= 100 && ag.gaps === 0, 'ancient city beard_box: no air gaps under rigid piece footprints in the decorated chunk (' + ag.gaps + '/' + ag.cols + ')');
  ok(countInChunk(ach, 'deepslate_tiles') > 100 && countInChunk(ach, 'deepslate') > 100, 'ancient city chunk paints its deepslate palette');
  const aa = ancientBlocksChecked(ancientEntry, 12);
  ok(aa.checked >= 8 && aa.bad === 0, 'ancient city solid template blocks are never overwritten (templates paint after terrain) (' + aa.checked + ' sampled, ' + aa.bad + ' bad)');

  const trch = chunkOf(a42, 42, 2, -34);
  const trbeard = ownBeard(trailEntry, 'minecraft:trail_ruins', 2, -34);
  ok(trbeard.rigids.length > 0 && trbeard.rigids.every((r) => r.terrainAdjustment === 'bury'),
    'trail ruins bury: beardifierNear exports bury rigids (' + trbeard.rigids.length + ')');
  const trd = terrainDelta(trailEntry, 2, -34);
  ok(trd.diffs > 0 && trd.fills > 0,
    'trail ruins bury: Beardifier adds density near piece ground level (fills ' + trd.fills + ', diffs ' + trd.diffs + ')');
  {
    const rg = trbeard.rigids.find((r) => (r.groundLevelDelta | 0) >= 0) || trbeard.rigids[0];
    const b = rg.box, gy = b[1] + (rg.groundLevelDelta | 0);
    const px = (b[0] + b[3]) >> 1, pz = (b[2] + b[5]) >> 1;
    const nearF = B.sampleBeardifier([rg], [], px, gy - 1, pz);
    const farF = B.sampleBeardifier([rg], [], px, gy + 14, pz);
    ok(nearF > 0.5 && farF === 0,
      'trail ruins bury: getBuryContribution near ground level and zero beyond 12 blocks (' + nearF.toFixed(3) + ', ' + farF + ')');
    const lifted = trbeard.rigids.find((r) => (r.groundLevelDelta | 0) <= -6);
    if (lifted) {
      const lb = lifted.box;
      const topF = B.sampleBeardifier([lifted], [], (lb[0] + lb[3]) >> 1, lb[4] + 1, (lb[2] + lb[5]) >> 1);
      ok(topF === 0, 'trail ruins bury: a piece lifted 12 blocks above ground has no bury field at its top (' + topF + ')');
    } else ok(false, 'trail ruins bury: lifted tower_top piece with negative groundLevelDelta is exported');
  }
  const trgA = rawFootprintGaps(trailEntry, trd.after, 2, -34);
  ok(trgA.cols >= 30 && trgA.gaps === 0, 'trail ruins bury: raw terrain under rigid piece footprints has no air gaps (' + trgA.gaps + '/' + trgA.cols + ')');

  // pillager watchtower rigid piece ground fill
  const pst = chunkOf(a42, 42, 86, -46).structures.starts['minecraft:pillager_outpost'];
  const wt = (pst.Children || []).find((p) => p.id === 'pillager_outpost/watchtower');
  const pentry = tp42.debugEntry('s26', 'minecraft:pillager_outpost', 86, -46);
  const pbeard = ownBeard(pentry, 'minecraft:pillager_outpost', 86, -46);
  ok(pbeard.rigids.length > 0 && pbeard.rigids.every((r) => r.terrainAdjustment === 'beard_thin'),
    'pillager outpost beard_thin: beardifierNear exports beard_thin rigids (' + pbeard.rigids.length + ')');
  const pd = terrainDelta(pentry, 86, -46);
  ok(pd.fills > 0 && pd.diffs > 0,
    'pillager outpost beard_thin: Beardifier fills terrain under the pieces (fills ' + pd.fills + ', diffs ' + pd.diffs + ')');
  if (wt) {
    const wcx = Math.floor((wt.BB[0] + wt.BB[3]) / 2) >> 4, wcz = Math.floor((wt.BB[2] + wt.BB[5]) / 2) >> 4;
    const wch = chunkOf(a42, 42, wcx, wcz);
    const wg = footprintGaps(pentry, wch, wcx, wcz);
    ok(wg.gaps === 0, 'pillager outpost beard_thin fills under the rigid watchtower footprint (' + wg.gaps + '/' + wg.cols + ')');
  } else ok(false, 'pillager outpost beard_thin fills under the rigid watchtower footprint (watchtower missing)');
}

// ---- 7. determinism across fresh adapters --------------------------------
{
  const fresh = makeAdapter(42, true);
  const c1 = chunkOf(a42, 42, 19, -15);
  const c2 = fresh.genChunkNative(19, -15);
  const s1 = JSON.stringify(c1.structures.starts['minecraft:trial_chambers']);
  const s2 = JSON.stringify(c2.structures.starts['minecraft:trial_chambers']);
  ok(s1 === s2, 'trial_chambers start record is identical in a fresh generator');
  ok(JSON.stringify(c1.structureChests) === JSON.stringify(c2.structureChests) &&
    JSON.stringify(c1.structureSpawners) === JSON.stringify(c2.structureSpawners) &&
    JSON.stringify(c1.templateInfo) === JSON.stringify(c2.templateInfo),
    'trial_chambers chunk records and templateInfo are deterministic');
  let blockDiffs = 0;
  for (let s = 0; s < 24; s++) {
    const a = c1.sections263[s], b = c2.sections263[s];
    if (!a && !b) continue;
    if (!a || !b) { blockDiffs += 4096; continue; }
    for (let i = 0; i < 4096; i++) if (a[i] !== b[i]) blockDiffs++;
  }
  ok(blockDiffs === 0, 'trial_chambers chunk blocks are bit-identical in a fresh generator (' + blockDiffs + ' diffs)');
  ok(c2.templateInfo && c2.templateInfo.jsFallbacks === c1.templateInfo.jsFallbacks, 'fallback flag is deterministic across generators');
  const freshV = fresh.genChunkNative(41, -19);
  ok(JSON.stringify(freshV.structures.starts['minecraft:village_plains']) ===
    JSON.stringify(chunkOf(a42, 42, 41, -19).structures.starts['minecraft:village_plains']),
    'village_plains start record is identical in a fresh generator');
}

runOtherSeeds();

// ---- 8. synthetic Nether/End dimension passes -----------------------------
function syntheticWorld(cx, cz) {
  const minY = -64, height = 384;
  const c = { blocks: new Uint16Array(16 * 16 * height), biomes: new Uint8Array(24 * 64), minY, height, cx, cz };
  const dirt = defaultState263('dirt');
  for (let z = 0; z < 16; z++) for (let x = 0; x < 16; x++) {
    for (let y = minY; y <= 60; y++) c.blocks[((y - minY) << 8) | (z << 4) | x] = dirt;
  }
  const chunks = new Map([[cx + ',' + cz, c]]);
  const world = new FeatureWorld263({ chunks, minY, height, tags: new Map(), providers: new Map() });
  return { world, c };
}
function synthNames(c, minY = -64) {
  const m = new Map();
  for (let y = minY; y < 320; y++) for (let z = 0; z < 16; z++) for (let x = 0; x < 16; x++) {
    const s = c.blocks[((y - minY) << 8) | (z << 4) | x];
    if (!s) continue;
    const n = stripNs(blockForState(s)?.name || '');
    if (n && n !== 'dirt' && n !== 'air') m.set(n, (m.get(n) || 0) + 1);
  }
  return m;
}
function runSynth(dim, id, cx0, cz0, y, biome, setName) {
  const { world, c } = syntheticWorld(cx0, cz0);
  const s2Bridge = {
    ready: true,
    startsForChunk(px, pz) {
      return (px === cx0 && pz === cz0)
        ? [{ id, ChunkX: cx0, ChunkZ: cz0, BB: [cx0 * 16, y, cz0 * 16, cx0 * 16 + 15, y + 10, cz0 * 16 + 15] }]
        : [];
    },
  };
  const tp = createTemplatePass263({
    seed: '42', primaryCtx: null, s2Bridge, surfaceHeightAt: () => y,
    minY: -64, height: 384, dim, biomeTags, biomeAtQuart: () => biome,
    sets: [{ name: setName, spacing: 1, separation: 0, salt: 0, triangular: false, radius: 0, ids: [id] }],
  });
  const painted = tp.paintChunk(world, cx0, cz0, { ctxIndex: 0 });
  const records = tp.takeChunkRecords(cx0, cz0);
  const entry = tp.debugEntry('s2', id, cx0, cz0);
  return { painted, records, entry, tp, names: synthNames(c), blockAt: (x, yy, z) => stripNs(blockForState(c.blocks[((yy + 64) << 8) | ((z & 15) << 4) | (x & 15)])?.name || '') };
}
{
  const b = runSynth(1, 'minecraft:bastion_remnant', 5, 5, 33, 'nether_wastes', 'nether_complexes');
  ok(b.painted > 1500 && b.entry && b.entry.pieces.length === 48, 'dim 1: bastion_remnant assembles 48 pieces and paints ' + b.painted + ' blocks');
  ok(!!b.entry && JSON.stringify(b.entry.record.BB) === '[64,31,56,127,95,111]', 'dim 1: bastion_remnant real record BB is [64,31,56,127,95,111]');
  ok((b.names.get('polished_blackstone_bricks') || 0) > 300 && (b.names.get('blackstone') || 0) > 100 && (b.names.get('basalt') || 0) > 20,
    'dim 1: bastion paints polished_blackstone_bricks, blackstone and basalt');
  ok((b.names.get('oak_planks') || 0) === 0 && (b.names.get('dirt_path') || 0) === 0, 'dim 1: no Overworld template blocks leak into the Nether pass');
  ok(!!b.records && (b.records.structureEntities || []).length >= 1 && b.records.templateInfo.rustBlocks + b.records.templateInfo.jsBlocks === b.painted,
    'dim 1: bastion records its template entity and full templateInfo block count');
  ok(b.tp.stats.biomeRejected === 0, 'dim 1: nether_wastes passes the bastion_remnant biome gate');

  const bw = runSynth(1, 'minecraft:bastion_remnant', 5, 5, 33, 'plains', 'nether_complexes');
  ok(bw.painted === 0 && !bw.entry && bw.tp.stats.biomeRejected === 1 && (bw.records && bw.records.structureEntities.length === 0),
    'dim 1: bastion_remnant is rejected in a non-Nether biome (biomeRejected 1)');

  const e = runSynth(2, 'minecraft:end_city', 3, 3, 64, 'end_highlands', 'end_cities');
  ok(e.painted > 2000 && e.entry && e.entry.pieces.length === 67, 'dim 2: end_city assembles 67 real pieces and paints ' + e.painted + ' blocks');
  ok(!!e.entry && JSON.stringify(e.entry.record.BB) === '[30,63,19,119,175,95]', 'dim 2: end_city real record BB is [30,63,19,119,175,95]');
  ok((e.names.get('purpur_block') || 0) > 200 && (e.names.get('purpur_pillar') || 0) > 50 && (e.names.get('end_stone_bricks') || 0) > 50,
    'dim 2: end_city paints purpur_block, purpur_pillar and end_stone_bricks');
  ok(!!e.records && (e.records.structureEntities || []).some((x) => x.nbt && x.nbt.id === 'minecraft:shulker'),
    'dim 2: end_city marker places a real shulker entity record');
  ok(!!e.records && e.records.templateInfo.rustBlocks > 0 && e.records.templateInfo.jsFallbacks > 0,
    'dim 2: end_city mixes Rust-painted and JS-fallback pieces');
  const ew = runSynth(2, 'minecraft:end_city', 3, 3, 64, 'the_end', 'end_cities');
  ok(ew.painted === 0 && ew.tp.stats.biomeRejected === 1, 'dim 2: end_city is rejected outside its end_highlands/end_midlands tag');

  // dim 0 pass never accepts Nether/End-only structures even with a matching biome string
  const ow = runSynth(0, 'minecraft:bastion_remnant', 5, 5, 33, 'nether_wastes', 'nether_complexes');
  ok(ow.painted === 0 && ow.tp.stats.biomeRejected === 1 && !ow.entry, 'dim 0: bastion_remnant is rejected by the dimension gate');
  const oe = runSynth(0, 'minecraft:end_city', 3, 3, 64, 'end_highlands', 'end_cities');
  ok(oe.painted === 0 && oe.tp.stats.biomeRejected === 1 && !oe.entry, 'dim 0: end_city is rejected by the dimension gate');

  // overworld template pass biome revalidation helper
  ok(tp42.revalidateStartBiome('minecraft:village_plains', 41, -19, 64) === true, 'Overworld pass accepts village_plains in a plains chunk');
  ok(tp42.revalidateStartBiome('minecraft:pillager_outpost', 1, 130, 64) === false, 'Overworld pass rejects pillager_outpost in a lukewarm_ocean chunk');
  ok(tp42.revalidateStartBiome('minecraft:end_city', 3, 3, 64) === false && tp42.revalidateStartBiome('minecraft:bastion_remnant', 5, 5, 33) === false,
    'Overworld pass rejects Nether/End-only structures through the biome/dimension gate');
}

if (fails) {
  console.error('\njigsaw live 263: ' + fails + ' failure(s), ' + checks + ' checks');
  process.exit(1);
}
console.log('\njigsaw live 263: ' + checks + ' checks, all passed in ' + ((Date.now() - t0) / 1000).toFixed(1) + 's');
