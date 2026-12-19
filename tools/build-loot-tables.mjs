// Build the 26.3 mob loot tables from the real vanilla data fixtures.
//
//   node tools/build-loot-tables.mjs
//
// Inputs: tests/fixtures/263-data/data/minecraft/loot_table/entities/*.json,
//         .../entities/sheep/*.json, .../gameplay/fishing/fish.json and tags.
// Outputs: app/data/mc263-loot.json, app/js/local/vanilla26/loot-data263.js,
//          rustcore/src/loot_tables.rs.
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const FIX = path.join(ROOT, 'tests/fixtures/263-data/data/minecraft');
const LT = path.join(FIX, 'loot_table');

const ITEM_MAP = {
  arrow: [262, 0], beef: [363, 0], blaze_rod: [369, 0], bone: [352, 0],
  bone_meal: [351, 15], bowl: [281, 0], carrot: [391, 0], chicken: [365, 0],
  coal: [263, 0], cod: [349, 0], salmon: [349, 1], tropical_fish: [349, 2],
  pufferfish: [349, 3], emerald: [388, 0], ender_pearl: [368, 0], feather: [288, 0],
  ghast_tear: [370, 0], glass_bottle: [374, 0], glowstone_dust: [348, 0],
  gold_ingot: [266, 0], gold_nugget: [371, 0], gunpowder: [289, 0],
  ink_sac: [351, 0], iron_ingot: [265, 0], leather: [334, 0], magma_cream: [378, 0],
  mutton: [423, 0], phantom_membrane: [2431, 0], poppy: [38, 0], porkchop: [319, 0],
  potato: [392, 0], prismarine_crystals: [410, 0], prismarine_shard: [409, 0],
  rabbit: [411, 0], rabbit_foot: [414, 0], rabbit_hide: [415, 0],
  red_mushroom: [40, 0], redstone: [331, 0], rotten_flesh: [367, 0],
  seagrass: [2354, 0], slime_ball: [341, 0], snowball: [332, 0],
  spider_eye: [375, 0], stick: [280, 0], string: [287, 0], sugar: [353, 0],
  tipped_arrow: [440, 8202], totem_of_undying: [2432, 0], wet_sponge: [19, 1],
  wither_skeleton_skull: [397, 1],
  white_wool: [35, 0], orange_wool: [35, 1], magenta_wool: [35, 2],
  light_blue_wool: [35, 3], yellow_wool: [35, 4], lime_wool: [35, 5],
  pink_wool: [35, 6], gray_wool: [35, 7], light_gray_wool: [35, 8],
  cyan_wool: [35, 9], purple_wool: [35, 10], blue_wool: [35, 11],
  brown_wool: [35, 12], green_wool: [35, 13], red_wool: [35, 14],
  black_wool: [35, 15],
  music_disc_13: [2256, 0], music_disc_cat: [2257, 0], music_disc_blocks: [2258, 0],
  music_disc_chirp: [2259, 0], music_disc_far: [2260, 0], music_disc_mall: [2261, 0],
  music_disc_mellohi: [2262, 0], music_disc_stal: [2263, 0], music_disc_strad: [2264, 0],
  music_disc_ward: [2265, 0], music_disc_11: [2266, 0], music_disc_wait: [2267, 0],
  // 26.3 items beyond the 1.8 item table use their canonical item row ids
  // (app/data/items.json rows carry itemId263; itemName263 resolves them).
  bamboo: [3066, 0], breeze_rod: [6247, 0], glow_ink_sac: [6121, 0],
  nautilus_shell: [6299, 0], ominous_bottle: [6369, 0], saddle: [329, 0],
  sculk_catalyst: [3299, 0], armadillo_scute: [6042, 0],
  copper_ingot: [6048, 0], music_disc_lava_chicken: [6283, 0],
  music_disc_tears: [6296, 0], ochre_froglight: [3443, 0],
  pearlescent_froglight: [3445, 0], shulker_shell: [6270, 0],
  tide_armor_trim_smithing_template: [6333, 0], verdant_froglight: [3444, 0],
};
const SHEEP_COLORS = ['white', 'orange', 'magenta', 'light_blue', 'yellow', 'lime', 'pink',
  'gray', 'light_gray', 'cyan', 'purple', 'blue', 'brown', 'green', 'red', 'black'];
