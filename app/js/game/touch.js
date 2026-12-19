// Touch controls (Bedrock-style overlay) for phones and tablets.
//
// Layout follows the friend client's touch.js: a walking stick in the lower
// left, jump/sneak/sprint/interact clustered at the right thumb, a small top
// row (emote, chat, menu) and the inventory slot at the end of the hotbar.
// The art is the 11 PNGs in app/assets/touch (gui/touch-textures.js); a
// missing icon falls back to the vanilla 9-slice plate.
//
// World gestures, as the owner asked for: a tap breaks (attack), a still hold
// places/uses, a drag turns the camera. The interact button holds use as well.
//
// Everything the overlay presses goes through Input.setVirtual(), so the
// movement, interaction, hotbar and screen code is unchanged. Touch is only
// active while a finger is the input in use: keyboard/mouse play never sees
// this overlay and never loses its pointer lock. The reverse is also true —
// touching the controller hands control to gamepad.js.
//
// Menus: a touch is a mouse on every existing screen, so pause, inventory,
// chat, Modules, Convert and the world list all work unchanged. A small X
// over in-world screens closes them (touch has no Escape key). Text fields
// still need the OS keyboard; that gap is unchanged.
import { platform } from '../platform/platform.js';
import { ChatScreen } from '../gui/screens/chat.js';
import { PauseScreen } from '../gui/screens/pause.js';
import { InventoryScreen, CreativeScreen } from '../gui/screens/containers.js';
import { touchTextures } from '../gui/touch-textures.js';
import { stickVector, stickCodes, sprintFromFlick, DIR } from './touch-math.js';

const LOOK_SCALE = 1;       // CSS pixels of drag -> look pixels (the frame applies sensitivity)
const HOLD_MS = 350;        // still hold on the world: place/use starts (a tap is well under this)
const TAP_MS = 250;         // shorter still touch: a break/hit tap
const TAP_ATTACK_MS = 140;  // a tap holds attack this long, so the swing and a mining tick land
const MOVE_CANCEL = 10;     // GUI pixels of drag turns a hold into a look

const WHITE = [1, 1, 1, 1];
const PRESSED = [0.72, 0.72, 0.72, 1];

export class TouchControls {
  constructor(game) {
    this.game = game;
    this.seen = false;    // a real touch happened this session
    this.force = false;   // ?touch=1
    try {
      const q = new URLSearchParams(location.search || '');
      this.force = q.get('touch') === '1';
    } catch { /* non-browser */ }
    this.buttons = [];
    this.layoutKey = '';
    this.held = new Map();      // touch id -> button
    this.lookId = null;
    this.lookX = 0;
    this.lookY = 0;
    this.worldTouch = null;     // { id, x, y, t, moved, using }
    this.menuTouch = null;
    this.menuScreen = null;
    this.menuXY = null;
    this.autoRelease = [];      // { code, t } one-shot codes (a tap's attack)
    this.stickHeld = new Set(); // codes the stick pressed, so it never lifts a controller's keys
    this.stick = { id: null, homeX: 0, homeY: 0, cx: 0, cy: 0, r: 0, nx: 0, ny: 0 };
    this.sprintLatch = false;   // the sprint button toggles sprint, like Bedrock's
    this.sprintState = { sprinting: false, forwardHeld: false, forwardTap: -1e9 };
    this.flash = null;          // { name, until } a tapped button flash
    this.lastTouch = 0;
    this.lastMouse = 0;
    // Start the icon loads now, not on the first touch: the overlay's first
    // frame should already have its art (a missing PNG keeps the fallback).
    try { touchTextures(game.gui && game.gui.assets); } catch { /* no device yet */ }
    const P = platform();
    P.on('touchstart', (e) => this.onStart(e));
    P.on('touchmove', (e) => this.onMove(e));
    P.on('touchend', (e) => this.onEnd(e));
    // Java 1.8.9 has no touch overlay: when a real mouse drives, the overlay
    // stays off even if the setting is on (a hybrid laptop must not pin it on).
    // A mouse event that arrives just after a finger is the browser's emulated
    // click for that finger, not a real mouse: it must not switch the overlay
    // off on the first touch of a session.
    P.on('mousemove', () => {
      const now = platform().now();
      if (this.enabled && now - this.lastTouch < 1000) return;
      this.lastMouse = now;
    });
    // Suppress scroll/zoom and the emulated mouse events for all touch play,
    // not only after the first tick (the first touch of a session arrived
    // before update() had set the flag, so it produced a mouse click too).
    try { P.suppressTouchEmulation = this.enabled; } catch { /* older platform */ }
  }

