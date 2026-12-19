// Modern 26.3 recipe book panel.
//
// Canvas-only modal overlay used by the survival inventory, crafting table,
// furnace-family, stonecutter and smithing screens.  The pure data, action and
// layout helpers live in sibling modules so this file only owns presentation
// and input routing.  Clicks always go through the screen's normal container
// click path via recipe-book-actions.js, so the local server stays the
// authority for crafting grids and station slots.
import { TextField } from './widgets.js';
import {
  RECIPE_BOOK_CATEGORIES,
  createRecipeBookIndex,
  analyzeCraftability,
  filterEntries,
} from '../game/recipe-book.js';
import {
  getRecipeBookContext,
  canApplyRecipe,
  applyRecipe,
  ghostDetails,
  getInventoryStacks,
} from '../game/recipe-book-actions.js';
import {
  isTouchLayout,
  computeRecipeBookButton,
  computeRecipeBookLayout,
  rowIndexAt,
  keypadCharacter,
} from './recipe-book-layout.js';

const CATEGORY_ORDER = ['crafting', 'cooking', 'stonecutting', 'smithing', 'brewing'];
const CATEGORY_LABELS = {
  crafting: 'Crafting',
  cooking: 'Cooking',
  stonecutting: 'Stonecutting',
  smithing: 'Smithing',
  brewing: 'Brewing',
};
const BOOK_ICON = { id: 340, count: 1, damage: 0, nbt: null };
const recipeIndexCache = new WeakMap();
let cachedCategoryLabels = null;

function categoryLabels() {
  if (cachedCategoryLabels) return cachedCategoryLabels;
  const labels = { ...CATEGORY_LABELS };
  for (const c of RECIPE_BOOK_CATEGORIES || []) {
    if (typeof c === 'string') labels[c] = c.charAt(0).toUpperCase() + c.slice(1);
    else if (c && (c.id || c.key)) {
      const id = c.id || c.key;
      labels[id] = c.label || CATEGORY_LABELS[id] || (id.charAt(0).toUpperCase() + id.slice(1));
    }
  }
  cachedCategoryLabels = labels;
  return labels;
}

function emptyRecipeIndex() {
  const empty = { crafting: [], cooking: [], stonecutting: [], smithing: [], brewing: [] };
  return {
    categoryCounts: { crafting: 0, cooking: 0, stonecutting: 0, smithing: 0, brewing: 0 },
    byCategory: empty,
    entries: [],
    getCategory: () => [],
  };
}

function rectOf(value) {
  if (!value) return null;
  if (Array.isArray(value)) return { x: value[0], y: value[1], w: value[2], h: value[3] };
  if (typeof value === 'object' && typeof value.x === 'number' && typeof value.y === 'number') {
    const w = value.w ?? value.width ?? (value.x1 !== undefined ? value.x1 - value.x : 0);
    const h = value.h ?? value.height ?? (value.y1 !== undefined ? value.y1 - value.y : 0);
    return { x: value.x, y: value.y, w, h };
  }
  return null;
}

function hit(rect, x, y) {
  const r = rectOf(rect);
  if (!r) return false;
  return x >= r.x && y >= r.y && x < r.x + r.w && y < r.y + r.h;
}

function normalizeResult(result) {
  if (typeof result === 'boolean') return result;
  if (!result || typeof result !== 'object') return !!result;
  if (typeof result.craftable === 'boolean') return result.craftable;
  if (typeof result.ok === 'boolean') return result.ok;
  if (Array.isArray(result.missing)) return result.missing.length === 0;
  return !!result;
}

function ghostText(detail, fallback = 'Missing ingredients') {
  if (typeof detail === 'string' && detail) return detail;
  if (detail && typeof detail === 'object') {
    for (const key of ['text', 'message', 'reason', 'missingText', 'summary']) {
      if (typeof detail[key] === 'string' && detail[key]) return detail[key];
    }
    if (Array.isArray(detail.missing) && detail.missing.length) {
      const parts = detail.missing.map((m) => {
        if (typeof m === 'string') return m;
        if (!m || typeof m !== 'object') return '';
        const name = m.name || m.label || m.displayName || (m.ingredient && (m.ingredient.name || m.ingredient.label));
        const need = m.need !== undefined ? m.need : m.required;
        const have = m.have !== undefined ? m.have : 0;
        if (name) return need !== undefined ? `${Math.max(0, need - have)} ${name}` : String(name);
        return '';
      }).filter(Boolean);
      if (parts.length) return 'Missing ' + parts.join(', ');
    }
  }
  return fallback;
}

// ------------------------------------------------------------------ UI class

export class RecipeBookUI {
  constructor(screen) {
    this.screen = screen;
    this.game = screen.game;
    this.isOpen = false;
    this._everOpened = false;
    this.category = 'crafting';
    this.page = 0;
    this.craftableOnly = false;
    this.selectedKey = null;
    this.status = '';
    this.keypadOpen = false;
    this.index = null;
    this.filtered = [];
    this._craftability = new Map();
    this._notApplicable = new Map();
    this._stacks = [];
    this._inventorySig = '';
    this._layout = null;
    this._lastPageSize = 1;
    this._ctx = null;
    this._ctxSet = false;
    this._nameCache = new Map();
    this._nameForFn = (stack) => this._nameFor(stack);
    this._filterVersion = 0;
    this._layoutCache = null;
    this._layoutKey = '';
    this._rowCacheKey = '';
    this._rowModels = [];
    this._labels = categoryLabels();

    this.searchField = new TextField(0, 0, 120, 10, {
      maxLength: 40,
      background: false,
      focused: false,
      onChange: () => this._onSearchChange(),
    });
    this.searchField.textColor = 0xfff2f2f2;
  }

  // ---------------------------------------------------------------- state

