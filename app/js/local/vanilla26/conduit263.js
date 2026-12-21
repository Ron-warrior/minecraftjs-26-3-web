// conduit263.js — real 26.3 conduit block entity rules.
//
// Ported from Minecraft 26.3 ConduitBlockEntity.java (verified against the
// decompiled source on mc-packet-reference.netlify.app/26.x):
//   * the 3x3x3 cube centred on the conduit must be water (waterlogged blocks
//     count as water; level.isWaterAt);
//   * frame blocks are the 42 outer-ring cells of the three 5x5 axial planes
//     that hold a block in the 26.3 `minecraft:conduit_effect_block` tag
//     (prismarine, prismarine_bricks, sea_lantern, dark_prismarine);
//   * at least 16 frame blocks activate the conduit;
//   * the effect range is `count / 7 * 16` (integer division), so 16..20 -> 32,
//     21..27 -> 48, 28..34 -> 64, 35..41 -> 80 and a full 42 -> 96;
//   * every 40 ticks the conduit refreshes its frame, plays the activate or
//     deactivate sound on a state change, gives Conduit Power (effect 29) for
//     260 ticks to a player in water or rain inside the range, and (only with
//     all 42 frame blocks) attacks one hostile mob in water or rain within
//     8 blocks for 4 magic damage, keeping the target until it dies or leaves;
//   * ambient sound every 80 ticks plus a random ambient.short every 60..99
//     ticks while active;
//   * nautilus particles: each frame block has a 1/50 chance per tick and the
//     attack target gets a particle with the real random velocity while
//     targeted. The wire carries real 26.3 nautilus id 85 (rendered with the
//     real particle/nautilus.png and FlyTowardsPositionParticle motion) plus
//     legacy bubble id 4 for older transports.
//
// The server keeps one entry per conduit in `s.conduits` (Map keyed
// "x,y,z" -> { active, hunting, target, ... }). packConduits263 /
// loadConduits263 convert that map to and from plain JSON for saves.
import { state263At, blockName263At } from './gameplay263.js';
import { playSound263 as playSoundAt263 } from './sounds263.js';

// 26.3 block tag minecraft:conduit_effect_block
// (tests/fixtures/263-data/data/minecraft/tags/block/conduit_effect_block.json).
export const CONDUIT_FRAME_TAG263 = Object.freeze([
  'prismarine', 'prismarine_bricks', 'sea_lantern', 'dark_prismarine',
]);
export const CONDUIT_FRAME_TAG_SET263 = new Set(CONDUIT_FRAME_TAG263);

export const CONDUIT_MIN_ACTIVE = 16;
export const CONDUIT_MIN_KILL = 42;
export const CONDUIT_KILL_RANGE = 8;
export const CONDUIT_EFFECT_ID = 29; // conduit_power in the live effect table
export const CONDUIT_EFFECT_DURATION = 260; // 13 s, ConduitBlockEntity.EFFECT_DURATION
export const CONDUIT_REFRESH_TICKS = 40;
export const CONDUIT_AMBIENT_SOUND_TICKS = 80;
export const CONDUIT_ROTATION_SPEED = -0.0375;
export const CONDUIT_SOUNDS263 = Object.freeze({
  activate: 'block.conduit.activate',
  deactivate: 'block.conduit.deactivate',
  ambient: 'block.conduit.ambient',
  ambientShort: 'block.conduit.ambient.short',
  attack: 'block.conduit.attack.target',
});
// Particle ids: real 26.3 ParticleTypes.NAUTILUS is id 85; the local renderer
// draws it with the real particle/nautilus.png sprite and motion. Legacy
// bubble id 4 remains the wire fallback for older transports.
export const CONDUIT_PARTICLE_NAUTILUS263 = 85;
export const CONDUIT_PARTICLE_LEGACY_BUBBLE263 = 4;
export const CONDUIT_PARTICLE_COLOR263 = 0;

