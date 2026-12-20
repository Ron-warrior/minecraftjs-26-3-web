// 26.3 structure biome gates and structure-set spacing audit (item 10, criterion 8).
// Run: node tests/test-biome-gate263.mjs
//
// Checks:
//  1. All 52 packed structure defs exist and equal their fixture JSON on the
//     placement/biome fields, and every def biomes tag resolves in gen263 data.
//  2. structureDefBiomes263 / biomeAllowedForStructure263 match each def's own
//     26.3 biome tag for all 67 biomes (bare and namespaced).
//  3. Dimension rules: the four Nether-only types stay in dim 1, end_city stays
//     in dim 2, everything else is Overworld-only.
//  4. All 21 structure sets match the fixture JSON (spacing, separation, salt,
//     spread type, frequency, reduction, entries + weights, exclusion zone,
//     locate offset, concentric rings), entries resolve, sets respect dimension
//     gates, and every def appears in exactly one set.
//  5. Real placement gating: JS structure context biome selection/rejection,
//     template-pass revalidation for all 52 defs x 3 dimensions, synthetic
//     Nether/End template passes, and real generator263 chunks (seeds 42/62,
//     Overworld; dims 1/2 via the template pass since the generator263 adapter
//     is Overworld-only).
import fs from 'node:fs';

const root = process.cwd() + '/';
globalThis.__MCRS_WASM_BYTES__ = new Uint8Array(fs.readFileSync(root + 'app/mcrs/pkg/mcjs_core.wasm'));
const { loadMcrs } = await import(root + 'app/mcrs/loader.js');
await loadMcrs();

const T = await import(root + 'app/js/local/vanilla26/template263.js');
T.tryLoadDefaultPackNode();
const { createGenerator263Adapter } = await import(root + 'app/js/local/gen263.js');
const { FeatureWorld263 } = await import(root + 'app/js/local/vanilla26/features263.js');
const S = await import(root + 'app/js/local/vanilla26/structures263.js');
const P = await import(root + 'app/js/local/vanilla26/templates-pass263.js');
const { JavaRandom } = await import(root + 'app/js/util/jrandom.js');
const { defaultState263, initBlocks263 } = await import(root + 'app/js/modules/shared.js');

const load = (p) => JSON.parse(fs.readFileSync(root + p, 'utf8'));
const data = load('app/data/gen263.json');
const blocks263 = load('app/data/mc263-blocks.json');
const biomes263 = load('app/data/mc263-biomes.json');
const blocks18 = load('app/data/blocks.json');
const biomes18 = load('app/data/biomes.json');
const s2Tables = new Uint8Array(fs.readFileSync(root + 'app/data/mc263-structures2.bin'));
initBlocks263(blocks263);

const FIX = 'tests/fixtures/263-data/data/minecraft/worldgen/';
const stripNs = (s) => String(s ?? '').replace(/^minecraft:/, '');
const biomeTags = new Map(Object.entries(data.biomeTags).map(([k, v]) => [k, new Set(v)]));
const biomeList = biomes263.biomes || [];
const biomeNames = biomeList.map((b) => stripNs(b.name || b.id || b));
const dimCode = { overworld: 0, nether: 1, end: 2 };
const dimBiomes = { 0: new Set(), 1: new Set(), 2: new Set() };
for (const b of biomeList) dimBiomes[dimCode[b.dimension]].add(stripNs(b.name));
const defs = S.structureDefs263();
const defIds = Object.keys(defs).sort();
const packIds = T.listStructureIds().map(stripNs).sort();
const NETHER_ONLY = new Set(['fortress', 'bastion_remnant', 'nether_fossil', 'ruined_portal_nether']);
const PROCEDURAL = new Set(['mineshaft', 'mineshaft_mesa', 'buried_treasure', 'desert_pyramid', 'jungle_pyramid', 'swamp_hut', 'monument', 'fortress', 'stronghold']);

let checks = 0, fails = 0;
const t0 = Date.now();
const ok = (cond, msg) => {
  checks++;
  if (cond) console.log('PASS ' + msg);
  else { console.error('FAIL ' + msg); fails++; }
  return !!cond;
};

