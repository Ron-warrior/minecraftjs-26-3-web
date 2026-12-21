// End-to-end integration checks for real 26.3 structure chest loot and
// template records (item 10).
//
// Generates real chunks through the 26.3 worldgen adapter (real jigsaw /
// template families, real structure defs, real processor lists), collects the
// template pass side-channel records (structureChests, structureBlockEntities,
// structureSpawners, structureEntities), rolls every container record with the
// real 26.3 loot tables (app/data/mc263-structure-loot.json), and feeds the
// generated chunk records into LocalServer.prototype.consumeStructureChunk263.
//
// Run: node tests/test-loot-integration263.mjs
import fs from 'node:fs';

const root = process.cwd() + '/';
globalThis.__MCRS_WASM_BYTES__ = new Uint8Array(fs.readFileSync(root + 'app/mcrs/pkg/mcjs_core.wasm'));
const { loadMcrs } = await import(root + 'app/mcrs/loader.js');
await loadMcrs();
const { createGenerator263Adapter } = await import(root + 'app/js/local/gen263.js');
const { LocalServer } = await import(root + 'app/js/local/server.js');
const L = await import(root + 'app/js/local/vanilla26/loot-structure263.js');
const T = await import(root + 'app/js/local/vanilla26/template263.js');
const { blockForState, initBlocks263 } = await import(root + 'app/js/modules/shared.js');

const load = (p) => JSON.parse(fs.readFileSync(root + p, 'utf8'));
const DATA = load('app/data/mc263-structure-loot.json');
const ITEMS = load('app/data/items.json');
const data = load('app/data/gen263.json');
const blocks263 = load('app/data/mc263-blocks.json');
const biomes263 = load('app/data/mc263-biomes.json');
const blocks18 = load('app/data/blocks.json');
const biomes18 = load('app/data/biomes.json');
const structure2Tables = new Uint8Array(fs.readFileSync(root + 'app/data/mc263-structures2.bin'));
initBlocks263(blocks263);
T.tryLoadDefaultPackNode();

const ITEM_BY_ID = new Map(ITEMS.map((r) => [r.id | 0, r]));
const TABLES = DATA.tables || {};
const OLD_GEN_POOL = new Set([264, 265, 266, 331, 287, 296, 297, 318, 345, 329, 280, 322]);

let passed = 0, failed = 0;
const fails = [];
function ok(cond, name, detail = '') {
  if (cond) { passed++; return true; }
  failed++;
  fails.push(name + (detail ? ': ' + detail : ''));
  console.error('FAIL ' + name + (detail ? ': ' + detail : ''));
  return false;
}
const bare = (s) => String(s == null ? '' : s).replace(/^minecraft:/, '');
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const t0 = Date.now();

function tableKey(name) {
  const n = bare(name);
  if (TABLES[n]) return n;
  for (const pre of ['chests/', 'barrels/', 'pots/', 'dispensers/', 'archaeology/', 'spawners/', 'gameplay/', 'equipment/']) {
    if (TABLES[pre + n]) return pre + n;
  }
  return null;
}
function itemOk(s) {
  if (!s || typeof s !== 'object') return false;
  const row = ITEM_BY_ID.get(s.id | 0);
  if (!row) return false;
  if (!Number.isFinite(s.count) || s.count <= 0) return false;
  const max = row.stackSize || 64;
  if (s.count > max) return false;
  if (!Number.isFinite(s.damage) || s.damage < 0) return false;
  if (s.nbt !== null && (typeof s.nbt !== 'object' || Array.isArray(s.nbt))) return false;
  return true;
}
// Every item id a real table can legally produce (recursive through nested
// tables, alternatives, and id-changing modifiers like exploration_map /
// enchanted book / potions). Mirrors the membership test in
// tests/test-structure-loot-server263.mjs.
function allowedIds(tableName) {
  const set = new Set();
  const seen = new Set();
  const collect = (o) => {
    if (Array.isArray(o)) { o.forEach(collect); return; }
    if (!o || typeof o !== 'object') return;
    if (o.type === 'minecraft:item' && typeof o.name === 'string') {
      const n = bare(o.name);
      if (n === 'potion' || n === 'splash_potion') set.add(373);
      else if (n === 'lingering_potion') set.add(441);
      else if (n === 'tipped_arrow') set.add(440);
      else if (DATA.items[n]) set.add(DATA.items[n].id | 0);
      const mods = JSON.stringify(o.modifier || '');
      if (n === 'book' && /enchant_(randomly|with_levels)/.test(mods)) set.add(DATA.items.enchanted_book ? DATA.items.enchanted_book.id : 403);
      if (/exploration_map/.test(mods)) set.add((DATA.items.filled_map ? DATA.items.filled_map.id : 358) | 0);
    }
    if ((o.type === 'minecraft:loot_table' || o.type === 'minecraft:nested') && typeof o.value === 'string') {
      const k = tableKey(o.value);
      if (k && !seen.has(k)) { seen.add(k); collect(TABLES[k]); }
    }
    for (const [k, v] of Object.entries(o)) {
      if (k === 'value' && typeof v === 'string') continue;
      collect(v);
    }
  };
  const k = tableKey(tableName);
  if (k) { seen.add(k); collect(TABLES[k]); }
  return set;
}

