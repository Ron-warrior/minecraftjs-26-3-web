// Builds modapi35.zip: the files of this piece on top of the modapi34 drop.
// Stored uncompressed, like the earlier drops, so the bytes stay stable.
//   node tools/make-modapi35.mjs
//
// This piece puts structure placement and the terrain fit check in
// rustcore/src/structures.rs (structures26_chunk) with binary structure tables
// (app/data/mc263-structures.bin), the structures-diff tool and the
// ?structures=js fallback. Structure positions, starts, save format, blocks
// and biomes do not change; the JS structure pass stays the fallback.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openZip, zipStored } from '../app/js/modules/zip.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const at = (p) => join(ROOT, p);

const added = [
  // Rust structure stage
  'rustcore/src/structures.rs',
  'rustcore/src/features.rs',
  'rustcore/src/lib.rs',
  'rustcore/src/terrain.rs',
  'rustcore/src/d263.rs',
  'rustcore/tools/structures-diff.mjs',
  // structure tables
  'tools/build-structure-tables.mjs',
  'app/data/mc263-structures.bin',
  'app/data/gen263.json',
  // JS side of the structure stage and the flag
  'app/js/local/vanilla26/structures-wasm263.js',
  'app/js/local/vanilla26/structures263.js',
  'app/js/local/vanilla26/features-wasm263.js',
  'app/js/local/vanilla26/features263.js',
  'app/js/local/vanilla26/generator263.js',
  'app/js/local/vanilla26/terrain-wasm263.js',
  'app/js/local/gen263.js',
  'app/js/local/gen263-worker.js',
  'app/js/local/gen-bundle.js',
  'app/js/local/server.js',
  'app/mcrs/loader.js',
  'app/mcrs/pkg/mcjs_core.wasm',
  // build and tests
  'tools/build-share.mjs',
  'tools/build-gen263-data.mjs',
  'package.json',
  'tests/test-263-all.sh',
  'app/modules/gen263-worker.js',
  'app/modules/singleplayer.js',
  'app/modules/multiplayer.js',
  // notes
  'docs/rust-core-26.3.md',
  'docs/rust-core-26.3.html',
  'docs/worldgen-perf-26.3.md',
  'docs/worldgen-perf-26.3.html',
  'NOTICE',
  'tools/make-modapi35.mjs',
];

const names = new Set();
const basePath = at('modapi34.zip');
if (existsSync(basePath)) {
  const zip = await openZip(new Uint8Array(readFileSync(basePath)));
  for (const n of zip.names) if (!n.endsWith('/')) names.add(n);
} else {
  console.warn('modapi34.zip not found: the zip will only carry this piece');
}
for (const n of added) names.add(n);

const files = new Map();
for (const name of [...names].sort()) {
  const path = at(name);
  if (!existsSync(path)) { console.warn('skip missing ' + name); continue; }
  files.set(name, new Uint8Array(readFileSync(path)));
}
const zip = zipStored(files);
writeFileSync(at('modapi35.zip'), zip);
mkdirSync(at('dist/downloads'), { recursive: true });
writeFileSync(at('dist/downloads/modapi35.zip'), zip);
const sha = createHash('sha256').update(zip).digest('hex');
console.log('wrote modapi35.zip (' + zip.length + ' bytes, ' + files.size + ' files)');
console.log('sha256 ' + sha);
for (const name of files.keys()) console.log('  ' + name);
