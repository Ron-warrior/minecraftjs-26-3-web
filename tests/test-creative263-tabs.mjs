// 26.3 creative inventory checks: vanilla 14 tabs, full 26.3 item coverage,
// search by display name / item name / id, touch tab bar + grid + scroll,
// pick and place from a creative tab, and the existing creative/touch tests.
// Run: node tests/test-creative263-tabs.mjs
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { CreativeScreen } from '../app/js/gui/screens/containers.js';
import { Inventory } from '../app/js/game/container.js';
import { DEFAULT_KEYS } from '../app/js/game/settings.js';
import { LocalServer } from '../app/js/local/server.js';
import { initBlocks } from '../app/js/world/blocks.js';
import { initItemDefaults263 } from '../app/js/world/itemDefaults263.js';
import { initIds263 } from '../app/js/world/ids263.js';
import { initBlocks263, stateWith263, defaultState263 } from '../app/js/world/blocks263.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const load = (p) => JSON.parse(fs.readFileSync(path.join(root, p), 'utf8'));
const blocks18 = load('app/data/blocks.json');
const items18 = load('app/data/items.json');
const blocks263 = load('app/data/mc263-blocks.json');
const items263File = load('app/data/mc263-items.json');
const items263 = items263File.items;
const entities263 = load('app/data/mc263-entities.json');
const defaults263 = load('app/data/mc263-item-defaults.json');
const creative = load('app/data/creative.json');
const convertTables = new Uint8Array(fs.readFileSync(path.join(root, 'app/data/mc263-convert.bin')));
initItemDefaults263(defaults263);
initIds263({ blocks263, items263: items263File, entities263, blocks18, items18, convertTables });
initBlocks263(blocks263);
initBlocks(blocks18, load('app/data/blockCollisionShapes.json'));

let checks = 0, fails = 0;
const failures = [];
function ok(name, cond, detail = '') {
  checks++;
  if (cond) return;
  fails++;
  failures.push(name + (detail ? ': ' + detail : ''));
  console.log('FAIL ' + name + (detail ? ': ' + detail : ''));
}

// ---------------------------------------------------------------- helpers
// Creative entries are [live id, damage, tag] triples (the old format); accept
// {id, damage, tag/nbt} too so the check follows the UI's factory.
function parts(e) {
  if (Array.isArray(e)) return { id: e[0] | 0, damage: e[1] | 0, tag: e[2] ?? null };
  if (e && typeof e === 'object') return { id: e.id | 0, damage: e.damage | 0, tag: e.tag ?? e.nbt ?? null };
  return { id: -1, damage: 0, tag: null };
}
const idOf = (e) => parts(e).id;
function stable(v) {
  if (Array.isArray(v)) return '[' + v.map(stable).join(',') + ']';
  if (v && typeof v === 'object') return '{' + Object.keys(v).sort().map((k) => JSON.stringify(k) + ':' + stable(v[k])).join(',') + '}';
  return JSON.stringify(v);
}
const keyOf = (e) => {
  const p = parts(e);
  return p.id + ':' + p.damage + (p.tag != null ? ':' + stable(p.tag) : '');
};

const byId = new Map(items18.map((r) => [r.id, r]));
const byName = new Map();
for (const r of items18) {
  if (!byName.has(r.name)) byName.set(r.name, []);
  byName.get(r.name).push(r);
}
const item263ByName = new Map(items263.map((it) => [it.name, it]));
// The live row for a 26.3 item name: the row carrying the official itemId263
// wins (stone_stairs has a legacy row 67 and the 26.3 row 3463), else the
// exact-name legacy row.
const row263 = new Map();
for (const it of items263) {
  const rows = byName.get(it.name) || [];
  const row = rows.find((r) => r.itemId263 === it.id) || rows.find((r) => r.itemId263 !== undefined) || rows[0] || null;
  row263.set(it.name, row);
}

const tabs = Array.isArray(creative.tabs) ? creative.tabs : [];
const tabBy = new Map(tabs.map((t) => [t.label, t]));

