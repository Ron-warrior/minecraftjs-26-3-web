#!/usr/bin/env node
// build-share.mjs — pack this client into ONE shareable play.html.
//
//   node tools/build-share.mjs [--out=dist/play.html]
//
// The page has no external files: the code, the vendored game data tables
// (app/data/*.json), the worldgen worker bundle and the mesh worker are
// all inlined. Official Mojang assets (client jar + asset index) still load
// from Mojang's CDNs at first launch, exactly like index.html — nothing
// Mojang is vendored.
//
// Workers: a data: URL classic worker boots on file:// pages, where Chrome
// refuses blob: workers from the opaque origin. __mcGenWorkerCode and
// __MESH_WORKER_SOURCE__ are the two hooks the client already reads.
import { readFile, writeFile, readdir, mkdir } from "node:fs/promises";
import { createRequire } from "node:module";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(join(ROOT, "package.json"));
const esbuild = require("esbuild");

const arg = (name, fallback) => {
  const hit = process.argv.slice(2).find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : fallback;
};
const OUT = resolve(ROOT, arg("out", "dist/play.html"));

// Text that is safe inside <script>…</script>
const scriptSafe = (s) => s.replace(/<\/(script)/gi, "<\\/$1").replace(/<!--/g, "<\\!--");

const common = { bundle: true, write: false, target: "es2022", legalComments: "none", logLevel: "warning" };

async function bundle(entry, extra = {}) {
  const r = await esbuild.build({ ...common, entryPoints: [join(ROOT, entry)], ...extra });
  return r.outputFiles[0].text;
}

const build = async () => {
  console.log("bundling mesh worker…");
  const meshWorker = await bundle("app/js/render/mesh-worker.js", { format: "iife", minify: true });

  console.log("bundling client…");
  const client = await bundle("app/mc-boot.js", {
    format: "esm",
    minify: true,
    define: { __MESH_WORKER_SOURCE__: JSON.stringify(meshWorker) },
  });

  // Worldgen worker: gen-bundle.js is already a self-contained classic script
  // with the mcrs wasm bytes embedded.
  const genWorker = await readFile(join(ROOT, "app/js/local/gen-bundle.js"), "utf8");

  // Vendored game data tables, kept as raw text so the game parses them once.
  const dataDir = join(ROOT, "app/data");
  const data = {};
  for (const name of (await readdir(dataDir)).sort()) {
    if (name.endsWith(".json")) data[name] = await readFile(join(dataDir, name), "utf8");
  }

  const wasm = (await readFile(join(ROOT, "app/mcrs/pkg/mcrs_core.wasm"))).toString("base64");
  const css = await readFile(join(ROOT, "app/style.css"), "utf8");
  const indexHtml = await readFile(join(ROOT, "app/index.html"), "utf8");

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
    kv: { mcAssets: store("mcAssets"), mcSounds: store("mcSounds"), spWorlds: store("spWorlds") },
    // No proxy in a single file: the Mojang hosts this client needs send
    // Access-Control-Allow-Origin: * so a direct fetch works.
    superFetch: function (url) {
      var u = (url && typeof url === "object") ? (url.url || url.href) : url;
      return nativeFetch(String(u));
    }
  };
  // Inlined files: the data tables and the mcrs wasm live in this page, not
  // on a server, so serve them from memory before the network.
  // Read lazily: the data block sits after this shim in the page.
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
      if (/(?:^|\\/)mcrs\\/pkg\\/mcrs_core\\.wasm(?:[?#].*)?$/.test(u)) {
        return Promise.resolve(new Response(wasmBytes(), { status: 200, headers: { "content-type": "application/wasm" } }));
      }
    } catch (e) {}
    return nativeFetch ? nativeFetch(input, init) : Promise.reject(new Error("fetch unavailable"));
  };
  window.generatorName = window.generatorName || "MinecraftJS";
  window.generatorPublicId = window.generatorPublicId || "share";
})();
</script>`;

  const inlineData = `<script>
window.__MCDATA = ${scriptSafe(JSON.stringify(data))};
window.__MCRS_WASM_B64 = ${JSON.stringify(wasm)};
window.__mcGenWorkerCode = ${scriptSafe(JSON.stringify(genWorker))};
</script>`;

  // Keep the page markup (loading box, ownership gate, server list) and swap
  // the stylesheet link for inline CSS and the module tag for the bundle.
  const html = indexHtml
    .replace('<link rel="stylesheet" href="style.css">', () => `<style>\n${css}\n</style>`)
    .replace(
      '<script type="module" src="mc-boot.js"></script>',
      () => `${shim}\n${inlineData}\n<script type="module">\n${scriptSafe(client)}\n</script>`
    );

  if (html === indexHtml) throw new Error("index.html markup changed: no inlining point found");
  await mkdir(dirname(OUT), { recursive: true });
  await writeFile(OUT, html);
  console.log(`wrote ${OUT} (${(html.length / 1048576).toFixed(1)} MB)`);
};

build().catch((e) => {
  console.error(e);
  process.exit(1);
});
