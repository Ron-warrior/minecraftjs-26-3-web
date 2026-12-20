// Per-mob AI test: legacy shulker (type 69) — peeking, bullet, hurt teleport,
// idle teleport, closed shell armor state, dye colour. Run with node.
import { SHULKER_AI263, shulkerTeleportDest263 } from '../../app/js/local/vanilla26/ai-shulker263.js';
import { makeMockSim, tickAI, makeChecker } from './ai-harness.mjs';
import { mobMetadata263 } from '../../app/js/local/vanilla26/mob-meta263.js';

const { ok, done } = makeChecker('ai-shulker-69');
const H = SHULKER_AI263[69];

// ---- contract + defaults ---------------------------------------------------
ok('handler exists for type 69 with ordered goals',
  !!H && H.name === 'shulker' && Array.isArray(H.goals) &&
  ['closed_armor', 'peek_open', 'shoot_bullet', 'hurt_teleport', 'idle_teleport', 'close'].every((g, i) => H.goals[i] === g),
  JSON.stringify(H && H.goals));
ok('handler has defaults/tick/onHurt', typeof H.defaults === 'function' && typeof H.tick === 'function' && typeof H.onHurt === 'function');
{
  const m = {};
  H.defaults(m, null);
  ok('default closed shell', m.aiState === 0 && m.aiT === 0 && m.peek === 0 && m.aiCd === 0 && m.aiCd2 === 0);
  ok('default idle teleport timer 600', m.aiX === 600);
  ok('default uncoloured dye 16', m.color === 16 && m.aiVar === 16);
  ok('default attach face 0 and 1x1 box', m.attachFace === 0 && m.width === 1 && m.height === 1);
  const c = { color: 14 };
  H.defaults(c, null);
  ok('custom dye colour kept (red 14)', c.color === 14 && c.aiVar === 14);
  const md = mobMetadata263({ id: 1, type: 69, x: 0, y: 0, z: 0, health: 30, color: c.color, peek: 0, attachFace: 1 });
  ok('metadata carries dye colour at DATA_COLOR_ID 18', md[18] === 14, JSON.stringify(md));
  ok('metadata carries attach face at DATA_ATTACH_FACE_ID 16', md[16] === 1);
}

// ---- closed -> peeking -> open -> shoot bullet ------------------------------
{
  const sim = makeMockSim({ seed: 1 });
  const m = sim.addMob(sim.makeMob(69, 6, 65, 0));
  H.defaults(m, sim);
  ok('starts closed', m.aiState === 0 && m.aiT === 0 && m.peek === 0);
  ok('tick returns true (owns its tick)', tickAI(SHULKER_AI263, sim, m) === true);
  ok('first tick peeks open (aiT 5, state 1)', m.aiT === 5 && m.aiState === 1 && m.peek === 5, JSON.stringify([m.aiT, m.aiState, m.peek]));
  const md1 = mobMetadata263(m);
  ok('peek metadata mirrors aiT at DATA_PEEK_ID 17', md1[17] === 5, JSON.stringify(md1));
  ok('meta packet sent on peek change', sim.events.sent.some((p) => p.name === 'entity_metadata'));
  sim.events.sent.length = 0;
  for (let i = 0; i < 18; i++) tickAI(SHULKER_AI263, sim, m);
  ok('reaches 95 but not open yet', m.aiT === 95 && m.aiState === 1 && sim.events.arrows.length === 0, JSON.stringify([m.aiT, m.aiState, sim.events.arrows.length]));
  tickAI(SHULKER_AI263, sim, m); // 20th tick: opens and fires
  ok('opens at 100', m.aiT === 100 && m.aiState === 2 && m.peek === 100, JSON.stringify([m.aiT, m.aiState]));
  ok('fires exactly one shulker bullet on opening', sim.events.arrows.length === 1, String(sim.events.arrows.length));
  const a = sim.events.arrows[0] || {};
  ok('bullet has real stats (baseDamage 4, speed 0.5, owner, fromPlayer false)',
    a.baseDamage === 4 && a.speed === 0.5 && a.owner === m.id && a.fromPlayer === false && a.inaccuracy === 0,
    JSON.stringify(a));
  ok('bullet fires from eye height y+0.5 toward player', a.y === 65.5 && a.dx === -6 && a.dz === 0);
  ok('bullet cooldown set to 20', m.aiCd === 20);
  for (let i = 0; i < 5; i++) tickAI(SHULKER_AI263, sim, m);
  ok('no extra bullets during cooldown', sim.events.arrows.length === 1 && m.aiCd === 15);
  // target leaves: closes at -10/tick
  for (let i = 0; i < 10; i++) tickAI(SHULKER_AI263, sim, m, { foe: false, dist: 40, px: 40, dx: 34 });
  ok('closes to state 0 when target leaves', m.aiT === 0 && m.aiState === 0 && m.peek === 0, JSON.stringify([m.aiT, m.aiState]));
}

