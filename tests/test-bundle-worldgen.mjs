// Verify the checked-in worker bundle (gen-bundle.js) generates the same
// chunks as worldgen.js for the same seed. The bundle is an IIFE that installs
// self.onmessage; this harness plays the worker role in Node.
import fs from 'node:fs';
import { createGenerator } from '../app/js/local/worldgen.js';

function hashSections(secs) {
  let h = 2166136261 >>> 0;
  for (let s = 0; s < 16; s++) {
    const a = secs[s];
    if (!a) { h ^= 0x9e3779b9; h = Math.imul(h, 16777619) >>> 0; continue; }
    for (let i = 0; i < 4096; i++) { h ^= a[i]; h = Math.imul(h, 16777619) >>> 0; }
  }
  return h;
}

const coords = [[-5, -12], [-4, -12], [-6, -11], [0, -5], [3, 7], [-8, -8], [8, 8]];
const expected = new Map();
{
  const gen = createGenerator(42, {});
  for (const [cx, cz] of coords) expected.set(cx + ',' + cz, hashSections(gen.genChunk(cx, cz).sections));
}

const pending = new Map();
const results = new Map();
let resolveDone;
const done = new Promise((r) => { resolveDone = r; });

globalThis.self = {
  postMessage(msg) {
    if (msg.type === 'ready') {
      for (const [cx, cz] of coords) {
        self.onmessage({ data: { type: 'gen', cx, cz, dim: 0, token: cx + ',' + cz, fast: false } });
      }
    } else if (msg.type === 'chunk') {
      const key = msg.cx + ',' + msg.cz;
      if (msg.error) results.set(key, 'ERROR ' + msg.error);
      else results.set(key, hashSections(msg.sections));
      if (results.size === coords.length) resolveDone();
    }
  },
};

await import('../app/js/local/gen-bundle.js');
self.onmessage({ data: { type: 'init', seed: 42 } });
await Promise.race([done, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout waiting for chunks')), 60000))]);

let bad = 0;
for (const [cx, cz] of coords) {
  const key = cx + ',' + cz;
  const want = expected.get(key);
  const got = results.get(key);
  if (got !== want) { bad++; console.log('MISMATCH', key, 'source', want, 'bundle', got); }
  else console.log('ok', key, got);
}
console.log(bad ? `FAIL: ${bad} chunk(s) differ` : `PASS: ${coords.length} chunks identical (seed 42)`);
process.exit(bad ? 1 : 0);
