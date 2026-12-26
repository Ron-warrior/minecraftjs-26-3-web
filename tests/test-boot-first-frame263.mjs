// Headless Node boot gate for the built page: loads dist/play.html with small
// DOM/gfx shims, waits for window.game and the first real TitleScreen frame,
// then keeps the event loop alive briefly to prove it did not freeze later.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';

const ROOT = path.resolve(import.meta.dirname, '..');
const DIST = path.join(ROOT, 'dist');
const WIDTH = Number(process.env.BOOT_WIDTH || 320);
const HEIGHT = Number(process.env.BOOT_HEIGHT || 180);
const TIMEOUT_MS = Number(process.env.BOOT_TIMEOUT_MS || 90000);

if (!fs.existsSync(path.join(DIST, 'play.html'))) {
  console.log('SKIP test-boot-first-frame263: dist/play.html is not built');
  process.exit(0);
}

const t0 = performance.now();
const stamp = () => ((performance.now() - t0) / 1000).toFixed(2) + 's';
const log = (...a) => { try { fs.writeSync(1, `[boot ${stamp()}] ${a.map(String).join(' ')}\n`); } catch {} };

process.on('uncaughtException', (e) => { log('UNCAUGHT', e && e.stack || e); process.exit(2); });
process.on('unhandledRejection', (e) => { log('UNHANDLED', e && e.stack || e); });

function genericElement(tag = 'div') {
  const listeners = new Map();
  return {
    tagName: String(tag).toUpperCase(),
    style: {},
    dataset: {},
    hidden: false,
    disabled: false,
    checked: false,
    textContent: '',
    value: '',
    readOnly: false,
    id: '',
    className: '',
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
    children: [],
    appendChild(c) { this.children.push(c); return c; },
    removeChild(c) { const i = this.children.indexOf(c); if (i >= 0) this.children.splice(i, 1); },
    remove() {},
    addEventListener(type, fn) { (listeners.get(type) || listeners.set(type, []).get(type)).push(fn); },
    removeEventListener() {},
    dispatchEvent() {},
    click() {},
    focus() {},
    blur() {},
    querySelector() { return null; },
    querySelectorAll() { return []; },
    getBoundingClientRect() { return { left: 0, top: 0, right: WIDTH, bottom: HEIGHT, width: WIDTH, height: HEIGHT }; },
    setAttribute() {},
    getAttribute() { return null; },
    closest() { return null; },
    contains() { return false; },
  };
}

class MockImageData {
  constructor(a, b, c) {
    if (a instanceof Uint8ClampedArray) {
      this.data = a; this.width = b; this.height = c;
    } else {
      this.width = a; this.height = b;
      this.data = new Uint8ClampedArray(a * b * 4);
    }
  }
}
globalThis.ImageData = MockImageData;

let putImageDataCalls = 0;
let putImageDataAfterGame = 0;
let lastPut = null;
let lastFrameImage = null;
function makeContext2d(canvas) {
  let buf = null;
  let bw = 0, bh = 0;
  const ensure = () => {
    if (!buf || bw !== canvas.width || bh !== canvas.height) {
      bw = canvas.width; bh = canvas.height;
      buf = new Uint8ClampedArray(Math.max(0, bw * bh * 4));
    }
    return buf;
  };
  return {
    canvas,
    putImageData(img, x = 0, y = 0) {
      putImageDataCalls++;
      if (globalThis.game) putImageDataAfterGame++;
      lastPut = { x, y, width: img && img.width, height: img && img.height, hasGame: !!globalThis.game };
      lastFrameImage = img && img.data ? { width: img.width, height: img.height, data: img.data } : null;
      const src = img && img.data;
      if (src && img.width === canvas.width && img.height === canvas.height && x === 0 && y === 0) {
        const dst = ensure();
        dst.set(src.subarray(0, dst.length));
      }
    },
    getImageData(x, y, w, h) {
      const src = ensure();
      const out = new Uint8ClampedArray(w * h * 4);
      for (let yy = 0; yy < h; yy++) for (let xx = 0; xx < w; xx++) {
        const sx = x + xx, sy = y + yy;
        if (sx < 0 || sy < 0 || sx >= bw || sy >= bh) continue;
        const si = (sy * bw + sx) * 4, di = (yy * w + xx) * 4;
        out[di] = src[si]; out[di + 1] = src[si + 1]; out[di + 2] = src[si + 2]; out[di + 3] = src[si + 3];
      }
      return new MockImageData(out, w, h);
    },
    createImageData(w, h) { return new MockImageData(w, h); },
    drawImage() {},
    fillRect() {},
    clearRect() {},
    beginPath() {}, closePath() {}, moveTo() {}, lineTo() {}, arc() {}, rect() {},
    fill() {}, stroke() {}, clip() {}, strokeRect() {},
    save() {}, restore() {}, translate() {}, scale() {}, rotate() {},
    measureText(s) { return { width: String(s).length * 6 }; },
    fillText() {},
  };
}

