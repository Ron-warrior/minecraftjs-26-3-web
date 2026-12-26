// Real 26.3 lead / leash knot behaviour for mobs and boats (leash263.js).
// Run: node tests/test-leash263.mjs
import fs from 'node:fs';
import {
  LEASH263, LEASH_KNOT_ENTITY263, LEASHABLE_LEGACY_TYPES,
  leashKnotEntity263, isLead263, leadInfo263, isShears263,
  ensureLeashState263, knotKey263, fenceKnotAt263, isFenceAt263,
  leashableTargets263, asLeashTarget263, playerLeashedTargets263,
  fenceLeashedTargets263, leashKnotSpawnPacket263, emitLeashKnot263,
  setLeashHolder263, clearLeash263, useLeadOnTarget263, removeLeashKnot263,
  bindPlayerMobs263, useLeadOnFence263, cutLeash263, tickLeash263,
  spawnLeashKnots263, spawnLeashLinks263, packLeashKnots263,
  loadLeashKnots263, packLeashLinks263, loadLeashLinks263, leashKnotNbt263,
  mobNameOf263, mobCanBeLeashed263, canBeLeashed263, ENEMY_MOBS263,
  QUAD_LEASH_MOBS263, supportQuadLeash263, getQuadLeashOffsets263,
  supportQuadLeashAsHolder263, getQuadLeashHolderOffsets263,
  leashSnapDistance263, leashElasticDistance263,
  applyLeashSpring263, leashAttachmentInfo263,
  normalizeLeashHolder263, restoreLeashHolder263, leashHolderKey263,
  notifyLeashHolder263, tickHappyGhastLeashHolder263, canHaveALeashAttachedTo263,
  isMobControlled263, isAggravated263,
} from '../app/js/local/vanilla26/leash263.js';
import { mobMetaIndex263 } from '../app/js/local/vanilla26/mob-meta263.js';
import { initEntities263, getEntity263ByName } from '../app/js/world/entities263.js';
import { initItems263 } from '../app/js/world/items263.js';
import { initBlocks263 } from '../app/js/world/blocks263.js';
import { initItemDefaults263 } from '../app/js/world/itemDefaults263.js';
import { initIds263 } from '../app/js/world/ids263.js';

const root = new URL('../', import.meta.url).pathname;
const load = (p) => JSON.parse(fs.readFileSync(root + p, 'utf8'));
const blocks263 = load('app/data/mc263-blocks.json');
const items263 = load('app/data/mc263-items.json');
const entities263 = load('app/data/mc263-entities.json');
const defaults263 = load('app/data/mc263-item-defaults.json');
const blocks18 = load('app/data/blocks.json');
const items18 = load('app/data/items.json');
initBlocks263(blocks263);
initItems263(items263);
initEntities263(entities263);
initItemDefaults263(defaults263);
initIds263({ blocks263, items263, entities263, blocks18, items18 });
const items = Array.isArray(items18) ? items18 : items18.items;
const leadRow = items.find((r) => r && r.name === 'lead');
const LEAD_STACK = { id: 420, count: 1, damage: 0, nbt: null };
const SHEARS = { id: 359, count: 1, damage: 0, nbt: null };
const STONE = { id: 1, count: 1, damage: 0, nbt: null };

let passed = 0, failed = 0;
const failures = [];
function ok(name, cond, detail = '') {
  if (cond) { passed++; return true; }
  failed++;
  failures.push(name + (detail ? ': ' + detail : ''));
  console.error('FAIL ' + name + (detail ? ': ' + detail : ''));
  return false;
}

function makeServer() {
  const cells = new Map();
  const s = {
    sent: [], drops: [], dirty: 0, nextEid: 1000,
    game: { username: 'Test', heldSlot: 0, gameMode: 0 },
    sent_log: false,
    send(p) { this.sent.push(p); },
    markDirty() { this.dirty++; },
    spawnDrop(x, y, z, item) { this.drops.push({ x, y, z, item: { ...item } }); return ++this.nextEid; },
    getBlock(x, y, z) { return cells.get(x + ',' + y + ',' + z) || 0; },
    setBlock(x, y, z, v) { cells.set(x + ',' + y + ',' + z, v | 0); },
    cells,
    mobs: { list: new Map() },
    boats: new Map(),
    rules: { doEntityDrops: true },
    pos: { x: 0.5, y: 64, z: 0.5, yaw: 0, pitch: 0 },
    itemId263ForDrop(name) { return name === 'lead' ? (leadRow ? leadRow.id : 420) : null; },
  };
  return s;
}
function addMob(s, id, type, x, y, z, extra = {}) {
  const m = { id, type, x, y, z, health: 10, height: 1.0, ...extra };
  s.mobs.list.set(id, m);
  return m;
}
function addBoat(s, id, x, y, z, extra = {}) {
  const b = { id, x, y, z, height: 0.5625, yaw: 0, type: 0, ...extra };
  s.boats.set(id, b);
  return b;
}

// ---- 1. constants, entity data, item detection -----------------------------
ok('LEASH263 constants (snap 12, elastic 6, max 16, bind 32)',
  LEASH263.snapDistance === 12 && LEASH263.elasticDistance === 6 && LEASH263.maxDistance === 16 && LEASH263.bindRange === 32);
{
  const e = getEntity263ByName('leash_knot');
  const k = leashKnotEntity263();
  ok('leash_knot registry entry 77', !!e && e.id === 77 && e.width === 0.375 && e.height === 0.5, JSON.stringify(e));
  ok('leashKnotEntity263 uses the registry data', k.id === 77 && k.name === 'leash_knot' && k.fullName === 'minecraft:leash_knot' &&
    k.width === 0.375 && k.height === 0.5, JSON.stringify(k));
  ok('LEASH_KNOT_ENTITY263 fallback matches', LEASH_KNOT_ENTITY263.id === 77 && LEASH_KNOT_ENTITY263.width === 0.375 && LEASH_KNOT_ENTITY263.height === 0.5);
}
ok('lead item detection: legacy 420', isLead263(LEAD_STACK) && !isLead263(STONE));
ok('lead item detection: canonical name row', isLead263({ id: leadRow.id, name: 'lead', count: 1, damage: 0, nbt: null }));
ok('leadInfo263 returns the canonical item', leadInfo263(LEAD_STACK).itemName === 'lead' && leadInfo263(STONE) === null);
ok('shears detection', isShears263(SHEARS) && isShears263({ name: 'shears' }) && !isShears263(LEAD_STACK));
ok('lead live row exists', !!leadRow && leadRow.name === 'lead');
ok('leashable mob allow list is non-empty', LEASHABLE_LEGACY_TYPES.has(90) && LEASHABLE_LEGACY_TYPES.has(100) && !LEASHABLE_LEGACY_TYPES.has(54));

