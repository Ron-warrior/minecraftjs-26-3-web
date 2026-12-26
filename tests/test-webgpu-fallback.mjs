// test-webgpu-fallback.mjs — CPU test of the WebGPU lost-device fallback.
// URL: node tests/test-webgpu-fallback.mjs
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
const makeCanvas = () => {
  const c = {
    style: {},
    addEventListener: () => {},
    getContext: () => ({}),
    replaceWith: (next) => { c._replacedBy = next; },
  };
  return c;
};
const loadingText = { textContent: "" };
const loadingEl = { style: {}, classList: { add() {} } };
globalThis.document = {
  createElement: () => makeCanvas(),
  body: { appendChild: () => {} },
  addEventListener: () => {},
  getElementById: (id) => id === "loading-text" ? loadingText : id === "loading" ? loadingEl : null,
};
Object.defineProperty(globalThis, "navigator", { value: { maxTouchPoints: 0, userAgent: "test", platform: "test" }, configurable: true });
Object.defineProperty(globalThis, "matchMedia", { value: () => ({ matches: false, addEventListener: () => {} }), configurable: true });
globalThis.addEventListener = () => {};

const { BrowserPlatform } = await import("../app/js/platform/browser.js");
const p = new BrowserPlatform();

// A live game with settings that record the fallback write.
let savedApi = null;
let replacedWith = null;
globalThis.game = {
  settings: {
    graphicsApi: "webgpu",
    save() { savedApi = this.graphicsApi; },
  },
  async replaceGraphicsDevice(device) {
    this.device = device;
    replacedWith = device;
  },
};

let reloads = 0;
const location = { reload: () => { reloads++; } };
Object.defineProperty(globalThis, "location", { get: () => location, configurable: true });

// Test seam: no real WebGL 2 context in Node.
p._makeWebGL2Device = () => ({ name: "WebGL 2", resize() {}, graphicsSelection: {} });

const orderFor = () => {
  p._webgpuLostHandled = false;
  p._graphicsPreference = "webgpu";
  const preference = "webgpu";
  const webglFirst = preference === "webgl2" || ((preference === "webgpu" || preference === "auto") && p._webgpuFallbackActive());
  return preference === "software" ? ["software"] : webglFirst ? ["webgl2", "webgpu", "software"] : ["webgpu", "webgl2", "software"];
};

// Before any loss: webgpu first.
assert.deepEqual(orderFor(), ["webgpu", "webgl2", "software"]);

// Real handler, armed by _armWebgpuLoss. The switch is in place; no reload.
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
p._webgpuLostHandled = false;
p.device = {
  name: "WebGPU", onlost: null, graphicsSelection: { errors: [] },
  failBoot() { this.bootFailed = true; },
};
const oldDevice = p.device;
p._armWebgpuLoss("webgpu", 0);
p.device.onlost("forced");
assert.ok(p._graphicsSwitchPromise, "handler starts an in-place switch");
await p._graphicsSwitchPromise;
assert.equal(replacedWith?.name, "WebGL 2", "live game receives the new WebGL 2 device");
assert.equal(p.device.name, "WebGL 2", "platform device is WebGL 2");
assert.equal(savedApi, "webgl2", "handler saves webgl2 through live settings");
assert.equal(store.get("minecraftjs.webgpuDeviceLost"), "1", "handler flags this tab");
await wait(1700);
assert.equal(reloads, 0, "handler never reloads the page");

// A second loss in the same page load does nothing.
const firstSwitch = p._graphicsSwitchPromise;
oldDevice.onlost("forced again");
await wait(50);
assert.equal(p._graphicsSwitchPromise, firstSwitch, "second loss is ignored");

// After the switch the boot order puts webgl2 first (if a reload ever happens).
assert.deepEqual(orderFor(), ["webgl2", "webgpu", "software"], "fallback flag puts webgl2 first");

// Clearing the flag restores webgpu first (Options screen does this).
p.clearWebgpuFallback();
assert.deepEqual(orderFor(), ["webgpu", "webgl2", "software"], "clear restores webgpu first");

