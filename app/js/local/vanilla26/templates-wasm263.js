// templates-wasm263.js — bridge from the 26.3 template pass to the Rust
// template painter (rustcore/src/templates.rs).
//
// The paint pack (app/assets/minecraft/structure-templates-paint.bin, built by
// tools/build-template-paint263.mjs) is copied into the free tail of the
// core's 56 MiB initial linear memory: the Rust result buffer lives at
// 56 MiB - 512 KiB, and the pack is placed just below it (above the entity
// bridge, which ends at 56,180,784). No memory growth is needed, so buffers
// cached by other bridges stay valid.
//
// Node auto-loads the pack when present; browser callers pass the bytes to
// loadTemplatePaintPack(bytes). Every call returns fallback:true (and never
// throws) when wasm/pack/template is missing, and fallback calls are counted
// in templatePaintStats() so a JS fallback is always visible.
import { mcrsSync } from '../../../mcrs/loader.js';

const MAGIC = 'MCT263R1';
const MEM_TOP = 56 * 1024 * 1024;
const RESULT_CAP = 512 * 1024;
const RESULT_PTR = MEM_TOP - RESULT_CAP;
const ENTITY_SAFE_END = 56180784;
const MAX_PACK = RESULT_PTR - ENTITY_SAFE_END; // 2,015,184 bytes
const MAX_FALLBACK_IDS = 4096;

let loaded = false;
let packInfo = null;
let loadError = null;
let browserAttempted = false;
let rustPainted = 0;
let jsFallback = 0;
const fallbackTemplates = new Set();

const align16 = (n) => (n + 15) & ~15;

function getApi() {
  try { return mcrsSync(); } catch { return null; }
}

function rawExports() {
  const api = getApi();
  if (!api || api.impl !== 'wasm' || !api.raw) return null;
  const raw = api.raw;
  if (typeof raw.tpl263_load !== 'function' || typeof raw.tpl263_paint !== 'function') return null;
  return { api, raw };
}

function defaultPackPathNode() {
  if (typeof process === 'undefined' || typeof process.getBuiltinModule !== 'function') return null;
  const fs = process.getBuiltinModule('node:fs');
  const path = process.getBuiltinModule('node:path');
  if (!fs || !path) return null;
  for (const base of [process.cwd(), path.join(process.cwd(), '..'), path.join(process.cwd(), '..', '..')]) {
    const p = path.join(base, 'app', 'assets', 'minecraft', 'structure-templates-paint.bin');
    if (fs.existsSync(p)) return p;
  }
  return null;
}

function parsePackHeader(bytes) {
  if (!bytes || bytes.length < 64) throw new Error('paint pack: too short');
  for (let i = 0; i < 8; i++) {
    if (bytes[i] !== MAGIC.charCodeAt(i)) throw new Error('paint pack: bad magic');
  }
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const hlen = dv.getUint32(8, true);
  if (hlen < 2 || 12 + hlen > bytes.length) throw new Error('paint pack: bad header length');
  const header = JSON.parse(new TextDecoder().decode(bytes.subarray(12, 12 + hlen)));
  const ids = Object.keys(header.templates || {});
  const templates = new Map();
  for (let i = 0; i < ids.length; i++) {
    const id = ids[i];
    const rec = header.templates[id];
    const recOffset = Array.isArray(rec) ? rec[0] | 0 : rec | 0;
    const pals = header.palettes && header.palettes[id];
    const paletteOffsets = Array.isArray(pals) ? pals.map((p) => (Array.isArray(p) ? p[0] | 0 : p | 0)) : [recOffset];
    templates.set(id, { index: i, recOffset, paletteOffsets });
  }
  return {
    header, templates, count: ids.length, states: header.states | 0,
    paletteRecords: header.paletteRecords | 0, blocks: header.blockCount | 0,
    bytes: bytes.length,
  };
}

function recordFallback(id) {
  jsFallback += 1;
  if (fallbackTemplates.size < MAX_FALLBACK_IDS) {
    const key = String(id ?? '');
    if (!fallbackTemplates.has(key)) fallbackTemplates.add(key);
  }
}

