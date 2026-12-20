// cat (129): sit/sleep, beg, stalk/pounce prey, untamed flee.
import { MOB_AI263 } from '../../app/js/local/vanilla26/ai-passive263.js';
import { makeMockSim, tickAI, mobStats, makeChecker } from './ai-harness.mjs';
const { ok, done } = makeChecker('cat');
const st = mobStats(129);
ok('stats name', st && st.name === 'cat');
for (const k of ['maxHealth', 'movementSpeed', 'followRange', 'attackDamage', 'armor', 'knockbackResistance', 'width', 'height', 'eyeHeight']) ok('stat ' + k, st && typeof st[k] === 'number' && st[k] >= 0);
ok('stat xpDrop', st && st.xpDrop && st.xpDrop.max >= st.xpDrop.min);
const h = MOB_AI263[129];
ok('handler exists', !!h && h.name === 'cat');
ok('goals priority', h.goals.includes('pounce') && h.goals.includes('sleep_when_sitting') && h.goals.includes('flee'));
const sim = makeMockSim({ time: 6000 });
const m = sim.addMob(sim.makeMob(129, 20, 65, 0));
h.defaults(m, sim);
m.sitRequested = true;
tickAI({ MOB_AI263 }, sim, m);
ok('sits in day', m.sitting === true && m.aiState === 'sit', m.aiState);
sim.s.time = 18000;
tickAI({ MOB_AI263 }, sim, m);
ok('sleeps when sitting at night', m.aiState === 'sleep', m.aiState);
m.sitRequested = false; m.sitting = false; m.aiState = 'idle';
// beg near a player holding fish
sim.s.time = 6000; sim.s.pos.x = 23; sim.s.fishHeld = true;
tickAI({ MOB_AI263 }, sim, m);
ok('begs for fish', m.aiState === 'beg' && m.aiT === 40, m.aiState);
sim.s.fishHeld = false; m.aiT = 0; m.aiState = 'idle'; sim.s.pos.x = 0;
// stalk + pounce rabbit
const rabbit = sim.addMob(sim.makeMob(101, 21.5, 65, 0));
rabbit.type = 101;
tickAI({ MOB_AI263 }, sim, m);
ok('pounces on prey', m.aiState === 'pounce' && sim.events.damage.some((d) => d.mobId === rabbit.id && d.amount === 3), m.aiState);
sim.list.delete(rabbit.id); m.aiT = 0; m.aiCd = 0; m.aiState = 'idle';
// untamed flee from sprinting player
sim.s.sprinting = true; sim.s.pos.x = 23;
tickAI({ MOB_AI263 }, sim, m);
ok('untamed flees sprinting player', m.aiState === 'flee' && m.vx < 0, JSON.stringify([m.aiState, m.vx]));
sim.s.sprinting = false;
done();
