// mojang-source.js — AssetSource fed straight from Mojang's CDN at runtime.
// Implements the interface client/js/asset-source.js expects:
//   bytes(rel) / data(name) / textureIndex() / models() / entityModels() / blockTextures()
// This is the CDN fallback. 26.3 assets normally come from the bundled
// app/assets folder (see NOTICE / THIRD_PARTY_NOTICES.md); if that folder is
// absent, the jars are downloaded, sha1-verified and unzipped in memory;
// entity models are extracted from the jar's own classes with the vendored
// JVM (adapter/jvm.js); ogg sounds stream from resources.download.minecraft.net
// and are cached in kv (IndexedDB).

import { ZipArchive } from "../js/util/zip.js";
import { decodeUtf8 } from "../js/util/utf8.js";
import { extractModels } from "./modelextract.js";
import { wrapBuf } from "./buf.js";
import { versionInfo, MC_VERSIONS } from "./mc-versions.js";

export const MC_VERSION = "26.3"; // single-mode boot target; the 1.8.9 jar is only extraction input for base entity geometry
export const JAR_URL =
  "https://launcher.mojang.com/v1/objects/3870888a6c3d349d3771a3e9d16c9bf5e076b908/client.jar";
export const JAR_SHA1 = "3870888a6c3d349d3771a3e9d16c9bf5e076b908";
export const JAR_SIZE = 8461484;
export const ASSET_INDEX_URL =
  "https://launchermeta.mojang.com/v1/packages/f6ad102bcaa53b1a58358f16e376d548d44933ec/1.8.json";
const RES_BASE = "https://resources.download.minecraft.net/";

async function sha1Hex(u8) {
  const d = await crypto.subtle.digest("SHA-1", u8);
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function fetchProgress(url, expected, prog) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`download failed (${res.status}): ${url}`);
  const total = expected || parseInt(res.headers.get("content-length") || "0", 10) || 0;
  const reader = res.body.getReader();
  const chunks = [];
  let done = 0;
  for (;;) {
    const { done: fin, value } = await reader.read();
    if (fin) break;
    chunks.push(value);
    done += value.byteLength;
    prog(done, total);
  }
  const out = new Uint8Array(done);
  let off = 0;
  for (const c of chunks) { out.set(c, off); off += c.byteLength; }
  return out;
}

// Jar facade for the JVM: read('a/b.class') + list('')
class JarForJvm {
  constructor(zip) { this.zip = zip; }
  read(name) {
    const b = this.zip.read(name);
    return b ? wrapBuf(b) : null;
  }
  list(prefix) {
    return this.zip.list(prefix);
  }
}

const withTimeout = (p, ms) => Promise.race([
  p, new Promise((_, rej) => setTimeout(() => rej(new Error("cdn timeout")), ms)),
]);

// resources.download.minecraft.net sends no Access-Control-Allow-Origin, so a
// direct cross-origin fetch there can never succeed. When the host provides a
// CORS proxy (MCRoot.superFetch) use it first and skip the doomed request;
// a direct fetch remains as the fallback for hosts without one.
async function cdnBytes(url, ms = 25000) {
  const sf = typeof window !== "undefined" && window.MCRoot && window.MCRoot.superFetch;
  const tries = sf ? [() => sf(url), () => fetch(url)] : [() => fetch(url)];
  for (const attempt of tries) {
    try {
      const r = await withTimeout(Promise.resolve(attempt()), ms);
      if (r && r.ok) return new Uint8Array(await r.arrayBuffer());
    } catch {}
  }
  return null;
}

export class MojangSource {
  constructor(jar, assetIndex, dataJsons, entityModels, version = "1.8.9") {
    this.kind = "mojang-cdn";
    this.version = version;
    this.jar = jar;                 // ZipArchive of client.jar
    this.assetIndex = assetIndex;   // version asset index JSON
    this.dataJsons = dataJsons;     // vendored client/data/*.json (1.8.9) or {} (26.x)
    this.em = entityModels;         // extracted entity models JSON (1.8.9 JVM; 26.x: jar-driven, lands later)
    const kv = (window.MCRoot && window.MCRoot.kv) || null;
    this.kvSnd = kv ? kv.mcSounds : null;
    this.indexByPath = assetIndex.objects || {};
  }

  bytes(rel) {
    return this.getBytes(rel);
  }

