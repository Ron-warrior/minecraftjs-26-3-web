// Shared link between the core bundle and the module bundles.
//
// The core is one esbuild bundle. The singleplayer and multiplayer modules
// are separate bundles. They must use the SAME copies of the core classes
// and pure helpers below, or state (screen stack, translation, block
// tables) would split in two. So the core publishes them on
// window.__mcShared, and module bundles bind them through this file
// instead of bundling their own copies. For the module builds esbuild
// treats this file as external; the runtime rewrites that import to a
// blob URL that reads window.__mcShared (see tools/build-share.mjs).
//
// In the hosted dev tree (no bundling) this file simply re-exports the
// real modules, so local/ and net/ code runs unchanged.
import { platform as _platform } from '../platform/platform.js';
import { tr as _tr } from '../gui/i18n.js';
import { Screen as _Screen } from '../gui/screens/manager.js';
import { TitleScreen as _TitleScreen, ConfirmScreen as _ConfirmScreen, DownloadingTerrainScreen as _DownloadingTerrainScreen } from '../gui/screens/menus.js';
import { Button as _Button, TextField as _TextField, Slider as _Slider } from '../gui/widgets.js';
import { SlotList as _SlotList, ListOf as _ListOf } from '../gui/slot-list.js';
import { Reader as _Reader, Writer as _Writer } from '../protocol/buffer.js';
import { TAG as _TAG, nbt as _nbt, simplify as _simplify } from '../protocol/nbt.js';
import { C as _C, decodePacket as _decodePacket } from '../protocol/packets.js';
import { MODERN_PROTOCOL as _MODERN_PROTOCOL } from '../protocol/proto-modern.js';
import { createModernSession as _createModernSession, handleModernLoginPacket as _handleModernLoginPacket, handleModernConfigPacket as _handleModernConfigPacket } from '../protocol/session-modern.js';
import { parseAddress as _parseAddress, isEaglerAddress as _isEaglerAddress, formatAddress as _formatAddress, parseProxyUrl as _parseProxyUrl, proxyHttpBase as _proxyHttpBase } from '../util/address.js';
import { decodeBase64 as _decodeBase64 } from '../util/base64.js';
import { JavaRandom as _JavaRandom } from '../util/jrandom.js';
import { Cfb8 as _Cfb8, serverHash as _serverHash, rsaEncrypt as _rsaEncrypt } from '../util/mccrypto.js';
import { decodePng as _decodePng } from '../util/png.js';
import { decodeUtf8 as _decodeUtf8, encodeUtf8 as _encodeUtf8 } from '../util/utf8.js';
import { nameUuid as _nameUuid, md5Bytes as _md5Bytes } from '../util/uuid-md5.js';
import { Inventory as _Inventory, ContainerWindow as _ContainerWindow, copy as _copy } from '../game/container.js';
import { craftResult as _craftResult, bannerItem as _bannerItem, bannerBaseOf as _bannerBaseOf, bannerPatternsOf as _bannerPatternsOf, fwFlightOf as _fwFlightOf, shulkerItem as _shulkerItem, shulkerSlotsOf as _shulkerSlotsOf } from '../game/crafting.js';
import { getPotionEffects as _getPotionEffects } from '../game/potionhelper.js';
import { pairs as _pairs } from '../game/slab-placement.js';
import { blocks as _blocks, initBlocks as _initBlocks, staticCollisionBoxes as _staticCollisionBoxes } from '../world/blocks.js';
import { getBiome263 as _getBiome263, getBiome263ByName as _getBiome263ByName, initBiomes263 as _initBiomes263, biomeCount263 as _biomeCount263 } from '../world/biomes263.js';
import { mapPixelRgb263 as _mapPixelRgb263, MAP_BASE_COLORS as _MAP_BASE_COLORS, LEGACY_WATER_MAP as _LEGACY_WATER_MAP } from '../world/map-colours263.js';
import { blockForState as _blockForState, defaultState263 as _defaultState263, initBlocks263 as _initBlocks263, isAir263 as _isAir263, stateCount263 as _stateCount263, stateRange263 as _stateRange263, isSolidRender263 as _isSolidRender263, properties263 as _properties263, stateWith263 as _stateWith263, valueOfState263 as _valueOfState263, describeState263 as _describeState263, getBlock263ByName as _getBlock263ByName } from '../world/blocks263.js';
import { resolveState263 as _resolveState263 } from '../world/blockstates263.js';
import { renderStateCount263 as _renderStateCount263, faceMask263 as _faceMask263, shade263 as _shade263, renderShape263 as _renderShape263, solidRender263 as _solidRender263, emission263 as _emission263, lightOpacity263 as _lightOpacity263 } from '../world/render263.js';
import { grassColor263 as _grassColor263, foliageColor263 as _foliageColor263, dryFoliageColor263 as _dryFoliageColor263, waterColor263 as _waterColor263, initTint263 as _initTint263 } from '../render/tint263.js';
import { inflate as _inflate, deflate as _deflate } from '../lib/pako.esm.mjs';
import { mcrsSync as _mcrsSync } from '../../mcrs/loader.js';
import { initCodecWasm as _initCodecWasm, codecWasmStats as _codecWasmStats } from '../world/codec-wasm263.js';
import { initIds263 as _initIds263, isIds263Ready as _isIds263Ready, itemName263 as _itemName263, item263Data as _item263Data, itemId263 as _itemId263, entityName263 as _entityName263, entityId263 as _entityId263, entityLegacyFrom263 as _entityLegacyFrom263, blockState263FromCell as _blockState263FromCell, cellFromState263 as _cellFromState263, blockName263 as _blockName263 } from '../world/ids263.js';
import { initInventory263 as _initInventory263, normalizeItemStack263 as _normalizeItemStack263, toStack263 as _toStack263, inventoryTo263 as _inventoryTo263 } from '../world/inventory263.js';
// Mod API v1 dispatch. The singleplayer module needs these, and a module
// bundle may only reach the core through this file (build-share.mjs checks
// it), so they are bridged like every other shared symbol.
import {
  emitModEvent as _emitModEvent, runModCommand as _runModCommand,
  tickModBlockEntities as _tickModBlockEntities, spawnModBlockEntity as _spawnModBlockEntity,
  removeModBlockEntity as _removeModBlockEntity, modBlockEntityFor as _modBlockEntityFor,
  modLootDrops as _modLootDrops, modQualifiedName as _modQualifiedName, modContent as _modContent,
  modSmeltingFor as _modSmeltingFor, modPlacementOf as _modPlacementOf,
  runModDispenser as _runModDispenser,
  modBlockEntityData as _modBlockEntityData, setModBlockEntityData as _setModBlockEntityData,
} from './mod-api.js';

