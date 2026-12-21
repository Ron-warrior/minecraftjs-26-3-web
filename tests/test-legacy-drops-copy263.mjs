// Legacy block-entity drops must go through the same 26.3 rule path as modern
// block rows: dropForBlock -> dropsFor263Row + copyNbtForRule263.
//
// Covered legacy rows (all id 0..342, name263 === undefined):
//   * banners (176 standing_banner, 177 wall_banner) with tile base/patterns
//   * shulker boxes (219 colour from meta; 342 undyed_shulker_box -> shulker_box)
//   * skulls (144 meta 0..4 -> skeleton/wither/zombie/player/creeper)
//   * flower pots (140 meta 0..13 -> flower_pot / potted_* real 26.3 tables)
//   * jukebox (84) with and without a playing disc
//   * anvils (145 meta 0..2 -> anvil / chipped_anvil / damaged_anvil)
//   * chest, trapped_chest, furnace, lit_furnace, dispenser, dropper with
//     custom_name block-entity data (26.3 copy_components)
//
// Where a separate modern 26.3 row exists (white_banner, white/coloured
// shulker boxes, skulls, potted_* rows, chipped/damaged anvil), the legacy
// drop must match that row's item id, name and NBT. Where the legacy row is
// itself the only row for the 26.3 block (jukebox, flower_pot, anvil, chest,
// furnace, dispenser, shulker_box) the drop is checked against its mapped
// 26.3 name and the vanilla result (for example jukebox + playing disc).
//
// Banner note (approximation): 1.8 stores banner colour in the tile entity
// (Base value), not in block meta. blocktable263 maps every legacy 176/177
// meta to white_banner; the tile colour rides BlockEntityTag.Base and the
// item stays the white_banner item (same as the modern white_banner row for
// the same tile data). The colour-named 26.3 banner rows (red_banner etc.)
// are not picked from the tile base.
//
// Flower pot note: a legacy save can keep block 140:0 plus a server.pots
// entry {item,data}. The real flower_pot table drops only the pot, so the
// legacy tile plant must be added (canonical or legacy item id, resolved by
// itemName263) and the pots entry cleared without a double drop on potted_*
// metas whose 26.3 table already supplies the plant.
//
// Run: node tests/test-legacy-drops-copy263.mjs
import fs from 'node:fs';
import { LocalServer } from '../app/js/local/server.js';
import { initBlocks } from '../app/js/world/blocks.js';
import { initItemDefaults263 } from '../app/js/world/itemDefaults263.js';
import { initIds263, itemName263 } from '../app/js/world/ids263.js';
import { blockStateFor } from '../app/js/lib/blocktable263.js';

const root = process.cwd() + '/';
const load = (p) => JSON.parse(fs.readFileSync(root + p, 'utf8'));
const blocks18 = load('app/data/blocks.json');
const items18 = load('app/data/items.json');
const blocks263 = load('app/data/mc263-blocks.json');
const items263 = load('app/data/mc263-items.json');
const entities263 = load('app/data/mc263-entities.json');
const defaults263 = load('app/data/mc263-item-defaults.json');
const convert = new Uint8Array(fs.readFileSync(root + 'app/data/mc263-convert.bin'));

initItemDefaults263(defaults263);
initIds263({ blocks263, items263, entities263, blocks18, items18, convertTables: convert });
initBlocks(blocks18, load('app/data/blockCollisionShapes.json'));

let passed = 0, failed = 0;
const failures = [];
function ok(name, cond, detail = '') {
  if (cond) { passed++; return; }
  failed++;
  failures.push(name + (detail ? ': ' + detail : ''));
}

const bare = (n) => String(n || '').replace(/^minecraft:/, '');
const nameOf = (it) => bare(itemName263(it.id, it.damage || 0));
const legacyRow = (id) => blocks18.find((r) => r.id === id && r.name263 === undefined);
const modernRow = (name) => blocks18.find((r) => r.name263 === name);
const directItemRow = (name) => items18.find((it) => bare(it.name) === name) || null;
const mappedState = (row, meta) => blockStateFor(row.id, meta & 15) || { name: '', properties: {} };
const mappedName = (row, meta) => bare(mappedState(row, meta).name);

