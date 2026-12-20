// fox (133): sleep in day -> wake at night; stalk/pounce prey; flee; carries item.
import { MOB_AI263 } from '../../app/js/local/vanilla26/ai-passive263.js';
import { makeMockSim, tickAI, mobStats, makeChecker } from './ai-harness.mjs';
const { ok, done } = makeChecker('fox');
const st = mobStats(133);
ok('stats name', st && st.name === 'fox');
for (const k of ['maxHealth', 'movementSpeed', 'followRange', 'attackDamage', 'armor', 'knockbackResistance', 'width', 'height', 'eyeHeight']) ok('stat ' + k, st && typeof st[k] === 'number' && st[k] >= 0);
ok('stat xpDrop', st && st.xpDrop && st.xpDrop.max >= st.xpDrop.min);
const h = MOB_AI263[133];
ok('handler exists', !!h && h.name === 'fox');
ok('goals priority', h.goals.includes('sleep_in_day') && h.goals.includes('pounce') && h.goals.includes('flee'));
const sim = makeMockSim({ time: 6000 });
const m = sim.addMob(sim.makeMob(133, 20, 65, 0));
h.defaults(m, sim);
tickAI({ MOB_AI263 }, sim, m);
ok('sleeps in daylight', m.aiState === 'sleep' && m.foxSleeping === true, m.aiState);
const held = tickAI({ MOB_AI263 }, sim, m);
ok('sleep holds still', held === true && m.vx === 0 && m.vz === 0);
sim.s.time = 18000;
tickAI({ MOB_AI263 }, sim, m);
ok('wakes at night', m.aiState === 'wake' && m.foxSleeping === false, m.aiState);
for (let i = 0; i < 20; i++) tickAI({ MOB_AI263 }, sim, m);
ok('wake ends idle', m.aiState === 'idle', m.aiState);
// prey at night
const chick = sim.addMob(sim.makeMob(93, 21.5, 65, 0));
chick.type = 93;
tickAI({ MOB_AI263 }, sim, m);
ok('pounces on prey at night', m.aiState === 'pounce' && sim.events.damage.some((d) => d.mobId === chick.id), m.aiState);
sim.list.delete(chick.id); m.aiT = 0; m.aiCd = 0; m.aiState = 'idle';
// carry a ground item at night
sim.addMob({ id: 9201, kind: 'item', itemId: 6319, x: 20.4, y: 65, z: 0 });
tickAI({ MOB_AI263 }, sim, m);
ok('picks up item to carry', m.mouthItem === 6319 && m.aiState === 'eat', JSON.stringify([m.aiState, m.mouthItem]));
m.aiT = 0; m.aiState = 'idle'; m.aiCd = 0;
// flee from wolf
const wolf = sim.addMob(sim.makeMob(95, 23, 65, 0));
wolf.type = 95;
tickAI({ MOB_AI263 }, sim, m);
ok('flees from wolf', m.aiState === 'flee' && m.vx < 0, JSON.stringify([m.aiState, m.vx]));
done();
