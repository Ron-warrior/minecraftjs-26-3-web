// Data checks for the compiled 26.3 block loot rules in app/data/blocks.json.
// Verifies the condition metadata against app/data/loot263.json and guards
// against the old baked-in counts (slabs x2, doors dropping from both halves).
// Run: node tests/test-loot-data263.mjs
import fs from 'node:fs';

const read = (p) => JSON.parse(fs.readFileSync(new URL(p, import.meta.url), 'utf8'));
const blocks = read('../app/data/blocks.json');
const loot = read('../app/data/loot263.json');

let passed = 0, failed = 0;
const failures = [];
function ok(name, cond, detail = '') {
  if (cond) { passed++; return; }
  failed++;
  failures.push(name + (detail ? ': ' + detail : ''));
}

const bare = (n) => String(n || '').replace(/^minecraft:/, '');
const newRows = blocks.filter((r) => r && r.name263 !== undefined);
const byName = new Map(newRows.map((r) => [r.name263, r]));
const hasRule = (row, fn) => Array.isArray(row.drops) && row.drops.some(fn);

// ---- basic shape and validity of every new-row drop rule ------------------
{
  let bad = null;
  for (const row of newRows) {
    if (!Array.isArray(row.drops)) { bad = row.name263 + ' has no drops array'; break; }
    for (const d of row.drops) {
      if (!d || typeof d.item !== 'string' || !d.item) { bad = row.name263 + ' rule missing item'; break; }
      for (const key of ['count', 'min', 'max']) {
        if (!Number.isFinite(d[key]) || d[key] < 0) { bad = row.name263 + ' ' + d.item + ' bad ' + key + '=' + d[key]; break; }
      }
      if (bad) break;
      if (d.max < d.min) { bad = row.name263 + ' ' + d.item + ' max<min'; break; }
      if (d.blockState !== undefined && (typeof d.blockState !== 'object' || Array.isArray(d.blockState) || !Object.keys(d.blockState).length)) {
        bad = row.name263 + ' bad blockState'; break;
      }
      for (const key of ['setCountIf', 'addCountIf']) {
        if (d[key] === undefined) continue;
        if (!Array.isArray(d[key]) || d[key].some((x) => !x || typeof x.state !== 'object' || !Number.isFinite(x.count) || x.count < 0)) {
          bad = row.name263 + ' bad ' + key; break;
        }
      }
      if (bad) break;
      if (d.randomChance !== undefined && (!Number.isFinite(d.randomChance) || d.randomChance < 0 || d.randomChance > 1)) {
        bad = row.name263 + ' bad randomChance=' + d.randomChance; break;
      }
      if (d.limit !== undefined) {
        if (!d.limit || typeof d.limit !== 'object' || Array.isArray(d.limit)) { bad = row.name263 + ' bad limit'; break; }
        for (const key of ['min', 'max']) {
          if (d.limit[key] !== undefined && (!Number.isFinite(d.limit[key]) || d.limit[key] < 0)) {
            bad = row.name263 + ' bad limit.' + key; break;
          }
        }
        if (bad) break;
      }
      if (d.copyComponents !== undefined && (!Array.isArray(d.copyComponents) || d.copyComponents.some((x) => typeof x !== 'string' || !x))) {
        bad = row.name263 + ' bad copyComponents'; break;
      }
      if (d.copyState !== undefined && (!d.copyState || typeof d.copyState.block !== 'string' || !Array.isArray(d.copyState.properties) || d.copyState.properties.some((x) => typeof x !== 'string'))) {
        bad = row.name263 + ' bad copyState'; break;
      }
    }
    if (bad) break;
  }
  ok('all new 26.3 row drops have valid shape and non-negative counts', bad === null, bad || (newRows.length + ' rows'));
}

// ---- condition metadata counts (audit numbers are minimums) --------------
const countMatch = newRows.filter((r) => hasRule(r, (d) => d.blockState || d.setCountIf || d.addCountIf)).length;
const countRandom = newRows.filter((r) => hasRule(r, (d) => d.randomChance !== undefined)).length;
const countLimit = newRows.filter((r) => hasRule(r, (d) => d.limit !== undefined)).length;
const countCopyComponents = newRows.filter((r) => hasRule(r, (d) => Array.isArray(d.copyComponents) && d.copyComponents.length > 0)).length;
const countCopyState = newRows.filter((r) => hasRule(r, (d) => d.copyState !== undefined)).length;

ok('at least 154 new rows keep match_block state metadata', countMatch >= 154, String(countMatch));
ok('at least 4 new rows keep random_chance metadata', countRandom >= 4, String(countRandom));
ok('at least 2 new rows keep limit_count metadata', countLimit >= 2, String(countLimit));
ok('at least 59 new rows keep copy_components metadata', countCopyComponents >= 59, String(countCopyComponents));
ok('at least 10 new rows keep copy_state metadata', countCopyState >= 10, String(countCopyState));

