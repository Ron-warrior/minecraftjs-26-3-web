// 26.3 AI + stats test: ravager (147) — roar shockwave, charge, stomp stun.
import { MOB_AI263 } from '../../app/js/local/vanilla26/ai-hostile263.js';
import { makeMockSim, tickAI, mobStats, makeChecker } from './ai-harness.mjs';

const { ok, done } = makeChecker('ai-ravager-147');
const st = mobStats(147);
ok('stats entry exists', !!st && st.name === 'ravager');
ok('stats maxHealth 100', st && st.maxHealth === 100);
ok('stats attackDamage 12', st && st.attackDamage === 12);
ok('stats knockbackResistance 0.75', st && st.knockbackResistance === 0.75);
for (const k of ['movementSpeed', 'followRange', 'armor', 'width', 'height', 'eyeHeight']) {
  ok('stat ' + k + ' finite', st && typeof st[k] === 'number' && Number.isFinite(st[k]));
}
ok('xpDrop valid', st && st.xpDrop && st.xpDrop.max >= st.xpDrop.min);
const h = MOB_AI263[147];
ok('handler exists with goals', !!h && Array.isArray(h.goals) && h.goals.includes('roar_shockwave') && h.goals.includes('charge') && h.goals.includes('stun'));

// close range -> roar shockwave
let sim = makeMockSim();
let m = sim.addMob(sim.makeMob(147, 8, 65, 0)); // dist 8 < 10
h.defaults(m, sim);
tickAI(MOB_AI263, sim, m);
ok('idle -> roar_windup', m.aiState === 2, 'state=' + m.aiState);
for (let i = 0; i < 19; i++) tickAI(MOB_AI263, sim, m);
ok('roar windup still charging', m.aiState === 2 && sim.events.damage.length === 0);
tickAI(MOB_AI263, sim, m);
ok('20t windup -> roar damage 6', m.aiState === 3 && sim.events.damage.length === 1 && sim.events.damage[0].amount === 6);
ok('roar knocks player away', sim.events.sent.some((p) => p.name === 'entity_velocity' && p.velocity.y === 3200 && p.velocity.x > 0));
ok('roar cooldown 80', m.aiCd === 80);
for (let i = 0; i < 10; i++) tickAI(MOB_AI263, sim, m);
ok('roar -> chase', m.aiState === 1);
// close target with cooldown active does not re-roar
tickAI(MOB_AI263, sim, m);
ok('roar blocked by cooldown', m.aiState === 1 && sim.events.damage.length === 1);

// mid range (10..16) -> charge, then stomp stun
sim = makeMockSim();
m = sim.addMob(sim.makeMob(147, 12, 65, 0));
h.defaults(m, sim);
tickAI(MOB_AI263, sim, m);
ok('12 blocks -> charge state', m.aiState === 4, 'state=' + m.aiState);
tickAI(MOB_AI263, sim, m);
ok('charge accelerates toward player', m.vx < 0);
m.x = 2; // within 2.5
tickAI(MOB_AI263, sim, m);
ok('charge hit -> stunned', m.aiState === 5);
for (let i = 0; i < 60; i++) tickAI(MOB_AI263, sim, m);
ok('stun 60t -> idle', m.aiState === 0, 'state=' + m.aiState);
// charge times out with no hit
sim = makeMockSim();
m = sim.addMob(sim.makeMob(147, 12, 65, 0));
h.defaults(m, sim);
tickAI(MOB_AI263, sim, m);
for (let i = 0; i < 30; i++) tickAI(MOB_AI263, sim, m);
ok('charge timeout returns to chase', m.aiState === 1 || m.aiState === 4, 'state=' + m.aiState);
// out of range -> idle
sim = makeMockSim();
m = sim.addMob(sim.makeMob(147, 25, 65, 0));
h.defaults(m, sim);
tickAI(MOB_AI263, sim, m);
ok('out of range -> idle', m.aiState === 0);
done();
