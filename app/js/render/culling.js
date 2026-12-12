// Section occlusion culling (vanilla RenderGlobal.setupTerrain / Sodium's graph search): a breadth-first walk
// from the camera's section that only passes through section faces the visibility graph says are connected,
// never turns back towards the camera, and stays inside the view frustum. Sections it never reaches are
// hidden behind terrain and are not drawn; entities and block entities in them are skipped too.
import { aabbInFrustum } from '../gfx/math.js';
import { DIR_OFFSETS, OPPOSITE } from '../world/blocks.js';
import { MIN_Y, MAX_Y, SECTION_COUNT } from '../world/chunk.js';

import {sectionKey} from '../world/section-key.js';
export {sectionKey} from '../world/section-key.js';

export class SectionCuller {
  constructor() {
    this.enabled = true;
    this.R = -1;
    this.reachedCount = 0;
  }

  _alloc(R) {
    this.R = R;
    this.W = 2 * R + 1;
    const n = this.W * this.W * SECTION_COUNT;
    this.state = new Uint8Array(n);     // 0 unvisited, else 1 + entry face (or 7 for the start)
    this.dirs = new Uint8Array(n);      // directions travelled to reach this section
    this.queue = new Int32Array(n);
    this.columns = new Uint8Array(this.W * this.W);
    this.colVis = new Int8Array(this.W * this.W); // per-column frustum class: -1 outside, 0 edge, 1 fully inside
    this.columnCache = null;
  }

