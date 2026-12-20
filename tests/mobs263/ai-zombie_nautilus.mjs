// Per-mob test: zombie nautilus (158) AI state transitions + 26.3 stats.
import { MOB_AI263 } from '../../app/js/local/vanilla26/ai-special263.js';
import { makeMockSim, tickAI, mobStats, makeChecker } from './ai-harness.mjs';
const c = makeChecker('ai-zombie_nautilus');
const h = MOB_AI263[158];
const st = mobStats(158);
c.ok('handler exists', !!h && h.name === 'zombie_nautilus');
c.ok('goals', h.goals.includes('swim') && h.goals.includes('shell_hide') && h.goals.includes('beached_flop'));
c.ok('stats', !!st && st.maxHealth === 15 && st.movementSpeed === 1.1 && st.followRange > 0 &&
  st.attackDamage === 3 && st.knockbackResistance > 0 && st.armor >= 0 &&
  st.width > 0 && st.height > 0 && st.eyeHeight > 0 && st.xpDrop.min === 5);
const sim = makeMockSim({ water: true });
const m = sim.addMob(sim.makeMob(158, 8, 65, 0));
h.defaults(m, sim);
c.ok('defaults', m.aiState === 0 && m.sitting === false);
tickAI({ MOB_AI263 }, sim, m);
c.ok('chase in water', m.aiState === 1 && m.vx < 0);
m.x = 1.5;
tickAI({ MOB_AI263 }, sim, m);
c.ok('bite state + cooldown', m.aiState === 2 && m.aiCd === 19 &&
  sim.events.sounds.some((s) => s.action === 'attack'));
h.onHurt(sim, m, 3, {});
tickAI({ MOB_AI263 }, sim, m);
c.ok('hurt -> shell hide', m.aiState === 3 && m.sitting === true && m.aiT > 0);
for (let i = 0; i < 60; i++) tickAI({ MOB_AI263 }, sim, m);
c.ok('shell ends', m.aiState === 0 && m.sitting === false);
sim.inWaterCell = () => false; m.x = 30; m.onGround = true; m.vy = 0;
tickAI({ MOB_AI263 }, sim, m);
c.ok('beached flop', m.aiState === 4 && m.vy === 0.12);
c.done();