  get gui() { return this.game.gui; }
  get enabled() {
    try { return !!this.game.settings.touchscreen || this.force; } catch { return this.force; }
  }
  get active() {
    if (!this.enabled || (!this.seen && !this.force)) return false;
    // A controller or the mouse is the input in use: the overlay stays away
    try { if (this.game.input.lastControl === 'pad') return false; } catch { /* non-browser */ }
    // A held pointer lock can only come from the mouse.
    try { if (typeof document !== 'undefined' && document.pointerLockElement) return false; } catch { /* ignore */ }
    try { if (this.lastMouse > this.lastTouch) return false; } catch { /* ignore */ }
    return true;
  }

  visible() {
    const g = this.game;
    return this.active && g.inWorld && !g.screens.current && !g.hideGui && !g.dead;
  }
  // One touch affordance over open in-world screens: they have no universal
  // way out on touch (no Escape key). Not on the title (native backs exist)
  // and never over death (Respawn is mandatory).
  closeVisible() {
    const g = this.game;
    if (!this.active || !g.inWorld || !g.screens.current || g.dead) return false;
    // The recipe book is a modal with its own large close button; keep the
    // global top-left X hidden so a tap there cannot close the whole container.
    const book = g.screens.current.recipeBook;
    if (book && book.isOpen) return false;
    return true;
  }

  // ---------------------------------------------------------------- layout

  build() {
    const gui = this.gui, W = gui && gui.width, H = gui && gui.height;
    if (!(W > 0 && H > 0)) return;
    const key = W + 'x' + H;
    if (key === this.layoutKey) return;
    this.layoutKey = key;
    const k = Math.max(0.75, Math.min(1.45, Math.min(W / 490, H / 940) * 1.15));
    const pad = Math.round(6 * k), gap = Math.round(6 * k);
    const big = Math.round(56 * k), mid = Math.round(44 * k), mini = Math.round(30 * k);
    const jumpX = W - pad - big;
    const jumpY = Math.round(H * 0.54);
    const topX = Math.round(W / 2) - Math.round((mini * 3 + gap * 2) / 2);
    this.buttons = [
      { id: 'emote', x: topX, y: pad, w: mini, h: mini, tex: 'emote', kind: 'tap', label: ':' },
      { id: 'chat', x: topX + mini + gap, y: pad, w: mini, h: mini, tex: 'chat', kind: 'tap', label: 'CHAT' },
      { id: 'menu', x: topX + (mini + gap) * 2, y: pad, w: mini, h: mini, tex: 'menu', kind: 'tap', label: 'II' },
      { id: 'jump', x: jumpX, y: jumpY, w: big, h: big, tex: 'jump', kind: 'hold', bind: 'jump', label: 'JUMP' },
      { id: 'sprint', x: jumpX - mid - gap, y: jumpY + Math.round((big - mid) / 2), w: mid, h: mid, tex: 'sprint', kind: 'sprint', label: 'SPR' },
      { id: 'sneak', x: jumpX + Math.round((big - mid) / 2), y: jumpY + big + gap, w: mid, h: mid, tex: 'sneak', kind: 'hold', bind: 'sneak', label: 'SNK' },
      // the interact button (use/place, held like Java's right click)
      { id: 'interact', x: jumpX - mid - gap, y: jumpY + big + gap, w: mid, h: mid, tex: 'interact', kind: 'hold', bind: 'use', label: 'USE' },
      // Bedrock has no pick-block or perspective touch button; they sit in the free top-left corner
      { id: 'pickblock', x: pad, y: pad, w: Math.round(32 * k), h: Math.round(32 * k), tex: 'pick_block', kind: 'tap', label: 'PICK' },
      { id: 'perspective', x: pad, y: pad + Math.round(32 * k) + gap, w: Math.round(32 * k), h: Math.round(32 * k), tex: 'perspective', kind: 'tap', label: 'F5' },
      // the inventory slot at the right end of the hotbar, like Bedrock's "..."
      { id: 'inventory', x: Math.round(W / 2) + 94, y: H - 24, w: 20, h: 22, kind: 'tap', label: '...' },
    ];
    const r = Math.round(62 * k);
    this.stick.r = r;
    this.stick.homeX = pad + r;
    this.stick.homeY = H - pad - r;
    this.stick.nx = 0;
    this.stick.ny = 0;
    this.hotbar = { x0: Math.floor(W / 2) - 91, w: 182, y0: H - 26, h: 26 };
    this.stickZone = { x1: Math.min(Math.round(W * 0.55), W - 150), y0: Math.round(H * 0.45) };
    this.closeBtn = { x: 4, y: 4, w: 30, h: 20 };
  }

