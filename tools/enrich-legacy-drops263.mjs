// Attach the real 26.3 block loot rules to every legacy block row (ids 0..342).
//
// Each legacy row in app/data/blocks.json keeps its old 1.8 `drops` array
// untouched and gains `drops263`: an object keyed by the bare 26.3 block name
// that the row's 16 metadata values map to (via app/js/lib/blocktable263.js).
// Each value is the compact loot rule set compiled from the official 26.3
// block loot table in app/data/loot263.json by the same compiler that builds
// the new 26.3 rows' `drops`:
//
//   { drops: [...], noDrop: bool, dropSelf: bool, silkSelf: bool }
//
// Wall variants share the standing block's loot table in real 26.3 (the jar
// ships oak_sign.json, brain_coral_fan.json, ...; oak_wall_sign and
// *_coral_wall_fan use the standing table). When a mapped 26.3 name has no own
// table, the standing alias table is compiled under the mapped name so the
// server lookup by mapped name still works. A mapped 26.3 block with no table
// and no standing alias gets an empty rule set (`noDrop: true`), so it drops
// nothing like the real 26.3 block.
//
// Usage:
//   node tools/enrich-legacy-drops263.mjs            # rewrite app/data/blocks.json
//   node tools/enrich-legacy-drops263.mjs --check    # verify, exit 1 on diff
//   node tools/enrich-legacy-drops263.mjs --out FILE # write a validated copy
//
// Run after tools/build-blocktable263.mjs and tools/loot-compact263.mjs.
// Idempotent: an existing drops263 is rebuilt from the row's mapped names.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { compactDrops } from './loot-compact263.mjs';
import { blockStateFor } from '../app/js/lib/blocktable263.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BLOCKS_FILE = path.join(ROOT, 'app/data/blocks.json');
const LOOT_FILE = path.join(ROOT, 'app/data/loot263.json');

const args = process.argv.slice(2);
let checkMode = false;
let outFile = null;
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === '--check') checkMode = true;
  else if (a === '--out') {
    outFile = args[++i];
    if (!outFile) {
      console.error('--out needs a file path');
      process.exit(2);
    }
  } else if (a.startsWith('--out=')) outFile = a.slice('--out='.length);
  else if (a === '--help' || a === '-h') {
    console.log('usage: node tools/enrich-legacy-drops263.mjs [--check] [--out FILE]');
    process.exit(0);
  } else {
    console.error('unknown argument: ' + a);
    process.exit(2);
  }
}

const bare = (name) => String(name || '').replace(/^minecraft:/, '');
const NO_TABLE = () => ({ drops: [], noDrop: true, dropSelf: false, silkSelf: false });

// Real 26.3 wall variants share the standing block's loot table. Return the
// standing alias table when the name has no own table, else null.
function standingAliasName(name) {
  if (/_wall_sign$/.test(name)) return name.replace(/_wall_sign$/, '_sign');
  if (/_wall_banner$/.test(name)) return name.replace(/_wall_banner$/, '_banner');
  if (/_wall_head$/.test(name)) return name.replace(/_wall_head$/, '_head');
  if (/_wall_skull$/.test(name)) return name.replace(/_wall_skull$/, '_skull');
  if (/_coral_wall_fan$/.test(name)) return name.replace(/_coral_wall_fan$/, '_coral_fan');
  return null;
}

function sharedTableFor(name, tables) {
  if (tables[name]) return { alias: null, table: tables[name] };
  const alias = standingAliasName(name);
  if (alias && tables[alias]) return { alias, table: tables[alias] };
  return { alias: null, table: null };
}

function compactEntry(blockName, table) {
  if (!table) return NO_TABLE();
  const c = compactDrops(blockName, table) || {};
  return {
    drops: Array.isArray(c.drops) ? c.drops : [],
    noDrop: !!c.noDrop,
    dropSelf: !!c.dropSelf,
    silkSelf: !!c.silkSelf,
  };
}

// Build the deterministic drops263 object for one legacy row.
function drops263For(row, tables, problems) {
  const names = new Set();
  for (let meta = 0; meta < 16; meta++) {
    const st = blockStateFor(row.id, meta);
    if (!st || !st.name) {
      problems.push(`legacy row ${row.id} (${row.name}) meta ${meta} has no 26.3 state`);
      continue;
    }
    names.add(bare(st.name));
  }
  const out = {};
  for (const name of [...names].sort()) out[name] = compactEntry(name, sharedTableFor(name, tables).table);
  return out;
}

// Insert drops263 directly after drops; keep every other field in place.
function withDrops263(row, drops263) {
  const out = {};
  let inserted = false;
  for (const [k, v] of Object.entries(row)) {
    if (k === 'drops263') continue;
    out[k] = v;
    if (k === 'drops') {
      out.drops263 = drops263;
      inserted = true;
    }
  }
  if (!inserted) out.drops263 = drops263;
  return out;
}

