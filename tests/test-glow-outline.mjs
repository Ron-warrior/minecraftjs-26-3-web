// Spectral-arrow Glowing outline: the parts that run without a GPU.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Node } from '../app/js/gfx/scene.js';
import { entityMaterial } from '../app/js/render/boxmodel.js';
import {
  GLOW_COLOR, GLOW_EDGE, GLOW_ORDER, GLOW_SCALE, glowVisible, makeGlowShell, syncTransforms,
} from '../app/js/render/glow-outline.js';

let pass = 0;
const ok = (name, cond, detail = '') => {
  if (!cond) { console.log('FAIL ' + name + (detail ? ' ' + detail : '')); process.exitCode = 1; }
  else { pass++; console.log('ok   ' + name); }
};

// ---- 1. materials ---------------------------------------------------------
const front = entityMaterial({}, { cull: 'front' });
ok("entityMaterial keeps cull 'front'", front.state.cull === 'front', JSON.stringify(front.state));
const back = entityMaterial({}, { cull: true });
ok('entityMaterial cull true is still back-face culling', back.state.cull === true);
const none = entityMaterial({}, {});
ok('entityMaterial default cull is off', none.state.cull === false);

// ---- 2. the outline colour is the vanilla glow blue -----------------------
ok('glow colour is pale blue-cyan', GLOW_COLOR[2] >= GLOW_COLOR[1] && GLOW_COLOR[1] > GLOW_COLOR[0]);
ok('the rim keeps only grazing hull fragments', GLOW_EDGE > 0 && GLOW_EDGE < 0.6);

// ---- 3. the shell is a bigger copy that draws before the body --------------
const mat = entityMaterial({}, { cull: 'front' });
const root = new Node();
const arm = new Node();
arm.position.set(0.5, 1, 0);
const meshA = { vertexCount: 24, cpu: new Float32Array(11 * 24), quads: true };
const meshB = { vertexCount: 24, cpu: new Float32Array(11 * 24), quads: true };
arm.addDrawable(meshA, entityMaterial({}));
const body = new Node();
body.addDrawable(meshB, entityMaterial({}));
root.add(arm, body);

const shell = makeGlowShell(root, mat);
ok('shell holder scales the model up', shell.holder.scale.x === GLOW_SCALE && GLOW_SCALE > 1);
ok('shell starts hidden', shell.holder.visible === false);
const orders = [];
shell.mirror.traverse((n) => { for (const d of n.drawables) orders.push(d.order); });
ok('every shell drawable uses the shell order (before the body)', orders.length === 2 && orders.every((o) => o === GLOW_ORDER && o < 0));
ok('shell shares the source meshes, does not rebuild them', shell.mirror.children[0].drawables[0].mesh === meshA && shell.mirror.children[1].drawables[0].mesh === meshB);
const mats = [];
shell.mirror.traverse((n) => { for (const d of n.drawables) mats.push(d.mat); });
ok('shell uses one shared outline material', mats.every((m) => m === mat));

// ---- 4. the shell follows the posed model ---------------------------------
root.children[0].position.set(-0.3, 1.4, 2);
root.children[0].rotation.set(0, 0.7, 0);
root.children[0].scale.set(1, 1.2, 1);
root.children[1].visible = false;
syncTransforms(root, shell.mirror);
const m0 = shell.mirror.children[0];
ok('shell copies position', m0.position.x === -0.3 && m0.position.y === 1.4 && m0.position.z === 2, JSON.stringify(m0.position));
ok('shell copies rotation', m0.rotation.y === 0.7);
ok('shell copies scale', m0.scale.y === 1.2);
ok('shell copies visibility', shell.mirror.children[1].visible === false);
root.children[1].visible = true;
syncTransforms(root, shell.mirror);
ok('shell shows the part again when the model does', shell.mirror.children[1].visible === true);

// ---- 5. show only while Glowing lasts -------------------------------------
const fx = new Map([[24, { duration: 200 }]]);
ok('effect 24 shows the outline', glowVisible({ effects: fx, invisible: false }));
ok('no effect 24 hides the outline', glowVisible({ effects: new Map(), invisible: false }) === false);
ok('an invisible entity shows no outline', glowVisible({ effects: fx, invisible: true }) === false);
fx.delete(24);
ok('outline ends when the effect ends', glowVisible({ effects: fx, invisible: false }) === false);

// ---- 6. source wiring (no GPU needed) -------------------------------------
const src = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const webgpu = src('app/js/gfx/webgpu.js');
ok('WebGPU maps front culling', /cullMode: !tri \? 'none' : s\.cull === 'front' \? 'front'/.test(webgpu));
ok('WebGPU pipeline cache separates front from back', /const cullKey = s\.cull === 'front' \? 2/.test(webgpu));
const webgl2 = src('app/js/gfx/webgl2.js');
ok('WebGL2 sets gl.FRONT for front culling', /gl\.cullFace\(s\.cull === 'front' \? gl\.FRONT : gl\.BACK\)/.test(webgl2));
const soft = src('app/js/gfx/software.js');
ok('software rasteriser has a front-cull branch', /cull === 'front' && area < 0/.test(soft));
ok('software rasteriser drops the rim interior', /if \(P\[15\] < 0\)/.test(soft) && /edge > -P\[15\]/.test(soft));
ok('WebGPU feeds the grazing factor through col.w', /abs\(dot\(nv, normalize\(-mv\.xyz\)\)\)/.test(webgpu));
ok('WebGPU discards the rim interior', /i\.col\.w > -D\.p\[3\]\.w/.test(webgpu));
ok('WebGL2 discards the rim interior', /vEdge > -uP\[3\]\.w/.test(webgl2));
const er = src('app/js/render/entity-renderer.js');
ok('entity renderer builds the shell and syncs it', /makeGlowShell\(/.test(er) && /syncTransforms\(v\.yawGroup, v\.glow\.mirror\)/.test(er));
ok('outline material has the depth test off', /depthTest: false, depthWrite: false, cull: 'front'/.test(er));
ok('outline material is alpha blended, not additive', /blend: 'alpha', depthTest: false, depthWrite: false, cull: 'front'/.test(er));
ok('outline material asks the shader for the rim band', /setUvTransform\(0, 0, -GLOW_EDGE\)/.test(er));
ok('a glowing entity is never section-culled', /!e\.pickupVisual && !glowVisible\(e\)/.test(er));
const dl = src('app/js/render/debug-lines.js');
ok('debug lines no longer draws a glow box', !/this\.glow\b/.test(dl) && !/effects\.has\(24\)/.test(dl));

console.log('glow outline: all ' + pass + ' checks passed');
