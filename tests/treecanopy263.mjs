// tests/treecanopy263.mjs — jar vs port, one dark oak placed into a
// pre-filled canopy.
//
// treecmp263.mjs only proves the tree on a flat, empty world, which never
// exercises the leaf-distance pass or the foliage/trunk writers against
// existing leaves. In a dense dark forest most trees grow into a canopy that
// neighbouring trees already filled, so a difference there is either
//   - shape: the tree's own writes differ even with something around it, or
//   - clipping/prior-state: the tree writes into (or skips) existing leaves
//     differently.
// This probe isolates both: same seed/origin/world on the real jar
// (TreeProbeCanopy.java) and on the port, with a solid dark_oak_leaves slab
// pre-filled around the origin, and reports the state diff and the write-set
// diff separately.
//
// Usage:
//   node tests/treecanopy263.mjs <seed> <x> <y> <z> <y0> <y1> <r> [leafDistance] [persistent] [--detail]
//   node tests/treecanopy263.mjs --matrix [--detail]
// y1 < y0 = no canopy (control).
// leafDistance defaults to 7 — the foliage provider's own state, so foliage
// written over the canopy leaves the final state unchanged and only the
// write-set diff can see it. Pass 1 to make foliage writes visible.

import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { initBlocks263, defaultState263, blockForState, stateWith263 } from '../app/js/world/blocks263.js';
import { makeStandaloneTree263, loadBlockTags263 } from '../app/js/local/vanilla26/features263.js';
import { WorldgenRandom263 } from '../app/js/local/vanilla26/random.js';

initBlocks263(JSON.parse(fs.readFileSync('app/data/mc263-blocks.json', 'utf8')));

const FEATURE_FILE = 'tests/fixtures/263-data/data/minecraft/worldgen/feature/dark_oak.json';
const DATA = 'tests/fixtures/263-data/data/minecraft';

// ---- shared world model -------------------------------------------------
const STONE = defaultState263('stone');
const GRASS = defaultState263('grass_block');
const AIR = defaultState263('air');
const makeLeaf = (distance, persistent) => stateWith263('dark_oak_leaves', {
  distance: String(distance), persistent: persistent ? 'true' : 'false', waterlogged: 'false',
});

const providers = new Map();
{
  const dir = `${DATA}/worldgen/block_state_provider`;
  for (const f of fs.readdirSync(dir).filter((f) => f.endsWith('.json'))) {
    providers.set('minecraft:' + f.replace(/\.json$/, ''), JSON.parse(fs.readFileSync(dir + '/' + f, 'utf8')));
  }
}

const rawTags = new Map();
{
  const dir = `${DATA}/tags/block`;
  for (const f of fs.readdirSync(dir).filter((f) => f.endsWith('.json'))) {
    const j = JSON.parse(fs.readFileSync(dir + '/' + f, 'utf8'));
    rawTags.set('minecraft:' + f.replace(/\.json$/, ''), j.values || []);
  }
}
const allNames = new Set(['dark_oak_leaves']);
for (const r of rawTags.values()) for (const v of r) if (v.startsWith('minecraft:')) allNames.add(v.slice(10));
const TAGS = loadBlockTags263(rawTags, Array.from(allNames));

function groundAt(y) {
  if (y < 64) return STONE;
  if (y === 64) return GRASS;
  return AIR;
}

function inCanopy(x, y, z, ox, oy, oz, y0, y1, r) {
  if (y1 < y0) return false;
  if (y <= 64) return false;
  return y >= y0 && y <= y1 && Math.abs(x - ox) <= r && Math.abs(z - oz) <= r;
}

function applyPrefill(map, leaf, ox, oy, oz, y0, y1, r) {
  for (let dx = -r; dx <= r && y1 >= y0; dx++) {
    for (let dz = -r; dz <= r; dz++) {
      for (let y = y0; y <= y1; y++) {
        if (y <= 64) continue;
        map.set(ox + dx + ',' + y + ',' + (oz + dz), leaf);
      }
    }
  }
}

// ---- jar side -----------------------------------------------------------
const MCLIBS = fs.readdirSync('external/mclibs').filter((f) => f.endsWith('.jar'))
  .map((f) => 'external/mclibs/' + f);
