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
} from '../app/js/local/vanilla26/leash263.js';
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

console.log(`leash263: ${passed} passed, ${failed} failed`);
if (failed) {
  for (const f of failures.slice(0, 30)) console.log('  FAIL ' + f);
  process.exit(1);
}
