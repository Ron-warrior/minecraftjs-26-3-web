// WebAssembly host for wasm modules. Pure: no game imports.
//
// Pack shape (see module-types.js): a zip with manifest.json, the .wasm
// binary (manifest.entry, default main.wasm) and a JS glue file
// (manifest.main, default main.js). The glue imports the .wasm, builds the
// import object, and exports activate(api) / mc_activate(api) for the host,
// exactly like a plain JS module.
//
//   import wasmBytes from './main.wasm'   (or fetch + instantiate)
//   import { instantiate } from '.../wasm-host.js'  (pack authors bundle this
//                                                    or the page provides it)
//
// This file provides:
//   instantiate(bytes, {imports, bridge}) -> {instance, exports, call(fn,...)}
//     Merges caller imports with: env.memory (only when the module imports
//     memory and does not export its own), env.hostCall (the string ABI
//     below), and wasi_snapshot_preview1 stubs. Rust targets currently in
//     use (wasm32-unknown-unknown) need no WASI; cdylib builds that import
//     wasi_snapshot_preview1 still load, with minimal stubs.
//   loadWasmPack(files, manifest, bridge) -> {activate, call, dispose}
//     Instantiates manifest.entry from files (Map<path, Uint8Array>), then
//     evaluates the glue JS (manifest.main) as an ES module. The glue gets
//     window.__mcWasmImports (imports object), window.__mcWasmBytes, and
//     window.__mcHostCall(name, json) -> json. After evaluation it must
//     export activate(api) or mc_activate(api); loadWasmPack registers the
//     glue exports on the bridge and returns an activate() that calls it.
//
// hostCall ABI (strings in, strings out, through memory when the wasm
// itself calls it):  hostCall(name: string, json: string) -> string
//   The glue wraps this for the wasm core. A raw wasm that imports
//   env.hostCall directly must use the ptr/len form provided by
//   makePtrHostCall below: hostCall(namePtr, nameLen, argPtr, argLen,
//   resultPtrPtr) -> status, writing a (ptr,len) pair for the JSON reply.
import { createBridge } from './bridge.js';

// ------------------------------------------------------------------ WASI

// Minimal wasi_snapshot_preview1 stubs. memory is read from the instance
// exports when present (the usual wasm32 case exports its own memory).
export function wasiStubs(exportsRef) {
  const mem = () => (exportsRef && exportsRef.memory) || null;
  const writeResult = (resultPtr, str) => {
    const m = mem();
    if (!m || !resultPtr) return 0;
    const bytes = new TextEncoder().encode(str);
    const dv = new DataView(m.buffer);
    // The glue owns allocation; here we only guarantee the (ptr,len) pair
    // fits. The wasm side that needs the full string should use ptr/len
    // hostCall form with its own buffer, see makePtrHostCall.
    try { dv.setUint32(resultPtr, 0, true); dv.setUint32(resultPtr + 4, bytes.length, true); } catch {}
    return 0;
  };

  return {
    proc_exit: (code) => { throw new Error('wasm proc_exit(' + code + ')'); },
    fd_write: () => 0,
    fd_read: () => 0,
    fd_close: () => 0,
    fd_seek: () => 0,
    fd_fdstat_get: () => 0,
    path_open: () => 0,
    environ_sizes_get: (_a, b) => { const m = mem(); if (m && b) new DataView(m.buffer).setUint32(b + 4, 0, true); return 0; },
    environ_get: () => 0,
    args_sizes_get: (_a, b) => { const m = mem(); if (m && b) new DataView(m.buffer).setUint32(b + 4, 0, true); return 0; },
    args_get: () => 0,
    clock_time_get: (_id, _prec, resultPtr) => {
      const m = mem();
      if (m && resultPtr) {
        const ns = BigInt(Math.round(performance.now() * 1e6));
        new DataView(m.buffer).setBigUint64(resultPtr, ns, true);
      }
      return 0;
    },
    random_get: (bufPtr, len) => {
      const m = mem();
      if (!m) return 0;
      const u8 = new Uint8Array(m.buffer, bufPtr, len);
      crypto.getRandomValues(u8);
      return 0;
    },
    sched_yield: () => 0,
    _writeResult: writeResult,
  };
}

// ------------------------------------------------------------------ imports

// Build the import object for a module. `exportsRef` is filled in after
// instantiation so stubs can reach the module memory. Extra caller imports
// win over stubs (caller-provided env.* or wasi_* names take precedence).
export function makeImports(extra = {}, bridge = null) {
  const exportsRef = {};
  const stubs = wasiStubs(exportsRef);
  const imports = {
    env: {
      memory: new WebAssembly.Memory({ initial: 256 }),
      hostCall: bridge ? (name, json) => bridge.hostCall(name, json) : (name) => JSON.stringify({ __error: 'no host handler: ' + name }),
      ...((extra && extra.env) || {}),
    },
    wasi_snapshot_preview1: { ...stubs, ...((extra && extra.wasi_snapshot_preview1) || {}) },
  };
  // Caller modules other than env/wasi (e.g. a custom namespace).
  for (const k of Object.keys(extra || {})) {
    if (k !== 'env' && k !== 'wasi_snapshot_preview1') imports[k] = extra[k];
  }
  return { imports, exportsRef };
}

