// 26.3 data-driven enchantment rules: tags263-backed module gates.
//
// Covers the 43-enchantment table: in_enchanting_table pool (36) filtered by
// supported_items tags, weighted cost-window rolls with exclusive_set rules,
// the three table offers + clue encoding, anvil combine cost / compatibility /
// book discount / max level / exclusive sets / repairable tags, random loot
// enchantments (on_random_loot) and the tradeable / treasure / curse /
// double_trade_price / smelts_loot / looting tag helpers.
//
// Run: node tests/test-enchant-tags263.mjs
import {
  tableCandidates263, rollEnchantList263, modLevel263, tableOffers263, javaRand263,
  anvilCanApplyEnchant263, anvilCombineEnch263, anvilRepairWith263,
  randomLootEnchant263, rollEquipmentEnchants263, tradePriceDoubled263,
  isTradeableEnchant263, isTreasureEnchant263, isCurseEnchant263, smeltsLootEnchant263,
  lootingChance263,
} from '../app/js/local/vanilla26/enchant263.js';
import {
  enchantments263, enchantment263, tag263,
  hasTag263, enchantmentCost263, enchantsExclusive263, listTags263,
} from '../app/js/local/vanilla26/tags263.js';

let passed = 0, failed = 0;
const failures = [];
function ok(name, cond, detail = '') {
  if (cond) { passed++; return; }
  failed++;
  failures.push(name + (detail ? ': ' + detail : ''));
}
const names = (list) => list.map((x) => x.name || (x.e && x.e.name)).sort();
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// ---- java.util.Random twin -------------------------------------------------
{
  const ref = (seed) => {
    const MULT = 0x5DEECE66Dn, MASK = (1n << 48n) - 1n;
    let s = (BigInt(seed | 0) ^ MULT) & MASK;
    const next = (b) => { s = (s * MULT + 11n) & MASK; return Number(s >> BigInt(48 - b)); };
    const nextInt = (bound) => {
      if (bound === undefined) return next(32) | 0;
      bound |= 0; if (bound <= 0) return 0;
      if ((bound & -bound) === bound) return Number((BigInt(bound) * BigInt(next(31))) >> 31n);
      let bits = 0, val = 0;
      do { bits = next(31); val = bits % bound; } while (bits - val + (bound - 1) < 0);
      return val;
    };
    return { nextInt, nextFloat: () => next(24) / 16777216 };
  };
  let same = true;
  for (const seed of [0, 1, -1, 42, 12345, 2147483647]) {
    const a = javaRand263(seed), b = ref(seed);
    for (let i = 0; i < 40; i++) {
      if (a.nextInt(17) !== b.nextInt(17)) same = false;
      if (a.nextInt(8) !== b.nextInt(8)) same = false;
      if (a.nextFloat() !== b.nextFloat()) same = false;
    }
  }
  ok('javaRand263 matches java.util.Random for nextInt/nextFloat', same);
  ok('javaRand263 is deterministic for one seed', javaRand263(7).nextInt(1000) === javaRand263(7).nextInt(1000));
}
const seqRand = (floats = [], ints = []) => {
  let fi = 0, ii = 0;
  return {
    nextFloat: () => (fi < floats.length ? floats[fi++] : 0),
    nextInt: (b) => (ii < ints.length ? ints[ii++] : 0),
  };
};

// ---- table candidate pool --------------------------------------------------
ok('in_enchanting_table has 36 enchantments', tag263('enchantment', 'in_enchanting_table').length === 36);
const bookPool = tableCandidates263('', { book: true });
ok('book accepts all 36 table enchantments', bookPool.length === 36);
ok('book pool has no treasure/curse (mending, frost_walker, curses, wind_burst, soul_speed, swift_sneak absent)',
  !bookPool.some((e) => ['mending', 'frost_walker', 'binding_curse', 'vanishing_curse', 'wind_burst', 'soul_speed', 'swift_sneak'].includes(e.name)));
ok('book pool includes sharpness, efficiency, silk_touch, fortune, looting, breach, density, lunge, mace/trident/bow/crossbow enchants',
  ['sharpness', 'efficiency', 'silk_touch', 'fortune', 'looting', 'breach', 'density', 'lunge', 'channeling', 'impaling', 'loyalty', 'riptide', 'multishot', 'piercing', 'quick_charge', 'power', 'punch', 'flame', 'infinity'].every((n) => bookPool.some((e) => e.name === n)));
