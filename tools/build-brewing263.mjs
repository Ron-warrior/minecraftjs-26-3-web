// Build app/data/brewing263.json from the 279 official 26.3 brewing recipes
// in app/assets/minecraft/recipes/brewing/.
// Run: node tools/build-brewing263.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const srcDir = path.join(root, 'app/assets/minecraft/recipes/brewing');
const outFile = path.join(root, 'app/data/brewing263.json');
const items = JSON.parse(fs.readFileSync(path.join(root, 'app/data/items.json'), 'utf8'));
const itemList = Array.isArray(items) ? items : items.items;

const bare = (v) => String(v || '').replace(/^minecraft:/, '');
const full = (v) => 'minecraft:' + bare(v);

const CONTAINER = {
  potion: { itemId: 373, splash: false },
  splash_potion: { itemId: 373, splash: true },
  lingering_potion: { itemId: 441, splash: false },
};

// Reagent aliases in the engine's legacy item space (id, damage).
const ALIASES = {
  pufferfish: [[349, 3]],
};

function itemStackForReagent(bareName) {
  const row = itemList.find((it) => bare(it.name) === bareName);
  if (!row) throw new Error('No items.json row for reagent: ' + bareName);
  const reagent = { item: full(bareName), name: bareName, id: row.id | 0, damage: (row.damage || 0) | 0 };
  if (ALIASES[bareName]) reagent.aliases = ALIASES[bareName];
  return reagent;
}

function potionStack(containerName, potionName, potionDamageFor) {
  const box = CONTAINER[containerName];
  if (!box) throw new Error('Unknown potion container: ' + containerName);
  const base = potionDamageFor(potionName);
  if (!Number.isInteger(base)) throw new Error('No damage code for potion: ' + potionName);
  const damage = box.splash ? potionDamageFor(potionName, { splash: true }) : base;
  return { item: containerName, itemId: box.itemId, damage: damage | 0, potion: bare(potionName) };
}

// Exact contract mapping, used only when the sibling-owned potionhelper
// exports are not ready yet (the helper wins when it exports them).
const LEGACY_BASE = {
  water: 0, awkward: 16, thick: 32, mundane: 8192,
  regeneration: 8193, swiftness: 8194, fire_resistance: 8195, poison: 8196,
  healing: 8197, night_vision: 8198, weakness: 8200, strength: 8201,
  slowness: 8202, leaping: 8203, harming: 8204, water_breathing: 8205,
  invisibility: 8206,
};
const NAMED_BASE = {
  slow_falling: 1, turtle_master: 2, infested: 3, oozing: 4, weaving: 5, wind_charged: 6,
};
const NAMED_EFFECTS = {
  slow_falling: [[28, 1800, 0]],
  turtle_master: [[2, 400, 3], [11, 400, 2]],
  infested: [[31, 3600, 0]],
  oozing: [[32, 3600, 0]],
  weaving: [[33, 3600, 0]],
  wind_charged: [[34, 3600, 0]],
};
function fallbackDamageFor(name, opts = {}) {
  let n = bare(name);
  let long = false;
  if (n.startsWith('long_')) { long = true; n = n.slice(5); }
  if (n.startsWith('strong_')) n = n.slice(7);
  let dmg;
  if (LEGACY_BASE[n] !== undefined) dmg = LEGACY_BASE[n];
  else if (NAMED_BASE[n] !== undefined) dmg = 0x2000 | (NAMED_BASE[n] << 7);
  else return null;
  if (long && dmg >= 0x2000) dmg += 0x40;
  return dmg | (opts.splash ? 0x4000 : 0);
}
function fallbackEffectsFor(damage) {
  const idx = (damage >> 7) & 63;
  if (idx >= 1 && idx <= 6) {
    const name = Object.keys(NAMED_BASE).find((k) => NAMED_BASE[k] === idx);
    const long = (damage & 0x40) !== 0;
    const strong = (damage & 0x20) !== 0;
    const splash = (damage & 0x4000) !== 0;
    return NAMED_EFFECTS[name].map(([id, dur, amp]) => {
      let d = long ? dur * 2 : dur;
      if (splash) d = Math.round(d * 0.75 + 0.5);
      let a = amp;
      if (strong && name === 'turtle_master') a = id === 2 ? 5 : 3;
      return { id, duration: d, amplifier: a, particles: true };
    });
  }
  return [];
}

