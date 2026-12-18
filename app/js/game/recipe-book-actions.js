// Recipe book actions: turn a recipe entry into real container slot clicks.
//
// The client container model mirrors the server but the server stays
// authoritative. Filling a crafting grid or station therefore goes through
// container.click(slotId, button, mode) (which sends windowClick) and never
// writes container slots directly. A recipe the player cannot make stays a
// ghost: it reports the missing ingredients and changes nothing.
import { analyzeCraftability, getEntryGrid, matchesIngredient } from './recipe-book.js';
import { stonecutterRecipesFor } from './container.js';

const range = (a, b) => Array.from({ length: Math.max(0, b - a) }, (_, i) => a + i);
const bare = (value) => String(value == null ? '' : value).replace(/^minecraft:/, '');
const STATION_LABEL = {
  furnace: 'Furnace',
  blast_furnace: 'Blast Furnace',
  smoker: 'Smoker',
  campfire: 'Campfire',
  stonecutter: 'Stonecutter',
  smithing: 'Smithing Table',
  brewing_stand: 'Brewing Stand',
};
const COOKING_STATION = {
  smelting: 'furnace',
  blasting: 'blast_furnace',
  smoking: 'smoker',
  campfire_cooking: 'campfire',
};

/** Station context for a container screen (integration adds recipeBookContext;
 *  the fallback maps the live window types here so tests can use plain stubs). */
export function getRecipeBookContext(screen) {
  if (!screen) return null;
  if (typeof screen.recipeBookContext === 'function') {
    const own = screen.recipeBookContext();
    if (own) return own;
  }
  const container = screen.container;
  if (!container) return null;
  const game = screen.game || {};
  if (container === game.inventory || container.windowId === 0) {
    return { kind: 'inventory', gridSize: 2, gridSlots: [1, 2, 3, 4], playerSlots: range(9, 45), outputSlot: 0 };
  }
  const type = bare(container.type);
  if (type === 'crafting_table') {
    return { kind: 'crafting_table', gridSize: 3, gridSlots: range(1, 10), playerSlots: range(10, 46), outputSlot: 0 };
  }
  if (type === 'furnace' || type === 'blast_furnace' || type === 'smoker') {
    return { kind: type, inputSlots: [0], outputSlot: 2, playerSlots: range(3, 39) };
  }
  if (type === 'campfire') {
    return { kind: 'campfire', inputSlots: [0, 1, 2, 3], playerSlots: range(4, 40) };
  }
  if (type === 'stonecutter') {
    return {
      kind: 'stonecutter', inputSlots: [0], outputSlot: 1, playerSlots: range(2, 38),
      selectRecipe: typeof screen.selectRecipe === 'function' ? (index) => screen.selectRecipe(index) : null,
    };
  }
  if (type === 'smithing' || type === 'smithing_table') {
    return { kind: 'smithing', inputSlots: [0, 1, 2], outputSlot: 3, playerSlots: range(4, 40) };
  }
  if (type === 'brewing_stand') {
    return { kind: 'brewing', inputSlots: [0, 1, 2, 3], playerSlots: range(5, 41) };
  }
  return { kind: 'unsupported', playerSlots: [] };
}

function categoryOf(entry) {
  const cat = String(entry && entry.category || '').toLowerCase();
  if (cat === 'crafting' || cat === 'cooking' || cat === 'stonecutting' || cat === 'smithing' || cat === 'brewing') return cat;
  const type = bare((entry && (entry.type || (entry.recipe && entry.recipe.type))) || '');
  if (type === 'crafting_shaped' || type === 'crafting_shapeless' || type.startsWith('crafting_')) return 'crafting';
  if (type === 'smelting' || type === 'blasting' || type === 'smoking' || type === 'campfire_cooking') return 'cooking';
  if (type === 'stonecutting') return 'stonecutting';
  if (type === 'smithing_transform' || type === 'smithing_trim') return 'smithing';
  if (type === 'brewing') return 'brewing';
  return '';
}

function recipeType(entry) {
  return bare((entry && (entry.type || (entry.recipe && entry.recipe.type))) || '');
}

function rawRecipe(entry) {
  return (entry && (entry.recipe || entry.raw)) || entry || {};
}

