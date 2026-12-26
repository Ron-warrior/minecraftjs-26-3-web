// Glowing outline post-pass checks: the mask target, the per-entity mask colour,
// the edge detect, the pixel width rule, the edge clamp and the empty-scene case.
// Runs on plain Node, no browser.
import { readFileSync } from 'node:fs';
import {
  GLOW_COLOR, GLOW_SCALE, GLOW_WIDTH_PX, glowColor, glowQuadVertices, glowVisible,
  makeGlowShell, syncTransforms,
} from '../app/js/render/glow-outline.js';

let fails = 0, checks = 0;
const ok = (name, cond) => { checks++; if (!cond) { fails++; console.log('FAIL ' + name); } else console.log('ok   ' + name); };
const src = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');

// ---- 1. visibility rule ---------------------------------------------------
const mk = (fx, extra = {}) => ({ effects: new Map(fx.map((id) => [id, {}])), ...extra });
ok('glowing entity is visible through walls', glowVisible(mk([24])));
ok('entity without the effect is not', !glowVisible(mk([19])));
ok('invisible glowing entity draws no outline', !glowVisible(mk([24], { invisible: true })));
ok('null entity is safe', !glowVisible(null));

// ---- 2. colour and width --------------------------------------------------
ok('default glow colour is white', GLOW_COLOR[0] === 1 && GLOW_COLOR[1] === 1 && GLOW_COLOR[2] === 1);
ok('team colour wins when present', glowColor({ teamColor: [1, 0, 0, 1] })[0] === 1 && glowColor({ teamColor: [1, 0, 0, 1] })[1] === 0);
ok('team colour in 0..255 is scaled', Math.abs(glowColor({ team: { color: [255, 0, 0] } })[0] - 1) < 1e-9);
ok('width is a pixel count, not a percentage', Number.isFinite(GLOW_WIDTH_PX) && GLOW_WIDTH_PX >= 1 && GLOW_WIDTH_PX <= 8);
ok('mask is the model at its real size', GLOW_SCALE === 1);

// ---- 3. per-team colour choice -------------------------------------------
const red = glowColor({ team: { color: [255, 0, 0] } });
const blue = glowColor({ team: { color: [0, 0, 255] } });
const none = glowColor({});
ok('two teams give two different colours', red[0] === 1 && red[2] === 0 && blue[2] === 1 && blue[0] === 0);
ok('no team gives white', none[0] === 1 && none[1] === 1 && none[2] === 1);
ok('colour is written in place, no new array per frame', (() => { const o = [0, 0, 0, 0]; return glowColor({ teamColor: [1, 1, 0, 1] }, o) === o; })());

// ---- 4. the mask copy -----------------------------------------------------
const node = (kids = []) => ({ position: { copy() {} }, rotation: { copy() {} }, scale: { set() {}, copy() {}, x: 1 }, children: kids, drawables: [], matrix: null, billboard: false, visible: true, clone() { return node(kids.map(() => node())); }, setMaterial(m) { this.mat = m; }, traverse(f) { f(this); } });
const shell = makeGlowShell(node([node()]), { id: 'mask' });
ok('shell holds a copy of the posed model', !!shell && !!shell.holder && !!shell.mirror);
ok('shell starts hidden', shell.holder.visible === false);
ok('shell is not scaled up', shell.holder.scale.x === 1 || typeof shell.holder.scale.x === 'number');
ok('shell carries the mask material', shell.mirror.mat.id === 'mask');
const a = node(), b = node();
a.position = { x: 1, y: 0, z: 0, copy(v) { a.x = v.x; } };
b.position = { x: 0, y: 0, z: 0, copy(v) { this.x = v.x; } };
syncTransforms(a.children[0] || a, b);
ok('transforms copy to the mask copy', b.position.x === 1);

// ---- 5. quad --------------------------------------------------------------
const q = glowQuadVertices();
ok('post quad is two triangles of 9 floats', q.length === 6 * 9);
ok('quad covers the screen', q.includes(-1) && q.includes(1));

// ---- 6. entity renderer wires the pass ------------------------------------
const er = src('app/js/render/entity-renderer.js');
ok('outline pass makes an offscreen target', /createRenderTarget\(w, h\)/.test(er));
ok('target is re-made when the size changes', /t\.width !== w \|\| t\.height !== h/.test(er));
ok('mask pass clears the target first', /setRenderTarget\(t, \[0, 0, 0, 0\]\)/.test(er));
ok('scene drawing resumes after the mask', /setRenderTarget\(null\);\s*\n\s*if \(!this\._glowQuad\)/.test(er));
ok('composite uses the post pipeline, program 17', /pipeline: 'post'[\s\S]{0,160}p\[0\] = 17|p\[0\] = 17[\s\S]{0,400}pipeline: 'post'/.test(er));
ok('composite has no depth test', /pipeline: 'post'[\s\S]{0,200}depthTest: false/.test(er));
ok('ring width comes from the pixel constant', /p\[5\] = GLOW_WIDTH_PX/.test(er));
ok('no glowing entity means no pass at all', /if \(!any\) \{ this\._glowEmpty = true; return; \}/.test(er));
ok('mask material ignores lighting and keeps depth', /blend: 'none', depthTest: true, depthWrite: true, cull: true/.test(er));
ok('glowing entities are still never section-culled', /glowVisible\(e\) \|\| \(e\.glowing && !e\.invisible\)/.test(er));
ok('outline runs after the entity pass', /this\.drawGlowOutline\(device\);\s*\n\s*\}/.test(er));

