// A world a real 26.3 client can open: items in the component form, one
// advancement file per player UUID, the vanilla scoreboard fields, every POI
// block, map markers and the locked flag, and a foreign vanilla folder that
// reads back with its scores, maps and progress.
//
// Run: node tests/test-vanilla26.mjs
import {
  Byte, Short, Int, Long, Double, ListTag, TAG, writeNbt, readNbt, plain,
} from '../app/js/world/nbt.js';
import {
  itemToNbt, itemFromNbt, itemComponents, canonItemNbt,
} from '../app/js/world/itemnbt.js';
import {
  scoreboardToNbt, scoreboardFromNbt, advancementsToJson, advancementsFromJson,
  offlineUuid, mapToNbt, mapFromNbt, poiToRegion, poiFromRegion,
  shulkerBoxEntity, shulkerSlotsFromEntity, DATA_VERSION,
} from '../app/js/world/worlddata.js';
import { writeRegions, chunkToNbt, SECTOR, unpackLongs } from '../app/js/world/anvil.js';
import { inflate } from '../app/js/lib/pako.esm.mjs';
import { writeLevelDat, readLevelDat } from '../app/js/world/leveldat.js';
import { buildWorldArchive, readWorldArchive, buildZip } from '../app/js/world/worldzip.js';
import { readRegion } from '../app/js/world/anvil.js';
import { blockStateFor, blockTableSize } from '../app/js/lib/blocktable263.js';
import { LocalServer } from '../app/js/local/server.js';

let pass = 0, fail = 0;
function ok(name, cond, detail = '') {
  if (cond) { pass++; console.log('ok   ' + name); }
  else { fail++; console.log('FAIL ' + name + (detail ? ' — ' + detail : '')); }
}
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

const NAMES = {
  276: 'minecraft:diamond_sword', 373: 'minecraft:potion', 387: 'minecraft:written_book',
  425: 'minecraft:banner', 219: 'minecraft:shulker_box', 401: 'minecraft:firework_rocket',
  298: 'minecraft:leather_helmet', 5: 'minecraft:oak_planks',
};
const IDS = Object.fromEntries(Object.entries(NAMES).map(([id, n]) => [n, Number(id)]));
const opts = { nameForId: (id) => NAMES[id] || null, idForName: (n) => (IDS[n] === undefined ? null : IDS[n]) };

