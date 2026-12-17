// 26.3 biome colour data, tint lookups, live mesher tint path, native biome
// transport and sky/fog colour selection.
// Run: node tests/test-biome-colours263.mjs
import fs from 'node:fs';
import { decodePng } from '../app/js/util/png.js';
import { initBiomes263, getBiome263, getBiome263ByName, biomeEffects263, biomes263 } from '../app/js/world/biomes263.js';
import { initBiomes } from '../app/js/world/biomes.js';
import { initBlocks, blocksByName } from '../app/js/world/blocks.js';
import { initTint263, grassColor263, foliageColor263, dryFoliageColor263, waterColor263 } from '../app/js/render/tint263.js';
import { Mesher } from '../app/js/render/mesher.js';
import { Chunk } from '../app/js/world/chunk.js';
import { World } from '../app/js/world/world.js';
import { buildSlice, SliceWorld } from '../app/js/world/slice.js';
import { SliceWorld263, buildSlice263 } from '../app/js/render/mesher263.js';

const root = new URL('../', import.meta.url).pathname;
const readJson = (p) => JSON.parse(fs.readFileSync(root + p, 'utf8'));

let passed = 0, failed = 0;
const failures = [];
function check(name, cond, detail = '') {
  if (cond) { passed++; return; }
  failed++;
  failures.push(name + (detail ? ': ' + detail : ''));
}
const hex = (n) => '#' + Number(n).toString(16).padStart(6, '0');

// ---- load tables exactly like assets.js / mesh-service.js ----
const biomesData = readJson('app/data/mc263-biomes.json');
const biomes18 = readJson('app/data/biomes.json');
const blocksData = readJson('app/data/blocks.json');
const shapesData = readJson('app/data/blockCollisionShapes.json');
const grass = decodePng(fs.readFileSync(root + 'tests/fixtures/assets263/textures/colormap/grass.png'));
const foliage = decodePng(fs.readFileSync(root + 'tests/fixtures/assets263/textures/colormap/foliage.png'));
initBiomes263(biomesData);
initBiomes(biomes18, grass.data, foliage.data);
initTint263(grass.data, foliage.data);
initBlocks(blocksData, shapesData);