// Vanilla 26.3 CreativeModeTabs.java registers 14 tabs (7 top, 7 bottom).
// en_us.json has two more itemGroup keys (consumables, crafting); they are
// historical names and are not registered tabs in 26.3.
const VANILLA_TABS = [
  { label: 'buildingBlocks', column: 0, top: true, right: false, type: 'category', background: 'items.png', title: true, scrollbar: true, icon: 'bricks' },
  { label: 'coloredBlocks', column: 1, top: true, right: false, type: 'category', background: 'items.png', title: true, scrollbar: true, icon: 'cyan_wool' },
  { label: 'natural', column: 2, top: true, right: false, type: 'category', background: 'items.png', title: true, scrollbar: true, icon: 'grass_block' },
  { label: 'functional', column: 3, top: true, right: false, type: 'category', background: 'items.png', title: true, scrollbar: true, icon: 'oak_sign' },
  { label: 'redstone', column: 4, top: true, right: false, type: 'category', background: 'items.png', title: true, scrollbar: true, icon: 'redstone' },
  { label: 'hotbar', column: 5, top: true, right: true, type: 'hotbar', background: 'items.png', title: true, scrollbar: true, icon: 'bookshelf' },
  { label: 'search', column: 6, top: true, right: true, type: 'search', background: 'item_search.png', title: true, scrollbar: true, icon: 'compass' },
  { label: 'tools', column: 0, top: false, right: false, type: 'category', background: 'items.png', title: true, scrollbar: true, icon: 'diamond_pickaxe' },
  { label: 'combat', column: 1, top: false, right: false, type: 'category', background: 'items.png', title: true, scrollbar: true, icon: 'netherite_sword' },
  { label: 'foodAndDrink', column: 2, top: false, right: false, type: 'category', background: 'items.png', title: true, scrollbar: true, icon: 'golden_apple' },
  { label: 'ingredients', column: 3, top: false, right: false, type: 'category', background: 'items.png', title: true, scrollbar: true, icon: 'iron_ingot' },
  { label: 'spawnEggs', column: 4, top: false, right: false, type: 'category', background: 'items.png', title: true, scrollbar: true, icon: 'creeper_spawn_egg' },
  { label: 'op', column: 5, top: false, right: true, type: 'category', background: 'items.png', title: true, scrollbar: true, icon: 'command_block' },
  { label: 'inventory', column: 6, top: false, right: true, type: 'inventory', background: 'inventory.png', title: false, scrollbar: false, icon: 'chest' },
];
const VANILLA_LABELS = VANILLA_TABS.map((t) => t.label);
const LEGACY_TABS = ['decorations', 'transportation', 'misc', 'food', 'brewing', 'materials'];

const typeOf = (t) => String(t && t.type || (t && (t.label === 'search' ? 'search' : t.label === 'inventory' ? 'inventory' : t.label === 'hotbar' ? 'hotbar' : 'category'))).toLowerCase();
const bgOf = (t) => {
  let b = String((t && t.background) || 'items.png').split('/').pop().replace(/^tab_/, '');
  if (!b.endsWith('.png')) b += '.png';
  return b;
};
const scrollbarOf = (t) => typeOf(t) !== 'inventory' && (!t || t.scrollbar !== false);
const titleOf = (t) => !t || t.title !== false;

// ---------------------------------------------------------------- tab list / metadata
ok('creative has the 14 vanilla 26.3 tabs in registration order',
  tabs.length === VANILLA_TABS.length && tabs.every((t, i) => t.label === VANILLA_LABELS[i]),
  tabs.map((t) => t.label).join(',') + ' (want ' + VANILLA_LABELS.join(',') + ')');
ok('no legacy creative tab remains', LEGACY_TABS.every((l) => !tabBy.has(l)) && tabs.every((t) => !LEGACY_TABS.includes(t.label)),
  tabs.map((t) => t.label).filter((l) => LEGACY_TABS.includes(l)).join(','));

for (let i = 0; i < VANILLA_TABS.length; i++) {
  const want = VANILLA_TABS[i];
  const t = tabs[i] || tabBy.get(want.label) || {};
  const where = want.label;
  ok(`tab ${where}: column/top/right match vanilla 26.3`,
    t.column === want.column && t.top === want.top && t.right === want.right,
    `col=${t.column} top=${t.top} right=${t.right} want col=${want.column} top=${want.top} right=${want.right}`);
  ok(`tab ${where}: type matches vanilla 26.3`, typeOf(t) === want.type, `${typeOf(t)} != ${want.type}`);
  ok(`tab ${where}: background matches vanilla 26.3`, bgOf(t) === want.background, `${bgOf(t)} != ${want.background}`);
  ok(`tab ${where}: title flag matches vanilla 26.3`, titleOf(t) === want.title, `title=${titleOf(t)} != ${want.title}`);
  ok(`tab ${where}: scrollbar flag matches vanilla 26.3`, scrollbarOf(t) === want.scrollbar, `scrollbar=${scrollbarOf(t)} != ${want.scrollbar}`);
  if (t.index !== undefined) ok(`tab ${where}: index matches position ${i}`, t.index === i, String(t.index));
  const icon = parts(t.icon);
  const iconRow = byId.get(icon.id);
  ok(`tab ${where}: icon is ${want.icon}`, !!iconRow && iconRow.name === want.icon,
    iconRow ? iconRow.name : 'missing icon ' + JSON.stringify(t.icon));
  ok(`tab ${where}: has an items array`, Array.isArray(t.items), typeof t.items);
}
ok('hotbar tab has no display items (vanilla special tab)', Array.isArray(tabBy.get('hotbar')?.items) && tabBy.get('hotbar').items.length === 0,
  String(tabBy.get('hotbar')?.items?.length));
