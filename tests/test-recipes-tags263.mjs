// Item-12 part 8: recipes263 rebuilt from the real 26.3 client jar recipes and
// the real 26.3 item tags (236 tags in mc263-tags.json), with no leftover /
// fallback tags and byte-identical deterministic rebuilds.
// Run: node tests/test-recipes-tags263.mjs
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const readJson = (rel) => JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8'));
const sha = (rel) => crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, rel))).digest('hex');
let checks = 0, failed = 0;
const ok = (name, cond, got) => {
  checks++;
  if (cond) { console.log('ok   ' + name); return true; }
  failed++;
  console.log('FAIL ' + name + (got === undefined ? '' : '  (got ' + JSON.stringify(got) + ')'));
  return false;
};
const eq = (name, a, b) => ok(name + ' = ' + JSON.stringify(b), a === b, a);

function readZip(buf) {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65535); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  const total = buf.readUInt16LE(eocd + 10), cd = buf.readUInt32LE(eocd + 16);
  const entries = new Map();
  let p = cd;
  for (let n = 0; n < total; n++) {
    const method = buf.readUInt16LE(p + 10), size = buf.readUInt32LE(p + 20);
    const nl = buf.readUInt16LE(p + 28), el = buf.readUInt16LE(p + 30), cl = buf.readUInt16LE(p + 32);
    const lo = buf.readUInt32LE(p + 42);
    entries.set(buf.toString('utf8', p + 46, p + 46 + nl), { method, size, lo });
    p += 46 + nl + el + cl;
  }
  return {
    names: () => [...entries.keys()],
    read(name) {
      const e = entries.get(name);
      if (!e) return null;
      const nl = buf.readUInt16LE(e.lo + 26), el = buf.readUInt16LE(e.lo + 28);
      const raw = buf.subarray(e.lo + 30 + nl + el, e.lo + 30 + nl + el + e.size);
      return e.method === 0 ? Buffer.from(raw) : zlib.inflateRawSync(raw);
    },
  };
}

const TAGS = readJson('app/data/mc263-tags.json');
const itemTags = TAGS.tags.item;
const items = readJson('app/data/items.json');
const recipes = readJson('app/data/recipes263.json');
const cooking = readJson('app/data/cooking263.json');
const stonecutting = readJson('app/data/stonecutting263.json');
const smithing = readJson('app/data/smithing263.json');
const loot = readJson('app/data/loot263.json');
const JAR_PATH = path.join(ROOT, 'external/vanilla263/client.jar');
const jarPresent = fs.existsSync(JAR_PATH);
const jar = jarPresent ? readZip(fs.readFileSync(JAR_PATH)) : null;
if (!jarPresent) {
  console.log('note: external/vanilla263/client.jar absent; jar-vs-data comparison skipped (checked-in outputs still validated)');
}

// ---- 1. real 26.3 tag table ------------------------------------------------
eq('real item tag count', Object.keys(itemTags).length, 236);
eq('tag table unknown values', TAGS.unknownValues.length, 0);
eq('tag table unresolved refs', TAGS.unresolvedRefs.length, 0);
const badTags = Object.entries(itemTags).filter(([, v]) => !Array.isArray(v.values) || !Array.isArray(v.resolved));
eq('every real item tag has raw values and resolved list', badTags.length, 0);
const tagNamesAll = new Set(Object.keys(itemTags));
ok('real tag names are bare resource paths', [...tagNamesAll].every((k) => !k.startsWith('minecraft:') && !k.endsWith('.json')));

