// Focused test for live 26.3 entity IDs and data (entities-live263.js).
// Run: node tests/test-entities-live263.mjs
import fs from 'node:fs';
import {
  initEntitiesLive263, LEGACY_MOB_ENTITY263, ITEM_ENTITY263,
  PROJECTILE_ENTITY263, mobType263, legacyTypeFromMob263, mobDimensions263,
  itemEntity263Name, projectileKind263, itemDrop263, mobLoot263DropName,
  validateLiveEntities263,
} from '../app/js/local/vanilla26/entities-live263.js';
import { initIds263 } from '../app/js/world/ids263.js';
import { getEntity263ByName } from '../app/js/world/entities263.js';
import { initItemDefaults263 } from '../app/js/world/itemDefaults263.js';
import { initItems263 } from '../app/js/world/items263.js';
import { initBlocks263 } from '../app/js/world/blocks263.js';

const root = new URL('../', import.meta.url).pathname;
const load = (p) => JSON.parse(fs.readFileSync(root + p, 'utf8'));
const blocks263 = load('app/data/mc263-blocks.json');
const items263 = load('app/data/mc263-items.json');
const entities263 = load('app/data/mc263-entities.json');
const blocks18 = load('app/data/blocks.json');
const items18 = load('app/data/items.json');
const defaults263 = load('app/data/mc263-item-defaults.json');

initBlocks263(blocks263);
initItems263(items263);
initItemDefaults263(defaults263);
initIds263({ blocks263, items263, entities263, blocks18, items18 });
initEntitiesLive263({ entities263 });

let passed = 0, failed = 0;
const failures = [];
function check(name, cond, detail = '') {
  if (cond) { passed++; return; }
  failed++;
  failures.push(name + (detail ? ': ' + detail : ''));
}

// Every live mob type from mobs.js T/MAXHP maps to a real 26.3 entity.
const MOB_TYPES = [50, 51, 52, 54, 55, 56, 57, 58, 59, 60, 61, 62, 63, 64, 65, 66, 67, 68,
  90, 91, 92, 93, 94, 95, 96, 97, 98, 99, 100, 101, 102, 103, 104, 105, 106, 107, 108, 109,
  110, 111, 112, 113, 114, 115, 116, 117, 120];
for (const type of MOB_TYPES) {
  const m = mobType263(type);
  check(`mob ${type} maps`, !!m);
  if (!m) continue;
  const reg = getEntity263ByName(m.name);
  check(`mob ${type} registry exists`, !!reg, m.name);
  check(`mob ${type} name has minecraft prefix`, m.fullName === 'minecraft:' + m.name);
  check(`mob ${type} 26.3 id matches registry`, reg && m.id === reg.id, `${m.id}/${reg && reg.id}`);
  check(`mob ${type} dimensions match registry`, reg && m.width === reg.width && m.height === reg.height);
  check(`mob ${type} inverse`, legacyTypeFromMob263(m.name) === type, String(legacyTypeFromMob263(m.name)));
}

// Anchors and dimensions.
check('creeper 26.3 id 32', mobType263(50).id === 32);
check('creeper size', mobType263(50).width === 0.6 && mobType263(50).height === 1.7);
check('pig 26.3 id 101', mobType263(90).id === 101);
check('pig size', mobType263(90).width === 0.9 && mobType263(90).height === 0.9);
check('zombie 26.3 id 154', mobType263(54).id === 154);
check('villager 26.3 id 143', mobType263(120).id === 143);
check('enderman height', mobDimensions263(58).height === 2.9);
check('ghast width', mobDimensions263(56).width === 4);
check('legendary pigman name', mobType263(57).name === 'zombified_piglin');
check('unknown mob null', mobType263(9999) === null);
check('unknown inverse null', legacyTypeFromMob263('not_a_mob_263') === null);
check('LEGACY_MOB_ENTITY263 has 51 entries', Object.keys(LEGACY_MOB_ENTITY263).length === 51);
check('mobDimensions263 unknown null', mobDimensions263(9999) === null);

// Item entity and item drops.
check('item entity 26.3 id', ITEM_ENTITY263.id === getEntity263ByName('item').id);
check('item entity name', itemEntity263Name() === 'minecraft:item');
{
  const d = itemDrop263({ id: 1, damage: 0 });
  check('stone drop item 26.3 id 1', d.itemId === 1 && d.fullName === 'minecraft:stone', JSON.stringify(d));
  check('stone drop stack 64', d.stackSize === 64);
  check('stone drop entity item', d.entity.name === 'item' && d.entity.fullName === 'minecraft:item');
  const sword = itemDrop263({ id: 276, damage: 5 });
  check('diamond sword drop 26.3 name', sword.fullName === 'minecraft:diamond_sword' && sword.stackSize === 1, JSON.stringify(sword));
  const wool = itemDrop263({ id: 35, damage: 14 });
  check('red wool drop 26.3 name', wool.fullName === 'minecraft:red_wool', wool.fullName);
  check('unknown damage ignored', mobLoot263DropName(1, 0) === 'minecraft:stone');
  check('gold bar drop', mobLoot263DropName(266, 0) === 'minecraft:gold_ingot', mobLoot263DropName(266, 0));
  check('emerald drop', mobLoot263DropName(388, 0) === 'minecraft:emerald', mobLoot263DropName(388, 0));
}

// Projectile entities by name, kernel kind index and legacy object type id.
check('arrow 26.3 id 6', projectileKind263(0).name === 'arrow' && projectileKind263(0).id === 6);
check('snowball kernel kind 1', projectileKind263(1).name === 'snowball' && projectileKind263(1).id === 123);
check('egg kernel kind 2', projectileKind263(2).name === 'egg' && projectileKind263(2).id === 40);
check('pearl kernel kind 3', projectileKind263(3).name === 'ender_pearl' && projectileKind263(3).id === 45);
check('potion kernel kind 4', projectileKind263(4).name === 'splash_potion' && projectileKind263(4).id === 108);
check('rocket kernel kind 5', projectileKind263(5).name === 'firework_rocket' && projectileKind263(5).id === 54);
check('spectral arrow by name', projectileKind263('spectral_arrow').id === 126);
check('legacy arrow object type 60', projectileKind263(60).name === 'arrow');
check('legacy snowball object type 61', projectileKind263(61).name === 'snowball');
check('legacy egg object type 62', projectileKind263(62).name === 'egg');
check('legacy pearl object type 65', projectileKind263(65).name === 'ender_pearl');
check('wither skull by name', projectileKind263('wither_skull').id === 151);
check('projectile names fullName', PROJECTILE_ENTITY263.arrow.fullName === 'minecraft:arrow');
check('unknown projectile null', projectileKind263(9999) === null);

// Consistency check.
{
  const v = validateLiveEntities263();
  check('validateLiveEntities263 ok', v.ok, JSON.stringify(v.errors.slice(0, 5)));
}

console.log(`entities-live263: ${passed} passed, ${failed} failed`);
if (failed) {
  for (const f of failures.slice(0, 20)) console.log('  FAIL ' + f);
  process.exit(1);
}