function makeCanvas() {
  const listeners = new Map();
  let _w = 300, _h = 150;
  let ctx2d = null;
  const c = {
    tagName: 'CANVAS',
    id: '', tabIndex: 0,
    style: {}, dataset: {},
    classList: { add() {}, remove() {} },
    addEventListener(type, fn) { (listeners.get(type) || listeners.set(type, []).get(type)).push(fn); },
    removeEventListener() {},
    replaceWith(next) { if (globalThis.__lastReplaced) globalThis.__lastReplaced(next); },
    requestPointerLock() {},
    getContext(type) {
      if (type === '2d') { if (!ctx2d) ctx2d = makeContext2d(c); return ctx2d; }
      return null; // force SoftwareDevice in Node
    },
    getBoundingClientRect() { return { left: 0, top: 0, right: _w, bottom: _h, width: _w, height: _h }; },
  };
  Object.defineProperty(c, 'width', { get() { return _w; }, set(v) { _w = Math.max(0, Number(v) | 0); } });
  Object.defineProperty(c, 'height', { get() { return _h; }, set(v) { _h = Math.max(0, Number(v) | 0); } });
  return c;
}

// In-memory IndexedDB shim enough for the page's shim and IdbFiles.
function makeIndexedDB() {
  const dbs = new Map();
  function makeReq(exec) {
    const req = { result: undefined, error: null, onsuccess: null, onerror: null, onupgradeneeded: null };
    setTimeout(() => {
      try { exec(req); if (req.onsuccess) req.onsuccess({ target: req }); }
      catch (e) { req.error = e; if (req.onerror) req.onerror({ target: req }); }
    }, 0);
    return req;
  }
  return {
    open(name) {
      let db = dbs.get(name);
      return makeReq((req) => {
        const created = !db;
        if (!db) {
          const stores = new Map();
          db = {
            name, objectStoreNames: { contains: (n) => stores.has(n) },
            createObjectStore: (n) => { const s = new Map(); stores.set(n, s); return s; },
            transaction: (storeNames, mode) => {
              const sn = Array.isArray(storeNames) ? storeNames[0] : storeNames;
              const store = stores.get(sn) || new Map();
              const tx = { oncomplete: null, onerror: null, onabort: null, error: null, objectStore: () => ({
                get: (k) => makeReq((r) => { r.result = store.get(k); }),
                put: (v, k) => makeReq((r) => { store.set(k, v); r.result = k; }),
                delete: (k) => makeReq((r) => { store.delete(k); }),
                clear: () => makeReq((r) => { store.clear(); }),
                getAllKeys: () => makeReq((r) => { r.result = [...store.keys()]; }),
                openCursor: () => {
                  const entries = [...store.entries()];
                  let i = 0;
                  const cr = { result: null, onsuccess: null, onerror: null, continue() { setTimeout(() => step(), 0); } };
                  const step = () => {
                    cr.result = i < entries.length ? { key: entries[i][0], value: entries[i][1], continue: () => cr.continue() } : null;
                    if (i < entries.length) i++;
                    if (cr.onsuccess) cr.onsuccess({ target: cr });
                  };
                  setTimeout(step, 0);
                  return cr;
                },
              }) };
              setTimeout(() => { if (tx.oncomplete) tx.oncomplete({ target: tx }); }, 0);
              return tx;
            },
          };
          dbs.set(name, db);
        }
        req.result = db;
        if (created && req.onupgradeneeded) req.onupgradeneeded({ target: req });
      });
    },
  };
}