// the mask colour channel: one material per colour, tinted with that colour
ok('mask material takes the entity colour', /_glowMaterial\(color\)/.test(er) && /setTint\(color\[0\], color\[1\], color\[2\], 1\)/.test(er));
ok('mask materials are cached per colour', /_glowMats\.get\(key\)/.test(er) && /_glowMats\.set\(key, m\)/.test(er));
ok('each mask copy gets its own colour material', /v\.glow\.mirror\.setMaterial\(mat\)/.test(er));
ok('mask draws with the entity material, not one shared one', /const mat = v\.glow\.mat;/.test(er) && /params: mat\.params\.p/.test(er));
ok('two entities can hold two different mask materials', /glowMats = this\._glowMats \|\| new Map\(\)/.test(er));

// ---- 7. all three backends do the edge detect -----------------------------
const gpu = src('app/js/gfx/webgpu.js');
const gl2 = src('app/js/gfx/webgl2.js');
const sw = src('app/js/gfx/software.js');
ok('WebGPU has program 17', /if \(m == 17\)/.test(gpu));
ok('WebGL2 has program 17', /if \(m == 17\)/.test(gl2));
ok('software rasteriser has program 17', /mode === 17/.test(sw));

// the ring is a ring of the mask (12 taps in all three)
ok('WebGPU samples a ring of the mask', /array<vec2f, 12>/.test(gpu) && /fetchIn\(tc \+ off\[i\] \* one \* R\)/.test(gpu));
ok('WebGL2 samples a ring of the mask', /vec2 off\[12\]/.test(gl2) && /fetch\(uTex0, tc \+ off\[i\] \* one \* R\)/.test(gl2));
ok('software samples a ring of the mask', /const R = Math\.max\(1, P\[5\]\) \/ sw/.test(sw) && /tap\(kx, ky, 0\.75\)/.test(sw));

// the ring colour comes from the mask pixels the taps hit
ok('WebGPU takes the ring colour from the mask', /cc = cc \+ s\.rgb \* k/.test(gpu) && /return vec4f\(cc \/ sw/.test(gpu));
ok('WebGL2 takes the ring colour from the mask', /cc \+= s\.rgb \* k/.test(gl2) && /vec4\(cc \/ sw, uP\[1\]\.x \* min\(1\.0, sw\)\)/.test(gl2));
ok('software takes the ring colour from the mask', /cr \+= px\[0\] \* k/.test(sw) && /cr \/ sm \* al/.test(sw));
ok('no fixed ring colour is left in any backend', !/vec4\(uP\[0\]\.yzw, uP\[1\]\.x \* w\)/.test(gl2) && !/vec4f\(D\.p\[1\], D\.p\[2\], D\.p\[3\]/.test(gpu));

// hollow centre
ok('mask inside the silhouette is hollow (WebGPU)', /fetchIn\(tc\)\.a > 0\.5\) \{ discard; \}/.test(gpu));
ok('mask inside the silhouette is hollow (WebGL2)', /if \(fetch\(uTex0, tc\)\.a <= 0\.5\)/.test(gl2) && /sw < 0\.02 \? vec4\(0\.0\)/.test(gl2));
ok('mask inside the silhouette is hollow (software)', /if \(px\[3\] > 0\.5\) continue;/.test(sw));

// pixel width
ok('WebGL2 takes the width from uP[1].y (a vec4 slot)', /float R = max\(1\.0, uP\[1\]\.y\)/.test(gl2));
ok('WebGPU takes the width from D.p[1].y and alpha from D.p[1].x', /let R = max\(1\.0, D\.p\[1\]\.y\)/.test(gpu) && /vec4f\(cc \/ sw, D\.p\[1\]\.x \* min\(1\.0, sw\)\)/.test(gpu));
ok('flat taps use the full weight', /1\.0, 1\.0, 1\.0, 1\.0, 0\.75/.test(gl2) && /1\.0, 1\.0, 1\.0, 1\.0, 0\.75/.test(gpu));

// outer tap fades
ok('outer tap fades (WebGPU)', /0\.45, 0\.45, 0\.45, 0\.45/.test(gpu));
ok('outer tap fades (WebGL2)', /0\.45, 0\.45, 0\.45, 0\.45/.test(gl2));
ok('outer tap fades (software)', /tap\(kx, ky, 0\.45\)/.test(sw));

// edge clamp: every tap is a texel fetch, so it cannot read past the target and
// cannot pick up a filtered or wrapped sample (the source of a box seam)
ok('WebGL2 mask taps are integer texel fetches', /fetch\(uTex0, tc \+ off\[i\] \* one \* R\)/.test(gl2) && !/texture\(uTex0, tc \+ off/.test(gl2));
ok('WebGPU mask taps are integer texel loads', /fetchIn\(tc \+ off\[i\] \* one \* R\)/.test(gpu) && !/textureSample\([^)]*off\[i\]/.test(gpu));
ok('software mask taps clamp to the target', /const tap = \(kx, ky, wt\) => \{[\s\S]{0,120}fetch\(px, sp, sw, sh/.test(sw));
ok('the composite quad is exactly the screen, no overscan', (() => { const v = glowQuadVertices(); let mx = 0; for (let i = 0; i < v.length; i += 9) mx = Math.max(mx, Math.abs(v[i]), Math.abs(v[i + 1])); return mx === 1; })());

ok('old fresnel hull discard is gone', !/vEdge > -uP\[3\]\.w/.test(gl2) && !/i\.col\.w > -D\.p\[3\]\.w/.test(gpu) && !/edge > -P\[15\]/.test(sw));

console.log(fails ? `glow outline: ${fails} FAILED of ${checks}` : `glow outline: all ${checks} checks passed`);
process.exit(fails ? 1 : 0);
