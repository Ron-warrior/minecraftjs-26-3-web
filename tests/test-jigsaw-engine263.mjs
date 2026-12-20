// 26.3 jigsaw assembler checks (item 10).
// Run: node tests/test-jigsaw-engine263.mjs
//
// Covers: connector extraction and orientation, weighted pool expansion,
// pool aliases (direct / random / random_group) with vanilla positional RNG,
// WorldgenRandom setLargeFeatureSeed order, start_height sampling, pool
// maxSize, expansion hack, canAttach, free-space VoxelShape emulation,
// SequencedPriorityIterator, start_jigsaw_name anchoring, terrain projection
// and gravity pieces, list / feature / empty pool elements, dimension padding,
// max_distance_from_center, fixed-seed piece counts + bounding boxes for the
// real 26.3 jigsaw structures, attachment/junction invariants, keepJigsaws,
// piece painting (air, legacy air ignore, jigsaw final_state, processors,
// terrain_matching gravity, clip, block entities, loot seeds, entities).
import fs from 'node:fs';

import * as T from '../app/js/local/vanilla26/template263.js';
import * as J from '../app/js/local/vanilla26/jigsaw263.js';
import { JavaRandom } from '../app/js/util/jrandom.js';
import { blockForState } from '../app/js/modules/shared.js';

const root = process.cwd() + '/';
let fails = 0;
let checks = 0;
const ok = (c, m) => {
  checks++;
  if (c) console.log('PASS ' + m);
  else { console.error('FAIL ' + m); fails++; }
};
const t0 = Date.now();
const I = J.jigsawInternals;

ok(T.tryLoadDefaultPackNode(), 'template pack loads in Node');

const flat = () => 64;
const bumpy = (x, z) => 64 + ((x * 7 + z * 3) & 7);
const FRONT_VEC = {
  north: [0, 0, -1], south: [0, 0, 1], east: [1, 0, 0], west: [-1, 0, 0],
  up: [0, 1, 0], down: [0, -1, 0],
};
const OPP = { north: 'south', south: 'north', east: 'west', west: 'east', up: 'down', down: 'up' };
const NAMES = (s) => blockForState(s)?.name || '?';
const namesOf = (blocks) => {
  const m = {};
  for (const b of blocks) { const n = NAMES(b[3]); m[n] = (m[n] || 0) + 1; }
  return m;
};
const isAir = (n) => n === 'air' || n === 'cave_air' || n === 'void_air';
const j = (v) => JSON.stringify(v);
const deepEq = (a, b) => j(a) === j(b);
const sig = (r) => j(r.pieces.map((p) => [p.templateId, p.feature ?? null, p.position, p.rotation, p.boundingBox, p.depth]));

// ---- geometry helpers for assertions --------------------------------------
function boxesIntersect(a, b) {
  return a[0] <= b[3] && a[3] >= b[0] && a[1] <= b[4] && a[4] >= b[1] && a[2] <= b[5] && a[5] >= b[2];
}
function partialOverlap(a, b) {
  if (!boxesIntersect(a, b)) return false;
  const aInB = a[0] >= b[0] && a[3] <= b[3] && a[1] >= b[1] && a[4] <= b[4] && a[2] >= b[2] && a[5] <= b[5];
  const bInA = b[0] >= a[0] && b[3] <= a[3] && b[1] >= a[1] && b[4] <= a[4] && b[2] >= a[2] && b[5] <= a[5];
  return !(aInB || bInA);
}
function related(a, b) {
  for (let p = b; p; p = p.parent || null) if (p === a) return true;
  for (let p = a; p; p = p.parent || null) if (p === b) return true;
  return false;
}
function allowedRegion(r, padBottom = 0, padTop = 0) {
  const c = r.center, mh = r.maxDistanceHorizontal, mv = r.maxDistanceVertical;
  return [c.x - mh, Math.max(c.y - mv, -64 + padBottom), c.z - mh, c.x + mh, Math.min(c.y + mv, 319 - padTop), c.z + mh];
}
function inBox(p, b) {
  return p[0] >= b[0] && p[0] <= b[3] && p[1] >= b[1] && p[1] <= b[4] && p[2] >= b[2] && p[2] <= b[5];
}
const connCache = new Map();
function conns(tid, rot) {
  const k = tid + '|' + rot;
  if (!connCache.has(k)) connCache.set(k, J.orientedConnectors(tid, rot, false));
  return connCache.get(k);
}

// Attachment alignment, canAttach rules and junctions for every real piece.
function attachStats(r, heightAt) {
  let bad = 0, n = 0;
  for (const p of r.pieces) {
    if (!p.attach || !p.templateId || !p.parent || !p.parent.templateId) continue;
    n++;
    const a = p.attach, par = p.parent;
    if (p.depth !== par.depth + 1) bad++;
    if (p.rotation < 0 || p.rotation > 3) bad++;
    const pj = par.junctions.find((x) => x.destProjection === a.targetProjection
      && x.sourceX === a.targetJigsawPos[0] && x.sourceZ === a.targetJigsawPos[2] && x.deltaY === a.deltaY);
    const cj = p.junctions.find((x) => x.destProjection === par.projection
      && x.sourceX === a.sourceJigsawPos[0] && x.sourceZ === a.sourceJigsawPos[2] && x.deltaY === -a.deltaY);
    if (!pj || !cj) bad++;
    const fv = FRONT_VEC[a.sourceConnector.front];
    if (!fv) { bad++; continue; }
    if (a.sourceJigsawPos[0] + fv[0] !== a.targetJigsawPos[0]
      || a.sourceJigsawPos[1] + fv[1] !== a.targetJigsawPos[1]
      || a.sourceJigsawPos[2] + fv[2] !== a.targetJigsawPos[2]) bad++;
    // Source connector sits at sourceJigsawPos on the parent template with
    // the recorded front/top/joint/name/target.
    const sLocal = [
      a.sourceJigsawPos[0] - par.position.x,
      a.sourceJigsawPos[1] - par.position.y,
      a.sourceJigsawPos[2] - par.position.z,
    ];
    const sJ = conns(par.templateId, par.rotation).find((c) => c.localPos[0] === sLocal[0]
      && c.localPos[1] === sLocal[1] && c.localPos[2] === sLocal[2]
      && c.front === a.sourceConnector.front && c.top === a.sourceConnector.top
      && c.joint === a.sourceConnector.joint && c.name === a.sourceConnector.name
      && c.target === a.sourceConnector.target);
    if (!sJ) bad++;
    // Target connector on the child template (list elements use element 0).
    const tLocal = [
      a.targetJigsawPos[0] - p.position.x,
      a.targetJigsawPos[1] - p.position.y,
      a.targetJigsawPos[2] - p.position.z,
    ];
    const tList = conns(p.templateId, p.rotation);
    const tJ = tList.find((c) => c.localPos[0] === tLocal[0] && c.localPos[1] === tLocal[1]
      && c.localPos[2] === tLocal[2] && c.front === a.targetConnector.front
      && c.top === a.targetConnector.top && c.joint === a.targetConnector.joint
      && c.name === a.targetConnector.name);
    const bothRigid = par.projection === 'rigid' && p.projection === 'rigid';
    if (bothRigid) {
      if (!tJ) bad++;
      if (p.position.x + a.targetConnector.localPos[0] !== a.targetJigsawPos[0]
        || p.position.y + a.targetConnector.localPos[1] !== a.targetJigsawPos[1]
        || p.position.z + a.targetConnector.localPos[2] !== a.targetJigsawPos[2]) bad++;
    } else {
      // terrain_matching pieces keep x/z alignment but are height-adjusted:
      // targetBoxY = firstFreeHeight(sourceJigsawPos) - targetJigsawLocalY.
      const xz = tList.find((c) => c.localPos[0] === a.targetConnector.localPos[0]
        && c.localPos[2] === a.targetConnector.localPos[2]
        && c.localPos[1] === a.targetConnector.localPos[1] && c.front === a.targetConnector.front
        && c.top === a.targetConnector.top && c.joint === a.targetConnector.joint
        && c.name === a.targetConnector.name);
      if (!xz) bad++;
      if (p.components.length === 1
        && p.position.y + a.targetConnector.localPos[1] !== heightAt(a.sourceJigsawPos[0], a.sourceJigsawPos[2])) bad++;
    }
    if (tJ) {
      if (tJ.front !== OPP[a.sourceConnector.front]) bad++;
      if (a.sourceConnector.joint !== 'rollable' && tJ.top !== a.sourceConnector.top) bad++;
      if (a.sourceConnector.target !== tJ.name) bad++;
    }
  }
  return { n, bad };
}

// Piece bounding boxes: template box, expansion-hack-extended box, list union
// or feature point box.
function bboxStats(r, allowExpand) {
  let bad = 0, expanded = 0, checked = 0;
  for (const p of r.pieces) {
    const bb = p.boundingBox;
    if (p.elementType === 'feature_pool_element') {
      if (bb[0] !== p.position.x || bb[3] !== p.position.x || bb[1] !== p.position.y
        || bb[4] !== p.position.y || bb[2] !== p.position.z || bb[5] !== p.position.z) bad++;
      continue;
    }
    if (p.components.length === 1 && p.templateId) {
      if (!T.listTemplateIds().includes(p.templateId)) continue;
      checked++;
      const sz = T.transformedSize(T.getTemplate(p.templateId).size, p.rotation);
      const exact = [p.position.x, p.position.y, p.position.z,
        p.position.x + sz[0] - 1, p.position.y + sz[1] - 1, p.position.z + sz[2] - 1];
      if (deepEq(bb, exact)) { /* exact template box */ }
      else if (allowExpand && bb[0] === exact[0] && bb[2] === exact[2] && bb[3] === exact[3]
        && bb[5] === exact[5] && bb[1] === exact[1] && bb[4] > exact[4]) {
        expanded++;
      } else bad++;
    } else if (p.components.length > 1) {
      let uni = null;
      for (const c of p.components) {
        const sz = T.transformedSize(T.getTemplate(c.templateId).size, p.rotation);
        const o = c.offset || [0, 0, 0];
        const cb = [p.position.x + o[0], p.position.y + o[1], p.position.z + o[2],
          p.position.x + o[0] + sz[0] - 1, p.position.y + o[1] + sz[1] - 1, p.position.z + o[2] + sz[2] - 1];
        if (cb[0] < bb[0] || cb[3] > bb[3] || cb[1] < bb[1] || cb[4] > bb[4] || cb[2] < bb[2] || cb[5] > bb[5]) bad++;
        uni = uni ? [
          Math.min(uni[0], cb[0]), Math.min(uni[1], cb[1]), Math.min(uni[2], cb[2]),
          Math.max(uni[3], cb[3]), Math.max(uni[4], cb[4]), Math.max(uni[5], cb[5]),
        ] : cb;
      }
      if (uni && !deepEq(uni, bb)) bad++;
    }
  }
  return { bad, expanded, checked };
}

