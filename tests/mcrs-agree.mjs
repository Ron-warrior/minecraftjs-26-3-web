// mcrs-agree.mjs — wasm-vs-twin agreement sweep for mcrs v2.
// Runs inside execute_js: eval via
//   const code = await fs.readTextFile("tests/mcrs-agree.mjs");
//   const AF = Object.getPrototypeOf(async function(){}).constructor;
//   return await new AF("fs", code)(fs);
// Compares every wasm export against the loader.js pure-JS twin on fixed
// vectors + randomized inputs (exact equality: Object.is for f64, === for
// ints/BigInts, byte equality for perms/arrays).
const twinSrc = await fs.readTextFile("app/mcrs/loader.js");
const tweaked = twinSrc.replace(/^export\s+/gm, "");
const twin = new Function(tweaked + "\nreturn { mcrsJs, runMcrsSelfTest };")();
const T = twin.mcrsJs;
// Rust core first, the WAT build as the fallback (same order as loader.js).
let bytes;
try { bytes = await fs.readFile("app/mcrs/pkg/mcjs_core.wasm"); }
catch { bytes = await fs.readFile("app/mcrs/pkg/mcrs_core.wasm"); }
const { instance } = await WebAssembly.instantiate(bytes, {});
const E = instance.exports, mem = instance.exports.memory;
let pass = 0, fail = 0;
const failed = [];
function chk(name, cond, extra) {
  if (cond) pass++;
  else { fail++; failed.push(name + (extra ? " :: " + extra : "")); }
}
// deterministic PRNG for test inputs (xorshift32, seed fixed)
let s = 0x12345678;
function rnd32() { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return s >>> 0; }
function rnd53() { return BigInt(rnd32()) * 2097152n + BigInt(rnd32() & 0x1fffff); }
const U8 = () => new Uint8Array(mem.buffer);
const U32 = () => new Uint32Array(mem.buffer);
const I32 = () => new Int32Array(mem.buffer);
const F64 = () => new Float64Array(mem.buffer);
const U64 = () => new BigUint64Array(mem.buffer);
// scratch areas (away from grad tables + data)
const B0 = 65536, B1 = 131072, B2 = 196608, B3 = 262144;
function u8set(ptr, arr) { U8().set(arr, ptr); }
function u8get(ptr, n) { return U8().slice(ptr, ptr + n); }

chk("version", E.mcrs_version() === 4, String(E.mcrs_version()));
chk("selftest", E.mcrs_selftest() === 0xfffff, "0x" + (E.mcrs_selftest() >>> 0).toString(16));

// ---- varint ----
for (let k = 0; k < 200; k++) {
  const v = k < 9 ? [0, 1, 127, 128, 300, 16384, 0x1fffff, 0xfffffff, 0xffffffff][k] : rnd32();
  const enc = T.varintEncodeU32(v);
  const n = E.varint_encode_u32(v >>> 0, B0);
  chk("varint-enc-" + v, n === enc.length && u8get(B0, n).join(",") === Array.from(enc).join(","));
  const dec = T.varintDecodeU32(enc);
  E.varint_decode_u32(B0, n, B1);
  const dv = U32()[B1 >> 2] | 0, m = E.varint_decode_u32(B0, n, B1);
  chk("varint-dec-" + v, !dec.error && m === dec.bytes && dv === dec.value);
  chk("varint-size-" + v, E.varint_size_u32(v >>> 0) >>> 0 === T.varintSizeU32(v));
}
chk("varint-trunc", E.varint_decode_u32(B0, 0, B1) === -1);

