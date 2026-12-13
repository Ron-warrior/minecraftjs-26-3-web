// Build the "api-test" sample mod: examples/api-test.zip
//
// The pack has four files at the zip root:
//   manifest.json               api v1 manifest (id api-test)
//   main.js                     activate(api): block + item + recipe + tick counter
//   assets/block/api_block.png  16x16 teal block face, darker border
//   assets/item/api_gem.png     16x16 gem (diamond) on a transparent background
//
// The two PNGs are generated here, so the pack needs no outside files.
// The zip is written with the game's own writer (zipStored) so the pack the
// tool makes is exactly the shape the importer reads.
//
// Run: node tools/make-api-test.mjs
import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { zipStored } from '../app/js/modules/zip.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'examples');
const outFile = join(outDir, 'api-test.zip');

// ---------------------------------------------------------------- PNG
// Minimal RGBA8 PNG writer: one IDAT of filtered rows (filter 0).
function crcTable() {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
}
const CRC = crcTable();
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC[(c ^ buf[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const out = new Uint8Array(12 + data.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i); // 4 ascii bytes
  out.set(data, 8);
  const crcBuf = out.subarray(4, 8 + data.length);
  dv.setUint32(8 + data.length, crc32(crcBuf));
  return out;
}
function pngRGBA(width, height, pixels) {
  const ihdr = new Uint8Array(13);
  const hv = new DataView(ihdr.buffer);
  hv.setUint32(0, width);
  hv.setUint32(4, height);
  ihdr[8] = 8;   // bit depth
  ihdr[9] = 6;   // colour type RGBA
  ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const raw = new Uint8Array((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0; // filter: none
    raw.set(pixels.subarray(y * width * 4, (y + 1) * width * 4), y * (width * 4 + 1) + 1);
  }
  const parts = [
    new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', new Uint8Array(deflateSync(raw))),
    chunk('IEND', new Uint8Array(0)),
  ];
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

// A block face: solid teal with a darker two-pixel border and a lighter
// highlight line, so the sprite is clearly not stone.
function blockTexture(size = 16) {
  const px = new Uint8Array(size * size * 4);
  const face = [0x2a, 0x9d, 0x8f, 0xff];
  const edge = [0x1d, 0x6f, 0x66, 0xff];
  const hi = [0x67, 0xd4, 0xc4, 0xff];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const border = x === 0 || y === 0 || x === size - 1 || y === size - 1;
      const inner = !border && (x === 1 || y === 1 || x === size - 2 || y === size - 2);
      const c = border ? edge : inner && x === 1 ? hi : inner ? edge : face;
      const o = (y * size + x) * 4;
      px[o] = c[0]; px[o + 1] = c[1]; px[o + 2] = c[2]; px[o + 3] = c[3];
    }
  }
  return pngRGBA(size, size, px);
}

// A gem: a diamond of bright cyan on white with a pale facet, transparent
// everywhere else.
function gemTexture(size = 16) {
  const px = new Uint8Array(size * size * 4);
  const body = [0x59, 0xe8, 0xff, 0xff];
  const facet = [0xd6, 0xfb, 0xff, 0xff];
  const edge = [0x1a, 0x8f, 0xc4, 0xff];
  const c = (size - 1) / 2;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const d = Math.abs(x - c) + Math.abs(y - c);
      const o = (y * size + x) * 4;
      if (d > c + 0.5) { px[o + 3] = 0; continue; }
      const isEdge = d > c - 1.5;
      const isFacet = !isEdge && x < c && y < c;
      const col = isEdge ? edge : isFacet ? facet : body;
      px[o] = col[0]; px[o + 1] = col[1]; px[o + 2] = col[2]; px[o + 3] = 0xff;
    }
  }
  return pngRGBA(size, size, px);
}

// ---------------------------------------------------------------- pack
const manifest = {
  id: 'api-test',
  name: 'API Test',
  version: '1.0.0',
  apiVersion: 1,
  core: 'core@1',
  type: 'js',
  entry: 'main.js',
  description: 'Adds one block, one item, one recipe and a tick counter.',
  permissions: ['content', 'world', 'player', 'storage', 'chat', 'commands', 'render'],
};

