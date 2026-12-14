// Parity lock for sign text layout against docs/shared-sign-ui-audit.md
// (offset 743450 of the parity bundle) and docs/sign-banner-parity-1.20.6.md
// (offset 746500): the first wrapped 90-pixel line of each of four rows, X by
// Java integer division, no extra depth offset, hanging signs at 60 pixels.
//
// The owner is app/js/render/sign-text-layout.js. Before this test it already
// matched every number below, so no engine code changed here.
import { signTextItems } from '../app/js/render/sign-text-layout.js';

let checks = 0, failed = 0;
function ok(name, cond, extra = '') {
  checks++;
  if (cond) console.log(`ok   ${name}`);
  else { failed++; console.log(`FAIL ${name}${extra ? ' — ' + extra : ''}`); }
}

// Stub font with the same contract as gui/font.js: width() and wrap().
// 7 pixels per glyph, so odd total widths exercise Java integer division.
const font = {
  width: (s) => [...s].reduce((w, ch) => w + 7, 0),
  wrap(text, maxWidth) {
    const out = [];
    for (const para of String(text).split('\n')) {
      if (!this.width(para)) { out.push(''); continue; }
      let line = '';
      for (const ch of para) {
        if (this.width(line + ch) > maxWidth) { out.push(line); line = ch; } else line += ch;
      }
      out.push(line);
    }
    return out;
  },
};

// ---- 1. four rows, 10 pixels apart, centred on row 2 ---------------------
const four = signTextItems(font, ['one', 'two', 'three', 'four'], { color: 0 });
ok('makes one item per non-empty row (4 rows)', four.length === 4, String(four.length));
ok('row spacing is 10 pixels: y = (i - 2) * 10',
  four.map((it) => it.y).join(',') === '-20,-10,0,10', four.map((it) => it.y).join(','));
ok('a fifth row is not drawn (native draws 4 rows)', signTextItems(font, ['a', 'b', 'c', 'd', 'e']).length === 4);

// ---- 2. wrapping uses the native 90-pixel width --------------------------
// 13 glyphs = 91 px: one glyph too wide, so the row keeps 12 glyphs (84 px).
const wide = signTextItems(font, ['abcdefghijklmnop'], { color: 0 });
ok('long row keeps the first 90-pixel line only', wide.length === 1);
ok('12 glyphs fit in 90 px, the 13th does not', wide[0].text === 'abcdefghijkl', wide[0].text);
ok('90 px is exactly 12 glyphs at 7 px (84) plus 7 = 91 > 90', font.width('abcdefghijkl') === 84);
ok('a row of 12 glyphs is not wrapped', signTextItems(font, ['abcdefghijkl']).length === 1);

// ---- 3. X position uses Java integer division ----------------------------
// 3 glyphs = 21 px, odd. Native: -(21 / 2) in ints = -10, not -10.5 or -11.
ok('odd width centres with int division: trunc(-21/2) = -10',
  signTextItems(font, ['abc'])[0].x === -10, String(signTextItems(font, ['abc'])[0].x));
ok('even width centres exactly: trunc(-14/2) = -7', signTextItems(font, ['ab'])[0].x === -7);
ok('one glyph is trunc(-7/2) = -3', signTextItems(font, ['a'])[0].x === -3);
ok('x is always an integer', signTextItems(font, ['abcdefg']).every((it) => Number.isInteger(it.x)));

// ---- 4. empty rows are skipped, embedded newlines keep the first line ----
const sparse = signTextItems(font, ['', 'hello', '', '']);
ok('empty rows draw nothing', sparse.length === 1 && sparse[0].y === -10, JSON.stringify(sparse));
ok('embedded newline keeps the first wrapped line', signTextItems(font, ['a\nb'])[0].text === 'a');
ok('missing rows (undefined) are tolerated', signTextItems(font, [undefined, 'x']).length === 1);
ok('an all-empty sign draws no items', signTextItems(font, ['', '', '', '']).length === 0);

// ---- 5. style passes through, and no non-native depth offset -------------
const styled = signTextItems(font, ['dyed'], { color: 0x123456, glow: true });
ok('style is copied onto the item', styled[0].color === 0x123456 && styled[0].glow === true);
ok('no 0.001 depth offset is added (native sign has none)',
  styled.every((it) => it.z === undefined && it.depth === undefined), JSON.stringify(styled[0]));

// ---- 6. hanging signs take the caller's 60-pixel width -------------------
// Hanging signs in 1.20.6 wrap at 60 px; the helper must honour the width it
// is given instead of hard-coding 90.
const hanging = signTextItems(font, ['abcdefghijklmnop'], { color: 0 }, 60, 10);
ok('hanging sign wraps at 60 px (8 glyphs = 56 px)', hanging[0].text === 'abcdefgh', hanging[0].text);
ok('hanging sign keeps the same row spacing', signTextItems(font, ['a', 'b', 'c', 'd'], {}, 60, 10).map((i) => i.y).join(',') === '-20,-10,0,10');
ok('the default width stays 90 px', signTextItems(font, ['abcdefghijkl']).length === 1 && signTextItems(font, ['abcdefghijklm'])[0].text === 'abcdefghijkl');

console.log(`\nsign text parity: ${checks - failed}/${checks} passed (${failed} failed)`);
console.log(`${checks} checks, ${failed} failed`);
process.exit(failed ? 1 : 0);
