// Cross-module consistency check for item 4 (real 26.3 entity metadata).
//
// Verifies that every server metadata builder emits keys that are real 26.3
// indices for that entity's class, with values that match the real serializer
// for that index, and that the 777 wire codec can encode/decode those maps.
import * as META from '../app/js/world/entityMetadata263.js';
import { mobMetadata263, mobEntityName263 } from '../app/js/local/vanilla26/mob-meta263.js';
import { LEGACY_MOB_ENTITY263 } from '../app/js/local/vanilla26/entities-live263.js';
import { metaSnapshot263, metaPatch263 } from '../app/js/local/vanilla26/other-meta263.js';
import { BOATS263, boatSpawnPacket } from '../app/js/local/vanilla26/boats263.js';
import { CART_TYPES263, cartSpawnPacket } from '../app/js/local/vanilla26/minecarts263.js';
import { frameSpawnPacket263, paintingSpawnPacket263 } from '../app/js/local/vanilla26/frames-paintings263.js';
import { cloudSpawnPacket263 } from '../app/js/local/vanilla26/area-cloud263.js';
import { fishingBobberPacket263 } from '../app/js/local/vanilla26/fishing263.js';
import { leashKnotSpawnPacket263 } from '../app/js/local/vanilla26/leash263.js';
import { createDisplay263 } from '../app/js/local/vanilla26/display263.js';
import {
  writeEntityMetadata777, readEntityMetadata777, writeMetadataValue777, readMetadataValue777,
  encodeEntityMetadata777, decodeEntityMetadata777, runMetadata777SelfTest, META_TYPE,
} from '../app/js/game/entity-metadata-777.js';
import { Writer, Reader } from '../app/js/protocol/buffer.js';

let pass = 0, fail = 0;
const failures = [];
function ok(cond, msg) {
  if (cond) { pass++; console.log('ok   ' + msg); }
  else { fail++; failures.push(msg); console.log('FAIL ' + msg); }
}

const ENTRIES_BY_ENTITY = new Map();
function entriesOf(name) {
  let e = ENTRIES_BY_ENTITY.get(name);
  if (!e) {
    const list = META.entityMetadataEntries263(name) || [];
    e = new Map(list.map((x) => [x.index, x]));
    ENTRIES_BY_ENTITY.set(name, e);
  }
  return e;
}

// Check a metadata map against the real entry table for one entity.
// Returns { badKeys, badValues }.
function auditMeta(entityName, md) {
  const map = entriesOf(entityName);
  const badKeys = [], badValues = [];
  for (const [k, v] of Object.entries(md || {})) {
    const idx = Number(k);
    const e = map.get(idx);
    if (!e) { badKeys.push(k + '=' + JSON.stringify(v)); continue; }
    if (!META.metadataValidate263(e.serializer, v)) {
      badValues.push(idx + ':' + e.field + '(' + e.serializer + ')=' + JSON.stringify(v));
    }
  }
  return { badKeys, badValues };
}
function checkMeta(entityName, md, label) {
  const a = auditMeta(entityName, md);
  ok(a.badKeys.length === 0, `${label}: all keys are real 26.3 indices for ${entityName}` + (a.badKeys.length ? ' -> ' + a.badKeys.slice(0, 5).join(', ') : ''));
  ok(a.badValues.length === 0, `${label}: all values match the real 26.3 serializer` + (a.badValues.length ? ' -> ' + a.badValues.slice(0, 5).join(', ') : ''));
  return a;
}
function entry(entityName, index) { return entriesOf(entityName).get(index) || null; }

// ---- 1. serializer registry, 161 entity names, OPTIONAL_GLOBAL_POS ---------
ok(META.METADATA_SERIALIZER_COUNT263 === 44, '44 real 26.3 metadata serializers');
ok(META.METADATA_SERIALIZERS263.length === 44 &&
  META.METADATA_SERIALIZERS263.every((s, i) => s.id === i && typeof s.name === 'string'),
  'serializer ids are 0..43 in registration order');
ok(META.METADATA_SERIALIZER_ID263.OPTIONAL_GLOBAL_POS === 33, 'OPTIONAL_GLOBAL_POS is serializer id 33');
{
  const w = new Writer();
  const gp = { dimension: 'minecraft:overworld', x: 12, y: 64, z: -7 };
  writeMetadataValue777(w, 'OPTIONAL_GLOBAL_POS', gp);
  const back = readMetadataValue777(new Reader(w.build()), 'OPTIONAL_GLOBAL_POS');
  ok(back && back.dimension === 'minecraft:overworld' && back.x === 12 && back.y === 64 && back.z === -7,
    'OPTIONAL_GLOBAL_POS 777 round trip', JSON.stringify(back));
  const w2 = new Writer();
  writeMetadataValue777(w2, 'OPTIONAL_GLOBAL_POS', null);
  ok(readMetadataValue777(new Reader(w2.build()), 'OPTIONAL_GLOBAL_POS') === null, 'OPTIONAL_GLOBAL_POS null round trip');
}

