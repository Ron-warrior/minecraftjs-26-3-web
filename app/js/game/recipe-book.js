// Pure DOM-free index and logic for the 26.3 recipe book UI.
// Reads the data tables already loaded into game.assets.data:
// recipes263, cooking263, stonecutting263, smithing263 and brewing263.
// No rendering or container side effects live here so Node tests can import it.

const RECIPE_CATEGORY_ORDER = ['crafting', 'cooking', 'stonecutting', 'smithing', 'brewing'];
// Lazy per-entry normalized search text cache (built entries have names baked in).
const searchHayCache = new WeakMap();

export const RECIPE_BOOK_CATEGORIES = [
  { id: 'crafting', label: 'Crafting' },
  { id: 'cooking', label: 'Cooking' },
  { id: 'stonecutting', label: 'Stonecutting' },
  { id: 'smithing', label: 'Smithing' },
  { id: 'brewing', label: 'Brewing' },
];

const WILDCARD_META = new Set([-1, 32767]);
const SPECIAL_FIELDS = [
  'input', 'material', 'target', 'dye', 'banner', 'source', 'shell', 'fuel', 'star',
  'map', 'template', 'base', 'addition', 'back', 'front', 'left', 'right',
];
const OPTIONAL_SPECIAL_FIELDS = new Set(['star', 'trail', 'twinkle', 'shapes']);

const asInt = (n) => (Number.isFinite(Number(n)) ? Number(n) | 0 : null);
const uniqueIds = (list) => {
  const out = [];
  const seen = new Set();
  for (const value of Array.isArray(list) ? list : [list]) {
    const id = asInt(value);
    if (id === null || id <= 0 || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
};

function nilMeta(raw) {
  if (!raw || typeof raw !== 'object') return -1;
  const meta = raw.damage !== undefined ? raw.damage
    : raw.meta !== undefined ? raw.meta
      : raw.metadata !== undefined ? raw.metadata : -1;
  const n = asInt(meta);
  return n === null ? -1 : n;
}

// Normalize any recipe ingredient shape (direct id, tag ids, meta/damage) to:
// { ref, ids:[...], meta, label? }. meta -1 / 32767 means any damage.
export function normalizeIngredient(raw) {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'number') {
    const id = asInt(raw);
    return id !== null && id > 0 ? { ref: raw, ids: [id], meta: -1 } : null;
  }
  if (typeof raw === 'string') return null;
  if (Array.isArray(raw)) {
    const ids = uniqueIds(raw.map((r) => (r && typeof r === 'object' ? (r.id !== undefined ? r.id : r.item) : r)));
    return ids.length ? { ref: raw, ids, meta: -1 } : null;
  }
  if (typeof raw !== 'object') return null;
  let ids = [];
  if (Array.isArray(raw.ids)) ids = uniqueIds(raw.ids);
  else if (Array.isArray(raw.values)) ids = uniqueIds(raw.values);
  else if (Array.isArray(raw.items)) ids = uniqueIds(raw.items);
  else if (raw.id !== undefined) ids = uniqueIds([raw.id]);
  else if (raw.item !== undefined) ids = uniqueIds([raw.item]);
  if (!ids.length) return null;
  const aliases = Array.isArray(raw.aliases)
    ? raw.aliases.map((a) => (Array.isArray(a) ? { id: asInt(a[0]), damage: asInt(a[1]) ?? -1 }
      : (a && typeof a === 'object' ? { id: asInt(a.id), damage: a.damage !== undefined ? asInt(a.damage) : (a.meta !== undefined ? asInt(a.meta) : -1) } : null)))
      .filter((a) => a && a.id !== null && a.id > 0)
    : [];
  return { ref: raw, ids, meta: nilMeta(raw), aliases };
}

function normalizeIngredientList(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const raw of list) {
    const ing = normalizeIngredient(raw);
    if (ing) out.push(ing);
  }
  return out;
}

function ingredientStack(ing) {
  if (!ing || !ing.ids || !ing.ids.length) return null;
  const id = ing.ids[0];
  const meta = Number.isFinite(ing.meta) ? ing.meta : -1;
  return { id: id | 0, count: 1, damage: meta >= 0 ? meta | 0 : 0, nbt: null };
}

function ingredientNames(ing, nameFor) {
  if (!ing || !ing.ids) return [];
  return ing.ids.map((id) => nameFor(ingredientStack({ ids: [id], meta: ing.meta })));
}

function labelIngredient(ing, nameFor) {
  const names = ingredientNames(ing, nameFor);
  if (!names.length) return 'Unknown ingredient';
  if (names.length === 1) return names[0];
  const first = names[0];
  const extra = names.length - 1;
  return `${first} or ${extra} more`;
}

function decorateIngredient(ing, nameFor) {
  if (!ing) return null;
  const label = labelIngredient(ing, nameFor);
  return { ...ing, label, names: ingredientNames(ing, nameFor) };
}