  _ensureIndex() {
    if (this.index) return this.index;
    let data = null;
    try { data = this.game && this.game.assets && this.game.assets.data; } catch { data = null; }
    if (data && typeof data === 'object' && recipeIndexCache.has(data)) {
      this.index = recipeIndexCache.get(data);
      return this.index;
    }
    let built = null;
    try {
      built = createRecipeBookIndex(data || {}, {
        nameFor: this._nameForFn,
      });
    } catch (e) {
      built = null;
    }
    if (!built) built = emptyRecipeIndex();
    if (data && typeof data === 'object') recipeIndexCache.set(data, built);
    this.index = built;
    return built;
  }

  _nameFor(stack) {
    if (!stack) return '';
    const id = stack.id;
    const damage = stack.damage !== undefined ? stack.damage
      : (stack.meta !== undefined ? stack.meta : 0);
    const cacheKey = `${id}|${damage}`;
    const cached = this._nameCache.get(cacheKey);
    if (cached !== undefined) return cached;
    let name = '';
    try {
      if (this.game && this.game.items && typeof this.game.items.displayName === 'function') {
        const got = this.game.items.displayName(stack);
        if (got) name = String(got);
      }
    } catch { /* item table not ready */ }
    if (!name) name = typeof id === 'number' ? 'Item ' + id : '';
    this._nameCache.set(cacheKey, name);
    return name;
  }

  _recipeContext() {
    let ctx = null;
    try { ctx = getRecipeBookContext(this.screen); } catch { ctx = null; }
    if (!ctx) {
      try { ctx = this.screen && this.screen.recipeBookContext ? this.screen.recipeBookContext() : null; } catch { ctx = null; }
    }
    return ctx;
  }

  _inventoryStacks() {
    let stacks = null;
    try { stacks = getInventoryStacks(this.screen); } catch { stacks = null; }
    if (stacks && !Array.isArray(stacks) && Array.isArray(stacks.stacks)) stacks = stacks.stacks;
    if (!Array.isArray(stacks)) {
      try { stacks = getInventoryStacks(this.game); } catch { stacks = null; }
      if (stacks && !Array.isArray(stacks) && Array.isArray(stacks.stacks)) stacks = stacks.stacks;
    }
    if (!Array.isArray(stacks)) {
      try { stacks = this.game.inventory.main; } catch { stacks = []; }
    }
    stacks = Array.isArray(stacks) ? stacks.slice() : [];
    // The actions layer returns existing grid/station input items before
    // filling, so they count as available ingredients for the row state too.
    const ctx = this._recipeContext();
    const container = this.screen && this.screen.container;
    if (ctx && container && typeof container.get === 'function') {
      const slots = [...(ctx.gridSlots || []), ...(ctx.inputSlots || [])];
      for (const slot of slots) {
        try {
          const s = container.get(slot);
          if (s && (s.count | 0) > 0) stacks.push(s);
        } catch { /* ignore */ }
      }
    }
    return stacks;
  }

  _signature(stacks) {
    let sig = '';
    for (const s of stacks) {
      if (s && (s.count | 0) > 0) sig += `${s.id | 0}:${s.damage | 0}:${s.count | 0},`;
    }
    return sig;
  }

  _entryKey(entry, i = 0) {
    return entry && (entry.key || entry.id || entry.name || String(i));
  }

  _stateFor(entry) {
    const key = this._entryKey(entry);
    if (this._notApplicable.has(key)) {
      return { ready: this._craftability.get(key) !== false, reason: this._notApplicable.get(key) || '' };
    }
    if (!this._stacks) this._stacks = this._inventoryStacks();
    if (!this._ctxSet) {
      this._ctx = this._recipeContext();
      this._ctxSet = true;
    }
    let ingredientsReady = true;
    try { ingredientsReady = normalizeResult(analyzeCraftability(entry, this._stacks, { items: this.game && this.game.items })); } catch { ingredientsReady = true; }
    let compat = { ok: true, reason: '' };
    try { compat = canApplyRecipe(entry, this._ctx) || { ok: false, reason: 'Recipe unavailable' }; } catch { compat = { ok: false, reason: 'Recipe unavailable' }; }
    const ready = ingredientsReady && compat.ok;
    const reason = compat.ok ? '' : (compat.reason || 'Requires another station');
    this._craftability.set(key, ready);
    this._notApplicable.set(key, reason);
    return { ready, reason };
  }

  _isCraftable(entry) {
    return this._stateFor(entry).ready;
  }

  _refresh() {
    const idx = this._ensureIndex();
    const stacks = this._inventoryStacks();
    this._stacks = stacks;
    this._inventorySig = this._signature(stacks);
    this._craftability = new Map();
    this._notApplicable = new Map();
    const ctx = this._recipeContext();
    this._ctx = ctx;
    this._ctxSet = true;
    let entries = [];
    const opts = {
      category: this.category,
      query: this.searchField ? this.searchField.text : '',
      craftableOnly: false,
      inventory: stacks,
      nameFor: this._nameForFn,
    };
    try {
      entries = filterEntries(idx, opts);
    } catch {
      entries = null;
    }
    if (!Array.isArray(entries)) {
      let source = idx && idx.byCategory && idx.byCategory[this.category];
      if (!Array.isArray(source) && idx && typeof idx.getCategory === 'function') {
        try { source = idx.getCategory(this.category); } catch { source = null; }
      }
      if (!Array.isArray(source)) {
        source = (idx && idx.entries) || [];
        source = source.filter((e) => !e.category || e.category === this.category);
      }
      const q = String(opts.query || '').trim().toLowerCase();
      entries = q ? source.filter((e) => {
        const hay = `${e.title || ''} ${e.id || ''} ${e.type || ''} ${e.subtitle || ''}`.toLowerCase().replace(/[_:/]+/g, ' ');
        return hay.includes(q);
      }) : source.slice();
    }
    // Craftability and station applicability are lazy (see _stateFor) so only
    // the visible rows, the selected row and craftable-only filtering pay for
    // them. The row badge, ghost click and craftable-only filter still agree
    // with applyRecipe because every path uses the same _stateFor result.
    let filtered;
    if (this.craftableOnly) {
      filtered = [];
      for (const entry of entries) {
        if (this._stateFor(entry).ready) filtered.push(entry);
      }
    } else {
      filtered = entries;
    }
    this.filtered = filtered;
    this._filterVersion = (this._filterVersion | 0) + 1;
    this._rowCacheKey = '';
    this._rowModels = [];
    if (this.selectedKey && !filtered.some((e) => this._entryKey(e) === this.selectedKey)) {
      // Keep a ghost selection visible only while it is still in the list;
      // it is cleared by category/search changes anyway.
    }
    const pages = this._pageCount();
    if (this.page >= pages) this.page = pages - 1;
    if (this.page < 0) this.page = 0;
    this._clampPage();
  }

