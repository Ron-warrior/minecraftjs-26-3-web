// templates-pass263.js — paints real 26.3 NBT structure templates into a
// decorated chunk, for both the structures26 sets (JS/Rust placement) and the
// structures2 overworld sets (ancient city, trail ruins, woodland mansion).
//
// The procedural start/placement data stays the source of truth for which
// chunks hold a structure and where its start record lives. This pass replaces
// the painted geometry with real jigsaw/template pieces and exposes the real
// template piece list as the start's Children. It keeps a small LRU of
// assembled starts so a multi-chunk structure is assembled once per start and
// painted per chunk with a clip rectangle.

import {
  SETS, StructureRandom,
} from './structures263.js';
import {
  hasTemplatePack, tryLoadDefaultPackNode, getTemplate, getStructureDef,
  transformedSize, resolveId, placeTemplate,
} from './template263.js';
import {
  assembleJigsaw, pickStartTemplate, findJigsawOffset, paintPiece, startRecordFromPieces,
} from './jigsaw263.js';
import {
  TEMPLATE_PIECE_TYPES, isTemplatePieceType, assembleTemplateStructure,
} from './template-structures263.js';
import {
  JavaRandom, blockForState, defaultState263, isAir263,
} from '../../modules/shared.js';

const NS = 'minecraft:';
const MAX_CACHE = 48;
const S26_RADIUS = 9;

const bare = (id) => resolveId(String(id ?? ''));

export function isTemplateHandledId(id) {
  const s = bare(id);
  if (isTemplatePieceType(s)) return true;
  if (s === 'trial_chambers' || s === 'pillager_outpost') return true;
  if (s.startsWith('village_') || s.startsWith('abandoned_camp_')) return true;
  return s === 'ancient_city' || s === 'trail_ruins' || s === 'bastion_remnant';
}

// Every structures26 id whose geometry is template-backed.
export const TEMPLATE_S26_IDS = new Set();
for (const set of SETS) {
  for (const entry of set.entries) {
    if (isTemplateHandledId(entry.structure)) TEMPLATE_S26_IDS.add(entry.structure);
  }
}
for (const extra of TEMPLATE_PIECE_TYPES) {
  if (!TEMPLATE_S26_IDS.has(extra)) TEMPLATE_S26_IDS.add(extra);
}

// structures2 overworld sets (fixture placement constants).
const S2_SETS = [
  { name: 'ancient_cities', spacing: 24, separation: 8, salt: 20083232, triangular: false, radius: 9, ids: ['minecraft:ancient_city'] },
  { name: 'trail_ruins', spacing: 34, separation: 8, salt: 83469867, triangular: false, radius: 7, ids: ['minecraft:trail_ruins'] },
  { name: 'woodland_mansions', spacing: 80, separation: 20, salt: 10387319, triangular: true, radius: 8, ids: ['minecraft:mansion'] },
];

// Nether / End structures2 sets (used by the nether/end integration).
export const S2_DIM_SETS = {
  1: [
    { name: 'nether_complexes', spacing: 27, separation: 4, salt: 30084232, triangular: false, radius: 6, ids: ['minecraft:bastion_remnant'] },
    { name: 'nether_fossils', spacing: 2, separation: 1, salt: 14357921, triangular: false, radius: 2, ids: ['minecraft:nether_fossil'] },
  ],
  2: [
    { name: 'end_cities', spacing: 20, separation: 11, salt: 10387313, triangular: true, radius: 8, ids: ['minecraft:end_city'] },
  ],
};

function floorDiv(a, b) { return Math.floor(a / b); }

// Chunk radius a start can paint into around its start chunk.
function radiusForSid(id) {
  const s = bare(id);
  if (s === 'trial_chambers' || s === 'ancient_city') return 9;
  if (s === 'bastion_remnant') return 6;
  if (s === 'trail_ruins' || s === 'pillager_outpost' || s.startsWith('village_') || s.startsWith('abandoned_camp_')) return 6;
  if (s === 'end_city' || s === 'mansion') return 8;
  if (s === 'nether_fossil') return 2;
  return 4;
}