export function matchesIngredient(stack, ingredientOrRef) {
  if (!stack || ingredientOrRef === null || ingredientOrRef === undefined) return false;
  const id = asInt(stack.id);
  if (id === null) return false;
  const damageRaw = stack.damage !== undefined ? stack.damage : (stack.meta !== undefined ? stack.meta : 0);
  const damage = asInt(damageRaw) ?? 0;
  // Requirements produced by normalizeIngredient() already carry ids + meta
  // (+ aliases); use them directly instead of allocating a fresh copy.
  let ing = ingredientOrRef;
  if (typeof ing !== 'object' || !Array.isArray(ing.ids) || typeof ing.meta !== 'number' || ing.ref === undefined) {
    ing = normalizeIngredient(ing);
    if (!ing) return false;
  }
  if (ing.ids.includes(id)) {
    const meta = ing.meta;
    if (WILDCARD_META.has(meta)) return true;
    if (damage === meta) return true;
  }
  if (Array.isArray(ing.aliases)) {
    for (const a of ing.aliases) {
      if ((a.id | 0) !== id) continue;
      if (a.damage === undefined || a.damage === null || WILDCARD_META.has(a.damage)) return true;
      if (damage === (a.damage | 0)) return true;
    }
  }
  return false;
}

function stackCountOf(stack) {
  if (!stack || asInt(stack.id) === null) return 0;
  const n = Number(stack.count);
  if (!Number.isFinite(n)) return 1;
  return Math.max(0, Math.floor(n));
}

function aggregateInventory(inventoryStacks) {
  const groups = new Map();
  if (!Array.isArray(inventoryStacks)) return [];
  for (const stack of inventoryStacks) {
    const count = stackCountOf(stack);
    if (count <= 0) continue;
    const id = asInt(stack.id);
    const damage = asInt(stack.damage !== undefined ? stack.damage : 0) ?? 0;
    const key = id + ':' + damage;
    const prev = groups.get(key);
    if (prev) prev.count += count;
    else groups.set(key, { id, damage, count });
  }
  return [...groups.values()];
}

function candidateGroups(ing, groups) {
  if (!ing) return [];
  const cands = [];
  for (let i = 0; i < groups.length; i++) {
    if (matchesIngredient(groups[i], ing)) cands.push(i);
  }
  return cands;
}

function canAssignAll(reqs, groups) {
  if (!reqs.length) return true;
  const candidates = new Array(reqs.length);
  for (let i = 0; i < reqs.length; i++) {
    const c = candidateGroups(reqs[i], groups);
    if (!c.length) return false;
    candidates[i] = c;
  }
  const order = reqs.map((_, i) => i).sort((a, b) => candidates[a].length - candidates[b].length);
  const remaining = groups.map((g) => g.count);
  const failed = new Set();
  const visit = (step) => {
    if (step === order.length) return true;
    const stateKey = step + '|' + remaining.join(',');
    if (failed.has(stateKey)) return false;
    const cands = candidates[order[step]];
    for (const gi of cands) {
      if (remaining[gi] <= 0) continue;
      remaining[gi]--;
      if (visit(step + 1)) return true;
      remaining[gi]++;
    }
    failed.add(stateKey);
    return false;
  };
  return visit(0);
}

function reqSignature(req) {
  const ids = (req.ids || []).slice().sort((a, b) => a - b).join(',');
  return `${ids}|${req.meta}`;
}

