// Item 6 (26.3 tags): mobs.js tag wiring.
//   * smite / bane melee bonus reads entity_type tags (sensitive_to_smite,
//     sensitive_to_bane_of_arthropods) in native 26.3 worlds; legacy 1.8
//     worlds keep the old hardcoded id lists.
//   * breeding foods read the real *_food item tags (pig_food, cow_food,
//     chicken_food, wolf_food, cat_food, frog_food, armadillo_food,
//     camel_food, fox_food, villager_plantable_seeds) in 26.3 worlds.
//   * villager willingness quota by item name in 26.3 worlds.
//   * _lootCtx: ctx[4] mainhand_smelts from the smelts_loot enchantment tag
//     (fire_aspect), ctx[10..13] attacker/source type ids and ctx[15] damage
//     tag bits from m._lootDmg.
// Run: node tests/test-mobs-tags263.mjs
import fs from 'node:fs';
import { LocalServer } from '../app/js/local/server.js';
import { Mobs, mobName263 } from '../app/js/local/mobs.js';
import { newEffects } from '../app/js/local/vanilla/effects.js';
import { initItemDefaults263 } from '../app/js/world/itemDefaults263.js';
import { initIds263 } from '../app/js/world/ids263.js';

const root = process.cwd() + '/';
const load = (p) => JSON.parse(fs.readFileSync(root + p, 'utf8'));
initItemDefaults263(load('app/data/mc263-item-defaults.json'));
initIds263({
  blocks263: load('app/data/mc263-blocks.json'),
  items263: load('app/data/mc263-items.json'),
  entities263: load('app/data/mc263-entities.json'),
  blocks18: load('app/data/blocks.json'),
  items18: load('app/data/items.json'),
  convertTables: new Uint8Array(fs.readFileSync(root + 'app/data/mc263-convert.bin')),
});

let passed = 0, failed = 0;
const ok = (name, cond, detail = '') => {
  if (cond) { passed++; } else { failed++; console.log(`FAIL ${name}${detail ? ' :: ' + detail : ''}`); }
};

function mkServer(generator) {
  const s = Object.create(LocalServer.prototype);
  s.generator = generator;
  s.seed = '42'; s.seedString = '42';
  s.game = { username: 'Test', heldSlot: 0, gameMode: 0 };
  s.gameMode = 0; s.difficulty = 2;
  s.sent = [];
  s.send = (p) => s.sent.push(p);
  s.health = 20; s.food = 20; s.sat = 5; s.exhaustion = 0;
  s.effects = newEffects();
  s.hurtCd = 0; s.blockT = 0; s.burnT = 0;
  s.sinv = { main: new Array(36).fill(null), armor: new Array(4).fill(null), craft: new Array(4).fill(null), cursor: null };
  s.stackSize = new Map(); s.maxDura = new Map();
  s.pos = { x: 0.5, y: 64, z: 0.5, yaw: 0, pitch: 0, onGround: true };
  s.fallStart = 0;
  s.tickN = 100;
  s.fx = new Map();
  s.ridingBoat = -1; s.ridingCart = -1; s.ridingHorse = -1; s.ridingPig = -1;
  s.stats = {}; s.achs = new Set(); s.score = null;
  s.rules = { keepInventory: false, showDeathMessages: true, doMobLoot: false };
  s.drops = new Map();
  s.disp = new Map();
  s.anvilEnchPairs = (it) => (it && it.nbt && it.nbt.ench ? it.nbt.ench.map((e) => [e.id, e.lvl]) : []);
  s.syncInventory = () => {}; s.markDirty = () => {};
  s.stat = () => {}; s.achUnlock = () => {}; s.onAcquire = () => {};
  s.spawnDrop = () => {}; s.addExhaustion = () => {};
  s.damage = () => {}; s.openTrade = () => {};
  s.getBlock = () => 0; s.blockDef = () => ({}); s.setBlock = () => {};
  s.isOpaqueCube = () => false; s.solidAt = () => false;
  const mobs = new Mobs(s);
  s.mobs = mobs;
  return { s, mobs };
}

