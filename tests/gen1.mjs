import fs from 'node:fs';import path from 'node:path';
import { loadDensityContext263 } from '../app/js/local/vanilla26/density263.js';
import { BiomeSource263 } from '../app/js/local/vanilla26/biomesource263.js';
import { normalizeNoiseSettings } from '../app/js/local/vanilla26/noise-settings.js';
import { initBiomes263, getBiome263ByName } from '../app/js/world/biomes263.js';
import { initBlocks263, defaultState263, isAir263, blockForState } from '../app/js/world/blocks263.js';
import { Aquifer263 } from '../app/js/local/vanilla26/aquifer263.js';
const root=new URL('../', import.meta.url).pathname;const base=root+'tests/fixtures/263-data/data/minecraft/worldgen';
const density=new Map(),noise=new Map();function walk(d,m,p=''){for(const f of fs.readdirSync(d)){const q=path.join(d,f);if(fs.statSync(q).isDirectory())walk(q,m,p+f+'/');else if(f.endsWith('.json'))m.set('minecraft:'+p+f.slice(0,-5),JSON.parse(fs.readFileSync(q,'utf8')));}}
walk(path.join(base,'density_function'),density);walk(path.join(base,'noise'),noise);
initBiomes263(JSON.parse(fs.readFileSync(root+'app/data/mc263-biomes.json','utf8')));
initBlocks263(JSON.parse(fs.readFileSync(root+'app/data/mc263-blocks.json','utf8')));
const settings=normalizeNoiseSettings(JSON.parse(fs.readFileSync(path.join(base,'noise_settings/overworld.json'),'utf8')));
const ctx=loadDensityContext263({seed:42,density,noise});ctx.epoch=0;
const params=JSON.parse(fs.readFileSync(root+'tests/fixtures/263-data/biome-parameters.json','utf8'))['minecraft:overworld'];
const bs=new BiomeSource263(params);
const STONE=defaultState263('stone'),DEEPSLATE=defaultState263('deepslate'),WATER=defaultState263('water'),AIR=defaultState263('air'),LAVA=defaultState263('lava');
const minY=settings.noise.minY,height=settings.noise.height,sea=settings.seaLevel;
const bin=fs.readFileSync(root+'tests/fixtures/263-oracle-seed42.bin');let o=12,secs;for(let ci=0;ci<bin.readUInt32LE(8);ci++){const x=bin.readInt32LE(o);o+=4;const z=bin.readInt32LE(o);o+=4;const s=[];for(let k=0;k<24;k++){o+=4;const blocks=new Uint16Array(4096);for(let j=0;j<4096;j++,o+=2)blocks[j]=bin.readUInt16LE(o);const bio=new Uint8Array(64);bio.set(bin.subarray(o,o+64));o+=64;s.push({blocks,bio});}if(x===0&&z===0)secs=s;}
const cx=0,cz=0;const t0=Date.now();ctx.epoch++;
const aq=new Aquifer263({ctx,config:settings.aquifers,minY,height,seaLevel:sea,states:{air:AIR,water:WATER,lava:LAVA},seed:42});
const out=[];let solids=0,fluids=0,aqWater=0;
for(let sy=0;sy<24;sy++){
 const blocks=new Uint16Array(4096);const bio=new Uint8Array(64);
 for(let qy=0;qy<4;qy++)for(let qz=0;qz<4;qz++)for(let qx=0;qx<4;qx++){
  const wx=cx*16+qx*4,wy=minY+sy*16+qy*4,wz=cz*16+qz*4;
  const name=bs.find({temperature:ctx.sample('minecraft:overworld/temperature',wx,wy,wz),humidity:ctx.sample('minecraft:overworld/vegetation',wx,wy,wz),continentalness:ctx.sample('minecraft:overworld/continents',wx,wy,wz),erosion:ctx.sample('minecraft:overworld/erosion',wx,wy,wz),depth:ctx.sample('minecraft:overworld/depth',wx,wy,wz),weirdness:ctx.sample('minecraft:overworld/ridges',wx,wy,wz)});
  bio[(qy<<4)|(qz<<2)|qx]=getBiome263ByName(name).id;
 }
 for(let ly=0;ly<16;ly++)for(let lz=0;lz<16;lz++)for(let lx=0;lx<16;lx++){
  const wx=cx*16+lx,y=minY+sy*16+ly,wz=cz*16+lz;
  const d=ctx.sample('minecraft:overworld/final_density',wx,y,wz);
  let s;
  if(d>0){s=y<0?DEEPSLATE:STONE;solids++;}
  else {const a=aq.computeSubstance(wx,y,wz,d); if(a!==null&&a!==AIR){s=a;fluids++;if(a===WATER)aqWater++;} else if(y<=sea){s=WATER;fluids++;aqWater++;} else s=AIR;}
  blocks[(ly<<8)|(lz<<4)|lx]=s;
 }
 out.push({blocks,bio});
}
let same=0,total=0,maskSame=0,biomeSame=0,actualSolid=0,ourSolid=0;
for(let sy=0;sy<24;sy++){for(let i=0;i<4096;i++){const a=secs[sy].blocks[i],b=out[sy].blocks[i];if(a===b)same++;if((!isAir263(a))===(!isAir263(b)))maskSame++;if(!isAir263(a))actualSolid++;if(!isAir263(b))ourSolid++;total++;}for(let i=0;i<64;i++)if(secs[sy].bio[i]===out[sy].bio[i])biomeSame++;}
const confusions=new Map();
for(let sy=0;sy<24;sy++)for(let i=0;i<4096;i++){const a=secs[sy].blocks[i],b=out[sy].blocks[i];const an=blockForState(a)?.name||a,bn=blockForState(b)?.name||b;if(an!==bn){const k=an+' -> '+bn;confusions.set(k,(confusions.get(k)||0)+1);}}
console.log([...confusions].sort((a,b)=>b[1]-a[1]).slice(0,18));
let on=0,an=0,inter=0;for(let sy=0;sy<24;sy++)for(let i=0;i<4096;i++){const na=!isAir263(out[sy].blocks[i]),aa=!isAir263(secs[sy].blocks[i]);if(na)on++;if(aa)an++;if(na&&aa)inter++;}
console.log({on,an,inter,union:on+an-inter,aqWater,ourFluids:fluids});
console.log({ms:Date.now()-t0,exact:same,total,exactPct:(same/total).toFixed(4),maskPct:(maskSame/total).toFixed(4),biomePct:(biomeSame/(24*64)).toFixed(4),actualSolid,ourSolid});