// ---- 1. data: real 26.3 biome colour data for every biome ----
check('67 biomes', biomes263.length === 67, String(biomes263.length));
const dimCount = {};
for (const b of biomes263) dimCount[b.dimension] = (dimCount[b.dimension] || 0) + 1;
check('57 overworld / 5 nether / 5 end', dimCount.overworld === 57 && dimCount.nether === 5 && dimCount.end === 5, JSON.stringify(dimCount));
for (const b of biomes263) {
  const e = b.effects || {};
  for (const f of ['water_color', 'water_fog_color', 'sky_color', 'fog_color']) {
    check(`${b.name}.${f} present`, Number.isInteger(e[f]) && e[f] >= 0 && e[f] <= 0xffffff, String(e[f]));
  }
  // cloud_color is ARGB in 26.3 (#ccffffff): alpha in the high byte.
  check(`${b.name}.cloud_color present`, Number.isInteger(e.cloud_color) && e.cloud_color >= 0 && e.cloud_color <= 0xffffffff, String(e.cloud_color));
  check(`${b.name}.cloud_color rgb white`, (e.cloud_color & 0xffffff) === 0xffffff, hex(e.cloud_color & 0xffffff));
  if (b.dimension === 'overworld') {
    check(`${b.name} temperature`, typeof b.temperature === 'number' && isFinite(b.temperature), String(b.temperature));
    check(`${b.name} rainfall`, typeof b.rainfall === 'number' && isFinite(b.rainfall), String(b.rainfall));
  }
  if (e.grass_color !== undefined) check(`${b.name} grass_color range`, Number.isInteger(e.grass_color) && e.grass_color >= 0 && e.grass_color <= 0xffffff, String(e.grass_color));
  if (e.foliage_color !== undefined) check(`${b.name} foliage_color range`, Number.isInteger(e.foliage_color) && e.foliage_color >= 0 && e.foliage_color <= 0xffffff, String(e.foliage_color));
}
// Vanilla 26.3 weather/downfall and grass modifiers.
const plains = getBiome263ByName('plains');
const desert = getBiome263ByName('desert');
const swamp = getBiome263ByName('swamp');
const darkForest = getBiome263ByName('dark_forest');
const mangroveSwamp = getBiome263ByName('mangrove_swamp');
const badlands = getBiome263ByName('badlands');
const cherryGrove = getBiome263ByName('cherry_grove');
const taiga = getBiome263ByName('taiga');
const jungle = getBiome263ByName('jungle');
const savanna = getBiome263ByName('savanna');
const ocean = getBiome263ByName('ocean');
const warpedForest = getBiome263ByName('warped_forest');
const crimsonForest = getBiome263ByName('crimson_forest');
const theEnd = getBiome263ByName('the_end');
for (const [name, b] of Object.entries({ plains, desert, swamp, darkForest, mangroveSwamp, badlands, cherryGrove, taiga, jungle, savanna, ocean, warpedForest, crimsonForest, theEnd })) {
  check('biome present: ' + name, !!b);
}
check('plains temperature 0.8', Math.abs(plains.temperature - 0.8) < 1e-6, String(plains.temperature));
check('plains rainfall 0.4', Math.abs(plains.rainfall - 0.4) < 1e-6, String(plains.rainfall));
check('desert temperature 2 / rainfall 0', desert.temperature === 2 && desert.rainfall === 0, `${desert.temperature}/${desert.rainfall}`);
check('swamp grass modifier', swamp.effects.grass_color_modifier === 'swamp');
check('mangrove_swamp grass modifier', mangroveSwamp.effects.grass_color_modifier === 'swamp');
check('dark_forest grass modifier', darkForest.effects.grass_color_modifier === 'dark_forest');

