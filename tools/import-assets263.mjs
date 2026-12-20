#!/usr/bin/env node
// import-assets263.mjs — copy the native Minecraft 26.3 client assets into
// app/assets/ from the friend repository's extracted client/assets tree
// (extracted from the official 26.3 client jar, sha1 e877b6a07acd633fb3bb475002175cec036e7b87).
//
//   node tools/import-assets263.mjs [--from=.friend-repo/client/assets] [--out=app/assets]
//
// Layout written:
//   app/assets/pack.mcmeta, pack.png, asset-manifest.json
//   app/assets/minecraft/{textures,models,blockstates,items,recipes,font,particles,atlases,equipment,texts,sounds}
//   app/assets/minecraft/lang/<code>.json.gz   (all 146 language files, gzip -9; raw ~94 MB -> ~18.7 MB)
//   app/assets/minecraft/sounds.json           (raw, 0.6 MB, lazy-loaded on SoundManager reload)
//   app/assets/minecraft/structure/**/*.nbt    (1,511 native 26.3 structure templates)
//   app/assets/minecraft/worldgen/{template_pool,processor_list,structure,structure_set}/**/*.json
//   app/assets/minecraft/tags/block/**/*.json  (300 block tags; jar data has no tags, fixtures do)
//   app/assets/minecraft/structure-templates.bin (runtime pack built afterwards)
//   app/assets/bundles/{models,entity-models,texture-index,gui-sprites,item-definitions,recipes,textures.bin}
//   app/assets/touch/*.png                     (11 icons, synced to 26.3 gui/touch)
//
// Sounds stay loose .ogg files so the sound manager can lazy-load individual
// sounds; all languages are gzip-compressed and decoded on demand by
// FolderSource (asset-source.js). No jar is copied.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const arg = (name, fallback) => {
  const hit = process.argv.slice(2).find((a) => a.startsWith(`--${name}=`));
  return hit ? path.resolve(ROOT, hit.slice(name.length + 3)) : fallback;
};
const SRC = arg('from', path.join(ROOT, '.friend-repo/client/assets'));
const OUT = arg('out', path.join(ROOT, 'app/assets'));
const JAR_DATA = arg('jar-data', path.join(ROOT, 'external/vanilla263/jar/data/minecraft'));
const TAG_FALLBACK = path.join(ROOT, 'tests/fixtures/263-data/data/minecraft/tags/block');
const MC_SRC = path.join(SRC, 'minecraft');
const MC_OUT = path.join(OUT, 'minecraft');

if (!fs.existsSync(path.join(MC_SRC, 'textures')) || !fs.existsSync(path.join(MC_SRC, 'lang'))) {
  console.error('Missing source assets at ' + SRC + ' (expected minecraft/textures, minecraft/lang)');
  process.exit(1);
}

function walk(dir, base = dir, out = []) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) walk(p, base, out);
    else if (ent.isFile()) out.push(path.relative(base, p).replace(/\\/g, '/'));
  }
  return out;
}
function countFiles(dir) {
  if (!fs.existsSync(dir)) return { files: 0, bytes: 0 };
  let files = 0, bytes = 0;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) { const s = countFiles(p); files += s.files; bytes += s.bytes; }
    else if (ent.isFile()) { files++; bytes += fs.statSync(p).size; }
  }
  return { files, bytes };
}
function sha256(buf) { return crypto.createHash('sha256').update(buf).digest('hex'); }

fs.mkdirSync(OUT, { recursive: true });
fs.mkdirSync(MC_OUT, { recursive: true });

// Copy the full native directories. sounds and lang are handled separately.
const PLAIN_DIRS = ['textures', 'models', 'blockstates', 'items', 'recipes', 'font', 'particles', 'atlases', 'equipment', 'texts'];
const counts = {};
for (const dir of PLAIN_DIRS) {
  const from = path.join(MC_SRC, dir);
  const to = path.join(MC_OUT, dir);
  if (!fs.existsSync(from)) continue;
  fs.rmSync(to, { recursive: true, force: true });
  fs.cpSync(from, to, { recursive: true });
  counts[dir] = countFiles(to);
  console.log(`copied ${dir}: ${counts[dir].files} files, ${(counts[dir].bytes / 1048576).toFixed(2)} MB`);
}

