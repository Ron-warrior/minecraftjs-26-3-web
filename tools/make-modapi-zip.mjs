// Builds modapi29.zip: the files of this piece (and the ones the previous zip
// already carried), stored uncompressed like the earlier drops so the bytes
// stay stable. Run: node tools/make-modapi-zip.mjs
//
// The baseline is read from modapi28.zip so no old file is dropped by hand;
// this piece adds the decoration performance work: the feature driver and
// feature set, the RNG and biome-fiddle speedups (fiddle now in WAT), the
// worker pool sizes, the golden decorated-chunk fixture, the extended parity
// test and the profiler/doc updates.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openZip, zipStored } from '../app/js/modules/zip.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const at = (p) => join(ROOT, p);

const added = [
  'app/mcrs/mcrs.wat',
  'app/mcrs/pkg/mcrs_core.wasm',
  'app/mcrs/loader.js',
  'app/js/local/gen263.js',
  'app/js/local/gen263-worker.js',
  'app/js/local/vanilla26/density263.js',
  'app/js/local/vanilla26/density-wasm263.js',
  'app/js/local/vanilla26/generator263.js',
  'app/js/local/vanilla26/features263.js',
  'app/js/local/vanilla26/random.js',
  'app/js/local/gen263-worker-shared.js',
  'app/js/local/server.js',
  'app/js/modules/shared.js',
  'app/js/local/vanilla26/material263.js',
  'app/js/local/vanilla26/biomesource263.js',
  'app/modules/gen263-worker.js',
  'tools/prof-worldgen.mjs',
  'tools/build-wasm.mjs',
  'tools/build-share.mjs',
  'tests/test-worldgen-parity.mjs',
  'tests/fixtures/263-deco-parity.json',
  'tests/test-263-all.sh',
  'docs/worldgen-perf-26.3.md',
  'docs/worldgen-perf-26.3.html',
  'out/worldgen-perf-before.json',
  'out/worldgen-perf-after.json',
  'out/worldgen-perf-js.json',
  'out/worldgen-perf-warm.json',
  'out/worldgen-feat-before.json',
  'NOTICE',
];

const names = new Set();
const basePath = at('modapi28.zip');
if (existsSync(basePath)) {
  const zip = await openZip(new Uint8Array(readFileSync(basePath)));
  for (const n of zip.names) if (!n.endsWith('/')) names.add(n);
}
for (const n of added) names.add(n);

const files = new Map();
for (const name of [...names].sort()) {
  const path = at(name);
  if (!existsSync(path)) { console.warn('skip missing ' + name); continue; }
  files.set(name, new Uint8Array(readFileSync(path)));
}
const zip = zipStored(files);
writeFileSync(at('modapi29.zip'), zip);
mkdirSync(at('dist/downloads'), { recursive: true });
writeFileSync(at('dist/downloads/modapi29.zip'), zip);
console.log('wrote modapi29.zip (' + zip.length + ' bytes, ' + files.size + ' files)');
