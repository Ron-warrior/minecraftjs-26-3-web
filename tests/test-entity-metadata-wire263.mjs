// tests/test-entity-metadata-wire263.mjs — protocol 777 entity metadata wire tests.
//
// Covers the real 26.3 44-serializer metadata list on packet 0x65
// (set_entity_data): per-entity index tables, all serializer codecs, the 0xff
// terminator, error paths, the play-codec schema and the legacy 1.8 decoder.
import { readFileSync, existsSync } from 'node:fs';
import { Reader, Writer } from '../app/js/protocol/buffer.js';
import { decodePacket } from '../app/js/protocol/packets.js';
import { PLAY_CLIENT_IDS } from '../app/js/protocol/proto-modern.js';
import {
  PLAY_FIELDS_777, decodePlay777, encodeSetEntityData777, writeType777, readType777,
  runPlayCodec777SelfTest,
} from '../app/js/protocol/play-codec-777.js';
import {
  META_TYPE, META_SERIALIZER_COUNT, META_END, readMetadataValue777, writeMetadataValue777,
  writeEntityMetadata777, readEntityMetadata777, readEntityMetadataTyped777,
  encodeEntityMetadata777, decodeEntityMetadata777, runMetadata777SelfTest,
} from '../app/js/game/entity-metadata-777.js';
import {
  METADATA_SERIALIZERS263, METADATA_SERIALIZER_ID263, entityMetadataEntries263,
  entityMetaField263, entityMetaIndex263, metadataSerializerName263,
} from '../app/js/world/entityMetadata263.js';

const root = new URL('../', import.meta.url);
const read = (p) => readFileSync(new URL(p, root), 'utf8');
let passed = 0, failed = 0;
function ok(name, cond, detail = '') {
  if (cond) { passed++; console.log('ok   ' + name); }
  else { failed++; console.log('FAIL ' + name + (detail ? ' — ' + detail : '')); }
}
function eq(name, got, want) {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  ok(name, g === w, 'got ' + g + ' want ' + w);
}
function near(a, b) { return typeof a === 'number' && typeof b === 'number' ? Math.abs(a - b) < 1e-5 : a === b; }
function deepNear(a, b, path = '') {
  if (typeof a === 'number' && typeof b === 'number') return near(a, b);
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a), kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  for (const k of ka) if (!deepNear(a[k], b[k], path + '.' + k)) return false;
  return true;
}

// ---- 1. serializer registry: 44 real 26.3 ids/names ------------------------
{
  const doc = JSON.parse(read('app/data/mc263-entity-data-serializers.json'));
  eq('44 serializers in the data table', doc.serializers.length, 44);
  ok('META_SERIALIZER_COUNT is 44', META_SERIALIZER_COUNT === 44);
  let bad = 0;
  for (const s of doc.serializers) {
    if (META_TYPE[s.name] !== s.id) bad++;
    if (METADATA_SERIALIZER_ID263[s.name] !== s.id) bad++;
    if (metadataSerializerName263(s.id) !== s.name) bad++;
  }
  ok('META_TYPE and the world module match all 44 real ids', bad === 0, 'bad=' + bad);
  ok('real id anchors: BYTE 0, INT 1, COMPONENT 5, ITEM_STACK 7, BOOLEAN 8, POSE 20, DYE_COLOR 43',
    META_TYPE.BYTE === 0 && META_TYPE.INT === 1 && META_TYPE.COMPONENT === 5 &&
    META_TYPE.ITEM_STACK === 7 && META_TYPE.BOOLEAN === 8 && META_TYPE.POSE === 20 && META_TYPE.DYE_COLOR === 43);
  ok('legacy aliases point at the real ids',
    META_TYPE.VARINT === 1 && META_TYPE.BOOL === 8 && META_TYPE.ROTATION === 9 &&
    META_TYPE.POSITION === 10 && META_TYPE.OPT_POSITION === 11 && META_TYPE.OPT_UUID === 13 &&
    META_TYPE.BLOCKSTATE === 14 && META_TYPE.OPT_BLOCKSTATE === 15 && META_TYPE.NBT === 5 &&
    META_TYPE.SLOT === 7 && META_TYPE.OPT_VARINT === 19 && META_TYPE.OPT_COMPONENT === 6);
  ok('old provisional ids are gone (VARINT is not SLOT, BOOL is not 7)',
    META_TYPE.SLOT === 7 && META_TYPE.BOOLEAN === 8 && META_TYPE.INT === 1);
  eq('44 names in METADATA_SERIALIZERS263', METADATA_SERIALIZERS263.map((s) => s.name), doc.serializers.map((s) => s.name));
}

