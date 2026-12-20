// build-template-paint263.mjs — compile the 26.3 structure templates into the
// compact paint pack read by the Rust template painter (rustcore/src/templates.rs).
//
//   node tools/build-template-paint263.mjs [--check]
//
// Source: app/assets/minecraft/structure-templates.bin (via template263.js),
// app/data/mc263-blocks.json (state ids / state count).
// Output: app/assets/minecraft/structure-templates-paint.bin.
//
// Layout (all little endian):
//   0..8      magic "MCT263R1"
//   8..12     u32 headerLen (JSON header, padded to 4 bytes)
//   12..      JSON header: version, states, block counts, offsets,
//             templates { id: [recordOffset, recordLen] },
//             palettes  { id: [[off,len], ...] } (only multi-palette templates)
//   runtime   at 12 + headerLen, 7 x u32:
//             states, rowOffset, orientOffset, rowCount, indexOffset,
//             indexCount, dataOffset
//   rowOffset u16[states]  orientation row + 1 (0 = identity)
//   orient    u16[rowCount * 12]  state id per (row, rotation 0..3, mirror
//             0 none / 1 left_right / 2 front_back)
//   index     u32 count; count x (u32 recordOffset, u16 idLen, u16 0);
//             then id bytes (sorted ids, same order as JSON header keys)
//   records   per template record:
//             u16 sx, sy, sz, paletteCount; u32 runCount, jigCount;
//             u16 palette[paletteCount]; runCount x (u16 len, u8 value);
//             jigCount x (u32 cellIndex, u16 rawState, u16 flags); pad to 4.
//   Cells cover sx*sy*sz in order x + sx*(z + sz*y): 0 = absent cell,
//   k (1..paletteCount) = palette[k-1]. Structure blocks are skipped. Jigsaw
//   blocks store their final_state (air when missing; structure_void/unknown
//   = absent). The jigsaw list keeps raw jigsaw states for keepJigsaws mode.
//
// The pack is copied into the free tail of the core's 56 MiB initial memory
// (above the entity bridge, below its 512 KiB result buffer), so no memory
// growth is needed. `--check` exits non-zero when the asset is stale.
import fs from 'node:fs';
import path from 'node:path';
import * as tm from '../app/js/local/vanilla26/template263.js';

const ROOT = process.cwd();
const OUT = path.join(ROOT, 'app/assets/minecraft/structure-templates-paint.bin');
const BLOCKS_JSON = path.join(ROOT, 'app/data/mc263-blocks.json');
const MAGIC = 'MCT263R1';
const MIRROR_NAMES = ['NONE', 'LEFT_RIGHT', 'FRONT_BACK'];
// Must match templates-wasm263.js: free tail of the 56 MiB initial memory.
export const PACK_BUDGET = 56 * 1024 * 1024 - 512 * 1024 - 56180784;

function align4(n) { return (n + 3) & ~3; }

function loadBlocks() {
  const j = JSON.parse(fs.readFileSync(BLOCKS_JSON, 'utf8'));
  const list = Array.isArray(j) ? j : j.blocks;
  let maxState = 0;
  for (const b of list) if (typeof b.maxStateId === 'number' && b.maxStateId > maxState) maxState = b.maxStateId;
  return maxState + 1;
}