// ---- 2. fences and target lists --------------------------------------------
{
  const s = makeServer();
  s.setBlock(5, 64, 5, 85 << 4); // oak fence
  s.setBlock(6, 64, 5, 107 << 4); // oak fence gate
  s.setBlock(7, 64, 5, 113 << 4); // nether brick fence
  s.setBlock(8, 64, 5, 1 << 4); // stone
  s.setBlock(9, 64, 5, 188 << 4); // spruce fence (legacy id)
  s.setBlock(11, 64, 5, 183 << 4); // spruce fence gate (legacy id)
  ok('oak fence is a fence', isFenceAt263(s, 5, 64, 5));
  ok('fence gate is not a fence', !isFenceAt263(s, 6, 64, 5));
  ok('nether brick fence is a fence', isFenceAt263(s, 7, 64, 5));
  ok('stone is not a fence', !isFenceAt263(s, 8, 64, 5));
  ok('spruce fence (id 188) is a fence', isFenceAt263(s, 9, 64, 5));
  ok('spruce fence gate (id 183) is not a fence', !isFenceAt263(s, 11, 64, 5));
  ok('air is not a fence', !isFenceAt263(s, 10, 64, 5));

  const pig = addMob(s, 2001, 90, 1, 64, 1);
  const horse = addMob(s, 2002, 100, 2, 64, 1);
  const zombie = addMob(s, 2003, 54, 3, 64, 1);
  const boat = addBoat(s, 3001, 4, 64, 1);
  const list = leashableTargets263(s);
  const ids = list.map((t) => t.kind + ':' + t.id).sort();
  ok('leashable targets: pig, horse and boat (not zombie)', JSON.stringify(ids) === JSON.stringify(['boat:3001', 'mob:2001', 'mob:2002']), JSON.stringify(ids));
  ok('asLeashTarget263 finds a mob object', asLeashTarget263(s, pig).id === 2001);
  ok('asLeashTarget263 finds a boat by id', asLeashTarget263(s, 3001).kind === 'boat');
  ok('asLeashTarget263 refuses a zombie', asLeashTarget263(s, zombie) === null);
}

// ---- 3. lead on mob/boat: leash to player, release drops a lead ------------
{
  const s = makeServer();
  const pig = addMob(s, 2001, 90, 1.5, 64, 0.5);
  const r1 = useLeadOnTarget263(s, pig, LEAD_STACK);
  ok('lead on nearby pig attaches it to the player', r1.handled && r1.action === 'leashed' && pig.leashHolder && pig.leashHolder.type === 'player', JSON.stringify(r1));
  const link = s.sent.find((p) => p.name === 'attach_entity' && p.leash);
  ok('leash link packet: entityId pig, vehicleId player 1, leash true', !!link && link.entityId === 2001 && link.vehicleId === 1 && link.leash === true, JSON.stringify(link));
  ok('lead tied sound played', s.sent.some((p) => p.name === 'named_sound_effect' && p.soundName === 'item.lead.tied'));
  ok('playerLeashedTargets sees the pig', playerLeashedTargets263(s).some((t) => t.id === 2001));
  ok('lead item is not consumed', LEAD_STACK.count === 1);

  // second use releases it and drops one lead
  s.sent.length = 0; s.drops.length = 0;
  const r2 = useLeadOnTarget263(s, pig, LEAD_STACK);
  ok('lead on player-leashed pig releases it', r2.handled && r2.action === 'released' && pig.leashHolder === null, JSON.stringify(r2));
  const clear = s.sent.find((p) => p.name === 'attach_entity' && p.leash);
  ok('release sends link clear (vehicleId 0)', !!clear && clear.entityId === 2001 && clear.vehicleId === 0, JSON.stringify(clear));
  ok('release drops exactly one lead', s.drops.length === 1 && s.drops[0].item.id === (leadRow ? leadRow.id : 420), JSON.stringify(s.drops));
  ok('release plays item.lead.untied', s.sent.some((p) => p.name === 'named_sound_effect' && p.soundName === 'item.lead.untied'));

  // too far
  const far = addMob(s, 2004, 91, 100.5, 64, 0.5);
  const r3 = useLeadOnTarget263(s, far, LEAD_STACK);
  ok('lead on a mob beyond 12 blocks is refused', !r3.handled && r3.action === 'too_far' && !far.leashHolder, JSON.stringify(r3));
  // zombie refused even when close
  const z = addMob(s, 2005, 54, 1.5, 64, 0.5);
  ok('lead on a zombie is refused', !useLeadOnTarget263(s, z, LEAD_STACK).handled && !z.leashHolder);
  // boat to player
  const boat = addBoat(s, 3001, 1.5, 64, 0.5);
  const rb = useLeadOnTarget263(s, { kind: 'boat', id: 3001, entity: boat }, LEAD_STACK);
  ok('lead leashes a boat to the player', rb.handled && rb.action === 'leashed' && boat.leashHolder && boat.leashHolder.type === 'player', JSON.stringify(rb));
  // non-lead stack does nothing
  const r4 = useLeadOnTarget263(s, pig, STONE);
  ok('non-lead stack is ignored', !r4.handled && !pig.leashHolder);
}

