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
// The LOD Levels example ships as one multi-language zip pack:
//   manifest.json, main.js (JS glue), lod_core.wasm (Rust),
//   python/lod_plan.py (Python), kotlin/LodPlan.kt (Kotlin source).
// The Rust builds with rustc when present; otherwise the checked-in
// lod_core.wasm is packed. The wasm-add pack above is untouched.
const lodDir = join(srcDir, 'lod-levels');
const lodWasmPath = join(lodDir, 'lod_core.wasm');
if (existsSync(join(lodDir, 'rust', 'lod_core.rs'))) {
  const rustc = spawnSync('rustc', ['--version'], { encoding: 'utf8' });
  if (rustc.status === 0) {
    try {
      execFileSync('rustc', [
        '--target', 'wasm32-unknown-unknown',
        '--crate-type', 'cdylib',
        '-O', '-C', 'panic=abort', '-C', 'strip=symbols',
        join(lodDir, 'rust', 'lod_core.rs'),
        '-o', lodWasmPath,
      ], { stdio: 'inherit' });
      console.log('built docs/examples/lod-levels/lod_core.wasm with Rust');
    } catch (e) {
      console.warn('rustc build failed (' + (e && e.message ? e.message : e) + '); packing the checked-in wasm');
    }
  }
}

const lodWasm = readFileSync(lodWasmPath);
if (lodWasm[0] !== 0x00 || lodWasm[1] !== 0x61 || lodWasm[2] !== 0x73 || lodWasm[3] !== 0x6d) {
  console.error('docs/examples/lod-levels/lod_core.wasm does not start with the wasm header (\\0asm)');
  process.exit(1);
}

const lodZip = zipStored(new Map([
  ['manifest.json', new Uint8Array(readFileSync(join(lodDir, 'manifest.json')))],
  ['main.js', new Uint8Array(readFileSync(join(lodDir, 'main.js')))],
  ['lod_core.wasm', new Uint8Array(lodWasm)],
  ['python/lod_plan.py', new Uint8Array(readFileSync(join(lodDir, 'python', 'lod_plan.py')))],
  ['kotlin/LodPlan.kt', new Uint8Array(readFileSync(join(lodDir, 'kotlin', 'LodPlan.kt')))],
]));
writeFileSync(join(outDir, 'lod-levels.zip'), lodZip);
console.log('wrote site-wasm/examples/lod-levels.zip (' + lodZip.length + ' bytes, stored)');

// The Raytracer and Terrain RT examples ship the same way: Rust core
// rebuilt with rustc when present, checked-in wasm packed otherwise.
function packZip(dirName, wasmName, entries, outName) {
  const dir = join(srcDir, dirName);
  const wasmPath = join(dir, wasmName);
  const rsFiles = entries.filter(([n]) => n.endsWith('.rs'));
  if (rsFiles.length && existsSync(join(dir, rsFiles[0][0]))) {
    const rustc = spawnSync('rustc', ['--version'], { encoding: 'utf8' });
    if (rustc.status === 0) {
      try {
        execFileSync('rustc', [
          '--target', 'wasm32-unknown-unknown',
          '--crate-type', 'cdylib',
          '-O', '-C', 'panic=abort', '-C', 'strip=symbols',
          join(dir, rsFiles[0][0]),
          '-o', wasmPath,
        ], { stdio: 'inherit' });
        console.log('built ' + dirName + '/' + wasmName + ' with Rust');
      } catch (e) {
        console.warn('rustc build failed for ' + dirName + ' (' + (e && e.message ? e.message : e) + '); packing the checked-in wasm');
      }
    }
  }
  const wasm = readFileSync(wasmPath);
  if (wasm[0] !== 0x00 || wasm[1] !== 0x61 || wasm[2] !== 0x73 || wasm[3] !== 0x6d) {
    console.error(dirName + '/' + wasmName + ' does not start with the wasm header (\\0asm)');
    process.exit(1);
  }
  const map = new Map();
  for (const [name, rel] of entries) {
    map.set(name, new Uint8Array(name === wasmName ? wasm : readFileSync(join(dir, rel))));
  }
  const zip = zipStored(map);
  writeFileSync(join(outDir, outName), zip);
  console.log('wrote site-wasm/examples/' + outName + ' (' + zip.length + ' bytes, stored)');
}

packZip('raytracer', 'rt_core.wasm', [
  ['manifest.json', 'manifest.json'],
  ['main.js', 'main.js'],
  ['rt_core.wasm', 'rt_core.wasm'],
  ['rust/rt_core.rs', 'rust/rt_core.rs'],
  ['python/rt_plan.py', 'python/rt_plan.py'],
  ['kotlin/RtPlan.kt', 'kotlin/RtPlan.kt'],
], 'raytracer.zip');

packZip('terrain-rt', 'terrain_rt_core.wasm', [
  ['manifest.json', 'manifest.json'],
  ['main.js', 'main.js'],
  ['terrain_rt_core.wasm', 'terrain_rt_core.wasm'],
  ['rust/terrain_rt_core.rs', 'rust/terrain_rt_core.rs'],
  ['python/terrain_plan.py', 'python/terrain_plan.py'],
  ['kotlin/TerrainPlan.kt', 'kotlin/TerrainPlan.kt'],
], 'terrain-rt.zip');
