// Enrich the frozen legacy item rows (rows without itemId263) with the real
// 26.3 item name and official 26.3 display names.
//
// The legacy rows keep their 1.8 numeric ids and their 1.8 `name` so old
// saves, legacy id mapping and the legacy code paths stay unchanged. This
// tool only adds presentation data:
//   * `name263` on every legacy row: the bare 26.3 item name that the row
//     maps to for metadata 0 (from the canonical mapping in ids263.js);
//   * `name263` on every variation: the bare 26.3 item name for that
//     metadata value;
//   * `displayName` and `variations[].displayName` from the official 26.3
//     lang file (`item.minecraft.<name>`, else `block.minecraft.<name>`).
//
// Rows whose 1.8 form has no exact 26.3 item (technical blocks, the generic
// spawn egg) map to the closest real 26.3 item; see CLOSEST below.
//
// Sources already in the repo:
//   app/data/items.json, mc263-items.json, mc263-blocks.json,
//   mc263-entities.json, mc263-item-defaults.json, blocks.json
//   app/js/world/ids263.js (real id/meta -> 26.3 name mapping)
//   app/assets/minecraft/lang/en_us.json.gz
//
// Run: node tools/enrich-legacy-items263.mjs
//      node tools/enrich-legacy-items263.mjs --check   (validate without writing)
// Optional: --in <file> --out <file> to work on a copy.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { initIds263, itemName263 } from '../app/js/world/ids263.js';
import { initItemDefaults263 } from '../app/js/world/itemDefaults263.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const readJson = (p) => JSON.parse(fs.readFileSync(path.join(ROOT, p), 'utf8'));
const argVal = (flag) => {
  const i = process.argv.indexOf(flag);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : null;
};
const checkOnly = process.argv.includes('--check');
const inArg = argVal('--in');
const outArg = argVal('--out');
const inFile = inArg ? path.resolve(ROOT, inArg) : path.join(ROOT, 'app/data/items.json');
const outFile = outArg ? path.resolve(ROOT, outArg) : path.join(ROOT, 'app/data/items.json');

const items = JSON.parse(fs.readFileSync(inFile, 'utf8'));
const items263 = readJson('app/data/mc263-items.json');
const names263 = new Set(items263.items.map((it) => it.name));
const lang = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(ROOT, 'app/assets/minecraft/lang/en_us.json.gz'))).toString('utf8'));

initItemDefaults263(readJson('app/data/mc263-item-defaults.json'));
initIds263({
  blocks263: readJson('app/data/mc263-blocks.json'),
  items263,
  entities263: readJson('app/data/mc263-entities.json'),
  blocks18: readJson('app/data/blocks.json'),
  items18: items,
});

const bare = (s) => String(s || '').replace(/^minecraft:/, '');
const langName = (name) => lang['item.minecraft.' + name] ?? lang['block.minecraft.' + name] ?? null;

// Legacy rows with no exact 26.3 item equivalent: closest real 26.3 item.
// Reported in NOTES.md.
const CLOSEST = new Map([
  [2309, 'end_stone_bricks'],   // end_gateway: technical block item; no 26.3 item
  [2310, 'ice'],                // frosted_ice: technical block; no 26.3 item
  [2306, 'purpur_slab'],        // double_purpur_slab: double-slab technical item
  [2382, 'prismarine_slab'],    // double_prismarine_slab: double-slab technical item
  [2353, 'kelp'],               // kelp_plant: upper kelp block; 26.3 has only kelp
  [2355, 'seagrass'],           // tall_seagrass: upper seagrass block
  [383, 'pig_spawn_egg'],       // spawn_egg: generic egg; meta 0 and unmatched metas
]);

function mappedName(id, meta) {
  const name = bare(itemName263(id, meta));
  if (!names263.has(name)) throw new Error(`legacy item ${id}:${meta} maps to unknown 26.3 item ${name}`);
  return name;
}

const stats = {
  rows: items.length,
  legacyRows: 0,
  name263Added: 0,
  name263Changed: 0,
  displayNameChanged: 0,
  variations: 0,
  variationName263Added: 0,
  variationName263Changed: 0,
  variationDisplayChanged: 0,
};
const closestSeen = new Map();
const out = [];

for (const row of items) {
  if (!row || row.itemId263 !== undefined) { out.push(row); continue; }
  stats.legacyRows++;
  const name263 = mappedName(row.id, 0);
  const displayName = langName(name263);
  if (!displayName) throw new Error(`no 26.3 lang name for ${name263} (legacy item ${row.id})`);
  if (CLOSEST.has(row.id)) {
    const want = CLOSEST.get(row.id);
    if (name263 !== want) throw new Error(`closest mapping mismatch for ${row.id} ${row.name}: ${name263} != ${want}`);
    closestSeen.set(row.id, `${row.name} (${row.id}) -> ${name263}: ${langName(name263)}`);
  }

  const next = {};
  for (const k of Object.keys(row)) {
    if (k === 'name263') continue;
    if (k === 'displayName') {
      if (row.displayName !== displayName) stats.displayNameChanged++;
      next.displayName = displayName;
    } else if (k === 'name') {
      next.name = row.name;
      if (row.name263 === undefined) stats.name263Added++;
      else if (row.name263 !== name263) stats.name263Changed++;
      next.name263 = name263;
    } else if (k === 'variations' && Array.isArray(row.variations)) {
      next.variations = row.variations.map((v) => {
        stats.variations++;
        const meta = v.metadata | 0;
        const vn = mappedName(row.id, meta);
        const vd = langName(vn);
        if (!vd) throw new Error(`no 26.3 lang name for ${vn} (legacy item ${row.id}:${meta})`);
        if (v.name263 === undefined) stats.variationName263Added++;
        else if (v.name263 !== vn) stats.variationName263Changed++;
        if (v.displayName !== vd) stats.variationDisplayChanged++;
        return { metadata: v.metadata, displayName: vd, name263: vn };
      });
    } else {
      next[k] = row[k];
    }
  }
  out.push(next);
}

const before = JSON.stringify(items);
const after = JSON.stringify(out);
stats.changed = before !== after;
stats.closest = [...closestSeen.values()];

if (checkOnly) {
  console.log(JSON.stringify({ mode: 'check', ...stats }, null, 1));
  if (stats.changed) {
    console.error('legacy items: app/data/items.json is out of date; run node tools/enrich-legacy-items263.mjs');
    process.exit(1);
  }
} else {
  if (stats.changed || outFile !== inFile) fs.writeFileSync(outFile, after);
  console.log(JSON.stringify({ mode: 'write', out: path.relative(ROOT, outFile), ...stats }, null, 1));
}