// ---- exact spot checks ----------------------------------------------------
{
  const slab = byName.get('oak_slab');
  const slabRules = slab && Array.isArray(slab.drops) ? slab.drops : [];
  const slabRule = slabRules.find((d) => d.item === 'oak_slab');
  ok('oak_slab keeps conditional double count 2',
    !!slabRule && slabRule.count === 1 && slabRule.min === 1 && slabRule.max === 1 &&
    Array.isArray(slabRule.setCountIf) &&
    slabRule.setCountIf.some((x) => x.count === 2 && x.state && x.state.type === 'double'),
    JSON.stringify(slabRules));
  ok('oak_slab has no unconditional count 2',
    slabRules.every((d) => !(d.item === 'oak_slab' && d.count === 2 && !d.setCountIf && !d.blockState)),
    JSON.stringify(slabRules));

  const door = byName.get('oak_door');
  const doorRules = door && Array.isArray(door.drops) ? door.drops : [];
  ok('oak_door keeps half=lower check',
    doorRules.some((d) => d.item === 'oak_door' && d.blockState && d.blockState.half === 'lower'),
    JSON.stringify(doorRules));
  ok('every oak_door rule requires half=lower',
    doorRules.length > 0 && doorRules.every((d) => d.blockState && d.blockState.half === 'lower'),
    JSON.stringify(doorRules));

  for (const name of ['fern', 'short_grass', 'large_fern', 'tall_grass']) {
    const row = byName.get(name);
    ok(name + ' keeps randomChance 0.125',
      !!row && hasRule(row, (d) => d.item === 'wheat_seeds' && d.randomChance === 0.125),
      JSON.stringify(row && row.drops));
  }

  for (const name of ['melon', 'creaking_heart']) {
    const row = byName.get(name);
    const target = name === 'melon' ? 'melon_slice' : 'resin_clump';
    ok(name + ' keeps limit_count max 9',
      !!row && hasRule(row, (d) => d.item === target && d.limit && d.limit.max === 9),
      JSON.stringify(row && row.drops));
  }

  const banner = byName.get('white_banner');
  ok('white_banner copies banner_patterns',
    !!banner && hasRule(banner, (d) => d.item === 'white_banner' && Array.isArray(d.copyComponents) && d.copyComponents.includes('banner_patterns')),
    JSON.stringify(banner && banner.drops));

  const shulker = byName.get('white_shulker_box');
  ok('white_shulker_box copies container',
    !!shulker && hasRule(shulker, (d) => d.item === 'white_shulker_box' && Array.isArray(d.copyComponents) && d.copyComponents.includes('container')),
    JSON.stringify(shulker && shulker.drops));

  for (const name of ['beehive', 'bee_nest']) {
    const row = byName.get(name);
    ok(name + ' copies bees and honey_level state',
      !!row && hasRule(row, (d) => d.item === name &&
        Array.isArray(d.copyComponents) && d.copyComponents.includes('bees') &&
        d.copyState && d.copyState.block === name &&
        Array.isArray(d.copyState.properties) && d.copyState.properties.includes('honey_level')),
      JSON.stringify(row && row.drops));
  }

  const statue = byName.get('copper_golem_statue');
  ok('copper_golem_statue copies copper_golem_pose state',
    !!statue && hasRule(statue, (d) => d.item === 'copper_golem_statue' &&
      d.copyState && d.copyState.block === 'copper_golem_statue' &&
      Array.isArray(d.copyState.properties) && d.copyState.properties.includes('copper_golem_pose')),
    JSON.stringify(statue && statue.drops));
}

// ---- raw loot table features must survive compilation for every new row ---
{
  const walk = (x, seen) => {
    if (!x || typeof x !== 'object') return;
    if (Array.isArray(x)) { for (const v of x) walk(v, seen); return; }
    if (typeof x.type === 'string') seen.add(bare(x.type));
    for (const v of Object.values(x)) walk(v, seen);
  };
  let missing = null;
  let checked = 0;
  for (const row of newRows) {
    const table = loot.tables && loot.tables[row.name263];
    if (!table) continue;
    checked++;
    const types = new Set();
    walk(table, types);
    const drops = Array.isArray(row.drops) ? row.drops : [];
    if (types.has('match_block') && !drops.some((d) => d.blockState || d.setCountIf || d.addCountIf)) {
      missing = row.name263 + ' raw match_block lost'; break;
    }
    if (types.has('random_chance') && !drops.some((d) => d.randomChance !== undefined)) {
      missing = row.name263 + ' raw random_chance lost'; break;
    }
    if (types.has('limit_count') && !drops.some((d) => d.limit !== undefined)) {
      missing = row.name263 + ' raw limit_count lost'; break;
    }
    if (types.has('copy_components') && !drops.some((d) => Array.isArray(d.copyComponents) && d.copyComponents.length)) {
      missing = row.name263 + ' raw copy_components lost'; break;
    }
    if (types.has('copy_state') && !drops.some((d) => d.copyState !== undefined)) {
      missing = row.name263 + ' raw copy_state lost'; break;
    }
  }
  ok('every new row with raw loot conditions keeps its compiled metadata', missing === null, missing || (checked + ' tables checked'));
}

