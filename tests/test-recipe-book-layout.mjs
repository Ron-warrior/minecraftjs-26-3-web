// Recipe book layout and touch-keypad geometry checks. No browser.
// Run: node tests/test-recipe-book-layout.mjs
import {
  RECIPE_BOOK_CATEGORIES, TOUCH_CLOSE_RECT, KEYPAD_KEY_ROWS,
  isTouchLayout, pointIn, computeRecipeBookButton, computeRecipeBookLayout,
  keypadCharacter, rowIndexAt, controlAt,
} from '../app/js/gui/recipe-book-layout.js';

let checks = 0, fails = 0;
const ok = (name, cond) => {
  checks++;
  if (cond) console.log('ok   ' + name);
  else { fails++; console.log('FAIL ' + name); }
};

const SIZES = [[320, 240], [390, 844], [844, 390], [512, 346], [1024, 693]];
const overlaps = (a, b) => a && b && a.w > 0 && a.h > 0 && b.w > 0 && b.h > 0 &&
  a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
const inside = (inner, outer) => inner.x >= outer.x && inner.y >= outer.y &&
  inner.x + inner.w <= outer.x + outer.w && inner.y + inner.h <= outer.y + outer.h;
const isIntRect = (r) => Number.isInteger(r.x) && Number.isInteger(r.y) &&
  Number.isInteger(r.w) && Number.isInteger(r.h) && r.w >= 0 && r.h >= 0;

// ---------------------------------------------------------------- exports and helpers
{
  ok('four categories in the required order',
    RECIPE_BOOK_CATEGORIES.map((c) => c.id).join() === 'crafting,cooking,stonecutting,smithing');
  ok('category labels are set',
    RECIPE_BOOK_CATEGORIES.map((c) => c.label).join() === 'Crafting,Cooking,Stonecutting,Smithing');
  ok('touch close rect matches touch.js', TOUCH_CLOSE_RECT.x === 4 && TOUCH_CLOSE_RECT.y === 4 && TOUCH_CLOSE_RECT.w === 30 && TOUCH_CLOSE_RECT.h === 20);
  ok('pointIn is a half-open hit test', pointIn({ x: 10, y: 10, w: 20, h: 20 }, 10, 10) &&
    !pointIn({ x: 10, y: 10, w: 20, h: 20 }, 30, 10) && !pointIn({ x: 10, y: 10, w: 0, h: 20 }, 10, 10));
  ok('isTouchLayout reads touchMode()', isTouchLayout({ touchMode: () => true }) === true);
  ok('isTouchLayout reads settings.touchscreen', isTouchLayout({ settings: { touchscreen: true } }) === true);
  ok('isTouchLayout reads touch.active', isTouchLayout({ touch: { active: true } }) === true);
  ok('isTouchLayout false for desktop', isTouchLayout({ settings: { touchscreen: false }, touch: { active: false }, touchMode: () => false }) === false);
  ok('isTouchLayout handles null', isTouchLayout(null) === false);
}

// ---------------------------------------------------------------- keypad character mapping
{
  for (let i = 0; i < 26; i++) {
    const letter = String.fromCharCode(65 + i);
    ok('keypad Key' + letter + ' -> ' + letter.toLowerCase(), keypadCharacter('Key' + letter) === letter.toLowerCase());
  }
  ok('keypad Space -> space', keypadCharacter('Space') === ' ');
  ok('keypad Backspace has no character', keypadCharacter('Backspace') === null);
  ok('keypad Clear has no character', keypadCharacter('Clear') === null);
  ok('keypad Done has no character', keypadCharacter('Done') === null);
  ok('keypad ignores unknown code', keypadCharacter('Enter') === null && keypadCharacter(null) === null);
  const keyCodes = KEYPAD_KEY_ROWS.flat().map((k) => k.code);
  ok('keypad data has 26 letter keys', keyCodes.filter((c) => /^Key[A-Z]$/.test(c)).length === 26);
  ok('keypad data has Space, Backspace, Clear, Done', ['Space', 'Backspace', 'Clear', 'Done'].every((c) => keyCodes.includes(c)));
}

