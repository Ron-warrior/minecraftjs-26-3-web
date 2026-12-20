// Per-mob test: skeleton horse (148) AI state transitions + 26.3 stats.
import { MOB_AI263 } from '../../app/js/local/vanilla26/ai-special263.js';
import { makeMockSim, tickAI, mobStats, makeChecker } from './ai-harness.mjs';
const c = makeChecker('ai-skeleton_horse');
const h = MOB_AI263[148];
const st = mobStats(148);
c.ok('handler exists', !!h && h.name === 'skeleton_horse');
c.ok('goals', h.goals.includes('trap_guard') && h.goals.includes('ridden_gallop'));
c.ok('stats', !!st && st.maxHealth === 15 && st.movementSpeed > 0 && st.followRange > 0 &&
  st.attackDamage >= 0 && st.armor >= 0 && st.knockbackResistance >= 0 &&
  st.width > 0 && st.height > 0 && st.eyeHeight > 0 && st.xpDrop.min === 0);
const sim = makeMockSim();
const m = sim.addMob(sim.makeMob(148, 8, 65, 0));
h.defaults(m, sim);
c.ok('defaults undead horse', m.horseType === 4 && m.aiState === 0 && m.tame === false);
tickAI({ MOB_AI263 }, sim, m);
c.ok('wild horse idles', m.aiState === 0);
m.trap = true; m.aiT = 0;
tickAI({ MOB_AI263 }, sim, m);
c.ok('trap guard state', m.aiState === 3 && m.aiT === 19);
for (let i = 0; i < 19; i++) tickAI({ MOB_AI263 }, sim, m);
c.ok('trap spawns skeleton rider', sim.events.spawns.some((s) => s.type === 51) && m.rider > 0 && m.trap === false && m.aiState === 0);
m.tame = true;
tickAI({ MOB_AI263 }, sim, m);
c.ok('tame follow state', m.aiState === 1);
sim.s.ridingHorse = m.id;
m.vx = 0; m.vz = 0;
tickAI({ MOB_AI263 }, sim, m);
c.ok('ridden gallop state + accel', m.aiState === 2 && Math.hypot(m.vx, m.vz) > 0.1);
c.done();