let nextId = 1;
function addMob(mobs, type, extra = {}) {
  const id = nextId++;
  const m = {
    id, type, x: 0.5, y: 64, z: 0.5, vx: 0, vy: 0, vz: 0, yaw: 0, pitch: 0,
    health: 100, maxHp: 100, effects: newEffects(), baby: 0, love: 0, cool: 0,
    burnT: 0, width: 0.6, height: 1.8, onGround: true, ...extra,
  };
  mobs.list.set(id, m);
  return m;
}
const heldItem = (id, name, extra = {}) => ({ id, name, count: 1, damage: 0, nbt: null, ...extra });
function swordHit(mobs, s, m, ench, weaponId = 267) {
  s.sinv.main[0] = { id: weaponId, count: 1, damage: 0, nbt: ench ? { ench } : null };
  const before = m.health;
  mobs.onUseEntity({ target: m.id, mouse: 1 });
  return before - m.health;
}

// ---- 1. mob name map --------------------------------------------------------
ok('mobName263 zombie=54', mobName263(54) === 'zombie');
ok('mobName263 zombified_piglin=57', mobName263(57) === 'zombified_piglin');
ok('mobName263 snow_golem=97', mobName263(97) === 'snow_golem');
ok('mobName263 polar_bear=112', mobName263(112) === 'polar_bear');
ok('mobName263 bee=124', mobName263(124) === 'bee');
ok('mobName263 zombie_nautilus=158', mobName263(158) === 'zombie_nautilus');
ok('mobName263 unknown=null', mobName263(9999) === null);

// ---- 2. smite: entity tag sensitive_to_smite (undead) ----------------------
{
  const { s, mobs } = mkServer('263');
  const base = swordHit(mobs, s, addMob(mobs, 92), null); // cow plain hit
  ok('sword base damage is 6', base === 6, String(base));
  for (const [type, label] of [[54, 'zombie'], [51, 'skeleton'], [64, 'wither'], [125, 'bogged'], [128, 'camel_husk'], [143, 'parched'], [158, 'zombie_nautilus'], [156, 'wither_skeleton']]) {
    const d = swordHit(mobs, s, addMob(mobs, type), [{ id: 17, lvl: 2 }]);
    ok(`263 smite II +5 vs ${label} (${type})`, d === 11, String(d));
  }
  for (const [type, label] of [[92, 'cow'], [52, 'spider'], [50, 'creeper'], [99, 'iron_golem']]) {
    const d = swordHit(mobs, s, addMob(mobs, type), [{ id: 17, lvl: 2 }]);
    ok(`263 smite II no bonus vs ${label} (${type})`, d === 6, String(d));
  }
  ok('263 smite I deals +2.5 (zombie 8.5)', swordHit(mobs, s, addMob(mobs, 54), [{ id: 17, lvl: 1 }]) === 8.5);
}

// ---- 3. bane: entity tag sensitive_to_bane_of_arthropods -------------------
{
  const { s, mobs } = mkServer('263');
  for (const [type, label] of [[52, 'spider'], [59, 'cave_spider'], [60, 'silverfish'], [67, 'endermite'], [124, 'bee']]) {
    const m = addMob(mobs, type);
    const d = swordHit(mobs, s, m, [{ id: 18, lvl: 2 }]);
    ok(`263 bane II +5 vs ${label} (${type})`, d === 11, String(d));
    const fx = m.effects.get(2);
    ok(`263 bane inflicts Slowness IV on ${label}`, !!fx && fx.amplifier === 3, JSON.stringify(fx || null));
  }
  for (const [type, label] of [[54, 'zombie'], [92, 'cow'], [51, 'skeleton']]) {
    const m = addMob(mobs, type);
    const d = swordHit(mobs, s, m, [{ id: 18, lvl: 2 }]);
    ok(`263 bane II no bonus vs ${label} (${type})`, d === 6, String(d));
    ok(`263 bane no slowness on ${label}`, !m.effects.get(2));
  }
}

