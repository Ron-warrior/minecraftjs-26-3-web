// Nautilus 141 AI state transitions and 26.3 stats.
import { MOB_AI263 } from '../../app/js/local/vanilla26/ai-nature263.js';
import { makeMockSim, tickAI, mobStats, makeChecker } from './ai-harness.mjs';
const c = makeChecker('nautilus');
const st = mobStats(141);
c.ok('stats type/name', st && st.type === 141 && st.name === 'nautilus');
for (const k of ['maxHealth', 'movementSpeed', 'followRange', 'attackDamage', 'armor', 'knockbackResistance', 'width', 'height', 'eyeHeight']) c.ok('stat ' + k, st && typeof st[k] === 'number' && Number.isFinite(st[k]), String(st && st[k]));
c.ok('xpDrop', st && st.xpDrop && st.xpDrop.min >= 0 && st.xpDrop.max >= st.xpDrop.min);
c.ok('stats values', st.maxHealth === 15 && st.movementSpeed === 0.35 && st.attackDamage === 3 && st.knockbackResistance === 0.3);
c.ok('goals', Array.isArray(MOB_AI263[141].goals) && MOB_AI263[141].goals.length >= 3);

// swim + bite
{
  const sim = makeMockSim({ water: true });
  const m = sim.addMob(sim.makeMob(141, 2, 64, 0));
  tickAI(MOB_AI263, sim, m);
  c.ok('swims in water', m.aiState === 'swim', m.aiState);
  c.ok('bites player in reach', m.biteCd === 30 && sim.events.damage.some((d) => d.cause === 'mob' && d.amount === 3), JSON.stringify(sim.events.damage));
  tickAI(MOB_AI263, sim, m);
  c.ok('bite cooldown ticks', m.biteCd === 29, String(m.biteCd));
}

// shell retreat on hurt, then back to swim
{
  const sim = makeMockSim({ water: true });
  const m = sim.addMob(sim.makeMob(141, 2, 64, 0));
  tickAI(MOB_AI263, sim, m);
  m.vx = 0.2; m.vz = 0.2;
  MOB_AI263[141].onHurt(sim, m, 3, 0);
  c.ok('shell on hurt', m.aiState === 'shell' && m.shellT === 60 && m.vx === 0 && m.vz === 0, JSON.stringify({ s: m.aiState, t: m.shellT }));
  c.ok('shell sound', sim.events.sounds.some((s) => s.action === 'shell'));
  for (let i = 0; i < 60; i++) tickAI(MOB_AI263, sim, m);
  c.ok('shell ends', m.aiState === 'swim', m.aiState);
}

// land flop
{
  const sim = makeMockSim({ water: false });
  const m = sim.addMob(sim.makeMob(141, 2, 65, 0)); m.onGround = true;
  tickAI(MOB_AI263, sim, m);
  c.ok('land flop', m.aiState === 'land' && m.vy === 0.14, JSON.stringify({ s: m.aiState, vy: m.vy }));
  MOB_AI263[141].onHurt(sim, m, 2, 0);
  c.ok('no shell on land', m.aiState === 'land', m.aiState);
}
c.done();
