// Data test for the real 26.3 entity metadata tables extracted from the client jar.
// Checks serializers, all 161 entity mappings, hierarchy indices and spot indices.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const data = JSON.parse(fs.readFileSync(path.join(ROOT, 'app/data/mc263-entity-metadata.json'), 'utf8'));
const jsMod = await import('../app/js/world/entity-metadata263-data.js');
const jsData = jsMod.default;
const serSrc = JSON.parse(fs.readFileSync(path.join(ROOT, 'app/data/mc263-entity-data-serializers.json'), 'utf8'));
const entityNames = JSON.parse(fs.readFileSync(path.join(ROOT, 'app/data/mc263-entities.json'), 'utf8')).entities.map((e) => e.name);

let passed = 0, failed = 0;
const ok = (name, cond, detail = '') => {
  if (cond) { passed++; console.log('ok   ' + name); }
  else { failed++; console.log('FAIL ' + name + (detail ? ' :: ' + detail : '')); }
};
const ent = (name) => data.entities[name] || { entries: [], class: null };
const fieldAt = (name, index) => (ent(name).entries[index] || null);
const fld = (e) => (e ? e.field + ':' + e.serializer : 'none');
const expectField = (name, index, field, serializer) => {
  const e = fieldAt(name, index);
  ok(`${name} #${index} = ${field}:${serializer}`, !!e && e.field === field && e.serializer === serializer && e.index === index, fld(e));
};

// ---- serializers ------------------------------------------------------------
ok('44 serializers', data.serializers.length === 44 && serSrc.serializers.length === 44);
ok('serializer list matches mc263-entity-data-serializers.json',
  data.serializers.every((s, i) => s.id === serSrc.serializers[i].id && s.name === serSrc.serializers[i].name && s.id === i));
ok('serializer ids are 0..43', data.serializers.every((s, i) => s.id === i));
const dataSerIds = new Set(data.serializers.map((s) => s.id));
const usedSer = new Set();
const serById = new Map(data.serializers.map((s) => [s.id, s.name]));

// ---- outputs equal, deterministic -------------------------------------------
ok('JSON and JS data module are identical', JSON.stringify(data) === JSON.stringify(jsData));
const chk = spawnSync(process.execPath, ['tools/build-entity-metadata263.mjs', '--check'], { cwd: ROOT, encoding: 'utf8' });
// The client jar lives in the gitignored external/ tree, so a fresh clone has no jar.
// With the jar: the tool must rebuild and match the committed tables.
// Without it: the tool must still confirm the committed files are self-consistent.
const hasJar = fs.existsSync(path.join(ROOT, 'external', 'vanilla263', 'client.jar'));
const chkWanted = hasJar
  ? /entity metadata check OK \(161 entities, 187 classes, 44 serializers\)/
  : /entity metadata check OK without jar \(committed files consistent: 161 entities, 187 classes, 44 serializers\)/;
ok('tool --check rebuilds from jar and matches committed files',
  chk.status === 0 && chkWanted.test(chk.stdout), (chk.stdout || '') + (chk.stderr || ''));

// ---- all 161 entity mappings ------------------------------------------------
ok('mac263-entities has 161 names and data has all of them',
  entityNames.length === 161 && Object.keys(data.entities).length === 161 &&
  entityNames.every((n) => !!data.entities[n]));
let badEntries = 0, badClasses = 0, badSer = 0;
for (const [name, e] of Object.entries(data.entities)) {
  const cls = data.classes[e.class];
  if (!cls) { badClasses++; continue; }
  if (!e.entries.length || e.entries[0].field !== 'DATA_SHARED_FLAGS_ID') badEntries++;
  let idx = -1;
  for (const x of e.entries) {
    idx++;
    if (x.index !== idx) badEntries++;
    if (!dataSerIds.has(x.serializerId) || serById.get(x.serializerId) !== x.serializer) badSer++;
    if (!data.classes[x.class]) badClasses++;
    else if (!data.classes[x.class].fields.some((f) => f.name === x.field && f.serializerId === x.serializerId)) badSer++;
    usedSer.add(x.serializerId);
  }
}
ok('every entity has contiguous 0..N-1 indices and valid classes/serializers', badEntries === 0 && badClasses === 0 && badSer === 0, `${badEntries}/${badClasses}/${badSer}`);
ok('at least 43 of the 44 serializers are used by entities', usedSer.size >= 43, String(usedSer.size));
ok('all class fields reference real serializers and existing superclasses',
  Object.entries(data.classes).every(([n, c]) => c.super === null || c.super === 'java/lang/Object' || !!data.classes[c.super] || c.super === 'net/minecraft/world/entity/Entity') &&
  Object.values(data.classes).every((c) => c.fields.every((f) => serById.get(f.serializerId) === f.serializer)));

