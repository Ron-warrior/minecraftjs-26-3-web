// Real 26.3 AreaEffectCloud tests (item 3).
// Source of truth: Minecraft 26.3 AreaEffectCloud.java, ThrownLingeringPotion.java,
// PotionContents.java (see the header of app/js/local/vanilla26/area-cloud263.js).
// Run: node tests/test-area-cloud263.mjs
import fs from 'node:fs';
import { LocalServer } from '../app/js/local/server.js';
import { initEntities263, getEntity263ByName } from '../app/js/world/entities263.js';
import {
  AREA_CLOUD263_ID, AREA_CLOUD263_NAME, AREA_CLOUD_DEFAULTS263, LINGERING_CLOUD263,
  CLOUD_BREAK_SOUND263, cloudEntity263, isUndeadMob263, withScaledDuration263,
  canBeAffected263, createCloud263, lingeringCloud263, lingeringDuration263,
  cloudSpawnPacket263, lingeredPuff263, spawnCloud263, spawnLingeringCloud263,
  lingeredTick263, cloudEffects263, packClouds263, loadClouds263, spawnClouds263,
  cloudNbt263, UNDEAD_TYPES263, cloudParticlePoints263,
} from '../app/js/local/vanilla26/area-cloud263.js';
import { JavaRandom } from '../app/js/util/jrandom.js';

const root = process.cwd() + '/';
const readJson = (p) => JSON.parse(fs.readFileSync(root + p, 'utf8'));
const rawEntities = readJson('app/data/mc263-entities.json');
initEntities263(rawEntities);
const brewing = readJson('app/data/brewing263.json');
const sounds = readJson('app/assets/minecraft/sounds.json');

let passed = 0, failed = 0;
const failures = [];
function check(name, cond, detail = '') {
  if (cond) { passed++; return true; }
  failed++;
  failures.push(name + (detail ? ': ' + detail : ''));
  console.error('FAIL ' + name + (detail ? ': ' + detail : ''));
  return false;
}
const near = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps;
const POISON = 8196, HARMING = 8204, HEALING = 8197, OOZING = 8704, INFESTED = 8576;

function mkServer() {
  const s = Object.create(LocalServer.prototype);
  s.sent = [];
  s.send = (p) => s.sent.push(p);
  s.nextEid = 1000;
  s.tickN = 0;
  s.lingered = new Map();
  s.pos = { x: 100, y: 64, z: 100, yaw: 0, pitch: 0 };
  s.health = 20;
  s.effects = new Map();
  s.damageLog = [];
  s.healLog = [];
  s.effectLog = [];
  s.damage = (n, cause) => { s.damageLog.push({ n, cause }); s.health -= n; return true; };
  s.heal = (n) => { s.healLog.push(n); s.health = Math.min(20, s.health + n); };
  s.addEffect = (id, dur, amp = 0) => { s.effectLog.push({ id, dur, amp }); s.effects.set(id, { duration: dur, amplifier: amp }); };
  s.mobs = {
    list: new Map(), addEffectCalls: [], hurtCalls: [],
    addEffect(m, id, dur, amp) {
      this.addEffectCalls.push({ m, id, dur, amp });
      if (!m.effects) m.effects = new Map();
      m.effects.set(id, { duration: dur, amplifier: amp });
    },
    hurt(id, n) {
      this.hurtCalls.push({ id, n });
      const m = this.list.get(id);
      if (m) m.health -= n;
    },
  };
  return s;
}
function addMob(s, type, x, y, z, opts = {}) {
  const id = 500 + s.mobs.list.size;
  const m = {
    id, type, x, y, z, width: opts.width ?? 0.6, height: opts.height ?? 1.8,
    health: opts.health ?? 20, maxHp: opts.maxHp ?? 20, effects: new Map(),
  };
  s.mobs.list.set(id, m);
  return m;
}
function tick(s, n) { for (let i = 0; i < n; i++) { s.tickN++; lingeredTick263(s); } }
function payloadFor(dmg, extra = {}) {
  const s = Object.create(LocalServer.prototype);
  return { ...s.potionPayload({ id: 441, count: 1, damage: dmg, nbt: null }), ...extra };
}

// ---- 1. registry and 26.3 constants ---------------------------------------
{
  const reg = getEntity263ByName(AREA_CLOUD263_NAME);
  check('registry has area_effect_cloud id 3', !!reg && reg.id === 3 && reg.id === AREA_CLOUD263_ID, JSON.stringify(reg));
  check('area_effect_cloud dimensions 6 x 0.5', reg.width === 6 && reg.height === 0.5, JSON.stringify(reg));
  const ce = cloudEntity263();
  check('cloudEntity263 matches 26.3 registry', ce.id === 3 && ce.name === 'area_effect_cloud' && ce.width === 6 && ce.height === 0.5 && ce.type === 'other', JSON.stringify(ce));
  check('26.3 entity registry has 161 entries and area_effect_cloud is an other entity', rawEntities.entities.length === 161 && rawEntities.entities.filter((e) => e.type === 'other').length === 73);
  check('defaults: radius 3', AREA_CLOUD_DEFAULTS263.radius === 3);
  check('defaults: duration -1 infinite', AREA_CLOUD_DEFAULTS263.duration === -1);
  check('defaults: waitTime 20', AREA_CLOUD_DEFAULTS263.waitTime === 20);
  check('defaults: reapplicationDelay 20', AREA_CLOUD_DEFAULTS263.reapplicationDelay === 20);
  check('defaults: durationOnUse 0', AREA_CLOUD_DEFAULTS263.durationOnUse === 0);
  check('defaults: radiusOnUse 0', AREA_CLOUD_DEFAULTS263.radiusOnUse === 0);
  check('defaults: radiusPerTick 0', AREA_CLOUD_DEFAULTS263.radiusPerTick === 0);
  check('defaults: potionDurationScale 1', AREA_CLOUD_DEFAULTS263.potionDurationScale === 1);
  check('defaults: minimal radius 0.5, max radius 32, width 6, height 0.5',
    AREA_CLOUD_DEFAULTS263.minimalRadius === 0.5 && AREA_CLOUD_DEFAULTS263.maxRadius === 32 &&
    AREA_CLOUD_DEFAULTS263.width === 6 && AREA_CLOUD_DEFAULTS263.height === 0.5);
  check('defaults: effect scan every 5 ticks', AREA_CLOUD_DEFAULTS263.timeBetweenApplications === 5);
  check('lingering cloud: radius 3, duration 600, waitTime 10, reapplicationDelay 20',
    LINGERING_CLOUD263.radius === 3 && LINGERING_CLOUD263.duration === 600 &&
    LINGERING_CLOUD263.waitTime === 10 && LINGERING_CLOUD263.reapplicationDelay === 20);
  check('lingering cloud: radiusOnUse -0.5', LINGERING_CLOUD263.radiusOnUse === -0.5);
  check('lingering cloud: radiusPerTick -3/600', LINGERING_CLOUD263.radiusPerTick === -3 / 600);
  check('lingering cloud: potionDurationScale 0.25', LINGERING_CLOUD263.potionDurationScale === 0.25);
  check('break sound event exists in 26.3 sounds.json', !!sounds[CLOUD_BREAK_SOUND263], CLOUD_BREAK_SOUND263);
  check('throw sound event exists in 26.3 sounds.json', !!sounds['entity.lingering_potion.throw']);
}