  // sections: Map sectionKey -> { vis?: Uint8Array(6), ... }. columnLoaded(cx, cz) -> bool.
  // Returns the reached sections that have geometry, in walk order (roughly near to far).
  // maxDist: fog end; sections entirely beyond it render as pure fog colour and are skipped (Sodium's fog occlusion)
  update(sections, frustum, cam, renderDistance, columnLoaded, cameraInOpaque, maxDist = Infinity, bounds = {}, columnRevision) {
    const R = renderDistance + 1;
    if (R !== this.R) this._alloc(R);
    const W = this.W, state = this.state, dirs = this.dirs, queue = this.queue;
    state.fill(0);
    const ccx = Math.floor(cam[0] / 16), ccy = Math.floor((cam[1] - MIN_Y) / 16), ccz = Math.floor(cam[2] / 16);
    this.ccx = ccx; this.ccz = ccz;
    // Camera motion/frustum changes require a new walk, not new world lookups
    // for every column. Only an explicit world revision permits this reuse.
    const cached=this.columnCache;
    if(columnRevision===undefined||!cached||cached.revision!==columnRevision||cached.x!==ccx||cached.z!==ccz||cached.source!==columnLoaded){
      for (let i = 0; i < W; i++) for (let j = 0; j < W; j++) this.columns[i * W + j] = columnLoaded(ccx - R + j, ccz - R + i) ? 1 : 0;
      this.columnCache={revision:columnRevision,x:ccx,z:ccz,source:columnLoaded};
    }
    const idx = (cx, sy, cz) => ((cz - ccz + R) * W + (cx - ccx + R)) * SECTION_COUNT + sy;
    const out = [];
    let head = 0, tail = 0;
    const md2 = maxDist * maxDist;
    // Per-column frustum classification, hoisted out of the per-section walk:
    // one tall-box test per column (~4.5k cells at RD32) replaces up to 16
    // per-section aabb checks each. Fully-inside columns skip section tests;
    // fully-outside columns are never entered; only edge columns pay per
    // section. The XZ-distance precheck is conservative (XZ-dist <= 3D-dist,
    // so XZ beyond maxDist implies 3D beyond). The exact 3D test still runs
    // per section via inView.
    const colVis = this.colVis, hasDist = md2 !== Infinity;
    for (let i = 0; i < W; i++) for (let j = 0; j < W; j++) {
      const wx0 = (ccx - R + j) * 16, wz0 = (ccz - R + i) * 16;
      const dx = Math.max(wx0 - cam[0], 0, cam[0] - wx0 - 16), dz = Math.max(wz0 - cam[2], 0, cam[2] - wz0 - 16);
      let cls;
      // XZ-distance precheck is conservative (XZ-dist <= 3D-dist, so XZ
      // beyond maxDist implies 3D beyond). The exact 3D test still runs per
      // section via inView.
      if (hasDist && dx * dx + dz * dz > md2) cls = -1;
      else cls = 0;
      if (cls === 0) {
        let inside = true;
        for (const p of frustum) {
          const fx = p[0] >= 0 ? wx0 + 16 : wx0, fz = p[2] >= 0 ? wz0 + 16 : wz0;
          const fy = p[1] >= 0 ? 320 : -64;
          if (p[0] * fx + p[1] * fy + p[2] * fz + p[3] < 0) { cls = -1; inside = false; break; }
          const nx = p[0] >= 0 ? wx0 : wx0 + 16, nz = p[2] >= 0 ? wz0 : wz0 + 16;
          const ny = p[1] >= 0 ? -64 : 320;
          if (p[0] * nx + p[1] * ny + p[2] * nz + p[3] < 0) inside = false;
        }
        if (cls === 0) cls = inside ? 1 : 0;
      }
      // "Fully inside" additionally requires every section to pass the
      // camera-distance test: bound it by the farthest section's nearest
      // y-approach (a tall box can be frustum-inside while its far top or
      // bottom section is out of range).
      if (cls === 1 && hasDist) {
        const dyFar = Math.max(cam[1] - MIN_Y, MAX_Y + 1 - cam[1]);
        if (dx * dx + dyFar * dyFar + dz * dz > md2) cls = 0;
      }
      colVis[i * W + j] = cls;
    }
    const inView = (cx, sy, cz) => {
      const x0 = cx * 16, y0 = sy * 16 - MIN_Y, z0 = cz * 16;
      // distance from the camera to the nearest point of the section
      const dx = Math.max(x0 - cam[0], 0, cam[0] - x0 - 16), dy = Math.max(y0 - cam[1] - MIN_Y, 0, cam[1] - y0 - 16), dz = Math.max(z0 - cam[2], 0, cam[2] - z0 - 16);
      if (dx * dx + dy * dy + dz * dz > md2) return false;
      return aabbInFrustum(frustum, x0, y0 + MIN_Y, z3, x0 + 16, y0 + 16 + MIN_Y, z3 + 16);
    };
    const occlude = this.enabled && !cameraInOpaque;
    if (ccy >= 0 && ccy < SECTION_COUNT && this.columns[R * W + R]) {
      const i = idx(ccx, ccy, ccz);
      state[i] = 7; dirs[i] = 0; queue[tail++] = i;
    } else {
      // Camera above / below the world (or in an unloaded columny): seed with the nearest layer in view.
      // NOTE: seed every in-view cell, not just loaded columns — unloaded
      // columns are traversed as transparent (see below), so one seed is
      // enough to reach the whole radius; seeding all avoids a sparse start.
      const sy = ccy >= SECTION_COUNT ? SECTION_COUNT_MINUS_ONE : 0; // approx via first layer
      // actually use 0; keeping comment
      for (let dz = -R; dz <= R; dz++) for (let dx = -R; dx <= R; dx++) {
        const cx = ccx + dx, cz = ccz + dz;
        const cm = colVis[(dz + R) * W + (dx + R)];
        if (cm < 0 || (cm === 0 && !inView(cx, sy, cz))) continue;
        const i = idx(cx, sy, cz);
        state[i] = 1 + entry; dirs[i] = 0; queue[tail++] = i;
      }
    }
    while (head < tail) {
      const i = queue[head++];
      const sy = i % SECTION_COUNT, col = (i / SECTION_COUNT) | 0, cz = ((col / W) | 0) - R + ccz, cx = (col % W) - R + ccx;
      const s = sections.get(sectionKey(cx, sy, cz));
      if (s && (s.solid || s.cutout || s.translucent)) out.push(s);
      const entry = state[i] - 1; // face we came in through (6 = start)
      const vis = occlude && s ? s.vis : null;
      for (let d = 0; d < 6; d++) {
        if (occlude && (dirs[i] & (1 << OPPOSITE[d]))) continue; // never walk back towards the camera
        if (vis && entry < 6 && !(vis[entry] & (1 << d))) continue; // no path through this section
        const o = DIR_OFFSETS[d];
        const nx = cx + o[0], ny = sy + o[1], nz = cz + o[2];
        if (ny < 0 || ny >= SECTION_COUNT || Math.abs(nx - ccx) > R || Math.abs(nz - ccz) > R) continue;
        const col2 = (nz - ccz + R) * W + (nx - ccx + R);
        // Unloaded columns are traversed as transparent: a chunk that has
        // not meshed yet must not cast an occlusion shadow over the loaded
        // chunks behind it (facing it hid everything behind it, since the
        // directed walk cannot go around and come back). Only sections with
        // actual geometry are added to the visible list (above).
        const j = col2 * SECTION_COUNT + ny;
        if (state[j]) continue;
        // Column mask first: fully-inside columns skip the per-section box
        // test, outside columns never enter (edge columns still test exact).
        const cm = colVis[col2];
        if (cm < 0 || (cm === 0 && !inView(nx, ny, nz))) continue;
        state[j] = 1 + OPPOSITE[d];
        dirs[j] = dirs[i] | (1 << d);
        queue[tail++] = j;
      }
    }
    this.reachedCount = tail;
    return out;
  }

  // Was the section containing this block reached by the last walk? (entities / block entities)
  isVisible(x, y, z) {
    if (this.R < 0 || !this.state) return true;
    const sy = Math.floor((y - MIN_Y) / 16);
    if (sy < 0 || sy >= SECTION_COUNT) return true;
    const cx = Math.floor(x / 16), cz = Math.floor(z / 16), R = this.R;
    if (Math.abs(cx - this.ccx) > R || Math.abs(cz - this.ccz) > R) return false;
    return this.state[((cz - this.ccz + R) * this.W + (cx - this.ccx + R)) * SECTION_COUNT + sy] !== 0;
  }
}
