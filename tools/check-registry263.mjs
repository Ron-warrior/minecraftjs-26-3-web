// check-registry263.mjs — 26.3 block/item/entity registry consistency check.
//
//   node tools/check-registry263.mjs [--strict]
//
// Checks that every 26.3 registry table agrees with the others and that the
// legacy->26.3 name tables never emit a block or item that is not in the real
// 26.3 registry. In particular, `mossy_deepslate_bricks` is NOT a 26.3 block
// (the captured registry has cracked_deepslate_bricks, deepslate_bricks,
// deepslate_tiles, cracked_deepslate_tiles; there is no mossy deepslate brick
// block). Nothing may map to it.
//
// Exit code 1 when a structural registry inconsistency is found. Legacy
// 1.8 item names that the live server itemNameOf() table does not yet rename
// to a real 26.3 item are reported as legacy gaps; pass --strict to make
// those gaps fail the check too.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { blockStateFor } from '../app/js/lib/blocktable263.js';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const readJson = (p) => JSON.parse(fs.readFileSync(path.join(ROOT, p), 'utf8'));

export const ABSENT_BLOCK_263 = 'mossy_deepslate_bricks';

// Parse the RENAME table out of the live server itemNameOf() without
// executing the server module (keeps this check fast and worker-safe).
export function serverItemRename() {
  const src = fs.readFileSync(path.join(ROOT, 'app/js/local/server.js'), 'utf8');
  const m = src.match(/const RENAME = \{([\s\S]*?)\};/);
  if (!m) return null;
  return Function('"use strict"; return {' + m[1] + '};')();
}