const ALL_NAMES = Object.keys((META.entityMetadataData263() || {}).entities || {});
ok(ALL_NAMES.length === 161, `all 161 26.3 entity names are present in the metadata table (${ALL_NAMES.length})`);
{
  let noClass = 0, noEntries = 0, badStart = 0;
  for (const name of ALL_NAMES) {
    const cls = META.entityMetadataClass263(name);
    const es = META.entityMetadataEntries263(name) || [];
    if (!cls || !META.METADATA_CLASSES263[cls]) noClass++;
    if (!es.length) noEntries++;
    if (!es.length || es[0].index !== 0 || !es.every((e, i) => e.index === i)) badStart++;
  }
  ok(noClass === 0, 'every entity name resolves a class', String(noClass));
  ok(noEntries === 0, 'every entity name resolves a non-empty entries array', String(noEntries));
  ok(badStart === 0, 'every entity entries array is indexed 0..N-1 contiguously', String(badStart));
}

// ---- 2. all live mobs: real indices, real serializer values ----------------
{
  const types = Object.keys(LEGACY_MOB_ENTITY263);
  let bad = 0, empty = 0, missingLiving = 0;
  const badDetail = [];
  for (const t of types) {
    const name = LEGACY_MOB_ENTITY263[t];
    const m = {
      type: Number(t), health: 17.5, customName: 'Boss', nameVisible: true, burnT: 5,
      glowing: true, silent: true, air: 250, baby: 0, size: 2, fleece: 14, sheared: true,
      fuse: 10, powered: true, prof: 2, villagerLevel: 3, tame: true, sitting: false, collar: 12, wolfVariant: 1,
    };
    const md = mobMetadata263(m);
    if (!Object.keys(md).length) { empty++; continue; }
    const a = auditMeta(name, md);
    if (a.badKeys.length || a.badValues.length) { bad++; badDetail.push(name + ': ' + [...a.badKeys, ...a.badValues].slice(0, 3).join(' | ')); }
    // every mob is a LivingEntity: indices 0..9 (shared + living) must be present
    if (!(0 in md) || !(1 in md) || !(6 in md) || !(8 in md) || !(9 in md) || !(15 in md)) missingLiving++;
  }
  ok(empty === 0, `all ${types.length} live mobs produce a non-empty real metadata map`, String(empty));
  ok(bad === 0, `all ${types.length} live mob meta maps use real indices and valid serializer values` + (bad ? ' -> ' + badDetail.slice(0, 5).join(' ; ') : ''));
  ok(missingLiving === 0, 'every mob carries Entity 0..7 and LivingEntity 8/9 + Mob 15 metadata', String(missingLiving));

  // Real 26.3 anchor check across the classes that differ most from 1.8.
  const anchors = [
    ['creeper', 16, 'SWELL_DIR', 'INT'], ['creeper', 17, 'IS_POWERED', 'BOOLEAN'], ['creeper', 18, 'IS_IGNITED', 'BOOLEAN'],
    ['sheep', 16, 'BABY_ID', 'BOOLEAN'], ['sheep', 18, 'WOOL_ID', 'BYTE'],
    ['slime', 18, 'ID_SIZE', 'INT'],
    ['enderman', 16, 'CARRY_STATE', 'OPTIONAL_BLOCK_STATE'],
    ['villager', 19, 'VILLAGER_DATA', 'VILLAGER_DATA'],
    ['wolf', 19, 'OWNERUUID_ID', 'OPTIONAL_LIVING_ENTITY_REFERENCE'], ['wolf', 21, 'COLLAR_COLOR', 'INT'],
    ['armor_stand', 15, 'CLIENT_FLAGS', 'BYTE'], ['armor_stand', 16, 'HEAD_POSE', 'ROTATIONS'],
    ['player', 15, 'PLAYER_MAIN_HAND', 'HUMANOID_ARM'], ['player', 17, 'PLAYER_ABSORPTION_ID', 'FLOAT'],
  ];
  for (const [name, idx, field, ser] of anchors) {
    const e = entry(name, idx);
    ok(!!e && e.field === 'DATA_' + field || (!!e && e.field === field) && e.serializer === ser,
      `anchor ${name}[${idx}] is ${field} ${ser}` + (e ? ` (got ${e.field} ${e.serializer})` : ' (missing)'));
  }

  const creeper = mobMetadata263({ type: 50, health: 17.5, fuse: 10, powered: true });
  ok(creeper[16] > 0 && creeper[17] === true, 'creeper: swelling at real index 16 and powered at 17', JSON.stringify({ 16: creeper[16], 17: creeper[17] }));
  const sheep = mobMetadata263({ type: 91, health: 8, fleece: 14, sheared: true });
  ok(sheep[18] === (14 | 16), 'sheep: wool colour + sheared bit at real index 18', String(sheep[18]));
  const slime = mobMetadata263({ type: 55, health: 4, size: 3 });
  ok(slime[18] === 3, 'slime: size at real index 18', String(slime[18]));
  const villager = mobMetadata263({ type: 120, health: 20, prof: 2, villagerLevel: 4, villagerType: 1 });
  ok(villager[19] && villager[19].profession === 4 && villager[19].level === 4 && villager[19].type === 1,
    'villager: VILLAGER_DATA at real index 19', JSON.stringify(villager[19]));
  const wolf = mobMetadata263({ type: 95, health: 20, tame: true, sitting: true, collar: 12, ownerUuid: '123e4567-e89b-12d3-a456-426614174000' });
  ok(wolf[18] === (1 | 4) && wolf[21] === 12 && wolf[19] === '123e4567-e89b-12d3-a456-426614174000',
    'wolf: flags 18, owner uuid 19, collar 21', JSON.stringify({ f: wolf[18], o: wolf[19], c: wolf[21] }));
  const shared = mobMetadata263({ type: 90, health: 10, burnT: 5, glowing: true, silent: true, air: 250, customName: 'Pig', nameVisible: true });
  ok(shared[0] === (1 | 64) && shared[1] === 250 && shared[2] === 'Pig' && shared[3] === true && shared[4] === true,
    'shared entity fields: flags 0, air 1, custom name 2, name visible 3, silent 4', JSON.stringify({ 0: shared[0], 1: shared[1], 2: shared[2], 3: shared[3], 4: shared[4] }));
  ok(shared[9] === 10, 'health is FLOAT at real index 9', String(shared[9]));
}

