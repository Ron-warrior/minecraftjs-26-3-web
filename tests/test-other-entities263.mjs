// Umbrella audit test for item 3 (the other 26.3 entities): boats/chest boats,
// minecarts, item/glow frames, display entities, fishing bobber + fishing
// tables + leash knot, area effect cloud, paintings and conduit.
// Cross-checks every covered entity type against app/data/mc263-entities.json
// (161 entries: 87 mob, 73 other, 1 player), every item against
// app/data/mc263-items.json (1,658), painting variants against the 51 PNGs and
// the 26.3 conduit tag fixture, and runs regression checks on the module
// behaviour. Run: node tests/test-other-entities263.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  BOATS263, BOAT_WOODS263, BOAT_COUNTS263, boatInfoForStack, boatInfoByIndex,
  placeBoat263, boatBreak263, boatSpawnPacket, packBoats263, loadBoats263,
} from '../app/js/local/vanilla26/boats263.js';
import {
  CART_TYPES263, cartInfoForStack, cartDropItemName263, cartSpawnPacket,
  packCarts263, loadCarts263, makeCart263,
} from '../app/js/local/vanilla26/minecarts263.js';
import {
  PAINTING_VARIANTS263, PAINTING_VARIANT_COUNT263, FRAME_KINDS263,
  FRAME_ITEM263_IDS, paintingEntity263, paintingVariant263,
  paintingSpawnPacket263, frameEntity263, frameSpawnPacket263,
  frameInfoForStack, frameHitbox263, frameMapInfo263, isFilledMapStack,
} from '../app/js/local/vanilla26/frames-paintings263.js';
import {
  FISHING263, FISHING_TABLE_NAMES, FISHING_ENCHANTS263, FISH_HOOK_TIMING,
  effectiveWeight263, rollFishingLoot263, makeFishingRng,
  fishingStackForEntry263, fishingBobberPacket263, fishingLuck263,
  fishingLureSpeed263, fishingReelDamage263,
} from '../app/js/local/vanilla26/fishing263.js';
import {
  LEASH_KNOT_ENTITY263, leashKnotEntity263, leashKnotSpawnPacket263,
  isLead263, isFenceAt263, useLeadOnTarget263, useLeadOnFence263,
  tickLeash263, packLeashKnots263, loadLeashKnots263, bindPlayerMobs263,
} from '../app/js/local/vanilla26/leash263.js';
import {
  AREA_CLOUD263_ID, AREA_CLOUD263_NAME, AREA_CLOUD_DEFAULTS263,
  LINGERING_CLOUD263, cloudEntity263, lingeringCloud263,
  spawnLingeringCloud263, cloudSpawnPacket263, cloudEffects263,
  packClouds263, loadClouds263, cloudNbt263,
} from '../app/js/local/vanilla26/area-cloud263.js';
import {
  DISPLAY_ENTITY_NAMES263, DISPLAY_BILLBOARDS263, displayType263,
  createDisplay263, interpolateDisplay263, billboardRotation263,
  displaySpawnPacket263, packDisplays263, loadDisplays263, resolveBlockState263,
  sampleDisplay263, updateDisplay263,
} from '../app/js/local/vanilla26/display263.js';
import {
  CONDUIT_FRAME_TAG263, CONDUIT_FRAME_POSITIONS263, CONDUIT_MIN_ACTIVE,
  CONDUIT_MIN_KILL, CONDUIT_EFFECT_ID, CONDUIT_EFFECT_DURATION,
  CONDUIT_REFRESH_TICKS, conduitRange263, conduitUpdate263,
  conduitFrameCount263, conduitsTick263, packConduits263, loadConduits263,
} from '../app/js/local/vanilla26/conduit263.js';
import { initEntities263, getEntity263ByName } from '../app/js/world/entities263.js';
import { initItems263, getItem263ByName } from '../app/js/world/items263.js';
import { initBlocks263, defaultState263, describeState263 } from '../app/js/world/blocks263.js';
import { initIds263 } from '../app/js/world/ids263.js';
import { initItemDefaults263 } from '../app/js/world/itemDefaults263.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const load = (p) => JSON.parse(fs.readFileSync(path.join(root, p), 'utf8'));
const entities263 = load('app/data/mc263-entities.json');
const items263 = load('app/data/mc263-items.json');
const blocks263 = load('app/data/mc263-blocks.json');
const blocks18 = load('app/data/blocks.json');
const items18 = load('app/data/items.json');
const defaults263 = load('app/data/mc263-item-defaults.json');
const paintingsJson = load('app/data/paintings263.json');
const fishingJson = load('app/data/fishing263.json');
const conduitTag = load('tests/fixtures/263-data/data/minecraft/tags/block/conduit_effect_block.json');

initBlocks263(blocks263);
initItems263(items263);
initItemDefaults263(defaults263);
initEntities263(entities263);
initIds263({ blocks263, items263, entities263, blocks18, items18 });

let passed = 0, failed = 0;
const failures = [];
function ok(name, cond, detail = '') {
  if (cond) { passed++; return true; }
  failed++;
  failures.push(name + (detail ? ': ' + detail : ''));
  console.error('FAIL ' + name + (detail ? ': ' + detail : ''));
  return false;
}
const bare = (s) => String(s || '').replace(/^minecraft:/, '');

