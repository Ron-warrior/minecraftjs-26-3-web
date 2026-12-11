// Module pack types + manifest logic. Pure: no imports, no I/O, no globals
// beyond TextDecoder (available in browsers and modern Node).
//
// A module comes in one of four shapes:
//   js    a single ES-module .js file; first line: //mcjs-module {json}
//   py    a single Python .py file;   first line: # mcjs-module {json}
//   wasm  a .wasm binary; its JS glue file lives next to it in a pack
//   zip   a zip pack: manifest.json + entry file(s) + optional assets
//
// The manifest first line (js/py) or manifest.json (zip/wasm packs) is
// checked before any module code runs.

export const MODULE_TYPES = ['js', 'wasm', 'py', 'zip'];
export const DEFAULT_CORE = 'core@1';

const ID_RE = /^[a-z0-9][a-z0-9-]*$/;
const CORE_RE = /^core@\d+$/;
const DEFAULT_ENTRY = { js: 'main.js', wasm: 'main.wasm', py: 'main.py', zip: 'main.js' };

// Turn any display name into a legal module id: lowercase slug with single
// dashes, starts alphanumeric, at most 64 chars. Falls back to 'module'.
export function normalizeId(name) {
  let s = String(name == null ? '' : name)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+/, '')
    .replace(/-+$/, '');
  // Ids must start with [a-z0-9]; a leading digit is fine, but never empty.
  if (!s) s = 'module';
  if (s.length > 64) s = s.slice(0, 64).replace(/-+$/, '');
  return s;
}

function extensionOf(name) {
  const m = /\.([a-z0-9]+)(?:[?#].*)?$/i.exec(String(name || ''));
  return m ? m[1].toLowerCase() : '';
}

// Sniff the first line(s) of a text-ish file for a manifest comment.
// Returns { lang: 'js'|'py', json } or null.
export function sniffManifestComment(bytes) {
  const text = new TextDecoder().decode(bytes.subarray(0, 8192));
  let m = /^\/\/mcjs-module\s+(\{.*\})/.exec(text);
  if (m) return { lang: 'js', json: m[1] };
  m = /^#\s*mcjs-module\s+(\{.*\})/.exec(text);
  if (m) return { lang: 'py', json: m[1] };
  return null;
}

// detectPack(bytes, name) -> 'js'|'wasm'|'py'|'zip'
// Magic bytes win (zip PK, wasm \0asm, manifest comment); the file
// extension is only a fallback. Never throws on short/empty input.
export function detectPack(bytes, name = '') {
  const b = bytes || new Uint8Array(0);
  if (b.length >= 4 && b[0] === 0x50 && b[1] === 0x4b && (b[2] === 0x03 || b[2] === 0x05 || b[2] === 0x07) && b[3] === 0x04) return 'zip';
  if (b.length >= 4 && b[0] === 0x00 && b[1] === 0x61 && b[2] === 0x73 && b[3] === 0x6d) return 'wasm';
  const sniff = b.length ? sniffManifestComment(b) : null;
  if (sniff) return sniff.lang === 'py' ? 'py' : 'js';
  switch (extensionOf(name)) {
    case 'zip': return 'zip';
    case 'wasm': return 'wasm';
    case 'py': return 'py';
    case 'js': case 'mjs': case 'cjs': return 'js';
    default: return 'js';
  }
}

function bad(msg) { throw new Error('Bad module manifest (' + msg + ')'); }

// validateManifest(obj) -> normalized manifest, or throws.
// Unknown fields are preserved (spread last is avoided on purpose: known
// fields are normalized first, then extras copied over, never overriding).
export function validateManifest(obj) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) bad('not an object');
  const id = obj.id;
  if (typeof id !== 'string' || !ID_RE.test(id)) bad('id must match ^[a-z0-9][a-z0-9-]*$');
  const name = typeof obj.name === 'string' && obj.name ? obj.name : id;
  const version = obj.version == null ? '1' : String(obj.version);

  let core = obj.core == null ? DEFAULT_CORE : String(obj.core);
  if (!CORE_RE.test(core)) bad('bad core version: ' + core);
  // This build ships core@1. Accept only that, with a clear message.
  if (core !== DEFAULT_CORE) bad(`needs ${core}, this build is ${DEFAULT_CORE}`);

  let type = obj.type == null ? null : String(obj.type).toLowerCase();
  if (type === 'javascript') type = 'js';
  if (type === 'python') type = 'py';
  if (type !== null && !MODULE_TYPES.includes(type)) bad('unknown type: ' + type);

  // Infer the type from the entry extension when the manifest omits it.
  const rawEntry = typeof obj.entry === 'string' && obj.entry ? obj.entry : null;
  if (!type) {
    const ext = extensionOf(rawEntry || '');
    type = ext === 'wasm' ? 'wasm' : ext === 'py' ? 'py' : ext === 'zip' ? 'zip' : 'js';
  }
  const entry = rawEntry ? rawEntry.replace(/^\.\//, '') : DEFAULT_ENTRY[type];

  let assets = null;
  if (obj.assets != null) {
    if (!Array.isArray(obj.assets) || obj.assets.some((a) => typeof a !== 'string')) bad('assets must be an array of filenames');
    assets = obj.assets.map((a) => a.replace(/^\.\//, ''));
  }

  const out = {
    id,
    name,
    version,
    core,
    type,
    entry,
    description: typeof obj.description === 'string' ? obj.description : '',
  };
  if (typeof obj.main === 'string' && obj.main) out.main = obj.main.replace(/^\.\//, '');
  if (assets) out.assets = assets;
  if (obj.capabilities !== undefined) out.capabilities = obj.capabilities;
  // Preserve unknown fields without letting them clobber normalized ones.
  for (const k of Object.keys(obj)) {
    if (!(k in out) && k !== 'main' && k !== 'assets' && k !== 'capabilities') out[k] = obj[k];
  }
  return out;
}

// parseManifestFromBytes(bytes) -> normalized manifest.
// Handles the js (`//mcjs-module {...}`) and py (`# mcjs-module {...}`)
// first-line forms. Zip and wasm packs carry manifest.json inside the zip
// (see zip.js); a bare binary here has no readable manifest, so it throws.
export function parseManifestFromBytes(bytes) {
  const b = bytes || new Uint8Array(0);
  const sniff = b.length ? sniffManifestComment(b) : null;
  if (!sniff) {
    const kind = detectPack(b, '');
    if (kind === 'zip') throw new Error('Bad module manifest (zip pack: read manifest.json from inside the zip)');
    if (kind === 'wasm') throw new Error('Bad module manifest (bare wasm has no manifest: ship it in a zip pack with manifest.json)');
    throw new Error('Not a MinecraftJS module (no //mcjs-module manifest)');
  }
  let j;
  try { j = JSON.parse(sniff.json); } catch { throw new Error('Bad module manifest (invalid JSON)'); }
  if (j.type == null) j.type = sniff.lang;
  return validateManifest(j);
}

// manifestToLine(manifest, lang) -> the first-line comment for a file.
// lang 'py'/'python' uses '#', anything else uses '//'.
export function manifestToLine(manifest, lang) {
  const m = validateManifest(manifest);
  const { id, name, version, core, type, entry, description } = m;
  const json = JSON.stringify({ id, name, version, core, type, entry, description });
  return (lang === 'py' || lang === 'python' ? '# mcjs-module ' : '//mcjs-module ') + json;
}