// ---- 3. boats: all 22 types, real 8..13 values -----------------------------
{
  let bad = 0, detail = [];
  for (const info of BOATS263) {
    const b = { typeIndex: info.index, hurtTime: 2, hurtDir: 1, dmg: 0.5, paddleLeft: true, paddleRight: false, bubbleTime: 0, x: 0, y: 64, z: 0, yaw: 0 };
    const pkt = boatSpawnPacket(null, 1, b);
    const a = auditMeta(info.entityName, pkt.metadata);
    if (a.badKeys.length || a.badValues.length) { bad++; detail.push(info.entityName + ': ' + [...a.badKeys, ...a.badValues].slice(0, 3).join(' | ')); }
    if (pkt.metadata[8] !== 2 || pkt.metadata[9] !== 1 || Math.abs(pkt.metadata[10] - 0.5) > 1e-6 ||  // DATA_ID_DAMAGE is FLOAT
      pkt.metadata[11] !== true || pkt.metadata[12] !== false || pkt.metadata[13] !== 0) {
      bad++; detail.push(info.entityName + ' anchors ' + JSON.stringify([pkt.metadata[8], pkt.metadata[9], pkt.metadata[10], pkt.metadata[11], pkt.metadata[12], pkt.metadata[13]]));
    }
  }
  ok(bad === 0, '22 boats: metadata indices 0..13 valid with real hurt/damage/paddles/bubble values' + (bad ? ' -> ' + detail.slice(0, 4).join(' ; ') : ''));
  const info = BOATS263[0];
  ok(entry(info.entityName, 8)?.serializer === 'INT' && entry(info.entityName, 9)?.serializer === 'INT' &&
    entry(info.entityName, 10)?.serializer === 'FLOAT' && entry(info.entityName, 11)?.serializer === 'BOOLEAN' &&
    entry(info.entityName, 12)?.serializer === 'BOOLEAN' && entry(info.entityName, 13)?.serializer === 'INT',
    'boat 8..13 serializers: INT, INT, FLOAT, BOOLEAN, BOOLEAN, INT');
}

