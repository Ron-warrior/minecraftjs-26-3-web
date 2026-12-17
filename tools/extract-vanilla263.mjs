// extract-vanilla263.mjs — normalize the official Minecraft 26.3 jar data.
//
// Source (not committed): ../external/vanilla263/jar, unpacked from the
// official 26.3 client jar. Writes compact JSON under
// ../external/vanilla263/derived for the live data generators.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const JAR = path.resolve(ROOT, 'external', 'vanilla263', 'jar');
const OUT = path.resolve(ROOT, 'external', 'vanilla263', 'derived');

function walk(dir) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(p));
    else if (e.name.endsWith('.json')) out.push(p);
  }
  return out.sort();
}
const read = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
const relId = (base, file) => file.slice(base.length + 1).replace(/\\/g, '/').replace(/\.json$/, '');

if (!fs.existsSync(JAR)) {
  console.error('missing official 26.3 jar extraction at ' + JAR);
  process.exit(1);
}
fs.mkdirSync(OUT, { recursive: true });

// ---- recipes ---------------------------------------------------------------
const recipeDir = path.join(JAR, 'data', 'minecraft', 'recipe');
const recipes = [];
const recipeCounts = {};
for (const file of walk(recipeDir)) {
  const raw = read(file);
  const id = relId(recipeDir, file);
  const type = raw.type || 'unknown';
  recipeCounts[type] = (recipeCounts[type] || 0) + 1;
  recipes.push({ id, type, raw });
}
const recipeOut = {
  version: '26.3',
  protocol: 777,
  source: 'official Minecraft 26.3 client jar data/minecraft/recipe',
  count: recipes.length,
  countsByType: recipeCounts,
  recipes,
};
fs.writeFileSync(path.join(OUT, 'recipes.json'), JSON.stringify(recipeOut));

// ---- block loot tables -----------------------------------------------------
const lootRoot = path.join(JAR, 'data', 'minecraft', 'loot_table');
const lootTables = {};
for (const file of walk(lootRoot)) {
  const id = relId(lootRoot, file);
  lootTables[id] = read(file);
}
const lootOut = {
  version: '26.3',
  protocol: 777,
  source: 'official Minecraft 26.3 client jar data/minecraft/loot_table',
  count: Object.keys(lootTables).length,
  blockCount: Object.keys(lootTables).filter((k) => k.startsWith('blocks/')).length,
  tables: lootTables,
};
fs.writeFileSync(path.join(OUT, 'loot_tables.json'), JSON.stringify(lootOut));

// ---- tags ------------------------------------------------------------------
function readTags(kind) {
  const dir = path.join(JAR, 'data', 'minecraft', 'tags', kind);
  const out = {};
  for (const file of walk(dir)) out[relId(dir, file)] = read(file);
  return out;
}
const blockTags = readTags('block');
const itemTags = readTags('item');
fs.writeFileSync(path.join(OUT, 'block_tags.json'), JSON.stringify({
  version: '26.3', source: 'official 26.3 client jar data/minecraft/tags/block', tags: blockTags,
}));
fs.writeFileSync(path.join(OUT, 'item_tags.json'), JSON.stringify({
  version: '26.3', source: 'official 26.3 client jar data/minecraft/tags/item', tags: itemTags,
}));

// ---- language --------------------------------------------------------------
const langPath = path.join(JAR, 'assets', 'minecraft', 'lang', 'en_us.json');
const lang = fs.existsSync(langPath) ? read(langPath) : {};
fs.writeFileSync(path.join(OUT, 'lang_en_us.json'), JSON.stringify(lang));

const summary = {
  version: '26.3',
  protocol: 777,
  sourceJar: path.relative(ROOT, JAR).replace(/\\/g, '/'),
  recipes: recipes.length,
  recipeCountsByType: recipeCounts,
  lootTables: Object.keys(lootTables).length,
  blockLootTables: lootOut.blockCount,
  blockTags: Object.keys(blockTags).length,
  itemTags: Object.keys(itemTags).length,
  langKeys: Object.keys(lang).length,
  files: ['recipes.json', 'loot_tables.json', 'block_tags.json', 'item_tags.json', 'lang_en_us.json'],
};
fs.writeFileSync(path.join(OUT, 'summary.json'), JSON.stringify(summary, null, 2));
console.log(JSON.stringify(summary, null, 2));
