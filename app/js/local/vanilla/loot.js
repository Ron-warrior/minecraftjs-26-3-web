// Vanilla 1.8 dungeon-chest loot (exact port).
//
// Sources (1.8 MCP decompiles, not in this repo):
//   WorldGenDungeons.java:23 (CHESTCONTENT table: item/min/max/weight) +
//     generate:126 + pickMobSpawner:163 (SPAWNERTYPES Skeleton/Zombie/
//     Zombie/Spider — used by genDungeon in decorate.js, not here)
//   WeightedRandomChestContent.java:39-62 (generateChestContents: weighted
//     nextInt pick, count = min+nextInt(max-min+1), maxStack>=j single stack
//     else j singles, slot = nextInt(size) with overwrite)
//   WeightedRandom.java:23-49 (getRandomItem: i = nextInt(total); subtract
//     weights until < 0)
//   ItemEnchantedBook.java:124-134 (getRandom: addRandomEnchantment(book,30)
//     then content wrapper (stack,1,1,1))
//   EnchantmentHelper.java:412-509 (buildEnchantmentList k from ability 1:
//     i=0 -> 1+0+0=1, j=31, k=round(31*(1+f)); mapEnchantmentData: bookList
//     order, highest qualifying level wins per effectId; weighted nextInt
//     pick; second-enchant loop nextInt(50)<=l with canApplyTogether prune)
//   Enchantment{,Protection,Damage,Digging,Untouching,Durability,LootBonus,
//     ArrowDamage,ArrowKnockback,ArrowFire,ArrowInfinite,Oxygen,WaterWorker,
//     WaterWalker,Thorns,Knockback,FireAspect,FishingSpeed}.java (effectId,
//     weight, min/max level, min/max enchantability formulas, exclusions)
//
// Item ids are vanilla 1.8 numerics (server item model is 1.8-id based).
// NOTE: server.js enchRollList (enchanting table) picks with nextFloat()*tot
// and registry order — vanilla WeightedRandom uses nextInt(total) + HashMap
// order. Observed distribution gap for a future enchanting audit; the code
// below (gen-side loot) uses the vanilla path exactly.

// [itemId, min, max, weight, maxStack]
const DUNGEON_CONTENT = [
  [329, 1, 1, 10, 1],   // saddle
  [265, 1, 4, 10, 64],  // iron_ingot
  [297, 1, 1, 10, 64],  // bread
  [296, 1, 4, 10, 64],  // wheat
  [289, 1, 4, 10, 64],  // gunpowder
  [287, 1, 4, 10, 64],  // string
  [325, 1, 1, 10, 16],  // bucket
  [322, 1, 1, 1, 64],   // golden_apple
  [331, 1, 4, 10, 64],  // redstone
  [2256, 1, 1, 4, 1],   // record_13
  [2257, 1, 1, 4, 1],   // record_cat
  [421, 1, 1, 10, 64],  // name_tag
  [417, 1, 1, 2, 1],    // golden_horse_armor
  [418, 1, 1, 5, 1],    // iron_horse_armor
  [419, 1, 1, 1, 1],    // diamond_horse_armor
];