function ingredientOf(cell) {
  if (!cell || typeof cell !== 'object') return cell;
  if (cell.ref !== undefined) return cell.ref;
  if (cell.ingredient !== undefined) return cell.ingredient;
  if (cell.raw !== undefined) return cell.raw;
  return cell;
}

function localMatch(stack, cell) {
  if (!stack || !cell) return false;
  const ref = ingredientOf(cell);
  if (!ref || typeof ref !== 'object') return false;
  const id = stack.id | 0;
  let ok = false;
  if (Array.isArray(ref.ids)) ok = ref.ids.some((v) => (v | 0) === id);
  else if (ref.id !== undefined || ref.item !== undefined) ok = ((ref.id !== undefined ? ref.id : ref.item) | 0) === id;
  if (ok) {
    const meta = ref.meta !== undefined ? ref.meta : ref.damage !== undefined ? ref.damage : ref.metadata;
    if (meta === undefined || meta === null || (meta | 0) === -1 || (meta | 0) === 32767) return true;
    return (stack.damage | 0) === (meta | 0);
  }
  if (Array.isArray(ref.aliases)) {
    for (const a of ref.aliases) {
      if (!a) continue;
      const aid = Array.isArray(a) ? a[0] : a.id;
      const admg = Array.isArray(a) ? a[1] : a.damage;
      if ((aid | 0) !== id) continue;
      if (admg === undefined || admg === null || (admg | 0) === -1) return true;
      if ((stack.damage | 0) === (admg | 0)) return true;
    }
  }
  return false;
}

function stackMatches(stack, cell, game) {
  if (!stack || !cell) return false;
  const ref = ingredientOf(cell);
  try { if (matchesIngredient(stack, ref, game)) return true; } catch { /* fall through */ }
  if (ref !== cell) {
    try { if (matchesIngredient(stack, cell, game)) return true; } catch { /* fall through */ }
  }
  return localMatch(stack, cell);
}

/** Normalize a 2D/1D grid returned by recipe-book.js into a size x size matrix. */
function normalizeGrid(grid, size) {
  if (!grid) return null;
  if (!Array.isArray(grid)) {
    if (Array.isArray(grid.rows)) grid = grid.rows;
    else if (Array.isArray(grid.cells)) grid = grid.cells;
    else return null;
  }
  if (!grid.length) return null;
  if (Array.isArray(grid[0])) {
    if (grid.length > size) return null;
    let width = 0;
    for (const row of grid) {
      if (!Array.isArray(row) || row.length > size) return null;
      width = Math.max(width, row.length);
    }
    if (!width) return null;
    const out = Array.from({ length: size }, () => new Array(size).fill(null));
    for (let y = 0; y < grid.length; y++) {
      for (let x = 0; x < grid[y].length; x++) out[y][x] = grid[y][x] || null;
    }
    return out;
  }
  // Flat row-major grid. A 3x3 flat grid is rejected for a 2x2 screen.
  const hasCells = grid.some((cell) => cell !== null && cell !== undefined);
  if (!hasCells) return null;
  const limit = size * size;
  if (grid.length !== limit && grid.length !== 9 && grid.length !== 4) return null;
  if (grid.length > limit) {
    // A flat 4-cell list fits a 2x2 grid; a flat 9-cell list does not.
    const trailing = grid.slice(limit).some((c) => c !== null && c !== undefined);
    if (trailing || grid.length > 9) return null;
  }
  if (grid.length > limit) return null;
  const out = Array.from({ length: size }, () => new Array(size).fill(null));
  for (let i = 0; i < grid.length; i++) out[Math.floor(i / size)][i % size] = grid[i] || null;
  return out;
}