  async getBytes(rel) {
    // sounds stream from the resources CDN (cached). The sounds module can
    // be deleted from the Modules screen; then every sound read returns
    // null and the game runs silent (no download, no cache writes).
    if (rel.startsWith("minecraft/sounds/") && rel.endsWith(".ogg")) {
      if (typeof window !== 'undefined' && window.__mcSoundsEnabled === false) return null;
      const key = rel;
      const obj = this.indexByPath[key];
      if (!obj) return null;
      const ck = "snd:" + obj.hash;
      try {
        const hit = this.kvSnd && (await this.kvSnd.get(ck));
        if (hit) return hit instanceof Uint8Array ? hit : new Uint8Array(hit);
      } catch {}
      const url = `${RES_BASE}${obj.hash.slice(0, 2)}/${obj.hash}`;
      const buf = await cdnBytes(url);
      if (!buf || buf.length !== obj.size) return null;
      try { this.kvSnd && (await this.kvSnd.set(ck, buf)); } catch {}
      return buf;
    }
    if (rel === "pack.mcmeta") {
      const b = this.jar.read("pack.mcmeta");
      if (b) return b;
      return new TextEncoder().encode(JSON.stringify({ pack: { pack_format: 1, description: `Minecraft ${this.version} (official jar)` } }));
    }
    if (rel.startsWith("minecraft/")) {
      // rel already includes the namespace: assets/<namespace>/<path>
      const fromJar = this.jar.read("assets/" + rel);
      const obj = this.indexByPath[rel];
      // Modern jars carry tiny stub PNGs (e.g. 69-byte 1x1 panoramas) while
      // the real bytes live in the asset index — prefer indexed bytes whenever
      // the jar copy's size disagrees with the index.
      if (fromJar && (!obj || !obj.size || fromJar.length === obj.size)) return fromJar;
      // Anything the asset index carries but the jar doesn't (sounds.json, oggs,
      // realms textures…) streams from the resources CDN, cached by hash.
      if (!obj) return null;
      const ck = "res:" + obj.hash;
      try {
        const hit = this.kvSnd && (await this.kvSnd.get(ck));
        if (hit) return hit instanceof Uint8Array ? hit : new Uint8Array(hit);
      } catch {}
      const url = `${RES_BASE}${obj.hash.slice(0, 2)}/${obj.hash}`;
      // Bounded wait: a stalled CDN must not hang the boot — fall back to the
      // jar copy (possibly a stub) so the title still loads.
      const buf = await cdnBytes(url);
      if (!buf || buf.length !== obj.size) return fromJar || null;
      try { this.kvSnd && (await this.kvSnd.set(ck, buf)); } catch {}
      return buf;
    }
    return null;
  }

  async data(name) {
    if (this.dataJsons[name]) return this.dataJsons[name];
    throw new Error("Missing data/" + name + ".json");
  }

  async textureIndex() {
    const out = [];
    for (const n of this.jar.list("assets/minecraft/textures/")) {
      if (n.endsWith(".png")) out.push([n.slice("assets/minecraft/textures/".length)]);
    }
    return out;
  }

  async models() {
    const out = { blockstates: {}, models: {} };
    for (const n of this.jar.list("assets/minecraft/blockstates/")) {
      if (!n.endsWith(".json")) continue;
      const key = n.slice("assets/minecraft/blockstates/".length, -".json".length);
      try { out.blockstates[key] = JSON.parse(decodeUtf8(this.jar.read(n))); } catch {}
    }
    for (const n of this.jar.list("assets/minecraft/models/")) {
      if (!n.endsWith(".json")) continue;
      const key = n.slice("assets/minecraft/models/".length, -".json".length);
      try { out.models[key] = JSON.parse(decodeUtf8(this.jar.read(n))); } catch {}
    }
    return out;
  }

  async entityModels() {
    return this.em;
  }

  async blockTextures() {
    const { textureDirs } = versionInfo(this.version || "1.8.9");
    const files = new Map(), mcmeta = {};
    for (const dir of textureDirs) {
      const prefixLen = "assets/minecraft/textures/".length;
      for (const n of this.jar.list(dir)) {
        const rel = n.slice(prefixLen);
        if (n.endsWith(".png")) {
          const name = rel.slice(0, -4);
          const bytes = this.jar.read(n);
          files.set(name, () => bytes);
        } else if (n.endsWith(".png.mcmeta")) {
          try { mcmeta[rel.slice(0, -11)] = JSON.parse(decodeUtf8(this.jar.read(n))); } catch {}
        }
      }
    }
    return { files, mcmeta };
  }
}

