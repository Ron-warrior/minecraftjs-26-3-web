// Parity lock for docs/scroll-zoom.md and docs/zoom-frametime-packed-builds.md
// (friend's 26.3 client, GPL-3.0; see NOTICE). Behaviour locked here:
//   - hold zoom starts at quarter FOV, wheel up zooms in, wheel down zooms out,
//     the wheel is consumed before hotbar/spectator scrolling, magnification is
//     bounded, release restores normal FOV and the next hold starts at quarter.
//   - the FOV change is a 150 ms elapsed-time transition in both directions,
//     a reversal starts from the current FOV, and menus / unlocked input /
//     disabled zoom keep the normal wheel behaviour.
import { setPlatform, platform } from '../app/js/platform/platform.js';
import { zoomActive, zoomFov, scrollZoom } from '../app/js/game/zoom.js';

let clock = 1000;
setPlatform({ now: () => clock });

let fails = 0;
const checks = [];
function eq(name, got, want) {
  const ok = Object.is(got, want) || (typeof got === 'number' && typeof want === 'number' && Math.abs(got - want) < 1e-9);
  checks.push(ok);
  if (!ok) { fails++; console.log(`FAIL ${name}: got ${got}, want ${want}`); }
  else console.log(`ok   ${name}`);
}
function near(name, got, want, eps = 1e-6) {
  const ok = Math.abs(got - want) <= eps;
  checks.push(ok);
  if (!ok) { fails++; console.log(`FAIL ${name}: got ${got}, want ${want} +- ${eps}`); }
  else console.log(`ok   ${name}`);
}
function ok(name, value) { eq(name, !!value, true); }

// A game stub that satisfies exactly what zoom.js reads.
function makeGame(over = {}) {
  const input = { locked: true, down: new Set(), wheel: 0, isDown: (k) => k === 'zoom' };
  return {
    settings: { zoomEnabled: true }, inWorld: true, dead: false,
    screens: { current: null }, input, ...over,
  };
}
function reset(game) {
  game._zoomFactor = undefined; game._zoomLens = null; game._zoomWasActive = false;
  clock = 1000;
}
// factor = returned fov / base fov; base 100 so the factor is easy to read.
function factorOf(game, base = 100) { return zoomFov(game, base) / base; }
// A wheel change only lands on the next frame: zoomFov registers the new
// target on the frame it first sees it, then eases over 150 ms.
function settle(game) { factorOf(game); clock += 200; return factorOf(game); }

// ---- 1. zoomActive gate ---------------------------------------------------
{
  const g = makeGame();
  ok('zoom active while the key is held in a locked world', zoomActive(g));
  eq('zoom needs the key', zoomActive(makeGame({ input: { locked: true, down: new Set(), wheel: 0, isDown: () => false } })), false);
  eq('zoom off when the option is disabled', zoomActive(makeGame({ settings: { zoomEnabled: false } })), false);
  eq('zoom off before a world exists', zoomActive(makeGame({ inWorld: false })), false);
  eq('zoom off while dead', zoomActive(makeGame({ dead: true })), false);
  eq('zoom off with a screen open', zoomActive(makeGame({ screens: { current: {} } })), false);
  eq('zoom off when the pointer is unlocked', zoomActive(makeGame({ input: { locked: false, down: new Set(), wheel: 0, isDown: (k) => k === 'zoom' } })), false);
  const f3 = makeGame(); f3.input.down.add('F3');
  eq('zoom off while F3 is held', zoomActive(f3), false);
}

// ---- 2. quarter FOV hold + 150 ms transition both ways ---------------------
{
  const g = makeGame(); reset(g);
  near('first frame still at normal FOV (transition starts here)', factorOf(g), 1);
  clock = 1075; // half of 150 ms
  near('75 ms in: smoothstep midpoint 0.625', factorOf(g), 0.625);
  clock = 1150;
  near('150 ms in: quarter FOV reached', factorOf(g), 0.25);
  clock = 1200;
  near('held: stays at quarter FOV', factorOf(g), 0.25);
  g.input.isDown = () => false; // release
  near('release starts from the held FOV', factorOf(g), 0.25);
  clock = 1275;
  near('release 75 ms: back through the midpoint', factorOf(g), 0.625);
  clock = 1350;
  near('release 150 ms: normal FOV restored', factorOf(g), 1);
}

// ---- 3. elapsed time, not frame count -------------------------------------
{
  const g = makeGame(); reset(g);
  factorOf(g);
  clock = 1200; // 200 ms with no frame in between
  near('one long frame lands exactly on the target', factorOf(g), 0.25);
}

// ---- 4. reversal starts from the current FOV ------------------------------
{
  const g = makeGame(); reset(g);
  factorOf(g);
  clock = 1075;
  near('mid-transition factor', factorOf(g), 0.625);
  g.input.isDown = () => false; // reverse back to normal
  near('reversal keeps the current FOV', factorOf(g), 0.625);
  clock = 1150;
  near('reverse half way from 0.625 to 1', factorOf(g), 0.8125);
  clock = 1225;
  near('reverse done', factorOf(g), 1);
}