// The official jar ships 2 blockstate files for entity items (item_frame and
// glow_item_frame) that have no block in the 26.3 block registry. Drop any
// blockstate without a registered block so the shipped set matches the 1,286
// real 26.3 blocks (item 7).
{
  const blocksFile = path.join(ROOT, 'app/data/mc263-blocks.json');
  const bsDir = path.join(MC_OUT, 'blockstates');
  if (fs.existsSync(blocksFile) && fs.existsSync(bsDir)) {
    const names = new Set(JSON.parse(fs.readFileSync(blocksFile, 'utf8')).blocks.map((b) => b.name));
    let dropped = 0;
    for (const f of fs.readdirSync(bsDir)) {
      if (!f.endsWith('.json')) continue;
      if (!names.has(f.slice(0, -5))) {
        fs.unlinkSync(path.join(bsDir, f));
        dropped++;
        console.log('dropped stale blockstate ' + f + ' (not in the 26.3 block registry)');
      }
    }
    counts.blockstates = countFiles(bsDir);
    if (dropped) console.log(`blockstates after stale cleanup: ${counts.blockstates.files} files`);
  }
}

// Native structure templates, template pools, processor lists and structure
// definitions come from the jar data tree (not from the assets tree).
const structureData = {};
if (fs.existsSync(JAR_DATA)) {
  const copyTree = (from, to) => {
    if (!fs.existsSync(from)) return false;
    fs.rmSync(to, { recursive: true, force: true });
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.cpSync(from, to, { recursive: true });
    return true;
  };
  const jarDirs = ['structure', 'worldgen/template_pool', 'worldgen/processor_list', 'worldgen/structure', 'worldgen/structure_set'];
  for (const rel of jarDirs) {
    const from = path.join(JAR_DATA, rel);
    const to = path.join(MC_OUT, rel);
    if (!copyTree(from, to)) continue;
    structureData[rel] = countFiles(to);
    console.log(`copied ${rel}: ${structureData[rel].files} files, ${(structureData[rel].bytes / 1048576).toFixed(2)} MB`);
  }
  const jarTags = path.join(JAR_DATA, 'tags/block');
  const tagSrc = fs.existsSync(jarTags) ? jarTags : TAG_FALLBACK;
  if (copyTree(tagSrc, path.join(MC_OUT, 'tags/block'))) {
    structureData['tags/block'] = countFiles(path.join(MC_OUT, 'tags/block'));
    console.log(`copied tags/block: ${structureData['tags/block'].files} files, ${(structureData['tags/block'].bytes / 1048576).toFixed(2)} MB`);
  }
} else {
  console.warn('jar data tree not found at ' + JAR_DATA + '; structure templates not refreshed');
}

// Rebuild the single runtime structure pack after copying the raw files.
if (fs.existsSync(path.join(ROOT, 'tools/build-structure-templates263.mjs')) && structureData.structure) {
  const { spawnSync } = await import('node:child_process');
  const r = spawnSync(process.execPath, [path.join(ROOT, 'tools/build-structure-templates263.mjs')], { stdio: 'inherit' });
  if (r.status !== 0) throw new Error('build-structure-templates263.mjs failed');
}

// Sounds: loose .ogg files, lazy-loaded per sound event.
{
  const from = path.join(MC_SRC, 'sounds');
  const to = path.join(MC_OUT, 'sounds');
  fs.rmSync(to, { recursive: true, force: true });
  fs.cpSync(from, to, { recursive: true });
  counts.sounds = countFiles(to);
  console.log(`copied sounds: ${counts.sounds.files} files, ${(counts.sounds.bytes / 1048576).toFixed(2)} MB (lazy .ogg)`);
}

// sounds.json stays raw (small; fetched on SoundManager.reload).
{
  const from = path.join(MC_SRC, 'sounds.json');
  fs.copyFileSync(from, path.join(MC_OUT, 'sounds.json'));
  counts.soundsJson = { files: 1, bytes: fs.statSync(path.join(MC_OUT, 'sounds.json')).size };
}

