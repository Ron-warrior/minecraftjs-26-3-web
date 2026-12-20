// 26.3 AI + stats test: parched (143) — desert skeleton archer.
import { MOB_AI263 } from '../../app/js/local/vanilla26/ai-hostile263.js';
import { makeMockSim, tickAI, mobStats, makeChecker } from './ai-harness.mjs';

const { ok, done } = makeChecker('ai-parched-143');
const st = mobStats(143);
ok('stats entry exists', !!st && st.name === 'parched');
ok('stats maxHealth 16', st && st.maxHealth === 16);
ok('stats attackDamage 2', st && st.attackDamage === 2);
ok('stats movementSpeed 0.25', st && st.movementSpeed === 0.25);
for (const k of ['followRange', 'armor', 'knockbackResistance', 'width', 'height', 'eyeHeight']) {
  ok('stat ' + k + ' finite', st && typeof st[k] === 'number' && Number.isFinite(st[k]));
}
ok('xpDrop valid', st && st.xpDrop && st.xpDrop.max >= st.xpDrop.min);
const h = MOB_AI263[143];
ok('handler exists with goals', !!h && Array.isArray(h.goals) && h.goals.includes('arrow_shot') && h.handlesRanged === true);

const sim = makeMockSim();
const m = sim.addMob(sim.makeMob(143, 8, 65, 0));
h.defaults(m, sim);
tickAI(MOB_AI263, sim, m);
ok('idle -> bow_aim', m.aiState === 1 && m.aiT === 1);
for (let i = 0; i < 19; i++) tickAI(MOB_AI263, sim, m);
ok('aim 20t fires arrow', sim.events.arrows.length === 1);
const a = sim.events.arrows[0] || {};
ok('arrow baseDamage 2', a.baseDamage === 2);
ok('parched arrow is plain (no poison)', a.poison === undefined);
ok('aim -> reload', m.aiState === 2 && m.aiCd >= 40);
tickAI(MOB_AI263, sim, m);
ok('reload decrements', m.aiState === 2 && m.aiCd < 60);
let guard = 0;
while (m.aiState !== 1 && guard++ < 120) tickAI(MOB_AI263, sim, m);
for (let i = 0; i < 20; i++) tickAI(MOB_AI263, sim, m);
ok('reload -> aim -> second arrow', m.aiState === 2 && sim.events.arrows.length === 2, String(sim.events.arrows.length));
// keeps distance when target closes in
sim.s.pos.x = m.x - 5;
m.aiState = 1; m.aiT = 0; m.vx = 0; m.vz = 0;
tickAI(MOB_AI263, sim, m);
ok('backs off from close target', m.vx > 0.05, String(m.vx));
sim.s.pos.x = 300;
tickAI(MOB_AI263, sim, m);
ok('out of range -> idle', m.aiState === 0);
done();
