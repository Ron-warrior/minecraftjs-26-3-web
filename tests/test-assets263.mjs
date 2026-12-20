// Native 26.3 bundled-asset checks (no browser; reads app/assets directly).
// Run: node tests/test-assets263.mjs
//
// Verifies the imported 26.3 client assets: counts, gzip language files,
// bundles, sounds, touch icons, and the FolderSource/createLocalAssetSource
// loading path used by mc-boot.js (including single-file dist copies).
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { FolderSource, createLocalAssetSource } from '../app/js/asset-source.js';
import { decodeUtf8 } from '../app/js/util/utf8.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ASSETS = path.join(ROOT, 'app/assets');
const MC = path.join(ASSETS, 'minecraft');
let passed = 0, failed = 0;
const failures = [];
const check = (name, cond, detail = '') => {
  if (cond) { passed++; return; }
  failed++;
  failures.push(name + (detail ? ': ' + detail : ''));
};
const countFiles = (dir) => {
  let n = 0;
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (e.isDirectory()) walk(path.join(d, e.name));
      else if (e.isFile()) n++;
    }
  };
  walk(dir);
  return n;
};
const walk = (dir, base = dir, out = []) => {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, base, out);
    else if (e.isFile()) out.push(path.relative(base, p).replace(/\\/g, '/'));
  }
  return out;
};

// 1. Manifest + pack metadata.
const manifest = JSON.parse(fs.readFileSync(path.join(ASSETS, 'asset-manifest.json'), 'utf8'));
const pack = JSON.parse(fs.readFileSync(path.join(ASSETS, 'pack.mcmeta'), 'utf8'));
check('manifest is native 26.3 layout 4', manifest.minecraftVersion === '26.3' && manifest.layoutVersion === 4);
check('pack.mcmeta is 26.3 pack_format 97', pack.pack && pack.pack.pack_format === 97, JSON.stringify(pack.pack));
check('pack.png present', fs.statSync(path.join(ASSETS, 'pack.png')).size > 1000);
check('client jar sha1 recorded', manifest.clientJarSha1 === 'e877b6a07acd633fb3bb475002175cec036e7b87');
check('manifest records 1286 blockstates', manifest.counts && manifest.counts.blockstates === 1286, manifest.counts && String(manifest.counts.blockstates));

// 2. Required native directories and counts.
const expectCounts = {
  textures: 4195, models: 4192, blockstates: 1286, items: 1658, recipes: 2042,
  font: 11, particles: 115, atlases: 12, sounds: 4961,
};
for (const [dir, want] of Object.entries(expectCounts)) {
  const got = countFiles(path.join(MC, dir));
  check(`${dir}: ${want} files`, got === want, `got ${got}`);
}
check('lang has 146 .json.gz files', countFiles(path.join(MC, 'lang')) === 146);
check('lang has no raw .json files', fs.readdirSync(path.join(MC, 'lang')).every((n) => n.endsWith('.json.gz')));
check('sounds.json present', fs.statSync(path.join(MC, 'sounds.json')).size > 500000);
check('pack.mcmeta lists 145 languages', Object.keys(pack.language || {}).length === 145);
check('pack.mcmeta uses lowercase language keys', Object.keys(pack.language || {}).includes('en_us') && !Object.keys(pack.language || {}).includes('en_US'));

// Every language file is valid gzip holding a JSON object; en_us has real keys.
let langMaxRaw = 0, langGzTotal = 0, langRawTotal = 0, badLang = 0;
const enUsGz = fs.readFileSync(path.join(MC, 'lang/en_us.json.gz'));
check('en_us.json.gz is gzip', enUsGz[0] === 0x1f && enUsGz[1] === 0x8b);
const enUs = JSON.parse(zlib.gunzipSync(enUsGz).toString('utf8'));
check('en_us has translations', typeof enUs['block.minecraft.stone'] === 'string' && Object.keys(enUs).length > 5000,
  `${Object.keys(enUs).length} keys`);
