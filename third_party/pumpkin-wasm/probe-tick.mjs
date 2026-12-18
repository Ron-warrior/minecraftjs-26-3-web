// probe-tick.mjs — times Pumpkin's tick inside the WebAssembly module.
//
//   node tools/pumpkin-wasm/probe-tick.mjs [count]
//
// Boots the module with Node's WASI, then calls pw_tick a few times and prints
// how long each call took. A tick that takes seconds points at chunk work.

import { readFile } from 'node:fs/promises';
import { WASI } from 'node:wasi';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const WASM = join(HERE, 'out', 'pumpkin_server.wasm');
const COUNT = Number(process.argv[2] || 6);

const wasi = new WASI({ version: 'preview1', args: [], env: {}, preopens: {} });
const { instance } = await WebAssembly.instantiate(await readFile(WASM), wasi.getImportObject());
wasi.initialize(instance);
const x = instance.exports;

let at = Date.now();
const booted = x.pw_boot();
console.log('pw_boot -> ' + booted + ' in ' + (Date.now() - at) + ' ms');
if (booted !== 0) process.exit(1);

for (let i = 0; i < COUNT; i += 1) {
  at = Date.now();
  const bytes = x.pw_tick();
  const took = Date.now() - at;
  console.log('pw_tick #' + (i + 1) + ' -> ' + bytes + 'B in ' + took + ' ms');
  await new Promise((done) => setTimeout(done, 60));
}
