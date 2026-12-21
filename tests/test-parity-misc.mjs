// Parity locks for rules taken from the friend's 26.3 parity notes that have no
// other owner in this tree: portal dwell by game mode, one explosion sound, and
// the sign editor's 90-pixel rule.
//
// Sources (docs/parity bundle):
//   docs/portal-recipe-nbt-particle-fixes.md  "Vanilla Survival portal travel
//     waits approximately 80 ticks; Creative travel is immediate."
//   docs/explosion-fire-fixes.md  one sound per explosion, volume 4, block
//     category, pitch (1 + (random - random) * .2) * .7
//   docs/shared-sign-ui-audit.md  the first wrapped 90-pixel line, four rows
import { readFileSync } from 'node:fs';

let checks = 0, failed = 0;
const ok = (cond, msg) => { checks++; if (cond) console.log('ok   ' + msg); else { failed++; console.log('FAIL ' + msg); } };

const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const server = read('app/js/local/server.js');
const mobs = read('app/js/local/mobs.js');
const sound = read('app/js/audio/sound.js');
const sign = read('app/js/gui/screens/sign.js');

// ---- portal dwell: Survival 80 ticks, Creative on contact -----------------
ok(/this\.portalT >= \(this\.isCreative\(\) \? 1 : 80\)/.test(server),
  'server travels at 80 ticks in Survival and on contact in Creative');
ok(!/this\.portalT >= 80\)/.test(server), 'no bare 80-tick threshold is left behind');
ok(/isCreative\(\) \{ return this\.gameMode === 1; \}/.test(server),
  'isCreative() is the game-mode flag the portal rule reads');
ok(/portalT = \(this\.portalT \|\| 0\) \+ 1/.test(server), 'portal dwell counts one tick at a time');
ok(/feet === B\.PORTAL_END/.test(server), 'End portals stay instant for every game mode');

// ---- one explosion sound, at the client's volume 4 ------------------------
// Item 5 moved the server lightning explosion from legacy random.explode to
// the real 26.3 entity.lightning_bolt.impact event (still volume 4). Charge
// explosions stay client-owned through the explosion packet.
const serverImpactSends = (server.match(/playSoundEvent263\('entity\.lightning_bolt\.impact'/g) || []).length;
ok(serverImpactSends === 1, 'server.js sends entity.lightning_bolt.impact exactly once (was two paths)');
ok(/playSoundEvent263\('entity\.lightning_bolt\.impact', sx \+ 0\.5, sy, sz \+ 0\.5, 4, 1\)/.test(server),
  'the remaining server lightning impact sound keeps the native volume 4');
ok(/playSoundEvent263\('entity\.lightning_bolt\.thunder', sx \+ 0\.5, sy, sz \+ 0\.5, 10000, 1\)/.test(server),
  'lightning thunder uses the real 26.3 thunder event at range volume 10000');
ok(!/soundName: 'random\.explode'|playSoundEvent263\('random\.explode'/.test(server),
  'server.js no longer sends the legacy random.explode named sound');
ok(!/soundName: 'random\.explode'/.test(mobs), 'mob.js no longer sends a second explosion sound');
ok(!/volume: 1, pitch: 1 \}\); \/\/.*explode|soundName: 'random\.explode'[^\n]*volume: 1/.test(server),
  'no volume-1 explosion sound is left, so explosions are not doubled at a quarter volume');
ok(/playExplosion\(x, y, z\)/.test(sound) || /play\('random\.explode', x, y, z, 4/.test(sound),
  'the client owns the explosion sound');
ok(/play\('random\.explode', x, y, z, 4, \(1 \+ \(Math\.random\(\) - Math\.random\(\)\) \* \.2\) \* \.7, \{ category: 'block' \}\)/.test(sound),
  'client explosion: volume 4, block category, pitch (1 + (r - r) * .2) * .7');

// ---- sign editor: 90 pixels, four rows ------------------------------------
ok(/\['', '', '', ''\]/.test(sign) && /existing\.slice\(0, 4\)/.test(sign) && /while \(this\.lines\.length < 4\) this\.lines\.push\(''\)/.test(sign), 'a sign has four lines (default four rows, existing front lines copied and capped at four)');
ok(/this\.gui\.textWidth\(t\) <= 90/.test(sign), 'typing stops at the native 90-pixel line width');
ok(!/maxLength|slice\(0, 15\)/.test(sign), 'the editor does not use a character-count cap instead of the width rule');

console.log(`\n${checks} checks, ${failed} failed`);
process.exit(failed ? 1 : 0);