const main = `// API Test: the modding API v1 sample.
//
// It registers one block with its own texture, one item with its own texture,
// one crafting recipe (3x3 of the item makes one block), and a server tick
// counter that is kept in the mod's own save data.
export function activate(api) {
  // Read a file out of this pack. api.assets.bytes(path) is the v1 call;
  // api.packFiles() is the raw pack map, used when the runtime has no
  // assets reader.
  const asset = (path) => {
    if (api.assets && typeof api.assets.bytes === 'function') return api.assets.bytes(path);
    const files = api.packFiles && api.packFiles();
    const hit = files && files.get(path);
    if (!hit) throw new Error('api-test: missing pack asset ' + path);
    return hit;
  };

  const block = api.registerBlock({
    name: 'api_block',
    displayName: 'API Block',
    texture: asset('assets/block/api_block.png'),
    hardness: 2,
    light: 0,
    opaque: true,
  });

  const gem = api.registerItem({
    name: 'api_gem',
    displayName: 'API Gem',
    texture: asset('assets/item/api_gem.png'),
    stackSize: 64,
  });

  api.registerRecipe({
    result: { id: block.id, count: 1 },
    shape: ['GGG', 'GGG', 'GGG'],
    keys: { G: { id: gem.id } },
  });

  // A block entity on the api block: it counts its own ticks in be.data, and
  // the count is written to this mod's save data every 20 ticks.
  api.registerBlockEntity({
    block: block.id,
    name: 'counter',
    onCreate: (be) => { be.data.created = true; api.data.flush(); },
    onTick: (be) => {
      be.data.ticks = (be.data.ticks | 0) + 1;
      if (be.data.ticks % 20 === 0) api.data.flush();
    },
    onDestroy: (be) => { api.chat('api-test: block entity gone at ' + be.x + ',' + be.y + ',' + be.z); api.data.flush(); },
  });

  // Loot: breaking the api block drops one gem and one block.
  api.registerLoot({
    block: block.id,
    fn: () => [{ id: gem.id, count: 1 }, { id: block.id, count: 1 }],
  });

  api.data.set('ticks', api.data.get('ticks', 0));
  api.on('server:tick', () => {
    const n = api.data.get('ticks', 0) + 1;
    api.data.set('ticks', n);
    if (n % 100 === 0) {
      api.data.flush();
      api.chat('api-test: ' + n + ' ticks');
    }
  });

  // One chat line about the whole mod. "apitest probe <value>" stores a value
  // through the mod save data so the reload check can read it back.
  api.on('entity:hurt', (p) => { api.chat('api-test: hurt ' + p.id + ' ' + p.amount); });
  api.on('player:join', (p) => { api.chat('api-test: join ' + (p && (p.name || p.id) || '?')); });
  api.on('player:leave', (p) => { api.chat('api-test: leave ' + (p && (p.name || p.id) || '?')); });

  api.command('apitest', ({ args, reply }) => {
    if (args[0] === 'probe') {
      api.data.set('probe', String(args[1] === undefined ? 'unset' : args[1]));
      api.data.flush();
      reply('api-test: probe=' + api.data.get('probe'));
      return;
    }
    const be = api.data.keys().filter((k) => k.indexOf('be:') === 0).length;
    reply('api-test ticks=' + api.data.get('ticks', 0) + ' be=' + be + ' data=' + api.data.get('probe', '-') + ' block=' + block.id + ' item=' + gem.id);
  });

  api.log('api-test ready: block ' + block.id + ', gem ' + gem.id);
}
`;

const files = new Map();
files.set('manifest.json', JSON.stringify(manifest, null, 2) + '\n');
files.set('main.js', main);
files.set('assets/block/api_block.png', blockTexture(16));
files.set('assets/item/api_gem.png', gemTexture(16));

// Keep a readable copy of the two sources next to the zip, in the pack's own
// folder: examples/api-test/main.js and examples/api-test/manifest.json.
mkdirSync(join(outDir, 'api-test'), { recursive: true });
writeFileSync(outFile, zipStored(files));
writeFileSync(join(outDir, 'api-test', 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
writeFileSync(join(outDir, 'api-test', 'main.js'), main);

console.log('wrote examples/api-test.zip');
for (const [name, data] of files) console.log('  ' + name + ' (' + data.length + ' bytes)');
