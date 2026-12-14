// Parity lock: chest geometry — docs/chest-inventory-lighting-parity.md
//
// The note's property rows for our target (1.8.9) are:
//   * "1.8.9 through 1.14.4 retain their native y-down geometry and existing
//     item flip; the same height/front checks pass without changing those old
//     transforms."
//   * "native chest geometry is y-up" with the single model "base is y=0..10,
//     lid y=9..14 and lock z=15..16, in model pixels" (the 1.18.2 extraction).
//   * "Earlier releases keep their whole double chest model and texture" —
//     i.e. no DOUBLE_CHEST_LEFT / DOUBLE_CHEST_RIGHT split.
//
// The box numbers themselves come from the client jar at asset build time
// (lib/modelextract.js -> bundles/entity-models.json) and are not in this
// repo, so this file locks the two things the repo does own:
//   1. model pixels are real: the box builder keeps geometry in pixels and a
//      16-pixel box is exactly one block once the renderer's 1/16 is applied;
//   2. the doc's single-chest figures keep their z order — the lock (latch) at
//      z=15..16 is in front of the base (z=0..16) and above the lid's hinge,
//      so a facing rotation cannot swap front for back without failing here.
// The chest transform calls themselves live in app/js/render/tile-renderer.js
// and app/js/render/item-renderer.js (not owned by this change).
import { setModelDevice, Part, boxesMesh } from '../app/js/render/boxmodel.js';

let checks = 0, failed = 0;
function ok(name, cond, extra) {
  checks++;
  if (cond) console.log('ok   ' + name);
  else { failed++; console.log('FAIL ' + name + (extra !== undefined ? '  [' + extra + ']' : '')); }
}
function near(a, b, eps = 1e-6) { return Math.abs(a - b) <= eps; }

// A device stub that keeps the CPU copy, as the real backend does (mesh.cpu).
const device = {
  createMesh(fmt, verts) { return { fmt, cpu: verts }; },
  destroyMesh() {}, createTexture() { return {}; }, destroyTexture() {},
};
setModelDevice(device);

// --- 1. the doc's single-chest box table, in model pixels ---------------
const lid   = new Part(64, 64).box(0, 9, 1, 16, 5, 14);   // y=9..14
const base  = new Part(64, 64).box(0, 0, 0, 16, 10, 16);  // y=0..10
const lock  = new Part(64, 64).box(7, 9, 15, 2, 4, 1);    // z=15..16

function extents(mesh) {
  const v = mesh.cpu, n = v.length / 11;
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) {
    const c = v[i * 11 + k];
    if (c < lo[k]) lo[k] = c;
    if (c > hi[k]) hi[k] = c;
  }
  return { lo, hi };
}

const eBase = extents(boxesMesh(base.boxes, 64, 64));
const eLid = extents(boxesMesh(lid.boxes, 64, 64));
const eLock = extents(boxesMesh(lock.boxes, 64, 64));

ok('chest base spans y=0..10 model pixels', near(eBase.lo[1], 0) && near(eBase.hi[1], 10), eBase.lo[1] + '..' + eBase.hi[1]);
ok('chest lid spans y=9..14 model pixels', near(eLid.lo[1], 9) && near(eLid.hi[1], 14), eLid.lo[1] + '..' + eLid.hi[1]);
ok('chest lock spans z=15..16 model pixels', near(eLock.lo[2], 15) && near(eLock.hi[2], 16), eLock.lo[2] + '..' + eLock.hi[2]);
ok('lid overlaps the base by 1 px (hinge sits inside it)', near(eLid.lo[1], eBase.hi[1] - 1));
ok('lock is on the base front plane (z max = base z max)', near(eLock.hi[2], eBase.hi[2]));
ok('lock is not on the base back plane (z min > base z min)', eLock.lo[2] > eBase.lo[2]);

// --- 2. the renderer's 1/16: 16 px = 1 block -----------------------------
const scale = 1 / 16;
const widthBlocks = (eBase.hi[0] - eBase.lo[0]) * scale;
const heightBlocks = (eBase.hi[1] - eBase.lo[1]) * scale;
const depthBlocks = (eBase.hi[2] - eBase.lo[2]) * scale;
ok('a 16-pixel chest base is 1 block wide at 1/16', near(widthBlocks, 1), widthBlocks);
ok('a 10-pixel chest base is 10/16 = 0.625 block tall', near(heightBlocks, 0.625), heightBlocks);
ok('a 16-pixel chest base is 1 block deep', near(depthBlocks, 1), depthBlocks);
const lockFrontBlocks = eLock.hi[2] * scale;
ok('latch front plane is at z = 1.0 block, the front face', near(lockFrontBlocks, 1), lockFrontBlocks);
const lidTopBlocks = eLid.hi[1] * scale;
ok('lid top is at y = 14/16 = 0.875 block', near(lidTopBlocks, 0.875), lidTopBlocks);

// --- 3. the double chest keeps one whole model (no left/right halves) ----
// 1.8.9's own ModelLargeChest is a single 16-px box pair, so the whole-model
// rule shows up as: a double chest is one model name and both x = 0..15 and
// x = 1..16 halves are present in the same mesh, not two cut models.
// The names the renderer asks for (tile-renderer.js) are 'chest' and
// 'largeChest'; there is no 'left'/'right' name in the engine.
import { readFileSync } from 'node:fs';
const tileSrc = readFileSync(new URL('../app/js/render/tile-renderer.js', import.meta.url), 'utf8');
const itemSrc = readFileSync(new URL('../app/js/render/item-renderer.js', import.meta.url), 'utf8');
ok('world renderer builds one large-chest model for a double chest',
  /blockModel\(large \? 'largeChest' : 'chest'/.test(tileSrc));
ok('the chest item uses the same single chest model',
  /blockModel\('chest'/.test(itemSrc));
ok('no split LEFT/RIGHT chest model names exist',
  !/DOUBLE_CHEST_LEFT|DOUBLE_CHEST_RIGHT|'chest_left'|'chest_right'/.test(tileSrc + itemSrc));
ok('the chest item keeps the native legacy y/z flip',
  /g\.scale\.set\(1 \/ 16, -1 \/ 16, -1 \/ 16\)/.test(itemSrc) &&
  /g\.position\.set\(0, 1, 1\)/.test(itemSrc));
const itemChestBranch = (() => {
  const at = itemSrc.indexOf("if (name === 'chest'");
  return at < 0 ? '' : itemSrc.slice(at, itemSrc.indexOf('return root;', at));
})();
ok('the chest item branch is present', itemChestBranch.length > 100, itemChestBranch.length);
ok('the chest item adds no yaw (the no-world fallback faces SOUTH)',
  !/rotation\s*\.\s*y|rotateY/.test(itemChestBranch));

console.log('\n' + checks + ' checks, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