// ---- NBT helpers (accept wrapped NBT or plain objects) ---------------------
function unwrapNbt(v) {
  if (v && typeof v === 'object' && !Array.isArray(v) && 't' in v && 'v' in v) return unwrapNbt(v.v);
  return v;
}
function findNbt(node, key) {
  if (!node || typeof node !== 'object') return undefined;
  if (Array.isArray(node)) {
    for (const x of node) { const r = findNbt(x, key); if (r !== undefined) return r; }
    return undefined;
  }
  if (Object.prototype.hasOwnProperty.call(node, key)) return node[key];
  for (const v of Object.values(node)) {
    const r = findNbt(v, key);
    if (r !== undefined) return r;
  }
  return undefined;
}
function nbtScalar(v) {
  v = unwrapNbt(v);
  if (v && typeof v === 'object' && 'v' in v) return nbtScalar(v.v);
  return v;
}
function nbtList(v) {
  v = unwrapNbt(v);
  if (Array.isArray(v)) return v;
  if (v && typeof v === 'object' && Array.isArray(v.items)) return v.items;
  return [];
}

// ---- LocalServer harness ---------------------------------------------------
function makeServer() {
  const s = Object.create(LocalServer.prototype);
  const itemsById = new Map(items18.map((r) => [r.id, r]));
  s.game = {
    username: 'Test', heldSlot: 0, gameMode: 0, player: { invulnerable: false },
    assets: { itemsById, itemsByName: new Map(items18.map((r) => [r.name, r])), data: {} },
  };
  s.blocks = blocks18;
  s.itemsData = items18;
  s.sent = [];
  s.send = (p) => s.sent.push(p);
  s.pos = { x: 0, y: 64, z: 0, yaw: 0, pitch: 0 };
  s.sinv = { main: new Array(36).fill(null) };
  s.rules = { doTileDrops: true };
  s.dims = 0; s.dim = 0;
  s.nextEid = 1000;
  s.drops = new Map();
  s.spawnDrop = (x, y, z, item) => {
    const id = s.nextEid++;
    s.drops.set(id, { x, y, z, item: { ...item } });
    return id;
  };
  s.spawnXp = () => {};
  s.markDirty = () => {};
  s._blockState = 0;
  s.getBlock = () => s._blockState;
  s.setBlock = () => true;
  s.isOpaqueCube = () => true;
  s.supportFaceOk = () => true;
  s.enchLvlOf = (tool, id) => (tool && tool.ench && tool.ench[id]) ? tool.ench[id] : 0;
  s.mod = { loot: new Map() };
  s.banners = new Map();
  s.shulkers = new Map();
  s.skulls = new Map();
  s.pots = new Map();
  s.jukes = new Map();
  s.chestLoot = new Map();
  s.blockEntityExtra = new Map();
  // Legacy world cell only: no native sections, so dropForBlock uses the
  // legacy row + blocktable263 mapping (the real legacy save path).
  s.chunks = new Map();
  s.nativeBlock263At = () => null;
  return s;
}
const server = makeServer();

function clearOutput() {
  server.drops.clear();
  server.sent.length = 0;
}
function resetMaps() {
  clearOutput();
  server.banners.clear();
  server.shulkers.clear();
  server.skulls.clear();
  server.pots.clear();
  server.jukes.clear();
  server.chestLoot.clear();
  server.blockEntityExtra.clear();
}

function dropsAt(row, meta, x = 0, y = 64, z = 0) {
  return [...server.drops.values()].map((d) => d.item);
}
function dropLegacy(row, meta, opts = {}) {
  clearOutput();
  const x = opts.x ?? 0, y = opts.y ?? 64, z = opts.z ?? 0;
  server._blockState = ((row.id << 4) | (meta & 15)) & 0xffff;
  server.dropForBlock(row.id, meta & 15, x, y, z, opts.tool ?? null);
  return dropsAt(row, meta, x, y, z);
}
function dropModern(row, meta, opts = {}) {
  clearOutput();
  const x = opts.x ?? 0, y = opts.y ?? 64, z = opts.z ?? 0;
  // Modern row ids are above the 16-bit legacy cell range (id << 4), so do
  // not truncate them into _blockState. The modern path receives the meta
  // explicitly and resolves its own 26.3 props from the row id + meta.
  server._blockState = row.name263 === undefined ? (((row.id << 4) | (meta & 15)) & 0xffff) : 0;
  server.dropForBlock(row.id, meta & 15, x, y, z, opts.tool ?? null);
  return dropsAt(row, meta, x, y, z);
}
const sig = (items) => items.map((d) => nameOf(d) + 'x' + (d.count || 1)).sort().join(',');
const names = (items) => items.map((d) => nameOf(d)).sort();

