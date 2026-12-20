// 26.3 AI + stats test: bogged (125) — poison-tipped swamp archer.
import { MOB_AI263 } from '../../app/js/local/vanilla26/ai-hostile263.js';
import { makeMockSim, tickAI, mobStats, makeChecker } from './ai-harness.mjs';

const { ok, done } = makeChecker('ai-bogged-125');
const st = mobStats(125);
ok('stats entry exists', !!st && st.name === 'bogged');
ok('stats maxHealth 16', st && st.maxHealth === 16);
ok('stats attackDamage 2', st && st.attackDamage === 2);
for (const k of ['movementSpeed', 'followRange', 'armor', 'knockbackResistance', 'width', 'height', 'eyeHeight']) {
  ok('stat ' + k + ' finite', st && typeof st[k] === 'number' && Number.isFinite(st[k]));
}
ok('xpDrop valid', st && st.xpDrop && st.xpDrop.max >= st.xpDrop.min && st.xpDrop.min >= 0);
const h = MOB_AI263[125];
ok('handler exists with goals', !!h && Array.isArray(h.goals) && h.goals.includes('bow_aim') && h.handlesRanged === true);

const sim = makeMockSim();
const m = sim.addMob(sim.makeMob(125, 8, 65, 0)); // player at 0, dist 8
h.defaults(m, sim);
ok('defaults set idle', m.aiState === 0 && m.aiT === 0 && m.aiCd === 0);
tickAI(MOB_AI263, sim, m);
ok('idle -> bow_aim', m.aiState === 1 && m.aiT === 1);
for (let i = 0; i < 19; i++) tickAI(MOB_AI263, sim, m);
ok('aim 20t fires poison arrow', sim.events.arrows.length === 1, JSON.stringify(sim.events.arrows));
const arrow = sim.events.arrows[0] || {};
ok('arrow baseDamage 2', arrow.baseDamage === 2);
ok('arrow carries poison 200', arrow.poison === 200);
ok('arrow from mob not player', arrow.fromPlayer === false && arrow.owner === m.id);
ok('aim -> reload state', m.aiState === 2 && m.aiCd >= 40);
ok('shoot sound', sim.events.sounds.some((s) => s.action === 'shoot'));
tickAI(MOB_AI263, sim, m);
ok('reload decrements cooldown', m.aiCd < 60 && m.aiState === 2);
let guard = 0;
while (m.aiState !== 1 && guard++ < 120) tickAI(MOB_AI263, sim, m);
ok('reload -> aim again', m.aiState === 1);
for (let i = 0; i < 20; i++) tickAI(MOB_AI263, sim, m);
ok('second arrow fired after reload', sim.events.arrows.length === 2, String(sim.events.arrows.length));
sim.s.pos.x = 100;
tickAI(MOB_AI263, sim, m);
ok('out of range -> idle', m.aiState === 0);
done();