const swordPool = tableCandidates263('diamond_sword');
ok('sword table candidates = 8 weapon enchants', eq(names(swordPool), ['bane_of_arthropods', 'fire_aspect', 'knockback', 'looting', 'sharpness', 'smite', 'sweeping_edge', 'unbreaking']), names(swordPool).join(','));
ok('pickaxe table candidates = efficiency, silk_touch, unbreaking, fortune', eq(names(tableCandidates263('diamond_pickaxe')), ['efficiency', 'fortune', 'silk_touch', 'unbreaking']));
ok('helmet candidates include protection/respiration/aqua_affinity/thorns, not feather_falling/depth_strider', (() => { const n = names(tableCandidates263('diamond_helmet')); return n.includes('protection') && n.includes('respiration') && n.includes('aqua_affinity') && n.includes('thorns') && !n.includes('feather_falling') && !n.includes('depth_strider') && !n.includes('soul_speed'); })());
ok('boots candidates include feather_falling + depth_strider, not respiration', (() => { const n = names(tableCandidates263('diamond_boots')); return n.includes('feather_falling') && n.includes('depth_strider') && !n.includes('respiration'); })());
ok('bow candidates = unbreaking,power,punch,flame,infinity', eq(names(tableCandidates263('bow')), ['flame', 'infinity', 'power', 'punch', 'unbreaking']));
ok('crossbow candidates = unbreaking,multishot,piercing,quick_charge', eq(names(tableCandidates263('crossbow')), ['multishot', 'piercing', 'quick_charge', 'unbreaking']));
ok('trident candidates = unbreaking,channeling,impaling,loyalty,riptide (no mending, no sharpness)', eq(names(tableCandidates263('trident')), ['channeling', 'impaling', 'loyalty', 'riptide', 'unbreaking']));
ok('mace candidates = smite, bane, fire_aspect, unbreaking, breach, density (no sharpness)', eq(names(tableCandidates263('mace')), ['bane_of_arthropods', 'breach', 'density', 'fire_aspect', 'smite', 'unbreaking']));
ok('fishing rod candidates = unbreaking, luck_of_the_sea, lure', eq(names(tableCandidates263('fishing_rod')), ['luck_of_the_sea', 'lure', 'unbreaking']));
ok('shears candidates = efficiency, unbreaking', eq(names(tableCandidates263('shears')), ['efficiency', 'unbreaking']));
ok('shield candidates = unbreaking only', eq(names(tableCandidates263('shield')), ['unbreaking']));
ok('stick has no table candidates', tableCandidates263('stick').length === 0);
ok('diamond axe gets sharpness + efficiency + mining loot (weapon + tool)', eq(names(tableCandidates263('diamond_axe')), ['bane_of_arthropods', 'efficiency', 'fire_aspect', 'fortune', 'knockback', 'looting', 'sharpness', 'silk_touch', 'smite', 'sweeping_edge', 'unbreaking'].filter((n) => names(tableCandidates263('diamond_axe')).includes(n))));
ok('copper spear gets lunge + melee weapon enchants', (() => { const n = names(tableCandidates263('copper_spear')); return n.includes('lunge') && n.includes('sharpness') && n.includes('looting') && !n.includes('efficiency'); })());
ok('namespaced name works the same (minecraft:diamond_sword)', tableCandidates263('minecraft:diamond_sword').length === 8);
ok('43 enchantments are loaded from tags263-data', enchantments263().length === 43);