// ---- 1. pack, connectors and geometry --------------------------------------
{
  const ids = T.listTemplateIds();
  let total = 0, named = 0, pools = new Set(), aligned = 0, rollable = 0, badJig = 0, defaultChecked = 0, explicitJoint = 0;
  let defaultBad = 0;
  for (const id of ids) {
    const raws = J.rawConnectors(id);
    let ci = 0;
    for (const b of T.getTemplate(id).blocks) {
      if (b.name !== 'jigsaw') continue;
      const c = raws[ci++];
      total++;
      if (c.name !== 'empty') named++;
      if (c.pool !== 'empty') pools.add(c.pool);
      if (c.joint === 'aligned') aligned++;
      else if (c.joint === 'rollable') rollable++;
      if (c.joint !== 'aligned' && c.joint !== 'rollable') badJig++;
      const nbtJoint = b.nbt?.joint ?? b.nbt?.Joint;
      if (nbtJoint !== undefined && nbtJoint !== null) {
        explicitJoint++;
        if (c.joint !== String(nbtJoint).toLowerCase()) badJig++;
      } else {
        defaultChecked++;
        // StructureTemplate.getDefaultJointType: horizontal front -> ALIGNED,
        // vertical front -> ROLLABLE.
        const want = (c.front === 'up' || c.front === 'down') ? 'rollable' : 'aligned';
        if (c.joint !== want) defaultBad++;
      }
    }
  }
  ok(total === 4272 && ids.length === 1511, 'all 1,511 templates expose 4,272 jigsaw connectors (' + total + ')');
  ok(named === 3248 && pools.size === 197, 'connector names/pools parse (named ' + named + ', pools ' + pools.size + ')');
  ok(aligned === 1845 && rollable === 2427 && aligned + rollable === total, 'connector joints counted: ' + aligned + ' aligned, ' + rollable + ' rollable');
  ok(badJig === 0 && defaultBad === 0 && defaultChecked + explicitJoint === total,
    'explicit joints match NBT and default joints follow front axis (' + defaultChecked + ' default, ' + explicitJoint + ' explicit)');

  ok(J.transformDir('north', 0, false) === 'north' && J.transformDir('north', 1, false) === 'east'
    && J.transformDir('north', 2, false) === 'south' && J.transformDir('north', 3, false) === 'west',
    'transformDir rotates clockwise N/E/S/W');
  ok(J.transformDir('north', 0, 'LEFT_RIGHT') === 'south' && J.transformDir('north', 0, 'FRONT_BACK') === 'north',
    'transformDir mirrors LEFT_RIGHT on the Z axis (N<->S) before rotation');
  ok(J.transformDir('east', 0, 'FRONT_BACK') === 'west', 'transformDir mirrors FRONT_BACK on the X axis (E<->W)');
  ok(J.mthGetSeed(12, 34, 56) === 126024430703508n, 'mthGetSeed(12,34,56) matches vanilla Mth.getSeed = 126024430703508');
  ok(typeof J.mthGetSeed(0, 0, 0) === 'bigint' && J.mthGetSeed(0, 0, 0) === 0n, 'mthGetSeed at the origin is 0n');

  // Connectors of the meeting point template: 8 named jigsaws, positions
  // rotated relative to the min corner.
  const mp = 'village/plains/town_centers/plains_meeting_point_3';
  const mpSize = T.getTemplate(mp).size;
  ok(deepEq(mpSize, [11, 9, 11]), 'plains meeting point template size is 11x9x11');
  ok(J.rawConnectors(mp).length === 8, 'meeting point has 8 jigsaw connectors');
  ok(J.orientedConnectors(mp, 0, false).every((c, i) => {
    const r = J.rawConnectors(mp)[i];
    return deepEq(c.localPos, [r.x, r.y, r.z]);
  }), 'rot 0 connectors keep their template-local coordinates');
  const rawMp = J.rawConnectors(mp);
  let rotMapBad = 0;
  for (let rot = 0; rot < 4; rot++) {
    const list = J.orientedConnectors(mp, rot, false);
    for (let i = 0; i < rawMp.length; i++) {
      const c = rawMp[i], o = list[i];
      const lp = T.transformPosition(c.x, c.y, c.z, mpSize, rot, false);
      if (!deepEq(o.localPos, lp)) rotMapBad++;
      if (o.front !== J.transformDir(c.front, rot, false) || o.top !== J.transformDir(c.top, rot, false)) rotMapBad++;
      if (o.localPos[0] < 0 || o.localPos[0] >= (rot % 2 ? 11 : 11) || o.localPos[2] < 0 || o.localPos[2] >= 11) rotMapBad++;
    }
  }
  ok(rotMapBad === 0, 'orientedConnectors rotates positions and front/top for all 4 rotations');
  const rot1 = J.orientedConnectors(mp, 1, false);
  ok(rot1.length === 8 && rot1.filter((c) => c.front === 'up').length === 5 && rot1.filter((c) => c.front === 'south').length === 1
    && rot1.filter((c) => c.front === 'north').length === 1 && rot1.filter((c) => c.front === 'west').length === 1,
    'rot 1 connector fronts: 5 up, 1 north, 1 south, 1 west (rotated clockwise from rot 0)');
  ok(J.orientedConnectors(mp, 1, false).every((c) => ['up', 'down', 'north', 'south', 'east', 'west'].includes(c.front)
    && ['up', 'down', 'north', 'south', 'east', 'west'].includes(c.top)), 'rotated connector fronts/tops are valid directions');
  ok(J.findJigsawOffset(mp, 'street', 2, false)[0] >= 0 && J.findJigsawOffset(mp, 'street', 2, false).length === 3,
    'findJigsawOffset returns the oriented local position of a named jigsaw');
  ok(J.findJigsawOffset(mp, 'missing_name', 0, false)[0] === 0
    && J.findJigsawOffset(mp, 'missing_name', 0, false)[1] === 0
    && J.findJigsawOffset(mp, 'missing_name', 0, false)[2] === 0,
    'findJigsawOffset falls back to [0,0,0] for unknown names');

  // elementT0 / elementBBox / elementSize helpers (vanilla min-corner frame).
  const elSingle = { type: 'single_pool_element', location: mp, projection: 'rigid', processors: null };
  const t0s = [0, 1, 2, 3].map((r) => I.elementT0(elSingle, r));
  ok(deepEq(t0s, [[0, 0, 0], [10, 0, 0], [10, 0, 10], [0, 0, 10]]), 'elementT0 per rotation for an 11x9x11 template');
  const bb0 = I.elementBBox(elSingle, { x: 10, y: 20, z: 30 }, 0);
  const bb3 = I.elementBBox(elSingle, { x: 10, y: 20, z: 30 }, 3);
  ok(deepEq(bb0, [10, 20, 30, 20, 28, 40]), 'single element bbox at rotation 0');
  ok(deepEq(bb3, [10, 20, 30, 20, 28, 40]), 'single element bbox = min corner + transformed size (rotation 3)');
  ok(deepEq(I.elementSize(elSingle, 1), [11, 9, 11]), 'elementSize returns the transformed template size');
  ok(I.elementBBox({ type: 'empty_pool_element' }, { x: 0, y: 0, z: 0 }, 0) === null, 'empty element has no bounding box');
  ok(deepEq(I.elementBBox({ type: 'feature_pool_element', feature: 'x' }, { x: 3, y: 4, z: 5 }, 0),
    [3, 4, 5, 3, 4, 5]), 'feature element bbox is a single point');
  // list element bbox = union of child boxes at the same vanilla position
  const towers = I.normalizedPool('pillager_outpost/towers');
  ok(towers.expanded.length === 1 && towers.expanded[0].type === 'list_pool_element', 'pillager_outpost/towers is a list element');
  const listEl = towers.expanded[0];
  ok(deepEq(I.elementSize(listEl, 0), [15, 23, 15]), 'list element size is the component-wise max (15x23x15)');
  const listBB = I.elementBBox(listEl, { x: 0, y: 0, z: 0 }, 0);
  ok(deepEq(listBB, [0, 0, 0, 14, 22, 14]) && listBB[4] - listBB[1] + 1 === 23, 'list element bbox is the union of both watchtower components [0..14, 0..22, 0..14]');
  ok(I.poolMaxSize(towers) === 23, 'poolMaxSize(pillager_outpost/towers) is 23 (getYSpan)');

  // Missing template: vanilla empty StructureTemplate (size 0 -> corners
  // (0,0,0) and (-1,-1,-1)), rotation-dependent 2x2x2 box.
  ok(deepEq([0, 1, 2, 3].map((r) => I.missingTemplateBBox({ x: 10, y: 20, z: 30 }, r)),
    [[9, 19, 29, 10, 20, 30], [10, 19, 29, 11, 20, 30], [10, 19, 30, 11, 20, 31], [9, 19, 30, 10, 20, 31]]),
    'missing template bbox matches vanilla empty-template corners for all rotations');
  ok(deepEq(I.elementBBox({ type: 'single_pool_element', location: '__missing__', projection: 'rigid' }, { x: 10, y: 20, z: 30 }, 1),
    [10, 19, 29, 11, 20, 30]), 'missing single template uses the empty-template bbox');
  ok(deepEq(J.pieceBoundingBox({ position: { x: 1, y: 2, z: 3 }, size: [2, 2, 2], rotation: 0 }), [1, 2, 3, 2, 3, 4]),
    'pieceBoundingBox computes a fallback box from size/position');
}

