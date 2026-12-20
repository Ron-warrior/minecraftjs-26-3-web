// 26.3 AI + stats test: elder guardian (132) — beam cycle states and spiky reaction.
import { MOB_AI263 } from '../../app/js/local/vanilla26/ai-hostile263.js';
import { makeMockSim, tickAI, mobStats, makeChecker } from './ai-harness.mjs';

const { ok, done } = makeChecker('ai-elder_guardian-132');
const st = mobStats(132);
ok('stats entry exists', !!st && st.name === 'elder_guardian');
ok('stats maxHealth 80', st && st.maxHealth === 80);
ok('stats attackDamage 8', st && st.attackDamage === 8);
ok('stats movementSpeed 0.3', st && st.movementSpeed === 0.3);
for (const k of ['followRange', 'armor', 'knockbackResistance', 'width', 'height', 'eyeHeight']) {
  ok('stat ' + k + ' finite', st && typeof st[k] === 'number' && Number.isFinite(st[k]));
}
ok('xpDrop valid', st && st.xpDrop && st.xpDrop.min === 10 && st.xpDrop.max === 10);
const h = MOB_AI263[132];
ok('handler exists with goals', !!h && Array.isArray(h.goals) && h.goals.includes('beam_charge') && h.goals.includes('spiky_retreat'));

const sim = makeMockSim();
const m = sim.addMob(sim.makeMob(132, 8, 65, 0)); // dist 8
h.defaults(m, sim);
tickAI(MOB_AI263, sim, m);
ok('idle -> track_target', m.aiState === 1 && m.aiT === 1);
for (let i = 0; i < 19; i++) tickAI(MOB_AI263, sim, m);
ok('track -> beam_charge', m.aiState === 2 && m.aiT === 0);
for (let i = 0; i < 60; i++) tickAI(MOB_AI263, sim, m);
ok('beam cycle restarts', m.aiState === 1);
ok('module does not duplicate guardianTick damage', sim.events.damage.length === 0);
// close range triggers spiky retreat
m.x = 2; m.aiCd = 0;
tickAI(MOB_AI263, sim, m);
ok('close target -> spiky_retreat', m.aiState === 3 && m.aiCd === 60);
for (let i = 0; i < 20; i++) tickAI(MOB_AI263, sim, m);
ok('spiky -> cooldown state', m.aiState === 4);
for (let i = 0; i < 40; i++) tickAI(MOB_AI263, sim, m);
ok('cooldown -> idle', m.aiState === 0);
sim.s.pos.x = 200;
tickAI(MOB_AI263, sim, m);
ok('out of range stays idle', m.aiState === 0);
// hurt reaction
const sim2 = makeMockSim();
const m2 = sim2.addMob(sim2.makeMob(132, 8, 65, 0));
h.defaults(m2, sim2);
tickAI(MOB_AI263, sim2, m2);
h.onHurt(sim2, m2, 4, 'player');
ok('hurt -> spiky state', m2.aiState === 3);
for (let i = 0; i < 20; i++) tickAI(MOB_AI263, sim2, m2);
ok('spiky expires', m2.aiState === 4);
done();
