// Capture real 26.3 seed-42 spawn chunks from the disposable Java server.
// The server must be running on 127.0.0.1:25568 (external/server263).
// Outputs:
//   tests/fixtures/263-oracle-seed42.json  manifest + per-chunk hashes/counts
//   tests/fixtures/263-oracle-seed42.bin   exact states/biomes for later comparison
// Run: node tests/oracle-263-chunks.mjs
import net from 'node:net';
import fs from 'node:fs';
import { once } from 'node:events';
import { createHash } from 'node:crypto';
import { VanillaSocket26_3 } from '../external/remote/MINECRAFT/client/js/net/tcp-26.3.js';

const HOST = process.env.PROBE_HOST || '127.0.0.1';
const PORT = Number(process.env.PROBE_PORT || 25568);
const NAME = process.env.ORACLE_NAME || 'seed42';
const SEED = process.env.ORACLE_SEED || '42';
const USER = 'Oracle' + NAME.replace(/[^A-Za-z0-9]/g, '').slice(0, 10);
const WAIT_MS = Number(process.env.ORACLE_WAIT_MS || 15000);

class NodeSocket26_3 extends VanillaSocket26_3 {
  async _open(host, port, onPacket, onClose) {
    const socket = net.connect({ host, port });
    socket.setNoDelay(true);
    await once(socket, 'connect');
    this.socket = socket;
    const stream = {
      write: (bytes) => socket.write(bytes),
      close: () => socket.destroy(),
      on: (event, fn) => event === 'data' ? socket.on('data', fn) : socket.on('close', () => fn(null)),
    };
    this.stream = stream;
    stream.on('data', (raw) => {
      if (this.closed) return;
      try { this.split.feed(this.decipher ? this.decipher.update(raw) : raw, (packet) => this._packet(packet)); }
      catch (error) { this._badPacket(error); }
    });
    stream.on('close', () => { if (onClose) onClose(null); this.close(); });
  }
}

const statesData = JSON.parse(fs.readFileSync(new URL('../app/data/mc263-states.json', import.meta.url), 'utf8'));
const air = new Set();
for (const b of statesData.blocks) {
  if (b[0] === 'air' || b[0] === 'cave_air' || b[0] === 'void_air') {
    for (let id = b[3]; id < b[3] + b[4]; id++) air.add(id);
  }
}

const socket = new NodeSocket26_3({}, { autoPlayAcks: true });
const state = { login: null, chunks: new Map(), failures: [], config: [], play: [] };
socket.on('text', (text) => {
  try { const m = JSON.parse(text); if (m.type === 'error' || m.type === 'kicked') state.failures.push(m.message || JSON.stringify(m.reason)); } catch {}
});
socket.on('configuration', (p) => state.config.push(p.name));
socket.on('play', (p) => state.play.push(p.name));
socket.on('play_login', (d) => { state.login = d; });
socket.on('chunk', (c) => { state.chunks.set(c.x + ',' + c.z, c); });

function hashChunk(c) {
  let h = 2166136261 >>> 0;
  const mix8 = (v) => { h ^= v & 255; h = Math.imul(h, 16777619) >>> 0; };
  const mix16 = (v) => { mix8(v & 255); mix8((v >>> 8) & 255); };
  const mix32 = (v) => { mix16(v & 65535); mix16((v >>> 16) & 65535); };
  mix32(c.x | 0); mix32(c.z | 0);
  for (let s = 0; s < c.sections.length; s++) {
    const sec = c.sections[s];
    mix16(sec.nonEmptyBlockCount | 0);
    mix16(sec.fluidCount | 0);
    const st = sec.stateIds;
    for (let i = 0; i < 4096; i++) mix16(st[i]);
    const bi = sec.biomeIds;
    for (let i = 0; i < 64; i++) mix8(bi[i]);
  }
  return h >>> 0;
}

