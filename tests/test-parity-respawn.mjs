// Respawn parity, locked to docs/respawn-parity.md (respawn-parity.md, 2026-11-06).
// The live game is the 1.8.9-style engine, so the 1.8.9 row applies:
//   metadata retention: always; attribute retention: never; max-health minimum: 0.
// Native respawn always makes a NEW local player body, even in the same
// dimension, and resets motion, effects, use state, inventory, camera/mount
// state and the health synchronisation; the first server health update must
// not invent a damage flash.
// Run: node tests/test-parity-respawn.mjs
import { LocalPlayer } from '../app/js/game/physics.js';
import { replaceRespawnPlayer } from '../app/js/game/respawn-player.js';
import { resetPlayerView } from '../app/js/game/respawn-view.js';
import { PLAYER_DATA, respawnPolicy, clampMaxHealth } from '../app/js/game/player-native.js';

let fails = 0, checks = 0;
const assert = (c, m) => { checks++; if (!c) { console.error('FAIL:', m); fails++; } else console.log('ok  ', m); };

// ---- a small game stub: enough for the real respawn functions ---------------
function stubGame() {
  const calls = { invReset: 0, effects: 0, removed: [] };
  const game = {
    player: new LocalPlayer(),
    maxHealth: 40,
    health: 3,
    prevHealth: 3,
    selfMetadata: { 0: 2 | 8, 6: 40, 7: 9 },
    spawnPos: { x: 10, y: 64, z: -5 },
    spawnAngle: 90,
    world: { isLoaded: () => false, minY: -64, maxY: 320 },
    inventory: {
      main: [{ id: 1, count: 5 }], armor: [{ id: 2, count: 1 }], offhand: [],
      reset() { calls.invReset++; this.main = []; this.armor = []; this.offhand = []; },
    },
    effects: { clear() { calls.effects++; } },
    interaction: { useTicks: 7, ticksSinceLastSwing: 4, predictedDoors: new Map([['a', 1]]) },
    entities: { self: { id: 77 } },
    entityRenderer: { remove(id) { calls.removed.push(id); } },
    cameraEntity: { id: 5 },
    ridingEntityId: 5,
    horseJumpCounter: 3,
    dead: true,
    hurtTime: 9,
    lastDamageTime: 41,
    food: 4,
    saturation: 0,
    xpBar: 0.7,
    xpLevel: 12,
    xpTotal: 220,
    portalTime: 6,
    prevPortalTime: 6,
    sleeping: false,
    bedPos: { x: 1, y: 2, z: 3 },
    heldSlot: 4,
    window: {},
    inventoryOpen: true,
    lastReported: { x: 1, y: 2, z: 3 },
    positionUpdateTicks: 8,
    _dropVehicle() { calls.droppedVehicle = true; },
    cameraEye: { reset() { calls.eyeReset = true; } },
  };
  game.player.motionX = 1.5; game.player.motionY = -0.42; game.player.motionZ = 2;
  game.player.ridingEntity = { id: 5 };
  return { game, calls };
}

// ---- 1. the target policy (1.8.9 row of the retention table) ---------------
const policy = respawnPolicy({});
assert(policy.copyMetadata === true, '1.8.9 retains the old body metadata on respawn (Always)');
assert(policy.keepAttributes === false, '1.8.9 copies no attributes to the new body (Never)');
assert(typeof policy.healthIndex === 'number' && policy.healthIndex === PLAYER_DATA.healthIndex,
  'the policy carries the native health metadata index');
assert(clampMaxHealth(0) === 0, '1.8.9 allows a max-health attribute of 0 (minimum 0)');

