// Powerful game API for modules (api v2).
//
// runtime.js hands every module a small base api (game(), platform(),
// registerScreen, openScreen, onWorldStart/onWorldStop). augmentApi(api, deps)
// extends that same object in place so a module can reach the whole game:
// world edits, player control, camera, the real renderer (replace it
// wholesale), frame/tick/key/chat hooks, chat output, sound, per-module
// storage and the shared core table. Everything is null-safe: at module load
// the game may not exist yet, so accessors read globalThis.game lazily and
// throw one clear error when a world/player is required but absent.
//
// Hook contract (the host calls the run* functions from game.js):
//   onFrame(fn)        fn(api, game, ctx)            every rendered frame
//   onTick(fn)         fn(api, game, tick)           every 20 Hz game tick
//   onKey(fn)          fn(api, game, event) -> true consumes the key
//   onChat(fn)         fn(api, game, text)  -> true swallows the chat line
//   onBlockBreak(fn)   fn(api, game, x, y, z, state) -> true cancels
//   onBlockPlace(fn)   fn(api, game, x, y, z, state) -> true cancels
// onWorldStart/onWorldStop delegate to the base api when it provides them
// (runtime.js already fires those from game.js); runWorldStartHooks below
// only drives hooks registered in this file's own registry.
import { platform } from '../platform/platform.js';
import { emitModEvent } from './mod-api.js';

const registry = {
  frame: [], tick: [], key: [], chat: [],
  blockBreak: [], blockPlace: [], worldStart: [], worldStop: [], useBlock: [], useEntity: [], hud: [],
};
let boundApi = null; // set by augmentApi; runners hand it to every hook

// Mod API v1 event bus bridge. A listener never changes what the game does:
// events fire after the legacy hooks, and their return value is ignored.
function emitEvent(name, payload) {
  try { emitModEvent(name, payload); } catch (e) { console.warn('[mcjs-mod] event failed:', e && e.message ? e.message : e); }
}

function safeCall(list, args) {
  let consumed = false;
  for (const fn of [...list]) {
    try {
      if (fn(...args) === true) consumed = true;
    } catch (e) {
      console.warn('[mcjs-mod] hook failed:', e && e.message ? e.message : e);
    }
  }
  return consumed;
}

function prio(list, fn) {
  list.push(fn);
  return () => {
    const i = list.indexOf(fn);
    if (i >= 0) list.splice(i, 1);
  };
}

// Status effect ids a mod can apply by name (vanilla 1.8 numbering).
const EFFECT_IDS = {
  speed: 1, slowness: 2, haste: 3, mining_fatigue: 4, strength: 5,
  instant_health: 6, instant_damage: 7, jump_boost: 8, nausea: 9,
  regeneration: 10, resistance: 11, fire_resistance: 12, water_breathing: 13,
  invisibility: 14, blindness: 15, night_vision: 16, hunger: 17, weakness: 18,
  poison: 19, wither: 20, health_boost: 21, absorption: 22, saturation: 23,
  glowing: 24, levitation: 25, luck: 26, unluck: 27,
};

// The local (singleplayer) server, which owns the player's effects. A LAN
// client has none: effect() then returns false instead of pretending.
function localServer() {
  const s = typeof globalThis !== 'undefined' ? globalThis.mcjsserver : null;
  return s && s.server && typeof s.server.addEffect === 'function' ? s.server : null;
}

function gameOf(api) {
  try { return (api && api.game && api.game()) || globalThis.game || null; }
  catch { return globalThis.game || null; }
}

function needWorld(api) {
  const g = gameOf(api);
  if (!g || !g.world) throw new Error('No world yet: start or join a world first');
  return g.world;
}

function needPlayer(api) {
  const g = gameOf(api);
  if (!g || !g.player) throw new Error('No player yet: start or join a world first');
  return g.player;
}

// ---------------------------------------------------------------- world

