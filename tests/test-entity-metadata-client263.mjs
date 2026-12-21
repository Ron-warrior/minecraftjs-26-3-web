// Client entity metadata for real 26.3 indices/serializers.
// Run: node tests/test-entity-metadata-client263.mjs
import fs from 'node:fs';
import { EntityManager } from '../app/js/game/entities.js';
import {
  metadataEntityName263, mobEntityName263, objectEntityName263,
  LEGACY_MOB_NAME263, unpackDisplayBrightness263, blockStateValue263,
  cartFromPacket263,
} from '../app/js/game/other-entities263.js';
import {
  METADATA_SERIALIZERS263, METADATA_SERIALIZER_COUNT263,
  entityMetaIndex263, entityMetaField263, entityMetadataEntries263,
  metadataFieldAlias263, POSE263, SHARED_FLAGS263, LIVING_FLAGS263, MOB_FLAGS263,
} from '../app/js/world/entityMetadata263.js';
import { cartDisplayCell, paintingVariantFor } from '../app/js/render/other-entities263.js';

const root = new URL('../', import.meta.url).pathname;
let passed = 0, failed = 0;
const failures = [];
function ok(name, cond, detail = '') {
  if (cond) { passed++; return true; }
  failed++; failures.push(name + (detail ? ': ' + detail : ''));
  console.error('FAIL ' + name + (detail ? ': ' + detail : ''));
  return false;
}
const near = (a, b, eps = 1e-4) => Math.abs(a - b) <= eps;
const bare = (s) => String(s || '').replace(/^minecraft:/, '');

function makeGame() {
  return {
    entityId: 7, username: 'Test', playerUuid: 'uuid',
    entityRenderer: { remove() {} },
    settings: {}, particles: {}, sound: {},
    player: { x: 0, y: 64, z: 0, yaw: 0, pitch: 0, width: 0.6, height: 1.8, onGround: true },
    inventory: { held: () => null, armor: [null, null, null, null] },
    scoreboard: { players: new Map() },
    effects: new Map(), interaction: {}, selfMetadata: {}, hurtTime: 0, ticks: 0,
    hud: { lines: [], addChat() {} },
  };
}
function makeManager() {
  const g = makeGame();
  const mgr = new EntityManager(g);
  g.entities = mgr;
  return { g, mgr };
}
function spawnMob(mgr, type, extra = {}) {
  return mgr.spawnMob({ entityId: extra.entityId || 100 + type, type, x: 1, y: 64, z: 2, yaw: 0, pitch: 0, headPitch: 0, velocity: { x: 0, y: 0, z: 0 }, metadata: {}, ...extra });
}
function spawnObj(mgr, type, extra = {}) {
  return mgr.spawnObject({ entityId: extra.entityId || 300 + type, type, x: 1, y: 64, z: 2, yaw: 0, pitch: 0, objectData: 0, velocity: { x: 0, y: 0, z: 0 }, metadata: {}, ...extra });
}
// Apply metadata using a real 26.3 field alias/index for the entity.
function setField(mgr, e, field, value) {
  const idx = entityMetaIndex263(metadataEntityName263(e), field);
  if (idx < 0) { ok(`field ${field} exists on ${metadataEntityName263(e)}`, false); return; }
  mgr.setMetadata(e.id, { [idx]: value });
}

