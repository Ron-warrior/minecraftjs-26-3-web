// Generate app/data/mc263-render.json from B's jar-derived 26.3 render report.
// Scratch-only input (external/remote/...); the output is numeric properties
// derived by executing the jar, not Mojang bytes.
// Run: node tests/gen-render263.mjs
import fs from 'node:fs';

const root = new URL('../', import.meta.url).pathname;
const src = JSON.parse(fs.readFileSync(
  root + 'external/remote/MINECRAFT/client/data/blockCollisionShapes.json', 'utf8'));
const R = src.render;
if (!R || !Array.isArray(R.values) || !Array.isArray(R.states)) throw new Error('missing render table');
if (R.states.length !== 35723) throw new Error('render.states must cover 35,723 states, got ' + R.states.length);

// Deduplicate occlusion box lists and round to 1/16 units (vanilla shapes are
// multiples of 1/16; JSON reports may carry float noise).
const occIndex = new Map();
const occlusions = [];
function occId(boxes) {
  if (!boxes || !boxes.length) return 0;
  const norm = boxes.map((b) => b.map((v) => Math.round(v * 16) / 16));
  const key = JSON.stringify(norm);
  let id = occIndex.get(key);
  if (id === undefined) {
    id = occlusions.length;
    occIndex.set(key, id);
    occlusions.push(norm);
  }
  return id;
}

const rows = R.values.map((v) => {
  const boxes = v.occlusion || [];
  return [
    v.occludes ? 1 : 0,
    v.lightBlock | 0,
    v.emission | 0,
    Math.round((v.shade ?? 1) * 1000) / 1000,
    v.renderType | 0, // 0 = INVISIBLE, 2 = MODEL (26.3 RenderShape)
    v.solid ? 1 : 0,
    v.suffocates ? 1 : 0,
    v.viewBlocking ? 1 : 0,
    v.collisionFull ? 1 : 0,
    occId(boxes),
  ];
});

const out = {
  version: '26.3',
  source: '26.3 jar render report (B client/data/blockCollisionShapes.json render table); numeric per-state properties only',
  layout: 'values: [occludes, lightBlock, emission, shade, renderShape, solid, suffocates, viewBlocking, collisionFull, occlusionId]',
  values: rows,
  states: R.states.slice(),
  occlusions,
};
fs.writeFileSync(root + 'app/data/mc263-render.json', JSON.stringify(out) + '\n');
const size = fs.statSync(root + 'app/data/mc263-render.json').size;
console.log(`render263: ${rows.length} value sets, ${occlusions.length} occlusion shapes, 35723 states, ${(size / 1024).toFixed(0)} KiB`);
