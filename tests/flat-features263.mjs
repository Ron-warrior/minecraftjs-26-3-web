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

if (process.env.FLAT) {
  for (const c of chunks.values()) c.blocks.fill(defaultState263('deepslate'));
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
const ctx = createFeatureContext263({
  seed: 42, order, biomeFeatures: featureOrder.biomeFeatures, features, placed, tags,
  stateFor, minY: -64, height: 384, seaLevel: 63, blocks: blocksJson,
});
const world = new FeatureWorld263({ chunks, minY: -64, height: 384, tags, biomeZoomSeed: ctx.biomeZoomSeed });
const decorated = [];
const DR = +(process.env.DECOR_RADIUS || 1);
for (let cz = -DR; cz <= DR; cz++) for (let cx = -DR; cx <= DR; cx++) decorated.push([cx, cz]);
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
  // Oracle tuff positions vs flat-world result: coverage test for the misses.
  let oc=0, flat=0, preDeep=0;
  for (let y=-64;y<320;y++) for (let z=0;z<16;z++) for (let x=0;x<16;x++) {
    const yy=y+64, k=x+z*16+yy*256;
    const on=nameOf(oracle[yy>>4].blocks[(x+z*16)+((yy&15)<<8)]);
    if(on!=='tuff')continue;
    oc++;
    if(nameOf(center.blocks[k])==='tuff')flat++;
    if(process.env.STATS && nameOf(pre[k])==='deepslate')preDeep++;
  }
  console.log('flat coverage of oracle tuff', flat, '/', oc, 'preDeep', preDeep);
  { const h=new Array(24).fill(0); for(let y=-64;y<320;y++)for(let z=0;z<16;z++)for(let x=0;x<16;x++){if(nameOf(center.blocks[x+z*16+(y+64)*256])==='tuff')h[(y+64)>>4]++;} console.log('flat tuff by section',h.join(',')); }
  const comps = (get) => {
    const seen = new Uint8Array(98304); const out = [];
    for (let y=-64;y<320;y++) for (let z=0;z<16;z++) for (let x=0;x<16;x++) {
      const k=x+z*16+(y+64)*256; if (seen[k]||!get(x,y,z)) continue;
      const st=[[x,y,z]]; seen[k]=1; let n=0,sx=0,sy=0,sz=0;
      while(st.length){const [a,b,c]=st.pop();n++;sx+=a;sy+=b;sz+=c;
        for(const [dx,dy,dz] of [[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]]){const nx=a+dx,ny=b+dy,nz=c+dz;if(nx<0||nx>15||nz<0||nz>15||ny<-64||ny>=320)continue;const kk=nx+nz*16+(ny+64)*256;if(seen[kk]||!get(nx,ny,nz))continue;seen[kk]=1;st.push([nx,ny,nz]);}}
      if(n>=15)out.push({n,c:[+(sx/n).toFixed(1),+(sy/n).toFixed(1),+(sz/n).toFixed(1)]});
    } return out.sort((a,b)=>b.n-a.n);
  };
  const flatC = comps((x,y,z)=>nameOf(center.blocks[x+z*16+(y+64)*256])==='tuff');
  const oraC = comps((x,y,z)=>{const yy=y+64;return nameOf(oracle[yy>>4].blocks[(x+z*16)+((yy&15)<<8)])==='tuff';});
  console.log('flat comps', flatC.length, flatC.slice(0,10).map(c=>c.n+'@'+c.c.join(',')).join(' '));
  console.log('oracle comps', oraC.length, oraC.slice(0,10).map(c=>c.n+'@'+c.c.join(',')).join(' '));
}
if (process.env.STATS) console.log([...diffs].sort((a, b) => b[1] - a[1]).slice(0, 30));
if (process.env.GATE) {
  const failed = [];
  if (exact < 0.9385) failed.push('exact regressed ' + exact);
  if (maskPct < 0.9964) failed.push('mask regressed ' + maskPct);
  if (failed.length) { console.log(failed); process.exit(1); }
}
