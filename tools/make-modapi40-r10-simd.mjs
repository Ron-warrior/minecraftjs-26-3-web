// Builds modapi40-r10-simd.zip: only the files of this piece, plus the rebuilt wasm.
// Stored uncompressed, like the earlier drops, so the bytes stay stable.
//   node tools/make-modapi40-r10-simd.mjs
//
// This piece speeds up the Rust worldgen core with WebAssembly SIMD128:
// - d263.rs: block-pruned biome search, INTERP/const fast paths, direct recursion
// - terrain.rs: air bitset, surface cache for carving, shared ore epoch, mask cleanup
// - simd.rs: f32x4 SIMD128 helpers (wasm32 + scalar fallback), mod in lib.rs
// - tools/build-rust.mjs enables -C target-feature=+simd128
// - rustcore/tools/bench-rust.mjs prints the stage timings
// Output stays bit-identical (d263/terrain/features/structures diffs are 0).
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { zipStored } from '../app/js/modules/zip.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const at = (p) => join(ROOT, p);

const added = [
  'rustcore/src/d263.rs',
  'rustcore/src/terrain.rs',
  'rustcore/src/lib.rs',
  'rustcore/src/simd.rs',
  'rustcore/tools/bench-rust.mjs',
  'tools/build-rust.mjs',
  'tools/make-modapi40-r10-simd.mjs',
  'app/mcrs/pkg/mcjs_core.wasm',
];

const files = new Map();
for (const name of [...new Set(added)].sort()) {
  const path = at(name);
  if (!existsSync(path)) { console.warn('skip missing ' + name); continue; }
  files.set(name, new Uint8Array(readFileSync(path)));
}
const zip = zipStored(files);
writeFileSync(at('modapi40-r10-simd.zip'), zip);
mkdirSync(at('dist/downloads'), { recursive: true });
writeFileSync(at('dist/downloads/modapi40-r10-simd.zip'), zip);
const sha = createHash('sha256').update(zip).digest('hex');
console.log('wrote modapi40-r10-simd.zip (' + zip.length + ' bytes, ' + files.size + ' files)');
console.log('sha256 ' + sha);
for (const name of files.keys()) console.log('  ' + name);