// ---- 2. colour lookup for named biomes (real 26.3 values) ----
// Explicit biome overrides from vanilla 26.3 biome JSON.
check('badlands grass_color', grassColor263(badlands.id, 0, 0) === 9470285, hex(grassColor263(badlands.id, 0, 0)));
check('badlands foliage_color', foliageColor263(badlands.id) === 10387789, hex(foliageColor263(badlands.id)));
check('cherry_grove grass_color', grassColor263(cherryGrove.id, 0, 0) === 11983713, hex(grassColor263(cherryGrove.id, 0, 0)));
check('cherry_grove foliage_color', foliageColor263(cherryGrove.id) === 11983713, hex(foliageColor263(cherryGrove.id)));
check('cherry_grove water_color', waterColor263(cherryGrove.id) === 6141935, hex(waterColor263(cherryGrove.id)));
check('cherry_grove sky_color', biomeEffects263(cherryGrove.id).sky_color === 8103167);
check('cherry_grove fog_color', biomeEffects263(cherryGrove.id).fog_color === 12638463);
check('cherry_grove water_fog_color', biomeEffects263(cherryGrove.id).water_fog_color === 6141935);
check('cherry_grove dry_foliage', dryFoliageColor263(cherryGrove.id) === 11983713, hex(dryFoliageColor263(cherryGrove.id)));
check('swamp foliage_color', foliageColor263(swamp.id) === 6975545, hex(foliageColor263(swamp.id)));
check('swamp water_color', waterColor263(swamp.id) === 6388580, hex(waterColor263(swamp.id)));
check('swamp water_fog_color', biomeEffects263(swamp.id).water_fog_color === 2302743, hex(biomeEffects263(swamp.id).water_fog_color));
check('swamp dry_foliage_color', dryFoliageColor263(swamp.id) === 8082228, hex(dryFoliageColor263(swamp.id)));
check('swamp grass modifier colours', [0x4c763c, 0x6a7039].includes(grassColor263(swamp.id, 8, 8)) && [0x4c763c, 0x6a7039].includes(grassColor263(swamp.id, -100, -100)), hex(grassColor263(swamp.id, -100, -100)));
// Colormap-based biomes (real grass.png / foliage.png fixtures, vanilla temp/downfall).
check('plains grass #91bd59', grassColor263(plains.id, 0, 0) === 0x91bd59, hex(grassColor263(plains.id, 0, 0)));
check('plains foliage #77ab2f', foliageColor263(plains.id) === 0x77ab2f, hex(foliageColor263(plains.id)));
check('plains water #3f76e4', waterColor263(plains.id) === 0x3f76e4, hex(waterColor263(plains.id)));
check('plains sky/fog/water_fog', biomeEffects263(plains.id).sky_color === 7907327 && biomeEffects263(plains.id).fog_color === 12638463 && biomeEffects263(plains.id).water_fog_color === 329011);
check('desert grass #bfb755', grassColor263(desert.id, 0, 0) === 0xbfb755, hex(grassColor263(desert.id, 0, 0)));
check('desert foliage #aea42a', foliageColor263(desert.id) === 0xaea42a, hex(foliageColor263(desert.id)));
check('desert sky/fog', biomeEffects263(desert.id).sky_color === 7254527 && biomeEffects263(desert.id).fog_color === 12638463);
check('taiga grass #86b783', grassColor263(taiga.id, 0, 0) === 0x86b783, hex(grassColor263(taiga.id, 0, 0)));
check('taiga foliage #68a464', foliageColor263(taiga.id) === 0x68a464, hex(foliageColor263(taiga.id)));
check('taiga sky #7da3bf-ish', biomeEffects263(taiga.id).sky_color === 8233983, hex(biomeEffects263(taiga.id).sky_color));
check('jungle grass #59c93c', grassColor263(jungle.id, 0, 0) === 0x59c93c, hex(grassColor263(jungle.id, 0, 0)));
check('jungle foliage #30bb0b', foliageColor263(jungle.id) === 0x30bb0b, hex(foliageColor263(jungle.id)));
check('jungle sky #77a8ff-ish', biomeEffects263(jungle.id).sky_color === 7842047, hex(biomeEffects263(jungle.id).sky_color));
check('savanna grass #bfb755', grassColor263(savanna.id, 0, 0) === 0xbfb755, hex(grassColor263(savanna.id, 0, 0)));
check('savanna foliage #aea42a', foliageColor263(savanna.id) === 0xaea42a, hex(foliageColor263(savanna.id)));
check('ocean grass #8eb971', grassColor263(ocean.id, 0, 0) === 0x8eb971, hex(grassColor263(ocean.id, 0, 0)));
check('ocean sky #7ba4ff-ish', biomeEffects263(ocean.id).sky_color === 8103167, hex(biomeEffects263(ocean.id).sky_color));
check('warped_forest fog_color 1705242', biomeEffects263(warpedForest.id).fog_color === 1705242, hex(biomeEffects263(warpedForest.id).fog_color));
check('crimson_forest fog_color 3343107', biomeEffects263(crimsonForest.id).fog_color === 3343107, hex(biomeEffects263(crimsonForest.id).fog_color));
check('the_end sky_color 0', biomeEffects263(theEnd.id).sky_color === 0);
check('the_end fog 26.3 #181318 (1577752)', biomeEffects263(theEnd.id).fog_color === 1577752, hex(biomeEffects263(theEnd.id).fog_color));
check('cloud_color #ccffffff ARGB', biomeEffects263(plains.id).cloud_color === 0xccffffff, '#' + biomeEffects263(plains.id).cloud_color.toString(16));
check('unknown biome falls back to 1.8 defaults', grassColor263(200) === 0x7fb238 && foliageColor263(200) === 0x48b518 && waterColor263(200) === 0x3f76e4);
// Color override must win over colormap: badlands temp 2 would sample a dry map colour otherwise.
check('explicit override beats colormap', grassColor263(badlands.id, 0, 0) !== grassColor263(desert.id, 0, 0));