function worldHelper(api) {
  return {
    // Raw world object (escape hatch). Throws when there is no world.
    get raw() { return needWorld(api); },
    available() { const g = gameOf(api); return !!(g && g.world); },
    getState(x, y, z) { return needWorld(api).getState(x, y, z); },
    // { id, state, name, def } — id is state >> 4, def is the block table row.
    getBlock(x, y, z) {
      const w = needWorld(api);
      const state = w.getState(x, y, z);
      let def = null;
      try { def = w.getBlockDef ? w.getBlockDef(x, y, z) : null; } catch { def = null; }
      return { id: state >> 4, state, name: def ? (def.name ?? null) : null, def };
    },
    getBlockId(x, y, z) { return needWorld(api).getState(x, y, z) >> 4; },
    // Write a block state. In singleplayer this goes through the local server,
    // so the change is authoritative (it reaches the save and the client).
    // A LAN client has no local server, so the write lands in the client world.
    setBlock(x, y, z, state) {
      const s = localServer();
      if (s && typeof s.setBlock === 'function') { s.setBlock(x | 0, y | 0, z | 0, state | 0); return; }
      needWorld(api).setState(x, y, z, state);
    },
    // Client-side only: for a look that needs no save (an animation frame).
    setBlockClient(x, y, z, state) { needWorld(api).setState(x, y, z, state); },
    setBlockId(x, y, z, id) { this.setBlock(x, y, z, (id << 4) | 0); },
    // Items lying on the ground near a point: [{ id, x, y, z, item }] or [].
    // `id` is the drop id; the stacks are copies.
    drops(x, y, z, r = 2) {
      const s = localServer();
      if (!s || !s.drops || typeof s.drops.forEach !== 'function') return [];
      const out = [];
      const r2 = r * r;
      s.drops.forEach((d, id) => {
        const dx = d.x - x, dy = d.y - y, dz = d.z - z;
        if (dx * dx + dy * dy + dz * dz <= r2) out.push({ id, x: d.x, y: d.y, z: d.z, item: d.item ? { ...d.item } : null });
      });
      return out;
    },
    // Move a drop to an exact spot (a belt pushing its cargo). The client sees
    // the new position at once. Returns false when the drop is gone.
    moveDrop(id, x, y, z) {
      const s = localServer();
      if (!s || !s.drops || !s.drops.has(id)) return false;
      const d = s.drops.get(id);
      d.x = x; d.y = y; d.z = z; d.vy = 0; d.vx = 0; d.vz = 0;
      try { s.send({ name: 'entity_teleport', entityId: id, x, y, z, yaw: 0, pitch: 0, onGround: false }); } catch {}
      return true;
    },
    // Replace the stack a drop carries (a press turns one item into another).
    // The client gets the new stack at once. Returns false when the drop is gone.
    setDropItem(id, item) {
      const s = localServer();
      if (!s || !s.drops || !s.drops.has(id) || !item || !Number.isFinite(item.id)) return false;
      const d = s.drops.get(id);
      d.item = { id: item.id | 0, count: Math.max(1, item.count | 0 || 1), damage: item.damage | 0, nbt: item.nbt || null };
      try { s.send({ name: 'entity_metadata', entityId: id, metadata: { 8: d.item } }); } catch {}
      return true;
    },
    // Throw an item into the world: { id, count, damage }. Returns the drop id.
    dropItem(x, y, z, item, motion) {
      const s = localServer();
      if (!s || typeof s.spawnDrop !== 'function') return null;
      if (!item || !Number.isFinite(item.id)) throw new Error('dropItem needs an item { id, count }');
      return s.spawnDrop(x, y, z, { id: item.id | 0, count: Math.max(1, item.count | 0 || 1), damage: item.damage | 0, nbt: item.nbt || null }, motion);
    },
    // Highest non-air block top (y+1) in the column, or -1 when empty.
    // A plain scan: cheap enough for occasional calls, not per-frame.
    heightAt(x, z) {
      const w = needWorld(api);
      for (let y = 255; y >= 0; y--) if ((w.getState(x, y, z) >> 4) !== 0) return y + 1;
      return -1;
    },
    // Delegates to World.raycast; returns its hit object ({x,y,z,face,dist..}) or null.
    raycast(ox, oy, oz, dx, dy, dz, maxDist = 6, hitLiquids = false) {
      return needWorld(api).raycast(ox, oy, oz, dx, dy, dz, maxDist, hitLiquids);
    },
    biomeAt(x, z) { return needWorld(api).getBiome(x, z); },
    lightAt(x, y, z) {
      const w = needWorld(api);
      return {
        sky: w.getSkyLight ? w.getSkyLight(x, y, z) : 0,
        block: w.getBlockLight ? w.getBlockLight(x, y, z) : 0,
      };
    },
    isLoaded(x, z) { const w = needWorld(api); return w.isLoaded ? w.isLoaded(x, z) : !!w.getChunk(x >> 4, z >> 4); },
    getChunk(cx, cz) { return needWorld(api).getChunk(cx, cz); },
    // A hopper at (x,y,z): { slots, facing, facingIndex, locked, cooldown },
    // or null when there is no hopper there. The item stacks are copies, so a
    // mod can read them without changing the real inventory.
    hopper(x, y, z) {
      const s = localServer();
      return s && typeof s.getHopperContents === 'function' ? s.getHopperContents(x, y, z) : null;
    },
  };
}