// Language files: all 146 gzip -9 as <code>.json.gz.
const lang = { sourceFiles: 0, rawBytes: 0, gzBytes: 0, outFiles: 0 };
{
  const from = path.join(MC_SRC, 'lang');
  const to = path.join(MC_OUT, 'lang');
  fs.rmSync(to, { recursive: true, force: true });
  fs.mkdirSync(to, { recursive: true });
  const files = fs.readdirSync(from).filter((n) => n.endsWith('.json')).sort();
  for (const name of files) {
    const raw = fs.readFileSync(path.join(from, name));
    const gz = zlib.gzipSync(raw, { level: 9 });
    fs.writeFileSync(path.join(to, name + '.gz'), gz);
    lang.sourceFiles++;
    lang.rawBytes += raw.length;
    lang.gzBytes += gz.length;
    lang.outFiles++;
  }
  counts.lang = countFiles(to);
  console.log(`packed lang: ${lang.outFiles} .json.gz files, ${(lang.rawBytes / 1048576).toFixed(2)} MB raw -> ${(lang.gzBytes / 1048576).toFixed(2)} MB gzip`);
}

// Root pack files and bundles.
for (const f of ['pack.mcmeta', 'pack.png']) {
  fs.copyFileSync(path.join(SRC, f), path.join(OUT, f));
}
{
  const from = path.join(SRC, 'bundles');
  const to = path.join(OUT, 'bundles');
  fs.rmSync(to, { recursive: true, force: true });
  fs.mkdirSync(to, { recursive: true });
  for (const name of fs.readdirSync(from).sort()) {
    if (name === 'entity-models-source.json') continue;
    fs.copyFileSync(path.join(from, name), path.join(to, name));
  }
  counts.bundles = countFiles(to);
  console.log(`copied bundles: ${counts.bundles.files} files, ${(counts.bundles.bytes / 1048576).toFixed(2)} MB`);
}

// Touch icons: exactly the 11 PNGs, synced to 26.3 textures/gui/touch.
const touch = { files: 0, updated: [] };
{
  const friendTouch = path.join(MC_SRC, 'textures/gui/touch');
  const outTouch = path.join(OUT, 'touch');
  fs.mkdirSync(outTouch, { recursive: true });
  const existing = fs.readdirSync(outTouch).filter((n) => n.endsWith('.png')).sort();
  for (const name of existing) {
    const srcPath = path.join(friendTouch, name);
    if (!fs.existsSync(srcPath)) throw new Error('Friend touch icon missing: ' + name);
    const srcBytes = fs.readFileSync(srcPath);
    const oldBytes = fs.readFileSync(path.join(outTouch, name));
    if (!srcBytes.equals(oldBytes)) {
      fs.writeFileSync(path.join(outTouch, name), srcBytes);
      touch.updated.push(name);
    }
  }
  const pngs = fs.readdirSync(outTouch).filter((n) => n.endsWith('.png'));
  touch.files = pngs.length;
  if (pngs.length !== 11) throw new Error('Expected 11 touch PNGs in ' + outTouch + ', got ' + pngs.length);
  console.log(`touch icons: ${touch.files} PNGs` + (touch.updated.length ? `, updated ${touch.updated.join(', ')}` : ', already current'));
}

// Verify bundles against the copied native files.
const bundleModels = JSON.parse(fs.readFileSync(path.join(OUT, 'bundles/models.json'), 'utf8'));
const bundleIndex = JSON.parse(fs.readFileSync(path.join(OUT, 'bundles/texture-index.json'), 'utf8'));
const manifestIn = JSON.parse(fs.readFileSync(path.join(SRC, 'asset-manifest.json'), 'utf8'));
const bsFiles = countFiles(path.join(MC_OUT, 'blockstates')).files;
const modelFiles = countFiles(path.join(MC_OUT, 'models')).files;
const texFiles = countFiles(path.join(MC_OUT, 'textures')).files;
if (Object.keys(bundleModels.blockstates).length !== bsFiles) throw new Error('bundles/models.json blockstates count mismatch');
if (Object.keys(bundleModels.models).length !== modelFiles) throw new Error('bundles/models.json models count mismatch');

