// HUD and inventory-preview parity locks.
//
// Numbers come from the friend's parity docs (GPL-3.0, ported here):
//   docs/chest-inventory-lighting-parity.md - 1.8.9 row: "Standard lights under
//     GUI flip and Y rotation 135 degrees"; the preview keeps a full-bright
//     lightmap while the two directional lights do the shading, and the
//     GuiInventory preview never shows the held item.
//   docs/hud-health-fix.md - 1.8.9 keeps absorption at metadata index 17; the
//     health row is ceil((maxHealth + absorption) / 2) half-hearts and grows a
//     row per 10 hearts with max(10 - (rows - 2), 3) pixels of row offset.
//   docs/breaking-model-fixes-2026-10-25.md - the damage pass follows the
//     rendered model quads (not a six-face cube scaled to the selection box),
//     keeps the model UVs and remaps them onto the damage sprite.
// Plain Node, no browser.
import { INVENTORY_LIGHT0, INVENTORY_LIGHT1 } from '../app/js/gfx/inventory-lighting.js';
import { EntityParams } from '../app/js/gfx/device.js';
import { healthRowLayout } from '../app/js/gui/hud.js';
import { breakingVertices } from '../app/js/render/breaking.js';
import { guiHandPoses } from '../app/js/render/gui-player-equipment.js';

let fails = 0, checks = 0;
const ok = (name, cond) => { checks++; if (!cond) { fails++; console.log('FAIL ' + name); } else console.log('ok   ' + name); };
const near = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps;
const near3 = (a, b, eps) => a.length === b.length && a.every((v, i) => near(v, b[i], eps));

// ---- 1. inventory player-preview lighting (1.8.9) ---------------------------
const len = v => Math.hypot(v[0], v[1], v[2]);
ok('inventory light 0 is a unit vector', near(len(INVENTORY_LIGHT0), 1, 1e-9));
ok('inventory light 1 is a unit vector', near(len(INVENTORY_LIGHT1), 1, 1e-9));
ok('the two lights mirror each other in x and z, not in y', near3(INVENTORY_LIGHT1, [-INVENTORY_LIGHT0[0], INVENTORY_LIGHT0[1], -INVENTORY_LIGHT0[2]], 1e-9));

// Standard item light (0.2, 1.0, -0.7), normalised, GUI y flip, then Y 135 deg.
const norm = v => { const m = len(v); return v.map(x => x / m); };
const ry = (v, deg) => { const a = deg * Math.PI / 180, c = Math.cos(a), s = Math.sin(a); return [v[0] * c + v[2] * s, v[1], -v[0] * s + v[2] * c]; };
const std = norm([0.2, 1.0, -0.7]);
const flipped = [std[0], -std[1], std[2]];
const want0 = ry(flipped, 135);
ok('light 0 is the standard light under the GUI flip and Y rotation 135', near3(INVENTORY_LIGHT0, want0, 1e-8));
const std1 = norm([-0.2, 1.0, 0.7]);
const want1 = ry([std1[0], -std1[1], std1[2]], 135);
ok('light 1 is the second standard light under the same transform', near3(INVENTORY_LIGHT1, want1, 1e-8));

const world = new EntityParams();
ok('a world entity draws with lighting mode 0', world.p[11] === 0);
const guiItem = new EntityParams().setGuiLighting(true);
ok('a GUI item draws with lighting mode 2', guiItem.p[11] === 2);
const preview = new EntityParams().setInventoryLighting(true);
ok('the inventory preview draws with lighting mode 3', preview.p[11] === 3);
ok('inventory lighting can be cleared again', new EntityParams().setInventoryLighting(true).setInventoryLighting(false).p[11] === 0);

const poses = guiHandPoses({});
ok('the inventory preview shows empty hands', poses.heldRight === 0 && poses.heldLeft === 0 && poses.rightPose === 'empty' && poses.leftPose === 'empty');