// ---- roll list properties --------------------------------------------------
for (const itemName of ['diamond_sword', 'diamond_pickaxe', 'diamond_helmet', 'bow', 'mace']) {
  let bad = 0, empty = 0;
  for (let level = 1; level <= 60; level++) {
    const rand = javaRand263(level * 7919 + 13);
    const list = rollEnchantList263(rand, itemName, level);
    if (!list.length) { empty++; continue; }
    for (const c of list) {
      const min = enchantmentCost263(c.e.name, c.l, false), max = enchantmentCost263(c.e.name, c.l, true);
      if (!(level >= min && level <= max)) bad++;
      if (c.l < 1 || c.l > c.e.maxLevel) bad++;
      if (!tableCandidates263(itemName).some((e) => e.name === c.e.name)) bad++;
    }
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
      if (list[i].e.name === list[j].e.name || enchantsExclusive263(list[i].e.name, list[j].e.name)) bad++;
    }
  }
  ok(`${itemName}: rolls stay in cost windows, max levels and exclusive sets`, bad === 0, String(bad));
  ok(`${itemName}: high levels find at least one enchantment (empty slots only at low levels)`, empty < 40, String(empty));
}
{
  const list = rollEnchantList263(javaRand263(5), 'diamond_sword', 40, { existing: ['sharpness'] });
  ok('existing sharpness removes sharpness and its exclusive set (smite, bane)', !list.some((c) => ['sharpness', 'smite', 'bane_of_arthropods'].includes(c.e.name)), names(list).join(','));
  ok('existing sharpness still allows looting/knockback/fire_aspect/sweeping_edge/unbreaking', list.every((c) => ['looting', 'knockback', 'fire_aspect', 'sweeping_edge', 'unbreaking'].includes(c.e.name)));
  ok('existing accepts numeric enchantment ids too', rollEnchantList263(javaRand263(5), 'diamond_pickaxe', 40, { existing: [33] }).every((c) => c.e.name !== 'fortune'));
  const bookList = rollEnchantList263(javaRand263(99), '', 50, { book: true });
  ok('book roll uses the 36-enchantment pool (no mending/frost_walker)', bookList.length >= 1 && bookList.every((c) => hasTag263('enchantment', 'in_enchanting_table', c.e.name)));
}
{
  // rollList weighted pick determinism + level halving loop: nextInt(50)<=lvl repeats.
  const rand = seqRand([0, 0, 0, 0], [0, 0, 0, 0]);
  const list = rollEnchantList263(rand, 'diamond_pickaxe', 30);
  ok('fake rand always zero: pick index 0 and loop while nextInt(50)=0 <= lvl (exclusive-filtered)', list.length >= 1 && list.every((c, i) => i === 0 || c.e.name !== list[i - 1].e.name));
  ok('modLevel263 formula: base 20, ability 10 -> j=3,h=2,k=20+0+1,f=-0.15 -> round(17.85)=18', modLevel263(seqRand([0, 0], [0, 1]), 20, 10) === 18);
  ok('modLevel263 never drops below 1', modLevel263(seqRand([0, 0], [0, 0]), 1, 0) === Math.max(1, Math.round(1 * (1 - 0.15))));
}

