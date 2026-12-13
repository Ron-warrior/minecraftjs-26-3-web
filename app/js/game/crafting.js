// Client-side crafting result computation (vanilla 1.8 computes this on the client too).

let recipesByResult = null;
let allShaped = [];
let allShapeless = [];
// Modding API v1 recipes live here, because initRecipes() rebuilds the engine
// lists from the data tables (and runs again on a resource reload). Keeping our
// own copy means a mod recipe survives every rebuild without touching the data.
const modShaped = [];
const modShapeless = [];

// ---- banners (vanilla 1.8 hardcodes these in RecipesBanners, not in the
// data tables: recipes.json only carries shape templates with metadata 0,
// so generic matching would yield the wrong damage and no patterns).
// Ground truth: the 1.8 Banner wiki crafting grids (April 2016 revision).
// '#' = dye (all the same damage), ' ' = empty or the single banner.
// Miner S5/S6 shapes (banner beside dye) match bt/tl — the banner sits on
// ' ' cells there too. Enum order matters for exactly one overlap:
// a Cross-layout also fits the Lozenge template, so sc precedes mr.
const BANNER_TEMPLATES = [
  ['bs', ["   ", "   ", "###"]], ['ts', ["###", "   ", "   "]],
  ['ms', ["   ", "###", "   "]], ['hh', ["###", "###", "   "]],
  ['hhb', ["   ", "###", "###"]],
  ['ls', ["#  ", "#  ", "#  "]], ['rs', ["  #", "  #", "  #"]],
  ['cs', [" # ", " # ", " # "]], ['vh', ["## ", "## ", "## "]],
  ['vhr', [" ##", " ##", " ##"]],
  ['drs', ["#  ", " # ", "  #"]], ['dls', ["  #", " # ", "#  "]],
  ['ld', ["## ", "#  ", "   "]], ['rd', [" ##", "  #", "   "]],
  ['lud', ["   ", "#  ", "## "]], ['rud', ["   ", "  #", " ##"]],
  ['ss', ["# #", "# #", "   "]], ['cr', ["# #", " # ", "# #"]],
  ['sc', [" # ", "###", " # "]],
  ['bt', ["# #", " # ", "   "]], ['tt', ["   ", " # ", "# #"]],
  ['bts', ["   ", "# #", " # "]], ['tts', [" # ", "# #", "   "]],
  ['mc', ["   ", " # ", "   "]], ['mr', [" # ", "# #", " # "]],
  ['bo', ["###", "# #", "###"]],
  ['bl', ["   ", "   ", "#  "]], ['br', ["   ", "   ", "  #"]],
  ['tl', ["#  ", "   ", "   "]], ['tr', ["  #", "   ", "   "]],
  ['gra', ["# #", " # ", " # "]], ['gru', [" # ", " # ", "# #"]],
];
// shapeless specials: [itemId, damage|(-1 any)] -> pattern ([vine/brick] need no dye)
const BANNER_SPECIALS = [
  [397, 4, 'cre'], [397, 1, 'sku'], [38, 8, 'flo'],
  [322, 1, 'moj'], [45, -1, 'bri'], [106, -1, 'cbo'],
];

// 1.8 dye colors (ItemDye.field_150922_c, indexed by dye damage 0-15)
const DYE_COLORS = [1973019, 11743532, 3887386, 5320730, 2437522, 8073150, 2651799, 11250603, 4408131, 14188952, 4312372, 14602026, 6719955, 12801229, 15435844, 15790320];

// ---- fireworks (vanilla 1.8 RecipesFireworks + ItemFireworkCharge, hardcoded
// like banners: the data tables can't express the NBT). Star 401: exactly 1
// gunpowder + 1+ dyes + at most one shape item (377 large ball / 371 star /
// 397 head creeper / 288 feather burst) + at most one diamond (trail) + at
// most one glowstone dust (flicker). Rocket 402: 1 paper + 1-3 gunpowder
// (Flight) + any stars (their Explosion tags). Fade: 1 star + 1+ dyes.
function fwExplosionNbt(ex) {
  const v = {
    Type: { t: 1, v: ex.Type | 0 },
    Colors: { t: 11, v: (ex.Colors || []).slice() },
  };
  if (ex.Trail) v.Trail = { t: 1, v: 1 };
  if (ex.Flicker) v.Flicker = { t: 1, v: 1 };
  if (ex.FadeColors && ex.FadeColors.length) v.FadeColors = { t: 11, v: ex.FadeColors.slice() };
  return { t: 10, v };
}

