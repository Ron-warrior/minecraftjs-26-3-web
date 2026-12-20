// 26.3 AI + stats test: camel husk (128) — undead camel dash attacker.
import { MOB_AI263 } from '../../app/js/local/vanilla26/ai-hostile263.js';
import { makeMockSim, tickAI, mobStats, makeChecker } from './ai-harness.mjs';

const { ok, done } = makeChecker('ai-camel_husk-128');
const st = mobStats(128);
ok('stats entry exists', !!st && st.name === 'camel_husk');
ok('stats maxHealth 32', st && st.maxHealth === 32);
ok('stats attackDamage 3', st && st.attackDamage === 3);
for (const k of ['movementSpeed', 'followRange', 'armor', 'knockbackResistance', 'width', 'height', 'eyeHeight']) {
  ok('stat ' + k + ' finite', st && typeof st[k] === 'number' && Number.isFinite(st[k]));
}
ok('xpDrop valid', st && st.xpDrop && st.xpDrop.max >= st.xpDrop.min);
const h = MOB_AI263[128];
ok('handler exists with goals', !!h && Array.isArray(h.goals) && h.goals.includes('dash_windup') && h.goals.includes('dash'));

const sim = makeMockSim();
const m = sim.addMob(sim.makeMob(128, 6, 65, 0)); // dist 6
h.defaults(m, sim);
ok('defaults idle', m.aiState === 0 && m.aiT === 0 && m.aiCd === 0);
tickAI(MOB_AI263, sim, m);
ok('idle -> chase', m.aiState === 1);
let guard = 0;
while (m.aiState !== 2 && guard++ < 40) tickAI(MOB_AI263, sim, m);
ok('chase -> dash_windup', m.aiState === 2, 'state=' + m.aiState);
ok('windup sound', sim.events.sounds.some((s) => s.action === 'ambient'));
for (let i = 0; i < 15; i++) tickAI(MOB_AI263, sim, m);
ok('windup -> dash', m.aiState === 3, 'state=' + m.aiState);
ok('dash bursts toward player (-x)', m.vx < -0.5 && m.vz === 0, String(m.vx));
ok('dash cooldown 60', m.aiCd === 60);
m.x = 2; // now within 3 of player
const dmgBefore = sim.events.damage.length;
tickAI(MOB_AI263, sim, m);
ok('dash hit damages 3', sim.events.damage.length === dmgBefore + 1 && sim.events.damage[dmgBefore].amount === 3);
ok('dash hit knocks player', sim.events.sent.some((p) => p.name === 'entity_velocity' && p.entityId === 1));
ok('dash -> recover', m.aiState === 4 && m.aiCd2 === 40);
for (let i = 0; i < 40; i++) tickAI(MOB_AI263, sim, m);
ok('recover -> chase', m.aiState === 1, 'state=' + m.aiState);
sim.s.pos.x = 200;
tickAI(MOB_AI263, sim, m);
ok('far player -> idle', m.aiState === 0);
done();
