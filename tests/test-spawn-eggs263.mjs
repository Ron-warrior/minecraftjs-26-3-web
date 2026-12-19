// Spawn egg resolution and client/server use paths for the 26.3 named eggs.
// Exercises app/js/lib/spawn-eggs263.js (base egg 383 damage ids and the 88
// named 26.3 egg item rows) plus the LocalServer.onPlace/useHeldItem branches.
// Run: node tests/test-spawn-eggs263.mjs
import fs from 'node:fs';
import {
  legacyTypeForEggItem, isSpawnEggItem, namedEggLegacyType, namedEggRowForLegacy,
  spawnEggItemNameForLegacy, LEGACY_SPAWN_EGG_TYPES, NAMED_SPAWN_EGG_ROWS,
  SPAWN_EGG_ITEM_ID, NAMED_SPAWN_EGG_FIRST_ID,
} from '../app/js/lib/spawn-eggs263.js';
import { LocalServer } from '../app/js/local/server.js';

let passed = 0, failed = 0;
const failures = [];
function ok(name, cond, detail = '') {
  if (cond) { passed++; console.log('ok   ' + name); }
  else { failed++; failures.push(name + (detail ? ': ' + detail : '')); console.error('FAIL ' + name + (detail ? ': ' + detail : '')); }
}

const NEW_TYPES = {
  121: 'allay', 122: 'armadillo', 123: 'axolotl', 124: 'bee', 125: 'bogged',
  126: 'breeze', 127: 'camel', 128: 'camel_husk', 129: 'cat', 130: 'copper_golem',
  131: 'creaking', 132: 'elder_guardian', 133: 'fox', 134: 'frog', 135: 'happy_ghast',
  136: 'glow_squid', 137: 'goat', 138: 'hoglin', 139: 'illusioner', 140: 'mule',
  141: 'nautilus', 142: 'panda', 143: 'parched', 144: 'piglin', 145: 'piglin_brute',
  146: 'pillager', 147: 'ravager', 148: 'skeleton_horse', 149: 'sniffer', 150: 'strider',
  151: 'sulfur_cube', 152: 'tadpole', 153: 'trader_llama', 154: 'wandering_trader',
  155: 'warden', 156: 'wither_skeleton', 157: 'zoglin', 158: 'zombie_nautilus',
  159: 'zombie_villager',
};

// ---- 1. named egg rows against app/data/items.json -------------------------
{
  const items = JSON.parse(fs.readFileSync('app/data/items.json', 'utf8'));
  const rows = items.filter((it) => it && typeof it.name === 'string' && it.name.endsWith('_spawn_egg'));
  ok('items.json has 88 named spawn egg rows', rows.length === 88, String(rows.length));
  let bad = [];
  for (const row of rows) {
    const short = row.name.slice(0, -'_spawn_egg'.length);
    const resolved = legacyTypeForEggItem(row.id, 0);
    const expectedType = LEGACY_SPAWN_EGG_TYPES[short];
    const meta = NAMED_SPAWN_EGG_ROWS[row.id];
    if (!expectedType || resolved !== expectedType || !meta || meta.name !== short ||
        meta.egg !== row.name || namedEggRowForLegacy(resolved)?.rowId !== row.id ||
        spawnEggItemNameForLegacy(resolved) !== row.name) {
      bad.push(`${row.id}:${short}->${resolved}/${expectedType}`);
    }
  }
  ok('all 88 named egg rows resolve to the matching legacy mob type', bad.length === 0, bad.slice(0, 8).join(', '));
  ok('named egg row range starts at 6158', Math.min(...rows.map((r) => r.id)) === NAMED_SPAWN_EGG_FIRST_ID,
    String(Math.min(...rows.map((r) => r.id))));
  // 26.3 has 88 named spawn egg items: every new mob has one except
  // illusioner (vanilla has no illusioner spawn egg item; base egg 383
  // damage 139 still spawns it).
  const noNamedEgg = Object.entries(NEW_TYPES).filter(([t, n]) => {
    const row = namedEggRowForLegacy(Number(t));
    if (n === 'illusioner') return row !== null;
    return !row || row.name !== n || legacyTypeForEggItem(row.rowId, 0) !== Number(t);
  });
  ok('all 38 new mobs with a 26.3 named egg row resolve (illusioner has base egg only)', noNamedEgg.length === 0,
    noNamedEgg.map(([t, n]) => t + ':' + n).join(', '));
  ok('illusioner is spawnable from base egg 383 damage 139', legacyTypeForEggItem(383, 139) === 139);
  ok('all named egg rows resolve to a type in 50..159', rows.every((r) => {
    const t = legacyTypeForEggItem(r.id, 0);
    return t >= 50 && t <= 159 && isSpawnEggItem(r.id, 0) && namedEggLegacyType(r.id) === t;
  }));
}

