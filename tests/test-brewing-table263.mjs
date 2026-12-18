// 26.3 brewing table checks: all 279 brewing recipe JSONs are in
// app/data/brewing263.json, potion name/damage codes round-trip, and the new
// 26.3 potions (slow falling, turtle master, infested, oozing, weaving,
// wind charged) produce real effects.
// Run: node tests/test-brewing-table263.mjs
import fs from 'node:fs';
import {
  getPotionEffects, liquidColor, POTIONS, potionDamageFor, potionNameForDamage, POTION_NAMES,
} from '../app/js/game/potionhelper.js';

let checks = 0, fails = 0;
const ok = (name, cond, detail = '') => {
  checks++;
  if (cond) console.log('ok   ' + name);
  else { fails++; console.log('FAIL ' + name + (detail ? ': ' + detail : '')); }
};
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const bare = (s) => String(s || '').replace(/^minecraft:/, '');

const root = new URL('../', import.meta.url);
const load = (p) => JSON.parse(fs.readFileSync(new URL(p, root), 'utf8'));
const table = load('app/data/brewing263.json');
const items = load('app/data/items.json');
const rawDir = new URL('../app/assets/minecraft/recipes/brewing/', import.meta.url);
const rawFiles = fs.readdirSync(rawDir).filter((f) => f.endsWith('.json')).sort();
const raw = rawFiles.map((f) => ({ file: f, id: f.replace(/\.json$/, ''), json: JSON.parse(fs.readFileSync(new URL(f, rawDir), 'utf8')) }));

// ---- 1. table shape --------------------------------------------------------
{
  ok('table has version 26.3', table && table.version === '26.3');
  ok('table count field is 279', table && table.count === 279);
  ok('there are 279 brewing recipe JSON files', rawFiles.length === 279, String(rawFiles.length));
  ok('table has 279 recipes', Array.isArray(table.recipes) && table.recipes.length === 279, String(table.recipes && table.recipes.length));
  ok('table brew time is 400 ticks', table.brewTime === 400);
  ok('table fuel is 20 brews per blaze powder', table.fuelPerBlazePowder === 20);
  ok('table potions map has all 45 potion names', table.potions && Object.keys(table.potions).length === 45, String(table.potions && Object.keys(table.potions).length));
  ok('all recipe ids are unique', new Set(table.recipes.map((r) => r.id)).size === table.recipes.length);
  ok('all recipe types are minecraft:brewing', table.recipes.every((r) => r.type === 'minecraft:brewing'));
  ok('recipe ids are the 279 file basenames', eq(table.recipes.map((r) => r.id).slice().sort(), raw.map((r) => r.id).sort()));
}

// ---- 2. every raw recipe matches the table ---------------------------------
const itemByName = new Map();
for (const it of items) if (!itemByName.has(it.name)) itemByName.set(it.name, it);
const itemIdFor = (name) => {
  const row = itemByName.get(name);
  return row ? row.id : null;
};
const engineItemFor = (name) => {
  if (name === 'potion') return 373;
  if (name === 'splash_potion') return 373;
  if (name === 'lingering_potion') return 441;
  return itemIdFor(name);
};
const potionOf = (obj) => {
  if (!obj) return null;
  const pc = obj.components ? obj.components['minecraft:potion_contents'] : obj.potion_contents;
  if (!pc) return null;
  return bare(pc.potion !== undefined ? pc.potion : (Array.isArray(pc.potions) ? pc.potions[0] : pc.potions));
};
const itemOf = (obj) => bare(obj && (obj.item !== undefined ? obj.item : obj.id));
{
  const byId = new Map(table.recipes.map((r) => [r.id, r]));
  let matched = 0;
  const mismatches = [];
  for (const { id, json } of raw) {
    const rec = byId.get(id);
    if (!rec) { mismatches.push(`${id}: missing from table`); continue; }
    const inItem = itemOf(json.input);
    const inPotion = potionOf(json.input);
    const outItem = itemOf(json.output);
    const outPotion = potionOf(json.output);
    const reItem = itemOf(json.reagent);
    const inSplash = inItem === 'splash_potion';
    const outSplash = outItem === 'splash_potion';
    const wantIn = {
      item: inItem,
      itemId: engineItemFor(inItem),
      damage: potionDamageFor(inPotion, { splash: inSplash }),
      potion: inPotion,
    };
    const wantOut = {
      item: outItem,
      itemId: engineItemFor(outItem),
      damage: potionDamageFor(outPotion, { splash: outSplash }),
      potion: outPotion,
    };
    const wantReagentId = itemIdFor(reItem);
    const good = rec.input && rec.input.item === wantIn.item && rec.input.itemId === wantIn.itemId &&
      rec.input.damage === wantIn.damage && rec.input.potion === wantIn.potion &&
      rec.output && rec.output.item === wantOut.item && rec.output.itemId === wantOut.itemId &&
      rec.output.damage === wantOut.damage && rec.output.potion === wantOut.potion &&
      rec.reagent && rec.reagent.name === reItem && rec.reagent.item === json.reagent.item &&
      rec.reagent.id === wantReagentId;
    if (good) matched++;
    else mismatches.push(`${id}: ${JSON.stringify({ input: rec.input, output: rec.output, reagent: rec.reagent })} != ${JSON.stringify({ input: wantIn, output: wantOut, reagent: { item: json.reagent.item, name: reItem, id: wantReagentId } })}`);
  }
  ok('all 279 source brewing JSONs match the table entry for entry', matched === 279, mismatches.slice(0, 3).join(' | '));
  const puffer = table.recipes.find((r) => r.reagent && r.reagent.name === 'pufferfish');
  ok('pufferfish reagent is id 6117 with the legacy fish alias 349:3', puffer && puffer.reagent.id === 6117 &&
    Array.isArray(puffer.reagent.aliases) && puffer.reagent.aliases.some((a) => (Array.isArray(a) ? a[0] === 349 && a[1] === 3 : a.id === 349 && a.damage === 3)));
}

