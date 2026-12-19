// Touch + controller mapping checks. No browser: the pure helpers in
// game/touch-math.js, the Input virtual-input API, the 11 PNG icons, the
// options labels and the build wiring are all checked in Node.
import { readFileSync, readdirSync } from 'node:fs';
import { setPlatform } from '../app/js/platform/platform.js';
import { Input } from '../app/js/game/input.js';
import { TouchControls } from '../app/js/game/touch.js';
import { DEFAULT_KEYS } from '../app/js/game/settings.js';
import { stickVector, stickCodes, buttonEdge, needsPointerLock, sprintFromFlick, DIR } from '../app/js/game/touch-math.js';
import { TOUCH_ICONS, looksLikePng } from '../app/js/gui/touch-textures.js';
import { MINECRAFTJS_EN } from '../app/js/gui/i18n.js';

let checks = 0, fails = 0;
const ok = (name, cond) => {
  checks++;
  if (!cond) { fails++; console.log('FAIL ' + name); } else console.log('ok   ' + name);
};
const near = (a, b, e = 1e-6) => Math.abs(a - b) <= e;

// ---------------------------------------------------------------- stick vector
{
  const v = stickVector(0, 0, 60, 12);
  ok('centred stick is not active', !v.active && v.nx === 0 && v.ny === 0);
  const dead = stickVector(8, 0, 60, 12);
  ok('inside the dead zone reads as zero', !dead.active && dead.x === 0);
  const edge = stickVector(12, 0, 60, 12);
  ok('dead-zone edge is still zero', !edge.active);
  const fwd = stickVector(0, -40, 60, 12);
  ok('up drag points forward (ny < -DIR)', fwd.ny < -DIR && fwd.active);
  ok('up drag is not sideways', fwd.nx === 0);
  const full = stickVector(0, -300, 60, 12);
  ok('drag past the rim clamps to the rim', near(full.ny, -1) && near(Math.hypot(full.nx, full.ny), 1));
  const diag = stickVector(200, 200, 60, 12);
  ok('diagonal clamps to unit length', near(Math.hypot(diag.nx, diag.ny), 1) && near(diag.nx, diag.ny));
  ok('clamped offset stays inside the radius', Math.hypot(diag.x, diag.y) <= 60 + 1e-9);
  const back = stickVector(0, 50, 60, 12), left = stickVector(-50, 0, 60, 12), right = stickVector(50, 0, 60, 12);
  ok('down drag is back', back.ny > DIR);
  ok('left drag is left', left.nx < -DIR);
  ok('right drag is right', right.nx > DIR);
  // A zero radius must not divide by zero
  const tiny = stickVector(5, 5, 0, 0);
  ok('zero radius still yields a unit vector', tiny.active && near(Math.hypot(tiny.nx, tiny.ny), 1));
}

// ---------------------------------------------------------------- key codes
{
  const keys = DEFAULT_KEYS;
  ok('forward code from an up drag', stickCodes(0, -1, keys).join() === keys.forward);
  ok('back code from a down drag', stickCodes(0, 1, keys).join() === keys.back);
  ok('left code from a left drag', stickCodes(-1, 0, keys).join() === keys.left);
  ok('right code from a right drag', stickCodes(1, 0, keys).join() === keys.right);
  ok('centred stick presses nothing', stickCodes(0, 0, keys).length === 0);
  ok('stick tries to sprint', !stickCodes(0, -1, keys).includes(keys.sprint));
  ok('no keys object is safe', stickCodes(1, 1, null).length === 0);
}

// ---------------------------------------------------------------- button edges
{
  let prev = false;
  prev = buttonEdge(false, true);
  ok('a fresh press is an edge', prev === true);
  prev = buttonEdge(true, true);
  ok('a held button is not an edge', prev === false);
  prev = buttonEdge(true, false);
  ok('a release is not an edge', prev === false);
  prev = buttonEdge(false, false);
  ok('an idle button is not an edge', prev === false);
  prev = buttonEdge(undefined, true);
  ok('a first poll with A down is an edge', prev === true);
}