function shortEntry(v) {
  if (!v || typeof v !== 'object') return String(v);
  const r = v.drops && Array.isArray(v.drops) ? v.drops.length : '?';
  return `{rules:${r},noDrop:${v.noDrop},dropSelf:${v.dropSelf},silkSelf:${v.silkSelf}}`;
}

function diffRows(rows, expected, limit = 20) {
  const diffs = [];
  const byId = new Map(rows.map((r) => [r.id, r]));
  for (const [id, want] of expected) {
    const row = byId.get(id);
    if (!row) {
      diffs.push(`id ${id}: row missing`);
      continue;
    }
    const have = row.drops263;
    if (!have || typeof have !== 'object' || Array.isArray(have)) {
      diffs.push(`id ${id} (${row.name}): drops263 missing`);
      continue;
    }
    const wantKeys = Object.keys(want);
    const haveKeys = Object.keys(have);
    for (const k of wantKeys) {
      if (!(k in have)) diffs.push(`id ${id} (${row.name}): missing name ${k}`);
      else if (JSON.stringify(have[k]) !== JSON.stringify(want[k])) {
        diffs.push(`id ${id} (${row.name}) ${k}: ${shortEntry(have[k])} != ${shortEntry(want[k])}`);
      }
      if (diffs.length >= limit) return diffs;
    }
    for (const k of haveKeys) {
      if (!(k in want)) diffs.push(`id ${id} (${row.name}): extra name ${k}`);
      if (diffs.length >= limit) return diffs;
    }
    if (wantKeys.join(',') !== haveKeys.join(',')) {
      diffs.push(`id ${id} (${row.name}): key order/content differs`);
      if (diffs.length >= limit) return diffs;
    }
    if (diffs.length >= limit) return diffs;
  }
  return diffs;
}

const rows = JSON.parse(fs.readFileSync(BLOCKS_FILE, 'utf8'));
const loot = JSON.parse(fs.readFileSync(LOOT_FILE, 'utf8'));
const tables = loot.tables || {};
if (!Array.isArray(rows)) {
  console.error('app/data/blocks.json is not an array');
  process.exit(2);
}

const legacy = rows.filter((r) => r && r.name263 === undefined);
const problems = [];
const expected = new Map();
const allNames = new Set();
const noTable = new Set();
const ownTable = new Set();
const sharedTables = {};
const perRowNames = [];
for (const row of legacy) {
  const d263 = drops263For(row, tables, problems);
  expected.set(row.id, d263);
  const keys = Object.keys(d263);
  perRowNames.push([row.id, keys.length]);
  for (const k of keys) {
    allNames.add(k);
    const hit = sharedTableFor(k, tables);
    if (hit.table) {
      if (hit.alias) sharedTables[k] = hit.alias;
      else ownTable.add(k);
    } else noTable.add(k);
  }
}

if (problems.length) {
  console.error('state mapping problems:\n  ' + problems.slice(0, 20).join('\n  '));
  process.exit(1);
}
if (legacy.length !== 341) {
  console.error(`expected 341 legacy rows, found ${legacy.length}`);
  process.exit(1);
}
if (!perRowNames.every(([, n]) => n > 0)) {
  console.error('some legacy rows have no mapped 26.3 names');
  process.exit(1);
}

const outRows = rows.map((r) => (r && r.name263 === undefined ? withDrops263(r, expected.get(r.id)) : r));
const outText = JSON.stringify(outRows);
const noTableList = [...noTable].sort();

console.log(JSON.stringify({
  legacyRows: legacy.length,
  mappedNames: allNames.size,
  namesWithTable: allNames.size - noTable.size,
  namesWithOwnTable: ownTable.size,
  namesWithSharedTable: Object.keys(sharedTables).length,
  sharedTableNames: Object.fromEntries(Object.entries(sharedTables).sort()),
  namesWithoutTable: noTable.size,
  noTableNames: noTableList,
  totalTables: Object.keys(tables).length,
  rows: rows.length,
  bytes: Buffer.byteLength(outText),
  originalBytes: fs.statSync(BLOCKS_FILE).size,
  bytesDelta: Buffer.byteLength(outText) - fs.statSync(BLOCKS_FILE).size,
}, null, 1));

if (checkMode) {
  const diffs = diffRows(rows, expected, 20);
  if (diffs.length) {
    console.error('blocks.json drops263 is out of date:');
    for (const d of diffs) console.error('  ' + d);
    process.exit(1);
  }
  // Also make sure non-legacy rows were not given a stray drops263.
  const stray = rows.filter((r) => r && r.name263 !== undefined && 'drops263' in r);
  if (stray.length) {
    console.error(`stray drops263 on ${stray.length} non-legacy rows: ${stray.slice(0, 8).map((r) => r.id).join(',')}`);
    process.exit(1);
  }
  console.log(`drops263 check OK (${legacy.length} legacy rows, ${allNames.size} mapped names)`);
  process.exit(0);
}

if (outFile) {
  const dest = path.resolve(process.cwd(), outFile);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, outText);
  console.log('wrote ' + dest);
  process.exit(0);
}

fs.writeFileSync(BLOCKS_FILE, outText);
console.log('wrote ' + BLOCKS_FILE);
