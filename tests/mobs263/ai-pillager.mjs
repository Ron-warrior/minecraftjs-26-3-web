// 26.3 AI + stats test: pillager (146) — crossbow load, shot, reload.
import { MOB_AI263 } from '../../app/js/local/vanilla26/ai-hostile263.js';
import { makeMockSim, tickAI, mobStats, makeChecker } from './ai-harness.mjs';

const { ok, done } = makeChecker('ai-pillager-146');
const st = mobStats(146);
ok('stats entry exists', !!st && st.name === 'pillager');
ok('stats maxHealth 24', st && st.maxHealth === 24);
ok('stats attackDamage 5', st && st.attackDamage === 5);
ok('stats followRange 32', st && st.followRange === 32);
for (const k of ['movementSpeed', 'armor', 'knockbackResistance', 'width', 'height', 'eyeHeight']) {
  ok('stat ' + k + ' finite', st && typeof st[k] === 'number' && Number.isFinite(st[k]));
}
ok('xpDrop valid', st && st.xpDrop && st.xpDrop.max >= st.xpDrop.min);
const h = MOB_AI263[146];
ok('handler exists with goals', !!h && Array.isArray(h.goals) && h.goals.includes('crossbow_load') && h.handlesRanged === true);

const sim = makeMockSim();
const m = sim.addMob(sim.makeMob(146, 8, 65, 0));
h.defaults(m, sim);
tickAI(MOB_AI263, sim, m);
ok('idle -> crossbow_load', m.aiState === 1 && m.aiT === 1);
for (let i = 0; i < 24; i++) tickAI(MOB_AI263, sim, m);
ok('load 25t fires bolt', sim.events.arrows.length === 1 && sim.events.arrows[0].baseDamage === 4);
ok('crossbow sound', sim.events.sounds.some((s) => s.opts && s.opts.event === 'item.crossbow.shoot'));
ok('load -> reload', m.aiState === 2 && m.aiCd === 40);
for (let i = 0; i < 40; i++) tickAI(MOB_AI263, sim, m);
ok('reload 40t -> load', m.aiState === 1);
for (let i = 0; i < 25; i++) tickAI(MOB_AI263, sim, m);
ok('second bolt fired', sim.events.arrows.length === 2, String(sim.events.arrows.length));
// keeps distance from close targets
const sim2 = makeMockSim();
const m2 = sim2.addMob(sim2.makeMob(146, 5, 65, 0));
h.defaults(m2, sim2);
tickAI(MOB_AI263, sim2, m2);
tickAI(MOB_AI263, sim2, m2);
ok('backs off under 7 blocks', m2.vx > 0.05, String(m2.vx));
sim2.s.pos.x = 300;
tickAI(MOB_AI263, sim2, m2);
ok('out of range -> idle', m2.aiState === 0);
done();