// ---- 1. metadata data/index resolution -------------------------------------
{
  ok('44 real serializer types registered', METADATA_SERIALIZERS263.length === 44 && METADATA_SERIALIZER_COUNT263 === 44);
  ok('serializer order: 0 BYTE, 7 ITEM_STACK, 9 ROTATIONS, 20 POSE, 39 VECTOR3, 40 QUATERNION, 43 DYE_COLOR',
    METADATA_SERIALIZERS263[0].name === 'BYTE' && METADATA_SERIALIZERS263[7].name === 'ITEM_STACK' &&
    METADATA_SERIALIZERS263[9].name === 'ROTATIONS' && METADATA_SERIALIZERS263[20].name === 'POSE' &&
    METADATA_SERIALIZERS263[39].name === 'VECTOR3' && METADATA_SERIALIZERS263[40].name === 'QUATERNION' &&
    METADATA_SERIALIZERS263[43].name === 'DYE_COLOR');
  ok('default entity body indices: 0 flags BYTE, 1 air INT, 2 name OPTIONAL_COMPONENT, 3 visible BOOLEAN, 4 silent, 5 no_gravity, 6 pose POSE, 7 frozen INT',
    entityMetaField263('zombie', 0).field === 'DATA_SHARED_FLAGS_ID' && entityMetaField263('zombie', 0).serializer === 'BYTE' &&
    entityMetaField263('zombie', 1).serializer === 'INT' && entityMetaField263('zombie', 2).serializer === 'OPTIONAL_COMPONENT' &&
    entityMetaField263('zombie', 3).serializer === 'BOOLEAN' && entityMetaField263('zombie', 6).serializer === 'POSE' &&
    entityMetaField263('zombie', 7).serializer === 'INT');
  ok('living indices 8..14', entityMetaField263('zombie', 8).field === 'DATA_LIVING_ENTITY_FLAGS' &&
    entityMetaField263('zombie', 9).field === 'DATA_HEALTH_ID' && entityMetaField263('zombie', 9).serializer === 'FLOAT' &&
    entityMetaField263('zombie', 10).serializer === 'PARTICLES' && /SLEEPING_POS_ID$/.test(entityMetaField263('zombie', 14).field));
  ok('mob indices 15..16', entityMetaField263('zombie', 15).field === 'DATA_MOB_FLAGS_ID' && entityMetaField263('zombie', 16).field === 'DATA_BABY_ID');
  let mobCount = 0, mobBad = 0;
  for (const [type, name] of Object.entries(LEGACY_MOB_NAME263)) {
    mobCount++;
    const f0 = entityMetaField263(name, 0), f9 = entityMetaField263(name, 9);
    if (!f0 || f0.field !== 'DATA_SHARED_FLAGS_ID' || !f9 || f9.field !== 'DATA_HEALTH_ID' || f9.serializer !== 'FLOAT') mobBad++;
    if (entriesNotContiguous(entityMetadataEntries263(name))) mobBad++;
  }
  ok(`all ${mobCount} legacy mob type ids map to a real 26.3 metadata table (87 registry mobs + legacy aliases)`, mobCount >= 87 && mobCount === 90 && mobBad === 0, String(mobBad));
  ok('flag constants', SHARED_FLAGS263.ON_FIRE === 1 && SHARED_FLAGS263.SPRINTING === 8 && SHARED_FLAGS263.SWALLOWING === undefined &&
    SHARED_FLAGS263.SWIMMING === 16 && SHARED_FLAGS263.INVISIBLE === 32 && SHARED_FLAGS263.GLOWING === 64 &&
    MOB_FLAGS263.NO_AI === 1 && MOB_FLAGS263.AGGRESSIVE === 4 && LIVING_FLAGS263.IS_USING === 1);
  ok('pose ordinals', POSE263.CROUCHING === 5 && POSE263.SLEEPING === 2 && POSE263.SWIMMING === 3);
  ok('item-frame metadata indices 8 direction, 9 item, 10 rotation',
    entityMetaIndex263('item_frame', 'direction') === 8 && entityMetaIndex263('item_frame', 'item') === 9 && entityMetaIndex263('item_frame', 'rotation') === 10);
  ok('painting metadata 8 direction, 9 painting_variant',
    entityMetaIndex263('painting', 'direction') === 8 && entityMetaIndex263('painting', 'painting_variant') === 9);
  ok('minecart metadata 8 hurt, 9 hurtdir, 10 damage, 11 custom_display_block, 12 display_offset',
    entityMetaIndex263('minecart', 'id_hurt') === 8 && entityMetaIndex263('minecart', 'id_hurtdir') === 9 &&
    entityMetaIndex263('minecart', 'id_damage') === 10 && entityMetaIndex263('minecart', 'id_custom_display_block') === 11 &&
    entityMetaIndex263('minecart', 'id_display_offset') === 12);
  ok('boat metadata 8 hurt, 9 hurtdir, 10 damage, 11 paddle_left, 12 paddle_right, 13 bubble_time',
    entityMetaIndex263('oak_boat', 'id_hurt') === 8 && entityMetaIndex263('oak_boat', 'id_paddle_left') === 11 &&
    entityMetaIndex263('oak_boat', 'id_paddle_right') === 12 && entityMetaIndex263('oak_boat', 'id_bubble_time') === 13);
  ok('fishing bobber metadata 8 hooked_entity, 9 biting',
    entityMetaIndex263('fishing_bobber', 'hooked_entity') === 8 && entityMetaIndex263('fishing_bobber', 'biting') === 9);
  ok('area effect cloud metadata 8 radius, 9 waiting, 10 particle',
    entityMetaIndex263('area_effect_cloud', 'radius') === 8 && entityMetaIndex263('area_effect_cloud', 'waiting') === 9 &&
    entityMetaIndex263('area_effect_cloud', 'particle') === 10);
  ok('display metadata 11 translation, 12 scale, 13 left_rotation, 14 right_rotation, 15 billboard, 16 brightness, 17 view_range',
    entityMetaIndex263('item_display', 'translation') === 11 && entityMetaIndex263('item_display', 'scale') === 12 &&
    entityMetaIndex263('item_display', 'left_rotation') === 13 && entityMetaIndex263('item_display', 'right_rotation') === 14 &&
    entityMetaIndex263('item_display', 'billboard_render_constraints') === 15 && entityMetaIndex263('item_display', 'brightness_override') === 16 &&
    entityMetaIndex263('item_display', 'view_range') === 17);
  ok('display-specific metadata: item 23/24, block 23, text 23..27',
    entityMetaIndex263('item_display', 'item_stack') === 23 && entityMetaIndex263('item_display', 'item_display') === 24 &&
    entityMetaIndex263('block_display', 'block_state') === 23 && entityMetaIndex263('text_display', 'text') === 23 &&
    entityMetaIndex263('text_display', 'line_width') === 24 && entityMetaIndex263('text_display', 'background_color') === 25 &&
    entityMetaIndex263('text_display', 'text_opacity') === 26 && entityMetaIndex263('text_display', 'style_flags') === 27);
  ok('armor stand metadata 15 client_flags, 16..21 poses',
    entityMetaIndex263('armor_stand', 'client_flags') === 15 && entityMetaIndex263('armor_stand', 'head_pose') === 16 &&
    entityMetaIndex263('armor_stand', 'right_leg_pose') === 21);
  ok('villager metadata 19 villager_data; creeper 16 swell_dir 17 is_powered 18 is_ignited',
    entityMetaIndex263('villager', 'villager_data') === 19 && entityMetaIndex263('creeper', 'swell_dir') === 16 &&
    entityMetaIndex263('creeper', 'is_powered') === 17 && entityMetaIndex263('creeper', 'is_ignited') === 18);
}

function entriesNotContiguous(entries) {
  for (let i = 0; i < entries.length; i++) if (entries[i].index !== i) return true;
  return false;
}

