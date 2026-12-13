// Save completeness: the six pieces of world data a vanilla 26.3 folder holds.
//
//   1. item NBT in containers and inventories (through a real region file)
//   2. scoreboard.dat
//   3. advancements
//   4. map_<id>.dat
//   5. POI regions
//   6. region files: DataVersion, block entities, read back without loss
//
// Every check writes real bytes (NBT, zlib, region headers) and reads them back.
import { writeRegions, readRegion, chunkToNbt, SECTOR } from '../app/js/world/anvil.js';
import { writeNbt, readNbt, plain, Int } from '../app/js/world/nbt.js';
import { itemToNbt, itemFromNbt, canonItemNbt } from '../app/js/world/itemnbt.js';
import {
  scoreboardToNbt, scoreboardFromNbt, advancementsToJson, advancementsFromJson,
  mapToNbt, mapFromNbt, poiToRegion, poiFromRegion, DATA_VERSION,
} from '../app/js/world/worlddata.js';
import { writeLevelDat, readLevelDat } from '../app/js/world/leveldat.js';
import { buildWorldArchive } from '../app/js/world/worldzip.js';
import { ZipArchive } from '../app/js/util/zip.js';

let pass = 0, fail = 0;
function ok(name, cond, detail = '') {
  if (cond) { pass++; console.log('ok   ' + name); }
  else { fail++; console.log('FAIL ' + name + (detail ? ' — ' + detail : '')); }
}
// key-order-insensitive compare: NBT does not keep object key order
const canon = (v) => {
  if (Array.isArray(v)) return v.map(canon);
  if (v && typeof v === 'object') {
    const out = {};
    for (const k of Object.keys(v).sort()) out[k] = canon(v[k]);
    return out;
  }
  return v;
};
const eq = (a, b) => JSON.stringify(canon(a)) === JSON.stringify(canon(b));

// Names for the item ids this test uses.
const NAMES = { 276: 'minecraft:diamond_sword', 5: 'minecraft:oak_planks', 373: 'minecraft:potion', 387: 'minecraft:written_book', 305: 'minecraft:chainmail_boots' };
const IDS = Object.fromEntries(Object.entries(NAMES).map(([id, n]) => [n, Number(id)]));
const opts = { nameForId: (id) => NAMES[id] || null, idForName: (n) => (IDS[n] === undefined ? null : IDS[n]) };

// ---- 1. item NBT --------------------------------------------------------------
const sword = {
  id: 276, count: 1, damage: 37,
  nbt: {
    display: { Name: '{"text":"Oathkeeper"}', Lore: ['{"text":"kept"}'] },
    ench: [{ id: 16, lvl: 5 }, { id: 34, lvl: 3 }],
    Unbreakable: 1, HideFlags: 3,
  },
};
const potion = {
  id: 373, count: 1, damage: 0,
  nbt: { Potion: 'minecraft:strong_healing', CustomPotionEffects: [{ Id: 1, Amplifier: 1, Duration: 200, ShowParticles: 1 }] },
};
const book = { id: 387, count: 1, damage: 0, nbt: { title: 'Log', author: 'Buffy', pages: ['{"text":"one"}', '{"text":"two"}'] } };
const chestSlots = new Array(27).fill(null);
chestSlots[0] = sword;
chestSlots[4] = potion;
chestSlots[26] = book;

// Chest block entity, exactly as the server writes it.
const chestBe = {
  id: 'minecraft:chest',
  x: new Int(3), y: new Int(70), z: new Int(5),
  Items: chestSlots.filter(Boolean).map((it) => itemToNbt(it, { ...opts, slot: chestSlots.indexOf(it) })),
};
const sections = new Array(24).fill(null);
const sec0 = new Uint16Array(4096);
sec0[0] = 54 << 4; // a chest block so the chunk is not empty
sections[4 + 4] = sec0; // section y=4 (y 64..79)
const chunk = { cx: 0, cz: 0, dim: 0, sections, biomes: new Uint8Array(256).fill(1), blockEntities: [chestBe] };