ok('inventory tab has no display items (vanilla special tab)', Array.isArray(tabBy.get('inventory')?.items) && tabBy.get('inventory').items.length === 0,
  String(tabBy.get('inventory')?.items?.length));

// ---------------------------------------------------------------- entries / coverage
const contentLabels = tabs.map((t) => t.label).filter((l) => l !== 'search' && l !== 'inventory' && l !== 'hotbar');
const contentIds = new Set();
const allIds = new Set();
const badIds = [];
const legacyOnlyIds = new Set(items18.filter((r) => !item263ByName.has(r.name)).map((r) => r.id));
const legacyUsed = [];
for (const tab of tabs) {
  for (const e of Array.isArray(tab.items) ? tab.items : []) {
    const id = idOf(e);
    const row = byId.get(id);
    if (!row) { badIds.push(tab.label + ':' + id); continue; }
    allIds.add(id);
    if (contentLabels.includes(tab.label)) contentIds.add(id);
    if (legacyOnlyIds.has(id)) legacyUsed.push(tab.label + ':' + id + ':' + row.name);
  }
}
ok('every creative entry references a real live item id', badIds.length === 0, badIds.slice(0, 8).join(', '));
ok('creative tabs contain no legacy-only item rows (wool, planks, grass, ...)', legacyUsed.length === 0, legacyUsed.slice(0, 8).join(', '));

// Every 26.3 item must be reachable. Air is the one exception: it is in the
// 26.3 item registry (id 0) but vanilla CreativeModeTabs.java never adds air
// to any creative tab, so the check is on the 1,657 non-air items and air is
// reported separately.
const airRow = row263.get('air');
const missingRows = [];
const missingItems = [];
const missingSearch = [];
for (const it of items263) {
  const row = row263.get(it.name);
  if (!row) { missingRows.push(it.name); continue; }
  if (it.name === 'air') continue;
  if (!contentIds.has(row.id)) missingItems.push(it.name + ':' + row.id);
}
ok('every 26.3 item has a live row', missingRows.length === 0, missingRows.slice(0, 8).join(', '));
ok('every non-air 26.3 item appears in at least one creative tab (1,657 items)',
  missingItems.length === 0, missingItems.length + ' missing: ' + missingItems.slice(0, 12).join(', '));
ok('air is not added to a creative tab (vanilla CreativeModeTabs never adds air)',
  !!airRow && !allIds.has(airRow.id), airRow ? ('air id ' + airRow.id + (allIds.has(airRow.id) ? ' is in a tab' : '')) : 'no air row');
ok('creative tabs use the 26.3 stone_stairs row 3463, not legacy row 67',
  allIds.has(row263.get('stone_stairs')?.id) && !allIds.has(67),
  `3463=${allIds.has(row263.get('stone_stairs')?.id)} legacy67=${allIds.has(67)}`);

const searchTab = tabBy.get('search');
const searchItems = Array.isArray(searchTab?.items) ? searchTab.items : [];
const searchIds = new Set(searchItems.map(idOf));
for (const it of items263) {
  if (it.name === 'air') continue;
  const row = row263.get(it.name);
  if (row && !searchIds.has(row.id)) missingSearch.push(it.name + ':' + row.id);
}
ok('creative search contains every non-air 26.3 item row', missingSearch.length === 0,
  missingSearch.length + ' missing: ' + missingSearch.slice(0, 12).join(', '));

// No duplicate stack inside one tab.
const dupes = [];
for (const tab of tabs) {
  const seen = new Set();
  for (const e of Array.isArray(tab.items) ? tab.items : []) {
    const k = keyOf(e);
    if (seen.has(k)) dupes.push(tab.label + ':' + k);
    seen.add(k);
  }
}
ok('no tab contains the same item stack twice', dupes.length === 0, dupes.slice(0, 8).join(', '));