  layout() {
    this.build();
    const s = this.stick;
    return {
      W: this.gui.width, H: this.gui.height,
      buttons: this.buttons,
      closeBtn: this.closeBtn,
      hotbar: this.hotbar,
      joyZone: { x1: this.stickZone.x1, y0: this.stickZone.y0 },
      stick: { homeX: s.homeX, homeY: s.homeY, r: s.r },
    };
  }

  buttonAt(x, y) {
    // Small hit slop: fingers miss small targets, and a miss becomes a look
    // drag (the "glitchy" feel) instead of a button press.
    const S = 4;
    for (const b of this.buttons) {
      if (x >= b.x - S && x < b.x + b.w + S && y >= b.y - S && y < b.y + b.h + S) return b;
    }
    return null;
  }

  hotbarSlot(x, y) {
    const h = this.hotbar;
    if (y < h.y0 || y >= h.y0 + h.h || x < h.x0 || x >= h.x0 + h.w) return -1;
    return Math.max(0, Math.min(8, Math.floor((x - h.x0) / 20)));
  }

  // ---------------------------------------------------------------- coordinates

  // CSS px -> GUI px (mirrors ScreenManager._mouse)
  toGui(cx, cy) {
    const g = this.game;
    let px = 1;
    try { px = platform().pxScale || platform().dpr || 1; } catch { /* keep 1 */ }
    return [cx * px / g.gui.scale, cy * px / g.gui.scale];
  }
  rawOf(t) {
    let px = 1;
    try { px = platform().pxScale || platform().dpr || 1; } catch { /* keep 1 */ }
    return [t.x * px, t.y * px];
  }

  // ---------------------------------------------------------------- virtual input

  _tap(code, holdMs) {
    const input = this.game.input;
    if (!code) return;
    input.setVirtual(code, true);
    this.autoRelease.push({ code, t: platform().now() + holdMs });
  }

  // The stick presses its own codes and lifts only those, so a controller
  // mapping the same keys is not cancelled every tick by a centred stick.
  _applyStick(codes) {
    const input = this.game.input;
    const want = new Set(codes.filter(Boolean));
    for (const code of want) { input.setVirtual(code, true); this.stickHeld.add(code); }
    for (const code of [...this.stickHeld]) {
      if (!want.has(code)) { input.setVirtual(code, false); this.stickHeld.delete(code); }
    }
  }

