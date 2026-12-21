// tests/test-entity-metadata263.mjs — item 4 metadata core tests:
// real 26.3 serializers (44), per-entity index tables from client.jar,
// value helpers (defaults, validation, coercion), and the protocol-777 codec.
import fs from 'node:fs';
import { Reader, Writer } from '../app/js/protocol/buffer.js';
import {
  METADATA_SERIALIZERS263, METADATA_SERIALIZER_BY_ID263, METADATA_SERIALIZER_ID263,
  METADATA_SERIALIZER_COUNT263, SERIALIZER_NAMES263, VARIANT_SERIALIZERS263,
  SHARED_FLAGS263, LIVING_FLAGS263, MOB_FLAGS263, POSE263, POSE_NAMES263,
  DIRECTION263, HUMANOID_ARM263, DYE_COLOR263, DYE_COLOR_NAMES263, VILLAGER_LEVEL263,
  entityMetadataEntries263, entityMetadataClass263, entityMetaIndex263,
  entityMetaField263, entityMetaEntry263, metadataFieldAlias263,
  metadataSerializerName263, metadataDefault263, metadataValidate263,
  metadataCoerce263, entityMetadataData263,
} from '../app/js/world/entityMetadata263.js';
import {
  META_TYPE, META_END, writeMetadataValue777, readMetadataValue777,
  writeEntityMetadata777, readEntityMetadata777, readEntityMetadataTyped777,
  encodeEntityMetadata777, decodeEntityMetadata777, runMetadata777SelfTest,
} from '../app/js/game/entity-metadata-777.js';

let passed = 0, failed = 0;
const fails = [];
function check(name, cond, detail = '') {
  if (cond) { passed++; } else { failed++; fails.push(name + (detail ? ' — ' + detail : '')); }
}
const eq = (name, a, b) => check(name, JSON.stringify(a) === JSON.stringify(b), `got ${JSON.stringify(a)} want ${JSON.stringify(b)}`);
const throws = (fn) => { try { fn(); return false; } catch { return true; } };

const JSON_DATA = JSON.parse(fs.readFileSync(new URL('../app/data/mc263-entity-metadata.json', import.meta.url), 'utf8'));
const ENTITY_REG = JSON.parse(fs.readFileSync(new URL('../app/data/mc263-entities.json', import.meta.url), 'utf8'));

// ---- 1. serializer registry ---------------------------------------------------
{
  const sers = JSON_DATA.serializers;
  eq('44 serializers in data', sers.length, 44);
  check('serializer ids are 0..43', sers.every((s, i) => s.id === i));
  eq('first and last serializers', [sers[0].name, sers[43].name], ['BYTE', 'DYE_COLOR']);
  eq('serializer ids match official list', sers.map((s) => s.name), [...SERIALIZER_NAMES263]);
  eq('module serializer count', METADATA_SERIALIZER_COUNT263, 44);
  check('module list has 44 entries', METADATA_SERIALIZERS263.length === 44);
  check('by id / by name lookups', METADATA_SERIALIZER_BY_ID263[0] === 'BYTE' &&
    METADATA_SERIALIZER_BY_ID263[20] === 'POSE' && METADATA_SERIALIZER_ID263.DYE_COLOR === 43);
  check('metadataSerializerName263 number and name', metadataSerializerName263(9) === 'ROTATIONS' &&
    metadataSerializerName263('villager_data') === 'VILLAGER_DATA' &&
    metadataSerializerName263('OPT_COMPONENT') === 'OPTIONAL_COMPONENT' &&
    metadataSerializerName263('nope') === null && metadataSerializerName263(44) === null);
  check('variant set covers 13 serializers', VARIANT_SERIALIZERS263.size === 13 &&
    VARIANT_SERIALIZERS263.has('CAT_VARIANT') && VARIANT_SERIALIZERS263.has('PAINTING_VARIANT'));
}

