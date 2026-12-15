// Builds modapi31.zip: the files of this piece on top of the modapi30 drop.
// Stored uncompressed, like the earlier drops, so the bytes stay stable.
//   node tools/make-modapi31.mjs
//
// This piece adds the real Rust core (rustcore/, tools/build-rust.mjs,
// app/mcrs/pkg/mcjs_core.wasm), the loader's Rust-first/WAT-fallback order,
// terrain sharing across the 26.3 pool, and every file those touch.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openZip, zipStored } from '../app/js/modules/zip.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const at = (p) => join(ROOT, p);

const added = [
  // Rust core
  'rustcore/Cargo.toml',
  'rustcore/.cargo/config.toml',
  'rustcore/src/lib.rs',
  'rustcore/src/d263.rs',
  'rustcore/tools/d263-diff.mjs',
  'tools/build-rust.mjs',
  // core loading + build
  'app/mcrs/loader.js',
  'app/mcrs/README.md',
  'app/mcrs/pkg/mcjs_core.wasm',
  'app/mcrs/pkg/mcrs_core.wasm',
  'app/js/local/gen-bundle.js',
  'tools/build-share.mjs',
  'tools/build-gen-bundle.mjs',
  // terrain sharing
  'app/js/local/gen263.js',
  'app/js/local/gen263-worker.js',
  'app/js/local/server.js',
  'app/modules/gen263-worker.js',
  'app/modules/singleplayer.js',
  'app/modules/multiplayer.js',
  // tests and tools
  'tests/test-263-all.sh',
  'tests/test-gen263-terrain-share.mjs',
  'tests/test-gen263-worker.mjs',
  'tests/test-worldgen-parity.mjs',
  'tests/mcrs-agree.mjs',
  'tools/prof-worldgen.mjs',
  // notes
  'docs/rust-core-26.3.md',
  'docs/rust-core-26.3.html',
  'docs/worldgen-perf-26.3.md',
  'docs/worldgen-perf-26.3.html',
  'NOTICE',
  'package.json',
  'tools/make-modapi31.mjs',
];

const names = new Set();
const basePath = at('modapi30.zip');
if (existsSync(basePath)) {
  const zip = await openZip(new Uint8Array(readFileSync(basePath)));
  for (const n of zip.names) if (!n.endsWith('/')) names.add(n);
} else {
  console.warn('modapi30.zip not found: the zip will only carry this piece');
}
for (const n of added) names.add(n);

const files = new Map();
for (const name of [...names].sort()) {
  const path = at(name);
  if (!existsSync(path)) { console.warn('skip missing ' + name); continue; }
  files.set(name, new Uint8Array(readFileSync(path)));
}
const zip = zipStored(files);
writeFileSync(at('modapi31.zip'), zip);
mkdirSync(at('dist/downloads'), { recursive: true });
writeFileSync(at('dist/downloads/modapi31.zip'), zip);
console.log('wrote modapi31.zip (' + zip.length + ' bytes, ' + files.size + ' files)');
