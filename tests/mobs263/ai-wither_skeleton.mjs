// Per-mob test: wither skeleton (156) AI state transitions + 26.3 stats.
import { MOB_AI263 } from '../../app/js/local/vanilla26/ai-special263.js';
import { makeMockSim, tickAI, mobStats, makeChecker } from './ai-harness.mjs';
const c = makeChecker('ai-wither_skeleton');
const h = MOB_AI263[156];
const st = mobStats(156);
c.ok('handler exists', !!h && h.name === 'wither_skeleton');
c.ok('goals', h.goals.includes('wither_strike') && h.goals.includes('chase'));
c.ok('stats', !!st && st.maxHealth === 20 && st.movementSpeed === 0.25 && st.followRange > 0 &&
  st.attackDamage === 8 && st.armor >= 0 && st.width > 0 && st.height > 0 &&
  st.eyeHeight > 0 && st.xpDrop.min === 5);
const sim = makeMockSim();
const m = sim.addMob(sim.makeMob(156, 30, 65, 0));
h.defaults(m, sim);
c.ok('default idle', m.aiState === 0 && m.aiCd === 0);
tickAI({ MOB_AI263 }, sim, m);
c.ok('far player stays idle', m.aiState === 0);
m.x = 8;
tickAI({ MOB_AI263 }, sim, m);
c.ok('near player chases', m.aiState === 1);
m.x = 1; m.aiCd = 0;
tickAI({ MOB_AI263 }, sim, m);
c.ok('in reach strikes with cooldown', m.aiState === 2 && m.aiCd === 20);
tickAI({ MOB_AI263 }, sim, m);
c.ok('strike cooldown state', m.aiState === 3 && m.aiCd === 19);
m.x = 8;
for (let i = 0; i < 20; i++) tickAI({ MOB_AI263 }, sim, m);
c.ok('cooldown expires back to chase', m.aiCd === 0 && m.aiState === 1);
c.done();