function fwStarNbt(ex) {
  return { t: 10, v: { Explosion: fwExplosionNbt(ex) } };
}

export function fwFlightOf(item) {
  try {
    const f = item && item.nbt && item.nbt.v && item.nbt.v.Fireworks && item.nbt.v.Fireworks.v;
    const fl = f && f.Flight;
    if (fl && (fl.t === 1 || fl.t === 2)) return fl.v | 0;
  } catch {}
  return 1; // creative rockets / tagless: flight 1
}

function fwCraft(grid, n) {
  const cells = [];
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const it = grid[y * n + x];
    if (it) cells.push(it);
  }
  if (!cells.length) return null;
  const count = (id, dmg = -1) => cells.filter((it) => it.id === id && (dmg < 0 || (it.damage | 0) === dmg));
  const powder = count(289).length, paper = count(339).length;
  const dyes = cells.filter((it) => it.id === 351);
  const stars = count(401);
  const other = cells.filter((it) => ![289, 339, 351, 401, 264, 348, 377, 371, 397, 288].includes(it.id));
  if (other.length) return null;
  // fade: 1 star + only dyes
  if (stars.length === 1 && powder === 0 && paper === 0 && dyes.length >= 1 && dyes.length + 1 === cells.length) {
    const prev = fwExplosionOf(stars[0]);
    if (!prev) return null;
    const fades = dyes.map((d) => DYE_COLORS[(d.damage | 0) & 15]);
    return { id: 401, count: 1, damage: 0, nbt: { t: 10, v: { Explosion: fwExplosionNbt({ ...prev, FadeColors: (prev.FadeColors || []).concat(fades) }) } } };
  }
  if (stars.length > 1) return null;
  // rocket: 1 paper + 1-3 powder + stars only
  if (paper === 1) {
    if (powder < 1 || powder > 3) return null;
    if (powder + paper + dyes.length + stars.length + count(264).length + count(348).length + count(377).length + count(371).length + count(397).length + count(288).length !== cells.length) return null;
    if (dyes.length) return null; // loose dye/parts are star ingredients, not rocket ones
    const exs = [];
    for (const st of stars) { const ex = fwExplosionOf(st); if (ex) exs.push(ex); }
    return {
      id: 402, count: 1, damage: 0,
      nbt: { t: 10, v: { Fireworks: { t: 10, v: { Flight: { t: 1, v: powder }, Explosions: { t: 9, v: { et: 10, items: exs.map(fwExplosionNbt) } } } } } },
    };
  }
  // star: exactly 1 powder + 1+ dyes + modifiers only
  if (powder !== 1 || !dyes.length) return null;
  const shape = [377, 371, 397, 288].map((id) => count(id).length);
  if (shape.some((c) => c > 1) || shape.reduce((a, b) => a + b, 0) > 1) return null;
  if (count(264).length > 1 || count(348).length > 1) return null;
  if (powder + dyes.length + shape.reduce((a, b) => a + b, 0) + count(264).length + count(348).length !== cells.length) return null;
  const shapeId = [377, 371, 397, 288].find((id) => count(id).length === 1);
  const Type = !shapeId ? 0 : shapeId === 377 ? 1 : shapeId === 371 ? 2 : shapeId === 397 ? 3 : 4;
  return {
    id: 401, count: 1, damage: 0,
    nbt: { t: 10, v: { Explosion: fwExplosionNbt({ Type, Trail: count(264).length === 1, Flicker: count(348).length === 1, Colors: dyes.map((d) => DYE_COLORS[(d.damage | 0) & 15]) }) } },
  };
}

