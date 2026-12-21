// 26.3 mob metadata: real indices/serializers for all 87 live mobs.
// Run: node tests/test-mob-metadata263.mjs
import { LocalServer } from '../app/js/local/server.js';
import { Mobs } from '../app/js/local/mobs.js';
import {
  mobEntityName263, mobMetadata263, sendMobMeta263, mobMetaForFields263,
  mobMetaIndex263, mobMetaEntries263, recordMobMeta263, poseOrdinal263,
} from '../app/js/local/vanilla26/mob-meta263.js';
import { LEGACY_MOB_ENTITY263 } from '../app/js/local/vanilla26/entities-live263.js';
import * as META from '../app/js/world/entityMetadata263.js';

let passed = 0, failed = 0;
const ok = (name, cond, detail = '') => {
  if (cond) { passed++; console.log('ok   ' + name); }
  else { failed++; console.log('FAIL ' + name + (detail ? ' :: ' + detail : '')); }
};
const eq = (name, got, want) => ok(name, JSON.stringify(got) === JSON.stringify(want), `got ${JSON.stringify(got)} want ${JSON.stringify(want)}`);

function mkServer() {
  const s = Object.create(LocalServer.prototype);
  s.game = { username: 'Test', heldSlot: 0, gameMode: 0, player: { invulnerable: false } };
  s.sent = [];
  s.send = (p) => s.sent.push(p);
  s.seed = '42'; s.seedString = '42';
  s.nextEid = 1000;
  s.gameMode = 0; s.difficulty = 2;
  s.health = 20; s.food = 20; s.sat = 5; s.exhaustion = 0;
  s.effects = new Map();
  s.rules = { keepInventory: false, showDeathMessages: true, doMobSpawning: true, mobGriefing: true };
  s.pos = { x: 0.5, y: 64, z: 0.5, yaw: 0, pitch: 0, onGround: true };
  s.tickN = 0; s.dim = 0; s.dims = 1;
  s.sinv = { main: new Array(36).fill(null), armor: new Array(4).fill(null), craft: new Array(4).fill(null), cursor: null };
  s.syncInventory = () => {}; s.markDirty = () => {};
  s.stat = () => {}; s.achUnlock = () => {};
  s.getBlock = () => 0; s.setBlock = () => {};
  return s;
}