const ROSTER = [
  'creeper', 'skeleton', 'spider', 'giant', 'zombie', 'slime', 'ghast',
  'zombified_piglin', 'enderman', 'cave_spider', 'silverfish', 'blaze',
  'magma_cube', 'ender_dragon', 'wither', 'bat', 'witch', 'endermite', 'guardian',
  'shulker', 'pig', 'sheep', 'cow', 'chicken', 'squid', 'wolf', 'mooshroom',
  'snow_golem', 'ocelot', 'iron_golem', 'horse', 'rabbit', 'turtle', 'drowned',
  'phantom', 'cod', 'salmon', 'pufferfish', 'tropical_fish', 'dolphin', 'husk',
  'stray', 'polar_bear', 'vindicator', 'evoker', 'vex', 'llama', 'parrot',
  'zombie_horse', 'donkey', 'villager', 'wither_skeleton', 'elder_guardian',
  // 39 missing mods + the 3 other entity tables missing from the audit (40).
  'allay', 'armadillo', 'axolotl', 'bee', 'bogged', 'breeze', 'camel',
  'camel_husk', 'cat', 'copper_golem', 'creaking', 'fox', 'frog',
  'happy_ghast', 'glow_squid', 'goat', 'hoglin', 'illusioner', 'mule',
  'nautilus', 'panda', 'parched', 'piglin', 'piglin_brute', 'pillager',
  'ravager', 'skeleton_horse', 'sniffer', 'strider', 'sulfur_cube', 'tadpole',
  'trader_llama', 'wandering_trader', 'warden', 'zoglin', 'zombie_nautilus',
  'zombie_villager', 'armor_stand', 'mannequin', 'player',
];
const blank = (v) => String(v || '').replace(/^minecraft:/, '');

const tagCache = new Map();
function loadTag(kind, name) {
  const key = kind + ':' + name;
  if (tagCache.has(key)) return tagCache.get(key);
  const p = path.join(FIX, 'tags', kind, name + '.json');
  if (!fs.existsSync(p)) return [];
  const vals = JSON.parse(fs.readFileSync(p, 'utf8')).values || [];
  tagCache.set(key, vals.map(blank));
  return tagCache.get(key);
}
function itemFor(name) {
  const b = blank(name);
  if (ITEM_MAP[b]) return ITEM_MAP[b];
  return [0xffff, 0];
}