// ---- 1. registry totals and the 37 covered entity types --------------------
{
  const ents = entities263.entities;
  ok('161 26.3 entity types', ents.length === 161, String(ents.length));
  ok('87 mobs / 73 other / 1 player',
    ents.filter((e) => e.type === 'mob').length === 87 &&
    ents.filter((e) => e.type === 'other').length === 73 &&
    ents.filter((e) => e.type === 'player').length === 1);
  ok('1,658 26.3 items', items263.items.length === 1658, String(items263.items.length));
  const covered = [
    ...BOATS263.map((b) => b.entityName),
    ...CART_TYPES263.map((c) => c.entityName),
    ...FRAME_KINDS263.map((k) => k.entityName),
    ...DISPLAY_ENTITY_NAMES263,
    'fishing_bobber', 'area_effect_cloud', 'painting',
  ];
  ok('37 covered entity names', covered.length === 37 && new Set(covered).size === 37, String(new Set(covered).size));
  const missing = covered.filter((n) => !getEntity263ByName(n));
  ok('all 37 covered names are in the 161 registry', missing.length === 0, missing.join(','));
  const wrongType = covered.filter((n) => getEntity263ByName(n).type !== 'other');
  ok('all 37 covered names are type other', wrongType.length === 0, wrongType.join(','));
  const regIds = new Set(covered.map((n) => getEntity263ByName(n).id));
  ok('37 distinct registry ids', regIds.size === 37, String(regIds.size));
}

// ---- 2. boats: 11 wood types x 2 = 22 entity types and items ---------------
{
  ok('11 boat wood types', BOAT_WOODS263.length === 11 &&
    BOAT_WOODS263.join(',') === 'oak,spruce,birch,jungle,acacia,cherry,dark_oak,pale_oak,mangrove,poplar,bamboo',
    BOAT_WOODS263.join(','));
  ok('22 boat entity types', BOATS263.length === 22);
  ok('BOAT_COUNTS263', BOAT_COUNTS263.entityTypes === 22 && BOAT_COUNTS263.items === 22 && BOAT_COUNTS263.woodTypes === 11);
  let bad = 0;
  for (const b of BOATS263) {
    const e = getEntity263ByName(b.entityName);
    const it = getItem263ByName(b.itemName);
    if (!e || e.id !== b.entityId || e.width !== b.entityWidth || e.height !== b.entityHeight) bad++;
    if (!it || it.id !== b.item263Id) bad++;
    if (!getItem263ByName(b.planks)) bad++;
    if (b.entityWidth !== 1.375 || b.entityHeight !== 0.5625) bad++;
  }
  ok('all 22 boats match 26.3 ids, dims 1.375x0.5625, items and planks', bad === 0, String(bad));
  ok('boat indexes 0..21', BOATS263.every((b, i) => b.index === i));
  ok('boat names unique', new Set(BOATS263.map((b) => b.itemName)).size === 22);
  ok('11 chest boats have 27 slots logic and chest flag', BOATS263.filter((b) => b.chest).length === 11);
  ok('bamboo uses raft names', BOATS263.some((b) => b.itemName === 'bamboo_raft') && BOATS263.some((b) => b.itemName === 'bamboo_chest_raft'));
  ok('legacy boat id 333 -> oak_boat', boatInfoForStack({ id: 333, damage: 0 })?.itemName === 'oak_boat');
  ok('canonical row 6022 -> birch_boat', boatInfoForStack({ id: 6022 })?.itemName === 'birch_boat');
  ok('itemId263 996 -> bamboo_chest_raft', boatInfoForStack({ id: 1, itemId263: 996 })?.itemName === 'bamboo_chest_raft');
  const sp = boatSpawnPacket({}, 55, { x: 1, y: 2, z: 3, yaw: 0, typeIndex: 21 });
  ok('boat spawn packet carries 26.3 bamboo_chest_raft id 8', sp.name === 'spawn_entity' && sp.type === 1 &&
    sp.name263 === 'minecraft:bamboo_chest_raft' && sp.entity263.id === 8 && sp.chest === true && sp.boatType === 'bamboo');
  // Regression: chest contents must respect noDrop/doEntityDrops on a crash.
  {
    const drops = [];
    const s = {
      boats: new Map([[1, { id: 1, eid: 1, x: 0.5, y: 64, z: 0.5, yaw: 0, typeIndex: 1, chest: true,
        slots: [{ id: 6018, count: 2, damage: 0, nbt: null }, null] }]]),
      ridingBoat: -1, rules: { doEntityDrops: true }, sent: [], dropLog: drops,
      send(p) { this.sent.push(p); },
      spawnDrop(x, y, z, it) { drops.push(it); },
      itemId263ForDrop(n) { return { oak_planks: 5, stick: 280 }[n] ?? null; },
      isCreative() { return false; }, markDirty() {},
    };
    boatBreak263(s, 1, true, true);
    ok('creative/noDrop boat break drops no chest contents', drops.length === 0, JSON.stringify(drops));
    const drops2 = [];
    const s2 = {
      boats: new Map([[2, { id: 2, eid: 2, x: 0.5, y: 64, z: 0.5, yaw: 0, typeIndex: 3, chest: true,
        slots: [{ id: 6018, count: 2, damage: 0, nbt: null }, null] }]]),
      ridingBoat: -1, rules: { doEntityDrops: true }, sent: [],
      send(p) { this.sent.push(p); },
      spawnDrop(x, y, z, it) { drops2.push(it); },
      itemId263ForDrop(n) { return { spruce_planks: 5, stick: 280 }[n] ?? null; },
      isCreative() { return false; }, markDirty() {},
    };
    boatBreak263(s2, 2, true, false);
    ok('normal boat break drops the boat item + chest contents (no planks/sticks in 26.3)',
      drops2.some((d) => d.id === 6021 && d.count === 1) &&
      drops2.some((d) => d.count === 2 && d.id === 6018) && drops2.length === 2, JSON.stringify(drops2));
  }
  {
    const s = {
      boats: new Map([[9, { id: 9, eid: 9, x: 0.5, y: 64, z: 0.5, yaw: 0, typeIndex: 4, chest: false,
        slots: null, speed: 0.07, age: 0, dmg: 0 }]]),
      nextEid: 100, sent: [], send(p) { this.sent.push(p); },
    };
    const packed = packBoats263(s);
    loadBoats263(s, packed);
    ok('boat pack/load round trip keeps type/chest/entity', s.boats.get(9)?.typeIndex === 4 && s.boats.get(9)?.chest === false &&
      s.boats.get(9)?.entityName === BOATS263[4].entityName);
  }
}

