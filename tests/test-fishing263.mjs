// Real 26.3 fishing tables + FishingHook timing (fishing263.js).
// Run: node tests/test-fishing263.mjs
import fs from 'node:fs';
import {
  FISHING263, FISHING_TABLE_NAMES, JUNGLE_BIOMES, FISH_HOOK_TIMING,
  FISHING_MAX_DURABILITY, FISHING_ENCHANTS263,
  makeFishingRng, effectiveWeight263, fishingLuck263, fishingLureSpeed263,
  fishingWaitTicks263, fishingHookedTicks263, fishingNibbleTicks263,
  fishingSpeed263, pickWeighted263, rollFishingCategory263,
  rollFishingEnchants263, fishingStackForEntry263, rollFishingLoot263,
  fishingStackToLive263, fishingOpenWater263, fishingBobberPacket263,
  fishingReelDamage263,
} from '../app/js/local/vanilla26/fishing263.js';
import { initEntities263, getEntity263ByName } from '../app/js/world/entities263.js';
import { initItems263, getItem263ByName } from '../app/js/world/items263.js';
import { initBlocks263 } from '../app/js/world/blocks263.js';
import { initItemDefaults263 } from '../app/js/world/itemDefaults263.js';
import { initIds263, itemName263 } from '../app/js/world/ids263.js';
import { JavaRandom } from '../app/js/util/jrandom.js';

const root = new URL('../', import.meta.url).pathname;
const load = (p) => JSON.parse(fs.readFileSync(root + p, 'utf8'));
const blocks263 = load('app/data/mc263-blocks.json');
const items263 = load('app/data/mc263-items.json');
const entities263 = load('app/data/mc263-entities.json');
const defaults263 = load('app/data/mc263-item-defaults.json');
const blocks18 = load('app/data/blocks.json');
const items18 = load('app/data/items.json');
initBlocks263(blocks263);
initItems263(items263);
initEntities263(entities263);
initItemDefaults263(defaults263);
initIds263({ blocks263, items263, entities263, blocks18, items18 });
const rows = Array.isArray(items18) ? items18 : items18.items;
const rowByName = new Map();
for (const r of rows) if (r && r.name && !rowByName.has(r.name)) rowByName.set(r.name, r.id);
const rawFishing = load('app/data/fishing263.json');

let passed = 0, failed = 0;
const failures = [];
function ok(name, cond, detail = '') {
  if (cond) { passed++; return true; }
  failed++;
  failures.push(name + (detail ? ': ' + detail : ''));
  console.error('FAIL ' + name + (detail ? ': ' + detail : ''));
  return false;
}
function seq(vals) {
  let i = 0;
  return () => (i < vals.length ? vals[i++] : 0);
}

// ---- 1. table data + counts ------------------------------------------------
ok('4 fishing tables (fishing, fish, junk, treasure)', FISHING_TABLE_NAMES.length === 4 &&
  FISHING_TABLE_NAMES.every((n) => FISHING263.tables[n]), JSON.stringify(FISHING_TABLE_NAMES));
ok('fish table has 4 entries', FISHING263.tables.fish.entries.length === 4);
ok('junk table has 13 entries', FISHING263.tables.junk.entries.length === 13,
  String(FISHING263.tables.junk.entries.length));
ok('treasure table has 6 entries', FISHING263.tables.treasure.entries.length === 6,
  String(FISHING263.tables.treasure.entries.length));
ok('data JSON file matches module tables (version/counts)',
  rawFishing.version === '26.3' && rawFishing.tables.fish.entries.length === 4 &&
  rawFishing.tables.junk.entries.length === 13 && rawFishing.tables.treasure.entries.length === 6,
  JSON.stringify(Object.keys(rawFishing.tables)));
for (const t of ['fish', 'junk', 'treasure']) {
  const a = rawFishing.tables[t].entries.map((e) => JSON.stringify(e)).sort();
  const b = FISHING263.tables[t].entries.map((e) => JSON.stringify(e)).sort();
  ok(`app/data/fishing263.json ${t} entries match the module`, JSON.stringify(a) === JSON.stringify(b));
}
const fixtureFish = load('tests/fixtures/263-data/data/minecraft/loot_table/gameplay/fishing/fish.json');
const fixtureEntries = fixtureFish.pools[0].entries.map((e) => ({
  name: e.name.replace(/^minecraft:/, ''), weight: e.weight,
}));
ok('fish table matches the shipped 26.3 fixture fish.json',
  JSON.stringify(fixtureEntries) === JSON.stringify(FISHING263.tables.fish.entries.map((e) => ({ name: e.name, weight: e.weight }))),
  JSON.stringify(fixtureEntries));

