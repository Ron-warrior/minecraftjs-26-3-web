// Per-mob test: warden (155) AI state transitions + 26.3 stats.
import { MOB_AI263 } from '../../app/js/local/vanilla26/ai-special263.js';
import { makeMockSim, tickAI, mobStats, makeChecker } from './ai-harness.mjs';
const c = makeChecker('ai-warden');
const h = MOB_AI263[155];
const st = mobStats(155);
c.ok('handler exists', !!h && h.name === 'warden');
c.ok('goals', ['vibration_sense', 'smell_sense', 'anger_rise', 'sonic_boom', 'dig_out_despawn']
  .every((g) => h.goals.includes(g)));
c.ok('stats exact', !!st && st.maxHealth === 500 && st.movementSpeed === 0.3 &&
  st.followRange === 24 && st.attackDamage === 30 && st.knockbackResistance === 1 &&
  st.armor === 0 && st.width > 0 && st.height > 0 && st.eyeHeight > 0 && st.xpDrop.min === 5);
const sim = makeMockSim();
const m = sim.addMob(sim.makeMob(155, 10, 65, 0));
h.defaults(m, sim);
c.ok('default calm', m.aiState === 0 && m.aiAnger === 0 && m.aiCd === 0);
// vibration sensing raises anger 0 -> 1 -> 2 and triggers a sonic boom
for (let i = 0; i < 20; i++) tickAI({ MOB_AI263 }, sim, m);
c.ok('suspicious level 1', m.aiAnger === 1 && m.aiState === 1);
for (let i = 0; i < 20; i++) tickAI({ MOB_AI263 }, sim, m);
c.ok('angry level 2', m.aiAnger === 2 && m.aiState === 2);
c.ok('sonic boom damage + cooldown', sim.events.damage.some((d) => d.amount === 10 && d.cause === 'mob') &&
  m.aiCd === 60 && sim.events.sounds.some((s) => s.opts && s.opts.event === 'entity.warden.sonic_boom'));
// sneaking far away = no vibration, but within 8 = smell still sensed
sim.s.sneaking = true; m.x = 12; m.aiAnger = 0; m.aiT = 0; m.aiCd = 0; m.aiState = 0;
for (let i = 0; i < 5; i++) tickAI({ MOB_AI263 }, sim, m);
c.ok('sneaking at 12 blocks not sensed', m.aiAnger === 0 && m.aiT === 5 && m.aiState === 0);
m.x = 6; m.aiT = 0;
for (let i = 0; i < 20; i++) tickAI({ MOB_AI263 }, sim, m);
c.ok('smell within 8 blocks sensed', m.aiAnger === 1 && m.aiState === 1);
// calm decay: 600 calm ticks drop one anger level
sim.s.sneaking = false; m.x = 30; m.aiT = 0; m.aiCd = 0;
for (let i = 0; i < 601; i++) tickAI({ MOB_AI263 }, sim, m);
c.ok('calm decays anger', m.aiAnger === 0);
// calm long enough -> digs out, then despawns
const sim2 = makeMockSim();
const w = sim2.addMob(sim2.makeMob(155, 30, 65, 0));
h.defaults(w, sim2);
w.aiT = 1199; w.aiAnger = 0;
tickAI({ MOB_AI263 }, sim2, w);
c.ok('calm -> digging state', w.aiState === 3 && w.aiCd2 === 60);
let removed = false;
for (let i = 0; i < 60; i++) removed = tickAI({ MOB_AI263 }, sim2, w) || removed;
c.ok('dig out despawn removes warden', removed === true && !sim2.list.has(w.id) && sim2.events.removed.includes(w.id));
c.done();