// ---- 2. createCloud263 generic defaults ------------------------------------
{
  const c = createCloud263({ x: 1, y: 64, z: 2 });
  check('createCloud263 defaults', c.r === 3 && c.radius === 3 && c.duration === -1 && c.waitTime === 20 &&
    c.reapplicationDelay === 20 && c.durationOnUse === 0 && c.radiusOnUse === 0 && c.radiusPerTick === 0 &&
    c.potionDurationScale === 1 && c.age === 0 && c.waiting === true, JSON.stringify({ ...c, victims: undefined }));
  check('createCloud263 clamps radius to 32', createCloud263({ radius: 99 }).r === 32);
  check('createCloud263 clamps radius at 0', createCloud263({ radius: -4 }).r === 0);
  const nw = createCloud263({ waitTime: 0 });
  check('waitTime 0 starts active', nw.waiting === false);
  const eff = createCloud263({ effects: [{ id: 19, duration: 100, amplifier: 2 }, { id: 0, duration: 5 }, null] });
  check('createCloud263 normalises effects', eff.effects.length === 1 && eff.effects[0].id === 19 && eff.effects[0].amplifier === 2 && eff.effects[0].particles === true);
  check('createCloud263 stores age and waiting state', createCloud263({ age: 30, waitTime: 20 }).waiting === false);
}

// ---- 3. lingering cloud record ---------------------------------------------
{
  const p = payloadFor(POISON);
  check('poison payload has effect 19 for 900 ticks', p.effects.length === 1 && p.effects[0].id === 19 && p.effects[0].duration === 900, JSON.stringify(p.effects));
  const c = lingeringCloud263(0.5, 64.5, 0.5, p);
  check('lingeringCloud263 fields', c.r === 3 && c.radius === 3 && c.duration === 600 && c.waitTime === 10 &&
    c.reapplicationDelay === 20 && c.durationOnUse === 0 && c.radiusOnUse === -0.5 &&
    c.radiusPerTick === -3 / 600 && c.potionDurationScale === 0.25);
  check('lingeringCloud263 colour follows payload', c.color === p.color, `${c.color} vs ${p.color}`);
  check('lingeringCloud263 keeps effects unscaled until application', c.effects[0].duration === 900);
  check('lingeringDuration263 is the 600-tick cloud duration', lingeringDuration263(p) === 600 && lingeringDuration263({}) === 600);
  const empty = lingeringCloud263(0, 0, 0, {});
  check('lingeringCloud263 tolerates an empty payload', empty.effects.length === 0 && empty.r === 3 && empty.duration === 600);
}

// ---- 4. spawn packets, sound and particles ---------------------------------
{
  const s = mkServer();
  const p = payloadFor(POISON);
  const cloud = spawnLingeringCloud263(s, 0.5, 64.5, 0.5, p);
  check('spawnLingeringCloud263 assigns the next entity id', cloud.id === 1000 && s.nextEid === 1001 && s.lingered.get(1000) === cloud);
  const spawn = s.sent.find((q) => q.name === 'spawn_entity_cloud');
  check('spawn_entity_cloud packet exists', !!spawn);
  check('spawn_entity_cloud carries the 26.3 cloud fields',
    spawn && spawn.entityId === 1000 && spawn.x === 0.5 && spawn.y === 64.5 && spawn.z === 0.5 &&
    spawn.radius === 3 && spawn.color === p.color && spawn.duration === 600 && spawn.waitTime === 10 &&
    spawn.reapplicationDelay === 20 && spawn.radiusPerTick === -3 / 600 && spawn.radiusOnUse === -0.5 &&
    spawn.potionDurationScale === 0.25 && spawn.waiting === true, JSON.stringify(spawn));
  check('spawn_entity_cloud carries real 26.3 entity data',
    spawn && spawn.name263 === 'minecraft:area_effect_cloud' && spawn.entity263 &&
    spawn.entity263.id === 3 && spawn.entity263.name === 'area_effect_cloud' &&
    spawn.entity263.width === 6 && spawn.entity263.height === 0.5, JSON.stringify(spawn && spawn.entity263));
  const snd = s.sent.find((q) => q.name === 'named_sound_effect');
  check('lingering cloud break uses the 26.3 sound event', snd && snd.soundName === 'entity.splash_potion.break' && snd.volume === 1 && snd.pitch === 1, JSON.stringify(snd));
  const puffs = s.sent.filter((q) => q.name === 'world_particles');
  check('spawn emits real entity_effect particles, one exact point per local packet (no ring clustering)',
    puffs.length === 24 && puffs.every((q) => q.particleId === 28 && q.particleId263 === 28 &&
      q.particles === 1 && q.offsetX === 0 && q.offsetY === 0 && q.offsetZ === 0 &&
      q.particle263 && q.particle263.kind === 'color' &&
      (q.particle263.color === p.color || q.particle263.color === 0xffffffff)),
    JSON.stringify(puffs[0]));
  check('waiting spawn puff mixes the potion colour and default (-1) entity_effect colour from the cloud random',
    puffs.some((q) => q.particle263.color === p.color) &&
    puffs.some((q) => q.particle263.color === 0xffffffff));
  check('waiting spawn particles sit on the 0.2-radius disc at the exact cloud y',
    puffs.every((q) => Math.hypot(q.x - cloud.x, q.z - cloud.z) <= 0.2 + 1e-6 && q.y === cloud.y));
  const total = puffs.reduce((n, q) => n + q.particles, 0);
  check('initial cloud puff is 24 particles', total === 24, String(total));

  // packet helper directly
  const pkt = cloudSpawnPacket263(cloud);
  check('cloudSpawnPacket263 matches spawn packet', pkt.name === 'spawn_entity_cloud' && pkt.entityId === cloud.id && pkt.radius === 3);

  // generic cloud spawn with options and sound
  const s2 = mkServer();
  const g = spawnCloud263(s2, { x: 1, y: 64, z: 1, radius: 2.5, duration: 300, waitTime: 10, color: 0xff0000, effects: [{ id: 19, duration: 100, amplifier: 0 }], sound: 'entity.splash_potion.break', soundPitch: 0.8 });
  check('spawnCloud263 uses generic 26.3 defaults', g.r === 2.5 && g.duration === 300 && g.potionDurationScale === 1 && g.reapplicationDelay === 20 && g.radiusOnUse === 0);
  check('spawnCloud263 plays optional sound', s2.sent.some((q) => q.name === 'named_sound_effect' && q.soundName === 'entity.splash_potion.break' && q.pitch === 0.8));
  const s3 = mkServer();
  spawnCloud263(s3, { x: 0, y: 64, z: 0, puff: false });
  check('spawnCloud263 puff:false sends no particles', !s3.sent.some((q) => q.name === 'world_particles'));
}