  _releaseButton(b) {
    const g = this.game;
    if (b.kind === 'hold') g.input.setVirtual(g.settings.keys[b.bind], false);
  }

  _pressButton(b, id) {
    const g = this.game;
    try { g.sound.playUi('gui.button.press', 1); } catch { /* no audio yet */ }
    if (b.kind === 'sprint') {
      this.sprintLatch = !this.sprintLatch;
      if (!this.sprintLatch) g.input.setVirtual(g.settings.keys.sprint, false);
      return;
    }
    if (b.kind === 'hold') {
      g.input.setVirtual(g.settings.keys[b.bind], true);
      this.held.set(id, b);
      return;
    }
    this.flash = { name: b.id, until: platform().now() + 160 };
    this._tapButton(b);
  }

  _tapButton(b) {
    const g = this.game, k = g.settings.keys;
    const cur = g.screens.current;
    const toggle = (Screen, open) => {
      if (cur instanceof Screen) { try { g.screens.close(); } catch { /* ignore */ } }
      else { try { open(); } catch { /* ignore */ } }
    };
    switch (b.id) {
      case 'menu': {
        // Bedrock's menu button opens the pause menu (and closes it again)
        if (cur instanceof PauseScreen) { try { g.screens.close(); } catch { /* ignore */ } }
        else { try { g.screens.open(new PauseScreen(g)); } catch { /* ignore */ } }
        return;
      }
      case 'inventory': {
        if (cur instanceof InventoryScreen || cur instanceof CreativeScreen) { try { g.screens.close(); } catch { /* ignore */ } }
        else { try { g.openInventory(); } catch { /* ignore */ } }
        return;
      }
      case 'chat': {
        if (cur instanceof ChatScreen) { try { g.screens.close(); } catch { /* ignore */ } }
        else { try { g.input.suppressNextChar = true; g.screens.open(new ChatScreen(g, '')); } catch { /* ignore */ } }
        return;
      }
      case 'emote': {
        // Bedrock's emote menu: chat is the nearest screen this client has
        try { g.input.suppressNextChar = true; g.screens.open(new ChatScreen(g, '')); } catch { /* ignore */ }
        return;
      }
      case 'pickblock': this._tap(k.pickItem, 60); return;
      case 'perspective': try { g.thirdPerson = (g.thirdPerson + 1) % 3; g.superSecret = null; } catch { /* ignore */ } return;
      default: return;
    }
  }

  // ---------------------------------------------------------------- per tick

  update() {
    const g = this.game, input = g.input, P = platform();
    const on = this.active;
    try { P.suppressTouchEmulation = this.enabled; } catch { /* older platform */ }
    input.touch = on;
    if (!on) {
      // Hand the artificial locked flag back to the mouse (a real pointer lock
      // is the platform's, not ours)
      try { if (typeof document !== 'undefined' && !document.pointerLockElement) g.input.locked = false; }
      catch { g.input.locked = false; }
      this.releaseAll();
      return;
    }
    // One-shot codes (a tap's attack) lift after their short hold
    if (this.autoRelease.length) {
      const now = P.now();
      this.autoRelease = this.autoRelease.filter((r) => {
        if (now < r.t) return true;
        input.setVirtual(r.code, false);
        return false;
      });
    }
    // Keep an in-progress menu touch alive while a screen is open: its
    // touchend must reach the screen as mouseUp (sliders, container slots).
    if (g.screens.current) { this.releaseAll(true); return; }
    if (!g.inWorld || g.dead) { this.releaseAll(); return; }
    if (!g.input.locked) g.input.locked = true; // the flag movement and look gate on; no pointer lock needed
    const s = this.stick;
    const sprinting = sprintFromFlick(this.sprintState, s.ny < -DIR, P.now());
    this._applyStick(stickCodes(s.nx, s.ny, g.settings.keys));
    const wantSprint = !!g.settings.keys.sprint && s.ny < -DIR && (this.sprintLatch || sprinting);
    input.setVirtual(g.settings.keys.sprint, wantSprint);
    if (!wantSprint) this.stickHeld.delete(g.settings.keys.sprint);
    // A still hold on the world places/uses; a drag turns the camera
    const h = this.worldTouch;
    if (h && !h.moved && !h.using && P.now() - h.t > HOLD_MS) {
      h.using = true;
      input.setVirtual(g.settings.keys.use, true);
    }
  }