// ---- 4. legacy 1.8 world keeps the old hardcoded lists ---------------------
{
  const { s, mobs } = mkServer(undefined);
  ok('legacy smite vs zombie 54', swordHit(mobs, s, addMob(mobs, 54), [{ id: 17, lvl: 2 }]) === 11);
  ok('legacy smite vs wither 64', swordHit(mobs, s, addMob(mobs, 64), [{ id: 17, lvl: 2 }]) === 11);
  ok('legacy smite vs bogged 125 (not in old list)', swordHit(mobs, s, addMob(mobs, 125), [{ id: 17, lvl: 2 }]) === 6);
  ok('legacy bane vs spider 52', swordHit(mobs, s, addMob(mobs, 52), [{ id: 18, lvl: 2 }]) === 11);
  ok('legacy bane vs bee 124 (not in old list)', swordHit(mobs, s, addMob(mobs, 124), [{ id: 18, lvl: 2 }]) === 6);
  ok('legacy world does not use entity tags', mobs.tags263On() === false);
}

// ---- 5. breeding foods from item tags (263) --------------------------------
{
  const { s, mobs } = mkServer('263');
  ok('263 tags active', mobs.tags263On() === true);

  function feed(type, held, extra = {}) {
    const m = addMob(mobs, type, { love: 0, cool: 0, baby: 0, ...extra });
    s.sinv.main[0] = held;
    const res = mobs.breedFeed(m, held);
    return { m, res, slot: s.sinv.main[0] };
  }
  let r = feed(90, heldItem(391, null)); // pig carrot
  ok('263 pig eats carrot (tag pig_food)', r.res === true && r.m.love === 600);
  ok('263 pig carrot consumed', !r.slot || r.slot.count === 0);
  r = feed(90, heldItem(296, null)); // wheat
  ok('263 pig refuses wheat', r.res === false && r.m.love === 0 && r.slot.count === 1);
  r = feed(90, heldItem(7001, null));
  ok('263 pig eats beetroot', r.res === true && r.m.love === 600);
  r = feed(92, heldItem(296, null)); // cow wheat
  ok('263 cow eats wheat', r.res === true && r.m.love === 600);
  r = feed(92, heldItem(391, null)); // cow refuses carrot? (cow_food = wheat only)
  ok('263 cow refuses carrot', r.res === false && r.m.love === 0);
  r = feed(93, heldItem(295, null)); // chicken wheat seeds
  ok('263 chicken eats wheat_seeds', r.res === true && r.m.love === 600);
  r = feed(93, heldItem(296, null)); // wheat not in chicken_food
  ok('263 chicken refuses wheat', r.res === false);
  r = feed(95, heldItem(363, null)); // wolf beef
  ok('263 wolf eats beef (tag wolf_food)', r.res === true && r.m.love === 600);
  r = feed(95, heldItem(296, null));
  ok('263 wolf refuses wheat', r.res === false);
  r = feed(129, heldItem(349, null)); // cat cod
  ok('263 cat eats cod (tag cat_food)', r.res === true && r.m.love === 600);
  r = feed(129, heldItem(363, null)); // cat refuses beef
  ok('263 cat refuses beef', r.res === false);
  r = feed(134, heldItem(341, null)); // frog slime_ball
  ok('263 frog eats slime_ball (tag frog_food)', r.res === true && r.m.love === 600);
  r = feed(134, heldItem(296, null));
  ok('263 frog refuses wheat', r.res === false);
  r = feed(122, heldItem(375, null)); // armadillo spider_eye
  ok('263 armadillo eats spider_eye (tag armadillo_food)', r.res === true && r.m.love === 600);
  r = feed(127, heldItem(81, null)); // camel cactus
  ok('263 camel eats cactus (tag camel_food)', r.res === true && r.m.love === 600);
  r = feed(133, heldItem(6319, null));
  ok('263 fox eats sweet_berries (tag fox_food)', r.res === true && r.m.love === 600);
  r = feed(133, heldItem(296, null));
  ok('263 fox refuses wheat', r.res === false);
  r = feed(100, heldItem(260, null)); // horse apple
  ok('263 horse eats apple (tag horse_food)', r.res === true && r.m.love === 600);
  r = feed(91, heldItem(296, null)); // sheep wheat
  ok('263 sheep eats wheat (tag sheep_food)', r.res === true && r.m.love === 600);
  r = feed(101, heldItem(391, null)); // rabbit carrot
  ok('263 rabbit eats carrot (tag rabbit_food)', r.res === true && r.m.love === 600);
  r = feed(96, heldItem(296, null)); // mooshroom -> cow_food
  ok('263 mooshroom eats wheat', r.res === true && r.m.love === 600);
  r = feed(120, heldItem(392, null)); // villager potato -> willing accumulator
  ok('263 villager accepts potato into its inventory', r.res === true && r.m.vinv && r.m.vinv.length === 1 && r.m.vinv[0].count === 1);
  ok('263 villager does not enter love mode from feeding', !r.m.love);
  r = feed(120, heldItem(296, null)); // wheat not plantable seed / not food
  ok('263 villager refuses wheat', r.res === false);
  r = feed(120, heldItem(295, null)); // wheat_seeds is plantable but not in the villager_food component
  ok('263 villager refuses wheat_seeds (villager_food component only bread/carrot/potato/beetroot)', r.res === false && (!r.m.vinv || r.m.vinv.length === 0) && r.slot && r.slot.count === 1);
  r = feed(120, heldItem(297, null)); // bread is a real villager_food item (nutrition 4)
  ok('263 villager accepts bread into its inventory', r.res === true && r.m.vinv && r.m.vinv.length === 1 && r.m.vinv[0].count === 1);
  // baby grows with tag food
  const baby = addMob(mobs, 90, { baby: 1000, love: 0, cool: 0 });
  s.sinv.main[0] = heldItem(391, null);
  ok('263 piglet grows with carrot', mobs.breedFeed(baby, s.sinv.main[0]) === true && baby.baby === 900);
}

