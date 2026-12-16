#!/usr/bin/env node
// build-gen263-data.mjs — pack the 26.3 worldgen datapack JSON into one file
// the web build can fetch: app/data/gen263.json.
//
// Source: tests/fixtures/263-data/ (the jar's data/minecraft/worldgen tree plus
// its tags and the two order/parameter files). Nothing is transformed: this
// only concatenates the files into one JSON so the page needs one request.
//
// Output shape (all maps are { "<registry key>": <json> } unless noted):
//   settings        noise_settings/overworld.json (raw, normalizeNoiseSettings reads it)
//   settingsNether  noise_settings/nether.json (raw)
//   settingsEnd     noise_settings/end.json (raw)
//   density         density_function/*.json          ("minecraft:<path>")
//   noise           noise/*.json
//   rules           material_rule/*.json
//   conditions      material_condition/*.json
//   carvers         carver/*.json
//   features        feature/*.json
//   placed          placed_feature/*.json
//   providers       block_state_provider/*.json
//   featureTags     tags/block/*.json               (values arrays, "#" refs kept)
//   biomeTags       tags/worldgen/biome/*.json      (values arrays, resolved recursively to plain names)
//   featureOrder    feature-order.json               ({ steps, biomeFeatures })
//   biomeParameters biome-parameters.json["minecraft:overworld"]
//   netherBiomeParameters biome-parameters.json["minecraft:nether"]
//
// Run: node tools/build-gen263-data.mjs
// Note: this file is Mojang datapack data. It is generated on demand and is not
// required for the 1.8 generator; ship it only where that licence allows.
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const FIX = join(ROOT, 'tests/fixtures/263-data');
const BASE = join(FIX, 'data/minecraft/worldgen');

function walk(dir, map, prefix = '') {
  for (const f of readdirSync(dir)) {
    const q = join(dir, f);
    if (statSync(q).isDirectory()) walk(q, map, prefix + f + '/');
    else if (f.endsWith('.json')) map['minecraft:' + prefix + f.slice(0, -5)] = JSON.parse(readFileSync(q, 'utf8'));
  }
}

const out = {};
const dirs = {
  density: 'density_function', noise: 'noise', rules: 'material_rule',
  conditions: 'material_condition', carvers: 'carver', features: 'feature',
  placed: 'placed_feature', providers: 'block_state_provider',
};
for (const [key, dir] of Object.entries(dirs)) {
  out[key] = {};
  walk(join(BASE, dir), out[key]);
}

out.settings = JSON.parse(readFileSync(join(BASE, 'noise_settings/overworld.json'), 'utf8'));
out.settingsNether = JSON.parse(readFileSync(join(BASE, 'noise_settings/nether.json'), 'utf8'));
out.settingsEnd = JSON.parse(readFileSync(join(BASE, 'noise_settings/end.json'), 'utf8'));

// block tags (feature placement reads these)
out.featureTags = {};
for (const f of readdirSync(join(FIX, 'data/minecraft/tags/block'))) {
  if (f.endsWith('.json')) out.featureTags['minecraft:' + f.slice(0, -5)] = JSON.parse(readFileSync(join(FIX, 'data/minecraft/tags/block', f), 'utf8')).values;
}

// biome tags: resolve "#parent" recursively, drop the minecraft: prefix
const rawBiomeTags = {};
function walkBiomeTags(dir, prefix = '') {
  for (const f of readdirSync(dir)) {
    const q = join(dir, f);
    if (statSync(q).isDirectory()) walkBiomeTags(q, prefix + f + '/');
    else if (f.endsWith('.json')) rawBiomeTags['minecraft:' + prefix + f.slice(0, -5)] = JSON.parse(readFileSync(q, 'utf8')).values;
  }
}
walkBiomeTags(join(FIX, 'data/minecraft/tags/worldgen/biome'));
const resolved = {};
function resolveTag(name) {
  if (resolved[name]) return resolved[name];
  const set = new Set();
  resolved[name] = set;
  for (const v of rawBiomeTags[name] || []) {
    if (typeof v !== 'string') continue;
    if (v.startsWith('#')) for (const x of resolveTag(v.slice(1))) set.add(x);
    else set.add(v.replace('minecraft:', ''));
  }
  return set;
}
out.biomeTags = {};
for (const k of Object.keys(rawBiomeTags)) out.biomeTags[k] = [...resolveTag(k)];

out.featureOrder = JSON.parse(readFileSync(join(FIX, 'feature-order.json'), 'utf8'));
const allBiomeParameters = JSON.parse(readFileSync(join(FIX, 'biome-parameters.json'), 'utf8'));
out.biomeParameters = allBiomeParameters['minecraft:overworld'];
out.netherBiomeParameters = allBiomeParameters['minecraft:nether'];

// Compiled terrain tables (tools/build-terrain-tables.mjs): rebuild from the
// same JSON we are writing, commit the .bin, and embed its bytes here so the
// page and the workers hand them to the Rust core without another request.
const { compileTerrainTables, encodeTerrainTables, TERRAIN_BIN_PATH } = await import('./build-terrain-tables.mjs');
const terrainTableBytes = encodeTerrainTables(compileTerrainTables(out));
writeFileSync(join(ROOT, TERRAIN_BIN_PATH), terrainTableBytes);
out.terrainTablesB64 = Buffer.from(terrainTableBytes).toString('base64');

const dest = join(ROOT, 'app/data/gen263.json');
let text = JSON.stringify(out);
writeFileSync(dest, text);
// Compiled feature and structure tables: the compilers read gen263.json,
// write their .bin files and embed the bytes back into gen263.json.
{
  const { spawnSync } = await import('node:child_process');
  for (const tool of ['tools/build-feature-tables.mjs', 'tools/build-structure-tables.mjs', 'tools/build-convert-tables.mjs']) {
    const r = spawnSync(process.execPath, [join(ROOT, tool)], { stdio: 'inherit' });
    if (r.status !== 0) throw new Error(tool + ' failed');
  }
}
text = readFileSync(dest, 'utf8');
const counts = Object.fromEntries(Object.entries(out).map(([k, v]) => [k, Array.isArray(v) ? v.length : (typeof v === 'object' ? Object.keys(v).length : 1)]));
console.log('wrote', dest);
console.log('bytes', text.length, '(', (text.length / 1048576).toFixed(2), 'MB )');
console.log(counts);
