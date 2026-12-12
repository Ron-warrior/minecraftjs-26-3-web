// level.dat: the file a vanilla reader opens first.
//
// We write the fields vanilla 26.3 expects (DataVersion + Version, level name,
// seed, spawn, game type, time, last played, generator settings, player) and
// keep our own extra state in a top-level `Freebuff` compound: the whole world
// save as JSON, so nothing the browser save holds is lost in the round trip.
import { Byte, Int, Long, Float, Double, writeNbt, readNbt, plain } from './nbt.js';

export const DATA_VERSION = 3953; // 26.3 world format generation
export const GAME_VERSION = '26.3';

const S = (v) => String(v);

const GAME_TYPE = { survival: 0, creative: 1, adventure: 2, spectator: 3 };

function seedBigInt(seed) {
  const s = String(seed).trim();
  if (/^-?\d+$/.test(s)) return BigInt(s);
  // Java String.hashCode of the text seed (vanilla seeds can be words)
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (Math.imul(31, h) + s.charCodeAt(i)) | 0;
  return BigInt(h);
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
    WorldGenSettings: {
      seed: new Long(seedBigInt(seed)),
      generate_features: new Byte(save.generateStructures === false ? 0 : 1),
      bonus_chest: new Byte(0),
      dimensions: {},
    },
    Player: {
      Pos: [new Double(pos.x || 0), new Double(pos.y || 0), new Double(pos.z || 0)],
      Rotation: [new Float(rotations[0]), new Float(rotations[1])],
      Health: new Float(Number.isFinite(player.health) ? player.health : 20),
      foodLevel: new Int(Number.isFinite(player.food) ? player.food : 20),
      XpLevel: new Int(player.xpLevel | 0),
      XpTotal: new Int(player.xpTotal | 0),
      Dimension: 'minecraft:overworld',
    },
    // our own tag: the complete browser save, so nothing is lost
    Freebuff: {
      format: new Int(2),
      save: S(extra),
    },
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
  if (d.Freebuff && typeof d.Freebuff.save === 'string') {
    try { extra = JSON.parse(d.Freebuff.save); } catch { extra = {}; }
  }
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
    player: pos ? { ...(extra.player || {}), pos: { ...(extra.player && extra.player.pos || {}), x: pos[0], y: pos[1], z: pos[2] } } : extra.player,
    extra,
  };
}
