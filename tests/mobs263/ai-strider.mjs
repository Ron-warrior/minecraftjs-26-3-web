// Strider 150 AI state transitions and 26.3 stats.
import { MOB_AI263 } from '../../app/js/local/vanilla26/ai-nature263.js';
import { makeMockSim, tickAI, mobStats, makeChecker } from './ai-harness.mjs';
const c = makeChecker('strider');
const st = mobStats(150);
c.ok('stats type/name', st && st.type === 150 && st.name === 'strider');
for (const k of ['maxHealth', 'movementSpeed', 'followRange', 'attackDamage', 'armor', 'knockbackResistance', 'width', 'height', 'eyeHeight']) c.ok('stat ' + k, st && typeof st[k] === 'number' && Number.isFinite(st[k]), String(st && st[k]));
c.ok('xpDrop', st && st.xpDrop && st.xpDrop.min >= 0 && st.xpDrop.max >= st.xpDrop.min);
c.ok('stats values', st.maxHealth === 20 && st.movementSpeed === 0.175 && st.width === 0.9 && st.height === 1.7);
c.ok('goals', Array.isArray(MOB_AI263[150].goals) && MOB_AI263[150].goals.length >= 4);

// lava walk: no cold damage
{
  const sim = makeMockSim({ blockAt: (x, y, z) => (y === 64 ? 11 << 4 : undefined) });
  const m = sim.addMob(sim.makeMob(150, 2, 65, 0));
  tickAI(MOB_AI263, sim, m);
  c.ok('walks on lava', m.aiState === 'walk' && m.vy === 0.05 && !m.coldHits, JSON.stringify({ s: m.aiState, vy: m.vy }));
  for (let i = 0; i < 25; i++) tickAI(MOB_AI263, sim, m);
  c.ok('no cold damage on lava', !m.coldHits && m.aiState === 'walk', String(m.coldHits));
}

// off lava not steered: cold damage
{
  const sim = makeMockSim();
  const m = sim.addMob(sim.makeMob(150, 2, 65, 0));
  tickAI(MOB_AI263, sim, m);
  c.ok('cold state off lava', m.aiState === 'cold' && m.coldCd === 1, JSON.stringify({ s: m.aiState, cd: m.coldCd }));
  for (let i = 0; i < 19; i++) tickAI(MOB_AI263, sim, m);
  c.ok('cold damage every 20 ticks', m.coldHits === 1 && m.health === 18 && m.coldCd === 0, JSON.stringify({ hits: m.coldHits, hp: m.health }));
  c.ok('cold damage event', sim.events.damage.length === 1 && sim.events.damage[0].mobId === m.id);
}

// saddled steering: no cold damage, follows player yaw
{
  const sim = makeMockSim();
  sim.s.pos.yaw = 90;
  const m = sim.addMob(sim.makeMob(150, 2, 65, 0));
  m.saddled = true; m.steered = true;
  tickAI(MOB_AI263, sim, m);
  c.ok('steered state', m.aiState === 'steered' && Math.abs(m.vx + 0.385) < 1e-9 && Math.abs(m.vz) < 1e-9, JSON.stringify({ s: m.aiState, vx: m.vx, vz: m.vz }));
  for (let i = 0; i < 25; i++) tickAI(MOB_AI263, sim, m);
  c.ok('no cold damage when steered', !m.coldHits && m.aiState === 'steered', String(m.coldHits));
  m.saddled = false; m.steered = false;
  tickAI(MOB_AI263, sim, m);
  c.ok('returns to cold without saddle', m.aiState === 'cold', m.aiState);
}

// retreat on hurt
{
  const sim = makeMockSim({ blockAt: (x, y, z) => (y === 64 ? 11 << 4 : undefined) });
  const m = sim.addMob(sim.makeMob(150, 2, 65, 0));
  tickAI(MOB_AI263, sim, m);
  MOB_AI263[150].onHurt(sim, m, 2, 0);
  c.ok('retreat on hurt', m.aiState === 'retreat' && m.retreatT === 20, JSON.stringify({ s: m.aiState, t: m.retreatT }));
  for (let i = 0; i < 20; i++) tickAI(MOB_AI263, sim, m);
  c.ok('retreat ends in walk', m.aiState === 'walk', m.aiState);
}
c.done();