/** Fallback grid for shaped/shapeless recipes if recipe-book.js has no grid for it. */
function fallbackGrid(entry, size) {
  const r = rawRecipe(entry);
  const type = bare(r.type || entry && entry.type);
  if (type === 'crafting_shaped' && Array.isArray(r.pattern) && r.key) {
    if (r.pattern.length > size) return null;
    const out = Array.from({ length: size }, () => new Array(size).fill(null));
    for (let y = 0; y < r.pattern.length; y++) {
      const row = String(r.pattern[y]);
      if (row.length > size) return null;
      for (let x = 0; x < row.length; x++) {
        const ch = row[x];
        if (ch !== ' ' && r.key[ch]) out[y][x] = r.key[ch];
      }
    }
    return out.some((row) => row.some(Boolean)) ? out : null;
  }
  if (type === 'crafting_shapeless' && Array.isArray(r.ingredients)) {
    if (r.ingredients.length > size * size) return null;
    const out = Array.from({ length: size }, () => new Array(size).fill(null));
    r.ingredients.forEach((ing, i) => { out[Math.floor(i / size)][i % size] = ing; });
    return out.some((row) => row.some(Boolean)) ? out : null;
  }
  return null;
}

function entryGrid(entry, size, game) {
  if (!entry) return null;
  let raw = null;
  try { raw = getEntryGrid(entry, size); } catch { raw = null; }
  let grid = normalizeGrid(raw, size);
  if (!grid) {
    try { grid = normalizeGrid(getEntryGrid(entry, size, game), size); } catch { grid = null; }
  }
  if (!grid && entry.grid) grid = normalizeGrid(entry.grid, size);
  if (!grid) grid = normalizeGrid(entry.cells, size);
  if (!grid) grid = fallbackGrid(entry, size);
  return grid;
}

function gridCellCount(grid) {
  if (!grid) return 0;
  let n = 0;
  for (const row of grid) for (const cell of row) if (cell) n++;
  return n;
}

function stationRefs(entry, ctx, category) {
  const r = rawRecipe(entry);
  const pick = (...keys) => {
    for (const k of keys) {
      if (r && r[k] !== undefined && r[k] !== null) return r[k];
      if (entry && entry[k] !== undefined && entry[k] !== null) return entry[k];
    }
    return null;
  };
  const normalized = Array.isArray(entry && entry.requirements)
    ? entry.requirements.map(ingredientOf)
    : Array.isArray(entry && entry.ingredients)
      ? entry.ingredients.map(ingredientOf)
      : [];
  if (category === 'smithing' || ctx.kind === 'smithing') {
    const direct = [pick('template'), pick('base'), pick('addition')];
    return direct.map((ref, i) => ref || normalized[i] || null);
  }
  if (category === 'brewing' || ctx.kind === 'brewing') {
    return [normalized[0] || null, normalized[1] || null];
  }
  const first = normalized[0] || null;
  return [pick('ingredient', 'input', 'item') || first];
}

function stationFor(entry) {
  if (!entry) return '';
  const cat = categoryOf(entry);
  if (cat === 'cooking') {
    const type = recipeType(entry);
    return COOKING_STATION[type] || bare(entry.station || '');
  }
  if (cat === 'stonecutting') return 'stonecutter';
  if (cat === 'smithing') return 'smithing';
  if (cat === 'brewing') return 'brewing_stand';
  return '';
}

/** Can this recipe be applied to the screen in its current station? */
export function canApplyRecipe(entry, context) {
  const ctx = context && typeof context.recipeBookContext === 'function' ? getRecipeBookContext(context) : context;
  if (!entry || !ctx) return { ok: false, reason: 'Recipe unavailable' };
  const category = categoryOf(entry);
  if (!category) return { ok: false, reason: 'Unknown recipe type' };
  if (category === 'crafting') {
    if (ctx.kind !== 'inventory' && ctx.kind !== 'crafting_table') {
      return { ok: false, reason: 'Open a crafting table' };
    }
    if (entry.generic && entry.special) return { ok: true, reason: '' };
    const size = ctx.gridSize || (ctx.kind === 'crafting_table' ? 3 : 2);
    const grid = entryGrid(entry, size, ctx.game);
    if (!grid || !gridCellCount(grid)) {
      if (size === 2) {
        const big = entryGrid(entry, 3, ctx.game);
        if (big && gridCellCount(big)) return { ok: false, reason: 'Requires a 3x3 crafting table' };
      }
      return { ok: false, reason: 'Special recipe: craft manually' };
    }
    return { ok: true, reason: '' };
  }
  const want = stationFor(entry);
  if (!want) return { ok: false, reason: 'Unknown station' };
  const label = STATION_LABEL[want] || 'station';
  const current = ctx.kind === 'smithing_table' ? 'smithing' : ctx.kind === 'brewing_stand' ? 'brewing' : ctx.kind;
  const wantKind = want === 'brewing_stand' ? 'brewing' : want;
  if (current !== wantKind) return { ok: false, reason: 'Requires ' + label };
  if (ctx.kind === 'smithing' && (!Array.isArray(ctx.inputSlots) || ctx.inputSlots.length < 3)) {
    return { ok: false, reason: 'Smithing slots unavailable' };
  }
  if (ctx.kind === 'campfire' && (!Array.isArray(ctx.inputSlots) || ctx.inputSlots.length < 1)) {
    return { ok: false, reason: 'Campfire slots unavailable' };
  }
  if (want === 'brewing_stand' && (!Array.isArray(ctx.inputSlots) || ctx.inputSlots.length < 4)) {
    return { ok: false, reason: 'Brewing slots unavailable' };
  }
  return { ok: true, reason: '' };
}