// ---- 2. entity name resolution ---------------------------------------------
{
  ok('legacy mob type 50 -> creeper, 129 -> cat, 159 -> zombie_villager',
    mobEntityName263(50) === 'creeper' && mobEntityName263(129) === 'cat' && mobEntityName263(159) === 'zombie_villager');
  ok('metadataEntityName263 covers player, armor stand, item, boats, carts, frames, painting, displays, cloud, bobber, leash, projectiles',
    metadataEntityName263({ kind: 'player' }) === 'player' &&
    metadataEntityName263({ kind: 'armorstand' }) === 'armor_stand' &&
    metadataEntityName263({ kind: 'item' }) === 'item' &&
    metadataEntityName263({ kind: 'boat', boatType: 'spruce', chest: true }) === 'spruce_chest_boat' &&
    metadataEntityName263({ kind: 'minecart', cartKind: 'hopper_minecart' }) === 'hopper_minecart' &&
    metadataEntityName263({ kind: 'itemframe', name263: 'minecraft:glow_item_frame' }) === 'glow_item_frame' &&
    metadataEntityName263({ kind: 'painting' }) === 'painting' &&
    metadataEntityName263({ kind: 'display', displayType: 'text' }) === 'text_display' &&
    metadataEntityName263({ kind: 'cloud' }) === 'area_effect_cloud' &&
    metadataEntityName263({ kind: 'fishhook' }) === 'fishing_bobber' &&
    metadataEntityName263({ kind: 'leash' }) === 'leash_knot' &&
    metadataEntityName263({ kind: 'projectile', type: 65 }) === 'ender_pearl' &&
    metadataEntityName263({ kind: 'xp' }) === 'experience_orb');
  ok('object legacy type names', objectEntityName263(2) === 'item' && objectEntityName263(60) === 'arrow' &&
    objectEntityName263(71) === 'item_frame' && objectEntityName263(90) === 'fishing_bobber' && objectEntityName263(78) === 'armor_stand');
  ok('display brightness unpack (block << 4 | sky << 20)', (() => {
    const b = unpackDisplayBrightness263((7 << 4) | (5 << 20));
    return b && b.block === 7 && b.sky === 5 && unpackDisplayBrightness263(-1) === null;
  })());
  ok('block state value helper', blockStateValue263(1234).state === 1234 && blockStateValue263(null) === null);
}

// ---- 3. shared flags, air, name, pose, living, health, mob flags -----------
{
  const { mgr } = makeManager();
  const e = spawnMob(mgr, 50);
  ok('spawned mob gets 26.3 name/entity263', e.name263 === 'minecraft:creeper' && e.entityName263 === 'creeper' && e.entity263.name === 'creeper');
  setField(mgr, e, 'shared_flags', 1 | 2 | 8 | 16 | 32 | 64 | 128);
  ok('shared flags decode on-fire/crouching/sprinting/swimming/invisible/glowing/fall-flying',
    e.onFire && e.sneaking && e.sprinting && e.swimming && e.invisible && e.glowing && e.fallFlying);
  setField(mgr, e, 'shared_flags', 1);
  ok('shared flags clear old bits', e.onFire && !e.invisible && !e.glowing && !e.sneaking);
  setField(mgr, e, 'air_supply', 150);
  ok('air supply', e.air === 150);
  setField(mgr, e, 'custom_name', { text: 'Boom', extra: [{ text: '!' }] });
  setField(mgr, e, 'custom_name_visible', true);
  ok('custom name component decoded to plain text + visible', e.customName === 'Boom!' && e.nameVisible === true);
  setField(mgr, e, 'silent', true); setField(mgr, e, 'no_gravity', true);
  ok('silent and no gravity', e.silent === true && e.noGravity === true);
  setField(mgr, e, 'pose', POSE263.CROUCHING);
  ok('pose crouching sets pose name and sneak', e.pose263 === 5 && e.pose === 'crouching' && e.sneaking === true);
  setField(mgr, e, 'pose', POSE263.SWIMMING);
  ok('pose swimming sets swimming and clears crouching', e.pose === 'swimming' && e.swimming === true && e.sneaking === false);
  setField(mgr, e, 'ticks_frozen', 70);
  ok('ticks frozen', e.ticksFrozen === 70 && e.frozen === true && near(e.freezePercent, 0.5));
  setField(mgr, e, 'living_entity_flags', 1 | 2 | 4);
  ok('living flags: using item, off hand, spin attack', e.usingItem && e.offHand && e.spinAttack && e.handState === 3);
  setField(mgr, e, 'health', 12.5);
  ok('health is a real 26.3 FLOAT (12.5)', e.health === 12.5);
  setField(mgr, e, 'effect_particles', [{ id: 5, color: 0x336699 }]);
  setField(mgr, e, 'effect_ambience', true);
  ok('effect particles list and ambience', Array.isArray(e.effectParticles) && e.effectParticles[0].id === 5 && e.effectColor === 0x336699 && e.effectAmbience === true);
  setField(mgr, e, 'arrow_count', 3); setField(mgr, e, 'stinger_count', 2);
  ok('arrow and stinger counts', e.arrowCount === 3 && e.stingerCount === 2);
  setField(mgr, e, 'sleeping_pos', { x: 10, y: 64, z: 12 });
  ok('sleeping pos sets bed position and sleeping', e.sleeping === true && e.bedPos.x === 10 && e.sleepingPos.z === 12);
  setField(mgr, e, 'mob_flags', 1 | 2 | 4);
  ok('mob flags: no AI, left handed, aggressive', e.noAI && e.leftHanded && e.aggressive);
  // legacy index 6 must NOT be read as health any more (it is POSE for real 26.3).
  mgr.setMetadata(e.id, { 6: 1 });
  ok('legacy packed index 6 is real pose FALL_FLYING, not health', e.pose === 'fall_flying' && e.health === 12.5);
  // partial update keeps earlier values
  mgr.setMetadata(e.id, { [entityMetaIndex263('creeper', 'is_powered')]: true });
  ok('partial metadata update keeps earlier fields', e.powered === true && e.health === 12.5 && e.customName === 'Boom!');
}