  _clampPage() {
    const pages = this._pageCount();
    if (this.page >= pages) this.page = pages - 1;
    if (this.page < 0) this.page = 0;
    return this.page;
  }

  _pageCount() {
    const size = Math.max(1, this._lastPageSize || 1);
    return Math.max(1, Math.ceil(this.filtered.length / size));
  }

  _onSearchChange() {
    this.page = 0;
    if (this.isOpen) this._refresh();
  }

  _contextCategory() {
    let ctx = null;
    try { ctx = getRecipeBookContext(this.screen); } catch { ctx = null; }
    if (!ctx) {
      try { ctx = this.screen.recipeBookContext ? this.screen.recipeBookContext() : null; } catch { ctx = null; }
    }
    const kind = ctx && (ctx.kind || ctx.station || ctx.type);
    if (!kind) return 'crafting';
    if (kind === 'furnace' || kind === 'blast_furnace' || kind === 'smoker' || kind === 'campfire') return 'cooking';
    if (kind === 'stonecutter') return 'stonecutting';
    if (kind === 'smithing' || kind === 'smithing_table') return 'smithing';
    if (kind === 'brewing' || kind === 'brewing_stand' || kind === 'brewing_table') return 'brewing';
    return 'crafting';
  }

  // ---------------------------------------------------------------- public API

  openBook() {
    this._ensureIndex();
    if (!this._everOpened) {
      this.category = this._contextCategory();
      this._everOpened = true;
    }
    this.isOpen = true;
    this.keypadOpen = false;
    this.searchField.focused = false;
    this.status = '';
    this._refresh();
    let total = 0;
    if (this.index && this.index.categoryCounts) {
      const c = this.index.categoryCounts;
      total = (c.crafting | 0) + (c.cooking | 0) + (c.stonecutting | 0) + (c.smithing | 0) + (c.brewing | 0);
    } else if (this.index && Array.isArray(this.index.entries)) {
      total = this.index.entries.length;
    }
    if (!total) {
      this.status = 'No recipe data';
    }
  }

  closeBook() {
    this.isOpen = false;
    this.keypadOpen = false;
    this.searchField.focused = false;
    return true;
  }

  toggle() {
    if (this.isOpen) return this.closeBook();
    this.openBook();
    return false;
  }

  _layoutNow() {
    let touch = false;
    try { touch = !!isTouchLayout(this.game); } catch { touch = false; }
    const key = `${this.screen.width}|${this.screen.height}|${this.screen.guiLeft}|${this.screen.guiTop}|${this.screen.xSize}|${this.screen.ySize}|${touch ? 1 : 0}|${this.keypadOpen ? 1 : 0}`;
    let layout = this._layoutCache && this._layoutCache.key === key ? this._layoutCache.layout : null;
    if (!layout) {
      layout = computeRecipeBookLayout({
        width: this.screen.width,
        height: this.screen.height,
        guiLeft: this.screen.guiLeft,
        guiTop: this.screen.guiTop,
        xSize: this.screen.xSize,
        ySize: this.screen.ySize,
        touch,
        keypadOpen: this.keypadOpen,
      });
      this._layoutCache = { key, layout };
      this._layoutKey = key;
      this._rowCacheKey = '';
      this._rowModels = [];
    }
    this._layout = layout;
    const rows = layout && (layout.rows || layout.rowRects);
    const rowH = (layout && layout.rowHeight) || (rows && rows[0] && rows[0].h) || 24;
    const list = layout && (layout.list || layout.listArea);
    const rowsVisible = (layout && layout.rowsVisible) || (rows && rows.length)
      || (list ? Math.max(1, Math.floor(list.h / rowH)) : 1);
    this._lastPageSize = Math.max(1, rowsVisible | 0);
    return layout;
  }

  _buttonRect() {
    let touch = false;
    try { touch = !!isTouchLayout(this.game); } catch { touch = false; }
    const opts = {
      width: this.screen.width,
      height: this.screen.height,
      guiLeft: this.screen.guiLeft,
      guiTop: this.screen.guiTop,
      xSize: this.screen.xSize,
      ySize: this.screen.ySize,
      touch,
    };
    let rect = null;
    try {
      rect = rectOf(computeRecipeBookButton(opts));
    } catch { rect = null; }
    if (rect && Number.isFinite(rect.x) && Number.isFinite(rect.y) && rect.w > 0 && rect.h > 0) return rect;
    const w = touch ? 74 : 62, h = touch ? 30 : 18;
    return { x: this.screen.guiLeft + this.screen.xSize - w, y: Math.max(2, this.screen.guiTop - h - 2), w, h };
  }