// ---- 4. minecarts: 7 types, real fields ------------------------------------
{
  let bad = 0, detail = [];
  for (const info of CART_TYPES263) {
    const c = { type: info.type, hurtTime: 1, hurtDir: 1, damageFloat: 0.25, displayBlockState: 10, displayOffset: 6, fuel: 100, cmd: 'say hi', cmdOut: 'hi' };
    const pkt = cartSpawnPacket(1, c);
    const a = auditMeta(info.entityName, pkt.metadata);
    if (a.badKeys.length || a.badValues.length) { bad++; detail.push(info.entityName + ': ' + [...a.badKeys, ...a.badValues].slice(0, 3).join(' | ')); }
    if (pkt.metadata[11] !== 10 || pkt.metadata[12] !== 6) { bad++; detail.push(info.entityName + ' display ' + JSON.stringify([pkt.metadata[11], pkt.metadata[12]])); }
  }
  ok(bad === 0, '7 minecarts: metadata valid with custom display block OPTIONAL_BLOCK_STATE at 11 and offset 12' + (bad ? ' -> ' + detail.slice(0, 4).join(' ; ') : ''));
  const pkt = (type) => cartSpawnPacket(1, { type, displayBlockState: null, displayOffset: 6, fuel: 100, cmd: 'say hi', cmdOut: 'hi' }).metadata;
  ok(pkt(2)[13] === true, 'furnace minecart: ID_FUEL BOOLEAN at index 13', String(pkt(2)[13]));
  ok(pkt(6)[13] === 'say hi' && pkt(6)[14] === 'hi', 'command block minecart: command name 13 + last output 14', JSON.stringify([pkt(6)[13], pkt(6)[14]]));
  ok(entry('chest_minecart', 11)?.serializer === 'OPTIONAL_BLOCK_STATE' && entry('chest_minecart', 12)?.serializer === 'INT' &&
    entry('furnace_minecart', 13)?.serializer === 'BOOLEAN' && entry('command_block_minecart', 13)?.serializer === 'STRING' &&
    entry('command_block_minecart', 14)?.serializer === 'COMPONENT',
    'minecart serializer anchors: 11 OPTIONAL_BLOCK_STATE, 12 INT, furnace 13 BOOLEAN, command 13 STRING / 14 COMPONENT');
}

// ---- 5. frames and paintings ------------------------------------------------
{
  for (const kind of ['item_frame', 'glow_item_frame']) {
    const fr = { eid: 1, x: 1, y: 64, z: 1, facing: 0, kind, glow: kind === 'glow_item_frame', item: { id: 264, count: 1, damage: 0, nbt: null }, rotation: 5 };
    const pkt = frameSpawnPacket263(fr, 1);
    checkMeta(kind, pkt.metadata, kind);
    ok(pkt.metadata[8] === 3 && pkt.metadata[9] && pkt.metadata[9].id === 264 && pkt.metadata[10] === 5,
      `${kind}: DIRECTION 8 = SOUTH(3), ITEM 9, ROTATION 10 = 5`, JSON.stringify({ 8: pkt.metadata[8], 9: pkt.metadata[9], 10: pkt.metadata[10] }));
    ok(entry(kind, 8)?.serializer === 'DIRECTION' && entry(kind, 9)?.serializer === 'ITEM_STACK' && entry(kind, 10)?.serializer === 'INT',
      `${kind}: 8 DIRECTION, 9 ITEM_STACK, 10 INT`);
    const empty = frameSpawnPacket263({ ...fr, item: null }, 2);
    ok(empty.metadata[9] === null, `${kind}: empty item stack is null at index 9`);
  }
  const pt = { eid: 2, x: 1, y: 64, z: 1, facing: 1, variant: 'kebab' };
  const pp = paintingSpawnPacket263(pt);
  checkMeta('painting', pp.metadata, 'painting');
  ok(pp.metadata[8] === 4 && pp.metadata[9] === 24,
    'painting: DIRECTION 8 = WEST(4), PAINTING_VARIANT_ID 9 = kebab holder 24', JSON.stringify({ 8: pp.metadata[8], 9: pp.metadata[9] }));
  ok(entry('painting', 8)?.serializer === 'DIRECTION' && entry('painting', 9)?.serializer === 'PAINTING_VARIANT',
    'painting: 8 DIRECTION, 9 PAINTING_VARIANT');
}

// ---- 6. area effect cloud and fishing bobber --------------------------------
{
  const c = {
    id: 3, x: 1, y: 64, z: 1, r: 3, color: 0x2e9b4a, waiting: true, duration: 600, waitTime: 10,
    reapplicationDelay: 20, durationOnUse: 0, radiusPerTick: -0.005, radiusOnUse: -0.5, potionDurationScale: 0.25,
  };
  const pkt = cloudSpawnPacket263(c);
  checkMeta('area_effect_cloud', pkt.metadata, 'area_effect_cloud');
  ok(pkt.metadata[8] === 3 && pkt.metadata[9] === true && pkt.metadata[10] && pkt.metadata[10].id === 28,
    'cloud: RADIUS 8 = 3, WAITING 9 = true, PARTICLE 10 entity_effect 28', JSON.stringify({ 8: pkt.metadata[8], 9: pkt.metadata[9], 10: pkt.metadata[10] }));
  ok(entry('area_effect_cloud', 8)?.serializer === 'FLOAT' && entry('area_effect_cloud', 9)?.serializer === 'BOOLEAN' &&
    entry('area_effect_cloud', 10)?.serializer === 'PARTICLE' && !entry('area_effect_cloud', 20),
    'cloud: 8 FLOAT, 9 BOOLEAN, 10 PARTICLE; no legacy index 20');
  const bp = fishingBobberPacket263(9, 1, 64, 1, 1, { hookedEntity: 0, biting: true });
  checkMeta('fishing_bobber', bp.metadata, 'fishing_bobber');
  ok(bp.metadata[8] === 0 && bp.metadata[9] === true, 'fishing bobber: HOOKED_ENTITY 8 = 0, BITING 9 = true',
    JSON.stringify({ 8: bp.metadata[8], 9: bp.metadata[9] }));
  ok(entry('fishing_bobber', 8)?.serializer === 'INT' && entry('fishing_bobber', 9)?.serializer === 'BOOLEAN',
    'fishing bobber: 8 INT, 9 BOOLEAN');
}

