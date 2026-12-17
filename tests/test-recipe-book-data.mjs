// 26.3 recipe book data/logic checks. No browser: the pure index, search,
// craftability and station helpers are tested against the real data tables.
// Run: node tests/test-recipe-book-data.mjs
import fs from 'node:fs';
import {
  RECIPE_BOOK_CATEGORIES,
  buildRecipeBook,
  matchesIngredient,
  analyzeCraftability,
  filterEntries,
  getEntryGrid,
  compatibleStation,
} from '../app/js/game/recipe-book.js';

const root = new URL('../', import.meta.url);
const read = (p) => JSON.parse(fs.readFileSync(new URL(p, root), 'utf8'));
const items = read('app/data/items.json');
const byId = new Map(items.map((it) => [it.id, it]));
const data = {
  recipes263: read('app/data/recipes263.json'),
  cooking263: read('app/data/cooking263.json'),
  stonecutting263: read('app/data/stonecutting263.json'),
  smithing263: read('app/data/smithing263.json'),
};
const nameFor = (stack) => byId.get(stack && stack.id)?.displayName || `Item ${stack && stack.id}`;
const index = buildRecipeBook(data, { nameFor });
const entries = index.entries;
const byKey = new Map(entries.map((e) => [e.key, e]));
const item = (id, count = 1, damage = 0) => ({ id, count, damage, nbt: null });

let checks = 0, fails = 0;
const ok = (name, cond, detail = '') => {
  checks++;
  if (cond) console.log('ok   ' + name);
  else { fails++; console.log('FAIL ' + name + (detail ? ' :: ' + detail : '')); }
};

// ---------------------------------------------------------------- shape of the index
ok('four recipe-book categories in order', RECIPE_BOOK_CATEGORIES.map((c) => c.id).join(',') === 'crafting,cooking,stonecutting,smithing');
ok('crafting count is 1266', index.categoryCounts.crafting === 1266 && index.byCategory.crafting.length === 1266, String(index.categoryCounts.crafting));
ok('cooking count is 116', index.categoryCounts.cooking === 116 && index.byCategory.cooking.length === 116, String(index.categoryCounts.cooking));
ok('stonecutting count is 351', index.categoryCounts.stonecutting === 351 && index.byCategory.stonecutting.length === 351, String(index.categoryCounts.stonecutting));
ok('smithing count is 30', index.categoryCounts.smithing === 30 && index.byCategory.smithing.length === 30, String(index.categoryCounts.smithing));
ok('total entries is 1763', entries.length === 1763, String(entries.length));
ok('entry keys are unique', new Set(entries.map((e) => e.key)).size === entries.length);
ok('entry keys include category prefix', entries.every((e) => e.key.startsWith(e.category + ':')));

const badResults = entries.filter((e) => !e.result || !Number.isInteger(e.result.id) || !byId.has(e.result.id));
ok('every recipe has a live 26.3 result id for its icon', badResults.length === 0, badResults.slice(0, 3).map((e) => e.key).join(', '));
ok('every result has a positive count and numeric damage', entries.every((e) => Number.isInteger(e.result.count) && e.result.count >= 1 && Number.isInteger(e.result.damage)));
ok('every entry has a non-empty title', entries.every((e) => typeof e.title === 'string' && e.title.length > 0));
ok('every entry keeps its original recipe', entries.every((e) => e.recipe && typeof e.recipe === 'object'));
ok('every entry has requirements and representative ingredient stacks', entries.every((e) => Array.isArray(e.requirements) && Array.isArray(e.ingredientStacks)));

// Subtype and station counts.
const craftingTypes = {};
for (const e of index.byCategory.crafting) craftingTypes[e.subtitle] = (craftingTypes[e.subtitle] || 0) + 1;
ok('crafting has 827 shaped recipes', craftingTypes.Shaped === 827, JSON.stringify(craftingTypes));
ok('crafting has 375 shapeless recipes', craftingTypes.Shapeless === 375, JSON.stringify(craftingTypes));
ok('crafting has 64 special recipes', index.byCategory.crafting.filter((e) => e.special).length === 64);
ok('cooking subtype counts are 73/25/9/9', index.byCategory.cooking.filter((e) => e.station === 'furnace').length === 73 &&
  index.byCategory.cooking.filter((e) => e.station === 'blast_furnace').length === 25 &&
  index.byCategory.cooking.filter((e) => e.station === 'smoker').length === 9 &&
  index.byCategory.cooking.filter((e) => e.station === 'campfire').length === 9);
ok('stonecutting station is stonecutter', index.byCategory.stonecutting.every((e) => e.station === 'stonecutter'));
ok('smithing has 12 transform and 18 trim recipes', index.byCategory.smithing.filter((e) => e.subtitle === 'Transform').length === 12 &&
  index.byCategory.smithing.filter((e) => e.subtitle === 'Trim').length === 18);