  mouseDownButton(mx, my) {
    if (this.isOpen) return false;
    const rect = this._buttonRect();
    if (!hit(rect, mx, my)) return false;
    this._sound();
    this.openBook();
    return true;
  }

  // ---------------------------------------------------------------- rendering

  _sound() {
    try { this.game.sound.playUi('gui.button.press', 1); } catch { /* silent */ }
  }

  _drawItem(gui, stack, x, y, overlay = false) {
    if (!stack || typeof stack.id !== 'number') return;
    try {
      if (this.game.itemRenderer && typeof this.game.itemRenderer.drawItem === 'function') {
        this.game.itemRenderer.drawItem(gui, stack, x, y, overlay);
      }
    } catch { /* renderer may not be ready in tests */ }
  }

  _drawPanelButton(gui, rect, label, opts = {}) {
    const r = rectOf(rect);
    if (!r || r.w <= 0 || r.h <= 0) return;
    const x = Math.floor(r.x), y = Math.floor(r.y), w = Math.floor(r.w), h = Math.floor(r.h);
    const active = !!opts.active;
    const disabled = !!opts.disabled;
    const danger = !!opts.danger;
    const fill = danger ? 0xff3b2426 : active ? 0xff42566b : disabled ? 0xff1b1d21 : 0xff303845;
    const border = danger ? 0xff7c4c4c : active ? 0xff9ecbff : disabled ? 0xff333840 : 0xff5c6b7c;
    gui.rect(x, y, x + w, y + h, border);
    gui.rect(x + 1, y + 1, x + w - 1, y + h - 1, fill);
    if (w > 2 && h > 2) gui.rect(x + 1, y + 1, x + w - 1, y + 2, active ? 0x40ffffff : 0x18ffffff);
    const color = disabled ? 0xff707780 : danger ? 0xffffd6d6 : active ? 0xffffffff : 0xffe4e9ef;
    const text = String(label == null ? '' : label);
    let shown = text;
    const maxW = Math.max(1, w - 6);
    try {
      if (gui.textWidth(shown) > maxW && gui.font && gui.font.trimToWidth) shown = gui.font.trimToWidth(shown, maxW);
    } catch { /* keep text */ }
    const ty = y + Math.floor((h - 8) / 2);
    gui.textCentered(shown, x + Math.floor(w / 2), ty, color, true);
  }

  _panelButtonLabel(width, full, short) {
    return width >= 44 ? full : short;
  }

  renderButton(gui, mx, my) {
    if (this.isOpen) return;
    const rect = this._buttonRect();
    if (!rect) return;
    const x = Math.floor(rect.x), y = Math.floor(rect.y);
    const w = Math.max(1, Math.floor(rect.w)), h = Math.max(1, Math.floor(rect.h));
    const over = hit(rect, mx, my);
    gui.rect(x, y, x + w, y + h, over ? 0xffa9c5e8 : 0xff6f8aa8);
    gui.rect(x + 1, y + 1, x + w - 1, y + h - 1, over ? 0xff35485e : 0xff263545);
    gui.rect(x + 1, y + 1, x + w - 1, y + 2, 0x28ffffff);
    const label = 'Recipe Book';
    let labelW = 0;
    try { labelW = gui.textWidth(label); } catch { labelW = label.length * 6; }
    // Only add the book icon when the full label still fits beside it.
    const withIcon = h >= 24 && w >= 16 + labelW + 12;
    let tx = x + Math.floor(w / 2);
    if (withIcon) {
      this._drawItem(gui, BOOK_ICON, x + 5, y + Math.floor((h - 16) / 2), false);
      tx = x + 5 + 16 + Math.floor((w - 21) / 2);
    }
    let shown = label;
    const maxW = Math.max(1, w - (withIcon ? 25 : 8));
    try {
      if (gui.textWidth(shown) > maxW && gui.font && gui.font.trimToWidth) shown = gui.font.trimToWidth(shown, maxW);
    } catch { /* keep */ }
    gui.textCentered(shown, tx, y + Math.floor((h - 8) / 2), 0xfff4f7fb, true);
  }

