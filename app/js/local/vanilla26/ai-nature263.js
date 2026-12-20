// ai-nature263.js — per-mob 26.3 AI for the passive/nature added mobs:
// frog 134, happy_ghast 135, glow_squid 136, goat 137, nautilus 141,
// panda 142, sniffer 149, strider 150.
//
// Contract (shared with ai-passive263.js / ai-hostile263.js / ai-special263.js):
//   export const MOB_AI263 = { [legacyType]: { name, goals, defaults(m, sim),
//     tick(sim, m, ctx) -> bool, onHurt(sim, m, amount, src) } }
// tick returns false when the live tick loop should still run generic
// seek/wander + moveMob + sync. Handlers here only steer velocities/state.

const LAVA = new Set([10, 11]);
const STONE_BLOCKS = new Set([1, 4, 43, 44, 48, 67, 98, 121, 139, 283, 284]);
const LILY_PAD = 111;
const MAGMA_BLOCK = 213;

function blockId(s, x, y, z) {
  try { return (s.getBlock(Math.floor(x), Math.floor(y), Math.floor(z)) >> 4); } catch { return 0; }
}

function biomeNameOf(sim, m) {
  try {
    if (typeof sim.biomeName263 === 'function') return String(sim.biomeName263(Math.floor(m.x), Math.floor(m.z)) || '').replace(/^minecraft:/, '');
    if (sim.s && typeof sim.s.biomeNameAt === 'function') return String(sim.s.biomeNameAt(Math.floor(m.x), Math.floor(m.z)) || '').replace(/^minecraft:/, '');
    if (sim.s && typeof sim.s.biomeName263 === 'function') return String(sim.s.biomeName263(Math.floor(m.x), Math.floor(m.z)) || '').replace(/^minecraft:/, '');
  } catch {}
  return 'plains';
}

function findLilyOrWater(s) {
  const bx = Math.floor(s.pos?.x ?? 0), bz = Math.floor(s.pos?.z ?? 0);
  for (let dx = -4; dx <= 4; dx++) {
    for (let dz = -4; dz <= 4; dz++) {
      if (!dx && !dz) continue;
      for (let dy = -1; dy <= 1; dy++) {
        const id = blockId(s, bx + dx, Math.floor(s.pos?.y ?? 64) + dy, bz + dz);
        if (id === LILY_PAD) return { x: s.pos.x + dx, z: s.pos.z + dz, lily: true };
        if (id === 8 || id === 9) return { x: s.pos.x + dx, z: s.pos.z + dz, lily: false };
      }
    }
  }
  return null;
}

// ---- frog 134 --------------------------------------------------------------
function frogDefaults(m, sim) {
  m.aiState = 'idle';
  m.frogT = 0;
  m.tongueT = 0;
  m.tongueTarget = 0;
  m.lilyCd = 0;
  m.magmaCd = 0;
  if (m.frogVariant === undefined) {
    const bio = biomeNameOf(sim, m);
    m.frogVariant = /snowy|frozen|ice_spikes|cold_ocean|grove/.test(bio) ? 2
      : /desert|badlands|savanna|jungle|bamboo|beach|warm_ocean|lukewarm/.test(bio) ? 1 : 0;
  }
}