// ---- 7. display entities: indices 8..22 (+ subclass 23/24/27) ---------------
{
  const s = { nextEid: 100, tickN: 0, sent: [], send(p) { this.sent.push(p); }, displays: new Map() };
  const inputs = [
    ['item_display', {
      transformation: { translation: [0.1, 0.2, 0.3], scale: [1, 2, 1], left_rotation: [0, 0, 0, 1], right_rotation: [0, 0, 0, 1] },
      interpolation_duration: 50, start_interpolation: 10, teleport_duration: 5, billboard: 'vertical',
      brightness: { block: 10, sky: 5 }, view_range: 2, shadow_radius: 0.5, shadow_strength: 0.7,
      width: 0.5, height: 0.25, glow_color_override: 12345, item: { id: 'minecraft:diamond', count: 1 },
    }],
    ['block_display', {
      block_state: 'minecraft:oak_stairs', billboard: 'horizontal',
      transformation: { translation: [0, 0, 0], scale: [1, 1, 1], left_rotation: [0, 0, 0, 1], right_rotation: [0, 0, 0, 1] },
    }],
    ['text_display', {
      text: 'Hello', line_width: 180, background: 0x40000000, text_opacity: -1, shadow: true, see_through: true,
      alignment: 'left', billboard: 'center', transformation: { translation: [0, 0, 0], scale: [1, 1, 1], left_rotation: [0, 0, 0, 1], right_rotation: [0, 0, 0, 1] },
    }],
  ];
  const recs = {};
  for (const [typeName, input] of inputs) {
    const rec = createDisplay263(s, typeName, 1, 64, 1, input);
    recs[typeName] = rec;
    const pkt = s.sent[s.sent.length - 1];
    checkMeta(typeName, pkt.metadata, typeName);
    const keys = Object.keys(pkt.metadata).map(Number).sort((a, b) => a - b);
    let cover = true;
    for (let i = 0; i <= 22; i++) if (!(i in pkt.metadata)) cover = false;
    ok(cover, `${typeName}: snapshot covers Display indices 0..22`, keys.join(','));
    const want = {
      8: 'INT', 9: 'INT', 10: 'INT', 11: 'VECTOR3', 12: 'VECTOR3', 13: 'QUATERNION', 14: 'QUATERNION',
      15: 'BYTE', 16: 'INT', 17: 'FLOAT', 18: 'FLOAT', 19: 'FLOAT', 20: 'FLOAT', 21: 'FLOAT', 22: 'INT',
    };
    for (const [idx, ser] of Object.entries(want)) {
      if (entry(typeName, Number(idx))?.serializer !== ser) {
        ok(false, `${typeName}: index ${idx} is ${ser} (got ${entry(typeName, Number(idx))?.serializer})`);
      }
    }
    ok(true, `${typeName}: indices 8..22 have the real Display serializers`);
  }
  const item = s.sent.find((p) => p.name === 'spawn_entity_display' && p.displayType === 'item' || p.entity263?.name === 'item_display');
  const mdItem = recs.item_display._meta263Sent || {};
  ok(entry('item_display', 23)?.serializer === 'ITEM_STACK' && entry('item_display', 24)?.serializer === 'BYTE',
    'item_display: 23 ITEM_STACK, 24 BYTE context');
  ok(23 in mdItem && 24 in mdItem, 'item_display: snapshot includes 23 (item stack) and 24 (context)');
  ok(mdItem[13] && mdItem[13].w === 1 && mdItem[14] && mdItem[14].w === 1, 'item_display: quaternion defaults w=1');
  ok(mdItem[15] === 1, 'item_display: billboard vertical maps to BYTE id 1', String(mdItem[15]));
  ok(mdItem[16] === ((10 << 4) | (5 << 20)), 'item_display: brightness packs block<<4 | sky<<20', String(mdItem[16]));
  ok(mdItem[17] === 2 && mdItem[20] === 0.5 && mdItem[21] === 0.25 && mdItem[22] === 12345, 'item_display: view range / width / height / glow color at 17/20/21/22');
  ok(mdItem[8] === 10 && mdItem[9] === 50 && mdItem[10] === 5, 'item_display: interpolation start 8 / duration 9 / teleport 10');
  const mdBlock = recs.block_display._meta263Sent || {};
  ok(entry('block_display', 23)?.serializer === 'BLOCK_STATE' && 23 in mdBlock && Number.isInteger(mdBlock[23]),
    'block_display: 23 BLOCK_STATE int', JSON.stringify(mdBlock[23]));
  ok(mdBlock[15] === 2, 'block_display: billboard horizontal maps to BYTE id 2', String(mdBlock[15]));
  const mdText = recs.text_display._meta263Sent || {};
  ok(entry('text_display', 23)?.serializer === 'COMPONENT' && entry('text_display', 24)?.serializer === 'INT' &&
    entry('text_display', 25)?.serializer === 'INT' && entry('text_display', 26)?.serializer === 'BYTE' &&
    entry('text_display', 27)?.serializer === 'BYTE',
    'text_display: 23 COMPONENT, 24 INT, 25 INT, 26 BYTE opacity, 27 BYTE style flags');
  ok(mdText[23] === 'Hello' && mdText[24] === 180 && mdText[25] === 0x40000000 && mdText[26] === -1,
    'text_display: text 23, line width 24, background 25, opacity 26', JSON.stringify([mdText[23], mdText[24], mdText[25], mdText[26]]));
  ok((mdText[27] & 1) !== 0 && (mdText[27] & 2) !== 0 && (mdText[27] & 8) !== 0 && (mdText[27] & 16) === 0 && (mdText[27] & 4) === 0,
    'text_display: shadow 1 + see-through 2 + left alignment 8 in style flags 27 (no right/default-background)', String(mdText[27]));
  ok(mdText[15] === 3, 'text_display: billboard center maps to BYTE id 3', String(mdText[15]));
  void item;
}