// ---- 3. live mesher tint path uses 26.3 colours, with legacy fallback ----
const stateOf = (name, meta = 0) => (blocksByName[name].id << 4) | meta;
function mesherTint(name, meta, biome263, {
  x = 0, y = 64, z = 0,
} = {}) {
  const world = {
    getBiome: () => 1,
    getBiome263: biome263 === null ? undefined : () => biome263,
    getState: () => 0,
    getLight: () => 0xf0,
  };
  const ctx = { world, options: {}, biomeBlend: Mesher.prototype.biomeBlend };
  return Mesher.prototype.tintFor.call(ctx, stateOf(name, meta), 0, x, y, z);
}
const badlandsId = badlands.id;
const cherryId = cherryGrove.id;
const swampId = swamp.id;
check('mesher grass_block -> badlands grass_color', mesherTint('grass', 0, badlandsId) === 9470285, hex(mesherTint('grass', 0, badlandsId)));
check('mesher tallgrass -> badlands grass_color', mesherTint('tallgrass', 1, badlandsId) === 9470285, hex(mesherTint('tallgrass', 1, badlandsId)));
check('mesher reeds (sugar cane) -> badlands grass_color', mesherTint('reeds', 0, badlandsId) === 9470285, hex(mesherTint('reeds', 0, badlandsId)));
check('mesher double_plant -> badlands grass_color', mesherTint('double_plant', 2, badlandsId) === 9470285, hex(mesherTint('double_plant', 2, badlandsId)));
check('mesher oak leaves -> cherry_grove foliage', mesherTint('leaves', 0, cherryId) === 11983713, hex(mesherTint('leaves', 0, cherryId)));
check('mesher leaves2 -> cherry_grove foliage', mesherTint('leaves2', 0, cherryId) === 11983713, hex(mesherTint('leaves2', 0, cherryId)));
check('mesher vine -> cherry_grove foliage', mesherTint('vine', 0, cherryId) === 11983713, hex(mesherTint('vine', 0, cherryId)));
check('mesher lily pad fixed 0x208030', mesherTint('waterlily', 0, cherryId) === 0x208030, hex(mesherTint('waterlily', 0, cherryId)));
check('mesher spruce leaves fixed', mesherTint('leaves', 1, cherryId) === 0x619961);
check('mesher birch leaves fixed', mesherTint('leaves', 2, cherryId) === 0x80a755);
// Swamp modifier blends over 3x3 noise samples; output must be a swamp colour.
const swampMesh = mesherTint('grass', 0, swampId, { x: 8, z: 8 });
check('mesher swamp grass modifier', [0x4c763c, 0x6a7039].includes(swampMesh), hex(swampMesh));
// Legacy fallback when the world has no 26.3 biome id.
const legacyGrass = mesherTint('grass', 0, null);
const legacyLeaves = mesherTint('leaves', 0, null);
check('mesher legacy fallback grass is not 26.3 override', legacyGrass !== 0xffffff && legacyGrass !== 9470285, hex(legacyGrass));
check('mesher legacy fallback leaves is not white', legacyLeaves !== 0xffffff, hex(legacyLeaves));
// Water colour comes from the 26.3 biome water_color (source + helper).
const mesherSrc = fs.readFileSync(root + 'app/js/render/mesher.js', 'utf8');
check('mesher imports 26.3 tint helpers', /from '\.\/tint263\.js'|from '\.\.\/render\/tint263\.js'/.test(mesherSrc), 'mesher imports tint263');
check('mesher uses waterColor263 or biome263 water tint', /waterColor263|waterColor263For|biomeWaterColor/.test(mesherSrc), 'water tint uses 26.3 path');
check('mesher fallback keeps legacy waterColor', /waterColor\b/.test(mesherSrc));