// ---- 3. minecarts: 7 entity types, 6 obtainable items ----------------------
{
  ok('7 minecart entity types', CART_TYPES263.length === 7);
  const expected = ['minecart', 'chest_minecart', 'furnace_minecart', 'tnt_minecart', 'spawner_minecart', 'hopper_minecart', 'command_block_minecart'];
  ok('minecart names', CART_TYPES263.map((c) => c.entityName).join(',') === expected.join(','), CART_TYPES263.map((c) => c.entityName).join(','));
  let bad = 0;
  for (const c of CART_TYPES263) {
    const e = getEntity263ByName(c.entityName);
    if (!e || e.id !== c.entityId || e.width !== 0.98 || e.height !== 0.7 || c.width !== 0.98 || c.height !== 0.7) bad++;
    if (c.itemName) {
      const it = getItem263ByName(c.itemName);
      if (!it || it.id !== c.item263Id) bad++;
    }
  }
  ok('all 7 carts match 26.3 ids/dims 0.98x0.7 and item ids', bad === 0, String(bad));
  ok('6 obtainable cart items, spawner cart has no item', CART_TYPES263.filter((c) => c.obtainable).length === 6 &&
    CART_TYPES263.find((c) => c.kind === 'spawner_minecart').itemName === null);
  ok('chest cart 27 slots / hopper cart 5 slots', CART_TYPES263.find((c) => c.type === 1).slots === 27 && CART_TYPES263.find((c) => c.type === 5).slots === 5);
  ok('cart item resolves from legacy 342', cartInfoForStack({ id: 342 })?.kind === 'chest_minecart');
  ok('cart item resolves from canonical furnace row', cartInfoForStack({ id: 343 })?.kind === 'furnace_minecart');
  ok('24w13a+ cart drops own item', cartDropItemName263(1) === 'chest_minecart' && cartDropItemName263(3) === 'tnt_minecart' &&
    cartDropItemName263(4) === 'minecart' && cartDropItemName263(6) === 'minecart');
  const cart = makeCart263(CART_TYPES263[4], 1.5, 64, 1.5);
  ok('spawner cart defaults (empty SpawnData, delay 20, 200..800, count 4)', cart.spawnType === null && cart.spawnDelay === 20 && cart.minSpawnDelay === 200 && cart.maxSpawnDelay === 800 && cart.spawnCount === 4);
  const sp = cartSpawnPacket(77, cart);
  ok('cart spawn packet carries 26.3 spawner_minecart id 125', sp.name263 === 'minecraft:spawner_minecart' && sp.entity263.id === 125 && sp.cartKind === 'spawner_minecart');
  {
    const s = { carts: new Map([[5, makeCart263(CART_TYPES263[1], 1.5, 64, 1.5)]]) };
    s.carts.get(5).slots[0] = { id: 1, count: 10, damage: 0, nbt: null };
    const packed = packCarts263(s);
    loadCarts263(s, packed);
    ok('cart pack/load keeps 27 slots and contents', s.carts.get(5).slots.length === 27 && s.carts.get(5).slots[0].count === 10);
  }
}

