// Builds modapi33.zip: the files of this piece on top of the modapi32 drop.
// Stored uncompressed, like the earlier drops, so the bytes stay stable.
//   node tools/make-modapi33.mjs
//
// This piece adds the 26.3 per-chunk decoration stage in rustcore/src/features.rs
// (ores, disks, simple blocks, block columns, multiface growth, vines,
// vegetation patches, springs, underwater magma and the selectors over them),
// adds the feature table compiler and its committed .bin, routes the supported
// placed features through features26_chunk with the JS path kept as the
// fallback (?features=js), and adds the block-for-block parity tool.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openZip, zipStored } from '../app/js/modules/zip.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const at = (p) => join(ROOT, p);

const added = [
  // Rust feature stage
  'rustcore/src/features.rs',
  'rustcore/src/lib.rs',
  'rustcore/tools/features-diff.mjs',
  'rustcore/tools/features-bench.mjs',
  // feature tables
  'tools/build-feature-tables.mjs',
  'app/data/mc263-features.bin',
  'app/data/gen263.json',
  // JS side of the feature stage and the flag
  'app/js/local/vanilla26/features-wasm263.js',
  'app/js/local/vanilla26/features263.js',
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
  'tools/make-modapi33.mjs',
];

const names = new Set();
const basePath = at('modapi32.zip');
if (existsSync(basePath)) {
  const zip = await openZip(new Uint8Array(readFileSync(basePath)));
  for (const n of zip.names) if (!n.endsWith('/')) names.add(n);
} else {
  console.warn('modapi33.zip not found: the zip will only carry this piece');
}
for (const n of added) names.add(n);

const files = new Map();
for (const name of [...names].sort()) {
  const path = at(name);
  if (!existsSync(path)) { console.warn('skip missing ' + name); continue; }
  files.set(name, new Uint8Array(readFileSync(path)));
}
const zip = zipStored(files);
writeFileSync(at('modapi33.zip'), zip);
mkdirSync(at('dist/downloads'), { recursive: true });
writeFileSync(at('dist/downloads/modapi33.zip'), zip);
const sha = createHash('sha256').update(zip).digest('hex');
console.log('wrote modapi33.zip (' + zip.length + ' bytes, ' + files.size + ' files)');
console.log('sha256 ' + sha);
for (const name of files.keys()) console.log('  ' + name);
