// ai-shulker263.js — live 26.3 AI for the legacy shulker mob (type 69).
// Real vanilla behaviour: attached stationary mob with high armor while the
// shell is closed, peeks open when a player is in range, fires homing shulker
// bullets while open, closes again when the target leaves, teleports away when
// hurt or after idling closed, and carries a dye colour (0..16, 16 = none).
// Mirrored bit-for-bit by rustcore/src/entity_extra_ai.rs (shulker_tick) so
// both the JS and Rust tick paths produce the same state.
import { sendMobMeta263 } from './mob-meta263.js';

// Deterministic teleport offsets (same order in Rust). Indexed from the mob id
// so JS and Rust pick the same destination without consuming shared RNG.
export const SHULKER_TELEPORT_OFFSETS = Object.freeze([
  [8, 0], [0, 8], [-8, 0], [0, -8], [6, 6], [-6, 6], [6, -6], [-6, -6],
]);

export function shulkerTeleportDest263(sim, m) {
  const s = sim.s;
  const bx = Math.floor(m.x), by = Math.floor(m.y), bz = Math.floor(m.z);
  const start = (m.id | 0) & 7;
  for (let k = 0; k < 8; k++) {
    const o = SHULKER_TELEPORT_OFFSETS[(start + k) & 7];
    const nx = bx + o[0], nz = bz + o[1];
    if (!(s.getBlock(nx, by - 1, nz) >> 4)) continue; // needs solid floor
    if ((s.getBlock(nx, by, nz) >> 4) !== 0) continue; // feet must be air
    if ((s.getBlock(nx, by + 1, nz) >> 4) !== 0) continue; // head must be air
    return { x: nx + 0.5, y: by, z: nz + 0.5 };
  }
  return null;
}

const SHULKER = {
  name: 'shulker',
  // Goal priorities, highest first: closed armor, peek open, shoot bullet,
  // hurt teleport, idle teleport, close.
  goals: ['closed_armor', 'peek_open', 'shoot_bullet', 'hurt_teleport', 'idle_teleport', 'close'],
  defaults(m, sim) {
    if (typeof m.attachFace !== 'number' || !Number.isFinite(m.attachFace)) m.attachFace = 0;
    const col = (typeof m.aiVar === 'number' && Number.isFinite(m.aiVar))
      ? m.aiVar
      : (typeof m.color === 'number' && Number.isFinite(m.color) ? m.color : 16);
    m.aiVar = col;
    m.color = col;
    m.aiT = 0; // peek 0..100 (also DATA_PEEK_ID)
    m.peek = 0;
    m.aiState = 0; // 0 closed, 1 peeking, 2 open
    m.aiCd = 0; // bullet cooldown
    m.aiCd2 = 0; // hurt-teleport wind-up
    m.aiX = 600; // idle closed teleport timer
    m.width = 1;
    m.height = 1;
  },
  onHurt(sim, m, amount, fromX, fromZ) {
    // vanilla: hurt shulker snaps shut and teleports shortly after.
    m.aiT = 0;
    m.peek = 0;
    m.aiState = 0;
    m.aiCd2 = 20;
  },
  tick(sim, m, ctx) {
    const s = sim.s;
    if (typeof m.aiT !== 'number' || typeof m.aiX !== 'number') SHULKER.defaults(m, sim);
    let aiT = m.aiT | 0;
    let aiCd = m.aiCd | 0;
    let aiCd2 = m.aiCd2 | 0;
    let aiX = m.aiX | 0;
    const foe = !!ctx.foe && (ctx.dist === undefined || ctx.dist < 16);
    if (aiCd > 0) aiCd -= 1;
    const wasCd2 = aiCd2;
    if (aiCd2 > 0) aiCd2 -= 1;
    if (aiX > 0) aiX -= 1;
    // peek open in range (+5/tick, 20 ticks to full), close when alone (-10/tick)
    if (foe) {
      if (aiT < 100) aiT = Math.min(100, aiT + 5);
    } else if (aiT > 0) {
      aiT = Math.max(0, aiT - 10);
    }
    // fire a shulker bullet only while fully open
    if (foe && aiT >= 100 && aiCd <= 0) {
      aiCd = 20;
      const dx = ctx.px - m.x, dz = ctx.pz - m.z;
      const dy = (ctx.py + 1.0) - (m.y + 0.5);
      s.fireArrow({
        x: m.x, y: m.y + 0.5, z: m.z, dx, dy, dz,
        speed: 0.5, inaccuracy: 0, baseDamage: 4, fromPlayer: false, owner: m.id,
      });
    }
    // teleport: (a) 20 ticks after a hurt, (b) after 600 ticks closed and alone
    const hurtTp = wasCd2 === 1 && aiCd2 === 0 && aiT <= 0;
    const idleTp = aiT <= 0 && !foe && aiX <= 0;
    if (hurtTp || idleTp) {
      if (aiT <= 0) {
        const dest = shulkerTeleportDest263(sim, m);
        if (dest) {
          m.x = dest.x; m.y = dest.y; m.z = dest.z;
          s.send({ name: 'entity_teleport', entityId: m.id, x: m.x, y: m.y, z: m.z, yaw: m.yaw, pitch: 0, onGround: false });
        }
      }
      if (idleTp) aiX = 600;
    }
    m.aiT = aiT;
    m.aiCd = aiCd;
    m.aiCd2 = aiCd2;
    m.aiX = aiX;
    m.peek = aiT;
    m.aiState = aiT >= 100 ? 2 : (aiT > 0 ? 1 : 0);
    if (typeof m.aiVar !== 'number' || !Number.isFinite(m.aiVar)) m.aiVar = 16;
    m.color = m.aiVar;
    if (m._shulkerPeekSent !== aiT || m._shulkerColorSent !== m.color) {
      m._shulkerPeekSent = aiT;
      m._shulkerColorSent = m.color;
      try { sendMobMeta263(s, m, { force: true }); } catch {}
    }
    return true;
  },
};

export const SHULKER_AI263 = Object.freeze({ 69: SHULKER });
export const LEGACY_AI263 = SHULKER_AI263;
export default SHULKER_AI263;
