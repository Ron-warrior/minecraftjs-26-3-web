// Item 3 client use/right-click routing: 26.3 chest boats opened while riding
// (use_entity mouse 0 on the ridden boat), boots/chest boats on foot, mobs,
// item frames, leash knots, armor stands, command carts, lead on fence and
// shears on a leash knot. Run: node tests/test-other-entities-rideui263.mjs
import fs from 'node:fs';
import { initBlocks, blocksByName } from '../app/js/world/blocks.js';
import { Interaction, rightClickDecision263, ridingChestBoatUse263, isChestBoatEntity263 } from '../app/js/game/interaction.js';
import { EntityManager } from '../app/js/game/entities.js';

const root = new URL('../', import.meta.url).pathname;
const load = (p) => JSON.parse(fs.readFileSync(root + p, 'utf8'));
initBlocks(load('app/data/blocks.json'), load('app/data/blockCollisionShapes.json'));
const st = (name, meta = 0) => (blocksByName[name].id << 4) | meta;

let passed = 0, failed = 0;
const failures = [];
function check(name, cond, detail = '') {
  if (cond) { passed++; return; }
  failed++;
  failures.push(name + (detail ? ': ' + detail : ''));
  console.error('FAIL ' + name + (detail ? ': ' + detail : ''));
}

// C.useEntity payload: packet id 0x02, target varint, mouse varint, (x, y, z floats for mouse 2)
function readVarint(bytes, off = 0) {
  let n = 0, shift = 0, b;
  do { b = bytes[off++]; n |= (b & 0x7f) << shift; shift += 7; } while (b & 0x80);
  return [n >>> 0, off];
}
function decodeUseEntity(bytes) {
  const [pid, o1] = readVarint(bytes);
  const [target, o2] = readVarint(bytes, o1);
  const [mouse] = readVarint(bytes, o2);
  return { pid, target, mouse, bytes: bytes.length };
}

function makeGame({ held = null, target = null, vehicle = null, ridingId = -1, worldState = 0 } = {}) {
  const map = new Map();
  if (vehicle) map.set(vehicle.id, vehicle);
  const sentBytes = [], blockPlaces = [];
  const swings = { n: 0 }, opened = { n: 0 };
  const player = { sneaking: false, ridingEntity: vehicle, invulnerable: false };
  const game = {
    gameMode: 0, ridingEntityId: ridingId, heldSlot: 0, player, target, food: 20,
    inventory: { main: [held], held() { return this.main[0]; }, setHeld(v) { this.main[0] = v; } },
    world: { getState: () => worldState, setState() {} },
    items: { useAction: () => 'none' },
    effects: { get: () => null },
    entities: {
      get: (id) => map.get(id),
      interp: (e) => ({ x: e.x, y: e.y, z: e.z }),
      isInteractive: (e, h) => EntityManager.prototype.isInteractive.call({}, e, h),
    },
    sound: { playBlockPlace() {}, play() {} },
    send(bytes) { sentBytes.push(decodeUseEntity(bytes)); },
    sendBlockPlace(...a) { blockPlaces.push(a); },
    sendArmAnimation() { swings.n++; },
    openCommandBlock() { opened.n++; },
  };
  const it = new Interaction(game);
  it.target = target;
  return { game, it, sentBytes, blockPlaces, swings, opened };
}

const LEAD = { id: 420, count: 1, damage: 0 };
const LEAD263 = { id: 9, count: 1, damage: 0, itemId263: 1412, name263: 'minecraft:lead' };
const SHEARS = { id: 359, count: 1, damage: 0 };
const STONE = { id: 1, count: 1, damage: 0 };

const oakBoat = (id = 10) => ({ id, kind: 'boat', x: 0, y: 64, z: 0, boatIndex: 0, chest: false, isChestBoat: false, name263: 'minecraft:oak_boat', entityName263: 'oak_boat' });
const chestBoat = (id = 11) => ({ id, kind: 'boat', x: 0, y: 64, z: 0, boatIndex: 3, chest: true, isChestBoat: true, name263: 'minecraft:spruce_chest_boat', entityName263: 'spruce_chest_boat' });
const mob = { id: 20, kind: 'mob', type: 50, x: 1, y: 64, z: 0, width: 0.6, height: 1.7, name263: 'minecraft:creeper' };
const frame = { id: 30, kind: 'itemframe', x: 2, y: 64, z: 0, glow: false };
const glowFrame = { id: 31, kind: 'itemframe', x: 2, y: 64, z: 0, glow: true, entityName263: 'glow_item_frame', name263: 'minecraft:glow_item_frame' };
const knot = { id: 40, kind: 'leash', x: 3, y: 64, z: 0, name263: 'minecraft:leash_knot', entityName263: 'leash_knot' };
const entityTarget = (e) => ({ type: 'entity', entity: e, hit: [e.x + 0.1, e.y + 0.3, e.z] });

