// Render host: the seam a module uses to replace the whole 3D renderer, or
// to hook the frame / tick / input pipeline, without touching game code.
//
// REPLACING THE RENDERER
// -----------------------
// A custom renderer is a plain object (or class instance) implementing any
// subset of the built-in Renderer contract (see app/js/render/renderer.js).
// Methods the custom object does NOT provide keep the built-in behaviour, so
// a partial renderer (for example only `render`) is fine. Methods that ARE
// provided are called with the custom object as `this`, with exactly the
// arguments the game passes to the built-in:
//
//   render(hand, post = null)    draw the world; hand = { draw(device) }|null,
//                                post = PostChain|null (see renderer.render)
//   renderPanorama(timeMs)       title-screen panorama
//   renderBlank()                plain clear
//   setCamera(x, y, z, yawDeg, pitchDeg, rollDeg, fov, pre = null, projectionWarp = null)
//   updateEnvironment(state)     state = { fullBright, dynamicLights, worldTime,
//                                partial, rain, thunder, temperature, camPos,
//                                lookDir, dimension, underwater, inLava,
//                                blindness, nightVision, clouds, horizon }
//   cull()                       frustum + occlusion culling; returns a list
//                                the built-in render() consumes
//   tick()                       per-tick renderer step (torch flicker, clouds)
//   resize()                     window resized
//   setSectionMesh(cx, sy, cz, data)
//   removeSection(key)           key: sectionKey number or 'cx,sy,cz'
//   removeChunk(cx, cz)
//   clearSections()
//   invalidateVisibility()
//   setOutline(box)              box = [x0,y0,z0,x1,y1,z1] | null
//   setBreakProgress(pos, stage, state, light = { sky: 15, block: 15 })
//   setBreakProgresses(entries)  entries = [{ pos, stage, state, light }]
//
// The game reads plain fields off the renderer too (renderDistance, gamma,
// camPos, fov, fog, env, sections, columnLoaded, opaqueAt, columnRevision,
// drawEntities, breakContext, extraDraws, afterHand, ...). Those stay on the
// built-in instance; a custom renderer that needs them should read them from
// its `this` (the host) or keep its own copies in sync via the methods above.
//
// HOOKS
// -----
// onFrame / onTick / onInput register callbacks the game invokes through the
// dispatch functions on this host. Registration only happens here; the game
// is wired to call host.dispatchFrame(ctx) / host.dispatchTick(ctx) /
// host.dispatchInput(e) at the right points. A throwing hook is isolated:
// the error is logged and the other hooks still run.
//
//   frame ctx = { game, partial, camera, renderer, device, gui }, where
//   camera = { eye: [x,y,z], yaw, pitch, roll, fov } (filled by the game).
//
// A module typically does:
//
//   import { renderHost } from '<...>/modules/render-host.js';
//   renderHost.setRenderer({ render(hand) { /* draw with device */ } });
//   renderHost.onFrame(({ camera }) => { /* ... */ });
//   ...
//   renderHost.clearRenderer(); // back to the built-in renderer
import { Renderer } from '../render/renderer.js';

export const RENDERER_METHODS = [
  'render', 'renderPanorama', 'renderBlank', 'setCamera', 'updateEnvironment',
  'cull', 'tick', 'resize', 'setSectionMesh', 'removeSection', 'removeChunk',
  'clearSections', 'invalidateVisibility', 'setOutline', 'setBreakProgress',
  'setBreakProgresses',
];

// Throws when obj provides none of the known renderer methods. Warns once per
// missing method so a typo'd half-renderer is easy to spot in the console.
// Returns the list of methods the object does provide.
export function validateRenderer(obj) {
  if (!obj || (typeof obj !== 'object' && typeof obj !== 'function')) {
    throw new Error('Custom renderer must be an object with renderer methods');
  }
  const present = [], missing = [];
  for (const name of RENDERER_METHODS) {
    (typeof obj[name] === 'function' ? present : missing).push(name);
  }
  if (!present.length) {
    throw new Error(`Custom renderer provides none of the known methods (${RENDERER_METHODS.join(', ')})`);
  }
  for (const name of missing) {
    console.warn(`[render-host] custom renderer has no ${name}(); built-in will be used`);
  }
  return present;
}

export function createRenderHost() {
  const hooks = { frame: [], tick: [], input: [] };
  let renderer = null;
  let live = null; // Renderer instance the custom renderer was installed on

  const add = (kind, fn) => {
    if (typeof fn !== 'function') throw new Error(`renderHost.on${kind} expects a function`);
    hooks[kind].push(fn);
    return () => { const i = hooks[kind].indexOf(fn); if (i >= 0) hooks[kind].splice(i, 1); };
  };

  function dispatch(kind, arg) {
    for (const fn of [...hooks[kind]]) {
      try { if (fn(arg) === true) return true; }
      catch (e) { console.warn(`[render-host] ${kind} hook threw`, e); }
    }
    return false;
  }

  return {
    // Install a custom renderer. Sets Renderer.custom so the NEXT Renderer
    // the game constructs picks it up, and applies it live to the current
    // one when the game has published it as window.__mcRenderer (main agent
    // wiring) or via attach(). Returns the custom renderer.
    setRenderer(custom) {
      validateRenderer(custom);
      renderer = custom;
      Renderer.custom = custom;
      const target = live || (typeof window !== 'undefined' ? window.__mcRenderer : null);
      if (target && typeof target.installCustomRenderer === 'function') {
        live = target;
        target.installCustomRenderer(custom);
      }
      return custom;
    },
    // Remove the custom renderer: restore the built-in methods on the live
    // instance (if any) and stop applying it to future Renderer instances.
    clearRenderer() {
      renderer = null;
      Renderer.custom = null;
      if (live) { try { live.disposeCustomRenderer(); } catch { /* already gone */ } live = null; }
    },
    getRenderer() { return renderer; },
    // Bind to a specific Renderer instance (game wiring: call once the game
    // creates its renderer). Applies any already-set custom renderer.
    attach(instance) {
      live = instance || null;
      if (live && renderer && typeof live.installCustomRenderer === 'function') {
        live.installCustomRenderer(renderer);
      }
      return live;
    },
    onFrame(fn) { return add('frame', fn); },
    onTick(fn) { return add('tick', fn); },
    onInput(fn) { return add('input', fn); },
    // Game-side dispatch points (registration in this file, calls in game.js).
    dispatchFrame(ctx) { return dispatch('frame', ctx); },
    dispatchTick(ctx) { return dispatch('tick', ctx); },
    dispatchInput(e) { return dispatch('input', e); },
  };
}

export const renderHost = createRenderHost();
export default renderHost;