// One paint record for a template palette. Returns { buf, used }.
function buildRecord(template, paletteBlocks, usedStates) {
  const [sx, sy, sz] = template.size;
  const vol = sx * sy * sz;
  if (sx < 0 || sy < 0 || sz < 0 || sx > 65535 || sy > 65535 || sz > 65535) {
    throw new Error('template ' + template.id + ': bad size ' + template.size);
  }
  const palMap = new Map();
  const pal = [];
  const idxFor = (state) => {
    let i = palMap.get(state);
    if (i === undefined) {
      i = pal.length + 1;
      if (i > 255) throw new Error('template ' + template.id + ': palette exceeds 255 entries');
      palMap.set(state, i); pal.push(state); usedStates.add(state);
    }
    return i;
  };
  const cells = new Uint8Array(vol);
  const jigs = [];
  for (const b of paletteBlocks) {
    const x = b.x | 0, y = b.y | 0, z = b.z | 0;
    if (x < 0 || y < 0 || z < 0 || x >= sx || y >= sy || z >= sz) continue;
    const ci = x + sx * (z + sz * y);
    if (b.name === 'structure_block') continue;
    if (b.name === 'jigsaw') {
      const nbt = b.nbt && typeof b.nbt === 'object' ? b.nbt : null;
      let fs = 'minecraft:air';
      if (nbt && nbt.final_state !== undefined && nbt.final_state !== null) fs = String(nbt.final_state);
      else if (nbt && nbt.FinalState !== undefined && nbt.FinalState !== null) fs = String(nbt.FinalState);
      let st = null;
      try { st = tm.parseBlockStateString(fs); } catch { st = null; }
      idxFor(b.state | 0);
      const nm = (tm.resolveId(fs).split('[')[0] || '').trim();
      if (st === null || nm === 'structure_void') cells[ci] = 0;
      else cells[ci] = idxFor(st);
      continue;
    }
    cells[ci] = idxFor(b.state | 0);
  }
  // Every jigsaw block (also those whose final state is absent) needs a
  // keepJigsaws entry with its raw jigsaw state.
  for (const b of paletteBlocks) {
    if (b.name !== 'jigsaw') continue;
    const x = b.x | 0, y = b.y | 0, z = b.z | 0;
    if (x < 0 || y < 0 || z < 0 || x >= sx || y >= sy || z >= sz) continue;
    jigs.push({ ci: x + sx * (z + sz * y), rawState: b.state | 0 });
  }
  jigs.sort((a, b) => a.ci - b.ci);

  const runs = [];
  let i = 0;
  while (i < vol) {
    const v = cells[i];
    let j = i + 1;
    while (j < vol && cells[j] === v && j - i < 65535) j++;
    runs.push([j - i, v]);
    i = j;
  }
  const palBytes = pal.length * 2;
  const runBytes = runs.length * 3;
  const jigBytes = jigs.length * 8;
  const rawLen = 16 + palBytes + runBytes + jigBytes;
  const len = align4(rawLen);
  const buf = Buffer.alloc(len);
  buf.writeUInt16LE(sx, 0); buf.writeUInt16LE(sy, 2); buf.writeUInt16LE(sz, 4);
  buf.writeUInt16LE(pal.length, 6);
  buf.writeUInt32LE(runs.length, 8); buf.writeUInt32LE(jigs.length, 12);
  let p = 16;
  for (const st of pal) { buf.writeUInt16LE(st, p); p += 2; }
  for (const [n, v] of runs) { buf.writeUInt16LE(n, p); buf.writeUInt8(v, p + 2); p += 3; }
  for (const jg of jigs) {
    buf.writeUInt32LE(jg.ci, p); buf.writeUInt16LE(jg.rawState, p + 4); buf.writeUInt16LE(0, p + 6); p += 8;
  }
  return buf;
}

