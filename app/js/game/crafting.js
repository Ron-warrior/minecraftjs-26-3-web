// Client-side crafting result computation (vanilla 1.8 computes this on the client too).
import {
  POT_RECIPE_SIZE, POT_RECIPE_SLOTS, POT_SIDE_NAMES,
  potDecoratedItemNbt263, potLegacyItemName263,
} from '../lib/potDecorations263.js';

let recipesByResult = null;
let allShaped = [];
let allShapeless = [];
// 26.3 special crafting recipes (bundle dye/transmute, shield, repair, etc.)
// parsed from recipes263.json and matched before the generic shaped/shapeless
// table. Each entry keeps its original type and resolved live item ids.
let special263 = [];
let source263 = null;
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
      id: 401, count: 3, damage: 0,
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
  if (Array.isArray(ing)) {
    const ids = ing.map((v) => (typeof v === 'number' ? v : (v && (v.id ?? v.item))) | 0).filter((n) => Number.isFinite(n));
    return ids.length ? { ids: [...new Set(ids)] } : null;
  }
  if (typeof ing === 'string') return null;
  // Tag ingredient with pre-resolved live ids (recipes263.json).
  if (Array.isArray(ing.ids)) {
    const ids = ing.ids.map((n) => n | 0).filter((n) => Number.isFinite(n));
    if (ing.meta !== undefined || ing.metadata !== undefined) {
      const meta = ing.meta !== undefined ? ing.meta : ing.metadata;
      return { ids: [...new Set(ids)], meta: meta === undefined ? -1 : meta | 0 };
    }
    return { ids: [...new Set(ids)] };
  }
  if (Array.isArray(ing.items)) return { ids: [...new Set(ing.items.map(norm).filter(Boolean).map((x) => x.id))] };
  if (ing.item !== undefined && ing.id === undefined) return norm(ing.item);
  const meta = ing.metadata !== undefined ? ing.metadata : (ing.damage !== undefined ? ing.damage : (ing.meta !== undefined ? ing.meta : -1));
  const id = ing.id !== undefined ? ing.id : ing.item;
  if (typeof id !== 'number' || !Number.isFinite(id)) return null;
  return { id: id | 0, meta: meta === undefined ? -1 : meta | 0 };
}

function normResult(r) {
  if (!r) return null;
  const id = typeof r === 'number' ? r : (r.id !== undefined ? r.id : r.item);
  if (typeof id !== 'number' || !Number.isFinite(id)) return null;
  const meta = r.metadata !== undefined ? r.metadata : (r.damage !== undefined ? r.damage : (r.meta !== undefined ? r.meta : 0));
  return { id: id | 0, count: Math.max(1, (r.count | 0) || 1), damage: meta | 0 };
}

function shapedFromPattern(pattern, key) {
  if (!Array.isArray(pattern) || !pattern.length || !key) return null;
  // Vanilla patterns may carry empty padding rows/columns (" # ", " I ").
  // Trim to the bounding box of the non-empty cells before matching.
  let rows = pattern.map((r) => String(r));
  const filled = (row) => /[^ .]/.test(row);
  while (rows.length && !filled(rows[0])) rows = rows.slice(1);
  while (rows.length && !filled(rows[rows.length - 1])) rows = rows.slice(0, -1);
  if (!rows.length) return null;
  let minX = Infinity, maxX = -1;
  for (const row of rows) for (let x = 0; x < row.length; x++) {
    if (row[x] !== ' ' && row[x] !== '.') { if (x < minX) minX = x; if (x > maxX) maxX = x; }
  }
  if (maxX < minX) return null;
  rows = rows.map((r) => r.slice(minX, maxX + 1));
  const w = maxX - minX + 1;
  if (!w || w > 3 || rows.length > 3) return null;
  const shape = rows.map((row) => {
    const out = new Array(w).fill(null);
    for (let x = 0; x < w; x++) {
      const ch = row[x];
      if (ch === undefined || ch === ' ' || ch === '.') continue;
      const k = key[ch];
      out[x] = k === undefined ? null : norm(k);
    }
    return out;
  });
  return { shape, w, h: rows.length };
}