// ---- 2. entity hierarchy anchors from 26.3 source ------------------------------
{
  const creeper = JSON_DATA.entities.creeper;
  check('creeper has class', !!creeper && creeper.class === 'net/minecraft/world/entity/monster/Creeper');
  const ent = creeper.entries;
  eq('Entity indices 0..7', ent.slice(0, 8).map((e) => e.serializer),
    ['BYTE', 'INT', 'OPTIONAL_COMPONENT', 'BOOLEAN', 'BOOLEAN', 'BOOLEAN', 'POSE', 'INT']);
  eq('Entity field names 0..7', ent.slice(0, 8).map((e) => metadataFieldAlias263(e.field)),
    ['shared_flags', 'air_supply', 'custom_name', 'custom_name_visible', 'silent', 'no_gravity', 'pose', 'ticks_frozen']);
  eq('LivingEntity indices 8..14', ent.slice(8, 15).map((e) => e.serializer),
    ['BYTE', 'FLOAT', 'PARTICLES', 'BOOLEAN', 'INT', 'INT', 'OPTIONAL_BLOCK_POS']);
  eq('LivingEntity field names 8..14', ent.slice(8, 15).map((e) => metadataFieldAlias263(e.field)),
    ['living_entity_flags', 'health', 'effect_particles', 'effect_ambience', 'arrow_count', 'stinger_count', 'sleeping_pos']);
  check('living flags alias lookup', entityMetaIndex263('creeper', 'living_flags') === 8 &&
    entityMetaIndex263('creeper', 'living_entity_flags') === 8 && entityMetaIndex263('creeper', 'DATA_LIVING_ENTITY_FLAGS') === 8);
  eq('Mob index 15 is BYTE mob flags (26.3 Mob defines only this)', ent.slice(15, 16).map((e) => e.serializer), ['BYTE']);
  eq('Mob field name 15', ent.slice(15, 16).map((e) => metadataFieldAlias263(e.field)), ['mob_flags']);
  eq('creeper fields 16..18', ent.slice(16, 19).map((e) => e.serializer), ['INT', 'BOOLEAN', 'BOOLEAN']);
  eq('creeper field names 16..18', ent.slice(16, 19).map((e) => metadataFieldAlias263(e.field)), ['swell_dir', 'is_powered', 'is_ignited']);
  check('all entries are contiguous indices', creeper.entries.every((e, i) => e.index === i));
  check('creeper SWELL_DIR is INT at 16', (() => {
    const e = entityMetaEntry263('creeper', 'DATA_SWELL_DIR');
    return !!e && e.index === 16 && e.serializer === 'INT';
  })());
  check('creeper IS_POWERED is BOOLEAN at 17', (() => {
    const e = entityMetaEntry263('creeper', 'DATA_IS_POWERED');
    return !!e && e.index === 17 && e.serializer === 'BOOLEAN';
  })());
  check('zombie BABY_ID is BOOLEAN at 16 (AgeableMob layer)', (() => {
    const e = entityMetaEntry263('zombie', 'baby');
    return !!e && e.index === 16 && e.serializer === 'BOOLEAN';
  })());
}

// ---- 3. all 161 registry entities have index tables ---------------------------
{
  let bad = 0, empty = 0, badIdx = 0, badSer = 0;
  for (const e of ENTITY_REG.entities) {
    const t = JSON_DATA.entities[e.name];
    if (!t) { bad++; continue; }
    const entries = entityMetadataEntries263(e.name);
    if (!entries.length) { empty++; continue; }
    if (!entries.every((x, i) => x.index === i)) badIdx++;
    if (!entries.every((x) => x.serializerId === JSON_DATA.serializers.find((s) => s.name === x.serializer)?.id)) badSer++;
  }
  check('all 161 entity names present in data', bad === 0, String(bad));
  check('all 161 entity names have metadata entries', empty === 0, String(empty));
  check('every entry list has contiguous indices', badIdx === 0, String(badIdx));
  check('every entry serializerId matches serializer name', badSer === 0, String(badSer));
  // Representative entities from every item-4 group.
  const spot = [
    ['sheep', 'wool', 18, 'BYTE'],
    ['enderman', 'carry_state', 16, 'OPTIONAL_BLOCK_STATE'],
    ['slime', 'id_size', 18, 'INT'],
    ['wolf', 'health', 9, 'FLOAT'],
    ['wolf', 'owneruuid', 19, 'OPTIONAL_LIVING_ENTITY_REFERENCE'],
    ['wolf', 'collar_color', 21, 'INT'],
    ['wolf', 'variant', 23, 'WOLF_VARIANT'],
    ['villager', 'villager_data', 19, 'VILLAGER_DATA'],
    ['item', 'item', 8, 'ITEM_STACK'],
    ['item_frame', 'item', 9, 'ITEM_STACK'],
    ['item_frame', 'rotation', 10, 'INT'],
    ['painting', 'direction', 8, 'DIRECTION'],
    ['painting', 'painting_variant', 9, 'PAINTING_VARIANT'],
    ['fishing_bobber', 'hooked_entity', 8, 'INT'],
    ['fishing_bobber', 'biting', 9, 'BOOLEAN'],
    ['area_effect_cloud', 'radius', 8, 'FLOAT'],
    ['area_effect_cloud', 'waiting', 9, 'BOOLEAN'],
    ['area_effect_cloud', 'particle', 10, 'PARTICLE'],
    ['leash_knot', 'shared_flags', 0, 'BYTE'],
    ['oak_boat', 'id_hurt', 8, 'INT'],
    ['oak_boat', 'id_paddle_left', 11, 'BOOLEAN'],
    ['chest_minecart', 'id_custom_display_block', 11, 'OPTIONAL_BLOCK_STATE'],
    ['item_display', 'translation', 11, 'VECTOR3'],
    ['item_display', 'billboard_render_constraints', 15, 'BYTE'],
    ['item_display', 'item_stack', 23, 'ITEM_STACK'],
    ['block_display', 'block_state', 23, 'BLOCK_STATE'],
    ['text_display', 'text', 23, 'COMPONENT'],
    ['text_display', 'style_flags', 27, 'BYTE'],
  ];
  for (const [name, field, index, ser] of spot) {
    const found = entityMetaEntry263(name, field);
    check(`${name}.${field} is ${ser} at ${index}`, !!found && found.index === index && found.serializer === ser,
      found ? `${found.index}:${found.serializer}` : 'field absent in table');
  }
  check('slime ID_SIZE keeps the exact 26.3 field name (no DATA_ prefix)', entityMetadataEntries263('slime').find((e) => e.field === 'ID_SIZE')?.serializer === 'INT');
  eq('small table sizes', [entityMetadataEntries263('item').length, entityMetadataEntries263('item_frame').length, entityMetadataEntries263('painting').length, entityMetadataEntries263('fishing_bobber').length, entityMetadataEntries263('area_effect_cloud').length, entityMetadataEntries263('oak_boat').length, entityMetadataEntries263('chest_minecart').length, entityMetadataEntries263('leash_knot').length], [9, 11, 10, 10, 11, 14, 13, 8]);
  check('player resolves to a real class table', entityMetadataEntries263('player').length > 16 &&
    entityMetadataClass263('player') === 'net/minecraft/world/entity/player/Player');
  check('display entities resolve', entityMetadataEntries263('item_display').length > 16 &&
    entityMetadataEntries263('block_display').length > 16 && entityMetadataEntries263('text_display').length > 16);
}

