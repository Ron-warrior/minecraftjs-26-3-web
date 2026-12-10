import fs from 'node:fs';import path from 'node:path';
import { createGenerator263 } from '../app/js/local/vanilla26/generator263.js';
import { normalizeNoiseSettings } from '../app/js/local/vanilla26/noise-settings.js';
import { initBiomes263 } from '../app/js/world/biomes263.js';
import { blockForState, isAir263 } from '../app/js/world/blocks263.js';
const root=new URL('../', import.meta.url).pathname;const base=root+'tests/fixtures/263-data/data/minecraft/worldgen';
const density=new Map(),noise=new Map(),rules=new Map(),conditions=new Map();
function walk(d,m,p=''){for(const f of fs.readdirSync(d)){const q=path.join(d,f);if(fs.statSync(q).isDirectory())walk(q,m,p+f+'/');else if(f.endsWith('.json'))m.set('minecraft:'+p+f.slice(0,-5),JSON.parse(fs.readFileSync(q,'utf8')));}}
walk(path.join(base,'density_function'),density);walk(path.join(base,'noise'),noise);walk(path.join(base,'material_rule'),rules);walk(path.join(base,'material_condition'),conditions);
const biomes=JSON.parse(fs.readFileSync(root+'app/data/mc263-biomes.json','utf8'));
initBiomes263(biomes);
const settings=normalizeNoiseSettings(JSON.parse(fs.readFileSync(path.join(base,'noise_settings/overworld.json'),'utf8')));
const gen=createGenerator263({seed:42,settings,density,noise,rules,conditions,blocks:JSON.parse(fs.readFileSync(root+'app/data/mc263-blocks.json','utf8')),biomes,biomeParameters:JSON.parse(fs.readFileSync(root+'tests/fixtures/263-data/biome-parameters.json','utf8'))['minecraft:overworld']});
const bin=fs.readFileSync(root+'tests/fixtures/263-oracle-seed42.bin');let o=12,secs;for(let ci=0;ci<bin.readUInt32LE(8);ci++){const x=bin.readInt32LE(o);o+=4;const z=bin.readInt32LE(o);o+=4;const s=[];for(let k=0;k<24;k++){o+=4;const blocks=new Uint16Array(4096);for(let j=0;j<4096;j++,o+=2)blocks[j]=bin.readUInt16LE(o);const bio=new Uint8Array(64);bio.set(bin.subarray(o,o+64));o+=64;s.push({blocks,bio});}if(x===0&&z===0)secs=s;}
const t0=Date.now();const out=gen.generateChunk(0,0);const ms=Date.now()-t0;
let same=0,total=0,maskSame=0,biomeSame=0;const confusions=new Map();
for(let sy=0;sy<24;sy++)for(let i=0;i<4096;i++){const a=secs[sy].blocks[i],b=out.blocks[(i&0xff)|(((sy<<4)+(i>>8))<<8)];if(a===b)same++;if((!isAir263(a))===(!isAir263(b)))maskSame++;total++;if(a!==b){const an=blockForState(a)?.name||a,bn=blockForState(b)?.name||b;const k=an+' -> '+bn;confusions.set(k,(confusions.get(k)||0)+1);}}
for(let i=0;i<secs.length*64;i++)if(secs[(i/64)|0].bio[i%64]===out.biomes[i])biomeSame++;
console.log({ms,exact:(same/total).toFixed(4),mask:(maskSame/total).toFixed(4),biomes:(biomeSame/(24*64)).toFixed(4)});
console.log([...confusions].sort((a,b)=>b[1]-a[1]).slice(0,12));