  releaseAll(keepMenu = false) {
    const input = this.game.input;
    this._applyStick([]);
    for (const b of [...this.held.values()]) this._releaseButton(b);
    this.held.clear();
    for (const r of this.autoRelease) input.setVirtual(r.code, false);
    this.autoRelease.length = 0;
    const h = this.worldTouch;
    if (h && h.using) input.setVirtual(this.game.settings.keys.use, false);
    this.worldTouch = null;
    this.stick.id = null; this.stick.nx = 0; this.stick.ny = 0;
    this.lookId = null;
    if (!keepMenu) { this.menuTouch = null; this.menuScreen = null; this.menuXY = null; }
  }

  // ---------------------------------------------------------------- touch events ({touches:[{id,x,y}]}, CSS px)

  onStart(e) {
    this.seen = true;
    try { this.lastTouch = platform().now(); } catch { /* ignore */ }
    if (!this.enabled) return;
    const g = this.game;
    try { g.input.noteControl('touch'); } catch { /* ignore */ }
    if (g.screens.current) {
      for (const t of e.touches) this.screenStart(t);
      return;
    }
    if (!g.inWorld || g.dead) return;
    for (const t of e.touches) this.pressStart(t);
  }

  screenStart(t) {
    const g = this.game;
    if (this.menuTouch !== null) return;
    // A screen can already be open when touch is first enabled (Options).
    // Build the overlay layout now so closeBtn/layout exist before render.
    this.build();
    const [gx, gy] = this.toGui(t.x, t.y);
    const c = this.closeBtn;
    if (this.closeVisible() && gx >= c.x && gx < c.x + c.w && gy >= c.y && gy < c.y + c.h) {
      try { g.sound.playUi('gui.button.press', 1); } catch { /* ignore */ }
      this.flash = { name: 'close', until: platform().now() + 160 };
      try { g.screens.close(); } catch { /* ignore */ }
      return;
    }
    this.menuTouch = t.id;
    this.menuScreen = g.screens.current;
    this.menuXY = [gx, gy];
    const [rx, ry] = this.rawOf(t);
    g.input.rawX = rx; g.input.rawY = ry;
    try { g.screens.onMouse({ down: true, button: 0 }); } catch { /* ignore */ }
  }

  pressStart(t) {
    const g = this.game;
    const [x, y] = this.toGui(t.x, t.y);
    const b = this.buttonAt(x, y);
    if (b) { this._pressButton(b, t.id); return; }
    const slot = this.hotbarSlot(x, y);
    if (slot >= 0) {
      try { g.selectSlot(slot); g.sound.playUi('gui.button.press', 1); } catch { /* ignore */ }
      return;
    }
    if (this.stick.id === null && x < this.stickZone.x1 && y > this.stickZone.y0) {
      // The stick appears under the thumb (Bedrock's dynamic stick), clamped so
      // its base stays on screen; the home ring shows where it lives.
      const s = this.stick, r = s.r;
      s.id = t.id;
      s.cx = Math.max(r + 4, Math.min(this.gui.width - r - 4, x));
      s.cy = Math.max(r + 4, Math.min(this.gui.height - r - 4, y));
      s.nx = 0; s.ny = 0;
      return;
    }
    if (this.lookId === null) {
      this.lookId = t.id;
      this.lookX = t.x; this.lookY = t.y;
      this.worldTouch = { id: t.id, x, y, t: platform().now(), moved: false, using: false };
    }
  }

