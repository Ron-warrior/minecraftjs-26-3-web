// Compare the native carving mask with vanilla's carved set reconstructed
// from the mask/maskbase oracles.
import fs from 'node:fs';
import path from 'node:path';
import { carveChunk263 } from '../app/js/local/vanilla26/carver263.js';
import { initBlocks263, blockForState } from '../app/js/world/blocks263.js';

const root = process.cwd() + '/';
const base = path.join(root, 'tests/fixtures/263-data/data/minecraft/worldgen');
const carvers = new Map();
for (const f of fs.readdirSync(path.join(base, 'carver'))) {
  if (f.endsWith('.json')) carvers.set('minecraft:' + f.slice(0, -5), JSON.parse(fs.readFileSync(path.join(base, 'carver', f), 'utf8')));
}
const blocksJson = JSON.parse(fs.readFileSync(root + 'app/data/mc263-blocks.json', 'utf8'));
initBlocks263(blocksJson);
const nameOf = (s) => blockForState(s)?.name || String(s);
function decode(file) {
  const bin = fs.readFileSync(root + 'tests/fixtures/' + file);
  let o = 12;
  for (let ci = 0; ci < bin.readUInt32LE(8); ci++) {
    const x = bin.readInt32LE(o); o += 4;
    const z = bin.readInt32LE(o); o += 4;
    const secs = [];
    for (let k = 0; k < 24; k++) {
      o += 4;
      const blocks = new Uint16Array(4096);
      for (let j = 0; j < 4096; j++, o += 2) blocks[j] = bin.readUInt16LE(o);
      o += 64;
      secs.push(blocks);
    }
    if (x === 0 && z === 0) return secs;
  }
}
const maskOracle = decode('263-oracle-mask.bin');
const baseOracle = decode('263-oracle-maskbase.bin');
const vanilla = new Set();
for (let sy = 0; sy < 24; sy++) for (let i = 0; i < 4096; i++) {
  if (maskOracle[sy][i] === baseOracle[sy][i]) continue;
  const x = i & 15, z = (i >> 4) & 15, y = -64 + sy * 16 + (i >> 8);
  vanilla.add(x + ',' + y + ',' + z);
}
const mask = carveChunk263({ seed: 42, minY: -64, height: 384, carvers, cx: 0, cz: 0 });
const mine = new Set();
for (const key of mask.set) {
  const x = key & 15, z = (key >> 4) & 15, y = (key >> 8) + mask.minY;
  mine.add(x + ',' + y + ',' + z);
}
let both = 0, onlyVanilla = 0, onlyMine = 0;
const extra = [], missing = [];
for (const k of vanilla) {
  if (mine.has(k)) both++;
  else { onlyVanilla++; if (missing.length < 20) missing.push(k); }
}
for (const k of mine) if (!vanilla.has(k)) { onlyMine++; if (extra.length < 20) extra.push(k); }
console.log(JSON.stringify({ vanilla: vanilla.size, mine: mine.size, both, onlyVanilla, onlyMine }));
console.log('missing', missing);
console.log('extra', extra);
// Fill comparison on shared positions
const code = (s) => { const n = nameOf(s); return n === 'water' ? 'w' : n === 'lava' ? 'l' : n === 'air' || n === 'cave_air' ? 'a' : n; };
const mism = new Map();
const fillSamples = [];
for (const k of vanilla) {
  if (!mine.has(k)) continue;
  const [x, y, z] = k.split(',').map(Number);
  const a = maskOracle[(y + 64) >> 4][x + z * 16 + (((y + 64) & 15) << 8)];
  // store vanilla fill code only; native fill needs aquifer (checked separately)
  if (fillSamples.length < 5) fillSamples.push([k, code(a)]);
}
console.log('vanilla fill samples', fillSamples);