// ---- 5. waiting phase, first application and radius sync -------------------
{
  const s = mkServer();
  const pig = addMob(s, 90, 0.5, 64, 0.5);
  const p = payloadFor(POISON);
  const cloud = spawnLingeringCloud263(s, 0.5, 64.5, 0.5, p);
  s.sent.length = 0;
  tick(s, 9);
  check('no effects during the 10-tick wait time', s.mobs.addEffectCalls.length === 0 && pig.effects.size === 0);
  check('cloud stays waiting and keeps radius 3', cloud.waiting === true && cloud.r === 3 && cloud.age === 9);
  check('no radius metadata while waiting', !s.sent.some((q) => q.name === 'entity_metadata'));
  const waitPuffs = s.sent.filter((q) => q.name === 'world_particles');
  check('waiting clouds emit sparse entity_effect particles from the cloud random gate',
    waitPuffs.length > 0 && waitPuffs.every((q) => q.particleId === 28 && q.particles === 1 &&
      q.offsetX === 0 && q.offsetY === 0 && q.offsetZ === 0 && q.particle263 &&
      (q.particle263.color === p.color || q.particle263.color === 0xffffffff)),
    JSON.stringify(waitPuffs[0]));
  check('waiting tick particles use radius 0.2 and the exact cloud y',
    waitPuffs.every((q) => Math.hypot(q.x - cloud.x, q.z - cloud.z) <= 0.2 + 1e-6 && q.y === cloud.y));
  tick(s, 1);
  check('effect starts when age reaches waitTime (10)', pig.effects.has(19) && s.mobs.addEffectCalls.length === 1);
  check('poison applied at quarter duration (225 ticks)', pig.effects.get(19).duration === 225 && s.mobs.addEffectCalls[0].dur === 225, JSON.stringify(pig.effects.get(19)));
  check('first use shrinks radius by radiusPerTick + radiusOnUse (2.495)', near(cloud.r, 2.995 - 0.5) || near(cloud.r, 2.495), String(cloud.r));
  const firstMeta = s.sent.filter((q) => q.name === 'entity_metadata' && q.entityId === cloud.id);
  const radiusMeta = firstMeta.filter((q) => q.metadata[8] !== undefined);
  check('radius change sends entity_metadata DATA_RADIUS (index 8) on every change (shrink and use)',
    radiusMeta.length >= 2 && radiusMeta.some((q) => near(q.metadata[8], 2.995, 1e-5)) && radiusMeta.some((q) => near(q.metadata[8], cloud.r, 1e-5)),
    JSON.stringify(firstMeta.map((q) => q.metadata[8])));
  check('non-waiting cloud emits coloured particles each tick', s.sent.filter((q) => q.name === 'world_particles' && q.particleId === 28).length >= 6);
  tick(s, 10);
  const tp = s.sent.find((q) => q.name === 'entity_teleport' && q.entityId === cloud.id);
  check('cloud position syncs with entity_teleport every 20 ticks', !!tp && tp.x === cloud.x && tp.y === cloud.y && tp.z === cloud.z);
}

// ---- 6. effect duration scale ---------------------------------------------
{
  check('withScaledDuration263 poison 900 -> 225', withScaledDuration263({ id: 19, duration: 900, amplifier: 0 }, 0.25).duration === 225);
  check('withScaledDuration263 oozing 3600 -> 900', withScaledDuration263({ id: 32, duration: 3600, amplifier: 0 }, 0.25).duration === 900);
  check('withScaledDuration263 keeps amplifier', withScaledDuration263({ id: 19, duration: 900, amplifier: 2 }, 0.25).amplifier === 2);
  check('withScaledDuration263 never goes below 1 tick', withScaledDuration263({ id: 7, duration: 1, amplifier: 0 }, 0.25).duration === 1);
  check('withScaledDuration263 scale 1 keeps duration', withScaledDuration263({ id: 19, duration: 900, amplifier: 0 }, 1).duration === 900);
  check('withScaledDuration263 floors (Mth.floor), does not round: 90 * 0.25 = 22', withScaledDuration263({ id: 19, duration: 90, amplifier: 0 }, 0.25).duration === 22, String(withScaledDuration263({ id: 19, duration: 90 }, 0.25).duration));
  check('withScaledDuration263 keeps -1 (infinite) and 0 durations unchanged', withScaledDuration263({ id: 19, duration: -1 }, 0.25).duration === -1 && withScaledDuration263({ id: 19, duration: 0 }, 0.25).duration === 0);
  const c = lingeringCloud263(0, 64, 0, { effects: [{ id: 19, duration: 900, amplifier: 0 }, { id: 32, duration: 3600, amplifier: 1 }], color: 1 });
  const scaled = cloudEffects263(c);
  check('cloudEffects263 scales every effect by potionDurationScale', scaled[0].duration === 225 && scaled[1].duration === 900 && scaled[1].amplifier === 1, JSON.stringify(scaled));
  check('cloudEffects263 does not mutate the stored effects', c.effects[1].duration === 3600);
}

