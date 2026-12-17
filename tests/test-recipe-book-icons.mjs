// Recipe-book icon resolution checks for 26.3 block items and recovery compass.
// Run: node tests/test-recipe-book-icons.mjs
import fs from 'node:fs';
import { initBlocks, blocks, blocksByName } from '../app/js/world/blocks.js';
import { ModelStore } from '../app/js/render/models.js';
import { ItemRenderer, blockDefForItem } from '../app/js/render/item-renderer.js';

const root = new URL('../', import.meta.url).pathname;
const read = (p) => JSON.parse(fs.readFileSync(root + p, 'utf8'));

initBlocks(read('app/data/blocks.json'), null);
const items = read('app/data/items.json');
const itemsById = new Map(items.map((it) => [it.id, it]));

let passed = 0, failed = 0;
const fails = [];
const check = (name, cond, detail = '') => {
  if (cond) { passed++; return; }
  failed++;
  fails.push(name + (detail ? ': ' + detail : ''));
};

function buildRenderer() {
  const fixture = root + 'tests/fixtures/assets263/';
  const models = {}, blockstates = {};
  for (const sub of ['block', 'item']) {
    for (const f of fs.readdirSync(fixture + 'models/' + sub)) {
      if (f.endsWith('.json')) models[sub + '/' + f.slice(0, -5)] = JSON.parse(fs.readFileSync(fixture + 'models/' + sub + '/' + f, 'utf8'));
    }
  }
  for (const f of fs.readdirSync(fixture + 'blockstates')) {
    if (f.endsWith('.json')) blockstates[f.slice(0, -5)] = JSON.parse(fs.readFileSync(fixture + 'blockstates/' + f, 'utf8'));
  }
  const atlas = { uv: () => [0, 0, 1, 1], hasAlpha: () => false, layer: () => 0 };
  const store = new ModelStore(models, blockstates, atlas);
  const game = {
    assets: { itemsById, modelStore: store },
    items: { name: (id) => (itemsById.get(id) || {}).name || 'unknown' },
    interaction: { useTicks: 0 }, player: { usingItem: false }, inventory: { held: () => null }, entities: null,
  };
  return new ItemRenderer(game);
}

// ---- 1. helper mapping for previously wrong or missing cases ---------------
const expectedBlock = {
  2429: 'blast_furnace', 2434: 'nether_gold_ore', 2435: 'basalt', 2437: 'ancient_debris',
  3461: 'polished_basalt', 3462: 'dried_kelp_block', 3463: 'stone_stairs',
};
for (const [idText, name] of Object.entries(expectedBlock)) {
  const id = Number(idText);
  const b = blockDefForItem({ id, damage: 0, count: 1 }, { assets: { itemsById }, items: { name: (x) => (itemsById.get(x) || {}).name } });
  check(`block helper ${id} resolves ${name}`, !!b && b.name === name, b && b.name);
}

// ---- 2. modelFor resolves the real 26.3 model names -------------------------
{
  const r = buildRenderer();
  for (const [idText, name] of Object.entries(expectedBlock)) {
    const id = Number(idText);
    const m = r.modelFor({ id, damage: 0, count: 1 });
    check(`modelFor ${id} is a block model named ${name}`, m.kind === 'block' && m.name === name, `${m.kind} ${m.name}`);
    check(`modelFor ${id} is not the stone fallback`, !(m.kind === 'generated' && (m.name === 'missing' || (m.layers || []).includes('block/stone'))), JSON.stringify(m.layers));
  }
  const rec = r.modelFor({ id: 6079, damage: 0, count: 1 });
  check('recovery_compass is a generated sprite model', rec.kind === 'generated' && rec.name === 'recovery_compass', `${rec.kind} ${rec.name}`);
  check('recovery_compass uses its numbered sprite', rec.layers && rec.layers[0] === 'item/recovery_compass_00', JSON.stringify(rec.layers));
  const compass = r.modelFor({ id: 345, damage: 0, count: 1 });
  check('compass stays a generated compass sprite', compass.kind === 'generated' && compass.name === 'compass' && compass.layers[0] === 'item/compass_00', JSON.stringify(compass));
  const clock = r.modelFor({ id: 347, damage: 0, count: 1 });
  check('clock stays a generated clock sprite', clock.kind === 'generated' && clock.name === 'clock' && clock.layers[0] === 'item/clock_00', JSON.stringify(clock));
}

// ---- 3. every recipe-referenced id maps to a matching block (or none) -------
{
  const recipeIds = new Set();
  const walk = (v) => {
    if (!v || typeof v !== 'object') return;
    if (Array.isArray(v)) { for (const x of v) walk(x); return; }
    if (typeof v.id === 'number') recipeIds.add(v.id);
    if (Array.isArray(v.ids)) for (const x of v.ids) if (typeof x === 'number') recipeIds.add(x);
    for (const x of Object.values(v)) walk(x);
  };
  for (const f of ['recipes263.json', 'cooking263.json', 'stonecutting263.json', 'smithing263.json']) walk(read('app/data/' + f));
  check('recipe data references a useful set of item ids', recipeIds.size > 1000, String(recipeIds.size));
  let bad = 0, legacyBad = 0, blockCount = 0, legacyCount = 0;
  for (const id of recipeIds) {
    const row = itemsById.get(id);
    if (!row) { bad++; continue; }
    const game = { assets: { itemsById }, items: { name: (x) => (itemsById.get(x) || {}).name } };
    const b = blockDefForItem({ id, damage: 0, count: 1 }, game);
    if (b) {
      blockCount++;
      if (b.name !== row.name && b.name263 !== row.name) bad++;
    }
    if (row.legacyBlockId !== undefined) {
      legacyCount++;
      if (!b || b !== blocks[row.legacyBlockId]) legacyBad++;
    }
  }
  check('every recipe block id resolves to a block with the same name', bad === 0, `${bad} mismatches of ${blockCount}`);
  check('every recipe row with legacyBlockId resolves to that block', legacyBad === 0, `${legacyBad} mismatches of ${legacyCount}`);
  check('block helpers do not invent a block for non-block items', !blockDefForItem({ id: 264, damage: 0, count: 1 }, { assets: { itemsById }, items: { name: (x) => (itemsById.get(x) || {}).name } }));
  check('a mismatched legacy id is rejected', blockDefForItem({ id: 2408, damage: 0, count: 1 }, { assets: { itemsById }, items: { name: (x) => (itemsById.get(x) || {}).name } }) === null);
  check('a known block lookup by name is intact', blocksByName.blast_furnace && blocksByName.blast_furnace.id === 334);
}

console.log(`recipe-book-icons: ${passed} passed, ${failed} failed`);
if (failed) {
  for (const f of fails.slice(0, 20)) console.log('  FAIL ' + f);
  process.exit(1);
}
