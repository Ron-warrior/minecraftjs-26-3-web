// Integrated singleplayer server: authoritative local world for the client.
// Feeds the client decoded clientbound packet OBJECTS (same shapes as
// net/packets.js) and reads client packets via FakeConn (transport.js).
// World data comes from local/worldgen.js; containers reuse the client's own
// Inventory/ContainerWindow classes with a stub game so predictions agree.
import { createGenerator } from './worldgen.js';
import { createGenerator263Adapter, buildBiomeMap } from './gen263.js';
import { generatorForSave } from './generator-choice.js';
import { orderedChunks, spawnPregenOrder } from './chunk-priority.js';
import { SpawnCache, spawnCacheSignature } from './spawn-cache.js';

import { genTrees, genTaiga2, genForest, genSavanna, genCanopy, genMegaPine, genMegaJungle, genBigTree } from './vanilla/decorate.js';
import { createNetherGenerator } from './nethergen.js';
import { createEndGenerator } from './endergen.js';
import { createNether263Generator, createEnd263Generator } from './vanilla26/nether-end-wasm263.js';
import { serializeChunk, serializeChunk263, expandSurfaceBiomes263, surfaceFromFullBiomes263 } from './chunkio.js';
import { FakeConn } from './transport.js';
import { Inventory, ContainerWindow, copy } from '../modules/shared.js';
import { initBiomes263, biomeCount263, initTint263, mapPixelRgb263, MAP_BASE_COLORS, LEGACY_WATER_MAP } from '../modules/shared.js';
import { getPotionEffects, DownloadingTerrainScreen } from '../modules/shared.js';
import { craftResult, bannerItem, bannerBaseOf, bannerPatternsOf, fwFlightOf, shulkerItem, shulkerSlotsOf } from '../modules/shared.js';
import { blockStateFor } from '../lib/blocktable263.js';
import { chunkRandom, seedString } from './random.js';
import { emitModEvent, runModCommand, runModDispenser, tickModBlockEntities, spawnModBlockEntity, removeModBlockEntity, modBlockEntityFor, modLootDrops, modQualifiedName, modSmeltingFor, modPlacementOf, modBlockEntityData, setModBlockEntityData } from '../modules/shared.js';
import { pasteMapped, undoPaste } from './schematic-paste.js';
import {
  writeLevelDat, writeRegions, readRegion, buildWorldArchive, readWorldArchive, encodeBase64,
  NbtByte, NbtInt, NbtFloat, NbtDouble, NbtList, NBT_TAG,
} from '../modules/shared.js';
import {
  itemToNbt, itemFromNbt, scoreboardToNbt, scoreboardFromNbt,
  advancementsToJson, advancementsFromJson, mapToNbt, mapFromNbt,
  poiToRegion, poiFromRegion, offlineUuid, writeNbt, readNbt, plain,
  shulkerBoxEntity, shulkerSlotsFromEntity,
} from '../modules/shared.js';

// Points of interest a vanilla world records, and the vanilla type each block
// gets. Workstation types are the job-site names vanilla uses (armorer for a
// blast furnace, and so on); beds carry no colour in a POI record, so every
// bed colour maps to minecraft:bed. A crafting table, a plain furnace and an
// enchanting table are not vanilla POI blocks, so they are not written.
const POI_WORKSTATIONS = {
  blast_furnace: 'minecraft:armorer', smoker: 'minecraft:butcher',
  cartography_table: 'minecraft:cartographer', fletching_table: 'minecraft:fletcher',
  composter: 'minecraft:farmer', barrel: 'minecraft:fisherman',
  lectern: 'minecraft:librarian', cauldron: 'minecraft:leatherworker',
  loom: 'minecraft:shepherd', stonecutter: 'minecraft:mason',
  smithing_table: 'minecraft:toolsmith', grindstone: 'minecraft:weaponsmith',
  brewing_stand: 'minecraft:cleric', bell: 'minecraft:meeting',
  beehive: 'minecraft:beehive', bee_nest: 'minecraft:bee_nest',
  lodestone: 'minecraft:lodestone', lightning_rod: 'minecraft:lightning_rod',
  nether_portal: 'minecraft:nether_portal', respawn_anchor: 'minecraft:respawn_anchor',
};
import { decodeBase64 } from '../modules/shared.js';
import { blocks as regBlocks } from '../modules/shared.js';
import { staticCollisionBoxes } from '../modules/shared.js';
import { Mobs, mobName263 } from './mobs.js';
import { legacyTypeForEggItem } from '../lib/spawn-eggs263.js';
import {
  potDecorationsFromItem263, potDecorationsFromNbt263, potDecorationsDefault263,
  normalizePotDecorations263, potDecorationsNbt263, potBlockEntityNbt263,
} from '../lib/potDecorations263.js';
import { bowCharge, chargeCanFire, bowArrowSpeed, powerBaseDamage, arrowDamage, critBonus, isCritical, punchPush, FLAME_TICKS, flameIgnores, arrowStep, aimVelocity, ARROW_BASE_DAMAGE, ARROW_STUCK_TICKS, TIPPED_REVERT_TICKS, tippedDuration, SPECTRAL_GLOWING_TICKS, EFFECT_GLOWING, DISPENSER_SPEED, DISPENSER_INACCURACY, MAX_USE_TICKS } from './vanilla/arrow.js';
import { addEffect, newEffects, effectAmp, hasEffect, tickEffects, packEffects, unpackEffects } from './vanilla/effects.js';
import { applyInfestedOnHurt, applyDeathEffects } from './vanilla/potion-effects263.js';
import { blastBlocks, blockExposure, blastDamage, blastKnockback, entityBox } from './vanilla/explosion.js';

// Arrow items: plain (1.8 id), spectral + tipped (post-1.8 ids the engine
// already uses for other newer items). Tipped arrows carry the potion in the
// damage value because this engine's potions are 1.8 damage-value potions.
const ARROW_ITEM = 262, SPECTRAL_ARROW_ITEM = 439, TIPPED_ARROW_ITEM = 440;
const isArrowItem = (id) => id === ARROW_ITEM || id === SPECTRAL_ARROW_ITEM || id === TIPPED_ARROW_ITEM;
// Lingering potion item (brewed from a splash potion + dragon's breath). It
// carries its potion in the damage value like the splash potion, so the same
// payload reader serves both.
const LINGERING_POTION_ITEM = 441;
// The spectral enchant has no vanilla numeric id; this project models it as
// enchant id 200. A bow that carries it makes every arrow spectral.
const SPECTRAL_ENCH_ID = 200;
const plainArrowItem = () => ({ id: ARROW_ITEM, count: 1, damage: 0, nbt: null });
const ARTHROPODS = [52, 59, 60, 67];

// Saved AI state for the 39 added 26.3 mobs (ids 121..159). The live mob
// pack/restore path keeps persistent fields; these extra keys are the state
// machines used by ai-*.js so a reload continues the same AI behaviour.
export const MOB_AI_PERSIST_KEYS263 = Object.freeze([
  'aiState', 'aiT', 'aiCd', 'aiCd2', 'aiVar', 'aiX', 'aiZ', 'aiAnger', 'aiZombT',
  'atkCd', 'biteCd', 'bucketed', 'carriedItem', 'chestOpen', 'clientAnger',
  'coldCd', 'coldHits', 'converting', 'cureT', 'dataFinalized', 'despawnT',
  'digCd', 'digs', 'dodgeCd', 'dodgeCount', 'dodgeT', 'dodgeX', 'dodgeZ',
  'drinkCd', 'eatCount', 'foxSleeping', 'frogHurt', 'frogT', 'fromBucket',
  'glowT', 'goatT', 'grazeT', 'hasNectar', 'headbutts', 'homeX', 'homeY', 'homeZ',
  'hornBreak', 'horns', 'hurts', 'jetCd', 'jumpCd', 'lastSeed', 'lastSeedBiome',
  'leapCd', 'lilyCd', 'llamasSpawned', 'longJumps', 'magmaCd', 'magmaEaten',
  'metaVariant', 'mouthItem', 'oxidized', 'pandaT', 'passenger2', 'playDeadT',
  'provoked', 'ramCd', 'ramDirX', 'ramDirZ', 'retreatT', 'rider', 'rollCd',
  'rolled', 'rolls', 'scuteCd', 'seat2', 'shellT', 'sitRequested', 'sneezeCd',
  'sneezes', 'sniffT', 'specialType', 'statue', 'tongueKind', 'tongueT',
  'tongueTarget', 'traderId', 'trap', 'unhappy', 'wp', 'wpT', 'windCd',
  'crushCd', 'boomCd', 'animT', 'roarCd', 'throwCd', 'spellCd', 'life', 'phase',
  'swoopCd', 'hitCd', 'ageLocked',
]);
const MOB_AI_PERSIST_SET263 = new Set(MOB_AI_PERSIST_KEYS263);

// Attach the added-mob AI state to a packed mob record (JSON-safe).
export function packMobAI263(m, o) {
  if (!m || !o || !(m.type >= 121 && m.type <= 159)) return o;
  const ai = {};
  for (const k of MOB_AI_PERSIST_KEYS263) {
    const v = m[k];
    if (v === undefined || typeof v === 'function' || typeof v === 'symbol') continue;
    if (typeof v === 'number') { if (Number.isFinite(v)) ai[k] = v; continue; }
    if (typeof v === 'string' || typeof v === 'boolean' || v === null) { ai[k] = v; continue; }
    if (typeof v === 'object') { try { ai[k] = JSON.parse(JSON.stringify(v)); } catch {} }
  }
  if (Object.keys(ai).length) o.ai263 = ai;
  return o;
}

// Re-apply the saved added-mob AI state after Mobs.restoreMob() (spawn defaults
// already ran; saved values win so the round trip is exact).
export function applyMobAI263(m, o) {
  if (!m || !o || !o.ai263 || typeof o.ai263 !== 'object') return m;
  for (const [k, v] of Object.entries(o.ai263)) {
    if (!MOB_AI_PERSIST_SET263.has(k)) continue;
    if (v && typeof v === 'object') { try { m[k] = JSON.parse(JSON.stringify(v)); } catch {} }
    else m[k] = v;
  }
  return m;
}
import { Reader, Writer } from '../modules/shared.js';
import { TAG, nbt, simplify } from '../modules/shared.js';
import { PistonStructure, FACING as PFACING, canPush as pistonCanPush, mobilityOf as pistonMobilityOf, isPistonName as pistonIsPistonName, pistonFlagsOf } from './pistons.js';
import { loadMcrs, mcrsSync } from '../../mcrs/loader.js';
import { createWasmSim263 } from './vanilla26/sim-wasm263.js';
import { createEntityWasm263 } from './vanilla26/entity-wasm263.js';
import * as SND263 from './vanilla26/sounds263.js';
import { toggleSoundEvent263, redstoneClickEvent263 } from '../audio/sound263.js';
import { itemToRow, rowToItem, mobToRow, projectileToRow, projectileApplyRow, eventToLive } from './vanilla26/entity-rows263.js';
import { state263At as gameplayState263At, block263At as gameplayBlock263At, blockDef263At as gameplayBlockDef263At, blockName263At as gameplayBlockName263At, setState263At as gameplaySetState263At } from './vanilla26/gameplay263.js';
// Item 3: real 26.3 other entities (server delegates).
import { boatInfoForStack, boatInfoByName, boatSpawnPacket, placeBoat263, spawnBoats263, boatsTick263, tryBoardBoat263, dismountBoat263, boatUse263, openBoatChest263, syncBoatWindows263, boatBreakHit263, boatBreak263, packBoats263, loadBoats263, boatSaveNbt263 } from './vanilla26/boats263.js';
import { cartInfoForStack, cartTypeOf263, cartItemOf263, spawnCarts263, spawnCmdCart263, summonCart263, placeCart263, useCart263, openCartChest263, syncCartWindows263, cartSlotsAt263, suckCart263, fuelCart263, tryBoardCart263, dismountCart263, cartPunch263, cartBreak263, cartMove263, cartDerailed263, cartsTick263, packCarts263, loadCarts263, cartNbt263, cartSpawnPacket, cartMetaValues263, syncCartMeta263 } from './vanilla26/minecarts263.js';
import { isPaintingStack, paintingAt263, paintingLoc263, paintingVariants263, paintingVariant263, paintingSpawnPacket263, paintingFoot263, paintingFits263, placePainting263, breakPainting263, popPaintings263, spawnPaintings263, packPaintings263, loadPaintings263, paintingNbt263, frameAt263, frameMeta263, frameKindForName, frameSpawnPacket263, spawnFrames263, placeFrame263, frameUse263, frameHit263, popFrames263, packFrames263, loadFrames263, frameNbt263, frameInfoForStack } from './vanilla26/frames-paintings263.js';
import { fishingLuck263, fishingLureSpeed263, fishingWaitTicks263, fishingHookedTicks263, fishingNibbleTicks263, rollFishingLoot263, fishingStackToLive263, fishingOpenWater263, fishingBiomeAt263, fishingBobberPacket263, fishingReelDamage263, sendBobberMeta263 } from './vanilla26/fishing263.js';
import { rollStructureLoot } from './vanilla26/loot-structure263.js';
import { baseEntityValues263, baseLivingValues263, metaSnapshot263, metaPatch263, sendMetaDiff263, spawnMeta263, simpleStack263 } from './vanilla26/other-meta263.js';
import { sendMobMeta263 } from './vanilla26/mob-meta263.js';
import { isLead263, isShears263, leashKnotSpawnPacket263, fenceKnotAt263, useLeadOnTarget263, useLeadOnFence263, cutLeash263, bindPlayerMobs263, tickLeash263, spawnLeashKnots263, spawnLeashLinks263, leashableTargets263, packLeashKnots263, loadLeashKnots263, packLeashLinks263, loadLeashLinks263, leashKnotNbt263 } from './vanilla26/leash263.js';
import { lingeringDuration263, spawnLingeringCloud263, spawnCloud263, lingeredPuff263, lingeredTick263, packClouds263, loadClouds263, spawnClouds263, cloudNbt263 } from './vanilla26/area-cloud263.js';
import { createDisplay263, displayTick263, spawnDisplays263, packDisplays263, loadDisplays263, displayNbt263 } from './vanilla26/display263.js';
import { conduitFrameCount263, conduitsTick263, packConduits263, loadConduits263 } from './vanilla26/conduit263.js';
import { initIds263, isIds263Ready, itemName263, itemId263, entityName263, blockState263FromCell, cellFromState263, getBiome263, initInventory263, normalizeItemStack263, toStack263 as toStackObj263, inventoryTo263, initBlocks263, blockForState, describeState263, stateWith263, isAir263 } from '../modules/shared.js';
import { setEngineCore, getEngineCore, setEngineDeps } from './vanilla26/engine-wasm263.js';
import { initCodecWasm, codecWasmStats } from '../modules/shared.js';
import { pairs as SLAB_PAIRS, blocks as SHARED_BLOCKS, staticCollisionBoxes as SHARED_BOXES } from '../modules/shared.js';
import * as TAGS263 from './vanilla26/tags263.js';
import * as MINING263 from './vanilla26/mining263.js';
import * as DMG263 from './vanilla26/damage263.js';
import * as ENCH263 from './vanilla26/enchant263.js';
import * as ITEMTAGS263 from './vanilla26/item-tags263.js';
import * as ETAGS263 from './vanilla26/entity-tags263.js';

const SEA = 63;
const SAVE_INTERVAL = 20 * 10; // ticks

// ---- Real 26.3 entity metadata values for non-mob entities ----------------
function itemMetaValues263(stack) {
  return { ...baseEntityValues263({}), DATA_ITEM: stack || null };
}
function orbMetaValues263(o) {
  return { ...baseEntityValues263({}), DATA_VALUE: (o && o.value ? o.value : 0) | 0 };
}
function arrowMetaValues263(a, color = 0) {
  const spectral = !!a.spectral;
  const stuck = !!a.stuck;
  const values = {
    ...baseEntityValues263({}),
    ID_FLAGS: stuck ? 0 : (a.crit ? 1 : 0),
    PIERCE_LEVEL: stuck ? 0 : (a.punch | 0),
    IN_GROUND: stuck,
  };
  if (!spectral) values.ID_EFFECT_COLOR = color | 0;
  return values;
}
function tntMetaValues263(t) {
  // PrimedTnt.DATA_BLOCK_STATE_ID is the real 26.3 BLOCK_STATE id of TNT
  // (blockStateFor returns a {name, properties} record, not a state id).
  let stateId = 0;
  try { stateId = stateWith263('tnt', { unstable: false }) | 0; } catch { stateId = 0; }
  return { ...baseEntityValues263({}), DATA_FUSE_ID: t.fuse | 0, DATA_BLOCK_STATE_ID: stateId };
}
function armorStandMetaValues263(st) {
  const pose = (p) => ({ x: num3(p && p.x), y: num3(p && p.y), z: num3(p && p.z) });
  function num3(v) { return Number.isFinite(v) ? v : 0; }
  return {
    ...baseLivingValues263({ customName: st.name || null, customNameVisible: !!st.name, health: 20 }),
    DATA_CLIENT_FLAGS: (st.clientFlags | 0) & 0xff,
    DATA_HEAD_POSE: pose(st.headPose),
    DATA_BODY_POSE: pose(st.bodyPose),
    DATA_LEFT_ARM_POSE: pose(st.leftArmPose),
    DATA_RIGHT_ARM_POSE: pose(st.rightArmPose),
    DATA_LEFT_LEG_POSE: pose(st.leftLegPose),
    DATA_RIGHT_LEG_POSE: pose(st.rightLegPose),
  };
}
function stackIdForMeta263(self, name, fallbackId) {
  try {
    const r = self && typeof self.itemId263ForDrop === 'function' ? self.itemId263ForDrop(name) : null;
    if (r !== null && r !== undefined) return r | 0;
  } catch {}
  return fallbackId | 0;
}

// URL flag / override lookup that also works for the harness mock objects
// that call LocalServer.prototype methods directly (no prototype).
function entityPathFor(self, kind) {
  const ov = self ? (kind === 'mobs' ? self.mobsPathOverride : kind === 'items' ? self.itemsPathOverride : self.projPathOverride) : null;
  if (ov) return ov === 'js' ? 'js' : 'auto';
  if (self) {
    const fn = kind === 'mobs' ? self.mobsPath : kind === 'items' ? self.itemsPath : self.projPath;
    if (typeof fn === 'function' && fn !== LocalServer.prototype.mobsPath && fn !== LocalServer.prototype.itemsPath && fn !== LocalServer.prototype.projPath) {
      try { return fn.call(self); } catch {}
    }
  }
  try {
    const p = kind === 'mobs' ? 'mobs' : kind === 'items' ? 'items' : 'proj';
    return new URL(location.href).searchParams.get(p) === 'js' ? 'js' : 'auto';
  } catch { return 'auto'; }
}

// Legacy 1.8 item name -> real 26.3 item/block name (checked by
// tools/check-registry263.mjs --strict).
const RENAME = {
  fish: 'cod', cooked_fish: 'cooked_cod', log: 'oak_log', log2: 'dark_oak_log',
  planks: 'oak_planks', wool: 'white_wool', wooden_door: 'oak_door',
  wooden_pressure_plate: 'oak_pressure_plate', wooden_button: 'oak_button',
  wooden_slab: 'oak_slab', stone_slab: 'stone_slab', tallgrass: 'short_grass',
  reeds: 'sugar_cane', grass: 'grass_block', snow_layer: 'snow',
  empty_map: 'map', firework_charge: 'firework_star', paper: 'paper',
  sapling: 'oak_sapling', leaves: 'oak_leaves', leaves2: 'acacia_leaves',
  noteblock: 'note_block', golden_rail: 'powered_rail', web: 'cobweb',
  deadbush: 'dead_bush', yellow_flower: 'dandelion', red_flower: 'poppy',
  brick_block: 'bricks', mob_spawner: 'spawner', lit_pumpkin: 'jack_o_lantern',
  stained_glass: 'white_stained_glass', trapdoor: 'oak_trapdoor',
  monster_egg: 'infested_stone', stonebrick: 'stone_bricks', melon_block: 'melon',
  fence: 'oak_fence', fence_gate: 'oak_fence_gate', waterlily: 'lily_pad',
  quartz_ore: 'nether_quartz_ore', stained_hardened_clay: 'white_terracotta',
  stained_glass_pane: 'white_stained_glass_pane', slime: 'slime_block',
  carpet: 'white_carpet', hardened_clay: 'terracotta', double_plant: 'sunflower',
  stone_slab2: 'red_sandstone_slab', concrete: 'white_concrete',
  concrete_powder: 'white_concrete_powder', sign: 'oak_sign', boat: 'oak_boat',
  dye: 'ink_sac', bed: 'white_bed', speckled_melon: 'glistering_melon_slice',
  spawn_egg: 'pig_spawn_egg', skull: 'skeleton_skull', fireworks: 'firework_rocket',
  netherbrick: 'nether_brick', banner: 'black_banner',
  record_13: 'music_disc_13', record_cat: 'music_disc_cat',
  record_blocks: 'music_disc_blocks', record_chirp: 'music_disc_chirp',
  record_far: 'music_disc_far', record_mall: 'music_disc_mall',
  record_mellohi: 'music_disc_mellohi', record_stal: 'music_disc_stal',
  record_strad: 'music_disc_strad', record_ward: 'music_disc_ward',
  record_11: 'music_disc_11', record_wait: 'music_disc_wait',
  double_purpur_slab: 'purpur_slab', end_bricks: 'end_stone_bricks',
  grass_path: 'dirt_path', end_gateway: 'end_stone_bricks', frosted_ice: 'ice',
  beetroots: 'beetroot', magma: 'magma_block', kelp_plant: 'kelp',
  tall_seagrass: 'seagrass', double_prismarine_slab: 'prismarine_slab',
  scute: 'turtle_scute',
};

// Block ids (vanilla 1.8; asserted against data/blocks.json at boot).
// Block ids the save needs extra state for (engine ids from app/data/blocks.json).
const STAIR_LIKE_IDS = new Set([53, 67, 108, 109, 114, 128, 134, 135, 136, 156, 163, 164, 180, 204, 280]);
const FENCE_LIKE_IDS = new Set([85, 113, 188, 189, 190, 191, 192]);
const WALL_IDS = new Set([139]);
const PANE_IDS = new Set([101, 102, 160]);
const TRAPDOOR_IDS = new Set([96, 167, 293, 294, 295, 296, 297]);
const WATERLOG_IDS = new Set([43, 44, 125, 126, 205, 206, 281, 282,
  ...STAIR_LIKE_IDS, ...FENCE_LIKE_IDS, ...WALL_IDS, ...PANE_IDS, ...TRAPDOOR_IDS]);
// blocks a fence or wall connects to: fences, walls, panes and full cubes
const FENCE_CONNECT_IDS = new Set([...FENCE_LIKE_IDS, ...WALL_IDS, ...PANE_IDS, 1, 2, 3, 4, 5, 7, 17, 18, 19, 20, 24, 35, 41, 42, 45, 46, 48, 49, 52, 54, 57, 58, 61, 62, 73, 74, 79, 80, 82, 84, 87, 89, 98, 103, 110, 112, 121, 125, 126, 133, 137, 152, 155, 159, 162, 168, 169, 172, 173, 174, 179, 181, 206]);

const EFFECT_COLORS = {1: 0x7cafc6, 2: 0x5a6c81, 3: 0xd9c043, 4: 0x4a4217, 5: 0x932423, 6: 0xf82423, 7: 0x430a09, 8: 0x22ff4c, 9: 0x551d4a, 10: 0xcd5cab, 11: 0x99453a, 12: 0xe49a3a, 13: 0x2e5299, 14: 0x7f8392, 15: 0x1f1f23, 16: 0x1f1fa1, 17: 0x587653, 18: 0x484d48, 19: 0x4e9331, 20: 0x352a27, 21: 0xf87d23, 22: 0x2552a5, 23: 0xf82423, 29: 0x1dc5d1, 30: 0x7dd4ff};

const B = {
  AIR: 0, STONE: 1, GRASS: 2, DIRT: 3, COBBLE: 4, BEDROCK: 7,
  WATER: 8, WATER_S: 9, LAVA_S: 11, SAND: 12, GRAVEL: 13,
  LOG: 17, LOG2: 162, LEAVES: 18, LEAVES2: 19,
  TALLGRASS: 31, DEADBUSH: 32, FLOWER_Y: 37, FLOWER_R: 38,
   TORCH: 50, CHEST: 54, CRAFTING: 58, FURNACE: 61,   FURNACE_LIT: 62,
  // Post-1.8 single-id furnaces (B5): lit state is a separate id like 61/62
  BLAST_FURNACE: 334, BLAST_FURNACE_LIT: 335, SMOKER: 336, SMOKER_LIT: 337,
  CAMPFIRE: 1029, SOUL_CAMPFIRE: 1030,
  ANCIENT_DEBRIS: 329, NETHER_GOLD_ORE: 330, BASALT: 331, BLACKSTONE: 333,
   ENDER: 130,
   SIGN_STAND: 63, SIGN_WALL: 68, BED: 26, DOOR_WOOD: 64, DOOR_IRON: 71,
   DOOR_SPRUCE: 193, DOOR_BIRCH: 194, DOOR_JUNGLE: 195, DOOR_ACACIA: 196, DOOR_DARK: 197,
  LADDER: 65, RAILS: 66, SLAB: 44, SLAB2: 126, SLAB_FULL: 43,
  STAIRS_WOOD: 53, STAIRS_COBBLE: 67, STAIRS_BRICK: 108,
  LEVER: 69, BUTTON_STONE: 77, BUTTON_WOOD: 143,
  PLATE_STONE: 70, PLATE_WOOD: 72, PLATE_GOLD: 148, PLATE_IRON: 147,
  SENSOR: 151, SENSOR_INV: 178,
  WIRE: 55, TORCH_RS: 76, TORCH_RS_OFF: 75,
  LAMP: 123, LAMP_LIT: 124, RS_BLOCK: 152,
  REPEATER: 93, REPEATER_ON: 94, COMPARATOR: 149, COMPARATOR_ON: 150,
  PISTON: 33, PISTON_STICKY: 29, PISTON_HEAD: 34, PISTON_EXT: 36,
  HOPPER: 154, DISPENSER: 23, DROPPER: 158, TNT: 46,
  TRAPPED: 146, NOTEBLOCK: 25,
  RAIL: 66, RAIL_POWER: 27, RAIL_DETECT: 28, RAIL_ACTIV: 157,
  HOOK: 131, STRING: 132,
  OBSIDIAN: 49, COBBLE: 4, FIRE: 51, NETHERRACK: 87,
  BEDROCK: 7, GLOWSTONE: 89, QUARTZ_ORE: 153, PORTAL: 90,
  NETHER_BRICK: 112, FENCE_NETHER: 113, STAIRS_NETHER: 114, SPAWNER: 52,
  ENDSTONE: 121, FRAME: 120, PORTAL_END: 119,
  BOOKSHELF: 47, VINE: 106, HAY: 170, CARPET: 171, COAL_BLOCK: 173,
  MUSH_BROWN: 39, MUSH_RED: 40,
  ORE_RS: 73, ORE_RS_LIT: 74,
  IRON_BLOCK: 42,
  FARMLAND: 60, WHEAT: 59, REEDS: 83, CACTUS: 81, SNOW: 78, ICE: 79,
  CARROT: 141, POTATO: 142, STEM_P: 104, STEM_M: 105, MELON: 103,
  COCOA: 127, NETHERWART: 115, SOULSAND: 88, SAPLING: 6,
  SANDSTONE: 24, WOOL: 35, PUMPKIN: 86, SNOW_BLOCK: 80,
  BREWING: 117, CAULDRON: 118, BEACON: 138, ANVIL: 145, ENCHANT: 116,
  SKULL: 144, MONSTER_EGG: 97, CMDB: 137, CAKE: 92, POT: 140, JUKEBOX: 84,
  BAN_STAND: 176, BAN_WALL: 177,
  TRAPDOOR: 96, TRAPDOOR_IRON: 167,
  FENCE_GATE: 107, FENCE_GATE_SPRUCE: 183, FENCE_GATE_BIRCH: 184,
  FENCE_GATE_JUNGLE: 185, FENCE_GATE_DARK: 186, FENCE_GATE_ACACIA: 187,
  // Post-1.8 registry extension (B1): ids must stay < 4096 (12-bit fall data,
  // u16 states) and free in the item namespace too.
  CONCRETE: 198, POWDER: 199,
  // B1-2: the End update (1.9) + small 1.10 batch
  CHORUS_PLANT: 200, CHORUS_FLOWER: 201, PURPUR: 202, PILLAR: 203,
  STAIRS_PURPUR: 204, SLAB_PURPUR: 205, DSLAB_PURPUR: 206, END_BRICKS: 207,
  GRASSPATH: 208, GATEWAY: 209, FROST: 210, ENDROD: 211, BEETROOTS: 212,
  MAGMA: 213, WARTBLOCK: 214, RNBRICK: 215, BONE: 216,
  // B2: 1.10 technical + 1.11 (observer input faces the player-look dir —
  // Pumpkin observer.rs: facing = player facing, NOT opposite like piston)
  STRUCTURE: 217, OBSERVER: 218, SHULKER: 219, SHULKER_PLAIN: 342,
  // B3a: 1.12 glazed terracotta (one id per color, meta 2-5 = facing)
  GLAZED0: 220, GLAZED1: 235,
  // B3b: 1.12 colored beds (one id per color, 1.8-style head/foot meta)
  BED2_0: 236, BED2_1: 251,
  SEEDS_BEET: 7000, BEET: 7001, SOUP_BEET: 7002,
  // B4c: aquatics 1 (ids asserted positional against data/blocks.json)
  CONDUIT: 278, BUBBLE: 279,
  STAIRS_PRISM: 280, SLAB_PRISM: 281, DSLAB_PRISM: 282,
  SMOOTH0: 283, SMOOTH1: 286,
  STRIP0: 287, STRIP1: 292,
  // B4d1: kelp tip 252 + kelp plant 253 + dried kelp block 308
  KELP: 252, KELP_PLANT: 253, DRIED: 308,
  // B-mobs-1: turtle egg 257 (crack stage rides a server map; meta is count)
  TURTLE_EGG: 257,
  // B4e: coral wall fans (309-313 live, 314-318 dead; face 2-5 = meta) +
  // coral blocks (319-323 live, 324-328 dead cubes)
  WALLFAN0: 309, WALLFAN1: 318, CORALB0: 319, CORALB1: 328,
};
const st = (id, meta = 0) => (id << 4) | meta;
const idOf = (s) => s >> 4;
const metaOf = (s) => s & 15;
const yOfKey = (k) => { const p = String(k).split(','); return Number(p[1]); };

// ---- full 26.3 vanilla data (cooking, stonecutting, smithing, block loot) ---
// app/data/cooking263.json, stonecutting263.json, smithing263.json and the
// live block rows (name263 / drops) carry the full vanilla 26.3 recipe and
// drop set. Node reads them synchronously; the browser fetches them in
// loadFull263Data() during initSimCore. The older 1.8 tables stay as fallback.
let FULL263 = null;
let FULL263_READY = false;
const bare263 = (s) => String(s == null ? '' : s).replace(/^#/, '').replace(/^minecraft:/, '');
// Edit-log value bit: the edit carries a real 26.3 global state id instead of
// a legacy cell (the legacy cell view is lossy for many 26.3 states).
const NATIVE_EDIT_FLAG = 0x10000;

// Legacy banner damage order (0 black .. 15 white), used by the new coloured
// banner block rows whose item id already names the colour.
const BANNER_BASE_BY_NAME = {
  black_banner: 0, red_banner: 1, green_banner: 2, brown_banner: 3,
  blue_banner: 4, purple_banner: 5, cyan_banner: 6, light_gray_banner: 7,
  gray_banner: 8, pink_banner: 9, lime_banner: 10, yellow_banner: 11,
  light_blue_banner: 12, magenta_banner: 13, orange_banner: 14, white_banner: 15,
};
const SKULL_KIND_BY_NAME = {
  skeleton_skull: 0, wither_skeleton_skull: 1, zombie_head: 2, player_head: 3,
  creeper_head: 4, dragon_head: 5, piglin_head: 6,
};

// Typed NBT helper for the compact block-loot copy_* modifiers. Existing
// bannerNbt/shulkerItem already return typed trees; plain values from server
// maps are wrapped here.
function nbtTag263(v) {
  if (v && typeof v === 'object' && typeof v.t === 'number' && 'v' in v) return v;
  if (typeof v === 'string') return { t: 8, v };
  if (typeof v === 'boolean') return { t: 1, v: v ? 1 : 0 };
  if (typeof v === 'number') return Number.isInteger(v) ? { t: 4, v } : { t: 5, v };
  if (Array.isArray(v)) {
    const items = v.map(nbtTag263);
    return { t: 9, v: { et: items.length ? items[0].t : 10, items } };
  }
  if (v && typeof v === 'object') {
    const out = {};
    for (const [k, val] of Object.entries(v)) if (val !== undefined) out[k] = nbtTag263(val);
    return { t: 10, v: out };
  }
  return { t: 8, v: String(v) };
}

// Resolve the block state properties for a drop. `opts.props` is the test /
// direct-call override. Otherwise opts.meta (captured before dig removes the
// block) wins over opts.state, which may already be air at drop time.
// ---- item 3: plain JSON -> NBT tags for display/cloud chunk entities ------
// The chunk writer needs typed Nbt wrappers for every number. These convert
// the module NBT helpers (displayNbt263, cloudNbt263) into real tag objects.
const EFFECT_NAME263 = {
  1: 'speed', 2: 'slowness', 3: 'haste', 4: 'mining_fatigue', 5: 'strength',
  6: 'instant_health', 7: 'instant_damage', 8: 'jump_boost', 9: 'nausea',
  10: 'regeneration', 11: 'resistance', 12: 'fire_resistance', 13: 'water_breathing',
  14: 'invisibility', 15: 'blindness', 16: 'night_vision', 17: 'hunger', 18: 'weakness',
  19: 'poison', 20: 'wither', 21: 'health_boost', 22: 'absorption', 23: 'saturation',
  24: 'glowing', 25: 'levitation', 26: 'luck', 27: 'unluck', 28: 'slow_falling',
  29: 'conduit_power', 30: 'dolphins_grace', 31: 'infested', 32: 'oozing',
  33: 'weaving', 34: 'wind_charged',
};

function nbtAutoTag263(v) {
  if (v === null || v === undefined) return null;
  if (v instanceof NbtByte || v instanceof NbtInt || v instanceof NbtFloat || v instanceof NbtDouble || v instanceof NbtList) return v;
  if (typeof v === 'string') return v;
  if (typeof v === 'boolean') return new NbtByte(v ? 1 : 0);
  if (typeof v === 'number') return Number.isInteger(v) ? new NbtInt(v) : new NbtDouble(v);
  if (Array.isArray(v)) {
    const items = v.map(nbtAutoTag263).filter((x) => x !== null && x !== undefined);
    if (!items.length) return new NbtList(NBT_TAG.END, []);
    const first = items[0];
    const type = first instanceof NbtByte ? NBT_TAG.BYTE : first instanceof NbtInt ? NBT_TAG.INT :
      first instanceof NbtFloat ? NBT_TAG.FLOAT : first instanceof NbtDouble ? NBT_TAG.DOUBLE :
      typeof first === 'string' ? NBT_TAG.STRING : (first instanceof NbtList ? NBT_TAG.LIST : NBT_TAG.COMPOUND);
    return new NbtList(type, items);
  }
  if (typeof v === 'object') {
    const out = {};
    for (const [k, val] of Object.entries(v)) { const t = nbtAutoTag263(val); if (t !== null) out[k] = t; }
    return out;
  }
  return String(v);
}

function nbtFloatList263(a) {
  return new NbtList(NBT_TAG.FLOAT, (Array.isArray(a) ? a : []).map((x) => new NbtFloat(Number(x) || 0)));
}

// Full 26.3 Display save tag (id, Pos, Rotation, transformation, billboard,
// interpolation, view/shadow/width/height/glow, brightness and type fields).
function displayChunkNbt263(d) {
  const dn = displayNbt263(d);
  if (!dn) return null;
  const tr = dn.transformation || {};
  const out = {
    id: String(dn.id),
    Pos: new NbtList(NBT_TAG.DOUBLE, dn.Pos.map((x) => new NbtDouble(x))),
    Rotation: new NbtList(NBT_TAG.FLOAT, dn.Rotation.map((x) => new NbtFloat(x))),
    transformation: {
      translation: nbtFloatList263(tr.translation),
      scale: nbtFloatList263(tr.scale),
      left_rotation: nbtFloatList263(tr.left_rotation),
      right_rotation: nbtFloatList263(tr.right_rotation),
    },
    billboard: String(dn.billboard || 'fixed'),
    interpolation_duration: new NbtInt(dn.interpolation_duration | 0),
    start_interpolation: new NbtInt(dn.start_interpolation | 0),
    teleport_duration: new NbtInt(dn.teleport_duration | 0),
    view_range: new NbtFloat(Number.isFinite(dn.view_range) ? dn.view_range : 1),
    shadow_radius: new NbtFloat(Number.isFinite(dn.shadow_radius) ? dn.shadow_radius : 0),
    shadow_strength: new NbtFloat(Number.isFinite(dn.shadow_strength) ? dn.shadow_strength : 1),
    width: new NbtFloat(Number.isFinite(dn.width) ? dn.width : (dn.width | 0)),
    height: new NbtFloat(Number.isFinite(dn.height) ? dn.height : (dn.height | 0)),
    glow_color_override: new NbtInt(dn.glow_color_override | 0),
  };
  if (dn.brightness) out.brightness = { sky: new NbtInt(dn.brightness.sky | 0), block: new NbtInt(dn.brightness.block | 0) };
  if (dn.block_state) {
    out.block_state = {
      Name: String(dn.block_state.Name || 'minecraft:air'),
      Properties: nbtAutoTag263(dn.block_state.Properties || {}),
    };
  }
  if (dn.item) {
    const it = { id: String(dn.item.id || 'minecraft:air'), count: new NbtInt(dn.item.count | 0) };
    if (dn.item.components) it.components = nbtAutoTag263(dn.item.components);
    out.item = it;
    out.item_display = String(dn.item_display || 'none');
  }
  if (dn.text !== undefined) {
    out.text = nbtAutoTag263(dn.text);
    out.line_width = new NbtInt(dn.line_width | 0);
    out.background = new NbtInt(dn.background | 0);
    out.text_opacity = new NbtInt(dn.text_opacity | 0);
    out.shadow = new NbtByte(dn.shadow ? 1 : 0);
    out.see_through = new NbtByte(dn.see_through ? 1 : 0);
    out.default_background = new NbtByte(dn.default_background ? 1 : 0);
    out.alignment = String(dn.alignment || 'center');
  }
  return out;
}

// Per-mob 26.3 metadata save fields for chunk entity NBT (same state that
// drives DATA_* indices: creeper charge, sheep wool, slime size, villager
// data, tame/owner/collar/variants, age). Names follow vanilla entity tags
// and the mobs.packMob payload keys.
function mobMetaNbt263(m) {
  const t = m.type | 0;
  const o = {};
  if (t === 50) {
    o.powered = new NbtByte(m.powered ? 1 : 0);
    o.Fuse = new NbtInt(m.fuse >= 0 ? m.fuse | 0 : 0);
    o.ignited = new NbtByte(m.fuse >= 0 ? 1 : 0);
  }
  if (t === 91) {
    o.Color = new NbtByte((m.fleece ?? 0) & 15);
    o.Sheared = new NbtByte(m.sheared ? 1 : 0);
  }
  if (t === 55 || t === 62 || t === 151) o.Size = new NbtInt(Math.max(1, m.size != null ? m.size | 0 : 1));
  if (t === 104 && m.phantomSize != null) o.Size = new NbtInt(Math.max(0, m.phantomSize | 0));
  if (t === 120 || t === 159) {
    o.VillagerData = {
      type: new NbtInt((Number(m.villagerType) || 0) | 0),
      profession: new NbtInt((Number(m.prof) || 0) | 0),
      level: new NbtInt(Math.max(1, (Number(m.villagerLevel) || 1) | 0)),
    };
  }
  if (t === 100 || t === 118 || t === 119 || t === 140 || t === 148) {
    if (m.horseType != null || m.variant != null) {
      o.Variant = new NbtInt((((Number(m.variant) || 0) & 0xffffff) << 8) | ((Number(m.horseType) || 0) & 0xff));
    }
  }
  if (t === 116 || t === 153) {
    const coat = m.coat ?? m.llamaCoat;
    if (coat != null) o.Variant = new NbtInt(coat | 0);
  }
  if (t === 127 || t === 128) {
    if (m.tame) o.Tame = new NbtByte(1);
    if (m.sitting) o.Sitting = new NbtByte(1);
  }
  if (m.owner) o.Owner = String(m.owner);
  if (m.tame) o.Tame = new NbtByte(1);
  if (m.sitting) o.Sitting = new NbtByte(1);
  if (m.collar != null) o.CollarColor = new NbtByte((m.collar | 0) & 15);
  if (t === 95) { const v = m.wolfVariant ?? m.metaVariant ?? m.variant; if (v != null) o.Variant = new NbtInt(v | 0); }
  if (t === 129 && m.catType != null) o.Variant = new NbtInt(m.catType | 0);
  if (t === 117 && m.variant != null) o.Variant = new NbtInt(m.variant | 0);
  if (t === 142 && m.pandaVariant != null) o.MainGene = new NbtInt(m.pandaVariant | 0);
  if (t === 101 && m.rabbitType != null) o.RabbitType = new NbtInt(m.rabbitType | 0);
  if (t === 133 && m.foxType != null) o.Type = new NbtInt(m.foxType | 0);
  if (t === 134 && m.frogVariant != null) o.Variant = new NbtInt(m.frogVariant | 0);
  if (t === 123 && m.axolotlVariant != null) o.Variant = new NbtInt(m.axolotlVariant | 0);
  if (t === 150 && m.striderCold != null) o.Cold = new NbtByte(m.striderCold ? 1 : 0);
  if (t === 96) o.Type = m.shroom === 'brown' ? 'brown' : 'red';
  if (t === 107 && m.puff != null) o.PuffState = new NbtInt(m.puff | 0);
  if (m.baby > 0) { o.Age = new NbtInt(-(m.baby | 0)); o.Baby = new NbtByte(1); }
  if (m.carried) { o.carried = new NbtInt(m.carried | 0); o.carriedData = new NbtByte(m.carriedMeta | 0); }
  return o;
}

// Full 26.3 AreaEffectCloud save tag (Age, Duration, WaitTime,
// ReapplicationDelay, DurationOnUse, Radius*, potion_duration_scale and
// potion_contents with named custom_effects).
function cloudChunkNbt263(c) {
  const cn = cloudNbt263(c);
  const pc = cn.potion_contents || {};
  const effects = (pc.custom_effects || []).map((e) => {
    const name = EFFECT_NAME263[e.id | 0];
    return {
      id: name ? 'minecraft:' + name : String(e.id | 0),
      duration: new NbtInt(e.duration | 0),
      amplifier: new NbtByte(e.amplifier | 0),
      ambient: new NbtByte(0), show_particles: new NbtByte(1), show_icon: new NbtByte(1),
    };
  });
  return {
    id: String(cn.id),
    Pos: new NbtList(NBT_TAG.DOUBLE, cn.Pos.map((x) => new NbtDouble(x))),
    Age: new NbtInt(cn.Age | 0), Duration: new NbtInt(cn.Duration | 0), WaitTime: new NbtInt(cn.WaitTime | 0),
    ReapplicationDelay: new NbtInt(cn.ReapplicationDelay | 0), DurationOnUse: new NbtInt(cn.DurationOnUse | 0),
    RadiusOnUse: new NbtFloat(cn.RadiusOnUse), RadiusPerTick: new NbtFloat(cn.RadiusPerTick),
    Radius: new NbtFloat(cn.Radius),
    potion_duration_scale: new NbtFloat(cn.potion_duration_scale),
    potion_contents: {
      custom_color: new NbtInt(pc.custom_color | 0),
      custom_effects: new NbtList(NBT_TAG.COMPOUND, effects),
    },
  };
}

function statePropsForDrop263(def, opts = {}) {
  if (opts.props && typeof opts.props === 'object') return opts.props;
  let meta = 0;
  if (opts.meta !== undefined && opts.meta !== null) meta = opts.meta | 0;
  else if (opts.state !== undefined && opts.state !== null) meta = opts.state & 15;
  try {
    const st = blockStateFor(def.id, meta);
    if (st && st.properties) return st.properties;
  } catch {}
  return {};
}

function stateMatches263(required, props) {
  if (!required || typeof required !== 'object') return true;
  for (const [k, v] of Object.entries(required)) {
    if (!props || props[k] === undefined) return false;
    if (String(props[k]) !== String(v)) return false;
  }
  return true;
}

function slotsFromBlockMap263(map, key, n) {
  if (!map || !key) return null;
  const v = map.get(key);
  if (!v) return null;
  const src = Array.isArray(v) ? v : (v.slots || []);
  const out = new Array(n).fill(null);
  for (let i = 0; i < n && i < src.length; i++) out[i] = src[i] || null;
  return out;
}

// Build the item NBT copied by copy_components / copy_state. Block entity data
// rides BlockEntityTag (same shape as bannerNbt/shulkerItem); copied block
// state properties ride a top-level BlockState compound.
function copyNbtForRule263(self, def, r, opts = {}, props = {}) {
  const comps = Array.isArray(r.copyComponents) ? r.copyComponents.map((c) => bare263(c)) : [];
  const key = opts && opts.x !== undefined ? opts.x + ',' + opts.y + ',' + opts.z : null;
  const blockName = bare263(def.name263 || def.name || r.item);
  let nbt = null;
  const ensure = () => (nbt || (nbt = { t: 10, v: {} }));
  const ensureBet = () => {
    const n = ensure();
    if (!n.v.BlockEntityTag) n.v.BlockEntityTag = { t: 10, v: {} };
    return n.v.BlockEntityTag.v;
  };
  if (comps.includes('banner_patterns')) {
    const t = key && self.banners ? self.banners.get(key) : null;
    const baseName = blockName.replace(/_wall_banner$/, '_banner');
    const base = t && t.base !== undefined
      ? (t.base | 0) & 15
      : (BANNER_BASE_BY_NAME[baseName] !== undefined ? BANNER_BASE_BY_NAME[baseName] : 0);
    const patterns = (t && Array.isArray(t.patterns)) ? t.patterns : [];
    const bn = bannerItem(base, patterns).nbt;
    Object.assign(ensureBet(), bn.v.BlockEntityTag.v);
  }
  if (comps.includes('container')) {
    let slots = null;
    if (/shulker/.test(blockName)) slots = slotsFromBlockMap263(self.shulkers, key, 27);
    else if (blockName === 'beacon') slots = slotsFromBlockMap263(self.beacons, key, 1);
    else if (/chest|barrel/.test(blockName)) slots = slotsFromBlockMap263(self.chestLoot, key, 27);
    if (!slots) slots = new Array(27).fill(null);
    const sn = shulkerItem(0, slots).nbt;
    Object.assign(ensureBet(), sn.v.BlockEntityTag.v);
  }
  if (comps.includes('bees')) {
    const h = key && self.beehives ? self.beehives.get(key) : null;
    const bees = Array.isArray(h) ? h : ((h && (h.bees || h.Bees)) || []);
    ensureBet().Bees = nbtTag263(bees);
  }
  if (comps.includes('pot_decorations')) {
    const p = key && self.decoratedPots ? self.decoratedPots.get(key) : null;
    const dec = (p && (p.decorations || p.sherds || p.pot_decorations)) || potDecorationsDefault263();
    ensureBet().PotDecorations = potDecorationsNbt263(dec);
  }
  const extra = key && self.blockEntityExtra ? self.blockEntityExtra.get(key) : null;
  if (comps.includes('profile')) {
    const prof = (key && self.skullProfiles ? self.skullProfiles.get(key) : null) || (extra && extra.profile);
    if (prof) ensureBet().profile = nbtTag263(prof);
  }
  if (comps.includes('note_block_sound')) {
    const snd = (key && self.noteBlockSounds ? self.noteBlockSounds.get(key) : null) || (extra && extra.note_block_sound);
    if (snd) ensureBet().note_block_sound = nbtTag263(snd);
  }
  if (comps.includes('custom_name')) {
    const names = self.customNames || self.blockEntityNames;
    const nm = (key && names ? names.get(key) : null) || (extra && extra.custom_name);
    if (nm) {
      ensureBet().custom_name = nbtTag263(nm);
      const n = ensure();
      if (!n.v.display) n.v.display = { t: 10, v: {} };
      n.v.display.v.Name = nbtTag263(nm);
    }
  }
  if (extra) {
    for (const k of ['item_name', 'tooltip_display', 'rarity', 'lock', 'container_loot']) {
      if (comps.includes(k) && extra[k] !== undefined) ensureBet()[k] = nbtTag263(extra[k]);
    }
  }
  // Skull block entities keep their kind outside the block state. Copy it so
  // the dropped head keeps its type even after the block entity entry is gone.
  if (/skull|head$/.test(blockName) &&
      (comps.includes('profile') || comps.includes('note_block_sound') || comps.includes('custom_name'))) {
    const sk = key && self.skulls ? self.skulls.get(key) : undefined;
    const kind = sk !== undefined ? (typeof sk === 'object' ? sk.kind : sk)
      : SKULL_KIND_BY_NAME[blockName.replace(/_wall_/, '_')];
    if (kind !== undefined) ensureBet().SkullType = { t: 1, v: kind | 0 };
    if (props && props.rotation !== undefined) ensureBet().Rot = { t: 1, v: Number(props.rotation) | 0 };
  }
  if (r.copyState && typeof r.copyState === 'object') {
    const list = Array.isArray(r.copyState.properties) ? r.copyState.properties : [];
    const bs = {};
    for (const p of list) {
      const k = bare263(p);
      if (props && props[k] !== undefined) bs[k] = nbtTag263(String(props[k]));
    }
    if (Object.keys(bs).length) ensure().v.BlockState = { t: 10, v: bs };
  }
  return nbt;
}
function bannerColorFromName(name) {
  const n = bare263(name).replace(/_wall_banner$/, '_banner');
  return BANNER_BASE_BY_NAME[n] !== undefined ? BANNER_BASE_BY_NAME[n] : 0;
}
function skullKindFromName(name) {
  const n = bare263(name).replace(/_wall_/, '_');
  return SKULL_KIND_BY_NAME[n] !== undefined ? SKULL_KIND_BY_NAME[n] : 0;
}
function readData263Sync(name) {
  try {
    if (typeof process === 'undefined' || typeof process.getBuiltinModule !== 'function') return null;
    const fs = process.getBuiltinModule('node:fs');
    const path = process.getBuiltinModule('node:path');
    const url = process.getBuiltinModule('node:url');
    const dir = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), '../../data');
    return JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));
  } catch { return null; }
}
function nameMap263(self) {
  const map = new Map();
  const add = (row, isBlock) => {
    if (!row || row.id === undefined) return;
    const names = [row.name, row.name263, bare263(row.name), bare263(row.name263)];
    for (const n of names) {
      if (!n) continue;
      const key = bare263(n);
      if (!map.has(key)) map.set(key, { id: row.id | 0, damage: 0, isBlock });
    }
  };
  for (const b of (self && self.blocks) || []) add(b, true);
  for (const it of (self && self.itemsData) || []) add(it, false);
  return map;
}
function resolveRef263(ref, self, map) {
  if (ref === null || ref === undefined) return null;
  if (typeof ref === 'number') return { id: ref | 0, damage: 0 };
  if (typeof ref === 'string') {
    let s = ref;
    if (s.startsWith('#')) s = s.slice(1);
    const hit = map.get(bare263(s));
    return hit ? { id: hit.id, damage: hit.damage || 0 } : null;
  }
  if (Array.isArray(ref)) {
    const ids = [];
    for (const r of ref) { const x = resolveRef263(r, self, map); if (x) ids.push(x.id); }
    return ids.length ? { ids, damage: -1 } : null;
  }
  if (typeof ref === 'object') {
    if (Array.isArray(ref.ids)) return { ids: ref.ids.map((x) => x | 0), damage: -1 };
    const inner = ref.item !== undefined ? ref.item : (ref.id !== undefined && typeof ref.id !== 'number' ? ref.id : (ref.name !== undefined && typeof ref.id !== 'number' ? ref.name : null));
    if (inner !== null) {
      const x = resolveRef263(inner, self, map);
      if (!x) return null;
      const meta = ref.meta !== undefined ? ref.meta : (ref.metadata !== undefined ? ref.metadata : (ref.damage !== undefined && ref.damage !== null ? ref.damage : x.damage));
      return { id: x.id, damage: Number.isFinite(meta) ? meta | 0 : 0 };
    }
    if (ref.id !== undefined) {
      const meta = ref.meta !== undefined ? ref.meta : (ref.metadata !== undefined ? ref.metadata : (ref.damage !== undefined && ref.damage !== null ? ref.damage : 0));
      return { id: ref.id | 0, damage: Number.isFinite(meta) ? meta | 0 : 0 };
    }
  }
  return null;
}
function refMatches263(ref, item) {
  if (!ref || !item) return false;
  if (Array.isArray(ref.ids)) return ref.ids.includes(item.id | 0);
  if (ref.id !== undefined) {
    if ((ref.id | 0) !== (item.id | 0)) return false;
    return ref.damage === undefined || ref.damage < 0 || (ref.damage | 0) === (item.damage | 0);
  }
  return false;
}
function normalizeCookingList263(raw, kind, self) {
  const map = nameMap263(self);
  let arr = null;
  const src0 = raw && raw.recipes ? raw.recipes : raw;
  const src = src0 && src0.cooking && typeof src0.cooking === 'object' ? src0.cooking : src0;
  if (Array.isArray(src)) arr = src;
  else if (src && Array.isArray(src[kind])) arr = src[kind];
  else if (src && src[kind] && Array.isArray(src[kind].recipes)) arr = src[kind].recipes;
  else if (src && src[kind] && typeof src[kind] === 'object') arr = Object.values(src[kind]).filter((e) => e && typeof e === 'object');
  else if (src && typeof src === 'object') {
    // map keyed by recipe name or id: accept only entries of this kind
    const vals = Object.values(src).filter((e) => e && typeof e === 'object' && !Array.isArray(e));
    const typed = vals.filter((e) => bare263(e.type || '').endsWith(kind));
    if (typed.length) arr = typed;
  }
  if (!arr) return [];
  const out = [];
  for (const e of arr) {
    if (!e || typeof e !== 'object') continue;
    const type = bare263(e.type || e.recipeType || '');
    if (type && !type.includes(kind) && !type.includes('crafting') && !type.includes('cook')) continue;
    const inRef = e.ingredient !== undefined ? e.ingredient : (e.input !== undefined ? e.input : e.item);
    const outRef = e.result !== undefined ? e.result : (e.output !== undefined ? e.output : null);
    const input = resolveRef263(inRef, self, map);
    const result = resolveRef263(outRef, self, map);
    if (!input || !result) continue;
    const count = (outRef && typeof outRef === 'object' && outRef.count !== undefined) ? outRef.count | 0 : (e.count !== undefined ? e.count | 0 : 1);
    const cookTotal = e.cookingtime !== undefined ? e.cookingtime | 0 : (e.cookingTime !== undefined ? e.cookingTime | 0 : (e.cookTime !== undefined ? e.cookTime | 0 : (e.cookTotal !== undefined ? e.cookTotal | 0 : (kind === 'smelting' ? 200 : 100))));
    const xp = Number.isFinite(e.experience) ? e.experience : (Number.isFinite(e.xp) ? e.xp : 0);
    out.push({ input, result, count: Math.max(1, count), cookTotal, xp, kind: bare263(e.type || kind) });
  }
  return out;
}
function normalizeStonecutting263(raw, self) {
  const map = nameMap263(self);
  let arr = null;
  const src = raw && raw.recipes ? raw.recipes : raw;
  if (Array.isArray(src)) arr = src;
  else if (src && Array.isArray(src.stonecutting)) arr = src.stonecutting;
  else if (src && src.stonecutting && Array.isArray(src.stonecutting.recipes)) arr = src.stonecutting.recipes;
  else if (src && src.stonecutting && typeof src.stonecutting === 'object') arr = Object.values(src.stonecutting).filter((e) => e && typeof e === 'object');
  else if (src && Array.isArray(src.recipes)) arr = src.recipes;
  else if (src && typeof src === 'object') arr = Object.values(src).filter((e) => e && typeof e === 'object' && bare263(e.type || '').includes('stonecutting'));
  if (!arr) return [];
  const out = [];
  for (const e of arr) {
    if (!e || typeof e !== 'object') continue;
    const inRef = e.ingredient !== undefined ? e.ingredient : e.input;
    const outRef = e.result !== undefined ? e.result : e.output;
    const input = resolveRef263(inRef, self, map);
    const result = resolveRef263(outRef, self, map);
    if (!input || !result) continue;
    const count = (outRef && typeof outRef === 'object' && outRef.count !== undefined) ? outRef.count | 0 : (e.count !== undefined ? e.count | 0 : 1);
    out.push({ input, result, count: Math.max(1, count) });
  }
  return out;
}
function normalizeSmithing263(raw, self) {
  const map = nameMap263(self);
  const out = { transform: [], trim: [] };
  const src = raw && raw.recipes ? raw.recipes : raw;
  const arrays = [];
  if (Array.isArray(src)) arrays.push(src);
  else if (src && typeof src === 'object') {
    for (const k of ['transform', 'transforms', 'smithing_transform', 'trim', 'trims', 'smithing_trim']) {
      if (Array.isArray(src[k])) arrays.push(src[k]);
      else if (src[k] && Array.isArray(src[k].recipes)) arrays.push(src[k].recipes);
    }
    if (!arrays.length) arrays.push(Object.values(src).filter((e) => e && typeof e === 'object'));
  }
  for (const arr of arrays) for (const e of arr) {
    if (!e || typeof e !== 'object') continue;
    const type = bare263(e.type || '');
    if (type.includes('trim')) {
      out.trim.push({ template: resolveRef263(e.template, self, map), base: resolveRef263(e.base, self, map), addition: resolveRef263(e.addition, self, map), pattern: e.pattern });
    } else if (e.base !== undefined && e.result !== undefined) {
      out.transform.push({ template: resolveRef263(e.template, self, map), base: resolveRef263(e.base, self, map), addition: resolveRef263(e.addition, self, map), result: resolveRef263(e.result, self, map), count: ((e.result && e.result.count) || 1) | 0 });
    }
  }
  return out;
}
function normalizeBrewing263(raw, self) {
  const out = {
    recipes: [], potions: (raw && raw.potions) || {},
    brewTime: (raw && (raw.brewTime | 0)) || 400,
    fuelPerBlazePowder: (raw && (raw.fuelPerBlazePowder | 0)) || 20,
  };
  let arr = null;
  if (Array.isArray(raw)) arr = raw;
  else if (raw && Array.isArray(raw.recipes)) arr = raw.recipes;
  else if (raw && Array.isArray(raw.brewing)) arr = raw.brewing;
  if (!arr) return out;
  const side = (v, fallbackItemId) => {
    if (!v || typeof v !== 'object') return null;
    let id = v.itemId !== undefined ? v.itemId | 0 : 0;
    if (!id && typeof v.item === 'string') {
      const n = bare263(v.item);
      if (n === 'lingering_potion') id = 441;
      else if (n === 'potion' || n === 'splash_potion') id = 373;
    }
    if (!id) id = fallbackItemId;
    let damage = v.damage !== undefined ? v.damage | 0 : 0;
    if (v.potion && typeof v.potion === 'string' && !numberDamageGiven(v)) {
      const pm = out.potions[bare263(v.potion)];
      if (pm && pm.damage !== undefined) damage = pm.damage | 0;
    }
    if (typeof v.item === 'string' && bare263(v.item) === 'splash_potion' && !(damage & 0x4000)) damage |= 0x4000;
    return { item: typeof v.item === 'string' ? v.item : '', itemId: id, damage, potion: v.potion !== undefined ? bare263(v.potion) : null };
  };
  const numberDamageGiven = (v) => v.damage !== undefined && v.damage !== null;
  for (const e of arr) {
    if (!e || typeof e !== 'object') continue;
    const input = side(e.input, 373);
    const output = side(e.output, 373);
    const r = e.reagent && typeof e.reagent === 'object' ? e.reagent : {};
    let rid = r.id !== undefined ? r.id | 0 : 0;
    if (!rid && typeof r.item === 'string') {
      const hit = nameMap263(self).get(bare263(r.item));
      if (hit) rid = hit.id;
    }
    if (!input || !output || !rid) continue;
    const reagent = {
      item: typeof r.item === 'string' ? r.item : ('minecraft:' + bare263(r.name || '')),
      name: bare263(r.name || r.item || ''),
      id: rid,
      damage: r.damage !== undefined && r.damage !== null ? r.damage | 0 : 0,
      aliases: Array.isArray(r.aliases) ? r.aliases.filter((a) => Array.isArray(a) && a.length >= 1).map((a) => [a[0] | 0, a[1] !== undefined ? a[1] | 0 : 0]) : [],
    };
    out.recipes.push({ id: String(e.id || ''), type: 'minecraft:brewing', input, reagent, output });
  }
  return out;
}
function indexFull263(raw, self) {
  const data = raw || {};
  const cookingRaw = data.cooking || {};
  const full = {
    cookingRaw, stonecuttingRaw: data.stonecutting || {}, smithingRaw: data.smithing || {},
    brewingRaw: data.brewing || data.brewing263 || null,
    cooking: { smelting: [], blasting: [], smoking: [], campfire: [] },
    stonecutting: [], smithing: { transform: [], trim: [] },
    brewing: { recipes: [], potions: {}, brewTime: 400, fuelPerBlazePowder: 20 },
  };
  for (const kind of ['smelting', 'blasting', 'smoking', 'campfire']) full.cooking[kind] = normalizeCookingList263(cookingRaw, kind, self);
  full.stonecutting = normalizeStonecutting263(full.stonecuttingRaw, self);
  full.smithing = normalizeSmithing263(full.smithingRaw, self);
  full.brewing = normalizeBrewing263(full.brewingRaw, self);
  return full;
}
function ensureFull263(self) {
  const keyBlocks = ((self && self.blocks) || []).length;
  const keyItems = ((self && self.itemsData) || []).length;
  if (FULL263 && FULL263._blocksKey === keyBlocks && FULL263._itemsKey === keyItems) return FULL263;
  if (!FULL263_READY) {
    FULL263_READY = true;
    const raw = {
      cooking: readData263Sync('cooking263.json'),
      stonecutting: readData263Sync('stonecutting263.json'),
      smithing: readData263Sync('smithing263.json'),
      brewing: readData263Sync('brewing263.json'),
    };
    FULL263 = { _raw: raw, _blocksKey: -1, _itemsKey: -1 };
    Object.assign(FULL263, indexFull263(raw, self));
  }
  // Re-index when self supplies the newly loaded tables (or after an async fetch).
  if (FULL263._raw && (FULL263._blocksKey !== keyBlocks || FULL263._itemsKey !== keyItems)) {
    const was = { cookingRaw: FULL263.cookingRaw, stonecuttingRaw: FULL263.stonecuttingRaw, smithingRaw: FULL263.smithingRaw, brewingRaw: FULL263.brewingRaw };
    Object.assign(FULL263, indexFull263(FULL263._raw || was, self));
    FULL263._blocksKey = keyBlocks; FULL263._itemsKey = keyItems;
  }
  return FULL263;
}
function setFull263Data(raw) {
  FULL263 = { _raw: raw || {}, _blocksKey: -1, _itemsKey: -1 };
  Object.assign(FULL263, indexFull263(FULL263._raw, null));
  FULL263_READY = true;
  return FULL263;
}

function stonecutRecipes263(input, self) {
  if (!input) return [];
  const data = ensureFull263(self);
  const dmg = input.damage | 0;
  return data.stonecutting.filter((r) => refMatches263(r.input, input) || (r.input && r.input.id === (input.id | 0) && (r.input.damage === undefined || r.input.damage < 0))).map((r) => ({ result: r.result.id, meta: r.result.damage || 0, count: r.count || 1 }));
}
function smithingResult263(slots, self) {
  const data = ensureFull263(self);
  const [tpl, base, add] = slots || [];
  for (const r of data.smithing.transform) {
    if (!refMatches263(r.template, tpl) && !(r.template && r.template.id === (tpl && tpl.id) && (r.template.damage === undefined || r.template.damage < 0))) continue;
    if (!refMatches263(r.base, base) && !(r.base && r.base.id === (base && base.id) && (r.base.damage === undefined || r.base.damage < 0))) continue;
    if (!refMatches263(r.addition, add) && !(r.addition && r.addition.id === (add && add.id) && (r.addition.damage === undefined || r.addition.damage < 0))) continue;
    return { id: r.result.id, count: r.count || 1, damage: r.result.damage || 0, nbt: null };
  }
  // Trim recipes keep the base item and add the trim pattern; preserve base NBT.
  for (const r of data.smithing.trim) {
    if (!refMatches263(r.template, tpl) && !(r.template && r.template.id === (tpl && tpl.id) && (r.template.damage === undefined || r.template.damage < 0))) continue;
    if (!refMatches263(r.base, base) && !(r.base && r.base.id === (base && base.id) && (r.base.damage === undefined || r.base.damage < 0))) continue;
    if (!refMatches263(r.addition, add) && !(r.addition && r.addition.id === (add && add.id) && (r.addition.damage === undefined || r.addition.damage < 0))) continue;
    const out = copy(base);
    out.nbt = out.nbt || { t: 10, v: {} };
    try { out.nbt.v.trim = { t: 10, v: { pattern: { t: 8, v: String(r.pattern || '') } } }; } catch {}
    return out;
  }
  return null;
}
// 26.3 fuel values by item name (vanilla AbstractFurnaceBlockEntity fuel table).
const FUEL_NAMES263 = {
  coal: 1600, charcoal: 1600, coal_block: 16000, lava_bucket: 20000,
  blaze_rod: 2400, dried_kelp_block: 4000, bamboo: 50, scaffolding: 400,
  oak_planks: 300, spruce_planks: 300, birch_planks: 300, jungle_planks: 300,
  acacia_planks: 300, dark_oak_planks: 300, mangrove_planks: 300, cherry_planks: 300,
  pale_oak_planks: 300, bamboo_planks: 300, crimson_planks: 300, warped_planks: 300,
  poplar_planks: 300, bamboo_mosaic: 300, crafting_table: 300, chest: 300, trapped_chest: 300,
  bookshelf: 300, lectern: 300, composter: 300, ladder: 300, wooden_pickaxe: 200,
  wooden_sword: 200, wooden_shovel: 200, wooden_axe: 200, wooden_hoe: 200,
  oak_slab: 150, spruce_slab: 150, birch_slab: 150, jungle_slab: 150, acacia_slab: 150,
  dark_oak_slab: 150, mangrove_slab: 150, cherry_slab: 150, pale_oak_slab: 150,
  bamboo_slab: 150, crimson_slab: 150, warped_slab: 150, poplar_slab: 150,
  oak_stairs: 300, spruce_stairs: 300, birch_stairs: 300, jungle_stairs: 300,
  acacia_stairs: 300, dark_oak_stairs: 300, mangrove_stairs: 300, cherry_stairs: 300,
  pale_oak_stairs: 300, bamboo_stairs: 300, crimson_stairs: 300, warped_stairs: 300, poplar_stairs: 300,
  stick: 100, oak_sapling: 100, spruce_sapling: 100, birch_sapling: 100, jungle_sapling: 100,
  acacia_sapling: 100, dark_oak_sapling: 100, mangrove_propagule: 100, cherry_sapling: 100, pale_oak_sapling: 100,
  bowl: 100, fishing_rod: 300, crossbow: 300, bow: 300, dead_bush: 100,
};
function fuelValue263(item, self, kind) {
  if (!item) return 0;
  // 26.3 worlds read the real cooking_fuel item component (347 items);
  // the legacy 1.8 table stays beside it for legacy worlds and mod items.
  if (self && self.generator === '263' && typeof self.itemBareName263 === 'function') {
    const n263 = self.itemBareName263(item);
    const info = n263 ? ITEMTAGS263.fuelInfoFor263(n263) : null;
    if (info) return (kind === 'blast' || kind === 'smoker') ? (info.fastBurnTime || info.burnTime) : info.burnTime;
  }
  const legacy = LocalServer.FUEL[item.id] || 0;
  if (legacy > 0) return legacy;
  const label = (self && typeof self.itemLabel === 'function') ? self.itemLabel(item.id) : '';
  const name = bare263(label);
  if (FUEL_NAMES263[name]) return FUEL_NAMES263[name];
  const def = (self && self.itemsData || []).find((x) => x && (x.id | 0) === (item.id | 0));
  if (def && def.name) return FUEL_NAMES263[bare263(def.name)] || 0;
  return 0;
}
// B3b: red bed 26 plus the 16 colored beds
const isBedId = (id) => id === B.BED || (id >= B.BED2_0 && id <= B.BED2_1);
// 1.8 doors (D6): 7 variants share one meta shape (lower: facing + open<<2;
// upper: 8 | hinge | powered<<1). Block ids <-> door items:
const DOOR_IDS = new Set([64, 71, 193, 194, 195, 196, 197]);
// Vanilla 13w25b (1.6.1+): a sword in Creative mode breaks no block. The five
// vanilla swords by item id, plus any stack that names itself *_sword (a
// converted mod sword). Placed entities (paintings, item frames, minecarts)
// are not blocks and stay breakable with a sword.
const SWORD_IDS = new Set([268, 272, 267, 283, 276]); // wood, stone, iron, gold, diamond
export const isSwordStack = (st) => !!st && (SWORD_IDS.has(st.id) || (typeof st.name === 'string' && /(^|_)sword$/.test(st.name)));
const DOOR_BLOCK = { 324: 64, 330: 71, 427: 193, 428: 194, 429: 195, 430: 196, 431: 197 };
const DOOR_ITEM = { 64: 324, 71: 330, 193: 427, 194: 428, 195: 429, 196: 430, 197: 431 };
const DOOR_WOOD = new Set([64, 193, 194, 195, 196, 197]); // iron (71) never toggles/batters
// 1.8 trapdoors (D8): 96 oak + 167 iron share meta (facing 0-3 + open<<2 + top<<3).
// B4c4: 1.13 wood trapdoors (293-297) share the layout; wood toggles by hand.
const TRAP_IDS = new Set([96, 167, 293, 294, 295, 296, 297]);
// B4c4: 1.13 wood pressure plates (298-302, wood-like: items trigger) and
// buttons (303-307, wood-like: 30t press)
const PLATE2_0 = 298, PLATE2_1 = 302, BUTTON2_0 = 303, BUTTON2_1 = 307;
const isPlateId = (id) => id === B.PLATE_STONE || id === B.PLATE_WOOD || (id >= PLATE2_0 && id <= PLATE2_1);
const isButtonId = (id) => id === B.BUTTON_STONE || id === B.BUTTON_WOOD || (id >= BUTTON2_0 && id <= BUTTON2_1);
// 1.8 fence gates (D8): 107 oak + 183-187 share meta (facing horiz 0-3 + open<<2 + powered<<3).
const GATE_IDS = new Set([107, 183, 184, 185, 186, 187]);
// 1.8 MapColor base index per block id (the renderer holds the RGB table;
// 0 = transparent/skip). Unlisted ids fall back to stone gray (11).
// 1.8 MapColor base index per block id (the renderer holds the RGB table;
// 0 = transparent/skip). Unlisted ids fall back to stone gray (11).
// P4b: table reconciled entry-by-entry against vanilla 1.8.9 (client-189.jar
// registerBlocks call-site materials, per-class ctor materials, getMapColor
// overrides incl. meta-0 variant defaults, EnumDyeColor table; stairs via
// model default). Id-level only: meta variants (wool/log/sand colors etc.)
// use the default-state color.
const MAPCOLOR = {
  1: 11, 2: 1, 3: 10, 4: 11, 5: 13, 6: 7, 7: 11, 8: 12, 9: 12, 10: 4, 11: 4,
  12: 2, 13: 11, 14: 11, 15: 11, 16: 11, 17: 13, 18: 7, 19: 18, 20: 0, 21: 11, 22: 32,
  23: 11, 24: 2, 25: 13, 26: 3, 27: 0, 28: 0, 29: 11, 30: 3, 31: 7, 32: 13, 33: 11,
  34: 11, 35: 8, 36: 11, 37: 7, 38: 7, 39: 7, 40: 7, 41: 30, 42: 6, 43: 11, 44: 11,
  45: 28, 46: 4, 47: 13, 48: 11, 49: 29, 50: 0, 51: 4, 52: 11, 53: 13, 54: 13, 55: 0,
  56: 11, 57: 31, 58: 13, 59: 7, 60: 10, 61: 11, 62: 11, 63: 13, 64: 13, 65: 0, 66: 0,
  67: 11, 68: 13, 69: 0, 70: 11, 71: 6, 72: 13, 73: 11, 74: 11, 75: 0, 76: 0, 77: 0,
  78: 8, 79: 5, 80: 8, 81: 7, 82: 9, 83: 7, 84: 10, 85: 13, 86: 15, 87: 35, 88: 26,
  89: 2, 90: 0, 91: 15, 92: 0, 93: 0, 94: 0, 95: 8, 96: 13, 97: 9, 98: 11, 99: 10,
  100: 28, 101: 6, 102: 0, 103: 19, 104: 7, 105: 7, 106: 7, 107: 13, 108: 28, 109: 11, 110: 24,
  111: 7, 112: 35, 113: 35, 114: 35, 115: 28, 116: 28, 117: 6, 118: 11, 119: 29, 120: 27, 121: 2,
  122: 29, 123: 0, 124: 0, 125: 13, 126: 13, 127: 7, 128: 2, 129: 11, 130: 11, 131: 0, 132: 0,
  133: 33, 134: 34, 135: 2, 136: 10, 137: 15, 138: 31, 139: 11, 140: 0, 141: 7, 142: 7, 143: 0,
  144: 0, 145: 6, 146: 13, 147: 30, 148: 6, 149: 0, 150: 0, 151: 13, 152: 4, 153: 35, 154: 11,
  155: 14, 156: 14, 157: 0, 158: 11, 159: 8, 160: 8, 161: 7, 162: 15, 163: 15, 164: 26, 165: 1,
  166: 0, 167: 6, 168: 23, 169: 14, 170: 18, 171: 8, 172: 15, 173: 29, 174: 5, 175: 7, 176: 13,
  177: 13, 178: 13, 179: 11, 180: 11, 181: 11, 182: 11, 183: 13, 184: 13, 185: 13, 186: 13, 187: 13,
  188: 13, 189: 13, 190: 13, 191: 13, 192: 13, 193: 13, 194: 13, 195: 13, 196: 13, 197: 13,
  // B3a: glazed terracotta reads as wool-white on maps (terracotta family)
  220: 8, 221: 8, 222: 8, 223: 8, 224: 8, 225: 8, 226: 8, 227: 8,
  228: 8, 229: 8, 230: 8, 231: 8, 232: 8, 233: 8, 234: 8, 235: 8,
  // B3b: colored beds read as sand-tinted (matches red bed 26)
  236: 3, 237: 3, 238: 3, 239: 3, 240: 3, 241: 3, 242: 3, 243: 3,
  244: 3, 245: 3, 246: 3, 247: 3, 248: 3, 249: 3, 250: 3, 251: 3,
  // B4a: plants read as foliage/water; eggs as sand
  252: 0, 253: 0, 254: 7, 255: 7, 256: 10, 257: 2,
  // B4b: live corals approximate their dye color; dead coral reads gray
  258: 12, 259: 19, 260: 19, 261: 4, 262: 30,
  263: 11, 264: 11, 265: 11, 266: 11, 267: 11,
  268: 12, 269: 19, 270: 19, 271: 4, 272: 30,
  273: 11, 274: 11, 275: 11, 276: 11, 277: 11,
  // B4c1: conduit cyan (prismarine family), bubble column water-blue,
  // prismarine stairs/slab/double read cyan (matches prismarine 168)
  278: 23, 279: 12,
  280: 23, 281: 23, 282: 23,
  // B4c2: smooth variants read like their families (stone/sand/quartz/redsand)
  283: 11, 284: 2, 285: 14, 286: 11,
  // B4c3: stripped logs read wood-brown (matches log 17)
  287: 13, 288: 13, 289: 13, 290: 13, 291: 13, 292: 13,
  // B4c4: wood trapdoors/plates read wood-brown, buttons read clear
  293: 13, 294: 13, 295: 13, 296: 13, 297: 13,
  298: 13, 299: 13, 300: 13, 301: 13, 302: 13,
  303: 0, 304: 0, 305: 0, 306: 0, 307: 0,
  // B4d1: dried kelp block reads sand-yellow
  308: 2,
  // B4e: wall fans read like floor fans; coral blocks read like corals
  309: 12, 310: 19, 311: 19, 312: 4, 313: 30,
  314: 11, 315: 11, 316: 11, 317: 11, 318: 11,
  319: 12, 320: 19, 321: 19, 322: 4, 323: 30,
  324: 11, 325: 11, 326: 11, 327: 11, 328: 11,
  329: 8, 330: 8, 331: 8, 332: 8, 333: 8, 334: 11, 335: 11, 336: 11, 337: 11,
};

const _B64A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
function mapB64(u8) {
  let s = '';
  for (let i = 0; i < u8.length; i += 3) {
    const a = u8[i], b = i + 1 < u8.length ? u8[i + 1] : 0, c = i + 2 < u8.length ? u8[i + 2] : 0;
    s += _B64A[a >> 2] + _B64A[((a & 3) << 4) | (b >> 4)] + (i + 1 < u8.length ? _B64A[((b & 15) << 2) | (c >> 6)] : '=') + (i + 2 < u8.length ? _B64A[c & 63] : '=');
  }
  return s;
}
// Face offsets (DIR_OFFSETS order: DOWN UP NORTH SOUTH WEST EAST).
const FACE = [[0, -1, 0], [0, 1, 0], [0, 0, -1], [0, 0, 1], [-1, 0, 0], [1, 0, 0]];
// Orthogonal neighbour wake order (WEST/EAST/UP/DOWN/SOUTH/NORTH). Hoisted so
// the per-write wake scans stop allocating a fresh array of arrays; the order
// is the historical one because per-queue insertion order depends on it.
const NB6 = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
// Fluid sideways spread, flat (dx,dz) pairs in vanilla's order: +x, -x, +z,
// -z. Hoisted because updateFluid runs for every queued cell.
const FLUID_DIRS = new Int8Array([1, 0, -1, 0, 0, 1, 0, -1]);

// 1.8 adventure: these item uses bypass CanPlaceOn (mirrors game/adventure.js)
const ADVENTURE_FREE_USE = new Set([328, 342, 343, 407, 408, 422, 383, 401]);

// blocks flowing water/lava wash away (vanilla): torches, wire, plates,
// rails, string, switches, diodes, plants, snow, reeds, fire. Levers etc.
// drop themselves; doors/chests/sensors are solid enough to stand in flow.
const FRAGILE = new Set([50, 75, 76, 55, 70, 72, 147, 148, 66, 27, 28, 157,
  132, 69, 77, 143, 93, 94, 149, 150, 31, 32, 37, 38, 78, 83, 51, 140, 176, 177]);

// Map-compatible view over one Rust ticks26 queue. Every mutation updates both
// the JS Map mirror (save format, snapshots) and the Rust queue (ordering and
// due selection); the shipped path pops due entries through popDue().
const SIM_QID = { fluid: 0, diode: 1, obs: 2, torch: 3, lamp: 4 };
class SimQueue {
  constructor(sim, kind, map) {
    this.sim = sim;
    this.kind = kind;
    this.qid = SIM_QID[kind] || 0;
    this.map = map instanceof Map ? map : new Map();
    // Compact mutation log for the resident Rust queue (6 u32 per op:
    // op, x, y, z, due, payload). Flushed in one wasm call by dueBatch().
    this.opBuf = new Int32Array(600);
    this.opN = 0;
    for (const [k, v] of this.map) this._op(1, k, v);
    this.syncAll();
  }
  _growOp(n) {
    let b = this.opBuf;
    if (n <= b.length) return b;
    let size = b.length * 2;
    while (size < n) size *= 2;
    const nb = new Int32Array(size);
    nb.set(b.subarray(0, this.opN));
    this.opBuf = nb;
    return nb;
  }
  _push6(a, b, c, d, e, f) {
    const n = this.opN;
    const buf = this._growOp(n + 6);
    buf[n] = a; buf[n + 1] = b; buf[n + 2] = c; buf[n + 3] = d; buf[n + 4] = e; buf[n + 5] = f;
    this.opN = n + 6;
  }
  _op(op, k, v) {
    let x, y, z;
    if (v && v.x !== undefined) { x = v.x | 0; y = v.y | 0; z = v.z | 0; }
    else { const a = k.split(','); x = a[0] | 0; y = a[1] | 0; z = a[2] | 0; }
    const p = this.kind === 'diode' || this.kind === 'obs' ? (v && v.on ? 1 : 0)
      : this.kind === 'torch' ? (((v && v.want) ? 1 : 0) | ((((v && v.m) || 0) & 7) << 1)) : 0;
    this._push6(op, x, y, z, (v && v.until) | 0, p >>> 0);
  }
  payloadOf(v) {
    if (this.kind === 'diode' || this.kind === 'obs') return v && v.on ? 1 : 0;
    if (this.kind === 'torch') return ((v && v.want) ? 1 : 0) | ((((v && v.m) || 0) & 7) << 1);
    return 0;
  }
  coordsOf(k, v) {
    if (v && v.x !== undefined) return [v.x | 0, v.y | 0, v.z | 0];
    const a = k.split(',');
    return [a[0] | 0, a[1] | 0, a[2] | 0];
  }
  // The JS Map is the authoritative queue (save format + ordering). The Rust
  // queue is filled one batch call per tick by dueBatch() (queue in, results
  // out), so mutations stay pure JS with no per-entry wasm round trip.
  syncAll() {}
  rset(k, v) {}
  rcancel(k, v) {}
  get size() { return this.map.size; }
  get(k) { return this.map.get(k); }
  has(k) { return this.map.has(k); }
  set(k, v) {
    this.map.set(k, v);
    let x, y, z;
    if (v && v.x !== undefined) { x = v.x | 0; y = v.y | 0; z = v.z | 0; }
    else { const a = k.split(','); x = a[0] | 0; y = a[1] | 0; z = a[2] | 0; }
    const p = this.kind === 'diode' || this.kind === 'obs' ? (v && v.on ? 1 : 0)
      : this.kind === 'torch' ? (((v && v.want) ? 1 : 0) | ((((v && v.m) || 0) & 7) << 1)) : 0;
    this._push6(1, x, y, z, (v && v.until) | 0, p >>> 0);
    return this;
  }
  delete(k) {
    if (!this.map.has(k)) return false;
    const v = this.map.get(k);
    this.map.delete(k);
    this._op(2, k, v);
    return true;
  }
  clear() { this.map.clear(); this._push6(0, 0, 0, 0, 0, 0); }
  *[Symbol.iterator]() { yield* this.map; }
  entries() { return this.map.entries(); }
  keys() { return this.map.keys(); }
  values() { return this.map.values(); }
  forEach(fn, thisArg) { this.map.forEach(fn, thisArg); }
  // Ask Rust which entries of the current map are due (one batched wasm call
  // uploads the queue in Map order and returns the due entries). Does not
  // delete: callers delete each key just before its callback, matching the
  // live Map loop semantics.
  dueBatch(tick, maxScan = 0) {
    const sim = this.sim;
    if (!sim || this.map.size > 8192) { this.opN = 0; return null; }
    // Resident queue: apply the mutation log, then pop due entries in insertion
    // order. Empty queues still need pending ops/clear flushed.
    if (typeof sim.popDueResident === 'function') {
      if (this.map.size === 0 && this.opN === 0) return [];
      const res = sim.popDueResident(this.qid, tick, maxScan || 0, this.opBuf, this.opN);
      if (res) {
        this.opN = 0;
        const o = res.o, n = res.n, out = [];
        for (let i = 0; i < n; i++) {
          const b = i * 5;
          const k = (o[b] | 0) + ',' + (o[b + 1] | 0) + ',' + (o[b + 2] | 0);
          const v = this.map.get(k);
          if (v !== undefined) out.push([k, v]);
        }
        return out;
      }
      return null;
    }
    if (typeof sim.tickBatch !== 'function') return null;
    this.opN = 0;
    if (this.map.size === 0) return [];
    const recs = sim.tickBatch(this.qid, tick, maxScan || 0, this.map, this.kind);
    if (!recs) return null;
    const out = [];
    for (let i = 0; i < recs.length; i++) {
      const r = recs[i];
      const k = r.x + ',' + r.y + ',' + r.z;
      const v = this.map.get(k);
      if (v !== undefined) out.push([k, v]);
    }
    return out;
  }
  popDue(tick, maxScan = 0) {
    const due = this.dueBatch(tick, maxScan);
    if (due) {
      for (const [k] of due) this.map.delete(k);
      return due;
    }
    const out = [];
    let n = 0;
    for (const [k, q] of this.map) {
      if (maxScan > 0 && ++n > maxScan) break;
      if (tick >= q.until) out.push([k, q]);
    }
    for (const [k] of out) this.map.delete(k);
    return out;
  }
  // Live Map-compatible iteration for the redstone queues: due selection is
  // batched in Rust, callbacks still run in JS Map order and may append new
  // keys (they stay in the map for the next tick, as the wasm queue is only
  // an ordering/due helper).
  runDue(tick, maxScan, cb) {
    const due = this.dueBatch(tick, maxScan);
    if (due) {
      for (const [k, q] of due) {
        if (this.map.get(k) !== q) continue;
        this.map.delete(k);
        cb(k, q);
      }
      return;
    }
    let n = 0;
    const map = this.map;
    for (const [k, q] of map) {
      if (maxScan > 0 && ++n > maxScan) break;
      if (tick >= q.until) {
        this.map.delete(k);
        cb(k, q);
      }
    }
  }
  runDueRust(tick, maxScan, cb) { this.runDue(tick, maxScan, cb); }
}

// items that can go into a flower pot (client tile-renderer FLOWER_POT_IDS)
const POT_PLANT = new Set([37, 38, 6, 39, 40, 32, 31, 81]);

// 1.8 biomes where still water freezes (frozen ocean/river, ice
// plains + spikes, ice mountains, cold taiga + hills, cold beach)
const COLD_BIOME = new Set([10, 11, 12, 13, 26, 30, 31, 140]);

// vanilla 1.8 BlockFire tables: id -> [encouragement, flammability]
const FLAMMABLE = {
  5: [5, 20], 17: [5, 5], 162: [5, 5], 18: [30, 60], 19: [30, 60],
  35: [30, 60], 31: [60, 100], 32: [60, 100], 37: [60, 100], 38: [60, 100],
  39: [60, 100], 40: [60, 100], 106: [15, 100], 47: [30, 20], 46: [15, 100],
  170: [60, 20], 171: [60, 20], 173: [5, 5],
};

function chatJson(text) { return JSON.stringify({ text }); }
function sysFmt(s) { return chatJson('§7' + s); }

// World option helpers shared by the create screen, the edit screen and the
// server. The storage shape stays the same: the index/meta carries a game mode
// name, the save carries the numeric gameMode plus the other existing fields,
// with optional metadata (experiments, dataPacks, bonusChest) added alongside.
export const WORLD_TYPES = Object.freeze(['default', 'flat', 'largeBiomes', 'amplified', 'singleBiome', 'debug', 'customized']);
export const GAME_MODE_NAMES = Object.freeze(['survival', 'creative', 'adventure', 'spectator']);
export const GAME_RULE_DEFAULTS = Object.freeze({
  commandBlockOutput: true, doDaylightCycle: true, doEntityDrops: true,
  doFireTick: true, doMobLoot: true, doMobSpawning: true, doTileDrops: true,
  keepInventory: false, logAdminCommands: true, mobGriefing: true,
  naturalRegeneration: true, randomTickSpeed: 3, reducedDebugInfo: false,
  sendCommandFeedback: true, showDeathMessages: true,
});
const WORLD_TYPE_SET = new Set(WORLD_TYPES);

// Accept the names the singleplayer list uses and numeric protocol ids.
export function gameModeId(v) {
  if (typeof v === 'number' && Number.isFinite(v)) return Math.max(0, Math.min(3, Math.trunc(v)));
  const s = String(v ?? '').trim().toLowerCase();
  if (s === '1' || s === 'creative' || s === 'c') return 1;
  if (s === '2' || s === 'adventure' || s === 'a') return 2;
  if (s === '3' || s === 'spectator' || s === 'sp') return 3;
  return 0;
}
export function gameModeName(id) { return GAME_MODE_NAMES[gameModeId(id)]; }

function clampDifficulty(v, def = 1) {
  const n = Number(v);
  if (!Number.isFinite(n)) return def;
  return Math.max(0, Math.min(3, Math.trunc(n)));
}

function sanitizeStringList(v, fallback) {
  if (!Array.isArray(v)) return fallback.slice();
  const out = [];
  for (const raw of v) {
    if (typeof raw !== 'string') continue;
    const s = raw.trim();
    if (s && !out.includes(s)) out.push(s);
  }
  return out;
}

function sanitizeRules(input, base) {
  const out = { ...base };
  const errors = [];
  if (!input || typeof input !== 'object') return { rules: out, errors };
  for (const [k, raw] of Object.entries(input)) {
    if (!Object.prototype.hasOwnProperty.call(out, k)) { errors.push('unknown rule: ' + k); continue; }
    const cur = out[k];
    if (typeof cur === 'boolean') {
      if (typeof raw === 'boolean') out[k] = raw;
      else if (raw === 'true' || raw === 'false') out[k] = raw === 'true';
      else errors.push('bad value for rule ' + k);
    } else if (typeof cur === 'number') {
      const n = Number(raw);
      if (Number.isFinite(n) && Math.trunc(n) === n) out[k] = n;
      else errors.push('bad value for rule ' + k);
    } else if (typeof raw === typeof cur) out[k] = raw;
    else errors.push('bad value for rule ' + k);
  }
  return { rules: out, errors };
}

// Pure option normalizer for both new worlds and saved worlds. Hardcore is
// survival at hard difficulty with cheats and the bonus chest off; debug worlds
// default to spectator when no game mode was given. Old callers that only
// pass name/seed/gameMode keep the old defaults (difficulty 1, survival or
// creative, cheats off except creative).
const DEFAULT_DATA_PACKS = Object.freeze(['vanilla']);
export function normalizeWorldOptions(meta) {
  const m = (meta && typeof meta === 'object') ? meta : {};
  const rawMode = typeof m.gameMode === 'string' ? m.gameMode.trim().toLowerCase() : m.gameMode;
  const hardcore = !!m.hardcore || rawMode === 'hardcore';
  let gameMode = gameModeId(m.gameMode);
  if (hardcore) gameMode = 0;
  const worldType = (typeof m.worldType === 'string' && WORLD_TYPE_SET.has(m.worldType)) ? m.worldType : 'default';
  if (m.gameMode === undefined && worldType === 'debug') gameMode = 3;
  let difficulty = clampDifficulty(m.difficulty, 1);
  if (hardcore) difficulty = 3;
  let allowCheats;
  if (hardcore) allowCheats = false;
  else if (m.allowCheats !== undefined) allowCheats = !!m.allowCheats;
  else allowCheats = gameMode === 1;
  const generateStructures = m.generateStructures !== false;
  const generatorOptions = typeof m.generatorOptions === 'string' ? m.generatorOptions : '';
  let experiments = sanitizeStringList(m.experiments, []);
  let dataPacks = sanitizeStringList(m.dataPacks, DEFAULT_DATA_PACKS);
  if (!dataPacks.includes('vanilla')) dataPacks.unshift('vanilla');
  const { rules } = sanitizeRules(m.rules !== undefined ? m.rules : m.gameRules, GAME_RULE_DEFAULTS);
  return {
    name: typeof m.name === 'string' ? m.name : 'World',
    seed: m.seed,
    gameMode, gameModeName: gameModeName(gameMode), difficulty, hardcore, allowCheats,
    generateStructures, worldType, generatorOptions,
    bonusChest: !hardcore && !!m.bonusChest,
    rules, experiments, dataPacks,
  };
}

// Item 10: 26.3 mob name ("zombie") -> repo mob type id (54). Built from the
// single mob-name table in mobs.js so the two never drift.
const MOB_TYPE_BY_NAME263 = (() => {
  const m = new Map();
  for (let t = 50; t <= 159; t++) { const n = mobName263(t); if (n) m.set(n, t); }
  return m;
})();
function mobTypeForName263(name) {
  const n = String(name == null ? '' : name).replace(/^minecraft:/, '').replace(/^entity\./, '');
  const t = MOB_TYPE_BY_NAME263.get(n);
  return t === undefined ? -1 : t;
}
function spawnerEntityName263(nbt) {
  if (!nbt || typeof nbt !== 'object') return '';
  const fromId = (o) => (o && typeof o.id === 'string' ? o.id.replace(/^minecraft:/, '') : '');
  let n = '';
  if (nbt.SpawnData && typeof nbt.SpawnData === 'object') {
    n = fromId(nbt.SpawnData.entity || nbt.SpawnData) || fromId(nbt.SpawnData);
  }
  if (!n && Array.isArray(nbt.SpawnPotentials)) {
    for (const sp of nbt.SpawnPotentials) {
      const d = sp && (sp.data || sp);
      if (!d || typeof d !== 'object') continue;
      n = fromId(d.entity || d.Entity || d);
      if (n) break;
    }
  }
  if (!n && nbt.Entity) n = fromId(nbt.Entity);
  return n;
}

export class LocalServer {
  constructor(game, opts = {}) {
    this.game = game;
    this.root = opts.root || {};
    this.kv = opts.kv || null;
    this.worldKey = opts.worldKey;
    const srcMeta = (opts.meta && typeof opts.meta === 'object') ? opts.meta : {};
    const n = normalizeWorldOptions(srcMeta);
    // Keep the entry object in sync so list/UI code sees the applied options.
    this.meta = {
      ...srcMeta,
      name: n.name, gameMode: n.gameModeName, difficulty: n.difficulty,
      hardcore: n.hardcore, allowCheats: n.allowCheats,
      generateStructures: n.generateStructures, worldType: n.worldType,
      generatorOptions: n.generatorOptions, bonusChest: n.bonusChest,
      experiments: n.experiments.slice(), dataPacks: n.dataPacks.slice(),
      rules: { ...n.rules },
    };
    this.seed = seedString(this.meta.seed); // full signed 64-bit seed as string (was |0 truncated)
    this.gameMode = n.gameMode;
    this.allowCheats = n.allowCheats;
    this.generateStructures = n.generateStructures;
    // bonusChest is consumed on the first fresh generation; the Setting keeps
    // the creation choice for the save and the Edit World screen.
    this.bonusChest = n.bonusChest;
    this.bonusChestSetting = n.bonusChest;
    this.worldType = n.worldType;
    this.generatorOptions = n.generatorOptions;
    this.experiments = n.experiments;
    this.dataPacks = n.dataPacks;
    this.lanOpen = false; // transient: LAN closes on quit (vanilla)
    this.lanMode = 'survival';
    this.difficulty = n.difficulty;
    this.hardcore = n.hardcore; // world-create locked; death => permanent spectator
    this.deadHardcore = false;
    this._initialRules = { ...n.rules };
    this.gen = createGenerator(this.seed, { structures: this.generateStructures, worldType: this.worldType, generatorOptions: this.generatorOptions });
    this.installDimGuard();
    this._dimSwitch = true;
    this.dim = 0; // 0 overworld, -1 nether, 1 end
    this._dimSwitch = false;
    this.dimState = {}; // per-dimension sim state, see swapDimState
    this.netherGen = null; // lazy: createNetherGenerator on first travel
    this.endGen = null; // lazy: createEndGenerator on first travel
    this.returnPos = null; // overworld portal exit for the trip back
    this.chunks = new Map(); // this dimension's store: "dim:cx,cz" -> {secs, biomes, lastUse}
    // one store per dimension; the current dimension's Map is `this.chunks`
    this.dimChunks = new Map(); // dim -> Map
    this.chunkVer = 0; // bumped on every chunk add/remove/replace; validates the getBlock cache
    this._gc = null; this._gcx = 0; this._gcz = 0; this._gcd = 0; this._gcv = -1;
    this._bcBatch = null; // tick-scoped block-change batch (flushed as multi_block_change)
    this.edits = new Map();  // "cx,cz" -> Map "x,y,z" -> state
    this._editsCache = new Map(); // chunkKey -> serialized [[x,y,z,s]] (persist fast-path; invalidated on edit)
    this.signs = new Map();  // "x,y,z" -> [l1..l4]
    // State the engine keeps outside the 4-bit meta, per dimension:
    // "dim:x,y,z" -> 1 (waterlogged) or a stair shape name.
    this.waterlogged = new Map();
    this.stairShape = new Map();
    this.pots = new Map(); // "x,y,z" -> {item, data} flower-pot contents (tile action 5)
    this.banners = new Map(); // "x,y,z" -> {base, patterns:[{Color,Pattern}]} banner contents (tile action 6)
    this.beehives = new Map(); // "x,y,z" -> {bees:[...]} beehive/bee_nest block entity data
    this.decoratedPots = new Map(); // "x,y,z" -> {decorations:{back,left,right,front}} 26.3 decorated pot block entity faces
    this.blockEntityExtra = new Map(); // "x,y,z" -> extra copied block-entity components
    this.structureBlockEntities = new Map(); // "x,y,z" -> {x,y,z,block,kind,nbt} from template blocks (item 10)
    this.structureEntitiesAll = new Map(); // "x,y,z" -> template entity records (mobs + non-mobs)
    this.structureEntitiesSpawned = new Set(); // "x,y,z" already spawned from a template
    this.jukes = new Map(); // "x,y,z" -> record item id 2256-2267 (playing disc)
   this.chestLoot = new Map(); // "x,y,z" -> items array (generated on first open)
   this.enderInv = new Array(27).fill(null); // per-player ender chest contents (vanilla InventoryEnderChest: global across dims, survives death)
   this.blocks = game.assets.data.blocks;
    // The raw data array may have id gaps (e.g. 338/339): index by row id so
    // this.blocks[id] and for..of both work for every 26.3 block.
    if (Array.isArray(this.blocks) && this.blocks.some((b, i) => b && b.id !== undefined && b.id !== i)) {
      const byId = [];
      for (const b of this.blocks) if (b && b.id !== undefined) byId[b.id] = b;
      this.blocks = byId;
    }
    this.itemsData = game.assets.data.items;
    this.stackSize = new Map();
    for (const b of this.blocks) if (b && b.id !== undefined) this.stackSize.set(b.id, b.stackSize || 64);
    for (const it of this.itemsData) if (it && it.id !== undefined) this.stackSize.set(it.id, it.stackSize || 64);
    // Register the full 26.3 fuel values beside the legacy 1.8 table.
    for (const it of this.itemsData) {
      if (!it || it.id === undefined || !it.name) continue;
      const fv = FUEL_NAMES263[bare263(it.name)];
      if (fv) LocalServer.FUEL[it.id] = fv;
    }
    this.maxDura = new Map();
    for (const it of this.itemsData) if (it && it.id !== undefined) {
      const d = it.maxDurability || it.durability || 0;
      if (d > 0) this.maxDura.set(it.id, d);
    }
    this.assertIds();
    // server-side copy of the player inventory (drives predictions)
    // The real item registry, not a cut-down copy: container code calls more
    // than maxStack (craftResult asks maxDurability), and a missing method
    // threw in the middle of a click and lost the stack.
    const stub = { player: { creative: this.gameMode === 1 }, items: this.game.items, inventory: null, assets: this.game.assets };
    this.sinv = new Inventory(stub);
    stub.inventory = this.sinv;
    this.sinv.game = stub;
    this.openWin = null; // {win: ContainerWindow, id, chestKey?}
    this.winAction = 0;
    this.pos = { x: 0, y: 80, z: 0, yaw: 0, pitch: 0, onGround: true };
    this.health = 20; this.food = 20; this.sat = 5;
    this.exhaustion = 0; // vanilla exhaustion accumulator (4.0 = -1 saturation/food)
    this.xpBar = 0; this.xpLevel = 0; this.xpTotal = 0;
    this.time = 1000; this.age = 0;
    this.spawn = { x: 8.5, y: 80, z: 8.5 };
    // Vanilla 1.8.9 gamerules (GameRules.java order + defaults). randomTickSpeed
    // is the only integer rule; enforce the ones this server simulates:
    // keepInventory/doFireTick/doDaylightCycle/mobGriefing/naturalRegeneration.
    this.rules = { ...GAME_RULE_DEFAULTS, ...(this._initialRules || {}) };
    delete this._initialRules;
    // Java WorldBorder defaults (diameters; worldSize caps the bounds).
    this.wb = { x: 0, z: 0, size: 6e7, oldSize: 6e7, targetSize: 6e7, startTick: 0, durTicks: 0, damage: 0.2, buffer: 5, warnTime: 15, warnBlocks: 5 };
    this.sleeping = false; this.sleepT = 0;
    // fresh-world weather dice (vanilla WorldInfo: first rain 12k-180k out)
    this.raining = false; this.thundering = false;
    this.rainT = 12000 + ((Math.random() * 168000) | 0);
    this.thunderT = -12000 - ((Math.random() * 168000) | 0);
    this.air = 300; this.hurtCd = 0; this.starveT = 0; this.regenT = 0;
    this.blockT = 0; // sword-blocking timer (refreshed by each sword use, cleared on attack/release)
    // generic status-effect map: 1.8 numeric potion id -> {duration, amplifier}.
    // Any effect id fits; fxTick applies the ones this engine simulates.
    this.effects = newEffects();
    this.fallStart = null;
    this.drops = new Map(); // entityId -> {x,y,z,motion,item,age}
    this.orbs = new Map(); // entityId -> {x,y,z,vx,vy,vz,value,age} experience orbs (persisted)
    this.potions = new Map(); // entityId -> thrown splash potion {x,y,z,vx,vy,vz,age,dmg,lingering}
    this.lingered = new Map(); // entityId -> area-effect cloud {x,y,z,r,age,duration,color,effects} (transient)
    this.pearls = new Map(); // entityId -> thrown ender pearl {x,y,z,vx,vy,vz,age}
    this.eyes = new Map(); // entityId -> eye of ender {x,y,z,vx,vy,vz,tx,tz,age} (transient, never persisted)
    this.rockets = new Map(); // entityId -> firework rocket {x,y,z,vx,vy,vz,age,life,item} (transient, never persisted)
    this.fish = null; // active bobber {id,x,y,z,vx,vy,vz,age,state,waitT,biteT} (transient, never persisted)
    this.snows = new Map(); // entityId -> snowball/egg {x,y,z,vx,vy,vz,age,kind}
    this.shots = new Map(); // entityId -> player arrow {x,y,z,vx,vy,vz,age,power,punch,flame,crit} (transient, never persisted)
    this.falls = new Map(); // entityId -> falling block {x,y,z,vy,state,age,fell} (transient, never persisted)
   this.boats = new Map(); // entityId -> boat {x,y,z,yaw,vx,vy,vz,speed,age} (transient, never persisted)
   this.ridingBoat = -1; // boat entityId we sit in (-1 = on foot)
   this.boatInput = { fwd: 0, side: 0 }; // latest steer_vehicle while riding
    this.carts = new Map(); // entityId -> cart {x,y,z,vx,vy,vz,yaw,type,fuel,slots,hp,age} (persisted, see packDimState)
    // P10: paintings [{x,y,z (min-corner hang cell),w,h (blocks),sx,sy,sz (primary support),facing,title,eid}] (eids transient, persisted below)
    this.paintings = [];
    this.frames = []; // item frames [{x,y,z (hang cell),sx,sy,sz (support),facing,item|null,rotation,eid}] (eids transient, persisted below)
    this.displays = new Map(); // item/block/text display entities (item 3, persisted per dim)
    this.leashKnots = new Map(); // fence leash knots keyed "x,y,z" (item 3, persisted per dim)
    this.leashLinks = []; // packed leash holders for the current dim state (item 3)
    this.stands = []; // armor stands [{x,y,z (feet),yaw,vy,gear[5],name,eid}] (eids transient, persisted below)
    this.ridingCart = -1; // cart entityId we sit in (-1 = on foot)
    this.ridingHorse = -1; // horse mob id we sit on (-1 = on foot)
    this.horseInput = { fwd: 0, side: 0 }; // latest steer_vehicle while riding (H1b drives)
    this.ridingPig = -1; // pig mob id we sit on (-1 = on foot)
    this.pigInput = { fwd: 0, side: 0 }; // latest steer_vehicle while riding (P1 drives)
    this.nextEid = 1000;
    this.mobs = null; // set by mobs.js attach
    this.tickN = 0;
    this.conn = null;
    this.running = false;
    this.runId = 0; // invalidates a suspended start()/travelTo() after stop()
    this.tripId = 0; // newest travelTo wins if two trips overlap
    this.saveT = 0;
    this.streamQueue = [];
    this.clientChunks = new Set(); // dim:cx,cz keys the client has been sent (mirrors map_chunk/unload traffic)
    this.streamR = 7;
    this.exactR = 16; // exact vanilla-populate radius; chunks beyond stream
    // as fast base terrain and upgrade to exact as the player approaches
    this.fastKeys = new Set(); // dim:cx,cz keys of non-exact (fast) chunks
    this.genWorkers = []; // off-main-thread worldgen pool (see startGenWorker); empty = sync fallback
    this._genSeq = 0; // pair-striping cursor for postGen (see below)
    this.genPending = new Map(); // token -> {k, done?, wi, cx, cz, dim} in-flight worker gens
    this.genKeys = new Set(); // chunk keys with a worker gen in flight
    this.genToken = 0;
    this._genReadyRes = null;
  }

  blockRow(id) {
    const arr = this.blocks || [];
    const hit = arr[id | 0];
    if (hit && (hit.id === undefined || hit.id === (id | 0))) return hit;
    for (const b of arr) if (b && b.id === (id | 0)) return b;
    return null;
  }

  assertIds() {
    const byId = (id) => (this.blockRow(id) || {}).name;
    const expect = [[1, 'stone'], [2, 'grass'], [7, 'bedrock'], [9, 'water'], [12, 'sand'], [17, 'log'], [50, 'torch'], [54, 'chest'], [63, 'standing_sign'], [130, 'ender_chest']];
    for (const [id, nm] of expect) {
      if (byId(id) !== nm) throw new Error('blocks.json id mismatch: ' + id + ' is ' + byId(id) + ', want ' + nm);
    }
  }

  // ---- chunk store -----------------------------------------------------------
  key(cx, cz) { return this.dim + ':' + cx + ',' + cz; }

  // Integrated-server view distance follows the client's render-distance
  // setting (vanilla SP behavior), clamped to the 2..32 range. Chunks
  // beyond the exact-generation radius use the fast base-terrain path and
  // upgrade to exact populate as the player approaches; below 2 the client
  // culls everything anyway.
  syncStreamR() {
    const g = this.game;
    const rd = (g && g.settings && g.settings.renderDistance) || 8;
    this.streamR = Math.max(2, Math.min(rd, 32));
  }

  // Options for the nether/end generators: legacy structure flag plus the
  // structures2 bridge inputs on a 26.3 world (tables + state table from the
  // overworld adapter). Legacy 1.8 worlds and ?structures2=js keep the legacy
  // path; the generator's own fallback handles a bridge failure per chunk.
  dimGenOpts() {
    const o = { structures: this.generateStructures !== false };
    if (this.generator === '263' && this.gen263 && this.gen263._stateTable) {
      o.stateTable = this.gen263._stateTable;
      let path = 'auto';
      try { path = this.gen263Structures2Path(); } catch { path = 'auto'; }
      if (path === 'js') o.structures2 = { js: true };
      else if (this.gen263Structure2Tables) {
        o.structures2 = {
          tables: this.gen263Structure2Tables,
          stateTable: this.gen263._stateTable,
          biomes263: this.biomes263 || null,
        };
      }
    }
    return o;
  }

  // Native 26.3 Nether/End bridge when the world uses that generator and the
  // datapack/tables are loaded; legacy 1.8 JS generator for ?nether=js /
  // ?end=js (or when the native stage is unavailable).
  makeDimGen(dim) {
    const o = this.dimGenOpts();
    if (this.generator === '263' && this.gen263 && this.gen263._stateTable) {
      const path = dim === -1 ? this.gen263NetherPath() : this.gen263EndPath();
      if (path !== 'js' && this.gen263Data) {
        try {
          const no = {
            ...o, seed: this.seed, data: this.gen263Data,
            biomes263: this.biomes263 || null,
          };
          const g = dim === -1 ? createNether263Generator(no) : createEnd263Generator(no);
          if (g.ready) {
            g.dimPath = 'rust';
            return g;
          }
          if (!this.gen263DimErrors) this.gen263DimErrors = {};
          this.gen263DimErrors[dim === -1 ? 'nether' : 'end'] =
            (g.info && g.info.error) || 'native dimension stage not ready';
        } catch (e) {
          if (!this.gen263DimErrors) this.gen263DimErrors = {};
          this.gen263DimErrors[dim === -1 ? 'nether' : 'end'] = String((e && e.message) || e);
        }
      } else if (path === 'js') {
        if (!this.gen263DimErrors) this.gen263DimErrors = {};
        this.gen263DimErrors[dim === -1 ? 'nether' : 'end'] = 'js path selected';
      } else if (!this.gen263Data) {
        if (!this.gen263DimErrors) this.gen263DimErrors = {};
        this.gen263DimErrors[dim === -1 ? 'nether' : 'end'] = '26.3 datapack missing';
      }
    }
    const g = dim === -1 ? createNetherGenerator(this.seed, o) : createEndGenerator(this.seed, o);
    g.dimPath = 'js';
    return g;
  }

  genFor(dim) {
    if (dim === -1) {
      if (!this.netherGen) this.netherGen = this.makeDimGen(-1);
      return this.netherGen;
    }
    if (dim === 1) {
      if (!this.endGen) this.endGen = this.makeDimGen(1);
      return this.endGen;
    }
    return this.gen;
  }

  // Count one Nether/End generated chunk as Rust or JS. One entry per
  // (dimension, chunk): regenerating the same chunk replaces its contribution
  // instead of double-counting it. Unknown paths are ignored, never guessed.
  noteDimPath(dim, path, cx, cz, error = null) {
    if (dim !== -1 && dim !== 1) return;
    if (path !== 'rust' && path !== 'js') return;
    if (!Number.isFinite(cx) || !Number.isFinite(cz)) return;
    const st = this.gen263Stats || (this.gen263Stats = this.newGenStats());
    if (!st._dimByChunk) st._dimByChunk = new Map();
    const name = dim === -1 ? 'nether' : 'end';
    if (error) {
      if (!this.gen263DimErrors) this.gen263DimErrors = {};
      this.gen263DimErrors[name] = error;
    } else if (path === 'rust' && this.gen263DimErrors) {
      delete this.gen263DimErrors[name];
    }
    const key = dim + ':' + (cx | 0) + ',' + (cz | 0);
    const prev = st._dimByChunk.get(key);
    const bump = (p, delta) => {
      if (dim === -1) {
        if (p === 'rust') st.netherRust = Math.max(0, (st.netherRust || 0) + delta);
        else st.netherJs = Math.max(0, (st.netherJs || 0) + delta);
      } else {
        if (p === 'rust') st.endRust = Math.max(0, (st.endRust || 0) + delta);
        else st.endJs = Math.max(0, (st.endJs || 0) + delta);
      }
    };
    if (prev === path) {
      if (error && st.wasm) {
        const ek = dim === -1 ? 'netherError' : 'endError';
        if (!st.wasm[ek]) st.wasm[ek] = error;
      }
      return;
    }
    if (prev) bump(prev, -1);
    bump(path, 1);
    st._dimByChunk.set(key, path);
    if (path === 'rust') {
      if (!st.wasm) st.wasm = {};
      st.wasm[dim === -1 ? 'nether' : 'end'] = true;
    } else if (error && st.wasm) {
      const ek = dim === -1 ? 'netherError' : 'endError';
      if (!st.wasm[ek]) st.wasm[ek] = error;
    }
  }

  // Record one target chunk's structures2 contribution. A chunk has exactly
  // one current entry per dimension: when a fast provisional chunk is later
  // replaced by its decorated result (or any chunk is re-decorated), the old
  // entry is replaced instead of being added a second time.
  applyS2ChunkStats(dim, cx, cz, contrib) {
    if (this.generator !== '263' || !contrib) return;
    if (dim !== 0 && dim !== -1 && dim !== 1) return;
    cx = cx | 0; cz = cz | 0;
    const next = {
      chunks: Math.max(0, contrib.chunks | 0),
      placed: Math.max(0, contrib.placed | 0),
      blocks: Math.max(0, contrib.blocks | 0),
      starts: Math.max(0, contrib.starts | 0),
    };
    if (!next.chunks && !next.placed && !next.blocks && !next.starts) return;
    const st = this.gen263Stats || (this.gen263Stats = this.newGenStats());
    if (!st._s2ByChunk) st._s2ByChunk = new Map();
    const key = dim + ':' + cx + ',' + cz;
    const prev = st._s2ByChunk.get(key) || { chunks: 0, placed: 0, blocks: 0, starts: 0 };
    const dc = next.chunks - prev.chunks, dp = next.placed - prev.placed;
    const db = next.blocks - prev.blocks, ds = next.starts - prev.starts;
    st._s2ByChunk.set(key, next);
    if (!dc && !dp && !db && !ds) return;
    if (dim === 0) {
      st.s2Chunks += dc; st.s2Placed += dp; st.s2Blocks += db; st.s2Starts += ds;
    } else if (dim === -1) {
      st.s2NetherChunks += dc; st.s2NetherPlaced += dp; st.s2NetherBlocks += db; st.s2NetherStarts += ds;
    } else {
      st.s2EndChunks += dc; st.s2EndPlaced += dp; st.s2EndBlocks += db; st.s2EndStarts += ds;
    }
  }

  // Sync-generated chunks (no worker, or a chunk under the player/portal) feed
  // the same per-dimension structures2 counters the worker stage updates. Read
  // the chunk's own entry from the generator's per-chunk table so regenerating
  // or re-decorating the same chunk replaces its contribution.
  noteDimS2Stats(dim, g, cx, cz) {
    if (this.generator !== '263') return;
    if (dim !== 0 && dim !== -1 && dim !== 1) return;
    if (!Number.isFinite(cx) || !Number.isFinite(cz)) return;
    let prov = null;
    if (dim === 0) {
      prov = this.gen263 && typeof this.gen263._raw === 'function' ? this.gen263._raw() : null;
    } else {
      if (g && typeof g.structures2Chunk === 'function') prov = g;
      else if (dim === -1 && this.netherGen && typeof this.netherGen.structures2Chunk === 'function') prov = this.netherGen;
      else if (dim === 1 && this.endGen && typeof this.endGen.structures2Chunk === 'function') prov = this.endGen;
    }
    if (prov && typeof prov.structures2Chunk === 'function') {
      this.applyS2ChunkStats(dim, cx, cz, prov.structures2Chunk(cx | 0, cz | 0));
      return;
    }
    // Fallback for legacy-shaped generators without the chunk table: update
    // from the cumulative info delta, replacing the same chunk's entry.
    const info = g && g.structures2Info;
    if (!info) return;
    const prev = g._s2StatPrev || { chunks: 0, placed: 0, blocks: 0, starts: 0 };
    const cur = { chunks: info.chunks | 0, placed: info.placed | 0, blocks: info.blocks | 0, starts: info.starts | 0 };
    const dc = cur.chunks - prev.chunks, dp = cur.placed - prev.placed;
    const db = cur.blocks - prev.blocks, ds = cur.starts - prev.starts;
    g._s2StatPrev = cur;
    if (!dc && !dp && !db && !ds) return;
    this.applyS2ChunkStats(dim, cx, cz, { chunks: dc, placed: dp, blocks: db, starts: ds });
  }

  swapDimState(dim) {
    // Block-keyed sim maps must not leak across dimensions (the nether
    // has its own hoppers/furnaces/registries/queues). Edits need no
    // swap: chunk keys already carry the dimension.
    this.dimState[this.dim] = {
      hoppers: this.hoppers, furnaces: this.furnaces, campfires: this.campfires, disp: this.disp,
      brews: this.brews, beacons: this.beacons, anvils: this.anvils, enchants: this.enchants,
      signs: this.signs, chestLoot: this.chestLoot, noteTune: this.noteTune, cmdb: this.cmdb,
      rsWeighted: this.rsWeighted, rsSens: this.rsSens, rsRails: this.rsRails,
      rsHooks: this.rsHooks, rsNote: this.rsNote, rsAnalog: this.rsAnalog,
      rsPow: this.rsPow, rsCompLvl: this.rsCompLvl, rsTorchOut: this.rsTorchOut,
      rsFluid: this.rsFluid, rsFire: this.rsFire, rsGrow: this.rsGrow,
     shulkers: this.shulkers,
      conduits: this.conduits,
      boats: this.boats,
      displays: this.displays,
      leashKnots: this.leashKnots,
      lingered: this.lingered,
      crystals: (this.crystals || []).map(({ x, y, z, alive }) => ({ x, y, z, alive })),
      dragonKilled: !!this.dragonKilled,
      savedMobs: this.savedMobs || [],
      savedDrops: this.savedDrops || [],
      savedPearls: this.savedPearls || [],
      savedOrbs: this.savedOrbs || [],
      _dimKey: this.dim,
    };
    // The packed state must own fresh Map objects (see packContainerMaps).
    this.packContainerMaps(this.dimState[this.dim]);
    this.dimState[this.dim].carts = this.carts;
    this.dimState[this.dim].rsDetect = this.rsDetect;
    this.dimState[this.dim].skulls = this.skulls;
    this.dimState[this.dim].pots = this.pots;
    this.dimState[this.dim].banners = this.banners;
    this.dimState[this.dim].decoratedPots = this.decoratedPots;
    this.dimState[this.dim].jukes = this.jukes;
    this.dimState[this.dim].eggHatch = this.eggHatch;
    this.dimState[this.dim].leashLinks = packLeashLinks263(this);
    this.dimState[this.dim].paintings = packPaintings263(this);
    this.dimState[this.dim].frames = packFrames263(this);
    this.dimState[this.dim].stands = (this.stands || []).map((st) => ({ x: st.x, y: st.y, z: st.z, yaw: st.yaw || 0, gear: (st.gear || []).map((g) => (g ? { ...g } : null)), name: st.name || null }));
    // stuck arrows persist per-dimension (vanilla EntityArrow inGround saves
    // with the chunk); flying arrows are transient and die on swap
    this.dimState[this.dim].arrows = [...(this.shots || [])].filter(([, a]) => a && a.stuck).map(([id, a]) => this.packArrow(id, a));
    // live mobs of the old dim return to its saved list (chunk lists);
    // pending saved mobs already there stay untouched
    if (this.mobs) {
      const live = [];
      for (const m of this.mobs.list.values()) live.push(packMobAI263(m, this.mobs.packMob(m)));
      const stPrev = this.dimState[this.dim];
      const pending = Array.isArray(stPrev.savedMobs) ? stPrev.savedMobs : [];
      stPrev.savedMobs = pending.concat(live);
      this.mobs.list.clear();
    }
    this.dimState[this.dim].savedDrops = this.drops ? [...this.drops.entries()].map(([id, d]) => ({ id, x: d.x, y: d.y, z: d.z, vx: d.vx, vy: d.vy, vz: d.vz, age: d.age, item: { ...d.item } })) : [];
    this.dimState[this.dim].savedPearls = this.pearls ? [...this.pearls.entries()].map(([id, a]) => ({ id, x: a.x, y: a.y, z: a.z, vx: a.vx, vy: a.vy, vz: a.vz, age: a.age })) : [];
    this.dimState[this.dim].savedOrbs = this.orbs ? [...this.orbs.entries()].map(([id, o]) => ({ id, x: o.x, y: o.y, z: o.z, vx: o.vx, vy: o.vy, vz: o.vz, value: o.value, age: o.age })) : [];
    // the live maps are replaced by the incoming dim's restore below
    for (const [id, a] of [...(this.shots || [])]) if (a && a.stuck) this.shots.delete(id);
    this.carts = this.carts || new Map();
    this.skulls = this.skulls || null;
    const st8 = this.dimState[dim] || {};
    this.hoppers = st8.hoppers || new Map(); this.furnaces = st8.furnaces || new Map(); this.campfires = st8.campfires || new Map();
    this.disp = st8.disp || new Map(); this.signs = st8.signs || new Map();
    this.brews = st8.brews || new Map(); this.beacons = st8.beacons || new Map(); this.anvils = st8.anvils || new Map(); this.enchants = st8.enchants || new Map();
    this.chestLoot = st8.chestLoot || new Map(); this.noteTune = st8.noteTune || new Map();
    this.cmdb = st8.cmdb || null;
    this.rsWeighted = st8.rsWeighted || null; this.rsSens = st8.rsSens || null;
    this.rsRails = st8.rsRails || null; this.rsHooks = st8.rsHooks || null;
    this.rsNote = st8.rsNote || null; this.rsAnalog = st8.rsAnalog || new Map();
    this.rsPow = st8.rsPow || new Map(); this.rsCompLvl = st8.rsCompLvl || new Map();
    this.rsTorchOut = st8.rsTorchOut || null;
    this.rsFluid = st8.rsFluid || null; this.rsFire = st8.rsFire || null;
    this.rsGrow = st8.rsGrow || null;
    this.carts = st8.carts instanceof Map ? st8.carts : loadCarts263(this, st8.carts || []);
    this.boats = st8.boats instanceof Map ? st8.boats : loadBoats263(this, st8.boats || []);
    this.displays = st8.displays instanceof Map ? st8.displays : loadDisplays263(this, st8.displays || []);
    this.leashKnots = st8.leashKnots instanceof Map ? st8.leashKnots : loadLeashKnots263(this, st8.leashKnots || []);
    // loadClouds263 clears s.lingered first, so pass a fresh holder: `this`
    // still points at the outgoing dimension's map (also stored in dimState).
    this.lingered = st8.lingered instanceof Map ? st8.lingered : loadClouds263({}, st8.lingered || []);
    {
      const cm = st8.conduits instanceof Map ? st8.conduits : loadConduits263(this, st8.conduits || {});
      this.conduits = cm && cm.size ? cm : null;
    }
    this.rsDetect = st8.rsDetect || null;
    this.skulls = st8.skulls || null;
    this.pots = st8.pots || new Map();
    this.banners = st8.banners || new Map();
    this.decoratedPots = st8.decoratedPots || new Map();
    this.jukes = st8.jukes || new Map();
    this.eggHatch = st8.eggHatch || null; // turtle-egg crack stages "x,y,z" -> 1
    this.shulkers = st8.shulkers || null;
    this.paintings = loadPaintings263(this, st8.paintings || []);
    this.frames = loadFrames263(this, st8.frames || []);
    this.stands = st8.stands || [];
    this.arrows = st8.arrows || [];
    this.shots = new Map();
    for (const o of this.arrows) this.restoreArrow(o);
    this.crystals = (st8.crystals && st8.crystals.length) ? st8.crystals : null; // end crystals [{x,y,z,alive}] (eids transient)
    this.dragonKilled = !!st8.dragonKilled;
    this.savedMobs = st8.savedMobs || [];
    this.savedDrops = st8.savedDrops || [];
    this.savedPearls = st8.savedPearls || [];
    this.savedOrbs = st8.savedOrbs || [];
    this._dimSwitch = true;
    this.dim = dim;
    this._dimSwitch = false;
    // hand this dim's pending saved mobs to the mob system
    if (this.mobs) {
      if (!this.mobs.savedMobs) this.mobs.savedMobs = new Map();
      this.mobs.savedMobs.set(dim, this.savedMobs);
    }
    this.leashLinks = Array.isArray(st8.leashLinks) ? st8.leashLinks : [];
    loadLeashLinks263(this, this.leashLinks);
    this._leashSent = null; // links are re-sent for the new dimension's targets
    // rebuild live drops/pearls from saved rows (ids kept; re-emitted by
    // spawnDrops/spawnPearls after streaming, like carts/frames)
    this.drops = new Map((this.savedDrops || []).map((d) => [d.id, { x: d.x, y: d.y, z: d.z, vx: d.vx || 0, vy: d.vy || 0, vz: d.vz || 0, age: d.age || 0, item: { ...d.item } }]));
    this.pearls = new Map((this.savedPearls || []).map((a) => [a.id, { x: a.x, y: a.y, z: a.z, vx: a.vx || 0, vy: a.vy || 0, vz: a.vz || 0, age: a.age || 0 }]));
    this.orbs = new Map((this.savedOrbs || []).map((o) => [o.id, { x: o.x, y: o.y, z: o.z, vx: o.vx || 0, vy: o.vy || 0, vz: o.vz || 0, value: o.value || 1, age: o.age || 0, lx: o.x, ly: o.y, lz: o.z }]));
    if (this.sim && this.sim.ready) this.syncSimQueues();
  }

  crystalAt(eid) {
    if (!this.crystals) return null;
    return this.crystals.find((c) => c.eid === eid && c.alive) || null;
  }

  ensureCrystals() {
    // one crystal per pillar top; (re)spawns object entities for live ones
    const gen = this.genFor(1);
    if (!gen.pillars) return;
    if (!this.crystals || !this.crystals.length) {
      this.crystals = gen.pillars.map((p) => ({ x: p.x + 0.5, y: 62 + p.h + 1, z: p.z + 0.5, alive: true, eid: null }));
    }
    for (const c of this.crystals) {
      if (!c.alive || c.eid) continue;
      c.eid = this.nextEid++;
      this.send({ name: 'spawn_entity', entityId: c.eid, type: 51, x: c.x, y: c.y, z: c.z, pitch: 0, yaw: 0, objectData: 0, velocity: { x: 0, y: 0, z: 0 } });
    }
  }

  clearCrystals() {
    if (!this.crystals) return;
    for (const c of this.crystals) {
      if (c.eid) { this.send({ name: 'entity_destroy', entityIds: [c.eid] }); c.eid = null; }
    }
  }

  breakCrystal(eid) {
    const c = this.crystalAt(eid);
    if (!c) return;
    c.alive = false;
    this.send({ name: 'entity_destroy', entityIds: [eid] });
    c.eid = null;
    this.explode(c.x, c.y, c.z, 6); // vanilla crystal blast (hurts the dragon too)
  }

  standAt(eid) {
    return (this.stands || []).find((st) => st.eid === eid) || null;
  }

  standSolidAt(x, y, z) {
    // fallen-stand rest: any collision surface (vanilla EntityArmorStand
    // falls with gravity and rests on whatever it lands on, fences included)
    const id = idOf(this.getBlock(x, y, z));
    return id !== 0 && id !== B.WATER && id !== B.WATER_S && id !== 10 && id !== B.LAVA_S && id !== B.FIRE;
  }

  solidTopAt(x, y, z) {
    // vanilla World.doesBlockHaveSolidTopSurface (World.java:2419): opaque
    // material + full cube, or stairs-top, single-slab-top, hopper, or
    // 7-layer snow. Slabs/fences/glowstone/TNT do NOT count (fences and
    // bottom slabs never did; glowstone/TNT materials are translucent).
    const s = this.getBlock(x, y, z), id = idOf(s), m = metaOf(s);
    if (this.isOpaqueCube(x, y, z) && id !== 46 && id !== 89 && id !== 169) return true;
    if (this.isStairs(id) && (m & 4)) return true;
    if ((id === 44 || id === 126) && (m & 8)) return true;
    if (id === 154) return true;
    if (id === 78 && (m & 7) === 6) return true;
    return false;
  }

  spawnStands() {
    // (re)emit every armor stand of the current dimension (boot + dimension travel)
    if (!this.stands) return;
    for (const st of this.stands) {
      if (st.eid) continue;
      st.eid = this.nextEid++;
      st.vy = 0;
      this.send({ name: 'spawn_entity', entityId: st.eid, type: 78, x: st.x, y: st.y, z: st.z, pitch: 0, yaw: st.yaw || 0, objectData: 0, velocity: { x: 0, y: 0, z: 0 }, name263: 'minecraft:armor_stand', metadata: spawnMeta263('armor_stand', armorStandMetaValues263(st), st) });
      this.standMeta(st);
    }
  }

  standMeta(st) {
    // Real 26.3 ArmorStand metadata: LivingEntity fields plus DATA_CLIENT_FLAGS
    // and the six DATA_*_POSE ROTATIONS entries (0 for survival stands).
    const md = metaSnapshot263('armor_stand', armorStandMetaValues263(st));
    if (st && typeof st === 'object') st._meta263Sent = md;
    this.send({ name: 'entity_metadata', entityId: st.eid, metadata: md });
    for (let i = 0; i < 5; i++) {
      if (st.gear[i]) this.send({ name: 'entity_equipment', entityId: st.eid, slot: i, item: st.gear[i] });
    }
  }

  placeStand(x, y, z, face, held) {
    // vanilla ItemArmorStand: top face of a solid block only, two air cells
    // above (the stand is ~2 blocks tall), yaw snapped to 45 degrees
    if (face !== 1) return false;
    if (!this.solidTopAt(x, y, z)) return false;
    if (y + 2 > 319) return false;
    if (idOf(this.getBlock(x, y + 1, z)) !== 0) return false;
    if (idOf(this.getBlock(x, y + 2, z)) !== 0) return false;
    if ((this.stands || []).some((q) => Math.abs(q.x - (x + 0.5)) < 1 && Math.abs(q.z - (z + 0.5)) < 1 && Math.abs(q.y - (y + 1)) < 2)) return false;
    const wrap = ((this.pos.yaw - 180 + 540) % 360) - 180;
    const yaw = Math.round((wrap + 22.5) / 45) * 45;
    const eid = this.nextEid++;
    const st = { x: x + 0.5, y: y + 1, z: z + 0.5, yaw, vy: 0, gear: [null, null, null, null, null], name: null, eid };
    (this.stands = this.stands || []).push(st);
    this.send({ name: 'spawn_entity', entityId: eid, type: 78, x: st.x, y: st.y, z: st.z, pitch: 0, yaw, objectData: 0, velocity: { x: 0, y: 0, z: 0 }, name263: 'minecraft:armor_stand', metadata: spawnMeta263('armor_stand', armorStandMetaValues263(st), st) });
    this.standMeta(st);
    if (!this.isCreative()) { held.count--; if (held.count <= 0) this.sinv.main[this.game.heldSlot] = null; this.syncInventory(); }
    this.markDirty();
    return true;
  }

  standSlotFor(id) {
    // EntityLiving.getArmorPosition: 1 boots, 2 legs, 3 chest, 4 helm
    if (id === 301 || id === 305 || id === 309 || id === 313 || id === 317) return 1;
    if (id === 300 || id === 304 || id === 308 || id === 312 || id === 316) return 2;
    if (id === 299 || id === 303 || id === 307 || id === 311 || id === 315) return 3;
    if (id === 298 || id === 302 || id === 306 || id === 310 || id === 314 || id === 86 || id === 397) return 4;
    return 0; // anything else goes in the hand (held, not worn — vanilla 1.8 stands are armless; ShowArms is 1.9+)
  }

  standUse(st, held) {
    // right-click: named name-tag names it; armor swaps into its slot;
    // other items go to the hand (1 at a time); empty hand takes the hand
    // item (vanilla: worn armor only comes off via swap or breaking the stand)
    if (held && held.id === 421) {
      const nm = this.anvilCustomName(held);
      if (!nm) return false;
      st.name = nm;
      if (!this.isCreative()) { held.count--; if (held.count <= 0) this.sinv.main[this.game.heldSlot] = null; this.syncInventory(); }
      this.standMeta(st);
      this.markDirty();
      return true;
    }
    if (!held || !held.id) {
      if (st.gear[0]) {
        this.addToPlayer(st.gear[0]);
        st.gear[0] = null;
        this.send({ name: 'entity_equipment', entityId: st.eid, slot: 0, item: null });
        this.markDirty();
        return true;
      }
      return false;
    }
    const slot = this.standSlotFor(held.id);
    if (slot === 0) {
      if (st.gear[0]) this.addToPlayer(st.gear[0]);
      st.gear[0] = { id: held.id, count: 1, damage: held.damage || 0, nbt: held.nbt || null };
      if (!this.isCreative()) { held.count--; if (held.count <= 0) this.sinv.main[this.game.heldSlot] = null; this.syncInventory(); }
    } else {
      const cur = st.gear[slot];
      st.gear[slot] = { id: held.id, count: 1, damage: held.damage || 0, nbt: held.nbt || null };
      if (!this.isCreative()) {
        if (cur) { held.id = cur.id; held.count = cur.count || 1; held.damage = cur.damage || 0; held.nbt = cur.nbt || null; }
        else { held.count--; if (held.count <= 0) this.sinv.main[this.game.heldSlot] = null; }
        this.syncInventory();
      }
    }
    this.send({ name: 'entity_equipment', entityId: st.eid, slot, item: st.gear[slot] });
    this.markDirty();
    return true;
  }

  standHit(eid) {
    // any punch breaks the stand (vanilla): drops the stand plus all gear
    const st = this.standAt(eid);
    if (!st) return;
    this.stands = this.stands.filter((q) => q.eid !== eid);
    this.send({ name: 'entity_destroy', entityIds: [eid] });
    // EntityArmorStand: creative punches remove it and its gear without drops
    if (!this.isCreative()) {
      this.spawnDrop(st.x, st.y + 1, st.z, { id: 416, count: 1, damage: 0, nbt: null });
      for (const g of st.gear) if (g) this.spawnDrop(st.x, st.y + 1, st.z, g);
    }
    this.markDirty();
  }

  standsTick() {
    // EntityArmorStand gravity: falls when unsupported, rests without breaking
    if (!this.stands || !this.stands.length) return;
    for (const st of [...this.stands]) {
      const fx = Math.floor(st.x), fz = Math.floor(st.z);
      if (!this.chunkLoaded(fx, fz)) continue; // unstreamed chunks read as air — never fall there
      if (this.standSolidAt(fx, Math.floor(st.y - 1e-4), fz)) {
        if (st.vy) { st.vy = 0; this.send({ name: 'entity_teleport', entityId: st.eid, x: st.x, y: st.y, z: st.z, yaw: st.yaw || 0, pitch: 0, onGround: true }); this.markDirty(); }
        continue;
      }
      st.vy = Math.max((st.vy || 0) - 0.08, -3.92);
      const ny = st.y + st.vy;
      if (this.standSolidAt(fx, Math.floor(ny - 1e-4), fz)) { st.y = Math.floor(ny - 1e-4) + 1; st.vy = 0; }
      else st.y = ny;
      if ((this.tickN + (st.eid | 0)) % 3 === 0) this.send({ name: 'entity_teleport', entityId: st.eid, x: st.x, y: st.y, z: st.z, yaw: st.yaw || 0, pitch: 0, onGround: false });
      this.markDirty();
    }
  }

  ensureDragon() {
    if (this.dragonKilled || !this.mobs) return;
    for (const m of this.mobs.list.values()) if (m.type === 63) return; // already up
    this.ensureCrystals();
    this.mobs.spawn(63, 0.5, 85, 20.5);
    this.chat('§5The Ender Dragon descends!');
  }

  onDragonKilled(m) {
    this.dragonKilled = true;
    this.clearCrystals();
    // dragon egg atop the exit fountain (vanilla)
    this.setBlock(2, 65, 2, st(122, 0));
    this.chat('§6The Ender Dragon has been slain!');
    // The End... again (vanilla: free the End)
    try { this.achUnlock('theEnd2'); } catch {}
    this.persist();
  }

  chunkLoaded(x, z) {
    // registry sweeps must skip entries in unstreamed chunks: getBlock
    // returns 0 there, which is indistinguishable from "dug away"
    return this.chunks.has(this.key(Math.floor(x / 16), Math.floor(z / 16)));
  }

  // Give a packed dimension state its own Map objects. Sharing a live Map
  // would let one dimension's chest appear in another dimension's file (the
  // Nether chest leaking into the overworld), so every container map is copied.
  packContainerMaps(st) {
    for (const key of ['signs', 'chestLoot', 'furnaces', 'campfires', 'hoppers', 'disp', 'brews', 'beacons', 'shulkers', 'conduits', 'anvils', 'enchants', 'noteTune', 'cmdb', 'pots', 'banners', 'jukes', 'decoratedPots']) {
      const v = st[key];
      st[key] = (v instanceof Map) ? new Map(v) : new Map(Object.entries(v || {}));
    }
    return st;
  }

  // `dim` may only change through the dimension switch (travelTo / load), never
  // by hand. A test or a console script that sets it directly gets a loud error
  // instead of a world whose containers belong to the wrong dimension.
  installDimGuard() {
    let now = 0;
    Object.defineProperty(this, 'dim', {
      configurable: true,
      enumerable: true,
      get: () => now,
      set: (v) => {
        if (!this._dimSwitch) throw new Error('server.dim set by hand: use travelTo(dim)');
        now = v | 0;
      },
    });
  }

  // The chunk store a dimension owns. The dimension the player is in uses
  // `this.chunks`; the others keep their own Map so nothing is lost on travel.
  chunkMapFor(dim) {
    dim = dim | 0;
    if (dim === this.dim) return this.chunks;
    let m = this.dimChunks.get(dim);
    if (!m) { m = new Map(); this.dimChunks.set(dim, m); }
    return m;
  }

  getChunk(cx, cz) {
    const k = this.key(cx, cz);
    let c = this.chunks.get(k);
    if (!c) {
      let g = this.genFor(this.dim);
      // No decoration worker: decorate only the chunks right under the player
      // (exactSyncR, 0 = the current chunk) so the near field still has ores.
      const near = this.exactSync && this.generator === '263' && typeof g.genChunkExact === 'function' &&
        Math.max(Math.abs(cx - Math.floor(this.pos.x / 16)), Math.abs(cz - Math.floor(this.pos.z / 16))) <= (this.exactSyncR || 0);
      let out;
      try {
        out = near ? g.genChunkExact(cx, cz) : g.genChunk(cx, cz);
      } catch (e) {
        // A native Nether/End stage failure must not break chunk streaming:
        // record the error and finish this chunk through the legacy JS
        // generator, the same fallback the worker/ready paths use.
        if ((this.dim === -1 || this.dim === 1) && g && g.dimPath === 'rust') {
          const msg = String((e && e.message) || e);
          if (typeof g.fail === 'function') { try { g.fail(e); } catch {} }
          if (!this.gen263DimErrors) this.gen263DimErrors = {};
          this.gen263DimErrors[this.dim === -1 ? 'nether' : 'end'] = msg;
          const lg = this.dim === -1
            ? createNetherGenerator(this.seed, this.dimGenOpts())
            : createEndGenerator(this.seed, this.dimGenOpts());
          lg.dimPath = 'js';
          if (this.dim === -1) this.netherGen = lg; else this.endGen = lg;
          g = lg;
          out = typeof lg.genChunkExact === 'function' ? lg.genChunkExact(cx, cz) : lg.genChunk(cx, cz);
        } else {
          throw e;
        }
      }
      this.noteDimS2Stats(this.dim, g, cx, cz);
      if ((this.dim === -1 || this.dim === 1) && out) {
        const dp = g.dimPath === 'rust' ? 'rust' : 'js';
        const derr = this.gen263DimErrors
          ? (this.gen263DimErrors[this.dim === -1 ? 'nether' : 'end'] || null) : null;
        this.noteDimPath(this.dim, dp, cx | 0, cz | 0, dp === 'js' ? derr : null);
      }
      if (this.generator === '263' && this.dim === 0 && out) {
        const prov = this.gen263 && typeof this.gen263._raw === 'function' ? this.gen263._raw() : null;
        const s2c = prov && typeof prov.structures2Chunk === 'function' ? prov.structures2Chunk(cx | 0, cz | 0) : null;
        if (s2c && (s2c.chunks || s2c.placed || s2c.blocks || s2c.starts)) {
          out = { ...out, s2Chunk: { chunks: s2c.chunks | 0, placed: s2c.placed | 0, blocks: s2c.blocks | 0, starts: s2c.starts | 0 } };
        }
      }
      c = this.storeChunk(cx, cz, this.dim, out);
    }
    c.lastUse = this.tickN;
    return c;
  }

  structuresAt(cx, cz) {
    const x = cx | 0, z = cz | 0;
    const k = this.key(x, z);
    let c = this.chunks.get(k);
    if (!c && (this.dim === -1 || this.dim === 1)) {
      // Unloaded Nether/End chunk: generate it with that dimension's own
      // generator (native bridge or JS fallback), not the Overworld one.
      try { c = this.getChunk(x, z); } catch {}
    } else if (!c && this.gen && typeof this.gen.genChunkExact === 'function') {
      try {
        const g = this.gen.genChunkExact(x, z);
        c = this.storeChunk(x, z, this.dim, g);
      } catch {}
    } else if (!c) {
      try { c = this.getChunk(x, z); } catch {}
    }
    const st = (c && c.structures && c.structures.starts) ? c.structures.starts : {};
    return st;
  }

  // Seed a freshly generated chunk: store sections + overlay persisted edits
  // + seed loot/spawn tables. Shared by the sync path and worker completions
  // (identical results — same code, same seed; only the thread differs).
  // Keyed by explicit dim so late worker completions file correctly.
  // Item 10: consume the real structure template records carried on a generated
  // chunk: container loot tables, block entities, spawners and template
  // entities. The chunk fields are produced by the worldgen template pass:
  //   g.structureChests       [{x,y,z,block,lootTable,seedLo,seedHi}]
  //   g.structureBlockEntities [{x,y,z,block,nbt}]
  //   g.structureSpawners     [{x,y,z,block,entity,nbt}]
  //   g.structureEntities     [{x,y,z,nbt}]
  consumeStructureChunk263(cx, cz, dim, g) {
    if (!g) return;
    if (!this.structureBlockEntities) this.structureBlockEntities = new Map();
    if (!this.structureEntitiesAll) this.structureEntitiesAll = new Map();
    if (!this.structureEntitiesSpawned) this.structureEntitiesSpawned = new Set();
    if (!this.chestLoot) this.chestLoot = new Map();
    if (!this.disp) this.disp = new Map();
    if (!this.hoppers) this.hoppers = new Map();
    if (!this.shulkers) this.shulkers = new Map();
    const keyOf = (r) => r.x + ',' + r.y + ',' + r.z;
    const bareBlock = (b) => String(b || '').replace(/^minecraft:/, '');
    const putBlockEntity = (r, kind) => {
      if (!r || !Number.isFinite(r.x) || !Number.isFinite(r.y) || !Number.isFinite(r.z)) return null;
      const key = keyOf(r);
      const nbt = r.nbt && typeof r.nbt === 'object' ? r.nbt : null;
      if (!this.structureBlockEntities.has(key)) {
        this.structureBlockEntities.set(key, { x: r.x, y: r.y, z: r.z, block: bareBlock(r.block), kind, nbt, lootTable: r.lootTable || (nbt && nbt.LootTable) || null });
      }
      return key;
    };
    const seedOpts = (r, nbt, slots) => {
      const o = { slots, worldSeed: this.seed, x: r.x, y: r.y, z: r.z };
      if (Number.isFinite(r.seedLo) || Number.isFinite(r.seedHi)) { o.seedLo = r.seedLo | 0; o.seedHi = r.seedHi | 0; }
      else if (nbt && nbt.LootTableSeed !== undefined && nbt.LootTableSeed !== null) {
        if (typeof nbt.LootTableSeed === 'object' && nbt.LootTableSeed !== null) {
          if (Number.isFinite(nbt.LootTableSeed.lo) || Number.isFinite(nbt.LootTableSeed.hi)) { o.seedLo = nbt.LootTableSeed.lo | 0; o.seedHi = nbt.LootTableSeed.hi | 0; }
        } else o.seed = nbt.LootTableSeed;
      }
      return o;
    };
    // Real loot-table containers (chests, trapped chests, copper chests,
    // barrels, trial-chamber dispensers, hoppers, shulker boxes).
    for (const r of Array.isArray(g.structureChests) ? g.structureChests : []) {
      if (!r || !Number.isFinite(r.x) || !Number.isFinite(r.y) || !Number.isFinite(r.z)) continue;
      const key = keyOf(r);
      const block = bareBlock(r.block || 'chest');
      const table = r.lootTable ? String(r.lootTable) : '';
      if (!table) continue;
      try {
        if (block === 'dispenser' || block === 'dropper') {
          if (this.disp.has(key)) continue;
          this.disp.set(key, { slots: rollStructureLoot(table, seedOpts(r, r.nbt, 9)) });
        } else if (block === 'hopper') {
          if (this.hoppers.has(key)) continue;
          const slots = rollStructureLoot(table, seedOpts(r, r.nbt, 9));
          this.hoppers.set(key, { slots: slots.slice(0, 5), cooldown: 0 });
        } else if (/shulker/.test(block)) {
          if (this.shulkers.has(key)) continue;
          this.shulkers.set(key, { slots: rollStructureLoot(table, seedOpts(r, r.nbt, 27)) });
        } else if (block === 'decorated_pot') {
          // Decorated pots hold one stack; real 26.3 pots/* tables roll 1 slot.
          if (this.chestLoot.has(key)) continue;
          this.chestLoot.set(key, rollStructureLoot(table, seedOpts(r, r.nbt, 1)));
          putBlockEntity(r, 'loot');
        } else if (/chest|barrel/.test(block)) {
          if (this.chestLoot.has(key)) continue;
          this.chestLoot.set(key, rollStructureLoot(table, seedOpts(r, r.nbt, 27)));
          putBlockEntity(r, 'loot');
        } else {
          putBlockEntity(r, 'loot');
        }
      } catch { putBlockEntity(r, 'loot'); }
    }
    // Block entity NBT (signs, banners, decorated pots, trial spawners,
    // vaults, spawners, chests with extra NBT, ...).
    for (const r of Array.isArray(g.structureBlockEntities) ? g.structureBlockEntities : []) {
      const key = putBlockEntity(r, 'block_entity');
      if (!key) continue;
      const block = bareBlock(r.block);
      const nbt = r.nbt && typeof r.nbt === 'object' ? r.nbt : null;
      if (block === 'spawner' && nbt && this.mobs && this.mobs.spawners) {
        const type = mobTypeForName263(spawnerEntityName263(nbt));
        const skey = dim + ':' + key;
        if (type >= 0 && !this.mobs.spawners.has(skey)) this.mobs.spawners.set(skey, { type, cd: 100, x: r.x, y: r.y, z: r.z });
      } else if (nbt && typeof nbt.LootTable === 'string' && (block === 'decorated_pot' || /chest|barrel/.test(block))) {
        // Legacy path: a container NBT record without a structureChests entry.
        if (!this.chestLoot.has(key)) {
          try { this.chestLoot.set(key, rollStructureLoot(nbt.LootTable, seedOpts(r, nbt, block === 'decorated_pot' ? 1 : 27))); }
          catch {}
        }
      }
    }
    // Structure spawner records: mob spawner blocks register a typed spawner;
    // trial_spawner / vault keep their NBT in structureBlockEntities.
    for (const r of Array.isArray(g.structureSpawners) ? g.structureSpawners : []) {
      if (!r || !Number.isFinite(r.x) || !Number.isFinite(r.y) || !Number.isFinite(r.z)) continue;
      const key = putBlockEntity(r, 'spawner');
      const block = bareBlock(r.block || 'spawner');
      if (block !== 'spawner') continue;
      const nbt = r.nbt && typeof r.nbt === 'object' ? r.nbt : null;
      const ename = r.entity ? bareBlock(r.entity) : spawnerEntityName263(nbt);
      const type = mobTypeForName263(ename);
      if (type >= 0 && this.mobs && this.mobs.spawners) {
        const skey = dim + ':' + key;
        if (!this.mobs.spawners.has(skey)) this.mobs.spawners.set(skey, { type, cd: 100, x: r.x, y: r.y, z: r.z });
      }
    }
    // Template entities (mobs, armor stands, item frames, paintings, ...).
    for (const r of Array.isArray(g.structureEntities) ? g.structureEntities : []) {
      if (!r || !Number.isFinite(r.x) || !Number.isFinite(r.y) || !Number.isFinite(r.z)) continue;
      const key = keyOf(r);
      const nbt = r.nbt && typeof r.nbt === 'object' ? r.nbt : null;
      const ename = bareBlock(nbt && nbt.id ? nbt.id : (r.entity || ''));
      const type = mobTypeForName263(ename);
      if (!this.structureEntitiesAll.has(key)) {
        this.structureEntitiesAll.set(key, { x: r.x, y: r.y, z: r.z, entity: ename, type, nbt });
      }
      if (type < 0 || !this.mobs || this.structureEntitiesSpawned.has(key)) continue;
      let dup = false;
      if (this.mobs.list) for (const [, m] of this.mobs.list) {
        if (m.type === type && Math.abs(m.x - r.x) < 2 && Math.abs(m.z - r.z) < 3 && Math.abs(m.y - r.y) < 3) { dup = true; break; }
      }
      if (dup) { this.structureEntitiesSpawned.add(key); continue; }
      try {
        if (type === 120 && typeof this.mobs.spawnVillager === 'function') this.mobs.spawnVillager(r.x, r.y, r.z);
        else if (type === 132 && typeof this.mobs.spawnElder === 'function') this.mobs.spawnElder(r.x, r.y, r.z);
        else this.mobs.spawn(type, r.x, r.y, r.z);
        this.structureEntitiesSpawned.add(key);
        this.markDirty();
      } catch {}
    }
  }

  storeChunk(cx, cz, dim, g) {
    const k = dim + ':' + cx + ',' + cz;
    const map = this.chunkMapFor(dim);
    const dimNum = dim | 0;
    const dimMinY = (dimNum === -1 || dimNum === 1) ? 0 : -64;
    const dimHeight = (dimNum === -1 || dimNum === 1) ? 256 : 384;
    const nativeMinY = Number.isFinite(g.minY) ? g.minY : dimMinY;
    const nativeHeight = Number.isFinite(g.height) ? g.height : dimHeight;
    const is263 = this.generator === '263' || g.stateFormat === 'mc263' || !!(g.sections263 || g.sectionsNative);
    let native = g.sections263 || g.sectionsNative || (g.stateFormat === 'mc263' ? g.sections : null) || null;
    let legacy = g.sections && !g.sections263 && g.stateFormat !== 'mc263' ? g.sections : null;
    const fromLegacy = !!(is263 && !native && legacy);
    if (is263 && !native && legacy) {
      // Compatibility: an old/legacy-shaped producer inside a 26.3 world is
      // lifted once at the storage boundary; the store itself keeps no cells.
      native = legacy.map((sec) => {
        if (!sec) return null;
        const out = new Uint16Array(4096);
        let any = false;
        for (let i = 0; i < 4096; i++) {
          const st = blockState263FromCell(sec[i]) | 0;
          out[i] = st;
          if (st) any = true;
        }
        return any ? out : null;
      });
    }
    if (is263 && !native) native = new Array(24).fill(null);
    let c = map.get(k);
    if (is263 && native) {
      const rawBios = g.biomes263 || g.nativeBiomes || null;
      let surface = g.biomes && g.biomes.length === 256 ? g.biomes : null;
      if (fromLegacy && surface) surface = this.legacyBiomeSurface263(surface, dimNum);
      const dimBiome = dimNum === 0 ? 41 : (dimNum === -1 ? 35 : 58);
      let fullGrid = rawBios && rawBios.length === 1536 ? rawBios : null;
      if (!fullGrid && g.biomesGrid263 && g.biomesGrid263.length === 1536) fullGrid = g.biomesGrid263;
      if (!surface && rawBios && rawBios.length === 256) surface = rawBios;
      if (!surface && g.nativeBiomes && g.nativeBiomes.length === 256) surface = g.nativeBiomes;
      if (!surface && fullGrid) surface = surfaceFromFullBiomes263(fullGrid, nativeMinY, nativeHeight,
        dimNum === 0 ? 63 : (dimNum === -1 ? 32 : 0));
      if (!surface) surface = new Uint8Array(256).fill(dimBiome);
      if (!fullGrid) fullGrid = expandSurfaceBiomes263(surface, dimBiome);
      const nativeBios = fullGrid;
      if (c) {
        if (!c.sections263 && native) {
          c.sections263 = native;
          c.biomes263 = nativeBios;
          c.biomes = surface;
          c.minY = nativeMinY;
          c.height = nativeHeight;
          c.stateFormat = 'mc263';
        } else if (!c.biomes263 && nativeBios) c.biomes263 = nativeBios;
        if (!c.biomes && surface) c.biomes = surface;
        if (c.sections263) {
          if (!Number.isFinite(c.minY)) c.minY = nativeMinY;
          if (!Number.isFinite(c.height)) c.height = nativeHeight;
        }
        if (c.secs) delete c.secs;
        if (c.sections) delete c.sections;
        c._editVer = (this._chunkEditSerial = ((this._chunkEditSerial | 0) + 1) | 0);
        return c;
      }
      c = {
        sections263: native, biomes: surface, biomes263: nativeBios,
        minY: nativeMinY, height: nativeHeight, stateFormat: 'mc263',
        lastUse: this.tickN, x: cx, z: cz, d: dim, exact: !g.fast, ver: 1,
        _editVer: (this._chunkEditSerial = ((this._chunkEditSerial | 0) + 1) | 0),
        structures: g.structures || { starts: {}, References: {} },
      };
    } else {
      if (c) return c;
      const nativeBios = (g.biomes263 || g.nativeBiomes) || null;
      c = { secs: legacy, biomes: g.biomes, biomes263: nativeBios, lastUse: this.tickN, x: cx, z: cz, d: dim, exact: !g.fast, ver: 1, _editVer: (this._chunkEditSerial = ((this._chunkEditSerial | 0) + 1) | 0), structures: g.structures || { starts: {}, References: {} } };
    }
    if (!c.exact) this.fastKeys.add(k); else this.fastKeys.delete(k);
      map.set(k, c);
      this.chunkVer++;
      try { if (this.sim && this.sim.gridChunkLoaded) this.sim.gridChunkLoaded(cx, cz); } catch {}
      // overlay persisted edits
      const e = this.edits.get(k);
      if (e) for (const [kk, state] of e) {
        const [x, y, z] = kk.split(',').map(Number);
        if ((state & NATIVE_EDIT_FLAG) && (c.sections263 || c.stateFormat === 'mc263'))
          this.rawSet263(c, x, y, z, state & ~NATIVE_EDIT_FLAG);
        else this.rawSet(c, x, y, z, state);
        this.markChunkDirty(k);
        if ((state >> 4) === B.BUBBLE) {
          if (!this.bubbleCols) this.bubbleCols = new Set();
          this.bubbleCols.add(x + ',' + z);
        }
      }
      // seed vanilla dungeon-chest loot (rolled on the populate stream at gen;
      // first-open wins — never overwrite player-touched contents)
      if (g.chestLoot) for (const [lx, ly, lz, loot] of g.chestLoot) {
        const ck = lx + ',' + ly + ',' + lz;
        if (!this.chestLoot.has(ck)) this.chestLoot.set(ck, loot);
      }
      // seed temple dispenser loot (rolled on the populate stream at gen;
      // first-open wins — never overwrite player-touched contents)
      if (g.tileLoot) for (const [lx, ly, lz, loot] of g.tileLoot) {
        const ck = lx + ',' + ly + ',' + lz;
        if (this.disp && !this.disp.has(ck)) this.disp.set(ck, { slots: loot.slice() });
      }
      // structure entity spawns (mineshaft chest-minecarts, hut witches,
      // rolled on the populate stream at gen): spawn once per position
      // (proximity dedup — carts/mobs persist, so this survives reboots; a
      // player pushing the cart >2 blocks before a reload is an owned dup gap)
      if (g.spawns) for (const sp of g.spawns) {
        if (sp.t === 'chestcart') {
          let dup = false;
          if (this.carts) for (const [, cc] of this.carts) {
            if (Math.abs(cc.x - sp.x) < 2 && Math.abs(cc.y - sp.y) < 2 && Math.abs(cc.z - sp.z) < 2) { dup = true; break; }
          }
          if (dup) continue;
          const id = this.nextEid++;
          const cart = { x: sp.x, y: sp.y, z: sp.z, vx: 0, vy: 0, vz: 0, yaw: 0, type: 1, fuel: 0, slots: sp.loot.slice(), hp: 2, age: 0 };
          this.carts.set(id, cart);
          this.send(cartSpawnPacket(id, cart));
          this.markDirty();
        } else if (sp.t === 'witch' && this.mobs) {
          let dup = false;
          for (const [, m] of this.mobs.list) {
            if (m.type === 66 && Math.abs(m.x - sp.x) < 2 && Math.abs(m.z - sp.z) < 3 && Math.abs(m.y - sp.y) < 3) { dup = true; break; }
          }
          if (dup) continue;
          this.mobs.spawn(66, sp.x, sp.y, sp.z);
          this.markDirty();
        } else if (sp.t === 'villager' && this.mobs) {
          let dup = false;
          for (const [, m] of this.mobs.list) {
            if (m.type === 120 && Math.abs(m.x - sp.x) < 2 && Math.abs(m.z - sp.z) < 3 && Math.abs(m.y - sp.y) < 3) { dup = true; break; }
          }
          if (dup) continue;
          const m = this.mobs.spawnVillager(sp.x, sp.y, sp.z);
          m.prof = sp.prof || 0;
          sendMobMeta263(this, m, { force: true });
          this.markDirty();
        } else if (sp.t === 'elder' && this.mobs) {
          // exact monument elder guardians (S6: penthouse + 2 wings).
          // Same proximity-dedup shape as witches/villagers (mobs persist,
          // so re-streams and reboots never double-spawn).
          let dup = false;
          for (const [, m] of this.mobs.list) {
            if (((m.type === 68 && m.elder) || m.type === 132) && Math.abs(m.x - sp.x) < 2 && Math.abs(m.z - sp.z) < 3 && Math.abs(m.y - sp.y) < 3) { dup = true; break; }
          }
          if (dup) continue;
          this.mobs.spawnElder(sp.x, sp.y, sp.z);
          this.markDirty();
        }
        }
      // exact stronghold portal-room silverfish spawners (S5: typed 60
      // directly — no scanChunk heuristic). First stream wins (never
      // overwrite / reset cooldowns on re-stream); a fully-eyed frame ring
      // nearby comes alive (vanilla pre-lit portals, moved from scanChunk).
      if (g.spawners && this.mobs) for (const [sx, sy, sz] of g.spawners) {
        const skey = dim + ':' + sx + ',' + sy + ',' + sz;
        if (this.mobs.spawners.has(skey)) continue;
        this.mobs.spawners.set(skey, { type: 60, cd: 100 });
        for (let ox = -16; ox <= 16; ox++) for (let oy = -4; oy <= 4; oy++) for (let oz = -16; oz <= 16; oz++) {
          const fs = this.getBlock(sx + ox, sy + oy, sz + oz);
          if ((fs >> 4) === 120 && (fs & 4)) {
            if (this.detectEndPortal(sx + ox, sy + oy, sz + oz)) { ox = 17; break; }
          }
        }
        this.markDirty();
      }
    this.consumeStructureChunk263(cx, cz, dim, g);
    c.lastUse = this.tickN;
    // Fresh-populate flowing liquids self-schedule (vanilla
    // World.setBlockState requiresUpdates on the decorate path): springs and
    // seeps spread a few ticks after streaming instead of hanging static
    // forever. Stills (9/11) are already settled and need no ticks — only
    // flowing water/lava (8/10) ride the queue. PERF-rung drive-by: fixes the
    // floating-water walls on freshly streamed customized/sea70 terrain.
    if (!this.rsFluid) this.rsFluid = this.newSimQueue('fluid');
    const fr = this.fluidStateRanges263();
    const wLo = fr.water[0], wHi = fr.water[1], wSrc = fr.water[2];
    const lLo = fr.lava[0], lHi = fr.lava[1], lSrc = fr.lava[2];
    for (let sIdx = 0; sIdx < 24; ++sIdx) {
      if (c.sections263) {
        const sec = c.sections263[sIdx];
        if (!sec) continue;
        for (let i = 0; i < 4096; ++i) {
          const st = sec[i];
          if (!st) continue;
          // Only FLOWING water/lava self-schedules (the source state is
          // already settled). Source cells are the overwhelming majority of
          // an ocean chunk; queueing them made every ocean tick drain a huge
          // Map one page of 150 cells at a time.
          let nm = null;
          if (st >= wLo && st <= wHi) { if (st === wSrc) continue; nm = 'water'; }
          else if (st >= lLo && st <= lHi) { if (st === lSrc) continue; nm = 'lava'; }
          else continue;
          const lx = i & 15, y = sIdx * 16 - 64 + (i >> 8), lz = (i >> 4) & 15;
          const wx = cx * 16 + lx, wz = cz * 16 + lz;
          const fk = wx + ',' + y + ',' + wz;
          if (!this.rsFluid.has(fk)) this.rsFluid.set(fk, { x: wx, y, z: wz, until: this.tickN + (nm === 'lava' ? 30 : 5) });
        }
      } else {
        const sec = c.secs[sIdx];
        if (!sec) continue;
        for (let i = 0; i < 4096; ++i) {
          const id = sec[i] >> 4;
          if (id === 8 || id === 10) {
            const wx = cx * 16 + (i & 15), wy = sIdx * 16 - 64 + (i >> 8), wz = cz * 16 + ((i >> 4) & 15);
            const fk = wx + ',' + wy + ',' + wz;
            if (!this.rsFluid.has(fk)) this.rsFluid.set(fk, { x: wx, y: wy, z: wz, until: this.tickN + (id === 10 ? 30 : 5) });
          }
        }
      }
    }
    return c;
  }

  legacyCellForState263(state) {
    if (!state) return 0;
    const tbl = this.gen263 && this.gen263._stateTable;
    if (tbl && state < tbl.length) return tbl[state] || 0;
    try { return cellFromState263(state) | 0; } catch { return 0; }
  }

  // Native 26.3 campfires map to legacy stone in stateTable, so interaction and
  // cooking read the native block state directly instead of the legacy cell.
  nativeCampfireInfo(x, y, z) {
    let nb = null;
    try { nb = typeof this.nativeBlock263At === 'function' ? this.nativeBlock263At(x, y, z) : null; } catch { nb = null; }
    if (!nb || (nb.name !== 'campfire' && nb.name !== 'soul_campfire')) return null;
    return { state263: nb.state, soul: nb.name === 'soul_campfire', lit: String((nb.props && nb.props.lit) ?? 'true') === 'true' };
  }

  // Real 26.3 block at a position: { state, name (bare), props, air, row }.
  // Returns null for legacy worlds/chunks (no native sections), so every
  // legacy path keeps its old legacy-cell behaviour.
  nativeBlock263At(x, y, z) {
    if (!this.chunks || typeof this.chunkAt !== 'function') return null;
    if (typeof this.yInWorld === 'function' && !this.yInWorld(y)) return null;
    this.ensureIds263Sync();
    const c = this.chunkAt(Math.floor(x / 16), Math.floor(z / 16));
    if (!c || !(c.sections263 || c.stateFormat === 'mc263')) return null;
    const si = (y + 64) >> 4;
    if (si < 0 || si >= 24) return null;
    const sec = c.sections263 && c.sections263[si];
    const state = sec ? (sec[(((y + 64) & 15) << 8) | ((z & 15) << 4) | (x & 15)] | 0) : 0;
    const block = blockForState(state);
    if (!block) return null;
    const d = describeState263(state) || { name: 'minecraft:' + block.name, props: {} };
    return {
      state, name: bare263(block.name), props: d.props || {}, air: isAir263(state),
      row: this.blockRow263ByName(block.name),
    };
  }

  // Neighbour lookup for 26.3 location_check rules: { name, props } for a
  // loaded non-air block, else null. Native sections win; legacy cells go
  // through blockStateFor. `native` is the origin block captured before it
  // was cleared and applies only at the origin coordinates.
  stateForDropCheck(x, y, z, native = null, origin = null) {
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return null;
    if (origin && x === origin.x && y === origin.y && z === origin.z && native) {
      if (native.air || !native.name) return null;
      return { name: bare263(native.name), props: native.props || {} };
    }
    if (typeof this.nativeBlock263At === 'function') {
      let nb = null;
      try { nb = this.nativeBlock263At(x, y, z); } catch { nb = null; }
      if (nb) {
        if (nb.air || !nb.name) return null;
        return { name: bare263(nb.name), props: nb.props || {} };
      }
    }
    let inWorld = true;
    if (typeof this.yInWorld === 'function') {
      try { inWorld = !!this.yInWorld(y); } catch { inWorld = true; }
    } else if (y < -64 || y > 319) inWorld = false;
    if (!inWorld) return null;
    if (typeof this.getBlock !== 'function') return null;
    let cell = 0;
    try { cell = this.getBlock(x, y, z) | 0; } catch { return null; }
    if (!cell) return null;
    const cid = (cell & 0xffff) >>> 4;
    if (!cid) return null;
    let bs = null;
    try { bs = blockStateFor(cid, cell & 15); } catch { bs = null; }
    if (!bs || !bs.name) return null;
    const nm = bare263(bs.name);
    if (!nm || nm === 'air' || nm === 'cave_air' || nm === 'void_air') return null;
    return { name: nm, props: bs.properties || {} };
  }

  isNativeChunkAt(x, z) {
    if (this.generator === '263') return true;
    if (!this.chunks || typeof this.chunkAt !== 'function') return false;
    try {
      const c = this.chunkAt(Math.floor(x / 16), Math.floor(z / 16));
      return !!(c && (c.sections263 || c.stateFormat === 'mc263'));
    } catch { return false; }
  }

  // Block row for a 26.3 block name: rich rows (name263) win, then a legacy
  // row with that exact name, then a legacy row whose meta variant names it.
  blockRow263ByName(name) {
    const n = bare263(name);
    if (!n) return null;
    const rows = this.blocks || [];
    let legacy = null;
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      if (!r) continue;
      if (r.name263 !== undefined) {
        if (bare263(r.name263) === n) return r;
      } else if (!legacy && r.name && bare263(r.name) === n) legacy = r;
    }
    if (legacy) return legacy;
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      if (!r || r.id > 342) continue;
      for (let m = 0; m < 16; m++) {
        const s = blockStateFor(r.id, m);
        if (s && bare263(s.name) === n) return r;
      }
    }
    return null;
  }

  // 26.3 state ranges for water/lava (source state vs flowing states), used
  // by storeChunk to queue only flowing liquids instead of every ocean cell.
  fluidStateRanges263() {
    if (this._fluidRanges263) return this._fluidRanges263;
    const out = { water: [89, 104, 89], lava: [105, 120, 105] };
    let rows = this.blocks263;
    if (rows && !Array.isArray(rows)) rows = rows.blocks || rows.blocks263;
    if (Array.isArray(rows)) {
      for (const b of rows) {
        if (!b || typeof b.name !== 'string') continue;
        const n = b.name;
        if (n !== 'water' && n !== 'lava') continue;
        const lo = b.minStateId | 0, hi = b.maxStateId | 0, d = b.defaultState | 0;
        if (hi >= lo) out[n] = [lo, hi, d];
      }
    }
    this._fluidRanges263 = out;
    return out;
  }

  // 26.3 chunks store only native sections. Legacy gameplay/sim reads a cell
  // view computed on demand and never written back into the chunk.
  legacySectionView(c, si) {
    if (c.secs) return c.secs[si] || null;
    const sec = c.sections263 && c.sections263[si];
    if (!sec) return null;
    // Cache the legacy cell view per chunk edit version. Entity physics and
    // sim fills read the same sections every tick; rebuilding the 4096-cell
    // array per call made native chunks fall back to per-block getBlock scans.
    const ver = c._editVer | 0;
    let cache = c._legacySecCache;
    if (cache && cache.ver !== ver && this._perfCounts) this._perfCounts.cacheInvalid++;
    if (!cache || cache.ver !== ver) {
      cache = c._legacySecCache = { ver, secs: new Array(24) };
    }
    if (cache.secs[si] !== undefined) { if (this._perfCounts) this._perfCounts.viewHits++; return cache.secs[si]; }
    if (this._perfCounts) { this._perfCounts.viewBuilds++; this._perfCounts.buildStates += 4096; }
    const out = new Uint16Array(4096);
    let any = false;
    for (let i = 0; i < 4096; i++) {
      const st = sec[i];
      if (!st) continue;
      const cell = this.legacyCellForState263(st);
      out[i] = cell;
      if (cell) any = true;
    }
    const view = any ? out : null;
    cache.secs[si] = view;
    return view;
  }

  rawSet(c, x, y, z, state) {
    const idx = (((y + 64) & 15) << 8) | ((z & 15) << 4) | (x & 15);
    const si = (y + 64) >> 4;
    c._editVer = (c._editVer | 0) + 1;
    if (this._perfCounts) { this._perfCounts.rawSetBumps++; this._perfCounts.lastRawSet = [x, y, z, state]; }
    if (c.sections263 || c.stateFormat === 'mc263') {
      if (si < 0 || si >= 24) return;
      if (!c.sections263) c.sections263 = new Array(24).fill(null);
      let ns = c.sections263[si];
      if (!ns) {
        const st0 = blockState263FromCell(state) | 0;
        if (!st0) {
          if (this.sim && this.sim.redstoneGridSet) this.sim.redstoneGridSet(x, y, z, state);
          return;
        }
        ns = c.sections263[si] = new Uint16Array(4096);
      }
      ns[idx] = blockState263FromCell(state) | 0;
      if (this.sim && this.sim.redstoneGridSet) this.sim.redstoneGridSet(x, y, z, state);
      return;
    }
    let s = c.secs[si];
    if (!s) {
      if ((state >> 4) === 0) { if (this.sim && this.sim.redstoneGridSet) this.sim.redstoneGridSet(x, y, z, state); return; }
      s = c.secs[si] = new Uint16Array(4096);
    }
    s[idx] = state;
    if (this.sim && this.sim.redstoneGridSet) this.sim.redstoneGridSet(x, y, z, state);
  }

  // Exact native 26.3 state write (no legacy-cell round trip).
  rawSet263(c, x, y, z, state263) {
    const idx = (((y + 64) & 15) << 8) | ((z & 15) << 4) | (x & 15);
    const si = (y + 64) >> 4;
    if (si < 0 || si >= 24) return;
    c._editVer = (c._editVer | 0) + 1;
    if (!(c.sections263 || c.stateFormat === 'mc263')) return;
    if (!c.sections263) c.sections263 = new Array(24).fill(null);
    const st = state263 | 0;
    let ns = c.sections263[si];
    if (!ns) {
      if (!st) return;
      ns = c.sections263[si] = new Uint16Array(4096);
    }
    ns[idx] = st;
    if (this.sim && this.sim.redstoneGridSet) this.sim.redstoneGridSet(x, y, z, this.legacyCellForState263(st));
  }

  cellForRowState263(id, state263) {
    const st = state263 | 0;
    try {
      for (let m = 0; m < 16; m++) {
        const cell = ((id << 4) | m) & 0xffff;
        if ((blockState263FromCell(cell) | 0) === st) return cell;
      }
    } catch {}
    return null;
  }

  displayCell263(state263, preferRowId) {
    const st = state263 | 0;
    this.ensureIds263Sync();
    try {
      let row = preferRowId !== undefined && preferRowId !== null ? this.blockDef(preferRowId) : null;
      if (!row) {
        const b = blockForState(st);
        if (b) row = this.blockRow263ByName(b.name);
      }
      if (row) {
        const hit = this.cellForRowState263(row.id, st);
        if (hit !== null) return hit;
        return (row.id << 4) & 0xffff;
      }
    } catch {}
    try { return cellFromState263(st) & 0xffff; } catch { return 0; }
  }

  setBlockState263(x, y, z, state263, preferRowId) {
    const st = state263 | 0;
    const cell = this.displayCell263(st, preferRowId);
    return this.setBlock(x, y, z, cell, { state263: st });
  }

  cellForSlab263(id, type, name) {
    const want = name ? bare263(name) : '';
    for (let m = 0; m < 16; m++) {
      const s = blockStateFor(id, m);
      if (!s) continue;
      const pr = s.properties || {};
      if (String(pr.type) === type && String(pr.waterlogged ?? 'false') === 'false' &&
          (!want || bare263(s.name) === want)) return (id << 4) | m;
    }
    return null;
  }

  // Native 26.3 door placement: both halves get real 26.3 states.
  placeDoor263(tx, ty, tz, face, held, def, itemId) {
    if (face !== 1) return false;
    const here = this.nativeBlock263At(tx, ty, tz);
    const up = this.nativeBlock263At(tx, ty + 1, tz);
    if (!here || !up || !here.air || !up.air) return false;
    if (!this.isOpaqueCube(tx, ty - 1, tz)) return false;
    let name = def && def.name263 ? bare263(def.name263) : '';
    if (!name) { const s0 = blockStateFor(def ? def.id : 0, 0); name = s0 ? bare263(s0.name) : ''; }
    if (!/_door$/.test(name) || /_trapdoor$/.test(name)) return false;
    const f = this.yawFace4();
    const facing = f === 2 ? 'south' : f === 3 ? 'north' : f === 4 ? 'east' : 'west';
    const legacyFacing = f === 2 ? 1 : f === 3 ? 3 : f === 4 ? 0 : 2;
    const hinge = this.doorHinge(tx, ty, tz, legacyFacing) ? 'right' : 'left';
    let lower, upper;
    try {
      lower = stateWith263(name, { facing, half: 'lower', hinge, open: false, powered: false });
      upper = stateWith263(name, { facing, half: 'upper', hinge, open: false, powered: false });
    } catch { return false; }
    this.setBlockState263(tx, ty, tz, lower, def.id);
    this.setBlockState263(tx, ty + 1, tz, upper, def.id);
    this.blockSoundAt263('place', tx, ty, tz, def ? def.id : 0, 0, { pitch: 0.9 + Math.random() * 0.1 });
    if (!this.isCreative()) {
      const h = this.sinv.main[this.game.heldSlot];
      if (h) { h.count--; if (h.count <= 0) this.sinv.main[this.game.heldSlot] = null; }
      this.syncInventory();
    }
    try { this.stat('stat.useItem.' + itemId); } catch {}
    return true;
  }

  rawGet(c, x, y, z) {
    const idx = (((y + 64) & 15) << 8) | ((z & 15) << 4) | (x & 15);
    const si = (y + 64) >> 4;
    if (c.sections263) {
      const sec = c.sections263[si];
      return sec ? this.legacyCellForState263(sec[idx] | 0) : 0;
    }
    const s = c.secs[si];
    return s ? s[idx] : 0;
  }

  // ------------------------------------------------ schematic paste and undo
  // The extra state of a block (container slots, sign lines, banner pattern,
  // disc) as a plain object, so one paste can record it and put it back.
  blockEntitySnapshot(x, y, z) {
    const key = x + ',' + y + ',' + z;
    const id = idOf(this.getBlock(x, y, z));
    const slotsOf = (map, n) => {
      const v = map && map.get(key);
      if (!v) return null;
      const src = Array.isArray(v) ? v : (v.slots || []);
      const out = new Array(n).fill(null);
      for (let i = 0; i < n && i < src.length; i++) out[i] = src[i] ? { ...src[i], nbt: src[i].nbt || null } : null;
      return out;
    };
    if (id === B.SIGN_STAND || id === B.SIGN_WALL) {
      const lines = this.signs && this.signs.get(key);
      return lines ? { kind: 'sign', lines: lines.slice(0, 4) } : null;
    }
    if (id === B.BAN_STAND || id === B.BAN_WALL) {
      const b = this.banners && this.banners.get(key);
      return b ? { kind: 'banner', base: b.base | 0, patterns: (b.patterns || []).map((p) => ({ Pattern: String(p.Pattern), Color: p.Color | 0 })) } : null;
    }
    if (id === B.JUKEBOX) {
      const r = this.jukes && this.jukes.get(key);
      return r != null ? { kind: 'jukebox', record: r } : null;
    }
    if (id === B.CHEST || id === B.TRAPPED) { const s = slotsOf(this.chestLoot, 27); return s ? { kind: 'chest', slots: s } : null; }
    if (id === B.SHULKER || id === B.SHULKER_PLAIN) { const s = slotsOf(this.shulkers, 27); return s ? { kind: 'shulker', slots: s } : null; }
    if (id === 61 || id === 62 || id === 334 || id === 335) {
      const s = slotsOf(this.furnaces, 3);
      if (!s) return null;
      const f = this.furnaces.get(key);
      return { kind: 'furnace', slots: s, variant: (f && f.kind) || 'furnace' };
    }
    if (id === B.CAMPFIRE || id === B.SOUL_CAMPFIRE) {
      const s = slotsOf(this.campfires, 4);
      if (!s) return null;
      const c = this.campfires.get(key);
      return { kind: 'campfire', slots: s, cook: (c && c.cook) ? c.cook.slice(0, 4) : [0, 0, 0, 0] };
    }
    if (id === B.HOPPER) { const s = slotsOf(this.hoppers, 5); return s ? { kind: 'hopper', slots: s } : null; }
    if (id === B.DISPENSER || id === B.DROPPER) { const s = slotsOf(this.disp, 9); return s ? { kind: 'disp', slots: s } : null; }
    if (id === B.BREWING) {
      const b = this.brews && this.brews.get(key);
      if (!b) return null;
      this.normalizeBrew(b);
      const s = b.slots.map((it) => (it ? { ...it, nbt: it.nbt || null } : null));
      return { kind: 'brew', slots: s };
    }
    if (modBlockEntityFor(id)) {
      const mod = modBlockEntityData(this, x, y, z);
      return mod ? { kind: 'mod', modData: mod.data || {} } : null;
    }
    return null;
  }

  applyBlockEntity(x, y, z, data) {
    if (!data || typeof data !== 'object') return false;
    const key = x + ',' + y + ',' + z;
    const id = idOf(this.getBlock(x, y, z));
    const items = (n) => {
      const out = new Array(n).fill(null);
      const src = data.slots || [];
      for (let i = 0; i < n && i < src.length; i++) {
        const it = src[i];
        if (it && Number.isFinite(it.id | 0) && it.id >= 0) out[i] = { id: it.id | 0, count: Math.max(1, it.count | 0), damage: it.damage | 0, nbt: it.nbt || null };
      }
      return out;
    };
    if (data.kind === 'chest' && (id === B.CHEST || id === B.TRAPPED)) {
      this.chestLoot.set(key, items(27));
    } else if (data.kind === 'shulker' && (id === B.SHULKER || id === B.SHULKER_PLAIN)) {
      if (!this.shulkers) this.shulkers = new Map();
      this.shulkers.set(key, { slots: items(27) });
    } else if (data.kind === 'furnace' && (id === 61 || id === 62 || id === 334 || id === 335)) {
      if (!this.furnaces) this.furnaces = new Map();
      this.furnaces.set(key, { slots: items(3), burn: 0, burnMax: 0, cook: 0, kind: (data.variant === 'blast' || id === 334 || id === 335) ? 'blast' : 'furnace' });
    } else if (data.kind === 'campfire' && (id === B.CAMPFIRE || id === B.SOUL_CAMPFIRE)) {
      if (!this.campfires) this.campfires = new Map();
      const cook = new Array(4).fill(0);
      if (Array.isArray(data.cook)) for (let i = 0; i < 4 && i < data.cook.length; i++) cook[i] = data.cook[i] | 0;
      this.campfires.set(key, { slots: items(4), cook });
    } else if (data.kind === 'hopper' && id === B.HOPPER) {
      if (!this.hoppers) this.hoppers = new Map();
      this.hoppers.set(key, { slots: items(5), cd: 0 });
    } else if (data.kind === 'disp' && (id === B.DISPENSER || id === B.DROPPER)) {
      if (!this.disp) this.disp = new Map();
      this.disp.set(key, { slots: items(9) });
    } else if (data.kind === 'brew' && id === B.BREWING) {
      if (!this.brews) this.brews = new Map();
      this.brews.set(key, this.normalizeBrew({ slots: items(5), time: 0, ing: null, fuel: 0 }));
    } else if (data.kind === 'sign' && (id === B.SIGN_STAND || id === B.SIGN_WALL)) {
      const lines = (data.lines || []).slice(0, 4).map((s) => String(s == null ? '' : s));
      while (lines.length < 4) lines.push('');
      if (!this.signs) this.signs = new Map();
      this.signs.set(key, lines);
      this.send({ name: 'update_sign', location: { x, y, z }, lines });
    } else if (data.kind === 'banner' && (id === B.BAN_STAND || id === B.BAN_WALL)) {
      if (!this.banners) this.banners = new Map();
      this.banners.set(key, { base: data.base | 0, patterns: (data.patterns || []).map((p) => ({ Pattern: String(p.Pattern), Color: p.Color | 0 })) });
      this.sendBanner(x, y, z);
    } else if (data.kind === 'jukebox' && id === B.JUKEBOX) {
      if (!this.jukes) this.jukes = new Map();
      this.jukes.set(key, data.record | 0);
      this.send({ name: 'world_event', effectId: 1005, location: { x, y, z }, data: data.record | 0, global: false });
    } else if (data.kind === 'mod' && modBlockEntityFor(id)) {
      return setModBlockEntityData(this, x, y, z, data.modData || {});
    } else return false;
    this.markDirty();
    return true;
  }

  // Drop the extra state at one cell. setBlock already does this on a block
  // change; undo calls it first so no stale container entry survives.
  clearBlockEntityAt(x, y, z) {
    const key = x + ',' + y + ',' + z;
    for (const m of [this.signs, this.chestLoot, this.furnaces, this.campfires, this.hoppers, this.disp, this.brews,
      this.beacons, this.shulkers, this.anvils, this.enchants, this.jukes, this.banners, this.skulls, this.pots,
      this.beehives, this.decoratedPots, this.blockEntityExtra, this.structureBlockEntities]) {
      if (m && m.delete) m.delete(key);
    }
    if (modBlockEntityFor(idOf(this.getBlock(x, y, z)))) removeModBlockEntity(this, x, y, z);
    return true;
  }

  // One paste, one undo. The record lives on the server so both the import
  // screen and the pause menu can undo the same paste.
  pasteSchematic(mapped, origin, opts = {}) {
    const res = pasteMapped(this, mapped, origin, opts);
    this.lastPasteUndo = res.record;
    this.markDirty();
    return res;
  }

  undoSchematicPaste() {
    if (!this.lastPasteUndo) return null;
    const cells = undoPaste(this, this.lastPasteUndo);
    const name = this.lastPasteUndo.name;
    this.lastPasteUndo = null;
    this.markDirty();
    return { cells, name };
  }

  // Cached chunk lookup for the hot block accessors. The fluid/fire/redstone
  // wake scans walk a 3-cube one getBlock at a time, so building and hashing
  // the "dim:cx,cz" string dominated them. chunkVer invalidates the cache on
  // every chunk add/remove/replace; a miss caches null too, which is why the
  // coordinates are stored before the (possibly null) chunk.
  chunkAt(cx, cz) {
    const c = this._gc;
    if (c !== null && this._gcx === cx && this._gcz === cz && this._gcd === this.dim && this._gcv === this.chunkVer) return c;
    const n = this.chunks.get(this.dim + ':' + cx + ',' + cz);
    this._gc = n || null; this._gcx = cx; this._gcz = cz; this._gcd = this.dim; this._gcv = this.chunkVer;
    return n;
  }

  // 26.3 worlds use their dimension_type height: Nether/End are y 0..255.
  // The Overworld stays -64..319 (384 tall) and 1.8 worlds keep -64..319 bounds.
  yInWorld(y) {
    const h = this.generator === '263' && (this.dim === -1 || this.dim === 1);
    return h ? (y >= 0 && y <= 255) : (y >= -64 && y <= 319);
  }

  getBlock(x, y, z) {
    if (!this.yInWorld(y)) return 0;
    const cx = Math.floor(x / 16), cz = Math.floor(z / 16);
    const c = this.chunkAt(cx, cz);
    if (!c) return 0;
    return this.rawGet(c, x, y, z);
  }

  // Authoritative set: server store + client packet (+ edit record).
  // Simulation writes (fluid/fire/grow/redstone ticks) pass noGen: they must
  // never synchronously generate a neighbour chunk — at the streaming edge
  // that turns one water spread into a full ~40ms worldgen on the tick
  // thread. The chunk schedules its own fluids when it streams (storeChunk),
  // so the spread resumes a tick later with identical results.
  setBlock(x, y, z, state, opts = {}) {
    if (!this.yInWorld(y)) return false;
    const cx = Math.floor(x / 16), cz = Math.floor(z / 16);
    const k = this.dim + ':' + cx + ',' + cz;
    const c = opts.noGen ? this.chunkAt(cx, cz) : this.getChunk(cx, cz);
    if (!c) return false;
    const nativeChunk = !!(c.sections263 || c.stateFormat === 'mc263');
    const want263 = nativeChunk && opts.state263 !== undefined ? (opts.state263 | 0) : null;
    const prev = this.rawGet(c, x, y, z);
    let same = prev === state;
    if (nativeChunk) {
      const si = (y + 64) >> 4;
      const sec = c.sections263 && c.sections263[si];
      const cur = sec ? (sec[(((y + 64) & 15) << 8) | ((z & 15) << 4) | (x & 15)] | 0) : 0;
      let target = want263;
      if (target === null) { try { target = blockState263FromCell(state) | 0; } catch { target = 0; } }
      same = cur === target;
    }
    if (same) return true; // no-op: avoids packet spam
    // mod block entities follow their block: created when the block appears,
    // destroyed when it goes (place, dig, setblock, fill, world writes)
    try {
      const nid = (state >> 4) | 0, pid = (prev >> 4) | 0;
      if (nid !== pid) {
        if (modBlockEntityFor(pid)) removeModBlockEntity(this, x, y, z);
        if (modBlockEntityFor(nid)) spawnModBlockEntity(this, x, y, z, nid);
      }
    } catch {}
    const prevId = idOf(prev), nextId = idOf(state);
    if (want263 !== null) this.rawSet263(c, x, y, z, want263);
    else this.rawSet(c, x, y, z, state);
    // breaking or replacing a block takes its extra state with it
    const extraKey = this.dim + ':' + x + ',' + y + ',' + z;
    if (this.waterlogged && !WATERLOG_IDS.has(nextId)) this.waterlogged.delete(extraKey);
    if (this.stairShape && !STAIR_LIKE_IDS.has(nextId)) this.stairShape.delete(extraKey);
    let e = this.edits.get(k);
    if (!e) { e = new Map(); this.edits.set(k, e); }
    // compare against freshly generated value to keep the edit set minimal
    e.set(x + ',' + y + ',' + z, want263 !== null ? (NATIVE_EDIT_FLAG | want263) : state);
    if (this._editsCache) this._editsCache.delete(k);
    this.markChunkDirty(k);
    if (!opts.silent) {
      const pkt = { name: 'block_change', location: { x, y, z }, state };
      if (want263 !== null) pkt.state263 = want263;
      this.send(pkt);
    }
    // LAN: a real change (not the guest's own echo) goes to the other player
    if (!opts.remote && this.lanOnBlock) {
      let lanState = state;
      if (want263 !== null) { try { lanState = this.legacyCellForState263(want263); } catch { lanState = 0; } }
      try { this.lanOnBlock(x, y, z, lanState); } catch {}
    }
    if (!opts.noGravity) this.checkGravity(x, y, z);
    if (!opts.noPersist) this.markDirty();
    if (!opts.noRS) this.observerTrip(x, y, z);
    if (!opts.noRS) this.notifyRS(x, y, z);
    // fluid neighbor changed (or a fluid placed): wake the flow updates
    if (!opts.noFluid) this.adjFluid(x, y, z);
    // fire/lava + grower neighborhoods changed: one shared 3-cube scan
    if (!opts.noFire || !opts.noGrow) this.adjFireGrow(x, y, z, !opts.noFire, !opts.noGrow);
    // log placed/dug: leaves in the 4-cube must re-check support (vanilla)
    if (!opts.noGrow && (prevId === B.LOG || prevId === B.LOG2 || nextId === B.LOG || nextId === B.LOG2))
      for (let dx = -4; dx <= 4; dx++) for (let dy = -4; dy <= 4; dy++) for (let dz = -4; dz <= 4; dz++)
        this.schedGrow(x + dx, y + dy, z + dz);
    // sponge (vanilla BlockSponge): dry sponge absorbs on place and when a
    // water neighbor changes (water placed/flown in next to it)
    const nextWater = nextId === B.WATER || nextId === B.WATER_S;
    const prevWater = prevId === B.WATER || prevId === B.WATER_S;
    if (nextId === 19 && metaOf(state) === 0) this.trySpongeAbsorb(x, y, z);
    // concrete powder hardens into concrete on water contact (vanilla
    // BlockConcretePowder): powder placed against water, or water placed /
    // flown in next to powder. Meta (color) carries over.
    if (nextId === B.POWDER) this.tryPowderHarden(x, y, z);
    if (nextWater && !prevWater) {
      // Water placed: one read of the six neighbours serves both the sponge
      // and the powder pass (before: two scans, twelve getBlocks per write).
      // The sponge pass still runs first, exactly like the two independent
      // passes this replaces; soaking only removes water, so the collected
      // ids stay valid for the powder pass.
      const nb = this._nb6 || (this._nb6 = new Uint16Array(6));
      for (let i = 0; i < 6; i++) { const f = FACE[i]; nb[i] = this.getBlock(x + f[0], y + f[1], z + f[2]); }
      for (let i = 0; i < 6; i++) {
        if (idOf(nb[i]) === 19 && metaOf(nb[i]) === 0) { const f = FACE[i]; this.trySpongeAbsorb(x + f[0], y + f[1], z + f[2]); }
      }
      for (let i = 0; i < 6; i++) {
        if (idOf(nb[i]) === B.POWDER) { const f = FACE[i]; this.tryPowderHarden(x + f[0], y + f[1], z + f[2]); }
      }
    }
    // hopper registry follows the block (transfer needs the entry even unopened)
    if (idOf(state) === B.HOPPER && idOf(prev) !== B.HOPPER) {
      if (!this.hoppers) this.hoppers = new Map();
      const k = x + ',' + y + ',' + z;
      if (!this.hoppers.has(k)) this.hoppers.set(k, { slots: [null, null, null, null, null], cd: 0 });
    } else if (idOf(state) !== B.HOPPER && idOf(prev) === B.HOPPER) {
      // dug away: spill contents like vanilla, drop the entry
      const h = this.hoppers && this.hoppers.get(x + ',' + y + ',' + z);
      if (h) for (const s of h.slots) if (s) this.spawnDrop(x + 0.5, y + 0.5, z + 0.5, s);
      if (this.hoppers) this.hoppers.delete(x + ',' + y + ',' + z);
    }
    // campfire registry follows the block (4 cooking slots like a furnace)
    if ((idOf(state) === B.CAMPFIRE || idOf(state) === B.SOUL_CAMPFIRE) &&
        !(idOf(prev) === B.CAMPFIRE || idOf(prev) === B.SOUL_CAMPFIRE)) {
      if (!this.campfires) this.campfires = new Map();
      const ck = x + ',' + y + ',' + z;
      if (!this.campfires.has(ck)) this.campfires.set(ck, { slots: [null, null, null, null], cook: [0, 0, 0, 0] });
    } else if (!(idOf(state) === B.CAMPFIRE || idOf(state) === B.SOUL_CAMPFIRE) &&
        (idOf(prev) === B.CAMPFIRE || idOf(prev) === B.SOUL_CAMPFIRE)) {
      const ck = x + ',' + y + ',' + z;
      const cf = this.campfires && this.campfires.get(ck);
      if (cf) for (const slot of cf.slots) if (slot) this.spawnDrop(x + 0.5, y + 1.0, z + 0.5, slot);
      if (this.campfires) this.campfires.delete(ck);
    }
    // dispenser/dropper registry follows the block (9-slot inventory, like hoppers)
    if ((idOf(state) === B.DISPENSER || idOf(state) === B.DROPPER) &&
        !(idOf(prev) === B.DISPENSER || idOf(prev) === B.DROPPER)) {
      if (!this.disp) this.disp = new Map();
      const k = x + ',' + y + ',' + z;
      if (!this.disp.has(k)) this.disp.set(k, { slots: new Array(9).fill(null) });
    } else if (!(idOf(state) === B.DISPENSER || idOf(state) === B.DROPPER) &&
               (idOf(prev) === B.DISPENSER || idOf(prev) === B.DROPPER)) {
      const d = this.disp && this.disp.get(x + ',' + y + ',' + z);
      if (d) for (const s of d.slots) if (s) this.spawnDrop(x + 0.5, y + 0.5, z + 0.5, s);
      if (this.disp) this.disp.delete(x + ',' + y + ',' + z);
    }
    // brewing-stand registry follows the block (5 slots: 0-2 bottles, 3 ingredient, 4 blaze powder)
    if (idOf(state) === B.BREWING && idOf(prev) !== B.BREWING) {
      if (!this.brews) this.brews = new Map();
      const k = x + ',' + y + ',' + z;
      if (!this.brews.has(k)) this.brews.set(k, this.normalizeBrew({ slots: [null, null, null, null, null], time: 0, ing: null, fuel: 0 }));
    } else if (idOf(state) !== B.BREWING && idOf(prev) === B.BREWING) {
      const b = this.brews && this.brews.get(x + ',' + y + ',' + z);
      if (b) for (const s of b.slots) if (s) this.spawnDrop(x + 0.5, y + 0.5, z + 0.5, s);
      if (this.brews) this.brews.delete(x + ',' + y + ',' + z);
    }
    // beacon registry follows the block (1 payment slot + primary/secondary)
    if (idOf(state) === B.BEACON && idOf(prev) !== B.BEACON) {
      if (!this.beacons) this.beacons = new Map();
      const k = x + ',' + y + ',' + z;
      if (!this.beacons.has(k)) this.beacons.set(k, { slots: [null], primary: 0, secondary: 0 });
    } else if (idOf(state) !== B.BEACON && idOf(prev) === B.BEACON) {
      const bc = this.beacons && this.beacons.get(x + ',' + y + ',' + z);
      if (bc) for (const s of bc.slots) if (s) this.spawnDrop(x + 0.5, y + 0.5, z + 0.5, s);
      if (this.beacons) this.beacons.delete(x + ',' + y + ',' + z);
    }
    // B4d2: conduit registry follows the block (active-state cache; no drops)
    if (idOf(state) === B.CONDUIT && idOf(prev) !== B.CONDUIT) {
      if (!this.conduits) this.conduits = new Map();
      const k = x + ',' + y + ',' + z;
      if (!this.conduits.has(k)) this.conduits.set(k, { active: false });
    } else if (idOf(state) !== B.CONDUIT && idOf(prev) === B.CONDUIT) {
      if (this.conduits) this.conduits.delete(x + ',' + y + ',' + z);
    }
    // B4d3: bubble columns re-form around any nearby edit (a source, water,
    // or a block inserted into / removed from a live column). Terrain gen
    // writes bulk sections, never setBlock, so this costs nothing at gen.
    // Bubbles are tracked per column: a plain water write only needs the
    // column scan above a soul-sand/magma source or in a column that has
    // bubbles. (Before, every flowing-water write scanned its column to
    // y=256, 35% of fluidTick during a big cascade.)
    {
      const waterEdit = nextId === B.WATER || nextId === B.WATER_S || prevId === B.WATER || prevId === B.WATER_S;
      let bubble = nextId === B.BUBBLE || prevId === B.BUBBLE ||
        nextId === B.SOULSAND || prevId === B.SOULSAND ||
        nextId === B.MAGMA || prevId === B.MAGMA;
      if (nextId === B.BUBBLE || prevId === B.BUBBLE) {
        if (!this.bubbleCols) this.bubbleCols = new Set();
        this.bubbleCols.add(x + ',' + z);
      } else if (waterEdit) {
        const below = idOf(this.getBlock(x, y - 1, z));
        bubble = below === B.SOULSAND || below === B.MAGMA ||
          !!(this.bubbleCols && this.bubbleCols.has(x + ',' + z));
      }
      if (!bubble && !waterEdit) {
        bubble = idOf(this.getBlock(x + 1, y, z)) === B.BUBBLE || idOf(this.getBlock(x - 1, y, z)) === B.BUBBLE ||
          idOf(this.getBlock(x, y + 1, z)) === B.BUBBLE || idOf(this.getBlock(x, y - 1, z)) === B.BUBBLE ||
          idOf(this.getBlock(x, y, z + 1)) === B.BUBBLE || idOf(this.getBlock(x, y, z - 1)) === B.BUBBLE;
      }
      if (bubble) this.bubbleFix(x, y, z);
    }
    // command-block registry follows the block (command text + last output;
    // no drops on dig — vanilla; tile data is re-sent on chunk stream)
    if (idOf(state) === B.CMDB && idOf(prev) !== B.CMDB) {
      if (!this.cmdb) this.cmdb = new Map();
      const k = x + ',' + y + ',' + z;
      if (!this.cmdb.has(k)) this.cmdb.set(k, { cmd: '', track: true, out: '', ok: 0, pow: false, cd: 0 });
      else if (this.cmdb.get(k).ok === undefined) this.cmdb.get(k).ok = 0;
    } else if (idOf(state) !== B.CMDB && idOf(prev) === B.CMDB) {
      if (this.cmdb) this.cmdb.delete(x + ',' + y + ',' + z);
    }
    // anvil is not a container in vanilla (inputs return on close); the
    // registry only holds open-window state: slots + pending rename + cost
    if (idOf(state) === B.ANVIL && idOf(prev) !== B.ANVIL) {
      if (!this.anvils) this.anvils = new Map();
      const k = x + ',' + y + ',' + z;
      if (!this.anvils.has(k)) this.anvils.set(k, { slots: [null, null, null], name: '', cost: 0 });
    } else if (idOf(state) !== B.ANVIL && idOf(prev) === B.ANVIL) {
      const av = this.anvils && this.anvils.get(x + ',' + y + ',' + z);
      if (av) for (const s of av.slots) if (s) this.spawnDrop(x + 0.5, y + 0.5, z + 0.5, s);
      if (this.anvils) this.anvils.delete(x + ',' + y + ',' + z);
    }
    // enchanting table: item + lapis stay while open (salvaged on close)
    if (idOf(state) === B.ENCHANT && idOf(prev) !== B.ENCHANT) {
      if (!this.enchants) this.enchants = new Map();
      const k = x + ',' + y + ',' + z;
      if (!this.enchants.has(k)) this.enchants.set(k, { slots: [null, null], seed: (Math.random() * 2147483647) | 0 });
    } else if (idOf(state) !== B.ENCHANT && idOf(prev) === B.ENCHANT) {
      const en = this.enchants && this.enchants.get(x + ',' + y + ',' + z);
      if (en) for (const s of en.slots) if (s) this.spawnDrop(x + 0.5, y + 0.5, z + 0.5, s);
      if (this.enchants) this.enchants.delete(x + ',' + y + ',' + z);
    }
    // shulker registry follows the block (27 slots; contents ride the item
    // NBT on break and never spill). NOTE: no delete-on-remove here — dig
    // setBlock(air)s BEFORE dropForBlock reads the slots, so the entry is
    // consumed there (banner-style); removals without drops leak a small
    // entry that the next placement at that cell overwrites.
    if (idOf(state) === B.SHULKER && idOf(prev) !== B.SHULKER) {
      if (!this.shulkers) this.shulkers = new Map();
      const k = x + ',' + y + ',' + z;
      if (!this.shulkers.has(k)) this.shulkers.set(k, { slots: new Array(27).fill(null) });
    }
    // weighted plates + daylight sensors register for the analog sweep
    if (idOf(state) === B.PLATE_GOLD || idOf(state) === B.PLATE_IRON) {
      if (!this.rsWeighted) this.rsWeighted = new Set();
      this.rsWeighted.add(x + ',' + y + ',' + z);
    } else if (this.rsWeighted) this.rsWeighted.delete(x + ',' + y + ',' + z);
    if (idOf(state) === B.SENSOR || idOf(state) === B.SENSOR_INV) {
      if (!this.rsSens) this.rsSens = new Set();
      this.rsSens.add(x + ',' + y + ',' + z);
    } else if (this.rsSens) this.rsSens.delete(x + ',' + y + ',' + z);
    // powered/activator rails join the power-propagation set
    if (idOf(state) === B.RAIL_POWER || idOf(state) === B.RAIL_ACTIV) {
      if (!this.rsRails) this.rsRails = new Set();
      this.rsRails.add(x + ',' + y + ',' + z);
    } else if (this.rsRails) this.rsRails.delete(x + ',' + y + ',' + z);
    // detector rails join the cart-occupancy set (cartsTick owns their ON bit)
    if (idOf(state) === B.RAIL_DETECT) {
      if (!this.rsDetect) this.rsDetect = new Set();
      this.rsDetect.add(x + ',' + y + ',' + z);
    } else if (this.rsDetect) this.rsDetect.delete(x + ',' + y + ',' + z);
    // tripwire hooks join the line scan
    if (idOf(state) === B.HOOK) {
      if (!this.rsHooks) this.rsHooks = new Set();
      this.rsHooks.add(x + ',' + y + ',' + z);
    } else if (this.rsHooks) this.rsHooks.delete(x + ',' + y + ',' + z);
    // skulls: dug skulls leave the kind registry (kind lives only there)
    if (idOf(state) !== B.SKULL && idOf(prev) === B.SKULL) {
      if (this.skulls) this.skulls.delete(x + ',' + y + ',' + z);
    }
    // wither ritual fires on any placement path (hand, /fill, /setblock)
    if ((idOf(state) === 88 || idOf(state) === B.SKULL) && idOf(state) !== idOf(prev))
      this.witherRitual(x, y, z);
    // golem ritual likewise (iron T + pumpkin, either orientation)
    if ((idOf(state) === B.IRON_BLOCK || idOf(state) === B.PUMPKIN) && idOf(state) !== idOf(prev))
      this.golemRitual(x, y, z);
    // snowman ritual likewise (2 snow + pumpkin head)
    if ((idOf(state) === B.SNOW_BLOCK || idOf(state) === B.PUMPKIN) && idOf(state) !== idOf(prev))
      this.snowRitual(x, y, z);
  }

  // ---- redstone power core (RS-1: wire/lever/rs-block/torch/lamp/buttons) --
  // 1.8-style, direct-adjacency only. Powered-block relay (a source powering
  // the opaque block it sits on, feeding wire on that block), repeaters,
  // comparators, pistons, hoppers, dispensers, TNT and plates are RS-2+.
  rsDirtyAdd(x, y, z) {
    if (!this.rsDirty) this.rsDirty = new Set();
    this.rsDirty.add(x + ',' + y + ',' + z);
    const b = this.rsDirtyBounds;
    if (!b) this.rsDirtyBounds = { n: 1, minx: x, maxx: x, miny: y, maxy: y, minz: z, maxz: z };
    else {
      b.n++;
      if (x < b.minx) b.minx = x; if (x > b.maxx) b.maxx = x;
      if (y < b.miny) b.miny = y; if (y > b.maxy) b.maxy = y;
      if (z < b.minz) b.minz = z; if (z > b.maxz) b.maxz = z;
    }
  }

  notifyRS(x, y, z) {
    this.rsDirtyAdd(x, y, z);
    for (const [dx, dy, dz] of NB6)
      this.rsDirtyAdd(x + dx, y + dy, z + dz);
    // RS-6: burnt-out torches stay dead until their 8-toggles/60t window ages
    // out (vanilla isBurnedOut). A nearby change only WAKES the torch for a
    // re-eval (vanilla BUD) — the age check in rsUpdate/torchTick decides.
    // (The torch's own flips must not wake it, or burnout can never stick.)
    if (this.rsTorchOut && this.rsTorchOut.size) {
      for (const tk of Array.from(this.rsTorchOut)) {
        try {
          const c = tk.split(',');
          if ((c[0] | 0) === x && (c[1] | 0) === y && (c[2] | 0) === z) continue;
          if (Math.abs((c[0] | 0) - x) <= 2 && Math.abs((c[1] | 0) - y) <= 2 && Math.abs((c[2] | 0) - z) <= 2) {
            this.rsDirtyAdd(c[0] | 0, c[1] | 0, c[2] | 0);
          }
        } catch {}
      }
    }
  }

  torchAged(k) {
    // RS-6: trim the toggle window; true = still burned out (vanilla:
    // 8+ toggles within the last 60 game ticks). An aged-out flag clears.
    const t = this.rsTorchTog && this.rsTorchTog.get(k);
    if (t) {
      while (t.length && t[0] <= this.tickN - 60) t.shift();
      if (!t.length && this.rsTorchTog) this.rsTorchTog.delete(k);
      if (t.length > 8) {
        if (!this.rsTorchOut) this.rsTorchOut = new Set();
        this.rsTorchOut.add(k);
        return true;
      }
    }
    if (this.rsTorchOut && this.rsTorchOut.has(k)) {
      this.rsTorchOut.delete(k);
      if (!this.rsTorchOut.size) this.rsTorchOut = null;
    }
    return false;
  }

  strongSrc(x, y, z) {
    const s = this.getBlock(x, y, z), id = idOf(s), m = metaOf(s);
    if (id === B.LEVER && (m & 8)) return 15;
    if (id === B.RS_BLOCK) return 15;
    if (isButtonId(id) && (m & 8)) return 15;
    if (isPlateId(id) && (m & 1)) return 15;
   // trapped chest emits while a viewer has it open (single local viewer)
   if (id === B.TRAPPED && this.openWin && this.openWin.trappedKey === (x + ',' + y + ',' + z)) return 15;
    if (id === B.TRAPPED && this.openWin && this.openWin.trappedKey2 === (x + ',' + y + ',' + z)) return 15;
    if (id === B.HOOK && (m & 4)) return 15; // tripped tripwire hook
    return 0;
  }

  wirePow(x, y, z) {
    const s = this.getBlock(x, y, z);
    return idOf(s) === B.WIRE ? metaOf(s) : 0;
  }

  torchLit(x, y, z) {
    return idOf(this.getBlock(x, y, z)) === B.TORCH_RS;
  }

  isOpaqueCube(x, y, z) {
    const id = idOf(this.getBlock(x, y, z));
    if (!id) return false;
    // Authoritative table: world/blocks.js registry (boundingBox block minus
    // NOT_OPAQUE). The raw data table has no .opaque — blockDef(id).opaque is
    // always undefined, so never use it here.
    const r = regBlocks[id];
    if (r) return !!r.opaque;
    return !!this.blockDef(id).opaque;
  }

  // EntityPlayerMP placement support: the clicked face must be covered by the
  // support block's own collision geometry (Block.canSupportCenter /
  // isFaceSturdy). A top slab up face counts; a bottom slab and a bottom-half
  // stair do not. The client applies the same rule in game/interaction.js
  // faceSturdy(); a LAN guest or a stray packet reaches the server directly,
  // so the server must check it too.
  supportFaceOk(tx, ty, tz, face) {
    const d = FACE[face] || [0, 0, 0];
    return this.faceSturdyAt(tx - d[0], ty - d[1], tz - d[2], face);
  }

  faceSturdyAt(x, y, z, face) {
    const state = this.getBlock(x, y, z), id = idOf(state);
    if (!id) return false;
    const r = regBlocks[id];
    if (r && r.isLiquid) return false;
    for (const b of staticCollisionBoxes(id, metaOf(state))) {
      const x0 = b[0] <= 1e-6, y0 = b[1] <= 1e-6, z0 = b[2] <= 1e-6;
      const x1 = b[3] >= 1 - 1e-6, y1 = b[4] >= 1 - 1e-6, z1 = b[5] >= 1 - 1e-6;
      if (face === 0 && y0 && x0 && z0 && x1 && z1) return true;
      if (face === 1 && y1 && x0 && z0 && x1 && z1) return true;
      if (face === 2 && z0 && x0 && y0 && x1 && y1) return true;
      if (face === 3 && z1 && x0 && y0 && x1 && y1) return true;
      if (face === 4 && x0 && y0 && z0 && y1 && z1) return true;
      if (face === 5 && x1 && y0 && z0 && y1 && z1) return true;
    }
    return false;
  }

  attachOf(x, y, z, m) {
    // shared lever/button/rs-torch mount table: 5 = block below, 0 = block
    // above (hanging), 1-4 = side walls (same layout as BlockTorch 1=E..5=up)
    if (m === 5) return [x, y-1, z];
    if (m === 0) return [x, y+1, z];
    if (m === 1) return [x-1, y, z];
    if (m === 2) return [x+1, y, z];
    if (m === 3) return [x, y, z-1];
    if (m === 4) return [x, y, z+1];
    return [x, y-1, z];
  }

  sourceAimedAt(x, y, z) {
    // a switch source (lever/button ON) whose mount block is exactly (x,y,z)
    for (const [dx, dy, dz] of [[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]]) {
      const s = this.getBlock(x+dx, y+dy, z+dz), id = idOf(s), m = metaOf(s);
      if ((id === B.LEVER || isButtonId(id)) && (m & 8)) {
        const [ax, ay, az] = this.attachOf(x+dx, y+dy, z+dz, m & 7);
        if (ax === x && ay === y && az === z) return true;
      }
      if (id === B.HOOK && (m & 4)) {
        // tripped hook strongly powers the wall block it hangs on (vanilla)
        const [ax, ay, az] = this.hookMount(x+dx, y+dy, z+dz, m);
        if (ax === x && ay === y && az === z) return true;
      }
    }
    return false;
  }

  strongBlock(x, y, z) {
    if (this.simRedstoneOn && this.sim && this.sim.ready) return this.sim.strongBlock(x, y, z);
    // opaque block strongly powered: aimed-at by a switch, touching rs_block,
    // or (RS-2b hook) fed by a facing repeater/comparator output
    if (!this.isOpaqueCube(x, y, z)) return false;
    for (const [dx, dy, dz] of [[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]])
      if (idOf(this.getBlock(x+dx, y+dy, z+dz)) === B.RS_BLOCK) return true;
    if (this.sourceAimedAt(x, y, z)) return true;
    if (this.diodeOutputInto(x, y, z)) return true; // facing diode output
    if (this.observerOutPower(x, y, z) > 0) return true; // powered observer output
    // pressed plate standing on this block powers it (vanilla)
    { const s = this.getBlock(x, y+1, z), id = idOf(s);
      if (isPlateId(id) && (metaOf(s) & 1)) return true; }
    return false;
  }

  weakBlock(x, y, z) {
    if (this.simRedstoneOn && this.sim && this.sim.ready) return this.sim.weakBlock(x, y, z);
    // opaque block weakly powered: wire running on top of it, or strongly powered
    if (!this.isOpaqueCube(x, y, z)) return false;
    if (this.strongBlock(x, y, z)) return true;
    return this.wirePow(x, y+1, z) > 0;
  }

  weakPow(x, y, z) {
    if (this.simRedstoneOn && this.sim && this.sim.ready) return this.sim.weakPow(x, y, z);
    // power a mechanism adjacent to (x,y,z) would feel
    let p = this.strongSrc(x, y, z);
    if (p >= 15) return 15;
    p = Math.max(p, this.wirePow(x, y, z));
    p = Math.max(p, this.analogSrc(x, y, z)); // sensors + weighted plates
    if (this.torchLit(x, y, z)) p = Math.max(p, 15);
    p = Math.max(p, this.repeaterOutPower(x, y, z));
    p = Math.max(p, this.observerOutPower(x, y, z));
    if (this.strongBlock(x, y, z) || this.weakBlock(x, y, z)) p = Math.max(p, 15);
    return p;
  }

  poweredAt(x, y, z) {
    if (this.simRedstoneOn && this.sim && this.sim.ready) return this.sim.poweredAt(x, y, z);
    // any of the 6 neighbors weakly powered?
    for (const [dx, dy, dz] of [[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]])
      if (this.weakPow(x+dx, y+dy, z+dz) > 0) return true;
    return false;
  }

  wireLevel(x, y, z) {
    if (this.simRedstoneOn && this.sim && this.sim.ready) return this.sim.wireLevel(x, y, z);
    // max feed into a wire at (x,y,z): adjacent sources at 15, adjacent
    // wire one below/at/above minus 1 (vanilla step rule, simplified)
    let best = 0;
    for (const [dx, dy, dz] of [[1,0,0],[-1,0,0],[0,0,1],[0,0,-1],[0,-1,0],[0,1,0]]) {
      const nx = x+dx, ny = y+dy, nz = z+dz;
      const s = this.strongSrc(nx, ny, nz);
      if (s > best) best = s;
      if (this.torchLit(nx, ny, nz) && best < 15) best = 15;
      if (this.strongBlock(nx, ny, nz)) best = 15; // relay: powered blocks feed wire
      const al = this.analogSrc(nx, ny, nz); // sensors + weighted plates
      if (al > best) best = al;
      if (this.repeaterOutPower(nx, ny, nz) && this.diodeAimsAt(nx, ny, nz, x, y, z))
        best = Math.max(best, this.repeaterOutPower(nx, ny, nz));
      if (this.observerAimsAt(nx, ny, nz, x, y, z))
        best = Math.max(best, 15);
    }
    // wire-to-wire: same level, one down (nx,ny-1,nz around), one up
    for (const [dx, dz] of [[1,0],[-1,0],[0,1],[0,-1]]) {
      const p = this.wirePow(x+dx, y, z+dz) - 1;
      if (p > best) best = p;
      const pd = this.wirePow(x+dx, y-1, z+dz) - 1;
      if (pd > best) best = pd;
      const pu = this.wirePow(x+dx, y+1, z+dz) - 1;
      if (pu > best) best = pu;
    }
    const dn = this.wirePow(x, y-1, z) - 1;
    if (dn > best) best = dn;
    const up = this.wirePow(x, y+1, z) - 1;
    if (up > best) best = up;
    return Math.max(0, Math.min(15, best));
  }

  torchAttach(x, y, z, m) {    // block the torch hangs on: meta 5 = below, 1-4 = side wall
    if (m === 5) return [x, y-1, z];
    if (m === 1) return [x-1, y, z];
    if (m === 2) return [x+1, y, z];
    if (m === 3) return [x, y, z-1];
    if (m === 4) return [x, y, z+1];
    return [x, y-1, z];
  }

  // ---- diodes (RS-2b: repeaters; comparators reuse the queue in C2) ----
  diodeOut(m) {
    // vanilla EnumFacing.getHorizontal: 0=south(+z) 1=west(-x) 2=north(-z) 3=east(+x)
    return [[0,0,1],[-1,0,0],[0,0,-1],[1,0,0]][m & 3];
  }

  diodeDelay(m) { return (((m >> 2) & 3) + 1) * 2; } // 1-4 redstone ticks = 2/4/6/8 game ticks

  repeaterOutPower(x, y, z) {
    // emitted level of the diode AT (x,y,z): repeater 15, comparator analog
    const s = this.getBlock(x, y, z), id = idOf(s);
    if (id === B.REPEATER_ON) return 15;
    if (id === B.COMPARATOR_ON) return (this.rsCompLvl && this.rsCompLvl.get(x + ',' + y + ',' + z)) ?? 15;
    return 0;
  }

  diodeAimsAt(dx, dy, dz, tx, ty, tz) {
    const m = metaOf(this.getBlock(dx, dy, dz));
    const [qx, qy, qz] = this.diodeOut(m);
    return dx+qx === tx && dy+qy === ty && dz+qz === tz;
  }

  diodeOutputInto(ox, oy, oz) {
    // does a powered diode aim its output into (ox,oy,oz)?
    for (const [dx, dy, dz] of [[1,0,0],[-1,0,0],[0,0,1],[0,0,-1]]) {
      const s = this.getBlock(ox+dx, oy, oz+dz), id = idOf(s);
      if (id !== B.REPEATER_ON && id !== B.COMPARATOR_ON) continue;
      const [qx, , qz] = this.diodeOut(metaOf(s));
      if (ox+dx+qx === ox && oz+dz+qz === oz) return true;
    }
    return false;
  }

  repeaterFed(x, y, z, m) {
    if (this.simRedstoneOn && this.sim && this.sim.ready) return this.sim.repeaterFed(x, y, z, m);
    // diode property: ONLY the back cell matters (same level)
    const [qx, , qz] = this.diodeOut(m);
    return this.weakPow(x-qx, y, z-qz) > 0;
  }

  platesTick() {
    // entity-driven pressure plates: press while occupied, release 20t after.
    // stone = players+mobs+carts; wood = +dropped items (vanilla: all
    // entities, minecarts included, trip both).
    const cells = new Map(); // key -> woodOk
    const add = (x, y, z, woodOk) => {
      const k = Math.floor(x) + ',' + Math.floor(y) + ',' + Math.floor(z);
      cells.set(k, (cells.get(k) || false) || woodOk);
    };
    add(this.pos.x, this.pos.y, this.pos.z, false);
    if (this.mobs) for (const m of this.mobs.list.values()) add(m.x, m.y, m.z, false);
    if (this.carts) for (const c of this.carts.values()) add(c.x, c.y, c.z, true);
    for (const d of this.drops.values()) add(d.x, d.y, d.z, true);
    // press: stone needs a player/mob, wood takes items too
    for (const [k] of cells) {
      const [x, y, z] = k.split(',').map(Number);
      const s = this.getBlock(x, y, z), id = idOf(s);
      if (isPlateId(id) && !(metaOf(s) & 1)) {
        if (id === B.PLATE_STONE && !this.entityOn(k)) continue;
        this.setBlock(x, y, z, st(id, 1), { noGravity: true, noRS: true });
        this.redstoneSoundAt263(x, y, z, id, 1, true);
        this.notifyRS(x, y, z);
      }
    }
    // release scheduling
    if (!this.rsPlatesOn) this.rsPlatesOn = new Map();
    for (const [k] of cells) {
      const [x, y, z] = k.split(',').map(Number);
      const s = this.getBlock(x, y, z), id = idOf(s);
      if (isPlateId(id) && (metaOf(s) & 1))
        this.rsPlatesOn.set(k, { id, until: this.tickN + 20 });
    }
    for (const [k, e] of this.rsPlatesOn) {
      if (this.tickN < e.until) continue;
      const [x, y, z] = k.split(',').map(Number);
      if (cells.has(k)) { e.until = this.tickN + 20; continue; } // still occupied
      const s = this.getBlock(x, y, z);
      if (idOf(s) === e.id && (metaOf(s) & 1)) {
        this.setBlock(x, y, z, st(e.id, 0), { noGravity: true, noRS: true });
        this.redstoneSoundAt263(x, y, z, e.id, 0, false);
        this.notifyRS(x, y, z);
      }
      this.rsPlatesOn.delete(k);
    }
    if (!this.rsPlatesOn.size) this.rsPlatesOn = null;
  }

  entityOn(k) {
    // true if a non-item entity (player/mob/cart) currently occupies cell k
    const [x, y, z] = k.split(',').map(Number);
    if (Math.floor(this.pos.x) === x && Math.floor(this.pos.y) === y && Math.floor(this.pos.z) === z) return true;
    if (this.mobs) for (const m of this.mobs.list.values())
      if (Math.floor(m.x) === x && Math.floor(m.y) === y && Math.floor(m.z) === z) return true;
    if (this.carts) for (const c of this.carts.values())
      if (Math.floor(c.x) === x && Math.floor(c.y) === y && Math.floor(c.z) === z) return true;
    return false;
  }

  analogSrc(x, y, z) {
    // settled analog level of a sensor / weighted plate (sweeps keep it fresh)
    if (!this.rsAnalog) return 0;
    return this.rsAnalog.get(x + ',' + y + ',' + z) || 0;
  }

  sensorLvl(x, y, z) {
    // daylight level 0-15 from time of day; 0 with no sky above (vanilla)
    for (let y2 = y + 1; y2 < 320; y2++) if (this.isOpaqueCube(x, y2, z)) return 0;
    const t = ((Math.floor(this.time) % 24000) + 24000) % 24000;
    const l = Math.max(0, Math.round(15 * Math.cos(((t - 6000) / 12000) * Math.PI)));
    return idOf(this.getBlock(x, y, z)) === B.SENSOR_INV ? 15 - l : l;
  }

  entityCount(x, y, z) {
    // every entity in the cell: player + mobs + dropped items (vanilla)
    let n = 0;
    if (Math.floor(this.pos.x) === x && Math.floor(this.pos.y) === y && Math.floor(this.pos.z) === z) n++;
    if (this.mobs) for (const m of this.mobs.list.values())
      if (Math.floor(m.x) === x && Math.floor(m.y) === y && Math.floor(m.z) === z) n++;
    if (this.carts) for (const c of this.carts.values())
      if (Math.floor(c.x) === x && Math.floor(c.y) === y && Math.floor(c.z) === z) n++;
    for (const d of this.drops.values())
      if (Math.floor(d.x) === x && Math.floor(d.y) === y && Math.floor(d.z) === z) n++;
    return n;
  }

  sensorsTick() {
    if (!this.rsSens) return;
    if (!this.rsAnalog) this.rsAnalog = new Map();
    for (const k of this.rsSens) {
      const [x, y, z] = k.split(',').map(Number);
      if (!this.chunkLoaded(x, z)) continue; // unstreamed: state unknown, keep
      const id = idOf(this.getBlock(x, y, z));
      if (id !== B.SENSOR && id !== B.SENSOR_INV) { this.rsSens.delete(k); this.rsAnalog.delete(k); if (this.simRedstoneOn && this.sim && this.sim.redstoneAuxSet) this.sim.redstoneAuxSet(x, y, z); continue; }
      const lvl = this.sensorLvl(x, y, z);
      const had = this.rsAnalog.has(k);
      if ((had ? this.rsAnalog.get(k) : -1) !== lvl) {
        if (lvl) this.rsAnalog.set(k, lvl); else this.rsAnalog.delete(k);
        if (this.simRedstoneOn && this.sim && this.sim.redstoneAuxSet) this.sim.redstoneAuxSet(x, y, z);
        if (had || lvl) this.notifyRS(x, y, z);
      }
    }
  }

  weightedTick() {
    if (!this.rsWeighted) return;
    if (!this.rsAnalog) this.rsAnalog = new Map();
    for (const k of this.rsWeighted) {
      const [x, y, z] = k.split(',').map(Number);
      if (!this.chunkLoaded(x, z)) continue; // unstreamed: state unknown, keep
      const s = this.getBlock(x, y, z), id = idOf(s);
      if (id !== B.PLATE_GOLD && id !== B.PLATE_IRON) { this.rsWeighted.delete(k); this.rsAnalog.delete(k); if (this.simRedstoneOn && this.sim && this.sim.redstoneAuxSet) this.sim.redstoneAuxSet(x, y, z); continue; }
      if (!this.isOpaqueCube(x, y - 1, z)) {
        this.setBlock(x, y, z, 0, { noGravity: true, noRS: true });
        this.spawnDrop(x + 0.5, y + 0.2, z + 0.5, { id, count: 1, damage: 0, nbt: null });
        this.rsWeighted.delete(k); this.rsAnalog.delete(k);
        continue;
      }
      const n = this.entityCount(x, y, z);
      // vanilla: gold +1/entity, iron +1/10 entities (min 1 while pressed)
      const lvl = n ? (id === B.PLATE_GOLD ? Math.min(15, n) : Math.min(15, Math.max(1, Math.floor(n / 10)))) : 0;
      const had = this.rsAnalog.has(k);
      if ((had ? this.rsAnalog.get(k) : -1) !== lvl) {
        if (lvl) this.rsAnalog.set(k, lvl); else this.rsAnalog.delete(k);
        if (this.simRedstoneOn && this.sim && this.sim.redstoneAuxSet) this.sim.redstoneAuxSet(x, y, z);
        if (had || lvl) this.notifyRS(x, y, z);
      }
      if ((n > 0) !== ((metaOf(s) & 1) !== 0)) {
        this.setBlock(x, y, z, st(id, n > 0 ? 1 : 0), { noGravity: true, noRS: true });
        this.playSoundEvent263(n > 0 ? 'block.metal_pressure_plate.click_on' : 'block.metal_pressure_plate.click_off', x + 0.5, y + 0.3, z + 0.5, 0.6, n > 0 ? 0.7 : 0.5);
        this.notifyRS(x, y, z);
      }
    }
  }

  isRailAt(x, y, z) {
    const id = idOf(this.getBlock(x, y, z));
    return id === B.RAIL || id === B.RAIL_POWER || id === B.RAIL_DETECT || id === B.RAIL_ACTIV;
  }

  railShape(x, y, z, curved) {
    if (this.simRedstoneOn && this.sim && this.sim.ready) return this.sim.railShape(x, y, z, curved);
    // vanilla BlockRail shape from neighbors: ascents first, then
    // straight/curve. Slopes: a rail one block higher next door pulls us up.
    const up = [[0,-1],[0,1],[-1,0],[1,0]]; // N S W E (dx,dz)
    const asc = [4, 5, 3, 2]; // ascending toward N S W E (vanilla metas)
    for (let i = 0; i < 4; i++) {
      if (this.isRailAt(x + up[i][0], y + 1, z + up[i][1])) return asc[i];
    }
    const ns = (this.isRailAt(x, y, z - 1) ? 1 : 0) + (this.isRailAt(x, y, z + 1) ? 1 : 0);
    const ew = (this.isRailAt(x - 1, y, z) ? 1 : 0) + (this.isRailAt(x + 1, y, z) ? 1 : 0);
    if (ns && !ew) return 0; // N-S straight
    if (ew && !ns) return 1; // E-W straight
    if (ns && ew) {
      if (!curved) return 0; // powered/detector/activator can't curve (vanilla)
      // curve by quadrant: 6=SE 7=SW 8=NW 9=NE
      const s = this.isRailAt(x, y, z + 1), e = this.isRailAt(x + 1, y, z);
      const n = this.isRailAt(x, y, z - 1);
      if (s && e) return 6;
      if (s) return 7;
      if (!n) return 7;
      return e ? 9 : 8;
    }
    // upper end of a slope: a lower rail on exactly one axis -> run with it
    const dns = (this.isRailAt(x, y - 1, z - 1) ? 1 : 0) + (this.isRailAt(x, y - 1, z + 1) ? 1 : 0);
    const dew = (this.isRailAt(x - 1, y - 1, z) ? 1 : 0) + (this.isRailAt(x + 1, y - 1, z) ? 1 : 0);
    if ((dns && !dew) || (!dns && dew)) return dns ? 0 : 1;
    return 0; // isolated: N-S default
  }

  railsTick() {
    // powered/activator rails: ON from redstone, conducted along the line up
    // to 8 (vanilla range). Re-derived from real power every tick (never
    // neighbor-latched). Detector rails only answer carts (none yet: off).
    if (!this.rsRails) return;
    for (const k of this.rsRails) {
      const [x, y, z] = k.split(',').map(Number);
      if (!this.chunkLoaded(x, z)) continue; // unstreamed: state unknown, keep
      const s = this.getBlock(x, y, z), id = idOf(s);
      if (id !== B.RAIL_POWER && id !== B.RAIL_ACTIV) { this.rsRails.delete(k); continue; }
      const want = this.railFed(x, y, z);
      if (want !== ((metaOf(s) & 8) !== 0)) {
        this.setBlock(x, y, z, st(id, (metaOf(s) & 7) | (want ? 8 : 0)), { noGravity: true, noRS: true });
        this.notifyRS(x, y, z);
      }
    }
  }

  railFed(x, y, z) {
    // true if within 8 connected powered-rails of real redstone power
    const seen = new Set([x + ',' + y + ',' + z]);
    let frontier = [[x, y, z]];
    for (let d = 0; d < 8; d++) {
      const next = [];
      for (const [cx, cy, cz] of frontier) {
        if (this.poweredAt(cx, cy, cz)) return true;
        for (const [dx, dy, dz] of [[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]]) {
          const nx = cx + dx, ny = cy + dy, nz = cz + dz, k = nx + ',' + ny + ',' + nz;
          if (seen.has(k)) continue;
          const nid = idOf(this.getBlock(nx, ny, nz));
          if (nid !== B.RAIL_POWER && nid !== B.RAIL_ACTIV) continue;
          seen.add(k); next.push([nx, ny, nz]);
        }
      }
      frontier = next;
      if (!frontier.length) return false;
    }
    return frontier.some(([cx, cy, cz]) => this.poweredAt(cx, cy, cz));
  }

  hookDir(h) { return [[0,0,1],[-1,0,0],[0,0,-1],[1,0,0]][h & 3]; } // S W N E

  hookMount(x, y, z, m) {
    const [dx, , dz] = this.hookDir(m);
    return [x - dx, y, z - dz]; // the wall block behind the hook
  }

  tripSweep() {
    // tripwire lines: hook + string* + opposite hook (<=42). Entities in any
    // string cell trip the line: hooks emit, strings show tripped.
    if (!this.rsHooks) return;
    for (const k of this.rsHooks) {
      const [x, y, z] = k.split(',').map(Number);
      if (!this.chunkLoaded(x, z)) continue; // unstreamed: state unknown, keep
      let s = this.getBlock(x, y, z);
      if (idOf(s) !== B.HOOK) { this.rsHooks.delete(k); continue; }
      const m = metaOf(s), h = m & 3;
      const [mx, my, mz] = this.hookMount(x, y, z, m);
      if (!this.isOpaqueCube(mx, my, mz)) {
        // mount gone: pop off (vanilla)
        this.setBlock(x, y, z, 0, { noGravity: true, noRS: true });
        this.spawnDrop(x + 0.5, y + 0.5, z + 0.5, { id: B.HOOK, count: 1, damage: 0, nbt: null });
        this.rsHooks.delete(k);
        continue;
      }
      const [dx, , dz] = this.hookDir(h);
      const cells = [];
      let other = null;
      for (let i = 1; i <= 42; i++) {
        const cx = x + dx * i, cz = z + dz * i;
        const cs = this.getBlock(cx, y, cz), cid = idOf(cs);
        if (cid === B.STRING) { cells.push([cx, y, cz]); continue; }
        if (cid === B.HOOK && (metaOf(cs) & 3) === ((h + 2) % 4)) other = [cx, y, cz];
        break;
      }
      const attached = other !== null;
      const am = (m & 3) | (attached ? 8 : 0);
      // tripped if any string cell holds player/mobs/drops
      let tripped = false;
      if (attached) {
        for (const [cx, cy, cz] of cells) {
          if (this.entityCount(cx, cy, cz) > 0) { tripped = true; break; }
        }
      }
      const nm = am | (tripped ? 4 : 0);
      if (nm !== m) {
        this.setBlock(x, y, z, st(B.HOOK, nm), { noGravity: true, noRS: true });
        this.redstoneSoundAt263(x, y, z, B.HOOK, nm, tripped);
        this.notifyRS(x, y, z);
        s = this.getBlock(x, y, z);
      }
      void s;
      // string cells mirror attached/tripped (meta: 1 attached, 3 tripped)
      for (const [cx, cy, cz] of cells) {
        const want = attached ? (tripped ? 3 : 1) : 0;
        if (metaOf(this.getBlock(cx, cy, cz)) !== want) {
          this.setBlock(cx, cy, cz, st(B.STRING, want), { noGravity: true, noRS: true });
          this.notifyRS(cx, cy, cz);
        }
      }
    }
  }

  // Fire the dispensers/droppers whose 2-redstone-tick delay has run out.
  dispensersTick() {
    if (!this.rsDisp) return;
    for (const [k, q] of this.rsDisp) {
      if (this.tickN < q.until) continue;
      this.rsDisp.delete(k);
      try {
        const s = this.getBlock(q.x, q.y, q.z), did = idOf(s);
        if ((did === B.DISPENSER || did === B.DROPPER) && (metaOf(s) & 8)) {
          this.dispense(q.x, q.y, q.z, did, metaOf(s) & 7);
          if (!this.poweredAt(q.x, q.y, q.z))
            this.setBlock(q.x, q.y, q.z, st(did, metaOf(s) & 7), { noGravity: true, noRS: true });
        }
      } catch {}
    }
    if (!this.rsDisp.size) this.rsDisp = null;
  }

  queueDiode(x, y, z, on, delay) {
    if (!this.rsQueue) this.rsQueue = this.newSimQueue('diode');
    const k = x + ',' + y + ',' + z;
    if (this.rsQueue.has(k)) return; // one pending edge per diode (vanilla re-arms after firing)
    this.rsQueue.set(k, { x, y, z, until: this.tickN + delay, on });
  }

  measureContainer(x, y, z) {
    // vanilla Container.calcRedstoneFromInventory: fraction of slots filled,
    // weighted by stack size; min 1 if anything inside.
    let slots = null;
    const id = idOf(this.getBlock(x, y, z));
    // P10: double chests measure the COMBINED 54-slot inventory (vanilla 1.8
    // measures the whole large chest from either half)
    if (id === B.CHEST || id === B.TRAPPED) {
      const key = x + ',' + y + ',' + z;
      slots = this.chestLoot.get(key);
      try {
        const key2 = this.chestPair(x, y, z, id);
        if (key2) {
          // pad each half to its 27 slots (an unopened half counts as empty
          // here — never generate loot from a comparator read)
          const a = (slots || []).slice(); while (a.length < 27) a.push(null);
          const b = (this.chestLoot.get(key2) || []).slice(); while (b.length < 27) b.push(null);
          slots = a.concat(b);
        }
      } catch {}
    }
    else if (id === B.HOPPER) {
      const h = this.hoppers && this.hoppers.get(x + ',' + y + ',' + z);
      if (h) slots = h.slots;
    }
    else if (id === B.DISPENSER || id === B.DROPPER) {
      const d = this.disp && this.disp.get(x + ',' + y + ',' + z);
      if (d) slots = d.slots;
    }
    else if (id === B.FURNACE || id === B.FURNACE_LIT) {
      const f = this.furnaces && this.furnaces.get(x + ',' + y + ',' + z);
      if (f) slots = f.slots;
    }
    else if (id === B.BREWING) {
      const b = this.brews && this.brews.get(x + ',' + y + ',' + z);
      if (b) slots = b.slots;
    }
    else if (id === B.CAULDRON) {
      // vanilla 1.8: comparator reads cauldron water level 0-3
      return metaOf(this.getBlock(x, y, z));
    }
    if (!slots) return -1; // RS-6: no container here (lets comparatorFed try cmdb SuccessCount / wire)
    let fill = 0, any = false;
    for (const it of slots) {
      if (it && it.count > 0) {
        any = true;
        fill += Math.min(1, it.count / (this.stackSize.get(it.id) || 64));
      }
    }
    if (!any) return 0;
    return Math.max(1, Math.floor((fill / slots.length) * 15));
  }

  comparatorFed(x, y, z, m) {
    if (this.simRedstoneOn && this.sim && this.sim.ready) {
      const [qx, , qz] = this.diodeOut(m);
      const bx = x - qx, bz = z - qz;
      const measure = this.measureContainer(bx, y, bz);
      let cmdbOk = 0;
      if (measure < 0 && idOf(this.getBlock(bx, y, bz)) === B.CMDB) {
        const t = this.cmdb && this.cmdb.get(bx + ',' + y + ',' + bz);
        cmdbOk = Math.max(0, Math.min(15, (t && t.ok) | 0));
      }
      return this.sim.comparatorFed(x, y, z, m, measure, cmdbOk);
    }
    // returns 0-15 signal level (not boolean)
    const [qx, , qz] = this.diodeOut(m);
    const bx = x-qx, bz = z-qz; // back cell
    let back = this.measureContainer(bx, y, bz);
    if (back < 0) {
      // RS-6: command blocks feed SuccessCount (vanilla min(15,count), 0 on fail)
      if (idOf(this.getBlock(bx, y, bz)) === B.CMDB) {
        const t = this.cmdb && this.cmdb.get(bx + ',' + y + ',' + bz);
        back = Math.max(0, Math.min(15, (t && t.ok) | 0));
      } else back = this.weakPow(bx, y, bz);
    } else back = Math.max(back, this.weakPow(bx, y, bz));
    // sides perpendicular to output
    const sx1 = this.weakPow(x+qz, y, z-qx), sx2 = this.weakPow(x-qz, y, z+qx);
    const side = Math.max(sx1, sx2);
    if (m & 4) return Math.max(0, back - side); // subtract
    return back >= side ? back : 0; // compare
  }

  fireDiode(q) {
    const s = this.getBlock(q.x, q.y, q.z), id = idOf(s), m = metaOf(s);
    const isRep = id === B.REPEATER || id === B.REPEATER_ON;
    const isComp = id === B.COMPARATOR || id === B.COMPARATOR_ON;
    if (!isRep && !isComp) return;
    // re-check input at fire time (vanilla: pulses shorter than delay are lost)
    const lvl = isRep ? (this.repeaterFed(q.x, q.y, q.z, m) ? 15 : 0)
      : this.comparatorFed(q.x, q.y, q.z, m);
    const want = lvl > 0;
    const isOn = id === B.REPEATER_ON || id === B.COMPARATOR_ON;
    if (want === isOn) return; // input reverted mid-delay: swallow
    if ((q.on ? 1 : 0) !== (want ? 1 : 0)) return; // stale entry
    if (isComp) {
      if (!this.rsCompLvl) this.rsCompLvl = new Map();
      const k = q.x + ',' + q.y + ',' + q.z;
      if (want) this.rsCompLvl.set(k, lvl); else this.rsCompLvl.delete(k);
      if (this.simRedstoneOn && this.sim && this.sim.redstoneAuxSet) this.sim.redstoneAuxSet(q.x, q.y, q.z);
    }
    const next = isRep ? (want ? B.REPEATER_ON : B.REPEATER) : (want ? B.COMPARATOR_ON : B.COMPARATOR);
    const nm = isComp ? (want ? (m | 8) : (m & ~8)) : m;
    this.setBlock(q.x, q.y, q.z, st(next, nm), { noGravity: true, noRS: true });
    this.notifyRS(q.x, q.y, q.z);
  }

  // ---- observer (B2: 1.11; behavior ported from Pumpkin observer.rs) ----
  observerTrip(x, y, z) {
    // vanilla BUD: an observer fires when the block directly in front of its
    // input face changes. setBlock calls this with the changed cell; wake any
    // adjacent observer whose facing points AT the change.
    for (const [dx, dy, dz] of FACE) {
      const nx = x + dx, ny = y + dy, nz = z + dz;
      const s = this.getBlock(nx, ny, nz);
      if (idOf(s) !== B.OBSERVER || (metaOf(s) & 8)) continue; // powered: blind until reset
      const o = FACE[metaOf(s) & 7] || [0, 0, 0];
      if (nx + o[0] === x && ny + o[1] === y && nz + o[2] === z) this.queueObserver(nx, ny, nz);
    }
  }

  queueObserver(x, y, z) {
    // 2-game-tick delay like diodes (Pumpkin: schedule_block_tick 2 Normal)
    if (!this.rsObsQ) this.rsObsQ = this.newSimQueue('obs');
    const k = x + ',' + y + ',' + z;
    if (this.rsObsQ.has(k)) return; // one pending edge (Pumpkin: is_block_tick_scheduled)
    this.rsObsQ.set(k, { x, y, z, until: this.tickN + 2, on: true });
  }

  fireObserver(q) {
    // Pumpkin on_scheduled_tick: unconditional toggle per phase; the ON edge
    // re-arms the OFF edge 2 ticks later, and both edges fan out to neighbours.
    const s = this.getBlock(q.x, q.y, q.z);
    if (idOf(s) !== B.OBSERVER) return;
    const m = metaOf(s) & 7;
    if (q.on) {
      this.setBlock(q.x, q.y, q.z, st(B.OBSERVER, m | 8), { noGravity: true, noRS: true });
      this.notifyRS(q.x, q.y, q.z);
      this.observerTrip(q.x, q.y, q.z); // own edge is a change neighbours observe (Pumpkin: NOTIFY_LISTENERS)
      if (!this.rsObsQ) this.rsObsQ = this.newSimQueue('obs');
      this.rsObsQ.set(q.x + ',' + q.y + ',' + q.z, { x: q.x, y: q.y, z: q.z, until: this.tickN + 2, on: false });
    } else {
      this.setBlock(q.x, q.y, q.z, st(B.OBSERVER, m), { noGravity: true, noRS: true });
      this.notifyRS(q.x, q.y, q.z);
      this.observerTrip(q.x, q.y, q.z); // OFF edge fans out too (clock re-arms)
    }
  }

  observerOutPower(x, y, z) {
    if (this.simRedstoneOn && this.sim && this.sim.ready) return this.sim.observerPower(x, y, z);
    // 15-level output felt AT (x,y,z) from a powered observer behind it
    // (Pumpkin: weak + strong both 15 toward the output side)
    for (const [dx, dy, dz] of FACE) {
      const nx = x + dx, ny = y + dy, nz = z + dz;
      const s = this.getBlock(nx, ny, nz);
      if (idOf(s) !== B.OBSERVER || !(metaOf(s) & 8)) continue;
      const o = FACE[metaOf(s) & 7] || [0, 0, 0];
      if (nx - o[0] === x && ny - o[1] === y && nz - o[2] === z) return 15;
    }
    return 0;
  }

  observerAimsAt(dx, dy, dz, tx, ty, tz) {
    // observer AT (dx,dy,dz) emitting into (tx,ty,tz): its back cell matches
    const s = this.getBlock(dx, dy, dz);
    if (idOf(s) !== B.OBSERVER || !(metaOf(s) & 8)) return false;
    const o = FACE[metaOf(s) & 7] || [0, 0, 0];
    return dx - o[0] === tx && dy - o[1] === ty && dz - o[2] === tz;
  }

  rsUpdate(x, y, z) {
    const s = this.getBlock(x, y, z), id = idOf(s), m = metaOf(s);
    if (id === B.WIRE) {
      const lv = this.wireLevel(x, y, z);
      if (lv !== m) this.setBlock(x, y, z, st(B.WIRE, lv), { noGravity: true, noRS: true });
      return;
    }
    if (id === B.REPEATER || id === B.REPEATER_ON) {
      const fed = this.repeaterFed(x, y, z, m);
      const isOn = id === B.REPEATER_ON;
      // repeater needs a solid floor; without one it pops off (vanilla)
      if (!this.isOpaqueCube(x, y-1, z)) {
        this.setBlock(x, y, z, 0, { noGravity: true, noRS: true });
        this.spawnDrop(x + 0.5, y + 0.5, z + 0.5, { id: 356, count: 1, damage: 0, nbt: null });
        return;
      }
      if (fed !== isOn) this.queueDiode(x, y, z, fed, this.diodeDelay(m));
      return;
    }
    if (id === B.COMPARATOR || id === B.COMPARATOR_ON) {
      const lvl = this.comparatorFed(x, y, z, m);
      const isOn = id === B.COMPARATOR_ON;
      if (!this.isOpaqueCube(x, y-1, z)) {
        this.setBlock(x, y, z, 0, { noGravity: true, noRS: true });
        this.spawnDrop(x + 0.5, y + 0.5, z + 0.5, { id: 404, count: 1, damage: 0, nbt: null });
        return;
      }
      if ((lvl > 0) !== isOn) this.queueDiode(x, y, z, lvl > 0, 2); // 1 redstone tick
      else if (isOn) {
        // stays on but level may have changed: track + fan out
        if (!this.rsCompLvl) this.rsCompLvl = new Map();
        const k = x + ',' + y + ',' + z;
        if ((this.rsCompLvl.get(k) ?? -1) !== lvl) {
          this.rsCompLvl.set(k, lvl);
          if (this.simRedstoneOn && this.sim && this.sim.redstoneAuxSet) this.sim.redstoneAuxSet(x, y, z);
          this.notifyRS(x, y, z);
        }
      }
      return;
    }
    if (id === B.LAMP || id === B.LAMP_LIT) {
      const on = this.poweredAt(x, y, z);
      const lit = id === B.LAMP_LIT;
      if (on && !lit) {
        // RS-6: lamp ON takes 4 game ticks (2 redstone), OFF is instant (vanilla)
        if (!this.rsLampQ) this.rsLampQ = this.newSimQueue('lamp');
        const k = x + ',' + y + ',' + z;
        if (!this.rsLampQ.has(k)) this.rsLampQ.set(k, { x, y, z, until: this.tickN + 4 });
      } else if (!on && lit) {
        this.setBlock(x, y, z, st(B.LAMP, m), { noGravity: true, noRS: true });
      }
      return;
    }
    if (isPlateId(id)) {
      // floor removed: pop off (vanilla). Press/release lives in platesTick.
      if (!this.isOpaqueCube(x, y-1, z)) {
        this.setBlock(x, y, z, 0, { noGravity: true, noRS: true });
        this.spawnDrop(x + 0.5, y + 0.2, z + 0.5, { id: id >= 200 ? id + 2100 : id, count: 1, damage: 0, nbt: null });
      }
      return;
    }
    if (id === B.KELP || id === B.KELP_PLANT) {
      // B4d1: support pulled: pop (vanilla). The cell stays water.
      // Growth lives in updateGrow.
      const g = idOf(this.getBlock(x, y - 1, z));
      if (!(g === B.KELP || g === B.KELP_PLANT || this.isOpaqueCube(x, y - 1, z))) {
        const nb = this.nativeBlock263At ? this.nativeBlock263At(x, y, z) : null;
        this.setBlock(x, y, z, st(B.WATER_S, 0), { noGravity: true, noRS: true });
        this.dropForBlock(id, m, x, y, z, undefined, nb);
      }
      return;
    }
    if (id === B.PLATE_GOLD || id === B.PLATE_IRON || id === B.SENSOR || id === B.SENSOR_INV) {
      // floor removed: pop off (vanilla). Power lives in the analog sweep.
      if (!this.isOpaqueCube(x, y-1, z)) {
        this.setBlock(x, y, z, 0, { noGravity: true, noRS: true });
        this.spawnDrop(x + 0.5, y + 0.2, z + 0.5, { id, count: 1, damage: 0, nbt: null });
        if (this.rsWeighted) this.rsWeighted.delete(x + ',' + y + ',' + z);
        if (this.rsSens) this.rsSens.delete(x + ',' + y + ',' + z);
        if (this.rsAnalog) this.rsAnalog.delete(x + ',' + y + ',' + z);
        if (this.simRedstoneOn && this.sim && this.sim.redstoneAuxSet) this.sim.redstoneAuxSet(x, y, z);
      }
      return;
    }
    if (id === B.BAN_STAND || id === B.BAN_WALL) {
      // mount removed: standing needs a floor, wall needs its wall (vanilla);
      // the drop carries the banner item + patterns via dropForBlock
      const mnt = id === B.BAN_STAND ? [x, y - 1, z]
        : m === 2 ? [x, y, z + 1] : m === 3 ? [x, y, z - 1]
        : m === 4 ? [x + 1, y, z] : [x - 1, y, z];
      if (!this.isOpaqueCube(mnt[0], mnt[1], mnt[2])) {
        const nb = this.nativeBlock263At ? this.nativeBlock263At(x, y, z) : null;
        this.setBlock(x, y, z, 0, { noGravity: true, noRS: true });
        this.dropForBlock(id, m, x, y, z, undefined, nb);
      }
      return;
    }
    if (id >= B.WALLFAN0 && id <= B.WALLFAN1) {
      // mount removed: wall fan needs its wall (vanilla BlockCoralWallFan);
      // same mount table as wall banners; the drop is the dead floor-fan
      // item via dropForBlock (blocks.json drops)
      const mnt = m === 2 ? [x, y, z + 1] : m === 3 ? [x, y, z - 1]
        : m === 4 ? [x + 1, y, z] : [x - 1, y, z];
      if (!this.isOpaqueCube(mnt[0], mnt[1], mnt[2])) {
        const nb = this.nativeBlock263At ? this.nativeBlock263At(x, y, z) : null;
        this.setBlock(x, y, z, 0, { noGravity: true, noRS: true });
        this.dropForBlock(id, m, x, y, z, undefined, nb);
      }
      return;
    }
    if (id === B.RAIL || id === B.RAIL_POWER || id === B.RAIL_DETECT || id === B.RAIL_ACTIV) {
      // support + auto-shape (vanilla re-shapes rails on neighbor updates)
      if (!this.isOpaqueCube(x, y-1, z)) {
        this.setBlock(x, y, z, 0, { noGravity: true, noRS: true });
        this.spawnDrop(x + 0.5, y + 0.5, z + 0.5, { id, count: 1, damage: 0, nbt: null });
        if (this.rsRails) this.rsRails.delete(x + ',' + y + ',' + z);
        return;
      }
      const sh = this.railShape(x, y, z, id === B.RAIL);
      const nm = sh | (m & 8);
      if (nm !== m) this.setBlock(x, y, z, st(id, nm), { noGravity: true, noRS: true });
      return;
    }
    if (id === B.HOOK) {
      // mount removed: pop off (vanilla). Attach/power lives in tripSweep.
      const [mx, my, mz] = this.hookMount(x, y, z, m);
      if (!this.isOpaqueCube(mx, my, mz)) {
        this.setBlock(x, y, z, 0, { noGravity: true, noRS: true });
        this.spawnDrop(x + 0.5, y + 0.5, z + 0.5, { id: B.HOOK, count: 1, damage: 0, nbt: null });
        if (this.rsHooks) this.rsHooks.delete(x + ',' + y + ',' + z);
      }
      return;
    }
    if (id === B.STRING) return; // sweep-driven (tripSweep sets attached/tripped)
    if (id === B.PISTON || id === B.PISTON_STICKY) {
      // powered from any side, or quasi-connected from directly above (1.8 QC)
      const powered = this.poweredAt(x, y, z) || this.poweredAt(x, y + 1, z);
      const extended = (m & 8) !== 0;
      if (powered && !extended) this.pistonExtend(x, y, z, id, m & 7);
      else if (!powered && extended) this.pistonRetract(x, y, z, id, m & 7);
      return;
    }
    if (id === B.DISPENSER || id === B.DROPPER) {
      // edge-triggered: power sets the triggered bit + schedules a dispense
      // 4 game ticks later (vanilla 2 redstone ticks); power loss clears it
      const powered = this.poweredAt(x, y, z);
      const trig = (m & 8) !== 0;
      if (powered && !trig) {
        this.setBlock(x, y, z, st(id, (m & 7) | 8), { noGravity: true, noRS: true });
        if (!this.rsDisp) this.rsDisp = new Map();
        this.rsDisp.set(x + ',' + y + ',' + z, { x, y, z, until: this.tickN + 4 });
      } else if (!powered && trig) {
        this.setBlock(x, y, z, st(id, m & 7), { noGravity: true, noRS: true });
      }
      return;
    }
    if (id === B.TNT) {
      if (this.poweredAt(x, y, z)) this.igniteTNT(x, y, z);
      return;
    }
    if (id === B.NOTEBLOCK) {
      // edge-triggered instrument (vanilla plays once per rising edge)
      const k = x + ',' + y + ',' + z;
      const powered = this.poweredAt(x, y, z);
      const was = this.rsNote ? this.rsNote.has(k) : false;
      if (powered && !was) this.playNote(x, y, z);
      if (!this.rsNote) this.rsNote = new Set();
      if (powered) this.rsNote.add(k); else this.rsNote.delete(k);
      return;
    }
    if (isBedId(id)) {
      // vanilla BlockBed support: a half whose partner (same id, same
      // facing, opposite head bit) is gone pops silently (no drop — the
      // drop rides only the directly-dug half via the bedPairClear path)
      const o = (m & 3) === 2 ? [0, -1] : (m & 3) === 0 ? [0, 1] : (m & 3) === 1 ? [-1, 0] : [1, 0];
      const dx = (m & 8) ? -o[0] : o[0], dz = (m & 8) ? -o[1] : o[1];
      const ps = this.getBlock(x + dx, y, z + dz);
      if (!(idOf(ps) === id && (metaOf(ps) & 3) === (m & 3) && ((metaOf(ps) & 8) !== 0) === ((m & 8) === 0))) {
        this.setBlock(x, y, z, 0, { noGravity: true });
      }
      return;
    }
    if (DOOR_IDS.has(id)) {
      // vanilla BlockDoor.onNeighborBlockChange support first, edge memory second:
      // upper with no lower vanishes silently; lower with no upper or no floor
      // pops with a drop (floor loss also clears a present upper silently).
      let lx = x, ly = y, lz = z, m = metaOf(s);
      if (m & 8) {
        const ls = this.getBlock(x, y - 1, z);
        if (idOf(ls) !== id || (metaOf(ls) & 8)) {
          this.setBlock(x, y, z, 0, { noGravity: true });
          return;
        }
        lx = x; ly = y - 1; lz = z; m = metaOf(ls);
      }
      if (this.simRedstoneOn && this.sim && this.sim.ready) {
        const dec = this.sim.doorDecide(lx, ly, lz, id);
        if (dec) {
          if (dec.code === 2) {
            const nb = this.nativeBlock263At ? this.nativeBlock263At(lx, ly, lz) : null;
            this.setBlock(lx, ly, lz, 0, { noGravity: true });
            this.dropForBlock(id, m, lx, ly, lz, undefined, nb);
            return;
          }
          if (dec.code === 3) {
            const nb = this.nativeBlock263At ? this.nativeBlock263At(lx, ly, lz) : null;
            this.setBlock(lx, ly, lz, 0, { noGravity: true });
            this.dropForBlock(id, m, lx, ly, lz, undefined, nb);
            this.setBlock(lx, ly + 1, lz, 0, { noGravity: true });
            return;
          }
          if (dec.code === 4) {
            this.setBlock(lx, ly, lz, dec.lower);
            this.setBlock(lx, ly + 1, lz, dec.upper);
            this.toggleSoundAt263(lx, ly, lz, !!dec.want, id, m);
          }
          return;
        }
      }
      const us = this.getBlock(lx, ly + 1, lz);
      const upperIsDoor = idOf(us) === id && (metaOf(us) & 8);
      if (!upperIsDoor) {
        const nb = this.nativeBlock263At ? this.nativeBlock263At(lx, ly, lz) : null;
        this.setBlock(lx, ly, lz, 0, { noGravity: true });
        this.dropForBlock(id, m, lx, ly, lz, undefined, nb);
        return;
      }
      if (!this.isOpaqueCube(lx, ly - 1, lz)) {
        const nb = this.nativeBlock263At ? this.nativeBlock263At(lx, ly, lz) : null;
        this.setBlock(lx, ly, lz, 0, { noGravity: true });
        this.dropForBlock(id, m, lx, ly, lz, undefined, nb);
        this.setBlock(lx, ly + 1, lz, 0, { noGravity: true });
        return;
      }
      // 1.8 doors track power with edge memory (vanilla): the upper
      const want = this.poweredAt(lx, ly, lz) ? 1 : 0;
      const um = upperIsDoor ? metaOf(us) : null;
      const remembered = (um !== null && (um & 8)) ? ((um & 2) ? 1 : 0) : ((m & 4) ? 1 : 0);
      if (want !== remembered) {
        this.setBlock(lx, ly, lz, st(id, (m & 3) | (want ? 4 : 0)));
        if (um !== null && (um & 8)) this.setBlock(lx, ly + 1, lz, st(id, 8 | (um & 1) | (want ? 2 : 0)));
        // the client never predicts redstone toggles, so the server voices
        // them with the real 26.3 door event for this material
        this.toggleSoundAt263(lx, ly, lz, !!want, id, m);
      }
      return;
    }
    if (TRAP_IDS.has(id)) {
      // vanilla BlockTrapDoor.onNeighborBlockChange: support first, then power.
      // support = block opposite the facing (N0/S1/W2/E3 -> +z/-z/+x/-x).
      const f = m & 3;
      const sx = f === 0 ? x : f === 1 ? x : f === 2 ? x + 1 : x - 1;
      const sz = f === 0 ? z + 1 : f === 1 ? z - 1 : z;
      if (!this.trapSupport(sx, y, sz)) {
        const nb = this.nativeBlock263At ? this.nativeBlock263At(x, y, z) : null;
        this.setBlock(x, y, z, 0, { noGravity: true });
        this.dropForBlock(id, m, x, y, z, undefined, nb);
        return;
      }
      const powered = this.poweredAt(x, y, z);
      const open = (m & 4) !== 0;
      if (powered !== open) {
        this.setBlock(x, y, z, st(id, (m & 3) | (m & 8) | (powered ? 4 : 0)), { noGravity: true });
        this.toggleSoundAt263(x, y, z, powered, id, m);
      }
      return;
    }
    if (GATE_IDS.has(id)) {
      // vanilla BlockFenceGate.onNeighborBlockChange: power edge with memory
      // (open + powered stick together; power loss closes). No support-pop.
      const powered = this.poweredAt(x, y, z);
      const open = (m & 4) !== 0, mem = (m & 8) !== 0;
      if (powered && !open && !mem) {
        this.setBlock(x, y, z, st(id, (m & 3) | 4 | 8), { noGravity: true });
        this.toggleSoundAt263(x, y, z, true, id, m);
      } else if (!powered && open && mem) {
        this.setBlock(x, y, z, st(id, m & 3), { noGravity: true });
        this.toggleSoundAt263(x, y, z, false, id, m);
      } else if (powered !== mem) {
        this.setBlock(x, y, z, st(id, (m & 3) | (open ? 4 : 0) | (powered ? 8 : 0)), { noGravity: true });
      }
      return;
    }
    if (id === B.TORCH_RS || id === B.TORCH_RS_OFF) {
      const fed = this.torchFedAt(x, y, z, m);
      const k = x + ',' + y + ',' + z;
      const lit = id === B.TORCH_RS;
      if (this.torchAged(k)) {
        if (lit) this.setBlock(x, y, z, st(B.TORCH_RS_OFF, m), { noGravity: true, noRS: true });
        return;
      }
      const want = !fed;
      if (want === lit) {
        // input settled back before the delay ran: cancel the stale edge
        if (this.rsTorchQ) this.rsTorchQ.delete(k);
        return;
      }
      // RS-6: 1 redstone tick (2 game ticks) delay; burnout counted at fire time
      if (!this.rsTorchQ) this.rsTorchQ = this.newSimQueue('torch');
      const q = this.rsTorchQ.get(k);
      if (!q || q.want !== want) this.rsTorchQ.set(k, { x, y, z, m, until: this.tickN + 2, want });
      return;
    }
    if (this.isOpaqueCube(x, y, z)) {
      // relay link: power flows THROUGH without changing block state, so
      // track the conducted level and fan out when it changes.
      const lv = this.strongBlock(x, y, z) ? 2 : (this.weakBlock(x, y, z) ? 1 : 0);
      if (!this.rsPow) this.rsPow = new Map();
      const k = x + ',' + y + ',' + z;
      if ((this.rsPow.get(k) || 0) !== lv) {
        if (lv) this.rsPow.set(k, lv); else this.rsPow.delete(k);
        this.notifyRS(x, y, z);
      }
    }
  }

  torchTick() {
    // RS-6: scheduled torch flips (1 redstone tick) + burnout counting
    if (!this.rsTorchQ) return;
    const useRust = this.simRedstoneOn && this.rsTorchQ instanceof SimQueue;
    const fire = (k, q) => {
      const s = this.getBlock(q.x, q.y, q.z), id = idOf(s);
      if (id !== B.TORCH_RS && id !== B.TORCH_RS_OFF) return;
      if (this.torchAged(k)) {
        const s2 = this.getBlock(q.x, q.y, q.z);
        if (idOf(s2) === B.TORCH_RS) this.setBlock(q.x, q.y, q.z, st(B.TORCH_RS_OFF, metaOf(s2)), { noGravity: true, noRS: true });
        return;
      }
      const fed = this.torchFedAt(q.x, q.y, q.z, metaOf(s));
      const want = !fed, lit = id === B.TORCH_RS;
      if (want === lit) return; // input moved on while the delay ran
      if (!this.rsTorchTog) this.rsTorchTog = new Map();
      let arr = this.rsTorchTog.get(k) || [];
      arr.push(this.tickN);
      while (arr.length && arr[0] <= this.tickN - 60) arr.shift();
      this.rsTorchTog.set(k, arr);
      if (arr.length > 8) { // burnout: vanilla 8 toggles / 60 game ticks
        if (!this.rsTorchOut) this.rsTorchOut = new Set();
        this.rsTorchOut.add(k);
        if (lit) this.setBlock(q.x, q.y, q.z, st(B.TORCH_RS_OFF, metaOf(s)), { noGravity: true, noRS: true });
        this.notifyRS(q.x, q.y, q.z);
        return;
      }
      this.setBlock(q.x, q.y, q.z, st(want ? B.TORCH_RS : B.TORCH_RS_OFF, metaOf(s)), { noGravity: true, noRS: true });
      this.notifyRS(q.x, q.y, q.z);
    };
    if (useRust) this.rsTorchQ.runDue(this.tickN, 0, fire);
    else {
      for (const [k, q] of this.rsTorchQ) {
        if (this.tickN < q.until) continue;
        this.rsTorchQ.delete(k);
        fire(k, q);
      }
    }
    if (!this.rsTorchQ.size) this.rsTorchQ = null;
  }

  lampTick() {
    // RS-6: scheduled lamp ON edges (re-check power at fire time)
    if (!this.rsLampQ) return;
    const useRust = this.simRedstoneOn && this.rsLampQ instanceof SimQueue;
    const fire = (k, q) => {
      const s = this.getBlock(q.x, q.y, q.z);
      if (idOf(s) !== B.LAMP) return;
      if (this.poweredAt(q.x, q.y, q.z)) this.setBlock(q.x, q.y, q.z, st(B.LAMP_LIT, metaOf(s)), { noGravity: true, noRS: true });
    };
    if (useRust) this.rsLampQ.runDue(this.tickN, 0, fire);
    else {
      for (const [k, q] of this.rsLampQ) {
        if (this.tickN < q.until) continue;
        this.rsLampQ.delete(k);
        fire(k, q);
      }
    }
    if (!this.rsLampQ.size) this.rsLampQ = null;
  }

  redstoneTick() {
    this.sensorsTick(); // time-driven: refresh before the settle pass
    this.weightedTick();
    this.railsTick(); // powered-rail conduction (bounded 8-pass)
    this.tripSweep(); // tripwire lines: attach + trip
    this.platesTick();
    this.torchTick(); // RS-6: torch delays + burnout
    this.lampTick(); // RS-6: lamp ON delays
    if (this.rsQueue) {
      const fire = (k, q) => { try { this.fireDiode(q); } catch {} };
      if (this.simRedstoneOn && this.rsQueue instanceof SimQueue) {
        this.rsQueue.runDue(this.tickN, 0, fire);
      } else {
        for (const [k, q] of this.rsQueue) {
          if (this.tickN >= q.until) {
            this.rsQueue.delete(k);
            fire(k, q);
          }
        }
      }
      if (!this.rsQueue.size) this.rsQueue = null;
    }
    if (this.rsObsQ) {
      const fire = (k, q) => { try { this.fireObserver(q); } catch {} };
      if (this.simRedstoneOn && this.rsObsQ instanceof SimQueue) {
        this.rsObsQ.runDue(this.tickN, 0, fire);
      } else {
        for (const [k, q] of this.rsObsQ) {
          if (this.tickN >= q.until) {
            this.rsObsQ.delete(k);
            fire(k, q);
          }
        }
      }
      if (!this.rsObsQ.size) this.rsObsQ = null;
    }
    if (this.rsButtons) {
      for (const [k, b] of this.rsButtons) {
        if (this.tickN >= b.until) {
          const [x, y, z] = k.split(',').map(Number);
          this.setBlock(x, y, z, st(b.id, b.meta), { noGravity: true, noRS: true });
          this.notifyRS(x, y, z);
          this.redstoneSoundAt263(x, y, z, b.id, b.meta, false);
          this.rsButtons.delete(k);
        }
      }
      if (!this.rsButtons.size) this.rsButtons = null;
    }
    this.dispensersTick();
    if (!this.rsDirty || !this.rsDirty.size) return;
    // event-driven settle: repeat passes until stable or cap (vanilla ticks
    // over several ticks; we settle fast, max 8 passes x N).
    for (let pass = 0; pass < 8; pass++) {
      const work = this.rsDirty;
      const bounds = this.rsDirtyBounds;
      this.rsDirty = new Set();
      this.rsDirtyBounds = null;
      const before = work.size;
      if (this.simRedstoneOn && this.sim && this.sim.ready && typeof this.sim.beginRedstoneGrid === 'function') {
        try { this.sim.beginRedstoneGrid(work, bounds); } catch {}
      }
      for (const k of work) {
        const [x, y, z] = k.split(',').map(Number);
        const s0 = this.getBlock(x, y, z);
        this.rsUpdate(x, y, z);
        if (this.getBlock(x, y, z) !== s0) this.notifyRS(x, y, z);
      }
      if (!this.rsDirty.size) break;
      if (this.rsDirty.size > 2000) break; // runaway guard; rest next tick
      if (pass === 7) break;
      void before;
    }
  }

  markDirty() { this.dirtySave = true; }

  teleportEgg(x, y, z) {
    // vanilla BlockDragonEgg: any click or punch teleports the egg to random
    // nearby air (portal particles both ends), then it falls via gravity
    if (idOf(this.getBlock(x, y, z)) !== 122) return false;
    for (let t = 0; t < 64; t++) {
      const nx = x + ((Math.random() * 31) | 0) - 15;
      const ny = Math.max(-64, Math.min(319, y + ((Math.random() * 15) | 0) - 7));
      const nz = z + ((Math.random() * 31) | 0) - 15;
      if (idOf(this.getBlock(nx, ny, nz)) !== 0) continue;
      this.send({ name: 'world_particles', particleId: 24, particles: 16, x: x + 0.5, y: y + 0.5, z: z + 0.5, offsetX: 0.3, offsetY: 0.3, offsetZ: 0.3, particleData: 1, data: [] });
      this.setBlock(x, y, z, 0, { noGravity: true });
      this.setBlock(nx, ny, nz, st(122, 0));
      this.send({ name: 'world_particles', particleId: 24, particles: 16, x: nx + 0.5, y: ny + 0.5, z: nz + 0.5, offsetX: 0.3, offsetY: 0.3, offsetZ: 0.3, particleData: 1, data: [] });
      this.markDirty();
      return true;
    }
    return false;
  }

  checkGravity(x, y, z) {
    // fallable blocks (sand/gravel/anvil/dragon egg) become falling entities
    // when their support goes (vanilla EntityFallingBlock, client type 70).
    // checks the changed cell (freshly placed) + the cell above (support dug:
    // the old instant-settle never ran here, so dug-under sand floated).
    for (let i = 0; i < 2; i++) {
      const gx = x, gy = y + i, gz = z;
      if (gy < -64 || gy > 319) continue;
      const s = this.getBlock(gx, gy, gz);
      const id = idOf(s);
      if (id !== B.SAND && id !== B.GRAVEL && id !== B.ANVIL && id !== 122 && id !== B.POWDER) continue;
      const below = idOf(this.getBlock(gx, gy - 1, gz));
      if (below === 0 || below === B.WATER || below === B.WATER_S || below === 10 || below === B.LAVA_S) this.startFall(gx, gy, gz, s);
    }
  }

  startFall(x, y, z, s) {
    this.setBlock(x, y, z, 0, { noGravity: true }); // removal re-checks above (stacks chain correctly)
    const eid = this.nextEid++;
    const rec = { x: x + 0.5, y, z: z + 0.5, vy: 0, state: s, age: 0, fell: 0 };
    (this.falls = this.falls || new Map()).set(eid, rec);
    const id = idOf(s);
    const md = spawnMeta263('falling_block', { ...baseEntityValues263({}), DATA_START_POS: { x: Math.floor(x), y: Math.floor(y), z: Math.floor(z) } }, rec);
    this.send({ name: 'spawn_entity', entityId: eid, type: 70, x: x + 0.5, y, z: z + 0.5, pitch: 0, yaw: 0, objectData: id | (metaOf(s) << 12), velocity: { x: 0, y: 0, z: 0 }, name263: 'minecraft:falling_block', metadata: md });
    this.markDirty();
  }

  fallsTick() {
    if (!this.falls || !this.falls.size) return;
    for (const [eid, f] of [...this.falls]) {
      f.age++;
      f.vy = Math.max(-3.92, f.vy - 0.04);
      const ny = f.y + f.vy;
      const bx = Math.floor(f.x), bz = Math.floor(f.z);
      const cy = Math.floor(ny);
      const id = idOf(f.state), meta = metaOf(f.state);
      if (id === B.POWDER) {
        // falling powder touching water hardens in place (vanilla)
        const ec = idOf(this.getBlock(bx, Math.floor(f.y), bz));
        if (ec === B.WATER || ec === B.WATER_S) {
          this.falls.delete(eid);
          this.send({ name: 'entity_destroy', entityIds: [eid] });
          this.setBlock(bx, Math.floor(f.y), bz, st(B.CONCRETE, meta));
          this.markDirty();
          continue;
        }
      }
      if (cy < 1) { // fell out of the world: drop the item at the void edge
        this.falls.delete(eid);
        this.send({ name: 'entity_destroy', entityIds: [eid] });
        this.spawnDrop(f.x, 1.5, f.z, { id, count: 1, damage: id === B.ANVIL ? (meta >> 2) : meta, nbt: null });
        continue;
      }
      const at = idOf(this.getBlock(bx, cy, bz));
      if (at === 0 || at === B.WATER || at === B.WATER_S || at === 10 || at === B.LAVA_S) {
        f.fell += Math.max(0, Math.floor(f.y) - cy);
        f.y = ny;
        this.send({ name: 'entity_teleport', entityId: eid, x: f.x, y: f.y, z: f.z, yaw: 0, pitch: 0, onGround: false });
        continue;
      }
      // landed: the entity's cell is blocked
      this.falls.delete(eid);
      this.send({ name: 'entity_destroy', entityIds: [eid] });
      if (id === B.ANVIL) this.playSoundEvent263('block.anvil.land', bx + 0.5, cy + 0.5, bz + 0.5, 1, 0.9 + Math.random() * 0.1);
      if (!this.isOpaqueCube(bx, cy, bz)) {
        // partial block (torch/wire/plants): classic pop — the falling block
        // becomes an item and the blocker pops too (vanilla)
        this.spawnDrop(f.x, cy + 1.5, f.z, { id, count: 1, damage: id === B.ANVIL ? (meta >> 2) : meta, nbt: null });
        this.dropForBlock(at, metaOf(this.getBlock(bx, cy, bz)), bx, cy, bz, null);
        this.setBlock(bx, cy, bz, 0);
        this.markDirty();
        continue;
      }
      // full block: rest on top of it, or drop if the rest cell is taken
      const ry = cy + 1;
      const rs = idOf(this.getBlock(bx, ry, bz));
      if (ry > 319 || !(rs === 0 || rs === B.WATER || rs === B.WATER_S || rs === 10 || rs === B.LAVA_S)) {
        this.spawnDrop(f.x, cy + 1.5, f.z, { id, count: 1, damage: id === B.ANVIL ? (meta >> 2) : meta, nbt: null });
      } else {
        // powder settling into a water cell hardens on contact (vanilla)
        const landing = (id === B.POWDER && (rs === B.WATER || rs === B.WATER_S)) ? st(B.CONCRETE, meta) : f.state;
        this.setBlock(bx, ry, bz, landing);
        if (id === B.ANVIL && f.fell > 0 && Math.random() < 0.05 * f.fell) {
          // vanilla: 5% per fallen block to advance damage; max damage breaks with no drop
          const dmg = (meta >> 2) & 3;
          if (dmg >= 2) this.setBlock(bx, ry, bz, 0, { noGravity: true });
          else this.setBlock(bx, ry, bz, st(B.ANVIL, (meta & 3) | ((dmg + 1) << 2)), { noGravity: true });
        }
        if (id === B.ANVIL && f.fell > 1) { // heavy landing hurts (vanilla 2/block, max 40, anvil cause)
          const dmg = Math.min(40, 2 * Math.round(f.fell));
          if (Math.abs(this.pos.x - f.x) < 2.5 && Math.abs(this.pos.z - f.z) < 2.5 && Math.abs(this.pos.y - f.y) < 4 && !this.noHarm()) { this.hurtCd = 0; this.damage(dmg, 'anvil'); }
          if (this.mobs) for (const m of this.mobs.list.values()) {
            if (Math.hypot(m.x - f.x, m.z - f.z) < 2.5 && Math.abs((m.y || f.y) - f.y) < 4) this.mobs.hurt(m.id, dmg, f.x, f.z);
          }
        }
      }
      this.markDirty();
    }
  }

  // ---- lifecycle ---------------------------------------------------------------
  send(p) {
    if (!this.conn) return;
    // Generic container open feedback (chests/ender chests and the special
    // containers below play their own real open sound in interactBlock).
    // 26.3 has no generic container event; a soft UI click is the documented
    // approximation for crafting/furnace/hopper/anvil/enchanting/beacon/
    // brewing/campfire. Stonecutter and smithing table have their own real
    // open/use event, so they skip the fallback click.
    const softOpenSkip = !!p && (p.inventoryType === 'minecraft:stonecutter' || p.inventoryType === 'minecraft:smithing');
    if (p && p.name === 'open_window' && p.inventoryType && p.inventoryType !== 'minecraft:chest' && !softOpenSkip) {
      this.playSoundEvent263('ui.button.click', this.pos.x, this.pos.y, this.pos.z, 0.25, 1);
    }
    // Tick-scoped block-change batching: vanilla sends MultiBlockChange at the
    // end of the tick, so the client relights each touched chunk once instead
    // of once per block. Outside tick() (player actions) changes go straight
    // out, preserving packet order with the action that caused them.
    if (this._bcBatch && p.name === 'block_change' && p.state263 === undefined) {
      const x = p.location.x, y = p.location.y, z = p.location.z;
      const k = (x >> 4) + ',' + (z >> 4);
      let a = this._bcBatch.get(k);
      if (!a) { a = []; this._bcBatch.set(k, a); }
      a.push(x & 15, y, z & 15, p.state);
      return;
    }
    this.conn.toClient(p);
  }

  // ---- item 5: real 26.3 sound helpers ---------------------------------
  playSoundEvent263(event, x, y, z, volume = 1, pitch = 1, opts = {}) {
    return SND263.playSound263(this, event, x, y, z, volume, pitch, opts);
  }
  // Block row/name at a world cell (native 26.3 name first, then legacy row).
  blockSoundName263(x, y, z, id = null, meta = 0) {
    try {
      const nb = this.nativeBlock263At ? this.nativeBlock263At(x, y, z) : null;
      if (nb && !nb.air && nb.name) return nb.name;
    } catch {}
    let bid = id;
    if (bid === null || bid === undefined) { try { bid = idOf(this.getBlock(x, y, z)); } catch { bid = 0; } }
    const def = this.blockDef ? this.blockDef(bid) : null;
    if (def) {
      if (def.name263) return String(def.name263).replace(/^minecraft:/, '');
      try { const st = blockStateFor(bid, meta | 0); if (st && st.name) return String(st.name).replace(/^minecraft:/, ''); } catch {}
      if (def.name) return String(def.name).replace(/^minecraft:/, '');
    }
    return '';
  }
  blockSoundRow263(x, y, z, id = null, meta = 0) {
    let bid = id;
    if (bid === null || bid === undefined) { try { bid = idOf(this.getBlock(x, y, z)); } catch { bid = 0; } }
    const def = this.blockDef ? this.blockDef(bid) : null;
    const name = this.blockSoundName263(x, y, z, bid, meta);
    if (def) return { ...def, name263: name || def.name263, soundName: name };
    return name ? { name, name263: name } : null;
  }
  blockSoundAt263(kind, x, y, z, id = null, meta = 0, opts = {}) {
    const block = this.blockSoundRow263(x, y, z, id, meta);
    return SND263.playBlockSound263(this, block, kind, x, y, z, opts);
  }
  toggleSoundAt263(x, y, z, opening, id = null, meta = 0) {
    let name = this.blockSoundName263(x, y, z, id, meta);
    let ev = toggleSoundEvent263(name, opening);
    if (!ev) ev = opening ? 'block.wooden_door.open' : 'block.wooden_door.close';
    return this.playSoundEvent263(ev, x + 0.5, y + 0.5, z + 0.5, 1, 0.9 + Math.random() * 0.1);
  }
  redstoneSoundAt263(x, y, z, id, meta, on, volume = 0.6) {
    const name = this.blockSoundName263(x, y, z, id, meta);
    const ev = redstoneClickEvent263(name, on);
    if (!ev) return null;
    return this.playSoundEvent263(ev, x + 0.5, y + 0.3, z + 0.5, volume, on ? 0.7 : 0.5);
  }
  // Real item-use sound at the player (or a block centre when x/y/z given).
  itemSound263(event, x, y, z, volume = 1, pitch = 1) {
    if (x === undefined) return this.playSoundEvent263(event, this.pos.x, this.pos.y, this.pos.z, volume, pitch);
    return this.playSoundEvent263(event, x, y, z, volume, pitch);
  }

  flushBlockChanges() {
    const b = this._bcBatch;
    this._bcBatch = null;
    if (!b || !b.size || !this.conn) return;
    for (const [k, a] of b) {
      const i = k.indexOf(',');
      const cx = +k.slice(0, i), cz = +k.slice(i + 1);
      const records = new Array(a.length >> 2);
      for (let j = 0, r = 0; j < a.length; j += 4, r++) {
        records[r] = { x: a[j], y: a[j + 1], z: a[j + 2], state: a[j + 3] };
      }
      this.conn.toClient({ name: 'multi_block_change', chunkX: cx, chunkZ: cz, records });
    }
  }

  async start(saved) {
    const g = this.game;
    const run = ++this.runId; // a later stop()/start() cancels this run
    g.disconnect(true);
    g.reset();
    g.connectAttempt = (g.connectAttempt || 0) + 1;
    g.serverAddress = { host: 'local', port: 0 };
    g.username = g.settings.username || 'Player';
    const conn = this.conn = new FakeConn();
    conn.on('control', (m) => { if (g.conn === conn) g.onControl(m); });
    conn.on('packet', (p) => { if (g.conn === conn) g.handlePacket(p); });
    conn.on('serverbound', (p) => this.onClientPacket(p));
    conn.on('close', () => { if (g.conn === conn) g.onConnectionClosed(); });
    g.conn = conn; // installed directly (no network)
    // Title warmup already created the mob manager and seeded it from the
    // save through loadSaved(); keep it on adoption so no pending mobs are lost.
    if (!(this._warmPrepared && this._warmPrepared.mobsReady && this.mobs)) this.mobs = new Mobs(this);
    // entity:hurt for mobs: the mob manager owns hurt(), so wrap it here rather
    // than change mobs.js. A hook never changes the damage.
    try {
      if (this.mobs && typeof this.mobs.hurt === 'function' && !this.mobs._mcjsHurtHooked) {
        this.mobs._mcjsHurtHooked = true;
        const origHurt = this.mobs.hurt.bind(this.mobs);
        this.mobs.hurt = (id, n, fx, fz, ...rest) => {
          let m = null;
          try { m = this.mobs.list && this.mobs.list.get ? this.mobs.list.get(id) : null; } catch {}
          try { emitModEvent('entity:hurt', { id, type: m ? m.type : null, amount: n, source: 'mob', x: m ? m.x : fx, y: m ? m.y : 0, z: m ? m.z : fz }); } catch {}
          return origHurt(id, n, fx, fz, ...rest);
        };
      }
    } catch {}
    // Start the sim/ids263/entity bridge first: loadSaved() and the first
    // inventory/save writes need the 26.3 data tables in the browser too.
    await this.initSimCore();
    this.loadSaved(saved);
    // Console API early: genStats()/genBench() must read while the spawn ring
    // streams, not only after the world is ready.
    this.installTestApi();
    // New worlds run the 26.3 generator; a save without the field keeps the
    // 1.8 generator (same seed, same biomes) and is never changed.
    this.generator = generatorForSave(saved);
    if (this.generator === '263') {
      const ok = await this.enableGen263();
      if (!ok) {
        this.generator = 'legacy';
        this.chat('§e26.3 generator unavailable (' + (this.gen263Error || 'load failed') + '); using the 1.8 generator');
      }
    }
    // Off-main-thread worldgen before streaming (best-effort: the sync
    // genChunk path remains when workers are unavailable). A 26.3 world uses
    // its own decoration worker; the 1.8 pool cannot speak 26.3.
    if (this.generator === '263') {
      const ok = await this.startGen263Worker();
      // ?genbench=2,4,8 runs the measured pool-width sweep once the world is
      // up and prints the table to the console and gen263Log.
      try {
        const sweep = new URL(location.href).searchParams.get('genbench');
        if (sweep) {
          (async () => {
            const rows = [];
            for (const n of sweep.split(',').map(Number).filter((x) => x > 0)) {
              const r = await this.genBench(n);
              rows.push(r);
            }
            this.genBenchRows = rows;
            for (const r of rows) {
              const line = '[genbench] workers=' + r.workers + ' chunks/s=' + r.chunksPerSec + ' cpu/chunk=' + r.cpuMsPerChunk + 'ms wall/chunk=' + r.wallMsPerChunk + 'ms terrain/chunk=' + (r.stage && r.stage.terrainMs) + 'ms (' + (r.stage && r.stage.terrainChunks) + ' chunks) features=' + (r.stage && r.stage.featuresMs) + 'ms' + (r.error ? ' ERROR ' + r.error : '');
              this.gen263Log.push(line);
              try { console.log(line); } catch {}
            }
          })().catch(() => {});
        }
      } catch {}
      if (!ok) {
        // Fail open: the synchronously generated chunk under the player is the
        // decorated one, so the world still shows ores and structures.
        this.exactSync = true;
        try { console.log('[gen263] no decoration worker: the chunk under the player is decorated on the main thread (dev: mcjsserver.decorateChunk(cx,cz))'); } catch {}
      }
    }
    else await this.startGenWorker();
    if (run !== this.runId) return; // stopped while workers booted
    // New 26.3 worlds re-resolve the spawn with the real 26.3 generator
    // (presets such as flat or debug have no legacy equivalent at the same y).
    if (!saved && this.generator === '263') this.spawn = this.gen.findSpawn();
    // Fill the spawn ring from the local spawn cache (if the seed matches and
    // the device has enough memory). Only missing chunks are added, so saved
    // chunks always win. Best effort: a miss/corrupt/low-memory cache is a
    // no-op and the normal stream path generates the chunks.
    if (this.generator === '263' && !this._spawnCacheLoaded) {
      this._spawnCacheLoaded = true;
      try { await this.loadSpawnCache(); } catch {}
    }
    // login flow (mirrors vanilla S01/S07 order enough for the client)
    conn.control({ type: 'login_success', uuid: 'local-player', username: g.username });
    g.handlePacket({ name: 'login', entityId: 1, gameMode: this.gameMode | (this.hardcore ? 8 : 0), dimension: this.dim, difficulty: this.difficulty, maxPlayers: 8, levelType: this.worldType, reducedDebugInfo: !!this.rules.reducedDebugInfo });
    this.borderInit();
    g.handlePacket({ name: 'spawn_position', location: { x: Math.floor(this.spawn.x), y: Math.floor(this.spawn.y), z: Math.floor(this.spawn.z) } });
    g.handlePacket({ name: 'update_time', age: this.age, time: this.time });
    if (this.raining) {
      g.handlePacket({ name: 'game_state_change', reason: 1, value: 0 });
      g.handlePacket({ name: 'game_state_change', reason: 7, value: 1 });
      if (this.thundering) g.handlePacket({ name: 'game_state_change', reason: 8, value: 1 });
    }
    g.handlePacket({ name: 'update_health', health: this.health, food: this.food, foodSaturation: this.sat });
    g.handlePacket({ name: 'abilities', flags: this.gameMode === 1 ? 15 : this.gameMode === 3 ? 7 : 0, flyingSpeed: 0.05, walkingSpeed: 0.1 });
   g.handlePacket({ name: 'experience', experienceBar: this.xpBar, level: this.xpLevel, totalExperience: this.xpTotal });
   this.syncInventory();
    this.scoreSendAll(); // reboot: client reset() wiped the sidebar, replay it
    this.statSendAll(); // same for the stats/achievement screens
    g.screens.open(new DownloadingTerrainScreen(g));
    // stream spawn chunks, then place the player. 26.3 keeps the blocking ring
    // at 3x3 (case + neighbours for resolveSpawn); the rest of the 5x5 spawn
    // area is pre-generated in the background and the tick stream fills the
    // render radius outward, nearest first.
    const spawnR = this.generator === '263' ? 1 : 4;
    // If a title-time pre-generation is still running, wait only for its 3x3
    // core (needed by resolveSpawn); the outer spawn ring keeps generating in
    // the background and sends its chunks as they land.
    if (this._warmPregenCorePromise) { try { await this._warmPregenCorePromise; } catch {} }
    if (run !== this.runId) return;
    // 26.3 asks for terrain+caves here: the decorated chunk costs ~2.4 s and
    // arrives through the normal fast->exact upgrade once the player is in.
    await this.streamAround(Math.floor(this.spawn.x / 16), Math.floor(this.spawn.z / 16), spawnR, this.generator === '263');
    if (run !== this.runId) return; // stopped mid-stream: do not resume as a live server
    // new world: pick a standable surface. Existing save: keep its stored
    // spawn, but re-resolve when the stored spot is not standable any more.
    if (!saved) this.resolveSpawn();
    else if (!saved.spawn || !this.standableAt(Math.floor(this.spawn.x), Math.floor(this.spawn.y), Math.floor(this.spawn.z))) this.resolveSpawn();
    if (!saved && this.generator === '263' && this.bonusChest) {
      try { this.placeBonusChest(); } catch {}
      this.bonusChest = false;
    }
    this.faceOpen();
    if (saved) {
      // reboot: resume at the saved spot + chunks (any dimension); the
      // spawn stream above is reused when the spot is nearby (no-op hits)
      const pcx = Math.floor(this.pos.x / 16), pcz = Math.floor(this.pos.z / 16);
      await this.streamAround(pcx, pcz, spawnR);
      if (run !== this.runId) return;
    } else {
      this.pos = { x: this.spawn.x, y: this.spawn.y + 0.2, z: this.spawn.z, yaw: this.spawnYaw || 0, pitch: 0, onGround: false };
    }
    g.handlePacket({ name: 'position', x: this.pos.x, y: this.pos.y, z: this.pos.z, yaw: this.pos.yaw, pitch: 0, flags: 0 });
    this.installTestApi();
    this.chat('§eWorld ready. Press E for inventory' + (this.gameMode === 0 ? ', punch trees, survive!' : ', fly with double-space!'));
    this.syncStreamR();
    if (this.dim === 1) this.ensureDragon(); // rebooting mid-fight restores it
    this.running = true;
    // Pre-generate the wider spawn area ahead of the player without blocking
    // login. Chunks arrive through the same worker pool and are sent when
    // ready; cached/stored chunks are sent immediately.
    if (this.generator === '263' && !this._spawnPregenStarted) {
      this._spawnPregenStarted = true;
      const prior = this._warmPregenPromise ? this._warmPregenPromise.catch(() => {}) : Promise.resolve();
      this._spawnPregenPromise = prior.then(() => this.running ? this.prewarmSpawn({ radius: 2 }) : null).catch(() => null);
    }
    // Ticked by Game.tick() (the client's fixed-step loop): one server tick per
    // client tick. A wall-clock interval here made the two simulations drift.
    this.timer = null;
    this.spawnCarts(); // reboot: re-emit persisted carts client-side
    this.spawnPaintings(); // reboot: re-emit persisted paintings client-side
    this.spawnFrames(); // reboot: re-emit persisted item frames client-side
    spawnBoats263(this); // item 3: persisted boats and chest boats
    spawnDisplays263(this); // item 3: display entities
    spawnClouds263(this); // item 3: area effect clouds
    loadLeashLinks263(this, this.leashLinks || []);
    spawnLeashKnots263(this); // item 3: fence leash knots and links
    this._leashSent = null; this.syncLeashLinks(false); // seed; restored mobs link as they stream in
    this.spawnStands(); // reboot: re-emit persisted armor stands client-side
    this.spawnArrows(); // reboot: re-emit persisted stuck arrows client-side
    this.spawnTNTs(); // reboot: primed TNT survives the save
    this.spawnDrops(); // reboot: ground items back on the floor
    this.spawnPearls(); // reboot: pearls in flight resume
    this.spawnOrbs(); // reboot: experience orbs back in the world
    this.sendSkulls(); // reboot: replay skull tile entities (render kind)
    this.sendBanners(); // reboot: replay banner tile entities (base + patterns)
    this.sendDecoratedPots(); // reboot: replay decorated pot faces
  }

  stop(save = true) {
    try { emitModEvent('player:leave', { name: this.game && this.game.username, entityId: -1 }); } catch {}
    this.running = false;
    this.runId++; // cancel any suspended start()/travelTo()
    try { this.stat('stat.leaveGame'); } catch {}
    if (this.timer) { clearInterval(this.timer); this.timer = null; }
    this.stopGenWorker();
    if (save) this.persist();
    this.mobs = null;
    if (this.conn) {
      const c = this.conn;
      this.conn = null;
      // detach before closing so the client's close handler ignores it
      // (no "connection lost" screen for a clean local quit)
      if (this.game.conn === c) this.game.conn = null;
      c.close();
    }
  }

  loadSaved(saved) {
    this.saveN = (saved && saved.saveN) || 0;
    if (!saved) {
      this.spawn = this.gen.findSpawn();
      // A 26.3 world places its bonus chest after the 26.3 generator is
      // enabled and the spawn is resolved (flat/debug presets can sit outside
      // the legacy 0..255 terrain window).
      const will263 = generatorForSave(saved) === '263';
      if (this.bonusChest && !will263) { try { this.placeBonusChest(); } catch {} this.bonusChest = false; }
      this._syncMeta();
      return;
    }
    if (typeof saved.name === 'string' && saved.name.length) this.meta.name = saved.name;
    this.time = saved.time ?? 1000;
    this.age = saved.age ?? 0;
    if (saved.hardcore !== undefined) this.hardcore = !!saved.hardcore;
    this.deadHardcore = !!saved.deadHardcore;
    // gameMode protocol ids 0..3 survive the round trip (old saves only held
    // 0/1; 2/3 came from /gamemode and are now restored as well).
    this.gameMode = saved.gameMode !== undefined ? gameModeId(saved.gameMode) : this.gameMode;
    if (this.hardcore) this.gameMode = 0;
    this.difficulty = saved.difficulty !== undefined ? clampDifficulty(saved.difficulty, 1) : this.difficulty;
    if (this.hardcore) this.difficulty = 3;
    if (saved.rules && typeof saved.rules === 'object') {
      const sr = sanitizeRules(saved.rules, this.rules);
      this.rules = { ...this.rules, ...sr.rules };
    }
    this.experiments = Array.isArray(saved.experiments) ? sanitizeStringList(saved.experiments, this.experiments || []) : (this.experiments || []);
    this.dataPacks = Array.isArray(saved.dataPacks) ? sanitizeStringList(saved.dataPacks, this.dataPacks || ['vanilla']) : (this.dataPacks || ['vanilla']);
    if (!this.dataPacks.includes('vanilla')) this.dataPacks.unshift('vanilla');
    if (saved.bonusChest !== undefined) this.bonusChestSetting = !!saved.bonusChest;
    this.bonusChest = false; // already existed on disk; never place a second chest
   if (saved.wb) {
     this.wb = { ...this.wb, ...saved.wb };
     // tickN restarts at 0 on a new server (queues are rebased the same way),
     // so a mid-transition border cannot resume from its old stamps: finish it.
     if (this.wb.durTicks) { this.wb.oldSize = this.wb.targetSize; this.wb.durTicks = 0; this.wb.startTick = 0; }
   }
    // cheats + structures persist per world (vanilla level.dat); LAN-open never does
    this.allowCheats = saved.allowCheats !== undefined ? !!saved.allowCheats : this.gameMode === 1;
    if (this.hardcore) this.allowCheats = false;
    if (saved.generateStructures !== undefined) this.generateStructures = saved.generateStructures !== false;
    // world type persists per world (vanilla WorldInfo terrainType); unknown
    // strings fall back to default, like the ctor
    if (typeof saved.worldType === 'string' && WORLD_TYPE_SET.has(saved.worldType)) this.worldType = saved.worldType;
    if (typeof saved.generatorOptions === 'string') this.generatorOptions = saved.generatorOptions;
    // the live generator was built in the ctor from meta — rebuild it when
    // the save disagrees (recreate path / old saves without a type)
    this.gen = createGenerator(this.seed, { structures: this.generateStructures, worldType: this.worldType, generatorOptions: this.generatorOptions });
    if (saved.score) {
      // scoreboard registry (global, top-level like rules/spawn)
      const sc = this.scoreInit();
      for (const o of saved.score.objectives || []) sc.objectives.set(o.name, { display: o.display, criteria: o.criteria });
      for (const [obj, player, val] of saved.score.scores || []) {
        if (!sc.scores.has(obj)) sc.scores.set(obj, new Map());
        sc.scores.get(obj).set(player, val);
      }
     sc.display = { list: null, sidebar: null, below: null, ...(saved.score.display || {}) };
      for (const t of saved.score.teams || []) sc.teams.set(t.name, { display: t.display, prefix: t.prefix || '', suffix: t.suffix || '', ff: t.ff ?? 1, nv: t.nv || 'always', color: t.color ?? -1, players: new Set(t.players || []), collisionRule: t.collisionRule || 'always', seeInvis: t.seeInvis ?? 1 });
    }
    if (saved.maps) {
      // map registry (global, top-level like score)
      this.mapInit();
      this.mapNext = saved.maps.next | 0;
      for (const e of saved.maps.list || []) {
        try {
          const raw = decodeBase64(e.data || '');
          const full = new Uint8Array(128 * 128);
          full.set(raw.subarray(0, 128 * 128));
          this.mapData.set(e.id, { scale: e.scale | 0, cx: e.cx | 0, cz: e.cz | 0, dim: e.dim | 0, colors: full, h: new Int16Array(128 * 128), ver: 1 });
        } catch {}
      }
    }
    this.raining = !!saved.raining; this.thundering = !!saved.thundering;
    this.rainT = saved.rainT | 0; this.thunderT = saved.thunderT | 0;
    this.spawn = saved.spawn || this.gen.findSpawn();
    // world generator: new worlds use the 26.3 generator; a save without the
    // field predates it and keeps the 1.8 generator (same seed, same biomes).
    this.generator = saved.generator === '263' ? '263' : 'legacy';
    const p = saved.player || {};
    this.pos = p.pos || { ...this.spawn, yaw: 0, pitch: 0, onGround: false };
    this.health = p.health ?? 20; this.food = p.food ?? 20; this.sat = p.sat ?? 5;
    this.exhaustion = p.exhaustion ?? 0; this.regenT = 0; this.starveT = 0;
    this._smeltXp = p.smeltXp || 0;
    // player effects: new saves carry `effects` ({duration, amplifier});
    // older saves carry `fx` ({t, amp}) and still load.
    this.effects = unpackEffects(p.effects || p.fx);
    this.xpBar = p.xpBar ?? 0; this.xpLevel = p.xpLevel ?? 0; this.xpTotal = p.xpTotal ?? 0;
    if (p.inv) {
      const v = p.inv;
      this.sinv.main = v.main || new Array(36).fill(null);
      this.sinv.armor = v.armor || new Array(4).fill(null);
      this.sinv.craft = v.craft || new Array(4).fill(null);
      this.sinv.cursor = v.cursor || null;
      this.game.heldSlot = p.held ?? 0;
    }
    // ender chest contents ride the player (vanilla InventoryEnderChest in
    // player NBT) — pad/truncate defensively for old saves
    this.enderInv = new Array(27).fill(null);
    if (Array.isArray(p.ender)) for (let i = 0; i < Math.min(27, p.ender.length); i++) this.enderInv[i] = p.ender[i];
    // statistics + unlocked achievements (vanilla player stats)
    this.stats = (p.stats && typeof p.stats === 'object') ? { ...p.stats } : {};
    this.achs = new Set(Array.isArray(p.achs) ? p.achs : []);
    this.visited = new Set(Array.isArray(p.visited) ? p.visited : []);
    if (saved.edits) for (const [k, arr] of Object.entries(saved.edits)) {
      // migrate pre-dimension keys ("cx,cz" -> "0:cx,cz"; the Nether/End
      // did not exist before dim-keyed chunks, so all of them are dim 0)
      const nk = k.includes(':') ? k : '0:' + k;
      const m = this.edits.get(nk) || new Map();
      for (const [x, y, z, s] of arr) m.set(x + ',' + y + ',' + z, s);
      this.edits.set(nk, m);
    }
    if (this._editsCache) this._editsCache.clear(); // loaded edits have no cached serializations yet
    // A save that carries region files restores its chunks now, so the world
    // the player left comes back without regenerating it. Old JSON saves have
    // no regions and keep loading exactly as before.
    let restored = 0;
    try { restored = this.restoreNbtChunks(saved); } catch { restored = 0; }
    this.restoredChunks = restored;
    // world data files (scoreboard, maps, advancements). Absent in old saves.
    try { this.applyWorldDat(saved.dat); } catch {}
    if (saved.datErrors) this.datErrors = saved.datErrors;
    this.saveFormat = (saved.levelDat || saved.regions) ? 2 : 1;
    if (saved.signs) this.signs = new Map(Object.entries(saved.signs));
    if (saved.pots) this.pots = new Map(Object.entries(saved.pots));
    if (saved.decoratedPots) this.decoratedPots = new Map(Object.entries(saved.decoratedPots).map(([k, v]) => [k, { decorations: normalizePotDecorations263(v && (v.decorations || v.sherds || v)) }]));
    if (saved.jukes) this.jukes = new Map(Object.entries(saved.jukes));
    if (saved.chests) this.chestLoot = new Map(Object.entries(saved.chests));
    if (saved.furnaces) this.furnaces = new Map(Object.entries(saved.furnaces).map(([k, f]) => [k, { ...f, kind: f.kind || 'furnace' }]));
    if (saved.campfires) this.campfires = new Map(Object.entries(saved.campfires));
    if (saved.hoppers) this.hoppers = new Map(Object.entries(saved.hoppers));
    if (saved.disp) this.disp = new Map(Object.entries(saved.disp));
    if (saved.brews) this.brews = new Map(Object.entries(saved.brews).map(([k, b]) => [k, this.normalizeBrew(b)]));
    if (saved.beacons) this.beacons = new Map(Object.entries(saved.beacons));
    if (saved.anvils) this.anvils = new Map(Object.entries(saved.anvils));
    if (saved.enchants) this.enchants = new Map(Object.entries(saved.enchants));
    if (saved.noteTune) this.noteTune = new Map(Object.entries(saved.noteTune));
    if (saved.cmdb) this.cmdb = new Map(Object.entries(saved.cmdb));
    if (saved.rsWeighted) this.rsWeighted = new Set(saved.rsWeighted);
    if (saved.rsSens) this.rsSens = new Set(saved.rsSens);
    if (saved.rsRails) this.rsRails = new Set(saved.rsRails);
    if (saved.rsDetect) this.rsDetect = new Set(saved.rsDetect);
    if (saved.rsHooks) this.rsHooks = new Set(saved.rsHooks);
    if (saved.rsNote) this.rsNote = new Set(saved.rsNote);
    if (saved.rsAnalog) this.rsAnalog = new Map(Object.entries(saved.rsAnalog).map(([k, v]) => [k, v]));
    if (saved.rsPow) this.rsPow = new Map(Object.entries(saved.rsPow).map(([k, v]) => [k, v]));
    if (saved.rsCompLvl) this.rsCompLvl = new Map(Object.entries(saved.rsCompLvl).map(([k, v]) => [k, v]));
    if (saved.rsTorchOut) this.rsTorchOut = new Set(saved.rsTorchOut);
    // self-heal registries from the edit log: edits are the complete record
    // of placed registry blocks (worldgen never emits them), so rebuild the
    // sets authoritatively instead of trusting only the persisted copies
    this.rsWeighted = new Set(); this.rsSens = new Set();
    this.rsRails = new Set(); this.rsHooks = new Set();
    this.rsDetect = new Set();
    if (this.edits) for (const m of this.edits.values()) for (const [kk, s2] of m) {
      const rid = s2 >> 4;
      if (rid === B.RAIL_POWER || rid === B.RAIL_ACTIV) this.rsRails.add(kk);
      else if (rid === B.RAIL_DETECT) this.rsDetect.add(kk);
      else if (rid === B.SENSOR || rid === B.SENSOR_INV) this.rsSens.add(kk);
      else if (rid === B.PLATE_GOLD || rid === B.PLATE_IRON) this.rsWeighted.add(kk);
      else if (rid === B.HOOK) this.rsHooks.add(kk);
      else if (rid === B.WHEAT || rid === B.CARROT || rid === B.POTATO ||
        rid === B.STEM_P || rid === B.STEM_M || rid === B.NETHERWART ||
        rid === B.COCOA || rid === B.REEDS || rid === B.CACTUS ||
        rid === B.FARMLAND || rid === B.SAPLING ||
        rid === B.LEAVES || rid === B.LEAVES2) {
        const [gx, gy, gz] = kk.split(',').map(Number);
        const speed = this.rules.randomTickSpeed | 0;
        if (speed > 0) {
          if (!this.rsGrow) this.rsGrow = new Map();
          this.rsGrow.set(kk, { x: gx, y: gy, z: gz, until: this.tickN + Math.max(1, Math.round(360 / speed)) });
        }
      }
    }
    if (!this.rsWeighted.size) this.rsWeighted = null;
    if (!this.rsSens.size) this.rsSens = null;
    if (!this.rsRails.size) this.rsRails = null;
    if (!this.rsDetect.size) this.rsDetect = null;
    if (!this.rsHooks.size) this.rsHooks = null;
    this._dimSwitch = true;
    this.dim = saved.dim ?? 0;
    this._dimSwitch = false;
    // A save made while in the Nether or End restores its chunks into that
    // dimension's map before the dim is set. Point the active store at the
    // resumed dimension so getChunk/saveChunks use the restored chunks.
    if (this.dimChunks) {
      if (!this.dimChunks.has(0)) this.dimChunks.set(0, this.chunks);
      let cur = this.dimChunks.get(this.dim);
      if (!cur) { cur = new Map(); this.dimChunks.set(this.dim, cur); }
      this.chunks = cur;
    }
    this.returnPos = saved.returnPos || null;
    // per-dimension sim states (new saves); old saves keep flat top-level
    // maps as dimension 0's state (migration handled here, once)
    this.dimState = {};
    if (saved.states) {
      for (const [d, s] of Object.entries(saved.states)) this.dimState[d] = this.unpackDimState(s);
      Object.assign(this, this.dimState[String(this.dim)] || {});
      // stuck arrows ride dimState (ids stable); rebuild the live shots map
      this.shots = new Map();
      for (const o of (this.arrows || [])) this.restoreArrow(o);
    } else {
      this.dimState['0'] = this.packDimState();
    }
    // persisted carts keep their entityIds (boot respawns them 1:1): the
    // runtime allocator must start past them, or mob/drop spawns would
    // reuse the ids and overwrite the carts client-side
    let maxEid = 1000;
    for (const d of Object.values(this.dimState)) {
      if (d && d.carts instanceof Map) for (const k of d.carts.keys()) if (k > maxEid) maxEid = k;
      if (d && d.boats instanceof Map) for (const k of d.boats.keys()) if (k > maxEid) maxEid = k;
      if (d && Array.isArray(d.arrows)) for (const o of d.arrows) if (o && o.id > maxEid) maxEid = o.id;
      if (d && Array.isArray(d.savedDrops)) for (const o of d.savedDrops) if (o && o.id > maxEid) maxEid = o.id;
      if (d && Array.isArray(d.savedPearls)) for (const o of d.savedPearls) if (o && o.id > maxEid) maxEid = o.id;
      if (d && Array.isArray(d.savedOrbs)) for (const o of d.savedOrbs) if (o && o.id > maxEid) maxEid = o.id;
    }
    this.nextEid = Math.max(this.nextEid, maxEid + 1);
    // saved mob lists per dim -> pending restore queues + live drops/pearls
    if (!this.mobs.savedMobs) this.mobs.savedMobs = new Map();
    for (const [d, st] of Object.entries(this.dimState)) {
      if (st && Array.isArray(st.savedMobs) && st.savedMobs.length) this.mobs.savedMobs.set(Number(d), st.savedMobs);
    }
    const cur = this.dimState[String(this.dim)] || {};
    this.savedMobs = cur.savedMobs || [];
    this.savedDrops = cur.savedDrops || [];
    this.savedPearls = cur.savedPearls || [];
    this.savedOrbs = cur.savedOrbs || [];
    this.drops = new Map((this.savedDrops || []).map((d) => [d.id, { x: d.x, y: d.y, z: d.z, vx: d.vx || 0, vy: d.vy || 0, vz: d.vz || 0, age: d.age || 0, item: { ...d.item } }]));
    this.pearls = new Map((this.savedPearls || []).map((a) => [a.id, { x: a.x, y: a.y, z: a.z, vx: a.vx || 0, vy: a.vy || 0, vz: a.vz || 0, age: a.age || 0 }]));
    this.orbs = new Map((this.savedOrbs || []).map((o) => [o.id, { x: o.x, y: o.y, z: o.z, vx: o.vx || 0, vy: o.vy || 0, vz: o.vz || 0, value: o.value || 1, age: o.age || 0, lx: o.x, ly: o.y, lz: o.z }]));
    if (this.sim && this.sim.ready) this.syncSimQueues();
    this._syncMeta();
  }

  // Keep the index/meta entry aligned with the live server after create, load
  // or a live edit. Only the world-settings fields are touched.
  _syncMeta() {
    if (!this.meta || typeof this.meta !== 'object') this.meta = {};
    const m = this.meta;
    m.gameMode = gameModeName(this.gameMode);
    m.difficulty = this.difficulty;
    m.hardcore = !!this.hardcore;
    m.allowCheats = !!this.allowCheats;
    m.generateStructures = this.generateStructures !== false;
    m.worldType = this.worldType || 'default';
    m.generatorOptions = this.generatorOptions || '';
    m.bonusChest = !!this.bonusChestSetting;
    m.experiments = Array.isArray(this.experiments) ? this.experiments.slice() : [];
    m.dataPacks = Array.isArray(this.dataPacks) ? this.dataPacks.slice() : ['vanilla'];
    if (this.rules) m.rules = { ...this.rules };
    return m;
  }

  // Live changes from Edit World: only settings the running server can apply
  // without regenerating chunks. Returns { ok, changed, errors, locked }.
  applyWorldOptions(opts = {}) {
    if (!this.meta || typeof this.meta !== 'object') this.meta = {};
    const changed = [], errors = [], locked = [];
    const o = (opts && typeof opts === 'object') ? opts : {};
    const has = (k) => Object.prototype.hasOwnProperty.call(o, k);
    const sameArr = (a, b) => Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => v === b[i]);
    const lockedKeys = ['seed', 'worldType', 'generatorOptions', 'generateStructures', 'bonusChest', 'experiments', 'dataPacks', 'hardcore'];
    for (const k of lockedKeys) {
      if (!has(k)) continue;
      let differs = false;
      if (k === 'seed') differs = String(o.seed) !== String(this.seed) && String(o.seed) !== String(this.meta.seed);
      else if (k === 'worldType') differs = o.worldType !== this.worldType;
      else if (k === 'generatorOptions') differs = String(o.generatorOptions ?? '') !== String(this.generatorOptions || '');
      else if (k === 'generateStructures') differs = !!o.generateStructures !== (this.generateStructures !== false);
      else if (k === 'bonusChest') differs = !!o.bonusChest !== !!this.bonusChestSetting;
      else if (k === 'experiments') differs = !sameArr(o.experiments, this.experiments || []);
      else if (k === 'dataPacks') differs = !sameArr(o.dataPacks, this.dataPacks || ['vanilla']);
      else if (k === 'hardcore') differs = !!o.hardcore !== !!this.hardcore;
      if (differs) locked.push(k);
    }
    if (has('name')) {
      const name = String(o.name ?? '').trim();
      if (!name) errors.push('world name cannot be empty');
      else if (name !== this.meta.name) { this.meta.name = name; changed.push('name'); }
    }
    if (has('difficulty')) {
      const d = Number(o.difficulty);
      if (!Number.isFinite(d) || Math.trunc(d) !== d || d < 0 || d > 3) errors.push('bad difficulty');
      else if (this.hardcore) {
        if (this.difficulty !== 3) { this.difficulty = 3; changed.push('difficulty'); }
      } else if (d !== this.difficulty) {
        this.difficulty = d;
        if (this.game) this.game.difficulty = d;
        if (d === 0 && this.mobs) { try { this.mobs.despawnHostiles(); } catch {} }
        changed.push('difficulty');
      }
    }
    if (has('allowCheats')) {
      const want = !!o.allowCheats;
      if (this.hardcore) {
        if (want) errors.push('Allow Cheats is locked in Hardcore');
        if (this.allowCheats !== false) { this.allowCheats = false; changed.push('allowCheats'); }
      } else if (want !== !!this.allowCheats) {
        this.allowCheats = want;
        changed.push('allowCheats');
      }
    }
    if (has('gameMode')) {
      let gm = gameModeId(o.gameMode);
      if (this.hardcore && gm !== 0) {
        errors.push('Hardcore game mode is locked to Survival');
        gm = 0;
      }
      if (gm !== this.gameMode) {
        this.gameMode = gm;
        if (this.game) {
          this.game.gameMode = gm;
          if (typeof this.game.applyGameMode === 'function') this.game.applyGameMode();
        }
        if (this.sinv && this.sinv.game && this.sinv.game.player) this.sinv.game.player.creative = gm === 1;
        try { this.send({ name: 'game_state_change', reason: 3, value: gm }); } catch {}
        try { this.send({ name: 'abilities', flags: gm === 1 ? 15 : gm === 3 ? 7 : 0, flyingSpeed: 0.05, walkingSpeed: 0.1 }); } catch {}
        changed.push('gameMode');
      }
    }
    const incomingRules = has('rules') ? o.rules : (has('gameRules') ? o.gameRules : null);
    if (incomingRules && typeof incomingRules === 'object') {
      if (!this.rules) this.rules = { ...GAME_RULE_DEFAULTS };
      const sr = sanitizeRules(incomingRules, this.rules);
      errors.push(...sr.errors);
      let rulesChanged = false;
      for (const k of Object.keys(incomingRules)) {
        if (!Object.prototype.hasOwnProperty.call(sr.rules, k)) continue;
        if (Object.prototype.hasOwnProperty.call(this.rules, k) && sr.rules[k] !== this.rules[k]) {
          this.rules[k] = sr.rules[k];
          rulesChanged = true;
        }
      }
      if (rulesChanged) changed.push('rules');
    }
    if (changed.length) {
      this._syncMeta();
      try { this.markDirty(); } catch {}
      if (this.running && this.kv && typeof this.persist === 'function') { try { this.persist(); } catch {} }
    }
    if (locked.length && !errors.length) errors.push('Cannot change after world creation: ' + locked.join(', '));
    return { ok: errors.length === 0, changed, errors, locked };
  }

  // Mobs to persist for one dimension: the live tick list when `src` is
  // this server (current dim), else the pending (unrestored) saved list
  // plus any live mobs that dim still holds in its dimState bag.
  listMobsForPack(src) {
    const dim = src === this ? this.dim : Number(src._dimKey || 0);
    const out = [];
    if (src === this && this.mobs) {
      for (const m of this.mobs.list.values()) out.push(packMobAI263(m, this.mobs.packMob(m)));
      // pending saved mobs whose chunks never streamed stay saved
      if (this.mobs.savedMobs) for (const o of (this.mobs.savedMobs.get(dim) || [])) out.push(o);
      return out;
    }
    return Array.isArray(src.savedMobs) ? src.savedMobs : [];
  }

  // Re-emit persisted ground items (boot + dimension travel), keeping ids.
  spawnDrops() {
    if (!this.drops) return;
    for (const [id, d] of this.drops) {
      const md = spawnMeta263('item', itemMetaValues263(d.item), d);
      this.send({ name: 'spawn_entity', entityId: id, type: 2, x: d.x, y: d.y, z: d.z, pitch: 0, yaw: 0, objectData: 1, velocity: { x: 0, y: 0, z: 0 }, name263: 'minecraft:item', metadata: md });
    }
  }

  // Re-emit pearls in flight (boot + travel), keeping ids + owner (us).
  spawnPearls() {
    if (!this.pearls) return;
    for (const [id, a] of this.pearls) {
      const st = simpleStack263(stackIdForMeta263(this, 'ender_pearl', 368), 'ender_pearl', 1, 0);
      const md = spawnMeta263('ender_pearl', { ...baseEntityValues263({}), DATA_ITEM_STACK: st }, a);
      this.send({ name: 'spawn_entity', entityId: id, type: 65, x: a.x, y: a.y, z: a.z, pitch: 0, yaw: 0, objectData: 0, velocity: { x: 0, y: 0, z: 0 }, name263: 'minecraft:ender_pearl', metadata: md });
    }
  }

  // Re-emit saved experience orbs (boot + travel), keeping ids + values.
  spawnOrbs() {
    if (!this.orbs) return;
    for (const [id, o] of this.orbs) {
      this.send({ name: 'spawn_entity_experience_orb', entityId: id, x: o.x, y: o.y, z: o.z, count: o.value, name263: 'minecraft:experience_orb', metadata: spawnMeta263('experience_orb', orbMetaValues263(o), o) });
    }
  }

  packDimState(src = this) {
    const m = (v) => v ? Object.fromEntries(v) : {};
    const s = (v) => v ? [...v] : [];
    return {
      hoppers: m(src.hoppers), furnaces: m(src.furnaces), campfires: m(src.campfires), disp: m(src.disp), brews: m(src.brews), beacons: m(src.beacons), conduits: src.conduits instanceof Map ? packConduits263({ conduits: src.conduits, tickN: this.tickN }) : (src.conduits || {}), anvils: m(src.anvils), enchants: m(src.enchants),
      signs: m(src.signs), chestLoot: m(src.chestLoot), noteTune: m(src.noteTune), cmdb: m(src.cmdb),
      rsWeighted: s(src.rsWeighted), rsSens: s(src.rsSens), rsRails: s(src.rsRails),
      rsHooks: s(src.rsHooks), rsNote: s(src.rsNote),
      rsAnalog: m(src.rsAnalog), rsPow: m(src.rsPow), rsCompLvl: m(src.rsCompLvl),
      rsTorchOut: s(src.rsTorchOut),
      rsQueue: this.packQueue(src.rsQueue), rsObsQ: this.packQueue(src.rsObsQ),
      rsTorchQ: this.packQueue(src.rsTorchQ), rsLampQ: this.packQueue(src.rsLampQ),
      rsButtons: this.packQueue(src.rsButtons),
      rsTorchTog: src.rsTorchTog ? [...src.rsTorchTog].map(([k, a]) => [k, a.map((t) => Math.max(0, this.tickN - t))]) : [],
      tnts: src.tnts ? [...src.tnts.entries()].map(([id, t]) => ({ id, x: t.x, y: t.y, z: t.z, fuse: t.fuse })) : [],
      eggHatch: m(src.eggHatch),
      rsFluid: m(src.rsFluid), rsFire: m(src.rsFire), rsGrow: m(src.rsGrow),
      carts: src.carts instanceof Map ? packCarts263({ carts: src.carts }) : (Array.isArray(src.carts) ? src.carts : []),
      boats: (() => {
        if (!(src.boats instanceof Map)) return Array.isArray(src.boats) ? src.boats : [];
        const rows = packBoats263({ boats: src.boats });
        for (const row of rows) {
          const b = src.boats.get(row.id);
          if (b && b.leashHolder) row.leashHolder = { ...b.leashHolder };
        }
        return rows;
      })(),
      displays: src.displays instanceof Map ? packDisplays263({ displays: src.displays }) : (Array.isArray(src.displays) ? src.displays : []),
      leashKnots: src.leashKnots instanceof Map ? packLeashKnots263({ leashKnots: src.leashKnots }) : (Array.isArray(src.leashKnots) ? src.leashKnots : []),
      leashLinks: src === this ? packLeashLinks263(this) : (Array.isArray(src.leashLinks) ? src.leashLinks : []),
      clouds: src.lingered instanceof Map ? packClouds263({ lingered: src.lingered }) : (Array.isArray(src.lingered) ? src.lingered : []),
      rsDetect: s(src.rsDetect),
      skulls: m(src.skulls),
      banners: m(src.banners),
      decoratedPots: m(src.decoratedPots),
      shulkers: m(src.shulkers),
      crystals: (src.crystals || []).map((c) => ({ x: c.x, y: c.y, z: c.z, alive: !!c.alive, eid: null })),
      paintings: packPaintings263(src),
      frames: packFrames263(src),
      stands: (src.stands || []).map((st) => ({ x: st.x, y: st.y, z: st.z, yaw: st.yaw || 0, gear: (st.gear || []).map((g) => (g ? { ...g } : null)), name: st.name || null })),
      arrows: (src.shots ? [...src.shots].filter(([, a]) => a && a.stuck).map(([id, a]) => this.packArrow(id, a)) : []),
      dragonKilled: !!src.dragonKilled,
      // Chunk entity lists (vanilla): live mobs of this dim + saved mobs
      // whose chunks never streamed this boot, ground items, pearl flight.
      mobs: this.listMobsForPack(src),
      drops: src.drops ? [...src.drops.entries()].map(([id, d]) => ({ id, x: d.x, y: d.y, z: d.z, vx: d.vx, vy: d.vy, vz: d.vz, age: d.age, item: { ...d.item } })) : [],
      pearls: src.pearls ? [...src.pearls.entries()].map(([id, a]) => ({ id, x: a.x, y: a.y, z: a.z, vx: a.vx, vy: a.vy, vz: a.vz, age: a.age })) : [],
      orbs: src.orbs ? [...src.orbs.entries()].map(([id, o]) => ({ id, x: o.x, y: o.y, z: o.z, vx: o.vx, vy: o.vy, vz: o.vz, value: o.value, age: o.age })) : [],
    };
  }

  // Redstone tick queues: pack keeps every field and stores the remaining
  // delay, so a repeater, observer, torch, lamp or held button resumes the
  // exact part of its cycle after a save and reload.
  packQueue(q) {
    if (!q || !q.size) return null;
    const o = {};
    for (const [k, v] of q) o[k] = { ...v, until: undefined, d: Math.max(1, (v.until | 0) - (this.tickN | 0)) };
    for (const k of Object.keys(o)) delete o[k].until;
    return o;
  }

  unpackQueue(o) {
    if (!o || !Object.keys(o).length) return null;
    const map = new Map();
    for (const [k, v] of Object.entries(o)) {
      const { d, ...rest } = v;
      map.set(k, { ...rest, until: (this.tickN | 0) + Math.max(1, d | 0) });
    }
    return map;
  }

  glowTick() {
    if (!this.glowQ || !this.glowQ.size) return;
    for (const [id, until] of this.glowQ) {
      if (this.tickN < until) continue;
      this.glowQ.delete(id);
      this.send({ name: 'remove_entity_effect', entityId: id, effectId: EFFECT_GLOWING });
    }
    if (!this.glowQ.size) this.glowQ = null;
  }

  spawnTNTs() {
    // (re)emit primed TNT of the current dimension after a boot or a swap
    if (!this.tnts) return;
    for (const [eid, t] of this.tnts) {
      if (eid >= (this.nextEid || 0)) this.nextEid = eid + 1;
      const md = spawnMeta263('tnt', tntMetaValues263(t), t);
      this.send({ name: 'spawn_entity', entityId: eid, type: 50, x: t.x, y: t.y, z: t.z, pitch: 0, yaw: 0, objectData: 1, velocity: { x: 0, y: 0, z: 0 }, name263: 'minecraft:tnt', metadata: md });
    }
  }

  // Schedule clocks (tickN) restart at 0 every boot, so persisted `until`
  // stamps from the saving session would freeze their queues until tickN
  // catches up. Rebase to just after boot instead (same convention as the
  // load-path rsGrow rebuild below).
  rebaseQueue(o, delay) {
    if (!o || !Object.keys(o).length) return null;
    const map = new Map();
    for (const [k, q] of Object.entries(o)) map.set(k, { x: q.x, y: q.y, z: q.z, until: delay });
    return map;
  }

  unpackDimState(s) {
    const m = (o) => new Map(Object.entries(o || {}));
    const t = (a) => (a && a.length ? new Set(a) : null);
    const tmp = { tickN: this.tickN };
    return {
      hoppers: m(s.hoppers), furnaces: m(s.furnaces), campfires: m(s.campfires), disp: m(s.disp), brews: new Map(Object.entries(s.brews || {}).map(([k, b]) => [k, this.normalizeBrew(b)])), beacons: m(s.beacons), conduits: (() => { const cm = loadConduits263(tmp, s.conduits && typeof s.conduits === 'object' && !(s.conduits instanceof Map) ? s.conduits : (s.conduits instanceof Map ? Object.fromEntries(s.conduits) : {})); return cm.size ? cm : null; })(), anvils: m(s.anvils), enchants: m(s.enchants),
      signs: m(s.signs), chestLoot: m(s.chestLoot), noteTune: m(s.noteTune), cmdb: m(s.cmdb),
      rsWeighted: t(s.rsWeighted), rsSens: t(s.rsSens), rsRails: t(s.rsRails),
      rsHooks: t(s.rsHooks), rsNote: t(s.rsNote),
      rsAnalog: m(s.rsAnalog), rsPow: m(s.rsPow), rsCompLvl: m(s.rsCompLvl),
      rsTorchOut: t(s.rsTorchOut),
      rsQueue: this.unpackQueue(s.rsQueue), rsObsQ: this.unpackQueue(s.rsObsQ),
      rsTorchQ: this.unpackQueue(s.rsTorchQ), rsLampQ: this.unpackQueue(s.rsLampQ),
      rsButtons: this.unpackQueue(s.rsButtons),
      rsTorchTog: (s.rsTorchTog && s.rsTorchTog.length) ? new Map(s.rsTorchTog.map(([k, a]) => [k, (a || []).map((d) => this.tickN - (d | 0))])) : null,
      tnts: new Map((s.tnts || []).map((q) => [q.id, { id: q.id, eid: q.id, x: q.x, y: q.y, z: q.z, fuse: q.fuse | 0 }])),
      eggHatch: m(s.eggHatch),
      rsFluid: this.rebaseQueue(s.rsFluid, 5),
      carts: loadCarts263(tmp, s.carts || []),
      boats: (() => {
        const map = loadBoats263(tmp, s.boats || []);
        this.applyBoatLeashRows({ boats: map }, s.boats || []);
        return map;
      })(),
      displays: loadDisplays263(this, s.displays || []),
      leashKnots: loadLeashKnots263(tmp, s.leashKnots || []),
      leashLinks: Array.isArray(s.leashLinks) ? s.leashLinks : [],
      lingered: loadClouds263(tmp, s.clouds || s.lingered || []),
      rsDetect: t(s.rsDetect),
      skulls: (s.skulls && Object.keys(s.skulls).length) ? m(s.skulls) : null,
      banners: m(s.banners),
      decoratedPots: m(s.decoratedPots),
      shulkers: m(s.shulkers),
      rsFire: this.rebaseQueue(s.rsFire, 30),
      rsGrow: this.rebaseQueue(s.rsGrow, 120),
      crystals: (s.crystals || []).map((c) => ({ x: c.x, y: c.y, z: c.z, alive: !!c.alive, eid: null })),
      paintings: loadPaintings263(tmp, s.paintings || []),
      frames: loadFrames263(tmp, s.frames || []),
      stands: (s.stands || []).map((st) => ({ x: st.x, y: st.y, z: st.z, yaw: st.yaw || 0, vy: 0, gear: [0, 1, 2, 3, 4].map((i) => (st.gear && st.gear[i] ? { ...st.gear[i] } : null)), name: st.name || null, eid: null })),
      arrows: (s.arrows || []).map((o) => this.packArrow(o.id, o)),
      dragonKilled: !!s.dragonKilled,
      savedMobs: Array.isArray(s.mobs) ? s.mobs : [],
      savedDrops: Array.isArray(s.drops) ? s.drops : [],
      savedPearls: Array.isArray(s.pearls) ? s.pearls : [],
      savedOrbs: Array.isArray(s.orbs) ? s.orbs : [],
    };
  }

  // ---- real save files -----------------------------------------------------
  // Everything the old browser-JSON save held, in one object. persist() adds
  // the NBT side (level.dat + region files); export uses the same snapshot.
  buildSaveData() {
    this.saveN = (this.saveN || 0) + 1; // monotonic: detects clobbers/rollbacks
    this.mapInit();
    const mapList = [];
    for (const [id, m] of this.mapData) mapList.push({ id, scale: m.scale, cx: m.cx, cz: m.cz, dim: m.dim, data: mapB64(m.colors) });
    const edits = {};
    for (const [k, m] of this.edits) {
      let arr = this._editsCache ? this._editsCache.get(k) : undefined;
      if (arr === undefined) {
        arr = [];
        for (const [kk, s] of m) { const [x, y, z] = kk.split(',').map(Number); arr.push([x, y, z, s]); }
        if (this._editsCache) this._editsCache.set(k, arr);
      }
      if (arr.length) edits[k] = arr;
    }
    const data = {
      name: this.meta.name, seed: this.seed, gameMode: this.gameMode, difficulty: this.difficulty,
      allowCheats: !!this.allowCheats, // world data; lanOpen stays transient
      generateStructures: this.generateStructures !== false,
      worldType: this.worldType, generatorOptions: this.generatorOptions || '',
      bonusChest: !!this.bonusChestSetting,
      experiments: Array.isArray(this.experiments) ? this.experiments.slice() : [],
      dataPacks: Array.isArray(this.dataPacks) ? this.dataPacks.slice() : ['vanilla'],
      time: Math.floor(this.time), age: Math.floor(this.age), spawn: this.spawn,
      generator: this.generator || 'legacy',
      dim: this.dim, returnPos: this.returnPos, saveN: this.saveN, savedAt: Date.now(),
     rules: { ...this.rules }, wb: { ...this.wb },
     score: this.score ? {
       objectives: [...this.score.objectives.entries()].map(([name, o]) => ({ name, display: o.display, criteria: o.criteria })),
       scores: [...this.score.scores.entries()].flatMap(([obj, m]) => [...m.entries()].map(([player, val]) => [obj, player, val])),
       display: { ...this.score.display },
        teams: [...this.score.teams.entries()].map(([name, t]) => ({ name, display: t.display, prefix: t.prefix, suffix: t.suffix, ff: t.ff, nv: t.nv, color: t.color, players: [...t.players], collisionRule: t.collisionRule || 'always', seeInvis: t.seeInvis ?? 1 })),
     } : null,
      hardcore: !!this.hardcore, deadHardcore: !!this.deadHardcore,
      raining: !!this.raining, thundering: !!this.thundering,
      rainT: this.rainT | 0, thunderT: this.thunderT | 0,
      states: Object.fromEntries(Object.entries({ ...this.dimState, [String(this.dim)]: this })
        .map(([d, s]) => { if (s && typeof s === 'object' && s._dimKey === undefined) s._dimKey = Number(d); return [d, this.packDimState(s)]; })),
      player: {
        pos: this.pos, health: this.health, food: this.food, sat: this.sat, exhaustion: this.exhaustion || 0, smeltXp: this._smeltXp || 0,
        fx: packEffects(this.effects) || {}, // legacy key name kept for old loaders
        effects: packEffects(this.effects) || {},
        xpBar: this.xpBar, xpLevel: this.xpLevel, xpTotal: this.xpTotal, held: this.game.heldSlot,
        inv: { main: this.sinv.main, armor: this.sinv.armor, craft: this.sinv.craft, cursor: this.sinv.cursor },
        ender: this.enderInv || new Array(27).fill(null),
        stats: { ...(this.stats || {}) },
        achs: [...(this.achs || [])],
        visited: [...(this.visited || [])],
      },
      edits, signs: Object.fromEntries(this.signs), chests: Object.fromEntries(this.chestLoot),
      pots: this.pots ? Object.fromEntries(this.pots) : {},
      decoratedPots: this.decoratedPots ? Object.fromEntries(this.decoratedPots) : {},
      jukes: this.jukes ? Object.fromEntries(this.jukes) : {},
      furnaces: this.furnaces ? Object.fromEntries([...this.furnaces.entries()].map(([k, f]) => [k, { slots: f.slots, burn: f.burn, burnMax: f.burnMax, cook: f.cook, kind: f.kind || 'furnace' }])) : {},
      campfires: this.campfires ? Object.fromEntries([...this.campfires.entries()].map(([k, c]) => [k, { slots: c.slots, cook: c.cook }])) : {},
      hoppers: this.hoppers ? Object.fromEntries(this.hoppers) : {},
      disp: this.disp ? Object.fromEntries(this.disp) : {},
      brews: this.brews ? Object.fromEntries(this.brews) : {},
      beacons: this.beacons ? Object.fromEntries(this.beacons) : {},
      anvils: this.anvils ? Object.fromEntries(this.anvils) : {},
      enchants: this.enchants ? Object.fromEntries(this.enchants) : {},
      noteTune: this.noteTune ? Object.fromEntries(this.noteTune) : {},
      cmdb: this.cmdb ? Object.fromEntries(this.cmdb) : {},
      // redstone runtime registries (rebuilt live by setBlock; persisted so a
      // reload keeps sensors/rails/hooks/analog levels correct)
      rsWeighted: this.rsWeighted ? [...this.rsWeighted] : [],
      rsSens: this.rsSens ? [...this.rsSens] : [],
      rsRails: this.rsRails ? [...this.rsRails] : [],
      rsHooks: this.rsHooks ? [...this.rsHooks] : [],
      rsNote: this.rsNote ? [...this.rsNote] : [],
      rsAnalog: this.rsAnalog ? Object.fromEntries(this.rsAnalog) : {},
      rsPow: this.rsPow ? Object.fromEntries(this.rsPow) : {},
      rsCompLvl: this.rsCompLvl ? Object.fromEntries(this.rsCompLvl) : {},
      rsTorchOut: this.rsTorchOut ? [...this.rsTorchOut] : [],
    };
    data.maps = { next: this.mapNext, list: mapList };
    return data;
  }

  // Map a legacy 1.8 surface biome column into 26.3 biome ids (used only when
  // an old-shaped producer feeds a 26.3 world).
  legacyBiomeSurface263(surface, dimNum) {
    const fallback = dimNum === -1 ? 35 : dimNum === 1 ? 58 : 41;
    const out = new Uint8Array(256);
    if (!surface || surface.length < 256) { out.fill(fallback); return out; }
    if (!getBiome263(0) && this.biomes263) { try { initBiomes263(this.biomes263); } catch {} }
    const b18 = this.gen263Biomes18 || (this.game && this.game.assets && this.game.assets.data && this.game.assets.data.biomes);
    if (!b18 || !getBiome263(0)) { out.fill(fallback); return out; }
    if (!this._biome18to263) {
      const inv = new Map();
      const fn = buildBiomeMap(b18, this.biomes263);
      for (let id = 0; id < 67; id++) { const l = fn(id); if (!inv.has(l)) inv.set(l, id); }
      this._biome18to263 = inv;
    }
    for (let i = 0; i < 256; i++) out[i] = this._biome18to263.get(surface[i] | 0) ?? fallback;
    return out;
  }

  // Dirty chunk tracking: every chunk a block edit touched is written to the
  // region files on save, wherever it is. Loaded-but-untouched chunks are
  // regenerated from the seed and do not need disk space.
  markChunkDirty(key) {
    if (!this.dirtyChunks) this.dirtyChunks = new Set();
    this.dirtyChunks.add(key);
  }

  chunkRecord(c) {
    const d = c.d | 0;
    const minY = Number.isFinite(c.minY) ? c.minY : ((d === -1 || d === 1) ? 0 : -64);
    const height = Number.isFinite(c.height) ? c.height : ((d === -1 || d === 1) ? 256 : 384);
    if (c.sections263 || c.stateFormat === 'mc263') {
      const biomes263 = c.biomes263 || expandSurfaceBiomes263(c.biomes, d === 0 ? 41 : (d === -1 ? 35 : 58));
      return {
        cx: c.x, cz: c.z, dim: d,
        sections263: c.sections263, biomes: c.biomes, biomes263,
        minY, height, stateFormat: 'mc263',
        inhabitedTime: c.inhabited || 0,
        structures: c.structures || { starts: {}, References: {} },
      };
    }
    return { cx: c.x, cz: c.z, dim: d, sections: c.secs, biomes: c.biomes, inhabitedTime: c.inhabited || 0, structures: c.structures || { starts: {}, References: {} } };
  }

  // Chunks to write on save: every modified chunk. A dirty chunk that was
  // unloaded meanwhile is rebuilt from the seed and its edits, so a region file
  // never loses a change the player made far from where they stand now.
  // An unloaded but modified chunk keeps its blocks in memory (capped), so a
  // save does not have to regenerate it.
  rememberEvicted(key, chunk) {
    if (!this.dirtyChunks || !this.dirtyChunks.has(key)) return;
    if (!this.evictedChunks) this.evictedChunks = new Map();
    this.evictedChunks.set(key, chunk);
    while (this.evictedChunks.size > 64) {
      const first = this.evictedChunks.keys().next().value;
      this.evictedChunks.delete(first);
    }
  }

  saveChunks() {
    const out = [];
    const seen = new Set();
    // every loaded chunk of a dimension the player is not in (a Nether chest
    // must reach DIM-1 even when the player is back in the overworld)
    for (const [dim, map] of this.dimChunks || []) {
      if (dim === this.dim) continue;
      for (const [k, c] of map) { seen.add(k); out.push(this.chunkRecord(c)); }
    }
    if (!this.dirtyChunks) return out;
    let rebuilt = 0;
    for (const k of this.dirtyChunks) {
      if (seen.has(k)) continue;
      const c = this.chunks.get(k) || (this.evictedChunks && this.evictedChunks.get(k));
      if (c) { out.push(this.chunkRecord(c)); continue; }
      // last resort: regenerate from the seed and overlay the edits
      if (rebuilt >= 4) continue;
      const rec = this.rebuildEditedChunk(k);
      if (rec) { out.push(rec); rebuilt++; }
    }
    return out;
  }

  rebuildEditedChunk(key) {
    const m = /^(\d+):(-?\d+),(-?\d+)$/.exec(String(key));
    if (!m || !this.gen) return null;
    const dim = Number(m[1]), cx = Number(m[2]), cz = Number(m[3]);
    const edits = this.edits.get(key);
    if (!edits || !edits.size) return null; // nothing to restore: it regenerates
    let gen = this.gen;
    if (this.generator === '263' && (dim === -1 || dim === 1)) {
      try { gen = this.genFor(dim) || this.gen; } catch { gen = this.gen; }
    }
    let g = null;
    try {
      if (dim === 0) g = this.gen.genChunkExact ? this.gen.genChunkExact(cx, cz) : this.gen.genChunk(cx, cz);
      else g = gen && gen.genChunk ? gen.genChunk(cx, cz) : null;
    } catch { return null; }
    if (!g) return null;
    const isNative = g.sections263 || g.stateFormat === 'mc263';
    if (!isNative && !g.sections) return null;
    const tmp = isNative
      ? { sections263: g.sections263, secs: null, biomes: g.biomes, biomes263: g.biomes263, x: cx, z: cz, d: dim, minY: g.minY, height: g.height, stateFormat: 'mc263' }
      : { secs: g.sections, biomes: g.biomes, x: cx, z: cz, d: dim };
    for (const [kk, state] of edits) {
      const [x, y, z] = kk.split(',').map(Number);
      if ((state & NATIVE_EDIT_FLAG) && isNative) this.rawSet263(tmp, x, y, z, state & ~NATIVE_EDIT_FLAG);
      else this.rawSet(tmp, x, y, z, state);
    }
    if (isNative) {
      const rec = { cx, cz, dim, sections263: tmp.sections263, biomes: tmp.biomes, structures: g.structures || { starts: {}, References: {} } };
      if (tmp.biomes263) rec.biomes263 = tmp.biomes263;
      rec.minY = Number.isFinite(g.minY) ? g.minY : ((dim === -1 || dim === 1) ? 0 : -64);
      rec.height = Number.isFinite(g.height) ? g.height : ((dim === -1 || dim === 1) ? 256 : 384);
      rec.stateFormat = 'mc263';
      return rec;
    }
    return { cx, cz, dim, sections: tmp.secs, biomes: tmp.biomes, structures: g.structures || { starts: {}, References: {} } };
  }

  // Chunks to write on export: everything the world has stored.
  allChunks() {
    const out = [];
    for (const [, c] of this.chunks) out.push(this.chunkRecord(c));
    for (const [dim, map] of this.dimChunks || []) {
      if (dim === this.dim) continue;
      for (const [, c] of map) out.push(this.chunkRecord(c));
    }
    return out;
  }

  // Does a chunk hold a container or a placed shulker box? Such a chunk is
  // never thrown away while its dimension is not loaded.
  chunkHasContainers(cx, cz) {
    const here = (k) => { const [x, , z] = k.split(',').map(Number); return (Math.floor(x) >> 4) === cx && (Math.floor(z) >> 4) === cz; };
    for (const m of [this.signs, this.chestLoot, this.furnaces, this.campfires, this.hoppers, this.disp, this.brews, this.beacons, this.shulkers, this.anvils, this.enchants]) {
      if (!m) continue;
      for (const k of m.keys()) if (here(String(k))) return true;
    }
    return false;
  }

  // Name for a block id in a region palette. The shared registry carries the
  // 26.3-only ids (copper 340/341); the server's asset table may stop at 337,
  // so both are consulted before falling back.
  saveCtx() {
    return {
      nameForId: (id) => (regBlocks && regBlocks[id] && regBlocks[id].name)
        || (this.blockRow(id) && this.blockRow(id).name)
        || 'stone',
      itemName: (id) => this.itemNameOf(id),
      itemId: (name) => this.itemIdOf(name),
      worldBorder: this.borderInfo ? this.borderInfo() : undefined,
      extras: (chunk) => this.chunkExtras(chunk),
      // real per-state flags for the heightmaps (does it block motion, is it
      // a fluid) straight from the block table, not from its name
      blockFlags: (id) => {
        const b = this.blockRow(id) || {};
        const fluid = b.material === 'water' || b.material === 'lava' || b.name === 'water' || b.name === 'lava' || b.name === 'flowing_water' || b.name === 'flowing_lava';
        const box = b.boundingBox;
        return { motion: fluid || (box !== undefined && box !== 'empty' && box !== 'none'), fluid };
      },
      waterloggedAt: (x, y, z) => !!(this.waterlogged && this.waterlogged.has(this.dim + ':' + x + ',' + y + ',' + z)),
    };
  }

  itemNameOf(id, damage = 0) {
    if (!this._itemNameById) {
      this._itemNameById = new Map();
      for (const it of this.itemsData || []) if (it && it.id !== undefined) this._itemNameById.set(it.id, it.name);
    }
    const n = this._itemNameById.get(id);
    if (!n) return null;
    if (isIds263Ready()) {
      try {
        const mapped = itemName263(id | 0, damage | 0);
        if (mapped) return mapped;
      } catch {}
    }
    if (RENAME[n]) return 'minecraft:' + RENAME[n];
    return 'minecraft:' + n;
  }

  // One inventory item as vanilla item NBT. `slot` omitted for entity items.
  // The whole stack rides through (enchants, name, lore, potion, book, shulker,
  // firework, attribute modifiers); see world/itemnbt.js.
  itemTag(item, slot) {
    if (!item) return null;
    const dmg = item.damage || 0;
    return itemToNbt(item, { slot, nameForId: (id) => this.itemNameOf(id, dmg), idForName: (n) => this.itemIdOf(n) });
  }

  // Vanilla item compound -> this engine's stack (inverse of itemTag).
  itemFromTag(tag) {
    if (!tag) return null;
    try {
      const it = itemFromNbt(tag, { idForName: (n) => this.itemIdOf(n) });
      if (!it) return null;
      // A 26.3 metadata variant name (red_wool, spruce_planks, ...) carries
      // its legacy damage when the tag has no explicit Damage field.
      if (!it.nbt || it.nbt.Damage === undefined) {
        this.itemIdOf('minecraft:stone'); // ensure the reverse maps are built
        const raw = tag && typeof tag.id === 'string' ? tag.id : null;
        const meta = raw && this._itemMetaByName ? this._itemMetaByName.get(raw) : undefined;
        if (meta !== undefined) it.damage = meta | 0;
      }
      return this.normalizeItem263(it);
    } catch { return null; }
  }

  // 'minecraft:oak_planks' -> engine item id, using the same rename table as
  // itemNameOf so a stack never loses its id in a save.
  itemIdOf(name) {
    if (!this._idByItemName) {
      this._itemMetaByName = new Map();
      this._idByItemName = new Map();
      for (const it of this.itemsData || []) {
        if (!it || it.id === undefined) continue;
        const n = this.itemNameOf(it.id);
        if (n && !this._idByItemName.has(n)) this._idByItemName.set(n, it.id);
        // Also accept every canonical 26.3 damage-variant name (acacia_log,
        // red_wool, ...) so itemTag/itemFromTag round-trips metadata stacks.
        if (isIds263Ready()) {
          try {
            if (!this._itemMetaByName) this._itemMetaByName = new Map();
            for (let d = 0; d < 16; d++) {
              const n263 = itemName263(it.id | 0, d);
              if (!n263) continue;
              if (!this._idByItemName.has(n263)) this._idByItemName.set(n263, it.id);
              if (!this._itemMetaByName.has(n263)) this._itemMetaByName.set(n263, d);
            }
          } catch {}
        }
      }
    }
    const v = this._idByItemName.get(String(name));
    return v === undefined ? null : v;
  }

  // Vanilla 26.3 entity id for a legacy mob/object type id.
  entityName(type) {
    if (isIds263Ready()) {
      try { const n = entityName263(type | 0); if (n) return n; } catch {}
    }
    const M = {
      50: 'creeper', 51: 'skeleton', 52: 'spider', 53: 'giant', 54: 'zombie', 55: 'slime', 56: 'ghast',
      57: 'zombified_piglin', 58: 'enderman', 59: 'cave_spider', 60: 'silverfish', 61: 'blaze',
      62: 'magma_cube', 63: 'ender_dragon', 64: 'wither', 65: 'bat', 66: 'witch', 67: 'endermite',
      68: 'guardian', 69: 'shulker', 90: 'pig', 91: 'sheep', 92: 'cow', 93: 'chicken', 94: 'squid', 95: 'wolf',
      96: 'mooshroom', 97: 'snow_golem', 98: 'ocelot', 99: 'iron_golem', 100: 'horse', 101: 'rabbit',
      102: 'turtle', 103: 'drowned', 104: 'phantom', 105: 'cod', 106: 'salmon', 107: 'pufferfish',
      108: 'tropical_fish', 109: 'dolphin', 110: 'husk', 111: 'stray', 112: 'polar_bear',
      113: 'vindicator', 114: 'evoker', 115: 'vex', 116: 'llama', 117: 'parrot', 118: 'zombie_horse',
      119: 'donkey', 120: 'villager',
      121: 'allay', 122: 'armadillo', 123: 'axolotl', 124: 'bee', 125: 'bogged',
      126: 'breeze', 127: 'camel', 128: 'camel_husk', 129: 'cat', 130: 'copper_golem',
      131: 'creaking', 132: 'elder_guardian', 133: 'fox', 134: 'frog', 135: 'happy_ghast',
      136: 'glow_squid', 137: 'goat', 138: 'hoglin', 139: 'illusioner', 140: 'mule',
      141: 'nautilus', 142: 'panda', 143: 'parched', 144: 'piglin', 145: 'piglin_brute',
      146: 'pillager', 147: 'ravager', 148: 'skeleton_horse', 149: 'sniffer', 150: 'strider',
      151: 'sulfur_cube', 152: 'tadpole', 153: 'trader_llama', 154: 'wandering_trader',
      155: 'warden', 156: 'wither_skeleton', 157: 'zoglin', 158: 'zombie_nautilus',
      159: 'zombie_villager',
    };
    return M[type] ? 'minecraft:' + M[type] : null;
  }

  // The vanilla tags a chunk carries beside its sections: block entities,
  // entities, scheduled block ticks and fluid ticks. Every list is returned
  // (possibly empty) so a strict reader sees the full shape.
  // The container maps a dimension owns. The live dimension uses `this`,
  // every other one uses its packed state object.
  containerState(dim) {
    if ((dim | 0) === this.dim) return this;
    if (!this.dimState) this.dimState = {};
    const st = this.dimState[dim] || (this.dimState[dim] = {});
    for (const k of ['signs', 'chestLoot', 'furnaces', 'campfires', 'hoppers', 'disp', 'brews', 'beacons', 'shulkers', 'pots', 'decoratedPots', 'conduits', 'anvils', 'enchants']) {
      if (!st[k]) st[k] = new Map();
    }
    return st;
  }

  // Every 4-bit state the vanilla file needs but the engine keeps elsewhere:
  // waterlogging, stair shape, fence/wall/pane connections, wall `up`.
  statePropsAt(x, y, z) {
    const id = idOf(this.getBlock(x, y, z));
    const p = {};
    const key = this.dim + ':' + x + ',' + y + ',' + z;
    if (this.waterlogged && this.waterlogged.has(key)) p.waterlogged = true;
    if (STAIR_LIKE_IDS.has(id)) p.shape = this.stairShape && this.stairShape.get(key) || this.stairShapeAt(x, y, z, id);
    if (FENCE_LIKE_IDS.has(id)) {
      const solid = (nid) => nid !== 0 && FENCE_CONNECT_IDS.has(nid);
      const n = idOf(this.getBlock(x, y - 1, z)); // fences connect to solid below? no: same level
      p.north = solid(idOf(this.getBlock(x, y, z - 1)));
      p.east = solid(idOf(this.getBlock(x + 1, y, z)));
      p.south = solid(idOf(this.getBlock(x, y, z + 1)));
      p.west = solid(idOf(this.getBlock(x - 1, y, z)));
      p.waterlogged = !!p.waterlogged;
    }
    if (WALL_IDS.has(id)) {
      const upId = idOf(this.getBlock(x, y + 1, z));
      p.up = WALL_IDS.has(upId) || FENCE_CONNECT_IDS.has(upId);
      p.north = WALL_IDS.has(idOf(this.getBlock(x, y, z - 1)));
      p.east = WALL_IDS.has(idOf(this.getBlock(x + 1, y, z)));
      p.south = WALL_IDS.has(idOf(this.getBlock(x, y, z + 1)));
      p.west = WALL_IDS.has(idOf(this.getBlock(x - 1, y, z)));
      p.waterlogged = !!p.waterlogged;
    }
    if (PANE_IDS.has(id)) {
      p.north = PANE_IDS.has(idOf(this.getBlock(x, y, z - 1)));
      p.east = PANE_IDS.has(idOf(this.getBlock(x + 1, y, z)));
      p.south = PANE_IDS.has(idOf(this.getBlock(x, y, z + 1)));
      p.west = PANE_IDS.has(idOf(this.getBlock(x - 1, y, z)));
      p.waterlogged = !!p.waterlogged;
    }
    const here = this.getBlock(x, y, z);
    if (idOf(here) === B.CHEST || idOf(here) === B.TRAP_CHEST) {
      const cid = idOf(here);
      const same = (s) => idOf(s) === cid;
      const west = same(this.getBlock(x - 1, y, z)) || same(this.getBlock(x, y, z - 1));
      const east = same(this.getBlock(x + 1, y, z)) || same(this.getBlock(x, y, z + 1));
      p.type = west ? 'right' : east ? 'left' : 'single';
    }
    if (idOf(this.getBlock(x, y, z)) === B.HOPPER) {
      const meta = metaOf(this.getBlock(x, y, z));
      p.facing = meta === 0 ? 'down' : ['down', 'north', 'south', 'west', 'east'][meta & 7] || 'down';
      p.enabled = !(this.rsPow && this.rsPow.get(x + ',' + y + ',' + z));
    }
    return p;
  }

  // stair shape from the four horizontal neighbours (vanilla rules)
  stairShapeAt(x, y, z, id) {
    const mine = this.getBlock(x, y, z);
    const meta = metaOf(mine);
    const facing = meta & 3; // 0 east, 1 west, 2 south, 3 north
    const half = (meta & 4) ? 'top' : 'bottom';
    const dir = [[1, 0], [-1, 0], [0, 1], [0, -1]][facing];
    const same = (dx, dz) => {
      const s = this.getBlock(x + dx, y, z + dz);
      return idOf(s) === id && ((metaOf(s) & 4) === (meta & 4));
    };
    const front = same(dir[0], dir[1]);
    const back = same(-dir[0], -dir[1]);
    const left = same(dir[1], -dir[0]);
    const right = same(-dir[1], dir[0]);
    if (front) {
      const l = same(dir[0] + dir[1], dir[1] - dir[0]);
      const r = same(dir[0] - dir[1], dir[1] + dir[0]);
      if (l && !r) return 'inner_left';
      if (r && !l) return 'inner_right';
      return 'straight';
    }
    if (left && right) return 'outer_left';
    if (left) return 'outer_left';
    if (right) return 'outer_right';
    return half === 'top' ? 'straight' : 'straight';
  }

  // Tell the client the visual state changed (waterlogging and shape).
  sendBlockStateProps(x, y, z) {
    this.send({ name: 'block_change', location: { x, y, z }, state: this.getBlock(x, y, z) });
    this.markChunkDirty(this.dim + ':' + (Math.floor(x / 16)) + ',' + (Math.floor(z / 16)));
  }

  // Write the extras of a chunk of any dimension. For a dimension that is not
  // loaded right now, its container maps are swapped in for the call, so a
  // Nether chest and an End furnace land in their own files.
  chunkExtras(chunk) {
    const dim = chunk.dim | 0;
    if (dim === this.dim) return this.chunkExtrasNow(chunk, false);
    const st = this.containerState(dim);
    const keys = ['signs', 'chestLoot', 'furnaces', 'campfires', 'hoppers', 'disp', 'brews', 'beacons', 'shulkers', 'noteTune', 'cmdb', 'pots', 'decoratedPots', 'banners', 'jukes', 'skulls', 'conduits', 'anvils', 'enchants'];
    const saved = {};
    for (const k of keys) { saved[k] = this[k]; this[k] = st[k]; }
    try { return this.chunkExtrasNow(chunk, true); } finally { for (const k of keys) this[k] = saved[k]; }
  }

  // Restore packed boat leash holders (fence knots / player) after a load.
  applyBoatLeashRows(s, rows) {
    if (!s || !(s.boats instanceof Map) || !Array.isArray(rows)) return;
    for (const row of rows) {
      if (!row || !row.leashHolder) continue;
      const b = s.boats.get(row.id | 0);
      const h = row.leashHolder;
      if (!b || !h) continue;
      if (h.type === 'fence') b.leashHolder = { type: 'fence', x: h.x | 0, y: h.y | 0, z: h.z | 0 };
      else if (h.type === 'player') b.leashHolder = { type: 'player' };
    }
  }

  // Re-send attach_entity leash links for saved player/fence-leashed mobs and
  // boats once they come back (boot, dimension travel, or a saved mob
  // restored when its chunk streams in). Emits only when the set changes.
  syncLeashLinks(emit = true) {
    if (!(this._leashSent instanceof Set)) this._leashSent = new Set();
    const sent = this._leashSent;
    const alive = new Set();
    let fresh = false;
    for (const t of leashableTargets263(this)) {
      let h = t.entity.leashHolder;
      if (!h) continue;
      if (typeof h === 'number') {
        if (h === 1) { h = { type: 'player' }; t.entity.leashHolder = h; }
        else continue;
      }
      if (!h.type) continue;
      const key = t.kind + ':' + t.id + ':' + (h.type === 'fence' ? ('f' + (h.x | 0) + ',' + (h.y | 0) + ',' + (h.z | 0)) : 'p');
      alive.add(key);
      if (!sent.has(key)) { sent.add(key); fresh = true; }
    }
    for (const k of [...sent]) if (!alive.has(k)) sent.delete(k);
    if (fresh && emit) spawnLeashLinks263(this);
  }

  chunkExtrasNow(chunk, containersOnly) {
    const cx = chunk.cx, cz = chunk.cz, dim = chunk.dim | 0;
    const out = { blockEntities: [], entities: [], scheduledTicks: [], fluidTicks: [], props: null };
    const here = (x, z) => (Math.floor(x) >> 4) === cx && (Math.floor(z) >> 4) === cz;
    const xyz = (k) => String(k).split(',').map(Number);
    const be = (id, x, y, z, extra) => {
      out.blockEntities.push({
        id: String(id), x: new NbtInt(x), y: new NbtInt(y), z: new NbtInt(z),
        keepPacked: new NbtByte(0), ...extra,
      });
    };
    // placed shulker boxes go into every dimension: the box keeps its contents
    // and its colour wherever it stands.
    for (const [k, box] of this.shulkers || []) {
      const [x, y, z] = xyz(k);
      if (!here(x, z)) continue;
      const state = this.getBlock(x, y, z);
      const sid = idOf(state);
      if (sid !== B.SHULKER && sid !== B.SHULKER_PLAIN) continue;
      out.blockEntities.push(shulkerBoxEntity(x, y, z, (box && box.slots) || [], {
        color: sid === B.SHULKER_PLAIN ? -1 : (metaOf(state) & 15),
        nameForId: (id) => this.itemNameOf(id),
        idForName: (n) => this.itemIdOf(n),
      }));
    }
    // the extra 4-bit state (waterlogging, stair shape) this chunk holds
    {
      const props = new Map();
      const prefix = dim + ':';
      for (const [k, v] of this.waterlogged || []) {
        if (!k.startsWith(prefix)) continue;
        const [x, y, z] = xyz(k.slice(prefix.length));
        if (!here(x, z)) continue;
        const sec = (y + 64) >> 4;
        props.set(sec * 4096 + ((((y + 64) & 15) << 8) | ((z & 15) << 4) | (x & 15)), { waterlogged: true });
      }
      for (const [k, shape] of this.stairShape || []) {
        if (!k.startsWith(prefix)) continue;
        const [x, y, z] = xyz(k.slice(prefix.length));
        if (!here(x, z)) continue;
        const sec = (y + 64) >> 4;
        const idx = sec * 4096 + ((((y + 64) & 15) << 8) | ((z & 15) << 4) | (x & 15));
        props.set(idx, { ...(props.get(idx) || {}), shape });
      }
      // states the engine computes from neighbours: chest type, wall `up` and
      // connections, fence and pane connections, hopper facing/enabled
      const INTEREST = new Set([...FENCE_LIKE_IDS, ...WALL_IDS, ...PANE_IDS, B.CHEST, B.TRAP_CHEST, B.HOPPER]);
      const edited = this.edits && this.edits.get(dim + ':' + cx + ',' + cz);
      if (edited) for (const [kk, state] of edited) {
        if (!INTEREST.has(state >> 4)) continue;
        const [x, y, z] = kk.split(',').map(Number);
        const sec = (y + 64) >> 4;
        if (sec < 0 || sec > 23) continue;
        const idx = sec * 4096 + ((((y + 64) & 15) << 8) | ((z & 15) << 4) | (x & 15));
        props.set(idx, { ...(props.get(idx) || {}), ...this.statePropsAt(x, y, z) });
      }
      if (props.size) out.props = props;
    }
    for (const [k, lines] of this.signs || []) {
      const [x, y, z] = xyz(k);
      if (!here(x, z)) continue;
      const msgs = () => new NbtList(NBT_TAG.STRING, (lines || []).slice(0, 4).map((l) => JSON.stringify({ text: String(l ?? '') })));
      be('minecraft:sign', x, y, z, {
        is_waxed: new NbtByte(0),
        front_text: { messages: msgs(), color: 'black', has_glowing_text: new NbtByte(0) },
        back_text: { messages: msgs(), color: 'black', has_glowing_text: new NbtByte(0) },
      });
    }
    const boxes = [
      ['minecraft:chest', this.chestLoot], ['minecraft:hopper', this.hoppers],
      ['minecraft:furnace', this.furnaces], ['minecraft:dispenser', this.disp],
      ['minecraft:brewing_stand', this.brews], ['minecraft:beacon', this.beacons],
    ];
    for (const [id, map] of boxes) {
      if (!map || !map.size) continue;
      for (const [k, v] of map) {
        const [x, y, z] = xyz(k);
        if (!here(x, z)) continue;
        const slots = Array.isArray(v) ? v : ((v && v.slots) || []);
        const items = slots.map((it, i) => this.itemTag(it, i)).filter(Boolean);
        be(id, x, y, z, { Items: new NbtList(NBT_TAG.COMPOUND, items) });
      }
    }
    // a Nether or End chunk carries containers only; the entity maps hold the
    // dimension the player is in right now
    if (containersOnly) return out;
    for (const [k, tune] of this.noteTune || []) {
      const [x, y, z] = xyz(k);
      if (!here(x, z)) continue;
      be('minecraft:note_block', x, y, z, { note: new NbtByte(tune & 31), powered: new NbtByte(0) });
    }
    for (const [k, cmd] of this.cmdb || []) {
      const [x, y, z] = xyz(k);
      if (!here(x, z)) continue;
      be('minecraft:command_block', x, y, z, { Command: String(String(cmd || '')), auto: new NbtByte(1) });
    }
    // mob spawners
    if (this.mobs && this.mobs.spawners) {
      for (const [k, sp] of this.mobs.spawners) {
        const [x, y, z] = xyz(k);
        if (!here(x, z)) continue;
        const name = this.entityName(sp.type) || 'minecraft:pig';
        be('minecraft:spawner', x, y, z, {
          EntityId: String(name),
          Delay: new NbtInt(sp.cd | 0),
          SpawnData: { id: String(name) },
          MinSpawnDelay: new NbtInt(200),
          MaxSpawnDelay: new NbtInt(800),
          SpawnCount: new NbtInt(4),
          MaxNearbyEntities: new NbtInt(6),
          RequiredPlayerRange: new NbtInt(16),
          SpawnRange: new NbtInt(4),
        });
      }
    }
    // decorated pots (real 26.3 block entity tag `sherds` = PotDecorations)
    if (this.decoratedPots) {
      for (const [k, p] of this.decoratedPots) {
        const [x, y, z] = xyz(k);
        if (!here(x, z)) continue;
        const d = normalizePotDecorations263(p && (p.decorations || p.sherds || p.pot_decorations));
        const side = (v) => ({ id: String(v) });
        be('minecraft:decorated_pot', x, y, z, { sherds: { back: side(d.back), left: side(d.left), right: side(d.right), front: side(d.front) } });
      }
    }
    // banners
    if (this.banners) {
      for (const [k, v] of this.banners) {
        const [x, y, z] = xyz(k);
        if (!here(x, z)) continue;
        const patterns = (v && v.patterns) || [];
        be('minecraft:banner', x, y, z, {
          Base: new NbtInt(v && v.base != null ? v.base | 0 : 0),
          Patterns: new NbtList(NBT_TAG.COMPOUND, patterns.map((p) => ({ Pattern: String(p.Pattern), Color: new NbtInt((p.Color | 0)) }))),
        });
      }
    }
    // skulls
    if (this.skulls) {
      const it = this.skulls instanceof Map ? this.skulls : new Map(Object.entries(this.skulls || {}));
      for (const [k, kind] of it) {
        const [x, y, z] = xyz(k);
        if (!here(x, z)) continue;
        be('minecraft:skull', x, y, z, { SkullType: new NbtByte(kind | 0), Rot: new NbtByte(0) });
      }
    }
    // jukeboxes
    if (this.jukes) {
      for (const [k, itemId] of this.jukes) {
        const [x, y, z] = xyz(k);
        if (!here(x, z)) continue;
        be('minecraft:jukebox', x, y, z, {
          Record: new NbtInt(itemId | 0),
          RecordItem: { id: String(this.itemNameOf(itemId) || ('minecraft:unknown_' + itemId)), Count: new NbtByte(1) },
        });
      }
    }
    // daylight detectors (inverted flag rides the block entity)
    for (let lx = 0; lx < 16; lx++) for (let lz = 0; lz < 16; lz++) for (let ly = -64; ly <= 319; ly++) {
      const x = cx * 16 + lx, z = cz * 16 + lz;
      const st = this.getBlock(x, ly, z);
      const id = st >> 4;
      if (id !== 151 && id !== 178) continue;
      be('minecraft:daylight_detector', x, ly, z, { inverted: new NbtByte(id === 178 ? 1 : 0) });
    }
    // entities: dropped items, mobs, paintings, item frames, minecarts, primed TNT
    for (const [, d] of this.drops || []) {
      if (!here(d.x, d.z)) continue;
      out.entities.push({
        id: String('minecraft:item'),
        Pos: new NbtList(NBT_TAG.DOUBLE, [new NbtDouble(d.x), new NbtDouble(d.y), new NbtDouble(d.z)]),
        Motion: new NbtList(NBT_TAG.DOUBLE, [new NbtDouble(d.vx || 0), new NbtDouble(d.vy || 0), new NbtDouble(d.vz || 0)]),
        Rotation: new NbtList(NBT_TAG.FLOAT, [new NbtFloat(0), new NbtFloat(0)]),
        Age: new NbtInt(d.age | 0), PickupDelay: new NbtInt(10),
        Item: this.itemTag(d.item),
      });
    }
    if (this.mobs && this.mobs.list) for (const [, m] of this.mobs.list) {
      const name = this.entityName(m.type);
      if (!name || !here(m.x, m.z)) continue;
      out.entities.push({
        id: String(name),
        Pos: new NbtList(NBT_TAG.DOUBLE, [new NbtDouble(m.x), new NbtDouble(m.y), new NbtDouble(m.z)]),
        Motion: new NbtList(NBT_TAG.DOUBLE, [new NbtDouble(0), new NbtDouble(0), new NbtDouble(0)]),
        Rotation: new NbtList(NBT_TAG.FLOAT, [new NbtFloat(m.yaw || 0), new NbtFloat(0)]),
        Health: new NbtFloat(Number.isFinite(m.health) ? m.health : (m.hp || 1)),
        PersistenceRequired: new NbtByte(0),
        ...(m.customName ? { CustomName: String(m.customName) } : {}),
        ...(m.nameVisible ? { CustomNameVisible: new NbtByte(1) } : {}),
        ...(m.silent ? { Silent: new NbtByte(1) } : {}),
        ...(m.noGravity ? { NoGravity: new NbtByte(1) } : {}),
        ...(m.glowing ? { Glowing: new NbtByte(1) } : {}),
        ...(Number.isFinite(m.air) ? { Air: new NbtInt(m.air | 0) } : {}),
        ...mobMetaNbt263(m),
      });
    }
    for (const [eid, t] of this.tnts || []) {
      if (!t || !here(t.x, t.z)) continue;
      out.entities.push({
        id: 'minecraft:tnt',
        Pos: new NbtList(NBT_TAG.DOUBLE, [new NbtDouble(t.x), new NbtDouble(t.y), new NbtDouble(t.z)]),
        Motion: new NbtList(NBT_TAG.DOUBLE, [new NbtDouble(0), new NbtDouble(0), new NbtDouble(0)]),
        Fuse: new NbtInt(t.fuse | 0),
        ...(t.id === undefined ? {} : { data_eid: new NbtInt(eid | 0) }),
      });
    }
    for (const p of this.paintings || []) {
      if (!here(p.x, p.z)) continue;
      const pn = paintingNbt263(p);
      out.entities.push({
        id: String('minecraft:painting'),
        Pos: new NbtList(NBT_TAG.DOUBLE, [new NbtDouble(p.x), new NbtDouble(p.y), new NbtDouble(p.z)]),
        TileX: new NbtInt(p.x), TileY: new NbtInt(p.y), TileZ: new NbtInt(p.z),
        facing: new NbtByte(p.facing | 0), variant: String(pn.variant || 'minecraft:kebab'),
      });
    }
    for (const fr of this.frames || []) {
      if (!here(fr.x, fr.z)) continue;
      const fn = frameNbt263(fr);
      out.entities.push({
        id: String(fn.id),
        Pos: new NbtList(NBT_TAG.DOUBLE, [new NbtDouble(fr.x), new NbtDouble(fr.y), new NbtDouble(fr.z)]),
        Facing: new NbtByte(fr.facing | 0), ItemRotation: new NbtByte(fr.rotation | 0),
        ...(fr.item ? { Item: this.itemTag(fr.item) } : {}),
      });
    }
    for (const [, cart] of this.carts || []) {
      if (!here(cart.x, cart.z)) continue;
      const cn = cartNbt263(cart);
      const items = [];
      if (Array.isArray(cart.slots)) for (let i = 0; i < cart.slots.length; i++) { const tag = cart.slots[i] ? this.itemTag(cart.slots[i], i) : null; if (tag) items.push(tag); }
      out.entities.push({
        id: String(cn.id),
        Pos: new NbtList(NBT_TAG.DOUBLE, [new NbtDouble(cart.x), new NbtDouble(cart.y), new NbtDouble(cart.z)]),
        Motion: new NbtList(NBT_TAG.DOUBLE, [new NbtDouble(cart.vx || 0), new NbtDouble(cart.vy || 0), new NbtDouble(cart.vz || 0)]),
        Rotation: new NbtList(NBT_TAG.FLOAT, [new NbtFloat(cart.yaw || 0), new NbtFloat(cart.pitch || 0)]),
        Type: String(cart.type === 1 ? 'chest' : cart.type === 2 ? 'furnace' : cart.type === 3 ? 'tnt' : cart.type === 4 ? 'spawner' : cart.type === 5 ? 'hopper' : cart.type === 6 ? 'command_block' : 'rideable'),
        ...(items.length ? { Items: new NbtList(NBT_TAG.COMPOUND, items) } : {}),
        ...(cart.type === 2 ? { Fuel: new NbtInt(cart.fuel | 0) } : {}),
        ...(cart.type === 3 && cart.fuse !== undefined ? { fuse: new NbtInt(cart.fuse | 0) } : {}),
        ...(cart.type === 5 ? { Enabled: new NbtByte(cart.enabled !== false ? 1 : 0) } : {}),
        ...(cart.type === 6 ? { Command: String(cart.cmd || ''), CommandOutput: String(cart.cmdOut || '') } : {}),
        ...(cn.DisplayState !== undefined ? { DisplayState: new NbtInt(cn.DisplayState | 0) } : {}),
        ...(cn.DisplayOffset !== undefined ? { DisplayOffset: new NbtInt(cn.DisplayOffset | 0) } : {}),
      });
    }
    for (const [, b] of this.boats || []) {
      if (!here(b.x, b.z)) continue;
      const bn = boatSaveNbt263(b, (id) => this.itemNameOf(id));
      const items = [];
      if (Array.isArray(b.slots)) for (let i = 0; i < b.slots.length; i++) { const tag = b.slots[i] ? this.itemTag(b.slots[i], i) : null; if (tag) items.push(tag); }
      out.entities.push({
        id: String(bn.id),
        Pos: new NbtList(NBT_TAG.DOUBLE, [new NbtDouble(b.x), new NbtDouble(b.y), new NbtDouble(b.z)]),
        Rotation: new NbtList(NBT_TAG.FLOAT, [new NbtFloat(b.yaw || 0), new NbtFloat(0)]),
        ...(Number.isFinite(b.dmg) && b.dmg ? { Damage: new NbtFloat(b.dmg) } : {}),
        ...(items.length ? { Items: new NbtList(NBT_TAG.COMPOUND, items) } : {}),
      });
    }
    for (const [, d] of this.displays || []) {
      if (!here(d.x, d.z)) continue;
      const dn = displayChunkNbt263(d);
      if (dn) out.entities.push(dn);
    }
    for (const [, c] of this.lingered || []) {
      if (!here(c.x, c.z)) continue;
      out.entities.push(cloudChunkNbt263(c));
    }
    for (const k of (this.leashKnots instanceof Map ? this.leashKnots.values() : [])) {
      if (!here(k.x, k.z)) continue;
      const kn = leashKnotNbt263(k);
      out.entities.push({
        id: String(kn.id),
        Pos: new NbtList(NBT_TAG.DOUBLE, [new NbtDouble(kn.Pos[0]), new NbtDouble(kn.Pos[1]), new NbtDouble(kn.Pos[2])]),
      });
    }
    // scheduled ticks: the redstone torch queue (block ticks) and fluid queue
    const delayOf = (q) => Math.max(1, (q && q.until ? q.until : 0) - (this.tickN || 0));
    for (const [, q] of this.rsTorchQ || []) {
      if (!here(q.x, q.z)) continue;
      out.scheduledTicks.push({ i: new NbtInt(delayOf(q)), t: new NbtInt(0), x: new NbtInt(q.x), y: new NbtInt(q.y), z: new NbtInt(q.z) });
    }
    for (const [, q] of this.rsFluid || []) {
      if (!here(q.x, q.z)) continue;
      out.fluidTicks.push({ i: new NbtInt(delayOf(q)), t: new NbtInt(0), x: new NbtInt(q.x), y: new NbtInt(q.y), z: new NbtInt(q.z) });
    }
    return out;
  }

  // ---- world data files (scoreboard, maps, advancements, POI) ----------------
  // Vanilla keeps these beside the regions: data/scoreboard.dat,
  // data/map_<id>.dat, advancements/<player>.json and poi/*.mca. They are
  // written as real NBT/JSON bytes and stored base64 in the save (and as plain
  // files in the exported world folder).
  scoreboardForNbt() {
    const s = this.score;
    if (!s) return null;
    const objectives = new Map();
    for (const [name, o] of s.objectives || []) {
      objectives.set(name, { displayName: o && o.display, type: (o && o.criteria) || 'dummy', scores: new Map() });
    }
    for (const [obj, m] of s.scores || []) {
      const o = objectives.get(obj);
      if (!o) continue;
      for (const [holder, val] of m) o.scores.set(holder, val);
    }
    const teams = new Map();
    const playerTeam = new Map();
    for (const [name, t] of s.teams || []) {
      if (!t) continue;
      teams.set(name, {
        displayName: t.display, prefix: t.prefix, suffix: t.suffix, color: t.color,
        friendlyFire: t.ff, nameTagVisibility: t.nv, players: new Set(t.players || []),
        collisionRule: t.collisionRule || 'always',
        seeFriendlyInvisibles: t.seeInvis === undefined ? 1 : t.seeInvis,
      });
      for (const p of t.players || []) playerTeam.set(p, name);
    }
    const d = s.display || {};
    return {
      objectives, teams, playerTeam,
      list: d.list ?? null, sidebar: d.sidebar ?? null, belowName: d.below ?? null,
      teamSidebars: d.teamSidebars || Array(16).fill(null),
    };
  }

  applyScoreboard(sb) {
    if (!sb) return;
    const s = this.score || (this.score = { objectives: new Map(), scores: new Map(), display: { list: null, sidebar: null, below: null } });
    s.objectives = new Map([...sb.objectives].map(([n, o]) => [n, { display: o.displayName, criteria: o.type || 'dummy' }]));
    s.scores = new Map([...sb.objectives].map(([n, o]) => [n, new Map(o.scores)]));
    s.teams = new Map([...sb.teams].map(([n, t]) => [n, {
      display: t.displayName, prefix: t.prefix, suffix: t.suffix,
      ff: t.friendlyFire ?? 1, nv: t.nameTagVisibility || 'always',
      color: t.color ?? -1, players: new Set(t.players || []),
      collisionRule: t.collisionRule || 'always',
      seeInvis: t.seeFriendlyInvisibles === undefined ? 1 : (t.seeFriendlyInvisibles ? 1 : 0),
    }]));
    s.display = { ...s.display, list: sb.list, sidebar: sb.sidebar, below: sb.belowName };
  }

  // Block id -> vanilla POI type for the world's block id family. A 26.3
  // world uses the modern block ids; a legacy world uses the 1.8 ids.
  poiTable() {
    if (this._poiTable) return this._poiTable;
    const t = new Map();
    const add = (id, type) => { if (Number.isFinite(id)) t.set(id, type); };
    const modern = this.blocks263 && Array.isArray(this.blocks263.blocks) ? this.blocks263.blocks : null;
    if (modern && this.gen && this.gen.kind === '263') {
      const ids = new Map(modern.map((b) => [b.name, b.id]));
      for (const [name, type] of Object.entries(POI_WORKSTATIONS)) add(ids.get(name), type);
      for (const b of modern) if (/_bed$/.test(b.name)) add(b.id, 'minecraft:bed');
    } else {
      const legacy = {
        26: 'minecraft:bed', 90: 'minecraft:nether_portal',
        117: 'minecraft:cleric', 118: 'minecraft:leatherworker',
        334: 'minecraft:armorer', 335: 'minecraft:armorer',
        336: 'minecraft:butcher', 337: 'minecraft:butcher',
      };
      for (let i = 0; i < 16; i++) legacy[236 + i] = 'minecraft:bed';
      for (const [id, type] of Object.entries(legacy)) add(Number(id), type);
    }
    this._poiTable = t;
    return t;
  }

  // Points of interest for the chunks this save writes: every bed colour,
  // every workstation, nether portals, bells, beehives and lodestone. Scanned
  // from the chunk records being saved, so the cost is bounded.
  poiPoints(chunks) {
    const TYPES = this.poiTable();
    const out = [];
    const seen = new Set();
    const push = (x, y, z, type) => {
      const k = x + ',' + y + ',' + z + ',' + type;
      if (seen.has(k)) return;
      seen.add(k);
      out.push({ x, y, z, type });
    };
    for (const c of chunks || []) {
      if ((c.dim | 0) !== 0) continue;
      const native = c.sections263;
      const legacy = c.sections;
      if (native) {
        for (let sy = 0; sy < native.length; sy++) {
          const sec = native[sy]; if (!sec) continue;
          for (let i = 0; i < 4096; i++) {
            const cell = this.legacyCellForState263(sec[i]);
            const type = TYPES.get(cell >> 4);
            if (!type) continue;
            push((c.cx << 4) + (i & 15), (sy << 4) - 64 + ((i >> 8) & 15), (c.cz << 4) + ((i >> 4) & 15), type);
          }
        }
      } else if (legacy) {
        for (let sy = 0; sy < legacy.length; sy++) {
          const sec = legacy[sy]; if (!sec) continue;
          for (let i = 0; i < 4096; i++) {
            const type = TYPES.get(sec[i] >> 4);
            if (!type) continue;
            push((c.cx << 4) + (i & 15), (sy << 4) - 64 + ((i >> 8) & 15), (c.cz << 4) + ((i >> 4) & 15), type);
          }
        }
      }
    }
    // records read from a foreign world's poi/ files ride along (our chunks
    // cover only the part of the world this save holds)
    for (const p of this.poiImported || []) push(p.x, p.y, p.z, p.type);
    return out;
  }

  // The player name this save belongs to (used for the advancements file).
  playerName() {
    return String((this.game && this.game.username) || 'Player');
  }

  // Markers on one map: item frames that hold it, and banner blocks inside it.
  // x/z are world block positions; worlddata.js turns them into map pixels.
  mapDecorations(id, m) {
    // markers read from a file stay (a vanilla world keeps its own markers)
    const out = [...(m.decorations || [])];
    const have = new Set(out.map((d) => String(d.id)));
    const step = 1 << (m.scale | 0);
    const half = 64 * step;
    const inside = (x, z) => Math.abs(x - (m.cx | 0)) <= half && Math.abs(z - (m.cz | 0)) <= half;
    const add = (d) => { if (!have.has(String(d.id))) { have.add(String(d.id)); out.push(d); } };
    for (const fr of this.frames || []) {
      const it = fr && fr.item;
      if (!it || (it.id | 0) !== 358 || (it.damage | 0) !== (id | 0)) continue;
      if (!inside(fr.x, fr.z)) continue;
      add({ id: 'frame-' + fr.x + '-' + fr.y + '-' + fr.z, type: 'frame', x: fr.x, z: fr.z, rot: Number(fr.rotation) || 0 });
    }
    for (const [k, v] of this.banners || []) {
      const [x, y, z] = String(k).split(',').map(Number);
      if (!inside(x, z)) continue;
      const base = (v && v.base != null ? v.base : 0) & 15;
      add({ id: 'banner-' + k, type: 20 + base, x, z, rot: 0 });
    }
    return out;
  }

  // path -> bytes for every world data file this world has.
  worldDatBytes(chunks) {
    const out = new Map();
    this.datErrors = [];
    try {
      const sb = this.scoreboardForNbt();
      if (sb) out.set('data/scoreboard.dat', writeNbt('', scoreboardToNbt(sb), { gzip: true }));
    } catch (e) { this.datErrors.push('scoreboard: ' + ((e && e.message) || e)); }
    try {
      this.mapInit();
      for (const [id, m] of this.mapData) {
        const nbt = mapToNbt({
          scale: m.scale, colors: m.colors,
          dimension: (m.dim | 0) === -1 ? 'minecraft:the_nether' : (m.dim | 0) === 1 ? 'minecraft:the_end' : 'minecraft:overworld',
          // xCenter is the centre in blocks (vanilla). FreebuffCenter marks the
          // file as written this way; older files stored centre x 128.
          xCenter: (m.cx | 0), zCenter: (m.cz | 0),
          locked: !!m.locked,
          decorations: this.mapDecorations(id, m),
        });
        nbt.Data.FreebuffCenter = new NbtByte(1);
        out.set('data/map_' + id + '.dat', writeNbt('', nbt, { gzip: true }));
      }
    } catch (e) { this.datErrors.push('maps: ' + ((e && e.message) || e)); }
    try {
      // one file per player UUID, with per-criterion progress
      const progress = new Map(this.advProgress || []);
      for (const id of this.achs || new Set()) {
        const cur = progress.get(id) || { criteria: {}, done: true };
        progress.set(id, { ...cur, done: true });
      }
      const body = JSON.stringify(advancementsToJson(progress));
      out.set('advancements/' + offlineUuid(this.playerName()) + '.json', new TextEncoder().encode(body));
    } catch (e) { this.datErrors.push('advancements: ' + ((e && e.message) || e)); }
    try {
      const files = poiToRegion(this.poiPoints(chunks || this.saveChunks()));
      for (const [name, bytes] of files) out.set(name, bytes);
    } catch (e) { this.datErrors.push('poi: ' + ((e && e.message) || e)); }
    // files we do not model (directory files such as data/raids.dat, playerdata
    // and stats) are carried through unchanged
    for (const [name, bytes] of this.foreignDat || []) if (!out.has(name)) out.set(name, bytes);
    return out;
  }

  // The same files as base64 for the JSON save.
  worldDatFiles(chunks) {
    const out = {};
    for (const [name, bytes] of this.worldDatBytes(chunks)) out[name] = encodeBase64(bytes);
    return out;
  }

  // Read the world data files back. Old saves have no `dat`: nothing happens.
  applyWorldDat(dat) {
    if (!dat || typeof dat !== 'object') return 0;
    const bytesOf = (path) => {
      const v = dat[path];
      if (!v) return null;
      return v instanceof Uint8Array ? v : decodeBase64(String(v));
    };
    let n = 0;
    const scoreBytes = bytesOf('data/scoreboard.dat');
    if (scoreBytes) {
      try { this.applyScoreboard(scoreboardFromNbt(plain(readNbt(scoreBytes).value))); n++; }
      catch (e) { this.datErrors = (this.datErrors || []).concat('read scoreboard: ' + ((e && e.message) || e)); }
    }
    this.foreignDat = this.foreignDat || new Map();
    this.poiImported = this.poiImported || [];
    for (const path of Object.keys(dat)) {
      const m = /^data\/map_(\d+)\.dat$/.exec(path);
      if (!m) continue;
      const raw = bytesOf(path);
      if (!raw) continue;
      try {
        const v = plain(readNbt(raw).value) || {};
        const map = mapFromNbt(v);
        const modernCenter = !!(v.Data && v.Data.FreebuffCenter);
        this.mapInit();
        this.mapData.set(Number(m[1]), {
          scale: map.scale | 0,
          cx: modernCenter ? (map.xCenter | 0) : Math.floor((map.xCenter | 0) / 128),
          cz: modernCenter ? (map.zCenter | 0) : Math.floor((map.zCenter | 0) / 128),
          dim: map.dimension === 'minecraft:the_nether' ? -1 : map.dimension === 'minecraft:the_end' ? 1 : 0,
          colors: map.colors, h: new Int16Array(128 * 128), ver: 1,
          locked: !!map.locked,
          decorations: map.decorations || [],
        });
        n++;
      } catch (e) { this.datErrors = (this.datErrors || []).concat('read map: ' + ((e && e.message) || e)); }
    }
    // advancements: one file per player (any file name), old or new shape
    const advAll = new Map();
    for (const path of Object.keys(dat)) {
      if (!/^advancements\/[^/]+\.json$/.test(path)) continue;
      const bytes = bytesOf(path);
      if (!bytes) continue;
      try {
        const got = advancementsFromJson(JSON.parse(new TextDecoder().decode(bytes)));
        for (const [id, e] of got) {
          const cur = advAll.get(id) || { criteria: {}, done: false };
          advAll.set(id, { criteria: { ...cur.criteria, ...e.criteria }, done: cur.done || e.done });
        }
        n++;
      } catch (e) { this.datErrors = (this.datErrors || []).concat('read advancements: ' + ((e && e.message) || e)); }
    }
    if (advAll.size) {
      this.advProgress = advAll;
      this.achs = new Set([...advAll].filter(([, e]) => e.done).map(([id]) => id));
    }
    // points of interest read from a foreign world
    for (const path of Object.keys(dat)) {
      if (!/^poi\/[^/]+\.mca$/.test(path)) continue;
      const bytes = bytesOf(path);
      if (!bytes) continue;
      try {
        for (const p of poiFromRegion(bytes)) this.poiImported.push(p);
        n++;
      } catch (e) { this.datErrors = (this.datErrors || []).concat('read poi: ' + ((e && e.message) || e)); }
    }
    // anything else (data/raids.dat, playerdata/, stats/) travels unchanged
    for (const path of Object.keys(dat)) {
      if (path === 'data/scoreboard.dat' || /^data\/map_\d+\.dat$/.test(path)) continue;
      if (/^advancements\/[^/]+\.json$/.test(path) || /^poi\/[^/]+\.mca$/.test(path)) continue;
      const raw = bytesOf(path);
      if (raw) this.foreignDat.set(path, raw);
    }
    return n;
  }

  // Put container contents read from a region file back in the maps of the
  // dimension the chunk belongs to, so a reloaded world keeps the items a
  // chest/furnace/hopper held in any dimension.
  restoreBlockEntities(chunk, dim = this.dim) {
    const tgt = this.containerState(dim);
    const list = (v) => (Array.isArray(v) ? v : (v && Array.isArray(v.value) ? v.value : []));
    for (const be of list(chunk.blockEntities)) {
      if (!be) continue;
      const name = String(be.id || '').replace('minecraft:', '');
      const key = (be.x | 0) + ',' + (be.y | 0) + ',' + (be.z | 0);
      // a shulker box restores even when it is empty
      if (/shulker_box$/.test(name)) {
        tgt.shulkers = tgt.shulkers || new Map();
        tgt.shulkers.set(key, { slots: shulkerSlotsFromEntity(be, { idForName: (n) => this.itemIdOf(n) }) });
        continue;
      }
      // decorated pot faces (real 26.3 block entity tag `sherds`)
      if (name === 'decorated_pot') {
        const dec = potDecorationsFromNbt263({ sherds: be.sherds });
        if (dec) {
          tgt.decoratedPots = tgt.decoratedPots || new Map();
          tgt.decoratedPots.set(key, { decorations: dec });
        }
        continue;
      }
      const rawItems = list(be.Items);
      if (!rawItems.length) continue;
      const slots = [];
      let next = 0;
      for (const raw of rawItems) {
        if (!raw) continue;
        const it = this.itemFromTag(raw);
        if (!it) continue;
        const s = raw.Slot !== undefined ? Number(raw.Slot.value ?? raw.Slot) : next;
        if (s >= 0) slots[s] = it;
        next++;
      }
      const pad = (n) => { const a = new Array(n).fill(null); for (let i = 0; i < Math.min(n, slots.length); i++) a[i] = slots[i] || null; return a; };
      if (name === 'chest' || name === 'barrel') tgt.chestLoot.set(key, pad(27));
      else if (name === 'furnace' || name === 'lit_furnace') {
        const cur = tgt.furnaces.get(key) || { slots: [null, null, null], burn: 0, burnMax: 0, cook: 0, kind: 'furnace' };
        cur.slots = pad(3);
        tgt.furnaces.set(key, cur);
      } else if (name === 'hopper') tgt.hoppers.set(key, { slots: pad(5), cd: 0 });
      else if (name === 'dispenser' || name === 'dropper') tgt.disp.set(key, { slots: pad(9) });
      else       if (name === 'brewing_stand') tgt.brews.set(key, tgt.normalizeBrew ? tgt.normalizeBrew({ slots: pad(5), time: 0, ing: null, fuel: 0 }) : { slots: pad(5), time: 0, ing: null, fuel: 0 });
    }
  }

  // level.dat + region payloads, as base64 strings inside the JSON save. Every
  // dirty chunk goes to disk, in as many region files as it needs.
  writeNbtSave(data) {
    const chunks = this.saveChunks();
    const ctx = this.saveCtx();
    const regions = writeRegions(chunks, ctx);
    data.saveFormat = 2;
    data.levelDat = encodeBase64(writeLevelDat(data, { now: Date.now(), itemName: ctx.itemName, itemId: ctx.itemId, worldBorder: ctx.worldBorder }));
    // world data files: scoreboard, maps, advancements and POI regions
    try { data.dat = this.worldDatFiles(chunks); } catch (e) { data.dat = data.dat || {}; }
    if (this.datErrors && this.datErrors.length) data.datErrors = this.datErrors.slice(0, 8);
    data.regions = {};
    for (const [name, bytes] of regions) data.regions[name] = encodeBase64(bytes);
    data.savedChunks = chunks.length;
    this.saveFormat = 2;
    this.lastSavedChunks = chunks.length;
    return data;
  }

  persist() {
    if (!this.kv) return;
    const data = this.buildSaveData();
    let withNbt = data;
    try { withNbt = this.writeNbtSave(data); }
    catch (e) { try { console.log('[save] nbt write failed: ' + ((e && e.message) || e)); } catch {} }
    this.kv.set(this.worldKey, withNbt).catch(() => {});
    this.dirtySave = false;
  }

  // Restore chunks written by writeNbtSave, so the world comes back as saved
  // without regenerating it.
  restoreNbtChunks(saved) {
    if (!saved || !saved.regions) return 0;
    let n = 0;
    for (const name of Object.keys(saved.regions)) {
      const dim = name.startsWith('DIM-1/') ? -1 : (name.startsWith('DIM1/') ? 1 : 0);
      let chunks = [];
      try { chunks = readRegion(decodeBase64(saved.regions[name]), dim); } catch { chunks = []; }
      for (const c of chunks) {
        try {
          const g = { sections: c.sections || null, sections263: c.sections263 || c.secs263 || null, biomes: c.biomes, biomes263: c.biomes263 || null, structures: c.structures || { starts: {}, References: {} }, fast: false };
          if (g.sections263) {
            if (Number.isFinite(c.minY)) g.minY = c.minY;
            if (Number.isFinite(c.height)) g.height = c.height;
            g.stateFormat = 'mc263';
          }
          this.storeChunk(c.cx, c.cz, dim, g);
          try { this.restoreBlockEntities(c, dim); } catch {}
          // waterlogging and stair shapes read from the file
          if (c.props && c.props.size) {
            for (const [idx, p] of c.props) {
              const sec = Math.floor(idx / 4096), cell = idx % 4096;
              const x = c.cx * 16 + (cell & 15);
              const z = c.cz * 16 + ((cell >> 4) & 15);
              const y = sec * 16 - 64 + (cell >> 8);
              const key = dim + ':' + x + ',' + y + ',' + z;
              if (p.waterlogged) (this.waterlogged || (this.waterlogged = new Map())).set(key, 1);
              if (p.shape) (this.stairShape || (this.stairShape = new Map())).set(key, p.shape);
            }
          }
          this.markChunkDirty(dim + ':' + c.cx + ',' + c.cz);
          n++;
        } catch {}
      }
    }
    return n;
  }

  // A world archive a player can keep: level.dat + region/*.mca + manifest.
  exportArchive() {
    const data = this.buildSaveData();
    const chunks = this.allChunks();
    const ctx = this.saveCtx();
    ctx.blockCount = chunks.length;
    ctx.extraFiles = this.worldDatBytes(chunks);
    return buildWorldArchive(data, chunks, ctx);
  }

  // Turn a foreign archive into a save object plus its chunks.
  importArchive(bytes) {
    const read = readWorldArchive(bytes);
    const chunks = read.chunks;
    const regions = {};
    for (const [name, raw] of read.regions) regions[name] = encodeBase64(raw);
    const save = { ...read.save, saveFormat: 2, levelDat: encodeBase64(read.levelDat), regions, savedChunks: chunks.length };
    // data/*.dat, advancements/, poi/, playerdata/ and stats/ come along, so a
    // vanilla world keeps its scores, maps and progress when it is loaded here
    if (read.extraFiles && read.extraFiles.size) {
      save.dat = {};
      for (const [name, raw] of read.extraFiles) save.dat[name] = encodeBase64(raw);
    }
    return { save, chunks, manifest: read.manifest };
  }

  // ---- chunk streaming -----------------------------------------------------------
  sendChunk(cx, cz) {
    this.getChunk(cx, cz);
    this.sendStoredChunk(cx, cz);
  }

  // Network half of sendChunk (assumes the chunk is already stored).
  // Worker completions call this directly — no main-thread gen involved.
  // `pre` carries worker-serialized wire bytes (lights computed off-thread);
  // the sync path omits it and serializes here as before.
  sendStoredChunk(cx, cz, pre = null) {
    if (!this.chunks.has(this.key(cx, cz))) return;
    const c = this.chunks.get(this.key(cx, cz));
    // saved chunk entities come back when their chunk streams in (once)
    if (this.mobs && this.mobs.pendingMobsInChunk) {
      for (const o of this.mobs.pendingMobsInChunk(cx, cz, this.dim)) { try { applyMobAI263(this.mobs.restoreMob(o), o); } catch {} }
    }
    // Fast far chunks carry no spawners/loot tables; the exact upgrade
    // re-scans when it lands. Skipping the scan keeps far streaming cheap.
    // (The stored chunk rides along so the scan hits raw sections directly.)
    if (this.mobs && c && c.exact !== false) this.mobs.scanChunk(cx, cz, c);
    else if (this.mobs && c && c.exact === false) { /* fast chunk: no scan */ }
    let data, bitMap, pkt;
    if (c && c.sections263) {
      const nr = serializeChunk263(c.sections263, c.biomes263, { minY: c.minY, height: c.height });
      pkt = { name: 'map_chunk', x: cx, z: cz, groundUp: true, bitMap: nr.bitMap, chunkData: nr.data,
        sectionCount: nr.sectionCount, minY: nr.minY, height: nr.height, stateFormat: 'mc263' };
      data = nr.data; bitMap = nr.bitMap;
    } else {
      if (pre && pre.data && pre.bitMap !== undefined) { data = pre.data; bitMap = pre.bitMap; }
      else ({ data, bitMap } = serializeChunk({ sections: c.secs, biomes: c.biomes }));
      pkt = { name: 'map_chunk', x: cx, z: cz, groundUp: true, bitMap, chunkData: data };
    }
    if (c && c.biomes263) pkt.biomes263 = c.biomes263.slice();
    this.send(pkt);
    this.sendCmdbChunk(cx, cz);
    this.sendPotsChunk(cx, cz);
    this.sendBannersChunk(cx, cz);
    this.sendDecoratedPotsChunk(cx, cz);
    // Mirror what the client holds: unload packets are the only removals
    // (see unloadChunk + travelTo), so a stored-but-unsent chunk is a hole
    // the streaming pass must heal (it never re-sends stored chunks).
    if (this.conn) this.clientChunks.add(this.key(cx, cz));
  }

  // ---- off-main-thread worldgen (gen worker pool) -----------------------------
  // The vanilla-exact generator costs ~1s/chunk on the main thread, which
  // starves frames while streaming. A small pool of workers runs the SAME
  // code + seed (byte-identical output, verified by hash), so the main
  // thread only stores + sends. Falls back to synchronous genChunk when
  // workers or the bundle are unavailable. Chunk output is a pure function
  // of (seed, cx, cz), so out-of-order parallel completions are safe; each
  // worker just warms its own origin caches (some duplicate compute).
  // 26.3 decoration pool. Same bookkeeping as the 1.8 pool (postGen /
  // onGenMessage / fastKeys upgrades), but the worker file is a separate
  // on-demand script (modules/gen263-worker.js) and receives the datapack once.
  // The world appears on terrain+caves from this pool, then the decorated
  // chunk replaces the provisional one as it arrives.
  // One stats bag for the whole page path. `fast`/`decorated` count chunks;
  // the *Ms fields are worker CPU time by stage, the delay fields are the
  // main-thread side (post, wait, store+send) and blockMs is the longest main
  // thread stall seen by a 100 ms heartbeat while the pool ran.
  newGenStats() {
    return {
      start: Date.now(), fast: 0, decorated: 0, fastMs: 0, decoratedMs: 0,
      terrainMs: 0, terrainN: 0, featMs: 0, structMs: 0, convMs: 0,
      decTerrainMs: 0, decTerrainN: 0, decFeatMs: 0, decStructMs: 0, decConvMs: 0,
      aquiferRust: 0, aquiferJs: 0, aquiferMs: 0,
      surfaceRust: 0, surfaceJs: 0, surfaceMs: 0,
      carverRust: 0, carverJs: 0, carverMs: 0,
      queueMs: 0, latMs: 0, postMs: 0, mainMs: 0, blockMs: 0, samples: 0,
      initMs: 0, wasm: null, workers: 0, errors: 0,
      terrainGiven: 0, terrainBuiltShared: 0,
      s2Chunks: 0, s2Placed: 0, s2Blocks: 0, s2Starts: 0,
      s2NetherChunks: 0, s2NetherPlaced: 0, s2NetherBlocks: 0, s2NetherStarts: 0,
      s2EndChunks: 0, s2EndPlaced: 0, s2EndBlocks: 0, s2EndStarts: 0,
      netherRust: 0, netherJs: 0, endRust: 0, endJs: 0,
      _s2ByChunk: new Map(), _dimByChunk: new Map(),
    };
  }

  // Pool width. The measured winner on the 6-core test box is 5 (the wiring
  // below is one worker per core short of the main thread), but the page never
  // trusts the formula alone: `?genw=N` (or mcjsserver.setGenWorkers(N)) sets
  // it, and window.genBench() measures 2/4/8 for real. Beyond the physical
  // cores throughput falls: the workers share the same caches and memory bus.
  gen263WorkerCount(cores) {
    const hw = cores || 4;
    let want = 0;
    try { want = Number(new URL(location.href).searchParams.get('genw')) || 0; } catch { want = 0; }
    if (!want) want = Number(globalThis.__MC_GEN_WORKERS) || 0;
    // Measured on the 6-vCPU test browser: 8 workers gave the highest
    // throughput (4.89 chunks/s) even though it oversubscribes the cores and
    // inflates per-chunk CPU; 4 and 5 were flat at ~4.2-4.4. So the default is
    // one worker per core up to 8, not cores-1. window.genBench(n) measures the
    // real winner on any machine, and ?genw=N overrides it.
    const n = want || Math.max(2, Math.min(8, hw));
    return Math.max(1, Math.min(8, n));
  }

  // ---- Rust simulation core (fluids, block ticks, redstone) -----------------
  simFluidPath() {
    if (this.fluidPathOverride) return this.fluidPathOverride;
    try { return new URL(location.href).searchParams.get('fluids') || 'auto'; } catch { return 'auto'; }
  }
  simRedstonePath() {
    if (this.redstonePathOverride) return this.redstonePathOverride;
    try { return new URL(location.href).searchParams.get('redstone') || 'auto'; } catch { return 'auto'; }
  }
  simTables() {
    if (this._simTables) return this._simTables;
    const opaque = new Uint8Array(4096);
    const piston = new Uint8Array(4096);
    for (let id = 0; id < 4096; id++) {
      const r = regBlocks[id];
      if (r) opaque[id] = r.opaque ? 1 : 0;
      else {
        const d = this.blockDef ? this.blockDef(id) : null;
        opaque[id] = d && d.opaque ? 1 : 0;
      }
      const def = (this.blockDef && this.blockDef(id)) || r || null;
      const name = (def && def.name) || 'air';
      let f = pistonFlagsOf(name);
      if (def) {
        const h = def.hardness;
        if (h === null || h === undefined || !(h >= 0)) f |= 64;
      } else f |= 64;
      piston[id] = f;
    }
    this._simTables = { opaque, piston };
    return this._simTables;
  }

  // ---- 26.3 ID mapping (ids263) bootstrap -----------------------------------
  // Node tests have no fetch for data/*.json: read the tables from the repo
  // data folder with Node builtins. The browser path loads them with fetch
  // in loadIds263Data() (called by fetchGen263/initSimCore).
  ensureIds263Sync() {
    if (isIds263Ready()) return true;
    if (this._ids263SyncTried) return false;
    this._ids263SyncTried = true;
    try {
      let blocks263 = this.blocks263 || null;
      let items263 = this._mc263Items || null;
      let entities263 = this._mc263Entities || null;
      let defaults = this._mc263ItemDefaults || null;
      if (typeof process !== 'undefined' && typeof process.getBuiltinModule === 'function') {
        const fs = process.getBuiltinModule('node:fs');
        const path = process.getBuiltinModule('node:path');
        const url = process.getBuiltinModule('node:url');
        const dir = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), '../../data');
        const rd = (n) => JSON.parse(fs.readFileSync(path.join(dir, n), 'utf8'));
        if (!blocks263) blocks263 = rd('mc263-blocks.json');
        if (!items263) items263 = rd('mc263-items.json');
        if (!entities263) entities263 = rd('mc263-entities.json');
        if (!defaults) defaults = rd('mc263-item-defaults.json');
      }
      if (!blocks263 || !items263) return false;
      this._mc263Blocks = blocks263;
      this._mc263Items = items263;
      this._mc263Entities = entities263;
      this._mc263ItemDefaults = defaults;
      initIds263({
        blocks263, items263, entities263,
        blocks18: this.blocks || [], items18: this.itemsData || [],
      });
      try { initBlocks263(blocks263); } catch {}
      try {
        initInventory263({ defaults, legacyItems: this.itemsData || [] });
      } catch {}
      this._itemNameById = null;
      this._idByItemName = null;
      return true;
    } catch {
      return false;
    }
  }
  async loadIds263Data() {
    if (this.ensureIds263Sync()) return true;
    if (this._ids263LoadPromise) return this._ids263LoadPromise;
    this._ids263LoadPromise = (async () => {
      try {
        const get = async (n) => {
          if (typeof fetch !== 'function') return null;
          const base = (typeof location !== 'undefined' && location.href) ? location.href : undefined;
          const r = await fetch(base ? new URL('data/' + n, base) : 'data/' + n);
          if (!r.ok) return null;
          return r.json();
        };
        const [blocks263, items263, entities263, defaults] = await Promise.all([
          this.blocks263 || get('mc263-blocks.json'),
          this._mc263Items || get('mc263-items.json'),
          this._mc263Entities || get('mc263-entities.json'),
          this._mc263ItemDefaults || get('mc263-item-defaults.json'),
        ]);
        if (!blocks263 || !items263) return false;
        this.blocks263 = blocks263;
        this._mc263Items = items263;
        this._mc263Entities = entities263;
        this._mc263ItemDefaults = defaults;
        initIds263({
          blocks263, items263, entities263,
          blocks18: this.blocks || [], items18: this.itemsData || [],
        });
        try { initBlocks263(blocks263); } catch {}
        try { initInventory263({ defaults, legacyItems: this.itemsData || [] }); } catch {}
        this._itemNameById = null;
        this._idByItemName = null;
        return true;
      } catch {
        return false;
      }
    })();
    return this._ids263LoadPromise;
  }

  // ---- Rust entity kernels (mobs / items / projectiles) ---------------------
  ensureEntityBridge() {
    if (this._entityBridgeCreated) return this.entityBridge;
    this._entityBridgeCreated = true;
    try {
      const solid = new Uint8Array(4096), sky = new Uint8Array(4096), opaque = new Uint8Array(4096);
      for (let id = 0; id < 4096; id++) {
        const b = (this.blockDef ? this.blockDef(id) : null) || regBlocks[id] || null;
        if (!b) continue;
        solid[id] = id !== 0 && !b.isLiquid && b.boundingBox === 'block' ? 1 : 0;
        sky[id] = b.transparent === false ? 1 : 0;
        opaque[id] = b.opaque ? 1 : 0;
      }
      const s = this;
      this.entityBridge = createEntityWasm263({
        getBlock: (x, y, z) => s.getBlock(x, y, z),
        isLoaded: (cx, cz) => {
          try { return !!(s.chunks && s.chunks.has((s.dim ?? 0) + ':' + cx + ',' + cz)); } catch { return false; }
        },
        // Unbounded loaded-chunk access for the paged Rust world: hand the
        // bridge the live section view and a per-chunk edit version instead
        // of copying a fixed 32x48x32 box around the player.
        getSection: (cx, cz, sy) => {
          try {
            const c = s.chunkAt(cx, cz);
            if (!c) return null;
            return s.legacySectionView(c, sy);
          } catch { return null; }
        },
        chunkVersion: (cx, cz) => {
          try { const c = s.chunkAt(cx, cz); return c ? (c._editVer | 0) : 0; } catch { return 0; }
        },
        getDim: () => s.dim ?? 0,
        tables: { solid, sky, opaque },
      });
    } catch (e) {
      this.entityBridge = null;
    }
    return this.entityBridge;
  }
  mobsPath() {
    if (this.mobsPathOverride) return this.mobsPathOverride === 'js' ? 'js' : 'auto';
    try { return new URL(location.href).searchParams.get('mobs') === 'js' ? 'js' : 'auto'; } catch { return 'auto'; }
  }
  itemsPath() {
    if (this.itemsPathOverride) return this.itemsPathOverride === 'js' ? 'js' : 'auto';
    try { return new URL(location.href).searchParams.get('items') === 'js' ? 'js' : 'auto'; } catch { return 'auto'; }
  }
  projPath() {
    if (this.projPathOverride) return this.projPathOverride === 'js' ? 'js' : 'auto';
    try { return new URL(location.href).searchParams.get('proj') === 'js' ? 'js' : 'auto'; } catch { return 'auto'; }
  }
  get mobsRustOn() { return !!(this.entityBridge && this.entityBridge.ready && this.mobsPath() !== 'js'); }
  get itemsRustOn() { return !!(this.entityBridge && this.entityBridge.ready && this.itemsPath() !== 'js'); }
  get projRustOn() { return !!(this.entityBridge && this.entityBridge.ready && this.projPath() !== 'js'); }
  entityStatsSnapshot() {
    const zero = () => ({ calls: 0, rust: 0, js: 0, fallback: 0, entities: 0, events: 0 });
    const st = this.entityBridge && this.entityBridge.stats;
    if (!st) return { mobs: zero(), items: zero(), proj: zero() };
    return {
      mobs: { ...zero(), ...st.mobs },
      items: { ...zero(), ...st.items },
      proj: { ...zero(), ...st.proj },
    };
  }
  entityWasmFields() {
    const paths = { mobs: this.mobsPath(), items: this.itemsPath(), proj: this.projPath() };
    const anyOn = paths.mobs !== 'js' || paths.items !== 'js' || paths.proj !== 'js';
    const bridge = this.entityBridge;
    const ready = !!(bridge && bridge.ready);
    const entity = anyOn && ready;
    let entityError = null;
    if (!anyOn) entityError = 'js path selected';
    else if (!entity) entityError = (bridge && bridge.error) || (bridge ? 'entity core unavailable' : 'entity core not started');
    return { entity, entityError, entityStats: this.entityStatsSnapshot(), paths };
  }
  // Count a JS fallback only when the Rust path was not attempted/counted.
  // Bridge tick calls already increment calls+fallback on their own failure.
  markEntityFallback(kind, alreadyCounted = false) {
    if (alreadyCounted) return;
    const st = this.entityBridge && this.entityBridge.stats && this.entityBridge.stats[kind];
    if (st) { st.calls++; st.fallback++; }
  }
  // Real 26.3 block state / data helpers for live gameplay.
  state263At(x, y, z) { this.ensureIds263Sync(); return gameplayState263At(this, x, y, z); }
  block263At(x, y, z) { this.ensureIds263Sync(); return gameplayBlock263At(this, x, y, z); }
  blockDef263At(x, y, z) { this.ensureIds263Sync(); return gameplayBlockDef263At(this, x, y, z); }
  blockName263At(x, y, z) { this.ensureIds263Sync(); return gameplayBlockName263At(this, x, y, z); }
  setState263At(x, y, z, state, opts = {}) { this.ensureIds263Sync(); return gameplaySetState263At(this, x, y, z, state, opts); }
  stack263Of(item) {
    if (!item) return null;
    this.ensureIds263Sync();
    try { return toStackObj263(item); } catch { return null; }
  }
  normalizeItem263(item) {
    if (!item) return item;
    this.ensureIds263Sync();
    if (!isIds263Ready()) return item;
    try { return normalizeItemStack263(item); } catch { return item; }
  }
  inventory263() {
    this.ensureIds263Sync();
    const inv = this.sinv || {};
    try { return inventoryTo263(inv.main || [], inv.armor || [], inv.craft || [], inv.cursor || null); } catch { return null; }
  }

  async loadFull263Data() {
    // Browser path: fetch the full vanilla 26.3 processing tables once. Node
    // tests read the same files synchronously in ensureFull263().
    if (FULL263_READY && FULL263 && FULL263._raw && FULL263._raw.cooking) { ensureFull263(this); return true; }
    try {
      if (this.game && this.game.assets && this.game.assets.data) {
        const d = this.game.assets.data;
        if (d.cooking263 || d.stonecutting263 || d.smithing263 || d.brewing263) {
          setFull263Data({ cooking: d.cooking263 || readData263Sync('cooking263.json'), stonecutting: d.stonecutting263 || readData263Sync('stonecutting263.json'), smithing: d.smithing263 || readData263Sync('smithing263.json'), brewing: d.brewing263 || readData263Sync('brewing263.json') });
          ensureFull263(this);
          return true;
        }
      }
      if (typeof fetch !== 'function') { ensureFull263(this); return true; }
      const base = (typeof location !== 'undefined' && location.href) ? location.href : undefined;
      const get = async (n) => {
        try {
          const r = await fetch(base ? new URL('data/' + n, base) : 'data/' + n);
          return r.ok ? r.json() : null;
        } catch { return null; }
      };
      const [cooking, stonecutting, smithing, brewing] = await Promise.all([get('cooking263.json'), get('stonecutting263.json'), get('smithing263.json'), get('brewing263.json')]);
      setFull263Data({ cooking, stonecutting, smithing, brewing });
      ensureFull263(this);
      return true;
    } catch { ensureFull263(this); return false; }
  }

  async initSimCore() {
    await loadMcrs();
    try { this.ensureIds263Sync(); } catch {}
    try { await this.loadIds263Data(); } catch {}
    try { await this.loadFull263Data(); } catch {}
    try { this.ensureEntityBridge(); } catch {}
    // Codec runs on its own wasm instance; start it before the first save/load
    // so the first NBT write does not take the JS fallback.
    try { await initCodecWasm(); } catch {}
    try { setEngineDeps({ blocks: SHARED_BLOCKS, staticCollisionBoxes: SHARED_BOXES }); const mc = mcrsSync(); if (mc) setEngineCore(mc); } catch (e) {}
    const tables = this.simTables();
    const s = this;
    this.sim = createWasmSim263({
      opaque: tables.opaque,
      piston: tables.piston,
      env: {
        getBlock: (x, y, z) => s.getBlock(x, y, z),
        analog: (x, y, z, k) => ((s.rsAnalog && s.rsAnalog.get(k)) || 0),
        comp: (x, y, z, k) => {
          const m = s.rsCompLvl;
          if (!m) return 255;
          const v = m.get(k);
          return v === undefined ? 255 : (v & 255);
        },
        trappedOpen: (x, y, z, k) => {
          const w = s.openWin;
          return !!(w && (w.trappedKey === k || w.trappedKey2 === k));
        },
        hasAux: () => !!((s.rsAnalog && s.rsAnalog.size) || (s.rsCompLvl && s.rsCompLvl.size) ||
          (s.openWin && (s.openWin.trappedKey || s.openWin.trappedKey2))),
        getSection: (cx, cz, sy) => {
          const c = s.chunkAt(cx, cz);
          return c ? s.legacySectionView(c, sy) : null;
        },
        getVersion: () => s.chunkVer,
      },
    });
    const fPath = this.simFluidPath();
    const rPath = this.simRedstonePath();
    const ready = !!(this.sim && this.sim.ready);
    const err = ready ? null : ((this.sim && this.sim.info && this.sim.info.error) || 'sim core unavailable');
    this.simFluidOn = ready && fPath !== 'js';
    this.simRedstoneOn = ready && rPath !== 'js';
    this.simFluidError = fPath === 'js' ? 'js path selected' : err;
    this.simRedstoneError = rPath === 'js' ? 'js path selected' : err;
    this.syncSimQueues();
    return ready;
  }
  newSimQueue(kind, map) {
    const on = kind === 'fluid' ? this.simFluidOn : this.simRedstoneOn;
    if (on && this.sim && this.sim.ready && this.sim.ticks) return new SimQueue(this.sim, kind, map);
    return (map instanceof Map) ? map : new Map();
  }
  syncSimQueues() {
    const sim = this.sim;
    if (!sim || !sim.ready || !sim.ticks) return;
    for (let q = 0; q < 5; q++) sim.ticks.clear(q);
    const wrap = (kind, cur, on) => {
      if (!cur) return null;
      const map = cur instanceof SimQueue ? cur.map : cur;
      if (!(map instanceof Map)) return null;
      return on ? new SimQueue(sim, kind, map) : map;
    };
    this.rsFluid = wrap('fluid', this.rsFluid, this.simFluidOn);
    this.rsQueue = wrap('diode', this.rsQueue, this.simRedstoneOn);
    this.rsObsQ = wrap('obs', this.rsObsQ, this.simRedstoneOn);
    this.rsTorchQ = wrap('torch', this.rsTorchQ, this.simRedstoneOn);
    this.rsLampQ = wrap('lamp', this.rsLampQ, this.simRedstoneOn);
  }
  simWasmFields() {
    const fOn = !!this.simFluidOn, rOn = !!this.simRedstoneOn;
    const err = (this.sim && this.sim.info && this.sim.info.error) || null;
    const core = getEngineCore();
    const mw = this.game && this.game.meshWasm;
    const meshOn = !!(mw && mw.ok && mw.stats);
    const light = core && core.light, phys = core && core.physics;
    const lightOn = !!(light && light.ok);
    const physOn = !!(phys && phys.ok);
    const codec0 = codecWasmStats();
    const codec = {
      ...codec0,
      rust: codec0.nbt.rust + codec0.chunk.rust,
      js: codec0.nbt.js + codec0.chunk.js,
      fallback: codec0.nbt.fallback + codec0.chunk.fallback,
    };
    const ef = this.entityWasmFields();
    return {
      fluids: fOn, redstone: rOn,
      mesh: meshOn, light: lightOn, physics: physOn,
      entity: ef.entity, entityError: ef.entityError, entityStats: ef.entityStats,
      meshError: meshOn ? null : ((mw && mw.error) || 'mesh worker not started'),
      lightError: lightOn ? null : ((light && light.error) || (core && core.error) || 'light unavailable'),
      physicsError: physOn ? null : ((phys && phys.error) || (core && core.error) || 'physics unavailable'),
      codecError: codec.ok ? null : (codec.error || 'codec unavailable'),
      meshStats: mw && mw.stats ? { ...mw.stats, error: mw.error || null } : null,
      physicsStats: phys ? { ...phys.stats } : null,
      lightStats: light ? { ...light.stats } : null,
      codec,
      fluidsError: fOn ? null : (this.simFluidError || err),
      redstoneError: rOn ? null : (this.simRedstoneError || err),
    };
  }
  torchFedAt(x, y, z, m) {
    if (this.simRedstoneOn && this.sim && this.sim.ready) return !this.sim.torchWant(x, y, z);
    const [ax, ay, az] = this.torchAttach(x, y, z, m);
    return this.strongSrc(ax, ay, az) > 0 || this.wirePow(ax, ay, az) > 0 ||
      this.strongBlock(ax, ay, az) || this.weakBlock(ax, ay, az);
  }

  // The page path in one object: worker CPU by stage, the main-thread side,
  // and the throughput those add up to. Reads on any local server, so
  // window.genStats() works whether or not a world runs.
  genStats() {
    const st = this.gen263Stats || this.newGenStats();
    const workers = (this.genWorkers || []).filter(Boolean).length;
    const el = Math.max(1, Date.now() - st.start);
    const total = st.fast + st.decorated;
    const dec = Math.max(1, st.decorated);
    const all = Math.max(1, st.samples);
    const simFields = this.sim ? this.simWasmFields() : null;
    const ef = this.entityWasmFields();
    const wasm = (st.wasm || simFields || ef.entity || this.entityBridge)
      ? { ...(st.wasm || {}), ...(simFields || {}), entity: ef.entity, entityError: ef.entityError, entityStats: ef.entityStats }
      : null;
    if (wasm) {
      // ?surface=js (and ?carve=js/?aquifer=js/?terrain=js) selects the JS
      // terrain stages up front, so those JS chunks are not fallbacks. When
      // Rust was requested and a chunk still took the JS path, it is counted
      // in both `js` and `fallback`.
      const jsStages = this.gen263CarvePath() === 'js';
      const stageObj = (rust, js, ms) => ({
        chunks: rust + js, rust, js,
        fallback: jsStages ? 0 : js,
        ms: +ms.toFixed(1),
        error: jsStages ? 'js path selected' : null,
      });
      wasm.aquifer = stageObj(st.aquiferRust, st.aquiferJs, st.aquiferMs);
      wasm.surface = stageObj(st.surfaceRust, st.surfaceJs, st.surfaceMs);
      wasm.carver = stageObj(st.carverRust, st.carverJs, st.carverMs);
    }
    return {
      workers,
      generator: this.generator || null,
      wasm,
      entity: {
        path: ef.paths,
        mobs: ef.entityStats.mobs,
        items: ef.entityStats.items,
        proj: ef.entityStats.proj,
      },
      nether: {
        chunks: (st.netherRust || 0) + (st.netherJs || 0),
        rust: st.netherRust || 0, js: st.netherJs || 0,
        path: this.generator === '263' ? this.gen263NetherPath() : 'js',
        error: (this.gen263DimErrors && this.gen263DimErrors.nether) || null,
        logicalHeight: 128, terrainHeight: 128, fillHeight: 128,
      },
      end: {
        chunks: (st.endRust || 0) + (st.endJs || 0),
        rust: st.endRust || 0, js: st.endJs || 0,
        path: this.generator === '263' ? this.gen263EndPath() : 'js',
        error: (this.gen263DimErrors && this.gen263DimErrors.end) || null,
        terrainHeight: this.generator === '263' && this.gen263EndPath() !== 'js' ? 256 : 128,
        fillHeight: this.generator === '263' && this.gen263EndPath() !== 'js' ? 256 : 128,
        version: this.generator === '263' && this.gen263EndPath() !== 'js' ? 2 : 1,
        vanillaBiomes: this.generator === '263' && this.gen263EndPath() !== 'js',
        vanillaOuterIslands: this.generator === '263' && this.gen263EndPath() !== 'js',
      },
      structures2: {
        chunks: st.s2Chunks || 0, placed: st.s2Placed || 0,
        blocks: st.s2Blocks || 0, starts: st.s2Starts || 0,
        nether: {
          chunks: st.s2NetherChunks || 0, placed: st.s2NetherPlaced || 0,
          blocks: st.s2NetherBlocks || 0, starts: st.s2NetherStarts || 0,
        },
        end: {
          chunks: st.s2EndChunks || 0, placed: st.s2EndPlaced || 0,
          blocks: st.s2EndBlocks || 0, starts: st.s2EndStarts || 0,
        },
      },
      initMs: st.initMs || 0,
      elapsedMs: el,
      fast: st.fast, decorated: st.decorated, errors: st.errors || 0,
      chunksPerSec: +((total * 1000) / el).toFixed(2),
      decoratedPerSec: +((st.decorated * 1000) / el).toFixed(2),
      msPerFast: st.fast ? +(st.fastMs / st.fast).toFixed(1) : 0,
      msPerDecorated: st.decorated ? +(st.decoratedMs / st.decorated).toFixed(1) : 0,
      // The number that has to stay within 2x of node: worker CPU per
      // decorated chunk, split into the stages it is made of.
      cpuPerDecorated: +(st.decoratedMs / dec).toFixed(1),
      stagePerDecorated: {
        terrainMs: +((st.decTerrainMs || 0) / dec).toFixed(1),
        terrainChunks: +((st.decTerrainN || 0) / dec).toFixed(2),
        featuresMs: +((st.decFeatMs || 0) / dec).toFixed(1),
        structuresMs: +((st.decStructMs || 0) / dec).toFixed(1),
        convertMs: +((st.decConvMs || 0) / dec).toFixed(1),
      },
      // Main-thread cost per chunk: posting, waiting (queue + transfer +
      // worker CPU) and the store + client send. blockedMs is the longest
      // stall a 100 ms heartbeat saw while the pool ran.
      mainThread: {
        postMs: +(st.postMs / all).toFixed(2),
        waitMs: +(st.latMs / all).toFixed(1),
        waitMaxMs: st.latMax || 0,
        storeSendMs: +(st.mainMs / all).toFixed(2),
        blockedMs: st.blockMs || 0,
      },
      totals: {
        terrainMs: Math.round(st.terrainMs), terrainChunks: st.terrainN,
        featuresMs: Math.round(st.featMs), structuresMs: Math.round(st.structMs),
        convertMs: Math.round(st.convMs), samples: st.samples,
      },
      // Terrain sharing across the pool: chunks handed to a worker that did
      // not build them, and chunks workers reported up to the pool cache.
      terrainShare: {
        given: st.terrainGiven || 0, built: st.terrainBuiltShared || 0,
        cached: this.gen263Terrain ? this.gen263Terrain.size : 0,
      },
    };
  }

  // Measured pool width. Runs a throwaway pool of N workers over a fixed
  // square of decorated chunks and reports wall time, worker CPU per chunk and
  // chunks/s. The world's own pool is stopped for the run and started again
  // afterwards. This is how the default width was picked: measure, do not
  // trust hardwareConcurrency.
  async genBench(n = 4, opts = {}) {
    const size = Math.max(2, Math.min(20, opts.size || 16));
    const fast = opts.fast === true;
    const wasRunning = !!this.running && this.generator === '263';
    let pack;
    try { pack = await this.fetchGen263(); } catch (e) { return { ok: false, error: String((e && e.message) || e) }; }
    const cx0 = Math.floor(this.pos.x / 16) - (size >> 1);
    const cz0 = Math.floor(this.pos.z / 16) - (size >> 1);
    this.stopGenWorker();
    this._genBenchOn = true;
    const url = new URL('modules/gen263-worker.js', location.href).href;
    const say = (m) => { try { console.log('[genbench] ' + m); } catch {} };
    const workers = [];
    let blobUrl = null;
    const makeWorker = async () => {
      try { return new Worker(url, { type: 'module' }); }
      catch {
        if (!blobUrl) {
          const r = await fetch(url);
          if (!r.ok) throw new Error('gen263-worker.js HTTP ' + r.status);
          blobUrl = URL.createObjectURL(new Blob([await r.text()], { type: 'text/javascript' }));
        }
        return new Worker(blobUrl, { type: 'module' });
      }
    };
    const result = { ok: false, workers: n, chunks: size * size, fast, size };
    try {
      for (let i = 0; i < n; i++) workers.push(await makeWorker());
      let ready = 0, initMs = 0, wasm = null;
      const readyPromise = new Promise((res) => {
        const to = setTimeout(() => res(false), 90000);
        workers.forEach((w) => {
          w.onmessage = (e) => {
            const m = e.data || {};
            if (m.type === 'ready') {
              if (m.initMs > initMs) initMs = m.initMs;
              if (m.wasm) wasm = m.wasm;
              if (++ready >= workers.length) { clearTimeout(to); res(true); }
            }
          };
          w.onerror = () => { clearTimeout(to); res(false); };
        });
      });
      const payload = {
        type: 'init', seed: this.seed, share: true, data: pack.data,
        structures: this.generateStructures !== false,
        worldType: this.worldType || 'default', generatorOptions: this.generatorOptions || '',
        terrainPath: this.gen263TerrainPath(),
        carvePath: this.gen263CarvePath(),
        featuresPath: this.gen263FeaturesPath(),
        structuresPath: this.gen263StructuresPath(),
        structures2Path: this.gen263Structures2Path(),
        netherPath: this.gen263NetherPath(),
        endPath: this.gen263EndPath(),
        structure2Tables: pack.structure2Tables,
        templatePack: pack.templatePack || this.gen263TemplatePack || null,
        templatePaintPack: pack.templatePaintPack || this.gen263TemplatePaintPack || null,
        convertPath: this.gen263ConvertPath(),
        blocks263: pack.blocks263, biomes263: pack.biomes263,
        blocks18: this.blocks, biomes18: this.game.assets.data.biomes,
      };
      // The bench runs the shipped path, terrain sharing included: a throwaway
      // cache stands in for the live pool's shared terrain.
      const benchCache = new Map();
      const benchPut = (c) => {
        benchCache.set(c.cx + ',' + c.cz, c);
        if (benchCache.size > 384) benchCache.delete(benchCache.keys().next().value);
      };
      const benchServe = (w, m) => {
        const chunks = [];
        for (const key of m.keys || []) {
          if (!Array.isArray(key)) continue;
          const c = benchCache.get(key[0] + ',' + key[1]);
          if (c) chunks.push(c);
        }
        try { w.postMessage({ type: 'terrain', id: m.id, chunks }); } catch {}
      };
      for (const w of workers) w.postMessage(payload);
      if (!(await readyPromise)) throw new Error('workers did not get ready');
      say(n + ' worker(s) ready, init ' + initMs + 'ms, density=' + (wasm && wasm.density ? 'wasm' : 'js'));
      // Same tile rule the live pool uses, so the number measured is the
      // number the page will get.
      const live = workers.map((_, i) => i);
      const t0 = Date.now();
      let done = 0, cpu = 0, terrain = 0, terrainN = 0, feat = 0, struct = 0, conv = 0, lat = 0;
      const finished = new Promise((res) => {
        let to = null;
        const tick = () => { if (done >= result.chunks) { clearTimeout(to); res(true); } };
        to = setTimeout(() => res(false), 300000);
        workers.forEach((w) => {
          w.onmessage = (e) => {
            const m = e.data || {};
            if (m.type === 'need') { benchServe(w, m); return; }
            if (m.type === 'built') { for (const c of m.chunks || []) benchPut(c); return; }
            if (m.type !== 'chunk') return;
            done++;
            cpu += m.ms || 0;
            const s2 = m.stage || {};
            terrain += s2.terrain || 0;
            terrainN += s2.terrainN || 0;
            feat += s2.features || 0;
            struct += s2.structures || 0;
            conv += s2.convert || 0;
            if (m.t) lat += Date.now() - m.t;
            tick();
          };
        });
      });
      for (let dz = 0; dz < size; dz++) {
        for (let dx = 0; dx < size; dx++) {
          const cx = cx0 + dx, cz = cz0 + dz;
          const T = 6;
          const bx = Math.floor(cx / T), bz = Math.floor(cz / T);
          const h = ((bx * 73856093) ^ (bz * 19349663)) >>> 0;
          const wi = live[h % live.length];
          workers[wi].postMessage({ type: 'gen', cx, cz, dim: 0, token: dx * 1000 + dz, fast, t: Date.now() });
        }
      }
      if (!(await finished)) throw new Error('chunks did not finish: ' + done + '/' + result.chunks);
      const wall = Date.now() - t0;
      Object.assign(result, {
        ok: true, wallMs: wall, done, initMs, wasm,
        chunksPerSec: +((done * 1000) / wall).toFixed(2),
        cpuMsPerChunk: +(cpu / done).toFixed(1),
        wallMsPerChunk: +(wall / done).toFixed(1),
        waitMsPerChunk: +(lat / done).toFixed(1),
        stage: {
          terrainMs: +(terrain / done).toFixed(1),
          terrainChunks: +(terrainN / done).toFixed(2),
          featuresMs: +(feat / done).toFixed(1),
          structuresMs: +(struct / done).toFixed(1),
          convertMs: +(conv / done).toFixed(1),
        },
      });
      say(JSON.stringify(result));
    } catch (e) {
      result.error = String((e && e.message) || e);
      say('failed: ' + result.error);
    } finally {
      for (const w of workers) { try { w.terminate(); } catch {} }
      if (blobUrl) { try { URL.revokeObjectURL(blobUrl); } catch {} }
      this._genBenchOn = false;
      if (wasRunning) { try { await this.startGen263Worker(); } catch {} }
    }
    return result;
  }

  // Longest main-thread stall while the pool runs: a 100 ms heartbeat that
  // records how late it fires. Store + send of one chunk shows up here.
  startGenBeat() {
    this.stopGenBeat();
    const st = this.gen263Stats;
    this._genBeatLast = Date.now();
    this._genBeat = setInterval(() => {
      const now = Date.now();
      const late = now - this._genBeatLast - 100;
      if (st && late > (st.blockMs || 0)) st.blockMs = late;
      this._genBeatLast = now;
    }, 100);
  }

  stopGenBeat() {
    if (this._genBeat) { clearInterval(this._genBeat); this._genBeat = null; }
  }

  async startGen263Worker() {
    this.gen263Log = [];
    const say = (m) => {
      const line = '[gen263] ' + m;
      if (this.gen263Log && this.gen263Log.length < 200) this.gen263Log.push(line);
      try { console.log(line); } catch {}
    };
    if (typeof Worker === 'undefined') { say('no Worker in this browser: decoration runs on the main thread'); return false; }
    let pack;
    try { pack = await this.fetchGen263(); }
    catch (e) { this.gen263Error = String((e && e.message) || e); say('datapack fetch failed: ' + this.gen263Error); return false; }
    say('datapack loaded (' + (pack.data ? Object.keys(pack.data).length + ' tables' : 'empty') + ', seed ' + this.seed + ')');
    let cores = 4;
    try { cores = (typeof navigator !== 'undefined' && navigator.hardwareConcurrency) || 4; } catch { cores = 4; }
    // One worker per core short of the main thread, at least two. Decoration is
    // ~150-250 ms per chunk per worker, so the pool is what keeps the page at
    // several chunks a second while the main thread only stores and renders.
    const COUNT = this.gen263WorkerCount(cores);
    this.gen263Stats = this.newGenStats();
    this.gen263Stats.workers = COUNT;
    const url = new URL('modules/gen263-worker.js', location.href).href;
    let blobUrl = null;
    const makeWorker = async () => {
      try { const w = new Worker(url, { type: 'module' }); say('module worker from ' + url); return w; }
      catch (e) {
        say('module worker refused (' + ((e && e.message) || e) + '): trying a blob worker');
        // Blocked script URL (file:// and some hosts): fetch the text once and
        // run it from a blob URL instead.
        if (!blobUrl) {
          const r = await fetch(url);
          if (!r.ok) throw new Error('gen263-worker.js HTTP ' + r.status);
          blobUrl = URL.createObjectURL(new Blob([await r.text()], { type: 'text/javascript' }));
        }
        say('blob worker (' + blobUrl.length + ' url chars)');
        return new Worker(blobUrl, { type: 'module' });
      }
    };
    const seen = new Set();
    try {
      for (let i = 0; i < COUNT; i++) {
        const w = await makeWorker();
        const wi = this.genWorkers.length;
        this.genWorkers.push(w);
        w.onmessage = (e) => this.onGenMessage(e.data, wi);
        w.onerror = (e) => {
          say('worker ' + wi + ' error: ' + ((e && e.message) || 'no message') + ' @' + ((e && e.filename) || '?') + ':' + ((e && e.lineno) || '?'));
          this.dropGenWorker(wi);
        };
        const payload = {
          type: 'init', seed: this.seed, share: true,
          structures: this.generateStructures !== false,
          worldType: this.worldType || 'default', generatorOptions: this.generatorOptions || '',
          terrainPath: this.gen263TerrainPath(),
          carvePath: this.gen263CarvePath(),
          featuresPath: this.gen263FeaturesPath(),
          structuresPath: this.gen263StructuresPath(),
          structures2Path: this.gen263Structures2Path(),
          netherPath: this.gen263NetherPath(),
          endPath: this.gen263EndPath(),
          structure2Tables: pack.structure2Tables,
          templatePack: pack.templatePack || this.gen263TemplatePack || null,
          templatePaintPack: pack.templatePaintPack || this.gen263TemplatePaintPack || null,
          convertPath: this.gen263ConvertPath(),
          data: pack.data, blocks263: pack.blocks263, biomes263: pack.biomes263,
          blocks18: this.blocks, biomes18: this.game.assets.data.biomes,
        };
        try { w.postMessage(payload); say('worker ' + wi + ' got the init payload'); }
        catch (e) { say('worker ' + wi + ' could not take the init payload: ' + ((e && e.message) || e)); throw e; }
      }
      say(COUNT + ' worker(s) started');
      const ready = await new Promise((res) => {
        const to = setTimeout(() => { this._genReadyRes = null; res(this.genWorkers.some(Boolean)); }, 20000);
        this._genReadyRes = (ok, wi) => {
          if (ok) seen.add(wi);
          const live = this.genWorkers.filter(Boolean).length;
          if (seen.size >= live) { clearTimeout(to); this._genReadyRes = null; res(true); }
        };
      });
      this._genReadyRes = null;
      if (!ready || !this.genWorkers.some(Boolean)) { this.stopGenWorker(); return false; }
      this.genWorkers = this.genWorkers.filter(Boolean);
      this.genWorkers.forEach((w, i) => {
        w.onmessage = (e) => this.onGenMessage(e.data, i);
        w.onerror = () => this.dropGenWorker(i);
      });
      this.gen263Workers = this.genWorkers.length;
      this.startGenBeat();
      return true;
    } catch (e) {
      this.gen263Error = 'worker: ' + String((e && e.message) || e);
      this.stopGenWorker();
      return false;
    }
  }

  // Decorate one stored chunk on the calling thread (no worker). Used by the
  // dev console and the headless harness: same bytes the worker would send.
  decorateChunk(cx, cz) {
    if (!this.gen || typeof this.gen.genChunkExact !== 'function') return { ok: false, error: 'no 26.3 generator' };
    const k = this.key(cx, cz);
    const t0 = Date.now();
    this.chunks.delete(k);
    this.fastKeys.delete(k);
    const g = this.gen.genChunkExact(cx, cz);
    const ms = Date.now() - t0;
    this.storeChunk(cx, cz, this.dim, g);
    this.noteDimS2Stats(0, null, cx, cz);
    if (this.conn) this.sendStoredChunk(cx, cz);
    return { ok: true, ms, exact: true };
  }

  stopGenWorker() {
    this.stopGenBeat();
    for (const w of this.genWorkers) { try { w.terminate(); } catch {} }
    this.genWorkers = [];
    // Fail open: unblock any batch awaited in streamAround; the sync tick
    // path picks the chunks up afterwards.
    for (const [, p] of this.genPending) { try { p.done && p.done(); } catch {} }
    this.genPending.clear(); this.genKeys.clear();
    const r = this._genReadyRes; this._genReadyRes = null;
    if (r) { try { r(false); } catch {} }
  }

  // Drop one dead worker; re-post its in-flight tokens to the survivors
  // (same tokens — the dead worker will never answer). Last one out falls
  // back to the full stopGenWorker path above.
  dropGenWorker(wi) {
    const w = this.genWorkers[wi];
    if (!w) return;
    try { w.terminate(); } catch {}
    this.genWorkers[wi] = null;
    // poke the init barrier (if armed) so a death during init re-evaluates
    if (this._genReadyRes) { try { this._genReadyRes(false, -1); } catch {} }
    const live = this.genWorkers.some(Boolean);
    if (!live) { this.stopGenWorker(); return; }
    for (const [token, p] of this.genPending) {
      if (p.wi === wi) this.postGen(p.cx, p.cz, p.dim, token, !!p.fast);
    }
  }

  // Pair-striped post (adjacent chunk pairs share origins/caches, so keep
  // each pair on one worker; pairs alternate across the live set). Skips
  // dead slots; records the owning worker index for failure requeue.
  postGen(cx, cz, dim, token, fast = false) {
    const live = [];
    for (let i = 0; i < this.genWorkers.length; i++) if (this.genWorkers[i]) live.push(i);
    if (!live.length) return false;
    this._genSeq = (this._genSeq || 0) + 1;
    // 26.3: give a worker a whole square of chunks (6x6) instead of a pair.
    // A decorated chunk needs the 3x3 terrain ring, so neighbours on the same
    // worker hit its terrain cache; scattered chunks rebuild 9 terrain chunks
    // each, which is what made the page 60x slower than node.
    let wi;
    if (this.generator === '263') {
      if (!this.gen263BlockSize) {
        let t = 6;
        try { t = Math.max(2, Math.min(32, Number(new URL(location.href).searchParams.get('gent')) || t)); } catch {}
        this.gen263BlockSize = t;
      }
      const T = this.gen263BlockSize;
      const bx = Math.floor(cx / T), bz = Math.floor(cz / T);
      const h = ((bx * 73856093) ^ (bz * 19349663)) >>> 0;
      wi = live[h % live.length];
    } else {
      wi = live[Math.floor((this._genSeq - 1) / 2) % live.length];
    }
    const w = this.genWorkers[wi];
    const p = this.genPending.get(token);
    const msg = { type: 'gen', cx, cz, dim, token, fast, t: Date.now() };
    if (p) { p.wi = wi; p.cx = cx; p.cz = cz; p.dim = dim; p.fast = fast; p.t = msg.t; }
    const tp = Date.now();
    w.postMessage(msg);
    if (p) p.postMs = Date.now() - tp;
    return true;
  }

  // ---- shared terrain for the 26.3 pool ----------------------------------
  // A decoration reads the 5x5 terrain around its chunk, and each worker used
  // to build those chunks itself (~3.5 builds per decorated chunk). Workers
  // now report the clean terrain they build and ask for what they lack, so the
  // pool builds each terrain chunk about once. Only pre-decoration copies are
  // shared, and a worker uses a received chunk only where it would have built
  // the same clean chunk, so the decorated bytes do not change.
  gen263TerrainPut(cx, cz, c) {
    const cache = this.gen263Terrain || (this.gen263Terrain = new Map());
    const k = cx + ',' + cz;
    cache.set(k, c);
    const MAX = 384; // ~48 MB of chunk blocks; the live streaming area plus its ring
    while (cache.size > MAX) cache.delete(cache.keys().next().value);
  }

  gen263TerrainGet(cx, cz) {
    const cache = this.gen263Terrain;
    return cache ? cache.get(cx + ',' + cz) || null : null;
  }

  onGenMessage(m, wi = 0) {
    if (!m || typeof m !== 'object') return;
    if (m.type === 'chunk' && m.light) {
      const ls = globalThis.__mcLightStats || (globalThis.__mcLightStats = { chunks: 0, rust: 0, fallback: 0, error: null });
      ls.chunks += m.light.chunks || 0;
      ls.rust += m.light.rust || 0;
      ls.fallback += m.light.fallback || 0;
      if (m.light.error) ls.error = m.light.error;
    }
    if (m.type === 'need') {
      // A worker asked for the terrain ring of one job. Reply with whatever
      // the pool already built; the worker builds the rest locally, exactly
      // as it did before sharing existed.
      const chunks = [];
      for (const key of m.keys || []) {
        if (!Array.isArray(key)) continue;
        const c = this.gen263TerrainGet(key[0], key[1]);
        if (c) chunks.push(c);
      }
      const st = this.gen263Stats;
      if (st) st.terrainGiven = (st.terrainGiven || 0) + chunks.length;
      const w = this.genWorkers[wi];
      if (w) {
        try { w.postMessage({ type: 'terrain', id: m.id, chunks }); } catch {}
      } else {
        // The worker died while waiting: release the job on a live worker so
        // the chunk is not lost.
        const p = m.cx !== undefined ? this.genPending.get(m.id) : null;
        if (p) this.postGen(p.cx, p.cz, p.dim, m.id, !!p.fast);
      }
      return;
    }
    if (m.type === 'built') {
      for (const c of m.chunks || []) this.gen263TerrainPut(c.cx, c.cz, c);
      const st = this.gen263Stats;
      if (st) st.terrainBuiltShared = (st.terrainBuiltShared || 0) + (m.chunks ? m.chunks.length : 0);
      return;
    }
    if (m.type === 'ready') {
      const st0 = this.gen263Stats || (this.gen263Stats = this.newGenStats());
      if (m.initMs) st0.initMs = Math.max(st0.initMs || 0, m.initMs);
      if (m.wasm) {
        if (!st0.wasm) st0.wasm = m.wasm;
        else {
          const prev = st0.wasm, next = { ...m.wasm };
          for (const k of ['density', 'terrain', 'features', 'structures', 'structures2', 'templates', 'templatesPaint', 'nether', 'end', 'convert', 'fluids', 'redstone']) next[k] = !!(prev[k] || next[k]);
          for (const k of ['path', 'terrainError', 'featuresError', 'structuresError', 'structures2Error', 'netherError', 'endError', 'convertError', 'fluidsError', 'redstoneError']) if (prev[k] !== undefined && !next[k]) next[k] = prev[k];
          st0.wasm = next;
        }
      }
      if (this.gen263Log) this.gen263Log.push('[gen263] worker ready' + (m.initMs ? ' init ' + m.initMs + 'ms' : '') + (m.wasm ? ' density=' + (m.wasm.density ? 'wasm' : 'js' + (m.wasm.path ? ' (' + m.wasm.path + ')' : '')) : '') + (m.error ? ' ERROR: ' + String(m.error).slice(0, 300) : ''));
      try { console.log('[gen263] worker ready' + (m.error ? ' ERROR: ' + String(m.error).slice(0, 300) : '')); } catch {}
      if (m.error) this.gen263Error = 'worker init: ' + String(m.error).slice(0, 300);
      const r = this._genReadyRes;
      // ready barrier: pooled workers each echo; startGenWorker counts them
      if (r) { try { r(true, wi); } catch {} }
      return;
    }
    if (m.type !== 'chunk') return;
    const k = m.dim + ':' + m.cx + ',' + m.cz;
    if (this.generator === '263' && this.gen263Log && this.gen263Log.length < 200) {
      this.gen263Log.push('[gen263] ' + (m.error ? 'chunk error ' + m.cx + ',' + m.cz + ': ' + String(m.error).slice(0, 200) : (m.fast ? 'terrain ' : 'decorated ') + m.cx + ',' + m.cz + ' ' + m.ms + 'ms'));
    }
    if (this.generator === '263' && m.error) console.log('[gen263] chunk error ' + m.cx + ',' + m.cz + ': ' + String(m.error).slice(0, 300));
    const pend = this.genPending.get(m.token);
    const s2 = m.stage || {};
    if (!m.error && (m.sections || m.sections263)) {
      const st = this.gen263Stats || (this.gen263Stats = this.newGenStats());
      if (m.wasmUsed && st.wasm) {
        for (const k of ['density', 'terrain', 'features', 'structures', 'structures2', 'nether', 'end', 'convert']) {
          if (m.wasmUsed[k]) st.wasm[k] = true;
        }
      }
      if (m.fast) { st.fast++; st.fastMs += m.ms || 0; } else { st.decorated++; st.decoratedMs += m.ms || 0; }
      st.terrainMs += s2.terrain || 0;
      st.terrainN += s2.terrainN || 0;
      st.featMs += s2.features || 0;
      st.structMs += s2.structures || 0;
      st.convMs += s2.convert || 0;
      st.aquiferRust += s2.aquiferRust || 0;
      st.aquiferJs += s2.aquiferJs || 0;
      st.aquiferMs += s2.aquiferMs || 0;
      st.surfaceRust += s2.surfaceRust || 0;
      st.surfaceJs += s2.surfaceJs || 0;
      st.surfaceMs += s2.surfaceMs || 0;
      st.carverRust += s2.carverRust || 0;
      st.carverJs += s2.carverJs || 0;
      st.carverMs += s2.carverMs || 0;
      if (!m.fast) {
        st.decTerrainMs += s2.terrain || 0;
        st.decTerrainN += s2.terrainN || 0;
        st.decFeatMs += s2.features || 0;
        st.decStructMs += s2.structures || 0;
        st.decConvMs += s2.convert || 0;
      }
      st.queueMs += m.queueMs || 0;
      st.postMs += (pend && pend.postMs) || 0;
      st.samples++;
      // End-to-end: post (main) -> worker start -> chunk back in the page.
      if (pend && pend.t) {
        const lat = Date.now() - pend.t;
        st.latMs += lat;
        if (lat > (st.latMax || 0)) st.latMax = lat;
      }
    } else if (m.error) {
      const st = this.gen263Stats || (this.gen263Stats = this.newGenStats());
      st.errors++;
    }
    if (pend) { this.genPending.delete(m.token); this.genKeys.delete(pend.k); }
    const ex = this.chunks.get(k);
    if (ex) {
      // Upgrade path: a fast base chunk replaced by its exact completion.
      // Delete + re-store so persisted edits re-apply over exact populate
      // and loot tables seed (first-open guards prevent clobber); proximity
      // dedup prevents double structure spawns.
      if (!ex.exact && !m.fast && !m.error && (m.sections || m.sections263)) {
        this.chunks.delete(k);
        this.chunkVer++;
        this.fastKeys.delete(k);
      } else { if (pend && pend.done) { try { pend.done(); } catch {} } return; }
    }
    if (m.error || (!m.sections && !m.sections263)) {
      // Worker failed this chunk: sync fallback (same dim only, to keep
      // getChunk's dim assumptions intact).
      if (m.dim === this.dim) { try { this.sendChunk(m.cx, m.cz); } catch {} }
      if (pend && pend.done) { try { pend.done(); } catch {} }
      return;
    }
    const tMain = Date.now();
    const mdim = m.dim | 0;
    if (mdim === -1 || mdim === 1) {
      const dp = m.dimPath === 'rust' ? 'rust' : 'js';
      this.noteDimPath(mdim, dp, m.cx | 0, m.cz | 0, m.dimError || null);
    }
    const g = { sections: m.sections || null, sections263: m.sections263 || m.nativeSections || null, biomes: m.biomes, biomes263: m.biomes263 || m.nativeBiomes || null, nativeBiomes: m.nativeBiomes || null, minY: m.minY, height: m.height, stateFormat: m.stateFormat || (m.sections263 ? 'mc263' : undefined), chestLoot: m.chestLoot, spawns: m.spawns, tileLoot: m.tileLoot, spawners: m.spawners, structures: m.structures || { starts: {}, References: {} }, fast: !!m.fast,
      structureBlockEntities: m.structureBlockEntities || [], structureChests: m.structureChests || [],
      structureSpawners: m.structureSpawners || [], structureEntities: m.structureEntities || [],
      templateInfo: m.templateInfo || null };
    if (m.biomesGrid263 && m.biomesGrid263.length === 1536) g.biomes263 = m.biomesGrid263;
    // Count structures2 for this real target chunk once. Prefer the worker's
    // explicit per-chunk table; older workers only send stage deltas. Keep the
    // normalized contribution on g so the spawn-cache prewarm can persist it.
    const s2c = m.s2Chunk || ((m.dim | 0) === -1
      ? { chunks: s2.s2NetherChunks, placed: s2.s2NetherPlaced, blocks: s2.s2NetherBlocks, starts: s2.s2NetherStarts }
      : ((m.dim | 0) === 1
        ? { chunks: s2.s2EndChunks, placed: s2.s2EndPlaced, blocks: s2.s2EndBlocks, starts: s2.s2EndStarts }
        : { chunks: s2.s2Chunks, placed: s2.s2Placed, blocks: s2.s2Blocks, starts: s2.s2Starts }));
    if (s2c && (m.s2Chunk || s2c.chunks || s2c.placed || s2c.blocks || s2c.starts)) {
      g.s2Chunk = { chunks: s2c.chunks | 0, placed: s2c.placed | 0, blocks: s2c.blocks | 0, starts: s2c.starts | 0 };
      if (g.s2Chunk.chunks || g.s2Chunk.placed || g.s2Chunk.blocks || g.s2Chunk.starts) {
        this.applyS2ChunkStats(m.dim | 0, m.cx, m.cz, g.s2Chunk);
      }
    }
    this.storeChunk(m.cx, m.cz, m.dim, g);
    // Only send chunks for the live dimension; foreign-dim completions
    // (arrived after travel) are stored silently. Worker-serialized bytes
    // ride along so the main thread skips the ~4-8ms serialize.
    if (m.dim === this.dim) {
      // Worker bytes are pristine (seed-only; no edit overlay). Chunks with
      // persisted edits must serialize from the store (edits overlaid above),
      // or the client would see pre-edit terrain until a block change heals it.
      const ek = m.dim + ':' + m.cx + ',' + m.cz;
      const ee = this.edits.get(ek);
      if (m.data && m.bitMap !== undefined && !(ee && ee.size)) this.sendStoredChunk(m.cx, m.cz, { data: m.data, bitMap: m.bitMap });
      else this.sendStoredChunk(m.cx, m.cz);
    }
    if (this.gen263Stats) this.gen263Stats.mainMs += Date.now() - tMain;
    if (pend && pend.done) { try { pend.done(); } catch {} }
  }

  async startGenWorker() {
    this.stopGenWorker();
    // Pool width scales with cores (powerful devices stream far faster);
    // mesh workers run off-thread too, so leave headroom: cores-1, 2..10.
    let cores = 4;
    try { cores = (typeof navigator !== 'undefined' && navigator.hardwareConcurrency) || 4; } catch { cores = 4; }
    const COUNT = Math.max(2, Math.min(10, (cores || 4) - 1));
    try {
      // Single-file builds embed a classic (IIFE) gen bundle as source text
      // (window.__mcGenWorkerCode): data:-URL classic workers boot on file://
      // pages, where Chrome refuses blob: workers from the opaque origin and
      // worldgen would silently fall back to the slow synchronous path. The
      // dev/preview path below is unchanged.
      const emb = (typeof window !== 'undefined' && typeof window.__mcGenWorkerCode === 'string' && window.__mcGenWorkerCode.length > 10000) ? window.__mcGenWorkerCode : null;
      // The singleplayer module bundle sets __mcGenWorkerCode from its own
      // gen-worker-src.js copy; the single-file build sets it inline. When
      // neither is present (hosted dev build) the fetch below is used.
      let makeWorker = null;
      if (emb) {
        const dataUrl = 'data:text/javascript;charset=utf-8,' + encodeURIComponent(emb);
        makeWorker = () => new Worker(dataUrl);
      } else {
        const url = new URL('./gen-bundle.js', import.meta.url);
        const code = await (await fetch(url)).text();
        if (!code || code.length < 10000 || typeof Worker === 'undefined') return false;
        const blobUrl = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
        makeWorker = () => new Worker(blobUrl, { type: 'module' });
      }
      if (typeof Worker === 'undefined') return false;
      const seen = new Set();
      for (let i = 0; i < COUNT; i++) {
        const w = makeWorker();
        const wi = this.genWorkers.length;
        this.genWorkers.push(w);
        w.onmessage = (e) => this.onGenMessage(e.data, wi);
        w.onerror = () => this.dropGenWorker(wi);
        w.postMessage({ type: 'init', seed: this.seed, structures: this.generateStructures, worldType: this.worldType, generatorOptions: this.generatorOptions, blocksJson: this.blocks,
          gen263: this.generator === '263' ? { data: gen263Data, blocks263: blocks263Data, biomes263: biomes263Data, blocks18: this.blocks, biomes18: this.gen263Biomes18, templatePack: this.gen263TemplatePack || null, templatePaintPack: this.gen263TemplatePaintPack || null } : null });
      }
      // init is processed before any gen (each worker is FIFO); wait for
      // the ready echoes before issuing work. Partial pool still wins.
      const self = this;
      const ready = await new Promise((res) => {
        const to = setTimeout(() => { self._genReadyRes = null; res(self.genWorkers.some(Boolean)); }, 20000);
        self._genReadyRes = (ok, wi) => {
          if (ok) seen.add(wi);
          const live = self.genWorkers.filter(Boolean).length;
          if (seen.size >= live) { clearTimeout(to); self._genReadyRes = null; res(true); }
        };
      });
      this._genReadyRes = null;
      if (!ready || !this.genWorkers.some(Boolean)) { this.stopGenWorker(); return false; }
      // prune dead slots (a worker that died during init), then rebind every
      // survivor's handlers to its new index: the closures captured the
      // pre-filter slot, and genPending.wi is assigned from the live list.
      this.genWorkers = this.genWorkers.filter(Boolean);
      this.genWorkers.forEach((w, i) => {
        w.onmessage = (e) => this.onGenMessage(e.data, i);
        w.onerror = () => this.dropGenWorker(i);
      });
      return true;
    } catch {
      this.stopGenWorker();
      return false;
    }
  }

  unloadChunk(cx, cz) {
    this.send({ name: 'map_chunk', x: cx, z: cz, groundUp: true, bitMap: 0, chunkData: new Uint8Array(0) });
    const gone = this.chunks.get(this.key(cx, cz));
    if (gone) this.rememberEvicted(this.key(cx, cz), gone);
    // a chunk that holds containers or items stays in memory even when the
    // player walks away, so its contents are never lost
    if (gone && this.chunkHasContainers(cx, cz)) { this.chunkVer++; this.clientChunks.delete(this.key(cx, cz)); return; }
    this.chunks.delete(this.key(cx, cz));
    this.chunkVer++;
    this.clientChunks.delete(this.key(cx, cz));
    this.fastKeys.delete(this.dim + ':' + cx + ',' + cz);
  }

  // Load cached spawn chunks for this seed/options into the server if the
  // cache exists and the device has enough memory. Never throws and never
  // replaces existing (saved) chunks.
  async loadSpawnCache() {
    if (this.generator !== '263' || !this.kv) return { ok: false, reason: 'no-kv' };
    const cache = new SpawnCache({ kv: this.kv, root: this.root });
    const sig = spawnCacheSignature({
      seed: this.seed, generator: '263', worldType: this.worldType || 'default',
      generatorOptions: this.generatorOptions || '', generateStructures: this.generateStructures !== false,
    });
    const sp = this.spawn && Number.isFinite(this.spawn.x) ? this.spawn : { x: 8, z: 8 };
    const center = { cx: Math.floor(sp.x / 16), cz: Math.floor(sp.z / 16) };
    try {
      const res = await cache.loadIntoServer(sig, this, { center, strictCenter: true });
      this._spawnCacheLoad = res;
      return res;
    } catch (e) {
      return { ok: false, reason: 'load-error', error: String((e && e.message) || e) };
    }
  }

  // Generate the 5x5 spawn area ahead of the player through the normal
  // worker pool, nearest first, without blocking login. Low-memory devices
  // skip it and keep the tick stream's normal radius-by-radius behaviour.
  prewarmSpawn(opts = {}) {
    if (this.generator !== '263' || this._genBenchOn) return Promise.resolve({ ok: false, reason: 'unsupported' });
    if (!(this.genWorkers || []).some(Boolean)) return Promise.resolve({ ok: false, reason: 'no-workers' });
    let lowMem = false;
    try {
      const dm = typeof navigator !== 'undefined' && Number(navigator.deviceMemory);
      if (Number.isFinite(dm) && dm > 0 && dm <= 2) lowMem = true;
      const pm = typeof performance !== 'undefined' && performance.memory;
      const lim = pm && Number(pm.jsHeapSizeLimit);
      if (Number.isFinite(lim) && lim > 0 && lim < 512 * 1024 * 1024) lowMem = true;
    } catch {}
    if (lowMem) return Promise.resolve({ ok: false, reason: 'low-memory' });
    const radius = Math.max(0, Math.min(2, Math.floor(Number(opts.radius) || 0)));
    const sp = this.spawn && Number.isFinite(this.spawn.x) ? this.spawn : { x: 8, z: 8 };
    const cx = Math.floor(sp.x / 16), cz = Math.floor(sp.z / 16);
    const plan = spawnPregenOrder(cx, cz, { radius, maxChunks: (2 * radius + 1) ** 2 });
    const timeoutMs = Math.max(1000, Math.min(60000, Number(opts.timeoutMs) || 30000));
    return this.streamAround(cx, cz, radius, true, { noUnload: opts.noUnload !== false, timeoutMs })
      .then(() => ({ ok: true, radius, planned: plan.length, chunks: this.chunks.size }))
      .catch((e) => ({ ok: false, reason: 'error', error: String((e && e.message) || e) }));
  }

  async streamAround(ccx, ccz, radius, fast = false, opts = {}) {
    const playerX = Number.isFinite(opts.playerX) ? opts.playerX
      : (this.running && this.pos && Number.isFinite(this.pos.x) ? this.pos.x : ccx * 16 + 8);
    const playerZ = Number.isFinite(opts.playerZ) ? opts.playerZ
      : (this.running && this.pos && Number.isFinite(this.pos.z) ? this.pos.z : ccz * 16 + 8);
    const desired = orderedChunks(ccx, ccz, radius, { playerX, playerZ });
    const order = [];
    let sentExisting = 0;
    for (const d of desired) {
      const k = this.key(d.cx, d.cz);
      if (this.chunks.has(k)) {
        // Already stored (warm pregen, spawn cache or a save): send it to the
        // live client if it has not received it yet. Warm servers have no
        // connection yet, so this is a no-op while preparing.
        if (this.conn && !this.clientChunks.has(k)) {
          try { this.sendStoredChunk(d.cx, d.cz); sentExisting++; } catch {}
        }
      } else if (!this.genKeys.has(k)) {
        order.push([d.cx, d.cz]);
      }
    }
    if (this.genWorkers.length && order.length) {
      // Fire the whole batch across the pool (completions arrive in any
      // order and send themselves); the main thread stays free so the
      // loading screen animates and frames keep flowing.
      await new Promise((resolve) => {
        const timeoutMs = Math.max(1000, Math.min(180000, Number(opts.timeoutMs) || 120000));
        const to = setTimeout(resolve, timeoutMs); // fail open: tick path resumes
        let remaining = order.length;
        const done = () => { if (--remaining <= 0) { clearTimeout(to); resolve(); } };
        for (const [cx, cz] of order) {
          const k = this.dim + ':' + cx + ',' + cz;
          const token = ++this.genToken;
          // 26.3: the 3x3 under the player is asked for decorated straight
          // away. That one request already builds the 5x5 terrain ring the
          // workers keep cached, so the neighbouring decorations that follow
          // reuse it instead of each rebuilding cold terrain.
          const ring = Math.max(Math.abs(cx - ccx), Math.abs(cz - ccz));
          const wantFast = fast && !(this.generator === '263' && ring <= 1);
          this.genPending.set(token, { k, done, cx, cz, dim: this.dim, fast: wantFast });
          this.genKeys.add(k);
          this.postGen(cx, cz, this.dim, token, wantFast);
        }
      });
    } else {
      for (const [cx, cz] of order) {
        if (!this.chunks.has(this.key(cx, cz)) && !this.genKeys.has(this.key(cx, cz))) this.sendChunk(cx, cz);
        await new Promise((r) => setTimeout(r, 0)); // yield: keeps loading screen alive
      }
    }
    // unload far (background spawn pregen leaves the tick stream's radius intact)
    if (!opts.noUnload) {
      for (const k of [...this.chunks.keys()]) {
        const [cx, cz] = k.split(':')[1].split(',').map(Number);
        if (Math.max(Math.abs(cx - ccx), Math.abs(cz - ccz)) > radius + 1) this.unloadChunk(cx, cz);
      }
    }
    return { sentExisting, requested: order.length };
  }

  // Feet can stand at (x, y, z): a real block under, two air above, and
  // nothing that hurts or that is not ground (water, lava, cactus, magma,
  // leaves/logs, fire). Vanilla WorldServer.createSpawnPosition/PlayerSpawnFinder.
  standableAt(x, y, z) {
    // logs/leaves are solid and walkable: only the surface SCAN avoids trees
    const BAD_UNDER = new Set([B.WATER, B.WATER_S, 10, B.LAVA_S, B.BUBBLE, B.CACTUS, B.MAGMA, B.FIRE, B.ICE, 212]);
    if (y < -63 || y > 319) return false;
    const under = idOf(this.getBlock(x, y - 1, z));
    if (!under || BAD_UNDER.has(under)) return false;
    if (idOf(this.getBlock(x, y, z)) !== 0 || idOf(this.getBlock(x, y + 1, z)) !== 0) return false;
    // no water at head height either (a player dropped in a pool drowns)
    if (this.waterAt(x + 0.5, y, z + 0.5) || this.waterAt(x + 0.5, y + 1, z + 0.5)) return false;
    return true;
  }

  // Nudge the worldgen-picked spawn to the true surface: genChunk output
  // includes trees/decor, so scan for real top-solid ground with 2 air above.
  // Three passes: flat open ground, then any standable non-tree ground, then
  // trees allowed. Walk outward in a spiral up to a large radius instead of
  // falling back to the origin when the near field is water/air.
  resolveSpawn() {
    const gx = Math.floor(this.spawn.x), gz = Math.floor(this.spawn.z);
    const MAX_R = 512;
    const search = (maxR) => {
      for (let pass = 0; pass < 3; pass++) {
        for (let r = 0; r <= maxR; r++) {
          const nA = r === 0 ? 1 : 16;
          for (let a = 0; a < nA; a++) {
            const x = gx + (r === 0 ? 0 : Math.round(Math.cos(a / nA * Math.PI * 2) * r));
            const z = gz + (r === 0 ? 0 : Math.round(Math.sin(a / nA * Math.PI * 2) * r));
            const y = this.topSolid(x, z);
            if (y === null || y < -63 || y > 319) continue;
            const top = idOf(this.getBlock(x, y, z));
            if (top === B.WATER || top === B.WATER_S || top === 10 || top === B.LAVA_S) continue;
            // only solid full blocks may be under the feet (no grass, flowers,
            // dead bushes, saplings, tallgrass)
            if (top === B.TALLGRASS || top === B.DEADBUSH || top === B.FLOWER_Y || top === B.FLOWER_R || top === B.SAPLING || top === 6) continue;
            if (idOf(this.getBlock(x, y + 1, z)) !== 0 || idOf(this.getBlock(x, y + 2, z)) !== 0) continue;
            if (pass === 0) {
              // flat open ground: neighbors near-level with air above them too
              let flat = true;
              for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
                const ny = this.topSolid(x + dx, z + dz);
                if (ny === null || Math.abs(ny - y) > 2) { flat = false; break; }
                if (idOf(this.getBlock(x + dx, ny + 1, z + dz)) !== 0 || idOf(this.getBlock(x + dx, ny + 2, z + dz)) !== 0) { flat = false; break; }
              }
              if (!flat) continue;
            }
            if (pass < 2 && (top === B.LOG || top === B.LOG2 || top === B.LEAVES || top === B.LEAVES2)) continue;
            if (!this.standableAt(x, y + 1, z)) continue;
            // Account for the decoration pass (plants, trees) so the chosen
            // spot is still clear at the feet and head after the chunk is
            // decorated, not just on the terrain-only pass. If the chunk is
            // already exact (warm pregen/spawn cache/worker), its decoration
            // is already applied: do not regenerate it on the main thread.
            const scx = Math.floor(x / 16), scz = Math.floor(z / 16);
            const sc = this.chunks && typeof this.chunks.get === 'function' ? this.chunks.get(this.key(scx, scz)) : null;
            if (!sc || !sc.exact) {
              try { this.decorateChunk(scx, scz); } catch {}
            }
            const yd = this.topSolid(x, z);
            if (yd !== y) continue;
            const topd = idOf(this.getBlock(x, yd, z));
            if (topd === B.TALLGRASS || topd === B.DEADBUSH || topd === B.FLOWER_Y || topd === B.FLOWER_R || topd === B.SAPLING || topd === 6) continue;
            if (idOf(this.getBlock(x, y + 1, z)) !== 0 || idOf(this.getBlock(x, y + 2, z)) !== 0) continue;
            if (!this.standableAt(x, y + 1, z)) continue;
            this.spawn = { x: x + 0.5, y: y + 1, z: z + 0.5 };
            return true;
          }
        }
      }
    return false;
    };
    if (search(128)) return true;
    if (search(MAX_R)) return true;
    return false;
  }

  // Build the 26.3 generator from the packed datapack and swap it in. The
  // streaming path uses the density + aquifer + carver pass (terrain and
  // caves); the full ore/structure decoration pass is exposed as genChunkExact
  // because it costs seconds per chunk (measured in tests/test-gen263-adapter).
  // Build the 26.3 generator from the datapack that ships in the core bundle
  // (no fetch), and swap it in. Cached per process: the heavy 26.3 tables
  // parse once.
  // Fetch the 26.3 datapack once per page (served from data/, cached by the
  // browser and by this promise), then build the generator. Never blocks the
  // title screen: only a world that asks for 26.3 waits, behind the normal
  // downloading-terrain screen.
  // ?terrain=js forces the JS terrain stage; anything else lets the Rust
  // terrain26_chunk path run when the core has it.
  gen263TerrainPath() {
    try { return new URL(location.href).searchParams.get('terrain') || 'auto'; } catch { return 'auto'; }
  }

  // One flag for the overworld surface/carver/aquifer trio: ?carve=js (or
  // ?aquifer=js / ?surface=js / ?terrain=js) keeps their JS path. Anything
  // else runs all three standalone Rust stages for every overworld chunk.
  gen263CarvePath() {
    try {
      const q = new URL(location.href).searchParams;
      for (const k of ['carve', 'aquifer', 'surface', 'terrain']) {
        if (q.get(k) === 'js') return 'js';
      }
      return 'auto';
    } catch { return 'auto'; }
  }

  // ?features=js forces the JS decoration stage; anything else lets the Rust
  // features26_chunk path run for every placed feature the table supports.
  gen263FeaturesPath() {
    try { return new URL(location.href).searchParams.get('features') || 'auto'; } catch { return 'auto'; }
  }

  // ?structures=js forces the JS structure pass; anything else lets the Rust
  // structures26_chunk path run when the core and tables have it.
  gen263StructuresPath() {
    try { return new URL(location.href).searchParams.get('structures') || 'auto'; } catch { return 'auto'; }
  }

  // ?structures2=js skips the 26.3 modern-structures module (stronghold,
  // ancient city, mansion, trail ruins, nether/end structures).
  gen263Structures2Path() {
    try { return new URL(location.href).searchParams.get('structures2') || 'auto'; } catch { return 'auto'; }
  }

  // ?nether=js and ?end=js keep the legacy 1.8 JS generator for that
  // dimension; anything else runs the native 26.3 nether26/end26 stages.
  gen263NetherPath() {
    try { return new URL(location.href).searchParams.get('nether') === 'js' ? 'js' : 'auto'; } catch { return 'auto'; }
  }

  gen263EndPath() {
    try { return new URL(location.href).searchParams.get('end') === 'js' ? 'js' : 'auto'; } catch { return 'auto'; }
  }

  // ?convert=js forces the JS block-state conversion; anything else lets the
  // Rust convert26_chunk path run when the core and tables have it.
  gen263ConvertPath() {
    try { return new URL(location.href).searchParams.get('convert') || 'auto'; } catch { return 'auto'; }
  }

  // Fetch the real 26.3 structure template pack once per page. Shipped as
  // data/structure-templates.bin; the raw assets path is a fallback for dev
  // trees. Returns null when fetch is unavailable or both URLs fail, so the
  // generator keeps its procedural structure fallback instead of breaking.
  fetchTemplatePack() {
    if (!this._templatePackPromise) {
      this._templatePackPromise = (async () => {
        if (typeof fetch !== 'function' || typeof location === 'undefined') return null;
        const urls = ['data/structure-templates.bin', 'assets/minecraft/structure-templates.bin'];
        for (const rel of urls) {
          try {
            const r = await fetch(new URL(rel, location.href));
            if (!r || !r.ok) continue;
            const buf = await r.arrayBuffer();
            if (!buf || buf.byteLength < 12) continue;
            const b = new Uint8Array(buf);
            const magic = String.fromCharCode(b[0], b[1], b[2], b[3], b[4], b[5], b[6], b[7]);
            if (magic !== 'MCT263P1') continue;
            return b;
          } catch {}
        }
        try { console.log('[gen263] structure template pack unavailable; using procedural structures'); } catch {}
        return null;
      })();
    }
    return this._templatePackPromise;
  }

  // Fetch the compiled Rust template painter pack (all 26.3 templates + the
  // orientation table). Shipped as data/structure-templates-paint.bin; the
  // raw assets path is the dev-tree fallback. Returns null when unavailable so
  // the template pass stays on JS and flags every fallback.
  fetchTemplatePaintPack() {
    if (!this._templatePaintPackPromise) {
      this._templatePaintPackPromise = (async () => {
        if (typeof fetch !== 'function' || typeof location === 'undefined') return null;
        const urls = ['data/structure-templates-paint.bin', 'assets/minecraft/structure-templates-paint.bin'];
        for (const rel of urls) {
          try {
            const r = await fetch(new URL(rel, location.href));
            if (!r || !r.ok) continue;
            const buf = await r.arrayBuffer();
            if (!buf || buf.byteLength < 64) continue;
            const b = new Uint8Array(buf);
            const magic = String.fromCharCode(b[0], b[1], b[2], b[3], b[4], b[5], b[6], b[7]);
            if (magic !== 'MCT263R1') continue;
            return b;
          } catch {}
        }
        try { console.log('[gen263] template paint pack unavailable; template painter stays on JS'); } catch {}
        return null;
      })();
    }
    return this._templatePaintPackPromise;
  }

  fetchGen263() {
    if (!this._gen263Promise) {
      const get = async (n) => {
        const r = await fetch(new URL('data/' + n, location.href));
        if (!r.ok) throw new Error(n + ' HTTP ' + r.status);
        return r.json();
      };
      const getBin = async (n) => {
        try {
          const r = await fetch(new URL('data/' + n, location.href));
          if (!r.ok) return null;
          return new Uint8Array(await r.arrayBuffer());
        } catch { return null; }
      };
      this._gen263Promise = Promise.all([
        get('gen263.json'), get('mc263-blocks.json'), get('mc263-biomes.json'),
        getBin('mc263-structures2.bin'), this.fetchTemplatePack(), this.fetchTemplatePaintPack(),
      ])
        .then(([data, blocks263, biomes263, structure2Tables, templatePack, templatePaintPack]) => {
          // the POI table reads the modern block ids from here
          this.blocks263 = blocks263;
          this.biomes263 = biomes263;
          this.gen263Data = data;
          this.gen263Structure2Tables = structure2Tables;
          this.gen263TemplatePack = templatePack || null;
          this.gen263TemplatePaintPack = templatePaintPack || null;
          this._poiTable = null;
          return { data, blocks263, biomes263, structure2Tables, templatePack: templatePack || null, templatePaintPack: templatePaintPack || null };
        });
    }
    return this._gen263Promise;
  }

  async enableGen263() {
    try {
      const { data: gen263Data, blocks263: blocks263Data, biomes263: biomes263Data, structure2Tables: structure2TablesData, templatePack: templatePackData, templatePaintPack: templatePaintPackData } = await this.fetchGen263();
      if (!gen263Data || !blocks263Data || !biomes263Data) throw new Error('26.3 datapack missing');
      const t0 = Date.now();
      const adapter = createGenerator263Adapter({
        seed: this.seed,
        data: gen263Data, blocks263: blocks263Data, biomes263: biomes263Data,
        blocks18: this.blocks,
        biomes18: this.game.assets.data.biomes,
        structures: this.generateStructures !== false,
        worldType: this.worldType || 'default', generatorOptions: this.generatorOptions || '',
        terrainPath: this.gen263TerrainPath(),
        carvePath: this.gen263CarvePath(),
        featuresPath: this.gen263FeaturesPath(),
        structuresPath: this.gen263StructuresPath(),
        structures2Path: this.gen263Structures2Path(),
        structure2Tables: structure2TablesData,
        templatePack: templatePackData || null,
        templatePaintPack: templatePaintPackData || null,
        convertPath: this.gen263ConvertPath(),
      });
      this.gen263Biomes18 = this.game.assets.data.biomes;
      this.gen263BuildMs = Date.now() - t0;
      this.gen263 = adapter;
      // Any nether/end generator built before the 26.3 tables arrived must be
      // rebuilt so it gets the native stage inputs (tables + state table).
      this.netherGen = null;
      this.endGen = null;
      this.gen263DimErrors = {};
      // main-thread streaming: keep the ring inside the frame budget
      this.streamR = Math.min(this.streamR || 4, 3);
      // decorated chunks cost seconds, so only decorate the near field
      this.exactR = Math.min(this.exactR || 16, 6);
      this.gen = {
        seed: adapter.seed,
        kind: '263',
        biomeAt: (x, z) => adapter.biomeAt(x, z),
        heightAt: (x, z) => adapter.heightAt(x, z),
        findSpawn: () => adapter.findSpawn(),
        monumentNear: () => false,
        nearestStronghold: () => null,
        genChunkBase: (cx, cz) => adapter.genChunkBase(cx, cz),
        genChunkBaseNative: (cx, cz) => (adapter.genChunkBaseNative ? adapter.genChunkBaseNative(cx, cz) : null),
        // Native-state variants: 24 sections of 26.3 global state ids.
        genChunkNative: (cx, cz) => (adapter.genChunkNative ? adapter.genChunkNative(cx, cz) : null),
        // Sync fallback (no workers): terrain + caves. The exact/decorated
        // pass costs ~2.4 s and is only used by the pool and the dev API.
        genChunk: (cx, cz) => adapter.genChunkBase(cx, cz),
        genChunkExact: (cx, cz) => adapter.genChunk(cx, cz),
        genChunkNativeExact: (cx, cz) => (adapter.genChunkNative ? adapter.genChunkNative(cx, cz) : null),
      };
      this.gen263Error = null;
      return true;
    } catch (e) {
      this.gen263Error = String((e && e.message) || e);
      return false;
    }
  }

  // ---- developer console (not shown in any UI) ---------------------------
  // window.mcjsserver.testplace(0, 64, 0, 'tnt') etc. Available on every
  // local server so a live tab can be driven without cheats or a player UI.
  buildTestApi() {
    const s = this;
    const hashChunk = (c) => {
      let h = 2166136261 >>> 0;
      const secs = c.sections263 || c.sections || c.secs || [];
      for (const sec of secs) {
        if (!sec) { h = Math.imul(h ^ 7, 16777619) >>> 0; continue; }
        for (let i = 0; i < 4096; i++) h = Math.imul(h ^ sec[i], 16777619) >>> 0;
      }
      const b = c.biomes263 || c.biomes || [];
      for (let i = 0; i < b.length; i++) h = Math.imul(h ^ b[i], 16777619) >>> 0;
      return h.toString(16);
    };
    const idByName = (name) => {
      const key = String(name).replace('minecraft:', '').replace(/ /g, '_').toLowerCase();
      const list = s.blocks || [];
      for (let i = 0; i < list.length; i++) if (list[i] && list[i].name === key) return i;
      // 26.3 wood names (oak_log, oak_fence, ...) map to the 1.8 base names
      if (key.startsWith('oak_')) {
        const base = key.slice(4);
        for (let i = 0; i < list.length; i++) if (list[i] && list[i].name === base) return i;
      }
      return -1;
    };
    const api = {
      server: s,
      generator() {
        return { kind: s.generator, error: s.gen263Error || null, seed: s.seed,
          buildMs: s.gen263BuildMs || 0, hasExact: !!(s.gen && s.gen.genChunkExact),
          workers: (s.genWorkers || []).filter(Boolean).length, exactSync: !!s.exactSync };
      },
      gen263log() { return (s.gen263Log || []).slice(-40); },
      // Measured worldgen throughput of the worker pool: chunks per second
      // since the pool started, and the mean worker time per chunk.
      genStats() { return s.genStats(); },
      genBench(n, opts) { return s.genBench(n, opts); },
      chunkMs(cx = Math.floor(s.pos.x / 16), cz = Math.floor(s.pos.z / 16), exact = false) {
        const fn = exact ? s.gen.genChunkExact : s.gen.genChunkBase;
        const t0 = Date.now(); fn(cx | 0, cz | 0);
        return { exact: !!exact, ms: Date.now() - t0 };
      },
      genChunkExact(cx, cz) {
        const t0 = Date.now();
        const ch = s.gen.genChunkExact(cx | 0, cz | 0);
        let solid = 0, ores = 0;
        const secs = ch.sections263 || ch.sections || [];
        for (const sec of secs) {
          if (!sec) continue;
          for (let i = 0; i < sec.length; i++) {
            const cell = ch.sections263 ? s.legacyCellForState263(sec[i]) : sec[i];
            const id = cell >> 4;
            if (!id) continue;
            solid++;
            if ([14, 15, 16, 21, 56, 73, 129, 153].includes(id)) ores++;
          }
        }
        return { ms: Date.now() - t0, solid, ores, biomes: Array.from(ch.biomes.slice(0, 8)) };
      },
      state() {
        const p = s.pos;
        const fy = Math.floor(p.y);
        const under = idOf(s.getBlock(Math.floor(p.x), fy - 1, Math.floor(p.z)));
        return {
          running: !!s.running, dim: s.dim, tickN: s.tickN, gameMode: s.gameMode,
          health: s.health, food: s.food, pos: { x: p.x, y: p.y, z: p.z, onGround: !!p.onGround },
          spawn: { ...s.spawn }, spawnYaw: s.spawnYaw || 0,
          feet: idOf(s.getBlock(Math.floor(p.x), fy, Math.floor(p.z))),
          under: (s.blocks && s.blocks[under]) ? s.blocks[under].name : null,
          biome: s.gen && s.gen.biomeAt ? s.gen.biomeAt(Math.floor(p.x), Math.floor(p.z)) : null,
          raining: !!s.raining, time: Math.floor(s.time),
        };
      },
      // Read or write one block. Reading is `mcjsserver.block(x,y,z).name`;
      // writing is `mcjsserver.block(x,y,z).name = 'stone'` (or .id/.state/
      // .meta). The setters place the block, so a console reader can also be
      // used as a writer — a plain snapshot here made the write a silent no-op.
      block(x, y, z) {
        const bx = x | 0, by = y | 0, bz = z | 0;
        const read = () => {
          const state = s.getBlock(bx, by, bz);
          const id = idOf(state);
          return { id, name: (s.blocks && s.blocks[id]) ? s.blocks[id].name : null, meta: metaOf(state), state };
        };
        const put = (id, meta) => {
          if (!(id > 0)) throw new Error('block(): bad block id ' + id);
          s.setBlock(bx, by, bz, st(id, meta & 15), { noGravity: true });
        };
        return {
          get id() { return read().id; },
          get name() { return read().name; },
          get meta() { return read().meta; },
          get state() { return read().state; },
          set name(v) {
            const id = idByName(v);
            if (id < 0) throw new Error('block(): unknown block ' + v);
            put(id, 0);
          },
          set id(v) { put(v | 0, 0); },
          set state(v) { const id = idOf(v | 0); put(id, metaOf(v | 0)); },
          set meta(v) { put(idOf(s.getBlock(bx, by, bz)), v); },
        };
      },
      testplace(x, y, z, name, meta = 0) {
        const id = idByName(name);
        if (id < 0) return { ok: false, error: 'unknown block ' + name };
        s.setBlock(x | 0, y | 0, z | 0, st(id, meta & 15), { noGravity: true });
        return { ok: true, id };
      },
      testpos(x, y, z) {
        s.pos = { ...s.pos, x, y, z, onGround: false };
        s.fallStart = null;
        const cx = Math.floor(x / 16), cz = Math.floor(z / 16);
        s.getChunk(cx, cz);
        s.send({ name: 'position', x, y, z, yaw: s.pos.yaw || 0, pitch: 0, flags: 0 });
        return { x, y, z };
      },
      health(n) {
        s.health = Math.max(0, Math.min(20, n | 0));
        s.send({ name: 'update_health', health: s.health, food: s.food, foodSaturation: s.sat });
        return s.health;
      },
      god(on = true) {
        s.testNoHarm = !!on;
        s.health = 20;
        s.send({ name: 'update_health', health: 20, food: s.food, foodSaturation: s.sat });
        return s.testNoHarm;
      },
      creative(on = true) {
        s.gameMode = on ? 1 : 0;
        s.send({ name: 'change_game_mode', gameMode: s.gameMode, hardcore: !!s.hardcore });
        s.send({ name: 'abilities', flags: on ? 15 : 0, flyingSpeed: 0.05, walkingSpeed: 0.1 });
        return s.gameMode;
      },
      give(name, count = 1, damage = 0) {
        // same lookup as /give: mod items answer by id, flat name or qualified id
        const id = s.itemIdByName ? s.itemIdByName(name) : idByName(name);
        if (id < 0) return { ok: false, error: 'unknown item ' + name };
        const it = s.normalizeItem263 ? s.normalizeItem263({ id, count: count | 0, damage: damage | 0, nbt: null }) : { id, count: count | 0, damage: damage | 0, nbt: null };
        s.sinv.main[s.game.heldSlot] = it;
        s.syncInventory();
        return { ok: true, item: it };
      },
      igniteTNT(x, y, z) {
        api.testplace(x, y, z, 'tnt');
        s.igniteTNT(x | 0, y | 0, z | 0);
        return { ok: true, tnt: s.tnts ? s.tnts.size : 0 };
      },
      explode(x, y, z, power = 4) { s.explode(x, y, z, power); return { ok: true }; },
      tick(n = 1) { for (let i = 0; i < (n | 0); i++) s.tick(); return s.tickN; },
      save() { s.persist(); return { ok: true, saveN: s.saveN }; },
      // real save files from the dev console
      saveFormat() {
        return { format: s.saveFormat ?? 1, restoredChunks: s.restoredChunks || 0,
          chunks: s.allChunks().length, dirty: (s.dirtyChunks && s.dirtyChunks.size) || 0,
          saved: s.lastSavedChunks || 0 };
      },
      exportZip() {
        const { bytes, manifest } = s.exportArchive();
        return { bytes: bytes.length, base64: encodeBase64(bytes), manifest };
      },
      importZip(base64) {
        const { save, chunks, manifest } = s.importArchive(decodeBase64(base64));
        const c0 = chunks[0];
        return {
          name: save.name, seed: save.seed, spawn: save.spawn, chunks: chunks.length, manifest,
          chunk: c0 ? { cx: c0.cx, cz: c0.cz, hash: hashChunk(c0) } : null,
        };
      },
      async saveInfo() {
        const saved = s.kv ? await s.kv.get(s.worldKey) : null;
        const out = {
          format: saved ? saved.saveFormat : 0,
          savedChunks: saved ? saved.savedChunks : 0,
          levelDat: saved && saved.levelDat ? Math.ceil(saved.levelDat.length * 3 / 4) : 0,
          regions: [],
          totalRegionBytes: 0,
        };
        if (saved && saved.regions) {
          for (const [name, b64] of Object.entries(saved.regions)) {
            const bytes = Math.ceil(b64.length * 3 / 4);
            out.regions.push({ name, bytes, chunks: 0 });
            out.totalRegionBytes += bytes;
          }
        }
        return out;
      },
      chunkHash(cx = 0, cz = 0) {
        const c = s.chunks.get(s.dim + ':' + cx + ',' + cz);
        return c ? hashChunk(c) : null;
      },
      reloadPage() { s.persist(); if (typeof location !== 'undefined') location.reload(); },
      scan(name, radius = 8) {
        const id = idByName(name);
        if (id < 0) return [];
        const out = [];
        const px = Math.floor(s.pos.x), py = Math.floor(s.pos.y), pz = Math.floor(s.pos.z);
        for (let dx = -radius; dx <= radius; dx++) for (let dy = -radius; dy <= radius; dy++) for (let dz = -radius; dz <= radius; dz++) {
          const x = px + dx, y = py + dy, z = pz + dz;
          if (idOf(s.getBlock(x, y, z)) === id) out.push({ x, y, z });
        }
        return out;
      },
      biomeName() {
        if (!s.gen || !s.gen.biomeAt) return null;
        const b = s.gen.biomeAt(Math.floor(s.pos.x), Math.floor(s.pos.z));
        const list = s.game.assets && s.game.assets.data && s.game.assets.data.biomes;
        const e = list && list.find((x) => x.id === b);
        return e ? e.name : b;
      },
      // fill a brewing stand, run one full vanilla batch, return the slots
      brewTipped(arrowPotionDamage = 8196) {
        const x = Math.floor(s.pos.x) + 3, y = Math.floor(s.pos.y), z = Math.floor(s.pos.z);
        api.testplace(x, y, z, 'brewing_stand');
        const key = x + ',' + y + ',' + z;
        if (!s.brews) s.brews = new Map();
        const b = { slots: [{ id: 262, count: 1, damage: 0, nbt: null }, null, null, { id: 441, count: 1, damage: arrowPotionDamage, nbt: null }, { id: 377, count: 1, damage: 0, nbt: null }], time: 0, ing: null, fuel: 0 };
        s.brews.set(key, b);
        const t0 = s.tickN;
        while (s.brews.get(key) && s.brews.get(key).time > 0 && s.tickN < t0 + 600) s.tick();
        // the batch starts on the next tick; run it to completion
        for (let i = 0; i < 402; i++) s.tick();
        const out = s.brews.get(key);
        return { key, slots: out ? out.slots : null };
      },
      // draw a bow for `ticks` and release, return the arrow the server fired
      shootBow(ticks = 20, arrow = null) {
        s.sinv.main[s.game.heldSlot] = { id: 261, count: 1, damage: 0, nbt: null };
        s.sinv.main[s.game.heldSlot + 1] = arrow || { id: 440, count: 1, damage: 8196, nbt: null };
        s.bowDrawSlot = s.game.heldSlot;
        s.bowDrawStart = s.tickN - ticks;
        const had = new Set(s.shots.keys());
        s.shootBow();
        const fired = [...s.shots.entries()].filter(([id]) => !had.has(id)).map(([id, a]) => ({ id, damage: a.damage, potion: a.potion, spectral: !!a.spectral }));
        return { held: s.sinv.main[s.game.heldSlot], ammo: s.sinv.main[s.game.heldSlot + 1], fired, slots: s.sinv.main.slice(0, 4) };
      },
      showRedstone(x, y, z) {
        const key = x + ',' + y + ',' + z;
        return {
          queue: s.rsQueue && s.rsQueue.get(key) || null,
          observer: s.rsObsQ && s.rsObsQ.get(key) || null,
          torch: s.rsTorchQ && s.rsTorchQ.get(key) || null,
          lamp: s.rsLampQ && s.rsLampQ.get(key) || null,
          button: s.rsButtons && s.rsButtons.get(key) || null,
        };
      },
      tnts() { return s.tnts ? [...s.tnts.entries()] : []; },
      brew() { return s.brews ? [...s.brews.entries()].map(([k, b]) => ({ k, slots: b.slots, time: b.time })) : []; },
      setTime(t) { s.time = t; s.send({ name: 'update_time', age: s.age, time: t }); return t; },
      // Put the player at y and let the real client fall (movement packets
      // drive the fall, so the server sees a normal landing).
      dropto(y) {
        const p = s.pos;
        api.testpos(p.x, y, p.z);
        return { x: p.x, y, z: p.z };
      },
      // Count blocks by name in a box around the player (or a chunk).
      countBlocks(names, dx = 16, dy = 80, dz = 16, origin = null) {
        const ids = new Map();
        for (const n of [].concat(names)) { const id = idByName(n); if (id >= 0) ids.set(id, String(n).replace('minecraft:', '')); }
        const p = origin || { x: Math.floor(s.pos.x), y: Math.floor(s.pos.y), z: Math.floor(s.pos.z) };
        const out = {}; for (const n of ids.values()) out[n] = 0;
        let air = 0, solid = 0;
        for (let x = p.x - (dx >> 1); x < p.x + (dx >> 1); x++)
          for (let z = p.z - (dz >> 1); z < p.z + (dz >> 1); z++)
            for (let y = Math.max(-64, p.y - dy); y <= Math.min(319, p.y + 8); y++) {
              const id = idOf(s.getBlock(x, y, z));
              if (!id) air++; else solid++;
              if (ids.has(id)) out[ids.get(id)]++;
            }
        return { at: p, air, solid, counts: out };
      },
      // Nearest chunk centre that carries one of these biomes.
      findBiome(names, radius = 400) {
        const want = new Set([].concat(names));
        if (!s.gen || !s.gen.biomeAt) return null;
        const list = (s.game.assets && s.game.assets.data && s.game.assets.data.biomes) || [];
        const nameOf = (id) => { const e = list.find((x) => x.id === id); return e ? e.name : String(id); };
        const px = Math.floor(s.pos.x), pz = Math.floor(s.pos.z);
        for (let r = 0; r <= radius; r += 24) {
          for (let a = 0; a < 32; a++) {
            const x = px + Math.round(Math.cos(a / 32 * Math.PI * 2) * r);
            const z = pz + Math.round(Math.sin(a / 32 * Math.PI * 2) * r);
            const b = s.gen.biomeAt(x, z);
            if (want.has(nameOf(b)) || want.has(b)) return { x, z, biome: nameOf(b), dist: Math.round(Math.hypot(x - px, z - pz)) };
          }
        }
        return null;
      },
      decorateChunk(cx, cz) { return s.decorateChunk(cx | 0, cz | 0); },
      structuresAt(cx, cz) { return s.structuresAt(cx | 0, cz | 0); },
      setRain(on) { s.raining = !!on; s.send({ name: 'game_state_change', reason: 1, value: on ? 0 : 1 }); return s.raining; },
    };
    return api;
  }

  installTestApi() {
    this.testApi = this.buildTestApi();
    if (typeof window !== 'undefined') {
      try {
        window.mcjsserver = this.testApi; window.mcserver = this.testApi;
        // The console entry points the page profiler needs, on window so a
        // reader never has to reach through game.localServer.
        window.genStats = () => this.genStats();
        window.genBench = (n, opts) => this.genBench(n, opts);
        window.localServer = this;
      } catch {}
    }
    return this.testApi;
  }

  topSolid(x, z) {
    const cx = Math.floor(x / 16), cz = Math.floor(z / 16);
    this.getChunk(cx, cz); // generate if missing (streaming sends it later)
    for (let y = 319; y >= -64; y--) {
      if (idOf(this.getBlock(x, y, z)) !== 0) return y;
    }
    return null;
  }

  // Yaw facing the most open direction (lowest terrain 10 blocks out).
  // MC yaw: 0 = +z(south), 90 = -x(west), 180 = -z(north), 270 = +x(east).
  faceOpen() {
    const gx = Math.floor(this.spawn.x), gz = Math.floor(this.spawn.z), gy = Math.floor(this.spawn.y);
    const dirs = [[0, 1, 0], [1, 0, 270], [0, -1, 180], [-1, 0, 90]];
    // Prefer facing a nearby tree (gameplay: punch it). Else the most open
    // corridor: near walls above eye level are penalized hard, water far out
    // is penalized softly.
    for (let d = 4; d <= 16; d += 2) {
      for (const [dx, dz, yaw] of dirs) {
        const hx = gx + dx * d, hz = gz + dz * d;
        const h = this.topSolid(hx, hz);
        if (h === null) continue;
        const top = idOf(this.getBlock(hx, h, hz));
        if (top === B.LOG || top === B.LOG2 || top === B.LEAVES || top === B.LEAVES2) {
          this.spawnYaw = yaw;
          return;
        }
      }
    }
    let best = 0, bestScore = Infinity;
    for (const [dx, dz, yaw] of dirs) {
      let sum = 0, near = 0;
      for (let d = 5; d <= 25; d += 5) {
        const hx = gx + dx * d, hz = gz + dz * d;
        const h = this.topSolid(hx, hz);
        const top = h === null ? 0 : idOf(this.getBlock(hx, h, hz));
        const water = top === B.WATER || top === B.WATER_S;
        sum += (h === null ? gy : h) + (water ? 200 : 0);
      }
      for (let d = 2; d <= 6; d++) {
        const hx = gx + dx * d, hz = gz + dz * d;
        const h = this.topSolid(hx, hz);
        if (h !== null) near += Math.max(0, h - gy) * 30;
      }
      const score = sum / 5 + near + Math.random() * 0.5;
      if (score < bestScore) { bestScore = score; best = yaw; }
    }
    this.spawnYaw = best;
  }

  streamingTick() {
    // A bench owns the CPU: the sync fallback below would generate chunks on
    // the main thread and ruin the measurement.
    if (this._genBenchOn) return;
    const pcx = Math.floor(this.pos.x / 16), pcz = Math.floor(this.pos.z / 16);
    // shed far columns when the player moved on or lowered render
    // distance (throttled: key iteration + unload packets). Runs before
    // the load side so it also fires once streaming has settled. Uses the
    // stored coords on each chunk (no per-key string alloc/parse).
    if ((this.tickN & 31) === 0) {
      const keep = this.streamR + 1, dim = this.dim;
      for (const c of this.chunks.values()) {
        if (c.d !== dim) continue;
        if (Math.max(Math.abs(c.x - pcx), Math.abs(c.z - pcz)) > keep) this.unloadChunk(c.x, c.z);
      }
    }
    const R = this.streamR, dim = this.dim;
    const ER = Math.min(this.exactR || 16, R);
    // PERF: when the previous pass found nothing missing and the player
    // hasn't crossed a chunk border, the heal scan + ring scan (R² string
    // allocs + Map lookups per tick) are pure overhead — re-scan every 8
    // ticks. Any issue/unload/player-move clears the flag for an immediate
    // scan (coords/radius/dimension are part of the match).
    if (this._streamFull && this._streamFullD === dim && this._streamFullX === pcx && this._streamFullZ === pcz && this._streamFullR === R && (this.tickN & 7) !== 0) return;
    this._streamFull = false;
    const keyOf = (cx, cz) => dim + ':' + cx + ',' + cz;
    // Heal pass (both gen paths): a stored chunk the client was never sent
    // is a permanent hole — worker completions send once, the sync path only
    // sends chunks missing server-side, and unloads are the only other
    // traffic. Re-send near-first, 2/tick (sync serialize ~ms each).
    // sendStoredChunk mirrors into clientChunks, so the second slot finds
    // the next hole.
    // One nearest-first plan per scan (player-centred Euclidean order). It is
    // cached until the player chunk/radius changes: rebuilding and sorting a
    // 65x65 plan at renderDistance 32 every tick would dominate the frame.
    const planPlayerX = pcx * 16 + 8, planPlayerZ = pcz * 16 + 8;
    const planKey = dim + '|' + pcx + ',' + pcz + '|' + R + '|' + ER;
    if (!this._streamPlan || this._streamPlanKey !== planKey) {
      this._streamPlan = orderedChunks(pcx, pcz, R, {
        playerX: planPlayerX, playerZ: planPlayerZ, exactRadius: ER,
      });
      this._streamPlanKey = planKey;
    }
    const ordered = () => this._streamPlan;
    // Largest squared distance of a chunk centre inside the exact square;
    // descriptors are distance-sorted, so anything past it is also outside.
    let erMaxD2 = 0;
    if (ER >= 0) {
      const ex = Math.max(Math.abs(-ER * 16 - 8), Math.abs(ER * 16 + 8));
      erMaxD2 = ex * ex * 2;
    }
    let healed = 0;
    for (const d of ordered()) {
      const k = dim + ':' + d.cx + ',' + d.cz;
      if (this.chunks.has(k) && !this.clientChunks.has(k)) {
        this.sendStoredChunk(d.cx, d.cz);
        if (++healed >= 2) break;
      }
    }
    // Heal + ring scans gated above when settled (see PERF note).
    if (this.genWorkers.length) {
      // Keep many gens in flight per worker; completions store + send
      // themselves. The main thread never blocks on gen, so FPS holds
      // while streaming. Near-first ring order: exact vanilla populate
      // inside the exact radius, fast base terrain beyond (upgraded to
      // exact as the player approaches).
      // 263: keep the queue shallow. Deep queues made a worker hold a dozen
    // scattered chunks at once, which flushed its terrain ring cache.
    const cap = this.generator === '263' ? 4 * this.genWorkers.length + 8 : 8 * this.genWorkers.length + 32;
      let issued = 0;
      const tryIssue = (cx, cz, fast) => {
        if (this.genPending.size >= cap) return false;
        const k = keyOf(cx, cz);
        if (this.genKeys.has(k) || this.chunks.has(k)) return true;
        const token = ++this.genToken;
        this.genPending.set(token, { k });
        this.genKeys.add(k);
        this.postGen(cx, cz, dim, token, fast);
        issued++;
        return true;
      };
      // 1. upgrades: fast chunks that entered the exact radius. Throttled
      // per pass but prioritized ahead of all new gens: these are the
      // visible near field, and stale fast bases show missing trees/ores.
      if ((this.tickN & 3) === 0 && this.fastKeys.size) {
        let n = 0;
        for (const d of ordered()) {
          if (d.dist2 > erMaxD2) break;
          if (d.ring > ER) continue;
          if (n >= 8 || this.genPending.size >= cap) break;
          const kk = keyOf(d.cx, d.cz);
          if (!this.fastKeys.has(kk)) continue;
          const k = dim + ':' + d.cx + ',' + d.cz;
          const c = this.chunks.get(k);
          if (!c || c.d !== dim) { this.fastKeys.delete(k); continue; }
          if (this.genKeys.has(kk)) continue;
          const token = ++this.genToken;
          this.genPending.set(token, { k: kk });
          this.genKeys.add(kk);
          this.postGen(d.cx, d.cz, dim, token, false);
          n++; issued++;
        }
      }
      // 2. missing exact within the exact radius (nearest first).
      for (const d of ordered()) {
        if (d.dist2 > erMaxD2) break;
        if (d.ring > ER) continue;
        if (this.genPending.size >= cap) return;
        tryIssue(d.cx, d.cz, false);
      }
      // 3. missing fast beyond (same nearest-first order continues outward).
      for (const d of ordered()) {
        if (d.ring <= ER) continue;
        if (this.genPending.size >= cap) return;
        tryIssue(d.cx, d.cz, true);
      }
      // Full pass with nothing issued (and no upgrade above): the radius is
      // complete — skip the scan until the player moves or chunks unload.
      // (Never while gens are in flight: completions land between scans.)
      if (!issued && !this.fastKeys.size && !this.genPending.size) { this._streamFull = true; this._streamFullD = dim; this._streamFullX = pcx; this._streamFullZ = pcz; this._streamFullR = R; }
      return;
    }
    // Sync fallback (no workers): one chunk per tick, nearest first.
    for (const d of ordered()) {
      if (!this.chunks.has(keyOf(d.cx, d.cz))) { this.sendChunk(d.cx, d.cz); return; }
    }
    this._streamFull = true; this._streamFullD = dim; this._streamFullX = pcx; this._streamFullZ = pcz; this._streamFullR = R;
  }

  // ---- per-tick simulation ---------------------------------------------------------
  tick() {
    if (!this.running) return;
    this.tickN++;
    this._bcBatch = new Map();
    // Opt-in phase profiler (`server._tickProf = { phases:{}, calls:0 }` in
    // diagnostics). Disabled in normal play: only one branch per phase.
    const __tp = this._tickProf || null;
    let __tt = __tp ? performance.now() : 0;
    const __lap = (name) => {
      if (!__tp) return;
      const n = performance.now();
      __tp.phases[name] = (__tp.phases[name] || 0) + (n - __tt);
      __tt = n;
    };
    try {
    this.age++;
    // play-time stats (vanilla ticks; timeSinceDeath resets on death).
    // Announced at 1Hz, not per tick: each stat() is a packet + scoreboard
    // mirror + save-flag, and 40/s of those showed up as constant packet
    // churn in flight profiles. Values are minute-granularity anyway.
    if ((this.tickN % 20) === 0) { try { this.stat('stat.playOneMinute', 20); this.stat('stat.timeSinceDeath', 20); } catch {} }
    if (this.rules.doDaylightCycle) this.time += 1;
    // autosave
    if (this.dirtySave && this.tickN - (this.saveT || 0) > SAVE_INTERVAL) { this.saveT = this.tickN; this.persist(); }
    this.streamingTick(); __lap('streaming');
    this.playerTick(); __lap('player');
    this.furnacesTick(); __lap('furnaces');
    this.campfiresTick(); __lap('campfires');
    this.hoppersTick(); __lap('hoppers');
    this.brewsTick(); __lap('brews');
    this.potionsTick(); __lap('potions');
    this.lingeredTick(); __lap('lingered');
    this.beaconsTick(); __lap('beacons');
    this.conduitsTick(); __lap('conduits');
    this.bubblesTick(); __lap('bubbles');
    this.tntTick(); __lap('tnt');
    this.fluidTick(); __lap('fluid');
    this.fireTick(); __lap('fire');
    this.growTick(); __lap('grow');
    this.redstoneTick(); __lap('redstone');
    this.cmdbTick(); __lap('cmdb');
    if (this.mobs) this.mobs.tick(); __lap('mobs');
    displayTick263(this); // item 3: display entity interpolation state
    tickLeash263(this); // item 3: leash knots, snap checks
    this.syncLeashLinks(); // item 3: re-link saved/restored leashed mobs and boats
    // mod block entities tick with the world (each mod's tick runs in its own try)
    try { tickModBlockEntities(this); } catch {}
    __lap('entities_other');
    if (this.tickN === 1) { try { emitModEvent('player:join', { name: this.game && this.game.username, entityId: -1 }); } catch {} }
    this.dropsTick(); __lap('drops');
    this.orbsTick(); __lap('orbs');
    this.sleepTick(); __lap('sleep');
    this.weatherTick(); __lap('weather');
    this.pearlsTick(); __lap('pearls');
    this.eyesTick(); __lap('eyes');
    this.rocketsTick(); __lap('rockets');
    this.fishTick(); __lap('fish');
    this.snowsTick(); __lap('snows');
    this.snowTick(); __lap('snow');
    this.glowTick(); __lap('glow');
    this.shotsTick(); __lap('shots');
    this.fallsTick(); __lap('falls');
    this.boatsTick(); __lap('boats');
    this.cartsTick(); __lap('carts');
    this.standsTick(); __lap('stands');
    this.mapsTick(); __lap('maps');
    // keep-alive every 5s (vanilla cadence; client echoes)
    if (this.tickN % 100 === 0) this.send({ name: 'keep_alive', keepAliveId: this.tickN });
    } finally {
      this.flushBlockChanges();
      if (__tp) { __lap('flush'); __tp.calls = (__tp.calls || 0) + 1; __tp.totalMs = (__tp.totalMs || 0) + 0; }
    }
  }

  playerTick() {
    const g = this.game;
    // B4d3: bubble columns reset the fall height (vanilla: the ride is safe)
    {
      const fb = idOf(this.getBlock(Math.floor(this.pos.x), Math.floor(this.pos.y), Math.floor(this.pos.z)));
      if (fb === B.BUBBLE) this.fallStart = null;
    }
    // fall damage + void (vanilla EntityLivingBase.onLivingFall:
    // ceil((dist - 3 - jumpBoost) * landingMult); slime 0 unless
    // sneaking, hay x0.2, water/bubble reset the fall)
    if (this.pos.onGround) {
      if (this.fallStart !== null) {
        const dist = this.fallStart - this.pos.y;
        this.fallStart = null;
        const lb = idOf(this.getBlock(Math.floor(this.pos.x), Math.floor(this.pos.y) - 1, Math.floor(this.pos.z)));
        let mult = 1, safe = false;
        if (lb === 165 && !this.sneaking) { mult = 0; } // slime block
        else if (lb === B.HAY) mult = 0.2; // hay bale
        else if (lb === B.WATER || lb === B.WATER_S || lb === B.BUBBLE) safe = true;
        // vanilla BlockFarmland.onFallenUpon: a fall over 0.5 tramples it
        if (lb === B.FARMLAND && dist > 0.5) this.trampleFarmland(Math.floor(this.pos.x), Math.floor(this.pos.y) - 1, Math.floor(this.pos.z));
        const jb = this.effects && this.effects.has(8) ? (this.effects.get(8).amplifier + 1) : 0; // Jump Boost (effect 8)
        const dmg = safe ? 0 : Math.ceil((dist - 3 - jb) * mult);
        if (dmg > 0 && !this.noHarm() && !g.player.invulnerable) this.damage(dmg, 'fall');
      }
    } else if (this.fallStart === null || this.pos.y > this.fallStart) {
      this.fallStart = this.pos.y;
    }
    if (this.pos.y < -64) { this.damage(1000, 'void'); return; }
    // environment: feet/head blocks
    const fx = Math.floor(this.pos.x), fy = Math.floor(this.pos.y), fz = Math.floor(this.pos.z);
    const feet = idOf(this.getBlock(fx, fy, fz));
    const head = idOf(this.getBlock(fx, fy + 1, fz));
    const inWater = feet === B.WATER || feet === B.WATER_S || head === B.WATER || head === B.WATER_S || feet === B.BUBBLE || head === B.BUBBLE;
    if (inWater !== !!this._wasInWater) {
      this._wasInWater = inWater;
      if (inWater) this.playSoundEvent263('entity.player.splash', this.pos.x, this.pos.y, this.pos.z, 0.5, 1 + (Math.random() - Math.random()) * 0.4);
    }
    // contact damage (vanilla BlockCactus.onEntityCollidedWithBlock /
    // BlockMagma.onEntityCollidedWithBlock: 1 damage on the hurt cycle)
    if (!this.noHarm()) {
      const touch = (bid) => feet === bid || head === bid;
      if (touch(165)) {} // slime: no contact damage
      if (touch(B.CACTUS)) this.damage(1, 'cactus');
      if (touch(B.MAGMA)) this.damage(1, 'magma');
    }
    const inLava = feet === 10 || feet === B.LAVA_S || head === 10 || head === B.LAVA_S;
    if (inLava && !this.noHarm()) { this.damage(4, 'lava'); }
    // burning: fire/lava set it, water puts it out, 1hp/s while burning
    // nether portals: standing inside rides to the other dimension
    // (vanilla 80-tick dwell)
    const inFire = feet === B.FIRE || head === B.FIRE;
    const inPortal = feet === B.PORTAL || head === B.PORTAL;
    if (this.portalCd > 0) { this.portalCd--; this.portalT = 0; } // loading grace after a trip
    else if (inPortal) {
      this.portalT = (this.portalT || 0) + 1;
      if (this.portalT === 1) this.playSoundEvent263('block.portal.trigger', this.pos.x, this.pos.y, this.pos.z, 1, Math.random() * 0.4 + 0.8);
      // vanilla: Survival waits 80 ticks in the portal, Creative travels on contact.
      if (this.portalT >= (this.isCreative() ? 1 : 80)) { this.portalT = 0; this.travelTo(this.dim === 0 ? -1 : 0).catch(() => {}); }
    } else if (feet === B.PORTAL_END || head === B.PORTAL_END) {
      // end portals are instant (vanilla); exit fountain -> overworld spawn
      this.portalT = 0; this.travelTo(this.dim === 1 ? 0 : 1).catch(() => {});
    } else this.portalT = 0;
    if (!this.noHarm()) {
      if (inLava) this.burnT = 300;
      else if (inFire) this.burnT = Math.max(this.burnT || 0, 160);
      if (inWater) this.burnT = 0;
      // rain quenches exposed flames (vanilla; thundering counts as wet)
      if (this.burnT > 0 && (this.raining || this.thundering) && this.mobs && this.mobs.skyOpen(this.pos.x, this.pos.y, this.pos.z)) this.burnT = 0;
      if (this.burnT > 0) {
        this.burnT--;
        if (this.tickN % 20 === 0) this.damage(1, 'inFire');
      }
    }
    // B4d3: bubble columns refill the breath (vanilla); water breathing
    // (13) and conduit power (29) hold it otherwise
    if (head === B.BUBBLE) this.air = 300;
    else if (inWater && (head === B.WATER || head === B.WATER_S) && !this.effects.has(13) && !this.effects.has(29)) {
      this.air -= 1;
      if (this.air <= -20) { this.air = 0; this.damage(2, 'drown'); }
    } else this.air = Math.min(300, this.air + 10);
    const headOpq = this.isOpaqueCube(fx, fy + 1, fz);
    if (headOpq && !this.noHarm()) this.damage(1, 'suffocate');
    // food: vanilla exhaustion/regen/starve (see hungerTick)
    this.hungerTick();
    // Java WorldBorder: outside the damage buffer, damageAmount per hit
    // (damage()'s 10-tick hurt resistance paces it like vanilla hurt time)
    if (this.wb.damage > 0 && this.borderDistance(this.pos.x, this.pos.z) < -this.wb.buffer) this.damage(this.wb.damage, 'border');
    if (this.hurtCd > 0) this.hurtCd--;
    // sword-blocking timer decays; dead if the sword left the hand
    if (this.blockT > 0) {
      this.blockT--;
      if (this.blockT <= 0 || !this.isBlocking()) this.blockT = 0;
    }
    this.fxTick(); // potion/beacon status effects
    // time resync occasionally (client ticks itself; correct drift + /time)
    if (this.tickN % 200 === 0) this.send({ name: 'update_time', age: this.age, time: Math.floor(this.time) });
  }

  isCreative() { return this.gameMode === 1; }

  noHarm() { return this.gameMode === 1 || this.gameMode === 3; } // creative + spectator: no damage/hunger/target

  // Player status effects live in this.effects (see vanilla/effects.js).
  // `fx` stays as an alias so older call sites and saves keep working.
  get fx() { return this.effects; }
  set fx(v) { this.effects = v; }

  addEffect(id, dur, amp = 0) {
    if (id === 6) { this.heal(4 << amp); return; } // instant health
    if (id === 7) { this.hurtCd = 0; this.damage(6 << amp, 'magic'); return; } // instant damage
    const e = addEffect(this.effects, id, dur, amp);
    this.send({ name: 'entity_effect', entityId: 1, effectId: id, amplifier: e.amplifier, duration: e.duration, hideParticles: false });
  }
  addFx(id, dur, amp = 0) { this.addEffect(id, dur, amp); } // 1.8-era name

  clearFx(id) {
    if (!this.effects.has(id)) return;
    this.effects.delete(id);
    this.send({ name: 'remove_entity_effect', entityId: 1, effectId: id });
  }

  fxTick() {
    // ticked from playerTick: Hunger drains per-tick (vanilla
    // Potion.hunger: 0.025 exhaustion per tick per amplifier level); the
    // damaging effects follow vanilla's own tick periods below.
    if (this.effects.has(12)) this.burnT = 0; // fire resistance quenches
    // food-poisoned ticks follow the brief's 0.01/tick table; saturation
    // effects keep vanilla's stronger 0.025 (amp+1) drain below.
    for (const [id, e] of [...this.effects]) {
      if (id === 17 && !this.isCreative()) this.addExhaustion(0.01 * (((e.amplifier | 0) + 1) / 2.5));
    }
    // Vanilla periods: poison 25 >> amp, wither 40 >> amp, regen 50 >> amp
    // ticks. The age of the instance is a multiple of the period.
    const creative = this.isCreative();
    for (const [id, e] of [...this.effects]) {
      if (creative) break;
      if (id === 19 && e.duration % Math.max(1, 25 >> e.amplifier) === 0 && this.health > 1) this.damage(1, 'poison');
      else if (id === 20 && e.duration % Math.max(1, 40 >> e.amplifier) === 0) this.damage(1, 'wither');
      else if (id === 10 && e.duration % Math.max(1, 50 >> e.amplifier) === 0 && this.health < 20 && this.health > 0) this.heal(1);
    }
    for (const id of tickEffects(this.effects)) this.send({ name: 'remove_entity_effect', entityId: 1, effectId: id });
  }

  blockDef(id) { return this.blockRow(id) || regBlocks[id] || (this.blocks && this.blocks[0]) || {}; }

  enchLvlOf(stack, id) {
    // total level of one 1.8 numeric ench on a stack (ench/StoredEnchantments)
    try {
      let t = 0;
      for (const [eid, lvl] of this.anvilEnchPairs(stack)) if (eid === id) t += lvl;
      return t;
    } catch { return 0; }
  }
  protEPF(cause) {
    // 1.8 protection EPF, capped 25: floor((6 + lvl^2) * mod / 3) per piece
    // (stolen shape: wk7f0dh3go survival.js protEPF, re-keyed to 1.8 numeric
    // ids 0/1/2/3/4 + our sinv.armor). Mods: protection 0.75, fire 1.25,
    // feather 2.5, blast 1.5, projectile 1.5.
    let t = 0;
    try {
      const add = (id, mod) => {
        let l = 0;
        for (const s of (this.sinv.armor || [])) l += this.enchLvlOf(s, id);
        if (l > 0) t += Math.floor((6 + l * l) * mod / 3);
      };
      if (cause === 'fall') add(2, 2.5);
      else if (cause === 'explode') add(3, 1.5);
      else if (cause === 'arrow') add(4, 1.5);
      else if (cause === 'fire' || cause === 'inFire' || cause === 'lava' || cause === 'burn') add(1, 1.25);
      if (cause !== 'void' && cause !== 'starve') add(0, 0.75);
    } catch { }
    return Math.min(25, t);
  }
  protEPF263(cause, rules) {
    // 26.3 protection enchantments gated by the damage type tags
    // (is_fall/is_explosion/is_projectile/is_fire) instead of cause strings.
    let t = 0;
    try {
      const add = (id, mod) => {
        let l = 0;
        for (const s of (this.sinv.armor || [])) l += this.enchLvlOf(s, id);
        if (l > 0) t += Math.floor((6 + l * l) * mod / 3);
      };
      if (rules.fall) add(2, 2.5);
      else if (rules.explosion) add(3, 1.5);
      else if (rules.projectile) add(4, 1.5);
      else if (rules.fire) add(1, 1.25);
      add(0, 0.75);
    } catch { }
    return Math.min(25, t);
  }
  wearArmor() {
    // worn armor takes 1 durability per physical-ish hit (vanilla)
    try {
      let worn = false;
      for (let i = 0; i < (this.sinv.armor || []).length; i++) {
        const s = this.sinv.armor[i];
        if (!s || !s.id) continue;
        const max = this.maxDura.get(s.id) || 0;
        if (max <= 0) continue;
        s.damage = (s.damage || 0) + 1;
        if (s.damage >= max) this.sinv.armor[i] = null;
        worn = true;
      }
      if (worn) this.syncInventory();
    } catch { }
  }
  thornsHit(atkId) {
    // vanilla EnchantmentThorns.onUserHurt, rolled per armor piece bearing
    // thorns: 15%-per-level proc reflects 1-4 (lvl>10: lvl-10) via
    // causeThornsDamage + 3 durability to that piece; quiet thorns pieces
    // still take 1. Caller gates attacker-backed causes only.
    if (atkId == null) return;
    try {
      const worn = this.sinv.armor || [];
      let touched = false;
      for (const s of worn) {
        if (!s) continue;
        const lv = this.enchLvlOf(s, 7);
        if (lv <= 0) continue;
        const max = this.maxDura.get(s.id) || 0;
        const eat = (n) => {
          if (max <= 0 || this.isCreative()) return;
          s.damage = (s.damage || 0) + n;
          if (s.damage >= max) { const i = worn.indexOf(s); if (i >= 0) worn[i] = null; }
        };
        if (Math.random() < 0.15 * lv) {
          try {
            const dmg = lv > 10 ? lv - 10 : 1 + ((Math.random() * 4) | 0);
            if (this.mobs) this.mobs.hurt(atkId, dmg, this.pos.x, this.pos.z);
            this.playSoundEvent263('enchant.thorns.hit', this.pos.x, this.pos.y, this.pos.z, 0.5, 1);
          } catch {}
          eat(3);
        } else eat(1);
        touched = true;
      }
      if (touched) this.syncInventory();
    } catch { }
  }
  isBlocking() {
    // vanilla: holding RMB with a sword or a shield (timer live + item held)
    if (!this.blockT || this.blockT <= 0) return false;
    const h = this.sinv.main[this.game.heldSlot];
    return !!h && (h.id === 267 || h.id === 268 || h.id === 272 || h.id === 276 || h.id === 283 || h.id === 6262);
  }
  damage(n, cause, atk) {
    if (this.testNoHarm) return; // dev console god mode
    if (this.noHarm() || this.health <= 0) return;
    if (this.hurtCd > 0 && cause !== 'void') return;
    const rawN = n;
    // entity:hurt for the host player (the entity id -1 is the local player)
    try { emitModEvent('entity:hurt', { id: -1, type: 'player', amount: n, source: String(cause || ''), x: this.pos.x, y: this.pos.y, z: this.pos.z }); } catch {}
    this.hurtCd = 10;
    // 26.3 damage type rules (tags: bypasses_armor/shield/resistance/effects,
    // is_fire/is_projectile/is_explosion/...). Legacy worlds keep the 1.8 lists.
    const is263 = this.generator === '263';
    const rules263 = is263 ? DMG263.damageRules263(cause) : null;
    // sword blocking (vanilla: (n+1)/2 on blockable sources — melee,
    // arrows, explosions, fire; magic/fall/void/hunger/drown/poison bypass)
    // P10: blocked hits spark block-feedback (sound + crit particles; movement
    // slow itself is upstream-native: swords set usingItem -> 0.2x in physics.js)
    if (this.isBlocking() && (is263 ? rules263.shieldBlocks : (cause === 'mob' || cause === 'arrow' || cause === 'explode' ||
        cause === 'lava' || cause === 'fire' || cause === 'inFire' || cause === 'burn' ||
        cause === 'lightning' || cause === 'suffocate' || cause === 'anvil'))) {
      n = (n + 1) / 2;
      try {
        this.playSoundEvent263('item.shield.block', this.pos.x, this.pos.y + 1, this.pos.z, 1, 1.2);
        this.send({ name: 'world_particles', particleId: 9, particles: 8, x: this.pos.x, y: this.pos.y + 1.2, z: this.pos.z, offsetX: 0.3, offsetY: 0.3, offsetZ: 0.3, particleData: 0.5, data: [] });
        // A holding shield takes durability from the blocked hit; when it
        // breaks it plays the real 26.3 break event and leaves the hand.
        const heldShield = this.sinv.main[this.game.heldSlot];
        if (heldShield && heldShield.id === 6262 && !this.isCreative()) {
          heldShield.damage = (heldShield.damage || 0) + Math.max(1, Math.floor(rawN));
          const maxShield = this.maxDura.get(heldShield.id) || 336;
          if (heldShield.damage >= maxShield) {
            this.sinv.main[this.game.heldSlot] = null;
            this.blockT = 0;
            this.playSoundEvent263('item.shield.break', this.pos.x, this.pos.y + 1, this.pos.z, 1, 1.2);
          }
          this.syncInventory();
        }
      } catch {}
    }
    // armor reduction (vanilla EntityLivingBase.applyArmorCalculations:
    // unblockable sources skip armor POINTS; protection + resistance below
    // still apply). Guardian beams + harming arrive as cause 'magic'
    // (vanilla causeIndirectMagicDamage = bypasses-armor + magic).
    if (is263 ? rules263.armorApplies : cause !== 'magic') {
      let pts = 0;
      try { pts = this.sinv.armorPoints ? this.sinv.armorPoints() : 0; } catch { pts = 0; }
      n = n * (1 - Math.min(20, pts) / 25);
    }
    // 1.8 enchant protection: EPF between armor and resistance, random
    // EPF/2..EPF pick (vanilla), so identical hits vary slightly
    try {
      const epf = is263
        ? ((rules263.enchantmentsApply && rules263.invulnerabilityApplies) ? this.protEPF263(cause, rules263) : 0)
        : this.protEPF(cause);
      if (epf > 0) n *= 1 - Math.min(20, epf / 2 + Math.random() * (epf / 2)) / 25;
    } catch { }
    // 1.8 Resistance: 20% per level off most hits (not void/starve/drown,
    // poison/wither ticks or rotten-flesh upset — vanilla); fx 11, level = amp+1
    try {
      if (is263 ? rules263.resistanceApplies : (cause !== 'void' && cause !== 'starve' && cause !== 'drown' &&
          cause !== 'poison' && cause !== 'wither' && cause !== 'poison_food')) {
        const re = this.effects.get(11);
        if (re) n *= Math.max(0, 1 - 0.2 * (re.amplifier + 1));
      }
    } catch { }
    // worn armor takes the hit too (not from falls, hunger, magic, void...)
    if (is263 ? (rules263.armorApplies && rules263.invulnerabilityApplies) : (cause === 'mob' || cause === 'arrow' || cause === 'explode' ||
        cause === 'lava' || cause === 'fire' || cause === 'inFire' || cause === 'burn' || cause === 'anvil')) this.wearArmor();
    // totem of undying: lethal damage with a totem in hand is cheated —
    // consume it (unless creative), hp 1, clear fx, then Regeneration II
    // 45s + Absorption II 5s + Fire Resistance 40s (vanilla 1.11; either
    // hand counts — this engine has one hand, so the held slot)
    if (this.health - n <= 0) {
      try {
        const held = this.sinv.main[this.game.heldSlot];
        if (held && held.id === 2432) {
          if (!this.isCreative()) {
            held.count--;
            if (held.count <= 0) this.sinv.main[this.game.heldSlot] = null;
            this.syncInventory();
          }
          this.health = 1;
          this.fx.clear();
          this.addFx(10, 900, 1); // Regeneration II 45s
          this.addFx(22, 100, 1); // Absorption II 5s
          this.addFx(12, 800, 0); // Fire Resistance 40s
          this.send({ name: 'update_health', health: this.health, food: this.food, foodSaturation: this.sat });
          this.playSoundEvent263('item.totem.use', this.pos.x, this.pos.y, this.pos.z, 1, 1);
          this.send({ name: 'entity_status', entityId: 1, entityStatus: 35 });
          this.hurtCd = 10;
          return;
        }
      } catch {}
    }
   this.health = Math.max(0, this.health - n);
   if (n > 0 && this.effects && this.effects.has(31)) {
     try { applyInfestedOnHurt(this, { x: this.pos.x, y: this.pos.y, z: this.pos.z }, this.effects.get(31)); } catch {}
   }
   this.send({ name: 'update_health', health: this.health, food: this.food, foodSaturation: this.sat });
    this.scoreAuto('health', this.game.username || 'Player', Math.ceil(this.health));
    try { if (n > 0) this.stat('stat.damageTaken', Math.round(n * 10)); } catch {}
    // 26.3: the damage type's own exhaustion value; legacy worlds keep 6.0
    if (n > 0) this.addExhaustion(is263 ? (Number.isFinite(rules263.exhaustion) ? rules263.exhaustion : 0) : 6.0);
   // 1.8 thorns (EnchantmentThorns.onUserHurt via applyThornEnchantments):
   // attacker-backed hits only — melee, arrows, magic with a caster,
   // explosions with an exploder. Falls/drowning/suffocation/self-
   // potions/TNT carry no attacker (atk null) and never reflect.
   if (atk != null && (is263
     ? (cause === 'mob' || cause === 'magic' || rules263.projectile || rules263.explosion || rules263.playerAttack)
     : (cause === 'mob' || cause === 'arrow' || cause === 'magic' || cause === 'explode'))) this.thornsHit(atk);
   if (this.health > 0) {
     const hurtEv = cause === 'fall' ? (rawN > 4 ? 'entity.player.big_fall' : 'entity.player.small_fall')
       : cause === 'drown' ? 'entity.player.hurt_drown'
       : cause === 'freeze' ? 'entity.player.hurt_freeze'
       : cause === 'cactus' ? 'entity.player.hurt_sweet_berry_bush'
       : (cause === 'inFire' || cause === 'fire' || cause === 'lava' || cause === 'burn') ? 'entity.player.hurt_on_fire'
       : 'entity.player.hurt';
     this.playSoundEvent263(hurtEv, this.pos.x, this.pos.y, this.pos.z, 1, (Math.random() - Math.random()) * 0.1 + 1);
   }
   if (this.health <= 0) this.onDeath(cause);
  }

 heal(n) {
   this.health = Math.min(20, this.health + n);
   this.send({ name: 'update_health', health: this.health, food: this.food, foodSaturation: this.sat });
    this.scoreAuto('health', this.game.username || 'Player', Math.ceil(this.health));
 }

  addExhaustion(n) {
    // vanilla FoodStats: exhaustion accumulates; every 4.0 spent removes
    // 1 saturation (then 1 food point). Saturation drains first.
    if (!(n > 0)) return;
    this.exhaustion = (this.exhaustion || 0) + n;
    let changed = false;
    while (this.exhaustion >= 4.0) {
      this.exhaustion -= 4.0;
      if (this.sat > 0) this.sat = Math.max(0, this.sat - 1);
      else if (this.food > 0) this.food = Math.max(0, this.food - 1);
      changed = true;
    }
    if (changed) this.send({ name: 'update_health', health: this.health, food: this.food, foodSaturation: this.sat });
  }

  hungerTick() {
    // vanilla FoodStats.onUpdate (Java): fast regen (food 20 + saturation
    // left) heals 1 HP / 10 ticks; normal regen (food >= 18, saturation dry)
    // heals 1 HP / 80 ticks; each HP healed costs 6.0 exhaustion. At food 0,
    // starvation ticks damage down to the difficulty floor.
    if (this.noHarm()) { this.regenT = 0; this.starveT = 0; return; }
    if (this.difficulty === 0) {
      // Peaceful: food/saturation stay full; fast heal (existing behaviour)
      if (this.health < 20 && this.health > 0) {
        this.regenT++;
        if (this.regenT >= 20) { this.regenT = 0; this.heal(1); }
      } else this.regenT = 0;
      this.starveT = 0;
      return;
    }
    if (this.rules.naturalRegeneration === false) { this.regenT = 0; this.starveT = 0; return; }
    if (this.food >= 20 && this.sat > 0 && this.health < 20 && this.health > 0) {
      this.regenT++;
      if (this.regenT >= 10) { this.regenT = 0; this.heal(1); this.addExhaustion(6.0); }
      this.starveT = 0;
    } else if (this.food >= 18 && this.health < 20 && this.health > 0) {
      this.regenT++;
      if (this.regenT > 80) { this.regenT = 0; this.heal(1); this.addExhaustion(6.0); }
      this.starveT = 0;
    } else if (this.food <= 0 && this.health > 0) {
      this.regenT = 0;
      this.starveT++;
      if (this.starveT > 80 && this.health > (this.difficulty === 1 ? 10 : this.difficulty === 2 ? 1 : 0)) {
        this.starveT = 0; this.damage(1, 'starve');
      }
    } else { this.regenT = 0; this.starveT = 0; }
  }

  drink(item) {
    // vanilla 1.8 ItemPotion.onItemRightClick -> EntityPlayer canEat (always
    // edible: potions drink even at full hunger) -> onFoodEaten applies
    // PotionHelper.getPotionEffects(damage) rounded the same tick
    if (item.id !== 373 || ((item.damage || 0) & 16384)) return false;
    for (const e of getPotionEffects(item.damage || 0)) this.addFx(e.id, e.duration, e.amplifier || 0);
    this.playSoundEvent263('entity.generic.drink', this.pos.x, this.pos.y, this.pos.z, 0.6, 0.9);
    this.playSoundEvent263('entity.player.burp', this.pos.x, this.pos.y, this.pos.z, 0.5, 0.9 + Math.random() * 0.1);
    try { this.stat('stat.useItem.373'); } catch {}
    return true;
  }

  // Effects + liquid colour of any potion stack (drink, splash, lingering).
  // CustomPotionEffects wins, as in vanilla ItemPotion.getEffects; otherwise the
  // 1.8 potion damage value decides. One reader for every potion path.
  potionPayload(item) {
    // see localLiquidColor below
    const tag = item && item.nbt;
    let effs = null;
    if (tag && Array.isArray(tag.CustomPotionEffects) && tag.CustomPotionEffects.length) {
      effs = tag.CustomPotionEffects
        .map((e) => ({ id: ((e.Id !== undefined ? e.Id : e.id) | 0) & 255, amplifier: ((e.Amplifier !== undefined ? e.Amplifier : e.amplifier) | 0), duration: ((e.Duration !== undefined ? e.Duration : e.duration) | 0), particles: true }))
        .filter((e) => e.id > 0);
    }
    if (!effs || !effs.length) {
      const dmg = (item && item.damage) | 0;
      effs = getPotionEffects(dmg & 0x3fff).map((e) => ({ id: e.id, amplifier: e.amplifier | 0, duration: e.duration | 0, particles: true }));
    }
    // PotionHelper.calcPotionLiquidColor weights only effects that show
    // particles, so the payload keeps that flag and the cloud holds the same
    // colour as the bottle. The table is the vanilla effect colour list; the
    // shared module does not export liquidColor, so it stays here.
    const tagColor = item && item.nbt && item.nbt.CustomPotionColor;
    return { effects: effs, color: tagColor !== undefined && tagColor !== null ? (tagColor | 0) : this.localLiquidColor(effs) };
  }

  // Two stacks merge only when the whole payload matches: id, damage and nbt.
  // A lingering potion of poison never merges with one of healing.
  sameStackData(a, b) {
    if (!a || !b) return false;
    if ((a.id | 0) !== (b.id | 0)) return false;
    if ((a.damage | 0) !== (b.damage | 0)) return false;
    const na = a.nbt ? JSON.stringify(a.nbt) : '';
    const nb = b.nbt ? JSON.stringify(b.nbt) : '';
    return na === nb;
  }

  // PotionHelper.calcPotionLiquidColor: average of the effect colours, each
  // amplifier level counted once. Same colours as POTIONS in potionhelper.js.
  localLiquidColor(effects) {
    if (!effects || !effects.length) return 3694022;
    let r = 0, g = 0, b = 0, n = 0;
    for (const e of effects) {
      if (!e.particles) continue;
      const c = EFFECT_COLORS[e.id] || 0;
      for (let k = 0; k <= (e.amplifier | 0); k++) {
        r += ((c >> 16) & 255) / 255; g += ((c >> 8) & 255) / 255; b += (c & 255) / 255; n += 1;
      }
    }
    if (n === 0) return 0;
    return ((Math.trunc((r / n) * 255) << 16) | (Math.trunc((g / n) * 255) << 8) | Math.trunc((b / n) * 255));
  }

  throwSplash(dmg, lingering = null) {
    // vanilla 1.8 EntityPotion throw: eye-height launch along look, gravity arc
    const yaw = this.pos.yaw * Math.PI / 180, pitch = this.pos.pitch * Math.PI / 180;
    const dx = -Math.sin(yaw) * Math.cos(pitch), dy = -Math.sin(pitch), dz = Math.cos(yaw) * Math.cos(pitch);
    const sp = 1.5;
    const id = this.nextEid++;
    const rec = { x: this.pos.x, y: this.pos.y + 1.5, z: this.pos.z, vx: dx * sp, vy: dy * sp + 0.15, vz: dz * sp, age: 0, dmg, lingering };
    this.potions.set(id, rec);
    const en = lingering ? 'lingering_potion' : 'splash_potion';
    const st = simpleStack263(stackIdForMeta263(this, en, lingering ? 441 : 373), en, 1, dmg & 0x3fff, null);
    const md = spawnMeta263(en, { ...baseEntityValues263({}), DATA_ITEM_STACK: st }, rec);
    this.send({ name: 'spawn_entity', entityId: id, type: 73, x: this.pos.x, y: this.pos.y + 1.5, z: this.pos.z, pitch: 0, yaw: 0, objectData: dmg, velocity: { x: 0, y: 0, z: 0 }, name263: 'minecraft:' + en, metadata: md });
    this.playSoundEvent263(lingering ? 'entity.lingering_potion.throw' : 'entity.splash_potion.throw', this.pos.x, this.pos.y + 1.5, this.pos.z, 0.5, 0.4 / (Math.random() * 0.4 + 0.8) + 0.8, { entityId: id });
  }

  splashApply(x, y, z, dmg) {
    // vanilla 1.8 splash: entities within ~4 blocks, duration falls off with distance
    const effs = getPotionEffects(dmg | 0);
    const hit = (ex, ey, ez) => Math.hypot(x - ex, y - ey, z - ez);
    const pd = hit(this.pos.x, this.pos.y + 0.9, this.pos.z);
    if (pd < 4 && this.health > 0 && !this.isCreative()) {
      const f = Math.max(0.25, 1 - pd / 4 * 0.75);
      for (const e of effs) {
        if (e.id === 6) this.heal(Math.max(1, Math.round((4 << e.amplifier) * f)));
        else if (e.id === 7) { this.hurtCd = 0; this.damage(Math.max(1, Math.round((6 << e.amplifier) * f)), 'magic'); }
        else this.addFx(e.id, Math.max(1, Math.round(e.duration * f)), e.amplifier || 0);
      }
    }
    if (this.mobs) for (const [mid, m] of this.mobs.list) {
      if (hit(m.x, m.y + 0.5, m.z) >= 4 || m.health <= 0) continue;
      for (const e of effs) {
        if (e.id === 7) this.mobs.hurt(mid, 6 << e.amplifier, x, z);
        else if (e.id === 6) m.health = Math.min(20, m.health + (4 << e.amplifier));
        // lingering mob status fx deferred to mob-fx rung (mobs carry bare HP today)
      }
    }
    this.playSoundEvent263('entity.splash_potion.break', x, y, z, 1, 0.9 + Math.random() * 0.1);
  }

  // One projectile row through the Rust kernel (per-entity so events map to
  // the entity without needing an id field in the row). Returns null on error.
  rustProjCall(id, a, rowKind) {
    const bridge = this.entityBridge;
    if (!bridge || !bridge.ready) return null;
    const row = projectileToRow(id, rowKind, a);
    // Arrow extras: item stack + tipped/spectral/flame/punch/bane/crit are
    // not in the 16-field row, so carry them in the parallel extras slot.
    const extra = [
      rowKind === 0 ? ((a.item && a.item.id !== undefined ? a.item.id : ARROW_ITEM) | 0) : 0,
      rowKind === 0 ? ((a.item && a.item.damage) | 0) : 0,
      rowKind === 0 && a.potion !== null && a.potion !== undefined ? (a.potion | 0) : 0,
      rowKind === 0 && a.spectral ? 1 : 0,
      rowKind === 0 ? (a.punch | 0) : 0,
      rowKind === 0 ? (a.flame | 0) : 0,
      rowKind === 0 ? (a.bane | 0) : 0,
      rowKind === 0 && a.crit ? 1 : 0,
    ];
    const mobs = (this.mobs && this.mobs.list && this.mobs.list.size)
      ? [...this.mobs.list.values()].map((m) => mobToRow(m)) : undefined;
    const creative = this.isCreative() ? 1 : 0;
    const res = bridge.projectilesTick([row], {
      playerX: this.pos.x, playerY: this.pos.y, playerZ: this.pos.z, playerHealth: this.health,
      creative, playerCreative: creative, gameMode: this.gameMode || 0,
      extras: [extra], projExtras: [extra], extra, projExtra: extra, mobs,
    });
    return res && res.rc >= 0 ? res : null;
  }
  // A Rust projectile call failed after some entries were ticked: finish every
  // remaining projectile on the JS path (same tick order, same side effects)
  // instead of breaking out and leaving the rest unticked.
  projectilesJsRemainder(kind, ids) {
    const conf = { 0: ['shots', 'shotsTickJS'], 1: ['snows', 'snowsTickJS'], 2: ['snows', 'snowsTickJS'], 3: ['pearls', 'pearlsTickJS'], 4: ['potions', 'potionsTickJS'], 5: ['rockets', 'rocketsTickJS'] }[kind | 0];
    if (!conf || !ids || !ids.length) return;
    const [field, method] = conf;
    const orig = this[field];
    if (!orig || !orig.size) return;
    const temp = new Map();
    for (const id of ids) if (orig.has(id)) temp.set(id, orig.get(id));
    if (!temp.size) return;
    this[field] = temp;
    try { LocalServer.prototype[method].call(this); } finally { this[field] = orig; }
    for (const id of ids) if (!temp.has(id)) orig.delete(id);
  }
  projEntriesOk(bridge, map) {
    for (const [, a] of map) {
      if (!a || !Number.isFinite(a.x) || !Number.isFinite(a.y) || !Number.isFinite(a.z) || !bridge.covers(a.x, a.y, a.z)) return false;
    }
    return true;
  }
  potionsTick() {
    if (!this.potions || !this.potions.size) return;
    const bridge = this.entityBridge || (typeof this.ensureEntityBridge === 'function' ? this.ensureEntityBridge() : null);
    if (entityPathFor(this, 'proj') === 'js') { if (bridge) bridge.markJs('proj'); return LocalServer.prototype.potionsTickJS.call(this); }
    if (!bridge || !bridge.ready) { if (bridge) this.markEntityFallback('proj'); return LocalServer.prototype.potionsTickJS.call(this); }
    const entries = [...this.potions];
    for (let i = 0; i < entries.length; i++) {
      const [id, a] = entries[i];
      if (!this.potions.has(id)) continue;
      const res = this.rustProjCall(id, a, 4);
      if (!res) { this.projectilesJsRemainder(4, entries.slice(i).map(([rid]) => rid)); return; }
      let hit = null;
      for (const ev of res.events || []) { const e = eventToLive(ev); if (e.kind === 'potionHit') hit = e; }
      if (res.rows && res.rows.length) {
        projectileApplyRow(res.rows[0], 4, a);
        if ((this.tickN + id) % 2 === 0) this.send({ name: 'entity_teleport', entityId: id, x: a.x, y: a.y, z: a.z, yaw: 0, pitch: 0, onGround: false });
      } else {
        this.potions.delete(id);
        this.send({ name: 'entity_destroy', entityIds: [id] });
        if (hit) {
          if (a.lingering) this.spawnLingeringCloud(hit.x, hit.y, hit.z, a.lingering);
          else this.splashApply(hit.x, hit.y, hit.z, a.dmg);
        }
      }
    }
  }
  potionsTickJS() {
    if (!this.potions || !this.potions.size) return;
    for (const [id, a] of [...this.potions]) {
      a.age++;
      a.vy = Math.max(-2, a.vy - 0.05);
      a.x += a.vx; a.y += a.vy; a.z += a.vz;
      const solid = this.mobs ? this.mobs.solidAt(a.x, a.y, a.z)
        : (() => { const d = this.blockDef(idOf(this.getBlock(Math.floor(a.x), Math.floor(a.y), Math.floor(a.z)))); return d && d.boundingBox === 'block'; })();
      const hitP = this.health > 0 && Math.hypot(a.x - this.pos.x, (a.y - 0.5) - (this.pos.y + 0.9), a.z - this.pos.z) < 1.0;
      if (solid || hitP || a.age > 200 || a.y < -64) {
        this.potions.delete(id);
        this.send({ name: 'entity_destroy', entityIds: [id] });
        if (solid || hitP) {
          if (a.lingering) this.spawnLingeringCloud(a.x, a.y, a.z, a.lingering);
          else this.splashApply(a.x, a.y, a.z, a.dmg);
        }
        continue;
      }
      if ((this.tickN + id) % 2 === 0) {
        this.send({ name: 'entity_teleport', entityId: id, x: a.x, y: a.y, z: a.z, yaw: 0, pitch: 0, onGround: false });
      }
    }
  }

  // ---- boats (E-7a; vanilla EntityBoat shape, single player) --------
  boatSolidAt(x, y, z) {
    const id = idOf(this.getBlock(Math.floor(x), Math.floor(y), Math.floor(z)));
    if (id === 0 || id === B.WATER || id === B.WATER_S || id === 10 || id === B.LAVA_S) return false;
    const d = this.blockDef(id);
    return !!d && d.boundingBox === 'block';
  }
  onUseEntity(p) {
    if (p.mouse === 1) this.blockT = 0; // attacking drops the block (vanilla)
    const heldE = this.sinv && this.sinv.main ? this.sinv.main[this.game.heldSlot] : null;
    // 26.3 leash knots: shears cut, a lead binds player-leashed mobs/boats
    if (this.leashKnots && this.leashKnots.size) {
      for (const k of this.leashKnots.values()) {
        if (k.eid === p.target) {
          if (p.mouse === 0) {
            if (isShears263(heldE)) cutLeash263(this, { kind: 'knot', x: k.x, y: k.y, z: k.z }, heldE);
            else if (isLead263(heldE)) bindPlayerMobs263(this, k.x, k.y, k.z);
          }
          return;
        }
      }
    }
    if (this.boats && this.boats.has(p.target)) {
      if (p.mouse === 1) { this.boatBreakHit(p.target); return; }
      if (heldE && isLead263(heldE)) { useLeadOnTarget263(this, p.target, heldE); return; }
      if (heldE && isShears263(heldE)) { cutLeash263(this, p.target, heldE); return; }
      // 26.3 chest boat: use while riding (or sneak-use on foot) opens the
      // chest; normal use otherwise boards the boat.
      if (p.mouse === 0 && this.ridingBoat === p.target && this.boats.get(p.target).chest) {
        openBoatChest263(this, p.target);
        return;
      }
      // 26.3 chest boat: sneak-use opens the chest, normal use rides
      if (this.boatUse(p.target, heldE, this.sneaking)) return;
      return;
    }
    if (this.carts && this.carts.has(p.target)) { this.useCart(p.target, p.mouse); return; }
    if (p.mouse === 1 && this.paintings && this.paintingAt(p.target)) { this.breakPainting(p.target); return; } // left-click pops the painting (vanilla)
    if (this.frames && this.frameAt(p.target)) {
      if (p.mouse === 1) this.frameHit(p.target); // left-click: contents first, then the frame
      else {
        const heldF = this.isCreative() ? (p.item || heldE) : heldE;
        this.frameUse(this.frameAt(p.target), heldF);
      }
      return;
    }
    if (this.stands && this.standAt(p.target)) {
      if (p.mouse === 1) this.standHit(p.target); // left-click breaks the stand (vanilla)
      else {
        const heldS = this.isCreative() ? (p.item || heldE) : heldE;
        this.standUse(this.standAt(p.target), heldS);
      }
      return;
    }
    if (this.mobs) {
      const isMob = this.mobs.list && this.mobs.list.has(p.target);
      if (isMob && p.mouse === 0 && heldE && isLead263(heldE)) { useLeadOnTarget263(this, p.target, heldE); return; }
      if (isMob && p.mouse === 0 && heldE && isShears263(heldE)) { cutLeash263(this, p.target, heldE); return; }
      this.mobs.onUseEntity(p);
    }
  }
  tryMountHorse(id) {
    const m = this.mobs && this.mobs.list.get(id);
    if (!m || m.type !== 100 || this.ridingHorse >= 0 || this.ridingBoat >= 0 || this.ridingCart >= 0) return;
    if ((m.baby || 0) > 0) return; // foals can't be ridden (vanilla)
    if (this.gameMode === 3 || this.health <= 0) return;
    if (Math.hypot(m.x - this.pos.x, m.z - this.pos.z) > 6) return;
    this.ridingHorse = id;
    this.horseInput = { fwd: 0, side: 0 };
    this.send({ name: 'attach_entity', entityId: 1, vehicleId: id, leash: false });
  }
  dismountHorse() {
    const id = this.ridingHorse;
    if (id < 0) return;
    const m = this.mobs && this.mobs.list.get(id);
    this.ridingHorse = -1;
    this.horseInput = { fwd: 0, side: 0 };
    this.send({ name: 'attach_entity', entityId: 1, vehicleId: -1, leash: false });
    if (m) {
      // vanilla: land beside the horse
      this.pos.x = m.x + 1.5; this.pos.y = m.y + 1; this.pos.z = m.z;
      this.game.handlePacket({ name: 'position', x: this.pos.x, y: this.pos.y, z: this.pos.z, yaw: this.pos.yaw, pitch: this.pos.pitch, flags: 0 });
      this.markDirty();
    }
  }
  tryMountPig(id) {
    // vanilla: saddled adult pigs mount on right-click (6-block range,
    // any gamemode but spectator; not while riding anything else)
    const m = this.mobs && this.mobs.list.get(id);
    if (!m || m.type !== 90 || this.ridingPig >= 0 || this.ridingHorse >= 0 || this.ridingBoat >= 0 || this.ridingCart >= 0) return;
    if ((m.baby || 0) > 0 || !m.saddled) return;
    if (this.gameMode === 3 || this.health <= 0) return;
    if (Math.hypot(m.x - this.pos.x, m.z - this.pos.z) > 6) return;
    this.ridingPig = id;
    this.pigInput = { fwd: 0, side: 0 };
    this.send({ name: 'attach_entity', entityId: 1, vehicleId: id, leash: false });
  }
  dismountPig() {
    const id = this.ridingPig;
    if (id < 0) return;
    const m = this.mobs && this.mobs.list.get(id);
    this.ridingPig = -1;
    this.pigInput = { fwd: 0, side: 0 };
    this.send({ name: 'attach_entity', entityId: 1, vehicleId: -1, leash: false });
    if (m) {
      // vanilla: land beside the pig
      this.pos.x = m.x + 1.5; this.pos.y = m.y + 1; this.pos.z = m.z;
      this.game.handlePacket({ name: 'position', x: this.pos.x, y: this.pos.y, z: this.pos.z, yaw: this.pos.yaw, pitch: this.pos.pitch, flags: 0 });
      this.markDirty();
    }
  }
  pigBoost() {
    // carrot-on-a-stick boost (vanilla): surge + stick wear (25 uses).
    // Only while riding; harmless otherwise.
    const m = this.mobs && this.mobs.list.get(this.ridingPig);
    if (!m || m.type !== 90) return;
    const held = this.sinv.main[this.game.heldSlot];
    if (!held || held.id !== 398) return;
    m.boostT = 40; // ~2s surge (vanilla boost window)
    if (!this.isCreative()) {
      held.damage = (held.damage || 0) + 1;
      if (held.damage >= (this.maxDura.get(398) || 25)) this.sinv.main[this.game.heldSlot] = null;
      this.syncInventory();
    }
  }
  openHorseInv(id) {
    // tamed horses only (vanilla); slots live on the mob, mirrored
    // into the window like chest carts (server is authoritative)
    const m = this.mobs && this.mobs.list.get(id);
    if (!m || m.type !== 100 || !m.tame) return;
    if (this.openWin) this.onCloseWindow({ windowId: this.openWin.id });
    if (!m.slots) m.slots = [null, null];
    const win = new ContainerWindow(this.sinv.game, 13, 'EntityHorse', 'Horse', m.slots.length, id);
    win.container = m.slots.slice();
    this.openWin = { win, id: 13, horseId: id };
    this.send({ name: 'open_window', windowId: 13, inventoryType: 'EntityHorse', windowTitle: chatJson('Horse'), slotCount: m.slots.length, entityId: id });
    const items = [];
    for (let i = 0; i < win.slots.length; i++) items.push(win.get(i));
    this.send({ name: 'window_items', windowId: 13, items });
  }
  horseAfterClick() {
    // server-side slot rules mirror the client (saddle 329 / armor
    // 417-419 on horses only, 1-high; chest pack slots 2+ anything);
    // rejects return to the player (never voided)
    const o = this.openWin;
    if (!o || o.horseId === undefined) return;
    const m = this.mobs && this.mobs.list.get(o.horseId);
    const donkey = m && (m.horseType || 0) !== 0;
    const c = o.win.container;
    if (c[0] && c[0].id !== 329) { this.addToPlayer(c[0]); c[0] = null; }
    if (c[1] && (!(c[1].id >= 417 && c[1].id <= 419) || donkey)) { this.addToPlayer(c[1]); c[1] = null; }
    if (c[0]) c[0].count = 1;
    if (c[1]) c[1].count = 1;
    if (m) { m.slots = c.map((s) => s || null); this.mobs.refreshHorseGear(m); }
  }
  onSteer(p) {
    if (this.ridingCart >= 0) { if ((p.flags & 2)) this.dismountCart(); return; } // carts ignore steering; sneak dismounts
    if (this.ridingHorse >= 0) {
      this.horseInput = { fwd: p.forward || 0, side: p.sideways || 0 };
      if ((p.flags & 2)) this.dismountHorse(); // sneak dismount (vanilla)
      return; // H1b: steering drives the horse from horseInput
    }
    if (this.ridingPig >= 0) {
      this.pigInput = { fwd: p.forward || 0, side: p.sideways || 0 };
      if ((p.flags & 2)) this.dismountPig(); // sneak dismount (vanilla)
      return; // P1: steering drives the pig from pigInput
    }
    if (this.ridingBoat < 0) return;
    this.boatInput = { fwd: p.forward || 0, side: p.sideways || 0 };
    if ((p.flags & 2)) this.dismountBoat(); // sneak dismount (vanilla)
  }
  // ---- minecart spawn/respawn + tick driver (E-7b) --------
  spawnArrows() {
    // (re)emit every stuck arrow of the current dimension (boot + travel);
    // flying arrows are transient and never survive a boot or swap
    if (!this.shots) return;
    for (const [id, a] of this.shots) {
      if (!a || !a.stuck) continue;
      const en = a.spectral ? 'spectral_arrow' : 'arrow';
      const md = spawnMeta263(en, arrowMetaValues263(a, a._effectColor || 0), a);
      this.send({ name: 'spawn_entity', entityId: id, type: 60, x: a.x, y: a.y, z: a.z, pitch: 0, yaw: 0, objectData: 1, velocity: { x: 0, y: 0, z: 0 }, name263: 'minecraft:' + en, metadata: md });
    }
  }
  // ---- minecarts (E-7b; vanilla EntityMinecart shapes, single player) --------
  // ---- ender pearls (E-4a; vanilla EntityEnderPearl, single player) --------
  throwPearl() {
    // same launch as splash (eye height, along look, 1.5 + lift)
    const yaw = this.pos.yaw * Math.PI / 180, pitch = this.pos.pitch * Math.PI / 180;
    const dx = -Math.sin(yaw) * Math.cos(pitch), dy = -Math.sin(pitch), dz = Math.cos(yaw) * Math.cos(pitch);
    const id = this.nextEid++;
    const rec = { x: this.pos.x, y: this.pos.y + 1.5, z: this.pos.z, vx: dx * 1.5, vy: dy * 1.5 + 0.15, vz: dz * 1.5, age: 0 };
    this.pearls.set(id, rec);
    const st = simpleStack263(stackIdForMeta263(this, 'ender_pearl', 368), 'ender_pearl', 1, 0);
    const md = spawnMeta263('ender_pearl', { ...baseEntityValues263({}), DATA_ITEM_STACK: st }, rec);
    this.send({ name: 'spawn_entity', entityId: id, type: 65, x: this.pos.x, y: this.pos.y + 1.5, z: this.pos.z, pitch: 0, yaw: 0, objectData: 0, velocity: { x: 0, y: 0, z: 0 }, name263: 'minecraft:ender_pearl', metadata: md });
    this.playSoundEvent263('entity.ender_pearl.throw', this.pos.x, this.pos.y + 1.5, this.pos.z, 0.5, 0.4 / (Math.random() * 0.4 + 0.8) + 0.8, { entityId: id });
  }

  pearlPoof(x, y, z) {
    this.send({ name: 'world_particles', particleId: 24, particles: 24, x, y, z, offsetX: 0.5, offsetY: 0.5, offsetZ: 0.5, particleData: 1, data: [] });
  }

  pearlHit(id, a) {
    this.pearls.delete(id);
    this.send({ name: 'entity_destroy', entityIds: [id] });
    if (this.health <= 0) return;
    this.pearlPoof(this.pos.x, this.pos.y + 0.9, this.pos.z);
    // land on top of the struck cell when possible (vanilla nudges out)
    this.pos.x = a.x; this.pos.z = a.z;
    this.pos.y = Math.max(a.y, Math.floor(a.y) + 0.05);
    this.game.handlePacket({ name: 'position', x: this.pos.x, y: this.pos.y, z: this.pos.z, yaw: this.pos.yaw, pitch: this.pos.pitch, flags: 0 });
    this.pearlPoof(a.x, a.y + 0.9, a.z);
    if (!this.isCreative()) {
      this.hurtCd = 0;
      this.damage(5, 'fall'); // vanilla pearl: 5 fall damage (feather fall applies via armor in damage())
      if (this.mobs && Math.random() < 0.05) this.mobs.spawn(67, a.x, a.y, a.z); // endermite
    }
    this.markDirty();
  }

  pearlsTick() {
    if (!this.pearls || !this.pearls.size) return;
    const bridge = this.entityBridge || (typeof this.ensureEntityBridge === 'function' ? this.ensureEntityBridge() : null);
    if (entityPathFor(this, 'proj') === 'js') { if (bridge) bridge.markJs('proj'); return LocalServer.prototype.pearlsTickJS.call(this); }
    if (!bridge || !bridge.ready) { if (bridge) this.markEntityFallback('proj'); return LocalServer.prototype.pearlsTickJS.call(this); }
    const entries = [...this.pearls];
    for (let i = 0; i < entries.length; i++) {
      const [id, a] = entries[i];
      if (!this.pearls.has(id)) continue;
      const res = this.rustProjCall(id, a, 3);
      if (!res) { this.projectilesJsRemainder(3, entries.slice(i).map(([rid]) => rid)); return; }
      let hit = null;
      for (const ev of res.events || []) { const e = eventToLive(ev); if (e.kind === 'pearlHit') hit = e; }
      if (res.rows && res.rows.length) {
        projectileApplyRow(res.rows[0], 3, a);
        if ((this.tickN + id) % 2 === 0) this.send({ name: 'entity_teleport', entityId: id, x: a.x, y: a.y, z: a.z, yaw: 0, pitch: 0, onGround: false });
      } else if (hit) {
        this.pearlHit(id, { ...a, x: hit.x, y: hit.y, z: hit.z });
      } else {
        this.pearls.delete(id);
        this.send({ name: 'entity_destroy', entityIds: [id] });
      }
    }
  }
  pearlsTickJS() {
    if (!this.pearls || !this.pearls.size) return;
    for (const [id, a] of [...this.pearls]) {
      a.age++;
      a.vy = Math.max(-2, a.vy - 0.05);
      a.x += a.vx; a.y += a.vy; a.z += a.vz;
      const solid = this.mobs ? this.mobs.solidAt(a.x, a.y, a.z)
        : (() => { const d = this.blockDef(idOf(this.getBlock(Math.floor(a.x), Math.floor(a.y), Math.floor(a.z)))); return d && d.boundingBox === 'block'; })();
      if (solid || a.age > 200 || a.y < -64) {
        if (solid) this.pearlHit(id, a);
        else { this.pearls.delete(id); this.send({ name: 'entity_destroy', entityIds: [id] }); }
        continue;
      }
      if ((this.tickN + id) % 2 === 0) {
        this.send({ name: 'entity_teleport', entityId: id, x: a.x, y: a.y, z: a.z, yaw: 0, pitch: 0, onGround: false });
      }
    }
  }

  // ---- eyes of ender (RS-6d; vanilla EntityEnderEye, single player) --------
  throwEye() {
    // launched toward the nearest stronghold ring position (vanilla targets
    // the structure start, not the portal room); other dimensions fall back
    // to facing. Client already predicts the throw + consume; the server is
    // authoritative here so survival stays in sync.
    let tx = null, tz = null;
    try {
      const g = this.gen;
      const near = g && g.nearestStronghold ? g.nearestStronghold(this.pos.x, this.pos.z) : null;
      if (near) { tx = near.x; tz = near.z; }
    } catch {}
    if (tx === null) {
      const yaw = this.pos.yaw * Math.PI / 180;
      tx = this.pos.x - Math.sin(yaw) * 64; tz = this.pos.z + Math.cos(yaw) * 64;
    }
    const dx = tx - this.pos.x, dz = tz - this.pos.z;
    const d = Math.max(1, Math.hypot(dx, dz));
    const id = this.nextEid++;
    const rec = { x: this.pos.x, y: this.pos.y + 1.5, z: this.pos.z, vx: dx / d * 0.6, vy: 0.12, vz: dz / d * 0.6, tx, tz, age: 0 };
    this.eyes.set(id, rec);
    const st = simpleStack263(stackIdForMeta263(this, 'eye_of_ender', 381), 'eye_of_ender', 1, 0);
    const md = spawnMeta263('eye_of_ender', { ...baseEntityValues263({}), DATA_ITEM_STACK: st }, rec);
    this.send({ name: 'spawn_entity', entityId: id, type: 72, x: this.pos.x, y: this.pos.y + 1.5, z: this.pos.z, pitch: 0, yaw: 0, objectData: 0, velocity: { x: 0, y: 0, z: 0 }, name263: 'minecraft:eye_of_ender', metadata: md });
    this.playSoundEvent263('entity.ender_eye.launch', this.pos.x, this.pos.y + 1.5, this.pos.z, 0.5, 0.4 / (Math.random() * 0.4 + 0.8) + 0.8, { entityId: id });
  }

  eyesTick() {
    if (!this.eyes || !this.eyes.size) return;
    for (const [id, a] of [...this.eyes]) {
      a.age++;
      const dx = a.tx - a.x, dz = a.tz - a.z;
      const dh = Math.hypot(dx, dz);
      if (dh < 12) {
        // over the stronghold: vanilla drops the eye straight down
        a.vx *= 0.8; a.vz *= 0.8; a.vy = Math.max(-0.6, a.vy - 0.08);
      } else {
        const sp = 0.6;
        a.vx = dx / Math.max(1, dh) * sp; a.vz = dz / Math.max(1, dh) * sp;
        a.vy += (0.02 - a.vy) * 0.1;
      }
      a.x += a.vx; a.y += a.vy; a.z += a.vz;
      if (a.age > 80 || a.y < -64) {
        this.eyes.delete(id);
        this.send({ name: 'entity_destroy', entityIds: [id] });
        if (Math.random() < 0.2) {
          // shatter (vanilla 1/5): eye-crack particles, no drop
          this.send({ name: 'world_particles', particleId: 36, particles: 8, x: a.x, y: a.y, z: a.z, offsetX: 0.2, offsetY: 0.2, offsetZ: 0.2, particleData: 1, data: [381, 0] });
        } else this.spawnDrop(a.x, a.y, a.z, { id: 381, count: 1, damage: 0, nbt: null });
        continue;
      }
      if ((this.tickN + id) % 2 === 0) {
        this.send({ name: 'entity_teleport', entityId: id, x: a.x, y: a.y, z: a.z, yaw: 0, pitch: 0, onGround: false });
      }
    }
  }

  // ---- fireworks (P5; vanilla EntityFireworkRocket shape, no damage in 1.8)
  launchRocket(x, y, z, item, motion) {
    // item is the full rocket stack entry (id 401 + Fireworks NBT; keep the
    // legacy 402 serialization id); the client renders from metadata slot 8
    const flight = item ? fwFlightOf(item) : 1;
    const id = this.nextEid++;
    const life = 10 * Math.max(0, flight) + ((Math.random() * 6) | 0) + ((Math.random() * 7) | 0);
    const r = {
      id, x, y, z,
      vx: motion ? motion[0] : (Math.random() - Math.random()) * 0.001,
      vy: motion ? motion[1] : 0.05,
      vz: motion ? motion[2] : (Math.random() - Math.random()) * 0.001,
      age: 0, life,
      item: { id: 401, count: 1, damage: 0, nbt: (item && item.nbt) || null },
    };
    if (!this.rockets) this.rockets = new Map();
    this.rockets.set(id, r);
    const md = spawnMeta263('firework_rocket', {
      ...baseEntityValues263({}), DATA_ID_FIREWORKS_ITEM: r.item, DATA_ATTACHED_TO_TARGET: null, DATA_SHOT_AT_ANGLE: false,
    }, r);
    this.send({ name: 'spawn_entity', entityId: id, type: 76, x, y, z, pitch: 0, yaw: 0, objectData: 0, velocity: { x: 0, y: 0, z: 0 }, name263: 'minecraft:firework_rocket', metadata: md });
    this.playSoundEvent263('entity.firework_rocket.launch', x, y, z, 1, 1, { entityId: id });
    this.markDirty();
  }

  rocketsTick() {
    if (!this.rockets || !this.rockets.size) return;
    const bridge = this.entityBridge || (typeof this.ensureEntityBridge === 'function' ? this.ensureEntityBridge() : null);
    if (entityPathFor(this, 'proj') === 'js') { if (bridge) bridge.markJs('proj'); return LocalServer.prototype.rocketsTickJS.call(this); }
    if (!bridge || !bridge.ready) { if (bridge) this.markEntityFallback('proj'); return LocalServer.prototype.rocketsTickJS.call(this); }
    const entries = [...this.rockets];
    for (let i = 0; i < entries.length; i++) {
      const [id, r] = entries[i];
      if (!this.rockets.has(id)) continue;
      const res = this.rustProjCall(id, r, 5);
      if (!res) { this.projectilesJsRemainder(5, entries.slice(i).map(([rid]) => rid)); return; }
      if (res.rows && res.rows.length) {
        projectileApplyRow(res.rows[0], 5, r);
        if ((this.tickN + id) % 2 === 0) this.send({ name: 'entity_teleport', entityId: id, x: r.x, y: r.y, z: r.z, yaw: 0, pitch: 0, onGround: false });
      } else {
        this.rockets.delete(id);
        this.send({ name: 'entity_status', entityId: id, entityStatus: 17 });
        this.send({ name: 'entity_destroy', entityIds: [id] });
      }
    }
  }
  rocketsTickJS() {
    if (!this.rockets || !this.rockets.size) return;
    for (const [id, r] of [...this.rockets]) {
      r.age++;
      // EntityFireworkRocket.onUpdate: xz *= 1.15, y += 0.04, then move
      r.vx *= 1.15; r.vz *= 1.15; r.vy += 0.04;
      r.x += r.vx; r.y += r.vy; r.z += r.vz;
      if (r.age > r.life) {
        this.rockets.delete(id);
        this.send({ name: 'entity_status', entityId: id, entityStatus: 17 });
        this.send({ name: 'entity_destroy', entityIds: [id] });
        continue;
      }
      if ((this.tickN + id) % 2 === 0) {
        this.send({ name: 'entity_teleport', entityId: id, x: r.x, y: r.y, z: r.z, yaw: 0, pitch: 0, onGround: false });
      }
    }
  }

  // ---- fishing (E-4b; vanilla EntityFishHook shape, single player) ---------
  rodEnch(held, id) {
    for (const [eid, lv] of this.anvilEnchPairs(held)) if (eid === id) return lv | 0;
    return 0;
  }

  // ---- snowballs & eggs (E-4c; vanilla EntitySnowball/EntityEgg) -----------
  throwSnow(kind) {
    // same launch as pearls; snow = entity 61, egg = entity 62
    const yaw = this.pos.yaw * Math.PI / 180, pitch = this.pos.pitch * Math.PI / 180;
    const dx = -Math.sin(yaw) * Math.cos(pitch), dy = -Math.sin(pitch), dz = Math.cos(yaw) * Math.cos(pitch);
    this.spawnThrowable(kind, this.pos.x, this.pos.y + 1.5, this.pos.z, dx, dy, dz, [this.pos.x, this.pos.y, this.pos.z]);
  }

  // One thrown snowball or egg from a point in a direction (a player hand or
  // a dispenser mouth). at is only the sound position; it defaults to the
  // spawn point.
  spawnThrowable(kind, x, y, z, dx, dy, dz, at) {
    const id = this.nextEid++;
    if (!this.snows) this.snows = new Map();
    const rec = { x, y, z, vx: dx * 1.5, vy: dy * 1.5 + 0.15, vz: dz * 1.5, age: 0, kind };
    this.snows.set(id, rec);
    const en = kind === 'snow' ? 'snowball' : 'egg';
    const fallbackId = kind === 'snow' ? 332 : 344;
    const st = simpleStack263(stackIdForMeta263(this, en, fallbackId), en, 1, 0);
    const md = spawnMeta263(en, { ...baseEntityValues263({}), DATA_ITEM_STACK: st }, rec);
    this.send({ name: 'spawn_entity', entityId: id, type: kind === 'snow' ? 61 : 62, x, y, z, pitch: 0, yaw: 0, objectData: 0, velocity: { x: 0, y: 0, z: 0 }, name263: 'minecraft:' + en, metadata: md });
    const [sx, sy, sz] = at || [x, y, z];
    this.playSoundEvent263(kind === 'snow' ? 'entity.snowball.throw' : 'entity.egg.throw', sx, sy, sz, 0.5, 0.4 / (Math.random() * 0.4 + 0.8) + 0.8, { entityId: id });
  }

  snowHit(id, a) {
    this.snows.delete(id);
    this.send({ name: 'entity_destroy', entityIds: [id] });
    // item-crack burst (31/32 both map to the snowball sprite client-side)
    this.send({ name: 'world_particles', particleId: 31, particles: 8, x: a.x, y: a.y, z: a.z, offsetX: 0.2, offsetY: 0.2, offsetZ: 0.2, particleData: 0.5, data: [] });
    if (this.mobs && a.mobId !== undefined) {
      const m = this.mobs.list.get(a.mobId);
      if (m && m.health > 0) {
        if (a.kind === 'snow' && m.type === 61) this.mobs.hurt(a.mobId, 3, a.x - a.vx, a.z - a.vz);
        else this.mobs.hurt(a.mobId, 0, a.x - a.vx, a.z - a.vz); // knockback only
      }
    }
    if (a.kind === 'egg' && Math.random() < 0.125 && this.mobs) this.mobs.spawn(93, a.x, a.y, a.z);
  }

  snowsTick() {
    if (!this.snows || !this.snows.size) return;
    const bridge = this.entityBridge || (typeof this.ensureEntityBridge === 'function' ? this.ensureEntityBridge() : null);
    if (entityPathFor(this, 'proj') === 'js') { if (bridge) bridge.markJs('proj'); return LocalServer.prototype.snowsTickJS.call(this); }
    if (!bridge || !bridge.ready) { if (bridge) this.markEntityFallback('proj'); return LocalServer.prototype.snowsTickJS.call(this); }
    const entries = [...this.snows];
    for (let i = 0; i < entries.length; i++) {
      const [id, a] = entries[i];
      if (!this.snows.has(id)) continue;
      const rowKind = a.kind === 'egg' ? 2 : 1;
      const res = this.rustProjCall(id, a, rowKind);
      if (!res) { this.projectilesJsRemainder(rowKind, entries.slice(i).map(([rid]) => rid)); return; }
      let hit = null, hitMobId;
      for (const ev of res.events || []) {
        if (!ev || (ev[0] | 0) !== 7) continue;
        hit = { kindCode: ev[1] | 0, x: ev[2], y: ev[3], z: ev[4] };
        hitMobId = ev[5] ? (ev[5] | 0) : undefined;
      }
      if (res.rows && res.rows.length) {
        projectileApplyRow(res.rows[0], rowKind, a);
        if ((this.tickN + id) % 2 === 0) this.send({ name: 'entity_teleport', entityId: id, x: a.x, y: a.y, z: a.z, yaw: 0, pitch: 0, onGround: false });
      } else if (hit) {
        this.snowHit(id, { ...a, x: hit.x, y: hit.y, z: hit.z, kind: (hit.kindCode | 0) === 2 ? 'egg' : 'snow', mobId: hitMobId });
      } else {
        this.snows.delete(id);
        this.send({ name: 'entity_destroy', entityIds: [id] });
      }
    }
  }
  snowsTickJS() {
    if (!this.snows || !this.snows.size) return;
    for (const [id, a] of [...this.snows]) {
      a.age++;
      a.vy = Math.max(-2, a.vy - 0.05);
      a.x += a.vx; a.y += a.vy; a.z += a.vz;
      // mob collision first (1.2-block radius, closest one)
      if (this.mobs) {
        let best = null, bd = 1.44;
        for (const [mid, m] of this.mobs.list) {
          if (m.health <= 0) continue;
          const d2 = (a.x - m.x) ** 2 + ((a.y - 0.5) - (m.y + 0.5)) ** 2 + (a.z - m.z) ** 2;
          if (d2 < bd) { bd = d2; best = mid; }
        }
        if (best !== null) { a.mobId = best; this.snowHit(id, a); continue; }
      }
      const solid = this.mobs ? this.mobs.solidAt(a.x, a.y, a.z)
        : (() => { const d = this.blockDef(idOf(this.getBlock(Math.floor(a.x), Math.floor(a.y), Math.floor(a.z)))); return d && d.boundingBox === 'block'; })();
      if (solid || a.age > 200 || a.y < -64) {
        if (solid) this.snowHit(id, a);
        else { this.snows.delete(id); this.send({ name: 'entity_destroy', entityIds: [id] }); }
        continue;
      }
      if ((this.tickN + id) % 2 === 0) {
        this.send({ name: 'entity_teleport', entityId: id, x: a.x, y: a.y, z: a.z, yaw: 0, pitch: 0, onGround: false });
      }
    }
  }

  // ---- bows and arrows (vanilla ItemBow + EntityArrow) ----------------------
  // Every arrow in the game -- player bow, skeleton/stray, dispenser -- is
  // created by fireArrow() and flown by shotsTick(), so charge damage, crits,
  // Punch, Flame, potion tips and pickup are one path.
  arrowOrder() {
    // vanilla consume order: hotbar slots first, then the main inventory
    const out = [];
    for (let i = 0; i < 9; i++) out.push(i);
    for (let i = 9; i < this.sinv.main.length; i++) out.push(i);
    return out;
  }

  // Stuck arrows ride the dimension state (vanilla saves inGround arrows with
  // the chunk); the item travels with it so pickup returns the right arrow.
  packArrow(id, a) {
    return {
      id, x: a.x, y: a.y, z: a.z, creative: !!a.creative,
      item: a.item ? { ...a.item } : plainArrowItem(),
      potion: a.potion === undefined ? null : a.potion,
      spectral: !!a.spectral, slow: !!a.slow, poison: a.poison || 0,
    };
  }

  restoreArrow(o) {
    this.shots.set(o.id, {
      id: o.id, x: o.x, y: o.y, z: o.z, vx: 0, vy: 0, vz: 0, age: 0,
      baseDamage: ARROW_BASE_DAMAGE, punch: 0, flame: 0, bane: 0,
      crit: false, fromPlayer: false, owner: null, creative: !!o.creative,
      potion: o.potion === undefined ? null : o.potion, spectral: !!o.spectral, slow: !!o.slow, poison: o.poison || 0,
      item: o.item ? { ...o.item } : plainArrowItem(),
      stuck: true, stuckAge: 0,
    });
  }

  fireArrow(o) {
    const v = aimVelocity(o.dx, o.dy, o.dz, o.speed, o.inaccuracy || 0, o.rand || Math.random);
    const id = this.nextEid++;
    const a = {
      id, x: o.x, y: o.y, z: o.z, vx: v.x, vy: v.y, vz: v.z,
      age: 0,
      baseDamage: o.baseDamage !== undefined ? o.baseDamage : ARROW_BASE_DAMAGE,
      punch: o.punch | 0, flame: o.flame | 0, bane: o.bane | 0,
      crit: !!o.crit, fromPlayer: !!o.fromPlayer, owner: o.owner === undefined ? null : o.owner,
      creative: !!o.creative,
      potion: o.potion === undefined ? null : o.potion,
      spectral: !!o.spectral, slow: !!o.slow,
      poison: Number.isFinite(o.poison) ? Math.max(0, o.poison | 0) : 0,
      item: o.item ? { ...o.item } : plainArrowItem(),
      stuck: false, stuckAge: 0,
    };
    this.shots.set(id, a);
    const en = a.spectral ? 'spectral_arrow' : 'arrow';
    if (!a.spectral) {
      try { a._effectColor = a.potion !== null && a.potion !== undefined ? (this.localLiquidColor(getPotionEffects(a.potion)) | 0) : 0; } catch { a._effectColor = 0; }
    } else a._effectColor = 0;
    const md = spawnMeta263(en, arrowMetaValues263(a, a._effectColor), a);
    this.send({ name: 'spawn_entity', entityId: id, type: 60, x: a.x, y: a.y, z: a.z, pitch: 0, yaw: 0, objectData: 1, velocity: { x: 0, y: 0, z: 0 }, name263: 'minecraft:' + en, metadata: md });
    return a;
  }

  shootBow() {
    const held = this.sinv.main[this.game.heldSlot];
    const isCrossbow = !!held && held.id === 6306;
    if (!held || (!isCrossbow && held.id !== 261)) { this.bowDrawStart = 0; this.bowDrawCrossbow = false; return; }
    const creative = this.isCreative();
    let power = 0, punch = 0, flame = 0, inf = 0, bane = 0, spectral = false;
    try {
      for (const [eid, lv] of this.anvilEnchPairs(held)) {
        if (eid === 48) power += lv | 0;
        else if (eid === 49) punch += lv | 0;
        else if (eid === 50) flame += lv | 0;
        else if (eid === 51) inf += lv | 0;
        else if (eid === 18) bane += lv | 0;
        else if (eid === SPECTRAL_ENCH_ID) spectral = true;
      }
    } catch { }
    // Vanilla charge: ticks held -> charge = (t^2 + 2t)/3, t = ticks/20.
    // Under 0.1 the shot aborts and nothing is used. No recorded press
    // (older clients, macros) falls back to a full draw.
    const start = this.bowDrawStart | 0;
    const ticks = start > 0 && this.bowDrawSlot === this.game.heldSlot ? Math.max(0, this.tickN - start) : 20;
    const wasCrossbow = isCrossbow || !!this.bowDrawCrossbow;
    this.bowDrawStart = 0; this.bowDrawCrossbow = false;
    const charge = wasCrossbow ? 1 : bowCharge(ticks);
    if (!wasCrossbow && !chargeCanFire(charge)) return;
    // Ammo: first arrow stack in the vanilla order. Infinity needs one arrow
    // in the inventory, keeps plain arrows, and is consumed by tipped and
    // spectral arrows (vanilla since 1.9; 1.8 had no tipped arrows).
    let slot = -1;
    for (const i of this.arrowOrder()) {
      const it = this.sinv.main[i];
      if (it && isArrowItem(it.id) && (it.count | 0) > 0) { slot = i; break; }
    }
    if (!creative && slot < 0) return;
    const ammo = slot >= 0 ? this.sinv.main[slot] : null;
    const infinite = inf > 0 && !!ammo && ammo.id === 262;
    if (!creative && !infinite) {
      ammo.count--;
      if (ammo.count <= 0) this.sinv.main[slot] = null;
    }
    const yaw = this.pos.yaw * Math.PI / 180, pitch = this.pos.pitch * Math.PI / 180;
    const dx = -Math.sin(yaw) * Math.cos(pitch), dy = -Math.sin(pitch), dz = Math.cos(yaw) * Math.cos(pitch);
    const shot = this.fireArrow({
      x: this.pos.x, y: this.pos.y + 1.5, z: this.pos.z, dx, dy, dz,
      speed: bowArrowSpeed(charge), inaccuracy: 1.0,
      baseDamage: powerBaseDamage(power), punch, flame, bane,
      crit: isCritical(charge), fromPlayer: true, creative: creative || infinite,
      potion: ammo && ammo.id === TIPPED_ARROW_ITEM ? (ammo.damage | 0) : null,
      // a spectral arrow carries the type; the spectral enchant makes any
      // arrow spectral, and a normal bow with a plain arrow never does
      spectral: spectral || (!!ammo && ammo.id === SPECTRAL_ARROW_ITEM),
      // infinity/creative arrows cannot be picked up in survival (pickup 2)
      item: ammo ? { id: ammo.id, count: 1, damage: ammo.damage | 0, nbt: ammo.nbt || null } : plainArrowItem(),
    });
    if (wasCrossbow) {
      this.playSoundEvent263('item.crossbow.loading_end', this.pos.x, this.pos.y, this.pos.z, 1, 1);
      this.playSoundEvent263('item.crossbow.shoot', this.pos.x, this.pos.y + 1.5, this.pos.z, 1, 1, { entityId: shot.id });
    } else {
      this.playSoundEvent263('entity.arrow.shoot', this.pos.x, this.pos.y + 1.5, this.pos.z, 1, 1 / (Math.random() * 0.4 + 1.2) + charge * 0.5, { entityId: shot.id });
    }
    if (!creative) {
      held.damage = (held.damage || 0) + 1;
      if (held.damage >= (this.maxDura.get(held.id) || 384)) this.sinv.main[this.game.heldSlot] = null;
    }
    try {
      this.stat('stat.useItem.' + held.id);
      if (held && (held.damage | 0) >= (this.maxDura.get(held.id) || 384)) this.stat('stat.breakItem.' + held.id);
    } catch {}
    this.syncInventory();
  }

  // Arrow hit on a mob: vanilla EntityArrow.onHit damage, Punch, Flame, tips.
  shotHit(id, a) {
    this.shots.delete(id);
    this.send({ name: 'entity_destroy', entityIds: [id] });
    this.playSoundEvent263('entity.arrow.hit', a.x, a.y, a.z, 1, 1);
    if (!this.mobs || a.mobId === undefined) return;
    const m = this.mobs.list.get(a.mobId);
    if (!m || m.health <= 0) return;
    const speed = Math.hypot(a.vx || 0, a.vy || 0, a.vz || 0);
    let dmg = arrowDamage(speed, a.baseDamage);
    // crit: uniform extra 0..floor(dmg/2)+1, not a flat multiplier
    if (a.crit) dmg += critBonus(dmg, (n) => this.mobs.rnd.nextInt(n));
    const push = punchPush(a.punch, a.vx, a.vz);
    // tamed standing wolves avenge the shot target (vanilla, hostiles only)
    if (m.type !== 95 && this.mobs.HOSTILE.has(m.type)) for (const o of this.mobs.list.values()) {
      if (o.type === 95 && o.tame && !o.sitting && (!o.target || !this.mobs.list.get(o.target))) o.target = m.id;
    }
    if (a.flame && !flameIgnores(m.type)) { m.burnT = FLAME_TICKS; this.mobs.sendBurnMeta(m); }
    if (a.spectral) {
      this.mobs.addEffect(m, EFFECT_GLOWING, SPECTRAL_GLOWING_TICKS, 0);
      // the client needs the effect on the mob itself for the glow outline
      this.send({ name: 'entity_effect', entityId: m.id, effectId: EFFECT_GLOWING, amplifier: 0, duration: SPECTRAL_GLOWING_TICKS, hideParticles: false });
      if (!this.glowQ) this.glowQ = new Map();
      this.glowQ.set(m.id, this.tickN + SPECTRAL_GLOWING_TICKS);
    }
    if (a.slow) this.mobs.addEffect(m, 2, 600, 0); // stray arrow: Slowness I 30 s
    if (a.poison > 0) this.mobs.addEffect(m, 19, a.poison, 0); // bogged arrow: Poison
    if (a.potion !== null && a.potion !== undefined) this.mobs.applyPotionArrow(m, a.potion);
    if (a.bane && (this.generator === '263' ? ETAGS263.isArthropod263(mobName263(m.type) || '') : ARTHROPODS.includes(m.type))) {
      this.mobs.addEffect(m, 2, 20 + this.mobs.rnd.nextInt(10 * (a.bane | 0)), 3); // Slowness IV
    }
    try {
      this.stat('stat.damageDealt', Math.round(dmg * 10));
      if (dmg >= 18) this.achUnlock('overkill');
      if (m.type === 51) {
        const d = Math.hypot(m.x - this.pos.x, m.y - this.pos.y, m.z - this.pos.z);
        if (d >= 50) this.achUnlock('snipeSkeleton');
      }
    } catch {}
    if (this.generator === '263') m._lootDmg = { projectile: true, attacker: 0 };
    this.mobs.hurt(a.mobId, dmg, a.x - a.vx, a.z - a.vz, 0, 0, 1, push); // pk=1: bow kills can drop skulls
  }

  // Arrow hit on the player (mob arrows; player arrows never hit their owner).
  arrowHitPlayer(id, a) {
    this.shots.delete(id);
    this.send({ name: 'entity_destroy', entityIds: [id] });
    this.playSoundEvent263('entity.arrow.hit_player', a.x, a.y, a.z, 1, 1);
    const speed = Math.hypot(a.vx || 0, a.vy || 0, a.vz || 0);
    let dmg = arrowDamage(speed, a.baseDamage);
    if (a.crit) dmg += critBonus(dmg, (n) => Math.floor(Math.random() * n));
    if (a.flame && !this.effects.has(12)) this.burnT = Math.max(this.burnT || 0, FLAME_TICKS);
    if (a.spectral) this.addEffect(EFFECT_GLOWING, SPECTRAL_GLOWING_TICKS, 0);
    if (a.slow) this.addEffect(2, 600, 0); // stray arrow: Slowness I 30 s
    if (a.poison > 0) this.addEffect(19, a.poison, 0); // bogged arrow: Poison
    if (a.potion !== null && a.potion !== undefined) {
      for (const e of getPotionEffects(a.potion)) this.addEffect(e.id, tippedDuration(e.duration), e.amplifier || 0);
    }
    this.damage(dmg, 'arrow', a.owner);
  }

  shotsTick() {
    if (!this.shots || !this.shots.size) return;
    const bridge = this.entityBridge || (typeof this.ensureEntityBridge === 'function' ? this.ensureEntityBridge() : null);
    if (entityPathFor(this, 'proj') === 'js') { if (bridge) bridge.markJs('proj'); return LocalServer.prototype.shotsTickJS.call(this); }
    if (!bridge || !bridge.ready) { if (bridge) this.markEntityFallback('proj'); return LocalServer.prototype.shotsTickJS.call(this); }
    const entries = [...this.shots.entries()];
    let ok = true;
    for (const [, a] of entries) {
      if (!a || !Number.isFinite(a.x) || !Number.isFinite(a.y) || !Number.isFinite(a.z)) { ok = false; break; }
    }
    if (!ok) { this.markEntityFallback('proj'); return LocalServer.prototype.shotsTickJS.call(this); }
    for (let i = 0; i < entries.length; i++) {
      const [id, a] = entries[i];
      if (!this.shots.has(id)) continue;
      const res = this.rustProjCall(id, a, 0);
      if (!res) { this.projectilesJsRemainder(0, entries.slice(i).map(([rid]) => rid)); return; }
      // Rust stuck-arrow pickup event 6 carries the item stack to give.
      let pick = null;
      for (const ev of res.events || []) {
        if (ev && (ev[0] | 0) === 6) pick = { id: ev[1] | 0, damage: ev[2] | 0, potion: ev[3] | 0 };
      }
      if (pick) {
        this.shots.delete(id);
        this.send({ name: 'entity_destroy', entityIds: [id] });
        const give = pick.id === TIPPED_ARROW_ITEM && a.item && a.item.id === TIPPED_ARROW_ITEM
          ? { id: pick.id, count: 1, damage: a.item.damage | 0, nbt: a.item.nbt || null }
          : { id: pick.id, count: 1, damage: pick.damage | 0, nbt: null };
        this.addToPlayer(give);
        this.syncInventory();
        this.playSoundEvent263('entity.item.pickup', this.pos.x, this.pos.y, this.pos.z, 0.5, 1);
        continue;
      }
      if (!res.rows || !res.rows.length) {
        this.shots.delete(id);
        this.send({ name: 'entity_destroy', entityIds: [id] });
        continue;
      }
      projectileApplyRow(res.rows[0], 0, a);
      if (a.stuck && !a._hitSfx) { a._hitSfx = true; this.playSoundEvent263('entity.arrow.hit', a.x, a.y, a.z, 1, 1); }
      // A stuck tipped arrow reverts to a plain arrow after 600 ticks so a
      // later pickup gives the plain arrow (JS shotsTickJS parity).
      if (a.stuck && a.item && (a.item.id | 0) === TIPPED_ARROW_ITEM && (a.stuckAge || 0) > TIPPED_REVERT_TICKS) {
        a.item = plainArrowItem();
      }
      // The Rust arrow kernel moves and sticks the arrow; player/mob/LAN
      // hit checks stay in JS (same order as shotsTickJS).
      if (!a.fromPlayer && this.health > 0 && !this.noHarm()) {
        const fy0 = this.pos.y, fy1 = this.pos.y + 1.8;
        const ox = Math.max(0, Math.abs(a.x - this.pos.x) - 0.3);
        const oy = a.y < fy0 ? fy0 - a.y : a.y > fy1 ? a.y - fy1 : 0;
        const oz = Math.max(0, Math.abs(a.z - this.pos.z) - 0.3);
        if (Math.hypot(ox, oy, oz) < 1.0) { this.arrowHitPlayer(id, a); continue; }
      }
      if (a.fromPlayer && this.lanGuestShot && this.lanGuestShot(id, a)) continue;
      if (this.mobs && this.mobs.list && this.mobs.list.size) {
        let best = null, bd = 1.44;
        for (const [mid, m] of this.mobs.list) {
          if (m.health <= 0) continue;
          const d2 = (a.x - m.x) ** 2 + ((a.y - 0.5) - (m.y + 0.5)) ** 2 + (a.z - m.z) ** 2;
          if (d2 < bd) { bd = d2; best = mid; }
        }
        if (best !== null) { a.mobId = best; this.shotHit(id, a); continue; }
      }
      if (a.stuck) continue;
      if (a.age > 200 || a.y < -64) {
        this.shots.delete(id);
        this.send({ name: 'entity_destroy', entityIds: [id] });
        continue;
      }
      if ((this.tickN + id) % 2 === 0) {
        this.send({ name: 'entity_teleport', entityId: id, x: a.x, y: a.y, z: a.z, yaw: 0, pitch: 0, onGround: false });
      }
    }
  }
  shotsTickJS() {
    if (!this.shots || !this.shots.size) return;
    for (const [id, a] of [...this.shots]) {
      // stuck arrows (vanilla EntityArrow.inGround): lie still 1200 ticks and
      // can be picked up; a stuck tipped arrow reverts to a plain arrow after
      // 600 ticks so pickup gives the right item.
      if (a.stuck) {
        a.stuckAge = (a.stuckAge || 0) + 1;
        if (a.stuckAge > ARROW_STUCK_TICKS) { this.shots.delete(id); this.send({ name: 'entity_destroy', entityIds: [id] }); continue; }
        if (a.item && a.item.id === TIPPED_ARROW_ITEM && a.stuckAge > TIPPED_REVERT_TICKS) a.item = plainArrowItem();
        if (this.health > 0 && (!a.creative || this.isCreative())) {
          // vanilla pickup shape: player AABB expanded by 1 in every direction
          const fy0 = this.pos.y, fy1 = this.pos.y + 1.8;
          const ox = Math.max(0, Math.abs(a.x - this.pos.x) - 0.3);
          const oy = a.y < fy0 ? fy0 - a.y : a.y > fy1 ? a.y - fy1 : 0;
          const oz = Math.max(0, Math.abs(a.z - this.pos.z) - 0.3);
          if (Math.hypot(ox, oy, oz) < 1.0) {
            this.shots.delete(id);
            this.send({ name: 'entity_destroy', entityIds: [id] });
            const give = a.item || plainArrowItem();
            this.addToPlayer({ id: give.id, count: 1, damage: give.damage | 0, nbt: give.nbt || null });
            this.syncInventory();
            this.playSoundEvent263('entity.item.pickup', this.pos.x, this.pos.y, this.pos.z, 0.5, 1);
            continue;
          }
        }
        continue;
      }
      a.age++;
      const inWater = idOf(this.getBlock(Math.floor(a.x), Math.floor(a.y), Math.floor(a.z))) === B.WATER ||
        idOf(this.getBlock(Math.floor(a.x), Math.floor(a.y), Math.floor(a.z))) === B.WATER_S;
      // vanilla order: move, drag, gravity
      arrowStep(a, inWater);
      // mob arrows hit the player first (player AABB, feet..feet+1.8)
      if (!a.fromPlayer && this.health > 0 && !this.noHarm()) {
        const fy0 = this.pos.y, fy1 = this.pos.y + 1.8;
        const ox = Math.max(0, Math.abs(a.x - this.pos.x) - 0.3);
        const oy = a.y < fy0 ? fy0 - a.y : a.y > fy1 ? a.y - fy1 : 0;
        const oz = Math.max(0, Math.abs(a.z - this.pos.z) - 0.3);
        if (Math.hypot(ox, oy, oz) < 1.0) { this.arrowHitPlayer(id, a); continue; }
      }
      // a player's arrow can also hit the LAN guest player (see lan-sync.js)
      if (a.fromPlayer && this.lanGuestShot && this.lanGuestShot(id, a)) continue;
      // then mobs (closest hit within the arrow's 0.6-block reach)
      if (this.mobs) {
        let best = null, bd = 1.44;
        for (const [mid, m] of this.mobs.list) {
          if (m.health <= 0) continue;
          const d2 = (a.x - m.x) ** 2 + ((a.y - 0.5) - (m.y + 0.5)) ** 2 + (a.z - m.z) ** 2;
          if (d2 < bd) { bd = d2; best = mid; }
        }
        if (best !== null) { a.mobId = best; this.shotHit(id, a); continue; }
      }
      const solid = this.mobs ? this.mobs.solidAt(a.x, a.y, a.z)
        : (() => { const d = this.blockDef(idOf(this.getBlock(Math.floor(a.x), Math.floor(a.y), Math.floor(a.z)))); return d && d.boundingBox === 'block'; })();
      if (solid) {
        a.stuck = true; a.stuckAge = 0;
        if (!a._hitSfx) { a._hitSfx = true; this.playSoundEvent263('entity.arrow.hit', a.x, a.y, a.z, 1, 1); }
        const en = a.spectral ? 'spectral_arrow' : 'arrow';
        sendMetaDiff263(this, a, en, arrowMetaValues263(a, a._effectColor || 0));
        continue; // stick in the block
      }
      if (a.age > 200 || a.y < -64) { this.shots.delete(id); this.send({ name: 'entity_destroy', entityIds: [id] }); continue; }
      if ((this.tickN + id) % 2 === 0) {
        this.send({ name: 'entity_teleport', entityId: id, x: a.x, y: a.y, z: a.z, yaw: 0, pitch: 0, onGround: false });
      }
    }
  }

  beaconLevels(x, y, z) {
    // vanilla TileEntityBeacon: pyramid of Fe/Au/diamond/emerald blocks,
    // plus unobstructed sky above the beam. Returns 0-4.
    for (let yy = y + 1; yy < 320; yy++) {
      const id = idOf(this.getBlock(x, yy, z));
      if (id !== 0 && id !== 20) { // glass passes, all else blocks the beam
        const d = this.blockDef(id);
        if (!d || d.boundingBox !== 'block' || (d.transparent && id !== 20)) { /* glass ok */ }
        if (id !== 20) return 0;
      }
      if (id !== 0 && id !== 20) return 0;
    }
    const MIN = new Set([41, 42, 57, 133]);
    let levels = 0;
    for (let l = 1; l <= 4; l++) {
      let ok = true;
      for (let dx = -l; dx <= l && ok; dx++) for (let dz = -l; dz <= l && ok; dz++) {
        if (!MIN.has(idOf(this.getBlock(x + dx, y - l, z + dz)))) ok = false;
      }
      if (!ok) break;
      levels = l;
    }
    return levels;
  }

  syncBeacon(key) {
    // window properties 0=levels 1=primary 2=secondary (BeaconScreen.field)
    if (!this.openWin || this.openWin.beaconKey !== key) return;
    const [x, y, z] = key.split(',').map(Number);
    const bc = this.beacons && this.beacons.get(key);
    if (!bc) return;
    const lv = this.beaconLevels(x, y, z);
    this.send({ name: 'craft_progress_bar', windowId: this.openWin.id, property: 0, value: lv });
    this.send({ name: 'craft_progress_bar', windowId: this.openWin.id, property: 1, value: bc.primary | 0 });
    this.send({ name: 'craft_progress_bar', windowId: this.openWin.id, property: 2, value: bc.secondary | 0 });
  }

  // B4d3: bubble columns (1.13). Water directly above soul sand becomes a
  // down-drag column (meta 1), above magma an up-drag column (meta 0); the
  // column runs up through consecutive water until a non-water cell.
  // Losing the source, or a gap splitting the column, reverts the
  // disconnected bubbles to still water. Single pass from the source:
  // cells below a gap convert, bubbles above a gap revert.
  bubbleFix(x, y, z) {
    // lowest connected water/bubble cell at or below the edit
    let base = y;
    while (base >= 0) {
      const id = idOf(this.getBlock(x, base, z));
      if (id === B.WATER || id === B.WATER_S || id === B.BUBBLE) base--;
      else break;
    }
    base++; // first water/bubble cell (y+1 when the edit itself isn't one)
    const src = base > 0 ? idOf(this.getBlock(x, base - 1, z)) : -1;
    const drag = src === B.SOULSAND ? 1 : src === B.MAGMA ? 0 : -1;
    let connected = true;
    for (let yy = base; yy < 320; yy++) {
      const cur = this.getBlock(x, yy, z), id = idOf(cur);
      if ((id === B.WATER || id === B.WATER_S || id === B.BUBBLE) && connected && drag >= 0) {
        const want = st(B.BUBBLE, drag);
        if (cur !== want) this.setBlock(x, yy, z, want, { noGravity: true, noRS: true });
      } else if (id === B.BUBBLE) {
        this.setBlock(x, yy, z, st(B.WATER_S, 0), { noGravity: true, noRS: true });
      } else if (id !== B.WATER && id !== B.WATER_S) {
        connected = false; // gap: keep scanning to revert floaters above
      }
    }
  }

  // B4d3: ambient bubble-column feedback every 10t: bubble particles in
  // nearby columns, a loop-ish ambient while the player is inside one.
  bubblesTick() {
    if (this.tickN % 10 !== 0) return;
    const px = Math.floor(this.pos.x), py = Math.floor(this.pos.y), pz = Math.floor(this.pos.z);
    let sent = 0;
    for (let dx = -2; dx <= 2 && sent < 3; dx++) for (let dy = -2; dy <= 3 && sent < 3; dy++) for (let dz = -2; dz <= 2 && sent < 3; dz++) {
      if (idOf(this.getBlock(px + dx, py + dy, pz + dz)) !== B.BUBBLE) continue;
      if (Math.random() < 0.5) continue;
      this.send({ name: 'world_particles', particleId: 4, particles: 2, x: px + dx + 0.5, y: py + dy + 0.5, z: pz + dz + 0.5, offsetX: 0.3, offsetY: 0.3, offsetZ: 0.3, particleData: 0, data: [] });
      sent++;
    }
    const feet = idOf(this.getBlock(px, py, pz)), head = idOf(this.getBlock(px, py + 1, pz));
    const inside = feet === B.BUBBLE || head === B.BUBBLE;
    if (inside && this.tickN % 80 === 0) {
      const down = (idOf(this.getBlock(px, py + (feet === B.BUBBLE ? 0 : 1), pz)) & 1) === 1;
      this.playSoundEvent263(down ? 'block.bubble_column.whirlpool_ambient' : 'block.bubble_column.upwards_ambient', this.pos.x, this.pos.y, this.pos.z, 1, 1);
    }
    if (inside && !this.wasInBubble) {
      const down = (idOf(this.getBlock(px, py + (feet === B.BUBBLE ? 0 : 1), pz)) & 1) === 1;
      this.playSoundEvent263(down ? 'block.bubble_column.whirlpool_inside' : 'block.bubble_column.upwards_inside', this.pos.x, this.pos.y, this.pos.z, 1, 1);
    }
    this.wasInBubble = inside;
  }

  beaconsTick() {
    // vanilla TileEntityBeacon.updateEntity: every 80t apply powers to
    // players in range (10 + 10*levels); window levels refreshed too.
    if (!this.beacons) return;
    if ((this.tickN & 63) === 0) {
      for (const key of this.beacons.keys()) {
        if (this.openWin && this.openWin.beaconKey === key) this.syncBeacon(key);
      }
    }
    if (this.tickN % 80 !== 0) return;
    for (const [key, bc] of this.beacons) {
      if (!bc.primary) continue;
      const [x, y, z] = key.split(',').map(Number);
      if (Math.abs(x - this.pos.x) > 96 || Math.abs(z - this.pos.z) > 96) continue;
      if (idOf(this.getBlock(x, y, z)) !== B.BEACON) continue;
      const lv = this.beaconLevels(x, y, z);
      if (lv <= 0) continue;
      const d = Math.hypot(x + 0.5 - this.pos.x, y + 1 - (this.pos.y + 0.9), z + 0.5 - this.pos.z);
      if (d > 10 + 10 * lv) continue;
      // full 4-level pyramid beacon in range (vanilla Beaconator)
      try { if (lv >= 4) this.achUnlock('fullBeacon'); } catch {}
      const amp = (lv >= 4 && bc.secondary === bc.primary && bc.primary) ? 1 : 0;
      if (!this.isCreative() && this.health > 0) this.addFx(bc.primary, 200, amp);
      else if (this.isCreative()) this.addFx(bc.primary, 200, amp);
      if (lv >= 4 && bc.secondary && bc.secondary !== bc.primary && this.health > 0) {
        if (bc.secondary === 10) this.addFx(10, 200, 0);
      }
    }
  }

  onEnchantItem(p) {
    // ContainerEnchantment commit: k=l+1 lapis + k levels (1.8 takes only
    // the row count, the shown cost is the requirement), NBT apply, reseed
    if (!this.openWin || this.openWin.id !== p.windowId || !this.openWin.enchantKey) return;
    const key = this.openWin.enchantKey;
    const en = this.enchants && this.enchants.get(key);
    if (!en) return;
    const l = p.enchantment | 0;
    if (l < 0 || l > 2) return;
    const w = this.openWin.win;
    const item = w.container[0], lapis = w.container[1];
    const cost = (en.costs && en.costs[l]) | 0;
    const k = l + 1;
    if (!item || !(cost > 0)) return;
    const creative = this.isCreative();
    if (!creative) {
      if (!lapis || lapis.id !== 351 || (lapis.damage | 0) !== 4 || (lapis.count | 0) < k) return;
      if (this.xpLevel < k || this.xpLevel < cost) return;
    }
    const isBook = item.id === 340;
    const ability = isBook ? 1 : this.enchAbility(item.id);
    if (!(ability > 0)) return;
    let list;
    if (this.generator === '263') {
      // Apply the exact offer the table showed for this slot (real 26.3
      // in_enchanting_table pool, exclusive sets and cost windows).
      const [ex, ey, ez] = key.split(',').map(Number);
      const existing = [];
      for (const [id, lvl] of this.anvilEnchPairs(item)) {
        const e = TAGS263.enchantment263(id);
        if (e) existing.push({ name: e.name, level: lvl });
      }
      const res = ENCH263.tableOffers263({ seed: en.seed | 0, shelves: this.enchShelves(ex, ey, ez), itemName: this.itemBareName263(item), book: isBook, existing, randFactory: (s) => this.enchJRand(s) });
      list = (res.offers[l] || []).map((o) => ({ e: { id: o.id, name: o.name }, l: o.level }));
    } else {
      const r = this.enchJRand((en.seed + l) | 0);
      list = this.enchRollList(r, item, this.enchModLevel(r, cost, ability));
    }
    if (!list.length) return; // vanilla: nothing happens, nothing consumed
    if (isBook) {
      const out = { id: 403, count: 1, nbt: { StoredEnchantments: list.map((c) => ({ id: c.e.id, lvl: c.l })) } };
      w.container[0] = out; en.slots[0] = out;
    } else {
      const pairs = {};
      for (const [id, lv] of this.anvilEnchPairs(item)) pairs[id] = lv;
      for (const c of list) pairs[c.e.id] = c.l;
      const nbt = item.nbt ? JSON.parse(JSON.stringify(item.nbt)) : {};
      nbt.ench = Object.entries(pairs).map(([id, lvl]) => ({ id: +id, lvl }));
      const out = { id: item.id, count: item.count | 0 || 1, damage: item.damage | 0, nbt };
      if (!out.damage) delete out.damage;
      w.container[0] = out; en.slots[0] = out;
    }
    if (!creative) {
      const left = (lapis.count | 0) - k;
      const nl = left > 0 ? { id: 351, count: left, damage: 4, nbt: lapis.nbt || null } : null;
      w.container[1] = nl; en.slots[1] = nl;
      this.spendLevels(k);
    }
    en.seed = (Math.random() * 2147483647) | 0;
    this.enchRefresh(key); // recomputes from the new item (usually no offers)
    { const [ex, ey, ez] = key.split(',').map(Number); this.playSoundEvent263('block.enchantment_table.use', ex + 0.5, ey + 0.5, ez + 0.5, 1, 1); }
    // enchanting-table take: itemEnchanted stat + the achievement
    try { this.stat('stat.itemEnchanted'); this.achUnlock('enchantments'); } catch {}
    this.markDirty();
  }

  onCustomPayload(p) {
    // MC|AdvCdm: command-block / command-cart editor save (client Done button)
    if (p.channel === 'MC|AdvCdm') {
      try {
        const r = new Reader(p.data);
        const mode = r.i8();
        if (mode === 0) {
          const x = r.i32(), y = r.i32(), z = r.i32();
          const cmd = r.string(), track = r.bool();
          if (idOf(this.getBlock(x, y, z)) !== B.CMDB) return;
          if (!this.cmdb) this.cmdb = new Map();
          const t = this.cmdb.get(x + ',' + y + ',' + z) || { pow: false, cd: 0, out: '' };
          t.cmd = String(cmd || '').slice(0, 4096); t.track = track !== false;
          this.cmdb.set(x + ',' + y + ',' + z, t);
          this.sendCmdb(x, y, z);
          this.markDirty();
        } else if (mode === 1) {
          const eid = r.i32();
          const cmd = r.string(), track = r.bool();
          const cart = this.carts && this.carts.get(eid);
          if (!cart || cart.type !== 6) return;
          cart.cmd = String(cmd || '').slice(0, 4096); cart.cmdTrack = track !== false;
          syncCartMeta263(this, cart);
          this.markDirty();
        }
      } catch {}
      return;
    }
    // MC|Stonecutter: u8 windowId + i16 selected recipe index (client button)
    if (p.channel === 'MC|Stonecutter') {
      try {
        const w = this.openWin;
        if (!w || w.win.type !== 'minecraft:stonecutter') return;
        const r = new Reader(p.data);
        let winId = w.id, index = 0;
        if (p.data && p.data.length >= 3) { winId = r.u8(); index = r.i16(); }
        else if (p.data && p.data.length >= 2) { index = r.i16(); }
        if ((winId | 0) !== (w.id | 0)) return;
        const list = w.win.container[0] ? this.stonecuttingRecipes(w.win.container[0]) : [];
        if (!list.length) { w.stonecutterIndex = -1; w.win.container[1] = null; }
        else { w.stonecutterIndex = ((index | 0) % list.length + list.length) % list.length; this.refreshStonecutter(); }
        const items = []; for (let i = 0; i < w.win.slots.length; i++) items.push(w.win.get(i));
        this.send({ name: 'window_items', windowId: w.id, items });
      } catch {}
      return;
    }
    if (p.channel === 'MC|ItemName') { this.onItemNamePayload(p); return; }
    // MC|BEdit / MC|BSign: book & quill editing (client BookScreen sends the
    // whole slot; server validates + applies authoritatively, typed nbt so
    // re-open reads it back via game.items.nbt)
    if (p.channel === 'MC|BEdit' || p.channel === 'MC|BSign') {
      try {
        const sign = p.channel === 'MC|BSign';
        const got = new Reader(p.data).slot();
        const held = this.sinv.main[this.game.heldSlot];
        if (!got || !held || held.id !== 386) return; // must hold a book & quill
        if (got.id !== 386 && !(sign && got.id === 387)) return;
        const tag = simplify(got.nbt) || {};
        let pages = Array.isArray(tag.pages) ? tag.pages : [];
        pages = pages.slice(0, 50).map((pg) => String(pg).slice(0, 256));
        if (!pages.length) pages = [''];
        const root = { t: TAG.COMPOUND, name: '', v: { pages: nbt.list(TAG.STRING, pages) } };
        if (sign) {
          const title = String(tag.title || '').trim().slice(0, 16);
          if (!title) return; // vanilla: no title, no signing
          root.v.author = nbt.string(this.game.username || 'Player');
          root.v.title = nbt.string(title);
          held.id = 387;
        }
        held.nbt = root; held.nbtRaw = null; held._simple = null;
        this.syncInventory();
        this.markDirty();
      } catch {}
      return;
    }
    // MC|TrSel: villager trade selection (client arrows)
    if (p.channel === 'MC|TrSel') {
      const o = this.openWin;
      if (!o || o.villagerId === undefined) return;
      let idx = 0;
      try { idx = new Reader(p.data).i32(); } catch { return; }
      if (idx < 0 || idx >= o.trades.length) return;
      o.sel = idx;
      this.tradeRecompute();
      const items = [];
      for (let i = 0; i < o.win.slots.length; i++) items.push(o.win.get(i));
      this.send({ name: 'window_items', windowId: o.id, items });
      return;
    }
    // MC|Beacon confirm: i32 primary + i32 secondary (client closes itself)
    if (p.channel !== 'MC|Beacon' || !this.openWin || !this.openWin.beaconKey) return;
    const key = this.openWin.beaconKey;
    const bc = this.beacons && this.beacons.get(key);
    if (!bc) return;
    let primary = 0, secondary = 0;
    try {
      const r = new Reader(p.data);
      primary = r.i32(); secondary = r.i32();
    } catch { return; }
    const [x, y, z] = key.split(',').map(Number);
    const lv = this.beaconLevels(x, y, z);
    const TIERS = [[1, 3], [11, 8], [5], [10]];
    const tierOf = (id) => { for (let t = 0; t < 4; t++) if (TIERS[t].includes(id)) return t; return -1; };
    const tp = tierOf(primary);
    if (primary <= 0 || tp < 0 || tp >= lv) return;
    if (secondary) {
      if (lv < 4) return;
      if (secondary !== 10 && secondary !== primary) return;
    }
    const pay = bc.slots[0] || this.openWin.win.container[0];
    const PAY = new Set([388, 264, 266, 265]);
    if (!pay || !PAY.has(pay.id)) return;
    if (!this.isCreative()) {
      bc.slots[0] = null;
      this.openWin.win.container[0] = null;
      this.send({ name: 'set_slot', windowId: this.openWin.id, slot: 0, item: null });
    }
    bc.primary = primary; bc.secondary = secondary || 0;
    this.syncBeacon(key);
    this.playSoundEvent263('block.beacon.power_select', x + 0.5, y + 0.5, z + 0.5, 0.6, 1);
    this.markDirty();
  }

  onItemNamePayload(p) {
    // MC|ItemName rename text from the anvil screen text field
    if (!this.openWin || !this.openWin.anvilKey) return;
    const key = this.openWin.anvilKey;
    const av = this.anvils && this.anvils.get(key);
    if (!av) return;
    let text = '';
    try {
      const r = new Reader(p.data);
      text = r.string();
    } catch { return; }
    av.name = (text || '').slice(0, 30);
    this.updateAnvil(key);
  }

  // Take the anvil output: cost-gated (a player without the levels is
  // refused), inputs consumed, the result given, and 12% wear on the anvil.
  // Returns true when the player got the item.
  takeAnvilOutput(p) {
    const key = this.openWin.anvilKey;
    const av = this.anvils && this.anvils.get(key);
    const out = av && av.slots[2];
    const ok = !!(out && (this.isCreative() || (this.xpLevel >= av.cost && av.cost < 40)));
    if (!ok) {
      this.send({ name: 'transaction', windowId: p.windowId, action: p.action, accepted: true });
      return false;
    }
    if (!this.isCreative()) this.spendLevels(av.cost);
    // vanilla consume: left always gone; right loses mat units (material
    // repair) or the whole stack (combine). RepairCost rides the output.
    av.slots[0] = null;
    if ((av.mat | 0) > 0 && av.slots[1]) {
      av.slots[1].count -= av.mat;
      if (av.slots[1].count <= 0) av.slots[1] = null;
    } else av.slots[1] = null;
    av.slots[2] = null;
    av.cost = 0; av.mat = 0; av.name = '';
    const w = this.openWin.win;
    w.container[0] = null; w.container[1] = av.slots[1]; w.container[2] = null;
    // give the result (cursor or inventory)
    if (!this.sinv.cursor) this.sinv.cursor = out;
    else this.addToPlayer(out);
    this.send({ name: 'transaction', windowId: p.windowId, action: p.action, accepted: true });
    const items = [];
    for (let i = 0; i < w.slots.length; i++) items.push(w.get(i));
    this.send({ name: 'window_items', windowId: p.windowId, items });
    this.send({ name: 'set_slot', windowId: -1, slot: -1, item: (this.sinv.cursor && this.sinv.cursor.count > 0 ? this.sinv.cursor : null) });
    this.syncInventory();
    this.send({ name: 'craft_progress_bar', windowId: p.windowId, property: 0, value: 0 });
    // anvil degrades on use (vanilla 12% per use -> damage state)
    const [ax, ay, az] = key.split(',').map(Number);
    this.playSoundEvent263('block.anvil.use', ax + 0.5, ay + 0.5, az + 0.5, 1, 1);
    if (Math.random() < 0.12) this.wearAnvil(ax, ay, az);
    return true;
  }

  // One step down the anvil wear chain: anvil -> chipped -> damaged -> gone.
  // The damage level rides meta bits 2-3, like vanilla. Returns the new level
  // (0 anvil, 1 chipped, 2 damaged) or -1 when the anvil broke.
  wearAnvil(x, y, z) {
    if (idOf(this.getBlock(x, y, z)) !== B.ANVIL) return -1;
    const cur = metaOf(this.getBlock(x, y, z));
    const dmg = ((cur >> 2) & 3) + 1;
    if (dmg >= 3) {
      this.setBlock(x, y, z, 0);
      this.playSoundEvent263('block.anvil.destroy', x + 0.5, y + 0.5, z + 0.5, 1, 0.9 + Math.random() * 0.1);
      return -1;
    }
    this.setBlock(x, y, z, st(B.ANVIL, (cur & 3) | (dmg << 2)));
    this.playSoundEvent263('block.anvil.break', x + 0.5, y + 0.5, z + 0.5, 1, 0.9 + Math.random() * 0.1);
    return dmg;
  }

  anvilCustomName(it) {
    if (!it || !it.nbt) return null;
    const d = it.nbt.display || it.nbt.Display;
    if (d && typeof d.Name === 'string') return d.Name;
    return null;
  }

  updateAnvil(key) {
    // vanilla ContainerRepair.updateRepairOutput (1.8), stolen shape from a
    // 1.15 port and re-keyed: numeric 1.8 enchants, plain-NBT shape, 1.8
    // materials. {material repair 25%/unit} + {same-type/book combine with
    // 12% bonus, merge higher-or-plus-one, incompat refuses} + {rename 1} +
    // prior-work doubling + 40-cap. Repair/combine consume: material units
    // (mat) or the whole right stack; take handled in onWindowClick.
    const av = this.anvils && this.anvils.get(key);
    if (!av) return;
    const w = (this.openWin && this.openWin.anvilKey === key) ? this.openWin.win : null;
    const c0 = w ? w.container[0] : av.slots[0];
    const c1 = w ? w.container[1] : av.slots[1];
    av.slots[0] = c0 || null; av.slots[1] = c1 || null;
    const R = this.anvilCompute(c0, c1, av.name, this.isCreative());
    av.slots[2] = R.out; av.cost = R.cost; av.mat = R.mat;
    if (w) {
      w.container[0] = av.slots[0]; w.container[1] = av.slots[1]; w.container[2] = R.out;
      this.send({ name: 'craft_progress_bar', windowId: this.openWin.id, property: 0, value: R.cost });
      const items = [];
      for (let i = 0; i < w.slots.length; i++) items.push(w.get(i));
      this.send({ name: 'window_items', windowId: this.openWin.id, items });
    }
  }

  anvilEnchPairs(st) {
    // [[id, lvl]] from ench, or StoredEnchantments on books (1.8 numeric)
    try {
      const tag = st && st.nbt;
      if (!tag) return [];
      let list = tag.ench;
      if ((!Array.isArray(list) || !list.length) && st.id === 403) list = tag.StoredEnchantments;
      if (!Array.isArray(list)) return [];
      const out = [];
      for (const e of list) {
        if (!e || e.id === undefined || e.id === null) continue;
        const id = e.id | 0, lvl = (e.lvl | 0) || 0;
        if (id >= 0 && lvl > 0) out.push([id, lvl]);
      }
      return out;
    } catch { return []; }
  }

  advCan(held, key, blockId) {
    // adventure CanDestroy/CanPlaceOn: plain-NBT string lists, names or ids
    try {
      const list = held && held.nbt && held.nbt[key];
      if (!Array.isArray(list)) return false;
      if (!this._blockNameToId) {
        this._blockNameToId = new Map();
        for (const b of this.blocks) if (b && b.name) this._blockNameToId.set(b.name, b.id);
      }
      for (let name of list) {
        if (typeof name !== 'string') { if (name === blockId) return true; continue; }
        const ci = name.indexOf(':');
        if (ci >= 0) name = name.slice(ci + 1);
        if (/^\d+$/.test(name)) { if (parseInt(name) === blockId) return true; continue; }
        if (this._blockNameToId.get(name) === blockId) return true;
      }
      return false;
    } catch { return false; }
  }

  anvilCompute(item0, item1, newName, creative) {
    // faithful 1.8 ContainerRepair shape; repair/combine/rename/penalty/40-cap
    const none = { cost: 0, mat: 0, out: null };
    if (!item0 || !item0.id) return none;
    if (this.generator === '263') return this.anvilCompute263(item0, item1, newName, creative);
    const MAX = { 0: 4, 1: 4, 2: 4, 3: 4, 4: 4, 5: 3, 6: 1, 7: 3, 8: 3, 16: 5, 17: 5, 18: 5, 19: 2, 20: 2, 21: 3, 32: 5, 33: 1, 34: 3, 35: 3, 48: 5, 49: 2, 50: 1, 51: 1, 61: 3, 62: 3 };
    const RAR = { 0: 1, 1: 2, 2: 2, 3: 4, 4: 2, 5: 4, 6: 4, 7: 8, 8: 4, 16: 1, 17: 2, 18: 2, 19: 2, 20: 4, 21: 4, 32: 1, 33: 8, 34: 2, 35: 4, 48: 1, 49: 4, 50: 4, 51: 8, 61: 4, 62: 4 };
    const EXCL = [[16, 17, 18], [0, 1, 3, 4], [33, 35]];
    const excl = (a, b) => EXCL.some((g) => g.includes(a) && g.includes(b));
    const maxDmg = this.maxDura.get(item0.id) || 0;
    const dmg0 = item0.damage | 0;
    const damageable = maxDmg > 0;
    const out = { id: item0.id, count: 1, damage: dmg0, nbt: item0.nbt ? JSON.parse(JSON.stringify(item0.nbt)) : null };
    const pen = (s) => { try { const v = s && s.nbt && s.nbt.RepairCost; return (typeof v === 'number' ? v : v && v.v) | 0 || 0; } catch { return 0; } };
    const penL = pen(item0), penR = item1 && item1.id ? pen(item1) : 0;
    let j = penL + penR, i = 0, k = 0, mat = 0;
    const curMap = {};
    for (const [id, lv] of this.anvilEnchPairs(item0)) curMap[id] = lv | 0;
    if (item1 && item1.id) {
      const MAT = { 5: [268, 269, 270, 271, 290], 4: [272, 273, 274, 275, 291], 265: [256, 257, 258, 267, 292, 302, 303, 304, 305, 306, 307, 308, 309, 359], 266: [283, 284, 285, 286, 294, 314, 315, 316, 317], 264: [276, 277, 278, 279, 293, 310, 311, 312, 313], 334: [298, 299, 300, 301] };
      let repMat = 0;
      for (const [m, ids] of Object.entries(MAT)) if (ids.includes(item0.id)) repMat = +m;
      if (damageable && repMat && item1.id === repMat) {
        const unit = Math.max(1, Math.floor(maxDmg / 4));
        let dmg = dmg0, used = 0, step = Math.min(dmg, unit);
        const have = item1.count | 0 || 1;
        while (step > 0 && used < have) { dmg -= step; i++; used++; step = Math.min(dmg, unit); }
        if (i <= 0) return none;
        out.damage = Math.max(0, dmg); mat = used;
      } else {
        const isBook = item1.id === 403 && this.anvilEnchPairs(item1).length > 0;
        if (!isBook && (item1.id !== item0.id || !damageable)) return none;
        if (damageable && !isBook) {
          const max1 = this.maxDura.get(item1.id) || maxDmg;
          let nl = maxDmg - ((maxDmg - dmg0) + (max1 - (item1.damage | 0)) + Math.floor(maxDmg * 12 / 100));
          if (nl < 0) nl = 0;
          if (nl < dmg0) { out.damage = nl; i += 2; }
        }
        let anyOk = false, allBad = false;
        for (const [en, sl] of this.anvilEnchPairs(item1)) {
          const has = curMap[en] | 0;
          let nl = has === sl ? sl + 1 : Math.max(has, sl);
          let ok = (MAX[en] || 0) > 0 && (has > 0 || this.anvilEnchFits(en, item0.id));
          if (ok) for (const ck of Object.keys(curMap).map(Number)) {
            if (ck !== en && curMap[ck] > 0 && excl(ck, en)) { ok = false; i++; }
          }
          if (!ok) { allBad = true; continue; }
          anyOk = true;
          if (nl > (MAX[en] || 1)) nl = MAX[en];
          curMap[en] = nl;
          let rar = RAR[en] || 1;
          if (isBook) rar = Math.max(1, Math.floor(rar / 2));
          i += rar * nl;
          if ((item0.count | 0) > 1) i = 40;
        }
        if (allBad && !anyOk) return none;
      }
    }
    // rename (blank clears a custom name)
    const curN = this.anvilCustomName(item0), want = (newName || '').trim();
    if (!want) {
      if (curN) {
        k = 1; i += k;
        try { if (out.nbt && out.nbt.display) { delete out.nbt.display.Name; if (!Object.keys(out.nbt.display).length) delete out.nbt.display; } } catch {}
      }
    } else if (want !== curN) {
      k = 1; i += k;
      out.nbt = out.nbt || {}; out.nbt.display = out.nbt.display || {}; out.nbt.display.Name = want;
    }
    const cost = j + i;
    if (i <= 0) return { cost: 0, mat: 0, out: null };
    if (!creative && cost >= 40) return { cost, mat: 0, out: null };
    let k2 = Math.max(penL, penR);
    if (k !== i || k === 0) k2 = k2 * 2 + 1;
    const pairs = Object.entries(curMap).map(([id, lv]) => ({ id: +id, lvl: lv }));
    out.nbt = out.nbt || {};
    if (!pairs.length) { delete out.nbt.ench; if (item0.id !== 403) delete out.nbt.StoredEnchantments; }
    else if (item0.id === 403 || (item1 && item1.id === 403 && !this.anvilEnchPairs(item0).length && pairs.length)) {
      // books keep StoredEnchantments (target book stays a book)
      if (item0.id === 403) out.nbt.StoredEnchantments = pairs; else out.nbt.ench = pairs;
    } else out.nbt.ench = pairs;
    out.nbt.RepairCost = k2 | 0;
    if (!out.damage) delete out.damage;
    return { cost, mat, out };
  }

  // 26.3 anvil: real repairable item tags, supported_items enchantment
  // support, exclusive_set conflicts, anvil_cost from the enchantment data.
  anvilCompute263(item0, item1, newName, creative) {
    const none = { cost: 0, mat: 0, out: null };
    const leftName = this.itemBareName263(item0);
    const rightName = item1 && item1.id ? this.itemBareName263(item1) : '';
    const leftIsBook = item0.id === 403;
    const rightIsBook = !!item1 && item1.id === 403;
    const maxDmg = this.maxDura.get(item0.id) || 0;
    const dmg0 = item0.damage | 0;
    const damageable = maxDmg > 0;
    const out = { id: item0.id, count: 1, damage: dmg0, nbt: item0.nbt ? JSON.parse(JSON.stringify(item0.nbt)) : null };
    const pen = (s) => { try { const v = s && s.nbt && s.nbt.RepairCost; return (typeof v === 'number' ? v : v && v.v) | 0 || 0; } catch { return 0; } };
    const penL = pen(item0), penR = item1 && item1.id ? pen(item1) : 0;
    let j = penL + penR, i = 0, k = 0, mat = 0;
    const nameOfId = (id) => { const e = TAGS263.enchantment263(id); return e ? e.name : null; };
    const curMap = {};
    const leftEnch = [];
    for (const [id, lv] of this.anvilEnchPairs(item0)) {
      curMap[id] = lv | 0;
      const n = nameOfId(id);
      if (n) leftEnch.push({ name: n, level: lv });
    }
    if (item1 && item1.id) {
      let isMat = false;
      if (damageable && !rightIsBook && rightName && leftName && rightName !== leftName) {
        try { isMat = ENCH263.anvilRepairWith263(leftName, rightName); } catch { isMat = false; }
      }
      if (isMat) {
        const unit = Math.max(1, Math.floor(maxDmg / 4));
        let dmg = dmg0, used = 0, step = Math.min(dmg, unit);
        const have = item1.count | 0 || 1;
        while (step > 0 && used < have) { dmg -= step; i++; used++; step = Math.min(dmg, unit); }
        if (i <= 0) return none;
        out.damage = Math.max(0, dmg); mat = used;
      } else {
        const rightEnch = [];
        for (const [id, lv] of this.anvilEnchPairs(item1)) {
          const n = nameOfId(id);
          if (n) rightEnch.push({ name: n, level: lv });
        }
        const isBook = rightIsBook && rightEnch.length > 0;
        if (!isBook && (item1.id !== item0.id || !damageable)) return none;
        if (damageable && !isBook) {
          const max1 = this.maxDura.get(item1.id) || maxDmg;
          let nl = maxDmg - ((maxDmg - dmg0) + (max1 - (item1.damage | 0)) + Math.floor(maxDmg * 12 / 100));
          if (nl < 0) nl = 0;
          if (nl < dmg0) { out.damage = nl; i += 2; }
        }
        if (rightEnch.length) {
          const res = ENCH263.anvilCombineEnch263({
            leftName, rightName: rightName || leftName, leftEnchants: leftEnch, rightEnchants: rightEnch,
            rightIsBook: isBook, leftIsBook,
          });
          if (res.ok) {
            i += res.cost;
            for (const en of res.enchants) curMap[en.id] = en.level;
            if ((item0.count | 0) > 1) i = 40;
          } else if (res.refused) {
            return none;
          }
        }
      }
    }
    const curN = this.anvilCustomName(item0), want = (newName || '').trim();
    if (!want) {
      if (curN) {
        k = 1; i += k;
        try { if (out.nbt && out.nbt.display) { delete out.nbt.display.Name; if (!Object.keys(out.nbt.display).length) delete out.nbt.display; } } catch {}
      }
    } else if (want !== curN) {
      k = 1; i += k;
      out.nbt = out.nbt || {}; out.nbt.display = out.nbt.display || {}; out.nbt.display.Name = want;
    }
    const cost = j + i;
    if (i <= 0) return { cost: 0, mat: 0, out: null };
    if (!creative && cost >= 40) return { cost, mat: 0, out: null };
    let k2 = Math.max(penL, penR);
    if (k !== i || k === 0) k2 = k2 * 2 + 1;
    const pairs = Object.entries(curMap).filter(([, lv]) => lv > 0).map(([id, lv]) => ({ id: +id, lvl: lv }));
    out.nbt = out.nbt || {};
    if (!pairs.length) { delete out.nbt.ench; if (item0.id !== 403) delete out.nbt.StoredEnchantments; }
    else if (item0.id === 403 || (item1 && item1.id === 403 && !this.anvilEnchPairs(item0).length && pairs.length)) {
      if (item0.id === 403) out.nbt.StoredEnchantments = pairs; else out.nbt.ench = pairs;
    } else out.nbt.ench = pairs;
    out.nbt.RepairCost = k2 | 0;
    if (!out.damage) delete out.damage;
    return { cost, mat, out };
  }

  anvilEnchFits(en, itemId) {
    // 26.3: supported_items item tag decides applicability
    if (this.generator === '263') {
      const e = TAGS263.enchantment263(en);
      if (!e) return false;
      return ENCH263.anvilCanApplyEnchant263(e.name, this.itemBareName263({ id: itemId, damage: 0 }), false);
    }
    // 1.8 applicability by item (books accept all — checked by caller)
    const ARM_H = [298, 302, 306, 310, 314], ARM_C = [299, 303, 307, 311, 315],
      ARM_L = [300, 304, 308, 312, 316], ARM_B = [301, 305, 309, 313, 317];
    const SWORD = [267, 268, 272, 276, 283], PICK = [257, 270, 274, 278, 285],
      AXE = [258, 271, 275, 279, 286], SHOV = [256, 269, 273, 277, 284], HOE = [290, 291, 292, 293, 294];
    const has = (a) => a.includes(itemId);
    switch (en) {
      case 0: case 1: case 3: case 4: case 7: return has(ARM_H) || has(ARM_C) || has(ARM_L) || has(ARM_B);
      case 5: case 6: return has(ARM_H);
      case 2: case 8: return has(ARM_B);
      case 16: case 17: case 18: case 19: case 20: case 21: return has(SWORD);
      case 32: case 33: case 35: return has(PICK) || has(AXE) || has(SHOV);
      case 34: return (this.maxDura.get(itemId) || 0) > 0;
      case 48: case 49: case 50: case 51: return itemId === 261;
      case 61: case 62: return itemId === 346;
      default: return false;
    }
  }

  spendLevels(n) {
    if (this.isCreative()) return true;
    if (this.xpLevel < n) return false;
    this.xpLevel -= n; this.xpBar = 0;
    this.send({ name: 'experience', experienceBar: this.xpBar, level: this.xpLevel, totalExperience: this.xpTotal });
    return true;
  }

  // ---- enchanting table (E-2c3; generation shape stolen from a 1.19 port,
  // re-keyed to 1.8: numeric enchants, plain NBT, our bookshelf rule) ----
  enchJRand(seed) {
    // java.util.Random (1.8 EnchantmentNameParts seeding); tiny + standard
    const MULT = 0x5DEECE66Dn, MASK = (1n << 48n) - 1n;
    let s = (BigInt(seed | 0) ^ MULT) & MASK;
    const next = (bits) => { s = (s * MULT + 11n) & MASK; return Number(s >> BigInt(48 - bits)); };
    const nextInt = (bound) => {
      if (bound === undefined) return next(32) | 0;
      bound |= 0; if (bound <= 0) return 0;
      if ((bound & -bound) === bound) return Number((BigInt(bound) * BigInt(next(31))) >> 31n);
      let bits = 0, val = 0;
      do { bits = next(31); val = bits % bound; } while (bits - val + (bound - 1) < 0);
      return val;
    };
    return { nextInt, nextFloat: () => next(24) / 16777216 };
  }

  enchAbility(itemId) {
    // 26.3: the real enchantable item component value (0 = not enchantable)
    if (this.generator === '263') {
      const n = this.itemBareName263({ id: itemId, damage: 0 });
      return (n ? TAGS263.itemEnchantability263(n) : 0) | 0;
    }
    // 1.8 Item.getEnchantmentValue by material (books handled by caller)
    if (!this._enchNameById) {
      this._enchNameById = new Map();
      for (const it of this.itemsData) if (it && it.id !== undefined) this._enchNameById.set(it.id, it.name);
    }
    const nm = this._enchNameById.get(itemId) || '';
    const m = /^(wooden|leather|stone|chainmail|iron|golden|diamond)_/.exec(nm);
    const armor = /helmet|chestplate|leggings|boots/.test(nm);
    if (m) {
      const mat = m[1];
      if (mat === 'golden') return armor ? 25 : 22;
      if (mat === 'iron') return armor ? 9 : 14;
      if (mat === 'diamond') return 10;
      if (mat === 'leather') return 15;
      if (mat === 'chainmail') return 12;
      if (mat === 'wooden') return 15;
      if (mat === 'stone') return 5;
    }
    return 1;
  }

  enchShelves(x, y, z) {
    // vanilla: 8 shelf spots on the distance-2 ring, each needs air between
    let n = 0;
    const air = (bx, by, bz) => idOf(this.getBlock(bx, by, bz)) === 0;
    const shelf = (bx, by, bz) => idOf(this.getBlock(bx, by, bz)) === 47;
    for (let j = -1; j <= 1; j++) for (let k = -1; k <= 1; k++) {
      if (!j && !k) continue;
      if (air(x + k, y, z + j) && air(x + k, y + 1, z + j)) {
        if (shelf(x + k * 2, y, z + j * 2)) n++;
        if (shelf(x + k * 2, y + 1, z + j * 2)) n++;
      }
    }
    return Math.min(15, n);
  }

  enchRollList(rand, item, level) {
    // 26.3: in_enchanting_table + supported_items + exclusive_set + weights
    if (this.generator === '263') {
      const name = item ? this.itemBareName263(item) : '';
      const isBook = !!item && item.id === 340;
      const existing = [];
      if (item) for (const [id, lvl] of this.anvilEnchPairs(item)) {
        const e = TAGS263.enchantment263(id);
        if (e) existing.push({ name: e.name, level: lvl });
      }
      return ENCH263.rollEnchantList263(rand, name, level, { book: isBook, existing });
    }
    // 1.8 EnchantmentHelper.getEnchantmentDatas: cost-windowed weighted picks
    const reg = (this.game.assets.data.enchantments || []);
    const existing = new Set(this.anvilEnchPairs(item).map(([id]) => id));
    const isBook = item && item.id === 340;
    const pool = [];
    for (const e of reg) {
      if (!e || e.treasureOnly || e.curse) continue;
      if (existing.has(e.id)) continue;
      if (!isBook && !this.anvilEnchFits(e.id, item.id)) continue;
      for (let l = e.maxLevel; l >= 1; l--) {
        const min = e.minCost.a * l + e.minCost.b, max = e.maxCost.a * l + e.maxCost.b;
        if (level >= min && level <= max) { pool.push({ e, l, wt: e.weight || 1 }); break; }
      }
    }
    if (!pool.length) return [];
    const pick = () => {
      let tot = 0; for (const c of pool) tot += c.wt;
      let r = rand.nextFloat() * tot;
      for (const c of pool) { r -= c.wt; if (r < 0) return c; }
      return pool[pool.length - 1];
    };
    const out = [pick()];
    let lvl = level | 0, guard = 8;
    while (rand.nextInt(50) <= lvl && guard-- > 0) {
      const last = out[out.length - 1];
      for (let i = pool.length - 1; i >= 0; i--) {
        const c = pool[i];
        if (c.e.id === last.e.id || (c.e.exclude || []).includes(last.e.name) || (last.e.exclude || []).includes(c.e.name)) pool.splice(i, 1);
      }
      if (!pool.length) break;
      out.push(pick());
      lvl = Math.floor(lvl / 2);
    }
    return out;
  }

  enchModLevel(rand, base, ability) {
    const j = Math.floor(ability / 4) + 1, h = Math.floor(j / 2) + 1;
    let k = base + rand.nextInt(h) + rand.nextInt(h);
    const f = (rand.nextFloat() + rand.nextFloat() - 1) * 0.15;
    return Math.max(1, Math.round(k * (1 + f)));
  }

  enchRefresh(key) {
    // recompute the 3 offers + clue ids into window properties 0-6
    const en = this.enchants && this.enchants.get(key);
    if (!en) return;
    const w = (this.openWin && this.openWin.enchantKey === key) ? this.openWin.win : null;
    const item = w ? w.container[0] : en.slots[0];
    en.slots[0] = item || null;
    if (w) en.slots[1] = w.container[1] || null;
    const [x, y, z] = key.split(',').map(Number);
    const shelves = this.enchShelves(x, y, z);
    let costs = [0, 0, 0], clue = [-1, -1, -1];
    if (this.generator === '263') {
      const isBook = !!item && item.id === 340;
      const name = item ? this.itemBareName263(item) : '';
      const existing = [];
      if (item) for (const [id, lvl] of this.anvilEnchPairs(item)) {
        const e = TAGS263.enchantment263(id);
        if (e) existing.push({ name: e.name, level: lvl });
      }
      const res = (item && (isBook || name))
        ? ENCH263.tableOffers263({ seed: en.seed | 0, shelves, itemName: name, book: isBook, existing, randFactory: (s) => this.enchJRand(s) })
        : { costs: [0, 0, 0], clues: [-1, -1, -1], offers: [[], [], []] };
      costs = res.costs; clue = res.clues; en.offers = res.offers;
    } else {
      const ability = !item ? 0 : item.id === 340 ? 1 : this.enchAbility(item.id);
      if (item && ability > 0) {
        const r0 = this.enchJRand(en.seed ^ 0x9e3779b9);
        const base = r0.nextInt(8) + 1 + (Math.min(15, shelves) >> 1) + r0.nextInt(Math.min(15, shelves) + 1);
        costs = [Math.max(Math.floor(base / 3), 1), Math.floor(base * 2 / 3) + 1, Math.max(base, Math.min(15, shelves) * 2)];
        for (let l = 0; l < 3; l++) {
          const r = this.enchJRand((en.seed + l) | 0);
          const list = this.enchRollList(r, item, this.enchModLevel(r, costs[l], ability));
          if (list.length) clue[l] = (list[0].e.id & 255) | ((list[0].l & 255) << 8);
        }
      }
      en.offers = null;
    }
    en.costs = costs; en.clue = clue;
    if (w) {
      for (let i = 0; i < 3; i++) this.send({ name: 'craft_progress_bar', windowId: this.openWin.id, property: i, value: costs[i] });
      this.send({ name: 'craft_progress_bar', windowId: this.openWin.id, property: 3, value: en.seed });
      for (let i = 0; i < 3; i++) this.send({ name: 'craft_progress_bar', windowId: this.openWin.id, property: 4 + i, value: clue[i] });
    }
  }

  eat(item) {
    if (this.generator === '263') return this.eat263(item);
   // Real 1.8 food values (foodPoints, saturation points). Vanilla caps
   // saturation at the food level, not at 20, so high-saturation food
   // eaten at low hunger wastes less than the old flat cap allowed.
    const dmg = item.damage || 0;
    let gain = { 103: [2, 1.2], 141: [3, 4.8], 142: [1, 0.6], 260: [4, 2.4], 282: [6, 7.2], 297: [5, 6], 319: [3, 1.8], 320: [8, 12.8], 322: [4, 9.6], 349: [2, 0.4], 350: [5, 6], 354: [2, 0.4], 357: [2, 0.4], 360: [4, 1.2], 363: [3, 1.8], 364: [8, 12.8], 365: [2, 1.2], 366: [6, 7.2], 367: [4, 0.8], 375: [2, 3.2], 391: [3, 1.8], 392: [1, 0.2], 393: [5, 7.2], 394: [2, 1.2], 396: [6, 14.4], 400: [8, 4.8], 411: [3, 1.8], 412: [5, 6], 413: [10, 12], 423: [2, 1.2], 424: [6, 9.6], 7001: [1, 0.6], 7002: [6, 7.2], 2408: [1, 0.6] }[item.id];
    // raw fish are damage-coded (vanilla): cod/salmon [2,0.1], tropical
    // [1,0.1], puffer [1,0.1] + Hunger/Poison/Nausea; cooked salmon [6,0.8]
    if (item.id === 349) gain = dmg === 3 ? [1, 0.2] : dmg === 2 ? [1, 0.2] : [2, 0.4];
    else if (item.id === 350 && dmg === 1) gain = [6, 9.6];
    if (!gain) return false;
   this.food = Math.min(20, this.food + gain[0]);
   this.sat = Math.min(this.food, this.sat + gain[1]);
   this.send({ name: 'update_health', health: this.health, food: this.food, foodSaturation: this.sat });
   try { this.stat('stat.useItem.' + item.id); } catch {}
    // P9: rotten flesh — vanilla 1.8: 80% Hunger I (fx 17) for 30s (600t), food stays 4/0.8
    if (item.id === 367 && Math.random() < 0.8) this.addFx(17, 600, 0);
    // pufferfish: Hunger III 15s + Poison II 1:00 + Nausea I 15s (vanilla)
    if (item.id === 349 && dmg === 3) { this.addFx(17, 300, 2); this.addFx(19, 1200, 1); this.addFx(9, 300, 0); }
    // golden apple (vanilla 1.8 ItemFood + PotionHelper): already-signed
    // 322:0 gives Regeneration II + Absorption I; enchanted 322:1 also
    // Resistance I + Fire Resistance I + Strength I
    if (item.id === 322 && dmg === 0) { this.addFx(10, 100, 1); this.addFx(22, 2400, 0); }
    if (item.id === 322 && dmg === 1) { this.addFx(10, 600, 1); this.addFx(22, 4800, 3); this.addFx(12, 6000, 0); this.addFx(11, 6000, 0); this.addFx(5, 6000, 0); }
    // raw chicken: 30% food poisoning -> Hunger III 30s (vanilla)
    if (item.id === 365 && Math.random() < 0.3) this.addFx(17, 600, 2);
    // poisonous potato: 60% Hunger I 5s (vanilla)
    if (item.id === 394 && Math.random() < 0.6) this.addFx(17, 100, 0);
    this.playSoundEvent263('entity.generic.eat', this.pos.x, this.pos.y, this.pos.z, 1, 0.9 + Math.random() * 0.2);
    this.playSoundEvent263('entity.player.burp', this.pos.x, this.pos.y, this.pos.z, 0.5, 0.9 + Math.random() * 0.1);
    return true;
  }

  // 26.3 food: nutrition + saturation + consumable on_consume_effects from
  // the real item components (44 foods), effects mapped to 1.8 effect ids.
  eat263(item) {
    const name = this.itemBareName263(item);
    const food = name ? ITEMTAGS263.foodFor263(name) : null;
    if (!food) return false;
    this.food = Math.min(20, this.food + (food.nutrition | 0));
    this.sat = Math.min(this.food, this.sat + (food.saturation || 0));
    this.send({ name: 'update_health', health: this.health, food: this.food, foodSaturation: this.sat });
    try { this.stat('stat.useItem.' + item.id); } catch {}
    for (const e of ITEMTAGS263.foodEffectEntries263(name) || []) {
      if (!(e.id > 0)) continue;
      if (e.probability !== undefined && e.probability < 1 && !(Math.random() < e.probability)) continue;
      this.addFx(e.id, e.duration | 0, e.amplifier | 0);
    }
    // remove_effects entries (honey bottle clears poison)
    for (const blk of food.effects || []) {
      if (!blk || blk.type !== 'remove_effects') continue;
      if (blk.probability !== undefined && blk.probability < 1 && !(Math.random() < blk.probability)) continue;
      for (const eff of blk.effects || []) {
        const id = ITEMTAGS263.EFFECT_IDS263[bare263(eff)];
        if (id) { try { this.clearFx(id); } catch {} }
      }
    }
    this.playSoundEvent263('entity.generic.eat', this.pos.x, this.pos.y, this.pos.z, 1, 0.9 + Math.random() * 0.2);
    this.playSoundEvent263('entity.player.burp', this.pos.x, this.pos.y, this.pos.z, 0.5, 0.9 + Math.random() * 0.1);
    return true;
  }

  onDeath(cause) {
    this.playSoundEvent263('entity.player.death', this.pos.x, this.pos.y, this.pos.z, 1, (Math.random() - Math.random()) * 0.1 + 1);
    try {
      if (this.effects && this.effects.size) applyDeathEffects(this, { x: this.pos.x, y: this.pos.y, z: this.pos.z }, this.effects);
    } catch {}
    if (this.ridingBoat >= 0) { this.ridingBoat = -1; this.send({ name: 'attach_entity', entityId: 1, vehicleId: -1, leash: false }); }
    if (this.ridingCart >= 0) { this.ridingCart = -1; this.send({ name: 'attach_entity', entityId: 1, vehicleId: -1, leash: false }); }
    if (this.ridingHorse >= 0) { this.ridingHorse = -1; this.send({ name: 'attach_entity', entityId: 1, vehicleId: -1, leash: false }); }
    if (this.ridingPig >= 0) { this.ridingPig = -1; this.send({ name: 'attach_entity', entityId: 1, vehicleId: -1, leash: false }); }
    // death calms provoked endermen (vanilla loses the target)
    if (this.mobs) for (const m of this.mobs.list.values()) if (m.type === 58 && m.angry) this.mobs.calmEnderman(m);
    const msgs = { fall: 'hit the ground too hard', anvil: 'was squashed by a falling anvil', drown: 'drowned', lava: 'tried to swim in lava', void: 'fell out of the world', starve: 'starved to death', mob: 'was slain', arrow: 'was shot', cactus: 'was pricked to death', magma: 'was melted', suffocate: 'suffocated in a wall', border: 'went outside the world border' };
    if (this.rules.showDeathMessages !== false) this.chat('§e' + this.game.username + ' ' + (msgs[cause] || 'died'));
    // vanilla deathCount criterion: +1 on every objective tracking it
    if (this.score) {
      const user = this.game.username || 'Player';
      for (const [name, o] of this.score.objectives)
        if (o.criteria === 'deathCount') this.scoreSet(name, user, ((this.score.scores.get(name) || new Map()).get(user) || 0) + 1);
    }
    // death stats (vanilla StatFileWriter: deaths + timeSinceDeath reset)
    try {
      this.stat('stat.deaths');
      this.statInit();
      this.stats['stat.timeSinceDeath'] = 0;
      this.send({ name: 'statistics', entries: [{ name: 'stat.timeSinceDeath', value: 0 }] });
      this.scoreAuto('stat.timeSinceDeath', this.game.username || 'Player', 0);
    } catch {}
    if (this.hardcore) {
      // hardcore: permanent spectator (vanilla deletes the world; we lock the player instead)
      this.deadHardcore = true;
      this.gameMode = 3;
      this.game.gameMode = 3;
      this.game.applyGameMode();
      this.send({ name: 'game_state_change', reason: 3, value: 3 });
      this.send({ name: 'abilities', flags: 7, flyingSpeed: 0.05, walkingSpeed: 0.1 });
      this.chat('§cHardcore! You are now a spectator forever.');
      this.markDirty();
      this.syncInventory();
      return;
    }
    // drops: scatter inventory + armor + cursor (keepInventory keeps it
    // all). Vanilla also loses XP levels on death; singleplayer has no
    // XP orbs yet, so the closest real thing is a direct reset.
    if (!this.rules.keepInventory) {
      for (let i = 0; i < 36; i++) {
        const it = this.sinv.main[i];
        if (it) { this.spawnDrop(this.pos.x, this.pos.y + 0.5, this.pos.z, it); this.sinv.main[i] = null; }
      }
      for (let i = 0; i < 4; i++) {
        const it = this.sinv.armor[i];
        if (it) { this.spawnDrop(this.pos.x, this.pos.y + 0.5, this.pos.z, it); this.sinv.armor[i] = null; }
      }
      if (this.sinv.cursor) { this.spawnDrop(this.pos.x, this.pos.y + 0.5, this.pos.z, this.sinv.cursor); this.sinv.cursor = null; }
      this.xpLevel = 0; this.xpBar = 0; this.xpTotal = 0;
      this.send({ name: 'experience', experienceBar: 0, level: 0, totalExperience: 0 });
    }
    this.syncInventory();
  }

  // ---- drops & xp --------------------------------------------------------------------
  groundTop(x, y, z) {
    // top surface of the block at (x,y,z) items rest on, or null to fall through.
    // plates hold items at 1/16 height (vanilla); opaque cubes at full height.
    const s = this.getBlock(x, y, z), id = idOf(s);
    if (id === 0 || id === B.WATER || id === B.WATER_S || id === B.LAVA_S || id === 10) return null;
    if (isPlateId(id)) return y + 0.0625;
    if (this.isOpaqueCube(x, y, z)) return y + 1;
    return null; // wire/torch/rails/etc: no support (vanilla items fall through)
  }

  // ---- pistons (RS-3b actuation; rules in local/pistons.js) -----------------------
  pistonAdapter() {
    const s = this;
    return {
      getState: (x, y, z) => s.getBlock(x, y, z),
      hardness: (hid) => { const d = s.blockDef(hid); const h = d && d.hardness; return (h === null || h === undefined) ? -1 : h; },
    };
  }

  pistonNameOf(stt) { return (this.blockDef(stt >> 4) || {}).name || 'air'; }

  pistonShiftOccupants(cells, f) {
    // vanilla pushes entities along with moved blocks
    const o = PFACING[f];
    const hit = (x, y, z) => cells.some((c) => c[0] === Math.floor(x) && (c[1] === Math.floor(y) || c[1] === Math.floor(y + 0.9)) && c[2] === Math.floor(z));
    if (this.mobs) for (const m of this.mobs.list.values()) {
      if (hit(m.x, m.y, m.z)) { m.x += o[0]; m.y += o[1]; m.z += o[2]; }
    }
    if (hit(this.pos.x, this.pos.y, this.pos.z)) {
      this.pos.x += o[0]; this.pos.y += o[1]; this.pos.z += o[2];
    }
  }

  pistonPullable(stt, p, facing) {
    // sticky retract pulls the block 2 out front: normal mobility, pushable,
    // not a tile entity (mirrors client onBlockEvent conditions)
    if (this.simRedstoneOn && this.sim && this.sim.ready) return this.sim.pistonPullable(stt, p[0], p[1], p[2], facing);
    const OPP = [1, 0, 3, 2, 5, 4];
    if (!pistonCanPush(this.pistonAdapter(), (s) => this.pistonNameOf(s), stt, p, OPP[facing], false, facing)) return false;
    const n = this.pistonNameOf(stt);
    return pistonMobilityOf(n) === 'normal' || pistonIsPistonName(n);
  }

  pistonExtend(x, y, z, id, facing) {
    let h;
    if (this.simRedstoneOn && this.sim && this.sim.ready) {
      h = this.sim.pistonPlan(x, y, z, facing, true);
      if (!h) return;
    } else {
      h = new PistonStructure(this.pistonAdapter(), (stt) => this.pistonNameOf(stt), [x, y, z], facing, true);
      if (!h.canMove()) return;
    }
    // event first: the client animates from pre-move states, then our block
    // changes land on the identical final states
    this.send({ name: 'block_action', location: { x, y, z }, byte1: 0, byte2: facing, blockId: id });
    for (const p of h.toDestroy) {
      const s = this.getBlock(p[0], p[1], p[2]);
      const nb = this.nativeBlock263At ? this.nativeBlock263At(p[0], p[1], p[2]) : null;
      this.setBlock(p[0], p[1], p[2], 0, { noGravity: true, noRS: true });
      this.dropForBlock(idOf(s), metaOf(s), p[0], p[1], p[2], null, nb); // piston-destroyed: no tool
    }
    const states = h.toMove.map((p) => this.getBlock(p[0], p[1], p[2]));
    for (const p of h.toMove) this.setBlock(p[0], p[1], p[2], 0, { noGravity: true, noRS: true });
    const o = PFACING[facing];
    for (let i = 0; i < h.toMove.length; i++) {
      const p = h.toMove[i];
      this.setBlock(p[0] + o[0], p[1] + o[1], p[2] + o[2], states[i], { noGravity: true });
    }
    this.pistonShiftOccupants(h.toMove, facing);
    this.setBlock(x, y, z, st(id, facing | 8), { noGravity: true, noRS: true });
    this.setBlock(x + o[0], y + o[1], z + o[2], st(B.PISTON_HEAD, facing), { noGravity: true });
    this.notifyRS(x, y, z);
  }

  pistonRetract(x, y, z, id, facing) {
    const sticky = id === B.PISTON_STICKY;
    const o = PFACING[facing];
    this.send({ name: 'block_action', location: { x, y, z }, byte1: 1, byte2: facing, blockId: id });
    this.setBlock(x, y, z, st(id, facing), { noGravity: true, noRS: true });
    const front = [x + o[0], y + o[1], z + o[2]];
    if (sticky) {
      const p2 = [x + o[0] * 2, y + o[1] * 2, z + o[2] * 2];
      const st2 = this.getBlock(p2[0], p2[1], p2[2]);
      if (st2 !== 0 && this.pistonPullable(st2, p2, facing)) {
        this.setBlock(p2[0], p2[1], p2[2], 0, { noGravity: true, noRS: true });
        this.setBlock(front[0], front[1], front[2], st2, { noGravity: true });
        const OPP = [1, 0, 3, 2, 5, 4];
        this.pistonShiftOccupants([p2], OPP[facing]);
      } else {
        this.setBlock(front[0], front[1], front[2], 0, { noGravity: true });
      }
    } else {
      this.setBlock(front[0], front[1], front[2], 0, { noGravity: true });
    }
    this.notifyRS(x, y, z);
  }

  spawnDrop(x, y, z, item, motion) {
    const id = this.nextEid++;
    const stack = this.normalizeItem263(copy(item));
    const rec = { x, y, z, vx: (motion ? motion[0] : (Math.random() - 0.5) * 0.2), vy: (motion ? motion[1] : 0.25), vz: (motion ? motion[2] : (Math.random() - 0.5) * 0.2), item: stack, age: 0 };
    this.drops.set(id, rec);
    if (typeof this.send === 'function') {
      // Real 26.3 ItemEntity: Entity base metadata plus DATA_ITEM (ITEM_STACK,
      // index 8). The stack carries the NBT that copy_components / copy_state
      // put on the drop.
      const md = spawnMeta263('item', itemMetaValues263(stack), rec);
      this.send({ name: 'spawn_entity', entityId: id, type: 2, x, y, z, pitch: 0, yaw: 0, objectData: 1, velocity: { x: 0, y: 0, z: 0 }, name263: 'minecraft:item', metadata: md });
    }
    return id;
  }

  // Live drops tick: choose the Rust entity_items_tick kernel when available
  // and the ?items=js flag is not set; otherwise the exact JS path.
  dropsTick() {
    if (!this.drops || !this.drops.size) return;
    const bridge = this.entityBridge || (typeof this.ensureEntityBridge === 'function' ? this.ensureEntityBridge() : null);
    const path = entityPathFor(this, 'items');
    if (path === 'js') {
      if (bridge) bridge.markJs('items');
      return this.dropsTickJS();
    }
    if (bridge && bridge.ready) {
      const px = this.pos.x, py = this.pos.y, pz = this.pos.z;
      let countedByBridge = false;
      try {
        const entries = [...this.drops.entries()];
        const itemCap = (bridge.caps && bridge.caps.items) || 4096;
        if (entries.length <= itemCap) {
          let ok = true;
          for (const [id, d] of entries) {
            if (!d || !d.item || !Number.isFinite(d.x) || !Number.isFinite(d.y) || !Number.isFinite(d.z)) { ok = false; break; }
          }
          if (ok) {
            const rows = entries.map(([id, d]) => itemToRow(id, d));
            countedByBridge = true; // itemsTick counts calls+fallback on failure
            const res = bridge.itemsTick(rows, { playerX: px, playerY: py, playerZ: pz, playerHealth: this.health, gameMode: this.gameMode || 0 });
            if (res.rc >= 0 && !res.truncated) { this.applyRustDrops(entries, res); return; }
            this.markEntityFallback && this.markEntityFallback('items', true);
          } else {
            this.markEntityFallback && this.markEntityFallback('items');
          }
        } else {
          this.markEntityFallback && this.markEntityFallback('items');
        }
      } catch { this.markEntityFallback && this.markEntityFallback('items', countedByBridge); }
    } else if (bridge) {
      this.markEntityFallback && this.markEntityFallback('items');
    }
    LocalServer.prototype.dropsTickJS.call(this);
  }
  applyRustDrops(entries, res) {
    const byId = new Map(entries.map(([id, d]) => [id, d]));
    const alive = new Set();
    for (const row of res.rows || []) {
      const id = row[0] | 0;
      const d = byId.get(id);
      if (!d) continue;
      rowToItem(row, d);
      alive.add(id);
    }
    const picks = [];
    for (const ev of res.events || []) {
      const e = eventToLive(ev);
      if (e.kind === 'itemPickup') picks.push(e);
    }
    for (const [id, d] of entries) {
      if (alive.has(id)) {
        if (!this.drops.has(id)) continue;
        const mx = Math.max(-4, Math.min(3.9, (d.x - (d.lx ?? d.x)) * 32));
        const my = Math.max(-4, Math.min(3.9, (d.y - (d.ly ?? d.y)) * 32));
        const mz = Math.max(-4, Math.min(3.9, (d.z - (d.lz ?? d.z)) * 32));
        if (mx || my || mz) this.send({ name: 'rel_entity_move', entityId: id, dX: mx / 32, dY: my / 32, dZ: mz / 32, onGround: d.vy === 0 });
        d.lx = d.x; d.ly = d.y; d.lz = d.z;
        if (d.age > 20 * 300) { this.drops.delete(id); this.send({ name: 'entity_destroy', entityIds: [id] }); }
        continue;
      }
      // Dead row: an itemPickup event means the player took it; no event means
      // age-out / void removal.
      let pick = -1;
      for (let i = 0; i < picks.length; i++) {
        if ((picks[i].itemId | 0) === ((d.item.id | 0)) && (picks[i].damage | 0) === ((d.item.damage || 0) | 0)) { pick = i; break; }
      }
      if (pick >= 0) {
        picks.splice(pick, 1);
        if (!this.pickupDropJS(id, d)) this.drops.set(id, d);
      } else {
        this.drops.delete(id);
        this.send({ name: 'entity_destroy', entityIds: [id] });
      }
    }
  }
  // Exact copy of the JS pickup block so the Rust path has the same inventory,
  // collect packet and onAcquire side effects.
  pickupDropJS(id, d) {
    const left = this.normalizeItem263({ ...d.item });
    const inv = this.sinv;
    const max = this.stackSize.get(left.id) || 64;
    for (let i = 0; i < 36 && left.count > 0; i++) {
      const s = inv.main[i];
      if (s && s.id === left.id && s.damage === left.damage && s.count < max) {
        const n = Math.min(max - s.count, left.count);
        s.count += n; left.count -= n;
        this.normalizeItem263(s);
      }
    }
    if (left.count > 0) {
      const e = inv.main.findIndex((s) => !s);
      if (e >= 0) { inv.main[e] = { ...left }; left.count = 0; }
    }
    if (left.count === 0) {
      this.drops.delete(id);
      this.send({ name: 'entity_destroy', entityIds: [id] });
      this.send({ name: 'collect', collectedEntityId: id, collectorEntityId: 1 });
      this.playSoundEvent263('entity.item.pickup', this.pos.x, this.pos.y, this.pos.z, 0.5, 0.8 + Math.random() * 0.4);
      this.syncInventory();
      try { this.onAcquire(d.item.id, d.item.damage); } catch {}
      d.item.count = 0;
      return true;
    }
    return false;
  }
  dropsTickJS() {
    if (!this.drops.size) return;
    const px = this.pos.x, py = this.pos.y, pz = this.pos.z;
    for (const [id, d] of this.drops) {
      d.age++;
      // gravity + ground rest (server-side simple physics; plates hold at 1/16)
      const gbx = Math.floor(d.x), gbz = Math.floor(d.z);
      const top = this.groundTop(gbx, Math.floor(d.y - 0.05), gbz);
      if (top === null || d.y > top + 0.02) {
        d.vy = Math.max(-0.5, d.vy - 0.04);
        d.y += d.vy;
        if (top !== null && d.y <= top) { d.y = top; d.vy = 0; }
      } else { d.vy = 0; if (d.y < top) d.y = top; }
      d.x += d.vx; d.z += d.vz;
      d.vx *= 0.98; d.vz *= 0.98;
      const dx = d.x - px, dy = (d.y + 0.3) - (py + 0.5), dz = d.z - pz;
      const dist2 = dx * dx + dy * dy + dz * dz;
      if (dist2 < 9 && d.age > 10) {
        // magnet
        d.x -= dx * 0.2; d.z -= dz * 0.2;
      }
      if (dist2 < 1 && d.age > 10 && this.health > 0) {
        if (this.gameMode === 3) continue; // spectators don't pick up
        // pickup
        const left = this.normalizeItem263({ ...d.item });
        const inv = this.sinv;
        const max = this.stackSize.get(left.id) || 64;
        for (let i = 0; i < 36 && left.count > 0; i++) {
          const s = inv.main[i];
          if (s && s.id === left.id && s.damage === left.damage && s.count < max) {
            const n = Math.min(max - s.count, left.count);
            s.count += n; left.count -= n;
            this.normalizeItem263(s);
          }
        }
        if (left.count > 0) {
          const e = inv.main.findIndex((s) => !s);
          if (e >= 0) { inv.main[e] = { ...left }; left.count = 0; }
        }
        if (left.count === 0) {
          this.drops.delete(id);
          this.send({ name: 'entity_destroy', entityIds: [id] });
          this.send({ name: 'collect', collectedEntityId: id, collectorEntityId: 1 });
          this.playSoundEvent263('entity.item.pickup', this.pos.x, this.pos.y, this.pos.z, 0.5, 0.8 + Math.random() * 0.4);
          this.syncInventory();
          try { this.onAcquire(d.item.id, d.item.damage); } catch {}
          d.item.count = 0;
        }
      } else {
        // drift update (relative move, capped)
        const mx = Math.max(-4, Math.min(3.9, (d.x - (d.lx ?? d.x)) * 32));
        const my = Math.max(-4, Math.min(3.9, (d.y - (d.ly ?? d.y)) * 32));
        const mz = Math.max(-4, Math.min(3.9, (d.z - (d.lz ?? d.z)) * 32));
        if (mx || my || mz) this.send({ name: 'rel_entity_move', entityId: id, dX: mx / 32, dY: my / 32, dZ: mz / 32, onGround: d.vy === 0 });
        d.lx = d.x; d.ly = d.y; d.lz = d.z;
      }
      if (d.age > 20 * 300) { this.drops.delete(id); this.send({ name: 'entity_destroy', entityIds: [id] }); }
      if (this.drops.size > 200) break; // safety
    }
  }

  static xpForLevel(L) {
    // vanilla Java totals: L^2 + 6L (L<=16), 2.5L^2 - 40.5L + 360 (17-31),
    // 4.5L^2 - 162.5L + 2220 (32+). Level 16 = 352 points, level 30 = 1395.
    if (L <= 16) return L * L + 6 * L;
    if (L <= 31) return Math.floor(2.5 * L * L - 40.5 * L + 360);
    return Math.floor(4.5 * L * L - 162.5 * L + 2220);
  }

  static xpCost(L) {
    // points to go from level L to L+1: 2L+7 (0-15), 5L-38 (16-30), 9L-158 (31+)
    if (L <= 15) return 2 * L + 7;
    if (L <= 30) return 5 * L - 38;
    return 9 * L - 158;
  }

  addXp(n) {
    this.xpTotal += n;
    const levelBefore = this.xpLevel;
    let need = LocalServer.xpCost(this.xpLevel);
    let bar = this.xpBar * need + n;
    while (bar >= need) { bar -= need; this.xpLevel++; need = LocalServer.xpCost(this.xpLevel); }
    this.xpBar = need > 0 ? bar / need : 0;
    if (this.xpLevel > levelBefore) this.playSoundEvent263('entity.player.levelup', this.pos.x, this.pos.y, this.pos.z, 1, 1);
    this.send({ name: 'experience', experienceBar: this.xpBar, level: this.xpLevel, totalExperience: this.xpTotal });
  }

  // ---- experience orbs (vanilla EntityXP) ------------------------------------
  // Orbs merge when close and split into the vanilla denominations
  // 1,3,7,17,37,73,149,307,617,1237,2477 (greedy, biggest first).
  static ORB_VALUES = [1, 3, 7, 17, 37, 73, 149, 307, 617, 1237, 2477];

  static splitXp(total) {
    const out = [];
    let t = Math.max(0, Math.floor(total));
    for (let i = LocalServer.ORB_VALUES.length - 1; i >= 0 && t > 0; i--) {
      const v = LocalServer.ORB_VALUES[i];
      while (t >= v) { out.push(v); t -= v; }
    }
    return out;
  }

  spawnOrb(x, y, z, value) {
    if (!this.orbs) this.orbs = new Map();
    const id = this.nextEid++;
    const a = Math.random() * Math.PI * 2;
    this.orbs.set(id, {
      x, y, z,
      vx: Math.sin(a) * 0.1, vy: 0.25, vz: Math.cos(a) * 0.1,
      value: Math.max(1, Math.floor(value)), age: 0, lx: x, ly: y, lz: z,
    });
    const rec = this.orbs.get(id);
    this.send({ name: 'spawn_entity_experience_orb', entityId: id, x, y, z, count: rec.value, name263: 'minecraft:experience_orb', metadata: spawnMeta263('experience_orb', orbMetaValues263(rec), rec) });
    return id;
  }

  spawnXp(x, y, z, total) {
    for (const v of LocalServer.splitXp(total)) this.spawnOrb(x, y, z, v);
  }

  orbsTick() {
    if (!this.orbs || !this.orbs.size) return;
    const px = this.pos.x, py = this.pos.y + 0.6, pz = this.pos.z;
    if (this.orbs.size > 400) {
      // merge distant orbs into their neighbours to bound the entity count
      const list = [...this.orbs.entries()];
      for (let i = 0; i < list.length; i++) {
        const [id, o] = list[i];
        if (!this.orbs.has(id)) continue;
        for (let j = i + 1; j < list.length && this.orbs.size > 400; j++) {
          const [id2, o2] = list[j];
          if (!this.orbs.has(id2)) continue;
          const dx = o.x - o2.x, dy = o.y - o2.y, dz = o.z - o2.z;
          if (dx * dx + dy * dy + dz * dz < 0.25) {
            o.value += o2.value; o2.value = 0;
            this.orbs.delete(id2);
            this.send({ name: 'entity_destroy', entityIds: [id2] });
            this.send({ name: 'spawn_entity_experience_orb', entityId: id, x: o.x, y: o.y, z: o.z, count: o.value, name263: 'minecraft:experience_orb', metadata: spawnMeta263('experience_orb', orbMetaValues263(o), o) });
          }
        }
      }
    }
    // vanilla: orbs merge when close — re-split the combined total so no
    // orb exceeds the largest denomination
    for (const [id, o] of [...this.orbs]) {
      if (!this.orbs.has(id)) continue;
      for (const [id2, o2] of [...this.orbs]) {
        if (id2 <= id || !this.orbs.has(id2)) continue;
        const dx = o.x - o2.x, dy = o.y - o2.y, dz = o.z - o2.z;
        if (dx * dx + dy * dy + dz * dz < 0.25) {
          const total = o.value + o2.value;
          const parts = LocalServer.splitXp(total);
          o.value = parts[0];
          for (let k = 1; k < parts.length; k++) this.spawnOrb(o.x, o.y, o.z, parts[k]);
          if (o.age > 0) { this.send({ name: 'entity_destroy', entityIds: [id2] }); this.orbs.delete(id2); }
          else { o2.value = 0; this.orbs.delete(id2); this.send({ name: 'entity_destroy', entityIds: [id2] }); }
          if (this.orbs.has(id)) { this.send({ name: 'spawn_entity_experience_orb', entityId: id, x: o.x, y: o.y, z: o.z, count: o.value, name263: 'minecraft:experience_orb', metadata: spawnMeta263('experience_orb', orbMetaValues263(o), o) }); }
        }
      }
    }
    for (const [id, o] of [...this.orbs]) {
      o.age++;
      const dx = px - o.x, dy = py - o.y, dz = pz - o.z;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 < 64) { // within 8 blocks: pull toward the player (vanilla)
        const d = Math.sqrt(d2) || 1;
        const pull = Math.min(0.35, 0.12 + (8 - d) * 0.03);
        o.vx += (dx / d) * pull * 0.35; o.vy += (dy / d) * pull * 0.35; o.vz += (dz / d) * pull * 0.35;
      } else {
        const top = this.groundTop(Math.floor(o.x), Math.floor(o.y - 0.05), Math.floor(o.z));
        o.vy = Math.max(-0.5, o.vy - 0.04);
        if (top !== null && o.y + o.vy <= top) { o.y = top; o.vy = 0; } else o.y += o.vy;
      }
      const sp = Math.hypot(o.vx, o.vy, o.vz);
      const cap = d2 < 64 ? 0.55 : 0.3;
      if (sp > cap) { o.vx = o.vx / sp * cap; o.vy = o.vy / sp * cap; o.vz = o.vz / sp * cap; }
      o.x += o.vx; o.y += o.vy; o.z += o.vz;
      o.vx *= 0.98; o.vy *= 0.98; o.vz *= 0.98;
      if (d2 < 1.2 && this.health > 0 && this.gameMode !== 3 && o.age > 2) {
        this.orbs.delete(id);
        this.send({ name: 'entity_destroy', entityIds: [id] });
        this.send({ name: 'collect', collectedEntityId: id, collectorEntityId: 1 });
        this.playSoundEvent263('entity.experience_orb.pickup', this.pos.x, this.pos.y, this.pos.z, 0.5, 0.8 + Math.random() * 0.4);
        this.addXp(o.value);
        continue;
      }
      if (o.age > 20 * 600) {
        this.orbs.delete(id);
        this.send({ name: 'entity_destroy', entityIds: [id] });
        continue;
      }
      const mx = Math.max(-4, Math.min(3.9, (o.x - (o.lx ?? o.x)) * 32));
      const my = Math.max(-4, Math.min(3.9, (o.y - (o.ly ?? o.y)) * 32));
      const mz = Math.max(-4, Math.min(3.9, (o.z - (o.lz ?? o.z)) * 32));
      if (mx || my || mz) this.send({ name: 'rel_entity_move', entityId: id, dX: mx / 32, dY: my / 32, dZ: mz / 32, onGround: false });
      o.lx = o.x; o.ly = o.y; o.lz = o.z;
    }
  }

  // ---- inventory sync ------------------------------------------------------------------
  // ---- maps (E-4d(i)) ------------------------------------------------------------
  // Vanilla 1.8 maps: empty map (395, 8 paper + compass) activates on use
  // into a filled map (358, damage = map id). 128x128 pixels, scale 0 = 1
  // block/px, each zoom step doubles blocks/px. The registry is GLOBAL (all
  // dimensions share ids); each map records its home dimension and freezes
  // outside it. Sampling uses getBlock (never generates chunks), so fresh
  // ground fills in over later ticks as chunks stream.
  mapInit() {
    if (!this.mapData) this.mapData = new Map();
    if (this.mapNext === undefined) this.mapNext = 0;
    if (!this.mapSentVer) this.mapSentVer = {};
  }
  // Maps: 26.3 biome tints. The 26.3 biome registry + grass/foliage colormaps
  // are shared helpers; initialise them once the server has the datapack and
  // the client has loaded its colormap textures. Until then mapRender falls
  // back to the flat 1.8 MapColor palette.
  mapEnsureTint263() {
    if (!this.biomes263) return;
    const a = this.game && this.game.assets;
    const grass = a && a.grassPixels, foliage = a && a.foliagePixels;
    if (this._mapTint263Init && this._mapTint263Maps === (grass && foliage)) return;
    try {
      // Do not clobber a registry the main thread already initialised.
      let haveRegistry = false;
      try { haveRegistry = biomeCount263() === 67; } catch {}
      if (!haveRegistry) initBiomes263(this.biomes263);
      // Latch only once both colormap textures are loaded; until then the
      // patchy fallback colour would be cached for the whole session.
      if (grass && foliage) {
        initTint263(grass, foliage);
        this._mapTint263Maps = grass;
        this._mapTint263Init = true;
      }
    } catch {}
  }
  // Native 26.3 biome id (0..66) for a map column, or -1 when the chunk has
  // no native biome column (legacy 1.8 world / save).
  mapBiome263(wx, wz) {
    const c = this.chunkAt(wx >> 4, wz >> 4);
    const b = c && c.biomes263;
    if (!b) return -1;
    return b[((wz & 15) << 4) | (wx & 15)];
  }
  // Rebuild the per-pixel RGB buffer from the base palette indices when a map
  // loaded from a save has colours but no exact-colour buffer yet.
  mapEnsureRgb(m) {
    if (m.rgb && m.rgb.length === 128 * 128 * 3) return m.rgb;
    const rgb = new Uint8Array(128 * 128 * 3);
    for (let i = 0; i < 128 * 128; i++) {
      const c = m.colors[i], base = c >> 2;
      if (!base) continue;
      const col = MAP_BASE_COLORS[base] || MAP_BASE_COLORS[11];
      rgb[i * 3] = col[0]; rgb[i * 3 + 1] = col[1]; rgb[i * 3 + 2] = col[2];
    }
    m.rgb = rgb;
    return rgb;
  }
  mapBase(id, meta = 0) {
    // vanilla per-state colors (Block.getMapColor overrides, MCP 1.8.9):
    // dyed blocks (wool/glass/clay/carpet) follow the dye table, sand /
    // logs / planks / slabs / prismarine follow their variant tables.
    // Everything else uses the id-level MAPCOLOR189 table.
    const m = meta & 15;
    if (id === 35 || id === 95 || id === 159 || id === 171)
      return [8, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29][m];
    if (id === 12) return (m & 1) ? 15 : 2; // red sand -> adobe
    if (id === 5) return [13, 34, 2, 10, 15, 26][m & 7] ?? 13; // planks by wood
    if (id === 17) { // old log: end (Y) vs bark by species
      const v = m & 3, bark = ((m >> 2) & 3) !== 0;
      if (!bark) return [13, 34, 2, 10][v];
      return [34, 26, 14, 34][v];
    }
    if (id === 162) { // new log: acacia / dark oak
      const v = m & 3, bark = ((m >> 2) & 3) !== 0;
      if (v !== 1) return bark ? 11 : 15; // acacia: bark stone, end adobe
      return 26; // dark oak always brown
    }
    if (id === 168) return (m & 3) === 0 ? 23 : 31; // rough cyan, bricks/dark diamond
    if (id === 43 || id === 44) return [11, 2, 13, 11, 28, 11, 35, 14][m & 7]; // stone slab variants
    if (id === 125 || id === 126) { const v = m & 7; return [13, 34, 2, 10, 15, 26][v] ?? 13; } // wood slabs
    const b = MAPCOLOR[id];
    return b === undefined ? 11 : b;
  }
  // topmost map-visible block: first opaque cube going down, plus leaves,
  // water/lava and snow/ice (glass and small deco are seen through, vanilla)
  mapSurface(x, z) {
    for (let y = 319; y >= -64; y--) {
      const st = this.getBlock(x, y, z), id = idOf(st);
      if (!id || id === 20 || id === 102) continue;
      if (id === 18 || id === 19 || (id >= 8 && id <= 11) || id === 78 || id === 79 || id === 80) return { y, id, meta: metaOf(st) };
      if (this.isOpaqueCube(x, y, z)) return { y, id, meta: metaOf(st) };
    }
    return null;
  }
  mapAlloc(scale, cx, cz, dim) {
    this.mapInit();
    const id = this.mapNext++;
    const m = { scale, cx, cz, dim, colors: new Uint8Array(128 * 128), h: new Int16Array(128 * 128), ver: 0 };
    this.mapData.set(id, m);
    this.mapRender(m);
    this.markDirty();
    return id;
  }
  mapRender(m) {
    this.mapEnsureTint263();
    const step = 1 << m.scale;
    const rgb = (m.rgb && m.rgb.length === 128 * 128 * 3) ? m.rgb : (m.rgb = new Uint8Array(128 * 128 * 3));
    for (let pz = 0; pz < 128; pz++) {
      const wz = m.cz + (pz - 64) * step;
      for (let px = 0; px < 128; px++) {
        const wx = m.cx + (px - 64) * step;
        const s = this.mapSurface(wx, wz);
        const i = pz * 128 + px;
        const biome = s ? this.mapBiome263(wx, wz) : -1;
        let v;
        if (!s) v = 0;
        else if (s.id === 8 || s.id === 9) {
          let depth = 1;
          for (let y = s.y - 1; y > s.y - 8; y--) { const b = idOf(this.getBlock(wx, y, wz)); if (b === 8 || b === 9) depth++; else break; }
          v = (12 << 2) | (depth >= 5 ? 3 : depth >= 2 ? 0 : 1);
        } else {
          const b = this.mapBase(s.id, s.meta | 0);
          v = b ? (b << 2) | 1 : 0;
        }
        m.colors[i] = v; m.h[i] = s ? s.y : -64;
        if (!s) { rgb[i * 3] = rgb[i * 3 + 1] = rgb[i * 3 + 2] = 0; continue; }
        let col;
        if (s.id === 8 || s.id === 9) {
          col = biome >= 0 ? mapPixelRgb263(12, 9, 0, biome, wx, wz) : LEGACY_WATER_MAP;
        } else {
          const base = v >> 2;
          col = mapPixelRgb263(base, s.id, s.meta | 0, biome, wx, wz);
        }
        rgb[i * 3] = col[0]; rgb[i * 3 + 1] = col[1]; rgb[i * 3 + 2] = col[2];
      }
    }
    // relief shading from neighbor heights (vanilla darkens downhill sides)
    for (let pz = 0; pz < 128; pz++) {
      for (let px = 0; px < 128; px++) {
        const i = pz * 128 + px;
        if (!m.colors[i] || (m.colors[i] >> 2) === 12) continue;
        const h = m.h[i];
        let sum = 0, n = 0;
        if (px > 0) { sum += m.h[i - 1]; n++; }
        if (px < 127) { sum += m.h[i + 1]; n++; }
        if (pz > 0) { sum += m.h[i - 128]; n++; }
        if (pz < 127) { sum += m.h[i + 128]; n++; }
        const d = h - sum / n;
        m.colors[i] = (m.colors[i] & ~3) | (d > 0 ? 2 : d < 0 ? 0 : 1);
      }
    }
    m.ver++;
  }
  mapIcon(m) {
    // holder arrow while on the map and in its home dimension (vanilla
    // omits it otherwise); renderers that ignore icons just show the picture
    if (m.dim !== this.dim) return [];
    const step = 1 << m.scale;
    const px = Math.round((this.pos.x - m.cx) / step) + 64;
    const pz = Math.round((this.pos.z - m.cz) / step) + 64;
    if (px < 0 || px > 127 || pz < 0 || pz > 127) return [];
    const yaw = ((this.pos.yaw % 360) + 360) % 360;
    return [{ type: 0, direction: Math.round(yaw / 22.5) % 16, x: px, z: pz }];
  }
  mapSend(id, x0, y0, w, h) {
    const m = this.mapData.get(id);
    if (!m) return;
    const rgbAll = this.mapEnsureRgb(m);
    const data = new Uint8Array(w * h);
    const rgb = new Uint8Array(w * h * 3);
    for (let j = 0; j < h; j++) {
      const src = (y0 + j) * 128 + x0;
      data.set(m.colors.subarray(src, src + w), j * w);
      for (let i = 0; i < w; i++) {
        const s = (src + i) * 3, d = (j * w + i) * 3;
        rgb[d] = rgbAll[s]; rgb[d + 1] = rgbAll[s + 1]; rgb[d + 2] = rgbAll[s + 2];
      }
    }
    this.send({ name: 'map', itemDamage: id, scale: m.scale, icons: this.mapIcon(m), columns: w, rows: h, data, rgb, x: x0, y: y0 });
  }
  mapSendFull(id) {
    this.mapSend(id, 0, 0, 128, 128);
    const m = this.mapData.get(id);
    if (m) this.mapSentVer[id] = m.ver;
  }
  mapEnsure(id) {
    // unknown ids (creative-given, pre-rung saves) lazily init blank here
    this.mapInit();
    let m = this.mapData.get(id);
    if (!m) {
      m = { scale: 0, cx: Math.round(this.pos.x / 128) * 128, cz: Math.round(this.pos.z / 128) * 128, dim: this.dim, colors: new Uint8Array(128 * 128), h: new Int16Array(128 * 128), ver: 0 };
      this.mapData.set(id, m);
      this.mapRender(m);
      this.markDirty();
    }
    return m;
  }
  activateMap(held) {
    this.mapInit();
    const id = this.mapAlloc(0, Math.round(this.pos.x / 128) * 128, Math.round(this.pos.z / 128) * 128, this.dim);
    const out = { id: 358, count: 1, damage: id, nbt: null };
    if (this.isCreative()) this.addToPlayer(out);
    else if (held.count === 1) this.sinv.main[this.game.heldSlot] = out;
    else { held.count--; this.addToPlayer(out); }
    this.mapSendFull(id);
    this.syncInventory();
    this.markDirty();
  }
  takeMapZoom(src, action) {
    // 8 paper + 1 filled: consume the grid, mint a NEW map at scale+1
    // (vanilla centers it to contain the old center on the coarser grid)
    const w = this.openWin.win, m0 = this.mapEnsure(src.damage);
    for (let i = 1; i <= 9; i++) { const it = w.container[i]; it.count--; if (it.count <= 0) w.container[i] = null; }
    const scale = Math.min(4, m0.scale + 1), size = 128 << scale;
    const id = this.mapAlloc(scale, Math.round(m0.cx / size) * size, Math.round(m0.cz / size) * size, this.dim);
    const out = { id: 358, count: 1, damage: id, nbt: null };
    if (!this.sinv.cursor) this.sinv.cursor = out;
    else this.addToPlayer(out);
    w.onSlotChanged(1); // recompute the output preview
    // ring zoom-out is a vanilla craft (new scaled map id)
    try { this.onCraftTake(358, 1, id); } catch {}
    this.send({ name: 'transaction', windowId: this.openWin.id, action: action | 0, accepted: true });
    const items = [];
    for (let i = 0; i < w.slots.length; i++) items.push(w.get(i));
    this.send({ name: 'window_items', windowId: this.openWin.id, items });
    this.send({ name: 'set_slot', windowId: -1, slot: -1, item: (this.sinv.cursor && this.sinv.cursor.count > 0 ? this.sinv.cursor : null) });
    this.syncInventory();
    this.mapSendFull(id);
    this.markDirty();
  }
  mapsTick() {
    if (this.tickN % 20 !== 0) return;
    const held = this.sinv.main[this.game.heldSlot];
    if (!held || held.id !== 358) return;
    const id = held.damage, m = this.mapEnsure(id);
    if (this.mapSentVer[id] !== m.ver) { this.mapSendFull(id); return; }
    if (m.dim !== this.dim) return; // frozen outside its home dimension
    if (this.tickN - (m.tickT || 0) < 40) return;
    m.tickT = this.tickN;
    const before = m.colors.slice();
    this.mapRender(m); // +1 ver
    let x0 = 128, x1 = -1;
    for (let px = 0; px < 128; px++)
      for (let pz = 0; pz < 128; pz++)
        if (m.colors[pz * 128 + px] !== before[pz * 128 + px]) { if (px < x0) x0 = px; if (px > x1) x1 = px; break; }
    this.mapSentVer[id] = m.ver;
    if (x1 < 0) return; // unchanged: version synced, no packet, no save
    this.mapSend(id, x0, 0, x1 - x0 + 1, 128);
    this.markDirty();
  }
  syncInventory() {
    const items = [];
    const inv = this.sinv;
    items.push(inv.craftResult);
    for (let i = 0; i < 4; i++) items.push(inv.craft[i]);
    // armor slots 5..8 map helmet..boots? client: 0 helmet..3 boots -> armor[3-at]; sync order: helmet, chest, legs, boots
    for (let at = 0; at < 4; at++) items.push(inv.armor[3 - at]);
    for (let i = 9; i < 36; i++) items.push(inv.main[i]);
    for (let i = 0; i < 9; i++) items.push(inv.main[i]);
    this.send({ name: 'window_items', windowId: 0, items });
    this.send({ name: 'set_slot', windowId: -1, slot: -1, item: (inv.cursor && inv.cursor.count > 0 ? inv.cursor : null) });
  }

  chat(text) {
    // sendCommandFeedback=false hides command output only (vanilla gates
    // notifyCommandListener); other chat still shows.
    if ((this._cmdDepth | 0) > 0 && this.rules.sendCommandFeedback === false) return;
    this.send({ name: 'chat', message: chatJson(text), position: 0 });
    // LAN: the host's chat goes to the guest; a guest message injected here
    // must not bounce back to the guest
    if (!this._lanInject && this.lanOnChat) { try { this.lanOnChat(text); } catch {} }
  }

  // ---------------------------------------------------------------- world border

  borderSize() {
    const w = this.wb;
    if (w.durTicks && this.tickN < w.startTick + w.durTicks) {
      return w.oldSize + (w.targetSize - w.oldSize) * ((this.tickN - w.startTick) / w.durTicks);
    }
    return w.targetSize;
  }

  borderDistance(x, z) {
    const r = this.borderSize() / 2, m = 29999984, w = this.wb;
    const x0 = Math.max(w.x - r, -m), x1 = Math.min(w.x + r, m);
    const z0 = Math.max(w.z - r, -m), z1 = Math.min(w.z + r, m);
    return Math.min(x - x0, x1 - x, z - z0, z1 - z);
  }

  borderInit() {
    const w = this.wb, size = this.borderSize();
    // packet "radius" fields carry diameters (Java WorldBorder.getDiameter)
    this.send({ name: 'world_border', action: 3, x: w.x, z: w.z, oldRadius: size, newRadius: size, speed: 0, portalBoundary: 29999984, warningTime: w.warnTime, warningBlocks: w.warnBlocks });
    if (w.durTicks && this.tickN < w.startTick + w.durTicks) {
      const remainMs = Math.max(1, (w.startTick + w.durTicks - this.tickN) * 50);
      this.send({ name: 'world_border', action: 1, oldRadius: size, newRadius: w.targetSize, speed: remainMs });
    }
  }

  // ---- client packets ------------------------------------------------------------------
  onClientPacket(p) {
    switch (p.name) {
      case 'position': case 'position_look': case 'look': case 'flying':
        this.onMove(p); break;
      case 'chat':
        // LAN: a guest guest's typed chat goes to the host before local command handling
        if (this.lanOnClientChat) { try { this.lanOnClientChat(p.message); } catch {} }
        this.onChat(p.message);
        break;
      case 'block_dig': this.onDig(p); break;
      case 'block_place': this.onPlace(p); break;
      case 'held_item_slot': this.game.heldSlot = p.slot; break;
      case 'arm_animation': break;
      case 'entity_action': this.onAction(p); break;
      case 'window_click': this.onWindowClick(p); break;
      case 'enchant_item': this.onEnchantItem(p); break;
      case 'creative_slot': this.onCreativeSlot(p); break;
      case 'close_window': this.onCloseWindow(p); break;
      case 'client_command':
        if (p.action === 0) this.onRespawnRequest();
        else if (p.action === 1) this.statSendAll(); // StatsScreen/AchievementsScreen opened: full stats replay
        else if (p.action === 2) this.achUnlock('openInventory'); // upstream client notifies inventory-open
        break;
      case 'update_sign': this.onSign(p); break;
      case 'use_entity': this.onUseEntity(p); break;
      case 'steer_vehicle': this.onSteer(p); break;
      case 'abilities': break; // trust client flight flags; validated by gamemode
      case 'keep_alive': break;
      case 'tab_complete': break;
      case 'settings': this.syncStreamR(); break;
      case 'custom_payload': this.onCustomPayload(p); break;
      case 'transaction': break; // we always accept; client only echoes rejections
      default: break;
    }
  }

  onMove(p) {
    // while riding the client drives the vehicle (look + steer); position
    // packets carry no vehicle state, so only yaw/pitch apply (never echo
    // teleports: the ridden boat snaps via setFromServer and zeroes motion;
    // the ridden horse is server-driven from steer input + teleport sync)
    if ((this.ridingBoat >= 0 || this.ridingCart >= 0 || this.ridingHorse >= 0 || this.ridingPig >= 0) && p.x !== undefined) {
      if (p.yaw !== undefined) { this.pos.yaw = p.yaw; this.pos.pitch = p.pitch; }
      this.pos.onGround = !!p.onGround;
      return;
    }
    if (p.x !== undefined) {
      // anti-void clamp sanity: ignore absurd teleports (>100m in a tick)
      const dx = p.x - this.pos.x, dy = p.y - this.pos.y, dz = p.z - this.pos.z;
      if (dx * dx + dy * dy + dz * dz < 10000) {
        // movement stats (vanilla cm accumulation by locomotion mode)
        try {
          const horiz = Math.hypot(dx, dz);
          if (horiz > 0.005) {
            const cm = Math.round(horiz * 100);
            let feetId = 0, headId = 0;
            try {
              feetId = idOf(this.getBlock(Math.floor(this.pos.x), Math.floor(this.pos.y), Math.floor(this.pos.z)));
              headId = idOf(this.getBlock(Math.floor(this.pos.x), Math.floor(this.pos.y + 1), Math.floor(this.pos.z)));
            } catch {}
            const inWater = feetId === 8 || feetId === 9 || headId === 8 || headId === 9;
            const onClimb = feetId === 65 || feetId === 106;
            if (onClimb) this.stat('stat.climbOneCm', cm);
            else if (inWater && headId !== 0 && (headId === 8 || headId === 9)) this.stat('stat.diveOneCm', cm);
            else if (inWater) this.stat('stat.swimOneCm', cm);
            else if (this.sprinting) this.stat('stat.sprintOneCm', cm);
            else if (this.sneaking) this.stat('stat.crouchOneCm', cm);
            else this.stat('stat.walkOneCm', cm);
            // vanilla exhaustion per metre (0.1 walk/sprint, 0.005 swim);
            // climbing/sneaking charge nothing (vanilla)
            if (!this.noHarm() && !onClimb && !this.sneaking && this.difficulty > 0) {
              if (inWater) this.addExhaustion(horiz * 0.005);
              else if (this.sprinting) this.addExhaustion(horiz * 0.1);
              else this.addExhaustion(horiz * 0.1);
            }
            if (inWater && this._swimSfxTick !== this.tickN && (this.tickN % 8) === 0) {
              this._swimSfxTick = this.tickN;
              this.playSoundEvent263('entity.player.swim', p.x, p.y, p.z, 0.3, 1 + (Math.random() - Math.random()) * 0.4);
            }
            this.exploreBiome();
          }
          // vanilla: a jump costs 0.3 exhaustion; a sprint jump adds 0.05 more
          if (dy > 0.2 && this.pos.onGround) { this.stat('stat.jump'); if (!this.noHarm() && this.difficulty > 0) this.addExhaustion(this.sprinting ? 0.35 : 0.3); }
          if (dy < 0 && !p.onGround) this.stat('stat.fallOneCm', Math.round(-dy * 100));
        } catch {}
        this.pos.x = p.x; this.pos.y = p.y; this.pos.z = p.z;
      }
      // (movement exhaustion is charged per metre above; the old coarse
      // packet counter is gone)
    }
    if (p.yaw !== undefined) { this.pos.yaw = p.yaw; this.pos.pitch = p.pitch; }
    this.pos.onGround = !!p.onGround;
  }

  onAction(p) {
    // 0 start sneak, 1 stop sneak, 3 start sprint, 4 stop sprint,
    // 5 horse jump (jumpBoost 0-100), 6 open horse inventory
    if (p.action === 0 && this.ridingCart >= 0) { this.dismountCart(); return; }
    if (p.action === 0 && this.ridingBoat >= 0) { this.dismountBoat(); return; }
    if (p.action === 0 && this.ridingHorse >= 0) { this.dismountHorse(); return; }
    if (p.action === 0 && this.ridingPig >= 0) { this.dismountPig(); return; }
    if (p.action === 5 && this.ridingHorse >= 0) {
      // vanilla charge jump: vy scales with the held (space) charge
      const m = this.mobs && this.mobs.list.get(this.ridingHorse);
      if (m && m.onGround) m.vy = 0.42 + 0.55 * Math.max(0, Math.min(100, p.jumpBoost || 0)) / 100;
      return;
    }
    if (p.action === 6) {
      // open tamed-horse inventory (E while riding, or the client's
      // request packet); entityId names the horse
      const m = this.mobs && this.mobs.list.get(p.entityId);
      if (m && m.type === 100) { this.openHorseInv(m.id); return; }
    }
    if (p.action === 0) this.sneaking = true;
    if (p.action === 1) this.sneaking = false;
    if (p.action === 3) { // start sprint: vanilla blocks sprinting at food <= 6
      if (this.food <= 6 && !this.isCreative()) this.sprinting = false;
      else this.sprinting = true;
    }
    if (p.action === 4) this.sprinting = false;
    if (p.action === 2 && this.sleeping) this.wakeSleep(true); // SleepScreen "Leave Bed"
  }

  // ---- digging / placing ---------------------------------------------------------------
  breakable(x, y, z) {
    const s = this.getBlock(x, y, z);
    const id = idOf(s);
    if (id === 0) {
      const nb = this.nativeBlock263At ? this.nativeBlock263At(x, y, z) : null;
      if (nb && !nb.air && nb.row) return nb.row.diggable !== false && (nb.row.hardness ?? 0) >= 0;
      return false;
    }
    if (id === B.BEDROCK) return false;
    return true;
  }

  // ---- 26.3 tags (item 6): name helpers, dig info, 4 mined-with block tags --
  fuelTicks263(item, kind) { return fuelValue263(item, this, kind); }

  itemBareName263(stack) {
    if (!stack) return '';
    try { this.ensureIds263Sync(); } catch {}
    let n = '';
    try { n = this.itemNameOf(stack.id | 0, stack.damage || 0) || ''; } catch {}
    if (!n && stack.name) n = stack.name;
    if (!n) { try { n = this.itemLabel(stack.id); } catch {} }
    return bare263(n);
  }

  // Server-authoritative 26.3 dig info: block break speed (tool component
  // rules + the 4 mined-with tags), tier gating, correct-tool-for-drops and
  // whole-tick break time. `held` defaults to the selected hotbar stack.
  digInfo263(x, y, z, held) {
    if (held === undefined) held = this.sinv && this.sinv.main && this.game ? this.sinv.main[this.game.heldSlot] : null;
    const nb = typeof this.nativeBlock263At === 'function' ? this.nativeBlock263At(x, y, z) : null;
    let blockName = '', row = null, hardness = 0;
    if (nb && !nb.air && nb.row) {
      blockName = bare263(nb.name); row = nb.row; hardness = row.hardness ?? 0;
    } else {
      let s = 0;
      try { s = this.getBlock(x, y, z) | 0; } catch { s = 0; }
      const id = idOf(s), meta = metaOf(s);
      try { row = this.blockDef(id); } catch { row = null; }
      hardness = row ? (row.hardness ?? 0) : 0;
      try { const bs = blockStateFor(id, meta); if (bs && bs.name) blockName = bare263(bs.name); } catch {}
      if (!blockName && row) blockName = bare263(row.name263 || row.name);
    }
    const itemName = this.itemBareName263(held);
    const requiresTool = blockName ? MINING263.blockNeedsTool263(blockName, row) : false;
    const info = MINING263.miningInfo263({ itemName, blockName, hardness, requiresTool });
    return { x, y, z, blockName, itemName, hardness, requiresTool, ...info };
  }

  onDig(p) {
    const { status, location } = p;
    const { x, y, z } = location;
    if (status === 5) { // finished using item (food etc.)
      this.blockT = 0; // releasing RMB drops the block (vanilla)
      const held5 = this.sinv.main[this.game.heldSlot];
      if (held5 && (held5.id === 261 || held5.id === 6306)) { this.shootBow(); } // bow/crossbow release -> fire arrow
      return;
    }
    if (status === 3 || status === 4) { // drop item / drop stack
      const held = this.sinv.main[this.game.heldSlot];
      if (held) {
        const n = status === 3 ? held.count : 1;
        const drop = { ...held, count: n };
        held.count -= n;
        if (held.count <= 0) this.sinv.main[this.game.heldSlot] = null;
        const a = this.pos.yaw * Math.PI / 180;
        this.spawnDrop(this.pos.x - Math.sin(a) * 0.5, this.pos.y + 1.2, this.pos.z + Math.cos(a) * 0.5, drop);
        this.syncInventory();
        try { this.stat('stat.drop', n); } catch {}
      }
      return;
    }
    if (status === 1) return; // cancel
    // 26.3: record the dig start with the tag-based speed/harvest info
    if (status === 0) {
      try { this.digStart263 = { x, y, z, tick: this.tickN | 0, info: this.digInfo263(x, y, z) }; } catch {}
    }
    // dragon eggs teleport on the first punch (vanilla: unmineable by hand);
    // catch it before the survival status-0 filter below
    if ((status === 0 || status === 2) && this.gameMode !== 3 && idOf(this.getBlock(x, y, z)) === 122) {
      const dd = (x + 0.5 - this.pos.x) ** 2 + (y + 0.5 - (this.pos.y + 1.6)) ** 2 + (z + 0.5 - this.pos.z) ** 2;
      if (dd <= 49) this.teleportEgg(x, y, z);
      return;
    }
    // status 0 (start) in creative, status 2 (finish) in survival
    const creative = this.isCreative();
    if (!creative && status !== 2) return;
    if (creative && status !== 0 && status !== 2) return;
    const dist2 = (x + 0.5 - this.pos.x) ** 2 + (y + 0.5 - (this.pos.y + 1.6)) ** 2 + (z + 0.5 - this.pos.z) ** 2;
    if (dist2 > 49) return; // too far: ignore (client mispredicts, gets no echo... resync)
    if (!this.breakable(x, y, z)) {
      this.send({ name: 'block_change', location: { x, y, z }, state: this.getBlock(x, y, z) });
      return;
    }
    // Creative holds a sword: vanilla refuses the break, so echo the real block
    // back instead of destroying it (no drop, no durability, no stat). Fire is
    // the one exception: the request removes the fire itself so extinguishing
    // stays in step, and the support block behind it is never touched.
    // Survival sword mining is unchanged: swords cut cobweb fast and slowly mine
    // stone.
    if (creative && idOf(this.getBlock(x, y, z)) !== B.FIRE && isSwordStack(this.sinv.main[this.game.heldSlot])) {
      this.send({ name: 'block_change', location: { x, y, z }, state: this.getBlock(x, y, z) });
      return;
    }
    if (this.gameMode === 3) { // spectators break nothing (resync the mispredict)
      this.send({ name: 'block_change', location: { x, y, z }, state: this.getBlock(x, y, z) });
      return;
    }
    if (this.gameMode === 2) {
      // adventure: tools break only what their CanDestroy names (client
      // enforces too; this is the authoritative echo)
      const held = this.sinv.main[this.game.heldSlot];
      if (!this.advCan(held, 'CanDestroy', idOf(this.getBlock(x, y, z)))) {
        this.send({ name: 'block_change', location: { x, y, z }, state: this.getBlock(x, y, z) });
        return;
      }
    }
    const s = this.getBlock(x, y, z);
    const id = idOf(s), meta = metaOf(s);
    // Real 26.3 block state when the chunk stores native sections. Legacy
    // worlds return null here and keep the legacy-cell path unchanged.
    const nb = this.nativeBlock263At ? this.nativeBlock263At(x, y, z) : null;
    const nativeLive = !!(nb && !nb.air && nb.row);
    const def = nativeLive ? nb.row : this.blockDef(id);
    const blockId = nativeLive ? nb.row.id : id;
    const brkBlock263 = this.blockSoundRow263(x, y, z, id, meta);
    // tool check (survival): hard blocks need the right tool class
    let noDrop = false;
    if (!creative) {
      const held = this.sinv.main[this.game.heldSlot];
      if (nativeLive) {
        // 26.3 path: the real block tags + tool rules decide speed and drops.
        const info = this.digInfo263(x, y, z, held);
        this.lastDigInfo263 = info;
        if (info.requiresTool && !info.canHarvest) noDrop = true;
      } else {
        const need = def.requiresTool !== undefined
          ? def.requiresTool && !!def.harvestTools
          : ((def.hardness ?? 0) >= 1.5 && !!def.harvestTools);
        if (need && (!held || !def.harvestTools || !def.harvestTools[held.id])) noDrop = true;
      }
      // damage the tool
      if (held && (this.maxDura.get(held.id) || 0) > 0 && def.hardness > 0) {
        held.damage = (held.damage || 0) + 1;
        if (held.damage >= (this.maxDura.get(held.id) || 1)) {
          this.sinv.main[this.game.heldSlot] = null;
          this.playSoundEvent263('entity.item.break', this.pos.x, this.pos.y, this.pos.z, 1, 1);
          try { this.stat('stat.breakItem.' + held.id); } catch {}
        }
      }
      // vanilla mining exhaustion: 0.01 by hand, 0.005 with a tool in hand
      if (!this.noHarm() && this.difficulty > 0) {
        const withTool = held && (this.maxDura.get(held.id) || 0) > 0;
        this.addExhaustion(withTool ? 0.005 : 0.01);
      }
    }
    // mined-block stat + Taking Inventory (logs, vanilla)
    try {
      this.stat('stat.mineBlock.' + blockId);
      if (blockId === 17 || blockId === 162) this.achUnlock('mineWood');
    } catch {}
    if (nativeLive) {
      // Write the exact 26.3 state into the native section, the edit log and
      // the block_change packet (the legacy cell view is lossy here).
      const isKelp = nb.name === 'kelp' || nb.name === 'kelp_plant';
      if (isKelp) {
        let ws = 0;
        try { ws = stateWith263('water', { level: '0', waterlogged: false }); } catch { ws = 0; }
        if (ws) this.setBlock(x, y, z, st(B.WATER_S, 0), { state263: ws });
        else this.setBlock(x, y, z, 0, { state263: 0 });
      } else {
        this.setBlock(x, y, z, 0, { state263: 0 });
      }
      if (/_door$/.test(nb.name)) {
        const py = nb.props.half === 'upper' ? y - 1 : y + 1;
        const partner = this.nativeBlock263At(x, py, z);
        if (partner && !partner.air && partner.name === nb.name) this.setBlock(x, py, z, 0, { state263: 0 });
      }
    } else {
      this.setBlock(x, y, z, (id === B.KELP || id === B.KELP_PLANT) ? st(B.WATER_S, 0) : 0); // B4d1: broken kelp leaves water (vanilla)
      if (DOOR_IDS.has(id)) this.doorPairClear(x, y, z, id, meta); // partner goes too (vanilla)
    }
    if (isBedId(id)) this.bedPairClear(x, y, z, id, meta); // head/foot partner goes too (vanilla)
    this.popPaintings(x, y, z); // support gone: hung paintings pop
    this.popFrames(x, y, z); // support gone: hung item frames pop with contents
    if ((nativeLive ? nb.name === 'fire' : id === B.FIRE)) this.playSoundEvent263('block.fire.extinguish', x + 0.5, y + 0.5, z + 0.5, 0.5, 2.6 + (Math.random() - Math.random()) * 0.8);
    else SND263.playBlockSound263(this, brkBlock263, 'break', x, y, z, { pitch: 0.9 + Math.random() * 0.2 });
    // infested stone: no drop, hatches a silverfish (vanilla, any gamemode)
    const infested = nativeLive ? /^infested_/.test(nb.name) : id === B.MONSTER_EGG;
    if (infested) { if (this.mobs) this.mobs.spawn(60, x + 0.5, y, z + 0.5); }
    const isTurtleEgg = nativeLive ? nb.name === 'turtle_egg' : id === 257;
    if (isTurtleEgg && this.eggHatch) this.eggHatch.delete(x + ',' + y + ',' + z); // dug eggs keep no crack stage
    if (!noDrop) this.dropForBlock(id, meta, x, y, z, undefined, nb);
    this.syncInventory();
  }

  digSound(id) {
    const d = this.blockDef(id);
    const m = d.material;
    if (id === B.SAND || id === B.GRAVEL) return 'sand';
    if (m === 'wood' || m === 'plants' || m === 'vine') return 'wood';
    if (m === 'cloth') return 'cloth';
    if (id === 89 || id === 20) return 'glass';
    if (m === 'snow' || m === 'ice') return 'snow';
    return 'stone';
  }

  // ---- shared block-drop table (vanilla EnchantmentHelper + per-block
  // quantityDroppedWithBonus; 1.8 ids: Fortune 35, Silk Touch 33) ----------
  // Returns [{id, count, damage}] for one broken block. dig/blast/setblock
  // paths call this through dropForBlock, so every break shares the table.
  // `tool` = {held} or null (explosions / commands carry no tool: no fortune,
  // no silk, no shears). Randomness injectable via opts.rand for tests;
  // default Math.random bound per call.
  static tableFor() {
    if (!LocalServer._dropTable) {
      // [blockId]: {item, itemMeta, min, max, bonus:'ore'|'binomial'|'none',
      //             xp:[lo,hi]|null, silk:'self'|null, shears:'self'|null}
      // ore bonus (vanilla quantityDroppedWithBonus for ores): roll
      //   j = rand.nextInt(fortune+2)-1; if j<0 j=0; count *= (j+1)
      // This is the same math as the brief's "1..(fortune+1) average":
      // with fortune 3 the multiplier averages 2.5x (uniform 1/2/3/4).
      // binomial bonus (clay balls etc.): each extra count with p=1/(fortune+1)... 
      // vanilla Block quantityDroppedWithBonus default: 
      //   fortune>0: Math.max(0, rand.nextInt(fortune+2)-1) extra items
      // Applied per base item count. We model base count first (uniform
      // min..max), then the bonus multiplier/extra per the block kind.
      LocalServer._dropTable = {
        // ores with multiplier bonus
        16: { item: 263, min: 1, max: 1, bonus: 'ore', xp: [0, 2], silk: 'self' }, // coal ore
        56: { item: 264, min: 1, max: 1, bonus: 'ore', xp: [3, 7], silk: 'self' }, // diamond ore
        129: { item: 388, min: 1, max: 1, bonus: 'ore', xp: [3, 7], silk: 'self' }, // emerald ore
        153: { item: 406, min: 1, max: 1, bonus: 'ore', xp: [2, 5], silk: 'self' }, // quartz ore
        21: { item: 351, itemMeta: 4, min: 4, max: 8, bonus: 'ore', xp: [2, 5], silk: 'self' }, // lapis ore
        73: { item: 331, min: 4, max: 5, bonus: 'ore', xp: [1, 5], silk: 'self' }, // redstone ore
        74: { item: 331, min: 4, max: 5, bonus: 'ore', xp: [1, 5], silkSelfAs: 73 }, // lit redstone ore; silk drops unlit
        // B5 nether ores / debris (table drives the drops; blocks.json carries the block)
        329: { item: 712, min: 1, max: 1, bonus: 'ore', silk: 'self' }, // ancient debris: scrap, fortune multiplies
        330: { item: 371, min: 2, max: 6, bonus: 'ore', silk: 'self' }, // nether gold ore: 2-6 nuggets, fortune multiplies
        // gravel: 90% gravel / 10% flint, fortune raises flint odds
        // (vanilla: chance = 0.1 * (1 + fortune); handled specially below)
        13: { item: 13, min: 1, max: 1, bonus: 'none' },
        // clay: 4 clay balls, fortune adds 0..fortune extra (binomial-ish vanilla default extra)
        82: { item: 337, min: 4, max: 4, bonus: 'extra' },
        // glowstone: 2-4 dust, fortune extra (vanilla BlockGlowStone uses default with bonus)
        89: { item: 348, min: 2, max: 4, bonus: 'extra' },
        // melon block: 3-7 slices, fortune extra
        103: { item: 360, min: 3, max: 7, bonus: 'extra', silk: 'self' },
        // bookshelf: 3 books (no fortune bonus in vanilla... default helper
        // applies fortune extra to quantityDroppedWithBonus? BlockBookshelf
        // drops 3 books via getItem; fortune does NOT apply. Keep 'none'.)
        47: { item: 340, min: 3, max: 3, bonus: 'none', silk: 'self' },
        // ender chest: silk only, else 8 obsidian (vanilla quirk kept)
        130: { item: 49, min: 8, max: 8, bonus: 'none', silk: 'self130' },
        // stone: silk drops stone, else cobblestone (existing data table)
        1: { item: 4, min: 1, max: 1, bonus: 'none', silk: 'self' },
        // ice: silk only, else nothing (empty data table)
        79: { item: null, min: 0, max: 0, bonus: 'none', silk: 'self' },
        // glass: silk only, else nothing
        20: { item: null, min: 0, max: 0, bonus: 'none', silk: 'self' },
        // leaves: shears -> leaves; silk -> leaves (vanilla silk drops leaves)
        18: { item: 6, min: 0, max: 1, bonus: 'none', shears: 'self', silk: 'leaves' },
        161: { item: 6, min: 0, max: 1, bonus: 'none', shears: 'self', silk: 'leaves' },
        // tall grass: seeds; fortune extra chance (vanilla: extra seeds with fortune)
        31: { item: 295, min: 0, max: 1, bonus: 'extraChance' },
        // vine: shears only (vanilla); silk also drops vine in 1.8? BlockVine silkTouch drops itself.
        106: { item: null, min: 0, max: 0, bonus: 'none', shears: 'self', silk: 'self' },
        // grass block (2): dirt (handled by data table); silk drops grass block
        2: { item: 3, min: 1, max: 1, bonus: 'none', silk: 'self' },
      };
    }
    return LocalServer._dropTable;
  }

  // Compute drops for {...}. randInt(n) -> 0..n-1 like Java nextInt.
  dropsForBlock(id, meta, tool, randInt) {
    const out = [];
    const table = LocalServer.tableFor();
    const fortune = tool ? (this.enchLvlOf(tool, 35) | 0) : 0;
    const silk = tool ? (this.enchLvlOf(tool, 33) | 0) : 0;
    const shears = tool ? (tool.id === 359) : false;
    const r = (n) => (n <= 1 ? 0 : randInt(n));
    const uni = (lo, hi) => lo + r(hi - lo + 1);
    const spec = table[id];
    // --- special: ancient debris bloom comment kept for tests; the 1-in-5
    // explosion lives in dropForBlock above (needs world access).
    if (id === 13) {
      const flintChance = 0.1 * (1 + fortune);
      if (randInt(100000) < flintChance * 100000) return [{ id: 318, count: 1, damage: 0 }];
      return [{ id: 13, count: 1, damage: 0 }];
    }
    // --- shears ---
    if (spec && spec.shears === 'self' && shears) {
      out.push({ id, count: 1, damage: this.dropMeta(id, meta) });
      return out;
    }
    // --- silk touch ---
    if (spec && silk > 0 && spec.silk) {
      if (spec.silk === 'self') { out.push({ id, count: 1, damage: this.dropMeta(id, meta) }); return out; }
      if (spec.silk === 'self130') { out.push({ id: 130, count: 1, damage: 0 }); return out; }
      if (spec.silk === 'leaves') { out.push({ id, count: 1, damage: meta & 3 }); return out; }
    }
    if (silk > 0 && id === 74) { out.push({ id: 73, count: 1, damage: 0 }); return out; }
    // --- data-table ores (iron/gold drop the ore block; fortune n/a) ---
    const def = this.blockDef ? this.blockDef(id) : null;
    // --- table ---
    if (spec) {
      if (spec.item == null) return out; // ice/glass w/o silk: nothing
      let n = uni(spec.min, spec.max);
      if (spec.bonus === 'ore' && fortune > 0) {
        let j = r(fortune + 2) - 1; if (j < 0) j = 0;
        n = n * (j + 1);
      } else if (spec.bonus === 'extra' && fortune > 0) {
        // vanilla default quantityDroppedWithBonus: fortune>0 adds
        // max(0, nextInt(fortune+2)-1) extra items
        let extra = r(fortune + 2) - 1; if (extra > 0) n += extra;
      } else if (spec.bonus === 'extraChance' && fortune > 0) {
        // tall grass seeds: each fortune level adds a 1/(fortune+1)*... 
        // vanilla BlockTallGrass: bonus seeding chance rises with fortune;
        // model: with p = fortune/(fortune+2) drop one extra seed.
        if (randInt(fortune + 2) < fortune) n += 1;
      }
      if (n > 0) out.push({ id: spec.item, count: n, damage: spec.itemMeta || 0 });
      // leaves apple/sapling flavour stays in dropForBlock data path below
      return out;
    }
    // --- generic: data drops (blocks.json) with legacy behaviour ---
    if (def && def.drops && def.drops.length) {
      for (const d of def.drops) {
        const did = typeof d.drop === 'object' ? d.drop.id : d.drop;
        const dmeta = typeof d.drop === 'object' ? (d.drop.metadata || 0) : 0;
        const lo = d.minCount ?? 1, hi = d.maxCount ?? (Number.isInteger(lo) ? lo : 1);
        let n = lo + Math.floor(Math.random() * (hi - lo + 1));
        if (d.chance !== undefined && Math.random() > d.chance) n = 0;
        if (n > 0) out.push({ id: did, count: n, damage: dmeta });
      }
      return out;
    }
    return out; // caller falls back to "drop itself" for empty tables
  }

  // One item lookup for /give and the test api: a number, a vanilla name, a
  // flat mod name (api_gem) or a qualified mod id (api-test:api_gem).
  itemIdByName(name) {
    const raw = String(name == null ? '' : name).trim();
    if (!raw) return -1;
    if (/^-?\d+$/.test(raw)) return parseInt(raw);
    const key = raw.replace(/^minecraft:/, '').toLowerCase();
    const blocks = this.blocks || [];
    for (let i = 0; i < blocks.length; i++) if (blocks[i] && blocks[i].name === key) return i;
    const assets = (this.game && this.game.assets) || (globalThis.game && globalThis.game.assets) || null;
    if (assets && assets.itemsByName) {
      for (const k of [raw, key, key.replace(':', '_'), raw.replace('-', '_')]) {
        const hit = assets.itemsByName.get(k);
        if (hit) return hit.id | 0;
      }
    }
    return -1;
  }

  // Display name for a /give line: a mod item shows its qualified id
  // (api-test:api_gem), everything else its engine name.
  itemLabel(id) {
    const mod = modQualifiedName(id);
    if (mod) return mod;
    const assets = (this.game && this.game.assets) || (globalThis.game && globalThis.game.assets) || null;
    const def = assets && assets.itemsById && assets.itemsById.get(id | 0);
    if (def && def.name) return def.name;
    const b = (this.blocks || [])[id | 0];
    return b ? b.name : String(id);
  }

  // Resolve a 26.3 drop item name to its live item id (block items ride
  // blockId + 2100; plain 26.3 items use their live 6000+ ids).
  itemId263ForDrop(name) {
    const n = bare263(name);
    if (!n) return null;
    // Canonical 26.3 names belong to the direct live item rows (e.g. granite
    // is block item 2443, not legacy stone id 1 with damage 1). Only fall back
    // to the variant-name map when no row carries the exact name.
    for (const it of this.itemsData || []) if (it && bare263(it.name) === n) return it.id | 0;
    try { const id = this.itemIdOf('minecraft:' + n); if (id !== null && id !== undefined) return id | 0; } catch {}
    for (const it of this.itemsData || []) if (it && bare263(it.name) === n) return it.id | 0;
    for (const b of this.blocks || []) if (b && bare263(b.name263 || b.name) === n) return (b.id < 200 ? b.id : b.id + 2100) | 0;
    return null;
  }

  // Evaluate the compact vanilla 26.3 block loot rules stored on each live
  // row `drops` or each legacy row `drops263[name]` (compiled from the
  // official block loot tables). Handles alternatives groups, Silk Touch,
  // shears, Fortune, chances, state guards, neighbor checks and tool tags.
  dropsFor263Row(def, heldTool, randInt, opts = null) {
    const drops = Array.isArray(def.drops) ? def.drops : [];
    const silk = heldTool ? (this.enchLvlOf(heldTool, 33) | 0) : 0;
    const fortune = heldTool ? (this.enchLvlOf(heldTool, 35) | 0) : 0;
    const toolName = heldTool ? bare263((typeof this.itemLabel === 'function' && this.itemLabel(heldTool.id)) || '') : '';
    const toolStackName = heldTool && heldTool.name ? bare263(heldTool.name) : '';
    const toolName263 = heldTool && typeof this.itemBareName263 === 'function' ? this.itemBareName263(heldTool) : '';
    const isShears = !!heldTool && (heldTool.id === 359 || toolName === 'shears' || toolStackName === 'shears');
    const isSilk = silk > 0;
    const ri = typeof randInt === 'function' ? randInt : (n) => Math.floor(Math.random() * n);
    // Direct 3-arg calls (the older full-gameplay tests) carry no block state
    // context: keep state guards, conditional counts and neighbor checks out.
    const hasStateContext = opts !== null && opts !== undefined;
    opts = opts || {};
    let props = {};
    if (hasStateContext) props = statePropsForDrop263(def, opts) || {};
    const coords = (hasStateContext && Number.isFinite(opts.x) && Number.isFinite(opts.y) && Number.isFinite(opts.z)) ? opts : null;
    const originNative = (hasStateContext && opts.native) ? opts.native : null;
    const ruleToolOk = (r) => {
      const wantSilk = !!(r.silk || r.condition === 'silk' || r.condition === 'silk_or_shears');
      const wantShears = !!(r.shears || r.condition === 'shears' || r.condition === 'silk_or_shears');
      if (wantSilk && wantShears) return isSilk || isShears;
      if (wantSilk) return isSilk;
      if (wantShears) return isShears;
      if (r.excludeSilk && isSilk) return false;
      if (r.excludeShears && isShears) return false;
      if (r.excludeSilkShears && (isSilk || isShears)) return false;
      return true;
    };
    const toolTagOk = (tag) => {
      const t = bare263(tag);
      if (!heldTool) return false;
      if (toolName263) {
        // 26.3 item tags (pickaxes, axes, shovels, hoes, swords,
        // cluster_max_harvestables) + the shears tool component
        if (t === 'shears') return ITEMTAGS263.isShears263(toolName263);
        const alias = { pickaxe: 'pickaxes', axe: 'axes', shovel: 'shovels', hoe: 'hoes', sword: 'swords' }[t];
        if (TAGS263.tag263('item', t).length > 0) return TAGS263.hasTag263('item', t, toolName263);
        if (alias) return TAGS263.hasTag263('item', alias, toolName263);
      }
      if (t === 'shears') return isShears;
      const isPick = /_pickaxe$/.test(toolName) || [257, 270, 274, 278, 285].includes(heldTool.id);
      const isAxe = /_axe$/.test(toolName);
      const isShovel = /_shovel$/.test(toolName);
      const isHoe = /_hoe$/.test(toolName);
      const isSword = /_sword$/.test(toolName) || SWORDS.has(heldTool.id);
      if (t === 'cluster_max_harvestables' || t.includes('pickaxe')) return isPick;
      if (t.includes('sword')) return isSword;
      if (t.includes('shovel')) return isShovel;
      if (t.includes('axe')) return isAxe;
      if (t.includes('hoe')) return isHoe;
      return true;
    };
    const neighborAt = (nx, ny, nz) => {
      if (typeof this.stateForDropCheck === 'function') return this.stateForDropCheck(nx, ny, nz, originNative, coords);
      if (typeof this.getBlock !== 'function') return null;
      let cell = 0;
      try { cell = this.getBlock(nx, ny, nz) | 0; } catch { return null; }
      if (!cell) return null;
      let bs = null;
      try { bs = blockStateFor((cell & 0xffff) >>> 4, cell & 15); } catch { bs = null; }
      if (!bs || !bs.name) return null;
      const nm = bare263(bs.name);
      if (!nm || nm === 'air' || nm === 'cave_air' || nm === 'void_air') return null;
      return { name: nm, props: bs.properties || {} };
    };
    const locationCheckOk = (lc) => {
      if (!hasStateContext || !coords || !lc) return true;
      const list = Array.isArray(lc) ? lc : [lc];
      for (const c of list) {
        if (!c) continue;
        const ox = Number.isFinite(Number(c.offsetX)) ? Number(c.offsetX) : 0;
        const oy = Number.isFinite(Number(c.offsetY)) ? Number(c.offsetY) : 0;
        const oz = Number.isFinite(Number(c.offsetZ)) ? Number(c.offsetZ) : 0;
        const nb = neighborAt(coords.x + ox, coords.y + oy, coords.z + oz);
        if (!nb) return false;
        if (c.block && nb.name !== bare263(c.block)) return false;
        if (c.state && !stateMatches263(c.state, nb.props)) return false;
      }
      return true;
    };
    const uniformSample = (u) => {
      let min = Number(u.min); let max = Number(u.max);
      if (!Number.isFinite(min)) min = 0;
      if (!Number.isFinite(max)) max = min;
      if (max <= min) return Math.trunc(min);
      return Math.trunc(min + ri(max - min + 1));
    };
    const binomialSample = (b) => {
      const n = Math.trunc(Number(b.n !== undefined ? b.n : (b.count !== undefined ? b.count : 0)) || 0);
      const p = Number(b.p) || 0;
      let c = 0;
      for (let i = 0; i < n; i++) if (Math.random() < p) c++;
      return c;
    };
    const countSample = (o) => {
      if (o.uniform && typeof o.uniform === 'object') return uniformSample(o.uniform);
      if (o.binomial && typeof o.binomial === 'object') return binomialSample(o.binomial);
      return (o.count !== undefined ? o.count : (o.min !== undefined ? o.min : 1)) | 0;
    };
    const out = [];
    const doneAlt = new Set();
    for (const r of drops) {
      if (!r) continue;
      const alt = r.alt !== undefined && r.alt !== null ? 'a' + r.alt : null;
      if (alt && doneAlt.has(alt)) continue;
      if (!ruleToolOk(r)) continue;
      if (r.toolTag && !toolTagOk(r.toolTag)) continue;
      if (hasStateContext && r.blockState && !stateMatches263(r.blockState, props)) continue;
      if (!locationCheckOk(r.locationCheck)) continue;
      if (r.randomChance !== undefined) {
        const p = Number(r.randomChance);
        if (!(p >= 1 || (p > 0 && ri(1000000) < Math.floor(p * 1000000)))) continue;
      }
      if (r.chance) {
        const arr = Array.isArray(r.chance) ? r.chance : [r.chance];
        const p = Number(arr[Math.min(fortune, arr.length - 1)]);
        if (!(Math.random() < (Number.isFinite(p) ? p : 0))) continue;
      }
      if (r.item === 'dynamic' || r.dynamic) {
        // Decorated pot sherds need block-entity contents; a 3-arg call has
        // no state/coords context, so let the plain alt rule win there.
        if (!hasStateContext) continue;
        if (alt) doneAlt.add(alt);
        continue;
      }
      // The first passing rule of an alternatives group wins even when its
      // sampled count turns out to be zero.
      if (alt) doneAlt.add(alt);
      let count;
      if (r.uniform && typeof r.uniform === 'object') count = uniformSample(r.uniform);
      else if (r.binomial && typeof r.binomial === 'object') count = binomialSample(r.binomial);
      else {
        count = (r.min !== undefined ? r.min : (r.count !== undefined ? r.count : 1)) | 0;
        const max = (r.max !== undefined ? r.max : count) | 0;
        if (max > count) count += ri(max - count + 1);
      }
      if (hasStateContext && Array.isArray(r.setCountIf)) {
        for (const sc of r.setCountIf) {
          if (sc && stateMatches263(sc.state || sc.blockState || sc.match, props)) count = countSample(sc);
        }
      }
      if (hasStateContext && Array.isArray(r.addCountIf)) {
        for (const ac of r.addCountIf) {
          if (ac && stateMatches263(ac.state || ac.blockState || ac.match, props)) count += countSample(ac);
        }
      }
      if (hasStateContext && r.addCount) count += r.addCount | 0;
      // apply_bonus formulas run at level 0 too (no tool, shears, silk): the
      // binomial crop bonus is part of the base harvest, not a Fortune gate.
      if (r.fortune) {
        const fOn = !r.fortuneState || !hasStateContext || stateMatches263(r.fortuneState, props);
        if (fOn) {
          if (r.fortune === 'ore' || r.fortune === 'ore_drops') {
            if (fortune > 0) {
              const j = ri(fortune + 2) - 1;
              count *= Math.max(0, j) + 1;
            }
          } else if (r.fortune === 'bonus' || r.fortune === 'uniform_bonus_count' || r.fortune === 'fortune') {
            const mult = r.fortuneMultiplier !== undefined ? Math.trunc(Number(r.fortuneMultiplier) || 0) : 1;
            count += ri(mult * fortune + 1);
          } else if (r.fortune === 'binomial' || r.fortune === 'binomial_with_bonus_count') {
            const extra = Math.trunc(Number(r.fortuneExtra) || 0);
            const p = Number(r.fortuneProbability) || 0;
            for (let i = 0; i < fortune + extra; i++) if (Math.random() < p) count++;
          }
        }
      }
      if (r.limit) {
        if (r.limit.min !== undefined) count = Math.max(r.limit.min | 0, count);
        if (r.limit.max !== undefined) count = Math.min(r.limit.max | 0, count);
      }
      if (!(count > 0)) continue;
      const iid = this.itemId263ForDrop(r.item);
      if (iid !== null) {
        const nbt = copyNbtForRule263(this, def, r, hasStateContext ? opts : {}, props);
        let damage = (r.meta || 0) | 0;
        if (iid === 425 && nbt && nbt.v && nbt.v.BlockEntityTag && nbt.v.BlockEntityTag.v && nbt.v.BlockEntityTag.v.Base) {
          damage = nbt.v.BlockEntityTag.v.Base.v | 0;
        }
        out.push({ id: iid, count: Math.trunc(count), damage, nbt: nbt || null });
      }
    }
    return out;
  }

  dropForBlock(id, meta, x, y, z, tool = undefined, native = null) {
    // tool: undefined = read the held item (player dig); null = no tool
    // (explosion / command path); object = explicit tool stack.
    // native: optional real 26.3 block info captured before the block was
    // cleared (onDig passes it); when absent and the block is still there in
    // a native chunk, read it now so blast/piston paths use the same rules.
    const put = (iid, count = 1, damage = 0, nbt = null) => {
      if (count <= 0) return;
      this.spawnDrop(x + 0.5, y + 0.5, z + 0.5, { id: iid, count, damage, nbt });
    };
    const heldTool = tool === undefined ? (this.sinv && this.sinv.main ? this.sinv.main[this.game.heldSlot] : null) : tool;
    const randInt = (n) => Math.floor(Math.random() * n);
    if (!native && this.chunks && typeof this.chunkAt === 'function' && typeof this.nativeBlock263At === 'function') {
      try { const live = this.nativeBlock263At(x, y, z); if (live && !live.air) native = live; } catch {}
    }
    const nativeRow = native && !native.air ? native.row : null;
    const effId = nativeRow ? nativeRow.id : id;
    // a mod loot rule owns this block's drops (it may override a vanilla id)
    try {
      const modDrops = modLootDrops(effId, { x, y, z, meta, tool: heldTool });
      if (modDrops) { for (const d of modDrops) put(d.id, d.count, d.damage); return; }
    } catch {}
    // ancient debris bloom (vanilla 1.16+: mining it without Silk Touch has a
    // 1-in-5 chance to explode instead of dropping scrap; Silk Touch is safe)
    if (effId === B.ANCIENT_DEBRIS && tool !== null) {
      const silkT = heldTool ? (this.enchLvlOf(heldTool, 33) | 0) : 0;
      if (!silkT && randInt(5) === 0) {
        this.explode(x + 0.5, y + 0.5, z + 0.5, 3.5);
        return;
      }
    }
    // doTileDrops gates Block.dropBlockAsItem* (the block item + its drop table,
    // and Block.dropXpOnBlockBreak). Container contents that vanilla spawns with
    // spawnAsEntity (flower pot contents, jukebox disc) stay ungated.
    const tileDrops = this.rules.doTileDrops !== false;
    // 26.3 loot route: rich rows use their `drops`; legacy rows (no name263)
    // map (id, meta) — or the captured native block state — to a 26.3 name
    // and use that name's compiled table from `drops263`.
    {
      const row263 = nativeRow && nativeRow.name263 !== undefined ? nativeRow : this.blockDef(effId);
      let view263 = null;
      if (row263 && row263.name263 !== undefined && Array.isArray(row263.drops)) {
        view263 = row263;
      } else if (row263 && row263.drops263 && typeof row263.drops263 === 'object') {
        let nm = '';
        if (native && !native.air && native.name) nm = bare263(native.name);
        if (!nm) {
          try {
            const stt = blockStateFor(effId, (meta | 0) & 15);
            nm = stt && stt.name ? bare263(stt.name) : '';
          } catch { nm = ''; }
        }
        const entry = nm ? row263.drops263[nm] : null;
        view263 = { ...row263, name263: nm, drops: entry && Array.isArray(entry.drops) ? entry.drops : [] };
      }
      if (view263) {
        const n263 = bare263(view263.name263);
        if (tileDrops) {
          const state = typeof this.getBlock === 'function' ? this.getBlock(x, y, z) : 0;
          const props = native && native.props ? native.props : undefined;
          const drops = this.dropsFor263Row(view263, heldTool, randInt, { x, y, z, state, meta, props, native });
          for (const d of drops) put(d.id, d.count, d.damage || 0, d.nbt || null);
        }
        // Block-entity side effects run even when doTileDrops is off: pot
        // plants and jukebox discs are spawnAsEntity drops in vanilla, and
        // stale tile data must always be cleared.
        const key = x + ',' + y + ',' + z;
        if (this.banners && (/_banner$|_wall_banner$/.test(n263))) this.banners.delete(key);
        if (this.shulkers && /(^|_)shulker_box$/.test(n263)) this.shulkers.delete(key);
        if (this.skulls && (/_head$|_skull$/.test(n263))) this.skulls.delete(key);
        if (this.beehives && (n263 === 'beehive' || n263 === 'bee_nest')) this.beehives.delete(key);
        if (this.chestLoot && (n263 === 'barrel' || /_chest$/.test(n263) || n263 === 'decorated_pot')) this.chestLoot.delete(key);
        if (this.decoratedPots && n263 === 'decorated_pot') this.decoratedPots.delete(key);
        if (this.structureBlockEntities) this.structureBlockEntities.delete(key);
        if (n263 === 'flower_pot' || /^potted_/.test(n263)) {
          const t = this.pots && this.pots.get(key);
          if (t) {
            if (n263 === 'flower_pot') put(t.item, 1, t.data | 0);
            this.pots.delete(key);
          }
        }
        if (n263 === 'jukebox') {
          const rec = this.jukes && this.jukes.get(key);
          if (rec !== undefined && rec !== null) {
            put(rec);
            this.jukes.delete(key);
            if (typeof this.send === 'function') this.send({ name: 'world_event', effectId: 1005, location: { x, y, z }, data: 0, global: false });
          }
        }
        if (tileDrops) {
          // Vanilla ore XP (only without Silk Touch).
          const silkOn = heldTool ? (this.enchLvlOf(heldTool, 33) | 0) : 0;
          const xp = {
            coal_ore: [0, 2], deepslate_coal_ore: [0, 2], diamond_ore: [3, 7], deepslate_diamond_ore: [3, 7],
            emerald_ore: [3, 7], deepslate_emerald_ore: [3, 7], lapis_ore: [2, 5], deepslate_lapis_ore: [2, 5],
            redstone_ore: [1, 5], deepslate_redstone_ore: [1, 5], nether_quartz_ore: [2, 5], nether_gold_ore: [0, 1],
            copper_ore: [0, 0], deepslate_copper_ore: [0, 0],
          }[n263];
          if (Array.isArray(xp) && !silkOn && xp[1] > 0 && typeof this.spawnXp === 'function') {
            const a = xp[0] + Math.floor(Math.random() * (xp[1] - xp[0] + 1));
            if (a > 0) this.spawnXp(x + 0.5, y + 0.5, z + 0.5, a);
          }
        }
        return;
      }
    }
    // Native 26.3 double slabs on a legacy row (stone_slab, purpur_slab,
    // prismarine_slab have no rich row): the legacy drop row has no
    // match_block metadata, so double the self drop here.
    if (native && native.props && native.props.type === 'double' && /_slab$/.test(native.name || '')) {
      if (tileDrops) put(effId, 2, this.dropMeta(effId, meta));
      return;
    }
    // banners drop the banner item (425 — block ids 176/177 have no item
    // form) with the base color as damage and patterns in BlockEntityTag;
    // shared by dig/wash/blast/piston-destroy paths
    if (id === B.BAN_STAND || id === B.BAN_WALL) {
      const t = this.banners ? this.banners.get(x + ',' + y + ',' + z) : null;
      const base = t ? (t.base | 0) & 15 : 0;
      if (this.banners) this.banners.delete(x + ',' + y + ',' + z);
      if (tileDrops) this.spawnDrop(x + 0.5, y + 0.5, z + 0.5, bannerItem(base, (t && t.patterns) || []));
      this.markDirty();
      return;
    }
    // shulker boxes drop themselves (color rides the damage) with the
    // contents in BlockEntityTag — never spilled (vanilla
    // BlockShulkerBox); shared by dig/wash/blast/piston-destroy paths
    if (id === B.SHULKER) {
      const k = x + ',' + y + ',' + z;
      const t = this.shulkers ? this.shulkers.get(k) : null;
      if (this.shulkers) this.shulkers.delete(k);
      if (tileDrops) this.spawnDrop(x + 0.5, y + 0.5, z + 0.5, shulkerItem(meta, t ? t.slots : []));
      this.markDirty();
      return;
    }
    // flower pots drop the pot item (390 — block id 140 has no item form)
    // plus the potted plant back (vanilla); shared by dig/wash/blast paths
    if (id === B.POT) {
      if (tileDrops) put(390);
      const t = this.pots && this.pots.get(x + ',' + y + ',' + z);
      if (t) {
        put(t.item, 1, t.data | 0);
        this.pots.delete(x + ',' + y + ',' + z);
      }
      return;
    }
    // jukeboxes drop the box plus the playing disc (vanilla); music stops
    if (id === B.JUKEBOX) {
      if (tileDrops) put(84);
      const rec = this.jukes && this.jukes.get(x + ',' + y + ',' + z);
      if (rec) {
        put(rec);
        this.jukes.delete(x + ',' + y + ',' + z);
        this.send({ name: 'world_event', effectId: 1005, location: { x, y, z }, data: 0, global: false });
      }
      return;
    }
    // anvils drop themselves with the damage level riding the item damage
    // (bits 2-3); shared by dig/wash/blast paths
    if (id === B.ANVIL) {
      if (tileDrops) put(145, 1, (meta >> 2) & 3);
      return;
    }
    // doors: uppers drop nothing, lowers drop the door item (vanilla;
    // battered doors drop nothing only because batter never calls this —
    // it clears both halves via setBlock). Iron keeps no tool gate (vanilla
    // drops iron doors by hand too — the pickaxe gate is post-1.8 efficiency
    // only, not a drop gate); shared by dig/wash/blast paths
    if (DOOR_IDS.has(id)) {
      if (meta & 8) return;
      if (tileDrops) put(DOOR_ITEM[id] ?? 324);
      return;
    }
    // shared drop table (fortune/silk/shears live in dropsForBlock)
    {
      const drops = this.dropsForBlock(id, meta, heldTool, randInt);
      const tableHit = !!LocalServer.tableFor()[id];
      const def2 = this.blockDef(id);
      const hasData = def2 && def2.drops && def2.drops.length;
      if (tableHit || hasData) {
        if (tileDrops) {
          for (const d of drops) {
            // leaves: sapling species rides the leaf meta (vanilla)
            if ((id === B.LEAVES || id === B.LEAVES2) && d.id === 6) {
              put(meta === 1 ? 282 : meta === 2 ? 18 : meta === 3 ? 32 : 6, d.count, d.damage);
              // apple ~1/200 on oak only, suppressed by silk/shears paths
              // (those returned a self-drop above, d.id would be 18/161)
              if (Math.random() < 0.005 && id === B.LEAVES && meta === 0) put(260, 1);
              continue;
            }
            put(d.id, d.count, d.damage);
          }
        }
        // ore XP (silk touch grants none; table carries the range)
        const specXp = LocalServer.tableFor()[id] && LocalServer.tableFor()[id].xp;
        const silkOn = heldTool ? (this.enchLvlOf(heldTool, 33) | 0) : 0;
        // ore XP becomes real orbs that fly to the player (vanilla)
        if (tileDrops && specXp && !silkOn) {
          const xpAmt = specXp[0] + Math.floor(Math.random() * (specXp[1] - specXp[0] + 1));
          if (xpAmt > 0) this.spawnXp(x + 0.5, y + 0.5, z + 0.5, xpAmt);
        }
        else if (tileDrops && !specXp) {
          const xp = { [B.COAL_ORE]: [1, 2], [B.DIAMOND_ORE]: [3, 7], [B.EMERALD_ORE]: [3, 7], [B.LAPIS_ORE]: [2, 5], [B.REDSTONE_ORE]: [1, 5], [B.QUARTZ_ORE]: [2, 5] }[id];
          if (Array.isArray(xp) && !silkOn) { const xa = xp[0] + Math.floor(Math.random() * (xp[1] - xp[0] + 1)); if (xa > 0) this.spawnXp(x + 0.5, y + 0.5, z + 0.5, xa); }
        }
        return;
      }
    }
    // beetroots: mature drops a beet + 0-3 seeds, young drops 1 seed (vanilla)
    if (id === B.BEETROOTS) {
      if (tileDrops) {
        if (meta >= 3) { put(B.BEET, 1); put(B.SEEDS_BEET, 1 + Math.floor(Math.random() * 3)); }
        else put(B.SEEDS_BEET, 1);
      }
      return;
    }
    // blocks with empty drop tables that should drop themselves
    // (post-1.8 blocks ride item ids N + 2100)
    if (tileDrops) put(id >= 200 ? id + 2100 : id, 1, this.dropMeta(id, meta));
  }

  trySpongeAbsorb(sx, sy, sz) {
    // vanilla BlockSponge.absorb exact: BFS through 6-connected faces from
    // the sponge, soaking Material.water (still 9 + flowing 8) up to depth
    // 6 and 65 cells max; any soak turns the sponge wet + 2001 particles
    if (idOf(this.getBlock(sx, sy, sz)) !== 19 || metaOf(this.getBlock(sx, sy, sz)) !== 0) return;
    const q = [[sx, sy, sz, 0]];
    let n = 0;
    while (q.length) {
      const [bx, by, bz, d] = q.shift();
      for (const [ox, oy, oz] of FACE) {
        const nx = bx + ox, ny = by + oy, nz = bz + oz;
        if (ny < -64 || ny > 319) continue;
        const nid = idOf(this.getBlock(nx, ny, nz));
        if (nid === B.WATER || nid === B.WATER_S) {
          this.setBlock(nx, ny, nz, 0);
          n++;
          if (n > 64) break;
          if (d < 6) q.push([nx, ny, nz, d + 1]);
        }
      }
      if (n > 64) break;
    }
    if (n > 0) {
      this.setBlock(sx, sy, sz, st(19, 1));
      this.playSoundEvent263('block.sponge.absorb', sx + 0.5, sy + 0.5, sz + 0.5, 1, 0.9 + Math.random() * 0.1);
    }
  }
  tryPowderHarden(x, y, z) {
    // concrete powder touching still or flowing water becomes concrete,
    // keeping its color (vanilla BlockConcretePowder).
    const s = this.getBlock(x, y, z);
    if (idOf(s) !== B.POWDER) return;
    for (const [ox, oy, oz] of FACE) {
      const nid = idOf(this.getBlock(x + ox, y + oy, z + oz));
      if (nid === B.WATER || nid === B.WATER_S) {
        this.setBlock(x, y, z, st(B.CONCRETE, metaOf(s)));
        return;
      }
    }
  }
  dropMeta(id, meta) {
    if (id === 19) return meta & 1; // wet sponge drops wet (vanilla damageDropped)
    // what damage value the dropped item carries
    if (id === B.ANVIL) return (meta >> 2) & 3; // damage level rides bits 2-3 (vanilla)
    if (id === B.LOG || id === B.LOG2 || id === B.LEAVES || id === B.LEAVES2) return meta & 3;
    if (id === 159 || id === B.WOOL || id === 35) return meta;
        if (id === B.CONCRETE || id === B.POWDER) return meta; // color rides the meta (vanilla damageDropped)
    if (id === B.SHULKER) return meta; // shulker color rides the meta
    if (id === B.SLAB || id === B.SLAB2) return meta & 7;
    return 0;
  }

  onPlace(p) {
    const face = p.face;
    if (this.gameMode === 3) return; // spectators interact with nothing
    // use-item on air (food, buckets-as-use): face 255
    if (face === 255 || p.location.x === -1) {
      this.useHeldItem();
      return;
    }
    const held = this.isCreative() ? (p.item || this.sinv.main[this.game.heldSlot]) : this.sinv.main[this.game.heldSlot];
    const { x, y, z } = p.location;
    // right-click a UI block opens it (unless sneaking with something placeable).
    // Before the held check: vanilla opens chests etc. with an empty hand.
    const clickedId = idOf(this.getBlock(x, y, z));
    const cdef = this.blockDef ? this.blockDef(clickedId) : null;
    const cname = cdef ? (cdef.name263 || cdef.name) : '';
    if (!this.sneaking && (clickedId === B.CHEST || clickedId === B.TRAPPED || clickedId === B.ENDER || clickedId === B.CRAFTING || clickedId === B.FURNACE || clickedId === B.FURNACE_LIT || clickedId === B.BLAST_FURNACE || clickedId === B.BLAST_FURNACE_LIT || clickedId === B.SMOKER || clickedId === B.SMOKER_LIT || clickedId === B.HOPPER || clickedId === B.DISPENSER || clickedId === B.DROPPER || clickedId === B.BREWING || clickedId === B.BEACON || clickedId === B.ANVIL || clickedId === B.ENCHANT || cname === 'stonecutter' || cname === 'smithing_table' || cname === 'barrel' || /(^|_)shulker_box$/.test(cname) || /(^|_)copper_chest$/.test(cname) || this.nativeCampfireInfo(x, y, z))) {
      if (this.interactBlock(x, y, z)) return;
    }
    // command blocks: creative right-click refreshes the editor cache
    // (client opens its own screen); survival can't program them
    if (!this.sneaking && clickedId === B.CMDB && this.isCreative()) {
      this.sendCmdb(x, y, z);
      return;
    }
    // switches/diodes: plain right-click uses them (vanilla); sneaking places against them
    if (!this.sneaking && (clickedId === B.LEVER || isButtonId(clickedId) ||
      clickedId === B.COMPARATOR || clickedId === B.COMPARATOR_ON || clickedId === B.NOTEBLOCK)) {
      if (this.interactBlock(x, y, z)) return;
    }
    // doors: plain right-click toggles wood (vanilla); sneaking with a
    // placeable block steps aside for placement; iron is redstone-only
    if (DOOR_IDS.has(clickedId)) {
      if (clickedId === B.DOOR_IRON) return; // click consumed, nothing happens
      let aside = false;
      if (this.sneaking && held) {
        try { const b = this.itemToBlock(held.id); aside = b !== null && b !== -1; } catch { aside = false; }
      }
      if (!aside) { this.doorToggle(x, y, z); return; }
      // else fall through: place against the door
    }
    // trapdoors/gates: plain right-click toggles (vanilla); sneaking with a
    // placeable block steps aside for placement; iron trapdoor is redstone-only
    if (TRAP_IDS.has(clickedId) || GATE_IDS.has(clickedId)) {
      if (clickedId === B.TRAPDOOR_IRON) return; // click consumed, nothing happens
      let aside = false;
      if (this.sneaking && held) {
        try { const b = this.itemToBlock(held.id); aside = b !== null && b !== -1; } catch { aside = false; }
      }
      if (!aside) {
        if (TRAP_IDS.has(clickedId)) { this.trapToggle(x, y, z); return; }
        this.gateToggle(x, y, z); return;
      }
      // else fall through: place against the trapdoor/gate
    }
    // beds: plain right-click sleeps (vanilla); sneaking places against them
    if (!this.sneaking && isBedId(idOf(this.getBlock(x, y, z)))) {
      this.trySleep(x, y, z);
      return;
    }
    // dragon eggs: plain right-click teleports (vanilla); sneaking places against it
    if (!this.sneaking && idOf(this.getBlock(x, y, z)) === 122) {
      this.teleportEgg(x, y, z);
      return;
    }
    // cake: plain right-click eats a slice (vanilla); sneaking places against it
    if (!this.sneaking && idOf(this.getBlock(x, y, z)) === B.CAKE) {
      if (this.interactBlock(x, y, z)) return;
    }
    // flower pots: plain right-click with a plant pots it (vanilla); sneaking places against it
    if (!this.sneaking && idOf(this.getBlock(x, y, z)) === B.POT) {
      if (this.potPlant(x, y, z, held)) return;
    }
    // jukeboxes: plain right-click inserts/ejects the disc (vanilla); sneaking places against it
    if (!this.sneaking && idOf(this.getBlock(x, y, z)) === B.JUKEBOX) {
      if (this.jukeboxUse(x, y, z, held)) return;
    }
    // 26.3 leads/shears on fence knots (item 3)
    if (held && isShears263(held) && fenceKnotAt263(this, x, y, z)) { cutLeash263(this, { kind: 'knot', x, y, z }, held); return; }
    if (held && isLead263(held) && useLeadOnFence263(this, x, y, z, held)) return;
    // rods cast/reel anywhere (vanilla); sneaking still casts (no placement)
    if (held && held.id === 346) { this.useHeldItem(); return; }
    // carrot stick boosts the ridden pig anywhere (vanilla); sneaking still boosts
    if (held && held.id === 398 && this.ridingPig >= 0) { this.useHeldItem(); return; }
    // real 26.3 boats and chest boats (22 items) place onto/above water
    if (held && boatInfoForStack(held)) {
      const o0 = FACE[face] || [0, 1, 0];
      if (placeBoat263(this, x + o0[0], y + o0[1], z + o0[2], held)) return;
      return;
    }
    // real 26.3 minecarts (6 items) place onto rails
    if (held && cartInfoForStack(held)) {
      const o0 = FACE[face] || [0, 1, 0];
      if (placeCart263(this, x + o0[0], y + o0[1], z + o0[2], held)) return;
      return;
    }
    // firework rockets (401; keep legacy 402 alias): used on a block face,
    // launch from the face-adjacent cell (vanilla ItemFirework; air-use does nothing)
    if (held && (held.id === 401 || held.id === 402)) {
      const o1 = FACE[face] || [0, 1, 0];
      this.launchRocket(x + o1[0] + 0.5, y + o1[1] + 0.5, z + o1[2] + 0.5, held, null);
      if (!this.isCreative()) { held.count--; if (held.count <= 0) this.sinv.main[this.game.heldSlot] = null; this.syncInventory(); }
      return;
    }
    // item frames and glow item frames (real 26.3 kinds) hang on side faces
    if (held && frameInfoForStack(held)) {
      if (face >= 2 && face <= 5) placeFrame263(this, x, y, z, face, held);
      return;
    }
    // paintings (real 26.3 painting item) hang on side faces
    if (held && isPaintingStack(held)) {
      if (face >= 2 && face <= 5) placePainting263(this, x, y, z, face, held);
      return;
    }
    // armor stands (416) plant on the top face of a solid block (vanilla ItemArmorStand)
    if (held && held.id === 416) {
      if (face === 1) this.placeStand(x, y, z, face, held);
      return;
    }
    // spawn eggs: base egg 383 (damage = legacy mob type) and the named 26.3
    // egg item rows both resolve through legacyTypeForEggItem (vanilla;
    // creative never consumes, survival eats one egg per use)
    let eggType = held ? legacyTypeForEggItem(held.id, held.damage || 0) : 0;
    // Keep the old base-egg behaviour for legacy metadata ids that have no
    // named 26.3 egg (for example 53 giant): damage > 0 used to spawn directly.
    if (!eggType && held && held.id === 383 && (held.damage | 0) > 0) eggType = held.damage | 0;
    if (held && this.mobs && eggType > 0) {
      const o0 = FACE[face] || [0, 1, 0];
      this.mobs.spawnByType(eggType, x + o0[0] + 0.5, y + o0[1], z + o0[2] + 0.5);
      if (!this.isCreative()) { held.count--; if (held.count <= 0) this.sinv.main[this.game.heldSlot] = null; this.syncInventory(); }
      return;
    }
    if (!held && !this.isCreative()) return;
    // cauldron first (vanilla): buckets/bottles target the cauldron itself,
    // not the air above it — generic useBucket would pour/collect there instead
    if (clickedId === B.CAULDRON && held && (held.id === 325 || held.id === 326 || held.id === 374 || held.id === 373)) {
      const lvl0 = metaOf(this.getBlock(x, y, z));
      if (held.id === 326) {
        this.setBlock(x, y, z, st(B.CAULDRON, 3), { noGravity: true });
        if (!this.isCreative()) { held.id = 325; this.syncInventory(); }
        else if (p.item) { p.item.id = 325; }
        this.playSoundEvent263('item.bucket.empty', x + 0.5, y + 0.5, z + 0.5, 1, 1);
        return;
      }
      if (held.id === 325) {
        if (lvl0 > 0) {
          this.setBlock(x, y, z, st(B.CAULDRON, 0), { noGravity: true });
          if (!this.isCreative()) { held.id = 326; this.syncInventory(); }
          else if (p.item) { p.item.id = 326; }
          this.playSoundEvent263('item.bucket.fill', x + 0.5, y + 0.5, z + 0.5, 1, 1);
        }
        return;
      }
      if (held.id === 374) {
        if (lvl0 > 0) {
          this.setBlock(x, y, z, st(B.CAULDRON, lvl0 - 1), { noGravity: true });
          if (this.isCreative()) {
            if (p.item && p.item.id === 374) { p.item.id = 373; p.item.damage = 0; }
            if (held.count === 1) { held.id = 373; held.damage = 0; }
            else this.addToPlayer({ id: 373, count: 1, damage: 0, nbt: null });
          } else if (held.count === 1) { held.id = 373; held.damage = 0; }
          else { held.count--; this.addToPlayer({ id: 373, count: 1, damage: 0, nbt: null }); }
          this.playSoundEvent263('item.bottle.fill', x + 0.5, y + 0.5, z + 0.5, 1, 1);
          this.syncInventory();
        }
        return;
      }
      if (held.id === 373 && (held.damage || 0) === 0) {
        if (lvl0 < 3) {
          this.setBlock(x, y, z, st(B.CAULDRON, lvl0 + 1), { noGravity: true });
          if (!this.isCreative()) {
            if (held.count === 1) { held.id = 374; held.damage = 0; }
            else { held.count--; this.addToPlayer({ id: 374, count: 1, damage: 0, nbt: null }); }
          } else if (p.item && p.item.id === 373) { p.item.id = 374; p.item.damage = 0; }
          this.playSoundEvent263('item.bottle.empty', x + 0.5, y + 0.5, z + 0.5, 1, 1);
          this.syncInventory();
        }
        return;
      }
    }
    // buckets: fill from / pour to the world
    if (held && (held.id === 325 || held.id === 326 || held.id === 327)) {
      if (this.useBucket(held, p)) return;
      return;
    }
    // glass bottle: fill from still water (vanilla 1.8) or cauldron level>0
    if (held && held.id === 374 && clickedId === B.WATER_S) {
      if (this.isCreative()) {
        if (held.count === 1) { held.id = 373; held.damage = 0; }
        else this.addToPlayer({ id: 373, count: 1, damage: 0, nbt: null });
      } else if (held.count === 1) { held.id = 373; held.damage = 0; }
      else { held.count--; this.addToPlayer({ id: 373, count: 1, damage: 0, nbt: null }); }
      this.playSoundEvent263('item.bottle.fill', x + 0.5, y + 0.5, z + 0.5, 1, 1);
      this.syncInventory();
      return;
    }
    if (held && held.id === 374 && clickedId === B.CAULDRON) {
      const lvl = metaOf(this.getBlock(x, y, z));
      if (lvl > 0) {
        this.setBlock(x, y, z, st(B.CAULDRON, lvl - 1), { noGravity: true });
        // bottle filled from a cauldron (vanilla stat)
        try { this.stat('stat.cauldronUsed'); } catch {}
        if (this.isCreative()) {
          if (held.count === 1) { held.id = 373; held.damage = 0; }
          else this.addToPlayer({ id: 373, count: 1, damage: 0, nbt: null });
        } else if (held.count === 1) { held.id = 373; held.damage = 0; }
        else { held.count--; this.addToPlayer({ id: 373, count: 1, damage: 0, nbt: null }); }
        this.playSoundEvent263('item.bottle.fill', x + 0.5, y + 0.5, z + 0.5, 1, 1);
        this.syncInventory();
        return;
      }
    }
    // water bottle into cauldron (level<3 -> level+1, bottle back to glass)
    if (held && held.id === 373 && (held.damage || 0) === 0 && clickedId === B.CAULDRON) {
      const lvl = metaOf(this.getBlock(x, y, z));
      if (lvl < 3) {
        this.setBlock(x, y, z, st(B.CAULDRON, lvl + 1), { noGravity: true });
        // water bottle emptied into a cauldron (vanilla stat)
        try { this.stat('stat.cauldronFilled'); } catch {}
        if (!this.isCreative()) {
          if (held.count === 1) { held.id = 374; held.damage = 0; }
          else { held.count--; this.addToPlayer({ id: 374, count: 1, damage: 0, nbt: null }); }
        }
        this.playSoundEvent263('item.bottle.empty', x + 0.5, y + 0.5, z + 0.5, 1, 1);
        this.syncInventory();
        return;
      }
    }
    // buckets vs cauldron: water bucket fills to 3, empty bucket takes from any level>0
    if (held && held.id === 326 && clickedId === B.CAULDRON) {
      this.setBlock(x, y, z, st(B.CAULDRON, 3), { noGravity: true });
      // water bucket fills the cauldron (vanilla stat)
      try { this.stat('stat.cauldronFilled'); } catch {}
      if (!this.isCreative()) { held.id = 325; this.syncInventory(); }
      this.playSoundEvent263('item.bucket.empty', x + 0.5, y + 0.5, z + 0.5, 1, 1);
      return;
    }
    if (held && held.id === 325 && clickedId === B.CAULDRON) {
      const lvl = metaOf(this.getBlock(x, y, z));
      if (lvl > 0) {
        this.setBlock(x, y, z, st(B.CAULDRON, 0), { noGravity: true });
        // empty bucket drains the cauldron (vanilla stat)
        try { this.stat('stat.cauldronUsed'); } catch {}
        if (!this.isCreative()) { held.id = 326; this.syncInventory(); }
        this.playSoundEvent263('item.bucket.fill', x + 0.5, y + 0.5, z + 0.5, 1, 1);
        return;
      }
    }
    // flint&steel: TNT ignites; elsewhere it lights fire on the face cell
    if (held && held.id === 259 && clickedId === B.TNT) {
      this.igniteTNT(x, y, z);
      this.playSoundEvent263('item.flintandsteel.use', x + 0.5, y + 0.5, z + 0.5, 1, 1);
      try { this.stat('stat.useItem.259'); } catch {}
      if (!this.isCreative()) {
        held.damage = (held.damage || 0) + 1;
        if (held.damage >= (this.maxDura.get(259) || 65)) this.sinv.main[this.game.heldSlot] = null;
        this.syncInventory();
      }
      return;
    }
    if (held && held.id === 259) {
      const o = FACE[face] || [0, 1, 0];
      if (clickedId === B.OBSIDIAN && this.lightNetherPortal(x, y, z)) {
        try { this.stat('stat.useItem.259'); } catch {}
        if (!this.isCreative()) {
          held.damage = (held.damage || 0) + 1;
          if (held.damage >= (this.maxDura.get(259) || 65)) this.sinv.main[this.game.heldSlot] = null;
          this.syncInventory();
        }
        return;
      }
      if (this.placeFire(x + o[0], y + o[1], z + o[2])) {
        this.playSoundEvent263('item.flintandsteel.use', x + 0.5, y + 0.5, z + 0.5, 1, 1);
        try { this.stat('stat.useItem.259'); } catch {}
        if (!this.isCreative()) {
          held.damage = (held.damage || 0) + 1;
          if (held.damage >= (this.maxDura.get(259) || 65)) this.sinv.main[this.game.heldSlot] = null;
          this.syncInventory();
        }
      }
      return;
    }
    // fire charge (385): flint&steel shape, but consumed (vanilla single-use)
    if (held && held.id === 385 && clickedId === B.TNT) {
      this.igniteTNT(x, y, z);
      this.playSoundEvent263('item.firecharge.use', x + 0.5, y + 0.5, z + 0.5, 1, 1);
      try { this.stat('stat.useItem.385'); } catch {}
      if (!this.isCreative()) {
        held.count--;
        if (held.count <= 0) this.sinv.main[this.game.heldSlot] = null;
        this.syncInventory();
      }
      return;
    }
    // fire charge (385): TNT first, obsidian frame lights the portal, else ignite adjacent air
    if (held && held.id === 385) {
      const o = FACE[face] || [0, 1, 0];
      if (clickedId === B.OBSIDIAN && this.lightNetherPortal(x, y, z)) {
        try { this.stat('stat.useItem.385'); } catch {}
        if (!this.isCreative()) {
          held.count--;
          if (held.count <= 0) this.sinv.main[this.game.heldSlot] = null;
          this.syncInventory();
        }
        return;
      }
      if (this.placeFire(x + o[0], y + o[1], z + o[2])) {
        this.playSoundEvent263('item.firecharge.use', x + 0.5, y + 0.5, z + 0.5, 1, 1);
        try { this.stat('stat.useItem.385'); } catch {}
        if (!this.isCreative()) {
          held.count--;
          if (held.count <= 0) this.sinv.main[this.game.heldSlot] = null;
          this.syncInventory();
        }
      }
      return;
    }
    // planting rules (vanilla soil) + bonemeal + cocoa. Runs before the
    // generic placement path so crops can only land on their soil.
    if (held && held.id === 351 && (held.damage || 0) === 15) {
      const adv = { 59: 7, 141: 7, 142: 7, 104: 7, 105: 7, 115: 3, 127: 2 }[clickedId];
      if (adv !== undefined) {
        const cs = this.getBlock(x, y, z);
        const nm = Math.min(adv, metaOf(cs) + 2 + Math.floor(Math.random() * 4));
        this.setBlock(x, y, z, st(clickedId, nm));
        this.playSoundEvent263('item.bone_meal.use', x + 0.5, y + 0.5, z + 0.5, 1, 1);
        try { this.stat('stat.useItem.351'); } catch {}
        if (!this.isCreative()) { held.count--; if (held.count <= 0) this.sinv.main[this.game.heldSlot] = null; this.syncInventory(); }
        return;
      }
      if (clickedId === B.SAPLING) { // bonemeal: ready-bit, or grow now if ready
        const cs = this.getBlock(x, y, z);
        if (metaOf(cs) & 8) this.growTree(x, y, z);
        else this.setBlock(x, y, z, st(B.SAPLING, (metaOf(cs) & 7) | 8));
        this.playSoundEvent263('item.bone_meal.use', x + 0.5, y + 0.5, z + 0.5, 1, 1);
        try { this.stat('stat.useItem.351'); } catch {}
        if (!this.isCreative()) { held.count--; if (held.count <= 0) this.sinv.main[this.game.heldSlot] = null; this.syncInventory(); }
        return;
      }
      if (clickedId === B.KELP) { // bonemeal grows the kelp tip one block (vanilla)
        this.kelpGrowStep(x, y, z);
        this.playSoundEvent263('item.bone_meal.use', x + 0.5, y + 0.5, z + 0.5, 1, 1);
        try { this.stat('stat.useItem.351'); } catch {}
        if (!this.isCreative()) { held.count--; if (held.count <= 0) this.sinv.main[this.game.heldSlot] = null; this.syncInventory(); }
        return;
      }
    }
    // eye of ender into an end portal frame: socket it, then complete
    // the 5x5-minus-corners ring (positions only; facing ignored) with
    // live end portal when all 12 eyes sit
    if (held && held.id === 381 && clickedId === B.FRAME) {
      const cs = this.getBlock(x, y, z);
      if (!(metaOf(cs) & 4)) {
        this.setBlock(x, y, z, st(B.FRAME, metaOf(cs) | 4));
        if (!this.isCreative()) { held.count--; if (held.count <= 0) this.sinv.main[this.game.heldSlot] = null; this.syncInventory(); }
      }
      this.detectEndPortal(x, y, z);
      return;
    }
    if (held && held.id === 351 && (held.damage || 0) === 3 && face >= 2 &&
      (clickedId === B.LOG || clickedId === B.LOG2)) {
      const o = FACE[face];
      if (idOf(this.getBlock(x + o[0], y + o[1], z + o[2])) === 0) {
        this.setBlock(x + o[0], y + o[1], z + o[2], st(B.COCOA, face));
        this.playSoundEvent263('item.crop.plant', x + o[0] + 0.5, y + o[1] + 0.5, z + o[2] + 0.5, 1, 0.8 + Math.random() * 0.4);
      }
      return;
    }
    if (held && held.id !== 295 && held.id !== B.SEEDS_BEET) { // seeds have their own special-case below
      const pb = this.itemToBlock(held.id);
      const o = FACE[face] || [0, 1, 0];
      const gx = x + o[0], gy = y + o[1], gz = z + o[2];
      if (pb === B.WHEAT || pb === B.CARROT || pb === B.POTATO || pb === B.STEM_P || pb === B.STEM_M) {
        if (idOf(this.getBlock(gx, gy - 1, gz)) !== B.FARMLAND) return;
      } else if (pb === B.NETHERWART) {
        if (idOf(this.getBlock(gx, gy - 1, gz)) !== B.SOULSAND) return;
      } else if (pb === B.SAPLING) {
        const g = idOf(this.getBlock(gx, gy - 1, gz));
        if (g !== 2 && g !== 3) return;
      } else if (pb === B.REEDS) {
        const g = idOf(this.getBlock(gx, gy - 1, gz));
        if (!(g === 2 || g === 3 || g === 12 || g === B.REEDS)) return;
        let wet = false;
        for (const [dx, , dz] of FACE) {
          const w = idOf(this.getBlock(gx + dx, gy - 1, gz + dz));
          if (w === B.WATER || w === B.WATER_S) { wet = true; break; }
        }
        if (!wet) return;
      } else if (pb === B.CACTUS) {
        const g = idOf(this.getBlock(gx, gy - 1, gz));
        if (g !== 12 && g !== B.CACTUS) return;
        for (const [dx, , dz] of FACE)
          if (dx || dz) { if (this.isOpaqueCube(gx + dx, gy, gz + dz)) return; }
      }
    }
    // hoe: till grass/dirt into farmland
    if (held && [290, 291, 292, 293, 294].includes(held.id)) {
      if ((clickedId === B.GRASS || clickedId === B.DIRT) && idOf(this.getBlock(x, y + 1, z)) === 0 && face === 1) {
        this.setBlock(x, y, z, st(B.FARMLAND, 0));
        this.playSoundEvent263('item.hoe.till', x + 0.5, y + 0.5, z + 0.5, 1, 0.8 + Math.random() * 0.4);
        if (!this.isCreative()) { held.damage = (held.damage || 0) + 1; this.syncInventory(); }
        return;
      }
    }
    // seeds onto farmland (wheat seeds + beetroot seeds)
    if (held && (held.id === 295 || held.id === B.SEEDS_BEET)) {
      if (clickedId === B.FARMLAND && idOf(this.getBlock(x, y + 1, z)) === 0) {
        this.setBlock(x, y + 1, z, st(held.id === 295 ? B.WHEAT : B.BEETROOTS, 0));
        this.playSoundEvent263('item.crop.plant', x + 0.5, y + 1.5, z + 0.5, 1, 0.8 + Math.random() * 0.4);
        if (!this.isCreative()) { held.count--; if (held.count <= 0) this.sinv.main[this.game.heldSlot] = null; this.syncInventory(); }
        return;
      }
    }
    const o = FACE[face] || [0, 1, 0];
    const tx = x + o[0], ty = y + o[1], tz = z + o[2];
    const target = idOf(this.getBlock(tx, ty, tz));
    const targetDef = this.blockDef(target);
    const replaceable = target === 0 || targetDef.replaceable || target === B.WATER || target === B.WATER_S || target === 10 || target === B.LAVA_S || target === B.SNOW;
    if (!replaceable) return;
    // Nothing in hand: block_place places nothing (vanilla). This check is not
    // inside the survival branch: in creative an empty hand fell through to
    // placeState(held.id) and crashed the integrated server on a null item.
    if (!held) return;
    if (!this.isCreative()) {
      if (Math.abs(tx + 0.5 - this.pos.x) + Math.abs(ty - this.pos.y) + Math.abs(tz + 0.5 - this.pos.z) > 12) return;
    }
    // adventure: blocks place only onto a named CanPlaceOn block (authoritative;
    // placeState has side effects, so this runs before it)
    if (this.gameMode === 2 && held && !ADVENTURE_FREE_USE.has(held.id) &&
        !this.advCan(held, 'CanPlaceOn', idOf(this.getBlock(x, y, z)))) return;
    // Native 26.3 placement: doors write both halves as real 26.3 states; a
    // matching single slab merges into the double state in place (consuming
    // one item). Legacy worlds keep the legacy placeDoor/placeState path.
    if (this.isNativeChunkAt(tx, tz)) {
      const bid = this.itemToBlock(held.id);
      if (bid !== null && bid !== -1) {
        const bdef = this.blockDef(bid);
        let doorName = bdef && bdef.name263 ? bare263(bdef.name263) : '';
        if (!doorName && (DOOR_BLOCK[held.id] !== undefined || /_door$/.test((bdef && bdef.name) || ''))) {
          const s0 = blockStateFor(bid, 0);
          doorName = s0 ? bare263(s0.name) : '';
        }
        if (/_door$/.test(doorName) && !/_trapdoor$/.test(doorName)) {
          this.placeDoor263(tx, ty, tz, face, held, bdef, held.id);
          return;
        }
        const slabName = bdef && bdef.name263 ? bare263(bdef.name263) : '';
        if (/_slab$/.test(slabName)) {
          let mergeAt = null;
          if (face === 1) {
            const below = this.nativeBlock263At(tx, ty - 1, tz);
            if (below && !below.air && below.name === slabName && below.props.type === 'bottom') mergeAt = [tx, ty - 1, tz];
          } else if (face === 0) {
            const above = this.nativeBlock263At(tx, ty + 1, tz);
            if (above && !above.air && above.name === slabName && above.props.type === 'top') mergeAt = [tx, ty + 1, tz];
          }
          if (mergeAt) {
            try {
              const dbl = stateWith263(slabName, { type: 'double', waterlogged: false });
              this.setBlockState263(mergeAt[0], mergeAt[1], mergeAt[2], dbl, bid);
              if (!this.isCreative()) {
                held.count--;
                if (held.count <= 0) this.sinv.main[this.game.heldSlot] = null;
                this.syncInventory();
              }
              try { this.stat('stat.useItem.' + held.id); } catch {}
              this.blockSoundAt263('place', mergeAt[0], mergeAt[1], mergeAt[2], bid, 0, { pitch: 0.9 });
            } catch {}
            return;
          }
        }
      }
    }
    const placed = this.placeState(held.id, held.damage || 0, face, p, tx, ty, tz);
    if (placed === null) {
      // special interactions (hoe till, bucket, seeds on farmland handled inside)
      return;
    }
    // don't place inside the player
    if (this.collidesPlayer(tx, ty, tz, placed)) {
      this.send({ name: 'block_change', location: { x: tx, y: ty, z: tz }, state: this.getBlock(tx, ty, tz) });
      return;
    }
    this.setBlock(tx, ty, tz, placed);
    // The modding API's block:place event. Fired here, after the block is in
    // the world and not from setBlock, so a mod can read and rewrite the state
    // it just placed and no mod write can start a second event.
    try { emitModEvent('block:place', { x: tx, y: ty, z: tz, state: this.getBlock(tx, ty, tz) }); } catch {}
    this.blockSoundAt263('place', tx, ty, tz, placed >> 4, placed & 15, { pitch: 0.9 });
    if (held && [295, 361, 362, 391, 392, B.SEEDS_BEET].includes(held.id)) {
      this.playSoundEvent263('item.crop.plant', tx + 0.5, ty + 0.5, tz + 0.5, 1, 0.8 + Math.random() * 0.4);
    } else if (held && held.id === 372) {
      this.playSoundEvent263('item.nether_wart.plant', tx + 0.5, ty + 0.5, tz + 0.5, 1, 0.8 + Math.random() * 0.4);
    }
    // placing a block counts as using the held item (vanilla)
    try { if (held) this.stat('stat.useItem.' + held.id); } catch {}
    // skulls: track kind for render + ritual (block state can't hold it)
    if ((placed >> 4) === B.SKULL || (placed >> 4) === 88) {
      if ((placed >> 4) === B.SKULL) {
        const kind = (held && (held.damage | 0)) || 0;
        if (!this.skulls) this.skulls = new Map();
        this.skulls.set(tx + ',' + ty + ',' + tz, kind);
        this.send({ name: 'tile_entity_data', location: { x: tx, y: ty, z: tz }, action: 4, nbtData: { t: 10, v: { SkullType: { t: 1, v: kind }, Rot: { t: 1, v: placed & 15 } } } });
        this.markDirty();
      }
      this.witherRitual(tx, ty, tz);
    }
    // banners: base color rides the item damage, patterns ride BlockEntityTag
    if ((placed >> 4) === B.BAN_STAND || (placed >> 4) === B.BAN_WALL) {
      const pats = held ? bannerPatternsOf(held) : [];
      this.banners.set(tx + ',' + ty + ',' + tz, {
        base: held ? bannerBaseOf(held) : 0,
        patterns: pats.map((p) => ({ Color: p.Color & 15, Pattern: String(p.Pattern) })),
      });
      this.sendBanner(tx, ty, tz);
      this.markDirty();
    }
    // shulkers: contents ride the held item's BlockEntityTag (vanilla
    // ItemShulkerBox); the setBlock above already created the entry
    if ((placed >> 4) === B.SHULKER) {
      if (!this.shulkers) this.shulkers = new Map();
      let slots = held ? shulkerSlotsOf(held) : null;
      if (!slots || slots.length !== 27) slots = new Array(27).fill(null);
      this.shulkers.set(tx + ',' + ty + ',' + tz, { slots });
      this.markDirty();
    }
    // New 26.3 block rows: keep the same block-entity data on placement so
    // copy_components/copy_state can put it back on the dropped item.
    const placedRow263 = this.blockDef(placed >> 4);
    const placedName263 = placedRow263 && placedRow263.name263 ? bare263(placedRow263.name263) : '';
    if (placedName263) {
      const key = tx + ',' + ty + ',' + tz;
      if (/_skull$|_head$/.test(placedName263)) {
        if (!this.skulls) this.skulls = new Map();
        const kind = skullKindFromName(placedName263);
        this.skulls.set(key, kind);
        this.send({ name: 'tile_entity_data', location: { x: tx, y: ty, z: tz }, action: 4, nbtData: { t: 10, v: { SkullType: { t: 1, v: kind }, Rot: { t: 1, v: placed & 15 } } } });
        this.markDirty();
      }
      if (/_banner$|_wall_banner$/.test(placedName263)) {
        if (!this.banners) this.banners = new Map();
        const pats = held ? bannerPatternsOf(held) : [];
        this.banners.set(key, {
          base: bannerColorFromName(placedName263),
          patterns: pats.map((p) => ({ Color: p.Color & 15, Pattern: String(p.Pattern) })),
        });
        this.sendBanner(tx, ty, tz);
        this.markDirty();
      }
      if (/_shulker_box$/.test(placedName263)) {
        if (!this.shulkers) this.shulkers = new Map();
        let slots = held ? shulkerSlotsOf(held) : null;
        if (!slots || slots.length !== 27) slots = new Array(27).fill(null);
        this.shulkers.set(key, { slots });
        this.markDirty();
      }
      if (placedName263 === 'beehive' || placedName263 === 'bee_nest') {
        if (!this.beehives) this.beehives = new Map();
        if (!this.beehives.has(key)) this.beehives.set(key, { bees: [] });
      }
      if (placedName263 === 'decorated_pot') {
        if (!this.decoratedPots) this.decoratedPots = new Map();
        this.decoratedPots.set(key, { decorations: potDecorationsFromItem263(held) });
        this.sendDecoratedPot(tx, ty, tz);
        this.markDirty();
      }
    }
    if (!this.isCreative()) {
      held.count--;
      if (held.count <= 0) this.sinv.main[this.game.heldSlot] = null;
      this.syncInventory();
    }
  }

  collidesPlayer(x, y, z, state) {
    const def = this.blockDef(state >> 4);
    if (def.boundingBox === 'empty') return false;
    const px0 = this.pos.x - 0.3, px1 = this.pos.x + 0.3;
    const py0 = this.pos.y, py1 = this.pos.y + 1.8;
    const pz0 = this.pos.z - 0.3, pz1 = this.pos.z + 0.3;
    return x + 1 > px0 && x < px1 && y + 1 > py0 && y < py1 && z + 1 > pz0 && z < pz1;
  }

  // ---- wither ritual (soul-sand T + 3 wither skulls, either orientation) ----
  witherRitual(x, y, z) {
    if (!this.mobs) return;
    for (const alongX of [true, false]) {
      for (let cy = y - 2; cy <= y + 1; cy++) {
        for (let cx = x - 2; cx <= x + 2; cx++) {
          for (let cz = z - 2; cz <= z + 2; cz++) {
            const o = alongX ? 1 : 0, q = alongX ? 0 : 1;
            const row = [[cx - o, cy, cz - q], [cx, cy, cz], [cx + o, cy, cz + q]];
            if (!row.every(([rx, ry, rz]) => (this.getBlock(rx, ry, rz) >> 4) === 88)) continue;
            if ((this.getBlock(cx, cy - 1, cz) >> 4) !== 88) continue;
            const tops = row.map(([rx, ry, rz]) => [rx, ry + 1, rz]);
            if (!tops.every(([rx, ry, rz]) => (this.getBlock(rx, ry, rz) >> 4) === B.SKULL &&
              ((this.skulls || new Map()).get(rx + ',' + ry + ',' + rz) | 0) === 1)) continue;
            // match: consume the 7 blocks (no drops, vanilla), spawn armored
            for (const [rx, ry, rz] of [...row, [cx, cy - 1, cz], ...tops]) {
              if (this.skulls) this.skulls.delete(rx + ',' + ry + ',' + rz);
              this.setBlock(rx, ry, rz, 0, { noGravity: true });
            }
            this.spawnWither(cx + 0.5, cy, cz + 0.5);
            return;
          }
        }
      }
    }
  }

  spawnWither(x, y, z) {
    // player-built: 11s growing armor (invulnerable), then birth explosion
    const m = this.mobs.spawn(64, x, y, z);
    m.armorT = 220;
    sendMobMeta263(this, m, { force: true });
    // The Beginning (vanilla: spawn the Wither)
    try { this.achUnlock('spawnWither'); } catch {}
    return m;
  }

  // ---- golem ritual (iron T + pumpkin head, either orientation) ----
  golemRitual(x, y, z) {
    if (!this.mobs) return;
    for (const alongX of [true, false]) {
      for (let cy = y - 3; cy <= y + 1; cy++) {
        for (let cx = x - 2; cx <= x + 2; cx++) {
          for (let cz = z - 2; cz <= z + 2; cz++) {
            const o = alongX ? 1 : 0, q = alongX ? 0 : 1;
            const body = [[cx, cy, cz], [cx, cy + 1, cz], [cx - o, cy + 1, cz - q], [cx + o, cy + 1, cz + q]];
            if (!body.every(([rx, ry, rz]) => (this.getBlock(rx, ry, rz) >> 4) === B.IRON_BLOCK)) continue;
            if ((this.getBlock(cx, cy + 2, cz) >> 4) !== B.PUMPKIN) continue;
            // match: consume the 5 blocks (no drops, vanilla), spawn guard
            for (const [rx, ry, rz] of [...body, [cx, cy + 2, cz]]) this.setBlock(rx, ry, rz, 0, { noGravity: true });
            const m = this.mobs.spawn(99, cx + 0.5, cy, cz + 0.5);
            return m;
          }
        }
      }
    }
  }

  // ---- snowman ritual (2 snow + pumpkin head, either orientation) ----
  snowRitual(x, y, z) {
    if (!this.mobs) return;
    for (let cy = y - 3; cy <= y + 1; cy++) {
      for (let cx = x - 2; cx <= x + 2; cx++) {
        for (let cz = z - 2; cz <= z + 2; cz++) {
          const body = [[cx, cy, cz], [cx, cy + 1, cz]];
          if (!body.every(([rx, ry, rz]) => (this.getBlock(rx, ry, rz) >> 4) === B.SNOW_BLOCK)) continue;
          if ((this.getBlock(cx, cy + 2, cz) >> 4) !== B.PUMPKIN) continue;
          // match: consume the 3 blocks (no drops, vanilla), spawn guard
          for (const [rx, ry, rz] of [...body, [cx, cy + 2, cz]]) this.setBlock(rx, ry, rz, 0, { noGravity: true });
          return this.mobs.spawn(97, cx + 0.5, cy, cz + 0.5);
        }
      }
    }
  }

  sendSkulls() {
    // reboot: replay skull tile entities near streamed chunks (render kind)
    if (!this.skulls) return;
    for (const [k, kind] of this.skulls) {
      const [x, y, z] = k.split(',').map(Number);
      const s = this.getBlock(x, y, z);
      if ((s >> 4) !== B.SKULL) { this.skulls.delete(k); continue; }
      this.send({ name: 'tile_entity_data', location: { x, y, z }, action: 4, nbtData: { t: 10, v: { SkullType: { t: 1, v: kind }, Rot: { t: 1, v: s & 15 } } } });
    }
  }

  // ---- command blocks (impulse only, 1.8 vanilla; tile registry + edge
  // trigger + @ selectors + execution; editor is client-side, the save
  // packet MC|AdvCdm lands below) -------------------------------------------
  sendCmdb(x, y, z) {
    // tile_entity_data action 2 feeds the client's editor cache (game.js
    // commandBlocks map): Command + TrackOutput + LastOutput (JSON chat)
    if (!this.cmdb) return;
    const t = this.cmdb.get(x + ',' + y + ',' + z);
    if (!t) return;
    if (idOf(this.getBlock(x, y, z)) !== B.CMDB) { this.cmdb.delete(x + ',' + y + ',' + z); return; }
    this.send({ name: 'tile_entity_data', location: { x, y, z }, action: 2, nbtData: { t: 10, v: { Command: { t: 8, v: String(t.cmd || '') }, TrackOutput: { t: 1, v: t.track === false ? 0 : 1 }, LastOutput: { t: 8, v: JSON.stringify({ text: String(t.out || '') }) }, SuccessCount: { t: 4, v: (t.ok | 0) || 0 } } } });
  }
  sendCmdbChunk(cx, cz) {
    // pre-populate the editor cache on stream (before any right-click)
    if (!this.cmdb) return;
    for (const k of this.cmdb.keys()) {
      const [x, y, z] = k.split(',').map(Number);
      if (Math.floor(x / 16) !== cx || Math.floor(z / 16) !== cz) continue;
      this.sendCmdb(x, y, z);
    }
  }
  cmdbTick() {
    // edge-triggered impulse (vanilla): rising power edge arms a 2-tick
    // countdown, then the command runs once (sustained power stays silent)
    if (!this.cmdb || !this.cmdb.size) return;
    for (const [k, t] of [...this.cmdb]) {
      const [x, y, z] = k.split(',').map(Number);
      if (!this.chunkLoaded(x, z)) continue; // unstreamed: state unknown, hold
      if (idOf(this.getBlock(x, y, z)) !== B.CMDB) {
        // RS-6: grace for entry-streaming races (the E2n wipe: delete fired
        // before the block diff arrived, then materialize recreated the tile
        // EMPTY, losing Command/SuccessCount). 30 ticks to come back.
        t.gone = (t.gone | 0) + 1;
        if ((t.gone | 0) > 30) this.cmdb.delete(k);
        continue;
      }
      t.gone = 0;
      const pow = this.poweredAt(x, y, z);
      if (pow && !t.pow) { if ((t.cd | 0) <= 0) t.cd = 2; }
      t.pow = pow;
      if ((t.cd | 0) > 0) {
        t.cd = (t.cd | 0) - 1;
        if ((t.cd | 0) <= 0) { try { this.cmdbExec(x, y, z, null); } catch {} }
      }
    }
  }
  cmdbParseSel(arg) {
    // "@p[r=5,name=!Bob,score_Kills_min=1]" -> {kind, f}; bare names are not selectors
    try {
      if (!arg || arg.charAt(0) !== '@' || arg.length < 2) return null;
      const kind = arg.charAt(1).toLowerCase();
      if ('pare'.indexOf(kind) < 0) return null;
      const f = {};
      const m = /\[([^\]]*)\]/.exec(arg);
      if (m) for (const kv of m[1].split(',')) {
        const eq = kv.indexOf('=');
        if (eq < 0) continue;
        const rawK = kv.slice(0, eq).trim(), v = kv.slice(eq + 1).trim();
        const kk = rawK.toLowerCase();
        if (kk === 'x' || kk === 'y' || kk === 'z' || kk === 'r' || kk === 'rm' || kk === 'c' || kk === 'dx' || kk === 'dy' || kk === 'dz' || kk === 'l' || kk === 'lm' || kk === 'rx' || kk === 'rxm' || kk === 'rmx' || kk === 'ry' || kk === 'rym' || kk === 'rmy') {
          const n = parseFloat(v);
          if (!isFinite(n)) continue;
          if (kk === 'rmx') f.rxm = n; else if (kk === 'rmy') f.rym = n; else f[kk] = n;
        }
        else if (kk === 'type' || kk === 'name' || kk === 'm' || kk === 'team') f[kk] = v;
        else if (kk.indexOf('score_') === 0) {
          const n = parseInt(v);
          if (!isFinite(n)) continue;
          if (kk.slice(-4) === '_min') {
            const obj = rawK.slice(6, -4);
            if (!obj) continue;
            if (!f.scoreMin) f.scoreMin = {};
            f.scoreMin[obj] = n;
          } else {
            const obj = rawK.slice(6);
            if (!obj) continue;
            if (!f.scoreMax) f.scoreMax = {};
            f.scoreMax[obj] = n;
          }
        }
      }
      return { kind, f };
    } catch { return null; }
  }
  cmdbNormYaw(a) {
    // vanilla yaw gate range is -180..180
    try { return ((((Number(a) + 180) % 360) + 360) % 360) - 180; } catch { return 0; }
  }
  cmdbPlayerTeam(name) {
    try {
      if (!this.score || !this.score.teams) return null;
      for (const [tn, t] of this.score.teams) if (t.players && t.players.has(name)) return tn;
      return null;
    } catch { return null; }
  }
  cmdbScoreOf(obj, player) {
    try {
      if (!this.score || !this.score.scores) return undefined;
      const m = this.score.scores.get(obj);
      if (!m) {
        // objective names are case-sensitive in vanilla, but SP authors mix
        // case — fall back to a case-insensitive lookup before failing
        const lo = String(obj).toLowerCase();
        for (const [k, mm] of this.score.scores) if (String(k).toLowerCase() === lo) return mm.get(player);
        return undefined;
      }
      return m.get(player);
    } catch { return undefined; }
  }
  cmdbYawOk(yaw, f) {
    // ry = max yaw, rym = min yaw (wrap-aware); rx/rxm gate pitch
    try {
      const y = this.cmdbNormYaw(yaw);
      if (isFinite(f.ry) || isFinite(f.rym)) {
        const mn = isFinite(f.rym) ? this.cmdbNormYaw(f.rym) : null;
        const mx = isFinite(f.ry) ? this.cmdbNormYaw(f.ry) : null;
        if (mn !== null && mx !== null) {
          if (mn <= mx) { if (y < mn || y > mx) return false; }
          else if (y < mn && y > mx) return false;
        } else if (mx !== null && y > mx) return false;
        else if (mn !== null && y < mn) return false;
      }
      return true;
    } catch { return true; }
  }
  cmdbPlayerMatches(f, sx, sy, sz) {
    // all 1.8 @p/@a/@r gates for the single SP player
    try {
      f = f || {};
      const cx = isFinite(f.x) ? f.x : sx, cy = isFinite(f.y) ? f.y : sy, cz = isFinite(f.z) ? f.z : sz;
      const px = this.pos.x, py = this.pos.y, pz = this.pos.z;
      const d2 = (px - cx) * (px - cx) + (py - cy) * (py - cy) + (pz - cz) * (pz - cz);
      if (isFinite(f.r) && d2 > f.r * f.r) return false;
      if (isFinite(f.rm) && d2 < f.rm * f.rm) return false;
      if (isFinite(f.dx)) { const a = Math.min(cx, cx + f.dx), b = Math.max(cx, cx + f.dx); if (px < a || px > b) return false; }
      if (isFinite(f.dy)) { const a = Math.min(cy, cy + f.dy), b = Math.max(cy, cy + f.dy); if (py < a || py > b) return false; }
      if (isFinite(f.dz)) { const a = Math.min(cz, cz + f.dz), b = Math.max(cz, cz + f.dz); if (pz < a || pz > b) return false; }
      if (isFinite(f.l) && this.xpLevel > f.l) return false;
      if (isFinite(f.lm) && this.xpLevel < f.lm) return false;
      if (f.m !== undefined) {
        const s = String(f.m).trim();
        const neg = s.charAt(0) === '!';
        const v = parseInt(neg ? s.slice(1) : s);
        if (!isFinite(v)) return false;
        if (neg ? this.gameMode === v : this.gameMode !== v) return false;
      }
      if (isFinite(f.rx) && this.pos.pitch > f.rx) return false;
      if (isFinite(f.rxm) && this.pos.pitch < f.rxm) return false;
      if (!this.cmdbYawOk(this.pos.yaw, f)) return false;
      if (f.team !== undefined) {
        const s = String(f.team);
        const neg = s.charAt(0) === '!';
        const want = neg ? s.slice(1) : s;
        const mine = this.cmdbPlayerTeam(String(this.game.username || 'Player'));
        if (!neg) { if ((want === '' ? mine !== null : mine !== want)) return false; }
        else if (mine === want) return false;
      }
      if (f.type !== undefined) {
        const raw = String(f.type);
        const neg = raw.charAt(0) === '!';
        const t = (neg ? raw.slice(1) : raw).toLowerCase().replace(/^minecraft:/, '').replace(/[\s_]+/g, '');
        const isPlayer = t === 'player' || t === 'minecraftplayer';
        const isNum = /^\d+$/.test(t);
        if (!neg && !isPlayer && !isNum) {
          // positive non-player type never matches the player; numeric ids
          // never equal the player either (1.8: type=<id> is an entity kind)
          return false;
        }
        if (neg && isPlayer) return false;
      }
      if (f.name !== undefined) {
        const raw = String(f.name);
        const me = String(this.game.username || 'Player').toLowerCase();
        if (raw.charAt(0) === '!') { if (me === raw.slice(1).toLowerCase()) return false; }
        else if (me !== raw.toLowerCase()) return false;
      }
      if (f.scoreMin) for (const k of Object.keys(f.scoreMin)) {
        const v = this.cmdbScoreOf(k, String(this.game.username || 'Player'));
        if (v === undefined || v < f.scoreMin[k]) return false;
      }
      if (f.scoreMax) for (const k of Object.keys(f.scoreMax)) {
        const v = this.cmdbScoreOf(k, String(this.game.username || 'Player'));
        if (v === undefined || v > f.scoreMax[k]) return false;
      }
      return true;
    } catch { return false; }
  }
  cmdbQuery(sel, sx, sy, sz) {
    // @e filter over live sim mobs (+ the player, since vanilla @e includes players)
    const out = [];
    try {
      const f = (sel && sel.f) || {};
      const cx = isFinite(f.x) ? f.x : sx, cy = isFinite(f.y) ? f.y : sy, cz = isFinite(f.z) ? f.z : sz;
      const r2max = isFinite(f.r) ? f.r * f.r : Infinity, r2min = isFinite(f.rm) ? f.rm * f.rm : 0;
      const rawT = f.type !== undefined ? String(f.type) : null;
      const tNeg = rawT !== null && rawT.charAt(0) === '!';
      const wantType = rawT !== null ? (tNeg ? rawT.slice(1) : rawT).toLowerCase().replace(/^minecraft:/, '').replace(/[\s_]+/g, '') : null;
      const rawN = f.name !== undefined ? String(f.name) : null;
      const nNeg = rawN !== null && rawN.charAt(0) === '!';
      const wantName = rawN !== null ? (nNeg ? rawN.slice(1) : rawN) : null;
      const MOBNAME = { creeper: 50, skeleton: 51, spider: 52, zombie: 54, slime: 55, ghast: 56, pigzombie: 57, zombiepigman: 57, enderman: 58, cavespider: 59, silverfish: 60, blaze: 61, magmacube: 62, witch: 66, endermite: 67, guardian: 68, bat: 65, snowman: 97, snowgolem: 97, enderdragon: 63, witherboss: 64, pig: 90, sheep: 91, cow: 92, chicken: 93, squid: 94, wolf: 95, mooshroom: 96, mushroomcow: 96, ocelot: 98, horse: 100, rabbit: 101, villager: 120, irongolem: 99, iron_golem: 99 };
      const cands = [];
      const hasLevel = isFinite(f.l) || isFinite(f.lm), hasMode = f.m !== undefined;
      const hasScore = (f.scoreMin && Object.keys(f.scoreMin).length) || (f.scoreMax && Object.keys(f.scoreMax).length);
      const boxX = isFinite(f.dx), boxY = isFinite(f.dy), boxZ = isFinite(f.dz);
      const bx0 = boxX ? Math.min(cx, cx + f.dx) : null, bx1 = boxX ? Math.max(cx, cx + f.dx) : null;
      const by0 = boxY ? Math.min(cy, cy + f.dy) : null, by1 = boxY ? Math.max(cy, cy + f.dy) : null;
      const bz0 = boxZ ? Math.min(cz, cz + f.dz) : null, bz1 = boxZ ? Math.max(cz, cz + f.dz) : null;
      if (this.mobs) for (const m of this.mobs.list.values()) {
        const d2 = (m.x - cx) * (m.x - cx) + (m.y - cy) * (m.y - cy) + (m.z - cz) * (m.z - cz);
        if (d2 > r2max || d2 < r2min) continue;
        if (boxX && (m.x < bx0 || m.x > bx1)) continue;
        if (boxY && (m.y < by0 || m.y > by1)) continue;
        if (boxZ && (m.z < bz0 || m.z > bz1)) continue;
        if (hasLevel || hasMode || hasScore) continue; // mobs carry no levels/modes/scores in 1.8
        if (wantType) {
          const num = /^\d+$/.test(wantType) ? parseInt(wantType) : (MOBNAME[wantType] || null);
          const isPlayerT = wantType === 'player' || wantType === 'minecraftplayer';
          if (!tNeg) {
            if (isPlayerT) continue;
            if (m.type !== num) continue;
          } else {
            if (isPlayerT) { /* mob is not the player: passes */ }
            else if (m.type === num) continue;
          }
        }
        if (wantName) {
          // sim mobs carry no custom names: positive never matches, negated passes
          if (!nNeg) continue;
        }
        if (f.team !== undefined) {
          const s = String(f.team), neg = s.charAt(0) === '!';
          const want = neg ? s.slice(1) : s;
          if (!neg && want !== '') continue; // mobs are teamless
          if (neg && want === '') continue;
        }
        if (isFinite(f.rx) && 0 > f.rx) continue;
        if (isFinite(f.rxm) && 0 < f.rxm) continue;
        if (!this.cmdbYawOk(m.yaw || 0, f)) continue;
        cands.push({ d2, m });
      }
      // the player matches bare @e and type=Player/name= (vanilla @e includes players)
      let playerOk = true;
      if (wantType) {
        const isPlayerT = wantType === 'player' || wantType === 'minecraftplayer';
        const num = /^\d+$/.test(wantType) ? parseInt(wantType) : null;
        if (!tNeg) playerOk = isPlayerT;
        else playerOk = !isPlayerT;
        void num;
      }
      if (playerOk && wantName) {
        const me = String(this.game.username || 'Player').toLowerCase();
        playerOk = nNeg ? me !== wantName.toLowerCase() : me === wantName.toLowerCase();
      }
      if (playerOk) playerOk = this.cmdbPlayerMatches(f, sx, sy, sz);
      else if (wantType || wantName) playerOk = false;
      if (playerOk) {
        const d2 = (this.pos.x - cx) * (this.pos.x - cx) + (this.pos.y - cy) * (this.pos.y - cy) + (this.pos.z - cz) * (this.pos.z - cz);
        if (d2 <= r2max && d2 >= r2min) cands.push({ d2, player: true });
      }
      cands.sort((a, b) => a.d2 - b.d2);
      let list = cands;
      if (isFinite(f.c) && (f.c | 0) !== 0) {
        const n = Math.abs(f.c | 0);
        list = (f.c | 0) < 0 ? cands.slice(-n).reverse() : cands.slice(0, n);
      }
      for (const c of list) out.push(c);
    } catch {}
    return out;
  }
  cmdbPlayerTarget(sel, sx, sy, sz) {
    // @p/@a/@r resolve to the single player (SP); honors every 1.8 gate
    try {
      const f = (sel && sel.f) || {};
      if (!this.cmdbPlayerMatches(f, sx, sy, sz)) return null;
      return String(this.game.username || 'Player');
    } catch { return null; }
  }
  cmdbNameOf(h) {
    try {
      if (h.player) return String(this.game.username || 'Player');
      const REV = { 50: 'Creeper', 51: 'Skeleton', 52: 'Spider', 54: 'Zombie', 55: 'Slime', 56: 'Ghast', 57: 'Zombie Pigman', 58: 'Enderman', 59: 'Cave Spider', 60: 'Silverfish', 61: 'Blaze', 62: 'Magma Cube', 63: 'Ender Dragon', 64: 'Wither', 65: 'Bat', 66: 'Witch', 67: 'Endermite', 68: 'Guardian', 90: 'Pig', 91: 'Sheep', 92: 'Cow', 93: 'Chicken', 94: 'Squid', 95: 'Wolf', 96: 'Mooshroom', 97: 'Snow Golem', 98: 'Ocelot', 99: 'Iron Golem', 100: 'Horse', 101: 'Rabbit', 120: 'Villager' };
      const m = h.m;
      if (m && (m.customName || m.name)) return String(m.customName || m.name);
      if (m && REV[m.type]) return REV[m.type];
      return 'Entity';
    } catch { return 'Entity'; }
  }
  cmdbResolveSelectors(text, sx, sy, sz) {
    // /say + /me resolve @-tokens to matched names (vanilla)
    try {
      return String(text).replace(/@[pare](\[[^\]]*\])?/g, (tok) => {
        try {
          const sel = this.cmdbParseSel(tok);
          if (!sel) return tok;
          if (sel.kind === 'e') {
            const hits = this.cmdbQuery(sel, sx, sy, sz);
            if (!hits.length) return '';
            return hits.map((h) => this.cmdbNameOf(h)).join(', ');
          }
          const t = this.cmdbPlayerTarget(sel, sx, sy, sz);
          return t || '';
        } catch { return tok; }
      });
    } catch { return text; }
  }
  cmdbShift(args, sx, sy, sz, say) {
    // player-taking commands (1.8 syntax REQUIRES the player): accept a
    // leading @-selector or the player's name and shift it off
    try {
      if (!args.length) return args;
      const a0 = String(args[0] || '');
      const nm = String(this.game.username || 'Player').toLowerCase();
      const sel = this.cmdbParseSel(a0);
      if (sel) {
        if (sel.kind === 'e') { say('§cThat command targets players, not @e here — use @p/@a/@r.'); return null; }
        if (!this.cmdbPlayerTarget(sel, sx, sy, sz)) { say('§cNo player matched.'); return null; }
        return args.slice(1);
      }
      if (a0.toLowerCase() === nm) return args.slice(1);
      return args;
    } catch { return args; }
  }
  cmdbExec(x, y, z, cartId) {
    // run one tile/minecart command with the sender at the block/cart center.
    // Output chats (audible) AND lands in tile.out/LastOutput.
    let cmd = '';
    let tile = null;
    try {
      x |= 0; y |= 0; z |= 0;
      if (cartId != null) {
        const cart = this.carts && this.carts.get(cartId);
        if (!cart) return false;
        cmd = String(cart.cmd || '');
        x = Math.floor(cart.x); y = Math.floor(cart.y); z = Math.floor(cart.z);
      } else {
        tile = this.cmdb && this.cmdb.get(x + ',' + y + ',' + z);
        if (!tile) return false;
        if (idOf(this.getBlock(x, y, z)) !== B.CMDB) { this.cmdb.delete(x + ',' + y + ',' + z); return false; }
        cmd = String(tile.cmd || '');
      }
      cmd = cmd.trim().replace(/^\//, '');
      if (!cmd) return false;
      const sp = cmd.split(/\s+/);
      const name = (sp[0] || '').toLowerCase();
      let args = sp.slice(1);
      const sx = x + 0.5, sy = y + 0.5, sz = z + 0.5;
      const say = (t) => { try { this.chat(String(t)); } catch {} };
      // capture early (before the anchor): selector/shift rejections land
      // in LastOutput too, like vanilla
      let last = '';
      const origChat = this.chat.bind(this);
      this.chat = (t) => { try { last = String(t).replace(/§./g, ''); } catch {} return origChat(t); };
      // entity-selector special forms (kill/testfor @e — chat commands can't express these)
      const sel0 = args.length ? this.cmdbParseSel(String(args[0])) : null;
      if (name === 'kill' && sel0 && sel0.kind === 'e') {
        const hits = this.cmdbQuery(sel0, sx, sy, sz);
        let n = 0;
        for (const h of hits) {
          try {
            if (h.player) { this.hurtCd = 0; this.damage(1000, 'void'); n++; }
            else if (h.m) { this.mobs.kill(h.m.id, 0, 0); n++; }
          } catch {}
        }
        say(n ? '§eKilled ' + n + '.' : '§cNo entities matched.');
        if (tile) { tile.out = n ? 'Killed ' + n + '.' : 'No entities matched.'; tile.ok = n | 0; this.sendCmdb(x, y, z); }
        this.markDirty();
        try { delete this.chat; } catch {}
        return true;
      }
      if (name === 'testfor' && sel0 && sel0.kind === 'e') {
        const hits = this.cmdbQuery(sel0, sx, sy, sz);
        say(hits.length ? '§eFound ' + hits.length + ' entit' + (hits.length === 1 ? 'y.' : 'ies.') : '§cNo entities matched.');
        if (tile) { tile.out = hits.length ? 'Found ' + hits.length : 'No entities matched.'; tile.ok = hits.length | 0; this.sendCmdb(x, y, z); }
        this.markDirty();
        try { delete this.chat; } catch {}
        return true;
      }
      // player-argument commands accept a leading selector/name (vanilla shape)
      if (name === 'give' || name === 'clear' || name === 'xp' || name === 'effect' || name === 'enchant') {
        args = this.cmdbShift(args, sx, sy, sz, say);
        if (!args) { if (tile) { tile.out = last; tile.ok = 0; this.sendCmdb(x, y, z); } this.markDirty(); try { delete this.chat; } catch {} return false; }
      } else if (name === 'tp' && args.length && (this.cmdbParseSel(String(args[0])) || String(args[0]).toLowerCase() === String(this.game.username || 'Player').toLowerCase())) {
        const sel = this.cmdbParseSel(String(args[0]));
        if (sel && sel.kind === 'e') {
          // /tp @e[...] <x> <y> <z> moves every match (vanilla); ~ resolves at the sender
          const rest = args.slice(1);
          if (!rest.length) { say('§eUsage: /tp <x> <y> <z>'); if (tile) { tile.out = last; tile.ok = 0; this.sendCmdb(x, y, z); } this.markDirty(); try { delete this.chat; } catch {} return false; }
          const hits = this.cmdbQuery(sel, sx, sy, sz);
          if (!hits.length) { say('§cNo entities matched.'); if (tile) { tile.out = 'No entities matched.'; tile.ok = 0; this.sendCmdb(x, y, z); } this.markDirty(); try { delete this.chat; } catch {} return true; }
          const ox0 = this.pos.x, oy0 = this.pos.y, oz0 = this.pos.z;
          this.pos.x = sx; this.pos.y = sy; this.pos.z = sz;
          let tx, ty, tz;
          try {
            if (rest.some((s) => String(s).startsWith('~'))) [tx, ty, tz] = rest.length === 2 ? this.cmdPos(rest[0], '~', rest[1]) : this.cmdPos(rest[0], rest[1], rest[2]);
            else { const nums = rest.map(Number); [tx, ty, tz] = nums.length === 2 ? [nums[0], this.pos.y, nums[1]] : nums; }
          } catch { tx = NaN; }
          this.pos.x = ox0; this.pos.y = oy0; this.pos.z = oz0;
          if (![tx, ty, tz].every(isFinite)) { say('§e/tp <x> <y> <z>'); if (tile) { tile.out = last; tile.ok = 0; this.sendCmdb(x, y, z); } this.markDirty(); try { delete this.chat; } catch {} return false; }
          let n = 0;
          for (const h of hits) {
            try {
              if (h.player) { this.pos.x = tx + 0.5; this.pos.z = tz + 0.5; this.pos.y = ty; this.game.handlePacket({ name: 'position', x: this.pos.x, y: this.pos.y, z: this.pos.z, yaw: this.pos.yaw, pitch: this.pos.pitch, flags: 0 }); n++; }
              else if (h.m) { h.m.x = tx + 0.5; h.m.y = ty; h.m.z = tz + 0.5; this.send({ name: 'entity_teleport', entityId: h.m.id, x: h.m.x, y: h.m.y, z: h.m.z, yaw: h.m.yaw || 0, pitch: 0, onGround: h.m.onGround }); n++; }
            } catch {}
          }
          say(n ? '§eTeleported ' + n + ' entit' + (n === 1 ? 'y.' : 'ies.') : '§cNo entities matched.');
          if (tile) { tile.out = n ? 'Teleported ' + n : 'No entities matched.'; tile.ok = n | 0; this.sendCmdb(x, y, z); }
          this.markDirty();
          try { delete this.chat; } catch {}
          return true;
        }
        if (sel && !this.cmdbPlayerTarget(sel, sx, sy, sz)) { say('§cNo player matched.'); if (tile) { tile.out = last; tile.ok = 0; this.sendCmdb(x, y, z); } this.markDirty(); try { delete this.chat; } catch {} return false; }
        args = args.slice(1);
        if (!args.length) { say('§eUsage: /tp <x> <y> <z>'); if (tile) { tile.out = last; tile.ok = 0; this.sendCmdb(x, y, z); } this.markDirty(); try { delete this.chat; } catch {} return false; }
      }
      // run with the sender as the position anchor (~ coords) and the cheat
      // gate lifted (blocks are their own authority, like vanilla)
      const ox = this.pos.x, oy = this.pos.y, oz = this.pos.z;
      const oc = this.allowCheats;
      this.allowCheats = true;
      this.pos.x = sx; this.pos.y = sy; this.pos.z = sz;
      try {
        try { this.onCommand(name + (args.length ? ' ' + args.join(' ') : '')); } catch { say('§cCommand failed'); }
      } finally {
        try { delete this.chat; } catch {}
        this.allowCheats = oc;
        // restore the anchor ONLY if the command left the player on it: an
        // intentional teleport must survive (vanilla), while ~ resolution
        // needed the anchor
        try { if (this.pos.x === sx && this.pos.y === sy && this.pos.z === sz) { this.pos.x = ox; this.pos.y = oy; this.pos.z = oz; } } catch {}
      }
      void origChat;
      if (tile) { tile.out = last; tile.ok = (last && !last.startsWith('No ') && !last.startsWith('Usage') && !last.startsWith('/') && last !== 'Command failed') ? 1 : 0; this.sendCmdb(x, y, z); }
      if (cartId != null) {
        const cart = this.carts && this.carts.get(cartId);
        if (cart) { cart.cmdOut = last; syncCartMeta263(this, cart); }
      }
      this.markDirty();
      return true;
    } catch { return false; }
  }

  // item id -> placed block state (null = handled as special interaction)
  placeState(itemId, damage, face, p, tx, ty, tz) {
    // doors & beds are 2-block: implement simply
    if (DOOR_BLOCK[itemId] !== undefined) return this.placeDoor(tx, ty, tz, face, itemId);
    if (itemId === 355 || (itemId >= 2336 && itemId <= 2351)) return this.placeBed(tx, ty, tz, itemId === 355 ? B.BED : itemId - 2100);
    const blockForItem = this.itemToBlock(itemId);
    if (blockForItem === null) { this.useHeldItem(); return null; }
    if (blockForItem === -1) return null; // non-placeable, no use action
    const id = blockForItem;
    // 26.3 decorated pot: facing = the player's horizontal direction (real
    // DecoratedPotBlock.getStateForPlacement), waterlogged in water. The
    // legacy cell round-trips through blockState263FromCell to the real state.
    {
      const potRow = this.blockDef(id);
      const potName = potRow && potRow.name263 ? bare263(potRow.name263) : '';
      if (potName === 'decorated_pot') {
        // DecoratedPotBlock.getStateForPlacement: HORIZONTAL_FACING =
        // context.getHorizontalDirection() = the player's look direction
        // (yaw 0 south, 90 west, 180 north, 270 east).
        const a = ((this.pos.yaw % 360) + 360) % 360;
        const facing = (a >= 45 && a < 135) ? 'west' : (a >= 135 && a < 225) ? 'north' : (a >= 225 && a < 315) ? 'east' : 'south';
        const hereId = idOf(this.getBlock(tx, ty, tz));
        const waterlogged = hereId === B.WATER || hereId === B.WATER_S;
        let cell = null;
        try {
          const state = stateWith263('decorated_pot', { cracked: 'false', facing, waterlogged: waterlogged ? 'true' : 'false' });
          cell = cellFromState263(state);
        } catch { cell = null; }
        if (cell !== null && cell !== undefined) return cell;
      }
    }
    // 26.3 slabs: pick the exact bottom/top row meta for the clicked face or
    // cursor height (blockState263FromCell maps this cell back to the state).
    {
      const slabRow = this.blockDef(id);
      const slabName = slabRow && slabRow.name263 ? bare263(slabRow.name263) : '';
      if (/_slab$/.test(slabName)) {
        const top = face === 0 || (face !== 1 && p && (p.cy ?? 0) > 8);
        const cell = this.cellForSlab263(id, top ? 'top' : 'bottom', slabName);
        if (cell !== null) return cell;
      }
    }
    // A converted Fabric block: its blockstate says how it turns, and the
    // converter registered one model variant per meta value. The player's
    // look direction (or the clicked face) picks the meta, so a machine faces
    // the player and a pillar stands up.
    const modPlacement = modPlacementOf(id);
    if (modPlacement) {
      // yawFace4: 2 north, 3 south, 4 west, 5 east. A converted blockstate is
      // ordered north, east, south, west, so meta = 0..3 in that order.
      const f = this.yawFace4();
      const facing = { 2: 0, 5: 1, 3: 2, 4: 3 }[f] ?? 0;
      if (modPlacement === 'facing') return st(id, facing);
      if (modPlacement === 'axis') return st(id, face === 0 || face === 1 ? 1 : (f === 4 || f === 5 ? 0 : 2));
      if (modPlacement === 'half' || modPlacement === 'both') return st(id, face === 1 ? 1 : 0);
    }
    // B3a: glazed terracotta faces the placer (vanilla BlockGlazedTerracotta:
    // front toward the player, same convention as the furnace case below)
    if (id >= B.GLAZED0 && id <= B.GLAZED1) return st(id, this.yawFace4());
    // B4b: coral fans need a solid floor (vanilla BlockCoralFan);
    // B4e: side faces make wall fans (vanilla BlockCoralWallFan) hung
    // on the clicked wall (face 2-5 rides the meta, same layout as banners)
    if (id >= 268 && id <= 277) {
      if (face === 1) {
        if (!this.isOpaqueCube(tx, ty - 1, tz)) return null;
        return st(id, 0);
      }
      if (face < 2 || face > 5) return null;
      const o = FACE[face] || [0, 0, 0];
      if (!this.isOpaqueCube(tx - o[0], ty - o[1], tz - o[2])) return null;
      return st(id + 41, face);
    }
    // B4c3: stripped logs orient like bone/pillar (axis from face, single type)
    if (id >= B.STRIP0 && id <= B.STRIP1) {
      if (face === 0 || face === 1) return st(id, 0);
      if (face === 2 || face === 3) return st(id, 8);
      return st(id, 4);
    }
    // double slab merge (any single slab onto its own kind from above)
    const dblSlab = this.slabDouble(id);
    if (dblSlab && face === 1) {
      const below = this.getBlock(tx, ty - 1, tz);
      if (idOf(below) === id && metaOf(below) === (damage & 7)) {
        this.setBlock(tx, ty - 1, tz, st(dblSlab, damage & 7));
        return null;
      }
    }
    // B4c4: 1.13 wood buttons mount like wooden_button (wall-only in v1)
    if (isButtonId(id)) {
      if (face === 0 || face === 1) return null; // wall buttons only in v1
      if (!this.supportFaceOk(tx, ty, tz, face)) return null;
      const m = face === 2 ? 4 : face === 3 ? 3 : face === 4 ? 2 : 1;
      return st(id, m);
    }
    // B4c4: 1.13 wood plates need a floor like wooden_pressure_plate
    if (isPlateId(id)) {
      if (!this.isOpaqueCube(tx, ty-1, tz)) return null; // needs a floor (vanilla)
      return st(id, 0);
    }
    // B4d1: kelp must be planted in water on a solid/kelp support (vanilla)
    if (id === B.KELP) {
      const t = idOf(this.getBlock(tx, ty, tz));
      if (t !== B.WATER && t !== B.WATER_S) return null;
      const g = idOf(this.getBlock(tx, ty - 1, tz));
      if (!(g === B.KELP || g === B.KELP_PLANT || this.isOpaqueCube(tx, ty - 1, tz))) return null;
      return st(B.KELP, 0);
    }
    switch (id) {
      case B.TORCH: {
        if (face === 0) return null;
        if (!this.supportFaceOk(tx, ty, tz, face)) return null;
        const m = face === 1 ? 5 : face === 2 ? 4 : face === 3 ? 3 : face === 4 ? 2 : 1;
        return st(B.TORCH, m);
      }
      case B.LADDER: {
        if (face < 2) return null;
        if (!this.supportFaceOk(tx, ty, tz, face)) return null;
        return st(B.LADDER, face);
      }
      case B.SLAB: case B.SLAB2: case B.SLAB_PURPUR: case 281: { // B4c1 prismarine slab
        const top = face === 0 || (face !== 1 && (p.cy ?? 8) > 8);
        return st(id, (damage & 7) | (top ? 8 : 0));
      }
      case B.LOG: case B.LOG2: case B.PILLAR: case B.BONE: {
        const t = damage & 3;
        if (face === 0 || face === 1) return st(id, t);
        if (face === 2 || face === 3) return st(id, t | 8);
        return st(id, t | 4);
      }
      case B.LEAVES: case B.LEAVES2: return st(id, (damage & 3) | 8); // bit 8 = player-placed, never decays
      case B.ENDROD: return st(id, face); // rod points away from the clicked face
      case B.CHEST: case B.TRAPPED: case B.ENDER: return st(id, this.yawFace4());
      case B.LEVER: {
        // low 3 bits = mount face, bit 3 (8) = on. face is the clicked face.
        if (!this.supportFaceOk(tx, ty, tz, face)) return null;
        if (face === 0) return st(B.LEVER, 0); // standing on top
        if (face === 1) return st(B.LEVER, 5); // hanging under
        const m = face === 2 ? 4 : face === 3 ? 3 : face === 4 ? 2 : 1;
        return st(B.LEVER, m);
      }
      case B.TORCH_RS: case B.TORCH_RS_OFF: {
        if (face === 0) return null;
        if (!this.supportFaceOk(tx, ty, tz, face)) return null;
        const m = face === 1 ? 5 : face === 2 ? 4 : face === 3 ? 3 : face === 4 ? 2 : 1;
        return st(B.TORCH_RS, m); // always place lit; sim turns it off
      }
      case B.WIRE: return st(B.WIRE, 0);
      case B.SKULL: { // skulls: floor rotation from yaw, wall = face; kind tracked in onPlace
        if (face === 0) return null;
        if (face === 1) return st(id, Math.floor((this.pos.yaw * 16 / 360) + 0.5) & 15);
        return st(id, face);
      }
      case B.PISTON: case B.PISTON_STICKY: {
        // head faces the player (vanilla getFacingFromEntity): dominant axis
        // of block->player vector; vertical uses eye height
        const dx = this.pos.x - (tx + 0.5), dy = (this.pos.y + 1.6) - (ty + 0.5), dz = this.pos.z - (tz + 0.5);
        const ax = Math.abs(dx), ay = Math.abs(dy), az = Math.abs(dz);
        let f;
        if (ay >= ax && ay >= az) f = dy > 0 ? 1 : 0;
        else if (ax >= az) f = dx > 0 ? 5 : 4;
        else f = dz > 0 ? 3 : 2;
        return st(id, f);
      }
      case B.PLATE_GOLD: case B.PLATE_IRON: case B.SENSOR: case B.SENSOR_INV: {
        if (!this.isOpaqueCube(tx, ty-1, tz)) return null; // needs a floor (vanilla)
        return st(id, 0);
      }
      case B.CAKE: {
        if (!this.isOpaqueCube(tx, ty-1, tz)) return null; // needs a floor (vanilla)
        return st(B.CAKE, 0); // whole cake; bites accrete in meta
      }
      case B.POT: {
        if (!this.isOpaqueCube(tx, ty-1, tz)) return null; // needs a floor (vanilla)
        return st(B.POT, 0); // empty pot; contents ride the tile registry
      }
      case B.BAN_STAND: {
        // standing banner on top (yaw rotation like skulls), wall banner on
        // sides (facing stored like signs); both need a solid mount
        if (face === 0) return null;
        if (face === 1) {
          if (!this.isOpaqueCube(tx, ty - 1, tz)) return null;
          return st(id, Math.floor((this.pos.yaw * 16 / 360) + 0.5) & 15);
        }
        const o = FACE[face];
        if (!o || !this.isOpaqueCube(tx - o[0], ty - o[1], tz - o[2])) return null;
        return st(B.BAN_WALL, face);
      }
      case B.BAN_WALL: return null; // placed only via the banner item above
      case B.RAIL: case B.RAIL_POWER: case B.RAIL_DETECT: case B.RAIL_ACTIV: {
        if (!this.isOpaqueCube(tx, ty-1, tz)) return null; // needs a floor (vanilla)
        return st(id, this.railShape(tx, ty, tz, id === B.RAIL));
      }
      case B.HOOK: {
        if (face < 2) return null; // side walls only (vanilla)
        if (!this.supportFaceOk(tx, ty, tz, face)) return null;
        // string side faces away from the wall (clicked-face normal)
        return st(B.HOOK, [0, 0, 2, 0, 1, 3][face]);
      }
      case B.STRING: return st(B.STRING, 0);
      case B.HOPPER: {
        // outlet faces the clicked face; up/invalid -> down (vanilla has no up output)
        return st(B.HOPPER, face <= 1 ? 0 : face);
      }
      case B.DISPENSER: case B.DROPPER: {
        // output faces the clicked face (click ground -> fires up at you);
        // face is 0..5 = EnumFacing DOWN/UP/NORTH/SOUTH/WEST/EAST, bit 8 = triggered
        return st(id, (face >= 0 && face <= 5) ? face : 3);
      }
      case B.OBSERVER: {
        // input face = player look direction (dominant axis of eye->block;
        // vertical uses eye height, like piston but NOT mirrored toward player)
        const dx = (tx + 0.5) - this.pos.x, dy = (ty + 0.5) - (this.pos.y + 1.6), dz = (tz + 0.5) - this.pos.z;
        const ax = Math.abs(dx), ay = Math.abs(dy), az = Math.abs(dz);
        let f;
        if (ay >= ax && ay >= az) f = dy > 0 ? 1 : 0;
        else if (ax >= az) f = dx > 0 ? 5 : 4;
        else f = dz > 0 ? 3 : 2;
        return st(id, f);
      }
      case B.REPEATER: case B.COMPARATOR: {
        // vanilla facing (EnumFacing.getHorizontal): 0=south(+z) 1=west(-x)
        // 2=north(-z) 3=east(+x); output points AWAY from the placer.
        const a = ((this.pos.yaw % 360) + 360) % 360;
        const f = (a < 45 || a >= 315) ? 0 : (a < 135) ? 1 : (a < 225) ? 2 : 3;
        return st(id, f);
      }
      case B.FURNACE: case B.FURNACE_LIT: return st(B.FURNACE, this.yawFace4());
      case B.PUMPKIN: case 91: return st(id, this.yawFace4());
      case B.FRAME: return st(id, this.yawFace4() - 2); // facing stored; ring detection ignores it (lenient)
      case B.SIGN_STAND: {
        // sign item on a wall becomes a wall sign
        if (face >= 2) {
          if (!this.supportFaceOk(tx, ty, tz, face)) return null;
          const m = face === 2 ? 2 : face === 3 ? 3 : face === 4 ? 4 : 5;
          this.setBlock(tx, ty, tz, st(B.SIGN_WALL, m));
          this.signs.set(tx + ',' + ty + ',' + tz, ['', '', '', '']);
          this.send({ name: 'open_sign_entity', location: { x: tx, y: ty, z: tz } });
          return null;
        }
        const a = Math.floor(((this.pos.yaw + 180) * 16 / 360) + 0.5) & 15;
        this.setBlock(tx, ty, tz, st(B.SIGN_STAND, a));
        this.signs.set(tx + ',' + ty + ',' + tz, ['', '', '', '']);
        this.send({ name: 'open_sign_entity', location: { x: tx, y: ty, z: tz } });
        return null;
      }
      case B.SIGN_WALL: {
        if (face < 2) return null;
        if (!this.supportFaceOk(tx, ty, tz, face)) return null;
        const m = face === 2 ? 2 : face === 3 ? 3 : face === 4 ? 4 : 5;
        this.setBlock(tx, ty, tz, st(B.SIGN_WALL, m));
        this.signs.set(tx + ',' + ty + ',' + tz, ['', '', '', '']);
        this.send({ name: 'open_sign_entity', location: { x: tx, y: ty, z: tz } });
        return null;
      }
      default: {
        // 1.8 trapdoors (BlockTrapDoor): side faces only, hinge on the
        // support block opposite the clicked face; half from cursor height.
        if (TRAP_IDS.has(id)) {
          if (face < 2) return null;
          const sx = tx - (FACE[face] || [0, 0, 0])[0], sy = ty - (FACE[face] || [0, 0, 0])[1], sz = tz - (FACE[face] || [0, 0, 0])[2];
          if (!this.trapSupport(sx, sy, sz)) return null;
          const f = face === 2 ? 0 : face === 3 ? 1 : face === 4 ? 2 : 3;
          const top = (p.cy ?? 8) > 8 ? 8 : 0;
          return st(id, f | top);
        }
        // 1.8 fence gates (BlockFenceGate): need solid floor, face the placer.
        if (GATE_IDS.has(id)) {
          if (!this.isOpaqueCube(tx, ty - 1, tz)) return null;
          const yf = this.yawFace4();
          const f = yf === 2 ? 2 : yf === 3 ? 0 : yf === 4 ? 1 : 3;
          return st(id, f);
        }
        // stairs: facing + upside-down
        if (this.isStairs(id)) {
          const up = face === 0 || (face !== 1 && (p.cy ?? 0) > 8);
          return st(id, this.yawFaceStair() | (up ? 4 : 0));
        }
        return st(id, this.itemBlockMeta(itemId, damage));
      }
    }
  }

  yawFace4() {
    // 2=north(-z) 3=south(+z) 4=west(-x) 5=east(+x): face away from player
    const a = ((this.pos.yaw % 360) + 360) % 360;
    if (a < 45 || a >= 315) return 2;
    if (a < 135) return 4;
    if (a >= 225) return 5;
    return 3;
  }
  yawFaceStair() {
    // stair meta: 0 east(+x) 1 west(-x) 2 south(+z) 3 north(-z); ascend away from player
    const a = ((this.pos.yaw % 360) + 360) % 360;
    if (a < 45 || a >= 315) return 3;
    if (a < 135) return 0;
    if (a >= 225) return 1;
    return 2;
  }
  isStairs(id) { return [53, 67, 108, 109, 114, 128, 134, 135, 136, 156, 180, 204, 280].includes(id); }
  slabDouble(id) {
    // double-slab id for a single-slab id (0 when not a slab), via the
    // shared single -> double name pairs ( client prediction uses the same)
    const def = this.blockDef(id);
    const dbl = def && def.name && SLAB_PAIRS[def.name];
    if (!dbl) return 0;
    for (const b of this.blocks) if (b && b.name === dbl) return b.id;
    return 0;
  }
  itemBlockMeta(itemId, damage) {
    if (itemId === B.WOOL || itemId === 159 || itemId === 35) return damage & 15;
    if (itemId === B.CONCRETE || itemId === B.POWDER) return damage & 15; // color rides the meta
    if (itemId === B.SHULKER + 2100) return damage & 15; // shulker color rides the meta
    // P11: anvils keep the item damage level and face perpendicular to the
    // placer (vanilla BlockAnvil: FACING = look.rotateY(), meta = horizIndex | dmg<<2)
    if (itemId === B.ANVIL) return ({ 2: 1, 3: 3, 4: 2, 5: 0 }[this.yawFace4()] | (((damage | 0) & 3) << 2));
    if (itemId === 43 || itemId === 125) return damage & 7;
    { // any single slab item carries its variant in the low 3 bits
      const sb = this.itemToBlock(itemId);
      if (sb !== null && sb !== -1 && SLAB_PAIRS[(this.blockDef(sb) || {}).name]) return damage & 7;
    }
    return 0;
  }

  itemToBlock(itemId) {
    if (itemId === 34 || itemId === 36) return B.PISTON; // head/extension items place a base (client predicts 33)
    if (itemId < 256) return itemId; // block items share ids
    const row = (this.itemsData || []).find((it) => it && (it.id | 0) === (itemId | 0)) || null;
    // New direct 26.3 item rows carry their live block id explicitly (needed
    // for a few legacy post-1.8 blocks whose item id collided with N+2100).
    if (row && row.legacyBlockId !== undefined) return row.legacyBlockId | 0;
    // A mod block's creative item uses the block id as its item id, so the
    // server accepts the block the player took from the creative tab. The
    // shared block table holds the mod defs; this.blocks is the raw data rows.
    if (regBlocks[itemId] && regBlocks[itemId].modBlock) return itemId;
    // The live 2100..5999 block-item range: resolve the block by the item's
    // 26.3 block name instead of blindly using id-2100. Four legacy rows
    // (blast_furnace 2429, nether_gold_ore 2434, basalt 2435, ancient_debris
    // 2437) shifted under id-2100 and placed the neighboring block. Rows in
    // this range with no same-named block are plain items (dried_kelp 2408,
    // phantom_membrane 2431, totem_of_undying 2432, music discs 2256..2267).
    if (row && itemId >= 2100 && itemId < 6000) {
      const name = bare263(row.name);
      if (name && name !== 'wheat' && name !== 'nether_wart' && name !== 'resin_clump') {
        const br = this.blockRow263ByName(name);
        if (br) return br.id | 0;
      }
      return -1;
    }
    // post-1.8 convention: block N >= 200 has item N + 2100 (clear of 1.8's 256-2267)
    const c = itemId - 2100;
    if (c >= 200 && c < 4096 && this.blockRow(c)) return c;
    // item -> block mapping for placeable items
    const map = { 324: 64, 330: 71, 427: 193, 428: 194, 429: 195, 430: 196, 431: 197, 355: 26, 323: 63, 326: 68, 331: 55, 328: 65, 392: 142, 295: 83, 361: 104, 362: 105, 391: 141, 372: 115, 356: 93, 404: 149, 287: 132, 379: 117, 380: 118, 397: 144, 354: 92, 390: 140, 425: 176 };
    if (map[itemId] !== undefined) return map[itemId];
    // use-actions (food, buckets, tools, misc): not placeable
    return -1;
  }

  placeDoor(tx, ty, tz, face, itemId) {
    // vanilla ItemDoor: top face only, solid floor, two air cells (survival
    // consumes 1; creative places free)
    const id = DOOR_BLOCK[itemId];
    if (id === undefined) return null;
    if (face !== 1) return null;
    if (idOf(this.getBlock(tx, ty, tz)) !== 0 || idOf(this.getBlock(tx, ty + 1, tz)) !== 0) return null;
    if (!this.isOpaqueCube(tx, ty - 1, tz)) return null;
    const f = this.yawFace4();
    const lower = f === 2 ? 1 : f === 3 ? 3 : f === 4 ? 0 : 2; // established facing map
    const hinge = this.doorHinge(tx, ty, tz, lower);
    this.setBlock(tx, ty, tz, st(id, lower));
    this.setBlock(tx, ty + 1, tz, st(id, 8 | hinge));
    this.blockSoundAt263('place', tx, ty, tz, id, lower, { pitch: 0.9 + Math.random() * 0.1 });
    if (!this.isCreative()) {
      const h = this.sinv.main[this.game.heldSlot];
      if (h) { h.count--; if (h.count <= 0) this.sinv.main[this.game.heldSlot] = null; }
      this.syncInventory();
    }
    try { this.stat('stat.useItem.' + itemId); } catch {}
    return null;
  }

  doorHinge(tx, ty, tz, facing) {
    // vanilla ItemDoor hinge rule: hinge right when the right side is more
    // solid; a neighboring door on the left forces a left hinge (double doors)
    const dx = facing === 0 ? 1 : facing === 2 ? -1 : 0;
    const dz = facing === 1 ? 1 : facing === 3 ? -1 : 0;
    const lx = tx - dz, lz = tz + dx, rx = tx + dz, rz = tz - dx;
    const l0 = idOf(this.getBlock(lx, ty, lz)), l1 = idOf(this.getBlock(lx, ty + 1, lz));
    let doorNbr = DOOR_IDS.has(l0) || DOOR_IDS.has(l1);
    if (!doorNbr && this.chunks && typeof this.chunkAt === 'function') {
      try {
        const n0 = this.nativeBlock263At(lx, ty, lz), n1 = this.nativeBlock263At(lx, ty + 1, lz);
        doorNbr = !!((n0 && /_door$/.test(n0.name) && !/_trapdoor$/.test(n0.name)) ||
                     (n1 && /_door$/.test(n1.name) && !/_trapdoor$/.test(n1.name)));
      } catch {}
    }
    if (doorNbr) return 0;
    let i = 0, j = 0;
    if (this.isOpaqueCube(lx, ty, lz)) i++;
    if (this.isOpaqueCube(lx, ty + 1, lz)) i++;
    if (this.isOpaqueCube(rx, ty, rz)) j++;
    if (this.isOpaqueCube(rx, ty + 1, rz)) j++;
    return j > i ? 1 : 0;
  }

  doorToggle(x, y, z) {
    // hand toggle flips the open bit on both halves (vanilla 1.8 metas;
    // iron doors never toggle by hand — redstone only; a powered wooden
    // door ignores hand clicks until the power edge changes it)
    let s = this.getBlock(x, y, z), id = idOf(s), m = metaOf(s);
    if (!DOOR_IDS.has(id)) return false;
    if (id === B.DOOR_IRON) return true; // click consumed, nothing happens
    let lx = x, ly = y, lz = z;
    if (m & 8) {
      ly = y - 1;
      const ls = this.getBlock(lx, ly, lz);
      if (idOf(ls) !== id) { this.doorResync(x, y, z); return true; }
      const lm = metaOf(ls);
      if (lm & 8) { this.doorResync(x, y, z); return true; }
      m = lm;
    }
    if (this.poweredAt(lx, ly, lz)) { this.doorResync(x, y, z); return true; }
    const nopen = (m & 4) ? 0 : 4;
    this.setBlock(lx, ly, lz, st(id, (m & 3) | nopen));
    const us = this.getBlock(lx, ly + 1, lz);
    if (idOf(us) === id) {
      const um = metaOf(us);
      if (um & 8) this.setBlock(lx, ly + 1, lz, st(id, 8 | (um & 1) | (um & 2)));
    }
    this.toggleSoundAt263(lx, ly, lz, nopen !== 0, id, m);
    return true;
  }

  doorResync(x, y, z) {    // refused toggle (iron / powered / half-mismatch): the client predicted
    // anyway, so force-echo the true states to snap it back (vanilla parity:
    // setBlock alone would no-op on identical states and send nothing)
    for (const [px, py, pz] of [[x, y, z], [x, y + 1, z], [x, y - 1, z]]) {
      const s = this.getBlock(px, py, pz);
      if (DOOR_IDS.has(idOf(s))) this.send({ name: 'block_change', location: { x: px, y: py, z: pz }, state: s });
    }
  }

  doorPairClear(x, y, z, id, meta) {
    // one half is gone: clear the partner without drops (vanilla; the drop
    // rides the single dropForBlock call for the half that was actually dug)
    if (meta & 8) {
      if (idOf(this.getBlock(x, y - 1, z)) === id) this.setBlock(x, y - 1, z, 0);
    } else {
      if (idOf(this.getBlock(x, y + 1, z)) === id) this.setBlock(x, y + 1, z, 0);
    }
  }

  bedPairClear(x, y, z, id, meta) {
    // one half is gone: clear the partner without drops (vanilla; the drop
    // rides the single dropForBlock call for the half that was actually dug).
    // partner offset from facing (meta&3): 2 north [0,-1], 0 south [0,1],
    // 1 west [-1,0], 3 east [1,0]; head carries bit 8.
    const o = (meta & 3) === 2 ? [0, -1] : (meta & 3) === 0 ? [0, 1] : (meta & 3) === 1 ? [-1, 0] : [1, 0];
    const dx = (meta & 8) ? -o[0] : o[0], dz = (meta & 8) ? -o[1] : o[1];
    const ps = this.getBlock(x + dx, y, z + dz);
    if (idOf(ps) === id && (metaOf(ps) & 3) === (meta & 3) && ((metaOf(ps) & 8) !== 0) === ((meta & 8) === 0)) {
      this.setBlock(x + dx, y, z + dz, 0);
    }
  }

  trapSupport(x, y, z) {
    // vanilla BlockTrapDoor.isValidSupportBlock: opaque full cube, glowstone,
    // slab or stairs (our isOpaqueCube covers the opaque case)
    if (this.isOpaqueCube(x, y, z)) return true;
    const id = idOf(this.getBlock(x, y, z));
    if (id === 89 || id === 44 || id === 126) return true;
    if (this.isStairs(id)) return true;
    return false;
  }

  trapToggle(x, y, z) {
    // hand toggle flips open bit (vanilla; iron never by hand; client predicts)
    const s = this.getBlock(x, y, z), id = idOf(s), m = metaOf(s);
    if (!TRAP_IDS.has(id)) return false;
    if (id === B.TRAPDOOR_IRON) return true;
    this.setBlock(x, y, z, st(id, m ^ 4));
    this.toggleSoundAt263(x, y, z, (m & 4) === 0, id, m);
    return true;
  }

  trapResync(x, y, z) {
    const s = this.getBlock(x, y, z);
    if (TRAP_IDS.has(idOf(s))) this.send({ name: 'block_change', location: { x, y, z }, state: s });
  }

  gateToggle(x, y, z) {
    // hand toggle flips open bit; when opening from behind, face the placer
    // (vanilla BlockFenceGate: facing snaps if it equals the opposite)
    const s = this.getBlock(x, y, z), id = idOf(s), m = metaOf(s);
    if (!GATE_IDS.has(id)) return false;
    if (m & 4) {
      this.setBlock(x, y, z, st(id, m & 3));
    } else {
      const yf = this.yawFace4();
      const pf = yf === 2 ? 2 : yf === 3 ? 0 : yf === 4 ? 1 : 3;
      const cur = m & 3;
      const nm = (cur === ((pf + 2) & 3)) ? (pf | 4) : (m | 4);
      this.setBlock(x, y, z, st(id, nm));
    }
    this.toggleSoundAt263(x, y, z, (m & 4) === 0, id, m);
    return true;
  }

  placeBed(tx, ty, tz, id = B.BED) {
    // vanilla: beds explode outside the overworld (the bed is consumed)
    if (this.dim !== 0) {
      this.explode(tx, ty, tz, 5);
      if (!this.isCreative()) { this.sinv.main[this.game.heldSlot] = null; this.syncInventory(); }
      return null;
    }
    const f = this.yawFace4();
    const o = f === 2 ? [0, -1] : f === 3 ? [0, 1] : f === 4 ? [-1, 0] : [1, 0];
    const hx = tx + o[0], hz = tz + o[1];
    if (idOf(this.getBlock(tx, ty, tz)) !== 0 || idOf(this.getBlock(hx, ty, hz)) !== 0) return null;
    const m = f === 2 ? 2 : f === 3 ? 0 : f === 4 ? 1 : 3;
    this.setBlock(tx, ty, tz, st(id, m));
    this.setBlock(hx, ty, hz, st(id, m | 8));
    return null;
  }

  // ---- sleep (E-3a; 1.8 vanilla rules, single player) ---------------------------
  trySleep(x, y, z) {
    // nether/end: the bed explodes (both halves go)
    if (this.dim !== 0) {
      this.setBlock(x, y, z, 0);
      this.explode(x, y, z, 5);
      return;
    }
    // resolve the foot half (head carries bit 8, one step along facing)
    let fx = x, fz = z;
    const meta = metaOf(this.getBlock(x, y, z));
    if (meta & 8) {
      const o = (meta & 3) === 2 ? [0, 1] : (meta & 3) === 0 ? [0, -1] : (meta & 3) === 1 ? [1, 0] : [-1, 0];
      fx = x + o[0]; fz = z + o[1];
    }
    const dx = fx + 0.5 - this.pos.x, dy = y + 0.5 - (this.pos.y + 1.6), dz = fz + 0.5 - this.pos.z;
    if (dx * dx + dy * dy + dz * dz > 25) { this.chat('§eBed is too far away'); return; }
    const t = ((Math.floor(this.time) % 24000) + 24000) % 24000;
    if (t < 12542 || t > 23459) { this.chat('§eYou can only sleep at night'); return; }
    if (this.mobs) for (const m of this.mobs.list.values()) {
      if (!m.hostile || m.health <= 0) continue;
      if (Math.abs(m.x - this.pos.x) < 8 && Math.abs(m.z - this.pos.z) < 8 && Math.abs(m.y - this.pos.y) < 5) {
        this.chat('§eYou may not rest now, there are monsters nearby');
        return;
      }
    }
    this.sleeping = true; this.sleepT = 0;
    this.lastSleepTick = this.tickN; // phantom insomnia clock (vanilla: 3+ days awake)
    this.spawn = { x: fx + 0.5, y: y + 0.6, z: fz + 0.5 };
    this.send({ name: 'spawn_position', location: { x: fx, y, z: fz } });
    this.send({ name: 'bed', entityId: 1, location: { x: fx, y, z: fz } });
    this.markDirty();
  }

  wakeSleep(manual) {
    if (!this.sleeping) return;
    this.sleeping = false;
    this.send({ name: 'animation', entityId: 1, animation: 2 });
    if (!manual) {
      // dawn skip + clear weather (vanilla wakeAllPlayers)
      this.time += 24000 - (((Math.floor(this.time) % 24000) + 24000) % 24000);
      this.send({ name: 'update_time', age: this.age, time: Math.floor(this.time) });
      if (this.raining || this.thundering) this.setWeather(false, false);
    }
    this.markDirty();
  }

  sleepTick() {
    // 100-tick lie-in, then dawn (vanilla SLEEP_TIME = 100)
    if (this.sleeping && ++this.sleepT >= 100) this.wakeSleep(false);
  }

  // ---- weather cycles + lightning (E-3b; 1.8 WorldServer rules, single player)
  weatherTick() {
    // countdowns (vanilla: clear 12k-180k, rain 12k-24k, thunder 3.6k-15.6k)
    if (this.raining) {
      if (--this.rainT <= 0) { this.setWeather(false, false); this.rainT = 12000 + ((Math.random() * 168000) | 0); }
      else if (this.thundering) {
        if (--this.thunderT <= 0) { this.setWeather(true, false); this.thunderT = -12000 - ((Math.random() * 168000) | 0); }
        else this.strikeTick();
      } else if (this.thunderT < 0 && ++this.thunderT >= 0) {
        // dry spell while raining: onset rolls negative, counts up to zero
        this.setWeather(true, true); this.thunderT = 3600 + ((Math.random() * 12000) | 0);
      }
    } else if (--this.rainT <= 0) {
      this.setWeather(true, false); this.rainT = 12000 + ((Math.random() * 12000) | 0);
      this.thunderT = -12000 - ((Math.random() * 168000) | 0); // thunder onset roll (counts up)
    }
    if (this.tickN % 200 === 0) { this.rainT |= 0; this.thunderT |= 0; this.markDirty(); }
  }

  strikeTick() {
    // vanilla-ish cadence: a bolt every ~5-15s somewhere near the player
    if ((Math.random() * 200 | 0) !== 0) return;
    const px = Math.floor(this.pos.x), pz = Math.floor(this.pos.z);
    const sx = px + ((Math.random() * 129) | 0) - 64, sz = pz + ((Math.random() * 129) | 0) - 64;
    let sy = 319;
    while (sy > -64 && idOf(this.getBlock(sx, sy, sz)) === 0) sy--;
    sy++;
    const eid = this.nextEid++;
    this.send({ name: 'spawn_entity_weather', entityId: eid, x: sx + 0.5, y: sy, z: sz + 0.5 });
    this.playSoundEvent263('entity.lightning_bolt.thunder', sx + 0.5, sy, sz + 0.5, 10000, 1);
    this.playSoundEvent263('entity.lightning_bolt.impact', sx + 0.5, sy, sz + 0.5, 4, 1);
    // sets fire on the struck surface (vanilla) + hurts the player if close
    if (sy <= 320 && idOf(this.getBlock(sx, sy, sz)) === 0) this.placeFire(sx, sy, sz, true);
    const dx = sx + 0.5 - this.pos.x, dz = sz + 0.5 - this.pos.z;
    if (dx * dx + dz * dz < 9 && Math.abs(sy - this.pos.y) < 5) this.damage(5, 'lightning');
    this.boltHit(sx + 0.5, sy, sz + 0.5, sx, sz);
    this.markDirty();
  }

  boltHit(bx, by, bz, sx, sz) {
    // lightning strike effects on mobs (vanilla): the bolt hurts ALL
    // entities in a 3-block box for 5 (not just the transformers below);
    // mooshrooms swap coats both ways (red<->brown; no client meta exists
    // for brown, so shear drops verify the swap); creepers charge (powered,
    // DataWatcher 17 = 1, client creeper_armor layer keys off e.powered).
    if (!this.mobs) return;
    for (const m of this.mobs.list.values()) {
      if ((m.health || 0) <= 0) continue;
      const mx = m.x - bx, my = m.y - by, mz = m.z - bz;
      if (mx * mx + my * my + mz * mz > 9) continue;
      if (m.type === 96) {
        m.shroom = m.shroom === 'brown' ? 'red' : 'brown';
      } else if (m.type === 50 && !m.charged) {
        m.charged = true;
        sendMobMeta263(this, m, { force: true });
      }
      if (this.generator === '263') m._lootDmg = { lightning: true };
      this.mobs.hurt(m.id, 5, sx, sz);
    }
  }

  // ---- weather, minimal for sleep (E-3b expands: timers, lightning) --------
  setWeather(rain, thunder) {
    // game_state 1/2 toggles + strength sync (client World.setRainStrength shape)
    if (rain && !this.raining) this.playSoundEvent263('weather.rain', this.pos.x, this.pos.y, this.pos.z, 1, 1);
    if (rain && !this.raining) this.send({ name: 'game_state_change', reason: 1, value: 0 });
    if (!rain && this.raining) this.send({ name: 'game_state_change', reason: 2, value: 0 });
    this.raining = !!rain; this.thundering = !!thunder && !!rain;
    this.send({ name: 'game_state_change', reason: 7, value: rain ? 1 : 0 });
    this.send({ name: 'game_state_change', reason: 8, value: this.thundering ? 1 : 0 });
    this.markDirty();
  }

  // empty bucket collects, full bucket pours (sources only, no flow in v0)
  rayTarget(maxDist = 5) {
    const yaw = this.pos.yaw * Math.PI / 180, pitch = this.pos.pitch * Math.PI / 180;
    const dx = -Math.sin(yaw) * Math.cos(pitch), dy = -Math.sin(pitch), dz = Math.cos(yaw) * Math.cos(pitch);
    let px = this.pos.x, py = this.pos.y + 1.6, pz = this.pos.z;
    const step = 0.2;
    for (let t = 0; t < maxDist; t += step) {
      px += dx * step; py += dy * step; pz += dz * step;
      const id = idOf(this.getBlock(Math.floor(px), Math.floor(py), Math.floor(pz)));
      if (id !== 0) return { x: Math.floor(px), y: Math.floor(py), z: Math.floor(pz), id };
    }
    return null;
  }

  useBucket(held, p) {
    if (held.id === 325) {
      const t = this.rayTarget();
      // an empty bucket on a waterloggable block fills that block instead of
      // replacing it with a full water block (vanilla) 
      if (t && WATERLOG_IDS.has(t.id) && !this.waterlogged.has(this.dim + ':' + t.x + ',' + t.y + ',' + t.z)) {
        this.waterlogged.set(this.dim + ':' + t.x + ',' + t.y + ',' + t.z, 1);
        this.markDirty();
        this.sendBlockStateProps(t.x, t.y, t.z);
        this.playSoundEvent263('item.bucket.fill', t.x + 0.5, t.y + 0.5, t.z + 0.5, 1, 1);
        if (!this.isCreative()) held.id = 326; else held.id = 326;
        this.syncInventory();
        return true;
      }
      if (t && (t.id === B.WATER || t.id === B.WATER_S)) {
        this.setBlock(t.x, t.y, t.z, 0);
        this.playSoundEvent263('item.bucket.fill', t.x + 0.5, t.y + 0.5, t.z + 0.5, 1, 1);
        try { this.stat('stat.useItem.325'); } catch {}
        if (!this.isCreative()) { held.id = 326; this.syncInventory(); }
        return true;
      }
      if (t && (t.id === 10 || t.id === B.LAVA_S)) {
        this.setBlock(t.x, t.y, t.z, 0);
        this.playSoundEvent263('item.bucket.fill_lava', t.x + 0.5, t.y + 0.5, t.z + 0.5, 1, 1);
        try { this.stat('stat.useItem.325'); } catch {}
        if (!this.isCreative()) { held.id = 327; this.syncInventory(); }
        return true;
      }
      return false;
    }
    // pour
    const { x, y, z } = p.location;
    const o = FACE[p.face] || [0, 1, 0];
    const tx = x + o[0], ty = y + o[1], tz = z + o[2];
    if (idOf(this.getBlock(tx, ty, tz)) !== 0) return false;
    this.setBlock(tx, ty, tz, st(held.id === 326 ? B.WATER_S : B.LAVA_S));
    this.playSoundEvent263(held.id === 326 ? 'item.bucket.empty' : 'item.bucket.empty_lava', tx + 0.5, ty + 0.5, tz + 0.5, 1, 1);
    try { this.stat('stat.useItem.' + held.id); } catch {}
    if (!this.isCreative()) { held.id = 325; this.syncInventory(); }
    return true;
  }

  useHeldItem() {
    const held = this.sinv.main[this.game.heldSlot];
    if (!held) return;
    // spawn eggs used on air/non-placeable target: base egg 383 (damage =
    // legacy mob type) and named 26.3 egg rows spawn in front of the player.
    const eggType = legacyTypeForEggItem(held.id, held.damage || 0);
    if (eggType > 0 && this.mobs) {
      const yaw = (this.pos?.yaw || 0) * Math.PI / 180;
      const sx = (this.pos?.x || 0) - Math.sin(yaw) * 1.5;
      const sy = this.pos?.y ?? 0;
      const sz = (this.pos?.z || 0) + Math.cos(yaw) * 1.5;
      this.mobs.spawnByType(eggType, sx, sy, sz);
      if (!this.isCreative()) { held.count--; if (held.count <= 0) this.sinv.main[this.game.heldSlot] = null; this.syncInventory(); }
      return;
    }
    // bow draw start (vanilla ItemBow.onItemRightClick -> setItemInUse):
    // the release (dig status 5 -> shootBow) converts ticks-held into
    // charge. First press wins (the client may repeat place while held).
    if (held.id === 261) {
      if (!this.bowDrawStart) { this.bowDrawStart = this.tickN; this.bowDrawSlot = this.game.heldSlot; }
      return;
    }
    if (held.id === 6306) { // crossbow: real 26.3 loading sound, release fires
      if (!this.bowDrawStart) {
        this.bowDrawStart = this.tickN; this.bowDrawSlot = this.game.heldSlot; this.bowDrawCrossbow = true;
        this.playSoundEvent263('item.crossbow.loading_start', this.pos.x, this.pos.y, this.pos.z, 1, 1);
      }
      return;
    }
    // lingering potions: thrown like a splash potion, but the impact leaves
    // an area-effect cloud instead of a one-shot splash (vanilla)
    if (held.id === LINGERING_POTION_ITEM) {
      this.throwSplash(held.damage || 0, this.potionPayload(held));
      try { this.stat('stat.useItem.' + LINGERING_POTION_ITEM); } catch {}
      if (!this.isCreative()) {
        held.count--;
        if (held.count <= 0) this.sinv.main[this.game.heldSlot] = null;
      }
      this.syncInventory();
      return;
    }
    // splash potions (bit 16384): thrown, shatter on impact (no bottle back)
    if (held.id === 373 && ((held.damage || 0) & 16384)) {
      this.throwSplash(held.damage || 0);
      try { this.stat('stat.useItem.373'); } catch {}
      if (!this.isCreative()) {
        held.count--;
        if (held.count <= 0) this.sinv.main[this.game.heldSlot] = null;
      }
      this.syncInventory();
      return;
    }
    // drinkable potions (1.8 damage values; splash handled above)
    // empty maps (395): activate into a filled map (new id, scale 0)
    if (held.id === 395) { this.activateMap(held); return; }
    if (held.id === 373 && this.drink(held)) {
      if (!this.isCreative()) {
        held.count--;
        if (held.count <= 0) this.sinv.main[this.game.heldSlot] = null;
        this.addToPlayer({ id: 374, count: 1, damage: 0, nbt: null }); // empty bottle back (vanilla)
      }
      this.syncInventory();
      return;
    }
    // milk (335): clears all status effects, empty bucket back (vanilla)
    if (held.id === 335) {
      for (const k of [...this.fx.keys()]) this.clearFx(k);
      try { this.stat('stat.useItem.335'); } catch {}
      if (!this.isCreative()) {
        held.count--;
        if (held.count <= 0) this.sinv.main[this.game.heldSlot] = null;
        this.addToPlayer({ id: 325, count: 1, damage: 0, nbt: null }); // empty bucket back (vanilla)
      }
      this.syncInventory();
      return;
    }
    // ender pearls (368): thrown, teleport on impact (survival: 5 fall damage)
    if (held.id === 368) {
      this.throwPearl();
      try { this.stat('stat.useItem.368'); } catch {}
      if (!this.isCreative()) {
        held.count--;
        if (held.count <= 0) this.sinv.main[this.game.heldSlot] = null;
      }
      this.syncInventory();
      return;
    }
    // eyes of ender (381): thrown toward the nearest stronghold (survival:
    // consumed on throw, 4/5 drops back on land); frame-filling is the
    // block-use path above, not here
    if (held.id === 381) {
      this.throwEye();
      try { this.stat('stat.useItem.381'); } catch {}
      if (!this.isCreative()) {
        held.count--;
        if (held.count <= 0) this.sinv.main[this.game.heldSlot] = null;
      }
      this.syncInventory();
      return;
    }
    // fishing rods (346): cast, or reel the active bobber
    if (held.id === 346) { this.useRod(held); return; }
    // carrot on a stick (398): boost the ridden pig (survival: 25 uses).
    // Pointing at air or a block routes here; pointing at the pig itself
    // rides the entity-interact path (mobs.pigInteract) instead.
    if (held.id === 398) { this.pigBoost(); return; }
    // snowballs (332) / eggs (344): thrown, knockback; blaze takes 3, eggs hatch
    if (held.id === 332 || held.id === 344) {
      this.throwSnow(held.id === 332 ? 'snow' : 'egg');
      try { this.stat('stat.useItem.' + held.id); } catch {}
      if (!this.isCreative()) {
        held.count--;
        if (held.count <= 0) this.sinv.main[this.game.heldSlot] = null;
      }
      this.syncInventory();
      return;
    }
    // swords (267/268/272/276/283): right-click raises the block
    // (vanilla: halves blockable damage while RMB held; released/cleared
    // on attack, item release, slot change via timer validation)
    if (held.id === 267 || held.id === 268 || held.id === 272 || held.id === 276 || held.id === 283 || held.id === 6262) {
      this.blockT = 100;
      return;
    }
    // food
    if (this.eat(held) && !this.isCreative()) {
      held.count--;
      if (held.count <= 0) this.sinv.main[this.game.heldSlot] = null;
      this.syncInventory();
    }
  }

  onCreativeSlot(p) {
    if (!this.isCreative()) return;
    // creative inventory slots map to main inventory directly (36..44 = hotbar)
    if (p.slot >= 36 && p.slot < 45) {
      this.sinv.main[p.slot - 36] = p.item;
    }
  }

 // ---- chat & commands -----------------------------------------------------------------
  // ---- scoreboard (E-5d(i): objectives + players + display slots) ----------------------
  // Vanilla 1.8 server tracks objectives (name -> {display, criteria}) and
  // per-player scores; the client renders sidebar/tab-list from the same
  // packet shapes its net decoder produces (packets.js 0x3b/0x3c/0x3d).
  // Scoreboard is global (NOT per-dimension): one registry, top-level save.
 scoreInit() {
   if (!this.score) this.score = { objectives: new Map(), scores: new Map(), display: { list: null, sidebar: null, below: null } };
    if (!this.score.teams) this.score.teams = new Map(); // name -> {display,prefix,suffix,ff,nv,color,players:Set}
   return this.score;
 }

  scoreGet(name) { return this.score ? this.score.objectives.get(name) : null; }

  scoreSet(obj, player, val) {
    // vanilla clamps scores to a signed 32-bit int
    val = Math.max(-2147483648, Math.min(2147483647, val | 0));
    const S = this.scoreInit();
    if (!S.scores.has(obj)) S.scores.set(obj, new Map());
    S.scores.get(obj).set(player, val);
    this.send({ name: 'scoreboard_score', itemName: player, action: 0, scoreName: obj, value: val });
    this.markDirty();
  }

  scoreAuto(criteria, player, val) {
    // criteria-driven objectives (health mirrors HP, deathCount counts deaths)
    if (!this.score) return;
    for (const [name, o] of this.score.objectives) {
      if (o.criteria === criteria) this.scoreSet(name, player, val);
    }
  }

 scoreSendAll() {
   // join/resync: client reset() wipes everything, so replay the registry
   if (!this.score) return;
   const S = this.score;
    this.scoreInit(); // old saves predate the teams map
    for (const [name, t] of S.teams)
      this.scoreTeamSend(name, 0, [...t.players]);
    for (const [name, o] of S.objectives)
      this.send({ name: 'scoreboard_objective', objective: name, action: 0, displayText: o.display, type: 'integer' });
    for (const [obj, m] of S.scores)
      for (const [player, val] of m)
        this.send({ name: 'scoreboard_score', itemName: player, action: 0, scoreName: obj, value: val });
    const D = S.display;
    if (D.list) this.send({ name: 'scoreboard_display_objective', position: 0, objective: D.list });
    if (D.sidebar) this.send({ name: 'scoreboard_display_objective', position: 1, objective: D.sidebar });
    if (D.below) this.send({ name: 'scoreboard_display_objective', position: 2, objective: D.below });
  }

  // ---- statistics + achievements (P8: vanilla StatList/StatFileWriter parity) --
  // The upstream client renders StatsScreen/AchievementsScreen + the toast purely
  // from S37 statistics packets + the chat.type.achievement broadcast, so the
  // server owns the whole registry: stat(name) increments, announces deltas,
  // mirrors stat.* scoreboard criteria, persists on the player, replays on boot.
  static ACH = {
    openInventory: null, mineWood: 'openInventory', buildWorkBench: 'mineWood',
    buildPickaxe: 'buildWorkBench', buildFurnace: 'buildPickaxe', acquireIron: 'buildFurnace',
    buildHoe: 'buildWorkBench', makeBread: 'buildHoe', bakeCake: 'buildHoe',
    buildBetterPickaxe: 'buildPickaxe', cookFish: 'buildFurnace', onARail: 'acquireIron',
    buildSword: 'buildWorkBench', killEnemy: 'buildSword', killCow: 'buildSword',
    flyPig: 'killCow', snipeSkeleton: 'killEnemy', diamonds: 'acquireIron',
    diamondsToYou: 'diamonds', portal: 'diamonds', ghast: 'portal', blazeRod: 'portal',
    potion: 'blazeRod', theEnd: 'blazeRod', theEnd2: 'theEnd', enchantments: 'diamonds',
    overkill: 'enchantments', bookcase: 'enchantments', breedCow: 'killCow',
    spawnWither: 'theEnd2', killWither: 'spawnWither', fullBeacon: 'killWither',
    exploreAllBiomes: 'theEnd', overpowered: 'buildBetterPickaxe',
  };
  statInit() {
    if (!this.stats) this.stats = {};
    if (!this.achs) this.achs = new Set();
    return this.stats;
  }
  statGet(name) { return (this.stats && this.stats[name]) | 0; }
  stat(name, n = 1) {
    // vanilla StatFileWriter: increment, announce the delta, mirror criteria
    const S = this.statInit();
    const v = (((S[name] | 0) + n) | 0);
    S[name] = v;
    try { this.send({ name: 'statistics', entries: [{ name, value: v }] }); } catch {}
    try { this.scoreAuto(name, String(this.game.username || 'Player'), v); } catch {}
    this.markDirty();
    return v;
  }
  statSendAll() {
    // StatsScreen/AchievementsScreen open with client_command(1): full replay
    const S = this.statInit();
    const entries = Object.entries(S).map(([name, value]) => ({ name, value }));
    if (entries.length) try { this.send({ name: 'statistics', entries }); } catch {}
  }
  achUnlock(id) {
    // vanilla parent gate (diamondsToYou is MP-only: never unlocks here)
    const T = LocalServer.ACH;
    if (!T || !(id in T)) return false;
    this.statInit();
    if (this.achs.has(id) || id === 'diamondsToYou') return false;
    const p = T[id];
    if (p && !this.achs.has(p)) return false;
    this.achs.add(id);
    this.stat('achievement.' + id, 1);
    const me = String(this.game.username || 'Player');
    try {
      this.send({
        name: 'chat',
        message: JSON.stringify({ translate: 'chat.type.achievement', with: [{ text: me }, { translate: 'achievement.' + id, hoverEvent: { action: 'show_achievement', value: 'achievement.' + id } }] }),
        position: 0,
      });
    } catch {}
    this.markDirty();
    return true;
  }
  onAcquire(id) {
    // shared pickup/smelt-take trigger (diamonds, iron, blaze rod, leather)
    try {
      if (id === 264) this.achUnlock('diamonds');
      else if (id === 265) this.achUnlock('acquireIron');
      else if (id === 369) this.achUnlock('blazeRod');
      else if (id === 334) this.achUnlock('killCow');
    } catch {}
  }
  countId(id, dmg = -1) {
    // player-held count of an item (main + cursor; grids excluded for craft math)
    let n = 0;
    try {
      for (const s of this.sinv.main) if (s && s.id === id && (dmg < 0 || (s.damage | 0) === (dmg | 0))) n += (s.count | 0) || 1;
      const c = this.sinv.cursor;
      if (c && c.id === id && (dmg < 0 || (c.damage | 0) === (dmg | 0))) n += (c.count | 0) || 1;
    } catch {}
    return n;
  }
  onCraftTake(id, n, damage) {
    // crafting-table / 2x2 output take (vanilla counts each crafted item)
    try {
      if (!isFinite(id) || !(n > 0)) return;
      this.playSoundEvent263('entity.item.pickup', this.pos.x, this.pos.y, this.pos.z, 0.5, 0.8 + Math.random() * 0.4);
      this.stat('stat.craftItem.' + id, n);
      if (id === 58) this.achUnlock('buildWorkBench');
      else if (id === 270) this.achUnlock('buildPickaxe');
      else if (id === 274 || id === 257 || id === 285 || id === 278) this.achUnlock('buildBetterPickaxe');
      else if (id === 61) this.achUnlock('buildFurnace');
      else if (id === 290 || id === 291 || id === 292 || id === 293) this.achUnlock('buildHoe');
      else if (id === 297) this.achUnlock('makeBread');
      else if (id === 354) this.achUnlock('bakeCake');
      else if (id === 268 || id === 272 || id === 267 || id === 283 || id === 276) this.achUnlock('buildSword');
      else if (id === 47) this.achUnlock('bookcase');
      else if (id === 322 && ((damage | 0) === 1)) this.achUnlock('overpowered');
    } catch {}
  }
  takeSnap(kind) {
    // output-slot snapshot before a window click (craft / furnace / brew)
    try {
      const w = this.openWin && this.openWin.win;
      if (!w) return null;
      if (kind === 'craft') {
        const o = w.container[0];
        if (o && (o.count | 0) > 0) return { kind, id: o.id, dmg: o.damage | 0, before: this.countId(o.id) };
      } else if (kind === 'smelt') {
        const o = w.container[2];
        if (o && (o.count | 0) > 0) {
          // remember which furnace made it: blast furnace pays 2x XP (vanilla)
          let mul = 1;
          try { const fk = this.openWin && this.openWin.furnaceKey; const ff = fk && this.furnaces && this.furnaces.get(fk); if (ff && ff.kind === 'blast') mul = 2; } catch {}
          return { kind, id: o.id, dmg: o.damage | 0, before: this.countId(o.id), xpMul: mul, xp: o.smeltXp || 0 };
        }
      } else if (kind === 'brew') {
        return { kind, before: [0, 1, 2].map((i) => w.container[i] ? { id: w.container[i].id, dmg: w.container[i].damage | 0, n: this.countId(w.container[i].id, w.container[i].damage | 0) } : null) };
      }
    } catch {}
    return null;
  }
  takeFire(snap) {
    // player-delta after the click = items actually taken (grids excluded)
    try {
      if (!snap) return;
      if (snap.kind === 'craft') {
        const n = this.countId(snap.id) - snap.before;
        if (n > 0) this.onCraftTake(snap.id, n, snap.dmg);
      } else if (snap.kind === 'smelt') {
        const n = this.countId(snap.id) - snap.before;
        if (n > 0) this.onTakeSmelt(snap.id, n, snap.xpMul || 1, snap.xp || 0);
      } else if (snap.kind === 'brew') {
        for (const b of snap.before) {
          if (!b) continue;
          if (this.countId(b.id, b.dmg) - b.n > 0 && b.id === 373) this.achUnlock('potion');
        }
      }
    } catch {}
  }
  onTakeSmelt(id, n, xpMul = 1, xpOverride = 0) {
    // furnace output take (vanilla: smelting completion triggers).
    // XP is granted on take, in fractional recipe amounts held in a bank.
    // Blast-furnace output pays 2x (vanilla).
    try {
      if (!(n > 0)) return;
      let xp = xpOverride || { 1: 0.1, 20: 0.1, 5: 0.2, 265: 0.7, 266: 1.0, 351: 0.35, 320: 0.35, 364: 0.35, 366: 0.35, 350: 0.35, 393: 0.35, 263: 0.15, 2408: 0.15, 336: 0.35, 19: 0.35, 6: 0.15, 712: 1.0 }[id] || 0;
      if (!xp) {
        const full = ensureFull263(this);
        for (const k of ['smelting', 'blasting', 'smoking', 'campfire']) {
          const hit = (full.cooking[k] || []).find((r) => r.result && r.result.id === (id | 0));
          if (hit && hit.xp) { xp = hit.xp; break; }
        }
      }
      if (xp > 0) {
        this._smeltXp = (this._smeltXp || 0) + xp * n * (xpMul || 1);
        const whole = Math.floor(this._smeltXp);
        if (whole > 0) { this._smeltXp -= whole; this.addXp(whole); }
      }
      if (id === 350) this.achUnlock('cookFish');
      if (id === 265 || id === 264 || id === 369 || id === 334) this.onAcquire(id);
    } catch {}
  }
  onMobKilledByPlayer(m) {
    // single funnel for player-caused kills (mobs.kill pk=1: melee, bows)
    try {
      if (!m) return;
      this.stat('stat.mobKills');
      this.stat('stat.killEntity.' + m.type);
      if (m.type === 64) this.achUnlock('killWither');
      else if (m.type === 50 || m.type === 51 || m.type === 52 || m.type === 54 || m.type === 55 || m.type === 56 || m.type === 57 || m.type === 58 || m.type === 59 || m.type === 60 || m.type === 61 || m.type === 62 || m.type === 63 || m.type === 66 || m.type === 67 || m.type === 68) this.achUnlock('killEnemy');
    } catch {}
  }
  exploreBiome() {
    // Adventuring Time (vanilla: every 1.8 overworld biome incl. mutations)
    try {
      const bx = Math.floor(this.pos.x), bz = Math.floor(this.pos.z);
      if (this.exploreKey === bx + ',' + bz) return;
      this.exploreKey = bx + ',' + bz;
      const b = this.gen.biomeAt(bx, bz);
      if (!this.visited) this.visited = new Set();
      if (this.visited.has(b)) return;
      this.visited.add(b);
      this.markDirty();
      const ALL = [0, 1, 2, 3, 4, 5, 6, 7, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 129, 130, 131, 132, 133, 134, 135, 140, 141, 142, 143, 144, 145, 146, 147, 148, 149, 151, 155, 156, 157, 158, 160, 161, 162, 163, 164, 165, 166, 167];
      if (ALL.every((x) => this.visited.has(x))) this.achUnlock('exploreAllBiomes');
    } catch {}
  }

 cmdScore(a) {
    // /scoreboard objectives ... | players ... | teams ... (vanilla 1.8 SP subset)
    const S = this.scoreInit();
    const sub = (a[0] || '').toLowerCase(), op = (a[1] || '').toLowerCase();
    const me = this.game.username || 'Player';
    if (sub === 'objectives') {
      if (op === 'add') {
        const [name, criteria, ...rest] = a.slice(2);
        if (!name || !criteria) { this.chat('§e/scoreboard objectives add <name> <criteria> [display]'); return; }
        if (name.length > 16) { this.chat('§cObjective name too long (max 16).'); return; }
        if (S.objectives.has(name)) { this.chat('§cObjective already exists.'); return; }
        S.objectives.set(name, { display: rest.join(' ') || name, criteria });
        this.send({ name: 'scoreboard_objective', objective: name, action: 0, displayText: rest.join(' ') || name, type: 'integer' });
        this.markDirty();
      } else if (op === 'remove') {
        const name = a[2];
        if (!name || !S.objectives.has(name)) { this.chat('§cUnknown objective.'); return; }
        S.objectives.delete(name); S.scores.delete(name);
        for (const k of ['list', 'sidebar', 'below']) if (S.display[k] === name) S.display[k] = null;
        this.send({ name: 'scoreboard_objective', objective: name, action: 1 });
        this.send({ name: 'scoreboard_display_objective', position: 0, objective: '' });
        this.send({ name: 'scoreboard_display_objective', position: 1, objective: '' });
        this.send({ name: 'scoreboard_display_objective', position: 2, objective: '' });
        if (S.display.list) this.send({ name: 'scoreboard_display_objective', position: 0, objective: S.display.list });
        if (S.display.sidebar) this.send({ name: 'scoreboard_display_objective', position: 1, objective: S.display.sidebar });
        if (S.display.below) this.send({ name: 'scoreboard_display_objective', position: 2, objective: S.display.below });
        this.markDirty();
      } else if (op === 'setdisplay') {
        const slot = (a[2] || '').toLowerCase(), name = a[3] || '';
        const pos = slot === 'list' ? 0 : slot === 'sidebar' ? 1 : slot === 'belowname' ? 2 : -1;
        if (pos < 0) { this.chat('§e/scoreboard objectives setdisplay <list|sidebar|belowName> [objective]'); return; }
        if (name && !S.objectives.has(name)) { this.chat('§cUnknown objective.'); return; }
        S.display[pos === 0 ? 'list' : pos === 1 ? 'sidebar' : 'below'] = name || null;
        this.send({ name: 'scoreboard_display_objective', position: pos, objective: name || '' });
        this.markDirty();
      } else if (op === 'list' || !op) {
        if (!S.objectives.size) { this.chat('§eNo objectives.'); return; }
        for (const [name, o] of S.objectives) this.chat('§e' + name + ': ' + o.display + ' (' + o.criteria + ')');
      } else this.chat('§e/scoreboard objectives <add|remove|setdisplay|list>');
    } else if (sub === 'players') {
      if (op === 'set' || op === 'add' || op === 'remove') {
        const [player, obj, vS] = a.slice(2);
        const v = parseInt(vS);
        if (!player || !obj || !isFinite(v)) { this.chat('§e/scoreboard players ' + op + ' <player> <objective> <n>'); return; }
        if (!S.objectives.has(obj)) { this.chat('§cUnknown objective.'); return; }
        const cur = (S.scores.get(obj) && S.scores.get(obj).get(player)) || 0;
        this.scoreSet(obj, player, op === 'set' ? v : op === 'add' ? cur + v : cur - v);
      } else if (op === 'reset') {
        const [player, obj] = a.slice(2);
        if (!player) { this.chat('§e/scoreboard players reset <player> [objective]'); return; }
        if (obj) {
          if (S.scores.get(obj)) S.scores.get(obj).delete(player);
          this.send({ name: 'scoreboard_score', itemName: player, action: 1, scoreName: obj });
        } else {
          for (const m of S.scores.values()) m.delete(player);
          this.send({ name: 'scoreboard_score', itemName: player, action: 1, scoreName: '' });
        }
        this.markDirty();
      } else if (op === 'list') {
        const player = a[2];
        if (player) {
          let any = false;
          for (const [obj, m] of S.scores) if (m.has(player)) { this.chat('§e' + obj + ' = ' + m.get(player)); any = true; }
          if (!any) this.chat('§eNo scores for ' + player + '.');
        } else if (!S.scores.size) this.chat('§eNo scores set.');
        else for (const [obj, m] of S.scores) for (const [p, v] of m) this.chat('§e' + p + ' ' + obj + ' = ' + v);
     } else this.chat('§e/scoreboard players <set|add|remove|reset|list>');
      void me;
    } else if (sub === 'teams') {
      // vanilla 1.8: add/remove/join/leave/option/empty/list (no PvP in SP,
      // so friendlyfire is stored + synced but has nothing to gate yet)
      if (op === 'add') {
        const [name, ...rest] = a.slice(2);
        if (!name) { this.chat('§e/scoreboard teams add <team> [display...]'); return; }
        if (name.length > 16) { this.chat('§cTeam name too long (max 16).'); return; }
        if (S.teams.has(name)) { this.chat('§cTeam already exists.'); return; }
        S.teams.set(name, { display: rest.join(' ') || name, prefix: '', suffix: '', ff: 1, nv: 'always', color: -1, players: new Set() });
        this.scoreTeamSend(name, 0, []);
        this.markDirty();
      } else if (op === 'remove') {
        const name = a[2];
        if (!name || !S.teams.has(name)) { this.chat('§cUnknown team.'); return; }
        S.teams.delete(name);
        this.scoreTeamSend(name, 1, []);
        this.markDirty();
      } else if (op === 'join') {
        const [name, player] = a.slice(2);
        if (!name || !S.teams.has(name)) { this.chat('§e/scoreboard teams join <team> [player]'); return; }
        const p = player || me;
        for (const t of S.teams.values()) t.players.delete(p); // vanilla: one team per player
        S.teams.get(name).players.add(p);
        this.scoreTeamSend(name, 3, [p]);
        this.markDirty();
      } else if (op === 'leave') {
        const p = a[2] || me;
        let left = false;
        for (const [name, t] of S.teams) {
          if (t.players.delete(p)) { this.scoreTeamSend(name, 4, [p]); left = true; }
        }
        if (!left) this.chat('§e' + p + ' is on no team.');
        else this.markDirty();
      } else if (op === 'empty') {
        const name = a[2];
        const t = name && S.teams.get(name);
        if (!t) { this.chat('§e/scoreboard teams empty <team>'); return; }
        const ps = [...t.players];
        t.players.clear();
        if (ps.length) this.scoreTeamSend(name, 4, ps);
        this.markDirty();
      } else if (op === 'option') {
        const [name, opt, ...rest] = a.slice(2);
        const t = name && S.teams.get(name);
        if (!t) { this.chat('§e/scoreboard teams option <team> <color|friendlyfire|nametagvisibility|prefix|suffix> <value>'); return; }
        const v = rest.join(' ');
        const o = (opt || '').toLowerCase();
        if (o === 'color') {
          const COLORS = { black: 0, dark_blue: 1, dark_green: 2, dark_aqua: 3, dark_red: 4, dark_purple: 5, gold: 6, gray: 7, dark_gray: 8, blue: 9, green: 10, aqua: 11, red: 12, light_purple: 13, yellow: 14, white: 15, reset: -1 };
          if (!(v.toLowerCase() in COLORS)) { this.chat('§cBad color (black..white, reset).'); return; }
          t.color = COLORS[v.toLowerCase()];
        } else if (o === 'friendlyfire') {
          if (v !== 'true' && v !== 'false') { this.chat('§cUse true/false.'); return; }
          t.ff = v === 'true' ? 1 : 0;
        } else if (o === 'nametagvisibility' || o === 'nametagvisiblity') {
          if (!['always', 'never', 'hideforotherteams', 'hideforownteam'].includes(v.toLowerCase())) { this.chat('§cUse always/never/hideForOtherTeams/hideForOwnTeam.'); return; }
          t.nv = v.toLowerCase() === 'hideforotherteams' ? 'hideForOtherTeams' : v.toLowerCase() === 'hideforownteam' ? 'hideForOwnTeam' : v.toLowerCase();
        } else if (o === 'prefix' || o === 'suffix') {
          t[o] = v.slice(0, 16);
        } else { this.chat('§e/scoreboard teams option <team> <color|friendlyfire|nametagvisibility|prefix|suffix> <value>'); return; }
        this.scoreTeamSend(name, 2, []);
        this.markDirty();
      } else if (op === 'list' || !op) {
        const name = a[2];
        if (name) {
          const t = S.teams.get(name);
          if (!t) { this.chat('§cUnknown team.'); return; }
          this.chat('§e' + name + ': ' + t.display + ' [' + [...t.players].join(', ') + ']');
        } else if (!S.teams.size) this.chat('§eNo teams.');
        else for (const [n, t] of S.teams) this.chat('§e' + n + ': ' + t.display + ' (' + t.players.size + ' players)');
      } else this.chat('§e/scoreboard teams <add|remove|join|leave|option|empty|list>');
    } else this.chat('§e/scoreboard <objectives|players> ...');
  }

  scoreTeamSend(name, mode, players) {
    // mode 0 create (fields + members), 1 remove, 2 option-update, 3 join, 4 leave/empty
    const S = this.scoreInit();
    const t = S.teams.get(name);
    const p = { name: 'scoreboard_team', team: name, mode };
    if (mode === 0 || mode === 2) {
      p.displayName = t ? t.display : name; p.prefix = (t && t.prefix) || ''; p.suffix = (t && t.suffix) || '';
      p.friendlyFire = (t && t.ff) || 0; p.nameTagVisibility = (t && t.nv) || 'always'; p.color = (t && t.color) ?? -1;
    }
    if (mode === 0 || mode === 3 || mode === 4) p.players = players;
    this.send(p);
  }
  // ---- villagers (trading; 1.8 professions + tier unlocks) ----
  static TRADE_TABLE = [
    [[[296,20, 0,0, 388,1]], [[392,16, 0,0, 388,1]], [[388,1, 0,0, 297,4]]],
    [[[339,24, 0,0, 388,1]], [[388,4, 0,0, 345,1]], [[388,8, 0,0, 403,1]]],
    [[[367,36, 0,0, 388,1]], [[266,8, 0,0, 388,1]], [[388,1, 0,0, 331,2]]],
    [[[263,16, 0,0, 388,1]], [[265,8, 0,0, 388,1]], [[388,7, 0,0, 276,1]]],
    [[[319,15, 0,0, 388,1]], [[363,15, 0,0, 388,1]], [[388,1, 0,0, 320,5]]],
  ];
  tradeExpand(prof, tier) {
    return (LocalServer.TRADE_TABLE[prof][tier] || []).map(([aId, aN, bId, bN, oId, oN]) => ({
      a: { id: aId, count: aN, damage: 0, nbt: null },
      b: bId ? { id: bId, count: bN, damage: 0, nbt: null } : null,
      out: oId === 403
        ? { id: 403, count: 1, damage: 0, nbt: { StoredEnchantments: [{ id: 16, lvl: 1 }] } }
        : { id: oId, count: oN, damage: 0, nbt: null },
      uses: 0, max: 7, disabled: false,
    }));
  }
  openTrade(id) {
    const m = this.mobs && this.mobs.list.get(id);
    if (!m || m.type !== 120) return;
    if (this.openWin) this.onCloseWindow({ windowId: this.openWin.id });
    const prof = m.prof ?? 0;
    const win = new ContainerWindow(this.sinv.game, 12, 'minecraft:villager', 'Villager', 3, 0);
    win.container = [null, null, null];
    this.openWin = { win, id: 12, villagerId: id, sel: 0, prof, tier: 0, trades: this.tradeExpand(prof, 0) };
    this.send({ name: 'open_window', windowId: 12, inventoryType: 'minecraft:villager', windowTitle: chatJson('Villager'), slotCount: 3 });
    this.send({ name: 'window_items', windowId: 12, items: [null, null, null] });
    this.sendTrades();
    // talking to a villager (vanilla stat)
    try { this.stat('stat.talkedToVillager'); } catch {}
  }
  sendTrades() {
    const o = this.openWin;
    if (!o || o.villagerId === undefined) return;
    const w = new Writer();
    w.i32(o.id).u8(o.trades.length);
    for (const t of o.trades) {
      w.slot(t.a).slot(t.out);
      w.bool(!!t.b);
      if (t.b) w.slot(t.b);
      w.bool(t.disabled).i32(t.uses).i32(t.max);
    }
    this.send({ name: 'custom_payload', channel: 'MC|TrList', data: w.build() });
  }
  tradeMatch(t) {
    const c = this.openWin.win.container;
    if (!t || t.disabled || t.uses >= t.max) return false;
    if (!c[0] || c[0].id !== t.a.id || c[0].count < t.a.count) return false;
    if (t.b && (!c[1] || c[1].id !== t.b.id || c[1].count < t.b.count)) return false;
    return true;
  }
  tradeRecompute() {
    const o = this.openWin;
    if (!o || o.villagerId === undefined) return;
    const t = o.trades[o.sel];
    o.win.container[2] = this.tradeMatch(t)
      ? { id: t.out.id, count: t.out.count, damage: t.out.damage || 0, nbt: t.out.nbt ? JSON.parse(JSON.stringify(t.out.nbt)) : null }
      : null;
  }
  tradeTake() {
    const o = this.openWin;
    if (!o || o.villagerId === undefined) return;
    const t = o.trades[o.sel];
    if (!this.tradeMatch(t)) return;
    const c = o.win.container;
    if (!this.isCreative()) {
      c[0].count -= t.a.count;
      if (c[0].count <= 0) c[0] = null;
      if (t.b && c[1]) { c[1].count -= t.b.count; if (c[1].count <= 0) c[1] = null; }
    }
    const out = { id: t.out.id, count: t.out.count, damage: t.out.damage || 0, nbt: t.out.nbt ? JSON.parse(JSON.stringify(t.out.nbt)) : null };
    t.uses++;
    if (t.uses >= t.max) t.disabled = true;
    if (o.sel === o.trades.length - 1 && o.tier + 1 < LocalServer.TRADE_TABLE[o.prof].length) {
      o.tier++;
      o.trades.push(...this.tradeExpand(o.prof, o.tier));
    }
    if (!this.sinv.cursor) this.sinv.cursor = out;
    else this.addToPlayer(out);
    this.tradeRecompute();
    this.sendTrades();
    const items = [];
    for (let i = 0; i < o.win.slots.length; i++) items.push(o.win.get(i));
    this.send({ name: 'window_items', windowId: o.id, items });
    this.send({ name: 'set_slot', windowId: -1, slot: -1, item: (this.sinv.cursor && this.sinv.cursor.count > 0 ? this.sinv.cursor : null) });
    this.syncInventory();
    // talking + trading stats (vanilla)
    try { this.stat('stat.tradedWithVillager'); } catch {}
    this.playSoundEvent263('entity.villager.yes', this.pos.x, this.pos.y, this.pos.z, 1, 1);
  }
  closeTrade(id) {
    const o = this.openWin;
    if (!o || o.villagerId !== id) return;
    this.onCloseWindow({ windowId: o.id });
    this.send({ name: 'close_window', windowId: o.id });
  }

  onChat(msg) {
    if (!msg) return;
    if (msg.startsWith('/')) { this.onCommand(msg.slice(1)); return; }
    this.chat('§7<' + this.game.username + '>§f ' + msg);
  }

  cmdPos(xs, ys, zs) {
    // command coords with vanilla ~ relative support (bare ~ = current)
    const p = (s, c) => s.startsWith('~') ? c + (s.length > 1 ? parseFloat(s.slice(1)) || 0 : 0) : parseFloat(s);
    return [Math.floor(p(xs, this.pos.x)), Math.floor(p(ys, this.pos.y)), Math.floor(p(zs, this.pos.z))];
  }

  onCommand(line) {
    // Marks everything routed through the dispatcher as command feedback so
    // chat() can honour sendCommandFeedback. Nested calls (/execute) keep the
    // depth, and the finally restores it on any throw.
    this._cmdDepth = (this._cmdDepth | 0) + 1;
    try { return this._onCommand(line); } finally { this._cmdDepth--; }
  }

  _onCommand(line) {
    const [cmd, ...rest] = line.split(' ');
    // survival commands need cheats (world flag or LAN screen); only
    // help/seed are permission-0 (vanilla commands.generic.permission)
    if (this.gameMode === 0 && !this.allowCheats && !new Set(['help', 'seed']).has(cmd.toLowerCase())) {
      this.chat('§cYou do not have permission to use this command.');
      return;
    }
    const arg = rest.join(' ');
    // A mod command runs before the built-in switch. true means the mod
    // answered, so the game does not print "Unknown command".
    try { if (runModCommand(cmd.toLowerCase(), rest, (t) => this.chat(String(t)))) return; } catch {}
    switch (cmd.toLowerCase()) {
     case 'help':
        this.chat('§e/gamemode · /time · /weather · /toggledownfall · /gamerule · /setblock · /fill · /clone · /testfor(block) · /effect · /enchant · /clear · /xp · /achievement · /testforblocks · /spawnpoint · /setworldspawn · /summon · /spreadplayers · /particle · /playsound · /execute · /scoreboard · /say · /me · /tellraw · /title · /worldborder · /list · /tp · /seed · /difficulty · /give · /kill · /save');
        break;
      case 'seed': this.chat('§eSeed: ' + this.seed); break;
      case 'gamemode': case 'gm': {
        const m = arg.toLowerCase();
        const gm = (m === '1' || m === 'c' || m === 'creative') ? 1
          : (m === '2' || m === 'a' || m === 'adventure') ? 2
          : (m === '3' || m === 'sp' || m === 'spectator') ? 3 : 0;
        this.gameMode = gm;
        this.game.gameMode = gm;
        this.game.applyGameMode();
        this.send({ name: 'game_state_change', reason: 3, value: gm });
        this.send({ name: 'abilities', flags: gm === 1 ? 15 : gm === 3 ? 7 : 0, flyingSpeed: 0.05, walkingSpeed: 0.1 });
        this.sinv.game.player.creative = gm === 1;
        this.chat('§eGamemode: ' + (gm === 1 ? 'creative' : gm === 2 ? 'adventure' : gm === 3 ? 'spectator' : 'survival'));
        break;
      }
      case 'time': {
        const parts = arg.trim().split(/\s+/);
        if (parts[0] === 'query') {
          const q = parts[1];
          if (q === 'day') this.chat('§eIt is day ' + Math.floor(this.age / 24000));
          else if (q === 'daytime') this.chat('§eThe time is ' + Math.floor(((this.time % 24000) + 24000) % 24000));
          else if (q === 'gametime') this.chat('§eThe game time is ' + Math.floor(this.age));
          else this.chat('§e/time query <day|daytime|gametime>');
          break;
        }
        const v = parts[0] === 'set' ? parts[1] : parts[0];
        const named = { day: 1000, noon: 6000, night: 13000, midnight: 18000 };
        let t = null;
        if (v in named) t = named[v];
        else if (/^-?\d+$/.test(v || '')) t = parseInt(v, 10);
        if (t === null) { this.chat('§e/time set <day|noon|night|midnight|<n>>'); break; }
        this.time = ((t % 24000) + 24000) % 24000;
        this.send({ name: 'update_time', age: this.age, time: Math.floor(this.time) });
        this.chat('§eSet the time to ' + Math.floor(this.time));
        break;
      }
      case 'tp': {
        // vanilla ~-relative support (blocks + chat): bare numbers keep the
        // legacy exact path, any ~ resolves against the sender position.
        // Leading @-selector (vanilla): /tp @e[...] <x> <y> <z> moves matches.
        const a = arg.split(' ').filter((s) => s.length);
        const selA = a.length ? this.cmdbParseSel(String(a[0])) : null;
        if (selA) {
          if (selA.kind === 'e') {
            const rest = a.slice(1);
            if (!rest.length) { this.chat('§e/tp <x> <y> <z>'); break; }
            const hits = this.cmdbQuery(selA, this.pos.x, this.pos.y, this.pos.z);
            if (!hits.length) { this.chat('§cNo entities matched.'); break; }
            let x, y, z;
            if (rest.some((s) => s.startsWith('~'))) [x, y, z] = rest.length === 2 ? this.cmdPos(rest[0], '~', rest[1]) : this.cmdPos(rest[0], rest[1], rest[2]);
            else { const nums = rest.map(Number); [x, y, z] = nums.length === 2 ? [nums[0], this.pos.y, nums[1]] : nums; }
            if (![x, y, z].every(isFinite)) { this.chat('§e/tp <x> <y> <z>'); break; }
            let n = 0;
            for (const h of hits) {
              try {
                if (h.player) { this.pos.x = x + 0.5; this.pos.z = z + 0.5; this.pos.y = y; this.game.handlePacket({ name: 'position', x: this.pos.x, y: this.pos.y, z: this.pos.z, yaw: this.pos.yaw, pitch: this.pos.pitch, flags: 0 }); n++; }
                else if (h.m) { h.m.x = x + 0.5; h.m.y = y; h.m.z = z + 0.5; this.send({ name: 'entity_teleport', entityId: h.m.id, x: h.m.x, y: h.m.y, z: h.m.z, yaw: h.m.yaw || 0, pitch: 0, onGround: h.m.onGround }); n++; }
              } catch {}
            }
            this.chat(n ? '§eTeleported ' + n + ' entit' + (n === 1 ? 'y.' : 'ies.') : '§cNo entities matched.');
            break;
          }
          if (!this.cmdbPlayerTarget(selA, this.pos.x, this.pos.y, this.pos.z)) { this.chat('§cNo player matched.'); break; }
          a.shift();
        } else if (a.length && a[0].toLowerCase() === String(this.game.username || 'Player').toLowerCase()) a.shift();
        if (a.length >= 2) {
          let x, y, z;
          if (a.some((s) => s.startsWith('~'))) [x, y, z] = a.length === 2 ? this.cmdPos(a[0], '~', a[1]) : this.cmdPos(a[0], a[1], a[2]);
          else { const nums = a.map(Number); [x, y, z] = nums.length === 2 ? [nums[0], this.pos.y, nums[1]] : nums; }
          if ([x, y, z].every(isFinite)) {
            this.pos.x = x + 0.5; this.pos.z = z + 0.5; this.pos.y = y;
            this.game.handlePacket({ name: 'position', x: this.pos.x, y: this.pos.y, z: this.pos.z, yaw: this.pos.yaw, pitch: this.pos.pitch, flags: 0 });
            break;
          }
        }
        this.chat('§e/tp <x> <y> <z>');
        break;
      }
      case 'difficulty': {
        if (this.hardcore) { this.chat('§cDifficulty is locked in hardcore.'); break; }
        // 1.8 names (+ p/e/n/h shorts) or 0-3, like CommandDifficulty
        const dn = arg.trim().toLowerCase();
        const d = (dn === 'peaceful' || dn === 'p') ? 0 : (dn === 'easy' || dn === 'e') ? 1
          : (dn === 'normal' || dn === 'n') ? 2 : (dn === 'hard' || dn === 'h') ? 3
          : (/^[0-3]$/.test(dn) ? parseInt(dn, 10) : NaN);
        if (d >= 0 && d <= 3) {
          this.difficulty = d; this.game.difficulty = d;
          this.chat('§eSet difficulty to ' + ['peaceful', 'easy', 'normal', 'hard'][d]);
          if (d === 0 && this.mobs) { try { this.mobs.despawnHostiles(); } catch {} }
          try { this.markDirty(); } catch {}
        } else this.chat('§e/difficulty <peaceful|easy|normal|hard|0-3>');
        break;
      }
      case 'give': {
        // /give <id> [n] [damage] [nbt-json] (vanilla NBT enables CanDestroy/CanPlaceOn tools)
        const sp = arg.indexOf('{');
        const head = (sp < 0 ? arg : arg.slice(0, sp)).trim().split(' ');
        const [idS, nS, dmgS] = head;
        // a number, a vanilla name, a flat mod name (api_gem) or a qualified
        // mod id (api-test:api_gem) all resolve through one lookup
        const id = this.itemIdByName(idS);
        const n = Math.min(64, parseInt(nS) || 1);
        const dmg = parseInt(dmgS) || 0;
        if (!isFinite(id) || id < 0) { this.chat('§e/give <id|name> [n] [damage] [{nbt}]'); break; }
        let nbt = null;
        if (sp >= 0) { try { nbt = JSON.parse(arg.slice(sp)); } catch { this.chat('§cBad NBT JSON.'); break; } }
        const item = this.normalizeItem263({ id, count: n, damage: dmg, nbt });
        // add via server inventory then sync
        const max = this.stackSize.get(id) || 64;
        let left = n;
        for (let i = 0; i < 36 && left > 0; i++) {
          const s = this.sinv.main[i];
          if (s && s.id === id && (s.damage | 0) === dmg && ((s.nbt == null) === (nbt == null)) && s.count < max) { const k = Math.min(max - s.count, left); s.count += k; left -= k; }
        }
        while (left > 0) {
          const e = this.sinv.main.findIndex((s) => !s);
          if (e < 0) break;
          const k = Math.min(max, left);
          this.sinv.main[e] = this.normalizeItem263({ id, count: k, damage: dmg, nbt: nbt ? JSON.parse(JSON.stringify(nbt)) : null });
          left -= k;
        }
        this.syncInventory();
        void item;
        this.chat('§eGave ' + (n - left) + ' ' + this.itemLabel(id) + ' to ' + (this.game.username || 'player'));
        break;
      }
      case 'kill': {
        const ka = arg.split(' ').filter((s) => s.length);
        const ksel = ka.length ? this.cmdbParseSel(String(ka[0])) : null;
        if (ksel && ksel.kind === 'e') {
          const hits = this.cmdbQuery(ksel, this.pos.x, this.pos.y, this.pos.z);
          let n = 0;
          for (const h of hits) {
            try {
              if (h.player) { this.hurtCd = 0; this.damage(1000, 'void'); n++; }
              else if (h.m) { this.mobs.kill(h.m.id, 0, 0); n++; }
            } catch {}
          }
          this.chat(n ? '§eKilled ' + n + '.' : '§cNo entities matched.');
          break;
        }
        if (ksel && !this.cmdbPlayerTarget(ksel, this.pos.x, this.pos.y, this.pos.z)) { this.chat('§cNo player matched.'); break; }
        this.damage(1000, 'void');
        break;
      }
      case 'weather': {
        // /weather <clear|rain|thunder> [seconds] (vanilla; thunder implies rain)
        const [mode, sS] = arg.split(' ');
        const secs = Math.max(1, Math.min(1000000, parseInt(sS) || 300));
        if (mode === 'clear') { this.setWeather(false, false); this.rainT = secs * 20; }
        else if (mode === 'rain') { this.setWeather(true, false); this.rainT = secs * 20; this.thunderT = -12000 - ((Math.random() * 168000) | 0); }
        else if (mode === 'thunder') { this.setWeather(true, true); this.rainT = secs * 20; this.thunderT = secs * 20; }
        else { this.chat('§e/weather <clear|rain|thunder> [seconds]'); break; }
        this.chat('§eWeather: ' + mode + ' for ' + secs + 's.');
        break;
      }
      case 'toggledownfall': {
        if (this.raining) { this.setWeather(false, false); this.rainT = 12000 + ((Math.random() * 168000) | 0); }
        else { this.setWeather(true, this.thundering); this.rainT = 12000 + ((Math.random() * 12000) | 0); }
        this.chat('§eToggled weather.');
        break;
      }
      case 'gamerule': {
        // list, query, or set; per-rule type (boolean, or integer for
        // randomTickSpeed), like GameRules.setOrCreateGameRule
        const [rule, val] = arg.split(' ');
        if (!rule) { this.chat('§e' + Object.entries(this.rules).map(([k, v]) => k + ' = ' + v).join(', ')); break; }
        if (!(rule in this.rules)) { this.chat('§cUnknown gamerule: ' + rule); break; }
        const cur = this.rules[rule];
        if (val === undefined) { this.chat('§e' + rule + ' = ' + cur); break; }
        if (typeof cur === 'number') {
          if (!/^-?\d+$/.test(val)) { this.chat('§cInvalid value for gamerule ' + rule + ': ' + val); break; }
          this.rules[rule] = parseInt(val, 10);
        } else {
          if (val !== 'true' && val !== 'false') { this.chat('§cInvalid value for gamerule ' + rule + ': ' + val); break; }
          this.rules[rule] = val === 'true';
        }
        this.markDirty();
        this.chat('§e' + rule + ' = ' + this.rules[rule]);
        break;
      }
      case 'setblock': {
        // /setblock <x> <y> <z> <id> [meta] [replace|destroy|keep]
        const a = arg.split(' ');
        if (a.length < 4) { this.chat('§e/setblock <x> <y> <z> <id> [meta]'); break; }
        const [x, y, z] = this.cmdPos(a[0], a[1], a[2]);
        const id = parseInt(a[3]); if (!isFinite(id)) { this.chat('§e/setblock <x> <y> <z> <id> [meta]'); break; }
        const meta = parseInt(a[4]) || 0, mode = a[5] || 'replace';
        const cur = idOf(this.getBlock(x, y, z));
        if (mode === 'keep' && cur !== 0) break;
        if (mode === 'destroy' && cur !== 0) this.dropForBlock(cur, metaOf(this.getBlock(x, y, z)), x, y, z, null);
        this.setBlock(x, y, z, st(id, meta & 15));
        break;
      }
      case 'fill': {
        // /fill <x1> <y1> <z1> <x2> <y2> <z2> <id> [meta] [destroy|hollow|keep|outline|replace]
        const a = arg.split(' ');
        if (a.length < 7) { this.chat('§e/fill <x1> <y1> <z1> <x2> <y2> <z2> <id> [meta] [mode]'); break; }
        const [x1, y1, z1] = this.cmdPos(a[0], a[1], a[2]);
        const [x2, y2, z2] = this.cmdPos(a[3], a[4], a[5]);
        const id = parseInt(a[6]); if (!isFinite(id)) { this.chat('§e/fill: bad id'); break; }
        const meta = parseInt(a[7]) || 0, mode = a[8] || (isNaN(parseInt(a[7])) ? a[7] : 'replace') || 'replace';
        const xa = Math.min(x1, x2), xb = Math.max(x1, x2), ya = Math.min(y1, y2), yb = Math.max(y1, y2), za = Math.min(z1, z2), zb = Math.max(z1, z2);
        const vol = (xb - xa + 1) * (yb - ya + 1) * (zb - za + 1);
        if (vol > 32768) { this.chat('§cFill too big (' + vol + ' > 32768)'); break; }
        let n = 0;
        for (let x = xa; x <= xb; x++) for (let y = ya; y <= yb; y++) for (let z = za; z <= zb; z++) {
          const edge = x === xa || x === xb || y === ya || y === yb || z === za || z === zb;
          if ((mode === 'hollow' || mode === 'outline') && !edge) { if (mode === 'hollow' && idOf(this.getBlock(x, y, z)) !== 0) { this.setBlock(x, y, z, 0); n++; } continue; }
          if (mode === 'keep' && idOf(this.getBlock(x, y, z)) !== 0) continue;
          if (mode === 'destroy' && idOf(this.getBlock(x, y, z)) !== 0) this.dropForBlock(idOf(this.getBlock(x, y, z)), metaOf(this.getBlock(x, y, z)), x, y, z, null);
          this.setBlock(x, y, z, st(id, meta & 15), { noRS: true });
          n++;
        }
        this.chat('§eFilled ' + n + ' blocks.');
        break;
      }
      case 'testforblock': {
        const a = arg.split(' ');
        if (a.length < 4) { this.chat('§e/testforblock <x> <y> <z> <id> [meta]'); break; }
        const [x, y, z] = this.cmdPos(a[0], a[1], a[2]);
        const id = parseInt(a[3]), s = this.getBlock(x, y, z);
        const ok = idOf(s) === id && (a[4] === undefined || (parseInt(a[4]) | 0) === metaOf(s));
        this.chat(ok ? '§eBlock matches.' : '§cBlock does not match.');
        break;
      }
      case 'achievement': {
        // /achievement <give|take> <id> — direct grant/remove (give bypasses the
        // parent gate, like CommandAchievement -> triggerAchievement)
        const a = arg.trim().split(/\s+/);
        const mode = (a[0] || '').toLowerCase(), aid = a[1];
        const T = this.constructor.ACH;
        if (mode === 'list') { this.statInit(); this.chat('§e' + [...this.achs].sort().join(', ')); break; }
        if ((mode !== 'give' && mode !== 'take') || !aid) { this.chat('§e/achievement <give|take|list> <id>'); break; }
        if (!T || !(aid in T)) { this.chat('§cUnknown achievement: ' + aid); break; }
        this.statInit();
        if (mode === 'give') {
          if (this.achs.has(aid)) { this.chat('§eAchievement already unlocked.'); break; }
          this.achs.add(aid);
          this.stat('achievement.' + aid, 1);
          try {
            this.send({ name: 'chat', message: JSON.stringify({ translate: 'chat.type.achievement', with: [{ text: String(this.game.username || 'Player') }, { translate: 'achievement.' + aid, hoverEvent: { action: 'show_achievement', value: 'achievement.' + aid } }] }), position: 0 });
          } catch {}
          this.chat('§eGranted achievement ' + aid + '.');
        } else {
          this.achs.delete(aid);
          this.chat('§eRemoved achievement ' + aid + '.');
        }
        this.markDirty();
        break;
      }
      case 'testforblocks': {
        // /testforblocks <x1> <y1> <z1> <x2> <y2> <z2> <x> <y> <z> [masked|all]
        const a = arg.split(' ').filter((v) => v !== '');
        if (a.length < 9) { this.chat('§e/testforblocks <x1> <y1> <z1> <x2> <y2> <z2> <x> <y> <z> [masked|all]'); break; }
        const [x1, y1, z1] = this.cmdPos(a[0], a[1], a[2]);
        const [x2, y2, z2] = this.cmdPos(a[3], a[4], a[5]);
        const [dx, dy, dz] = this.cmdPos(a[6], a[7], a[8]);
        const mode = (a[9] || 'all').toLowerCase();
        if (mode !== 'all' && mode !== 'masked') { this.chat('§cUnknown mode: ' + a[9]); break; }
        const xa = Math.min(x1, x2), xb = Math.max(x1, x2), ya = Math.min(y1, y2), yb = Math.max(y1, y2), za = Math.min(z1, z2), zb = Math.max(z1, z2);
        const vol = (xb - xa + 1) * (yb - ya + 1) * (zb - za + 1);
        if (vol > 32768) { this.chat('§cRegion too big (' + vol + ' > 32768)'); break; }
        let bad = 0;
        for (let x = xa; x <= xb; x++) for (let y = ya; y <= yb; y++) for (let z = za; z <= zb; z++) {
          const src = this.getBlock(x, y, z);
          if (mode === 'masked' && idOf(src) === 0) continue;
          if (this.getBlock(dx + (x - xa), dy + (y - ya), dz + (z - za)) !== src) bad++;
        }
        this.chat(bad ? '§c' + bad + ' block(s) did not match.' : '§eSuccessfully compared the blocks.');
        break;
      }
      case 'clone': {
        // /clone <x1> <y1> <z1> <x2> <y2> <z2> <x> <y> <z> [masked|replace] [force|move|normal]
        const a = arg.split(' ');
        if (a.length < 9) { this.chat('§e/clone <x1> <y1> <z1> <x2> <y2> <z2> <x> <y> <z> [masked] [move]'); break; }
        const [x1, y1, z1] = this.cmdPos(a[0], a[1], a[2]);
        const [x2, y2, z2] = this.cmdPos(a[3], a[4], a[5]);
        const [dx, dy, dz] = this.cmdPos(a[6], a[7], a[8]);
        const masked = a[9] === 'masked', move = a[10] === 'move' || a[9] === 'move';
        const xa = Math.min(x1, x2), xb = Math.max(x1, x2), ya = Math.min(y1, y2), yb = Math.max(y1, y2), za = Math.min(z1, z2), zb = Math.max(z1, z2);
        const vol = (xb - xa + 1) * (yb - ya + 1) * (zb - za + 1);
        if (vol > 32768) { this.chat('§cClone too big (' + vol + ' > 32768)'); break; }
        const buf = [];
        for (let x = xa; x <= xb; x++) for (let y = ya; y <= yb; y++) for (let z = za; z <= zb; z++) {
          const s = this.getBlock(x, y, z);
          if (!masked || idOf(s) !== 0) buf.push([dx + (x - xa), dy + (y - ya), dz + (z - za), s]);
        }
        if (move) for (let x = xa; x <= xb; x++) for (let y = ya; y <= yb; y++) for (let z = za; z <= zb; z++) this.setBlock(x, y, z, 0, { noRS: true });
        for (const [x, y, z, s] of buf) this.setBlock(x, y, z, s, { noRS: true });
        this.chat('§eCloned ' + buf.length + ' blocks.');
        break;
      }
      case 'testfor': {
        // /testfor @e[...] (entities) or /testfor <x> <y> <z> <r> (blocks-era player check)
        const a = arg.split(' ').filter((s) => s.length);
        const tsel = a.length ? this.cmdbParseSel(String(a[0])) : null;
        if (tsel && tsel.kind === 'e') {
          const hits = this.cmdbQuery(tsel, this.pos.x, this.pos.y, this.pos.z);
          this.chat(hits.length ? '§eFound ' + hits.length + ' entit' + (hits.length === 1 ? 'y.' : 'ies.') : '§cNo entities matched.');
          break;
        }
        if (tsel) {
          const t = this.cmdbPlayerTarget(tsel, this.pos.x, this.pos.y, this.pos.z);
          this.chat(t ? '§eFound ' + t + '.' : '§cNo player found.');
          break;
        }
        const [x, y, z] = this.cmdPos(a[0], a[1], a[2]);
        const r = parseFloat(a[3]);
        const d2 = (x + 0.5 - this.pos.x) ** 2 + (y - this.pos.y) ** 2 + (z + 0.5 - this.pos.z) ** 2;
        this.chat(d2 <= r * r ? '§eFound ' + this.game.username + '.' : '§cNo player found.');
        break;
      }
      case 'effect': {
        // /effect clear | /effect <id> [seconds] [amplifier] (self only, single player)
        const a = arg.split(' ');
        if (a[0] === 'clear' || (a[1] === 'clear')) {
          const id = a[0] === 'clear' ? parseInt(a[1]) : parseInt(a[0]);
          if (isFinite(id)) this.clearFx(id); else for (const k of [...this.fx.keys()]) this.clearFx(k);
          this.chat('§eEffects cleared.');
          break;
        }
        const id = parseInt(a[0]);
        if (!isFinite(id)) { this.chat('§e/effect <id> [seconds] [amplifier] | clear'); break; }
        const secs = a[1] === undefined ? 30 : parseInt(a[1]), amp = parseInt(a[2]) || 0;
        this.addFx(id, secs <= 0 ? 1000000 : secs * 20, amp);
        this.chat('§eEffect ' + id + ' applied.');
        break;
      }
      case 'enchant': {
        // /enchant <id> [level] on the held item (vanilla: fits-item or book, clamped)
        const a = arg.split(' ');
        const eid = parseInt(a[0]); let lv = parseInt(a[1]) || 1;
        const held = this.sinv.main[this.game.heldSlot];
        if (!isFinite(eid) || !held) { this.chat('§e/enchant <id> [level]'); break; }
        const MAX = { 0: 4, 1: 4, 2: 4, 3: 4, 4: 4, 5: 3, 6: 1, 7: 3, 8: 3, 16: 5, 17: 5, 18: 5, 19: 2, 20: 2, 21: 3, 32: 5, 33: 1, 34: 3, 35: 3, 48: 5, 49: 2, 50: 1, 51: 1, 61: 3, 62: 3 };
        if (!(eid in MAX)) { this.chat('§cUnknown enchantment.'); break; }
        if (held.id !== 403 && !this.anvilEnchFits(eid, held.id)) { this.chat('§cCannot be applied to this item.'); break; }
        lv = Math.max(1, Math.min(MAX[eid], lv));
        if (held.id === 403) {
          held.nbt = held.nbt || {};
          held.nbt.StoredEnchantments = [...this.anvilEnchPairs(held).filter(([i]) => i !== eid).map(([i, l]) => ({ id: i, lvl: l })), { id: eid, lvl: lv }];
        } else {
          held.nbt = held.nbt || {};
          held.nbt.ench = [...this.anvilEnchPairs(held).filter(([i]) => i !== eid).map(([i, l]) => ({ id: i, lvl: l })), { id: eid, lvl: lv }];
        }
        this.syncInventory();
        this.chat('§eEnchanted.');
        break;
      }
      case 'clear': {
        // /clear [id] [damage] — whole inventory (armor kept, vanilla clears armor too? no: armor kept)
        const a = arg.split(' ');
        const id = a[0] === undefined ? null : parseInt(a[0]);
        const dmg = a[1] === undefined ? null : parseInt(a[1]);
        let n = 0;
        for (let i = 0; i < 36; i++) {
          const s = this.sinv.main[i];
          if (!s) continue;
          if (id !== null && (s.id !== id || (dmg !== null && (s.damage | 0) !== dmg))) continue;
          n += s.count | 0 || 1; this.sinv.main[i] = null;
        }
        if (this.sinv.cursor && (id === null || this.sinv.cursor.id === id)) { n++; this.sinv.cursor = null; }
        this.syncInventory();
        this.chat('§eCleared ' + n + ' items.');
        break;
      }
      case 'xp': {
        // /xp <amount>[L] — points or levels (negative takes)
        const m = /^([+-]?\d+)([lL])?$/.exec(arg.trim());
        if (!m) { this.chat('§e/xp <amount>[L]'); break; }
        const n = parseInt(m[1]);
        if (m[2]) {
          this.xpLevel = Math.max(0, this.xpLevel + n); this.xpBar = 0;
          this.send({ name: 'experience', experienceBar: this.xpBar, level: this.xpLevel, totalExperience: this.xpTotal });
        } else if (n >= 0) this.addXp(n);
        else { this.xpTotal = Math.max(0, this.xpTotal + n); this.send({ name: 'experience', experienceBar: this.xpBar, level: this.xpLevel, totalExperience: this.xpTotal }); }
        this.chat('§eXP updated.');
        break;
      }
      case 'spawnpoint': case 'setworldspawn': {
        // both target the single spawn (no bed/world split in single player)
        const a = arg.split(' ').filter(Boolean);
        if (a.length >= 3) {
          const [x, y, z] = this.cmdPos(a[0], a[1], a[2]);
          this.spawn = { x: x + 0.5, y: y + 0.1, z: z + 0.5 };
        } else this.spawn = { x: this.pos.x, y: this.pos.y, z: this.pos.z };
        this.send({ name: 'spawn_position', location: { x: Math.floor(this.spawn.x), y: Math.floor(this.spawn.y), z: Math.floor(this.spawn.z) } });
        this.markDirty();
        this.chat('§eSpawn set.');
        break;
      }
      case 'summon': {
        // /summon <name> [x y z] [nbt] — 26.3 mobs, minecarts and displays
        const raw = String(arg || '');
        const brace = raw.indexOf('{');
        const head = (brace >= 0 ? raw.slice(0, brace) : raw).trim();
        const nbtPart = brace >= 0 ? raw.slice(brace).trim() : '';
        const a = head.split(/\s+/);
        if (!a[0]) { this.chat('§e/summon <type> [x y z] [nbt]'); break; }
        let x = this.pos.x, y = this.pos.y, z = this.pos.z;
        if (a.length >= 4) [x, y, z] = this.cmdPos(a[1], a[2], a[3]);
        const bareName = a[0].replace(/^minecraft:/, '');
        // real 26.3 display entities (placement via /summon with optional SNBT)
        if (bareName === 'item_display' || bareName === 'block_display' || bareName === 'text_display') {
          try {
            createDisplay263(this, bareName, x, y, z, nbtPart || undefined);
            this.chat('§eSummoned ' + a[0] + '.');
          } catch (err) {
            this.chat('§cCannot summon ' + a[0] + (err && err.message ? ': ' + err.message : ''));
          }
          break;
        }
        // real 26.3 boats (all 22 wood and chest-boat types)
        const boatInfo = boatInfoByName(bareName);
        if (boatInfo) {
          const id = this.nextEid++;
          if (!this.boats) this.boats = new Map();
          const b = {
            id, eid: id, x, y, z, yaw: this.pos.yaw || 0, vx: 0, vy: 0, vz: 0,
            speed: 0.07, age: 0, dmg: 0, typeIndex: boatInfo.index,
            chest: !!boatInfo.chest, entityName: boatInfo.entityName,
            slots: boatInfo.chest ? new Array(27).fill(null) : null,
          };
          this.boats.set(id, b);
          this.send(boatSpawnPacket(this, id, b));
          this.chat('§eSummoned ' + a[0] + '.');
          break;
        }
        // real 26.3 hanging entities: item_frame, glow_item_frame, painting
        const frameKind = frameKindForName(bareName);
        if (frameKind) {
          const eid = this.nextEid++;
          const fx = Math.floor(x), fy = Math.floor(y), fz = Math.floor(z);
          const fr = {
            x: fx, y: fy, z: fz, sx: fx, sy: fy, sz: fz, facing: 0,
            item: null, rotation: 0, eid, glow: !!frameKind.glow, kind: frameKind.kind,
          };
          (this.frames = this.frames || []).push(fr);
          this.send(frameSpawnPacket263(fr));
          this.markDirty();
          this.chat('§eSummoned ' + a[0] + '.');
          break;
        }
        if (bareName === 'painting') {
          const px = Math.floor(x), py = Math.floor(y), pz = Math.floor(z);
          const mv = /variant\s*:\s*"?(?:minecraft:)?([a-z0-9_]+)"?/i.exec(nbtPart || '');
          const wants = mv ? paintingVariant263(mv[1]) : null;
          const backs = [[0, -1], [1, 0], [0, 1], [-1, 0]]; // dir 0 south, 1 west, 2 north, 3 east
          let dir = 0;
          for (let di = 0; di < backs.length; di++) {
            if (idOf(this.getBlock(px + backs[di][0], py, pz + backs[di][1])) !== 0) { dir = di; break; }
          }
          let variant = wants;
          if (!variant) {
            const fit = paintingVariants263().filter((q) => paintingFits263(this, px, py, pz, q.width, q.height, dir));
            variant = fit.length ? fit[(Math.random() * fit.length) | 0] : paintingVariant263('kebab');
          }
          const eid = this.nextEid++;
          const pt = {
            x: px, y: py, z: pz, w: variant.width, h: variant.height,
            sx: px, sy: py, sz: pz, facing: dir, title: variant.title, variant: variant.id, eid,
          };
          (this.paintings = this.paintings || []).push(pt);
          this.send(paintingSpawnPacket263(pt));
          this.markDirty();
          this.chat('§eSummoned ' + a[0] + '.');
          break;
        }
        if (bareName === 'area_effect_cloud') {
          spawnCloud263(this, { x, y, z });
          this.chat('§eSummoned ' + a[0] + '.');
          break;
        }
        if (bareName === 'fishing_bobber') {
          const id = this.nextEid++;
          this.send(fishingBobberPacket263(id, x, y, z, 1));
          if (!this.fish) this.fish = { id, rod: null, x, y, z, vx: 0, vy: 0, vz: 0, age: 0, state: 'fly', waitT: 0, biteT: 0, lureSpeed: 0 };
          this.chat('§eSummoned ' + a[0] + '.');
          break;
        }
        if (bareName === 'leash_knot') {
          const kx = Math.floor(x), ky = Math.floor(y), kz = Math.floor(z);
          if (!(this.leashKnots instanceof Map)) this.leashKnots = new Map();
          const key = kx + ',' + ky + ',' + kz;
          let knot = this.leashKnots.get(key);
          if (!knot) { knot = { x: kx, y: ky, z: kz, eid: this.nextEid++ }; this.leashKnots.set(key, knot); }
          if (knot.eid === null || knot.eid === undefined) knot.eid = this.nextEid++;
          this.send(leashKnotSpawnPacket263(knot));
          this.markDirty();
          this.chat('§eSummoned ' + a[0] + '.');
          break;
        }
        // real 26.3 minecarts (including spawner and command block carts)
        const cart = summonCart263(this, bareName, x, y, z);
        if (cart) { this.chat('§eSummoned ' + a[0] + '.'); break; }
        const NAMES = { Pig: 90, Sheep: 91, Cow: 92, Chicken: 93, Squid: 94, Wolf: 95, MushroomCow: 96, Ocelot: 98, Ozelot: 98, Horse: 100, SkeletonHorse: 100, ZombieHorse: 100, Rabbit: 101, Villager: 120, Blaze: 61, Creeper: 50, Skeleton: 51, Spider: 52, Zombie: 54, Slime: 55, Ghast: 56, PigZombie: 57, Enderman: 58, CaveSpider: 59, Silverfish: 60, MagmaCube: 62, Witch: 66, Endermite: 67, Guardian: 68, Bat: 65, SnowMan: 97, IronGolem: 99, EnderDragon: 63, WitherBoss: 64, MinecartCommandBlock: 6 };
        // vanilla /summon takes an EntityList NAME only (no numeric ids);
        // numeric garbage must fail, not spawn an untyped id (old parseInt
        // path spawned e.g. 99999 as a typeless mob)
        const type = NAMES[a[0]];
        if (type === undefined || !this.mobs) { this.chat('§cCannot summon ' + a[0]); break; }
        // command minecarts spawn via cart (no item in 1.8); mobs via spawner
        if (type === 6) { this.spawnCmdCart(x, y, z); this.chat('§eSummoned ' + a[0] + '.'); break; }
        if (a[0] === 'SkeletonHorse' || a[0] === 'ZombieHorse') {
          // vanilla EntityHorse Type 4/3 (1.8.9: NBT-only variants, no traps)
          const undead = this.mobs.spawnHorse(x, y, z, a[0] === 'SkeletonHorse' ? 4 : 3);
          this.chat('§eSummoned ' + a[0] + '.');
          void undead;
          break;
        }
        const m = this.mobs.spawnByType(type, x, y, z);
        this.chat('§eSummoned ' + a[0] + '.');
        void m;
        break;
      }
      case 'say': this.chat('§d[Server] ' + this.cmdbResolveSelectors(arg, this.pos.x, this.pos.y, this.pos.z)); break;
      case 'me': this.chat('§7* ' + this.game.username + ' ' + this.cmdbResolveSelectors(arg, this.pos.x, this.pos.y, this.pos.z)); break;
      case 'tellraw': {
        // /tellraw <player> <json component> — raw component, not legacy text
        const mm = arg.match(/^(\S+)\s+([\s\S]+)$/);
        if (!mm) { this.chat('§cUsage: /tellraw <player> <json>'); break; }
        const target = mm[1], raw = mm[2];
        const me = String(this.game.username || 'Player');
        if (!(target === '@a' || target === '@p' || target === '@r' || target === '@s' || target === me)) { this.chat('§cNo player was found'); break; }
        let comp;
        try { comp = JSON.parse(raw); } catch { this.chat('§cInvalid JSON: ' + raw); break; }
        if (comp === null || (typeof comp !== 'object' && typeof comp !== 'string')) { this.chat('§cInvalid JSON text: expected an object, array or string'); break; }
        this.send({ name: 'chat', message: JSON.stringify(comp), position: 0 });
        break;
      }
      case 'title': {
        // /title <player> <title|subtitle|actionbar|clear|reset|times ...>
        const mm = arg.match(/^(\S+)\s+(\S+)(?:\s+([\s\S]+))?$/);
        if (!mm) { this.chat('§cUsage: /title <player> <title|subtitle|actionbar|clear|reset|times> ...'); break; }
        const target = mm[1], mode = mm[2], rest = mm[3];
        const me = String(this.game.username || 'Player');
        if (!(target === '@a' || target === '@p' || target === '@r' || target === '@s' || target === me)) { this.chat('§cNo player was found'); break; }
        if (mode === 'clear') { this.send({ name: 'title', action: 3 }); break; }
        if (mode === 'reset') { this.send({ name: 'title', action: 4 }); break; }
        if (mode === 'times') {
          const t = (rest || '').trim().split(/\s+/).map((v) => parseInt(v, 10));
          if (t.length !== 3 || t.some((v) => !isFinite(v))) { this.chat('§cUsage: /title <player> times <fadeIn> <stay> <fadeOut>'); break; }
          this.send({ name: 'title', action: 2, fadeIn: Math.max(0, t[0]), stay: Math.max(0, t[1]), fadeOut: Math.max(0, t[2]) });
          break;
        }
        if (mode !== 'title' && mode !== 'subtitle' && mode !== 'actionbar') { this.chat('§cUnknown title action: ' + mode); break; }
        if (!rest) { this.chat('§cUsage: /title <player> ' + mode + ' <json>'); break; }
        let comp;
        try { comp = JSON.parse(rest); } catch { this.chat('§cInvalid JSON: ' + rest); break; }
        if (comp === null || (typeof comp !== 'object' && typeof comp !== 'string')) { this.chat('§cInvalid JSON text: expected an object, array or string'); break; }
        const text = JSON.stringify(comp);
        if (mode === 'actionbar') this.send({ name: 'chat', message: text, position: 2 });
        else this.send({ name: 'title', action: mode === 'title' ? 0 : 1, text });
        break;
      }
      case 'worldborder': {
        const a = arg.trim().split(/\s+/);
        const sub = (a[0] || '').toLowerCase();
        const w = this.wb;
        if (sub === 'get' || sub === '') {
          this.chat(`§eThe world border is ${this.borderSize().toFixed(2)} blocks wide, centered at ${w.x}, ${w.z}.`);
          break;
        }
        if (sub === 'center') {
          const x = parseFloat(a[1]), z = parseFloat(a[2]);
          if (!isFinite(x) || !isFinite(z)) { this.chat('§cUsage: /worldborder center <x> <z>'); break; }
          w.x = x; w.z = z;
          this.send({ name: 'world_border', action: 2, x, z });
          this.chat(`§eWorld border centered at ${x}, ${z}.`);
          break;
        }
        if (sub === 'set' || sub === 'add') {
          const n = parseFloat(a[1]);
          if (!isFinite(n)) { this.chat('§cUsage: /worldborder ' + sub + ' <size> [seconds]'); break; }
          const cur = this.borderSize();
          const target = sub === 'set' ? n : cur + n;
          if (target < 1 || target > 6e7) { this.chat('§cWorld border must be between 1 and 60000000 blocks wide.'); break; }
          const t = Math.max(0, parseFloat(a[2]) || 0);
          w.oldSize = cur; w.targetSize = target; w.startTick = this.tickN; w.durTicks = Math.round(t * 20);
          if (w.durTicks > 0) this.send({ name: 'world_border', action: 1, oldRadius: cur, newRadius: target, speed: Math.max(1, w.durTicks * 50) });
          else { w.oldSize = w.targetSize; w.durTicks = 0; this.send({ name: 'world_border', action: 0, radius: target }); }
          this.chat(`§eWorld border set to ${target.toFixed(2)} blocks wide${t > 0 ? ' over ' + t + 's' : ''}.`);
          break;
        }
        if (sub === 'damage') {
          const kind = (a[1] || '').toLowerCase(), v = parseFloat(a[2]);
          if ((kind !== 'amount' && kind !== 'buffer') || !isFinite(v) || v < 0) { this.chat('§cUsage: /worldborder damage <amount|buffer> <value>'); break; }
          if (kind === 'amount') w.damage = v; else w.buffer = v;
          this.chat(`§eWorld border damage ${kind} set to ${v}.`);
          break;
        }
        if (sub === 'warning') {
          const kind = (a[1] || '').toLowerCase(), v = parseInt(a[2], 10);
          if ((kind !== 'distance' && kind !== 'time') || !isFinite(v) || v < 0) { this.chat('§cUsage: /worldborder warning <distance|time> <value>'); break; }
          if (kind === 'distance') { w.warnBlocks = v; this.send({ name: 'world_border', action: 5, warningBlocks: v }); }
          else { w.warnTime = v; this.send({ name: 'world_border', action: 4, warningTime: v }); }
          this.chat(`§eWorld border warning ${kind} set to ${v}.`);
          break;
        }
        this.chat('§e/worldborder <get|set <size> [seconds]|add <blocks> [seconds]|center <x> <z>|damage <amount|buffer> <v>|warning <distance|time> <v>>');
        break;
      }
      case 'spreadplayers': {
        // /spreadplayers <x> <z> <spread> <maxRange> — just us (single player)
        const a = arg.split(' ');
        if (a.length < 4) { this.chat('§e/spreadplayers <x> <z> <spread> <maxRange>'); break; }
        const [cx, cz] = [parseFloat(a[0]) || 0, parseFloat(a[1]) || 0];
        const spread = Math.max(0, parseFloat(a[2]) || 0), range = Math.max(spread + 1, parseFloat(a[3]) || 0);
        let x = cx, z = cz;
        for (let i = 0; i < 100; i++) {
          const rx = cx + (Math.random() * 2 - 1) * range, rz = cz + (Math.random() * 2 - 1) * range;
          if (Math.abs(rx - cx) >= spread || Math.abs(rz - cz) >= spread) { x = rx; z = rz; break; }
        }
        // land on top solid (vanilla spread finds the surface)
        // warm the chunk first: getBlock returns 0 for missing chunks (looks like air)
        this.getChunk(Math.floor(x / 16), Math.floor(z / 16));
        let y = 319;
        while (y > -64 && idOf(this.getBlock(Math.floor(x), y, Math.floor(z))) === 0) y--;
        this.pos.x = x + 0.5; this.pos.z = z + 0.5; this.pos.y = y + 1.1;
        this.game.handlePacket({ name: 'position', x: this.pos.x, y: this.pos.y, z: this.pos.z, yaw: this.pos.yaw, pitch: this.pos.pitch, flags: 0 });
        this.chat('§eSpread to ' + x.toFixed(1) + ', ' + z.toFixed(1) + '.');
        break;
      }
      case 'playsound': {
        const [snd, vS, pS] = arg.split(' ');
        if (!snd) { this.chat('§e/playsound <sound> [volume] [pitch]'); break; }
        this.playSoundEvent263(snd, this.pos.x, this.pos.y, this.pos.z, parseFloat(vS) || 1, parseFloat(pS) || 1);
        break;
      }
      case 'particle': {
        // /particle <name> <x> <y> <z> <dx> <dy> <dz> <speed> <count>
        const NAMES = { explode: 0, largeexplode: 1, fireworksSpark: 2, bubble: 4, splash: 5, wake: 6, suspended: 7, depthsuspend: 8, crit: 9, magicCrit: 10, smoke: 11, largesmoke: 12, spell: 13, instantSpell: 14, mobSpell: 15, mobSpellAmbient: 16, witchMagic: 17, dripWater: 18, dripLava: 19, angryVillager: 20, happyVillager: 21, townaura: 22, note: 23, portal: 24, enchantmenttable: 25, flame: 26, lava: 27, footstep: 28, cloud: 29, reddust: 30, snowballpoof: 31, snowshovel: 32, slime: 33, heart: 34, barrier: 35, iconcrack: 36, blockcrack: 37, blockdust: 38, droplet: 39, take: 40, mobappearance: 41, dragonbreath: 42 };
        const a = arg.split(' ');
        const pid = NAMES[a[0]];
        if (pid === undefined || a.length < 9) { this.chat('§e/particle <name> <x> <y> <z> <dx> <dy> <dz> <speed> <count>'); break; }
        const [x, y, z] = this.cmdPos(a[1], a[2], a[3]);
        this.send({ name: 'world_particles', particleId: pid, particles: parseInt(a[8]) || 0, x: x + 0.5, y, z: z + 0.5, offsetX: parseFloat(a[4]), offsetY: parseFloat(a[5]), offsetZ: parseFloat(a[6]), particleData: parseFloat(a[7]), data: [] });
        break;
      }
      case 'execute': {
        // /execute <x> <y> <z> <command...> (runs the sub-command at that spot for ~ coords)
        const a = arg.split(' ');
        if (a.length < 4) { this.chat('§e/execute <x> <y> <z> <command...>'); break; }
        const [x, y, z] = this.cmdPos(a[0], a[1], a[2]);
        const ox = this.pos.x, oy = this.pos.y, oz = this.pos.z;
        this.pos.x = x + 0.5; this.pos.y = y; this.pos.z = z + 0.5;
        try { this.onCommand(a.slice(3).join(' ')); } finally { this.pos.x = ox; this.pos.y = oy; this.pos.z = oz; }
        break;
      }
     case 'list': this.chat('§e1 player online: ' + this.game.username); break;
      case 'scoreboard': {
        const a = arg.split(' ').filter((s) => s.length);
        if (!a.length) { this.chat('§e/scoreboard <objectives|players> ...'); break; }
        this.cmdScore(a);
        break;
      }
     case 'save': this.persist(); this.chat('§eWorld saved.'); break;
      default: this.chat('§cUnknown command. Try /help');
    }
  }

  // ---- multiplayer extras (R5): Share-to-LAN publish path ------------
  // Browser clients can't bind a LAN port (transport-sized later rung),
  // so publishing applies the local effects: cheats flag, joiner mode
  // (no joiners exist yet), open flag + announcement. Never persisted.
  openLan(mode, cheats) {
    this.lanMode = mode;
    this.allowCheats = !!cheats;
    this.lanOpen = true;
    this.chat('§eOpened to LAN (cheats ' + (this.allowCheats ? 'ON' : 'OFF') + ').');
  }

  // ---- containers ------------------------------------------------------------------------
  // vanilla smelting: ores, metal gear (recycled at damage 0), food, kelp.
  // Blast furnace takes only ores + metal gear; smoker takes only food.
  static SMELT = { 4: 1, 12: 20, 13: 20, 17: 263, 162: 263, 15: 265, 14: 266, 82: 336, 81: 351, 319: 320, 363: 364, 365: 366, 349: 350, 392: 393, 337: 336, 19: 19, 2352: 2408, 2437: 712 };
  static SMELT_META = { 17: 1, 162: 1, 81: 2 }; // result damage for these inputs
  static SMELT_ORE = new Set([157, 56, 14, 15, 16, 21, 73, 74, 129, 153, 330, 329, 2437, 2434]); // ore blocks + raw ore items
  // metal gear recycled by smelting (vanilla): tools and armour pieces
  // -> 1 ingot, damage forced to 0. Irons plus golds:
  static GEAR_TO_INGOT = { 256: 265, 257: 265, 258: 265, 259: 265, 267: 265, 292: 265, 293: 265, 306: 265, 307: 265, 308: 265, 309: 265, 261: 265, 284: 266, 285: 266, 286: 266, 283: 266, 294: 266, 314: 266, 315: 266, 316: 266, 317: 266, 290: 266 };
  static SMELTABLE_FOOD = new Set([319, 363, 365, 349, 392, 411, 423, 366, 367, 364, 320, 350, 393, 412, 424]);
  static FUEL = { 263: 1600, 280: 100, 268: 300, 17: 300, 162: 300, 5: 300, 53: 300, 85: 300, 47: 300, 6: 100, 18: 0, 39: 100, 40: 100, 173: 16000, 327: 20000, 369: 2400, 325: 0, 50: 0, 308: 4000 };

  furnaceKindOf(key, f) {
    // 'furnace' | 'blast' | 'smoker' — from the block at the key (a broken
    // block leaves its entry only until the next open; kept for tests)
    if (f && f.kind) return f.kind;
    try {
      const [fx, fy, fz] = key.split(',').map(Number);
      const id = idOf(this.getBlock(fx, fy, fz));
      if (id === B.BLAST_FURNACE || id === B.BLAST_FURNACE_LIT) return 'blast';
      if (id === B.SMOKER || id === B.SMOKER_LIT) return 'smoker';
    } catch {}
    return 'furnace';
  }

  furnaceRecipe(kind, input) {
    // -> {result, meta, cookTotal, xpMul} or null. Blast: ores + metal gear
    // only, 100 ticks, 2x XP. Smoker: food only, 100 ticks. Furnace: 200.
    if (!input) return null;
    // A converted Fabric smelting recipe wins over the vanilla table: the mod
    // jar said exactly what this input turns into.
    const mod = modSmeltingFor(input);
    if (mod) {
      const cookTotal = kind === 'furnace' ? mod.cookTime : Math.max(1, Math.round(mod.cookTime / 2));
      return { result: mod.result.id, meta: mod.result.damage || 0, count: mod.result.count || 1, cookTotal, xpMul: kind === 'furnace' ? 1 : 2 };
    }
    // Legacy 1.8 recycled metal gear keeps its ingot result (old worlds and
    // saves depend on it); 26.3 smelting recipes handle everything else.
    const legacyGear = LocalServer.GEAR_TO_INGOT[input.id];
    if (legacyGear && kind !== 'smoker') {
      return { result: legacyGear, meta: 0, cookTotal: kind === 'blast' ? 100 : 200, xpMul: kind === 'blast' ? 2 : 1 };
    }
    // Full vanilla 26.3 cooking tables (smelting / blasting / smoking).
    // A matching 26.3 recipe wins over the legacy 1.8 fallback below.
    const full = ensureFull263(this);
    const cookKind = kind === 'blast' ? 'blasting' : kind === 'smoker' ? 'smoking' : 'smelting';
    const list = full.cooking && full.cooking[cookKind];
    if (list && list.length) {
      const hit = list.find((r) => refMatches263(r.input, input) || (r.input && r.input.id === (input.id | 0) && (r.input.damage === undefined || r.input.damage < 0)));
      if (hit) {
        const rawCook = hit.cookTotal || (kind === 'furnace' ? 200 : 100);
        const cookTotal = kind === 'furnace' ? rawCook : Math.min(rawCook, 100);
        return { result: hit.result.id, meta: hit.result.damage || 0, count: hit.count || 1, cookTotal, xpMul: kind === 'blast' ? 2 : 1, xp: hit.xp || 0 };
      }
    }
    const gearResult = LocalServer.GEAR_TO_INGOT[input.id];
    const isFood = LocalServer.SMELTABLE_FOOD.has(input.id);
    const isOre = LocalServer.SMELT_ORE.has(input.id);
    if (kind === 'blast') {
      if (gearResult) return { result: gearResult, meta: 0, cookTotal: 100, xpMul: 2 };
      if (isOre) {
        const r = LocalServer.SMELT[input.id];
        if (r !== undefined) return { result: r, meta: LocalServer.SMELT_META[input.id] || 0, cookTotal: 100, xpMul: 2 };
      }
      return null;
    }
    if (kind === 'smoker') {
      if (isFood) {
        let r = LocalServer.SMELT[input.id];
        if (input.id === 349 && (input.damage | 0) > 1) return null;
        if (r !== undefined) return { result: r, meta: input.id === 349 ? ((input.damage || 0) === 1 ? 1 : 0) : (LocalServer.SMELT_META[input.id] || 0), cookTotal: 100, xpMul: 1 };
      }
      return null;
    }
    // plain furnace: everything, plus metal gear recycling
    if (gearResult) return { result: gearResult, meta: 0, cookTotal: 200, xpMul: 1 };
    let r = LocalServer.SMELT[input.id];
    if (r === undefined) return null;
    if (input.id === 19 && (input.damage | 0) !== 1) return null;
    if (input.id === 349 && (input.damage | 0) > 1) return null;
    return { result: r, meta: input.id === 349 ? ((input.damage || 0) === 1 ? 1 : 0) : (LocalServer.SMELT_META[input.id] || 0), cookTotal: 200, xpMul: 1 };
  }

  furnacesTick() {
    if (!this.furnaces) this.furnaces = new Map();
    for (const [key, f] of this.furnaces) {
      // only cook near the player (loaded area)
      const [fx, , fz] = key.split(',').map(Number);
      if (Math.abs(fx - this.pos.x) > 96 || Math.abs(fz - this.pos.z) > 96) continue;
      const kind = this.furnaceKindOf(key, f);
      f.kind = kind;
      if (f.burn > 0 && Math.abs(fx - this.pos.x) < 16 && (this.tickN + fx + fz) % 24 === 0) {
        const [fx0, fy0, fz0] = key.split(',').map(Number);
        this.playSoundEvent263(kind === 'blast' ? 'block.blastfurnace.fire_crackle' : kind === 'smoker' ? 'block.smoker.smoke' : 'block.furnace.fire_crackle', fx0 + 0.5, fy0 + 0.5, fz0 + 0.5, 0.5, 0.9 + Math.random() * 0.2);
      }
      const input = f.slots[0], fuel = f.slots[1], out = f.slots[2];
      const rec = this.furnaceRecipe(kind, input);
      const result = rec ? rec.result : undefined;
      const cookTotal = rec ? rec.cookTotal : (kind === 'furnace' ? 200 : 100);
      if (f.burn > 0) f.burn--;
      if (f.burn <= 0) this.setFurnaceLit(key, false);
      const resultCount = rec && rec.count ? rec.count : 1;
      const fv = fuel ? fuelValue263(fuel, this, kind) : 0;
      const maxOut = result !== undefined ? ((this.stackSize && this.stackSize.get(result)) || 64) : 64;
      if (f.burn <= 0 && result !== undefined && fuel && fv > 0 && (!out || (out.id === result && (out.damage || 0) === (rec.meta || 0) && out.count + resultCount <= maxOut))) {
        f.burn = f.burnMax = fv;
        const remName = this.generator === '263' ? ITEMTAGS263.furnaceFuelRemainder263(this.itemBareName263(fuel)) : null;
        if (fuel.id === 327) fuel.id = 325; // lava bucket -> bucket
        else if (remName) {
          // 26.3 use_remainder component (e.g. lava bucket -> bucket)
          const rid = this.itemId263ForDrop(remName);
          fuel.id = (rid !== null && rid !== undefined) ? rid : 325; fuel.damage = 0;
        } else { fuel.count--; if (fuel.count <= 0) f.slots[1] = null; }
        this.setFurnaceLit(key, true);
      }
      if (f.burn > 0 && result !== undefined && (!out || (out.id === result && (out.damage || 0) === (rec.meta || 0) && out.count + resultCount <= maxOut))) {
        f.cook++;
        if (f.cook >= cookTotal) {
          f.cook = 0;
          const meta = rec.meta;
          if (out) { if ((out.damage || 0) !== meta) { f.cook = 0; continue; } out.count += resultCount; }
          else { f.slots[2] = { id: result, count: resultCount, damage: meta, nbt: null }; if (rec.xp) f.slots[2].smeltXp = rec.xp; }
          input.count--;
          if (input.count <= 0) f.slots[0] = null;
          if (this.openWin && this.openWin.furnaceKey === key) this.syncFurnace(key);
        }
      } else if (result === undefined || (out && out.count >= maxOut)) {
        f.cook = 0;
      }
      if ((this.tickN & 63) === 0 && this.openWin && this.openWin.furnaceKey === key) this.syncFurnace(key);
    }
  }

  campfireRecipe(input) {
    if (!input) return null;
    const full = ensureFull263(this);
    const list = full.cooking && full.cooking.campfire;
    if (!list || !list.length) return null;
    const hit = list.find((r) => refMatches263(r.input, input) || (r.input && r.input.id === (input.id | 0) && (r.input.damage === undefined || r.input.damage < 0)));
    if (!hit) return null;
    return { result: hit.result.id, meta: hit.result.damage || 0, count: hit.count || 1, cookTotal: hit.cookTotal || 600, xp: hit.xp || 0 };
  }

  ensureCampfire(key) {
    if (!this.campfires) this.campfires = new Map();
    let c = this.campfires.get(key);
    if (!c) { c = { slots: [null, null, null, null], cook: [0, 0, 0, 0] }; this.campfires.set(key, c); }
    if (!Array.isArray(c.slots)) c.slots = [null, null, null, null];
    while (c.slots.length < 4) c.slots.push(null);
    if (!Array.isArray(c.cook)) c.cook = [0, 0, 0, 0];
    while (c.cook.length < 4) c.cook.push(0);
    return c;
  }

  campfireLit(state) {
    const id = idOf(state);
    if (id !== B.CAMPFIRE && id !== B.SOUL_CAMPFIRE) return false;
    // blocktable263 1029/1030: meta 0-3 and 8-11 are lit=true, 4-7/12-15 lit=false
    return (metaOf(state) & 4) === 0;
  }

  campfiresTick() {
    if (!this.campfires) this.campfires = new Map();
    for (const [key, c0] of this.campfires) {
      const [x, , z] = key.split(',').map(Number);
      if (Math.abs(x - this.pos.x) > 96 || Math.abs(z - this.pos.z) > 96) continue;
      const ncf = this.nativeCampfireInfo(x, yOfKey(key), z);
      let lit;
      if (ncf) lit = ncf.lit;
      else {
        const state = this.getBlock(x, yOfKey(key), z);
        const id = idOf(state);
        if (id !== B.CAMPFIRE && id !== B.SOUL_CAMPFIRE) continue;
        lit = this.campfireLit(state);
      }
      const c = this.ensureCampfire(key);
      if (lit && Math.abs(x - this.pos.x) < 16 && (this.tickN + x + z) % 30 === 0) {
        this.playSoundEvent263('block.campfire.crackle', x + 0.5, yOfKey(key) + 0.5, z + 0.5, 0.5, 0.9 + Math.random() * 0.2);
      }
      if (!c._keys) c._keys = [undefined, undefined, undefined, undefined];
      let changed = false;
      for (let i = 0; i < 4; i++) {
        const it = c.slots[i];
        if (!it || !(it.count > 0)) { c.cook[i] = 0; c._keys[i] = undefined; continue; }
        const rec = this.campfireRecipe(it);
        if (!rec) { c.cook[i] = 0; c._keys[i] = undefined; continue; }
        const k = (it.id | 0) + ':' + (it.damage | 0);
        if (c._keys[i] === undefined) c._keys[i] = k;
        else if (c._keys[i] !== k) { c.cook[i] = 0; c._keys[i] = k; }
        if (!lit) continue;
        c.cook[i] = (c.cook[i] | 0) + 1;
        if (c.cook[i] >= rec.cookTotal) {
          const stack = { id: rec.result, count: rec.count || 1, damage: rec.meta || 0, nbt: null };
          if (rec.xp) stack.smeltXp = rec.xp;
          c.slots[i] = null;
          c.cook[i] = 0;
          c._keys[i] = undefined;
          changed = true;
          try {
            if (typeof this.spawnDrop === 'function') this.spawnDrop(x + 0.5, yOfKey(key) + 1.0, z + 0.5, stack);
            else if (typeof this.addToPlayer === 'function') this.addToPlayer(stack);
          } catch {}
          try { if (typeof this.spawnXp === 'function' && rec.xp > 0) this.spawnXp(x + 0.5, yOfKey(key) + 1.0, z + 0.5, Math.max(1, Math.round(rec.xp))); } catch {}
          if (this.openWin && this.openWin.campfireKey === key) this.syncCampfire(key);
        }
      }
      if (changed) { try { this.markDirty(); } catch {} }
    }
  }

  syncCampfire(key) {
    const w = this.openWin;
    if (!w || !w.campfireKey || w.campfireKey !== key || !w.win) return;
    const items = [];
    for (let i = 0; i < w.win.slots.length; i++) items.push(w.win.get(i));
    this.send({ name: 'window_items', windowId: w.id, items });
  }

  openCampfire(x, y, z) {
    const key = x + ',' + y + ',' + z;
    const c = this.ensureCampfire(key);
    const idW = 16;
    const win = new ContainerWindow(this.sinv.game, idW, 'minecraft:campfire', 'Campfire', 4, 0);
    win.container = c.slots;
    this.openWin = { win, id: idW, chestKey: null, furnaceKey: null, campfireKey: key };
    this.send({ name: 'open_window', windowId: idW, inventoryType: 'minecraft:campfire', windowTitle: chatJson('Campfire'), slotCount: 4 });
    this.syncCampfire(key);
    return true;
  }

  setFurnaceLit(key, lit) {
    const [fx, fy, fz] = key.split(',').map(Number);
    const cur = idOf(this.getBlock(fx, fy, fz));
    const meta = metaOf(this.getBlock(fx, fy, fz));
    if (lit && cur === B.FURNACE) this.setBlock(fx, fy, fz, st(B.FURNACE_LIT, meta));
    else if (!lit && cur === B.FURNACE_LIT) this.setBlock(fx, fy, fz, st(B.FURNACE, meta));
    else if (lit && cur === B.BLAST_FURNACE) this.setBlock(fx, fy, fz, st(B.BLAST_FURNACE_LIT, meta));
    else if (!lit && cur === B.BLAST_FURNACE_LIT) this.setBlock(fx, fy, fz, st(B.BLAST_FURNACE, meta));
    else if (lit && cur === B.SMOKER) this.setBlock(fx, fy, fz, st(B.SMOKER_LIT, meta));
    else if (!lit && cur === B.SMOKER_LIT) this.setBlock(fx, fy, fz, st(B.SMOKER, meta));
  }

  syncFurnace(key) {
    const f = this.furnaces.get(key);
    if (!f || !this.openWin) return;
    this.send({ name: 'craft_progress_bar', windowId: this.openWin.id, property: 0, value: Math.min(32767, f.burn) });
    this.send({ name: 'craft_progress_bar', windowId: this.openWin.id, property: 1, value: Math.min(32767, f.burnMax) });
    this.send({ name: 'craft_progress_bar', windowId: this.openWin.id, property: 2, value: f.cook });
    const kind0 = this.furnaceKindOf(key, f);
    this.send({ name: 'craft_progress_bar', windowId: this.openWin.id, property: 3, value: kind0 === 'furnace' ? 200 : 100 });
    const items = [];
    for (let i = 0; i < this.openWin.win.slots.length; i++) items.push(this.openWin.win.get(i));
    this.send({ name: 'window_items', windowId: this.openWin.id, items });
  }

  // ---- brewing stands (26.3: 5 slots, blaze powder fuel, 400-tick batches)
  // Slots 0-2 are bottles, slot 3 is the reagent, slot 4 is blaze powder.
  // Recipes come from app/data/brewing263.json (279 official 26.3 recipes).
  // The legacy 1.8 damage table stays below as a fallback only.
  static BREW_BASE = {
    372: { 0: 16, 8192: 16, 32: 16, 16: 16 }, // wart -> awkward (any base)
    331: { 0: 8192, 16: 8256, 8192: 8256, 32: 96 }, // redstone
    348: { 0: 32, 16: 32, 8192: 32 }, // glowstone -> thick
    376: { 0: 40, 16: 8200 }, // fermented -> weakness
  };
  static BREW_SECOND = {
    353: 8194, 414: 8203, 382: 8197, 375: 8196, 376: 8200, 378: 8195,
    377: 8201, 370: 8193, 396: 8198, 349: 8205,
  };
  static BREW_CORRUPT = { 8194: 8202, 8258: 8266, 8197: 8204, 8229: 8236, 8196: 8204, 8260: 8204, 8198: 8206, 8262: 8270 };

  brewOutput(dmg, ingId) {
    // Legacy 1.8 damage-value fallback for old saves and callers with no table.
    dmg |= 0;
    if (ingId === 289) return (dmg & 16384) ? -1 : dmg | 16384; // gunpowder -> splash
    const spl = dmg & 16384, base = dmg & ~16384;
    if (ingId === 331) { // redstone: extend (instant + weakness refuse)
      if (base & 64 || base & 32) return -1;
      if (base === 8197 || base === 8229 || base === 8204 || base === 8236) return -1;
      if (base === 40 || base === 8200) return -1;
      const b = LocalServer.BREW_BASE[331][base];
      return b !== undefined ? (b | spl) : (base >= 8192 ? (base + 64) | spl : -1);
    }
    if (ingId === 348) { // glowstone: level II (extended + weakness refuse)
      if (base & 64 || base & 32) return -1;
      if (base === 40 || base === 8200) return -1;
      const b = LocalServer.BREW_BASE[348][base];
      if (b !== undefined) return b | spl;
      return base >= 8192 ? (base + 32) | spl : -1;
    }
    if (ingId === 376) { // fermented: corrupt, else weakness table
      const c = LocalServer.BREW_CORRUPT[base];
      if (c !== undefined) return c | spl;
    }
    const b = LocalServer.BREW_BASE[ingId] && LocalServer.BREW_BASE[ingId][base];
    if (b !== undefined) return b | spl;
    if (base === 16) { // awkward + secondary -> effect
      const s = LocalServer.BREW_SECOND[ingId];
      return s !== undefined ? s | spl : -1;
    }
    return -1;
  }

  brewTable() {
    try {
      const full = ensureFull263(this);
      return full && full.brewing ? full.brewing : null;
    } catch { return null; }
  }

  normalizeBrew(b) {
    const out = (b && typeof b === 'object') ? b : {};
    let slots = Array.isArray(out.slots) ? out.slots : [];
    // Old 4-slot saves: [b0,b1,b2,ing] -> append a null fuel slot.
    while (slots.length < 5) slots.push(null);
    if (slots.length > 5) slots.length = 5;
    out.slots = slots;
    out.time = Math.max(0, Math.min(400, (out.time | 0) || 0));
    out.ing = out.ing === undefined ? null : out.ing;
    out.fuel = Math.max(0, (out.fuel | 0) || 0);
    return out;
  }

  ensureBrew(key) {
    if (!this.brews) this.brews = new Map();
    let b = this.brews.get(key);
    if (!b) { b = this.normalizeBrew({ slots: [null, null, null, null, null], time: 0, ing: null, fuel: 0 }); this.brews.set(key, b); }
    else this.normalizeBrew(b);
    return b;
  }

  brewReagentMatches(reagent, ing) {
    if (!reagent || !ing) return false;
    const id = ing.id | 0, dmg = ing.damage | 0;
    if ((reagent.id | 0) === id && (reagent.damage === undefined || reagent.damage < 0 || (reagent.damage | 0) === dmg)) return true;
    for (const a of reagent.aliases || []) {
      if ((a[0] | 0) === id && (a[1] === undefined || (a[1] | 0) === dmg)) return true;
    }
    if (reagent.name && isIds263Ready()) {
      try {
        const n = itemName263(id, dmg);
        if (n && bare263(n) === bare263(reagent.name)) {
          // itemName263 falls back to stone for unknown ids: reject that case.
          const back = itemId263(n);
          if (back === null || back === undefined || (back | 0) === id) return true;
        }
      } catch {}
    }
    return false;
  }

  brewRecipeFor(slot, ing) {
    if (!slot || !ing) return null;
    const table = this.brewTable();
    if (!table || !table.recipes || !table.recipes.length) return null;
    const sid = slot.id | 0, sdmg = slot.damage | 0;
    for (const r of table.recipes) {
      if (!r || !r.input || !r.output || !r.reagent) continue;
      if ((r.input.itemId | 0) !== sid || (r.input.damage | 0) !== sdmg) continue;
      if (this.brewReagentMatches(r.reagent, ing)) return r;
    }
    return null;
  }

  brewSlotAccepts(slotIndex, stack) {
    if (!stack) return true;
    const id = stack.id | 0;
    if (slotIndex >= 0 && slotIndex <= 2) return id === 373 || id === 374 || id === 441 || id === 6261 || id === 262;
    if (slotIndex === 3) {
      if (id === 377) return false;
      const table = this.brewTable();
      if (table && table.recipes && table.recipes.length) {
        for (const r of table.recipes) {
          if (r && r.reagent && this.brewReagentMatches(r.reagent, stack)) return true;
        }
      }
      return false;
    }
    if (slotIndex === 4) return id === 377;
    return true;
  }

  syncBrew(key) {
    const w = this.openWin;
    if (!w || w.brewKey !== key || !w.win) return;
    const b = this.brews && this.brews.get(key);
    const items = [];
    for (let i = 0; i < w.win.slots.length; i++) items.push(w.win.get(i));
    this.send({ name: 'window_items', windowId: w.id, items });
    if (b) this.send({ name: 'craft_progress_bar', windowId: w.id, property: 0, value: Math.min(32767, b.time | 0) });
  }

  brewsTick() {
    if (!this.brews) return;
    for (const [key, b0] of this.brews) {
      const [x, y, z] = key.split(',').map(Number);
      if (Math.abs(x - this.pos.x) > 96 || Math.abs(z - this.pos.z) > 96) continue;
      if (idOf(this.getBlock(x, y, z)) !== B.BREWING) continue; // dug away
      const b = this.normalizeBrew(b0);
      // pull player edits first: the window owns the live array while open;
      // element-wise so the ref never breaks
      const w = (this.openWin && this.openWin.brewKey === key) ? this.openWin.win : null;
      let dirty = false;
      if (w) for (let i = 0; i < 5; i++) {
        const a = w.container[i], c = b.slots[i];
        if ((a && a.id) !== (c && c.id) || (a && a.count) !== (c && c.count) || (a && a.damage) !== (c && c.damage)) dirty = true;
        b.slots[i] = a || null;
      }
      const ing = b.slots[3];
      const ingId = ing && ing.id;
      let brewable = false;
      if (ingId) {
        for (let i = 0; i < 3; i++) {
          const s = b.slots[i];
          if (s && this.brewConvertible(s, ing)) { brewable = true; break; }
        }
      }
      if ((b.time | 0) > 0) {
        b.time = (b.time | 0) - 1;
        if ((b.time | 0) <= 0) {
          b.time = 0;
          if (brewable) {
            for (let i = 0; i < 3; i++) {
              const s = b.slots[i];
              if (!s || !this.brewConvertible(s, ing)) continue;
              const out = this.brewApply(s, ing);
              if (out) { b.slots[i] = out; dirty = true; }
            }
            ing.count--;
            if (ing.count <= 0) b.slots[3] = null;
            b.fuel = Math.max(0, (b.fuel | 0) - 1);
            dirty = true;
            this.playSoundEvent263('block.brewing_stand.brew', x + 0.5, y + 0.5, z + 0.5, 1, 1);
            if (w) this.syncBrew(key);
          }
        } else if (!brewable || ingId !== b.ing) { b.time = 0; dirty = true; } // swap/yank cancels
      } else if (brewable) {
        // Fuel: consume one blaze powder when the reserve is empty.
        if ((b.fuel | 0) <= 0) {
          const fuelStack = b.slots[4];
          if (fuelStack && (fuelStack.id | 0) === 377 && (fuelStack.count | 0) > 0) {
            fuelStack.count--;
            if (fuelStack.count <= 0) b.slots[4] = null;
            b.fuel = 20;
            dirty = true;
          }
        }
        if ((b.fuel | 0) > 0) {
          b.time = 400;
          b.ing = ingId;
          dirty = true;
          if (w) this.syncBrew(key);
        }
      }
      if (w) {
        for (let i = 0; i < 5; i++) w.container[i] = b.slots[i];
        if (dirty || (this.tickN & 63) === 0) this.syncHopperWindows();
        else if (b.time > 0 && (this.tickN % 5) === 0) {
          this.send({ name: 'craft_progress_bar', windowId: w.id, property: 0, value: Math.min(32767, b.time | 0) });
        }
      } else if (dirty) {
        try { this.markDirty(); } catch {}
      }
    }
  }

  // ---- hoppers (RS-4a: pull/push/lock/suck, 8t cooldown) --------------------------
  hopperOut(x, y, z, m) {
    // facing: 0=down, 2=north(-z) 3=south(+z) 4=west(-x) 5=east(+x) (1/up unused)
    switch (m & 7) {
      case 2: return [x, y, z - 1];
      case 3: return [x, y, z + 1];
      case 4: return [x - 1, y, z];
      case 5: return [x + 1, y, z];
      default: return [x, y - 1, z];
    }
  }

  // A hopper for a mod to read: contents as copies, the way it points, and
  // whether redstone has locked it. Null when there is no hopper there.
  getHopperContents(x, y, z) {
    const h = this.hoppers && this.hoppers.get(x + ',' + y + ',' + z);
    if (!h) return null;
    const m = metaOf(this.getBlock(x, y, z));
    const [fdx, fdy, fdz] = FACE[m & 7] || [0, -1, 0];
    return {
      slots: h.slots.map((it) => (it ? { id: it.id, count: it.count, damage: it.damage || 0, nbt: it.nbt || null } : null)),
      facing: { x: fdx, y: fdy, z: fdz },
      facingIndex: m & 7,
      locked: this.poweredAt(x, y, z),
      cooldown: h.cd | 0,
    };
  }

  hopperInv(x, y, z) {
    // live slot array of the container at (x,y,z), or null
    const id = idOf(this.getBlock(x, y, z));
    if (id === B.HOPPER) {
      if (!this.hoppers) this.hoppers = new Map();
      const k = x + ',' + y + ',' + z;
      let h = this.hoppers.get(k);
      if (!h) { h = { slots: [null, null, null, null, null], cd: 0 }; this.hoppers.set(k, h); }
      return h.slots;
    }
    if (id === B.CHEST || id === B.TRAPPED) {
      const k = x + ',' + y + ',' + z;
      let loot = this.chestLoot.get(k);
      if (!loot) { loot = this.genChestLoot(x, z); this.chestLoot.set(k, loot); }
      return loot;
    }
    if (id === B.CAMPFIRE || id === B.SOUL_CAMPFIRE) {
      const c = this.ensureCampfire(x + ',' + y + ',' + z);
      return c.slots;
    }
    if (id === B.FURNACE || id === B.FURNACE_LIT || id === B.BLAST_FURNACE || id === B.BLAST_FURNACE_LIT || id === B.SMOKER || id === B.SMOKER_LIT) {
      const f = this.furnaces && this.furnaces.get(x + ',' + y + ',' + z);
      return f ? f.slots : null;
    }
    if (id === B.DISPENSER || id === B.DROPPER) {
      const d = this.disp && this.disp.get(x + ',' + y + ',' + z);
      return d ? d.slots : null;
    }
    if (id === B.BREWING) {
      const b = this.ensureBrew(x + ',' + y + ',' + z);
      return b ? b.slots : null;
    }
    return null;
  }

  // Live slots of a chest boat whose 26.3 box (1.375 x 0.5625) overlaps the
  // block cell (hopper push/pull and hopper-minecart transfers).
  boatSlotsAt(x, y, z) {
    if (!this.boats || typeof this.boats.values !== 'function') return null;
    for (const b of this.boats.values()) {
      if (!b || !b.chest || !Array.isArray(b.slots)) continue;
      const hw = 0.6875, h = 0.5625;
      if (b.x + hw > x && b.x - hw < x + 1 &&
          b.y + h > y && b.y < y + 1 &&
          b.z + hw > z && b.z - hw < z + 1) return b.slots;
    }
    return null;
  }

  // Hopper minecart pulls from a chest boat in the cell above (vanilla
  // HopperMinecart sucks from entities in the block above it).
  hopperCartBoatPull(id, c) {
    if (!c || !Array.isArray(c.slots)) return false;
    const cx = Math.floor(c.x), cy = Math.floor(c.y), cz = Math.floor(c.z);
    if (this.hopperInv && this.hopperInv(cx, cy + 1, cz)) return false;
    if (this.cartSlotsAt && this.cartSlotsAt(cx, cy + 1, cz)) return false;
    const bs = this.boatSlotsAt(cx, cy + 1, cz);
    if (!bs || typeof this.moveOneView !== 'function') return false;
    if (!this.moveOneView(bs, bs.map((_, i) => i), c.slots, c.slots.map((_, i) => i))) return false;
    if (this.syncCartWindows) this.syncCartWindows(id);
    if (this.openWin && this.openWin.boatKey !== undefined && this.openWin.boatKey !== null) syncBoatWindows263(this, this.openWin.boatKey);
    if (this.markDirty) this.markDirty();
    return true;
  }

  // Hopper minecart transfer pass: pull from a chest boat above every tick
  // and push one item into a container below (block, cart or chest boat) on
  // the 4-tick hopper-minecart cadence.
  hopperCartsBoatTransfer() {
    if (!this.carts || !this.carts.size || !this.boats || !this.boats.size) return;
    for (const [id, c] of [...this.carts]) {
      if (!c || c.type !== 5 || !Array.isArray(c.slots)) continue;
      if (this.pos && (Math.abs(c.x - this.pos.x) > 96 || Math.abs(c.z - this.pos.z) > 96)) continue;
      this.hopperCartBoatPull(id, c);
      if ((this.tickN & 3) !== 0) continue;
      const cx = Math.floor(c.x), cy = Math.floor(c.y), cz = Math.floor(c.z);
      let dst = this.hopperInv ? this.hopperInv(cx, cy - 1, cz) : null;
      let allowTo = dst ? (this.hopperPushIdx ? this.hopperPushIdx(cx, cy - 1, cz) : dst.map((_, i) => i)) : null;
      let touchedBoat = false;
      if (!dst && this.cartSlotsAt) {
        const cs = this.cartSlotsAt(cx, cy - 1, cz);
        if (cs) { dst = cs; allowTo = cs.map((_, i) => i); }
      }
      if (!dst) {
        const bs = this.boatSlotsAt(cx, cy - 1, cz);
        if (bs) { dst = bs; allowTo = bs.map((_, i) => i); touchedBoat = true; }
      }
      if (dst && allowTo && this.moveOne && this.moveOne(c.slots, dst, allowTo)) {
        if (this.syncCartWindows) this.syncCartWindows(id);
        if (touchedBoat && this.openWin && this.openWin.boatKey !== undefined && this.openWin.boatKey !== null) syncBoatWindows263(this, this.openWin.boatKey);
        if (this.markDirty) this.markDirty();
      }
    }
  }

  hopperPushIdx(x, y, z) {
    const id = idOf(this.getBlock(x, y, z));
    if (id === B.FURNACE || id === B.FURNACE_LIT || id === B.BLAST_FURNACE || id === B.BLAST_FURNACE_LIT || id === B.SMOKER || id === B.SMOKER_LIT) return [0, 1]; // never the output slot
    const s = this.hopperInv(x, y, z);
    return s ? s.map((_, i) => i) : null;
  }

  hopperPullIdx(x, y, z) {
    const id = idOf(this.getBlock(x, y, z));
    if (id === B.FURNACE || id === B.FURNACE_LIT || id === B.BLAST_FURNACE || id === B.BLAST_FURNACE_LIT || id === B.SMOKER || id === B.SMOKER_LIT) return [2, 0, 1]; // output first
    const s = this.hopperInv(x, y, z);
    return s ? s.map((_, i) => i) : null;
  }

  moveOne(from, to, allowTo) {
    for (const fi of from.map((_, i) => i)) {
      const it = from[fi];
      if (!it || it.count <= 0) continue;
      const max = this.stackSize.get(it.id) || 64;
      for (const ti of allowTo) {
        const t = to[ti];
        if (!t) {
          to[ti] = { id: it.id, count: 1, damage: it.damage || 0, nbt: it.nbt || null };
          it.count--;
          if (it.count <= 0) from[fi] = null;
          return true;
        }
        if (t.id === it.id && (t.damage || 0) === (it.damage || 0) && t.count < max) {
          t.count++;
          it.count--;
          if (it.count <= 0) from[fi] = null;
          return true;
        }
      }
      return false; // first stack fits nowhere: vanilla tries only the first stack
    }
    return false;
  }

  syncHopperWindows() {
    // containers mutated by transfer while a GUI is open need a resync
    if (!this.openWin) return;
    const w = this.openWin;
    const key = w.chestKey || w.furnaceKey || w.hopperKey || w.dispKey || w.brewKey;
    if (!key) return;
    const [x, y, z] = key.split(',').map(Number);
    const live = this.hopperInv(x, y, z);
    if (!live) return;
    if (w.chestKey && !w.chestKey2) w.win.container = live.slice();
    const items = [];
    for (let i = 0; i < w.win.slots.length; i++) items.push(w.win.get(i));
    this.send({ name: 'window_items', windowId: w.id, items });
  }

  hoppersTick() {
    if (!this.hoppers) return;
    for (const [key, h] of this.hoppers) {
      const [x, y, z] = key.split(',').map(Number);
      if (Math.abs(x - this.pos.x) > 96 || Math.abs(z - this.pos.z) > 96) continue;
      if (idOf(this.getBlock(x, y, z)) !== B.HOPPER) continue; // dug away
      const m = metaOf(this.getBlock(x, y, z));
      const locked = this.poweredAt(x, y, z);
      if (locked !== ((m & 8) !== 0)) this.setBlock(x, y, z, st(B.HOPPER, (m & 7) | (locked ? 8 : 0)), { noGravity: true, noRS: true });
      if (locked) { h.cd = Math.max(h.cd - 1, 0); continue; }
      if (h.cd > 0) { h.cd--; continue; }
      let moved = false;
      // push into facing container
      const [ox, oy, oz] = this.hopperOut(x, y, z, m);
      let dst = this.hopperInv(ox, oy, oz);
      let allowTo = dst ? this.hopperPushIdx(ox, oy, oz) : null;
      let cartTouched = false;
      if (!dst) { dst = this.cartSlotsAt(ox, oy, oz); if (dst) { allowTo = dst.map((_, i) => i); cartTouched = true; } }
      if (!dst) { const bs = this.boatSlotsAt(ox, oy, oz); if (bs) { dst = bs; allowTo = bs.map((_, i) => i); cartTouched = true; } }
      if (dst && allowTo && this.moveOne(h.slots, dst, allowTo)) moved = true;
      // pull from the container above (hoppers drain chest/hopper carts and chest boats too)
      const src = this.hopperInv(x, y + 1, z);
      if (src) {
        const allowFrom = this.hopperPullIdx(x, y + 1, z);
        moved = this.moveOneView(src, allowFrom, h.slots, h.slots.map((_, i) => i)) || moved;
      } else if (this.cartSlotsAt(x, y + 1, z)) {
        if (this.moveOne(this.cartSlotsAt(x, y + 1, z), h.slots, h.slots.map((_, i) => i))) { moved = true; cartTouched = true; }
      } else if (this.boatSlotsAt(x, y + 1, z)) {
        if (this.moveOne(this.boatSlotsAt(x, y + 1, z), h.slots, h.slots.map((_, i) => i))) { moved = true; cartTouched = true; }
      } else {
        // suck dropped items hovering in the intake cell
        for (const [eid, d] of this.drops) {
          if (Math.floor(d.x) === x && d.y >= y + 1 && d.y < y + 2 && Math.floor(d.z) === z) {
            const max = this.stackSize.get(d.item.id) || 64;
            let placed = false;
            for (let i = 0; i < h.slots.length && !placed; i++) {
              const t = h.slots[i];
              if (!t) { h.slots[i] = { ...d.item }; placed = true; }
              else if (t.id === d.item.id && (t.damage || 0) === (d.item.damage || 0) && t.count + d.item.count <= max) {
                t.count += d.item.count; placed = true;
              }
            }
            if (placed) {
              this.drops.delete(eid);
              this.send({ name: 'entity_destroy', entityIds: [eid] });
              moved = true;
            }
            break; // one entity per tick
          }
        }
      }
      if (moved) {
        h.cd = 8;
        this.syncHopperWindows();
        if (this.openWin && this.openWin.cartKey !== undefined && this.openWin.cartKey !== null) this.syncCartWindows(this.openWin.cartKey);
        if (this.openWin && this.openWin.boatKey !== undefined && this.openWin.boatKey !== null) syncBoatWindows263(this, this.openWin.boatKey);
        if (cartTouched) this.markDirty(); // cart inventories live in the save
        this.notifyRS(ox, oy, oz); // comparator on the target re-reads
        this.notifyRS(x, y, z); // comparator on us re-reads
      }
    }
  }

  moveOneView(src, allowFrom, to, allowTo) {
    for (const fi of allowFrom) {
      const it = src[fi];
      if (!it || it.count <= 0) continue;
      const max = this.stackSize.get(it.id) || 64;
      for (const ti of allowTo) {
        const t = to[ti];
        if (!t) {
          to[ti] = { id: it.id, count: 1, damage: it.damage || 0, nbt: it.nbt || null };
          it.count--;
          if (it.count <= 0) src[fi] = null;
          return true;
        }
        if (t.id === it.id && (t.damage || 0) === (it.damage || 0) && t.count < max) {
          t.count++;
          it.count--;
          if (it.count <= 0) src[fi] = null;
          return true;
        }
      }
      return false;
    }
    return false;
  }

  dispReturn(k, i2, item) {
    const dd = this.disp && this.disp.get(k);
    if (!dd) return;
    if (!dd.slots[i2]) dd.slots[i2] = item;
    else if (dd.slots[i2].id === item.id) dd.slots[i2].count += item.count;
  }

  dispense(x, y, z, id, facing) {
    // vanilla fires ONE item from a RANDOM occupied slot
    const key = x + ',' + y + ',' + z;
    const d = this.disp && this.disp.get(key);
    if (!d) return;
    const occ = [];
    for (let i = 0; i < d.slots.length; i++) if (d.slots[i] && d.slots[i].count > 0) occ.push(i);
    if (!occ.length) { this.playSoundEvent263('block.dispenser.fail', x + 0.5, y + 0.5, z + 0.5, 0.6, 0.6); return; } // empty: fail click (vanilla)
    this.playSoundEvent263('block.dispenser.dispense', x + 0.5, y + 0.5, z + 0.5, 0.6, 0.6);
    const si = occ[Math.floor(Math.random() * occ.length)];
    const [dx, dy, dz] = FACE[facing & 7] || [0, 1, 0];
    const tx = x + dx, ty = y + dy, tz = z + dz;
    const after = () => {
      this.syncHopperWindows();
      this.notifyRS(tx, ty, tz);
      this.notifyRS(x, y, z);
    };
    const takeOne = () => {
      const it = { ...d.slots[si], count: 1 };
      d.slots[si].count--;
      if (d.slots[si].count <= 0) d.slots[si] = null;
      return it;
    };
    const eject = (it) => {
      this.spawnDrop(tx + 0.5, ty + 0.5, tz + 0.5, it, [dx * 0.25, dy * 0.25 + 0.1, dz * 0.25]);
      after();
    };
    const it = takeOne();
    const tid = idOf(this.getBlock(tx, ty, tz));
    if (id === B.DISPENSER) {
      // A mod behaviour runs first: it owns the item it registered. Returning
      // true means the mod used it, so the engine behaviours are skipped.
      const handled = runModDispenser(it.id, {
        x, y, z, facing,
        item: { ...it },
        direction: { x: dx, y: dy, z: dz },
        target: { x: tx, y: ty, z: tz },
        targetBlock: tid,
        drop: eject,
      });
      if (handled) { after(); return; }
    }
    if (id === B.DROPPER) {
      // dropper: deposit one item into the faced container, else eject
      const dst = this.hopperInv(tx, ty, tz);
      if (dst) {
        const src = [it];
        if (this.moveOne(src, dst, this.hopperPushIdx(tx, ty, tz))) { after(); return; }
      }
      eject(it);
      return;
    }
    // dispenser special behaviors (vanilla)
    // arrows (262 / 439 / 440) leave as real arrows: vanilla dispenser launch
    // speed 1.1, inaccuracy 6, no crit, base damage 2.0 -- same flight as bows
    if (isArrowItem(it.id)) {
      const shot = this.fireArrow({
        x: tx + 0.5, y: ty + 0.5, z: tz + 0.5, dx, dy, dz,
        speed: DISPENSER_SPEED, inaccuracy: DISPENSER_INACCURACY,
        baseDamage: ARROW_BASE_DAMAGE, fromPlayer: false,
        potion: it.id === TIPPED_ARROW_ITEM ? (it.damage | 0) : null,
        spectral: it.id === SPECTRAL_ARROW_ITEM,
        item: { id: it.id, count: 1, damage: it.damage | 0, nbt: it.nbt || null },
      });
      this.playSoundEvent263('entity.arrow.shoot', tx + 0.5, ty + 0.5, tz + 0.5, 1, 1.2, { entityId: shot.id });
      after(); return;
    }
    // snowballs (332) and eggs (344) leave as real projectiles (vanilla)
    if (it.id === 332 || it.id === 344) {
      this.spawnThrowable(it.id === 332 ? 'snow' : 'egg',
        tx + 0.5, ty + 0.5, tz + 0.5, dx, dy, dz, [x + 0.5, y + 0.5, z + 0.5]);
      after(); return;
    }
    if (it.id === B.TNT) { this.spawnPrimedTNT(tx + 0.5, ty + 0.5, tz + 0.5); after(); return; }
    // firework rockets (401; keep legacy 402 alias): launch along facing with
    // an upward bias (vanilla BehaviorDispenseFireworks arcs side shots skyward)
    if (it.id === 401 || it.id === 402) {
      this.launchRocket(tx + 0.5, ty + 0.5, tz + 0.5, it, [dx * 1.2, dy * 1.2 + 0.5, dz * 1.2]);
      after(); return;
    }
    if ((it.id === 326 || it.id === 327) && tid === 0) {
      this.setBlock(tx, ty, tz, st(it.id === 326 ? B.WATER_S : B.LAVA_S));
      this.dispReturn(key, si, { id: 325, count: 1, damage: 0, nbt: null });
      after(); return;
    }
    if (it.id === 325 && (tid === B.WATER_S || tid === 10 || tid === B.LAVA_S)) {
      this.setBlock(tx, ty, tz, 0);
      this.dispReturn(key, si, { id: tid === B.LAVA_S ? 327 : 326, count: 1, damage: 0, nbt: null });
      after(); return;
    }
    if (it.id === 259 && tid === B.TNT) {
      this.igniteTNT(tx, ty, tz);
      it.damage = (it.damage || 0) + 1;
      if (it.damage < (this.maxDura.get(259) || 65)) this.dispReturn(key, si, it);
      after(); return;
    }
    if (it.id === 385) {
      // dispenser fire charge (vanilla BehaviorDispenseFireball): small
      // fireball (type 64, power 1) along facing; consumed either way
      if (this.mobs) {
        const [vx, vy, vz] = [dx, dy, dz];
        const id2 = this.nextEid++;
        this.mobs.fireballs.set(id2, { x: tx + 0.5, y: ty + 0.5, z: tz + 0.5, vx: vx * 1.0, vy: vy * 1.0, vz: vz * 1.0, age: 0, power: 1, skull: false });
        this.send({ name: 'spawn_entity', entityId: id2, type: 64, x: tx + 0.5, y: ty + 0.5, z: tz + 0.5, pitch: 0, yaw: 0, objectData: 0, velocity: { x: 0, y: 0, z: 0 } });
      } else eject(it);
      after(); return;
    }
    eject(it);
  }

  playNote(x, y, z) {
    // vanilla: 25 semitones F#3-F#5; instrument from the block below
    const k = x + ',' + y + ',' + z;
    const tune = (this.noteTune && this.noteTune.get(k)) || 0;
    const below = idOf(this.getBlock(x, y - 1, z));
    const wood = below === 5 || below === 17 || below === 162 || below === 53 || below === 58 || below === 134 || below === 135 || below === 136;
    const drum = below === 1 || below === 4 || below === 7 || below === 24 || below === 43 || below === 44 || below === 45 || below === 48 || below === 49 || below === 67 || below === 98;
    const snare = below === 12 || below === 13 || below === 88;
    const hat = below === 20 || below === 102;
    const belowName = this.blockSoundName263(x, y - 1, z, below, 0);
    let inst = wood ? 'block.note_block.bass' : snare ? 'block.note_block.snare' : hat ? 'block.note_block.hat' : drum ? 'block.note_block.basedrum' : 'block.note_block.harp';
    if (/gold_block/.test(belowName)) inst = 'block.note_block.bell';
    else if (/clay|terracotta|honeycomb/.test(belowName)) inst = 'block.note_block.flute';
    else if (/wool/.test(belowName)) inst = 'block.note_block.guitar';
    else if (/packed_ice|emerald_block/.test(belowName)) inst = below === 133 ? 'block.note_block.chime' : 'block.note_block.bit';
    else if (/bone_block/.test(belowName)) inst = 'block.note_block.xylophone';
    else if (/iron_block/.test(belowName)) inst = 'block.note_block.iron_xylophone';
    else if (/soul_sand/.test(belowName)) inst = 'block.note_block.cow_bell';
    else if (/pumpkin/.test(belowName)) inst = 'block.note_block.didgeridoo';
    else if (/hay_block/.test(belowName)) inst = 'block.note_block.banjo';
    else if (/glowstone/.test(belowName)) inst = 'block.note_block.pling';
    // 26.3 copper note-block instruments follow the oxidation stage.
    if (/(^|_)(copper_block|copper|cut_copper|chiseled_copper|copper_bulb|copper_grate)$/.test(belowName) &&
        !/copper_ore|raw_copper/.test(belowName)) {
      if (/oxidized/.test(belowName)) inst = 'block.note_block.trumpet_oxidized';
      else if (/weathered/.test(belowName)) inst = 'block.note_block.trumpet_weathered';
      else if (/exposed/.test(belowName)) inst = 'block.note_block.trumpet_exposed';
      else inst = 'block.note_block.trumpet';
    }
    // 26.3 mob-head instruments imitate the mob's voice.
    const headIm = {
      skeleton_skull: 'skeleton', wither_skeleton_skull: 'wither_skeleton',
      zombie_head: 'zombie', creeper_head: 'creeper',
      dragon_head: 'ender_dragon', piglin_head: 'piglin',
    }[belowName];
    if (headIm) inst = 'block.' + 'note_block.imitate.' + headIm;
    else if (below === B.SKULL) {
      const kind = this.skulls && this.skulls.get(x + ',' + (y - 1) + ',' + z);
      const imName = ['skeleton', 'wither_skeleton', 'zombie', null, 'creeper', 'ender_dragon', 'piglin'][kind | 0];
      if (imName) inst = 'block.' + 'note_block.imitate.' + imName;
    }
    const pitch = Math.pow(2, (tune - 12) / 12);
    this.playSoundEvent263(inst, x + 0.5, y + 0.5, z + 0.5, 3, pitch);
    // note block played (vanilla stat; tuning counted separately at the click)
    try { this.stat('stat.noteblockPlayed'); } catch {}
  }

  spawnPrimedTNT(x, y, z) {
    const eid = this.nextEid++;
    if (!this.tnts) this.tnts = new Map();
    const rec = { id: eid, eid, x, y, z, fuse: 80 };
    this.tnts.set(eid, rec);
    const md = spawnMeta263('tnt', tntMetaValues263(rec), rec);
    this.send({ name: 'spawn_entity', entityId: eid, type: 50, x, y, z, pitch: 0, yaw: 0, objectData: 1, velocity: { x: 0, y: 0, z: 0 }, name263: 'minecraft:tnt', metadata: md });
  }

  igniteTNT(x, y, z) {
    if (idOf(this.getBlock(x, y, z)) !== B.TNT) return;
    this.setBlock(x, y, z, 0, { noGravity: true });
    this.spawnPrimedTNT(x + 0.5, y + 0.5, z + 0.5);
    this.playSoundEvent263('entity.tnt.primed', x + 0.5, y + 0.5, z + 0.5, 1, 1);
  }

  tntTick() {
    if (!this.tnts || !this.tnts.size) return;
    for (const [eid, t] of this.tnts) {
      t.fuse--;
      if (t.fuse <= 0) {
        this.tnts.delete(eid);
        this.send({ name: 'entity_destroy', entityIds: [eid] });
        this.explode(t.x, t.y, t.z, 4);
      } else {
        sendMetaDiff263(this, t, 'tnt', tntMetaValues263(t));
      }
    }
  }

  // Blast resistance of a block, or null for air (Explosion.doExplosionA).
  blastResistance(bx, by, bz) {
    if (by < -64 || by > 319) return 1200;
    const s = this.getBlock(bx, by, bz), id = idOf(s);
    if (!id) return null;
    const def = this.blockRow(id);
    return def && def.resistance !== undefined ? (+def.resistance || 0) : 0.3;
  }

  waterAt(x, y, z) {
    const id = idOf(this.getBlock(Math.floor(x), Math.floor(y), Math.floor(z)));
    return id === B.WATER || id === B.WATER_S || id === B.BUBBLE;
  }

  explode(x, y, z, power, src = null) {
    // Vanilla Explosion (vanilla/explosion.js): one ray per 16^3 shell cell
    // with 0.3 randomness, each hit block absorbing (resistance + 0.3) * 0.3,
    // 1/power drop chance, entity damage by distance x exposure through
    // damage() (armour + Resistance), and knockback. Water stops the damage
    // but not the knockback.
    const resistanceOf = (bx, by, bz) => this.blastResistance(bx, by, bz);
    const solidAt = (bx, by, bz) => this.blastResistance(bx, by, bz) !== null;
    const hit = blastBlocks(x, y, z, power, resistanceOf);
    const recs = [];
    const chain = [];
    for (const b of hit.values()) {
      const s = this.getBlock(b.x, b.y, b.z), bid = idOf(s);
      if (!bid) continue;
      const bm = metaOf(s);
      const nb = this.nativeBlock263At ? this.nativeBlock263At(b.x, b.y, b.z) : null;
      this.setBlock(b.x, b.y, b.z, 0, { noGravity: true });
      this.popPaintings(b.x, b.y, b.z); // support gone: hung paintings pop
      this.popFrames(b.x, b.y, b.z); // support gone: hung item frames pop
      if (bid === B.TNT) { chain.push(b); continue; } // primed chain reaction
      if (Math.random() < 1 / power) this.dropForBlock(bid, bm, b.x, b.y, b.z, null, nb);
      recs.push({ x: b.x - Math.floor(x), y: b.y - Math.floor(y), z: b.z - Math.floor(z) });
    }
    this.send({ name: 'explosion', x, y, z, radius: power, records: recs, motionX: 0, motionY: 0, motionZ: 0 });
    // no named sound here: the client's explosion handler already plays random.explode
    // at volume 4 with the native pitch (1 + (r - r) * .2) * .7. A second send doubled it.
    for (const b of chain) this.spawnPrimedTNT(b.x + 0.5, b.y + 0.5, b.z + 0.5);
    const diffMul = this.difficulty === 0 ? 0 : this.difficulty === 1 ? 0.5 : this.difficulty === 2 ? 1 : 1.5;
    const one = (ex, ey, ez, width, height, apply) => {
      const dist = Math.hypot(ex - x, ey + height / 2 - y, ez - z);
      if (dist > power * 2) return;
      let exp = 1;
      try { exp = blockExposure(x, y, z, entityBox(ex, ey, ez, width, height), solidAt); } catch {}
      let kb = blastKnockback(power, dist, exp);
      let dmg = blastDamage(power, dist, exp);
      if (this.waterAt(ex, ey + height / 2, ez) || this.waterAt(ex, ey + 0.1, ez)) {
        // water stops the damage but not the push: knockback ignores water
        dmg = 0;
        try {
          const noWater = (bx, by, bz) => {
            if (this.blastResistance(bx, by, bz) === null) return false;
            const id = idOf(this.getBlock(bx, by, bz));
            return id !== B.WATER && id !== B.WATER_S && id !== B.BUBBLE;
          };
          exp = Math.max(exp, blockExposure(x, y, z, entityBox(ex, ey, ez, width, height), noWater));
          kb = blastKnockback(power, dist, exp);
        } catch {}
      }
      apply(dmg, kb, ex - x, ez - z, dist);
    };
    one(this.pos.x, this.pos.y, this.pos.z, 0.6, 1.8, (dmg, kb, dx, dz, dist) => {
      if (dmg > 0 && !this.noHarm() && !this.game.player.invulnerable) this.damage(dmg * diffMul, 'explode', src);
      if (kb > 0) {
        const inv = dist > 0 ? 1 / dist : 0;
        this.send({ name: 'entity_velocity', entityId: 1, velocity: { x: dx * inv * kb, y: kb, z: dz * inv * kb } });
      }
    });
    if (this.mobs) for (const m of this.mobs.list.values()) {
      one(m.x, m.y, m.z, 0.6, m.type === 56 ? 1.9 : 1.8, (dmg, kb, dx, dz, dist) => {
        const inv = dist > 0 ? 1 / dist : 0;
        const kv = kb > 0 ? { x: dx * inv * kb, y: kb, z: dz * inv * kb } : null;
        if (dmg > 0) {
          if (this.generator === '263') m._lootDmg = { explosion: true };
          this.mobs.hurt(m.id, dmg, x, z, 1, 0, 0, kv);
        } else if (kv) { m.vx += kv.x; m.vz += kv.z; m.vy = Math.max(m.vy, kv.y); }
      });
    }
  }

  isFluid(id) { return id === B.WATER || id === B.WATER_S || id === 10 || id === B.LAVA_S; }

  schedFluid(x, y, z) {
    // queue a flow update: water every 5 ticks, lava every 30 (vanilla rates)
    const id = idOf(this.getBlock(x, y, z));
    if (!this.isFluid(id)) return;
    if (!this.rsFluid) this.rsFluid = this.newSimQueue('fluid');
    const k = x + ',' + y + ',' + z;
    if (this.rsFluid.has(k)) return;
    const lava = id === 10 || id === B.LAVA_S;
    this.rsFluid.set(k, { x, y, z, until: this.tickN + (lava ? 30 : 5) });
  }

  adjFluid(x, y, z) {
    // a change at (x,y,z): wake flow updates on any fluid touching it
    this.schedFluid(x, y, z);
    for (const [dx, dy, dz] of NB6)
      this.schedFluid(x + dx, y + dy, z + dz);
  }

  fluidTick() {
    if (!this.rsFluid) return;
    if (this.simFluidOn && this.rsFluid instanceof SimQueue) {
      // Fast path: resident queue + resident grid in one wasm call. The queue
      // op log is flushed, due entries pop in insertion order, and the grid
      // planner reads/writes neighbour cells directly inside wasm memory.
      if (this.sim && this.sim.ready && typeof this.sim.popDueResident === 'function' &&
          typeof this.sim.fluidTickGridRaw === 'function' && this.rsFluid.map.size <= 8192 &&
          (this.rsFluid.map.size || this.rsFluid.opN)) {
        const rr = this.sim.popDueResident(this.rsFluid.qid, this.tickN, 150, this.rsFluid.opBuf, this.rsFluid.opN);
        if (rr) {
          this.rsFluid.opN = 0;
          const ro = rr.o, rn = rr.n;
          const batch = rn ? this.sim.fluidTickGridRaw(ro, rn) : { n: 0, o: null };
          if (batch) {
            let ai = 0;
            const o = batch.o, n = batch.n;
            for (let i = 0; i < rn; i++) {
              const rb = i * 5;
              const k = (ro[rb] | 0) + ',' + (ro[rb + 1] | 0) + ',' + (ro[rb + 2] | 0);
              this.rsFluid.map.delete(k);
              while (ai < n && (o[ai * 8 + 6] >>> 0) === i) {
                const b = ai * 8;
                this.applyFluidAction(o[b] | 0, o[b + 1] | 0, o[b + 2] | 0,
                  o[b + 3] | 0, o[b + 4] & 0xffff, o[b + 5] & 0xffff);
                ai++;
              }
            }
            if (!this.rsFluid || !this.rsFluid.size) this.rsFluid = null;
            return;
          }
          // grid fallback: pack cells from the popped records
          if (rn) {
            const cells = new Array(rn);
            for (let i = 0; i < rn; i++) {
              const rb = i * 5;
              cells[i] = { x: ro[rb] | 0, y: ro[rb + 1] | 0, z: ro[rb + 2] | 0 };
            }
            const b2 = this.sim.fluidTickBatch ? this.sim.fluidTickBatch(cells) : null;
            if (b2) {
              let ai = 0;
              const o = b2.o, n = b2.n;
              for (let i = 0; i < rn; i++) {
                const rb = i * 5;
                const k = (ro[rb] | 0) + ',' + (ro[rb + 1] | 0) + ',' + (ro[rb + 2] | 0);
                this.rsFluid.map.delete(k);
                while (ai < n && (o[ai * 8 + 6] >>> 0) === i) {
                  const b = ai * 8;
                  this.applyFluidAction(o[b] | 0, o[b + 1] | 0, o[b + 2] | 0,
                    o[b + 3] | 0, o[b + 4] & 0xffff, o[b + 5] & 0xffff);
                  ai++;
                }
              }
              if (!this.rsFluid || !this.rsFluid.size) this.rsFluid = null;
              return;
            }
          } else {
            if (!this.rsFluid || !this.rsFluid.size) this.rsFluid = null;
            return;
          }
        }
      }
      const due = this.rsFluid.dueBatch(this.tickN, 150);
      if (due) {
        const cells = new Array(due.length);
        for (let i = 0; i < due.length; i++) cells[i] = due[i][1];
        let batch = (this.sim && typeof this.sim.fluidTickGrid === 'function')
          ? this.sim.fluidTickGrid(cells) : null;
        if (!batch && this.sim && typeof this.sim.fluidTickBatch === 'function')
          batch = this.sim.fluidTickBatch(cells);
        if (batch) {
          let ai = 0;
          const o = batch.o, n = batch.n;
          for (let i = 0; i < due.length; i++) {
            const [k] = due[i];
            if (this.rsFluid.map.get(k) !== undefined) this.rsFluid.map.delete(k);
            while (ai < n && (o[ai * 8 + 6] >>> 0) === i) {
              const b = ai * 8;
              this.applyFluidAction(o[b] | 0, o[b + 1] | 0, o[b + 2] | 0,
                o[b + 3] | 0, o[b + 4] & 0xffff, o[b + 5] & 0xffff);
              ai++;
            }
          }
        } else {
          for (const [k, q] of due) {
            this.rsFluid.map.delete(k);
            try { this.updateFluid(q.x, q.y, q.z); } catch {}
          }
        }
        if (!this.rsFluid || !this.rsFluid.size) this.rsFluid = null;
        return;
      }
      this.rsFluid.runDueRust(this.tickN, 150, (k, q) => {
        try { this.updateFluid(q.x, q.y, q.z); } catch {}
      });
      if (!this.rsFluid || !this.rsFluid.size) this.rsFluid = null;
      return;
    }
    let n = 0;
    // Count budget (~150/tick) plus a wall-clock cap (~8ms): per-cell cost
    // varies wildly (a waterfall cell popping fragile blocks + notifying
    // redstone costs 100x a still check), so count alone still admitted
    // 50ms+ spikes during flight. Same eventual outcome, vanilla-like
    // pacing — deferred cells run on the next tick.
    const t0 = (typeof performance !== 'undefined' ? performance.now() : Date.now());
    for (const [k, q] of this.rsFluid) {
      if (++n > 150) break; // per-tick budget; rest next tick
      if ((n & 15) === 0 && ((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0) > 8) break;
      if (this.tickN >= q.until) {
        this.rsFluid.delete(k);
        try { this.updateFluid(q.x, q.y, q.z); } catch {}
      }
    }
    if (!this.rsFluid.size) this.rsFluid = null;
  }

  trySetFluid(x, y, z, water, lvl, falling) {
    if (y < -64 || y > 319) return false;
    const s = this.getBlock(x, y, z), id = idOf(s), m = metaOf(s);
    const myFlow = water ? B.WATER : 10, myStill = water ? B.WATER_S : B.LAVA_S;
    const opFlow = water ? 10 : B.WATER, opStill = water ? B.LAVA_S : B.WATER_S;
    if (id === myStill) return false; // stills never yield to flow
    if (id === opStill || id === opFlow) {
      // lava-water contact: obsidian off a lava source, else cobble (vanilla)
      this.setBlock(x, y, z, st(id === B.LAVA_S ? B.OBSIDIAN : B.COBBLE, 0), { noGen: true });
      this.playSoundEvent263('block.lava.extinguish', x + 0.5, y + 0.5, z + 0.5, 1, 1);
      return true;
    }
    if (id === myFlow) {
      // Wetter-or-equal never yields, regardless of falling bits (vanilla
      // pressure: flow only moves downhill). The old guard let a sideways
      // non-falling spread overwrite a wetter-or-equal FALLING cell, flipping
      // it drier + un-falling; neighbors then re-wet it and the pair flapped
      // forever, self-sustaining the queue (~1.7k adds/s with zero new
      // chunks on wtestfluid1). This restores per-cell monotonicity, so the
      // cascade is finite and the queue converges.
      if ((m & 7) <= lvl) return false; // already wetter
      if ((m & 8) && !falling) {
        // keep falling while the column continues below (vanilla: water with
        // passable ground below stays falling instead of ponding mid-air)
        const bi = idOf(this.getBlock(x, y - 1, z));
        if (bi === 0 || this.isFluid(bi)) { falling = true; }
      }
    } else if (id !== 0 && !FRAGILE.has(id)) return false; // solid: blocked
    const want = (falling ? 8 : 0) | (lvl & 7);
    if (FRAGILE.has(id)) this.dropForBlock(id, m, x, y, z, null); // wash away + drop (no tool)
    if (id !== 0) { this.popPaintings(x, y, z); this.popFrames(x, y, z); } // hung art pops too
    // noGen: at the streaming edge the target cell may belong to a chunk
    // that hasn't streamed yet — spreading into it must wait a tick, not
    // synchronously generate the whole chunk on the tick thread.
    this.setBlock(x, y, z, st(myFlow, want), { noGen: true });
    return true;
  }

  applyFluidAction(tx, ty, tz, op, newState, oldState) {
    if (op === 1) {
      const oldId = oldState >> 4, oldMeta = oldState & 15;
      if (FRAGILE.has(oldId)) this.dropForBlock(oldId, oldMeta, tx, ty, tz, null);
      if (oldId !== 0) { this.popPaintings(tx, ty, tz); this.popFrames(tx, ty, tz); }
      this.setBlock(tx, ty, tz, newState, { noGen: true });
    } else if (op === 2) {
      this.setBlock(tx, ty, tz, newState, { noGen: true });
      this.playSoundEvent263('block.lava.extinguish', tx + 0.5, ty + 0.5, tz + 0.5, 1, 1);
    }
  }

  updateFluid(x, y, z) {
    if (this.simFluidOn && this.sim && this.sim.ready) {
      const acts = this.sim.fluidUpdate(x, y, z);
      for (const a of acts) {
        this.applyFluidAction(x + a.dx, y + a.dy, z + a.dz, a.op, a.newState, a.oldState);
      }
      return;
    }
    const s = this.getBlock(x, y, z), id = idOf(s), m = metaOf(s);
    const water = id === B.WATER || id === B.WATER_S;
    const lava = id === 10 || id === B.LAVA_S;
    if (!water && !lava) return;
    const still = id === B.WATER_S || id === B.LAVA_S;
    const maxLvl = water ? 7 : 3; // lava only runs 3 out (vanilla overworld)
    const lvl = still ? 0 : (m & 7);
    const eff = (still || (m & 8)) ? 0 : lvl; // stills + falls spread full-strength
    // down first (vanilla priority): waterfalls keep level 0 falling
    this.trySetFluid(x, y - 1, z, water, 0, true);
    if (eff < maxLvl) {
      for (let i = 0; i < 8; i += 2)
        this.trySetFluid(x + FLUID_DIRS[i], y, z + FLUID_DIRS[i + 1], water, eff + 1, false);
    }
  }

  placeFire(x, y, z) {
    // fire goes into air or any replaceable (vanilla: it burns there)
    const s = this.getBlock(x, y, z), id = idOf(s);
    if (id !== 0 && !FRAGILE.has(id) && id !== B.SNOW) return false;
    if (FRAGILE.has(id)) this.dropForBlock(id, metaOf(s), x, y, z, null);
    if (id !== 0) { this.popPaintings(x, y, z); this.popFrames(x, y, z); } // hung art pops too
    this.setBlock(x, y, z, st(B.FIRE, 0), { noGen: true });
    this.playSoundEvent263('block.fire.ambient', x + 0.5, y + 0.5, z + 0.5, 0.5, 0.9 + Math.random() * 0.2);
    return true;
  }

  schedFire(x, y, z, id) {
    // queue a fire/lava ignition check (vanilla fire tickRate 30)
    if (id === undefined) id = idOf(this.getBlock(x, y, z));
    if (id !== B.FIRE && id !== 10 && id !== B.LAVA_S) return;
    if (!this.rsFire) this.rsFire = new Map();
    const k = x + ',' + y + ',' + z;
    if (this.rsFire.has(k)) return;
    this.rsFire.set(k, { x, y, z, until: this.tickN + 30 });
  }

  adjFire(x, y, z) {
    // any change wakes fire/lava cells in the 3-cube (spread + lava ignite)
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++)
      this.schedFire(x + dx, y + dy, z + dz);
  }

  // Shared fire/grow wake: setBlock used to run two separate 27-cell scans
  // (adjFire + adjGrow), each doing its own getBlock and key build. Fluid
  // cascades paid that on every block write (14% of fluidTick). The 3-cube
  // order is unchanged, so per-queue insertion order (and thus tick order)
  // matches the two-pass version.
  adjFireGrow(x, y, z, doFire, doGrow) {
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) {
      const ax = x + dx, ay = y + dy, az = z + dz;
      const id = idOf(this.getBlock(ax, ay, az));
      if (doFire) this.schedFire(ax, ay, az, id);
      if (doGrow) this.schedGrow(ax, ay, az, id);
    }
  }

  fireTick() {
    if (!this.rsFire) return;
    let n = 0;
    for (const [k, q] of this.rsFire) {
      if (++n > 100) break; // per-tick budget; rest next tick
      if (this.tickN >= q.until) {
        this.rsFire.delete(k);
        try { this.updateFire(q.x, q.y, q.z); } catch {}
      }
    }
    if (!this.rsFire.size) this.rsFire = null;
  }

  updateFire(x, y, z) {
    // gamerule (vanilla: false stops spread, burnout and lava ignition)
    if (!this.rules.doFireTick) return;
    const s = this.getBlock(x, y, z), id = idOf(s);
    if (id === 10 || id === B.LAVA_S) {
      // lava ignites flammables nearby (vanilla radius ~2): air over a
      // flammable bed catches with encouragement-scaled chance.
      // PERF: lava with zero encouragement anywhere in range sleeps instead
      // of re-queuing — it can only ignite when a neighbor changes, and every
      // neighbor change wakes it via adjFire. (Before: every lava cell in
      // loaded chunks sat in rsFire forever, 100/tick × ~100 getBlocks each.)
      let encMax = 0;
      for (let dx = -2; dx <= 2; dx++) for (let dy = -1; dy <= 2; dy++) for (let dz = -2; dz <= 2; dz++) {
        const ax = x + dx, ay = y + dy, az = z + dz;
        if (idOf(this.getBlock(ax, ay, az)) !== 0) continue;
        const enc = (FLAMMABLE[idOf(this.getBlock(ax, ay - 1, az))] || [0, 0])[0];
        if (enc > encMax) encMax = enc;
        if (enc > 0 && Math.random() < enc / 600) this.placeFire(ax, ay, az);
      }
      if (encMax > 0) this.schedFire(x, y, z); // lava keeps trying (re-queued explicitly)
      return;
    }
    if (id !== B.FIRE) return;
    const age = metaOf(s);
    const below = idOf(this.getBlock(x, y - 1, z));
    const infinite = below === B.NETHERRACK; // vanilla: eternal on netherrack
    // survival: needs solid floor or a flammable neighbor, else pops fast
    let fuel = false;
    for (const [dx, dy, dz] of FACE) {
      if (FLAMMABLE[idOf(this.getBlock(x + dx, y + dy, z + dz))]) { fuel = true; break; }
    }
    if (!infinite && !this.isOpaqueCube(x, y - 1, z) && !fuel) {
      this.setBlock(x, y, z, 0, { noFluid: true });
      return;
    }
    if (!infinite && age >= 15 && Math.random() < 0.25) {
      this.setBlock(x, y, z, 0, { noFluid: true }); // burned out
      return;
    }
    // burn flammable neighbors away (TNT ignites instead), ignite air
    // pockets sitting in encouragement
    for (const [dx, dy, dz] of FACE) {
      const nx = x + dx, ny = y + dy, nz = z + dz;
      const nid = idOf(this.getBlock(nx, ny, nz));
      const fl = FLAMMABLE[nid];
      if (fl && Math.random() < fl[1] / 300) {
        if (nid === B.TNT) this.igniteTNT(nx, ny, nz);
        else { this.setBlock(nx, ny, nz, 0); this.popPaintings(nx, ny, nz); this.popFrames(nx, ny, nz); }
      } else if (nid === 0) {
        let enc = 0;
        for (const [ex, ey, ez] of FACE)
          enc = Math.max(enc, (FLAMMABLE[idOf(this.getBlock(nx + ex, ny + ey, nz + ez))] || [0, 0])[0]);
        if (enc > 0 && Math.random() < enc / 300)
          this.placeFire(nx, ny, nz);
      }
    }
    if (!infinite && age < 15 && Math.random() < 0.5)
      this.setBlock(x, y, z, st(B.FIRE, age + 1), { noFluid: true });
    else this.schedFire(x, y, z); // keep the cell live (no-op state write skips re-queue)
  }

  schedGrow(x, y, z, id) {
    // queue a crop/farmland/reed/sapling growth check (vanilla random-tick
    // equivalent: every 360/randomTickSpeed ticks with per-type chance, so
    // wheat takes minutes at the default 3; randomTickSpeed 0 stops it)
    if (id === undefined) id = idOf(this.getBlock(x, y, z));
    if (id !== B.WHEAT && id !== B.CARROT && id !== B.POTATO && id !== B.STEM_P &&
      id !== B.STEM_M && id !== B.NETHERWART && id !== B.COCOA && id !== B.REEDS &&
      id !== B.CACTUS && id !== B.FARMLAND && id !== B.SAPLING && id !== B.BEETROOTS &&
      id !== B.LEAVES && id !== B.LEAVES2 && id !== B.WATER_S && id !== B.KELP && id !== B.TURTLE_EGG) return;
    if (!this.rsGrow) this.rsGrow = new Map();
    const k = x + ',' + y + ',' + z;
    if (this.rsGrow.has(k)) return;
    const speed = this.rules.randomTickSpeed | 0;
    if (speed <= 0) return; // no random ticks: nothing schedules
    this.rsGrow.set(k, { x, y, z, until: this.tickN + Math.max(1, Math.round(360 / speed)) });
  }

  adjGrow(x, y, z) {
    // soil/water/light changes wake growers in the 3-cube
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++)
      this.schedGrow(x + dx, y + dy, z + dz);
  }

  // ---- farmland trampling (BlockFarmland.onFallenUpon) + snowfall --------
  static COLD_BIOMES = new Set([10, 11, 12, 13, 26, 30, 31, 140, 158]);
  static TRAMPLE_CROPS = new Set([59, 141, 142, 207, 244]); // wheat/carrot/potato/beetroot/sweet berry

  trampleFarmland(x, y, z) {
    // a fall over 0.5 onto farmland turns it to dirt; a crop above pops
    if (idOf(this.getBlock(x, y, z)) !== B.FARMLAND) return false;
    const above = this.getBlock(x, y + 1, z), aid = idOf(above);
    if (aid) {
      const nb = this.nativeBlock263At ? this.nativeBlock263At(x, y + 1, z) : null;
      this.setBlock(x, y + 1, z, 0, { noGravity: true });
      if (LocalServer.TRAMPLE_CROPS.has(aid)) this.dropForBlock(aid, metaOf(above), x, y + 1, z, null, nb);
    }
    this.setBlock(x, y, z, st(B.DIRT, 0));
    this.playSoundEvent263('block.gravel.break', x + 0.5, y + 0.5, z + 0.5, 1, 0.8);
    this.adjGrow(x, y, z);
    return true;
  }

  snowTick() {
    // snowfall build-up: in a cold biome while it rains, snow layers form and
    // deepen (vanilla BlockSnow random tick). A few columns per tick near the
    // player keeps it cheap.
    if (!this.raining) return;
    for (let n = 0; n < 3; n++) {
      if (Math.random() > 0.25) continue;
      const x = Math.floor(this.pos.x) + Math.floor(Math.random() * 32) - 16;
      const z = Math.floor(this.pos.z) + Math.floor(Math.random() * 32) - 16;
      this.trySnowAt(x, z);
    }
  }

  trySnowAt(x, z) {
    if (!this.gen || !this.gen.biomeAt) return false;
    const bio = this.gen.biomeAt(x, z) & 127;
    if (!LocalServer.COLD_BIOMES.has(bio)) return false;
    let y = 319;
    while (y > -64 && idOf(this.getBlock(x, y, z)) === 0) y--;
    if (y <= -64) return false;
    const here = idOf(this.getBlock(x, y, z));
    if (here === B.WATER || here === B.WATER_S || here === B.ICE || here === B.LEAVES || here === B.LEAVES2) return false;
    if (here === B.SNOW && metaOf(this.getBlock(x, y, z)) < 7) { // deepen the layer already there
      this.setBlock(x, y, z, st(B.SNOW, metaOf(this.getBlock(x, y, z)) + 1), { noGravity: true });
      return true;
    }
    const above = this.getBlock(x, y + 1, z), aid = idOf(above);
    if (aid === 0) { this.setBlock(x, y + 1, z, st(B.SNOW, 0), { noGravity: true }); return true; }
    if (aid === B.SNOW && metaOf(above) < 7) {
      this.setBlock(x, y + 1, z, st(B.SNOW, metaOf(above) + 1), { noGravity: true });
      return true;
    }
    return false;
  }

  // ---- brewing recipes and tipped arrows ---------------------------------
  brewConvertible(slot, ing) {
    if (!slot || !ing) return false;
    if (this.brewRecipeFor(slot, ing)) return true;
    if (slot.id === 262 && ing.id === 441) return true; // arrow + lingering
    const table = this.brewTable();
    if (table && table.recipes && table.recipes.length) return false;
    // Legacy fallback only when the 26.3 table is absent.
    if (slot.id === 373) {
      if (ing.id === 437) return !!((slot.damage | 0) & 16384);
      return this.brewOutput(slot.damage || 0, ing.id) >= 0;
    }
    return false;
  }

  brewApply(slot, ing) {
    // returns the replacement slot item, or null when the mix is invalid
    if (!slot || !ing) return null;
    const recipe = this.brewRecipeFor(slot, ing);
    if (recipe && recipe.output) {
      const out = recipe.output;
      return { id: out.itemId | 0, count: slot.count || 1, damage: out.damage | 0, nbt: null };
    }
    if (slot.id === 262 && ing.id === 441) {
      // vanilla: one arrow + one lingering potion makes 8 tipped arrows
      return { id: 440, damage: (ing.damage | 0) & 0x3fff, count: 8, nbt: null };
    }
    const table = this.brewTable();
    if (table && table.recipes && table.recipes.length) return null;
    // Legacy fallback only when the 26.3 table is absent.
    if (slot.id === 373) {
      const d = slot.damage | 0;
      if (ing.id === 437) {
        if (!(d & 16384)) return null;
        return { id: 441, damage: d & ~16384, count: 1 };
      }
      const out = this.brewOutput(d, ing.id);
      if (out < 0) return null;
      slot.damage = out;
      return slot;
    }
    return null;
  }

  kelpGrowStep(x, y, z) {
    // B4d1: shared by random-tick growth and bonemeal — a kelp tip (252,
    // age<15) grows one block into water above (old cell becomes kelp_plant,
    // new tip age+1). Returns true if it grew.
    const s = this.getBlock(x, y, z);
    if (idOf(s) !== B.KELP || metaOf(s) >= 15) return false;
    const ab = idOf(this.getBlock(x, y + 1, z));
    if (ab !== B.WATER && ab !== B.WATER_S) return false;
    this.setBlock(x, y, z, st(B.KELP_PLANT, 0));
    this.setBlock(x, y + 1, z, st(B.KELP, Math.min(15, metaOf(s) + 1)));
    return true;
  }

  growTick() {
    if (!this.rsGrow) return;
    // randomTickSpeed 0 freezes the queue (vanilla has no random block ticks);
    // queued entries run again when the rule is raised.
    if ((this.rules.randomTickSpeed | 0) <= 0) return;
    let n = 0;
    for (const [k, q] of this.rsGrow) {
      if (++n > 100) break; // per-tick budget; rest next tick
      if (this.tickN >= q.until) {
        this.rsGrow.delete(k);
        try { this.updateGrow(q.x, q.y, q.z); } catch {}
      }
    }
    if (!this.rsGrow.size) this.rsGrow = null;
  }

  farmlandWet(x, y, z) {
    // vanilla: water within 4 blocks (and at most 1 above/below the field)
    for (let dx = -4; dx <= 4; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -4; dz <= 4; dz++) {
      const id = idOf(this.getBlock(x + dx, y + dy, z + dz));
      if (id === B.WATER || id === B.WATER_S) return true;
    }
    return false;
  }

  updateGrow(x, y, z) {
    const s = this.getBlock(x, y, z), id = idOf(s), m = metaOf(s);
    if (id === B.FARMLAND) {
      // hydrate near water, dry out otherwise (dry field stays tilled —
      // vanilla only reverts it to dirt when trampled)
      if (this.farmlandWet(x, y, z)) { if (m !== 7) this.setBlock(x, y, z, st(B.FARMLAND, 7)); }
      else if (m > 0) this.setBlock(x, y, z, st(B.FARMLAND, m - 1));
      this.schedGrow(x, y, z);
      return;
    }
    if (id === B.WHEAT || id === B.CARROT || id === B.POTATO || id === B.BEETROOTS) {
      const max = id === B.BEETROOTS ? 3 : 7;
      if (m >= max) return; // mature: done
      if (this.sensorLvl(x, y, z) < 9) { this.schedGrow(x, y, z); return; } // needs light
      const moist = metaOf(this.getBlock(x, y - 1, z)) > 0; // wet field below
      if (Math.random() < (moist ? 1 / 3 : 1 / 8)) this.setBlock(x, y, z, st(id, m + 1));
      else this.schedGrow(x, y, z);
      return;
    }
    if (id === B.STEM_P || id === B.STEM_M) {
      if (m < 7) {
        if (this.sensorLvl(x, y, z) >= 9 && Math.random() < 1 / 4) this.setBlock(x, y, z, st(id, m + 1));
        else this.schedGrow(x, y, z);
        return;
      }
      // mature stem fruits onto adjacent dirt/grass/farmland with air above
      const fruit = id === B.STEM_P ? B.PUMPKIN : B.MELON;
      const order = [[1, 0], [-1, 0], [0, 1], [0, -1]].sort(() => Math.random() - 0.5);
      for (const [dx, dz] of order) {
        const g = idOf(this.getBlock(x + dx, y - 1, z + dz));
        if ((g === 2 || g === 3 || g === B.FARMLAND) && idOf(this.getBlock(x + dx, y, z + dz)) === 0) {
          this.setBlock(x + dx, y, z + dz, st(fruit, 0));
          break;
        }
      }
      this.schedGrow(x, y, z); // keeps trying new sides (vanilla)
      return;
    }
    if (id === B.NETHERWART) {
      if (m < 3 && Math.random() < 1 / 4) this.setBlock(x, y, z, st(id, m + 1));
      else this.schedGrow(x, y, z);
      return;
    }
    if (id === B.COCOA) {
      if (m < 2 && Math.random() < 1 / 4) this.setBlock(x, y, z, st(id, m + 1));
      else this.schedGrow(x, y, z);
      return;
    }
    if (id === B.KELP) {
      // B4d1: kelp tip grows up into water while age < 15 (blockstates caps
      // age at 15 too; vanilla goes to 25 — max planted height 16 here)
      if (m >= 15) return; // mature: done
      if (this.kelpGrowStep(x, y, z)) return;
      this.schedGrow(x, y, z);
      return;
    }
    if (id === B.TURTLE_EGG) {
      // B-mobs-1: eggs crack at night only (vanilla BlockTurtleEgg random
      // ticks); the crack stage rides the eggHatch map (both meta bits are
      // the egg count). Each completed crack hatches one egg.
      const k = x + ',' + y + ',' + z;
      const t = ((this.time % 24000) + 24000) % 24000;
      if (!(t > 13000 && t < 23000) || Math.random() < 0.5) { this.schedGrow(x, y, z); return; }
      const h = ((this.eggHatch && this.eggHatch.get(k)) || 0) + 1;
      if (h < 2) {
        if (!this.eggHatch) this.eggHatch = new Map();
        this.eggHatch.set(k, h);
        this.playSoundEvent263('entity.turtle.egg_crack', x + 0.5, y + 0.5, z + 0.5, 1, 1);
        this.markDirty();
        this.schedGrow(x, y, z);
        return;
      }
      if (this.eggHatch) this.eggHatch.delete(k);
      const eggs = 1 + (m & 3);
      if (eggs > 1) this.setBlock(x, y, z, st(id, (eggs - 2) & 3), { noGravity: true });
      else this.setBlock(x, y, z, 0, { noGravity: true });
      const b = this.mobs.spawnTurtle(x + 0.5, y + 0.1, z + 0.5);
      b.baby = 24000; this.mobs.sendAgeMeta(b);
      this.playSoundEvent263('entity.turtle.egg_hatch', x + 0.5, y + 0.5, z + 0.5, 1, 1);
      this.markDirty();
      return;
    }

    if (id === B.REEDS || id === B.CACTUS) {      // grow taller to 3 if this is the tip (vanilla age meta gates it)
      if (idOf(this.getBlock(x, y + 1, z)) !== 0) return; // not the tip
      let h = 1;
      while (h < 3 && idOf(this.getBlock(x, y - h, z)) === id) h++;
      if (h >= 3) return; // full height: done
      if (m >= 15) {
        this.setBlock(x, y + 1, z, st(id, 0));
        this.setBlock(x, y, z, st(id, 0));
      } else this.setBlock(x, y, z, st(id, m + 1));
      return;
    }
    if (id === B.SAPLING) {
      // two-stage: ready-bit first, then a small oak (vanilla 2-stage)
      if (this.sensorLvl(x, y, z) < 9) { this.schedGrow(x, y, z); return; }
      if (!(m & 8)) { this.setBlock(x, y, z, st(id, (m & 7) | 8)); return; }
      this.growTree(x, y, z);
      return;
    }
    if (id === B.LEAVES || id === B.LEAVES2) {
      // one-shot: player-planted (bit 8) and log-supported leaves persist;
      // log breaks re-wake the 4-cube, orphans decay with drops
      if (m & 8) return;
      for (let dx = -4; dx <= 4; dx++) for (let dy = -4; dy <= 4; dy++) for (let dz = -4; dz <= 4; dz++) {
        const l = idOf(this.getBlock(x + dx, y + dy, z + dz));
        if (l === B.LOG || l === B.LOG2) return; // supported: done
      }
      this.dropForBlock(id, m, x, y, z, null);
      this.setBlock(x, y, z, 0);
      return;
    }
    if (id === B.WATER_S) {
      // still water with open sky in a cold biome freezes (vanilla);
      // warm/sheltered stills unregister (re-woken by the next edit nearby)
      if (!this.coldBiome(x, z)) return;
      for (let y2 = y + 1; y2 < 320; y2++) if (this.isOpaqueCube(x, y2, z)) return;
      this.setBlock(x, y, z, st(B.ICE, 0));
      return;
    }
  }

  coldBiome(x, z) {
    // 1.8 cold biomes where water freezes, or native 26.3 cold biome ids.
    const cx = Math.floor(x / 16), cz = Math.floor(z / 16);
    const c = this.chunks.get(this.key(cx, cz));
    if (!c || !c.biomes) return false;
    const id = c.biomes[((z & 15) << 4) | (x & 15)] | 0;
    if (c.sections263 || this.generator === '263') {
      try {
        const b = getBiome263(id);
        const n = String((b && b.name) || '');
        return /snow|frozen|ice|grove|peak|slope|taiga/.test(n);
      } catch { return false; }
    }
    return COLD_BIOME.has(id);
  }

  growTree(x, y, z) {
    // vanilla BlockSapling.generateTree (BlockSapling.java): per-type
    // generator (oak 10% big-tree else small, spruce 2x2 mega-pine else
    // taiga-2, birch forest, jungle 2x2 mega-jungle else small jungle
    // without vines, acacia savanna, dark oak 2x2 canopy or nothing).
    // Saplings clear before generating and are restored on failure.
    const cs = this.getBlock(x, y, z);
    if (idOf(cs) !== B.SAPLING) return;
    const type = metaOf(cs) & 7;
    const R = {
      nextInt(n) { return Math.floor(Math.random() * n); },
      nextFloat() { return Math.random(); },
      nextBoolean() { return Math.random() < 0.5; },
      nextLong() { return Math.floor(Math.random() * 4294967296) * 4294967296 + Math.floor(Math.random() * 4294967296); },
    };
    const get = (gx, gy, gz) => this.getBlock(gx, gy, gz);
    const put = (bx, by, bz, v) => this.setBlock(bx, by, bz, v,
      { noFluid: true, noFire: true, noGrow: true, noRS: true });
    const isType = (ox, oz, t) => {
      const q = this.getBlock(x + ox, y, z + oz);
      return idOf(q) === B.SAPLING && (metaOf(q) & 7) === t;
    };
    const find2x2 = (t) => {
      for (let i = 0; i >= -1; i--) for (let j = 0; j >= -1; j--) {
        if (isType(i, j, t) && isType(i + 1, j, t) && isType(i, j + 1, t) && isType(i + 1, j + 1, t)) return [i, j];
      }
      return null;
    };
    const JL = st(17, 3), JF = st(18, 3);
    let gen = null, ox = 0, oz = 0, need2 = false;
    if (type === 1) { // spruce
      const q = find2x2(1);
      if (q) { ox = q[0]; oz = q[1]; need2 = true; gen = (r, g, p) => genMegaPine(r, g, p, x + ox, y, z + oz, R.nextBoolean()); }
      else gen = (r, g, p) => genTaiga2(r, g, p, x, y, z);
    } else if (type === 2) gen = (r, g, p) => genForest(r, g, p, x, y, z, false);
    else if (type === 3) { // jungle
      const q = find2x2(3);
      if (q) { ox = q[0]; oz = q[1]; need2 = true; gen = (r, g, p) => genMegaJungle(r, g, p, x + ox, y, z + oz, JL, JF); }
      else gen = (r, g, p) => genTrees(r, g, p, x, y, z, { minH: 4 + R.nextInt(7), wood: JL, leaves: JF, vines: false });
    }
    else if (type === 4) gen = (r, g, p) => genSavanna(r, g, p, x, y, z);
    else if (type === 5) { // dark oak: 2x2 or nothing (sapling stays)
      const q = find2x2(5);
      if (!q) return;
      ox = q[0]; oz = q[1]; need2 = true;
      gen = (r, g, p) => genCanopy(r, g, p, x + ox, y, z + oz);
    } else gen = R.nextInt(10) === 0 // oak (0, default)
      ? (r, g, p) => genBigTree(r, g, p, x, y, z)
      : (r, g, p) => genTrees(r, g, p, x, y, z);
    const saved = [];
    if (need2) {
      for (let a = 0; a <= 1; a++) for (let b = 0; b <= 1; b++) {
        saved.push([x + ox + a, y, z + oz + b, this.getBlock(x + ox + a, y, z + oz + b)]);
        put(x + ox + a, y, z + oz + b, 0);
      }
    } else {
      saved.push([x, y, z, cs]);
      put(x, y, z, 0);
    }
    let ok = false;
    try { ok = gen(R, get, put); } catch { ok = false; }
    if (!ok) for (const [sx, sy, sz, ss] of saved) put(sx, sy, sz, ss);
    else for (let dx = -4; dx <= 4; dx++) for (let dy = -4; dy <= 4; dy++) for (let dz = -4; dz <= 4; dz++)
      this.schedGrow(x + dx, y + dy, z + dz); // log changes wake the 4-cube once
  }

  lightNetherPortal(x, y, z) {
    // vanilla 1.8 frame: obsidian rectangle, interior >= 2x3, outer <= 23.
    // Corners may be anything; the clicked cell anchors the scan.
    for (const alongX of [true, false]) {
      const g = (u, v) => idOf(this.getBlock(alongX ? u : x, v, alongX ? z : u));
      // drop to the lowest frame neighbor, then find the bottom edge
      let bx = x, by = y, bz = z;
      if (alongX) { while (g(bx, by - 1) === B.OBSIDIAN) by--; }
      else { while (g(bz, by - 1) === B.OBSIDIAN) by--; }
      let u0 = alongX ? bx : bz;
      while (g(u0 - 1, by) === B.OBSIDIAN) u0--;
      // bottom edge length (outer, corners exempt from the check below)
      let w = 0;
      while (g(u0 + w, by) === B.OBSIDIAN && w <= 23) w++;
      if (w < 4) continue;
      // side pillars must match in height
      const pillar = (u) => { let h = 0; while (g(u, by + h) === B.OBSIDIAN && h <= 23) h++; return h; };
      const h = pillar(u0);
      if (h < 5 || pillar(u0 + w - 1) !== h) continue;
      // top edge (corners exempt)
      let ok = true;
      for (let u = u0; u < u0 + w; u++) {
        const corner = u === u0 || u === u0 + w - 1;
        if (!corner && g(u, by + h - 1) !== B.OBSIDIAN) { ok = false; break; }
      }
      if (!ok) continue;
      // interior must be air/fire
      for (let u = u0 + 1; u < u0 + w - 1 && ok; u++)
        for (let v = by + 1; v < by + h - 1 && ok; v++)
          if (g(u, v) !== 0 && g(u, v) !== B.FIRE) ok = false;
      if (!ok) continue;
      for (let u = u0 + 1; u < u0 + w - 1; u++)
        for (let v = by + 1; v < by + h - 1; v++)
          this.setBlock(alongX ? u : x, v, alongX ? z : u, st(B.PORTAL, alongX ? 1 : 2));
      return true;
    }
    return false;
  }

  detectEndPortal(x, y, z) {
    // vanilla stronghold ring: 12 frames (3 per side, 5x5 with corners
    // AND edge-centers... precisely: |dx|==2&&|dz|<=1 or |dz|==2&&|dx|<=1)
    // all eyed -> the interior 3x3 becomes live end portal. Facing ignored.
    const ring = (dx, dz) => (Math.abs(dx) === 2 && Math.abs(dz) <= 1) || (Math.abs(dz) === 2 && Math.abs(dx) <= 1);
    for (let cx = x - 2; cx <= x + 2; cx++) for (let cz = z - 2; cz <= z + 2; cz++) {
      let ok = true;
      for (let dx = -2; dx <= 2 && ok; dx++) for (let dz = -2; dz <= 2 && ok; dz++) {
        if (!ring(dx, dz)) continue;
        const s = this.getBlock(cx + dx, y, cz + dz);
        if (idOf(s) !== B.FRAME || !(metaOf(s) & 4)) ok = false;
      }
      if (!ok) continue;
      let clear = true;
      for (let dx = -1; dx <= 1 && clear; dx++) for (let dz = -1; dz <= 1 && clear; dz++)
        if (idOf(this.getBlock(cx + dx, y, cz + dz)) !== 0) clear = false;
      if (!clear) continue;
      for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++)
        this.setBlock(cx + dx, y, cz + dz, st(B.PORTAL_END, 0));
      return true;
    }
    return false;
  }

  findPortal(tx, tz) {
    // nearest lit portal interior bottom within 16 (one-time scan per trip)
    for (let r = 0; r <= 16; r++)
      for (let dx = -r; dx <= r; dx++) for (let dz = -r; dz <= r; dz++) {
        if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
        for (let y = 8; y < 120; y++)
          if (idOf(this.getBlock(tx + dx, y, tz + dz)) === B.PORTAL)
            return { x: tx + dx + 0.5, y: y + 0.2, z: tz + dz + 0.5 };
      }
    return null;
  }

  buildPortal(tx, ty, tz, alongX) {
    // freestanding 4x5 obsidian frame + 2x3 portal (vanilla return-gate)
    const P = (o, v, s2) => this.setBlock(alongX ? tx + o : tx, v, alongX ? tz : tz + o, s2,
      { noFluid: true, noFire: true, noGrow: true, noRS: true });
    for (let o = -1; o <= 2; o++) {
      P(o, ty - 1, st(B.OBSIDIAN));
      P(o, ty + 3, st(B.OBSIDIAN));
      for (let v = 0; v <= 2; v++) {
        if (o === -1 || o === 2) P(o, ty + v, st(B.OBSIDIAN));
        else P(o, ty + v, st(B.PORTAL, alongX ? 1 : 2));
      }
    }
    return { x: tx + 0.5, y: ty + 0.2, z: tz + 0.5 };
  }

  netherExit(nx, nz) {
    const found = this.findPortal(nx, nz);
    if (found) return found;
    // find an air pocket with a solid non-lava floor, else a y=64 platform
    for (let r = 0; r <= 8; r++)
      for (let dx = -r; dx <= r; dx++) for (let dz = -r; dz <= r; dz++) {
        if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
        for (let y = 100; y > 10; y--) {
          const f = idOf(this.getBlock(nx + dx, y, nz + dz));
          if (idOf(this.getBlock(nx + dx, y + 1, nz + dz)) === 0 &&
            idOf(this.getBlock(nx + dx, y + 2, nz + dz)) === 0 &&
            f !== 0 && f !== 10 && f !== B.LAVA_S && f !== B.PORTAL && f !== B.FIRE)
            return this.buildPortal(nx + dx, y + 1, nz + dz, true);
        }
      }
    for (let dx = -2; dx <= 2; dx++) for (let dz = -2; dz <= 2; dz++)
      this.setBlock(nx + dx, 63, nz + dz, st(B.OBSIDIAN), { noFluid: true, noFire: true, noGrow: true, noRS: true });
    return this.buildPortal(nx, 64, nz, true);
  }

  async travelTo(dim, opts = {}) {
    const run = this.runId, trip = (this.tripId = (this.tripId || 0) + 1);
    const from = this.dim;
    if (from === dim && !opts.at) return;
    if (from !== dim) {
      this.playSoundEvent263('block.portal.travel', this.pos.x, this.pos.y, this.pos.z, 1, 0.8 + Math.random() * 0.4);
      // dimension-bound entities die with the old dimension client-side
      if (this.mobs) for (const id of [...this.mobs.list.keys()]) this.mobs.remove(id);
      if (from === 1) this.clearCrystals(); // object entities aren't in mobs.list
      for (const [eid] of this.drops) this.send({ name: 'entity_destroy', entityIds: [eid] });
      this.drops.clear();
      if (this.potions) { for (const [eid] of this.potions) this.send({ name: 'entity_destroy', entityIds: [eid] }); this.potions.clear(); }
      // item 3 entities are packed per dimension by swapDimState below; only
      // tell the client to drop the old dimension's copies here.
      if (this.lingered) { for (const [eid] of this.lingered) this.send({ name: 'entity_destroy', entityIds: [eid] }); }
      if (this.displays) { for (const [eid] of this.displays) this.send({ name: 'entity_destroy', entityIds: [eid] }); }
      if (this.boats) { for (const [eid] of this.boats) this.send({ name: 'entity_destroy', entityIds: [eid] }); this.ridingBoat = -1; }
      if (this.leashKnots) { for (const k of this.leashKnots.values()) if (k.eid !== null && k.eid !== undefined) this.send({ name: 'entity_destroy', entityIds: [k.eid] }); }
      if (this.carts) { for (const [eid] of this.carts) this.send({ name: 'entity_destroy', entityIds: [eid] }); }
      if (this.ridingCart >= 0) { this.ridingCart = -1; this.send({ name: 'attach_entity', entityId: 1, vehicleId: -1, leash: false }); }
      // clear the old dimension client-side, but keep its chunks in the
      // dimension's own store (new chunks overwrite by coord on the client)
      for (const k of [...this.chunks.keys()]) {
        const [cx, cz] = k.split(':')[1].split(',').map(Number);
        this.send({ name: 'map_chunk', x: cx, z: cz, groundUp: true, bitMap: 0, chunkData: new Uint8Array(0) });
        this.clientChunks.delete(k);
      }
      this.dimChunks.set(from, this.chunks);
      let next = this.dimChunks.get(dim);
      if (!next || next === this.chunks) { next = new Map(); this.dimChunks.set(dim, next); }
      this.chunks = next;
      this.chunkVer++;
      this.swapDimState(dim);
    }
    this.portalT = 0; this.portalCd = 200; // 10s loading grace (no bounce)
    let dest;
    if (opts.at) dest = opts.at;
    else if (dim === -1) {
      this.returnPos = { x: this.pos.x, y: this.pos.y, z: this.pos.z };
      dest = this.netherExit(Math.floor(this.pos.x / 8), Math.floor(this.pos.z / 8));
    } else if (dim === 1) {
      dest = { x: 100.5, y: 49.2, z: 0.5 }; // entry platform (see endergen)
    } else {
      // End exit fountain always leads to the overworld spawn (vanilla);
      // a stale nether returnPos must not hijack it.
      if (from === 1) this.returnPos = null;
      dest = this.returnPos ? { ...this.returnPos } : { x: this.spawn.x, y: this.spawn.y + 0.2, z: this.spawn.z };
      this.returnPos = null;
    }
    this.pos = { x: dest.x, y: dest.y, z: dest.z, yaw: this.pos.yaw, pitch: 0, onGround: false };
    this.persist();
    // dimension-first-visit achievements (vanilla: Nether + End portals)
    try {
      if (from !== dim) {
        if (dim === -1) this.achUnlock('portal');
        else if (dim === 1) this.achUnlock('theEnd');
      }
    } catch {}
    this.game.handlePacket({ name: 'respawn', dimension: dim, difficulty: this.difficulty, gamemode: this.gameMode | (this.hardcore ? 8 : 0), levelType: this.worldType });
    this.borderInit(); // the client resets its border on a dimension change (vanilla re-sends it)
    const pcx = Math.floor(this.pos.x / 16), pcz = Math.floor(this.pos.z / 16);
    await this.streamAround(pcx, pcz, 4);
    // stopped, or a newer trip superseded this one while streaming
    if (run !== this.runId || trip !== this.tripId) return;
    if (dim === 1) this.ensureDragon();
    this.spawnCarts(); // new dimension's persisted carts
    this.spawnPaintings(); // new dimension's persisted paintings
    this.spawnFrames(); // new dimension's persisted item frames
    spawnBoats263(this); // new dimension's persisted boats
    spawnDisplays263(this); // new dimension's display entities
    spawnClouds263(this); // new dimension's area effect clouds
    loadLeashLinks263(this, this.leashLinks || []);
    spawnLeashKnots263(this); // new dimension's leash knots
    this._leashSent = null; this.syncLeashLinks(false); // seed; restored mobs link as they stream in
    this.spawnStands(); // new dimension's persisted armor stands
    this.spawnArrows(); // new dimension's persisted stuck arrows
    this.spawnTNTs(); // this dimension's primed TNT
    this.spawnDrops(); // new dim's ground items
    this.spawnPearls(); // new dim's pearls in flight
    this.spawnOrbs(); // new dim's experience orbs
    this.sendBanners(); // new dimension's persisted banners
    this.sendDecoratedPots(); // new dimension's persisted decorated pot faces
    this.game.handlePacket({ name: 'position', x: this.pos.x, y: this.pos.y, z: this.pos.z, yaw: this.pos.yaw, pitch: 0, flags: 0 });
  }

  onWindowClick(p) {
    const inv = this.sinv;
    if (p.windowId === 0) {
      // 2x2 output take: snapshot the result for the craft detector
      let snap0 = null;
      try {
        if (p.slot === 0 && inv.craftResult && (inv.craftResult.count | 0) > 0) {
          snap0 = { id: inv.craftResult.id, dmg: inv.craftResult.damage | 0, before: this.countId(inv.craftResult.id) };
        }
      } catch {}
      inv.slotClick(p.slot, p.button, p.mode);
      try {
        if (snap0) {
          const n = this.countId(snap0.id) - snap0.before;
          if (n > 0) this.onCraftTake(snap0.id, n, snap0.dmg);
        }
      } catch {}
      this.send({ name: 'transaction', windowId: 0, action: p.action, accepted: true });
      this.syncInventory();
      return;
    }
    if (this.openWin && this.openWin.id === p.windowId) {
      // anvil output take: cost-gated, consumes inputs + XP (repair/combine
      // in E-2c2b; rename-only rung here). Intercept before the generic
      // slotClick so output can never be taken for free.
      if (this.openWin.anvilKey && p.slot === 2) {
        this.takeAnvilOutput(p);
        return;
      }
      // map zoom-out (8 paper + 1 filled): mint a NEW scaled map id (vanilla);
      // intercepted like the anvil output — the shared craftResult can only
      // preview the source id, so the take must never go through generic path
      if (this.openWin.win.type === 'minecraft:crafting_table' && p.slot === 0 && (p.mode === 0 || p.mode === 1)) {
        const grid = this.openWin.win.container.slice(1, 10);
        const zsrc = grid.filter((it) => it && it.id === 358);
        if (zsrc.length === 1 && grid[4] && grid[4].id === 358 && grid.every((it) => it && (it.id === 358 || it.id === 339)) && grid.filter((it) => it.id === 339).length === 8) {
          this.takeMapZoom(zsrc[0], p.action);
          return;
        }
      }
      // villager output take: consume inputs + count the use (never free)
      if (this.openWin.villagerId !== undefined && p.slot === 2) {
        this.tradeTake();
        this.send({ name: 'transaction', windowId: p.windowId, action: p.action, accepted: true });
        return;
      }
      // output takes grant stats/achievements: snapshot first, diff after
      let takeSnap = null;
      let stoneBefore = null, smithBefore = null;
      try {
        const wt = this.openWin.win.type;
        if (wt === 'minecraft:crafting_table' && p.slot === 0) takeSnap = this.takeSnap('craft');
        else if ((wt === 'minecraft:furnace' || wt === 'minecraft:blast_furnace' || wt === 'minecraft:smoker') && p.slot === 2) takeSnap = this.takeSnap('smelt');
        else if (wt === 'minecraft:brewing_stand' && (p.slot === 0 || p.slot === 1 || p.slot === 2)) takeSnap = this.takeSnap('brew');
        else if (wt === 'minecraft:stonecutter') stoneBefore = { out: copy(this.openWin.win.container[1]), input: copy(this.openWin.win.container[0]) };
        else if (wt === 'minecraft:smithing') smithBefore = { out: copy(this.openWin.win.container[3]), inputs: [0, 1, 2].map((i) => copy(this.openWin.win.container[i])) };
      } catch {}
      this.openWin.win.slotClick(p.slot, p.button, p.mode);
      try { if (takeSnap) this.takeFire(takeSnap); } catch {}
      try {
        if (stoneBefore) this.afterStonecutterClick(stoneBefore.out, stoneBefore.input);
        if (smithBefore) this.afterSmithingClick(smithBefore.out, smithBefore.inputs);
      } catch {}
      // villager inputs changed: refresh the output slot (never free)
      if (this.openWin.villagerId !== undefined) this.tradeRecompute();
      // horse gear changed: validate + mirror to the mob + metadata
      if (this.openWin.horseId !== undefined) this.horseAfterClick();
      this.send({ name: 'transaction', windowId: p.windowId, action: p.action, accepted: true });
      // sync whole window + cursor
      const items = [];
      for (let i = 0; i < this.openWin.win.slots.length; i++) items.push(this.openWin.win.get(i));
      this.send({ name: 'window_items', windowId: p.windowId, items });
      this.send({ name: 'set_slot', windowId: -1, slot: -1, item: (inv.cursor && inv.cursor.count > 0 ? inv.cursor : null) });
      this.syncInventory();
      // live container write-back: chest contents + comparator re-evaluate
      if (this.openWin.chestKey) {
        this.chestWriteBack();
      } else if (this.openWin.enderKey) {
        // ender contents are per-player, not per-block (no comparator output)
        this.enderInv = this.openWin.win.container.slice();
        this.markDirty();
      } else if (this.openWin.hopperKey) {
        const h = this.hoppers && this.hoppers.get(this.openWin.hopperKey);
        if (h) h.slots = this.openWin.win.container.slice();
        const [hx, hy, hz] = this.openWin.hopperKey.split(',').map(Number);
        this.notifyRS(hx, hy, hz);
      } else if (this.openWin.dispKey) {
        const d = this.disp && this.disp.get(this.openWin.dispKey);
        if (d) d.slots = this.openWin.win.container.slice();
        const [dx, dy, dz] = this.openWin.dispKey.split(',').map(Number);
        this.notifyRS(dx, dy, dz);
      } else if (this.openWin.furnaceKey) {
        const [fx, fy, fz] = this.openWin.furnaceKey.split(',').map(Number);
        this.notifyRS(fx, fy, fz);
        this.syncFurnace(this.openWin.furnaceKey);
      } else if (this.openWin.campfireKey) {
        const cf = this.ensureCampfire(this.openWin.campfireKey);
        cf.slots = this.openWin.win.container;
        const [cx, cy, cz] = this.openWin.campfireKey.split(',').map(Number);
        try { this.notifyRS(cx, cy, cz); } catch {}
        this.markDirty();
        this.syncCampfire(this.openWin.campfireKey);
      } else if (this.openWin.brewKey) {
        const b = this.brews && this.brews.get(this.openWin.brewKey);
        if (b) {
          this.normalizeBrew(b);
          for (let i = 0; i < 5; i++) b.slots[i] = this.openWin.win.container[i] || null;
        }
        const [bx, by, bz] = this.openWin.brewKey.split(',').map(Number);
        this.notifyRS(bx, by, bz);
        this.syncBrew(this.openWin.brewKey);
      } else if (this.openWin.beaconKey) {
        const bc = this.beacons && this.beacons.get(this.openWin.beaconKey);
        if (bc) bc.slots[0] = this.openWin.win.container[0];
      } else if (this.openWin.enchantKey) {
        const en = this.enchants && this.enchants.get(this.openWin.enchantKey);
        if (en) {
          en.slots[0] = this.openWin.win.container[0];
          en.slots[1] = this.openWin.win.container[1];
          this.enchRefresh(this.openWin.enchantKey);
        }
      } else if (this.openWin.anvilKey) {
        const av = this.anvils && this.anvils.get(this.openWin.anvilKey);
        if (av) {
          av.slots[0] = this.openWin.win.container[0];
          av.slots[1] = this.openWin.win.container[1];
          // slot 2 is server-computed: never trust the client's copy
          this.openWin.win.container[2] = av.slots[2];
          this.updateAnvil(this.openWin.anvilKey);
        }
      } else if (this.openWin.cartKey !== undefined && this.openWin.cartKey !== null) {
        const cc = this.carts && this.carts.get(this.openWin.cartKey);
        if (cc && cc.slots) { cc.slots = this.openWin.win.container.slice(); this.markDirty(); }
      } else if (this.openWin.boatKey !== undefined && this.openWin.boatKey !== null) {
        const bb = this.boats && this.boats.get(this.openWin.boatKey);
        if (bb && bb.slots) { bb.slots = this.openWin.win.container.slice(); this.markDirty(); }
      } else if (this.openWin.specialKey) {
        this.specialContainerWriteBack263(this.openWin);
      }
      return;
    }
    this.send({ name: 'transaction', windowId: p.windowId, action: p.action, accepted: true });
  }

  onCloseWindow(p) {
    if (this.openWin && this.openWin.id === p.windowId) {
      // return crafting grid (crafting table): vanilla drops grid back to inventory
      if (this.openWin.win.type === 'minecraft:crafting_table') {
        for (let i = 1; i <= 9; i++) {
          const it = this.openWin.win.container[i];
          if (it) { this.openWin.win.container[i] = null; this.addToPlayer(it); }
        }
      }
      // Stonecutter and smithing table hold no items when closed: return inputs.
      if (this.openWin.stonecutterKey) {
        const it = this.openWin.win.container[0];
        if (it) { this.openWin.win.container[0] = null; this.addToPlayer(it); }
        this.openWin.win.container[1] = null;
      }
      if (this.openWin.smithingKey) {
        for (let i = 0; i < 3; i++) {
          const it = this.openWin.win.container[i];
          if (it) { this.openWin.win.container[i] = null; this.addToPlayer(it); }
        }
        this.openWin.win.container[3] = null;
      }
      if (this.openWin.chestKey) {
        this.chestWriteBack();
        const [cx, cy, cz] = this.openWin.chestKey.split(',').map(Number);
        this.playSoundEvent263('block.chest.close', cx + 0.5, cy + 0.5, cz + 0.5, 0.5, 0.9 + Math.random() * 0.1);
      }
      if (this.openWin.enderKey) {
        this.enderInv = this.openWin.win.container.slice();
        this.markDirty();
        if (this.openWin.enderPos) {
          const [ex, ey, ez] = this.openWin.enderPos.split(',').map(Number);
          this.playSoundEvent263('block.ender_chest.close', ex + 0.5, ey + 0.5, ez + 0.5, 0.5, 0.9 + Math.random() * 0.1);
        }
      }
      if (this.openWin.trappedKey) {
        const [tx, ty, tz] = this.openWin.trappedKey.split(',').map(Number);
        this.notifyRS(tx, ty, tz); // viewers gone: stop emitting
      }
      if (this.openWin.trappedKey2) {
        const [ux, uy, uz] = this.openWin.trappedKey2.split(',').map(Number);
        this.notifyRS(ux, uy, uz); // viewers gone: stop emitting
      }
      if (this.openWin.hopperKey) {
        const h = this.hoppers && this.hoppers.get(this.openWin.hopperKey);
        if (h) h.slots = this.openWin.win.container.slice();
        const [hx, hy, hz] = this.openWin.hopperKey.split(',').map(Number);
        this.notifyRS(hx, hy, hz);
      }
      if (this.openWin.dispKey) {
        const d = this.disp && this.disp.get(this.openWin.dispKey);
        if (d) d.slots = this.openWin.win.container.slice();
        const [dx, dy, dz] = this.openWin.dispKey.split(',').map(Number);
        this.notifyRS(dx, dy, dz);
      }
      if (this.openWin.brewKey) {
        const b = this.brews && this.brews.get(this.openWin.brewKey);
        if (b) {
          this.normalizeBrew(b);
          for (let i = 0; i < 5; i++) b.slots[i] = this.openWin.win.container[i] || null;
        }
        const [bx, by, bz] = this.openWin.brewKey.split(',').map(Number);
        this.notifyRS(bx, by, bz);
      }
      if (this.openWin.beaconKey) {
        const bc = this.beacons && this.beacons.get(this.openWin.beaconKey);
        if (bc) bc.slots[0] = this.openWin.win.container[0];
      }
      if (this.openWin.enchantKey) {
        // vanilla: table holds nothing — item + lapis return on close
        const en = this.enchants && this.enchants.get(this.openWin.enchantKey);
        if (en) {
          if (en.slots[0]) { this.addToPlayer(en.slots[0]); en.slots[0] = null; }
          if (en.slots[1]) { this.addToPlayer(en.slots[1]); en.slots[1] = null; }
        }
      }
      if (this.openWin.anvilKey) {
        // vanilla: anvil holds no items — inputs return to the player on close
        const av = this.anvils && this.anvils.get(this.openWin.anvilKey);
        if (av) {
          if (av.slots[0]) { this.addToPlayer(av.slots[0]); av.slots[0] = null; }
          if (av.slots[1]) { this.addToPlayer(av.slots[1]); av.slots[1] = null; }
          av.slots[2] = null; av.cost = 0; av.name = '';
        }
      }
      if (this.openWin.cartKey !== undefined && this.openWin.cartKey !== null) {
        const cc = this.carts && this.carts.get(this.openWin.cartKey);
        if (cc && cc.slots) { cc.slots = this.openWin.win.container.slice(); this.markDirty(); }
        if (cc && Number.isFinite(cc.x) && Number.isFinite(cc.y) && Number.isFinite(cc.z)) {
          const eid = Number.isFinite(cc.id) ? cc.id : this.openWin.cartKey;
          this.playSoundEvent263('block.chest.close', cc.x, cc.y + 0.5, cc.z, 0.5, 0.9 + Math.random() * 0.1, { entityId: eid });
        }
      }
      if (this.openWin.boatKey !== undefined && this.openWin.boatKey !== null) {
        const bb = this.boats && this.boats.get(this.openWin.boatKey);
        if (bb && bb.slots) { bb.slots = this.openWin.win.container.slice(); this.markDirty(); }
        if (bb && Number.isFinite(bb.x) && Number.isFinite(bb.y) && Number.isFinite(bb.z)) {
          const eid = Number.isFinite(bb.id) ? bb.id : this.openWin.boatKey;
          this.playSoundEvent263('block.chest.close', bb.x, bb.y + 0.5, bb.z, 0.5, 0.9 + Math.random() * 0.1, { entityId: eid });
        }
      }
      if (this.openWin.specialKey) {
        this.specialContainerWriteBack263(this.openWin);
        const [sx, sy, sz] = this.openWin.specialKey.split(',').map(Number);
        const ev = this.specialContainerSound263(this.openWin.specialKind, this.openWin.specialName, false);
        if (ev) this.playSoundEvent263(ev, sx + 0.5, sy + 0.5, sz + 0.5, 0.5, 0.9 + Math.random() * 0.1);
      }
      if (this.openWin.villagerId !== undefined) {
        // vanilla: trade inputs return to the player on close
        const c = this.openWin.win.container;
        if (c[0]) { this.addToPlayer(c[0]); c[0] = null; }
        if (c[1]) { this.addToPlayer(c[1]); c[1] = null; }
      }
      if (this.openWin.horseId !== undefined) {
        // gear stays on the horse (slots persist on the mob, transient;
        // full length — chested pack slots ride along, never truncated)
        const m = this.mobs && this.mobs.list.get(this.openWin.horseId);
        if (m) { m.slots = this.openWin.win.container.map((s) => s || null); this.mobs.refreshHorseGear(m); }
      }
      if (!this.openWin.chestKey && !this.openWin.enderKey && !this.openWin.specialKey &&
          (this.openWin.cartKey === undefined || this.openWin.cartKey === null) &&
          (this.openWin.boatKey === undefined || this.openWin.boatKey === null)) {
        // 26.3 has no generic container close sound: soft UI click fallback.
        this.playSoundEvent263('ui.button.click', this.pos.x, this.pos.y, this.pos.z, 0.25, 1);
      }
      this.openWin = null;
      this.syncInventory();
    }
  }

  addToPlayer(item) {
    this.normalizeItem263(item);
    const max = this.stackSize.get(item.id) || 64;
    for (let i = 0; i < 36 && item.count > 0; i++) {
      const s = this.sinv.main[i];
      if (s && this.sameStackData(s, item) && s.count < max) {
        const n = Math.min(max - s.count, item.count);
        s.count += n; item.count -= n;
        this.normalizeItem263(s);
      }
    }
    if (item.count > 0) {
      const e = this.sinv.main.findIndex((s) => !s);
      if (e >= 0) this.sinv.main[e] = this.normalizeItem263(copy(item));
      else this.spawnDrop(this.pos.x, this.pos.y + 1, this.pos.z, item);
    }
  }

  // interact with a block that opens UI (chest, crafting table, furnace)
  eatCake(x, y, z) {
    // vanilla BlockCake.onBlockActivated: no hunger gate (block-use bypasses
    // the item-food check — cake eats at full hunger), 2 hunger + 0.4 sat
    // per slice, 6 slices in meta 0-5, the 6th bite removes the block
    const bites = metaOf(this.getBlock(x, y, z));
    this.food = Math.min(20, this.food + 2);
    this.sat = Math.min(20, this.sat + 0.4);
    this.send({ name: 'update_health', health: this.health, food: this.food, foodSaturation: this.sat });
    // cake slices eaten (vanilla stat)
    try { this.stat('stat.cakeSlicesEaten'); } catch {}
    if (bites >= 5) this.setBlock(x, y, z, 0);
    else this.setBlock(x, y, z, st(B.CAKE, bites + 1));
    return true;
  }

  potPlant(x, y, z, held) {
    // vanilla: right-click an empty pot with a plant potting it (consumes 1);
    // occupied pots need breaking first (no swap)
    if (!held || !POT_PLANT.has(held.id)) return false;
    if ((this.getBlock(x, y, z) >> 4) !== B.POT) return false;
    const k = x + ',' + y + ',' + z;
    if (!this.pots) this.pots = new Map();
    if (this.pots.get(k)) return false;
    this.pots.set(k, { item: held.id, data: held.damage | 0 });
    this.sendPot(x, y, z);
    // potting a plant (vanilla stat)
    try { this.stat('stat.flowerPotted'); } catch {}
    if (!this.isCreative()) {
      held.count--;
      if (held.count <= 0) this.sinv.main[this.game.heldSlot] = null;
      this.syncInventory();
    }
    this.markDirty();
    return true;
  }

  sendBannersChunk(cx, cz) {
    // pre-populate banner contents on stream (skull/pot replay shape)
    if (!this.banners) return;
    for (const k of this.banners.keys()) {
      const [x, y, z] = k.split(',').map(Number);
      if (Math.floor(x / 16) !== cx || Math.floor(z / 16) !== cz) continue;
      this.sendBanner(x, y, z);
    }
  }

  sendBanner(x, y, z) {
    // tile_entity_data action 6 feeds the client's banner renderer
    // (tile-renderer _bannerTexture: plain {Base, Patterns:[{Pattern,Color}]})
    if (!this.banners) return;
    const t = this.banners.get(x + ',' + y + ',' + z);
    if (!t) return;
    const bid = idOf(this.getBlock(x, y, z));
    if (bid !== B.BAN_STAND && bid !== B.BAN_WALL) { this.banners.delete(x + ',' + y + ',' + z); return; }
    this.send({
      name: 'tile_entity_data', location: { x, y, z }, action: 6,
      nbtData: {
        t: 10, v: {
          Base: { t: 4, v: (t.base | 0) & 15 },
          Patterns: {
            t: 9, v: {
              et: 10,
              items: (t.patterns || []).map((p) => ({ Color: { t: 4, v: (p.Color | 0) & 15 }, Pattern: { t: 8, v: String(p.Pattern) } })),
            },
          },
        },
      },
    });
  }

  sendBanners() {
    // reboot/travel: replay banner tile entities (render base + patterns)
    if (!this.banners) return;
    for (const k of this.banners.keys()) {
      const [x, y, z] = k.split(',').map(Number);
      this.sendBanner(x, y, z);
    }
  }

  sendPot(x, y, z) {
    // tile_entity_data action 5 feeds the client's pot renderer (tile-renderer
    // FLOWER_POT_IDS + FLOWER_POT tables: numeric Item + Data damage)
    if (!this.pots) return;
    const t = this.pots.get(x + ',' + y + ',' + z);
    if (!t) return;
    if ((this.getBlock(x, y, z) >> 4) !== B.POT) { this.pots.delete(x + ',' + y + ',' + z); return; }
    this.send({ name: 'tile_entity_data', location: { x, y, z }, action: 5, nbtData: { t: 10, v: { Item: { t: 4, v: t.item }, Data: { t: 4, v: t.data } } } });
  }

  sendPotsChunk(cx, cz) {
    // pre-populate pot contents on stream (skull/cmdb replay shape)
    if (!this.pots) return;
    for (const k of this.pots.keys()) {
      const [x, y, z] = k.split(',').map(Number);
      if (Math.floor(x / 16) !== cx || Math.floor(z / 16) !== cz) continue;
      this.sendPot(x, y, z);
    }
  }

  sendDecoratedPot(x, y, z) {
    // tile_entity_data action 4 with the real 26.3 block entity tag `sherds`
    // (PotDecorations codec). The client pot renderer rebuilds its four faces.
    if (!this.decoratedPots) return;
    const k = x + ',' + y + ',' + z;
    const p = this.decoratedPots.get(k);
    if (!p) return;
    let isPot = false;
    try {
      const nb = typeof this.nativeBlock263At === 'function' ? this.nativeBlock263At(x, y, z) : null;
      if (nb && !nb.air && nb.name === 'decorated_pot') isPot = true;
    } catch { /* fall through to the legacy row check */ }
    if (!isPot) {
      const row = this.blockDef ? this.blockDef(this.getBlock(x, y, z) >> 4) : null;
      const nm = row ? bare263(row.name263 || row.name) : '';
      isPot = nm === 'decorated_pot';
    }
    if (!isPot) { this.decoratedPots.delete(k); return; }
    const dec = p.decorations || p.sherds || p.pot_decorations || potDecorationsDefault263();
    this.send({ name: 'tile_entity_data', location: { x, y, z }, action: 4, nbtData: potBlockEntityNbt263(dec) });
  }

  sendDecoratedPotsChunk(cx, cz) {
    if (!this.decoratedPots) return;
    for (const k of this.decoratedPots.keys()) {
      const [x, y, z] = k.split(',').map(Number);
      if (Math.floor(x / 16) !== cx || Math.floor(z / 16) !== cz) continue;
      this.sendDecoratedPot(x, y, z);
    }
  }

  sendDecoratedPots() {
    if (!this.decoratedPots) return;
    for (const k of this.decoratedPots.keys()) {
      const [x, y, z] = k.split(',').map(Number);
      this.sendDecoratedPot(x, y, z);
    }
  }

  jukeboxUse(x, y, z, held) {
    // vanilla: click a playing box ejects the disc (music stops); click an
    // empty box with a record (2256-2267) inserts it and plays (consumes 1)
    if ((this.getBlock(x, y, z) >> 4) !== B.JUKEBOX) return false;
    const k = x + ',' + y + ',' + z;
    if (!this.jukes) this.jukes = new Map();
    const cur = this.jukes.get(k);
    if (cur) {
      this.spawnDrop(x + 0.5, y + 1, z + 0.5, { id: cur, count: 1, damage: 0, nbt: null });
      this.jukes.delete(k);
      this.send({ name: 'world_event', effectId: 1005, location: { x, y, z }, data: 0, global: false });
      this.markDirty();
      return true;
    }
    if (!held || !((held.id >= 2256 && held.id <= 2267) || (held.id >= 6275 && held.id <= 6296))) return false;
    this.jukes.set(k, held.id);
    this.send({ name: 'world_event', effectId: 1005, location: { x, y, z }, data: held.id, global: false });
    // a record played (vanilla stat)
    try { this.stat('stat.recordPlayed'); } catch {}
    if (!this.isCreative()) {
      held.count--;
      if (held.count <= 0) this.sinv.main[this.game.heldSlot] = null;
      this.syncInventory();
    }
    this.markDirty();
    return true;
  }

  chestPair(x, y, z, id) {
    // vanilla 1.8: pairing is fixed at placement (same type only: trapped
    // never joins normal). Stateless re-derivation resolves 3-in-a-row by
    // fixed order: a candidate already paired elsewhere is skipped, so a
    // A-B-C row yields Large A+B with C single (middle keeps first partner).
    for (const [dx, dz] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
      const nx = x + dx, nz = z + dz;
      if (idOf(this.getBlock(nx, y, nz)) !== id) continue;
      let link = null;
      for (const [ex, ez] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
        if (idOf(this.getBlock(nx + ex, y, nz + ez)) === id) { link = (nx + ex) + ',' + y + ',' + (nz + ez); break; }
      }
      if (link === null || link === x + ',' + y + ',' + z) return nx + ',' + y + ',' + nz;
    }
    return null;
  }

  chestLoot27(key, x, z) {
    let loot = this.chestLoot.get(key);
    if (!loot) { loot = this.genChestLoot(x, z); this.chestLoot.set(key, loot); }
    const a = loot.slice(0, 27);
    while (a.length < 27) a.push(null);
    return a;
  }

  // 26.3 barrel / shulker box / copper chest container events. These blocks
  // have real open/close sounds in the 26.3 table and share the ordinary
  // 27-slot chest window on the client.
  specialContainerSound263(kind, bname, opening) {
    if (kind === 'barrel') return opening ? 'block.barrel.open' : 'block.barrel.close';
    if (kind === 'shulker') return opening ? 'block.shulker_box.open' : 'block.shulker_box.close';
    if (kind === 'copper_chest') {
      const tier = /oxidized/.test(bname || '') ? '_oxidized' : /weathered/.test(bname || '') ? '_weathered' : '';
      return 'block.' + 'copper_chest' + tier + (opening ? '.open' : '.close');
    }
    return null;
  }

  specialContainerSlots263(kind, key) {
    if (kind === 'shulker') {
      if (!this.shulkers) this.shulkers = new Map();
      let e = this.shulkers.get(key);
      if (!e) { e = { slots: new Array(27).fill(null) }; this.shulkers.set(key, e); }
      if (!Array.isArray(e.slots)) e.slots = new Array(27).fill(null);
      while (e.slots.length < 27) e.slots.push(null);
      return e.slots.slice(0, 27);
    }
    const [x, , z] = key.split(',').map(Number);
    return this.chestLoot27(key, x, z);
  }

  specialContainerWriteBack263(w) {
    if (!w || !w.specialKey) return;
    if (w.specialKind === 'shulker') {
      if (!this.shulkers) this.shulkers = new Map();
      let e = this.shulkers.get(w.specialKey);
      if (!e) { e = { slots: new Array(27).fill(null) }; this.shulkers.set(w.specialKey, e); }
      e.slots = w.win.container.slice(0, 27);
    } else {
      if (!this.chestLoot) this.chestLoot = new Map();
      this.chestLoot.set(w.specialKey, w.win.container.slice(0, 27));
    }
    this.markDirty();
  }

  openSpecialContainer263(kind, x, y, z, bname, title) {
    const key = x + ',' + y + ',' + z;
    const idW = 1;
    const win = new ContainerWindow(this.sinv.game, idW, 'minecraft:chest', title || 'Container', 27, 0);
    win.container = this.specialContainerSlots263(kind, key);
    this.openWin = { win, id: idW, chestKey: null, furnaceKey: null, specialKey: key, specialKind: kind, specialName: bname };
    this.send({ name: 'open_window', windowId: idW, inventoryType: 'minecraft:chest', windowTitle: chatJson(title || 'Container'), slotCount: 27 });
    const items = [];
    for (let i = 0; i < win.slots.length; i++) items.push(win.get(i));
    this.send({ name: 'window_items', windowId: idW, items });
    const ev = this.specialContainerSound263(kind, bname, true);
    if (ev) this.playSoundEvent263(ev, x + 0.5, y + 0.5, z + 0.5, 0.5, 0.9 + Math.random() * 0.1);
    return true;
  }

  chestWriteBack() {
    // split the 54-slot window back into the two halves (comparators on both)
    const w = this.openWin;
    if (!w || !w.chestKey) return;
    const c = w.win.container;
    if (w.chestKey2) {
      this.chestLoot.set(w.chestKey, c.slice(0, 27));
      this.chestLoot.set(w.chestKey2, c.slice(27, 54));
      const [ax, ay, az] = w.chestKey.split(',').map(Number);
      const [bx, by, bz] = w.chestKey2.split(',').map(Number);
      this.notifyRS(ax, ay, az); this.notifyRS(bx, by, bz);
    } else {
      this.chestLoot.set(w.chestKey, c.slice());
      const [cx, cy, cz] = w.chestKey.split(',').map(Number);
      this.notifyRS(cx, cy, cz);
    }
  }

  // ---- stonecutter + smithing table (full vanilla 26.3 recipes) -----------
  stonecuttingRecipes(input) { return stonecutRecipes263(input, this); }
  stonecutterRecipe(input, index = 0) {
    const list = this.stonecuttingRecipes(input);
    if (!list.length) return null;
    const i = ((index | 0) % list.length + list.length) % list.length;
    return list[i];
  }
  smithingResult(slots) { return smithingResult263(slots, this); }
  refreshStonecutter() {
    const w = this.openWin;
    if (!w || w.win.type !== 'minecraft:stonecutter') return null;
    const c = w.win.container;
    const input = c[0];
    const list = input ? this.stonecuttingRecipes(input) : [];
    if (!list.length) { w.stonecutterIndex = -1; c[1] = null; return null; }
    let idx = w.stonecutterIndex | 0;
    if (idx < 0 || idx >= list.length) idx = 0;
    w.stonecutterIndex = idx;
    const r = list[idx];
    c[1] = { id: r.result, count: r.count || 1, damage: r.meta || 0, nbt: null };
    return c[1];
  }
  refreshSmithing() {
    const w = this.openWin;
    if (!w || w.win.type !== 'minecraft:smithing') return null;
    const c = w.win.container;
    c[3] = smithingResult263([c[0], c[1], c[2]], this);
    return c[3];
  }
  openStonecutter(x, y, z) {
    const key = x + ',' + y + ',' + z;
    const idW = 14;
    const win = new ContainerWindow(this.sinv.game, idW, 'minecraft:stonecutter', 'Stonecutter', 2, 0);
    win.container = [null, null];
    this.openWin = { win, id: idW, chestKey: null, furnaceKey: null, hopperKey: null, dispKey: null, brewKey: null, stonecutterKey: key, stonecutterIndex: -1 };
    this.send({ name: 'open_window', windowId: idW, inventoryType: 'minecraft:stonecutter', windowTitle: chatJson('Stonecutter'), slotCount: 2 });
    const items = []; for (let i = 0; i < win.slots.length; i++) items.push(win.get(i));
    this.send({ name: 'window_items', windowId: idW, items });
    this.playSoundEvent263('ui.stonecutter.select_recipe', x + 0.5, y + 0.5, z + 0.5, 1, 1);
    try { this.stat('stat.interactWithStonecutter'); } catch {}
    return true;
  }
  openSmithingTable(x, y, z) {
    const key = x + ',' + y + ',' + z;
    const idW = 15;
    const win = new ContainerWindow(this.sinv.game, idW, 'minecraft:smithing', 'Smithing', 4, 0);
    win.container = [null, null, null, null];
    this.openWin = { win, id: idW, chestKey: null, furnaceKey: null, hopperKey: null, dispKey: null, brewKey: null, smithingKey: key };
    this.send({ name: 'open_window', windowId: idW, inventoryType: 'minecraft:smithing', windowTitle: chatJson('Smithing'), slotCount: 4 });
    const items = []; for (let i = 0; i < win.slots.length; i++) items.push(win.get(i));
    this.send({ name: 'window_items', windowId: idW, items });
    this.playSoundEvent263('block.smithing_table.use', x + 0.5, y + 0.5, z + 0.5, 1, 1);
    try { this.stat('stat.interactWithSmithingTable'); } catch {}
    return true;
  }
  afterStonecutterClick(beforeOut, beforeInput) {
    const w = this.openWin;
    if (!w || w.win.type !== 'minecraft:stonecutter') return;
    const c = w.win.container;
    const nowOut = c[1], input = c[0];
    // Output was taken through any path: consume one input per result stack.
    if (beforeOut && (nowOut === null || (nowOut.count | 0) < (beforeOut.count | 0))) {
      if (input && beforeInput && (input.count | 0) === (beforeInput.count | 0)) {
        input.count--; if (input.count <= 0) c[0] = null;
      }
      if (w.stonecutterKey) { const [sx, sy, sz] = w.stonecutterKey.split(',').map(Number); this.playSoundEvent263('ui.stonecutter.take_result', sx + 0.5, sy + 0.5, sz + 0.5, 1, 1); }
      w.stonecutterIndex = -1;
    } else if (beforeOut && beforeInput && input && (input.count | 0) < (beforeInput.count | 0)) {
      // The shared ContainerWindow consumed the input and reset its own choice.
      w.stonecutterIndex = (w.win.selectedRecipe !== undefined && w.win.selectedRecipe >= 0) ? w.win.selectedRecipe : 0;
    }
    // Output is server-computed; never accept a client-inserted item there.
    this.refreshStonecutter();
  }
  afterSmithingClick(beforeOut, beforeInputs) {
    const w = this.openWin;
    if (!w || w.win.type !== 'minecraft:smithing') return;
    const c = w.win.container;
    const nowOut = c[3];
    if (beforeOut && (nowOut === null || (nowOut.count | 0) < (beforeOut.count | 0))) {
      for (let i = 0; i < 3; i++) {
        const b = beforeInputs && beforeInputs[i];
        const now = c[i];
        // Only consume if the shared container path did not already do it.
        if (now && b && (now.count | 0) === (b.count | 0)) { now.count--; if (now.count <= 0) c[i] = null; }
      }
      if (w.smithingKey) { const [sx, sy, sz] = w.smithingKey.split(',').map(Number); this.playSoundEvent263('block.smithing_table.use', sx + 0.5, sy + 0.5, sz + 0.5, 1, 1); }
    }
    this.refreshSmithing();
  }

  interactBlock(x, y, z) {
    if (this.nativeCampfireInfo(x, y, z)) return this.openCampfire(x, y, z);
    const id = idOf(this.getBlock(x, y, z));
    const bdef = this.blockDef ? this.blockDef(id) : null;
    const bname263 = bdef ? (bdef.name263 || bdef.name) : '';
    if (bname263 === 'stonecutter') return this.openStonecutter(x, y, z);
    if (bname263 === 'smithing_table') return this.openSmithingTable(x, y, z);
    if (id === B.CAKE) return this.eatCake(x, y, z);
    if (bname263 === 'barrel') return this.openSpecialContainer263('barrel', x, y, z, bname263, (bdef && bdef.displayName) || 'Barrel');
    if (/(^|_)shulker_box$/.test(bname263)) return this.openSpecialContainer263('shulker', x, y, z, bname263, (bdef && bdef.displayName) || 'Shulker Box');
    if (/(^|_)copper_chest$/.test(bname263)) return this.openSpecialContainer263('copper_chest', x, y, z, bname263, (bdef && bdef.displayName) || 'Copper Chest');
    if (id === B.CHEST || id === B.TRAPPED) {
      const key = x + ',' + y + ',' + z;
      const key2 = this.chestPair(x, y, z, id);
      const a = this.chestLoot27(key, x, z);
      if (key2) {
        const [nx, , nz] = key2.split(',').map(Number);
        const b = this.chestLoot27(key2, nx, nz);
        const idW = 1;
        const win = new ContainerWindow(this.sinv.game, idW, 'minecraft:chest', 'Large Chest', 54, 0);
        win.container = a.concat(b);
        this.openWin = { win, id: idW, chestKey: key, chestKey2: key2, trappedKey: id === B.TRAPPED ? key : null, trappedKey2: (id === B.TRAPPED && key2) ? key2 : null };
        this.send({ name: 'open_window', windowId: idW, inventoryType: 'minecraft:chest', windowTitle: chatJson('Large Chest'), slotCount: 54 });
        const items = [];
        for (let i = 0; i < win.slots.length; i++) items.push(win.get(i));
        this.send({ name: 'window_items', windowId: idW, items });
        this.playSoundEvent263('block.chest.open', x + 0.5, y + 0.5, z + 0.5, 0.5, 0.9 + Math.random() * 0.1);
        if (id === B.TRAPPED) { this.notifyRS(x, y, z); const [qx, qy, qz] = key2.split(',').map(Number); this.notifyRS(qx, qy, qz); }
        // opening any chest (trapped triggers count too, vanilla)
        try { this.stat('stat.chestOpened'); if (id === B.TRAPPED) this.stat('stat.trappedChestTriggered'); } catch {}
        return true;
      }
      const idW = 1;
      const win = new ContainerWindow(this.sinv.game, idW, 'minecraft:chest', 'Chest', 27, 0);
      win.container = a.slice();
      this.openWin = { win, id: idW, chestKey: key, trappedKey: id === B.TRAPPED ? key : null };
      this.send({ name: 'open_window', windowId: idW, inventoryType: 'minecraft:chest', windowTitle: chatJson('Chest'), slotCount: 27 });
      const items = [];
      for (let i = 0; i < win.slots.length; i++) items.push(win.get(i));
      this.send({ name: 'window_items', windowId: idW, items });
      this.playSoundEvent263('block.chest.open', x + 0.5, y + 0.5, z + 0.5, 0.5, 0.9 + Math.random() * 0.1);
      if (id === B.TRAPPED) this.notifyRS(x, y, z); // emit while a viewer has it open
      // opening any chest (trapped triggers count too, vanilla)
      try { this.stat('stat.chestOpened'); if (id === B.TRAPPED) this.stat('stat.trappedChestTriggered'); } catch {}
      return true;
    }
    if (id === B.ENDER) {
      // vanilla: every ender chest opens the SAME per-player 27-slot
      // inventory (InventoryEnderChest) — no pairing, no comparator output
      if (!this.enderInv || this.enderInv.length !== 27) {
        const cur = this.enderInv || [];
        this.enderInv = new Array(27).fill(null);
        for (let i = 0; i < Math.min(27, cur.length); i++) this.enderInv[i] = cur[i];
      }
      const idW = 1;
      const win = new ContainerWindow(this.sinv.game, idW, 'minecraft:chest', 'Ender Chest', 27, 0);
      win.container = this.enderInv.slice();
      this.openWin = { win, id: idW, chestKey: null, enderKey: true, enderPos: x + ',' + y + ',' + z };
      this.send({ name: 'open_window', windowId: idW, inventoryType: 'minecraft:chest', windowTitle: chatJson('Ender Chest'), slotCount: 27 });
      const items = [];
      for (let i = 0; i < win.slots.length; i++) items.push(win.get(i));
      this.send({ name: 'window_items', windowId: idW, items });
      this.playSoundEvent263('block.ender_chest.open', x + 0.5, y + 0.5, z + 0.5, 0.5, 0.9 + Math.random() * 0.1);
      // ender chest opened (vanilla stat)
      try { this.stat('stat.enderchestOpened'); } catch {}
      return true;
    }
    if (id === B.CRAFTING) {
      const idW = 2;
      const win = new ContainerWindow(this.sinv.game, idW, 'minecraft:crafting_table', 'Crafting', 10, 0);
      this.openWin = { win, id: idW, chestKey: null };
      this.send({ name: 'open_window', windowId: idW, inventoryType: 'minecraft:crafting_table', windowTitle: chatJson('Crafting'), slotCount: 10 });
      const items = [];
      for (let i = 0; i < win.slots.length; i++) items.push(win.get(i));
      this.send({ name: 'window_items', windowId: idW, items });
      // opening the 3x3 table (vanilla stat)
      try { this.stat('stat.craftingTableInteraction'); } catch {}
      return true;
    }
    if (id === B.CAMPFIRE || id === B.SOUL_CAMPFIRE) return this.openCampfire(x, y, z);
    if (id === B.FURNACE || id === B.FURNACE_LIT || id === B.BLAST_FURNACE || id === B.BLAST_FURNACE_LIT || id === B.SMOKER || id === B.SMOKER_LIT) {
      if (!this.furnaces) this.furnaces = new Map();
      const key = x + ',' + y + ',' + z;
      let f = this.furnaces.get(key);
      const kind = (id === B.BLAST_FURNACE || id === B.BLAST_FURNACE_LIT) ? 'blast' : (id === B.SMOKER || id === B.SMOKER_LIT) ? 'smoker' : 'furnace';
      if (!f) { f = { slots: [null, null, null], burn: 0, burnMax: 0, cook: 0, kind }; this.furnaces.set(key, f); }
      else f.kind = kind;
      const winType = kind === 'blast' ? 'minecraft:blast_furnace' : kind === 'smoker' ? 'minecraft:smoker' : 'minecraft:furnace';
      const winTitle = kind === 'blast' ? 'Blast Furnace' : kind === 'smoker' ? 'Smoker' : 'Furnace';
      const idW = 3;
      const win = new ContainerWindow(this.sinv.game, idW, winType, winTitle, 3, 0);
      win.container = f.slots;
      this.openWin = { win, id: idW, chestKey: null, furnaceKey: key };
      this.send({ name: 'open_window', windowId: idW, inventoryType: winType, windowTitle: chatJson(winTitle), slotCount: 3 });
      this.syncFurnace(key);
      // opening a furnace (vanilla stat)
      try { this.stat('stat.furnaceInteraction'); } catch {}
      return true;
    }
    if (id === B.HOPPER) {
      if (!this.hoppers) this.hoppers = new Map();
      const key = x + ',' + y + ',' + z;
      let h = this.hoppers.get(key);
      if (!h) { h = { slots: [null, null, null, null, null], cd: 0 }; this.hoppers.set(key, h); }
      const idW = 4;
      const win = new ContainerWindow(this.sinv.game, idW, 'minecraft:hopper', 'Hopper', 5, 0);
      win.container = h.slots;
      this.openWin = { win, id: idW, chestKey: null, furnaceKey: null, hopperKey: key };
      this.send({ name: 'open_window', windowId: idW, inventoryType: 'minecraft:hopper', windowTitle: chatJson('Hopper'), slotCount: 5 });
      const items = [];
      for (let i = 0; i < win.slots.length; i++) items.push(win.get(i));
      this.send({ name: 'window_items', windowId: idW, items });
      // inspecting a hopper (vanilla stat)
      try { this.stat('stat.hopperInspected'); } catch {}
      return true;
    }
    if (id === B.DISPENSER || id === B.DROPPER) {
      if (!this.disp) this.disp = new Map();
      const key = x + ',' + y + ',' + z;
      let d = this.disp.get(key);
      if (!d) { d = { slots: new Array(9).fill(null) }; this.disp.set(key, d); }
      const isDisp = id === B.DISPENSER;
      const idW = isDisp ? 5 : 6;
      const type = isDisp ? 'minecraft:dispenser' : 'minecraft:dropper';
      const title = isDisp ? 'Dispenser' : 'Dropper';
      const win = new ContainerWindow(this.sinv.game, idW, type, title, 9, 0);
      win.container = d.slots;
      this.openWin = { win, id: idW, chestKey: null, furnaceKey: null, hopperKey: null, dispKey: key };
      this.send({ name: 'open_window', windowId: idW, inventoryType: type, windowTitle: chatJson(title), slotCount: 9 });
      const items = [];
      for (let i = 0; i < win.slots.length; i++) items.push(win.get(i));
      this.send({ name: 'window_items', windowId: idW, items });
      // inspecting a dispenser/dropper (vanilla stats)
      try { this.stat(isDisp ? 'stat.dispenserInspected' : 'stat.dropperInspected'); } catch {}
      return true;
    }
    if (id === B.BREWING) {
      const key = x + ',' + y + ',' + z;
      const b = this.ensureBrew(key);
      const idW = 7;
      const win = new ContainerWindow(this.sinv.game, idW, 'minecraft:brewing_stand', 'Brewing Stand', 5, 0);
      win.container = b.slots;
      this.openWin = { win, id: idW, chestKey: null, furnaceKey: null, hopperKey: null, dispKey: null, brewKey: key };
      this.send({ name: 'open_window', windowId: idW, inventoryType: 'minecraft:brewing_stand', windowTitle: chatJson('Brewing Stand'), slotCount: 5 });
      const items = [];
      for (let i = 0; i < win.slots.length; i++) items.push(win.get(i));
      this.send({ name: 'window_items', windowId: idW, items });
      this.send({ name: 'craft_progress_bar', windowId: idW, property: 0, value: Math.min(32767, b.time | 0) });
      // opening the stand (vanilla stat)
      try { this.stat('stat.brewingstandInteraction'); } catch {}
      return true;
    }
    if (id === B.BEACON) {
      if (!this.beacons) this.beacons = new Map();
      const key = x + ',' + y + ',' + z;
      let bc = this.beacons.get(key);
      if (!bc) { bc = { slots: [null], primary: 0, secondary: 0 }; this.beacons.set(key, bc); }
      const idW = 8;
      const win = new ContainerWindow(this.sinv.game, idW, 'minecraft:beacon', 'Beacon', 1, 0);
      win.container = bc.slots;
      this.openWin = { win, id: idW, chestKey: null, furnaceKey: null, hopperKey: null, dispKey: null, brewKey: null, beaconKey: key };
      this.send({ name: 'open_window', windowId: idW, inventoryType: 'minecraft:beacon', windowTitle: chatJson('Beacon'), slotCount: 1 });
      const items = [];
      for (let i = 0; i < win.slots.length; i++) items.push(win.get(i));
      this.send({ name: 'window_items', windowId: idW, items });
      this.syncBeacon(key);
      // opening a beacon (vanilla stat)
      try { this.stat('stat.beaconInteraction'); } catch {}
      return true;
    }
    if (id === B.ANVIL) {
      if (!this.anvils) this.anvils = new Map();
      const key = x + ',' + y + ',' + z;
      let av = this.anvils.get(key);
      if (!av) { av = { slots: [null, null, null], name: '', cost: 0 }; this.anvils.set(key, av); }
      const idW = 9;
      const win = new ContainerWindow(this.sinv.game, idW, 'minecraft:anvil', 'Repairing', 3, 0);
      win.container = av.slots;
      this.openWin = { win, id: idW, chestKey: null, furnaceKey: null, hopperKey: null, dispKey: null, brewKey: null, beaconKey: null, anvilKey: key };
      this.send({ name: 'open_window', windowId: idW, inventoryType: 'minecraft:anvil', windowTitle: chatJson('Repairing'), slotCount: 3 });
      const items = [];
      for (let i = 0; i < win.slots.length; i++) items.push(win.get(i));
      this.send({ name: 'window_items', windowId: idW, items });
      this.updateAnvil(key);
      return true;
    }
    if (id === B.ENCHANT) {
      if (!this.enchants) this.enchants = new Map();
      const key = x + ',' + y + ',' + z;
      let en = this.enchants.get(key);
      if (!en) { en = { slots: [null, null], seed: (Math.random() * 2147483647) | 0 }; this.enchants.set(key, en); }
      const idW = 10;
      const win = new ContainerWindow(this.sinv.game, idW, 'minecraft:enchanting_table', 'Enchant', 2, 0);
      win.container = en.slots;
      this.openWin = { win, id: idW, chestKey: null, furnaceKey: null, hopperKey: null, dispKey: null, brewKey: null, beaconKey: null, anvilKey: null, enchantKey: key };
      this.send({ name: 'open_window', windowId: idW, inventoryType: 'minecraft:enchanting_table', windowTitle: chatJson('Enchant'), slotCount: 2 });
      const items = [];
      for (let i = 0; i < win.slots.length; i++) items.push(win.get(i));
      this.send({ name: 'window_items', windowId: idW, items });
      this.enchRefresh(key);
      return true;
    }
    if (id === B.LEVER) {
      const s = this.getBlock(x, y, z);
      const on = (metaOf(s) & 8) !== 0;
      this.setBlock(x, y, z, st(B.LEVER, (metaOf(s) & 7) | (on ? 0 : 8)));
      this.playSoundEvent263('block.lever.click', x + 0.5, y + 0.5, z + 0.5, 0.6, on ? 0.5 : 0.7);
      return true;
    }
    if (isButtonId(id)) {
      const s = this.getBlock(x, y, z);
      if ((metaOf(s) & 8) === 0) {
        this.setBlock(x, y, z, st(id, metaOf(s) | 8));
        this.redstoneSoundAt263(x, y, z, id, metaOf(s) | 8, true);
        if (!this.rsButtons) this.rsButtons = new Map();
        this.rsButtons.set(x + ',' + y + ',' + z, { id, meta: metaOf(s) & 7, until: this.tickN + (id === B.BUTTON_STONE ? 20 : 30) });
      }
      return true;
    }
    if (id === B.COMPARATOR || id === B.COMPARATOR_ON) {
      // right-click toggles compare/subtract (vanilla); sneak+block places against it
      const s = this.getBlock(x, y, z);
      this.setBlock(x, y, z, st(id, metaOf(s) ^ 4), { noGravity: true });
      this.playSoundEvent263('block.comparator.click', x + 0.5, y + 0.5, z + 0.5, 0.6, 0.6);
      return true;
    }
    if (id === B.NOTEBLOCK) {
      // right-click tunes up one semitone, wraps at 24 (vanilla F#3-F#5)
      const k = x + ',' + y + ',' + z;
      if (!this.noteTune) this.noteTune = new Map();
      this.noteTune.set(k, (((this.noteTune.get(k)) || 0) + 1) % 25);
      this.markDirty();
      this.playNote(x, y, z);
      // note block tuned (vanilla stat)
      try { this.stat('stat.noteblockTuned'); } catch {}
      return true;
    }
    return false;
  }

  // Bonus chest (vanilla WorldSettings.enableBonusChest): a chest with starter
  // loot near spawn plus torches at the four sides. Fresh worlds only (the
  // flag is consumed here); block + loot persist through the normal maps.
  genBonusLoot(x, z) {
    const rnd = chunkRandom(this.seed, x * 13 + 5, z * 7 + 1);
    const pool = [
      [268, 1, 1], [270, 1, 1], [271, 1, 1], // wooden sword/pickaxe/axe
      [280, 1, 8], [5, 1, 12], [17, 1, 3], [4, 1, 8], // sticks/planks/log/cobble
      [263, 1, 4], [265, 1, 3], [297, 1, 3], [260, 1, 2], // coal/iron/bread/apple
      [6, 1, 3], [50, 1, 16], // saplings/torches
    ];
    const loot = new Array(27).fill(null);
    const n = 5 + rnd.nextInt(5);
    for (let i = 0; i < n; i++) {
      const [id, lo, hi] = pool[rnd.nextInt(pool.length)];
      loot[rnd.nextInt(27)] = { id, count: lo + rnd.nextInt(hi - lo + 1), damage: 0, nbt: null };
    }
    return loot;
  }

  placeBonusChest() {
    const sx = Math.floor(this.spawn.x), sz = Math.floor(this.spawn.z);
    for (let r = 0; r <= 8; r++) {
      for (let dx = -r; dx <= r; dx++) for (let dz = -r; dz <= r; dz++) {
        if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
        if (dx === 0 && dz === 0) continue; // never place the chest inside the player
        const x = sx + dx, z = sz + dz;
        let gy = -1;
        for (let y = 319; y >= -64; y--) { if (idOf(this.getBlock(x, y, z)) !== 0) { gy = y; break; } }
        if (gy < -64 || gy > 318) continue;
        if (!this.isOpaqueCube(x, gy, z)) continue;
        if (idOf(this.getBlock(x, gy + 1, z)) !== 0) continue;
        const oc = { silent: false, noGravity: true, noRS: true, noFluid: true, noFire: true, noGrow: true };
        this.setBlock(x, gy + 1, z, st(B.CHEST, 2), oc);
        this.chestLoot.set(x + ',' + (gy + 1) + ',' + z, this.genBonusLoot(x, z));
        for (const [tx, tz] of [[x - 1, z], [x + 1, z], [x, z - 1], [x, z + 1]]) {
          if (idOf(this.getBlock(tx, gy + 1, tz)) === 0 && this.isOpaqueCube(tx, gy, tz))
            this.setBlock(tx, gy + 1, tz, st(B.TORCH, 5), oc);
        }
        return;
      }
    }
  }

  genChestLoot(x, z) {
    // Item 10: no hand-coded pools. Unknown containers use the real 26.3
    // simple_dungeon chest table, seeded deterministically from world+x/z.
    return rollStructureLoot('chests/simple_dungeon', {
      worldSeed: this.seed, x: x | 0, y: 0, z: z | 0, slots: 27,
    });
  }

  onSign(p) {
    const { x, y, z } = p.location;
    this.signs.set(x + ',' + y + ',' + z, p.lines.slice(0, 4));
    this.send({ name: 'update_sign', location: { x, y, z }, lines: p.lines.map((l) => JSON.stringify({ text: l })) });
    this.markDirty();
  }

  async onRespawnRequest() {
    // death anywhere respawns at the bed/world spawn (hardcore dead stay spectators)
    if (this.deadHardcore) { this.chat('§cHardcore: no respawn. You are a spectator.'); return; }
    this.health = 20; this.food = 20; this.sat = 5;
    this.exhaustion = 0; this.regenT = 0; this.starveT = 0;
    await this.travelTo(0, { at: { x: this.spawn.x, y: this.spawn.y + 0.2, z: this.spawn.z } });
    this.send({ name: 'update_health', health: 20, food: 20, foodSaturation: 5 });
  }

  // ---- item 3: real 26.3 other-entity delegates --------------------------
  // These override the legacy 1.8-shaped bodies above; the module functions
  // keep the legacy method names so old call sites and tests still work.
  spawnBoats() { return spawnBoats263(this); }
  placeBoat(tx, ty, tz) { return placeBoat263(this, tx, ty, tz); }
  tryBoard(id) { return tryBoardBoat263(this, id); }
  dismountBoat() { return dismountBoat263(this); }
  boatUse(id, held, sneaking) { return boatUse263(this, id, held, sneaking); }
  openBoatChest(id) { return openBoatChest263(this, id); }
  syncBoatWindows(id) { return syncBoatWindows263(this, id); }
  boatBreakHit(id) { return boatBreakHit263(this, id); }
  boatBreak(id, crash, noDrop = false) { return boatBreak263(this, id, crash, noDrop); }
  boatsTick() { return boatsTick263(this); }

  spawnCarts() { return spawnCarts263(this); }
  cartsTick() {
    const r = cartsTick263(this);
    this.hopperCartsBoatTransfer();
    return r;
  }
  cartTypeOf(itemId) { return cartTypeOf263(itemId); }
  cartItemOf(type) { return cartItemOf263(type); }
  spawnCmdCart(x, y, z) { return spawnCmdCart263(this, x, y, z); }
  placeCart(tx, ty, tz, itemOrStack) { return placeCart263(this, tx, ty, tz, itemOrStack); }
  useCart(id, mouse) { return useCart263(this, id, mouse); }
  openCartChest(id) { return openCartChest263(this, id); }
  syncCartWindows(id) { return syncCartWindows263(this, id); }
  cartSlotsAt(x, y, z) { return cartSlotsAt263(this, x, y, z); }
  suckCart(id, c) {
    if (this.hopperCartBoatPull(id, c)) return;
    return suckCart263(this, id, c);
  }
  fuelCart(id) { return fuelCart263(this, id); }
  tryBoardCart(id) { return tryBoardCart263(this, id); }
  dismountCart() { return dismountCart263(this); }
  cartPunch(id) { return cartPunch263(this, id); }
  cartBreak(id, exploded) { return cartBreak263(this, id, exploded); }
  cartMove(id, c) { return cartMove263(this, id, c); }
  cartDerailed(id, c) { return cartDerailed263(this, id, c); }

  paintingAt(eid) { return paintingAt263(this, eid); }
  spawnPaintings() { return spawnPaintings263(this); }
  paintingLoc(pt) { return paintingLoc263(pt); }
  paintingMotives() { return paintingVariants263().map((v) => [v.title, v.width, v.height]); }
  paintingFoot(ax, ay, az, w, h, dir) { return paintingFoot263(ax, ay, az, w, h, dir); }
  paintingFits(ax, ay, az, w, h, dir) { return paintingFits263(this, ax, ay, az, w, h, dir); }
  placePainting(x, y, z, face, held) { return placePainting263(this, x, y, z, face, held); }
  breakPainting(eid, drop = true) { return breakPainting263(this, eid, drop); }
  popPaintings(sx, sy, sz) { return popPaintings263(this, sx, sy, sz); }
  frameAt(eid) { return frameAt263(this, eid); }
  frameMeta(fr) { return frameMeta263(this, fr); }
  spawnFrames() { return spawnFrames263(this); }
  placeFrame(x, y, z, face, held) { return placeFrame263(this, x, y, z, face, held); }
  frameUse(fr, held) { return frameUse263(this, fr, held); }
  frameHit(eid) { return frameHit263(this, eid); }
  popFrames(sx, sy, sz) { return popFrames263(this, sx, sy, sz); }

  lingeringDuration(payload) { return lingeringDuration263(payload); }
  spawnLingeringCloud(x, y, z, payload) { return spawnLingeringCloud263(this, x, y, z, payload); }
  lingeredPuff(c, count) { return lingeredPuff263(this, c, count); }
  lingeredTick() { return lingeredTick263(this); }

  conduitFrameCount(x, y, z) { return conduitFrameCount263(this, x, y, z); }
  conduitsTick() { return conduitsTick263(this); }

  // ---- item 3: real 26.3 fishing bobber, bite/reel and real loot tables --
  // Normalise 26.3-style rod enchants (name ids, levels map, StoredEnchantments)
  // to the numeric pairs (61 luck_of_the_sea, 62 lure) the fishing helpers read.
  rod263(held) {
    const nbt = held && held.nbt;
    if (!nbt || typeof nbt !== 'object') return held;
    const ids = { luck_of_the_sea: 61, lure: 62 };
    const idOfName = (v) => ids[String(v || '').replace(/^minecraft:/, '')] || 0;
    const lvlOf = (v) => {
      if (v && typeof v === 'object') v = 'value' in v ? v.value : ('v' in v ? v.v : v);
      return Number.isFinite(Number(v)) ? Number(v) | 0 : 0;
    };
    const seen = new Set();
    const out = [];
    const addPair = (id, lvl) => {
      if (id > 0 && lvl > 0 && !seen.has(id)) { seen.add(id); out.push({ id, lvl }); }
    };
    for (const key of ['ench', 'StoredEnchantments']) {
      const list = nbt[key];
      if (!Array.isArray(list)) continue;
      for (const e of list) {
        if (!e) continue;
        const id = typeof e.id === 'string' ? idOfName(e.id) : (e.id | 0);
        addPair(id, lvlOf(e.lvl !== undefined ? e.lvl : e.level));
      }
    }
    const comps = nbt.components || nbt;
    const compVal = (v) => { if (v && typeof v === 'object') { if ('value' in v) return v.value; if ('v' in v) return v.v; } return v; };
    const enchComp = compVal(comps['minecraft:enchantments']) || compVal(nbt.enchantments);
    const levels = (nbt.levels && typeof nbt.levels === 'object' ? nbt.levels : null) ||
      (enchComp && typeof enchComp === 'object' ? enchComp.levels : null) || null;
    if (levels && typeof levels === 'object') {
      for (const [k, v] of Object.entries(levels)) addPair(idOfName(k), lvlOf(v));
    }
    return out.length ? { ...held, nbt: { ...nbt, ench: out } } : held;
  }
  useRod(held) {
    if (this.fish) { this.reelRod(held); return; }
    const rod = this.rod263(held);
    const yaw = this.pos.yaw * Math.PI / 180, pitch = this.pos.pitch * Math.PI / 180;
    const dx = -Math.sin(yaw) * Math.cos(pitch), dy = -Math.sin(pitch), dz = Math.cos(yaw) * Math.cos(pitch);
    const id = this.nextEid++;
    this.fish = {
      id, rod: rod, x: this.pos.x, y: this.pos.y + 1.5, z: this.pos.z,
      vx: dx * 1.1, vy: dy * 1.1 + 0.1, vz: dz * 1.1, age: 0, state: 'fly',
      waitT: 0, biteT: 0, biting: false, lureSpeed: fishingLureSpeed263(rod),
    };
    this.send(fishingBobberPacket263(id, this.pos.x, this.pos.y + 1.5, this.pos.z, 1, this.fish));
    this.playSoundEvent263('entity.fishing_bobber.throw', this.pos.x, this.pos.y + 1.5, this.pos.z, 0.5, 0.4 / (Math.random() * 0.4 + 0.8) + 0.8, { entityId: id });
    try { this.stat('stat.useItem.346'); } catch {}
    this.syncInventory();
  }
  reelRod(held) {
    const f = this.fish;
    if (!f) return;
    this.fish = null;
    this.send({ name: 'entity_destroy', entityIds: [f.id] });
    if (f.state === 'bite' || f.state === 'hooked') {
      const rod = this.rod263(f.rod || held);
      const fxLuck = (this.effects && this.effects.has(26) ? this.effects.get(26).amplifier + 1 : 0) - (this.effects && this.effects.has(27) ? this.effects.get(27).amplifier + 1 : 0);
      const luck = fishingLuck263(rod, fxLuck);
      const loot = rollFishingLoot263({
        rod, luck,
        inOpenWater: fishingOpenWater263(this, f.x, f.y, f.z),
        biome: fishingBiomeAt263(this, f.x, f.z),
      });
      if (loot) {
        const stack = fishingStackToLive263(loot.item, (n) => this.itemId263ForDrop(n));
        if (stack) this.addToPlayer(stack);
        try {
          if (loot.category === 'fish') this.stat('stat.fishCaught');
          else if (loot.category === 'treasure') this.stat('stat.treasureFished');
          else this.stat('stat.junkFished');
        } catch {}
        if (loot.category === 'fish') { try { this.addXp(1 + ((Math.random() * 6) | 0)); } catch {} }
      }
      this.playSoundEvent263('entity.fishing_bobber.retrieve', f.x, f.y, f.z, 0.5, 1, { entityId: f.id });
      const dmg = fishingReelDamage263(f);
      if (!this.isCreative() && held && dmg > 0) {
        held.damage = (held.damage || 0) + dmg;
        if (held.damage >= (this.maxDura.get(346) || 64)) {
          this.sinv.main[this.game.heldSlot] = null;
          try { this.stat('stat.breakItem.346'); } catch {}
        }
      }
    } else {
      this.playSoundEvent263('entity.fishing_bobber.retrieve', f.x, f.y, f.z, 0.5, 1, { entityId: f.id });
    }
    this.syncInventory();
  }
  fishLoot(rodInput) {
    const rod = this.rod263(rodInput);
    const fxLuck = (this.effects && this.effects.has(26) ? this.effects.get(26).amplifier + 1 : 0) - (this.effects && this.effects.has(27) ? this.effects.get(27).amplifier + 1 : 0);
    const loot = rollFishingLoot263({
      rod, luck: fishingLuck263(rod, fxLuck),
      inOpenWater: this.fish ? fishingOpenWater263(this, this.fish.x, this.fish.y, this.fish.z) : true,
      biome: this.fish ? fishingBiomeAt263(this, this.fish.x, this.fish.z) : '',
    });
    if (!loot) return { id: 349, count: 1, damage: 0, nbt: null };
    const stack = fishingStackToLive263(loot.item, (n) => this.itemId263ForDrop(n));
    return stack || { id: 349, count: 1, damage: 0, nbt: null };
  }
  fishTick() {
    const f = this.fish;
    if (!f) return;
    f.age++;
    if (f.age > 1200) { this.fish = null; this.send({ name: 'entity_destroy', entityIds: [f.id] }); return; }
    const waterAt = (x, y, z) => {
      const id = idOf(this.getBlock(Math.floor(x), Math.floor(y), Math.floor(z)));
      return id === B.WATER || id === B.WATER_S || id === B.BUBBLE;
    };
    const inWater = waterAt(f.x, f.y, f.z);
    if (f.state === 'fly') {
      f.vy = Math.max(-2, f.vy - 0.05);
      f.x += f.vx; f.y += f.vy; f.z += f.vz;
      const solid = this.mobs ? this.mobs.solidAt(f.x, f.y, f.z)
        : (() => { const d = this.blockDef(idOf(this.getBlock(Math.floor(f.x), Math.floor(f.y), Math.floor(f.z)))); return d && d.boundingBox === 'block'; })();
      const wet = waterAt(f.x, f.y, f.z);
      if (solid && !wet) { this.fish = null; this.send({ name: 'entity_destroy', entityIds: [f.id] }); return; }
      if (wet) {
        f.state = 'wait';
        f.waitT = Math.max(20, fishingWaitTicks263(Math.random, f.lureSpeed || 0));
        f.hookedT = fishingHookedTicks263(Math.random);
        f.biting = false;
        this.playSoundEvent263('entity.fishing_bobber.splash', f.x, f.y, f.z, 0.5, 1, { entityId: f.id });
      } else if ((this.tickN + f.id) % 2 === 0) {
        this.send({ name: 'entity_teleport', entityId: f.id, x: f.x, y: f.y, z: f.z, yaw: 0, pitch: 0, onGround: false });
      }
      return;
    }
    if (f.state === 'wait') {
      if (!inWater) { f.y -= 0.05; }
      f.waitT = (f.waitT | 0) - 1;
      if (f.waitT <= 0) {
        f.state = 'bite';
        f.biteT = f.hookedT || fishingHookedTicks263(Math.random);
        f.hookedT = 0;
        this.send({ name: 'entity_teleport', entityId: f.id, x: f.x, y: f.y - 0.15, z: f.z, yaw: 0, pitch: 0, onGround: false });
        this.send({ name: 'world_particles', particleId: 5, particles: 6, x: f.x, y: f.y, z: f.z, offsetX: 0.3, offsetY: 0.1, offsetZ: 0.3, particleData: 0.5, data: [] });
        this.playSoundEvent263('entity.fishing_bobber.splash', f.x, f.y, f.z, 0.5, 0.4 / (Math.random() * 0.4 + 0.8) + 0.8, { entityId: f.id });
        f.biting = true;
        sendBobberMeta263(this, f);
      } else if ((this.tickN & 7) === 0) {
        this.send({ name: 'entity_teleport', entityId: f.id, x: f.x, y: f.y, z: f.z, yaw: 0, pitch: 0, onGround: false });
      }
      return;
    }
    // hooked window: 20..80 ticks (real 26.3 hooked time), then back to waiting
    if (--f.biteT <= 0) {
      f.state = 'wait';
      f.waitT = Math.max(20, fishingWaitTicks263(Math.random, f.lureSpeed || 0));
      f.hookedT = fishingHookedTicks263(Math.random);
      f.biting = false;
      sendBobberMeta263(this, f);
    }
  }
}
