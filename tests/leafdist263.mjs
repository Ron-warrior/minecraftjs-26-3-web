// Dark-oak residual breakdown for one or more chunks.
//
// For each target chunk (generated the default way: hybrid order, our terrain)
// this splits the dark_oak_leaves diff cells into
//   - missing: oracle has dark_oak_leaves, we have another block
//   - extra:   we have dark_oak_leaves, the oracle has another block
//   - dist:    both are dark_oak_leaves but the `distance` value differs
// and then asks whether the missing set is the extra set translated by one
// constant offset (a whole canopy placed at a different spot) or not (a
// different canopy shape / leaf-distance pass). The same offset test runs on
// dark_oak_log cells to separate "tree moved" from "canopy only differs".
//
//   node tests/leafdist263.mjs -1,4 -1,3 ...
import fs from 'node:fs';
import { initBlocks263, blockForState, valueOfState263 } from '../app/js/world/blocks263.js';
import { createOurGenerator } from './ourchunk263.mjs';

initBlocks263(JSON.parse(fs.readFileSync('app/data/mc263-blocks.json', 'utf8')));
const nameOf = (s) => blockForState(s)?.name || String(s);
const propOf = (s, name) => {
  const b = blockForState(s);
  if (!b || !(b.states || []).some((p) => p.name === name)) return null;
  return valueOfState263(s, name);
};

function readOracle(file) {
  const bin = fs.readFileSync(file);
  const index = new Map();
  let o = 12;
  for (let ci = 0; ci < bin.readUInt32LE(8); ci++) {
    const x = bin.readInt32LE(o); o += 4;
    const z = bin.readInt32LE(o); o += 4;
    const secs = [];
    for (let k = 0; k < 24; k++) {
      o += 4;
      const bs = new Uint16Array(4096);
      for (let j = 0; j < 4096; j++, o += 2) bs[j] = bin.readUInt16LE(o);
      o += 64;
      secs.push(bs);
    }
    index.set(x + ',' + z, secs);
  }
  return index;
}
const orc = readOracle('tests/fixtures/263-oracle-seed42.bin');

const targets = process.argv.slice(2).map((s) => s.split(',').map(Number));
if (targets.length === 0) {
  console.error('usage: node tests/leafdist263.mjs <cx,cz> [...]');
  process.exit(1);
}
// First dark-oak log written into each chunk during that chunk's own pass, and
// the real trunk count (a column with >=5 logs; fallen trees stay at 1-2).
const firstLog = new Map();
const gen = await createOurGenerator(42, {
  spawnChunk: [-2, 0], spawnTie: 'hybrid',
  onPlace: (id, x, y, z, state) => {
    if (nameOf(state) !== 'dark_oak_log') return;
    const k = (x >> 4) + ',' + (z >> 4);
    if (!firstLog.has(k)) firstLog.set(k, { x, y, z });
  },
});

// Best translation of `from` onto `to`: the offset with the largest overlap.
function bestShift(from, to) {
  const set = new Set(to.map((p) => p.join(',')));
  let best = { dx: 0, dy: 0, dz: 0, hit: 0 };
  if (from.length === 0) return { ...best, frac: 0 };
  for (let dy = -6; dy <= 6; dy++) {
    for (let dx = -6; dx <= 6; dx++) {
      for (let dz = -6; dz <= 6; dz++) {
        let hit = 0;
        for (const [x, y, z] of from) if (set.has((x + dx) + ',' + (y + dy) + ',' + (z + dz))) hit++;
        if (hit > best.hit) best = { dx, dy, dz, hit };
      }
    }
  }
  best.frac = best.hit / from.length;
  return best;
}

