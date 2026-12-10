// Engine-native touch controls (touchscreen mode): joystick + look drag +
// action buttons rendered through the GUI layer, driving game.input directly.
// No DOM overlay, no pointer lock. Active when the touchscreen setting is on
// and at least one touch has been seen this session (?touch=1 forces it).
// Menu taps are routed into the screen stack, so engine menus (pause,
// inventory, chat, death, title) work with taps natively — no close button
// needed. Text-field typing needs an OS keyboard and stays an owned gap.
import { platform } from '../platform/platform.js';
import { ChatScreen } from '../gui/screens/chat.js';
import { PauseScreen } from '../gui/screens/pause.js';
import { InventoryScreen, CreativeScreen } from '../gui/screens/containers.js';

const JOY_R = 34;      // joystick travel radius (gui px, before responsive scale)
const JOY_DEAD = 8;    // joystick deadzone (gui px)
const MOVE_STEP = 10;  // direction threshold (gui px)

export class TouchControls {
  constructor(game) {
    this.game = game;
    this.seen = false;    // a real touch happened this session
    this.force = false;   // ?touch=1
    try {
      const q = new URLSearchParams(location.search || '');
      this.force = q.get('touch') === '1';
    } catch { /* non-browser */ }
    this.joy = null;      // {id, ox, oy, dx, dy} in gui px
    this.look = null;     // {id, lx, ly} in css px
    this.menuTouch = null;
    this.btnHolds = new Map(); // touch id -> {name, code, up, deferred} (release deferred one update so sub-tick taps count)
    this.moveOn = new Set();   // movement codes touch currently holds
    this.flash = null;    // {name, until} tap-button press flash
    const P = platform();
    P.on('touchstart', (e) => this.onStart(e));
    P.on('touchmove', (e) => this.onMove(e));
    P.on('touchend', (e) => this.onEnd(e));
    // Java 1.8.9 has no touch overlay: when a real mouse is driving, the touch
    // UI stays off even if the setting is on (a single stray touchstart on a
    // hybrid laptop must not pin touch buttons on for the whole session).
    this.lastTouch = 0;
    this.lastMouse = 0;
    P.on('mousemove', () => { this.lastMouse = platform().now(); });
  }

  get enabled() {
    try { return !!this.game.settings.touchscreen; } catch { return false; }
  }
  get active() {
    if (!this.enabled || (!this.seen && !this.force)) return false;
    // A held pointer lock can only come from the mouse.
    try { if (typeof document !== 'undefined' && document.pointerLockElement) return false; } catch { /* ignore */ }
    try { if (this.lastMouse > this.lastTouch) return false; } catch { /* ignore */ }
    return true;
  }

  visible() {
    const g = this.game;
    return this.active && g.inWorld && !g.screens.current && !g.hideGui && !g.dead;
  }
  // The one touch affordance drawn over open screens: in-world menus have no
  // universal way out on touch (containers/chat have no close button and
  // there is no Escape key). Not on title (native backs exist) and never
  // over death (Respawn is mandatory).
  closeVisible() {
    const g = this.game;
    return this.active && g.inWorld && !!g.screens.current && !g.dead;
  }

  // ---- per-tick maintenance (called from game.tick) ----
  update() {
    const g = this.game, P = platform();
    const on = this.active;
    try { P.suppressTouchEmulation = on; } catch { /* older platform */ }
    if (!on) {
      try { if (!document.pointerLockElement) g.input.locked = false; } catch { g.input.locked = false; }
      this.releaseAll();
      return;
    }
    // Age button holds; honor deferred releases (a tap shorter than one tick
    // must still count as a press — quick JUMP taps were eaten otherwise).
    // update() runs before the tick reads input, so deferring a release by
    // one update guarantees the hold was visible to at least one tick.
    for (const [id, h] of this.btnHolds) {
      if (!h.up) continue;
      if (h.deferred) { this.btnHolds.delete(id); if (h.code) this.hold(h.code, false); }
      else h.deferred = true;
    }
    if (!g.inWorld || g.screens.current || g.dead) { this.releaseAll(); return; }
    if (!g.input.locked) g.input.locked = true; // same flag the tick/look paths gate on; no pointer lock needed
  }

  // ---- coordinates: css px -> gui px (mirrors ScreenManager._mouse) ----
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