// ---- 2. RNG, pools, aliases, priorities, collision helpers ----------------
{
  const mp = 'village/plains/town_centers/plains_meeting_point_3';
  // WorldgenRandom263 setLargeFeatureSeed: seed -> nextLong twice -> xor mix.
  const wr = new J.WorldgenRandom263(0);
  wr.setLargeFeatureSeed(62n, 3, -2);
  const got = [wr.nextInt(1000), wr.nextInt(1000), wr.nextInt(1000)];
  ok(deepEq(got, [852, 617, 533]), 'WorldgenRandom263 setLargeFeatureSeed(62, 3, -2) matches vanilla draw sequence');
  ok(wr.nextLong() === 3494516467821442640n, 'WorldgenRandom263 nextLong is the signed 64-bit Java value');
  const wrA = new J.WorldgenRandom263(0), wrB = new J.WorldgenRandom263(0);
  wrA.setLargeFeatureSeed(42n, 5, 5); wrB.setLargeFeatureSeed(42n, 5, 5);
  ok(wrA.nextInt(1000000) === wrB.nextInt(1000000), 'setLargeFeatureSeed is deterministic for the same seed/chunk');
  wrA.setLargeFeatureSeed(42n, 5, 6);
  ok(new J.WorldgenRandom263(0).nextInt(1) === 0, 'WorldgenRandom263 seeds cleanly from 0');

  // Util.shuffle: backward Fisher-Yates (i = size; i > 1; i-- swap(i-1, nextInt(i))).
  const a = [0, 1, 2, 3, 4];
  const rj = new JavaRandom(123);
  I.shuffleInPlace(a, { nextInt: (n) => rj.nextInt(n) });
  ok(deepEq(a, [1, 3, 4, 0, 2]), 'shuffleInPlace matches vanilla Util.shuffle for seed 123');
  const perm = [0, 1, 2, 3, 4, 5, 6];
  I.shuffleInPlace(perm, new JavaRandom(9));
  ok(deepEq(perm.slice().sort((x, y) => x - y), [0, 1, 2, 3, 4, 5, 6]), 'shuffleInPlace is a permutation');

  // sampleStartHeight: constant / uniform / no-draw cases.
  ok(I.sampleStartHeight({ absolute: 0 }, new JavaRandom(1)) === 0, 'sampleStartHeight absolute 0');
  ok(I.sampleStartHeight({ absolute: -27 }, new JavaRandom(1)) === -27, 'sampleStartHeight absolute -27');
  ok(I.sampleStartHeight({ absolute: 33 }, new JavaRandom(1)) === 33, 'sampleStartHeight absolute 33');
  const ur = new JavaRandom(77);
  const expU = -40 + ur.nextInt(21);
  ok(I.sampleStartHeight({ type: 'minecraft:uniform', min_inclusive: { absolute: -40 }, max_inclusive: { absolute: -20 } }, new JavaRandom(77)) === expU,
    'sampleStartHeight uniform matches min + nextInt(range+1)');
  const c1 = new JavaRandom(5), c2 = new JavaRandom(5);
  I.sampleStartHeight({ type: 'minecraft:uniform', min_inclusive: { absolute: 7 }, max_inclusive: { absolute: 7 } }, c1);
  ok(c1.nextInt(1000) === c2.nextInt(1000), 'uniform start height with equal bounds consumes no RNG');

  // Weighted pool expansion + fallback + empty pool.
  let expBad = 0, poolsChecked = 0;
  for (const pid of ['village/plains/houses', 'village/plains/streets', 'trial_chambers/reward/all', 'ancient_city/city_center', 'pillager_outpost/base_plates']) {
    const pool = I.normalizedPool(pid);
    const raw = T.getPool(pid);
    let sum = 0;
    for (const e of raw.elements) {
      const w = Number(e.weight ?? 1) | 0;
      sum += w;
      const el = pool.elements.find((x) => x.weight === w);
      if (!el) expBad++;
    }
    if (!pool || pool.expanded.length !== sum) expBad++;
    poolsChecked++;
  }
  ok(poolsChecked === 5 && expBad === 0, 'weighted pools expand elements by weight (getRandomTemplate picks from the expanded list)');
  ok(I.normalizedPool('village/plains/houses').expanded.length === 87, 'village/plains/houses expands to 87 weighted entries');
  const emptyPool = I.normalizedPool('empty');
  ok(emptyPool && emptyPool.expanded.length === 0, 'empty pool exists and has no templates');
  ok(I.normalizedPool('village/plains/town_centers').fallback === 'empty', 'pool fallback id is stored (village/plains/town_centers -> empty)');
  ok(I.poolMaxSize(I.normalizedPool('village/plains/houses')) === 12, 'poolMaxSize(village/plains/houses) = 12');
  ok(I.poolMaxSize(I.normalizedPool('village/plains/streets')) === 2, 'poolMaxSize(village/plains/streets) = 2');
  ok(I.poolMaxSize(I.normalizedPool('ancient_city/city_center')) === 31, 'poolMaxSize(ancient_city/city_center) = 31');
  ok(I.poolMaxSize(I.normalizedPool('trial_chambers/chamber/entrance_cap')) === 5, 'poolMaxSize(trial_chambers/chamber/entrance_cap) = 5');

  // pickStartTemplate (legacy helper kept for callers/tests).
  const p1 = J.pickStartTemplate('village_plains', new JavaRandom(12345));
  const p2 = J.pickStartTemplate('village_plains', new JavaRandom(12345));
  ok(p1 && p1.templateId && p1.elementType === 'legacy_single_pool_element', 'pickStartTemplate returns a real template element');
  ok(p1.templateId === p2.templateId, 'pickStartTemplate is deterministic for the same rng');
  ok(J.pickStartTemplate('empty', new JavaRandom(1)) === null, 'pickStartTemplate returns null for the empty pool');

  // elementJigsaws: pos = origin + localPos, shuffled then stably sorted by
  // selection_priority descending.
  {
    const el = I.normalizedPool('village/plains/town_centers').expanded.find((e) => e.location === mp);
    const base = { x: 10, y: 20, z: 30 };
    let jigBad = 0;
    for (let rot = 0; rot < 4; rot++) {
      const rng = new JavaRandom(100 + rot);
      const list = I.elementJigsaws(el, base, rot, { nextInt: (n) => rng.nextInt(n) });
      const expect = conns(mp, rot).map((c) => ({ ...c }));
      expect.sort((x, y) => y.selectionPriority - x.selectionPriority);
      // same multiset of positions and fronts
      const key = (c) => [c.pos[0], c.pos[1], c.pos[2], c.front, c.top].join(',');
      const gotKeys = list.map(key).sort();
      const expKeys = expect.map((c) => [base.x + c.localPos[0], base.y + c.localPos[1], base.z + c.localPos[2], c.front, c.top].join(',')).sort();
      if (!deepEq(gotKeys, expKeys)) jigBad++;
      if (!list.every((c) => c.pos[0] === base.x + c.localPos[0] && c.pos[1] === base.y + c.localPos[1] && c.pos[2] === base.z + c.localPos[2])) jigBad++;
      for (let i = 1; i < list.length; i++) if (list[i - 1].selectionPriority < list[i].selectionPriority) jigBad++;
    }
    ok(jigBad === 0, 'elementJigsaws keeps template order RNG, world offsets, rotation and selection priority order');
    const feat = I.normalizedPool('village/plains/decor').expanded.find((e) => e.type === 'feature_pool_element');
    const fj = I.elementJigsaws(feat, base, 2, new JavaRandom(1));
    ok(fj.length === 1 && fj[0].front === 'down' && fj[0].top === 'south' && fj[0].joint === 'rollable'
      && fj[0].name === null && fj[0].pool === 'empty' && deepEq(fj[0].pos, [10, 20, 30]),
      'feature element exposes one DOWN/SOUTH rollable pseudo-jigsaw with null name and empty pool');
  }

  // canAttach: front opposite, rollable ignores top, target name matching.
  const src = { front: 'north', top: 'up', joint: 'aligned', target: 'entrance', name: 'a' };
  ok(I.canAttach(src, { front: 'south', top: 'up', joint: 'aligned', name: 'entrance' }) === true, 'canAttach accepts opposite fronts with matching top and target name');
  ok(I.canAttach(src, { front: 'south', top: 'down', joint: 'aligned', name: 'entrance' }) === false, 'canAttach rejects aligned joints whose tops differ');
  ok(I.canAttach(src, { front: 'south', top: 'up', joint: 'aligned', name: 'other' }) === false, 'canAttach rejects a target name mismatch');
  ok(I.canAttach(src, { front: 'north', top: 'up', joint: 'aligned', name: 'entrance' }) === false, 'canAttach requires opposite fronts');
  ok(I.canAttach({ ...src, joint: 'rollable' }, { front: 'south', top: 'west', joint: 'aligned', name: 'entrance' }) === true, 'rollable source joint ignores the target top');
  ok(I.canAttach(src, { front: 'south', top: 'up', joint: 'aligned', name: null }) === true, 'null target name (feature pseudo-jigsaw) accepts any source target');
  ok(I.canAttach({ ...src, joint: 'rollable' }, { front: 'south', top: 'down', joint: 'aligned', name: null }) === true, 'rollable source with null target name ignores the target top');
  ok(I.canAttach(src, { front: 'south', top: 'down', joint: 'aligned', name: null }) === false, 'aligned source with null target name still needs equal tops');
  ok(I.canAttach({ front: 'up', top: 'north', joint: 'aligned', target: 'bottom', name: 'x' },
    { front: 'down', top: 'north', joint: 'rollable', name: 'bottom' }) === true, 'vertical connector pair (up/down) with matching top attaches');
  ok(I.canAttach({ front: 'up', top: 'north', joint: 'aligned', target: 'bottom', name: 'x' },
    { front: 'down', top: 'south', joint: 'rollable', name: 'bottom' }) === false, 'vertical pair with different top rejects an aligned source');
  ok(I.canAttach({ front: 'up', top: 'north', joint: 'rollable', target: 'bottom', name: 'x' },
    { front: 'down', top: 'south', joint: 'aligned', name: 'bottom' }) === true, 'vertical pair with different top accepts a rollable source');

  // freeAllows = VoxelShape free region minus deflated (0.25) target box.
  const free = { allowed: [0, 0, 0, 10, 10, 10], excluded: [[4, 4, 4, 6, 6, 6]] };
  ok(I.freeAllows(free, [0, 0, 0, 3, 10, 3]) === true, 'freeAllows accepts a box inside the allowed region');
  ok(I.freeAllows(free, [7, 7, 7, 10, 10, 10]) === true, 'freeAllows accepts a box touching the allowed boundary');
  ok(I.freeAllows(free, [-1, 0, 0, 2, 2, 2]) === false, 'freeAllows rejects a box outside the allowed region');
  ok(I.freeAllows(free, [0, 0, 0, 11, 2, 2]) === false, 'freeAllows rejects a box past the far allowed edge');
  ok(I.freeAllows(free, [3, 3, 3, 4, 4, 4]) === false, 'freeAllows rejects a box touching an excluded box');
  ok(I.freeAllows(free, [3, 3, 3, 3, 6, 6]) === true, 'freeAllows accepts a box one cell before an excluded box');
  ok(I.freeAllows(free, [6, 6, 6, 7, 7, 7]) === false, 'freeAllows rejects a box overlapping the last excluded cell');
  ok(I.freeAllows(free, [7, 4, 4, 9, 6, 6]) === true, 'freeAllows accepts a box one cell after an excluded box');

  // SequencedPriorityIterator: highest priority first, FIFO within a priority.
  const q = new I.SequencedPriorityQueue();
  q.add('a', 0); q.add('b', 0); q.add('c', 5); q.add('d', 5); q.add('e', -1); q.add('f', 3);
  const order = [];
  for (let v = q.next(); v !== null; v = q.next()) order.push(v);
  ok(deepEq(order, ['c', 'd', 'f', 'a', 'b', 'e']), 'sequenced priority queue drains highest priority first, FIFO per priority');
  ok(q.next() === null, 'sequenced priority queue returns null when empty');
  const q2 = new I.SequencedPriorityQueue();
  q2.add('low', 0); q2.add('high', 10); q2.add('mid', 4); q2.add('high2', 10);
  ok(deepEq([q2.next(), q2.next(), q2.next(), q2.next()], ['high', 'high2', 'mid', 'low']),
    'sequenced priority queue respects priorities added after lower ones');
  const q3 = new I.SequencedPriorityQueue();
  q3.add('first', -3); q3.add('second', -3); q3.add('third', -7);
  ok(deepEq([q3.next(), q3.next(), q3.next()], ['first', 'second', 'third']), 'sequenced priority queue handles negative priorities');

  // Pool aliases: direct, random, random_group.
  const direct = J.makeAliasLookup([{ type: 'minecraft:direct', alias: 'minecraft:a', target: 'minecraft:b' }], { x: 0, y: 0, z: 0 }, 1n);
  ok(direct('minecraft:a') === 'b' && direct('minecraft:b') === 'b' && direct('minecraft:z') === 'z',
    'direct alias maps the alias id and passes other ids through');
  const emptyLookup = J.makeAliasLookup(null, { x: 0, y: 0, z: 0 }, 1n);
  ok(emptyLookup('minecraft:a') === 'a', 'empty alias list is the identity lookup');
  const rawRand = [{ type: 'minecraft:random', alias: 'minecraft:t', targets: [
    { data: 'minecraft:x', weight: 1 }, { data: 'minecraft:y', weight: 3 },
  ] }];
  const posR = { x: 5, y: 6, z: 7 };
  const seedR = 42n;
  // Manual PoolAliasLookup.create: JavaRandom(seed).nextLong() factory seed,
  // JavaRandom(Mth.getSeed(pos) ^ factorySeed).nextInt(totalWeight).
  const baseR = new JavaRandom(42);
  const factorySeed = BigInt.asIntN(64, baseR.nextLong());
  const posRng = new JavaRandom(J.mthGetSeed(5, 6, 7) ^ factorySeed);
  const expectedRand = posRng.nextInt(4) < 1 ? 'x' : 'y';
  const lookupR = J.makeAliasLookup(rawRand, posR, seedR);
  ok(lookupR('minecraft:t') === expectedRand, 'random alias matches PoolAliasLookup.create positional RNG (' + expectedRand + ')');
  ok(lookupR('minecraft:t') === lookupR('minecraft:t'), 'random alias is resolved once and cached');
  ok(['x', 'y'].includes(lookupR('minecraft:t')) && lookupR('minecraft:t') !== 'minecraft:t', 'random alias resolves to one of its targets');
  // random_group + following random binding: RNG draw order is list order.
  const rawGroup = [
    { type: 'minecraft:random_group', groups: [
      { weight: 1, data: [{ type: 'minecraft:direct', alias: 'minecraft:r1', target: 'minecraft:g1a' }, { type: 'minecraft:direct', alias: 'minecraft:r2', target: 'minecraft:g1b' }] },
      { weight: 2, data: [{ type: 'minecraft:direct', alias: 'minecraft:r1', target: 'minecraft:g2a' }, { type: 'minecraft:direct', alias: 'minecraft:r2', target: 'minecraft:g2b' }] },
    ] },
    { type: 'minecraft:random', alias: 'minecraft:q', targets: [{ data: 'minecraft:q1', weight: 2 }, { data: 'minecraft:q2', weight: 3 }, { data: 'minecraft:q3', weight: 5 }] },
  ];
  const baseG = new JavaRandom(99);
  const fG = BigInt.asIntN(64, baseG.nextLong());
  const rngG = new JavaRandom(J.mthGetSeed(1, 2, 3) ^ fG);
  const gPick = rngG.nextInt(3);
  const expR1 = gPick < 1 ? 'g1a' : 'g2a';
  const expR2 = gPick < 1 ? 'g1b' : 'g2b';
  const qSel = rngG.nextInt(10);
  const expQ = qSel < 2 ? 'q1' : qSel < 5 ? 'q2' : 'q3';
  const lookupG = J.makeAliasLookup(rawGroup, { x: 1, y: 2, z: 3 }, 99n);
  ok(lookupG('minecraft:r1') === expR1 && lookupG('minecraft:r2') === expR2,
    'random_group picks one weighted group and applies all its direct aliases');
  ok(lookupG('minecraft:q') === expQ, 'bindings after a random_group draw from the same positional RNG in order');
  ok(lookupG('minecraft:r1') === expR1, 'random_group aliases are cached');

  // Real trial_chambers aliases (constants for seed 62, plus family checks).
  const trialAliases = T.getStructureDef('trial_chambers').pool_aliases;
  const al62 = J.makeAliasLookup(trialAliases, { x: 0, y: -26, z: 0 }, 62n);
  ok(al62('trial_chambers/spawner/contents/ranged') === 'trial_chambers/spawner/ranged/stray'
    && al62('trial_chambers/spawner/contents/slow_ranged') === 'trial_chambers/spawner/slow_ranged/stray',
    'trial alias seed 62: ranged + slow_ranged resolve to the stray family');
  ok(al62('trial_chambers/spawner/contents/melee') === 'trial_chambers/spawner/melee/spider', 'trial alias seed 62: melee resolves to spider');
  ok(al62('trial_chambers/spawner/contents/small_melee') === 'trial_chambers/spawner/small_melee/silverfish',
    'trial alias seed 62: small_melee resolves to silverfish');
  const al63 = J.makeAliasLookup(trialAliases, { x: 0, y: -26, z: 0 }, 63n);
  ok(al63('trial_chambers/spawner/contents/ranged') === 'trial_chambers/spawner/ranged/skeleton'
    && al63('trial_chambers/spawner/contents/melee') === 'trial_chambers/spawner/melee/zombie'
    && al63('trial_chambers/spawner/contents/small_melee') === 'trial_chambers/spawner/small_melee/baby_zombie',
    'trial alias seed 63 resolves to skeleton/zombie/baby_zombie');
  const alPos = J.makeAliasLookup(trialAliases, { x: 16, y: -26, z: 0 }, 62n);
  ok(alPos('trial_chambers/spawner/contents/ranged') === 'trial_chambers/spawner/ranged/poison_skeleton'
    && alPos('trial_chambers/spawner/contents/small_melee') === 'trial_chambers/spawner/small_melee/silverfish',
    'trial alias position shift changes the resolved family (poison_skeleton)');
  let familyBad = 0;
  const rangedBases = new Set();
  for (let s = 1; s <= 12; s++) {
    const al = J.makeAliasLookup(trialAliases, { x: 0, y: -26, z: 0 }, BigInt(s));
    const a = al('trial_chambers/spawner/contents/ranged');
    const b = al('trial_chambers/spawner/contents/slow_ranged');
    if (a.split('/').pop() !== b.split('/').pop()) familyBad++;
    if (!['skeleton', 'stray', 'poison_skeleton'].includes(a.split('/').pop())) familyBad++;
    rangedBases.add(a.split('/').pop());
  }
  ok(familyBad === 0, 'trial ranged + slow_ranged always resolve to the same mob family');
  ok(rangedBases.size >= 2, 'trial ranged aliases vary across seeds (' + [...rangedBases].join(',') + ')');
  ok(al62('some/other/pool') === 'some/other/pool', 'unknown trial alias ids pass through unchanged');
}