  render(gui, mx, my) {
    if (!this.isOpen) return;
    const layout = this._layoutNow();
    if (!layout || !layout.panel) return;
    const stacks = this._inventoryStacks();
    const sig = this._signature(stacks);
    if (sig !== this._inventorySig) this._refresh();
    this._clampPage();

    const P = layout.panel;
    const labels = this._labels || (this._labels = categoryLabels());
    const touch = (() => { try { return !!isTouchLayout(this.game); } catch { return false; } })();
    const closeRect = rectOf(layout.close || layout.closeButton);
    const tabs = Array.isArray(layout.tabs) ? layout.tabs : [];
    const searchRect = rectOf(layout.search || layout.searchBox);
    const clearRect = rectOf(layout.clearSearch || layout.clear || layout.searchClear);
    const keypadToggle = rectOf(layout.keypadToggle || layout.keypadButton);
    const toggleRect = rectOf(layout.craftableToggle || layout.toggle || layout.craftableOnly);
    const listRect = rectOf(layout.list || layout.listArea) || { x: P.x + 8, y: P.y + 100, w: P.w - 16, h: 80 };
    const statusRect = rectOf(layout.status || layout.statusBar);
    const prevRect = rectOf(layout.prev || layout.pagePrev || layout.prevPage);
    const nextRect = rectOf(layout.next || layout.pageNext || layout.nextPage);
    const pageRect = rectOf(layout.pageLabel || layout.pagerLabel);
    const rows = layout.rows || layout.rowRects || null;
    const rowH = layout.rowHeight || (rows && rows[0] && rows[0].h) || (touch ? 30 : 20);
    const rowsVisible = Math.max(1, this._lastPageSize || (rows ? rows.length : Math.floor(listRect.h / rowH)));
    const keypad = layout.keypad || null;
    const keypadKeys = keypad && (keypad.keys || keypad.buttons) || layout.keypadKeys || [];

    // Modal dimmer and layered dark panel.
    gui.rect(0, 0, gui.width, gui.height, 0xb4000000);
    gui.rect(P.x - 2, P.y - 2, P.x + P.w + 2, P.y + P.h + 2, 0xff0b0d11);
    gui.rect(P.x, P.y, P.x + P.w, P.y + P.h, 0xff343b47);
    gui.rect(P.x + 1, P.y + 1, P.x + P.w - 1, P.y + P.h - 1, 0xff20252d);
    const headerH = closeRect && closeRect.h > 0
      ? Math.max(18, closeRect.y - P.y + closeRect.h)
      : Math.min(26, Math.max(18, (tabs[0] && tabs[0].y ? tabs[0].y - P.y : 22)));
    gui.rect(P.x + 1, P.y + 1, P.x + P.w - 1, P.y + headerH, 0xff181c23);
    gui.rect(P.x + 6, P.y + headerH - 1, P.x + P.w - 6, P.y + headerH, 0xff4e6075);

    // Title.
    const titlePos = rectOf(layout.title) || { x: P.x + 8, y: P.y + Math.floor((headerH - 8) / 2), w: 0, h: 0 };
    const titleY = titlePos.y != null ? titlePos.y : P.y + Math.floor((headerH - 8) / 2);
    const headerCenterY = P.y + Math.floor(headerH / 2);
    let titleX = titlePos.x != null ? titlePos.x : P.x + 8;
    if (headerH >= 20) {
      this._drawItem(gui, BOOK_ICON, titleX, headerCenterY - 8, false);
      titleX += 20;
      gui.text('Recipe Book', titleX, headerCenterY - 4, 0xfffff0c8, true);
    } else {
      gui.text('Recipe Book', titleX, titleY, 0xfffff0c8, true);
    }
    if (closeRect) {
      this._drawPanelButton(gui, closeRect, 'X', { danger: true });
    }

    // Category tabs.
    for (const tab of tabs) {
      const r = rectOf(tab);
      if (!r || r.w <= 0 || r.h <= 0 || tab.hidden) continue;
      const id = tab.id || tab.category || tab.key;
      const label = labels[id] || tab.label || id || '';
      this._drawPanelButton(gui, r, label, { active: id === this.category });
      if (id === this.category) {
        gui.rect(r.x + 3, r.y + r.h - 2, r.x + r.w - 3, r.y + r.h, 0xfff0c674);
      }
    }

    // Search box and its buttons.
    if (searchRect) {
      const focused = !!this.searchField.focused;
      gui.rect(searchRect.x, searchRect.y, searchRect.x + searchRect.w, searchRect.y + searchRect.h, focused ? 0xff8fb8e6 : 0xff556170);
      gui.rect(searchRect.x + 1, searchRect.y + 1, searchRect.x + searchRect.w - 1, searchRect.y + searchRect.h - 1, 0xff12161c);
      const padX = 6;
      this.searchField.x = Math.floor(searchRect.x + padX);
      this.searchField.w = Math.max(8, Math.floor(searchRect.w - padX * 2));
      this.searchField.h = 10;
      this.searchField.y = Math.floor(searchRect.y + (searchRect.h - 8) / 2);
      this.searchField.cursorCounter = (this.searchField.cursorCounter + 1) % 40;
      if (!this.searchField.text && !focused) {
        const ph = 'Search recipes';
        let shown = ph;
        try {
          if (gui.textWidth(shown) > this.searchField.w && gui.font && gui.font.trimToWidth) shown = gui.font.trimToWidth(shown, this.searchField.w);
        } catch { /* keep */ }
        gui.text(shown, this.searchField.x, this.searchField.y, 0xff8892a0, false);
      } else {
        this.searchField.render(gui);
      }
    }
    if (clearRect) {
      this._drawPanelButton(gui, clearRect, this._panelButtonLabel(clearRect.w, 'Clear', 'X'), {});
    }
    if (keypadToggle && keypadToggle.w > 0 && keypadToggle.h > 0) {
      this._drawPanelButton(gui, keypadToggle, this.keypadOpen ? 'Hide' : 'Keys', { active: this.keypadOpen });
    }

    // Craftable-only toggle.
    if (toggleRect && toggleRect.w > 0 && toggleRect.h > 0) {
      const label = 'Craftable only: ' + (this.craftableOnly ? 'ON' : 'OFF');
      this._drawPanelButton(gui, toggleRect, label, { active: this.craftableOnly });
      if (this.craftableOnly) {
        gui.rect(toggleRect.x + 3, toggleRect.y + toggleRect.h - 2, toggleRect.x + toggleRect.w - 3, toggleRect.y + toggleRect.h, 0xff8fd19e);
      }
    }

    // Recipe rows: draw only the rowsVisible rows on this page. The row
    // presentation (trimmed text, state badge, rects) is cached and reused
    // until the page, list, selection, layout or inventory changes.
    const rowKey = `${this._filterVersion}|${this.page}|${rowsVisible}|${this._layoutKey}|${this.selectedKey || ''}|${this._inventorySig}`;
    if (this._rowCacheKey !== rowKey || !this._rowModels) {
      const models = [];
      const start = this.page * rowsVisible;
      const limit = Math.min(this.filtered.length, start + rowsVisible);
      for (let index = start; index < limit; index++) {
        const i = index - start;
        const entry = this.filtered[index];
        const row = (rows && rows[i]) ? rows[i] : { x: listRect.x, y: listRect.y + i * rowH, w: listRect.w, h: rowH };
        const rx = Math.floor(row.x), ry = Math.floor(row.y), rw = Math.floor(row.w), rh = Math.floor(row.h);
        const key = this._entryKey(entry);
        const selected = key === this.selectedKey;
        const craftable = this._isCraftable(entry);
        const iconX = rx + (rh >= 28 ? 7 : 5);
        const iconY = ry + Math.floor((rh - 16) / 2);
        const stack = entry.result;
        const stateText = craftable ? 'Craft' : 'Ghost';
        const stateColor = craftable ? 0xff93d6a3 : 0xffb58d8d;
        let stateW = 0;
        try { stateW = gui.textWidth(stateText); } catch { stateW = 30; }
        const textX = iconX + 20;
        const maxTextW = Math.max(12, rx + rw - textX - stateW - 12);
        const title = entry.title || this._nameFor(stack) || entry.id || 'Recipe';
        const subtitle = entry.subtitle || entry.station || entry.type || '';
        const titleColor = selected ? 0xffffffff : craftable ? 0xffeef2f7 : 0xff8c95a3;
        const subColor = selected ? 0xffc7d6e6 : 0xff8b97a7;
        let shownTitle = String(title);
        try {
          if (gui.textWidth(shownTitle) > maxTextW && gui.font && gui.font.trimToWidth) shownTitle = gui.font.trimToWidth(shownTitle, maxTextW);
        } catch { /* keep */ }
        const hasSub = rh >= 28 && !!subtitle;
        let shownSub = '';
        if (hasSub) {
          shownSub = String(subtitle);
          const subMax = Math.max(8, rw - (textX - rx) - 8);
          try {
            if (gui.textWidth(shownSub) > subMax && gui.font && gui.font.trimToWidth) shownSub = gui.font.trimToWidth(shownSub, subMax);
          } catch { /* keep */ }
        }
        models.push({
          i, rx, ry, rw, rh, selected, craftable, iconX, iconY, stack,
          stateText, stateColor, textX, titleColor, subColor, shownTitle,
          shownSub, hasSub,
          sx: rx + rw - stateW - 6,
          sy: rh >= 28 ? ry + 9 : ry + Math.floor((rh - 8) / 2),
        });
      }
      this._rowModels = models;
      this._rowCacheKey = rowKey;
    }
    if (!this._rowModels.length) {
      const msg = this.filtered.length ? 'No recipes on this page' : 'No recipes match';
      gui.textCentered(msg, listRect.x + Math.floor(listRect.w / 2), listRect.y + Math.floor(listRect.h / 2) - 4, 0xffa8b2c0, false);
    }
    for (const m of this._rowModels) {
      const { i, rx, ry, rw, rh, selected, craftable, iconX, iconY, stack, stateText, stateColor, textX, titleColor, subColor, shownTitle, shownSub, hasSub, sx, sy } = m;
      if (selected) {
        gui.rect(rx, ry, rx + rw, ry + rh, 0xff738fae);
        gui.rect(rx + 1, ry + 1, rx + rw - 1, ry + rh - 1, 0xff35475d);
      } else {
        gui.rect(rx, ry, rx + rw, ry + rh, i % 2 ? 0xff1b2028 : 0xff1e242d);
      }
      if (selected) gui.rect(rx + 1, ry + 1, rx + 3, ry + rh - 1, 0xfff0c674);
      this._drawItem(gui, stack, iconX, iconY, true);
      if (hasSub) {
        gui.text(shownTitle, textX, ry + 4, titleColor, true);
        gui.text(shownSub, textX, ry + 15, subColor, false);
      } else {
        gui.text(shownTitle, textX, ry + Math.floor((rh - 8) / 2), titleColor, true);
      }
      gui.text(stateText, sx, sy, stateColor, true);
      if (!craftable) {
        // Ghost recipe: muted icon/title and no "Craft" cue. No hover needed.
        gui.rect(rx + 1, ry + 1, rx + rw - 1, ry + rh - 1, 0x28000000);
      }
    }

    // Pager controls are always visible (touch has no hover or wheel).
    const pages = this._pageCount();
    const showPrev = prevRect && prevRect.w > 0 && prevRect.h > 0;
    const showNext = nextRect && nextRect.w > 0 && nextRect.h > 0;
    if (showPrev) this._drawPanelButton(gui, prevRect, this._panelButtonLabel(prevRect.w, 'Prev', '<'), { disabled: this.page <= 0 });
    if (showNext) this._drawPanelButton(gui, nextRect, this._panelButtonLabel(nextRect.w, 'Next', '>'), { disabled: this.page >= pages - 1 });
    const pagerText = `Page ${this.page + 1}/${pages}`;
    let pagerX = P.x + 8, pagerMaxW = Math.max(20, P.w - 16), pagerY = listRect.y + listRect.h + 2;
    if (pageRect && pageRect.w > 0 && pageRect.h > 0) {
      pagerX = pageRect.x;
      pagerMaxW = Math.max(8, pageRect.w);
      pagerY = pageRect.y + Math.floor((pageRect.h - 8) / 2);
    } else if (showPrev && showNext) {
      pagerX = prevRect.x + prevRect.w + 4;
      pagerMaxW = Math.max(20, nextRect.x - pagerX - 4);
      pagerY = prevRect.y + Math.floor((prevRect.h - 8) / 2);
    }
    if (!pageRect || pageRect.w > 0) {
      let shownPager = pagerText;
      try {
        if (gui.textWidth(shownPager) > pagerMaxW && gui.font && gui.font.trimToWidth) shownPager = gui.font.trimToWidth(shownPager, pagerMaxW);
      } catch { /* keep */ }
      gui.text(shownPager, pagerX, pagerY, 0xffc5cedb, false);
    }

    // Status / detail line.
    if (statusRect && statusRect.w > 0 && statusRect.h > 0) {
      let status = this.status;
      if (!status && this.selectedKey) {
        const sel = this.filtered.find((e) => this._entryKey(e) === this.selectedKey);
        if (sel) status = sel.title || '';
      }
      if (!status) status = `${this.filtered.length} recipes - tap one to fill its station or show a ghost recipe.`;
      let shown = status;
      try {
        if (gui.textWidth(shown) > statusRect.w && gui.font && gui.font.trimToWidth) shown = gui.font.trimToWidth(shown, statusRect.w);
      } catch { /* keep */ }
      const ghost = /^Ghost/i.test(shown) || !!(this.selectedKey && this.filtered.find((e) => this._entryKey(e) === this.selectedKey && !this._isCraftable(e)) && !/^(Filled|Set|Recipe)/i.test(shown));
      gui.text(shown, statusRect.x, statusRect.y + Math.floor((Math.max(8, statusRect.h) - 8) / 2), ghost ? 0xffd7a8a8 : 0xffc8d3df, false);
    }

    // On-screen touch keyboard for the search box.
    if (keypad && Array.isArray(keypadKeys) && keypadKeys.length) {
      if (keypad.w && keypad.h) {
        gui.rect(keypad.x - 1, keypad.y - 1, keypad.x + keypad.w + 1, keypad.y + keypad.h + 1, 0xff0c0f14);
        gui.rect(keypad.x, keypad.y, keypad.x + keypad.w, keypad.y + keypad.h, 0xff151a21);
      }
      for (const key of keypadKeys) {
        const kr = rectOf(key);
        if (!kr) continue;
        const label = key.label != null ? String(key.label) : '';
        const code = key.code || key.id || key.value || label;
        const isDone = /^(Done|Enter|Close)$/i.test(code) || /^done$/i.test(label);
        this._drawPanelButton(gui, kr, label, { active: isDone });
      }
    }
  }