// ---- 1. chest boat detection from real 26.3 fields --------------------------
{
  const boats = [];
  for (let i = 0; i < 22; i++) boats.push({ kind: 'boat', boatIndex: i });
  const chestFor = (i) => isChestBoatEntity263(boats[i]);
  let ok = true;
  for (let i = 0; i < 22; i++) {
    const chest = i % 2 === 1 || i === 20 || i === 21 ? (i === 20 ? false : true) : false;
    // Boat index order in interaction.js: oak_boat, oak_chest_boat, ... bamboo_raft (20), bamboo_chest_raft (21)
    if (chestFor(i) !== chest) { ok = false; break; }
  }
  check('all 22 boat indexes detect chest flag correctly (11 chest boats/rafts)', ok);
  check('oak_boat is not a chest boat', !isChestBoatEntity263(oakBoat()));
  check('spruce_chest_boat by flag is a chest boat', isChestBoatEntity263(chestBoat()));
  check('chest boat by objectData index only', isChestBoatEntity263({ kind: 'boat', objectData: 1 }) && !isChestBoatEntity263({ kind: 'boat', objectData: 0 }));
  check('bamboo_chest_raft by objectData 21', isChestBoatEntity263({ kind: 'boat', objectData: 21 }) && !isChestBoatEntity263({ kind: 'boat', objectData: 20 }));
  check('chest boat by 26.3 entity name only', isChestBoatEntity263({ kind: 'boat', entityName263: 'mangrove_chest_boat' }) &&
    isChestBoatEntity263({ entityName263: 'bamboo_chest_raft' }));
  check('non-boats are never chest boats', !isChestBoatEntity263({ kind: 'minecart', chest: true }) &&
    !isChestBoatEntity263({ kind: 'mob', chest: true }) && !isChestBoatEntity263(null) && !isChestBoatEntity263(frame));
}

// ---- 2. riding a chest boat: use opens the chest (mouse 0, no item use) -----
{
  const v = chestBoat(11);
  const ride = ridingChestBoatUse263({ ridingEntityId: 11, player: { ridingEntity: v }, entities: new Map([[11, v]]) });
  check('ridingChestBoatUse263 returns the ridden chest boat', !!ride && ride.target === 11 && ride.mouse === 0);
  check('ridingChestBoatUse263 ignores a ridden normal boat', ridingChestBoatUse263({ ridingEntityId: 10, player: { ridingEntity: oakBoat() } }) === null);
  check('ridingChestBoatUse263 ignores no vehicle', ridingChestBoatUse263({ ridingEntityId: -1 }) === null);

  const { it, sentBytes, swings, blockPlaces, game } = makeGame({ vehicle: v, ridingId: 11, held: LEAD, target: null });
  it.rightClickMouse();
  check('riding chest boat + use sends one use_entity mouse 0 on the boat', sentBytes.length === 1 &&
    sentBytes[0].pid === 2 && sentBytes[0].target === 11 && sentBytes[0].mouse === 0 && sentBytes[0].bytes === 3,
    JSON.stringify(sentBytes));
  check('riding chest boat + use swings the arm', swings.n === 1);
  check('riding chest boat + use sends no item use packet', blockPlaces.length === 0);
  check('riding chest boat + use consumes the click (no held item use)', game.inventory.held() === LEAD);

  // Even when the crosshair targets a block while riding, the chest boat wins.
  const blockT = { type: 'block', x: 0, y: 63, z: 0, face: 1, hit: [0.5, 64, 0.5], state: st('stone') };
  const b = makeGame({ vehicle: v, ridingId: 11, held: STONE, target: blockT, worldState: st('stone') });
  b.it.rightClickMouse();
  check('riding chest boat ignores block target (no block place)', b.sentBytes.length === 1 && b.sentBytes[0].target === 11 &&
    b.sentBytes[0].mouse === 0 && b.blockPlaces.length === 0, JSON.stringify({ sent: b.sentBytes, blocks: b.blockPlaces.length }));

  // Normal boat while riding: no chest use_entity is sent; nothing placed with empty hand.
  const n = makeGame({ vehicle: oakBoat(10), ridingId: 10, held: null, target: null });
  n.it.rightClickMouse();
  check('riding normal boat sends no boat chest packet', n.sentBytes.length === 0 && n.blockPlaces.length === 0 && n.swings.n === 0);
  const d = rightClickDecision263({ ridingEntityId: 10, player: { ridingEntity: oakBoat(10) } }, null, null);
  check('normal boat has no riding chest route', d.route === 'other' && d.packets.length === 0);
}