// ---- 4. lookup helpers ---------------------------------------------------------
{
  check('entries accept minecraft: prefix', entityMetadataEntries263('minecraft:creeper').length === entityMetadataEntries263('creeper').length);
  check('entries accept internal class name', entityMetadataEntries263('net/minecraft/world/entity/monster/Creeper').length === entityMetadataEntries263('creeper').length);
  check('unknown entity returns []', entityMetadataEntries263('not_an_entity').length === 0);
  check('non-string returns []', entityMetadataEntries263(null).length === 0 && entityMetadataEntries263(7).length === 0);
  eq('alias DATA_HEALTH_ID', metadataFieldAlias263('DATA_HEALTH_ID'), 'health');
  eq('alias DATA_SHARED_FLAGS_ID', metadataFieldAlias263('DATA_SHARED_FLAGS_ID'), 'shared_flags');
  eq('alias DATA_MOB_FLAGS_ID', metadataFieldAlias263('DATA_MOB_FLAGS_ID'), 'mob_flags');
  eq('alias DATA_ITEM', metadataFieldAlias263('DATA_ITEM'), 'item');
  eq('alias SLEEPING_POS_ID', metadataFieldAlias263('SLEEPING_POS_ID'), 'sleeping_pos');
  const healthIdx = entityMetaIndex263('creeper', 'health');
  check('health is living index 9', healthIdx === 9, String(healthIdx));
  check('lookup by exact field, alias, alias_id, uppercase', entityMetaIndex263('creeper', 'DATA_HEALTH_ID') === 9 &&
    entityMetaIndex263('creeper', 'HEALTH_ID') === 9 && entityMetaIndex263('creeper', 'Health') === 9);
  check('unknown field index is -1', entityMetaIndex263('creeper', 'no_such_field') === -1);
  check('entityMetaField263 returns entry by index', entityMetaField263('creeper', 9)?.serializer === 'FLOAT' &&
    entityMetaField263('creeper', 999) === null && entityMetaField263('creeper', '9')?.index === 9);
  check('entityMetaEntry263 returns entry by alias', entityMetaEntry263('sheep', 'wool')?.index >= 16 ||
    entityMetaEntry263('sheep', 'wool_id')?.index >= 16 || entityMetaEntry263('sheep', 'DATA_WOOL_ID')?.index >= 16);
}

// ---- 5. flag / pose / enum constants -------------------------------------------
{
  eq('shared flag bits', SHARED_FLAGS263, { ON_FIRE: 1, SHIFT_KEY_DOWN: 2, SPRINTING: 8, SWIMMING: 16, INVISIBLE: 32, GLOWING: 64, FALL_FLYING: 128 });
  eq('living flag bits', [LIVING_FLAGS263.IS_USING, LIVING_FLAGS263.OFF_HAND, LIVING_FLAGS263.SPIN_ATTACK, LIVING_FLAGS263.HAND_STATE_MASK], [1, 2, 4, 3]);
  eq('mob flag bits', MOB_FLAGS263, { NO_AI: 1, LEFT_HANDED: 2, AGGRESSIVE: 4 });
  eq('pose count and anchors', [POSE_NAMES263.length, POSE263.STANDING, POSE263.FALL_FLYING, POSE263.CROUCHING, POSE263.SITTING, POSE263.DIGGING, POSE263.SLIDING, POSE263.SHOOTING, POSE263.INHALING], [18, 0, 1, 5, 10, 14, 15, 16, 17]);
  check('pose lowercase alias', POSE263.crouching === 5 && POSE263.using_tongue === 9);
  eq('direction enum', [DIRECTION263.DOWN, DIRECTION263.UP, DIRECTION263.NORTH, DIRECTION263.SOUTH, DIRECTION263.WEST, DIRECTION263.EAST], [0, 1, 2, 3, 4, 5]);
  eq('humanoid arm', [HUMANOID_ARM263.LEFT, HUMANOID_ARM263.RIGHT], [0, 1]);
  eq('dye colours', [DYE_COLOR_NAMES263.length, DYE_COLOR263.WHITE, DYE_COLOR263.RED, DYE_COLOR263.BLACK, DYE_COLOR263.light_blue], [16, 0, 14, 15, 3]);
  eq('villager level bounds', [VILLAGER_LEVEL263.MIN, VILLAGER_LEVEL263.MAX], [1, 5]);
}