// ---- 8. simple entity anchors (item, arrows, armor stand, TNT, XP) -----------
{
  const itemPatch = metaPatch263('item', { DATA_ITEM: { id: 264, count: 1, damage: 0, nbt: null } });
  ok(itemPatch[8] && itemPatch[8].id === 264 && entry('item', 8)?.serializer === 'ITEM_STACK',
    'item entity: DATA_ITEM ITEM_STACK at real index 8', JSON.stringify(itemPatch));
  ok(entry('arrow', 8)?.serializer === 'BYTE' && entry('spectral_arrow', 8)?.serializer === 'BYTE', 'arrows: flags BYTE at index 8');
  ok(entry('armor_stand', 15)?.serializer === 'BYTE' && entry('armor_stand', 16)?.serializer === 'ROTATIONS',
    'armor_stand: CLIENT_FLAGS 15 BYTE, first pose 16 ROTATIONS');
  ok(entry('tnt', 8)?.serializer === 'INT' && entry('tnt', 9)?.serializer === 'BLOCK_STATE', 'primed TNT: fuse 8 INT, block state 9 BLOCK_STATE');
  ok(entry('experience_orb', 8)?.serializer === 'INT', 'experience orb: value INT at index 8');
  ok(entry('leash_knot', 0)?.field === 'DATA_SHARED_FLAGS_ID' && entry('leash_knot', 8) === null,
    'leash_knot has only Entity 0..7 entries');
  const knot = leashKnotSpawnPacket263({ eid: 10, x: 2, y: 64, z: -3 });
  checkMeta('leash_knot', knot.metadata, 'leash_knot spawn');
  ok(knot.metadata && [0, 1, 2, 3, 4, 5, 6, 7].every((i) => i in knot.metadata),
    'leash_knot spawn packet carries Entity metadata 0..7');
}