// ---- 2. base egg 383 with damage ids ----------------------------------------
{
  const bad = [];
  for (let t = 50; t <= 159; t++) {
    const name = Object.values(LEGACY_SPAWN_EGG_TYPES);
    void name;
    // Only ids that name a real egg are expected to resolve; every type in the table must.
    const has = Object.values(LEGACY_SPAWN_EGG_TYPES).includes(t);
    const got = legacyTypeForEggItem(SPAWN_EGG_ITEM_ID, t);
    if (has && got !== t) bad.push(`${t}->${got}`);
    if (!has && got !== 0) bad.push(`${t}(unmapped)->${got}`);
  }
  ok('base egg 383 damage resolves every mapped type 50..159', bad.length === 0, bad.slice(0, 8).join(', '));
  const badNew = [];
  for (const [t, n] of Object.entries(NEW_TYPES)) {
    const type = Number(t);
    if (legacyTypeForEggItem(383, type) !== type || LEGACY_SPAWN_EGG_TYPES[n] !== type) badNew.push(`${type}:${n}`);
  }
  ok('base egg 383 damage covers all 39 new types 121..159', badNew.length === 0, badNew.join(', '));
  ok('base egg 383 damage 121 (allay) -> 121', legacyTypeForEggItem(383, 121) === 121);
  ok('base egg 383 damage 132 (elder guardian) -> 132', legacyTypeForEggItem(383, 132) === 132);
  ok('base egg 383 damage 156 (wither skeleton) -> 156', legacyTypeForEggItem(383, 156) === 156);
  ok('base egg 383 damage 159 (zombie villager) -> 159', legacyTypeForEggItem(383, 159) === 159);
  ok('base egg 383 damage 0 -> 0 (empty egg)', legacyTypeForEggItem(383, 0) === 0);
  ok('base egg 383 damage 999 -> 0 (unknown type)', legacyTypeForEggItem(383, 999) === 0);
}

// ---- 3. non-eggs return 0 ---------------------------------------------------
{
  for (const [id, dmg] of [[0, 0], [1, 0], [261, 0], [276, 0], [383, 0], [6048, 0], [6283, 0], [99999, 0], [6191, 99]]) {
    const got = legacyTypeForEggItem(id, dmg);
    if (id === 6191) {
      // Named egg rows ignore damage: the row id alone identifies the mob.
      ok('named egg 6191 ignores stack damage and resolves allay (121)', got === 121, String(got));
    } else ok(`non-egg item ${id} (damage ${dmg}) -> 0`, got === 0, String(got));
  }
}

// ---- 4. LocalServer.onPlace / useHeldItem spawn paths ----------------------
function makeServer(gameMode = 0) {
  const s = Object.create(LocalServer.prototype);
  s.gameMode = gameMode;
  s.game = { heldSlot: 0, username: 'Test', player: { invulnerable: false } };
  s.sinv = { main: new Array(36).fill(null), armor: new Array(4).fill(null), craft: new Array(4).fill(null), cursor: null };
  s.sent = [];
  s.send = (p) => s.sent.push(p);
  s.syncInventory = () => {};
  s.markDirty = () => {};
  s.stat = () => {};
  s.achUnlock = () => {};
  s.addToPlayer = () => {};
  s.spawned = [];
  s.mobs = { spawnByType: (type, x, y, z) => { s.spawned.push({ type, x, y, z }); return { id: 1, type }; } };
  s.getBlock = () => 0;
  s.blockDef = () => ({});
  s.sneaking = false;
  s.pos = { x: 8.5, y: 64, z: 8.5, yaw: 0, pitch: 0, onGround: true };
  s.difficulty = 2;
  s.health = 20; s.food = 20; s.sat = 5;
  s.stackSize = new Map();
  return s;
}

