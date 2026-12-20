// Per-mob test: zoglin (157) AI state transitions + 26.3 stats.
import { MOB_AI263 } from '../../app/js/local/vanilla26/ai-special263.js';
import { makeMockSim, tickAI, mobStats, makeChecker } from './ai-harness.mjs';
const c = makeChecker('ai-zoglin');
const h = MOB_AI263[157];
const st = mobStats(157);
c.ok('handler exists', !!h && h.name === 'zoglin');
c.ok('goals', h.goals.includes('charge_ram') && h.goals.includes('recover'));
c.ok('stats', !!st && st.maxHealth === 40 && st.movementSpeed === 0.3 && st.followRange > 0 &&
  st.attackDamage === 6 && st.knockbackResistance > 0 && st.armor >= 0 &&
  st.width > 0 && st.height > 0 && st.eyeHeight > 0 && st.xpDrop.min === 5);
const sim = makeMockSim();
const m = sim.addMob(sim.makeMob(157, 30, 65, 0));
h.defaults(m, sim);
tickAI({ MOB_AI263 }, sim, m);
c.ok('far player idles', m.aiState === 0);
m.x = 8;
tickAI({ MOB_AI263 }, sim, m);
c.ok('charge ram state + velocity', m.aiState === 2 && m.aiT === 20 && m.aiCd === 60 && m.vx < 0);
c.ok('charge shoves player', sim.events.sent.some((p) => p.name === 'entity_velocity' && p.entityId === 1));
for (let i = 0; i < 20; i++) tickAI({ MOB_AI263 }, sim, m);
c.ok('charge -> recover', m.aiState === 3 && m.aiT === 10);
for (let i = 0; i < 10; i++) tickAI({ MOB_AI263 }, sim, m);
c.ok('recover -> chase', m.aiState === 1);
c.done();