// Search is the deduped union of all tab contents (except itself) in vanilla
// tab order: CreativeModeTabs builds search from every tab's search contents.
{
  const union = [];
  const seen = new Set();
  for (const tab of tabs) {
    if (tab.label === 'search') continue;
    for (const e of Array.isArray(tab.items) ? tab.items : []) {
      const k = keyOf(e);
      if (seen.has(k)) continue;
      seen.add(k);
      union.push(k);
    }
  }
  const got = searchItems.map(keyOf);
  let firstDiff = -1;
  for (let i = 0; i < Math.max(union.length, got.length); i++) {
    if (union[i] !== got[i]) { firstDiff = i; break; }
  }
  ok('creative search is the deduped union of tab items in vanilla tab order',
    firstDiff === -1 && got.length === union.length,
    firstDiff === -1 ? `length ${got.length} != ${union.length}` : `index ${firstDiff}: ${got[firstDiff]} != ${union[firstDiff]}`);
}

// Vanilla 26.3 order anchors (the first entries of each category tab).
function prefixCheck(label, names) {
  const tab = tabBy.get(label);
  const wantIds = names.map((n) => row263.get(n)?.id);
  const gotIds = (Array.isArray(tab?.items) ? tab.items : []).slice(0, names.length).map(idOf);
  const same = wantIds.every((id) => id !== undefined) && wantIds.every((id, i) => gotIds[i] === id);
  ok(`creative ${label} starts in vanilla 26.3 order`, same,
    same ? '' : `got ${gotIds.map((id) => byId.get(id)?.name || id).join(',')} want ${names.join(',')}`);
}
prefixCheck('buildingBlocks', [
  'oak_log', 'oak_wood', 'stripped_oak_log', 'stripped_oak_wood', 'oak_planks', 'oak_stairs', 'oak_slab',
  'oak_fence', 'oak_fence_gate', 'oak_door', 'oak_trapdoor', 'oak_pressure_plate', 'oak_button',
]);
prefixCheck('coloredBlocks', [
  'white_wool', 'light_gray_wool', 'gray_wool', 'black_wool', 'brown_wool', 'red_wool', 'orange_wool',
  'yellow_wool', 'lime_wool', 'green_wool', 'cyan_wool', 'light_blue_wool', 'blue_wool', 'purple_wool',
  'magenta_wool', 'pink_wool',
]);
prefixCheck('natural', [
  'grass_block', 'podzol', 'mycelium', 'dirt_path', 'dirt', 'coarse_dirt', 'rooted_dirt', 'farmland',
  'mud', 'clay', 'gravel', 'sand', 'sandstone', 'red_sand', 'red_sandstone', 'ice',
]);
prefixCheck('functional', ['torch', 'soul_torch', 'copper_torch', 'redstone_torch', 'lantern', 'soul_lantern']);
prefixCheck('redstone', ['redstone', 'redstone_torch', 'redstone_block', 'repeater', 'comparator', 'target']);
prefixCheck('tools', [
  'wooden_shovel', 'wooden_pickaxe', 'wooden_axe', 'wooden_hoe', 'stone_shovel', 'stone_pickaxe',
  'stone_axe', 'stone_hoe', 'copper_shovel', 'copper_pickaxe', 'copper_axe', 'copper_hoe',
  'iron_shovel', 'iron_pickaxe', 'iron_axe', 'iron_hoe', 'golden_shovel', 'golden_pickaxe',
  'golden_axe', 'golden_hoe', 'diamond_shovel', 'diamond_pickaxe', 'diamond_axe', 'diamond_hoe',
  'netherite_shovel', 'netherite_pickaxe', 'netherite_axe', 'netherite_hoe',
]);
prefixCheck('combat', [
  'wooden_sword', 'stone_sword', 'copper_sword', 'iron_sword', 'golden_sword', 'diamond_sword',
  'netherite_sword', 'wooden_spear', 'stone_spear', 'copper_spear', 'iron_spear', 'golden_spear',
  'diamond_spear', 'netherite_spear',
]);
prefixCheck('foodAndDrink', [
  'apple', 'golden_apple', 'enchanted_golden_apple', 'melon_slice', 'sweet_berries', 'glow_berries',
  'chorus_fruit', 'carrot', 'golden_carrot', 'potato', 'baked_potato', 'poisonous_potato',
]);
prefixCheck('ingredients', [
  'coal', 'charcoal', 'emerald', 'lapis_lazuli', 'amethyst_shard', 'quartz', 'raw_copper', 'raw_iron',
  'raw_gold', 'diamond', 'ancient_debris', 'copper_nugget', 'iron_nugget', 'gold_nugget', 'copper_ingot',
  'iron_ingot', 'gold_ingot', 'netherite_scrap', 'netherite_ingot', 'stick',
]);
prefixCheck('spawnEggs', [
  'spawner', 'trial_spawner', 'creaking_heart', 'chicken_spawn_egg', 'cow_spawn_egg', 'pig_spawn_egg',
  'sheep_spawn_egg', 'camel_spawn_egg', 'donkey_spawn_egg', 'horse_spawn_egg',
]);
prefixCheck('op', [
  'command_block', 'chain_command_block', 'repeating_command_block', 'command_block_minecart', 'jigsaw',
  'structure_block', 'structure_void', 'barrier', 'debug_stick', 'test_instance_block',
]);