  onMove(e) {
    if (!this.enabled) return;
    const g = this.game;
    if (g.screens.current) {
      for (const t of e.touches) {
        if (t.id !== this.menuTouch) continue;
        const [gx, gy] = this.toGui(t.x, t.y);
        this.menuXY = [gx, gy];
        const [rx, ry] = this.rawOf(t);
        g.input.rawX = rx; g.input.rawY = ry;
        // A button may have opened a different screen mid-gesture; do not
        // send the old drag to the new screen.
        if (this.menuScreen === g.screens.current) {
          try { g.screens.onMove(); } catch { /* ignore */ }
        }
        break;
      }
      return;
    }
    if (!g.inWorld) return;
    const s = this.stick;
    for (const t of e.touches) {
      if (this.held.has(t.id)) continue;
      if (s.id === t.id) {
        const [x, y] = this.toGui(t.x, t.y);
        const v = stickVector(x - s.cx, y - s.cy, s.r, s.r * 0.22);
        s.nx = v.nx; s.ny = v.ny;
        continue;
      }
      const h = this.worldTouch;
      if (h && h.id === t.id && !h.using) {
        const [x, y] = this.toGui(t.x, t.y);
        if (!h.moved && Math.hypot(x - h.x, y - h.y) > MOVE_CANCEL) h.moved = true;
      }
      if (this.lookId === t.id) {
        g.input.addLook((t.x - this.lookX) * LOOK_SCALE, (t.y - this.lookY) * LOOK_SCALE);
        this.lookX = t.x; this.lookY = t.y;
      }
    }
  }

  onEnd(e) {
    if (!this.enabled) return;
    const g = this.game;
    for (const t of e.touches) {
      if (t.id === this.menuTouch) {
        const [rx, ry] = this.rawOf(t);
        g.input.rawX = rx; g.input.rawY = ry;
        if (this.menuScreen === g.screens.current) {
          try { g.screens.onMouse({ down: false, button: 0 }); } catch { /* ignore */ }
        }
        this.menuTouch = null;
        this.menuScreen = null;
        this.menuXY = null;
        continue;
      }
      const b = this.held.get(t.id);
      if (b) { this._releaseButton(b); this.held.delete(t.id); }
      if (this.stick.id === t.id) {
        this.stick.id = null; this.stick.nx = 0; this.stick.ny = 0;
        this._applyStick([]);
        g.input.setVirtual(g.settings.keys.sprint, false);
      }
      const h = this.worldTouch;
      if (h && h.id === t.id) {
        this.worldTouch = null;
        if (h.using) g.input.setVirtual(g.settings.keys.use, false);
        else if (!h.moved && platform().now() - h.t < TAP_MS) this._tap(g.settings.keys.attack, TAP_ATTACK_MS);
      }
      if (this.lookId === t.id) this.lookId = null;
    }
  }

  // ---------------------------------------------------------------- render

  // Vanilla 9-slice plate, used only when a PNG is missing
  plate(gui, b, pressed) {
    const W = 'gui/widgets.png';
    const v = pressed ? 86 : 66, c = 2;
    const x = Math.floor(b.x), y = Math.floor(b.y);
    const w = Math.round(b.w), h = Math.round(b.h);
    gui.blit(W, x, y, 0, v, c, c);
    gui.blit(W, x + w - c, y, 200 - c, v, c, c);
    gui.blit(W, x, y + h - c, 0, v + 20 - c, c, c);
    gui.blit(W, x + w - c, y + h - c, 200 - c, v + 20 - c, c, c);
    gui.blit(W, x + c, y, c, v, 200 - 2 * c, c, 256, 256, w - 2 * c, c);
    gui.blit(W, x + c, y + h - c, c, v + 20 - c, 200 - 2 * c, c, 256, 256, w - 2 * c, c);
    gui.blit(W, x, y + c, 0, v + c, c, 20 - 2 * c, 256, 256, c, h - 2 * c);
    gui.blit(W, x + w - c, y + c, 200 - c, v + c, c, 20 - 2 * c, 256, 256, c, h - 2 * c);
    gui.blit(W, x + c, y + c, c, v + c, 200 - 2 * c, 20 - 2 * c, 256, 256, w - 2 * c, h - 2 * c);
    if (b.label) gui.textCentered(b.label, x + Math.floor(w / 2), y + Math.floor((h - 8) / 2), pressed ? 0xffffa0 : 0xe0e0e0, true);
  }