const totals = { miss: 0, extra: 0, dist: 0, same: 0, logMiss: 0, logExtra: 0, logSame: 0 };
for (const [cx, cz] of targets) {
  firstLog.clear();
  const ours = gen.generateDecoratedChunk(cx, cz);
  const or = orc.get(cx + ',' + cz);
  if (!or) { console.log(`${cx},${cz}: not captured`); continue; }
  const missLeaf = [], extraLeaf = [], missLog = [], extraLog = [];
  const deltas = new Map();
  let sameLeaf = 0, sameLog = 0, persist = 0;
  for (let y = -64; y < 320; y++) {
    for (let z = 0; z < 16; z++) {
      for (let x = 0; x < 16; x++) {
        const oi = x | (z << 4) | ((y + 64) << 8);
        const a = or[(y + 64) >> 4][x | (z << 4) | (((y + 64) & 15) << 8)];
        const b = ours.blocks[oi];
        const an = nameOf(a), bn = nameOf(b);
        if (an === bn) {
          if (an === 'dark_oak_leaves') {
            sameLeaf++;
            const ad = propOf(a, 'distance'), bd = propOf(b, 'distance');
            if (ad !== bd) {
              const k = `${ad}>${bd}`;
              deltas.set(k, (deltas.get(k) || 0) + 1);
            }
            if (propOf(a, 'persistent') !== propOf(b, 'persistent')) persist++;
          } else if (an === 'dark_oak_log') sameLog++;
          continue;
        }
        if (an === 'dark_oak_leaves') missLeaf.push([x, y, z]);
        else if (bn === 'dark_oak_leaves') extraLeaf.push([x, y, z]);
        if (an === 'dark_oak_log') missLog.push([x, y, z]);
        else if (bn === 'dark_oak_log') extraLog.push([x, y, z]);
      }
    }
  }
  const tallColumns = (blocks) => {
    let n = 0;
    for (let x = 0; x < 16; x++) for (let z = 0; z < 16; z++) {
      let c = 0;
      for (let y = -64; y < 320; y++) if (nameOf(blocks(x, y, z)) === 'dark_oak_log') c++;
      if (c >= 5) n++;
    }
    return n;
  };
  const trunksOurs = tallColumns((x, y, z) => ours.blocks[x | (z << 4) | ((y + 64) << 8)]);
  const trunksOracle = tallColumns((x, y, z) => or[(y + 64) >> 4][x | (z << 4) | (((y + 64) & 15) << 8)]);
  const f = firstLog.get(cx + ',' + cz);
  const firstHit = f ? nameOf(or[(f.y + 64) >> 4][(f.x & 15) | ((f.z & 15) << 4) | (((f.y + 64) & 15) << 8)]) === 'dark_oak_log' : null;

  const dist = [...deltas.values()].reduce((s, v) => s + v, 0);
  const topDelta = [...deltas.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3)
    .map(([k, v]) => `${k}:${v}`).join(' ');
  const ls = bestShift(missLeaf, extraLeaf);
  const gs = bestShift(missLog, extraLog);
  totals.miss += missLeaf.length; totals.extra += extraLeaf.length; totals.dist += dist;
  totals.same += sameLeaf; totals.logMiss += missLog.length; totals.logExtra += extraLog.length;
  totals.logSame += sameLog;
  console.log(`${String(cx + ',' + cz).padEnd(6)} leaf miss=${String(missLeaf.length).padStart(4)} extra=${String(extraLeaf.length).padStart(4)} same=${String(sameLeaf).padStart(4)} dist=${String(dist).padStart(4)} [${topDelta}] persist=${persist} | log miss=${String(missLog.length).padStart(3)} extra=${String(extraLog.length).padStart(3)} same=${String(sameLog).padStart(3)} | trunks ${trunksOurs}/${trunksOracle} | first log ${f ? `${f.x},${f.y},${f.z} ${firstHit ? 'ORACLE-LOG' : 'no-log'}` : 'none'} | best leaf shift ${ls.dx},${ls.dy},${ls.dz} (${(ls.frac * 100).toFixed(0)}%) | best log shift ${gs.dx},${gs.dy},${gs.dz} (${(gs.frac * 100).toFixed(0)}%)`);
}
console.log(`TOTAL leaf miss=${totals.miss} extra=${totals.extra} same=${totals.same} dist=${totals.dist} | log miss=${totals.logMiss} extra=${totals.logExtra} same=${totals.logSame}`);
