// Where the base game assets come from: the bundled native 26.3 assets/
// folder next to the page (created during boot with `createLocalAssetSource`,
// assigned to `globalThis.__mcjsAssetSource`, see app/mc-boot.js), the fallback
// Mojang CDN source (`app/adapter/mojang-source.js`), a zip embedded in the
// page (the single-file build), or an assets/ folder next to the page.
// Folder and zip sources use this layout:
//   pack.mcmeta, pack.png, asset-manifest.json, data/*.json (root data/),
//   minecraft/<textures|models|blockstates|items|recipes|font|particles|lang|sounds|...>,
//   minecraft/lang/<code>.json.gz (gzip-compressed language files),
//   bundles/models.json + bundles/textures.bin + bundles/entity-models.json + ...
import { platform } from './platform/platform.js';
import { ZipArchive } from './util/zip.js';
import { decodeUtf8 } from './util/utf8.js';
import { ungzip } from './lib/pako.esm.mjs';

function gunzipIfNeeded(bytes) {
  if (!bytes || bytes.length < 2) return bytes;
  if (bytes[0] === 0x1f && bytes[1] === 0x8b) {
    try { return ungzip(bytes); } catch { return null; }
  }
  // A host that set Content-Encoding: gzip already decoded the body.
  return bytes;
}

const LANG_JSON = /^minecraft\/lang\/[^/]+\.json$/i;

export class FolderSource {
  constructor(base = 'assets/', io = null) {
    this.base = base.endsWith('/') ? base : base + '/';
    this.io = io;
    this.kind = 'folder';
  }

  _rootBytes(path) {
    let p;
    try { p = this.io?.fetchBytes ? this.io.fetchBytes(path) : platform().fetchBytes(path); }
    catch { return Promise.resolve(null); }
    return Promise.resolve(p).catch(() => null);
  }

  async _rootJson(path) {
    if (this.io?.fetchJson) return this.io.fetchJson(path);
    return platform().fetchJson(path);
  }

  async bytes(rel) {
    if (LANG_JSON.test(rel)) {
      const gz = await this._rootBytes(this.base + rel + '.gz');
      if (gz && gz.length) {
        const raw = gunzipIfNeeded(gz);
        if (raw && raw.length) return raw;
      }
    }
    const direct = await this._rootBytes(this.base + rel);
    return direct && direct.length ? direct : null;
  }

  data(name) { return this._rootJson(`data/${name}.json`); }

  textureIndex() {
    return this._rootJson(this.base + 'bundles/texture-index.json').catch(() => []);
  }

  models() { return this._rootJson(this.base + 'bundles/models.json'); }

  // Native 26.3 item/recipe bundles (aggregated from minecraft/items and
  // minecraft/recipes; individual files are also readable via bytes()/readJson).
  itemDefinitions() { return this._rootJson(this.base + 'bundles/item-definitions.json').catch(() => null); }
  recipes() { return this._rootJson(this.base + 'bundles/recipes.json').catch(() => null); }

  entityModels() {
    return this._rootJson(this.base + 'bundles/entity-models.json').catch(() => null);
  }

  // { files: Map<name, () => png bytes>, mcmeta } for textures/block and textures/item
  async blockTextures() {
    const bundle = await this._rootBytes(this.base + 'bundles/textures.bin');
    if (!bundle) throw new Error('Missing ' + this.base + 'bundles/textures.bin');
    const dv = new DataView(bundle.buffer, bundle.byteOffset, bundle.byteLength);
    const hlen = dv.getUint32(0, true);
    const header = JSON.parse(decodeUtf8(bundle.subarray(4, 4 + hlen)));
    const base = 4 + hlen;
    const files = new Map();
    for (const [name, off, len] of header.files) files.set(name, () => bundle.subarray(base + off, base + off + len));
    return { files, mcmeta: header.mcmeta };
  }
}

export class ZipSource {
  constructor(bytes) { this.zip = new ZipArchive(bytes); this.kind = 'embedded'; }

  async bytes(rel) {
    const read = (name) => this.zip.read(name) ?? null;
    if (LANG_JSON.test(rel)) {
      const gz = read(rel + '.gz');
      if (gz && gz.length) {
        const raw = gunzipIfNeeded(gz);
        if (raw && raw.length) return raw;
      }
    }
    return read(rel);
  }