const jarRecipes = new Map(), jarBlocks = new Set();
const types = {};
if (jarPresent) {
// ---- 2. jar recipes + all tag references resolve ----------------------------
for (const name of jar.names().sort()) {
  if (name.startsWith('data/minecraft/recipe/') && name.endsWith('.json')) {
    const id = name.slice('data/minecraft/recipe/'.length, -5);
    const j = JSON.parse(jar.read(name).toString('utf8'));
    jarRecipes.set(id, j);
    types[j.type] = (types[j.type] || 0) + 1;
  }
  if (name.startsWith('data/minecraft/loot_table/blocks/') && name.endsWith('.json')) {
    jarBlocks.add(name.slice('data/minecraft/loot_table/blocks/'.length, -5));
  }
}
eq('jar recipe file count', jarRecipes.size, 2042);
eq('recipes263 crafting count matches jar crafting recipes',
  recipes.count, Object.entries(types).filter(([t]) => t.startsWith('minecraft:crafting')).reduce((s, [, n]) => s + n, 0));
eq('cooking263 counts match jar smelting/blasting/smoking/campfire',
  [cooking.smelting.length, cooking.blasting.length, cooking.smoking.length, cooking.campfire.length].join(','),
  [types['minecraft:smelting'], types['minecraft:blasting'], types['minecraft:smoking'], types['minecraft:campfire_cooking']].join(','));
eq('stonecutting263 count matches jar', stonecutting.count, types['minecraft:stonecutting']);
eq('smithing263 counts match jar', smithing.transform.length + ',' + smithing.trim.length,
  types['minecraft:smithing_transform'] + ',' + types['minecraft:smithing_trim']);
eq('loot263 block table count matches jar', loot.blockCount, jarBlocks.size);

const cleanRefs = [];
function walkTags(v) {
  if (typeof v === 'string') { if (v.startsWith('#')) cleanRefs.push(v.replace(/^#/, '').replace(/^minecraft:/, '')); }
  else if (Array.isArray(v)) v.forEach(walkTags);
  else if (v && typeof v === 'object') {
    for (const [k, x] of Object.entries(v)) if (k !== 'pattern') walkTags(x); // pattern rows use '#' as a shape char
  }
}
for (const j of jarRecipes.values()) walkTags(j);
const realRefs = [...new Set(cleanRefs)].sort();
ok('jar recipes reference real item tags', realRefs.length > 0 && realRefs.every((t) => Object.prototype.hasOwnProperty.call(itemTags, t)),
  realRefs.filter((t) => !Object.prototype.hasOwnProperty.call(itemTags, t)));
eq('direct recipe tag reference count in jar', realRefs.length, 44);
const nestedRefs = [];
for (const v of Object.values(itemTags)) {
  for (const raw of v.values || []) {
    const id = typeof raw === 'string' ? raw : raw && raw.id;
    if (id && id.startsWith('#')) nestedRefs.push(id.slice(1).replace(/^minecraft:/, ''));
  }
}
ok('every nested real tag reference resolves in the real item tag table',
  nestedRefs.length > 0 && nestedRefs.every((t) => Object.prototype.hasOwnProperty.call(itemTags, t)),
  [...new Set(nestedRefs.filter((t) => !Object.prototype.hasOwnProperty.call(itemTags, t)))]);

}

// ---- 3. recipes263 has real resolved ids, no tag strings or unknown ids -----
const itemIds = new Set(items.map((r) => r.id | 0));
const itemNames263 = new Set(readJson('app/data/mc263-items.json').items.map((x) => x.name));
let literalTags = 0, badIds = 0, ingredients = 0;
function checkIng(ing) {
  if (!ing || typeof ing !== 'object') { badIds++; return; }
  const ids = Array.isArray(ing.ids) ? ing.ids : (ing.id !== undefined ? [ing.id] : []);
  if (!ids.length) badIds++;
  for (const id of ids) {
    ingredients++;
    if (typeof id === 'string' && id.startsWith('#')) literalTags++;
    if (!Number.isInteger(id) || !itemIds.has(id)) badIds++;
  }
}
const checkRecipeList = (list) => {
  for (const r of list) {
    if (r.type === 'minecraft:crafting_shaped') {
      for (const ing of Object.values(r.key || {})) checkIng(ing);
    } else if (r.type === 'minecraft:crafting_shapeless') {
      for (const ing of r.ingredients || []) checkIng(ing);
    } else {
      for (const k of ['banner', 'target', 'shell', 'fuel', 'star', 'dye', 'trail', 'twinkle', 'map', 'source', 'input', 'back', 'front', 'left', 'right', 'material']) {
        if (r[k] !== undefined) checkIng(r[k]);
      }
      for (const ing of Object.values(r.shapes || {})) checkIng(ing);
    }
  }
};
checkRecipeList(recipes.recipes);
for (const r of stonecutting.recipes) checkIng(r.ingredient);
for (const r of smithing.transform) { checkIng(r.template); checkIng(r.base); checkIng(r.addition); }
for (const r of smithing.trim) { checkIng(r.template); checkIng(r.base); checkIng(r.addition); }
for (const kind of ['smelting', 'blasting', 'smoking', 'campfire']) for (const r of cooking[kind]) checkIng(r.ingredient);
eq('recipes263 contains no unresolved tag strings', literalTags, 0);
eq('all expanded recipe ingredient ids exist in items.json', badIds, 0);
ok('recipe ingredients were expanded from real tags', ingredients > 0);

// Spot-check a real tag expansion: acacia_boat '#' -> #planks -> acacia_planks id.
const acacia = recipes.recipes.find((r) => r.id === 'acacia_boat');
const acaciaId = items.find((r) => (r.name263 || r.name) === 'acacia_planks')?.id;
ok('acacia_boat plank key expanded from real #planks tag', acacia && acaciaId !== undefined &&
  acacia.key && acacia.key['#'] && acacia.key['#'].id === acaciaId, JSON.stringify(acacia?.key));
if (jarPresent) {
const tagIngredientRecipes = [];
for (const j of jarRecipes.values()) {
  const rrefs = [];
  (function walk(v) {
    if (typeof v === 'string') { if (v.startsWith('#')) rrefs.push(v.replace(/^#/, '').replace(/^minecraft:/, '')); }
    else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) if (k !== 'pattern') walk(x);
  })(j);
  if (rrefs.length) tagIngredientRecipes.push([j, rrefs]);
}
ok('jar has recipes that use tags', tagIngredientRecipes.length > 100);

// Verify every real tag reference was actually expanded to live ids wherever
// the tag has at least one live item value, using one sample per tag.
let tagExpansionChecked = 0, tagExpansionBad = 0;
const recipeById = new Map(recipes.recipes.map((r) => [r.id, r]));
for (const [j, rr] of tagIngredientRecipes) {
  // crafting ingredient recipe id matches jar file id
  const found = [...jarRecipes.entries()].find(([, v]) => v === j);
  if (!found) continue;
  const out = recipeById.get(found[0]);
  if (!out) continue;
  const tag = rr[0];
  const resolved = itemTags[tag]?.resolved || [];
  const expectedIds = new Set(resolved.map((n) => items.find((r) => (r.name263 || r.name) === n)?.id).filter((x) => x !== undefined));
  if (!expectedIds.size) continue;
  const got = new Set();
  const collect = (ing) => {
    if (!ing) return;
    if (Array.isArray(ing.ids)) for (const id of ing.ids) got.add(id);
    else if (ing.id !== undefined) got.add(ing.id);
  };
  if (out.type === 'minecraft:crafting_shaped') Object.values(out.key || {}).forEach(collect);
  else if (out.type === 'minecraft:crafting_shapeless') (out.ingredients || []).forEach(collect);
  else continue;
  tagExpansionChecked++;
  // At least one resolved item from the tag must be present in the expanded ingredients.
  if (![...expectedIds].some((id) => got.has(id))) tagExpansionBad++;
}
ok('tag references expand to their real resolved item ids', tagExpansionChecked > 0 && tagExpansionBad === 0,
  { checked: tagExpansionChecked, bad: tagExpansionBad });

}

if (jarPresent) {
// ---- 4. deterministic rebuild: rerun is byte identical ---------------------
const FILES = ['recipes263.json', 'cooking263.json', 'stonecutting263.json', 'smithing263.json', 'loot263.json'];
const h0 = Object.fromEntries(FILES.map((f) => [f, sha('app/data/' + f)]));
const run = (args) => spawnSync(process.execPath, ['tools/build-data263.mjs', ...args], { cwd: ROOT, encoding: 'utf8' });
const r1 = run([]);
eq('build-data263 run 1 exit 0', r1.status, 0);
const h1 = Object.fromEntries(FILES.map((f) => [f, sha('app/data/' + f)]));
ok('build-data263 run 1 is byte identical to checked-in outputs', FILES.every((f) => h0[f] === h1[f]),
  FILES.filter((f) => h0[f] !== h1[f]));
const r2 = run([]);
eq('build-data263 run 2 exit 0', r2.status, 0);
const h2 = Object.fromEntries(FILES.map((f) => [f, sha('app/data/' + f)]));
ok('build-data263 run 2 is byte identical to run 1', FILES.every((f) => h1[f] === h2[f]));
const rc = run(['--check']);
eq('build-data263 --check exit 0', rc.status, 0);
ok('--check reports OK', /"check": "OK"/.test(rc.stdout || ''), (rc.stdout || '').slice(-120));
ok('build summary reports real item tags and no unknown tags', /"realItemTags": 236/.test(r1.stdout || '') && /"unknownRecipeTags": \[\]/.test(r1.stdout || ''), (r1.stdout || '').slice(0, 200));

}

// ---- 5. source guard: build-data uses real tags/jar, not legacy fallback ----
const src = fs.readFileSync(path.join(ROOT, 'tools/build-data263.mjs'), 'utf8');
ok('build-data263 reads recipes/loot tables from client.jar', /data\/minecraft\/recipe\//.test(src) && /loot_table\/blocks\//.test(src));
ok('build-data263 reads real mc263-tags.json item tags only', /mc263-tags\.json/.test(src) && !/item_tags\.json|block_tags\.json/.test(src) && !/\bDERIVED\b/.test(src));
ok('build-data263 has no legacy tag fallback map', !/rawTags\.set\([^\n]*block/.test(src));

console.log(`\nrecipes-tags263: ${checks} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