// ---- 1b. real 26.3 release fixtures (new loot-table syntax) ----------------
// Tests/fixtures/263-data/data/minecraft/loot_table/gameplay/fishing*.json are
// copied from the official 26.3 release data (InventivetalentDev/
// minecraft-assets tag 26.3). 26.3 uses loot_table "value", "condition",
// "modifier", set_potion "id" and default weight 1.
const FIX = 'tests/fixtures/263-data/data/minecraft/loot_table/gameplay/fishing';
const fixtureTop = load(FIX + '.json');
const fixtureJunk = load(FIX + '/junk.json');
const fixtureTreasure = load(FIX + '/treasure.json');
const bareName26 = (s) => String(s || '').replace(/^minecraft:/, '');
const modsOf26 = (e) => (Array.isArray(e.modifier) ? e.modifier : (e.modifier ? [e.modifier] : []));
const weightOf26 = (e) => (e.weight === undefined ? 1 : e.weight);
{
  const top = fixtureTop.pools[0].entries.map((e) => ({
    table: bareName26(e.value).split('/').pop(), weight: e.weight, quality: e.quality,
    openWater: !!(e.condition && e.condition.type === 'minecraft:entity_properties' &&
      e.condition.entity === 'this' && e.condition.predicate &&
      e.condition.predicate['minecraft:type_specific/fishing_hook'] &&
      e.condition.predicate['minecraft:type_specific/fishing_hook'].in_open_water === true),
  }));
  const mine = FISHING263.tables.fishing.entries.map((e) => ({ table: e.table, weight: e.weight, quality: e.quality, openWater: e.condition === 'in_open_water' }));
  ok('26.3 fixture fishing.json matches top table (weights, quality, open-water gate)',
    JSON.stringify(top) === JSON.stringify(mine), JSON.stringify(top));
  ok('26.3 fixture fishing.json uses value/condition syntax and rolls 1',
    fixtureTop.type === 'minecraft:fishing' && fixtureTop.pools[0].rolls === 1 &&
    fixtureTop.random_sequence === 'minecraft:gameplay/fishing');
}
{
  const fish = fixtureFish.pools[0].entries.map((e) => ({ name: bareName26(e.name), weight: weightOf26(e) }));
  const mine = FISHING263.tables.fish.entries.map((e) => ({ name: e.name, weight: e.weight }));
  ok('26.3 fixture fish.json matches fish table', JSON.stringify(fish) === JSON.stringify(mine), JSON.stringify(fish));
  ok('26.3 fixture fish.json uses rolls 1 and random_sequence',
    fixtureFish.pools[0].rolls === 1 && fixtureFish.random_sequence === 'minecraft:gameplay/fishing/fish');
}
{
  const junk = fixtureJunk.pools[0].entries;
  ok('26.3 fixture junk.json has 13 entries in the same order as the module',
    junk.length === 13 && junk.map((e) => bareName26(e.name)).join(',') === FISHING263.tables.junk.entries.map((e) => e.name).join(','),
    junk.map((e) => bareName26(e.name)).join(','));
  ok('26.3 fixture junk.json weights (ink_sac default 1) total 110',
    junk.reduce((a, e) => a + weightOf26(e), 0) === 110 &&
    junk.find((e) => bareName26(e.name) === 'ink_sac').weight === undefined);
  for (const e of junk) {
    const m = FISHING263.tables.junk.entries.find((x) => x.name === bareName26(e.name));
    if (!m) continue;
    ok(`26.3 fixture junk ${m.name} weight`, weightOf26(e) === m.weight, `${weightOf26(e)} vs ${m.weight}`);
  }
  const boots = junk.find((e) => bareName26(e.name) === 'leather_boots');
  const bootsDmg = modsOf26(boots).find((f) => f.type === 'minecraft:set_damage');
  ok('26.3 fixture junk leather_boots set_damage 0..0.9 uniform',
    !!bootsDmg && bootsDmg.damage.type === 'minecraft:uniform' && bootsDmg.damage.min === 0 && bootsDmg.damage.max === 0.9 &&
    JSON.stringify(FISHING263.tables.junk.entries.find((e) => e.name === 'leather_boots').set_damage) === JSON.stringify({ min: 0, max: 0.9 }));
  const rod = junk.find((e) => bareName26(e.name) === 'fishing_rod');
  const rodDmg = modsOf26(rod).find((f) => f.type === 'minecraft:set_damage');
  ok('26.3 fixture junk fishing_rod set_damage 0..0.9 uniform',
    !!rodDmg && rodDmg.damage.min === 0 && rodDmg.damage.max === 0.9 &&
    JSON.stringify(FISHING263.tables.junk.entries.find((e) => e.name === 'fishing_rod').set_damage) === JSON.stringify({ min: 0, max: 0.9 }));
  const potion = junk.find((e) => bareName26(e.name) === 'potion');
  const potionMod = modsOf26(potion).find((f) => f.type === 'minecraft:set_potion');
  ok('26.3 fixture junk potion uses set_potion id minecraft:water',
    !!potionMod && potionMod.id === 'minecraft:water' &&
    FISHING263.tables.junk.entries.find((e) => e.name === 'potion').set_potion === 'water');
  const ink = junk.find((e) => bareName26(e.name) === 'ink_sac');
  const inkCount = modsOf26(ink).find((f) => f.type === 'minecraft:set_count');
  ok('26.3 fixture junk ink_sac set_count 10',
    !!inkCount && inkCount.count === 10 && FISHING263.tables.junk.entries.find((e) => e.name === 'ink_sac').count === 10);
  const bamboo = junk.find((e) => bareName26(e.name) === 'bamboo');
  const bio = bamboo && bamboo.condition && bamboo.condition.type === 'minecraft:location_check' &&
    bamboo.condition.predicate && bamboo.condition.predicate.biomes;
  ok('26.3 fixture junk bamboo gated to jungle, sparse_jungle, bamboo_jungle',
    Array.isArray(bio) && bio.map(bareName26).join(',') === JUNGLE_BIOMES.join(','),
    JSON.stringify(bio));
  ok('26.3 fixture junk random_sequence and rolls 1',
    fixtureJunk.pools[0].rolls === 1 && fixtureJunk.random_sequence === 'minecraft:gameplay/fishing/junk');
}
{
  const tr = fixtureTreasure.pools[0].entries;
  const mineT = FISHING263.tables.treasure.entries;
  ok('26.3 fixture treasure.json has 6 entries in the same order as the module',
    tr.length === 6 && tr.map((e) => bareName26(e.name)).join(',') === mineT.map((e) => e.name).join(','),
    tr.map((e) => bareName26(e.name)).join(','));
  ok('26.3 fixture treasure.json all entries use default weight 1',
    tr.every((e) => e.weight === undefined && weightOf26(e) === 1) && mineT.every((e) => e.weight === 1));
  for (const nm of ['bow', 'fishing_rod']) {
    const e = tr.find((x) => bareName26(x.name) === nm);
    const ms = modsOf26(e);
    const dmg = ms.find((f) => f.type === 'minecraft:set_damage');
    const ench = ms.find((f) => f.type === 'minecraft:enchant_with_levels');
    ok(`26.3 fixture treasure ${nm}: set_damage 0..0.25 then enchant_with_levels 30 #on_random_loot`,
      ms.length === 2 && ms[0].type === 'minecraft:set_damage' && !!dmg &&
      dmg.damage.type === 'minecraft:uniform' && dmg.damage.min === 0 && dmg.damage.max === 0.25 &&
      ms[1].type === 'minecraft:enchant_with_levels' && !!ench && ench.levels === 30 &&
      ench.options === '#minecraft:on_random_loot' &&
      JSON.stringify(mineT.find((m) => m.name === nm).set_damage) === JSON.stringify({ min: 0, max: 0.25 }) &&
      mineT.find((m) => m.name === nm).enchant_levels === 30);
  }
  const book = tr.find((x) => bareName26(x.name) === 'book');
  const bookMod = modsOf26(book);
  ok('26.3 fixture treasure book: enchant_with_levels 30 #on_random_loot only',
    bookMod.length === 1 && bookMod[0].type === 'minecraft:enchant_with_levels' && bookMod[0].levels === 30 &&
    bookMod[0].options === '#minecraft:on_random_loot' && mineT.find((m) => m.name === 'book').enchant_levels === 30 &&
    mineT.find((m) => m.name === 'book').set_damage === undefined);
  for (const nm of ['name_tag', 'saddle', 'nautilus_shell']) {
    const e = tr.find((x) => bareName26(x.name) === nm);
    ok(`26.3 fixture treasure ${nm}: plain item with no functions`,
      !!e && modsOf26(e).length === 0 && mineT.find((m) => m.name === nm).enchant_levels === undefined &&
      mineT.find((m) => m.name === nm).set_damage === undefined);
  }
  ok('26.3 fixture treasure random_sequence and rolls 1',
    fixtureTreasure.pools[0].rolls === 1 && fixtureTreasure.random_sequence === 'minecraft:gameplay/fishing/treasure');
}