// ---- generator + chunk helpers --------------------------------------------
const adapters = new Map();
function adapterFor(seed, withS2 = true) {
  const key = seed + '|' + (withS2 ? 1 : 0);
  if (!adapters.has(key)) {
    adapters.set(key, createGenerator263Adapter({
      seed: String(seed), data, blocks263, biomes263, blocks18, biomes18,
      structure2Tables: withS2 ? structure2Tables : null,
    }));
  }
  return adapters.get(key);
}
const chunkCache = new Map();
function chunkOf(seed, cx, cz) {
  const k = seed + '|' + cx + ',' + cz;
  if (!chunkCache.has(k)) chunkCache.set(k, adapterFor(seed, true).genChunkNative(cx, cz));
  return chunkCache.get(k);
}
function stateAt(ch, x, y, z) {
  if (y < -64 || y > 319) return 0;
  const sec = (ch.sections263 || ch.sections)[(y + 64) >> 4];
  if (!sec) return 0;
  return sec[(((y + 64) & 15) << 8) | ((z & 15) << 4) | (x & 15)] | 0;
}
function nameAt(ch, x, y, z) {
  return bare(blockForState(stateAt(ch, x, y, z))?.name || '');
}
function chunkAtWorld(seed, x, z) {
  return chunkOf(seed, Math.floor(x / 16), Math.floor(z / 16));
}
const tplBlockCache = new Map();
function templateHasBlock(id, name) {
  if (!id) return false;
  const k = id + '|' + name;
  if (tplBlockCache.has(k)) return tplBlockCache.get(k);
  let has = false;
  try { has = (T.getTemplate(id).blocks || []).some((b) => b.name === name); } catch { has = false; }
  tplBlockCache.set(k, has);
  return has;
}
function keysOfPieces(pieces, pred = null) {
  const keys = new Set();
  for (const p of pieces || []) {
    if (pred && !pred(p)) continue;
    const b = p.boundingBox || p.BB;
    if (!b) continue;
    for (let cx = b[0] >> 4; cx <= b[3] >> 4; cx++) {
      for (let cz = b[2] >> 4; cz <= b[5] >> 4; cz++) keys.add(cx + ',' + cz);
    }
  }
  return keys;
}
function recursiveBad(v, bad) {
  if (typeof v === 'bigint') { bad.push('bigint'); return; }
  if (typeof v === 'function' || typeof v === 'symbol') { bad.push(typeof v); return; }
  if (v && typeof v === 'object') {
    if (ArrayBuffer.isView(v)) { bad.push('typed-array'); return; }
    for (const k of Object.keys(v)) recursiveBad(v[k], bad);
  }
}
function collectFromChunkList(seed, keys) {
  const out = { seed, chunkKeys: [...keys], chunks: 0, byChunk: [], chests: [], spawners: [], blockEntities: [], entities: [] };
  for (const k of keys) {
    const [cx, cz] = k.split(',').map(Number);
    const c = chunkOf(seed, cx, cz);
    out.chunks++;
    out.byChunk.push({ key: k, cx, cz, c });
    out.chests.push(...(c.structureChests || []));
    out.spawners.push(...(c.structureSpawners || []));
    out.blockEntities.push(...(c.structureBlockEntities || []));
    out.entities.push(...(c.structureEntities || []));
  }
  return out;
}
function collectStructure(seed, side, id, cx, cz, blockNames) {
  const ad = adapterFor(seed, true);
  const ch0 = chunkOf(seed, cx, cz);
  const tp = ad._raw().templatePass;
  const entry = tp.debugEntry(side, 'minecraft:' + id, cx, cz);
  const st = ch0.structures?.starts?.['minecraft:' + id];
  let pieces = [];
  if (entry && Array.isArray(entry.pieces)) pieces = entry.pieces;
  else if (st && Array.isArray(st.Children)) pieces = st.Children.map((p) => ({ templateId: p.id, boundingBox: p.BB }));
  const keys = new Set([cx + ',' + cz]);
  if (blockNames && blockNames.length && pieces.length) {
    const wants = new Set(blockNames);
    const tplHas = new Map();
    for (const p of pieces) {
      const tid = p.templateId ? bare(p.templateId) : '';
      if (!tid) continue;
      let hit = tplHas.get(tid);
      if (hit === undefined) {
        hit = [...wants].some((bn) => templateHasBlock(tid, bn));
        tplHas.set(tid, hit);
      }
      if (hit) for (const k of keysOfPieces([p])) keys.add(k);
    }
  }
  const out = collectFromChunkList(seed, keys);
  out.id = id;
  out.startExists = !!st;
  out.pieces = pieces.length;
  return out;
}

// ---- 1. collect real generated structure records ---------------------------
const trial = collectStructure(42, 's26', 'trial_chambers', 19, -15, ['chest', 'barrel', 'dispenser', 'trial_spawner', 'vault', 'hopper']);
const village = collectStructure(42, 's26', 'village_plains', 41, -19, ['chest', 'barrel']);
const outpost = collectStructure(42, 's26', 'pillager_outpost', 86, -46, ['chest']);
const camp = collectStructure(42, 's26', 'abandoned_camp_old_growth_birch_forest', -70, 25, ['chest', 'barrel']);
const ancient = collectStructure(42, 's2', 'ancient_city', 51, -47, ['chest', 'barrel']);
const trail = collectStructure(42, 's2', 'trail_ruins', 2, -34, ['suspicious_gravel', 'suspicious_sand', 'chest', 'barrel']);
const shipwreck = collectFromChunkList(42, ['1,130']);
shipwreck.id = 'shipwreck';
const oceanRuin = collectFromChunkList(42, ['3,10']);
oceanRuin.id = 'ocean_ruin_cold';

function allRecordChunks(rec) {
  const bad = [];
  for (const ch of rec.byChunk) {
    for (const field of ['structureChests', 'structureBlockEntities', 'structureSpawners', 'structureEntities']) {
      if (!Array.isArray(ch.c[field])) bad.push(field);
    }
  }
  return bad;
}

ok(trial.startExists && trial.pieces === 259, 'seed 42: trial_chambers has 259 real pieces at (19,-15)');
ok(trial.chunks >= 3, 'trial_chambers container records span many generated chunks (' + trial.chunks + ')');
ok(trial.chests.length >= 10, 'trial_chambers carries many real container records (' + trial.chests.length + ')');
ok(trial.spawners.length >= 10, 'trial_chambers carries trial_spawner/vault records (' + trial.spawners.length + ')');
ok(trial.blockEntities.length >= 20, 'trial_chambers carries many block entity records (' + trial.blockEntities.length + ')');
ok(trial.chests.every((r) => !!tableKey(r.lootTable)), 'every trial container loot table exists in mc263-structure-loot.json');
ok(new Set(trial.chests.map((r) => r.lootTable)).has('chests/trial_chambers/corridor') ||
  new Set(trial.chests.map((r) => r.lootTable)).has('chests/trial_chambers/reward'), 'trial chests use real chests/trial_chambers/* tables');
ok(new Set(trial.chests.map((r) => r.lootTable)).has('dispensers/trial_chambers/chamber'), 'trial dispensers use the real dispensers/trial_chambers/chamber table');
ok(new Set(trial.chests.map((r) => r.lootTable)).has('chests/trial_chambers/intersection_barrel'), 'trial barrels use the real intersection_barrel table');
ok(new Set(trial.chests.map((r) => bare(r.block))).has('dispenser'), 'trial container records include dispenser blocks');
ok(trial.chests.some((r) => r.block === 'barrel'), 'trial container records include barrel blocks');
ok(trial.chests.every((r) => Number.isInteger(r.seedLo) && Number.isInteger(r.seedHi)), 'trial container records carry integer seedLo/seedHi');
ok(trial.chests.some((r) => r.seedLo !== 0 || r.seedHi !== 0), 'trial container records carry non-zero 64-bit seeds');

