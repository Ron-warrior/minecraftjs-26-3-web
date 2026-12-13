// World archive: a zip a player can keep, with level.dat, region/*.mca and a
// small manifest. Reading reuses the resource-pack zip reader, so one zip
// implementation serves both.
import { inflateRaw, deflateRaw } from '../lib/pako.esm.mjs';
import { ZipArchive } from '../util/zip.js';
import { writeLevelDat, readLevelDat } from './leveldat.js';
import { writeRegions, readRegion } from './anvil.js';

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

// Minimal zip writer: stored and deflated entries, no zip64.
export function buildZip(entries, opts = {}) {
  const enc = new TextEncoder();
  const parts = [];
  const central = [];
  let offset = 0;
  const now = new Date(opts.now ?? Date.now());
  const dosTime = ((now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1)) & 0xffff;
  const dosDate = (((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate()) & 0xffff;
  for (const e of entries) {
    const nameBytes = enc.encode(e.name);
    const data = e.data instanceof Uint8Array ? e.data : new Uint8Array(e.data);
    const deflated = opts.store ? null : deflateRaw(data, { level: 6 });
    const useDeflate = deflated && deflated.length < data.length;
    const body = useDeflate ? deflated : data;
    const method = useDeflate ? 8 : 0;
    const crc = crc32(data);
    const local = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true); // UTF-8 names
    lv.setUint16(8, method, true);
    lv.setUint16(10, dosTime, true);
    lv.setUint16(12, dosDate, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, body.length, true);
    lv.setUint32(22, data.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    local.set(nameBytes, 30);
    parts.push(local, body);
    const c = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(c.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, method, true);
    cv.setUint16(12, dosTime, true);
    cv.setUint16(14, dosDate, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, body.length, true);
    cv.setUint32(24, data.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, offset, true);
    c.set(nameBytes, 46);
    central.push(c);
    offset += local.length + body.length;
  }
  const centralSize = central.reduce((a, c) => a + c.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, central.length, true);
  ev.setUint16(10, central.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  const total = offset + centralSize + end.length;
  const out = new Uint8Array(total);
  let p = 0;
  for (const part of parts) { out.set(part, p); p += part.length; }
  for (const c of central) { out.set(c, p); p += c.length; }
  out.set(end, p);
  return out;
}

// Build the archive for a world: level.dat + one region file per 32x32 group
// of chunks + manifest.json.
export function buildWorldArchive(save, chunks, ctx = {}) {
  const levelDat = writeLevelDat(save, { gzip: true, now: ctx.now });
  const regions = writeRegions(chunks, ctx);
  const manifest = {
    format: 'freebuff-world',
    formatVersion: 2,
    name: save.name,
    seed: String(save.seed),
    generator: save.generator || 'legacy',
    spawn: save.spawn,
    saveN: save.saveN,
    chunks: chunks.length,
    regions: [...regions.keys()],
    blocks: ctx.blockCount ?? null,
  };
  // ctx.extraFiles carries the data/*.dat, advancements/ and poi/ files the
  // server keeps beside the regions (scoreboard, maps, advancements, POI).
  const extra = ctx.extraFiles ? [...ctx.extraFiles] : [];
  if (extra.length) manifest.files = extra.map(([name]) => name);
  const entries = [
    { name: 'level.dat', data: levelDat },
    ...([...regions].map(([name, bytes]) => ({ name, data: bytes }))),
    ...extra.map(([name, data]) => ({ name, data })),
    { name: 'manifest.json', data: new TextEncoder().encode(JSON.stringify(manifest, null, 2)) },
  ];
  return { bytes: buildZip(entries), manifest, levelDat, regions };
}

// Files a vanilla world keeps beside its regions that we can read or carry:
// data/*.dat (scoreboard, maps, raids, ...), advancements/<uuid>.json and
// poi/*.mca. `level.dat`, the chunk regions and our own manifest are not here.
const EXTRA_RE = /^(data\/[^/]+\.dat|advancements\/[^/]+\.json|poi\/[^/]+\.mca)$/;
const isChunkRegion = (name) => name.endsWith('.mca') && !name.startsWith('poi/') && !name.startsWith('entities/');

// Read an archive back into a save object plus its chunks.
export function readWorldArchive(bytes) {
  const zip = new ZipArchive(bytes);
  const levelBytes = zip.read('level.dat');
  if (!levelBytes) throw new Error('world archive: no level.dat');
  const save = readLevelDat(levelBytes);
  const regions = new Map();
  const extraFiles = new Map();
  const chunks = [];
  for (const name of zip.list('')) {
    if (name === 'level.dat' || name === 'manifest.json') continue;
    if (EXTRA_RE.test(name)) {
      const raw = zip.read(name);
      if (raw) extraFiles.set(name, raw);
      continue;
    }
    if (!isChunkRegion(name)) continue;
    const raw = zip.read(name);
    const dim = name.startsWith('DIM-1/') ? -1 : (name.startsWith('DIM1/') ? 1 : 0);
    regions.set(name, raw);
    for (const c of readRegion(raw, dim)) chunks.push(c);
  }
  // playerdata/ and stats/ (a signed-in player's profile) are carried as they
  // are, so a foreign folder keeps them after a round trip.
  for (const name of zip.list('')) {
    if (!/^(playerdata|stats)\//.test(name)) continue;
    const raw = zip.read(name);
    if (raw) extraFiles.set(name, raw);
  }
  let manifest = null;
  const manText = zip.readText('manifest.json');
  if (manText) { try { manifest = JSON.parse(manText); } catch { manifest = null; } }
  return { save, chunks, regions, manifest, levelDat: levelBytes, extraFiles };
}

export { inflateRaw };