// ---------------------------------------------------------------- player

function playerHelper(api) {
  const get = () => needPlayer(api);
  const opt = (fn, fallback) => { try { return fn(get()); } catch { return fallback; } };
  return {
    available() { try { get(); return true; } catch { return false; } },
    get pos() { const p = get(); return [p.x, p.y, p.z]; },
    get yaw() { return get().yaw; },
    get pitch() { return get().pitch; },
    get velocity() { const p = get(); return [p.motionX || 0, p.motionY || 0, p.motionZ || 0]; },
    get onGround() { return !!get().onGround; },
    get sneaking() { return !!get().sneaking; },
    get sprinting() { return !!get().sprinting; },
    // Move instantly (also snaps the previous position so no swoop renders).
    teleport(x, y, z, yaw, pitch) {
      const p = get();
      if (typeof p.setPosition === 'function') p.setPosition(x, y, z);
      else { p.x = x; p.y = y; p.z = z; }
      if ('prevX' in p) { p.prevX = x; p.prevY = y; p.prevZ = z; }
      if (yaw !== undefined) { p.yaw = yaw; if ('prevYaw' in p) p.prevYaw = yaw; }
      if (pitch !== undefined) { p.pitch = pitch; if ('prevPitch' in p) p.prevPitch = pitch; }
    },
    setVelocity(vx, vy, vz) { const p = get(); p.motionX = vx; p.motionY = vy; p.motionZ = vz; },
    addVelocity(vx, vy, vz) {
      const p = get();
      p.motionX = (p.motionX || 0) + vx; p.motionY = (p.motionY || 0) + vy; p.motionZ = (p.motionZ || 0) + vz;
    },
    // Best effort: the held stack via the inventory, or null.
    heldItem() {
      return opt((p) => {
        const g = gameOf(api);
        const inv = g && g.inventory;
        if (!inv) return null;
        if (typeof inv.held === 'function') return inv.held();
        if (typeof inv.selected === 'function') return inv.selected();
        return null;
      }, null);
    },
    // Apply a real status effect through the local server, so the client
    // gets the vanilla effect (jump boost, speed, ...). false = no local
    // server (a LAN client), so a mod can say so instead of doing nothing.
    effect(name, seconds = 5, amplifier = 0) {
      const id = EFFECT_IDS[String(name).toLowerCase().replace(/[\s-]+/g, '_')];
      if (!id) throw new Error('Unknown effect "' + name + '"');
      const s = localServer();
      if (!s) return false;
      s.addEffect(id, Math.max(1, Math.round(seconds * 20)), Math.max(0, amplifier | 0));
      return true;
    },
    clearEffect(name) {
      const id = EFFECT_IDS[String(name).toLowerCase().replace(/[\s-]+/g, '_')];
      if (!id) throw new Error('Unknown effect "' + name + '"');
      const s = localServer();
      if (!s) return false;
      s.clearFx(id);
      return true;
    },
    // Escape hatch: the real LocalPlayer object.
    get raw() { return get(); },
  };
}

// ---------------------------------------------------------------- augment

/**
 * Extend a base module api (from runtime.js moduleApi()) in place and return
 * it. deps: { id, shared, setRenderer } — id namespaces storage/logs,
 * shared is the core table (window.__mcShared), setRenderer(custom|null) is
 * the host's renderer-swap hook when it provides one.
 */