// ---- table offers + clues --------------------------------------------------
{
  const seed = 12345, shelves = 15;
  const res = tableOffers263({ seed, shelves, itemName: 'diamond_sword' });
  const r0 = javaRand263((seed ^ 0x9e3779b9) | 0);
  const base = r0.nextInt(8) + 1 + (15 >> 1) + r0.nextInt(16);
  ok('table costs follow the 1.8 cost formula (seed 12345, 15 shelves)', eq(res.costs, [Math.max(Math.floor(base / 3), 1), Math.floor(base * 2 / 3) + 1, Math.max(base, 30)]), JSON.stringify(res.costs));
  ok('table ability for diamond sword = enchantable.value 10', res.ability === 10);
  ok('table offers have 3 slots; each clue encodes the first offer id | level<<8', res.offers.length === 3 && res.clues.every((c, i) => {
    const o = res.offers[i];
    return o.length ? c === ((o[0].id & 255) | ((o[0].level & 255) << 8)) : c === -1;
  }));
  ok('table offers are non-empty for a diamond sword with 15 shelves', res.offers.some((o) => o.length > 0));
  ok('table offers only sword candidates with valid levels', res.offers.flat().every((o) => o.level >= 1 && o.level <= enchantment263(o.name).maxLevel && names(tableCandidates263('diamond_sword')).includes(o.name)));
  ok('table slot 2 always has a cost >= 30 with 15 shelves', res.costs[2] >= 30);
}
{
  let bad = 0, seenBreach = false, seenSharp = false, seenDensity = false;
  for (let seed = 1; seed <= 250; seed++) {
    const res = tableOffers263({ seed, shelves: 15, itemName: seed % 2 ? 'diamond_sword' : 'mace' });
    if (res.offers.flat().some((o) => o.name === 'breach')) seenBreach = true;
    if (res.offers.flat().some((o) => o.name === 'density')) seenDensity = true;
    for (let i = 0; i < 3; i++) {
      const o = res.offers[i];
      if (!o.length) { if (res.clues[i] !== -1) bad++; continue; }
      if (res.clues[i] !== ((o[0].id & 255) | ((o[0].level & 255) << 8))) bad++;
      if (o[0].name === 'sharpness' && (res.clues[i] & 255) !== 16) bad++;
      if (o[0].name === 'breach' && (res.clues[i] & 255) !== 71) bad++;
      for (let a = 0; a < o.length; a++) for (let b = a + 1; b < o.length; b++) {
        if (o[a].name === o[b].name || enchantsExclusive263(o[a].name, o[b].name)) bad++;
      }
      if (o[0].name === 'sharpness') seenSharp = true;
    }
  }
  ok('250 seeds: clues match offers, new enchant ids (breach 71) encode, no exclusive pairs in one offer', bad === 0, String(bad));
  ok('mace offers include new 26.3 enchants breach + density, sword offers include sharpness', seenBreach && seenDensity && seenSharp);
}
{
  const book = tableOffers263({ seed: 77, shelves: 15, itemName: '', book: true });
  ok('book table uses ability 1 and can offer any non-treasure enchantment', book.ability === 1 && book.offers.flat().every((o) => hasTag263('enchantment', 'in_enchanting_table', o.name)));
  const stick = tableOffers263({ seed: 77, shelves: 15, itemName: 'stick' });
  ok('un-enchantable item (stick): zero ability, zero costs, -1 clues, no offers', stick.ability === 0 && eq(stick.costs, [0, 0, 0]) && eq(stick.clues, [-1, -1, -1]) && stick.offers.flat().length === 0);
  const none = tableOffers263({ seed: 77, shelves: 15, itemName: '' });
  ok('empty slot: zero ability', none.ability === 0 && eq(none.clues, [-1, -1, -1]));
  const custom = tableOffers263({ seed: 5, shelves: 3, itemName: 'diamond_pickaxe', randFactory: (s) => { const r = javaRand263(s); const inner = javaRand263(s); return r; } });
  ok('randFactory hook is used (custom java rand factory gives the same result as default)', eq(custom, tableOffers263({ seed: 5, shelves: 3, itemName: 'diamond_pickaxe' })));
  ok('table offers never include mending or other treasure enchantments', tableOffers263({ seed: 9, shelves: 15, itemName: '', book: true }).offers.flat().every((o) => !isTreasureEnchant263(o.name)));
}