  // ---------------------------------------------------------------- input

  _rowAt(layout, mx, my) {
    let idx = null;
    try { idx = rowIndexAt(layout, mx, my); } catch { idx = null; }
    if (idx && typeof idx === 'object') idx = idx.index ?? idx.row ?? idx.idx ?? null;
    if (Number.isInteger(idx) && idx >= 0) return idx;
    if (typeof idx === 'number' && idx >= 0) return idx;
    // Fallback for layouts that expose rects without the helper's shape.
    const rows = layout && (layout.rows || layout.rowRects);
    if (Array.isArray(rows)) {
      for (let i = 0; i < rows.length; i++) if (hit(rectOf(rows[i]), mx, my)) return i;
    }
    const list = rectOf(layout && (layout.list || layout.listArea));
    if (list) {
      const rowH = (layout && layout.rowHeight) || 24;
      if (mx >= list.x && mx < list.x + list.w && my >= list.y && my < list.y + list.h) {
        const i = Math.floor((my - list.y) / rowH);
        if (i >= 0 && i < this._lastPageSize) return i;
      }
    }
    return null;
  }

  _keypadKeyAt(layout, mx, my) {
    const kp = layout && layout.keypad;
    if (!kp) return null;
    const keys = kp.keys || kp.buttons || layout.keypadKeys || [];
    for (const key of keys) {
      const r = rectOf(key);
      if (r && hit(r, mx, my)) return key;
    }
    return null;
  }

