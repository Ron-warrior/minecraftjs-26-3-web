// Module-bundle shared export boundary + item 9 module import checks.
//
// The singleplayer and multiplayer bundles reach the core only through
// app/js/modules/shared.js (externalised as __mc_shared__ and re-exported by
// publish.js / runtime.js). Every name those bundles import from shared.js
// must exist in all three places, or loading the module fails at runtime with
// a missing export. This test also walks the real module entry graphs and
// checks that no module-bundle source pulls a core file in directly, and that
// the new 26.3 data/AI modules use only resolvable local imports.
//
// Run: node tests/test-module-exports263.mjs
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const rel = (p) => path.relative(ROOT, p).replace(/\\/g, '/');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

let passed = 0, failed = 0;
const failures = [];
function ok(name, cond, detail = '') {
  if (cond) { passed++; return; }
  failed++;
  failures.push(name + (detail ? ': ' + detail : ''));
  console.error('FAIL ' + name + (detail ? ': ' + detail : ''));
}

// ---- import / export text parsers ------------------------------------------
const IMPORT_RE = /^\s*import\s+([\s\S]*?)\s+from\s+['"]([^'"]+)['"]/gm;

function parseImports(src) {
  const out = [];
  IMPORT_RE.lastIndex = 0;
  let m;
  while ((m = IMPORT_RE.exec(src))) {
    const clause = m[1].trim();
    const spec = m[2];
    const names = [];
    let ns = null, def = null;
    const braces = clause.match(/\{([\s\S]*?)\}/);
    if (braces) {
      for (const part of braces[1].split(',')) {
        const t = part.trim();
        if (!t) continue;
        const mm = t.match(/^([A-Za-z_$][\w$]*)(?:\s+as\s+([A-Za-z_$][\w$]*))?$/);
        if (mm) names.push({ imported: mm[1], local: mm[2] || mm[1] });
      }
    }
    const nsMatch = clause.match(/\*\s+as\s+([A-Za-z_$][\w$]*)/);
    if (nsMatch) ns = nsMatch[1];
    const head = clause.replace(/\{[\s\S]*?\}/, '').replace(/\*\s+as\s+[A-Za-z_$][\w$]*/, '').replace(/,/g, '').trim();
    if (head && /^[A-Za-z_$][\w$]*$/.test(head)) def = head;
    out.push({ spec, names, ns, def });
  }
  return out;
}

function parseExportNames(src) {
  const out = new Set();
  for (const m of src.matchAll(/^\s*export\s+(?:async\s+)?(?:const|let|var|function|class)\s+([A-Za-z_$][\w$]*)/gm)) out.add(m[1]);
  for (const m of src.matchAll(/^\s*export\s*\{([\s\S]*?)\}(?:\s*from\s*['"][^'"]+['"])?/gm)) {
    for (const part of m[1].split(',')) {
      const t = part.trim();
      if (!t) continue;
      const mm = t.match(/^([A-Za-z_$][\w$]*)(?:\s+as\s+([A-Za-z_$][\w$]*))?$/);
      if (mm) out.add(mm[2] || mm[1]);
    }
  }
  return out;
}

// ---- 1. shared.js exports, publish.js keys, runtime.js shim ----------------
const sharedSrc = read('app/js/modules/shared.js');
const sharedExports = parseExportNames(sharedSrc);
ok('shared.js exports a non-trivial set', sharedExports.size > 100, String(sharedExports.size));

const publishSrc = read('app/js/modules/publish.js');
const pubStart = publishSrc.indexOf('window.__mcShared = {');
const pubEnd = publishSrc.indexOf('\n  };', pubStart);
ok('publish.js publishes window.__mcShared', pubStart >= 0 && pubEnd > pubStart);
const pubBlock = publishSrc.slice(pubStart + 'window.__mcShared = {'.length, pubEnd);
const publishKeys = new Set();
for (const token of pubBlock.replace(/\/\/[^\n]*/g, '').split(',')) {
  const t = token.trim();
  if (!t) continue;
  const mm = t.match(/^([A-Za-z_$][\w$]*)(?:\s*:\s*([A-Za-z_$][\w$]*))?$/);
  if (mm) publishKeys.add(mm[1]);
}
ok('publish.js exposes a non-trivial key set', publishKeys.size > 100, String(publishKeys.size));