// ---- 1. real 26.3 indices from the jar data --------------------------------
{
  ok('44 real 26.3 serializers loaded', META.METADATA_SERIALIZER_COUNT263 === 44 && META.METADATA_SERIALIZERS263.length === 44);
  const creeper = { id: 1, type: 50, x: 0, y: 64, z: 0, health: 20 };
  eq('creeper entity name maps to 26.3 creeper', mobEntityName263(creeper), 'creeper');
  eq('index 0 DATA_SHARED_FLAGS_ID is BYTE', mobMetaEntries263(creeper)[0], { index: 0, field: 'DATA_SHARED_FLAGS_ID', serializer: 'BYTE', serializerId: 0, class: 'net/minecraft/world/entity/Entity' });
  ok('creeper anchors: air 1, name 2, visible 3, silent 4, gravity 5, pose 6, frozen 7, living flags 8, health 9, ambience 11, mob flags 15',
    mobMetaIndex263(creeper, 'air_supply') === 1 && mobMetaIndex263(creeper, 'custom_name') === 2 &&
    mobMetaIndex263(creeper, 'custom_name_visible') === 3 && mobMetaIndex263(creeper, 'silent') === 4 &&
    mobMetaIndex263(creeper, 'no_gravity') === 5 && mobMetaIndex263(creeper, 'pose') === 6 &&
    mobMetaIndex263(creeper, 'ticks_frozen') === 7 && mobMetaIndex263(creeper, 'living_entity_flags') === 8 &&
    mobMetaIndex263(creeper, 'health') === 9 && mobMetaIndex263(creeper, 'effect_ambience') === 11 &&
    mobMetaIndex263(creeper, 'mob_flags') === 15);
  ok('creeper real fields 16 SWELL_DIR/INT, 17 IS_POWERED/BOOLEAN, 18 IS_IGNITED/BOOLEAN',
    mobMetaIndex263(creeper, 'swell_dir') === 16 && mobMetaIndex263(creeper, 'is_powered') === 17 && mobMetaIndex263(creeper, 'is_ignited') === 18 &&
    mobMetaEntries263(creeper)[16].serializer === 'INT' && mobMetaEntries263(creeper)[17].serializer === 'BOOLEAN');
  const sheep = { type: 91 };
  ok('sheep: baby 16, age_locked 17, wool 18 BYTE', mobMetaIndex263(sheep, 'baby') === 16 && mobMetaIndex263(sheep, 'age_locked') === 17 &&
    mobMetaIndex263(sheep, 'wool') === 18 && mobMetaEntries263(sheep)[18].serializer === 'BYTE');
  const slime = { type: 55 };
  ok('slime: id_size 18 INT', mobMetaIndex263(slime, 'id_size') === 18 && mobMetaEntries263(slime)[18].serializer === 'INT');
  const villager = { type: 120 };
  ok('villager: VILLAGER_DATA at 19, not legacy 16', mobMetaIndex263(villager, 'villager_data') === 19 &&
    mobMetaEntries263(villager)[19].serializer === 'VILLAGER_DATA' && mobMetaEntries263(villager)[19].field === 'DATA_VILLAGER_DATA');
  const wolf = { type: 95 };
  const we = mobMetaEntries263(wolf);
  ok('wolf: flags 18, owneruuid 19, interested 20, collar 21, variant 23 WOLF_VARIANT',
    we[18].field === 'DATA_FLAGS_ID' && we[19].field === 'DATA_OWNERUUID_ID' &&
    we[20].field === 'DATA_INTERESTED_ID' && we[21].field === 'DATA_COLLAR_COLOR' &&
    we[23].field === 'DATA_VARIANT_ID' && we[23].serializer === 'WOLF_VARIANT');
  const enderman = { type: 58 };
  ok('enderman: carry_state 16 OPTIONAL_BLOCK_STATE, creepy 17, stared_at 18',
    mobMetaIndex263(enderman, 'carry_state') === 16 && mobMetaEntries263(enderman)[16].serializer === 'OPTIONAL_BLOCK_STATE' &&
    mobMetaIndex263(enderman, 'creepy') === 17 && mobMetaIndex263(enderman, 'stared_at') === 18);
  const horse = { type: 100 };
  ok('horse: id_flags 18, id_type_variant 19', mobMetaIndex263(horse, 'id_flags') === 18 && mobMetaIndex263(horse, 'id_type_variant') === 19);
  const cat = { type: 129 };
  ok('cat: variant 20 CAT_VARIANT, lying 21, collar 23', mobMetaIndex263(cat, 'variant') === 20 && mobMetaEntries263(cat)[20].serializer === 'CAT_VARIANT' &&
    mobMetaIndex263(cat, 'is_lying') === 21 && mobMetaIndex263(cat, 'collar_color') === 23);
  const fox = { type: 133 };
  const fe = mobMetaEntries263(fox);
  ok('fox: type 18, flags 19, trusted ids 20/21', fe[18].field === 'DATA_TYPE_ID' && fe[19].field === 'DATA_FLAGS_ID' && fe[20].field === 'DATA_TRUSTED_ID_0' && fe[21].field === 'DATA_TRUSTED_ID_1');
  let bad = 0;
  for (const type of Object.keys(LEGACY_MOB_ENTITY263)) {
    const m = { type: +type };
    const e = mobMetaEntries263(m);
    if (!e.length || e.some((x, i) => x.index !== i)) bad++;
    const md = mobMetadata263(m);
    for (const [k, v] of Object.entries(md)) {
      const ent = e[Number(k)];
      if (!ent || !META.metadataValidate263(ent.serializer, v)) bad++;
    }
  }
  ok('all 87 mobs resolve contiguous real 26.3 entries and valid serializer values', bad === 0, String(bad));
}