function shapedFromCompact(entry) {
  if (Array.isArray(entry.inShape)) {
    const shape = entry.inShape.map((row) => (Array.isArray(row) ? row.map(norm) : []));
    if (!shape.length) return null;
    const w = Math.max(...shape.map((row) => row.length));
    if (!w) return null;
    for (const row of shape) while (row.length < w) row.push(null);
    return { shape, w, h: shape.length };
  }
  if (Array.isArray(entry.pattern) && (entry.key || entry.keys)) return shapedFromPattern(entry.pattern, entry.key || entry.keys);
  if (Array.isArray(entry.shape) && (entry.key || entry.keys)) {
    // Mod-style keys can be objects ({id,meta}) or numeric ids.
    const keys = entry.key || entry.keys;
    const rows = entry.shape.map((r) => String(r));
    const w = Math.max(...rows.map((r) => r.length));
    const shape = rows.map((row) => {
      const out = new Array(w).fill(null);
      for (let x = 0; x < row.length; x++) {
        const ch = row[x];
        if (ch === ' ' || ch === '.') continue;
        const k = keys[ch];
        out[x] = k === undefined ? null : (typeof k === 'number' ? { id: k, meta: -1 } : norm(k));
      }
      return out;
    });
    return { shape, w, h: rows.length };
  }
  return null;
}

function addCraftEntry(entry, fallbackType) {
  if (!entry || typeof entry !== 'object') return;
  const type = entry.type || fallbackType || '';
  const isSpecial = /crafting_special|crafting_transmute|crafting_decorated_pot|crafting_dye|crafting_imbue/.test(type);
  const result = normResult(entry.result);
  // Banner/firework NBT recipes computed by bannerCraft/fwCraft in the 1.8
  // table stay out of generic matching. 26.3 special entries carry their own
  // resolved result and are matched by craftSpecial263.
  if (!isSpecial && result && (result.id === 425 || result.id === 401 || result.id === 402)) return;
  if (isSpecial || (!entry.inShape && !entry.pattern && !entry.shape && !entry.ingredients && entry.type)) {
    special263.push({ ...entry, type: type || 'minecraft:crafting_special' });
    return;
  }
  const shaped = shapedFromCompact(entry);
  if (shaped && result) {
    allShaped.push({ ...shaped, result });
    return;
  }
  if (Array.isArray(entry.ingredients) && result) {
    allShapeless.push({ ingredients: entry.ingredients.map(norm), result });
  }
}

function collectRecipeEntries(json) {
  const out = [];
  if (!json) return out;
  if (Array.isArray(json)) {
    for (const e of json) out.push({ entry: e, type: null });
    return out;
  }
  if (Array.isArray(json.recipes)) {
    for (const e of json.recipes) out.push({ entry: e, type: null });
    return out;
  }
  if (Array.isArray(json.crafting)) {
    for (const e of json.crafting) out.push({ entry: e, type: null });
    return out;
  }
  if (json.special && typeof json.special === 'object') {
    const vals = Array.isArray(json.special) ? json.special : Object.values(json.special).flat();
    for (const e of vals) if (e && typeof e === 'object') out.push({ entry: e, type: null });
  }
  // Legacy 1.8 shape: result id -> [recipes]. Some 26.3 builders keep this
  // shape too, with optional `type` on each entry.
  for (const [key, list] of Object.entries(json)) {
    if (['recipes', 'crafting', 'special', 'version', 'source', 'counts', 'meta'].includes(key)) continue;
    if (!Array.isArray(list)) continue;
    for (const r of list) {
      if (r && typeof r === 'object' && !r.type && r.inShape && r.result) out.push({ entry: r, type: 'minecraft:crafting_shaped' });
      else if (r && typeof r === 'object' && (!r.type || /crafting_shaped|shaped/.test(r.type))) out.push({ entry: r, type: r.type || 'minecraft:crafting_shaped' });
      else if (r && typeof r === 'object' && /crafting_shapeless|shapeless/.test(r.type || '')) out.push({ entry: r, type: r.type });
      else if (r && typeof r === 'object') out.push({ entry: r, type: r.type || null });
    }
  }
  return out;
}