// Every exercised legacy row must carry the compiled 26.3 table for the
// mapped name (same data-driven path as modern rows).
function checkLootData(row, meta) {
  const mn = mappedName(row, meta);
  const entry = row.drops263 && row.drops263[mn];
  ok(`legacy row ${row.id}:${meta} carries drops263[${mn}]`,
    !!entry && Array.isArray(entry.drops), JSON.stringify(row.drops263 ? Object.keys(row.drops263).slice(0, 4) : null));
}

// ---- 1. banners: tile base + patterns ride NBT -----------------------------
{
  const base = 14;
  const patterns = [
    { Color: 1, Pattern: 'minecraft:stripe' },
    { Color: 4, Pattern: 'minecraft:cross' },
  ];
  const modern = modernRow('white_banner');
  ok('modern white_banner row exists', !!modern);
  let modernSig = '';
  if (modern) {
    resetMaps();
    server.banners.set('0,64,0', { base, patterns });
    const md = dropModern(modern, 0);
    modernSig = sig(md);
    const mnbt = md[0] && md[0].nbt;
    ok('modern white_banner keeps Base 14',
      Number(nbtScalar(findNbt(mnbt, 'Base'))) === base, String(nbtScalar(findNbt(mnbt, 'Base'))));
    ok('modern white_banner keeps 2 patterns',
      nbtList(findNbt(mnbt, 'Patterns')).length === 2,
      JSON.stringify(nbtList(findNbt(mnbt, 'Patterns'))));
    ok('modern white_banner drop is white_banner', names(md).join(',') === 'white_banner', names(md).join(','));
  }

  for (const [id, meta] of [[176, 0], [176, 3], [176, 8], [177, 0], [177, 2]]) {
    const row = legacyRow(id);
    ok(`legacy banner row ${id} exists`, !!row);
    if (!row) continue;
    checkLootData(row, meta);
    // Colour lives in the tile, so every meta maps to white_banner.
    const allNames = new Set();
    for (let m = 0; m < 16; m++) allNames.add(mappedName(row, m));
    ok(`legacy banner ${id} maps every meta to white_banner`,
      allNames.size === 1 && allNames.has('white_banner'), [...allNames].join(','));

    resetMaps();
    server.banners.set('0,64,0', { base, patterns });
    const d = dropLegacy(row, meta);
    const drop = d[0];
    ok(`legacy banner ${id}:${meta} drops one white_banner item`,
      d.length === 1 && nameOf(drop) === 'white_banner',
      sig(d) || '(nothing)');
    if (modern) {
      ok(`legacy banner ${id}:${meta} matches modern white_banner drop`,
        sig(d) === modernSig, `${sig(d)} != ${modernSig}`);
    }
    const nbt = drop && drop.nbt;
    ok(`legacy banner ${id}:${meta} keeps Base 14`,
      Number(nbtScalar(findNbt(nbt, 'Base'))) === base,
      String(nbtScalar(findNbt(nbt, 'Base'))));
    const pats = nbtList(findNbt(nbt, 'Patterns'));
    ok(`legacy banner ${id}:${meta} keeps Patterns`,
      pats.length === 2 &&
      Number(nbtScalar(pats[0].Color)) === 1 && String(nbtScalar(pats[0].Pattern)).includes('stripe'),
      JSON.stringify(pats));
    ok(`legacy banner ${id}:${meta} clears the banner tile entry`,
      !server.banners.has('0,64,0'));
  }
}

