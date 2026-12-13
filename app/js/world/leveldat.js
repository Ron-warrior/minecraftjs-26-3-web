// level.dat: the file a vanilla reader opens first.
//
// We write the fields vanilla 26.3 expects (DataVersion + Version, level name,
// seed, spawn, game type, time, last played, generator settings, data packs,
// world border and a full player) and keep our own extra state in a top-level
// `Freebuff` compound: the whole world save as JSON, so nothing the browser
// save holds is lost in the round trip.
import { Byte, Int, Long, Float, Double, ByteArray, ListTag, TAG, writeNbt, readNbt, plain } from './nbt.js';
import { itemToNbt } from './itemnbt.js';
import { gzip, ungzip } from '../lib/pako.esm.mjs';

// Our own state does not fit in an NBT string (16-bit length): it goes in a
// gzipped byte array when it is long.
const MAX_STRING = 60000;
const enc = new TextEncoder();
const dec = new TextDecoder();

// The world version Minecraft Java 26.3 writes (Mojang version.json: 5023,
// protocol 777). Older files we wrote with 3953 still read.
export const DATA_VERSION = 5023;
export const GAME_VERSION = '26.3';

const S = (v) => String(v);

const GAME_TYPE = { survival: 0, creative: 1, adventure: 2, spectator: 3 };

// What a vanilla world enables by default. Kept small but complete enough that
// the pack list reads as a real world.
const FEATURES = [
  'minecraft:vanilla',
  'minecraft:monster_room',
  'minecraft:mineshaft',
  'minecraft:village',
  'minecraft:stronghold',
  'minecraft:ruined_portal',
];

function seedBigInt(seed) {
  const s = String(seed).trim();
  if (/^-?\d+$/.test(s)) return BigInt(s);
  // Java String.hashCode of the text seed (vanilla seeds can be words)
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (Math.imul(31, h) + s.charCodeAt(i)) | 0;
  return BigInt(h);
}

// One inventory entry: { id: <engine item id>, count, damage, nbt } -> vanilla
// { Slot, id, Count, tag } with a modern item name from opts.itemName.
// Player inventory entries use the same complete item NBT as containers, so
// enchantments, names, lore, potions and books survive in level.dat too.
function itemTag(item, slot, itemName, itemId) {
  if (!item) return null;
  return itemToNbt(item, { slot, nameForId: itemName, idForName: itemId || (() => null) });
}

function listOfItems(items, slots, itemName, itemId) {
  const out = [];
  for (let i = 0; i < items.length; i++) {
    const t = itemTag(items[i], slots ? slots(i) : i, itemName, itemId);
    if (t) out.push(t);
  }
  return new ListTag(TAG.COMPOUND, out);
}

function savedEffects(player) {
  const out = [];
  const src = player.effects || player.fx;
  if (Array.isArray(src)) {
    for (const e of src) if (e) out.push({ id: e.t ?? e.id ?? 0, amp: e.amp ?? e.amplifier ?? 0, dur: e.dur ?? 0 });
  } else if (src && typeof src === 'object') {
    for (const [k, v] of Object.entries(src)) {
      const e = v && typeof v === 'object' ? v : {};
      out.push({ id: Number(k), amp: e.amplifier ?? e.amp ?? 0, dur: e.duration ?? e.dur ?? 0 });
    }
  }
  return out;
}