function potentialChunk(set, seedBig, cx, cz) {
  const rx = floorDiv(cx, set.spacing);
  const rz = floorDiv(cz, set.spacing);
  const r = new JavaRandom(0);
  r.setSeed(BigInt(rx) * 341873128712n + BigInt(rz) * 132897987541n + seedBig + BigInt(set.salt));
  const range = set.spacing - set.separation;
  const ox = set.triangular ? (r.nextInt(range) + r.nextInt(range)) >> 1 : r.nextInt(range);
  const oz = set.triangular ? (r.nextInt(range) + r.nextInt(range)) >> 1 : r.nextInt(range);
  return [rx * set.spacing + ox, rz * set.spacing + oz];
}

/** Potential chunks of `set` inside cx±R, cz±R. */
export function potentialChunksNear(set, seedBig, cx, cz, R) {
  const out = [];
  const rx0 = floorDiv(cx - R, set.spacing), rx1 = floorDiv(cx + R, set.spacing);
  const rz0 = floorDiv(cz - R, set.spacing), rz1 = floorDiv(cz + R, set.spacing);
  for (let rz = rz0; rz <= rz1; rz++) {
    for (let rx = rx0; rx <= rx1; rx++) {
      const s = { spacing: set.spacing, separation: set.separation, salt: set.salt, triangular: !!set.triangular };
      const rxS = rx * set.spacing, rzS = rz * set.spacing;
      // Compute the region start directly (potentialChunk derives rx from cx).
      const r = new JavaRandom(0);
      r.setSeed(BigInt(rx) * 341873128712n + BigInt(rz) * 132897987541n + seedBig + BigInt(set.salt));
      const range = set.spacing - set.separation;
      const ox = s.triangular ? (r.nextInt(range) + r.nextInt(range)) >> 1 : r.nextInt(range);
      const oz = s.triangular ? (r.nextInt(range) + r.nextInt(range)) >> 1 : r.nextInt(range);
      const px = rxS + ox, pz = rzS + oz;
      if (px >= cx - R && px <= cx + R && pz >= cz - R && pz <= cz + R) out.push([px, pz]);
    }
  }
  return out;
}

function makeRng(cx, cz, seedBig, salt = 0) {
  const r = new StructureRandom(0);
  const s = BigInt.asIntN(64, seedBig + BigInt(salt | 0));
  r.setLargeFeatureSeed(BigInt.asIntN(64, seedBig + BigInt(salt | 0)), cx, cz);
  return {
    nextInt(n) { return r.nextInt(n); },
    nextFloat() { return r.nextFloat(); },
    nextDouble() { return r.nextDouble(); },
    nextBoolean() { return r.nextBoolean(); },
  };
}

function bbIntersectsClip(bb, clip, margin = 0) {
  return bb[0] - margin <= clip[3] && bb[3] + margin >= clip[0]
    && bb[1] - margin <= clip[4] && bb[4] + margin >= clip[1]
    && bb[2] - margin <= clip[5] && bb[5] + margin >= clip[2];
}

function insideAnyPiece(px, py, pz, pieces, skip) {
  for (let i = 0; i < pieces.length; i++) {
    const p = pieces[i];
    if (p === skip) continue;
    const b = p.boundingBox;
    if (!b) continue;
    if (px >= b[0] && px <= b[3] && py >= b[1] && py <= b[4] && pz >= b[2] && pz <= b[5]) return true;
  }
  return false;
}

function isAirWaterLava(state) {
  if (!state || isAir263(state)) return true;
  const b = blockForState(state);
  if (!b) return true;
  return b.name === 'water' || b.name === 'lava' || b.name === 'cave_air' || b.name === 'void_air';
}

// ---- terrain adaptation ---------------------------------------------------

function paintBeard(world, pieces, clip, material, layers = 2) {
  const mat = defaultState263(material);
  for (const piece of pieces) {
    const b = piece.boundingBox;
    if (!b || !bbIntersectsClip(b, clip, 0)) continue;
    const x0 = Math.max(b[0], clip[0]), x1 = Math.min(b[3], clip[3]);
    const z0 = Math.max(b[2], clip[2]), z1 = Math.min(b[5], clip[5]);
    if (x0 > x1 || z0 > z1) continue;
    for (let k = 1; k <= layers; k++) {
      const y = b[1] - k;
      if (y < clip[1] || y > clip[4]) continue;
      for (let z = z0; z <= z1; z++) {
        for (let x = x0; x <= x1; x++) {
          if (isAirWaterLava(world.stateAt(x, y, z))) world.setState(x, y, z, mat);
        }
      }
    }
  }
}

