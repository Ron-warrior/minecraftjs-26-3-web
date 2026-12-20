// 26.3 AI + stats test: piglin (144) — gold-armor neutrality, bartering, zombification.
import { MOB_AI263 } from '../../app/js/local/vanilla26/ai-hostile263.js';
import { makeMockSim, tickAI, mobStats, makeChecker } from './ai-harness.mjs';

const { ok, done } = makeChecker('ai-piglin-144');
const st = mobStats(144);
ok('stats entry exists', !!st && st.name === 'piglin');
ok('stats maxHealth 16', st && st.maxHealth === 16);
ok('stats movementSpeed 0.35', st && st.movementSpeed === 0.35);
ok('stats attackDamage 5', st && st.attackDamage === 5);
for (const k of ['followRange', 'armor', 'knockbackResistance', 'width', 'height', 'eyeHeight']) {
  ok('stat ' + k + ' finite', st && typeof st[k] === 'number' && Number.isFinite(st[k]));
}
ok('xpDrop valid', st && st.xpDrop && st.xpDrop.max >= st.xpDrop.min);
const h = MOB_AI263[144];
ok('handler exists with goals', !!h && Array.isArray(h.goals) && h.goals.includes('barter_gold') && h.goals.includes('zombify'));

// neutral while the player wears gold armor -> bartering
let sim = makeMockSim();
sim.s.sinv = { armor: [{ id: 315 }] }; // golden chestplate
let m = sim.addMob(sim.makeMob(144, 8, 65, 0));
h.defaults(m, sim);
tickAI(MOB_AI263, sim, m);
ok('gold armor -> barter state', m.aiState === 3);
ok('admiring item sound', sim.events.sounds.some((s) => s.action === 'admiring_item'));
for (let i = 0; i < 60; i++) tickAI(MOB_AI263, sim, m);
ok('barter 60t yields a drop', sim.events.drops.length === 1 && sim.events.drops[0] && sim.events.drops[0].stack.count >= 1);
ok('drop is from real barter pool', !!sim.events.drops[0] && [368, 287, 385, 406, 49, 3185, 348, 378, 439, 2433, 334, 13].includes(sim.events.drops[0].stack.id));
ok('barter -> idle with 200t cooldown', m.aiState === 0 && m.aiCd === 200);
ok('celebrate sound', sim.events.sounds.some((s) => s.action === 'celebrate'));

// no gold armor -> hostile alert and crossbow attack
sim = makeMockSim();
m = sim.addMob(sim.makeMob(144, 8, 65, 0));
h.defaults(m, sim);
tickAI(MOB_AI263, sim, m);
ok('no gold armor -> alert', m.aiState === 1);
for (let i = 0; i < 10; i++) tickAI(MOB_AI263, sim, m);
ok('alert -> attack', m.aiState === 2, 'state=' + m.aiState);
for (let i = 0; i < 4; i++) tickAI(MOB_AI263, sim, m);
ok('attack fires crossbow bolt', sim.events.arrows.length >= 1 && sim.events.arrows[0].baseDamage === 4);
ok('attack cooldown set', m.aiCd > 0 && m.aiCd <= 30);
const shots0 = sim.events.arrows.length;
for (let i = 0; i < 35; i++) tickAI(MOB_AI263, sim, m);
ok('second bolt after cooldown', sim.events.arrows.length > shots0, String(sim.events.arrows.length));

// hurt while neutral provokes a fight
sim = makeMockSim();
sim.s.sinv = { armor: [{ id: 314 }] };
m = sim.addMob(sim.makeMob(144, 8, 65, 0));
h.defaults(m, sim);
tickAI(MOB_AI263, sim, m);
ok('neutral barter starts', m.aiState === 3);
h.onHurt(sim, m, 2, 'player');
ok('hurt breaks neutrality', m.aiVar === 1 && m.aiState === 2);
tickAI(MOB_AI263, sim, m);
ok('provoked piglin attacks despite gold', m.aiState === 2);

// overworld zombification into zombified piglin legacy type 57
sim = makeMockSim({ dim: 0 });
m = sim.addMob(sim.makeMob(144, 8, 65, 0));
h.defaults(m, sim);
m.aiZombT = 299;
const ret = tickAI(MOB_AI263, sim, m);
ok('zombify tick returns true', ret === true);
ok('zombified piglin spawned', sim.events.spawns.length === 1 && sim.events.spawns[0].type === 57);
ok('piglin removed', !sim.list.has(m.id));
// nether piglins do not zombify
sim = makeMockSim({ dim: -1 });
m = sim.addMob(sim.makeMob(144, 8, 65, 0));
h.defaults(m, sim);
m.aiZombT = 299;
tickAI(MOB_AI263, sim, m);
ok('nether piglin timer resets', m.aiZombT === 0 && sim.events.spawns.length === 0);
done();