// ---- 4. item frames and glow item frames -----------------------------------
{
  ok('2 frame kinds', FRAME_KINDS263.length === 2 && FRAME_KINDS263.map((k) => k.kind).join(',') === 'item_frame,glow_item_frame');
  let bad = 0;
  for (const k of FRAME_KINDS263) {
    const e = getEntity263ByName(k.entityName);
    if (!e || e.id !== k.entityId || e.width !== 0.5 || e.height !== 0.5) bad++;
    if (k.width !== 0.5 || k.height !== 0.5) bad++;
    const it = getItem263ByName(k.itemName);
    if (!it || it.id !== k.item263Id) bad++;
    if (FRAME_ITEM263_IDS[k.kind] !== k.item263Id) bad++;
  }
  ok('frames match 26.3 ids 74/61, dims 0.5x0.5, items item_frame/glow_item_frame', bad === 0, String(bad));
  ok('legacy 389 -> item_frame; row 6249 -> glow_item_frame',
    frameInfoForStack({ id: 389 })?.kind === 'item_frame' && frameInfoForStack({ id: 6249 })?.kind === 'glow_item_frame');
  const glowPkt = frameSpawnPacket263({ eid: 12, x: 1, y: 64, z: 1, facing: 2, glow: true, kind: 'glow_item_frame' });
  ok('glow frame spawn packet carries 26.3 id 61', glowPkt.glow === true && glowPkt.name263 === 'minecraft:glow_item_frame' && glowPkt.entity263.id === 61);
  const hb = frameHitbox263({ x: 1, y: 64, z: 1, facing: 0, kind: 'item_frame' });
  ok('frame hitbox 0.75 x 0.75 x 0.0625 from 26.3 ItemFrame.createBoundingBox', Math.abs((hb.maxX - hb.minX) - 0.75) < 1e-9 && Math.abs((hb.maxY - hb.minY) - 0.75) < 1e-9 && Math.abs((hb.maxZ - hb.minZ) - 0.0625) < 1e-9);
  const hbMap = frameHitbox263({ x: 1, y: 64, z: 1, facing: 0, kind: 'item_frame', item: { id: 358, damage: 0, nbt: { MapId: 1 } } });
  ok('map-in-frame hitbox grows to 1.0 x 1.0 x 0.0625', Math.abs((hbMap.maxX - hbMap.minX) - 1.0) < 1e-9 && Math.abs((hbMap.maxY - hbMap.minY) - 1.0) < 1e-9 && Math.abs((hbMap.maxZ - hbMap.minZ) - 0.0625) < 1e-9);
  ok('legacy filled_map 358 detected', isFilledMapStack({ id: 358, damage: 3 }));
  ok('canonical filled_map itemId263 1238 detected', isFilledMapStack({ id: 1, itemId263: 1238 }));
  const mapInfo = frameMapInfo263({ rotation: 6, item: { id: 358, damage: 3, nbt: { MapId: 7 } } });
  ok('map in frame: map id 7, rotation % 4 = 2', mapInfo.isMap && mapInfo.mapId === 7 && mapInfo.rotationStep === 2, JSON.stringify(mapInfo));
}

// ---- 5. paintings: 51 real 26.3 variants -----------------------------------
{
  ok('51 painting variants', PAINTING_VARIANTS263.length === 51 && PAINTING_VARIANT_COUNT263 === 51);
  ok('painting variant ids unique', new Set(PAINTING_VARIANTS263.map((v) => v.id)).size === 51);
  const pe = paintingEntity263();
  ok('painting entity 94, 0.5x0.5', pe.id === 94 && pe.name === 'painting' && pe.width === 0.5 && pe.height === 0.5 && getEntity263ByName('painting').id === 94);
  let bad = 0;
  for (const v of PAINTING_VARIANTS263) {
    const png = path.join(root, 'app/assets/minecraft/textures/painting', v.id + '.png');
    if (!fs.existsSync(png)) { bad++; continue; }
    const buf = fs.readFileSync(png);
    const w = buf.readUInt32BE(16) / 16, h = buf.readUInt32BE(20) / 16;
    if (v.width !== w || v.height !== h || v.wPx !== w * 16 || v.hPx !== h * 16) bad++;
    if (v.name !== 'minecraft:' + v.id) bad++;
    if (!v.title || !v.author) bad++;
    if (!paintingVariant263(v.id) || !paintingVariant263(v.name)) bad++;
    if (v.width < 1 || v.width > 4 || v.height < 1 || v.height > 4) bad++;
  }
  ok('all 51 variants match PNG sizes, names, titles and bounds (1-4 blocks)', bad === 0, String(bad));
  ok('painting-variants JSON matches module data', JSON.stringify(paintingsJson.variants) === JSON.stringify(PAINTING_VARIANTS263) && paintingsJson.count === 51);
  ok('old 26 titles map (Kebab -> kebab, BurningSkull -> burning_skull)',
    paintingVariant263('Kebab')?.id === 'kebab' && paintingVariant263('BurningSkull')?.id === 'burning_skull');
  const pt = { eid: 3, x: 0, y: 64, z: 0, w: 4, h: 2, facing: 0, title: 'Changing', variant: 'changing' };
  const pp = paintingSpawnPacket263(pt);
  ok('painting spawn packet carries variant, size and 26.3 entity 94',
    pp.name === 'spawn_entity_painting' && pp.variant === 'changing' && pp.width === 4 && pp.height === 2 && pp.entity263.id === 94);
}