const runtimeSrc = read('app/js/modules/runtime.js');
const rtStart = runtimeSrc.indexOf('function sharedBlobUrl()');
const rtSrcStart = runtimeSrc.indexOf('const src =', rtStart);
const rtEnd = runtimeSrc.indexOf('URL.createObjectURL', rtSrcStart);
ok('runtime.js has the shared blob shim source', rtStart >= 0 && rtSrcStart > rtStart && rtEnd > rtSrcStart);
const rtBlock = runtimeSrc.slice(rtSrcStart, rtEnd);
const runtimeMap = new Map(); // exported name -> key it reads from window.__mcShared
for (const m of rtBlock.matchAll(/([A-Za-z_$][\w$]*)\s*=\s*S\.([A-Za-z_$][\w$]*)/g)) runtimeMap.set(m[1], m[2]);
for (const m of rtBlock.matchAll(/export\s*\{([\s\S]*?)\}/g)) {
  for (const part of m[1].split(',')) {
    const t = part.trim();
    if (!t) continue;
    const mm = t.match(/^([A-Za-z_$][\w$]*)(?:\s+as\s+([A-Za-z_$][\w$]*))?$/);
    if (mm) runtimeMap.set(mm[2] || mm[1], mm[1]);
  }
}
ok('runtime.js __mc_shared__ shim exports many names', runtimeMap.size > 100, String(runtimeMap.size));

// ---- 2. module entry graphs ------------------------------------------------
const ENTRIES = ['app/js/modules/entry-singleplayer.js', 'app/js/modules/entry-multiplayer.js'];
const ALLOWED = [
  '/js/local/', '/js/net/', '/js/modules/entry-', '/js/lib/', '/mcrs/',
  '/vendor/browser_wasi_shim/', '/app/js/util/base85.js', '/app/js/shared-cache.js',
  '/app/js/platform/player-scope.js',
];
// Modules build-share.mjs redirects to the shared core or keeps as engine deps.
const SHARED_REMAP = [
  '/app/js/world/nbt.js', '/app/js/protocol/nbt.js', '/app/js/world/blocks263.js',
  '/app/js/world/ids263.js',
];
const FORWARD_RE = /\/app\/js\/world\/(?:entities263|items263|live263)\.js$/;
const ENGINE_DEPS = new Set([
  'app/js/world/biomes.js', 'app/js/world/biome-info-noise.js', 'app/js/util/jrandom.js',
  'app/js/protocol/snbt.js', 'app/js/world/entity-metadata263-data.js',
  'app/js/world/entityMetadata263.js', 'app/js/audio/sound-events263-data.js',
  'app/js/audio/sound263.js', 'app/js/audio/entity-sounds263.js',
  'app/js/world/particles263.js', 'app/js/world/particles263-data.js',
  'app/js/world/effects263-data.js', 'app/js/world/entityVariants263.js',
  'app/js/world/entity-variants263-data.js', 'app/js/world/jukeboxSongs263.js',
  'app/js/audio/sound-loops263.js', 'app/js/world/bookshelfSigns263.js',
]);
const SHARED_BOUNDARY = 'app/js/modules/shared.js';

function resolveRel(fromFile, spec) {
  const base = path.resolve(path.dirname(path.join(ROOT, fromFile)), spec);
  for (const cand of [base, base + '.js', base + '.mjs', path.join(base, 'index.js')]) {
    if (fs.existsSync(cand) && fs.statSync(cand).isFile()) return rel(cand);
  }
  return null;
}

