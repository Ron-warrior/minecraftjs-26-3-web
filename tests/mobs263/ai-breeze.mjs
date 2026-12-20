// 26.3 AI + stats test: breeze (126) — wind charge, wind-charge jump (Rust parity mob).
import { MOB_AI263 } from '../../app/js/local/vanilla26/ai-hostile263.js';
import { makeMockSim, tickAI, mobStats, makeChecker } from './ai-harness.mjs';

const { ok, done } = makeChecker('ai-breeze-126');
const st = mobStats(126);
ok('stats entry exists', !!st && st.name === 'breeze');
ok('stats maxHealth 30', st && st.maxHealth === 30);
ok('stats movementSpeed 0.63', st && st.movementSpeed === 0.63);
ok('stats followRange 24', st && st.followRange === 24);
ok('stats attackDamage 3', st && st.attackDamage === 3);
for (const k of ['armor', 'knockbackResistance', 'width', 'height', 'eyeHeight']) {
  ok('stat ' + k + ' finite', st && typeof st[k] === 'number' && Number.isFinite(st[k]));
}
ok('xpDrop valid', st && st.xpDrop && st.xpDrop.max >= st.xpDrop.min);
const h = MOB_AI263[126];
ok('handler exists with goals', !!h && Array.isArray(h.goals) && h.goals.includes('wind_charge') && h.goals.includes('wind_charge_jump'));

const sim = makeMockSim();
const m = sim.addMob(sim.makeMob(126, 5, 65, 0)); // dist 5
h.defaults(m, sim);
ok('defaults', m.aiCd === 0 && m.leapCd === 0);
const ret = tickAI(MOB_AI263, sim, m);
ok('tick returns false (generic movement)', ret === false);
ok('wind charge shot', sim.events.arrows.length === 1);
const a = sim.events.arrows[0] || {};
ok('wind charge params', a.speed === 0.8 && a.inaccuracy === 3 && a.baseDamage === 1 && a.fromPlayer === false && a.owner === m.id);
ok('wind charge cooldown 60', m.aiCd === 60);
ok('wind-charge jump sets leapCd 80', m.leapCd === 80);
ok('jump pushes up', m.vy === 0.6);
ok('jump pushes away from player (+x)', m.vx > 0.39 && m.vx < 0.41, String(m.vx));
tickAI(MOB_AI263, sim, m);
ok('cooldown ticks down, no second shot', sim.events.arrows.length === 1 && m.aiCd === 59);
for (let i = 0; i < 60; i++) tickAI(MOB_AI263, sim, m);
ok('fires again after cooldown', sim.events.arrows.length === 2, String(sim.events.arrows.length));

// jump conditions
const sim2 = makeMockSim();
const m2 = sim2.addMob(sim2.makeMob(126, 5, 65, 0));
h.defaults(m2, sim2);
m2.onGround = false;
tickAI(MOB_AI263, sim2, m2);
ok('airborne breeze does not jump', (m2.leapCd || 0) === 0 && m2.vy === 0);
m2.onGround = true; m2.leapCd = 10;
tickAI(MOB_AI263, sim2, m2);
ok('leap cooldown blocks jump', m2.vy === 0 && m2.leapCd === 10);
// far out of range: no shot, no jump
sim2.s.pos.x = 100;
const arrowsBefore = sim2.events.arrows.length;
tickAI(MOB_AI263, sim2, m2);
ok('out of range no shot', sim2.events.arrows.length === arrowsBefore);
done();
