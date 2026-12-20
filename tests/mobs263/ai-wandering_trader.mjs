// Per-mob test: wandering trader (154) AI state transitions + 26.3 stats.
import { MOB_AI263 } from '../../app/js/local/vanilla26/ai-special263.js';
import { makeMockSim, tickAI, mobStats, makeChecker } from './ai-harness.mjs';
const c = makeChecker('ai-wandering_trader');
const h = MOB_AI263[154];
const st = mobStats(154);
c.ok('handler exists', !!h && h.name === 'wandering_trader');
c.ok('goals', h.goals.includes('trade') && h.goals.includes('drink_milk') &&
  h.goals.includes('summon_llamas') && h.goals.includes('despawn'));
c.ok('stats', !!st && st.maxHealth === 20 && st.movementSpeed > 0 && st.followRange > 0 &&
  st.attackDamage >= 0 && st.armor >= 0 && st.width > 0 && st.height > 0 &&
  st.eyeHeight > 0 && st.xpDrop.min === 0);
const sim = makeMockSim();
const m = sim.addMob(sim.makeMob(154, 8, 65, 0));
h.defaults(m, sim);
tickAI({ MOB_AI263 }, sim, m);
c.ok('summons 2 trader llamas', m.llamasSpawned === true &&
  sim.events.spawns.filter((s) => s.type === 153).length === 2);
const llamas = [...sim.list.values()].filter((o) => o.type === 153);
c.ok('llamas linked to trader', llamas.length === 2 && llamas.every((l) => l.traderId === m.id && l.hasChest));
m.x = 1; m.z = 0; // near player -> trade
tickAI({ MOB_AI263 }, sim, m);
c.ok('trade state', m.aiState === 1 && m.aiT > 0);
m.x = 30;
for (let i = 0; i < 60; i++) tickAI({ MOB_AI263 }, sim, m);
c.ok('trade ends', m.aiState === 0);
// drink milk on the periodic timer far from the player
m.x = 30; m.z = 0; m.drinkCd = 0; m.aiState = 0;
sim.s.tickN = (400 - (m.id % 400)) % 400;
tickAI({ MOB_AI263 }, sim, m);
c.ok('drink milk state', m.aiState === 2 && m.aiT === 40);
// despawn after lifetime removes trader + its llamas
m.despawnT = 48000;
const r = tickAI({ MOB_AI263 }, sim, m);
c.ok('despawn removes trader and llamas', r === true && !sim.list.has(m.id) &&
  [...sim.list.values()].every((o) => o.type !== 153));
c.done();