{
  // onPlace named egg in survival: spawns allay and consumes one egg.
  const s = makeServer(0);
  s.sinv.main[0] = { id: 6191, count: 2, damage: 0, nbt: null };
  s.onPlace({ location: { x: 8, y: 63, z: 8 }, face: 1, item: null });
  ok('onPlace named egg (allay 6191) spawns type 121', s.spawned.length === 1 && s.spawned[0].type === 121, JSON.stringify(s.spawned));
  ok('onPlace spawn position is above clicked block', s.spawned[0] && s.spawned[0].x === 8.5 && s.spawned[0].y === 64 && s.spawned[0].z === 8.5,
    JSON.stringify(s.spawned[0]));
  ok('onPlace named egg consumes one in survival', s.sinv.main[0] && s.sinv.main[0].count === 1 && s.sinv.main[0].id === 6191,
    JSON.stringify(s.sinv.main[0]));

  // last egg is cleared from the slot
  const sLast = makeServer(0);
  sLast.sinv.main[0] = { id: 6210, count: 1, damage: 0, nbt: null }; // wither skeleton 156
  sLast.onPlace({ location: { x: 8, y: 63, z: 8 }, face: 1, item: null });
  ok('onPlace named wither skeleton egg spawns type 156', sLast.spawned[0]?.type === 156, JSON.stringify(sLast.spawned));
  ok('onPlace last named egg empties the slot', sLast.sinv.main[0] === null, JSON.stringify(sLast.sinv.main[0]));

  // creative does not consume
  const sCr = makeServer(1);
  sCr.sinv.main[0] = { id: 6202, count: 5, damage: 0, nbt: null }; // camel husk 128
  sCr.onPlace({ location: { x: 8, y: 63, z: 8 }, face: 1, item: null });
  ok('onPlace named camel husk egg spawns type 128 in creative', sCr.spawned[0]?.type === 128, JSON.stringify(sCr.spawned));
  ok('onPlace creative keeps the named egg stack', sCr.sinv.main[0] && sCr.sinv.main[0].count === 5,
    JSON.stringify(sCr.sinv.main[0]));

  // base egg 383 with new damage ids also works
  const sBase = makeServer(0);
  sBase.sinv.main[0] = { id: 383, count: 1, damage: 159, nbt: null };
  sBase.onPlace({ location: { x: 8, y: 63, z: 8 }, face: 1, item: null });
  ok('onPlace base egg 383 damage 159 spawns zombie villager 159', sBase.spawned[0]?.type === 159, JSON.stringify(sBase.spawned));

  // all remaining new named eggs go through onPlace too
  const badEgg = [];
  for (const [t, n] of Object.entries(NEW_TYPES)) {
    const row = namedEggRowForLegacy(Number(t));
    const s2 = makeServer(1);
    s2.sinv.main[0] = row
      ? { id: row.rowId, count: 1, damage: 0, nbt: null }
      : { id: 383, count: 1, damage: Number(t), nbt: null };
    s2.onPlace({ location: { x: 8, y: 63, z: 8 }, face: 1, item: null });
    if (s2.spawned.length !== 1 || s2.spawned[0].type !== Number(t)) badEgg.push(`${n}:${row ? row.rowId : '383:' + t}->${JSON.stringify(s2.spawned)}`);
  }
  ok('onPlace spawns all 39 new mobs from named eggs (illusioner via base egg)', badEgg.length === 0, badEgg.slice(0, 6).join(', '));
}

{
  // useHeldItem (air / non-placeable path) with named egg and base egg.
  const s = makeServer(0);
  s.sinv.main[0] = { id: 6217, count: 1, damage: 0, nbt: null }; // breeze 126
  s.useHeldItem();
  ok('useHeldItem named breeze egg spawns type 126', s.spawned.length === 1 && s.spawned[0].type === 126, JSON.stringify(s.spawned));
  ok('useHeldItem spawns in front of the player (z + 1.5)', s.spawned[0] && Math.abs(s.spawned[0].x - 8.5) < 1e-6 && Math.abs(s.spawned[0].z - 10.0) < 1e-6,
    JSON.stringify(s.spawned[0]));
  ok('useHeldItem consumes the last egg in survival', s.sinv.main[0] === null, JSON.stringify(s.sinv.main[0]));

  const sBase = makeServer(1);
  sBase.sinv.main[0] = { id: 383, count: 3, damage: 135, nbt: null }; // happy ghast
  sBase.useHeldItem();
  ok('useHeldItem base egg 383 damage 135 spawns happy ghast', sBase.spawned[0]?.type === 135, JSON.stringify(sBase.spawned));
  ok('useHeldItem creative leaves base egg stack intact', sBase.sinv.main[0] && sBase.sinv.main[0].count === 3,
    JSON.stringify(sBase.sinv.main[0]));

  // non-egg item does not spawn
  const sOther = makeServer(0);
  sOther.sinv.main[0] = { id: 264, count: 3, damage: 0, nbt: null };
  sOther.useHeldItem();
  ok('useHeldItem with a non-egg item spawns nothing', sOther.spawned.length === 0, JSON.stringify(sOther.spawned));
}

// ---- 5. server entityName fallback covers new types -------------------------
{
  const s = makeServer();
  const bad = [];
  for (const [t, n] of Object.entries(NEW_TYPES)) {
    const name = s.entityName(Number(t));
    if (name !== 'minecraft:' + n) bad.push(`${t}:${name}!=minecraft:${n}`);
  }
  ok('LocalServer.entityName resolves all 39 new types', bad.length === 0, bad.slice(0, 6).join(', '));
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) { console.error(failures.join('\n')); process.exit(1); }