// Build the level.dat tag tree from a world save (the same object persist()
// writes today) plus the live server fields.
export function buildLevelDat(save, opts = {}) {
  const now = BigInt(opts.now ?? Date.now());
  const spawn = save.spawn || { x: 0, y: 64, z: 0 };
  const seed = save.seed !== undefined ? save.seed : opts.seed;
  const player = save.player || {};
  const pos = player.pos || { x: spawn.x, y: spawn.y, z: spawn.z, yaw: 0, pitch: 0 };
  const rotations = [Number(pos.yaw || 0), Number(pos.pitch || 0)];
  const generator = save.generator === '263' ? 'default' : (save.worldType || 'default');
  const extra = JSON.stringify(save);
  const itemName = opts.itemName || (() => null);
  const itemId = opts.itemId || (() => null);
  const inv = player.inv || {};
  const main = Array.isArray(inv.main) ? inv.main : [];
  const armor = Array.isArray(inv.armor) ? inv.armor : [];
  const ender = Array.isArray(player.ender) ? player.ender : [];
  const effects = savedEffects(player);
  const creative = (GAME_TYPE[save.gameMode] ?? 0) === 1;
  const stats = (player.stats && typeof player.stats === 'object') ? player.stats : {};
  const border = opts.worldBorder || { center: { x: 0, z: 0 }, size: 59999968, warningBlocks: 5, warningTime: 15 };

  const data = {
    DataVersion: new Int(DATA_VERSION),
    Version: {
      Id: new Int(DATA_VERSION),
      Name: S(GAME_VERSION),
      Series: 'main',
      Snapshot: new Byte(0),
    },
    LevelName: S(save.name || opts.name || 'World'),
    RandomSeed: new Long(seedBigInt(seed)),
    SpawnX: new Int(Math.floor(spawn.x)),
    SpawnY: new Int(Math.floor(spawn.y)),
    SpawnZ: new Int(Math.floor(spawn.z)),
    GameType: new Int(GAME_TYPE[save.gameMode] ?? 0),
    Difficulty: new Byte(Number.isFinite(save.difficulty) ? save.difficulty : 2),
    DifficultyLocked: new Byte(0),
    Hardcore: new Byte(save.hardcore ? 1 : 0),
    allowCommands: new Byte(save.allowCheats ? 1 : 0),
    initialized: new Byte(1),
    Time: new Long(BigInt(Math.floor(save.age ?? 0))),
    DayTime: new Long(BigInt(Math.floor(save.time ?? 1000))),
    LastPlayed: new Long(now),
    generatorName: S(generator),
    GameRules: { doDaylightCycle: 'true', doMobSpawning: 'true' },
    DataPacks: {
      Enabled: new ListTag(TAG.STRING, ['vanilla', ...FEATURES.filter((f) => f !== 'minecraft:vanilla')]),
      Disabled: new ListTag(TAG.STRING, []),
    },
    enabled_features: new ListTag(TAG.STRING, FEATURES),
    WorldGenSettings: {
      seed: new Long(seedBigInt(seed)),
      generate_features: new Byte(save.generateStructures === false ? 0 : 1),
      bonus_chest: new Byte(0),
      dimensions: {
        'minecraft:overworld': {
          type: 'minecraft:overworld',
          generator: {
            type: 'minecraft:noise',
            seed: new Long(seedBigInt(seed)),
            settings: 'minecraft:overworld',
            biome_source: { type: 'minecraft:multi_noise', preset: 'minecraft:overworld' },
          },
        },
        'minecraft:the_nether': {
          type: 'minecraft:the_nether',
          generator: {
            type: 'minecraft:noise',
            seed: new Long(seedBigInt(seed)),
            settings: 'minecraft:nether',
            biome_source: { type: 'minecraft:multi_noise', preset: 'minecraft:nether' },
          },
        },
        'minecraft:the_end': {
          type: 'minecraft:the_end',
          generator: {
            type: 'minecraft:noise',
            seed: new Long(seedBigInt(seed)),
            settings: 'minecraft:end',
            biome_source: { type: 'minecraft:the_end' },
          },
        },
      },
    },
    world_border: {
      CenterX: new Double(Number(border.center && border.center.x) || 0),
      CenterZ: new Double(Number(border.center && border.center.z) || 0),
      Size: new Double(Number.isFinite(border.size) ? border.size : 59999968),
      WarningBlocks: new Int(Number.isFinite(border.warningBlocks) ? border.warningBlocks : 5),
      WarningTime: new Int(Number.isFinite(border.warningTime) ? border.warningTime : 15),
      DamagePerBlock: new Double(0.2),
      SafeZone: new Double(5),
    },
    Player: {
      Pos: [new Double(pos.x || 0), new Double(pos.y || 0), new Double(pos.z || 0)],
      Motion: [new Double(0), new Double(0), new Double(0)],
      Rotation: [new Float(rotations[0]), new Float(rotations[1])],
      Health: new Float(Number.isFinite(player.health) ? player.health : 20),
      foodLevel: new Int(Number.isFinite(player.food) ? player.food : 20),
      foodSaturation: new Float(Number.isFinite(player.sat) ? player.sat : 5),
      foodExhaustionLevel: new Float(Number.isFinite(player.exhaustion) ? player.exhaustion : 0),
      XpLevel: new Int(player.xpLevel | 0),
      XpP: new Float(Number(player.xpBar) || 0),
      XpTotal: new Int(player.xpTotal | 0),
      Score: new Int(0),
      SelectedItemSlot: new Int(player.held | 0),
      Dimension: 'minecraft:overworld',
      SpawnX: new Int(Math.floor(spawn.x)),
      SpawnY: new Int(Math.floor(spawn.y)),
      SpawnZ: new Int(Math.floor(spawn.z)),
      SpawnForced: new Byte(0),
      OnGround: new Byte(pos.onGround ? 1 : 0),
      Inventory: listOfItems(main, (i) => i, itemName, itemId),
      EnderItems: listOfItems(ender, (i) => i, itemName, itemId),
      ActiveEffects: new ListTag(TAG.COMPOUND, effects.map((e) => ({
        Id: new Byte(e.id | 0),
        Amplifier: new Byte(e.amp | 0),
        Duration: new Int(e.dur | 0),
      }))),
      abilities: {
        flying: new Byte(0),
        mayfly: new Byte(creative ? 1 : 0),
        instabuild: new Byte(creative ? 1 : 0),
        invulnerable: new Byte(creative ? 1 : 0),
        mayBuild: new Byte(1),
        walkSpeed: new Float(0.1),
        flySpeed: new Float(0.05),
      },
      stats: Object.fromEntries(Object.entries(stats).map(([k, v]) =>
        [k, Math.abs(Number(v) || 0) > 2147483647 ? new Long(BigInt(Math.round(Number(v) || 0))) : new Int(Number(v) | 0)])),
    },
    // our own tag: the complete browser save, so nothing is lost
    Freebuff: extra.length <= MAX_STRING
      ? { format: new Int(3), save: S(extra) }
      : { format: new Int(3), saveGz: new ByteArray(gzip(enc.encode(extra))) },
  };
  return { Data: data };
}

