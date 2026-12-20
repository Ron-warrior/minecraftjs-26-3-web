// 26.3 added-mob stats table checks (legacy ids 121..159).
// Run: node tests/test-mob-stats263.mjs
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import {
  MOB_STATS263, MOB_STATS263_BY_TYPE, MOB_STATS263_BY_NAME, mobStats263, mobStat263,
} from '../app/js/local/vanilla26/mob-stats263.js';

let passed = 0, failed = 0;
const fails = [];
function ok(name, cond, detail = '') {
  if (cond) { passed++; return; }
  failed++; fails.push(name + (detail ? ': ' + detail : ''));
  console.error('FAIL ' + name + (detail ? ': ' + detail : ''));
}

const MOBS = [
  [121, 'allay'], [122, 'armadillo'], [123, 'axolotl'], [124, 'bee'], [125, 'bogged'],
  [126, 'breeze'], [127, 'camel'], [128, 'camel_husk'], [129, 'cat'], [130, 'copper_golem'],
  [131, 'creaking'], [132, 'elder_guardian'], [133, 'fox'], [134, 'frog'], [135, 'happy_ghast'],
  [136, 'glow_squid'], [137, 'goat'], [138, 'hoglin'], [139, 'illusioner'], [140, 'mule'],
  [141, 'nautilus'], [142, 'panda'], [143, 'parched'], [144, 'piglin'], [145, 'piglin_brute'],
  [146, 'pillager'], [147, 'ravager'], [148, 'skeleton_horse'], [149, 'sniffer'], [150, 'strider'],
  [151, 'sulfur_cube'], [152, 'tadpole'], [153, 'trader_llama'], [154, 'wandering_trader'],
  [155, 'warden'], [156, 'wither_skeleton'], [157, 'zoglin'], [158, 'zombie_nautilus'], [159, 'zombie_villager'],
];
const REQUIRED = ['type', 'entityId', 'maxHealth', 'movementSpeed', 'followRange', 'attackDamage',
  'armor', 'knockbackResistance', 'width', 'height', 'eyeHeight'];

const json = JSON.parse(fs.readFileSync('app/data/mc263-mob-stats.json', 'utf8'));
const raw = JSON.parse(fs.readFileSync('app/data/mc263-entities.json', 'utf8'));
const entities = Array.isArray(raw) ? raw : raw.entities;
const ent = new Map(entities.map((e) => [e.name, e]));

ok('stats table version 26.3', json.version === '26.3');
ok('stats table count 39', json.count === 39 && Object.keys(json.mobs).length === 39, String(json.count));
ok('stats source mentions 26.3 jar', /26\.3/.test(json.source || ''));

for (const [type, name] of MOBS) {
  const s = json.mobs[String(type)];
  ok(`stats ${type} ${name} exists`, !!s);
  if (!s) continue;
  ok(`stats ${type} name/type`, typeof s.name === 'string' && s.name === name && s.type === type);
  for (const k of REQUIRED) ok(`stats ${type} ${k} numeric`, typeof s[k] === 'number' && Number.isFinite(s[k]), String(s[k]));
  ok(`stats ${type} positive health/speed/follow/eye`, s.maxHealth > 0 && s.movementSpeed > 0 && s.followRange > 0 && s.eyeHeight > 0 && s.eyeHeight <= s.height);
  ok(`stats ${type} attack/armor/kb non-negative`, s.attackDamage >= 0 && s.armor >= 0 && s.knockbackResistance >= 0 && s.knockbackResistance <= 1);
  const e = ent.get(name);
  ok(`stats ${type} entity registry id`, !!e && s.entityId === e.id, `${s.entityId}/${e && e.id}`);
  ok(`stats ${type} size matches 26.3 entities`, !!e && s.width === e.width && s.height === e.height, `${s.width}x${s.height}/${e && e.width + 'x' + e.height}`);
  ok(`stats ${type} xpDrop shape`, s.xpDrop && Number.isFinite(s.xpDrop.min) && Number.isFinite(s.xpDrop.max) && s.xpDrop.min >= 0 && s.xpDrop.max >= s.xpDrop.min);
  const js = MOB_STATS263[String(type)];
  ok(`stats ${type} JS mirror equals JSON`, JSON.stringify(js) === JSON.stringify(s));
  ok(`stats ${type} lookup by number`, mobStats263(type) === js);
  ok(`stats ${type} lookup by name`, mobStats263(name) === js && mobStats263('minecraft:' + name) === js);
  ok(`stats ${type} lookup by numeric string`, mobStats263(String(type)) === js);
  ok(`stats ${type} BY_NAME/BY_TYPE`, MOB_STATS263_BY_NAME[name] === js && MOB_STATS263_BY_TYPE[String(type)] === js);
  ok(`stats ${type} mobStat263`, mobStat263(type, 'maxHealth', -1) === s.maxHealth && mobStat263(type, 'nope', 7) === 7);
}

// Ready-mob exact values shared with the Rust kernel and JS helpers.
const ready = {
  126: { maxHealth: 30, movementSpeed: 0.63, followRange: 24, attackDamage: 3, armor: 0, knockbackResistance: 0 },
  131: { maxHealth: 20, movementSpeed: 0.4, followRange: 32, attackDamage: 3, armor: 0, knockbackResistance: 0 },
  151: { maxHealth: 16, movementSpeed: 0.25, attackDamage: 2 },
};
for (const [t, vals] of Object.entries(ready)) {
  for (const [k, v] of Object.entries(vals)) {
    ok(`ready mob ${t} ${k}=${v}`, json.mobs[t] && json.mobs[t][k] === v, String(json.mobs[t] && json.mobs[t][k]));
  }
}
// Spot checks of real 26.3 stats.
ok('warden 500 HP / 30 dmg / follow 24', json.mobs['155'].maxHealth === 500 && json.mobs['155'].attackDamage === 30 && json.mobs['155'].followRange === 24);
ok('ravager 100 HP / 0.75 kb resistance', json.mobs['147'].maxHealth === 100 && json.mobs['147'].knockbackResistance === 0.75);
ok('hoglin 40 HP / 0.6 kb resistance', json.mobs['138'].maxHealth === 40 && json.mobs['138'].knockbackResistance === 0.6);
ok('piglin brute 50 HP / follow 12', json.mobs['145'].maxHealth === 50 && json.mobs['145'].followRange === 12);
ok('allay flying speed 0.1', json.mobs['121'].flyingSpeed === 0.1 && json.mobs['121'].movementSpeed === 0.1);
ok('bee flying speed 0.6', json.mobs['124'].flyingSpeed === 0.6);
ok('zombie villager armor 2', json.mobs['159'].armor === 2);
ok('sniffer speed 0.1 / 14 HP', json.mobs['149'].movementSpeed === 0.1 && json.mobs['149'].maxHealth === 14);
ok('null lookup returns null', mobStats263(null) === null && mobStats263('no_such_mob') === null);

const chk = spawnSync(process.execPath, ['tools/build-mob-data263.mjs', '--check'], { encoding: 'utf8' });
ok('generator --check passes', chk.status === 0, (chk.stdout || '') + (chk.stderr || ''));

console.log(`mob-stats263: ${passed} passed, ${failed} failed`);
if (failed) { console.log(fails.slice(0, 20).join('\n')); process.exit(1); }