// ---- generated 26.3 entity loot tables (mc263-loot.json) ------------------
{
  const ent = read('../app/data/mc263-loot.json');
  const tables = ent.tables || {};
  const newMobs = ['allay', 'armadillo', 'axolotl', 'bee', 'bogged', 'breeze', 'camel',
    'camel_husk', 'cat', 'copper_golem', 'creaking', 'elder_guardian', 'fox', 'frog',
    'happy_ghast', 'glow_squid', 'goat', 'hoglin', 'illusioner', 'mule', 'nautilus',
    'panda', 'parched', 'piglin', 'piglin_brute', 'pillager', 'ravager',
    'skeleton_horse', 'sniffer', 'strider', 'sulfur_cube', 'tadpole', 'trader_llama',
    'wandering_trader', 'warden', 'wither_skeleton', 'zoglin', 'zombie_nautilus',
    'zombie_villager'];
  const missing = newMobs.filter((n) => !tables['entities/' + n]);
  ok('entity loot data has all 39 new mob tables', missing.length === 0, missing.join(','));
  for (const n of ['armor_stand', 'mannequin', 'player']) {
    ok('entity loot data has audit-missing table entities/' + n, !!tables['entities/' + n]);
  }
  ok('entity loot data has all 110 tables (93 entities + 16 sheep + fishing)', Object.keys(tables).length === 110, String(Object.keys(tables).length));
  ok('entity loot data has no unmapped item names', Array.isArray(ent.unmapped) && ent.unmapped.length === 0, JSON.stringify(ent.unmapped));
  const bad = [];
  for (const [tn, t] of Object.entries(tables)) {
    for (const p of t.pools || []) for (const e of p.entries || []) {
      if (e.kind === 0 && (e.itemId === 0xffff || !Number.isFinite(e.itemId))) bad.push(tn + ':' + e.name);
    }
  }
  ok('every entity loot item entry has a real numeric item id', bad.length === 0, bad.slice(0, 8).join(','));

  const { initIds263, itemName263 } = await import('../app/js/world/ids263.js');
  initIds263({
    blocks263: read('../app/data/mc263-blocks.json'),
    items263: read('../app/data/mc263-items.json'),
    entities263: read('../app/data/mc263-entities.json'),
    items18: read('../app/data/items.json'),
  });
  const eight = {
    copper_ingot: 6048, music_disc_lava_chicken: 6283, music_disc_tears: 6296,
    ochre_froglight: 3443, pearlescent_froglight: 3445, shulker_shell: 6270,
    tide_armor_trim_smithing_template: 6333, verdant_froglight: 3444,
  };
  for (const [name, id] of Object.entries(eight)) {
    ok('loot item ' + name + ' row id resolves to its 26.3 name', itemName263(id, 0) === 'minecraft:' + name, itemName263(id, 0));
  }
  const extra = {
    bamboo: 3066, breeze_rod: 6247, glow_ink_sac: 6121, nautilus_shell: 6299,
    ominous_bottle: 6369, saddle: 329, sculk_catalyst: 3299,
  };
  for (const [name, id] of Object.entries(extra)) {
    ok('new-table loot item ' + name + ' resolves to its 26.3 name', itemName263(id, 0) === 'minecraft:' + name, itemName263(id, 0));
  }
  // The former 8 unmapped names must appear with real ids in the generated tables.
  const seen = new Set();
  for (const t of Object.values(tables)) for (const p of t.pools || []) for (const e of p.entries || []) if (e.kind === 0) seen.add(e.name);
  for (const name of [...Object.keys(eight), ...Object.keys(extra)]) {
    ok('generated entity tables map ' + name, seen.has(name));
  }
  ok('tables that own drops contain their mapped items',
    JSON.stringify(tables['entities/copper_golem']).includes('"itemId":6048') &&
    JSON.stringify(tables['entities/elder_guardian']).includes('"itemId":6333') &&
    JSON.stringify(tables['entities/pillager']).includes('"itemId":6369') &&
    JSON.stringify(tables['entities/breeze']).includes('"itemId":6247'), 'mapped itemId missing');
}

if (failed) {
  console.error(failures.map((f) => 'FAIL ' + f).join('\n'));
  console.error(`loot-data263: ${passed} passed, ${failed} failed`);
  process.exit(1);
}
console.log(`loot-data263: ${passed} passed, 0 failed`);