export function analyzeCraftability(entry, inventoryStacks = [], opts = {}) {
  if (!entry) return { craftable: false, missing: [{ ingredient: null, need: 1, have: 0, label: 'Unknown recipe' }] };
  const reqs = entry.requirements || [];
  if (!reqs.length) {
    if (entry.category === 'crafting' && entry.special === true) {
      if (entry.generic) {
        const items = opts && (opts.items || (typeof opts.maxDurability === 'function' ? opts : null));
        const list = Array.isArray(inventoryStacks) ? inventoryStacks : [];
        for (let i = 0; i < list.length; i++) {
          const a = list[i];
          if (!a || stackCountOf(a) !== 1) continue;
          const aid = asInt(a.id);
          if (aid === null) continue;
          const maxA = items && typeof items.maxDurability === 'function' ? Number(items.maxDurability(aid)) || 0 : 0;
          for (let j = i + 1; j < list.length; j++) {
            const b = list[j];
            if (!b || stackCountOf(b) !== 1 || asInt(b.id) !== aid) continue;
            if (items) {
              const maxB = typeof items.maxDurability === 'function' ? Number(items.maxDurability(aid)) || 0 : 0;
              if (maxA > 0 || maxB > 0) return { craftable: true, missing: [] };
            } else if ((asInt(a.damage) || 0) > 0 || (asInt(b.damage) || 0) > 0) {
              return { craftable: true, missing: [] };
            }
          }
        }
        return {
          craftable: false,
          missing: [{ ingredient: null, need: 1, have: 0, label: 'Two damaged items of the same type' }],
        };
      }
      return {
        craftable: false,
        missing: [{ ingredient: null, need: 1, have: 0, label: 'Craft manually' }],
      };
    }
    return { craftable: true, missing: [] };
  }
  const groups = aggregateInventory(inventoryStacks);
  if (reqs.length === 1) {
    const req = reqs[0];
    let have = 0;
    for (let i = 0; i < groups.length; i++) {
      const g = groups[i];
      if (matchesIngredient(g, req)) have += g.count;
    }
    if (have >= 1) return { craftable: true, missing: [] };
    return {
      craftable: false,
      missing: [{
        ingredient: req,
        need: 1,
        have: 0,
        label: req.label || (req.ids && req.ids.length ? `Item ${req.ids[0]}` : 'Ingredient'),
      }],
    };
  }
  if (groups.length && canAssignAll(reqs, groups)) return { craftable: true, missing: [] };

  // Build a readable missing list. Group identical requirements first; this
  // gives "need 4, have 1" for repeated cells like four planks.
  const grouped = new Map();
  for (const req of reqs) {
    const sig = reqSignature(req);
    const prev = grouped.get(sig);
    if (prev) prev.need++;
    else grouped.set(sig, { req, need: 1 });
  }
  const missing = [];
  for (const { req, need } of grouped.values()) {
    let have = 0;
    for (const g of groups) if (matchesIngredient(g, req)) have += g.count;
    if (have < need) {
      missing.push({
        ingredient: req,
        need,
        have,
        label: req.label || (req.ids && req.ids.length ? `Item ${req.ids[0]}` : 'Ingredient'),
      });
    }
  }
  if (!missing.length) {
    // Overlapping tags can fail even when each ingredient alone has enough.
    // Report whichever requirements cannot be placed in a greedy pass.
    const remaining = groups.map((g) => g.count);
    const unmatched = new Map();
    for (const req of reqs) {
      const cands = candidateGroups(req, groups);
      let placed = false;
      for (const gi of cands) {
        if (remaining[gi] > 0) { remaining[gi]--; placed = true; break; }
      }
      if (!placed) {
        const sig = reqSignature(req);
        const prev = unmatched.get(sig);
        if (prev) prev.need++;
        else unmatched.set(sig, { ingredient: req, need: 1, have: 0, label: req.label || 'Ingredient' });
      }
    }
    if (unmatched.size) missing.push(...unmatched.values());
    else {
      const first = reqs[0];
      missing.push({ ingredient: first, need: 1, have: 0, label: first.label || 'Ingredient' });
    }
  }
  return { craftable: false, missing };
}

function fallbackNameFor(stack) {
  return stack && stack.id !== undefined ? `Item ${stack.id}` : 'Item';
}

function makeNameFor(opts) {
  const user = opts && typeof opts.nameFor === 'function' ? opts.nameFor : null;
  const itemNames = opts && opts.itemNames;
  const cache = new Map();
  return (stack) => {
    if (!stack) return 'Item';
    const cacheKey = `${stack.id}:${stack.damage || 0}`;
    const cached = cache.get(cacheKey);
    if (cached !== undefined) return cached;
    let name = null;
    if (user) {
      try {
        const n = user(stack);
        if (n !== undefined && n !== null && String(n).length) name = String(n);
      } catch { /* fall through */ }
    }
    if (name === null && itemNames) {
      if (typeof itemNames.get === 'function') {
        const hit = itemNames.get(stack.id);
        if (typeof hit === 'string' && hit) name = hit;
        else if (hit && hit.displayName) name = String(hit.displayName);
      } else if (itemNames[stack.id] !== undefined) {
        const hit = itemNames[stack.id];
        name = typeof hit === 'string' ? hit : String(hit.displayName || itemNames[stack.id]);
      }
    }
    if (name === null) name = fallbackNameFor(stack);
    cache.set(cacheKey, name);
    return name;
  };
}

function makeStack(raw, fallbackId = null, defaultCount = 1) {
  let id = fallbackId;
  let count = defaultCount;
  let damage = 0;
  if (raw && typeof raw === 'object') {
    if (raw.id !== undefined && asInt(raw.id) !== null) id = asInt(raw.id);
    else if (raw.item !== undefined && asInt(raw.item) !== null) id = asInt(raw.item);
    if (raw.count !== undefined && Number.isFinite(Number(raw.count))) count = Math.max(1, Math.floor(Number(raw.count)));
    if (raw.damage !== undefined && asInt(raw.damage) !== null) damage = asInt(raw.damage);
    else if (raw.meta !== undefined && asInt(raw.meta) !== null) damage = asInt(raw.meta);
  } else if (typeof raw === 'number') {
    const n = asInt(raw);
    if (n !== null) id = n;
  }
  if (id === null || id === undefined) id = 0;
  return { id: id | 0, count: count | 0, damage: damage < 0 ? 0 : damage | 0, nbt: null };
}

function trimPattern(pattern) {
  if (!Array.isArray(pattern) || !pattern.length) return [];
  let rows = pattern.map((r) => String(r ?? ''));
  const filled = (row) => /[^ .]/.test(row);
  while (rows.length && !filled(rows[0])) rows = rows.slice(1);
  while (rows.length && !filled(rows[rows.length - 1])) rows = rows.slice(0, -1);
  if (!rows.length) return [];
  let minX = Infinity, maxX = -1;
  for (const row of rows) {
    for (let x = 0; x < row.length; x++) {
      if (row[x] !== ' ' && row[x] !== '.') {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
      }
    }
  }
  if (maxX < minX) return [];
  return rows.map((row) => row.slice(minX, maxX + 1));
}