export function augmentApi(api, deps = {}) {
  if (!api || typeof api !== 'object') throw new Error('augmentApi: base api object required');
  const id = deps.id || 'mod';
  const sharedTable = () => deps.shared || (typeof window !== 'undefined' ? window.__mcShared || null : null);

  api.apiLevel = 2;
  boundApi = api;

  // --- already on the base api: game(), platform(), registerScreen,
  //     openScreen(name, ...), onWorldStart(fn), onWorldStop(fn). Fill gaps.
  if (typeof api.game !== 'function') api.game = () => globalThis.game || null;
  if (typeof api.platform !== 'function') api.platform = () => platform();
  if (typeof api.registerScreen !== 'function') {
    api.registerScreen = (name, factory) => { (api._screens ||= {})[name] = factory; };
  }
  if (typeof api.openScreen !== 'function') {
    api.openScreen = (name, ...args) => {
      const f = api._screens && api._screens[name];
      if (!f) throw new Error('No such module screen: ' + name);
      const g = gameOf(api);
      if (!g) throw new Error('Game is not running yet');
      g.screens.open(f(g, ...args));
    };
  }
  api.closeScreen = () => {
    const g = gameOf(api);
    if (g && g.screens) g.screens.close();
  };

  // --- shared core table ---------------------------------------------
  api.shared = () => sharedTable();
  Object.defineProperty(api, 'blocks', {
    configurable: true, enumerable: true,
    get() { const s = sharedTable(); return s ? (s.blocks ?? null) : null; },
  });

  // --- world / player / camera ----------------------------------------
  api.world = () => worldHelper(api);
  api.player = () => playerHelper(api);
  api.camera = () => {
    const g = gameOf(api);
    if (!g) return null;
    const pl = g.player || { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, prevYaw: 0, prevPitch: 0 };
    const partial = Number.isFinite(g.partial) ? g.partial : 0;
    let eye = null;
    try { eye = typeof g.eyePosition === 'function' ? g.eyePosition(partial) : null; } catch { eye = null; }
    if (!eye) eye = [pl.x, pl.y + 1.62, pl.z];
    let look = null;
    try { look = typeof g.lookVector === 'function' ? g.lookVector(partial) : null; } catch { look = null; }
    return {
      eye,
      yaw: (pl.prevYaw ?? pl.yaw ?? 0) + ((pl.yaw ?? 0) - (pl.prevYaw ?? pl.yaw ?? 0)) * partial,
      pitch: (pl.prevPitch ?? pl.pitch ?? 0) + ((pl.pitch ?? 0) - (pl.prevPitch ?? pl.pitch ?? 0)) * partial,
      roll: 0,
      fov: g.settings && Number.isFinite(g.settings.fov) ? g.settings.fov : 70,
      partial, look,
    };
  };
  api.input = () => {
    const g = gameOf(api);
    if (!g || !g.input) return null;
    const inp = g.input;
    return {
      isDown: (bind) => { try { return !!inp.isDown(bind); } catch { return false; } },
      isKeyHeld: (code) => { try { return !!inp.isKeyHeld(code); } catch { return false; } },
      raw: inp,
    };
  };

  // --- renderer: read it, or replace it wholesale ----------------------
  api.renderer = () => {
    const g = gameOf(api);
    return g ? (g.renderer || null) : null;
  };
  let originalRenderer = null;
  api.setRenderer = (custom) => {
    if (typeof deps.setRenderer === 'function') return deps.setRenderer(custom);
    const g = gameOf(api);
    if (!g) throw new Error('Game is not running yet');
    if (custom === null || custom === undefined) {
      if (originalRenderer) g.renderer = originalRenderer;
      return g.renderer;
    }
    if (!originalRenderer) originalRenderer = g.renderer;
    g.renderer = custom;
    return custom;
  };

  // --- hooks -------------------------------------------------------------
  api.onFrame = (fn) => prio(registry.frame, fn);
  api.onTick = (fn) => prio(registry.tick, fn);
  api.onKey = (fn) => prio(registry.key, fn);
  api.onChat = (fn) => prio(registry.chat, fn);
  api.onBlockBreak = (fn) => prio(registry.blockBreak, fn);
  api.onBlockPlace = (fn) => prio(registry.blockPlace, fn);
  // A right-click on a block, before the game uses or places anything.
  // fn(api, game, x, y, z, state, ctx) -> true consumes the click.
  api.onUseBlock = (fn) => prio(registry.useBlock, fn);
  // A right-click on an entity, before the game sends its interact packet.
  // fn(api, game, entity, ctx) -> true consumes the click. ctx.held is the
  // stack in the hand; ctx.sneaking is the player's sneak state.
  api.onUseEntity = (fn) => prio(registry.useEntity, fn);
  // Take items from the stack in the hand. Returns the count left, or false
  // when the hand holds nothing. A mod item that is used up calls this once
  // per use: api.consumeHeldItem(1). The client slot and the singleplayer
  // server copy both change, so the hotbar and the saved inventory agree.
  api.consumeHeldItem = (count = 1) => {
    const g = gameOf(api);
    const inv = g && g.inventory;
    if (!inv || typeof inv.held !== 'function') return false;
    const held = inv.held();
    if (!held || (held.count | 0) <= 0) return false;
    const n = Math.max(1, Math.floor(Number(count) || 1));
    const left = (held.count | 0) - n;
    if (typeof inv.setHeld === 'function') inv.setHeld(left > 0 ? { ...held, count: left } : null);
    // Singleplayer keeps its own copy for the save and the held packet.
    try {
      const ls = g.localServer;
      const slot = g.heldSlot | 0;
      const me = ls && ls.sinv && ls.sinv.main && ls.sinv.main[slot];
      if (me && (me.id | 0) === (held.id | 0)) {
        const l2 = (me.count | 0) - n;
        ls.sinv.main[slot] = l2 > 0 ? { ...me, count: l2 } : null;
      }
    } catch { /* a LAN client has no local server */ }
    return left > 0 ? left : 0;
  };
  // Draw on screen with the game's own GUI: fn(api, game, gui) runs every
  // frame after the HUD and before any open screen. gui has rect(), text(),
  // textWidth(), width and height in GUI units: a small panel, a bar, a label.
  api.onHud = (fn) => prio(registry.hud, fn);
  const baseStart = typeof api.onWorldStart === 'function' ? api.onWorldStart.bind(api) : null;
  const baseStop = typeof api.onWorldStop === 'function' ? api.onWorldStop.bind(api) : null;
  api.onWorldStart = (fn) => {
    if (baseStart) return baseStart(fn); // runtime.js fires these already
    return prio(registry.worldStart, fn);
  };
  api.onWorldStop = (fn) => {
    if (baseStop) return baseStop(fn);
    return prio(registry.worldStop, fn);
  };

  // --- chat output ---------------------------------------------------------
  api.chat = (text) => {
    const g = gameOf(api);
    const s = String(text);
    if (g && g.hud && typeof g.hud.addChat === 'function') g.hud.addChat(s, null, true);
    else console.log('[chat]', s);
  };
  api.say = api.chat;
  api.actionBar = (text) => {
    const g = gameOf(api);
    if (g && g.hud && typeof g.hud.setActionBar === 'function') g.hud.setActionBar(String(text));
    else api.chat(text);
  };

  // --- sound ---------------------------------------------------------------
  // name is a Minecraft sound id, e.g. 'entity.player.levelup'.
  api.sound = (name, opts = {}) => {
    const g = gameOf(api);
    if (!g || !g.sound) return false;
    const volume = opts.volume ?? 1, pitch = opts.pitch ?? 1;
    try {
      if (typeof g.sound.playAtPlayer === 'function') { g.sound.playAtPlayer(name, volume, pitch); return true; }
      if (typeof g.sound.play === 'function') {
        const p = g.player || { x: 0, y: 0, z: 0 };
        g.sound.play(name, p.x, p.y, p.z, volume, pitch, {});
        return true;
      }
    } catch {}
    return false;
  };
  api.soundAt = (name, x, y, z, volume = 1, pitch = 1) => {
    const g = gameOf(api);
    if (!g || !g.sound || typeof g.sound.play !== 'function') return false;
    try { g.sound.play(name, x, y, z, volume, pitch, {}); return true; } catch { return false; }
  };

  // --- per-module storage (JSON, namespaced) --------------------------------
  const prefix = 'mcjs.mod.' + id + '.';
  const store = () => { try { return platform(); } catch { return null; } };
  api.storage = {
    get(key, fallback = null) {
      const p = store();
      if (!p) return fallback;
      let raw = null;
      try { raw = p.loadSetting(prefix + key); } catch { return fallback; }
      if (raw === null || raw === undefined || raw === '') return fallback;
      try { return JSON.parse(raw); } catch { return raw; }
    },
    set(key, value) {
      const p = store();
      if (!p) return false;
      try { return p.saveSetting(prefix + key, JSON.stringify(value)) !== false; } catch { return false; }
    },
    remove(key) {
      const p = store();
      if (!p) return false;
      try { return p.saveSetting(prefix + key, '') !== false; } catch { return false; }
    },
  };

  // --- logging & timers -------------------------------------------------------
  api.log = (...a) => console.log('[mod ' + id + ']', ...a);
  api.warn = (...a) => console.warn('[mod ' + id + ']', ...a);
  api.error = (...a) => console.error('[mod ' + id + ']', ...a);
  api.once = (fn) => {
    let done = false;
    return (...args) => { if (!done) { done = true; return fn(...args); } return undefined; };
  };
  api.every = (ms, fn) => {
    if (typeof setInterval !== 'function') return () => {};
    const t = setInterval(() => { try { fn(api, gameOf(api)); } catch (e) { console.warn('[mod ' + id + ']', e); } }, Math.max(1, ms | 0));
    return () => clearInterval(t);
  };
  api.after = (ms, fn) => {
    if (typeof setTimeout !== 'function') return () => {};
    const t = setTimeout(() => { try { fn(api, gameOf(api)); } catch (e) { console.warn('[mod ' + id + ']', e); } }, Math.max(0, ms | 0));
    return () => clearTimeout(t);
  };
  api.now = () => { try { return platform().now(); } catch { return typeof performance !== 'undefined' ? performance.now() : Date.now(); } };

  return api;
}