const TOP = FISHING263.tables.fishing.entries;
const junkE = TOP.find((e) => e.table === 'junk');
const treasureE = TOP.find((e) => e.table === 'treasure');
const fishE = TOP.find((e) => e.table === 'fish');
ok('top table: junk 10 quality -2', junkE.weight === 10 && junkE.quality === -2);
ok('top table: treasure 5 quality +2 with in_open_water', treasureE.weight === 5 && treasureE.quality === 2 && treasureE.condition === 'in_open_water');
ok('top table: fish 85 quality -1', fishE.weight === 85 && fishE.quality === -1);

// ---- 2. item names exist in the 26.3 registry ------------------------------
const allEntries = ['fish', 'junk', 'treasure'].flatMap((t) => FISHING263.tables[t].entries);
for (const e of allEntries) {
  ok(`fishing item ${e.name} exists in mc263-items.json`, !!getItem263ByName(e.name), e.name);
  ok(`fishing item ${e.name} has a live row`, rowByName.has(e.name), e.name);
}
ok('junk weights (no biome gate) total 100', FISHING263.tables.junk.entries.filter((e) => e.condition !== 'jungle_biome').reduce((a, e) => a + e.weight, 0) === 100);
ok('junk weights in jungle total 110', FISHING263.tables.junk.entries.reduce((a, e) => a + e.weight, 0) === 110);
ok('fish weights total 100', FISHING263.tables.fish.entries.reduce((a, e) => a + e.weight, 0) === 100);
ok('treasure weights total 6 (six equal entries)', FISHING263.tables.treasure.entries.reduce((a, e) => a + e.weight, 0) === 6);
ok('bamboo is gated to the three jungle biomes', FISHING263.tables.junk.entries.find((e) => e.name === 'bamboo').condition === 'jungle_biome' &&
  JUNGLE_BIOMES.join(',') === 'jungle,sparse_jungle,bamboo_jungle');
ok('ink_sac junk entry has count 10', FISHING263.tables.junk.entries.find((e) => e.name === 'ink_sac').count === 10);
ok('potion junk entry is a water potion', FISHING263.tables.junk.entries.find((e) => e.name === 'potion').set_potion === 'water');