// ---- 4. native 26.3 biome transport: chunk -> world -> slice -> slice world ----
const c = new Chunk(0, 0, true);
check('Chunk has biomes263 field', 'biomes263' in c);
const nativeBiomes = new Uint8Array(256).fill(plains.id);
nativeBiomes[(3 << 4) | 4] = badlands.id;
c.biomes263 = nativeBiomes;
const w = new World();
w.setDimension(0);
w.chunks.set('0,0', c);
w._gen++;
check('World.getBiome263 exists', typeof w.getBiome263 === 'function', typeof w.getBiome263);
check('World.getBiome263 native id', typeof w.getBiome263 === 'function' && w.getBiome263(4, 3) === badlands.id, typeof w.getBiome263 === 'function' ? String(w.getBiome263(4, 3)) : 'missing');
check('World.getBiome263 other column', typeof w.getBiome263 === 'function' && w.getBiome263(5, 3) === plains.id, typeof w.getBiome263 === 'function' ? String(w.getBiome263(5, 3)) : 'missing');
check('World.getBiome keeps legacy table id', typeof w.getBiome(4, 3) === 'number');
const legacyChunk = new Chunk(10, 0, true);
legacyChunk.biomes[(0)] = 1;
w.chunks.set('10,0', legacyChunk);
w._gen++;
check('World.getBiome263 legacy chunk -> null', typeof w.getBiome263 === 'function' && w.getBiome263(160, 0) === null, typeof w.getBiome263 === 'function' ? String(w.getBiome263(160, 0)) : 'missing');

const sl = buildSlice(w, 0, 0, 0);
check('buildSlice carries biomes263', sl.biomes263 instanceof Uint8Array, String(sl.biomes263 && sl.biomes263.constructor.name));
if (sl.biomes263) {
  const idx = (2 + 3) * 20 + (2 + 4); // slice margin 2, world (4,3)
  check('slice biomes263 value at 4,3', sl.biomes263[idx] === badlands.id, String(sl.biomes263[idx]));
}
const sw = new SliceWorld(sl);
check('SliceWorld.getBiome263 exists', typeof sw.getBiome263 === 'function', typeof sw.getBiome263);
check('SliceWorld.getBiome263 native id', typeof sw.getBiome263 === 'function' && sw.getBiome263(4, 3) === badlands.id, typeof sw.getBiome263 === 'function' ? String(sw.getBiome263(4, 3)) : 'missing');
const slLegacy = buildSlice(w, 10, 0, 0);
const swLegacy = new SliceWorld(slLegacy);
const legacyVal = typeof swLegacy.getBiome263 === 'function' ? swLegacy.getBiome263(160, 0) : undefined;
check('SliceWorld.getBiome263 legacy -> -1', legacyVal === -1 || legacyVal === null || legacyVal === undefined, String(legacyVal));

// Live source wiring: server sends native biome columns and client stores them.
const serverSrc = fs.readFileSync(root + 'app/js/local/server.js', 'utf8');
check('server sends pkt.biomes263', /pkt\.biomes263\s*=/.test(serverSrc), 'map_chunk carries biomes263');
const gameSrc = fs.readFileSync(root + 'app/js/game/game.js', 'utf8');
check('client passes p.biomes263 into loadChunk', /biomes263/.test(gameSrc.match(/on_map_chunk\(p\)[\s\S]{0,600}/)?.[0] || ''), 'on_map_chunk forwards biomes263');