// The 42 frame cells of Java updateShape(): a cell (ox,oy,oz) in -2..2 is a
// candidate when it is outside the inner 3x3x3 and lies on the outer ring of
// at least one axial plane through the conduit.
function computeFramePositions() {
  const out = [];
  for (let ox = -2; ox <= 2; ox++) {
    for (let oy = -2; oy <= 2; oy++) {
      for (let oz = -2; oz <= 2; oz++) {
        const ax = Math.abs(ox), ay = Math.abs(oy), az = Math.abs(oz);
        const outer = ax > 1 || ay > 1 || az > 1;
        const ring =
          (ox === 0 && (ay === 2 || az === 2)) ||
          (oy === 0 && (ax === 2 || az === 2)) ||
          (oz === 0 && (ax === 2 || ay === 2));
        if (outer && ring) out.push(Object.freeze([ox, oy, oz]));
      }
    }
  }
  return out;
}
export const CONDUIT_FRAME_POSITIONS263 = Object.freeze(computeFramePositions());

function bare(name) {
  return String(name || '').replace(/^minecraft:/, '');
}

// Bare 26.3 block name at world coords, with a legacy-cell fallback for worlds
// where ids263 is not initialized.
export function conduitBlockNameAt263(s, x, y, z) {
  try {
    const n = blockName263At(s, x, y, z);
    if (n) return bare(n);
  } catch { /* fall back to the legacy cell below */ }
  let cell = 0;
  try { cell = (typeof s.getBlock === 'function' ? s.getBlock(x, y, z) : 0) | 0; } catch { cell = 0; }
  const id = (cell >> 4) & 0xfff, meta = cell & 15;
  if (id === 278) return 'conduit';
  if (id === 279) return 'bubble_column';
  if (id === 168) return ['prismarine', 'prismarine_bricks', 'dark_prismarine'][meta % 3] || 'prismarine';
  if (id === 169) return 'sea_lantern';
  if (id === 8 || id === 9) return 'water';
  const b = s.blocks && s.blocks[id];
  if (b && b.name) return bare(b.name);
  return null;
}

function waterloggedAt263(s, x, y, z) {
  if (!s || !s.waterlogged || typeof s.waterlogged.has !== 'function') return false;
  const dim = Number.isFinite(s.dim) ? s.dim | 0 : 0;
  return s.waterlogged.has(dim + ':' + x + ',' + y + ',' + z);
}

// level.isWaterAt(pos): water fluid, bubble column, or a waterlogged block.
export function isWaterAt263(s, x, y, z) {
  if (waterloggedAt263(s, x, y, z)) return true;
  const n = conduitBlockNameAt263(s, x, y, z);
  if (n) return n === 'water' || n === 'bubble_column';
  let cell = 0;
  try { cell = (typeof s.getBlock === 'function' ? s.getBlock(x, y, z) : 0) | 0; } catch { cell = 0; }
  const id = (cell >> 4) & 0xfff;
  return id === 8 || id === 9 || id === 279;
}

export function conduitBlockAt263(s, x, y, z) {
  return conduitBlockNameAt263(s, x, y, z) === 'conduit';
}

// The 27 cells of the 3x3x3 cube must all be water before frame blocks count.
export function conduitSurroundedByWater263(s, x, y, z) {
  for (let dx = -1; dx <= 1; dx++) {
    for (let dy = -1; dy <= 1; dy++) {
      for (let dz = -1; dz <= 1; dz++) {
        if (!isWaterAt263(s, x + dx, y + dy, z + dz)) return false;
      }
    }
  }
  return true;
}

// Frame cells that hold a conduit_effect_block (the effectBlocks list).
export function conduitFramePositionsAt263(s, x, y, z) {
  const out = [];
  for (const p of CONDUIT_FRAME_POSITIONS263) {
    const n = conduitBlockNameAt263(s, x + p[0], y + p[1], z + p[2]);
    if (n && CONDUIT_FRAME_TAG_SET263.has(n)) out.push(p);
  }
  return out;
}

export function conduitFrameCount263(s, x, y, z) {
  return conduitFramePositionsAt263(s, x, y, z).length;
}

// Full updateShape result: water check, frame list and state flags.
// 26.3 updateShape clears effectBlocks, returns false at the first non-water
// cell and only then collects frame blocks. So a dry conduit has no frame
// list, count 0, is inactive and is not hunting.
export function conduitUpdate263(s, x, y, z) {
  const water = conduitSurroundedByWater263(s, x, y, z);
  if (!water) return { water: false, count: 0, frames: [], active: false, hunting: false };
  const frames = conduitFramePositionsAt263(s, x, y, z);
  const count = frames.length;
  return {
    water,
    count,
    frames,
    active: count >= CONDUIT_MIN_ACTIVE,
    hunting: count >= CONDUIT_MIN_KILL,
  };
}

