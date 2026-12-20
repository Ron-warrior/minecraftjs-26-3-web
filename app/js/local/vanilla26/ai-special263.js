// ai-special263.js — per-mob 26.3 AI for the special/undead/utility batch:
// mule 140, skeleton_horse 148, sulfur_cube 151, tadpole 152, trader_llama 153,
// wandering_trader 154, warden 155, wither_skeleton 156, zoglin 157,
// zombie_nautilus 158, zombie_villager 159.
//
// Contract (see tests/mobs263/ai-harness.mjs):
//   MOB_AI263[type] = { name, goals, defaults(m, sim), tick(sim, m, ctx), onHurt(...) }
// tick returns false when the live loop should still run generic seek/wander +
// moveMob + sync; true only when the handler removed the mob / owns movement.
// 151 sulfur_cube is Rust-ready: its tick body must stay identical to the Rust
// kernel (hop only, no other state).
const PI = Math.PI;

// Vanilla frog variant by biome: 0 temperate, 1 warm, 2 cold.
const COLD_BIOMES = new Set([6, 10, 12, 23, 24, 25, 26, 27, 28, 46, 47, 48, 49]);
const WARM_BIOMES = new Set([0, 1, 15, 20, 29, 30, 32, 43, 44, 51, 60, 65, 66]);
export function frogVariantForBiome263(biomeId) {
  const id = Number(biomeId);
  if (COLD_BIOMES.has(id)) return 2; // cold frog
  if (WARM_BIOMES.has(id)) return 1; // warm frog
  return 0; // temperate frog
}

const dist3 = (m, px, py, pz) => Math.hypot(px - m.x, py - m.y, pz - m.z);

function steerToward(m, tx, tz, accel) {
  const dx = tx - m.x, dz = tz - m.z;
  const d = Math.hypot(dx, dz) || 1;
  m.vx += (dx / d) * accel;
  m.vz += (dz / d) * accel;
  m.yaw = Math.atan2(-dx, dz) * 180 / Math.PI;
}

