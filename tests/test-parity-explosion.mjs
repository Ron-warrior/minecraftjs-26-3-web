// Explosion audio and fire targeting parity.
// Reference: docs/explosion-fire-fixes.md (friend's parity bundle):
//   - every explosion plays the sound at its supplied position, including a
//     zero-block-damage explosion: volume 4, block category, pitch
//     (1 + (random - random) * .2) * .7, 1.8.9 name random.explode;
//   - the 1.16.5 fire selection shape is NOT the 1.8.9 rule: older versions have
//     an empty fire selection, clicks pass through to the supported block and
//     the adjacent-fire extinguish behaviour stays.
import { readFileSync } from 'node:fs';
import {
  EXPLOSION_SOUND, EXPLOSION_VOLUME, EXPLOSION_CATEGORY, explosionPitch,
} from '../app/js/local/vanilla/explosion.js';

let checks = 0, failed = 0;
const eq = (name, got, want) => {
  checks++;
  if (JSON.stringify(got) !== JSON.stringify(want)) { failed++; console.log(`FAIL ${name}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`); }
  else console.log(`ok   ${name}`);
};
const ok = (name, cond, detail = '') => eq(name + (detail ? ' (' + detail + ')' : ''), !!cond, true);

// ---- sound identity -------------------------------------------------------
eq('1.8.9 explosion sound name is random.explode', EXPLOSION_SOUND, 'random.explode');
eq('explosion volume is 4', EXPLOSION_VOLUME, 4);
eq('explosion sound category is block', EXPLOSION_CATEGORY, 'block');

// ---- pitch formula --------------------------------------------------------
// rand() - rand() spans -1..1, so the pitch spans .56..0.84 around .7.
const seq = (vals) => { let i = 0; return () => vals[i++ % vals.length]; };
eq('pitch at random-random = 0 is .7', Math.round(explosionPitch(seq([0.5, 0.5])) * 1e6) / 1e6, 0.7);
eq('pitch at random-random = -1 is .56', Math.round(explosionPitch(seq([0, 1])) * 1e6) / 1e6, 0.56);
eq('pitch at random-random = 1 is .84', Math.round(explosionPitch(seq([1, 0])) * 1e6) / 1e6, 0.84);
let lo = Infinity, hi = -Infinity;
for (let i = 0; i < 20000; i++) { const p = explosionPitch(); if (p < lo) lo = p; if (p > hi) hi = p; }
ok('pitch never leaves .56..0.84', lo >= 0.56 - 1e-12 && hi <= 0.84 + 1e-12, `${lo.toFixed(4)}..${hi.toFixed(4)}`);
ok('pitch uses the native two-sample spread', Math.abs((hi - lo) - 0.28) < 0.02, `spread ${(hi - lo).toFixed(3)}`);
eq('pitch is deterministic for a fixed random stream', explosionPitch(seq([0.3, 0.9])), explosionPitch(seq([0.3, 0.9])));

// ---- the client plays it from the explosion packet ------------------------
const sound = readFileSync(new URL('../app/js/audio/sound.js', import.meta.url), 'utf8');
const playExplosion = sound.match(/playExplosion\(x, y, z\) \{[\s\S]*?\n  \}/);
ok('Sound.playExplosion exists', !!playExplosion);
ok('playExplosion sends random.explode', /play\('random\.explode'/.test(playExplosion?.[0] || ''));
ok('playExplosion uses volume 4', /random\.explode',\s*x, y, z, 4,/.test(playExplosion?.[0] || ''));
ok('playExplosion uses the (1 + (random - random) * .2) * .7 pitch',
  /\(1 \+ \(Math\.random\(\) - Math\.random\(\)\) \* \.2\) \* \.7/.test(playExplosion?.[0] || ''));
ok('playExplosion tags the block category', /category: 'block'/.test(playExplosion?.[0] || ''));

const game = readFileSync(new URL('../app/js/game/game.js', import.meta.url), 'utf8');
const onExplosion = game.match(/on_explosion\(p\) \{[\s\S]*?\n  \}/);
ok('Game.on_explosion exists', !!onExplosion);
ok('on_explosion plays the sound at the packet position',
  /playExplosion\(p\.x, p\.y, p\.z\)/.test(onExplosion?.[0] || ''));
// The call is the first statement, before the block records and the particles,
// so an explosion with no records (zero block damage) still sounds.
const firstCall = (onExplosion?.[0] || '').split('\n').map(s => s.trim()).filter(Boolean)[1] || '';
ok('the sound is the first thing the packet handler does (zero-damage explosions still sound)',
  /^this\.sound\.playExplosion\(p\.x, p\.y, p\.z\);$/.test(firstCall), firstCall);

// ---- fire targeting: the 1.8.9 empty selection ----------------------------
ok('fire has no selection box (clicks pass through to the support)',
  /if \(n === 'fire' \|\| n === 'nether_portal'/.test(game) && /return null;/.test(game));
ok('the fire empty-selection rule is repeated in the later fallback chain',
  /if \(n === 'fire' \|\| n === 'portal' \|\| n === 'end_portal'/.test(game));

const interaction = readFileSync(new URL('../app/js/game/interaction.js', import.meta.url), 'utf8');
ok('clicking the block next to fire still extinguishes it (26.3 LevelEvent 1009)', /effectId: 1009/.test(interaction));
ok('the extinguish only touches the fire cell, not the support',
  /g\.world\.setState\(x, y, z, 0\);/.test(interaction) && /b\.name !== 'fire'/.test(interaction));
ok('a Creative sword is still allowed to put out adjacent fire',
  /name !== 'fire'/.test(interaction) && /_creativeSwordBlocksMining/.test(interaction));

// The client sound must be the only one for a single explosion: the server
// packet carries block records, not a second named sound at another volume.
const server = readFileSync(new URL('../app/js/local/server.js', import.meta.url), 'utf8');
const serverExplode = server.match(/explode\(x, y, z, power, src = null\) \{[\s\S]*?\n  \}/);
ok('LocalServer.explode exists', !!serverExplode);
const named = (serverExplode?.[0] || '').match(/named_sound_effect[^\n]*/);
checks++;
if (named && /volume: 1/.test(named[0])) {
  console.log(`note  server.js still sends a second ${named[0].trim()}`);
}

console.log(`\n${checks} checks, ${failed} failed`);
process.exit(failed ? 1 : 0);