// Java effectRange = activeSize / 7 * 16 (integer division); activeSize is the
// frame block count. A full frame (42) gives 96.
export function conduitRange263(count) {
  const n = Math.max(0, count | 0);
  return Math.min(96, Math.floor(n / 7) * 16);
}

// Range only when the conduit is active (>= 16 frame blocks); else 0.
export function conduitActiveRange263(count) {
  return (count | 0) >= CONDUIT_MIN_ACTIVE ? conduitRange263(count) : 0;
}

function randFloat(s) {
  if (s && typeof s.random === 'function') {
    const v = Number(s.random());
    if (Number.isFinite(v)) return Math.min(0.9999999, Math.max(0, v));
  }
  return Math.random();
}
function randInt(s, n) {
  return Math.min(n - 1, Math.floor(randFloat(s) * n));
}

function playSound(s, name, x, y, z, volume = 1, pitch = 1) {
  return playSoundAt263(s, name, x, y, z, volume, pitch);
}

function cellAt(s, x, y, z) {
  try { return typeof s.getBlock === 'function' ? (s.getBlock(x, y, z) | 0) : 0; } catch { return 0; }
}

// Player in water or rain: feet/head in water (or waterlogged), or raining
// with open sky above when the mob system can answer skyOpen.
export function playerInWaterOrRain263(s) {
  const p = s && s.pos;
  if (!p) return false;
  if (waterloggedAt263(s, Math.floor(p.x), Math.floor(p.y), Math.floor(p.z))) return true;
  if (isWaterAt263(s, Math.floor(p.x), Math.floor(p.y), Math.floor(p.z))) return true;
  if (isWaterAt263(s, Math.floor(p.x), Math.floor(p.y) + 1, Math.floor(p.z))) return true;
  if (isWaterAt263(s, Math.floor(p.x), Math.floor(p.y + 0.4), Math.floor(p.z))) return true;
  if (s.raining || s.thundering) {
    if (s.mobs && typeof s.mobs.skyOpen === 'function') {
      try { return !!s.mobs.skyOpen(p.x, p.y + 1, p.z); } catch { return false; }
    }
    return true;
  }
  return false;
}

// Living entity in water or rain (used for the conduit attack target).
export function mobInWaterOrRain263(s, m) {
  if (!m) return false;
  const fx = Math.floor(m.x), fy = Math.floor(m.y), fz = Math.floor(m.z);
  if (waterloggedAt263(s, fx, fy, fz)) return true;
  const h = Math.max(0, (m.height || 1.8) - 0.01);
  if (isWaterAt263(s, fx, fy, fz)) return true;
  if (isWaterAt263(s, Math.floor(m.x), Math.floor(m.y + 0.5), Math.floor(m.z))) return true;
  if (isWaterAt263(s, Math.floor(m.x), Math.floor(m.y + h), Math.floor(m.z))) return true;
  if (s && (s.raining || s.thundering)) {
    if (s.mobs && typeof s.mobs.skyOpen === 'function') {
      try { return !!s.mobs.skyOpen(m.x, m.y + 1, m.z); } catch { return false; }
    }
    return true;
  }
  return false;
}

// Apply Conduit Power (29) for 260 ticks to the player when in range and wet.
export function applyConduitEffects263(s, x, y, z, count) {
  if (!s || !s.pos) return false;
  const range = conduitRange263(count);
  const p = s.pos;
  // 26.3 applyEffects: worldPosition.closerThan(player.blockPosition(), range),
  // a strict squared-distance test between block positions.
  const px = Math.floor(p.x), py = Math.floor(p.y), pz = Math.floor(p.z);
  const dx = x - px, dy = y - py, dz = z - pz;
  if (dx * dx + dy * dy + dz * dz >= range * range) return false;
  if (!playerInWaterOrRain263(s)) return false;
  try {
    if (typeof s.addFx === 'function') s.addFx(CONDUIT_EFFECT_ID, CONDUIT_EFFECT_DURATION, 0);
    else if (typeof s.addEffect === 'function') s.addEffect(CONDUIT_EFFECT_ID, CONDUIT_EFFECT_DURATION, 0);
    else return false;
  } catch { return false; }
  return true;
}