  // ---- layout (gui px), responsive to small screens ----
  layout() {
    const g = this.game, W = g.gui.width, H = g.gui.height;
    const k = Math.max(0.55, Math.min(1, W / 360, H / 280));
    const B = (x, y, w, h, name, kind, label, bind) =>
      ({ name, kind, label, bind, x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) });
    const buttons = [
      B(W - 52 * k, H - 52 * k, 48 * k, 48 * k, 'jump', 'hold', 'JUMP', 'jump'),
      B(W - 64 * k, H - 124 * k, 52 * k, 52 * k, 'atk', 'attack', 'ATK', 'attack'),
      B(W - 128 * k, H - 92 * k, 44 * k, 44 * k, 'use', 'attack', 'USE', 'use'),
      B(W - 180 * k, H - 140 * k, 36 * k, 36 * k, 'snk', 'toggle', 'SNK', 'sneak'),
      B(W - 180 * k, H - 88 * k, 36 * k, 36 * k, 'spr', 'toggle', 'SPR', 'sprint'),
      B(W - 148 * k, 4, 32 * k, 22, 'dbg', 'tap', 'F3'),
      B(W - 112 * k, 4, 32 * k, 22, 'inv', 'tap', 'INV'),
      B(W - 76 * k, 4, 32 * k, 22, 'chat', 'tap', 'CHAT'),
      B(W - 40 * k, 4, 32 * k, 22, 'pause', 'tap', 'II'),
    ];
    return {
      k, W, H,
      buttons,
      // close-box over open in-world screens: top-left is free on every
      // in-world screen (containers/chat/death/pause/books).
      closeBtn: { x: 4, y: 4, w: 30, h: 20 },
      joyZone: { x1: Math.min(W * 0.45, W - 175 * k), y0: H * 0.35 },
      hotbar: { x0: W / 2 - 91, w: 182, y0: H - 26, h: 26 },
      joyR: JOY_R * k, joyDead: JOY_DEAD * k, moveStep: MOVE_STEP * k,
    };
  }
  buttonAt(x, y, L) {
    // Generous hit slop: fingers miss small targets, and a miss here becomes
    // a look-drag or joystick jolt (the "glitchy" feel). Visuals stay tight.
    const S = 8 * (L.k || 1);
    for (const b of L.buttons) {
      if (x >= b.x - S && x < b.x + b.w + S && y >= b.y - S && y < b.y + b.h + S) return b;
    }
    return null;
  }
  hotbarSlot(x, y, L) {
    const h = L.hotbar;
    if (y < h.y0 || y >= h.y0 + h.h || x < h.x0 || x >= h.x0 + h.w) return -1;
    return Math.max(0, Math.min(8, Math.floor((x - h.x0) / 20)));
  }

  // ---- input helpers (touch-owned codes tracked in this.held via moveOn/btnHolds) ----
  hold(code, on) {
    const inp = this.game.input;
    if (!code) return;
    if (on) { inp.down.add(code); inp.heldKeys.add(code); }
    else { inp.down.delete(code); inp.heldKeys.delete(code); }
  }
  clearMove() {
    for (const c of [...this.moveOn]) { this.hold(c, false); this.moveOn.delete(c); }
  }
  pushMove(L) {
    if (!this.joy) { this.clearMove(); return; }
    const k = this.game.settings.keys, st = L.moveStep;
    const want = new Set();
    if (this.joy.dy < -st) want.add(k.forward);
    if (this.joy.dy > st) want.add(k.back);
    if (this.joy.dx < -st) want.add(k.left);
    if (this.joy.dx > st) want.add(k.right);
    for (const c of [...this.moveOn]) if (!want.has(c)) { this.hold(c, false); this.moveOn.delete(c); }
    for (const c of want) if (!this.moveOn.has(c)) { this.hold(c, true); this.moveOn.add(c); }
  }
  releaseAll() {
    this.clearMove();
    for (const [, h] of this.btnHolds) if (h.code) this.hold(h.code, false);
    this.btnHolds.clear();
    this.joy = null; this.look = null; this.menuTouch = null;
  }

  tapButton(b, id) {
    const g = this.game;
    try { g.sound.playUi('gui.button.press', 1); } catch { /* no audio yet */ }
    if (b.kind === 'tap') {
      this.flash = { name: b.name, until: platform().now() + 150 };
      const cur = g.screens.current;
      // Tapping a button whose screen is already open closes it (touch has
      // no Escape key; vanilla buttons like Back to Game still work too).
      if (b.name === 'inv') {
        if (cur instanceof InventoryScreen || cur instanceof CreativeScreen) { try { g.screens.close(); } catch { /* ignore */ } }
        else { try { g.openInventory(); } catch { /* ignore */ } }
      } else if (b.name === 'chat') {
        if (cur instanceof ChatScreen) { try { g.screens.close(); } catch { /* ignore */ } }
        else { try { g.screens.open(new ChatScreen(g, '')); } catch { /* ignore */ } }
      } else if (b.name === 'pause') {
        if (cur instanceof PauseScreen) { try { g.screens.close(); } catch { /* ignore */ } }
        else { try { g.screens.open(new PauseScreen(g)); } catch { /* ignore */ } }
      } else if (b.name === 'dbg') {
        // Touch has no F3 key: tapping the button is the key release that
        // toggles the debug screen (game.js toggles showDebug on F3 up).
        try { g.showDebug = !g.showDebug; } catch { /* ignore */ }
      }
      return;
    }
    const code = g.settings.keys[b.bind];
    if (b.kind === 'toggle') {
      this.hold(code, !g.input.down.has(code));
      return;
    }
    // hold / attack: hold the code; attack/use also queue a press (tap = hit)
    this.hold(code, true);
    if (b.kind === 'attack') { try { g.input.pressed.push(code); } catch { /* ignore */ } }
    this.btnHolds.set(id, { name: b.name, code });
  }

  // ---- platform touch events ({touches: [{id, x, y}]} in css px) ----
  onStart(e) {
    this.seen = true;
    try { this.lastTouch = platform().now(); } catch { /* ignore */ }
    if (!this.enabled) return;
    const g = this.game;
    if (g.screens.current) {
      if (this.menuTouch !== null) return;
      const t = e.touches[0];
      if (!t) return;
      // The touch close-box wins over menu taps (it is drawn over screens).
      const L = this.layout();
      const [gx, gy] = this.toGui(t.x, t.y);
      const c = L.closeBtn;
      if (this.closeVisible() && gx >= c.x && gx < c.x + c.w && gy >= c.y && gy < c.y + c.h) {
        try { g.sound.playUi('gui.button.press', 1); } catch { /* no audio yet */ }
        this.flashCloseUntil = platform().now() + 150;
        try { g.screens.close(); } catch { /* ignore */ }
        return;
      }
      this.menuTouch = t.id;
      this.menuXY = [gx, gy];
      const [rx, ry] = this.rawOf(t);
      g.input.rawX = rx; g.input.rawY = ry;
      try { g.screens.onMouse({ down: true, button: 0 }); } catch { /* ignore */ }
      return;
    }
    if (!g.inWorld || g.dead) return;
    for (const t of e.touches) this.pressStart(t);
  }
  pressStart(t) {
    const g = this.game, L = this.layout();
    const [x, y] = this.toGui(t.x, t.y);
    const b = this.buttonAt(x, y, L);
    if (b) { this.tapButton(b, t.id); return; }
    const slot = this.hotbarSlot(x, y, L);
    if (slot >= 0) { try { g.selectSlot(slot); } catch { /* ignore */ } return; }
    if (x < L.joyZone.x1 && y > L.joyZone.y0) {
      if (!this.joy) this.joy = { id: t.id, ox: x, oy: y, dx: 0, dy: 0 };
      return;
    }
    if (!this.look) this.look = { id: t.id, lx: t.x, ly: t.y };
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
        try { g.screens.onMove(); } catch { /* ignore */ }
        break;
      }
      return;
    }
    if (!g.inWorld) return;
    const L = this.layout();
    for (const t of e.touches) {
      if (this.joy && t.id === this.joy.id) {
        const [x, y] = this.toGui(t.x, t.y);
        let dx = x - this.joy.ox, dy = y - this.joy.oy;
        const len = Math.hypot(dx, dy);
        if (len > L.joyR) { dx = dx / len * L.joyR; dy = dy / len * L.joyR; }
        if (Math.hypot(dx, dy) < L.joyDead) { dx = 0; dy = 0; }
        this.joy.dx = dx; this.joy.dy = dy;
        this.pushMove(L);
      } else if (this.look && t.id === this.look.id) {
        g.input.dx += (t.x - this.look.lx);
        g.input.dy += (t.y - this.look.ly);
        this.look.lx = t.x; this.look.ly = t.y;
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
        try { g.screens.onMouse({ down: false, button: 0 }); } catch { /* ignore */ }
        this.menuTouch = null;
        continue;
      }
      if (this.joy && t.id === this.joy.id) { this.joy = null; this.clearMove(); continue; }
      if (this.look && t.id === this.look.id) { this.look = null; continue; }
      // Defer the release by one update (see update()): a tap shorter than
      // one tick still counts. Never delete here — update() owns that.
      const h = this.btnHolds.get(t.id);
      if (h) h.up = true;
    }
  }

  // Vanilla 9-slice buttons (NOT stretched widgets.png, NOT flat rects): the
  // button strip is a fixed 200x20 texture (rows: 46 disabled / 66 normal /
  // 86 hovered-blue), so a raw stretch bleeds foreign rows into tall buttons
  // while flat rects look like a web overlay. 9-slice keeps crisp 2px borders
  // and samples only inside the button's own row: identical art to the menus.
  tbtn(gui, b, pressed) {
    const W = 'gui/widgets.png';
    const v = pressed ? 86 : 66, c = 2;
    const x = Math.floor(b.x), y = Math.floor(b.y);
    const w = Math.round(b.w), h = Math.round(b.h);
    // corners (unscaled)
    gui.blit(W, x, y, 0, v, c, c);
    gui.blit(W, x + w - c, y, 200 - c, v, c, c);
    gui.blit(W, x, y + h - c, 0, v + 20 - c, c, c);
    gui.blit(W, x + w - c, y + h - c, 200 - c, v + 20 - c, c, c);
    // edges (one axis scaled)
    gui.blit(W, x + c, y, c, v, 200 - 2 * c, c, 256, 256, w - 2 * c, c);
    gui.blit(W, x + c, y + h - c, c, v + 20 - c, 200 - 2 * c, c, 256, 256, w - 2 * c, c);
    gui.blit(W, x, y + c, 0, v + c, c, 20 - 2 * c, 256, 256, c, h - 2 * c);
    gui.blit(W, x + w - c, y + c, 200 - c, v + c, c, 20 - 2 * c, 256, 256, c, h - 2 * c);
    // center (scaled both axes — flat noise fill, stretches cleanly)
    gui.blit(W, x + c, y + c, c, v + c, 200 - 2 * c, 20 - 2 * c, 256, 256, w - 2 * c, h - 2 * c);
    gui.textCentered(b.label, x + Math.floor(w / 2), y + Math.floor((h - 8) / 2), pressed ? 0xffffa0 : 0xe0e0e0, true);
  }
  btnPressed(b) {
    if (this.flash && this.flash.name === b.name) {
      try { if (platform().now() < this.flash.until) return true; } catch { return true; }
      this.flash = null;
    }
    if (b.kind === 'toggle') {
      try { return !!this.game.input.down.has(this.game.settings.keys[b.bind]); } catch { return false; }
    }
    for (const [, h] of this.btnHolds) if (h.name === b.name) return true;
    return false;
  }
  render(gui) {
    if (this.closeVisible()) {
      // Drawn over open screens (screens render after us, so this paints
      // under them — hit-testing in onStart still owns the rect).
      const c = this.layout().closeBtn;
      let hov = false;
      try {
        hov = (this.flashCloseUntil && platform().now() < this.flashCloseUntil) ||
          (this.menuTouch !== null && this.menuXY &&
            this.menuXY[0] >= c.x && this.menuXY[0] < c.x + c.w && this.menuXY[1] >= c.y && this.menuXY[1] < c.y + c.h);
      } catch { /* ignore */ }
      gui.button(c.x, c.y, c.w, c.h, 'X', hov);
    }
    if (!this.visible()) return;
    const L = this.layout();
    // joystick: base + nub, or a faint home hint when untouched
    if (this.joy) {
      const { ox, oy, dx, dy } = this.joy, r = L.joyR;
      gui.rect(ox - r - 2, oy - r - 2, ox + r + 2, oy + r + 2, 0x40000000);
      gui.rect(ox - r, oy - r, ox + r, oy + r, 0x60ffffff);
      const nx = ox + dx, ny = oy + dy, nr = 10 * L.k;
      gui.rect(nx - nr, ny - nr, nx + nr, ny + nr, 0xb0ffffff);
    } else {
      const hx = 46 * L.k, hy = L.H - 66 * L.k, hr = 26 * L.k;
      gui.rect(hx - hr, hy - hr, hx + hr, hy + hr, 0x30000000);
    }
    for (const b of L.buttons) {
      this.tbtn(gui, b, this.btnPressed(b));
    }
  }

  // test hook: layout + live state snapshot
  debugState() {
    const L = this.layout();
    return {
      active: this.active, seen: this.seen,
      joy: !!this.joy, look: !!this.look, menuTouch: this.menuTouch,
      locked: !!this.game.input.locked,
      buttons: L.buttons.map((b) => ({ name: b.name, x: b.x, y: b.y, w: b.w, h: b.h })),
      closeBtn: L.closeBtn,
      hotbar: L.hotbar, joyZone: L.joyZone,
    };
  }
}