export function checkRegistry263() {
  const errors = [];
  const warnings = [];
  const facts = {};
  const err = (m) => errors.push(m);
  const warn = (m) => warnings.push(m);

  const blocksFile = readJson('app/data/mc263-blocks.json');
  const states = readJson('app/data/mc263-states.json');
  const itemsFile = readJson('app/data/mc263-items.json');
  const entitiesFile = readJson('app/data/mc263-entities.json');
  const defaultsFile = readJson('app/data/mc263-item-defaults.json');
  const blocks18 = readJson('app/data/blocks.json');
  const items18 = readJson('app/data/items.json');

  const blocks = blocksFile.blocks || [];
  const items = itemsFile.items || [];
  const entities = entitiesFile.entities || [];
  const defaults = defaultsFile.items || [];
  facts.blocks = blocks.length;
  facts.states = states.states;
  facts.items = items.length;
  facts.entities = entities.length;
  facts.itemDefaults = defaults.length;

  // ---- basic table shape --------------------------------------------------
  if (blocks.length !== 1286) err('mc263-blocks: expected 1286 blocks, got ' + blocks.length);
  if (items.length !== 1658) err('mc263-items: expected 1658 items, got ' + items.length);
  if (entities.length !== 161) err('mc263-entities: expected 161 entities, got ' + entities.length);
  if (defaults.length !== 1658) err('mc263-item-defaults: expected 1658 entries, got ' + defaults.length);
  if (states.states !== 35723) err('mc263-states: expected 35723 states, got ' + states.states);

  const blockById = new Map();
  const blockByName = new Map();
  for (const b of blocks) {
    if (!Number.isInteger(b.id) || b.id < 0 || b.id >= 1286) err('bad block id: ' + JSON.stringify(b.id));
    if (blockById.has(b.id)) err('duplicate block id ' + b.id);
    if (blockByName.has(b.name)) err('duplicate block name ' + b.name);
    blockById.set(b.id, b);
    blockByName.set(b.name, b);
  }
  for (let i = 0; i < 1286; i++) if (!blockById.has(i)) err('missing block id ' + i);

  const itemById = new Map();
  const itemByName = new Map();
  for (const it of items) {
    if (!Number.isInteger(it.id) || it.id < 0 || it.id >= items.length) err('bad item id: ' + JSON.stringify(it.id));
    if (itemById.has(it.id)) err('duplicate item id ' + it.id);
    if (itemByName.has(it.name)) err('duplicate item name ' + it.name);
    itemById.set(it.id, it);
    itemByName.set(it.name, it);
  }
  for (let i = 0; i < items.length; i++) if (!itemById.has(i)) err('missing item id ' + i);

  const entityByName = new Map();
  for (const e of entities) {
    if (!Number.isInteger(e.id) || e.id < 0 || e.id >= entities.length) err('bad entity id: ' + JSON.stringify(e.id));
    if (entityByName.has(e.name)) err('duplicate entity name ' + e.name);
    entityByName.set(e.name, e);
  }
  for (let i = 0; i < entities.length; i++) if (!entities.find((e) => e.id === i)) err('missing entity id ' + i);

  // ---- state table <-> block registry ------------------------------------
  const stateBlocks = new Map((states.blocks || []).map((b) => [b[0], b]));
  facts.stateBlocks = stateBlocks.size;
  if (stateBlocks.size !== blocks.length) err('mc263-states block count ' + stateBlocks.size + ' != ' + blocks.length);
  for (const b of blocks) {
    const s = stateBlocks.get(b.name);
    if (!s) { err('block missing from mc263-states: ' + b.name); continue; }
    const [, , defOffset, minState, count] = s;
    if (b.minStateId !== minState) err(`${b.name}: minStateId ${b.minStateId} != states ${minState}`);
    if (b.maxStateId - b.minStateId + 1 !== count) err(`${b.name}: state count ${b.maxStateId - b.minStateId + 1} != states ${count}`);
    if (b.defaultState !== minState + defOffset) err(`${b.name}: defaultState ${b.defaultState} != states ${minState + defOffset}`);
  }
  for (const [name] of stateBlocks) if (!blockByName.has(name)) err('state-table block missing from mc263-blocks: ' + name);

  // ---- item defaults <-> items registry ----------------------------------
  for (let i = 0; i < Math.max(items.length, defaults.length); i++) {
    const it = items[i], d = defaults[i];
    if (!it || !d) continue;
    if (it.name !== d.name) err(`item defaults order mismatch at ${i}: ${it.name} != ${d.name}`);
    if (!d.defaults || typeof d.defaults !== 'object') err('item defaults missing defaults object: ' + d.name);
  }
  // Cross-check block items: every block that has an item keeps a real 26.3
  // item name; 1,129 block items and 157 technical blocks without an item.
  const blockNames = new Set(blocks.map((b) => b.name));
  const itemNames = new Set(items.map((i) => i.name));
  const blockItems = [...blockNames].filter((n) => itemNames.has(n));
  facts.blockItems = blockItems.length;
  facts.nonBlockItems = [...itemNames].filter((n) => !blockNames.has(n)).length;
  if (blockItems.length !== 1129) err('expected 1129 block items, got ' + blockItems.length);

  // ---- blocktable263: every emitted 26.3 block name is real --------------
  const tableNames = new Set();
  const tableBad = [];
  if (typeof blockStateFor !== 'function') {
    err('app/js/lib/blocktable263.js has no blockStateFor');
  } else {
    for (let id = 0; id < 4096; id++) {
      for (let meta = 0; meta < 16; meta++) {
        const e = blockStateFor(id, meta);
        if (!e) continue;
        const name = String(e.name || '').replace(/^minecraft:/, '');
        tableNames.add(name);
        if (!blockByName.has(name)) tableBad.push(`${id}:${meta}=${name}`);
        if (name === ABSENT_BLOCK_263) tableBad.push(`${id}:${meta}=${ABSENT_BLOCK_263}`);
        const props = e.properties || {};
        if (name === 'oak_stairs' && props.facing === undefined) tableBad.push(`${id}:${meta}=oak_stairs missing facing`);
      }
    }
  }
  facts.blocktableNames = tableNames.size;
  for (const t of tableBad.slice(0, 25)) err('blocktable263 emits unknown 26.3 block: ' + t);
  if (tableBad.length > 25) err('blocktable263 has ' + tableBad.length + ' bad state mappings total');
  if (tableNames.has(ABSENT_BLOCK_263)) err('blocktable263 maps a state to ' + ABSENT_BLOCK_263);

  // Every engine id (0..342) in blocks.json must be covered by blocktable263,
  // so a save never falls back to an old name guess.
  for (const b of blocks18) {
    const e = blockStateFor(b.id, 0);
    if (!e) err('blocks.json id ' + b.id + ' (' + b.name + ') has no blocktable263 entry');
  }
  // Legacy post-1.8 blocks (329+) with no 26.3 block name carry a known
  // rename in the table (lit_blast_furnace -> blast_furnace, ...).
  const highBad = [];
  for (const b of blocks18) {
    if (b.id < 329) continue;
    const e = blockStateFor(b.id, 0);
    if (!e) { highBad.push(b.id + ':' + b.name); continue; }
    const n = e.name.replace(/^minecraft:/, '');
    if (!blockByName.has(n) && !itemNames.has(n)) highBad.push(`${b.id}:${b.name}->${n}`);
  }
  facts.highBlocks = blocks18.filter((b) => b.id >= 329).length;
  for (const h of highBad) err('legacy post-1.8 block has no real 26.3 target: ' + h);

  // ---- mossy_deepslate_bricks is not a 26.3 block anywhere ---------------
  if (blockByName.has(ABSENT_BLOCK_263)) err('26.3 blocks unexpectedly contain ' + ABSENT_BLOCK_263);
  if (stateBlocks.has(ABSENT_BLOCK_263)) err('26.3 states unexpectedly contain ' + ABSENT_BLOCK_263);
  if (itemNames.has(ABSENT_BLOCK_263)) err('26.3 items unexpectedly contain ' + ABSENT_BLOCK_263);
  facts.mossyDeepslateBricksAbsent = !blockByName.has(ABSENT_BLOCK_263) && !stateBlocks.has(ABSENT_BLOCK_263) && !itemNames.has(ABSENT_BLOCK_263);
  for (const rel of ['app/data/mc263-blocks.json', 'app/data/mc263-states.json', 'app/data/mc263-items.json',
    'app/js/lib/blocktable263.js', 'app/js/local/gen263.js']) {
    const text = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    if (text.includes(ABSENT_BLOCK_263)) err(rel + ' mentions absent block ' + ABSENT_BLOCK_263);
  }
  // Confirm the deepslate variants 26.3 really has are present.
  for (const n of ['deepslate_bricks', 'cracked_deepslate_bricks', 'deepslate_tiles', 'cracked_deepslate_tiles']) {
    if (!blockByName.has(n)) err('missing real 26.3 block ' + n);
  }

  // ---- legacy item name mapping in server.js itemNameOf ------------------
  const rename = serverItemRename();
  const legacyGaps = [];
  let legacyRows = 0, legacyRowsWithName263 = 0, legacyVariations = 0, legacyVariationsWithName263 = 0;
  if (!rename) {
    err('could not parse RENAME table from app/js/local/server.js itemNameOf()');
  } else {
    for (const [from, to] of Object.entries(rename)) {
      if (from === to) continue;
      if (!itemNames.has(to) && !blockNames.has(to)) err(`server RENAME ${from} -> ${to} is not a 26.3 item/block name`);
    }
    for (const it of items18) {
      if (!it || typeof it.name !== 'string') continue;
      const isLegacy = it.itemId263 === undefined;
      const mapped = isLegacy ? (it.name263 || rename[it.name] || it.name) : it.name;
      if (!itemNames.has(mapped)) legacyGaps.push(`${it.id}:${it.name}->${mapped}`);
      if (!isLegacy) continue;
      // Every legacy row and every declared variation must carry its real
      // 26.3 item name (tools/enrich-legacy-items263.mjs).
      legacyRows++;
      if (typeof it.name263 === 'string' && itemNames.has(it.name263)) legacyRowsWithName263++;
      for (const v of Array.isArray(it.variations) ? it.variations : []) {
        legacyVariations++;
        if (typeof v.name263 === 'string' && itemNames.has(v.name263)) legacyVariationsWithName263++;
      }
    }
  }
  facts.legacyItems = items18.length;
  facts.serverRenameKeys = rename ? Object.keys(rename).length : 0;
  facts.legacyRows = legacyRows;
  facts.legacyRowsWithName263 = legacyRowsWithName263;
  facts.legacyVariations = legacyVariations;
  facts.legacyVariationsWithName263 = legacyVariationsWithName263;
  facts.legacyNameGaps = legacyGaps.length;
  for (const g of legacyGaps.slice(0, 25)) warn('legacy 1.8 item name not mapped to a 26.3 item: ' + g);
  if (legacyGaps.length > 25) warn('... ' + (legacyGaps.length - 25) + ' more legacy item name gaps');

  // ---- docs claims about the absent block are consistent -----------------
  // README/parity must not claim mossy_deepslate_bricks exists, and must keep
  // saying it is absent while the registry lacks it.
  for (const rel of ['README.md', 'docs/parity.md']) {
    const p = path.join(ROOT, rel);
    if (!fs.existsSync(p)) continue;
    const text = fs.readFileSync(p, 'utf8');
    if (!text.includes(ABSENT_BLOCK_263)) warn(rel + ' no longer mentions the absent block ' + ABSENT_BLOCK_263);
  }

  return { ok: errors.length === 0, errors, warnings, facts, legacyGaps };
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) {
  const strict = process.argv.includes('--strict');
  const r = checkRegistry263();
  console.log('26.3 registry check: ' + JSON.stringify(r.facts));
  if (r.errors.length) {
    console.log('ERRORS (' + r.errors.length + '):');
    for (const e of r.errors) console.log('  FAIL ' + e);
  } else {
    console.log('structural checks: 0 errors');
  }
  if (r.warnings.length) {
    console.log('WARNINGS (' + (r.legacyGaps.length || r.warnings.length) + '):');
    for (const w of r.warnings) console.log('  WARN ' + w);
  }
  if (strict && (r.legacyGaps.length || r.facts.legacyRowsWithName263 !== r.facts.legacyRows ||
      r.facts.legacyVariationsWithName263 !== r.facts.legacyVariations)) {
    console.log('FAIL strict: legacy item names do not all map to a real 26.3 item');
  }
  const failed = r.errors.length > 0 || (strict && (r.legacyGaps.length > 0 ||
    r.facts.legacyRowsWithName263 !== r.facts.legacyRows ||
    r.facts.legacyVariationsWithName263 !== r.facts.legacyVariations));
  process.exit(failed ? 1 : 0);
}