// ---- 1. items: the 26.3 component form --------------------------------------
{
  // Written by hand the way a 26.3 client writes it: id, count, components only.
  const sword = {
    id: 'minecraft:diamond_sword',
    count: new Int(1),
    components: {
      'minecraft:enchantments': { levels: { 'minecraft:sharpness': new Int(5), 'minecraft:unbreaking': new Int(3) } },
      'minecraft:custom_name': '{"text":"Doom","italic":false}',
      'minecraft:lore': ['{"text":"one"}', '{"text":"two"}'],
      'minecraft:damage': new Int(41),
      'minecraft:unbreakable': {},
      'minecraft:attribute_modifiers': { modifiers: [{
        type: 'minecraft:generic.attack_damage', id: 'minecraft:custom', amount: new Double(2.5),
        operation: 'add_value', slot: 'mainhand',
      }] },
    },
  };
  const bytes = writeNbt('', { Items: new ListTag(TAG.COMPOUND, [sword]) });
  const raw = plain(readNbt(bytes).value).Items[0];
  const back = itemFromNbt(raw, opts);
  ok('a 26.3 item with components only is read', !!back && back.id === 276);
  ok('its count is read', back.count === 1);
  ok('its enchantment levels come back with their numeric ids', eq(back.nbt.ench, [{ id: 16, lvl: 5 }, { id: 34, lvl: 3 }]), JSON.stringify(back && back.nbt && back.nbt.ench));
  ok('its custom name comes back', back.nbt.display.Name === '{"text":"Doom","italic":false}');
  ok('its lore comes back', eq(back.nbt.display.Lore, ['{"text":"one"}', '{"text":"two"}']));
  ok('its damage comes back', back.nbt.Damage === 41 && back.damage === 41);
  ok('its unbreakable flag comes back', back.nbt.Unbreakable === 1);
  ok('its attribute modifier comes back', back.nbt.AttributeModifiers && back.nbt.AttributeModifiers[0].Amount === 2.5);

  // Our writer emits both forms from one tag object.
  const written = itemToNbt({ id: 276, count: 1, nbt: { ench: [{ id: 16, lvl: 5 }], display: { Name: '{"text":"Doom"}' } } }, opts);
  ok('our writer writes id, count and components', written.id === 'minecraft:diamond_sword' && written.count.value === 1 && !!written.components);
  ok('components carry minecraft:enchantments', !!written.components['minecraft:enchantments'].levels['minecraft:sharpness']);
  ok('components carry minecraft:custom_name', written.components['minecraft:custom_name'] === '{"text":"Doom"}');
  ok('the older tag form is still written for 1.20.4 readers', !!written.tag && written.tag.ench[0].lvl.value === 5 && written.Count.value === 1);

  // A component we do not model is not dropped.
  const odd = itemFromNbt({
    id: 'minecraft:diamond_sword', count: 1,
    components: { 'minecraft:food': { nutrition: 4 } },
  }, opts);
  ok('an unknown component is kept, not dropped', !!odd.nbt.__components && odd.nbt.__components['minecraft:food'].nutrition === 4);

  // Shulker contents in the container component.
  const shulker = {
    id: 219, count: 1,
    nbt: { BlockEntityTag: { id: 'minecraft:shulker_box', Items: [{ id: 276, count: 1, nbt: { ench: [{ id: 16, lvl: 2 }] } }] } },
  };
  const shulkerNbt = itemToNbt(shulker, opts);
  const cont = shulkerNbt.components['minecraft:container'];
  ok('a shulker writes minecraft:container', Array.isArray(cont) && cont.length === 1);
  ok('the inner item is a 26.3 item', cont[0].item.id === 'minecraft:diamond_sword' && !!cont[0].item.components);
  // read the way a 26.3 client writes it: no legacy tag, only components
  const shulkerOnly = plain(readNbt(writeNbt('', {
    id: shulkerNbt.id, count: shulkerNbt.count, components: shulkerNbt.components,
  })).value);
  const shulkerBack = itemFromNbt(shulkerOnly, opts);
  ok('shulker contents come back through the container component',
    shulkerBack.nbt.BlockEntityTag.Items[0].id === 276 && shulkerBack.nbt.BlockEntityTag.Items[0].nbt.ench[0].lvl === 2,
    JSON.stringify(shulkerBack.nbt.BlockEntityTag));

  // Potion, book, banner and firework in the component form.
  const potion = itemFromNbt(plain(readNbt(writeNbt('', itemToNbt({
    id: 373, count: 1, nbt: { Potion: 'minecraft:strong_healing', CustomPotionEffects: [{ Id: 1, Amplifier: 1, Duration: 200, ShowParticles: 1 }] },
  }, opts))).value), opts);
  ok('potion type and effects survive the component form',
    potion.nbt.Potion === 'minecraft:strong_healing' && potion.nbt.CustomPotionEffects[0].Id === 1, JSON.stringify(potion.nbt));

  const bookNbt = itemToNbt({ id: 387, count: 1, nbt: { title: '{"text":"Log"}', author: 'Buffy', pages: ['{"text":"p1"}'] } }, opts);
  ok('a written book writes minecraft:written_book_content', !!bookNbt.components['minecraft:written_book_content'].pages[0].raw);
  const bookBack = itemFromNbt(plain(readNbt(writeNbt('', bookNbt)).value), opts);
  ok('written book title, author and pages survive', bookBack.nbt.title === '{"text":"Log"}' && bookBack.nbt.author === 'Buffy' && bookBack.nbt.pages[0] === '{"text":"p1"}');

  const bannerNbt = itemToNbt({ id: 425, count: 1, nbt: { BlockEntityTag: { Base: 14, Patterns: [{ Pattern: 'stripe_top', Color: 14 }] } } }, opts);
  ok('a banner writes minecraft:banner_patterns', Array.isArray(bannerNbt.components['minecraft:banner_patterns'].patterns));
  ok('the banner base colour is a name, not a number', bannerNbt.components['minecraft:base_color'] === 'red');

  const fwNbt = itemToNbt({ id: 401, count: 1, nbt: { Fireworks: { Flight: 2, Explosions: [{ Type: 1, Colors: [1, 2], Trail: 1 }] } } }, opts);
  const fw = fwNbt.components['minecraft:fireworks'];
  ok('fireworks write flight and explosions', fw.flight_duration.value === 2 && fw.explosions[0].shape === 'minecraft:large_ball');

  // level.dat keeps the component form too.
  const level = plain(readNbt(writeLevelDat({ name: 'V', seed: '1', player: { inv: { main: [{ id: 276, count: 1, nbt: { ench: [{ id: 16, lvl: 5 }] } }] } } }, { gzip: true, itemName: opts.nameForId, itemId: opts.idForName })).value);
  const inv0 = level.Data.Player.Inventory[0];
  ok('level.dat inventory items carry components', inv0.id === 'minecraft:diamond_sword' && !!inv0.components['minecraft:enchantments']);
}

