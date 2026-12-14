// Select World checks: the English fallback has every selectWorld key the
// screens use, and the list starts with the first world selected (so Play
// works at once) and has no selection only when the list is empty.
import { readFileSync } from 'node:fs';
import { MINECRAFTJS_EN } from '../app/js/gui/i18n.js';
import { defaultSelection } from '../app/js/local/screens.js';

let checks = 0, fails = 0;
const ok = (name, cond) => {
  checks++;
  if (!cond) { fails++; console.log('FAIL ' + name); } else console.log('ok   ' + name);
};

// 1. Every literal selectWorld key the screens ask for is in the fallback.
const files = ['app/js/local/screens.js'];
for (const file of files) {
  const src = readFileSync(new URL('../' + file, import.meta.url), 'utf8');
  const keys = new Set();
  // A key ending in '.' is a run-time prefix (tr('selectWorld.gameMode.' +
  // mode + '.line1')); the explicit checks below cover those.
  for (const m of src.matchAll(/tr\('(selectWorld\.[^']+)'/g)) if (!m[1].endsWith('.')) keys.add(m[1]);
  ok(file + ': found selectWorld keys', keys.size > 20);
  for (const key of [...keys].sort()) ok('fallback has ' + key, typeof MINECRAFTJS_EN[key] === 'string' && MINECRAFTJS_EN[key].length > 0);
}

// Keys built at run time: tr('selectWorld.gameMode.' + mode + '.line1').
for (const mode of ['survival', 'creative', 'hardcore']) {
  for (const line of ['line1', 'line2']) {
    const key = 'selectWorld.gameMode.' + mode + '.' + line;
    ok('fallback has ' + key, typeof MINECRAFTJS_EN[key] === 'string' && MINECRAFTJS_EN[key].length > 0);
  }
}

// 2. The rename button and the plain messages are real words, not raw keys.
ok('renameButton is a word', MINECRAFTJS_EN['selectWorld.renameButton'] === 'Rename');
ok('Play button is a word', MINECRAFTJS_EN['selectWorld.select'] === 'Play Selected World');
ok('empty list message exists', /No worlds yet/.test(MINECRAFTJS_EN['selectWorld.none'] || ''));
ok('no-selection message exists', /Choose a world/.test(MINECRAFTJS_EN['selectWorld.noSelection'] || ''));

// 3. Default selection rule.
ok('one world selects row 0', defaultSelection(1) === 0);
ok('three worlds select row 0', defaultSelection(3) === 0);
ok('empty list selects nothing', defaultSelection(0) === -1);

// 4. The screen uses the rule: no hard-coded -1 after the index loads.
const src = readFileSync(new URL('../app/js/local/screens.js', import.meta.url), 'utf8');
ok('index load applies defaultSelection', /this\.worlds = sortWorlds\(list\);[\s\S]{0,400}defaultSelection\(this\.worlds\.length\)/.test(src));
ok('play() reports a missing selection', /if \(!w\) \{[\s\S]{0,200}selectWorld\.none/.test(src));

console.log('\n' + checks + ' checks, ' + fails + ' failed');
process.exit(fails ? 1 : 0);
