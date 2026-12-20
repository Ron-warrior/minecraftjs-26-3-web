// sounds263.js — central 26.3 sound-event emitter for the local server rules.
//
// One packet shape reaches every client through LocalServer.send:
//   { name: 'named_sound_effect', soundName, x, y, z, volume, pitch,
//     category, range, entityId? }
// The event is always a real 26.3 SoundEvents entry (aliases are resolved).
// category/range carry the real 26.3 SoundSource / SoundEvent.getRange value;
// entityId tells the client voice to follow that entity while it plays.
import {
  resolveSoundEvent263, soundCategory263, soundRange263, blockSoundEvent263,
  hasSoundEvent263,
} from '../../audio/sound263.js';
import { entitySound263, LEGACY_MOB_SOUND_ENTITY263 } from '../../audio/entity-sounds263.js';

const KIND_ENTITY263 = {
  item: 'item', xp: 'experience_orb', orb: 'experience_orb', arrow: 'arrow',
  spectral_arrow: 'arrow', snowball: 'snowball', egg: 'egg',
  pearl: 'ender_pearl', splash: 'splash_potion', lingering: 'lingering_potion',
  rocket: 'firework_rocket', tnt: 'tnt', falling: 'falling_block',
  boat: 'boat', minecart: 'minecart', frame: 'item_frame', painting: 'painting',
  fishing: 'fishing_bobber', leash: 'leash_knot', cloud: 'area_effect_cloud',
  armor_stand: 'armor_stand', display: 'item_display', lightning: 'lightning_bolt',
  player: 'player',
};

function bare263(name) {
  return String(name || '').replace(/^minecraft:/, '').toLowerCase();
}

export function soundEventName263(nameOrNumber) {
  if (typeof nameOrNumber === 'number') return LEGACY_MOB_SOUND_ENTITY263[nameOrNumber | 0] || null;
  const n = bare263(nameOrNumber);
  if (!n) return null;
  if (LEGACY_MOB_SOUND_ENTITY263[Number(n)] && /^\d+$/.test(n)) return LEGACY_MOB_SOUND_ENTITY263[Number(n)];
  return n;
}

export function entitySoundName263(entity) {
  if (!entity) return null;
  if (typeof entity === 'string' || typeof entity === 'number') return soundEventName263(entity);
  if (entity.name263) return soundEventName263(entity.name263);
  if (entity.entityName263) return soundEventName263(entity.entityName263);
  if (entity.kind === 'mob' || entity.type !== undefined) {
    if (entity.type === 100 && entity.horseType) {
      const ht = entity.horseType | 0;
      if (ht === 1) return 'donkey';
      if (ht === 2) return 'mule';
      if (ht === 3) return 'zombie_horse';
      if (ht === 4) return 'skeleton_horse';
    }
    const n = LEGACY_MOB_SOUND_ENTITY263[entity.type | 0];
    if (n) return n;
    if (entity.kind !== 'mob' && KIND_ENTITY263[entity.kind]) return KIND_ENTITY263[entity.kind];
    return null;
  }
  if (entity.kind === 'frame') return entity.glow ? 'glow_item_frame' : 'item_frame';
  if (KIND_ENTITY263[entity.kind]) return KIND_ENTITY263[entity.kind];
  // Explicit 26.3 entity name fields used by item-3 objects.
  if (entity.entity263) return soundEventName263(entity.entity263);
  if (entity.entityName) return soundEventName263(entity.entityName);
  return null;
}

export function entitySoundOptions263(entity, action, opts = {}) {
  const out = { ...opts };
  if (!entity || typeof entity !== 'object') return out;
  if (!out.baby && ((entity.baby | 0) > 0 || entity.isBaby)) out.baby = true;
  if (entity.type === 55 || entity.type === 62 || entity.type === 151) {
    // Slime/magma/sulfur cube sizes: size 1 is the small variant.
    out.small = (entity.size || 1) <= 1;
  }
  if (!out.angry && entity.angry) out.angry = true;
  if (!out.screaming && entity.screaming) out.screaming = true;
  if (!out.variant && entity.soundVariant) out.variant = entity.soundVariant;
  if (action === 'imitate' && !out.imitate && entity.imitate) out.imitate = entity.imitate;
  return out;
}