// Enchantment registry: [effectId, weight, maxLevel, minEnch(l), maxEnch(l)]
// in enchantmentsBookList order (Enchantment.java:246-258).
const ENCH = [
  [0, 10, 4, (l) => 1 + (l - 1) * 11, (l, m) => m + 20],  // protection
  [1, 5, 4, (l) => 10 + (l - 1) * 8, (l, m) => m + 12],   // fire_protection
  [2, 5, 4, (l) => 5 + (l - 1) * 6, (l, m) => m + 10],    // feather_falling
  [3, 2, 4, (l) => 5 + (l - 1) * 8, (l, m) => m + 12],    // blast_protection
  [4, 5, 4, (l) => 3 + (l - 1) * 6, (l, m) => m + 15],    // projectile_protection
  [5, 2, 3, (l) => 10 * l, (l, m) => m + 30],             // respiration
  [6, 2, 1, () => 1, (l, m) => m + 40],                   // aqua_affinity
  [7, 1, 3, (l) => 10 + 20 * (l - 1), (l, m) => 1 + 10 * l + 50], // thorns
  [8, 2, 3, (l) => 10 * l, (l, m) => m + 15],             // depth_strider
  [16, 10, 5, (l) => 1 + (l - 1) * 11, (l, m) => m + 20], // sharpness
  [17, 5, 5, (l) => 5 + (l - 1) * 8, (l, m) => m + 20],   // smite
  [18, 5, 5, (l) => 5 + (l - 1) * 8, (l, m) => m + 20],   // bane_of_arthropods
  [19, 5, 2, (l) => 5 + 20 * (l - 1), (l, m) => 1 + 10 * l + 50], // knockback
  [20, 2, 2, (l) => 10 + 20 * (l - 1), (l, m) => 1 + 10 * l + 50], // fire_aspect
  [21, 2, 3, (l) => 15 + (l - 1) * 9, (l, m) => 1 + 10 * l + 50], // looting
  [32, 10, 5, (l) => 1 + 10 * (l - 1), (l, m) => 1 + 10 * l + 50], // efficiency
  [33, 1, 1, () => 15, (l, m) => 1 + 10 * l + 50],        // silk_touch
  [34, 5, 3, (l) => 5 + (l - 1) * 8, (l, m) => 1 + 10 * l + 50], // unbreaking
  [35, 2, 3, (l) => 15 + (l - 1) * 9, (l, m) => 1 + 10 * l + 50], // fortune
  [48, 10, 5, (l) => 1 + (l - 1) * 10, (l, m) => m + 15], // power
  [49, 2, 2, (l) => 12 + (l - 1) * 20, (l, m) => m + 25], // punch
  [50, 2, 1, () => 20, () => 50],                         // flame
  [51, 1, 1, () => 20, () => 50],                         // infinity
  [61, 2, 3, (l) => 15 + (l - 1) * 9, (l, m) => 1 + 10 * l + 50], // luck_of_the_sea
  [62, 2, 3, (l) => 15 + (l - 1) * 9, (l, m) => 1 + 10 * l + 50], // lure
];

const PROT_TYPE = { 0: 0, 1: 1, 2: 2, 3: 3, 4: 4 };
const DMG_IDS = new Set([16, 17, 18]);
// canApplyTogether(existing, candidateId)
function enchCompatible(existingId, candId) {
  if (existingId === candId) return false;
  const pe = PROT_TYPE[existingId], pc = PROT_TYPE[candId];
  if (pe !== undefined && pc !== undefined) {
    if (pe === pc) return false;
    return pe === 2 || pc === 2;
  }
  if (DMG_IDS.has(existingId) && DMG_IDS.has(candId)) return false;
  if (existingId === 33 && candId === 35) return false;
  if (existingId === 35 && candId === 33) return false;
  return true;
}

// Java 8 HashMap<Integer, EnchantmentData> iteration order: insertion-ordered
// entries, stable-grouped by (key & (capacity-1)), capacity doubling from 16
// when size exceeds 75% (EnchantmentHelper.java:486-508 builds one entry per
// qualifying enchant at its highest qualifying level).
function hashOrder(entries) {
  let cap = 16, thr = 12, size = 0;
  for (const e of entries) { size++; if (size > thr) { cap *= 2; thr = cap * 0.75; } }
  const mask = cap - 1, out = [];
  for (let b = 0; b < cap; b++) for (const e of entries) if ((e.id & mask) === b) out.push(e);
  return out;
}

function weightedPick(rand, entries) {
  let tot = 0;
  for (const e of entries) tot += e.wt;
  let r = rand.nextInt(tot);
  for (const e of entries) { r -= e.wt; if (r < 0) return e; }
  return null;
}

