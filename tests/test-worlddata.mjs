// Scoreboard, advancements, maps and POI region files: write, read, compare.
// Run: node tests/test-worlddata.mjs
import {
  Byte, Int, ByteArray, writeNbt, readNbt, plain,
} from '../app/js/world/nbt.js';
import {
  DATA_VERSION, MAP_COLORS,
  scoreboardToNbt, scoreboardFromNbt,
  advancementsToJson, advancementsFromJson, offlineUuid,
  mapToNbt, mapFromNbt,
  poiToRegion, poiFromRegion,
} from '../app/js/world/worlddata.js';

let fails = 0;
const ok = (c, m) => { if (c) console.log('ok   ' + m); else { console.error('FAIL ' + m); fails++; } };
const eq = (a, b, m) => ok(a === b, m + ' (got ' + String(a) + ', want ' + String(b) + ')');

// Structural compare that understands Maps, Sets and typed arrays.
function same(a, b, path = '') {
  if (a instanceof Map) {
    if (!(b instanceof Map) || a.size !== b.size) return path + ' (Map size)';
    for (const [k, v] of a) {
      if (!b.has(k)) return path + '.' + k + ' (missing key)';
      const r = same(v, b.get(k), path + '.' + k);
      if (r) return r;
    }
    return null;
  }
  if (a instanceof Set) {
    if (!(b instanceof Set) || a.size !== b.size) return path + ' (Set size)';
    for (const v of a) if (!b.has(v)) return path + '.' + v + ' (missing value)';
    return null;
  }
  if (a && ArrayBuffer.isView(a)) {
    if (!b || !ArrayBuffer.isView(b) || a.length !== b.length) return path + ' (array length)';
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return path + '[' + i + '] (' + a[i] + ' vs ' + b[i] + ')';
    return null;
  }
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return path + ' (array length)';
    for (let i = 0; i < a.length; i++) {
      const r = same(a[i], b[i], path + '[' + i + ']');
      if (r) return r;
    }
    return null;
  }
  if (a && typeof a === 'object') {
    if (!b || typeof b !== 'object') return path + ' (not an object)';
    const ka = Object.keys(a), kb = Object.keys(b);
    if (ka.length !== kb.length) return path + ' (keys ' + ka.join(',') + ' vs ' + kb.join(',') + ')';
    for (const k of ka) {
      if (!(k in b)) return path + '.' + k + ' (missing)';
      const r = same(a[k], b[k], path + '.' + k);
      if (r) return r;
    }
    return null;
  }
  return a === b ? null : path + ' (' + String(a) + ' vs ' + String(b) + ')';
}

// ---- 1. scoreboard ---------------------------------------------------------
{
  const sb = {
    objectives: new Map([
      ['kills', { displayName: 'Kills', type: 'dummy', scores: new Map([['Alice', 12], ['Bob', 3], ['Carol', 0]]) }],
      ['deaths', { displayName: 'Deaths', type: 'dummy', scores: new Map([['Alice', 2], ['Bob', 5], ['Carol', 1]]) }],
      ['health', { displayName: 'Health', type: 'health', scores: new Map([['Alice', 20], ['Bob', 7], ['Carol', 20]]) }],
    ]),
    teams: new Map([
      ['red', { displayName: 'Red Team', prefix: '[R] ', suffix: '', color: 12, players: new Set(['Alice', 'Bob']), nameTagVisibility: 'always', friendlyFire: true, collisionRule: 'always', seeFriendlyInvisibles: true }],
      ['blue', { displayName: 'Blue Team', prefix: '[B] ', suffix: '', color: 11, players: new Set(['Carol']), nameTagVisibility: 'hideForOtherTeams', friendlyFire: false, collisionRule: 'never', seeFriendlyInvisibles: false }],
    ]),
    playerTeam: new Map([['Alice', 'red'], ['Bob', 'red'], ['Carol', 'blue']]),
    list: 'kills',
    sidebar: 'deaths',
    belowName: 'health',
    teamSidebars: (() => { const a = Array(16).fill(null); a[3] = 'kills'; return a; })(),
  };
  const bytes = writeNbt('', scoreboardToNbt(sb), { gzip: true });
  ok(bytes[0] === 0x1f && bytes[1] === 0x8b, 'scoreboard.dat is gzip compressed like vanilla');
  const raw = plain(readNbt(bytes).value);
  eq(raw.DataVersion, DATA_VERSION, 'scoreboard DataVersion is the 26.3 version (5023)');
  eq(raw.Objectives.length, 3, 'scoreboard file carries all 3 objectives');
  eq(raw.Objectives[0].CriteriaName, 'dummy', 'objective keeps its criteria');
  eq(raw.Objectives[0].DisplayName, '{"text":"Kills"}', 'objective display name is a JSON chat component');
  eq(raw.Objectives[0].Scores.length, 3, 'objective carries 3 scores');
  eq(raw.DisplaySlots.sidebar, 'deaths', 'sidebar display slot is written');
  eq(raw.DisplaySlots.list, 'kills', 'player list display slot is written as `list` (the 26.3 name)');
  eq(raw.DisplaySlots.slot_0, 'kills', 'the older `slot_0` name is written too');
  eq(raw.DisplaySlots.belowName, 'health', 'below-name display slot is written');
  eq(raw.DisplaySlots.slot_4, 'kills', 'team sidebar slot 3 is written as slot_4');
  eq(raw.Teams.length, 2, 'both teams are written');
  eq(raw.Teams[0].Color, 12, 'team colour red is written as colour id 12');
  eq(raw.Teams[0].Players.length, 2, 'team keeps its 2 players');
  eq(raw.Teams[1].FriendlyFire, 0, 'team friendly fire false is written as 0');
  eq(raw.Teams[1].CollisionRule, 'never', 'team collision rule is written');
  eq(raw.Teams[1].SeeFriendlyInvisibles, 0, 'team see-friendly-invisibles flag is written');
  eq(raw.PlayerScores.length, 9, 'every score is also in the top-level PlayerScores list');
  const ps = raw.PlayerScores.find((s) => s.Name === 'Alice' && s.Objective === 'kills');
  eq(ps && ps.Score, 12, 'PlayerScores entries name the holder and the objective');
  const back = scoreboardFromNbt(raw);
  const diff = same(sb, back);
  ok(!diff, 'scoreboard round trip keeps objectives, scores, teams and display slots' + (diff ? ' — ' + diff : ''));
}