// ---- 5. sky / fog / cloud colours from 26.3 biome effects ----
const skyMod = await import('../app/js/render/sky.js');
const skyApi = skyMod.skyFog263 || skyMod.biomeSkyFog263 || skyMod.skyFogColor263 || null;
check('sky.js exports 26.3 biome sky/fog helper', typeof skyApi === 'function', Object.keys(skyMod).join(','));
if (typeof skyApi === 'function') {
  const sfBad = skyApi(badlands.effects, 0.5, 0, 0);
  check('sky helper returns badlands sky/fog/water', sfBad && Array.isArray(sfBad.sky) && Array.isArray(sfBad.fog) && Array.isArray(sfBad.waterFog), JSON.stringify(sfBad));
  if (sfBad && sfBad.fog) {
    const fr = (12638463 >> 16) & 255, fg = (12638463 >> 8) & 255, fb = 12638463 & 255;
    check('sky helper fog from fog_color', Math.abs(sfBad.fog[0] - fr / 255) < 1e-6 && Math.abs(sfBad.fog[1] - fg / 255) < 1e-6 && Math.abs(sfBad.fog[2] - fb / 255) < 1e-6, JSON.stringify(sfBad.fog));
  }
  if (sfBad && sfBad.sky) {
    check('sky helper sky is scaled sky_color', sfBad.sky[2] > sfBad.sky[1] && sfBad.sky[1] > sfBad.sky[0] && sfBad.sky[2] > 0.05, JSON.stringify(sfBad.sky));
  }
  if (sfBad && sfBad.water) {
    check('sky helper water from water_color', Math.round(sfBad.water[0] * 255) === ((4159204 >> 16) & 255) && Math.round(sfBad.water[2] * 255) === (4159204 & 255), JSON.stringify(sfBad.water));
  }
  const sfCrimson = skyApi(crimsonForest.effects, 0.5, 0, 0);
  const sfWarped = skyApi(warpedForest.effects, 0.5, 0, 0);
  const sfEnd = skyApi(theEnd.effects, 0.5, 0, 0);
  check('sky helper returns objects for crimson/warped/end', !!sfCrimson && !!sfWarped && !!sfEnd);
  if (sfCrimson && sfWarped) {
    check('sky helper nether fog differs per biome', JSON.stringify(sfCrimson.fog) !== JSON.stringify(sfWarped.fog), JSON.stringify([sfCrimson.fog, sfWarped.fog]));
  }
  if (sfEnd && sfEnd.sky) check('sky helper the_end sky_color 0', sfEnd.sky[0] === 0 && sfEnd.sky[1] === 0 && sfEnd.sky[2] === 0, JSON.stringify(sfEnd.sky));
  if (sfEnd && sfEnd.waterFog) {
    const r = Math.round(sfEnd.waterFog[0] * 255) * 65536 + Math.round(sfEnd.waterFog[1] * 255) * 256 + Math.round(sfEnd.waterFog[2] * 255);
    check('sky helper the_end water_fog_color', r === 329011, String(r));
  }
  check('sky helper null effects -> legacy fallback', skyApi(null, 0.5, 0, 0) === null);
} else {
  // Fallback: renderer must at least accept/use a 26.3 biome effect block.
  const rSrc = fs.readFileSync(root + 'app/js/render/renderer.js', 'utf8');
  check('renderer references 26.3 biome effects', /sky_color|water_fog_color|fog_color/.test(rSrc), 'renderer uses biome effect colours');
}
const rendererSrc = fs.readFileSync(root + 'app/js/render/renderer.js', 'utf8');
check('renderer reads biome263 / biome effects', /biome263|getBiome263|biomeEffects263/.test(rendererSrc), 'renderer hooks 26.3 biome');
// Colours selected for the named biomes are distinct from generic defaults.
check('sky colours are per-biome', biomeEffects263(plains.id).sky_color !== biomeEffects263(jungle.id).sky_color && biomeEffects263(plains.id).sky_color !== biomeEffects263(taiga.id).sky_color);
check('fog colours are per-biome (nether)', biomeEffects263(warpedForest.id).fog_color !== biomeEffects263(crimsonForest.id).fog_color);

