// Builds modapi37.zip: the files of this piece on top of the modapi36 drop.
// Stored uncompressed, like the earlier drops, so the bytes stay stable.
//   node tools/make-modapi37.mjs
//
// This piece moves the fluid rules, scheduled block-tick queues and the
// redstone/piston logic into rustcore/src/{fluids,ticks,redstone}.rs, adds the
// fluids-diff and redstone-diff parity tools, the ?fluids=js / ?redstone=js
// fallbacks and genStats().wasm.fluids / .wasm.redstone. Blocks, biomes, the
// save format and game rules do not change; every JS path stays as fallback.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openZip, zipStored } from '../app/js/modules/zip.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const at = (p) => join(ROOT, p);

const added = [
  // Rust simulation modules and exports
  'rustcore/src/fluids.rs',
  'rustcore/src/ticks.rs',
  'rustcore/src/redstone.rs',
  'rustcore/src/lib.rs',
  // parity tools and shared harness
  'rustcore/tools/sim-harness.mjs',
  'rustcore/tools/fluids-diff.mjs',
  'rustcore/tools/redstone-diff.mjs',
  // JS bridge, loader, server routing and flags
  'app/js/local/vanilla26/sim-wasm263.js',
  'app/js/local/server.js',
  'app/js/local/pistons.js',
  'app/js/modules/shared.js',
  'app/mcrs/loader.js',
  'app/mcrs/pkg/mcjs_core.wasm',
  // tests and docs
  'tests/test-263-all.sh',
  'docs/rust-core-26.3.md',
  'docs/rust-core-26.3.html',
  'docs/worldgen-perf-26.3.md',
  'docs/worldgen-perf-26.3.html',
  'tools/build-share.mjs',
  'tools/make-modapi37.mjs',
];

const names = new Set();
const basePath = at('modapi36.zip');
if (existsSync(basePath)) {
  const zip = await openZip(new Uint8Array(readFileSync(basePath)));
  for (const n of zip.names) if (!n.endsWith('/')) names.add(n);
} else {
  console.warn('modapi36.zip not found: the zip will only carry this piece');
}
for (const n of added) names.add(n);

const files = new Map();
for (const name of [...names].sort()) {
  const path = at(name);
  if (!existsSync(path)) { console.warn('skip missing ' + name); continue; }
  files.set(name, new Uint8Array(readFileSync(path)));
}
const zip = zipStored(files);
writeFileSync(at('modapi37.zip'), zip);
mkdirSync(at('dist/downloads'), { recursive: true });
writeFileSync(at('dist/downloads/modapi37.zip'), zip);
const sha = createHash('sha256').update(zip).digest('hex');
console.log('wrote modapi37.zip (' + zip.length + ' bytes, ' + files.size + ' files)');
console.log('sha256 ' + sha);
for (const name of files.keys()) console.log('  ' + name);