function fwExplosionOf(item) {
  try {
    const ex = item && item.nbt && item.nbt.v && item.nbt.v.Explosion;
    if (!ex) return null;
    const s = (c) => (c && (c.t === 11 || c.t === 9) && Array.isArray(c.v) ? [...c.v] : (c && c.t === 9 ? (c.v.items || []).map((x) => x.v | 0) : []));
    return {
      Type: ex.v.Type ? ex.v.Type.v | 0 : 0,
      Trail: !!(ex.v.Trail && ex.v.Trail.v),
      Flicker: !!(ex.v.Flicker && ex.v.Flicker.v),
      Colors: s(ex.v.Colors),
      FadeColors: s(ex.v.FadeColors),
    };
  } catch { return null; }
}

// banner base color rides the item damage (dye index: 0 black .. 15 white)
export function bannerBaseOf(item) { return (item.damage | 0) & 15; }

// patterns carried by a banner item (typed BlockEntityTag root or nothing)
export function bannerPatternsOf(item) {
  try {
    const bet = item && item.nbt && item.nbt.v && item.nbt.v.BlockEntityTag;
    const pats = bet && bet.v && bet.v.Patterns && bet.v.Patterns.v;
    if (!pats || !Array.isArray(pats.items)) return [];
    return pats.items.map((p) => ({ Color: (p.Color.v | 0) & 15, Pattern: String(p.Pattern.v) }));
  } catch { return []; }
}

export function bannerNbt(base, patterns) {
  return {
    t: 10, v: {
      BlockEntityTag: {
        t: 10, v: {
          Base: { t: 4, v: base & 15 },
          Patterns: {
            t: 9, v: {
              et: 10, items: (patterns || []).map((p) => ({
                Color: { t: 4, v: (p.Color | 0) & 15 },
                Pattern: { t: 8, v: String(p.Pattern) },
              })),
            },
          },
        },
      },
    },
  };
}

export function bannerItem(base, patterns) {
  return { id: 425, count: 1, damage: (base | 0) & 15, nbt: bannerNbt(base, patterns) };
}

// shulker contents ride the item as BlockEntityTag.Items (27 slots, vanilla
// layout: Slot byte, numeric id, Count byte, Damage short, tag compound).
// The tree is engine-internal (numeric ids) and round-trips drop->pickup->
// place through held.nbt; nested item nbt is preserved by reference.
export function shulkerSlotsOf(item) {
  try {
    const bet = item && item.nbt && item.nbt.v && item.nbt.v.BlockEntityTag;
    const list = bet && bet.v && bet.v.Items && bet.v.Items.v && bet.v.Items.v.items;
    if (!list || !Array.isArray(list)) return [];
    const slots = new Array(27).fill(null);
    for (const e of list) {
      const s = (e.Slot && e.Slot.v | 0) || 0;
      if (s < 0 || s > 26) continue;
      slots[s] = { id: (e.id && e.id.v | 0) || 0, count: (e.Count && e.Count.v | 0) || 1, damage: (e.Damage && e.Damage.v | 0) || 0, nbt: e.tag || null };
    }
    return slots;
  } catch { return []; }
}

export function shulkerItem(color, slots) {
  const items = [];
  (slots || []).forEach((s, i) => {
    if (!s || !(s.id | 0)) return;
    const e = { Slot: { t: 1, v: i }, id: { t: 4, v: s.id | 0 }, Count: { t: 1, v: s.count || 1 }, Damage: { t: 2, v: s.damage | 0 } };
    if (s.nbt) e.tag = s.nbt;
    items.push(e);
  });
  return {
    id: 2319, count: 1, damage: (color | 0) & 15,
    nbt: { t: 10, v: { BlockEntityTag: { t: 10, v: { Items: { t: 9, v: { et: 10, items } } } } } },
  };
}

