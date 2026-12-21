#!/usr/bin/env node
// build-share.mjs — build the modular single-page client.
//
//   node tools/build-share.mjs [--out=dist/play.html] [--modules-out=dist/modules]
//                              [--module-base=https://ron-warrior.github.io/minecraftjs-26-3-web/modules/]
//                              [--inline]
//
// Output:
//   play.html            the core only: title screen, options, graphics,
//                        shared data tables. Small, loads first.
//   modules/singleplayer.js   worlds + world generation (first Singleplayer click)
//   modules/multiplayer.js    server connections + proxies (first Multiplayer click)
//
// The core fetches a module file the first time it is needed, caches the
// bytes in IndexedDB, and runs it. After that the module works offline.
// Module bundles import core objects through js/modules/shared.js; the
// build marks that file external (__mc_shared__) and the runtime in
// js/modules/runtime.js rewrites it to a blob module that re-exports
// window.__mcShared — the exact core objects, so no state splits in two.
//
// --module-base sets where the core looks for module files (default: the
// GitHub Pages copy of this repo, which sends CORS headers, so a local
// play.html file can fetch its modules). --inline instead embeds both
// module bundles in the page as base64 for a fully offline file.
import { readFile, writeFile, readdir, mkdir, cp, rm } from "node:fs/promises";
import { readFileSync, existsSync, statSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { join, resolve, dirname, sep } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
// Numeric core: the Rust build is primary, the hand-written WAT build is the
// fallback the loader fetches (see app/mcrs/loader.js). Both are inlined the
// same way, so a missing Rust build cannot break the bundle.
const corePath = () => {
  const rust = join(ROOT, "app/mcrs/pkg/mcjs_core.wasm");
  return existsSync(rust) ? rust : join(ROOT, "app/mcrs/pkg/mcrs_core.wasm");
};
// One command builds everything: rebuild the Rust core here when it is missing
// or older than its sources. tools/build-rust.mjs installs the toolchain into
// $HOME when it is absent. A failed build is not fatal: the WAT core is the
// fallback, and the loader accepts either one.
const rustNeeded = () => {
  const out = join(ROOT, "app/mcrs/pkg/mcjs_core.wasm");
  const src = ["rustcore/src/lib.rs", "rustcore/src/d263.rs", "rustcore/src/terrain.rs", "rustcore/src/features.rs", "rustcore/src/structures.rs", "rustcore/src/templates.rs", "rustcore/src/convert.rs", "rustcore/src/fluids.rs", "rustcore/src/ticks.rs", "rustcore/src/redstone.rs", "rustcore/src/chunk26_abi.rs", "rustcore/Cargo.toml"]
    .map((p) => join(ROOT, p)).filter(existsSync);
  if (!src.length) return false;
  if (!existsSync(out)) return true;
  const built = statSync(out).mtimeMs;
  return src.some((p) => statSync(p).mtimeMs > built);
};
if (rustNeeded()) {
  console.log("building the Rust core (app/mcrs/pkg/mcjs_core.wasm)…");
  const r = spawnSync(process.execPath, [join(ROOT, "tools/build-rust.mjs")], { stdio: "inherit" });
  if (r.status !== 0) console.warn("rust core build failed: keeping the WAT fallback");
}
// Terrain tables: rebuild app/data/mc263-terrain.bin when it is missing or
// older than its compiler or the datapack JSON it reads.
const terrainNeeded = () => {
  const out = join(ROOT, "app/data/mc263-terrain.bin");
  const src = ["tools/build-terrain-tables.mjs", "app/data/gen263.json"]
    .map((p) => join(ROOT, p)).filter(existsSync);
  if (!src.length) return false;
  if (!existsSync(out)) return true;
  const built = statSync(out).mtimeMs;
  return src.some((p) => statSync(p).mtimeMs > built);
};
if (terrainNeeded()) {
  console.log("building the terrain tables (app/data/mc263-terrain.bin)…");
  const r = spawnSync(process.execPath, [join(ROOT, "tools/build-terrain-tables.mjs")], { stdio: "inherit" });
  if (r.status !== 0) console.warn("terrain table build failed: the Rust terrain path stays off");
}
// Structure tables: rebuild app/data/mc263-structures.bin (and its embed in
// app/data/gen263.json) when it is missing or older than its compiler or the
// structure pass / biome registry it reads.
const structuresNeeded = () => {
  const out = join(ROOT, "app/data/mc263-structures.bin");
  const src = ["tools/build-structure-tables.mjs", "app/js/local/vanilla26/structures263.js",
    "app/js/local/vanilla26/trial_chambers263.js", "app/js/local/vanilla26/abandoned_camp263.js",
    "app/data/gen263.json", "app/data/mc263-biomes.json"]
    .map((p) => join(ROOT, p)).filter(existsSync);
  if (!src.length) return false;
  if (!existsSync(out)) return true;
  const built = statSync(out).mtimeMs;
  return src.some((p) => statSync(p).mtimeMs > built);
};
if (structuresNeeded()) {
  console.log("building the structure tables (app/data/mc263-structures.bin)…");
  const r = spawnSync(process.execPath, [join(ROOT, "tools/build-structure-tables.mjs")], { stdio: "inherit" });
  if (r.status !== 0) console.warn("structure table build failed: the Rust structure path stays off");
}
// Feature tables: rebuild app/data/mc263-features.bin (and its embed in
// app/data/gen263.json) when it is missing or older than its compiler or the
// datapack JSON it reads.
const featuresNeeded = () => {
  const out = join(ROOT, "app/data/mc263-features.bin");
  const src = ["tools/build-feature-tables.mjs", "app/data/gen263.json"]
    .map((p) => join(ROOT, p)).filter(existsSync);
  if (!src.length) return false;
  if (!existsSync(out)) return true;
  const built = statSync(out).mtimeMs;
  return src.some((p) => statSync(p).mtimeMs > built);
};
if (featuresNeeded()) {
  console.log("building the feature tables (app/data/mc263-features.bin)…");
  const r = spawnSync(process.execPath, [join(ROOT, "tools/build-feature-tables.mjs")], { stdio: "inherit" });
  if (r.status !== 0) console.warn("feature table build failed: the Rust decoration path stays off");
}
// Convert tables: rebuild app/data/mc263-convert.bin (and its embed in
// app/data/gen263.json) when it is missing or older than its compiler, the
// block/biome registries or gen263.js (which supplies the mapping functions).
const convertNeeded = () => {
  const out = join(ROOT, "app/data/mc263-convert.bin");
  const src = ["tools/build-convert-tables.mjs", "app/js/local/gen263.js",
    "app/data/gen263.json", "app/data/mc263-blocks.json", "app/data/blocks.json",
    "app/data/mc263-biomes.json", "app/data/biomes.json"]
    .map((p) => join(ROOT, p)).filter(existsSync);
  if (!src.length) return false;
  if (!existsSync(out)) return true;
  const built = statSync(out).mtimeMs;
  return src.some((p) => statSync(p).mtimeMs > built);
};
if (convertNeeded()) {
  console.log("building the convert tables (app/data/mc263-convert.bin)…");
  const r = spawnSync(process.execPath, [join(ROOT, "tools/build-convert-tables.mjs")], { stdio: "inherit" });
  if (r.status !== 0) console.warn("convert table build failed: the Rust conversion path stays off");
}
const require = createRequire(join(ROOT, "package.json"));
const esbuild = require("esbuild");

// Optional build report: MCJS_BUILD_METAFILE=out/meta.json writes the esbuild
// input list of every module bundle (used to check that new files ship).
const META_OUT = process.env.MCJS_BUILD_METAFILE || "";
const META_INPUTS = new Set();
const arg = (name, fallback) => {
  const hit = process.argv.slice(2).find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : fallback;
};
const hasFlag = (name) => process.argv.slice(2).includes(`--${name}`);
const OUT = resolve(ROOT, arg("out", "dist/play.html"));
const MODULES_OUT = resolve(ROOT, arg("modules-out", "dist/modules"));
const MODULE_BASE = arg("module-base", process.env.MC_MODULE_BASE || "");
// Hosted game (Pages /play.html): modules sit next to the page under
// modules/. Left empty so the runtime resolves them relative to the
// page URL. build-share --module-base overrides (single-file copy).
const INLINE = hasFlag("inline");

const scriptSafe = (s) => s.replace(/<(\/(script))/gi, "<\\/$1").replace(/<!--/g, "<\\!--");
const common = { bundle: true, write: false, target: "es2022", legalComments: "none", logLevel: "warning" };

async function bundle(entry, extra = {}) {
  const entryPoint = entry.startsWith("/") ? entry : join(ROOT, entry);
  const r = await esbuild.build({ ...common, entryPoints: [entryPoint], metafile: true, ...extra });
  return { text: r.outputFiles[0].text, metafile: r.metafile };
}

// Core wrapper: expose the core's 26.3 entity/item registry getters on
// window.__mcShared when publishShared() creates it (mc-boot loads main.js
// asynchronously, so install a setter instead of touching the global early).
// Module bundles reach these getters through the forwarding shims above.
const CORE_ENTRY = join(ROOT, "__mc_core_entry__.js");
const coreExtrasPlugin = {
  name: "mc-core-extras",
  setup(build) {
    build.onResolve({ filter: /__mc_core_entry__\.js$/ }, (args) => {
      if (args.kind === "entry-point") return { path: CORE_ENTRY, namespace: "mc-core-entry" };
      return null;
    });
    build.onLoad({ filter: /.*/, namespace: "mc-core-entry" }, () => ({
      resolveDir: ROOT,
      loader: "js",
      contents: `import "./app/mc-boot.js";
import * as __E263 from "./app/js/world/entities263.js";
import * as __I263 from "./app/js/world/items263.js";
const __extras = {};
for (const __m of [__E263, __I263]) for (const __k of Object.keys(__m)) if (typeof __m[__k] === "function") __extras[__k] = __m[__k];
if (typeof window !== "undefined") {
  let __shared = window.__mcShared || null;
  const __install = (v) => { if (v && typeof v === "object") Object.assign(v, __extras); };
  if (__shared) __install(__shared);
  else {
    try {
      Object.defineProperty(window, "__mcShared", {
        configurable: true, enumerable: true,
        get() { return __shared; },
        set(v) { __shared = v; __install(v); },
      });
    } catch (e) {}
  }
}
`,
    }));
  },
};

// Module builds: see sharedPlugin below.
const SHARED_PATH = join(ROOT, "app/js/modules/shared.js");
// Vanilla 26.3 worldgen helpers may import these world modules directly
// (template263.js reads NBT templates and block states). In a module bundle
// they must go through the shared core boundary instead of pulling the core
// codec/wasm loaders into the bundle.
const SHARED_WORLD_PATHS = new Set([
  resolve(ROOT, "app/js/world/nbt.js"),
  resolve(ROOT, "app/js/protocol/nbt.js"),
  resolve(ROOT, "app/js/world/blocks263.js"),
  resolve(ROOT, "app/js/world/ids263.js"),
]);
// esbuild external: every import of shared.js becomes an import of the bare
// specifier __mc_shared__, kept verbatim in the bundle. The runtime swaps
// it for a blob URL at load time.
const sharedPlugin = {
  name: "mc-shared",
  setup(build) {
    build.onResolve({ filter: /shared\.js$/ }, (args) => {
      if (resolve(join(args.resolveDir, args.path)) === SHARED_PATH) {
        return { path: "__mc_shared__", external: true };
      }
      return null;
    });
    build.onResolve({ filter: /(?:^|\/)(?:nbt|blocks263|ids263)\.js$/ }, (args) => {
      const importer = (args.importer || "").replace(/\\/g, "/");
      const spec = (args.path || "").replace(/\\/g, "/");
      // protocol/snbt.js is pure and stays bundled in the module; it reads TAG
      // from the core's nbt module through the shared boundary.
      if (/\/js\/protocol\/snbt\.js$/.test(importer) && /(?:^|\/)nbt\.js$/.test(spec)) {
        return { path: "__mc_shared__", external: true };
      }
      if (!importer.includes("/js/local/vanilla26/")) return null;
      const abs = resolve(args.resolveDir || ROOT, args.path);
      if (SHARED_WORLD_PATHS.has(abs)) return { path: "__mc_shared__", external: true };
      return null;
    });
    // The 26.3 entity/item registries are stateful: they are initialized once
    // in the core by initIds263. Module code asks the core copy through
    // window.__mcShared instead of bundling an uninitialized second copy.
    build.onResolve({ filter: /(?:^|\/)(?:entities263|items263|live263)\.js$/ }, (args) => {
      const importer = (args.importer || "").replace(/\\/g, "/");
      if (!importer.includes("/js/local/vanilla26/")) return null;
      const which = /live263\.js$/.test(args.path || "") ? "live263"
        : (/items263\.js$/.test(args.path || "") ? "items263" : "entities263");
      return { path: "mc-shared-" + which, namespace: "mc-shared-fwd" };
    });
    build.onLoad({ filter: /.*/, namespace: "mc-shared-fwd" }, async (args) => {
      const file = args.path === "mc-shared-live263" ? "app/js/world/live263.js"
        : (args.path === "mc-shared-items263" ? "app/js/world/items263.js" : "app/js/world/entities263.js");
      const src = await readFile(join(ROOT, file), "utf8");
      const names = [...src.matchAll(/^export\s+(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/gm)].map((m) => m[1]);
      const body = names.map((n) =>
        `export function ${n}(...a) { const S = (typeof window !== "undefined" && window.__mcShared) || null; return S && typeof S.${n} === "function" ? S.${n}(...a) : null; }`
      ).join("\n");
      return { contents: body + "\n", loader: "js" };
    });
  },
};

// 26.3 worker: gen263.js imports the module boundary, which a worker cannot
// use (no window.__mcShared, and the fallback pulls in the core GUI tree).
// Point that one import at the worker shim.
const WORKER_SHARED_PATH = join(ROOT, "app/js/local/gen263-worker-shared.js");
const gen263ShimPlugin = {
  name: "gen263-worker-shim",
  setup(build) {
    // Worker-side stand-in for shared.js and for the two world modules that
    // vanilla26 worldgen code imports directly (NBT codec + block registry).
    build.onResolve({ filter: /(?:modules\/shared|(?:^|\/)(?:nbt|blocks263))\.js$/ }, (args) => {
      const importer = (args.importer || "").replace(/\\/g, "/");
      const spec = (args.path || "").replace(/\\/g, "/");
      if (/modules\/shared\.js$/.test(spec)) {
        // Every worker-side import of shared.js (gen263.js, engine-wasm263.js
        // and the vanilla26 worldgen modules) binds to the worker shim: a
        // worker has no window.__mcShared and must not pull in core GUI code.
        if (!/(?:gen263|engine-wasm263)\.js$/.test(importer) && !importer.includes("/js/local/vanilla26/")) return null;
        return { path: WORKER_SHARED_PATH };
      }
      if (importer.includes("/js/local/vanilla26/")) return { path: WORKER_SHARED_PATH };
      return null;
    });
  },
};

function manifestLine(entryRel) {
  // Read the manifest from the entry source (esbuild strips comments).
  return readFile(join(ROOT, entryRel), "utf8").then((src) => {
    const m = /^\/\/mcjs-module\s+(\{.*\})/.exec(src);
    if (!m) throw new Error(`no //mcjs-module manifest in ${entryRel}`);
    return `//mcjs-module ${m[1]}\n`;
  });
}

async function buildModule(id, entryRel, defines = {}) {
  const { text, metafile } = await bundle(entryRel, { format: "esm", minify: true, plugins: [sharedPlugin], define: defines });
  // Guard: a core file must never be copied into a module bundle by
  // accident (that is how state would split). shared.js is external, so
  // every input must live in the module trees or lib/.
  // Dependencies of the allowed vanilla26 engine bridge (biome colours).
  const ENGINE_DEPS = new Set([
    "app/js/world/biomes.js", "app/js/world/biome-info-noise.js", "app/js/util/jrandom.js",
    "app/js/protocol/snbt.js",
    // Pure 26.3 entity metadata tables/helpers: no shared state, safe to bundle
    // in both the core client and the singleplayer module.
    "app/js/world/entity-metadata263-data.js", "app/js/world/entityMetadata263.js",
    // Pure 26.3 sound event table + entity sound map + lookup helpers: the
    // server module emits the same real events as the core client, with no
    // shared mutable state, so they are safe to bundle in both places.
    "app/js/audio/sound-events263-data.js", "app/js/audio/sound263.js",
    "app/js/audio/entity-sounds263.js",
    // Pure 26.3 particle/effect/variant/jukebox tables + loop helpers.
    "app/js/world/particles263.js", "app/js/world/particles263-data.js",
    "app/js/world/effects263-data.js", "app/js/world/entityVariants263.js",
    "app/js/world/entity-variants263-data.js", "app/js/world/jukeboxSongs263.js",
    "app/js/audio/sound-loops263.js", "app/js/world/itemDefaults263.js",
    "app/js/world/bookshelfSigns263.js",
  ]);
  for (const input of Object.keys(metafile.inputs)) {
    const rel = input.replace(/\\/g, "/");
    const ok = rel.includes("/js/local/") || rel.includes("/js/net/") || rel.includes("/js/modules/entry-")
      || rel.includes("/js/lib/") || rel.includes("/js/util/base85.js") || rel.includes("/mcrs/")
      || rel.startsWith("mcshared:") || rel.startsWith("mc-shared-fwd:")
      || rel.includes("/vendor/browser_wasi_shim/")
      || rel.endsWith("app/js/shared-cache.js") || rel.endsWith("app/js/platform/player-scope.js")
      || rel.endsWith("app/data/mc263-structure-loot.json")
      || ENGINE_DEPS.has(rel);
    if (!ok) throw new Error(`module ${id}: unexpected input ${rel} (route it through js/modules/shared.js)`);
  }
  if (!text.includes("__mc_shared__")) console.warn(`module ${id}: no __mc_shared__ import found (nothing shared?)`);
  if (META_OUT) {
    for (const input of Object.keys(metafile.inputs)) META_INPUTS.add(id + ":" + input.replace(/\\/g, "/"));
  }
  return (await manifestLine(entryRel)) + text;
}

const build = async () => {
  console.log("bundling mesh worker…");
  const wasmB64 = readFileSync(corePath()).toString("base64");
  const meshWorkerRaw = (await bundle("app/js/render/mesh-worker.js", { format: "iife", minify: true, plugins: [gen263ShimPlugin] })).text;
  const meshWorker = `globalThis.__MCRS_WASM_BYTES__="${wasmB64}";\n` + meshWorkerRaw;

  console.log("bundling pumpkin worker…");
  const pumpkinWorker = (await bundle("app/js/net/pumpkin-worker.js", { format: "iife", minify: true })).text;

  console.log("bundling modules…");
  const singleplayer = await buildModule("singleplayer", "app/js/modules/entry-singleplayer.js", {
    __PUMPKIN_WORKER_SOURCE__: JSON.stringify(pumpkinWorker),
  });
  const multiplayer = await buildModule("multiplayer", "app/js/modules/entry-multiplayer.js");

  // 26.3 worldgen worker: a separate file the page loads on demand. Never
  // inlined, so the single-file page does not grow.
  console.log("bundling 26.3 worker…");
  await mkdir(MODULES_OUT, { recursive: true });
  const gen263Worker = (await bundle("app/js/local/gen263-worker.js", { format: "esm", minify: true, plugins: [gen263ShimPlugin] })).text;
  // The worker cannot fetch the core by a relative path (it lives in /modules),
  // so inline the same bytes the page ships. Without this header the worker's
  // 26.3 terrain runs on the JS twin and is about twice as slow.
  const workerHeader = `globalThis.__MCRS_WASM_BYTES__="${wasmB64}";\n`;
  await writeFile(join(MODULES_OUT, "gen263-worker.js"), workerHeader + gen263Worker);
  console.log(`inlined core into 26.3 worker (${wasmB64.length} b64 chars)`);

  console.log("bundling core…");
  const { text: client, metafile } = await bundle(CORE_ENTRY, {
    format: "esm",
    minify: true,
    define: { __MESH_WORKER_SOURCE__: JSON.stringify(meshWorker) },
    plugins: [coreExtrasPlugin],
  });
  // Pure data / bridge files under local/ that the core client renderer
  // shares with the singleplayer module (no state, safe to bundle twice).
  const CORE_LOCAL_ALLOWED = [
    "/vanilla26/engine-wasm263.js",
    "/vanilla26/painting-variants263-data.js",
    // Item 6 (26.3 tags): pure tables/helpers used by the client tool rules
    "/vanilla26/tags263.js",
    "/vanilla26/tags263-data.js",
    "/vanilla26/mining263.js",
    // Item 12 (exact tags): pure 26.3 requiresCorrectToolForDrops table
    "/vanilla26/requires-tool263-data.js",
  ];
  for (const input of Object.keys(metafile.inputs)) {
    const rel = input.replace(/\\/g, "/");
    if ((rel.includes("/js/local/") && !CORE_LOCAL_ALLOWED.some((s) => rel.endsWith(s))) || rel.includes("/js/net/connection") || rel.includes("/js/net/tcp") || rel.includes("/js/net/proxies")) {
      throw new Error(`core bundle pulled in module code: ${rel}`);
    }
  }

  const dataDir = join(ROOT, "app/data");
  const data = {};
  for (const name of (await readdir(dataDir)).sort()) {
    if (name.endsWith(".json")) data[name] = await readFile(join(dataDir, name), "utf8");
  }
  const wasm = (await readFile(corePath())).toString("base64");
  const css = await readFile(join(ROOT, "app/style.css"), "utf8");
  const indexHtml = await readFile(join(ROOT, "app/index.html"), "utf8");

  // Touch control icons: 11 real PNGs in app/assets/touch. The single-file
  // page has no assets/ folder beside it, so inline them as base64 in
  // window.__mcTouchTextures (gui/touch-textures.js reads that first and
  // falls back to a fetch of assets/touch/<name>.png on the dev server).
  const touchDir = join(ROOT, "app/assets/touch");
  const touch = {};
  for (const name of (await readdir(touchDir)).sort()) {
    if (!name.endsWith(".png")) continue;
    touch[name.slice(0, -4)] = (await readFile(join(touchDir, name))).toString("base64");
  }

  // Example packs the Modules screen installs with one click. The page carries
  // the text, so the row works on a static host that has no examples/ folder.
  const exampleDir = join(ROOT, "examples");
  const examples = {};
  for (const name of (await readdir(exampleDir)).sort()) {
    if (!name.endsWith(".js")) continue;
    const src = await readFile(join(exampleDir, name), "utf8");
    let id = name.slice(0, -3);
    const m = /^\/\/mcjs-module\s+(\{.*\})/.exec(src);
    if (m) { try { id = JSON.parse(m[1]).id || id; } catch {} }
    examples[id] = src;
  }

  const shim = `<script>
(function () {
  if (window.MCRoot && window.MCRoot.kv) return; // real host plugins present
  function open(dbName, storeName) {
    var req = indexedDB.open(dbName, 1);
    req.onupgradeneeded = function () {
      var db = req.result;
      if (!db.objectStoreNames.contains(storeName)) db.createObjectStore(storeName);
    };
    return new Promise(function (res, rej) {
      req.onsuccess = function () { res(req.result); };
      req.onerror = function () { rej(req.error); };
    });
  }
  function store(storeName) {
    var dbp = null;
    function tx(mode, fn) {
      dbp = dbp || open(storeName + "-db", storeName);
      return dbp.then(function (db) {
        return new Promise(function (res, rej) {
          var t = db.transaction(storeName, mode), r;
          try { r = fn(t.objectStore(storeName)); } catch (e) { rej(e); return; }
          t.oncomplete = function () { res(r ? r.result : undefined); };
          t.onerror = function () { rej(t.error); };
          t.onabort = function () { rej(t.error); };
        });
      });
    }
    return {
      get: function (k) { return tx("readonly", function (s) { return s.get(k); }); },
      set: function (k, v) { return tx("readwrite", function (s) { return s.put(v, k); }); },
      delete: function (k) { return tx("readwrite", function (s) { return s.delete(k); }); },
      deleteMany: function (ks) { return tx("readwrite", function (s) { ks.forEach(function (k) { s.delete(k); }); }); },
      clear: function () { return tx("readwrite", function (s) { return s.clear(); }); },
      keys: function () { return tx("readonly", function (s) { return s.getAllKeys(); }); },
      has: function (k) { return tx("readonly", function (s) { return s.get(k); }).then(function (v) { return v !== undefined; }); }
    };
  }
  var nativeFetch = window.fetch ? window.fetch.bind(window) : null;
  window.MCRoot = {
    kv: { mcAssets: store("mcAssets"), mcSounds: store("mcSounds"), spWorlds: store("spWorlds"), mcFiles: store("mcFiles") },
    superFetch: function (url) {
      var u = (url && typeof url === "object") ? (url.url || url.href) : url;
      // Mojang's asset CDN no longer sends CORS headers. On a host that has
      // the /cdn route (the Sites worker) ask it; browsers on a plain static
      // host get a 404 and the caller falls back to a direct fetch.
      if (String(u).indexOf("https://resources.download.minecraft.net/") === 0) {
        return nativeFetch("/cdn?u=" + encodeURIComponent(String(u))).then(function (r) {
          if (r && r.ok) return r;
          return nativeFetch(String(u));
        }, function () { return nativeFetch(String(u)); });
      }
      return nativeFetch(String(u));
    }
  };
  function dataTable(name) { var d = window.__MCDATA || {}; return typeof d[name] === "string" ? d[name] : null; }
  function wasmBytes() {
    var s = atob(window.__MCRS_WASM_B64 || ""), out = new Uint8Array(s.length);
    for (var i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
    return out;
  }
  window.fetch = function (input, init) {
    try {
      var u = typeof input === "string" ? input : (input && input.url) || String(input);
      var d = /(?:^|\\/)data\\/([A-Za-z0-9._-]+\\.json)(?:[?#].*)?$/.exec(u);
      var text = d ? dataTable(d[1]) : null;
      if (text !== null) {
        return Promise.resolve(new Response(text, { status: 200, headers: { "content-type": "application/json" } }));
      }
      if (/(?:^|\\/)mcrs\\/pkg\\/(?:mcjs|mcrs)_core\\.wasm(?:[?#].*)?$/.test(u)) {
        return Promise.resolve(new Response(wasmBytes(), { status: 200, headers: { "content-type": "application/wasm" } }));
      }
    } catch (e) {}
    return nativeFetch ? nativeFetch(input, init) : Promise.reject(new Error("fetch unavailable"));
  };
  window.generatorName = window.generatorName || "MinecraftJS";
  window.generatorPublicId = window.generatorPublicId || "share";
})();
</script>`;

  // Modular core: no gen worker inline (it ships inside the singleplayer
  // module). Inline mode embeds both modules base64 instead of fetching.
  let moduleSetup = "";
  if (INLINE) {
    const b64 = (s) => Buffer.from(s, "utf8").toString("base64");
    moduleSetup = `window.__mcInlineModules = { singleplayer: ${JSON.stringify(b64(singleplayer))}, multiplayer: ${JSON.stringify(b64(multiplayer))} };\n`;
  } else if (MODULE_BASE) {
    moduleSetup = `window.__mcModuleBase = ${JSON.stringify(MODULE_BASE)};\n`;
  }
  const inlineData = `<script>\nwindow.__MCDATA = ${scriptSafe(JSON.stringify(data))};\nwindow.__MCRS_WASM_B64 = ${JSON.stringify(wasm)};\nwindow.__mcTouchTextures = ${scriptSafe(JSON.stringify(touch))};\nwindow.__mcExamplePacks = ${scriptSafe(JSON.stringify(examples))};\n${moduleSetup}</script>`;

  const html = indexHtml
    .replace('<link rel="stylesheet" href="style.css">', () => `<style>\n${css}\n</style>`)
    .replace(
      '<script type="module" src="mc-boot.js"></script>',
      () => `${shim}\n${inlineData}\n<script type="module">\n${scriptSafe(client)}\n</script>`
    );

  if (html === indexHtml) throw new Error("index.html markup changed: no inlining point found");
  await mkdir(dirname(OUT), { recursive: true });
  await mkdir(MODULES_OUT, { recursive: true });
  await writeFile(OUT, html);
  await writeFile(join(MODULES_OUT, "singleplayer.js"), singleplayer);
  await writeFile(join(MODULES_OUT, "multiplayer.js"), multiplayer);
  console.log(`wrote ${OUT} (${(html.length / 1048576).toFixed(2)} MB core)`);
  console.log(`wrote ${join(MODULES_OUT, "singleplayer.js")} (${(singleplayer.length / 1024).toFixed(0)} KB)`);
  console.log(`wrote ${join(MODULES_OUT, "multiplayer.js")} (${(multiplayer.length / 1024).toFixed(0)} KB)`);
  // 26.3 gen datapack: fetched at world create (never on the title screen),
  // so it ships as sibling files instead of inside the 1.9 MB core payload.
  const dataOut = join(dirname(OUT), "data");
  await mkdir(dataOut, { recursive: true });
  for (const f of ["gen263.json", "mc263-blocks.json", "mc263-biomes.json", "mc263-item-defaults.json", "mc263-render.json", "mc263-shapes.json", "mc263-states.json", "mc263-structures2.bin"]) {
    await cp(join("app/data", f), join(dataOut, f));
  }
  // Native 26.3 structure template pack (templates + pools + processors +
  // structure defs + block tags), fetched lazily at world create.
  await cp(join("app/assets/minecraft/structure-templates.bin"), join(dataOut, "structure-templates.bin"));
  // Compiled Rust template painter pack (all templates + orientation table),
  // fetched with the template pack so the worker/main thread can paint through
  // wasm; when absent every piece falls back to JS and the fallback is flagged.
  await cp(join("app/assets/minecraft/structure-templates-paint.bin"), join(dataOut, "structure-templates-paint.bin"));
  console.log(`wrote ${dataOut} (26.3 datapack)`);
  // Pumpkin WASM workspace: the worker fetches parts.json and the 3 parts
  // relative to the page, so they must sit next to play.html in dist/.
  const pumpkinOut = join(dirname(OUT), "pumpkin");
  await cp(join(ROOT, "app/pumpkin"), pumpkinOut, { recursive: true });
  console.log(`wrote ${pumpkinOut} (Pumpkin WASM server parts)`);
  // Native 26.3 assets live next to the page (assets/): pack files, bundles,
  // textures/models/blockstates/items/recipes/font/particles, gzip language
  // files, loose lazy .ogg sounds, and the touch icons. The built page boots
  // from these with createLocalAssetSource() and falls back to the Mojang CDN
  // only when the folder is absent.
  // Raw structure NBT, template pools/processors and block tags are source
  // data for structure-templates.bin (shipped under data/). Do not duplicate
  // them in dist/assets; only the compiled pack is fetched at runtime.
  const assetsOut = join(dirname(OUT), "assets");
  const rawAssetsRoot = resolve(ROOT, "app/assets");
  const SKIP_ASSET_REL = ["minecraft/structure", "minecraft/worldgen", "minecraft/tags"];
  const SKIP_ASSET_DIRS = SKIP_ASSET_REL.map((p) => resolve(rawAssetsRoot, p));
  const SKIP_ASSET_FILES = new Set([
    resolve(rawAssetsRoot, "minecraft/structure-templates.bin"),
    resolve(rawAssetsRoot, "minecraft/structure-templates-paint.bin"),
  ]);
  const skipAssetPath = (src) => {
    const abs = resolve(src);
    if (SKIP_ASSET_FILES.has(abs)) return true;
    for (const d of SKIP_ASSET_DIRS) {
      if (abs === d || abs.startsWith(d + sep)) return true;
    }
    return false;
  };
  // Builds reuse dist/: remove previously copied sources so the trim also
  // applies to incremental builds.
  for (const rel of SKIP_ASSET_REL) await rm(join(assetsOut, rel), { recursive: true, force: true });
  await rm(join(assetsOut, "minecraft/structure-templates.bin"), { force: true });
  await rm(join(assetsOut, "minecraft/structure-templates-paint.bin"), { force: true });
  await cp(join(ROOT, "app/assets"), assetsOut, {
    recursive: true, force: true, filter: (src) => !skipAssetPath(src),
  });
  console.log(`wrote ${assetsOut} (native 26.3 assets + ${Object.keys(touch).length} touch icons; raw templates and pack excluded)`);
  console.log(`inlined ${Object.keys(examples).length} example pack(s): ${Object.keys(examples).join(", ")}`);
  console.log(INLINE ? "modules embedded inline" : `modules fetched from ${MODULE_BASE}`);
  if (META_OUT) {
    const inputs = [...META_INPUTS].sort();
    await writeFile(META_OUT, JSON.stringify({ inputs, core: Object.keys(metafile.inputs).map((p) => p.replace(/\\/g, "/")).sort() }, null, 2) + "\n");
    console.log(`wrote build metafile ${META_OUT} (${inputs.length} module inputs)`);
  }
};

build().catch((e) => {
  console.error(e);
  process.exit(1);
});
