// Per-mob test: sulfur cube (151) AI state transitions + 26.3 stats.
// Rust-ready: tick body is only the slime hop (must stay in parity with Rust).
import { MOB_AI263 } from '../../app/js/local/vanilla26/ai-special263.js';
import { makeMockSim, tickAI, mobStats, makeChecker } from './ai-harness.mjs';
const c = makeChecker('ai-sulfur_cube');
const h = MOB_AI263[151];
const st = mobStats(151);
c.ok('handler exists', !!h && h.name === 'sulfur_cube');
c.ok('goals', h.goals.includes('slime_hop'));
c.ok('stats exact', !!st && st.maxHealth === 16 && st.movementSpeed === 0.25 &&
  st.attackDamage === 2 && st.followRange === 16 && st.armor === 0 && st.knockbackResistance > 0 &&
  st.width > 0 && st.height > 0 && st.eyeHeight > 0 && st.xpDrop.min >= 1);
const sim = makeMockSim();
const m = sim.addMob(sim.makeMob(151, 5, 65, 0));
h.defaults(m, sim);
m.onGround = true; m.vy = 0;
const r = tickAI({ MOB_AI263 }, sim, m);
c.ok('grounded hop sets vy', r === false && m.vy === 0.35);
m.onGround = false; m.vy = -0.1;
tickAI({ MOB_AI263 }, sim, m);
c.ok('airborne keeps vy', m.vy === -0.1);
c.done();