const FROG_AI = {
  name: 'frog',
  goals: ['jump_to_lily_pad', 'tongue_catch', 'eat_small_magma_cube', 'magma_floor_damage', 'idle_wander'],
  defaults: frogDefaults,
  tick(sim, m, ctx) {
    if (m.aiState === undefined) frogDefaults(m, sim);
    const s = sim.s;
    if (m.lilyCd > 0) m.lilyCd--;
    if (m.magmaCd > 0) m.magmaCd--;
    // hot floor: standing on a magma block burns the frog
    if (blockId(s, m.x, m.y - 0.05, m.z) === MAGMA_BLOCK && m.magmaCd <= 0) {
      m.magmaCd = 20;
      m.frogHurt = (m.frogHurt || 0) + 1;
      sim.hurt(m.id, 2, m.x, m.z, 1);
    }
    // tongue catch: small magma cubes and small slimes within 4 blocks
    if (m.tongueT <= 0) {
      for (const o of sim.list.values()) {
        if (!o || o.id === m.id) continue;
        const small = (o.type === 62 || o.type === 55) && (o.size === undefined || o.size <= 1);
        if (!small) continue;
        const d = Math.hypot(o.x - m.x, o.z - m.z);
        if (d > 4) continue;
        m.aiState = 'tongue';
        m.tongueT = 6;
        m.tongueTarget = o.id;
        m.tongueKind = o.type;
        m.yaw = Math.atan2(-(o.x - m.x), o.z - m.z) * 180 / Math.PI;
        sim._mobSnd263(m, 'tongue', { pitch: 1, jitter: 0.1 });
        break;
      }
    }
    if (m.tongueT > 0) {
      m.tongueT--;
      if (m.tongueT <= 0) {
        const o = sim.list.get(m.tongueTarget);
        if (o) sim.remove(o.id);
        m.tongueTarget = 0;
        m.aiState = 'eat';
        m.frogT = 20;
        m.eatCount = (m.eatCount || 0) + 1;
        if (m.tongueKind === 62) m.magmaEaten = (m.magmaEaten || 0) + 1;
      }
      return false;
    }
    if (m.aiState === 'eat') {
      m.frogT--;
      if (m.frogT <= 0) m.aiState = 'idle';
      return false;
    }
    if (m.aiState === 'jump') {
      if (m.onGround && (m.vy || 0) <= 0) m.aiState = 'idle';
      return false;
    }
    // jump to a nearby lily pad / water surface
    if (m.onGround && m.lilyCd <= 0 && m.aiState === 'idle') {
      const spot = findLilyOrWater(s);
      if (spot) {
        const dx = spot.x - m.x, dz = spot.z - m.z;
        const d = Math.hypot(dx, dz) || 1;
        m.vx = (dx / d) * 0.35;
        m.vz = (dz / d) * 0.35;
        m.vy = 0.42;
        m.onGround = false;
        m.aiState = 'jump';
        m.lilyCd = 60;
        m.yaw = Math.atan2(-dx, dz) * 180 / Math.PI;
        sim._mobSnd263(m, 'jump', { pitch: 1, jitter: 0.1 });
      }
    }
    return false;
  },
};

// ---- happy ghast 135 -------------------------------------------------------
function happyGhastDefaults(m, sim) {
  m.aiState = 'float';
  m.dodgeCd = 0;
  m.dodgeT = 0;
  m.homeY = m.y;
  if (m.dodgeX === undefined) m.dodgeX = 0;
  if (m.dodgeZ === undefined) m.dodgeZ = 0;
}

function incomingProjectile(sim, m) {
  const s = sim.s;
  const list = [];
  if (s.incomingProjectile) list.push(s.incomingProjectile);
  if (s.incomingProjectiles && typeof s.incomingProjectiles[Symbol.iterator] === 'function') list.push(...s.incomingProjectiles);
  if (s.shots && typeof s.shots.values === 'function') {
    for (const p of s.shots.values()) if (p) list.push(p);
  } else if (Array.isArray(s.shots)) list.push(...s.shots);
  for (const p of list) {
    if (!p || typeof p.x !== 'number' || typeof p.z !== 'number') continue;
    const d = Math.hypot(p.x - m.x, p.z - m.z);
    if (d <= 6) return p;
  }
  return null;
}

const HAPPY_GHAST_AI = {
  name: 'happy_ghast',
  goals: ['float', 'projectile_dodge', 'harness_ride', 'happy_idle'],
  defaults: happyGhastDefaults,
  tick(sim, m, ctx) {
    if (m.aiState === undefined) happyGhastDefaults(m, sim);
    if (m.dodgeCd > 0) m.dodgeCd--;
    const home = m.homeY ?? (m.homeY = m.y);
    // gentle float: settle around homeY, slow drift
    if (m.y < home - 0.1) m.vy = (m.vy || 0) + 0.02;
    else if (m.y > home + 0.6) m.vy = (m.vy || 0) - 0.02;
    if (m.saddled) m.aiVar = 1; // harness
    if (m.dodgeT > 0) {
      m.dodgeT--;
      m.vx += m.dodgeX * 0.08;
      m.vz += m.dodgeZ * 0.08;
      if (m.dodgeT <= 0) m.aiState = 'float';
      return false;
    }
    const proj = incomingProjectile(sim, m);
    if (proj && m.dodgeCd <= 0) {
      // perpendicular sidestep away from the projectile line
      let px = m.x - proj.x, pz = m.z - proj.z;
      const d = Math.hypot(px, pz) || 1;
      px /= d; pz /= d;
      m.dodgeX = -pz; m.dodgeZ = px;
      m.vx = m.dodgeX * 0.25;
      m.vz = m.dodgeZ * 0.25;
      m.vy = 0.12;
      m.dodgeCd = 20;
      m.dodgeT = 10;
      m.aiState = 'dodge';
      m.dodgeCount = (m.dodgeCount || 0) + 1;
      sim._mobSnd263(m, 'ambient', { pitch: 1.2, jitter: 0.1 });
      return false;
    }
    m.aiState = 'float';
    return false;
  },
};