const SERVER_JAR = fs.existsSync('/tmp/srvjar/META-INF/versions/26.3/server-26.3.jar')
  ? '/tmp/srvjar/META-INF/versions/26.3/server-26.3.jar'
  : 'external/remote/MINECRAFT/26.3/26.3.jar';
const CP = [SERVER_JAR, ...MCLIBS, '/tmp/probe'].join(':');
const JAVA = 'external/jdk25/bin/java';
const JAVAC = 'external/jdk25/bin/javac';

function ensureCompiled() {
  if (fs.existsSync('/tmp/probe/TreeProbeCanopy.class')) return;
  execFileSync(JAVAC, ['-cp', CP, '-d', '/tmp/probe',
    'tests/fixtures/java-oracle/TagBinder.java',
    'tests/fixtures/java-oracle/TreeProbeCanopy.java'], { stdio: ['ignore', 'ignore', 'inherit'] });
}

function runJar(seed, ox, oy, oz, y0, y1, r, leafDistance, persistent) {
  ensureCompiled();
  const out = execFileSync(JAVA, ['-cp', CP, 'TreeProbeCanopy', FEATURE_FILE, String(seed),
    String(ox), String(oy), String(oz), String(y0), String(y1), String(r),
    String(leafDistance), String(persistent)],
  { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  const lines = out.split('\n').filter((l) => l.includes('[STDOUT]: '))
    .map((l) => l.slice(l.indexOf('[STDOUT]: ') + 10));
  const leafLine = lines.find((l) => l.startsWith('leafId='));
  const head = lines.find((l) => l.startsWith('ok='));
  const map = new Map();
  const written = new Set();
  for (const l of lines) {
    const m = /^(-?\d+),(-?\d+),(-?\d+)=(\d+)$/.exec(l);
    if (m) { map.set(`${m[1]},${m[2]},${m[3]}`, Number(m[4])); continue; }
    const w = /^W (-?\d+),(-?\d+),(-?\d+)$/.exec(l);
    if (w) written.add(`${w[1]},${w[2]},${w[3]}`);
  }
  const draws = Number((/draws=(\d+)/.exec(head) || [])[1]);
  return { map, written, draws, ok: head.includes('ok=true'), leafId: Number(leafLine.split('=')[1]) };
}

// ---- port side ----------------------------------------------------------
const config = JSON.parse(fs.readFileSync(FEATURE_FILE, 'utf8'));

function runPort(seed, ox, oy, oz, y0, y1, r, leafDistance, persistent) {
  const map = new Map();
  const written = new Set();
  let writes = 0;
  const world = {
    minY: -64, height: 384, tags: TAGS, providers,
    stateAt(x, y, z) {
      const v = map.get(x + ',' + y + ',' + z);
      return v !== undefined ? v : groundAt(y);
    },
    setState(x, y, z, st) { writes++; written.add(x + ',' + y + ',' + z); map.set(x + ',' + y + ',' + z, st); },
    heightAt() { return 65; },
  };
  applyPrefill(map, makeLeaf(leafDistance, persistent), ox, oy, oz, y0, y1, r);
  const rng = new WorldgenRandom263(seed);
  rng.trackDraws = true;
  const { feature } = makeStandaloneTree263(config);
  const ok = feature.place({ world }, rng, { x: ox, y: oy, z: oz });
  return { map, written, writes, draws: rng.draws || 0, ok };
}

// ---- comparison ---------------------------------------------------------
const isLeafName = (id) => {
  const b = blockForState(id);
  return !!b && b.name.includes('leaves');
};

function runOne(seed, ox, oy, oz, y0, y1, r, leafDistance, persistent, detail) {
  const leaf = makeLeaf(leafDistance, persistent);
  const jar = runJar(seed, ox, oy, oz, y0, y1, r, leafDistance, persistent);
  const port = runPort(seed, ox, oy, oz, y0, y1, r, leafDistance, persistent);
  if (jar.leafId !== leaf) {
    return { error: `prefill leafId mismatch: jar=${jar.leafId} port=${leaf}` };
  }
  const cellPrefill = (k) => {
    const [x, y, z] = k.split(',').map(Number);
    return inCanopy(x, y, z, ox, oy, oz, y0, y1, r) ? leaf : groundAt(y);
  };
  const diffs = [];
  for (const k of new Set([...jar.map.keys(), ...port.map.keys()])) {
    const pre = cellPrefill(k);
    const j = jar.map.has(k) ? jar.map.get(k) : pre;
    const p = port.map.has(k) ? port.map.get(k) : pre;
    if (j === p) continue;
    let cls;
    if (isLeafName(j) && isLeafName(p)) cls = 'leaf-state';
    else if (p === pre) cls = 'jar-only';
    else if (j === pre) cls = 'port-extra';
    else cls = 'both-differ';
    diffs.push({ k, jar: j, port: p, pre, cls });
  }
  const byClass = {};
  for (const d of diffs) byClass[d.cls] = (byClass[d.cls] || 0) + 1;

  // Write-set comparison: catches foliage written over an identical pre-filled
  // leaf (final state unchanged, but the tree did touch the cell).
  const writeDiffs = [];
  for (const k of new Set([...jar.written, ...port.written])) {
    const jw = jar.written.has(k), pw = port.written.has(k);
    if (jw !== pw) writeDiffs.push({ k, side: jw ? 'jar-only' : 'port-only', pre: cellPrefill(k) });
  }
  const wClass = {};
  for (const w of writeDiffs) wClass[w.side] = (wClass[w.side] || 0) + 1;

  const cfg = `y${y0}..${y1} r${r} leaf${leafDistance}${persistent ? 'p' : ''}`;
  const line = `seed=${seed} ${cfg} | jar ok=${jar.ok} draws=${jar.draws} writes=${jar.written.size}`
    + ` | port ok=${port.ok} draws=${port.draws} writes=${port.written.size}`
    + ` | stateDiff=${diffs.length} ${JSON.stringify(byClass)} | writeDiff=${writeDiffs.length} ${JSON.stringify(wClass)}`;
  if (!detail || (!diffs.length && !writeDiffs.length)) return { line, extra: '' };
  const ex = [
    ...diffs.slice(0, 10).map((d) => `    state ${d.k} pre=${d.pre} jar=${d.jar} port=${d.port} [${d.cls}]`),
    ...writeDiffs.slice(0, 10).map((w) => `    write ${w.k} pre=${w.pre} [${w.side}]`),
  ];
  return { line, extra: ex.join('\n') };
}

// ---- main ---------------------------------------------------------------
const argv = process.argv.slice(2);
const detail = argv.includes('--detail');
let runs;
if (argv.includes('--matrix')) {
  const configs = [
    [1, 0, 8, 7, false],    // control: flat world, no canopy
    [70, 76, 8, 1, false],  // canopy whose state differs from the foliage provider
    [70, 76, 8, 7, false],  // canopy exactly as the tree would write it
    [70, 76, 8, 7, true],   // persistent canopy: tryPlaceLeaf must refuse to write
    [66, 76, 8, 1, false],  // canopy envelops the trunk path
    [70, 76, 12, 1, false], // wider canopy
  ];
  runs = [];
  for (const seed of [12345, 42, 987654321]) {
    for (const [y0, y1, r, dist, persistent] of configs) runs.push([seed, 3, 65, -2, y0, y1, r, dist, persistent]);
  }
} else {
  const nums = argv.filter((a) => a !== '--detail').map(Number);
  runs = [[nums[0], nums[1], nums[2], nums[3], nums[4], nums[5], nums[6],
    nums[7] || 7, String(nums[8]) === '1']];
}

let failed = 0;
for (const [seed, ox, oy, oz, y0, y1, r, dist, persistent] of runs) {
  const res = runOne(seed, ox, oy, oz, y0, y1, r, dist, persistent, detail);
  if (res.error) { console.log('ERROR ' + res.error); failed++; continue; }
  console.log(res.line);
  if (res.extra) console.log(res.extra);
  if (!res.line.includes('stateDiff=0 {') || !res.line.includes('writeDiff=0 {')) failed++;
}
process.exit(failed ? 1 : 0);
