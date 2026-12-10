// Generate app/data/mc263-blocks.json from B's jar-derived 26.3 report.
// The generated file is a compact registry (no shapes, no drops); its state
// ranges are cross-checked against A's mc263-states.json by test-blocks263.mjs.
import fs from 'node:fs';

const B = JSON.parse(fs.readFileSync(new URL('../external/remote/MINECRAFT/client/data/blocks.json', import.meta.url), 'utf8'));
const blocks = Object.values(B).sort((a, b) => a.id - b.id).map((b) => ({
  id: b.id,
  name: b.name,
  displayName: b.displayName,
  hardness: b.hardness,
  resistance: b.resistance,
  stackSize: b.stackSize,
  diggable: b.diggable,
  material: b.material,
  transparent: b.transparent,
  emitLight: b.emitLight,
  filterLight: b.filterLight,
  defaultState: b.defaultState,
  minStateId: b.minStateId,
  maxStateId: b.maxStateId,
  states: b.states,
  boundingBox: b.boundingBox,
}));
const out = {
  version: '26.3',
  protocol: 777,
  source: '26.3 jar report (B tools/port-26.3/build-blocks.mjs); compact registry generated 2026-12-05',
  blocks,
};
const path = new URL('../app/data/mc263-blocks.json', import.meta.url);
fs.writeFileSync(path, JSON.stringify(out));
console.log(JSON.stringify({ blocks: blocks.length, bytes: fs.statSync(path).size, first: blocks[0], last: blocks[blocks.length - 1] }, null, 1));