// ---- 6. legacy breeding foods unchanged ------------------------------------
{
  const { s, mobs } = mkServer(undefined);
  const pig = addMob(mobs, 90);
  s.sinv.main[0] = heldItem(391, null);
  ok('legacy pig eats carrot (id 391)', mobs.breedFeed(pig, s.sinv.main[0]) === true && pig.love === 600);
  const cow = addMob(mobs, 92);
  s.sinv.main[0] = heldItem(296, null);
  ok('legacy cow eats wheat (id 296)', mobs.breedFeed(cow, s.sinv.main[0]) === true && cow.love === 600);
  const wolf = addMob(mobs, 95);
  s.sinv.main[0] = heldItem(296, null);
  ok('legacy wolf refuses wheat', mobs.breedFeed(wolf, s.sinv.main[0]) === false);
  const bee = addMob(mobs, 124);
  s.sinv.main[0] = heldItem(0, 'dandelion');
  ok('legacy world ignores 26.3 bee_food tag', mobs.breedFeed(bee, s.sinv.main[0]) === false);
}

// ---- 7. villager willingness quota (263 vs legacy) -------------------------
{
  const { mobs } = mkServer('263');
  const v = addMob(mobs, 120, { vinv: [{ id: 392, count: 12, damage: 0, nbt: null }] });
  ok('263 villagerWilling 12 potatoes', mobs.villagerWilling(v) === true);
  ok('263 villagerWilling consumes the 12 potatoes', v.vinv.length === 0);
  const v2 = addMob(mobs, 120, { vinv: [{ id: 392, count: 11, damage: 0, nbt: null }] });
  ok('263 villagerWilling 11 potatoes = false', mobs.villagerWilling(v2) === false && v2.vinv[0].count === 11);
  const v3 = addMob(mobs, 120, { vinv: [{ id: 297, count: 3, damage: 0, nbt: null }] });
  ok('263 villagerWilling 3 bread', mobs.villagerWilling(v3) === true && v3.vinv.length === 0);
  const v4 = addMob(mobs, 120, { vinv: [{ id: 7001, count: 12, damage: 0, nbt: null }] });
  ok('263 villagerWilling 12 beetroot', mobs.villagerWilling(v4) === true && v4.vinv.length === 0);
  const v5 = addMob(mobs, 120, { vinv: [{ id: 295, count: 12, damage: 0, nbt: null }] });
  ok('263 villagerWilling ignores 12 wheat_seeds', mobs.villagerWilling(v5) === false);
  const v6 = addMob(mobs, 120, { vinv: [{ id: 297, count: 2, damage: 0, nbt: null }, { id: 297, count: 1, damage: 0, nbt: null }] });
  ok('263 villagerWilling sums bread stacks', mobs.villagerWilling(v6) === true && v6.vinv.length === 0);
}
{
  const { mobs } = mkServer(undefined);
  const v = addMob(mobs, 120, { vinv: [{ id: 392, count: 12, damage: 0, nbt: null }] });
  ok('legacy villagerWilling 12 potatoes (ids)', mobs.villagerWilling(v) === true);
  const v2 = addMob(mobs, 120, { vinv: [{ id: 392, count: 12, damage: 0, nbt: null }] });
  ok('legacy villagerWilling uses ids not names', (() => {
    v2.vinv[0] = { id: 0, name: 'potato', count: 12, damage: 0, nbt: null };
    return mobs.villagerWilling(v2) === false;
  })());
}