// ---- glow squid 136 --------------------------------------------------------
function glowSquidDefaults(m, sim) {
  m.aiState = 'idle';
  m.jetCd = 0;
  m.glowT = 0;
}

const GLOW_SQUID_AI = {
  name: 'glow_squid',
  goals: ['idle_glow', 'flee_hurt', 'dark_rest', 'beached_flop'],
  defaults: glowSquidDefaults,
  tick(sim, m, ctx) {
    if (m.aiState === undefined) glowSquidDefaults(m, sim);
    if (m.jetCd > 0) m.jetCd--;
    let wet = false;
    try { wet = sim.inWaterCell(m); } catch { wet = false; }
    if (wet) {
      m.glowT = (m.glowT || 0) + 1;
      if (m.aiState === 'beached') m.aiState = 'idle';
      if (m.aiState === 'flee') {
        if (m.jetCd <= 0) m.aiState = 'rest';
        return false;
      }
      if (m.aiState === 'idle' && m.jetCd <= 0) {
        // slow bob in dark water
        m.vy = (m.vy || 0) * 0.6 + ((sim.s.tickN & 15) === 0 ? 0.03 : 0);
        m.aiState = ((sim.s.pos && Math.hypot(sim.s.pos.x - m.x, sim.s.pos.z - m.z) > 6) ? 'rest' : 'idle');
      } else if (m.aiState === 'rest') {
        m.vx *= 0.9; m.vz *= 0.9;
      }
    } else {
      // beached: flop and wait for water
      if (m.aiState !== 'beached') m.aiState = 'beached';
      if (m.onGround) m.vy = 0.14;
    }
    return false;
  },
  onHurt(sim, m, amount, src) {
    if (m.aiState === undefined) glowSquidDefaults(m, sim);
    m.aiState = 'flee';
    m.jetCd = 40;
    let sx = 0, sz = 0;
    if (src && typeof src === 'object' && typeof src.x === 'number') { sx = src.x; sz = src.z; }
    else if (src && typeof src === 'number') {
      const o = sim.list.get(src);
      if (o) { sx = o.x; sz = o.z; }
    }
    let ax = m.x - sx, az = m.z - sz;
    const d = Math.hypot(ax, az);
    if (d > 0) { ax /= d; az /= d; } else { ax = 1; az = 0; }
    m.vx = ax * 0.35; m.vz = az * 0.35; m.vy = 0.08;
    sim._mobSnd263(m, 'squirt', { pitch: 1, jitter: 0.1 });
  },
};

// ---- goat 137 --------------------------------------------------------------
function goatDefaults(m, sim) {
  m.aiState = 'idle';
  m.ramCd = 0;
  m.jumpCd = 0;
  m.grazeT = 80 + sim.rnd.nextInt(120);
  m.goatT = 0;
  m.horns = true;
  m.aiVar = 1;
  m.ramDirX = 0; m.ramDirZ = 0;
}