// ---- 1. all 52 structure defs vs fixtures ---------------------------------
{
  ok(defIds.length === 52 && packIds.length === 52, 'pack holds 52 structure definitions (' + defIds.length + '/' + packIds.length + ')');
  const fixtureIds = fs.readdirSync(FIX + 'structure').filter((f) => f.endsWith('.json')).map((f) => f.replace(/\.json$/, '')).sort();
  ok(JSON.stringify(fixtureIds) === JSON.stringify(defIds) && JSON.stringify(packIds) === JSON.stringify(fixtureIds),
    'pack structure ids match the 52 fixture JSON files');

  const CORE = ['type', 'biomes', 'start_pool', 'size', 'start_height', 'terrain_adaptation', 'spawn_overrides', 'step'];
  let badOpt = [];
  for (const id of defIds) {
    const fx = load(FIX + 'structure/' + id + '.json');
    const pd = defs[id];
    const diff = CORE.filter((k) => JSON.stringify(pd[k] ?? null) !== JSON.stringify(fx[k] ?? null));
    ok(diff.length === 0, 'packed def ' + id + ' equals fixture on type/biomes/start_pool/size/start_height/terrain_adaptation/spawn_overrides/step' + (diff.length ? ' (diff: ' + diff.join(',') + ')' : ''));
    for (const k of Object.keys(fx)) {
      if (CORE.includes(k)) continue;
      if (JSON.stringify(pd[k] ?? null) !== JSON.stringify(fx[k] ?? null)) badOpt.push(id + '.' + k);
    }
    for (const k of Object.keys(pd)) {
      if (!(k in fx)) badOpt.push(id + '.extra:' + k);
    }
    const bspec = fx.biomes;
    const tag = typeof bspec === 'string' ? bspec.replace(/^#/, '') : null;
    const fxSet = tag ? biomeTags.get(tag) : null;
    const info = S.structureDefBiomes263(id, biomeTags);
    const good = !!tag && tag.startsWith('minecraft:has_structure/') && !!fxSet && fxSet.size > 0 &&
      info.tag === tag && info.biomes.length === fxSet.size &&
      info.biomes.every((b) => fxSet.has(b)) && info.biomes.every((b) => biomeNames.includes(b));
    ok(good, 'def ' + id + ' biomes ' + bspec + ' resolves to ' + info.biomes.length + ' real biomes');
  }
  ok(badOpt.length === 0, 'packed defs equal fixtures on every remaining field (max_distance/heightmap/padding/aliases/etc)' + (badOpt.length ? ' bad=' + badOpt.slice(0, 6).join(',') : ''));
}

// ---- 2. biome gate function for every def and all 67 biomes --------------
{
  let badTag = [];
  for (const id of defIds) {
    const fxTag = String(defs[id].biomes || '').replace(/^#/, '');
    const expSet = biomeTags.get(fxTag);
    const info = S.structureDefBiomes263(id, biomeTags);
    if (!expSet || info.tag !== fxTag || info.biomes.length !== expSet.size || !info.biomes.every((b) => expSet.has(b))) {
      badTag.push(id + ':' + info.tag + ':' + info.biomes.length);
    }
    const gateBad = [];
    for (const b of biomeNames) {
      const expected = info.biomes.includes(b);
      const bare = S.biomeAllowedForStructure263(id, b, biomeTags);
      const ns = S.biomeAllowedForStructure263(id, 'minecraft:' + b, biomeTags);
      if (bare !== expected || ns !== expected) gateBad.push(b + '=' + bare + '/' + ns + '!=' + expected);
    }
    ok(gateBad.length === 0, 'biome gate ' + id + ' accepts its ' + info.biomes.length + ' tag biomes and rejects the other ' + (67 - info.biomes.length) + ' biomes (bare + namespaced)' + (gateBad.length ? ' bad=' + gateBad.slice(0, 4).join(',') : ''));
  }
  ok(badTag.length === 0, 'structureDefBiomes263 returns the real tag biome set for all 52 defs' + (badTag.length ? ' bad=' + badTag.slice(0, 5).join(',') : ''));
  let tagBad = [];
  for (const id of defIds) {
    const info = S.structureDefBiomes263(id, biomeTags);
    const st = S.structureTag('minecraft:' + id);
    if (st !== info.tag) tagBad.push(id + ':' + st + '!=' + info.tag);
  }
  ok(tagBad.length === 0, 'structureTag returns the real namespaced tag for all 52 defs' + (tagBad.length ? ' bad=' + tagBad.slice(0, 5).join(',') : ''));
  ok(S.biomeAllowedForStructure263('minecraft:village_plains', 'minecraft:plains', biomeTags) &&
    !S.biomeAllowedForStructure263('minecraft:village_plains', 'minecraft:desert', biomeTags),
    'namespaced structure id and biome id are accepted by the gate');
  ok(S.biomeAllowedForStructure263('village_plains', 'minecraft:plains', biomeTags) &&
    !S.biomeAllowedForStructure263('village_plains', 'minecraft:the_end', biomeTags),
    'mixed bare/namespaced input gives the same gate result');
}

// ---- 3. dimension rules ---------------------------------------------------
{
  const wantDims = (id) => NETHER_ONLY.has(id) ? [1] : (id === 'end_city' ? [2] : [0]);
  let dcount = { 0: 0, 1: 0, 2: 0 };
  for (const id of defIds) {
    const want = wantDims(id);
    dcount[want[0]]++;
    const got = S.structureDimensions263(id);
    const allow = [0, 1, 2].every((d) => S.dimensionAllowsStructure263(id, d) === (d === want[0]));
    ok(JSON.stringify(got) === JSON.stringify(want) && allow, 'dimension gate ' + id + ' allows only dim ' + want[0]);
  }
  ok(dcount[0] === 47 && dcount[1] === 4 && dcount[2] === 1, '47 Overworld defs, 4 Nether-only defs, 1 End-only def');
  for (const id of ['bastion_remnant', 'nether_fossil', 'ruined_portal_nether']) {
    ok(S.dimensionAllowsStructure263(id, 1) && !S.dimensionAllowsStructure263(id, 0) && !S.dimensionAllowsStructure263(id, 2),
      id + ' generates only in dim 1 and is rejected in Overworld and End');
  }
  ok(S.dimensionAllowsStructure263('end_city', 2) && !S.dimensionAllowsStructure263('end_city', 0) && !S.dimensionAllowsStructure263('end_city', 1),
    'end_city generates only in dim 2 and is rejected in Overworld and Nether');
  ok(S.dimensionAllowsStructure263('minecraft:fortress', 1) && !S.dimensionAllowsStructure263('minecraft:fortress', 0),
    'fortress is Nether-only and accepts namespaced ids');
  ok(S.dimensionAllowsStructure263('village_plains', 0) && !S.dimensionAllowsStructure263('village_plains', 1) && !S.dimensionAllowsStructure263('village_plains', 2),
    'overworld structure types stay out of the Nether and End');
}

// ---- 4. all 21 structure sets --------------------------------------------
{
  const setFiles = fs.readdirSync(FIX + 'structure_set').filter((f) => f.endsWith('.json')).map((f) => f.replace(/\.json$/, '')).sort();
  ok(S.SETS.length === 21, 'SETS exports 21 structure sets');
  ok(JSON.stringify([...S.SETS].map((s) => s.name).sort()) === JSON.stringify(setFiles), 'SETS names match the 21 fixture structure_set files');
  const byName = new Map(S.SETS.map((s) => [s.name, s]));
  for (const name of setFiles) {
    const j = load(FIX + 'structure_set/' + name + '.json');
    const p = j.placement || {};
    const s = byName.get(name);
    const exp = {
      placementType: stripNs(p.type || 'random_spread'),
      spacing: p.spacing ?? 1,
      separation: p.separation ?? 0,
      salt: p.salt ?? 0,
      frequency: p.frequency ?? 1,
      reduction: stripNs(p.frequency_reduction_method || 'default'),
      spread: stripNs(p.spread_type || 'linear') === 'triangular' ? 'triangular' : 'linear',
      entries: (j.structures || []).map((e) => ({ structure: 'minecraft:' + stripNs(e.structure), weight: e.weight ?? 1 })),
      exclusionZone: p.exclusion_zone ? { chunkCount: p.exclusion_zone.chunk_count | 0, otherSet: stripNs(p.exclusion_zone.other_set) } : undefined,
      locateOffset: p.locate_offset ? p.locate_offset.map((v) => v | 0) : undefined,
    };
    const bad = [];
    for (const k of ['placementType', 'spacing', 'separation', 'salt', 'frequency', 'reduction', 'spread']) {
      if (s[k] !== exp[k]) bad.push(k + ':' + s[k] + '!=' + exp[k]);
    }
    if (JSON.stringify(s.entries) !== JSON.stringify(exp.entries)) bad.push('entries');
    if (JSON.stringify(s.exclusionZone ?? null) !== JSON.stringify(exp.exclusionZone ?? null)) bad.push('exclusion_zone');
    if (JSON.stringify(s.locateOffset ?? null) !== JSON.stringify(exp.locateOffset ?? null)) bad.push('locate_offset');
    if (name === 'strongholds') {
      if (s.placementType !== 'concentric_rings' || s.distance !== (p.distance | 0) || s.count !== (p.count | 0) || s.ringSpread !== (p.spread | 0)) bad.push('concentric_rings');
    } else if (s.placementType !== 'random_spread') bad.push('type');
    ok(bad.length === 0, 'set ' + name + ' matches fixture (spacing ' + s.spacing + ', separation ' + s.separation + ', salt ' + s.salt + ', ' + s.spread + ', entries ' + s.entries.length + ')' + (bad.length ? ' bad=' + bad.join(',') : ''));

    const badEntry = [], badWeight = [];
    for (const e of s.entries) {
      if (typeof e.structure !== 'string' || !e.structure.startsWith('minecraft:') || !defs[stripNs(e.structure)]) badEntry.push(String(e.structure));
      if (!Number.isInteger(e.weight) || e.weight <= 0) badWeight.push(e.structure + ':' + e.weight);
    }
    ok(badEntry.length === 0, 'set ' + name + ' entries all resolve to packed structure defs' + (badEntry.length ? ' bad=' + badEntry.join(',') : ''));
    ok(badWeight.length === 0, 'set ' + name + ' entries all have positive integer weights' + (badWeight.length ? ' bad=' + badWeight.join(',') : ''));

    const dimCount = { 0: 0, 1: 0, 2: 0 };
    for (const e of s.entries) dimCount[S.structureDimensions263(e.structure)[0]]++;
    let dimRule = true;
    if (name === 'end_cities') dimRule = dimCount[0] === 0 && dimCount[1] === 0 && dimCount[2] === s.entries.length && s.entries.every((e) => stripNs(e.structure) === 'end_city');
    else if (name === 'nether_complexes' || name === 'nether_fossils') dimRule = dimCount[0] === 0 && dimCount[2] === 0 && dimCount[1] === s.entries.length;
    else if (name === 'ruined_portals') dimRule = dimCount[0] === 6 && dimCount[1] === 1 && dimCount[2] === 0 &&
      s.entries.filter((e) => S.structureDimensions263(e.structure)[0] === 1).length === 1 &&
      S.structureDimensions263(s.entries.find((e) => S.structureDimensions263(e.structure)[0] === 1).structure)[0] === 1 &&
      stripNs(s.entries.find((e) => S.structureDimensions263(e.structure)[0] === 1).structure) === 'ruined_portal_nether';
    else dimRule = dimCount[1] === 0 && dimCount[2] === 0;
    ok(dimRule, 'set ' + name + ' respects dimension gates (overworld ' + dimCount[0] + ', nether ' + dimCount[1] + ', end ' + dimCount[2] + ')');

    // For each dimension, entries allowed in that dim must have biome tags inside that dim's biome registry.
    for (const dim of [0, 1, 2]) {
      const allowed = s.entries.filter((e) => S.dimensionAllowsStructure263(e.structure, dim));
      const wrong = [];
      for (const e of allowed) {
        const info = S.structureDefBiomes263(e.structure, biomeTags);
        if (!info.biomes.length || !info.biomes.every((b) => dimBiomes[dim].has(b))) wrong.push(e.structure);
      }
      ok(wrong.length === 0, 'set ' + name + ' dim ' + dim + ' allowed entries (' + allowed.length + ') have biome tags inside that dimension' + (wrong.length ? ' bad=' + wrong.join(',') : ''));
    }
  }

  // Every def appears in exactly one set, and its biome tag belongs to its dimension.
  const entryCount = new Map();
  for (const s of S.SETS) for (const e of s.entries) entryCount.set(stripNs(e.structure), (entryCount.get(stripNs(e.structure)) || 0) + 1);
  for (const id of defIds) {
    ok(entryCount.get(id) === 1, 'def ' + id + ' appears in exactly one structure set');
  }
  let badBiomeEntry = [];
  for (const s of S.SETS) {
    for (const e of s.entries) {
      const id = stripNs(e.structure);
      const info = S.structureDefBiomes263(e.structure, biomeTags);
      const dims = S.structureDimensions263(e.structure);
      if (!info.biomes.length || !info.biomes.every((b) => dimBiomes[dims[0]].has(b))) badBiomeEntry.push(id);
    }
  }
  ok(badBiomeEntry.length === 0, 'no set entry has an empty biome tag or a biome from another dimension' + (badBiomeEntry.length ? ' bad=' + badBiomeEntry.join(',') : ''));

  // Template-handled structures and S2-owned sets.
  ok(S.S2_OWNED_SETS.size === 7 && ['ancient_cities', 'end_cities', 'nether_complexes', 'nether_fossils', 'strongholds', 'trail_ruins', 'woodland_mansions'].every((n) => S.S2_OWNED_SETS.has(n)),
    'S2_OWNED_SETS holds the 7 structures2-owned set names');
  ok([...S.S2_OWNED_SETS].every((n) => byName.has(n)), 'every S2-owned set name exists in SETS');
  let badHandled = [];
  for (const id of defIds) {
    const want = !PROCEDURAL.has(id);
    const handled = P.isTemplateHandledId('minecraft:' + id);
    const inS26 = P.TEMPLATE_S26_IDS.has('minecraft:' + id);
    if (handled !== want || inS26 !== want) badHandled.push(id + ':' + handled + '/' + inS26 + '!=' + want);
  }
  ok(badHandled.length === 0, 'template-handled classification matches all 52 defs (43 template-backed, 9 procedural) and TEMPLATE_S26_IDS holds them' + (badHandled.length ? ' bad=' + badHandled.slice(0, 6).join(',') : ''));
  const s26Extra = [...P.TEMPLATE_S26_IDS].filter((id) => !defs[stripNs(id)]);
  ok(P.TEMPLATE_S26_IDS.size === 44 && s26Extra.length === 1 && s26Extra[0] === 'minecraft:woodland_mansion' && P.isTemplateHandledId('minecraft:woodland_mansion'),
    'TEMPLATE_S26_IDS has 43 template-backed defs plus the woodland_mansion alias (' + P.TEMPLATE_S26_IDS.size + ')');

  // Exclusion zone and concentric rings details.
  const outpost = byName.get('pillager_outposts');
  ok(outpost.exclusionZone && outpost.exclusionZone.chunkCount === 10 && outpost.exclusionZone.otherSet === 'villages' && byName.has(outpost.exclusionZone.otherSet),
    'pillager_outposts keeps the 10-chunk villages exclusion zone and its other set exists');
  ok(outpost.frequency === 0.2 && outpost.reduction === 'legacy_type_1', 'pillager_outposts keeps frequency 0.2 with legacy_type_1 reduction');
  const strong = byName.get('strongholds');
  ok(strong.placementType === 'concentric_rings' && strong.distance === 32 && strong.count === 128 && strong.ringSpread === 3 && strong.entries.length === 1 && strong.entries[0].structure === 'minecraft:stronghold',
    'strongholds keeps concentric_rings distance 32 / count 128 / spread 3 and the stronghold entry');
  const strongJson = T.getStructureSet('strongholds');
  const preferredTag = strongJson && strongJson.placement ? String(strongJson.placement.preferred_biomes || '').replace(/^#/, '') : '';
  const preferredSet = preferredTag ? biomeTags.get(preferredTag) : null;
  ok(preferredTag === 'minecraft:stronghold_biased_to' && !!preferredSet && preferredSet.size > 0 && [...preferredSet].every((b) => dimBiomes[0].has(stripNs(b))),
    'strongholds pack JSON carries preferred_biomes #minecraft:stronghold_biased_to resolving to overworld biomes (' + (preferredSet ? preferredSet.size : 0) + ')');
  if (strong.preferredBiomes === undefined) {
    console.log('NOTE: normalizeSetFromPack drops strongholds placement.preferred_biomes from SETS (pack JSON has it; strongholds placement is handled by the structures2 bridge)');
  }
}

// ---- 5a. JS structure context biome selection/rejection -------------------
{
  function contextStart({ seed = 42, dim = 0, biome, sid, cx, cz }) {
    const ctx = S.createStructureContext263({
      seed, dim, minY: -64, height: 384, seaLevel: 63,
      biomeAtQuart: () => 'minecraft:' + stripNs(biome),
      biomeTags, heightAt: () => 64,
    });
    return ctx.startForChunk('minecraft:' + sid, cx, cz);
  }
  function potentialChunkOf(set, rx, rz, seed = 42n) {
    const r = new JavaRandom(0);
    r.setSeed(BigInt(rx) * 341873128712n + BigInt(rz) * 132897987541n + BigInt(seed) + BigInt(set.salt));
    const range = set.spacing - set.separation;
    const tri = set.spread === 'triangular';
    const ox = tri ? (r.nextInt(range) + r.nextInt(range)) >> 1 : r.nextInt(range);
    const oz = tri ? (r.nextInt(range) + r.nextInt(range)) >> 1 : r.nextInt(range);
    return { x: rx * set.spacing + ox, z: rz * set.spacing + oz };
  }
  const byName = new Map(S.SETS.map((s) => [s.name, s]));
  const vInfo = S.structureDefBiomes263('village_plains', biomeTags);
  const vPlain = contextStart({ biome: 'plains', sid: 'village_plains', cx: 41, cz: -19 });
  ok(!!vPlain && vPlain.structure === 'minecraft:village_plains', 'context: village_plains start is placed at (41,-19) seed 42 when the biome is plains');
  ok(contextStart({ biome: 'plains', sid: 'village_desert', cx: 41, cz: -19 }) === null,
    'context: the same chunk has no village_desert start when the biome is plains');
  const vDesert = contextStart({ biome: 'desert', sid: 'village_desert', cx: 41, cz: -19 });
  ok(!!vDesert && vDesert.structure === 'minecraft:village_desert', 'context: the same village chunk picks village_desert when the biome is desert');
  ok(contextStart({ biome: 'desert', sid: 'village_plains', cx: 41, cz: -19 }) === null,
    'context: the same chunk has no village_plains start when the biome is desert');
  const vTaiga = contextStart({ biome: 'taiga', sid: 'village_taiga', cx: 41, cz: -19 });
  ok(!!vTaiga && vTaiga.structure === 'minecraft:village_taiga', 'context: the same village chunk picks village_taiga when the biome is taiga');
  for (const b of ['lukewarm_ocean', 'the_void', 'nether_wastes', 'the_end']) {
    ok(contextStart({ biome: b, sid: 'village_plains', cx: 41, cz: -19 }) === null &&
      contextStart({ biome: b, sid: 'village_desert', cx: 41, cz: -19 }) === null,
      'context: villages reject non-tag biome ' + b + ' even at the potential chunk');
  }
  const villageTagSet = biomeTags.get('minecraft:has_structure/village_plains');
  ok(vInfo.biomes.includes('plains') && vInfo.biomes.includes('meadow') && !vInfo.biomes.includes('desert') && !villageTagSet.has('lukewarm_ocean'),
    'village_plains tag includes plains/meadow and excludes desert/lukewarm_ocean');

  const tInfo = S.structureDefBiomes263('trial_chambers', biomeTags);
  const tBiome = tInfo.biomes.includes('forest') ? 'forest' : tInfo.biomes[0];
  const tDis = biomeNames.find((b) => !tInfo.biomes.includes(b));
  const tOk = contextStart({ biome: tBiome, sid: 'trial_chambers', cx: 19, cz: -15 });
  ok(!!tOk && tOk.structure === 'minecraft:trial_chambers', 'context: trial_chambers places in tag biome ' + tBiome + ' (seed 42, 19,-15)');
  ok(contextStart({ biome: tDis, sid: 'trial_chambers', cx: 19, cz: -15 }) === null,
    'context: trial_chambers is rejected in non-tag biome ' + tDis);

  const oInfo = S.structureDefBiomes263('pillager_outpost', biomeTags);
  const oBiome = oInfo.biomes.includes('taiga') ? 'taiga' : oInfo.biomes[0];
  const oDis = biomeNames.find((b) => !oInfo.biomes.includes(b));
  const oOk = contextStart({ biome: oBiome, sid: 'pillager_outpost', cx: 86, cz: -46 });
  ok(!!oOk && oOk.structure === 'minecraft:pillager_outpost', 'context: pillager_outpost places in tag biome ' + oBiome + ' (seed 42, 86,-46)');
  ok(contextStart({ biome: oDis, sid: 'pillager_outpost', cx: 86, cz: -46 }) === null,
    'context: pillager_outpost is rejected in non-tag biome ' + oDis);

  const cInfo = S.structureDefBiomes263('abandoned_camp_forest', biomeTags);
  const cBiome = cInfo.biomes.includes('old_growth_birch_forest') ? 'old_growth_birch_forest' : cInfo.biomes[0];
  const cExpected = S.SETS.find((s) => s.name === 'abandoned_camp').entries.find((e) => S.biomeAllowedForStructure263(e.structure, cBiome, biomeTags));
  const cOk = cExpected ? contextStart({ biome: cBiome, sid: stripNs(cExpected.structure), cx: -70, cz: 25 }) : null;
  ok(!!cOk && !!cExpected && cOk.structure === cExpected.structure, 'context: abandoned camp picks the matching biome variant ' + (cExpected && cExpected.structure) + ' for ' + cBiome);
  const cDis = biomeNames.find((b) => !S.SETS.find((s) => s.name === 'abandoned_camp').entries.some((e) => S.biomeAllowedForStructure263(e.structure, b, biomeTags)));
  ok(!!cDis && S.SETS.find((s) => s.name === 'abandoned_camp').entries.every((e) => contextStart({ biome: cDis, sid: stripNs(e.structure), cx: -70, cz: 25 }) === null),
    'context: abandoned camp is rejected in non-tag biome ' + cDis);

  // ruined_portals set mixes Overworld portals and ruined_portal_nether: dimension gate.
  const rpSet = byName.get('ruined_portals');
  const rp = potentialChunkOf(rpSet, 0, -2, 42n);
  const rpNetherDim0 = contextStart({ biome: 'nether_wastes', sid: 'ruined_portal_nether', cx: rp.x, cz: rp.z, dim: 0 });
  ok(rpNetherDim0 === null, 'context: ruined_portal_nether is rejected at dim 0 even in nether_wastes');
  const rpNetherDim1 = contextStart({ biome: 'nether_wastes', sid: 'ruined_portal_nether', cx: rp.x, cz: rp.z, dim: 1 });
  ok(!!rpNetherDim1 && rpNetherDim1.structure === 'minecraft:ruined_portal_nether', 'context: ruined_portal_nether places at dim 1 in nether_wastes');
  ok(contextStart({ biome: 'plains', sid: 'ruined_portal_nether', cx: rp.x, cz: rp.z, dim: 1 }) === null,
    'context: ruined_portal_nether is rejected in dim 1 in plains');
  const rpOver = rpSet.entries.find((e) => S.structureDimensions263(e.structure)[0] === 0);
  const rpOverBiome = S.structureDefBiomes263(rpOver.structure, biomeTags).biomes[0];
  const rpOverStart = contextStart({ biome: rpOverBiome, sid: stripNs(rpOver.structure), cx: rp.x, cz: rp.z, dim: 0 });
  ok(!!rpOverStart && rpOverStart.structure === rpOver.structure, 'context: Overworld ruined portal ' + rpOver.structure + ' places in its biome ' + rpOverBiome + ' at dim 0');
}

// ---- 5b. template pass revalidation for all 52 defs x 3 dims -------------
{
  let cur = 'plains';
  const tps = {};
  for (const dim of [0, 1, 2]) {
    tps[dim] = P.createTemplatePass263({
      seed: '42', primaryCtx: null, s2Bridge: null, surfaceHeightAt: () => 64,
      minY: -64, height: 384, dim, biomeTags, biomeAtQuart: () => cur, sets: [],
    });
  }
  for (const id of defIds) {
    const info = S.structureDefBiomes263('minecraft:' + id, biomeTags);
    const allowBiome = 'minecraft:' + info.biomes[0];
    const disBiome = 'minecraft:' + biomeNames.find((b) => !info.biomes.includes(b));
    for (const dim of [0, 1, 2]) {
      const want = S.dimensionAllowsStructure263(id, dim);
      cur = allowBiome;
      const a = tps[dim].revalidateStartBiome('minecraft:' + id, 1, 1, 64);
      cur = disBiome;
      const d = tps[dim].revalidateStartBiome('minecraft:' + id, 1, 1, 64);
      ok(a === want && d === false, 'revalidateStartBiome ' + id + ' dim ' + dim + ': tag biome ' + (a ? 'accepted' : 'blocked') + ', non-tag biome rejected' + (a !== want || d !== false ? ' (got ' + a + '/' + d + ', want ' + want + '/false)' : ''));
    }
  }
}

// ---- 5c. synthetic Nether/End template passes (real templates) ------------
{
  const minY = -64, height = 384;
  function syntheticWorld(cx, cz) {
    const c = { blocks: new Uint16Array(16 * 16 * height), biomes: new Uint8Array(24 * 64), minY, height, cx, cz };
    const dirt = defaultState263('dirt');
    for (let z = 0; z < 16; z++) for (let x = 0; x < 16; x++) {
      for (let y = minY; y <= 60; y++) c.blocks[((y - minY) << 8) | (z << 4) | x] = dirt;
    }
    const chunks = new Map([[cx + ',' + cz, c]]);
    return new FeatureWorld263({ chunks, minY, height, tags: new Map(), providers: new Map() });
  }
  function runSynth(dim, id, cx0, cz0, y, biome, setName) {
    const world = syntheticWorld(cx0, cz0);
    const s2Bridge = {
      ready: true,
      startsForChunk(px, pz) {
        return (px === cx0 && pz === cz0)
          ? [{ id, ChunkX: cx0, ChunkZ: cz0, BB: [cx0 * 16, y, cz0 * 16, cx0 * 16 + 15, y + 10, cz0 * 16 + 15] }]
          : [];
      },
    };
    const tp = P.createTemplatePass263({
      seed: '42', primaryCtx: null, s2Bridge, surfaceHeightAt: () => y,
      minY, height, dim, biomeTags, biomeAtQuart: () => biome,
      sets: [{ name: setName, spacing: 1, separation: 0, salt: 0, triangular: false, radius: 0, ids: [id] }],
    });
    const painted = tp.paintChunk(world, cx0, cz0, { ctxIndex: 0 });
    const records = tp.takeChunkRecords(cx0, cz0);
    const entry = tp.debugEntry('s2', id, cx0, cz0);
    return { painted, records, entry, tp };
  }
  const bOk = runSynth(1, 'minecraft:bastion_remnant', 5, 5, 33, 'minecraft:nether_wastes', 'nether_complexes');
  ok(bOk.painted > 0 && !!bOk.entry && bOk.entry.pieces.length >= 20 && bOk.tp.stats.biomeRejected === 0,
    'dim 1 template pass: bastion_remnant generates in nether_wastes (' + (bOk.entry ? bOk.entry.pieces.length : 0) + ' pieces, ' + bOk.painted + ' blocks)');
  const bPlains = runSynth(1, 'minecraft:bastion_remnant', 5, 5, 33, 'minecraft:plains', 'nether_complexes');
  ok(bPlains.painted === 0 && !bPlains.entry && bPlains.tp.stats.biomeRejected === 1,
    'dim 1 template pass: bastion_remnant rejected in non-tag biome plains');
  const bDim0 = runSynth(0, 'minecraft:bastion_remnant', 5, 5, 33, 'minecraft:nether_wastes', 'nether_complexes');
  ok(bDim0.painted === 0 && !bDim0.entry && bDim0.tp.stats.biomeRejected === 1,
    'dim 0 template pass: bastion_remnant rejected by the dimension gate even in nether_wastes');

  const fOk = runSynth(1, 'minecraft:nether_fossil', 1, 1, 64, 'minecraft:soul_sand_valley', 'nether_fossils');
  ok(fOk.painted > 0 && !!fOk.entry && fOk.entry.pieces.length >= 1 && fOk.tp.stats.biomeRejected === 0,
    'dim 1 template pass: nether_fossil generates in soul_sand_valley (' + fOk.painted + ' blocks)');
  const fWrongNether = runSynth(1, 'minecraft:nether_fossil', 1, 1, 64, 'minecraft:nether_wastes', 'nether_fossils');
  ok(fWrongNether.painted === 0 && !fWrongNether.entry && fWrongNether.tp.stats.biomeRejected === 1,
    'dim 1 template pass: nether_fossil rejected in nether_wastes (its tag is soul_sand_valley only)');
  const fDim0 = runSynth(0, 'minecraft:nether_fossil', 1, 1, 64, 'minecraft:soul_sand_valley', 'nether_fossils');
  ok(fDim0.painted === 0 && !fDim0.entry && fDim0.tp.stats.biomeRejected === 1,
    'dim 0 template pass: nether_fossil rejected by the dimension gate');

  const rpOk = runSynth(1, 'minecraft:ruined_portal_nether', 1, 1, 64, 'minecraft:nether_wastes', 'ruined_portals');
  ok(rpOk.painted > 0 && !!rpOk.entry && rpOk.entry.pieces.length >= 1 && rpOk.tp.stats.biomeRejected === 0,
    'dim 1 template pass: ruined_portal_nether generates in nether_wastes (' + rpOk.painted + ' blocks)');
  const rpPlains = runSynth(1, 'minecraft:ruined_portal_nether', 1, 1, 64, 'minecraft:plains', 'ruined_portals');
  ok(rpPlains.painted === 0 && !rpPlains.entry && rpPlains.tp.stats.biomeRejected === 1,
    'dim 1 template pass: ruined_portal_nether rejected in plains');
  const rpDim0 = runSynth(0, 'minecraft:ruined_portal_nether', 1, 1, 64, 'minecraft:nether_wastes', 'ruined_portals');
  ok(rpDim0.painted === 0 && !rpDim0.entry && rpDim0.tp.stats.biomeRejected === 1,
    'dim 0 template pass: ruined_portal_nether rejected by the dimension gate even in nether_wastes');

  const eOk = runSynth(2, 'minecraft:end_city', 3, 3, 64, 'minecraft:end_highlands', 'end_cities');
  ok(eOk.painted > 0 && !!eOk.entry && eOk.entry.pieces.length >= 20 && eOk.tp.stats.biomeRejected === 0,
    'dim 2 template pass: end_city generates in end_highlands (' + (eOk.entry ? eOk.entry.pieces.length : 0) + ' pieces, ' + eOk.painted + ' blocks)');
  const eHighlandsInOverworld = runSynth(0, 'minecraft:end_city', 3, 3, 64, 'minecraft:end_highlands', 'end_cities');
  ok(eHighlandsInOverworld.painted === 0 && !eHighlandsInOverworld.entry && eHighlandsInOverworld.tp.stats.biomeRejected === 1,
    'dim 0 template pass: end_city rejected by the dimension gate even in end_highlands');
  const eHighlandsInNether = runSynth(1, 'minecraft:end_city', 3, 3, 64, 'minecraft:end_highlands', 'end_cities');
  ok(eHighlandsInNether.painted === 0 && !eHighlandsInNether.entry && eHighlandsInNether.tp.stats.biomeRejected === 1,
    'dim 1 template pass: end_city rejected by the dimension gate even in end_highlands');
  const eTheEnd = runSynth(2, 'minecraft:end_city', 3, 3, 64, 'minecraft:the_end', 'end_cities');
  ok(eTheEnd.painted === 0 && !eTheEnd.entry && eTheEnd.tp.stats.biomeRejected === 1,
    'dim 2 template pass: end_city rejected in the_end (outside its end_highlands/end_midlands tag)');
}

// ---- 5d. real generator263 chunks (Overworld, seeds 42 and 62) ------------
{
  const adapters = new Map();
  function adapterFor(seed) {
    if (!adapters.has(seed)) {
      adapters.set(seed, createGenerator263Adapter({
        seed: String(seed), data, blocks263, biomes263, blocks18, biomes18, structure2Tables: s2Tables,
      }));
    }
    return adapters.get(seed);
  }
  const cache = new Map();
  function chunkOf(seed, cx, cz) {
    const k = seed + '|' + cx + ',' + cz;
    if (!cache.has(k)) cache.set(k, adapterFor(seed).genChunkNative(cx, cz));
    return cache.get(k);
  }
  const known = [
    [42, 41, -19, 'minecraft:village_plains'],
    [42, 19, -15, 'minecraft:trial_chambers'],
    [42, 86, -46, 'minecraft:pillager_outpost'],
    [42, -70, 25, 'abandoned_camp'],
    [42, 51, -47, 'minecraft:ancient_city'],
    [42, 2, -34, 'minecraft:trail_ruins'],
    [42, 3, 10, 'minecraft:ocean_ruin_cold'],
    [42, 1, 130, 'minecraft:shipwreck'],
    [62, -29, -30, 'minecraft:trial_chambers'],
    [62, -164, -161, 'abandoned_camp'],
  ];
  const allEntries = S.SETS.flatMap((s) => s.entries.map((e) => ({ set: s.name, structure: e.structure })));
  const seenStartIds = new Set();
  const chunkResults = [];
  for (const [seed, cx, cz, wantId] of known) {
    const ch = chunkOf(seed, cx, cz);
    const raw = adapterFor(seed)._raw();
    const starts = Object.entries((ch.structures && ch.structures.starts) || {}).filter(([, v]) => !!v);
    const found = wantId.startsWith('abandoned_camp')
      ? starts.find(([id]) => id.startsWith('minecraft:abandoned_camp_'))
      : starts.find(([id]) => id === wantId);
    ok(!!found, 'seed ' + seed + ' chunk (' + cx + ',' + cz + '): expected start ' + wantId + ' exists' + (found ? '' : ' (got: ' + starts.map(([id]) => id).join(',') + ')'));

    const badDim = [], badBiome = [], badEntry = [];
    for (const [id, st] of starts) {
      seenStartIds.add(id);
      if (!S.dimensionAllowsStructure263(id, 0)) badDim.push(id);
      if (!allEntries.some((e) => e.structure === id)) badEntry.push(id);
      const info = S.structureDefBiomes263(id, biomeTags);
      const scx = Number.isFinite(st.ChunkX) ? st.ChunkX : cx;
      const scz = Number.isFinite(st.ChunkZ) ? st.ChunkZ : cz;
      const qx = (scx * 16 + 8) >> 2, qz = (scz * 16 + 8) >> 2;
      const b = Array.isArray(st.BB) ? st.BB : [0, 64, 0, 0, 64, 0];
      const ys = [...new Set([b[1] | 0, ((b[1] | 0) + (b[4] | 0)) >> 1, 64, 32, -20].map((y) => y >> 2))];
      const samples = ys.map((qy) => stripNs(raw.biomeAtQuart(qx, qy, qz)));
      if (!samples.some((bn) => info.biomes.includes(bn))) badBiome.push(id + ':' + samples.join('/'));
    }
    ok(badDim.length === 0, 'seed ' + seed + ' chunk (' + cx + ',' + cz + '): every start is dimension-allowed in dim 0 (' + starts.length + ' starts)' + (badDim.length ? ' bad=' + badDim.join(',') : ''));
    ok(badBiome.length === 0, 'seed ' + seed + ' chunk (' + cx + ',' + cz + '): every start biome is inside its 26.3 biomes tag' + (badBiome.length ? ' bad=' + badBiome.join(',') : ''));
    ok(badEntry.length === 0 && starts.every(([id]) => allEntries.some((e) => e.structure === id)),
      'seed ' + seed + ' chunk (' + cx + ',' + cz + '): every start id belongs to a real structure set entry' + (badEntry.length ? ' bad=' + badEntry.join(',') : ''));

    // Stronger biome anchor checks on the expected start itself.
    if (found) {
      const [id, st] = found;
      const info = S.structureDefBiomes263(id, biomeTags);
      const qx = (((Number.isFinite(st.ChunkX) ? st.ChunkX : cx) * 16 + 8) >> 2);
      const qz = (((Number.isFinite(st.ChunkZ) ? st.ChunkZ : cz) * 16 + 8) >> 2);
      const b = Array.isArray(st.BB) ? st.BB : [0, 64, 0, 0, 64, 0];
      const startBiome = stripNs(raw.biomeAtQuart(qx, 64 >> 2, qz));
      if (id === 'minecraft:village_plains') {
        ok(startBiome === 'plains' && info.biomes.includes(startBiome), 'seed ' + seed + ' village_plains chunk center biome is plains (inside its tag)');
      } else if (id === 'minecraft:pillager_outpost') {
        ok(info.biomes.includes(startBiome), 'seed ' + seed + ' pillager_outpost chunk center biome ' + startBiome + ' is inside its tag');
      } else if (id.startsWith('minecraft:abandoned_camp_')) {
        const variant = id.replace('minecraft:abandoned_camp_', '');
        ok(startBiome === variant.replace(/_/g, '_') && info.biomes.includes(startBiome), 'seed ' + seed + ' abandoned camp variant ' + variant + ' matches chunk biome ' + startBiome);
      } else if (id === 'minecraft:ancient_city') {
        const deep = stripNs(raw.biomeAtQuart(qx, (b[1] | 0) >> 2, qz));
        ok(deep === 'deep_dark' && info.biomes.includes(deep), 'seed ' + seed + ' ancient_city start biome is deep_dark (inside its tag)');
      } else if (id === 'minecraft:trail_ruins') {
        const tb = stripNs(raw.biomeAtQuart(qx, (b[1] | 0) >> 2, qz));
        ok(info.biomes.includes(tb), 'seed ' + seed + ' trail_ruins start biome ' + tb + ' is inside its tag');
      } else {
        const sb = stripNs(raw.biomeAtQuart(qx, (b[1] | 0) >> 2, qz));
        const sb2 = stripNs(raw.biomeAtQuart(qx, 64 >> 2, qz));
        ok(info.biomes.includes(sb) || info.biomes.includes(sb2), 'seed ' + seed + ' ' + id + ' start biome (' + sb + '/' + sb2 + ') is inside its tag');
      }
    }
    chunkResults.push([seed, cx, cz, ch, starts]);
  }
  // Cross-chunk summary assertions.
  const endOnly = S.SETS.find((s) => s.name === 'end_cities').entries.map((e) => e.structure);
  const netherFromSets = S.SETS.flatMap((s) => s.entries.map((e) => e.structure)).filter((id) => S.structureDimensions263(id).includes(1));
  ok([...seenStartIds].every((id) => S.dimensionAllowsStructure263(id, 0)), 'no Nether/End-only structure type appears in any generated Overworld chunk');
  ok(![...seenStartIds].some((id) => endOnly.includes(id)), 'end_city never appears in Overworld chunks');
  ok(![...seenStartIds].some((id) => netherFromSets.includes(id)), 'Nether-only structure types never appear in Overworld chunks');
  ok(seenStartIds.has('minecraft:ancient_city') && seenStartIds.has('minecraft:trail_ruins') && seenStartIds.has('minecraft:village_plains') && seenStartIds.has('minecraft:trial_chambers'),
    'real Overworld chunks cover village, trial chambers, abandoned camp, pillager outpost, ancient city, trail ruins, ocean ruin and shipwreck starts');
  ok(chunkResults.some(([seed, , , , starts]) => seed === 62 && starts.some(([id]) => id.startsWith('minecraft:abandoned_camp_'))),
    'seed 62 chunk (-164,-161) carries an abandoned camp start');
  const rejects = [42, 62].map((seed) => adapterFor(seed)._raw().templatePass.stats.biomeRejected);
  ok(rejects.every((n) => n === 0), 'template pass biomeRejected stays 0 on valid real chunks (seeds 42/62: ' + rejects.join('/') + ')');
}

if (fails) {
  console.error('\nbiome gate 263: ' + fails + ' failure(s), ' + checks + ' checks');
  process.exit(1);
}
console.log('\nbiome gate 263: ' + checks + ' checks, all passed in ' + ((Date.now() - t0) / 1000).toFixed(1) + 's');