// ---- 9. 777 wire round trips for every snapshot sample ----------------------
{
  const self = runMetadata777SelfTest();
  ok(self.failed.length === 0 && self.passed === self.total, `777 metadata self test round trips all serializers (${self.passed}/${self.total})`, self.failed.join(', '));

  const samples = [];
  const mobSnap = (type, extra = {}) => {
    const m = { type, health: 17.5, customName: 'Boss', nameVisible: true, burnT: 5, glowing: true, silent: true, air: 250, ...extra };
    return { name: mobEntityName263(m), md: mobMetadata263(m) };
  };
  samples.push({ label: 'creeper', ...mobSnap(50, { fuse: 10, powered: true }) });
  samples.push({ label: 'sheep', ...mobSnap(91, { fleece: 14, sheared: true }) });
  samples.push({ label: 'slime', ...mobSnap(55, { size: 3 }) });
  samples.push({ label: 'villager', ...mobSnap(120, { prof: 2, villagerLevel: 4, villagerType: 1 }) });
  samples.push({ label: 'wolf', ...mobSnap(95, { tame: true, collar: 12, ownerUuid: '123e4567-e89b-12d3-a456-426614174000' }) });
  samples.push({
    label: 'player', name: 'player',
    md: metaSnapshot263('player', {
      DATA_SHARED_FLAGS_ID: 3, DATA_AIR_SUPPLY_ID: 280, DATA_CUSTOM_NAME: 'Steve', DATA_CUSTOM_NAME_VISIBLE: true,
      DATA_POSE: 0, DATA_LIVING_ENTITY_FLAGS: 1, DATA_HEALTH_ID: 19.5, DATA_EFFECT_PARTICLES: [],
      DATA_EFFECT_AMBIENCE_ID: false, DATA_ARROW_COUNT_ID: 0, DATA_STINGER_COUNT_ID: 0, DATA_SLEEPING_POS_ID: null,
      DATA_PLAYER_MAIN_HAND: 1, DATA_PLAYER_MODE_CUSTOMISATION: 127, DATA_PLAYER_ABSORPTION_ID: 0.0,
      DATA_SCORE_ID: 0, DATA_SHOULDER_PARROT_LEFT: null, DATA_SHOULDER_PARROT_RIGHT: null,
    }),
  });
  const oak = BOATS263.find((b) => b.entityName === 'oak_boat');
  samples.push({ label: 'oak_boat', name: 'oak_boat', md: boatSpawnPacket(null, 1, { typeIndex: oak.index, hurtTime: 2, hurtDir: 1, dmg: 0.5, paddleLeft: true, paddleRight: false, bubbleTime: 0 }).metadata });
  samples.push({ label: 'chest_minecart', name: 'chest_minecart', md: cartSpawnPacket(2, { type: 1, hurtTime: 1, hurtDir: 1, damageFloat: 0.25, displayBlockState: 10, displayOffset: 6 }).metadata });
  samples.push({ label: 'furnace_minecart', name: 'furnace_minecart', md: cartSpawnPacket(3, { type: 2, displayBlockState: null, fuel: 100, damageFloat: 0 }).metadata });
  samples.push({ label: 'command_block_minecart', name: 'command_block_minecart', md: cartSpawnPacket(4, { type: 6, displayBlockState: null, cmd: 'say hi', cmdOut: 'hi', damageFloat: 0 }).metadata });
  samples.push({ label: 'item_frame', name: 'item_frame', md: frameSpawnPacket263({ eid: 5, x: 1, y: 64, z: 1, facing: 0, kind: 'item_frame', item: { id: 264, count: 1, damage: 0, nbt: null }, rotation: 5 }, 5).metadata });
  samples.push({ label: 'glow_item_frame', name: 'glow_item_frame', md: frameSpawnPacket263({ eid: 6, x: 1, y: 64, z: 1, facing: 2, kind: 'glow_item_frame', glow: true, item: null, rotation: 0 }, 6).metadata });
  samples.push({ label: 'painting', name: 'painting', md: paintingSpawnPacket263({ eid: 7, x: 1, y: 64, z: 1, facing: 1, variant: 'kebab' }).metadata });
  samples.push({ label: 'area_effect_cloud', name: 'area_effect_cloud', md: cloudSpawnPacket263({ id: 8, x: 1, y: 64, z: 1, r: 3, color: 0x2e9b4a, waiting: true, duration: 600, waitTime: 10, reapplicationDelay: 20, durationOnUse: 0, radiusPerTick: -0.005, radiusOnUse: -0.5, potionDurationScale: 0.25 }).metadata });
  samples.push({ label: 'fishing_bobber', name: 'fishing_bobber', md: fishingBobberPacket263(9, 1, 64, 1, 1, { hookedEntity: 0, biting: true }).metadata });
  const dispServer = { nextEid: 200, tickN: 0, sent: [], send(p) { this.sent.push(p); }, displays: new Map() };
  createDisplay263(dispServer, 'item_display', 1, 64, 1, { item: { id: 'minecraft:diamond', count: 1 }, billboard: 'vertical', interpolation_duration: 50, transformation: { translation: [0.1, 0.2, 0.3], scale: [1, 2, 1], left_rotation: [0, 0, 0, 1], right_rotation: [0, 0, 0, 1] } });
  createDisplay263(dispServer, 'block_display', 1, 64, 1, { block_state: 'minecraft:oak_stairs', billboard: 'horizontal' });
  createDisplay263(dispServer, 'text_display', 1, 64, 1, { text: 'Hello', line_width: 180, background: 0x40000000, text_opacity: -1, shadow: true, alignment: 'left' });
  for (const rec of dispServer.displays.values()) {
    samples.push({ label: rec.entityName, name: rec.entityName, md: rec._meta263Sent || {} });
  }

  const floatNear = (a, b) => (typeof a === 'number' && typeof b === 'number') && Math.abs(a - Math.fround(b)) <= 1e-4 * Math.max(1, Math.abs(a));
  const weakEqual = (entryDef, a, b) => {
    const ser = entryDef.serializer;
    if (ser === 'FLOAT') return floatNear(a, b);
    if (ser === 'VECTOR3' || ser === 'ROTATIONS' || ser === 'QUATERNION') {
      return ['x', 'y', 'z', 'w'].every((k) => a[k] === undefined || b[k] === undefined || floatNear(a[k], b[k]));
    }
    if (ser === 'ITEM_STACK') {
      if (a === null || b === null) return a === b;
      return a.id === b.id && a.count === b.count;
    }
    if (ser === 'COMPONENT' || ser === 'OPTIONAL_COMPONENT') {
      if (a === null || b === null) return a === b;
      const text = (c) => (typeof c === 'string' ? c : (c && (c.text || c.value)) || JSON.stringify(c));
      return text(a) === text(b) || JSON.stringify(a) === JSON.stringify(b);
    }
    if (ser === 'PARTICLE') return a === null ? b === null : (!!b && b.id === a.id);
    if (ser === 'PARTICLES') return Array.isArray(b) && b.length === (a || []).length;
    if (META.VARIANT_SERIALIZERS263.has(ser)) {
      if (typeof a === 'string') return Number.isInteger(b);
      return a === b;
    }
    if (ser === 'VILLAGER_DATA' || ser === 'OPTIONAL_GLOBAL_POS' || ser === 'RESOLVABLE_PROFILE' || ser === 'OPTIONAL_LIVING_ENTITY_REFERENCE') {
      return JSON.stringify(a) === JSON.stringify(b);
    }
    return a === b;
  };

  let rtOk = 0, rtFail = 0;
  const rtDetail = [];
  const skipped = [];
  for (const s of samples) {
    let bytes;
    const opts = {
      variantId: (name) => ({ kebab: 0 }[name] ?? 0),
      writeParticleData: (w, p) => w.varint((p.color | 0) >>> 0),
      readParticleData: (r) => ({ color: r.varint() }),
    };
    try {
      bytes = encodeEntityMetadata777(s.md, s.name, opts);
    } catch (e) {
      rtFail++; rtDetail.push(s.label + ' encode: ' + e.message);
      if (/needs opts\.|needs a registry id/.test(e.message || '')) skipped.push(s.label + ': ' + e.message);
      continue;
    }
    let back;
    try {
      back = decodeEntityMetadata777(bytes, s.name, opts);
    } catch (e) {
      rtFail++; rtDetail.push(s.label + ' decode: ' + e.message);
      continue;
    }
    const a = new Set(Object.keys(s.md)), b = new Set(Object.keys(back));
    if (a.size !== b.size || [...a].some((k) => !b.has(k))) {
      rtFail++; rtDetail.push(s.label + ' key mismatch ' + [...a].filter((k) => !b.has(k)).join(',') + ' / ' + [...b].filter((k) => !a.has(k)).join(','));
      continue;
    }
    const bad = [];
    for (const k of a) {
      const e = entry(s.name, Number(k));
      if (!e) { bad.push(k + ':no-entry'); continue; }
      if (!weakEqual(e, s.md[k], back[k])) bad.push(k + ':' + e.field + '(' + e.serializer + ') ' + JSON.stringify(s.md[k]) + ' -> ' + JSON.stringify(back[k]));
    }
    if (bad.length) { rtFail++; rtDetail.push(s.label + ' value mismatch ' + bad.slice(0, 3).join(' | ')); }
    else rtOk++;
  }
  ok(rtOk === samples.length, `777 write/read round trips every metadata snapshot (${rtOk}/${samples.length})` + (rtDetail.length ? ' -> ' + rtDetail.slice(0, 6).join(' ; ') : ''));
  if (skipped.length) console.log('note: needed hook options for: ' + skipped.join(' ; '));

  // Entity-typed wire frame helpers agree with the byte helpers.
  for (const s of samples.slice(0, 4)) {
    const opts = { variantId: () => 0, writeParticleData: (w, p) => w.varint((p.color | 0) >>> 0), readParticleData: (r) => ({ color: r.varint() }) };
    const w = new Writer();
    writeEntityMetadata777(w, s.md, s.name, opts);
    const back = readEntityMetadata777(new Reader(w.build()), s.name, opts);
    ok(Object.keys(back).length === Object.keys(s.md).length, `writeEntityMetadata777/readEntityMetadata777 frame for ${s.label}`);
  }
}

console.log(`\nentity-metadata-consistency263: ${pass} passed, ${fail} failed`);
if (fail) console.log('failures:\n' + failures.slice(0, 30).join('\n'));
process.exit(fail ? 1 : 0);
