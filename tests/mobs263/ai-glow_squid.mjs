// Glow squid 136 AI state transitions and 26.3 stats.
import { MOB_AI263 } from '../../app/js/local/vanilla26/ai-nature263.js';
import { makeMockSim, tickAI, mobStats, makeChecker } from './ai-harness.mjs';
const c = makeChecker('glow_squid');
const st = mobStats(136);
c.ok('stats type/name', st && st.type === 136 && st.name === 'glow_squid');
for (const k of ['maxHealth', 'movementSpeed', 'followRange', 'attackDamage', 'armor', 'knockbackResistance', 'width', 'height', 'eyeHeight']) c.ok('stat ' + k, st && typeof st[k] === 'number' && Number.isFinite(st[k]), String(st && st[k]));
c.ok('xpDrop', st && st.xpDrop && st.xpDrop.min >= 0 && st.xpDrop.max >= st.xpDrop.min);
c.ok('stats values', st.maxHealth === 10 && st.movementSpeed === 0.35 && st.width === 0.8 && st.height === 0.8);
c.ok('goals', Array.isArray(MOB_AI263[136].goals) && MOB_AI263[136].goals.length >= 3);

// dark water idle glows
{
  const sim = makeMockSim({ water: true });
  const m = sim.addMob(sim.makeMob(136, 2, 64, 0));
  tickAI(MOB_AI263, sim, m);
  c.ok('idle in water', m.aiState === 'idle' && m.glowT === 1, JSON.stringify({ s: m.aiState, g: m.glowT }));
  // hurt -> flee with jet boost
  MOB_AI263[136].onHurt(sim, m, 2, 0);
  c.ok('flee on hurt', m.aiState === 'flee' && m.jetCd === 40 && Math.hypot(m.vx, m.vz) > 0.1, JSON.stringify({ s: m.aiState, vx: m.vx, vz: m.vz }));
  for (let i = 0; i < 40; i++) tickAI(MOB_AI263, sim, m);
  c.ok('flee ends in rest', m.aiState === 'rest', m.aiState);
  // far from player -> rest
  const sim2 = makeMockSim({ water: true }); sim2.s.pos.x = 50;
  const m2 = sim2.addMob(sim2.makeMob(136, 2, 64, 0));
  tickAI(MOB_AI263, sim2, m2);
  c.ok('rest in dark water far away', m2.aiState === 'rest', m2.aiState);
}

// beached flop
{
  const sim = makeMockSim({ water: false });
  const m = sim.addMob(sim.makeMob(136, 2, 65, 0)); m.onGround = true;
  tickAI(MOB_AI263, sim, m);
  c.ok('beached flop', m.aiState === 'beached' && m.vy === 0.14, JSON.stringify({ s: m.aiState, vy: m.vy }));
  // back in water returns to idle
  const sim2 = makeMockSim({ water: true });
  const m2 = sim2.addMob(sim2.makeMob(136, 2, 64, 0)); m2.aiState = 'beached';
  tickAI(MOB_AI263, sim2, m2);
  c.ok('re-enters water -> idle', m2.aiState === 'idle', m2.aiState);
}
c.done();
