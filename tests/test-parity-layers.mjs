// Parity lock for two notes in the friend's 26.3 client docs:
//   docs/block-render-layers.md          - the translucent (blended) block set
//   docs/end-sky-pack-hover-2026-10-25.md - the End skybox: six faces at +-100,
//       end_sky.png repeated 16x16 per face, 40/255 RGB tint, no depth write.
// The live block table is the engine's own 1.8-style set, so the note's 1.15
// honey block and 1.17 tinted glass do not exist here; every translucent block
// that the live table does have must classify as translucent and blend.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { initBlocks, blocksByName } from '../app/js/world/blocks.js';
import { endSkyQuads, END_SKY_TINT, END_SKY_OFFSET, END_SKY_UV } from '../app/js/render/renderer.js';

const here = dirname(fileURLToPath(import.meta.url));
const data = name => JSON.parse(readFileSync(join(here, '..', 'app', 'data', name), 'utf8'));
const blocksJson = data('blocks.json');
initBlocks(blocksJson, data('blockCollisionShapes.json'));

let checks = 0, failed = 0;
const fail = (name, got, want) => { failed++; console.log(`FAIL ${name}: got ${JSON.stringify(got)} want ${JSON.stringify(want)}`); };
const eq = (name, got, want) => { checks++; if (JSON.stringify(got) === JSON.stringify(want)) return; fail(name, got, want); };
const ok = (name, cond, detail) => { checks++; if (cond) return; fail(name, detail, true); };

// ---- 1. Block render layers -------------------------------------------------
// The 1.8.9 client's blended block names, as the note lists them for its own
// targets, restricted to the blocks this engine's table has.
const TRANSLUCENT_189 = ['water', 'flowing_water', 'ice', 'stained_glass', 'stained_glass_pane', 'slime', 'portal'];
for (const name of TRANSLUCENT_189) {
  const def = blocksByName[name];
  ok(`translucent block ${name} exists`, !!def);
  if (def) eq(`${name} is translucent`, def.translucent, true);
}
// A translucent block must not be treated as a full opaque cube (it blends).
eq('slime is not opaque', blocksByName.slime.opaque, false);
eq('stained glass is not opaque', blocksByName.stained_glass.opaque, false);
eq('portal is not opaque', blocksByName.portal.opaque, false);

// The full 26.3 table now carries these modern additions; they are not part of
// the 1.8 blend pass, but must exist and stay non-opaque.
ok('honey block is in the full 26.3 block table', !!blocksByName.honey_block);
ok('tinted glass is in the full 26.3 block table', !!blocksByName.tinted_glass);
if (blocksByName.honey_block) eq('honey block is not opaque', blocksByName.honey_block.opaque, false);
if (blocksByName.tinted_glass) eq('tinted glass is not opaque', blocksByName.tinted_glass.opaque, false);

// Blocks that must stay in the cutout or solid pass, never the blend pass.
for (const name of ['glass', 'stone', 'leaves', 'packed_ice', 'end_portal_frame']) {
  const def = blocksByName[name];
  if (!def) continue;
  eq(`${name} is not translucent`, def.translucent, false);
}
// Frosted ice is a translucent block of the 1.9 set that this table carries.
if (blocksByName.frosted_ice) eq('frosted ice is translucent', blocksByName.frosted_ice.translucent, true);
// Every name in the table that classifies as translucent is one of the known
// blends: no block silently joined the pass.
const blends = Object.values(blocksByName).filter(b => b.translucent).map(b => b.name).sort();
eq('translucent set is exactly the known blends', blends,
  ['flowing_water', 'frosted_ice', 'ice', 'portal', 'slime', 'stained_glass', 'stained_glass_pane', 'water']);

// ---- 2. End sky -------------------------------------------------------------
const quads = endSkyQuads();
eq('end sky has six faces', quads.length, 6);
let allQuad = true, extent = 0, uvMax = 0;
for (const q of quads) {
  if (q.length !== 4) allQuad = false;
  for (const v of q) {
    if (v.length !== 9) allQuad = false;
    extent = Math.max(extent, Math.abs(v[0]), Math.abs(v[1]), Math.abs(v[2]));
    uvMax = Math.max(uvMax, v[3], v[4]);
  }
}
ok('every end sky face is a four-vertex quad with position, uv and colour', allQuad);
eq('end sky faces sit at +-100', extent, END_SKY_OFFSET);
eq('end sky offset is 100', END_SKY_OFFSET, 100);
eq('end sky texture repeats 16 times per face', uvMax, END_SKY_UV);
eq('end sky uv repeat is 16', END_SKY_UV, 16);
eq('end sky tint is 40/255', Math.round(END_SKY_TINT * 255), 40);
ok('end sky tint is not full white', END_SKY_TINT < 1, END_SKY_TINT);
// The six rotations must map the bottom face onto both floor/ceiling and four
// walls: every axis is covered, and no two faces share the same plane.
const planes = quads.map(q => {
  for (let axis = 0; axis < 3; axis++) {
    const v = q[0][axis];
    if (q.every(p => p[axis] === v)) return `axis${axis}:${v}`;
  }
  return 'none';
});
eq('end sky covers six distinct planes', new Set(planes).size, 6);

console.log(`\n${checks - failed} of ${checks} parity layer checks passed`);
if (failed) { console.log(`${failed} FAILED`); process.exit(1); }
console.log(`${checks} checks, 0 failed`);