// ---- 4. per-mob real 26.3 metadata -----------------------------------------
{
  const { mgr } = makeManager();
  // Creeper
  const cr = spawnMob(mgr, 50);
  setField(mgr, cr, 'swell_dir', 15); setField(mgr, cr, 'is_powered', true); setField(mgr, cr, 'is_ignited', true);
  ok('creeper: swell_dir 15, powered, ignited', cr.creeperState === 15 && cr.powered === true && cr.ignited === true);
  // Sheep
  const sh = spawnMob(mgr, 91);
  setField(mgr, sh, 'baby', true); setField(mgr, sh, 'wool_id', 14 | 16);
  ok('sheep: wool colour 14 + sheared bit 16, baby boolean', sh.fleece === 14 && sh.sheared === true && sh.child === true && sh.wool263 === 30);
  // Slime
  const sl = spawnMob(mgr, 55);
  setField(mgr, sl, 'id_size', 3);
  ok('slime: id_size 3 drives size and hitbox (0.51 * 3)', sl.size === 3 && near(sl.width, 1.53) && near(sl.height, 1.53));
  // Enderman
  const en = spawnMob(mgr, 58);
  setField(mgr, en, 'carry_state', 42); setField(mgr, en, 'creepy', true); setField(mgr, en, 'stared_at', true);
  ok('enderman: carried block state, creepy/screaming, stared_at', en.carried === 42 && en.screaming === true && en.staredAt === true);
  setField(mgr, en, 'carry_state', null);
  ok('enderman: null carry state clears carried block', en.carried === 0 && en.carriedBlockState === null);
  // Wolf
  const wf = spawnMob(mgr, 95);
  setField(mgr, wf, 'flags_id', 1 | 4); setField(mgr, wf, 'collar_color', 11); setField(mgr, wf, 'variant_id', 5); setField(mgr, wf, 'health', 15);
  ok('wolf: tamed + sitting, collar colour 11, variant holder, health float -> wolfHealth',
    wf.tamed && wf.sitting && wf.collar === 11 && wf.wolfVariant263 === 5 && wf.wolfHealth === 15);
  setField(mgr, wf, 'anger_end_time', 99999);
  ok('wolf: anger end time in the future sets angry', wf.angry === true && wf.angerEndTime263 === 99999);
  // Cat
  const ct = spawnMob(mgr, 129);
  setField(mgr, ct, 'flags_id', 1 | 4); setField(mgr, ct, 'variant_id', 4); setField(mgr, ct, 'collar_color', 3); setField(mgr, ct, 'is_lying', true);
  ok('cat: tame/sit flags, variant 4, collar 3, lying', ct.tamed && ct.sitting && ct.catType === 4 && ct.collar === 3 && ct.lying === true);
  // Villager
  const vg = spawnMob(mgr, 120);
  setField(mgr, vg, 'villager_data', { type: 2, profession: 5, level: 3 });
  ok('villager: villager_data compound -> profession farmer (legacy skin 0), level 3, type 2, texture name',
    vg.villagerProfession === 5 && vg.villagerLevel === 3 && vg.villagerType === 2 && vg.profession === 0 && vg.villagerProfessionName === 'farmer');
  setField(mgr, vg, 'villager_data', { type: 2, profession: 9, level: 5 });
  ok('villager: librarian -> legacy skin 1, level 5', vg.profession === 1 && vg.villagerLevel === 5 && vg.villagerProfessionName === 'librarian');
  // Horse family
  const hs = spawnMob(mgr, 100);
  setField(mgr, hs, 'id_flags', 2 | 4 | 8); setField(mgr, hs, 'id_type_variant', 0 | (3 << 8));
  ok('horse: flags tamed/saddled/chested, type_variant type 0 + markings 3', hs.tamed && hs.saddled && hs.chested && hs.horseType === 0 && hs.horseVariant === 3);
  // Donkey chest flag
  const dn = spawnMob(mgr, 119);
  setField(mgr, dn, 'id_flags', 2); setField(mgr, dn, 'id_chest', true);
  ok('donkey: chest boolean', dn.chested === true && dn.tamed === true);
  // Llama
  const ll = spawnMob(mgr, 116);
  setField(mgr, ll, 'variant_id', 2); setField(mgr, ll, 'strength_id', 4);
  ok('llama: variant 2 -> coat 2', ll.llamaCoat === 2 && ll.llamaVariant263 === 2);
  // Rabbit, fox, frog, axolotl, panda, strider, polar bear, parrot
  const rb = spawnMob(mgr, 101); setField(mgr, rb, 'type', 99);
  const fx = spawnMob(mgr, 133); setField(mgr, fx, 'type', 1);
  const fg = spawnMob(mgr, 134); setField(mgr, fg, 'variant_id', 2);
  const ax = spawnMob(mgr, 123); setField(mgr, ax, 'variant', 1);
  const pd = spawnMob(mgr, 142); setField(mgr, pd, 'main_gene', 3); setField(mgr, pd, 'hidden_gene', 5);
  const st = spawnMob(mgr, 150); setField(mgr, st, 'suffocating', true);
  const pb = spawnMob(mgr, 112); setField(mgr, pb, 'standing_id', true);
  const pr = spawnMob(mgr, 117); setField(mgr, pr, 'flags_id', 1 | 4); setField(mgr, pr, 'variant_id', 3);
  ok('rabbit type 99, fox type 1, frog variant 2, axolotl variant 1, panda genes, strider cold, polar standing, parrot flags/variant',
    rb.rabbitType === 99 && fx.foxType === 1 && fg.frogVariant === 2 && ax.axolotlVariant === 1 &&
    pd.pandaVariant === 3 && pd.pandaHiddenGene === 5 && st.striderCold === true && pb.standing === true &&
    pr.sitting && pr.tamed && pr.parrotVariant === 3);
  // Fish
  const sm = spawnMob(mgr, 106); setField(mgr, sm, 'type', 2);
  const pf = spawnMob(mgr, 107); setField(mgr, pf, 'puff_state', 2);
  // Real 26.3 TropicalFish.packVariant: (Base.id << 8 | pattern index) | base << 16 | pattern colour << 24.
  const tropPacked = ((1 << 8) | 1) | (3 << 16) | (1 << 24);
  const tf = spawnMob(mgr, 108); setField(mgr, tf, 'id_type_variant', tropPacked);
  ok('salmon size/type 2, pufferfish puff_state 2, tropical fish packed variant decode',
    sm.salmonSize === 2 && pf.puff === 2 && tf.tropVariant263 === tropPacked && tf.tropShape === 1 && tf.tropBase === 3 && tf.tropPattern === 2 && tf.tropPatternColor === 1);
  // Guardian / elder guardian
  const gu = spawnMob(mgr, 68); setField(mgr, gu, 'id_moving', true); setField(mgr, gu, 'id_attack_target', 77);
  const eg = spawnMob(mgr, 132);
  setField(mgr, eg, 'id_attack_target', 0);
  ok('guardian moving/target and elder true, elder beam cleared', gu.guardianMoving === true && gu.guardianTarget === 77 && eg.elder === true && eg.guardianTarget === null);
  // Wither / shulker / dragon / blaze / witch / bat / bee / spider / wither skeleton
  const wi = spawnMob(mgr, 64); setField(mgr, wi, 'target_c', 55); setField(mgr, wi, 'id_inv', 120);
  const sk = spawnMob(mgr, 69); setField(mgr, sk, 'attach_face_id', 1); setField(mgr, sk, 'peek_id', 30); setField(mgr, sk, 'color_id', 4);
  const dr = spawnMob(mgr, 63); setField(mgr, dr, 'phase', 3);
  const bz = spawnMob(mgr, 61); setField(mgr, bz, 'flags_id', 1);
  const wc = spawnMob(mgr, 66); setField(mgr, wc, 'using_item', true); setField(mgr, wc, 'is_celebrating', true);
  const bt = spawnMob(mgr, 65); setField(mgr, bt, 'id_flags', 1);
  const be = spawnMob(mgr, 124); setField(mgr, be, 'flags_id', 4 | 8);
  const sp = spawnMob(mgr, 52); setField(mgr, sp, 'flags_id', 1);
  const ws = spawnMob(mgr, 156);
  ok('wither target/invulTime, shulker face/peek/colour, dragon phase, blaze flags, witch using/celebrating, bat hanging, bee angry+nectar, spider climbing, wither_skeleton flag',
    wi.witherTargets.target_c === 55 && wi.invulTime === 120 && sk.attachFace === 1 && sk.peek === 30 && sk.shulkerColor === 4 &&
    dr.dragonPhase === 3 && bz.blazeOnFire === true && wc.usingItem && wc.celebrating && bt.hanging === true &&
    be.angry && be.nectar && sp.climbing === true && ws.wither === true);
  // Evoker/pillager/piglin/warden/sniffer/camel/goat/copper golem/creaking/allay/mooshroom/sulfur cube
  const ev = spawnMob(mgr, 114); setField(mgr, ev, 'spell_casting_id', 2); setField(mgr, ev, 'is_celebrating', true);
  const pl = spawnMob(mgr, 146); setField(mgr, pl, 'is_charging_crossbow', true);
  const pg = spawnMob(mgr, 144); setField(mgr, pg, 'is_charging_crossbow', true); setField(mgr, pg, 'is_dancing', true);
  const wd = spawnMob(mgr, 155); setField(mgr, wd, 'client_anger_level', 60);
  const sn = spawnMob(mgr, 149); setField(mgr, sn, 'state', 4);
  const cm = spawnMob(mgr, 127); setField(mgr, cm, 'dash', true);
  const gt = spawnMob(mgr, 137); setField(mgr, gt, 'is_screaming_goat', true);
  const cg = spawnMob(mgr, 130); setField(mgr, cg, 'weather_state', 2); setField(mgr, cg, 'copper_golem_state', 5);
  const ck = spawnMob(mgr, 131); setField(mgr, ck, 'is_active', true); setField(mgr, ck, 'can_move', true);
  const al = spawnMob(mgr, 121); setField(mgr, al, 'dancing', true);
  const ms = spawnMob(mgr, 96); setField(mgr, ms, 'type', 1);
  const sc = spawnMob(mgr, 151); setField(mgr, sc, 'id_size', 2);
  ok('evoker spell, pillager/piglin charge, warden anger, sniffer state, camel dash, goat scream, copper golem states, creaking active, allay dance, mooshroom type, sulfur size',
    ev.spellCasting === 2 && ev.celebrating && pl.charging && pg.charging && pg.dancing && wd.angerLevel === 60 &&
    sn.snifferState === 4 && cm.dashing === true && gt.screaming === true && cg.weatherState263 === 2 && cg.copperGolemState === 5 &&
    ck.creakingActive && ck.canMove && al.dancing && ms.mooshroomType === 1 && sc.size === 2);
  // Zombie villager / zombie special type
  const zv = spawnMob(mgr, 159);
  setField(mgr, zv, 'villager_data', { type: 1, profession: 2, level: 2 });
  ok('zombie_villager: villager_data compound -> butcher legacy skin 4, level 2', zv.villagerProfession === 2 && zv.villagerLevel === 2 && zv.villagerProfessionName === 'butcher' && zv.profession === 4);
}