export function initRecipes(json) {
  recipesByResult = json;
  source263 = null;
  allShaped = [];
  allShapeless = [];
  special263 = [];
  for (const { entry, type } of collectRecipeEntries(json)) {
    if (!entry || typeof entry !== 'object') continue;
    // Present in recipes263.json as a top-level list plus counts/metadata:
    // mark 26.3 sources for recipeCount263().
    const t = entry.type || type;
    addCraftEntry(entry, t);
  }
  if (json && json.special && typeof json.special === 'object' && (Array.isArray(json.recipes) || Array.isArray(json.crafting))) {
    const vals = Array.isArray(json.special) ? json.special : Object.values(json.special).flat();
    for (const e of vals) if (e && typeof e === 'object') addCraftEntry(e, e.type);
  }
  if (json && (Array.isArray(json.recipes) || Array.isArray(json.crafting) || json.version === '26.3')) source263 = json;
  // Mod recipes come first: same arrays, same matching, but an explicit mod
  // recipe wins over a vanilla one for the same grid (a generated "4 stone ->
  // gold ingot" must not lose to vanilla stone bricks).
  allShaped = modShaped.concat(allShaped);
  allShapeless = modShapeless.concat(allShapeless);
}

// Load the 26.3 recipe table on top of the existing 1.8 table. Accepts a
// recipes263.json object produced by tools/build-recipes263.mjs. Both tables
// remain active so old 1.8 recipes and new 26.3 recipes keep working.
export function initRecipes263(json) {
  if (!json) return api;
  const base = (json && json.base) || null;
  if (base) initRecipes(base);
  else { special263 = []; }
  source263 = json;
  const entries = [];
  if (Array.isArray(json.recipes)) entries.push(...json.recipes);
  if (Array.isArray(json.crafting)) entries.push(...json.crafting);
  if (json.special && typeof json.special === 'object') {
    const vals = Array.isArray(json.special) ? json.special : Object.values(json.special).flat();
    for (const e of vals) if (e && typeof e === 'object') entries.push(e);
  }
  if (!entries.length && json.categories && typeof json.categories === 'object') {
    for (const [k, list] of Object.entries(json.categories)) {
      if (!Array.isArray(list)) continue;
      for (const e of list) if (e && typeof e === 'object') entries.push({ ...e, category: e.category || k });
    }
  }
  if (!entries.length && Array.isArray(json)) entries.push(...json);
  // 26.3 recipes take priority over the older 1.8 table for the same grid
  // (e.g. 2x2 red sandstone cuts to 26.3 cut_red_sandstone, not the legacy
  // smooth sandstone meta variant); mod recipes still come first.
  const legacyShaped = allShaped.slice(modShaped.length);
  const legacyShapeless = allShapeless.slice(modShapeless.length);
  allShaped = [];
  allShapeless = [];
  for (const e of entries) addCraftEntry(e, e.type);
  allShaped = modShaped.concat(allShaped, legacyShaped);
  allShapeless = modShapeless.concat(allShapeless, legacyShapeless);
  return api;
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

// 26.3 recipe inventory for tests and audit tools.
export function recipeCount263() { return allShaped.length + allShapeless.length + special263.length; }
export function specialRecipeCount263() { return special263.length; }
export function recipeStats263() {
  return { shaped: allShaped.length, shapeless: allShapeless.length, special: special263.length, total: recipeCount263(), loaded263: !!source263 };
}
export function recipeTypes263() {
  const out = {};
  for (const r of special263) { const t = r.type || 'special'; out[t] = (out[t] || 0) + 1; }
  return out;
}

const matchIng = (ing, item) => {
  if (!ing) return !item;
  if (!item) return false;
  // A tag ingredient (converted from a jar's data tag) matches any listed id.
  if (Array.isArray(ing.ids)) return ing.ids.includes(item.id) && (ing.meta === undefined || ing.meta === -1 || ing.meta === 32767 || (item.damage | 0) === ing.meta);
  return item.id === ing.id && (ing.meta === -1 || ing.meta === 32767 || ing.meta === undefined || (item.damage | 0) === ing.meta);
};

// ---- 26.3 special crafting recipes -----------------------------------------
// The jar describes these with ingredient names instead of a 3x3 pattern.
// recipes263.json resolves those names to live ids; the helpers below match
// the grids and return the correct live result stack.
const SPECIAL_FIREWORK = new Set(['minecraft:crafting_special_firework_rocket', 'minecraft:crafting_special_firework_star', 'minecraft:crafting_special_firework_star_fade', 'crafting_special_firework_rocket', 'crafting_special_firework_star', 'crafting_special_firework_star_fade']);
const SPECIAL_BANNER = new Set(['minecraft:crafting_special_bannerduplicate', 'crafting_special_bannerduplicate']);
const SPECIAL_SHIELD = new Set(['minecraft:crafting_special_shielddecoration', 'crafting_special_shielddecoration']);
const SPECIAL_REPAIR = new Set(['minecraft:crafting_special_repairitem', 'crafting_special_repairitem']);
const SPECIAL_MAP = new Set(['minecraft:crafting_special_mapextending', 'crafting_special_mapextending']);
const SPECIAL_BOOK = new Set(['minecraft:crafting_special_bookcloning', 'crafting_special_bookcloning']);
const SPECIAL_POT = new Set(['minecraft:crafting_decorated_pot', 'crafting_decorated_pot']);
const SPECIAL_TRANSMUTE = new Set(['minecraft:crafting_transmute', 'crafting_transmute']);
const SPECIAL_DYE = new Set(['minecraft:crafting_dye', 'crafting_dye']);
const SPECIAL_IMBUE = new Set(['minecraft:crafting_imbue', 'crafting_imbue']);

function specIng(entry, ...names) {
  for (const n of names) {
    if (entry && entry[n] !== undefined) return norm(entry[n]);
  }
  return null;
}
function specResult(entry) { return normResult(entry && entry.result); }
function specCountMatches(ing, present) {
  if (!ing) return 0;
  return present.filter((it) => matchIng(ing, it)).length;
}
function allMatch(ing, present) {
  if (!ing) return false;
  return present.length > 0 && present.every((it) => matchIng(ing, it));
}
function copyNbt(nbt) { return nbt ? JSON.parse(JSON.stringify(nbt)) : null; }

function craftSpecial263(grid, n, items) {
  if (!special263.length) return null;
  const present = grid.filter(Boolean);
  if (!present.length) return null;
  for (const e of special263) {
    const type = e.type || '';
    const res = specResult(e);
    // Banner duplicate: two banners of the same base moving patterns onto a blank one.
    if (SPECIAL_BANNER.has(type)) {
      if (present.length !== 2 || present[0].id !== present[1].id) continue;
      const ing = specIng(e, 'banner');
      if (ing && !matchIng(ing, present[0])) continue;
      const a = present[0], b = present[1];
      const ap = bannerPatternsOf(a), bp = bannerPatternsOf(b);
      if (ap.length === 0 && bp.length >= 1) return { ...(res || { id: b.id, count: 1, damage: b.damage }), count: res ? res.count : 1, damage: b.damage | 0, nbt: copyNbt(b.nbt) };
      if (bp.length === 0 && ap.length >= 1) return { ...(res || { id: a.id, count: 1, damage: a.damage }), count: res ? res.count : 1, damage: a.damage | 0, nbt: copyNbt(a.nbt) };
      continue;
    }
    // Shield decoration: shield + banner copies the banner BlockEntityTag.
    if (SPECIAL_SHIELD.has(type)) {
      if (present.length !== 2 || !res) continue;
      const target = specIng(e, 'target');
      const banner = specIng(e, 'banner');
      const t = present.find((it) => target && matchIng(target, it));
      const b = present.find((it) => it !== t && banner && matchIng(banner, it));
      if (t && b) {
        const tag = b.nbt && b.nbt.v && b.nbt.v.BlockEntityTag ? copyNbt(b.nbt) : null;
        return { id: res.id, count: 1, damage: 0, nbt: tag };
      }
      continue;
    }
    // Firework rocket/star/fade: resolve the named parts. The legacy 1.8 fwCraft
    // handles old ids before this path; this covers the 26.3 live item ids.
    if (SPECIAL_FIREWORK.has(type)) {
      const shell = specIng(e, 'shell', 'paper');
      const fuel = specIng(e, 'fuel', 'gunpowder');
      const star = specIng(e, 'star');
      if (type.endsWith('firework_star_fade')) {
        const target = specIng(e, 'target');
        const dye = specIng(e, 'dye');
        const tgt = present.find((it) => target && matchIng(target, it));
        const dyes = present.filter((it) => it !== tgt && dye && matchIng(dye, it));
        if (tgt && dyes.length >= 1 && present.length === dyes.length + 1 && res) {
          return { id: res.id, count: 1, damage: 0, nbt: copyNbt(tgt.nbt) };
        }
        continue;
      }
      if (type.endsWith('firework_star')) {
        const dye = specIng(e, 'dye');
        const trail = specIng(e, 'trail');
        const twinkle = specIng(e, 'twinkle');
        const shapes = e.shapes && typeof e.shapes === 'object' ? Object.values(e.shapes).map(norm).filter(Boolean) : [];
        if (!fuel || !dye || !res) continue;
        const used = new Array(present.length).fill(false);
        const takeOne = (ing) => {
          const i = present.findIndex((it, idx) => !used[idx] && ing && matchIng(ing, it));
          if (i < 0) return false;
          used[i] = true; return true;
        };
        if (!takeOne(fuel)) continue;
        let dyes = 0;
        for (let i = 0; i < present.length; i++) if (!used[i] && matchIng(dye, present[i])) { used[i] = true; dyes++; }
        if (!dyes) continue;
        let shapeCount = 0;
        for (const shape of shapes) {
          const idx = present.findIndex((it, i) => !used[i] && matchIng(shape, it));
          if (idx >= 0 && shapeCount === 0) { used[idx] = true; shapeCount++; }
        }
        if (trail) { const idx = present.findIndex((it, i) => !used[i] && matchIng(trail, it)); if (idx >= 0) used[idx] = true; }
        if (twinkle) { const idx = present.findIndex((it, i) => !used[i] && matchIng(twinkle, it)); if (idx >= 0) used[idx] = true; }
        if (used.every(Boolean)) return { id: res.id, count: 1, damage: 0, nbt: null };
        continue;
      }
      if (shell && fuel && res) {
        const shells = present.filter((it) => matchIng(shell, it)).length;
        const fuels = present.filter((it) => matchIng(fuel, it)).length;
        const stars = present.filter((it) => !matchIng(shell, it) && !matchIng(fuel, it) && (star ? matchIng(star, it) : it.nbt && it.nbt.v && it.nbt.v.Explosion)).length;
        if (shells === 1 && fuels >= 1 && fuels <= 3 && shells + fuels + stars === present.length) {
          return { id: res.id, count: res.count || 1, damage: 0, nbt: null };
        }
      }
      continue;
    }
    if (SPECIAL_REPAIR.has(type)) {
      if (present.length !== 2 || present[0].id !== present[1].id || !items) continue;
      const maxD = items.maxDurability ? items.maxDurability(present[0].id) : 0;
      if (maxD <= 0) continue;
      const total = (maxD - (present[0].damage | 0)) + (maxD - (present[1].damage | 0)) + Math.floor(maxD * 5 / 100);
      return { id: present[0].id, count: 1, damage: Math.max(0, maxD - total), nbt: null };
    }
    if (SPECIAL_MAP.has(type)) {
      // The jar recipe has an empty result: the copied map keeps the source
      // item id and component data.
      const map = specIng(e, 'map');
      const mat = specIng(e, 'material');
      const maps = present.filter((it) => map && matchIng(map, it));
      const mats = present.filter((it) => mat && matchIng(mat, it));
      if (maps.length === 1 && mats.length === 8 && maps.length + mats.length === 9) {
        return { id: maps[0].id, count: 1, damage: maps[0].damage | 0, nbt: copyNbt(maps[0].nbt) };
      }
      continue;
    }
    if (SPECIAL_BOOK.has(type)) {
      if (!res) continue;
      const source = specIng(e, 'source');
      const material = specIng(e, 'material');
      const src = present.find((it) => source && matchIng(source, it));
      const mats = present.filter((it) => material && matchIng(material, it));
      if (src && mats.length >= 1 && mats.length <= 8 && present.length === mats.length + 1) {
        // Vanilla RecipeBookCloning: one copy per material plus the original.
        return { id: res.id, count: mats.length + 1, damage: 0, nbt: copyNbt(src.nbt) };
      }
      continue;
    }
    if (SPECIAL_POT.has(type)) {
      if (!res) continue;
      // Real 26.3 DecoratedPotRecipe (matches/assemble): a 3x3 grid with the
      // four ingredients in a cross: back = (1,0), left = (0,1), right =
      // (2,1), front = (1,2). The 2x2 inventory grid cannot make a pot; the
      // 2x2 brick square stays the shaped bricks block recipe.
      if (n !== POT_RECIPE_SIZE || grid.length !== POT_RECIPE_SIZE * POT_RECIPE_SIZE) continue;
      const used = new Set(Object.values(POT_RECIPE_SLOTS));
      let ok = true;
      for (let i = 0; i < grid.length; i++) {
        if (used.has(i) ? !grid[i] : !!grid[i]) { ok = false; break; }
      }
      if (!ok) continue;
      const decorations = {};
      for (const side of POT_SIDE_NAMES) {
        const ing = specIng(e, side);
        const it = grid[POT_RECIPE_SLOTS[side]];
        if (!ing || !it || !matchIng(ing, it)) { ok = false; break; }
        let nm = potLegacyItemName263(it.id, items);
        if (!nm && it.name263) nm = String(it.name263).replace(/^minecraft:/, '');
        if (!nm && typeof it.name === 'string') nm = it.name.replace(/^minecraft:/, '');
        if (!nm) { ok = false; break; }
        decorations[side] = 'minecraft:' + nm;
      }
      if (!ok) continue;
      // PotDecorations component as BlockEntityTag.PotDecorations (same
      // payload shape as the dropped pot and banner/shulker items).
      return { id: res.id, count: 1, damage: 0, nbt: potDecoratedItemNbt263(decorations) };
    }
    if (SPECIAL_TRANSMUTE.has(type)) {
      const input = specIng(e, 'input');
      const material = specIng(e, 'material');
      const inp = present.find((it) => input && matchIng(input, it));
      const mats = present.filter((it) => it !== inp && material && matchIng(material, it));
      if (e.add_material_count_to_result) {
        // Vanilla map cloning (crafting_transmute + add_material_count_to_result):
        // one output per empty map plus the source map, keeping the source
        // item id and NBT.
        const min = (e.material_count && e.material_count.min) || 1;
        const max = (e.material_count && e.material_count.max) || 8;
        if (inp && mats.length >= min && mats.length <= max && present.length === mats.length + 1) {
          return { id: inp.id, count: mats.length + 1, damage: inp.damage | 0, nbt: copyNbt(inp.nbt) };
        }
        continue;
      }
      if (!res) continue;
      if (inp && mats.length === 1 && present.length === 2) {
        return { id: res.id, count: 1, damage: 0, nbt: copyNbt(inp.nbt) };
      }
      continue;
    }
    if (SPECIAL_DYE.has(type)) {
      if (!res) continue;
      const target = specIng(e, 'target');
      const dye = specIng(e, 'dye');
      const tgt = present.find((it) => target && matchIng(target, it));
      const dyes = present.filter((it) => it !== tgt && dye && matchIng(dye, it));
      if (tgt && dyes.length >= 1 && present.length === dyes.length + 1) {
        // Vanilla averages the RGB dye colours into display.color.
        const colors = dyes.map((d) => DYE_COLORS[(d.damage | 0) & 15]).filter((c) => c !== undefined);
        let nbt = copyNbt(tgt.nbt);
        if (colors.length) {
          let r = 0, g = 0, b = 0;
          for (const c of colors) { r += (c >> 16) & 255; g += (c >> 8) & 255; b += c & 255; }
          const color = ((r / colors.length) | 0) << 16 | ((g / colors.length) | 0) << 8 | ((b / colors.length) | 0);
          if (!nbt) nbt = { t: 10, v: {} };
          if (!nbt.v) nbt.v = {};
          if (!nbt.v.display) nbt.v.display = { t: 10, v: {} };
          if (!nbt.v.display.v) nbt.v.display.v = {};
          nbt.v.display.v.color = { t: 3, v: color | 0 };
        }
        return { id: res.id, count: 1, damage: 0, nbt };
      }
      continue;
    }
    if (SPECIAL_IMBUE.has(type)) {
      if (!res) continue;
      const source = specIng(e, 'source');
      const material = specIng(e, 'material');
      const src = present.find((it) => source && matchIng(source, it));
      const mats = present.filter((it) => material && matchIng(material, it));
      if (src && mats.length === 1 && present.length === 2) {
        return { id: res.id, count: res.count || 1, damage: 0, nbt: copyNbt(src.nbt) };
      }
      continue;
    }
  }
  return null;
}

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
    if (empties >= 1 && papers === 0 && empties + 1 === cells.length) return { id: 358, count: empties + 1, damage: srcMaps[0].damage, nbt: copyNbt(srcMaps[0].nbt) };
    if (papers === 8 && empties === 0 && cells.length === 9 && grid[4] && grid[4].id === 358) return { id: 358, count: 1, damage: srcMaps[0].damage, nbt: copyNbt(srcMaps[0].nbt) };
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

  // 26.3 special recipes (bundle transmute, shield, leather dye, etc.).
  const specialOut = craftSpecial263(grid, n, items);
  if (specialOut) return specialOut;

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

// 26.3 entry point: matches the 26.3 tables loaded by initRecipes263 and the
// legacy 1.8 table together. Kept as an alias so callers can opt in clearly.
export function craft263(grid, n, items) { return craftResult(grid, n, items); }

// Items left in the grid after crafting (buckets etc.)
export function containerItem(item) {
  if (!item) return null;
  if (item.id === 326 || item.id === 327 || item.id === 335) return { id: 325, count: 1, damage: 0, nbt: null };
  if (item.id === 373 && false) return { id: 374, count: 1, damage: 0, nbt: null };
  return null;
}

const api = {
  initRecipes, initRecipes263, craftResult, craft263, containerItem,
  addShapedRecipe, addShapelessRecipe, modRecipeCount,
  recipeCount263, specialRecipeCount263, recipeStats263, recipeTypes263,
  fwFlightOf, bannerItem, bannerBaseOf, bannerPatternsOf, bannerNbt,
  shulkerItem, shulkerSlotsOf,
};
export default api;