// ---- 3. generation point / RNG order / options -----------------------------
{
  const defTrial = T.getStructureDef('trial_chambers');
  ok(deepEq(defTrial.start_height, {
    type: 'minecraft:uniform', max_inclusive: { absolute: -20 }, min_inclusive: { absolute: -40 },
  }), 'trial_chambers start_height is uniform [-40,-20]');
  // Vanilla order: sample start_height -> nextInt(4) rotation ->
  // centerPool.getRandomTemplate(nextInt(size)).
  const rng = new J.WorldgenRandom263(0);
  rng.setLargeFeatureSeed(62n, 0, 0);
  const expH = -40 + rng.nextInt(21);
  const expRot = rng.nextInt(4);
  const expPool = T.getPool('trial_chambers/chamber/end');
  const expTpl = T.resolveId(expPool.elements[rng.nextInt(expPool.elements.length)].element.location);
  const trFlat = J.generateJigsawStart('trial_chambers', { seed: 62, chunkX: 0, chunkZ: 0, heightAt: flat });
  ok(expH === -26 && trFlat.startPos.y === expH, 'trial seed 62 chunk (0,0) samples start height -26 first (uniform)');
  ok(trFlat.rotation === expRot && expRot === 3, 'rotation is drawn after start_height (nextInt(4) = 3)');
  ok(trFlat.startTemplateId === expTpl && expTpl === 'trial_chambers/corridor/end_2',
    'start template is drawn third from the expanded start pool (getRandomTemplate)');
  ok(deepEq(trFlat.startPos, { x: 0, y: -26, z: 0 }), 'startPos is (chunkMinX, startHeight, chunkMinZ)');
  ok(trFlat.startPool === 'trial_chambers/chamber/end', 'startPool records the start pool id');
  ok(trFlat.maxDistanceHorizontal === 116 && trFlat.maxDistanceVertical === 116,
    'trial max_distance_from_center 116 applies to horizontal and vertical');
  ok(trFlat.dimensionPadding.bottom === 10 && trFlat.dimensionPadding.top === 10,
    'trial dimension_padding 10 is parsed for bottom and top');
  ok(trFlat.liquidSettings === 'IGNORE_WATERLOGGING', 'trial liquid_settings ignore_waterlogging is read from structure JSON');
  ok(J.generateJigsawStart('village_plains', { seed: 62, chunkX: 0, chunkZ: 0, heightAt: flat }).liquidSettings === 'APPLY_WATERLOGGING',
    'liquid_settings defaults to APPLY_WATERLOGGING when the structure JSON omits it');

  // Uniform heights vary and stay in range over 20 chunks.
  const hs = [];
  for (let cx = 0; cx < 20; cx++) hs.push(J.generateJigsawStart('trial_chambers', { seed: 62, chunkX: cx, chunkZ: 0, heightAt: flat }).startPos.y);
  ok(hs.every((h) => h >= -40 && h <= -20), 'trial start heights stay inside the uniform range [-40,-20]');
  ok(new Set(hs).size === 14, 'trial start heights vary across chunks (' + new Set(hs).size + ' distinct)');
  ok(deepEq(hs.slice(0, 6), [-26, -32, -36, -32, -27, -31]), 'trial start height sequence matches the fixed seed 62 constants');
  ok(J.generateJigsawStart('trial_chambers', { seed: 62, chunkX: 0, chunkZ: 0, heightAt: flat, rng: (() => { const r = new J.WorldgenRandom263(0); r.setLargeFeatureSeed(62n, 0, 0); return r; })() }).startTemplateId === 'trial_chambers/corridor/end_2',
    'generateJigsawStart accepts an already seeded rng');

  // absolute start heights from structure JSON
  const vFlat = J.generateJigsawStart('village_plains', { seed: 62, chunkX: 0, chunkZ: 0, heightAt: flat });
  const acFlat = J.generateJigsawStart('ancient_city', { seed: 62, chunkX: 0, chunkZ: 0, heightAt: flat });
  const trlFlat = J.generateJigsawStart('trail_ruins', { seed: 62, chunkX: 0, chunkZ: 0, heightAt: flat });
  const baFlat = J.generateJigsawStart('bastion_remnant', { seed: 62, chunkX: 0, chunkZ: 0, heightAt: flat });
  ok(vFlat.startPos.y === 0 && acFlat.startPos.y === -27 && trlFlat.startPos.y === -15 && baFlat.startPos.y === 33,
    'absolute start_height values come from the structure JSON (village 0, ancient -27, trail -15, bastion 33)');

  // project_start_to_heightmap: bottomY = position.y + firstFreeHeight(centerX, centerZ, type)
  const calls = [];
  const vProj = J.generateJigsawStart('village_plains', {
    seed: 62, chunkX: 0, chunkZ: 0,
    firstFreeHeight: (x, z, type) => { calls.push([x, z, type]); return 64; },
  });
  ok(calls.length > 0 && calls[0][0] === -5 && calls[0][1] === -5 && calls[0][2] === 'WORLD_SURFACE_WG',
    'project_start_to_heightmap calls getFirstFreeHeight at the start piece center with WORLD_SURFACE_WG');
  ok(vProj.center.y === 64 && vProj.startBoundingBox[1] === 63,
    'village start piece moves so minY + groundLevelDelta (1) sits at the projected height');
  ok(vProj.startPos.y === 0, 'village start_height absolute 0 is added to first free height (position.y + 64)');
  ok(vProj.startPiece.groundLevelDelta === 1, 'pool element ground level delta is 1');
  // trail ruins height projection: center.y = startPos.y + heightAt(center.x, center.z)
  const trlB = J.generateJigsawStart('trail_ruins', { seed: 263, chunkX: 2, chunkZ: -3, heightAt: bumpy });
  ok(trlB.center.y === trlB.startPos.y + bumpy(trlB.center.x, trlB.center.z),
    'terrain-projected start is placed at startPos.y + firstFreeHeight(center)');
  ok(trlB.startPos.y === -15 && trlB.center.y === 51, 'trail ruins seed 263 chunk (2,-3) projects to y=51');
  // firstFreeHeight takes priority over heightAt when both are passed
  const vBoth = J.generateJigsawStart('village_plains', {
    seed: 62, chunkX: 0, chunkZ: 0, heightAt: flat,
    firstFreeHeight: (x, z, type) => 100,
  });
  ok(vBoth.center.y === 100, 'firstFreeHeight callback takes priority over heightAt');
  // project start + couldStructureExistInColumn
  const col = J.generateJigsawStart('village_plains', {
    seed: 62, chunkX: 0, chunkZ: 0, heightAt: flat, couldStructureExistInColumn: () => false,
  });
  ok(col.empty === true && col.error === 'biome-column' && col.pieces.length === 0,
    'couldStructureExistInColumn false rejects a heightmap-projected start');
  const colCalls = [];
  J.generateJigsawStart('village_plains', {
    seed: 62, chunkX: 0, chunkZ: 0, heightAt: flat,
    couldStructureExistInColumn: (x, z, minY, maxY) => { colCalls.push([x, z, minY, maxY]); return true; },
  });
  ok(deepEq(colCalls, [[-5, -5, -64, 319]]), 'couldStructureExistInColumn gets the center column and world height bounds');

  // Non-jigsaw / unknown ids and option errors.
  ok(J.generateJigsawStart('mineshaft', { seed: 1, chunkX: 0, chunkZ: 0 }) === null, 'generateJigsawStart returns null for non-jigsaw structures');
  ok(J.generateJigsawStart('does_not_exist', { seed: 1, chunkX: 0, chunkZ: 0 }) === null, 'generateJigsawStart returns null for unknown structure ids');
  const pad = J.generateJigsawStart('trial_chambers', { seed: 62, chunkX: 0, chunkZ: 0, heightAt: flat, dimensionPadding: 100 });
  ok(pad.empty === true && pad.error === 'dimension-padding', 'dimension_padding rejects a start piece too close to world limits');
  ok(trFlat.empty === false && trFlat.error === undefined, 'successful generation has empty=false and no error');
  ok(trFlat.startPos && vFlat.startPos.x === 0 && vFlat.startPos.z === 0, 'chunk (0,0) startPos is the chunk min corner');
  ok(acFlat.startPos.x === 0 && acFlat.startPos.z === 0 && baFlat.startPos.x === 0 && baFlat.startPos.z === 0,
    'chunk (0,0) start positions use chunkMinX/chunkMinZ = 0');

  // keepJigsawBlocks + maxDepth/maxPieces/maxDistance controls.
  const vKeep = J.generateJigsawStart('village_plains', { seed: 62, chunkX: 0, chunkZ: 0, heightAt: flat, keepJigsawBlocks: true });
  ok(vKeep.keepJigsawBlocks === true && vKeep.pieces.every((p) => p.keepJigsawBlocks === true),
    'keepJigsawBlocks option propagates to the result and every piece');
  const vD1 = J.generateJigsawStart('village_plains', { seed: 62, chunkX: 0, chunkZ: 0, heightAt: flat, maxDepth: 1 });
  ok(vD1.pieces.length === 12 && Math.max(...vD1.pieces.map((p) => p.depth)) === 2
    && deepEq(vD1.boundingBox, [-30, 63, -28, 18, 76, 13]),
    'maxDepth override 1 limits expansion (12 pieces; depth 0,1 + fallback children at depth 2)');
  ok(vD1.pieces.length < vFlat.pieces.length, 'maxDepth 1 yields fewer pieces than the full village (12 < 100)');
  ok(vD1.maxDepth === 1, 'result records the maxDepth override');
  const vMp = J.generateJigsawStart('village_plains', { seed: 62, chunkX: 0, chunkZ: 0, heightAt: flat, maxPieces: 1 });
  ok(vMp.pieces.length === 1 && vMp.pieces[0] === vMp.startPiece, 'maxPieces 1 returns only the start piece');
  const vD30 = J.generateJigsawStart('village_plains', { seed: 62, chunkX: 0, chunkZ: 0, heightAt: flat, maxDistanceFromCenter: 30 });
  ok(vD30.pieces.length === 36 && deepEq(vD30.boundingBox, [-35, 63, -35, 25, 76, 13]),
    'maxDistanceFromCenter 30 shrinks the village (36 pieces, bbox [-35..25])');
  ok(vD30.maxDistanceHorizontal === 30 && vD30.maxDistanceVertical === 30, 'numeric max_distance_from_center applies to both axes');
  ok(vD30.pieces.every((p) => p.boundingBox[0] >= vD30.center.x - 30 && p.boundingBox[3] <= vD30.center.x + 30
    && p.boundingBox[2] >= vD30.center.z - 30 && p.boundingBox[5] <= vD30.center.z + 30),
    'every piece box stays inside the maxDistanceFromCenter square');
  const vDObj = J.generateJigsawStart('village_plains', { seed: 62, chunkX: 0, chunkZ: 0, heightAt: flat, maxDistanceFromCenter: { horizontal: 40, vertical: 20 } });
  ok(vDObj.pieces.length === 74 && deepEq(vDObj.boundingBox, [-45, 63, -45, 35, 76, 23]),
    'object max_distance_from_center {horizontal:40, vertical:20} applies per axis (74 pieces)');
  ok(vDObj.maxDistanceHorizontal === 40 && vDObj.maxDistanceVertical === 20, 'per-axis max distance values are reported');
  const vYCap = J.generateJigsawStart('trail_ruins', { seed: 62, chunkX: 0, chunkZ: 0, heightAt: flat, maxY: 60 });
  ok(vYCap.boundingBox[4] <= 60, 'maxY bounds the vertical allowed region (trail bbox maxY <= 60)');

  // Expansion hack changes both piece count and expanded bounding boxes.
  const direct = (hack) => J.assembleJigsaw({
    structureId: 'village_plains', templateId: 'village/plains/town_centers/plains_meeting_point_3',
    position: { x: 0, y: 64, z: 0 }, rotation: 2, useExpansionHack: hack,
  }, { rng: new JavaRandom(5), heightAt: () => 64 });
  const dNo = direct(false), dHack = direct(true);
  const expCount = (r) => r.pieces.filter((p) => {
    if (!p.templateId || p.components.length !== 1) return false;
    const sz = T.transformedSize(T.getTemplate(p.templateId).size, p.rotation);
    return p.boundingBox[4] - p.boundingBox[1] + 1 > sz[1];
  }).length;
  ok(dNo.pieces.length === 46 && dHack.pieces.length === 118,
    'expansion hack changes the village piece set (46 pieces off, 118 pieces on)');
  ok(expCount(dNo) === 0 && expCount(dHack) === 33,
    'expansion hack extends 33 target piece bounding boxes upward (off: 0)');
  ok(deepEq(dNo.boundingBox, [-52, 63, -75, 69, 71, 45]) && deepEq(dHack.boundingBox, [-75, 63, -65, 74, 76, 75]),
    'expansion hack bounding boxes match fixed constants');
  ok(dNo.useExpansionHack === false && dHack.useExpansionHack === true, 'result records useExpansionHack');
  ok(vFlat.useExpansionHack === true && trFlat.useExpansionHack === false,
    'use_expansion_hack comes from structure JSON (village on, trial off)');
}