for (const name of fs.readdirSync(path.join(MC, 'lang'))) {
  const gz = fs.readFileSync(path.join(MC, 'lang', name));
  langGzTotal += gz.length;
  try {
    const raw = zlib.gunzipSync(gz);
    langRawTotal += raw.length;
    if (raw.length > langMaxRaw) langMaxRaw = raw.length;
    const obj = JSON.parse(raw.toString('utf8'));
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) badLang++;
  } catch { badLang++; }
}
check('all 146 lang files gunzip to JSON objects', badLang === 0, `${badLang} bad`);
check('lang gzip total is sensible', langGzTotal < 20 * 1024 * 1024 && langRawTotal > 80 * 1024 * 1024,
  `${langGzTotal} gz / ${langRawTotal} raw`);

// 3. Bundles match native files.
const bundleModels = JSON.parse(fs.readFileSync(path.join(ASSETS, 'bundles/models.json'), 'utf8'));
check('bundles/models.json blockstates key count', Object.keys(bundleModels.blockstates).length === 1286, String(Object.keys(bundleModels.blockstates).length));
check('bundles/models.json hash matches manifest',
  crypto.createHash('sha256').update(fs.readFileSync(path.join(ASSETS, 'bundles/models.json'))).digest('hex') === manifest.hashes['bundles/models.json'],
  manifest.hashes['bundles/models.json']);
