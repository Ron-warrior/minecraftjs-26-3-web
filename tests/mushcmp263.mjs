import fs from 'node:fs';
import { initBlocks263, blockForState, valueOfState263 } from '../app/js/world/blocks263.js';
import { createOurGenerator } from './ourchunk263.mjs';
initBlocks263(JSON.parse(fs.readFileSync('app/data/mc263-blocks.json', 'utf8')));
const bin = fs.readFileSync('tests/fixtures/263-oracle-seed42.bin');
const index = new Map(); let o = 12;
for (let ci = 0; ci < bin.readUInt32LE(8); ci++) {
  const x = bin.readInt32LE(o); o += 4; const z = bin.readInt32LE(o); o += 4;
  const secs = [];
  for (let k = 0; k < 24; k++) { o += 4; const bs = new Uint16Array(4096); for (let j = 0; j < 4096; j++, o += 2) bs[j] = bin.readUInt16LE(o); o += 64; secs.push(bs); }
  index.set(x + ',' + z, secs);
}
const gen = await createOurGenerator(42);
const ours = gen.generateDecoratedChunk(0, -1);
const st = (bs, x, y, z) => bs[(y + 64) >> 4][(x & 15) + ((z & 15) << 4) + (((y + 64) & 15) << 8)];
const getO = (x, y, z) => { const ch = index.get(Math.floor(x / 16) + ',' + Math.floor(z / 16)); return ch ? st(ch, x, y, z) : 0; };
const getU = (x, y, z) => ours.blocks[(x & 15) + ((z & 15) << 4) + ((y + 64) << 8)];
const desc = (s) => { const b = blockForState(s); if (!b) return String(s); let d = b.name; try { const v = valueOfState263(s); if (v && Object.keys(v).length) d += JSON.stringify(v); } catch {} return d; };
const show = (get, label) => { const out = []; for (let y = 60; y <= 73; y++) for (let x = -2; x <= 8; x++) for (let z = -10; z <= 1; z++) { const d = desc(get(x, y, z)); if (d.includes('mushroom')) out.push(`${x},${y},${z} ${d}`); } console.log(label, out.length); return out; };
const a = show(getO, 'vanilla'), b = show(getU, 'ours');
const setB = new Set(b.map((s) => s.split(' ')[0] + s.split(' ')[1]));
const setA = new Set(a.map((s) => s.split(' ')[0] + s.split(' ')[1]));
console.log('only vanilla', a.filter((s) => !setB.has(s.split(' ')[0] + s.split(' ')[1])).slice(0, 10));
console.log('only ours', b.filter((s) => !setA.has(s.split(' ')[0] + s.split(' ')[1])).slice(0, 10));
