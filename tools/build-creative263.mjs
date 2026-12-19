// build-creative263.mjs — build app/data/creative.json for the vanilla 26.3
// creative inventory from the checked-in vanilla manifest
// (tools/creative263-vanilla.json).
//
// The manifest records the 14 real 26.3 CreativeModeTabs.java tabs in
// registration/display order, their row/column/right alignment and the exact
// ordered item descriptors. This script resolves every 26.3 item name to its
// canonical live row in app/data/items.json (the row carrying itemId263 wins
// when a legacy row shares the name, e.g. stone_stairs 67 vs 3463), expands
// the variant descriptors to live stacks, and computes the search tab as the
// deduped union of all tab search contents in vanilla tab order.
//
// Vanilla 26.3 omits 22 non-air items from every creative tab (petrified oak
// slab, filled_map, the 16 explorer maps, wither/dragon spawn eggs, written
// book and knowledge book). They are appended to the Operator Utilities tab
// here so nothing in the 26.3 item table is missing from the creative
// inventory; air stays out, as in vanilla.
//
// Run from the repo root: node tools/build-creative263.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { potionDamageFor } from '../app/js/game/potionhelper.js';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const read = (p) => JSON.parse(fs.readFileSync(path.join(ROOT, p), 'utf8'));
const write = (p, v) => fs.writeFileSync(path.join(ROOT, p), JSON.stringify(v));

const manifest = read('tools/creative263-vanilla.json');
const items263File = read('app/data/mc263-items.json');
const items263 = items263File.items;
const items18 = read('app/data/items.json');

const official = new Map(items263.map((it) => [it.name, it]));
const rowsByName = new Map();
for (const row of items18) {
  if (!rowsByName.has(row.name)) rowsByName.set(row.name, []);
  rowsByName.get(row.name).push(row);
}

// Canonical live row for an official 26.3 item name.
function liveRow(name) {
  const off = official.get(name);
  const rows = rowsByName.get(name) || [];
  if (!rows.length) throw new Error('no live item row for 26.3 name ' + name);
  const row = (off && rows.find((r) => r.itemId263 === off.id)) ||
    rows.find((r) => r.itemId263 !== undefined) || rows[0];
  if (!row) throw new Error('no canonical live row for 26.3 name ' + name);
  return row;
}
const stackOfName = (name) => [liveRow(name).id, 0, null];

// 26.3 has 46 potions including Luck. The engine's 1.8 damage encoding has no
// Luck slot, so give it the next unused named slot (index 7) rather than
// dropping it or colliding with water.
const LUCK_DAMAGE = 0x2000 | (7 << 7);
function potionDamage(name, splash = false) {
  const d = potionDamageFor(name, splash ? { splash: true } : undefined);
  if (d !== null && d !== undefined) return d;
  const base = LUCK_DAMAGE;
  return splash ? (base | 0x4000) : base;
}

function stackOfDescriptor(desc) {
  if (!desc || typeof desc !== 'object') throw new Error('bad creative descriptor');
  const kind = desc.kind || 'item';
  if (kind === 'item') return stackOfName(desc.name);
  if (kind === 'potion') {
    const potion = String(desc.potion || '').replace(/^minecraft:/, '');
    if (desc.item === 'splash_potion') return [liveRow('potion').id, potionDamage(potion, true), null];
    if (desc.item === 'lingering_potion') return [liveRow('lingering_potion').id, potionDamage(potion, false), null];
    return [liveRow('potion').id, potionDamage(potion, false), null];
  }
  if (kind === 'tipped_arrow') {
    const potion = String(desc.potion || '').replace(/^minecraft:/, '');
    return [liveRow('tipped_arrow').id, potionDamage(potion, false), null];
  }
  if (kind === 'firework') return [liveRow('firework_rocket').id, 0, null];
  if (kind === 'instrument') return [liveRow('goat_horn').id, 0, null];
  if (kind === 'suspicious_stew') return [liveRow('suspicious_stew').id, 0, null];
  if (kind === 'ominous_bottle') return [liveRow('ominous_bottle').id, 0, null];
  if (kind === 'enchanted_book') return [liveRow('enchanted_book').id, 0, null];
  if (kind === 'painting') return [liveRow('painting').id, 0, null];
  if (kind === 'test_block') return [liveRow('test_block').id, 0, null];
  if (kind === 'light') return [liveRow('light').id, 0, null];
  if (kind === 'ominous_banner') return stackOfName(desc.item || 'white_banner');
  throw new Error('unknown creative descriptor kind ' + kind);
}

const stackKey = (s) => s[0] + ':' + s[1] + ':' + (s[2] == null ? '' : JSON.stringify(s[2]));
function pushUnique(out, seen, stack) {
  const k = stackKey(stack);
  if (seen.has(k)) return false;
  seen.add(k);
  out.push(stack);
  return true;
}

// Map an ordered descriptor list to live stacks, deduping identical stacks.
// In Food & Drinks the canonical 26.3 splash_potion row (6261) is inserted
// once right after the splash potion variants (the variants themselves use
// the engine's legacy 373 + 0x4000 encoding).
function mapList(label, list) {
  const out = [];
  const seen = new Set();
  const arr = Array.isArray(list) ? list : [];
  const isSplash = (d) => d && d.kind === 'potion' && d.item === 'splash_potion';
  for (let i = 0; i < arr.length; i++) {
    const desc = arr[i];
    pushUnique(out, seen, stackOfDescriptor(desc));
    if (label === 'foodAndDrink' && isSplash(desc)) {
      const next = arr[i + 1];
      if (!isSplash(next)) pushUnique(out, seen, stackOfName('splash_potion'));
    }
  }
  return out;
}

