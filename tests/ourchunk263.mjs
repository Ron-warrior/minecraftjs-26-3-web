// Helper for tests/test-multichunk263.mjs: build our native decorated chunk (0,0).
import fs from 'node:fs';
import path from 'node:path';
import { createGenerator263 } from '../app/js/local/vanilla26/generator263.js';
import { normalizeNoiseSettings } from '../app/js/local/vanilla26/noise-settings.js';
import { initBiomes263 } from '../app/js/world/biomes263.js';

export async function createOurGenerator(seed = 42, extra = {}) {
  const root = process.cwd() + '/';
  const base = path.join(root, 'tests/fixtures/263-data/data/minecraft/worldgen');
  const density = new Map(), noise = new Map(), rules = new Map(), conditions = new Map(), carvers = new Map();
  const features = new Map(), placed = new Map(), providers = new Map();
  function walk(dir, map, prefix = '') {
    for (const f of fs.readdirSync(dir)) {
      const q = path.join(dir, f);
      if (fs.statSync(q).isDirectory()) walk(q, map, prefix + f + '/');
      else if (f.endsWith('.json')) map.set('minecraft:' + prefix + f.slice(0, -5), JSON.parse(fs.readFileSync(q, 'utf8')));
    }
  }
  for (const [d, m] of [['density_function', density], ['noise', noise], ['material_rule', rules], ['material_condition', conditions], ['carver', carvers], ['feature', features], ['placed_feature', placed], ['block_state_provider', providers]]) walk(path.join(base, d), m);
  const featureTags = new Map();
  for (const f of fs.readdirSync(path.join(root, 'tests/fixtures/263-data/data/minecraft/tags/block'))) {
    if (f.endsWith('.json')) featureTags.set('minecraft:' + f.slice(0, -5), JSON.parse(fs.readFileSync(path.join(root, 'tests/fixtures/263-data/data/minecraft/tags/block', f), 'utf8')).values);
  }
  const rawTags = new Map();
  function walkTags(dir, prefix = '') {
    for (const f of fs.readdirSync(dir)) {
      const q = path.join(dir, f);
      if (fs.statSync(q).isDirectory()) walkTags(q, prefix + f + '/');
      else if (f.endsWith('.json')) rawTags.set('minecraft:' + prefix + f.slice(0, -5), JSON.parse(fs.readFileSync(q, 'utf8')).values);
    }
  }
  walkTags(path.join(root, 'tests/fixtures/263-data/data/minecraft/tags/worldgen/biome'));
  const biomeTags = new Map();
  function resolveTag(name) {
    if (biomeTags.has(name)) return biomeTags.get(name);
    const out = new Set();
    biomeTags.set(name, out);
    for (const v of rawTags.get(name) || []) {
      if (typeof v !== 'string') continue;
      if (v.startsWith('#')) for (const x of resolveTag(v.slice(1))) out.add(x);
      else out.add(v.replace('minecraft:', ''));
    }
    return out;
  }
  for (const k of rawTags.keys()) resolveTag(k);
  const featureOrder = JSON.parse(fs.readFileSync(root + 'tests/fixtures/263-data/feature-order.json', 'utf8'));
  const biomes = JSON.parse(fs.readFileSync(root + 'app/data/mc263-biomes.json', 'utf8'));
  initBiomes263(biomes);
  const gen = createGenerator263({
    seed,
    blocks: JSON.parse(fs.readFileSync(root + 'app/data/mc263-blocks.json', 'utf8')),
    biomes,
    settings: normalizeNoiseSettings(JSON.parse(fs.readFileSync(path.join(base, 'noise_settings/overworld.json'), 'utf8'))),
    density, noise, rules, conditions, carvers, features, placed, providers, featureTags, featureOrder,
    biomeParameters: JSON.parse(fs.readFileSync(root + 'tests/fixtures/263-data/biome-parameters.json', 'utf8'))['minecraft:overworld'],
    biomeFeatures: featureOrder.biomeFeatures,
    structures: { biomeTags },
    ...extra,
  });
  return gen;
}

export async function buildOurChunk(cx = 0, cz = 0, seed = 42) {
  const gen = await createOurGenerator(seed);
  return gen.generateDecoratedChunk(cx, cz);
}