// ---- 7. reapplication delay and victim tracking ----------------------------
{
  const s = mkServer();
  s.pos.x = 50; s.pos.z = 50;
  const pig = addMob(s, 90, 0.5, 64, 0.5);
  const cloud = spawnLingeringCloud263(s, 0.5, 64.5, 0.5, payloadFor(POISON));
  tick(s, 10);
  check('first application at tick 10', s.mobs.addEffectCalls.length === 1);
  tick(s, 19);
  check('victim is immune during reapplicationDelay (age 29)', s.mobs.addEffectCalls.length === 1);
  tick(s, 1);
  check('victim gets a second application at age 30 (10 + 20)', s.mobs.addEffectCalls.length === 2);
  check('victim map tracks the second expiry', cloud.victims.get(pig) === 50, String(cloud.victims.get(pig)));
  tick(s, 1); // age 31
  pig.x = 30; // leave the cloud
  tick(s, 19); // age 50: victim entry expires, mob is outside
  check('no application after the mob leaves the cloud', s.mobs.addEffectCalls.length === 2);
  tick(s, 20); // age 70
  check('mob outside stays unaffected', s.mobs.addEffectCalls.length === 2);
  pig.x = 0.5; // back inside
  tick(s, 5); // age 75: next 5-tick scan
  check('mob back inside is affected again at the next scan', s.mobs.addEffectCalls.length === 3, String(s.mobs.addEffectCalls.length));
}

// ---- 8. radiusOnUse applies per victim and can discard the cloud -----------
{
  const s = mkServer();
  s.pos.x = 50; s.pos.z = 50;
  addMob(s, 90, 0.2, 64, 0.5);
  addMob(s, 90, 0.8, 64, 0.5);
  const cloud = spawnLingeringCloud263(s, 0.5, 64.5, 0.5, payloadFor(POISON));
  tick(s, 10);
  check('both mobs inside get the effect', s.mobs.addEffectCalls.length === 2);
  check('radiusOnUse applies once per affected entity (2.995 - 1.0 = 1.995)', near(cloud.r, 1.995), String(cloud.r));

  // radius falls below 0.5 after a use -> cloud is discarded
  const s2 = mkServer();
  s2.pos.x = 50; s2.pos.z = 50;
  addMob(s2, 90, 0.5, 64, 0.5);
  const c2 = spawnCloud263(s2, {
    x: 0.5, y: 64.5, z: 0.5, radius: 0.9, duration: 600, waitTime: 0,
    radiusOnUse: -0.5, effects: [{ id: 19, duration: 100, amplifier: 0 }],
  });
  s2.sent.length = 0;
  tick(s2, 4);
  check('cloud below minimal radius is still alive before the scan', s2.lingered.has(c2.id));
  tick(s2, 1); // age 5: first 5-tick scan applies, radius 0.4 < 0.5
  check('cloud is discarded when radiusOnUse drops it below 0.5', !s2.lingered.size && c2.dead === true);
  check('discarded cloud sends entity_destroy', s2.sent.some((q) => q.name === 'entity_destroy' && q.entityIds.includes(c2.id)));
  check('effect applied before the discard', s2.mobs.addEffectCalls.length === 1);
}

// ---- 9. radiusPerTick shrink and discard at 0.5 ----------------------------
{
  const s = mkServer();
  s.pos.x = 50; s.pos.z = 50;
  const c = spawnCloud263(s, { x: 0, y: 64, z: 0, radius: 0.55, duration: 600, waitTime: 0, radiusPerTick: -0.005, color: 0x336699 });
  s.sent.length = 0;
  tick(s, 10);
  check('radiusPerTick shrinks the radius every tick (0.55 -> 0.50)', near(c.r, 0.50) && s.lingered.has(c.id), String(c.r));
  tick(s, 1);
  check('cloud is discarded when per-tick shrink goes below 0.5', !s.lingered.size && c.dead === true);
  check('expired-by-radius cloud sends entity_destroy', s.sent.some((q) => q.name === 'entity_destroy' && q.entityIds.includes(c.id)));
  const shrinkMeta = s.sent.filter((q) => q.name === 'entity_metadata' && q.entityId === c.id);
  check('radius metadata sync happens on every shrink tick (10 packets for 10 ticks)', shrinkMeta.length === 10 && near(shrinkMeta[shrinkMeta.length - 1].metadata[8], 0.5), String(shrinkMeta.length));
}

// ---- 10. durationOnUse and infinite duration --------------------------------
{
  const s = mkServer();
  s.pos.x = 50; s.pos.z = 50;
  addMob(s, 90, 0.5, 64, 0.5);
  const c = spawnCloud263(s, { x: 0.5, y: 64.5, z: 0.5, radius: 3, duration: 100, waitTime: 0, durationOnUse: -20, effects: [{ id: 19, duration: 100, amplifier: 0 }] });
  tick(s, 5);
  check('durationOnUse reduces the cloud duration on use', c.duration === 80, String(c.duration));
  const s2 = mkServer();
  s2.pos.x = 50; s2.pos.z = 50;
  addMob(s2, 90, 0.5, 64, 0.5);
  const c2 = spawnCloud263(s2, { x: 0.5, y: 64.5, z: 0.5, radius: 3, duration: 10, waitTime: 0, durationOnUse: -20, effects: [{ id: 19, duration: 100, amplifier: 0 }] });
  tick(s2, 5);
  check('durationOnUse <= 0 discards the cloud', !s2.lingered.size && c2.dead === true);
  const s3 = mkServer();
  s3.pos.x = 50; s3.pos.z = 50;
  const inf = spawnCloud263(s3, { x: 0, y: 64, z: 0, waitTime: 0, radiusPerTick: 0, color: 1 });
  tick(s3, 2000);
  check('duration -1 (infinite) cloud stays alive past 2000 ticks', s3.lingered.has(inf.id) && inf.age === 2000);
}

