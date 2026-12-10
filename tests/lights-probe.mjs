// lights-probe.mjs — poke wasm exports directly.
const bytes = await fs.readFile("app/mcrs/pkg/mcrs_core.wasm");
const { instance } = await WebAssembly.instantiate(bytes, {});
const E = instance.exports, mem = E.memory;
const U8 = () => new Uint8Array(mem.buffer);
const F64 = () => new Float64Array(mem.buffer);
const out = { selftest: "0x" + E.mcrs_selftest().toString(16) };
// bit 11 vector: noise_init(555) then imp_populate2d -> out[0], out[5]
E.noise_init(555n, 2240, 2752);
const rc = E.imp_populate2d(2240, F64()[2752 >> 3], F64()[2760 >> 3], F64()[2768 >> 3],
  3328, 7.5, -3.25, 3, 2, 0.0625, 0.0625, 4.0);
out.bit11 = { rc, c0: F64()[3328 >> 3], c5: F64()[3368 >> 3] };
// bit 18 vector: zero everything, call lights, read sky ends + a middle byte
for (let i = 0; i < 32768; i++) new Uint32Array(mem.buffer)[(1048576 >> 2) + i] = 0;
for (let i = 0; i < 1024; i++) {
  new Uint32Array(mem.buffer)[(1179648 >> 2) + i] = 0;
  new Uint32Array(mem.buffer)[(1183744 >> 2) + i] = 0;
  new Uint32Array(mem.buffer)[(1187840 >> 2) + i] = 0;
}
const r = E.lights_compute(1048576, 1179648, 1183744, 1187840, 1191936, 1224704, 1257472);
out.bit18 = { r, sky0: U8()[1191936], sky1: U8()[1191937], skyLast: U8()[1224703], blk0: U8()[1224704], blkLast: U8()[1257471] };
return out;
