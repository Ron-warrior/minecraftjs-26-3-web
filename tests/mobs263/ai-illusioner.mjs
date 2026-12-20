// 26.3 AI + stats test: illusioner (139) — bow, blindness spell, mirror images.
import { MOB_AI263 } from '../../app/js/local/vanilla26/ai-hostile263.js';
import { makeMockSim, tickAI, mobStats, makeChecker } from './ai-harness.mjs';

const { ok, done } = makeChecker('ai-illusioner-139');
const st = mobStats(139);
ok('stats entry exists', !!st && st.name === 'illusioner');
ok('stats maxHealth 32', st && st.maxHealth === 32);
ok('stats movementSpeed 0.5', st && st.movementSpeed === 0.5);
ok('stats followRange 18', st && st.followRange === 18);
for (const k of ['attackDamage', 'armor', 'knockbackResistance', 'width', 'height', 'eyeHeight']) {
  ok('stat ' + k + ' finite', st && typeof st[k] === 'number' && Number.isFinite(st[k]));
}
ok('xpDrop valid', st && st.xpDrop && st.xpDrop.max >= st.xpDrop.min);
const h = MOB_AI263[139];
ok('handler exists with goals', !!h && Array.isArray(h.goals) && h.goals.includes('blindness_cast') && h.goals.includes('mirror_images') && h.handlesRanged === true);

const sim = makeMockSim();
const m = sim.addMob(sim.makeMob(139, 8, 65, 0)); // dist 8
h.defaults(m, sim);
tickAI(MOB_AI263, sim, m);
ok('idle -> bow_aim', m.aiState === 1 && m.aiT === 1);
for (let i = 0; i < 29; i++) tickAI(MOB_AI263, sim, m);
ok('aim 30t fires bolt', sim.events.arrows.length === 1 && sim.events.arrows[0].baseDamage === 4);
ok('bow sound uses crossbow event', sim.events.sounds.some((s) => s.opts && s.opts.event === 'item.crossbow.shoot'));
ok('aim -> blindness_cast', m.aiState === 2);
for (let i = 0; i < 19; i++) tickAI(MOB_AI263, sim, m);
ok('cast still winding up', m.aiState === 2 && !sim.events.fx.some((f) => f[0] === 15));
tickAI(MOB_AI263, sim, m);
ok('blindness applied after 20t', sim.events.fx.some((f) => f[0] === 15 && f[1] === 300));
ok('cast -> mirror_images', m.aiState === 3 && m.aiT === 0);
tickAI(MOB_AI263, sim, m);
ok('mirror images spawned', sim.events.spawns.length >= 1 && sim.events.spawns.every((s) => s.type === 139));
const clones = [...sim.list.values()].filter((o) => o !== m && o.illusion);
ok('clones marked illusion', clones.length >= 1 && clones.every((c) => c.illusionOwner === m.id));
ok('mirror sound', sim.events.sounds.some((s) => s.opts && s.opts.event === 'entity.illusioner.prepare_mirror'));
for (let i = 0; i < 59; i++) tickAI(MOB_AI263, sim, m);
ok('mirror 60t -> cooldown', m.aiState === 4 && m.aiT === 0, 'state=' + m.aiState + ' t=' + m.aiT);
for (let i = 0; i < 40; i++) tickAI(MOB_AI263, sim, m);
ok('cooldown -> bow_aim', m.aiState === 1);
// clones never spawn further mirror images
const clone = clones[0];
clone.aiState = 2; clone.aiT = 0;
const beforeSpawns = sim.events.spawns.length;
for (let i = 0; i < 20; i++) tickAI(MOB_AI263, sim, clone);
ok('illusion clone skips mirror phase', clone.aiState === 4);
ok('no recursive clones', sim.events.spawns.length === beforeSpawns);
// keep distance when too close
sim.s.pos.x = m.x - 5;
m.aiState = 1; m.aiT = 0; m.vx = 0; m.vz = 0;
tickAI(MOB_AI263, sim, m);
ok('keeps distance (backs off)', m.vx > 0.05, String(m.vx));
sim.s.pos.x = 300;
tickAI(MOB_AI263, sim, m);
ok('out of range -> idle', m.aiState === 0);
done();