// ---- 2. Writer.varlong / Reader.varlong -----------------------------------
{
  for (const v of [0, 1, 127, 128, 123456789, -1, -123456789]) {
    const w = new Writer(); w.varlong(v);
    ok('buffer varlong roundtrip ' + v, Number(new Reader(w.build()).varlong()) === v);
  }
  const w = new Writer(); w.varlong(1234567890123n);
  ok('buffer varlong bigint', new Reader(w.build()).varlong() === 1234567890123n);
}

// ---- 3. every serializer value round trip ----------------------------------
const UUID = '12345678-1234-5678-1234-567812345678';
const SAMPLE = {
  BYTE: -5, INT: 300, LONG: 1234567890123, FLOAT: 1.5, STRING: 'hello',
  COMPONENT: 'Hello', OPTIONAL_COMPONENT: 'Named',
  ITEM_STACK: { count: 2, id: 5, added: [], removed: [] },
  BOOLEAN: true, ROTATIONS: { x: 10, y: 20, z: 30 },
  BLOCK_POS: { x: 10, y: 64, z: -5 }, OPTIONAL_BLOCK_POS: { x: 1, y: 2, z: 3 },
  DIRECTION: 3, OPTIONAL_LIVING_ENTITY_REFERENCE: UUID,
  BLOCK_STATE: 1234, OPTIONAL_BLOCK_STATE: 77,
  PARTICLE: { id: 12 }, PARTICLES: [{ id: 12 }, { id: 12 }],
  VILLAGER_DATA: { type: 1, profession: 2, level: 3 },
  OPTIONAL_UNSIGNED_INT: 9, POSE: 5,
  CAT_VARIANT: 1, CAT_SOUND_VARIANT: 2, COW_VARIANT: 3, COW_SOUND_VARIANT: 4,
  WOLF_VARIANT: 5, WOLF_SOUND_VARIANT: 6, FROG_VARIANT: 7, PIG_VARIANT: 8,
  PIG_SOUND_VARIANT: 9, CHICKEN_VARIANT: 10, CHICKEN_SOUND_VARIANT: 11,
  ZOMBIE_NAUTILUS_VARIANT: 12,
  OPTIONAL_GLOBAL_POS: { dimension: 'overworld', x: 1, y: 2, z: 3 },
  PAINTING_VARIANT: 34, SNIFFER_STATE: 2, ARMADILLO_STATE: 1,
  COPPER_GOLEM_STATE: 1, WEATHERING_COPPER_STATE: 1,
  VECTOR3: { x: 1, y: 2, z: 3 }, QUATERNION: { x: 0, y: 0, z: 0, w: 1 },
  RESOLVABLE_PROFILE: { uuid: UUID, name: 'Steve', properties: [{ name: 'textures', value: 'abc' }] },
  HUMANOID_ARM: 1, DYE_COLOR: 4,
};
{
  let bad = 0;
  for (const s of METADATA_SERIALIZERS263) {
    const w = new Writer();
    writeMetadataValue777(w, s.id, SAMPLE[s.name], {});
    const back = readMetadataValue777(new Reader(w.build()), s.id, {});
    if (!deepNear(back, SAMPLE[s.name])) {
      bad++;
      console.log('  serializer mismatch ' + s.name + ': got ' + JSON.stringify(back));
    }
  }
  ok('all 44 serializers round trip with real wire value shapes', bad === 0, 'bad=' + bad);
  const NULLS = ['OPTIONAL_COMPONENT', 'OPTIONAL_BLOCK_POS', 'OPTIONAL_LIVING_ENTITY_REFERENCE',
    'OPTIONAL_BLOCK_STATE', 'OPTIONAL_UNSIGNED_INT', 'OPTIONAL_GLOBAL_POS'];
  let nullBad = 0;
  for (const name of NULLS) {
    const w = new Writer();
    writeMetadataValue777(w, name, null, {});
    if (readMetadataValue777(new Reader(w.build()), name, {}) !== null) nullBad++;
  }
  ok('optional serializers encode null cleanly', nullBad === 0, 'bad=' + nullBad);
  let threw = false;
  try { writeMetadataValue777(new Writer(), 99, 1, {}); } catch (e) { threw = /Unknown 26\.3 metadata serializer/.test(e.message); }
  ok('unknown serializer id is rejected', threw);
}