// No live game (loss during asset load): fail the boot task so main.js can
// retry on WebGL 2 in the same page. No reload.
globalThis.game = null;
reloads = 0;
store.clear();
savedApi = null;
replacedWith = null;
p._webgpuLostHandled = false;
p.device = { name: "WebGPU", onlost: null, graphicsSelection: { errors: [] }, failBoot() { this.bootFailed = true; } };
p._armWebgpuLoss("webgpu", 0);
p.device.onlost("early");
await wait(1700);
assert.equal(reloads, 0, "early loss never reloads");
assert.equal(p.device.bootFailed, true, "early loss fails the boot task");
assert.equal(store.get("minecraftjs.webgpuDeviceLost"), "1", "early loss flags the tab");
assert.deepEqual(orderFor(), ["webgl2", "webgpu", "software"], "early loss flags webgl2 for the retry");
assert.equal(replacedWith, null, "no live game switch during boot");

// WebGPU reached only after WebGL 2 failed: error, no reload.
reloads = 0;
p._webgpuLostHandled = false;
p._graphicsSwitchPromise = null;
p.device = { name: "WebGPU", onlost: null, graphicsSelection: { errors: [] } };
p._armWebgpuLoss("webgpu", 1);
p.device.onlost("late");
await wait(1700);
assert.equal(reloads, 0, "late loss does not reload");
assert.equal(p._graphicsSwitchPromise, null, "late loss does not try a switch");

// Boot retry helper: build a WebGL 2 device on a fresh canvas, no WebGPU.
const gl = await p.createWebGL2Fallback();
assert.equal(gl.name, "WebGL 2");
assert.equal(p.device, gl);

// A failed in-place switch shows the existing unavailable error, never loops.
globalThis.game = {
  settings: { graphicsApi: "webgl2", save() {} },
  async replaceGraphicsDevice(device) { replacedWith = device; },
};
p._makeWebGL2Device = () => { throw new Error("no GL context"); };
p._webgpuLostHandled = false;
const failedDevice = { name: "WebGPU", onlost: null, graphicsSelection: { errors: [] } };
p.device = failedDevice;
replacedWith = null;
p._armWebgpuLoss("webgpu", 0);
p.device.onlost("switch fails");
await p._graphicsSwitchPromise;
assert.equal(replacedWith, null, "failed switch does not replace the game device");
assert.equal(p.device, failedDevice, "failed switch keeps the old device handle");
assert.match(loadingText.textContent, /WebGL 2 is unavailable/, "failed switch shows the unavailable error");
await wait(1700);
assert.equal(reloads, 0, "failed switch never reloads");

// Device lost before the handler was armed: handled immediately.
globalThis.game = null;
store.clear();
p._liveGame = null;
p._webgpuLostHandled = false;
const alreadyLost = { name: "WebGPU", lostInfo: { reason: "unknown", message: "lost early" }, onlost: null, graphicsSelection: { errors: [] }, failBoot() { this.bootFailed = true; } };
p.device = alreadyLost;
p._armWebgpuLoss("webgpu", 0);
assert.equal(alreadyLost.bootFailed, true, "already-lost device fails boot immediately");
assert.equal(p._webgpuLostHandled, true, "already-lost device is marked handled");
assert.equal(store.get("minecraftjs.webgpuDeviceLost"), "1", "already-lost device flags WebGL fallback");

// Callback uses its own device even if platform.device was replaced.
p._liveGame = null;
p._webgpuLostHandled = false;
const captured = { name: "WebGPU", lostInfo: null, onlost: null, graphicsSelection: { errors: [] }, failBoot() { this.bootFailed = true; } };
p.device = captured;
p._armWebgpuLoss("webgpu", 0);
p.device = { name: "Other", failBoot() {} };
captured.onlost("late");
assert.equal(captured.bootFailed, true, "captured device receives failBoot");

console.log("test-webgpu-fallback: ALL PASS");