function isEnemyMob(s, m) {
  if (!m || (m.health | 0) <= 0) return false;
  if (m.dead) return false;
  if (s.mobs && s.mobs.HOSTILE && typeof s.mobs.HOSTILE.has === 'function') return s.mobs.HOSTILE.has(m.type);
  return true;
}

// One attack refresh (called every 40 ticks while active). Only a hunting
// conduit (42 frame blocks) keeps or picks a target. Returns the target id or
// null.
export function conduitAttackTarget263(s, x, y, z, c, hunting = true) {
  if (!c) return null;
  const oldTarget = c.target === undefined ? null : c.target;
  const changed = () => {
    const cur = c.target === undefined ? null : c.target;
    if (cur !== oldTarget && s && typeof s.markDirty === 'function') {
      try { s.markDirty(); } catch { /* ignore */ }
    }
  };
  if (!hunting) { c.target = null; changed(); return null; }
  const list = s && s.mobs && s.mobs.list;
  if (!list || typeof list.get !== 'function' || list.size === 0) { c.target = null; changed(); return null; }
  // 26.3 source: a kept target must be alive and within
  // BlockPos.closerThan(8) of the conduit (strict squared block distance).
  // A new target is picked only when there was no target: living Enemy
  // entities whose bounding box overlaps AABB(pos).inflate(8) and that are in
  // water or rain. A dead or out-of-range target is cleared and no new target
  // is selected until the next 40-tick refresh.
  const retained = (m) => {
    const dx = Math.floor(m.x) - x, dy = Math.floor(m.y) - y, dz = Math.floor(m.z) - z;
    return dx * dx + dy * dy + dz * dz < CONDUIT_KILL_RANGE * CONDUIT_KILL_RANGE;
  };
  const selBox = [x - CONDUIT_KILL_RANGE, y - CONDUIT_KILL_RANGE, z - CONDUIT_KILL_RANGE,
    x + 1 + CONDUIT_KILL_RANGE, y + 1 + CONDUIT_KILL_RANGE, z + 1 + CONDUIT_KILL_RANGE];
  const inSelectBox = (m) => {
    const hw = (m.width || 0.6) / 2;
    const h = (m.height || 1.8);
    return (m.x - hw) < selBox[3] && (m.x + hw) > selBox[0] &&
      m.y < selBox[4] && (m.y + h) > selBox[1] &&
      (m.z - hw) < selBox[5] && (m.z + hw) > selBox[2];
  };
  const hadTarget = oldTarget !== null;
  let t = hadTarget ? list.get(oldTarget) : null;
  if (hadTarget) {
    if (!(t && t.health > 0 && !t.dead && retained(t))) {
      c.target = null;
      changed();
      return null;
    }
  } else {
    const cands = [];
    for (const [, m] of list) {
      if (!isEnemyMob(s, m)) continue;
      if (!inSelectBox(m)) continue;
      if (!mobInWaterOrRain263(s, m)) continue;
      cands.push(m);
    }
    if (!cands.length) return null;
    t = cands[randInt(s, cands.length)];
    c.target = t.id;
    changed();
  }
  playSound(s, CONDUIT_SOUNDS263.attack, t.x, t.y, t.z, 1, 1);
  try {
    if (s.mobs && typeof s.mobs.hurt === 'function') s.mobs.hurt(t.id, 4, x + 0.5, z + 0.5);
  } catch { /* mob went away during the tick */ }
  return t.id;
}

