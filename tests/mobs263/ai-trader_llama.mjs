// Per-mob test: trader llama (153) AI state transitions + 26.3 stats.
import { MOB_AI263 } from '../../app/js/local/vanilla26/ai-special263.js';
import { makeMockSim, tickAI, mobStats, makeChecker } from './ai-harness.mjs';
const c = makeChecker('ai-trader_llama');
const h = MOB_AI263[153];
const st = mobStats(153);
c.ok('handler exists', !!h && h.name === 'trader_llama');
c.ok('goals', h.goals.includes('follow_trader') && h.goals.includes('spit_windup'));
c.ok('stats', !!st && st.maxHealth === 25 && st.movementSpeed > 0 && st.followRange > 0 &&
  st.attackDamage >= 0 && st.armor >= 0 && st.width > 0 && st.height > 0 &&
  st.eyeHeight > 0 && st.xpDrop.min >= 0);
const sim = makeMockSim();
const trader = sim.addMob(sim.makeMob(154, 20, 65, 0));
const m = sim.addMob(sim.makeMob(153, 5, 65, 0));
h.defaults(m, sim);
c.ok('defaults', m.aiState === 0 && m.strength === 1);
tickAI({ MOB_AI263 }, sim, m);
c.ok('follow trader moves +x', m.vx > 0);
h.onHurt(sim, m, 3, {});
c.ok('hurt sets anger', m.angry > 0 && m.aiCd <= 5);
m.aiCd = 0;
tickAI({ MOB_AI263 }, sim, m);
c.ok('spit windup state', m.aiState === 1 && m.aiT === 10);
for (let i = 0; i < 10; i++) tickAI({ MOB_AI263 }, sim, m);
c.ok('spit fires arrow -> cooldown', sim.events.arrows.length === 1 && m.aiState === 2 && m.aiCd === 30);
c.ok('spit targets player', sim.events.arrows[0].owner === m.id && sim.events.arrows[0].fromPlayer === false);
m.angry = 0;
for (let i = 0; i < 30; i++) tickAI({ MOB_AI263 }, sim, m);
c.ok('cooldown -> idle', m.aiState === 0);
void trader;
c.done();
