// Controller support (Gamepad API) with Bedrock's default layout:
// left stick move, right stick look, A jump, B sneak, X inventory, Y drop,
// LT use, RT attack, LB/RB cycle the hotbar, D-pad up perspective, right chat,
// Menu pause, left stick click sprint (two forward flicks also sprint), and
// the right stick scrolls menus, A clicks, B goes back.
//
// Sticks and buttons press the settings' key codes through
// Input.setVirtual(), so rebinding a key also rebinds the action and no
// gameplay code changes. While a screen is open the controller drives a
// virtual cursor; it never takes the mouse pointer lock.
//
// A pad that is merely plugged in changes nothing: it becomes the current
// input only after real stick/button activity, so keyboard and mouse play
// stays exactly as it was.
import { platform } from '../platform/platform.js';
import { buttonEdge, sprintFromFlick } from './touch-math.js';

const DEAD = 0.32;
const LOOK = 9;      // canvas pixels of look per frame at full stick deflection
const CURSOR = 5;    // GUI pixels the cursor moves per frame at full deflection

export class GamepadControls {
  constructor(game) {
    this.game = game;
    this.prev = [];
    this.cursor = { x: null, y: null };
    this.last = null;
    this.sprintState = { sprinting: false, forwardHeld: false, forwardTap: -1e9 };
    this.scrollAt = 0;
  }

  pad() {
    if (typeof navigator === 'undefined' || !navigator.getGamepads) return null;
    let pads;
    try { pads = navigator.getGamepads(); } catch (e) { return null; }
    for (const p of pads) if (p && p.connected && p.buttons && p.axes) return p;
    return null;
  }

  get active() {
    return !!this.last && this.game.input.lastControl === 'pad';
  }

  down(pad, i) { const b = pad.buttons[i]; return !!b && (b.pressed || b.value > 0.5); }

  // Any real controller activity: a button held or a stick past the idle drift
  wasUsed(pad) {
    for (const b of pad.buttons) if (b && (b.pressed || b.value > 0.2)) return true;
    for (const a of pad.axes) if (Math.abs(a || 0) > 0.2) return true;
    return false;
  }

  pressed(pad, i) {
    const now = this.down(pad, i);
    const was = !!this.prev[i];
    this.prev[i] = now;
    return buttonEdge(was, now);
  }

  // One key press through the ordinary key path (pause, chat, drop, ...)
  tapKey(code) {
    if (!code) return;
    const input = this.game.input;
    input.emit('key', { code, down: true, repeat: false });
    input.emit('key', { code, down: false, repeat: false });
  }

  // Holds that only make sense while playing
  releasePlay() {
    const input = this.game.input, k = this.game.settings.keys;
    this.sprintState.sprinting = false;
    for (const bind of ['forward', 'back', 'left', 'right', 'jump', 'sneak', 'sprint', 'use', 'attack']) {
      if (k[bind]) input.setVirtual(k[bind], false);
    }
  }

  // Called when the pad goes away or the setting is off. It only touches the
  // keyboard state once, on the frame the pad was last active: a pad that was
  // never used (the usual desktop case) must not lift the touch stick's keys
  // or clear the locked flag every tick.
  release() {
    const input = this.game.input;
    if (this.last) {
      this.releasePlay();
      this.prev = [];
      this.last = null;
      this.sprintState.sprinting = false;
      this.sprintState.forwardHeld = false;
      // drop the artificial locked flag the pad set while playing
      try { if (typeof document !== 'undefined' && !document.pointerLockElement) input.locked = false; }
      catch { input.locked = false; }
    }
    input.pad = false;
  }

  // Once per rendered frame, before the tick reads input
  tick() {
    const g = this.game, input = g.input;
    if (g.settings.gamepad === false) { this.release(); return; }
    const pad = this.pad();
    if (!pad) { this.release(); return; }
    if (this.wasUsed(pad)) input.noteControl('pad');
    input.pad = input.lastControl === 'pad';
    if (!input.pad) { this.prev = []; this.last = pad; return; }
    if (g.screens.current) this.screenMode(pad);
    else if (g.inWorld) this.playMode(pad);
    else this.releasePlay();
    this.last = pad;
  }