// ---- 2. shulker boxes: colour from meta, container copied ------------------
{
  const slots = new Array(27).fill(null);
  slots[0] = { id: 264, count: 2, damage: 0, nbt: null };
  slots[4] = { id: 263, count: 5, damage: 0, nbt: null };
  const row = legacyRow(219);
  ok('legacy shulker_box row 219 exists', !!row);
  if (row) {
    for (let meta = 0; meta < 16; meta++) {
      checkLootData(row, meta);
      const mn = mappedName(row, meta);
      const canon = directItemRow(mn);
      ok(`legacy shulker meta ${meta} maps to ${mn} and has a canonical item row`,
        mn.endsWith('_shulker_box') && !!canon, mn);
      resetMaps();
      server.shulkers.set('0,64,0', { slots });
      const d = dropLegacy(row, meta);
      ok(`legacy shulker meta ${meta} drops one ${mn}`,
        d.length === 1 && nameOf(d[0]) === mn && (!canon || d[0].id === canon.id),
        `${sig(d)} canon=${canon && canon.id}`);
      const items = nbtList(findNbt(d[0] && d[0].nbt, 'Items'));
      ok(`legacy shulker meta ${meta} keeps container Items`,
        items.length === 2 && Number(nbtScalar(items[0].Count)) === 2,
        JSON.stringify(items));
      ok(`legacy shulker meta ${meta} clears the shulker map entry`,
        !server.shulkers.has('0,64,0'));

      const mrow = modernRow(mn);
      if (mrow) {
        resetMaps();
        server.shulkers.set('0,64,0', { slots });
        const md = dropModern(mrow, 0);
        ok(`legacy shulker meta ${meta} matches modern ${mn} drop`,
          md.length === 1 && md[0].id === d[0].id && nameOf(md[0]) === nameOf(d[0]),
          `${md.map((x) => x.id + ':' + nameOf(x))} vs ${d.map((x) => x.id + ':' + nameOf(x))}`);
      }
    }
  }

  const undyed = legacyRow(342);
  ok('legacy undyed_shulker_box row 342 exists', !!undyed);
  if (undyed) {
    checkLootData(undyed, 0);
    ok('legacy undyed_shulker_box maps to shulker_box',
      mappedName(undyed, 0) === 'shulker_box', mappedName(undyed, 0));
    resetMaps();
    server.shulkers.set('0,64,0', { slots });
    const d = dropLegacy(undyed, 0);
    ok('legacy undyed_shulker_box drops shulker_box',
      d.length === 1 && nameOf(d[0]) === 'shulker_box',
      sig(d) || '(nothing)');
    const items = nbtList(findNbt(d[0] && d[0].nbt, 'Items'));
    ok('legacy undyed_shulker_box keeps container Items',
      items.length === 2, JSON.stringify(items));
    ok('legacy undyed_shulker_box clears the shulker map entry',
      !server.shulkers.has('0,64,0'));
  }
}

// ---- 3. skulls: meta picks the head kind, SkullType/Rot copied -------------
{
  const row = legacyRow(144);
  ok('legacy skull row 144 exists', !!row);
  if (row) {
    const expect = ['skeleton_skull', 'wither_skeleton_skull', 'zombie_head', 'player_head', 'creeper_head'];
    for (let meta = 0; meta < 5; meta++) {
      checkLootData(row, meta);
      const mn = mappedName(row, meta);
      ok(`legacy skull meta ${meta} maps to ${mn}`, mn === expect[meta], mn);
      const canon = directItemRow(mn);
      const props = mappedState(row, meta).properties || {};
      resetMaps();
      server.skulls.set('0,64,0', meta);
      const d = dropLegacy(row, meta);
      const drop = d[0];
      ok(`legacy skull meta ${meta} drops ${mn} (canonical item)`,
        d.length === 1 && nameOf(drop) === mn && (!canon || drop.id === canon.id),
        `${sig(d)} canon=${canon && canon.id}`);
      const nbt = drop && drop.nbt;
      ok(`legacy skull meta ${meta} keeps SkullType ${meta}`,
        Number(nbtScalar(findNbt(nbt, 'SkullType'))) === meta,
        String(nbtScalar(findNbt(nbt, 'SkullType'))));
      if (props.rotation !== undefined) {
        ok(`legacy skull meta ${meta} keeps Rot ${props.rotation}`,
          Number(nbtScalar(findNbt(nbt, 'Rot'))) === Number(props.rotation),
          `${nbtScalar(findNbt(nbt, 'Rot'))} != ${props.rotation}`);
      }
      ok(`legacy skull meta ${meta} clears the skull map entry`,
        !server.skulls.has('0,64,0'));

      const mrow = modernRow(mn);
      ok(`modern ${mn} row exists for comparison`, !!mrow);
      if (mrow) {
        resetMaps();
        server.skulls.set('0,64,0', meta);
        const md = dropModern(mrow, 0);
        ok(`legacy skull meta ${meta} matches modern ${mn} drop`,
          md.length === 1 && md[0].id === drop.id && nameOf(md[0]) === nameOf(drop),
          `${md.map((x) => x.id + ':' + nameOf(x))} vs ${drop.id + ':' + nameOf(drop)}`);
        ok(`legacy skull meta ${meta} matches modern SkullType`,
          Number(nbtScalar(findNbt(md[0] && md[0].nbt, 'SkullType'))) ===
          Number(nbtScalar(findNbt(nbt, 'SkullType'))));
      }
    }
  }
}