// container block at the recorded position must match the real chunk cell
{
  let checked = 0, bad = 0;
  for (const r of trial.chests.slice(0, 12)) {
    const c = chunkAtWorld(42, r.x, r.z);
    checked++;
    if (nameAt(c, r.x, r.y, r.z) !== bare(r.block)) bad++;
  }
  ok(checked >= 8 && bad === 0, 'trial container records sit on their real container blocks in the chunk (' + checked + ' checked, ' + bad + ' bad)');
}
// every trial container record has a matching block entity record
{
  let missing = 0;
  const beKeys = new Set(trial.blockEntities.map((b) => b.x + ',' + b.y + ',' + b.z));
  for (const r of trial.chests) if (!beKeys.has(r.x + ',' + r.y + ',' + r.z)) missing++;
  ok(missing === 0, 'every trial container record has a matching structureBlockEntities record (' + missing + ' missing)');
}
// trial spawners derive their mob from normal_config
{
  let ts = 0, bad = 0, vaults = 0, vaultBad = 0;
  for (const s of trial.spawners) {
    if (s.block === 'trial_spawner') {
      ts++;
      const cfg = s.nbt && (s.nbt.normal_config || s.nbt.ominous_config);
      const token = typeof cfg === 'string' ? cfg.split('/').slice(-2)[0] : null;
      if (!token || s.entity !== 'minecraft:' + token) bad++;
    } else if (s.block === 'vault') {
      vaults++;
      const lt = s.nbt && s.nbt.config && s.nbt.config.loot_table;
      if (s.entity !== null || typeof lt !== 'string' || !tableKey(lt)) vaultBad++;
    } else bad++;
  }
  ok(ts >= 3 && bad === 0, 'trial_spawner records (' + ts + ') derive their mob from normal_config');
  ok(vaults >= 1 && vaultBad === 0, 'vault records (' + vaults + ') keep a real config.loot_table NBT');
  const ents = new Set(trial.spawners.filter((s) => s.block === 'trial_spawner').map((s) => s.entity));
  ok(ents.size >= 2 && [...ents].every((e) => /^minecraft:[a-z_]+$/.test(e)), 'trial spawners carry real 26.3 mob ids (' + [...ents].sort().join(',') + ')');
}
ok(trial.blockEntities.some((b) => b.block === 'decorated_pot'), 'trial block entities include decorated_pot');
ok(trial.blockEntities.some((b) => b.block === 'chest'), 'trial block entities include chest');

ok(village.startExists && village.chests.length >= 1, 'seed 42: village_plains carries a real template chest record');
ok(village.chests.every((r) => r.lootTable === 'chests/village/village_plains_house'), 'village chest uses chests/village/village_plains_house');
ok(village.chests.every((r) => { const c = chunkAtWorld(42, r.x, r.z); return r.block === 'chest' && nameAt(c, r.x, r.y, r.z) === 'chest'; }), 'village chest record sits on a real chest block');
ok(village.blockEntities.some((b) => b.block === 'blast_furnace'), 'village block entities include blast_furnace');
ok(village.entities.some((e) => e.nbt && e.nbt.id === 'minecraft:villager'), 'village template entities include a villager');

ok(outpost.startExists && outpost.chests.length >= 1, 'seed 42: pillager_outpost carries a real template chest record');
ok(outpost.chests.every((r) => r.lootTable === 'chests/pillager_outpost'), 'outpost chest uses chests/pillager_outpost');
ok(outpost.chests.every((r) => { const c = chunkAtWorld(42, r.x, r.z); return r.block === 'chest' && nameAt(c, r.x, r.y, r.z) === 'chest'; }), 'outpost chest record sits on a real chest block');
ok(outpost.blockEntities.some((b) => b.block === 'white_wall_banner'), 'outpost block entities include white_wall_banner');
ok(outpost.blockEntities.some((b) => b.block === 'chest'), 'outpost block entities include the chest');

ok(camp.startExists && camp.chests.length >= 2, 'seed 42: abandoned camp carries real container records (' + camp.chests.length + ')');
{
  const tables = new Set(camp.chests.map((r) => r.lootTable));
  ok(tables.has('chests/abandoned_camp_common_chest'), 'camp containers use chests/abandoned_camp_common_chest');
  ok(tables.has('barrels/abandoned_camp_barrel'), 'camp containers use barrels/abandoned_camp_barrel');
  ok(camp.chests.every((r) => !!tableKey(r.lootTable)), 'every camp container table is a compiled real table');
  let bad = 0;
  for (const r of camp.chests) {
    const c = chunkAtWorld(42, r.x, r.z);
    if (nameAt(c, r.x, r.y, r.z) !== bare(r.block)) bad++;
  }
  ok(bad === 0, 'camp container records sit on their real barrel/chest blocks');
  ok(camp.blockEntities.some((b) => b.block === 'campfire'), 'camp block entities include campfire');
  ok(camp.entities.some((e) => e.nbt && e.nbt.id === 'minecraft:cushion'), 'camp template entities include cushions');
  ok(camp.entities.every((e) => typeof e.x === 'number' && typeof e.y === 'number' && typeof e.z === 'number'), 'camp template entities carry float positions');
}

ok(ancient.startExists && ancient.chests.length >= 3, 'seed 42: ancient_city carries real chest records (' + ancient.chests.length + ')');
ok(ancient.chests.some((r) => r.lootTable === 'chests/ancient_city'), 'ancient city chests use chests/ancient_city');
ok(ancient.chests.every((r) => !!tableKey(r.lootTable)), 'every ancient city chest table exists in the compiled loot data');
{
  let bad = 0;
  for (const r of ancient.chests) {
    const c = chunkAtWorld(42, r.x, r.z);
    if (nameAt(c, r.x, r.y, r.z) !== bare(r.block)) bad++;
  }
  ok(bad === 0, 'ancient city chest records sit on real chest blocks');
  ok(ancient.blockEntities.some((b) => b.block === 'chest'), 'ancient city block entities include chests');
  ok(ancient.blockEntities.some((b) => b.block === 'skeleton_skull') || ancient.blockEntities.some((b) => b.block === 'lectern'), 'ancient city block entities include skulls/lecterns');
  ok(ancient.entities.some((e) => e.nbt && e.nbt.id === 'minecraft:villager'), 'ancient city template entities are recorded');
}