function shapedGrid(recipe) {
  const rows = trimPattern(recipe.pattern);
  if (!rows.length) return null;
  const key = recipe.key || recipe.keys || {};
  const width = Math.max(...rows.map((r) => r.length));
  const height = rows.length;
  const cells = [];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const ch = rows[y][x];
      if (ch === undefined || ch === ' ' || ch === '.') { cells.push(null); continue; }
      cells.push(normalizeIngredient(key[ch]));
    }
  }
  return { width, height, cells };
}

function specialSubtitle(recipe) {
  const type = String(recipe && recipe.type || '');
  if (type.includes('bannerduplicate')) return 'Banner Duplicate';
  if (recipe && recipe.add_material_count_to_result) return 'Map Cloning';
  if (type.endsWith('crafting_transmute')) return 'Transmute';
  if (type.includes('bookcloning')) return 'Book Cloning';
  if (type.includes('decorated_pot')) return 'Decorated Pot';
  if (type.includes('firework_rocket')) return 'Firework Rocket';
  if (type.includes('firework_star_fade')) return 'Firework Fade';
  if (type.includes('firework_star')) return 'Firework Star';
  if (type.endsWith('crafting_dye')) return 'Dye';
  if (type.includes('mapextending')) return 'Map Extending';
  if (type.includes('repairitem')) return 'Repair';
  if (type.includes('shielddecoration')) return 'Shield Decoration';
  if (type.includes('crafting_imbue')) return 'Tipped Arrow';
  return 'Special';
}

function specialRequirements(recipe) {
  const type = String(recipe && recipe.type || '');
  const get = (name) => normalizeIngredient(recipe ? recipe[name] : null);
  const push = (out, ing, times = 1) => {
    if (!ing) return;
    for (let i = 0; i < times; i++) out.push(ing);
  };
  const out = [];
  if (type.includes('bannerduplicate')) {
    push(out, get('banner'), 2);
  } else if (type.endsWith('crafting_transmute')) {
    push(out, get('input'), 1);
    let count = 1;
    if (recipe && recipe.add_material_count_to_result) {
      count = Math.max(1, Number(recipe.material_count && recipe.material_count.min) || 1);
    }
    push(out, get('material'), count);
  } else if (type.includes('bookcloning')) {
    push(out, get('source'), 1);
    push(out, get('material'), 1);
  } else if (type.includes('decorated_pot')) {
    for (const k of ['back', 'front', 'left', 'right']) push(out, get(k), 1);
  } else if (type.includes('firework_rocket')) {
    push(out, get('shell'), 1);
    push(out, get('fuel'), 1);
  } else if (type.includes('firework_star_fade')) {
    push(out, get('target'), 1);
    push(out, get('dye'), 1);
  } else if (type.includes('firework_star')) {
    push(out, get('fuel'), 1);
    push(out, get('dye'), 1);
  } else if (type.endsWith('crafting_dye')) {
    push(out, get('target'), 1);
    push(out, get('dye'), 1);
  } else if (type.includes('mapextending')) {
    push(out, get('map'), 1);
    push(out, get('material'), 8);
  } else if (type.includes('repairitem')) {
    // Generic two-item repair has no fixed item fields: ghost-only.
  } else if (type.includes('shielddecoration')) {
    push(out, get('target'), 1);
    push(out, get('banner'), 1);
  } else if (type.includes('crafting_imbue')) {
    push(out, get('source'), 1);
    push(out, get('material'), 1);
  } else {
    let added = false;
    for (const key of SPECIAL_FIELDS) {
      if (OPTIONAL_SPECIAL_FIELDS.has(key)) continue;
      const ing = get(key);
      if (ing) { push(out, ing, 1); added = true; }
    }
    if (!added && recipe && recipe.shapes && typeof recipe.shapes === 'object') {
      for (const raw of Object.values(recipe.shapes)) push(out, normalizeIngredient(raw), 1);
    }
  }
  return out;
}

function specialTitle(recipe, result, nameFor) {
  const type = String(recipe && recipe.type || '');
  if (type.includes('repairitem')) return 'Repair Item';
  if (result && result.id > 0 && !(type.endsWith('trim'))) return nameFor(result);
  return nameFor(result);
}

function baseEntry(fields) {
  return {
    key: fields.key,
    id: fields.id,
    category: fields.category,
    type: fields.type,
    station: fields.station,
    subtitle: fields.subtitle,
    title: fields.title,
    result: fields.result,
    recipe: fields.recipe,
    requirements: fields.requirements,
    grid: fields.grid,
    ingredientStacks: fields.ingredientStacks,
    ingredientNames: fields.ingredientNames,
    special: !!fields.special,
    generic: !!fields.generic,
  };
}

function prepareRequirements(rawRequirements, nameFor, entry) {
  const requirements = rawRequirements
    .map((ing) => decorateIngredient(ing, nameFor))
    .filter(Boolean);
  const ingredientStacks = requirements.map((req) => ingredientStack(req));
  const names = new Set();
  for (const req of requirements) {
    for (const n of req.names || []) if (n) names.add(n);
  }
  entry.requirements = requirements;
  entry.ingredientStacks = ingredientStacks;
  entry.ingredientNames = [...names];
  return entry;
}