// Trial chambers' "encapsulate" terrain adaptation: a solid 1-block shell
// around every piece bounding box, excluding cells inside any piece.
function paintEncapsulateShell(world, pieces, clip) {
  const mat = defaultState263('tuff');
  const near = [];
  const exp = [];
  for (const p of pieces) {
    const b = p.boundingBox;
    if (!b || !bbIntersectsClip(b, clip, 1)) continue;
    near.push(p);
    exp.push([b[0] - 1, b[1] - 1, b[2] - 1, b[3] + 1, b[4] + 1, b[5] + 1]);
  }
  // Shell cells can lie outside the expanded boxes of `near` pieces but inside
  // a piece whose original box touches that cell; check against near + pieces
  // whose box intersects the current chunk expanded by 2.
  const guards = [];
  for (const p of pieces) {
    const b = p.boundingBox;
    if (b && bbIntersectsClip(b, clip, 2)) guards.push(p);
  }
  const used = new Uint8Array(1);
  const visit = (x, y, z, own) => {
    if (x < clip[0] || x > clip[3] || y < clip[1] || y > clip[4] || z < clip[2] || z > clip[5]) return;
    const ob = own.boundingBox;
    if (x >= ob[0] && x <= ob[3] && y >= ob[1] && y <= ob[4] && z >= ob[2] && z <= ob[5]) return;
    // Skip if the cell is inside any piece's real box (any piece near here).
    if (insideAnyPiece(x, y, z, guards, null)) return;
    if (isAirWaterLava(world.stateAt(x, y, z))) world.setState(x, y, z, mat);
  };
  for (let i = 0; i < near.length; i++) {
    const own = near[i];
    const e = exp[i];
    const x0 = e[0], y0 = e[1], z0 = e[2], x1 = e[3], y1 = e[4], z1 = e[5];
    // bottom / top faces
    for (let x = x0; x <= x1; x++) {
      for (let z = z0; z <= z1; z++) {
        visit(x, y0, z, own);
        visit(x, y1, z, own);
      }
    }
    // north / south faces
    for (let x = x0; x <= x1; x++) {
      for (let y = y0; y <= y1; y++) {
        visit(x, y, z0, own);
        visit(x, y, z1, own);
      }
    }
    // west / east faces
    for (let y = y0; y <= y1; y++) {
      for (let z = z0; z <= z1; z++) {
        visit(x0, y, z, own);
        visit(x1, y, z, own);
      }
    }
  }
}

function paintPieceInto(piece, world, clip, rngSeed) {
  if (!piece || !piece.templateId) return 0;
  if (Array.isArray(piece.blocks) && piece.blocks.length) {
    return paintPiece(piece, { world, clip });
  }
  const r = new JavaRandom(rngSeed);
  const rng = {
    nextInt(n) { return r.nextInt(n); },
    nextFloat() { return r.nextFloat(); },
    nextBoolean() { return r.nextBoolean(); },
  };
  return placeTemplate(piece.templateId, {
    origin: piece.position,
    rotation: piece.rotation | 0,
    mirror: !!piece.mirror,
    processors: piece.processors ?? null,
    rng,
    world,
    clip,
  });
}

// ---- pass -----------------------------------------------------------------

/**
 * @param {object} opts
 * @param {number|string|bigint} opts.seed
 * @param {object} opts.primaryCtx   decorated-path structure context/facade
 * @param {object} [opts.primaryFastCtx] fast-path structure context/facade
 * @param {object} [opts.s2Bridge]   structures2 bridge (dim 0)
 * @param {(x:number,z:number)=>number} opts.surfaceHeightAt first free surface Y
 * @param {number} [opts.minY]
 * @param {number} [opts.height]
 * @param {(sid:string,cx:number,cz:number,rec:object,env:object)=>number} [opts.startYForS2]
 */
