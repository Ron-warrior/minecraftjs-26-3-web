// structures-wasm263.js — bridge from the 26.3 structure stage to the Rust
// core (rustcore/src/structures.rs).
//
// The Rust side runs potential chunks, frequency reduction, outpost exclusion,
// biome tag selection, mineshaft piece trees, simple structure boxes, fence
// shape notes and structure starts. The 5x5 world volume is shared with the
// feature bridge (features-wasm263.js); the raw terrain chunks needed by the
// structure terrain fit check are supplied by the caller's heightChunk()
// on demand and scanned by the core.
//
// When the core has no structures26_* exports, the tables are missing, or the
// terrain/feature cores are not ready, `ready` stays false and the generator
// keeps the JS structure pass (also selected by ?structures=js).
import { mcrsSync } from '../../../mcrs/loader.js';

const STRUCTURES_BASE = 24 * 1024 * 1024;
const align16 = (n) => (n + 15) & ~15;
const ORIENT_NAMES = ['NONE', 'NORTH', 'SOUTH', 'WEST', 'EAST'];

function bigWords(v) {
  const u = BigInt.asUintN(64, BigInt(v));
  return [Number(u & 0xffffffffn) | 0, Number((u >> 32n) & 0xffffffffn) | 0];
}

/** Read the sections the bridge needs out of app/data/mc263-structures.bin. */
export function parseStructureTables(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const dec = new TextDecoder();
  const magic = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
  let p = 4;
  const version = dv.getUint32(p, true); p += 4;
  if (magic !== 'S263' || version !== 1) throw new Error('structure tables: bad header');
  const nScalars = dv.getUint32(p, true); p += 4 + nScalars * 4;
  const nTypes = dv.getUint32(p, true); p += 4 + nTypes * 16;
  const nStrings = dv.getUint32(p, true); p += 4;
  const strings = [];
  for (let i = 0; i < nStrings; i++) {
    const len = dv.getUint32(p, true); p += 4;
    strings.push(dec.decode(bytes.subarray(p, p + len)));
    p += len;
  }
  const nOrient = dv.getUint32(p, true); p += 4 + nOrient * 14;
  const nTags = dv.getUint32(p, true); p += 4;
  for (let i = 0; i < nTags; i++) {
    p += 8;
    const cnt = dv.getUint32(p - 4, true);
    p += cnt * 4;
  }
  const nStructures = dv.getUint32(p, true); p += 4;
  const structures = [];
  for (let i = 0; i < nStructures; i++) {
    const idStr = dv.getInt32(p, true);
    const bareStr = dv.getInt32(p + 4, true);
    const tag = dv.getInt32(p + 8, true);
    const type = dv.getInt32(p + 12, true);
    const kind = dv.getInt32(p + 16, true);
    structures.push({ id: strings[idStr], bare: strings[bareStr], tag, type, kind });
    p += 20;
  }
  const allIds = structures.map((s) => s.id);
  const allIndex = new Map(allIds.map((id, i) => [id, i]));
  return { strings, structures, allIds, allIndex, nScalars, nTypes, nTags };
}

/**
 * @param {object} opts
 * @param {number|bigint} opts.seed
 * @param {Uint8Array} opts.tables app/data/mc263-structures.bin bytes
 * @param {number} opts.minY
 * @param {number} opts.height
 * @param {number} opts.seaLevel
 * @param {(cx:number, cz:number)=>{blocks:Uint16Array,minY:number,height:number,biomes:Uint8Array}} opts.heightChunk
 * @param {object} opts.features features bridge (createWasmFeatures263)
 */