ok(trail.startExists && trail.blockEntities.filter((b) => b.block === 'suspicious_gravel' || b.block === 'suspicious_sand').length >= 4,
  'seed 42: trail_ruins carries real suspicious block entities');
{
  const arch = trail.blockEntities.filter((b) => b.block === 'suspicious_gravel' || b.block === 'suspicious_sand');
  ok(arch.every((b) => /^minecraft:archaeology\/trail_ruins_/.test(String(b.nbt?.LootTable || ''))), 'trail ruins block entities keep real archaeology/trail_ruins_* LootTable NBT');
  ok(arch.every((b) => !!tableKey(b.nbt?.LootTable)), 'every trail ruins archaeology table exists in the compiled loot data');
  ok(arch.every((b) => b.nbt && b.nbt.LootTableSeed !== undefined), 'trail ruins archaeology block entities carry a LootTableSeed');
}

ok(shipwreck.chests.length >= 1, 'seed 42: shipwreck chunk (1,130) carries a real template chest record');
ok(shipwreck.chests.every((r) => !!tableKey(r.lootTable)), 'shipwreck chest uses a real shipwreck loot table');
ok(shipwreck.chests.every((r) => /^chests\/shipwreck_/.test(r.lootTable)), 'shipwreck chest tables are chests/shipwreck_*');
ok(shipwreck.chests.every((r) => { const c = chunkAtWorld(42, r.x, r.z); return r.block === 'chest' && nameAt(c, r.x, r.y, r.z) === 'chest'; }), 'shipwreck chest record sits on a real chest block');
ok(shipwreck.blockEntities.some((b) => b.block === 'chest'), 'shipwreck chunk carries a chest block entity record');

ok(oceanRuin.chests.length >= 1, 'seed 42: ocean_ruin_cold chunk (3,10) carries a real template chest record');
ok(oceanRuin.chests.every((r) => /^chests\/underwater_ruin_/.test(r.lootTable) && !!tableKey(r.lootTable)), 'ocean ruin chest uses a real chests/underwater_ruin_* table');
ok(oceanRuin.chests.every((r) => { const c = chunkAtWorld(42, r.x, r.z); return r.block === 'chest' && nameAt(c, r.x, r.y, r.z) === 'chest'; }), 'ocean ruin chest record sits on a real chest block');
ok(oceanRuin.entities.filter((e) => e.nbt && e.nbt.id === 'minecraft:drowned').length >= 1, 'ocean ruin marker records drowned template entities');
ok(oceanRuin.blockEntities.some((b) => b.block === 'chest'), 'ocean ruin chunk carries a chest block entity record');

// plain JSON-safe records on generated chunks
{
  const bad = [];
  for (const rec of [trial, village, outpost, camp, ancient, trail, shipwreck, oceanRuin]) {
    for (const k of allRecordChunks(rec)) bad.push(k);
    recursiveBad(rec.chests, bad);
    recursiveBad(rec.blockEntities, bad);
    recursiveBad(rec.spawners, bad);
    recursiveBad(rec.entities, bad);
    for (const ch of rec.byChunk) if (!ch.c.templateInfo || typeof ch.c.templateInfo !== 'object') bad.push('templateInfo');
  }
  ok(bad.length === 0, 'all generated chunk template records are plain JSON/structured-clone-safe with templateInfo' + (bad.length ? ' bad=' + [...new Set(bad)].slice(0, 5).join(',') : ''));
}

// ---- 2. more seeds: real records appear on seed 62 too ---------------------
{
  const c62t = chunkOf(62, -29, -30);
  const st62 = c62t.structures?.starts || {};
  ok(st62['minecraft:trial_chambers'] && st62['minecraft:trial_chambers'].Children.length === 233, 'seed 62: trial_chambers start exists at (-29,-30) with 233 pieces');
  ok(Array.isArray(c62t.structureChests) && c62t.structureChests.length >= 1, 'seed 62: trial_chambers chunk carries chest records');
  ok(c62t.structureChests.every((r) => !!tableKey(r.lootTable)), 'seed 62: every trial container table is a real compiled table');
  ok(Array.isArray(c62t.structureSpawners) && c62t.structureSpawners.length >= 1, 'seed 62: trial_chambers chunk carries trial_spawner/vault records');
  const c62c = chunkOf(62, -164, -161);
  const cid = Object.keys(c62c.structures?.starts || {}).find((k) => k.startsWith('minecraft:abandoned_camp_'));
  ok(cid === 'minecraft:abandoned_camp_dappled_forest', 'seed 62: abandoned camp picks dappled_forest at (-164,-161)');
  ok(Array.isArray(c62c.structureChests) && c62c.structureChests.length >= 1, 'seed 62: camp chunk carries container records');
  ok(c62c.structureChests.every((r) => !!tableKey(r.lootTable) && /^(chests|barrels)\/abandoned_camp_/.test(r.lootTable)), 'seed 62: camp chunk uses real abandoned_camp tables');
  ok(c62c.structureBlockEntities.every((b) => b.nbt && typeof b.nbt === 'object'), 'seed 62: camp block entity records carry NBT objects');
  const seedSet42 = new Set(trial.chests.map((r) => r.seedLo + ':' + r.seedHi));
  const seedSet62 = new Set(c62t.structureChests.map((r) => r.seedLo + ':' + r.seedHi));
  ok([...seedSet62].some((s) => !seedSet42.has(s)), 'container loot seeds differ between worlds (seed 42 vs seed 62)');
}