const S = (typeof window !== 'undefined' && window.__mcShared) || null;
const pick = (name, local) => (S && S[name] !== undefined ? S[name] : local);

export const platform = pick('platform', _platform);
export const tr = pick('tr', _tr);
export const Screen = pick('Screen', _Screen);
export const TitleScreen = pick('TitleScreen', _TitleScreen);
export const ConfirmScreen = pick('ConfirmScreen', _ConfirmScreen);
export const DownloadingTerrainScreen = pick('DownloadingTerrainScreen', _DownloadingTerrainScreen);
export const Button = pick('Button', _Button);
export const TextField = pick('TextField', _TextField);
export const Slider = pick('Slider', _Slider);
export const SlotList = pick('SlotList', _SlotList);
export const ListOf = pick('ListOf', _ListOf);
export const Reader = pick('Reader', _Reader);
export const Writer = pick('Writer', _Writer);
export const TAG = pick('TAG', _TAG);
export const nbt = pick('nbt', _nbt);
export const simplify = pick('simplify', _simplify);
export const C = pick('C', _C);
export const decodePacket = pick('decodePacket', _decodePacket);
export const MODERN_PROTOCOL = pick('MODERN_PROTOCOL', _MODERN_PROTOCOL);
export const createModernSession = pick('createModernSession', _createModernSession);
export const handleModernLoginPacket = pick('handleModernLoginPacket', _handleModernLoginPacket);
export const handleModernConfigPacket = pick('handleModernConfigPacket', _handleModernConfigPacket);
export const parseAddress = pick('parseAddress', _parseAddress);
export const isEaglerAddress = pick('isEaglerAddress', _isEaglerAddress);
export const formatAddress = pick('formatAddress', _formatAddress);
export const parseProxyUrl = pick('parseProxyUrl', _parseProxyUrl);
export const proxyHttpBase = pick('proxyHttpBase', _proxyHttpBase);
export const decodeBase64 = pick('decodeBase64', _decodeBase64);
export const JavaRandom = pick('JavaRandom', _JavaRandom);
export const Cfb8 = pick('Cfb8', _Cfb8);
export const serverHash = pick('serverHash', _serverHash);
export const rsaEncrypt = pick('rsaEncrypt', _rsaEncrypt);
export const decodePng = pick('decodePng', _decodePng);
export const decodeUtf8 = pick('decodeUtf8', _decodeUtf8);
export const encodeUtf8 = pick('encodeUtf8', _encodeUtf8);
export const nameUuid = pick('nameUuid', _nameUuid);
export const md5Bytes = pick('md5Bytes', _md5Bytes);
export const Inventory = pick('Inventory', _Inventory);
export const ContainerWindow = pick('ContainerWindow', _ContainerWindow);
export const copy = pick('copy', _copy);
export const craftResult = pick('craftResult', _craftResult);
export const bannerItem = pick('bannerItem', _bannerItem);
export const bannerBaseOf = pick('bannerBaseOf', _bannerBaseOf);
export const bannerPatternsOf = pick('bannerPatternsOf', _bannerPatternsOf);
export const fwFlightOf = pick('fwFlightOf', _fwFlightOf);
export const shulkerItem = pick('shulkerItem', _shulkerItem);
export const shulkerSlotsOf = pick('shulkerSlotsOf', _shulkerSlotsOf);
export const getPotionEffects = pick('getPotionEffects', _getPotionEffects);
export const pairs = pick('pairs', _pairs);
export const blocks = pick('blocks', _blocks);
export const initBlocks = pick('initBlocks', _initBlocks);
export const staticCollisionBoxes = pick('staticCollisionBoxes', _staticCollisionBoxes);
export const initBiomes263 = pick('initBiomes263', _initBiomes263);
export const getBiome263 = pick('getBiome263', _getBiome263);
export const getBiome263ByName = pick('getBiome263ByName', _getBiome263ByName);
export const biomeCount263 = pick('biomeCount263', _biomeCount263);
export const mapPixelRgb263 = pick('mapPixelRgb263', _mapPixelRgb263);
export const MAP_BASE_COLORS = pick('MAP_BASE_COLORS', _MAP_BASE_COLORS);
export const LEGACY_WATER_MAP = pick('LEGACY_WATER_MAP', _LEGACY_WATER_MAP);
export const blockForState = pick('blockForState', _blockForState);
export const defaultState263 = pick('defaultState263', _defaultState263);
export const initBlocks263 = pick('initBlocks263', _initBlocks263);
export const getBlock263ByName = pick('getBlock263ByName', _getBlock263ByName);
export const isAir263 = pick('isAir263', _isAir263);
export const stateCount263 = pick('stateCount263', _stateCount263);
export const stateRange263 = pick('stateRange263', _stateRange263);
export const isSolidRender263 = pick('isSolidRender263', _isSolidRender263);
export const properties263 = pick('properties263', _properties263);
export const stateWith263 = pick('stateWith263', _stateWith263);
export const valueOfState263 = pick('valueOfState263', _valueOfState263);
export const describeState263 = pick('describeState263', _describeState263);
export const resolveState263 = pick('resolveState263', _resolveState263);
export const renderStateCount263 = pick('renderStateCount263', _renderStateCount263);
export const faceMask263 = pick('faceMask263', _faceMask263);
export const shade263 = pick('shade263', _shade263);
export const renderShape263 = pick('renderShape263', _renderShape263);
export const solidRender263 = pick('solidRender263', _solidRender263);
export const emission263 = pick('emission263', _emission263);
export const lightOpacity263 = pick('lightOpacity263', _lightOpacity263);
export const grassColor263 = pick('grassColor263', _grassColor263);
export const foliageColor263 = pick('foliageColor263', _foliageColor263);
export const dryFoliageColor263 = pick('dryFoliageColor263', _dryFoliageColor263);
export const waterColor263 = pick('waterColor263', _waterColor263);
export const initTint263 = pick('initTint263', _initTint263);
export const inflate = pick('inflate', _inflate);
export const deflate = pick('deflate', _deflate);
export const mcrsSync = pick('mcrsSync', _mcrsSync);
export const initCodecWasm = pick('initCodecWasm', _initCodecWasm);
export const codecWasmStats = pick('codecWasmStats', _codecWasmStats);
export const initIds263 = pick('initIds263', _initIds263);
export const isIds263Ready = pick('isIds263Ready', _isIds263Ready);
export const itemName263 = pick('itemName263', _itemName263);
export const item263Data = pick('item263Data', _item263Data);
export const itemId263 = pick('itemId263', _itemId263);
export const entityName263 = pick('entityName263', _entityName263);
export const entityId263 = pick('entityId263', _entityId263);
export const entityLegacyFrom263 = pick('entityLegacyFrom263', _entityLegacyFrom263);
export const blockState263FromCell = pick('blockState263FromCell', _blockState263FromCell);
export const cellFromState263 = pick('cellFromState263', _cellFromState263);
export const blockName263 = pick('blockName263', _blockName263);
export const initInventory263 = pick('initInventory263', _initInventory263);
export const normalizeItemStack263 = pick('normalizeItemStack263', _normalizeItemStack263);
export const toStack263 = pick('toStack263', _toStack263);
export const inventoryTo263 = pick('inventoryTo263', _inventoryTo263);
export const emitModEvent = pick('emitModEvent', _emitModEvent);
export const runModCommand = pick('runModCommand', _runModCommand);
export const tickModBlockEntities = pick('tickModBlockEntities', _tickModBlockEntities);
export const spawnModBlockEntity = pick('spawnModBlockEntity', _spawnModBlockEntity);
export const removeModBlockEntity = pick('removeModBlockEntity', _removeModBlockEntity);
export const modBlockEntityFor = pick('modBlockEntityFor', _modBlockEntityFor);
export const modLootDrops = pick('modLootDrops', _modLootDrops);
export const modQualifiedName = pick('modQualifiedName', _modQualifiedName);
export const modContent = pick('modContent', _modContent);
export const modSmeltingFor = pick('modSmeltingFor', _modSmeltingFor);
export const modPlacementOf = pick('modPlacementOf', _modPlacementOf);
export const runModDispenser = pick('runModDispenser', _runModDispenser);
export const modBlockEntityData = pick('modBlockEntityData', _modBlockEntityData);
export const setModBlockEntityData = pick('setModBlockEntityData', _setModBlockEntityData);
// Aliases used by the module code under its old import names.
export const blockDefs = blocks;
export const regBlocks = blocks;
export const SLAB_PAIRS = pairs;

// Real save files: NBT codec, level.dat, Anvil regions, world zip. Re-exported
// so the singleplayer module reaches one copy of each, not a second one.
export { writeNbt, readNbt, plain } from '../world/nbt.js';
export { Byte as NbtByte, Short as NbtShort, Int as NbtInt, Long as NbtLong, Float as NbtFloat, Double as NbtDouble, ListTag as NbtList, TAG as NBT_TAG } from '../world/nbt.js';
export { writeLevelDat, readLevelDat } from '../world/leveldat.js';
export { writeRegions, readRegion } from '../world/anvil.js';
export { itemToNbt, itemFromNbt, canonItemNbt } from '../world/itemnbt.js';
export { scoreboardToNbt, scoreboardFromNbt, advancementsToJson, advancementsFromJson, offlineUuid, mapToNbt, mapFromNbt, poiToRegion, poiFromRegion, shulkerBoxEntity, shulkerSlotsFromEntity } from '../world/worlddata.js';
export { buildWorldArchive, readWorldArchive } from '../world/worldzip.js';

export { encodeBase64 } from '../util/base64.js';
export { GENERATED as GEN_TEXTURES, generatedTexture } from '../render/gen-textures.js';