// ---- 4. flower pots: real potted_* tables, no double drop ------------------
{
  const row = legacyRow(140);
  ok('legacy flower_pot row 140 exists', !!row);
  if (row) {
    const potted = {
      1: ['potted_poppy', 'poppy'], 2: ['potted_dandelion', 'dandelion'],
      3: ['potted_oak_sapling', 'oak_sapling'], 4: ['potted_spruce_sapling', 'spruce_sapling'],
      5: ['potted_birch_sapling', 'birch_sapling'], 6: ['potted_jungle_sapling', 'jungle_sapling'],
      7: ['potted_red_mushroom', 'red_mushroom'], 8: ['potted_brown_mushroom', 'brown_mushroom'],
      9: ['potted_cactus', 'cactus'], 10: ['potted_dead_bush', 'dead_bush'],
      11: ['potted_fern', 'fern'], 12: ['potted_acacia_sapling', 'acacia_sapling'],
      13: ['potted_dark_oak_sapling', 'dark_oak_sapling'],
    };
    for (let meta = 0; meta < 16; meta++) {
      checkLootData(row, meta);
      const mn = mappedName(row, meta);
      const pair = potted[meta];
      const expectNames = pair ? ['flower_pot', pair[1]] : ['flower_pot'];
      ok(`legacy flower_pot meta ${meta} maps to ${pair ? pair[0] : 'flower_pot'}`,
        mn === (pair ? pair[0] : 'flower_pot'), mn);

      resetMaps();
      const d = dropLegacy(row, meta);
      ok(`legacy flower_pot meta ${meta} drops ${expectNames.join('+')}`,
        names(d).join(',') === [...expectNames].sort().join(','),
        sig(d) || '(nothing)');
      const potDrop = d.find((x) => nameOf(x) === 'flower_pot');
      ok(`legacy flower_pot meta ${meta} drops canonical flower_pot item 390`,
        !!potDrop && potDrop.id === 390, potDrop ? String(potDrop.id) : 'missing');
      if (pair) {
        const plant = d.find((x) => nameOf(x) === pair[1]);
        const canonPlant = directItemRow(pair[1]);
        ok(`legacy flower_pot meta ${meta} drops canonical ${pair[1]}`,
          !!plant && (!canonPlant || plant.id === canonPlant.id) && plant.count === 1,
          `${plant && plant.id} canon=${canonPlant && canonPlant.id}`);
        const mrow = modernRow(pair[0]);
        ok(`modern ${pair[0]} row exists for comparison`, !!mrow);
        if (mrow) {
          resetMaps();
          const md = dropModern(mrow, 0);
          ok(`legacy flower_pot meta ${meta} matches modern ${pair[0]} drop`,
            sig(md) === sig(d), `${sig(md)} != ${sig(d)}`);
        }
      }
    }

    // A live pots map entry must not add a second plant drop when the meta
    // already names the potted plant (the table supplies both items).
    for (const [meta, potItem] of [[1, 2599], [9, 81]]) {
      resetMaps();
      server.pots.set('0,64,0', { item: potItem, data: 0 });
      const d = dropLegacy(row, meta);
      const expected = meta === 1 ? ['flower_pot', 'poppy'] : ['flower_pot', 'cactus'];
      ok(`legacy flower_pot meta ${meta} with pots tile does not double drop`,
        names(d).join(',') === [...expected].sort().join(','), sig(d) || '(nothing)');
      ok(`legacy flower_pot meta ${meta} with pots tile drops 2 items`,
        d.length === 2, String(d.length));
      ok(`legacy flower_pot meta ${meta} with pots tile clears the pots entry`,
        !server.pots.has('0,64,0'));
    }

    // Legacy save form: block 140:0 keeps the potted plant in server.pots
    // instead of in the block meta. Old behavior dropped flower_pot + plant;
    // the 26.3 flower_pot table only supplies the pot, so the shared path must
    // add the tile plant and clear the entry. Test a legacy plant id and the
    // canonical 26.3 poppy id; itemName263 resolves both to poppy.
    for (const [plantId, label] of [[38, 'legacy poppy 38:0'], [2599, 'canonical poppy 2599']]) {
      resetMaps();
      server.pots.set('0,64,0', { item: plantId, data: 0 });
      const d = dropLegacy(row, 0);
      ok(`legacy flower_pot meta 0 with pots tile (${label}) drops flower_pot + poppy`,
        names(d).join(',') === 'flower_pot,poppy', sig(d) || '(nothing)');
      const potDrop = d.find((x) => nameOf(x) === 'flower_pot');
      const plantDrop = d.find((x) => nameOf(x) === 'poppy');
      ok(`legacy flower_pot meta 0 with pots tile (${label}) drops canonical pot and one poppy`,
        !!potDrop && potDrop.id === 390 && !!plantDrop && plantDrop.count === 1,
        `${potDrop && potDrop.id} / ${plantDrop && plantDrop.id + ' x' + plantDrop.count}`);
      ok(`legacy flower_pot meta 0 with pots tile (${label}) clears the pots entry`,
        !server.pots.has('0,64,0'));
    }
  }
}