export function writeLevelDat(save, opts = {}) {
  const { Data } = buildLevelDat(save, opts);
  return writeNbt('', { Data }, { gzip: opts.gzip !== false });
}

// Read a level.dat back into the shape our server already understands, with
// the vanilla fields mapped onto our own names.
export function readLevelDat(bytes) {
  const { value } = readNbt(bytes);
  const d = plain(value.Data || {});
  let extra = {};
  const fb = d.Freebuff || {};
  try {
    if (typeof fb.save === 'string') extra = JSON.parse(fb.save);
    else if (fb.saveGz) extra = JSON.parse(dec.decode(ungzip(fb.saveGz instanceof Uint8Array ? fb.saveGz : new Uint8Array(fb.saveGz))));
  } catch { extra = {}; }
  const version = d.Version || {};
  const gameType = d.GameType ?? 0;
  const player = d.Player || {};
  const pos = Array.isArray(player.Pos) ? player.Pos : null;
  return {
    ...extra,
    name: d.LevelName ?? extra.name,
    seed: d.RandomSeed !== undefined ? String(d.RandomSeed) : extra.seed,
    spawn: d.SpawnX !== undefined ? { x: d.SpawnX, y: d.SpawnY, z: d.SpawnZ } : extra.spawn,
    gameMode: gameType === 1 ? 'creative' : (extra.gameMode || 'survival'),
    difficulty: d.Difficulty,
    hardcore: !!d.Hardcore,
    allowCheats: !!d.allowCommands,
    time: d.DayTime !== undefined ? Number(d.DayTime) : extra.time,
    age: d.Time !== undefined ? Number(d.Time) : extra.age,
    lastPlayed: d.LastPlayed !== undefined ? Number(d.LastPlayed) : extra.lastPlayed,
    version: { id: version.Id, name: version.Name, series: version.Series },
    dataVersion: d.DataVersion,
    generatorName: d.generatorName,
    dataPacks: d.DataPacks ? { enabled: d.DataPacks.Enabled || [], disabled: d.DataPacks.Disabled || [] } : null,
    worldBorder: d.world_border ? {
      size: Number(d.world_border.Size),
      center: { x: Number(d.world_border.CenterX), z: Number(d.world_border.CenterZ) },
    } : null,
    player: pos ? { ...(extra.player || {}), pos: { ...(extra.player && extra.player.pos || {}), x: pos[0], y: pos[1], z: pos[2] } } : extra.player,
    extra,
  };
}