// ---------------------------------------------------------------- book button
{
  for (const [width, height] of SIZES) {
    for (const touch of [false, true]) {
      const guiLeft = Math.floor((width - 176) / 2);
      const guiTop = Math.floor((height - 166) / 2);
      const b = computeRecipeBookButton({ width, height, guiLeft, guiTop, xSize: 176, ySize: 166, touch });
      const tag = `${width}x${height} ${touch ? 'touch' : 'mouse'}`;
      ok('button ' + tag + ' integer rect', isIntRect(b));
      ok('button ' + tag + ' inside screen', b.x >= 0 && b.y >= 0 && b.x + b.w <= width && b.y + b.h <= height);
      ok('button ' + tag + ' minimum size', b.w >= 72 && b.h >= (touch ? 30 : 18));
      ok('button ' + tag + ' label', b.label === 'Recipe Book');
      if (touch) ok('button ' + tag + ' avoids touch close', !overlaps(b, TOUCH_CLOSE_RECT));
      ok('button ' + tag + ' near GUI right', b.x + b.w <= guiLeft + 176 + 2 && b.x + b.w >= guiLeft + 176 - 12);
    }
  }
}

// ---------------------------------------------------------------- full layouts
for (const [width, height] of SIZES) {
  for (const touch of [false, true]) {
    for (const keypadOpen of [false, true]) {
      const tag = `${width}x${height} ${touch ? 'touch' : 'mouse'} keypad=${keypadOpen}`;
      const guiLeft = Math.floor((width - 176) / 2);
      const guiTop = Math.floor((height - 166) / 2);
      const L = computeRecipeBookLayout({ width, height, guiLeft, guiTop, xSize: 176, ySize: 166, touch, keypadOpen });
      ok(tag + ': panel integer and in bounds', isIntRect(L.panel) && inside(L.panel, { x: 0, y: 0, w: width, h: height }));
      ok(tag + ': panel size limits', L.panel.w <= (touch ? 420 : 340) && L.panel.h <= (touch ? height - 32 : 320));
      ok(tag + ': panel inside screen', L.panel.x >= 0 && L.panel.y >= 0 && L.panel.x + L.panel.w <= width && L.panel.y + L.panel.h <= height);
      if (touch) ok(tag + ': touch panel below close strip', L.panel.y >= 28);
      ok(tag + ': four tabs', L.tabs.length === 4 && L.tabs.map((t) => t.id).join() === 'crafting,cooking,stonecutting,smithing');
      const visibleControls = [];
      const add = (name, r, minW, minH) => {
        if (!r || r.w <= 0 || r.h <= 0) return;
        visibleControls.push([name, r]);
        ok(tag + ': ' + name + ' integer rect', isIntRect(r));
        ok(tag + ': ' + name + ' inside panel', inside(r, L.panel));
        if (minW || minH) ok(tag + ': ' + name + ' target size', r.w >= minW && r.h >= minH);
        if (touch) ok(tag + ': ' + name + ' avoids touch close', !overlaps(r, TOUCH_CLOSE_RECT));
      };
      add('close', L.close, touch ? 44 : 22, touch ? 30 : 18);
      ok(tag + ': title inside panel', L.title.x >= L.panel.x && L.title.y >= L.panel.y && L.title.x < L.panel.x + L.panel.w && L.title.y < L.panel.y + L.panel.h);
      add('search', L.search, 40, touch ? 30 : 18);
      add('clearSearch', L.clearSearch, touch ? 28 : 18, touch ? 30 : 18);
      if (touch) add('keypadToggle', L.keypadToggle, 40, 30);
      else ok(tag + ': no keypadToggle on desktop', L.keypadToggle === null);
      add('craftableToggle', L.craftableToggle, touch ? 80 : 80, touch ? 28 : 18);
      add('prev', L.prev, touch ? 36 : 24, touch ? 28 : 18);
      add('next', L.next, touch ? 36 : 24, touch ? 28 : 18);
      add('pageLabel', L.pageLabel, 72, touch ? 28 : 18);
      add('status', L.status, 0, touch ? 24 : 12);
      ok(tag + ': list rect in panel', isIntRect(L.list) && inside(L.list, L.panel));
      ok(tag + ': rowHeight', L.rowHeight === (touch ? 30 : 18));
      ok(tag + ': rowsVisible matches rows', L.rowsVisible === L.rows.length && L.rows.length === Math.floor(L.list.h / L.rowHeight));
      ok(tag + ': rowsVisible at least 1', L.rowsVisible >= 1);
      for (let i = 0; i < L.rows.length; i++) {
        ok(tag + ': row ' + i + ' inside list and panel', isIntRect(L.rows[i]) && inside(L.rows[i], L.list) && inside(L.rows[i], L.panel));
        if (i > 0) ok(tag + ': row ' + i + ' does not overlap row ' + (i - 1), !overlaps(L.rows[i], L.rows[i - 1]));
      }
      for (const t of L.tabs) {
        if (t.w <= 0) { ok(tag + ': hidden tab ' + t.id + ' is zero size', t.hidden === true && t.w === 0 && t.h === 0); continue; }
        visibleControls.push(['tab:' + t.id, t]);
        ok(tag + ': tab ' + t.id + ' in panel', isIntRect(t) && inside(t, L.panel));
        ok(tag + ': tab ' + t.id + ' target size', t.w >= (touch ? 44 : 20) && t.h >= (touch ? 28 : 18));
        if (touch) ok(tag + ': tab ' + t.id + ' avoids touch close', !overlaps(t, TOUCH_CLOSE_RECT));
      }
      for (let a = 1; a < L.tabs.length; a++) {
        if (L.tabs[a].w > 0 && L.tabs[a - 1].w > 0) ok(tag + ': tab ' + a + ' does not overlap previous tab', !overlaps(L.tabs[a], L.tabs[a - 1]));
      }
      // Keypad
      if (touch && keypadOpen) {
        ok(tag + ': keypad exists', !!L.keypad);
        add('keypad', L.keypad, 100, 80);
        ok(tag + ': keypad has 30 keys', L.keypad.keys.length === 30);
        ok(tag + ': keypad letters are 26', L.keypad.keys.filter((k) => /^Key[A-Z]$/.test(k.code)).length === 26);
        ok(tag + ': keypad specials are 4', ['Space', 'Backspace', 'Clear', 'Done'].every((c) => L.keypad.keys.some((k) => k.code === c)));
        for (const k of L.keypad.keys) {
          ok(tag + ': key ' + k.code + ' inside keypad and panel', inside(k, L.keypad) && inside(k, L.panel));
          ok(tag + ': key ' + k.code + ' is at least 24x24', k.w >= 24 && k.h >= 24);
          ok(tag + ': key ' + k.code + ' id and label', k.id === 'key:' + k.code && typeof k.label === 'string' && k.label.length > 0);
          if (touch) ok(tag + ': key ' + k.code + ' avoids touch close', !overlaps(k, TOUCH_CLOSE_RECT));
        }
        for (let a = 0; a < L.keypad.keys.length; a++) {
          for (let b = a + 1; b < L.keypad.keys.length; b++) {
            ok(tag + ': keys ' + a + '/' + b + ' do not overlap', !overlaps(L.keypad.keys[a], L.keypad.keys[b]));
          }
        }
      } else {
        ok(tag + ': no keypad when closed or desktop', L.keypad === null);
      }
      // All visible leaf controls must be non-overlapping.
      for (let a = 0; a < visibleControls.length; a++) {
        for (let b = a + 1; b < visibleControls.length; b++) {
          ok(tag + ': ' + visibleControls[a][0] + ' / ' + visibleControls[b][0] + ' do not overlap',
            !overlaps(visibleControls[a][1], visibleControls[b][1]));
        }
      }
      for (let i = 0; i < L.rows.length; i++) {
        for (const [name, r] of visibleControls) {
          ok(tag + ': row ' + i + ' / ' + name + ' do not overlap', !overlaps(L.rows[i], r));
        }
      }
      // Hit testing
      ok(tag + ': hit close', controlAt(L, L.close.x + 1, L.close.y + 1) === 'close');
      if (L.search.w > 0) ok(tag + ': hit search', controlAt(L, L.search.x + 1, L.search.y + 1) === 'search');
      if (L.clearSearch.w > 0) ok(tag + ': hit clearSearch', controlAt(L, L.clearSearch.x + 1, L.clearSearch.y + 1) === 'clearSearch');
      if (L.keypadToggle) ok(tag + ': hit keypadToggle', controlAt(L, L.keypadToggle.x + 1, L.keypadToggle.y + 1) === 'keypadToggle');
      if (L.craftableToggle.w > 0) ok(tag + ': hit craftableToggle', controlAt(L, L.craftableToggle.x + 1, L.craftableToggle.y + 1) === 'craftableToggle');
      for (const t of L.tabs) {
        if (t.w > 0) ok(tag + ': hit tab ' + t.id, controlAt(L, t.x + 1, t.y + 1) === 'tab:' + t.id);
      }
      if (L.prev.w > 0) ok(tag + ': hit prev', controlAt(L, L.prev.x + 1, L.prev.y + 1) === 'prev');
      if (L.next.w > 0) ok(tag + ': hit next', controlAt(L, L.next.x + 1, L.next.y + 1) === 'next');
      if (L.rows.length > 0) {
        ok(tag + ': hit row 0', controlAt(L, L.rows[0].x + 1, L.rows[0].y + 1) === 'row:0');
        ok(tag + ': rowIndexAt row 0', rowIndexAt(L, L.rows[0].x + 1, L.rows[0].y + 1, 99) === 0);
      }
      ok(tag + ': rowIndexAt outside', rowIndexAt(L, L.panel.x - 1, L.panel.y - 1, 99) === -1);
      ok(tag + ': rowIndexAt clamps count', rowIndexAt(L, L.rows[0].x + 1, L.rows[0].y + 1, 0) === -1);
      if (L.keypad) {
        for (const k of L.keypad.keys) {
          ok(tag + ': hit ' + k.id, controlAt(L, k.x + 1, k.y + 1) === k.id);
        }
      }
      if (L.compactKeypad) {
        ok(tag + ': compact keypad flagged only on tiny screens', touch && keypadOpen && height <= 240);
        ok(tag + ': compact keypad hides tabs/toggle/status', L.tabs.every((t) => t.w === 0) && L.craftableToggle.w === 0 && L.status.w === 0);
      }
    }
  }
}