// ---- 3. recipe coverage ----------------------------------------------------
{
  const reagents = new Map();
  const inputs = new Map();
  const outputs = new Map();
  const pots = new Set();
  for (const r of table.recipes) {
    reagents.set(r.reagent.name, (reagents.get(r.reagent.name) || 0) + 1);
    inputs.set(r.input.item, (inputs.get(r.input.item) || 0) + 1);
    outputs.set(r.output.item, (outputs.get(r.output.item) || 0) + 1);
    pots.add(r.input.potion);
    pots.add(r.output.potion);
  }
  ok('gunpowder has 45 brewing recipes', reagents.get('gunpowder') === 45, String(reagents.get('gunpowder')));
  ok("dragon's breath has 45 brewing recipes", reagents.get('dragon_breath') === 45, String(reagents.get('dragon_breath')));
  ok('recipes cover potion, splash_potion and lingering_potion inputs', inputs.get('potion') === 108 && inputs.get('splash_potion') === 108 && inputs.get('lingering_potion') === 63,
    JSON.stringify(Object.fromEntries(inputs)));
  ok('recipes cover potion, splash_potion and lingering_potion outputs', outputs.get('potion') === 63 && outputs.get('splash_potion') === 108 && outputs.get('lingering_potion') === 108,
    JSON.stringify(Object.fromEntries(outputs)));
  ok('recipes cover nether wart -> awkward', table.recipes.some((r) => r.reagent.name === 'nether_wart' && r.input.potion === 'water' && r.output.potion === 'awkward'));
  ok('recipes cover redstone long variants', table.recipes.some((r) => r.reagent.name === 'redstone' && r.output.potion.startsWith('long_')));
  ok('recipes cover glowstone strong variants', table.recipes.some((r) => r.reagent.name === 'glowstone_dust' && r.output.potion.startsWith('strong_')));
  ok('recipes cover fermented spider eye corruption', table.recipes.some((r) => r.reagent.name === 'fermented_spider_eye'));
  for (const n of ['infested', 'oozing', 'weaving', 'wind_charged']) {
    ok(`new potion ${n} has recipes`, table.recipes.some((r) => r.input.potion === n || r.output.potion === n));
    ok(`new potion ${n} is in the potions map`, !!table.potions[n]);
  }
  const allNames = new Set(Object.keys(table.potions));
  let missing = false;
  for (const r of table.recipes) {
    if (!allNames.has(r.input.potion) || !allNames.has(r.output.potion)) missing = true;
  }
  ok('every recipe potion name is in the potions map', !missing);
}

// ---- 4. potion helper name <-> damage round trips --------------------------
{
  ok('POTION_NAMES has 45 names', Array.isArray(POTION_NAMES) && POTION_NAMES.length === 45, String(POTION_NAMES && POTION_NAMES.length));
  const keys = Object.keys(table.potions).sort();
  ok('helper POTION_NAMES matches the table potions map', eq(POTION_NAMES.map(bare).slice().sort(), keys));
  const seen = new Map();
  let roundtrip = true, splashOk = true;
  for (const name of keys) {
    const d = potionDamageFor(name);
    const dFull = potionDamageFor('minecraft:' + name);
    const entry = table.potions[name];
    if (d === null || d !== dFull || d !== entry.damage) { roundtrip = false; continue; }
    if (potionNameForDamage(d) !== name) roundtrip = false;
    if (potionNameForDamage(d | 0x4000) !== name) roundtrip = false;
    if (potionDamageFor(name, { splash: true }) !== (d | 0x4000)) splashOk = false;
    if (seen.has(d)) roundtrip = false;
    seen.set(d, name);
  }
  ok('all 45 potion names round-trip name -> damage -> name', roundtrip);
  ok('potionDamageFor splash adds bit 0x4000 for all 45 names', splashOk);
  ok('all 45 potion base damages are unique', seen.size === 45, String(seen.size));
  ok('potionDamageFor returns null for an unknown potion', potionDamageFor('not_a_potion') === null);
}