// ---- 3. real loot rolls for every collected container record ---------------
const ALL_CONTAINERS = [
  ...trial.chests, ...village.chests, ...outpost.chests, ...camp.chests,
  ...ancient.chests, ...shipwreck.chests, ...oceanRuin.chests,
  ...chunkOf(62, -29, -30).structureChests, ...chunkOf(62, -164, -161).structureChests,
];
ok(ALL_CONTAINERS.length >= 20, 'collected real container records across generated structures (' + ALL_CONTAINERS.length + ')');
{
  let badTable = 0, badSeed = 0;
  for (const r of ALL_CONTAINERS) {
    if (!tableKey(r.lootTable)) badTable++;
    if (!Number.isInteger(r.seedLo) || !Number.isInteger(r.seedHi)) badSeed++;
  }
  ok(badTable === 0, 'every collected container lootTable exists in mc263-structure-loot.json');
  ok(badSeed === 0, 'every collected container record has integer seedLo/seedHi');
}
function slotsForBlock(block) {
  const b = bare(block);
  if (b === 'dispenser' || b === 'dropper' || b === 'hopper') return 9;
  return 27;
}
function rollForRecord(table, rec, slots, serverSeed = '42') {
  const opts = { slots, worldSeed: serverSeed, x: rec.x, y: rec.y, z: rec.z, origin: { x: rec.x, y: rec.y, z: rec.z } };
  if (Number.isFinite(rec.seedLo) || Number.isFinite(rec.seedHi)) { opts.seedLo = rec.seedLo | 0; opts.seedHi = rec.seedHi | 0; }
  else if (rec.nbt && rec.nbt.LootTableSeed !== undefined) opts.seed = rec.nbt.LootTableSeed;
  return L.rollStructureLoot(table, opts);
}
{
  let badSlots = 0, badItems = 0, nonEmpty = 0, badDet = 0;
  for (const r of ALL_CONTAINERS) {
    const slots = slotsForBlock(r.block);
    const a = rollForRecord(r.lootTable, r, slots);
    const b = rollForRecord(r.lootTable, r, slots);
    if (a.length !== slots) badSlots++;
    if (!eq(a, b)) badDet++;
    for (const st of a) {
      if (!st) continue;
      nonEmpty++;
      if (!itemOk(st)) badItems++;
    }
  }
  ok(badSlots === 0, 'every container record rolls the right slot count (9 dispenser/hopper, 27 chest/barrel)');
  ok(badDet === 0, 'every container record roll is deterministic for its seed');
  ok(nonEmpty >= ALL_CONTAINERS.length, 'every container record rolls at least one stack (' + nonEmpty + ' stacks over ' + ALL_CONTAINERS.length + ' records)');
  ok(badItems === 0, 'every rolled stack from a real container record has a valid repo item id/ count/ damage/ nbt');
}
// membership: rolled items belong to the real table's own entries
{
  const byTable = new Map();
  for (const r of ALL_CONTAINERS) {
    if (!byTable.has(r.lootTable)) byTable.set(r.lootTable, r);
  }
  ok(byTable.size >= 8, 'containers cover a real spread of 26.3 loot tables (' + byTable.size + ' tables)');
  const allowedCache = new Map();
  let bad = 0, badWhy = '', tablesChecked = 0;
  for (const [table, rec] of byTable) {
    let allowed = allowedCache.get(table);
    if (!allowed) { allowed = allowedIds(table); allowedCache.set(table, allowed); }
    if (!allowed.size) { bad++; badWhy = table + ':empty'; continue; }
    const slots = slotsForBlock(rec.block);
    for (let i = 0; i < 24; i++) {
      const opts = { slots };
      const seed = BigInt(1000003 + i * 7919 + tablesChecked * 37);
      const lo = Number(seed & 0xffffffffn) | 0, hi = Number(seed >> 32n) | 0;
      opts.seedLo = lo; opts.seedHi = hi;
      for (const st of L.rollStructureLoot(table, opts)) {
        if (st && !allowed.has(st.id | 0)) { bad++; badWhy = table + ':' + st.id; break; }
      }
      if (bad) break;
    }
    tablesChecked++;
  }
  ok(bad === 0, 'sampled rolls for all ' + tablesChecked + ' collected tables only produce items from that table\'s real entries' + (bad ? ' (' + badWhy + ')' : ''));
}
// different seeds give different rolls
{
  let diff = 0, same = 0;
  for (const r of ALL_CONTAINERS.slice(0, 12)) {
    const slots = slotsForBlock(r.block);
    const a = L.rollStructureLoot(r.lootTable, { seedLo: r.seedLo | 0, seedHi: r.seedHi | 0, slots });
    const b = L.rollStructureLoot(r.lootTable, { seedLo: (r.seedLo + 1) | 0, seedHi: r.seedHi | 0, slots });
    if (eq(a, b)) same++; else diff++;
  }
  ok(diff >= 8 && same === 0, 'changing a container seed changes the rolled loot for all sampled records (' + diff + ' differ)');
}
ok(eq(L.rollStructureLoot('chests/simple_dungeon', { seed: 0x123456789abcdefn }), L.rollStructureLoot('chests/simple_dungeon', { seedLo: Number(0x89abcdefn) | 0, seedHi: Number(0x1234567n) | 0 })), '64-bit seed split equals the BigInt seed');
ok(L.rollStructureLoot('chests/not_a_real_table', { seed: 3n }).every((s) => s === null), 'unknown loot table rolls empty slots (no throw)');

// ---- 4. server consumption harness -----------------------------------------
function mkServer(seed = '42') {
  const s = Object.create(LocalServer.prototype);
  s.seed = seed;
  s.chestLoot = new Map(); s.disp = new Map(); s.hoppers = new Map(); s.shulkers = new Map();
  s.structureBlockEntities = new Map(); s.structureEntitiesAll = new Map(); s.structureEntitiesSpawned = new Set();
  s.dirty = 0;
  s.markDirty = () => { s.dirty++; };
  s.spawned = [];
  s.mobs = {
    list: new Map(), spawners: new Map(),
    spawn(type, x, y, z) { const m = { id: s.spawned.length + 1, type, x, y, z }; s.spawned.push({ type, x, y, z }); this.list.set(m.id, m); return m; },
    spawnVillager(x, y, z) { return this.spawn(120, x, y, z); },
    spawnElder(x, y, z) { return this.spawn(132, x, y, z); },
  };
  return s;
}
function consumeCollection(server, rec, dim = 0) {
  for (const ch of rec.byChunk) server.consumeStructureChunk263(ch.cx, ch.cz, dim, ch.c);
}
function beKey(o) { return o.x + ',' + o.y + ',' + o.z; }
function beByKey(rec) {
  const m = new Map();
  for (const b of rec.blockEntities) m.set(beKey(b), b);
  return m;
}

