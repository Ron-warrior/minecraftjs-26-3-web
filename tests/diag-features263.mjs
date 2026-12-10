// Gate: native 26.3 ore decoration against the real jar's seed-42 chunk (0,0).
// Generates a 5x5 chunk neighbourhood (the FEATURES region needs the 3x3
// decoration chunks plus their 3x3 biome neighbourhoods), runs the native
// placement/OreFeature pipeline for chunks -1..1, and compares chunk (0,0).

import fs from 'node:fs';
import path from 'node:path';
import { createGenerator263 } from '../app/js/local/vanilla26/generator263.js';
import { normalizeNoiseSettings } from '../app/js/local/vanilla26/noise-settings.js';
import { initBiomes263 } from '../app/js/world/biomes263.js';
import { initBlocks263, blockForState, isAir263, defaultState263 } from '../app/js/world/blocks263.js';
import { createFeatureContext263, loadBlockTags263, FeatureWorld263, buildFeatureOrder263 } from '../app/js/local/vanilla26/features263.js';

const root = process.cwd() + '/';
const base = path.join(root, 'tests/fixtures/263-data/data/minecraft/worldgen');
const density = new Map(), noise = new Map(), rules = new Map(), conditions = new Map(), carvers = new Map();
const features = new Map(), placed = new Map(), rawTags = new Map();
function walk(dir, map, prefix = '') {
  for (const f of fs.readdirSync(dir)) {
    const q = path.join(dir, f);
    if (fs.statSync(q).isDirectory()) walk(q, map, prefix + f + '/');
    else if (f.endsWith('.json')) map.set('minecraft:' + prefix + f.slice(0, -5), JSON.parse(fs.readFileSync(q, 'utf8')));
  }
}
walk(path.join(base, 'density_function'), density);
walk(path.join(base, 'noise'), noise);
walk(path.join(base, 'material_rule'), rules);
walk(path.join(base, 'material_condition'), conditions);
walk(path.join(base, 'carver'), carvers);
walk(path.join(base, 'feature'), features);
walk(path.join(base, 'placed_feature'), placed);
const tagDir = path.join(root, 'tests/fixtures/263-data/data/minecraft/tags/block');
for (const f of fs.readdirSync(tagDir)) {
  if (!f.endsWith('.json')) continue;
  rawTags.set('minecraft:' + f.slice(0, -5), JSON.parse(fs.readFileSync(path.join(tagDir, f), 'utf8')).values);
}

const blocksJson = JSON.parse(fs.readFileSync(root + 'app/data/mc263-blocks.json', 'utf8'));
initBlocks263(blocksJson);
const blockNames = blocksJson.blocks.map((b) => b.name);
const tags = loadBlockTags263(rawTags, blockNames);

const biomes = JSON.parse(fs.readFileSync(root + 'app/data/mc263-biomes.json', 'utf8'));
initBiomes263(biomes);
const settings = normalizeNoiseSettings(JSON.parse(fs.readFileSync(path.join(base, 'noise_settings/overworld.json'), 'utf8')));
const gen = createGenerator263({
  seed: 42, settings, density, noise, rules, conditions, carvers,
  blocks: blocksJson, biomes,
  biomeParameters: JSON.parse(fs.readFileSync(root + 'tests/fixtures/263-data/biome-parameters.json', 'utf8'))['minecraft:overworld'],
});

const R = 2;
const chunks = new Map();
for (let cz = -R; cz <= R; cz++) {
  for (let cx = -R; cx <= R; cx++) {
    const out = gen.generateChunk(cx, cz);
    chunks.set(cx + ',' + cz, { ...out, cx, cz });
  }
}

const featureOrder = JSON.parse(fs.readFileSync(root + 'tests/fixtures/263-data/feature-order.json', 'utf8'));
const order = featureOrder.steps;
const nativeOrder = buildFeatureOrder263(featureOrder.biomes, featureOrder.biomeFeatures);
let orderMismatch = 0;
for (let s = 0; s < order.length; s++) {
  if (JSON.stringify(order[s]) !== JSON.stringify(nativeOrder[s] || [])) orderMismatch++;
}
if (process.env.ORDER) console.log('order mismatch steps:', orderMismatch, order.map((s) => s.length), nativeOrder.map((s) => s.length));