// ---------------------------------------------------------------- sprint flick
{
  const st = { sprinting: false, forwardHeld: false, forwardTap: -1e9 };
  ok('one forward push does not sprint', sprintFromFlick(st, true, 1000) === false);
  ok('centring the stick stops the sprint', sprintFromFlick(st, false, 1100) === false);
  ok('second quick push starts a sprint', sprintFromFlick(st, true, 1200) === true);
  ok('holding forward keeps it', sprintFromFlick(st, true, 5000) === true);
  ok('two slow pushes do not sprint', (() => {
    const s = { sprinting: false, forwardHeld: false, forwardTap: -1e9 };
    sprintFromFlick(s, true, 0);
    sprintFromFlick(s, false, 100);
    return sprintFromFlick(s, true, 900) === false;
  })());
}

// ---------------------------------------------------------------- pointer lock gate
{
  ok('mouse in a world locks', needsPointerLock({ inWorld: true }));
  ok('touch never locks', needsPointerLock({ inWorld: true, touch: true }) === false);
  ok('a controller never locks', needsPointerLock({ inWorld: true, pad: true }) === false);
  ok('menus never lock', needsPointerLock({ inWorld: true, screenOpen: true }) === false);
  ok('the title screen never locks', needsPointerLock({ inWorld: false }) === false);
}

// ---------------------------------------------------------------- Input virtual API
{
  setPlatform({ on() {}, now: () => 0, loadSetting: () => null, saveSetting: () => {} });
  const settings = { keys: { ...DEFAULT_KEYS } };
  const input = new Input(settings);
  ok('input starts with no pointer lock', input.locked === false);
  input.setVirtual(settings.keys.forward, true);
  ok('virtual press sets the key down', input.down.has(settings.keys.forward));
  ok('virtual press is queued once', input.consumePresses().filter((c) => c === settings.keys.forward).length === 1);
  input.setVirtual(settings.keys.forward, true);
  ok('holding does not queue a second press', input.consumePresses().length === 0);
  input.setVirtual(settings.keys.forward, false);
  ok('virtual release lifts the key', !input.down.has(settings.keys.forward));
  ok('a virtual press never locks the pointer', input.locked === false);
  input.setVirtual('', true);
  ok('an empty code is ignored', input.down.size === 0);
  input.addLook(4, -3);
  const [dx, dy] = input.takeMouseDelta();
  ok('look drag reaches the mouse delta', dx === 4 && dy === -3);
  input.addLook(NaN, 2);
  ok('a bad look delta is ignored', input.dx === 0 && input.dy === 2);
  input.takeMouseDelta();

  ok('mouse wants the pointer lock in a world', input.wantsPointerLock(true, false) === true);
  input.touch = true;
  ok('touch play does not want the pointer lock', input.wantsPointerLock(true, false) === false);
  input.touch = false; input.pad = true;
  ok('controller play does not want the pointer lock', input.wantsPointerLock(true, false) === false);
  input.pad = false;
  ok('an open screen does not want the pointer lock', input.wantsPointerLock(true, true) === false);
  input.noteControl('touch');
  ok('noteControl records the input in use', input.lastControl === 'touch');
  input.noteControl('pad');
  ok('noteControl switches to a controller', input.lastControl === 'pad');
  input.noteControl('mouse');
  ok('noteControl goes back to the mouse', input.lastControl === 'mouse');
}

// ---------------------------------------------------------------- the 11 icons
{
  const dir = new URL('../app/assets/touch/', import.meta.url);
  const files = readdirSync(dir).filter((f) => f.endsWith('.png')).sort();
  ok('all 11 touch icons are in app/assets/touch', files.length === 11);
  for (const name of TOUCH_ICONS) {
    const bytes = readFileSync(new URL(name + '.png', dir));
    ok(name + '.png is a real PNG', looksLikePng(bytes));
    ok(name + '.png is not empty', bytes.length > 200);
  }
  ok('the icon list has no duplicates', new Set(TOUCH_ICONS).size === TOUCH_ICONS.length);
  ok('every icon file is in the list', files.every((f) => TOUCH_ICONS.includes(f.slice(0, -4))));
}