// ---- 2. values for per-mob real fields -------------------------------------
{
  const cr = { id: 5, type: 50, health: 20, fuse: 15, powered: true };
  let md = mobMetadata263(cr);
  ok('creeper fuse 15 -> SWELL_DIR 16 (positive swell), powered, ignited', md[16] === 15 && md[17] === true && md[18] === true, JSON.stringify(md));
  md = mobMetadata263({ id: 5, type: 50, health: 20, fuse: -1 });
  ok('idle creeper SWELL_DIR is -1 (real 26.3 idle value) and not ignited', md[16] === -1 && md[18] === false, JSON.stringify(md));

  md = mobMetadata263({ id: 6, type: 91, health: 8, fleece: 14, sheared: true, baby: 24000 });
  ok('sheep: wool 18 = colour 14 | sheared bit 16 = 30, baby true at index 16', md[18] === 30 && md[16] === true && md[9] === 8, JSON.stringify(md));

  md = mobMetadata263({ id: 7, type: 55, health: 9, size: 3, baby: 0 });
  ok('slime: size 18 = 3, health float 9', md[18] === 3 && md[9] === 9, JSON.stringify(md));

  md = mobMetadata263({ id: 8, type: 120, health: 20, prof: 3, villagerType: 2, villagerLevel: 4, baby: 0 });
  eq('villager: legacy prof 3 -> real profession 14 (weaponsmith) at VILLAGER_DATA 19 {type:2, profession:14, level:4}', md[19], { type: 2, profession: 14, level: 4 });
  {
    const idMap = [5, 9, 4, 14, 2];
    let okMap = true;
    for (let p = 0; p <= 4; p++) {
      const mm = mobMetadata263({ id: 8, type: 120, health: 20, prof: p, villagerType: 0, villagerLevel: 1, baby: 0 });
      if (!mm[19] || mm[19].profession !== idMap[p]) okMap = false;
    }
    ok('villager: legacy prof 0..4 map to real 26.3 profession ids 5,9,4,14,2', okMap);
    const mm = mobMetadata263({ id: 9, type: 120, health: 20, prof: 9, villagerType: 0, villagerLevel: 1, baby: 0 });
    ok('villager: a real 26.3 profession id (9 librarian) passes through', mm[19] && mm[19].profession === 9);
    const zv = mobMetadata263({ id: 10, type: 159, health: 20, prof: 2, villagerType: 1, converting: true });
    ok('zombie_villager: CONVERTING 19 is sent and profession 2 maps to real 4 (cleric)', zv[19] === true && zv[20] && zv[20].profession === 4, JSON.stringify(zv));
    const wt = mobMetadata263({ id: 11, type: 154, health: 20, unhappy: 7 });
    ok('wandering_trader: UNHAPPY_COUNTER 18 is sent as INT', wt[18] === 7, JSON.stringify(wt));
  }

  md = mobMetadata263({ id: 9, type: 95, health: 14, tame: true, sitting: true, anger: 400, collar: 1 });
  ok('wolf: flags 18 = sit|angry|tame (7), collar 21 = 1, health float 9 = 14', md[18] === 7 && md[21] === 1 && md[9] === 14, JSON.stringify(md));

  md = mobMetadata263({ id: 10, type: 58, health: 40, angry: 1, carried: 3 });
  ok('enderman: creepy 17 true and carry_state 16 is a real 26.3 state id or null', md[17] === true && (md[16] === null || Number.isInteger(md[16])), JSON.stringify(md));

  md = mobMetadata263({ id: 11, type: 100, health: 25, tame: true, saddled: true, hasChest: false, eating: false, horseType: 0, variant: 0x0103 });
  ok('horse: id_flags 18 = tamed|saddled (6), id_type_variant 19 packed type|variant<<8', md[18] === 6 && md[19] === ((0x0103 << 8) | 0), JSON.stringify(md));

  md = mobMetadata263({ id: 12, type: 116, health: 20, strength: 3, coat: 2, hasChest: true, tame: true });
  ok('llama: strength 20 = 3, variant 21 = coat 2, id_chest 19 true, id_flags 18 tame|chest (10)', md[20] === 3 && md[21] === 2 && md[19] === true && md[18] === 10, JSON.stringify(md));

  md = mobMetadata263({ id: 13, type: 129, health: 10, catType: 7, tame: true, sitting: true, collar: 4 });
  ok('cat: variant 20 = 7, lying 21 true, collar 23 = 4, flags 18 = sit|tame (5)', md[20] === 7 && md[21] === true && md[23] === 4 && md[18] === 5, JSON.stringify(md));

  md = mobMetadata263({ id: 14, type: 133, health: 10, foxType: 1, sitting: true, sleeping: true });
  ok('fox: type 18 = 1 and flags 19 = sit|sleep (5)', md[18] === 1 && md[19] === 5, JSON.stringify(md));

  md = mobMetadata263({ id: 15, type: 54, health: 20, baby: 1200, converting: true });
  ok('zombie: baby 16 true, drowned_conversion 18 true', md[16] === true && md[18] === true, JSON.stringify(md));

  md = mobMetadata263({ id: 16, type: 101, health: 3, rabbitType: 4, baby: 0 });
  ok('rabbit: type 18 = 4', md[18] === 4, JSON.stringify(md));

  md = mobMetadata263({ id: 17, type: 104, health: 20, phantomSize: 9 });
  ok('phantom: id_size 16 = 9', md[16] === 9, JSON.stringify(md));

  md = mobMetadata263({ id: 18, type: 106, health: 3, salmonSize: 2 });
  ok('salmon: type 17 = 2', md[17] === 2, JSON.stringify(md));

  md = mobMetadata263({ id: 19, type: 107, health: 3, puff: 2 });
  ok('pufferfish: puff_state 17 = 2', md[17] === 2, JSON.stringify(md));

  md = mobMetadata263({ id: 20, type: 108, health: 3, tropShape: 1, tropBase: 5, tropPattern: 4, tropPatternColor: 11 });
  ok('tropical_fish: packed id_type_variant 17', md[17] === (((1 << 8) | 3) | (5 << 16) | (11 << 24)), JSON.stringify(md));

  md = mobMetadata263({ id: 21, type: 50, health: 20, burnT: 40, invisible: true, swimming: true, sneaking: true, sprinting: true, glowing: true });
  ok('shared flags 0: on fire|sneak|sprint|swim|invisible|glowing = 1|2|8|16|32|64 = 123', md[0] === 123, String(md[0]));

  md = mobMetadata263({ id: 22, type: 50, health: 20, usingItem: true, activeHand: 'off' });
  ok('living flags 8: IS_USING|OFF_HAND = 3 when using in the off hand', md[8] === 3, String(md[8]));

  md = mobMetadata263({ id: 23, type: 50, health: 20, sitting: true, sleeping: false });
  ok('pose: sitting mob sends real 26.3 SITTING ordinal 10 at index 6', md[6] === 10 && poseOrdinal263('SITTING') === 10, String(md[6]));

  md = mobMetadata263({ id: 24, type: 50, health: 20, customName: 'Bob', nameVisible: true, silent: true, noGravity: true, air: 120, noAI: true, leftHanded: true });
  ok('entity fields: custom_name 2 = "Bob", visible 3, silent 4, no gravity 5, air 120, mob flags 15 = NO_AI|LEFT_HANDED (3)',
    md[2] === 'Bob' && md[3] === true && md[4] === true && md[5] === true && md[1] === 120 && md[15] === 3, JSON.stringify(md));

  md = mobMetadata263({ id: 25, type: 61, health: 20, blazeOnFire: true });
  ok('blaze: flags 16 = 1', md[16] === 1, JSON.stringify(md));

  md = mobMetadata263({ id: 26, type: 66, health: 26, wag: 1 });
  ok('witch: using_item 17 true while aggressive', md[17] === true, JSON.stringify(md));

  md = mobMetadata263({ id: 27, type: 68, health: 30, moving: true, beamT: 1, target: 77 });
  ok('guardian: moving 16 true, attack target 17 = 77', md[16] === true && md[17] === 77, JSON.stringify(md));

  md = mobMetadata263({ id: 28, type: 64, health: 300, armorT: 50, target: 5, targetHeadB: 6 });
  ok('wither: targets 16/17 and invul 19', md[16] === 5 && md[17] === 6 && md[19] === 50, JSON.stringify(md));

  md = mobMetadata263({ id: 29, type: 63, health: 200, phase: 3 });
  ok('ender_dragon: phase 16 = 3', md[16] === 3, JSON.stringify(md));

  md = mobMetadata263({ id: 30, type: 86, health: 20 });
  ok('unknown legacy type has no 26.3 entity name', md && Object.keys(md).length === 0 && mobEntityName263({ type: 999 }) === null);
}