const stateFor = (name) => defaultState263(String(name).replace(/^minecraft:/, ''));
const pre = chunks.get('0,0').blocks.slice();
const placed305 = new Map();
const ctx = createFeatureContext263({
  seed: 42, order, biomeFeatures: featureOrder.biomeFeatures, features, placed, tags,
  stateFor, minY: -64, height: 384, seaLevel: 63, blocks: blocksJson,
  stats: globalThis.__fstats = {},
  onOrigin: (id, x, y, z, decor) => { if (decor[0] === 0 && decor[1] === 0) console.log('ORIGIN', id, x, y, z, 'biome', ctx0.world.biomeAt(x, y, z)); },
  onPlace: (id, x, y, z, st, prev, decor) => {
    if (x >= 0 && x < 16 && z >= 0 && z < 16) {
      const k = (x & 15) + ((z & 15) << 4) + ((y + 64) << 8);
      placed305.set(k, id.replace('minecraft:', ''));
    }
    const dk = 'decor' + decor;
    globalThis.__fstats[dk] = (globalThis.__fstats[dk] || 0) + 1;
  },
});
const world = new FeatureWorld263({ chunks, minY: -64, height: 384, tags, biomeZoomSeed: ctx.biomeZoomSeed });
const ctx0 = { world };
for (const [x,y,z] of [[1,-28,7],[7,-61,5]]) {
  const b = world.biomeAt(x,y,z);
  console.log('BIOME', x,y,z,b, 'has tuff step6', (featureOrder.biomeFeatures[b]||[])[6]?.includes('minecraft:ore_tuff'));
}
const decorated = [];
for (let cz = -1; cz <= 1; cz++) for (let cx = -1; cx <= 1; cx++) decorated.push([cx, cz]);
const t0 = Date.now();
ctx.applyDecorations(world, decorated);
const ms = Date.now() - t0;