async function loadPotionHelper() {
  const mod = await import('../app/js/game/potionhelper.js?build=' + Date.now());
  if (typeof mod.potionDamageFor === 'function' && typeof mod.getPotionEffects === 'function') return mod;
  return null;
}

const helper = await loadPotionHelper();
const potionDamageFor = helper ? helper.potionDamageFor : fallbackDamageFor;
const getPotionEffects = helper ? helper.getPotionEffects : fallbackEffectsFor;

const files = fs.readdirSync(srcDir).filter((f) => f.endsWith('.json')).sort();
const recipes = [];
const potionNames = new Set();
const counts = { input: {}, output: {}, reagent: {} };

for (const file of files) {
  const raw = JSON.parse(fs.readFileSync(path.join(srcDir, file), 'utf8'));
  if (raw.type !== 'minecraft:brewing') throw new Error('Unexpected recipe type in ' + file);
  const inputItem = bare(raw.input && raw.input.item);
  const inputPotion = bare(raw.input && raw.input.potion_contents && raw.input.potion_contents.potions);
  const outputItem = bare(raw.output && raw.output.id);
  const outputPotion = bare(raw.output && raw.output.components && raw.output.components['minecraft:potion_contents'] && raw.output.components['minecraft:potion_contents'].potion);
  const reagentName = bare(raw.reagent && raw.reagent.item);
  if (!inputPotion || !outputPotion || !reagentName) throw new Error('Incomplete recipe: ' + file);
  potionNames.add(inputPotion);
  potionNames.add(outputPotion);
  const input = potionStack(inputItem, inputPotion, potionDamageFor);
  const output = potionStack(outputItem, outputPotion, potionDamageFor);
  const reagent = itemStackForReagent(reagentName);
  const id = file.replace(/\.json$/, '');
  recipes.push({ id, type: 'minecraft:brewing', input, reagent, output });
  counts.input[inputItem] = (counts.input[inputItem] || 0) + 1;
  counts.output[outputItem] = (counts.output[outputItem] || 0) + 1;
  counts.reagent[reagentName] = (counts.reagent[reagentName] || 0) + 1;
}

if (files.length !== 279) throw new Error('Expected 279 brewing files, found ' + files.length);
if (recipes.length !== 279) throw new Error('Expected 279 recipes, built ' + recipes.length);
if (new Set(recipes.map((r) => r.id)).size !== recipes.length) throw new Error('Duplicate recipe ids');
if (potionNames.size !== 45) throw new Error('Expected 45 potion names, found ' + potionNames.size);
const sortedNames = [...potionNames].sort();
const potions = {};
for (const name of sortedNames) {
  const damage = potionDamageFor(name) | 0;
  const effects = getPotionEffects(damage).map((e) => ({ id: e.id, duration: e.duration, amplifier: e.amplifier }));
  const emptyOk = ['water', 'mundane', 'thick', 'awkward'].includes(name);
  if (emptyOk && effects.length) throw new Error('Base potion has effects: ' + name);
  if (!emptyOk && !effects.length) throw new Error('Effect potion has no effects: ' + name);
  potions[name] = { damage, effects };
}
if (Object.keys(potions).length !== 45) throw new Error('potions map count mismatch');

const table = {
  version: '26.3',
  source: 'official 26.3 brewing recipes (app/assets/minecraft/recipes/brewing)',
  count: recipes.length,
  brewTime: 400,
  fuelPerBlazePowder: 20,
  potions,
  recipes,
};

fs.writeFileSync(outFile, JSON.stringify(table) + '\n');

// Self-check round trip of the written file.
const back = JSON.parse(fs.readFileSync(outFile, 'utf8'));
if (back.count !== 279 || back.recipes.length !== 279) throw new Error('Written file failed self-check');
console.log('brewing263: ' + back.count + ' recipes, ' + Object.keys(back.potions).length + ' potions');
console.log('inputs: ' + JSON.stringify(counts.input));
console.log('outputs: ' + JSON.stringify(counts.output));
console.log('gunpowder: ' + (counts.reagent.gunpowder || 0) + ', dragon_breath: ' + (counts.reagent.dragon_breath || 0));
console.log('reagents: ' + JSON.stringify(counts.reagent));