// Ptr/len form of hostCall for a raw wasm core: reads name/args from memory,
// calls bridge.hostCall(name, jsonText), writes the reply into memory at a
// fresh offset (growing memory if needed), and stores (ptr,len) at
// resultPtrPtr. Returns 0 on success, 1 on error.
export function makePtrHostCall(memoryRef, bridge, scratch) {
  const dec = new TextDecoder();
  const enc = new TextEncoder();
  return async (namePtr, nameLen, argPtr, argLen, resultPtrPtr) => {
    try {
      const mem = memoryRef.memory;
      const name = dec.decode(new Uint8Array(mem.buffer, namePtr, nameLen));
      const argText = argLen ? dec.decode(new Uint8Array(mem.buffer, argPtr, argLen)) : '';
      const reply = await bridge.hostCall(name, argText || 'null');
      const bytes = enc.encode(reply);
      const at = (scratch.offset || 0) + 8;
      scratch.offset = at + bytes.length;
      const need = at + bytes.length;
      while (mem.buffer.byteLength < need) mem.grow(1);
      new Uint8Array(mem.buffer, at, bytes.length).set(bytes);
      const dv = new DataView(mem.buffer);
      dv.setUint32(resultPtrPtr, at, true);
      dv.setUint32(resultPtrPtr + 4, bytes.length, true);
      return 0;
    } catch {
      return 1;
    }
  };
}

// ------------------------------------------------------------------ load

// instantiate(bytes, {imports, bridge}) -> {instance, exports, memory, call, dispose}
export async function instantiate(bytes, opts = {}) {
  const bridge = opts.bridge || createBridge({ name: 'wasm' });
  const { imports, exportsRef } = makeImports(opts.imports || {}, bridge);
  const { instance } = await WebAssembly.instantiate(bytes, imports);
  Object.assign(exportsRef, instance.exports);
  // If the module exported its own memory, drop our placeholder import
  // shadow: point refs at the real one.
  const memory = instance.exports.memory || imports.env.memory;

  return {
    instance,
    exports: instance.exports,
    memory,
    bridge,
    async call(fnName, ...args) {
      const fn = instance.exports[fnName];
      if (typeof fn !== 'function') throw new Error('wasm: no such export: ' + fnName);
      return fn(...args);
    },
    dispose() {
      if (typeof opts.dispose === 'function') opts.dispose();
    },
  };
}

// Evaluate glue JS text as an ES module and return its exports.
// The glue may use the globals set by loadWasmPack; it must not import
// relative specifiers (there is no base URL for a blob module).
async function evalGlue(glueSource) {
  const url = URL.createObjectURL(new Blob([glueSource], { type: 'text/javascript' }));
  try { return await import(url); }
  finally { URL.revokeObjectURL(url); }
}

// loadWasmPack(files, manifest, bridge)
// files: Map<path, Uint8Array> from zip.js unzip().
// manifest: normalized (module-types.js). entry = wasm file, main = glue js.
export async function loadWasmPack(files, manifest, bridge) {
  const wasmName = manifest.entry || 'main.wasm';
  const glueName = manifest.main || 'main.js';
  const wasmBytes = files.get(wasmName);
  if (!wasmBytes) throw new Error(`wasm pack ${manifest.id}: missing ${wasmName}`);
  const glueBytes = files.get(glueName);
  if (!glueBytes) throw new Error(`wasm pack ${manifest.id}: missing glue file ${glueName}`);

  const host = bridge || createBridge({ name: manifest.id });
  const decoded = await instantiate(wasmBytes, { bridge: host });
  // Expose the ptr/len hostCall the glue can wire to env.hostCall if the
  // core imports it. Memory is now owned by the instance.
  const scratch = { offset: 0 };
  const ptrHostCall = makePtrHostCall(decoded.instance.exports, host, scratch);

  const prevImports = globalThis.__mcWasmImports;
  const prevBytes = globalThis.__mcWasmBytes;
  const prevCall = globalThis.__mcHostCall;
  globalThis.__mcWasmImports = { env: { memory: decoded.memory, hostCall: ptrHostCall }, wasi_snapshot_preview1: wasiStubs(decoded.instance.exports) };
  globalThis.__mcWasmBytes = wasmBytes;
  globalThis.__mcHostCall = (name, json) => host.hostCall(name, json);
  let glue;
  try {
    glue = await evalGlue(new TextDecoder().decode(glueBytes));
  } finally {
    globalThis.__mcWasmImports = prevImports;
    globalThis.__mcWasmBytes = prevBytes;
    globalThis.__mcHostCall = prevCall;
  }

  host.register(glue || {});
  const entry = (glue && (glue.activate || glue.mc_activate)) || null;

  return {
    instance: decoded.instance,
    exports: decoded.exports,
    memory: decoded.memory,
    bridge: host,
    async activate(api) {
      if (!entry) throw new Error(`wasm pack ${manifest.id}: glue exports no activate(api)`);
      return entry(api);
    },
    call: (fnName, ...args) => host.call(fnName, ...args),
    dispose() { decoded.dispose(); },
  };
}
