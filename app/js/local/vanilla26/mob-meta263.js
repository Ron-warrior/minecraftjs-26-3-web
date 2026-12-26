// mob-meta263.js — real 26.3 (protocol 777) metadata for local mobs.
//
// Field indices and serializer types come from app/js/world/entityMetadata263.js
// (extracted from the 26.3 client jar). The local packet path stays
// entity_metadata { entityId, metadata: { <26.3 index>: value } } with plain
// 26.3 serializer values (not 1.8 packed indices/bits).
import * as META from '../../world/entityMetadata263.js';
import { LEGACY_MOB_ENTITY263 } from './entities-live263.js';
import { blockStateFor } from '../../lib/blocktable263.js';
import { stateWith263 } from '../../world/blocks263.js';
import { effectParticlesFor263, effectAmbienceFor263 } from '../../world/effects263-data.js';
import { variantInfo263, defaultVariantId263 } from '../../world/entityVariants263.js';

const S = META.SHARED_FLAGS263 || { ON_FIRE: 1, SHIFT_KEY_DOWN: 2, SPRINTING: 8, SWIMMING: 16, INVISIBLE: 32, GLOWING: 64, FALL_FLYING: 128 };
const L = META.LIVING_FLAGS263 || { IS_USING: 1, OFF_HAND: 2, SPIN_ATTACK: 4 };
const MF = META.MOB_FLAGS263 || { NO_AI: 1, LEFT_HANDED: 2, AGGRESSIVE: 4 };
const POSE_MAP = (META.POSE263 && typeof META.POSE263 === 'object') ? META.POSE263 : {};
const POSE_FALLBACK = {
  STANDING: 0, FALL_FLYING: 1, SLEEPING: 2, SWIMMING: 3, SPIN_ATTACK: 4, CROUCHING: 5,
  LONG_JUMPING: 6, DYING: 7, CROAKING: 8, USING_TONGUE: 9, SITTING: 10, ROARING: 11,
  SNIFFING: 12, EMERGING: 13, DIGGING: 14, SLIDING: 15, SHOOTING: 16, INHALING: 17,
};
export function poseOrdinal263(name, fallback = 0) {
  const key = String(name || '').toUpperCase();
  if (typeof POSE_MAP[key] === 'number') return POSE_MAP[key];
  if (typeof POSE_FALLBACK[key] === 'number') return POSE_FALLBACK[key];
  return fallback;
}

// 26.3 entity name for a live mob (legacy type id -> 26.3 registry name).
export function mobEntityName263(m) {
  if (!m) return null;
  return LEGACY_MOB_ENTITY263[m.type] || m.name263 || null;
}

// Legacy live-mob profession index (0..4) -> real 26.3 villager profession
// registry id (none 0, armorer 1, butcher 2, cartographer 3, cleric 4,
// farmer 5, fisherman 6, fletcher 7, leatherworker 8, librarian 9, mason 10,
// nitwit 11, shepherd 12, toolsmith 13, weaponsmith 14). The five legacy
// skins keep their profession and round trip through the client table.
const LEGACY_VILLAGER_PROFESSION263 = { 0: 5, 1: 9, 2: 4, 3: 14, 4: 2 };
function villagerProfessionId263(m) {
  const raw = m && (m.prof ?? m.profession);
  if (raw === undefined || raw === null || raw === '') return 0;
  const n = Math.trunc(Number(raw));
  if (!Number.isFinite(n)) return 0;
  if (n >= 0 && n <= 4) return LEGACY_VILLAGER_PROFESSION263[n];
  if (n >= 0 && n <= 14) return n;
  return 0;
}

function aliasOf(field) {
  if (typeof META.metadataFieldAlias263 === 'function') {
    try { return META.metadataFieldAlias263(field); } catch {}
  }
  return String(field || '').replace(/^DATA_/, '').replace(/_ID$/, '').toLowerCase();
}

export function mobMetaEntries263(m) {
  const name = mobEntityName263(m);
  if (!name) return [];
  try { return META.entityMetadataEntries263(name) || []; } catch { return []; }
}

export function mobMetaIndex263(m, fieldOrAlias) {
  const name = mobEntityName263(m);
  if (!name) return -1;
  try { return META.entityMetaIndex263(name, fieldOrAlias); } catch { return -1; }
}