// ---- 2. hearts and hunger ---------------------------------------------------
// 1.8.9 GuiIngameForge row layout.
let l = healthRowLayout(20, 0);
ok('20 health and no absorption is one row', l.rows === 1);
l = healthRowLayout(20, 20);
ok('20 health plus 20 absorption is two rows', l.rows === 2 && l.rowH === 10);
l = healthRowLayout(20, 1);
ok('an odd absorption point still needs a second row', l.rows === 2);
l = healthRowLayout(20, 0);
ok('a single row keeps the 11 pixel row height', l.rowH === 11);
l = healthRowLayout(40, 0);
ok('40 health is two rows at 10 pixels', l.rows === 2 && l.rowH === 10);
l = healthRowLayout(60, 0);
ok('60 health is three rows at 9 pixels', l.rows === 3 && l.rowH === 9);
ok('nine rows reach the 3 pixel floor', healthRowLayout(180, 0).rows === 9 && healthRowLayout(180, 0).rowH === 3);
ok('a non-integer max health still gives whole rows', Number.isInteger(healthRowLayout(19.5, 0).rows));
ok('the heart count matches the row count times ten halves', Math.ceil((20 + 20) / 2) === 20 && healthRowLayout(20, 20).rows * 10 === 20);

import { readFileSync } from 'node:fs';
const hudSrc = readFileSync(new URL('../app/js/gui/hud.js', import.meta.url), 'utf8');
ok('1.8.9 absorption is read from metadata index 17', /selfMetadata\s*&&\s*g\.selfMetadata\[17\]/.test(hudSrc));
ok('the odd absorption heart uses the half-heart sprite (u + 153)', hudSrc.includes('u + 153'));
ok('the low-health row jiggle needs 4 or fewer health', hudSrc.includes('if (health <= 4) y += rnd(2);'));

// ---- 3. breaking overlay follows the model ----------------------------------
const atlas = { uv: () => [0, 0, 16, 16] };
const quad = (cull, dir, x = 0) => ({
  cull, dir, shade: 1,
  pos: [x, 0, 0, x + 1, 0, 0, x + 1, 1, 0, x, 1, 0],
  uv: [0, 0, 16, 0, 16, 16, 0, 16],
});
// A stairs-like model: seven quads, one of them facing a hidden direction.
const stairs = { quads: [quad(0, 0), quad(1, 1), quad(2, 2), quad(3, 3), quad(4, 4), quad(5, 5), quad(-1, 0)] };
const all = breakingVertices(stairs, atlas, 63);
ok('a seven-quad model draws seven quads, not a six-face cube', all.length / 9 === 28);
const hiddenTop = breakingVertices(stairs, atlas, 62);
ok('a hidden face is dropped from the damage pass', hiddenTop.length / 9 === 24);
const plain = { quads: [quad(-1, 0)] };
ok('a model with no cullable face still draws', breakingVertices(plain, atlas, 63).length / 9 === 4);
{
  const half = { cull: -1, dir: 0, shade: 1, pos: [0,0,0,1,0,0,1,1,0,0,1,0], uv: [8, 8, 16, 8, 16, 16, 8, 16] };
  const v = breakingVertices({ quads: [half] }, atlas, 63);
  ok('model UVs are remapped onto the damage sprite from the sprite origin', near(v[3], 0.5) && near(v[4], 0.5) && near(v[12], 1) && near(v[13], 0.5) && near(v[21], 1) && near(v[22], 1));
}
{
  const v = breakingVertices({ quads: [] }, atlas, 63);
  ok('an empty model draws nothing instead of a cube fallback', v.length === 0);
}
{
  const v = breakingVertices(plain, atlas, 63, [0.25, 0, 0]);
  ok('the model offset moves the damage quads with the block', v[0] === 0.25);
}
{
  const two = breakingVertices({ quads: [quad(-1, 0, 0), quad(-1, 0, 2)] }, atlas, 63);
  ok('every quad of a multi-box model is kept', two.length / 9 === 8);
}

console.log(`\n${checks} checks, ${fails} failed`);
process.exit(fails ? 1 : 0);
