// Core side of the shared link (see shared.js). Imported first by main.js
// and by mc-boot.js fallback paths; it puts the exact core objects that
// module bundles bind to on window.__mcShared. Idempotent.
import { platform } from '../platform/platform.js';
import { tr } from '../gui/i18n.js';
import { Screen } from '../gui/screens/manager.js';
import { TitleScreen, ConfirmScreen, DownloadingTerrainScreen } from '../gui/screens/menus.js';
import { Button, TextField, Slider } from '../gui/widgets.js';
import { SlotList, ListOf } from '../gui/slot-list.js';
import { Reader, Writer } from '../protocol/buffer.js';
import { TAG, nbt, simplify } from '../protocol/nbt.js';
import { C, decodePacket } from '../protocol/packets.js';
import { MODERN_PROTOCOL } from '../protocol/proto-modern.js';
import { createModernSession, handleModernLoginPacket, handleModernConfigPacket } from '../protocol/session-modern.js';
import { parseAddress, isEaglerAddress, formatAddress, parseProxyUrl, proxyHttpBase } from '../util/address.js';
import { decodeBase64 } from '../util/base64.js';
import { JavaRandom } from '../util/jrandom.js';
import { Cfb8, serverHash, rsaEncrypt } from '../util/mccrypto.js';
import { decodePng } from '../util/png.js';
import { decodeUtf8, encodeUtf8 } from '../util/utf8.js';
import {
  emitModEvent, runModCommand, tickModBlockEntities, spawnModBlockEntity,
  removeModBlockEntity, modBlockEntityFor, modLootDrops, modQualifiedName, modContent,
  modSmeltingFor, modPlacementOf, runModDispenser,
  modBlockEntityData as _modBlockEntityData, setModBlockEntityData as _setModBlockEntityData,
} from './mod-api.js';
import { nameUuid, md5Bytes } from '../util/uuid-md5.js';
import { Inventory, ContainerWindow, copy } from '../game/container.js';
import { craftResult, bannerItem, bannerBaseOf, bannerPatternsOf, fwFlightOf, shulkerItem, shulkerSlotsOf } from '../game/crafting.js';
import { getPotionEffects } from '../game/potionhelper.js';
import { pairs } from '../game/slab-placement.js';
import { blocks, initBlocks, staticCollisionBoxes } from '../world/blocks.js';
import { getBiome263, getBiome263ByName, initBiomes263, biomeCount263 } from '../world/biomes263.js';
import { mapPixelRgb263, MAP_BASE_COLORS, LEGACY_WATER_MAP } from '../world/map-colours263.js';
import { blockForState, defaultState263, initBlocks263, isAir263, isSolidRender263, properties263, stateWith263, valueOfState263, describeState263, stateCount263, stateRange263, getBlock263ByName } from '../world/blocks263.js';
import { resolveState263 } from '../world/blockstates263.js';
import { renderStateCount263, faceMask263, shade263, renderShape263, solidRender263, emission263, lightOpacity263 } from '../world/render263.js';
import { grassColor263, foliageColor263, dryFoliageColor263, waterColor263, initTint263 } from '../render/tint263.js';
import { inflate, deflate } from '../lib/pako.esm.mjs';
import { FORMAT, vertexLayout } from '../gfx/device.js';
import { mat4, D2R, frustumPlanes } from '../gfx/math.js';
import { mcrsSync } from '../../mcrs/loader.js';
import { initCodecWasm, codecWasmStats } from '../world/codec-wasm263.js';
import { initIds263, isIds263Ready, itemName263, item263Data, itemId263, entityName263, entityId263, entityLegacyFrom263, blockState263FromCell, cellFromState263, blockName263 } from '../world/ids263.js';
import { liveItemIdByName } from '../world/live263.js';
import { initInventory263, normalizeItemStack263, toStack263, inventoryTo263 } from '../world/inventory263.js';
import { writeLevelDat, readLevelDat } from '../world/leveldat.js';
import { writeRegions, readRegion } from '../world/anvil.js';
import { buildWorldArchive, readWorldArchive } from '../world/worldzip.js';
import { writeNbt, readNbt, plain, Byte as NbtByte, Short as NbtShort, Int as NbtInt, Long as NbtLong, Float as NbtFloat, Double as NbtDouble, ListTag as NbtList, TAG as NBT_TAG } from '../world/nbt.js';
import { itemToNbt, itemFromNbt, canonItemNbt } from '../world/itemnbt.js';
import {
  scoreboardToNbt, scoreboardFromNbt, advancementsToJson, advancementsFromJson,
  offlineUuid, mapToNbt, mapFromNbt, poiToRegion, poiFromRegion,
  shulkerBoxEntity, shulkerSlotsFromEntity,
} from '../world/worlddata.js';
import { encodeBase64 } from '../util/base64.js';
import { generatedTexture } from '../render/gen-textures.js';