// ---- 2. advancements: one file per player UUID ------------------------------
{
  const progress = new Map([
    ['minecraft:story/mine_stone', { criteria: { get_stone: 1700000000000 }, done: true }],
    ['minecraft:husbandry/breed_an_animal', { criteria: { breed_a_cow: 1700000000001, breed_two_cows: 1700000000002 }, done: true }],
  ]);
  const json = advancementsToJson(progress, 1700000000000);
  const uuid = offlineUuid('Buffy');
  ok('the advancement file name is a player UUID', /^[0-9a-f]{8}-[0-9a-f]{4}-3[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(uuid), uuid);
  ok('the file is plain JSON, not NBT', typeof json === 'object' && typeof JSON.stringify(json) === 'string');
  const two = json['minecraft:husbandry/breed_an_animal'];
  ok('per-criterion progress is written', Object.keys(two.criteria).length === 2 && two.criteria.breed_two_cows === 1700000000002);
  ok('each player gets their own file name', offlineUuid('Buffy') !== offlineUuid('Alex'));
}

// ---- 3. scoreboard: list slot, collision rule, see-friendly-invisibles ------
{
  const sb = {
    objectives: new Map([['kills', { displayName: 'Kills', type: 'dummy', scores: new Map([['Buffy', 9]]) }]]),
    teams: new Map([['red', {
      displayName: 'Red', prefix: '', suffix: '', color: 12, players: new Set(['Buffy']),
      nameTagVisibility: 'always', friendlyFire: true,
      collisionRule: 'pushOtherTeams', seeFriendlyInvisibles: false,
    }]]),
    list: 'kills', sidebar: 'kills', belowName: null, teamSidebars: Array(16).fill(null),
  };
  const raw = plain(readNbt(writeNbt('', scoreboardToNbt(sb), { gzip: true })).value);
  ok('the player list slot is written as list', raw.DisplaySlots.list === 'kills');
  ok('teams carry CollisionRule', raw.Teams[0].CollisionRule === 'pushOtherTeams');
  ok('teams carry SeeFriendlyInvisibles', raw.Teams[0].SeeFriendlyInvisibles === 0);
  ok('scores are in PlayerScores too', raw.PlayerScores.length === 1 && raw.PlayerScores[0].Objective === 'kills');
  const back = scoreboardFromNbt(raw);
  ok('collision rule and see-friendly-invisibles read back',
    back.teams.get('red').collisionRule === 'pushOtherTeams' && back.teams.get('red').seeFriendlyInvisibles === false);
  ok('the list slot reads back', back.list === 'kills');
}

// ---- 4. POI: workstations, every bed colour, portals, bells, hives, lodestone
{
  const points = [];
  const add = (type, x, y, z) => points.push({ x, y, z, type });
  for (const t of ['minecraft:armorer', 'minecraft:butcher', 'minecraft:cartographer', 'minecraft:fletcher',
    'minecraft:farmer', 'minecraft:fisherman', 'minecraft:librarian', 'minecraft:leatherworker',
    'minecraft:shepherd', 'minecraft:mason', 'minecraft:toolsmith', 'minecraft:weaponsmith',
    'minecraft:cleric', 'minecraft:meeting', 'minecraft:beehive', 'minecraft:bee_nest',
    'minecraft:lodestone', 'minecraft:nether_portal']) add(t, 10, 70, 10);
  for (let c = 0; c < 16; c++) add('minecraft:bed', 20 + c, 64, 20); // every bed colour
  const files = poiToRegion(points);
  const got = [];
  for (const [, bytes] of files) got.push(...poiFromRegion(bytes));
  ok('POI keeps every record', got.length === points.length, got.length + '/' + points.length);
  ok('POI keeps all 19 POI block types', new Set(got.map((p) => p.type)).size === 19, [...new Set(got.map((p) => p.type))].length + ' types');
  ok('every bed colour reads back as a bed', got.filter((p) => p.type === 'minecraft:bed').length === 16);
  ok('the POI region file is a real region file', [...files.values()][0].length % 4096 === 0);
}

// ---- 5. a foreign vanilla world folder --------------------------------------
{
  const colors = new Uint8Array(16384).fill(7);
  const files = new Map();
  files.set('data/scoreboard.dat', writeNbt('', scoreboardToNbt({
    objectives: new Map([['kills', { displayName: 'Kills', type: 'dummy', scores: new Map([['Alex', 4]]) }]]),
    teams: new Map(), list: null, sidebar: 'kills', belowName: null, teamSidebars: Array(16).fill(null),
  }), { gzip: true }));
  files.set('data/map_3.dat', writeNbt('', mapToNbt({
    scale: 1, colors, dimension: 'minecraft:overworld', xCenter: 128, zCenter: -128,
    decorations: [{ id: 'banner-1', type: 20 + 3, x: 128, z: -128, rot: 0 }],
  }), { gzip: true }));
  files.set('advancements/' + offlineUuid('Alex') + '.json', new TextEncoder().encode(JSON.stringify(
    advancementsToJson(new Map([['minecraft:story/root', { criteria: { a: 5 }, done: true }]])),
  )));
  files.set('data/raids.dat', writeNbt('', { DataVersion: new Int(3953), Data: { Raids: [] } }, { gzip: true }));
  const poiFiles = poiToRegion([{ x: 3, y: 64, z: 5, type: 'minecraft:bed' }]);
  for (const [n, b] of poiFiles) files.set(n, b);

  const archive = buildWorldArchive(
    { name: 'Foreign', seed: '7', spawn: { x: 0, y: 64, z: 0 }, generator: '263' },
    [],
    { extraFiles: files },
  );
  const read = readWorldArchive(archive.bytes);
  ok('the foreign folder is read', !!read.levelDat && read.extraFiles.size >= 5, String(read.extraFiles && read.extraFiles.size));

  // Read it back the way the server does.
  const dat = {};
  for (const [n, b] of read.extraFiles) dat[n] = b;
  const sb = scoreboardFromNbt(plain(readNbt(dat['data/scoreboard.dat']).value));
  ok('the foreign scoreboard keeps its score and sidebar', sb.objectives.get('kills').scores.get('Alex') === 4 && sb.sidebar === 'kills');
  const mapRaw = plain(readNbt(dat['data/map_3.dat']).value);
  const map = mapFromNbt(mapRaw);
  ok('the foreign map keeps its centre, colours and markers', map.xCenter === 128 && map.colors[100] === 7 && map.decorations.length === 1);
  const advPath = Object.keys(dat).find((n) => n.startsWith('advancements/'));
  const adv = advancementsFromJson(JSON.parse(new TextDecoder().decode(dat[advPath])));
  ok('the foreign advancement file keeps its progress', adv.get('minecraft:story/root').done === true && adv.get('minecraft:story/root').criteria.a === 5);
  ok('a foreign data/raids.dat is carried through', !!dat['data/raids.dat']);
  const poiName = Object.keys(dat).find((n) => n.startsWith('poi/'));
  const poi = poiFromRegion(dat[poiName]);
  ok('the foreign poi/ file reads back', poi.length === 1 && poi[0].type === 'minecraft:bed');

  // poi/ must not be read as a chunk region.
  ok('poi/ files are not treated as chunk regions', read.regions.size === 0);
}

// ---- 6. maps: markers and the locked flag ----------------------------------
{
  const colors = new Uint8Array(16384);
  const bytes = writeNbt('', mapToNbt({
    scale: 0, colors, dimension: 'minecraft:overworld', xCenter: 64, zCenter: 64, locked: true,
    decorations: [{ id: 'frame-1', type: 'frame', x: 70, z: 64, rot: 0 }],
  }), { gzip: true });
  const raw = plain(readNbt(bytes).value);
  ok('a locked map writes locked = 1', raw.Data.locked === 1);
  ok('the marker is an item frame with a frame icon', raw.Data.Decorations[0].type === 1 && raw.Data.Decorations[0].id === 'frame-1');
  const back = mapFromNbt(raw);
  ok('locked and the marker read back', back.locked === true && back.decorations[0].x === 70);
}

// ---- migration: old saves still load ---------------------------------------
{
  const oldItem = itemFromNbt({ id: 'minecraft:diamond_sword', Count: new Byte(1), tag: { ench: [{ id: new Short(16), lvl: new Short(5) }] } }, opts);
  ok('a 1.20.4 tag item still loads', !!oldItem && oldItem.nbt.ench[0].lvl === 5);
  const oldScore = scoreboardFromNbt({ Objectives: [{ Name: 'x', CriteriaName: 'dummy', Scores: [{ Name: 'p', Score: 3 }] }], DisplaySlots: { slot_0: 'x' } });
  ok('an old scoreboard file with slot_0 still loads', oldScore.list === 'x' && oldScore.objectives.get('x').scores.get('p') === 3);
  ok('a tag object with no components still writes components', !!itemComponents({ ench: [{ id: 16, lvl: 5 }] })['minecraft:enchantments']);
  const level = readLevelDat(writeLevelDat({ name: 'Old', seed: '1' }, { gzip: true }));
  ok('level.dat still reads back', level.name === 'Old' && level.seed === '1');
}

// ---- 7. the real 26.3 DataVersion -----------------------------------------
{
  ok('DATA_VERSION is the 26.3 world version 5023', DATA_VERSION === 5023, String(DATA_VERSION));
  const level = plain(readNbt(writeLevelDat({ name: 'V', seed: '1' }, { gzip: true })).value).Data;
  ok('level.dat declares 5023', level.DataVersion === 5023 && level.Version.Id === 5023);
  const sb = plain(readNbt(writeNbt('', scoreboardToNbt({ objectives: new Map(), teams: new Map() }), { gzip: true })).value);
  ok('scoreboard.dat declares 5023', sb.DataVersion === 5023);
  const map = plain(readNbt(writeNbt('', mapToNbt({ scale: 0 }), { gzip: true })).value);
  ok('map files declare 5023', map.DataVersion === 5023);
  const poiFiles = poiToRegion([{ x: 1, y: 2, z: 3, type: 'minecraft:bed' }]);
  const poiBytes = [...poiFiles.values()][0];
  const dv = new DataView(poiBytes.buffer, poiBytes.byteOffset);
  const start = (dv.getUint32(0) >>> 8) * SECTOR;
  const len = dv.getUint32(start);
  const poiChunk = plain(readNbt(inflate(poiBytes.subarray(start + 5, start + 4 + len))).value);
  ok('POI chunks declare 5023', poiChunk.DataVersion === 5023, String(poiChunk.DataVersion));
  const sec0 = new Uint16Array(4096);
  sec0[0] = 54 << 4;
  const sections = new Array(24).fill(null);
  sections[0] = sec0;
  const chunkIn = { cx: 0, cz: 0, dim: 0, sections, biomes: new Uint8Array(256) };
  const chunkNbt = plain(chunkToNbt(chunkIn, { nameForId: () => 'stone' }));
  ok('chunk NBT declares 5023', chunkNbt.DataVersion === 5023, String(chunkNbt.DataVersion));
  const regionBytes = writeRegions([chunkIn], { nameForId: () => 'stone' }).get('region/r.0.0.mca');
  ok('the region file is written', !!regionBytes && regionBytes.length % SECTOR === 0);
  // a 3953 file we wrote before still reads
  const oldBytes = writeNbt('', { Data: {
    DataVersion: new Int(3953), LevelName: 'Old save', RandomSeed: new Long(5n),
    SpawnX: new Int(0), SpawnY: new Int(64), SpawnZ: new Int(0),
    Player: { Pos: [new Double(1), new Double(64), new Double(2)] },
  } }, { gzip: true });
  const readBack = readLevelDat(oldBytes);
  ok('a 3953 level.dat still loads', readBack.name === 'Old save' && readBack.seed === '5', JSON.stringify({ n: readBack.name, s: readBack.seed }));
  const oldScore = scoreboardFromNbt({ DataVersion: 3953, Objectives: [{ Name: 'x', CriteriaName: 'dummy', Scores: [{ Name: 'p', Score: 2 }] }], DisplaySlots: { slot_0: 'x' } });
  ok('a 3953 scoreboard still loads', oldScore.list === 'x' && oldScore.objectives.get('x').scores.get('p') === 2);
}

// ---- 8. a placed shulker box ----------------------------------------------
{
  const gems = new Array(27).fill(null);
  gems[0] = { id: 276, count: 1, damage: 3, nbt: { ench: [{ id: 16, lvl: 5 }], display: { Name: '{"text":"Boxed"}' } } };
  gems[26] = { id: 264, count: 12, damage: 0, nbt: null };
  const be = shulkerBoxEntity(4, 70, 9, gems, { color: 12, ...opts });
  ok('a placed shulker writes a minecraft:shulker_box block entity', be.id === 'minecraft:shulker_box');
  ok('the shulker keeps its colour', be.Color.value === 12);
  ok('the shulker keeps its contents', be.Items.value.length === 2);

  const sec = new Uint16Array(4096);
  sec[(((((70 + 64) & 15) << 8)) | (9 << 4) | 4)] = (219 << 4) | 12; // shulker, colour 12
  const sections = new Array(24).fill(null);
  sections[(70 + 64) >> 4] = sec;
  const chunk = { cx: 0, cz: 0, dim: 0, sections, biomes: new Uint8Array(256).fill(1) };
  const region = writeRegions([chunk], { nameForId: () => 'stone', extras: () => ({ blockEntities: [be] }) }).get('region/r.0.0.mca');
  const back = readRegion(region, 0)[0];
  ok('the shulker block entity survives the region file', (back.blockEntities || []).length === 1);
  const state = back.sections[(70 + 64) >> 4][((((70 + 64) & 15) << 8)) | (9 << 4) | 4];
  ok('the same coloured block comes back', (state >> 4) === 219 && (state & 15) === 12, String(state));
  const slots = shulkerSlotsFromEntity(back.blockEntities[0], opts);
  ok('the shulker contents come back in their slots', slots.length === 27 && slots[0] && slots[0].id === 276 && slots[26].count === 12);
  ok('the boxed sword keeps its enchantment and name', slots[0].nbt.ench[0].lvl === 5 && slots[0].nbt.display.Name === '{"text":"Boxed"}');
  ok('empty slots stay empty', slots.filter((s) => !s).length === 25);
}

// ---- 9. team sidebars by colour -------------------------------------------
{
  const teamSidebars = Array(16).fill(null);
  teamSidebars[0] = 'kills'; // black
  teamSidebars[3] = 'deaths'; // dark_aqua
  const raw = plain(readNbt(writeNbt('', scoreboardToNbt({
    objectives: new Map([
      ['kills', { displayName: 'Kills', type: 'dummy', scores: new Map() }],
      ['deaths', { displayName: 'Deaths', type: 'dummy', scores: new Map() }],
    ]),
    teams: new Map(), list: null, sidebar: null, belowName: null, teamSidebars,
  }), { gzip: true })).value);
  ok('team sidebar slot 1 is written as slot_1', raw.DisplaySlots.slot_1 === 'kills');
  ok('team sidebar slot 1 is also written as sidebar.team.black', raw.DisplaySlots['sidebar.team.black'] === 'kills');
  ok('team sidebar slot 4 is also written as sidebar.team.dark_aqua', raw.DisplaySlots['sidebar.team.dark_aqua'] === 'deaths');
  const back = scoreboardFromNbt(raw);
  ok('both names read back into the team sidebar slots', back.teamSidebars[0] === 'kills' && back.teamSidebars[3] === 'deaths');
  // a file that only carries the newer names still reads
  const newer = scoreboardFromNbt({ DisplaySlots: { 'sidebar.team.red': 'goals', 'sidebar.team.white': 'wins' } });
  ok('a file with only sidebar.team.* names still reads', newer.teamSidebars[12] === 'goals' && newer.teamSidebars[15] === 'wins', JSON.stringify(newer.teamSidebars));
}

// ---- 10. chunk sections in vanilla 26.3 form -------------------------------
{
  const names = { 85: 'fence', 53: 'oak_stairs', 44: 'stone_slab', 219: 'shulker_box', 1: 'stone' };
  const nameForId = (id) => names[id] || 'stone';
  const sec = new Uint16Array(4096);
  const put = (x, y, z, st) => { sec[(((y + 64) & 15) << 8) | (z << 4) | x] = st; };
  put(0, 70, 0, (1 << 4));           // stone floor
  put(1, 70, 0, (85 << 4) | 3);      // fence, connected north + east
  put(2, 70, 0, (53 << 4) | 6);      // stairs, top half, facing south
  put(3, 70, 0, (44 << 4));          // slab, bottom
  put(4, 70, 0, (219 << 4) | 12);    // shulker, colour 12 (brown)
  const secIndex = (70 + 64) >> 4; // engine section index for y = 70
  const sections = new Array(24).fill(null);
  sections[secIndex] = sec;
  const biomes = new Uint8Array(256).fill(1);
  const chunk = { cx: 0, cz: 0, dim: 0, sections, biomes };
  const nbt = plain(chunkToNbt(chunk, { nameForId }));
  const y14 = nbt.sections.find((s) => s.Y === secIndex - 4);
  const pal = y14.block_states.palette;
  const byName = (n) => pal.find((p) => p.Name === 'minecraft:' + n);
  const fence = byName('oak_fence');
  ok('a fence is written as minecraft:oak_fence', !!fence, JSON.stringify(pal.map((p) => p.Name)));
  ok('the fence carries all five vanilla properties', fence && fence.Properties
    && fence.Properties.north === 'true' && fence.Properties.east === 'true'
    && fence.Properties.south === 'false' && fence.Properties.waterlogged === 'false',
    JSON.stringify(fence && fence.Properties));
  const stairs = byName('oak_stairs');
  ok('stairs carry facing/half/shape/waterlogged', stairs && stairs.Properties.facing === 'south'
    && stairs.Properties.half === 'top' && stairs.Properties.shape === 'straight'
    && stairs.Properties.waterlogged === 'false', JSON.stringify(stairs && stairs.Properties));
  const slab = byName('stone_slab');
  ok('a slab carries type and waterlogged', slab && slab.Properties.type === 'bottom'
    && slab.Properties.waterlogged === 'false', JSON.stringify(slab && slab.Properties));
  const shulker = byName('brown_shulker_box');
  ok('a coloured shulker box has its own 26.3 id', !!shulker, JSON.stringify(pal.map((p) => p.Name)));
  ok('the old meta-colour shulker name is gone from the file', !byName('shulker_box'));
  const bits = Math.max(4, Math.ceil(Math.log2(Math.max(2, pal.length))));
  ok('section data is packed with at least 4 bits per entry', bits >= 4 && y14.block_states.data.length === Math.ceil(4096 / Math.floor(64 / bits)),
    bits + ' bits, ' + y14.block_states.data.length + ' longs');
  const vals = unpackLongs(y14.block_states.data.map((v) => BigInt(v)), bits, 4096);
  const at = (x, y, z) => vals[(((y + 64) & 15) << 8) | (z << 4) | x];
  ok('the packed data points every cell at its palette entry',
    pal[at(1, 70, 0)].Name === 'minecraft:oak_fence'
    && pal[at(2, 70, 0)].Name === 'minecraft:oak_stairs'
    && pal[at(3, 70, 0)].Name === 'minecraft:stone_slab'
    && pal[at(4, 70, 0)].Name === 'minecraft:brown_shulker_box');
  ok('sections carry a biomes palette', y14.biomes && y14.biomes.palette.length === 1
    && y14.biomes.palette[0].Name === 'minecraft:plains', JSON.stringify(y14.biomes));
  ok('the chunk is minecraft:full', nbt.Status === 'minecraft:full', String(nbt.Status));
  const hm = nbt.Heightmaps;
  ok('the chunk has WORLD_SURFACE, MOTION_BLOCKING and OCEAN_FLOOR heightmaps',
    !!hm.WORLD_SURFACE && !!hm.MOTION_BLOCKING && !!hm.OCEAN_FLOOR, JSON.stringify(Object.keys(hm || {})));
  const surface = unpackLongs(hm.WORLD_SURFACE.map((v) => BigInt(v)), 9, 256);
  ok('WORLD_SURFACE reads 71 over the built column', surface[0] === 71, String(surface[0]));
  ok('a heightmap is 37 longs of 9 bits for 256 columns', hm.WORLD_SURFACE.length === 37, String(hm.WORLD_SURFACE.length));
  // our own reader still gives the engine states back
  const region = writeRegions([chunk], { nameForId }).get('region/r.0.0.mca');
  const back = readRegion(region, 0)[0];
  const bsec = back.sections[secIndex];
  const bat = (x) => bsec[(((70 + 64) & 15) << 8) | x];
  ok('our reader gets the same engine states back',
    (bat(1) >> 4) === 85 && (bat(1) & 15) === 3 && (bat(2) >> 4) === 53 && (bat(2) & 15) === 6
    && (bat(3) >> 4) === 44 && (bat(4) >> 4) === 219 && (bat(4) & 15) === 12,
    [bat(1), bat(2), bat(3), bat(4)].join(','));
  ok('the 256 column biomes come back', back.biomes[0] === 1 && back.biomes[255] === 1);
}

// ---- 11. block entities in every dimension --------------------------------
{
  const gems = new Array(27).fill(null);
  gems[3] = { id: 264, count: 5, damage: 0, nbt: null };
  const be = shulkerBoxEntity(1, 70, 1, gems, { color: 10, ...opts });
  const sec = new Uint16Array(4096);
  sec[(((70 + 64) & 15) << 8) | (1 << 4) | 1] = (219 << 4) | 10;
  const sections = new Array(24).fill(null);
  sections[(70 + 64) >> 4] = sec;
  const chunk = { cx: 0, cz: 0, dim: -1, sections, biomes: new Uint8Array(256).fill(8) };
  const files = writeRegions([chunk], { nameForId: () => 'shulker_box', extras: () => ({ blockEntities: [be] }) });
  ok('a Nether chunk goes to DIM-1/region/', files.has('DIM-1/region/r.0.0.mca'), JSON.stringify([...files.keys()]));
  const back = readRegion(files.get('DIM-1/region/r.0.0.mca'), -1)[0];
  ok('a Nether chunk keeps its block entity', (back.blockEntities || []).length === 1);
  ok('the Nether chunk remembers its dimension', back.dim === -1);
  const slots = shulkerSlotsFromEntity(back.blockEntities[0], opts);
  ok('the Nether shulker keeps its contents', slots[3] && slots[3].count === 5);
}

// ---- 12. real states: waterlogging, shapes, undyed box, heightmap flags -----
{
  const names = { 44: 'stone_slab', 53: 'oak_stairs', 85: 'fence', 219: 'shulker_box', 342: 'undyed_shulker_box' };
  const nameForId = (id) => names[id] || 'stone';
  const sec = new Uint16Array(4096);
  const put = (x, y, z, st) => { sec[(((y + 64) & 15) << 8) | (z << 4) | x] = st; };
  put(0, 70, 0, (44 << 4));
  put(1, 70, 0, (53 << 4) | 2);
  put(2, 70, 0, (85 << 4) | 3);
  put(3, 70, 0, (342 << 4));
  const secIndex = (70 + 64) >> 4;
  const sections = new Array(24).fill(null);
  sections[secIndex] = sec;
  const props = new Map();
  const cell = (x) => secIndex * 4096 + ((((70 + 64) & 15) << 8) | x);
  props.set(cell(0), { waterlogged: true });
  props.set(cell(1), { shape: 'inner_left' });
  props.set(cell(2), { waterlogged: true, north: true, east: true });
  const chunk = { cx: 0, cz: 0, dim: 0, sections, biomes: new Uint8Array(256).fill(1) };
  const region = writeRegions([chunk], { nameForId, extras: () => ({ props }) }).get('region/r.0.0.mca');
  const back = readRegion(region, 0)[0];
  const nbt = plain(chunkToNbt(chunk, { nameForId, extras: () => ({ props }) }));
  const pal = nbt.sections.find((s) => s.Y === secIndex - 4).block_states.palette;
  const slabP = pal.find((p) => p.Name === 'minecraft:stone_slab');
  const stairP = pal.find((p) => p.Name === 'minecraft:oak_stairs');
  const fenceP = pal.find((p) => p.Name === 'minecraft:oak_fence');
  const boxP = pal.find((p) => p.Name === 'minecraft:shulker_box');
  ok('a waterlogged slab saves waterlogged:true', slabP && slabP.Properties.waterlogged === 'true', JSON.stringify(slabP && slabP.Properties));
  ok('a stair saves its real shape', stairP && stairP.Properties.shape === 'inner_left', JSON.stringify(stairP && stairP.Properties));
  ok('a waterlogged fence saves waterlogged and its connections', fenceP && fenceP.Properties.waterlogged === 'true' && fenceP.Properties.north === 'true', JSON.stringify(fenceP && fenceP.Properties));
  ok('the undyed shulker box saves as minecraft:shulker_box', !!boxP, JSON.stringify(pal.map((p) => p.Name)));
  ok('the 16 colours still save as colour names', blockStateFor(219, 12).name === 'minecraft:brown_shulker_box');
  const rp = (back.props || new Map()).get(cell(0));
  const rs = (back.props || new Map()).get(cell(1));
  ok('waterlogging reads back from the file', rp && rp.waterlogged === true, JSON.stringify(rp));
  ok('the stair shape reads back from the file', rs && rs.shape === 'inner_left', JSON.stringify(rs));

  // heightmaps use real per-state flags: motion blocking and fluid
  const flags = { 18: { motion: true, fluid: false }, 9: { motion: true, fluid: true }, 171: { motion: false, fluid: false }, 85: { motion: true, fluid: false }, 1: { motion: true, fluid: false } };
  const ch2 = { cx: 0, cz: 0, dim: 0, sections: new Array(24).fill(null), biomes: new Uint8Array(256).fill(1) };
  const putc = (y, id) => {
    const si = (y + 64) >> 4;
    if (!ch2.sections[si]) ch2.sections[si] = new Uint16Array(4096);
    ch2.sections[si][(((y + 64) & 15) << 8)] = (id << 4);
  };
  putc(60, 1); putc(68, 18); putc(70, 171); putc(71, 85); putc(73, 9);
  const h2 = plain(chunkToNbt(ch2, { nameForId: () => 'stone', blockFlags: (id) => flags[id] || { motion: true, fluid: false } })).Heightmaps;
  const ws = unpackLongs(h2.WORLD_SURFACE.map((v) => BigInt(v)), 9, 256);
  const mb = unpackLongs(h2.MOTION_BLOCKING.map((v) => BigInt(v)), 9, 256);
  const of = unpackLongs(h2.OCEAN_FLOOR.map((v) => BigInt(v)), 9, 256);
  ok('WORLD_SURFACE tops the water column at 74', ws[0] === 74, String(ws[0]));
  ok('MOTION_BLOCKING is 74 (water blocks motion)', mb[0] === 74, String(mb[0]));
  ok('OCEAN_FLOOR stops at the fence, under the carpet and water (72)', of[0] === 72, String(of[0]));
}

// ---- 13. a container in another dimension ----------------------------------
{
  const fake = Object.create(LocalServer.prototype);
  fake.dim = 0;
  fake.dimState = { '-1': {} };
  fake.chunkExtras = LocalServer.prototype.chunkExtras;
  fake.chunkExtrasNow = LocalServer.prototype.chunkExtrasNow;
  fake.containerState = LocalServer.prototype.containerState;
  fake.getBlock = () => 0;
  fake.itemTag = () => null;
  const st = fake.containerState(-1);
  st.chestLoot.set('1,70,1', new Array(27).fill(null));
  const out = fake.chunkExtras({ cx: 0, cz: 0, dim: -1, sections: [], biomes: new Uint8Array(256) });
  ok('a Nether chest is written in its own dimension', out.blockEntities.some((b) => b.id === 'minecraft:chest'), JSON.stringify(out.blockEntities.map((b) => b.id)));
  const endOut = fake.chunkExtras({ cx: 0, cz: 0, dim: 1, sections: [], biomes: new Uint8Array(256) });
  ok('the overworld maps do not leak into the End', endOut.blockEntities.length === 0, String(endOut.blockEntities.length));
}

// ---- 14. one chunk store per dimension, and a save that walks all three -----
{
  const mkChunk = (dim, cx, cz) => ({ sections: new Array(24).fill(null), biomes: new Uint8Array(256).fill(1), x: cx, z: cz, d: dim, structures: { starts: {}, References: {} } });
  const fake = Object.create(LocalServer.prototype);
  fake.dim = 0;
  fake.tickN = 1;
  fake.fastKeys = new Set();
  fake.edits = new Map();
  fake.dirtyChunks = new Set();
  fake.evictedChunks = new Map();
  fake.dimChunks = new Map();
  fake.chunks = new Map();
  fake.storeChunk = LocalServer.prototype.storeChunk;
  fake.chunkMapFor = LocalServer.prototype.chunkMapFor;
  fake.chunkRecord = LocalServer.prototype.chunkRecord;
  fake.saveChunks = LocalServer.prototype.saveChunks;
  fake.allChunks = LocalServer.prototype.allChunks;
  // an overworld chunk in the live store, a Nether chunk in its own store
  fake.storeChunk(0, 0, 0, { sections: new Array(24).fill(null), biomes: new Uint8Array(256).fill(1) });
  fake.dirtyChunks.add('0:0,0'); // an edit (a chest) marks the live chunk dirty
  fake.storeChunk(0, 0, -1, { sections: new Array(24).fill(null), biomes: new Uint8Array(256).fill(8) });
  ok('the overworld chunk is in the live store', fake.chunks.has('0:0,0'), [...fake.chunks.keys()].join(','));
  ok('the Nether chunk is in the Nether store, not the live one', fake.dimChunks.get(-1).has('-1:0,0') && !fake.chunks.has('-1:0,0'), [...(fake.dimChunks.get(-1) || new Map()).keys()].join(','));
  // an End chunk goes to its own store too
  fake.storeChunk(0, 0, 1, { sections: new Array(24).fill(null), biomes: new Uint8Array(256).fill(9) });
  ok('the End has its own store', fake.dimChunks.get(1).has('1:0,0'));
  const recs = fake.saveChunks();
  ok('a save collects chunks from all three dimensions', recs.length === 3 && new Set(recs.map((r) => r.dim)).size === 3, JSON.stringify(recs.map((r) => r.dim)));
  const files = writeRegions(recs, { nameForId: () => 'stone' });
  const names = [...files.keys()].sort();
  ok('the Nether chunk lands in DIM-1/region/', names.includes('DIM-1/region/r.0.0.mca'), names.join(','));
  ok('the End chunk lands in DIM1/region/', names.includes('DIM1/region/r.0.0.mca'), names.join(','));
  ok('the overworld keeps region/', names.includes('region/r.0.0.mca'));
  ok('no region file is written twice', new Set(names).size === names.length);
  // reading it back puts each chunk into its own store again
  const again = Object.create(LocalServer.prototype);
  Object.assign(again, { dim: 0, tickN: 1, fastKeys: new Set(), edits: new Map(), dirtyChunks: new Set(), evictedChunks: new Map(), dimChunks: new Map(), chunks: new Map() });
  again.storeChunk = LocalServer.prototype.storeChunk;
  again.chunkMapFor = LocalServer.prototype.chunkMapFor;
  for (const name of names) {
    const dim = name.startsWith('DIM-1/') ? -1 : name.startsWith('DIM1/') ? 1 : 0;
    for (const c of readRegion(files.get(name), dim)) again.storeChunk(c.cx, c.cz, dim, { sections: c.sections, biomes: c.biomes });
  }
  ok('a reload puts the overworld chunk in the live store', again.chunks.has('0:0,0'));
  ok('a reload puts the Nether chunk in the Nether store', again.dimChunks.get(-1).has('-1:0,0'));
  ok('a reload puts the End chunk in the End store', again.dimChunks.get(1).has('1:0,0'));
  ok('nothing leaks between the stores', !again.chunks.has('-1:0,0') && !again.chunks.has('1:0,0'));
  // a dimension with no chunks writes nothing
  const empty = Object.create(LocalServer.prototype);
  Object.assign(empty, { dim: 0, tickN: 1, fastKeys: new Set(), edits: new Map(), dirtyChunks: new Set(), evictedChunks: new Map(), dimChunks: new Map(), chunks: new Map() });
  empty.saveChunks = LocalServer.prototype.saveChunks;
  empty.chunkRecord = LocalServer.prototype.chunkRecord;
  ok('a world with no chunks writes no region file', writeRegions(empty.saveChunks(), { nameForId: () => 'stone' }).size === 0);
}

// ---- 15. dim may only change through the dimension switch -------------------
{
  const g = {};
  LocalServer.prototype.installDimGuard.call(g);
  let threw = false;
  try { g.dim = -1; } catch { threw = true; }
  ok('setting server.dim by hand throws', threw && g.dim === 0, String(g.dim));
  g._dimSwitch = true; g.dim = -1; g._dimSwitch = false;
  ok('the dimension switch may set dim', g.dim === -1, String(g.dim));
  // a packed dimension state owns copies, so two dimensions can never share a
  // chest map (that leak put the Nether chest in the overworld file)
  const live = new Map([['5,63,5', ['diamond']]]);
  const st = { chestLoot: live, furnaces: new Map(), hoppers: new Map() };
  LocalServer.prototype.packContainerMaps.call({}, st);
  ok('packing a dimension copies its chest map', st.chestLoot !== live && st.chestLoot.get('5,63,5')[0] === 'diamond');
  live.set('9,9,9', ['coal']);
  ok('a later live change does not reach the packed copy', !st.chestLoot.has('9,9,9'));
}

console.log('');
console.log(fail ? ('vanilla 26.3 world: ' + fail + ' FAILED, ' + pass + ' passed') : ('vanilla 26.3 world: all ' + pass + ' checks passed'));
if (fail) process.exitCode = 1;