// ---- 6. defaults, validation and coercion for all 44 serializers --------------
{
  let badDefault = 0, badCoerce = 0;
  for (const name of SERIALIZER_NAMES263) {
    const d = metadataDefault263(name);
    if (!metadataValidate263(name, d)) badDefault++;
    try {
      if (!metadataValidate263(name, metadataCoerce263(name, d))) badCoerce++;
    } catch { badCoerce++; }
  }
  check('every serializer default validates', badDefault === 0, String(badDefault));
  check('every serializer default coerces and validates', badCoerce === 0, String(badCoerce));

  // Invalid values.
  const bads = [
    ['BYTE', 128], ['BYTE', 1.5], ['BYTE', '1'], ['INT', 2147483648], ['INT', NaN],
    ['FLOAT', Infinity], ['STRING', 5], ['BOOLEAN', 'yes'], ['BOOLEAN', 2],
    ['DIRECTION', 6], ['DIRECTION', -1], ['BLOCK_STATE', -1], ['OPTIONAL_BLOCK_STATE', 0],
    ['OPTIONAL_UNSIGNED_INT', -1], ['POSE', 18], ['POSE', 'nope'], ['DYE_COLOR', 16],
    ['HUMANOID_ARM', 2], ['ITEM_STACK', 'diamond'], ['ITEM_STACK', { count: 1 }],
    ['PARTICLE', 'dust'], ['PARTICLES', 'dust'], ['VILLAGER_DATA', { type: 1 }],
    ['QUATERNION', [1, 2, 3]], ['RESOLVABLE_PROFILE', { uuid: 'bad' }],
    ['OPTIONAL_GLOBAL_POS', { dimension: 'x', x: 1, y: 2, z: 2.5 }],
    ['BLOCK_POS', { x: 1.5, y: 2, z: 3 }], ['CAT_VARIANT', -1],
  ];
  let badAccept = 0;
  for (const [s, v] of bads) if (metadataValidate263(s, v)) badAccept++;
  check('invalid values rejected by validate', badAccept === 0, String(badAccept));

  // Coercion.
  eq('coerce BOOLEAN 0/1', [metadataCoerce263('BOOLEAN', 1), metadataCoerce263('BOOLEAN', 0)], [true, false]);
  eq('coerce BYTE from boolean', metadataCoerce263('BYTE', true), 1);
  eq('coerce FLOAT rounds to f32', metadataCoerce263('FLOAT', 0.1), Math.fround(0.1));
  eq('coerce vec from array', metadataCoerce263('ROTATIONS', [1, 2, 3]), { x: 1, y: 2, z: 3 });
  eq('coerce BLOCK_POS truncates integers', metadataCoerce263('BLOCK_POS', [1.9, 64, -2]), { x: 1, y: 64, z: -2 });
  eq('coerce DIRECTION names and object', [metadataCoerce263('DIRECTION', 'south'), metadataCoerce263('DIRECTION', { id: 4 }), metadataCoerce263('DIRECTION', '1')], [3, 4, 1]);
  eq('coerce POSE names', [metadataCoerce263('POSE', 'CROUCHING'), metadataCoerce263('POSE', 'spin_attack'), metadataCoerce263('POSE', 10)], [5, 4, 10]);
  eq('coerce DYE_COLOR names', [metadataCoerce263('DYE_COLOR', 'red'), metadataCoerce263('DYE_COLOR', 'LIGHT_BLUE')], [14, 3]);
  eq('coerce HUMANOID_ARM', [metadataCoerce263('HUMANOID_ARM', 'left'), metadataCoerce263('HUMANOID_ARM', 'RIGHT')], [0, 1]);
  eq('coerce PARTICLE from number', metadataCoerce263('PARTICLE', 7), { id: 7 });
  eq('coerce PARTICLES null to []', metadataCoerce263('PARTICLES', null), []);
  eq('coerce OPTIONAL_BLOCK_STATE 0 to null', metadataCoerce263('OPTIONAL_BLOCK_STATE', 0), null);
  eq('coerce OPTIONAL_BLOCK_STATE object', metadataCoerce263('OPTIONAL_BLOCK_STATE', { id: 55 }), 55);
  eq('coerce OPTIONAL_COMPONENT undefined to null', metadataCoerce263('OPTIONAL_COMPONENT', undefined), null);
  eq('coerce COMPONENT object copy', metadataCoerce263('COMPONENT', { text: 'Hi', bold: true }), { text: 'Hi', bold: true });
  eq('coerce ITEM_STACK local stack to slot-ish', metadataCoerce263('ITEM_STACK', { id: 5, count: 2, damage: 0 }), { count: 2, id: 5, damage: 0 });
  eq('coerce ITEM_STACK empty to null', metadataCoerce263('ITEM_STACK', { count: 0 }), null);
  eq('coerce ITEM_STACK slot shape', metadataCoerce263('ITEM_STACK', { count: 2, id: 5, added: [], removed: [] }), { count: 2, id: 5, added: [], removed: [] });
  eq('coerce OPTIONAL_LIVING_ENTITY_REFERENCE uuid lower', metadataCoerce263('OPTIONAL_LIVING_ENTITY_REFERENCE', '12345678-1234-5678-1234-567812345678'.toUpperCase()), '12345678-1234-5678-1234-567812345678');
  eq('coerce OPTIONAL_LIVING_ENTITY_REFERENCE entity id', metadataCoerce263('OPTIONAL_LIVING_ENTITY_REFERENCE', 42), 42);
  eq('coerce VILLAGER_DATA defaults', metadataCoerce263('VILLAGER_DATA', { type: 2 }), { type: 2, profession: 0, level: 1 });
  eq('coerce OPTIONAL_GLOBAL_POS', metadataCoerce263('OPTIONAL_GLOBAL_POS', { dimension: 'minecraft:the_nether', x: 1, y: 2, z: 3 }), { dimension: 'minecraft:the_nether', x: 1, y: 2, z: 3 });
  eq('coerce QUATERNION', metadataCoerce263('QUATERNION', [0, 0, 0, 1]), { x: 0, y: 0, z: 0, w: 1 });
  eq('coerce RESOLVABLE_PROFILE name only', metadataCoerce263('RESOLVABLE_PROFILE', 'Alex'), { uuid: '00000000-0000-0000-0000-000000000000', name: 'Alex', properties: [] });
  eq('coerce CAT_VARIANT name and id', [metadataCoerce263('CAT_VARIANT', 3), metadataCoerce263('CAT_VARIANT', 'minecraft:black')], [3, 'black']);
  eq('coerce enum state', metadataCoerce263('SNIFFER_STATE', 2), 2);
  eq('coerce LONG safe bigint', metadataCoerce263('LONG', 123n), 123);
  check('coerce throws for impossible values', throws(() => metadataCoerce263('BYTE', 999)) &&
    throws(() => metadataCoerce263('BOOLEAN', 'yes')) && throws(() => metadataCoerce263('POSE', 'moonwalk')) &&
    throws(() => metadataCoerce263('ITEM_STACK', 'diamond')) && throws(() => metadataCoerce263('NOPE', 1)));
  check('default objects are fresh copies', (() => {
    const a = metadataDefault263('PARTICLES'); a.push({ id: 1 });
    return metadataDefault263('PARTICLES').length === 0;
  })());
}