function buildCraftingEntries(recipes263, nameFor, out) {
  const list = Array.isArray(recipes263 && recipes263.recipes) ? recipes263.recipes : [];
  for (const recipe of list) {
    if (!recipe || typeof recipe !== 'object') continue;
    const type = String(recipe.type || '');
    const id = String(recipe.id || '');
    const isShaped = type.includes('crafting_shaped');
    const isShapeless = type.includes('crafting_shapeless');
    const rawResult = recipe.result;
    let result = makeStack(rawResult, null, 1);
    let title = null;
    let subtitle;
    let grid = null;
    let reqs = [];
    let special = false;
    let generic = false;
    if (isShaped) {
      subtitle = 'Shaped';
      grid = shapedGrid(recipe);
      if (grid) {
        for (const cell of grid.cells) if (cell) reqs.push(cell);
      }
    } else if (isShapeless) {
      subtitle = 'Shapeless';
      const ingredients = normalizeIngredientList(recipe.ingredients);
      reqs = ingredients;
      grid = { width: 3, height: 3, cells: [...ingredients, ...new Array(Math.max(0, 9 - ingredients.length)).fill(null)], shapeless: true, count: ingredients.length };
    } else {
      subtitle = specialSubtitle(recipe);
      special = true;
      reqs = specialRequirements(recipe);
      if (type.includes('repairitem')) generic = true;
      if (type.includes('decorated_pot')) {
        // Real 26.3 DecoratedPotRecipe: a 3x3 cross at back (1,0), left (0,1),
        // right (2,1), front (1,2). specialRequirements order is back, front,
        // left, right.
        const [backReq, frontReq, leftReq, rightReq] = reqs;
        grid = { width: 3, height: 3, cells: [null, backReq || null, null, leftReq || null, null, rightReq || null, null, frontReq || null, null] };
      }
    }

    // Recipes whose jar result is empty or absent still need an icon/title.
    if (!(result.id > 0)) {
      if (id === 'map_cloning' || id === 'map_extending') {
        result = makeStack(null, 358, 1);
        title = nameFor(result);
      } else if (type.includes('repairitem')) {
        result = makeStack(null, 145, 1);
        title = 'Repair Item';
      } else {
        // Fall back to a representative ingredient icon if one exists.
        const fallback = reqs[0] ? ingredientStack(reqs[0]) : null;
        result = fallback || makeStack(null, 340, 1);
        title = nameFor(result);
      }
    }
    if (!title) title = specialTitle(recipe, result, nameFor);

    const entry = baseEntry({
      key: 'crafting:' + id,
      id,
      category: 'crafting',
      type,
      station: 'crafting',
      subtitle,
      title,
      result,
      recipe,
      requirements: [],
      grid,
      ingredientStacks: [],
      ingredientNames: [],
      special,
      generic,
    });
    prepareRequirements(reqs, nameFor, entry);
    out.crafting.push(entry);
  }
}

function buildCookingEntries(cooking263, nameFor, out) {
  const kinds = [
    ['smelting', 'furnace', 'Smelting'],
    ['blasting', 'blast_furnace', 'Blasting'],
    ['smoking', 'smoker', 'Smoking'],
    ['campfire', 'campfire', 'Campfire'],
  ];
  for (const [tableKey, station, subtitle] of kinds) {
    const list = Array.isArray(cooking263 && cooking263[tableKey]) ? cooking263[tableKey] : [];
    for (const recipe of list) {
      if (!recipe || typeof recipe !== 'object') continue;
      const type = String(recipe.type || '');
      const id = String(recipe.id || '');
      const result = makeStack(recipe.result, null, 1);
      const ing = normalizeIngredient(recipe.ingredient);
      const entry = baseEntry({
        key: 'cooking:' + id,
        id,
        category: 'cooking',
        type,
        station,
        subtitle,
        title: nameFor(result),
        result,
        recipe,
        requirements: [],
        grid: null,
        ingredientStacks: [],
        ingredientNames: [],
        special: false,
        generic: false,
      });
      prepareRequirements(ing ? [ing] : [], nameFor, entry);
      out.cooking.push(entry);
    }
  }
}

function buildStonecuttingEntries(stonecutting263, nameFor, out) {
  const list = Array.isArray(stonecutting263 && stonecutting263.recipes) ? stonecutting263.recipes : [];
  for (const recipe of list) {
    if (!recipe || typeof recipe !== 'object') continue;
    const type = String(recipe.type || 'minecraft:stonecutting');
    const id = String(recipe.id || '');
    const result = makeStack(recipe.result, null, 1);
    const ing = normalizeIngredient(recipe.ingredient);
    const entry = baseEntry({
      key: 'stonecutting:' + id,
      id,
      category: 'stonecutting',
      type,
      station: 'stonecutter',
      subtitle: 'Stonecutting',
      title: nameFor(result),
      result,
      recipe,
      requirements: [],
      grid: null,
      ingredientStacks: [],
      ingredientNames: [],
      special: false,
      generic: false,
    });
    prepareRequirements(ing ? [ing] : [], nameFor, entry);
    out.stonecutting.push(entry);
  }
}