// ---- 4. bind player-leashed mobs/boats to a fence knot ---------------------
{
  const s = makeServer();
  s.setBlock(5, 64, 5, 85 << 4); // fence
  s.setBlock(6, 64, 6, 1 << 4); // stone (not a fence)
  s.pos = { x: 5.5, y: 64, z: 5.5 };
  const pig = addMob(s, 2001, 90, 5.5, 64, 5.5, { leashHolder: { type: 'player' } });
  const boat = addBoat(s, 3001, 6.5, 64, 5.5, { leashHolder: { type: 'player' } });
  const farPig = addMob(s, 2002, 91, 30.5, 64, 5.5, { leashHolder: { type: 'player' } });
  const freePig = addMob(s, 2003, 91, 5.5, 64, 6.5); // not leashed to the player
  const zombie = addMob(s, 2004, 54, 5.5, 64, 5.5); // hostile: cannot be leashed

  ok('lead on a non-fence block does not bind', !useLeadOnFence263(s, 6, 64, 6, LEAD_STACK));
  ok('lead on fence binds player-leashed mobs and boats', useLeadOnFence263(s, 5, 64, 5, LEAD_STACK));
  const knot = fenceKnotAt263(s, 5, 64, 5);
  ok('knot created at the fence cell', !!knot && knot.x === 5 && knot.y === 64 && knot.z === 5 && Number.isInteger(knot.eid), JSON.stringify(knot));
  const spawn = s.sent.find((p) => p.name === 'spawn_entity' && p.entityId === knot.eid);
  ok('knot spawn packet: type 77 + 26.3 id 77 name + 0.375x0.5', !!spawn && spawn.type === 77 &&
    spawn.name263 === 'minecraft:leash_knot' && spawn.entity263.id === 77 && spawn.entity263.name === 'leash_knot' &&
    spawn.entity263.width === 0.375 && spawn.entity263.height === 0.5, JSON.stringify(spawn));
  ok('knot spawn packet position: block centre X/Z, OFFSET_Y 0.375', !!spawn &&
    spawn.x === 5.5 && spawn.y === 64.375 && spawn.z === 5.5, JSON.stringify(spawn && { x: spawn.x, y: spawn.y, z: spawn.z }));
  ok('pig attached to the fence knot', pig.leashHolder && pig.leashHolder.type === 'fence' && pig.leashHolder.x === 5 && pig.leashHolder.y === 64 && pig.leashHolder.z === 5);
  ok('boat attached to the fence knot', boat.leashHolder && boat.leashHolder.type === 'fence' && boat.leashHolder.x === 5);
  const pigLink = s.sent.find((p) => p.name === 'attach_entity' && p.leash && p.entityId === 2001);
  const boatLink = s.sent.find((p) => p.name === 'attach_entity' && p.leash && p.entityId === 3001);
  ok('pig + boat link packets point at the knot entity id', !!pigLink && pigLink.vehicleId === knot.eid && !!boatLink && boatLink.vehicleId === knot.eid, JSON.stringify([pigLink, boatLink]));
  ok('player-leashed pig outside the 32-block cube keeps its player leash', farPig.leashHolder && farPig.leashHolder.type === 'player');
  ok('unleashed pig is not bound', !freePig.leashHolder);
  ok('zombie (not leashable) is not bound', !zombie.leashHolder);
  ok('fenceLeashedTargets lists pig + boat', fenceLeashedTargets263(s, 5, 64, 5).map((t) => t.id).sort().join(',') === '2001,3001');
  ok('lead tied sound played at the fence', s.sent.some((p) => p.name === 'named_sound_effect' && p.soundName === 'item.lead.tied'));
  // binding with no player-leashed entities does nothing
  const s2 = makeServer();
  s2.setBlock(5, 64, 5, 85 << 4);
  ok('fence bind without player-leashed entities returns false and creates no knot', !useLeadOnFence263(s2, 5, 64, 5, LEAD_STACK) && !s2.leashKnots);
  // reuse an existing knot
  s.sent.length = 0;
  const pig2 = addMob(s, 2005, 90, 5.5, 64, 5.5, { leashHolder: { type: 'player' } });
  ok('second bind reuses the existing knot', useLeadOnFence263(s, 5, 64, 5, LEAD_STACK) && fenceKnotAt263(s, 5, 64, 5) === knot &&
    !s.sent.some((p) => p.name === 'spawn_entity' && p.type === 77));
  ok('second pig attached to the same knot', pig2.leashHolder && pig2.leashHolder.type === 'fence');
  // distance check: a player-leashed entity further than 12 from the fence is skipped
  const s3 = makeServer();
  s3.setBlock(5, 64, 5, 85 << 4);
  const edge = addMob(s3, 2010, 90, 16.5, 64, 5.5, { leashHolder: { type: 'player' } }); // 11 blocks from fence centre? 16.5-5.5=11 -> kept
  const tooFar = addMob(s3, 2011, 90, 19.5, 64, 5.5, { leashHolder: { type: 'player' } }); // 14 blocks -> skipped
  ok('bind respects the 12-block attach limit for a 32-cube victim', useLeadOnFence263(s3, 5, 64, 5, LEAD_STACK) &&
    edge.leashHolder && edge.leashHolder.type === 'fence' && tooFar.leashHolder && tooFar.leashHolder.type === 'player', JSON.stringify([edge.leashHolder, tooFar.leashHolder]));
}

// ---- 5. tick: snap, break fence, empty knot removal ------------------------
{
  const s = makeServer();
  s.setBlock(5, 64, 5, 85 << 4);
  s.pos = { x: 5.5, y: 64, z: 5.5 };
  const pig = addMob(s, 2001, 90, 5.5, 64, 5.5, { leashHolder: { type: 'player' } });
  const boat = addBoat(s, 3001, 6.5, 64, 5.5, { leashHolder: { type: 'player' } });
  useLeadOnFence263(s, 5, 64, 5, LEAD_STACK);
  const knot = fenceKnotAt263(s, 5, 64, 5);
  s.sent.length = 0; s.drops.length = 0;
  let st = tickLeash263(s);
  ok('tick keeps leashes within 12 blocks', st.checked === 2 && st.snapped === 0 && st.knotsRemoved === 0 && pig.leashHolder && boat.leashHolder, JSON.stringify(st));

  // move the pig beyond 12 -> snaps, drops a lead, plays item.lead.break
  pig.x = 30.5;
  s.sent.length = 0; s.drops.length = 0;
  st = tickLeash263(s);
  ok('tick snaps a leash past 12 blocks', st.snapped === 1 && pig.leashHolder === null, JSON.stringify(st));
  ok('snap drops a lead item', s.drops.length === 1 && s.drops[0].item.id === (leadRow ? leadRow.id : 420), JSON.stringify(s.drops));
  ok('snap plays item.lead.break', s.sent.some((p) => p.name === 'named_sound_effect' && p.soundName === 'item.lead.break'));
  ok('snap sends a clear link for the pig', s.sent.some((p) => p.name === 'attach_entity' && p.leash && p.entityId === 2001 && p.vehicleId === 0));
  ok('boat stays leashed after the pig snaps', !!boat.leashHolder && boat.leashHolder.type === 'fence');

  // break the fence -> boat leash releases and drops a lead; knot removed
  s.setBlock(5, 64, 5, 0);
  s.sent.length = 0; s.drops.length = 0;
  st = tickLeash263(s);
  ok('fence removed releases the boat', boat.leashHolder === null && st.released === 1, JSON.stringify(st));
  ok('fence removal drops the lead', s.drops.length === 1 && s.drops[0].item.id === (leadRow ? leadRow.id : 420));
  ok('fence removal clears the leash silently (no sound)', !s.sent.some((p) => p.name === 'named_sound_effect'), JSON.stringify(s.sent.filter((p) => p.name === 'named_sound_effect')));
  ok('empty knot is removed and its entity destroyed', !fenceKnotAt263(s, 5, 64, 5) && s.sent.some((p) => p.name === 'entity_destroy' && p.entityIds.includes(knot.eid)), JSON.stringify(st));
}