// ---- 3. real Mobs spawn flow sends spawn metadata + real indices -----------
{
  const s = mkServer();
  const mobs = new Mobs(s);
  s.mobs = mobs;
  const c = mobs.spawn(50, 1, 64, 2);
  const sp = s.sent.find((p) => p.name === 'spawn_entity_living' && p.entityId === c.id);
  ok('spawn packet has name263 creeper', sp && sp.name263 === 'creeper');
  ok('spawn packet metadata uses real 26.3 indices (health float 9, swelling 16)', sp && sp.metadata[9] === 20 && sp.metadata[16] === -1 && sp.metadata[0] === 0 && sp.metadata[1] === 300);
  ok('spawn metadata index 6 is POSE (0 standing), not legacy health; index 16 is SWELL_DIR -1, not a baby flag', sp && sp.metadata[6] === 0 && sp.metadata[16] === -1);

  s.sent.length = 0;
  c.fuse = 30; c.powered = true;
  const diff = sendMobMeta263(s, c);
  const em = s.sent.find((p) => p.name === 'entity_metadata');
  ok('state change diff carries only changed real indices', em && em.metadata[16] === 1 && em.metadata[17] === true && em.metadata[18] === true && !(9 in em.metadata), JSON.stringify(diff));
  s.sent.length = 0;
  const none = sendMobMeta263(s, c);
  ok('unchanged state sends no packet', Object.keys(none).length === 0 && s.sent.length === 0);

  c.health = 13.5;
  sendMobMeta263(s, c);
  const hp = s.sent.find((p) => p.name === 'entity_metadata');
  ok('health is a 26.3 FLOAT at index 9 (fractional values survive)', hp && hp.metadata[9] === 13.5, JSON.stringify(hp && hp.metadata));

  s.sent.length = 0;
  c.burnT = 20;
  mobs.sendBurnMeta(c);
  const burn = s.sent.find((p) => p.name === 'entity_metadata');
  ok('burn sets shared flags bit 0 at index 0 without legacy index 0 bit changes', burn && burn.metadata[0] === 1);

  const sheep = mobs.spawn(91, 2, 64, 2);
  const ssp = s.sent.find((p) => p.name === 'spawn_entity_living' && p.entityId === sheep.id);
  ok('sheep spawn: name263 sheep, culture index 18 wool byte, real health at 9', ssp && ssp.name263 === 'sheep' && typeof ssp.metadata[18] === 'number' && ssp.metadata[9] === 8);

  const sl = mobs.spawn(55, 3, 64, 2);
  mobs.setSlimeSize(sl, 4);
  const slm = s.sent.filter((p) => p.name === 'entity_metadata' && p.entityId === sl.id).pop();
  ok('slime size change sends index 18 = 4 and health 16 at index 9', slm && slm.metadata[18] === 4 && slm.metadata[9] === 16, JSON.stringify(slm && slm.metadata));

  s.sent.length = 0;
  const vil = mobs.spawnVillager(4, 64, 2);
  const vm = s.sent.filter((p) => p.name === 'entity_metadata' && p.entityId === vil.id).pop();
  ok('villager spawn sends VILLAGER_DATA at index 19 and baby false at 16 (not legacy profession)', vm && vm.metadata[19] && typeof vm.metadata[19].profession === 'number' && vm.metadata[16] === false, JSON.stringify(vm && vm.metadata));

  const w = mobs.spawnWolf(5, 64, 2);
  s.sent.length = 0;
  mobs.tameWolf(w);
  const wm = s.sent.filter((p) => p.name === 'entity_metadata' && p.entityId === w.id);
  const wlast = Object.assign({}, ...wm.map((p) => p.metadata));
  ok('tameWolf sends real wolf indices: flags 18 (tame 4), collar 21, health float 9 = 20', wlast[18] === 4 && wlast[21] === 14 && wlast[9] === 20, JSON.stringify(wlast));

  s.sent.length = 0;
  const chr = mobs.spawn(129, 6, 64, 2);
  const cm = s.sent.find((p) => p.name === 'spawn_entity_living' && p.entityId === chr.id);
  ok('cat spawn sends CAT_VARIANT at 20 and name263 cat', cm && cm.name263 === 'cat' && typeof cm.metadata[20] === 'number');

  const hrs = mobs.spawnHorse(7, 64, 2);
  const hm = s.sent.filter((p) => p.name === 'spawn_entity_living' && p.entityId === hrs.id)[0];
  ok('horse spawn has name263 horse and id_type_variant at 19', hm && hm.name263 === 'horse' && Number.isInteger(hm.metadata[19]) && Number.isInteger(hm.metadata[18]));

  const p = mobs.spawnPuffer(8, 64, 2);
  const pm = s.sent.filter((pkt) => pkt.name === 'entity_metadata' && pkt.entityId === p.id).pop();
  ok('puffer spawn sends puff_state at 17', pm && pm.metadata[17] === 0);

  const ph = mobs.spawnPhantom(9, 64, 2, 5);
  const phm = s.sent.filter((pkt) => pkt.name === 'entity_metadata' && pkt.entityId === ph.id).pop();
  ok('phantom spawn sends id_size at 16', phm && phm.metadata[16] === 5);

  const tr = mobs.spawnTropical(10, 64, 2, [1, 5, 4, 11]);
  const trm = s.sent.filter((pkt) => pkt.name === 'entity_metadata' && pkt.entityId === tr.id).pop();
  ok('tropical fish spawn sends packed variant at 17', trm && trm.metadata[17] === (((1 << 8) | 3) | (5 << 16) | (11 << 24)));
}