// ---- 4. per-entity metadata frames (real 26.3 index tables) ----------------
{
  ok('real Entity anchors: 0 BYTE flags, 1 INT air, 2 OPTIONAL_COMPONENT name, 6 POSE, 7 INT frozen',
    entityMetaIndex263('player', 'DATA_SHARED_FLAGS_ID') === 0 &&
    entityMetaField263('player', 1).serializer === 'INT' &&
    entityMetaField263('player', 2).serializer === 'OPTIONAL_COMPONENT' &&
    entityMetaField263('player', 6).serializer === 'POSE' &&
    entityMetaField263('player', 7).serializer === 'INT');
  ok('real LivingEntity health is index 9 FLOAT; Mob flags 15 BYTE; creeper swell 16 INT / powered 17 BOOLEAN',
    entityMetaIndex263('creeper', 'health') === 9 &&
    entityMetaField263('creeper', 9).serializer === 'FLOAT' &&
    entityMetaField263('creeper', 15).field === 'DATA_MOB_FLAGS_ID' && entityMetaField263('creeper', 15).serializer === 'BYTE' &&
    entityMetaField263('creeper', 16).field === 'DATA_SWELL_DIR' && entityMetaField263('creeper', 16).serializer === 'INT' &&
    entityMetaField263('creeper', 17).serializer === 'BOOLEAN');
  ok('real baby flag: sheep index 16 DATA_BABY_ID BOOLEAN, wool index 18 BYTE; player hand 15 HUMANOID_ARM',
    entityMetaIndex263('sheep', 'baby') === 16 && entityMetaField263('sheep', 16).serializer === 'BOOLEAN' &&
    entityMetaField263('sheep', 18).field === 'DATA_WOOL_ID' && entityMetaField263('sheep', 18).serializer === 'BYTE' &&
    entityMetaField263('player', 15).serializer === 'HUMANOID_ARM');
  ok('real other-entity anchors: item stack 8, item_frame item 9 / rotation 10, display transform 11..14, cloud radius 8',
    entityMetaField263('item', 8).field === 'DATA_ITEM' && entityMetaField263('item', 8).serializer === 'ITEM_STACK' &&
    entityMetaField263('item_frame', 8).serializer === 'DIRECTION' && entityMetaField263('item_frame', 9).serializer === 'ITEM_STACK' &&
    entityMetaField263('item_frame', 10).serializer === 'INT' &&
    entityMetaField263('item_display', 11).serializer === 'VECTOR3' && entityMetaField263('item_display', 13).serializer === 'QUATERNION' &&
    entityMetaField263('area_effect_cloud', 8).field === 'DATA_RADIUS' && entityMetaField263('fishing_bobber', 9).field === 'DATA_BITING');
  ok('player health alias resolves to index 9', entityMetaIndex263('player', 'health') === 9);

  const ENTITIES = ['creeper', 'sheep', 'item_frame', 'item_display', 'fishing_bobber', 'area_effect_cloud', 'player'];
  for (const name of ENTITIES) {
    const entries = entityMetadataEntries263(name);
    ok(name + ': has real metadata entries', entries.length > 0, 'n=' + entries.length);
    ok(name + ': entries are contiguous 0..N-1 with valid serializers',
      entries.every((e, i) => e.index === i && typeof e.serializer === 'string' &&
        METADATA_SERIALIZER_ID263[e.serializer] === e.serializerId));
    const meta = {};
    for (const e of entries) meta[e.index] = SAMPLE[e.serializer];
    const bytes = encodeEntityMetadata777(meta, name, {});
    const back = decodeEntityMetadata777(bytes, name, {});
    ok(name + ': full metadata frame round trips (' + entries.length + ' fields)',
      deepNear(back, meta), JSON.stringify(back).slice(0, 180));
    const typed = readEntityMetadataTyped777(new Reader(bytes), name, {});
    ok(name + ': typed frame carries the real serializer per index',
      entries.every((e) => typed[e.index] && typed[e.index].serializer === e.serializer &&
        typed[e.index].type === e.serializerId && typed[e.index].value !== undefined));
    const w = new Writer();
    writeEntityMetadata777(w, meta, name, {});
    ok(name + ': frame ends with 0xff', w.build()[w.build().length - 1] === META_END);
    // alias keys work too
    const aliasMeta = { health: 12.5 };
    const aliasBack = decodeEntityMetadata777(encodeEntityMetadata777(aliasMeta, 'creeper', {}), 'creeper', {});
    ok(name === 'creeper' ? aliasBack[9] === 12.5 : true, 'creeper alias health -> index 9');
  }
  // serializer mismatch and out-of-range index errors
  let mismatch = false;
  try {
    const w = new Writer(); w.u8(0).varint(META_TYPE.INT).varint(7).u8(0xff);
    readEntityMetadata777(new Reader(w.build()), 'creeper', {});
  } catch (e) { mismatch = /Invalid metadata serializer at index 0/.test(e.message); }
  ok('serializer mismatch against the entity table is rejected', mismatch);
  let unknownIdx = false;
  try { encodeEntityMetadata777({ 200: 1 }, 'creeper', {}); } catch (e) { unknownIdx = /Unknown metadata index 200/.test(e.message); }
  ok('unknown metadata index for an entity is rejected', unknownIdx);
}