export const MOB_AI263 = {
  // ---- 140 mule: pack animal, follows a trusted rider, flees when hurt -----
  140: {
    name: 'mule',
    goals: ['idle_graze', 'follow_trusted', 'panic_flee', 'chest_carry'],
    defaults(m) {
      m.aiState = 0; m.aiT = 0; m.chestOpen = false;
      if (m.hasChest === undefined) m.hasChest = false;
    },
    onHurt(sim, m, amount) {
      if (amount > 0) { m.aiState = 2; m.aiT = 80; m.panic = 20; }
    },
    tick(sim, m, ctx) {
      if (m.aiState === 2) {
        // flee away from the player for a short panic window
        m.aiT = (m.aiT || 0) - 1;
        steerToward(m, m.x - ctx.dx, m.z - ctx.dz, 0.09);
        if (m.aiT <= 0) { m.aiState = 0; m.aiT = 0; }
      } else if (m.tame && ctx.dist > 5 && ctx.dist < 24) {
        m.aiState = 1;
        steerToward(m, ctx.px, ctx.pz, 0.05);
      } else {
        m.aiState = 0;
      }
      // chest opens while a player stands next to a chested mule
      m.chestOpen = !!(m.hasChest && ctx.dist < 3);
      return false;
    },
  },

  // ---- 148 skeleton_horse: undead mount; trap horse guards then despawns ---
  148: {
    name: 'skeleton_horse',
    goals: ['trap_guard', 'idle', 'tame_follow', 'ridden_gallop'],
    defaults(m) {
      m.aiState = 0; m.aiT = 0; m.horseType = 4;
      if (m.tame === undefined) m.tame = false;
      if (m.saddled === undefined) m.saddled = false;
      if (m.trap === undefined) m.trap = false;
    },
    tick(sim, m, ctx) {
      if (m.trap) {
        // skeleton trap: a bolt of lightning drops a skeleton rider after 20t
        if (m.aiState !== 3) { m.aiState = 3; m.aiT = 20; }
        m.aiT = (m.aiT || 0) - 1;
        if (m.aiT <= 0) {
          m.trap = false; m.aiState = 0; m.aiT = 0;
          const sk = sim.spawn(51, m.x, m.y, m.z);
          if (sk) { sk.riderOf = m.id; m.rider = sk.id; }
        }
        return false;
      }
      const ridden = (m.riding !== undefined && m.riding >= 0) || (sim.s && sim.s.ridingHorse === m.id);
      if (ridden || (m.tame && ctx.dist > 8)) {
        m.aiState = m.tame ? 2 : 0;
        const accel = ridden ? 0.12 : 0.05;
        steerToward(m, ctx.px, ctx.pz, accel);
      } else if (m.tame) {
        m.aiState = 1;
      } else {
        m.aiState = 0;
      }
      return false;
    },
  },

  // ---- 151 sulfur_cube: slime hop (RUST-READY, keep body identical) -------
  151: {
    name: 'sulfur_cube',
    goals: ['slime_hop', 'wander'],
    defaults() {},
    tick(sim, m) {
      if (m.onGround) m.vy = 0.35;
      return false;
    },
  },

  // ---- 152 tadpole: swims, grows into biome-variant frog -------------------
  152: {
    name: 'tadpole',
    goals: ['swim', 'beached_gasp', 'grow_to_frog'],
    defaults(m) {
      m.aiState = 0; m.aiT = 0; m.fromBucket = false; m.ageLocked = false;
    },
    tick(sim, m, ctx) {
      const wet = sim.inWaterCell(m);
      if (wet) {
        m.aiState = 0; // swimming
        // tadpoles dart away from nearby threats and toward open water
        if (ctx.foe && ctx.dist < 6) steerToward(m, m.x - ctx.dx, m.z - ctx.dz, 0.05);
        m.vy = Math.min(0.06, (m.vy || 0) + 0.02);
      } else {
        m.aiState = 1; // beached: slow flop
        if (m.onGround) m.vy = 0.1;
      }
      if (!m.ageLocked) {
        m.aiT = (m.aiT || 0) + 1;
        if (m.aiT >= 24000) {
          m.aiState = 2; // growth complete -> frog with the biome variant
          const variant = frogVariantForBiome263(sim.biome263At ? sim.biome263At(m.x, m.y, m.z) : 0);
          const oldId = m.id;
          const f = sim.spawn(134, m.x, m.y, m.z);
          if (f) {
            f.frogVariant = variant; f.yaw = m.yaw; f.health = f.maxHealth || 10;
            sim._mobSnd263(f, 'ambient', { pitch: 1, jitter: 0.1 });
          }
          sim.remove(oldId);
          return true;
        }
      }
      return false;
    },
  },

  // ---- 153 trader_llama: follows the trader, spits at threats --------------
  153: {
    name: 'trader_llama',
    goals: ['follow_trader', 'spit_windup', 'spit_cooldown', 'idle'],
    defaults(m) {
      m.aiState = 0; m.aiT = 0; m.aiCd = 0; m.angry = 0;
      if (m.strength === undefined) m.strength = 1;
      if (m.traderId === undefined) m.traderId = 0;
    },
    onHurt(sim, m, amount) {
      if (amount > 0) { m.angry = 100; m.aiCd = Math.min(m.aiCd || 0, 5); }
    },
    tick(sim, m, ctx) {
      if ((m.angry || 0) > 0) m.angry--;
      if ((m.aiCd || 0) > 0) m.aiCd--;
      // follow the nearest wandering trader (or our linked traderId)
      let trader = m.traderId ? sim.list.get(m.traderId) : null;
      if (!trader) {
        for (const o of sim.list.values()) if (o.type === 154) { trader = o; break; }
      }
      if (trader && trader !== m) {
        const td = Math.hypot(trader.x - m.x, trader.z - m.z);
        if (td > 4) steerToward(m, trader.x, trader.z, 0.05);
      }
      // spit at the player 4..10 blocks away when angry or defending
      if (m.aiState === 1) {
        m.aiT = (m.aiT || 0) - 1;
        if (m.aiT <= 0) {
          const ey = m.y + 1.5;
          const dx = ctx.px - m.x, dy = (ctx.py + 1.2) - ey, dz = ctx.pz - m.z;
          const d = Math.hypot(dx, dy, dz) || 1;
          sim.s.fireArrow({ x: m.x, y: ey, z: m.z, dx, dy: dy + d * 0.1, dz,
            speed: 1.5, inaccuracy: 4, baseDamage: 1, fromPlayer: false, owner: m.id });
          sim._mobSnd263(m, 'spit', { pitch: 1, jitter: 0.1 });
          m.aiState = 2; m.aiCd = 30;
        }
      } else if (m.aiState === 2) {
        if ((m.aiCd || 0) <= 0) m.aiState = 0;
      } else if (ctx.foe && ctx.dist >= 4 && ctx.dist <= 10 && (m.aiCd || 0) <= 0 && (m.angry || 0) > 0) {
        m.aiState = 1; m.aiT = 10;
      } else if (!m.traderId && ctx.dist < 4) {
        m.aiState = 0;
      }
      return false;
    },
  },

  // ---- 154 wandering_trader: trades, drinks milk, brings llamas, despawns --
  154: {
    name: 'wandering_trader',
    goals: ['wander', 'trade', 'drink_milk', 'summon_llamas', 'despawn'],
    defaults(m, sim) {
      m.aiState = 0; m.aiT = 0; m.unhappy = 0; m.despawnT = 0;
      m.llamasSpawned = false;
      m.drinkCd = 0;
      if (m.tradeSeed === undefined) m.tradeSeed = sim && sim.rnd ? sim.rnd.nextInt(1000) : 0;
    },
    tick(sim, m, ctx) {
      if (!m.llamasSpawned) {
        m.llamasSpawned = true;
        for (let i = 0; i < 2; i++) {
          const l = sim.spawn(153, m.x + (i ? 1.5 : -1.5), m.y, m.z + 0.5);
          if (l) { l.traderId = m.id; l.hasChest = true; }
        }
      }
      if ((m.despawnT || 0) >= 48000) {
        // remove self and our two trader llamas
        for (const o of [...sim.list.values()]) {
          if (o.type === 153 && o.traderId === m.id) sim.remove(o.id);
        }
        sim.remove(m.id);
        return true;
      }
      m.despawnT = (m.despawnT || 0) + 1;
      if (m.aiState === 1) {
        // trading window
        m.aiT = (m.aiT || 0) - 1;
        if (m.aiT <= 0) { m.aiState = 0; m.aiT = 0; }
      } else if (m.aiState === 2) {
        // drinking milk
        m.aiT = (m.aiT || 0) - 1;
        if (m.aiT <= 0) { m.aiState = 0; m.aiT = 0; }
      } else if (ctx.dist < 3) {
        m.aiState = 1; m.aiT = 60;
        sim._mobSnd263(m, 'trade', { pitch: 1, jitter: 0.1 });
      } else {
        if ((m.drinkCd || 0) > 0) m.drinkCd--;
        else if ((sim.s.tickN + m.id) % 400 === 0) {
          m.aiState = 2; m.aiT = 40; m.drinkCd = 600;
          sim._mobSnd263(m, 'drink_milk', { pitch: 1, jitter: 0 });
        }
      }
      return false;
    },
  },

  // ---- 155 warden: vibration + smell sensing, anger levels, sonic boom,
  //      digs out and despawns after staying calm -------------------------- */
  155: {
    name: 'warden',
    goals: ['vibration_sense', 'smell_sense', 'anger_rise', 'sonic_boom', 'dig_out_despawn'],
    defaults(m) {
      m.aiState = 0; m.aiT = 0; m.aiCd = 0; m.aiCd2 = 0; m.aiAnger = 0; m.clientAnger = 0;
    },
    tick(sim, m, ctx) {
      const st = m.aiState | 0;
      // heart damage / nearby hits raise anger (mobs.js sets m.anger = 600)
      if ((m.anger || 0) > 0) {
        m.aiAnger = Math.min(3, (m.aiAnger | 0) + 1);
        m.anger = 0;
      }
      if (st === 3) {
        // digging out toward despawn; any fresh sense interrupts it
        m.aiCd2 = (m.aiCd2 || 0) - 1;
        if (m.aiCd2 <= 0) { sim.remove(m.id); return true; }
        if (ctx.foe && ctx.dist < 16 && (ctx.dist < 8 || !sim.s.sneaking)) {
          m.aiState = 2; m.aiAnger = Math.min(3, (m.aiAnger | 0) + 1); m.aiT = 0;
        }
        return false;
      }
      let sensed = false;
      if (ctx.foe) {
        const sneaking = !!sim.s.sneaking;
        if ((!sneaking && ctx.dist < 16) || ctx.dist < 8) sensed = true; // vibration / smell
      }
      if (sensed) {
        m.aiT = (m.aiT || 0) + 1;
        if (m.aiT >= 20) {
          m.aiT = 0;
          m.aiAnger = Math.min(3, (m.aiAnger | 0) + 1);
        }
      } else {
        m.aiT = (m.aiT || 0) + 1;
        if (m.aiT >= 600 && (m.aiAnger | 0) > 0) {
          m.aiAnger = (m.aiAnger | 0) - 1;
          m.aiT = 0;
        } else if (m.aiT >= 1200 && (m.aiAnger | 0) === 0) {
          // calm long enough: dig out and despawn
          m.aiState = 3; m.aiCd2 = 60; m.aiT = 0;
          sim._mobSnd263(m, 'dig', { pitch: 1, jitter: 0.1 });
          return false;
        }
      }
      const ang = m.aiAnger | 0;
      m.aiState = ang >= 2 ? 2 : ang === 1 ? 1 : 0;
      m.clientAnger = ang;
      // sonic boom: short-range armor-bypassing blast with a 60t cooldown
      if ((m.aiCd || 0) > 0) m.aiCd--;
      else if (ctx.foe && ctx.dist >= 3 && ctx.dist < 15 && ang >= 2) {
        m.aiCd = 60;
        sim.s.damage(10, 'mob', m.id);
        sim._mobSnd263(m, 'attack', { event: 'entity.warden.sonic_boom', pitch: 1, jitter: 0 });
      }
      return false;
    },
  },

  // ---- 156 wither_skeleton: melee chase + withering presence --------------
  156: {
    name: 'wither_skeleton',
    goals: ['idle', 'chase', 'wither_strike', 'cooldown'],
    defaults(m) { m.aiState = 0; m.aiCd = 0; },
    tick(sim, m, ctx) {
      if ((m.aiCd || 0) > 0) m.aiCd--;
      if (ctx.foe && ctx.dist < 16) {
        if (ctx.dist < 2.2 && (m.aiCd || 0) <= 0) {
          m.aiState = 2; m.aiCd = 20;
          if (ctx.dist > 1.4) sim.s.addFx(20, 200, 0);
        } else {
          m.aiState = (m.aiCd || 0) > 0 ? 3 : 1;
        }
      } else {
        m.aiState = 0;
      }
      return false;
    },
  },

  // ---- 157 zoglin: enraged charge with knockback ---------------------------
  157: {
    name: 'zoglin',
    goals: ['idle', 'chase', 'charge_ram', 'recover'],
    defaults(m) { m.aiState = 0; m.aiT = 0; m.aiCd = 0; },
    tick(sim, m, ctx) {
      if ((m.aiCd || 0) > 0) m.aiCd--;
      if (m.aiState === 2) {
        m.aiT = (m.aiT || 0) - 1;
        if (m.aiT <= 0) { m.aiState = 3; m.aiT = 10; }
      } else if (m.aiState === 3) {
        m.aiT = (m.aiT || 0) - 1;
        if (m.aiT <= 0) m.aiState = 1;
      } else if (ctx.foe && ctx.dist < 16) {
        if ((m.aiCd || 0) <= 0 && ctx.dist >= 2.5) {
          // charge ram: burst toward the player and shove them
          m.aiState = 2; m.aiT = 20; m.aiCd = 60;
          const d = ctx.dist || 1;
          m.vx = (ctx.dx / d) * 0.55; m.vz = (ctx.dz / d) * 0.55;
          m.yaw = Math.atan2(-ctx.dx, ctx.dz) * 180 / Math.PI;
          sim.s.send({ name: 'entity_velocity', entityId: 1,
            velocity: { x: Math.round((ctx.dx / d) * 3200), y: 2200, z: Math.round((ctx.dz / d) * 3200) } });
        } else {
          m.aiState = 1;
        }
      } else {
        m.aiState = 0;
      }
      return false;
    },
  },

  // ---- 158 zombie_nautilus: swims, bites, hides in its shell on hurt ------
  158: {
    name: 'zombie_nautilus',
    goals: ['swim', 'chase', 'bite', 'shell_hide', 'beached_flop'],
    defaults(m) { m.aiState = 0; m.aiT = 0; m.aiCd = 0; m.sitting = false; m.metaVariant = 0; },
    onHurt(sim, m, amount) {
      if (amount > 0) { m.aiState = 3; m.aiT = 60; m.sitting = true; m.panic = 10; }
    },
    tick(sim, m, ctx) {
      if (m.aiState === 3) {
        m.aiT = (m.aiT || 0) - 1;
        m.vx *= 0.5; m.vz *= 0.5;
        if (m.aiT <= 0) { m.aiState = 0; m.sitting = false; m.aiT = 0; }
        return false;
      }
      const wet = sim.inWaterCell(m);
      if (!wet) {
        m.aiState = 4; // beached flop
        if (m.onGround) m.vy = 0.12;
        return false;
      }
      if (ctx.foe && ctx.dist < 16) {
        steerToward(m, ctx.px, ctx.pz, 0.08);
        m.vy += Math.max(-0.04, Math.min(0.04, (ctx.py - m.y) * 0.02));
        if (ctx.dist < 2.2) {
          if ((m.aiCd || 0) <= 0) { m.aiCd = 20; m.aiState = 2; sim._mobSnd263(m, 'attack', { jitter: 0.2 }); }
        } else m.aiState = 1;
      } else {
        m.aiState = 0;
      }
      if ((m.aiCd || 0) > 0) m.aiCd--;
      return false;
    },
  },

  // ---- 159 zombie_villager: shambles, attacks, cures into a villager ------
  159: {
    name: 'zombie_villager',
    goals: ['idle', 'chase', 'attack', 'cure_to_villager'],
    defaults(m) {
      m.aiState = 0; m.aiCd = 0; m.specialType = 0; m.dataFinalized = false;
      if (m.villagerType === undefined) m.villagerType = 0;
      if (m.cureT === undefined) m.cureT = 0;
    },
    tick(sim, m, ctx) {
      if ((m.cureT || 0) > 0) {
        // curing (weakness + golden apple): convert to a villager at 0
        m.aiState = 3; m.converting = true;
        m.cureT--;
        if (m.cureT <= 0) {
          m.cureT = 0;
          const oid = m.id;
          const v = sim.spawn(120, m.x, m.y, m.z);
          if (v) {
            v.villagerType = m.villagerType; v.prof = 0; v.villagerLevel = 1;
            v.health = Math.min(v.maxHealth || 20, Math.max(1, m.health));
            sim._mobSnd263(v, 'cure', { pitch: 1, jitter: 0 });
          }
          sim.remove(oid);
          return true;
        }
        return false;
      }
      m.converting = false;
      if ((m.aiCd || 0) > 0) m.aiCd--;
      if (ctx.foe && ctx.dist < 16) {
        if (ctx.dist < 2.2) {
          if ((m.aiCd || 0) <= 0) { m.aiCd = 20; m.aiState = 2; }
          else m.aiState = 3;
        } else m.aiState = 1;
      } else {
        m.aiState = 0;
      }
      return false;
    },
  },
};

// Keep PI referenced for parity with the other AI modules' heading maths.
void PI;

export default MOB_AI263;