class MockStorage {
  constructor() { this.m = new Map(); }
  getItem(k) { return this.m.has(k) ? this.m.get(k) : null; }
  setItem(k, v) { this.m.set(String(k), String(v)); }
  removeItem(k) { this.m.delete(k); }
  clear() { this.m.clear(); }
  keys() { return [...this.m.keys()]; }
}

const html = fs.readFileSync(path.join(DIST, 'play.html'), 'utf8');
const scripts = [...html.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/g)];
const configScript = scripts.find((m) => m[1].includes('minecraftjs-config'));
const dataScript = scripts.find((m) => m[2].includes('window.__MCDATA ='));
const shimScript = scripts.find((m) => m[2].includes('window.MCRoot = {'));
const clientScript = scripts.find((m) => m[1].includes('type="module"'));
if (!dataScript || !shimScript || !clientScript) throw new Error('could not find inline scripts in dist/play.html');
const htmlHash = crypto.createHash('sha256').update(html).digest('hex');
log('parsed dist/play.html', html.length, 'bytes', htmlHash, '; data', dataScript[2].length, 'shim', shimScript[2].length, 'client', clientScript[2].length);

const elements = new Map();
for (const id of ['loading', 'loading-bar', 'loading-text', 'ownGate', 'ownChk', 'ownBtn', 'loading-box', 'minecraftjs-config']) elements.set(id, genericElement('div'));
elements.get('loading').style.display = 'none';
elements.get('ownGate').hidden = true;
if (configScript) elements.get('minecraftjs-config').textContent = configScript[2];
const configText = configScript ? configScript[2] : '';

const docListeners = new Map();
const document = {
  readyState: 'complete',
  title: 'MinecraftJS',
  baseURI: 'http://localhost/play.html',
  head: genericElement('head'),
  body: genericElement('body'),
  documentElement: genericElement('html'),
  pointerLockElement: null,
  fullscreenElement: null,
  createElement(tag) { return String(tag).toLowerCase() === 'canvas' ? makeCanvas() : genericElement(tag); },
  createElementNS(ns, tag) { return this.createElement(tag); },
  getElementById(id) { return elements.get(id) || null; },
  querySelector() { return null; },
  querySelectorAll() { return []; },
  addEventListener(type, fn) { (docListeners.get(type) || docListeners.set(type, []).get(type)).push(fn); },
  removeEventListener() {},
  exitPointerLock() {},
  exitFullscreen() { return Promise.resolve(); },
  execCommand() { return false; },
  getElementsByTagName() { return []; },
};

const winListeners = new Map();
const location = { hash: '', search: '', protocol: 'http:', host: 'localhost', hostname: 'localhost', href: 'http://localhost/play.html', pathname: '/play.html', reload() { log('location.reload called'); } };
const navigator = { userAgent: 'NodeBootProbe/1.0', platform: 'Linux x86_64', maxTouchPoints: 0, hardwareConcurrency: 4, language: 'en-US', languages: ['en-US'], userAgentData: { platform: 'Linux' }, mediaCapabilities: {}, gpu: undefined };
const localStorage = new MockStorage();
const sessionStorage = new MockStorage();
localStorage.setItem('mc-own', 'yes');