// ---- 8. _lootCtx: smelts_loot, attacker ids, damage tag bits ---------------
{
  const { s, mobs } = mkServer('263');
  const m = addMob(mobs, 50);
  s.sinv.main[0] = heldItem(267, null, { nbt: { ench: [{ id: 20, lvl: 1 }] } });
  let ctx = mobs._lootCtx(m, 1, 0);
  ok('263 ctx[4] mainhand_smelts=1 with fire_aspect (id 20)', ctx[4] === 1, String(ctx[4]));
  ok('263 ctx stays length 17', ctx.length === 17);
  s.sinv.main[0] = heldItem(267, null, { nbt: { ench: [{ id: 16, lvl: 1 }] } });
  ctx = mobs._lootCtx(m, 1, 0);
  ok('263 ctx[4]=0 with sharpness only', ctx[4] === 0, String(ctx[4]));
  s.sinv.main[0] = null;
  ctx = mobs._lootCtx(m, 1, 0);
  ok('263 ctx[4]=0 with empty hand', ctx[4] === 0);

  m._lootDmg = { attacker: 51, direct: 0, source: 51, directEntity: 0, projectile: true };
  ctx = mobs._lootCtx(m, 1, 0);
  ok('263 ctx[10] attacker = skeleton id 51', ctx[10] === 51, String(ctx[10]));
  ok('263 ctx[12] source = 51', ctx[12] === 51);
  ok('263 ctx[11]/ctx[13] direct = 0', ctx[11] === 0 && ctx[13] === 0);
  ok('263 ctx[15] projectile bit 1', ctx[15] === 1, String(ctx[15]));
  m._lootDmg = { lightning: true };
  ok('263 ctx[15] lightning bit 2', mobs._lootCtx(m, 0, 0)[15] === 2);
  m._lootDmg = { explosion: true, fire: true };
  ok('263 ctx[15] explosion|fire bits 4|8', mobs._lootCtx(m, 0, 0)[15] === 12);
  m._lootDmg = { attacker: 51, projectile: true, fire: true };
  ok('263 ctx[15] combined bits 1|8', mobs._lootCtx(m, 1, 0)[15] === 9, String(mobs._lootCtx(m, 1, 0)[15]));
  m._lootDmg = null;
  ok('263 no _lootDmg leaves ctx[10..15]=0', (() => {
    const c = mobs._lootCtx(m, 0, 0);
    return c[10] === 0 && c[11] === 0 && c[12] === 0 && c[13] === 0 && c[15] === 0;
  })());

  // non-lethal hit clears _lootDmg
  const target = addMob(mobs, 54);
  target._lootDmg = { projectile: true, attacker: 51 };
  mobs.hurt(target.id, 1, 0, 0);
  ok('non-lethal hurt clears _lootDmg', target._lootDmg === null);
  ok('_lootCtx after cleared hit has no projectile bit', mobs._lootCtx(target, 1, 0)[15] === 0);
}
{
  const { s, mobs } = mkServer(undefined);
  const m = addMob(mobs, 50);
  s.sinv.main[0] = heldItem(267, null, { nbt: { ench: [{ id: 20, lvl: 1 }] } });
  m._lootDmg = { projectile: true, attacker: 51 };
  const ctx = mobs._lootCtx(m, 1, 0);
  ok('legacy ctx[4] stays 0 even with fire_aspect', ctx[4] === 0);
  ok('legacy ctx[15] stays 0', ctx[15] === 0);
  ok('legacy ctx[10] stays 0', ctx[10] === 0);
}

console.log(`mobs-tags263: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