// ---- 5. trial_chambers chunk records through the server --------------------
{
  const s = mkServer();
  consumeCollection(s, trial);
  const chestBe = beByKey(trial);
  let chestOk = 0, chestBad = 0, dispOk = 0, dispBad = 0;
  for (const r of trial.chests) {
    const key = beKey(r);
    const block = bare(r.block);
    if (block === 'dispenser' || block === 'dropper') {
      const d = s.disp.get(key);
      if (d && eq(d.slots, rollForRecord(r.lootTable, r, 9)) && !s.chestLoot.has(key)) dispOk++; else dispBad++;
    } else if (block === 'hopper') {
      // live trial data currently has no hopper container records; synthetic check below
    } else if (/chest|barrel/.test(block)) {
      const got = s.chestLoot.get(key);
      if (got && eq(got, rollForRecord(r.lootTable, r, 27))) chestOk++; else chestBad++;
    }
  }
  ok(chestOk >= 5 && chestBad === 0, 'server rolls trial chests/barrels from their real table and seed (' + chestOk + ' ok, ' + chestBad + ' bad)');
  ok(dispOk >= 2 && dispBad === 0, 'server rolls trial dispensers into the 9-slot disp map from dispensers/trial_chambers/chamber (' + dispOk + ' ok, ' + dispBad + ' bad)');
  ok(s.disp.size >= 2 && s.chestLoot.size >= 5, 'trial server chestLoot and dispenser maps are populated (' + s.chestLoot.size + ' chests, ' + s.disp.size + ' dispensers)');
  let storedBad = 0, nbtBad = 0, lootTableBad = 0, containersWithBe = 0;
  for (const r of trial.blockEntities) {
    const k = beKey(r);
    const stored = s.structureBlockEntities.get(k);
    if (!stored || bare(stored.block) !== bare(r.block)) { storedBad++; continue; }
    if (chestBe.has(k)) {
      const c = trial.chests.find((x) => beKey(x) === k);
      if (c) {
        containersWithBe++;
        if (bare(stored.lootTable || '') !== bare(c.lootTable)) lootTableBad++;
      } else if (!stored.nbt || !eq(stored.nbt, r.nbt)) nbtBad++;
    } else if (!stored.nbt || !eq(stored.nbt, r.nbt)) nbtBad++;
  }
  ok(storedBad === 0, 'server stores every trial block entity record keyed by position and block (' + storedBad + ' bad)');
  ok(nbtBad === 0, 'server preserves NBT for every non-container trial block entity (trial_spawner, vault, decorated_pot, ...)');
  ok(lootTableBad === 0 && containersWithBe >= 10, 'server keeps the real loot table name on stored trial container block entities');
  ok(s.structureBlockEntities.size >= trial.blockEntities.length, 'server structureBlockEntities map holds all trial block entities (' + s.structureBlockEntities.size + ')');
  // trial spawners/vaults are not mob-spawner blocks
  const preSpawners = s.mobs.spawners.size;
  let tsStored = 0, vaultStored = 0;
  for (const sp of trial.spawners) {
    const stored = s.structureBlockEntities.get(beKey(sp));
    if (!stored) continue;
    if (sp.block === 'trial_spawner' && stored.nbt && stored.nbt.normal_config) tsStored++;
    if (sp.block === 'vault' && stored.nbt && stored.nbt.config && stored.nbt.config.loot_table) vaultStored++;
  }
  ok(tsStored >= 3, 'trial_spawner NBT is stored in structureBlockEntities (' + tsStored + ')');
  ok(vaultStored >= 1, 'vault NBT (config.loot_table) is stored in structureBlockEntities (' + vaultStored + ')');
  ok(s.mobs.spawners.size === preSpawners && preSpawners === 0, 'trial_spawner/vault records are not registered as mob spawner blocks');
  ok(s.structureBlockEntities.has(beKey(trial.spawners.find((x) => x.block === 'trial_spawner'))), 'a real trial_spawner record is retrievable from the server map');
  {
    let notStored = 0;
    for (const r of trial.chests) {
      const k = beKey(r);
      const b = bare(r.block);
      const stored = (b === 'dispenser' || b === 'dropper') ? s.disp.has(k) : s.chestLoot.has(k);
      if (!stored) notStored++;
    }
    ok(notStored === 0, 'every trial container record lands in its server loot map (chestLoot or disp)');
  }
  let badItem = 0;
  for (const slots of s.chestLoot.values()) for (const st of slots) if (st && !itemOk(st)) badItem++;
  for (const d of s.disp.values()) for (const st of d.slots) if (st && !itemOk(st)) badItem++;
  ok(badItem === 0, 'all server-rolled trial container stacks have valid item ids and stack shapes');
}