// ---- 6. map colour path uses 26.3 biome tints, legacy fallback otherwise ----
try {
  const mapMod = await import('../app/js/world/map-colours263.js');
  const badRgb = mapMod.biomeTintRgb263(2, 0, badlands.id, 0, 0); // grass block
  check('map grass uses 26.3 grass_color', badRgb && badRgb[0] === ((9470285 >> 16) & 255) && badRgb[1] === ((9470285 >> 8) & 255) && badRgb[2] === (9470285 & 255), JSON.stringify(badRgb));
  const swampWater = mapMod.biomeTintRgb263(9, 0, swamp.id, 0, 0); // flowing_water
  check('map water uses 26.3 water_color', swampWater && swampWater[0] === ((6388580 >> 16) & 255) && swampWater[1] === ((6388580 >> 8) & 255) && swampWater[2] === (6388580 & 255), JSON.stringify(swampWater));
  const cherryLeaf = mapMod.biomeTintRgb263(18, 0, cherryGrove.id, 0, 0); // leaves
  check('map leaves uses 26.3 foliage_color', cherryLeaf && cherryLeaf[0] === ((11983713 >> 16) & 255) && cherryLeaf[1] === ((11983713 >> 8) & 255) && cherryLeaf[2] === (11983713 & 255), JSON.stringify(cherryLeaf));
  check('map legacy fallback has no 26.3 tint', mapMod.biomeTintRgb263(2, 0, -1, 0, 0) === null && mapMod.biomeTintRgb263(2, 0, null, 0, 0) === null);
  const mapSrc = fs.readFileSync(root + 'app/js/local/server.js', 'utf8');
  check('server map path uses map-colours263', /map-colours263|biomeTintRgb263|mapPixelRgb263/.test(mapSrc));
} catch (e) {
  check('map-colours263 module exists', false, e.message);
}

