// Pure layout and touch-keypad geometry for the 26.3 recipe book panel.
// No DOM, no canvas calls: the UI and tests can use these rects directly.

export const RECIPE_BOOK_CATEGORIES = Object.freeze([
  Object.freeze({ id: 'crafting', label: 'Crafting' }),
  Object.freeze({ id: 'cooking', label: 'Cooking' }),
  Object.freeze({ id: 'stonecutting', label: 'Stonecutting' }),
  Object.freeze({ id: 'smithing', label: 'Smithing' }),
  Object.freeze({ id: 'brewing', label: 'Brewing' }),
]);

// TouchControls draws and intercepts its own close button at this GUI rect.
export const TOUCH_CLOSE_RECT = Object.freeze({ x: 4, y: 4, w: 30, h: 20 });

// Rows of the on-screen keypad on touch devices. Each key carries its label
// and the code that keypadCharacter() understands.
export const KEYPAD_KEY_ROWS = Object.freeze([
  Object.freeze('QWERTYUIOP'.split('').map((letter) => Object.freeze({ label: letter, code: 'Key' + letter }))),
  Object.freeze('ASDFGHJKL'.split('').map((letter) => Object.freeze({ label: letter, code: 'Key' + letter }))),
  Object.freeze('ZXCVBNM'.split('').map((letter) => Object.freeze({ label: letter, code: 'Key' + letter }))),
  Object.freeze([
    Object.freeze({ label: 'Space', code: 'Space' }),
    Object.freeze({ label: 'Back', code: 'Backspace' }),
    Object.freeze({ label: 'Clear', code: 'Clear' }),
    Object.freeze({ label: 'Done', code: 'Done' }),
  ]),
]);

const rect = (x, y, w, h) => ({
  x: Math.floor(x), y: Math.floor(y),
  w: Math.max(0, Math.floor(w)), h: Math.max(0, Math.floor(h)),
});

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