// ---- 5. effects of new and reworked potions --------------------------------
const effectsFor = (name) => getPotionEffects(potionDamageFor(name, { splash: false }));
{
  const one = (name) => effectsFor(name);
  ok('slow_falling gives effect 28 for 1800 ticks', eq(one('slow_falling'), [{ id: 28, duration: 1800, amplifier: 0, particles: true }]), JSON.stringify(one('slow_falling')));
  ok('long_slow_falling gives effect 28 for 4800 ticks', eq(one('long_slow_falling'), [{ id: 28, duration: 4800, amplifier: 0, particles: true }]), JSON.stringify(one('long_slow_falling')));
  ok('turtle_master gives slowness IV and resistance III for 400 ticks', eq(one('turtle_master'), [
    { id: 2, duration: 400, amplifier: 3, particles: true },
    { id: 11, duration: 400, amplifier: 2, particles: true },
  ]), JSON.stringify(one('turtle_master')));
  ok('long_turtle_master lasts 800 ticks', one('long_turtle_master').every((e) => e.duration === 800) && one('long_turtle_master').length === 2);
  ok('strong_turtle_master gives slowness VI and resistance IV', eq(one('strong_turtle_master'), [
    { id: 2, duration: 400, amplifier: 5, particles: true },
    { id: 11, duration: 400, amplifier: 3, particles: true },
  ]), JSON.stringify(one('strong_turtle_master')));
  for (const [name, id] of [['infested', 31], ['oozing', 32], ['weaving', 33], ['wind_charged', 34]]) {
    ok(`${name} gives effect ${id} for 3600 ticks`, eq(one(name), [{ id, duration: 3600, amplifier: 0, particles: true }]), JSON.stringify(one(name)));
    const splash = getPotionEffects(potionDamageFor(name, { splash: true }));
    ok(`${name} splash lasts about three quarters of the drink time`, splash.length === 1 && splash[0].id === id && Math.abs(splash[0].duration - 2700) <= 1, JSON.stringify(splash));
  }
  for (const name of ['water', 'awkward', 'thick', 'mundane']) {
    ok(`${name} has no effects`, one(name).length === 0, JSON.stringify(one(name)));
  }
  for (const name of ['night_vision', 'invisibility', 'leaping', 'fire_resistance', 'swiftness', 'slowness', 'water_breathing', 'healing', 'harming', 'poison', 'regeneration', 'strength', 'weakness']) {
    ok(`${name} still has effects`, one(name).length >= 1, JSON.stringify(one(name)));
  }
  // long/strong legacy variants keep their amplifier/duration shape
  const longRegen = one('long_regeneration');
  const strongRegen = one('strong_regeneration');
  ok('long_regeneration lasts 2400 ticks', longRegen[0] && longRegen[0].id === 10 && longRegen[0].duration === 2400, JSON.stringify(longRegen));
  ok('strong_regeneration has amplifier 1 for 450 ticks', strongRegen[0] && strongRegen[0].id === 10 && strongRegen[0].amplifier === 1 && strongRegen[0].duration === 450, JSON.stringify(strongRegen));
  ok('strong_healing is amplifier 1 instant health', one('strong_healing')[0] && one('strong_healing')[0].id === 6 && one('strong_healing')[0].amplifier === 1 && one('strong_healing')[0].duration === 1, JSON.stringify(one('strong_healing')));
  ok('strong_harming is amplifier 1 instant damage', one('strong_harming')[0] && one('strong_harming')[0].id === 7 && one('strong_harming')[0].amplifier === 1, JSON.stringify(one('strong_harming')));
}

// ---- 6. table potions effects and colours ----------------------------------
{
  const tableEffects = {};
  for (const [name, entry] of Object.entries(table.potions)) {
    const live = getPotionEffects(potionDamageFor(name));
    const norm = (list) => (list || []).map((e) => ({ id: e.id | 0, duration: e.duration | 0, amplifier: (e.amplifier | 0) })).sort((a, b) => a.id - b.id);
    const want = norm(entry.effects).sort((a, b) => a.id - b.id);
    if (!eq(norm(live), want)) tableEffects[name] = { live: norm(live), want };
  }
  ok('table potion effects match getPotionEffects for all 45 potions', Object.keys(tableEffects).length === 0, JSON.stringify(tableEffects).slice(0, 300));
  for (const id of [28, 31, 32, 33, 34]) {
    ok(`POTIONS has definition for effect id ${id}`, !!POTIONS[id] && typeof POTIONS[id].color === 'number');
  }
  const colors = new Map();
  for (const name of Object.keys(table.potions)) {
    const effs = getPotionEffects(potionDamageFor(name));
    if (!effs.length) continue;
    const c = liquidColor(effs);
    ok(`${name} has a liquid colour`, Number.isInteger(c) && c >= 0);
    colors.set(name, c);
  }
  ok('different new potions have different liquid colours',
    new Set(['infested', 'oozing', 'weaving', 'wind_charged', 'slow_falling', 'turtle_master'].map((n) => colors.get(n))).size >= 4,
    JSON.stringify(Object.fromEntries(['infested', 'oozing', 'weaving', 'wind_charged', 'slow_falling', 'turtle_master'].map((n) => [n, colors.get(n)]))));
}

console.log(`\n${checks} checks, ${fails} failed`);
process.exit(fails ? 1 : 0);