// ---- 11. expiry boundaries (duration and minimal radius) --------------------
{
  const s = mkServer();
  s.pos.x = 50; s.pos.z = 50;
  const cloud = spawnCloud263(s, {
    x: 0.5, y: 64.5, z: 0.5, radius: 3, duration: 600, waitTime: 10, radiusPerTick: 0,
    color: 0x336699, effects: [{ id: 19, duration: 900, amplifier: 0 }], puff: false,
  });
  s.sent.length = 0;
  tick(s, 609);
  check('cloud is alive at age 609 (waitTime 10 + duration 600 - 1)', s.lingered.has(cloud.id) && cloud.age === 609, String(cloud.age));
  const beforeExpiry = s.sent.length;
  tick(s, 1);
  check('cloud expires at age waitTime + duration (610)', !s.lingered.size && cloud.age === 610);
  const expiryPackets = s.sent.slice(beforeExpiry);
  check('expiry sends entity_destroy and no extra particle puff (26.3 discard)',
    expiryPackets.some((q) => q.name === 'entity_destroy' && q.entityIds.includes(cloud.id)) &&
    !expiryPackets.some((q) => q.name === 'world_particles'));

  // A lingering cloud also ends when radiusPerTick drops its radius below 0.5:
  // radius is 3 - 0.005 * (age - 9) after the 10-tick wait, so age 510 is the
  // first tick with radius < 0.5 (3 - 0.005 * 501 = 0.495).
  const s2 = mkServer();
  s2.pos.x = 50; s2.pos.z = 50;
  const lc = spawnLingeringCloud263(s2, 0.5, 64.5, 0.5, payloadFor(POISON));
  tick(s2, 509);
  check('lingering cloud is alive at age 509 (radius 0.5)', s2.lingered.has(lc.id) && near(lc.r, 0.5, 1e-6), `${lc.r}`);
  tick(s2, 1);
  check('lingering cloud is discarded when radius falls below 0.5 at age 510', !s2.lingered.size && lc.dead === true && lc.age === 510, String(lc.age));
}

// ---- 12. instant effects at scale 0.5, undead inversion ---------------------
{
  const s = mkServer();
  s.pos.x = 50; s.pos.z = 50;
  const pig = addMob(s, 90, 0.5, 64, 0.5);
  spawnCloud263(s, { x: 0.5, y: 64.5, z: 0.5, radius: 3, waitTime: 0, color: 0xff0000, effects: [{ id: 7, duration: 1, amplifier: 0 }] });
  tick(s, 5);
  check('instant damage cloud hurts a living mob for floor(0.5*6+0.5) = 3', pig.health === 17, String(pig.health));
  check('mob damage goes through Mobs.hurt', s.mobs.hurtCalls.length === 1 && s.mobs.hurtCalls[0].n === 3);
  check('instant damage is not added as a timed effect', !pig.effects.has(7));

  const s2 = mkServer();
  s2.pos.x = 50; s2.pos.z = 50;
  const zombie = addMob(s2, 54, 0.5, 64, 0.5, { health: 10 });
  spawnCloud263(s2, { x: 0.5, y: 64.5, z: 0.5, radius: 3, waitTime: 0, color: 0xff0000, effects: [{ id: 7, duration: 1, amplifier: 0 }] });
  tick(s2, 5);
  check('harming heals an undead zombie by 3', zombie.health === 13, String(zombie.health));
  check('undead heal does not call Mobs.hurt', s2.mobs.hurtCalls.length === 0);

  const s3 = mkServer();
  s3.pos.x = 50; s3.pos.z = 50;
  const pig3 = addMob(s3, 90, 0.5, 64, 0.5, { health: 10 });
  spawnCloud263(s3, { x: 0.5, y: 64.5, z: 0.5, radius: 3, waitTime: 0, color: 0xff0000, effects: [{ id: 6, duration: 1, amplifier: 0 }] });
  tick(s3, 5);
  check('instant health heals a living mob for floor(0.5*4+0.5) = 2', pig3.health === 12, String(pig3.health));

  const s4 = mkServer();
  s4.pos.x = 50; s4.pos.z = 50;
  const z4 = addMob(s4, 54, 0.5, 64, 0.5, { health: 10 });
  spawnCloud263(s4, { x: 0.5, y: 64.5, z: 0.5, radius: 3, waitTime: 0, color: 0xff0000, effects: [{ id: 6, duration: 1, amplifier: 0 }] });
  tick(s4, 5);
  check('instant health hurts an undead zombie for 2', z4.health === 8, String(z4.health));

  // amplifier 1: harming is floor(0.5 * 12 + 0.5) = 6
  const s5 = mkServer();
  s5.pos.x = 50; s5.pos.z = 50;
  const pig5 = addMob(s5, 90, 0.5, 64, 0.5);
  spawnCloud263(s5, { x: 0.5, y: 64.5, z: 0.5, radius: 3, waitTime: 0, color: 0xff0000, effects: [{ id: 7, duration: 1, amplifier: 1 }] });
  tick(s5, 5);
  check('harming II cloud deals 6 damage', pig5.health === 14, String(pig5.health));

  // player instant effects
  const s6 = mkServer();
  s6.pos = { x: 0.5, y: 64, z: 0.5 };
  spawnCloud263(s6, { x: 0.5, y: 64.5, z: 0.5, radius: 3, waitTime: 0, color: 0xff0000, effects: [{ id: 7, duration: 1, amplifier: 0 }] });
  tick(s6, 5);
  check('harming cloud hurts the player for 3 magic damage', s6.health === 17 && s6.damageLog.length === 1 && s6.damageLog[0].n === 3 && s6.damageLog[0].cause === 'magic', JSON.stringify(s6.damageLog));
  const s7 = mkServer();
  s7.pos = { x: 0.5, y: 64, z: 0.5 };
  s7.health = 10;
  spawnCloud263(s7, { x: 0.5, y: 64.5, z: 0.5, radius: 3, waitTime: 0, color: 0xff0000, effects: [{ id: 6, duration: 1, amplifier: 0 }] });
  tick(s7, 5);
  check('healing cloud heals the player for 2', s7.health === 12 && s7.healLog[0] === 2, String(s7.health));
}