/** Player inventory stacks visible in the open container (non-empty). */
export function getInventoryStacks(screen, context = null) {
  if (!screen) return [];
  // Accept the game object too: the UI uses it as a fallback if a screen has
  // no container yet. The player inventory's 36 main slots are the source.
  if (!screen.container) {
    const inv = screen.inventory || (screen.game && screen.game.inventory);
    if (inv && Array.isArray(inv.main)) return inv.main.filter((s) => s && (s.count | 0) > 0);
    return [];
  }
  const ctx = context || getRecipeBookContext(screen);
  const container = screen.container;
  if (!ctx) return [];
  const out = [];
  for (const slot of ctx.playerSlots || []) {
    const stack = container.get(slot);
    if (stack && (stack.count | 0) > 0) out.push(stack);
  }
  return out;
}

function stacksInSlots(container, slots) {
  const out = [];
  for (const slot of slots || []) {
    const stack = container.get(slot);
    if (stack && (stack.count | 0) > 0) out.push(stack);
  }
  return out;
}

function ingredientLabel(cell, game) {
  const ref = ingredientOf(cell);
  if (!ref) return 'ingredient';
  if (typeof ref === 'string') return ref.replace(/^minecraft:/, '').replace(/_/g, ' ');
  const directLabel = cell && (cell.displayName || cell.label || (typeof cell.name === 'string' ? cell.name : ''));
  if (directLabel) return directLabel;
  if (ref.displayName || ref.label) return ref.displayName || ref.label;
  let id = null, damage = 0;
  if (Number.isFinite(ref.id)) {
    id = ref.id | 0;
    damage = Number.isFinite(ref.meta) && ref.meta >= 0 ? ref.meta | 0 : Number.isFinite(ref.damage) && ref.damage >= 0 ? ref.damage | 0 : 0;
  } else if (Array.isArray(ref.ids) && ref.ids.length) {
    id = ref.ids[0] | 0;
  } else if (Number.isFinite(ref)) {
    id = ref | 0;
  }
  if (id !== null && game && game.items && typeof game.items.displayName === 'function') {
    try {
      const name = game.items.displayName({ id, count: 1, damage });
      if (name) return String(name);
    } catch { /* fall through */ }
  }
  if (typeof ref.name === 'string' && !/^[a-z0-9_]+$/.test(ref.name)) return ref.name;
  return id !== null ? 'Item ' + id : 'ingredient';
}

function missingMessage(entry, missing, game) {
  const parts = [];
  for (const m of missing || []) {
    const cell = m && (m.ingredient !== undefined ? m.ingredient : m.ref !== undefined ? m.ref : m.req !== undefined ? m.req : m);
    const need = Number.isFinite(m && m.need) ? m.need : Number.isFinite(m && m.required) ? m.required : 1;
    const have = Number.isFinite(m && m.have) ? m.have : Number.isFinite(m && m.count) ? m.count : 0;
    const short = Number.isFinite(m && m.missing) ? m.missing : Math.max(0, (need | 0) - (have | 0));
    parts.push((short > 0 ? short : 1) + ' ' + ingredientLabel(cell, game));
  }
  return parts.length ? 'Missing: ' + parts.join(', ') : 'Missing ingredients';
}