// ---- 6. shears cut leashes and drop leads ----------------------------------
{
  const s = makeServer();
  s.setBlock(5, 64, 5, 85 << 4);
  s.pos = { x: 5.5, y: 64, z: 5.5 };
  const pig = addMob(s, 2001, 90, 5.5, 64, 5.5, { leashHolder: { type: 'player' } });
  const boat = addBoat(s, 3001, 6.5, 64, 5.5, { leashHolder: { type: 'player' } });
  useLeadOnFence263(s, 5, 64, 5, LEAD_STACK);
  const knot = fenceKnotAt263(s, 5, 64, 5);
  ok('shears on a leashed pig cuts it and drops a lead', (() => {
    s.drops.length = 0; s.sent.length = 0;
    const n = cutLeash263(s, pig, SHEARS);
    return n === 1 && pig.leashHolder === null && s.drops.length === 1 && s.sent.some((p) => p.name === 'attach_entity' && p.leash && p.vehicleId === 0);
  })());
  ok('non-shears stack does not cut', cutLeash263(s, boat, LEAD_STACK) === 0 && boat.leashHolder);
  s.drops.length = 0; s.sent.length = 0;
  const n = cutLeash263(s, { kind: 'knot', x: 5, y: 64, z: 5 }, SHEARS);
  ok('shears on the knot releases all remaining leashes', n === 1 && boat.leashHolder === null && s.drops.length === 1, String(n));
  ok('shears on the knot removes and destroys the knot', !fenceKnotAt263(s, 5, 64, 5) && s.sent.some((p) => p.name === 'entity_destroy' && p.entityIds.includes(knot.eid)));
}

// ---- 7. spawn replay, persistence, NBT -------------------------------------
{
  const s = makeServer();
  s.setBlock(5, 64, 5, 85 << 4);
  s.pos = { x: 5.5, y: 64, z: 5.5 };
  const pig = addMob(s, 2001, 90, 5.5, 64, 5.5, { leashHolder: { type: 'player' } });
  const boat = addBoat(s, 3001, 6.5, 64, 5.5, { leashHolder: { type: 'player' } });
  useLeadOnFence263(s, 5, 64, 5, LEAD_STACK);
  const knot = fenceKnotAt263(s, 5, 64, 5);
  const packedKnots = packLeashKnots263(s);
  ok('packLeashKnots263 -> [{x,y,z}]', JSON.stringify(packedKnots) === JSON.stringify([{ x: 5, y: 64, z: 5 }]), JSON.stringify(packedKnots));
  const packedLinks = packLeashLinks263(s);
  ok('packLeashLinks263 includes mob and boat fence holders', packedLinks.length === 2 &&
    packedLinks.some((l) => l.kind === 'mob' && l.id === 2001 && l.holder.type === 'fence') &&
    packedLinks.some((l) => l.kind === 'boat' && l.id === 3001 && l.holder.type === 'fence'), JSON.stringify(packedLinks));
  // simulate save/load: reset knots + eids + holders
  const savedLinks = JSON.parse(JSON.stringify(packedLinks));
  const savedKnots = JSON.parse(JSON.stringify(packedKnots));
  s.leashKnots = new Map();
  pig.leashHolder = null; boat.leashHolder = null;
  loadLeashKnots263(s, savedKnots);
  ok('loadLeashKnots263 rebuilds the Map with no eids', s.leashKnots.size === 1 && fenceKnotAt263(s, 5, 64, 5).eid === null);
  const applied = loadLeashLinks263(s, savedLinks);
  ok('loadLeashLinks263 restores mob + boat holders', applied === 2 && pig.leashHolder.type === 'fence' && boat.leashHolder.type === 'fence');
  s.sent.length = 0;
  const n = spawnLeashKnots263(s);
  const knot2 = fenceKnotAt263(s, 5, 64, 5);
  ok('spawnLeashKnots263 assigns an eid and emits the knot spawn', n === 1 && Number.isInteger(knot2.eid) &&
    s.sent.some((p) => p.name === 'spawn_entity' && p.entityId === knot2.eid && p.type === 77 && p.name263 === 'minecraft:leash_knot'));
  ok('spawnLeashKnots263 re-sends both links', s.sent.filter((p) => p.name === 'attach_entity' && p.leash).length === 2);
  ok('leashKnotEntity263 replay emits only links when knots exist', spawnLeashLinks263(s) === 2);
  const nbt = leashKnotNbt263(knot2);
  ok('leashKnotNbt263 gives the 26.3 entity id and OFFSET_Y 0.375 pos', nbt.id === 'minecraft:leash_knot' &&
    JSON.stringify(nbt.Pos) === JSON.stringify([5.5, 64.375, 5.5]) && JSON.stringify(nbt.blockPos) === JSON.stringify([5, 64, 5]), JSON.stringify(nbt));
  // player-held leash pack/load
  const s2 = makeServer();
  const p2 = addMob(s2, 2100, 90, 1, 64, 1, { leashHolder: { type: 'player' } });
  const l2 = packLeashLinks263(s2);
  p2.leashHolder = null;
  ok('player holder round trips through pack/load links', loadLeashLinks263(s2, l2) === 1 && p2.leashHolder.type === 'player');
  // rules.doEntityDrops false suppresses the lead drop on snap
  const s3 = makeServer();
  s3.rules.doEntityDrops = false;
  const p3 = addMob(s3, 2200, 90, 100, 64, 1, { leashHolder: { type: 'player' } });
  tickLeash263(s3);
  ok('doEntityDrops false snaps the leash without a lead drop', p3.leashHolder === null && s3.drops.length === 0);
}

// ---- 8. removeLeashKnot263 + pack round trip of empty state ----------------
{
  const s = makeServer();
  s.setBlock(5, 64, 5, 85 << 4);
  const pig = addMob(s, 2001, 90, 5.5, 64, 5.5, { leashHolder: { type: 'player' } });
  s.pos = { x: 5.5, y: 64, z: 5.5 };
  useLeadOnFence263(s, 5, 64, 5, LEAD_STACK);
  const knot = fenceKnotAt263(s, 5, 64, 5);
  s.sent.length = 0; s.drops.length = 0;
  const n = removeLeashKnot263(s, 5, 64, 5, { dropLeads: true, sound: true });
  ok('removeLeashKnot263 releases attached targets and drops leads', n === 1 && pig.leashHolder === null && s.drops.length === 1 && !fenceKnotAt263(s, 5, 64, 5));
  ok('removeLeashKnot263 destroys the knot entity and plays a sound', s.sent.some((p) => p.name === 'entity_destroy' && p.entityIds.includes(knot.eid)) &&
    s.sent.some((p) => p.name === 'named_sound_effect' && p.soundName === 'item.lead.untied'));
  ok('empty pack helpers', packLeashKnots263(s).length === 0 && packLeashLinks263(s).length === 0 && loadLeashLinks263(s, []) === 0);
  ok('default pack helper handles servers without leashKnots', packLeashKnots263({}) .length === 0);
}