// ---- 7. 777 value codec: all 44 serializers, aliases, edge values --------------
const SAMPLES = {
  BYTE: -128, INT: -2147483648, LONG: -1234567890123, FLOAT: 0.25, STRING: 'héllo',
  COMPONENT: { text: 'Hi', bold: true }, OPTIONAL_COMPONENT: null, ITEM_STACK: null,
  BOOLEAN: false, ROTATIONS: { x: -1.5, y: 0, z: 2.25 }, BLOCK_POS: { x: -30000000, y: 255, z: 29999999 },
  OPTIONAL_BLOCK_POS: null, DIRECTION: 5, OPTIONAL_LIVING_ENTITY_REFERENCE: null,
  BLOCK_STATE: 35723, OPTIONAL_BLOCK_STATE: null, PARTICLE: { id: 12 }, PARTICLES: [],
  VILLAGER_DATA: { type: 4, profession: 12, level: 5 }, OPTIONAL_UNSIGNED_INT: null,
  POSE: 17, CAT_VARIANT: 10, CAT_SOUND_VARIANT: 2, COW_VARIANT: 1, COW_SOUND_VARIANT: 0,
  WOLF_VARIANT: 7, WOLF_SOUND_VARIANT: 3, FROG_VARIANT: 2, PIG_VARIANT: 0, PIG_SOUND_VARIANT: 1,
  CHICKEN_VARIANT: 2, CHICKEN_SOUND_VARIANT: 0, ZOMBIE_NAUTILUS_VARIANT: 1,
  OPTIONAL_GLOBAL_POS: null, PAINTING_VARIANT: 50, SNIFFER_STATE: 4, ARMADILLO_STATE: 3,
  COPPER_GOLEM_STATE: 2, WEATHERING_COPPER_STATE: 3, VECTOR3: { x: 1.5, y: -2.5, z: 3.5 },
  QUATERNION: { x: 0, y: Math.fround(0.5), z: 0, w: Math.fround(0.8660254) },
  RESOLVABLE_PROFILE: { uuid: '12345678-1234-5678-1234-567812345678', name: 'Alex', properties: [{ name: 'textures', value: 'abc' }] },
  HUMANOID_ARM: 1, DYE_COLOR: 15,
};
const SAMPLES_NONNULL = {
  OPTIONAL_COMPONENT: 'Named', ITEM_STACK: { count: 3, id: 9, added: [], removed: [] },
  OPTIONAL_BLOCK_POS: { x: 1, y: 64, z: -2 },
  OPTIONAL_LIVING_ENTITY_REFERENCE: '12345678-1234-5678-1234-567812345678',
  OPTIONAL_BLOCK_STATE: 1234, OPTIONAL_UNSIGNED_INT: 4000000000,
  OPTIONAL_GLOBAL_POS: { dimension: 'minecraft:overworld', x: -5, y: 70, z: 12 },
  PARTICLE: { id: 12 }, PARTICLES: [{ id: 12 }, { id: 12 }],
  COMPONENT: 'Plain text', BOOLEAN: true, BYTE: 127, INT: 2147483647, FLOAT: 1.5,
  LONG: 1234567890123, POSE: 5, RESOLVABLE_PROFILE: {
    uuid: '12345678-1234-5678-1234-567812345678', name: 'Steve',
    properties: [{ name: 'textures', value: 'abc' }, { name: 'signed', value: 'def', signature: 'sig' }],
  },
};
{
  const closeNum = (a, b) => (typeof a === 'number' && typeof b === 'number') ? Math.fround(a) === Math.fround(b) : a === b;
  const deep = (a, b) => {
    if (closeNum(a, b)) return true;
    if (a === null || b === null || a === undefined || b === undefined) return a === b;
    if (Array.isArray(a) || Array.isArray(b)) return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, i) => deep(x, b[i]));
    if (typeof a === 'object' && typeof b === 'object') {
      const ka = Object.keys(a), kb = Object.keys(b);
      return ka.length === kb.length && ka.every((k) => deep(a[k], b[k]));
    }
    return false;
  };
  let rtBad = 0;
  for (const name of SERIALIZER_NAMES263) {
    let ok = false;
    try {
      const bytes = writeMetadataValue777(new Writer(), name, SAMPLES[name]).build();
      const r = new Reader(bytes);
      const back = readMetadataValue777(r, name);
      ok = r.remaining() === 0 && deep(back, SAMPLES[name]);
    } catch (e) { ok = false; }
    if (!ok) rtBad++;
  }
  check('all 44 serializer base samples round trip (incl. nulls)', rtBad === 0, String(rtBad));
  let rtBad2 = 0;
  for (const [name, sample] of Object.entries(SAMPLES_NONNULL)) {
    let ok = false;
    try {
      const bytes = writeMetadataValue777(new Writer(), name, sample).build();
      const r = new Reader(bytes);
      const back = readMetadataValue777(r, name);
      ok = r.remaining() === 0 && deep(back, sample);
    } catch (e) { ok = false; }
    if (!ok) rtBad2++;
  }
  check('non-null optional/variant/component samples round trip', rtBad2 === 0, String(rtBad2));

  // Serializer can be passed by real id or name.
  const idBytes = writeMetadataValue777(new Writer(), 3, 2.5).build();
  check('serializer by real id (3 FLOAT)', readMetadataValue777(new Reader(idBytes), 3) === 2.5);
  // Legacy aliases accepted on write and read.
  check('legacy alias NBT -> COMPONENT', readMetadataValue777(new Reader(writeMetadataValue777(new Writer(), 'NBT', 'Hi').build()), 'COMPONENT') === 'Hi');
  check('legacy alias SLOT -> ITEM_STACK', deep(readMetadataValue777(new Reader(writeMetadataValue777(new Writer(), 'SLOT', { count: 1, id: 4, added: [], removed: [] }).build()), 'ITEM_STACK'), { count: 1, id: 4, added: [], removed: [] }));
  check('legacy alias VARINT -> INT', readMetadataValue777(new Reader(writeMetadataValue777(new Writer(), 'VARINT', 300).build()), 'INT') === 300);
  check('legacy alias OPT_VARINT -> OPTIONAL_UNSIGNED_INT', readMetadataValue777(new Reader(writeMetadataValue777(new Writer(), 'OPT_VARINT', 7).build()), 'OPTIONAL_UNSIGNED_INT') === 7);
  for (const [alias, real] of Object.entries({ VARINT: 1, BOOL: 8, ROTATION: 9, POSITION: 10, OPT_POSITION: 11, OPT_UUID: 13, BLOCKSTATE: 14, OPT_BLOCKSTATE: 15, NBT: 5, SLOT: 7, OPT_VARINT: 19, OPT_COMPONENT: 6, PARTICLE: 16, VILLAGER_DATA: 18, POSE: 20 })) {
    check(`alias ${alias} -> ${real}`, META_TYPE[alias] === real);
  }

  // Wire-byte spot checks.
  eq('BYTE -128 wire byte', [...writeMetadataValue777(new Writer(), 'BYTE', -128).build()], [0x80]);
  eq('INT 300 varint', [...writeMetadataValue777(new Writer(), 'INT', 300).build()], [0xac, 0x02]);
  eq('BOOLEAN true one byte', [...writeMetadataValue777(new Writer(), 'BOOLEAN', true).build()], [1]);
  eq('ITEM_STACK null is count 0', [...writeMetadataValue777(new Writer(), 'ITEM_STACK', null).build()], [0]);
  eq('OPTIONAL_BLOCK_STATE null is varint 0', [...writeMetadataValue777(new Writer(), 'OPTIONAL_BLOCK_STATE', null).build()], [0]);
  eq('OPTIONAL_UNSIGNED_INT null is 0, value 0 is 1', [
    [...writeMetadataValue777(new Writer(), 'OPTIONAL_UNSIGNED_INT', null).build()][0],
    [...writeMetadataValue777(new Writer(), 'OPTIONAL_UNSIGNED_INT', 0).build()][0],
  ], [0, 1]);
  eq('OPTIONAL_COMPONENT null is NBT END tag 0', [...writeMetadataValue777(new Writer(), 'OPTIONAL_COMPONENT', null).build()], [0]);
  eq('COMPONENT string is anonymous NBT compound text', (() => {
    const b = [...writeMetadataValue777(new Writer(), 'COMPONENT', 'Hi').build()];
    return [b[0], b[b.length - 1]];
  })(), [10, 0]);
  eq('DIRECTION 5 and POSE 17 single varint bytes', [
    [...writeMetadataValue777(new Writer(), 'DIRECTION', 5).build()][0],
    [...writeMetadataValue777(new Writer(), 'POSE', 17).build()][0],
  ], [5, 17]);
  check('unknown serializer throws on write and read', throws(() => writeMetadataValue777(new Writer(), 99, 1)) &&
    throws(() => readMetadataValue777(new Reader(new Uint8Array([0])), 99)) &&
    throws(() => writeMetadataValue777(new Writer(), 'BOGUS', 1)));
  check('PARTICLE extra data needs hook', throws(() => writeMetadataValue777(new Writer(), 'PARTICLE', { id: 3, color: 5 })) &&
    (() => {
      const w = new Writer();
      writeMetadataValue777(w, 'PARTICLE', { id: 3, color: 5 }, {
        writeParticleData: (ww, p) => ww.i32(p.color),
        readParticleData: (rr) => ({ color: rr.i32() }),
      });
      const back = readMetadataValue777(new Reader(w.build()), 'PARTICLE', { readParticleData: (rr) => ({ color: rr.i32() }) });
      return back.id === 3 && back.color === 5;
    })());
  check('variant name resolves through the real 26.3 registry and opts.variants overrides it', (() => {
    const id = readMetadataValue777(new Reader(writeMetadataValue777(new Writer(), 'CAT_VARIANT', 'black').build()), 'CAT_VARIANT');
    const w = new Writer();
    writeMetadataValue777(w, 'CAT_VARIANT', 'black', { variants: { black: 5 } });
    const over = readMetadataValue777(new Reader(w.build()), 'CAT_VARIANT');
    return id === 1 && over === 5;
  })());
}