// ---- 5. player, armor stand, item, frames, painting ------------------------
{
  const { mgr } = makeManager();
  mgr.spawnPlayer({ entityId: 70, x: 1, y: 64, z: 1, yaw: 0, pitch: 0, playerUUID: 'u', currentItem: 0, metadata: {} });
  const pl = mgr.map.get(70);
  ok('player spawn gets 26.3 name', pl.name263 === 'minecraft:player' && pl.entityName263 === 'player');
  mgr.setMetadata(70, { [entityMetaIndex263('player', 'shared_flags')]: 32 | 64 });
  mgr.setMetadata(70, { [entityMetaIndex263('player', 'player_mode_customisation')]: 0x05 });
  mgr.setMetadata(70, { [entityMetaIndex263('player', 'player_main_hand')]: 1 });
  mgr.setMetadata(70, { [entityMetaIndex263('player', 'pose')]: POSE263.SLEEPING });
  mgr.setMetadata(70, { [entityMetaIndex263('player', 'sleeping_pos')]: { x: 3, y: 64, z: 4 } });
  ok('player metadata: invisible/glowing flags, skinFlags, main hand, sleeping pose + bed',
    pl.invisible && pl.glowing && pl.skinFlags === 5 && pl.mainHand === 1 && pl.pose === 'sleeping' && pl.sleeping && pl.bedPos.x === 3);

  // Armor stand (spawn_entity object type 78)
  const as = spawnObj(mgr, 78);
  ok('armor stand spawn gets 26.3 name', as.kind === 'armorstand' && as.entityName263 === 'armor_stand' && as.name263 === 'minecraft:armor_stand');
  mgr.setMetadata(as.id, { [entityMetaIndex263('armor_stand', 'client_flags')]: 1 | 4 | 16 });
  ok('armor stand marker flag clears box and small flag halves it before marker', as.armorFlags === 21 && as.width === 0 && as.height === 0);
  mgr.setMetadata(as.id, { [entityMetaIndex263('armor_stand', 'client_flags')]: 1 | 4 });
  ok('armor stand small + show arms: 0.25 x 0.9875', as.width === 0.25 && as.height === 0.9875 && (as.armorFlags & 4) === 4);
  mgr.setMetadata(as.id, {
    [entityMetaIndex263('armor_stand', 'head_pose')]: { x: 10, y: 20, z: 30 },
    [entityMetaIndex263('armor_stand', 'right_arm_pose')]: { x: -170, y: 5, z: -5 },
  });
  ok('armor stand ROTATIONS poses map pitch/yaw/roll', Array.isArray(as.armorPose.head) && as.armorPose.head[0] === 10 && as.armorPose.head[1] === 20 &&
    as.armorPose.head[2] === 30 && as.armorPose.rightArm[0] === -170 && as.armorPose.rightArm[1] === 5);

  // Item entity
  const it = spawnObj(mgr, 2);
  ok('item entity name', it.kind === 'item' && it.entityName263 === 'item');
  const stack = { id: 264, count: 3, damage: 0, nbt: null, name: 'diamond' };
  mgr.setMetadata(it.id, { [entityMetaIndex263('item', 'item')]: stack });
  ok('item entity: ITEM_STACK at real index 8', it.item === stack);

  // Item frame
  const fr = spawnObj(mgr, 71, { entityId: 420, x: 2.5, y: 3.5, z: 4.5, objectData: 0, name263: 'minecraft:item_frame', entity263: { id: 74, name: 'item_frame', width: 0.5, height: 0.5 } });
  mgr.setMetadata(fr.id, {
    [entityMetaIndex263('item_frame', 'direction')]: 3, // SOUTH
    [entityMetaIndex263('item_frame', 'item')]: { id: 358, count: 1, damage: 2, nbt: { MapId: 7 } },
    [entityMetaIndex263('item_frame', 'rotation')]: 5,
  });
  ok('item frame: DIRECTION SOUTH -> facing 0, map item at index 9, rotation 5, map box 1x1',
    fr.facing === 0 && fr.item && fr.item.id === 358 && fr.rotation === 5 && near(fr.box[3] - fr.box[0], 1.0, 1e-6) && near(fr.box[5] - fr.box[2], 0.0625, 1e-6));
  mgr.setMetadata(fr.id, { [entityMetaIndex263('item_frame', 'direction')]: 4, [entityMetaIndex263('item_frame', 'item')]: null }); // WEST
  ok('item frame: DIRECTION WEST -> facing 1, empty item restores 0.75 box', fr.facing === 1 && fr.item === null &&
    near(fr.box[3] - fr.box[0], 0.0625, 1e-6) && near(fr.box[4] - fr.box[1], 0.75, 1e-6));
  const gfr = spawnObj(mgr, 71, { entityId: 421, x: 5.5, y: 3.5, z: 4.5, objectData: 0, name263: 'minecraft:glow_item_frame', glow: true });
  ok('glow frame spawn name', gfr.glow === true && gfr.entityName263 === 'glow_item_frame');

  // Painting
  const pt = mgr.spawnPainting({ entityId: 500, x: 0, y: 0, z: 0, location: { x: 1, y: 64, z: 1 }, direction: 0, variant: 'kebab', width: 1, height: 1, title: 'Kebab', name263: 'minecraft:painting', entity263: { id: 94, name: 'painting', width: 0.5, height: 0.5 } });
  mgr.setMetadata(pt.id, { [entityMetaIndex263('painting', 'direction')]: 2, [entityMetaIndex263('painting', 'painting_variant')]: 'aztec' });
  ok('painting: DIRECTION NORTH -> facing 2, PAINTING_VARIANT name aztec updates variant/title/texture',
    pt.facing === 2 && pt.variant === 'aztec' && paintingVariantFor(pt).id === 'aztec' && /painting\/aztec\.png$/.test(pt.texture));
}

