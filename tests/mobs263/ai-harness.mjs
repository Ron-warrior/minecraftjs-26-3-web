// Shared mock harness for the per-mob 26.3 AI tests (tests/mobs263/ai-*.mjs).
// It mirrors the small part of the live Mobs API that AI handlers may call, so
// each per-mob test can drive the handler directly and check state transitions.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
let _stats = null;
export function mobStatsTable() {
  if (!_stats) _stats = JSON.parse(fs.readFileSync(path.join(ROOT, 'app/data/mc263-mob-stats.json'), 'utf8'));
  return _stats;
}
export function mobStats(type) {
  return mobStatsTable().mobs[String(type)] || null;
}

export function makeMockSim(opts = {}) {
  const floorY = opts.floorY ?? 64;
  const events = { damage: [], drops: [], spawns: [], sounds: [], sets: [], arrows: [], sent: [], removed: [], kills: [], fx: [] };
  let seed = (opts.seed ?? 123456789) >>> 0;
  const rnd = {
    nextFloat() { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; },
    nextInt(n) { seed = (seed * 1664525 + 1013904223) >>> 0; return n > 0 ? (seed % n) : 0; },
  };
  const s = {
    pos: { x: 0, y: floorY + 2, z: 0, yaw: 0, pitch: 0 },
    tickN: opts.tickN ?? 100, health: opts.health ?? 20, difficulty: 2, dim: opts.dim ?? 0,
    time: opts.time ?? 6000, raining: false, thundering: false, sneaking: false,
    rules: { doMobSpawning: true, doMobLoot: true, doMobGriefing: true, mobGriefing: true, doEntityDrops: true },
    rnd,
    getBlock(x, y, z) {
      y = Math.floor(y);
      if (opts.blockAt) { const b = opts.blockAt(Math.floor(x), y, Math.floor(z)); if (b !== undefined) return b; }
      if (y === floorY) return (opts.surfaceId ?? 2) << 4;
      if (y < floorY) return 1 << 4;
      return 0;
    },
    setBlock(x, y, z, state) { events.sets.push({ x, y, z, state }); return true; },
    blockDef() { return { id: 2, solid: true, boundingBox: 'block' }; },
    damage(amount, cause, id) { events.damage.push({ amount, cause, id }); s.health = Math.max(0, s.health - amount); return true; },
    spawnDrop(x, y, z, stack) { events.drops.push({ x, y, z, stack }); return 1; },
    fireArrow(o) { events.arrows.push(o); return {}; },
    send(m) { events.sent.push(m); return true; },
    playSound() {}, addFx(...a) { events.fx.push(a); }, spawnParticle() {},
    isCreative() { return false; }, noHarm() { return false; }, syncInventory() {}, markDirty() {},
    addToPlayer() {}, addEffect() {}, spawnXp() {}, spawnOrb() {}, onAcquire() {}, worldEvent() {},
  };
  const list = new Map();
  const sim = {
    s, rnd, list, events,
    spawn(type, x, y, z) {
      const id = opts.startId ? opts.startId++ : 50000 + list.size + 1;
      const m = makeMob(type, x, y, z);
      list.set(id, m);
      events.spawns.push({ type, x, y, z, id });
      return m;
    },
    makeMob, addMob(m) { if (m.id === undefined) m.id = 50000 + list.size + 1; list.set(m.id, m); return m; },
    moveMob(m) {
      const floor = floorY + 1;
      m.x += m.vx || 0; m.z += m.vz || 0;
      m.vy = (m.vy || 0) - 0.08;
      m.y += m.vy;
      if (m.y <= floor) { m.y = floor; m.vy = 0; m.onGround = true; } else m.onGround = false;
      if (list.has(m.id) && (m.y < -64 || Math.abs(m.x) > 3e7 || Math.abs(m.z) > 3e7)) { list.delete(m.id); events.removed.push(m.id); }
    },
    solidAt(x, y, z) { return false; },
    groundY(x, z, fromY) { return opts.groundY !== undefined ? opts.groundY : floorY; },
    inWaterCell(m) { if (opts.water !== undefined) return !!opts.water; const id = s.getBlock(m.x, m.y + 0.5, m.z) >> 4; return id === 8 || id === 9; },
    biome263At() { return opts.biomeId ?? 1; },
    _mobSnd263(m, action, o) { events.sounds.push({ id: m.id, action, opts: o || {} }); return {}; },
    hurt(id, amount, x, z, src) {
      const m = list.get(id); events.damage.push({ mobId: id, amount, x, z, src });
      if (m) m.health = Math.max(0, (m.health || 0) - Math.abs(amount || 0));
      return true;
    },
    kill(id) { events.kills.push(id); const m = list.get(id); if (m) m.health = 0; list.delete(id); },
    remove(id, quiet) { if (!quiet) events.removed.push(id); list.delete(id); },
    separateMobs() {},
  };
  function makeMob(type, x = s.pos.x + 4, y = floorY + 1, z = s.pos.z) {
    const st = mobStats(type);
    const hp = st ? st.maxHealth : 20;
    return {
      id: opts.startId ? opts.startId++ : 50000 + list.size + 1,
      type, x, y, z, yaw: 0, vx: 0, vy: 0, vz: 0, health: hp, maxHealth: hp, maxHp: hp,
      age: 0, atkCd: 0, fuse: -1, wanderT: 0, wx: 0, wz: 0, panic: 0, onGround: true,
      width: st ? st.width : 0.6, height: st ? st.height : 1.8,
      persisted: false, effects: new Set(),
    };
  }
  return sim;
}

// Find a mob's AI entry in one of the ai-*.js modules, then run one tick with
// the standard ctx the live Mobs loop passes to newMobTick.
export function tickAI(mod, sim, m, overrides = {}) {
  const map = mod && mod.MOB_AI263 ? mod.MOB_AI263 : mod;
  const handler = map && map[m.type];
  if (!handler || typeof handler.tick !== 'function') throw new Error('no AI handler for type ' + m.type);
  const s = sim.s;
  const dx = s.pos.x - m.x, dz = s.pos.z - m.z;
  const dist = Math.hypot(dx, dz);
  const ctx = {
    dist, dx, dz, foe: s.health > 0 && !s.noHarm() && dist < 16,
    night: false, px: s.pos.x, py: s.pos.y, pz: s.pos.z, ...overrides,
  };
  const res = handler.tick(sim, m, ctx);
  if (res === true) sim.moveMob(m);
  return res;
}

export function makeChecker(name) {
  let passed = 0; const failures = [];
  const ok = (label, cond, detail = '') => {
    if (cond) { passed++; } else { failures.push(label + (detail ? ': ' + detail : '')); console.error('FAIL ' + name + ' ' + label + (detail ? ': ' + detail : '')); }
  };
  return { ok, done() { console.log(`${name}: ${passed} passed, ${failures.length} failed`); if (failures.length) process.exit(1); } };
}