// hierarchy anchors (real 26.3: Entity 0..7, LivingEntity 8..14, Mob 15, AgeableMob 16)
const base = ['DATA_SHARED_FLAGS_ID:BYTE', 'DATA_AIR_SUPPLY_ID:INT', 'DATA_CUSTOM_NAME:OPTIONAL_COMPONENT', 'DATA_CUSTOM_NAME_VISIBLE:BOOLEAN', 'DATA_SILENT:BOOLEAN', 'DATA_NO_GRAVITY:BOOLEAN', 'DATA_POSE:POSE', 'DATA_TICKS_FROZEN:INT'];
ok('Entity 0..7 exact', base.every((x, i) => fld(fieldAt('item', i)) === x), ent('item').entries.slice(0, 8).map(fld).join(' '));
const living = ['DATA_LIVING_ENTITY_FLAGS:BYTE', 'DATA_HEALTH_ID:FLOAT', 'DATA_EFFECT_PARTICLES:PARTICLES', 'DATA_EFFECT_AMBIENCE_ID:BOOLEAN', 'DATA_ARROW_COUNT_ID:INT', 'DATA_STINGER_COUNT_ID:INT', 'SLEEPING_POS_ID:OPTIONAL_BLOCK_POS'];
ok('LivingEntity 8..14 exact (incl. SLEEPING_POS_ID optional block pos)', living.every((x, i) => fld(fieldAt('creeper', 8 + i)) === x), ent('creeper').entries.slice(8, 15).map(fld).join(' '));
expectField('creeper', 15, 'DATA_MOB_FLAGS_ID', 'BYTE');

// ---- entity class mapping ---------------------------------------------------
const clsShort = (n) => (ent(n).class || '').replace('net/minecraft/world/entity/', '');
ok('boats map to Boat/ChestBoat/Raft/ChestRaft classes',
  clsShort('oak_boat') === 'vehicle/boat/Boat' && clsShort('acacia_chest_boat') === 'vehicle/boat/ChestBoat' &&
  clsShort('bamboo_raft') === 'vehicle/boat/Raft' && clsShort('bamboo_chest_raft') === 'vehicle/boat/ChestRaft' &&
  clsShort('poplar_boat') === 'vehicle/boat/Boat' && clsShort('pale_oak_chest_boat') === 'vehicle/boat/ChestBoat');
ok('7 minecarts map to Minecart classes',
  ['minecart', 'chest_minecart', 'furnace_minecart', 'tnt_minecart', 'spawner_minecart', 'hopper_minecart', 'command_block_minecart']
    .every((n) => /vehicle\/minecart\/Minecart/.test(ent(n).class)));
ok('displays, frames, painting, fishing, cloud, leash map to real classes',
  clsShort('item_display') === 'Display$ItemDisplay' && clsShort('block_display') === 'Display$BlockDisplay' &&
  clsShort('text_display') === 'Display$TextDisplay' && clsShort('item_frame') === 'decoration/ItemFrame' &&
  clsShort('glow_item_frame') === 'decoration/GlowItemFrame' && clsShort('painting') === 'decoration/painting/Painting' &&
  clsShort('fishing_bobber') === 'projectile/FishingHook' && clsShort('area_effect_cloud') === 'AreaEffectCloud' &&
  clsShort('leash_knot') === 'decoration/LeashFenceKnotEntity' && clsShort('armor_stand') === 'decoration/ArmorStand');
ok('special mob class names resolved (wither, mooshroom, golems, player)',
  clsShort('wither') === 'boss/wither/WitherBoss' && clsShort('mooshroom') === 'animal/cow/MushroomCow' &&
  clsShort('iron_golem') === 'animal/golem/IronGolem' && clsShort('snow_golem') === 'animal/golem/SnowGolem' &&
  clsShort('zombified_piglin') === 'monster/zombie/ZombifiedPiglin' && clsShort('player') === 'player/Player');