// ---- 6. display metadata (item, block, text) + interpolation ---------------
{
  const { mgr, g } = makeManager();
  g.ticks = 20;
  const idp = mgr.spawnDisplay({ entityId: 600, x: 1, y: 64, z: 1, yaw: 0, pitch: 0, displayType: 'item', name263: 'minecraft:item_display', entity263: { id: 73, name: 'item_display', width: 0, height: 0 }, data: {} });
  ok('item display spawn', idp.kind === 'display' && idp.displayType === 'item' && idp.entityName263 === 'item_display');
  mgr.setMetadata(idp.id, { [entityMetaIndex263('item_display', 'transformation_interpolation_duration_id')]: 10 });
  mgr.setMetadata(idp.id, {
    [entityMetaIndex263('item_display', 'translation_id')]: { x: 1, y: 2, z: 3 },
    [entityMetaIndex263('item_display', 'scale_id')]: { x: 2, y: 2, z: 2 },
    [entityMetaIndex263('item_display', 'left_rotation_id')]: { x: 0, y: 0, z: 0, w: 1 },
    [entityMetaIndex263('item_display', 'right_rotation_id')]: { x: 0, y: 0, z: 0, w: 1 },
    [entityMetaIndex263('item_display', 'billboard_render_constraints_id')]: 2,
    [entityMetaIndex263('item_display', 'brightness_override_id')]: (7 << 4) | (5 << 20),
    [entityMetaIndex263('item_display', 'view_range_id')]: 2.5,
    [entityMetaIndex263('item_display', 'shadow_radius_id')]: 0.5,
    [entityMetaIndex263('item_display', 'shadow_strength_id')]: 0.6,
    [entityMetaIndex263('item_display', 'width_id')]: 1.2,
    [entityMetaIndex263('item_display', 'height_id')]: 0.8,
    [entityMetaIndex263('item_display', 'item_stack_id')]: { id: 264, count: 1, damage: 0, nbt: null },
    [entityMetaIndex263('item_display', 'item_display_id')]: 5,
  });
  const t = idp.data.transformation;
  ok('item display metadata: translation/scale/rotations from VECTOR3/QUATERNION fields',
    near(t.translation[0], 1) && near(t.translation[1], 2) && near(t.translation[2], 3) && near(t.scale[0], 2) &&
    Array.isArray(t.left_rotation) && t.left_rotation.length === 4);
  ok('item display metadata: billboard 2 -> horizontal, brightness packed -> {block 7, sky 5}, view/shadow/width/height',
    idp.data.billboard === 'horizontal' && idp.data.brightness && idp.data.brightness.block === 7 && idp.data.brightness.sky === 5 &&
    idp.data.view_range === 2.5 && idp.data.shadow_radius === 0.5 && idp.data.shadow_strength === 0.6 && idp.width === 1.2 && idp.height === 0.8);
  ok('item display metadata: ITEM_STACK at 23, ITEM_DISPLAY context at 24 -> head', idp.data.item && idp.data.item.id === 264 && idp.data.item_display === 'head');
  // Interpolation started from previous data: right after the patch the previous state is the old zero transform.
  const prev = idp.prevData;
  ok('display metadata starts interpolation: prevData kept and target data active', !!prev && near(prev.transformation.translation[0], 0) && near(idp.data.transformation.translation[0], 1) && idp.data.interpolation_duration === 10);

  const blk = mgr.spawnDisplay({ entityId: 601, x: 1, y: 64, z: 1, displayType: 'block', name263: 'minecraft:block_display', entity263: { id: 15, name: 'block_display', width: 0, height: 0 }, data: {} });
  mgr.setMetadata(blk.id, { [entityMetaIndex263('block_display', 'block_state_id')]: 1234 });
  ok('block display metadata: BLOCK_STATE at 23 -> data.block_state.state 1234', blk.data.block_state.state === 1234 && blk.data.block_state.name === null);

  const txt = mgr.spawnDisplay({ entityId: 602, x: 1, y: 64, z: 1, displayType: 'text', name263: 'minecraft:text_display', entity263: { id: 135, name: 'text_display', width: 0, height: 0 }, data: {} });
  mgr.setMetadata(txt.id, {
    [entityMetaIndex263('text_display', 'text_id')]: { text: 'Hello' },
    [entityMetaIndex263('text_display', 'line_width_id')]: 120,
    [entityMetaIndex263('text_display', 'background_color_id')]: 0x11223344,
    [entityMetaIndex263('text_display', 'text_opacity_id')]: 200,
    [entityMetaIndex263('text_display', 'style_flags_id')]: 1 | 8,
  });
  ok('text display metadata: text, line_width, background, opacity, style flags (shadow + left align)',
    txt.data.text && txt.data.text.text === 'Hello' && /Hello/.test(txt.data.text_json) && txt.data.line_width === 120 &&
    txt.data.background === 0x11223344 && txt.data.text_opacity === 200 && txt.data.flags === 9 &&
    txt.data.shadow === true && txt.data.alignment === 'left');
}