export function publishShared() {
  if (typeof window === 'undefined') return null;
  if (window.__mcShared) return window.__mcShared;
  window.__mcShared = {
    platform, tr, Screen, TitleScreen, ConfirmScreen, DownloadingTerrainScreen,
    Button, TextField, Slider, SlotList, ListOf,
    Reader, Writer, TAG, nbt, simplify, C, decodePacket, MODERN_PROTOCOL, staticCollisionBoxes,
    createModernSession, handleModernLoginPacket, handleModernConfigPacket,
    parseAddress, isEaglerAddress, formatAddress, parseProxyUrl, proxyHttpBase,
    decodeBase64, JavaRandom, Cfb8, serverHash, rsaEncrypt, decodePng,
    decodeUtf8, encodeUtf8, nameUuid, md5Bytes,
    Inventory, ContainerWindow, copy,
    craftResult, bannerItem, bannerBaseOf, bannerPatternsOf, fwFlightOf, shulkerItem, shulkerSlotsOf,
    getPotionEffects, pairs, blocks, initBlocks,
    emitModEvent, runModCommand, tickModBlockEntities, spawnModBlockEntity,
    removeModBlockEntity, modBlockEntityFor, modLootDrops, modQualifiedName, modContent, modSmeltingFor,
    modPlacementOf, runModDispenser,
    modBlockEntityData: _modBlockEntityData, setModBlockEntityData: _setModBlockEntityData,
    getBiome263, getBiome263ByName, initBiomes263, biomeCount263,
    mapPixelRgb263, MAP_BASE_COLORS, LEGACY_WATER_MAP,
    blockForState, defaultState263, initBlocks263, getBlock263ByName, isAir263, isSolidRender263, properties263, stateWith263, valueOfState263, describeState263,
    stateCount263, stateRange263,
    resolveState263, renderStateCount263, faceMask263, shade263, renderShape263, solidRender263,
    emission263, lightOpacity263, grassColor263, foliageColor263, dryFoliageColor263, waterColor263, initTint263,
    inflate, deflate, mcrsSync, initCodecWasm, codecWasmStats,
    initIds263, isIds263Ready, itemName263, item263Data, itemId263, entityName263, entityId263, entityLegacyFrom263, blockState263FromCell, cellFromState263, blockName263,
    liveItemIdByName,
    initInventory263, normalizeItemStack263, toStack263, inventoryTo263,
    FORMAT, vertexLayout, mat4, D2R, frustumPlanes,
    writeNbt, readNbt, plain, writeLevelDat, readLevelDat, writeRegions, readRegion,
    itemToNbt, itemFromNbt, canonItemNbt,
    scoreboardToNbt, scoreboardFromNbt, advancementsToJson, advancementsFromJson,
    offlineUuid, mapToNbt, mapFromNbt, poiToRegion, poiFromRegion,
    shulkerBoxEntity, shulkerSlotsFromEntity,
    buildWorldArchive, readWorldArchive, encodeBase64, generatedTexture,
    NbtByte, NbtShort, NbtInt, NbtLong, NbtFloat, NbtDouble, NbtList, NBT_TAG,
  };
  return window.__mcShared;
}

publishShared();
