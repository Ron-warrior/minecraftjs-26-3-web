// Builds modapi39-r7b-structures.zip: the files of this piece only.
// Stored uncompressed, like the earlier drops, so the bytes stay stable.
//   node tools/make-modapi39-r7b-structures.mjs
//
// This piece adds the new modern world structures in rustcore/src/structures2.rs
// (stronghold, ancient city, woodland mansion, trail ruins, nether fortress,
// bastion remnant, nether fossil, end city), its table builder and data file,
// the structures2-diff harness, the rebuilt wasm, and the lib.rs module line.
// Existing structures and the game's worldgen are not wired to it yet.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { zipStored } from '../app/js/modules/zip.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const at = (p) => join(ROOT, p);

const added = [
  'NOTICE',
  'app/data/mc263-structures2.bin',
  'app/mcrs/pkg/mcjs_core.wasm',
  'rustcore/Cargo.toml',
  'rustcore/src/lib.rs',
  'rustcore/src/structures2.rs',
  'rustcore/tools/structures2-diff.mjs',
  'tools/build-structures2-tables.mjs',
  'tools/make-modapi39-r7b-structures.mjs',
];

const files = new Map();
for (const name of added.sort()) {
  const path = at(name);
  if (!existsSync(path)) throw new Error('missing file for zip: ' + name);
  files.set(name, new Uint8Array(readFileSync(path)));
}
const zip = zipStored(files);
writeFileSync(at('modapi39-r7b-structures.zip'), zip);
mkdirSync(at('dist/downloads'), { recursive: true });
writeFileSync(at('dist/downloads/modapi39-r7b-structures.zip'), zip);
const sha = createHash('sha256').update(zip).digest('hex');
console.log('wrote modapi39-r7b-structures.zip (' + zip.length + ' bytes, ' + files.size + ' files)');
console.log('sha256 ' + sha);
for (const name of files.keys()) console.log('  ' + name);