// ---- 3. targeted entity decisions: boat, chest boat, mob, frame, knot --------
{
  // On foot right-click a chest boat: interact_at + interact, no item use.
  const cb = makeGame({ held: LEAD, target: entityTarget(chestBoat(11)) });
  cb.it.rightClickMouse();
  check('on-foot chest boat sends mouse 2 then mouse 0', cb.sentBytes.length === 2 &&
    cb.sentBytes[0].mouse === 2 && cb.sentBytes[0].target === 11 && cb.sentBytes[1].mouse === 0 && cb.sentBytes[1].target === 11,
    JSON.stringify(cb.sentBytes));
  check('on-foot chest boat hit offset packet is id+target+mouse+3 floats = 15 bytes', cb.sentBytes[0].bytes === 15, String(cb.sentBytes[0].bytes));
  check('on-foot chest boat consumes item use (lead not used as item)', cb.blockPlaces.length === 0 && cb.swings.n === 0);

  const nb = rightClickDecision263({}, entityTarget(oakBoat(10)), STONE);
  check('normal boat route = boat, 2 + 0 packets, no item use', nb.route === 'boat' && nb.packets.length === 2 &&
    nb.packets[0].mouse === 2 && nb.packets[1].mouse === 0 && nb.useItem === false && nb.packets[0].target === 10);
  const cbD = rightClickDecision263({}, entityTarget(chestBoat(11)), null);
  check('chest boat route = chest_boat', cbD.route === 'chest_boat' && cbD.useItem === false && cbD.packets[1].mouse === 0);

  const fr = rightClickDecision263({}, entityTarget(frame), STONE);
  check('item frame route = frame, 2 + 0, consumes click', fr.route === 'frame' && fr.packets.length === 2 &&
    fr.packets[0].mouse === 2 && fr.packets[1].mouse === 0 && fr.useItem === false);
  const gf = rightClickDecision263({}, entityTarget(glowFrame), null);
  check('glow frame route = glow_frame', gf.route === 'glow_frame' && gf.useItem === false && gf.packets.length === 2);
  const fRun = makeGame({ held: STONE, target: entityTarget(frame) });
  fRun.it.rightClickMouse();
  check('frame right-click sends 2 + 0 and no use-item packet', fRun.sentBytes.length === 2 && fRun.blockPlaces.length === 0, JSON.stringify(fRun.sentBytes));

  // Mob: lead makes the mob interactive (no item use); a plain item follows with use item.
  const mLead = rightClickDecision263({}, entityTarget(mob), LEAD);
  check('mob + lead route = mob, 2 + 0, no item use', mLead.route === 'mob' && mLead.packets.length === 2 &&
    mLead.packets[0].mouse === 2 && mLead.packets[1].mouse === 0 && mLead.useItem === false);
  const mRun = makeGame({ held: LEAD, target: entityTarget(mob) });
  mRun.it.rightClickMouse();
  check('mob + lead sends use_entity 2 + 0 only', mRun.sentBytes.length === 2 && mRun.sentBytes[0].mouse === 2 &&
    mRun.sentBytes[1].mouse === 0 && mRun.sentBytes[1].target === 20 && mRun.blockPlaces.length === 0, JSON.stringify(mRun.sentBytes));
  const mStone = rightClickDecision263({}, entityTarget(mob), STONE);
  check('mob + non-interactive item keeps item use', mStone.route === 'mob' && mStone.useItem === true);

  // Leash knot: shears and lead consume the click; other items do not.
  const kShears = rightClickDecision263({}, entityTarget(knot), SHEARS);
  check('knot + shears route = knot, 2 + 0, no item use', kShears.route === 'knot' && kShears.packets.length === 2 &&
    kShears.packets[0].mouse === 2 && kShears.packets[1].mouse === 0 && kShears.useItem === false);
  const kLead = rightClickDecision263({}, entityTarget(knot), LEAD263);
  check('knot + 26.3 lead route = knot, no item use', kLead.route === 'knot' && kLead.useItem === false);
  const kStone = rightClickDecision263({}, entityTarget(knot), STONE);
  check('knot + plain item allows item use', kStone.route === 'knot' && kStone.useItem === true);
  const kRun = makeGame({ held: SHEARS, target: entityTarget(knot) });
  kRun.it.rightClickMouse();
  check('shears on leash knot send use_entity 2 + 0 and no item use', kRun.sentBytes.length === 2 &&
    kRun.sentBytes[0].mouse === 2 && kRun.sentBytes[0].target === 40 && kRun.sentBytes[1].mouse === 0 &&
    kRun.blockPlaces.length === 0 && SHEARS.count === 1, JSON.stringify(kRun.sentBytes));
  const klRun = makeGame({ held: LEAD, target: entityTarget(knot) });
  klRun.it.rightClickMouse();
  check('lead on leash knot sends use_entity 2 + 0 only', klRun.sentBytes.length === 2 && klRun.sentBytes[1].mouse === 0 &&
    klRun.sentBytes[1].target === 40 && klRun.blockPlaces.length === 0);

  // Armor stands keep the existing rule: non-marker takes interact_at only.
  const a1 = rightClickDecision263({}, entityTarget({ id: 50, kind: 'armorstand', x: 0, y: 64, z: 0, armorFlags: 0 }), STONE);
  const a2 = rightClickDecision263({}, entityTarget({ id: 51, kind: 'armorstand', x: 0, y: 64, z: 0, armorFlags: 16 }), STONE);
  check('armor stand non-marker sends interact_at only', a1.route === 'armorstand' && a1.packets.length === 1 && a1.packets[0].mouse === 2 && a1.useItem === false);
  check('armor stand marker sends interact_at + interact', a2.packets.length === 2 && a2.packets[1].mouse === 0);

  // Command block cart still opens its edit screen (interactFirst).
  const cart = makeGame({ held: null, target: entityTarget({ id: 60, kind: 'minecart', cartType: 6, x: 0, y: 64, z: 0 }) });
  cart.it.rightClickMouse();
  check('command cart right-click sends 2 + 0 and opens command screen', cart.sentBytes.length === 2 && cart.opened.n === 1);
}