const reached = new Set();
const queue = [...ENTRIES];
const sharedImports = new Map(); // imported name -> first importing file
const badModuleImports = [];
const localImportBindings = new Map(); // target -> Map(name -> importer)
while (queue.length) {
  const file = queue.pop();
  if (reached.has(file) || file === SHARED_BOUNDARY) continue;
  reached.add(file);
  const src = read(file);
  for (const imp of parseImports(src)) {
    if (!imp.spec.startsWith('.')) continue;
    const target = resolveRel(file, imp.spec);
    if (!target) {
      badModuleImports.push(`${file} -> missing ${imp.spec}`);
      continue;
    }
    if (target === SHARED_BOUNDARY) {
      for (const n of imp.names) if (!sharedImports.has(n.imported)) sharedImports.set(n.imported, file);
      ok(`${file} does not default-import shared.js`, imp.def === null, String(imp.def));
      ok(`${file} does not namespace-import shared.js`, imp.ns === null, String(imp.ns));
      continue;
    }
    for (const n of imp.names) {
      if (!localImportBindings.has(target)) localImportBindings.set(target, new Map());
      localImportBindings.get(target).set(n.imported, file);
    }
    const u = '/' + target;
    const allowed = ALLOWED.some((a) => u.includes(a));
    const remapped = SHARED_REMAP.some((r) => u.endsWith(r)) || FORWARD_RE.test(u);
    const engine = ENGINE_DEPS.has(target);
    if (!allowed && !remapped && !engine) badModuleImports.push(`${file} -> ${target} (must go through js/modules/shared.js)`);
    if (!remapped && !engine && /\.(js|mjs)$/.test(target)) queue.push(target);
  }
}

ok('module entry graphs were walked', reached.size > 100, String(reached.size));
for (const b of badModuleImports) ok('module bundle import stays inside allowed inputs', false, b);
ok('no module bundle imports an outside core module directly', badModuleImports.length === 0, badModuleImports.slice(0, 5).join(' | '));

// ---- 3. every shared-imported name exists in shared/publish/runtime --------
ok('module bundles import names from shared.js', sharedImports.size > 0, String(sharedImports.size));
for (const [name, file] of [...sharedImports].sort((a, b) => a[0].localeCompare(b[0]))) {
  ok(`shared.js exports ${name} (${file})`, sharedExports.has(name));
  const key = runtimeMap.get(name);
  ok(`runtime.js __mc_shared__ shim exports ${name} (${file})`, key !== undefined, String(key));
  if (key !== undefined) ok(`publish.js exposes ${key} for ${name} (${file})`, publishKeys.has(key), key);
}

// Names already exported by shared.js must not be duplicated or dropped from
// the shim/publish boundary when used by a module bundle.
for (const alias of ['NbtByte', 'NbtShort', 'NbtInt', 'NbtLong', 'NbtFloat', 'NbtDouble', 'NbtList', 'NBT_TAG',
  'writeNbt', 'readNbt', 'plain', 'writeLevelDat', 'writeRegions', 'readRegion',
  'itemToNbt', 'itemFromNbt', 'canonItemNbt', 'scoreboardToNbt', 'scoreboardFromNbt',
  'advancementsToJson', 'advancementsFromJson', 'offlineUuid', 'mapToNbt', 'mapFromNbt',
  'poiToRegion', 'poiFromRegion', 'shulkerBoxEntity', 'shulkerSlotsFromEntity',
  'buildWorldArchive', 'readWorldArchive', 'encodeBase64', 'generatedTexture',
  'blockDefs', 'regBlocks', 'SLAB_PAIRS', 'getBiome263']) {
  ok(`shared boundary keeps ${alias}`, sharedExports.has(alias) && runtimeMap.has(alias) &&
    publishKeys.has(runtimeMap.get(alias) || ''), `${alias} shared=${sharedExports.has(alias)} runtime=${runtimeMap.has(alias)} pub=${publishKeys.has(runtimeMap.get(alias) || '')}`);
}