// ---- 9. real per-entity 26.3 canBeLeashed rules ----------------------------
{
  const s = makeServer();
  const mk = (id, type, extra = {}) => addMob(s, id, type, 1.5, 64, 0.5, extra);
  const can = (type, extra = {}) => mobCanBeLeashed263({ id: 900 + type, type, health: 10, ...extra });
  ok('mobNameOf263 resolves legacy type ids through the 26.3 mob table',
    mobNameOf263({ type: 90 }) === 'pig' && mobNameOf263({ type: 118 }) === 'zombie_horse' &&
    mobNameOf263({ type: 138 }) === 'hoglin' && mobNameOf263({ type: 158 }) === 'zombie_nautilus');
  ok('Mob.canBeLeashed default: Enemy hostile mobs refuse a lead',
    !can(54) && !can(50) && !can(51) && !can(58) && !can(56) && !can(68) && !can(64) && !can(63) && !can(126) && !can(155) &&
    !can(144) && !can(145) && !can(157) && ENEMY_MOBS263.has('zombie') && ENEMY_MOBS263.has('piglin'));
  ok('passive, ambient and golem/animal mobs are leashable',
    can(90) && can(91) && can(92) && can(93) && can(97) && can(98) && can(99) && can(120) && can(154) &&
    can(121) && can(122) && can(124) && can(130) && can(134) && can(137) && can(149) && can(65) && can(100) && can(116));
  ok('WaterAnimal.canBeLeashed false for fish/tadpole; Squid/GlowSquid/Axolotl/Dolphin/Nautilus true',
    !can(105) && !can(106) && !can(107) && !can(108) && !can(152) &&
    can(94) && can(136) && can(123) && can(109) && can(141));
  ok('Wolf.canBeLeashed = !isAngry()', can(95) && !can(95, { angry: true }) && !can(95, { anger: 400 }));
  ok('Hoglin overrides canBeLeashed true although it implements Enemy', can(138));
  ok('ZombieHorse.canBeLeashed = isTamed() || !isMobControlled()',
    can(118) && !can(118, { passenger: { type: 54 } }) && can(118, { tame: true, passenger: { type: 54 } }) &&
    !can(118, { mobControlled: true }));
  ok('CamelHusk.canBeLeashed = !isMobControlled()', can(128) && !can(128, { passenger: { type: 54 } }) && !can(128, { mobControlled: true }));
  ok('ZombieNautilus.canBeLeashed = !isAggravated() && !isMobControlled()',
    can(158) && !can(158, { angry: true }) && !can(158, { target: 55 }) && !can(158, { passenger: { type: 54 } }));
  ok('explicit canBeLeashed override is honoured', !can(90, { canBeLeashed: () => false }) && can(54, { canBeLeashed: () => true }));
  // target list and lead interaction use the per-entity rule
  const zombie = mk(3001, 54), pig = mk(3002, 90), hog = mk(3003, 138), angryWolf = mk(3004, 95, { anger: 400 });
  const fish = mk(3005, 105), ghast = mk(3006, 56);
  const ids = leashableTargets263(s).filter((t) => t.kind === 'mob').map((t) => t.id).sort((a, b) => a - b);
  ok('leashableTargets uses per-entity rules (hoglin/pig kept; zombie/angry wolf/fish/ghast refused)',
    ids.includes(3002) && ids.includes(3003) && !ids.includes(3001) && !ids.includes(3004) && !ids.includes(3005) && !ids.includes(3006), JSON.stringify(ids));
  ok('useLeadOnTarget refuses a zombie and an angry wolf, accepts a hoglin',
    useLeadOnTarget263(s, zombie, LEAD_STACK).action === 'none' && useLeadOnTarget263(s, angryWolf, LEAD_STACK).action === 'none' &&
    useLeadOnTarget263(s, hog, LEAD_STACK).action === 'leashed' && hog.leashHolder?.type === 'player', JSON.stringify(hog.leashHolder));
  ok('canBeLeashed263 accepts a target descriptor/id and refuses non-leashable',
    canBeLeashed263(s, pig) && canBeLeashed263(s, 3002) && !canBeLeashed263(s, zombie) && !canBeLeashed263(s, 3001));
}