// ---- 4. lead on fence: block click packet (use_item_on), no item use packet --
{
  const fenceT = { type: 'block', x: 0, y: 64, z: 0, face: 1, hit: [0.5, 64.5, 0.5], state: st('fence') };
  const f1 = makeGame({ held: LEAD, target: fenceT, worldState: st('fence') });
  f1.it.rightClickMouse();
  check('lead on fence sends one block place (use_item_on) packet', f1.blockPlaces.length === 1 &&
    f1.blockPlaces[0][0] === 0 && f1.blockPlaces[0][1] === 64 && f1.blockPlaces[0][2] === 0 && f1.blockPlaces[0][3] === 1 &&
    f1.blockPlaces[0][4] === LEAD, JSON.stringify(f1.blockPlaces.length));
  check('lead on fence swings and sends no use-item fallback packet', f1.swings.n === 1 && f1.sentBytes.length === 0);

  const f263 = makeGame({ held: LEAD263, target: fenceT, worldState: st('fence') });
  f263.it.rightClickMouse();
  check('26.3 lead stack on fence is not treated as a block item', f263.blockPlaces.length === 1 &&
    f263.blockPlaces[0][3] === 1 && f263.swings.n === 1);

  for (const fenceName of ['spruce_fence', 'birch_fence', 'jungle_fence', 'acacia_fence', 'dark_oak_fence']) {
    const t = { ...fenceT, state: st(fenceName) };
    const fb = makeGame({ held: LEAD, target: t, worldState: st(fenceName) });
    fb.it.rightClickMouse();
    check(`lead on ${fenceName} sends block place and no item use`, fb.blockPlaces.length === 1 && fb.swings.n === 1);
  }
  check('lead on stone is not a fence use', new Interaction({ world: { getState: () => st('stone') } })._onItemUse(
    { x: 0, y: 64, z: 0, face: 1 }, LEAD) === false);
  const stoneT = { ...fenceT, state: st('stone') };
  const fs = makeGame({ held: LEAD, target: stoneT, worldState: st('stone') });
  fs.it.rightClickMouse();
  check('lead on stone falls through to the use-item packet', fs.blockPlaces.length === 2 &&
    fs.blockPlaces[1][0] === -1 && fs.blockPlaces[1][3] === 255 && fs.swings.n === 0, JSON.stringify(fs.blockPlaces.length));
  check('lead on fence gate is refused', new Interaction({ world: { getState: () => st('fence_gate') } })._onItemUse(
    { x: 0, y: 64, z: 0, face: 1 }, LEAD) === false);
}

console.log(`other-entities-rideui263: ${passed} passed, ${failed} failed`);
if (failed) {
  for (const f of failures.slice(0, 30)) console.log('  FAIL ' + f);
  process.exit(1);
}