// vanilla RecipesBanners logic (shared by client preview and server take)
function bannerCraft(grid, n) {
  const cells = [];
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const it = grid[y * n + x];
    if (it) cells.push({ x, y, it });
  }
  if (!cells.length) return null;
  const banners = cells.filter((c) => c.it.id === 425);
  const at = (x, y) => (x < 0 || y < 0 || x >= n || y >= n) ? null : grid[y * n + x];
  // base: 6 same-color wool rows + stick bottom-center (fixed 3x3 layout)
  if (cells.length === 7 && n === 3) {
    const stick = at(1, 2);
    if (stick && stick.id === 280) {
      let wool = -1, ok = true;
      for (let y = 0; y < 2 && ok; y++) for (let x = 0; x < 3 && ok; x++) {
        const it = at(x, y);
        if (!it || it.id !== 35) { ok = false; break; }
        const d = it.damage | 0;
        if (wool < 0) wool = d; else if (d !== wool) ok = false;
      }
      if (ok && at(0, 2) === null && at(2, 2) === null) return bannerItem(15 - (wool & 15), []);
    }
  }
  if (!banners.length || banners.length > 2) return null;
  const first = banners[0].it;
  const base = bannerBaseOf(first);
  const pats = bannerPatternsOf(first);
  if (pats.length > 6) return null;
  // duplicate: patterned + blank same-base banner -> one copy (consumes both)
  if (banners.length === 2) {
    if (cells.length !== 2) return null;
    const other = banners[1].it;
    if (bannerBaseOf(other) !== base) return null;
    const opats = bannerPatternsOf(other);
    if (pats.length === 0 && opats.length >= 1 && opats.length <= 6) return bannerItem(base, opats);
    if (opats.length === 0 && pats.length >= 1 && pats.length <= 6) return bannerItem(base, pats);
    return null;
  }
  if (cells.length < 2 || pats.length >= 6) return null;
  const rest = cells.filter((c) => c.it.id !== 425);
  // shapeless specials: 1 special item + optional 1 dye (no-dye -> black)
  const dyes = rest.filter((c) => c.it.id === 351);
  const weird = rest.filter((c) => c.it.id !== 351);
  if (weird.length === 1) {
    if (dyes.length > 1 || cells.length > 3) return null;
    const c = weird[0];
    const hit = BANNER_SPECIALS.find(([id, dmg]) => c.it.id === id && (dmg < 0 || (c.it.damage | 0) === dmg));
    if (!hit) return null;
    const color = dyes.length ? ((dyes[0].it.damage | 0) & 15) : 0;
    return bannerItem(base, [...pats, { Color: color, Pattern: hit[2] }]);
  }
  if (weird.length > 1) return null;
  // shaped dye patterns: all-dye, all same damage, template match
  if (!dyes.length || dyes.length !== rest.length) return null;
  const dmg = (rest[0].it.damage | 0) & 15;
  if (rest.some((c) => ((c.it.damage | 0) & 15) !== dmg)) return null;
  for (const [code, rows] of BANNER_TEMPLATES) {
    let ok = true;
    for (let y = 0; y < 3 && ok; y++) for (let x = 0; x < 3 && ok; x++) {
      const it = at(x, y);
      const dye = !!(it && it.id === 351);
      if (rows[y][x] === '#') { if (!dye) ok = false; }
      else if (dye) ok = false;
    }
    if (ok) return bannerItem(base, [...pats, { Color: dmg, Pattern: code }]);
  }
  return null;
}

function norm(ing) {
  if (ing === null || ing === undefined) return null;
  if (typeof ing === 'number') return { id: ing, meta: -1 };
  return { id: ing.id, meta: ing.metadata === undefined ? -1 : ing.metadata };
}

export function initRecipes(json) {
  recipesByResult = json;
  allShaped = [];
  allShapeless = [];
  for (const list of Object.values(json)) {
    for (const r of list) {
      // banner outputs are computed by bannerCraft above (damage + NBT);
      // generic matching would mint metadata-0 results and also match
      // 425-as-ingredient templates with the wrong semantics — skip all.
      // Firework stars/rockets (401/402) likewise computed by fwCraft.
      if (r.result.id === 425 || r.result.id === 401 || r.result.id === 402) continue;
      const result = { id: r.result.id, count: r.result.count, damage: r.result.metadata || 0 };
      if (r.inShape) {
        const shape = r.inShape.map((row) => row.map(norm));
        const h = shape.length, w = Math.max(...shape.map((row) => row.length));
        for (const row of shape) while (row.length < w) row.push(null);
        allShaped.push({ shape, w, h, result });
      } else if (r.ingredients) {
        allShapeless.push({ ingredients: r.ingredients.map(norm), result });
      }
    }
  }
  // Mod recipes come first: same arrays, same matching, but an explicit mod
  // recipe wins over a vanilla one for the same grid (a generated "4 stone ->
  // gold ingot" must not lose to vanilla stone bricks).
  allShaped = modShaped.concat(allShaped);
  allShapeless = modShapeless.concat(allShapeless);
}