// ---- varlong ----
const VL = [0n, 1n, -1n, 63n, -64n, 300n, -300n, 1n << 53n, -(1n << 53n), 9223372036854775807n, -9223372036854775808n];
for (let k = 0; k < 120; k++) {
  const v = k < VL.length ? VL[k] : BigInt.asIntN(64, rnd53() * 99991n + BigInt(k));
  const enc = T.varlongEncodeU64(v);
  const n = E.varlong_encode_u64(v, B0);
  chk("varlong-enc-" + v, n === enc.length && u8get(B0, n).join(",") === Array.from(enc).join(","));
  const dec = T.varlongDecodeU64(enc);
  const m = E.varlong_decode_u64(B0, n, B1);
  chk("varlong-dec-" + v, !dec.error && m === dec.bytes && U64()[B1 >> 3] === BigInt.asUintN(64, dec.value));
  chk("varlong-size-" + v, E.varlong_size_i64(v) === T.varlongSizeI64(v));
}

// ---- java draws ----
function st64(ptr) { return U64()[ptr >> 3]; }
for (let k = 0; k < 100; k++) {
  const seed = BigInt.asUintN(64, rnd53() * 7919n + 1n);
  const sc = T.javaScramble(seed), wsc = E.java_scramble(seed);
  if (k === 0) chk("scramble", BigInt.asUintN(64, wsc) === sc, String(wsc) + " vs " + sc);
  let ts = sc, ws = wsc;
  for (const bits of [31, 16, 1, 30]) {
    const r = T.javaNext(ts, bits);
    const wv = E.java_next(ws, bits, B1);
    chk("java-next", wv === r.value && st64(B1) === r.state);
    ts = r.state; ws = st64(B1);
  }
  for (const bound of [1, 2, 16, 255, 256, 1000, 0x7fffffff, 0xffffffff]) {
    const r = T.javaNextBounded(ts, bound);
    const wv = E.java_next_bounded(ws, bound >>> 0, B1);
    const okV = r.error ? wv === -1 : wv === r.value;
    chk("java-bounded-" + bound, okV && (r.error || st64(B1) === r.state));
    if (!r.error) { ts = r.state; ws = st64(B1); }
  }
  const rf = T.javaNextFloat(ts), wf = E.java_next_float(ws, B1);
  chk("java-float", Object.is(wf, rf.value) && st64(B1) === rf.state, String(wf) + " vs " + rf.value);
  ts = rf.state; ws = st64(B1);
  const rd = T.javaNextDouble(ts), wd = E.java_next_double(ws, B1);
  chk("java-double", Object.is(wd, rd.value) && st64(B1) === rd.state);
  ts = rd.state; ws = st64(B1);
  const rl = T.javaNextLong(ts), wl = E.java_next_long(ws, B1);
  chk("java-long", BigInt.asUintN(64, wl) === rl.value && st64(B1) === rl.state);
  // chunk state
  const cx = (rnd32() | 0) % 2000000, cz = (rnd32() | 0) % 2000000;
  chk("chunk-state", BigInt.asUintN(64, E.java_chunk_state(seed, cx, cz)) === T.javaChunkState(seed, cx, cz));
}

// ---- seed pipeline ----
for (let k = 0; k < 100; k++) {
  const a = BigInt.asUintN(64, rnd53() + BigInt(k)), b = BigInt.asUintN(64, rnd53() * 3n);
  chk("seed-step", BigInt.asUintN(64, E.seed_step(a, b)) === T.seedStep(a, b));
  const m = 1 + (rnd32() % 1000000);
  chk("seed-first", E.seed_first_int(a, m) === T.seedFirstInt(a, m));
  chk("seed-first-is-zero", E.seed_first_is_zero(a, m) === T.seedFirstIsZero(a, m));
  const x = (rnd32() % 4000000) - 2000000, z = (rnd32() % 4000000) - 2000000;
  chk("seed-chunk", BigInt.asUintN(64, E.seed_chunk(a, x | 0, z | 0)) === T.seedChunk(a, x | 0, z | 0));
  chk("seed-fused-int", E.seed_chunk_first_int(a, x | 0, z | 0, m) === T.seedChunkFirstInt(a, x | 0, z | 0, m));
  chk("seed-fused-zero", E.seed_chunk_first_is_zero(a, x | 0, z | 0, m) === T.seedChunkFirstIsZero(a, x | 0, z | 0, m));
}
chk("seed-layer", BigInt.asUintN(64, E.seed_layer_salt(2000n)) === T.seedLayerSalt(2000n));
chk("seed-layer0", BigInt.asUintN(64, E.seed_layer_salt(0n)) === 0n);
chk("seed-start", BigInt.asUintN(64, E.seed_start_seed(12345n, 0x9c7d7c8f3a5b2c1dn)) === T.seedStartSeed(12345n, 0x9c7d7c8f3a5b2c1dn));
for (let k = 0; k < 50; k++) {
  const v = rnd32();
  chk("zoom", (E.zoom_step(v) >>> 0) === T.zoomStep(v));
  chk("hash", (E.hash32(v) >>> 0) === T.hash32(v));
}