// ---- 10. real 26.3 quad leash + per-entity distances ----------------------
{
  const tgt = (type, extra = {}) => ({ kind: 'mob', id: 1, entity: { id: 1, type, health: 10, width: 1, height: 1, ...extra } });
  ok('AbstractHorse family supports quad leash; Llama and non-horses do not',
    supportQuadLeash263(tgt(100)) && supportQuadLeash263(tgt(148)) && supportQuadLeash263(tgt(118)) &&
    supportQuadLeash263(tgt(119)) && supportQuadLeash263(tgt(140)) && supportQuadLeash263(tgt(127)) && supportQuadLeash263(tgt(128)) &&
    !supportQuadLeash263(tgt(116)) && !supportQuadLeash263(tgt(153)) && !supportQuadLeash263(tgt(90)) &&
    !supportQuadLeash263({ kind: 'boat', entity: { width: 1.375, height: 0.5625 } }) && QUAD_LEASH_MOBS263.size === 7);
  const nearV = (a, b, e = 1e-9) => Math.abs(a - b) <= e;
  const horse = { kind: 'mob', id: 1, entity: { type: 100, x: 0, y: 0, z: 0, width: 1.3964844, height: 1.6, yaw: 0 } };
  const ho = getQuadLeashOffsets263(horse);
  const w = 1.3964844, lr = 0.23 * w, fb = 0.52 * w, fo = 0.04 * w, hh = 0.87 * 1.6;
  ok('Horse AbstractHorse quad offsets (0.04,0.52,0.23,0.87)', ho.length === 4 &&
    nearV(ho[0][0], -lr) && nearV(ho[0][1], hh) && nearV(ho[0][2], fb + fo) &&
    nearV(ho[1][2], -fb + fo) && nearV(ho[2][0], lr) && nearV(ho[3][2], fb + fo));
  const camel = getQuadLeashOffsets263({ kind: 'mob', entity: { type: 127, width: 1.7, height: 2.375, yaw: 0 } });
  ok('Camel quad offsets override (0.02,0.48,0.25,0.82)', nearV(camel[0][0], -0.25 * 1.7) &&
    nearV(camel[0][1], 0.82 * 2.375) && nearV(camel[0][2], 0.48 * 1.7 + 0.02 * 1.7));
  const zh = getQuadLeashOffsets263({ kind: 'mob', entity: { type: 118, width: 1.3964844, height: 1.6, yaw: 0 } });
  ok('ZombieHorse quad offsets override (0.04,0.41,0.18,0.73)', nearV(zh[0][0], -0.18 * w) &&
    nearV(zh[0][1], 0.73 * 1.6) && nearV(zh[0][2], 0.41 * w + 0.04 * w));
  ok('HappyGhast supports quad leash as holder; player and fence do not',
    supportQuadLeashAsHolder263({ type: 'happy_ghast' }) &&
    supportQuadLeashAsHolder263({ type: 'mob', entity: { type: 135 } }) &&
    !supportQuadLeashAsHolder263({ type: 'player' }) && !supportQuadLeashAsHolder263({ type: 'fence', x: 1, y: 64, z: 1 }));
  const hoffs = getQuadLeashHolderOffsets263({ type: 'happy_ghast', width: 4, height: 4 });
  ok('HappyGhast holder offsets (-0.03125,0.4375,0.46875,0.03125)', hoffs.length === 4 &&
    nearV(hoffs[0][0], -0.46875 * 4) && nearV(hoffs[0][1], 0.03125 * 4) &&
    nearV(hoffs[0][2], 0.4375 * 4 + -0.03125 * 4) && nearV(hoffs[2][2], -0.4375 * 4 + -0.03125 * 4));
  ok('per-entity leash distances: HappyGhast snap 16 / elastic 10, horse defaults 12 / 6',
    leashSnapDistance263(tgt(135)) === 16 && leashElasticDistance263(tgt(135)) === 10 &&
    leashSnapDistance263(tgt(100)) === 12 && leashElasticDistance263(tgt(100)) === 6);
  // Quad spring uses four shared attachment points and 0.25 scale.
  const s = makeServer();
  const ent = { id: 7, type: 100, x: 0.5, y: 64, z: 0.5, width: 1.3964844, height: 1.6, yaw: 0, health: 10, vx: 0, vy: 0, vz: 0 };
  const holder = { type: 'happy_ghast', x: 20.5, y: 64, z: 0.5, width: 4, height: 4, yaw: 0 };
  const info = leashAttachmentInfo263({ kind: 'mob', id: 7, entity: ent }, s, holder);
  ok('quad attachment info reports quad mode and 0.25 scale', info && info.quad === true && info.quadScale === 0.25);
  const sq = applyLeashSpring263(s, { kind: 'mob', id: 7, entity: ent }, holder, [0, 0, 0]);
  ok('quad spring applies all four shared points and scales force by 0.25', sq.applied && sq.quad === true && sq.appliedPoints === 4 &&
    sq.force[0] > 0 && sq.force[1] > 0 && sq.force[2] === 0, JSON.stringify(sq));
  const sPlayer = makeServer();
  sPlayer.pos = { x: 20.5, y: 64, z: 0.5, yaw: 0 };
  const ent2 = { id: 8, type: 100, x: 0.5, y: 64, z: 0.5, width: 1.3964844, height: 1.6, yaw: 0, health: 10, vx: 0, vy: 0, vz: 0 };
  const sp = applyLeashSpring263(sPlayer, { kind: 'mob', id: 8, entity: ent2 }, { type: 'player' }, [0, 0, 0]);
  ok('player holder stays single-point (no quad)', sp.applied && sp.quad === false && sp.appliedPoints === 1,
    JSON.stringify({ quad: sp.quad, pts: sp.appliedPoints }));
}

// ---- 11. persisted holder types: player, fence, mob, boat, happy ghast ----
{
  const s = makeServer();
  const pig = addMob(s, 4001, 90, 1, 64, 1);
  const cow = addMob(s, 4002, 92, 2, 64, 1);
  const sheep = addMob(s, 4003, 91, 3, 64, 1);
  const ghast = addMob(s, 4004, 135, 8, 64, 1, { width: 4, height: 4, health: 20, uuid: ['ghast-uuid-a', 'ghast-uuid-b'] });
  const boat = addBoat(s, 5001, 4, 64, 1, { entityName: 'oak_boat' });

  const nPlayer = normalizeLeashHolder263({ type: 'player' }, s);
  const nFence = normalizeLeashHolder263({ type: 'fence', x: 1.9, y: 64.2, z: 3.7 }, s);
  const nMob = normalizeLeashHolder263({ type: 'mob', id: 4002 }, s);
  const nGhast = normalizeLeashHolder263(ghast, s);
  const nBoat = normalizeLeashHolder263({ type: 'boat', id: 5001 }, s);
  ok('normalizeLeashHolder keeps player/fence forms exact', nPlayer.type === 'player' && JSON.stringify(nFence) === JSON.stringify({ type: 'fence', x: 1, y: 64, z: 3 }));
  ok('normalizeLeashHolder resolves live mob/boat/happy ghast holders with id, kind, name, UUID and geometry',
    nMob.type === 'mob' && nMob.kind === 'mob' && nMob.id === 4002 && nMob.name === 'cow' && nMob.x === 2 &&
    nBoat.type === 'boat' && nBoat.kind === 'boat' && nBoat.id === 5001 && nBoat.name === 'oak_boat' &&
    nGhast.type === 'happy_ghast' && nGhast.kind === 'mob' && nGhast.id === 4004 && nGhast.name === 'happy_ghast' &&
    Array.isArray(nGhast.uuid) && nGhast.uuid[0] === 'ghast-uuid-a' && nGhast.width === 4 && nGhast.height === 4,
    JSON.stringify({ nMob, nBoat, nGhast }));

  ok('setLeashHolder263 attaches a mob holder and sends its real holder entity id', (() => {
    s.sent.length = 0;
    const okSet = setLeashHolder263(s, pig, cow);
    const link = s.sent.find((p) => p.name === 'attach_entity' && p.leash && p.entityId === 4001);
    return okSet && pig.leashHolder?.type === 'mob' && pig.leashHolder.id === 4002 && link && link.vehicleId === 4002;
  })());
  ok('setLeashHolder263 attaches a happy ghast holder and boat target', (() => {
    s.sent.length = 0;
    const sh = setLeashHolder263(s, sheep, ghast);
    const sb = setLeashHolder263(s, { kind: 'boat', id: 5001, entity: boat }, ghast);
    const sheepLink = s.sent.find((p) => p.name === 'attach_entity' && p.leash && p.entityId === 4003);
    const boatLink = s.sent.find((p) => p.name === 'attach_entity' && p.leash && p.entityId === 5001);
    return sh && sb && sheep.leashHolder?.type === 'happy_ghast' && sheep.leashHolder.id === 4004 &&
      boat.leashHolder?.type === 'happy_ghast' && boat.leashHolder.id === 4004 &&
      sheepLink && sheepLink.vehicleId === 4004 && boatLink && boatLink.vehicleId === 4004;
  })());
  ok('leashHolderKey differs for player, fence and entity holders',
    leashHolderKey263({ type: 'player' }) !== leashHolderKey263({ type: 'mob', id: 4002 }) &&
    leashHolderKey263({ type: 'mob', id: 4002 }) === leashHolderKey263({ type: 'mob', id: 4002 }) &&
    leashHolderKey263({ type: 'fence', x: 1, y: 64, z: 3 }) === 'f1,64,3');

  const packed = JSON.parse(JSON.stringify(packLeashLinks263(s)));
  const byId = new Map(packed.map((r) => [r.kind + ':' + r.id, r]));
  ok('packLeashLinks263 stores mob, boat and happy ghast holders with persisted fields',
    byId.get('mob:4001')?.holder.type === 'mob' && byId.get('mob:4001').holder.id === 4002 &&
    byId.get('mob:4003')?.holder.type === 'happy_ghast' && byId.get('mob:4003').holder.id === 4004 &&
    byId.get('boat:5001')?.holder.type === 'happy_ghast' && byId.get('boat:5001').holder.id === 4004 &&
    Array.isArray(byId.get('mob:4003').holder.uuid), JSON.stringify(packed));
  pig.leashHolder = null; sheep.leashHolder = null; boat.leashHolder = null;
  const applied = loadLeashLinks263(s, packed);
  ok('loadLeashLinks263 restores every holder type and resolves live holder snapshots',
    applied === 3 && pig.leashHolder.type === 'mob' && pig.leashHolder.id === 4002 &&
    sheep.leashHolder.type === 'happy_ghast' && sheep.leashHolder.id === 4004 &&
    boat.leashHolder.type === 'happy_ghast' && boat.leashHolder.id === 4004,
    JSON.stringify({ applied, pig: pig.leashHolder, sheep: sheep.leashHolder, boat: boat.leashHolder }));
  const restoredGhast = restoreLeashHolder263({ type: 'happy_ghast', kind: 'mob', id: 4004, uuid: ['ghast-uuid-a', 'ghast-uuid-b'] }, s);
  ok('restoreLeashHolder263 resolves a happy ghast holder from its persisted UUID when the id changes',
    restoredGhast && restoredGhast.type === 'happy_ghast' && restoredGhast.id === 4004 && restoredGhast.width === 4,
    JSON.stringify(restoredGhast));
}

