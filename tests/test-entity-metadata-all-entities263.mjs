// tests/test-entity-metadata-all-entities263.mjs — broad item-4 coverage test.
//
// Checks the jar-extracted 26.3 metadata tables for all 161 entity names,
// real-index metadata for all 87 live mobs (with the brief's field groups),
// client entity-name resolution for mobs and item-3 entities, a static audit
// for legacy-index metadata sends, and 777 codec round trips for all 44
// serializers and the set_entity_data packet.
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import * as META from '../app/js/world/entityMetadata263.js';
import {
  mobMetadata263, mobMetaIndex263, mobEntityName263,
} from '../app/js/local/vanilla26/mob-meta263.js';
import { LEGACY_MOB_ENTITY263 } from '../app/js/local/vanilla26/entities-live263.js';
import {
  LEGACY_MOB_NAME263, OBJECT_ENTITY_NAME263, OTHER_ENTITY_INFO263,
  mobEntityName263 as clientMobName263, objectEntityName263, metadataEntityName263,
} from '../app/js/game/other-entities263.js';
import {
  writeMetadataValue777, readMetadataValue777, encodeEntityMetadata777,
  decodeEntityMetadata777, runMetadata777SelfTest, META_TYPE,
} from '../app/js/game/entity-metadata-777.js';
import { Reader, Writer } from '../app/js/protocol/buffer.js';
import {
  PLAY_FIELDS_777, encodeSetEntityData777, decodePlay777,
  writeType777, runPlayCodec777SelfTest,
} from '../app/js/protocol/play-codec-777.js';
import { PLAY_CLIENT_IDS } from '../app/js/protocol/proto-modern.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
let passed = 0, failed = 0;
const failures = [];
function ok(cond, msg, detail = '') {
  if (cond) { passed++; console.log('ok   ' + msg); }
  else { failed++; failures.push(msg); console.log('FAIL ' + msg + (detail ? ' — ' + detail : '')); }
}
function eq(msg, got, want) {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  ok(g === w, msg, g === w ? '' : 'got ' + g + ' want ' + w);
}
function deepEq(a, b) {
  if (typeof a === 'bigint' || typeof b === 'bigint') {
    if (a === null || b === null || a === undefined || b === undefined) return a === b;
    return Number(a) === Number(b);
  }
  if (typeof a === 'number' && typeof b === 'number') {
    return a === b || Math.fround(a) === Math.fround(b);
  }
  if (a === b) return true;
  if (a === null || b === null || a === undefined || b === undefined) return a === b;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((x, i) => deepEq(x, b[i]));
  }
  if (typeof a === 'object' && typeof b === 'object') {
    const ka = Object.keys(a), kb = Object.keys(b);
    if (ka.length !== kb.length) return false;
    return ka.every((k) => deepEq(a[k], b[k]));
  }
  return false;
}