check('bundles/models.json models key count', Object.keys(bundleModels.models).length === 4192);
const entityModels = JSON.parse(fs.readFileSync(path.join(ASSETS, 'bundles/entity-models.json'), 'utf8'));
check('bundles/entity-models.json non-empty', Object.keys(entityModels).length > 50, `${Object.keys(entityModels).length} keys`);
const texIndex = JSON.parse(fs.readFileSync(path.join(ASSETS, 'bundles/texture-index.json'), 'utf8'));
check('bundles/texture-index.json has 3975 entries', texIndex.length === 3975, String(texIndex.length));
check('texture-index entries all exist on disk', texIndex.every(([n]) => fs.existsSync(path.join(MC, 'textures', n))));
const tb = fs.readFileSync(path.join(ASSETS, 'bundles/textures.bin'));
const hlen = tb.readUInt32LE(0);
const header = JSON.parse(tb.subarray(4, 4 + hlen).toString('utf8'));
check('textures.bin has 2131 block/item textures', header.files.length === 2131, String(header.files.length));
check('textures.bin names match 26.3 block/ and item/ paths', header.files.every(([n]) => /^(block|item)\//.test(n)));
let tbBad = 0;
for (const [name, off, len] of header.files) {
  const p = path.join(MC, 'textures', name + '.png');
  if (!fs.existsSync(p) || fs.statSync(p).size !== len) tbBad++;
  if (tb[4 + hlen + off] !== 0x89 || tb[4 + hlen + off + 1] !== 0x50) tbBad++;
}
check('textures.bin entries match PNG files', tbBad === 0, `${tbBad} mismatches`);
check('bundles items/recipes present', fs.existsSync(path.join(ASSETS, 'bundles/item-definitions.json')) && fs.existsSync(path.join(ASSETS, 'bundles/recipes.json')));

// 4. Native items/recipes/font/particles/atlases content checks.
const itemDefs = JSON.parse(fs.readFileSync(path.join(MC, 'items/stone.json'), 'utf8'));
check('items/stone.json is 26.3 item definition', !!(itemDefs.model || itemDefs.item_model || itemDefs.components),
  Object.keys(itemDefs).join(','));
const recipeFiles = walk(path.join(MC, 'recipes')).filter((n) => n.endsWith('.json'));
let recipeBad = 0;
for (const n of recipeFiles) { try { JSON.parse(fs.readFileSync(path.join(MC, 'recipes', n), 'utf8')); } catch { recipeBad++; } }
check('all 2042 recipe JSON files parse', recipeFiles.length === 2042 && recipeBad === 0, `${recipeFiles.length} files, ${recipeBad} bad`);
const fontFiles = walk(path.join(MC, 'font'));
check('font folder has provider files', fontFiles.length === 11 && fontFiles.some((n) => n.endsWith('.json')));
check('legacy font atlas path textures/font/ascii.png exists', fs.existsSync(path.join(MC, 'textures/font/ascii.png')));
const particles = walk(path.join(MC, 'particles')).filter((n) => n.endsWith('.json'));
let particleBad = 0;
for (const n of particles) { try { JSON.parse(fs.readFileSync(path.join(MC, 'particles', n), 'utf8')); } catch { particleBad++; } }
check('particles has 115 JSON files that parse', particles.length === 115 && particleBad === 0, `${particles.length}/${particleBad}`);
check('textures/particle has sprite PNGs', walk(path.join(MC, 'textures/particle')).filter((n) => n.endsWith('.png')).length > 100);
check('atlases directory has JSON files', walk(path.join(MC, 'atlases')).filter((n) => n.endsWith('.json')).length > 0);

// 5. Sounds: sounds.json + loose lazy .ogg files.
const soundsJson = JSON.parse(fs.readFileSync(path.join(MC, 'sounds.json'), 'utf8'));
check('sounds.json has event definitions', Object.keys(soundsJson).length > 1000, String(Object.keys(soundsJson).length));
check('sounds.json is lazy-sized (not inlined)', fs.statSync(path.join(MC, 'sounds.json')).size < 1024 * 1024);
const oggFiles = walk(path.join(MC, 'sounds')).filter((n) => n.endsWith('.ogg'));
check('sounds has 4961 loose .ogg files', oggFiles.length === 4961, String(oggFiles.length));
check('sound bytes are OggS', (() => {
  const b = fs.readFileSync(path.join(MC, 'sounds', oggFiles[0]));
  return b.length > 100 && b.toString('ascii', 0, 4) === 'OggS';
})());

// 6. Touch icons match native gui/touch and stay at exactly 11 PNGs.
const touchDir = path.join(ASSETS, 'touch');
const touchPngs = fs.readdirSync(touchDir).filter((n) => n.endsWith('.png')).sort();
check('touch has exactly 11 PNGs', touchPngs.length === 11, String(touchPngs.length));
let touchDiff = 0;
for (const name of touchPngs) {
  const src = path.join(MC, 'textures/gui/touch', name);
  if (!fs.existsSync(src) || !fs.readFileSync(src).equals(fs.readFileSync(path.join(touchDir, name)))) touchDiff++;
}
check('all touch icons match 26.3 gui/touch', touchDiff === 0, `${touchDiff} differ`);

// 7. FolderSource + createLocalAssetSource loading path, including gzip and
// fetch accounting (a language is fetched only when requested).
{
  const calls = [];
  const io = {
    async fetchBytes(p) {
      calls.push(p);
      try { return new Uint8Array(fs.readFileSync(path.join(ROOT, 'app', p))); } catch { return null; }
    },
    async fetchJson(p) {
      calls.push(p);
      const b = fs.readFileSync(path.join(ROOT, 'app', p));
      return JSON.parse(decodeUtf8(new Uint8Array(b)));
    },
  };
  const src = new FolderSource('assets/', io);
  const meta = await src.bytes('pack.mcmeta');
  check('FolderSource reads pack.mcmeta', !!meta && JSON.parse(decodeUtf8(meta)).pack.pack_format === 97);
  calls.length = 0;
  const langBytes = await src.bytes('minecraft/lang/en_us.json');
  const langObj = JSON.parse(decodeUtf8(langBytes));
  check('FolderSource decompresses lang/*.json.gz', langObj['block.minecraft.stone'] === 'Stone');
  check('FolderSource fetched only en_us.json.gz for English', calls.length === 1 && calls[0] === 'assets/minecraft/lang/en_us.json.gz', calls.join(','));
  // A different language stays lazy until asked.
  calls.length = 0;
  const de = JSON.parse(decodeUtf8(await src.bytes('minecraft/lang/de_de.json')));
  check('German language loads on demand', Object.keys(de).length > 1000 && calls[0] === 'assets/minecraft/lang/de_de.json.gz');
  const sndDefs = JSON.parse(decodeUtf8(await src.bytes('minecraft/sounds.json')));
  check('FolderSource loads sounds.json', Object.keys(sndDefs).length > 1000);
  const ogg = await src.bytes('minecraft/sounds/' + oggFiles[0]);
  check('FolderSource reads one .ogg lazily', !!ogg && String.fromCharCode(...ogg.subarray(0, 4)) === 'OggS');
  const itemJson = JSON.parse(decodeUtf8(await src.bytes('minecraft/items/stone.json')));
  check('FolderSource reads items/stone.json', !!itemJson && typeof itemJson === 'object');
  const recipeJson = JSON.parse(decodeUtf8(await src.bytes('minecraft/recipes/stone.json')));
  check('FolderSource reads recipes/*.json', aliasRe(recipeJson));
  const fontProvider = JSON.parse(decodeUtf8(await src.bytes('minecraft/font/default.json')));
  check('FolderSource reads font providers', !!fontProvider);
  const particleJson = JSON.parse(decodeUtf8(await src.bytes('minecraft/particles/flame.json')));
  check('FolderSource reads particles JSON', !!particleJson);
  const idx = await src.textureIndex();
  check('FolderSource textureIndex bundle', idx.length === 3975);
  const models = await src.models();
  check('FolderSource models bundle', Object.keys(models.blockstates).length === 1286 && Object.keys(models.models).length === 4192);
  const em = await src.entityModels();
  check('FolderSource entityModels bundle', !!em && Object.keys(em).length > 50);
  const bt = await src.blockTextures();
  check('FolderSource blockTextures bundle', bt.files.size === 2131 && Object.keys(bt.mcmeta).length === 105);
  const itemDefsBundle = await src.itemDefinitions();
  const recipesBundle = await src.recipes();
  check('FolderSource item/recipe bundles', !!itemDefsBundle && !!recipesBundle);
  const data = await src.data('mc263-states');
  check('FolderSource data tables load from root data/', !!(data && data.blocks));
}
function aliasRe(v) { return !!v && typeof v === 'object'; }

// createLocalAssetSource with a mocked fetch relative to the repo root.
{
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (p) => {
    try {
      const b = fs.readFileSync(path.join(ROOT, 'app', String(p)));
      return new Response(b, { status: 200 });
    } catch {
      return new Response('not found', { status: 404 });
    }
  };
  try {
    const src = await createLocalAssetSource('assets/');
    check('createLocalAssetSource accepts bundled 26.3 assets', !!src && src.kind === 'folder');
    const meta = await src.bytes('pack.mcmeta');
    check('createLocalAssetSource returns playable source', !!meta);
    // A bogus manifest version must reject the folder (fallback to CDN).
    const origIO = globalThis.fetch;
    globalThis.fetch = async (p) => {
      if (String(p).endsWith('asset-manifest.json')) {
        return new Response(JSON.stringify({ minecraftVersion: '1.8.9' }), { status: 200 });
      }
      return origIO(p);
    };
    const bad = await createLocalAssetSource('assets/');
    check('createLocalAssetSource rejects mismatched manifest version', bad === null);
    globalThis.fetch = origIO;
  } finally {
    globalThis.fetch = origFetch;
  }
}

// 8. Build wiring: build-share must copy assets next to the page.
{
  const build = fs.readFileSync(path.join(ROOT, 'tools/build-share.mjs'), 'utf8');
  check('build-share copies app/assets to dist/assets', /cp\(join\(ROOT, "app\/assets"\), assetsOut/.test(build));
  check('build-share does not keep dist play.html without assets', /const assetsOut = join\(dirname\(OUT\), "assets"\)/.test(build));
  const boot = fs.readFileSync(path.join(ROOT, 'app/mc-boot.js'), 'utf8');
  check('mc-boot creates local source before Mojang CDN', /createLocalAssetSource\(/.test(boot) && boot.indexOf('createLocalAssetSource') < boot.indexOf('buildSource(root'));
  const assetsJs = fs.readFileSync(path.join(ROOT, 'app/js/assets.js'), 'utf8');
  check('assets.js normalizes lowercase en_us pack key once', /if \(list\.en_us && !list\.en_US\) \{ list\.en_US = list\.en_us; delete list\.en_us; \}/.test(assetsJs));
}
{
  const handlers = fs.readFileSync(path.join(ROOT, 'tools/dev-server.mjs'), 'utf8');
  check('dev-server serves .gz', /"\.gz": "application\/gzip"/.test(handlers));
}

console.log(`assets263: ${passed} passed, ${failed} failed`);
if (failed) {
  for (const f of failures.slice(0, 30)) console.log('  FAIL ' + f);
  process.exit(1);
}