// ---- 13. undead immunity and effect filtering ------------------------------
{
  check('UNDEAD_TYPES263 is a set of 15 legacy undead mob types', UNDEAD_TYPES263 instanceof Set && UNDEAD_TYPES263.size === 15);
  check('isUndeadMob263 identifies a zombie and a skeleton', isUndeadMob263({ type: 54 }) && isUndeadMob263({ type: 51 }) && !isUndeadMob263({ type: 90 }));
  check('canBeAffected263: undead ignore poison and regeneration only',
    !canBeAffected263({ type: 54 }, 19) && !canBeAffected263({ type: 54 }, 10) &&
    canBeAffected263({ type: 54 }, 32) && canBeAffected263({ type: 54 }, 28) &&
    canBeAffected263({ type: 90 }, 19) && canBeAffected263({ type: 90 }, 10));

  const s = mkServer();
  s.pos.x = 50; s.pos.z = 50;
  const pig = addMob(s, 90, 0.2, 64, 0.5);
  const zombie = addMob(s, 54, 0.8, 64, 0.5);
  spawnLingeringCloud263(s, 0.5, 64.5, 0.5, payloadFor(POISON));
  tick(s, 10);
  check('poison cloud affects the pig', pig.effects.has(19));
  check('poison cloud skips the undead zombie', !zombie.effects.has(19));
  check('poison addEffect was called once (pig only)', s.mobs.addEffectCalls.length === 1 && s.mobs.addEffectCalls[0].m === pig);

  const s2 = mkServer();
  s2.pos.x = 50; s2.pos.z = 50;
  const z2 = addMob(s2, 54, 0.5, 64, 0.5);
  spawnLingeringCloud263(s2, 0.5, 64.5, 0.5, payloadFor(OOZING));
  tick(s2, 10);
  check('oozing cloud still affects an undead zombie', z2.effects.has(32) && z2.effects.get(32).duration === 900, JSON.stringify(z2.effects.get(32)));

  const s3 = mkServer();
  s3.pos.x = 0.5; s3.pos.z = 0.5;
  spawnLingeringCloud263(s3, 0.5, 64.5, 0.5, payloadFor(INFESTED));
  tick(s3, 10);
  check('player inside an infested cloud gets the scaled 900-tick effect', s3.effects.has(31) && s3.effects.get(31).duration === 900, JSON.stringify([...s3.effects]));
  check('player effect log records the scaled duration', s3.effectLog.length === 1 && s3.effectLog[0].id === 31 && s3.effectLog[0].dur === 900);
}

// ---- 14. cloud box and horizontal radius checks -----------------------------
{
  const s = mkServer();
  s.pos.x = 50; s.pos.z = 50;
  const inside = addMob(s, 90, 2.0, 64, 0, { width: 0.4 });
  const outside = addMob(s, 90, 2.02, 64, 0, { width: 0.4 });
  const high = addMob(s, 90, 0, 65.0, 0);
  spawnCloud263(s, { x: 0, y: 64, z: 0, radius: 2, waitTime: 0, color: 1, effects: [{ id: 19, duration: 100, amplifier: 0 }] });
  tick(s, 5);
  check('mob at horizontal distance exactly radius is affected', inside.effects.has(19));
  check('mob past the horizontal radius is not affected even if its box overlaps', !outside.effects.has(19));
  check('mob above the 0.5-high cloud box is not affected', !high.effects.has(19));

  // player inside/outside
  const sp = mkServer();
  sp.pos = { x: 0, y: 64, z: 0 };
  spawnCloud263(sp, { x: 0, y: 64, z: 0, radius: 2, waitTime: 0, color: 1, effects: [{ id: 19, duration: 100, amplifier: 0 }] });
  tick(sp, 5);
  check('player inside the cloud is affected', sp.effects.has(19));
  const so = mkServer();
  so.pos = { x: 2.2, y: 64, z: 0 };
  spawnCloud263(so, { x: 0, y: 64, z: 0, radius: 2, waitTime: 0, color: 1, effects: [{ id: 19, duration: 100, amplifier: 0 }] });
  tick(so, 5);
  check('player outside the radius is not affected', !so.effects.has(19));
  const sd = mkServer();
  sd.pos = { x: 0, y: 64, z: 0 };
  sd.health = 0;
  spawnCloud263(sd, { x: 0, y: 64, z: 0, radius: 2, waitTime: 0, color: 1, effects: [{ id: 19, duration: 100, amplifier: 0 }] });
  tick(sd, 5);
  check('a dead player is not affected', !sd.effects.has(19));
}

// ---- 15. no-effect clouds and emptied victim map ----------------------------
{
  const s = mkServer();
  s.pos.x = 0.5; s.pos.z = 0.5;
  addMob(s, 90, 0.5, 64, 0.5);
  const c = spawnCloud263(s, { x: 0.5, y: 64.5, z: 0.5, radius: 3, waitTime: 0, duration: 100, color: 1, effects: [] });
  tick(s, 5);
  check('a cloud with no effects applies nothing and shrinks no radius', s.mobs.addEffectCalls.length === 0 && c.victims.size === 0 && s.effectLog.length === 0);
}