// ---- 5. wheel zoom direction and bounds ----------------------------------
{
  const g = makeGame(); reset(g);
  factorOf(g); // lens at quarter, held
  g.input.wheel = -1; // wheel up
  eq('wheel up is consumed by zoom', scrollZoom(g), true);
  eq('wheel is zeroed so the hotbar does not also scroll', g.input.wheel, 0);
  clock += 200; // let the FOV transition land
  near('wheel up reduces the FOV factor (more magnification)', settle(g), 0.25 / 1.15, 1e-9);

  const out = makeGame(); reset(out); factorOf(out);
  out.input.wheel = 1; // wheel down
  scrollZoom(out);
  clock += 200;
  near('wheel down raises the FOV factor (less magnification)', settle(out), 0.25 * 1.15, 1e-9);

  const many = makeGame(); reset(many); factorOf(many);
  many.input.wheel = -400;
  scrollZoom(many);
  near('magnification is bounded at 1/32', many._zoomFactor, 1 / 32);
  many.input.wheel = 400;
  scrollZoom(many);
  near('magnification is bounded at 0.75', many._zoomFactor, 0.75);
}

// ---- 6. no zoom -> normal wheel behaviour --------------------------------
{
  const idle = makeGame({ input: { locked: true, down: new Set(), wheel: 3, isDown: () => false } });
  eq('wheel is left for the hotbar when zoom is not held', scrollZoom(idle), false);
  eq('wheel untouched when zoom is not held', idle.input.wheel, 3);

  const menu = makeGame({ screens: { current: {} }, input: { locked: true, down: new Set(), wheel: 2, isDown: (k) => k === 'zoom' } });
  eq('menus keep the normal wheel', scrollZoom(menu), false);
  eq('menu wheel untouched', menu.input.wheel, 2);

  const off = makeGame({ settings: { zoomEnabled: false }, input: { locked: true, down: new Set(), wheel: 1, isDown: (k) => k === 'zoom' } });
  eq('disabled zoom keeps the normal wheel', scrollZoom(off), false);
  eq('disabled zoom leaves the wheel', off.input.wheel, 1);
  eq('empty wheel is not consumed', scrollZoom(makeGame()), false);
}

// ---- 7. the next hold starts at quarter FOV, not the last wheel step -----
{
  const g = makeGame(); reset(g);
  factorOf(g);
  g.input.wheel = -20; scrollZoom(g); // deep zoom
  near('deep wheel zoom applied', settle(g), 1 / 32);
  g.input.isDown = () => false;
  near('release restores normal FOV', settle(g), 1);
  g.input.isDown = (k) => k === 'zoom';
  near('next hold starts at the usual quarter FOV', settle(g), 0.25);
  eq('transient lens target is the held FOV', g._zoomLens && g._zoomLens.to, 0.25);
}

// ---- 8. menus and focus loss drop the transient lens ---------------------
{
  const g = makeGame(); reset(g);
  factorOf(g); clock += 150; near('zoomed', factorOf(g), 0.25);
  g.screens.current = {};
  near('screen open: normal FOV, no lens', factorOf(g), 1);
  eq('lens cleared while a screen is open', g._zoomLens, null);
  g.screens.current = null; g.input.locked = false;
  near('pointer unlocked: normal FOV', factorOf(g), 1);
  eq('lens cleared while unlocked', g._zoomLens, null);
  eq('quarter factor restored for the next hold', g._zoomFactor, 0.25);
}

// ---- 9. the game consumes the wheel before the hotbar --------------------
{
  const src = (await import('node:fs')).readFileSync(new URL('../app/js/game/game.js', import.meta.url), 'utf8');
  const zoomAt = src.indexOf('scrollZoom(this);');
  const hotbarAt = src.indexOf('Mouse wheel hotbar scroll');
  ok('game.js calls scrollZoom', zoomAt > 0);
  ok('scrollZoom runs before the hotbar/spectator wheel block', zoomAt > 0 && hotbarAt > zoomAt);
  ok('game.js zeroes the wheel after both', src.indexOf('this.input.wheel = 0;', hotbarAt) > hotbarAt);
  const zoomSrc = (await import('node:fs')).readFileSync(new URL('../app/js/game/zoom.js', import.meta.url), 'utf8');
  ok('the transition is the documented 150 ms', /\/\s*150\)/.test(zoomSrc));
  ok('the transition is elapsed-time based', zoomSrc.includes('platform().now()'));
  ok('smoothstep easing', zoomSrc.includes('t*t*(3-2*t)'));
}

console.log(`\n${checks.length} checks, ${fails} failed`);
process.exit(fails ? 1 : 0);
