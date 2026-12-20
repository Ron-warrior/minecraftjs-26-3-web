// Per-mob test: zombie villager (159) AI state transitions + 26.3 stats.
import { MOB_AI263 } from '../../app/js/local/vanilla26/ai-special263.js';
import { makeMockSim, tickAI, mobStats, makeChecker } from './ai-harness.mjs';
const c = makeChecker('ai-zombie_villager');
const h = MOB_AI263[159];
const st = mobStats(159);
c.ok('handler exists', !!h && h.name === 'zombie_villager');
c.ok('goals', h.goals.includes('chase') && h.goals.includes('attack') && h.goals.includes('cure_to_villager'));
c.ok('stats', !!st && st.maxHealth === 20 && st.movementSpeed === 0.23 && st.followRange === 35 &&
  st.attackDamage === 3 && st.armor === 2 && st.width > 0 && st.height > 0 &&
  st.eyeHeight > 0 && st.xpDrop.min === 5);
const sim = makeMockSim();
const m = sim.addMob(sim.makeMob(159, 30, 65, 0));
h.defaults(m, sim);
c.ok('defaults', m.aiState === 0 && m.cureT === 0 && m.villagerType === 0);
tickAI({ MOB_AI263 }, sim, m);
c.ok('far player idles', m.aiState === 0);
m.x = 8;
tickAI({ MOB_AI263 }, sim, m);
c.ok('chase state', m.aiState === 1);
m.x = 1; m.aiCd = 0;
tickAI({ MOB_AI263 }, sim, m);
c.ok('attack state', m.aiState === 2 && m.aiCd === 20);
tickAI({ MOB_AI263 }, sim, m);
c.ok('attack cooldown state', m.aiState === 3 && m.aiCd === 19);
// curing: weakness + golden apple counts down then converts to a villager
m.cureT = 2; m.villagerType = 2; m.health = 12; m.x = 8;
const oldId = m.id;
tickAI({ MOB_AI263 }, sim, m);
c.ok('curing transition', m.aiState === 3 && m.converting === true && m.cureT === 1);
const res = tickAI({ MOB_AI263 }, sim, m);
const v = [...sim.list.values()].find((o) => o.type === 120);
c.ok('cured into villager', res === true && !!v && v.villagerType === 2 && v.health === 12);
c.ok('old zombie villager removed', !sim.list.has(oldId) && sim.events.removed.includes(oldId));
c.done();