// ---- 6. display entities: 3 types, 4 billboard modes -----------------------
{
  ok('3 display entity names', DISPLAY_ENTITY_NAMES263.join(',') === 'item_display,block_display,text_display');
  for (const n of DISPLAY_ENTITY_NAMES263) {
    const d = displayType263(n);
    const e = getEntity263ByName(n);
    ok('display ' + n + ' is 26.3 entity ' + e.id + ' 0x0', d.entityId === e.id && d.width === 0 && d.height === 0 && d.entity263.id === e.id);
  }
  ok('4 billboard modes', DISPLAY_BILLBOARDS263.join(',') === 'fixed,vertical,horizontal,center');
  const sent = [];
  const s = { nextEid: 1000, tickN: 5, sent, send(p) { sent.push(p); } };
  const rec = createDisplay263(s, 'text_display', 1, 65, 2,
    '{billboard:"vertical",interpolation_duration:10,transformation:{translation:[0.25f,0.5f,0f],scale:[2f,2f,2f],left_rotation:[0f,0f,0f,1f],right_rotation:[0f,0f,0f,1f]},text:\'{"text":"Hi"}\'}');
  ok('text display created with 26.3 id 135', rec.entityId === 135 && rec.displayType === 'text' && rec.data.billboard === 'vertical');
  ok('text display transformation parsed', rec.data.transformation.translation[0] === 0.25 && rec.data.transformation.scale[0] === 2);
  ok('display spawn packet has 26.3 entity263', sent[0] && sent[0].name === 'spawn_entity_display' && sent[0].entity263.id === 135 && sent[0].entity263.width === 0);
  updateDisplay263(s, rec.eid, '{transformation:{translation:[1f,0.5f,0f],scale:[2f,2f,2f],left_rotation:[0f,0f,0f,1f],right_rotation:[0f,0f,0f,1f]}}');
  s.tickN = 10;
  const mid = sampleDisplay263(rec, 10, 0);
  ok('display interpolation midpoint translation x = 0.625', Math.abs(mid.transformation.translation[0] - 0.625) < 1e-6, JSON.stringify(mid.transformation.translation));
  ok('billboard fixed identity quaternion', billboardRotation263('fixed', 30, 10).join(',') === '0,0,0,1');
  ok('billboard center combines yaw and pitch', billboardRotation263('center', 30, 10).some((v, i) => i < 3 && Math.abs(v) > 1e-9));
  const bs = resolveBlockState263('minecraft:oak_stairs[facing=east,half=bottom,shape=straight,waterlogged=false]');
  ok('block display resolves a real 26.3 block state id', bs && typeof bs.state === 'number' && bs.state > 0 &&
    bare(bs.name) === 'oak_stairs' && bs.properties.facing === 'east', JSON.stringify(bs));
  {
    const s2 = { displays: s.displays };
    const packed = packDisplays263(s2);
    loadDisplays263(s2, packed);
    const first = [...s2.displays.values()][0];
    ok('display pack/load round trip', s2.displays.size === 1 && first.displayType === 'text' && first.data.billboard === 'vertical');
  }
}