/** Load the paint pack bytes into the core's free tail. Returns true on success. */
export function loadTemplatePaintPack(bytesIn) {
  let bytes = bytesIn;
  if (bytes === undefined || bytes === null) {
    if (typeof process === 'undefined' || typeof process.getBuiltinModule !== 'function') return false;
    const p = defaultPackPathNode();
    if (!p) { loadError = 'paint pack file not found'; return false; }
    try { bytes = new Uint8Array(process.getBuiltinModule('node:fs').readFileSync(p)); }
    catch (e) { loadError = String((e && e.message) || e); return false; }
  }
  if (bytes instanceof ArrayBuffer) bytes = new Uint8Array(bytes);
  if (!(bytes instanceof Uint8Array)) { loadError = 'paint pack: bytes must be a Uint8Array or ArrayBuffer'; return false; }
  let info;
  try { info = parsePackHeader(bytes); }
  catch (e) { loadError = String((e && e.message) || e); loaded = false; return false; }
  if (info.count !== (info.header.indexCount | 0)) { loadError = 'paint pack: header/index count mismatch'; loaded = false; return false; }
  const ex = rawExports();
  if (!ex) { loadError = 'wasm core has no tpl263 exports'; loaded = false; return false; }
  const mem = ex.api.mcrsMemory();
  const buf = mem.buffer;
  if (buf.byteLength < MEM_TOP) { loadError = 'core memory smaller than 56 MiB'; loaded = false; return false; }
  if (bytes.length > MAX_PACK) { loadError = 'paint pack too large for the reserved tail (' + bytes.length + ' > ' + MAX_PACK + ')'; loaded = false; return false; }
  const packPtr = RESULT_PTR - align16(bytes.length);
  if (packPtr < ENTITY_SAFE_END) { loadError = 'paint pack overlaps the entity bridge scratch'; loaded = false; return false; }
  try {
    new Uint8Array(buf, packPtr, bytes.length).set(bytes);
    const rc = ex.raw.tpl263_load(packPtr, bytes.length);
    if (rc !== 1) { loadError = 'tpl263_load rejected the pack (rc ' + rc + ')'; loaded = false; return false; }
  } catch (e) { loadError = String((e && e.message) || e); loaded = false; return false; }
  packInfo = info;
  loaded = true;
  loadError = null;
  rustPainted = 0; jsFallback = 0; fallbackTemplates.clear();
  return true;
}

function ensureLoaded() {
  if (loaded) return true;
  if (browserAttempted) return false;
  if (typeof process === 'undefined' || typeof process.getBuiltinModule !== 'function') { browserAttempted = true; return false; }
  const p = defaultPackPathNode();
  if (!p) { browserAttempted = true; return false; }
  return loadTemplatePaintPack();
}

/** True when the pack is loaded and the Rust painter can run. */
export function templatePaintReady() {
  if (!loaded) ensureLoaded();
  return loaded;
}

function mirrorNum(mirror) {
  if (mirror === undefined || mirror === null || mirror === false || mirror === 0) return 0;
  if (mirror === true || mirror === 1) return 1;
  const s = String(mirror).trim().toLowerCase().replace(/^minecraft:/, '');
  if (s === 'left_right' || s === 'left-right' || s === 'leftright' || s === 'true') return 1;
  if (s === 'front_back' || s === 'front-back' || s === 'frontback') return 2;
  return 0;
}

function normalizeRotation(rot) {
  if (rot === undefined || rot === null) return 0;
  if (typeof rot === 'string') {
    const s = rot.trim().toLowerCase().replace(/^minecraft:/, '');
    if (s === 'clockwise_90' || s === 'cw90' || s === 'clockwise90') return 1;
    if (s === 'clockwise_180' || s === '180' || s === 'cw180') return 2;
    if (s === 'counterclockwise_90' || s === 'ccw90' || s === 'counterclockwise90' || s === 'counter_clockwise_90') return 3;
    if (s === 'none' || s === '0') return 0;
  }
  return ((Number(rot) | 0) % 4 + 4) % 4;
}

function normalizeOrigin(p) {
  if (!p) return [0, 0, 0];
  if (Array.isArray(p)) return [Number(p[0]) | 0, Number(p[1]) | 0, Number(p[2]) | 0];
  return [Number(p.x) | 0, Number(p.y) | 0, Number(p.z) | 0];
}

function normalizeClip(clip) {
  if (!clip) return null;
  if (Array.isArray(clip) && clip.length >= 6) return clip.slice(0, 6).map((v) => Number(v) | 0);
  if (typeof clip === 'object' && clip.minX !== undefined) {
    return [clip.minX | 0, clip.minY | 0, clip.minZ | 0, clip.maxX | 0, clip.maxY | 0, clip.maxZ | 0];
  }
  return null;
}