// ---------------------------------------------------------------- wiring
{
  const touch = readFileSync(new URL('../app/js/game/touch.js', import.meta.url), 'utf8');
  ok('touch presses keys through setVirtual', /input\.setVirtual\(/.test(touch) && !/input\.lock\(/.test(touch));
  ok('touch handles a joystick zone', /stickZone/.test(touch) && /stickVector\(/.test(touch));
  ok('touch has a tap and a hold gesture', /HOLD_MS/.test(touch) && /TAP_MS/.test(touch) && /worldTouch/.test(touch));
  ok('touch opens pause and inventory', /new PauseScreen\(/.test(touch) && /openInventory\(/.test(touch));
  ok('touch taps the hotbar', /selectSlot\(slot\)/.test(touch));
  ok('touch draws a fallback plate', /plate\(gui, b, pressed\)/.test(touch) && /widgets\.png/.test(touch));
  const pad = readFileSync(new URL('../app/js/game/gamepad.js', import.meta.url), 'utf8');
  ok('gamepad presses the same key codes', /input\.setVirtual\(/.test(pad));
  ok('gamepad reads the standard mapping', /axes\[0\]/.test(pad) && /axes\[2\]/.test(pad) && /buttons/.test(pad));
  ok('gamepad supports a menu cursor', /screenMode\(/.test(pad) && /cursor/.test(pad));
  const game = readFileSync(new URL('../app/js/game/game.js', import.meta.url), 'utf8');
  ok('the game ticks the touch overlay', /this\.touch\.update\(\)/.test(game));
  ok('the game ticks the controller', /this\.gamepad\.tick\(\)/.test(game));
  ok('the game renders the touch overlay', /this\.touch\.render\(gui\)/.test(game));
  ok('the game renders the controller cursor', /this\.gamepad\.render\(gui\)/.test(game));
  ok('mouse lock asks wantsPointerLock', /wantsPointerLock\(/.test(game));
  const opts = readFileSync(new URL('../app/js/gui/screens/options.js', import.meta.url), 'utf8');
  ok('Options has a touchscreen toggle', /'options\.touchscreen'/.test(opts));
  ok('Options has a controller toggle', /'options\.gamepad'/.test(opts));
  ok('touchscreen label is a word', MINECRAFTJS_EN['options.touchscreen'] === 'Touchscreen Mode');
  ok('controller label is a word', MINECRAFTJS_EN['options.gamepad'] === 'Controller Support');
  const build = readFileSync(new URL('../tools/build-share.mjs', import.meta.url), 'utf8');
  ok('the build inlines the touch icons', /__mcTouchTextures/.test(build) && /app\/assets\/touch/.test(build));
  const settings = readFileSync(new URL('../app/js/game/settings.js', import.meta.url), 'utf8');
  ok('the controller setting defaults on', /gamepad: true/.test(settings));
}


// ---------------------------------------------------------------- touch + open screen (regressions)
{
  const P = { on() {}, now: () => 1000, pxScale: 2, dpr: 2, loadSetting: () => null, saveSetting: () => {} };
  setPlatform(P);
  const makeGui = () => ({ width: 390, height: 844, scale: 2, assets: null, buttons: [], rects: [], quads: [],
    button(x, y, w, h, label) { this.buttons.push({ x, y, w, h, label }); }, rect() { this.rects.push(1); }, quad() { this.quads.push(1); },
    textCentered() {}, blit() {} });
  const makeTouchGame = (screen) => {
    const events = [];
    const input = new Input({ keys: { ...DEFAULT_KEYS } });
    const game = {
      gui: makeGui(),
      settings: { touchscreen: true, keys: { ...DEFAULT_KEYS } },
      input,
      inWorld: true,
      dead: false,
      hideGui: false,
      sound: { playUi() {} },
      screens: {
        current: screen,
        onMouse(e) { events.push(e); if (this.current && this.current.onMouse) this.current.onMouse(e); },
        onMove(e) { events.push({ move: true }); if (this.current && this.current.onMove) this.current.onMove(e); },
        close() { this.current = null; },
      },
      openInventory() {},
      events,
    };
    return game;
  };
  // Touch enabled while an inventory-like screen is already open, before the overlay was ever built:
  // render() and onStart() must build the layout first (old code threw reading closeBtn.x).
  {
    const screen = { recipeBook: null, recipeBookBtn: null, onMouse() { this.down = (this.down || 0) + 1; } };
    const game = makeTouchGame(screen);
    game.touch = new TouchControls(game);
    game.touch.seen = true; // a real touch happened (the one that switched touch on)
    let threw = null;
    try { game.touch.render(game.gui); } catch (e) { threw = e; }
    ok('render with a screen open before build does not throw', !threw, threw && threw.message);
    ok('render builds the overlay layout and close button', game.touch.layoutKey === '390x844' &&
      !!game.touch.closeBtn && game.touch.buttons.length === 10);
    ok('the screen close X is drawn over the open screen', game.gui.buttons.some((b) => b.label === 'X' && b.x === game.touch.closeBtn.x));
    threw = null;
    try { game.touch.onStart({ touches: [{ id: 5, x: 150, y: 300 }] }); } catch (e) { threw = e; }
    ok('touch start on an already open screen does not throw', !threw, threw && threw.message);
    ok('the touch is forwarded to the open screen as mouseDown', screen.down === 1 && game.touch.menuTouch === 5);
  }

  // A screen touch stays alive across ticks: update() must not drop menuTouch before touchend,
  // or the screen never receives mouseUp (sliders cannot drag, container items stick to the cursor).
  {
    const screen = { recipeBook: null, downs: [], ups: [], moves: 0, onMouse(e) { if (e.down) this.downs.push(e); else this.ups.push(e); }, onMove() { this.moves++; } };
    const game = makeTouchGame(screen);
    game.touch = new TouchControls(game);
    game.touch.seen = true;
    game.touch.onStart({ touches: [{ id: 7, x: 120, y: 200 }] });
    ok('screen touch records menuTouch', game.touch.menuTouch === 7);
    game.touch.update();
    game.touch.update();
    ok('ticks with a screen open keep menuTouch alive', game.touch.menuTouch === 7, String(game.touch.menuTouch));
    ok('ticks with a screen open do not emit a phantom mouseUp', screen.ups.length === 0);
    game.touch.onMove({ touches: [{ id: 7, x: 180, y: 230 }] });
    ok('screen drag updates the raw pointer and calls onMove', game.input.rawX === 360 && game.input.rawY === 460 && screen.moves === 1);
    game.touch.onEnd({ touches: [{ id: 7, x: 180, y: 230 }] });
    ok('screen touchend delivers mouseUp', screen.ups.length === 1 && game.touch.menuTouch === null);
  }

  // If a button opens a new screen while the finger is still down, the old gesture does not leak into it.
  {
    const first = { recipeBook: null, onMouse() {} };
    const second = { recipeBook: null, downs: 0, ups: 0, moves: 0, onMouse(e) { if (e.down) this.downs++; else this.ups++; }, onMove() { this.moves++; } };
    const game = makeTouchGame(first);
    game.touch = new TouchControls(game);
    game.touch.seen = true;
    game.touch.onStart({ touches: [{ id: 3, x: 100, y: 200 }] });
    game.screens.current = second; // first screen's button opened this one on mouseDown
    game.touch.update();
    game.touch.onMove({ touches: [{ id: 3, x: 140, y: 220 }] });
    game.touch.onEnd({ touches: [{ id: 3, x: 140, y: 220 }] });
    ok('a mid-gesture screen change does not send mouseMove/mouseUp to the new screen',
      second.moves === 0 && second.ups === 0 && second.downs === 0 && game.touch.menuTouch === null);
  }

  // The world stick still releases its keys when a screen opens mid-hold.
  {
    const screen = { recipeBook: null, onMouse() {} };
    const game = makeTouchGame(null);
    game.touch = new TouchControls(game);
    game.touch.seen = true;
    game.touch.render(game.gui);
    game.touch.onStart({ touches: [{ id: 2, x: 100, y: 700 }] });
    game.touch.onMove({ touches: [{ id: 2, x: 100, y: 600 }] });
    game.touch.update();
    ok('world stick holds the forward key', game.input.down.has(game.settings.keys.forward));
    game.screens.current = screen;
    game.touch.update();
    ok('opening a screen releases the world stick keys', !game.input.down.has(game.settings.keys.forward) && game.touch.stick.id === null);
  }
}

console.log('\n' + checks + ' checks, ' + fails + ' failed');
process.exit(fails ? 1 : 0);