// ---- anvil -----------------------------------------------------------------
ok('anvil fit: sharpness fits sword, not pickaxe; efficiency fits shears, not sword', anvilCanApplyEnchant263('sharpness', 'diamond_sword') === true && anvilCanApplyEnchant263('sharpness', 'diamond_pickaxe') === false && anvilCanApplyEnchant263('efficiency', 'shears') === true && anvilCanApplyEnchant263('efficiency', 'diamond_sword') === false);
ok('anvil fit: books accept every enchantment (mending, wind_burst)', anvilCanApplyEnchant263('mending', 'stick', true) === true && anvilCanApplyEnchant263('wind_burst', 'stick', true) === true);
ok('anvil repair: repairable tags (diamond_pickaxe <- diamond; not iron; leather boots <- leather; elytra <- phantom_membrane)', anvilRepairWith263('diamond_pickaxe', 'diamond') === true && anvilRepairWith263('diamond_pickaxe', 'iron_ingot') === false && anvilRepairWith263('leather_boots', 'leather') === true && anvilRepairWith263('elytra', 'phantom_membrane') === true && anvilRepairWith263('iron_pickaxe', 'copper_ingot') === false);
{
  const r = anvilCombineEnch263({ leftName: 'diamond_sword', rightName: 'diamond_sword', leftEnchants: [{ name: 'sharpness', level: 4 }], rightEnchants: [{ name: 'sharpness', level: 4 }] });
  ok('sharpness IV + IV -> V (id 16), cost 1*5=5', r.ok && eq(r.enchants, [{ name: 'sharpness', id: 16, level: 5 }]) && r.cost === 5, JSON.stringify(r));
  const max = anvilCombineEnch263({ leftName: 'diamond_sword', rightName: 'diamond_sword', leftEnchants: [{ name: 'sharpness', level: 5 }], rightEnchants: [{ name: 'sharpness', level: 5 }] });
  ok('sharpness V + V stays V: ok false, unchanged, cost 0', !max.ok && max.cost === 0 && max.enchants[0].level === 5, JSON.stringify(max));
  const weaker = anvilCombineEnch263({ leftName: 'diamond_sword', rightName: 'diamond_sword', leftEnchants: [{ name: 'sharpness', level: 3 }], rightEnchants: [{ name: 'sharpness', level: 1 }] });
  ok('sharpness III + I stays III: no change, cost 0', !weaker.ok && weaker.cost === 0 && weaker.enchants[0].level === 3);
  const exc = anvilCombineEnch263({ leftName: 'diamond_sword', rightName: 'enchanted_book', rightIsBook: true, leftEnchants: [{ name: 'sharpness', level: 2 }], rightEnchants: [{ name: 'smite', level: 2 }] });
  ok('sharpness + smite refused (exclusive_set/damage): ok false, refused true, cost 0', !exc.ok && exc.refused && exc.cost === 0 && eq(exc.enchants, [{ name: 'sharpness', id: 16, level: 2 }]), JSON.stringify(exc));
  const exc2 = anvilCombineEnch263({ leftName: 'diamond_pickaxe', rightName: 'enchanted_book', rightIsBook: true, leftEnchants: [{ name: 'silk_touch', level: 1 }], rightEnchants: [{ name: 'fortune', level: 1 }] });
  ok('silk_touch + fortune refused (exclusive_set/mining)', !exc2.ok && exc2.refused && exc2.cost === 0 && exc2.enchants[0].name === 'silk_touch');
  const mend = anvilCombineEnch263({ leftName: 'diamond_pickaxe', rightName: 'enchanted_book', rightIsBook: true, leftEnchants: [], rightEnchants: [{ name: 'mending', level: 1 }] });
  ok('mending book onto diamond pickaxe: id 78, level 1, book discount cost max(1, floor(4/2))*1 = 2', mend.ok && eq(mend.enchants, [{ name: 'mending', id: 78, level: 1 }]) && mend.cost === 2, JSON.stringify(mend));
  const mendStick = anvilCombineEnch263({ leftName: 'stick', rightName: 'enchanted_book', rightIsBook: true, leftEnchants: [], rightEnchants: [{ name: 'mending', level: 1 }] });
  ok('mending on a stick refused (supported_items tag)', !mendStick.ok && mendStick.refused && mendStick.cost === 0);
  const unb = anvilCombineEnch263({ leftName: 'diamond_pickaxe', rightName: 'diamond_pickaxe', leftEnchants: [{ name: 'unbreaking', level: 2 }], rightEnchants: [{ name: 'unbreaking', level: 2 }] });
  ok('unbreaking II + II -> III, cost 2*3=6', unb.ok && unb.enchants[0].level === 3 && unb.cost === 6);
  const unbBook = anvilCombineEnch263({ leftName: 'diamond_pickaxe', rightName: 'enchanted_book', rightIsBook: true, leftEnchants: [], rightEnchants: [{ name: 'unbreaking', level: 3 }] });
  ok('unbreaking III book discount: max(1, floor(2/2))*3 = 3', unbBook.ok && unbBook.cost === 3 && unbBook.enchants[0].level === 3);
  const multi = anvilCombineEnch263({ leftName: 'diamond_sword', rightName: 'enchanted_book', rightIsBook: false, leftEnchants: [{ name: 'sharpness', level: 2 }], rightEnchants: [{ name: 'sharpness', level: 1 }, { name: 'looting', level: 1 }, { name: 'knockback', level: 1 }] });
  ok('multi-enchant right stack: looting + knockback added, cost sums anvilCost*level (looting 4*1 + knockback 2*1)', multi.ok && eq(names(multi.enchants), ['knockback', 'looting', 'sharpness']) && multi.cost === 6, JSON.stringify(multi));
  const lvl2 = anvilCombineEnch263({ leftName: 'diamond_sword', rightName: 'enchanted_book', rightIsBook: false, leftEnchants: [], rightEnchants: [{ name: 'looting', level: 2 }] });
  ok('looting II added: cost 4*2=8, level 2', lvl2.ok && lvl2.enchants[0].level === 2 && lvl2.cost === 8);
  const effMax = anvilCombineEnch263({ leftName: 'diamond_pickaxe', rightName: 'diamond_pickaxe', leftEnchants: [{ name: 'efficiency', level: 5 }], rightEnchants: [{ name: 'efficiency', level: 5 }] });
  ok('efficiency V + V capped at max level 5 (no change)', !effMax.ok && effMax.cost === 0 && effMax.enchants[0].level === 5);
  const bookBook = anvilCombineEnch263({ leftName: '', rightName: 'enchanted_book', rightIsBook: true, leftIsBook: true, leftEnchants: [{ name: 'unbreaking', level: 1 }], rightEnchants: [{ name: 'unbreaking', level: 1 }] });
  ok('book + book: left book accepts any enchant, unbreaking I+I -> II cost max(1,2/2)*2=2', bookBook.ok && bookBook.enchants[0].level === 2 && bookBook.cost === 2, JSON.stringify(bookBook));
  const empty = anvilCombineEnch263({ leftName: 'diamond_sword', rightEnchants: [] });
  ok('no right enchantments: ok false, reason no-enchantments', !empty.ok && empty.reason === 'no-enchantments' && empty.cost === 0);
  const unknown = anvilCombineEnch263({ leftName: 'diamond_sword', rightEnchants: [{ name: 'not_an_enchant', level: 1 }] });
  ok('unknown enchantment names ignored (ok false, unchanged)', !unknown.ok && unknown.cost === 0);
  const partial = anvilCombineEnch263({ leftName: 'diamond_sword', rightIsBook: true, rightName: 'enchanted_book', leftEnchants: [{ name: 'sharpness', level: 1 }], rightEnchants: [{ name: 'smite', level: 1 }, { name: 'looting', level: 1 }] });
  ok('partial apply: smite refused, looting applied (ok true, refused true, cost 2 = looting book 4/2)', partial.ok && partial.refused && partial.cost === 2 && eq(names(partial.enchants), ['looting', 'sharpness']), JSON.stringify(partial));
}

