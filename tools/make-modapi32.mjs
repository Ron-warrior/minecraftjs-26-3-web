// Builds modapi32.zip: the files of this piece on top of the modapi31 drop.
// Stored uncompressed, like the earlier drops, so the bytes stay stable.
//   node tools/make-modapi32.mjs
//
// This piece moves the whole 26.3 terrain stage (aquifer, material rules, cave
// and canyon carvers) into rustcore/src/terrain.rs, adds the table compiler and
// its committed .bin, routes generateChunk through terrain26_chunk with the JS
// path behind ?terrain=js, and adds the block-for-block parity tool.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openZip, zipStored } from '../app/js/modules/zip.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const at = (p) => join(ROOT, p);

const added = [
  // Rust terrain stage
  'rustcore/src/terrain.rs',
  'rustcore/src/lib.rs',
  'rustcore/src/d263.rs',
  'rustcore/tools/terrain-diff.mjs',
  // terrain tables
  'tools/build-terrain-tables.mjs',
  'app/data/mc263-terrain.bin',
  'app/data/gen263.json',
  // JS side of the terrain stage and the flag
  'app/js/local/vanilla26/terrain-wasm263.js',
  'app/js/local/vanilla26/density263.js',
  'app/js/local/vanilla26/generator263.js',
  'app/js/local/gen263.js',
  'app/js/local/gen263-worker.js',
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
  'tools/make-modapi32.mjs',
];

const names = new Set();
const basePath = at('modapi31.zip');
if (existsSync(basePath)) {
  const zip = await openZip(new Uint8Array(readFileSync(basePath)));
  for (const n of zip.names) if (!n.endsWith('/')) names.add(n);
} else {
  console.warn('modapi31.zip not found: the zip will only carry this piece');
}
for (const n of added) names.add(n);

const files = new Map();
for (const name of [...names].sort()) {
  const path = at(name);
  if (!existsSync(path)) { console.warn('skip missing ' + name); continue; }
  files.set(name, new Uint8Array(readFileSync(path)));
}
const zip = zipStored(files);
writeFileSync(at('modapi32.zip'), zip);
mkdirSync(at('dist/downloads'), { recursive: true });
writeFileSync(at('dist/downloads/modapi32.zip'), zip);
const sha = createHash('sha256').update(zip).digest('hex');
console.log('wrote modapi32.zip (' + zip.length + ' bytes, ' + files.size + ' files)');
console.log('sha256 ' + sha);
for (const name of files.keys()) console.log('  ' + name);