// EnchantmentHelper.buildEnchantmentList for a book at level 30 (book
// enchantability 1 -> k = round(31 * (1 + (f1+f2-1)*0.15)), min 1).
export function rollBookEnchants(rand) {
  const f = (rand.nextFloat() + rand.nextFloat() - 1) * 0.15;
  let k = Math.trunc(31 * (1 + f) + 0.5);
  if (k < 1) k = 1;
  const entries = [];
  for (const [id, wt, maxL, minFn, maxFn] of ENCH) {
    let best = -1;
    for (let l = 1; l <= maxL; ++l) {
      const mn = minFn(l), mx = maxFn(l, mn);
      if (k >= mn && k <= mx) best = l;
    }
    if (best > 0) entries.push({ id, l: best, wt });
  }
  if (!entries.length) return [];
  const ordered = hashOrder(entries);
  const first = weightedPick(rand, ordered);
  if (!first) return [];
  const out = [{ id: first.id, l: first.l }];
  let l = k;
  for (; rand.nextInt(50) <= l; l >>= 1) {
    for (let i = ordered.length - 1; i >= 0; --i) {
      let ok = true;
      for (const e of out) if (!enchCompatible(e.id, ordered[i].id)) { ok = false; break; }
      if (!ok) ordered.splice(i, 1);
    }
    if (!ordered.length) break;
    const nxt = weightedPick(rand, ordered);
    if (nxt) out.push({ id: nxt.id, l: nxt.l });
  }
  return out;
}

export function bookStack(rand) {
  return {
    id: 403, count: 1, damage: 0,
    nbt: { StoredEnchantments: rollBookEnchants(rand).map((e) => ({ id: e.id, lvl: e.l })) },
  };
}

// generateChestContents over the dungeon table + guaranteed book, 27 slots,
// 8 rolls (WorldGenDungeons.java:126).
export function genDungeonLoot(rand) {  const loot = new Array(27).fill(null);
  const table = DUNGEON_CONTENT.map(([id, mn, mx, wt, ms]) => ({ id, mn, mx, wt, ms }));
  table.push({ book: true, wt: 1 });
  for (let i = 0; i < 8; ++i) {
    let tot = 0;
    for (const c of table) tot += c.wt;
    let r = rand.nextInt(tot), pick = table[table.length - 1];
    for (const c of table) { r -= c.wt; if (r < 0) { pick = c; break; } }
    if (pick.book) {
      loot[rand.nextInt(27)] = bookStack(rand);
      continue;
    }
    const j = pick.mn + rand.nextInt(pick.mx - pick.mn + 1);
    if (pick.ms >= j) {
      loot[rand.nextInt(27)] = { id: pick.id, count: j, damage: 0, nbt: null };
    } else {
      for (let q = 0; q < j; ++q) loot[rand.nextInt(27)] = { id: pick.id, count: 1, damage: 0, nbt: null };
    }
  }
  return loot;
}

// Generic WeightedRandomChestContent.generateChestContents (structure chests):
// table = [itemId, min, max, weight, maxStack] (+ optional pre-rolled book),
// rolls = max. Mineshaft appends one pre-rolled enchanted book (weight 1)
// via func_177629_a BEFORE rolling (StructureMineshaftPieces.java:281).
export function genChestLoot(rand, rows, rolls, book, size) {
  const loot = new Array(size || 27).fill(null);
  const table = rows.map(([id, mn, mx, wt, ms, dmg]) => ({ id, mn, mx, wt, ms, dmg: dmg || 0 }));
  if (book) table.push({ book: true, wt: book.wt || 1, mn: book.mn || 1, mx: book.mx || 1, stack: book.stack || book });
  for (let i = 0; i < rolls; ++i) {
    let tot = 0;
    for (const c of table) tot += c.wt;
    let r = rand.nextInt(tot), pick = table[table.length - 1];
    for (const c of table) { r -= c.wt; if (r < 0) { pick = c; break; } }
    if (pick.book) {
      const n = pick.mn + (pick.mx > pick.mn ? rand.nextInt(pick.mx - pick.mn + 1) : 0);
      for (let q = 0; q < n; ++q) loot[rand.nextInt(loot.length)] = pick.stack;
      continue;
    }
    const j = pick.mn + rand.nextInt(pick.mx - pick.mn + 1);
    if (pick.ms >= j) {
      loot[rand.nextInt(loot.length)] = { id: pick.id, count: j, damage: pick.dmg || 0, nbt: null };
    } else {
      for (let q = 0; q < j; ++q) loot[rand.nextInt(loot.length)] = { id: pick.id, count: 1, damage: pick.dmg || 0, nbt: null };
    }
  }
  return loot;
}

