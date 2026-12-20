// ai-hostile263.js — per-mob 26.3 AI for the added hostile mobs (ids 125..147).
//
// Every entry exports a real goal list, spawn defaults, a tick(sim, m, ctx)
// state machine and optional hurt hooks. tick() returns false for the normal
// case: the live Mobs loop then runs its generic seek/wander, speed cap,
// moveMob and network sync. A handler returns true only when it removed the
// mob or fully handled movement/sync itself.
//
// Rust parity: guide mobs 126 (breeze) and 131 (creaking) are mirrored bit for
// bit by rustcore/src/entity_extra_ai.rs. Keep their tick() logic EXACTLY as
// written and use only the documented fields (aiCd / leapCd); the bridge maps
// those to the Rust extra row slots.
const GOLD_ARMOR_IDS = new Set([314, 315, 316, 317]); // 26.3 golden armor item rows
// Piglin barter pool (real 26.3 items): [item row id, min count, max count].
const BARTER_ITEMS = [
  [368, 2, 4], [287, 3, 9], [385, 1, 1], [406, 5, 12], [49, 1, 1], [3185, 1, 3],
  [348, 3, 6], [378, 1, 1], [439, 2, 4], [2433, 8, 16], [334, 4, 10], [13, 8, 16],
];
// Blocks that make a hoglin flee: warped fungus, nether portal. Both the
// classic legacy ids and the real 26.3 block ids are accepted.
const HOGLIN_FLEE_BLOCKS = new Set([1037, 957, 90, 598, 344]);

function wearingGold(s) {
  try {
    if (s && s.goldArmor !== undefined) return !!s.goldArmor;
    const armor = s && s.sinv && s.sinv.armor;
    if (Array.isArray(armor)) return armor.some((it) => it && GOLD_ARMOR_IDS.has(it.id | 0));
  } catch {}
  return false;
}

function hasNearbyHazard(sim, m) {
  const s = sim.s;
  const bx = Math.floor(m.x), by = Math.floor(m.y), bz = Math.floor(m.z);
  for (let dx = -3; dx <= 3; dx++) {
    for (let dy = -2; dy <= 2; dy++) {
      for (let dz = -3; dz <= 3; dz++) {
        let id = 0;
        try { id = s.getBlock(bx + dx, by + dy, bz + dz) >> 4; } catch { continue; }
        if (HOGLIN_FLEE_BLOCKS.has(id)) return true;
      }
    }
  }
  return false;
}

// Vanilla-style bow/crossbow launch shared by the ranged entries.
function shootArrow(sim, m, ctx, baseDamage, extra = {}) {
  const s = sim.s;
  const ey = m.y + 1.5;
  const dx = ctx.px - m.x, dy = (ctx.py + 1.2) - ey, dz = ctx.pz - m.z;
  const dist3 = Math.hypot(dx, dy, dz);
  return s.fireArrow({
    x: m.x, y: ey, z: m.z, dx, dy: dy + dist3 * 0.2, dz,
    speed: 1.6, inaccuracy: 14 - 4 * s.difficulty, baseDamage,
    fromPlayer: false, owner: m.id, slow: false, ...extra,
  });
}

function knockPlayer(sim, m, ctx, yVel = 2200, strength = 1600) {
  const d = ctx.dist || 1;
  sim.s.send({
    name: 'entity_velocity', entityId: 1,
    velocity: { x: Math.round((ctx.dx / d) * strength), y: yVel, z: Math.round((ctx.dz / d) * strength) },
  });
}