function intersects(a, b) {
  if (!a || !b || a.w <= 0 || a.h <= 0 || b.w <= 0 || b.h <= 0) return false;
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

export function isTouchLayout(game) {
  if (!game) return false;
  try { if (typeof game.touchMode === 'function' && game.touchMode()) return true; } catch { /* ignore */ }
  try { if (game.settings && game.settings.touchscreen) return true; } catch { /* ignore */ }
  try { if (game.touch && game.touch.active) return true; } catch { /* ignore */ }
  return false;
}

export function pointIn(r, x, y) {
  return !!r && r.w > 0 && r.h > 0 && x >= r.x && y >= r.y && x < r.x + r.w && y < r.y + r.h;
}

// The button that sits above the top-right corner of the container GUI.
export function computeRecipeBookButton(opts = {}) {
  const width = Math.max(1, Math.floor(opts.width || 320));
  const height = Math.max(1, Math.floor(opts.height || 240));
  const xSize = opts.xSize !== undefined ? opts.xSize : 176;
  const ySize = opts.ySize !== undefined ? opts.ySize : 166;
  const guiLeft = opts.guiLeft !== undefined ? opts.guiLeft : Math.floor((width - xSize) / 2);
  const guiTop = opts.guiTop !== undefined ? opts.guiTop : Math.floor((height - ySize) / 2);
  const touch = !!opts.touch;
  const w = touch ? 88 : 84;
  const h = touch ? 30 : 18;
  let x = Math.floor(guiLeft + xSize - w);
  let y = Math.round(guiTop - h - 3);
  x = clamp(x, 2, Math.max(2, width - w - 2));
  y = clamp(y, 2, Math.max(2, height - h - 2));
  const button = rect(x, y, w, h);
  if (intersects(button, TOUCH_CLOSE_RECT)) {
    const right = TOUCH_CLOSE_RECT.x + TOUCH_CLOSE_RECT.w + 4;
    if (right + w <= width - 2) button.x = right;
    else {
      const below = TOUCH_CLOSE_RECT.y + TOUCH_CLOSE_RECT.h + 4;
      if (below + h <= height - 2) button.y = below;
    }
  }
  return { ...button, label: 'Recipe Book' };
}

function buildKeypad(x, y, w, h) {
  const rowGap = 2;
  const keyGap = 2;
  const rowCount = KEYPAD_KEY_ROWS.length;
  const keyH = Math.floor((h - rowGap * (rowCount - 1)) / rowCount);
  const keys = [];
  for (let r = 0; r < rowCount; r++) {
    const row = KEYPAD_KEY_ROWS[r];
    const n = row.length;
    const keyW = Math.floor((w - keyGap * (n - 1)) / n);
    const totalW = keyW * n + keyGap * (n - 1);
    const startX = x + Math.floor((w - totalW) / 2);
    const ky = y + r * (keyH + rowGap);
    for (let i = 0; i < n; i++) {
      const spec = row[i];
      keys.push({
        id: 'key:' + spec.code,
        label: spec.label,
        code: spec.code,
        x: startX + i * (keyW + keyGap),
        y: ky,
        w: keyW,
        h: keyH,
      });
    }
  }
  return { x, y, w, h, keys };
}

export function keypadCharacter(code) {
  if (typeof code !== 'string') return null;
  const letter = /^Key([A-Z])$/.exec(code);
  if (letter) return letter[1].toLowerCase();
  if (code === 'Space') return ' ';
  return null;
}

export function computeRecipeBookLayout(opts = {}) {
  const width = Math.max(1, Math.floor(opts.width || 320));
  const height = Math.max(1, Math.floor(opts.height || 240));
  const touch = !!opts.touch;
  const keypadOpen = !!opts.keypadOpen && touch;

  let panel;
  if (touch) {
    const pw = Math.max(160, Math.min(width - 8, 420));
    const ph = Math.max(120, Math.min(height - 32, 620));
    panel = rect(Math.floor((width - pw) / 2), 28, pw, ph);
    panel.y = clamp(panel.y, 28, Math.max(28, height - panel.h - 2));
  } else {
    const pw = Math.max(160, Math.min(width - 12, 340));
    const ph = Math.max(120, Math.min(height - 12, 320));
    panel = rect(Math.floor((width - pw) / 2), Math.floor((height - ph) / 2), pw, ph);
  }
  panel.x = clamp(panel.x, 0, Math.max(0, width - panel.w));
  panel.y = clamp(panel.y, touch ? 28 : 0, Math.max(touch ? 28 : 0, height - panel.h));

  const pad = 4;
  const innerX = panel.x + pad;
  const innerW = panel.w - pad * 2;
  const innerTop = panel.y + pad;
  const innerBottom = panel.y + panel.h - pad;

  const rowHeight = touch ? 30 : 18;
  const gap = touch ? (panel.h < 280 ? 2 : 4) : 4;
  const closeW = touch ? 48 : 22;
  const closeH = touch ? 30 : 18;
  const close = rect(innerX + innerW - closeW, innerTop, closeW, closeH);
  const title = { x: innerX, y: innerTop + Math.floor((closeH - 8) / 2) };
  const headerBottom = innerTop + closeH;

  const searchH = touch ? 30 : 18;
  const tabH = touch ? 30 : 18;
  const toggleH = touch ? 28 : 18;
  const pagerH = touch ? 28 : 18;
  const statusH = touch ? 24 : 12;
  const prevW = touch ? 38 : 26;
  const nextW = touch ? 38 : 26;
  // 12 glyphs fit "Page 116/116" (the most pages in the 1,266 crafting tab).
  const pageLabelW = 74;
  const tabGap = touch ? 4 : 3;
  const tabCount = RECIPE_BOOK_CATEGORIES.length;
  const tabW = Math.floor((innerW - tabGap * (tabCount - 1)) / tabCount);
  const tabsTotalW = tabW * tabCount + tabGap * (tabCount - 1);
  const tabsX = innerX + Math.floor((innerW - tabsTotalW) / 2);
  const tabsY = headerBottom + gap;
  const tabs = RECIPE_BOOK_CATEGORIES.map((cat, i) => ({
    id: cat.id, label: cat.label,
    x: tabsX + i * (tabW + tabGap), y: tabsY, w: tabW, h: tabH,
  }));
  const tabsBottom = tabsY + tabH;

  const searchY = tabsBottom + gap;
  const keypadToggleW = touch ? 46 : 0;
  const clearW = touch ? 30 : 18;
  let searchRight = innerX + innerW;
  let keypadToggle = null;
  if (touch) {
    keypadToggle = rect(searchRight - keypadToggleW, searchY, keypadToggleW, searchH);
    searchRight = keypadToggle.x - gap;
  }
  const clearSearch = rect(searchRight - clearW, searchY, clearW, searchH);
  const search = rect(innerX, searchY, clearSearch.x - gap - innerX, searchH);
  const searchBottom = searchY + searchH;

  const toggleY = searchBottom + gap;
  const pagerW = prevW + gap + pageLabelW + gap + nextW;
  const toggleW = Math.max(60, innerW - pagerW - gap);
  const craftableToggle = rect(innerX, toggleY, toggleW, toggleH);
  const prev = rect(craftableToggle.x + toggleW + gap, toggleY, prevW, pagerH);
  const pageLabel = rect(prev.x + prevW + gap, toggleY, pageLabelW, pagerH);
  const next = rect(pageLabel.x + pageLabelW + gap, toggleY, nextW, pagerH);
  const controlsBottom = toggleY + Math.max(toggleH, pagerH);

  const keyH = touch ? (panel.h >= 380 ? 28 : 24) : 18;
  const keyRowGap = 2;
  const keypadH = keyH * KEYPAD_KEY_ROWS.length + keyRowGap * (KEYPAD_KEY_ROWS.length - 1);

  // Normal layout: status strip at the bottom, keypad below it when open.
  let status = rect(innerX, innerBottom - statusH, innerW, statusH);
  let keypad = null;
  let listBottom = status.y - gap;
  if (keypadOpen) {
    const ky = innerBottom - keypadH;
    keypad = buildKeypad(innerX, ky, innerW, keypadH);
    status = rect(innerX, ky - gap - statusH, innerW, statusH);
    listBottom = status.y - gap;
  }
  let listY = controlsBottom + gap;
  let list = rect(innerX, listY, innerW, listBottom - listY);

  // On very short touch screens, opening the keypad would leave no room for
  // the tabs, filter row, status strip, pager and one recipe row. Keep the
  // search field, one result row and the keypad; hide the other controls
  // until the keypad closes.
  let compactKeypad = false;
  if (keypadOpen && list.h < rowHeight) {
    compactKeypad = true;
    const compactSearchY = headerBottom + 2;
    const compactClear = rect(innerX + innerW - 46 - 2 - 30, compactSearchY, 30, searchH);
    const compactToggle = rect(innerX + innerW - 46, compactSearchY, 46, searchH);
    const compactSearch = rect(innerX, compactSearchY, compactClear.x - 2 - innerX, searchH);
    search.x = compactSearch.x; search.y = compactSearch.y; search.w = compactSearch.w; search.h = compactSearch.h;
    clearSearch.x = compactClear.x; clearSearch.y = compactClear.y; clearSearch.w = compactClear.w; clearSearch.h = compactClear.h;
    keypadToggle = compactToggle;
    const ky = innerBottom - keypadH;
    keypad = buildKeypad(innerX, ky, innerW, keypadH);
    listY = compactSearchY + searchH + 2;
    list = rect(innerX, listY, innerW, Math.max(0, ky - 2 - listY));
    status = rect(innerX, innerBottom, 0, 0);
    const hidden = rect(innerX, innerBottom, 0, 0);
    for (const t of tabs) { t.x = hidden.x; t.y = hidden.y; t.w = 0; t.h = 0; t.hidden = true; }
    craftableToggle.x = hidden.x; craftableToggle.y = hidden.y; craftableToggle.w = 0; craftableToggle.h = 0; craftableToggle.hidden = true;
    prev.x = hidden.x; prev.y = hidden.y; prev.w = 0; prev.h = 0; prev.hidden = true;
    next.x = hidden.x; next.y = hidden.y; next.w = 0; next.h = 0; next.hidden = true;
    pageLabel.x = hidden.x; pageLabel.y = hidden.y; pageLabel.w = 0; pageLabel.h = 0; pageLabel.hidden = true;
    status.hidden = true;
  }

  const rowsVisible = Math.max(0, Math.floor(list.h / rowHeight));
  const rows = [];
  for (let i = 0; i < rowsVisible; i++) {
    rows.push(rect(list.x, list.y + i * rowHeight, list.w, rowHeight));
  }

  const layout = {
    width, height, touch, panel, title, close, tabs,
    search, clearSearch, keypadToggle, craftableToggle,
    list, rowHeight, rowsVisible, rows,
    prev, next, pageLabel, status, keypad,
    compactKeypad,
  };
  if (compactKeypad) layout.hiddenDuringKeypad = ['tabs', 'craftableToggle', 'prev', 'next', 'pageLabel', 'status'];
  return layout;
}

export function rowIndexAt(layout, x, y, count) {
  if (!layout || !Array.isArray(layout.rows)) return -1;
  const max = count === undefined ? layout.rows.length : Math.max(0, Math.min(layout.rows.length, count | 0));
  for (let i = 0; i < max; i++) if (pointIn(layout.rows[i], x, y)) return i;
  return -1;
}

export function controlAt(layout, x, y) {
  if (!layout) return null;
  if (pointIn(layout.close, x, y)) return 'close';
  if (layout.keypadToggle && pointIn(layout.keypadToggle, x, y)) return 'keypadToggle';
  if (pointIn(layout.clearSearch, x, y)) return 'clearSearch';
  if (pointIn(layout.search, x, y)) return 'search';
  if (pointIn(layout.craftableToggle, x, y)) return 'craftableToggle';
  for (const tab of layout.tabs || []) if (pointIn(tab, x, y)) return 'tab:' + tab.id;
  if (pointIn(layout.prev, x, y)) return 'prev';
  if (pointIn(layout.next, x, y)) return 'next';
  if (layout.keypad) {
    for (const key of layout.keypad.keys) if (pointIn(key, x, y)) return key.id;
  }
  const row = rowIndexAt(layout, x, y, layout.rows.length);
  if (row >= 0) return 'row:' + row;
  return null;
}
