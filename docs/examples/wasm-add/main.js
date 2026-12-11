// Glue file for the WASM Add example. The game runs this file.
// The game sets window.__mcWasm* values before it runs this file.
//   window.__mcWasmImports  the imports object for the .wasm file
//   window.__mcWasmBytes    the raw .wasm bytes
//   window.__mcHostCall     hostCall(name, jsonText) -> jsonText
// This example does not call the host from the .wasm file. It only
// calls the exported add(a, b) function from the .wasm file.

const imports = window.__mcWasmImports;
const bytes = window.__mcWasmBytes;

let wasm = null;
async function start() {
  if (!wasm) {
    const { instance } = await WebAssembly.instantiate(bytes, imports);
    wasm = instance.exports;
  }
  return wasm;
}

export async function activate(api) {
  const core = await start();
  const answer = core.add(20, 22);
  api.log('wasm-add: add(20, 22) = ' + answer);
  api.onWorldStart(() => {
    api.chat('WASM Add: 20 + 22 = ' + answer);
  });
}
