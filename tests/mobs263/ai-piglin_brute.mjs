// 26.3 AI + stats test: piglin brute (145) — relentless golden-axe burst attacker.
import { MOB_AI263 } from '../../app/js/local/vanilla26/ai-hostile263.js';
import { makeMockSim, tickAI, mobStats, makeChecker } from './ai-harness.mjs';

const { ok, done } = makeChecker('ai-piglin_brute-145');
const st = mobStats(145);
ok('stats entry exists', !!st && st.name === 'piglin_brute');
ok('stats maxHealth 50', st && st.maxHealth === 50);
ok('stats attackDamage 7', st && st.attackDamage === 7);
ok('stats followRange 12', st && st.followRange === 12);
for (const k of ['movementSpeed', 'armor', 'knockbackResistance', 'width', 'height', 'eyeHeight']) {
  ok('stat ' + k + ' finite', st && typeof st[k] === 'number' && Number.isFinite(st[k]));
}
ok('xpDrop valid', st && st.xpDrop && st.xpDrop.max >= st.xpDrop.min);
const h = MOB_AI263[145];
ok('handler exists with goals', !!h && Array.isArray(h.goals) && h.goals.includes('axe_windup') && h.goals.includes('axe_strike'));

const sim = makeMockSim();
const m = sim.addMob(sim.makeMob(145, 3, 65, 0)); // dist 3 < 4
h.defaults(m, sim);
tickAI(MOB_AI263, sim, m);
ok('idle -> chase -> axe_windup when in reach', m.aiState === 2, 'state=' + m.aiState);
for (let i = 0; i < 9; i++) tickAI(MOB_AI263, sim, m);
ok('windup still charging', m.aiState === 2 && sim.events.damage.length === 0);
tickAI(MOB_AI263, sim, m);
ok('10t windup -> axe strike damage 7', m.aiState === 3 && sim.events.damage.length === 1 && sim.events.damage[0].amount === 7);
ok('strike knocks player back', sim.events.sent.some((p) => p.name === 'entity_velocity' && p.entityId === 1));
ok('strike cooldown 30', m.aiCd === 30);
for (let i = 0; i < 10; i++) tickAI(MOB_AI263, sim, m);
ok('cooldown state -> chase', m.aiState === 1);
// hurt provokes from idle
const sim2 = makeMockSim();
const m2 = sim2.addMob(sim2.makeMob(145, 20, 65, 0));
h.defaults(m2, sim2);
tickAI(MOB_AI263, sim2, m2);
ok('far target -> idle', m2.aiState === 0);
h.onHurt(sim2, m2, 3, 'player');
ok('hurt -> chase', m2.aiState === 1);
// no bartering: drops stay empty even when neutral-looking
const sim3 = makeMockSim();
sim3.s.sinv = { armor: [{ id: 315 }] };
const m3 = sim3.addMob(sim3.makeMob(145, 8, 65, 0));
h.defaults(m3, sim3);
for (let i = 0; i < 100; i++) tickAI(MOB_AI263, sim3, m3);
ok('brute never barters', sim3.events.drops.length === 0 && m3.aiState !== 3);
done();