// ---- 7. fishing bobber, real fishing tables and enchant pools --------------
{
  const bob = fishingBobberPacket263(44, 1, 2, 3, 1);
  ok('bobber packet carries 26.3 fishing_bobber id 160 0.25x0.25',
    bob.type === 90 && bob.name263 === 'minecraft:fishing_bobber' && bob.entity263.id === 160 && bob.entity263.width === 0.25 && bob.entity263.height === 0.25 &&
    getEntity263ByName('fishing_bobber').id === 160);
  ok('4 fishing tables', FISHING_TABLE_NAMES.join(',') === 'fishing,fish,junk,treasure' && Object.keys(FISHING263.tables).length === 4);
  const T = FISHING263.tables;
  ok('fishing 3 entries: junk 10/-2, treasure 5/+2, fish 85/-1',
    T.fishing.entries.length === 3 && T.fishing.entries[0].weight === 10 && T.fishing.entries[0].quality === -2 &&
    T.fishing.entries[1].weight === 5 && T.fishing.entries[1].quality === 2 && T.fishing.entries[1].condition === 'in_open_water' &&
    T.fishing.entries[2].weight === 85 && T.fishing.entries[2].quality === -1);
  ok('fish table has 4 entries (cod 60, salmon 25, tropical 2, puffer 13)',
    T.fish.entries.length === 4 && T.fish.entries.map((e) => e.name + ':' + e.weight).join(',') === 'cod:60,salmon:25,tropical_fish:2,pufferfish:13');
  ok('junk table has 13 entries', T.junk.entries.length === 13);
  ok('junk weights (lily_pad 17, ink_sac count 10 no weight, bamboo jungle-gated)',
    T.junk.entries.find((e) => e.name === 'lily_pad').weight === 17 &&
    T.junk.entries.find((e) => e.name === 'ink_sac').count === 10 &&
    T.junk.entries.find((e) => e.name === 'bamboo').condition === 'jungle_biome');
  ok('treasure table has 6 entries', T.treasure.entries.length === 6 &&
    ['name_tag', 'saddle', 'bow', 'fishing_rod', 'book', 'nautilus_shell'].every((n) => T.treasure.entries.some((e) => e.name === n)));
  ok('fishing JSON matches embedded data', JSON.stringify(fishingJson.tables) === JSON.stringify(T));
  let badItems = 0;
  for (const n of ['fish', 'junk', 'treasure']) for (const e of T[n].entries) if (!getItem263ByName(e.name)) badItems++;
  ok('all 23 fishing table items exist in mc263-items.json', badItems === 0, String(badItems));
  ok('luck adjusts top-level weights (luck 3: junk 4, treasure 11, fish 82)',
    effectiveWeight263(T.fishing.entries[0], 3) === 4 && effectiveWeight263(T.fishing.entries[1], 3) === 11 && effectiveWeight263(T.fishing.entries[2], 3) === 82);
  ok('featured fixture fish table matches fish.json',
    JSON.stringify(T.fish.entries.map((e) => [e.name, e.weight])) ===
    JSON.stringify(load('tests/fixtures/263-data/data/minecraft/loot_table/gameplay/fishing/fish.json').pools[0].entries.map((e) => [bare(e.name), e.weight])));
  ok('Luck of the Sea + luck + Lure timings', fishingLuck263({ nbt: { ench: [{ id: 61, lvl: 3 }] } }) === 3 &&
    fishingLuck263({ nbt: { ench: [{ id: 61, lvl: 3 }] } }, 2) === 5 && fishingLureSpeed263({ nbt: { ench: [{ id: 62, lvl: 2 }] } }) === 200 &&
    FISH_HOOK_TIMING.maxLife === 1200);
  ok('reel damage: 0 in flight, 1 on wait/bite', fishingReelDamage263({ state: 'fly' }) === 0 && fishingReelDamage263({ state: 'bite' }) === 1);
  // Roll 400 catches and confirm every one is a real 26.3 item.
  const names = new Set();
  const cats = new Set();
  let rollBad = 0;
  const rng = makeFishingRng(12345);
  for (let i = 0; i < 400; i++) {
    const r = rollFishingLoot263({ rng, luck: i % 4, inOpenWater: true, biome: i % 3 === 0 ? 'jungle' : 'plains' });
    if (!r || !r.item) { rollBad++; continue; }
    cats.add(r.category);
    names.add(r.item.name);
    if (!getItem263ByName(r.item.name)) rollBad++;
    if (!(r.item.count >= 1)) rollBad++;
  }
  ok('400 deterministic fishing rolls give real items and all 3 categories', rollBad === 0 && names.size >= 4 && cats.size === 3,
    `bad=${rollBad} names=${names.size} cats=${[...cats].join('/')}`);
  // Treasure bow / rod / book carry enchantments with valid pool entries and levels.
  const enchById = new Map(FISHING_ENCHANTS263.map((e) => [e.id, e]));
  ok('fishing enchant ids unique', enchById.size === FISHING_ENCHANTS263.length, String(FISHING_ENCHANTS263.length));
  const erng = makeFishingRng(77);
  let enchBad = 0;
  for (const e of T.treasure.entries) {
    if (!e.enchant_levels) continue;
    for (let i = 0; i < 12; i++) {
      const st = fishingStackForEntry263(e, erng);
      const list = st.nbt && (st.nbt.ench || st.nbt.StoredEnchantments);
      if (!Array.isArray(list) || !list.length) { enchBad++; continue; }
      for (const en of list) {
        const def = enchById.get(en.id);
        if (!def || en.lvl < 1 || en.lvl > def.max) enchBad++;
        const itemPoolName = st.name === 'enchanted_book' ? 'book' : st.name;
        if (def && !def.items.includes(itemPoolName)) enchBad++;
      }
    }
  }
  ok('treasure bow/rod/book enchant rolls use valid 26.3 enchant pool entries', enchBad === 0, String(enchBad));
}