// ---- 2. advancements -------------------------------------------------------
{
  const unlocked = new Set(['minecraft:story/mine_stone', 'minecraft:story/smelt_iron', 'minecraft:nether/root']);
  const json = advancementsToJson(unlocked, 1700000000000);
  const adv = json['minecraft:story/mine_stone'];
  ok(!!adv, 'advancement file maps id -> entry at the top level (the 1.20.2+ shape)');
  eq(adv.done, true, 'advancement entry marks done');
  eq(adv.criteria.done, 1700000000000, 'advancement entry keeps a criteria timestamp');
  const back = advancementsFromJson(JSON.parse(JSON.stringify(json)));
  eq([...back.keys()].sort().join(','), [...unlocked].sort().join(','), 'advancement round trip keeps every unlocked id');
  eq(back.get('minecraft:nether/root').done, true, 'advancement round trip keeps done');

  // per-criterion progress: two criteria on one advancement, one unfinished
  const progress = new Map([
    ['minecraft:husbandry/breed_an_animal', { criteria: { breed_two_cows: 1700000000001, breed_a_cow: 1700000000002 }, done: true }],
    ['minecraft:story/mine_diamond', { criteria: { get_diamond: 1700000000003 }, done: false }],
  ]);
  const json2 = advancementsToJson(progress, 1700000000000);
  const two = json2['minecraft:husbandry/breed_an_animal'];
  eq(Object.keys(two.criteria).length, 2, 'an advancement keeps both of its criteria');
  eq(two.criteria.breed_two_cows, 1700000000001, 'each criterion keeps its own timestamp');
  ok(!('done' in json2['minecraft:story/mine_diamond']), 'a partly done advancement has criteria but no done flag');
  const back2 = advancementsFromJson(json2);
  eq(back2.get('minecraft:husbandry/breed_an_animal').criteria.breed_a_cow, 1700000000002, 'criteria survive the read');
  eq(back2.get('minecraft:story/mine_diamond').done, false, 'partial progress reads back as not done');

  // an older file with the Data wrapper still reads
  const foreign = advancementsFromJson({ Data: { advancements: {
    'minecraft:story/root': { criteria: { a: 1, b: 2 }, done: true },
    'minecraft:story/iron_tools': { criteria: {}, done: false },
  } } });
  eq([...foreign.keys()].join(','), 'minecraft:story/root', 'the old Data-wrapped file still reads');

  // the file name is the player's offline UUID
  ok(/^[0-9a-f]{8}-[0-9a-f]{4}-3[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(offlineUuid('Buffy')), 'offlineUuid gives a version 3 UUID');
  eq(offlineUuid('Buffy'), offlineUuid('Buffy'), 'offlineUuid is stable for one name');
  ok(offlineUuid('Buffy') !== offlineUuid('Alex'), 'offlineUuid differs per name');
}

// ---- 3. maps ---------------------------------------------------------------
{
  const colors = new Uint8Array(MAP_COLORS);
  for (let i = 0; i < colors.length; i++) colors[i] = (i * 7 + 13) & 0xff;
  const map = {
    scale: 2, colors, dimension: 'minecraft:overworld', xCenter: -609, zCenter: -209,
    locked: true,
    decorations: [
      { id: 'frame-1', type: 'frame', x: -600, z: -200, rot: 0 },
      { id: 'banner-1', type: 20 + 12, x: -520, z: -150, rot: 0 },
    ],
  };
  const bytes = writeNbt('', mapToNbt(map), { gzip: true });
  const raw = plain(readNbt(bytes).value);
  eq(raw.DataVersion, DATA_VERSION, 'map DataVersion is the 26.3 version (5023)');
  eq(raw.Data.scale, 2, 'map scale is written');
  eq(raw.Data.xCenter, -609, 'map center x is written');
  eq(raw.Data.dimension, 'minecraft:overworld', 'map dimension is written');
  eq(raw.Data.colors.length, MAP_COLORS, 'map carries 128x128 colour bytes');
  eq(raw.Data.trackingPosition, 1, 'map tracking position flag is written');
  eq(raw.Data.locked, 1, 'the locked flag is written from the map');
  eq(raw.Data.Decorations.length, 2, 'both map markers are written');
  eq(raw.Data.Decorations[0].type, 1, 'an item frame marker is written with the frame icon');
  eq(raw.Data.Decorations[1].type, 32, 'a red banner marker is written with the banner icon plus colour');
  const back = mapFromNbt(raw);
  eq(back.locked, true, 'the locked flag reads back');
  eq(back.decorations.length, 2, 'both markers read back');
  eq(back.decorations[0].x, -600, 'a frame marker reads back at its block position');
  eq(back.decorations[1].type, 'banner', 'a banner marker reads back as a banner');
  const diff = same({ ...map, decorations: undefined }, { ...back, decorations: undefined });
  ok(!diff, 'map round trip keeps scale, dimension, centre, lock and every colour byte' + (diff ? ' — ' + diff : ''));
}

// ---- 4. POI region files ---------------------------------------------------
{
  const points = [
    { x: -260, y: 64, z: 365, type: 'minecraft:bed' },
    { x: -255, y: 64, z: 366, type: 'minecraft:bed' },
    { x: -288, y: 72, z: -592, type: 'minecraft:portal' },
    { x: 210, y: 70, z: 470, type: 'minecraft:workstation' },
    { x: 214, y: 71, z: 474, type: 'minecraft:workstation' },
    { x: 210, y: 71, z: 474, type: 'minecraft:portal' },
  ];
  const files = poiToRegion(points);
  ok(files.size >= 2, 'poi files split by 512-block region (got ' + files.size + ' files)');
  const first = files.get('poi/r.-1.0.mca');
  ok(!!first, 'poi/r.-1.0.mca exists for the negative-x beds');
  ok(first instanceof Uint8Array && first.length % 4096 === 0, 'poi region is a whole number of 4096-byte sectors');
  const dv = new DataView(first.buffer, first.byteOffset, first.byteLength);
  let firstOffset = 0, used = 0;
  for (let i = 0; i < 1024; i++) {
    const loc = dv.getUint32(i * 4);
    if (!loc) continue;
    used++;
    if (!firstOffset) firstOffset = loc >>> 8;
  }
  ok(firstOffset >= 2, 'poi chunks start after the two header sectors (first offset ' + firstOffset + ')');
  ok(used >= 1 && used <= 4, 'the beds POI region holds one chunk file per chunk (' + used + ')');
  const all = [];
  for (const [, bytes] of files) all.push(...poiFromRegion(bytes));
  const sortKey = (p) => p.type + '|' + p.x + '|' + p.y + '|' + p.z;
  const a = points.map(sortKey).sort().join('\n');
  const b = all.map(sortKey).sort().join('\n');
  eq(b, a, 'poi round trip keeps every point with its type');
  const one = poiFromRegion(first);
  ok(one.length >= 2 && one.every((p) => p.type === 'minecraft:bed'), 'poi file for the beds holds only bed records');
}

// ---- 5. strict NBT tag types in the files ---------------------------------
{
  const raw = plain(readNbt(writeNbt('', mapToNbt({ scale: 0 }))).value);
  ok(raw.Data.colors instanceof Uint8Array && raw.Data.colors.length === MAP_COLORS, 'map colours are a NBT byte array');
  const sb = scoreboardToNbt({ objectives: new Map([['x', { displayName: 'X', type: 'dummy', scores: new Map([['p', 5]]) }]]), teams: new Map() });
  ok(sb.Objectives.type === 10, 'objectives are a compound list');
  ok(sb.Objectives.value[0].Scores.type === 10, 'scores are a compound list');
  ok(sb.Objectives.value[0].Scores.value[0].Score instanceof Int, 'score value is an NBT int');
  ok(sb.Objectives.value[0].RenderType === 'integer', 'objective render type is integer');
  ok(sb.DataVersion instanceof Int, 'scoreboard DataVersion is an NBT int');
}

if (fails) {
  console.error('\nworlddata: ' + fails + ' check(s) failed');
  process.exitCode = 1;
} else {
  console.log('\nworlddata: all checks passed');
}