// Fixed items from the audit: each must sit in its vanilla 26.3 tab and be in
// search. (filled_map and written_book are not in vanilla 26.3 creative tabs,
// so they are checked only by the coverage checks above.)
const FIXED_TABS = {
  nether_gold_ore: ['natural'],
  ancient_debris: ['natural', 'ingredients'],
  stripped_oak_log: ['buildingBlocks'],
  stripped_spruce_log: ['buildingBlocks'],
  stripped_birch_log: ['buildingBlocks'],
  stripped_jungle_log: ['buildingBlocks'],
  stripped_acacia_log: ['buildingBlocks'],
  stripped_dark_oak_log: ['buildingBlocks'],
  prismarine_slab: ['buildingBlocks'],
  prismarine_stairs: ['buildingBlocks'],
  smooth_stone: ['buildingBlocks'],
  smooth_quartz: ['buildingBlocks'],
  smooth_sandstone: ['buildingBlocks'],
  smooth_red_sandstone: ['buildingBlocks'],
  farmland: ['natural'],
  basalt: ['buildingBlocks', 'natural'],
  brown_mushroom_block: ['natural'],
  red_mushroom_block: ['natural'],
  dragon_egg: ['functional'],
  command_block: ['op'],
  barrier: ['op'],
  conduit: ['functional'],
  netherite_ingot: ['ingredients'],
  netherite_scrap: ['ingredients'],
  dragon_breath: ['ingredients'],
  spectral_arrow: ['combat'],
  tipped_arrow: ['combat'],
  lingering_potion: ['foodAndDrink'],
  smoker: ['functional'],
  blast_furnace: ['functional'],
  blackstone: ['buildingBlocks', 'natural'],
};
{
  const wrong = [];
  for (const [name, wantTabs] of Object.entries(FIXED_TABS)) {
    const row = row263.get(name);
    if (!row) { wrong.push(name + ': no row'); continue; }
    for (const label of wantTabs) {
      if (!(tabBy.get(label)?.items || []).some((e) => idOf(e) === row.id)) wrong.push(`${name} not in ${label}`);
    }
    if (!searchIds.has(row.id)) wrong.push(`${name} not in search`);
  }
  ok('fixed audit items are in their vanilla 26.3 tabs and in search', wrong.length === 0, wrong.slice(0, 10).join(', '));
}

// ---------------------------------------------------------------- CreativeScreen search
function makeGame() {
  const gui = {
    width: 512, height: 346, scale: 2,
    rect() {}, blit() {}, worldBackground() {}, tooltip() {}, pushMatrix() {}, popMatrix() {}, translate() {},
    text() {}, textWidth(s) { return String(s).length * 6; },
    font: { width(s) { return String(s).length * 6; }, trimToWidth(s, w) { return String(s).slice(0, Math.floor((w || 0) / 6)); } },
  };
  const sent = [];
  const game = {
    gui,
    assets: {
      data: { creative },
      // Mirror the real 26.3 en_us item/block names so the language fallback is
      // exercised for rows whose items.json displayName is still a 1.8 name.
      translate: (k) => {
        const m = /^(?:item|block)\.minecraft\.(.+)$/.exec(String(k || ''));
        return (m && item263ByName.get(m[1])?.displayName) || String(k || '');
      },
    },
    items: {
      maxStack: (id) => (byId.get(id)?.stackSize || 64),
      maxDurability: () => 0,
      def: (id) => byId.get(id) || null,
      name: (id) => byId.get(id)?.name || '',
      displayName: (stack) => {
        const r = stack && byId.get(stack.id);
        return r ? (r.displayName || r.name) : 'Unknown';
      },
      tooltip: (stack) => [game.items.displayName(stack)],
    },
    itemRenderer: { drawItem() {} },
    entityRenderer: { drawPlayerInGui() {} },
    player: { creative: true },
    effects: new Set(),
    heldSlot: 0,
    inWorld: false,
    settings: { keys: { ...DEFAULT_KEYS }, advancedItemTooltips: false, touchscreen: true },
    sound: { playUi() {} },
    touch: { active: true },
    touchMode() { return true; },
    sent,
    send(p) { sent.push(p); },
    sendCreativeSlot(slot, item) { sent.push({ creativeSlot: slot, item }); },
    screens: { current: null, _mouse: () => [0, 0] },
  };
  game.inventory = new Inventory(game);
  return game;
}

