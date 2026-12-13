// Regression: every module pack that loads today must still load the same.
//
// The check reads the shipped example packs, runs the real pack detection and
// manifest parsing the game uses, and asserts the manifest fields, the entry
// file and the declared assets. It then runs the mod API v1 validator over the
// same manifests: apiVersion must default to 1, and an old pack must not
// suddenly need dependencies.
//
// No browser, no network, no game loop. Runs in a second or two.
//
// Run: node tests/test-mod-regression.mjs
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { detectPack, parseManifestFromBytes, validateManifest } from '../app/js/modules/module-types.js';
import { unzip } from '../app/js/modules/zip.js';
import { validateApiManifest, MOD_API_VERSION } from '../app/js/modules/mod-api.js';

let fails = 0, checks = 0;
const ok = (name, cond) => { checks++; if (!cond) { fails++; console.log('FAIL ' + name); } else console.log('ok   ' + name); };

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dir = join(root, 'site-wasm', 'examples');
const file = (n) => join(dir, n);
const read = (n) => new Uint8Array(readFileSync(file(n)));

// The same manifest read the runtime does (runtime.js pulls browser globals at
// import time, so the test repeats its two small steps here: single-file packs
// carry the manifest on line 1, zip packs carry manifest.json).
async function readManifest(bytes, name) {
  if (detectPack(bytes, name) !== 'zip') return parseManifestFromBytes(bytes);
  const files = await unzip(bytes);
  const raw = files.get('manifest.json');
  if (!raw) throw new Error('Zip pack needs manifest.json at the root');
  const json = JSON.parse(new TextDecoder().decode(raw));
  const manifest = validateManifest(json);
  if (!manifest.type || manifest.type === 'zip') {
    const ext = String(manifest.entry || '').split('.').pop().toLowerCase();
    manifest.type = ext === 'wasm' ? 'wasm' : ext === 'py' ? 'py' : 'js';
  }
  return manifest;
}

// Packs that ship today. Each entry states what the pack is, so a rename or a
// shape change fails loudly instead of silently passing.
const PACKS = [
  { file: 'hello-js.js', id: 'hello-js', type: 'js', entry: 'hello-js.js' },
  { file: 'hello-python.py', id: 'hello-python', type: 'py', entry: 'hello-python.py' },
  { file: 'wasm-add.zip', id: 'wasm-add', type: 'wasm', entry: 'main.wasm', inZip: ['main.js', 'main.wasm'] },
  { file: 'lod-levels.zip', id: 'lod-levels', type: 'js', entry: 'main.js', inZip: ['lod_core.wasm', 'python/lod_plan.py'] },
  { file: 'raytracer.zip', id: 'raytracer', type: 'js', entry: 'main.js', inZip: ['rt_core.wasm', 'python/rt_plan.py'] },
  { file: 'terrain-rt.zip', id: 'terrain-rt', type: 'js', entry: 'main.js', inZip: ['terrain_rt_core.wasm', 'python/terrain_plan.py'] },
];

const manifests = [];
for (const p of PACKS) {
  if (!existsSync(file(p.file))) { ok(p.file + ' is present', false); continue; }
  const bytes = read(p.file);
  ok(p.file + ' is present', true);
  const kind = detectPack(bytes, p.file);
  ok(p.file + ' is still detected as ' + p.file.split('.').pop(), kind === p.file.split('.').pop());
  const manifest = await readManifest(bytes, p.file);
  manifests.push({ p, manifest });
  ok(p.file + ' id is still ' + p.id, manifest.id === p.id);
  ok(p.file + ' type is still ' + p.type, manifest.type === p.type);
  ok(p.file + ' entry is still ' + p.entry, manifest.entry === p.entry);
  ok(p.file + ' still has a name and version', !!manifest.name && !!manifest.version);
  ok(p.file + ' still passes the old manifest check', !!validateManifest(manifest).id);
  if (kind === 'zip') {
    const files = await unzip(bytes);
    ok(p.file + ' entry file ' + p.entry + ' is inside the zip', files.has(p.entry));
    for (const name of p.inZip) ok(p.file + ' still carries ' + name, files.has(name));
    if (manifest.assets) {
      const listed = await unzip(bytes);
      ok(p.file + ' assets list matches zip files', manifest.assets.every((a) => listed.has(a)));
    }
  }
}

// The mod API v1 validator must accept every pack that ships today without a
// manifest change: no apiVersion means 1, and no pack depends on another.
ok('the api version is 1', MOD_API_VERSION === 1);
for (const { p, manifest } of manifests) {
  let accepted = true, error = '';
  try { validateApiManifest(manifest); } catch (e) { accepted = false; error = e.message; }
  ok(p.file + ' passes the v1 validator' + (accepted ? '' : ' (' + error + ')'), accepted);
  const v = validateApiManifest(manifest);
  ok(p.file + ' apiVersion defaults to 1', v.apiVersion === 1);
  ok(p.file + ' needs no other pack', Array.isArray(v.dependencies) && v.dependencies.length === 0);
  ok(p.file + ' keeps its permissions inside the known set', v.permissions.every((x) => ['content', 'world', 'player', 'storage', 'chat', 'commands', 'render'].includes(x)));
}

// A manifest that asks for a newer api, or names a missing dependency, must be
// refused (the importer shows the message and the pack never runs).
let refusedNewer = false, refusedMissingDep = false;
try { validateApiManifest({ id: 'x', apiVersion: 99 }); } catch { refusedNewer = true; }
try { validateApiManifest({ id: 'x', apiVersion: 1, dependencies: ['not-installed'] }); } catch { refusedMissingDep = true; }
ok('a newer apiVersion is refused', refusedNewer);
ok('a missing dependency is refused', refusedMissingDep);

// The sample pack this feature ships must load and declare what it adds.
if (existsSync(join(root, 'examples', 'api-test.zip'))) {
  const bytes = new Uint8Array(readFileSync(join(root, 'examples', 'api-test.zip')));
  const manifest = await readManifest(bytes, 'api-test.zip');
  const files = await unzip(bytes);
  ok('api-test.zip has id api-test', manifest.id === 'api-test');
  ok('api-test.zip is a js pack', manifest.type === 'js');
  ok('api-test.zip carries its entry', files.has('main.js'));
  ok('api-test.zip carries both textures', files.has('assets/block/api_block.png') && files.has('assets/item/api_gem.png'));
  let apiOk = true;
  try { validateApiManifest(manifest); } catch (e) { apiOk = false; console.log('  ' + e.message); }
  ok('api-test.zip passes the v1 validator', apiOk);
  ok('api-test.zip asks for the api it needs', manifest.apiVersion === 1 && manifest.permissions.includes('content'));
  const src = new TextDecoder().decode(files.get('main.js'));
  ok('api-test main.js registers a block', src.includes('api.registerBlock('));
  ok('api-test main.js registers an item', src.includes('api.registerItem('));
  ok('api-test main.js registers a recipe', src.includes('api.registerRecipe('));
  ok('api-test main.js counts ticks', src.includes("api.on('server:tick'"));
}

console.log(fails ? `mod regression: ${fails} FAILED of ${checks}` : `mod regression: all ${checks} checks passed`);
process.exit(fails ? 1 : 0);