// ---- 5. jukebox: box + playing disc ---------------------------------------
{
  const row = legacyRow(84);
  ok('legacy jukebox row 84 exists', !!row);
  ok('no separate modern jukebox row (legacy row itself carries the 26.3 name)',
    !modernRow('jukebox'));
  if (row) {
    checkLootData(row, 0);
    ok('legacy jukebox maps to jukebox', mappedName(row, 0) === 'jukebox', mappedName(row, 0));
    resetMaps();
    let d = dropLegacy(row, 0);
    ok('legacy jukebox without a disc drops only jukebox',
      d.length === 1 && nameOf(d[0]) === 'jukebox' && d[0].id === 84, sig(d) || '(nothing)');

    for (const disc of [6275, 2256]) {
      resetMaps();
      server.jukes.set('0,64,0', disc);
      d = dropLegacy(row, 0);
      ok(`legacy jukebox with disc ${disc} drops jukebox + disc`,
        d.length === 2 && names(d).join(',') === 'jukebox,music_disc_13',
        sig(d) || '(nothing)');
      // The disc may keep the stored id (legacy 2256 or canonical 6275):
      // itemName263 resolves both to music_disc_13, so assert the item name.
      ok(`legacy jukebox with disc ${disc} drops the playing disc item`,
        d.filter((x) => nameOf(x) === 'music_disc_13').length === 1,
        d.map((x) => x.id + ':' + nameOf(x)).join(','));
      ok(`legacy jukebox with disc ${disc} clears the jukes entry`,
        !server.jukes.has('0,64,0'));
      ok(`legacy jukebox with disc ${disc} emits the stop-music world event 1011`,
        server.sent.some((p) => p && p.name === 'world_event' && p.effectId === 1011),
        JSON.stringify(server.sent.slice(0, 3)));
    }
  }
}

