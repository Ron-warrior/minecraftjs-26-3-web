// Goat 137 AI state transitions and 26.3 stats.
import { MOB_AI263 } from '../../app/js/local/vanilla26/ai-nature263.js';
import { makeMockSim, tickAI, mobStats, makeChecker } from './ai-harness.mjs';
const c = makeChecker('goat');
const st = mobStats(137);
c.ok('stats type/name', st && st.type === 137 && st.name === 'goat');
for (const k of ['maxHealth', 'movementSpeed', 'followRange', 'attackDamage', 'armor', 'knockbackResistance', 'width', 'height', 'eyeHeight']) c.ok('stat ' + k, st && typeof st[k] === 'number' && Number.isFinite(st[k]), String(st && st[k]));
c.ok('xpDrop', st && st.xpDrop && st.xpDrop.min >= 0 && st.xpDrop.max >= st.xpDrop.min);
c.ok('stats values', st.maxHealth === 10 && st.movementSpeed === 0.2 && st.attackDamage === 2 && st.width === 0.9 && st.height === 1.3);
c.ok('goals', Array.isArray(MOB_AI263[137].goals) && MOB_AI263[137].goals.length >= 4);

// ram + headbutt knockback hits the player
{
  const sim = makeMockSim(); sim.s.pos.x = 8;
  const m = sim.addMob(sim.makeMob(137, 2, 65, 0));
  tickAI(MOB_AI263, sim, m);
  c.ok('ram starts', m.aiState === 'ram' && m.ramDirX > 0.9 && m.vx > 0.4, JSON.stringify({ s: m.aiState, vx: m.vx }));
  m.x = 7;
  tickAI(MOB_AI263, sim, m);
  c.ok('headbutt damages player', m.headbutts === 1 && sim.events.damage.some((d) => d.cause === 'mob' && d.amount === 2), JSON.stringify(sim.events.damage));
  c.ok('knockback packet sent', sim.events.sent.some((p) => p.name === 'entity_velocity' && p.entityId === 1 && p.velocity.x > 0));
  c.ok('ram ends on hit', m.aiState === 'idle' && m.ramCd === 80, JSON.stringify({ s: m.aiState, cd: m.ramCd }));
}

// horn break on stone while ramming
{
  const sim = makeMockSim({ blockAt: (x, y, z) => (x === 3 && y === 66 && z === 0 ? 1 << 4 : undefined) });
  sim.s.pos.x = 8;
  const m = sim.addMob(sim.makeMob(137, 2, 65, 0));
  tickAI(MOB_AI263, sim, m); // starts ram
  tickAI(MOB_AI263, sim, m); // hits stone
  c.ok('horn breaks on stone', m.horns === false && m.aiVar === 0 && m.hornBreak === 1 && m.aiState === 'stunned', JSON.stringify({ horns: m.horns, s: m.aiState }));
  c.ok('horn break sound', sim.events.sounds.some((s) => s.action === 'horn_break'));
  for (let i = 0; i < 20; i++) tickAI(MOB_AI263, sim, m);
  c.ok('stun ends', m.aiState === 'idle', m.aiState);
}

// long jump when blocked
{
  const sim = makeMockSim();
  const m = sim.addMob(sim.makeMob(137, 40, 65, 0));
  sim.solidAt = () => true;
  tickAI(MOB_AI263, sim, m);
  c.ok('long jump', m.aiState === 'jump' && m.vy === 0.62 && m.jumpCd === 100 && m.longJumps === 1, JSON.stringify({ s: m.aiState, vy: m.vy }));
  m.y = 65; m.vy = 0; m.onGround = true;
  tickAI(MOB_AI263, sim, m);
  c.ok('long jump lands', m.aiState === 'idle', m.aiState);
}

// grazing when calm
{
  const sim = makeMockSim();
  const m = sim.addMob(sim.makeMob(137, 40, 65, 0));
  m.aiState = 'idle'; m.grazeT = 0; m.jumpCd = 0;
  tickAI(MOB_AI263, sim, m);
  c.ok('graze starts', m.aiState === 'graze' && m.goatT === 40, JSON.stringify({ s: m.aiState, t: m.goatT }));
  for (let i = 0; i < 40; i++) tickAI(MOB_AI263, sim, m);
  c.ok('graze ends', m.aiState === 'idle', m.aiState);
}
c.done();