  playMode(pad) {
    const g = this.game, input = g.input, k = g.settings.keys;
    // The pad is the input in use: no pointer lock, but movement and look read
    // the same locked flag the mouse sets.
    if (!input.locked) input.locked = true;
    const ax = pad.axes[0] || 0, ay = pad.axes[1] || 0;
    const forward = ay < -DEAD;
    input.setVirtual(k.forward, forward);
    input.setVirtual(k.back, ay > DEAD);
    input.setVirtual(k.left, ax < -DEAD);
    input.setVirtual(k.right, ax > DEAD);
    if (this.pressed(pad, 10)) this.sprintState.sprinting = true; // L3
    const sprinting = sprintFromFlick(this.sprintState, forward, platform().now());
    input.setVirtual(k.sprint, forward && sprinting);
    // Bedrock layout: A jump, B sneak, LT use, RT attack
    input.setVirtual(k.jump, this.down(pad, 0));
    input.setVirtual(k.sneak, this.down(pad, 1));
    input.setVirtual(k.use, this.down(pad, 6));
    input.setVirtual(k.attack, this.down(pad, 7));
    // Right stick looks around
    const rx = pad.axes[2] || 0, ry = pad.axes[3] || 0;
    if (Math.abs(rx) > 0.12 || Math.abs(ry) > 0.12) input.addLook(rx * LOOK, ry * LOOK);
    // Taps: X inventory, Y drop, View player list, D-pad up perspective,
    // down pick block, right chat, Menu pause, bumpers cycle the hotbar
    if (this.pressed(pad, 2)) this.tapKey(k.inventory);
    if (this.pressed(pad, 3)) this.tapKey(k.drop);
    if (this.pressed(pad, 8)) this.tapKey(k.playerlist);
    if (this.pressed(pad, 11)) this.tapKey(k.pickItem);
    if (this.pressed(pad, 12)) this.tapKey(k.perspective);
    if (this.pressed(pad, 13)) this.tapKey(k.pickItem);
    if (this.pressed(pad, 15)) this.tapKey(k.chat);
    if (this.pressed(pad, 9)) this.tapKey('Escape');
    if (this.pressed(pad, 4)) g.selectSlot((g.heldSlot + 8) % 9);
    if (this.pressed(pad, 5)) g.selectSlot((g.heldSlot + 1) % 9);
  }

  screenMode(pad) {
    const g = this.game, input = g.input, gui = g.gui;
    this.releasePlay(); // never keep walking behind an open menu
    if (this.cursor.x === null) { this.cursor.x = gui.width / 2; this.cursor.y = gui.height / 2; }
    const ax = pad.axes[0] || 0, ay = pad.axes[1] || 0;
    let mx = Math.abs(ax) > 0.15 ? ax : 0, my = Math.abs(ay) > 0.15 ? ay : 0;
    if (this.down(pad, 14)) mx = -1;
    if (this.down(pad, 15)) mx = 1;
    if (this.down(pad, 12)) my = -1;
    if (this.down(pad, 13)) my = 1;
    const speed = CURSOR * (this.down(pad, 10) ? 2.5 : 1);
    this.cursor.x = Math.max(1, Math.min(gui.width - 1, this.cursor.x + mx * speed));
    this.cursor.y = Math.max(1, Math.min(gui.height - 1, this.cursor.y + my * speed));
    // Right stick scrolls the lists, like Bedrock's menus
    const sy = pad.axes[3] || 0;
    if (Math.abs(sy) > 0.55) {
      const now = platform().now();
      if (now - this.scrollAt > 120) { this.scrollAt = now; g.screens.onWheel(Math.sign(sy)); }
    }
    const scale = gui.scale || 1;
    input.rawX = this.cursor.x * scale;
    input.rawY = this.cursor.y * scale;
    g.screens.onMove();
    if (this.pressed(pad, 0)) { // A clicks
      input.emit('mouse', { code: 'mouse0', button: 0, down: true, shift: false });
      input.emit('mouse', { code: 'mouse0', button: 0, down: false, shift: false });
    }
    if (this.pressed(pad, 1) || this.pressed(pad, 9)) this.tapKey('Escape'); // B / Menu back
    if (this.pressed(pad, 3)) this.tapKey('Tab'); // Y: next field
  }

  // Cursor over the screen it is clicking: a small ring, not the mouse arrow
  render(gui) {
    if (!this.active || !this.game.screens.current || this.cursor.x === null) return;
    const x = Math.round(this.cursor.x), y = Math.round(this.cursor.y);
    gui.rect(x - 5, y - 5, x + 6, y + 6, 0xcc101010);
    gui.rect(x - 4, y - 4, x + 5, y + 5, 0xccffffff);
    gui.rect(x - 3, y - 3, x + 4, y + 4, 0xcc101010);
    gui.rect(x - 1, y - 1, x + 2, y + 2, 0xffffffff);
  }
}