// ---- spot checks: mobs ------------------------------------------------------
expectField('creeper', 16, 'DATA_SWELL_DIR', 'INT');
expectField('creeper', 17, 'DATA_IS_POWERED', 'BOOLEAN');
expectField('creeper', 18, 'DATA_IS_IGNITED', 'BOOLEAN');
ok('creeper has 19 entries (no baby field)', ent('creeper').entries.length === 19);
expectField('sheep', 16, 'DATA_BABY_ID', 'BOOLEAN');
expectField('sheep', 17, 'AGE_LOCKED', 'BOOLEAN');
expectField('sheep', 18, 'DATA_WOOL_ID', 'BYTE');
ok('sheep has 19 entries', ent('sheep').entries.length === 19);
expectField('enderman', 16, 'DATA_CARRY_STATE', 'OPTIONAL_BLOCK_STATE');
expectField('enderman', 17, 'DATA_CREEPY', 'BOOLEAN');
expectField('enderman', 18, 'DATA_STARED_AT', 'BOOLEAN');
expectField('slime', 16, 'DATA_BABY_ID', 'BOOLEAN');
expectField('slime', 17, 'AGE_LOCKED', 'BOOLEAN');
expectField('slime', 18, 'ID_SIZE', 'INT');
expectField('magma_cube', 18, 'ID_SIZE', 'INT');
expectField('sulfur_cube', 18, 'ID_SIZE', 'INT');
expectField('sulfur_cube', 19, 'MAX_FUSE', 'INT');
expectField('sulfur_cube', 20, 'FROM_BUCKET', 'BOOLEAN');
expectField('wolf', 16, 'DATA_BABY_ID', 'BOOLEAN');
expectField('wolf', 17, 'AGE_LOCKED', 'BOOLEAN');
expectField('wolf', 18, 'DATA_FLAGS_ID', 'BYTE');
expectField('wolf', 19, 'DATA_OWNERUUID_ID', 'OPTIONAL_LIVING_ENTITY_REFERENCE');
expectField('wolf', 20, 'DATA_INTERESTED_ID', 'BOOLEAN');
expectField('wolf', 21, 'DATA_COLLAR_COLOR', 'INT');
expectField('wolf', 22, 'DATA_ANGER_END_TIME', 'LONG');
expectField('wolf', 23, 'DATA_VARIANT_ID', 'WOLF_VARIANT');
expectField('wolf', 24, 'DATA_SOUND_VARIANT_ID', 'WOLF_SOUND_VARIANT');
expectField('cat', 16, 'DATA_BABY_ID', 'BOOLEAN');
expectField('cat', 17, 'AGE_LOCKED', 'BOOLEAN');
expectField('cat', 18, 'DATA_FLAGS_ID', 'BYTE');
expectField('cat', 19, 'DATA_OWNERUUID_ID', 'OPTIONAL_LIVING_ENTITY_REFERENCE');
expectField('cat', 20, 'DATA_VARIANT_ID', 'CAT_VARIANT');
expectField('cat', 21, 'IS_LYING', 'BOOLEAN');
expectField('cat', 22, 'RELAX_STATE_ONE', 'BOOLEAN');
expectField('cat', 23, 'DATA_COLLAR_COLOR', 'INT');
expectField('cat', 24, 'DATA_SOUND_VARIANT_ID', 'CAT_SOUND_VARIANT');
expectField('villager', 16, 'DATA_BABY_ID', 'BOOLEAN');
expectField('villager', 17, 'AGE_LOCKED', 'BOOLEAN');
expectField('villager', 18, 'DATA_UNHAPPY_COUNTER', 'INT');
expectField('villager', 19, 'DATA_VILLAGER_DATA', 'VILLAGER_DATA');
expectField('villager', 20, 'DATA_VILLAGER_DATA_FINALIZED', 'BOOLEAN');
expectField('zombie_villager', 16, 'DATA_BABY_ID', 'BOOLEAN');
expectField('zombie_villager', 17, 'DATA_SPECIAL_TYPE_ID', 'INT');
expectField('zombie_villager', 18, 'DATA_DROWNED_CONVERSION_ID', 'BOOLEAN');
expectField('zombie_villager', 19, 'DATA_CONVERTING_ID', 'BOOLEAN');
expectField('zombie_villager', 20, 'DATA_VILLAGER_DATA', 'VILLAGER_DATA');
expectField('zombie_villager', 21, 'DATA_VILLAGER_DATA_FINALIZED', 'BOOLEAN');
expectField('zombie', 16, 'DATA_BABY_ID', 'BOOLEAN');
expectField('zombie', 17, 'DATA_SPECIAL_TYPE_ID', 'INT');
expectField('skeleton', 16, 'DATA_STRAY_CONVERSION_ID', 'BOOLEAN');
expectField('blaze', 16, 'DATA_FLAGS_ID', 'BYTE');
expectField('ghast', 16, 'DATA_IS_CHARGING', 'BOOLEAN');
expectField('witch', 16, 'IS_CELEBRATING', 'BOOLEAN');
expectField('witch', 17, 'DATA_USING_ITEM', 'BOOLEAN');
expectField('guardian', 16, 'DATA_ID_MOVING', 'BOOLEAN');
expectField('guardian', 17, 'DATA_ID_ATTACK_TARGET', 'INT');
expectField('shulker', 16, 'DATA_ATTACH_FACE_ID', 'DIRECTION');
expectField('shulker', 17, 'DATA_PEEK_ID', 'BYTE');
expectField('shulker', 18, 'DATA_COLOR_ID', 'BYTE');
expectField('horse', 18, 'DATA_ID_FLAGS', 'BYTE');
expectField('horse', 19, 'DATA_ID_TYPE_VARIANT', 'INT');
expectField('llama', 18, 'DATA_ID_FLAGS', 'BYTE');
expectField('llama', 20, 'DATA_STRENGTH_ID', 'INT');
expectField('llama', 21, 'DATA_VARIANT_ID', 'INT');
expectField('pig', 16, 'DATA_BABY_ID', 'BOOLEAN');
expectField('pig', 18, 'DATA_BOOST_TIME', 'INT');
expectField('pig', 19, 'DATA_VARIANT_ID', 'PIG_VARIANT');
expectField('cow', 18, 'DATA_VARIANT_ID', 'COW_VARIANT');
expectField('chicken', 18, 'DATA_VARIANT_ID', 'CHICKEN_VARIANT');
expectField('frog', 18, 'DATA_VARIANT_ID', 'FROG_VARIANT');
expectField('frog', 19, 'DATA_TONGUE_TARGET_ID', 'OPTIONAL_UNSIGNED_INT');
expectField('axolotl', 17, 'AGE_LOCKED', 'BOOLEAN');
expectField('axolotl', 18, 'DATA_VARIANT', 'INT');
expectField('axolotl', 19, 'DATA_PLAYING_DEAD', 'BOOLEAN');
expectField('axolotl', 20, 'FROM_BUCKET', 'BOOLEAN');
expectField('bee', 16, 'DATA_BABY_ID', 'BOOLEAN');
expectField('bee', 17, 'AGE_LOCKED', 'BOOLEAN');
expectField('bee', 18, 'DATA_FLAGS_ID', 'BYTE');
expectField('bee', 19, 'DATA_ANGER_END_TIME', 'LONG');
expectField('fox', 18, 'DATA_TYPE_ID', 'INT');
expectField('fox', 19, 'DATA_FLAGS_ID', 'BYTE');
expectField('panda', 18, 'UNHAPPY_COUNTER', 'INT');
expectField('panda', 23, 'DATA_ID_FLAGS', 'BYTE');
expectField('rabbit', 18, 'DATA_TYPE_ID', 'INT');
expectField('tropical_fish', 16, 'FROM_BUCKET', 'BOOLEAN');
expectField('tropical_fish', 17, 'DATA_ID_TYPE_VARIANT', 'INT');
expectField('armadillo', 18, 'ARMADILLO_STATE', 'ARMADILLO_STATE');
expectField('copper_golem', 16, 'DATA_WEATHER_STATE', 'WEATHERING_COPPER_STATE');
expectField('copper_golem', 17, 'COPPER_GOLEM_STATE', 'COPPER_GOLEM_STATE');
expectField('zombie_nautilus', 18, 'DATA_FLAGS_ID', 'BYTE');
expectField('zombie_nautilus', 21, 'DATA_VARIANT_ID', 'ZOMBIE_NAUTILUS_VARIANT');
expectField('allay', 16, 'DATA_DANCING', 'BOOLEAN');
expectField('allay', 17, 'DATA_CAN_DUPLICATE', 'BOOLEAN');
expectField('bogged', 16, 'DATA_SHEARED', 'BOOLEAN');
expectField('camel', 17, 'AGE_LOCKED', 'BOOLEAN');
expectField('camel', 18, 'DATA_ID_FLAGS', 'BYTE');
expectField('camel', 19, 'DASH', 'BOOLEAN');
expectField('camel', 20, 'LAST_POSE_CHANGE_TICK', 'LONG');
expectField('wither', 16, 'DATA_TARGET_A', 'INT');
expectField('wither', 17, 'DATA_TARGET_B', 'INT');
expectField('wither', 18, 'DATA_TARGET_C', 'INT');
expectField('wither', 19, 'DATA_ID_INV', 'INT');
expectField('vindicator', 16, 'IS_CELEBRATING', 'BOOLEAN');
expectField('evoker', 16, 'IS_CELEBRATING', 'BOOLEAN');
expectField('evoker', 17, 'DATA_SPELL_CASTING_ID', 'BYTE');
expectField('player', 15, 'DATA_PLAYER_MAIN_HAND', 'HUMANOID_ARM');
expectField('player', 16, 'DATA_PLAYER_MODE_CUSTOMISATION', 'BYTE');
expectField('player', 17, 'DATA_PLAYER_ABSORPTION_ID', 'FLOAT');
expectField('player', 18, 'DATA_SCORE_ID', 'INT');
expectField('player', 19, 'DATA_SHOULDER_PARROT_LEFT', 'OPTIONAL_UNSIGNED_INT');
expectField('player', 20, 'DATA_SHOULDER_PARROT_RIGHT', 'OPTIONAL_UNSIGNED_INT');