// Add a shaped mod recipe: { result:{id,count,damage}, shape:['XXX','X X','XXX'],
// keys:{X:{id,meta}} }. Missing shape characters become null cells, exactly as
// initRecipes builds them, so craftResult needs no change.
export function addShapedRecipe(opts = {}) {
  const res = opts.result;
  if (!res || typeof res.id !== 'number' || !Number.isFinite(res.id)) throw new Error('addShapedRecipe needs result.id');
  if (!Array.isArray(opts.shape) || !opts.shape.length) throw new Error('addShapedRecipe needs shape rows');
  const rows = opts.shape.map((r) => String(r));
  const w = rows[0].length;
  if (!w || rows.some((r) => r.length !== w)) throw new Error('addShapedRecipe rows must all be the same length');
  if (w > 3 || rows.length > 3) throw new Error('addShapedRecipe fits a 3x3 grid at most');
  const keys = opts.keys || {};
  const ingOf = (k) => {
    if (Array.isArray(k.ids)) {
      const ids = k.ids.map((n) => n | 0).filter((n) => Number.isFinite(n) && n > 0);
      if (!ids.length) throw new Error('addShapedRecipe: empty tag id list');
      return { ids };
    }
    if (typeof k.id !== 'number') throw new Error('addShapedRecipe: no numeric key id');
    return { id: k.id | 0, meta: Number.isFinite(k.meta) ? k.meta | 0 : -1 };
  };
  const shape = rows.map((row) => row.split('').map((ch) => {
    if (ch === ' ') return null;
    const k = keys[ch];
    if (!k) throw new Error('addShapedRecipe: no key for "' + ch + '"');
    return ingOf(k);
  }));
  const result = { id: res.id | 0, count: Number.isFinite(res.count) ? Math.max(1, res.count | 0) : 1, damage: Number.isFinite(res.damage) ? res.damage | 0 : 0 };
  const entry = { shape, w, h: shape.length, result };
  modShaped.push(entry);
  allShaped.unshift(entry); // mod recipes match before vanilla ones
  return entry;
}

// Add a shapeless mod recipe: { result:{id,count,damage}, ingredients:[{id,meta}] }.
export function addShapelessRecipe(opts = {}) {
  const res = opts.result;
  if (!res || typeof res.id !== 'number' || !Number.isFinite(res.id)) throw new Error('addShapelessRecipe needs result.id');
  if (!Array.isArray(opts.ingredients) || !opts.ingredients.length) throw new Error('addShapelessRecipe needs ingredients');
  if (opts.ingredients.length > 9) throw new Error('addShapelessRecipe fits 9 ingredients at most');
  const ingredients = opts.ingredients.map((i) => {
    if (!i || typeof i !== 'object') throw new Error('addShapelessRecipe: each ingredient needs an object');
    if (Array.isArray(i.ids)) {
      const ids = i.ids.map((n) => n | 0).filter((n) => Number.isFinite(n) && n > 0);
      if (!ids.length) throw new Error('addShapelessRecipe: empty tag id list');
      return { ids };
    }
    if (typeof i.id !== 'number') throw new Error('addShapelessRecipe: each ingredient needs a numeric id');
    return { id: i.id | 0, meta: Number.isFinite(i.meta) ? i.meta | 0 : -1 };
  });
  const result = { id: res.id | 0, count: Number.isFinite(res.count) ? Math.max(1, res.count | 0) : 1, damage: Number.isFinite(res.damage) ? res.damage | 0 : 0 };
  const entry = { ingredients, result };
  modShapeless.push(entry);
  allShapeless.unshift(entry); // mod recipes match before vanilla ones
  return entry;
}

// Test hook: how many recipes the table holds right now.
export function modRecipeCount() { return modShaped.length + modShapeless.length; }

const matchIng = (ing, item) => {
  if (!ing) return !item;
  if (!item) return false;
  // A tag ingredient (converted from a jar's data tag) matches any listed id.
  if (Array.isArray(ing.ids)) return ing.ids.includes(item.id);
  return item.id === ing.id && (ing.meta === -1 || ing.meta === 32767 || ing.meta === item.damage);
};

