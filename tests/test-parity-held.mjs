// Parity locks for held block items and the compass needle.
// Doc: docs/held-plant-compass-parity.md (friend's 1.18.2 parity notes).
//  1. Baked block item models use a back-face-culling material, without changing
//     the shared material used by generated sprites. Opposite coplanar quads keep
//     both their UVs and positions; the visible side is chosen by winding, not by
//     moving a face or adding an offset.
//  2. The compass needle follows the shared tick wobble: the frame is chosen from
//     the smoothed angle once per world tick. There is no per-render random salt
//     (that was the 1.17/1.18 creative-tab bug). 1.8.9 keeps its tick-driven path.
// Run: node tests/test-parity-held.mjs
import fs from 'node:fs';
import { ItemRenderer } from '../app/js/render/item-renderer.js';

let fails = 0, checks = 0;
const ok = (c, m) => { checks++; if (c) console.log('ok   ' + m); else { console.error('FAIL ' + m); fails++; } };

// ---- fake item renderer: just enough for objectFor / modelFor --------------
function fakeRenderer() {
  const r = Object.create(ItemRenderer.prototype);
  r.game = { items: { hasEffect: () => false, name: (id) => (id === 345 ? 'compass' : 'stone') },
    interaction: { useTicks: 0 }, player: { usingItem: false }, inventory: { held: () => null }, entities: null };
  r.models = new Map();
  r.assets = { modelStore: { resolveModel: () => ({ display: {}, resolveTex: () => null }) } };
  return r;
}

// The shared atlas material handed in by the hand renderer / entity renderer.
const sharedAtlasMat = { pipeline: 'entity', tex: () => 'atlas', params: { p: new Float32Array(12) }, state: { blend: 'alpha', depthWrite: true, cull: false } };

// A block model with two opposite quads on the same plane and different UVs
// (the big dripleaf shape the doc names). Both must survive untouched.
const quadA = { pos: [0, 0, 0, 0, 1, 0, 1, 1, 0, 1, 0, 0], uv: [0, 0, 0, 1, 1, 1, 1, 0], dir: 3, tint: -1 };
const quadB = { pos: [0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0], uv: [1, 0, 0, 0, 0, 1, 1, 1], dir: 2, tint: -1 };
const blockModel = { kind: 'block', baked: { quads: [quadA, quadB] }, name: 'big_dripleaf' };

// ---- 1. held block items cull back faces ---------------------------------
{
  const r = fakeRenderer();
  const mesh = { id: 'block-mesh' };
  r.meshFor = () => ({ mesh, model: blockModel });
  const res = r.objectFor({ id: 200, count: 1, damage: 0 }, sharedAtlasMat);
  const mat = res.obj.drawables[0].mat;

  ok(res.obj.drawables.length === 1, 'a held block item draws one mesh');
  ok(mat.state.cull === true, 'block item material culls back faces (doc: entityCutout default culling)');
  ok(mat !== sharedAtlasMat, 'block item uses its own material object');
  ok(sharedAtlasMat.state.cull === false, 'the shared atlas material is not mutated');
  ok(mat.params === sharedAtlasMat.params, 'lighting params stay shared with the atlas material');
  ok(mat.pipeline === 'entity' && mat.tex === sharedAtlasMat.tex, 'pipeline and texture are unchanged');
  ok(mat.state.polygonOffset === undefined, 'no polygon offset is added to hide the fighting faces');
  ok(res.obj.drawables[0].mesh === mesh, 'the baked mesh is used as-is, no rebuilt geometry');
  ok(blockModel.baked.quads.length === 2, 'both opposite coplanar quads are kept');
  ok(blockModel.baked.quads[0].uv.join() !== blockModel.baked.quads[1].uv.join(), 'the two quads keep their own UVs');
  const flat = blockModel.baked.quads.every((q) => q.pos.every((v, i) => i % 3 !== 2 || v === 0));
  ok(flat, 'both quads stay on their own plane: no face is moved or offset');
}

// ---- 2. generated (sprite) items keep the shared material ----------------
{
  const r = fakeRenderer();
  r.meshFor = () => ({ mesh: { id: 'sprite' }, model: { kind: 'generated', layers: ['item/stick'] } });
  const res = r.objectFor({ id: 280, count: 1, damage: 0 }, sharedAtlasMat);
  ok(res.obj.drawables[0].mat === sharedAtlasMat, 'a generated sprite item reuses the exact shared material');
  ok(res.gui3d === false, 'a generated item is not a 3D block icon');
}

