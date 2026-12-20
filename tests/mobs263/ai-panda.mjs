// Panda 142 AI state transitions and 26.3 stats.
import { MOB_AI263 } from '../../app/js/local/vanilla26/ai-nature263.js';
import { makeMockSim, tickAI, mobStats, makeChecker } from './ai-harness.mjs';
const c = makeChecker('panda');
const st = mobStats(142);
c.ok('stats type/name', st && st.type === 142 && st.name === 'panda');
for (const k of ['maxHealth', 'movementSpeed', 'followRange', 'attackDamage', 'armor', 'knockbackResistance', 'width', 'height', 'eyeHeight']) c.ok('stat ' + k, st && typeof st[k] === 'number' && Number.isFinite(st[k]), String(st && st[k]));
c.ok('xpDrop', st && st.xpDrop && st.xpDrop.min >= 0 && st.xpDrop.max >= st.xpDrop.min);
c.ok('stats values', st.maxHealth === 20 && st.movementSpeed === 0.15 && st.attackDamage === 6 && st.width === 1.3);
c.ok('goals', Array.isArray(MOB_AI263[142].goals) && MOB_AI263[142].goals.length >= 4);

// roll when a threat is close
{
  const sim = makeMockSim();
  sim.s.pos.x = 4;
  const m = sim.addMob(sim.makeMob(142, 2, 65, 0));
  tickAI(MOB_AI263, sim, m);
  c.ok('rolls away from threat', m.aiState === 'roll' && m.rolls === 1 && m.rollCd === 120 && m.vx < 0, JSON.stringify({ s: m.aiState, vx: m.vx }));
  for (let i = 0; i < 20; i++) tickAI(MOB_AI263, sim, m);
  c.ok('roll ends', m.aiState === 'idle', m.aiState);
}

// hurt -> aggressive, then melee
{
  const sim = makeMockSim();
  sim.s.pos.x = 4;
  const m = sim.addMob(sim.makeMob(142, 2, 65, 0));
  tickAI(MOB_AI263, sim, m); // rolls first
  m.rollCd = 10;
  MOB_AI263[142].onHurt(sim, m, 2, 0);
  c.ok('aggressive on hurt', m.aiState === 'aggressive' && m.provoked === 120 && m.hurts === 1, JSON.stringify({ s: m.aiState, p: m.provoked }));
  for (let i = 0; i < 120; i++) tickAI(MOB_AI263, sim, m);
  c.ok('aggressive hits player', sim.events.damage.some((d) => d.cause === 'mob' && d.amount === 6), JSON.stringify(sim.events.damage));
  c.ok('provocation ends', m.aiState === 'idle', m.aiState);
}

// calm: sit/eat/sneeze cycle
{
  const sim = makeMockSim();
  sim.s.pos.x = 40;
  const m = sim.addMob(sim.makeMob(142, 2, 65, 0));
  m.aiState = 'idle'; m.pandaT = 1; m.sneezeCd = 0; m.rollCd = 0;
  tickAI(MOB_AI263, sim, m);
  c.ok('sneezes', m.aiState === 'sneeze' && m.sneezes === 1 && m.pandaT === 12, JSON.stringify({ s: m.aiState, n: m.sneezes }));
  for (let i = 0; i < 12; i++) tickAI(MOB_AI263, sim, m);
  c.ok('sneeze ends', m.aiState === 'idle', m.aiState);
  // next rest state: eat or sit
  m.pandaT = 1; m.sneezeCd = 100;
  tickAI(MOB_AI263, sim, m);
  c.ok('sits or eats', m.aiState === 'eat' || m.aiState === 'sit', m.aiState);
  for (let i = 0; i < 60; i++) tickAI(MOB_AI263, sim, m);
  c.ok('rest ends idle', m.aiState === 'idle', m.aiState);
}
c.done();
