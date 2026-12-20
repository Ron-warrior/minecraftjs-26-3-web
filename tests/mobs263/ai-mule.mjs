// Per-mob test: mule (140) AI state transitions + 26.3 stats.
import { MOB_AI263 } from '../../app/js/local/vanilla26/ai-special263.js';
import { makeMockSim, tickAI, mobStats, makeChecker } from './ai-harness.mjs';
const c = makeChecker('ai-mule');
const h = MOB_AI263[140];
const st = mobStats(140);
c.ok('handler exists', !!h && h.name === 'mule');
c.ok('goals', Array.isArray(h.goals) && h.goals.includes('follow_trusted') && h.goals.includes('panic_flee'));
c.ok('stats', !!st && st.maxHealth === 20 && st.movementSpeed > 0 && st.followRange > 0 &&
  st.attackDamage >= 0 && st.armor >= 0 && st.knockbackResistance >= 0 &&
  st.width > 0 && st.height > 0 && st.eyeHeight > 0 && st.xpDrop.min >= 0);
const sim = makeMockSim();
const m = sim.addMob(sim.makeMob(140, 6, 65, 0));
h.defaults(m, sim);
c.ok('default idle', m.aiState === 0 && m.hasChest === false);
c.ok('idle tick stays idle', tickAI({ MOB_AI263 }, sim, m) === false && m.aiState === 0);
m.tame = true;
tickAI({ MOB_AI263 }, sim, m);
c.ok('tame follow transition', m.aiState === 1 && m.vx < 0);
m.tame = false; m.vx = 0;
h.onHurt(sim, m, 4, {});
tickAI({ MOB_AI263 }, sim, m);
c.ok('hurt -> panic flee', m.aiState === 2 && m.aiT > 0 && m.vx > 0);
for (let i = 0; i < 80; i++) tickAI({ MOB_AI263 }, sim, m);
c.ok('flee -> idle after timer', m.aiState === 0 && m.aiT === 0);
m.hasChest = true; m.x = 1; m.z = 0;
tickAI({ MOB_AI263 }, sim, m);
c.ok('chest opens near player', m.chestOpen === true);
c.done();