const GOAT_AI = {
  name: 'goat',
  goals: ['ram_attack', 'long_jump', 'headbutt_knockback', 'break_horn_on_stone', 'graze', 'wander'],
  defaults: goatDefaults,
  tick(sim, m, ctx) {
    if (m.aiState === undefined) goatDefaults(m, sim);
    const s = sim.s;
    if (m.ramCd > 0) m.ramCd--;
    if (m.jumpCd > 0) m.jumpCd--;
    const dx = ctx.dx, dz = ctx.dz, dist = ctx.dist || Math.hypot(dx, dz);
    if (m.aiState === 'ram') {
      m.goatT++;
      const rx = m.ramDirX, rz = m.ramDirZ;
      m.vx = rx * 0.45; m.vz = rz * 0.45;
      m.yaw = Math.atan2(-rx, rz) * 180 / Math.PI;
      // horn break on stone: solid stone block in front at head height
      const bx = m.x + rx * 1.1, bz = m.z + rz * 1.1;
      if (blockId(s, bx, m.y + 1.0, bz) && STONE_BLOCKS.has(blockId(s, bx, m.y + 1.0, bz))) {
        if (m.horns) {
          m.horns = false;
          m.aiVar = 0;
          m.hornBreak = (m.hornBreak || 0) + 1;
          sim._mobSnd263(m, 'horn_break', { event: 'entity.goat.horn_break', pitch: 1, jitter: 0 });
        }
        m.aiState = 'stunned'; m.goatT = 20; m.ramCd = 70;
        m.vx = 0; m.vz = 0;
        return false;
      }
      if (ctx.foe && dist < 1.7) {
        const dmg = 2 + (s.difficulty >= 3 ? 2 : 0);
        s.damage(dmg, 'mob', m.id);
        try { s.send({ name: 'entity_velocity', entityId: 1, velocity: { x: Math.round(rx * 4200), y: 3200, z: Math.round(rz * 4200) } }); } catch {}
        m.headbutts = (m.headbutts || 0) + 1;
        m.aiState = 'idle'; m.ramCd = 80; m.goatT = 0;
        m.vx *= 0.2; m.vz *= 0.2;
        sim._mobSnd263(m, 'attack', { pitch: 1, jitter: 0.1 });
        return false;
      }
      if (m.goatT > 30) { m.aiState = 'idle'; m.ramCd = 60; m.goatT = 0; }
      return false;
    }
    if (m.aiState === 'stunned') {
      m.vx *= 0.6; m.vz *= 0.6;
      if (--m.goatT <= 0) m.aiState = 'idle';
      return false;
    }
    if (m.aiState === 'jump') {
      if (m.onGround && (m.vy || 0) <= 0) m.aiState = 'idle';
      return false;
    }
    if (m.aiState === 'graze') {
      m.vx *= 0.5; m.vz *= 0.5;
      if (--m.goatT <= 0) m.aiState = 'idle';
      return false;
    }
    // start a ram toward the player
    if (ctx.foe && dist > 1.5 && dist < 9 && m.ramCd <= 0 && m.onGround) {
      const d = dist || 1;
      m.ramDirX = dx / d; m.ramDirZ = dz / d;
      m.aiState = 'ram'; m.goatT = 0;
      m.vx = m.ramDirX * 0.45; m.vz = m.ramDirZ * 0.45;
      m.yaw = Math.atan2(-m.ramDirX, m.ramDirZ) * 180 / Math.PI;
      sim._mobSnd263(m, 'ram', { pitch: 1, jitter: 0.1 });
      return false;
    }
    // long jump up a ledge / over a gap when blocked or chasing
    let blocked = false;
    try {
      if (typeof sim.solidAt === 'function') blocked = sim.solidAt(m.x + (m.wx || 0.5), m.y + 0.5, m.z + (m.wz || 0.5));
    } catch { blocked = false; }
    if (m.onGround && m.jumpCd <= 0 && (blocked || (ctx.foe && dist > 3 && dist < 10))) {
      const d = dist || 1;
      const rx = ctx.foe ? dx / d : (m.wx || 1), rz = ctx.foe ? dz / d : (m.wz || 0);
      const len = Math.hypot(rx, rz) || 1;
      m.vx = (rx / len) * 0.5; m.vz = (rz / len) * 0.5;
      m.vy = 0.62;
      m.onGround = false;
      m.aiState = 'jump';
      m.jumpCd = 100;
      m.longJumps = (m.longJumps || 0) + 1;
      sim._mobSnd263(m, 'long_jump', { pitch: 1, jitter: 0.1 });
      return false;
    }
    if (!ctx.foe) {
      if (m.grazeT > 0) m.grazeT--;
      else if (m.aiState === 'idle' && m.onGround) {
        m.aiState = 'graze'; m.goatT = 40; m.grazeT = 120 + sim.rnd.nextInt(120);
      }
    }
    return false;
  },
};

// ---- nautilus 141 ----------------------------------------------------------
function nautilusDefaults(m, sim) {
  m.aiState = 'swim';
  m.shellT = 0;
  m.biteCd = 0;
}