// ---- 7. item-3 entities: cloud, bobber, boat, minecart, arrow, tnt, xp -----
{
  const { mgr, g } = makeManager();
  const cl = mgr.spawnCloud({ entityId: 700, x: 2, y: 64, z: 2, name263: 'minecraft:area_effect_cloud', entity263: { id: 3, name: 'area_effect_cloud', width: 6, height: 0.5 } });
  mgr.setMetadata(cl.id, {
    [entityMetaIndex263('area_effect_cloud', 'radius')]: 2.25,
    [entityMetaIndex263('area_effect_cloud', 'waiting')]: true,
    [entityMetaIndex263('area_effect_cloud', 'particle')]: { id: 5, color: 0x123456 },
  });
  ok('area effect cloud metadata 8 radius / 9 waiting / 10 particle', cl.r === 2.25 && cl.radius === 2.25 && cl.waiting === true && cl.particle.id === 5 && cl.entityName263 === 'area_effect_cloud');

  const fb = spawnObj(mgr, 90, { entityId: 701, objectData: 7 });
  mgr.setMetadata(fb.id, { [entityMetaIndex263('fishing_bobber', 'hooked_entity')]: 42, [entityMetaIndex263('fishing_bobber', 'biting')]: true });
  ok('fishing bobber metadata 8 hooked entity / 9 biting', fb.kind === 'fishhook' && fb.hookedEntity263 === 42 && fb.biting === true && fb.bite263 === true);

  const bt = spawnObj(mgr, 1, { entityId: 702, objectData: 0, name263: 'minecraft:oak_boat', entity263: { id: 90, name: 'oak_boat', width: 1.375, height: 0.5625 } });
  mgr.setMetadata(bt.id, {
    [entityMetaIndex263('oak_boat', 'id_hurt')]: 4,
    [entityMetaIndex263('oak_boat', 'id_hurtdir')]: -1,
    [entityMetaIndex263('oak_boat', 'id_damage')]: 2.5,
    [entityMetaIndex263('oak_boat', 'id_paddle_left')]: true,
    [entityMetaIndex263('oak_boat', 'id_paddle_right')]: false,
    [entityMetaIndex263('oak_boat', 'id_bubble_time')]: 10,
  });
  ok('boat metadata: hurt 4, hurtdir -1, damage 2.5 float, paddle left/right, bubble time 10',
    bt.timeSinceHit === 4 && bt.forwardDirection === -1 && bt.damageTaken === 2.5 && bt.leftPaddle === true && bt.rightPaddle === false &&
    bt.paddleState263 === 1 && bt.bubbleTime263 === 10);

  const mc = spawnObj(mgr, 10, { entityId: 703, objectData: 0, name263: 'minecraft:minecart', entity263: { id: 86, name: 'minecart', width: 0.98, height: 0.7 } });
  mgr.setMetadata(mc.id, {
    [entityMetaIndex263('minecart', 'id_hurt')]: 3,
    [entityMetaIndex263('minecart', 'id_hurtdir')]: 1,
    [entityMetaIndex263('minecart', 'id_damage')]: 1.5,
    [entityMetaIndex263('minecart', 'id_custom_display_block')]: 1234,
    [entityMetaIndex263('minecart', 'id_display_offset')]: 4,
  });
  ok('minecart metadata: hurt/dir/damage, custom display block state 1234, display offset 4',
    mc.rollingAmplitude === 3 && mc.rollingDirection === 1 && mc.cartDamage === 1.5 && mc.customDisplay === true && mc.displayBlock === 1234 && mc.displayOffset === 4);
  const mapped = cartDisplayCell(mc, (st) => (st === 1234 ? 0x1234 : null));
  ok('cartDisplayCell maps a 26.3 state id through the renderer state converter', mapped === 0x1234);
  mgr.setMetadata(mc.id, { [entityMetaIndex263('minecart', 'id_custom_display_block')]: null });
  ok('minecart metadata: null custom display block clears custom display', mc.customDisplay === false && mc.displayBlock === null);

  const ar = spawnObj(mgr, 60, { entityId: 704 });
  mgr.setMetadata(ar.id, {
    [entityMetaIndex263('arrow', 'id_flags')]: 1,
    [entityMetaIndex263('arrow', 'pierce_level')]: 3,
    [entityMetaIndex263('arrow', 'in_ground')]: true,
    [entityMetaIndex263('arrow', 'id_effect_color')]: 0x336699,
  });
  ok('arrow metadata: ID_FLAGS crit bit, pierce level 3, in ground, effect colour', ar.critical === true && ar.pierceLevel === 3 && ar.inGround === true && ar.effectColor === 0x336699);

  const tn = spawnObj(mgr, 50, { entityId: 705 });
  mgr.setMetadata(tn.id, { [entityMetaIndex263('tnt', 'fuse_id')]: 42 });
  ok('tnt metadata: FUSE_ID 42', tn.kind === 'tnt' && tn.fuse === 42);

  mgr.spawnXpOrb({ entityId: 706, x: 1, y: 64, z: 1, count: 1 });
  const xp = mgr.map.get(706);
  mgr.setMetadata(706, { [entityMetaIndex263('experience_orb', 'value')]: 7 });
  ok('experience orb metadata: VALUE 7, name experience_orb', xp.count === 7 && xp.entityName263 === 'experience_orb');

  const sb = spawnObj(mgr, 61, { entityId: 707 });
  mgr.setMetadata(sb.id, { [entityMetaIndex263('snowball', 'item_stack')]: { id: 332, count: 1, damage: 0, nbt: null } });
  ok('snowball metadata: ITEM_STACK at 8', sb.kind === 'projectile' && sb.item && sb.item.id === 332);
}