// Emit one real 26.3 sound event at a world position. Returns the canonical
// event name, or null when the event is unknown (no packet is sent).
export function playSound263(server, event, x, y, z, volume = 1, pitch = 1, opts = {}) {
  if (!server || typeof server.send !== 'function') return null;
  const real = resolveSoundEvent263(event);
  if (!real) return null;
  const vol = Number(Number.isFinite(volume) ? volume : 1);
  const pit = Number(Number.isFinite(pitch) ? pitch : 1);
  const category = opts.category || soundCategory263(real);
  const range = Number.isFinite(opts.range) ? opts.range : soundRange263(real, vol);
  const pkt = {
    name: 'named_sound_effect', soundName: real,
    x: Number(x) || 0, y: Number(y) || 0, z: Number(z) || 0,
    volume: vol, pitch: pit, category, range,
  };
  if (opts.entityId !== undefined && opts.entityId !== null && Number.isFinite(opts.entityId)) {
    pkt.entityId = opts.entityId | 0;
  }
  if (opts.global) pkt.global = true;
  server.send(pkt);
  return real;
}

// Play an entity action sound (ambient, idle, hurt, death, step, attack, eat,
// ...) from the live entity's position. Sends the entity id so client voices
// follow the entity.
export function playEntitySound263(server, entity, action, opts = {}) {
  if (!entity) return null;
  const name = entitySoundName263(entity);
  if (!name) return null;
  const vopts = entitySoundOptions263(entity, action, opts);
  const event = opts.event || entitySound263(name, action, vopts);
  if (!event) return null;
  const x = Number.isFinite(opts.x) ? opts.x : (Number(entity.x) || 0);
  const y = Number.isFinite(opts.y) ? opts.y : (Number(entity.y) || 0) + (Number.isFinite(opts.yOffset) ? opts.yOffset : 0);
  const z = Number.isFinite(opts.z) ? opts.z : (Number(entity.z) || 0);
  const volume = Number.isFinite(opts.volume) ? opts.volume : 1;
  let pitch = Number.isFinite(opts.pitch) ? opts.pitch : (vopts.baby ? 1.5 : 1);
  if (opts.jitter) pitch += (Math.random() - Math.random()) * opts.jitter;
  const entityId = Number.isFinite(opts.entityId) ? opts.entityId : (Number.isFinite(entity.id) ? entity.id : undefined);
  return playSound263(server, event, x, y, z, volume, pitch, {
    category: opts.category, range: opts.range, entityId, global: opts.global,
  });
}

// Play a block sound at the block centre using real per-block events. kind:
// step / break / place / hit. opts.volume/pitch override the 26.3 formulas.
export function playBlockSound263(server, block, kind, x, y, z, opts = {}) {
  if (!block) return null;
  const k = String(kind || 'break').toLowerCase();
  const event = opts.event || blockSoundEvent263(block, k);
  if (!event) return null;
  const snd = block.sound && typeof block.sound === 'object' && !Array.isArray(block.sound) ? block.sound : {};
  const baseVol = Number.isFinite(snd.volume) ? snd.volume : (Array.isArray(block.sound) ? block.sound[3] ?? 1 : 1);
  const basePitch = Number.isFinite(snd.pitch) ? snd.pitch : (Array.isArray(block.sound) ? block.sound[4] ?? 1 : 1);
  let volume = baseVol, pitch = basePitch;
  if (k === 'step') { volume = baseVol * 0.15; pitch = basePitch; }
  else if (k === 'hit') { volume = (baseVol + 1) / 8; pitch = basePitch * 0.5; }
  else if (k === 'break' || k === 'place') { volume = (baseVol + 1) / 2; pitch = basePitch * 0.8; }
  if (Number.isFinite(opts.volume)) volume = opts.volume;
  if (Number.isFinite(opts.pitch)) pitch = opts.pitch;
  return playSound263(server, event, x + 0.5, y + 0.5, z + 0.5, volume, pitch, {
    category: opts.category, range: opts.range, global: opts.global,
  });
}

export { hasSoundEvent263 };