// ---- 12. happy ghast holder metadata, spring and release rules -------------
{
  const s = makeServer();
  const horse = addMob(s, 9001, 100, 0, 64, 0, { width: 1.3964844, height: 1.6, health: 10, vx: 0, vy: 0, vz: 0 });
  const ghast = addMob(s, 9002, 135, 8, 64, 0, { width: 4, height: 4, health: 20 });
  setLeashHolder263(s, horse, ghast);
  s.sent.length = 0;
  const st = tickLeash263(s);
  const metaIdx = mobMetaIndex263(ghast, 'is_leash_holder');
  const metaPkt = s.sent.filter((p) => p.name === 'entity_metadata' && p.entityId === ghast.id).pop();
  ok('tickLeash calls HappyGhast.notifyLeashHolder -> leashHolderTime 5 and IS_LEASH_HOLDER metadata',
    metaIdx >= 0 && ghast.leashHolderTime === 5 && ghast.isLeashHolder263 === true &&
    !!metaPkt && metaPkt.metadata[metaIdx] === true, JSON.stringify({ metaIdx, t: ghast.leashHolderTime, meta: metaPkt && metaPkt.metadata }));
  ok('happy ghast holder uses the quad spring and reports pulled', st.checked === 1 && st.pulled === 1 && st.snapped === 0, JSON.stringify(st));
  // 15 blocks > snap 12 but <= happy ghast snap 16 for a horse leashed to a
  // happy ghast holder? Snap distance belongs to the leashed entity here, so
  // use a HappyGhast target to check its own 16-block snap distance.
  const s2 = makeServer();
  const targetGhast = addMob(s2, 9010, 135, 0, 64, 0, { width: 4, height: 4, health: 20 });
  const holderCow = addMob(s2, 9011, 92, 15, 64, 0, { width: 0.9, height: 1.4 });
  setLeashHolder263(s2, targetGhast, holderCow);
  const st2 = tickLeash263(s2);
  ok('HappyGhast target keeps a 15-block entity leash (snap 16, not 12)', st2.snapped === 0 && targetGhast.leashHolder?.id === 9011, JSON.stringify(st2));
  holderCow.x = 25;
  const st3 = tickLeash263(s2);
  ok('HappyGhast target snaps past 16 blocks and drops a lead', st3.snapped === 1 && targetGhast.leashHolder === null && s2.drops.length === 1, JSON.stringify(st3));

  const sT = makeServer();
  const horseT = addMob(sT, 9020, 100, 0, 64, 0, { width: 1.3964844, height: 1.6, health: 10 });
  const ghastT = addMob(sT, 9021, 135, 2, 64, 0, { width: 4, height: 4, health: 20 });
  setLeashHolder263(sT, horseT, ghastT);
  tickLeash263(sT);
  clearLeash263(sT, horseT, { dropLead: false, sound: false });
  for (let i = 0; i < 5; i++) tickLeash263(sT);
  const metaIdxT = mobMetaIndex263(ghastT, 'is_leash_holder');
  const lastMeta = sT.sent.filter((p) => p.name === 'entity_metadata' && p.entityId === ghastT.id).pop();
  ok('HappyGhast.tick clears IS_LEASH_HOLDER after the 5-tick holder window',
    ghastT.leashHolderTime === 0 && ghastT.isLeashHolder263 === false && lastMeta && lastMeta.metadata[metaIdxT] === false,
    JSON.stringify({ t: ghastT.leashHolderTime, flag: ghastT.isLeashHolder263, meta: lastMeta && lastMeta.metadata }));
  setLeashHolder263(sT, horseT, ghastT);
  ghastT.health = 0;
  sT.drops.length = 0;
  tickLeash263(sT);
  ok('a removed/dead entity holder drops the leashed entity\'s lead', horseT.leashHolder === null && sT.drops.length === 1, JSON.stringify({ h: horseT.leashHolder, drops: sT.drops.length }));
}