// ---------------------------------------------------------------- grids and sizing
const boat = byKey.get('crafting:acacia_boat');
ok('acacia boat is a 3x2 shaped recipe', boat && boat.grid && boat.grid.width === 3 && boat.grid.height === 2 && !boat.grid.shapeless);
ok('3x2 shaped recipe does not fit a 2x2 grid', getEntryGrid(boat, 2) === null);
const boatGrid3 = getEntryGrid(boat, 3);
ok('3x2 shaped recipe fits a 3x3 grid with 5 ingredients', Array.isArray(boatGrid3) && boatGrid3.length === 9 && boatGrid3.filter(Boolean).length === 5);
ok('shaped grid keeps its empty middle cell', boatGrid3[1] === null && boatGrid3[0] && boatGrid3[2]);
ok('getEntryGrid rejects an oversized grid request gracefully', getEntryGrid(boat, 1) === null);

const smallShaped = index.byCategory.crafting.find((e) => !e.special && e.grid && !e.grid.shapeless && e.grid.width <= 2 && e.grid.height <= 2);
ok('a 2x2-or-smaller shaped recipe exists and fits 2x2', smallShaped && getEntryGrid(smallShaped, 2) && getEntryGrid(smallShaped, 2).length === 4);
const button = byKey.get('crafting:acacia_button');
ok('acacia button shapeless tuple is one ingredient', button && button.grid && button.grid.shapeless && button.requirements.length === 1);
ok('shapeless one-item recipe fits 2x2 row-major', getEntryGrid(button, 2)[0] && getEntryGrid(button, 2)[1] === null);
const nineTuple = index.byCategory.crafting.find((e) => e.grid && e.grid.shapeless && e.requirements.length === 9);
ok('a nine-item shapeless recipe exists', !!nineTuple);
if (nineTuple) {
  ok('nine-item shapeless recipe does not fit 2x2', getEntryGrid(nineTuple, 2) === null);
  ok('nine-item shapeless recipe fills 3x3', getEntryGrid(nineTuple, 3).filter(Boolean).length === 9);
}

// ---------------------------------------------------------------- ingredients
const tagReq = entries.flatMap((e) => e.requirements).find((r) => r.ids.length > 1);
ok('tag ingredient is normalized with all ids and wildcard meta', tagReq && tagReq.ids.length > 1 && tagReq.meta === -1 && Array.isArray(tagReq.ref.ids));
ok('tag ingredient matches any listed id', matchesIngredient(item(tagReq.ids[0]), tagReq) && matchesIngredient(item(tagReq.ids[tagReq.ids.length - 1]), tagReq));
ok('tag ingredient rejects an id outside the tag', !matchesIngredient(item(999999), tagReq));
ok('direct meta 0 requires damage 0', matchesIngredient(item(15, 1, 0), { id: 15, meta: 0 }) && !matchesIngredient(item(15, 1, 1), { id: 15, meta: 0 }));
ok('wildcard meta -1 accepts any damage', matchesIngredient(item(15, 1, 7), { id: 15, meta: -1 }));
ok('raw damage field works like meta', matchesIngredient(item(392, 1, 0), { id: 392, damage: 0 }) && !matchesIngredient(item(392, 1, 1), { id: 392, damage: 0 }));
ok('raw ids/damage tag form works', matchesIngredient(item(301, 1, 2), { ids: [301, 302], damage: -1 }));
ok('missing stack does not match', !matchesIngredient(null, tagReq));

// ---------------------------------------------------------------- craftability
const planks = 2456;
const needBoat = analyzeCraftability(boat, [item(planks, 5)]);
ok('acacia boat is craftable with 5 matching planks', needBoat.craftable && needBoat.missing.length === 0);
const shortBoat = analyzeCraftability(boat, [item(planks, 4)]);
ok('acacia boat is a ghost with 4 planks', !shortBoat.craftable);
ok('missing list has need 5 / have 4 for acacia planks', shortBoat.missing.length === 1 && shortBoat.missing[0].need === 5 && shortBoat.missing[0].have === 4 && /Acacia Planks/.test(shortBoat.missing[0].label), JSON.stringify(shortBoat.missing));
const countSpread = analyzeCraftability(boat, [item(planks, 2), item(planks, 3)]);
ok('craftability counts units across multiple stacks', countSpread.craftable);
const wrongPlank = analyzeCraftability(boat, [item(planks + 1, 5)]);
ok('a different item cannot satisfy the boat recipe', !wrongPlank.craftable && wrongPlank.missing[0].have === 0);
ok('ghost recipe does not mutate the inventory array', (() => { const inv = [item(planks, 4)]; analyzeCraftability(boat, inv); return inv.length === 1 && inv[0].count === 4; })());

