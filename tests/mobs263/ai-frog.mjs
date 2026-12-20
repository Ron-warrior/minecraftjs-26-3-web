// Frog 134 AI state transitions and 26.3 stats.
import { MOB_AI263 } from '../../app/js/local/vanilla26/ai-nature263.js';
import { makeMockSim, tickAI, mobStats, makeChecker } from './ai-harness.mjs';
const c = makeChecker('frog');
const st = mobStats(134);
c.ok('stats type/name', st && st.type === 134 && st.name === 'frog');
for (const k of ['maxHealth', 'movementSpeed', 'followRange', 'attackDamage', 'armor', 'knockbackResistance', 'width', 'height', 'eyeHeight']) c.ok('stat ' + k, st && typeof st[k] === 'number' && Number.isFinite(st[k]) && st[k] >= 0, String(st && st[k]));
c.ok('xpDrop', st && st.xpDrop && st.xpDrop.min >= 0 && st.xpDrop.max >= st.xpDrop.min);
c.ok('stats values', st.maxHealth === 10 && st.movementSpeed === 0.2 && st.attackDamage === 10 && st.width === 0.5 && st.height === 0.5);

// lily pad jump
{
  const sim = makeMockSim({ blockAt: (x, y, z) => (x === 3 && y === 66 && z === 0 ? 111 << 4 : undefined) });
  const m = sim.addMob(sim.makeMob(134, 2, 65, 0));
  c.ok('goals', Array.isArray(MOB_AI263[134].goals) && MOB_AI263[134].goals.length >= 3);
  tickAI(MOB_AI263, sim, m);
  c.ok('jump to lily pad', m.aiState === 'jump' && m.vy === 0.42 && m.vx > 0 && m.lilyCd === 60, JSON.stringify({ s: m.aiState, vy: m.vy, vx: m.vx }));
  m.x = 3; m.onGround = true; m.vy = 0;
  tickAI(MOB_AI263, sim, m);
  c.ok('lands back to idle', m.aiState === 'idle', m.aiState);
}

// tongue catches small magma cube
{
  const sim = makeMockSim();
  const m = sim.addMob(sim.makeMob(134, 2, 65, 0));
  const cube = sim.addMob(sim.makeMob(62, 3, 65, 0)); cube.size = 1;
  tickAI(MOB_AI263, sim, m);
  c.ok('tongue out', m.aiState === 'tongue' && m.tongueTarget === cube.id && m.tongueT === 5, JSON.stringify({ s: m.aiState, t: m.tongueT }));
  for (let i = 0; i < 6; i++) tickAI(MOB_AI263, sim, m);
  c.ok('magma cube eaten', !sim.list.has(cube.id) && m.aiState === 'eat' && m.eatCount === 1 && m.magmaEaten === 1, JSON.stringify({ state: m.aiState, eats: m.eatCount }));
  for (let i = 0; i < 20; i++) tickAI(MOB_AI263, sim, m);
  c.ok('eat ends', m.aiState === 'idle', m.aiState);
}

// magma floor damages the frog
{
  const sim = makeMockSim({ blockAt: (x, y, z) => (y === 64 ? 213 << 4 : undefined) });
  const m = sim.addMob(sim.makeMob(134, 2, 65, 0));
  m.aiState = 'idle'; m.lilyCd = 99; m.magmaCd = 0;
  tickAI(MOB_AI263, sim, m);
  c.ok('magma hurts frog', m.health === 8 && m.magmaCd === 20 && m.frogHurt === 1, JSON.stringify({ hp: m.health, cd: m.magmaCd }));
  c.ok('damage event recorded', sim.events.damage.length === 1 && sim.events.damage[0].mobId === m.id);
}
c.done();