function isRepairEntry(entry) {
  if (!entry) return false;
  if (entry.generic) return true;
  const t = recipeType(entry);
  return t.includes('repairitem') || t.includes('repair_item') || t.includes('repair');
}

// Find two damaged, single-count items of the same type for the generic repair
// recipe. Returns exact cells so placeOne picks those specific damaged items.
function repairCells(entry, stacks, game) {
  const list = (stacks || []).filter((s) => s && (s.count | 0) === 1);
  const items = game && game.items;
  for (let i = 0; i < list.length; i++) {
    const a = list[i];
    const aid = a.id | 0;
    const maxA = items && typeof items.maxDurability === 'function' ? Number(items.maxDurability(aid)) || 0 : 0;
    for (let j = i + 1; j < list.length; j++) {
      const b = list[j];
      if ((b.id | 0) !== aid) continue;
      const maxB = items && typeof items.maxDurability === 'function' ? Number(items.maxDurability(aid)) || 0 : 0;
      const damageable = maxA > 0 || maxB > 0 || (items && typeof items.maxDurability !== 'function');
      const damaged = (a.damage | 0) > 0 || (b.damage | 0) > 0;
      if (!(damageable && damaged) && !(maxA > 0 && maxB > 0)) continue;
      return [
        { ids: [aid], meta: a.damage | 0 },
        { ids: [aid], meta: b.damage | 0 },
      ];
    }
  }
  return null;
}

function checkCraft(entry, stacks, game) {
  try {
    const r = analyzeCraftability(entry, stacks, { items: game && game.items, game });
    if (r && typeof r === 'object') {
      const craftable = !!(r.craftable !== undefined ? r.craftable : r.canCraft !== undefined ? r.canCraft : r.ok);
      return { craftable, missing: Array.isArray(r.missing) ? r.missing : [] };
    }
  } catch { /* fall through to local check */ }
  return localCheck(entry, stacks, game);
}

// A small fallback check for environments where recipe-book.js cannot decide
// (for example a stub screen with no game). It never runs in the normal UI.
function localCheck(entry, stacks, game) {
  const cells = [];
  const cat = categoryOf(entry);
  if (cat === 'crafting') {
    const grid = entryGrid(entry, 3, game);
    if (grid) for (const row of grid) for (const cell of row) if (cell) cells.push(cell);
  } else {
    const refs = stationRefs(entry, { kind: cat === 'smithing' ? 'smithing' : cat === 'cooking' ? 'furnace' : 'stonecutter' }, cat);
    for (const ref of refs) if (ref) cells.push(ref);
  }
  if (!cells.length) return { craftable: false, missing: [] };
  const avail = stacks.filter((s) => s && (s.count | 0) > 0).map((s) => ({ ...s }));
  const missing = [];
  for (const cell of cells) {
    let hit = -1;
    for (let i = 0; i < avail.length; i++) {
      if (avail[i].count > 0 && stackMatches(avail[i], cell, game)) { hit = i; break; }
    }
    if (hit < 0) missing.push({ ingredient: cell, need: 1, have: 0 });
    else avail[hit].count--;
  }
  return { craftable: missing.length === 0, missing };
}

/** Ghost/ready details for a recipe and a list of inventory stacks. */
export function ghostDetails(entry, inventoryStacks, game = null) {
  const check = checkCraft(entry, inventoryStacks || [], game);
  const missing = check.missing || [];
  const ghost = !check.craftable;
  return {
    ghost,
    craftable: !ghost,
    missing,
    message: ghost ? missingMessage(entry, missing, game) : '',
  };
}

function ghostResult(entry, game, reason, missing = []) {
  const message = missing && missing.length ? missingMessage(entry, missing, game) : reason || 'Missing ingredients';
  return { applied: false, ghost: true, reason: message, message, missing: missing || [] };
}

function click(screen, slotId, button = 0, mode = 0) {
  screen.container.click(slotId, button, mode);
}