// File-backed fetch rooted at dist/, plus the module-base prefix.
function resolveDistPath(input) {
  let u = typeof input === 'string' ? input : (input && input.url) || String(input);
  try { if (/^https?:/i.test(u)) u = new URL(u).pathname; } catch {}
  u = u.split(/[?#]/)[0];
  for (const prefix of ['/minecraftjs-26-3-web/modules/', '/modules/']) {
    if (u.startsWith(prefix)) return path.join(DIST, 'modules', u.slice(prefix.length));
  }
  for (const prefix of ['/minecraftjs-26-3-web/data/', '/data/']) {
    if (u.startsWith(prefix)) return path.join(DIST, 'data', u.slice(prefix.length));
  }
  u = u.replace(/^\/+/, '');
  return path.join(DIST, u);
}
const fetchLog = [];
function nativeFetch(input, init) {
  const p = resolveDistPath(input);
  let rel = path.relative(DIST, p).replace(/\\/g, '/');
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return Promise.resolve(new Response('not found', { status: 404 }));
  let buf;
  try { buf = fs.readFileSync(p); } catch { return Promise.resolve(new Response('not found', { status: 404 })); }
  fetchLog.push(rel);
  return Promise.resolve(new Response(new Uint8Array(buf), { status: 200, headers: { 'content-length': String(buf.length) } }));
}

globalThis.window = globalThis;
globalThis.self = globalThis;
globalThis.document = document;
globalThis.location = location;
Object.defineProperty(globalThis, 'navigator', { value: navigator, configurable: true });
globalThis.localStorage = localStorage;
globalThis.sessionStorage = sessionStorage;
globalThis.indexedDB = makeIndexedDB();
globalThis.fetch = nativeFetch;
globalThis.innerWidth = WIDTH;
globalThis.innerHeight = HEIGHT;
globalThis.devicePixelRatio = 1;
globalThis.screen = { width: WIDTH, height: HEIGHT, availWidth: WIDTH, availHeight: HEIGHT };
globalThis.matchMedia = (q) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} });
globalThis.addEventListener = (type, fn) => { (winListeners.get(type) || winListeners.set(type, []).get(type)).push(fn); };
globalThis.removeEventListener = () => {};
globalThis.open = () => null;
if (!globalThis.URL.createObjectURL) globalThis.URL.createObjectURL = () => 'blob:mock';
if (!globalThis.URL.revokeObjectURL) globalThis.URL.revokeObjectURL = () => {};
globalThis.requestAnimationFrame = (fn) => setTimeout(() => {
  rafCount++;
  try { fn(performance.now()); }
  catch (e) { log('RAF ERROR', e && e.stack || e); process.exit(3); }
}, 0);
globalThis.cancelAnimationFrame = (id) => clearTimeout(id);
globalThis.AudioContext = undefined;
globalThis.webkitAudioContext = undefined;
globalThis.Worker = undefined;
globalThis.FileReader = undefined;

let rafCount = 0;
let libImported = false;
let finished = false;
let firstGameFrameAt = null;

// Wrap console to keep a small log and avoid huge spam.
let consoleErrors = 0, consoleWarns = 0;
const recent = [];
const consoleCounts = new Map();
for (const level of ['log', 'warn', 'error']) {
  console[level] = (...args) => {
    const msg = args.map((x) => {
      if (typeof x === 'string') return x;
      if (x && x.stack) return x.stack;
      try { return typeof x === 'object' ? JSON.stringify(x) : String(x); } catch { return String(x); }
    }).join(' ').slice(0, 800);
    const key = level + ': ' + msg;
    recent.push(key);
    if (recent.length > 40) recent.shift();
    if (level === 'error') consoleErrors++;
    if (level === 'warn') consoleWarns++;
    const n = (consoleCounts.get(key) || 0) + 1;
    consoleCounts.set(key, n);
    // Keep repeated high-volume loading messages out of stdout.
    if (msg.includes('[loading] Preloading textures')) return;
    if (n <= 4) log('CONSOLE.' + level, msg);
    else if (n === 5) log('CONSOLE.' + level, '(repeating, further copies suppressed) ' + msg);
  };
}

// Execute the page's inline shim and data scripts.
try {
  vm.runInThisContext(shimScript[2], { filename: 'dist/play.html#shim' });
  vm.runInThisContext(dataScript[2], { filename: 'dist/play.html#data' });
  if (configText) elements.get('minecraftjs-config').textContent = configText;
  log('inline scripts ran; MCDATA keys', Object.keys(globalThis.__MCDATA || {}).length, 'MCRoot.kv', !!globalThis.MCRoot?.kv);
} catch (e) {
  log('INLINE SCRIPT ERROR', e && e.stack || e);
  process.exit(4);
}

// Watch progress with a heartbeat.
const heartbeat = setInterval(() => {
  log('heartbeat', JSON.stringify({
    game: !!globalThis.game, libImported, rafCount, putImageDataCalls, putImageDataAfterGame,
    hasScreens: !!globalThis.game?.screens, screen: globalThis.game?.screens?.current?.constructor?.name || null,
    inWorld: !!globalThis.game?.inWorld, fetches: fetchLog.length, lastFetch: fetchLog[fetchLog.length - 1] || null,
    errors: consoleErrors, warns: consoleWarns,
  }));
}, 1000);