export async function buildSource(root, prog = () => {}, version = "1.8.9") {
  const info = versionInfo(version);
  const kv = root.kv;
  const kvA = kv.mcAssets;
  const step = (stage, label, done, total) => { try { prog({ stage, label, done, total }); } catch {} };

  // 1. jar (cached by sha1)
  const JAR_SHA1 = info.jarSha1, JAR_SIZE = info.jarSize, JAR_URL = info.jarUrl;
  let jarBytes = null;
  try { jarBytes = await kvA.get("jar:" + JAR_SHA1); } catch {}
  if (jarBytes && jarBytes.length !== JAR_SIZE) jarBytes = null;
  for (let attempt = 0; !jarBytes || jarBytes.length !== JAR_SIZE; attempt++) {
    if (attempt > 1) throw new Error("client.jar download kept arriving truncated — check your connection and retry");
    jarBytes = await fetchProgress(JAR_URL, JAR_SIZE, (d, t) =>
      step("download", `Minecraft ${info.version} client (official Mojang CDN) — ${(d / 1048576).toFixed(1)} MB`, d, t));
    if (jarBytes.length !== JAR_SIZE) continue; // truncated stream: retry once
    const digest = await sha1Hex(jarBytes);
    if (digest !== JAR_SHA1) throw new Error(`client.jar sha1 mismatch (got ${digest}) — refusing to boot`);
    try { await kvA.set("jar:" + JAR_SHA1, jarBytes); } catch (e) { console.warn("jar cache write failed", e); }
    step("download", "client.jar verified", 1, 1);
  }
  const jar = new ZipArchive(jarBytes);

  // 2. asset index (cached)
  const indexKey = "mc-index-" + info.assetIndexId;
  let assetIndex = null;
  try { assetIndex = await kvA.get(indexKey); } catch {}
  if (!assetIndex || !assetIndex.objects) {
    step("index", "resolving official asset index…", 0, 1);
    assetIndex = await (await fetch(info.assetIndexUrl)).json();
    try { await kvA.set(indexKey, assetIndex); } catch {}
  }

  // 3. data tables. Single-mode: the engine boots on the 1.8.9-base tables
  // (vendored under data/, not Mojang bytes) as scaffolding while
  // visuals/models/sounds come from the 26.3 jar; modern flattened-state
  // tables (mc263-states.json, 35,723 states) take over rung by rung in the
  // renderer/world/net code. No legacy protocol path — network is 777 only.
  step("data", "loading game data tables…", 0, 1);
  const names = ["blocks", "items", "entities", "blockCollisionShapes", "biomes", "foods", "effects", "enchantments", "windows", "particles", "materials", "recipes", "creative", "recipes263", "cooking263", "stonecutting263", "smithing263", "loot263", "mc263-blocks", "mc263-biomes", "mc263-item-defaults", "mc263-render", "mc263-shapes", "mc263-states"];
  const dataJsons = {};
  await Promise.all(names.map(async (n) => {
    const r = await fetch("data/" + n + ".json");
    if (!r.ok) throw new Error("missing vendored data table: " + n);
    dataJsons[n] = await r.json();
  }));

  // 4. entity models. Single-mode: entity GEOMETRY is base scaffolding — the
  // JVM extractor runs the 1.8 model constructors (exact base boxes), while
  // SKINS/textures resolve from the 26.3 jar at render time. The 1.8 client
  // jar streams from Mojang's CDN once (sha1-verified, kv-cached) purely as
  // extraction input; nothing Mojang is vendored.
  let em = null;
  try { em = await kvA.get("mc-em:" + info.jarSha1); } catch {}
  if (!em || (!em.creeper && !(em.models && em.models.creeper))) {
    step("models", "extracting entity models from the base jar (one-time)…", 0, 1);
    await new Promise((r) => setTimeout(r, 30)); // let the progress paint
    let baseJar = null;
    try { baseJar = await kvA.get("jar:" + MC_VERSIONS["1.8.9"].jarSha1); } catch {}
    if (!baseJar || baseJar.length !== MC_VERSIONS["1.8.9"].jarSize) {
      const b = MC_VERSIONS["1.8.9"];
      baseJar = await fetchProgress(b.jarUrl, b.jarSize, (d, t) =>
        step("download", `Minecraft 1.8.9 base jar (entity geometry) — ${(d / 1048576).toFixed(1)} MB`, d, t));
      if (baseJar.length !== b.jarSize) throw new Error("base jar download truncated");
      const digest = await sha1Hex(baseJar);
      if (digest !== b.jarSha1) throw new Error("base jar sha1 mismatch");
      try { await kvA.set("jar:" + b.jarSha1, baseJar); } catch (e) { console.warn("base jar cache write failed", e); }
    }
    const { models, errors } = extractModels(new JarForJvm(new ZipArchive(baseJar)));
    if (errors.length) console.warn("model extraction notes:", errors.join("; ").slice(0, 2000));
    em = models;
    try { await kvA.set("mc-em:" + info.jarSha1, em); } catch (e) { console.warn("entity model cache write failed", e); }
  } else if (em.models && !em.creeper) {
    em = em.models; // unwrap legacy shape
  }

  return new MojangSource(jar, assetIndex, dataJsons, em, info.version);
}