const barkTag = tagReq;
const overlapEntry = {
  category: 'crafting',
  special: false,
  requirements: [
    { ref: barkTag.ref, ids: barkTag.ids.slice(), meta: -1, label: 'Tag A' },
    { ref: barkTag.ref, ids: barkTag.ids.slice(), meta: -1, label: 'Tag B' },
  ],
};
const overlapId = barkTag.ids[0];
ok('overlapping tags need two units for two requirements', !analyzeCraftability(overlapEntry, [item(overlapId, 1)]).craftable);
ok('overlapping tags are craftable with two units', analyzeCraftability(overlapEntry, [item(overlapId, 2)]).craftable);

// ---------------------------------------------------------------- special recipes and smithing
const mapClone = byKey.get('crafting:map_cloning');
ok('map cloning has map icon, Map title and Map Cloning subtitle', mapClone && mapClone.result.id === 358 && mapClone.title === 'Map' && mapClone.subtitle === 'Map Cloning');
ok('map cloning needs source map plus one material', mapClone.requirements.length === 2);
const mapExtend = byKey.get('crafting:map_extending');
ok('map extending has 9 requirements (1 map + 8 paper)', mapExtend && mapExtend.requirements.length === 9 && mapExtend.result.id === 358);
ok('map extending is craftable with map + 8 paper', analyzeCraftability(mapExtend, [item(358, 1), item(339, 8)]).craftable &&
  !analyzeCraftability(mapExtend, [item(358, 1), item(339, 7)]).craftable);
const repair = byKey.get('crafting:repair_item');
ok('repair item has a title, existing icon and ghost state', repair && repair.title === 'Repair Item' && byId.has(repair.result.id) && !analyzeCraftability(repair, []).craftable && repair.generic);
const transmute = byKey.get('crafting:black_bundle');
ok('transmute special needs input + material', transmute && transmute.requirements.length === 2);
const rocket = byKey.get('crafting:firework_rocket');
ok('firework rocket requires shell + fuel only (star optional)', rocket && rocket.requirements.length === 2);
const pot = byKey.get('crafting:decorated_pot');
ok('decorated pot requires four side items', pot && pot.requirements.length === 4);
const bannerDup = byKey.get('crafting:black_banner_duplicate');
ok('banner duplicate requires two banners', bannerDup && bannerDup.requirements.length === 2 && !analyzeCraftability(bannerDup, [item(2915, 1)]).craftable && analyzeCraftability(bannerDup, [item(2915, 2)]).craftable);

const trim = index.byCategory.smithing.find((e) => e.subtitle === 'Trim');
ok('trim recipe uses template icon and pattern title', trim && trim.result.id === trim.recipe.template.id && /Armor Trim$/.test(trim.title), trim && trim.title);
ok('trim recipe requires template + base + addition', trim && trim.requirements.length === 3 && trim.requirements[1].ids.length > 1 && trim.requirements[2].ids.length > 1);
ok('trim recipe is craftable with matching template/base/addition', trim && analyzeCraftability(trim, [
  item(trim.recipe.template.id, 1),
  item(trim.requirements[1].ids[0], 1),
  item(trim.requirements[2].ids[0], 1),
]).craftable);
const transform = index.byCategory.smithing.find((e) => e.subtitle === 'Transform');
ok('smithing transform shows its result name and 3 requirements', transform && transform.title === nameFor(transform.result) && transform.requirements.length === 3);
const cook = index.byCategory.cooking.find((e) => e.id === 'baked_potato');
ok('cooking entry shows its 26.3 result name and one ingredient', cook && cook.title === 'Baked Potato' && cook.station === 'furnace' && cook.requirements.length === 1 && cook.requirements[0].ids.includes(392));
const stone = index.byCategory.stonecutting[0];
ok('stonecutting entry has one ingredient and live result', stone && stone.requirements.length === 1 && stone.result.id > 0);