// textures.bin entries must match the block/ and item/ PNGs copied.
const tb = fs.readFileSync(path.join(OUT, 'bundles/textures.bin'));
const hlen = tb.readUInt32LE(0);
const header = JSON.parse(tb.subarray(4, 4 + hlen).toString('utf8'));
const texBase = 4 + hlen;
const bundleTexNames = new Set(header.files.map((e) => e[0]));
const diskBlockItem = walk(path.join(MC_OUT, 'textures'))
  .filter((n) => /^(block|item)\//.test(n) && n.endsWith('.png'))
  .map((n) => n.slice(0, -4));
if (bundleTexNames.size !== diskBlockItem.length) {
  throw new Error(`textures.bin has ${bundleTexNames.size} entries, disk block/item PNGs = ${diskBlockItem.length}`);
}
for (const name of diskBlockItem) {
  if (!bundleTexNames.has(name)) throw new Error('textures.bin missing ' + name);
  const p = path.join(MC_OUT, 'textures', name + '.png');
  const e = header.files.find((x) => x[0] === name);
  if (fs.statSync(p).size !== e[2]) throw new Error('textures.bin size mismatch for ' + name);
}
let mcmetaCount = 0;
for (const n of walk(path.join(MC_OUT, 'textures'))) if (/^(block|item)\//.test(n) && n.endsWith('.png.mcmeta')) mcmetaCount++;
if (mcmetaCount !== (header.mcmeta ? Object.keys(header.mcmeta).length : 0)) {
  throw new Error(`mcmeta count mismatch: disk ${mcmetaCount}, bundle ${Object.keys(header.mcmeta || {}).length}`);
}
const indexNames = new Set(bundleIndex.map((e) => e[0]));
for (const [n] of bundleIndex) if (!fs.existsSync(path.join(MC_OUT, 'textures', n))) throw new Error('texture-index.json missing file ' + n);
if (indexNames.size !== bundleIndex.length) throw new Error('texture-index.json has duplicate names');
console.log(`verified bundles: ${bsFiles} blockstates, ${modelFiles} models, ${bundleTexNames.size} textures.bin entries, index ${bundleIndex.length} of ${texFiles} PNGs`);

// Source hashes for the manifest (stable evidence of what was imported).
const shaOf = (p) => sha256(fs.readFileSync(p));
const manifest = {
  ...manifestIn,
  layoutVersion: 4,
  minecraftVersion: '26.3',
  generatedBy: 'tools/import-assets263.mjs',
  source: 'native 26.3 client assets (official 26.3 client.jar extraction)',
  counts: {
    textures: counts.textures.files,
    models: counts.models.files,
    blockstates: counts.blockstates.files,
    items: counts.items.files,
    recipes: counts.recipes.files,
    font: counts.font.files,
    particles: counts.particles.files,
    atlases: counts.atlases.files,
    equipment: counts.equipment ? counts.equipment.files : 0,
    sounds: counts.sounds.files,
    soundBytes: counts.sounds.bytes,
    structureTemplates: structureData.structure ? structureData.structure.files : 0,
    templatePools: structureData['worldgen/template_pool'] ? structureData['worldgen/template_pool'].files : 0,
    processorLists: structureData['worldgen/processor_list'] ? structureData['worldgen/processor_list'].files : 0,
    structureDefs: structureData['worldgen/structure'] ? structureData['worldgen/structure'].files : 0,
    structureSets: structureData['worldgen/structure_set'] ? structureData['worldgen/structure_set'].files : 0,
    blockTags: structureData['tags/block'] ? structureData['tags/block'].files : 0,
    langFiles: lang.outFiles,
    langRawBytes: lang.rawBytes,
    langGzipBytes: lang.gzBytes,
    touchIcons: touch.files,
  },
  compressed: { lang: 'gzip', sounds: 'none (lazy loose .ogg)', soundsJson: 'none (lazy fetch)' },
  hashes: {
    'pack.mcmeta': shaOf(path.join(OUT, 'pack.mcmeta')),
    'bundles/models.json': shaOf(path.join(OUT, 'bundles/models.json')),
    'bundles/textures.bin': shaOf(path.join(OUT, 'bundles/textures.bin')),
    'bundles/entity-models.json': shaOf(path.join(OUT, 'bundles/entity-models.json')),
    'minecraft/sounds.json': shaOf(path.join(MC_OUT, 'sounds.json')),
    'minecraft/lang/en_us.json.gz': shaOf(path.join(MC_OUT, 'lang/en_us.json.gz')),
    ...(fs.existsSync(path.join(MC_OUT, 'structure-templates.bin'))
      ? { 'minecraft/structure-templates.bin': shaOf(path.join(MC_OUT, 'structure-templates.bin')) } : {}),
  },
};
fs.writeFileSync(path.join(OUT, 'asset-manifest.json'), JSON.stringify(manifest, null, 2) + '\n');

const total = countFiles(OUT);
console.log(`wrote ${OUT}: ${total.files} files, ${(total.bytes / 1048576).toFixed(2)} MB`);
console.log(JSON.stringify(manifest.counts));