// ---- 3. luck, lure and effective weights ----------------------------------
ok('effective weight: junk at luck 0 = 10', effectiveWeight263(junkE, 0) === 10);
ok('effective weight: junk at luck 3 = 4 (10 - 2*3)', effectiveWeight263(junkE, 3) === 4);
ok('effective weight: treasure at luck 3 = 11 (5 + 2*3)', effectiveWeight263(treasureE, 3) === 11);
ok('effective weight: fish at luck 3 = 82 (85 - 1*3)', effectiveWeight263(fishE, 3) === 82);
ok('effective weight never below 0 (junk at luck 10)', effectiveWeight263(junkE, 10) === 0);
const rodLuck3 = { id: 346, nbt: { ench: [{ id: 61, lvl: 3 }] } };
const rodLure2 = { id: 346, nbt: { ench: [{ id: 62, lvl: 2 }] } };
ok('fishingLuck263 reads Luck of the Sea 3', fishingLuck263(rodLuck3) === 3);
ok('fishingLuck263 adds player luck', fishingLuck263(rodLuck3, 2) === 5);
ok('fishingLuck263 clamps to 0', fishingLuck263({}, -5) === 0);
ok('fishingLureSpeed263: Lure II = 200 ticks', fishingLureSpeed263(rodLure2) === 200);
ok('fishingLureSpeed263: no lure = 0', fishingLureSpeed263({ id: 346 }) === 0);

// Boundary picks at luck 0: junk [0,.10), treasure [.10,.15), fish [.15,1).
{
  const cat = (top, sub = 0) => rollFishingCategory263({ rng: seq([top, sub]), luck: 0 });
  ok('luck 0, r=0.00 -> junk', cat(0.0).category === 'junk');
  ok('luck 0, r=0.09 -> junk', cat(0.09).category === 'junk');
  ok('luck 0, r=0.10 -> treasure', cat(0.10).category === 'treasure');
  ok('luck 0, r=0.149 -> treasure', cat(0.149).category === 'treasure');
  ok('luck 0, r=0.15 -> fish', cat(0.15).category === 'fish');
  ok('luck 0, r=0.999 -> fish', cat(0.999).category === 'fish');
  // luck 3: junk 4/97, treasure 11/97, fish 82/97
  const cat3 = (top) => rollFishingCategory263({ rng: seq([top, 0]), luck: 3 });
  ok('luck 3, r=3.9/97 -> junk', cat3(3.9 / 97).category === 'junk');
  ok('luck 3, r=4.1/97 -> treasure', cat3(4.1 / 97).category === 'treasure');
  ok('luck 3, r=15.1/97 -> fish', cat3(15.1 / 97).category === 'fish');
  // no open water: treasure is excluded (junk 10 of 95, fish 85 of 95)
  const dry = (top) => rollFishingCategory263({ rng: seq([top, 0]), luck: 0, inOpenWater: false });
  ok('no open water, r=0.106 -> fish (treasure excluded)', dry(0.106).category === 'fish');
  ok('no open water, r=0.104 -> junk', dry(0.104).category === 'junk');
}
{
  // no treasure across 3000 deterministic draws without open water
  const rng = makeFishingRng(99);
  let treasure = 0;
  for (let i = 0; i < 3000; i++) {
    const hit = rollFishingCategory263({ rng, luck: 0, inOpenWater: false });
    if (hit && hit.category === 'treasure') treasure++;
  }
  ok('open-water false never rolls treasure (3000 draws)', treasure === 0, String(treasure));
}

// ---- 4. fish/junk/treasure picks and biome gate ---------------------------
{
  const junkPick = (r, biome = 'plains') => pickWeighted263(
    FISHING263.tables.junk.entries, seq([r]),
    { allow: (e) => e.condition !== 'jungle_biome' || JUNGLE_BIOMES.includes(biome) },
  );
  ok('junk r=0 -> lily_pad (weight 17)', junkPick(0).name === 'lily_pad');
  ok('junk r=0.999 in plains -> rotten_flesh (bamboo gated)', junkPick(0.999, 'plains').name === 'rotten_flesh');
  ok('junk r=0.999 in jungle -> bamboo', junkPick(0.999, 'jungle').name === 'bamboo');
  let bambooPlains = 0, bambooJungle = 0;
  const rng = makeFishingRng(7);
  for (let i = 0; i < 2000; i++) {
    if (junkPick(rng(), 'plains').name === 'bamboo') bambooPlains++;
    if (junkPick(rng(), 'bamboo_jungle').name === 'bamboo') bambooJungle++;
  }
  ok('bamboo never picked in plains (2000 draws)', bambooPlains === 0, String(bambooPlains));
  ok('bamboo picked in bamboo_jungle (2000 draws)', bambooJungle > 100, String(bambooJungle));
  // fish pick boundaries: 60/25/2/13
  const fp = (r) => pickWeighted263(FISHING263.tables.fish.entries, seq([r])).name;
  ok('fish r=0.59 -> cod', fp(0.59) === 'cod');
  ok('fish r=0.60 -> salmon', fp(0.60) === 'salmon');
  ok('fish r=0.849 -> salmon', fp(0.849) === 'salmon');
  ok('fish r=0.85 -> tropical_fish', fp(0.85) === 'tropical_fish');
  ok('fish r=0.869 -> tropical_fish', fp(0.869) === 'tropical_fish');
  ok('fish r=0.87 -> pufferfish', fp(0.87) === 'pufferfish');
  ok('fish r=0.999 -> pufferfish', fp(0.999) === 'pufferfish');
}

