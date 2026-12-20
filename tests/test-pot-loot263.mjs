// Item 10 gap checks: decorated pots from real 26.3 templates carry real
// pots/* loot tables and roll into the server's single-slot container map;
// stronghold set preferred_biomes is kept; structure block-entity state is
// cleared when a cell is cleared/broken.
//
// Run: node tests/test-pot-loot263.mjs
import fs from 'node:fs';

const root = process.cwd() + '/';
globalThis.__MCRS_WASM_BYTES__ = new Uint8Array(fs.readFileSync(root + 'app/mcrs/pkg/mcjs_core.wasm'));
const { loadMcrs } = await import(root + 'app/mcrs/loader.js');
await loadMcrs();
const { createGenerator263Adapter } = await import(root + 'app/js/local/gen263.js');
const { LocalServer } = await import(root + 'app/js/local/server.js');
const L = await import(root + 'app/js/local/vanilla26/loot-structure263.js');
const T = await import(root + 'app/js/local/vanilla26/template263.js');
const S = await import(root + 'app/js/local/vanilla26/structures263.js');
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
const POT_TABLE = 'pots/trial_chambers/corridor';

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

function itemOk(s) {
  if (!s || typeof s !== 'object') return false;
  const row = ITEM_BY_ID.get(s.id | 0);
  if (!row) return false;
  if (!Number.isFinite(s.count) || s.count <= 0) return false;
  if (s.count > (row.stackSize || 64)) return false;
  if (!Number.isFinite(s.damage) || s.damage < 0) return false;
  if (s.nbt !== null && (typeof s.nbt !== 'object' || Array.isArray(s.nbt))) return false;
  return true;
}