// ---- 13. delayed entity holder resolution and sneak entity-to-entity leash -
{
  const s = makeServer();
  const horse = addMob(s, 9101, 100, 0, 64, 0, { width: 1.3964844, height: 1.6 });
  const rows = [{ kind: 'mob', id: 9101, holder: { type: 'happy_ghast', kind: 'mob', id: 9199, uuid: ['u', 'v'], name: 'happy_ghast', x: 0, y: 64, z: 0, width: 4, height: 4 } }];
  ok('loadLeashLinks263 keeps an unresolved entity holder descriptor for later resolution',
    loadLeashLinks263(s, rows) === 1 && horse.leashHolder?.type === 'happy_ghast' && horse.leashHolder.id === 9199 && horse.leashHolder.uuid[1] === 'v');
  const st = tickLeash263(s);
  ok('unresolved holder waits instead of snapping immediately', st.checked === 1 && st.snapped === 0 && horse.leashHolder?.id === 9199 && horse.leashUnresolvedTicks === 1, JSON.stringify(st));
  const ghast = addMob(s, 9199, 135, 0, 64, 0, { width: 4, height: 4, health: 20 });
  s.sent.length = 0;
  const stResolved = tickLeash263(s);
  ok('delayed holder resolves when the entity loads and clears the resolution counter',
    horse.leashUnresolvedTicks === 0 && horse.leashHolder?.id === 9199 && stResolved.checked === 1 && ghast.isLeashHolder263 === true, JSON.stringify(stResolved));

  // Unresolved holder past 100 ticks drops its lead (Leashable.restoreLeashFromSave).
  const s2 = makeServer();
  const pig2 = addMob(s2, 9110, 90, 0, 64, 0);
  loadLeashLinks263(s2, [{ kind: 'mob', id: 9110, holder: { type: 'mob', kind: 'mob', id: 9999, name: 'cow' } }]);
  for (let i = 0; i < 101; i++) tickLeash263(s2);
  ok('unresolved entity holder drops a lead after 100 ticks', pig2.leashHolder === null && s2.drops.length === 1, JSON.stringify({ h: pig2.leashHolder, drops: s2.drops.length }));

  const s3 = makeServer();
  const pig3 = addMob(s3, 9201, 90, 10.5, 64, 0.5, { leashHolder: { type: 'player' } });
  const sheep3 = addMob(s3, 9202, 91, 9.5, 64, 0.5, { leashHolder: { type: 'player' } });
  const cow3 = addMob(s3, 9203, 92, 10, 64, 0.5);
  s3.sneaking = true;
  s3.sent.length = 0;
  const r = useLeadOnTarget263(s3, cow3, LEAD_STACK);
  const links = s3.sent.filter((p) => p.name === 'attach_entity' && p.leash);
  ok('sneak-use lead on a mob binds the player\'s leashed entities within 32 blocks to that mob',
    r.handled && r.action === 'leashed_to_entity' && r.count === 2 &&
    pig3.leashHolder?.type === 'mob' && pig3.leashHolder.id === 9203 && sheep3.leashHolder?.type === 'mob' && sheep3.leashHolder.id === 9203 &&
    links.length === 2 && links.every((l) => l.vehicleId === 9203), JSON.stringify({ r, p: pig3.leashHolder, s: sheep3.leashHolder, links }));
  ok('canHaveALeashAttachedTo263 enforces snap distance and rejects self',
    canHaveALeashAttachedTo263(s3, pig3, cow3) && !canHaveALeashAttachedTo263(s3, pig3, pig3));
}

// ---- 14. real component state for isMobControlled / isAggravated -----------
{
  const s = makeServer();
  addMob(s, 9301, 54, 0, 64, 0);
  ok('isMobControlled is firstPassenger instanceof Mob (player/boat/null are not Mob)',
    isMobControlled263({ firstPassenger: { type: 54 } }) &&
    isMobControlled263({ firstPassenger: { mob: true } }) &&
    !isMobControlled263({ firstPassenger: { kind: 'player' } }) &&
    !isMobControlled263({ firstPassenger: { kind: 'boat', entityName: 'oak_boat' } }) &&
    !isMobControlled263({ firstPassenger: null }));
  ok('live mob jockey rider id resolves through mobs.list; a missing rider id is not a Mob',
    isMobControlled263({ id: 9302, type: 118, rider: 9301 }, s) &&
    !isMobControlled263({ id: 9303, type: 118, rider: 99999 }, s) &&
    isMobControlled263({ id: 9304, type: 118, rider: 9301 }));
  ok('ZombieHorse.canBeLeashed = isTamed() || !isMobControlled() from real rider state',
    !mobCanBeLeashed263({ type: 118, health: 10, rider: 9301 }, s) &&
    mobCanBeLeashed263({ type: 118, health: 10, tame: true, rider: 9301 }, s) &&
    mobCanBeLeashed263({ type: 118, health: 10, firstPassenger: { kind: 'player' } }));
  ok('CamelHusk.canBeLeashed = !isMobControlled() from first passenger Mob check',
    !mobCanBeLeashed263({ type: 128, health: 10, firstPassenger: { type: 54 } }) &&
    mobCanBeLeashed263({ type: 128, health: 10, firstPassenger: { kind: 'player' } }));
  ok('ZombieNautilus.isAggravated reads real ANGRY_AT/ATTACK_TARGET memory state',
    isAggravated263({ memories: { ANGRY_AT: 'uuid-a' } }) &&
    isAggravated263({ memories: new Map([['ATTACK_TARGET', 55]]) }) &&
    isAggravated263({ brain: { hasMemoryValue: (k) => k === 'ANGRY_AT' } }) &&
    !isAggravated263({ memories: {}, angry: true, target: 55 }) &&
    !isAggravated263({ memories: new Map(), angry: true }));
  ok('legacy anger/target fields are used when no brain memory store exists',
    isAggravated263({ angry: true }) && isAggravated263({ anger: 400 }) && isAggravated263({ attackTarget: 55 }) &&
    isAggravated263({ target: 55 }) && !isAggravated263({}));
  ok('ZombieNautilus.canBeLeashed refuses aggravated or mob-controlled state',
    !mobCanBeLeashed263({ type: 158, health: 10, memories: { ANGRY_AT: 'u' } }) &&
    mobCanBeLeashed263({ type: 158, health: 10, memories: {} }) &&
    !mobCanBeLeashed263({ type: 158, health: 10, memories: {}, firstPassenger: { type: 54 } }) &&
    mobCanBeLeashed263({ type: 158, health: 10, memories: {}, firstPassenger: { kind: 'player' } }));
}

console.log(`leash263: ${passed} passed, ${failed} failed`);
if (failed) {
  for (const f of failures.slice(0, 30)) console.log('  FAIL ' + f);
  process.exit(1);
}
