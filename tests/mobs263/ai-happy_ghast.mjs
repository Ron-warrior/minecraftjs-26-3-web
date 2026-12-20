// Happy ghast 135 AI state transitions and 26.3 stats.
import { MOB_AI263 } from '../../app/js/local/vanilla26/ai-nature263.js';
import { makeMockSim, tickAI, mobStats, makeChecker } from './ai-harness.mjs';
const c = makeChecker('happy_ghast');
const st = mobStats(135);
c.ok('stats type/name', st && st.type === 135 && st.name === 'happy_ghast');
for (const k of ['maxHealth', 'movementSpeed', 'followRange', 'attackDamage', 'armor', 'knockbackResistance', 'width', 'height', 'eyeHeight']) c.ok('stat ' + k, st && typeof st[k] === 'number' && Number.isFinite(st[k]), String(st && st[k]));
c.ok('xpDrop', st && st.xpDrop && st.xpDrop.min >= 0 && st.xpDrop.max >= st.xpDrop.min);
c.ok('stats values', st.maxHealth === 20 && st.width === 4 && st.height === 4 && st.flyingSpeed > 0);
c.ok('goals', Array.isArray(MOB_AI263[135].goals) && MOB_AI263[135].goals.length >= 3);

// float
{
  const sim = makeMockSim();
  const m = sim.addMob(sim.makeMob(135, 2, 67, 0));
  tickAI(MOB_AI263, sim, m);
  c.ok('float state + homeY', m.aiState === 'float' && m.homeY === 67, JSON.stringify({ s: m.aiState, homeY: m.homeY }));
  m.y = 60; m.vy = 0;
  tickAI(MOB_AI263, sim, m);
  c.ok('rises back toward homeY', m.vy > 0, String(m.vy));
  m.y = 75; m.vy = 0;
  tickAI(MOB_AI263, sim, m);
  c.ok('sinks toward homeY', m.vy < 0, String(m.vy));
  m.saddled = true;
  tickAI(MOB_AI263, sim, m);
  c.ok('harness flag', m.aiVar === 1);
}

// projectile dodge
{
  const sim = makeMockSim();
  const m = sim.addMob(sim.makeMob(135, 2, 67, 0));
  tickAI(MOB_AI263, sim, m);
  sim.s.incomingProjectile = { x: 6, z: 0 };
  tickAI(MOB_AI263, sim, m);
  c.ok('dodges incoming projectile', m.aiState === 'dodge' && m.dodgeCount === 1 && m.dodgeCd === 20 && m.dodgeT === 10, JSON.stringify({ s: m.aiState, n: m.dodgeCount }));
  c.ok('sidesteps perpendicular', Math.abs(m.vx) < 0.01 && Math.abs(m.vz) > 0.2, JSON.stringify({ vx: m.vx, vz: m.vz }));
  sim.s.incomingProjectile = null;
  for (let i = 0; i < 10; i++) tickAI(MOB_AI263, sim, m);
  c.ok('dodge ends -> float', m.aiState === 'float', m.aiState);
}

// shots map detection
{
  const sim = makeMockSim();
  const m = sim.addMob(sim.makeMob(135, 2, 67, 0));
  sim.s.shots = new Map([[1, { x: 4, z: 1 }]]);
  tickAI(MOB_AI263, sim, m);
  c.ok('dodges shot near', m.aiState === 'dodge' && m.dodgeCount === 1, m.aiState);
}
c.done();