// ---------------------------------------------------------------- runners
// Called by the host (game.js). Hooks receive (api, game, ...payload).
// A hook throwing is logged and skipped; it never breaks the game loop.

export function runFrameHooks(ctx) {
  const api = (ctx && ctx.api) || boundApi;
  safeCall(registry.frame, [api, gameOf(api), ctx || {}]);
}

// A module HUD panel. Called by game.js from renderFrame with the game's Gui
// object, after the vanilla HUD and before the screens.
export function runHudHooks(gui, game) {
  const api = boundApi;
  const g = game || gameOf(api);
  if (!gui || !g || !g.inWorld) return;
  safeCall(registry.hud, [api, g, gui]);
}

export function runTickHooks() {
  const api = boundApi;
  const g = gameOf(api);
  safeCall(registry.tick, [api, g, g ? g.ticks : 0]);
  emitEvent('server:tick', { tick: g ? g.ticks || 0 : 0, game: g });
}

export function runKeyHooks(e) {
  const api = boundApi;
  return safeCall(registry.key, [api, gameOf(api), e]);
}

export function runChatHooks(text) {
  const api = boundApi;
  return safeCall(registry.chat, [api, gameOf(api), String(text)]);
}

export function runBlockBreakHooks(x, y, z, state) {
  const api = boundApi;
  const cancelled = safeCall(registry.blockBreak, [api, gameOf(api), x, y, z, state]);
  emitEvent('block:break', { x, y, z, state, cancelled });
  return cancelled;
}