// ---- generator + chunk helpers --------------------------------------------
const adapters = new Map();
function adapterFor(seed) {
  const key = String(seed);
  if (!adapters.has(key)) {
    adapters.set(key, createGenerator263Adapter({
      seed: key, data, blocks263, biomes263, blocks18, biomes18, structure2Tables,
    }));
  }
  return adapters.get(key);
}
const chunkCache = new Map();
function chunkOf(seed, cx, cz) {
  const k = seed + '|' + cx + ',' + cz;
  if (!chunkCache.has(k)) chunkCache.set(k, adapterFor(seed).genChunkNative(cx, cz));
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

// ---- 1. real trial_chambers chunks carry decorated_pot container records ---
const TRIAL_CX = 19, TRIAL_CZ = -15;
const ch0 = chunkOf(42, TRIAL_CX, TRIAL_CZ);
const tp = adapterFor(42)._raw().templatePass;
const entry = tp.debugEntry('s26', 'minecraft:trial_chambers', TRIAL_CX, TRIAL_CZ);
const pieces = entry && Array.isArray(entry.pieces) ? entry.pieces : [];
const keys = new Set([TRIAL_CX + ',' + TRIAL_CZ]);
for (const p of pieces) {
  const b = p.boundingBox || p.BB;
  if (!b) continue;
  for (let cx = b[0] >> 4; cx <= b[3] >> 4; cx++) {
    for (let cz = b[2] >> 4; cz <= b[5] >> 4; cz++) keys.add(cx + ',' + cz);
  }
}
const byChunk = [];
const chests = [];
const blockEntities = [];
const spawners = [];
let decoratedBlocks = 0;
for (const k of keys) {
  const [cx, cz] = k.split(',').map(Number);
  const c = chunkOf(42, cx, cz);
  byChunk.push({ cx, cz, c });
  chests.push(...(c.structureChests || []));
  blockEntities.push(...(c.structureBlockEntities || []));
  spawners.push(...(c.structureSpawners || []));
  for (const r of c.structureBlockEntities || []) if (bare(r.block) === 'decorated_pot') decoratedBlocks++;
}
const pots = chests.filter((r) => bare(r.block) === 'decorated_pot');

ok(!!ch0.structures?.starts?.['minecraft:trial_chambers'], 'seed 42: trial_chambers start exists at (19,-15)');
ok(pieces.length === 259, 'seed 42: trial_chambers has 259 real pieces');
ok(keys.size >= 10, 'trial_chambers piece boxes span many chunks (' + keys.size + ')');
ok(pots.length >= 20, 'trial_chambers emits decorated_pot container records (' + pots.length + ')');
ok(decoratedBlocks >= pots.length, 'decorated_pot block entity records exist for the pots (' + decoratedBlocks + ')');
ok(pots.every((r) => bare(r.lootTable) === POT_TABLE), 'every decorated_pot record uses the real pots/trial_chambers/corridor table');
ok(pots.every((r) => Number.isInteger(r.seedLo) && Number.isInteger(r.seedHi)), 'pot records carry integer seedLo/seedHi');
ok(pots.some((r) => r.seedLo !== 0 || r.seedHi !== 0), 'pot records carry non-zero 64-bit seeds');
ok(new Set(pots.map((r) => r.x + ',' + r.y + ',' + r.z)).size === pots.length, 'pot container records are unique per position');
ok(pots.every((r) => Number.isFinite(r.x) && Number.isFinite(r.y) && Number.isFinite(r.z)), 'pot records have finite coordinates');
{
  let checked = 0, bad = 0;
  for (const r of pots) {
    const c = chunkOf(42, Math.floor(r.x / 16), Math.floor(r.z / 16));
    checked++;
    if (nameAt(c, r.x, r.y, r.z) !== 'decorated_pot') bad++;
  }
  ok(checked >= 20 && bad === 0, 'every pot record sits on a real decorated_pot block in the chunk (' + checked + ' checked, ' + bad + ' bad)');
}
{
  const beByKey = new Map(blockEntities.map((b) => [b.x + ',' + b.y + ',' + b.z, b]));
  let missing = 0, badTable = 0;
  for (const r of pots) {
    const be = beByKey.get(r.x + ',' + r.y + ',' + r.z);
    if (!be || bare(be.block) !== 'decorated_pot') { missing++; continue; }
    if (!be.nbt || !/pots\/trial_chambers\/corridor$/.test(String(be.nbt.LootTable || ''))) badTable++;
  }
  ok(missing === 0, 'every pot container record has a matching decorated_pot block entity record');
  ok(badTable === 0, 'every pot block entity NBT keeps the real LootTable');
}
ok(chests.some((r) => /chest|barrel/.test(bare(r.block))), 'trial chunks still emit chest/barrel container records');
ok(chests.some((r) => bare(r.block) === 'dispenser'), 'trial chunks still emit dispenser container records');
ok(spawners.some((s) => s.block === 'trial_spawner') && spawners.some((s) => s.block === 'vault'),
  'trial chunks still emit trial_spawner/vault records');

// ---- 2. compiled real pot table --------------------------------------------
ok(!!TABLES[POT_TABLE], 'mc263-structure-loot.json contains the real ' + POT_TABLE + ' table');
ok(TABLES[POT_TABLE] && TABLES[POT_TABLE].type && String(TABLES[POT_TABLE].type).includes('chest'),
  'pot table keeps its real loot table type');
ok(Array.isArray(TABLES[POT_TABLE]?.pools) && TABLES[POT_TABLE].pools.length >= 1, 'pot table has real pools');
ok(L.hasStructureLootTable(POT_TABLE), 'hasStructureLootTable recognises the pot table');
ok(L.structureLootTableNames().includes(POT_TABLE), 'structureLootTableNames lists the pot table');
ok((L.structureLootInfo?.().unsupported || []).length === 0, 'structure loot evaluator reports 0 unsupported table features');

// ---- 3. rolls of the real pot table ----------------------------------------
{
  let badSlots = 0, badItems = 0, empty = 0, badDet = 0;
  for (const r of pots) {
    const a = L.rollStructureLoot(r.lootTable, { seedLo: r.seedLo | 0, seedHi: r.seedHi | 0, slots: 1 });
    const b = L.rollStructureLoot(r.lootTable, { seedLo: r.seedLo | 0, seedHi: r.seedHi | 0, slots: 1 });
    if (!Array.isArray(a) || a.length !== 1) badSlots++;
    if (!a[0]) empty++;
    if (a[0] && !itemOk(a[0])) badItems++;
    if (!eq(a, b)) badDet++;
  }
  ok(badSlots === 0, 'every pot record rolls exactly 1 slot');
  ok(empty === 0, 'every pot record rolls a non-empty stack (' + pots.length + ' records)');
  ok(badItems === 0, 'every pot stack has a valid repo item id/count/damage');
  ok(badDet === 0, 'pot rolls are deterministic for their 64-bit seed');
}
{
  const rolls = [];
  for (let i = 0; i < 24; i++) {
    const seed = BigInt(1000003 + i * 7919);
    const r = L.rollStructureLoot(POT_TABLE, {
      seedLo: Number(seed & 0xffffffffn) | 0, seedHi: Number(seed >> 32n) | 0, slots: 1,
    });
    if (r[0]) rolls.push(r[0].id + ':' + r[0].count + ':' + r[0].damage);
  }
  ok(rolls.length === 24, '24 sampled pot seeds all roll an item');
  ok(new Set(rolls).size >= 2, 'different pot seeds produce different loot (' + new Set(rolls).size + ' distinct stacks)');
}
ok(L.rollStructureLoot('pots/not_a_real_table', { seed: 7n, slots: 1 }).length === 1 && L.rollStructureLoot('pots/not_a_real_table', { seed: 7n, slots: 1 })[0] === null,
  'unknown pot table rolls an empty slot without throwing');

// ---- 4. server consumption: one-slot pots in the container map -------------
function mkServer() {
  const s = Object.create(LocalServer.prototype);
  s.seed = '42';
  s.chestLoot = new Map(); s.disp = new Map(); s.hoppers = new Map(); s.shulkers = new Map();
  s.structureBlockEntities = new Map(); s.structureEntitiesAll = new Map(); s.structureEntitiesSpawned = new Set();
  s.dirty = 0;
  s.markDirty = () => { s.dirty++; };
  s.mobs = { list: new Map(), spawners: new Map(), spawn() { return null; } };
  return s;
}
{
  const s = mkServer();
  for (const b of byChunk) s.consumeStructureChunk263(b.cx, b.cz, 0, b.c);
  let bad = 0, lost = 0;
  for (const r of pots) {
    const k = r.x + ',' + r.y + ',' + r.z;
    const got = s.chestLoot.get(k);
    if (!Array.isArray(got) || got.length !== 1) { bad++; continue; }
    const want = L.rollStructureLoot(r.lootTable, { seedLo: r.seedLo | 0, seedHi: r.seedHi | 0, slots: 1 });
    if (!eq(got, want)) bad++;
    const stored = s.structureBlockEntities.get(k);
    if (!stored || bare(stored.block) !== 'decorated_pot') lost++;
    if (stored && !stored.lootTable) lost++;
  }
  ok(bad === 0, 'server rolls every decorated_pot from its real table + seed into chestLoot with 1 slot (' + pots.length + ' pots)');
  ok(lost === 0, 'server stores every decorated_pot block entity record with its loot table');
  ok(s.chestLoot.size >= pots.length, 'server container map holds all trial pots plus chests/barrels (' + s.chestLoot.size + ')');
  ok(s.disp.size >= 2, 'dispenser records still land in the dispenser map (' + s.disp.size + ')');
  let badItem = 0;
  for (const slots of s.chestLoot.values()) for (const st of slots) if (st && !itemOk(st)) badItem++;
  ok(badItem === 0, 'all server-rolled chest/barrel/pot stacks have valid item ids and shapes');
  // first-open wins
  const rec = pots[0];
  const k0 = rec.x + ',' + rec.y + ',' + rec.z;
  const keep = [{ id: 9999, count: 1, damage: 0, nbt: null }];
  s.chestLoot.set(k0, keep);
  s.consumeStructureChunk263(0, 0, 0, { structureChests: [rec] });
  ok(s.chestLoot.get(k0) === keep, 'existing pot contents are never overwritten on re-consume');
}
{
  // legacy path: pot NBT record without a structureChests entry rolls 1 slot
  const s = mkServer();
  s.consumeStructureChunk263(0, 0, 0, {
    structureBlockEntities: [{
      x: 4, y: 5, z: 6, block: 'decorated_pot',
      nbt: { id: 'minecraft:decorated_pot', LootTable: 'minecraft:pots/trial_chambers/corridor', LootTableSeed: 12345 },
    }],
  });
  const got = s.chestLoot.get('4,5,6');
  const want = L.rollStructureLoot(POT_TABLE, { seed: 12345, slots: 1 });
  ok(Array.isArray(got) && got.length === 1, 'legacy decorated_pot NBT record (no structureChests) rolls 1 slot');
  ok(eq(got, want), 'legacy pot roll uses its real LootTable + LootTableSeed');
  ok(s.structureBlockEntities.has('4,5,6'), 'legacy decorated_pot block entity is still stored');
}

// ---- 5. clearBlockEntityAt + break side effects ----------------------------
{
  const srv = mkServer();
  let x = 5, y = 6, z = 7;
  for (const [dx, dy, dz] of [[0, 0, 0], [1, 0, 0], [0, 1, 0]]) {
    srv.consumeStructureChunk263(0, 0, 0, {
      structureBlockEntities: [{ x: x + dx, y: y + dy, z: z + dz, block: 'decorated_pot', nbt: { id: 'minecraft:decorated_pot', LootTable: 'minecraft:pots/trial_chambers/corridor', LootTableSeed: 3 } }],
    });
  }
  srv.getBlock = () => 0;
  const before = srv.structureBlockEntities.size;
  const ret = srv.clearBlockEntityAt(x, y, z);
  ok(before === 3, 'three structure block entity records stored for clear test');
  ok(ret === true, 'clearBlockEntityAt returns true');
  ok(!srv.structureBlockEntities.has('5,6,7'), 'clearBlockEntityAt removes the structureBlockEntities entry');
  ok(srv.structureBlockEntities.has('6,6,7') && srv.structureBlockEntities.has('5,7,7'), 'clearBlockEntityAt leaves other cells intact');
  ok(!srv.chestLoot.has('5,6,7'), 'clearBlockEntityAt removes the container loot entry for the cell');
}

// ---- 6. strongholds structure set keeps preferred_biomes -------------------
{
  const strong = S.SETS.find((x) => x.name === 'strongholds');
  ok(!!strong, 'SETS contains strongholds');
  ok(strong && strong.preferredBiomes === '#minecraft:stronghold_biased_to',
    'strongholds set keeps placement.preferred_biomes from the 26.3 JSON', strong && String(strong.preferredBiomes));
  ok(strong && strong.placementType === 'concentric_rings' && strong.distance === 32 && strong.count === 128 && strong.ringSpread === 3,
    'strongholds concentric ring fields stay intact');
  const tag = String(strong?.preferredBiomes || '').replace(/^#/, '');
  const list = data.biomeTags?.[tag];
  const arr = Array.isArray(list) ? list : (list && Array.isArray(list.value) ? list.value : []);
  ok(tag === 'minecraft:stronghold_biased_to' && arr.length > 0, 'preferred_biomes tag resolves in gen263 biomeTags (' + arr.length + ')');
  ok(arr.some((b) => /plains|forest|meadow|taiga/.test(bare(b))), 'stronghold biased biomes are overworld biomes');
  ok(S.SETS.filter((x) => x.preferredBiomes !== undefined).length === 1, 'only the strongholds set carries preferredBiomes');
  ok(strong && strong.entries.length === 1 && bare(strong.entries[0].structure) === 'stronghold', 'strongholds set entry stays minecraft:stronghold');
}

if (failed) {
  console.error('\npot loot 263: ' + failed + ' failure(s), ' + passed + ' passed in ' + ((Date.now() - t0) / 1000).toFixed(1) + 's');
  console.error('FAILURES:\n' + fails.map((f) => '  - ' + f).join('\n'));
  process.exit(1);
}
console.log('pot loot 263: ' + passed + ' checks, all passed in ' + ((Date.now() - t0) / 1000).toFixed(1) + 's');
