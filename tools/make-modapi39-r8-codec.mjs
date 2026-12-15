// Builds modapi39-r8-codec.zip: only the files of this piece, plus the rebuilt wasm.
// Stored uncompressed, like the earlier drops, so the bytes stay stable.
//   node tools/make-modapi39-r8-codec.mjs
//
// This piece ports NBT encode/decode and chunk save/load encode/decode to
// rustcore/src/codec.rs (exports codec_nbt_encode, codec_nbt_decode,
// codec_chunk_encode, codec_chunk_decode and helpers), adds the parity tool
// rustcore/tools/codec-diff.mjs, and exposes the module from lib.rs.
// The game's save/load is not rewired; the save format does not change.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { zipStored } from '../app/js/modules/zip.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const at = (p) => join(ROOT, p);

const added = [
  // Rust codec module and exports
  'rustcore/src/codec.rs',
  'rustcore/src/lib.rs',
  // parity harness
  'rustcore/tools/codec-diff.mjs',
  // packaging tool and rebuilt wasm
  'tools/make-modapi39-r8-codec.mjs',
  'app/mcrs/pkg/mcjs_core.wasm',
];

const files = new Map();
for (const name of [...new Set(added)].sort()) {
  const path = at(name);
  if (!existsSync(path)) { console.warn('skip missing ' + name); continue; }
  files.set(name, new Uint8Array(readFileSync(path)));
}
const zip = zipStored(files);
writeFileSync(at('modapi39-r8-codec.zip'), zip);
mkdirSync(at('dist/downloads'), { recursive: true });
writeFileSync(at('dist/downloads/modapi39-r8-codec.zip'), zip);
const sha = createHash('sha256').update(zip).digest('hex');
console.log('wrote modapi39-r8-codec.zip (' + zip.length + ' bytes, ' + files.size + ' files)');
console.log('sha256 ' + sha);
for (const name of files.keys()) console.log('  ' + name);