// ---- 4. fixed-seed assemblies over real 26.3 structures --------------------
const SPECS = [
  // id, seed, chunkX, chunkZ, heightAt, expected
  ['village_plains', 62, 0, 0, flat, { n: 100, bb: [-84, 63, -85, 57, 76, 35], start: 'village/plains/town_centers/plains_meeting_point_3', rot: 2, center: { x: -5, y: 64, z: -5 }, startBB: [-10, 63, -10, 0, 71, 0], startPos: { x: 0, y: 0, z: 0 }, att: 84, feats: 15, lists: 0, maxDepth: 7, size: 6, expanded: 27, junctions: 198, pad: 0 }],
  ['pillager_outpost', 62, 0, 0, flat, { n: 18, bb: [-31, 63, -31, 16, 92, 16], start: 'pillager_outpost/base_plate', rot: 2, center: { x: -7, y: 64, z: -7 }, startBB: [-15, 63, -15, 0, 92, 0], startPos: { x: 0, y: 0, z: 0 }, att: 17, feats: 0, lists: 1, maxDepth: 2, size: 7, expanded: 3, junctions: 34, pad: 0 }],
  ['trial_chambers', 62, 0, 0, flat, { n: 242, bb: [-77, -35, -81, 43, 2, 11], start: 'trial_chambers/corridor/end_2', rot: 3, center: { x: 9, y: -26, z: -9 }, startBB: [0, -27, -18, 18, -8, 0], startPos: { x: 0, y: -26, z: 0 }, att: 241, feats: 0, lists: 0, maxDepth: 9, size: 20, expanded: 0, junctions: 482, pad: 10 }],
  ['ancient_city', 62, 0, 0, flat, { n: 85, bb: [-77, -52, -112, 109, -22, 101], start: 'ancient_city/city_center/city_center_3', rot: 2, center: { x: 4, y: -27, z: 0 }, startBB: [-4, -52, -20, 13, -22, 20], startPos: { x: 0, y: -27, z: 0 }, att: 66, feats: 18, lists: 0, maxDepth: 7, size: 7, expanded: 0, junctions: 168, pad: 0 }],
  ['trail_ruins', 62, 0, 0, flat, { n: 19, bb: [-14, 43, -41, 13, 64, 10], start: 'trail_ruins/tower/tower_5', rot: 2, center: { x: -3, y: 49, z: -3 }, startBB: [-6, 48, -6, 0, 60, 0], startPos: { x: 0, y: -15, z: 0 }, att: 18, feats: 0, lists: 0, maxDepth: 7, size: 7, expanded: 0, junctions: 36, pad: 0 }],
  ['abandoned_camp_forest', 62, 0, 0, flat, { n: 2, bb: [-7, 62, -8, 10, 70, 1], start: 'abandoned_camp/tent/forest/tent_forest_10', rot: 2, center: { x: -3, y: 64, z: -3 }, startBB: [-7, 63, -7, 0, 70, 0], startPos: { x: 0, y: 0, z: 0 }, att: 1, feats: 0, lists: 0, maxDepth: 1, size: 2, expanded: 0, junctions: 2, pad: 0 }],
  ['bastion_remnant', 62, 0, 0, flat, { n: 53, bb: [-24, 31, -47, 31, 95, 16], start: 'bastion/bridge/starting_pieces/entrance_base', rot: 2, center: { x: -7, y: 33, z: -15 }, startBB: [-15, 32, -31, 0, 63, 0], startPos: { x: 0, y: 33, z: 0 }, att: 52, feats: 0, lists: 0, maxDepth: 3, size: 6, expanded: 0, junctions: 104, pad: 0 }],
  ['village_plains', 42, 3, -2, bumpy, { n: 160, bb: [-20, 63, -105, 113, 83, 32], start: 'village/plains/town_centers/plains_meeting_point_2', rot: 0, center: { x: 51, y: 66, z: -25 }, startBB: [48, 65, -32, 55, 69, -18], startPos: { x: 48, y: 0, z: -32 }, att: 143, feats: 16, lists: 0, maxDepth: 7, size: 6, expanded: 31, junctions: 318, pad: 0 }],
  ['trial_chambers', 0, 0, 0, bumpy, { n: 248, bb: [-77, -38, -81, 47, -3, 30], start: 'trial_chambers/corridor/end_1', rot: 3, center: { x: 9, y: -28, z: -9 }, startBB: [0, -29, -18, 18, -10, 0], startPos: { x: 0, y: -28, z: 0 }, att: 247, feats: 0, lists: 0, maxDepth: 8, size: 20, expanded: 0, junctions: 494, pad: 10 }],
  ['ancient_city', 263, -4, 7, bumpy, { n: 100, bb: [-173, -52, 4, 45, -22, 229], start: 'ancient_city/city_center/city_center_1', rot: 3, center: { x: -64, y: -27, z: 116 }, startBB: [-84, -52, 108, -44, -22, 125], startPos: { x: -64, y: -27, z: 112 }, att: 82, feats: 17, lists: 1, maxDepth: 7, size: 7, expanded: 0, junctions: 198, pad: 0 }],
  ['pillager_outpost', 7, 5, 5, bumpy, { n: 6, bb: [64, 65, 64, 111, 98, 111], start: 'pillager_outpost/base_plate', rot: 0, center: { x: 87, y: 70, z: 87 }, startBB: [80, 69, 80, 95, 98, 95], startPos: { x: 80, y: 0, z: 80 }, att: 5, feats: 0, lists: 1, maxDepth: 2, size: 7, expanded: 3, junctions: 10, pad: 0 }],
  ['bastion_remnant', 42, 1, 1, bumpy, { n: 73, bb: [-33, 32, -5, 16, 87, 61], start: 'bastion/units/air_base', rot: 1, center: { x: -6, y: 33, z: 38 }, startBB: [-29, 32, 16, 16, 55, 61], startPos: { x: 16, y: 33, z: 16 }, att: 72, feats: 0, lists: 0, maxDepth: 6, size: 6, expanded: 0, junctions: 144, pad: 0 }],
  ['trail_ruins', 263, 2, -3, bumpy, { n: 19, bb: [19, 48, -89, 43, 66, -38], start: 'trail_ruins/tower/tower_4', rot: 2, center: { x: 29, y: 51, z: -51 }, startBB: [26, 50, -54, 32, 62, -48], startPos: { x: 32, y: -15, z: -48 }, att: 18, feats: 0, lists: 0, maxDepth: 7, size: 7, expanded: 0, junctions: 36, pad: 0 }],
  ['abandoned_camp_taiga', 11, 1, 0, bumpy, { n: 2, bb: [9, 66, -8, 26, 73, 1], start: 'abandoned_camp/tent/taiga/tent_taiga_6', rot: 2, center: { x: 12, y: 67, z: -3 }, startBB: [9, 66, -7, 16, 73, 0], startPos: { x: 16, y: 0, z: 0 }, att: 1, feats: 0, lists: 0, maxDepth: 1, size: 2, expanded: 0, junctions: 2, pad: 0 }],
];
const results = new Map();
{
  let failSpecs = 0;
  const expect = (cond, msg) => { if (!cond) { failSpecs++; console.error('  spec check failed: ' + msg); } };
  const runDet = new Set(['village_plains|62|0|0', 'trial_chambers|62|0|0', 'ancient_city|62|0|0', 'pillager_outpost|62|0|0']);
  const checkedBoxes = new Map();
  for (const [id, seed, cx, cz, h, e] of SPECS) {
    const tag = id + ' s' + seed + ' (' + cx + ',' + cz + ')';
    const key = id + '|' + seed + '|' + cx + '|' + cz;
    const r = J.generateJigsawStart(id, { seed, chunkX: cx, chunkZ: cz, heightAt: h });
    results.set(key, r);
    expect(r && !r.empty, tag + ': result non-empty');
    if (!r || r.empty) continue;
    const pieces = r.pieces;
    const def = T.getStructureDef(id);
    const att = pieces.filter((p) => p.attach && p.templateId).length;
    const feats = pieces.filter((p) => p.elementType === 'feature_pool_element').length;
    const lists = pieces.filter((p) => p.components && p.components.length > 1).length;
    const junctions = pieces.reduce((n, p) => n + p.junctions.length, 0);
    const maxD = Math.max(...pieces.map((p) => p.depth));
    expect(pieces.length === e.n, tag + ': piece count ' + pieces.length + ' != ' + e.n);
    expect(r.startTemplateId === e.start, tag + ': start template ' + r.startTemplateId + ' != ' + e.start);
    expect(r.rotation === e.rot, tag + ': start rotation ' + r.rotation + ' != ' + e.rot);
    expect(r.startPos.x === cx * 16 && r.startPos.z === cz * 16 && r.startPos.y === e.startPos.y
      && e.startPos.x === cx * 16 && e.startPos.z === cz * 16, tag + ': startPos ' + j(r.startPos) + ' != ' + j(e.startPos));
    expect(deepEq(r.center, e.center), tag + ': center ' + j(r.center) + ' != ' + j(e.center));
    expect(deepEq(r.startBoundingBox, e.startBB), tag + ': start bounding box ' + j(r.startBoundingBox) + ' != ' + j(e.startBB));
    expect(deepEq(r.boundingBox, e.bb), tag + ': overall bounding box ' + j(r.boundingBox) + ' != ' + j(e.bb));
    expect(att === e.att && feats === e.feats && lists === e.lists && junctions === e.junctions,
      tag + ': attach/feature/list/junction counts ' + [att, feats, lists, junctions].join('/') + ' != ' + [e.att, e.feats, e.lists, e.junctions].join('/'));
    expect(maxD === e.maxDepth, tag + ': max depth ' + maxD + ' != ' + e.maxDepth);
    expect(maxD <= def.size + 1, tag + ': depth stays within size+1 (fallback children at maxDepth)');
    // non-overlap between unrelated pieces
    let ov = 0;
    for (let i = 0; i < pieces.length; i++) for (let k = i + 1; k < pieces.length; k++) {
      if (related(pieces[i], pieces[k])) continue;
      if (partialOverlap(pieces[i].boundingBox, pieces[k].boundingBox)) ov++;
    }
    expect(ov === 0, tag + ': unrelated piece overlaps = ' + ov);
    // allowed region
    const allow = allowedRegion(r, e.pad, e.pad);
    expect(pieces.every((p) => p.boundingBox[0] >= allow[0] && p.boundingBox[3] <= allow[3]
      && p.boundingBox[1] >= allow[1] && p.boundingBox[4] <= allow[4]
      && p.boundingBox[2] >= allow[2] && p.boundingBox[5] <= allow[5]), tag + ': all piece boxes stay inside the allowed region');
    // attachments, junction records and depth links
    const as = attachStats(r, h);
    expect(as.bad === 0 && as.n === e.att, tag + ': attachment alignment bad=' + as.bad + ' n=' + as.n);
    expect(pieces[0].depth === 0 && pieces[0] === r.startPiece && pieces[0].parent === null,
      tag + ': first piece is the depth-0 start piece');
    // bounding boxes: template boxes, expansion hack, list unions, feature points
    const bs = bboxStats(r, !!def.use_expansion_hack);
    expect(bs.bad === 0, tag + ': piece bbox validity bad=' + bs.bad);
    expect(bs.expanded === e.expanded, tag + ': expansion-hack boxes ' + bs.expanded + ' != ' + e.expanded);
    if (id === 'village_plains' || id === 'pillager_outpost') {
      expect(pieces.every((p) => p.rotation >= 0 && p.rotation <= 3 && p.mirror === false), tag + ': jigsaw pieces are rotated only, never mirrored');
    }
    checkedBoxes.set(key, { att, feats, lists, junctions, maxD });
  }
  ok(failSpecs === 0, 'all 14 fixed-seed structures match expected counts, bounding boxes, starts, depth, overlaps, allowed region, attachments and boxes');
  ok(checkedBoxes.size === 14, 'all 14 fixed-seed specs produced a result');

  // Determinism + seed variation (rerun four structures).
  let detBad = 0;
  for (const key of runDet) {
    const [id, seed, cx, cz] = key.split('|');
    const h = (id === 'village_plains' && seed === '62') || (id === 'pillager_outpost' && seed === '62') || (id === 'trial_chambers' && seed === '62') || (id === 'ancient_city' && seed === '62') ? flat : bumpy;
    const r = results.get(key);
    const r2 = J.generateJigsawStart(id, { seed: Number(seed), chunkX: Number(cx), chunkZ: Number(cz), heightAt: h });
    if (sig(r) !== sig(r2)) detBad++;
    if (r2 === r) detBad++; // must be a fresh result object, not a cache hit
    J.resetJigsawCaches();
    const r3 = J.generateJigsawStart(id, { seed: Number(seed), chunkX: Number(cx), chunkZ: Number(cz), heightAt: h });
    if (sig(r) !== sig(r3)) detBad++;
  }
  ok(detBad === 0, 'repeated runs (and runs after resetJigsawCaches) return identical signatures');
  const vOther = J.generateJigsawStart('village_plains', { seed: 63, chunkX: 0, chunkZ: 0, heightAt: flat });
  ok(sig(vOther) !== sig(results.get('village_plains|62|0|0')), 'a different seed produces a different village');

  // startRecordFromPieces on the flat village and trial results.
  {
    const v = results.get('village_plains|62|0|0');
    const sr = J.startRecordFromPieces('village_plains', 0, 0, v.pieces);
    ok(sr.id === 'village_plains' && sr.ChunkX === 0 && sr.ChunkZ === 0, 'startRecordFromPieces keeps structure id and chunk');
    ok(deepEq(sr.BB, v.boundingBox), 'start record BB equals the piece bounding box');
    ok(sr.Children.length === v.pieces.length, 'start record Children count equals piece count (village ' + sr.Children.length + ')');
    const firstChild = v.pieces[0];
    ok(sr.Children[0].Rot === ['NONE', 'CLOCKWISE_90', 'CLOCKWISE_180', 'COUNTERCLOCKWISE_90'][firstChild.rotation]
      && sr.Children[0].Mirror === 'NONE' && sr.Children[0].O === 'SOUTH' && sr.Children[0].Rot === 'CLOCKWISE_180',
      'start record children carry vanilla rotation/orientation names (Rot=CLOCKWISE_180, O=SOUTH, Mirror=NONE)');
    ok(sr.Children.every((c, i) => c.Depth === v.pieces[i].depth && deepEq(c.BB, v.pieces[i].boundingBox)),
      'start record children keep each piece depth and bounding box');
    const featChild = sr.Children.find((c, i) => v.pieces[i].elementType === 'feature_pool_element');
    ok(!!featChild && !!featChild.id && featChild.id === v.pieces[sr.Children.indexOf(featChild)].feature,
      'feature pieces become start-record children with the feature id');
    const srT = J.startRecordFromPieces('minecraft:trial_chambers', 0, 0, results.get('trial_chambers|62|0|0').pieces);
    ok(srT.Children.length === 242 && srT.id === 'minecraft:trial_chambers', 'trial start record carries all 242 pieces');
    ok(srT.Children.every((c) => c.BB.length === 6 && c.BB[0] <= c.BB[3] && c.BB[1] <= c.BB[4] && c.BB[2] <= c.BB[5]),
      'every start-record child has a valid bounding box');
    ok(sr.reference && sr.reference.x === 8 && sr.reference.z === 8, 'start record reference is the chunk center column');
  }

  // Start piece / anchor specifics from the flat results.
  {
    const v = results.get('village_plains|62|0|0');
    const cp = v.startPiece;
    ok(cp.templateId === 'village/plains/town_centers/plains_meeting_point_3' && deepEq(cp.position, { x: -10, y: 63, z: -10 })
      && deepEq(cp.boundingBox, [-10, 63, -10, 0, 71, 0]), 'village start piece position/bbox match the fixed seed 62 constants');
    const ac = results.get('ancient_city|62|0|0');
    const ancs = J.orientedConnectors(ac.centerPiece.templateId, ac.centerPiece.rotation, false).filter((c) => c.name === 'city_anchor');
    ok(ancs.length === 1, 'ancient city start template has exactly one city_anchor jigsaw');
    ok(ancs.length === 1 && ac.centerPiece.position.x + ancs[0].localPos[0] === ac.startPos.x
      && ac.centerPiece.position.z + ancs[0].localPos[2] === ac.startPos.z
      && ac.centerPiece.position.y + ancs[0].localPos[1] === ac.startPos.y - 1,
      'start_jigsaw_name anchors city_anchor at the generation point (groundLevelDelta shifts it down 1)');
    ok(deepEq(ac.localAnchorPosition, [-13, 24, -20]) && ac.localAnchorPosition[1] === 24,
      'localAnchorPosition is anchoredPosition - position ([-13,24,-20])');
    ok(ac.center.y === ac.startPos.y && ac.center.y === -27, 'ancient city centerY = bottomY + localAnchorPosition.y = startPos.y');
    ok(ac.centerPiece.rotation === 2 && ac.centerPiece.groundLevelDelta === 1, 'ancient city start piece rotation 2 / groundLevelDelta 1');
    // trial start piece: no anchor, offset by min-corner transform t0
    const tr = results.get('trial_chambers|62|0|0');
    const t0T = I.elementT0({ type: 'single_pool_element', location: tr.centerPiece.templateId }, tr.centerPiece.rotation);
    ok(tr.centerPiece.position.x === tr.startPos.x - t0T[0] && tr.centerPiece.position.z === tr.startPos.z - t0T[2]
      && tr.centerPiece.position.y === tr.startPos.y - 1,
      'unanchored start piece = startPos - elementT0 (rot 3 t0 [0,0,18]) shifted down by groundLevelDelta 1');
    ok(deepEq(t0T, [0, 0, 18]) && deepEq(tr.centerPiece.position, { x: 0, y: -27, z: -18 }),
      'trial start piece min corner is (0,-27,-18)');
    ok(tr.center.x === 9 && tr.center.z === -9, 'trial start piece center is the bbox center (truncating division)');
  }
}