  _pressKeypadKey(key) {
    if (!key) return false;
    const label = key.label != null ? String(key.label) : '';
    const code = key.code || key.id || key.value || label;
    let ch = '';
    try { ch = keypadCharacter(code, label); } catch { ch = ''; }
    if (/^(Done|Enter|Close|Escape)$/i.test(code) || /^(done|ok|hide)$/i.test(label)) {
      this.keypadOpen = false;
      this.searchField.focused = false;
      return true;
    }
    if (/^(Backspace|Back|Del|Delete|⌫)$/i.test(code) || /^(del|back|backspace|⌫)$/i.test(label)) {
      this.searchField.deleteChars(-1);
      return true;
    }
    if (/^(Clear|ClearSearch)$/i.test(code) || /^clear$/i.test(label)) {
      this.searchField.setText('');
      return true;
    }
    if (/^(Space|KeySpace)$/i.test(code) || /^space$/i.test(label) || label === ' ') {
      this.searchField.insert(' ');
      return true;
    }
    if (typeof ch === 'string' && ch.length === 1 && ch >= ' ' && ch !== '\u007f') {
      this.searchField.insert(ch);
      return true;
    }
    // Letter code fallback, e.g. KeyQ.
    if (/^Key[A-Z]$/.test(code)) {
      this.searchField.insert(code.slice(3).toLowerCase());
      return true;
    }
    if (/^[A-Za-z0-9]$/.test(label)) {
      this.searchField.insert(label.toLowerCase());
      return true;
    }
    return true;
  }

  _blurSearch(closeKeypad = true) {
    if (this.searchField) this.searchField.focused = false;
    if (closeKeypad) this.keypadOpen = false;
  }

