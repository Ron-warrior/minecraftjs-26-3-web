// build-wasm.mjs — assemble app/mcrs/mcrs.wat into app/mcrs/pkg/mcrs_core.wasm.
//
//   node tools/build-wasm.mjs
//
// Uses binaryen's WAT parser. The npm package is used when it is installed
// (`npm install --no-save binaryen@116`), otherwise the esm.sh build is
// imported, which also works from the agent worker (global `fs`).
//
// Steps: read mcrs.wat -> binaryen parseText -> validate -> emitBinary ->
// write pkg/mcrs_core.wasm. No optimization passes (exact f64 semantics).
const hasNodeFs = !(globalThis.fs && typeof globalThis.fs.readTextFile === 'function');
let wat, writeBin;
if (hasNodeFs) {
  const nfs = await import('node:fs/promises');
  wat = await nfs.readFile('app/mcrs/mcrs.wat', 'utf8');
  writeBin = (bin) => nfs.writeFile('app/mcrs/pkg/mcrs_core.wasm', bin);
} else {
  wat = await globalThis.fs.readTextFile('app/mcrs/mcrs.wat');
  writeBin = (bin) => globalThis.fs.writeFile('app/mcrs/pkg/mcrs_core.wasm', bin);
}
let _bn = null;
try { _bn = await import('binaryen'); } catch { _bn = await import('https://esm.sh/binaryen@116.0.0'); }
const bn = _bn.default ?? _bn;
const mod = bn.parseText(wat);
if (!mod.validate()) throw new Error('mcrs.wat failed binaryen validation');
const required = ['memory', 'mcrs_version', 'mcrs_selftest', 'seed_step', 'noise_init',
  'sx_single', 'sx_addgrid', 'sx_perlin_region', 'imp_octaves3d', 'imp_octaves2d',
  'imp_populate2d', 'imp_populate3d', 'nz_simplex2',
  'nz_value3', 'palette_unpack', 'palette_unpack_fused', 'palette_map_checked',
  'seed_chunk_bit24', 'lights_compute',
  'd263_version', 'd263_setup', 'd263_chunk', 'd263_grid', 'd263_fuzz'];
const missing = required.filter((e) => {
  try { return !mod.getExport(e); } catch { return true; }
});
if (missing.length) throw new Error('missing exports: ' + missing.join(','));
const bin = mod.emitBinary();
await writeBin(bin);
console.log('mcrs_core.wasm built: ' + bin.length + ' bytes');