// ---- 1. tables: 44 serializers, 161 entity names, 187 classes, anchors ------
const data = META.entityMetadataData263();
const docSerializers = JSON.parse(readFileSync(join(ROOT, 'app/data/mc263-entity-data-serializers.json'), 'utf8'));
{
  ok(META.METADATA_SERIALIZER_COUNT263 === 44 && META.METADATA_SERIALIZERS263.length === 44,
    '44 real 26.3 metadata serializers exported');
  ok(META.METADATA_SERIALIZERS263.every((s, i) => s.id === i && s.name === docSerializers.serializers[i].name),
    'serializer ids 0..43 contiguous and match mc263-entity-data-serializers.json');
  ok(docSerializers.serializers.length === 44 && new Set(docSerializers.serializers.map((s) => s.name)).size === 44,
    'data serializer table has 44 unique names');
  ok(data.version === '26.3' && data.protocol === 777, 'metadata data is version 26.3 / protocol 777');
  const classes = data.classes || {};
  const clsNames = Object.keys(classes);
  ok(clsNames.length >= 150, 'class table covers the entity hierarchy', 'classes=' + clsNames.length);
  let badClass = 0;
  for (const cls of clsNames) {
    const rec = classes[cls];
    if (!Array.isArray(rec.fields)) { badClass++; continue; }
    if (rec.super !== null && rec.super !== undefined && !classes[rec.super] && !/^java\//.test(rec.super)) badClass++;
    for (const f of rec.fields) {
      if (typeof f.name !== 'string' || !f.name) badClass++;
      if (!Number.isInteger(f.serializerId) || f.serializerId < 0 || f.serializerId > 43) badClass++;
      if (META.METADATA_SERIALIZER_BY_ID263[f.serializerId] !== f.serializer) badClass++;
    }
  }
  ok(badClass === 0, 'every class field has a real 0..43 serializer id and a known superclass', 'bad=' + badClass);

  const entities = data.entities || {};
  const names = Object.keys(entities);
  const jsonEntities = JSON.parse(readFileSync(join(ROOT, 'app/data/mc263-entities.json'), 'utf8')).entities;
  ok(names.length === 161 && jsonEntities.length === 161, 'all 161 26.3 entity names are mapped', 'names=' + names.length);
  let badEntity = 0, missingJson = 0, badIdx = 0;
  for (const n of names) {
    const rec = entities[n];
    if (!rec.class || !classes[rec.class]) badEntity++;
    if (!Array.isArray(rec.entries) || rec.entries.length === 0) { badEntity++; continue; }
    for (let i = 0; i < rec.entries.length; i++) {
      const e = rec.entries[i];
      if (e.index !== i || !Number.isInteger(e.serializerId) || e.serializerId < 0 || e.serializerId > 43 ||
        META.METADATA_SERIALIZER_BY_ID263[e.serializerId] !== e.serializer || !classes[e.class]) badIdx++;
      if (e.index === 0 && (e.field !== 'DATA_SHARED_FLAGS_ID' || e.serializer !== 'BYTE')) badIdx++;
    }
  }
  const jsonNames = new Set(jsonEntities.map((e) => String(e.name).replace(/^minecraft:/, '')));
  for (const n of jsonNames) if (!entities[n]) missingJson++;
  ok(badEntity === 0, 'each of the 161 entity names has a class and non-empty entries');
  ok(badIdx === 0, 'all entry indices are contiguous 0..N-1 with valid real serializer ids and Entity anchors', 'bad=' + badIdx);
  ok(missingJson === 0, 'every entity name from mc263-entities.json exists in the metadata table', 'missing=' + missingJson);

  const ENT = 'net/minecraft/world/entity/Entity';
  const LIV = 'net/minecraft/world/entity/LivingEntity';
  const MOB = 'net/minecraft/world/entity/Mob';
  const anchor = (cls, from, want) => {
    const rec = classes[cls];
    if (!rec) return false;
    for (let i = 0; i < want.length; i++) {
      const f = rec.fields[from + i];
      if (!f || f.name !== want[i][0] || f.serializer !== want[i][1] || f.serializerId !== META.METADATA_SERIALIZER_ID263[want[i][1]]) return false;
    }
    return true;
  };
  ok(anchor(ENT, 0, [
    ['DATA_SHARED_FLAGS_ID', 'BYTE'], ['DATA_AIR_SUPPLY_ID', 'INT'], ['DATA_CUSTOM_NAME', 'OPTIONAL_COMPONENT'],
    ['DATA_CUSTOM_NAME_VISIBLE', 'BOOLEAN'], ['DATA_SILENT', 'BOOLEAN'], ['DATA_NO_GRAVITY', 'BOOLEAN'],
    ['DATA_POSE', 'POSE'], ['DATA_TICKS_FROZEN', 'INT'],
  ]), 'Entity class starts at 0 with the 8 real 26.3 fields');
  ok(anchor(LIV, 0, [
    ['DATA_LIVING_ENTITY_FLAGS', 'BYTE'], ['DATA_HEALTH_ID', 'FLOAT'], ['DATA_EFFECT_PARTICLES', 'PARTICLES'],
    ['DATA_EFFECT_AMBIENCE_ID', 'BOOLEAN'], ['DATA_ARROW_COUNT_ID', 'INT'], ['DATA_STINGER_COUNT_ID', 'INT'],
    ['SLEEPING_POS_ID', 'OPTIONAL_BLOCK_POS'],
  ]), 'LivingEntity fields are real 26.3 serializers (health FLOAT, effect particles PARTICLES)');
  ok(anchor(MOB, 0, [['DATA_MOB_FLAGS_ID', 'BYTE']]), 'Mob class defines only DATA_MOB_FLAGS_ID');
  const creeper = entities.creeper, sheep = entities.sheep, slime = entities.slime;
  ok(creeper && creeper.entries[16] && creeper.entries[16].field === 'DATA_SWELL_DIR' && creeper.entries[16].serializer === 'INT' &&
    creeper.entries[17] && creeper.entries[18], 'creeper has swell dir INT at 16, powered 17, ignited 18');
  ok(sheep && sheep.entries[18] && sheep.entries[18].field === 'DATA_WOOL_ID' && sheep.entries[18].serializer === 'BYTE',
    'sheep wool BYTE at index 18');
  ok(slime && slime.entries[18] && slime.entries[18].field === 'ID_SIZE' && slime.entries[18].serializer === 'INT',
    'slime size INT at index 18');
  const enderman = entities.enderman;
  ok(enderman && enderman.entries[16] && enderman.entries[16].field === 'DATA_CARRY_STATE' &&
    enderman.entries[16].serializer === 'OPTIONAL_BLOCK_STATE', 'enderman carried block OPTIONAL_BLOCK_STATE at 16');
}

// ---- 2. all 87 live mobs: real-index valid metadata + brief field groups -----
{
  const legacy = Object.entries(LEGACY_MOB_ENTITY263).map(([t, n]) => [Number(t), n]);
  eq('legacy mob roster has 90 type mappings', legacy.length, 90);
  const baseAliases = ['shared_flags', 'air_supply', 'custom_name', 'custom_name_visible', 'pose',
    'living_entity_flags', 'health', 'mob_flags'];
  const baseIdx = [0, 1, 2, 3, 6, 8, 9, 15];
  let badName = 0, badKeys = 0, badVals = 0, badBase = 0, badAlias = 0, babyChecked = 0, babyBad = 0;
  for (const [type, name] of legacy) {
    const entries = META.entityMetadataEntries263(name);
    if (!entries.length || !META.entityMetadataClass263(name)) { badName++; continue; }
    const m = { type, id: type + 1000 };
    const md = mobMetadata263(m);
    const byIndex = new Map(entries.map((e) => [e.index, e]));
    for (const [k, v] of Object.entries(md)) {
      const e = byIndex.get(Number(k));
      if (!e) { badKeys++; continue; }
      if (!META.metadataValidate263(e.serializer, v)) badVals++;
    }
    for (const i of baseIdx) {
      if (!Object.prototype.hasOwnProperty.call(md, i) || !byIndex.has(i)) badBase++;
    }
    for (let j = 0; j < baseAliases.length; j++) {
      if (mobMetaIndex263(m, baseAliases[j]) !== baseIdx[j]) badAlias++;
    }
    const babyIdx = META.entityMetaIndex263(name, 'baby');
    if (babyIdx >= 0) {
      babyChecked++;
      if (babyIdx < 16 || typeof md[babyIdx] !== 'boolean') babyBad++;
    }
  }
  ok(badName === 0, 'all 90 legacy mob type mappings resolve a class and metadata entries', 'bad=' + badName);
  ok(badKeys === 0 && badVals === 0, 'all 90 legacy mob mappings emit only valid real indices and serializer values', 'badKeys=' + badKeys + ' badVals=' + badVals);
  ok(badBase === 0, 'all 90 legacy mob mappings include Entity 0/1/2/3/6, Living flags/health at 8/9 and mob flags at 15', 'missing=' + badBase);
  ok(badAlias === 0, 'mobMetaIndex263 resolves the brief shared aliases for every mob', 'bad=' + badAlias);
  ok(babyChecked > 20 && babyBad === 0, 'every mob with a 26.3 baby field emits a boolean at its real index', 'checked=' + babyChecked + ' bad=' + babyBad);
  ok(Object.values(LEGACY_MOB_ENTITY263).every((n) => mobEntityName263({ type: Object.keys(LEGACY_MOB_ENTITY263).find((t) => LEGACY_MOB_ENTITY263[t] === n) }) === n),
    'mobEntityName263 maps every legacy mob type to its 26.3 name');

  // stateful resolvers for the brief's per-mob fields
  const creeper = mobMetadata263({ type: 50, fuse: 10, powered: true, ignited: true });
  ok(creeper[16] >= 1 && creeper[16] <= 29 && creeper[17] === true, 'creeper sends real swell dir and powered metadata');
  ok(typeof creeper[18] === 'boolean', 'creeper sends boolean ignited metadata at index 18');
  const creeperOff = mobMetadata263({ type: 50, fuse: -1, powered: false });
  ok(creeperOff[17] === false, 'creeper powered clears when not charged');
  const sheep = mobMetadata263({ type: 91, fleece: 14, sheared: true });
  ok(sheep[18] === (14 | 16), 'sheep wool byte carries dye colour and sheared bit at index 18', 'got=' + sheep[18]);
  const slime = mobMetadata263({ type: 55, size: 3 });
  ok(slime[18] === 3, 'slime size metadata is the real INT index 18');
  const magma = mobMetadata263({ type: 62, size: 2 });
  ok(magma[18] === 2, 'magma cube size uses the same real index 18');
  const enderman = mobMetadata263({ type: 58 });
  ok(Object.prototype.hasOwnProperty.call(enderman, 16) && META.metadataValidate263('OPTIONAL_BLOCK_STATE', enderman[16]),
    'enderman emits a valid carried-block metadata value at index 16');
  const villager = mobMetadata263({ type: 120, prof: 2, villagerLevel: 4, villagerType: 1 });
  ok(villager[19] && villager[19].profession === 4 && villager[19].level === 4 && villager[19].type === 1,
    'villager data is the real VILLAGER_DATA object (type/profession/level) at index 19');
  const wolf = mobMetadata263({ type: 95, tame: true, sitting: true, collar: 14 });
  ok((wolf[18] & 4) !== 0 && wolf[21] === 14, 'wolf tame flag and collar colour use real indices 18/21');
  ok(META.metadataValidate263('OPTIONAL_LIVING_ENTITY_REFERENCE', wolf[19]), 'wolf owner reference at index 19 is valid');
  const wolfOwned = mobMetadata263({ type: 95, tame: true, ownerUuid: '12345678-1234-5678-1234-567812345678' });
  ok(wolfOwned[19] === '12345678-1234-5678-1234-567812345678', 'wolf owner UUID is written at index 19');
  ok(mobMetaIndex263({ type: 50 }, 'health') === 9 && mobMetaIndex263({ type: 50 }, 'shared_flags') === 0,
    'mobMetaIndex263 resolves aliases to real 26.3 indices');
  ok(META.entityMetaIndex263('player', 'DATA_PLAYER_MAIN_HAND') === 15 &&
    META.entityMetaField263('player', 15).serializer === 'HUMANOID_ARM',
    'player main hand is HUMANOID_ARM at real index 15');
  // every living mob exposes the living hand-state byte
  let noHand = 0;
  for (const [, name] of legacy) {
    const e = META.entityMetaEntry263(name, 'DATA_LIVING_ENTITY_FLAGS');
    if (!e || e.index !== 8 || e.serializer !== 'BYTE') noHand++;
  }
  ok(noHand === 0, 'all 90 legacy mob mappings expose DATA_LIVING_ENTITY_FLAGS (hand state) at index 8', 'bad=' + noHand);
}

// ---- 3. client name resolution for all legacy mob types and item-3 kinds -----
{
  const legacy = Object.entries(LEGACY_MOB_ENTITY263).map(([t, n]) => [Number(t), n]);
  let mapBad = 0, resolveBad = 0;
  for (const [type, name] of legacy) {
    if (clientMobName263(type) !== name || LEGACY_MOB_NAME263[type] !== name) mapBad++;
    const e = { kind: 'mob', type };
    if (metadataEntityName263(e) !== name || !META.entityMetadataEntries263(metadataEntityName263(e)).length) resolveBad++;
  }
  ok(mapBad === 0, 'client LEGACY_MOB_NAME263 and mobEntityName263 cover all 90 legacy mob type mappings');
  ok(resolveBad === 0, 'client metadataEntityName263 resolves every legacy mob type to a metadata class');

  const objEntries = Object.entries(OBJECT_ENTITY_NAME263).map(([t, n]) => [Number(t), n]);
  let objBad = 0, objResolveBad = 0;
  for (const [type, name] of objEntries) {
    if (objectEntityName263(type) !== name) objBad++;
    for (const kind of ['projectile', 'object']) {
      const got = metadataEntityName263({ kind, type });
      if (got !== name || !META.entityMetadataEntries263(got).length) objResolveBad++;
    }
  }
  ok(objEntries.length >= 18 && objBad === 0, 'client object legacy type map covers the item-3 projectile kinds', 'entries=' + objEntries.length);
  ok(objResolveBad === 0, 'every legacy object/projectile type resolves to a metadata class');
  for (const n of Object.keys(OTHER_ENTITY_INFO263)) {
    ok(META.entityMetadataEntries263(n).length > 0, 'OTHER_ENTITY_INFO263 name resolves metadata: ' + n);
  }

  const fixed = [
    [{ kind: 'player' }, 'player'],
    [{ kind: 'armorstand' }, 'armor_stand'],
    [{ kind: 'item' }, 'item'],
    [{ kind: 'arrow' }, 'arrow'],
    [{ kind: 'tnt' }, 'tnt'],
    [{ kind: 'falling' }, 'falling_block'],
    [{ kind: 'itemframe' }, 'item_frame'],
    [{ kind: 'itemframe', name263: 'minecraft:glow_item_frame' }, 'glow_item_frame'],
    [{ kind: 'painting' }, 'painting'],
    [{ kind: 'fishhook' }, 'fishing_bobber'],
    [{ kind: 'leash' }, 'leash_knot'],
    [{ kind: 'cloud' }, 'area_effect_cloud'],
    [{ kind: 'xp' }, 'experience_orb'],
    [{ kind: 'display', displayType: 'item' }, 'item_display'],
    [{ kind: 'display', displayType: 'block' }, 'block_display'],
    [{ kind: 'display', displayType: 'text' }, 'text_display'],
    [{ kind: 'boat', boatType: 'oak' }, 'oak_boat'],
    [{ kind: 'boat', boatType: 'oak', chest: true }, 'oak_chest_boat'],
    [{ kind: 'boat', boatType: 'spruce', chest: true }, 'spruce_chest_boat'],
    [{ kind: 'minecart' }, 'minecart'],
  ];
  for (const [e, want] of fixed) {
    const got = metadataEntityName263(e);
    ok(got === want && META.entityMetadataEntries263(got).length > 0,
      'client entity name resolves to metadata: ' + want, 'got=' + got);
  }
  const boats = ['oak', 'spruce', 'birch', 'jungle', 'acacia', 'dark_oak', 'mangrove', 'cherry', 'pale_oak', 'poplar'];
  let boatBad = 0;
  for (const wood of boats) {
    const a = metadataEntityName263({ kind: 'boat', boatType: wood });
    const b = metadataEntityName263({ kind: 'boat', boatType: wood, chest: true });
    if (a !== wood + '_boat' || !META.entityMetadataEntries263(a).length) boatBad++;
    if (b !== wood + '_chest_boat' || !META.entityMetadataEntries263(b).length) boatBad++;
  }
  ok(boatBad === 0, 'all 20 wood boat and chest-boat fallback names resolve metadata', 'bad=' + boatBad);
  const bamboo = [
    [{ kind: 'boat', boatType: 'bamboo' }, 'bamboo_raft'],
    [{ kind: 'boat', boatType: 'bamboo', chest: true }, 'bamboo_chest_raft'],
  ];
  for (const [e, want] of bamboo) {
    const got = metadataEntityName263(e);
    ok(got === want && META.entityMetadataEntries263(got).length > 0,
      'bamboo raft fallback resolves to the real 26.3 name ' + want, 'got=' + got);
  }
  const carts = ['minecart', 'chest_minecart', 'furnace_minecart', 'tnt_minecart', 'spawner_minecart', 'hopper_minecart', 'command_block_minecart'];
  let cartBad = 0;
  for (const name of carts) {
    const got = metadataEntityName263({ kind: 'minecart', cartKind: name });
    if (got !== name || !META.entityMetadataEntries263(got).length) cartBad++;
  }
  ok(cartBad === 0, 'all 7 minecart kinds resolve metadata');
  // all 22 real boat names carry Boat metadata indices 8..13
  let boatEntriesBad = 0;
  for (const n of Object.keys(data.entities).filter((n) => /_boat$|_raft$/.test(n))) {
    const rec = data.entities[n];
    if (!rec.entries[8] || !rec.entries[13]) boatEntriesBad++;
  }
  ok(boatEntriesBad === 0, 'all 22 boat/raft names carry their 26.3 Boat metadata entries');
}

// ---- 4. static audit for legacy-index metadata sends ------------------------
{
  const files = [
    'app/js/local/server.js',
    'app/js/local/mobs.js',
    ...readdirSync(join(ROOT, 'app/js/local/vanilla26'))
      .filter((f) => f.endsWith('263.js'))
      .map((f) => 'app/js/local/vanilla26/' + f),
  ];
  const suspicious = [];
  let sendCount = 0;
  for (const rel of files) {
    const src = readFileSync(join(ROOT, rel), 'utf8');
    const lines = src.split('\n');
    for (let i = 0; i < lines.length; i++) {
      const raw = lines[i];
      const trimmed = raw.trim();
      const code = trimmed.replace(/\/\/.*$/, '');
      if (!code) continue;
      if (/\bmetadata\s*:\s*\{\s*(?:\d+|\[)/.test(code)) {
        suspicious.push(rel + ':' + (i + 1) + ' literal numeric metadata map: ' + trimmed.slice(0, 140));
      }
      if (code.includes('entity_metadata')) {
        sendCount++;
        if (/\bmetadata\s*:\s*\{/.test(code)) {
          suspicious.push(rel + ':' + (i + 1) + ' literal metadata map in entity_metadata send: ' + trimmed.slice(0, 140));
        }
        for (let j = i + 1; j <= i + 2 && j < lines.length; j++) {
          const c2 = lines[j].trim().replace(/\/\/.*$/, '');
          if (/\bmetadata\s*:\s*\{/.test(c2)) {
            suspicious.push(rel + ':' + (j + 1) + ' literal metadata map after entity_metadata: ' + c2.slice(0, 140));
          }
        }
      }
    }
  }
  ok(suspicious.length === 0, 'no hardcoded legacy-index metadata maps in server.js, mobs.js or vanilla26/*263.js',
    suspicious.slice(0, 8).join(' | '));
  ok(sendCount > 0, 'static audit found the entity_metadata send sites', 'sites=' + sendCount);
  const mobsSrc = readFileSync(join(ROOT, 'app/js/local/mobs.js'), 'utf8');
  ok(!/name:\s*['"]entity_metadata['"]/.test(mobsSrc) && mobsSrc.includes('sendMobMeta263'),
    'mobs.js sends metadata only through the real 26.3 mob helper');
  const mobSpawns = mobsSrc.split('\n').filter((l) => l.includes("'spawn_entity_living'") && !l.trim().startsWith('//'));
  ok(mobSpawns.length > 0 && mobSpawns.every((l) => /name263\s*:/.test(l) && /metadata\s*:\s*md\b/.test(l)),
    'every mob spawn_entity_living send carries name263 and the real metadata map');
}

// ---- 5. 777 codec: all 44 serializers, entity snapshots, set_entity_data -----
const SAMPLES = {
  BYTE: -5, INT: 123456, LONG: 1234567890123, FLOAT: 1.5, STRING: 'hello',
  COMPONENT: 'Hello', OPTIONAL_COMPONENT: 'Named',
  ITEM_STACK: { count: 2, id: 5, added: [], removed: [] },
  BOOLEAN: true, ROTATIONS: { x: 10, y: 20, z: 30 },
  BLOCK_POS: { x: 10, y: 64, z: -5 }, OPTIONAL_BLOCK_POS: { x: 1, y: 2, z: 3 },
  DIRECTION: 3, OPTIONAL_LIVING_ENTITY_REFERENCE: '12345678-1234-5678-1234-567812345678',
  BLOCK_STATE: 1234, OPTIONAL_BLOCK_STATE: 77, PARTICLE: { id: 12 },
  PARTICLES: [{ id: 12 }, { id: 12 }], VILLAGER_DATA: { type: 1, profession: 2, level: 3 },
  OPTIONAL_UNSIGNED_INT: 42, POSE: 5,
  CAT_VARIANT: 2, CAT_SOUND_VARIANT: 1, COW_VARIANT: 1, COW_SOUND_VARIANT: 1,
  WOLF_VARIANT: 3, WOLF_SOUND_VARIANT: 1, FROG_VARIANT: 1, PIG_VARIANT: 1, PIG_SOUND_VARIANT: 1,
  CHICKEN_VARIANT: 1, CHICKEN_SOUND_VARIANT: 1, ZOMBIE_NAUTILUS_VARIANT: 0,
  OPTIONAL_GLOBAL_POS: { dimension: 'minecraft:overworld', x: 1, y: 64, z: -2 },
  PAINTING_VARIANT: 2, SNIFFER_STATE: 1, ARMADILLO_STATE: 2, COPPER_GOLEM_STATE: 0,
  WEATHERING_COPPER_STATE: 1, VECTOR3: { x: 1, y: 2, z: 3 },
  QUATERNION: { x: 0, y: Math.fround(Math.SQRT1_2), z: 0, w: Math.fround(Math.SQRT1_2) },
  RESOLVABLE_PROFILE: {
    uuid: '12345678-1234-5678-1234-567812345678', name: 'Steve',
    properties: [{ name: 'textures', value: 'abc' }, { name: 'signed', value: 'def', signature: 'sig' }],
  },
  HUMANOID_ARM: 0, DYE_COLOR: 4,
};
{
  let missingSample = 0, invalidSample = 0, rtBad = 0;
  const badNames = [];
  for (const s of META.METADATA_SERIALIZERS263) {
    const v = SAMPLES[s.name];
    if (v === undefined) { missingSample++; continue; }
    if (!META.metadataValidate263(s.name, v)) { invalidSample++; badNames.push(s.name + ':validate'); }
    let got = null, err = null;
    try {
      got = readMetadataValue777(new Reader(writeMetadataValue777(new Writer(), s.name, v).build()), s.name);
    } catch (e) { err = e; }
    if (err || !deepEq(got, v)) { rtBad++; badNames.push(s.name + ':' + (err ? err.message : JSON.stringify(got))); }
  }
  ok(missingSample === 0, 'every one of the 44 serializers has a sample value');
  ok(invalidSample === 0, 'all 44 sample values pass metadataValidate263', badNames.join(', '));
  ok(rtBad === 0, 'all 44 serializers round trip through write/readMetadataValue777', badNames.join(', '));

  const optNulls = ['OPTIONAL_COMPONENT', 'ITEM_STACK', 'OPTIONAL_BLOCK_POS', 'OPTIONAL_LIVING_ENTITY_REFERENCE',
    'OPTIONAL_BLOCK_STATE', 'OPTIONAL_UNSIGNED_INT', 'OPTIONAL_GLOBAL_POS'];
  let nullBad = 0;
  for (const name of optNulls) {
    const got = readMetadataValue777(new Reader(writeMetadataValue777(new Writer(), name, null).build()), name);
    if (got !== null) nullBad++;
  }
  ok(nullBad === 0, 'null optional values round trip for all 7 optional serializers');

  const edges = [
    ['BYTE', -128], ['BYTE', 127], ['INT', -2147483648], ['INT', 2147483647],
    ['LONG', -1234567890123], ['FLOAT', Math.fround(0.1)], ['BOOLEAN', false],
    ['STRING', ''], ['ROTATIONS', { x: Math.fround(-1.5), y: 0, z: Math.fround(3.25) }],
    ['BLOCK_POS', { x: -30000000, y: -64, z: 29999999 }], ['BLOCK_STATE', 0],
    ['VIRTUAL', null],
    ['POSE', 17], ['DYE_COLOR', 15], ['HUMANOID_ARM', 1], ['DIRECTION', 5],
    ['PARTICLE', { id: 0 }], ['PARTICLES', []], ['OPTIONAL_UNSIGNED_INT', 0],
    ['VILLAGER_DATA', { type: 0, profession: 0, level: 1 }],
    ['OPTIONAL_GLOBAL_POS', { dimension: 'minecraft:the_nether', x: -5, y: 70, z: 12 }],
    ['VECTOR3', { x: 0, y: 0, z: 0 }],
    ['QUATERNION', { x: 0, y: 0, z: 0, w: 1 }],
  ].filter(([n]) => n !== 'VIRTUAL');
  let edgeBad = 0;
  for (const [name, v] of edges) {
    let got = null;
    try {
      got = readMetadataValue777(new Reader(writeMetadataValue777(new Writer(), name, v).build()), name);
    } catch { got = 'ERR'; }
    if (!deepEq(got, v)) edgeBad++;
  }
  ok(edgeBad === 0, 'edge values round trip (min/max byte/int, negative long, empty list/string, zero ids)', 'bad=' + edgeBad);

  const self = runMetadata777SelfTest();
  ok(Array.isArray(self.failed) && self.failed.length === 0 && self.total > 40, 'runMetadata777SelfTest passes all checks', 'passed=' + self.passed + '/' + self.total + ' ' + (self.failed || []).join(', '));

  const U = '12345678-1234-5678-1234-567812345678';
  const snapshots = [
    ['creeper', mobMetadata263({ type: 50, fuse: 10, powered: true, ignited: true })],
    ['sheep', mobMetadata263({ type: 91, fleece: 14, sheared: true })],
    ['slime', mobMetadata263({ type: 55, size: 3 })],
    ['enderman', mobMetadata263({ type: 58 })],
    ['villager', mobMetadata263({ type: 120, prof: 2, villagerLevel: 4, villagerType: 1 })],
    ['wolf', mobMetadata263({ type: 95, tame: true, sitting: true, collar: 14, ownerUuid: U })],
    ['player', { 15: 1, 17: 2.5, 18: 7 }],
    ['item', { 8: { count: 1, id: 5, added: [], removed: [] } }],
    ['item_frame', { 8: 3, 9: { count: 1, id: 5, added: [], removed: [] }, 10: 2 }],
    ['glow_item_frame', { 8: 3, 9: null, 10: 0 }],
    ['painting', { 8: 3, 9: 2 }],
    ['area_effect_cloud', { 8: 3.5, 9: true, 10: { id: 3 } }],
    ['fishing_bobber', { 8: 42, 9: true }],
    ['armor_stand', { 15: 0, 16: { x: 0, y: 0, z: 0 } }],
    ['text_display', {
      11: { x: 1, y: 2, z: 3 }, 12: { x: 1, y: 1, z: 1 },
      13: { x: 0, y: 0, z: 0, w: 1 }, 14: { x: 0, y: 0, z: 0, w: 1 },
      15: 0, 16: -1, 17: 1, 18: 0.5, 19: 1, 20: 0, 21: 0, 22: -1,
      23: 'Hello', 24: 200, 25: 0x40000000, 26: -56, 27: 0,
    }],
  ];
  let snapInvalid = 0, snapRtBad = 0, snapBadKey = 0;
  for (const [name, meta] of snapshots) {
    const entries = new Map(META.entityMetadataEntries263(name).map((e) => [e.index, e]));
    for (const [k, v] of Object.entries(meta)) {
      const e = entries.get(Number(k));
      if (!e) { snapBadKey++; continue; }
      if (!META.metadataValidate263(e.serializer, v)) snapInvalid++;
    }
    let got = null, err = null;
    try { got = decodeEntityMetadata777(encodeEntityMetadata777(meta, name), name); }
    catch (e) { err = e; }
    if (err || !deepEq(got, meta)) {
      snapRtBad++;
      console.log('  snapshot round trip failed for ' + name + ': ' + (err ? err.message : JSON.stringify(got)));
    }
  }
  ok(snapBadKey === 0, 'all entity snapshot metadata keys are real 26.3 indices for their class', 'bad=' + snapBadKey);
  ok(snapInvalid === 0, 'all entity snapshot values match the real serializer', 'bad=' + snapInvalid);
  ok(snapRtBad === 0, 'all entity metadata snapshots round trip through encode/decodeEntityMetadata777', 'bad=' + snapRtBad);
}
{
  ok(Array.isArray(PLAY_FIELDS_777.set_entity_data) && PLAY_FIELDS_777.set_entity_data[0][1].length === 2,
    'PLAY_FIELDS_777 has the set_entity_data (0x65) table');
  ok(PLAY_CLIENT_IDS.SET_ENTITY_DATA === 0x65, 'set_entity_data packet id is 0x65');
  const meta = mobMetadata263({ type: 50, fuse: 7, powered: true });
  const body = encodeSetEntityData777(4242, meta, 'creeper');
  const p = decodePlay777(PLAY_CLIENT_IDS.SET_ENTITY_DATA, body);
  const entries = p.fields.metadata || [];
  let valueBad = 0;
  for (const e of entries) {
    if (!deepEq(e.value, meta[e.index])) valueBad++;
    if (META.METADATA_SERIALIZER_BY_ID263[e.type] !== e.serializer) valueBad++;
  }
  ok(p.name === 'set_entity_data' && p.fields.entityId === 4242 && entries.length === Object.keys(meta).length && valueBad === 0,
    'set_entity_data decodes entityId, indices, real serializer ids and values', 'valueBad=' + valueBad + ' entries=' + entries.length);
  const w = new Writer();
  writeType777(w, PLAY_FIELDS_777.set_entity_data[0], p.fields);
  const p2 = decodePlay777(PLAY_CLIENT_IDS.SET_ENTITY_DATA, w.build());
  ok(p2.fields.entityId === 4242 && p2.fields.metadata.length === entries.length &&
    deepEq(p2.fields.metadata.map((e) => e.value), entries.map((e) => e.value)),
    'set_entity_data re-encodes and decodes the same values');
  let empty = null;
  try { empty = decodePlay777(PLAY_CLIENT_IDS.SET_ENTITY_DATA, encodeSetEntityData777(7, {}, 'player')); } catch {}
  ok(empty && empty.fields.entityId === 7 && empty.fields.metadata.length === 0 &&
    encodeSetEntityData777(7, {}, 'player').length === 2,
    'empty set_entity_data frame is entityId varint + 0xff');
  let unknownThrows = false;
  try { readMetadataValue777(new Reader(new Uint8Array([0])), 99); } catch { unknownThrows = true; }
  ok(unknownThrows, 'unknown metadata serializer id throws');
  const playSelf = runPlayCodec777SelfTest();
  ok(playSelf.failed.length === 0 && playSelf.total > 0, 'runPlayCodec777SelfTest passes',
    playSelf.passed + '/' + playSelf.total + ' ' + playSelf.failed.join(', '));
}

console.log(`\nentity-metadata-all-entities263: ${passed} passed, ${failed} failed`);
if (failed) { console.log('FAILURES:\n' + failures.map((f) => ' - ' + f).join('\n')); process.exit(1); }