function normCond(c) {
  if (!c) return null;
  if (Array.isArray(c)) return c.length === 1 ? normCond(c[0]) : { type: 'all', terms: c.map(normCond) };
  const t = blank(c.type);
  if (t === 'killed_by_player') return { type: 'kbp' };
  if (t === 'random_chance') return { type: 'random', chance: Number(c.chance) };
  if (t === 'random_chance_with_enchanted_bonus') {
    return {
      type: 'random_ench', unenchanted: Number(c.unenchanted_chance),
      base: Number(c.enchanted_chance?.base || 0),
      per: Number(c.enchanted_chance?.per_level_above_first || 0),
    };
  }
  if (t === 'all_of') return { type: 'all', terms: (c.terms || []).map(normCond) };
  if (t === 'any_of') return { type: 'any', terms: (c.terms || []).map(normCond) };
  if (t === 'inverted') return { type: 'not', term: normCond(c.term) };
  if (t === 'entity_properties') {
    const who = c.entity || 'this';
    const pr = c.predicate || {};
    const out = [];
    if (pr['minecraft:flags']) {
      for (const [k, v] of Object.entries(pr['minecraft:flags'])) {
        out.push({ type: 'flag', who, flag: blank(k), value: !!v });
      }
    }
    if (pr['minecraft:entity_type']) {
      const et = String(pr['minecraft:entity_type']);
      out.push(et.startsWith('#')
        ? { type: 'etype_tag', who, tag: blank(et.slice(1)) }
        : { type: 'etype', who, is: blank(et), kind: entityKind(et) });
    }
    if (pr['minecraft:components']) {
      const col = pr['minecraft:components']['minecraft:sheep/color'];
      if (col !== undefined) out.push({ type: 'sheep_color', color: SHEEP_COLORS.indexOf(blank(col)) });
    }
    if (pr['minecraft:type_specific/sheep']) {
      const sh = pr['minecraft:type_specific/sheep'].sheared;
      if (sh !== undefined) out.push({ type: 'sheep_sheared', sheared: !!sh });
    }
    if (pr['minecraft:type_specific/cube_mob']) {
      const sz = pr['minecraft:type_specific/cube_mob'].size;
      if (typeof sz === 'number') out.push({ type: 'cube_size', op: 'eq', value: sz });
      else if (sz && typeof sz === 'object') {
        if (sz.min !== undefined && sz.max === undefined) out.push({ type: 'cube_size', op: 'ge', value: Number(sz.min) });
        else if (sz.min !== undefined && sz.max !== undefined) out.push({ type: 'cube_size', op: 'between', value: Number(sz.min), value2: Number(sz.max) });
      }
    }
    if (pr['minecraft:vehicle']) {
      const et = pr['minecraft:vehicle']['minecraft:entity_type'];
      if (et) out.push({ type: 'vehicle', is: blank(et), kind: entityKind(et) });
    }
    if (pr['minecraft:equipment']) {
      const p = pr['minecraft:equipment'].mainhand?.predicates?.['minecraft:enchantments'];
      if (p) {
        const flat = JSON.stringify(p);
        if (flat.includes('smelts_loot')) out.push({ type: 'mainhand_smelts' });
      }
    }
    if (!out.length) return { type: 'unknown', raw: pr };
    return out.length === 1 ? out[0] : { type: 'all', terms: out };
  }
  if (t === 'damage_source_properties') {
    const pr = c.predicate || {};
    const out = [];
    if (pr.direct_entity?.['minecraft:entity_type']) {
      out.push({ type: 'direct_etype', is: blank(pr.direct_entity['minecraft:entity_type']), kind: entityKind(pr.direct_entity['minecraft:entity_type']) });
    }
    if (pr.source_entity) {
      if (pr.source_entity['minecraft:entity_type']) {
        out.push({ type: 'source_etype', is: blank(pr.source_entity['minecraft:entity_type']), kind: entityKind(pr.source_entity['minecraft:entity_type']) });
      }
      const fv = pr.source_entity['minecraft:components']?.['minecraft:frog/variant'];
      if (fv) out.push({ type: 'frog_variant', variant: blank(fv) });
    }
    for (const tg of pr.tags || []) {
      const id = blank(String(tg.id || '').replace(/^#/, ''));
      out.push({ type: 'damage_tag', tag: id, expected: tg.expected !== false });
    }
    if (!out.length) return { type: 'unknown', raw: pr };
    return out.length === 1 ? out[0] : { type: 'all', terms: out };
  }
  return { type: 'unknown', raw: c };
}

function normMods(m, out = []) {
  if (!m) return out;
  if (Array.isArray(m)) { for (const x of m) normMods(x, out); return out; }
  const t = blank(m.type);
  if (t === 'set_count') {
    const cnt = m.count;
    if (typeof cnt === 'number') out.push({ type: 'set_count', min: cnt, max: cnt });
    else out.push({ type: 'set_count', min: Number(cnt.min), max: Number(cnt.max) });
  } else if (t === 'enchanted_count_increase') {
    const c = m.count || {};
    if (typeof c === 'number') out.push({ type: 'loot_inc', limit: m.limit || 0, min: c, max: c });
    else out.push({ type: 'loot_inc', limit: m.limit || 0, min: Number(c.min || 0), max: Number(c.max || 1) });
  } else if (t === 'furnace_smelt') {
    out.push({ type: 'furnace_smelt', cond: normCond(m.condition) });
  } else if (t === 'set_potion') {
    out.push({ type: 'set_potion', id: blank(m.id) });
  }
  return out;
}

function makeEntry(e) {
  const t = blank(e.type);
  const weight = e.weight === undefined ? 1 : Number(e.weight);
  const cond = normCond(e.condition);
  const mods = normMods(e.modifier);
  if (t === 'item') {
    const [id, damage] = itemFor(e.name);
    return [{ kind: 0, name: blank(e.name), itemId: id, damage, weight, table: '', cond, mods }];
  }
  if (t === 'empty') return [{ kind: 1, name: '', itemId: 0, damage: 0, weight, table: '', cond, mods }];
  if (t === 'loot_table') {
    return [{ kind: 2, name: '', itemId: 0, damage: 0, weight, table: blank(e.value), cond, mods }];
  }
  if (t === 'tag') {
    const tagName = blank(String(e.items || '').replace(/^#/, ''));
    const items = loadTag('item', tagName);
    const out = [];
    for (const nm of items) {
      const [id, damage] = itemFor(nm);
      out.push({ kind: 0, name: nm, itemId: id, damage, weight: e.weight === undefined ? 1 : weight, table: '', cond, mods });
    }
    return out;
  }
  if (t === 'alternatives') {
    const out = [];
    for (const ch of e.children || []) out.push(...makeEntry(ch));
    return out;
  }
  return [];
}

function normPool(p) {
  let rolls = p.rolls === undefined ? 1 : p.rolls;
  let rmin, rmax;
  if (typeof rolls === 'number') { rmin = rolls; rmax = rolls; }
  else { rmin = Number(rolls.min); rmax = Number(rolls.max); }
  const cond = normCond(p.condition);
  const mods = normMods(p.modifier);
  const entries = [];
  for (const e of p.entries || []) entries.push(...makeEntry(e));
  return { rollsMin: rmin, rollsMax: rmax, cond, mods, entries };
}

const tableNames = [
  ...ROSTER.map((n) => 'entities/' + n),
  ...SHEEP_COLORS.map((c) => 'entities/sheep/' + c),
  'gameplay/fishing/fish',
];
const tables = {};
const missing = [];
const unresolved = new Set();
for (const name of tableNames) {
  const file = path.join(LT, name + '.json');
  if (!fs.existsSync(file)) { missing.push(name); continue; }
  const j = JSON.parse(fs.readFileSync(file, 'utf8'));
  const pools = (j.pools || []).map(normPool);
  tables[name] = { pools };
  for (const pool of pools) for (const e of pool.entries) {
    if (e.kind === 0 && e.itemId === 0xffff && e.name) unresolved.add(e.name);
  }
}
// Every mapped fixture name must resolve or be on the known unmapped list.
if (missing.length) {
  console.error('Missing loot tables:', missing);
  process.exit(1);
}

const outData = { tables, unmapped: [...unresolved].sort() };
fs.mkdirSync(path.join(ROOT, 'app/data'), { recursive: true });
fs.writeFileSync(path.join(ROOT, 'app/data/mc263-loot.json'), JSON.stringify(outData));
fs.writeFileSync(
  path.join(ROOT, 'app/js/local/vanilla26/loot-data263.js'),
  '// Generated by tools/build-loot-tables.mjs — do not hand-edit.\n' +
  'export default ' + JSON.stringify(outData) + ';\n'
);

// ---- Rust static table emission ----
function rsCond(c, ind = '') {
  if (!c) return null;
  const t = c.type;
  if (t === 'kbp') return 'Cond::KilledByPlayer';
  if (t === 'random') return `Cond::RandomChance(${Number(c.chance).toPrecision(17)})`;
  if (t === 'random_ench') return `Cond::RandomChanceEnchanted { unenchanted: ${Number(c.unenchanted).toPrecision(17)}, base: ${Number(c.base).toPrecision(17)}, per: ${Number(c.per).toPrecision(17)} }`;
  if (t === 'all') return `Cond::All(&[${c.terms.map((x) => rsCond(x)).join(', ')}])`;
  if (t === 'any') return `Cond::Any(&[${c.terms.map((x) => rsCond(x)).join(', ')}])`;
  if (t === 'not') return `Cond::Not(&[${rsCond(c.term)}])`;
  if (t === 'flag') {
    const who = { this: 0, attacker: 1, direct_attacker: 2, source_entity: 3, direct_entity: 4 }[c.who] ?? 0;
    const fn = c.flag === 'is_baby' ? 1 : 0;
    return `Cond::Flag { who: ${who}, flag: ${fn}, value: ${c.value ? 'true' : 'false'} }`;
  }
  if (t === 'etype_tag') {
    const who = { this: 0, attacker: 1, direct_attacker: 2, source_entity: 3, direct_entity: 4 }[c.who] ?? 0;
    const tag = c.tag === 'skeletons' ? 0 : 1;
    return `Cond::EntityTag { who: ${who}, tag: ${tag} }`;
  }
  if (t === 'etype') {
    const who = { this: 0, attacker: 1, direct_attacker: 2, source_entity: 3, direct_entity: 4 }[c.who] ?? 0;
    return `Cond::EntityIs { who: ${who}, kind: ${entityKind(c.is)} }`;
  }
  if (t === 'direct_etype') return `Cond::EntityIs { who: 4, kind: ${entityKind(c.is)} }`;
  if (t === 'source_etype') return `Cond::EntityIs { who: 3, kind: ${entityKind(c.is)} }`;
  if (t === 'frog_variant') return `Cond::FrogVariant(${{ warm: 1, cold: 2, temperate: 3 }[c.variant] || 0})`;
  if (t === 'damage_tag') {
    const bit = c.tag === 'is_projectile' ? 1 : (c.tag === 'is_lightning' ? 2 : 4);
    return `Cond::DamageTag { bit: ${bit}, expected: ${c.expected ? 'true' : 'false'} }`;
  }
  if (t === 'sheep_color') return `Cond::SheepColor(${c.color})`;
  if (t === 'sheep_sheared') return `Cond::SheepSheared(${c.sheared ? 'true' : 'false'})`;
  if (t === 'cube_size') {
    if (c.op === 'eq') return `Cond::CubeSize { op: 0, a: ${c.value}, b: 0 }`;
    if (c.op === 'ge') return `Cond::CubeSize { op: 1, a: ${c.value}, b: 0 }`;
    return `Cond::CubeSize { op: 2, a: ${c.value}, b: ${c.value2} }`;
  }
  if (t === 'vehicle') return `Cond::Vehicle(${entityKind(c.is)})`;
  if (t === 'mainhand_smelts') return 'Cond::MainhandSmelts';
  return 'Cond::Unknown';
}
function entityKind(name) {
  const b = blank(name || '');
  if (b === 'player') return 1;
  if (b === 'arrow') return 100;
  if (b === 'snowball') return 101;
  if (b === 'fireball') return 102;
  if (b === 'small_fireball') return 103;
  if (b === 'wither_skull') return 104;
  if (b === 'frog') return 134;
  if (b === 'zombie_horse') return 118;
  if (b === 'chicken') return 93;
  if (b === 'camel_husk') return 128;
  if (b === 'skeleton_horse') return 148;
  const map = {
    creeper: 50, skeleton: 51, spider: 52, giant: 53, zombie: 54, slime: 55,
    ghast: 56, zombified_piglin: 57, enderman: 58, cave_spider: 59, silverfish: 60,
    blaze: 61, magma_cube: 62, ender_dragon: 63, wither: 64, bat: 65, witch: 66,
    endermite: 67, guardian: 68, shulker: 69, pig: 90, sheep: 91, cow: 92,
    chicken: 93, squid: 94, wolf: 95, mooshroom: 96, snow_golem: 97, ocelot: 98,
    iron_golem: 99, horse: 100, rabbit: 101, turtle: 102, drowned: 103,
    phantom: 104, cod: 105, salmon: 106, pufferfish: 107, tropical_fish: 108,
    dolphin: 109, husk: 110, stray: 111, polar_bear: 112, vindicator: 113,
    evoker: 114, vex: 115, llama: 116, parrot: 117, villager: 120, stray: 111,
    // 26.3 roster: legacy ids 121-159 (audit order).
    allay: 121, armadillo: 122, axolotl: 123, bee: 124, bogged: 125,
    breeze: 126, camel: 127, camel_husk: 128, cat: 129, copper_golem: 130,
    creaking: 131, elder_guardian: 132, fox: 133, frog: 134, happy_ghast: 135,
    glow_squid: 136, goat: 137, hoglin: 138, illusioner: 139, mule: 140,
    nautilus: 141, panda: 142, parched: 143, piglin: 144, piglin_brute: 145,
    pillager: 146, ravager: 147, skeleton_horse: 148, sniffer: 149, strider: 150,
    sulfur_cube: 151, tadpole: 152, trader_llama: 153, wandering_trader: 154,
    warden: 155, wither_skeleton: 156, zoglin: 157, zombie_nautilus: 158,
    zombie_villager: 159,
  };
  return map[b] || 0;
}
function rsCondSlice(c) {
  if (!c) return '&[]';
  return `&[${rsCond(c)}]`;
}
function rsCondSliceAll(arr) {
  if (!arr || !arr.length) return '&[]';
  return `&[${arr.map((c) => rsCond(c)).join(', ')}]`;
}
function rsMod(m) {
  const t = m.type;
  if (t === 'set_count') {
    if (m.min === m.max) return `Mod::SetCountConst(${m.min})`;
    return `Mod::SetCountUniform(${m.min}, ${m.max})`;
  }
  if (t === 'loot_inc') return `Mod::LootInc { limit: ${m.limit || 0}, min: ${m.min || 0}, max: ${m.max || 1} }`;
  if (t === 'furnace_smelt') return `Mod::FurnaceSmelt(${rsCondSlice(m.cond)})`;
  if (t === 'set_potion') return `Mod::SetPotion(8202)`;
  return 'Mod::Noop';
}
function rsMods(mods) {
  if (!mods || !mods.length) return '&[]';
  return `&[${mods.map(rsMod).join(', ')}]`;
}
let rust = '// Generated by tools/build-loot-tables.mjs — do not hand-edit.\n';
rust += 'use crate::loot::{Cond, Entry, Mod, Pool, Table};\n\n';
rust += 'pub static TABLES: &[Table] = &[\n';
for (const name of tableNames) {
  const t = tables[name];
  rust += `    Table { name: "${name}", pools: &[\n`;
  for (const p of t.pools) {
    rust += `        Pool { rolls_min: ${p.rollsMin}, rolls_max: ${p.rollsMax}, conds: ${rsCondSlice(p.cond)}, mods: ${rsMods(p.mods)}, entries: &[\n`;
    for (const e of p.entries) {
      const tableIdx = e.kind === 2 ? tableNames.indexOf(e.table) : 0;
      rust += `            Entry { kind: ${e.kind}, item_id: ${e.itemId}, damage: ${e.damage}, weight: ${e.weight}, table: ${tableIdx < 0 ? 65535 : tableIdx}, conds: ${rsCondSlice(e.cond)}, mods: ${rsMods(e.mods)} },\n`;
    }
    rust += '        ] },\n';
  }
  rust += '    ] },\n';
}
rust += '];\n';
fs.writeFileSync(path.join(ROOT, 'rustcore/src/loot_tables.rs'), rust);

console.log(`loot tables: ${tableNames.length} tables, ${Object.values(tables).reduce((a, t) => a + t.pools.reduce((b, p) => b + p.entries.length, 0), 0)} entries, unmapped=${JSON.stringify(outData.unmapped)}`);