// ---- 8. leash knot and lead-to-fence ---------------------------------------
{
  const knot = leashKnotEntity263();
  ok('leash_knot is 26.3 entity 77, 0.375x0.5', knot.id === 77 && knot.width === 0.375 && knot.height === 0.5 && getEntity263ByName('leash_knot').id === 77);
  ok('LEASH_KNOT_ENTITY263 constant matches registry', LEASH_KNOT_ENTITY263.id === knot.id && LEASH_KNOT_ENTITY263.name === 'leash_knot');
  const kp = leashKnotSpawnPacket263({ eid: 9, x: 3, y: 64, z: 4 });
  ok('leash knot spawn packet carries 26.3 entity 77', kp.type === 77 && kp.name263 === 'minecraft:leash_knot' && kp.entity263.id === 77 && kp.entity263.width === 0.375);
  ok('lead item legacy 420 and 26.3 name lead', isLead263({ id: 420, damage: 0 }) && isLead263({ id: 1, name: 'lead' }));
  const cells = new Map();
  const wk = (x, y, z) => x + ',' + y + ',' + z;
  const s = {
    sent: [], nextEid: 500, tickN: 1, rules: { doEntityDrops: true }, waterlogged: new Set(),
    pos: { x: 5.5, y: 64, z: 5.5, yaw: 0, pitch: 0 },
    sent_log: [], dropped: [],
    send(p) { this.sent.push(p); },
    getBlock(x, y, z) { return cells.get(wk(x, y, z)) || 0; },
    spawnDrop(x, y, z, it) { this.dropped.push(it); },
    itemId263ForDrop(n) { return n === 'lead' ? 420 : null; },
    markDirty() {},
    mobs: { list: new Map([[1, { id: 1, type: 90, x: 5.5, y: 64, z: 5.5, health: 10, width: 0.9, height: 0.9 }]]), HOSTILE: new Set() },
  };
  cells.set(wk(6, 64, 6), (85 << 4)); // oak fence (1.8 id 85)
  ok('fence detection via 26.3 block name', isFenceAt263(s, 6, 64, 6) === true && isFenceAt263(s, 5, 64, 5) === false);
  const lead = { id: 420, count: 1, damage: 0, nbt: null };
  const r1 = useLeadOnTarget263(s, 1, lead);
  ok('lead on mob leashes it to the player', r1.handled && r1.action === 'leashed' && s.mobs.list.get(1).leashHolder?.type === 'player' && s.sent.some((p) => p.name === 'attach_entity' && p.leash === true && p.vehicleId === 1));
  ok('lead on fence ties the mob and emits a knot', useLeadOnFence263(s, 6, 64, 6, lead) && s.mobs.list.get(1).leashHolder?.type === 'fence' &&
    s.mobs.list.get(1).leashHolder.x === 6 && s.sent.some((p) => p.name === 'spawn_entity' && p.type === 77 && p.entity263.id === 77));
  ok('leash knot persists in pack/load', packLeashKnots263(s).length === 1 && (() => { const t = {}; loadLeashKnots263(t, packLeashKnots263(s)); return t.leashKnots.get('6,64,6')?.x === 6; })());
  // Snap past 12 blocks: lead drops, knot clears.
  s.mobs.list.get(1).x = 40.5;
  const st = tickLeash263(s);
  ok('leash snaps past 12 blocks: mob freed, lead dropped', st.snapped === 1 && s.mobs.list.get(1).leashHolder === null && s.dropped.some((d) => d.id === 420), JSON.stringify(st));
}

// ---- 9. area effect cloud --------------------------------------------------
{
  const ce = cloudEntity263();
  ok('area_effect_cloud is 26.3 entity 3, 6x0.5', ce.id === 3 && ce.name === AREA_CLOUD263_NAME && ce.width === 6 && ce.height === 0.5 && getEntity263ByName('area_effect_cloud').id === 3);
  ok('lingering cloud: radius 3, duration 600, wait 10, reapply 20, -0.5 on use, -0.005/tick, scale 0.25',
    LINGERING_CLOUD263.radius === 3 && LINGERING_CLOUD263.duration === 600 && LINGERING_CLOUD263.waitTime === 10 &&
    LINGERING_CLOUD263.reapplicationDelay === 20 && LINGERING_CLOUD263.radiusOnUse === -0.5 &&
    Math.abs(LINGERING_CLOUD263.radiusPerTick + 0.005) < 1e-12 && LINGERING_CLOUD263.potionDurationScale === 0.25);
  ok('AreaEffectCloud defaults', AREA_CLOUD_DEFAULTS263.radius === 3 && AREA_CLOUD_DEFAULTS263.duration === -1 &&
    AREA_CLOUD_DEFAULTS263.waitTime === 20 && AREA_CLOUD_DEFAULTS263.reapplicationDelay === 20 && AREA_CLOUD_DEFAULTS263.timeBetweenApplications === 5);
  const c = lingeringCloud263(0.5, 64.5, 0.5, { effects: [{ id: 19, duration: 900, amplifier: 0 }], color: 0x2e9b4a });
  ok('lingering cloud record fields', c.r === 3 && c.duration === 600 && c.effects.length === 1 && c.color === 0x2e9b4a);
  ok('cloud scales effect duration by 0.25 (poison 900 -> 225)', cloudEffects263(c)[0].duration === 225);
  const sent = [];
  const s = { nextEid: 900, sent, send(p) { sent.push(p); }, lingered: new Map() };
  const sp = spawnLingeringCloud263(s, 0.5, 64.5, 0.5, { effects: [{ id: 19, duration: 900, amplifier: 0 }], color: 0x2e9b4a });
  const pkt = sent.find((p) => p.name === 'spawn_entity_cloud');
  ok('cloud spawn packet is 26.3 area_effect_cloud 3', pkt && pkt.entity263.id === 3 && pkt.entity263.width === 6 && pkt.radius === 3 && pkt.duration === 600 && pkt.waitTime === 10);
  ok('cloud spawn sends entity_effect particles (26.3 holder id 28) and break sound', sent.some((p) => p.name === 'world_particles' && p.particleId === 28) &&
    sent.some((p) => p.name === 'named_sound_effect' && p.soundName === 'entity.splash_potion.break'));
  const packed = packClouds263(s);
  ok('cloud pack keeps radius/duration/effects', packed.length === 1 && packed[0].r === 3 && packed[0].duration === 600 && packed[0].effects[0].id === 19);
  const s2 = {}; loadClouds263(s2, packed);
  ok('cloud load restores the record', s2.lingered.size === 1 && [...s2.lingered.values()][0].r === 3);
  void sp;
}