// ---- noise init ----
for (const seed of [1234n, 555n, 12345n, 777n, 999n, 0n, 0xffffffffffffffffn]) {
  const t = T.noiseInit(seed);
  const rc = E.noise_init(seed, B0, B1);
  const wp = u8get(B0, 512), wo = [F64()[B1 >> 3], F64()[(B1 >> 3) + 1], F64()[(B1 >> 3) + 2]];
  chk("noise-init-" + seed, rc === 0 && wp.join(",") === Array.from(t.perm).join(",") &&
    Object.is(wo[0], t.off[0]) && Object.is(wo[1], t.off[1]) && Object.is(wo[2], t.off[2]));
  const tp = T.nzPermFill(seed);
  const rc2 = E.nz_perm_fill(seed, B0);
  chk("nz-perm-" + seed, rc2 === 0 && u8get(B0, 512).join(",") === Array.from(tp).join(","));
}
// ---- eval kernels (random perms + points) ----
function randPerm() {
  const p = new Uint8Array(512);
  for (let i = 0; i < 256; i++) p[i] = rnd32() & 255;
  for (let i = 0; i < 256; i++) p[i + 256] = p[i];
  return p;
}
for (let k = 0; k < 60; k++) {
  const p = randPerm();
  u8set(B0, p);
  const x = (rnd32() / 4294967296 - 0.5) * 2000, z = (rnd32() / 4294967296 - 0.5) * 2000;
  chk("sx-single", Object.is(E.sx_single(B0, x, z), T.sxSingle(p, x, z)), k + " " + E.sx_single(B0, x, z) + " vs " + T.sxSingle(p, x, z));
  chk("nz-simplex", Object.is(E.nz_simplex2(B0, x, z), T.nzSimplex2(p, x, z)));
  const y = (rnd32() / 4294967296 - 0.5) * 200;
  chk("nz-value", Object.is(E.nz_value3(B0, x, y, z), T.nzValue3(p, x, y, z)));
}
// addgrid / populate (zeroed + nonzero accumulators)
for (let k = 0; k < 12; k++) {
  const p = randPerm();
  u8set(B0, p);
  const n = 4 + (k % 5);
  const mk = (f) => { const a = new Float64Array(n * n); for (let i = 0; i < a.length; i++) a[i] = f(i); return a; };
  const acc = mk((i) => (i % 3 === 0 ? 0 : (i * 0.125 - 1)));
  const acc2 = Float64Array.from(acc);
  const xo = 3.5, yo = -7.25, xOff = 100 + k, zOff = -50 - k;
  F64().set(acc, B1 >> 3);
  const rc = E.sx_addgrid(B0, xo, yo, B1, xOff, zOff, n, n, 0.05, 0.05, 0.55);
  T.sxAddgrid(p, xo, yo, acc2, xOff, zOff, n, n, 0.05, 0.05, 0.55);
  const got = Array.from(F64().slice(B1 >> 3, (B1 >> 3) + n * n));
  chk("sx-grid-" + k, rc === 0 && got.every((v, i) => Object.is(v, acc2[i])));
  // imp2d
  const a2 = mk((i) => i * 0.0625), b2 = Float64Array.from(a2);
  F64().set(a2, B1 >> 3);
  const r2 = E.imp_populate2d(B0, xo, yo, 1.5, B1, 7.5, -3.25, n, n, 0.0625, 0.0625, 4.0);
  T.impPopulate2d(p, xo, yo, 1.5, b2, 7.5, -3.25, n, n, 0.0625, 0.0625, 4.0);
  chk("imp-2d-" + k, r2 === 0 && Array.from(F64().slice(B1 >> 3, (B1 >> 3) + n * n)).every((v, i) => Object.is(v, b2[i])));
  // imp3d 2x2x2
  const a3 = new Float64Array(8).fill(0.5), b3 = Float64Array.from(a3);
  F64().set(a3, B1 >> 3);
  const r3 = E.imp_populate3d(B0, 1, 2, 3, B1, 1.5, 2.5, -0.5, 2, 2, 2, 0.125, 0.25, 0.125, 2.0);
  T.impPopulate3d(p, 1, 2, 3, b3, 1.5, 2.5, -0.5, 2, 2, 2, 0.125, 0.25, 0.125, 2.0);
  chk("imp-3d-" + k, r3 === 0 && Array.from(F64().slice(B1 >> 3, (B1 >> 3) + 8)).every((v, i) => Object.is(v, b3[i])));
}
// ---- palette ----
for (const bpe of [1, 2, 3, 4, 5, 7, 13, 15, 16, 24, 31, 32]) {
  const per = Math.floor(64 / bpe), count = per * 2 + 3;
  const vals = [];
  for (let i = 0; i < count; i++) vals.push(rnd32() % (bpe === 32 ? 4294967296 : 2 ** bpe));
  const nlongs = Math.ceil(count / per);
  const longs = new BigUint64Array(nlongs);
  vals.forEach((x, i) => { longs[(i / per) | 0] |= BigInt(x >>> 0) << BigInt((i % per) * bpe); });
  U64().set(longs, B0 >> 3);
  const rc = E.palette_unpack(B0, nlongs, bpe, count, B1);
  const got = Array.from(U32().slice(B1 >> 2, (B1 >> 2) + count));
  const exp = Array.from(T.paletteUnpack(longs, bpe, count));
  chk("unpack-bpe" + bpe, rc === 0 && got.join(",") === exp.join(","));
  // fused with palette
  const pal = [10, 20, 30, 40];
  const pairs = new Uint32Array(nlongs * 2);
  longs.forEach((L64, i) => { pairs[2 * i] = Number((L64 >> 32n) & 0xffffffffn); pairs[2 * i + 1] = Number(L64 & 0xffffffffn); });
  U32().set(pairs, B0 >> 2);
  const pv = Uint32Array.from(pal);
  U32().set(pv, B2 >> 2);
  const rf = E.palette_unpack_fused(B0, nlongs, bpe, B2, pal.length, count, B1);
  const gf = Array.from(new Uint16Array(mem.buffer.slice(B1, B1 + count * 2)));
  const ef = Array.from(T.paletteUnpackFused(pairs, bpe, count, pal));
  chk("fused-bpe" + bpe, rf === 0 && gf.join(",") === ef.join(","));
  const rc2 = E.palette_map_checked(B0, nlongs, bpe, B2, pal.length, count, B1);
  chk("checked-bpe" + bpe, rc2 === (ef.includes(0) && vals.some((v) => v >= pal.length) ? -2 : 0));
}
// count
{
  const a = new Uint16Array([0, 5, 0, 9, 0, 65535]);
  new Uint16Array(mem.buffer, B0, a.length).set(a);
  chk("count", E.count_nonzero_u16(B0, a.length) === 3);
}
// ---- v3: octave drivers + region + bit24 ----
// bit24 vs twin on random cells
for (let k = 0; k < 60; k++) {
  const ss = BigInt.asUintN(64, rnd53() + BigInt(k));
  const x = (rnd32() % 4000000) - 2000000, z = (rnd32() % 4000000) - 2000000;
  chk("bit24", E.seed_chunk_bit24(ss, x | 0, z | 0) === T.seedChunkBit24(ss, x | 0, z | 0));
}
// octave drivers: random perms/offs, compare against twin (which calls twin populates)
{
  const mkGens = (n, seedBase) => {
    const gens = [];
    for (let i = 0; i < n; i++) {
      const t = T.noiseInit(BigInt(seedBase + i * 7919));
      gens.push({ perm: t.perm, xc: t.off[0], yc: t.off[1], zc: t.off[2] });
    }
    return gens;
  };
  for (let k = 0; k < 6; k++) {
    const n = 1 + (k % 4);
    const gens = mkGens(n, 1000 + k * 131);
    // upload perms block + offs
    const P = B0, O = B0 + n * 512 + ((8 - ((B0 + n * 512) & 7)) & 7);
    gens.forEach((g, i) => {
      u8set(P + i * 512, g.perm);
      F64()[(O >> 3) + i * 3] = g.xc; F64()[(O >> 3) + i * 3 + 1] = g.yc; F64()[(O >> 3) + i * 3 + 2] = g.zc;
    });
    const xs = 2 + (k % 3), ys = 1 + (k % 2), zs = 2 + ((k + 1) % 3);
    const out1 = new Float64Array(xs * ys * zs), out2 = new Float64Array(xs * ys * zs);
    const xoff = (rnd32() / 4294967296 - 0.5) * 40, yoff = (rnd32() / 4294967296 - 0.5) * 8, zoff = (rnd32() / 4294967296 - 0.5) * 40;
    const rc = E.imp_octaves3d(P, O, n, B1, xoff, yoff, zoff, xs, ys, zs, 0.125, 0.25, 0.125);
    const got = Array.from(F64().slice(B1 >> 3, (B1 >> 3) + out1.length));
    T.impOctaves3d(gens, out2, xoff, yoff, zoff, xs, ys, zs, 0.125, 0.25, 0.125);
    chk("oct3d-" + k, rc === 0 && got.every((v, i) => Object.is(v, out2[i])),
      k + " rc=" + rc + " got=" + got.slice(0, 3) + " exp=" + Array.from(out2.slice(0, 3)));
    // 2d
    const o21 = new Float64Array(xs * zs), o22 = new Float64Array(xs * zs);
    const r2 = E.imp_octaves2d(P, O, n, B2, xoff, zoff, xs, zs, 0.0625, 0.0625);
    const g2 = Array.from(F64().slice(B2 >> 3, (B2 >> 3) + o21.length));
    T.impOctaves2d(gens, o22, xoff, zoff, xs, zs, 0.0625, 0.0625);
    chk("oct2d-" + k, r2 === 0 && g2.every((v, i) => Object.is(v, o22[i])));
  }
  // sx region, varying exp (incl. mesa's 1.0 and stone's default)
  for (const exp of [1.0, 0.5, 1.5]) {
    const gens = mkGens(3, 555 + Math.round(exp * 100));
    const simps = gens.map((g) => ({ perm: g.perm, xo: g.xc, yo: g.yc }));
    const P = B0;
    simps.forEach((s, i) => u8set(P + i * 512, s.perm));
    const XO = P + 3 * 512, YO = XO + 24;
    simps.forEach((s, i) => { F64()[(XO >> 3) + i] = s.xo; F64()[(YO >> 3) + i] = s.yo; });
    const o2 = new Float64Array(16);
    const rc = E.sx_perlin_region(P, XO, YO, 3, B1, 100, -50, 4, 4, 0.05, 0.05, exp);
    const got = Array.from(F64().slice(B1 >> 3, (B1 >> 3) + 16));
    T.sxPerlinRegion(simps, o2, 100, -50, 4, 4, 0.05, 0.05, exp);
    chk("sxregion-" + exp, rc === 0 && got.every((v, i) => Object.is(v, o2[i])));
  }
}
// ---- lights (v4): wasm vs twin on air/rock/torch + randomized chunks ----
{
  const LS = 1048576, LO = 1179648, LE = 1183744, LF = 1187840;
  const LK = 1191936, LB = 1224704, LQ = 1257472;
  const runW = (secs, opq, emi, flt) => {
    new Uint16Array(mem.buffer, LS, 65536).set(secs);
    U8().set(opq, LO); U8().set(emi, LE); U8().set(flt, LF);
    const rc = E.lights_compute(LS, LO, LE, LF, LK, LB, LQ);
    return { rc, sky: U8().slice(LK, LK + 32768), blk: U8().slice(LB, LB + 32768) };
  };
  const z4 = new Uint8Array(4096);
  // all air
  {
    const secs = new Uint16Array(65536);
    const w = runW(secs, z4, z4, z4);
    const t = T.lightsCompute(secs, z4, z4, z4);
    chk("lights-air", w.rc === 0 && w.sky.join(",") === Array.from(t.sky).join(",") &&
      w.blk.join(",") === Array.from(t.blk).join(","));
  }
  // stone floor + torch
  {
    const secs = new Uint16Array(65536);
    for (let x = 0; x < 16; x++) for (let z = 0; z < 16; z++) secs[(z << 4) | x] = 1 << 4;
    secs[(1 << 8)] = 50 << 4;
    const opq = new Uint8Array(4096), emi = new Uint8Array(4096), flt = new Uint8Array(4096);
    opq[1] = 1; emi[50] = 14;
    const w = runW(secs, opq, emi, flt);
    const t = T.lightsCompute(secs, opq, emi, flt);
    chk("lights-torch", w.rc === 0 && w.sky.join(",") === Array.from(t.sky).join(",") &&
      w.blk.join(",") === Array.from(t.blk).join(","));
  }
  // randomized chunks: random opaque/emi/filter tables + random strata
  for (let k = 0; k < 10; k++) {
    const secs = new Uint16Array(65536);
    for (let i = 0; i < 65536; i++) {
      const r = rnd32() % 100;
      secs[i] = (r < 55 ? 0 : r < 90 ? (1 << 4) : (50 << 4));
    }
    // carve a few air pockets
    for (let c = 0; c < 40; c++) {
      const cx = rnd32() & 15, cy = rnd32() & 255, cz = rnd32() & 15, cr = 1 + (rnd32() % 3);
      for (let dx = -cr; dx <= cr; dx++) for (let dy = -cr; dy <= cr; dy++) for (let dz = -cr; dz <= cr; dz++) {
        const nx = cx + dx, ny = cy + dy, nz = cz + dz;
        if (nx < 0 || nx > 15 || nz < 0 || nz > 15 || ny < 0 || ny > 255) continue;
        if (dx * dx + dy * dy + dz * dz <= cr * cr) secs[(ny << 8) | (nz << 4) | nx] = 0;
      }
    }
    const opq = new Uint8Array(4096), emi = new Uint8Array(4096), flt = new Uint8Array(4096);
    opq[1] = 1; emi[50] = 10 + (k % 5); flt[1] = rnd32() % 4;
    const w = runW(secs, opq, emi, flt);
    const t = T.lightsCompute(secs, opq, emi, flt);
    chk("lights-rand-" + k, w.rc === 0 && w.sky.join(",") === Array.from(t.sky).join(",") &&
      w.blk.join(",") === Array.from(t.blk).join(","));
  }
}
return { pass, fail, failed: failed.slice(0, 12) };