function stateBlockId263(m) {
  if (!m.carried) return null;
  try {
    const st = blockStateFor(m.carried | 0, m.carriedMeta | 0);
    if (st && st.name) {
      const name = String(st.name).replace(/^minecraft:/, '');
      const id = stateWith263(name, st.properties || {});
      if (Number.isInteger(id) && id > 0) return id;
    }
  } catch {}
  return null;
}

// Owner reference (wolf/cat/parrot/nautilus): vanilla sends a UUID. Local
// saves use the owner name or an entity id, so keep UUIDs as they are,
// numeric ids as numbers, and derive a stable UUID for names.
export function ownerUuidFor263(owner) {
  if (owner === null || owner === undefined || owner === '') return null;
  if (typeof owner === 'number' && Number.isInteger(owner)) return owner;
  let s = String(owner);
  if (/^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/.test(s)) return s.toLowerCase();
  // Numeric entity ids also get a stable UUID: the 26.3 wire reference is
  // always a UUID, never a raw entity id or a zero UUID.
  if (/^-?\d+$/.test(s) && Number.isSafeInteger(Number(s))) s = 'entity:' + s;
  let a = 0x811c9dc5, b = 0x9e3779b9, c = 0x85ebca6b, d = 0xc2b2ae35;
  for (let i = 0; i < s.length; i++) {
    const ch = s.charCodeAt(i);
    a = Math.imul(a ^ ch, 0x01000193) >>> 0;
    b = Math.imul(b ^ (ch + i), 0x7feb352d) >>> 0;
    c = Math.imul(c ^ (ch * 31 + i), 0x846ca68b) >>> 0;
    d = Math.imul(d ^ (ch + s.length), 0x9e3779b1) >>> 0;
  }
  const hex = [a, b, c, d].map((n) => n.toString(16).padStart(8, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

export function ownerUuid263(m) {
  if (!m) return null;
  if (m.ownerUuid !== undefined && m.ownerUuid !== null && m.ownerUuid !== '') return ownerUuidFor263(m.ownerUuid);
  return ownerUuidFor263(m.owner);
}

function sharedFlags263(m) {
  let f = Number.isFinite(m.metaFlags) ? (m.metaFlags | 0) : 0;
  if ((m.burnT || 0) > 0) f |= S.ON_FIRE; else f &= ~S.ON_FIRE;
  if (m.sneaking) f |= S.SHIFT_KEY_DOWN; else f &= ~S.SHIFT_KEY_DOWN;
  if (m.sprinting) f |= S.SPRINTING; else f &= ~S.SPRINTING;
  if (m.swimming) f |= S.SWIMMING; else f &= ~S.SWIMMING;
  if (m.invisible) f |= S.INVISIBLE; else f &= ~S.INVISIBLE;
  if (m.glowing) f |= S.GLOWING; else f &= ~S.GLOWING;
  if (m.fallFlying) f |= S.FALL_FLYING; else f &= ~S.FALL_FLYING;
  return (f << 24) >> 24; // signed BYTE on the wire
}

function livingFlags263(m) {
  let f = 0;
  if (m.usingItem) { f |= (L.IS_USING ?? 1); if (m.activeHand === 'off') f |= (L.OFF_HAND ?? 2); }
  if (m.spinAttack) f |= (L.SPIN_ATTACK ?? 4);
  return (f << 24) >> 24;
}

function mobFlags263(m) {
  let f = 0;
  if (m.noAI) f |= MF.NO_AI;
  if (m.leftHanded) f |= MF.LEFT_HANDED;
  if (m.aggressive || m.target) f |= MF.AGGRESSIVE;
  return (f << 24) >> 24;
}

function poseOf263(m) {
  if (Number.isFinite(m.pose)) return m.pose | 0;
  if (m.sleeping) return poseOrdinal263('SLEEPING', 2);
  if (m.sitting) return poseOrdinal263('SITTING', 10);
  if (m.swimming) return poseOrdinal263('SWIMMING', 3);
  if (m.sneaking) return poseOrdinal263('CROUCHING', 5);
  if (m.dying) return poseOrdinal263('DYING', 7);
  return poseOrdinal263('STANDING', 0);
}

const col263 = (c) => Math.max(0, Math.min(15, c == null ? 0 : c | 0));
const int263 = (v) => (Number.isFinite(v) ? v | 0 : 0);
const bool263 = (v) => !!v;

function tameFlags263(m) {
  // TamableAnimal DATA_FLAGS_ID: 1 sitting, 2 angry (wolf), 4 tamed
  return (m.sitting ? 1 : 0) | (((m.anger || 0) > 0 || m.angry) ? 2 : 0) | (m.tame ? 4 : 0);
}
function horseFlags263(m) {
  // AbstractHorse DATA_ID_FLAGS_ID: 2 tamed, 4 saddled, 8 chest, 16 eating
  return (m.tame ? 2 : 0) | (m.saddled ? 4 : 0) | (m.hasChest ? 8 : 0) | (m.eating ? 16 : 0);
}

// Real 26.3 variant holder id for a mob. Explicit values may be registry ids
// or names; otherwise the vanilla default variants are used.
function variantSent263(registry, value) {
  if (value !== undefined && value !== null && value !== '') {
    const v = variantInfo263(registry, value);
    if (v) return v.registryId;
  }
  return defaultVariantId263(registry);
}
// Engine frogVariant uses the legacy biome order (0 temperate, 1 warm,
// 2 cold); 26.3 registry ids are 0 cold, 1 temperate, 2 warm.
const FROG_LEGACY_TO_263 = [1, 2, 0];
function frogVariantSent263(m) {
  const raw = m.frogVariantName ?? m.frogVariant ?? m.metaVariant ?? m.variant;
  if (typeof raw === 'string') return variantSent263('frog_variant', raw);
  if (Number.isInteger(raw) && raw >= 0 && raw <= 2) return FROG_LEGACY_TO_263[raw];
  return defaultVariantId263('frog_variant');
}

// Value resolvers by normalized field alias (DATA_X_ID -> x). Each returns
// undefined when the mob does not carry that state (field left out).
const GENERIC = {
  shared_flags: (m) => sharedFlags263(m),
  air_supply: (m) => (Number.isFinite(m.air) ? m.air | 0 : 300),
  custom_name: (m) => (m.customName || m.name || null),
  custom_name_visible: (m) => !!m.nameVisible,
  silent: (m) => !!m.silent,
  no_gravity: (m) => !!m.noGravity,
  pose: (m) => poseOf263(m),
  ticks_frozen: (m) => (m.ticksFrozen | 0),
  living_entity_flags: (m) => livingFlags263(m),
  health: (m) => (Number.isFinite(m.health) ? +m.health : 0),
  effect_particles: (m) => (Array.isArray(m.effectParticles) ? m.effectParticles : effectParticlesFor263(m.effects)),
  effect_ambience: (m) => (m.effectAmbience !== undefined ? !!m.effectAmbience : effectAmbienceFor263(m.effects)),
  arrow_count: (m) => (m.arrowCount | 0),
  stinger_count: (m) => (m.stingerCount | 0),
  sleeping_pos: (m) => (m.sleepingPos && Number.isFinite(m.sleepingPos.x) ? { x: m.sleepingPos.x | 0, y: m.sleepingPos.y | 0, z: m.sleepingPos.z | 0 } : null),
  mob_flags: (m) => mobFlags263(m),
  baby: (m) => !!(m.baby > 0),
  age_locked: (m) => !!m.ageLocked,
  owneruuid: (m) => ownerUuid263(m),
  interested: (m) => !!(m.love > 0 || m.willing || m.interested),
  collar_color: (m) => col263(m.collar ?? 14),
  sound_variant: (m) => int263(m.soundVariant),
  variant: (m) => int263(m.metaVariant ?? m.variant),
  from_bucket: (m) => !!m.fromBucket,
};

// Per-entity field resolvers keyed by 26.3 entity name then alias.
const SPECIFIC = {
  creeper: {
    swell_dir: (m) => (m.fuse >= 0 ? Math.max(1, 30 - Math.max(0, Math.min(29, m.fuse | 0))) : -1),
    is_powered: (m) => !!m.powered,
    is_ignited: (m) => m.fuse >= 0,
  },
  skeleton: { stray_conversion: (m) => !!m.strayConverting },
  spider: { flags: (m) => (m.climbing ? 1 : 0) },
  cave_spider: { flags: (m) => (m.climbing ? 1 : 0) },
  zombie: { special_type: (m) => int263(m.specialType), drowned_conversion: (m) => !!m.converting },
  drowned: { special_type: (m) => int263(m.specialType), drowned_conversion: (m) => !!m.converting },
  husk: { special_type: (m) => int263(m.specialType), drowned_conversion: (m) => !!m.converting },
  zombified_piglin: { special_type: (m) => int263(m.specialType), drowned_conversion: (m) => !!m.converting },
  slime: { id_size: (m) => Math.max(1, m.size | 0) },
  magma_cube: { id_size: (m) => Math.max(1, m.size | 0) },
  ghast: { is_charging: (m) => !!m.charging },
  enderman: {
    carry_state: (m) => stateBlockId263(m),
    creepy: (m) => !!m.angry || !!m.creepy,
    stared_at: (m) => !!m.staredAt,
  },
  blaze: { flags: (m) => (m.blazeOnFire ? 1 : 0) },
  ender_dragon: { phase: (m) => int263(m.phase) },
  wither: {
    target_a: (m) => int263(m.targetHeadA ?? m.target),
    target_b: (m) => int263(m.targetHeadB),
    target_c: (m) => int263(m.targetHeadC),
    id_inv: (m) => int263(m.armorT),
  },
  bat: { id_flags: (m) => (m.resting ? 1 : 0) },
  witch: { is_celebrating: (m) => !!m.celebrating, using_item: (m) => !!(m.drinking || m.wag || m.usingItem) },
  guardian: { id_moving: (m) => !!m.moving, id_attack_target: (m) => (m.beamT ? int263(m.target) : 0) },
  elder_guardian: { id_moving: (m) => !!m.moving, id_attack_target: (m) => (m.beamT ? int263(m.target) : 0) },
  // DATA_COLOR_ID is a raw BYTE: 0..15 dye colour, 16 = uncoloured (default).
  shulker: { attach_face: (m) => int263(m.attachFace), peek: (m) => int263(m.peek ?? ((m.armorT | 0) ? 100 : 0)), color: (m) => Math.max(0, Math.min(16, m.color == null ? 16 : (m.color | 0))) },
  pig: { boost_time: (m) => int263(m.boostT), variant: (m) => variantSent263('pig_variant', m.pigVariant263 ?? m.metaVariant ?? m.variant), sound_variant: (m) => variantSent263('pig_sound_variant', m.pigSoundVariant ?? m.soundVariant) },
  sheep: { wool: (m) => col263(m.fleece || 0) | (m.sheared ? 16 : 0) },
  cow: { variant: (m) => variantSent263('cow_variant', m.cowVariant263 ?? m.metaVariant ?? m.variant), sound_variant: (m) => variantSent263('cow_sound_variant', m.cowSoundVariant ?? m.soundVariant) },
  chicken: { variant: (m) => variantSent263('chicken_variant', m.chickenVariant263 ?? m.metaVariant ?? m.variant), sound_variant: (m) => variantSent263('chicken_sound_variant', m.chickenSoundVariant ?? m.soundVariant) },
  wolf: {
    flags: (m) => tameFlags263(m),
    owneruuid: (m) => ownerUuid263(m),
    interested: (m) => !!(m.love > 0 || m.interested),
    collar_color: (m) => col263(m.collar ?? 14),
    anger_end_time: (m) => int263(m.angerEndTime),
    variant: (m) => variantSent263('wolf_variant', m.wolfVariant ?? m.wolfVariant263 ?? m.metaVariant ?? m.variant),
    sound_variant: (m) => variantSent263('wolf_sound_variant', m.wolfSoundVariant ?? m.soundVariant),
  },
  mooshroom: { type: (m) => (m.shroom === 'brown' ? 1 : 0) },
  snow_golem: { pumpkin: (m) => (m.pumpkin === false ? 0 : 1) },
  ocelot: { trusting: (m) => !!m.tame },
  iron_golem: { flags: (m) => (m.playerCreated ? 1 : 0) },
  horse: {
    id_flags: (m) => horseFlags263(m),
    id_type_variant: (m) => ((int263(m.variant) & 0xffffff) << 8) | (int263(m.horseType) & 0xff),
  },
  donkey: { id_flags: (m) => horseFlags263(m), id_chest: (m) => !!m.hasChest },
  mule: { id_flags: (m) => horseFlags263(m), id_chest: (m) => !!m.hasChest },
  skeleton_horse: { id_flags: (m) => horseFlags263(m) },
  zombie_horse: { id_flags: (m) => horseFlags263(m) },
  rabbit: { type: (m) => int263(m.rabbitType) },
  turtle: { has_egg: (m) => !!m.hasEgg, laying_egg: (m) => !!m.layingEgg },
  phantom: { id_size: (m) => Math.max(0, int263(m.phantomSize)) },
  salmon: { type: (m) => int263(m.salmonSize), from_bucket: (m) => !!m.fromBucket },
  pufferfish: { puff_state: (m) => int263(m.puff), from_bucket: (m) => !!m.fromBucket },
  tropical_fish: {
    // 26.3 TropicalFish.packVariant: Pattern.getPackedId() & 0xffff with
    // (Base.id << 8) | pattern index (small base 0, large base 1, index 0..5),
    // base colour id << 16, pattern colour id << 24. The engine stores the
    // 1..6 texture pattern index and a separate shape bit.
    id_type_variant: (m) => {
      const pat = Math.max(1, Math.min(6, int263(m.tropPattern) || 1));
      const packedPattern = ((m.tropShape ? 1 : 0) << 8) | (pat - 1);
      return (packedPattern & 0xffff) | ((int263(m.tropBase) & 0xff) << 16) | ((int263(m.tropPatternColor) & 0xff) << 24);
    },
    from_bucket: (m) => !!m.fromBucket,
  },
  dolphin: { got_fish: (m) => !!m.gotFish, moistness_level: (m) => int263(m.moist) },
  polar_bear: { standing: (m) => !!m.bearStand || ((m.anger || 0) > 0 && !(m.baby > 0)) },
  vindicator: { is_celebrating: (m) => !!m.celebrating },
  evoker: { is_celebrating: (m) => !!m.celebrating, spell_casting: (m) => int263(m.spellCasting) },
  illusioner: { is_celebrating: (m) => !!m.celebrating, spell_casting: (m) => int263(m.spellCasting) },
  pillager: { is_celebrating: (m) => !!m.celebrating, is_charging_crossbow: (m) => !!m.chargingCrossbow },
  ravager: { is_celebrating: (m) => !!m.celebrating },
  vex: { flags: (m) => (m.phase === 1 ? 1 : 0) },
  llama: {
    id_flags: (m) => horseFlags263(m),
    id_chest: (m) => !!m.hasChest,
    strength: (m) => Math.max(1, int263(m.strength) || 1),
    variant: (m) => int263(m.coat ?? m.llamaCoat),
  },
  trader_llama: {
    id_flags: (m) => horseFlags263(m),
    id_chest: (m) => !!m.hasChest,
    strength: (m) => Math.max(1, int263(m.strength) || 1),
    variant: (m) => int263(m.coat ?? m.llamaCoat),
  },
  parrot: {
    flags: (m) => (m.sitting ? 1 : 0) | (m.tame ? 4 : 0) | (m.dancing ? 8 : 0),
    owneruuid: (m) => ownerUuid263(m),
    variant: (m) => int263(m.variant),
  },
  wandering_trader: {
    unhappy_counter: (m) => int263(m.unhappy),
  },
  villager: {
    unhappy_counter: (m) => int263(m.unhappy),
    villager_data: (m) => ({ type: int263(m.villagerType), profession: villagerProfessionId263(m), level: Math.max(1, int263(m.villagerLevel) || 1) }),
    villager_data_finalized: (m) => !!m.dataFinalized,
  },
  zombie_villager: {
    special_type: (m) => int263(m.specialType),
    drowned_conversion: (m) => !!m.converting,
    converting: (m) => !!m.converting,
    villager_data: (m) => ({ type: int263(m.villagerType), profession: villagerProfessionId263(m), level: 1 }),
    villager_data_finalized: (m) => !!m.dataFinalized,
  },
  allay: { dancing: (m) => !!m.dancing, can_duplicate: (m) => !!m.canDuplicate },
  armadillo: { armadillo_state: (m) => int263(m.armadilloState) },
  axolotl: {
    variant: (m) => int263(m.axolotlVariant),
    playing_dead: (m) => !!m.playingDead,
    from_bucket: (m) => !!m.fromBucket,
  },
  bee: { flags: (m) => (m.hasNectar ? 1 : 0), anger_end_time: (m) => int263(m.angerEndTime) },
  bogged: { sheared: (m) => !!m.sheared },
  camel: { id_flags: (m) => horseFlags263(m), dash: (m) => !!m.dash, last_pose_change_tick: (m) => int263(m.lastPoseChangeTick) },
  camel_husk: { id_flags: (m) => horseFlags263(m), dash: (m) => !!m.dash, last_pose_change_tick: (m) => int263(m.lastPoseChangeTick) },
  cat: {
    flags: (m) => (m.sitting ? 1 : 0) | (m.tame ? 4 : 0),
    owneruuid: (m) => ownerUuid263(m),
    variant: (m) => variantSent263('cat_variant', m.catType ?? m.metaVariant ?? m.variant),
    is_lying: (m) => !!m.sitting,
    relax_state_one: (m) => !!m.sitting,
    collar_color: (m) => col263(m.collar ?? 14),
    sound_variant: (m) => variantSent263('cat_sound_variant', m.catSoundVariant ?? m.soundVariant),
  },
  copper_golem: { weather_state: (m) => int263(m.weatherState), copper_golem_state: (m) => int263(m.golemState) },
  creaking: {
    can_move: (m) => m.canMove !== false,
    is_active: (m) => !!m.active,
    is_tearing_down: (m) => !!m.tearingDown,
    home_pos: (m) => (m.homePos || null),
  },
  fox: {
    type: (m) => int263(m.foxType),
    flags: (m) => (m.sitting ? 1 : 0) | (m.crouching ? 2 : 0) | (m.sleeping ? 4 : 0) | (m.love > 0 ? 8 : 0) | (m.pouncing ? 16 : 0),
    trusted_id_0: (m) => null,
    trusted_id_1: (m) => null,
  },
  frog: { variant: (m) => frogVariantSent263(m), tongue_target: (m) => (Number.isFinite(m.tongueTarget) ? m.tongueTarget | 0 : null) },
  happy_ghast: { is_leash_holder: (m) => !!m.isLeashHolder263 || (m.leashHolderTime | 0) > 0, stays_still: (m) => !!m.staysStill || (m.stillTimeout | 0) > 0 || (m.serverStillTimeout | 0) > 0 },
  glow_squid: { dark_ticks_remaining: (m) => int263(m.darkTicks) },
  goat: { is_screaming_goat: (m) => !!m.screaming, has_left_horn: (m) => m.hasLeftHorn !== false, has_right_horn: (m) => m.hasRightHorn !== false },
  hoglin: { immune_to_zombification: (m) => !!m.immune },
  nautilus: { flags: (m) => (m.sitting ? 1 : 0) | (m.tame ? 4 : 0), owneruuid: (m) => ownerUuid263(m), dash: (m) => !!m.dash },
  panda: {
    unhappy_counter: (m) => int263(m.unhappy),
    sneeze_counter: (m) => int263(m.sneeze),
    eat_counter: (m) => int263(m.eatCounter ?? (m.eating ? 1 : 0)),
    main_gene: (m) => int263(m.pandaVariant) & 0xff,
    hidden_gene: (m) => int263(m.hiddenGene) & 0xff,
    id_flags: (m) => (m.sneezing ? 2 : 0) | (m.rolling ? 4 : 0) | (m.sitting ? 8 : 0) | (m.onBack ? 16 : 0) | (m.scared ? 32 : 0),
  },
  piglin: { immune_to_zombification: (m) => !!m.immune, is_charging_crossbow: (m) => !!m.charging, is_dancing: (m) => !!m.dancing },
  piglin_brute: { immune_to_zombification: (m) => !!m.immune },
  sniffer: { state: (m) => int263(m.snifferState), drop_seed_at_tick: (m) => int263(m.dropSeedAtTick) },
  strider: { boost_time: (m) => int263(m.boostT), suffocating: (m) => !!m.suffocating },
  sulfur_cube: { id_size: (m) => Math.max(1, int263(m.size) || 1), max_fuse: (m) => int263(m.maxFuse ?? 30), from_bucket: (m) => !!m.fromBucket },
  tadpole: { from_bucket: (m) => !!m.fromBucket, age_locked: (m) => !!m.ageLocked },
  warden: { client_anger_level: (m) => int263(m.clientAnger ?? m.anger) },
  zombie_nautilus: { flags: (m) => (m.sitting ? 1 : 0) | (m.tame ? 4 : 0), owneruuid: (m) => ownerUuid263(m), dash: (m) => !!m.dash, variant: (m) => variantSent263('zombie_nautilus_variant', m.metaVariant ?? m.variant) },
};

function resolveValue263(entityName, entry, m) {
  const alias = aliasOf(entry.field);
  const specific = SPECIFIC[entityName];
  if (specific && Object.prototype.hasOwnProperty.call(specific, alias)) return specific[alias](m, entry);
  if (Object.prototype.hasOwnProperty.call(GENERIC, alias)) return GENERIC[alias](m, entry);
  // a few 26.3 names differ only by an is_/has_ prefix
  const alt = alias.replace(/^is_/, '').replace(/^has_/, '');
  if (specific && Object.prototype.hasOwnProperty.call(specific, alt)) return specific[alt](m, entry);
  if (Object.prototype.hasOwnProperty.call(GENERIC, alt)) return GENERIC[alt](m, entry);
  if (alias === 'is_powered') return !!m.powered;
  if (alias === 'is_ignited') return m.fuse >= 0;
  return undefined;
}

function coerce(entry, value) {
  if (value === undefined) return undefined;
  try {
    // BYTE is signed on the wire: 128 -> -128, 255 -> -1.
    if (entry.serializer === 'BYTE' && typeof value === 'number' && Number.isFinite(value)) {
      let i = Math.trunc(value) & 0xff;
      if (i > 127) i -= 256;
      value = i;
    }
    if (typeof META.metadataValidate263 === 'function' && META.metadataValidate263(entry.serializer, value)
      && typeof META.metadataCoerce263 === 'function') return META.metadataCoerce263(entry.serializer, value);
  } catch {}
  return value;
}

// Full real-26.3 metadata map { <index>: value } for one mob.
export function mobMetadata263(m) {
  const out = {};
  if (!m) return out;
  const name = mobEntityName263(m);
  const entries = mobMetaEntries263(m);
  if (!entries.length) return out;
  for (const e of entries) {
    const v = resolveValue263(name, e, m);
    if (v === undefined) continue;
    out[e.index] = coerce(e, v);
  }
  return out;
}

function fieldMatches(field, want) {
  const alias = aliasOf(field);
  const raw = String(field).toLowerCase();
  for (const w0 of want) {
    const w = String(w0).toLowerCase();
    if (w === alias || w === raw || raw === ('data_' + w) || raw === ('data_' + w + '_id') || raw === (w + '_id')) return true;
  }
  return false;
}

// Subset of the full map, selected by field alias or DATA_ name.
export function mobMetaForFields263(m, fields) {
  const out = {};
  const want = new Set((fields || []).map((f) => String(f).toLowerCase()));
  for (const e of mobMetaEntries263(m)) {
    if (!fieldMatches(e.field, want)) continue;
    const v = resolveValue263(mobEntityName263(m), e, m);
    if (v !== undefined) out[e.index] = coerce(e, v);
  }
  return out;
}

export function recordMobMeta263(m, metadata) {
  if (!m) return;
  m._meta263Sent = Object.assign({}, metadata || m._meta263Sent || {});
}

// Send changed metadata entries (or all with force). Cache lives on m._meta263Sent.
export function sendMobMeta263(s, m, opts = {}) {
  if (!s || !m) return {};
  const full = mobMetadata263(m);
  const prev = m._meta263Sent || {};
  const diff = {};
  const want = opts.fields ? new Set(opts.fields.map((f) => String(f).toLowerCase())) : null;
  const entries = want ? mobMetaEntries263(m) : null;
  for (const [k, v] of Object.entries(full)) {
    if (!opts.force && JSON.stringify(prev[k]) === JSON.stringify(v)) continue;
    if (want) {
      const ent = entries.find((e) => e.index === Number(k));
      if (!ent || !fieldMatches(ent.field, want)) continue;
    }
    diff[k] = v;
  }
  m._meta263Sent = Object.assign({}, prev, full);
  if (Object.keys(diff).length) {
    try { s.send({ name: 'entity_metadata', entityId: m.id, metadata: diff }); } catch {}
  }
  return diff;
}

export default { mobEntityName263, mobMetaEntries263, mobMetaIndex263, mobMetadata263, mobMetaForFields263, sendMobMeta263, recordMobMeta263, poseOrdinal263 };