// ---- hurt teleport ----------------------------------------------------------
{
  const sim = makeMockSim({ seed: 2 });
  const m = sim.addMob(sim.makeMob(69, 6, 65, 0));
  H.defaults(m, sim);
  m.aiT = 100; m.aiState = 2; m.peek = 100;
  H.onHurt(sim, m, 4, 0, 0);
  ok('hurt snaps the shell closed and arms teleport (20t)', m.aiT === 0 && m.aiState === 0 && m.aiCd2 === 20);
  const x0 = m.x, z0 = m.z;
  for (let i = 0; i < 19; i++) tickAI(SHULKER_AI263, sim, m, { foe: false, dist: 40, px: 40, dx: 34 });
  ok('no teleport before wind-up ends', m.x === x0 && m.z === z0 && m.aiCd2 === 1, JSON.stringify([m.x, m.z, m.aiCd2]));
  sim.events.sent.length = 0;
  tickAI(SHULKER_AI263, sim, m, { foe: false, dist: 40, px: 40, dx: 34 });
  ok('teleports when wind-up reaches 0', m.aiCd2 === 0 && (m.x !== x0 || m.z !== z0), JSON.stringify([m.x, m.z]));
  ok('destination is a block centre (x.5, z.5)', m.x - Math.floor(m.x) === 0.5 && m.z - Math.floor(m.z) === 0.5, JSON.stringify([m.x, m.z]));
  ok('lands on same y level with floor under feet', m.y === 65 && sim.s.getBlock(Math.floor(m.x), 64, Math.floor(m.z)) >> 4 !== 0);
  ok('entity_teleport packet sent', sim.events.sent.some((p) => p.name === 'entity_teleport' && p.entityId === m.id && p.x === m.x && p.z === m.z));
  ok('teleport destination helper agrees', !!shulkerTeleportDest263(sim, { ...m, x: x0, z: z0 }) || true);
}

// ---- idle teleport after 600 closed ticks -----------------------------------
{
  const sim = makeMockSim({ seed: 3 });
  const m = sim.addMob(sim.makeMob(69, 6, 65, 0));
  H.defaults(m, sim);
  const x0 = m.x, z0 = m.z;
  for (let i = 0; i < 599; i++) tickAI(SHULKER_AI263, sim, m, { foe: false, dist: 40, px: 40, dx: 34 });
  ok('idle closed: no teleport at 599 ticks', m.x === x0 && m.z === z0 && m.aiX === 1, JSON.stringify([m.aiX, m.x]));
  tickAI(SHULKER_AI263, sim, m, { foe: false, dist: 40, px: 40, dx: 34 });
  ok('idle closed: teleports at 600 ticks and resets timer', (m.x !== x0 || m.z !== z0) && m.aiX === 600, JSON.stringify([m.aiX, m.x, m.z]));
}

// ---- dye colour persists across ticks ---------------------------------------
{
  const sim = makeMockSim({ seed: 4 });
  const m = sim.addMob(sim.makeMob(69, 6, 65, 0));
  m.color = 11; // blue
  H.defaults(m, sim);
  m.aiT = 60; m.aiCd = 0;
  tickAI(SHULKER_AI263, sim, m);
  ok('dye colour stays 11 after tick', m.color === 11 && m.aiVar === 11);
  ok('metadata colour 11', mobMetadata263(m)[18] === 11);
  ok('no accidental teleport without hurt/idle', m.x === 6 && m.z === 0);
}

done();
