// build-wasm.mjs — assemble app/mcrs/mcrs.wat into app/mcrs/pkg/mcrs_core.wasm.
//
// RUNS INSIDE execute_js (not node, not the browser page): the agent worker
// provides the global `fs` (workspace filesystem) and esm.sh access, and
// binaryen's WAT parser runs fine there (wabt's JS glue does not).
// Invoke from execute_js (the agent worker has global `fs` + esm.sh access):
//   const code = await fs.readTextFile("tools/build-wasm.mjs");
//   const AsyncFunction = Object.getPrototypeOf(async function(){}).constructor;
//   return await new AsyncFunction("fs", code)(fs);
//
// Steps: read mcrs.wat -> binaryen parseText -> validate -> emitBinary ->
// write pkg/mcrs_core.wasm. No optimization passes (exact f64 semantics).
const wat = await fs.readTextFile("app/mcrs/mcrs.wat");
const _bn = await import("https://esm.sh/binaryen@116.0.0");
const bn = _bn.default ?? _bn;
const mod = bn.parseText(wat);
if (!mod.validate()) throw new Error("mcrs.wat failed binaryen validation");
const required = ["memory", "mcrs_version", "mcrs_selftest", "seed_step", "noise_init",
  "sx_single", "sx_addgrid", "sx_perlin_region", "imp_octaves3d", "imp_octaves2d",
  "imp_populate2d", "imp_populate3d", "nz_simplex2",
  "nz_value3", "palette_unpack", "palette_unpack_fused", "palette_map_checked",
  "seed_chunk_bit24", "lights_compute"];
const missing = required.filter((e) => {
  try { return !mod.getExport(e); } catch { return true; }
});
if (missing.length) throw new Error("missing exports: " + missing.join(","));
const bin = mod.emitBinary();
await fs.writeFile("app/mcrs/pkg/mcrs_core.wasm", bin);
return "mcrs_core.wasm built: " + bin.length + " bytes";