// ---- 4. every live mob spawns through Mobs.spawn with full real metadata ----
{
  const s = mkServer();
  const mobs = new Mobs(s);
  s.mobs = mobs;
  let bad = 0, details = [];
  for (const [typeStr, name] of Object.entries(LEGACY_MOB_ENTITY263)) {
    s.sent.length = 0;
    const m = mobs.spawn(+typeStr, 0, 64, 0);
    const sp = s.sent.find((p) => p.name === 'spawn_entity_living' && p.entityId === m.id);
    if (!sp || sp.name263 !== name || !sp.metadata || Object.keys(sp.metadata).length < 8) { bad++; details.push(name + ':spawn'); continue; }
    const entries = mobMetaEntries263(m);
    for (const [k, v] of Object.entries(sp.metadata)) {
      const ent = entries[Number(k)];
      if (!ent || !META.metadataValidate263(ent.serializer, v)) { bad++; details.push(name + ':' + k + '/' + (ent && ent.serializer)); break; }
    }
  }
  ok('all 87 mobs spawn with name263 and validated real 26.3 metadata', bad === 0, details.slice(0, 5).join(', '));
}

// ---- 5. tick diffs + persistence ------------------------------------------
{
  const s = mkServer();
  const mobs = new Mobs(s);
  s.mobs = mobs;
  const c = mobs.spawn(50, 1, 64, 2);
  c.health = 11.25; c.burnT = 30; c.invisible = true;
  const d = sendMobMeta263(s, c);
  ok('diff flags/health combine real indices', d[9] === 11.25 && (d[0] & 33) === 33, JSON.stringify(d));

  c.silent = true; c.noGravity = true; c.glowing = true; c.air = 42; c.powered = true; c.fuse = 25;
  const packed = JSON.stringify(mobs.packMob(c));
  const m2 = mobs.restoreMob(JSON.parse(packed));
  ok('packMob/restoreMob keeps metadata-driven state', m2.silent === true && m2.noGravity === true && m2.glowing === true && m2.air === 42 && m2.powered === true);
  s.sent.length = 0;
  sendMobMeta263(s, m2, { force: true });
  const em = s.sent.find((p) => p.name === 'entity_metadata' && p.entityId === m2.id);
  ok('restored mob sends real metadata (silent 4, no gravity 5, air 1, glow bit 64, powered 17)',
    em && em.metadata[4] === true && em.metadata[5] === true && em.metadata[1] === 42 && (em.metadata[0] & 64) === 64 && em.metadata[17] === true,
    JSON.stringify(em && em.metadata));

  s.sent.length = 0;
  const sub = mobMetaForFields263(c, ['health', 'air_supply', 'swell_dir']);
  ok('mobMetaForFields263 picks the requested real indices only', sub[9] === 11.25 && sub[1] === 42 && sub[16] === 5 && Object.keys(sub).length === 3, JSON.stringify(sub));
}

console.log(`mob-metadata263: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
