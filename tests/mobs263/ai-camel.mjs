// camel (127): sit -> stand on threat -> dash; cactus eat; two riders.
import { MOB_AI263 } from '../../app/js/local/vanilla26/ai-passive263.js';
import { makeMockSim, tickAI, mobStats, makeChecker } from './ai-harness.mjs';
const { ok, done } = makeChecker('camel');
const st = mobStats(127);
ok('stats name', st && st.name === 'camel');
for (const k of ['maxHealth', 'movementSpeed', 'followRange', 'attackDamage', 'armor', 'knockbackResistance', 'width', 'height', 'eyeHeight']) ok('stat ' + k, st && typeof st[k] === 'number' && st[k] >= 0);
ok('stat xpDrop', st && st.xpDrop && st.xpDrop.max >= st.xpDrop.min);
const h = MOB_AI263[127];
ok('handler exists', !!h && h.name === 'camel');
ok('goals priority', h.goals[0] === 'dash_attack' && h.goals.includes('sit') && h.goals.includes('stand_up'));
const sim = makeMockSim();
const m = sim.addMob(sim.makeMob(127, 20, 65, 0));
h.defaults(m, sim);
ok('default standing', m.sitting === false && m.seat2 === null);
m.sitRequested = true;
tickAI({ MOB_AI263 }, sim, m);
ok('sits on request', m.sitting === true && m.aiState === 'sit', m.aiState);
const sitHold = tickAI({ MOB_AI263 }, sim, m);
ok('sitting holds still', sitHold === true && m.vx === 0 && m.vz === 0);
// threat makes it stand up before dashing
sim.s.pos.x = 25; sim.s.pos.z = 0;
tickAI({ MOB_AI263 }, sim, m);
ok('stands on threat', m.sitting === false && m.aiState === 'stand', m.aiState);
for (let i = 0; i < 20; i++) tickAI({ MOB_AI263 }, sim, m);
ok('stand finishes to idle', m.aiState === 'idle', m.aiState);
tickAI({ MOB_AI263 }, sim, m);
ok('dashes at foe', m.aiState === 'dash' && m.aiCd === 100 && m.vx > 0, JSON.stringify([m.aiState, m.aiCd, m.vx]));
for (let i = 0; i < 15; i++) tickAI({ MOB_AI263 }, sim, m);
ok('dash ends to idle', m.aiState === 'idle', m.aiState);
// two riders
ok('camel carries two riders', h.maxRiders === 2 && h.seatSecondRider(m, 77) === true && m.seat2 === 77 && m.passenger2 === 77 && m.sitting === false);
// cactus eating near block 81
const simC = makeMockSim({ blockAt: (x, y, z) => (y === 65 && Math.abs(x - 4) <= 1 ? 81 << 4 : undefined) });
const mc = simC.addMob(simC.makeMob(127, 4, 65, 0));
h.defaults(mc, simC);
tickAI({ MOB_AI263 }, simC, mc);
ok('eats nearby cactus', mc.aiState === 'eat_cactus' && mc.aiT === 40);
for (let i = 0; i < 40; i++) tickAI({ MOB_AI263 }, simC, mc);
ok('cactus meal ends', mc.aiState === 'idle', mc.aiState);
done();