// ---- 8. renderer consumption (source + pure helpers) -----------------------
{
  const src = fs.readFileSync(root + 'app/js/render/entity-renderer.js', 'utf8');
  ok('renderer uses e.glowing for the outline', src.includes('glowVisible(e) || !!(e.glowing && !e.invisible)'));
  ok('renderer uses 26.3 armor stand fields (e.armorPose / e.armorFlags)', src.includes('const pose = e.armorPose || {}') && src.includes('e.armorFlags !== undefined ? e.armorFlags'));
  ok('renderer uses villager profession overlay layer', src.includes('v.villagerProfLayer') && src.includes('entity/villager/profession/'));
  ok('renderer uses fishing bobber biting state', src.includes('v.hookSprite.position.y = e.biting ? -0.1 : 0'));
  ok('renderer rebuilds minecart display from 26.3 metadata state', src.includes('OTHER.cartDisplayCell(e, mapCartState)') && src.includes('v.cartDispKey !== dkey'));
  ok('renderer rebuilds painting when its variant metadata changes', src.includes("OTHER.paintingVariantFor(e).id !== v.variant.id"));
  ok('renderer uses mob swim pose via e.pose263', src.includes("e.kind === 'mob' && e.pose263 === 3"));
}

console.log(`entity-metadata-client263: ${passed} passed, ${failed} failed`);
if (failed) { console.log(failures.slice(0, 12).join('\n')); process.exit(1); }