const NAUTILUS_AI = {
  name: 'nautilus',
  goals: ['swim', 'shell_retreat', 'bite_attack', 'land_flop'],
  defaults: nautilusDefaults,
  tick(sim, m, ctx) {
    if (m.aiState === undefined) nautilusDefaults(m, sim);
    if (m.biteCd > 0) m.biteCd--;
    let wet = false;
    try { wet = sim.inWaterCell(m); } catch { wet = false; }
    if (!wet) {
      m.aiState = 'land';
      if (m.onGround) m.vy = 0.14;
      return false;
    }
    if (m.aiState === 'land') m.aiState = 'swim';
    if (m.aiState === 'shell') {
      m.vx *= 0.5; m.vz *= 0.5;
      if (--m.shellT <= 0) m.aiState = 'swim';
      return false;
    }
    m.aiState = 'swim';
    // gentle swim bob toward player at range
    if (ctx.foe && ctx.dist > 1 && ctx.dist < 14) {
      const d = ctx.dist || 1;
      m.vx += (ctx.dx / d) * 0.02;
      m.vz += (ctx.dz / d) * 0.02;
    }
    if (ctx.foe && ctx.dist < 3 && m.biteCd <= 0) {
      m.biteCd = 30;
      sim.s.damage(3, 'mob', m.id);
      sim._mobSnd263(m, 'attack', { pitch: 1, jitter: 0.1 });
    }
    return false;
  },
  onHurt(sim, m, amount, src) {
    if (m.aiState === undefined) nautilusDefaults(m, sim);
    let wet = false;
    try { wet = sim.inWaterCell(m); } catch { wet = false; }
    if (wet) {
      m.aiState = 'shell';
      m.shellT = 60;
      m.vx = 0; m.vz = 0;
      sim._mobSnd263(m, 'shell', { pitch: 1, jitter: 0 });
    }
  },
};

// ---- panda 142 -------------------------------------------------------------
function pandaDefaults(m, sim) {
  m.aiState = 'idle';
  m.pandaT = 40 + sim.rnd.nextInt(80);
  m.rollCd = 0;
  m.sneezeCd = 200 + sim.rnd.nextInt(400);
  m.provoked = 0;
}

const PANDA_AI = {
  name: 'panda',
  goals: ['aggressive_attack', 'roll', 'eat_bamboo', 'sneak_sneeze', 'sit', 'wander'],
  defaults: pandaDefaults,
  tick(sim, m, ctx) {
    if (m.aiState === undefined) pandaDefaults(m, sim);
    if (m.rollCd > 0) m.rollCd--;
    if (m.sneezeCd > 0) m.sneezeCd--;
    if (m.aiState === 'aggressive') {
      m.vx *= 0.9; m.vz *= 0.9;
      if (ctx.foe && ctx.dist < 2.5 && (m.atkCd || 0) <= 0) {
        m.atkCd = 20;
        sim.s.damage(6, 'mob', m.id);
        sim._mobSnd263(m, 'attack', { pitch: 0.9, jitter: 0.1 });
      }
      if (--m.provoked <= 0) m.aiState = 'idle';
      return false;
    }
    if (m.aiState === 'roll') {
      m.pandaT--;
      if (m.pandaT <= 0) { m.aiState = 'idle'; m.pandaT = 60; }
      return false;
    }
    // roll when a threat is close and off cooldown
    if (ctx.foe && ctx.dist < 6 && m.rollCd <= 0 && m.aiState !== 'roll') {
      const d = ctx.dist || 1;
      m.aiState = 'roll';
      m.pandaT = 20;
      m.rollCd = 120;
      m.vx = -(ctx.dx / d) * 0.3;
      m.vz = -(ctx.dz / d) * 0.3;
      m.vy = 0.2;
      m.rolls = (m.rolls || 0) + 1;
      sim._mobSnd263(m, 'roll', { pitch: 1, jitter: 0.1 });
      return false;
    }
    if (m.aiState === 'sneeze') {
      m.vx *= 0.6; m.vz *= 0.6;
      if (--m.pandaT <= 0) { m.aiState = 'idle'; m.pandaT = 80; }
      return false;
    }
    if (m.aiState === 'sit' || m.aiState === 'eat') {
      m.vx *= 0.5; m.vz *= 0.5;
      if (--m.pandaT <= 0) { m.aiState = 'idle'; m.pandaT = 80 + sim.rnd.nextInt(80); }
      return false;
    }
    if (m.aiState === 'idle') {
      if (--m.pandaT <= 0) {
        if (m.sneezeCd <= 0) {
          m.aiState = 'sneeze'; m.pandaT = 12;
          m.sneezeCd = 300 + sim.rnd.nextInt(600);
          m.sneezes = (m.sneezes || 0) + 1;
          sim._mobSnd263(m, 'sneeze', { pitch: 1, jitter: 0.1 });
          try { sim.s.send({ name: 'entity_status', entityId: m.id, entityStatus: 7 }); } catch {}
        } else if (sim.rnd.nextInt(2) === 0) {
          m.aiState = 'eat'; m.pandaT = 50;
          sim._mobSnd263(m, 'eat', { pitch: 1, jitter: 0.1 });
        } else {
          m.aiState = 'sit'; m.pandaT = 60;
        }
      }
    }
    return false;
  },
  onHurt(sim, m, amount, src) {
    if (m.aiState === undefined) pandaDefaults(m, sim);
    m.provoked = 120;
    m.aiState = 'aggressive';
    m.hurts = (m.hurts || 0) + 1;
    if (m.rollCd <= 0) {
      m.rollCd = 120;
      m.rolls = (m.rolls || 0) + 1;
      m.vx = (sim.rnd.nextFloat() - 0.5) * 0.4;
      m.vz = (sim.rnd.nextFloat() - 0.5) * 0.4;
    }
  },
};