// Coverage extension: official 26.3 non-air items that vanilla omits from all
// tabs are appended to Operator Utilities in registry order.
const realNames = new Set();
for (const tab of manifest.tabs) {
  if (tab.label === 'search' || tab.label === 'inventory' || tab.label === 'hotbar') continue;
  for (const d of tab.items || []) {
    if (!d) continue;
    if (d.name) realNames.add(d.name);
    if (d.item) realNames.add(d.item);
  }
}
const extras = items263
  .filter((it) => it.name !== 'air' && !realNames.has(it.name))
  .map((it) => it.name);
const coverageMissing = Array.isArray(manifest.coverage && manifest.coverage.notInAnyRealTab)
  ? manifest.coverage.notInAnyRealTab.filter((n) => n !== 'air')
  : [];
const extraNames = [...new Set([...extras, ...coverageMissing])];

const mapped = new Map();
for (const tab of manifest.tabs) {
  if (tab.label === 'search') continue;
  const items = mapList(tab.label, tab.items);
  const searchList = mapList(tab.label, tab.searchItems);
  if (tab.label === 'op') {
    for (const name of extraNames) {
      const s = stackOfName(name);
      const seenItems = new Set(items.map(stackKey));
      const seenSearch = new Set(searchList.map(stackKey));
      pushUnique(items, seenItems, s);
      pushUnique(searchList, seenSearch, s);
    }
  }
  mapped.set(tab.label, { items, searchList });
}

// Search tab: deduped union of every other tab's search contents in display
// order (CreativeModeTabs.SEARCH builds from getSearchTabDisplayItems()).
const searchUnion = [];
{
  const seen = new Set();
  for (const tab of manifest.tabs) {
    if (tab.label === 'search') continue;
    const m = mapped.get(tab.label);
    if (!m) continue;
    for (const s of m.searchList) pushUnique(searchUnion, seen, s);
  }
}

const tabs = manifest.tabs.map((t, index) => {
  const label = t.label;
  const items = label === 'search'
    ? searchUnion.slice()
    : (mapped.get(label)?.items || []);
  const background = String(t.background || 'items') + '.png';
  return {
    index,
    label,
    icon: stackOfName(t.icon),
    background,
    title: t.showTitle !== false,
    scrollbar: t.canScroll !== false,
    column: t.column | 0,
    top: t.row === 'top',
    right: !!t.alignedRight,
    type: t.type || 'category',
    items,
  };
});

const creative = { tabs };
write('app/data/creative.json', creative);

// ---- verify ----------------------------------------------------------------
const errors = [];
const byId = new Map(items18.map((r) => [r.id, r]));
const legacyOnly = new Set(items18.filter((r) => !official.has(r.name)).map((r) => r.id));
const contentLabels = tabs.map((t) => t.label)
  .filter((l) => l !== 'search' && l !== 'inventory' && l !== 'hotbar');
const contentIds = new Set();
const allIds = new Set();
for (const tab of tabs) {
  for (const e of tab.items) {
    if (!byId.has(e[0])) errors.push(`${tab.label}: unknown item id ${e[0]}`);
    allIds.add(e[0]);
    if (contentLabels.includes(tab.label)) contentIds.add(e[0]);
    if (legacyOnly.has(e[0])) errors.push(`${tab.label}: legacy-only row ${e[0]}:${byId.get(e[0]).name}`);
  }
}
const searchTab = tabs.find((t) => t.label === 'search');
const searchIds = new Set(searchTab ? searchTab.items.map((e) => e[0]) : []);
const missingContent = [], missingSearch = [];
for (const it of items263) {
  if (it.name === 'air') continue;
  const row = liveRow(it.name);
  if (!contentIds.has(row.id)) missingContent.push(it.name + ':' + row.id);
  if (!searchIds.has(row.id)) missingSearch.push(it.name + ':' + row.id);
}
if (missingContent.length) errors.push('not in any content tab: ' + missingContent.slice(0, 12).join(', '));
if (missingSearch.length) errors.push('not in search: ' + missingSearch.slice(0, 12).join(', '));
if (allIds.has(liveRow('air').id)) errors.push('air must not be in a creative tab');
if (!allIds.has(liveRow('stone_stairs').id) || allIds.has(67)) errors.push('stone_stairs must use row 3463, not legacy 67');
const wantLabels = ['buildingBlocks', 'coloredBlocks', 'natural', 'functional', 'redstone', 'hotbar', 'search', 'tools', 'combat', 'foodAndDrink', 'ingredients', 'spawnEggs', 'op', 'inventory'];
if (tabs.length !== wantLabels.length || tabs.some((t, i) => t.label !== wantLabels[i])) {
  errors.push('tab order mismatch: ' + tabs.map((t) => t.label).join(','));
}
for (const tab of tabs) {
  const seen = new Set();
  for (const e of tab.items) {
    const k = stackKey(e);
    if (seen.has(k)) errors.push(`${tab.label}: duplicate stack ${k}`);
    seen.add(k);
  }
}
{
  const seen = new Set();
  const union = [];
  for (const tab of tabs) {
    if (tab.label === 'search') continue;
    for (const e of tab.items) pushUnique(union, seen, e);
  }
  if (union.length !== searchTab.items.length || union.some((e, i) => stackKey(e) !== stackKey(searchTab.items[i]))) {
    errors.push('search tab is not the deduped union of tab items in tab order');
  }
}
if (errors.length) {
  console.error(errors.slice(0, 30).join('\n'));
  process.exit(1);
}
console.log(JSON.stringify({
  tabs: tabs.length,
  counts: Object.fromEntries(tabs.map((t) => [t.label, t.items.length])),
  search: searchTab.items.length,
  coverageExtrasAddedToOp: extraNames.length,
  officialNonAirCovered: items263.length - 1,
  checks: 'ok',
}, null, 1));
