// particles263.js — real 26.3 particle registry and option helpers.
//
// Data: app/js/world/particles263-data.js, extracted from the official 26.3
// client.jar (ParticleTypes.class registration order, 128 particles) with the
// per-type option stream codecs (BlockParticleOption, ColorParticleOption,
// SpellParticleOption, PowerParticleOption, DustParticleOptions,
// DustColorTransitionOptions, ItemParticleOption, VibrationParticleOption,
// TrailParticleOption, SculkChargeParticleOptions, ShriekParticleOption,
// GeyserParticleOptions and GeyserBaseParticleOptions).
//
// A plain particle value is { id, ...data } (plus an optional name). This
// module resolves names and numeric registry ids and supplies the defaults
// the vanilla stream codecs use for omitted fields.
import {
  PARTICLES263, PARTICLE_COUNT263, PARTICLE_ID263, PARTICLE_BY_ID263,
} from './particles263-data.js';

export { PARTICLES263, PARTICLE_COUNT263, PARTICLE_ID263, PARTICLE_BY_ID263 };

const BY_ID = new Map(PARTICLES263.map((p) => [p.id, p]));
const BY_NAME = new Map(PARTICLES263.map((p) => [p.name.slice(10), p]));

export const PARTICLE_ID_MAX263 = PARTICLE_COUNT263 - 1;
export const ENTITY_EFFECT_PARTICLE_ID263 = PARTICLE_ID263['minecraft:entity_effect'];
export const EFFECT_PARTICLE_ID263 = PARTICLE_ID263['minecraft:effect'];

function bareName(v) {
  if (typeof v !== 'string') return v;
  let s = v.trim().toLowerCase();
  if (s.startsWith('minecraft:')) s = s.slice(10);
  return s;
}

/** Resolve a particle id from a number, name, or {id|particleId|name} object. */
export function particleId263(value) {
  if (typeof value === 'number' && Number.isInteger(value)) {
    return value >= 0 && value <= PARTICLE_ID_MAX263 ? value : -1;
  }
  if (typeof value === 'string') {
    const id = PARTICLE_ID263[bareName(value)];
    return id === undefined ? -1 : id;
  }
  if (value && typeof value === 'object') {
    const id = value.id ?? value.particleId ?? value.type;
    if (typeof id === 'number' && Number.isInteger(id)) {
      return id >= 0 && id <= PARTICLE_ID_MAX263 ? id : -1;
    }
    if (typeof id === 'string') return particleId263(id);
    if (typeof value.name === 'string') return particleId263(value.name);
  }
  return -1;
}

export function particleName263(value) {
  const id = particleId263(value);
  return id < 0 ? null : PARTICLE_BY_ID263[id] || null;
}

export function particleKind263(value) {
  const id = particleId263(value);
  return id < 0 ? null : (BY_ID.get(id)?.kind || 'simple');
}

export function particleInfo263(value) {
  const id = particleId263(value);
  return id < 0 ? null : BY_ID.get(id) || null;
}

const f32 = (v, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? Math.fround(v) : Math.fround(d));
const int = (v, d = 0) => {
  if (typeof v === 'number' && Number.isFinite(v)) return v | 0;
  if (typeof v === 'string' && /^-?\d+$/.test(v.trim())) return Number(v.trim()) | 0;
  return d | 0;
};
const colorInt = (v, d = 0) => {
  if (typeof v === 'number' && Number.isFinite(v)) return v | 0;
  if (typeof v === 'string' && /^-?\d+$/.test(v.trim())) return Number(v.trim()) | 0;
  if (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v.trim())) return parseInt(v.trim().slice(1), 16) | 0;
  return d | 0;
};

/** Normalise a particle value into the canonical {id, name, kind, ...data} shape. */
export function normalizeParticle263(value) {
  const id = particleId263(value);
  if (id < 0) throw new TypeError('Unknown 26.3 particle ' + JSON.stringify(value));
  const info = BY_ID.get(id);
  const src = value && typeof value === 'object' ? value : {};
  const out = { id, name: info.name, kind: info.kind };
  switch (info.kind) {
    case 'block':
      out.blockState = int(src.blockState ?? src.block_state ?? src.state ?? src.blockStateId ?? src.stateId ?? 0);
      break;
    case 'color':
      out.color = colorInt(src.color ?? src.colour ?? 0);
      break;
    case 'spell':
      out.color = colorInt(src.color ?? src.colour ?? 0);
      out.power = f32(src.power ?? src.scale, 1);
      break;
    case 'power':
      out.power = f32(src.power ?? src.scale, 1);
      break;
    case 'dust':
      out.color = colorInt(src.color ?? src.colour ?? 0);
      out.scale = f32(src.scale, 1);
      break;
    case 'dust_color_transition':
      out.from = colorInt(src.from ?? src.fromColor ?? src.color ?? 0);
      out.to = colorInt(src.to ?? src.toColor ?? 0);
      out.scale = f32(src.scale, 1);
      break;
    case 'item': {
      const it = src.item ?? src.stack ?? null;
      out.item = it && typeof it === 'object' ? it : null;
      break;
    }
    case 'vibration': {
      const d = src.destination ?? src.positionSource ?? src.source ?? null;
      if (d && typeof d === 'object') {
        if (d.type === 'entity' || d.entityId !== undefined || d.entity_id !== undefined) {
          out.destination = { type: 'entity', entityId: int(d.entityId ?? d.entity_id ?? d.id, 0) };
        } else {
          const p0 = d.pos || d;
          out.destination = { type: 'block', pos: { x: int(p0.x), y: int(p0.y), z: int(p0.z) } };
        }
      } else {
        out.destination = { type: 'block', pos: { x: 0, y: 0, z: 0 } };
      }
      out.arrivalInTicks = int(src.arrivalInTicks ?? src.arrival_in_ticks ?? src.ticks ?? 0);
      break;
    }
    case 'trail': {
      const t = src.target || src.to || {};
      const a = Array.isArray(t) ? t : [t.x, t.y, t.z];
      out.target = { x: Number(a[0] || 0), y: Number(a[1] || 0), z: Number(a[2] || 0) };
      out.color = colorInt(src.color ?? src.colour ?? 0);
      out.duration = int(src.duration ?? src.life ?? 0);
      break;
    }
    case 'sculk_charge':
      out.roll = f32(src.roll ?? 0);
      break;
    case 'shriek':
      out.delay = int(src.delay ?? src.delayTicks ?? 0);
      break;
    case 'geyser':
      out.waterBlocks = int(src.waterBlocks ?? src.water_blocks ?? 0);
      break;
    case 'geyser_base':
      out.waterBlocks = int(src.waterBlocks ?? src.water_blocks ?? 0);
      out.burstImpulseBase = f32(src.burstImpulseBase ?? src.burst_impulse_base ?? 0);
      break;
    default:
      break;
  }
  return out;
}

/** Real 26.3 entity_effect colour particle option (AreaEffectCloud / potion effects). */
export function entityEffectParticle263(color) {
  return { id: ENTITY_EFFECT_PARTICLE_ID263, name: 'minecraft:entity_effect', kind: 'color', color: (color | 0) >>> 0 };
}

/** Canonical default particle value for a registry id/name. */
export function particleDefault263(value) {
  const info = particleInfo263(value);
  if (!info) return { id: 0, name: BY_ID.get(0).name, kind: 'simple' };
  return normalizeParticle263({ id: info.id });
}
