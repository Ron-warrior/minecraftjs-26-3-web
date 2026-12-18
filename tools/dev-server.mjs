// tools/dev-server.mjs — LOCAL DEV ONLY (not part of the shipped generator).
//
// main.pjs declares  kv = {import:kv-plugin}  and  superFetch = {import:super-fetch-plugin}.
// Those are resolved by the perchance.org host, so serving this tree with any
// plain static server leaves window.MCRoot without kv/superFetch and
// mc-boot.js throws "kv-plugin import missing" before it touches Mojang.
//
// This server serves the tree and injects a stand-in for both plugins into the
// index.html response (the file on disk is left untouched):
//   kv         -> IndexedDB keyval store, same get/set/delete/keys surface
//                 (the only stores the code touches: mcAssets, spWorlds)
//   superFetch -> plain fetch (Mojang CDNs send CORS headers)
//
// Usage: node tools/dev-server.mjs [port]

import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(fileURLToPath(new URL("../app", import.meta.url)));
// Example packs live in the repo root, one level above app/.
const REPO = resolve(fileURLToPath(new URL("..", import.meta.url)));
const PORT = Number(process.argv[2] || 3000);

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json",
  ".gz": "application/gzip",
  ".wasm": "application/wasm",
  ".css": "text/css; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8",
  ".ogg": "audio/ogg",
  ".zip": "application/zip",
  ".glsl": "text/plain; charset=utf-8",
  ".wat": "text/plain; charset=utf-8",
};

const SHIM = `<script>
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
  window.MCRoot = {
    kv: { mcAssets: store("mcAssets"), mcSounds: store("mcSounds"), spWorlds: store("spWorlds") },
    // resources.download.minecraft.net sends no ACAO header, so the direct fetch
    // in mojang-source.js fails CORS and falls back to superFetch. Perchance
    // proxies it server-side; locally /__proxy does the same.
    superFetch: function (url) {
      var u = (url && typeof url === "object") ? (url.url || url.href) : url;
      return fetch("/__proxy?u=" + encodeURIComponent(String(u)));
    }
  };
  window.generatorName = window.generatorName || "local";
  window.generatorPublicId = window.generatorPublicId || "local";
})();
</script>`;

// Only the hosts mojang-source.js actually needs; keeps this from being an
// open relay.
const PROXY_HOSTS = [/(^|\.)minecraft\.net$/, /(^|\.)mojang\.com$/];

async function proxy(reqUrl, res) {
  const target = reqUrl.searchParams.get("u");
  if (!target) {
    res.writeHead(400).end("missing u");
    return;
  }
  let u;
  try { u = new URL(target); } catch { res.writeHead(400).end("bad url"); return; }
  if (u.protocol !== "https:" || !PROXY_HOSTS.some((re) => re.test(u.hostname))) {
    res.writeHead(403).end("host not allowed");
    return;
  }
  try {
    const r = await fetch(u, { redirect: "follow" });
    const buf = Buffer.from(await r.arrayBuffer());
    res.writeHead(r.status, {
      "content-type": r.headers.get("content-type") || "application/octet-stream",
      "access-control-allow-origin": "*",
      "cache-control": "no-store",
    });
    res.end(buf);
  } catch (err) {
    res.writeHead(502).end(String((err && err.message) || err));
  }
}

const server = createServer(async (req, res) => {
  let reqUrl, path;
  try {
    reqUrl = new URL(req.url, "http://localhost");
    path = decodeURIComponent(reqUrl.pathname);
  } catch {
    res.writeHead(400).end("bad request");
    return;
  }
  if (path === "/__proxy") { await proxy(reqUrl, res); return; }
  if (path === "/" || path === "/index.html") path = "/index.html";

  const base = path.startsWith("/examples/") ? REPO : ROOT;
  const file = normalize(join(base, path));
  if (file !== base && !file.startsWith(base + sep)) {
    res.writeHead(403).end("forbidden");
    return;
  }

  try {
    let body = await readFile(file);
    if (path === "/index.html") {
      const tag = '<script type="module" src="mc-boot.js"></script>';
      const html = body.toString("utf8");
      body = html.includes(tag) ? html.replace(tag, SHIM + "\n" + tag) : html.replace("</body>", SHIM + "\n</body>");
    }
    res.writeHead(200, {
      "content-type": TYPES[extname(file).toLowerCase()] || "application/octet-stream",
      "cache-control": "no-store",
    });
    res.end(body);
  } catch (err) {
    const code = err && err.code === "ENOENT" ? 404 : 500;
    res.writeHead(code, { "content-type": "text/plain; charset=utf-8" }).end(String((err && err.message) || err));
  }
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`local host: http://0.0.0.0:${PORT}  (root ${ROOT})`);
});
