#!/usr/bin/env node
// Independent check of app/data/brewing263.json against the 279 raw 26.3
// brewing recipe JSONs in app/assets/minecraft/recipes/brewing/.
// Run: node tools/check-brewing263.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { potionDamageFor, getPotionEffects } from '../app/js/game/potionhelper.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const rawDir = path.join(root, 'app/assets/minecraft/recipes/brewing');
const items = JSON.parse(fs.readFileSync(path.join(root, 'app/data/items.json'), 'utf8'))
  .filter((r) => r && r.id !== undefined);

let checks = 0;
let fails = 0;
const ok = (name, cond, detail = '') => {
  checks++;
  if (cond) return;
  fails++;
  console.log('FAIL ' + name + (detail ? ': ' + detail : ''));
};
const bare = (s) => String(s || '').replace(/^minecraft:/, '');

const table = JSON.parse(fs.readFileSync(path.join(root, 'app/data/brewing263.json'), 'utf8'));
ok('version is 26.3', table.version === '26.3', String(table.version));
ok('count field is 279', table.count === 279, String(table.count));
ok('recipes is an array of 279', Array.isArray(table.recipes) && table.recipes.length === 279,
  String(table.recipes && table.recipes.length));

const rawFiles = fs.readdirSync(rawDir).filter((f) => f.endsWith('.json')).sort();
ok('raw source has 279 files', rawFiles.length === 279, String(rawFiles.length));

const rawById = new Map();
for (const f of rawFiles) rawById.set(f.replace(/\.json$/, ''), JSON.parse(fs.readFileSync(path.join(rawDir, f), 'utf8')));

const byId = new Map();
for (const r of table.recipes || []) {
  ok('recipe has id', !!r && typeof r.id === 'string' && r.id.length > 0);
  ok('recipe id unique: ' + (r && r.id), !byId.has(r && r.id));
  byId.set(r && r.id, r);
  ok('recipe type brewing: ' + (r && r.id), r && r.type === 'minecraft:brewing', String(r && r.type));
}
ok('every raw file has a recipe row', rawFiles.every((f) => byId.has(f.replace(/\.json$/, ''))),
  rawFiles.filter((f) => !byId.has(f.replace(/\.json$/, ''))).slice(0, 5).join(','));
ok('no extra recipe rows', [...byId.keys()].every((id) => rawById.has(id)),
  [...byId.keys()].filter((id) => !rawById.has(id)).slice(0, 5).join(','));

function rawInPot(j) { return bare(j && j.input && j.input.potion_contents && (j.input.potion_contents.potions || j.input.potion_contents.potion)); }
function rawOutPot(j) {
  const pc = j && j.output && j.output.components && j.output.components['minecraft:potion_contents'];
  return bare(pc && (pc.potion || pc.potions));
}
function rawReagent(j) {
  const r = j && j.reagent;
  if (typeof r === 'string') return bare(r);
  if (r && r.item) return bare(r.item);
  return '';
}
function rawItem(j, side) {
  const o = j && j[side];
  const it = o && (o.item !== undefined ? o.item : o.id);
  return bare(it);
}
function expectedEngine(name, potion, isSplash) {
  if (name === 'lingering_potion') return { itemId: 441, damage: potionDamageFor(potion) };
  if (name === 'splash_potion') return { itemId: 373, damage: potionDamageFor(potion, { splash: true }) };
  if (name === 'potion') return { itemId: 373, damage: potionDamageFor(potion, { splash: !!isSplash }) };
  return null;
}