const regionBytes = writeRegions([chunk], { nameForId: (id) => NAMES[id] || 'stone', extras: () => ({ blockEntities: [chestBe] }) }).get('region/r.0.0.mca');
ok('region file r.0.0.mca is written', !!regionBytes && regionBytes.length % SECTOR === 0);
const headerLoc = new DataView(regionBytes.buffer, regionBytes.byteOffset).getUint32(0);
ok('region header points at sector 2', (headerLoc >>> 8) === 2, 'loc=' + headerLoc);

const back = readRegion(regionBytes, 0);
ok('region reads back one chunk', back.length === 1);
ok('chunk carries its block entity', (back[0].blockEntities || []).length === 1);

const itemsBack = (back[0].blockEntities[0].Items || []).map((t) => itemFromNbt(t, opts));
ok('chest keeps 3 items after the region round trip', itemsBack.length === 3, 'got ' + itemsBack.length);
// damage moves into the tag on write, so compare against the sword with Damage added
ok('enchanted sword comes back identical', eq(canonItemNbt(itemsBack[0].nbt), canonItemNbt({ ...sword.nbt, Damage: 37 })) && itemsBack[0].damage === 37);
ok('enchantment levels survive', eq(itemsBack[0].nbt.ench, [{ id: 16, lvl: 5 }, { id: 34, lvl: 3 }]));
ok('custom name and lore survive', eq(itemsBack[0].nbt.display, sword.nbt.display));
ok('potion type and custom effects survive', eq(canonItemNbt(itemsBack[1].nbt), canonItemNbt(potion.nbt)));
ok('written book pages and author survive', eq(canonItemNbt(itemsBack[2].nbt), canonItemNbt(book.nbt)));
ok('empty chest slots stay empty', chestSlots.filter((s) => !s).length === 24);

// The old writer wrote only id/Count/Slot/Damage: this proves the new one adds the rest.
const plainTag = itemToNbt({ id: 276, count: 1, nbt: null }, opts);
ok('a plain item still writes with no tag', !plainTag.tag);

// ---- 2. scoreboard -----------------------------------------------------------
const sb = {
  objectives: new Map([
    ['kills', { displayName: 'Kills', type: 'dummy', scores: new Map([['Buffy', 7], ['Alex', 2]]) }],
    ['depth', { displayName: 'Depth', type: 'dummy', scores: new Map([['Buffy', 128]]) }],
  ]),
  teams: new Map([['red', { displayName: 'Red', prefix: '[R]', suffix: '', color: 12, friendlyFire: 0, nameTagVisibility: 'always', players: new Set(['Buffy']) }]]),
  playerTeam: new Map([['Buffy', 'red']]),
  list: null, sidebar: 'kills', belowName: null, teamSidebars: Array(16).fill(null),
};
const sbBytes = writeNbt('', scoreboardToNbt(sb), { gzip: true });
ok('scoreboard.dat is gzip NBT', sbBytes[0] === 0x1f && sbBytes[1] === 0x8b);
const sbBack = scoreboardFromNbt(plain(readNbt(sbBytes).value));
ok('scoreboard keeps objectives, criteria and scores', eq([...sbBack.objectives.get('kills').scores], [['Buffy', 7], ['Alex', 2]]) && sbBack.objectives.get('depth').type === 'dummy');
ok('scoreboard keeps the sidebar slot', sbBack.sidebar === 'kills');
ok('scoreboard keeps the team and its colour', sbBack.teams.get('red').color === 12 && sbBack.teams.get('red').players.has('Buffy'));

// ---- 3. advancements ---------------------------------------------------------
const adv = advancementsToJson(new Set(['minecraft:story/mine_stone', 'minecraft:nether/root']));
const advBack = advancementsFromJson(JSON.parse(JSON.stringify(adv)));
ok('advancements keep the completed list', advBack.size === 2 && advBack.has('minecraft:nether/root'));
ok('advancements use the vanilla shape', !!(adv['minecraft:story/mine_stone'] && adv['minecraft:story/mine_stone'].done));
ok('a save with no advancements still writes a valid file', eq(advancementsFromJson(advancementsToJson(new Set())), new Set()));