function patternTitle(recipe, nameFor) {
  const pattern = String(recipe && recipe.pattern || '').replace(/^minecraft:/, '').trim();
  if (!pattern) return null;
  const words = pattern.split(/[_\-]+/).filter(Boolean).map((w) => w.charAt(0).toUpperCase() + w.slice(1));
  if (!words.length) return null;
  // "Bolt Armor Trim" uses the 26.3 trim pattern id and the item class.
  return `${words.join(' ')} Armor Trim`;
}

function buildBrewingEntries(brewing263, nameFor, out) {
  const list = Array.isArray(brewing263 && brewing263.recipes) ? brewing263.recipes : (Array.isArray(brewing263) ? brewing263 : []);
  for (const recipe of list) {
    if (!recipe || typeof recipe !== 'object') continue;
    const type = String(recipe.type || 'minecraft:brewing');
    const id = String(recipe.id || '');
    const rawOut = recipe.output || recipe.result || {};
    const rawIn = recipe.input || {};
    const rawReagent = recipe.reagent || {};
    const result = makeStack({ id: rawOut.itemId !== undefined ? rawOut.itemId : rawOut.id, count: 1, damage: rawOut.damage || 0 }, null, 1);
    const subtitle = rawIn.item === 'splash_potion' ? 'Splash' : rawIn.item === 'lingering_potion' ? 'Lingering' : 'Brewing';
    const entry = baseEntry({
      key: 'brewing:' + id,
      id,
      category: 'brewing',
      type,
      station: 'brewing_stand',
      subtitle,
      title: nameFor(result),
      result,
      recipe,
      requirements: [],
      grid: null,
      ingredientStacks: [],
      ingredientNames: [],
      special: false,
      generic: false,
    });
    entry.potion = rawOut.potion || '';
    entry.inputPotion = rawIn.potion || '';
    entry.inputItem = rawIn.item || 'potion';
    entry.reagent = rawReagent.name || String(rawReagent.item || '').replace(/^minecraft:/, '');
    const inputIng = normalizeIngredient({
      id: rawIn.itemId !== undefined ? rawIn.itemId : rawIn.id,
      damage: rawIn.damage || 0,
    });
    const reagentIng = normalizeIngredient({
      id: rawReagent.id !== undefined ? rawReagent.id : rawReagent.itemId,
      damage: rawReagent.damage !== undefined ? rawReagent.damage : 0,
      aliases: rawReagent.aliases,
    });
    prepareRequirements([inputIng, reagentIng].filter(Boolean), nameFor, entry);
    out.brewing.push(entry);
  }
}

function buildSmithingEntries(smithing263, nameFor, out) {
  const transform = Array.isArray(smithing263 && smithing263.transform) ? smithing263.transform : [];
  for (const recipe of transform) {
    if (!recipe || typeof recipe !== 'object') continue;
    const type = String(recipe.type || 'minecraft:smithing_transform');
    const id = String(recipe.id || '');
    const result = makeStack(recipe.result, null, 1);
    const reqs = [normalizeIngredient(recipe.template), normalizeIngredient(recipe.base), normalizeIngredient(recipe.addition)].filter(Boolean);
    const entry = baseEntry({
      key: 'smithing:' + id,
      id,
      category: 'smithing',
      type,
      station: 'smithing',
      subtitle: 'Transform',
      title: nameFor(result),
      result,
      recipe,
      requirements: [],
      grid: null,
      ingredientStacks: [],
      ingredientNames: [],
      special: false,
      generic: false,
    });
    prepareRequirements(reqs, nameFor, entry);
    out.smithing.push(entry);
  }
  const trim = Array.isArray(smithing263 && smithing263.trim) ? smithing263.trim : [];
  for (const recipe of trim) {
    if (!recipe || typeof recipe !== 'object') continue;
    const type = String(recipe.type || 'minecraft:smithing_trim');
    const id = String(recipe.id || '');
    const templateIng = normalizeIngredient(recipe.template);
    const result = ingredientStack(templateIng) || makeStack(null, 6343, 1);
    const reqs = [templateIng, normalizeIngredient(recipe.base), normalizeIngredient(recipe.addition)].filter(Boolean);
    const title = patternTitle(recipe, nameFor) || nameFor(result);
    const entry = baseEntry({
      key: 'smithing:' + id,
      id,
      category: 'smithing',
      type,
      station: 'smithing',
      subtitle: 'Trim',
      title,
      result,
      recipe,
      requirements: [],
      grid: null,
      ingredientStacks: [],
      ingredientNames: [],
      special: false,
      generic: false,
    });
    prepareRequirements(reqs, nameFor, entry);
    out.smithing.push(entry);
  }
}

function dedupeCategoryKeys(entries) {
  // Keys must stay unique even if a future data file repeats an id.
  const seenKeys = new Map();
  for (const e of entries) {
    const n = seenKeys.get(e.key) || 0;
    seenKeys.set(e.key, n + 1);
    if (n > 0) e.key = `${e.key}#${n}`;
  }
  return entries;
}