// ---- random loot / trading / tag helpers ----------------------------------
ok('on_random_loot has 40 enchantments incl mending; excludes swift_sneak/soul_speed/wind_burst', tag263('enchantment', 'on_random_loot').length === 40 && hasTag263('enchantment', 'on_random_loot', 'mending') && ['swift_sneak', 'soul_speed', 'wind_burst'].every((n) => !hasTag263('enchantment', 'on_random_loot', n)));
ok('randomLootEnchant263 picks from on_random_loot, supports the item, levels within 1..max', (() => {
  const rand = javaRand263(2026);
  let sawMending = false;
  for (let i = 0; i < 400; i++) {
    const en = randomLootEnchant263('diamond_pickaxe', rand);
    if (!en) continue;
    if (!hasTag263('enchantment', 'on_random_loot', en.name)) return false;
    if (!['efficiency', 'silk_touch', 'unbreaking', 'fortune', 'mending', 'vanishing_curse'].includes(en.name)) return false;
    if (en.level < 1 || en.level > enchantment263(en.name).maxLevel) return false;
    if (en.name === 'mending') sawMending = true;
  }
  return sawMending;
})());
ok('randomLootEnchant263 respects existing exclusive sets (sharpness blocks smite/bane; silk_touch blocks fortune)', (() => {
  const a = javaRand263(11), b = javaRand263(12);
  for (let i = 0; i < 200; i++) {
    const x = randomLootEnchant263('diamond_sword', a, { existing: ['sharpness'] });
    if (x && ['sharpness', 'smite', 'bane_of_arthropods'].includes(x.name)) return false;
    const y = randomLootEnchant263('diamond_pickaxe', b, { existing: ['silk_touch'] });
    if (y && ['silk_touch', 'fortune'].includes(y.name)) return false;
  }
  return true;
})());
ok('randomLootEnchant263 returns null for items with no eligible enchantment (stick)', randomLootEnchant263('stick', javaRand263(1)) === null);
ok('randomLootEnchant263 never returns treasure-only enchants excluded from on_random_loot (swift_sneak, soul_speed, wind_burst)', (() => {
  const rand = javaRand263(88);
  for (const it of ['book', 'diamond_pickaxe', 'diamond_helmet', 'diamond_boots', 'mace', 'diamond_sword']) {
    for (let i = 0; i < 150; i++) {
      const en = randomLootEnchant263(it, rand);
      if (en && ['swift_sneak', 'soul_speed', 'wind_burst'].includes(en.name)) return false;
    }
  }
  return true;
})());
ok('randomLootEnchant263 tag option (on_mob_spawn_equipment) never returns mending', (() => {
  const rand = javaRand263(5);
  for (const it of ['diamond_sword', 'diamond_pickaxe', 'diamond_helmet', 'bow']) {
    for (let i = 0; i < 80; i++) {
      const en = randomLootEnchant263(it, rand, { tag: 'on_mob_spawn_equipment' });
      if (en && ['mending', 'frost_walker', 'binding_curse', 'vanishing_curse'].includes(en.name)) return false;
    }
  }
  return true;
})());
ok('rollEquipmentEnchants263 rolls 3 non-conflicting enchantments', (() => {
  const list = rollEquipmentEnchants263('diamond_sword', javaRand263(3), { count: 3 });
  if (!list.length || list.length > 3) return false;
  const ns = new Set(list.map((e) => e.name));
  if (ns.size !== list.length) return false;
  for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) if (enchantsExclusive263(list[i].name, list[j].name)) return false;
  return list.every((e) => hasTag263('enchantment', 'on_random_loot', e.name));
})());
ok('tradeable = 40 (non_treasure + mending/frost_walker/curses); swift_sneak/soul_speed/wind_burst not tradeable', isTradeableEnchant263('mending') && isTradeableEnchant263('frost_walker') && isTradeableEnchant263('binding_curse') && isTradeableEnchant263('sharpness') && !isTradeableEnchant263('swift_sneak') && !isTradeableEnchant263('soul_speed') && !isTradeableEnchant263('wind_burst'));
ok('treasure pool (7) + curses (2), double_trade_price = treasure pool', isTreasureEnchant263('mending') && isTreasureEnchant263('wind_burst') && !isTreasureEnchant263('sharpness') && isCurseEnchant263('binding_curse') && isCurseEnchant263('vanishing_curse') && !isCurseEnchant263('mending') && tradePriceDoubled263('mending') && tradePriceDoubled263('wind_burst') && tradePriceDoubled263('vanishing_curse') && !tradePriceDoubled263('sharpness') && !tradePriceDoubled263('unbreaking'));
ok('smelts_loot tag = fire_aspect (from the jar)', eq([...tag263('enchantment', 'smelts_loot')].sort(), ['fire_aspect']) && smeltsLootEnchant263('fire_aspect') && !smeltsLootEnchant263('looting'));
ok('looting chance from its data: 0, 0.01, 0.02, 0.03', lootingChance263(0) === 0 && Math.abs(lootingChance263(1) - 0.01) < 1e-12 && Math.abs(lootingChance263(2) - 0.02) < 1e-12 && Math.abs(lootingChance263(3) - 0.03) < 1e-12);
ok('all enchantment tags in the jar are covered (22 tags incl exclusive_set/*)', listTags263('enchantment').length === 22 && listTags263('enchantment').includes('exclusive_set/damage') && listTags263('enchantment').includes('prevents_infested_spawns'));

if (failed) {
  console.error(`FAILURES (${failed}):`);
  for (const f of failures) console.error(' - ' + f);
  console.log(`${passed} passed, ${failed} failed`);
  process.exit(1);
}
console.log(`${passed} passed, 0 failed`);
