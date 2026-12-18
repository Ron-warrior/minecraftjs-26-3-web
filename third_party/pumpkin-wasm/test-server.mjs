// test-server.mjs — boots the real Pumpkin module in Node and talks Java protocol to it.
//
//   node tools/pumpkin-wasm/test-server.mjs
//
// The module targets wasm32-wasip1; Node provides WASI preview1. This harness
// sends a handshake and a status request, then prints Pumpkin's status JSON, so
// the player pipe can be checked without a browser.

import { readFile } from 'node:fs/promises';
import { WASI } from 'node:wasi';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const WASM = join(HERE, 'out', 'pumpkin_server.wasm');

const wasi = new WASI({ version: 'preview1', args: [], env: {}, preopens: {} });
const module = await WebAssembly.compile(await readFile(WASM));
const instance = await WebAssembly.instantiate(module, wasi.getImportObject());
wasi.initialize(instance);
const x = instance.exports;

const varint = (value) => {
  const out = [];
  let v = value >>> 0;
  do {
    let byte = v & 0x7f;
    v >>>= 7;
    if (v) byte |= 0x80;
    out.push(byte);
  } while (v);
  return out;
};
const str = (text) => [...varint(text.length), ...new TextEncoder().encode(text)];
const readVarint = (bytes, at = 0) => {
  let value = 0;
  let shift = 0;
  let i = at;
  for (;;) {
    const byte = bytes[i++];
    value |= (byte & 0x7f) << shift;
    if (!(byte & 0x80)) return { value, next: i };
    shift += 7;
  }
};

const started = Date.now();
console.log('boot:', x.pw_boot(), 'in', Date.now() - started, 'ms');
console.log('connect:', x.pw_connect());

function feed(body) {
  const ptr = x.pw_alloc(body.length);
  new Uint8Array(x.memory.buffer).set(body, ptr);
  const n = x.pw_feed(ptr, body.length);
  if (n <= 0) return new Uint8Array(0);
  const base = x.pw_out_ptr();
  return new Uint8Array(x.memory.buffer).slice(base, base + n);
}

const handshake = [0x00, ...varint(777), ...str('localhost'), 0x63, 0xdd, 0x01];
console.log('handshake bytes out:', feed(Uint8Array.from(handshake)).length);

const reply = feed(Uint8Array.from([0x00]));
console.log('status reply bytes:', reply.length);
if (reply.length) {
  const length = readVarint(reply);
  const id = readVarint(reply, length.next);
  const text = new TextDecoder().decode(reply.slice(id.next, length.next + length.value));
  console.log('packet id:', id.value);
  console.log('status json:', text.slice(0, 300));
}