// ---- 5. stack building: set_damage, water bottle, count, enchants ---------
{
  const junkEnt = (name) => FISHING263.tables.junk.entries.find((e) => e.name === name);
  const treasureEnt = (name) => FISHING263.tables.treasure.entries.find((e) => e.name === name);
  ok('lily_pad stack', fishingStackForEntry263(junkEnt('lily_pad'), seq([0])).name === 'lily_pad' &&
    fishingStackForEntry263(junkEnt('lily_pad'), seq([0])).count === 1);
  const ink = fishingStackForEntry263(junkEnt('ink_sac'), seq([0]));
  ok('ink_sac stack count 10', ink.name === 'ink_sac' && ink.count === 10 && ink.damage === 0);
  const potion = fishingStackForEntry263(junkEnt('potion'), seq([0]));
  ok('water bottle junk stack is potion damage 0', potion.name === 'potion' && potion.potion === 'water' && potion.damage === 0);
  const lb0 = fishingStackForEntry263(junkEnt('leather_boots'), seq([0]));
  ok('leather_boots set_damage at f=0 -> floor(1*65) = 65 (26.3 SetItemDamageFunction)', lb0.damage === FISHING_MAX_DURABILITY.leather_boots, String(lb0.damage));
  const lb1 = fishingStackForEntry263(junkEnt('leather_boots'), seq([0.9999]));
  ok('leather_boots set_damage at f~0.9 -> 10% durability left', lb1.damage >= 6 && lb1.damage <= 7, String(lb1.damage));
  const fr0 = fishingStackForEntry263(junkEnt('fishing_rod'), seq([0]));
  ok('junk fishing_rod set_damage at f=0 -> 64 (no enchant, junk table only)', fr0.damage === FISHING_MAX_DURABILITY.fishing_rod && fr0.nbt === null, JSON.stringify(fr0));
  for (const name of ['bow', 'fishing_rod']) {
    const max = FISHING_MAX_DURABILITY[name];
    const lo = Math.floor(0.75 * max), hi = max;
    for (let seed = 1; seed <= 20; seed++) {
      const st = fishingStackForEntry263(treasureEnt(name), makeFishingRng(seed));
      ok(`${name} treasure set_damage within [${lo}, ${hi}] seed ${seed}`, st.damage >= lo && st.damage <= hi, String(st.damage));
    }
  }
  // treasure non-enchanted
  for (const n of ['name_tag', 'saddle', 'nautilus_shell']) {
    const st = fishingStackForEntry263(treasureEnt(n), seq([0]));
    ok(`${n} treasure stack has no nbt`, st.name === n && st.nbt === null && st.count === 1);
  }
  // required rods/bow/book enchants, valid pools and levels
  const maxById = new Map(FISHING_ENCHANTS263.map((e) => [e.id, e]));
  for (let seed = 1; seed <= 40; seed++) {
    const bow = fishingStackForEntry263(treasureEnt('bow'), makeFishingRng(seed));
    const rod = fishingStackForEntry263(treasureEnt('fishing_rod'), makeFishingRng(seed));
    const book = fishingStackForEntry263(treasureEnt('book'), makeFishingRng(seed));
    const ben = bow.nbt && bow.nbt.ench;
    const ren = rod.nbt && rod.nbt.ench;
    const ken = book.nbt && book.nbt.StoredEnchantments;
    ok(`bow enchanted seed ${seed}`, Array.isArray(ben) && ben.length > 0, JSON.stringify(bow.nbt));
    ok(`rod enchanted seed ${seed}`, Array.isArray(ren) && ren.length > 0, JSON.stringify(rod.nbt));
    ok(`book enchanted seed ${seed}`, Array.isArray(ken) && ken.length > 0, JSON.stringify(book.nbt));
    for (const e of ben || []) {
      const def = maxById.get(e.id);
      ok(`bow enchant ${e.id} valid for bow seed ${seed}`, !!def && def.items.includes('bow') && e.lvl >= 1 && e.lvl <= def.max, JSON.stringify(e));
    }
    for (const e of ren || []) {
      const def = maxById.get(e.id);
      ok(`rod enchant ${e.id} valid for rod seed ${seed}`, !!def && def.items.includes('fishing_rod') && e.lvl >= 1 && e.lvl <= def.max, JSON.stringify(e));
    }
    for (const e of ken || []) {
      const def = maxById.get(e.id);
      ok(`book enchant ${e.id} valid seed ${seed}`, !!def && e.lvl >= 1 && e.lvl <= def.max, JSON.stringify(e));
    }
  }
  ok('rollFishingEnchants263 for unknown item yields none', rollFishingEnchants263('cod', 30, seq([0.1, 0.1])).length === 0);
}

