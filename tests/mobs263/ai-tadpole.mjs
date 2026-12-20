// Per-mob test: tadpole (152) AI state transitions + 26.3 stats.
import { MOB_AI263, frogVariantForBiome263 } from '../../app/js/local/vanilla26/ai-special263.js';
import { makeMockSim, tickAI, mobStats, makeChecker } from './ai-harness.mjs';
const c = makeChecker('ai-tadpole');
const h = MOB_AI263[152];
const st = mobStats(152);
c.ok('handler exists', !!h && h.name === 'tadpole');
c.ok('goals', h.goals.includes('swim') && h.goals.includes('grow_to_frog'));
c.ok('stats', !!st && st.maxHealth === 6 && st.movementSpeed === 0.2 && st.followRange > 0 &&
  st.attackDamage >= 0 && st.armor >= 0 && st.width > 0 && st.height > 0 &&
  st.eyeHeight > 0 && st.xpDrop.min === 0);
c.ok('biome variant table', frogVariantForBiome263(47) === 2 && frogVariantForBiome263(15) === 1 && frogVariantForBiome263(41) === 0);
// beached -> swim transition
const sim = makeMockSim({ water: false });
const m = sim.addMob(sim.makeMob(152, 4, 65, 0));
h.defaults(m, sim);
tickAI({ MOB_AI263 }, sim, m);
c.ok('beached state', m.aiState === 1 && m.vy > 0);
sim.inWaterCell = () => true;
m.vy = 0;
tickAI({ MOB_AI263 }, sim, m);
c.ok('water swim state', m.aiState === 0 && m.vy > 0);
// grow to frog with biome variant (warm desert id 15 -> variant 1)
const sim2 = makeMockSim({ water: true, biomeId: 15 });
const t = sim2.addMob(sim2.makeMob(152, 2, 65, 0));
h.defaults(t, sim2);
t.aiT = 23999;
const res = tickAI({ MOB_AI263 }, sim2, t);
c.ok('growth state + frog spawn', t.aiState === 2 && res === true && sim2.events.spawns.some((s) => s.type === 134));
const frog = [...sim2.list.values()].find((o) => o.type === 134);
c.ok('biome frog variant set', !!frog && frog.frogVariant === 1);
c.ok('tadpole removed', !sim2.list.has(t.id));
// cold biome variant
const sim3 = makeMockSim({ water: true, biomeId: 47 });
const t3 = sim3.addMob(sim3.makeMob(152, 2, 65, 0));
h.defaults(t3, sim3); t3.aiT = 23999;
tickAI({ MOB_AI263 }, sim3, t3);
const frog3 = [...sim3.list.values()].find((o) => o.type === 134);
c.ok('cold biome frog variant', !!frog3 && frog3.frogVariant === 2);
c.done();