const potionNames = new Set();
let gunpowder = 0, dragonBreath = 0;
const newOnes = new Set(['infested', 'oozing', 'weaving', 'wind_charged']);
const newSeen = new Set();
for (const [id, raw] of rawById) {
  const row = byId.get(id);
  if (!row) continue;
  const inItem = rawItem(raw, 'input');
  const outItem = rawItem(raw, 'output');
  const inPot = rawInPot(raw);
  const outPot = rawOutPot(raw);
  const reagent = rawReagent(raw);
  potionNames.add(inPot);
  potionNames.add(outPot);
  if (reagent === 'gunpowder') gunpowder++;
  if (reagent === 'dragon_breath') dragonBreath++;
  for (const n of [inPot, outPot]) if (newOnes.has(n)) newSeen.add(n);

  ok(`input.item ${id}`, bare(row.input && row.input.item) === inItem, `${row.input && row.input.item} != ${inItem}`);
  ok(`input.potion ${id}`, bare(row.input && row.input.potion) === inPot, `${row.input && row.input.potion} != ${inPot}`);
  ok(`output.item ${id}`, bare(row.output && row.output.item) === outItem, `${row.output && row.output.item} != ${outItem}`);
  ok(`output.potion ${id}`, bare(row.output && row.output.potion) === outPot, `${row.output && row.output.potion} != ${outPot}`);
  ok(`reagent.item ${id}`, bare(row.reagent && row.reagent.item) === reagent, `${row.reagent && row.reagent.item} != ${reagent}`);
  ok(`reagent.name ${id}`, bare(row.reagent && row.reagent.name) === reagent, `${row.reagent && row.reagent.name} != ${reagent}`);

  const expIn = expectedEngine(inItem, inPot);
  ok(`input engine id ${id}`, expIn && row.input.itemId === expIn.itemId, `${row.input && row.input.itemId} != ${expIn && expIn.itemId}`);
  ok(`input damage ${id}`, expIn && row.input.damage === expIn.damage, `${row.input && row.input.damage} != ${expIn && expIn.damage}`);
  const expOut = expectedEngine(outItem, outPot);
  ok(`output engine id ${id}`, expOut && row.output.itemId === expOut.itemId, `${row.output && row.output.itemId} != ${expOut && expOut.itemId}`);
  ok(`output damage ${id}`, expOut && row.output.damage === expOut.damage, `${row.output && row.output.damage} != ${expOut && expOut.damage}`);

  const rg = row.reagent || {};
  const itemNamesForId = items.filter((it) => (it.id | 0) === (rg.id | 0)).map((it) => bare(it.name));
  const aliasNames = (rg.aliases || []).flatMap(([aid, ad]) => items
    .filter((it) => (it.id | 0) === (aid | 0) && ((it.variations || []).some((v) => ((v.metadata | 0) === (ad | 0)) && bare(v.displayName || '').replace(/\s+/g, '_').toLowerCase() === reagent)))
    .map((it) => bare(it.name)));
  const reagentOk = itemNamesForId.includes(reagent) || aliasNames.length > 0
    || (items.some((it) => (it.id | 0) === (rg.id | 0) && (it.variations || []).some((v) => (v.metadata | 0) === (rg.damage | 0) && bare(v.displayName || '').replace(/\s+/g, '_').toLowerCase() === reagent)));
  ok(`reagent id resolves to ${reagent} (${id})`, reagentOk, `id=${rg.id} damage=${rg.damage} names=${itemNamesForId.join('|')}`);
}

ok('45 distinct potion names used in raw recipes', potionNames.size === 45, String(potionNames.size));
ok('gunpowder reagent count is 45', gunpowder === 45, String(gunpowder));
ok('dragon_breath reagent count is 45', dragonBreath === 45, String(dragonBreath));
ok('all 4 new effect potions have recipes', [...newOnes].every((n) => newSeen.has(n)), [...newOnes].filter((n) => !newSeen.has(n)).join(','));

const potions = table.potions || {};
ok('potions map has 45 entries', Object.keys(potions).length === 45, String(Object.keys(potions).length));
for (const name of potionNames) {
  ok('potions map has ' + name, !!potions[name]);
  const p = potions[name];
  if (!p) continue;
  const expDmg = potionDamageFor(name);
  ok('potion damage ' + name, p.damage === expDmg, `${p.damage} != ${expDmg}`);
  const eff = getPotionEffects(expDmg).map((e) => ({ id: e.id, duration: e.duration, amplifier: e.amplifier }));
  ok('potion effects ' + name, JSON.stringify(p.effects || []) === JSON.stringify(eff),
    `${JSON.stringify(p.effects)} != ${JSON.stringify(eff)}`);
  if (!['water', 'awkward', 'mundane', 'thick'].includes(name)) {
    ok('potion has at least one effect ' + name, eff.length > 0, JSON.stringify(eff));
  }
}
ok('brewTime is 400', table.brewTime === 400, String(table.brewTime));
ok('fuelPerBlazePowder is 20', table.fuelPerBlazePowder === 20, String(table.fuelPerBlazePowder));

if (fails) console.log(`FAIL: ${fails} of ${checks} checks failed`);
else console.log(`PASS: ${checks} checks, 0 failed`);
process.exit(fails ? 1 : 0);
