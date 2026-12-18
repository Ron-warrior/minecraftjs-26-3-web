#!/usr/bin/env node
// Pumpkin -> WASM patcher.
//
// Copies a pinned Pumpkin tree, grafts the compat layer and this repo's WASM
// wrapper crate into it, builds for wasm32-unknown-unknown, and writes the
// module to app/pumpkin/pumpkin_core.wasm.
//
//   node tools/pumpkin-wasm/build.mjs            # clone if needed, patch, build
//   node tools/pumpkin-wasm/build.mjs --no-build # only clone + patch
//
// The compat layer is the set of edits below. Each one is idempotent, so the
// patcher can run again on the same tree.

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync, copyFileSync, readdirSync, statSync, rmSync, cpSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '../..');           // repo root (gravrust-26.3)
const PUMPKIN_TAG = '0.2.2+26.3-26.60';        // the 26.3 release: protocol 777
const PUMPKIN_REPO = 'https://github.com/Pumpkin-MC/Pumpkin.git';
// Build inputs are big and disposable: keep them under the tool, not in the tree.
const SRC = join(HERE, '.build', 'pumpkin');   // pristine clone
const TREE = join(HERE, '.build', 'tree');     // patched build tree
const CRATE_NAME = 'pumpkin-wasm-tab';
const SERVER_CRATE = 'pumpkin-wasm-server';   // starts the real Pumpkin server
const OUT_DIR = join(HERE, 'out');
const TARGET = 'wasm32-unknown-unknown';
// The real server needs a runtime with timers, which only wasip1 gives us.
const SERVER_TARGET = 'wasm32-wasip1';

const log = (m) => console.log('[pumpkin-wasm] ' + m);
const args = new Set(process.argv.slice(2));

function run(cmd, cmdArgs, opts = {}) {
  log('$ ' + cmd + ' ' + cmdArgs.join(' '));
  return execFileSync(cmd, cmdArgs, { stdio: 'inherit', ...opts });
}

// ---------------------------------------------------------------- 1. source

function ensureSource() {
  if (!existsSync(join(SRC, 'Cargo.toml'))) {
    mkdirSync(dirname(SRC), { recursive: true });
    log('cloning Pumpkin ' + PUMPKIN_TAG);
    run('git', ['clone', '--depth', '1', '--branch', PUMPKIN_TAG, PUMPKIN_REPO, SRC]);
  } else {
    log('using existing clone at ' + SRC);
  }
}

// ---------------------------------------------------------------- 2. copy

// Keep an existing tree so cargo's cache survives; only the grafted crate is
// refreshed. A full re-copy costs several gigabytes of build output for nothing.
function freshTree() {
  if (existsSync(join(TREE, 'Cargo.toml'))) {
    log('reusing patched tree at ' + TREE);
    return;
  }
  mkdirSync(TREE, { recursive: true });
  cpSync(SRC, TREE, {
    recursive: true,
    filter: (p) => !p.includes(`${'\\'}target${'\\'}`) && !p.endsWith('/target'),
  });
  log('copied Pumpkin to ' + TREE);
}

// ---------------------------------------------------------------- 3. compat layer

// Edit a Cargo.toml only if the edit is not there yet.
function addDependencyLine(manifestPath, line, section = '[dependencies]') {
  const text = readFileSync(manifestPath, 'utf8');
  if (text.includes(line.trim())) return false;
  const at = text.indexOf(section);
  if (at === -1) throw new Error('no ' + section + ' in ' + manifestPath);
  const insert = at + section.length;
  writeFileSync(manifestPath, text.slice(0, insert) + '\n' + line + text.slice(insert));
  return true;
}