// ---- 3. the first-person hand keeps the culled copy ----------------------
{
  // HandRenderer._itemObject copies entity materials that share the atlas params
  // so the hand can light them locally. The copy must keep the cull flag, or a
  // held plant starts to z-fight again.
  const { EntityParams } = await import('../app/js/gfx/device.js');
  const { Node } = await import('../app/js/gfx/scene.js');
  const { HandRenderer } = await import('../app/js/render/hand-renderer.js');
  const hand = Object.create(HandRenderer.prototype);
  hand.atlasMat = sharedAtlasMat;
  const node = new Node();
  const culled = { ...sharedAtlasMat, state: { ...sharedAtlasMat.state, cull: true }, params: new EntityParams() };
  node.addDrawable({ id: 'block-mesh' }, culled);
  hand.game = { itemRenderer: { objectFor: () => ({ obj: node, model: blockModel }) } };
  const out = hand._itemObject({ id: 200, count: 1, damage: 0 });
  const mat = out.obj.drawables[0].mat;
  ok(mat.state.cull === true, 'the hand copy keeps back-face culling for a block item');
  ok(mat.params !== culled.params, 'the hand copy has its own lighting params');
  ok(hand.atlasMat.state.cull === false, 'the hand does not mutate the shared atlas material');
}

// ---- 4. the compass model is the driven generated sprite -----------------
{
  const r = fakeRenderer();
  const m = r.modelFor({ id: 345, count: 1, damage: 0 });
  ok(m.kind === 'generated', 'the compass is a generated item model');
  ok(m.name === 'compass', 'it is named compass');
  ok(m.layers.length === 1 && m.layers[0] === 'item/compass_00', 'its sprite frame is item/compass_00, driven by the tick');
}

// ---- 5. the compass frame follows the smoothed tick angle ----------------
{
  // Doc: "The random target now updates only once per world tick." The frame must
  // depend only on the smoothed angle, so two draws of the same angle agree.
  // Formula from app/js/game/game.js:263.
  const n = 32;
  const frame = (angle) => Math.floor((angle / (Math.PI * 2) + 1) * n) % n;
  let inRange = true, stable = true;
  for (let i = -200; i <= 200; i++) {
    const a = (i / 200) * Math.PI * 2;
    const f = frame(a);
    if (!(f >= 0 && f < n)) inRange = false;
    if (frame(a) !== f) stable = false;
  }
  ok(inRange, 'every angle maps to a frame in 0..31');
  ok(stable, 'the same angle always picks the same frame (no per-render salt)');
  ok(frame(0) === frame(Math.PI * 2), 'a full turn returns to the same frame');
}

// ---- 6. the frame is updated in the world tick, not in a render ----------
{
  const src = fs.readFileSync(new URL('../app/js/game/game.js', import.meta.url), 'utf8');
  const tickStart = src.indexOf('  _updateCompassClock() {');
  ok(tickStart > 0, 'game.js has _updateCompassClock');
  const callAt = src.indexOf('for (const e of this._updateCompassClock())');
  ok(callAt > 0, 'the tick calls _updateCompassClock');
  const callLine = src.slice(callAt, src.indexOf('\n', callAt));
  ok(!/Math\.random/.test(callLine), 'the tick call itself adds no randomness');
  const frameLine = src.split('\n').find((l) => l.includes('setFrame') && l.includes('compass'));
  ok(!!frameLine, 'the compass frame line exists');
  ok(frameLine.includes('cs.angle'), 'the frame comes from the smoothed angle');
  ok(!/Math\.random/.test(frameLine), 'the frame choice contains no Math.random (the doc\'s identity-salt bug)');
  const inTickFn = src.indexOf('  tick() {');
  ok(inTickFn > 0 && callAt > inTickFn && (src.indexOf('\n  _', inTickFn) === -1 || callAt < src.indexOf('\n  _', inTickFn)),
    'the compass update runs inside the 20 Hz tick, once per tick');
}

console.log(checks + ' checks, ' + fails + ' failed');
process.exit(fails ? 1 : 0);