// ---------------------------------------------------------------- focused mobile sanity checks
{
  const L = computeRecipeBookLayout({ width: 390, height: 844, touch: true, keypadOpen: true });
  ok('phone portrait panel is wide and tall', L.panel.w >= 360 && L.panel.h >= 560);
  ok('phone portrait has many rows', L.rowsVisible >= 6);
  ok('phone portrait keeps all controls', L.tabs.every((t) => t.w > 0) && L.craftableToggle.w > 0 && L.status.h >= 24);
  ok('phone portrait keypad keys are 28 high', L.keypad.keys[0].h === 28);
  ok('phone portrait panel starts below close strip', L.panel.y >= 28);
  ok('phone portrait keypad full width fits inside panel', inside(L.keypad, L.panel) && L.keypad.w === L.panel.w - 8);
}
{
  const L = computeRecipeBookLayout({ width: 844, height: 390, touch: true, keypadOpen: true });
  ok('phone landscape keeps tabs/search/toggle and rows', L.tabs.every((t) => t.w > 0) && L.rowsVisible >= 1 && L.keypad !== null);
  ok('phone landscape keypad keys are at least 24 high', L.keypad.keys.every((k) => k.h >= 24 && k.w >= 24));
}
{
  const L = computeRecipeBookLayout({ width: 320, height: 240, touch: true, keypadOpen: true });
  ok('tiny touch keypad uses compact mode', L.compactKeypad === true);
  ok('tiny touch keypad still has one row', L.rowsVisible === 1);
  ok('tiny touch keypad stays in bounds', inside(L.keypad, L.panel) && L.keypad.keys.every((k) => inside(k, L.panel)));
  ok('tiny touch keypad does not overlap its row', L.keypad.keys.every((k) => !overlaps(k, L.rows[0])));
}

console.log('\n' + checks + ' checks, ' + fails + ' failed');
process.exit(fails ? 1 : 0);