function buildCategoryEntries(source, category, nameFor) {
  const out = { crafting: [], cooking: [], stonecutting: [], smithing: [], brewing: [] };
  if (category === 'crafting') buildCraftingEntries(source.recipes263, nameFor, out);
  else if (category === 'cooking') buildCookingEntries(source.cooking263, nameFor, out);
  else if (category === 'stonecutting') buildStonecuttingEntries(source.stonecutting263, nameFor, out);
  else if (category === 'smithing') buildSmithingEntries(source.smithing263, nameFor, out);
  else if (category === 'brewing') buildBrewingEntries(source.brewing263, nameFor, out);
  return dedupeCategoryKeys(out[category] || []);
}

function countValidRecipes(list) {
  if (!Array.isArray(list)) return 0;
  let n = 0;
  for (let i = 0; i < list.length; i++) {
    const recipe = list[i];
    if (recipe && typeof recipe === 'object') n++;
  }
  return n;
}

function rawCategoryCounts(source) {
  const cooking = source.cooking263;
  const smithing = source.smithing263;
  const brewing = source.brewing263;
  const brewingList = Array.isArray(brewing && brewing.recipes) ? brewing.recipes : (Array.isArray(brewing) ? brewing : []);
  return {
    crafting: countValidRecipes(source.recipes263 && source.recipes263.recipes),
    cooking: countValidRecipes(cooking && cooking.smelting) + countValidRecipes(cooking && cooking.blasting)
      + countValidRecipes(cooking && cooking.smoking) + countValidRecipes(cooking && cooking.campfire),
    stonecutting: countValidRecipes(source.stonecutting263 && source.stonecutting263.recipes),
    smithing: countValidRecipes(smithing && smithing.transform) + countValidRecipes(smithing && smithing.trim),
    brewing: countValidRecipes(brewingList),
  };
}

export function buildRecipeBookCategory(data, category, opts = {}) {
  const source = data || {};
  const cat = String(category || '');
  if (!RECIPE_CATEGORY_ORDER.includes(cat)) return [];
  const nameFor = makeNameFor(opts);
  return buildCategoryEntries(source, cat, nameFor);
}

export function createRecipeBookIndex(data, opts = {}) {
  const source = data || {};
  const categoryCounts = rawCategoryCounts(source);
  const nameFor = makeNameFor(opts);
  const built = Object.create(null);
  const getCategory = (category) => {
    const cat = String(category || '');
    if (!RECIPE_CATEGORY_ORDER.includes(cat)) return [];
    if (built[cat]) return built[cat];
    const list = buildCategoryEntries(source, cat, nameFor);
    built[cat] = list;
    return list;
  };
  const byCategory = {};
  for (const cat of RECIPE_CATEGORY_ORDER) {
    Object.defineProperty(byCategory, cat, {
      enumerable: true,
      configurable: true,
      get() { return getCategory(cat); },
    });
  }
  let allEntries = null;
  const index = {
    categoryCounts,
    byCategory,
    getCategory,
    get entries() {
      if (allEntries) return allEntries;
      const list = [];
      for (const cat of RECIPE_CATEGORY_ORDER) {
        const entries = getCategory(cat);
        for (let i = 0; i < entries.length; i++) list.push(entries[i]);
      }
      allEntries = list;
      return allEntries;
    },
  };
  return index;
}

export function buildRecipeBook(data, opts = {}) {
  const source = data || {};
  const nameFor = makeNameFor(opts);
  const out = { crafting: [], cooking: [], stonecutting: [], smithing: [], brewing: [] };
  for (const cat of RECIPE_CATEGORY_ORDER) out[cat] = buildCategoryEntries(source, cat, nameFor);
  const entries = [...out.crafting, ...out.cooking, ...out.stonecutting, ...out.smithing, ...out.brewing];
  dedupeCategoryKeys(entries);
  const categoryCounts = {
    crafting: out.crafting.length,
    cooking: out.cooking.length,
    stonecutting: out.stonecutting.length,
    smithing: out.smithing.length,
    brewing: out.brewing.length,
  };
  return { entries, byCategory: out, categoryCounts };
}