  _activateEntry(entry) {
    if (!entry) return;
    this.selectedKey = this._entryKey(entry);
    const stacks = this._inventoryStacks();
    const ctx = this._recipeContext();
    let compat = { ok: true, reason: '' };
    try { compat = canApplyRecipe(entry, ctx) || { ok: false, reason: 'Recipe unavailable' }; } catch { compat = { ok: false, reason: 'Recipe unavailable' }; }
    if (!compat.ok) {
      this._craftability.set(this.selectedKey, false);
      this._notApplicable.set(this.selectedKey, compat.reason || 'Requires another station');
      this.status = 'Ghost recipe: ' + (compat.reason || 'Requires another station');
      return;
    }
    let craftable = true;
    try { craftable = normalizeResult(analyzeCraftability(entry, stacks, { items: this.game && this.game.items })); } catch { craftable = this._isCraftable(entry); }
    this._craftability.set(this.selectedKey, craftable);
    if (!craftable) {
      let detail = null;
      try { detail = ghostDetails(entry, stacks); } catch { detail = null; }
      const msg = ghostText(detail, 'Missing ingredients');
      this.status = /^Ghost\b/i.test(msg) ? msg : 'Ghost recipe: ' + msg;
      return;
    }
    let res = null;
    try {
      res = applyRecipe(this.screen, entry);
    } catch (e) {
      res = { applied: false, ghost: true, reason: (e && e.message) || 'Could not apply recipe' };
    }
    if (res && res.applied) {
      this.status = res.message || 'Recipe applied';
      this._sound();
      this._refresh();
      return;
    }
    let detail = res && (res.reason || res.message);
    if (!detail) {
      try { detail = ghostDetails(entry, stacks); } catch { detail = null; }
    }
    const msg = ghostText(detail, 'Not craftable here');
    this.status = /^Ghost\b/i.test(msg) ? msg : 'Ghost recipe: ' + msg;
  }

  mouseDown(mx, my, button, e) {
    if (!this.isOpen) return false;
    const layout = this._layoutNow();
    if (!layout || !layout.panel) return true;
    // Modal panel: never pass clicks through to the container slots.
    if (button !== 0) return true;

    const closeRect = rectOf(layout.close || layout.closeButton);
    if (hit(closeRect, mx, my)) { this._sound(); this.closeBook(); return true; }

    const tabs = Array.isArray(layout.tabs) ? layout.tabs : [];
    for (const tab of tabs) {
      const r = rectOf(tab);
      if (!hit(r, mx, my)) continue;
      const id = tab.id || tab.category || tab.key;
      this._blurSearch(true);
      if (id && id !== this.category) {
        this.category = id;
        this.page = 0;
        this.selectedKey = null;
        this.status = '';
        this._sound();
        this._refresh();
      }
      return true;
    }

    const searchRect = rectOf(layout.search || layout.searchBox);
    if (hit(searchRect, mx, my)) {
      this.searchField.focused = true;
      // Place the cursor roughly where the tap landed.
      try {
        const rel = Math.max(0, mx - (searchRect.x + 6));
        const t = this.game.gui.font.trimToWidth(this.searchField.text, rel);
        this.searchField.cursor = this.searchField.selEnd = t.length;
      } catch { /* keep caret */ }
      if (isTouchLayout(this.game)) this.keypadOpen = true;
      return true;
    }

    const clearRect = rectOf(layout.clearSearch || layout.clear || layout.searchClear);
    if (hit(clearRect, mx, my)) {
      this.searchField.setText('');
      this.searchField.focused = true;
      this.page = 0;
      this._refresh();
      return true;
    }

    const keypadToggle = rectOf(layout.keypadToggle || layout.keypadButton);
    if (hit(keypadToggle, mx, my)) {
      this.keypadOpen = !this.keypadOpen;
      if (this.keypadOpen) this.searchField.focused = true;
      return true;
    }

    const toggleRect = rectOf(layout.craftableToggle || layout.toggle || layout.craftableOnly);
    if (hit(toggleRect, mx, my)) {
      this._blurSearch(true);
      this.craftableOnly = !this.craftableOnly;
      this.page = 0;
      this.selectedKey = null;
      this.status = '';
      this._sound();
      this._refresh();
      return true;
    }

    if (this.keypadOpen) {
      const key = this._keypadKeyAt(layout, mx, my);
      if (key) { this._pressKeypadKey(key); return true; }
    }

    const prevRect = rectOf(layout.prev || layout.pagePrev || layout.prevPage);
    if (hit(prevRect, mx, my)) {
      this._blurSearch(true);
      if (this.page > 0) { this.page--; this._sound(); }
      return true;
    }
    const nextRect = rectOf(layout.next || layout.pageNext || layout.nextPage);
    if (hit(nextRect, mx, my)) {
      this._blurSearch(true);
      if (this.page < this._pageCount() - 1) { this.page++; this._sound(); }
      return true;
    }

    const rowIdx = this._rowAt(layout, mx, my);
    if (rowIdx !== null && rowIdx >= 0) {
      this._blurSearch(true);
      const entry = this.filtered[this.page * this._lastPageSize + rowIdx];
      if (entry) this._activateEntry(entry);
      return true;
    }

    const P = layout.panel;
    this._blurSearch(true);
    return true;
  }

  mouseUp() { /* actions fire on press/tap (no hover-only behaviour) */ }
  mouseMove() { /* no hover-only behaviour */ }

  wheel(d) {
    if (!this.isOpen) return false;
    const dir = d > 0 ? 1 : d < 0 ? -1 : 0;
    if (!dir) return true;
    const next = this.page + dir;
    if (next >= 0 && next < this._pageCount()) this.page = next;
    return true;
  }

  key(e) {
    if (!this.isOpen) return false;
    if (!e) return true;
    const code = e.code || '';
    if (code === 'Escape') { this.closeBook(); return true; }
    if (this.searchField.focused) {
      if (this.searchField.key(e)) return true;
      // Keep the modal open and let the screen route the following char event
      // to char(c); important so typing 'r', 'e', etc. never closes the UI.
      return true;
    }
    let keyCode = 'KeyR';
    try { keyCode = (this.game.settings && this.game.settings.keys && this.game.settings.keys.recipeBook) || 'KeyR'; } catch { /* default */ }
    if (code === keyCode) { this.closeBook(); return true; }
    // Keep keyboard focus inside the modal book while it is open.
    return true;
  }

  char(c) {
    if (!this.isOpen) return false;
    if (this.searchField.focused) this.searchField.char(c);
    return true;
  }

  tick() {
    if (this.isOpen && this.searchField) this.searchField.tick();
  }
}

export default RecipeBookUI;
