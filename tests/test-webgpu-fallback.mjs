// test-webgpu-fallback.mjs — CPU test of the WebGPU lost-device fallback.
// Usage: node tests/test-webgpu-fallback.mjs
import assert from "node:assert/strict";

// Minimal browser stand-ins, set before the module is imported.
const store = new Map();
globalThis.sessionStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
};
globalThis.localStorage = {
  getItem: () => null,
  setItem: () => {},
};
globalThis.window = globalThis;
globalThis.document = {
  createElement: () => ({
    style: {},
    addEventListener: () => {},
    getContext: () => ({}),
  }),
  body: { appendChild: () => {} },
  addEventListener: () => {},
};
Object.defineProperty(globalThis, "navigator", { value: { maxTouchPoints: 0, userAgent: "test", platform: "test" }, configurable: true });
Object.defineProperty(globalThis, "matchMedia", { value: () => ({ matches: false, addEventListener: () => {} }), configurable: true });
globalThis.addEventListener = () => {};

const { BrowserPlatform } = await import("../app/js/platform/browser.js");
const p = new BrowserPlatform();

// A live game with settings that record the fallback write.
let savedApi = null;
globalThis.game = {
  settings: {
    graphicsApi: "webgpu",
    save() { savedApi = this.graphicsApi; },
  },
};

let reloads = 0;
const location = { reload: () => { reloads++; } };
Object.defineProperty(globalThis, "location", { get: () => location, configurable: true });

const orderFor = () => {
  p._webgpuLostHandled = false;
  p._graphicsPreference = "webgpu";
  const preference = "webgpu";
  const webglFirst = preference === "webgl2" || ((preference === "webgpu" || preference === "auto") && p._webgpuFallbackActive());
  return preference === "software" ? ["software"] : webglFirst ? ["webgl2", "webgpu", "software"] : ["webgpu", "webgl2", "software"];
};

// Before any loss: webgpu first.
assert.deepEqual(orderFor(), ["webgpu", "webgl2", "software"]);

// Real handler, armed by _armWebgpuLoss. The reload is queued on a timer.
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
p._webgpuLostHandled = false;
p.device = { onlost: null, failBoot() { this.bootFailed = true; } };
p._armWebgpuLoss("webgpu", 0);
p.device.onlost("forced");
assert.equal(savedApi, "webgl2", "handler saves webgl2 through live settings");
assert.equal(store.get("minecraftjs.webgpuDeviceLost"), "1", "handler flags this tab");
await wait(1700);
assert.equal(reloads, 1, "handler reloads once");

// A second loss in the same page load does nothing.
p.device.onlost("forced again");
await wait(1700);
assert.equal(reloads, 1, "second loss is ignored");

// After the reload the boot order puts webgl2 first.
assert.deepEqual(orderFor(), ["webgl2", "webgpu", "software"], "reload boots webgl2 first");

// Clearing the flag restores webgpu first (Options screen does this).
p.clearWebgpuFallback();
assert.deepEqual(orderFor(), ["webgpu", "webgl2", "software"], "clear restores webgpu first");

// No live game (loss during asset load): fail the boot, save webgl2, reload
// once. The reload boots webgl2 first, so it cannot loop.
globalThis.game = null;
reloads = 0;
store.clear();
savedApi = null;
p._webgpuLostHandled = false;
p.device.onlost("early");
await wait(1700);
assert.equal(reloads, 1, "early loss reloads once");
assert.equal(p.device.bootFailed, true, "early loss fails the boot task");
assert.equal(store.get("minecraftjs.webgpuDeviceLost"), "1", "early loss flags the tab");
assert.deepEqual(orderFor(), ["webgl2", "webgpu", "software"], "early loss reload boots webgl2 first");

// WebGPU reached only after WebGL 2 failed: error, no reload.
reloads = 0;
p._webgpuLostHandled = false;
p._armWebgpuLoss("webgpu", 1);
p.device.onlost("late");
await wait(1700);
assert.equal(reloads, 0, "late loss does not reload");

console.log("test-webgpu-fallback: ALL PASS");
