import fs from 'node:fs';import path from 'node:path';
import { loadDensityContext263 } from '../app/js/local/vanilla26/density263.js';
import { BiomeSource263 } from '../app/js/local/vanilla26/biomesource263.js';
import { normalizeNoiseSettings } from '../app/js/local/vanilla26/noise-settings.js';
import { initBiomes263, getBiome263ByName } from '../app/js/world/biomes263.js';
import { initBlocks263, defaultState263, isAir263, blockForState } from '../app/js/world/blocks263.js';
import { Aquifer263 } from '../app/js/local/vanilla26/aquifer263.js';
import { MaterialContext263 } from '../app/js/local/vanilla26/material263.js';
const root=new URL('../', import.meta.url).pathname;const base=root+'tests/fixtures/263-data/data/minecraft/worldgen';
const density=new Map(),noise=new Map(),rules=new Map(),conditions=new Map();
function walk(d,m,p=''){for(const f of fs.readdirSync(d)){const q=path.join(d,f);if(fs.statSync(q).isDirectory())walk(q,m,p+f+'/');else if(f.endsWith('.json'))m.set('minecraft:'+p+f.slice(0,-5),JSON.parse(fs.readFileSync(q,'utf8')));}}
walk(path.join(base,'density_function'),density);walk(path.join(base,'noise'),noise);
walk(path.join(base,'material_rule'),rules);walk(path.join(base,'material_condition'),conditions);
initBiomes263(JSON.parse(fs.readFileSync(root+'app/data/mc263-biomes.json','utf8')));
initBlocks263(JSON.parse(fs.readFileSync(root+'app/data/mc263-blocks.json','utf8')));
const settings=normalizeNoiseSettings(JSON.parse(fs.readFileSync(path.join(base,'noise_settings/overworld.json'),'utf8')));
const ctx=loadDensityContext263({seed:42,density,noise});ctx.epoch=0;
const params=JSON.parse(fs.readFileSync(root+'tests/fixtures/263-data/biome-parameters.json','utf8'))['minecraft:overworld'];
const bs=new BiomeSource263(params);
const STONE=defaultState263('stone'),WATER=defaultState263('water'),AIR=defaultState263('air'),LAVA=defaultState263('lava');
const minY=settings.noise.minY,height=settings.noise.height,sea=settings.seaLevel;
const bin=fs.readFileSync(root+'tests/fixtures/263-oracle-seed42.bin');let o=12,secs;for(let ci=0;ci<bin.readUInt32LE(8);ci++){const x=bin.readInt32LE(o);o+=4;const z=bin.readInt32LE(o);o+=4;const s=[];for(let k=0;k<24;k++){o+=4;const blocks=new Uint16Array(4096);for(let j=0;j<4096;j++,o+=2)blocks[j]=bin.readUInt16LE(o);const bio=new Uint8Array(64);bio.set(bin.subarray(o,o+64));o+=64;s.push({blocks,bio});}if(x===0&&z===0)secs=s;}
const cx=0,cz=0;const t0=Date.now();ctx.epoch++;
const aq=new Aquifer263({ctx,config:settings.aquifers,minY,height,seaLevel:sea,states:{air:AIR,water:WATER,lava:LAVA}});
const stateFor=(n)=>defaultState263(n.replace('minecraft:',''));
const mat=new MaterialContext263({ctx,rules,conditions,stateFor,surfaceLevel:(x,z)=>aq.surfaceLevel(x,z),biomeAt:(x,y,z)=>{const name=bs.find({temperature:ctx.sample('minecraft:overworld/temperature',x,y,z),humidity:ctx.sample('minecraft:overworld/vegetation',x,y,z),continentalness:ctx.sample('minecraft:overworld/continents',x,y,z),erosion:ctx.sample('minecraft:overworld/erosion',x,y,z),depth:ctx.sample('minecraft:overworld/depth',x,y,z),weirdness:ctx.sample('minecraft:overworld/ridges',x,y,z)});return name;},minY,height,seaLevel:sea});
const out=[];let aqWater=0;
for(let sy=0;sy<24;sy++){
 const blocks=new Uint16Array(4096);const bio=new Uint8Array(64);
 for(let qy=0;qy<4;qy++)for(let qz=0;qz<4;qz++)for(let qx=0;qx<4;qx++){
  const wx=cx*16+qx*4,wy=minY+sy*16+qy*4,wz=cz*16+qz*4;
  const name=bs.find({temperature:ctx.sample('minecraft:overworld/temperature',wx,wy,wz),humidity:ctx.sample('minecraft:overworld/vegetation',wx,wy,wz),continentalness:ctx.sample('minecraft:overworld/continents',wx,wy,wz),erosion:ctx.sample('minecraft:overworld/erosion',wx,wy,wz),depth:ctx.sample('minecraft:overworld/depth',wx,wy,wz),weirdness:ctx.sample('minecraft:overworld/ridges',wx,wy,wz)});
  bio[(qy<<4)|(qz<<2)|qx]=getBiome263ByName(name).id;
 }
 // base columns
 const cols=[];const tops=new Map();
 for(let lz=0;lz<16;lz++)for(let lx=0;lx<16;lx++){
   const x=cx*16+lx,z=cz*16+lz;const col=new Uint16Array(height);
   for(let i=0;i<height;i++){const y=minY+i;const d=ctx.sample('minecraft:overworld/final_density',x,y,z);let st;
     if(d>0)st=STONE;
     else{const a=aq.computeSubstance(x,y,z,d); if(a!==null&&a!==AIR){st=a;if(a===WATER)aqWater++;} else if(y<sea){st=WATER;aqWater++;} else st=AIR;}
     col[i]=st;
   }
   let top=height-1;while(top>=0&&col[top]===AIR)top--;tops.set(lx+','+lz,top);
   cols.push({x,z,col});
 }
 mat.topMap=tops;
 for(const {x,z,col} of cols) mat.applyColumn(x,z,col,{air:AIR,water:WATER,isAir:isAir263,isFluid:(s)=>s===WATER||s===LAVA});
 for(const {x,z,col} of cols){const lx=x&15,lz=z&15;for(let i=0;i<height;i++){const syy=Math.floor(i/16);if(syy!==sy)continue;const ly=i%16;blocks[(ly<<8)|(lz<<4)|lx]=col[i];}}
 out.push({blocks,bio});
}
let same=0,total=0,maskSame=0,biomeSame=0,actualSolid=0,ourSolid=0;
for(let sy=0;sy<24;sy++){for(let i=0;i<4096;i++){const a=secs[sy].blocks[i],b=out[sy].blocks[i];if(a===b)same++;if((!isAir263(a))===(!isAir263(b)))maskSame++;if(!isAir263(a))actualSolid++;if(!isAir263(b))ourSolid++;total++;}for(let i=0;i<64;i++)if(secs[sy].bio[i]===out[sy].bio[i])biomeSame++;}
const confusions=new Map();const samples=new Map();
for(let sy=0;sy<24;sy++)for(let i=0;i<4096;i++){const a=secs[sy].blocks[i],b=out[sy].blocks[i];const an=blockForState(a)?.name||a,bn=blockForState(b)?.name||b;if(an!==bn){const k=an+' -> '+bn;confusions.set(k,(confusions.get(k)||0)+1);const arr=samples.get(k)||[];if(arr.length<4){const lx=i&15,lz=(i>>4)&15,ly=i>>8;arr.push({x:lx,y:minY+sy*16+ly,z:lz,top:mat.topMap.get(lx+','+lz),sd:mat.surfaceDepthAt(lx,lz),ms:mat.minSurfaceAt(lx,lz,mat.surfaceDepthAt(lx,lz)),sl:aq.surfaceLevel(lx,lz)});samples.set(k,arr);}}}
console.log([...confusions].sort((a,b)=>b[1]-a[1]).slice(0,20).map(([k,v])=>[k,v,JSON.stringify(samples.get(k))]));
console.log({ms:Date.now()-t0,exact:same,total,exactPct:(same/total).toFixed(4),maskPct:(maskSame/total).toFixed(4),biomePct:(biomeSame/(24*64)).toFixed(4),actualSolid,ourSolid,aqWater});