// ---- spot checks: other entities -------------------------------------------
expectField('item', 8, 'DATA_ITEM', 'ITEM_STACK');
expectField('armor_stand', 15, 'DATA_CLIENT_FLAGS', 'BYTE');
expectField('armor_stand', 16, 'DATA_HEAD_POSE', 'ROTATIONS');
expectField('armor_stand', 17, 'DATA_BODY_POSE', 'ROTATIONS');
expectField('armor_stand', 18, 'DATA_LEFT_ARM_POSE', 'ROTATIONS');
expectField('armor_stand', 19, 'DATA_RIGHT_ARM_POSE', 'ROTATIONS');
expectField('armor_stand', 20, 'DATA_LEFT_LEG_POSE', 'ROTATIONS');
expectField('armor_stand', 21, 'DATA_RIGHT_LEG_POSE', 'ROTATIONS');
expectField('item_frame', 8, 'DATA_DIRECTION', 'DIRECTION');
expectField('item_frame', 9, 'DATA_ITEM', 'ITEM_STACK');
expectField('item_frame', 10, 'DATA_ROTATION', 'INT');
expectField('glow_item_frame', 8, 'DATA_DIRECTION', 'DIRECTION');
expectField('glow_item_frame', 9, 'DATA_ITEM', 'ITEM_STACK');
expectField('painting', 8, 'DATA_DIRECTION', 'DIRECTION');
expectField('painting', 9, 'DATA_PAINTING_VARIANT_ID', 'PAINTING_VARIANT');
expectField('oak_boat', 8, 'DATA_ID_HURT', 'INT');
expectField('oak_boat', 10, 'DATA_ID_DAMAGE', 'FLOAT');
expectField('oak_boat', 11, 'DATA_ID_PADDLE_LEFT', 'BOOLEAN');
expectField('oak_boat', 12, 'DATA_ID_PADDLE_RIGHT', 'BOOLEAN');
expectField('oak_boat', 13, 'DATA_ID_BUBBLE_TIME', 'INT');
expectField('bamboo_raft', 13, 'DATA_ID_BUBBLE_TIME', 'INT');
expectField('minecart', 8, 'DATA_ID_HURT', 'INT');
expectField('minecart', 11, 'DATA_ID_CUSTOM_DISPLAY_BLOCK', 'OPTIONAL_BLOCK_STATE');
expectField('minecart', 12, 'DATA_ID_DISPLAY_OFFSET', 'INT');
expectField('furnace_minecart', 13, 'DATA_ID_FUEL', 'BOOLEAN');
expectField('command_block_minecart', 13, 'DATA_ID_COMMAND_NAME', 'STRING');
expectField('command_block_minecart', 14, 'DATA_ID_LAST_OUTPUT', 'COMPONENT');
expectField('tnt_minecart', 12, 'DATA_ID_DISPLAY_OFFSET', 'INT');
expectField('tnt', 8, 'DATA_FUSE_ID', 'INT');
expectField('tnt', 9, 'DATA_BLOCK_STATE_ID', 'BLOCK_STATE');
expectField('falling_block', 8, 'DATA_START_POS', 'BLOCK_POS');
expectField('experience_orb', 8, 'DATA_VALUE', 'INT');
expectField('fishing_bobber', 8, 'DATA_HOOKED_ENTITY', 'INT');
expectField('fishing_bobber', 9, 'DATA_BITING', 'BOOLEAN');
expectField('area_effect_cloud', 8, 'DATA_RADIUS', 'FLOAT');
expectField('area_effect_cloud', 9, 'DATA_WAITING', 'BOOLEAN');
expectField('area_effect_cloud', 10, 'DATA_PARTICLE', 'PARTICLE');
expectField('arrow', 8, 'ID_FLAGS', 'BYTE');
expectField('arrow', 9, 'PIERCE_LEVEL', 'BYTE');
expectField('arrow', 10, 'IN_GROUND', 'BOOLEAN');
expectField('arrow', 11, 'ID_EFFECT_COLOR', 'INT');
expectField('spectral_arrow', 8, 'ID_FLAGS', 'BYTE');
expectField('spectral_arrow', 10, 'IN_GROUND', 'BOOLEAN');
ok('leash_knot and marker have Entity fields only (0..7)',
  ['leash_knot', 'marker'].every((n) => ent(n).entries.length === 8));