// ---- 6. village / outpost / camp / ancient / trail through the server ------
{
  const s = mkServer();
  consumeCollection(s, village);
  ok(village.chests.every((r) => eq(s.chestLoot.get(beKey(r)), rollForRecord(r.lootTable, r, 27))), 'village chestLoot entry equals the real village_plains_house roll');
  ok(s.structureBlockEntities.has(beKey(village.blockEntities.find((b) => b.block === 'blast_furnace'))), 'village blast_furnace block entity is stored with NBT');
  const ve = village.entities.find((e) => e.nbt && e.nbt.id === 'minecraft:villager');
  ok(!!ve && s.structureEntitiesAll.get(beKey(ve))?.type === 120, 'village villager template entity is mapped to mob type 120');
  ok(!!ve && s.spawned.some((m) => m.type === 120 && m.x === ve.x && m.y === ve.y && m.z === ve.z), 'village villager template entity is spawned at its real position');
  ok(!!ve && s.structureEntitiesSpawned.has(beKey(ve)), 'village villager template entity is marked spawned');
  ok(s.dirty > 0, 'spawning a template entity marks the server world dirty');
  const before = s.spawned.length;
  consumeCollection(s, village);
  ok(s.spawned.length === before, 're-consuming village chunks does not duplicate the villager');
}
{
  const s = mkServer();
  consumeCollection(s, outpost);
  ok(outpost.chests.every((r) => eq(s.chestLoot.get(beKey(r)), rollForRecord(r.lootTable, r, 27))), 'outpost chestLoot entry equals the real pillager_outpost roll');
  const banner = outpost.blockEntities.find((b) => b.block === 'white_wall_banner');
  ok(!!banner && !!s.structureBlockEntities.get(beKey(banner))?.nbt, 'outpost banner block entity NBT is stored');
  ok(eq(s.structureBlockEntities.get(beKey(banner))?.nbt, banner.nbt), 'outpost banner NBT is preserved exactly');
  ok(s.mobs.spawners.size === 0 && s.spawned.length === 0, 'outpost chunk records add no extra mob spawners/entities');
}
{
  const s = mkServer();
  consumeCollection(s, camp);
  let chestOk = 0, bad = 0;
  for (const r of camp.chests) {
    const got = s.chestLoot.get(beKey(r));
    if (got && eq(got, rollForRecord(r.lootTable, r, 27))) chestOk++; else bad++;
  }
  ok(chestOk >= 2 && bad === 0, 'camp chests/barrels are rolled from the real abandoned_camp tables (' + chestOk + ' ok)');
  const barrel = camp.chests.find((r) => r.block === 'barrel');
  ok(!!barrel && s.chestLoot.has(beKey(barrel)) && eq(s.chestLoot.get(beKey(barrel)), rollForRecord(barrel.lootTable, barrel, 27)), 'camp barrel uses the chestLoot map with barrels/abandoned_camp_barrel');
  const copper = camp.chests.find((r) => /copper_chest/.test(bare(r.block)));
  ok(!!copper && s.chestLoot.has(beKey(copper)), 'camp copper chest record populates chestLoot');
  ok(s.structureBlockEntities.has(beKey(camp.blockEntities.find((b) => b.block === 'campfire'))), 'camp campfire block entity is stored');
  let cushionSeen = 0, cushionBad = 0;
  for (const e of camp.entities) {
    const all = s.structureEntitiesAll.get(beKey(e));
    if (e.nbt && e.nbt.id === 'minecraft:cushion') {
      cushionSeen++;
      if (!all || all.type !== -1 || all.entity !== 'cushion') cushionBad++;
    }
  }
  ok(cushionSeen >= 2 && cushionBad === 0, 'camp cushion template entities are recorded in structureEntitiesAll as non-mob (type -1)');
  ok(!s.spawned.some((m) => m.type === -1), 'non-mob template entities are never spawned into the mob list');
  ok(s.spawned.length === 0, 'camp chunks spawn no mobs from cushions/campfire');
}
{
  const s = mkServer();
  consumeCollection(s, ancient);
  let okChests = 0, badChests = 0;
  for (const r of ancient.chests) {
    const got = s.chestLoot.get(beKey(r));
    if (got && eq(got, rollForRecord(r.lootTable, r, 27))) okChests++; else badChests++;
  }
  ok(okChests >= 3 && badChests === 0, 'ancient city chestLoot entries equal their real table rolls (' + okChests + ' ok)');
  const skull = ancient.blockEntities.find((b) => b.block === 'skeleton_skull');
  if (skull) ok(eq(s.structureBlockEntities.get(beKey(skull))?.nbt, skull.nbt), 'ancient city skull NBT is preserved');
  else ok(true, 'ancient city skull NBT is preserved (no skull in this chunk sample)');
  ok(s.spawned.some((m) => m.type === 120), 'ancient city villager template entity is spawned');
}
{
  const s = mkServer();
  consumeCollection(s, trail);
  const arch = trail.blockEntities.filter((b) => b.block === 'suspicious_gravel' || b.block === 'suspicious_sand');
  let storedOk = 0, nbtOk = 0;
  for (const b of arch) {
    const st = s.structureBlockEntities.get(beKey(b));
    if (st && bare(st.block) === bare(b.block)) storedOk++;
    if (st && st.nbt && eq(st.nbt, b.nbt) && /^minecraft:archaeology\/trail_ruins_/.test(String(st.nbt.LootTable || '')) && tableKey(st.nbt.LootTable)) nbtOk++;
  }
  ok(arch.length >= 4 && storedOk === arch.length, 'server stores every trail ruins suspicious block entity (' + storedOk + '/' + arch.length + ')');
  ok(nbtOk === arch.length, 'server preserves real archaeology LootTable and LootTableSeed NBT on suspicious blocks');
  ok(s.chestLoot.size === 0, 'trail ruins archaeology block entities do not create fake chestLoot entries');
  ok(s.dirty === 0, 'trail ruins chunk consumption with no mobs does not dirty the world');
}

// ---- 7. shipwreck and ocean ruin through the server ------------------------
{
  const s = mkServer();
  consumeCollection(s, shipwreck);
  let okC = 0, badC = 0;
  for (const r of shipwreck.chests) {
    const got = s.chestLoot.get(beKey(r));
    if (got && eq(got, rollForRecord(r.lootTable, r, 27))) okC++; else badC++;
  }
  ok(okC >= 1 && badC === 0, 'shipwreck chest record rolls its real chests/shipwreck_* table through the server');
  ok(shipwreck.chests.every((r) => s.structureBlockEntities.has(beKey(r))), 'shipwreck chest record is stored in structureBlockEntities');
  ok(s.mobs.spawners.size === 0 && s.spawned.length === 0, 'shipwreck records spawn no mobs/spawners');
}
{
  const s = mkServer();
  consumeCollection(s, oceanRuin);
  ok(oceanRuin.chests.every((r) => eq(s.chestLoot.get(beKey(r)), rollForRecord(r.lootTable, r, 27))), 'ocean ruin chest record rolls its real chests/underwater_ruin_* table through the server');
  const drowned = oceanRuin.entities.filter((e) => e.nbt && e.nbt.id === 'minecraft:drowned');
  let mapped = 0, dupBad = 0;
  for (const e of drowned) {
    const all = s.structureEntitiesAll.get(beKey(e));
    if (all && all.type === 103) mapped++;
    if (all && all.type !== 103) dupBad++;
  }
  ok(drowned.length >= 1 && mapped === drowned.length, 'ocean ruin drowned template entities map to mob type 103 (' + mapped + '/' + drowned.length + ')');
  ok(s.spawned.filter((m) => m.type === 103).length === drowned.length, 'ocean ruin drowned template entities are spawned once each');
  ok(drowned.every((e) => s.structureEntitiesSpawned.has(beKey(e))), 'ocean ruin drowned template entities are marked spawned');
  const before = s.spawned.length;
  consumeCollection(s, oceanRuin);
  ok(s.spawned.length === before, 're-consuming ocean ruin chunks does not duplicate drowned');
  ok(dupBad === 0, 'ocean ruin consumed entity records are consistent');
}