  async data(name) {
    const t = this.zip.readText(`data/${name}.json`);
    if (t === null) throw new Error(`Missing data/${name}.json`);
    return JSON.parse(t);
  }

  async entityModels() { const t = this.zip.readText('bundles/entity-models.json'); return t ? JSON.parse(t) : null; }
  async itemDefinitions() { const t = this.zip.readText('bundles/item-definitions.json'); return t ? JSON.parse(t) : null; }
  async recipes() { const t = this.zip.readText('bundles/recipes.json'); return t ? JSON.parse(t) : null; }

  async textureIndex() {
    const text = this.zip.readText('bundles/texture-index.json');
    return text ? JSON.parse(text)
      : this.zip.list('minecraft/textures/').filter((n) => n.endsWith('.png')).map((n) => [n.slice(19)]);
  }

  async models() {
    const out = { blockstates: {}, models: {} };
    for (const n of this.zip.list('minecraft/blockstates/')) {
      if (!n.endsWith('.json')) continue;
      try { out.blockstates[n.slice(22, -5)] = JSON.parse(this.zip.readText(n)); } catch {}
    }
    for (const n of this.zip.list('minecraft/models/')) {
      if (!n.endsWith('.json')) continue;
      try { out.models[n.slice(17, -5)] = JSON.parse(this.zip.readText(n)); } catch {}
    }
    // Optional native collections (present in a full 26.3 embedded pack).
    const items = this.zip.list('minecraft/items/').filter((n) => n.endsWith('.json'));
    if (items.length) {
      out.items = {};
      for (const n of items) { try { out.items[n.slice(16, -5)] = JSON.parse(this.zip.readText(n)); } catch {} }
    }
    const eq = this.zip.list('minecraft/equipment/').filter((n) => n.endsWith('.json'));
    if (eq.length) {
      out.equipment = {};
      for (const n of eq) { try { out.equipment[n.slice(20, -5)] = JSON.parse(this.zip.readText(n)); } catch {} }
    }
    return out;
  }

  async blockTextures() {
    const files = new Map(), mcmeta = {};
    // 26.3 uses block/ and item/; keep legacy blocks/ and items/ for old packs.
    for (const dir of [
      'minecraft/textures/blocks/', 'minecraft/textures/items/',
      'minecraft/textures/block/', 'minecraft/textures/item/',
    ]) {
      for (const n of this.zip.list(dir)) {
        const rel = n.slice('minecraft/textures/'.length);
        if (n.endsWith('.png')) files.set(rel.slice(0, -4), () => this.zip.read(n));
        else if (n.endsWith('.png.mcmeta')) {
          try { mcmeta[rel.slice(0, -11)] = JSON.parse(this.zip.readText(n)); } catch { /* skip */ }
        }
      }
    }
    return { files, mcmeta };
  }
}

// Bundled native 26.3 assets next to the page: assets/pack.mcmeta +
// assets/asset-manifest.json with minecraftVersion 26.3. Returns null when they
// are absent (then mc-boot falls back to the Mojang CDN source).
export async function createLocalAssetSource(base = 'assets/') {
  if (typeof fetch !== 'function') return null;
  const io = {
    async fetchBytes(path) {
      try {
        const r = await fetch(path);
        if (!r || !r.ok) return null;
        return new Uint8Array(await r.arrayBuffer());
      } catch { return null; }
    },
    async fetchJson(path) {
      const r = await fetch(path);
      if (!r || !r.ok) throw new Error(`Failed to load ${path} (${r ? r.status : 'network'})`);
      return r.json();
    },
  };
  const src = new FolderSource(base, io);
  const metaBytes = await src._rootBytes(src.base + 'pack.mcmeta');
  if (!metaBytes) return null;
  let meta = null;
  try { meta = JSON.parse(decodeUtf8(metaBytes)); } catch { return null; }
  const fmt = meta && meta.pack && meta.pack.pack_format;
  if (!(fmt >= 90)) return null; // not a modern native asset pack
  const manifest = await io.fetchJson(src.base + 'asset-manifest.json').catch(() => null);
  if (manifest && manifest.minecraftVersion && manifest.minecraftVersion !== '26.3') return null;
  return src;
}

// The embedded zip when the page carries one, else the assets/ folder
export function defaultAssetSource() {
  const embedded = platform().embeddedAssets ? platform().embeddedAssets() : null;
  return embedded ? new ZipSource(embedded) : new FolderSource('assets/');
}