// ---- 16. persistence (26.3 AreaEffectCloud save fields) ---------------------
{
  const s = mkServer();
  s.pos.x = 50; s.pos.z = 50;
  const c = spawnLingeringCloud263(s, 0.5, 64.5, 0.5, { ...payloadFor(POISON), owner: 77 });
  tick(s, 12);
  const packed = packClouds263(s);
  check('packClouds263 returns 1 plain record', packed.length === 1 && packed[0].x === 0.5 && packed[0].y === 64.5 && packed[0].z === 0.5);
  const round = JSON.parse(JSON.stringify(packed));
  check('cloud save record is JSON-safe and keeps age/r/duration/scale/owner',
    round[0].age === 12 && round[0].r < 3 && round[0].duration === 600 && round[0].waitTime === 10 &&
    round[0].reapplicationDelay === 20 && round[0].radiusOnUse === -0.5 &&
    round[0].radiusPerTick === -3 / 600 && round[0].potionDurationScale === 0.25 && round[0].owner === 77 &&
    round[0].effects.length === 1 && round[0].effects[0].id === 19 && round[0].effects[0].duration === 900, JSON.stringify(round[0]));
  const s2 = mkServer();
  loadClouds263(s2, round);
  check('loadClouds263 restores remembered cloud state', s2.lingered.size === 1);
  const loaded = [...s2.lingered.values()][0];
  check('loaded cloud keeps age, radius, duration, effects, owner and no runtime id',
    loaded.age === 12 && near(loaded.r, round[0].r) && loaded.duration === 600 && loaded.waitTime === 10 &&
    loaded.potionDurationScale === 0.25 && loaded.owner === 77 && loaded.effects[0].duration === 900 && loaded.id === null, JSON.stringify({ ...loaded, victims: undefined }));
  s2.nextEid = 2000;
  spawnClouds263(s2);
  const after = [...s2.lingered.values()][0];
  const pkt = s2.sent.find((q) => q.name === 'spawn_entity_cloud');
  check('spawnClouds263 assigns an id and re-emits spawn_entity_cloud', after.id === 2000 && s2.nextEid === 2001 && s2.lingered.get(2000) === after && !!pkt && pkt.entityId === 2000 && pkt.radius === after.r);
  check('spawnClouds263 re-emit sends no break sound or extra puffs', !s2.sent.some((q) => q.name === 'named_sound_effect') && !s2.sent.some((q) => q.name === 'world_particles'));

  // live cloud re-emit keeps its id
  const s3 = mkServer();
  s3.nextEid = 1500;
  const live = spawnCloud263(s3, { x: 1, y: 64, z: 1, puff: false });
  s3.sent.length = 0;
  spawnClouds263(s3);
  check('spawnClouds263 keeps live cloud ids and bumps nextEid past them', live.id === 1500 && s3.lingered.has(1500) && s3.nextEid >= 1501 && s3.sent.some((q) => q.name === 'spawn_entity_cloud' && q.entityId === 1500));

  const nbt = cloudNbt263(c);
  check('cloudNbt263 uses the 26.3 save field names',
    nbt.id === 'minecraft:area_effect_cloud' && Array.isArray(nbt.Pos) && nbt.Age === c.age && nbt.Duration === 600 &&
    nbt.WaitTime === 10 && nbt.ReapplicationDelay === 20 && nbt.DurationOnUse === 0 && nbt.RadiusOnUse === -0.5 &&
    nbt.RadiusPerTick === -3 / 600 && near(nbt.Radius, c.r) && nbt.potion_duration_scale === 0.25 &&
    nbt.potion_contents && nbt.potion_contents.custom_color === c.color &&
    nbt.potion_contents.custom_effects[0].id === 19 && nbt.potion_contents.custom_effects[0].duration === 900 &&
    nbt.Owner === 77, JSON.stringify(nbt));
  const so = mkServer();
  so.playerEid = 5;
  const own = spawnLingeringCloud263(so, 0, 64, 0, payloadFor(POISON));
  const ownPlain = lingeringCloud263(0, 64, 0, payloadFor(POISON));
  check('owner comes from payload or server player eid, and Owner is omitted when unknown',
    own.owner === 5 && cloudNbt263(own).Owner === 5 && ownPlain.owner === null && !('Owner' in cloudNbt263(ownPlain)));
  const none = packClouds263(mkServer());
  check('packClouds263 returns an empty array for no clouds', Array.isArray(none) && none.length === 0);
  const s4 = mkServer();
  loadClouds263(s4, null);
  check('loadClouds263 tolerates missing data', s4.lingered.size === 0);
}

// ---- 17. all 26.3 brewing potions -> clouds --------------------------------
{
  const potions = Object.entries(brewing.potions);
  check('brewing263.json has 45 26.3 potions', potions.length === 45, String(potions.length));
  check('brewing263.json has 279 official 26.3 recipes', brewing.recipes.length === 279, String(brewing.recipes.length));
  const lingeringRecipes = brewing.recipes.filter((r) => r.output && r.output.itemId === 441);
  check('brewing263.json has 108 lingering-potion output recipes', lingeringRecipes.length === 108, String(lingeringRecipes.length));
  const proto = Object.create(LocalServer.prototype);
  let bad = 0, built = 0, empty = 0, maxDur = 0;
  for (const [name, pot] of potions) {
    const payload = proto.potionPayload({ id: 441, count: 1, damage: pot.damage, nbt: null });
    const want = (pot.effects || []).map((e) => e.id).sort((a, b) => a - b).join(',');
    const got = payload.effects.map((e) => e.id).sort((a, b) => a - b).join(',');
    if (want !== got) { bad++; continue; }
    const cloud = lingeringCloud263(1, 64, 2, payload);
    if (cloud.effects.length !== (pot.effects || []).length) { bad++; continue; }
    for (let i = 0; i < cloud.effects.length; i++) {
      const e = cloud.effects[i];
      const scaled = withScaledDuration263(e, cloud.potionDurationScale);
      const rawDur = pot.effects[i].duration | 0;
      const wantDur = rawDur === -1 ? -1 : rawDur === 0 ? 0 : Math.max(1, Math.floor(rawDur * 0.25));
      if (scaled.duration !== wantDur || e.id !== pot.effects[i].id || e.amplifier !== pot.effects[i].amplifier) { bad++; break; }
      if (e.duration > maxDur) maxDur = e.duration;
    }
    if (cloud.effects.length) built++; else empty++;
  }
  check('every 26.3 brewing potion builds a cloud with matching scaled effects', bad === 0, String(bad));
  check('41 effect potions build clouds and 4 no-effect potions (awkward, mundane, thick, water) stay empty', built === 41 && empty === 4, `${built}/${empty}`);
  const srcMax = Math.max(...potions.flatMap(([, p]) => (p.effects || []).map((e) => e.duration | 0)));
  check('potion durations match brewing263.json (3600-tick effects scale to 900)', maxDur === srcMax && srcMax >= 3600 && withScaledDuration263({ id: 19, duration: 3600 }, 0.25).duration === 900, `${maxDur}/${srcMax}`);
  const outNames = new Set(lingeringRecipes.map((r) => r.output.potion));
  let missing = 0;
  for (const n of outNames) if (!brewing.potions[n]) missing++;
  check('all 45 lingering recipe outputs exist in the potions table', outNames.size === 45 && missing === 0, `${outNames.size}/${missing}`);
  const effectIds = new Set();
  for (const [, pot] of potions) for (const e of pot.effects || []) effectIds.add(e.id);
  const expectedIds = [1, 2, 5, 6, 7, 8, 10, 11, 12, 13, 14, 16, 18, 19, 28, 31, 32, 33, 34];
  check('26.3 brewing effects cover all 19 effect ids (including 31-34 trial effects)',
    expectedIds.every((id) => effectIds.has(id)) && effectIds.size === expectedIds.length, [...effectIds].sort((a, b) => a - b).join(','));
  // every lingering recipe that produces an effect potion gives a working cloud
  let recipeClouds = 0, recipeBad = 0;
  for (const r of lingeringRecipes) {
    const pot = brewing.potions[r.output.potion];
    if (!pot) { recipeBad++; continue; }
    const payload = proto.potionPayload({ id: 441, count: 1, damage: pot.damage, nbt: null });
    const cloud = lingeringCloud263(0, 0, 0, payload);
    const want = (pot.effects || []).length;
    if (cloud.effects.length !== want || cloud.duration !== 600 || cloud.r !== 3 || cloud.potionDurationScale !== 0.25) { recipeBad++; continue; }
    recipeClouds++;
  }
  check('all 108 lingering recipes produce valid 26.3 clouds', recipeBad === 0 && recipeClouds === 108, `${recipeClouds}/${recipeBad}`);
}