ok('arrow/spectral_arrow/trident own counts', ent('arrow').entries.length === 12 && ent('spectral_arrow').entries.length === 11 && ent('trident').entries.length === 13);
const dispCommon = [8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22];
const dispExpect = ['DATA_TRANSFORMATION_INTERPOLATION_START_DELTA_TICKS_ID:INT', 'DATA_TRANSFORMATION_INTERPOLATION_DURATION_ID:INT', 'DATA_POS_ROT_INTERPOLATION_DURATION_ID:INT', 'DATA_TRANSLATION_ID:VECTOR3', 'DATA_SCALE_ID:VECTOR3', 'DATA_LEFT_ROTATION_ID:QUATERNION', 'DATA_RIGHT_ROTATION_ID:QUATERNION', 'DATA_BILLBOARD_RENDER_CONSTRAINTS_ID:BYTE', 'DATA_BRIGHTNESS_OVERRIDE_ID:INT', 'DATA_VIEW_RANGE_ID:FLOAT', 'DATA_SHADOW_RADIUS_ID:FLOAT', 'DATA_SHADOW_STRENGTH_ID:FLOAT', 'DATA_WIDTH_ID:FLOAT', 'DATA_HEIGHT_ID:FLOAT', 'DATA_GLOW_COLOR_OVERRIDE_ID:INT'];
ok('Display 8..22 common fields exact', ['item_display', 'block_display', 'text_display'].every((n) => dispCommon.every((idx, i) => fld(fieldAt(n, idx)) === dispExpect[i])));
expectField('item_display', 23, 'DATA_ITEM_STACK_ID', 'ITEM_STACK');
expectField('item_display', 24, 'DATA_ITEM_DISPLAY_ID', 'BYTE');
expectField('block_display', 23, 'DATA_BLOCK_STATE_ID', 'BLOCK_STATE');
expectField('text_display', 23, 'DATA_TEXT_ID', 'COMPONENT');
expectField('text_display', 24, 'DATA_LINE_WIDTH_ID', 'INT');
expectField('text_display', 25, 'DATA_BACKGROUND_COLOR_ID', 'INT');
expectField('text_display', 26, 'DATA_TEXT_OPACITY_ID', 'BYTE');
expectField('text_display', 27, 'DATA_STYLE_FLAGS_ID', 'BYTE');
expectField('mannequin', 17, 'DATA_PROFILE', 'RESOLVABLE_PROFILE');
expectField('mannequin', 19, 'DATA_DESCRIPTION', 'OPTIONAL_COMPONENT');
expectField('cushion', 8, 'DATA_COLOR', 'DYE_COLOR');
expectField('interaction', 8, 'DATA_WIDTH_ID', 'FLOAT');
expectField('ominous_item_spawner', 8, 'DATA_ITEM', 'ITEM_STACK');
expectField('splash_potion', 8, 'DATA_ITEM_STACK', 'ITEM_STACK');
expectField('trident', 8, 'ID_FLAGS', 'BYTE');
expectField('trident', 9, 'PIERCE_LEVEL', 'BYTE');
expectField('end_crystal', 8, 'DATA_BEAM_TARGET', 'OPTIONAL_BLOCK_POS');
expectField('end_crystal', 9, 'DATA_SHOW_BOTTOM', 'BOOLEAN');
expectField('firework_rocket', 8, 'DATA_ID_FIREWORKS_ITEM', 'ITEM_STACK');
expectField('small_fireball', 8, 'DATA_ITEM_STACK', 'ITEM_STACK');
expectField('wither_skull', 8, 'DATA_DANGEROUS', 'BOOLEAN');

console.log(`\nentity-metadata-data263: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
