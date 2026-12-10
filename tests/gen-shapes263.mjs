// Generate app/data/mc263-shapes.json from B's jar-derived shape report.
// Drops the 2.6 MB render metadata; keeps collision shapes, per-state selection
// boxes and model offsets.
import fs from 'node:fs';

const s = JSON.parse(fs.readFileSync(new URL('../external/remote/MINECRAFT/client/data/blockCollisionShapes.json', import.meta.url), 'utf8'));
const out = {
  version: '26.3',
  source: '26.3 jar shape/render report (B client/data/blockCollisionShapes.json); collision/selection/modelOffsets only',
  blocks: s.blocks,
  shapes: s.shapes,
  selection: s.selection,
  modelOffsets: s.modelOffsets,
};
const path = new URL('../app/data/mc263-shapes.json', import.meta.url);
fs.writeFileSync(path, JSON.stringify(out));
console.log(JSON.stringify({
  bytes: fs.statSync(path).size,
  blocks: Object.keys(out.blocks).length,
  shapes: Object.keys(out.shapes).length,
  selectionStates: out.selection?.states?.length,
  selectionBoxes: out.selection?.boxes?.length,
  modelOffsets: Object.keys(out.modelOffsets?.blocks || {}).length,
}, null, 1));