// ---- 6. full roll -> live stack round trip ---------------------------------
{
  const rng = makeFishingRng(12345);
  const categories = { fish: 0, junk: 0, treasure: 0 };
  const seen = new Set();
  const resolve = (name) => (rowByName.has(name) ? rowByName.get(name) : null);
  let bad = 0;
  for (let i = 0; i < 4000; i++) {
    const r = rollFishingLoot263({ rng, luck: 0, inOpenWater: true, biome: i % 2 ? 'jungle' : 'plains' });
    if (!r) { bad++; continue; }
    categories[r.category]++;
    seen.add(r.item.name);
    const live = fishingStackToLive263(r.item, resolve);
    if (!live || !Number.isFinite(live.id) || live.count < 1) { bad++; continue; }
    const mapped = itemName263(live.id, live.damage || 0).replace(/^minecraft:/, '');
    if (mapped !== r.item.name) { bad++; console.error('mismatch', r.item.name, live, mapped); }
  }
  ok('4000 full rolls: all produce a valid live stack', bad === 0, String(bad));
  ok('4000 full rolls hit fish, junk and treasure', categories.fish > 0 && categories.junk > 0 && categories.treasure > 0, JSON.stringify(categories));
  ok('fish is the most common category', categories.fish > categories.junk && categories.fish > categories.treasure, JSON.stringify(categories));
  const expectedNames = new Set(['cod', 'salmon', 'tropical_fish', 'pufferfish', 'name_tag', 'saddle', 'bow', 'fishing_rod', 'enchanted_book', 'nautilus_shell']);
  for (const e of FISHING263.tables.junk.entries) if (e.name !== 'bamboo') expectedNames.add(e.name);
  for (const n of expectedNames) ok(`rolls reach ${n}`, seen.has(n), JSON.stringify([...seen].sort()));
  ok('bamboo appears with jungle biomes in the mix', seen.has('bamboo'));
  // luck shifts the distribution toward treasure
  const rngA = makeFishingRng(777), rngB = makeFishingRng(777);
  const cntA = { fish: 0, junk: 0, treasure: 0 }, cntB = { fish: 0, junk: 0, treasure: 0 };
  for (let i = 0; i < 3000; i++) {
    cntA[rollFishingCategory263({ rng: rngA, luck: 0, inOpenWater: true }).category]++;
    cntB[rollFishingCategory263({ rng: rngB, luck: 10, inOpenWater: true }).category]++;
  }
  ok('luck 10 increases treasure rate vs luck 0', cntB.treasure > cntA.treasure * 2, JSON.stringify({ a: cntA, b: cntB }));
  ok('luck 10 keeps junk rate below luck 0', cntB.junk < cntA.junk, JSON.stringify({ a: cntA, b: cntB }));
  // rod-based luck path
  const r = rollFishingLoot263({ rng: makeFishingRng(5), rod: rodLuck3, playerLuck: 1, inOpenWater: true });
  ok('rollFishingLoot263 accepts rod + playerLuck', !!r && !!r.item);
}

// ---- 6b. exact 26.3 LootTable / EnchantmentHelper fishing rolls ----------
{
  const exactTables = load('app/data/mc263-structure-loot.json').tables;
  for (const [key, file] of [
    ['gameplay/fishing', 'tests/fixtures/263-data/data/minecraft/loot_table/gameplay/fishing.json'],
    ['gameplay/fishing/fish', 'tests/fixtures/263-data/data/minecraft/loot_table/gameplay/fishing/fish.json'],
    ['gameplay/fishing/junk', 'tests/fixtures/263-data/data/minecraft/loot_table/gameplay/fishing/junk.json'],
    ['gameplay/fishing/treasure', 'tests/fixtures/263-data/data/minecraft/loot_table/gameplay/fishing/treasure.json'],
  ]) {
    ok(`exact evaluator table ${key} is identical to the official 26.3 fixture`,
      JSON.stringify(exactTables[key]) === JSON.stringify(load(file)));
  }
  const r1 = rollFishingLoot263({ seed: 42, luck: 0, inOpenWater: true, biome: 'plains' });
  const r2 = rollFishingLoot263({ seed: 42, luck: 0, inOpenWater: true, biome: 'plains' });
  ok('JavaRandom seed reproduces exact fishing roll', JSON.stringify(r1) === JSON.stringify(r2) && r1.category === 'fish' && r1.item.name === 'salmon', JSON.stringify(r1));
  ok('seed 168 treasure bow has exact set_damage + ench (26.3 draw order)',
    (() => { const r = rollFishingLoot263({ seed: 168, inOpenWater: true, biome: 'plains' });
      return r.category === 'treasure' && r.item.name === 'bow' && r.item.damage === 353 &&
        Array.isArray(r.item.nbt?.ench) && r.item.nbt.ench.length === 1 && r.item.nbt.ench[0].id === 48 && r.item.nbt.ench[0].lvl === 4; })(),
    JSON.stringify(rollFishingLoot263({ seed: 168, inOpenWater: true, biome: 'plains' })));
  ok('seed 96 treasure enchanted book uses StoredEnchantments and real item name',
    (() => { const r = rollFishingLoot263({ seed: 96, inOpenWater: true, biome: 'plains' });
      return r.category === 'treasure' && r.item.name === 'enchanted_book' && r.item.count === 1 && r.item.damage === 0 &&
        Array.isArray(r.item.nbt?.StoredEnchantments) && r.item.nbt.StoredEnchantments.length === 2 &&
        r.item.nbt.StoredEnchantments[0].id === 80 && r.item.nbt.StoredEnchantments[0].lvl === 3; })(),
    JSON.stringify(rollFishingLoot263({ seed: 96, inOpenWater: true, biome: 'plains' })));
  ok('seed 374 treasure fishing rod enchanted with mending 1',
    (() => { const r = rollFishingLoot263({ seed: 374, inOpenWater: true, biome: 'plains' });
      return r.category === 'treasure' && r.item.name === 'fishing_rod' && r.item.damage === 52 &&
        Array.isArray(r.item.nbt?.ench) && r.item.nbt.ench[0].id === 78 && r.item.nbt.ench[0].lvl === 1; })(),
    JSON.stringify(rollFishingLoot263({ seed: 374, inOpenWater: true, biome: 'plains' })));
  let noWaterTreasure = 0;
  for (let seed = 1; seed <= 1500; seed++) {
    const r = rollFishingLoot263({ seed, luck: 0, inOpenWater: false, biome: 'plains' });
    if (r && r.category === 'treasure') noWaterTreasure++;
  }
  ok('in_open_water=false rejects the treasure entry (1500 JavaRandom seeds)', noWaterTreasure === 0, String(noWaterTreasure));
  let plainsBamboo = 0, jungleBamboo = 0;
  for (let seed = 1; seed <= 3000; seed++) {
    if (rollFishingLoot263({ seed, inOpenWater: true, biome: 'plains' }).item.name === 'bamboo') plainsBamboo++;
    if (rollFishingLoot263({ seed, inOpenWater: true, biome: 'jungle' }).item.name === 'bamboo') jungleBamboo++;
  }
  ok('bamboo biome condition is exact (none in plains, present in jungle)', plainsBamboo === 0 && jungleBamboo > 10, `${plainsBamboo}/${jungleBamboo}`);
  const cntLuck = (luck) => {
    const c = { fish: 0, junk: 0, treasure: 0 };
    for (let seed = 1; seed <= 1500; seed++) c[rollFishingLoot263({ seed, luck, inOpenWater: true, biome: 'plains' }).category]++;
    return c;
  };
  const l0 = cntLuck(0), l10 = cntLuck(10);
  ok('Luck of the Sea + luck upweights treasure and removes junk at luck 10 (exact floor weights)',
    l10.treasure > l0.treasure * 3 && l0.junk > 0 && l10.junk === 0, JSON.stringify({ l0, l10 }));
  const jb = rollFishingEnchants263('book', 30, new JavaRandom(7));
  const jb2 = rollFishingEnchants263('book', 30, new JavaRandom(7));
  ok('exact EnchantmentHelper book roll is deterministic and valid on_random_loot',
    JSON.stringify(jb) === JSON.stringify(jb2) && jb.length === 2 && jb[0].id === 34 && jb[0].lvl === 3 && jb[1].id === 3 && jb[1].lvl === 4,
    JSON.stringify(jb));
  const jbow = rollFishingEnchants263('bow', 30, new JavaRandom(7));
  ok('exact EnchantmentHelper bow roll uses bow-supported enchantments',
    JSON.stringify(jbow) === JSON.stringify([{ id: 48, lvl: 3 }, { id: 49, lvl: 1 }]), JSON.stringify(jbow));
  ok('exact EnchantmentHelper rod roll allows mending and a primary enchantment',
    rollFishingEnchants263('fishing_rod', 30, new JavaRandom(7)).some((e) => e.id === 78 && e.lvl === 1));
  let emptyBooks = 0;
  for (let seed = 1; seed <= 200; seed++) if (!rollFishingEnchants263('book', 30, new JavaRandom(seed)).length) emptyBooks++;
  ok('all 200 exact book rolls produce at least one enchantment', emptyBooks === 0, String(emptyBooks));
  ok('junk fishing_rod has no enchantment while treasure fishing_rod does (table ownership)',
    fishingStackForEntry263(FISHING263.tables.junk.entries.find((e) => e.name === 'fishing_rod'), () => 0).nbt === null &&
    Array.isArray(fishingStackForEntry263(FISHING263.tables.treasure.entries.find((e) => e.name === 'fishing_rod'), () => 0).nbt?.ench));
}