function returnCursorToPlayer(screen, ctx) {
  const inv = screen.inv || (screen.game && screen.game.inventory);
  const container = screen.container;
  if (!inv || !inv.cursor) return true;
  // Prefer an empty slot (places the whole cursor with a left click).
  for (const slot of ctx.playerSlots || []) {
    if (!container.get(slot)) {
      click(screen, slot, 0, 0);
      if (!inv.cursor) return true;
    }
  }
  // Then any matching partial stack.
  for (const slot of ctx.playerSlots || []) {
    const it = container.get(slot);
    const cur = inv.cursor;
    if (it && cur && it.id === cur.id && it.damage === cur.damage) {
      click(screen, slot, 0, 0);
      if (!inv.cursor) return true;
    }
  }
  return !inv.cursor;
}

function rollbackSlots(screen, ctx, slots) {
  returnCursorToPlayer(screen, ctx);
  for (const slot of slots || []) {
    if (screen.container.get(slot)) click(screen, slot, 0, 1);
  }
}

function findSourceSlot(container, playerSlots, cell, game) {
  for (const slot of playerSlots || []) {
    const stack = container.get(slot);
    if (stack && (stack.count | 0) > 0 && stackMatches(stack, cell, game)) return slot;
  }
  return -1;
}

/** Place one unit of cell into target from the first matching player slot,
 *  returning the rest of the stack to its source slot. */
function placeOne(screen, ctx, target, cell, game) {
  const inv = screen.inv || (screen.game && screen.game.inventory);
  const container = screen.container;
  const src = findSourceSlot(container, ctx.playerSlots, cell, game);
  if (src < 0) return { ok: false, reason: 'Missing ingredients' };
  if (container.get(target)) return { ok: false, reason: 'Target slot is not empty' };
  click(screen, src, 0, 0);
  if (!inv.cursor) return { ok: false, reason: 'Could not pick up ingredient' };
  click(screen, target, 1, 0); // right click places one
  const placed = container.get(target);
  if (!placed || !stackMatches(placed, cell, game)) {
    const hadCursor = !!inv.cursor;
    if (hadCursor) {
      // Try to put the cursor back where it came from before failing.
      if (!container.get(src)) click(screen, src, 0, 0);
      if (inv.cursor) returnCursorToPlayer(screen, ctx);
    }
    return { ok: false, reason: 'Could not place ingredient' };
  }
  if (inv.cursor) {
    if (!container.get(src)) click(screen, src, 0, 0);
    if (inv.cursor) returnCursorToPlayer(screen, ctx);
  }
  if (inv.cursor) return { ok: false, reason: 'Could not return the rest of the stack' };
  return { ok: true };
}

function applyCrafting(screen, entry, ctx, game, inv, container) {
  const size = ctx.gridSize || (ctx.kind === 'crafting_table' ? 3 : 2);
  const repair = isRepairEntry(entry) && !entry.requirements?.length;
  let grid = entryGrid(entry, size, game);
  if (!grid || !gridCellCount(grid)) {
    if (repair) {
      if (size !== 2 && size !== 3) return ghostResult(entry, game, 'Recipe does not fit this grid');
      grid = null; // built from the available items below
    } else {
      if (size === 2) {
        const big = entryGrid(entry, 3, game);
        if (big && gridCellCount(big)) return ghostResult(entry, game, 'Requires a 3x3 crafting table');
      }
      return ghostResult(entry, game, 'Special recipe: craft manually');
    }
  }

  // Existing grid items are returned to the player inventory first, so they
  // count as available ingredients and never get overwritten or lost.
  const available = [...stacksInSlots(container, ctx.playerSlots), ...stacksInSlots(container, ctx.gridSlots)];
  if (repair && !grid) {
    const cells = repairCells(entry, available, game);
    if (!cells) return ghostResult(entry, game, 'Missing ingredients', [{ need: 1, have: 0, label: 'Two damaged items of the same type' }]);
    grid = Array.from({ length: size }, () => new Array(size).fill(null));
    grid[0][0] = cells[0];
    grid[0][1] = cells[1];
  }
  const check = repair ? { craftable: true, missing: [] } : checkCraft(entry, available, game);
  if (!check.craftable) return ghostResult(entry, game, 'Missing ingredients', check.missing);

  for (const slot of ctx.gridSlots) {
    if (container.get(slot)) {
      click(screen, slot, 0, 1); // shift-click grid -> player inventory
      if (container.get(slot)) return ghostResult(entry, game, 'Inventory is full');
    }
  }
  if (inv.cursor) {
    returnCursorToPlayer(screen, ctx);
    if (inv.cursor) return ghostResult(entry, game, 'Put down the held item first');
  }

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const cell = grid[y][x];
      if (!cell) continue;
      const target = ctx.gridSlots[y * size + x];
      if (target === undefined) {
        rollbackSlots(screen, ctx, ctx.gridSlots);
        return { applied: false, ghost: false, reason: 'Recipe does not fit this grid', message: 'Recipe does not fit this grid' };
      }
      const placed = placeOne(screen, ctx, target, cell, game);
      if (!placed.ok) {
        rollbackSlots(screen, ctx, ctx.gridSlots);
        if (placed.reason === 'Missing ingredients') return ghostResult(entry, game, placed.reason);
        return { applied: false, ghost: false, reason: placed.reason, message: placed.reason };
      }
    }
  }

  const outputSlot = ctx.outputSlot !== undefined ? ctx.outputSlot : 0;
  if (!container.get(outputSlot)) {
    rollbackSlots(screen, ctx, ctx.gridSlots);
    return { applied: false, ghost: false, reason: 'Recipe did not match the grid', message: 'Recipe did not match the grid' };
  }
  return { applied: true, ghost: false, kind: 'crafting', message: 'Filled crafting grid' };
}