// ---- 18. particle helper direct check --------------------------------------
{
  const s = mkServer();
  const c = lingeringCloud263(10, 65, 20, payloadFor(POISON));
  c.age = 3; c.waiting = false; c.id = 42;
  s.sent.length = 0;
  lingeredPuff263(s, c, 12);
  const puffs = s.sent;
  check('lingeredPuff263 emits one local world_particles packet per particle (not 6 ring clusters)',
    puffs.length === 12 && puffs.every((q) => q.name === 'world_particles' && q.particleId === 28 &&
      q.particles === 1 && q.offsetX === 0 && q.offsetY === 0 && q.offsetZ === 0 && q.particleData === 0));
  check('lingeredPuff263 particle count matches the request', puffs.reduce((n, q) => n + q.particles, 0) === 12);
  check('lingeredPuff263 emits random disc positions on the cloud y plane within radius',
    puffs.every((q) => Math.hypot(q.x - 10, q.z - 20) <= 3 + 1e-6 && q.y === 65 && q.particle263.color === (c.color >>> 0) &&
      q.x >= 10 - 3 && q.x <= 10 + 3 && q.z >= 20 - 3 && q.z <= 20 + 3));
  const radii = new Set(puffs.map((q) => Math.hypot(q.x - 10, q.z - 20).toFixed(6)));
  check('lingeredPuff263 positions are not clustered on rings (many distinct radii/angles)',
    radii.size > 6, String(radii.size));

  // Exact clientTick formula with a seeded RandomSource: angle = nextFloat()*2pi,
  // distance = sqrt(nextFloat())*radius; one point per call.
  const s2 = mkServer();
  const c2 = createCloud263({ x: 10, y: 65, z: 20, radius: 4, waitTime: 0, color: 0x336699, seed: 1234 });
  c2.waiting = false; c2.id = 77;
  const c3 = createCloud263({ x: 10, y: 65, z: 20, radius: 4, waitTime: 0, color: 0x336699, seed: 1234 });
  c3.waiting = false; c3.id = 77;
  const rng = new JavaRandom(1234);
  const twoPi = Math.fround(Math.PI * 2);
  const pts = cloudParticlePoints263(c2, 5);
  lingeredPuff263(s2, c3, 5);
  let formulaBad = 0;
  for (let i = 0; i < 5; i++) {
    const angle = Math.fround(rng.nextFloat() * twoPi);
    const distance = Math.fround(Math.sqrt(rng.nextFloat()) * 4);
    const ex = 10 + Math.cos(angle) * distance;
    const ez = 20 + Math.sin(angle) * distance;
    if (!near(pts[i].x, ex, 1e-12) || !near(pts[i].z, ez, 1e-12) || pts[i].y !== 65 ||
        !near(s2.sent[i].x, ex, 1e-12) || !near(s2.sent[i].z, ez, 1e-12)) formulaBad++;
  }
  check('cloudParticlePoints263 follows the exact 26.3 random disc draw order/formula', formulaBad === 0, String(formulaBad));
  check('seeded cloud random stream is repeatable and per-cloud stateful',
    near(pts[0].x, cloudParticlePoints263(createCloud263({ x: 10, y: 65, z: 20, radius: 4, waitTime: 0, color: 0x336699, seed: 1234 }), 1)[0].x, 1e-12) &&
    cloudParticlePoints263(c2, 1)[0].x !== pts[0].x);

  // Waiting clouds: count 2 calls use radius 0.2 and may pick DEFAULT_PARTICLE
  // (colour -1) after the angle/distance draws (clientTick lines 160-178).
  const wc = createCloud263({ x: 0, y: 64, z: 0, radius: 3, waitTime: 10, age: 0, color: 0x123456, seed: 7 });
  wc.waiting = true; wc.id = 88;
  const wpts = cloudParticlePoints263(wc, 40);
  check('waiting disc points use radius 0.2 and exact y',
    wpts.every((p) => Math.hypot(p.x, p.z) <= 0.2 + 1e-6 && p.y === 64 && p.distance <= 0.2 + 1e-6));
  check('waiting entity_effect picks cloud colour or DEFAULT_PARTICLE colour -1',
    wpts.every((p) => p.particle.color === 0x123456 || p.particle.color === 0xffffffff) &&
    wpts.some((p) => p.particle.color === 0xffffffff) && wpts.some((p) => p.particle.color === 0x123456));

  // Active tick default count: ceil(pi*r^2) points, each its own packet.
  const sTick = mkServer();
  const ac = spawnCloud263(sTick, { x: 0.5, y: 64.5, z: 0.5, radius: 4, duration: 1000, waitTime: 0, effects: [], puff: false });
  ac.age = 9; ac.waiting = false; sTick.sent.length = 0;
  lingeredTick263(sTick);
  const tp = sTick.sent.filter((q) => q.name === 'world_particles');
  check('active cloud tick emits ceil(pi*r^2) points, one local packet each',
    tp.length === Math.ceil(Math.PI * 4 * 4) && tp.every((q) => q.particles === 1 && q.offsetX === 0 && q.offsetY === 0 && q.offsetZ === 0),
    String(tp.length));
}

console.log(`area-cloud263: ${passed} passed, ${failed} failed`);
if (failed) {
  for (const f of failures.slice(0, 30)) console.log('  FAIL ' + f);
  process.exit(1);
}
