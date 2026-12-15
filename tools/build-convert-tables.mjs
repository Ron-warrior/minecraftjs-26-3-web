// build-convert-tables.mjs — compile the 26.3 block-state conversion data into
// a compact binary the Rust core reads (app/data/mc263-convert.bin).
//
// Input: the block registry (app/data/mc263-blocks.json), the 1.8 block table
// (app/data/blocks.json), the 26.3 biome registry (app/data/mc263-biomes.json)
// and the 1.8 biome table (app/data/biomes.json). The state table and the
// biome map come from the same functions the JS conversion uses
// (app/js/local/gen263.js buildStateTable / buildBiomeMap), so the binary
// cannot drift from the JS ground truth.
//
// Output: one little-endian file. Nothing in it is Mojang code: it is the
// registry data the game ships as JSON, re-encoded as integers.
//
//   magic "C263" | u32 version (1)
//   u32 nStates  | u16 stateCell[nStates]   (1.8 engine cell = id << 4 | meta)
//   u32 nBiomes  | u8 biome18[nBiomes]      (26.3 biome id -> 1.8 biome id)
//
// The conversion reads only these two tables: the state table already folds
// every block's per-state properties (metadata) into the engine cell.
//
//   node tools/build-convert-tables.mjs
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(new URL('../', import.meta.url).pathname);
const read = (p) => JSON.parse(fs.readFileSync(path.join(ROOT, p), 'utf8'));

const gen = read('app/data/gen263.json');
const blocks263 = read('app/data/mc263-blocks.json');
const biomes263 = read('app/data/mc263-biomes.json');
const blocks18 = read('app/data/blocks.json');
const biomes18 = read('app/data/biomes.json');

const shared = await import('../app/js/modules/shared.js');
shared.initBiomes263(biomes263);
const { buildStateTable, buildBiomeMap } = await import('../app/js/local/gen263.js');

const { table: stateTable } = buildStateTable(blocks263, blocks18);
const biomeId18 = buildBiomeMap(biomes18, biomes263);
const maxBiome = biomes263.biomes.reduce((m, b) => Math.max(m, b.id | 0), 0);
const biomeMap = new Uint8Array(maxBiome + 1);
for (let id = 0; id <= maxBiome; id++) biomeMap[id] = biomeId18(id) & 0xff;

const chunks = [];
const u32 = (v) => { const b = Buffer.alloc(4); b.writeUInt32LE(v >>> 0); chunks.push(b); };
const u16 = (v) => { const b = Buffer.alloc(2); b.writeUInt16LE(v & 0xffff); chunks.push(b); };

chunks.push(Buffer.from('C263', 'ascii'));
u32(1);
u32(stateTable.length);
for (let i = 0; i < stateTable.length; i++) u16(stateTable[i]);
u32(biomeMap.length);
chunks.push(Buffer.from(biomeMap));

const bin = Buffer.concat(chunks);
fs.writeFileSync(path.join(ROOT, 'app/data/mc263-convert.bin'), bin);
gen.convertTablesB64 = bin.toString('base64');
fs.writeFileSync(path.join(ROOT, 'app/data/gen263.json'), JSON.stringify(gen));
console.log(`convert tables: ${bin.length} bytes, ${stateTable.length} states, ` +
  `${biomeMap.length} biome ids`);