function applyBrewing(screen, entry, ctx, game, inv, container) {
  const reqs = (entry.requirements || []).map(ingredientOf);
  if (reqs.length < 2 || !reqs[0] || !reqs[1]) return ghostResult(entry, game, 'Recipe data unavailable for this station');
  const bottleSlots = [0, 1, 2];
  const reagentSlot = 3;
  const available = [...stacksInSlots(container, ctx.playerSlots), ...stacksInSlots(container, ctx.inputSlots)];
  const check = checkCraft(entry, available, game);
  if (!check.craftable) return ghostResult(entry, game, 'Missing ingredients', check.missing);
  if (container.get(reagentSlot)) return ghostResult(entry, game, 'Ingredient slot is not empty');
  const bottleSlot = bottleSlots.find((s) => !container.get(s));
  if (bottleSlot === undefined) return ghostResult(entry, game, 'Bottle slots are full');
  if (inv.cursor) {
    returnCursorToPlayer(screen, ctx);
    if (inv.cursor) return ghostResult(entry, game, 'Put down the held item first');
  }
  const placedBottle = placeOne(screen, ctx, bottleSlot, reqs[0], game);
  if (!placedBottle.ok) {
    rollbackSlots(screen, ctx, [bottleSlot]);
    return placedBottle.reason === 'Missing ingredients' ? ghostResult(entry, game, placedBottle.reason) : { applied: false, ghost: false, reason: placedBottle.reason, message: placedBottle.reason };
  }
  const placedReagent = placeOne(screen, ctx, reagentSlot, reqs[1], game);
  if (!placedReagent.ok) {
    rollbackSlots(screen, ctx, [bottleSlot, reagentSlot]);
    return placedReagent.reason === 'Missing ingredients' ? ghostResult(entry, game, placedReagent.reason) : { applied: false, ghost: false, reason: placedReagent.reason, message: placedReagent.reason };
  }
  return { applied: true, ghost: false, kind: 'brewing', message: 'Set brewing recipe' };
}