// ---- 5. list / feature / empty element behaviour ---------------------------
{
  const v = results.get('village_plains|62|0|0');
  const feats = v.pieces.filter((p) => p.elementType === 'feature_pool_element');
  ok(feats.length === 15, 'village seed 62 contains 15 feature pieces (decor trees/plants)');
  const f0 = feats[0];
  ok(f0.templateId === null && typeof f0.feature === 'string' && f0.feature === 'flower_plain',
    'feature piece carries the placed feature id and no template');
  ok(deepEq(f0.position, { x: -8, y: 64, z: -19 }) && deepEq(f0.boundingBox, [-8, 64, -19, -8, 64, -19]),
    'feature piece position/bbox match fixed constants (flower_plain at -8,64,-19)');
  ok(f0.nonSolid === true && f0.pool === 'village/plains/decor' && f0.depth === 2 && f0.rotation === 2,
    'feature piece has nonSolid, pool, depth and rotation');
  ok(feats.every((p) => p.boundingBox[0] === p.boundingBox[3] && p.boundingBox[1] === p.boundingBox[4] && p.boundingBox[2] === p.boundingBox[5]),
    'all feature piece boxes are single points');
  ok(J.paintPiece(f0, {}) === 0 && J.pieceWorldBlocks(f0, {}).length === 0, 'feature pieces paint no template blocks');
  const fNames = new Set();
  for (let s = 1; s <= 6; s++) {
    const r = J.generateJigsawStart('village_plains', { seed: s, chunkX: 0, chunkZ: 0, heightAt: flat });
    for (const p of r.pieces) if (p.elementType === 'feature_pool_element') fNames.add(p.feature);
  }
  ok(fNames.size >= 2, 'feature pieces vary across seeds (' + fNames.size + ' distinct features)');

  // list element pieces (pillager outpost towers)
  const po = results.get('pillager_outpost|62|0|0');
  const listPieces = po.pieces.filter((p) => p.components.length > 1);
  ok(listPieces.length === 1, 'pillager outpost seed 62 has one list_pool_element piece');
  const lp = listPieces[0];
  ok(deepEq(lp.position, { x: -14, y: 63, z: -14 }) && deepEq(lp.boundingBox, [-14, 63, -14, 0, 85, 0]) && lp.rotation === 2,
    'list piece position/bbox/rotation match fixed constants');
  ok(lp.components.length === 2 && lp.components[0].templateId === 'pillager_outpost/watchtower'
    && lp.components[1].templateId === 'pillager_outpost/watchtower_overgrown',
    'list piece holds both watchtower component templates');
  ok(deepEq(lp.components.map((c) => c.offset), [[0, 0, 0], [0, 0, 0]]), 'watchtower list components share the same anchor offset');
  ok(lp.elementType === 'list_pool_element' && lp.components.every((c) => c.elementType === 'legacy_single_pool_element'),
    'list piece keeps its component element types');
  ok(lp.boundingBox[4] - lp.boundingBox[1] + 1 === 23, 'list bounding box spans the tallest component (23)');
  ok(lp.components[1].processors === 'minecraft:outpost_rot', 'per-component processors survive list normalization');
  ok(lp.components[0].processors !== lp.components[1].processors, 'list components keep independent processor lists');
  const ac263 = results.get('ancient_city|263|-4|7');
  const acLists = ac263.pieces.filter((p) => p.components.length > 1);
  ok(acLists.length === 1 && acLists[0].components.length >= 2, 'ancient_city seed 263 (-4,7) contains a multi-component list piece');
  ok(acLists[0].components.every((c) => T.listTemplateIds().includes(c.templateId)), 'ancient city list components are real templates');
  // first component of the list drives jigsaws (checked via attachStats above)

  // empty pool / missing pool / direct API guards
  ok(I.normalizedPool('empty').expanded.length === 0, 'empty pool expansion is empty');
  ok(I.normalizedPool('__nope__') === null, 'unknown pool normalizes to null');
  let threwEmpty = false, threwMissing = false;
  try { J.assembleJigsaw({ pool: 'empty', position: { x: 0, y: 64, z: 0 } }, { rng: new JavaRandom(1) }); } catch (e) { threwEmpty = /empty start pool/.test(e.message); }
  try { J.assembleJigsaw({ templateId: 'does_not_exist', position: { x: 0, y: 64, z: 0 } }, { rng: new JavaRandom(1) }); } catch (e) { threwMissing = /missing start template/.test(e.message); }
  ok(threwEmpty, 'assembleJigsaw rejects the empty start pool');
  ok(threwMissing, 'assembleJigsaw rejects a missing start template');
  const noDef = J.generateJigsawStart('village_plains', { seed: 1, chunkX: 0, chunkZ: 0, heightAt: flat });
  ok(noDef.pieces.every((p) => p.templateId || p.elementType === 'feature_pool_element'),
    'every non-feature piece has a templateId');
  // direct assembleJigsaw: deterministic, honours explicit rotation and seed-only mode
  const mkDirect = () => J.assembleJigsaw({
    structureId: 'village_plains', templateId: 'village/plains/town_centers/plains_meeting_point_3',
    position: { x: 0, y: 64, z: 0 }, rotation: 0,
  }, { seed: 4242, heightAt: flat });
  const dA = mkDirect(), dB = mkDirect();
  ok(sig(dA) === sig(dB) && dA.pieces.length > 5, 'assembleJigsaw is deterministic from a numeric seed without rng');
  const dSeed2 = J.assembleJigsaw({
    structureId: 'village_plains', templateId: 'village/plains/town_centers/plains_meeting_point_3',
    position: { x: 0, y: 64, z: 0 }, rotation: 0,
  }, { seed: 4243, heightAt: flat });
  ok(sig(dA) !== sig(dSeed2), 'assembleJigsaw numeric seed reaches the RNG (seed 4242 vs 4243 differ)');
  ok(dA.pieces[0].rotation === 0 && dA.startPiece === dA.pieces[0], 'assembleJigsaw honours an explicit start rotation');
  ok(dA.pieces[0].templateId === 'village/plains/town_centers/plains_meeting_point_3' && deepEq(dA.pieces[0].position, { x: 0, y: 63, z: 0 })
    && deepEq(dA.startPos, { x: 0, y: 64, z: 0 }),
    'direct assembleJigsaw keeps startPos and shifts the start piece down by groundLevelDelta (y 63)');
  const dPool = J.assembleJigsaw({ structureId: 'abandoned_camp_forest', position: { x: 0, y: 64, z: 0 } }, { rng: new JavaRandom(3), heightAt: flat });
  ok(dPool.pieces.length >= 1 && dPool.startTemplateId && dPool.startTemplateId.startsWith('abandoned_camp/'),
    'assembleJigsaw can pick a start element from the structure start pool');
}