// ---- sniffer 149 -----------------------------------------------------------
const TORCHFLOWER_SEEDS = 6259;
const PITCHER_POD = 6260;
const WARM_BIOMES = new Set(['desert', 'badlands', 'eroded_badlands', 'wooded_badlands', 'savanna', 'savanna_plateau',
  'windswept_savanna', 'jungle', 'sparse_jungle', 'bamboo_jungle', 'beach', 'swamp', 'mangrove_swamp', 'warm_ocean']);
const COLD_BIOMES = new Set(['snowy_plains', 'snowy_beach', 'snowy_taiga', 'snowy_slopes', 'frozen_river', 'frozen_ocean',
  'frozen_peaks', 'jagged_peaks', 'ice_spikes', 'cold_ocean', 'deep_cold_ocean', 'deep_frozen_ocean', 'grove', 'taiga', 'old_growth_pine_taiga', 'old_growth_spruce_taiga']);
const SEEDS_BY_BIOME = Object.freeze({ warm: TORCHFLOWER_SEEDS, cold: PITCHER_POD, temperate: TORCHFLOWER_SEEDS });

function snifferSeedForBiome(biome) {
  if (WARM_BIOMES.has(biome)) return SEEDS_BY_BIOME.warm;
  if (COLD_BIOMES.has(biome)) return SEEDS_BY_BIOME.cold;
  return SEEDS_BY_BIOME.temperate;
}

function snifferDefaults(m, sim) {
  m.aiState = 'idle';
  m.sniffT = 60 + sim.rnd.nextInt(80);
  m.digCd = 200;
  m.lastSeed = 0;
}

const SNIFFER_AI = {
  name: 'sniffer',
  goals: ['sniff_seeds', 'search', 'dig', 'happy', 'cooldown', 'wander'],
  defaults: snifferDefaults,
  tick(sim, m, ctx) {
    if (m.aiState === undefined) snifferDefaults(m, sim);
    if (m.digCd > 0) m.digCd--;
    if (m.aiState === 'idle') {
      m.vx *= 0.7; m.vz *= 0.7;
      if (--m.sniffT <= 0 && m.digCd <= 0) {
        m.aiState = 'sniffing';
        m.sniffT = 30;
        sim._mobSnd263(m, 'sniffing', { pitch: 1, jitter: 0.1 });
      }
      return false;
    }
    if (m.aiState === 'sniffing') {
      m.vx *= 0.6; m.vz *= 0.6;
      if (--m.sniffT <= 0) { m.aiState = 'searching'; m.sniffT = 30; sim._mobSnd263(m, 'searching', { pitch: 1, jitter: 0.1 }); }
      return false;
    }
    if (m.aiState === 'searching') {
      // wander a little while searching for seeds
      m.vx += (m.wx || 0.2) * 0.01; m.vz += (m.wz || 0.2) * 0.01;
      if (--m.sniffT <= 0) { m.aiState = 'digging'; m.sniffT = 60; sim._mobSnd263(m, 'digging', { pitch: 1, jitter: 0.1 }); }
      return false;
    }
    if (m.aiState === 'digging') {
      m.vx *= 0.5; m.vz *= 0.5;
      if (--m.sniffT <= 0) {
        const biome = biomeNameOf(sim, m);
        const item = snifferSeedForBiome(biome);
        m.lastSeed = item;
        m.lastSeedBiome = biome;
        m.digs = (m.digs || 0) + 1;
        try { sim.s.spawnDrop(m.x, m.y + 0.5, m.z, { id: item, count: 1, damage: 0, nbt: null }); } catch {}
        m.aiState = 'happy';
        m.sniffT = 20;
        sim._mobSnd263(m, 'happy', { pitch: 1, jitter: 0.1 });
      }
      return false;
    }
    if (m.aiState === 'happy') {
      m.vx *= 0.6; m.vz *= 0.6;
      if (--m.sniffT <= 0) { m.aiState = 'cooldown'; m.sniffT = 20; m.digCd = 200; }
      return false;
    }
    if (m.aiState === 'cooldown') {
      if (--m.sniffT <= 0) { m.aiState = 'idle'; m.sniffT = 60 + sim.rnd.nextInt(80); }
      return false;
    }
    return false;
  },
};