// Mineshaft chest table (StructureMineshaftPieces.java:26: item/min/max/
// weight/maxStack; dye damage 4 = lapis; rail item 66; seeds 361/362).
export const MINESHAFT_CHEST = [
  [265, 1, 5, 10, 64], [266, 1, 3, 5, 64], [331, 4, 9, 5, 64],
  [351, 4, 9, 5, 64, 4], [264, 1, 2, 3, 64], [263, 3, 8, 10, 64],
  [297, 1, 3, 15, 64], [257, 1, 1, 1, 1], [66, 4, 8, 1, 64],
  [362, 2, 4, 10, 64], [361, 2, 4, 10, 64], [329, 1, 1, 3, 1],
  [417, 1, 1, 1, 1],
];

// Desert/jungle temple chest table (ComponentScatteredFeaturePieces.java:36,
// 333: item/min/max/weight; saddle + horse armors maxStack 1).
export const TEMPLE_CHEST = [
  [264, 1, 3, 3, 64], [265, 1, 5, 10, 64], [266, 2, 7, 15, 64],
  [388, 1, 3, 2, 64], [352, 4, 6, 20, 64], [367, 3, 7, 16, 64],
  [329, 1, 1, 3, 1], [417, 1, 1, 1, 1], [418, 1, 1, 1, 1],
  [419, 1, 1, 1, 1],
];

// Jungle dispenser arrow table (:334: arrow min2 max7 weight30).
export const ARROWS = [[262, 2, 7, 30, 64]];

// Village blacksmith chest table (StructureVillagePieces.java:713:
// item/damage/min/max/weight; tools/horse-armor/saddle maxStack 1).
export const VILLAGE_SMITH = [
  [264, 1, 3, 3, 64], [265, 1, 5, 10, 64], [266, 1, 3, 5, 64],
  [297, 1, 3, 15, 64], [260, 1, 3, 15, 64], [257, 1, 1, 5, 1],
  [267, 1, 1, 5, 1], [307, 1, 1, 5, 1], [306, 1, 1, 5, 1],
  [308, 1, 1, 5, 1], [305, 1, 1, 5, 1], [49, 3, 7, 5, 64],
  [6, 3, 7, 5, 64], [329, 1, 1, 3, 1], [417, 1, 1, 1, 1],
  [418, 1, 1, 1, 1], [419, 1, 1, 1, 1],
];

// Stronghold ChestCorridor table (StructureStrongholdPieces.java:184) +
// pre-rolled book (getRandom(rand): min=max=weight=1, level-30 enchants).
export const STRONGHOLD_CORR = [
  [368, 1, 1, 10, 64], [264, 1, 3, 3, 64], [265, 1, 5, 10, 64],
  [266, 1, 3, 5, 64], [331, 4, 9, 5, 64], [297, 1, 3, 15, 64],
  [260, 1, 3, 15, 64], [257, 1, 1, 5, 1], [267, 1, 1, 5, 1],
  [307, 1, 1, 5, 1], [306, 1, 1, 5, 1], [308, 1, 1, 5, 1],
  [305, 1, 1, 5, 1], [322, 1, 1, 1, 64], [329, 1, 1, 1, 1],
  [417, 1, 1, 1, 1], [418, 1, 1, 1, 1], [419, 1, 1, 1, 1],
];

// Stronghold RoomCrossing table (:833) + pre-rolled book (wt 1).
export const STRONGHOLD_XING = [
  [265, 1, 5, 10, 64], [266, 1, 3, 5, 64], [331, 4, 9, 5, 64],
  [263, 3, 8, 10, 64], [297, 1, 3, 15, 64], [260, 1, 3, 15, 64],
  [257, 1, 1, 1, 1],
];

// Stronghold Library table (:474) + pre-rolled book (getRandom(rand,1,5,2):
// count 1-5, weight 2, level-30 enchants).
export const STRONGHOLD_LIB = [
  [340, 1, 3, 20, 64], [339, 2, 7, 20, 64], [358, 1, 1, 1, 64],
  [345, 1, 1, 1, 64],
];