function normalizeSearch(value) {
  return String(value ?? '')
    .toLowerCase()
    .replace(/[_\-/:]+/g, ' ')
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function searchHaystack(entry, nameFor, nameKey) {
  const cache = searchHayCache.get(entry);
  if (cache) {
    if (nameKey === null) {
      if (cache.fallback !== undefined) return cache.fallback;
    } else if (cache.named && cache.named.key === nameKey) {
      return cache.named.hay;
    }
  }
  const custom = nameKey !== null;
  const parts = [
    entry.title, entry.id, entry.type, entry.subtitle, entry.station, entry.category,
    entry.potion, entry.inputPotion, entry.reagent, entry.inputItem,
    entry.recipe && entry.recipe.group,
    entry.recipe && entry.recipe.input && entry.recipe.input.potion,
    entry.recipe && entry.recipe.reagent && entry.recipe.reagent.name,
    entry.recipe && entry.recipe.output && entry.recipe.output.potion,
  ];
  for (const n of entry.ingredientNames || []) parts.push(n);
  // Search also covers every tag option name even if a tag label is abbreviated.
  for (const req of entry.requirements || []) {
    if (!req || !req.ids) continue;
    for (const id of req.ids) {
      if (custom) parts.push(nameFor({ id, damage: req.meta >= 0 ? req.meta : 0, count: 1 }));
      else parts.push(fallbackNameFor({ id }));
    }
  }
  const hay = normalizeSearch(parts.filter(Boolean).join(' '));
  if (nameKey === null) {
    if (cache) cache.fallback = hay;
    else searchHayCache.set(entry, { fallback: hay });
  } else {
    if (cache) cache.named = { key: nameKey, hay };
    else searchHayCache.set(entry, { named: { key: nameKey, hay } });
  }
  return hay;
}

export function filterEntries(entriesOrIndex, opts = {}) {
  const category = opts.category === undefined ? 'crafting' : opts.category;
  let source = [];
  if (Array.isArray(entriesOrIndex)) {
    source = entriesOrIndex;
  } else if (entriesOrIndex && typeof entriesOrIndex === 'object') {
    const useCategory = category && category !== 'all';
    if (useCategory && typeof entriesOrIndex.getCategory === 'function') {
      source = entriesOrIndex.getCategory(category);
    } else if (useCategory && entriesOrIndex.byCategory) {
      source = entriesOrIndex.byCategory[category];
    } else if (Array.isArray(entriesOrIndex.entries)) {
      source = entriesOrIndex.entries;
    }
    if (!Array.isArray(source)) source = [];
  }
  const query = normalizeSearch(opts.query || '');
  const tokens = query ? query.split(' ').filter(Boolean) : [];
  const nameKey = typeof opts.nameFor === 'function' ? opts.nameFor : (opts.itemNames || null);
  const nameFor = tokens.length && nameKey ? makeNameFor(opts) : null;
  const inventory = Array.isArray(opts.inventory) ? opts.inventory : [];
  const out = [];
  for (const entry of source) {
    if (!entry) continue;
    if (category && category !== 'all' && entry.category !== category) continue;
    if (tokens.length) {
      const hay = searchHaystack(entry, nameFor, nameKey);
      if (!tokens.every((t) => hay.includes(t))) continue;
    }
    if (opts.craftableOnly) {
      if (!analyzeCraftability(entry, inventory).craftable) continue;
    }
    out.push(entry);
  }
  return out;
}

export function getEntryGrid(entry, size = 3) {
  if (!entry) return null;
  const n = Math.max(1, Math.min(3, Math.floor(Number(size) || 3)));
  if (!entry.grid) {
    // Special recipes without a shaped pattern still have an ordered list of
    // ingredients (shield, firework, map, dye, ...). They are shapeless: place
    // them row-major when they fit this grid size.
    if (entry.category === 'crafting' && entry.special && !entry.generic) {
      const reqs = entry.requirements || [];
      if (!reqs.length || reqs.length > n * n) return null;
      const out = new Array(n * n).fill(null);
      for (let i = 0; i < reqs.length; i++) out[i] = reqs[i];
      return out;
    }
    return null;
  }
  const grid = entry.grid;
  const out = new Array(n * n).fill(null);
  if (grid.shapeless) {
    const reqs = entry.requirements || [];
    if (reqs.length > n * n) return null;
    for (let i = 0; i < reqs.length; i++) out[i] = reqs[i];
    return out;
  }
  const w = grid.width | 0;
  const h = grid.height | 0;
  if (!w || !h || w > n || h > n) return null;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      out[y * n + x] = grid.cells[y * w + x] || null;
    }
  }
  return out;
}

export function compatibleStation(entry, contextKind) {
  if (!entry) return false;
  const kind = String(contextKind || '').toLowerCase().replace(/^minecraft:/, '');
  if (entry.category === 'crafting') {
    return kind === 'inventory' || kind === 'crafting_table' || kind === 'crafting';
  }
  if (entry.category === 'cooking') {
    if (entry.station === 'furnace') return kind === 'furnace';
    if (entry.station === 'blast_furnace') return kind === 'blast_furnace';
    if (entry.station === 'smoker') return kind === 'smoker';
    if (entry.station === 'campfire') return kind === 'campfire';
    return false;
  }
  if (entry.category === 'stonecutting') return kind === 'stonecutter';
  if (entry.category === 'smithing') return kind === 'smithing' || kind === 'smithing_table';
  if (entry.category === 'brewing') return kind === 'brewing_stand' || kind === 'brewing';
  return false;
}

export function getIngredientRefs(entry) {
  if (!entry || !Array.isArray(entry.requirements)) return [];
  return entry.requirements.map((r) => r.ref ?? r);
}

export default {
  RECIPE_BOOK_CATEGORIES,
  buildRecipeBook,
  buildRecipeBookCategory,
  createRecipeBookIndex,
  matchesIngredient,
  analyzeCraftability,
  filterEntries,
  getEntryGrid,
  getIngredientRefs,
  compatibleStation,
  normalizeIngredient,
};