export const MOB_AI263 = {
  // ---- 125 bogged: swamp skeleton archer, poison-tipped arrows ------------
  125: {
    name: 'bogged',
    goals: ['idle', 'bow_aim', 'poison_shot', 'reload', 'keep_distance', 'wander'],
    handlesRanged: true,
    defaults(m) { m.aiState = 0; m.aiT = 0; m.aiCd = 0; },
    tick(sim, m, ctx) {
      const s = sim.s;
      if (m.aiState === undefined) m.aiState = 0;
      if (m.aiT === undefined) m.aiT = 0;
      if (m.aiCd === undefined) m.aiCd = 0;
      if (m.aiCd > 0) m.aiCd--;
      const inRange = s.health > 0 && !s.noHarm() && ctx.dist < 18;
      if (!inRange) { if (m.aiState !== 0) { m.aiState = 0; m.aiT = 0; } return false; }
      if (m.aiState === 0) { m.aiState = 1; m.aiT = 0; }
      if (m.aiState === 1) {
        m.aiT++;
        if (ctx.dist < 7) { const d = ctx.dist || 1; m.vx -= (ctx.dx / d) * 0.12; m.vz -= (ctx.dz / d) * 0.12; }
        if (m.aiT >= 20) {
          // Bogged arrows carry Poison (200 ticks); the flag rides on the
          // arrow record so the shot handler can apply it on hit.
          shootArrow(sim, m, ctx, 2, { poison: 200 });
          sim._mobSnd263(m, 'shoot', { pitch: 1, jitter: 0.1 });
          m.aiState = 2; m.aiT = 0; m.aiCd = 40 + sim.rnd.nextInt(20);
        }
      } else if (m.aiState === 2) {
        if (m.aiCd <= 0) { m.aiState = 1; m.aiT = 0; }
      }
      return false;
    },
  },

  // ---- 126 breeze: wind charge shot, wind-charge jump, ground slide -------
  // RUST PARITY: exact logic mirrored in rustcore/src/entity_extra_ai.rs.
  126: {
    name: 'breeze',
    goals: ['wind_charge', 'wind_charge_jump', 'slide', 'melee_attack', 'wander'],
    defaults(m) { m.aiCd = 0; m.leapCd = 0; },
    tick(sim, m, ctx) {
      if ((m.aiCd || 0) > 0) m.aiCd--;
      else if (ctx.foe && ctx.dist > 2 && ctx.dist < 14) {
        m.aiCd = 60;
        const dx = ctx.px - m.x, dy = (ctx.py + 1.0) - (m.y + 1.3), dz = ctx.pz - m.z;
        const d = Math.hypot(dx, dy, dz) || 1;
        sim.s.fireArrow({
          x: m.x, y: m.y + 1.3, z: m.z, dx, dy: dy + d * 0.05, dz,
          speed: 0.8, inaccuracy: 3, baseDamage: 1, fromPlayer: false, owner: m.id,
        });
        sim._mobSnd263(m, 'shoot', { pitch: 1, jitter: 0.1 });
      }
      if (ctx.foe && m.onGround && ctx.dist < 6 && (m.leapCd || 0) <= 0) {
        m.leapCd = 80;
        const d = ctx.dist || 1;
        m.vy = 0.6;
        m.vx = -(ctx.px - m.x) / d * 0.4;
        m.vz = -(ctx.pz - m.z) / d * 0.4;
      }
      return false;
    },
  },

  // ---- 128 camel husk: undead camel that winds up and dashes --------------
  128: {
    name: 'camel_husk',
    goals: ['idle', 'chase', 'dash_windup', 'dash', 'recover', 'wander'],
    defaults(m) { m.aiState = 0; m.aiT = 0; m.aiCd = 0; m.aiCd2 = 0; },
    tick(sim, m, ctx) {
      const s = sim.s;
      if (m.aiState === undefined) m.aiState = 0;
      if (m.aiT === undefined) m.aiT = 0;
      if (m.aiCd === undefined) m.aiCd = 0;
      if (m.aiCd2 === undefined) m.aiCd2 = 0;
      if (m.aiCd > 0) m.aiCd--;
      if (m.aiCd2 > 0) m.aiCd2--;
      const foe = s.health > 0 && !s.noHarm() && ctx.dist < 16;
      if (!foe) { if (m.aiState !== 0) { m.aiState = 0; m.aiT = 0; } return false; }
      if (m.aiState === 0) { m.aiState = 1; m.aiT = 0; }
      if (m.aiState === 1) {
        m.aiT++;
        if (ctx.dist < 9 && ctx.dist > 2.5 && m.aiT > 10 && m.aiCd <= 0) {
          m.aiState = 2; m.aiT = 0;
          sim._mobSnd263(m, 'ambient', { pitch: 0.8, jitter: 0.1 });
        }
      } else if (m.aiState === 2) {
        m.aiT++;
        if (m.aiT >= 15) {
          m.aiState = 3; m.aiT = 0; m.aiCd = 60;
          const d = ctx.dist || 1;
          m.vx = (ctx.dx / d) * 0.6; m.vz = (ctx.dz / d) * 0.6;
          sim._mobSnd263(m, 'attack', { pitch: 0.7, jitter: 0.1 });
        }
      } else if (m.aiState === 3) {
        m.aiT++;
        if (ctx.dist < 3.0) {
          s.damage(3, 'mob', m.id);
          knockPlayer(sim, m, ctx, 1800, 1500);
          m.aiState = 4; m.aiT = 0; m.aiCd2 = 40;
        } else if (m.aiT >= 15) { m.aiState = 4; m.aiT = 0; m.aiCd2 = 30; }
      } else if (m.aiState === 4) {
        m.aiT++;
        if (m.aiT >= 40 || m.aiCd2 <= 0) { m.aiState = 1; m.aiT = 0; }
      }
      return false;
    },
  },

  // ---- 131 creaking: creaking heart puppet, close crush attack ------------
  // RUST PARITY: exact logic mirrored in rustcore/src/entity_extra_ai.rs.
  131: {
    name: 'creaking',
    goals: ['crush_attack', 'heart_link', 'wander'],
    defaults(m) { m.aiCd = 0; },
    tick(sim, m, ctx) {
      if ((m.aiCd || 0) > 0) m.aiCd--;
      else if (ctx.foe && ctx.dist < 3.5) {
        m.aiCd = 40;
        sim._mobSnd263(m, 'attack', { jitter: 0.2 });
        sim.s.damage(3, 'mob', m.id);
      }
      return false;
    },
  },

  // ---- 132 elder guardian: beam cycle + spiky thorns when hurt ------------
  // mobs.js guardianTick() owns the real beam damage and mining-fatigue aura
  // for type 132; this entry drives the visible AI states and spiky reaction.
  132: {
    name: 'elder_guardian',
    goals: ['idle', 'track_target', 'beam_charge', 'beam_fire', 'spiky_retreat', 'wander'],
    defaults(m) { m.aiState = 0; m.aiT = 0; m.aiCd = 0; m.aiCd2 = 0; },
    tick(sim, m, ctx) {
      const s = sim.s;
      if (m.aiState === undefined) m.aiState = 0;
      if (m.aiT === undefined) m.aiT = 0;
      if (m.aiCd === undefined) m.aiCd = 0;
      if (m.aiCd2 === undefined) m.aiCd2 = 0;
      if (m.aiCd > 0) m.aiCd--;
      if (m.aiCd2 > 0) m.aiCd2--;
      // spiky reaction: guardian curls up and damages attackers that touch it
      if (m.aiState === 3) {
        m.aiT++;
        if (m.aiT >= 20) { m.aiState = 4; m.aiT = 0; m.aiCd2 = 40; }
        return false;
      }
      if (m.aiState === 4) { m.aiT++; if (m.aiT >= 40) { m.aiState = 0; m.aiT = 0; } return false; }
      const foe = s.health > 0 && !s.noHarm() && ctx.dist < 16;
      if (!foe) { if (m.aiState !== 0) { m.aiState = 0; m.aiT = 0; } return false; }
      if (m.aiState === 0) { m.aiState = 1; m.aiT = 0; }
      if (m.aiState === 1) {
        m.aiT++;
        if (m.aiT >= 20) { m.aiState = 2; m.aiT = 0; sim._mobSnd263(m, 'ambient', { pitch: 0.8, jitter: 0.1 }); }
      } else if (m.aiState === 2) {
        m.aiT++;
        if (m.aiT >= 60) { m.aiState = 1; m.aiT = 0; }
      }
      if (ctx.dist < 3 && m.aiCd <= 0) { m.aiState = 3; m.aiT = 0; m.aiCd = 60; }
      return false;
    },
    onHurt(sim, m, amount, src) {
      if (m.aiState === 3) return;
      m.aiState = 3; m.aiT = 0;
      if (src && src !== 'player' && src !== m.id) sim._mobSnd263(m, 'hurt', { jitter: 0.1 });
    },
  },

  // ---- 138 hoglin: ram charge, retreats from warped fungus / portal -------
  138: {
    name: 'hoglin',
    goals: ['idle', 'chase', 'charge_windup', 'charge', 'retreat_hazard', 'zombify', 'wander'],
    defaults(m) { m.aiState = 0; m.aiT = 0; m.aiCd = 0; m.aiZombT = 0; m.aiVar = 0; },
    tick(sim, m, ctx) {
      const s = sim.s;
      if (m.aiState === undefined) m.aiState = 0;
      if (m.aiT === undefined) m.aiT = 0;
      if (m.aiCd === undefined) m.aiCd = 0;
      if (m.aiCd > 0) m.aiCd--;
      // Hoglins zombify into zoglins outside the Nether.
      if (s.dim === 0) {
        m.aiZombT = (m.aiZombT || 0) + 1;
        if (m.aiZombT >= 300) {
          m.aiState = 5; m.aiT = 0;
          sim.spawn(157, m.x, m.y, m.z);
          sim.remove(m.id);
          return true;
        }
      } else m.aiZombT = 0;
      m.aiVar = hasNearbyHazard(sim, m) ? 1 : 0;
      if (m.aiVar) {
        if (m.aiState !== 4) { m.aiState = 4; m.aiT = 0; sim._mobSnd263(m, 'retreat', { pitch: 1, jitter: 0.1 }); }
        m.aiT++;
        const d = ctx.dist || 1;
        m.vx -= (ctx.dx / d) * 0.35; m.vz -= (ctx.dz / d) * 0.35;
        return false;
      }
      if (m.aiState === 4) { m.aiState = 0; m.aiT = 0; }
      const foe = s.health > 0 && !s.noHarm() && ctx.dist < 16;
      if (!foe) { if (m.aiState !== 0) { m.aiState = 0; m.aiT = 0; } return false; }
      if (m.aiState === 0) { m.aiState = 1; m.aiT = 0; }
      if (m.aiState === 1) {
        m.aiT++;
        if (ctx.dist < 9 && ctx.dist > 2.2 && m.aiT > 10 && m.aiCd <= 0) {
          m.aiState = 2; m.aiT = 0;
          sim._mobSnd263(m, 'angry', { pitch: 0.9, jitter: 0.1 });
        }
      } else if (m.aiState === 2) {
        m.aiT++;
        if (m.aiT >= 15) {
          m.aiState = 3; m.aiT = 0; m.aiCd = 80;
          const d = ctx.dist || 1;
          m.vx = (ctx.dx / d) * 0.55; m.vz = (ctx.dz / d) * 0.55; m.vy = 0.25;
        }
      } else if (m.aiState === 3) {
        m.aiT++;
        if (ctx.dist < 3.2) {
          s.damage(4, 'mob', m.id);
          knockPlayer(sim, m, ctx, 2200, 1600);
          sim._mobSnd263(m, 'attack', { pitch: 0.8, jitter: 0.1 });
          m.aiState = 1; m.aiT = 0;
        } else if (m.aiT >= 15) { m.aiState = 1; m.aiT = 0; }
      }
      return false;
    },
    onHurt(sim, m) { if (m.aiState === 0 || m.aiState === 4) { m.aiState = 1; m.aiT = 0; } },
  },

  // ---- 139 illusioner: bow, blindness spell, mirror illusions -------------
  139: {
    name: 'illusioner',
    goals: ['idle', 'bow_aim', 'blindness_cast', 'mirror_images', 'cooldown', 'keep_distance', 'wander'],
    handlesRanged: true,
    defaults(m) { m.aiState = 0; m.aiT = 0; m.aiCd = 0; },
    tick(sim, m, ctx) {
      const s = sim.s;
      if (m.aiState === undefined) m.aiState = 0;
      if (m.aiT === undefined) m.aiT = 0;
      if (m.aiCd === undefined) m.aiCd = 0;
      const inRange = s.health > 0 && !s.noHarm() && ctx.dist < 18;
      if (!inRange) { if (m.aiState !== 0) { m.aiState = 0; m.aiT = 0; } return false; }
      if (m.aiState === 0) { m.aiState = 1; m.aiT = 0; }
      if (m.aiState === 1) {
        m.aiT++;
        if (ctx.dist < 8) { const d = ctx.dist || 1; m.vx -= (ctx.dx / d) * 0.12; m.vz -= (ctx.dz / d) * 0.12; }
        if (m.aiT >= 30) {
          shootArrow(sim, m, ctx, 4);
          sim._mobSnd263(m, 'shoot', { event: 'item.crossbow.shoot', pitch: 1, jitter: 0.1 });
          m.aiState = 2; m.aiT = 0;
        }
      } else if (m.aiState === 2) {
        if (m.aiT === 0) sim._mobSnd263(m, 'cast_spell', { event: 'entity.illusioner.cast_spell', pitch: 1, jitter: 0.1 });
        m.aiT++;
        if (m.aiT >= 20) {
          s.addFx(15, 300, 0); // Blindness I 15 s
          m.aiState = m.illusion ? 4 : 3; m.aiT = 0;
        }
      } else if (m.aiState === 3) {
        if (m.aiT === 0) {
          sim._mobSnd263(m, 'prepare_mirror', { event: 'entity.illusioner.prepare_mirror', pitch: 1, jitter: 0.1 });
          const n = 1 + sim.rnd.nextInt(2);
          for (let k = 0; k < n; k++) {
            const c = sim.spawn(139,
              m.x + (sim.rnd.nextFloat() - 0.5) * 4, m.y, m.z + (sim.rnd.nextFloat() - 0.5) * 4);
            if (c) { c.illusion = true; c.illusionOwner = m.id; c.aiState = 1; c.aiT = 10; c.aiCd = 0; }
          }
        }
        m.aiT++;
        if (m.aiT >= 60) { m.aiState = 4; m.aiT = 0; m.aiCd = 40; }
      } else if (m.aiState === 4) {
        m.aiT++;
        if (m.aiCd > 0) m.aiCd--;
        if (m.aiT >= 40) { m.aiState = 1; m.aiT = 0; }
      }
      return false;
    },
  },

  // ---- 143 parched: sun-dried desert archer --------------------------------
  143: {
    name: 'parched',
    goals: ['idle', 'bow_aim', 'arrow_shot', 'reload', 'keep_distance', 'wander'],
    handlesRanged: true,
    defaults(m) { m.aiState = 0; m.aiT = 0; m.aiCd = 0; },
    tick(sim, m, ctx) {
      const s = sim.s;
      if (m.aiState === undefined) m.aiState = 0;
      if (m.aiT === undefined) m.aiT = 0;
      if (m.aiCd === undefined) m.aiCd = 0;
      if (m.aiCd > 0) m.aiCd--;
      const inRange = s.health > 0 && !s.noHarm() && ctx.dist < 18;
      if (!inRange) { if (m.aiState !== 0) { m.aiState = 0; m.aiT = 0; } return false; }
      if (m.aiState === 0) { m.aiState = 1; m.aiT = 0; }
      if (m.aiState === 1) {
        m.aiT++;
        if (ctx.dist < 7) { const d = ctx.dist || 1; m.vx -= (ctx.dx / d) * 0.12; m.vz -= (ctx.dz / d) * 0.12; }
        if (m.aiT >= 20) {
          shootArrow(sim, m, ctx, 2);
          sim._mobSnd263(m, 'shoot', { pitch: 1, jitter: 0.1 });
          m.aiState = 2; m.aiT = 0; m.aiCd = 40 + sim.rnd.nextInt(20);
        }
      } else if (m.aiState === 2) {
        if (m.aiCd <= 0) { m.aiState = 1; m.aiT = 0; }
      }
      return false;
    },
  },

  // ---- 144 piglin: gold-armor neutral, bartering, overworld zombification --
  144: {
    name: 'piglin',
    goals: ['idle', 'alert', 'crossbow_attack', 'barter_gold', 'cooldown', 'zombify', 'wander'],
    defaults(m) { m.aiState = 0; m.aiT = 0; m.aiCd = 0; m.aiZombT = 0; m.aiVar = 0; },
    tick(sim, m, ctx) {
      const s = sim.s;
      if (m.aiState === undefined) m.aiState = 0;
      if (m.aiT === undefined) m.aiT = 0;
      if (m.aiCd === undefined) m.aiCd = 0;
      if (m.aiCd > 0) m.aiCd--;
      if (s.dim === 0) {
        m.aiZombT = (m.aiZombT || 0) + 1;
        if (m.aiZombT >= 300) {
          const z = sim.spawn(57, m.x, m.y, m.z); // zombified piglin legacy type 57
          if (z && typeof m.health === 'number') z.health = Math.min(z.health || 10, m.health);
          sim.remove(m.id);
          return true;
        }
      } else m.aiZombT = 0;
      const foe = s.health > 0 && !s.noHarm() && ctx.dist < 16;
      const neutral = wearingGold(s) && !m.aiVar;
      if (foe && !neutral) {
        if (m.aiState !== 2 && m.aiState !== 1) { m.aiState = 1; m.aiT = 0; }
        if (m.aiState === 1) {
          m.aiT++;
          if (m.aiT >= 10) { m.aiState = 2; m.aiT = 0; sim._mobSnd263(m, 'angry', { pitch: 0.9, jitter: 0.1 }); }
        } else if (m.aiState === 2) {
          m.aiT++;
          if (ctx.dist > 4 && ctx.dist < 16 && (m.aiT % 30) === 1 && m.aiCd <= 0) {
            shootArrow(sim, m, ctx, 4);
            sim._mobSnd263(m, 'shoot', { event: 'item.crossbow.shoot', pitch: 1, jitter: 0.1 });
            m.aiCd = 30;
          }
        }
        return false;
      }
      if (m.aiState === 1 || m.aiState === 2) { m.aiState = 4; m.aiT = 0; m.aiCd = 40; }
      if (m.aiState === 4) { m.aiT++; if (m.aiT >= 20) { m.aiState = 0; m.aiT = 0; } return false; }
      if (m.aiState === 0 && m.aiCd <= 0) {
        m.aiState = 3; m.aiT = 0;
        sim._mobSnd263(m, 'admiring_item', { pitch: 1, jitter: 0.1 });
      } else if (m.aiState === 3) {
        m.aiT++;
        if (m.aiT >= 60) {
          const pick = BARTER_ITEMS[sim.rnd.nextInt(BARTER_ITEMS.length)];
          const count = pick[1] + sim.rnd.nextInt(pick[2] - pick[1] + 1);
          s.spawnDrop(m.x, m.y + 1, m.z, { id: pick[0], count, damage: 0, nbt: null });
          sim._mobSnd263(m, 'celebrate', { pitch: 1, jitter: 0.1 });
          m.aiCd = 200; m.aiState = 0; m.aiT = 0;
        }
      }
      return false;
    },
    onHurt(sim, m) { m.aiVar = 1; m.aiState = 2; m.aiT = 0; },
  },

  // ---- 145 piglin brute: relentless golden-axe burst attacker --------------
  145: {
    name: 'piglin_brute',
    goals: ['idle', 'chase', 'axe_windup', 'axe_strike', 'cooldown', 'wander'],
    defaults(m) { m.aiState = 0; m.aiT = 0; m.aiCd = 0; },
    tick(sim, m, ctx) {
      const s = sim.s;
      if (m.aiState === undefined) m.aiState = 0;
      if (m.aiT === undefined) m.aiT = 0;
      if (m.aiCd === undefined) m.aiCd = 0;
      if (m.aiCd > 0) m.aiCd--;
      if (m.aiState === 3) {
        m.aiT++;
        if (m.aiT >= 10) { m.aiState = 1; m.aiT = 0; }
        return false;
      }
      const foe = s.health > 0 && !s.noHarm() && ctx.dist < 16;
      if (!foe) { if (m.aiState !== 0) { m.aiState = 0; m.aiT = 0; } return false; }
      if (m.aiState === 0) { m.aiState = 1; m.aiT = 0; }
      if (m.aiState === 1) {
        m.aiT++;
        if (ctx.dist < 4 && m.aiCd <= 0) {
          m.aiState = 2; m.aiT = 0;
          sim._mobSnd263(m, 'angry', { pitch: 0.9, jitter: 0.1 });
        }
      } else if (m.aiState === 2) {
        m.aiT++;
        if (m.aiT >= 10) {
          m.aiState = 3; m.aiT = 0; m.aiCd = 30;
          s.damage(7, 'mob', m.id);
          knockPlayer(sim, m, ctx, 2400, 2000);
          sim._mobSnd263(m, 'attack', { pitch: 0.9, jitter: 0.1 });
        }
      }
      return false;
    },
    onHurt(sim, m) { if (m.aiState === 0) { m.aiState = 1; m.aiT = 0; } },
  },

  // ---- 146 pillager: crossbow load, shoot, reload --------------------------
  146: {
    name: 'pillager',
    goals: ['idle', 'crossbow_load', 'crossbow_shot', 'reload', 'keep_distance', 'wander'],
    handlesRanged: true,
    defaults(m) { m.aiState = 0; m.aiT = 0; m.aiCd = 0; },
    tick(sim, m, ctx) {
      const s = sim.s;
      if (m.aiState === undefined) m.aiState = 0;
      if (m.aiT === undefined) m.aiT = 0;
      if (m.aiCd === undefined) m.aiCd = 0;
      if (m.aiCd > 0) m.aiCd--;
      const inRange = s.health > 0 && !s.noHarm() && ctx.dist < 18;
      if (!inRange) { if (m.aiState !== 0) { m.aiState = 0; m.aiT = 0; } return false; }
      if (m.aiState === 0) { m.aiState = 1; m.aiT = 0; }
      if (m.aiState === 1) {
        m.aiT++;
        if (ctx.dist < 7) { const d = ctx.dist || 1; m.vx -= (ctx.dx / d) * 0.1; m.vz -= (ctx.dz / d) * 0.1; }
        if (m.aiT >= 25) {
          shootArrow(sim, m, ctx, 4);
          sim._mobSnd263(m, 'shoot', { event: 'item.crossbow.shoot', pitch: 1, jitter: 0.1 });
          m.aiCd = 40; m.aiState = 2; m.aiT = 0;
        }
      } else if (m.aiState === 2) {
        m.aiT++;
        if (m.aiT >= 40) { m.aiState = 1; m.aiT = 0; }
      }
      return false;
    },
  },

  // ---- 147 ravager: roar shockwave, charge, stomp stun ---------------------
  147: {
    name: 'ravager',
    goals: ['idle', 'chase', 'roar_windup', 'roar_shockwave', 'charge', 'stun', 'wander'],
    defaults(m) { m.aiState = 0; m.aiT = 0; m.aiCd = 0; m.aiCd2 = 0; },
    tick(sim, m, ctx) {
      const s = sim.s;
      if (m.aiState === undefined) m.aiState = 0;
      if (m.aiT === undefined) m.aiT = 0;
      if (m.aiCd === undefined) m.aiCd = 0;
      if (m.aiCd2 === undefined) m.aiCd2 = 0;
      if (m.aiCd > 0) m.aiCd--;
      if (m.aiCd2 > 0) m.aiCd2--;
      if (m.aiState === 5) {
        m.aiT++;
        if (m.aiT >= 60) { m.aiState = 0; m.aiT = 0; }
        return false;
      }
      const foe = s.health > 0 && !s.noHarm() && ctx.dist < 16;
      if (!foe) { if (m.aiState !== 0) { m.aiState = 0; m.aiT = 0; } return false; }
      if (m.aiState === 0) { m.aiState = 1; m.aiT = 0; }
      if (m.aiState === 1) {
        m.aiT++;
        if (ctx.dist < 10 && m.aiCd <= 0) { m.aiState = 2; m.aiT = 0; }
        else if (ctx.dist >= 10 && ctx.dist < 16 && m.aiCd2 <= 0) { m.aiState = 4; m.aiT = 0; m.aiCd2 = 80; }
      } else if (m.aiState === 2) {
        m.aiT++;
        if (m.aiT >= 20) {
          m.aiState = 3; m.aiT = 0; m.aiCd = 80;
          s.damage(6, 'mob', m.id);
          s.send({
            name: 'entity_velocity', entityId: 1,
            velocity: { x: Math.round((m.x - ctx.px) * 900), y: 3200, z: Math.round((m.z - ctx.pz) * 900) },
          });
          sim._mobSnd263(m, 'attack', { pitch: 1, jitter: 0.1 });
        }
      } else if (m.aiState === 3) {
        m.aiT++;
        if (m.aiT >= 10) { m.aiState = 1; m.aiT = 0; }
      } else if (m.aiState === 4) {
        m.aiT++;
        const d = ctx.dist || 1;
        m.vx += (ctx.dx / d) * 0.06; m.vz += (ctx.dz / d) * 0.06;
        if (ctx.dist < 2.5) {
          m.aiState = 5; m.aiT = 0; m.aiCd2 = 100;
          sim._mobSnd263(m, 'attack', { pitch: 0.9, jitter: 0.1 });
        } else if (m.aiT >= 30) { m.aiState = 1; m.aiT = 0; }
      }
      return false;
    },
  },
};

export default MOB_AI263;