export function createTemplatePass263(opts) {
  const {
    seed, primaryCtx, primaryFastCtx, s2Bridge, surfaceHeightAt,
    minY = -64, height = 384, startYForS2, dim = 0, sets,
  } = opts || {};
  let active = hasTemplatePack();
  if (!active) {
    try { active = tryLoadDefaultPackNode(); } catch { active = false; }
  }
  const seedBig = BigInt.asIntN(64, BigInt(seed ?? 0));
  const cache = new Map();
  let paintedBlocks = 0;
  let assembledStarts = 0;

  function cacheGet(key) {
    const v = cache.get(key);
    if (!v) return null;
    cache.delete(key);
    cache.set(key, v);
    return v;
  }
  function cacheSet(key, v) {
    if (cache.has(key)) cache.delete(key);
    cache.set(key, v);
    while (cache.size > MAX_CACHE) cache.delete(cache.keys().next().value);
    return v;
  }

  const seedFor = (cx, cz) => BigInt.asIntN(64, seedBig + BigInt(cx | 0) * 341873128712n + BigInt(cz | 0) * 132897987541n);

  // ---- assembly: structures26 ------------------------------------------
  function assembleS26(sid, cx, cz, baseRecord, ctx) {
    const key = `s26|${sid}|${cx}|${cz}`;
    const hit = cacheGet(key);
    if (hit) return hit;
    let pieces = null;
    try {
      if (isTemplatePieceType(sid)) {
        const rng = makeRng(cx, cz, seedFor(cx, cz), 11);
        pieces = assembleTemplateStructure({
          structure: sid, chunkX: cx, chunkZ: cz,
          boundingBox: baseRecord && baseRecord.BB ? baseRecord.BB : null,
        }, { rng, terrainHeightAt: surfaceHeightAt });
      } else {
        const bareId = bare(sid);
        const def = getStructureDef(bareId);
        if (def && bare(def.type) === 'jigsaw') {
          const rng = makeRng(cx, cz, seedBig, bareId === 'trial_chambers' ? 0 : 11);
          let startY;
          if (bareId === 'trial_chambers') {
            startY = -40 + rng.nextInt(21);
          } else if (bareId === 'trail_ruins') {
            startY = surfaceHeightAt(cx * 16 + 8, cz * 16 + 8) - 15;
          } else if (bareId === 'ancient_city') {
            startY = -27;
          } else if (bareId === 'bastion_remnant') {
            startY = startYForS2 ? startYForS2(sid, cx, cz, baseRecord, { def, surfaceHeightAt }) : 33;
          } else {
            startY = surfaceHeightAt(cx * 16 + 8, cz * 16 + 8);
          }
          const pick = pickStartTemplate(def.start_pool, rng);
          if (pick) {
            const rot = rng.nextInt(4);
            const tmpl = getTemplate(pick.templateId);
            const rotSize = transformedSize(tmpl.size, rot);
            const centerX = cx * 16 + 8, centerZ = cz * 16 + 8;
            let ox = centerX - Math.floor(rotSize[0] / 2);
            let oz = centerZ - Math.floor(rotSize[2] / 2);
            let oy = startY;
            if (def.start_jigsaw_name) {
              const off = findJigsawOffset(tmpl, def.start_jigsaw_name, rot, false);
              ox = centerX - off[0];
              oz = centerZ - off[2];
              oy = startY - off[1];
            }
            const res = assembleJigsaw({
              structureId: sid,
              templateId: pick.templateId,
              position: { x: ox, y: oy, z: oz },
              rotation: rot,
              mirror: false,
              processors: pick.processors ?? null,
              startProjection: def.project_start_to_heightmap ? 'terrain_matching' : (pick.projection || 'rigid'),
              poolAliases: def.pool_aliases ?? null,
            }, {
              rng,
              terrainHeightAt: (x, z) => surfaceHeightAt(x, z),
              minY,
              maxY: minY + height - 1,
              maxPieces: bareId === 'trial_chambers' ? 512 : 384,
            });
            pieces = res.pieces;
          }
        }
      }
    } catch (e) {
      pieces = null;
    }
    if (!pieces || !pieces.length) {
      cacheSet(key, { empty: true });
      return null;
    }
    const record = startRecordFromPieces(sid, cx, cz, pieces);
    const entry = {
      key, kind: 's26', sid, cx, cz, pieces, record,
      adaptation: (() => {
        try {
          const def = getStructureDef(bare(sid));
          return def && def.terrain_adaptation ? bare(def.terrain_adaptation) : null;
        } catch { return null; }
      })(),
    };
    assembledStarts++;
    return cacheSet(key, entry);
  }

  // ---- assembly: structures2 -------------------------------------------
  function assembleS2(rec, ctx) {
    const sid = rec.id;
    const cx = rec.ChunkX | 0, cz = rec.ChunkZ | 0;
    const key = `s2|${sid}|${cx}|${cz}`;
    const hit = cacheGet(key);
    if (hit) return hit;
    let pieces = null;
    try {
      if (isTemplatePieceType(sid)) {
        const rng = makeRng(cx, cz, seedBig, 23);
        pieces = assembleTemplateStructure({
          structure: sid, chunkX: cx, chunkZ: cz, boundingBox: rec.BB,
        }, { rng, terrainHeightAt: surfaceHeightAt });
      } else {
        const bareId = bare(sid);
        const def = getStructureDef(bareId);
        if (def && bare(def.type) === 'jigsaw') {
          const rng = makeRng(cx, cz, seedBig, 23);
          let startY;
          if (startYForS2) startY = startYForS2(sid, cx, cz, rec, { def, surfaceHeightAt });
          else if (bareId === 'trail_ruins') startY = surfaceHeightAt(cx * 16 + 8, cz * 16 + 8) - 15;
          else if (bareId === 'ancient_city') startY = -27;
          else if (bareId === 'bastion_remnant') startY = def?.start_height?.absolute ?? 33;
          else if (bareId === 'nether_fossil' || bareId === 'end_city') startY = rec.BB ? rec.BB[1] : 0;
          else startY = surfaceHeightAt(cx * 16 + 8, cz * 16 + 8);
          const pick = pickStartTemplate(def.start_pool, rng);
          if (pick) {
            const rot = rng.nextInt(4);
            const tmpl = getTemplate(pick.templateId);
            const rotSize = transformedSize(tmpl.size, rot);
            const centerX = cx * 16 + 8, centerZ = cz * 16 + 8;
            let ox = centerX - Math.floor(rotSize[0] / 2);
            let oz = centerZ - Math.floor(rotSize[2] / 2);
            let oy = startY;
            if (def.start_jigsaw_name) {
              const off = findJigsawOffset(tmpl, def.start_jigsaw_name, rot, false);
              ox = centerX - off[0];
              oz = centerZ - off[2];
              oy = startY - off[1];
            }
            const res = assembleJigsaw({
              structureId: sid,
              templateId: pick.templateId,
              position: { x: ox, y: oy, z: oz },
              rotation: rot,
              mirror: false,
              processors: pick.processors ?? null,
              startProjection: def.project_start_to_heightmap ? 'terrain_matching' : (pick.projection || 'rigid'),
              poolAliases: def.pool_aliases ?? null,
            }, {
              rng,
              terrainHeightAt: (x, z) => surfaceHeightAt(x, z),
              minY,
              maxY: minY + height - 1,
              maxPieces: 512,
            });
            pieces = res.pieces;
          }
        }
      }
    } catch (e) {
      pieces = null;
    }
    if (!pieces || !pieces.length) {
      cacheSet(key, { empty: true });
      return null;
    }
    const record = startRecordFromPieces(sid, cx, cz, pieces);
    const entry = {
      key, kind: 's2', sid, cx, cz, pieces, record,
      adaptation: (() => {
        try {
          const def = getStructureDef(bare(sid));
          return def && def.terrain_adaptation ? bare(def.terrain_adaptation) : null;
        } catch { return null; }
      })(),
    };
    assembledStarts++;
    return cacheSet(key, entry);
  }

  // ---- gather real starts near one chunk --------------------------------
  const s2SetDefs = sets || (dim === 0 ? S2_SETS : (S2_DIM_SETS[dim] || []));

  function gatherS26(cx, cz, ctx) {
    const out = [];
    if (!ctx || typeof ctx.startForChunk !== 'function') return out;
    for (const set of SETS) {
      const entries = set.entries.filter((e) => isTemplateHandledId(e.structure));
      if (!entries.length) continue;
      const setDef = {
        spacing: set.spacing, separation: set.separation, salt: set.salt,
        triangular: set.spread === 'triangular',
      };
      for (const e of entries) {
        const R = radiusForSid(e.structure);
        const cand = potentialChunksNear(setDef, seedBig, cx, cz, R);
        for (const [px, pz] of cand) {
          let st = null;
          try { st = ctx.startForChunk(e.structure, px, pz); } catch { st = null; }
          if (!st) continue;
          let rec = null;
          try { rec = ctx.serializeStart(st); } catch { rec = null; }
          if (!rec || rec.id !== e.structure) continue;
          out.push({ sid: e.structure, cx: px, cz: pz, rec });
        }
      }
    }
    return out;
  }

  function gatherS2(cx, cz, ctxIndex) {
    const out = [];
    if (!s2Bridge || !s2Bridge.ready) return out;
    for (const set of s2SetDefs) {
      const cand = potentialChunksNear(set, seedBig, cx, cz, set.radius || S26_RADIUS);
      for (const [px, pz] of cand) {
        let starts = [];
        try { starts = s2Bridge.startsForChunk(px, pz, ctxIndex | 0) || []; } catch { starts = []; }
        for (const st of starts) {
          if (!set.ids.includes(st.id)) continue;
          if ((st.ChunkX | 0) !== px || (st.ChunkZ | 0) !== pz) continue;
          out.push(st);
        }
      }
    }
    return out;
  }

  function paintEntry(entry, world, clip) {
    const pieces = entry.pieces;
    if (entry.adaptation === 'encapsulate') {
      paintEncapsulateShell(world, pieces, clip);
    } else if (entry.adaptation === 'beard_thin' || entry.adaptation === 'beard_box' || entry.adaptation === 'bury') {
      const mat = dim === 1 ? 'netherrack' : (entry.adaptation === 'beard_box' ? 'deepslate' : 'dirt');
      paintBeard(world, pieces, clip, mat, entry.adaptation === 'beard_box' ? 3 : 2);
    }
    for (let i = 0; i < pieces.length; i++) {
      const p = pieces[i];
      if (!p || !p.templateId) continue;
      const b = p.boundingBox;
      if (!b || !bbIntersectsClip(b, clip, 0)) continue;
      const seedPiece = seedBig ^ BigInt((p.position.x * 341873128712 + p.position.z * 132897987541 + i) | 0);
      const n = paintPieceInto(p, world, clip, Number(seedPiece & 0x7fffffffn) || 1);
      paintedBlocks += n;
    }
  }

  /**
   * Paint real templates for chunk (cx, cz). `ctxIndex` 0 = decorated path,
   * 1 = fast/provisional path.
   */
  function paintChunk(world, cx, cz, o = {}) {
    if (!active) return 0;
    const ctxIndex = o.ctxIndex | 0;
    const ctx = ctxIndex === 1 && primaryFastCtx ? primaryFastCtx : primaryCtx;
    const clip = [cx * 16, minY, cz * 16, cx * 16 + 15, minY + height - 1, cz * 16 + 15];
    const before = paintedBlocks;
    const seen = new Set();
    for (const g of gatherS26(cx, cz, ctx)) {
      const key = `s26|${g.sid}|${g.cx}|${g.cz}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const entry = assembleS26(g.sid, g.cx, g.cz, g.rec, ctx);
      if (entry) paintEntry(entry, world, clip);
    }
    for (const st of gatherS2(cx, cz, ctxIndex)) {
      const key = `s2|${st.id}|${st.ChunkX | 0}|${st.ChunkZ | 0}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const entry = assembleS2(st, ctx);
      if (entry) paintEntry(entry, world, clip);
    }
    return paintedBlocks - before;
  }

  /** Real Children/pieces for a structures26 start, or null. */
  function recordForS26(sid, cx, cz) {
    const hit = cacheGet(`s26|${sid}|${cx}|${cz}`);
    return hit && !hit.empty ? hit : null;
  }

  /** Assembled structures2 start records whose start chunk is (cx, cz). */
  function s2RecordsAtChunk(cx, cz) {
    const out = [];
    for (const v of cache.values()) {
      if (v && !v.empty && v.kind === 's2' && v.cx === cx && v.cz === cz) out.push(v.record);
    }
    return out;
  }

  /** Debug/test helper: assembled real pieces for a start key, if cached. */
  function debugEntry(kind, sid, cx, cz) {
    const v = cacheGet(`${kind}|${sid}|${cx}|${cz}`);
    return v && !v.empty ? v : null;
  }

  return {
    get active() { return active; },
    paintChunk,
    recordForS26,
    s2RecordsAtChunk,
    debugEntry,
    potentialChunksNear: (set, cx, cz, R) => potentialChunksNear(set, seedBig, cx, cz, R),
    get stats() { return { assembledStarts, paintedBlocks, cached: cache.size }; },
    _seedBig: seedBig,
  };
}