// ---- 6. painting pieces ----------------------------------------------------
{
  const v = results.get('village_plains|62|0|0');
  const vp = v.pieces.find((p) => p.templateId === 'village/plains/town_centers/plains_meeting_point_3');
  const tpl = T.getTemplate(vp.templateId);
  const raw = tpl.blocks;
  let rawAir = 0, rawSB = 0, rawJig = 0, nonAirFinal = 0;
  for (const b of raw) {
    if (isAir(b.name)) rawAir++;
    if (b.name === 'structure_block') rawSB++;
    if (b.name === 'jigsaw') {
      rawJig++;
      const fs = T.resolveId(String(b.nbt?.final_state ?? 'minecraft:air'));
      if (fs !== 'structure_void' && !isAir(fs)) nonAirFinal++;
    }
  }
  const full = J.pieceWorldBlocks(vp, {});
  ok(full.length === 224 && raw.length === 229 && rawAir === 2 && rawSB === 0 && rawJig === 8,
    'legacy meeting point template: 229 raw (2 air, 8 jigsaw) -> 224 placed blocks');
  const fullNames = namesOf(full);
  ok(Object.keys(fullNames).every((n) => !isAir(n) && n !== 'jigsaw' && n !== 'structure_block'),
    'legacy single pool element ignores template air, replaces jigsaw and skips structure blocks');
  ok(nonAirFinal === 5, 'meeting point has 5 jigsaw blocks with non-air final_state (3 structure_void dropped)');
  let finalBad = 0, finalFound = 0;
  for (const b of raw) {
    if (b.name !== 'jigsaw') continue;
    const fs = T.resolveId(String(b.nbt?.final_state ?? 'minecraft:air'));
    if (fs === 'structure_void' || isAir(fs)) continue;
    const [lx, ly, lz] = T.transformPosition(b.x, b.y, b.z, tpl.size, vp.rotation, false);
    const wx = vp.position.x + lx, wy = vp.position.y + ly, wz = vp.position.z + lz;
    const hit = full.find((q) => q[0] === wx && q[1] === wy && q[2] === wz);
    if (!hit || NAMES(hit[3]) !== fs) finalBad++;
    else finalFound++;
  }
  ok(finalBad === 0 && finalFound === 5, 'jigsaw blocks are replaced by their final_state at the rotated world position');
  ok(vp.keepJigsawBlocks === false && vp.projection === 'rigid', 'village meeting point piece is rigid and drops jigsaws');

  const keep = J.pieceWorldBlocks(vp, { keepJigsawBlocks: true });
  ok(keep.length === 227 && keep.filter((q) => NAMES(q[3]) === 'jigsaw').length === 8,
    'keepJigsawBlocks keeps all 8 jigsaw blocks (227 placed = 229 - 2 ignored air)');
  ok(keep.some((q) => NAMES(q[3]) === 'jigsaw'), 'kept jigsaw blocks carry the jigsaw block state');
  ok(keep.length > full.length, 'keepJigsawBlocks emits the 3 structure_void jigsaw blocks that default placement drops');

  // world.setState path + emit path return count
  const cells = new Map();
  const world = { stateAt: () => 0, setState: (x, y, z, s) => { cells.set(x + ',' + y + ',' + z, s); }, heightAt: () => 64 };
  const wret = J.paintPiece(vp, { world, heightAt: () => 64 });
  ok(wret === 224 && cells.size === 224, 'paintPiece writes 224 blocks through world.setState and returns the count');
  let emitted = 0;
  const eret = J.paintPiece(vp, { emit: () => { emitted++; } });
  ok(eret === 224 && emitted === 224, 'paintPiece writes 224 blocks through an emit callback');
  ok(typeof vp.paintPiece === 'undefined' && J.pieceWorldBlocks(vp, {}).length === 224, 'pieceWorldBlocks emits the same 224 blocks');

  // clip: before processors on pre-gravity coordinates, and after (final pos)
  const clip = [-10, -100, -10, -5, 200, -5];
  const filtered = full.filter((b) => b[0] >= -10 && b[0] <= -5 && b[2] >= -10 && b[2] <= -5);
  const clipped = J.pieceWorldBlocks(vp, { clip });
  ok(clipped.length === 74 && filtered.length === 74, 'clip keeps 74 of 224 meeting point blocks');
  ok(deepEq(clipped, filtered), 'clipped blocks equal the unclipped list filtered to the clip box');
  const clippedNoAir = J.pieceWorldBlocks(vp, { clip, placeAir: false });
  ok(deepEq(clippedNoAir, clipped), 'placeAir:false does not change legacy pieces (air is already ignored)');

  // terrain_matching gravity: y = height(worldX, worldZ) + offset(-1) + raw local y
  const straight = 'village/plains/streets/straight_05';
  const tm = {
    templateId: straight, position: { x: 5, y: 63, z: 7 }, rotation: 1,
    projection: 'terrain_matching', elementType: 'legacy_single_pool_element',
    components: [{ templateId: straight, processors: null, projection: 'terrain_matching', elementType: 'legacy_single_pool_element', offset: [0, 0, 0] }],
  };
  const tmFlat = J.pieceWorldBlocks(tm, { heightAt: () => 80 });
  ok(tmFlat.length === 51, 'terrain_matching legacy street places 51 non-air blocks (250 air + 6 jigsaw dropped/replaced)');
  ok(tmFlat.every((q) => q[1] === 79), 'gravity puts flat street blocks at height + (-1) + rawY (79)');
  ok(tmFlat.every((q) => !isAir(NAMES(q[3])) && NAMES(q[3]) !== 'jigsaw'), 'gravity street output has no air or jigsaw blocks');
  const h2 = (x, z) => 80 + (((x % 2) + 2) % 2);
  const tmBumpy = J.pieceWorldBlocks(tm, { heightAt: h2 });
  ok(tmBumpy.length === 51 && tmBumpy.every((q) => q[1] === h2(q[0], q[2]) - 1),
    'gravity samples height per world column (y = heightAt(worldX, worldZ) - 1 + rawY)');
  ok(tmBumpy.some((q) => q[1] === 79) && tmBumpy.some((q) => q[1] === 80), 'per-column heights produce 79 and 80');
  ok(J.pieceWorldBlocks(tm, { heightAt: h2, clip: [-1000, 80, -1000, 1000, 200, 1000] }).length === 0,
    'clip is applied before gravity on the raw world position (pre-gravity y=63 is outside 80..200)');
  ok(J.pieceWorldBlocks(tm, { heightAt: h2, clip: [-1000, 63, -1000, 1000, 63, 1000] }).length === 0,
    'final clip check applies after gravity (final y 79/80 is outside y=63)');
  ok(J.pieceWorldBlocks(tm, { heightAt: h2, clip: [-1000, 63, -1000, 1000, 79, 1000] }).length === tmBumpy.filter((q) => q[1] <= 79).length,
    'clip spanning raw and final heights keeps the post-gravity blocks inside the final range');

  // single_pool_element: template air IS placed; jigsaw final_state placed; processor list runs.
  const tr = results.get('trial_chambers|62|0|0');
  const end2 = tr.pieces.find((p) => p.templateId === 'trial_chambers/corridor/end_2');
  const eRaw = T.getTemplate(end2.templateId).blocks;
  let eAir = 0, eSB = 0, eJig = 0;
  for (const b of eRaw) { if (isAir(b.name)) eAir++; if (b.name === 'structure_block') eSB++; if (b.name === 'jigsaw') eJig++; }
  const eOut = J.pieceWorldBlocks(end2, {});
  const eNames = namesOf(eOut);
  ok(end2.elementType === 'single_pool_element' && eRaw.length === 7220 && eAir === 3168 && eJig === 4 && eSB === 0,
    'trial corridor end_2 template: 7,220 blocks (3,168 air, 4 jigsaw)');
  ok(eOut.length === 7220 - eSB, 'single_pool_element places template air (7,220 blocks emitted)');
  ok((eNames.air || 0) + (eNames.cave_air || 0) + (eNames.void_air || 0) === 3171,
    'single pool element output includes the 3,168 template air blocks (plus 3 air final_state replacements)');
  ok((eNames.jigsaw || 0) === 0 && (eNames.structure_block || 0) === 0,
    'single pool element replaces all jigsaw blocks and skips structure blocks');
  ok(eOut.every((q) => inBox(q, end2.boundingBox)), 'all 7,220 rotated end_2 blocks lie inside its bounding box');
  ok(end2.keepJigsawBlocks === false, 'keepJigsawBlocks defaults to false on pieces');
  // copper bulb degradation processor changes block states deterministically
  const end2Plain = { ...end2, components: [{ ...end2.components[0], processors: null }] };
  const ePlain = J.pieceWorldBlocks(end2Plain, {});
  let procDiff = 0;
  for (let i = 0; i < eOut.length; i++) if (eOut[i][3] !== ePlain[i][3]) procDiff++;
  ok(JSON.stringify(end2.processors).includes('trial_chambers_copper_bulb_degradation'),
    'end_2 piece carries the real copper bulb degradation processor list');
  ok(procDiff === 12 && ePlain.length === eOut.length, 'copper bulb degradation changes 12 block states vs the unprocessed template');
  ok(deepEq(J.pieceWorldBlocks(end2, {}), eOut), 'processed painting is deterministic across calls');

  // list piece painting = both component templates painted at the same origin
  const po = results.get('pillager_outpost|62|0|0');
  const lp = po.pieces.find((p) => p.components.length > 1);
  const lb = J.pieceWorldBlocks(lp, {});
  let lbSum = 0;
  for (const c of lp.components) {
    const fp = {
      templateId: c.templateId, position: { x: lp.position.x + c.offset[0], y: lp.position.y + c.offset[1], z: lp.position.z + c.offset[2] },
      rotation: lp.rotation, projection: c.projection, elementType: c.elementType, components: [c],
    };
    lbSum += J.pieceWorldBlocks(fp, {}).length;
  }
  ok(lb.length === 1219 && lb.length === lbSum, 'list piece paints all blocks of both components (1,219 blocks)');
  ok(lb.every((q) => inBox(q, lp.boundingBox)), 'list piece blocks lie inside its union bounding box');

  // block entities, loot seeds, entities: abandoned camp template via a hand-built piece
  const campTpl = 'abandoned_camp/camp/bamboo_jungle/campsite_bamboo_jungle_1';
  const campPiece = (seed) => ({
    templateId: campTpl, position: { x: 10, y: 64, z: 20 }, rotation: 0, projection: 'rigid',
    elementType: 'single_pool_element', seed,
    components: [{ templateId: campTpl, processors: null, projection: 'rigid', elementType: 'single_pool_element', offset: [0, 0, 0] }],
  });
  const paintCamp = (rng, seed) => {
    const bes = [], ents = [];
    const blocks = J.pieceWorldBlocks(campPiece(seed), {
      rng, seed,
      onBlockEntity: (x, y, z, nbt, info) => bes.push({ x, y, z, block: info.name, lt: nbt.LootTable, seed: nbt.LootTableSeed }),
      onEntity: (x, y, z, nbt) => ents.push({ x, y, z, id: nbt.id, pos: nbt.Pos, rot: nbt.Rotation, hasUuid: nbt.UUID !== undefined }),
    });
    return { blocks, bes, ents };
  };
  const cA = paintCamp(new JavaRandom(7));
  const cB = paintCamp(new JavaRandom(7));
  const cC = paintCamp(new JavaRandom(8));
  const chestBE = cA.bes.find((b) => b.block === 'chest');
  const fireBE = cA.bes.find((b) => b.block === 'campfire');
  ok(cA.blocks.length === 123, 'abandoned camp template places 123 blocks');
  ok(cA.bes.length === 2 && !!chestBE && !!fireBE, 'camp template emits 2 block entities (chest + campfire)');
  ok(chestBE.lt === 'minecraft:chests/abandoned_camp_common_chest' && typeof chestBE.seed === 'bigint',
    'chest block entity keeps its real LootTable and gets a 64-bit LootTableSeed');
  ok(chestBE.x === 13 && chestBE.y === 65 && chestBE.z === 23, 'chest block entity coordinates are transform(origin + local) (13,65,23)');
  ok(fireBE.lt === undefined && fireBE.seed === undefined, 'non-container block entity (campfire) gets no loot table or seed');
  ok(chestBE.seed === cB.bes.find((b) => b.block === 'chest').seed, 'the same rng seed produces the same LootTableSeed');
  ok(chestBE.seed !== cC.bes.find((b) => b.block === 'chest').seed, 'a different rng seed produces a different LootTableSeed');
  const cD = paintCamp(null);
  const cE = paintCamp(null);
  const cF = paintCamp(null, 99);
  ok(cD.bes.find((b) => b.block === 'chest').seed === cE.bes.find((b) => b.block === 'chest').seed,
    'painting without rng still gives a deterministic LootTableSeed');
  ok(cD.bes.find((b) => b.block === 'chest').seed !== cF.bes.find((b) => b.block === 'chest').seed,
    'piece seed changes the default LootTableSeed');
  ok(cA.ents.length === 2 && cA.ents.every((e) => e.id === 'minecraft:cushion' && e.hasUuid === false),
    'camp template emits its 2 entity records (cushions) with UUID removed');
  ok(deepEq(cA.ents[0].pos, [14.5, 64.9375, 26.5]) && cA.ents[0].x === 14.5 && cA.ents[0].z === 26.5,
    'entity Pos is transformed to world coordinates (14.5, 64.9375, 26.5)');
  ok(cA.ents[1].x === 13.5 && cA.ents[1].y === 65 && cA.ents[1].z === 24.5 && deepEq(cA.ents[1].rot, [90, 0]),
    'second entity keeps its rotated coordinates (13.5, 65, 24.5) and yaw 90');
  // processTemplate equivalence: block entities collected by template263 match callbacks
  const pT = T.processTemplate(campTpl, { origin: { x: 10, y: 64, z: 20 }, rng: new JavaRandom(7) });
  ok(pT.blockEntities.length === 2 && pT.entities.length === 2 && pT.blocks.length === 123,
    'processTemplate returns the same 123 blocks, 2 block entities and 2 entities');
  ok(deepEq(pT.blocks.map((b) => [b.x, b.y, b.z, b.state]), cA.blocks),
    'pieceWorldBlocks and processTemplate emit identical block lists for the camp template');
}

ok(fails === 0, 'all jigsaw263 checks passed');
console.log('\njigsaw engine 263: ' + checks + ' checks, ' + (fails === 0 ? 'all passed' : fails + ' failed') + ' in ' + ((Date.now() - t0) / 1000).toFixed(1) + 's');
process.exit(fails === 0 ? 0 : 1);