// ---- 7. FishingHook timings ------------------------------------------------
ok('FISH_HOOK_TIMING matches 26.3 source', FISH_HOOK_TIMING.luredMin === 100 && FISH_HOOK_TIMING.luredMax === 600 &&
  FISH_HOOK_TIMING.hookedMin === 20 && FISH_HOOK_TIMING.hookedMax === 80 &&
  FISH_HOOK_TIMING.nibbleMin === 20 && FISH_HOOK_TIMING.nibbleMax === 40 &&
  FISH_HOOK_TIMING.lureTicksPerLevel === 100);
ok('wait min 100 with r=0', fishingWaitTicks263(seq([0]), 0) === 100);
ok('wait max 600 with r=0.999999', fishingWaitTicks263(seq([0.999999]), 0) === 600);
ok('wait subtracts lure (Lure II: 200)', fishingWaitTicks263(seq([0]), 200) === 0 && fishingWaitTicks263(seq([0.999999]), 200) === 400);
ok('hooked stage 20..80', fishingHookedTicks263(seq([0])) === 20 && fishingHookedTicks263(seq([0.999999])) === 80);
ok('nibble 20..40', fishingNibbleTicks263(seq([0])) === 20 && fishingNibbleTicks263(seq([0.999999])) === 40);
ok('fishing speed: calm day = 1', fishingSpeed263(seq([0.9, 0.9]), { rainingAt: false, canSeeSky: true }) === 1);
ok('fishing speed: rain can add 1', fishingSpeed263(seq([0.1, 0.9]), { rainingAt: true, canSeeSky: true }) === 2);
ok('fishing speed: covered sky can subtract 1', fishingSpeed263(seq([0.9, 0.1]), { rainingAt: false, canSeeSky: false }) === 0);
ok('fishing speed: rain + covered = 1', fishingSpeed263(seq([0.1, 0.1]), { rainingAt: true, canSeeSky: false }) === 1);
ok('fishing speed: rain draw alone does not add speed without rain', fishingSpeed263(seq([0.1, 0.9]), { rainingAt: false, canSeeSky: true }) === 1);
ok('fishing speed: covered draw alone does not subtract with open sky', fishingSpeed263(seq([0.1, 0.1]), { rainingAt: true, canSeeSky: true }) === 2);
{
  const vals = [0.9, 0.9];
  let calls = 0;
  const rng = () => vals[calls++] ?? 0;
  fishingSpeed263(rng, { rainingAt: false, canSeeSky: true });
  ok('fishing speed draws two floats every tick (rain check, then sky check)', calls === 2, String(calls));
}