// grid: array of items (row-major), size n x n
export function craftResult(grid, n, items) {
  // Bounding box of non-empty cells
  let minX = n, minY = n, maxX = -1, maxY = -1, count = 0;
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    if (grid[y * n + x]) { count++; minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y); }
  }
  if (!count) return null;
  const w = maxX - minX + 1, h = maxY - minY + 1;
  const at = (x, y) => grid[(y + minY) * n + (x + minX)];

  // Repair: two identical damageable items
    if (count === 2 && items) {
      const list = grid.filter(Boolean);
      const a = list[0], b = list[1];
      const maxD = items.maxDurability(a.id);
      if (a.id === b.id && a.count === 1 && b.count === 1 && maxD > 0) {
        const da = maxD - a.damage, db = maxD - b.damage;
        const total = da + db + Math.floor(maxD * 5 / 100);
        let dmg = maxD - total;
        if (dmg < 0) dmg = 0;
        return { id: a.id, count: 1, damage: dmg, nbt: null };
      }
    }
  // Vanilla 1.8 maps: 1 filled map + N empty maps = N+1 filled copies of
  // the SAME map id; 8 paper + 1 filled = zoom-out (preview keeps the
  // source id — the server mints the new scaled map on take). Must precede
  // generic matching: recipes.json only carries metadata 0, which would
  // reset the id. Shared by client preview and server take (both call
  // craftResult), so the two can never disagree.
  const cells = grid.filter(Boolean);
  const srcMaps = cells.filter((it) => it.id === 358);
  if (srcMaps.length === 1 && cells.length >= 2 && cells.every((it) => it.id === 358 || it.id === 395 || it.id === 339)) {
    const empties = cells.filter((it) => it.id === 395).length;
    const papers = cells.filter((it) => it.id === 339).length;
    if (empties >= 1 && papers === 0 && empties + 1 === cells.length) return { id: 358, count: empties + 1, damage: srcMaps[0].damage, nbt: null };
    if (papers === 8 && empties === 0 && cells.length === 9 && grid[4] && grid[4].id === 358) return { id: 358, count: 1, damage: srcMaps[0].damage, nbt: null };
  }

  // Banners (vanilla RecipesBanners): base / duplicate / pattern-add all
  // carry damage + NBT the data tables can't express — intercept before the
  // generic loops (which skip result 425, see initRecipes).
  const bannerOut = bannerCraft(grid, n);
  if (bannerOut) return bannerOut;

  // Fireworks (vanilla RecipesFireworks + ItemFireworkCharge): star / fade /
  // rocket all mint NBT the data tables can't express — same shape.
  const fwOut = fwCraft(grid, n);
  if (fwOut) return fwOut;

  for (const r of allShaped) {
    if (r.w !== w || r.h !== h) continue;
    for (const mirror of [false, true]) {
      let ok = true;
      for (let y = 0; y < h && ok; y++) {
        for (let x = 0; x < w && ok; x++) {
          const ing = r.shape[y][mirror ? w - 1 - x : x];
          if (!matchIng(ing, at(x, y))) ok = false;
        }
      }
      if (ok) return { id: r.result.id, count: r.result.count, damage: r.result.damage, nbt: null };
    }
  }
  const present = grid.filter(Boolean);
  for (const r of allShapeless) {
    if (r.ingredients.length !== present.length) continue;
    const used = new Array(present.length).fill(false);
    let ok = true;
    for (const ing of r.ingredients) {
      let found = false;
      for (let i = 0; i < present.length; i++) {
        if (!used[i] && matchIng(ing, present[i])) { used[i] = true; found = true; break; }
      }
      if (!found) { ok = false; break; }
    }
    if (ok) return { id: r.result.id, count: r.result.count, damage: r.result.damage, nbt: null };
  }
  return null;
}

// Items left in the grid after crafting (buckets etc.)
export function containerItem(item) {
  if (!item) return null;
  if (item.id === 326 || item.id === 327 || item.id === 335) return { id: 325, count: 1, damage: 0, nbt: null };
  if (item.id === 373 && false) return { id: 374, count: 1, damage: 0, nbt: null };
  return null;
}