// ---- 5. play-codec-777 set_entity_data (0x65) ------------------------------
{
  ok('SET_ENTITY_DATA is packet 0x65 in proto-modern', PLAY_CLIENT_IDS.SET_ENTITY_DATA === 0x65);
  ok('PLAY_FIELDS_777 has a real set_entity_data table',
    Array.isArray(PLAY_FIELDS_777.set_entity_data) && PLAY_FIELDS_777.set_entity_data[0][1].length === 2);
  const entries = entityMetadataEntries263('creeper');
  const meta = {};
  for (const e of entries) meta[e.index] = SAMPLE[e.serializer];
  const body = encodeSetEntityData777(4242, meta, 'creeper');
  const p = decodePlay777(PLAY_CLIENT_IDS.SET_ENTITY_DATA, body);
  ok('decodePlay777 decodes set_entity_data with id 4242 and typed entries',
    p.name === 'set_entity_data' && p.packetId === 0x65 && p.fields.entityId === 4242 &&
    p.fields.metadata.length === entries.length && p.fields.metadata[0].serializer === 'BYTE');
  ok('decoded set_entity_data values match the source metadata',
    p.fields.metadata.every((e) => deepNear(e.value, meta[e.index])));
  const w = new Writer();
  writeType777(w, PLAY_FIELDS_777.set_entity_data[0], p.fields);
  const p2 = decodePlay777(PLAY_CLIENT_IDS.SET_ENTITY_DATA, w.build());
  ok('set_entity_data re-encodes and decodes the same fields',
    p2.fields.entityId === 4242 && p2.fields.metadata.length === entries.length &&
    p2.fields.metadata.every((e, i) => e.index === p.fields.metadata[i].index &&
      e.type === p.fields.metadata[i].type && deepNear(e.value, p.fields.metadata[i].value)));
  ok('empty metadata list is a single 0xff terminator',
    encodeSetEntityData777(7, {}, 'player').length === 2 &&
    decodePlay777(PLAY_CLIENT_IDS.SET_ENTITY_DATA, encodeSetEntityData777(7, {}, 'player')).fields.metadata.length === 0);
  let badType = false;
  try {
    const w2 = new Writer(); w2.varint(1).u8(0).varint(99).u8(0xff);
    decodePlay777(PLAY_CLIENT_IDS.SET_ENTITY_DATA, w2.build());
  } catch (e) { badType = /Unknown metadata serializer type 99/.test(e.message); }
  ok('unknown serializer type in the stream throws a named error', badType);
  let trailing = false;
  try {
    const b = encodeSetEntityData777(1, {}, 'player');
    const extra = new Uint8Array(b.length + 1); extra.set(b); extra[b.length] = 7;
    decodePlay777(PLAY_CLIENT_IDS.SET_ENTITY_DATA, extra);
  } catch (e) { trailing = /Trailing set_entity_data data/.test(e.message); }
  ok('trailing bytes after set_entity_data are rejected', trailing);
  // string entity names with namespace and class names behave the same
  eq('set_entity_data accepts minecraft: namespace', entityMetadataEntries263('minecraft:creeper').length, entries.length);
  eq('set_entity_data accepts class names', entityMetadataEntries263('net/minecraft/world/entity/monster/Creeper').length, entries.length);
  // metadata frame for the other key entity classes on the same packet id
  for (const name of ['sheep', 'item_frame', 'item_display', 'fishing_bobber', 'area_effect_cloud', 'player']) {
    const es = entityMetadataEntries263(name);
    const m = {};
    for (const e of es) m[e.index] = SAMPLE[e.serializer];
    const d = decodePlay777(PLAY_CLIENT_IDS.SET_ENTITY_DATA, encodeSetEntityData777(9, m, name));
    ok('set_entity_data round trip for ' + name, d.fields.entityId === 9 &&
      d.fields.metadata.length === es.length && d.fields.metadata.every((e) => deepNear(e.value, m[e.index])));
  }
}