function applyCompatLayer() {
  const edits = [];

  // (a) Entropy. wasm32-unknown-unknown has no RNG, so getrandom and uuid have
  // to be pointed at the browser's crypto.getRandomValues. The wrapper crate
  // asks for those features, and Cargo unifies them across the whole graph, so
  // no Pumpkin manifest is edited for this. (Editing pumpkin-protocol's own
  // Cargo.toml would collide with its existing `uuid.workspace` key.)

  // (b) The compat layer: stub crates for the native-only subsystems (HTTP,
  // TLS, filesystem events, native plugins) plus the recorded source patches.
  cpSync(join(HERE, 'compat'), join(TREE, 'compat'), { recursive: true });
  edits.push('compat crates');

  // The patch file is a plain diff of the pristine clone against the patched
  // tree, so every source edit lives in one reviewable place. `--forward` makes
  // a second run a no-op instead of applying an edit twice.
  const patchFile = join(HERE, 'compat', 'pumpkin.patch');
  if (existsSync(patchFile)) {
    // `git apply` compares the CRLF bytes as they are. GNU patch on Windows
    // rejects the same patch with "different line endings".
    const gitApply = (extra) =>
      spawnSync('git', ['apply', '-p1', '--whitespace=nowarn', ...extra, patchFile], {
        cwd: TREE,
        stdio: 'pipe',
        encoding: 'utf8',
      });
    const res = gitApply([]);
    if (res.status === 0) {
      edits.push('source patches');
    } else {
      // A second run finds every hunk already applied.
      const applied = gitApply(['--reverse', '--check']);
      if (applied.status !== 0) {
        throw new Error('pumpkin.patch failed: ' + (res.stderr || res.error || 'unknown error'));
      }
    }
  }

  // (c) The wrapper crate, grafted in as a workspace member.
  const graft = join(TREE, 'crates', CRATE_NAME);
  rmSync(graft, { recursive: true, force: true });
  cpSync(join(HERE, 'crate'), graft, { recursive: true });
  edits.push('wrapper crate ' + CRATE_NAME);

  const workspace = join(TREE, 'Cargo.toml');
  const text = readFileSync(workspace, 'utf8');
  if (!text.includes(`crates/${CRATE_NAME}`)) {
    // Keep whatever line ending the manifest already uses (CRLF on Windows).
    const next = text.replace(/members\s*=\s*\[\r?\n/, (m) => m + `    "crates/${CRATE_NAME}",` + (m.endsWith('\r\n') ? '\r\n' : '\n'));
    if (next === text) throw new Error('could not add the crate to the workspace members');
    writeFileSync(workspace, next);
    edits.push('workspace member');
  }

  log('compat layer: ' + (edits.length ? edits.join(', ') : 'already applied'));

  // (d) The server graft: the crate that starts the real Pumpkin server.
  const graftServer = join(TREE, 'crates', SERVER_CRATE);
  rmSync(graftServer, { recursive: true, force: true });
  cpSync(join(HERE, 'server'), graftServer, { recursive: true });
  const textAfterGraft = readFileSync(workspace, 'utf8');
  if (!textAfterGraft.includes(`crates/${SERVER_CRATE}`)) {
    const next = textAfterGraft.replace(/members\s*=\s*\[\r?\n/, (m) =>
      m + `    "crates/${SERVER_CRATE}",` + (m.endsWith('\r\n') ? '\r\n' : '\n'));
    if (next === textAfterGraft) throw new Error('could not add the server crate to the workspace members');
    writeFileSync(workspace, next);
    edits.push('server crate');
  }
}

// ---------------------------------------------------------------- 4. build

function build() {
  const wasmDir = join(TREE, 'target', TARGET, 'release');
  const wasm = join(wasmDir, 'pumpkin_wasm_tab.wasm');
  run('cargo', ['build', '--release', '--target', TARGET, '-p', CRATE_NAME], {
    cwd: TREE,
    env: {
      ...process.env,
      // getrandom selects its backend through this cfg, not a feature.
      RUSTFLAGS: '--cfg getrandom_backend="wasm_js"',
    },
  });
  if (!existsSync(wasm)) throw new Error('build finished but ' + wasm + ' is missing');
  mkdirSync(OUT_DIR, { recursive: true });
  copyFileSync(wasm, join(OUT_DIR, 'pumpkin_core.wasm'));
  // The page loads the module from inside client/, so ship a copy next to it.
  // This keeps the URL independent of which folder the static server exposes.
  const clientCopy = join(ROOT, 'client', 'pumpkin');
  mkdirSync(clientCopy, { recursive: true });
  copyFileSync(wasm, join(clientCopy, 'pumpkin_core.wasm'));
  const kb = Math.round(statSync(join(OUT_DIR, 'pumpkin_core.wasm')).size / 1024);
  log(`wrote tools/pumpkin-wasm/out/pumpkin_core.wasm (${kb} KB)`);
}

function buildServer() {
  const wasm = join(TREE, 'target', SERVER_TARGET, 'release', 'pumpkin_wasm_server.wasm');
  run('cargo', ['build', '--release', '--target', SERVER_TARGET, '-p', SERVER_CRATE], { cwd: TREE });
  if (!existsSync(wasm)) throw new Error('build finished but ' + wasm + ' is missing');
  mkdirSync(OUT_DIR, { recursive: true });
  copyFileSync(wasm, join(OUT_DIR, 'pumpkin_server.wasm'));
  // The page loads the module from inside client/, as parts only: one 55 MB
  // file is over the host limit, and shipping both would double the upload.
  const clientCopy = join(ROOT, 'client', 'pumpkin');
  rmSync(join(clientCopy, 'pumpkin_server.wasm'), { force: true });
  rmSync(join(clientCopy, 'pumpkin_core.wasm'), { force: true });
  mkdirSync(clientCopy, { recursive: true });

  // Cloudflare serves at most 25 MB per file, so the page gets the module as
  // parts and joins them before compiling. One manifest lists the parts.
  const partDir = join(clientCopy, 'parts');
  rmSync(partDir, { recursive: true, force: true });
  mkdirSync(partDir, { recursive: true });
  const bytes = readFileSync(wasm);
  const PART = 20 * 1024 * 1024;
  const parts = [];
  for (let at = 0, i = 0; at < bytes.length; at += PART, i += 1) {
    const slice = bytes.subarray(at, Math.min(at + PART, bytes.length));
    // The manifest name is the path under the parts.json folder, so the page
    // resolves it straight: /pumpkin/parts + /server-0.bin.
    const name = `parts/server-${i}.bin`;
    writeFileSync(join(clientCopy, name), slice);
    parts.push({ name, size: slice.length });
  }
  writeFileSync(
    join(clientCopy, 'parts.json'),
        JSON.stringify({ total: bytes.length, parts }, null, 2) + String.fromCharCode(10),
  );
  const mb = (statSync(join(OUT_DIR, 'pumpkin_server.wasm')).size / (1024 * 1024)).toFixed(1);
  log(`wrote out/pumpkin_server.wasm and client/pumpkin/pumpkin_server.wasm (${mb} MB)`);
}

// ---------------------------------------------------------------- main

// A patched tree is a full copy, so the pristine clone is only needed when the
// tree is missing. This keeps a rebuild from costing another 250 MB of source.
if (!existsSync(join(TREE, 'Cargo.toml'))) {
  ensureSource();
  freshTree();
} else {
  log('reusing patched tree at ' + TREE);
}
applyCompatLayer();
if (!args.has('--no-build')) build();
if (args.has('--server')) buildServer();
