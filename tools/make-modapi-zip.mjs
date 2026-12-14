// Builds modapi30.zip: the files of this piece (and the ones the previous zip
// already carried), stored uncompressed like the earlier drops so the bytes
// stay stable. Run: node tools/make-modapi-zip.mjs
//
// The baseline is read from modapi29.zip so no old file is dropped by hand;
// this piece adds the page-side worldgen work: the per-stage profiler in the
// worker and the pool, window.genStats()/genBench(), the 6x6 chunk squares per
// worker, the early console API, and the doc section with the measured tables.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openZip, zipStored } from '../app/js/modules/zip.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const at = (p) => join(ROOT, p);

const added = [
  'app/mcrs/loader.js',
  'app/js/local/gen263.js',
  'app/js/local/gen263-worker.js',
  'app/js/local/vanilla26/generator263.js',
  'app/js/local/server.js',
  'app/modules/gen263-worker.js',
  'app/modules/singleplayer.js',
  'tools/build-share.mjs',
  'tools/make-modapi-zip.mjs',
  'docs/worldgen-perf-26.3.md',
  'docs/worldgen-perf-26.3.html',
];

const names = new Set();
const basePath = at('modapi29.zip');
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
writeFileSync(at('modapi30.zip'), zip);
mkdirSync(at('dist/downloads'), { recursive: true });
writeFileSync(at('dist/downloads/modapi30.zip'), zip);
console.log('wrote modapi30.zip (' + zip.length + ' bytes, ' + files.size + ' files)');