// ---- 7. live native mesher path: SliceWorld263 / buildSlice263 use 26.3 biomes ----
{
  const SLICE_AREA = 20 * 20;
  const sl263 = { ox: 0, oy: -64, oz: 0, states: new Uint16Array(20 * 20 * 20), light: new Uint8Array(20 * 20 * 20).fill(0xf0),
    biomes: new Uint8Array(SLICE_AREA).fill(1), biomes263: new Uint8Array(SLICE_AREA).fill(plains.id) };
  for (let lz = 0; lz < 20; lz++) for (let lx = 0; lx < 20; lx++) {
    const i = lz * 20 + lx;
    if (lz === 2 && lx === 2) sl263.biomes263[i] = swamp.id;
    if (lz === 3 && lx === 3) sl263.biomes263[i] = cherryGrove.id;
    if (lz === 4 && lx === 4) sl263.biomes263[i] = warpedForest.id;
    if (lz === 5 && lx === 5) sl263.biomes263[i] = badlands.id;
  }
  const sw263 = new SliceWorld263(sl263);
  check('SliceWorld263 hasBiomes263 true', sw263.hasBiomes263 === true);
  check('SliceWorld263.getBiome at swamp returns 26.3 id', sw263.getBiome(2, 2) === swamp.id, String(sw263.getBiome(2, 2)));
  check('SliceWorld263.getBiome at cherry_grove returns 26.3 id', sw263.getBiome(3, 3) === cherryGrove.id, String(sw263.getBiome(3, 3)));
  check('SliceWorld263.getBiome263 at warped_forest', sw263.getBiome263(4, 4) === warpedForest.id, String(sw263.getBiome263(4, 4)));
  check('SliceWorld263 tint lookup badlands grass', grassColor263(sw263.getBiome(5, 5), 5, 5) === 9470285, hex(grassColor263(sw263.getBiome(5, 5), 5, 5)));
  check('SliceWorld263 tint lookup cherry foliage', foliageColor263(sw263.getBiome(3, 3)) === 11983713, hex(foliageColor263(sw263.getBiome(3, 3))));
  check('SliceWorld263 tint lookup swamp water', waterColor263(sw263.getBiome(2, 2)) === 6388580, hex(waterColor263(sw263.getBiome(2, 2))));
  check('SliceWorld263 tint lookup warped forest fog', biomeEffects263(sw263.getBiome(4, 4)).fog_color === 1705242, String(biomeEffects263(sw263.getBiome(4, 4)).fog_color));

  // Legacy slice (no biomes263) keeps the 1.8 biome ids and getBiome263 -> -1.
  const slLegacy263 = { ox: 0, oy: -64, oz: 0, states: new Uint16Array(8000), light: new Uint8Array(8000),
    biomes: new Uint8Array(SLICE_AREA).fill(1) };
  const swL = new SliceWorld263(slLegacy263);
  check('SliceWorld263 legacy hasBiomes263 false', swL.hasBiomes263 === false);
  check('SliceWorld263 legacy getBiome263 -1', swL.getBiome263(2, 2) === -1, String(swL.getBiome263(2, 2)));
  check('SliceWorld263 legacy getBiome keeps 1.8 id', swL.getBiome(2, 2) === 1, String(swL.getBiome(2, 2)));

  // buildSlice263 reads native biome columns from client Chunks (biomes263),
  // not from the missing Chunk.getBiome method.
  const fakeChunk = { sections: new Array(24).fill(null), biomes263: new Uint8Array(256).fill(desert.id) };
  fakeChunk.biomes263[(3 << 4) | 4] = badlands.id;
  fakeChunk.biomes = new Uint8Array(256).fill(1);
  const fakeWorld = { getChunk: (cx, cz) => (cx === 0 && cz === 0 ? fakeChunk : null) };
  const bsl = buildSlice263(fakeWorld, 0, 4, 0);
  check('buildSlice263 client chunk biomes263 at 4,3', bsl.biomes[(2 + 3) * 20 + (2 + 4)] === badlands.id, String(bsl.biomes[(2 + 3) * 20 + (2 + 4)]));
  check('buildSlice263 client chunk biomes263 default desert', bsl.biomes[(2 + 8) * 20 + (2 + 8)] === desert.id, String(bsl.biomes[(2 + 8) * 20 + (2 + 8)]));
  const bsw = new SliceWorld263(bsl);
  check('buildSlice263 -> SliceWorld263.getBiome native badlands', bsw.getBiome(4, 3) === badlands.id, String(bsw.getBiome(4, 3)));

  // Unloaded slice edges must not take badlands (id 0).
  const wEdge = new World(); wEdge.setDimension(0);
  const cEdge = new Chunk(0, 0, true); cEdge.biomes263 = new Uint8Array(256).fill(plains.id);
  wEdge.chunks.set('0,0', cEdge); wEdge._gen++;
  const slEdge = buildSlice(wEdge, 0, 0, 0);
  check('unloaded edge slice biomes263 has no badlands', slEdge.biomes263 && slEdge.biomes263.every((v) => v === plains.id), slEdge.biomes263 ? Array.from(new Set(slEdge.biomes263)).join(',') : 'null');
  const swEdge = new SliceWorld263(slEdge);
  check('unloaded edge SliceWorld263.getBiome is plains', swEdge.getBiome(-2, -2) === plains.id, String(swEdge.getBiome(-2, -2)));

  // Native wasm path must receive native biomes too (source guard).
  const engineSrc = fs.readFileSync(root + 'app/js/local/vanilla26/engine-wasm263.js', 'utf8');
  const defAt = engineSrc.lastIndexOf('_buildNative(mesher, world');
  const nativeBlock = defAt >= 0 ? engineSrc.slice(defAt, defAt + 4000) : '';
  check('wasm native mesher reads 26.3 biomes', /biomes263|getBiome263/.test(nativeBlock), 'engine-wasm263 _buildNative uses sl.biomes263');
}

console.log(`\nbiome colours 263: ${passed} passed, ${failed} failed`);
if (failed) {
  for (const f of failures) console.log('FAIL ' + f);
  process.exit(1);
}
