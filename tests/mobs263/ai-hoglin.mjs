// 26.3 AI + stats test: hoglin (138) — ram charge, warped-fungus/portal retreat, zombification.
import { MOB_AI263 } from '../../app/js/local/vanilla26/ai-hostile263.js';
import { makeMockSim, tickAI, mobStats, makeChecker } from './ai-harness.mjs';

const { ok, done } = makeChecker('ai-hoglin-138');
const st = mobStats(138);
ok('stats entry exists', !!st && st.name === 'hoglin');
ok('stats maxHealth 40', st && st.maxHealth === 40);
ok('stats attackDamage 6', st && st.attackDamage === 6);
ok('stats knockbackResistance 0.6', st && st.knockbackResistance === 0.6);
for (const k of ['movementSpeed', 'followRange', 'armor', 'width', 'height', 'eyeHeight']) {
  ok('stat ' + k + ' finite', st && typeof st[k] === 'number' && Number.isFinite(st[k]));
}
ok('xpDrop valid', st && st.xpDrop && st.xpDrop.max >= st.xpDrop.min);
const h = MOB_AI263[138];
ok('handler exists with goals', !!h && Array.isArray(h.goals) && h.goals.includes('charge') && h.goals.includes('retreat_hazard') && h.goals.includes('zombify'));

// charge in the Nether (dim -1: no zombification timer)
let sim = makeMockSim({ dim: -1 });
let m = sim.addMob(sim.makeMob(138, 6, 65, 0)); // dist 6
h.defaults(m, sim);
tickAI(MOB_AI263, sim, m);
ok('idle -> chase', m.aiState === 1);
for (let i = 0; i < 12; i++) tickAI(MOB_AI263, sim, m);
ok('chase -> charge_windup', m.aiState === 2, 'state=' + m.aiState);
for (let i = 0; i < 15; i++) tickAI(MOB_AI263, sim, m);
ok('windup -> charge', m.aiState === 3 && m.aiCd > 0, 'state=' + m.aiState + ' cd=' + m.aiCd);
m.x = 2; // within 3.2
const d0 = sim.events.damage.length;
tickAI(MOB_AI263, sim, m);
ok('charge hit damages 4', sim.events.damage.length === d0 + 1 && sim.events.damage[d0].amount === 4);
ok('charge hit knocks player', sim.events.sent.some((p) => p.name === 'entity_velocity'));
ok('charge -> chase', m.aiState === 1);

// retreat from warped fungus (block 1037 legacy row id)
let hazard = true;
sim = makeMockSim({ dim: -1, blockAt: (x, y, z) => (hazard && x === 6 && y === 64 && z === 0 ? (1037 << 4) : undefined) });
m = sim.addMob(sim.makeMob(138, 8, 65, 0));
h.defaults(m, sim);
tickAI(MOB_AI263, sim, m);
ok('warped fungus -> retreat state', m.aiState === 4 && m.aiVar === 1);
ok('retreat runs away from player (+x)', m.vx > 0.3, String(m.vx));
ok('retreat sound', sim.events.sounds.some((s) => s.action === 'retreat'));
hazard = false;
tickAI(MOB_AI263, sim, m);
ok('hazard gone -> chase again', m.aiState === 1 && m.aiVar === 0);

// nether portal block 90 also triggers retreat
sim = makeMockSim({ dim: -1, blockAt: (x, y, z) => (x === 7 && y === 64 && z === 0 ? (90 << 4) : undefined) });
m = sim.addMob(sim.makeMob(138, 8, 65, 0));
h.defaults(m, sim);
tickAI(MOB_AI263, sim, m);
ok('nether portal -> retreat', m.aiState === 4);

// overworld zombification into zoglin (157)
sim = makeMockSim({ dim: 0 });
m = sim.addMob(sim.makeMob(138, 8, 65, 0));
h.defaults(m, sim);
m.aiZombT = 299;
const ret = tickAI(MOB_AI263, sim, m);
ok('zombify tick returns true', ret === true);
ok('zoglin spawned', sim.events.spawns.length === 1 && sim.events.spawns[0].type === 157);
ok('hoglin removed', !sim.list.has(m.id));
done();
