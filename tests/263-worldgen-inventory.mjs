// Inventory the 26.3 worldgen data pack: categories, density-function node
// types and references, noise definitions, biome sources, structure sets.
// Uses the jar copy extracted into tests/fixtures/263-data (no Mojang bytes are added
// to the A source tree).
// Run: node tests/263-worldgen-inventory.mjs
import fs from 'node:fs';
import path from 'node:path';

const ROOT = new URL('./fixtures/263-data/data/minecraft/', import.meta.url).pathname;
const WG = path.join(ROOT, 'worldgen');

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (p.endsWith('.json')) out.push(p);
  }
  return out;
}

const files = walk(WG);
const rel = (p) => p.slice(WG.length + 1).replace(/\\/g, '/');
const load = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
const categories = {};
for (const p of files) {
  const cat = rel(p).split('/')[0];
  categories[cat] = (categories[cat] || 0) + 1;
}

// ---- density function graph ----
const dfFiles = files.filter((p) => rel(p).startsWith('density_function/'));
const df = new Map();
for (const p of dfFiles) df.set('minecraft:' + rel(p).replace(/^density_function\//, '').replace(/\.json$/, ''), load(p));

const nodeTypes = {};
const refs = new Set();
function scan(node, where) {
  if (typeof node === 'string') {
    if (node.includes(':')) refs.add(node);
    return;
  }
  if (Array.isArray(node)) { for (const n of node) scan(n, where); return; }
  if (!node || typeof node !== 'object') return;
  if (typeof node.type === 'string') {
    nodeTypes[node.type] = (nodeTypes[node.type] || 0) + 1;
  }
  for (const v of Object.values(node)) scan(v, where);
}
for (const [name, node] of df) scan(node, name);

// ---- noise definitions ----
const noiseFiles = files.filter((p) => rel(p).startsWith('noise/'));
const noises = [];
for (const p of noiseFiles) {
  const j = load(p);
  noises.push({
    name: rel(p).replace(/^noise\//, '').replace(/\.json$/, ''),
    firstOctave: j.firstOctave,
    amplitudes: j.amplitudes?.length ?? 0,
  });
}

// ---- noise settings ----
const settingsFiles = files.filter((p) => rel(p).startsWith('noise_settings/'));
const settings = [];
for (const p of settingsFiles) {
  const j = load(p);
  settings.push({
    name: rel(p).replace(/^noise_settings\//, '').replace(/\.json$/, ''),
    minY: j.noise?.min_y, height: j.noise?.height,
    defaultBlock: j.default_block, defaultFluid: j.default_fluid,
    routerKeys: Object.keys(j.noise_router || {}),
    aquiferKeys: Object.keys(j.aquifers || {}),
    hasOreVeins: !!j.ore_veins,
    legacyRandom: !!j.legacy_random_source,
  });
}

// ---- biome source parameter lists ----
const paramLists = files.filter((p) => rel(p).startsWith('multi_noise_biome_source_parameter_list/'));
const biomeSources = paramLists.map((p) => {
  const j = load(p);
  const biomes = new Set((j.biomes || []).map((b) => b.biome));
  return { name: rel(p).replace(/\.json$/, ''), entries: (j.biomes || []).length, uniqueBiomes: biomes.size };
});

// ---- structure sets ----
const setFiles = files.filter((p) => rel(p).startsWith('structure_set/'));
const structureSets = setFiles.map((p) => {
  const j = load(p);
  return {
    name: rel(p).replace(/^structure_set\//, '').replace(/\.json$/, ''),
    structures: (j.structures || []).length,
    placement: j.placement?.type,
  };
});

// ---- dimension types ----
const dimDir = path.join(ROOT, 'dimension_type');
const dims = fs.existsSync(dimDir) ? fs.readdirSync(dimDir).filter((f) => f.endsWith('.json')).map((f) => {
  const j = load(path.join(dimDir, f));
  return { name: f.replace(/\.json$/, ''), minY: j.min_y, height: j.height, logical: j.logical_height, sky: j.has_skylight, ceiling: j.has_ceiling };
}) : [];

const out = {
  generatedFrom: '26.3 client jar data/minecraft/worldgen + dimension_type',
  fileCount: files.length,
  categories,
  densityFunctions: { count: df.size, types: nodeTypes, referencedNames: [...refs].sort() },
  noises: { count: noises.length, list: noises },
  settings,
  biomeSources,
  structureSets,
  dimensions: dims,
  placedFeatures: categories.placed_feature || 0,
  features: categories.feature || 0,
  structures: categories.structure || 0,
  biomes: categories.biome || 0,
};

fs.writeFileSync(new URL('./fixtures/263-worldgen-inventory.json', import.meta.url), JSON.stringify(out, null, 2));
console.log(JSON.stringify({
  files: out.fileCount,
  categories,
  dfCount: df.size,
  dfTypes: nodeTypes,
  refs: refs.size,
  noises: noises.length,
  settings: settings.map((s) => s.name),
  biomeSources,
  structureSets: structureSets.length,
  dimensions: dims,
}, null, 2));