{
  const game = makeGame();
  const screen = new CreativeScreen(game);
  screen.init();
  const searchIndex = tabs.findIndex((t) => t.label === 'search');
  screen.setTab(searchIndex);
  ok('CreativeScreen selects the vanilla search tab',
    screen.tab === searchIndex && tabs[screen.tab]?.label === 'search',
    `tab=${screen.tab} label=${tabs[screen.tab]?.label}`);
  const doSearch = (q) => {
    screen.search.text = q;
    screen.filter();
    return screen.list;
  };
  const badDisplay = [], badName = [], badId = [];
  for (const it of items263) {
    if (it.name === 'air') continue;
    const row = row263.get(it.name);
    if (!row) continue;
    const dn = it.displayName || row.displayName || it.name.replace(/_/g, ' ');
    if (!doSearch(dn).some((s) => s.id === row.id)) badDisplay.push(`${it.name} (${dn})`);
    if (row.displayName && !doSearch(row.displayName).some((s) => s.id === row.id)) badDisplay.push(`${it.name} legacy (${row.displayName})`);
    if (!doSearch(row.name).some((s) => s.id === row.id)) badName.push(row.name);
    if (!doSearch(String(row.id)).some((s) => s.id === row.id)) badId.push(`${row.name}:${row.id}`);
  }
  ok('creative search finds every non-air 26.3 item by official 26.3 and legacy display names', badDisplay.length === 0,
    badDisplay.length + ' failed: ' + badDisplay.slice(0, 10).join(', '));
  ok('creative search finds every non-air 26.3 item by internal name (fallback)', badName.length === 0,
    badName.length + ' failed: ' + badName.slice(0, 10).join(', '));
  ok('creative search finds every non-air 26.3 item by numeric id (fallback)', badId.length === 0,
    badId.length + ' failed: ' + badId.slice(0, 10).join(', '));
  // Explicit fixed-name checks through the search field.
  ok('search for nether_gold_ore finds Nether Gold Ore', doSearch('nether_gold_ore').some((s) => s.id === row263.get('nether_gold_ore')?.id));
  ok('search for "Stripped Oak Log" finds stripped_oak_log', doSearch('Stripped Oak Log').some((s) => s.id === row263.get('stripped_oak_log')?.id));
}

// ---------------------------------------------------------------- touch tab bar, grid tap, scroll, pick + place
function makeServer() {
  const s = Object.create(LocalServer.prototype);
  s.generator = '263';
  s.seed = '1'; s.dim = 0; s.dims = 0; s.tickN = 1; s.chunkVer = 0;
  s.chunks = new Map(); s.edits = new Map(); s._editsCache = new Map();
  s.fastKeys = new Set(); s.dirtyChunks = new Set();
  s.waterlogged = new Map(); s.stairShape = new Map(); s.disp = new Map(); s.carts = new Map();
  s.blocks = blocks18; s.itemsData = items18;
  s.gameMode = 1; s.difficulty = 0; s.health = 20; s.food = 20; s.sat = 5; s.fx = new Map();
  s.rules = { doTileDrops: true, randomTickSpeed: 3 };
  const itemsById = new Map(items18.map((r) => [r.id, r]));
  s.game = {
    username: 'Test', heldSlot: 0, gameMode: 1, player: { invulnerable: true },
    assets: { itemsById, itemsByName: new Map(items18.map((r) => [r.name, r])), data: {} },
  };
  s.pos = { x: 2.5, y: 64, z: 2.5, yaw: 0, pitch: 0 };
  s.sinv = { main: new Array(36).fill(null), armor: new Array(4).fill(null), craft: new Array(4).fill(null), cursor: null };
  s.sent = []; s.send = (p) => s.sent.push(p);
  s.drops = new Map(); s.nextEid = 1000;
  s.spawnDrop = (x, y, z, it) => { const id = s.nextEid++; s.drops.set(id, { x, y, z, item: { ...it } }); return id; };
  s.spawnXp = () => {}; s.markDirty = () => {}; s.markChunkDirty = () => {}; s.syncInventory = () => {};
  s.stat = () => {}; s.achUnlock = () => {}; s.addExhaustion = () => {}; s.noHarm = () => true;
  s.isCreative = () => s.gameMode === 1;
  s.checkGravity = () => {}; s.observerTrip = () => {}; s.notifyRS = () => {};
  s.adjFluid = () => {}; s.adjFireGrow = () => {}; s.schedGrow = () => {};
  s.trySpongeAbsorb = () => {}; s.tryPowderHarden = () => {};
  s.popPaintings = () => {}; s.popFrames = () => {}; s.bedPairClear = () => {};
  s.isOpaqueCube = () => true;
  s.mod = { loot: new Map() };
  s._gcv = -1;
  s.getChunk = (cx, cz) => {
    const k = s.dim + ':' + cx + ',' + cz;
    let c = s.chunks.get(k);
    if (c) return c;
    c = {
      sections263: new Array(24).fill(null), biomes: new Uint8Array(256).fill(41),
      biomes263: new Uint8Array(1536).fill(41), minY: -64, height: 384,
      stateFormat: 'mc263', x: cx, z: cz, d: s.dim, lastUse: s.tickN, ver: 1,
    };
    s.chunks.set(k, c); s.chunkVer++;
    return c;
  };
  return s;
}

