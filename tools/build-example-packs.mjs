// Build the three working example packs for the docs site.
//
//   docs/examples/hello-js.js       -> site-wasm/examples/hello-js.js
//   docs/examples/hello-python.py   -> site-wasm/examples/hello-python.py
//   docs/examples/wasm-add/         -> site-wasm/examples/wasm-add.zip
//                                      (manifest.json, main.js, main.wasm)
//
// The WASM bytes come from docs/examples/wasm-add/build_wasm.py.
// Run that script first, or this script runs it for you when
// main.wasm is missing. Python 3 is the only need for that step.
//
// Run: node tools/build-example-packs.mjs
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { zipStored } from '../app/js/modules/zip.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const srcDir = join(root, 'docs', 'examples');
const wasmDir = join(srcDir, 'wasm-add');
const outDir = join(root, 'site-wasm', 'examples');

mkdirSync(outDir, { recursive: true });

// JavaScript and Python examples ship as-is. The game reads the
// manifest from the first line, so no pack step is needed.
for (const name of ['hello-js.js', 'hello-python.py']) {
  const bytes = readFileSync(join(srcDir, name));
  writeFileSync(join(outDir, name), bytes);
  console.log('wrote site-wasm/examples/' + name + ' (' + bytes.length + ' bytes)');
}

// The WASM example ships as one zip pack.
const wasmPath = join(wasmDir, 'main.wasm');
if (!existsSync(wasmPath)) {
  const python = spawnSync('python3', ['--version'], { encoding: 'utf8' });
  if (python.status !== 0) {
    console.error('main.wasm is missing and python3 was not found. Install Python 3, then run:');
    console.error('  python3 docs/examples/wasm-add/build_wasm.py');
    process.exit(1);
  }
  execFileSync('python3', [join(wasmDir, 'build_wasm.py')], { stdio: 'inherit' });
}

const manifest = readFileSync(join(wasmDir, 'manifest.json'));
const glue = readFileSync(join(wasmDir, 'main.js'));
const wasm = readFileSync(wasmPath);
if (wasm[0] !== 0x00 || wasm[1] !== 0x61 || wasm[2] !== 0x73 || wasm[3] !== 0x6d) {
  console.error('docs/examples/wasm-add/main.wasm does not start with the wasm header (\\0asm)');
  process.exit(1);
}

const zip = zipStored(new Map([
  ['manifest.json', new Uint8Array(manifest)],
  ['main.js', new Uint8Array(glue)],
  ['main.wasm', new Uint8Array(wasm)],
]));
writeFileSync(join(outDir, 'wasm-add.zip'), zip);
console.log('wrote site-wasm/examples/wasm-add.zip (' + zip.length + ' bytes, stored)');
