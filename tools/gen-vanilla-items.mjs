// Generate app/js/modules/vanilla-items.js from app/data/items.json.
// The Fabric converter uses this table for vanilla item tags: the game's own
// item table, nothing downloaded.
import { readFileSync, writeFileSync } from 'node:fs';

const items = JSON.parse(readFileSync(new URL('../app/data/items.json', import.meta.url), 'utf8'));
const table = {};
for (const it of items) {
  if (!it || typeof it.name !== 'string' || !Number.isInteger(it.id)) continue;
  if (it.id <= 0) continue;
  if (!(it.name in table)) table[it.name] = it.id;
}
const names = Object.keys(table).sort();
const lines = [];
lines.push('// vanilla-items.js — GENERATED from app/data/items.json by');
lines.push('// tools/gen-vanilla-items.mjs. Do not edit by hand.');
lines.push('//');
lines.push('// name -> numeric item id in this game, used to build vanilla item tags');
lines.push('// for the Fabric converter. No Mojang bytes; this is the game\'s own table.');
lines.push('export const ITEM_TABLE = {');
for (let i = 0; i < names.length; i += 6) {
  lines.push('  ' + names.slice(i, i + 6).map((n) => JSON.stringify(n) + ': ' + table[n]).join(', ') + ',');
}
lines.push('};');
lines.push('');
lines.push('export const ITEM_COUNT = ' + names.length + ';');
lines.push('');
lines.push('export default { ITEM_TABLE, ITEM_COUNT };');
writeFileSync(new URL('../app/js/modules/vanilla-items.js', import.meta.url), lines.join('\n'));
console.log('wrote app/js/modules/vanilla-items.js with ' + names.length + ' item names');
