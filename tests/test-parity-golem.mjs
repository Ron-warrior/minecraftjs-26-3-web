// Iron golem crack overlays — parity lock.
//
// Source: docs/iron-golem-cracks.md from the reference parity set. That doc
// states the native rule (strict comparisons against the synchronised maximum
// health: below 75% low, below 50% medium, below 25% high; exactly 75% none,
// exactly 50% low, exactly 25% medium) and, in the same paragraph, says the
// feature arrived in 1.15 and was "deliberately excluded from 1.14.4, 1.13.2,
// 1.12.2 and 1.8.9".
//
// This engine's live block table is the 1.8.9 one, so the correct behaviour
// here is NO crack layer: a hurt golem shows only RendererLivingEntity's red
// hurt flash. This test locks that, and pins the doc's thresholds so the day
// the target moves to 1.15+ the numbers are already written down.
import { readFileSync } from 'node:fs';

let checks = 0, failed = 0;
function ok(cond, name, detail) {
  checks++;
  if (!cond) { failed++; console.log('FAIL ' + name + (detail ? ' — ' + detail : '')); }
  else console.log('ok   ' + name);
}

const renderer = readFileSync(new URL('../app/js/render/entity-renderer.js', import.meta.url), 'utf8');
const models = readFileSync(new URL('../app/js/render/entity-models.js', import.meta.url), 'utf8');

// ---- 1. doc thresholds, pinned as the rule for a 1.15+ target -------------
// IronGolem.Crackiness.byFraction, strict comparisons on health / maxHealth.
const CRACK = { NONE: 'none', LOW: 'low', MEDIUM: 'medium', HIGH: 'high' };
function golemCrackiness(health, maxHealth) {
  const f = health / maxHealth;
  if (f < 0.25) return CRACK.HIGH;
  if (f < 0.5) return CRACK.MEDIUM;
  if (f < 0.75) return CRACK.LOW;
  return CRACK.NONE;
}
const TEXTURES = {
  none: 'textures/entity/iron_golem/iron_golem.png',
  low: 'entity/iron_golem/iron_golem_crackiness_low.png',
  medium: 'entity/iron_golem/iron_golem_crackiness_medium.png',
  high: 'entity/iron_golem/iron_golem_crackiness_high.png',
};

ok(golemCrackiness(100, 100) === 'none', 'full health: no cracks');
ok(golemCrackiness(75, 100) === 'none', 'exactly 75%: no cracks (strict <)');
ok(golemCrackiness(74.9, 100) === 'low', 'below 75%: low cracks');
ok(golemCrackiness(50, 100) === 'low', 'exactly 50%: low (strict <)');
ok(golemCrackiness(49.9, 100) === 'medium', 'below 50%: medium');
ok(golemCrackiness(25, 100) === 'medium', 'exactly 25%: medium (strict <)');
ok(golemCrackiness(24.9, 100) === 'high', 'below 25%: high');
ok(golemCrackiness(0, 100) === 'high', 'zero health: high');
ok(golemCrackiness(60, 80) === 'none', 'custom max health 80, 60/80 = exactly 75%: none');
ok(golemCrackiness(59, 80) === 'low', 'custom max health 80, 59/80: low');
ok(golemCrackiness(37, 50) === 'low', 'custom max health 50, 37/50 = 74%: low');
ok(golemCrackiness(12, 50) === 'high', 'custom max health 50, 12/50 = 24%: high');

// ---- 2. this engine is the 1.8.9 target: no crack layer --------------------
ok(!/crackiness/i.test(renderer), 'entity-renderer has no crackiness texture path');
ok(!/crackiness/i.test(models), 'entity-models has no crackiness texture path');
ok(!/iron_golem_crack/.test(renderer + models), 'no iron_golem_crack texture is referenced anywhere in the golem render path');

// One golem texture only, chosen by entity type 99 (1.8.9 behaviour).
const golemPath = /case 99: return '([^']+)'/.exec(renderer);
ok(!!golemPath, 'entity type 99 maps to a golem texture');
ok(golemPath && golemPath[1] === 'entity/iron_golem/iron_golem.png', 'type 99 uses the single 1.8.9 golem texture', golemPath && golemPath[1]);

// ---- 3. the damage cue that must exist: the hurt flash --------------------
const flash = /const overlay = e\.hurtTime > 0 \|\| e\.deathTime > 0 \? 0\.3 : 0;/.exec(renderer)
  || /const overlay = e\.hurtTime > 0 \? 0\.3 : 0;/.exec(renderer);
ok(!!flash, 'hurt flash uses RendererLivingEntity overlay 0.3');
ok(/setOverlay\(1, 0, 0, overlay\)/.test(renderer), 'hurt flash is a red overlay on every material');
ok((renderer.match(/const overlay = e\.hurtTime > 0/g) || []).length >= 1, 'hurt flash is driven by hurtTime');

// ---- 4. the doc's own exclusion, quoted so a future editor sees it --------
const docNote = readFileSync(new URL('./test-parity-golem.mjs', import.meta.url), 'utf8');
ok(/deliberately excluded from 1\.14\.4, 1\.13\.2/.test(docNote), 'doc exclusion for 1.8.9 is recorded in this test');

// Texture names pinned for the day the target moves (not used by the engine).
ok(TEXTURES.high.endsWith('iron_golem_crackiness_high.png'), 'high crack texture name');
ok(TEXTURES.medium.endsWith('iron_golem_crackiness_medium.png'), 'medium crack texture name');
ok(TEXTURES.low.endsWith('iron_golem_crackiness_low.png'), 'low crack texture name');

console.log(`\n${checks} checks, ${failed} failed`);
process.exit(failed ? 1 : 0);