// ---- 6. anvils: meta -> anvil / chipped_anvil / damaged_anvil ---------------
{
  const row = legacyRow(145);
  ok('legacy anvil row 145 exists', !!row);
  if (row) {
    // 1.8 anvil meta: bits 0-1 pick anvil/chipped/damaged (3 -> anvil),
    // bits 2-3 are facing.
    const order = ['anvil', 'chipped_anvil', 'damaged_anvil', 'anvil'];
    for (let meta = 0; meta < 16; meta++) {
      const mn = order[meta & 3];
      ok(`legacy anvil meta ${meta} maps to ${mn}`, mappedName(row, meta) === mn, mappedName(row, meta));
    }
    for (let meta = 0; meta < 3; meta++) {
      checkLootData(row, meta);
      const mn = mappedName(row, meta);
      const canon = directItemRow(mn);
      resetMaps();
      const d = dropLegacy(row, meta);
      const drop = d[0];
      ok(`legacy anvil meta ${meta} drops ${mn}`,
        d.length === 1 && nameOf(drop) === mn && (!canon || drop.id === canon.id),
        `${sig(d)} canon=${canon && canon.id}`);
      const mrow = modernRow(mn);
      if (mrow) {
        resetMaps();
        const md = dropModern(mrow, 0);
        ok(`legacy anvil meta ${meta} matches modern ${mn} drop`,
          md.length === 1 && md[0].id === drop.id && nameOf(md[0]) === nameOf(drop),
          `${md.map((x) => x.id + ':' + nameOf(x))} vs ${drop.id + ':' + nameOf(drop)}`);
      } else {
        ok(`modern ${mn} row absent (legacy row is the 26.3 anvil row)`, mn === 'anvil');
      }
    }
  }
}

// ---- 7. containers: custom_name copied through 26.3 copy_components --------
{
  const cases = [
    [54, 'chest'], [146, 'trapped_chest'], [61, 'furnace'], [62, 'furnace'],
    [23, 'dispenser'], [158, 'dropper'],
  ];
  for (const [id, want] of cases) {
    const row = legacyRow(id);
    ok(`legacy container row ${id} exists`, !!row);
    if (!row) continue;
    checkLootData(row, 0);
    ok(`legacy container ${id} maps to ${want}`, mappedName(row, 0) === want, mappedName(row, 0));
    const canon = directItemRow(want);

    resetMaps();
    const plain = dropLegacy(row, 0);
    ok(`legacy container ${id} drops ${want} without a custom name`,
      plain.length === 1 && nameOf(plain[0]) === want && (!canon || plain[0].id === canon.id),
      sig(plain) || '(nothing)');
    ok(`legacy container ${id} plain drop has no custom_name`,
      findNbt(plain[0] && plain[0].nbt, 'custom_name') === undefined &&
      findNbt(plain[0] && plain[0].nbt, 'Name') === undefined,
      JSON.stringify(plain[0] && plain[0].nbt));

    resetMaps();
    server.blockEntityExtra.set('0,64,0', { custom_name: 'Renamed ' + want });
    const named = dropLegacy(row, 0);
    const drop = named[0];
    ok(`legacy container ${id} drops ${want} with a custom name`,
      named.length === 1 && nameOf(drop) === want && (!canon || drop.id === canon.id),
      sig(named) || '(nothing)');
    const nbt = drop && drop.nbt;
    const cn = findNbt(nbt, 'custom_name');
    const dn = findNbt(nbt, 'Name');
    const val = cn !== undefined ? nbtScalar(cn) : nbtScalar(dn);
    ok(`legacy container ${id} copies custom_name into the drop NBT`,
      String(val) === 'Renamed ' + want,
      `custom_name=${JSON.stringify(cn)} display.Name=${JSON.stringify(dn)}`);
  }

  // A chest loot table copies custom_name only: chest contents must not ride
  // the dropped item as a copied container component.
  const chest = legacyRow(54);
  if (chest) {
    resetMaps();
    server.chestLoot.set('0,64,0', [{ id: 264, count: 3, damage: 0, nbt: null }]);
    const d = dropLegacy(chest, 0);
    ok('legacy chest drop does not copy chestLoot as container NBT',
      d.length === 1 && findNbt(d[0] && d[0].nbt, 'Items') === undefined,
      JSON.stringify(d[0] && d[0].nbt));
  }
}

if (failed) {
  console.error(failures.map((f) => 'FAIL ' + f).join('\n'));
  console.error(`legacy-drops-copy263: ${passed} passed, ${failed} failed`);
  process.exit(1);
}
console.log(`legacy-drops-copy263: ${passed} passed, 0 failed`);