export function runBlockPlaceHooks(x, y, z, state) {
  const api = boundApi;
  const cancelled = safeCall(registry.blockPlace, [api, gameOf(api), x, y, z, state]);
  emitEvent('block:place', { x, y, z, state, cancelled });
  return cancelled;
}

// A block right-click (machines, custom controls). Called by interaction.js
// before the vanilla use and the block_place packet. Returns true when a mod
// consumed the click.
export function runUseBlockHooks(x, y, z, state, ctx = {}) {
  const api = boundApi;
  return safeCall(registry.useBlock, [api, gameOf(api), x, y, z, state, ctx]);
}

// An entity right-click (a creature, a capture ball). Called by interaction.js
// before the vanilla interact packet. Returns true when a mod consumed it.
export function runUseEntityHooks(entity, ctx = {}) {
  const api = boundApi;
  return safeCall(registry.useEntity, [api, gameOf(api), entity || null, ctx]);
}

// entity:hurt. A listener cannot change the damage; it only observes. The
// host (the damage path in game.js) may call this where it applies damage.
export function runEntityHurtHooks(entity, amount, source) {
  const e = entity || {};
  emitEvent('entity:hurt', {
    id: e.id === undefined ? null : e.id,
    type: e.type === undefined ? null : e.type,
    amount: Number(amount) || 0,
    source: source === undefined ? null : source,
    x: Number.isFinite(e.x) ? e.x : null,
    y: Number.isFinite(e.y) ? e.y : null,
    z: Number.isFinite(e.z) ? e.z : null,
  });
}

// Only fires hooks kept in this file's registry (when the base api had no
// onWorldStart of its own). runtime.js already fires the base list.
export function runWorldStartHooks() {
  const api = boundApi;
  safeCall(registry.worldStart, [api, gameOf(api)]);
}

export function runWorldStopHooks() {
  const api = boundApi;
  safeCall(registry.worldStop, [api, gameOf(api)]);
}

export function clearHooks() {
  for (const k of Object.keys(registry)) registry[k].length = 0;
}

export function hookCount() {
  let n = 0;
  for (const k of Object.keys(registry)) n += registry[k].length;
  return n;
}