// ---- 2. a new body, metadata kept, attributes not ---------------------------
{
  const { game, calls } = stubGame();
  const old = game.player;
  const player = replaceRespawnPlayer(game, respawnPolicy({}));
  assert(player !== old, 'respawn creates a NEW local player body');
  assert(player instanceof LocalPlayer, 'the new body is a real LocalPlayer');
  assert(game.player === player, 'the game now points at the new body');
  assert(player.flySpeed === Math.fround(.05) && player.walkSpeed === Math.fround(.1),
    'movement speeds start from the native defaults (0.05 fly / 0.1 walk)');
  assert(player.speedAttr.base === Math.fround(.1) && player.speedAttr.modifiers.length === 0,
    'movement-speed base is 0.1 with no modifiers (attributes not copied)');
  assert(player.attributes instanceof Map && player.attributes.size === 0,
    'no attribute record is copied to the new body on 1.8.9');
  assert(game.maxHealth === 20, 'max health falls back to 20 when attributes are not kept');
  assert(game.selfMetadata[7] === 9,
    'old body metadata is retained (1.8.9 retains Always)');
  assert(game.selfMetadata[PLAYER_DATA.healthIndex] === 20,
    'LocalPlayer.resetPos writes max health into the health metadata index (6)');
  assert(PLAYER_DATA.poseIndex === null,
    '1.8.9 has no separate pose metadata index (none is invented for older targets)');
  assert(player.sneaking === true && player.sprinting === true,
    'sneak/sprint come from the retained metadata flags (0x2 and 0x8), not the old body');
  // 3. movement, use state, effects, inventory, health sync
  assert(player.motionX === 0 && player.motionY === 0 && player.motionZ === 0,
    'the new body starts with zero velocity');
  assert(calls.effects === 1, 'status effects are cleared on respawn');
  assert(calls.invReset === 1 && game.inventory.main.length === 0,
    'the inventory is reset on respawn');
  assert(game.heldSlot === 0 && game.inventoryOpen === false && game.window === null,
    'held slot and open container state are reset');
  assert(game.interaction.useTicks === 0 && game.interaction.ticksSinceLastSwing === 0,
    'use state and the swing timer are reset');
  assert(game.health === 20 && player.health === 20 && game.prevHealth === 20,
    'health is synchronised to max without a damage flash');
  assert(game.hurtTime === 0 && game.lastDamageTime === 0,
    'the first health update invents no hurt flash (hurtTime 0)');
  assert(game.food === 20 && game.saturation === 5 && game.xpTotal === 0 && game.xpLevel === 0 && game.xpBar === 0,
    'food, saturation and XP are reset');
  assert(game.portalTime === 0 && game.prevPortalTime === 0, 'portal dwell is reset');
  assert(game.dead === false && game.sleeping === false && game.bedPos === null,
    'the new body is alive and not sleeping');
  assert(player.x === 10.5 && player.y === 65 && player.z === -4.5,
    'the body starts at the spawn point (x+0.5, y+1, z+0.5)');
  assert(player.prevX === player.x && player.prevY === player.y && player.prevZ === player.z,
    'the interpolation base equals the spawn position (no camera streak)');
  assert(game.lastReported.x === 0 && game.positionUpdateTicks === 0,
    'the position-delta cache starts empty');
  assert(calls.removed.includes(77) && game.entities.self === null,
    'the old local render body is removed');
}

// ---- 4. same-dimension respawn still replaces the body ---------------------
{
  const { game } = stubGame();
  const old = game.player;
  const p1 = replaceRespawnPlayer(game, respawnPolicy({ dimension: 0 }));
  const p2 = replaceRespawnPlayer(game, respawnPolicy({ dimension: 0 }));
  assert(p1 !== old && p2 !== p1, 'each same-dimension respawn makes another new body');
}

// ---- 5. the camera and mount are dropped, not carried over -----------------
{
  const { game, calls } = stubGame();
  resetPlayerView(game);
  assert(game.cameraEntity === null, 'the respawn camera returns to the local player');
  assert(game.ridingEntityId === -1, 'the mount id is cleared');
  assert(game.player.ridingEntity === null && game.player.ridingBoat === false, 'the new body is not riding');
  assert(game.horseJump === undefined && !game._rideJump, 'horse jump state is cleared');
  assert(calls.droppedVehicle === true && calls.eyeReset === true,
    'the vehicle controller and the camera eye are reset');
}

// ---- 6. an attribute-keeping target behaves differently (guarded) ----------
{
  const { game } = stubGame();
  const player = replaceRespawnPlayer(game, { ...PLAYER_DATA, copyMetadata: true, keepAttributes: true });
  assert(game.maxHealth === 40, 'keepAttributes keeps the old max health (1.15.2+ path)');
  assert(player.attributes instanceof Map && player.attributes.size === 0,
    'the old game stub has no attribute map, so the copy is empty, not invented');
}

console.log(`\n${checks} checks, ${fails} failed`);
process.exit(fails ? 1 : 0);