// Ambient nautilus particles. Vanilla animationTick runs every tick while the
// conduit has a block entity; the wire carries the real 26.3 nautilus id 85
// (particleId263) and legacy bubble id 4 for the local renderer fallback.
export function conduitParticles263(s, x, y, z, c) {
  if (!s || typeof s.send !== 'function' || !c) return 0;
  const tickCount = c.tickCount | 0;
  const h0 = Math.sin((tickCount + 35) * 0.1) / 2 + 0.5;
  const hh = (h0 * h0 + h0) * 0.3;
  const ex = x + 0.5, ey = y + 1.5 + hh, ez = z + 0.5;
  let sent = 0;
  const frames = Array.isArray(c.frames) ? c.frames : null;
  if (frames && frames.length) {
    for (const p of frames) {
      if (randInt(s, 50) !== 0) continue;
      const dx = -0.5 + randFloat(s) + p[0];
      const dy = -2.0 + randFloat(s) + p[1];
      const dz = -0.5 + randFloat(s) + p[2];
      s.send({
        name: 'world_particles', particleId: CONDUIT_PARTICLE_LEGACY_BUBBLE263,
        particleId263: CONDUIT_PARTICLE_NAUTILUS263, particles: 1,
        x: ex, y: ey, z: ez, offsetX: 0, offsetY: 0, offsetZ: 0, particleData: 0.1,
        velocity: { x: dx, y: dy, z: dz }, data: [],
      });
      sent++;
    }
  }
  if (c.target !== null && c.target !== undefined && s.mobs && s.mobs.list) {
    const t = s.mobs.list.get(c.target);
    if (t && t.health > 0) {
      const w = (t.width || 0.6), h = (t.height || 1.8);
      const eyeY = Number.isFinite(t.eyeHeight) ? t.y + t.eyeHeight : t.y + h * 0.85;
      // 26.3 animationTick: one nautilus particle at the target's eye with a
      // random velocity in (-0.5+rand)*(3+width), -1+rand*height, same for z.
      const vx = (-0.5 + randFloat(s)) * (3 + w);
      const vy = -1 + randFloat(s) * h;
      const vz = (-0.5 + randFloat(s)) * (3 + w);
      s.send({
        name: 'world_particles', particleId: CONDUIT_PARTICLE_LEGACY_BUBBLE263,
        particleId263: CONDUIT_PARTICLE_NAUTILUS263, particles: 1,
        x: t.x, y: eyeY, z: t.z,
        offsetX: 0, offsetY: 0, offsetZ: 0, particleData: 0, data: [],
        velocity: { x: vx, y: vy, z: vz },
      });
      sent++;
    }
  }
  return sent;
}

// Per-tick conduit update (the server tick loop calls this every tick; the
// frame refresh itself runs every 40 ticks like Java serverTick).
export function conduitsTick263(s) {
  if (!s || !s.conduits || typeof s.conduits.entries !== 'function' || s.conduits.size === 0) return;
  const tick = (s.tickN | 0) || 0;
  for (const [key, c] of [...s.conduits.entries()]) {
    const parts = String(key).split(',');
    const x = Number(parts[0]), y = Number(parts[1]), z = Number(parts[2]);
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;
    if (!c || typeof c !== 'object') { s.conduits.set(key, { active: false }); continue; }
    if (!conduitBlockAt263(s, x, y, z)) {
      // Block removed: drop the entry (the conduit block is gone).
      s.conduits.delete(key);
      continue;
    }
    c.tickCount = (c.tickCount | 0) + 1;
    // 26.3 animationTick runs every client tick with the current effectBlocks
    // list, also while the conduit is inactive (fewer than 16 frames).
    if ((Array.isArray(c.frames) && c.frames.length) || (c.target !== null && c.target !== undefined)) {
      conduitParticles263(s, x, y, z, c);
    }
    if (tick % CONDUIT_REFRESH_TICKS !== 0) {
      if (c.active) {
        if (tick % CONDUIT_AMBIENT_SOUND_TICKS === 0) playSound(s, CONDUIT_SOUNDS263.ambient, x + 0.5, y + 0.5, z + 0.5, 1, 1);
        if (c.nextAmbientSound === undefined || tick > (c.nextAmbientSound | 0)) {
          c.nextAmbientSound = tick + 60 + randInt(s, 40);
          playSound(s, CONDUIT_SOUNDS263.ambientShort, x + 0.5, y + 0.5, z + 0.5, 1, 1);
        }
      }
      continue;
    }
    const wasActive = !!c.active;
    const wasHunting = !!c.hunting;
    const upd = conduitUpdate263(s, x, y, z);
    c.active = upd.active;
    c.hunting = upd.hunting;
    c.count = upd.count;
    c.water = upd.water;
    c.frames = upd.frames;
    if (c.active !== wasActive) {
      playSound(s, c.active ? CONDUIT_SOUNDS263.activate : CONDUIT_SOUNDS263.deactivate,
        x + 0.5, y + 0.5, z + 0.5, 1, 1);
      // Keep the legacy block state in sync for the old renderer (meta bit 0);
      // only touch blocks whose legacy id is the conduit block.
      const cell = cellAt(s, x, y, z);
      const id = (cell >> 4) & 0xfff;
      if (id === 278 && typeof s.setBlock === 'function') {
        try { s.setBlock(x, y, z, (id << 4) | (c.active ? 1 : 0), { noGravity: true, noRS: true }); } catch { /* ignore */ }
      }
      if (typeof s.markDirty === 'function') { try { s.markDirty(); } catch { /* ignore */ } }
    }
    if (!c.active) {
      const hadTarget = c.target !== null && c.target !== undefined;
      c.target = null;
      if (wasActive || wasHunting || hadTarget) { if (typeof s.markDirty === 'function') { try { s.markDirty(); } catch { /* ignore */ } } }
      continue;
    }
    applyConduitEffects263(s, x, y, z, upd.count);
    conduitAttackTarget263(s, x, y, z, c, upd.count >= CONDUIT_MIN_KILL);
    // Ambient sounds (Java serverTick runs them at 80 ticks and random short
    // bursts every 60..99 ticks while active).
    if (tick % CONDUIT_AMBIENT_SOUND_TICKS === 0) playSound(s, CONDUIT_SOUNDS263.ambient, x + 0.5, y + 0.5, z + 0.5, 1, 1);
    if (c.nextAmbientSound === undefined || tick > (c.nextAmbientSound | 0)) {
      c.nextAmbientSound = tick + 60 + randInt(s, 40);
      playSound(s, CONDUIT_SOUNDS263.ambientShort, x + 0.5, y + 0.5, z + 0.5, 1, 1);
    }
  }
}