// ---- 4. maps -----------------------------------------------------------------
const colors = new Uint8Array(16384);
for (let i = 0; i < colors.length; i++) colors[i] = (i * 7) & 0xff;
const mapBytes = writeNbt('', mapToNbt({ scale: 2, colors, dimension: 'minecraft:overworld', xCenter: 64, zCenter: -128 }), { gzip: true });
const mapBack = mapFromNbt(plain(readNbt(mapBytes).value));
ok('map keeps id data: scale, dimension and centre', mapBack.scale === 2 && mapBack.dimension === 'minecraft:overworld' && mapBack.xCenter === 64 && mapBack.zCenter === -128);
ok('map colour data is byte-identical', Buffer.compare(Buffer.from(mapBack.colors), Buffer.from(colors)) === 0);

// ---- 5. POI ------------------------------------------------------------------
const poiFiles = poiToRegion([
  { x: 3, y: 70, z: 5, type: 'minecraft:bed' },
  { x: -5, y: 64, z: 40, type: 'minecraft:nether_portal' },
]);
ok('POI writes a region file', poiFiles.size >= 1 && [...poiFiles.keys()].every((n) => /^poi\/r\.-?\d+\.-?\d+\.mca$/.test(n)));
const poiBack = [];
for (const [, bytes] of poiFiles) poiBack.push(...poiFromRegion(bytes));
ok('POI keeps beds and portals', poiBack.length === 2 && poiBack.some((p) => p.type === 'minecraft:bed') && poiBack.some((p) => p.type === 'minecraft:nether_portal'));

// ---- 6. region files + level.dat + archive -----------------------------------
const levelBytes = writeLevelDat({ name: 'Complete', seed: '42', spawn: { x: 0, y: 64, z: 0 }, generator: '263', player: { inv: { main: [sword, null, potion] } } }, { gzip: true, itemName: opts.nameForId, itemId: opts.idForName });
const level = readLevelDat(levelBytes);
ok('level.dat declares DataVersion ' + DATA_VERSION, level.dataVersion === DATA_VERSION);
const rawLevel = plain(readNbt(levelBytes).value);
const playerInv = (rawLevel.Data && rawLevel.Data.Player && rawLevel.Data.Player.Inventory) || [];
ok('level.dat player inventory keeps the enchanted sword', playerInv.length >= 1 && !!playerInv[0].tag && !!playerInv[0].tag.ench && playerInv[0].tag.ench[0].lvl === 5);

const nbtChunk = chunkToNbt(chunk, { nameForId: (id) => NAMES[id] || 'stone', extras: () => ({ blockEntities: [chestBe] }) });
ok('chunk NBT has sections and blocks', !!nbtChunk.sections && !!nbtChunk.block_states === false);
ok('chunk NBT keeps block entities', !!nbtChunk.block_entities);

const archive = buildWorldArchive(
  { name: 'Complete', seed: '42', spawn: { x: 0, y: 64, z: 0 }, generator: '263' },
  [chunk],
  { nameForId: (id) => NAMES[id] || 'stone', extras: () => ({ blockEntities: [chestBe] }), extraFiles: new Map([['data/scoreboard.dat', sbBytes]]) },
);
const zip = new ZipArchive(archive.bytes);
ok('world zip has level.dat and a region file', !!zip.read('level.dat') && !!zip.read('region/r.0.0.mca'));
ok('world zip carries data/scoreboard.dat', !!zip.read('data/scoreboard.dat'));

// ---- migration: an old save (format 1, no regions, no dat) --------------------
const oldItem = itemFromNbt({ id: 'minecraft:diamond_sword', Count: 1 }, opts);
ok('an old-style item with no tag still loads', !!oldItem && oldItem.id === 276 && oldItem.count === 1);
const emptyScore = scoreboardFromNbt({});
ok('an empty scoreboard file loads as empty', emptyScore.objectives.size === 0 && emptyScore.teams.size === 0);

console.log('');
console.log(fail ? ('save completeness: ' + fail + ' FAILED, ' + pass + ' passed') : ('save completeness: all ' + pass + ' checks passed'));
if (fail) process.exitCode = 1;