const deadline = Date.now() + WAIT_MS;
socket.sendText(JSON.stringify({ type: 'connect', host: HOST, port: PORT, username: USER }));
while (Date.now() < deadline) {
  if (state.failures.length) throw new Error('oracle join failed: ' + state.failures[0]);
  if (state.login && state.chunks.size >= 81) break;
  await new Promise((r) => setTimeout(r, 50));
}
// Let any final chunk batch land.
await new Promise((r) => setTimeout(r, 1500));
if (!state.login) throw new Error('no Play Login from oracle');
if (state.failures.length) throw new Error('oracle session failed: ' + state.failures[0]);

const chunks = [...state.chunks.values()].sort((a, b) => a.x - b.x || a.z - b.z);
const manifest = {
  target: '26.3',
  protocol: 777,
  server: `pinned Mojang server 26.3, offline, seed ${SEED}, normal, structures on, view-distance 4`,
  seed: SEED,
  capturedAt: new Date().toISOString(),
  spawn: state.login.spawn ? {
    dimension: state.login.spawn.dimension,
    x: state.login.spawn.x, y: state.login.spawn.y, z: state.login.spawn.z,
  } : null,
  chunks: [],
  totalChunks: chunks.length,
  globalHash: 0,
};

const parts = [];
const head = Buffer.alloc(12);
head.write('MC263OR1', 0, 'ascii');
head.writeUInt32LE(chunks.length, 8);
parts.push(head);

let global = 2166136261 >>> 0;
const mixGlobal = (v) => { global ^= v & 255; global = Math.imul(global, 16777619) >>> 0; };

for (const c of chunks) {
  let solid = 0, unique = new Set(), minY = 1e9, maxY = -1e9;
  for (let s = 0; s < c.sections.length; s++) {
    const sec = c.sections[s];
    const st = sec.stateIds;
    for (let i = 0; i < 4096; i++) {
      if (!air.has(st[i])) {
        solid++;
        unique.add(st[i]);
        const y = -64 + s * 16 + (i >> 8);
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  const hash = hashChunk(c);
  mixGlobal(c.x & 255); mixGlobal((c.x >> 8) & 255);
  mixGlobal(c.z & 255); mixGlobal((c.z >> 8) & 255);
  mixGlobal(hash & 255); mixGlobal((hash >>> 8) & 255); mixGlobal((hash >>> 16) & 255); mixGlobal((hash >>> 24) & 255);
  manifest.chunks.push({
    x: c.x, z: c.z, hash, solidBlocks: solid, uniqueStates: unique.size, minY, maxY,
    nonEmptySum: c.sections.reduce((n, s) => n + (s.nonEmptyBlockCount | 0), 0),
    fluidSum: c.sections.reduce((n, s) => n + (s.fluidCount | 0), 0),
  });

  const rec = Buffer.alloc(8 + 24 * (4 + 4096 * 2 + 64));
  let o = 0;
  rec.writeInt32LE(c.x, o); o += 4;
  rec.writeInt32LE(c.z, o); o += 4;
  for (const sec of c.sections) {
    rec.writeInt16LE(sec.nonEmptyBlockCount | 0, o); o += 2;
    rec.writeInt16LE(sec.fluidCount | 0, o); o += 2;
    for (let i = 0; i < 4096; i++, o += 2) rec.writeUInt16LE(sec.stateIds[i], o);
    for (let i = 0; i < 64; i++, o += 1) rec.writeUInt8(sec.biomeIds[i], o);
  }
  parts.push(rec);
}
manifest.globalHash = global >>> 0;
manifest.sha256 = createHash('sha256').update(Buffer.concat(parts)).digest('hex');
fs.writeFileSync(new URL(`./fixtures/263-oracle-${NAME}.json`, import.meta.url), JSON.stringify(manifest, null, 1));
fs.writeFileSync(new URL(`./fixtures/263-oracle-${NAME}.bin`, import.meta.url), Buffer.concat(parts));

console.log(JSON.stringify({
  chunks: manifest.totalChunks, globalHash: manifest.globalHash, sha256: manifest.sha256,
  spawn: manifest.spawn, first: manifest.chunks[0], last: manifest.chunks[manifest.chunks.length - 1],
  solid: manifest.chunks.reduce((n, c) => n + c.solidBlocks, 0),
}, null, 2));
socket.close();