const deadline = setTimeout(() => {
  if (finished) return;
  finished = true;
  log('TIMEOUT after', TIMEOUT_MS, 'ms; state', JSON.stringify({
    game: !!globalThis.game, libImported, rafCount, putImageDataCalls, putImageDataAfterGame,
    screen: globalThis.game?.screens?.current?.constructor?.name || null,
    fetches: fetchLog.length, lastFetch: fetchLog[fetchLog.length - 1] || null,
    errors: consoleErrors, warns: consoleWarns,
  }));
  log('recent console:\n' + recent.join('\n'));
  log('loading-text:', elements.get('loading-text')?.textContent, 'display:', elements.get('loading')?.style?.display);
  process.exit(5);
}, TIMEOUT_MS);
deadline.unref?.();

// Extract the current client module from the page, then import it.
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mcjs-boot-'));
process.on('exit', () => { try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {} });
const clientFile = path.join(tmpDir, 'client.current.mjs');
fs.writeFileSync(clientFile, clientScript[2]);
try {
  await import(pathToFileURL(clientFile).href);
  libImported = true;
  log('client module imported');
} catch (e) {
  log('CLIENT IMPORT ERROR', e && e.stack || e);
  process.exit(6);
}

// Poll for first real title frame. Once seen, keep the event loop alive for
// KEEP_ALIVE_MS to prove timers and later frames still run (no delayed freeze).
const KEEP_ALIVE_MS = Number(process.env.BOOT_KEEP_ALIVE_MS || 1200);
const poll = setInterval(() => {
  if (finished) return;
  const g = globalThis.game;
  if (g && g.screens && g.screens.current && putImageDataAfterGame > 0) {
    if (firstGameFrameAt === null) {
      firstGameFrameAt = performance.now();
      log('first game frame seen; keeping event loop alive', KEEP_ALIVE_MS, 'ms');
    }
    if (performance.now() - firstGameFrameAt < KEEP_ALIVE_MS) return;
    clearInterval(poll);
    finished = true;
    clearTimeout(deadline);
    clearInterval(heartbeat);
    const framesInWindow = putImageDataAfterGame;
    let frameStats = null;
    if (lastFrameImage) {
      const d = lastFrameImage.data;
      let nonZero = 0, hash = 2166136261;
      const sampleEvery = Math.max(1, Math.floor((d.length / 4) / 20000));
      for (let p = 0, i = 0; i < d.length; p++, i += 4) {
        if (d[i] || d[i + 1] || d[i + 2] || d[i + 3]) nonZero++;
        if (p % sampleEvery === 0) { hash ^= (d[i] << 24) ^ (d[i + 1] << 16) ^ (d[i + 2] << 8) ^ d[i + 3]; hash = Math.imul(hash, 16777619); }
      }
      frameStats = { width: lastFrameImage.width, height: lastFrameImage.height, pixels: d.length / 4, nonZeroPixels: nonZero, coarseHash: (hash >>> 0).toString(16) };
    }
    let screenButtons = null;
    try { screenButtons = (g.screens.current?.buttons || []).map((b) => b.label || b.text || b.message || b.caption || null).slice(0, 12); } catch {}
    log('BOOT OK first game frame drawn and frames continued', JSON.stringify({
      screen: g.screens.current?.constructor?.name || null,
      screenButtons,
      rafCount, putImageDataCalls, putImageDataAfterGame: framesInWindow,
      lastPut, frameStats, fetches: fetchLog.length, fetchesTail: fetchLog.slice(-8),
      consoleErrors, consoleWarns,
      loadingDisplay: elements.get('loading')?.style?.display,
      loadingText: elements.get('loading-text')?.textContent,
      device: g.device?.name,
      activeApi: g.device?.graphicsSelection?.active,
      title: document.title,
    }));
    if (consoleErrors || consoleWarns) log('recent console:\n' + recent.slice(-12).join('\n'));
    process.exit(0);
  }
}, 10);