function buildPack() {
  if (!tm.tryLoadDefaultPackNode()) throw new Error('structure-templates.bin not found (run tools/build-structure-templates263.mjs first)');
  const ids = tm.listTemplateIds();
  const stateSlots = loadBlocks();
  const usedStates = new Set();
  const records = []; // flat list of Buffers (palette 0 first per template)
  const meta = []; // { id, offsets: [recIndex...] }
  let totalBlocks = 0;
  for (const id of ids) {
    const t = tm.getTemplateRaw(id);
    const offsets = [];
    for (let pi = 0; pi < t.palettes.length; pi++) {
      const rec = buildRecord(t, t.palettes[pi].blocks || [], usedStates);
      offsets.push(records.length);
      records.push(rec);
      if (pi === 0) totalBlocks += t.palettes[pi].blocks.length;
    }
    meta.push({ id, offsets });
  }
  // Orientation table for every state used by any template palette.
  const statesList = [...usedStates].sort((a, b) => a - b);
  let states = Math.max(stateSlots, (statesList[statesList.length - 1] | 0) + 1);
  if (states > 65535) throw new Error('state count exceeds u16 range: ' + states);
  const rowTable = new Uint16Array(states).fill(0xFFFF);
  const orientRows = statesList.length;
  const orientData = new Uint16Array(orientRows * 12);
  for (let r = 0; r < statesList.length; r++) {
    const st = statesList[r];
    rowTable[st] = r;
    for (let rot = 0; rot < 4; rot++) {
      for (let m = 0; m < 3; m++) {
        const out = tm.orientStateFor(st, rot, MIRROR_NAMES[m]);
        if (!Number.isInteger(out) || out < 0 || out >= states) {
          throw new Error('orientStateFor(' + st + ',' + rot + ',' + MIRROR_NAMES[m] + ') = ' + out);
        }
        orientData[r * 12 + rot * 3 + m] = out;
      }
    }
  }
  const count = meta.length;
  const idBytes = Buffer.from(meta.map((m) => m.id).join(''), 'utf8');
  const idLens = meta.map((m) => Buffer.byteLength(m.id, 'utf8'));
  // First pass with worst-case offsets to size the header JSON.
  const placeholder = [];
  const headerFor = (hdrLen) => {
    const runtimeOff = 12 + hdrLen;
    const rowOff = runtimeOff + 28;
    const orientOff = align4(rowOff + states * 2);
    const indexOff = align4(orientOff + orientRows * 12 * 2);
    const dataOff = align4(indexOff + 4 + count * 8 + idBytes.length);
    let cur = dataOff;
    const recOffsets = records.map((b) => { const o = cur; cur += b.length; return o; });
    let idCur = indexOff + 4 + count * 8;
    const idOffs = idLens.map((n) => { const o = idCur; idCur += n; return o; });
    const templates = {};
    const palettes = {};
    for (let i = 0; i < meta.length; i++) {
      const m = meta[i];
      const offs = m.offsets.map((ri) => [recOffsets[ri], records[ri].length]);
      templates[m.id] = offs[0];
      if (offs.length > 1) palettes[m.id] = offs;
    }
    const header = {
      version: 1, magic: MAGIC, states, blockCount: totalBlocks, templateCount: count,
      paletteRecords: records.length, rowCount: orientRows,
      rowOffset: rowOff, orientOffset: orientOff, indexOffset: indexOff,
      indexCount: count, dataOffset: dataOff, totalBytes: cur,
      templates, palettes,
    };
    return { header, runtimeOff, rowOff, orientOff, indexOff, dataOff, recOffsets, idOffs, idCur, idBytesLen: idBytes.length, total: cur };
  };
  const worst = JSON.stringify(headerFor(12 * 1024 * 1024));
  const hdrLen = align4(Buffer.byteLength(worst, 'utf8') + 16);
  const L = headerFor(hdrLen);
  let headerStr = JSON.stringify(L.header);
  if (Buffer.byteLength(headerStr, 'utf8') > hdrLen) throw new Error('header JSON grew past its reserved length');
  const out = Buffer.alloc(L.total);
  for (let i = 0; i < 8; i++) out.writeUInt8(MAGIC.charCodeAt(i), i);
  out.writeUInt32LE(hdrLen, 8);
  out.write(headerStr, 12, 'utf8');
  out.fill(0x20, 12 + Buffer.byteLength(headerStr, 'utf8'), 12 + hdrLen);
  let p = L.runtimeOff;
  for (const v of [states, L.rowOff, L.orientOff, orientRows, L.indexOff, count, L.dataOff]) { out.writeUInt32LE(v, p); p += 4; }
  for (let i = 0; i < states; i++) out.writeUInt16LE(rowTable[i], L.rowOff + i * 2);
  for (let i = 0; i < orientData.length; i++) out.writeUInt16LE(orientData[i], L.orientOff + i * 2);
  out.writeUInt32LE(count, L.indexOff);
  let ep = L.indexOff + 4;
  for (let i = 0; i < count; i++) {
    out.writeUInt32LE(L.recOffsets[meta[i].offsets[0]], ep);
    out.writeUInt16LE(idLens[i], ep + 4);
    out.writeUInt16LE(0, ep + 6);
    ep += 8;
  }
  // id bytes are concatenated in sorted id order
  const idsBuf = Buffer.concat(meta.map((m) => Buffer.from(m.id, 'utf8')));
  idsBuf.copy(out, L.indexOff + 4 + count * 8);
  for (let i = 0; i < records.length; i++) records[i].copy(out, L.recOffsets[i]);
  return { bytes: out, stats: { templates: count, paletteRecords: records.length, blocks: totalBlocks, states, orientRows, packBytes: out.length, headerLen: hdrLen } };
}

const isCheck = process.argv.includes('--check');
const { bytes, stats } = buildPack();
if (bytes.length > PACK_BUDGET) throw new Error('paint pack ' + bytes.length + ' exceeds memory budget ' + PACK_BUDGET);
const old = fs.existsSync(OUT) ? fs.readFileSync(OUT) : null;
if (isCheck) {
  if (!old || !old.equals(bytes)) {
    console.error('[template-paint] stale: existing ' + (old ? old.length : 0) + ' bytes, built ' + bytes.length + ' bytes');
    process.exit(1);
  }
  console.log('[template-paint] up to date (' + bytes.length + ' bytes)');
} else {
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, bytes);
  console.log('[template-paint] wrote ' + path.relative(ROOT, OUT) + ' ' + JSON.stringify(stats));
}