// ---- 8. synthetic spawners, hopper, shulker and legacy container NBT ------
{
  const s = mkServer();
  const g = {
    structureSpawners: [
      { x: 100, y: 70, z: 50, block: 'spawner', entity: 'skeleton', nbt: { id: 'minecraft:mob_spawner' } },
      { x: 101, y: 70, z: 50, block: 'spawner', entity: 'breeze', nbt: { id: 'minecraft:mob_spawner' } },
      { x: 102, y: 70, z: 50, block: 'spawner', entity: 'cave_spider', nbt: { id: 'minecraft:mob_spawner' } },
      { x: 103, y: 70, z: 50, block: 'spawner', entity: 'zombie', nbt: { id: 'minecraft:mob_spawner' } },
      { x: 104, y: 70, z: 50, block: 'trial_spawner', entity: 'breeze', nbt: { id: 'minecraft:trial_spawner' } },
      { x: 105, y: 70, z: 50, block: 'vault', entity: '', nbt: { id: 'minecraft:vault' } },
    ],
    structureChests: [
      { x: 1, y: 64, z: 2, block: 'hopper', lootTable: 'chests/trial_chambers/supply', seedLo: 3, seedHi: 0 },
      { x: 2, y: 64, z: 2, block: 'shulker_box', lootTable: 'chests/shipwreck_treasure', seedLo: 13, seedHi: 0 },
    ],
    structureBlockEntities: [
      { x: 3, y: 64, z: 2, block: 'chest', nbt: { id: 'minecraft:chest', LootTable: 'minecraft:chests/igloo_chest', LootTableSeed: 77 } },
    ],
  };
  s.consumeStructureChunk263(2, -3, 1, g);
  const types = { skeleton: 51, breeze: 126, cave_spider: 59, zombie: 54 };
  for (const [ename, type] of Object.entries(types)) {
    const i = Object.keys(types).indexOf(ename);
    const rec = s.mobs.spawners.get('1:' + (100 + i) + ',70,50');
    ok(!!rec && rec.type === type, 'simulated spawner ' + ename + ' registers mob type ' + type + ' in the dim-prefixed spawner map', rec ? String(rec.type) : 'missing');
  }
  ok(s.mobs.spawners.get('1:100,70,50').cd === 100 && s.mobs.spawners.get('1:100,70,50').x === 100, 'registered spawner carries cd 100 and its x position');
  ok(!s.mobs.spawners.has('1:104,70,50') && !s.mobs.spawners.has('1:105,70,50'), 'trial_spawner and vault records are not registered as mob spawners');
  ok(s.structureBlockEntities.get('104,70,50')?.kind === 'spawner' && s.structureBlockEntities.get('105,70,50')?.kind === 'spawner', 'trial_spawner/vault spawner records are kept in structureBlockEntities');
  ok(s.hoppers.has('1,64,2') && s.hoppers.get('1,64,2').slots.length === 5, 'hopper record populates the 5-slot hopper map');
  ok(eq(s.hoppers.get('1,64,2').slots, L.rollStructureLoot('chests/trial_chambers/supply', { seedLo: 3, seedHi: 0, slots: 9 }).slice(0, 5)), 'hopper loot equals the first 5 slots of its real table roll');
  ok(!s.chestLoot.has('1,64,2'), 'hopper record does not go into chestLoot');
  ok(s.shulkers.has('2,64,2') && s.shulkers.get('2,64,2').slots.length === 27, 'shulker box record populates the 27-slot shulker map');
  ok(eq(s.shulkers.get('2,64,2').slots, L.rollStructureLoot('chests/shipwreck_treasure', { seedLo: 13, seedHi: 0, slots: 27 })), 'shulker loot equals the real shipwreck_treasure roll');
  ok(s.chestLoot.has('3,64,2') && eq(s.chestLoot.get('3,64,2'), L.rollStructureLoot('chests/igloo_chest', { seed: 77, slots: 27 })), 'legacy chest NBT with LootTable+LootTableSeed rolls the real table');
  ok(s.structureBlockEntities.get('3,64,2')?.block === 'chest' && s.structureBlockEntities.get('3,64,2')?.lootTable === 'minecraft:chests/igloo_chest', 'legacy chest block entity keeps its block and loot table name');
  // first-open wins
  const keep = [{ id: 9999, count: 1, damage: 0, nbt: null }];
  s.chestLoot.set('3,64,2', keep);
  s.mobs.spawners.set('1:100,70,50', { type: 60, cd: 5 });
  s.consumeStructureChunk263(2, -3, 1, g);
  ok(s.chestLoot.get('3,64,2') === keep, 'existing chest contents are never overwritten on re-consume');
  ok(s.mobs.spawners.get('1:100,70,50').cd === 5, 'existing spawner registration is never overwritten on re-consume');
}

// ---- 9. no hand-coded fallback pool: genChestLoot uses the real table ------
{
  const s = mkServer('42');
  const a = s.genChestLoot(5, 7);
  const b = s.genChestLoot(5, 7);
  const c = s.genChestLoot(6, 7);
  ok(eq(a, L.rollStructureLoot('chests/simple_dungeon', { worldSeed: '42', x: 5, y: 0, z: 7, slots: 27 })), 'genChestLoot equals the real chests/simple_dungeon roll for world seed 42');
  ok(a.length === 27 && eq(a, b) && !eq(a, c), 'genChestLoot is deterministic per position and differs across positions');
  const allowed = allowedIds('chests/simple_dungeon');
  let bad = 0, total = 0;
  const union = new Set();
  for (let x = 0; x < 40; x++) {
    for (const st of s.genChestLoot(x * 13 + 1, x * 7 - 3)) {
      if (!st) continue;
      total++;
      union.add(st.id | 0);
      if (!allowed.has(st.id | 0) || !itemOk(st)) bad++;
    }
  }
  ok(total > 80, 'genChestLoot rolls many stacks across positions (' + total + ')');
  ok(bad === 0, 'genChestLoot only produces real simple_dungeon items with valid stack shapes');
  ok([...union].some((id) => !OLD_GEN_POOL.has(id)), 'genChestLoot produces items outside the old hand-coded pool');
}

// ---- 10. determinism: fresh generator gives the same real chunk records ----
{
  const fresh = adapterFor(42, true);
  // force a fresh adapter object (new chunk cache)
  const fresh2 = createGenerator263Adapter({
    seed: '42', data, blocks263, biomes263, blocks18, biomes18, structure2Tables,
  });
  const cA = chunkOf(42, -70, 25);
  const cB = fresh2.genChunkNative(-70, 25);
  ok(eq(cA.structureChests, cB.structureChests), 'abandoned camp chunk container records are identical across generator instances');
  ok(eq(cA.structureBlockEntities, cB.structureBlockEntities), 'abandoned camp chunk block entity records are identical across generator instances');
  ok(eq(cA.structureEntities, cB.structureEntities), 'abandoned camp chunk template entity records are identical across generator instances');
  const tA = chunkOf(42, 3, 10);
  const tB = fresh2.genChunkNative(3, 10);
  ok(eq(tA.structureChests, tB.structureChests) && eq(tA.structureEntities, tB.structureEntities), 'ocean ruin chunk chest/entity records are identical across generator instances');
  ok(!!cA.templateInfo && cA.templateInfo.rustBlocks >= 0 && Array.isArray(cA.templateInfo.fallbackTemplates), 'generated chunks expose the template painter fallback flag and templateInfo');
  void fresh;
}

if (failed) {
  console.error('\nloot integration 263: ' + failed + ' failure(s), ' + passed + ' passed in ' + ((Date.now() - t0) / 1000).toFixed(1) + 's');
  console.error('FAILURES:\n' + fails.map((f) => '  - ' + f).join('\n'));
  process.exit(1);
}
console.log('loot integration 263: ' + passed + ' checks, all passed in ' + ((Date.now() - t0) / 1000).toFixed(1) + 's');