// ---- 8. entity metadata frame encode/decode ------------------------------------
{
  const idx = (f) => entityMetaEntry263('creeper', f).index;
  const meta = {
    shared_flags: SHARED_FLAGS263.SPRINTING,
    air_supply: 150,
    custom_name: 'Boom',
    custom_name_visible: true,
    silent: false,
    no_gravity: false,
    pose: POSE263.CROUCHING,
    ticks_frozen: 12,
    living_flags: LIVING_FLAGS263.IS_USING | LIVING_FLAGS263.OFF_HAND,
    health: 12.5,
    effect_particles: [],
    effect_ambience: false,
    arrow_count: 2,
    stinger_count: 0,
    sleeping_pos: null,
    mob_flags: MOB_FLAGS263.LEFT_HANDED | MOB_FLAGS263.AGGRESSIVE,
    swell_dir: 1,
    is_powered: true,
    is_ignited: false,
  };
  const bytes = encodeEntityMetadata777(meta, 'creeper');
  check('frame ends with 0xff', bytes[bytes.length - 1] === 0xff);
  const back = decodeEntityMetadata777(bytes, 'creeper');
  check('frame round trip all 19 creeper fields', Object.keys(back).length === 19 &&
    back[idx('shared_flags')] === 8 && back[idx('air_supply')] === 150 &&
    back[idx('custom_name')] === 'Boom' && back[idx('custom_name_visible')] === true &&
    back[idx('silent')] === false && back[idx('no_gravity')] === false &&
    back[idx('pose')] === 5 && back[idx('ticks_frozen')] === 12 &&
    back[idx('living_flags')] === 3 && back[idx('health')] === 12.5 &&
    deepArr(back[idx('effect_particles')]) && back[idx('effect_ambience')] === false &&
    back[idx('arrow_count')] === 2 && back[idx('stinger_count')] === 0 &&
    back[idx('sleeping_pos')] === null && back[idx('mob_flags')] === 6 &&
    back[idx('swell_dir')] === 1 && back[idx('is_powered')] === true && back[idx('is_ignited')] === false,
    JSON.stringify(back));
  function deepArr(a) { return Array.isArray(a) && a.length === 0; }

  // Numeric keys and order.
  const bytes2 = encodeEntityMetadata777({ 1: 77, 0: 3 }, 'creeper');
  eq('numeric keys written sorted by index', [...bytes2.slice(0, 4)], [0, 0, 3, 1]);
  check('numeric keys round trip', (() => { const b = decodeEntityMetadata777(bytes2, 'creeper'); return b[0] === 3 && b[1] === 77; })());

  // Typed reader.
  const typed = readEntityMetadataTyped777(new Reader(encodeEntityMetadata777({ shared_flags: 1, health: 4.5 }, 'creeper')), 'creeper');
  check('typed reader returns type/serializer/value', typed[idx('shared_flags')].type === 0 &&
    typed[idx('shared_flags')].serializer === 'BYTE' && typed[idx('shared_flags')].value === 1 &&
    typed[idx('health')].type === 3 && typed[idx('health')].serializer === 'FLOAT' && typed[idx('health')].value === 4.5);

  // Empty frame.
  check('empty frame round trip', (() => { const b = encodeEntityMetadata777({}, 'creeper'); return b.length === 1 && b[0] === 0xff && Object.keys(decodeEntityMetadata777(b, 'creeper')).length === 0; })());

  // Validation failures.
  check('serializer mismatch throws for known index', (() => {
    const w = new Writer();
    w.u8(idx('shared_flags')).varint(1).varint(5).u8(META_END);
    return throws(() => readEntityMetadata777(new Reader(w.build()), 'creeper'));
  })());
  check('unknown index throws for known entity', (() => throws(() => writeEntityMetadata777(new Writer(), { 250: 1 }, 'creeper')) &&
    (() => { const w = new Writer(); w.u8(250).varint(0).i8(1).u8(META_END); return throws(() => readEntityMetadata777(new Reader(w.build()), 'creeper')); })()));
  check('unknown field alias throws', throws(() => writeEntityMetadata777(new Writer(), { no_such_field: 1 }, 'creeper')));
  check('duplicate numeric+alias index throws', throws(() => writeEntityMetadata777(new Writer(), { [idx('health')]: 1, health: 2 }, 'creeper')));
  check('out of range index throws', throws(() => writeEntityMetadata777(new Writer(), { 255: 1 }, 'creeper')));
  check('bad type value throws on write', throws(() => writeEntityMetadata777(new Writer(), { baby: 'yes' }, 'creeper')));
  check('unknown wire serializer type throws', (() => {
    const w = new Writer(); w.u8(0).varint(44).u8(META_END);
    return throws(() => readEntityMetadata777(new Reader(w.build()), 'creeper'));
  })());
  check('lenient mode accepts unknown entity name', (() => {
    const w = new Writer(); w.u8(0).varint(0).i8(9).u8(META_END);
    const b = readEntityMetadata777(new Reader(w.build()), 'not_an_entity', { lenient: true });
    return b[0] === 9;
  })());
  check('frame from class name works', (() => {
    const b = decodeEntityMetadata777(encodeEntityMetadata777({ health: 3.5 }, 'net/minecraft/world/entity/monster/Creeper'), 'creeper');
    return b[9] === 3.5;
  })());
  check('frame for player health (index 9) works', (() => {
    const b = decodeEntityMetadata777(encodeEntityMetadata777({ health: 20, pose: 'STANDING' }, 'player'), 'player');
    return b[9] === 20 && b[6] === 0;
  })());
  // Partial frame (one field) applies cleanly.
  const partial = decodeEntityMetadata777(encodeEntityMetadata777({ shared_flags: SHARED_FLAGS263.ON_FIRE }, 'creeper'), 'creeper');
  check('partial frame carries only shared flags index', Object.keys(partial).length === 1 && partial[0] === 1);
  // Alias flag field: entityMetaEntry263 finds shared flags by 'flags'
  check('flags alias resolves to index 0', entityMetaIndex263('creeper', 'flags') === 0);
  // Item entity real index: DATA_ITEM at 8 (ITEM_STACK).
  const itemIdx = entityMetaIndex263('item', 'item');
  check('item DATA_ITEM is ITEM_STACK at 8', itemIdx === 8 && entityMetaField263('item', itemIdx).serializer === 'ITEM_STACK');
  const itemFrame = decodeEntityMetadata777(encodeEntityMetadata777({
    item: { count: 1, id: 5, added: [], removed: [] }, rotation: 6,
  }, 'item_frame'), 'item_frame');
  check('item_frame item+rotation frame', itemFrame[entityMetaIndex263('item_frame', 'item')].id === 5 &&
    itemFrame[entityMetaIndex263('item_frame', 'rotation')] === 6);
}

// ---- 9. self test ---------------------------------------------------------------
{
  const st = runMetadata777SelfTest();
  check('self test has no failures', st.failed.length === 0, st.failed.join('; '));
  check('self test covers 44 round trips + nulls + frame checks', st.passed === st.total && st.total >= 57, `${st.passed}/${st.total}`);
  check('data module identity', entityMetadataData263().serializers.length === 44);
}

console.log(`entity-metadata263: ${passed} passed, ${failed} failed`);
if (failed) { for (const f of fails.slice(0, 25)) console.log('FAIL ' + f); process.exit(1); }