{
  const game = makeGame();
  const screen = new CreativeScreen(game);
  screen.init();
  const rectOf = (i) => {
    const t = tabs[i];
    if (!t) return null;
    const col = t.column, right = !!t.right, top = !!t.top;
    const x = screen.guiLeft + (right ? screen.xSize - 27 * (7 - col) + 1 : 27 * col);
    const y = top ? screen.guiTop - 28 : screen.guiTop + screen.ySize - 4;
    return { x, y };
  };
  const tapTab = (label) => {
    const i = tabs.findIndex((t) => t.label === label);
    const r = rectOf(i);
    if (!r) return false;
    return screen.mouseDown(r.x + 13, r.y + 16, 0, {});
  };
  // Touch goes through ScreenManager.onMouse -> screen.mouseDown, so a tap is
  // one mouseDown with no mouseUp needed for tabs or grid items.
  ok('tapping the top Natural Blocks tab selects it', tapTab('natural') === true && tabs[screen.tab]?.label === 'natural',
    `tab=${screen.tab} label=${tabs[screen.tab]?.label}`);
  ok('tapping the bottom right-aligned Operator Utilities tab selects it',
    tapTab('op') === true && tabs[screen.tab]?.label === 'op', `tab=${screen.tab} label=${tabs[screen.tab]?.label}`);
  ok('tapping the bottom right-aligned Survival Inventory tab selects it',
    tapTab('inventory') === true && tabs[screen.tab]?.label === 'inventory', `tab=${screen.tab} label=${tabs[screen.tab]?.label}`);
  ok('tapping the top-left Building Blocks tab selects it',
    tapTab('buildingBlocks') === true && tabs[screen.tab]?.label === 'buildingBlocks', `tab=${screen.tab} label=${tabs[screen.tab]?.label}`);

  // Grid tap picks the fixed stripped_oak_log (3rd item in vanilla order).
  const target = row263.get('stripped_oak_log');
  const idx = screen.list.findIndex((s) => s.id === (target && target.id) && s.damage === 0);
  ok('stripped_oak_log is in the Building Blocks grid', idx >= 0, `idx=${idx}`);
  let picked = null;
  if (idx >= 0) {
    const col = idx % 9, row = Math.floor(idx / 9);
    const gx = screen.guiLeft + 9 + col * 18 + 8, gy = screen.guiTop + 18 + row * 18 + 8;
    ok('tapping a creative grid item picks it up', screen.mouseDown(gx, gy, 0, {}) === true &&
      game.inventory.cursor && game.inventory.cursor.id === target.id,
      JSON.stringify(game.inventory.cursor));
    // Tap the first hotbar slot to move the cursor stack into the hotbar.
    const hot = screen.slotPos.find(([slot]) => slot === 36);
    ok('the creative screen has a hotbar slot', !!hot);
    if (hot) screen.mouseDown(screen.guiLeft + hot[1] + 8, screen.guiTop + hot[2] + 8, 0, {});
    picked = game.inventory.main[0];
    ok('tapping a hotbar slot moves the creative item into the hotbar',
      game.inventory.cursor === null && !!picked && picked.id === target.id,
      JSON.stringify(picked));
    ok('the creative hotbar move is sent to the server', game.sent.some((p) => p && p.creativeSlot === 36 && p.item && p.item.id === target.id),
      JSON.stringify(game.sent.slice(-3)));
  } else {
    ok('tapping a creative grid item picks it up', false, 'stripped_oak_log is not in the grid');
    ok('the creative screen has a hotbar slot', false, 'no grid item');
    ok('tapping a hotbar slot moves the creative item into the hotbar', false, 'no grid item');
    ok('the creative hotbar move is sent to the server', false, 'no grid item');
  }

  // Touch scroll: mouse wheel and the scrollbar track both move the grid.
  // Building Blocks is the usual scrollable tab; if a trimmed test fixture
  // has fewer than 46 items there, pick any category tab that does scroll.
  if (screen.maxScrollRows() === 0) {
    const scrollLabel = contentLabels.find((l) => (tabBy.get(l)?.items || []).length > 45);
    if (scrollLabel) tapTab(scrollLabel);
  }
  ok('a creative category tab is scrollable', screen.maxScrollRows() > 0, String(screen.maxScrollRows()));
  const before = screen.scroll;
  screen.wheel(1);
  ok('touch wheel scrolls the creative grid', screen.scroll > before, `${before} -> ${screen.scroll}`);
  const sx = screen.guiLeft + 181, sy0 = screen.guiTop + 30, sy1 = screen.guiTop + 110;
  screen.scroll = 0;
  ok('touching the creative scrollbar starts a drag', screen.mouseDown(sx, sy0, 0, {}) === true);
  screen.mouseMove(sx, sy1);
  const dragged = screen.scroll;
  screen.mouseUp();
  ok('dragging the creative scrollbar changes the scroll', dragged > 0 && screen.isScrolling === false, String(dragged));
  const firstVisible = screen.gridItemAt(screen.guiLeft + 9 + 8, screen.guiTop + 18 + 8);
  ok('the scrolled creative grid starts on a later row',
    firstVisible && firstVisible.item && firstVisible.idx === Math.round(dragged * screen.maxScrollRows()) * 9,
    JSON.stringify({ idx: firstVisible?.idx, scroll: dragged }));

  // Place the picked stripped_oak_log through the real server path.
  if (picked) {
    const s = makeServer();
    const c = s.getChunk(0, 0);
    s.rawSet263(c, 0, 63, 0, defaultState263('stone'));
    s.sinv.main[0] = { id: picked.id, count: 1, damage: picked.damage || 0, nbt: picked.nbt || null };
    s.game.heldSlot = 0;
    s.onPlace({ location: { x: 0, y: 63, z: 0 }, face: 1, cy: 8, item: null });
    const placed = s.nativeBlock263At(0, 64, 0);
    ok('placing the tapped stripped_oak_log writes a native stripped_oak_log block',
      !!placed && placed.name === 'stripped_oak_log' && placed.air !== true, JSON.stringify(placed));
    ok('creative placement keeps the held stack (creative does not consume it)',
      !!s.sinv.main[0] && s.sinv.main[0].id === target.id && s.sinv.main[0].count === 1,
      JSON.stringify(s.sinv.main[0]));
    const expectedState = stateWith263('stripped_oak_log', { axis: 'y' });
    ok('the placed stripped_oak_log uses the native 26.3 state',
      !!placed && placed.state === expectedState, `${placed?.state} != ${expectedState}`);
    // Row 2434 (nether_gold_ore) used to place the wrong block through the
    // old id-2100 fallback; the name-based mapping must keep it correct.
    const ngoRow = row263.get('nether_gold_ore');
    const s2 = makeServer();
    const c2 = s2.getChunk(0, 0);
    s2.rawSet263(c2, 0, 63, 0, defaultState263('stone'));
    s2.sinv.main[0] = { id: ngoRow.id, count: 1, damage: 0, nbt: null };
    s2.game.heldSlot = 0;
    s2.onPlace({ location: { x: 0, y: 63, z: 0 }, face: 1, cy: 8, item: null });
    const placedNgo = s2.nativeBlock263At(0, 64, 0);
    ok('placing the fixed nether_gold_ore row writes a native nether_gold_ore block',
      !!placedNgo && placedNgo.name === 'nether_gold_ore' && placedNgo.air !== true, JSON.stringify(placedNgo));
    ok('creative placement keeps the held nether_gold_ore stack',
      !!s2.sinv.main[0] && s2.sinv.main[0].id === ngoRow.id && s2.sinv.main[0].count === 1,
      JSON.stringify(s2.sinv.main[0]));
  } else {
    ok('placing the tapped stripped_oak_log writes a native stripped_oak_log block', false, 'nothing was picked');
    ok('creative placement keeps the held stack (creative does not consume it)', false, 'nothing was picked');
    ok('the placed stripped_oak_log uses the native 26.3 state', false, 'nothing was picked');
  }
}

// ---------------------------------------------------------------- existing creative/touch tests
for (const testFile of ['tests/test-recipe-book.mjs', 'tests/test-touch.mjs']) {
  const r = spawnSync(process.execPath, [testFile], { cwd: root, encoding: 'utf8', timeout: 180000 });
  ok(`${testFile} still passes`, r.status === 0, (r.stderr || r.stdout || '').slice(-500));
}

if (fails) {
  console.error(`\ncreative263-tabs: ${checks - fails} passed, ${fails} failed`);
  for (const f of failures) console.error('FAIL ' + f);
  process.exit(1);
}
console.log(`\ncreative263-tabs: ${checks} passed, 0 failed`);