function normalizeId(id) {
  return String(id ?? '').replace(/^minecraft:/, '').replace(/^structure\//, '').replace(/\.nbt$/, '');
}

/**
 * Paint one template with the Rust painter.
 * opts: { origin|position:{x,y,z}, rotation 0..3|name, mirror,
 *         clip:[minX,minY,minZ,maxX,maxY,maxZ]|{minX,...}, keepJigsaws,
 *         palette }
 * Returns { blocks:[{x,y,z,state}], count, fallback }.
 */
export function rustTemplatePaint(templateId, opts = {}) {
  const id = normalizeId(templateId);
  if (!ensureLoaded()) { recordFallback(id); return { blocks: [], count: 0, fallback: true }; }
  const ex = rawExports();
  if (!ex) { recordFallback(id); return { blocks: [], count: 0, fallback: true }; }
  const entry = packInfo.templates.get(id);
  if (!entry) {
    // Let the Rust fallback flag/counter see the missing template too.
    try { ex.raw.tpl263_paint(-1, 0, 0, 0, 0, 0, 0, 0, 0, -1, -1, -1, 0); } catch { /* ignore */ }
    recordFallback(id);
    return { blocks: [], count: 0, fallback: true };
  }
  const o = opts || {};
  const paletteIdx = o.palette !== undefined && o.palette !== null ? ((Number(o.palette) | 0) >>> 0) : 0;
  const recOff = entry.paletteOffsets[paletteIdx] !== undefined
    ? entry.paletteOffsets[paletteIdx]
    : (paletteIdx === 0 ? entry.recOffset : undefined);
  if (recOff === undefined) { recordFallback(id); return { blocks: [], count: 0, fallback: true }; }
  const [ox, oy, oz] = normalizeOrigin(o.origin || o.position);
  const rot = normalizeRotation(o.rotation);
  const mir = mirrorNum(o.mirror);
  const clip = normalizeClip(o.clip);
  const c = clip || [0, 0, 0, -1, -1, -1];
  const keep = (o.keepJigsaws ?? o.keepJigsawBlocks) ? 1 : 0;
  let rc;
  try {
    const raw = ex.raw;
    const fn = typeof raw.tpl263_paint_at === 'function' ? raw.tpl263_paint_at : raw.tpl263_paint;
    const first = fn === raw.tpl263_paint_at ? recOff : entry.index;
    rc = fn(first, rot, mir, ox, oy, oz, c[0], c[1], c[2], c[3], c[4], c[5], keep) | 0;
  } catch (e) {
    loadError = String((e && e.message) || e);
    recordFallback(id);
    return { blocks: [], count: 0, fallback: true };
  }
  if (rc < 0) { recordFallback(id); return { blocks: [], count: 0, fallback: true }; }
  const mem = ex.api.mcrsMemory();
  const dv = new DataView(mem.buffer);
  const base = ex.raw.tpl263_result_ptr() | 0;
  const count = Math.min(dv.getUint32(base, true), rc);
  const blocks = new Array(count);
  for (let i = 0; i < count; i++) {
    const p = base + 4 + i * 16;
    blocks[i] = { x: dv.getInt32(p, true), y: dv.getInt32(p + 4, true), z: dv.getInt32(p + 8, true), state: dv.getUint32(p + 12, true) };
  }
  rustPainted += 1;
  return { blocks, count, fallback: false };
}

/** Painter counters and the fallback flag/list. */
export function templatePaintStats() {
  if (!loaded) ensureLoaded();
  const ex = rawExports();
  let wasmFallbacks = 0;
  try { if (ex && typeof ex.raw.tpl263_fallback_count === 'function') wasmFallbacks = ex.raw.tpl263_fallback_count() | 0; } catch { /* keep 0 */ }
  return {
    ready: loaded, loaded, templates: packInfo ? packInfo.count : 0,
    states: packInfo ? packInfo.states : 0, paletteRecords: packInfo ? packInfo.paletteRecords : 0,
    packBytes: packInfo ? packInfo.bytes : 0,
    rustPainted, jsFallback, fallbackTemplates: [...fallbackTemplates],
    wasmFallbacks, error: loadError,
  };
}

export function resetTemplatePaintStats() {
  rustPainted = 0; jsFallback = 0; fallbackTemplates.clear();
  const ex = rawExports();
  try { if (ex && typeof ex.raw.tpl263_clear_stats === 'function') ex.raw.tpl263_clear_stats(); } catch { /* ignore */ }
}

export function templatePaintFallbackCount() {
  return jsFallback;
}

export default {
  loadTemplatePaintPack, templatePaintReady, rustTemplatePaint,
  templatePaintStats, resetTemplatePaintStats, templatePaintFallbackCount,
};
