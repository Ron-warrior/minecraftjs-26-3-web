// copper_golem (130): pickup copper -> deliver/cooldown; press button; night statue; lightning deoxidizes.
import { MOB_AI263 } from '../../app/js/local/vanilla26/ai-passive263.js';
import { makeMockSim, tickAI, mobStats, makeChecker } from './ai-harness.mjs';
const { ok, done } = makeChecker('copper_golem');
const st = mobStats(130);
ok('stats name', st && st.name === 'copper_golem');
for (const k of ['maxHealth', 'movementSpeed', 'followRange', 'attackDamage', 'armor', 'knockbackResistance', 'width', 'height', 'eyeHeight']) ok('stat ' + k, st && typeof st[k] === 'number' && st[k] >= 0);
ok('stat xpDrop', st && st.xpDrop && st.xpDrop.max >= st.xpDrop.min);
const h = MOB_AI263[130];
ok('handler exists', !!h && h.name === 'copper_golem');
ok('goals priority', h.goals.includes('pick_up_item') && h.goals.includes('deliver_item') && h.goals.includes('rest_statue'));
const sim = makeMockSim({ tickN: 100 });
const m = sim.addMob(sim.makeMob(130, 4, 65, 0));
h.defaults(m, sim);
ok('default idle', m.aiState === 'idle' && m.oxidized === 0 && m.statue === false);
sim.addMob({ id: 9101, kind: 'item', itemId: 6048, x: 4.4, y: 65, z: 0 });
tickAI({ MOB_AI263 }, sim, m);
ok('picks up copper item', m.aiState === 'deliver' && m.carriedItem === 6048, JSON.stringify([m.aiState, m.carriedItem]));
sim.s.pos.x = 6;
tickAI({ MOB_AI263 }, sim, m);
ok('delivers home and cools down', m.aiState === 'cooldown' && m.carriedItem === 0 && m.aiCd === 40, JSON.stringify([m.aiState, m.aiCd]));
for (let i = 0; i < 40; i++) tickAI({ MOB_AI263 }, sim, m);
ok('cooldown ends idle', m.aiState === 'idle', m.aiState);
// oxidation + lightning reset
m.oxidized = 2; sim.s.tickN = 1200;
tickAI({ MOB_AI263 }, sim, m);
ok('oxidizes over time', m.oxidized === 3, String(m.oxidized));
ok('lightning deoxidizes', h.onLightning(m) === 0 && m.oxidized === 0);
// press copper button
const simB = makeMockSim();
const mb = simB.addMob(simB.makeMob(130, 4, 65, 0));
h.defaults(mb, simB);
simB.s.copperButtonNear = { x: 4.8, z: 0 };
tickAI({ MOB_AI263 }, simB, mb);
ok('presses copper button', mb.aiState === 'press' && mb.aiCd === 60, JSON.stringify([mb.aiState, mb.aiCd]));
for (let i = 0; i < 15; i++) tickAI({ MOB_AI263 }, simB, mb);
ok('press cooldown idles', mb.aiState === 'idle', mb.aiState);
// night statue rest
tickAI({ MOB_AI263 }, simB, mb, { night: true });
ok('rests as statue at night', mb.aiState === 'rest' && mb.statue === true);
const held = tickAI({ MOB_AI263 }, simB, mb, { night: true });
ok('statue holds still', held === true && mb.vx === 0 && mb.vz === 0);
tickAI({ MOB_AI263 }, simB, mb, { night: false });
ok('wakes in day', mb.statue === false && mb.aiState === 'idle', mb.aiState);
done();
