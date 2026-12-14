// Vanilla explosion maths (Explosion.doExplosionA / doExplosionB, MC 1.8.9
// and modern agree): 16x16x16 shell rays with 0.3 randomness, blast
// resistance absorbed as (resistance + 0.3) * 0.3 per block hit, and
// entity damage of ((d*d + d) / 2 * 8 * power + 1) where d is
// (1 - distance / (2 * power)) * exposure.

// Explosion.finalizeExplosion (1.8.9 Explosion.doExplosionB): the client plays
// this sound itself when the explosion packet arrives. The measured numbers are
// the 1.8.9 sound name `random.explode` (mapped by audio/sound.js to
// entity.generic.explode on the modern asset set), volume 4, block category,
// and pitch `(1 + (random - random) * .2) * .7`.
export const EXPLOSION_SOUND = 'random.explode';
export const EXPLOSION_VOLUME = 4;
export const EXPLOSION_CATEGORY = 'block';
export function explosionPitch(rand = Math.random) {
  return (1 + (rand() - rand()) * 0.2) * 0.7;
}

export const BLAST_STEP = 0.3;
export const BLAST_LOSS = 0.225; // 0.3 * 0.75

// One ray from the centre in direction (dx,dy,dz), unit length. Returns the
// list of block keys the ray still has enough energy to break.
export function blastRay(x, y, z, dx, dy, dz, power, rand, resistanceOf) {
  let f = power * (0.7 + rand() * 0.6);
  const out = [];
  const seen = new Set();
  let px = x, py = y, pz = z;
  for (let guard = 0; f > 0 && guard < 512; guard++) {
    const bx = Math.floor(px), by = Math.floor(py), bz = Math.floor(pz);
    const r = resistanceOf(bx, by, bz);
    if (r !== null) f -= (r + 0.3) * 0.3;
    const key = bx + ',' + by + ',' + bz;
    if (f > 0 && !seen.has(key)) { seen.add(key); out.push(key); }
    px += dx * BLAST_STEP; py += dy * BLAST_STEP; pz += dz * BLAST_STEP;
    f -= BLAST_LOSS;
  }
  return out;
}

// The 16^3 shell directions (only the outer faces; the inner cells never
// contribute a new ray in vanilla).
export function blastDirections() {
  const dirs = [];
  for (let i = 0; i < 16; i++) for (let j = 0; j < 16; j++) for (let k = 0; k < 16; k++) {
    if (i !== 0 && i !== 15 && j !== 0 && j !== 15 && k !== 0 && k !== 15) continue;
    let dx = (i / 15) * 2 - 1, dy = (j / 15) * 2 - 1, dz = (k / 15) * 2 - 1;
    const len = Math.hypot(dx, dy, dz) || 1;
    dx /= len; dy /= len; dz /= len;
    dirs.push([dx, dy, dz]);
  }
  return dirs;
}
const DIRECTIONS = blastDirections();

// Every block the blast can break: Map key "x,y,z" -> {x,y,z}.
// `resistanceOf(x,y,z)` returns null for air and a number for a block.
export function blastBlocks(x, y, z, power, resistanceOf, rand = Math.random, dirs = DIRECTIONS) {
  const hit = new Map();
  for (const [dx, dy, dz] of dirs) {
    // vanilla adds a small random offset to each axis before normalising
    const jx = dx + (rand() - 0.5) * 0.3, jy = dy + (rand() - 0.5) * 0.3, jz = dz + (rand() - 0.5) * 0.3;
    const len = Math.hypot(jx, jy, jz) || 1;
    for (const key of blastRay(x, y, z, jx / len, jy / len, jz / len, power, rand, resistanceOf)) {
      if (!hit.has(key)) {
        const [bx, by, bz] = key.split(',').map(Number);
        hit.set(key, { x: bx, y: by, z: bz });
      }
    }
  }
  return hit;
}

// Explosion.getBlockDensity: fraction of rays from the centre that reach the
// entity's box without hitting a solid block. `blocked(x,y,z)` true = solid.
export function blockExposure(cx, cy, cz, box, blocked) {
  const xs = [0.25, 0.75], ys = [0.25, 0.75], zs = [0.25, 0.75];
  let total = 0, clear = 0;
  for (const fx of xs) for (const fy of ys) for (const fz of zs) {
    total++;
    const tx = box.minX + fx * (box.maxX - box.minX);
    const ty = box.minY + fy * (box.maxY - box.minY);
    const tz = box.minZ + fz * (box.maxZ - box.minZ);
    const dx = tx - cx, dy = ty - cy, dz = tz - cz;
    const len = Math.hypot(dx, dy, dz);
    if (len === 0) { clear++; continue; }
    const steps = Math.ceil(len / BLAST_STEP);
    const ux = dx / steps, uy = dy / steps, uz = dz / steps;
    let px = cx, py = cy, pz = cz, ok = true;
    for (let s = 0; s < steps; s++) {
      px += ux; py += uy; pz += uz;
      if (blocked(Math.floor(px), Math.floor(py), Math.floor(pz))) { ok = false; break; }
    }
    if (ok) clear++;
  }
  return clear / total;
}

// Vanilla entity damage for an explosion of `power` at distance `dist`.
export function blastDamage(power, dist, exposure) {
  const d = dist / (power * 2);
  if (d > 1) return 0;
  const t = (1 - d) * exposure;
  return ((t * t + t) / 2) * 8 * power + 1;
}

// Vanilla knockback: the same (1 - d) * exposure term along the direction.
export function blastKnockback(power, dist, exposure) {
  const d = dist / (power * 2);
  if (d > 1) return 0;
  return (1 - d) * exposure;
}

export function entityBox(x, y, z, width, height) {
  const h = width / 2;
  return { minX: x - h, maxX: x + h, minY: y, maxY: y + height, minZ: z - h, maxZ: z + h };
}