export function createWasmStructures263(opts) {
  const { seed, tables, minY, height, seaLevel, heightChunk, features } = opts;
  const info = { used: false, error: null };
  let ready = false;
  let parsed = null;
  let scratchView = null;
  let serView = null;
  let D = null;
  let api = null;
  let lastWrites = 0;
  // Template mode: keep starts and placement in Rust, skip its procedural
  // block painting for template-backed kinds. Off by default.
  let templateMode = false;

  function applyTemplateMode() {
    if (!ready || !api) return;
    // `api.raw` is the wasm exports object (see app/mcrs/loader.js); call the
    // setter directly so loader.js needs no extra binding.
    if (api.raw && typeof api.raw.structures26_set_template_mode === 'function') {
      api.raw.structures26_set_template_mode(templateMode ? 1 : 0);
    } else if (api.structures26 && typeof api.structures26.setTemplateMode === 'function') {
      api.structures26.setTemplateMode(templateMode ? 1 : 0);
    }
  }

  function setTemplateMode(on) {
    templateMode = !!on;
    applyTemplateMode();
  }

  function fail(e) {
    info.error = String((e && e.message) || e);
    ready = false;
  }

  try {
    api = mcrsSync();
    if (!api || api.impl !== 'wasm' || !api.structures26 || typeof api.structures26.chunk !== 'function') {
      throw new Error('core has no structures26 exports');
    }
    if (!tables || !tables.length) throw new Error('structure tables missing');
    if (!heightChunk) throw new Error('structure height source missing');
    if (!features || !features.ready) throw new Error('feature core not ready for structures');
    parsed = parseStructureTables(tables);
    D = api.mcrsMemory().buffer;
    const need = align16(tables.length);
    if (STRUCTURES_BASE + need > D.byteLength) {
      throw new Error('structures26: tables do not fit in core memory (' + tables.length + ')');
    }
    new Uint8Array(D, STRUCTURES_BASE, tables.length).set(tables);
    const ws = bigWords(BigInt(seed));
    const rc = api.structures26.setup(STRUCTURES_BASE, tables.length, ws[0], ws[1], minY, height, seaLevel);
    if (rc !== 0) throw new Error('structures26_setup rc ' + rc);
    api.structures26.reset(0);
    api.structures26.reset(1);
    scratchView = new Uint16Array(D, api.structures26.scratchPtr(), 16 * height * 16);
    serView = new Int32Array(D, api.structures26.serPtr(), 16);
    ready = true;
    applyTemplateMode();
  } catch (e) {
    fail(e);
  }

  const facades = [];

  function drainShapes(ctx, baseCtx) {
    if (!ready) return;
    const n = api.structures26.shapeCount(ctx);
    if (!n) return;
    const ptr = api.structures26.shapePtr(ctx);
    const arr = new Int32Array(D, ptr, n * 3);
    for (let i = 0; i < n; i++) baseCtx.addShape(arr[i * 3], arr[i * 3 + 1], arr[i * 3 + 2]);
    api.structures26.clearShapes(ctx);
  }

  function place(ctx, world, cx, cz, decoSeed, baseCtx, random) {
    if (!ready) return false;
    try {
      features.begin(world);
      features.prepareStructures(cx, cz);
      const sw = bigWords(BigInt(decoSeed));
      const w0 = features.writes();
      let attempts = 0;
      for (;;) {
        const rc = api.structures26.chunk(ctx, cx, cz, sw[0], sw[1]);
        if (rc === 0) break;
        if (rc === 2) {
          const hc = api.structures26.reqCx();
          const hz = api.structures26.reqCz();
          const raw = heightChunk(hc, hz);
          if (!raw || !raw.blocks) throw new Error('structures26: height chunk missing ' + hc + ',' + hz);
          const n = 16 * height * 16;
          scratchView.set(raw.blocks.length === n ? raw.blocks : raw.blocks.subarray(0, n));
          api.structures26.heightFill();
          if (++attempts > 4096) throw new Error('structures26: height retry limit');
          continue;
        }
        if (rc === 3) {
          const nx = api.structures26.reqCx();
          const nz = api.structures26.reqCz();
          const chunk = world.chunks.get(nx + ',' + nz);
          if (chunk) {
            features.prepareStructures(cx, cz);
          } else {
            const ci = (nz - cz + 2) * 5 + (nx - cx + 2);
            if (ci < 0 || ci >= 25) throw new Error('structures26: need chunk outside world ' + nx + ',' + nz);
            features.slotAbsent(ci);
          }
          if (++attempts > 4096) throw new Error('structures26: chunk retry limit');
          continue;
        }
        throw new Error('structures26_chunk rc ' + rc);
      }
      drainShapes(ctx, baseCtx);
      features.flushStructures();
      // The exact 26.3 ocean monument generator is shared with the JS path.
      // Paint monument start pieces for this chunk after Rust flushes its
      // writes so both structure paths produce the same blocks and entities.
      if (baseCtx && typeof baseCtx.placeStructureStep === 'function') {
        baseCtx.placeStructureStep(world, cx, cz, decoSeed, random,
          { onlyIds: ['minecraft:monument'] });
      }
      lastWrites = features.writes() - w0;
      info.used = true;
      return true;
    } catch (e) {
      fail(e);
      return false;
    }
  }

  function rustStartInfo(ctx, si) {
    api.structures26.startFields(ctx, si);
    return {
      all: serView[0], cx: serView[1], cz: serView[2],
      bb: [serView[3], serView[4], serView[5], serView[6], serView[7], serView[8]],
      poff: serView[9], pcnt: serView[10],
    };
  }

  function serializeStart(ctx, si) {
    const s = rustStartInfo(ctx, si);
    const pieces = [];
    for (let i = 0; i < s.pcnt; i++) {
      const r = api.structures26.pieceFields(ctx, s.poff + i);
      if (r < 0) break;
      const idStr = serView[1];
      const ori = ORIENT_NAMES[serView[2]] || 'NONE';
      const depth = serView[4] | 0;
      const bb = [serView[5], serView[6], serView[7], serView[8], serView[9], serView[10]];
      const mirror = (ori === 'SOUTH' || ori === 'WEST') ? 'LEFT_RIGHT' : 'NONE';
      const rotation = (ori === 'WEST' || ori === 'EAST') ? 'CLOCKWISE_90' : 'NONE';
      pieces.push({
        id: parsed.strings[idStr], BB: bb, GD: depth, Depth: depth, depth,
        O: ori, orientation: ori,
        Mirror: mirror, mirror,
        Rot: rotation, Rotation: rotation,
      });
    }
    const id = parsed.structures[s.all].id;
    return {
      id, ChunkX: s.cx | 0, ChunkZ: s.cz | 0, BB: s.bb,
      Children: pieces, pieces,
      reference: { x: (s.cx | 0) * 16 + 8, y: 0, z: (s.cz | 0) * 16 + 8 },
    };
  }

  function startForChunk(ctx, sid, cx, cz, baseCtx) {
    if (!ready) return baseCtx.startForChunk(sid, cx, cz);
    if (sid === 'minecraft:monument') return baseCtx.startForChunk(sid, cx, cz);
    const all = parsed.allIndex.get(sid);
    if (all === undefined) return baseCtx.startForChunk(sid, cx, cz);
    const si = api.structures26.startIndex(ctx, all, cx, cz);
    if (si >= 0) return { __rustStart: true, ctx, si, sid, cx, cz };
    if (si === -2) return baseCtx.startForChunk(sid, cx, cz);
    return null;
  }

  function makeFacade(ctx, baseCtx) {
    const facade = {
      seed, minY, height, seaLevel,
      biomeHasTag: baseCtx.biomeHasTag,
      structureIds: () => (ready ? parsed.allIds.slice() : baseCtx.structureIds()),
      gatherStarts(cx, cz, sid) {
        const found = [];
        if (!ready) return baseCtx.gatherStarts(cx, cz, sid);
        const rad = String(sid).replace(/^minecraft:/, '') === 'monument' ? 2 : 8;
        for (let dz = -rad; dz <= rad; dz++) {
          for (let dx = -rad; dx <= rad; dx++) {
            const st = startForChunk(ctx, sid, cx + dx, cz + dz, baseCtx);
            if (st) found.push(st);
          }
        }
        return found;
      },
      takeStructureEntities(cx, cz) {
        return baseCtx && typeof baseCtx.takeStructureEntities === 'function'
          ? baseCtx.takeStructureEntities(cx, cz) : [];
      },
      startForChunk(sid, cx, cz) {
        return startForChunk(ctx, sid, cx, cz, baseCtx);
      },
      serializeStart(st) {
        if (st && st.__rustStart) return serializeStart(ctx, st.si);
        return baseCtx.serializeStart(st);
      },
      placeStructureStep(world, cx, cz, decoSeed, random) {
        const ok = ready ? place(ctx, world, cx, cz, decoSeed, baseCtx, random) : false;
        if (!ok) baseCtx.placeStructureStep(world, cx, cz, decoSeed, random);
      },
      placeInChunk(world, cx, cz, random) {
        baseCtx.placeInChunk(world, cx, cz, random);
      },
      finishShapes(world) {
        if (ready) drainShapes(ctx, baseCtx);
        baseCtx.finishShapes(world);
      },
      addShape(x, y, z) { baseCtx.addShape(x, y, z); },
    };
    facades.push(facade);
    return facade;
  }

  return {
    info,
    parsed,
    get ready() { return ready; },
    get lastWrites() { return lastWrites; },
    setTemplateMode,
    fail,
    makeFacade,
  };
}