// ---- 4. item 9 new 26.3 data/AI modules use only local, resolvable imports --
const NEW_MODULES = [
  'app/js/local/vanilla26/mob-stats263.js',
  'app/js/local/vanilla26/mob-spawn-data263.js',
  'app/js/local/vanilla26/ai263.js',
  'app/js/local/vanilla26/ai-passive263.js',
  'app/js/local/vanilla26/ai-nature263.js',
  'app/js/local/vanilla26/ai-hostile263.js',
  'app/js/local/vanilla26/ai-special263.js',
  'app/js/local/vanilla26/entity-rows263.js',
  'app/js/local/mobs.js',
];
const EXPECTED_EXPORTS = {
  'app/js/local/vanilla26/mob-stats263.js': ['MOB_STATS263', 'MOB_STATS263_BY_TYPE', 'MOB_STATS263_BY_NAME', 'mobStats263', 'mobStat263'],
  'app/js/local/vanilla26/mob-spawn-data263.js': ['NATURAL_SPAWNS263', 'NATURAL_SPAWNS263_BY_ID', 'NATURAL_SPAWN_MOBS263', 'naturalSpawns263', 'SPAWN_RULES263', 'SPAWN_RULES263_BY_ID', 'spawnRule263'],
  'app/js/local/vanilla26/ai263.js': ['MOB_AI263', 'mobAI263'],
  'app/js/local/vanilla26/entity-rows263.js': ['SUPPORTED_MOB_TYPES', 'ADDED_MOB_RUST_READY', 'isAddedMobRustReady', 'MOBX', 'mobToRow', 'mobToExtras', 'rowToMob'],
  'app/js/local/vanilla26/ai-passive263.js': ['MOB_AI263'],
  'app/js/local/vanilla26/ai-nature263.js': ['MOB_AI263'],
  'app/js/local/vanilla26/ai-hostile263.js': ['MOB_AI263'],
  'app/js/local/vanilla26/ai-special263.js': ['MOB_AI263', 'frogVariantForBiome263'],
};
const exportsCache = new Map();
function exportsOf(relFile) {
  if (!exportsCache.has(relFile)) exportsCache.set(relFile, parseExportNames(read(relFile)));
  return exportsCache.get(relFile);
}
for (const mod of NEW_MODULES) {
  ok(`${mod} exists`, fs.existsSync(path.join(ROOT, mod)));
  const src = read(mod);
  const imports = parseImports(src);
  for (const imp of imports) {
    ok(`${mod} import ${imp.spec} is relative`, imp.spec.startsWith('./') || imp.spec.startsWith('../'), imp.spec);
    if (!imp.spec.startsWith('.')) continue;
    const target = resolveRel(mod, imp.spec);
    ok(`${mod} import ${imp.spec} resolves`, target !== null);
    if (!target) continue;
    const u = '/' + target;
    const allowed = ALLOWED.some((a) => u.includes(a));
    const remapped = SHARED_REMAP.some((r) => u.endsWith(r)) || FORWARD_RE.test(u);
    ok(`${mod} import ${imp.spec} stays in module bundle inputs`, allowed || remapped || target === SHARED_BOUNDARY || ENGINE_DEPS.has(target), target);
  }
  for (const name of EXPECTED_EXPORTS[mod] || []) {
    ok(`${mod} exports ${name}`, exportsOf(mod).has(name));
  }
}

// Named imports between the new local modules must match real exports.
for (const mod of NEW_MODULES) {
  for (const imp of parseImports(read(mod))) {
    if (!imp.spec.startsWith('.')) continue;
    const target = resolveRel(mod, imp.spec);
    if (!target || target === SHARED_BOUNDARY) continue;
    if (!NEW_MODULES.includes(target)) continue;
    for (const n of imp.names) {
      ok(`${mod} imports ${n.imported} from ${target} and it is exported`, exportsOf(target).has(n.imported));
    }
  }
}

// The item 9 AI aggregator must cover all 39 added mob types (121..159), and
// every per-mob test file must exist (39 added mobs plus legacy shulker 69).
{
  const aiSrc = read('app/js/local/vanilla26/ai263.js');
  ok('ai263.js merges the four AI modules',
    ['ai-passive263.js', 'ai-nature263.js', 'ai-hostile263.js', 'ai-special263.js'].every((f) => aiSrc.includes(f)));
  const testDir = path.join(ROOT, 'tests/mobs263');
  const aiTests = fs.existsSync(testDir) ? fs.readdirSync(testDir).filter((f) => /^ai-.+\.mjs$/.test(f) && f !== 'ai-harness.mjs') : [];
  ok('40 per-mob AI test files (39 added mobs + legacy shulker 69)', aiTests.length === 40, String(aiTests.length));
  ok('legacy shulker has its per-mob AI test', aiTests.includes('ai-shulker.mjs'));
  ok('AI harness exists', fs.existsSync(path.join(testDir, 'ai-harness.mjs')));
}

console.log(`module-exports263: ${passed} passed, ${failed} failed`);
if (failed) {
  for (const f of failures.slice(0, 20)) console.log('  FAIL ' + f);
  process.exit(1);
}