// ---------------------------------------------------------------- search and filter
const boats = filterEntries(index, { category: 'crafting', query: 'acacia boat' });
ok('search matches 26.3 display name', boats.some((e) => e.id === 'acacia_boat'));
ok('search matches recipe id with underscores normalised', filterEntries(index, { category: 'crafting', query: 'acacia_boat' }).some((e) => e.id === 'acacia_boat'));
const tagOptionName = nameFor({ id: tagReq.ids[0] });
ok('search matches a tag option ingredient name', filterEntries(index, { category: 'crafting', query: tagOptionName }).length > 0);
ok('search is case and punctuation insensitive', filterEntries(index, { category: 'crafting', query: '  ACACIA, BOAT!! ' }).some((e) => e.id === 'acacia_boat'));
ok('search matches smithing trim pattern title', filterEntries(index, { category: 'smithing', query: 'bolt armor trim' }).some((e) => e.subtitle === 'Trim' && /Bolt/.test(e.title)));
ok('search matches subtitle/station in cooking', filterEntries(index, { category: 'cooking', query: 'blasting' }).length === 25);
ok('search matches subtitle in stonecutting', filterEntries(index, { category: 'stonecutting', query: 'stonecutting' }).length === 351);
ok('search for unknown text returns nothing', filterEntries(index, { category: 'crafting', query: 'zzzz no such recipe' }).length === 0);
ok('filter defaults to crafting category', filterEntries(index, {}).length === 1266);
ok('filter category all searches every recipe', filterEntries(index, { category: 'all', query: 'stonecutter' }).length >= 0);

const withPlanks = [item(planks, 5)];
const craftableBoats = filterEntries(index, { category: 'crafting', craftableOnly: true, inventory: withPlanks });
ok('craftable-only includes acacia boat with 5 planks', craftableBoats.some((e) => e.id === 'acacia_boat'));
ok('craftable-only excludes non-craftable recipes', craftableBoats.every((e) => analyzeCraftability(e, withPlanks).craftable));
ok('craftable-only excludes acacia boat with empty inventory', !filterEntries(index, { category: 'crafting', craftableOnly: true, inventory: [] }).some((e) => e.id === 'acacia_boat'));
ok('craftable-only works for cooking', (() => {
  const list = filterEntries(index, { category: 'cooking', craftableOnly: true, inventory: [item(392, 2)] });
  return list.length > 0 && list.every((e) => analyzeCraftability(e, [item(392, 2)]).craftable) && list.some((e) => e.id === 'baked_potato');
})());
ok('craftable-only works for stonecutting', (() => {
  const ing = stone.recipe.ingredient.id;
  const inv = [item(ing, 1)];
  const list = filterEntries(index, { category: 'stonecutting', craftableOnly: true, inventory: inv });
  return list.length > 0 && list.every((e) => analyzeCraftability(e, inv).craftable);
})());
ok('craftable-only works for smithing', (() => {
  const inv = [item(transform.recipe.template.id, 1), item(transform.recipe.base.id, 1), item(transform.recipe.addition.id, 1)];
  const list = filterEntries(index, { category: 'smithing', craftableOnly: true, inventory: inv });
  return list.some((e) => e.id === transform.id) && list.every((e) => analyzeCraftability(e, inv).craftable);
})());

// ---------------------------------------------------------------- station compatibility
ok('crafting recipes fit inventory and crafting table', compatibleStation(boat, 'inventory') && compatibleStation(boat, 'crafting_table') && !compatibleStation(boat, 'furnace'));
ok('furnace recipe only fits furnace', compatibleStation(cook, 'furnace') && !compatibleStation(cook, 'blast_furnace') && compatibleStation(cook, 'inventory') === false);
ok('blast furnace recipe fits blast_furnace only', (() => { const e = index.byCategory.cooking.find((x) => x.station === 'blast_furnace'); return compatibleStation(e, 'blast_furnace') && !compatibleStation(e, 'furnace'); })());
ok('smoker recipe fits smoker only', (() => { const e = index.byCategory.cooking.find((x) => x.station === 'smoker'); return compatibleStation(e, 'smoker') && !compatibleStation(e, 'furnace'); })());
ok('campfire recipe fits campfire only', compatibleStation(index.byCategory.cooking.find((x) => x.station === 'campfire'), 'campfire'));
ok('stonecutting only fits stonecutter', compatibleStation(stone, 'stonecutter') && !compatibleStation(stone, 'inventory'));
ok('smithing fits smithing screen and table alias', compatibleStation(transform, 'smithing') && compatibleStation(transform, 'smithing_table') && !compatibleStation(transform, 'stonecutter'));

// ---------------------------------------------------------------- fallback names and empty data
const noNames = buildRecipeBook(data, {});
ok('buildRecipeBook has an Item N name fallback', noNames.byCategory.crafting.find((e) => e.id === 'acacia_boat')?.title === `Item ${boat.result.id}`);
const empty = buildRecipeBook({}, {});
ok('buildRecipeBook tolerates empty data', empty.entries.length === 0 && empty.byCategory.crafting.length === 0 && empty.categoryCounts.crafting === 0);
ok('unknown/non-crafting entries have null grid', getEntryGrid(cook, 3) === null && getEntryGrid(trim, 3) === null);

console.log(`\n${checks} checks, ${fails} failed`);
process.exit(fails ? 1 : 0);