// ---- 10. conduit: 4 tag blocks, 42 positions, 16 min, range 32..96 --------
{
  ok('conduit frame tag matches 26.3 fixture conduit_effect_block', CONDUIT_FRAME_TAG263.slice().sort().join(',') === conduitTag.values.map(bare).sort().join(',') &&
    CONDUIT_FRAME_TAG263.length === 4);
  ok('42 conduit frame positions, unique', CONDUIT_FRAME_POSITIONS263.length === 42 && new Set(CONDUIT_FRAME_POSITIONS263.map((p) => p.join(','))).size === 42);
  ok('conduit thresholds 16 active / 42 hunting / effect 29 / 260 ticks / 40 tick refresh',
    CONDUIT_MIN_ACTIVE === 16 && CONDUIT_MIN_KILL === 42 && CONDUIT_EFFECT_ID === 29 && CONDUIT_EFFECT_DURATION === 260 && CONDUIT_REFRESH_TICKS === 40);
  ok('conduit range table 16..42 -> 32..96',
    [[16, 32], [20, 32], [21, 48], [27, 48], [28, 64], [34, 64], [35, 80], [41, 80], [42, 96]].every(([n, r]) => conduitRange263(n) === r));
  const cells = new Map();
  const wk = (x, y, z) => x + ',' + y + ',' + z;
  const CX = 10, CY = 64, CZ = 10;
  for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) cells.set(wk(CX + dx, CY + dy, CZ + dz), 8 << 4);
  cells.set(wk(CX, CY, CZ), 278 << 4);
  const s = {
    blocks: blocks18, dim: 0, getBlock(x, y, z) { return cells.get(wk(x, y, z)) || 0; },
    waterlogged: new Set(['0:' + wk(CX, CY, CZ)]), conduits: new Map(),
  };
  ok('dry/empty frame: inactive with 0 frames', conduitUpdate263(s, CX, CY, CZ).count === 0 && !conduitUpdate263(s, CX, CY, CZ).active);
  for (const p of CONDUIT_FRAME_POSITIONS263.slice(0, 15)) cells.set(wk(CX + p[0], CY + p[1], CZ + p[2]), 168 << 4);
  ok('15 prismarine frames + 3x3x3 water: 15 frames, inactive', conduitFrameCount263(s, CX, CY, CZ) === 15 && !conduitUpdate263(s, CX, CY, CZ).active);
  const p16 = CONDUIT_FRAME_POSITIONS263[15];
  cells.set(wk(CX + p16[0], CY + p16[1], CZ + p16[2]), 168 << 4);
  const u16 = conduitUpdate263(s, CX, CY, CZ);
  ok('16 frames: active, not hunting', u16.count === 16 && u16.active === true && u16.hunting === false && u16.water === true);
  for (const p of CONDUIT_FRAME_POSITIONS263.slice(16)) cells.set(wk(CX + p[0], CY + p[1], CZ + p[2]), 169 << 4);
  const u42 = conduitUpdate263(s, CX, CY, CZ);
  ok('42 frames (prismarine + sea lantern): hunting', u42.count === 42 && u42.active && u42.hunting);
  cells.delete(wk(CX + 1, CY + 1, CZ + 1));
  ok('one missing water cell deactivates even with 42 frames', !conduitUpdate263(s, CX, CY, CZ).active);
  ok('conduit pack/load keeps active/target', (() => {
    const a = { tickN: 100, conduits: new Map([['10,64,10', { active: true, hunting: true, target: 7, nextAmbientSound: 120, tickCount: 9 }]]) };
    const packed = packConduits263(a);
    const b = { tickN: 100 };
    loadConduits263(b, packed);
    const c = b.conduits.get('10,64,10');
    return packed['10,64,10'].nextAmbientIn === 20 && c.active === true && c.hunting === true && c.target === 7 && c.nextAmbientSound === 120;
  })());
  // Tick driver smoke: activation sound + effect on a wet player in range.
  {
    const s2 = { ...s, sent: [], tickN: 40, random: () => 0.5, pos: { x: 11.5, y: CY, z: 10.5, yaw: 0, pitch: 0 },
      mobs: { list: new Map(), HOSTILE: new Set([54]), hurt() {} }, raining: false, thundering: false,
      send(p) { this.sent.push(p); }, addFx(id, dur, amp) { this.effects = (this.effects || []).concat([{ id, dur, amp }]); },
      markDirty() {}, setBlock() {} };
    cells.set(wk(CX + 1, CY + 1, CZ + 1), 8 << 4);
    s2.conduits = new Map([[wk(CX, CY, CZ), { active: false }]]);
    conduitsTick263(s2);
    const c = s2.conduits.get(wk(CX, CY, CZ));
    ok('conduit tick activates with 42 frames and gives Conduit Power 260', c.active === true && c.hunting === true &&
      s2.sent.some((p) => p.name === 'named_sound_effect' && p.soundName === 'block.conduit.activate') &&
      (s2.effects || []).some((e) => e.id === 29 && e.dur === 260));
  }
}

console.log(`other-entities263: ${passed} passed, ${failed} failed`);
if (failed) {
  for (const f of failures.slice(0, 40)) console.log('  FAIL ' + f);
  process.exit(1);
}
