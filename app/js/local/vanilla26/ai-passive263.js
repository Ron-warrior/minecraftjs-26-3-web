// ai-passive263.js — real 26.3 goal/state AI for the added passive and neutral
// mobs: allay, armadillo, axolotl, bee, camel, cat, copper_golem, fox.
//
// Each entry is a small goal machine:
//   MOB_AI263[type] = { name, goals, defaults(m, sim), tick(sim, m, ctx), onHurt(...) }
// tick() returns false when the live loop should still run the shared
// seek/wander/move step, and true when this handler already owns movement,
// sync or removal for the tick.
const SCUTE_ID = 6042; // minecraft:armadillo_scute
const COPPER_ITEMS = new Set([6048, 7003, 3301]); // copper_ingot, raw_copper, copper_block
const FLEE_TYPES = new Set([95]); // wolf
const CAT_PREY = new Set([93, 101, 105, 106]); // chicken, rabbit, cod, salmon
const FOX_PREY = new Set([93, 101, 105, 106]);

const num = (v, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

function timeNight(s, ctx) {
  if (ctx && ctx.night) return true;
  const t = ((Math.floor(num(s && s.time, 6000)) % 24000) + 24000) % 24000;
  return t > 13000 && t < 23000;
}

function sound(sim, m, action, opts) {
  if (typeof sim._mobSnd263 === 'function') {
    try { sim._mobSnd263(m, action, opts || {}); } catch {}
  }
}

// Nearest item entity (mock/live list entries flagged kind === 'item' or itemId/item).
function groundItem(sim, m, radius, match) {
  const best = [];
  if (!sim.list || typeof sim.list.values !== 'function') return null;
  for (const e of sim.list.values()) {
    if (!e || e === m || e.id === m.id) continue;
    const isItem = e.kind === 'item' || (e.itemId !== undefined || e.item !== undefined) && e.type === undefined;
    if (!isItem) continue;
    const itemId = num(e.itemId ?? (e.item && e.item.id), 0);
    if (match && !match(e, itemId)) continue;
    const d = Math.hypot(num(e.x) - m.x, num(e.y) - m.y, num(e.z) - m.z);
    if (d <= radius) best.push({ e, d });
  }
  best.sort((a, b) => a.d - b.d);
  return best[0] || null;
}

function removeItemEntity(sim, e) {
  if (!e) return;
  try { sim.list.delete(e.id); } catch {}
  try { sim.s.send({ name: 'entity_destroy', entityIds: [e.id] }); } catch {}
}

function nearestMob(sim, m, types, radius) {
  let best = null, bd = radius;
  if (!sim.list || typeof sim.list.values !== 'function') return null;
  for (const e of sim.list.values()) {
    if (!e || e === m || e.id === m.id) continue;
    if (!types.has(e.type)) continue;
    const d = Math.hypot(num(e.x) - m.x, num(e.z) - m.z);
    if (d < bd) { bd = d; best = e; }
  }
  return best;
}

function moveToward(m, x, z, sp, y) {
  const dx = x - m.x, dz = z - m.z;
  const d = Math.hypot(dx, dz) || 1;
  m.vx += (dx / d) * sp;
  m.vz += (dz / d) * sp;
  m.yaw = Math.atan2(-dx, dz) * 180 / Math.PI;
  if (y !== undefined) m.vy += y;
}

function stopVel(m) { m.vx = 0; m.vz = 0; }

function hurtMob(sim, id, amount, m) {
  if (typeof sim.hurt === 'function') return sim.hurt(id, amount, m.x, m.z, 1, 0);
  return false;
}

// ---- 121 allay -------------------------------------------------------------
// Flies to a dropped item, picks it up, carries it to the player, delivers it
// and waits out the delivery cooldown before searching again.
const allay = {
  name: 'allay',
  goals: ['deliver_item', 'pick_up_item', 'follow_player', 'wander'],
  defaults(m) {
    m.aiState = 'idle'; m.aiT = 0; m.aiCd = 0; m.carriedItem = 0;
    m.aiX = 0; m.aiZ = 0; m.homeX = m.x; m.homeY = m.y; m.homeZ = m.z;
  },
  tick(sim, m, ctx) {
    const s = sim.s;
    if (m.aiCd === undefined) m.aiCd = 0;
    if (m.aiCd > 0) {
      m.aiCd--;
      m.aiState = 'cooldown';
      if (m.aiCd === 0) m.aiState = 'idle';
      return false;
    }
    if (m.carriedItem > 0) {
      m.aiState = 'deliver';
      moveToward(m, ctx.px, ctx.pz, 0.12, 0.02);
      if (ctx.dist < 2.2) {
        if (typeof sim.deliverItem === 'function') sim.deliverItem(m, m.carriedItem);
        else if (s && typeof s.addToPlayer === 'function') s.addToPlayer({ id: m.carriedItem, count: 1, damage: 0, nbt: null });
        sound(sim, m, 'item_given', { pitch: 1, jitter: 0.1 });
        m.carriedItem = 0;
        m.aiState = 'cooldown';
        m.aiCd = 60;
      }
      return false;
    }
    const g = groundItem(sim, m, 12);
    if (g) {
      m.aiState = 'pickup';
      m.aiX = num(g.e.x); m.aiZ = num(g.e.z);
      moveToward(m, m.aiX, m.aiZ, 0.14, 0.02);
      if (g.d < 1.2) {
        m.carriedItem = num(g.e.itemId ?? (g.e.item && g.e.item.id), 0) || 1;
        removeItemEntity(sim, g.e);
        sound(sim, m, 'item_pickup', { pitch: 1, jitter: 0.1 });
        m.aiState = 'deliver';
      }
      return false;
    }
    m.aiState = 'idle';
    // hover/bob and loosely follow the player when far away
    if (ctx.dist > 6) { moveToward(m, ctx.px, ctx.pz, 0.06, 0); m.aiState = 'follow_player'; }
    if (m.vy === undefined) m.vy = 0;
    if (m.vy < 0.02 && !m.onGround) m.vy += 0.02;
    return false;
  },
};

// ---- 122 armadillo ---------------------------------------------------------
// Rolls up when hurt, peeks out, drops a scute while peeking, then unrolls.
const armadillo = {
  name: 'armadillo',
  goals: ['roll_up', 'peek', 'drop_scute', 'unroll', 'wander'],
  defaults(m) {
    m.aiState = 'idle'; m.aiT = 0; m.aiCd = 0; m.scuteCd = 0; m.rolled = false;
  },
  onHurt(sim, m) {
    if (m.aiState === 'rolled' || m.aiState === 'peek') return;
    m.aiState = 'rolled'; m.aiT = 160; m.rolled = true;
    stopVel(m);
    sound(sim, m, 'roll', { pitch: 1, jitter: 0.1 });
  },
  tick(sim, m, ctx) {
    if (m.scuteCd > 0) m.scuteCd--;
    if (m.aiCd > 0) m.aiCd--;
    switch (m.aiState) {
      case 'rolled':
        stopVel(m);
        if (--m.aiT <= 0) {
          m.aiState = 'peek'; m.aiT = 60; m.rolled = false;
          sound(sim, m, 'peek', { pitch: 1, jitter: 0.1 });
          if (m.scuteCd <= 0) {
            m.scuteCd = 300;
            const s = sim.s;
            if (s && typeof s.spawnDrop === 'function') s.spawnDrop(m.x, m.y + 0.4, m.z, { id: SCUTE_ID, count: 1, damage: 0, nbt: null });
            sound(sim, m, 'scute', { pitch: 1, jitter: 0.1 });
          }
        }
        return true;
      case 'peek':
        stopVel(m);
        if (--m.aiT <= 0) { m.aiState = 'unroll'; m.aiT = 20; }
        return true;
      case 'unroll':
        stopVel(m);
        if (--m.aiT <= 0) { m.aiState = 'idle'; m.aiCd = 40; }
        return true;
      default:
        m.aiState = 'idle';
        return false;
    }
  },
};

// ---- 123 axolotl -----------------------------------------------------------
// Amphibious swimmer: hunts small aquatic mobs, plays dead when badly hurt,
// sits inert while bucketed, and flops on land.
const axolotl = {
  name: 'axolotl',
  goals: ['bucket_inert', 'play_dead', 'hunt_aquatic', 'swim', 'flop', 'wander'],
  defaults(m) {
    m.aiState = 'idle'; m.aiT = 0; m.aiCd = 0; m.playDeadT = 0; m.bucketed = false;
  },
  onHurt(sim, m, amount) {
    const hurt = num(amount, 0) || 1;
    if (m.aiState === 'play_dead' || m.bucketed) return;
    if (m.health <= (m.maxHealth || m.maxHp || 14) * 0.5 || hurt >= 4) {
      m.aiState = 'play_dead'; m.playDeadT = 100;
      stopVel(m);
      sound(sim, m, 'death', { pitch: 1, jitter: 0.1 });
    }
  },
  tick(sim, m, ctx) {
    if (m.aiCd > 0) m.aiCd--;
    if (m.bucketed || m.aiState === 'bucket') {
      m.aiState = 'bucket'; stopVel(m);
      return true;
    }
    if (m.aiState === 'play_dead') {
      stopVel(m);
      if (sim.s.tickN % 20 === 0) m.health = Math.min(m.maxHealth || m.maxHp || 14, m.health + 1);
      if (--m.playDeadT <= 0) { m.aiState = 'idle'; m.aiCd = 20; }
      return true;
    }
    const wet = typeof sim.inWaterCell === 'function' ? sim.inWaterCell(m) : false;
    const prey = nearestMob(sim, m, new Set([94, 105, 106, 107, 108, 152]), 8);
    if (prey && m.aiCd <= 0) {
      m.aiState = 'hunt';
      moveToward(m, prey.x, prey.z, wet ? 0.2 : 0.08, wet ? 0 : 0.05);
      if (Math.hypot(prey.x - m.x, prey.z - m.z) < 1.8) {
        hurtMob(sim, prey.id, 2, m); m.aiCd = 30;
        sound(sim, m, 'attack', { pitch: 1, jitter: 0.2 });
      }
      return false;
    }
    if (wet) {
      m.aiState = 'swim';
      // 3D swim drift with buoyancy so it does not sink through water
      if (!m.wp || m.wpT === undefined || --m.wpT <= 0 || Math.hypot(m.wp.x - m.x, m.wp.z - m.z) < 0.8) {
        const a = sim.rnd.nextFloat() * Math.PI * 2, r = 2 + sim.rnd.nextFloat() * 4;
        m.wp = { x: m.x + Math.cos(a) * r, y: m.y + (sim.rnd.nextFloat() - 0.5) * 2, z: m.z + Math.sin(a) * r };
        m.wpT = 60 + sim.rnd.nextInt(40);
      }
      const dy = m.wp.y - m.y;
      moveToward(m, m.wp.x, m.wp.z, 0.08, clamp(dy * 0.02, -0.03, 0.03) + 0.04);
      return false;
    }
    m.aiState = 'flop';
    if (m.onGround) m.vy = 0.14;
    return false;
  },
};

// ---- 124 bee ---------------------------------------------------------------
// Pollinates flowers, returns to its hive, rests at night, and stings when
// angered (then dies, like vanilla).
const bee = {
  name: 'bee',
  goals: ['sting_attack', 'return_to_hive', 'pollinate', 'rest_at_night', 'wander'],
  defaults(m) {
    m.aiState = 'idle'; m.aiT = 0; m.aiCd = 0; m.aiVar = 0; m.hasNectar = false;
    m.anger = 0; m.homeX = m.x; m.homeY = m.y; m.homeZ = m.z;
  },
  onHurt(sim, m) {
    m.anger = 400;
    m.aiState = 'angry';
    m.aiT = 400;
    sound(sim, m, 'hurt', { pitch: 1, jitter: 0.2 });
  },
  tick(sim, m, ctx) {
    if (m.aiCd > 0) m.aiCd--;
    if (m.aiT > 0) m.aiT--;
    const night = timeNight(sim.s, ctx);
    // angry bee: sting the nearest foe and die after stinging (vanilla)
    if (m.aiState === 'angry' || m.aiT > 0) {
      if (ctx.foe) {
        moveToward(m, ctx.px, ctx.pz, 0.16, 0.02);
        if (ctx.dist < 2.2 && m.aiCd <= 0) {
          m.aiCd = 20;
          if (sim.s && typeof sim.s.damage === 'function') sim.s.damage(2, 'mob', m.id);
          if (sim.s && typeof sim.s.addFx === 'function') sim.s.addFx(19, 100, 0); // poison I
          m.aiVar = 1; // stung
          m.aiState = 'sting';
          sound(sim, m, 'sting', { pitch: 1, jitter: 0.1 });
          if (typeof sim.kill === 'function') sim.kill(m.id); else if (typeof sim.remove === 'function') sim.remove(m.id);
          return true;
        }
      } else if (m.aiT <= 0) { m.anger = 0; m.aiState = 'idle'; }
      return false;
    }
    if (night || m.aiState === 'rest') {
      if (night && m.aiState !== 'rest') { m.aiState = 'rest'; sound(sim, m, 'sleep', { pitch: 1, jitter: 0 }); }
      if (!night && m.aiState === 'rest') { m.aiState = 'idle'; m.aiT = 40; return false; }
      if (m.aiState === 'rest') {
        stopVel(m);
        // hover still instead of sinking while resting
        if (!m.onGround && m.vy < 0) m.vy = 0;
        return true;
      }
    }
    if (m.hasNectar) {
      m.aiState = 'return';
      const hx = num(m.homeX, m.x), hy = num(m.homeY, m.y), hz = num(m.homeZ, m.z);
      moveToward(m, hx, hz, 0.14, 0.02);
      if (Math.hypot(hx - m.x, hz - m.z) < 2) {
        m.hasNectar = false; m.aiState = 'idle'; m.aiT = 60;
        sound(sim, m, 'pollinate', { pitch: 1, jitter: 0.1 });
      }
      return false;
    }
    if (m.aiState === 'idle' && m.aiT <= 0) { m.aiState = 'pollinate'; m.aiT = 40; }
    if (m.aiState === 'pollinate') {
      if (m.aiT <= 0) {
        m.hasNectar = true; m.aiState = 'return';
        sound(sim, m, 'pollinate', { pitch: 1, jitter: 0.1 });
      } else {
        // drift gently while pollinating
        const a = (sim.s.tickN + m.id) * 0.05;
        m.vx += Math.cos(a) * 0.02; m.vz += Math.sin(a) * 0.02;
        m.vy += 0.03;
      }
      return false;
    }
    return false;
  },
};

// ---- 127 camel -------------------------------------------------------------
// Sits on request, stands up to move or fight, dashes at a foe, eats cactus,
// and can carry two riders (seat 1 = main rider, seat 2 = passenger).
const camel = {
  name: 'camel',
  goals: ['dash_attack', 'stand_up', 'sit', 'eat_cactus', 'wander'],
  maxRiders: 2,
  defaults(m) {
    m.aiState = 'idle'; m.aiT = 0; m.aiCd = 0; m.sitting = false;
    m.sitRequested = false; m.seat2 = null; m.passenger2 = 0;
  },
  seatSecondRider(m, riderId) {
    m.seat2 = riderId; m.passenger2 = riderId; m.sitting = false;
    return m.seat2 === riderId;
  },
  tick(sim, m, ctx) {
    const s = sim.s;
    if (m.aiCd > 0) m.aiCd--;
    if (m.aiT > 0) m.aiT--;
    // foe interrupts sitting: stand up first
    if (m.sitting) {
      if (m.sitRequested && (!ctx.foe || m.passenger2)) { stopVel(m); m.aiState = 'sit'; return true; }
      m.sitting = false; m.aiState = 'stand'; m.aiT = 20;
      sound(sim, m, 'stand', { pitch: 1, jitter: 0.1 });
    }
    if (m.aiState === 'stand') {
      stopVel(m);
      if (m.aiT <= 0) m.aiState = 'idle';
      return true;
    }
    if (m.sitRequested && !ctx.foe && !m.passenger2) {
      m.sitting = true; m.aiState = 'sit'; stopVel(m);
      sound(sim, m, 'sit', { pitch: 1, jitter: 0.1 });
      return true;
    }
    // eat a nearby cactus
    if (m.aiState === 'eat_cactus') {
      stopVel(m);
      if (m.aiT <= 0) m.aiState = 'idle';
      return true;
    }
    if (m.aiState === 'idle' && m.aiT <= 0 && s && typeof s.getBlock === 'function') {
      const bx = Math.floor(m.x), by = Math.floor(m.y), bz = Math.floor(m.z);
      let cactus = false;
      for (let dx = -2; dx <= 2 && !cactus; dx++) for (let dz = -2; dz <= 2 && !cactus; dz++) {
        const id = s.getBlock(bx + dx, by, bz + dz) >> 4;
        if (id === 81) cactus = true;
      }
      if (cactus) { m.aiState = 'eat_cactus'; m.aiT = 40; sound(sim, m, 'eat', { pitch: 1, jitter: 0.1 }); return true; }
    }
    if (m.aiState === 'dash') {
      moveToward(m, ctx.px, ctx.pz, 0.18, m.onGround ? 0.08 : 0);
      if (m.aiT <= 0) m.aiState = 'idle';
      return false;
    }
    if (ctx.foe && ctx.dist < 10 && ctx.dist > 2 && m.aiCd <= 0) {
      m.aiState = 'dash'; m.aiT = 15; m.aiCd = 100;
      sound(sim, m, 'dash', { pitch: 1, jitter: 0.1 });
      stopVel(m);
      moveToward(m, ctx.px, ctx.pz, 0.25, 0.2);
      return false;
    }
    if (m.aiState === 'dash' || m.aiT <= 0) m.aiState = 'idle';
    return false;
  },
};

// ---- 129 cat ---------------------------------------------------------------
// Tame cats sit/sleep and beg; untamed cats flee from a rushing player; all
// cats stalk and pounce on small prey.
const cat = {
  name: 'cat',
  goals: ['flee', 'sleep_when_sitting', 'pounce', 'stalk_prey', 'beg', 'sit', 'wander'],
  defaults(m) {
    m.aiState = 'idle'; m.aiT = 0; m.aiCd = 0; m.sitting = false; m.sitRequested = false;
    m.aiVar = 0;
  },
  tick(sim, m, ctx) {
    const s = sim.s;
    if (m.aiCd > 0) m.aiCd--;
    if (m.aiT > 0) m.aiT--;
    // sit / sleep
    if (m.sitRequested || (m.sitting && m.aiState !== 'flee')) {
      m.sitting = true; stopVel(m);
      const night = timeNight(s, ctx);
      m.aiState = night ? 'sleep' : 'sit';
      return true;
    }
    if (m.sitting && !m.sitRequested) { m.sitting = false; m.aiState = 'idle'; }
    // untamed cat flees from a sprinting player
    const sprinting = !!(s && (s.sprinting || s.playerSprinting));
    if (!m.tame && ctx.foe && ctx.dist < 6 && sprinting && m.aiState !== 'flee') {
      m.aiState = 'flee'; m.aiT = 40; m.aiCd = 60; stopVel(m);
      sound(sim, m, 'stray_ambient', { pitch: 1, jitter: 0.2 });
    }
    if (m.aiState === 'flee') {
      moveToward(m, m.x * 2 - ctx.px, m.z * 2 - ctx.pz, 0.25, 0);
      if (m.aiT <= 0) m.aiState = 'idle';
      return false;
    }
    // beg near a player holding fish (optional server hint s.fishHeld)
    if (m.aiState === 'idle' && ctx.foe && ctx.dist < 4 && s && s.fishHeld && m.aiT <= 0) {
      m.aiState = 'beg'; m.aiT = 40; sound(sim, m, 'beg_for_food', { pitch: 1, jitter: 0.1 });
      return false;
    }
    if (m.aiState === 'beg') { if (m.aiT <= 0) m.aiState = 'idle'; return false; }
    // stalk / pounce on prey
    const prey = nearestMob(sim, m, CAT_PREY, 8);
    if (prey && m.aiCd <= 0 && m.aiT <= 0) {
      if (m.aiState !== 'pounce') m.aiState = 'stalk';
      const d = Math.hypot(prey.x - m.x, prey.z - m.z);
      if (d < 2.5 && m.aiState === 'stalk') {
        m.aiState = 'pounce'; m.aiT = 20; m.aiCd = 40;
        stopVel(m);
        moveToward(m, prey.x, prey.z, 0.3, 0.35);
        hurtMob(sim, prey.id, 3, m);
        sound(sim, m, 'pounce', { pitch: 1, jitter: 0.1 });
      } else {
        moveToward(m, prey.x, prey.z, 0.06, 0);
      }
      return false;
    }
    if (m.aiState === 'pounce') { if (m.aiT <= 0) m.aiState = 'idle'; return false; }
    if (m.aiState === 'stalk') m.aiState = 'idle';
    return false;
  },
};

// ---- 130 copper_golem ------------------------------------------------------
// Picks up copper items, carries them home (chest), presses nearby copper
// buttons, rests as a statue at night, and oxidizes over time (lightning
// clears oxidation).
const copperGolem = {
  name: 'copper_golem',
  goals: ['deliver_item', 'pick_up_item', 'press_button', 'rest_statue', 'oxidize', 'wander'],
  defaults(m) {
    m.aiState = 'idle'; m.aiT = 0; m.aiCd = 0; m.carriedItem = 0;
    m.oxidized = 0; m.statue = false; m.homeX = m.x; m.homeY = m.y; m.homeZ = m.z;
  },
  onLightning(m) { m.oxidized = 0; return 0; },
  tick(sim, m, ctx) {
    const s = sim.s;
    if (m.aiCd > 0) m.aiCd--;
    if (m.aiT > 0) m.aiT--;
    // keep a simple oxidation clock (stage 0..3) when idle
    if (!m.statue && s && typeof s.tickN === 'number' && s.tickN > 0 && s.tickN % 1200 === 0 && m.oxidized < 3) {
      m.oxidized = Math.min(3, (m.oxidized || 0) + 1);
    }
    // statue rest at night
    if (m.aiState === 'rest') {
      m.statue = true; stopVel(m);
      if (!ctx.night) { m.statue = false; m.aiState = 'idle'; m.aiT = 20; }
      return true;
    }
    if (ctx.night && m.aiState === 'idle' && !m.carriedItem && m.aiT <= 0) {
      m.aiState = 'rest'; m.statue = true; stopVel(m);
      return true;
    }
    // carrying copper item home
    if (m.carriedItem > 0) {
      m.aiState = 'deliver';
      const hx = num(m.homeX, m.x), hz = num(m.homeZ, m.z);
      moveToward(m, hx, hz, 0.12, 0);
      if (Math.hypot(hx - m.x, hz - m.z) < 1.5 || ctx.dist < 2) {
        if (typeof sim.depositCopperItem === 'function') sim.depositCopperItem(m, m.carriedItem);
        else if (typeof sim.depositItem === 'function') sim.depositItem(m, m.carriedItem);
        m.carriedItem = 0; m.aiState = 'cooldown'; m.aiCd = 40;
        sound(sim, m, 'item_give', { pitch: 1, jitter: 0.1 });
      }
      return false;
    }
    if (m.aiState === 'cooldown') { if (m.aiCd <= 0) m.aiState = 'idle'; return false; }
    // pick up copper items
    const g = groundItem(sim, m, 10, (e, id) => COPPER_ITEMS.has(id) || e.copper === true);
    if (g) {
      m.aiState = 'pickup';
      m.aiX = num(g.e.x); m.aiZ = num(g.e.z);
      moveToward(m, m.aiX, m.aiZ, 0.12, 0);
      if (g.d < 1.2) {
        m.carriedItem = num(g.e.itemId ?? (g.e.item && g.e.item.id), 0) || 6048;
        removeItemEntity(sim, g.e);
        sound(sim, m, 'item_pickup', { pitch: 1, jitter: 0.1 });
        m.aiState = 'deliver';
      }
      return false;
    }
    // press a nearby copper button
    const btn = (s && s.copperButtonNear) || m.copperButtonNear;
    if (btn && m.aiCd <= 0) {
      m.aiState = 'press';
      moveToward(m, num(btn.x), num(btn.z), 0.12, 0);
      if (Math.hypot(num(btn.x) - m.x, num(btn.z) - m.z) < 1.5) {
        m.aiState = 'press'; m.aiT = 15; m.aiCd = 60;
        if (typeof sim.pressCopperButton === 'function') sim.pressCopperButton(btn);
        sound(sim, m, 'press_button', { pitch: 1, jitter: 0.1 });
      }
      return false;
    }
    if (m.aiState === 'press') { if (m.aiT <= 0) m.aiState = 'idle'; return false; }
    if (m.aiState !== 'idle') m.aiState = 'idle';
    return false;
  },
};

// ---- 133 fox ---------------------------------------------------------------
// Sleeps in daylight, wakes at night to stalk and pounce on prey, flees from
// wolves or rushing players, and picks up items to carry in its mouth.
const fox = {
  name: 'fox',
  goals: ['flee', 'sleep_in_day', 'pounce', 'stalk_prey', 'carry_item', 'wander'],
  defaults(m) {
    m.aiState = 'idle'; m.aiT = 0; m.aiCd = 0; m.mouthItem = 0;
    m.foxSleeping = false;
  },
  tick(sim, m, ctx) {
    const s = sim.s;
    if (m.aiCd > 0) m.aiCd--;
    if (m.aiT > 0) m.aiT--;
    const night = timeNight(s, ctx);
    if (m.aiState === 'sleep') {
      stopVel(m);
      if (night) { m.aiState = 'wake'; m.aiT = 20; m.foxSleeping = false; sound(sim, m, 'eat', { pitch: 0.8, jitter: 0.1 }); }
      return true;
    }
    if (m.aiState === 'wake') {
      if (m.aiT <= 0) m.aiState = 'idle';
      return false;
    }
    // flee from wolves or a rushing player
    const wolf = nearestMob(sim, m, FLEE_TYPES, 8);
    const rush = ctx.foe && ctx.dist < 5 && s && (s.sprinting || s.playerSprinting || m.aiState === 'flee');
    if ((wolf || rush) && m.aiState !== 'flee' && m.aiState !== 'pounce') {
      m.aiState = 'flee'; m.aiT = 40; stopVel(m);
      sound(sim, m, 'screech', { pitch: 1, jitter: 0.1 });
    }
    if (m.aiState === 'flee') {
      const fx = wolf ? wolf.x : ctx.px, fz = wolf ? wolf.z : ctx.pz;
      moveToward(m, m.x * 2 - fx, m.z * 2 - fz, 0.3, 0);
      if (m.aiT <= 0) m.aiState = 'idle';
      return false;
    }
    // daylight sleep when not busy
    if (!night && m.aiState === 'idle' && m.aiT <= 0) {
      m.aiState = 'sleep'; m.foxSleeping = true; stopVel(m);
      sound(sim, m, 'sleep', { pitch: 1, jitter: 0.1 });
      return true;
    }
    if (m.aiState === 'pounce') {
      if (m.aiT <= 0) m.aiState = 'idle';
      return false;
    }
    // pick up a nearby ground item (prey items, food)
    const g = groundItem(sim, m, 8);
    if (g && m.aiCd <= 0 && m.aiState === 'idle') {
      m.aiState = 'carry_item';
      moveToward(m, num(g.e.x), num(g.e.z), 0.12, 0);
      if (g.d < 1.2) {
        m.mouthItem = num(g.e.itemId ?? (g.e.item && g.e.item.id), 0) || 1;
        removeItemEntity(sim, g.e);
        sound(sim, m, 'eat', { pitch: 1, jitter: 0.1 });
        m.aiState = 'eat'; m.aiT = 30; m.aiCd = 100;
      }
      return false;
    }
    if (m.aiState === 'carry_item' || m.aiState === 'eat') {
      if (m.aiT <= 0) m.aiState = 'idle';
      return false;
    }
    if (night) {
      const prey = nearestMob(sim, m, FOX_PREY, 10);
      if (prey && m.aiCd <= 0) {
        const d = Math.hypot(prey.x - m.x, prey.z - m.z);
        if (d < 2.5) {
          m.aiState = 'pounce'; m.aiT = 20; m.aiCd = 50;
          stopVel(m);
          moveToward(m, prey.x, prey.z, 0.32, 0.35);
          hurtMob(sim, prey.id, 2, m);
          sound(sim, m, 'eat', { pitch: 1.2, jitter: 0.1 });
        } else {
          m.aiState = 'stalk';
          moveToward(m, prey.x, prey.z, 0.08, 0);
        }
        return false;
      }
      if (m.aiState === 'stalk') m.aiState = 'idle';
    }
    return false;
  },
};

export const MOB_AI263 = {
  121: allay,
  122: armadillo,
  123: axolotl,
  124: bee,
  127: camel,
  129: cat,
  130: copperGolem,
  133: fox,
};

export default MOB_AI263;