// ---- 8. open water, packets, reel damage ----------------------------------
{
  const s = {
    blocks: [{ name: 'air' }, { name: 'stone' }],
    cells: new Map(),
    getBlock(x, y, z) { return this.cells.get(x + ',' + y + ',' + z) || 0; },
  };
  const water = (9 << 4), stone = (1 << 4);
  for (let dx = -2; dx <= 2; dx++) for (let dz = -2; dz <= 2; dz++) {
    s.cells.set(dx + ',63,' + dz, water);
    s.cells.set(dx + ',64,' + dz, water);
  }
  ok('open water when the 5x5 water layers are open to the sky', fishingOpenWater263(s, 0.5, 64.5, 0.5) === true);
  s.cells.set('1,66,0', stone);
  ok('a solid block 2 above breaks open water', fishingOpenWater263(s, 0.5, 64.5, 0.5) === false);
  s.cells.delete('1,66,0');
  s.cells.set('1,63,0', 0);
  ok('a hole in the water layer below breaks open water', fishingOpenWater263(s, 0.5, 64.5, 0.5) === false);
  s.cells.set('1,63,0', water);
  s.cells.set('2,64,0', 0);
  ok('a hole at the edge of the 5x5 layer breaks open water', fishingOpenWater263(s, 0.5, 64.5, 0.5) === false);
  s.cells.set('2,64,0', water);
  // 3x3 water with air in the outer ring is not open water in 26.3
  const narrow = { blocks: [{ name: 'air' }, { name: 'stone' }], cells: new Map(), getBlock(x, y, z) { return this.cells.get(x + ',' + y + ',' + z) || 0; } };
  for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
    narrow.cells.set(dx + ',63,' + dz, water);
    narrow.cells.set(dx + ',64,' + dz, water);
  }
  ok('a 3x3 water column is not open water (needs 5x5)', fishingOpenWater263(narrow, 0.5, 64.5, 0.5) === false);
  // lily pad (legacy id 111) counts as ABOVE_WATER
  s.cells.set('1,65,1', 111 << 4);
  ok('a lily pad above the water keeps open water', fishingOpenWater263(s, 0.5, 64.5, 0.5) === true);
  s.cells.delete('1,65,1');
  // hook one block above a 5x5 water source layer: y-1 water, y..y+2 air
  for (let dx = -2; dx <= 2; dx++) for (let dz = -2; dz <= 2; dz++) s.cells.delete(dx + ',64,' + dz);
  ok('hook one block above a 5x5 water source layer is open water', fishingOpenWater263(s, 0.5, 64.5, 0.5) === true);
  s.cells.set('0,66,0', water); // water above air layers is INVALID
  ok('water above air layers is not open water', fishingOpenWater263(s, 0.5, 64.5, 0.5) === false);
  s.cells.delete('0,66,0');
  for (let dx = -2; dx <= 2; dx++) for (let dz = -2; dz <= 2; dz++) s.cells.set(dx + ',64,' + dz, water);
  // flowing water (legacy id 8) is not a source and breaks open water
  const flow = { blocks: [{ name: 'air' }, { name: 'stone' }], cells: new Map(), getBlock(x, y, z) { return this.cells.get(x + ',' + y + ',' + z) || 0; } };
  for (let dx = -2; dx <= 2; dx++) for (let dz = -2; dz <= 2; dz++) {
    flow.cells.set(dx + ',63,' + dz, water);
    flow.cells.set(dx + ',64,' + dz, water);
  }
  flow.cells.set('1,64,0', 8 << 4);
  ok('flowing water (not a source) breaks open water', fishingOpenWater263(flow, 0.5, 64.5, 0.5) === false);
  const dry = { blocks: [{ name: 'air' }], getBlock: () => 0 };
  ok('air hook is not open water', fishingOpenWater263(dry, 0.5, 64.5, 0.5) === false);
}
{
  const ent = getEntity263ByName('fishing_bobber');
  const pkt = fishingBobberPacket263(1234, 1.5, 65, 2.5, 1);
  ok('bobber 26.3 registry entry 160 0.25x0.25', ent && ent.id === 160 && ent.width === 0.25 && ent.height === 0.25);
  ok('bobber spawn packet keeps type 90 + 26.3 fields', pkt.type === 90 && pkt.name263 === 'minecraft:fishing_bobber' &&
    pkt.entity263.id === 160 && pkt.entity263.name === 'fishing_bobber' && pkt.entity263.width === 0.25 && pkt.entity263.height === 0.25);
  ok('reel damage: bite = 1', fishingReelDamage263({ state: 'bite' }) === 1);
  ok('reel damage: nibble counter > 0 = 1', fishingReelDamage263({ state: 'wait', nibble: 12 }) === 1);
  ok('reel damage: hooked entity = 5 / item = 3', fishingReelDamage263({ hookedEntity: true }) === 5 && fishingReelDamage263({ hookedEntity: true, hookedItem: true }) === 3);
  ok('reel damage: empty wait/fly = 0', fishingReelDamage263({ state: 'wait' }) === 0 && fishingReelDamage263({ state: 'fly' }) === 0);
  ok('reel damage: onGround overrides to 2', fishingReelDamage263({ state: 'fly', onGround: true }) === 2 && fishingReelDamage263({ state: 'bite', onGround: true }) === 2 && fishingReelDamage263({ hookedEntity: true, onGround: true }) === 2);
}

console.log(`fishing263: ${passed} passed, ${failed} failed`);
if (failed) {
  for (const f of failures.slice(0, 30)) console.log('  FAIL ' + f);
  process.exit(1);
}
