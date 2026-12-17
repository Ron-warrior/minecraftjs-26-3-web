// build-rust.mjs — build the Rust core crate (rustcore/) to
// app/mcrs/pkg/mcjs_core.wasm.
//
//   node tools/build-rust.mjs
//
// This is the primary core. The hand-written WAT core
// (app/mcrs/mcrs.wat -> pkg/mcrs_core.wasm, see tools/build-wasm.mjs) stays
// as the fallback: loader.js loads mcjs_core.wasm first and falls back to
// mcrs_core.wasm, then to the JS twin.
//
// The toolchain is NOT committed. If rustc/cargo are missing, this installs
// rustup into $HOME (minimal profile, rustc 1.100.1, wasm32-unknown-unknown)
// and then builds. Nothing outside $HOME and rustcore/target is written.
//
// The crate is a plain cdylib with `extern "C"` exports and no wasm-bindgen,
// so the browser instantiates it with a bare WebAssembly.instantiate({}).
// rustcore/.cargo/config.toml sets --initial-memory=32 MiB, because the 26.3
// density bridge writes its tables at absolute offsets from 6.25 MiB.
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const ROOT = process.cwd();
const CRATE = path.join(ROOT, 'rustcore');
const OUT = path.join(ROOT, 'app/mcrs/pkg/mcjs_core.wasm');
const TARGET = 'wasm32-unknown-unknown';
const TOOLCHAIN = '1.100.1';

const env = { ...process.env };
env.PATH = [
  path.join(os.homedir(), '.cargo/bin'),
  env.PATH || '',
].join(path.delimiter);
env.CARGO_HOME = env.CARGO_HOME || path.join(os.homedir(), '.cargo');
env.RUSTUP_HOME = env.RUSTUP_HOME || path.join(os.homedir(), '.rustup');

const has = (cmd) => spawnSync(cmd, ['--version'], { env, stdio: 'ignore' }).status === 0;

function installToolchain() {
  const script = '/tmp/mcjs-rustup-init.sh';
  console.log('[rust] installing the Rust toolchain into ' + os.homedir() + ' (one time)');
  execFileSync('curl', ['--proto', '=https', '--tlsv1.2', '-sSf', 'https://sh.rustup.rs', '-o', script],
    { env, stdio: 'inherit' });
  execFileSync('sh', [script, '-y', '--profile', 'minimal', '--default-toolchain', TOOLCHAIN,
    '--target', TARGET, '--no-modify-path'], { env, stdio: 'inherit' });
}

if (!has('cargo') || !has('rustc')) installToolchain();
if (!has('cargo')) throw new Error('[rust] cargo is still missing after the install');

// The target is installed by the rustup command above; add it if an older
// toolchain was already present.
if (spawnSync('rustc', ['--print', 'target-list'], { env, encoding: 'utf8' }).stdout
  .includes(TARGET)) {
  spawnSync('rustup', ['target', 'add', TARGET], { env, stdio: 'ignore' });
}

// WebAssembly SIMD128: needed by the vectorised d263/terrain kernels.
// RUSTFLAGS replaces rustcore/.cargo/config.toml's rustflags, so the memory
// link arguments from that file must be repeated here.
// Keep the flags here so `node tools/build-rust.mjs` stays one command.
env.RUSTFLAGS = [
  env.RUSTFLAGS || '',
  '-C target-feature=+simd128',
  '-C link-arg=--initial-memory=58720256',
  '-C link-arg=--max-memory=536870912',
].join(' ').trim();
console.log('[rust] cargo build --release --target ' + TARGET);
const build = spawnSync('cargo', ['build', '--release', '--target', TARGET], {
  cwd: CRATE, env, stdio: 'inherit',
});
if (build.status !== 0) throw new Error('[rust] cargo build failed (' + build.status + ')');

const wasm = path.join(CRATE, 'target', TARGET, 'release/mcjs_core.wasm');
if (!fs.existsSync(wasm)) throw new Error('[rust] build produced no wasm at ' + wasm);
const bytes = fs.readFileSync(wasm);
// Same memory/export contract the loader checks (see app/mcrs/loader.js).
const mod = new WebAssembly.Module(bytes);
const exp = WebAssembly.Module.exports(mod).map((e) => e.name);
for (const need of ['memory', 'mcrs_version', 'mcrs_selftest', 'd263_setup', 'd263_chunk',
  'd263_grid', 'd263_biome', 'sx_perlin_region', 'imp_octaves3d', 'nz_simplex2',
  'seed_chunk_bit24', 'lights_compute']) {
  if (!exp.includes(need)) throw new Error('[rust] missing export ' + need);
}
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, bytes);
console.log('[rust] wrote app/mcrs/pkg/mcjs_core.wasm (' + bytes.length + ' bytes, ' +
  exp.length + ' exports)');