// Decode oracle chunk (0,0).
const bin = fs.readFileSync(root + 'tests/fixtures/263-oracle-seed42.bin');
let o = 12, oracle;
for (let ci = 0; ci < bin.readUInt32LE(8); ci++) {
  const x = bin.readInt32LE(o); o += 4;
  const z = bin.readInt32LE(o); o += 4;
  const secs = [];
  for (let k = 0; k < 24; k++) {
    o += 4;
    const blocks = new Uint16Array(4096);
    for (let j = 0; j < 4096; j++, o += 2) blocks[j] = bin.readUInt16LE(o);
    const bio = new Uint8Array(64);
    bio.set(bin.subarray(o, o + 64)); o += 64;
    secs.push({ blocks, bio });
  }
  if (x === 0 && z === 0) oracle = secs;
}
const center = chunks.get('0,0');
let same = 0, mask = 0, total = 0;
const diffs = new Map();
const nameOf = (s) => blockForState(s)?.name || String(s);
for (let sy = 0; sy < 24; sy++) {
  for (let i = 0; i < 4096; i++) {
    const a = oracle[sy].blocks[i];
    const b = center.blocks[(i & 0xff) | (((sy << 4) + (i >> 8)) << 8)];
    if (a === b) same++;
    else if (process.env.STATS) {
      const k = nameOf(a) + ' -> ' + nameOf(b);
      diffs.set(k, (diffs.get(k) || 0) + 1);
    }
    if ((!isAir263(a)) === (!isAir263(b))) mask++;
    total++;
  }
}
const exact = same / total, maskPct = mask / total;
console.log(JSON.stringify({ total, exact: +exact.toFixed(4), mask: +maskPct.toFixed(4), ms, orderMismatch }));
{
  const preName = (k) => nameOf(pre[k]);
  const postName = (k) => nameOf(center.blocks[k]);
  const oraName = (k) => { const y = k >> 8; return nameOf(oracle[y >> 4].blocks[(k & 255) + ((y & 15) << 8)]); };
  const types = ['tuff','clay','granite','diorite','andesite','gravel','dirt','coal_ore','iron_ore','copper_ore','diamond_ore','redstone_ore','lapis_ore','gold_ore','stone'];
  const rows = [];
  for (const t of types) {
    let exp = 0, got = 0, hit = 0, gotWrong = 0, feat = 0;
    for (let k = 0; k < 98304; k++) {
      const o = oraName(k), p = preName(k), q = postName(k);
      if (o === t && p !== t) exp++;
      if (q === t) got++;
      if (o === t && p !== t && q === t) hit++;
      if (q === t && o !== t) gotWrong++;
      if (placed305.get(k) && t === 'x') feat++;
    }
    rows.push([t, { exp, got, hit, gotWrong }]);
  }
  console.log(rows.map(([t, v]) => t + ' ' + JSON.stringify(v)).join('\n'));
  const comps = (mode) => {
    const name = (x,y,z) => {
      if (mode === 'pre') return nameOf(pre[x + z*16 + (y+64)*256]);
      if (mode === 'post') return nameOf(center.blocks[x + z*16 + (y+64)*256]);
      const yy = y + 64;
      return nameOf(oracle[yy >> 4].blocks[(x + z*16) + ((yy & 15) << 8)]);
    };
    const seen = new Uint8Array(98304); const out = [];
    for (let y = -64; y < 320; y++) for (let z = 0; z < 16; z++) for (let x = 0; x < 16; x++) {
      const k = x + z*16 + (y+64)*256;
      if (seen[k] || name(x,y,z) !== 'tuff') continue;
      const st = [[x,y,z]]; seen[k] = 1; let n=0,sx=0,sy=0,sz=0,minx=99,maxx=-1,minz=99,maxz=-1;
      while (st.length) {
        const [a,b,c] = st.pop(); n++; sx+=a; sy+=b; sz+=c;
        minx=Math.min(minx,a); maxx=Math.max(maxx,a); minz=Math.min(minz,c); maxz=Math.max(maxz,c);
        for (const [dx,dy,dz] of [[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]]) {
          const nx=a+dx, ny=b+dy, nz=c+dz;
          if (nx<0||nx>15||nz<0||nz>15||ny<-64||ny>=320) continue;
          const kk = nx + nz*16 + (ny+64)*256;
          if (seen[kk] || name(nx,ny,nz) !== 'tuff') continue;
          seen[kk]=1; st.push([nx,ny,nz]);
        }
      }
      if (n >= 15) out.push({n, c:[+(sx/n).toFixed(1), +(sy/n).toFixed(1), +(sz/n).toFixed(1)], bbox:[minx,maxx,minz,maxz]});
    }
    return out.sort((a,b)=>b.n-a.n);
  };
  for (const mode of ['oracle','pre','post']) {
    const cs = comps(mode);
    console.log(mode, 'tuff components', cs.length, cs.slice(0,10).map(c=>c.n+'@'+c.c.join(',')+' bbox'+c.bbox.join('/')).join(' '));
  }
  {
    const miss = new Map(), hitp = new Map();
    for (let y=-64;y<320;y++)for(let z=0;z<16;z++)for(let x=0;x<16;x++){
      const yy=y+64; const k=x+z*16+yy*256;
      const o=nameOf(oracle[yy>>4].blocks[(x+z*16)+((yy&15)<<8)]);
      if(o!=='tuff')continue;
      const pn=nameOf(pre[k]), qn=nameOf(center.blocks[k]);
      if(qn==='tuff')continue;
      miss.set(pn+'|'+qn,(miss.get(pn+'|'+qn)||0)+1);
    }
    console.log('oracle tuff not placed by us (pre|post):',[...miss].sort((a,b)=>b[1]-a[1]).slice(0,12).map(([k,v])=>k+'='+v).join(' '));
  }
  { const h=new Array(24).fill(0); for(let y=-64;y<320;y++)for(let z=0;z<16;z++)for(let x=0;x<16;x++){if(nameOf(center.blocks[x+z*16+(y+64)*256])==='tuff')h[(y+64)>>4]++;} console.log('post tuff by section',h.join(',')); }
  const byFeat = new Map();
  for (const id of placed305.values()) byFeat.set(id, (byFeat.get(id) || 0) + 1);
  console.log('feature blocks in chunk:', [...byFeat].map(([k, v]) => k + '=' + v).join(' '));
  console.log('stats', JSON.stringify(globalThis.__fstats));
}
if (process.env.STATS) console.log([...diffs].sort((a, b) => b[1] - a[1]).slice(0, 30));
if (process.env.GATE) {
  const failed = [];
  if (exact < 0.9385) failed.push('exact regressed ' + exact);
  if (maskPct < 0.9964) failed.push('mask regressed ' + maskPct);
  if (failed.length) { console.log(failed); process.exit(1); }
}