// ---- 6. legacy 1.8 decoder stays unchanged ---------------------------------
{
  const legacyBytes = new Uint8Array([0x00, 5, 0x7f]); // type 0 (byte), index 0, value 5, end
  eq('legacy Reader.metadata still decodes the 1.8 packed form', new Reader(legacyBytes).metadata(), { 0: 5 });
  const pktBytes = new Uint8Array([0x1c, 0x07, ...legacyBytes]);
  const pkt = decodePacket(pktBytes);
  ok('legacy packet 0x1c entity_metadata still decodes',
    pkt.name === 'entity_metadata' && pkt.entityId === 7 && pkt.metadata[0] === 5);
  ok('legacy decoder does not use 26.3 serializer ids',
    !/META_SERIALIZER|entity-metadata-777|entityMetadata263/.test(read('app/js/protocol/packets.js')) &&
    !/entityMetadata263|entity-metadata-777/.test(read('app/js/protocol/buffer.js')));
}

// ---- 7. self-tests ---------------------------------------------------------
{
  const pc = runPlayCodec777SelfTest();
  ok('play-codec-777 self test passes', pc.failed.length === 0 && pc.total >= 8, JSON.stringify(pc.failed));
  const mc = runMetadata777SelfTest();
  ok('metadata-777 self test passes', mc.failed.length === 0 && mc.total >= 44, JSON.stringify(mc.failed));
}

// ---- 8. build-share carries the pure metadata modules ----------------------
{
  const bs = read('tools/build-share.mjs');
  ok('build-share allow-list includes the metadata data JS', bs.includes('app/js/world/entity-metadata263-data.js'));
  ok('build-share allow-list includes the metadata helper JS', bs.includes('app/js/world/entityMetadata263.js'));
  ok('metadata data JS is a pure default export', /^\s*export\s+default\s+/m.test(read('app/js/world/entity-metadata263-data.js')));
  ok('mc263-entity-metadata.json exists for builds and tools', existsSync(new URL('app/data/mc263-entity-metadata.json', root)));
}

console.log(`\nentity-metadata-wire263: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