function applyStation(screen, entry, ctx, game, inv, container) {
  const category = categoryOf(entry);
  if (category === 'brewing') return applyBrewing(screen, entry, ctx, game, inv, container);
  const inputSlots = ctx.inputSlots || [];
  const refs = stationRefs(entry, ctx, category);
  if (!refs.length || refs.length > inputSlots.length || refs.some((r) => !r)) {
    return ghostResult(entry, game, 'Recipe data unavailable for this station');
  }

  const available = [...stacksInSlots(container, ctx.playerSlots), ...stacksInSlots(container, inputSlots)];
  const check = checkCraft(entry, available, game);
  if (!check.craftable) return ghostResult(entry, game, 'Missing ingredients', check.missing);

  for (const slot of inputSlots) {
    if (container.get(slot)) {
      click(screen, slot, 0, 1); // shift-click input -> player inventory
      if (container.get(slot)) return ghostResult(entry, game, 'Inventory is full');
    }
  }
  if (inv.cursor) {
    returnCursorToPlayer(screen, ctx);
    if (inv.cursor) return ghostResult(entry, game, 'Put down the held item first');
  }

  for (let i = 0; i < refs.length; i++) {
    const placed = placeOne(screen, ctx, inputSlots[i], refs[i], game);
    if (!placed.ok) {
      rollbackSlots(screen, ctx, inputSlots);
      if (placed.reason === 'Missing ingredients') return ghostResult(entry, game, placed.reason);
      return { applied: false, ghost: false, reason: placed.reason, message: placed.reason };
    }
  }

  if (category === 'stonecutting' && ctx.kind === 'stonecutter') {
    const input = container.get(inputSlots[0]);
    const list = stonecutterRecipesFor(input, game);
    const wantedId = (entry.recipe && entry.recipe.id) || entry.id || null;
    let index = -1;
    if (entry.recipe) index = list.indexOf(entry.recipe);
    if (index < 0 && wantedId) index = list.findIndex((r) => r && r.id === wantedId);
    if (index < 0) {
      const res = entry.result || (entry.recipe && entry.recipe.result);
      if (res) {
        index = list.findIndex((r) => r && r.result && (r.result.id | 0) === (res.id | 0) &&
          ((r.result.count | 0) || 1) === ((res.count | 0) || 1));
      }
    }
    if (index < 0) {
      rollbackSlots(screen, ctx, inputSlots);
      return { applied: false, ghost: false, reason: 'Stonecutter recipe not found', message: 'Stonecutter recipe not found' };
    }
    let selected;
    try {
      if (typeof ctx.selectRecipe === 'function') selected = ctx.selectRecipe.call(screen, index);
      else if (typeof screen.selectRecipe === 'function') selected = screen.selectRecipe(index);
      else selected = false;
    } catch { selected = false; }
    if (selected === false) {
      rollbackSlots(screen, ctx, inputSlots);
      return { applied: false, ghost: false, reason: 'Could not select the stonecutter recipe', message: 'Could not select the stonecutter recipe' };
    }
    return { applied: true, ghost: false, kind: 'stonecutter', message: 'Set stonecutter recipe' };
  }

  if (ctx.kind === 'smithing') {
    const outSlot = ctx.outputSlot !== undefined ? ctx.outputSlot : 3;
    if (!container.get(outSlot)) {
      rollbackSlots(screen, ctx, inputSlots);
      return { applied: false, ghost: false, reason: 'Smithing recipe did not match', message: 'Smithing recipe did not match' };
    }
    return { applied: true, ghost: false, kind: 'smithing', message: 'Set smithing recipe' };
  }

  const station = ctx.kind === 'blast_furnace' ? 'blast furnace' : ctx.kind === 'smoker' ? 'smoker' : ctx.kind === 'campfire' ? 'campfire' : 'furnace';
  return { applied: true, ghost: false, kind: ctx.kind, message: 'Set ' + station + ' recipe' };
}

/** Apply a recipe to the open screen: fill its grid or set its station recipe. */
export function applyRecipe(screen, entry) {
  if (!screen || !screen.container || !entry) {
    return { applied: false, ghost: true, reason: 'Recipe unavailable', message: 'Recipe unavailable', missing: [] };
  }
  const game = screen.game || {};
  const inv = screen.inv || game.inventory;
  const container = screen.container;
  const ctx = getRecipeBookContext(screen);
  if (!inv || !ctx) {
    return { applied: false, ghost: true, reason: 'Recipe unavailable', message: 'Recipe unavailable', missing: [] };
  }
  if (inv.cursor) {
    return { applied: false, ghost: true, reason: 'Put down the held item first', message: 'Put down the held item first', missing: [] };
  }
  const compat = canApplyRecipe(entry, ctx);
  if (!compat.ok) return ghostResult(entry, game, compat.reason);

  const category = categoryOf(entry);
  if (category === 'crafting') return applyCrafting(screen, entry, ctx, game, inv, container);
  return applyStation(screen, entry, ctx, game, inv, container);
}