// Plain JSON for saves (s.conduits Map -> object). target is a live mob id;
// nextAmbientIn is the remaining ticks until the next ambient.short burst.
export function packConduits263(s) {
  const out = {};
  const map = s && s.conduits;
  if (!map || typeof map.entries !== 'function') return out;
  const now = (s.tickN | 0) || 0;
  for (const [k, c] of map.entries()) {
    out[k] = {
      active: !!(c && c.active),
      hunting: !!(c && c.hunting),
      target: c && c.target !== null && c.target !== undefined ? c.target : null,
      nextAmbientIn: c && c.nextAmbientSound !== undefined ? Math.max(0, (c.nextAmbientSound | 0) - now) : 0,
      tickCount: c && Number.isFinite(c.tickCount) ? c.tickCount | 0 : 0,
    };
  }
  return out;
}

export function loadConduits263(s, data) {
  const map = new Map();
  const now = (s && (s.tickN | 0)) || 0;
  for (const [k, v] of Object.entries(data || {})) {
    if (!v || typeof v !== 'object') { map.set(k, { active: false }); continue; }
    map.set(k, {
      active: !!v.active,
      hunting: !!v.hunting,
      target: v.target === null || v.target === undefined ? null : v.target,
      count: 0,
      frames: null,
      tickCount: Number.isFinite(v.tickCount) ? v.tickCount | 0 : 0,
      nextAmbientSound: now + Math.max(0, (v.nextAmbientIn | 0) || 0),
    });
  }
  if (s) s.conduits = map;
  return map;
}

// 26.3-style block entity data for the saved chunk record.
export function conduitNbt263(c) {
  const out = { active: !!(c && c.active), hunting: !!(c && c.hunting) };
  if (c && c.target !== null && c.target !== undefined) out.Target = { id: c.target };
  return out;
}

const api = {
  CONDUIT_FRAME_TAG263, CONDUIT_FRAME_TAG_SET263, CONDUIT_FRAME_POSITIONS263,
  CONDUIT_MIN_ACTIVE, CONDUIT_MIN_KILL, CONDUIT_KILL_RANGE, CONDUIT_EFFECT_ID,
  CONDUIT_EFFECT_DURATION, CONDUIT_REFRESH_TICKS, CONDUIT_AMBIENT_SOUND_TICKS,
  CONDUIT_SOUNDS263, CONDUIT_PARTICLE_NAUTILUS263, CONDUIT_PARTICLE_LEGACY_BUBBLE263,
  conduitBlockNameAt263, isWaterAt263, conduitBlockAt263, conduitSurroundedByWater263,
  conduitFramePositionsAt263, conduitFrameCount263, conduitUpdate263, conduitRange263,
  conduitActiveRange263, playerInWaterOrRain263, mobInWaterOrRain263,
  applyConduitEffects263, conduitAttackTarget263, conduitParticles263, conduitsTick263,
  packConduits263, loadConduits263, conduitNbt263,
};
export default api;
