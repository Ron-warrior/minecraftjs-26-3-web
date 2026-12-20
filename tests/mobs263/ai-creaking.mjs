// 26.3 AI + stats test: creaking (131) — creaking-heart puppet, close crush (Rust parity mob).
import { MOB_AI263 } from '../../app/js/local/vanilla26/ai-hostile263.js';
import { makeMockSim, tickAI, mobStats, makeChecker } from './ai-harness.mjs';

const { ok, done } = makeChecker('ai-creaking-131');
const st = mobStats(131);
ok('stats entry exists', !!st && st.name === 'creaking');
ok('stats maxHealth 20', st && st.maxHealth === 20);
ok('stats movementSpeed 0.4', st && st.movementSpeed === 0.4);
ok('stats attackDamage 3', st && st.attackDamage === 3);
ok('stats followRange 32', st && st.followRange === 32);
for (const k of ['armor', 'knockbackResistance', 'width', 'height', 'eyeHeight']) {
  ok('stat ' + k + ' finite', st && typeof st[k] === 'number' && Number.isFinite(st[k]));
}
ok('xpDrop valid', st && st.xpDrop && st.xpDrop.max >= st.xpDrop.min);
const h = MOB_AI263[131];
ok('handler exists with goals', !!h && Array.isArray(h.goals) && h.goals.includes('crush_attack') && h.goals.includes('heart_link'));

const sim = makeMockSim();
const m = sim.addMob(sim.makeMob(131, 2, 65, 0)); // dist 2 < 3.5
h.defaults(m, sim);
ok('defaults aiCd 0', m.aiCd === 0);
const ret = tickAI(MOB_AI263, sim, m);
ok('tick returns false (generic movement)', ret === false);
ok('crush deals 3', sim.events.damage.length === 1 && sim.events.damage[0].amount === 3 && sim.events.damage[0].cause === 'mob');
ok('crush sets cooldown 40', m.aiCd === 40);
ok('crush sound', sim.events.sounds.some((s) => s.action === 'attack'));
tickAI(MOB_AI263, sim, m);
ok('cooldown decrements, no double damage', m.aiCd === 39 && sim.events.damage.length === 1);
for (let i = 0; i < 39; i++) tickAI(MOB_AI263, sim, m);
ok('cooldown reaches 0', m.aiCd === 0);
tickAI(MOB_AI263, sim, m);
ok('second crush after cooldown', sim.events.damage.length === 2 && m.aiCd === 40);
// out of range: no crush
const sim2 = makeMockSim();
const m2 = sim2.addMob(sim2.makeMob(131, 6, 65, 0));
tickAI(MOB_AI263, sim2, m2);
ok('out of range no crush', sim2.events.damage.length === 0 && (m2.aiCd || 0) === 0);
done();