// ---- strider 150 -----------------------------------------------------------
function striderDefaults(m, sim) {
  m.aiState = 'idle';
  m.coldCd = 0;
  m.retreatT = 0;
  if (m.striderCold === undefined) m.striderCold = 0;
}

const STRIDER_AI = {
  name: 'strider',
  goals: ['lava_walk', 'saddled_steer', 'cold_damage_off_lava', 'retreat', 'wander'],
  defaults: striderDefaults,
  tick(sim, m, ctx) {
    if (m.aiState === undefined) striderDefaults(m, sim);
    const s = sim.s;
    if (m.retreatT > 0) m.retreatT--;
    const under = blockId(s, m.x, m.y - 0.1, m.z);
    const atFeet = blockId(s, m.x, m.y + 0.1, m.z);
    const inLava = LAVA.has(under) || LAVA.has(atFeet);
    const steered = !!(m.saddled && (m.steered || m.rider || m.riderOf || s.ridingStrider === m.id || s.steered));
    if (steered) {
      m.aiState = 'steered';
      const yaw = (s.pos?.yaw ?? 0) * Math.PI / 180;
      const fx = -Math.sin(yaw), fz = Math.cos(yaw);
      const sp = 0.175 * 2.2;
      m.vx = fx * sp; m.vz = fz * sp;
      m.yaw = (s.pos?.yaw ?? 0);
      return false;
    }
    if (m.aiState === 'steered') m.aiState = 'idle';
    if (m.retreatT > 0) m.aiState = 'retreat';
    if (inLava) {
      if (m.aiState === 'idle' || m.aiState === 'cold' || m.aiState === 'retreat') m.aiState = 'walk';
      // lava walking pace
      if (m.onGround) m.vy = 0.05;
      return false;
    }
    // not on lava and not steered: cold damage every second
    if (m.aiState === 'walk') m.aiState = 'idle';
    if (m.aiState !== 'retreat') m.aiState = 'cold';
    m.coldCd++;
    if (m.coldCd >= 20) {
      m.coldCd = 0;
      m.coldHits = (m.coldHits || 0) + 1;
      sim.hurt(m.id, 2, m.x, m.z, 1);
    }
    return false;
  },
  onHurt(sim, m, amount, src) {
    if (m.aiState === undefined) striderDefaults(m, sim);
    m.retreatT = 20;
    m.aiState = 'retreat';
  },
};

export const MOB_AI263 = {
  134: FROG_AI,
  135: HAPPY_GHAST_AI,
  136: GLOW_SQUID_AI,
  137: GOAT_AI,
  141: NAUTILUS_AI,
  142: PANDA_AI,
  149: SNIFFER_AI,
  150: STRIDER_AI,
};
export { SEEDS_BY_BIOME, TORCHFLOWER_SEEDS, PITCHER_POD, snifferSeedForBiome, FROG_AI, HAPPY_GHAST_AI, GLOW_SQUID_AI, GOAT_AI, NAUTILUS_AI, PANDA_AI, SNIFFER_AI, STRIDER_AI };
export default MOB_AI263;