  _pressed(b) {
    if (b.kind === 'sprint') return this.sprintLatch;
    if (b.kind === 'hold') return [...this.held.values()].includes(b);
    if (this.flash && this.flash.name === b.id && platform().now() < this.flash.until) return true;
    return false;
  }

  render(gui) {
    // Always lay out before drawing the screen close button: touch can be
    // switched on while an in-world screen is already open, before the
    // overlay was ever visible.
    this.build();
    if (this.closeVisible()) {
      const c = this.closeBtn;
      let hov = false;
      try {
        hov = (this.flash && this.flash.name === 'close' && platform().now() < this.flash.until) ||
          (this.menuTouch !== null && this.menuXY &&
            this.menuXY[0] >= c.x && this.menuXY[0] < c.x + c.w && this.menuXY[1] >= c.y && this.menuXY[1] < c.y + c.h);
      } catch { /* ignore */ }
      gui.button(c.x, c.y, c.w, c.h, 'X', hov);
    }
    if (!this.visible()) return;
    this.build();
    const tex = touchTextures(gui.assets);
    const s = this.stick;
    const bx = s.id === null ? s.homeX : s.cx;
    const by = s.id === null ? s.homeY : s.cy;
    if (tex.joystick_base) {
      gui.quad(tex.joystick_base, bx - s.r, by - s.r, bx + s.r, by + s.r, 0, 0, 1, 1, s.id === null ? [1, 1, 1, 0.55] : WHITE);
      const kr = Math.round(s.r * 0.5);
      const kx = Math.round(bx + s.nx * s.r * 0.5), ky = Math.round(by + s.ny * s.r * 0.5);
      if (tex.joystick_knob) gui.quad(tex.joystick_knob, kx - kr, ky - kr, kx + kr, ky + kr, 0, 0, 1, 1, s.id === null ? [1, 1, 1, 0.7] : WHITE);
    } else {
      // fallback: two flat rings
      gui.rect(bx - s.r - 2, by - s.r - 2, bx + s.r + 2, by + s.r + 2, 0x40000000);
      gui.rect(bx - s.r, by - s.r, bx + s.r, by + s.r, 0x60ffffff);
      const nr = Math.round(s.r * 0.3);
      gui.rect(bx + s.nx * s.r * 0.5 - nr, by + s.ny * s.r * 0.5 - nr, bx + s.nx * s.r * 0.5 + nr, by + s.ny * s.r * 0.5 + nr, 0xb0ffffff);
    }
    for (const b of this.buttons) {
      const pressed = this._pressed(b);
      const t = b.tex && tex[b.tex];
      if (t) {
        gui.quad(t, b.x, b.y, b.x + b.w, b.y + b.h, 0, 0, 1, 1, pressed ? PRESSED : WHITE);
        continue;
      }
      this.plate(gui, b, pressed);
    }
  }

  // test hook: layout + live state snapshot
  debugState() {
    const L = this.layout();
    return {
      active: this.active, seen: this.seen,
      joy: this.stick.id !== null, look: this.lookId !== null, menuTouch: this.menuTouch,
      locked: !!this.game.input.locked,
      buttons: L.buttons.map((b) => ({ name: b.id, x: b.x, y: b.y, w: b.w, h: b.h })),
      closeBtn: L.closeBtn,
      hotbar: L.hotbar, joyZone: L.joyZone, stick: L.stick,
    };
  }
}
