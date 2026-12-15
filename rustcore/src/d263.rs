// d263.rs — 26.3 density pipeline (Rust port of the hand-written WAT core).
//
// The JSON density tree is compiled once by the JS side (compileDensity263 in
// vanilla26/density263.js) into a flat op array and evaluated by index here.
// Nothing allocates: every table is caller-supplied linear memory, uploaded
// through `d263_setup`.
//
// This is a line-for-line translation of the `d263_*` section of
// app/mcrs/mcrs.wat (which stays as the fallback core). The float types and
// the order of every operation match the WAT, because the JS samplers, the
// WAT module and this one must agree bit for bit (tests/test-worldgen-parity
// compares whole chunks).
#![allow(static_mut_refs)]
#![allow(unused_parens)]

static mut OPS: usize = 0;
static mut TBL: usize = 0;
static mut STACK: usize = 0;
static mut LAYER: usize = 0;
static mut GRID: usize = 0;
static mut VAL: usize = 0;
static mut STAMP: usize = 0;
static mut GRADT: usize = 0;
static mut DBL: usize = 0;
static mut EPOCH: i32 = 0;
static mut GX0: i32 = 0;
static mut GY0: i32 = 0;
static mut GZ0: i32 = 0;

#[inline(always)]
unsafe fn ld_i32(p: usize) -> i32 {
    core::ptr::read_unaligned(p as *const i32)
}
#[inline(always)]
unsafe fn st_i32(p: usize, v: i32) {
    core::ptr::write_unaligned(p as *mut i32, v)
}
#[inline(always)]
unsafe fn ld_f32(p: usize) -> f32 {
    core::ptr::read_unaligned(p as *const f32)
}
#[inline(always)]
unsafe fn st_f32(p: usize, v: f32) {
    core::ptr::write_unaligned(p as *mut f32, v)
}
#[inline(always)]
unsafe fn ld_f64(p: usize) -> f64 {
    core::ptr::read_unaligned(p as *const f64)
}
#[inline(always)]
fn at(base: usize, off: usize) -> usize {
    base.wrapping_add(off)
}
#[inline(always)]
fn as_ptr(p: i32) -> usize {
    (p as u32) as usize
}

/// wasm f32.min / f32.max semantics (NaN propagates, -0 loses to +0).
#[inline(always)]
fn fmin(a: f32, b: f32) -> f32 {
    if a.is_nan() || b.is_nan() {
        f32::NAN
    } else if a < b {
        a
    } else if b < a {
        b
    } else if a == 0.0 && a.is_sign_negative() {
        a
    } else {
        b
    }
}
#[inline(always)]
fn fmax(a: f32, b: f32) -> f32 {
    if a.is_nan() || b.is_nan() {
        f32::NAN
    } else if a > b {
        a
    } else if b > a {
        b
    } else if a == 0.0 && a.is_sign_negative() {
        b
    } else {
        a
    }
}

/// floor division for a signed block coordinate.
fn fldiv(a: i32, b: i32) -> i32 {
    if a >= 0 {
        a.wrapping_div(b)
    } else {
        0i32.wrapping_sub((0i32.wrapping_sub(a).wrapping_add(b - 1)).wrapping_div(b))
    }
}

#[inline(always)]
fn flerp(a: f32, b: f32, t: f32) -> f32 {
    a + t * (b - a)
}

/// Java Mth.wrap: only large coordinates move.
fn wrap(x: f64) -> f64 {
    let lim = 16777216.0 - 1.862645149230957e-9;
    if x >= -lim && x < lim {
        x
    } else {
        x - (x / 33554432.0 + 0.5).floor() * 33554432.0
    }
}

#[inline(always)]
unsafe fn grad(h: i32, x: f32, y: f32, z: f32) -> f32 {
    let p = at(GRADT, ((h & 15) as usize) * 12);
    (ld_f32(p) * x + ld_f32(at(p, 4)) * y) + ld_f32(at(p, 8)) * z
}

#[inline(always)]
fn smooth(t: f32) -> f32 {
    let t2 = t * t;
    let u = t * 6.0 - 15.0;
    (t2 * t) * (t * u + 10.0)
}

/// One PerlinNoise263 sample. `perm` is the 256-byte permutation table.
/// `smeared` adds the legacy y-fudge used by old_blended_noise.
#[allow(clippy::too_many_arguments)]
unsafe fn perlin(
    perm: usize,
    ox: f64,
    oy: f64,
    oz: f64,
    px: f64,
    py: f64,
    pz: f64,
    smeared: i32,
    fudge: f64,
) -> f32 {
    let x = wrap(px) + ox;
    let y = wrap(py) + oy;
    let z = wrap(pz) + oz;
    let ix = x.floor() as i32;
    let iy = y.floor() as i32;
    let iz = z.floor() as i32;
    let rx = (x - f64::from(ix)) as f32;
    let rz = (z - f64::from(iz)) as f32;
    let rd = y - f64::from(iy);
    let (ry, ry0);
    if smeared != 0 {
        let base = if py >= 0.0 && py < rd { py } else { rd };
        let fudged = (base / fudge + 1.0000000116860974e-7).floor() * fudge;
        ry = (rd - fudged) as f32;
        ry0 = rd as f32;
    } else {
        ry = rd as f32;
        ry0 = ry;
    }
    let x0 = *((at(perm, ((ix & 255) as usize)) as *const u8)) as i32;
    let x1 = *((at(perm, (((ix + 1) & 255) as usize)) as *const u8)) as i32;
    let y00 = *((at(perm, (((x0 + iy) & 255) as usize)) as *const u8)) as i32;
    let y01 = *((at(perm, (((x0 + iy + 1) & 255) as usize)) as *const u8)) as i32;
    let y10 = *((at(perm, (((x1 + iy) & 255) as usize)) as *const u8)) as i32;
    let y11 = *((at(perm, (((x1 + iy + 1) & 255) as usize)) as *const u8)) as i32;
    let d000 = grad(
        *((at(perm, (((y00 + iz) & 255) as usize)) as *const u8)) as i32,
        rx,
        ry,
        rz,
    );
    let d100 = grad(
        *((at(perm, (((y10 + iz) & 255) as usize)) as *const u8)) as i32,
        rx - 1.0,
        ry,
        rz,
    );
    let d010 = grad(
        *((at(perm, (((y01 + iz) & 255) as usize)) as *const u8)) as i32,
        rx,
        ry - 1.0,
        rz,
    );
    let d110 = grad(
        *((at(perm, (((y11 + iz) & 255) as usize)) as *const u8)) as i32,
        rx - 1.0,
        ry - 1.0,
        rz,
    );
    let d001 = grad(
        *((at(perm, (((y00 + iz + 1) & 255) as usize)) as *const u8)) as i32,
        rx,
        ry,
        rz - 1.0,
    );
    let d101 = grad(
        *((at(perm, (((y10 + iz + 1) & 255) as usize)) as *const u8)) as i32,
        rx - 1.0,
        ry,
        rz - 1.0,
    );
    let d011 = grad(
        *((at(perm, (((y01 + iz + 1) & 255) as usize)) as *const u8)) as i32,
        rx,
        ry - 1.0,
        rz - 1.0,
    );
    let d111 = grad(
        *((at(perm, (((y11 + iz + 1) & 255) as usize)) as *const u8)) as i32,
        rx - 1.0,
        ry - 1.0,
        rz - 1.0,
    );
    let xa = smooth(rx);
    let ya = smooth(ry0);
    let za = smooth(rz);
    flerp(
        flerp(flerp(d000, d100, xa), flerp(d010, d110, xa), ya),
        flerp(flerp(d001, d101, xa), flerp(d011, d111, xa), ya),
        za,
    )
}

/// NoiseStack263.get: sum amplitude * perlin(coord * frequency) in float order.
unsafe fn noise(s: i32, x: f64, y: f64, z: f64) -> f32 {
    let mut acc: f32 = 0.0;
    let si = at(STACK, (s as u32 as usize) * 8);
    let n = ld_i32(at(si, 4));
    let mut rec = at(LAYER, (ld_i32(si) as u32 as usize) * 56);
    let mut k: i32 = 0;
    while k < n {
        let freq = ld_f64(at(rec, 28));
        let amp = ld_f32(at(rec, 36));
        let px = x * freq;
        let py = y * freq;
        let pz = z * freq;
        acc += amp
            * perlin(
                ld_i32(rec) as u32 as usize,
                ld_f64(at(rec, 4)),
                ld_f64(at(rec, 12)),
                ld_f64(at(rec, 20)),
                px,
                py,
                pz,
                ld_i32(at(rec, 48)),
                ld_f64(at(rec, 40)),
            );
        rec = at(rec, 56);
        k += 1;
    }
    acc
}

/// One spline point value: a constant, or a nested spline's node.
unsafe fn pval(pt: usize, x: f64, y: f64, z: f64) -> f32 {
    if ld_i32(at(pt, 8)) == 0 {
        ld_f32(at(pt, 12))
    } else {
        eval(ld_i32(at(pt, 12)), x, y, z)
    }
}

/// Evaluate one op of the flattened density tree. A per-op stamp removes
/// repeated work inside one sample point; every op is pure.
pub(crate) unsafe fn eval(i: i32, x: f64, y: f64, z: f64) -> f32 {
    eval_op(i, x, y, z)
}

/// Bump the per-op value cache epoch (one fresh sample point).
pub(crate) unsafe fn bump_epoch() {
    EPOCH = EPOCH.wrapping_add(1);
}

/// Evaluate one op of the flattened density tree (terrain.rs entry point).
pub(crate) unsafe fn eval_op(i: i32, x: f64, y: f64, z: f64) -> f32 {
    eval_inner(i, x, y, z)
}

unsafe fn eval_inner(i: i32, x: f64, y: f64, z: f64) -> f32 {
    let ii = i as u32 as usize;
    let op = at(OPS, ii * 64);
    let code = ld_i32(op);
    // Constants are pure and cheap: no need to touch the per-sample cache.
    if code == 1 {
        return ld_f32(at(op, 32));
    } else if code == 28 {
        return 1.0;
    } else if code == 29 {
        return 0.0;
    }
    let stamp_p = at(STAMP, ii * 4);
    if ld_i32(stamp_p) == EPOCH {
        return ld_f32(at(VAL, ii * 4));
    }
    let a = ld_i32(at(op, 4));
    let b = ld_i32(at(op, 8));
    let c = ld_i32(at(op, 12));
    let mut r: f32 = 0.0;

    match code {
        1 => r = ld_f32(at(op, 32)), // CONST
        2 => r = eval_inner(a, x, y, z) + eval_inner(b, x, y, z), // ADD
        3 => r = eval_inner(a, x, y, z) - eval_inner(b, x, y, z), // SUB
        4 => r = eval_inner(a, x, y, z) * eval_inner(b, x, y, z), // MUL
        5 => r = eval_inner(a, x, y, z) / eval_inner(b, x, y, z), // DIV
        6 => r = fmin(eval_inner(a, x, y, z), eval_inner(b, x, y, z)), // MIN
        7 => r = fmax(eval_inner(a, x, y, z), eval_inner(b, x, y, z)), // MAX
        8 => r = eval_inner(a, x, y, z).abs(), // ABS
        9 => {
            let v = eval_inner(a, x, y, z);
            r = v * v; // SQUARE
        }
        10 => {
            let v = eval_inner(a, x, y, z);
            r = (v * v) * v; // CUBE
        }
        11 => r = -eval_inner(a, x, y, z), // NEGATE
        12 => {
            let v = eval_inner(a, x, y, z);
            r = if v < 0.0 { v * 0.5 } else { v }; // HALF_NEGATIVE
        }
        13 => {
            let v = eval_inner(a, x, y, z);
            r = if v < 0.0 { v * 0.25 } else { v }; // QUARTER_NEGATIVE
        }
        14 => {
            // SQUEEZE
            let mut v = eval_inner(a, x, y, z);
            v = fmax(-1.0, fmin(1.0, v));
            r = v * 0.5 - (((v * v) * v) as f64 / 24.0) as f32;
        }
        15 => r = eval_inner(a, x, y, z).sqrt(), // SQRT
        // 16 (log) is not portable: compileDensity263 rejects it.
        17 => {
            let v = eval_inner(a, x, y, z);
            r = if v > 0.0 {
                1.0
            } else if v < 0.0 {
                -1.0
            } else {
                v
            }; // SIGN
        }
        18 => r = 1.0 / eval_inner(a, x, y, z), // RECIPROCAL
        19 => {
            // CLAMP
            let v = eval_inner(a, x, y, z);
            let lo = ld_f32(at(op, 32));
            r = if v < lo { lo } else { fmin(v, ld_f32(at(op, 36))) };
        }
        20 => {
            // LERP
            let v = eval_inner(a, x, y, z);
            r = if v == 0.0 {
                eval_inner(b, x, y, z)
            } else if v == 1.0 {
                eval_inner(c, x, y, z)
            } else {
                flerp(eval_inner(b, x, y, z), eval_inner(c, x, y, z), v)
            };
        }
        21 => {
            // GRADIENT
            let dir = ld_i32(at(op, 16));
            let gx = if dir == 0 {
                x
            } else if dir == 1 {
                y
            } else {
                z
            };
            let gfrom = f64::from(ld_i32(at(op, 24)));
            let gt = f64::from(ld_i32(at(op, 28)));
            let gr = f64::from(ld_f32(at(op, 40)));
            let kind = ld_i32(at(op, 20));
            let base = ld_f32(at(op, 32));
            let scale = ld_f32(at(op, 36));
            if kind == 1 {
                // repeat
                let gc = gx - gfrom;
                let gf = (gc / gr).floor() * gr;
                r = base + ((gc - gf) as f32) * scale;
            } else if kind == 2 {
                // mirrored_repeat
                let mut gc = gx - gfrom;
                let gf = (gc / gr).floor();
                gc -= gf * gr;
                if ((gf as i32) & 1) != 0 {
                    gc = gr - gc;
                }
                r = base + (gc as f32) * scale;
            } else {
                // clamp_to_edge
                let glo = f64::min(gfrom, gt);
                let ghi = f64::max(gfrom, gt);
                let gc = f64::max(glo, f64::min(gx, ghi));
                r = base + ((gc - gfrom) as f32) * scale;
            }
        }
        22 => {
            // RANGE_CHOICE
            let v = eval_inner(a, x, y, z);
            r = if v >= ld_f32(at(op, 32)) && v < ld_f32(at(op, 36)) {
                eval_inner(b, x, y, z)
            } else {
                eval_inner(c, x, y, z)
            };
        }
        23 => {
            // INTERVAL_SELECT
            let v = eval_inner(a, x, y, z);
            let mut pt = at(TBL, ld_i32(at(op, 16)) as u32 as usize);
            let n = ld_i32(at(op, 20));
            r = eval_inner(b, x, y, z);
            let mut k: i32 = 0;
            while k < n {
                if v < ld_f32(pt) {
                    r = eval_inner(ld_i32(at(pt, 4)), x, y, z);
                    break;
                }
                pt = at(pt, 8);
                k += 1;
            }
        }
        24 => {
            // NOISE
            let gp = at(DBL, (ld_i32(at(op, 48)) as u32 as usize) * 8);
            let xz = ld_f64(gp);
            let ys = ld_f64(at(gp, 8));
            let nx = x * xz + if a >= 0 { f64::from(eval_inner(a, x, y, z)) } else { 0.0 };
            let ny = y * ys + if b >= 0 { f64::from(eval_inner(b, x, y, z)) } else { 0.0 };
            let nz = z * xz + if c >= 0 { f64::from(eval_inner(c, x, y, z)) } else { 0.0 };
            r = noise(ld_i32(at(op, 16)), nx, ny, nz);
        }
        25 => {
            // SHIFT_A / SHIFT_B
            r = if ld_i32(at(op, 20)) == 0 {
                noise(ld_i32(at(op, 16)), x * 0.25, 0.0, z * 0.25)
            } else {
                noise(ld_i32(at(op, 16)), z * 0.25, x * 0.25, 0.0)
            } * 4.0;
        }
        26 => {
            // OLD_BLENDED_NOISE
            let gp = at(DBL, (ld_i32(at(op, 48)) as u32 as usize) * 8);
            let sx = ld_f64(gp);
            let sy = ld_f64(at(gp, 8));
            let sz = ld_f64(at(gp, 16));
            let v = noise(
                ld_i32(at(op, 24)),
                (x * sx) / sz,
                (y * sy) / ld_f64(at(gp, 24)),
                (z * sx) / sz,
            );
            let t = fmax(0.0, fmin(1.0, v + 0.5));
            if t == 0.0 {
                r = noise(ld_i32(at(op, 16)), x * sx, y * sy, z * sx);
            } else if t == 1.0 {
                r = noise(ld_i32(at(op, 20)), x * sx, y * sy, z * sx);
            } else {
                r = flerp(
                    noise(ld_i32(at(op, 16)), x * sx, y * sy, z * sx),
                    noise(ld_i32(at(op, 20)), x * sx, y * sy, z * sx),
                    t,
                );
            }
        }
        27 => {
            // INTERPOLATED. The common cells are 4 x 8, so use bit ops for
            // floor-div and exact power-of-two fractions there.
            let gp = at(GRID, (ld_i32(at(op, 16)) as u32 as usize) * 32);
            let cxz = ld_i32(at(gp, 4));
            let cy = ld_i32(at(gp, 8));
            let w = ld_i32(at(gp, 12));
            let d = ld_i32(at(gp, 20));
            let ix = x.floor() as i32;
            let iy = y.floor() as i32;
            let iz = z.floor() as i32;
            if cxz == 4 && cy == 8 {
                let mx = ix & 3;
                let my = iy & 7;
                let mz = iz & 3;
                if mx == 0 && my == 0 && mz == 0 {
                    r = eval_inner(ld_i32(gp), x, y, z);
                } else {
                    let ox = (ix - mx - GX0) >> 2;
                    let oy = (iy - my - GY0) >> 3;
                    let oz = (iz - mz - GZ0) >> 2;
                    let fx = (mx as f32) / 4.0;
                    let fy = (my as f32) / 8.0;
                    let fz = (mz as f32) / 4.0;
                    let bi = at(
                        ld_i32(at(gp, 24)) as u32 as usize,
                        (4 * (ox + (oz * w + (oy * w) * d))) as usize,
                    );
                    let wd4 = w * d * 4;
                    let w4 = w * 4;
                    let c000 = ld_f32(bi);
                    let c100 = ld_f32(at(bi, 4));
                    let c010 = ld_f32(at(bi, wd4 as usize));
                    let c110 = ld_f32(at(bi, (wd4 + 4) as usize));
                    let c001 = ld_f32(at(bi, w4 as usize));
                    let c101 = ld_f32(at(bi, (w4 + 4) as usize));
                    let c011 = ld_f32(at(bi, (w4 + wd4) as usize));
                    let c111 = ld_f32(at(bi, (w4 + wd4 + 4) as usize));
                    r = flerp(
                        flerp(flerp(c000, c100, fx), flerp(c010, c110, fx), fy),
                        flerp(flerp(c001, c101, fx), flerp(c011, c111, fx), fy),
                        fz,
                    );
                }
            } else {
                let mx = ix - fldiv(ix, cxz) * cxz;
                let my = iy - fldiv(iy, cy) * cy;
                let mz = iz - fldiv(iz, cxz) * cxz;
                if mx == 0 && my == 0 && mz == 0 {
                    r = eval_inner(ld_i32(gp), x, y, z);
                } else {
                    let ox = (ix - mx - GX0).wrapping_div(cxz);
                    let oy = (iy - my - GY0).wrapping_div(cy);
                    let oz = (iz - mz - GZ0).wrapping_div(cxz);
                    let fx = (mx as f32) / (cxz as f32);
                    let fy = (my as f32) / (cy as f32);
                    let fz = (mz as f32) / (cxz as f32);
                    let bi = at(
                        ld_i32(at(gp, 24)) as u32 as usize,
                        (4 * (ox + (oz * w + (oy * w) * d))) as usize,
                    );
                    let c000 = ld_f32(bi);
                    let c100 = ld_f32(at(bi, 4));
                    let c010 = ld_f32(at(bi, (w * d * 4) as usize));
                    let c110 = ld_f32(at(bi, (w * d * 4 + 4) as usize));
                    let c001 = ld_f32(at(bi, (w * 4) as usize));
                    let c101 = ld_f32(at(bi, (w * 4 + 4) as usize));
                    let c011 = ld_f32(at(bi, (w * 4 + w * d * 4) as usize));
                    let c111 = ld_f32(at(bi, (w * 4 + w * d * 4 + 4) as usize));
                    r = flerp(
                        flerp(flerp(c000, c100, fx), flerp(c010, c110, fx), fy),
                        flerp(flerp(c001, c101, fx), flerp(c011, c111, fx), fy),
                        fz,
                    );
                }
            }
        }
        28 => r = 1.0,                   // ONE
        29 => r = 0.0,                   // ZERO
        30 => r = eval_inner(a, x, y, z),      // PASS (cache / blend_density)
        32 => {
            // FIND_TOP_SURFACE: a = density, b = upper bound, i0 = lower,
            // i1 = cell height. Each inner sample gets a fresh epoch.
            let upper = eval_inner(b, x, y, z);
            let ch = ld_i32(at(op, 20));
            let lower = ld_i32(at(op, 16));
            let start = ((upper / (ch as f32)).floor() as i32).wrapping_mul(ch);
            if start <= lower {
                r = lower as f32;
            } else {
                r = lower as f32;
                let mut sy = start;
                while sy >= lower {
                    EPOCH = EPOCH.wrapping_add(1);
                    if eval_inner(a, x, f64::from(sy), z) > 0.0 {
                        r = sy as f32;
                        break;
                    }
                    sy -= ch;
                }
            }
        }
        31 => {
            // SPLINE
            let v = eval_inner(a, x, y, z);
            let mut pt = at(TBL, ld_i32(at(op, 16)) as u32 as usize);
            let n = ld_i32(at(op, 20));
            let end = at(pt, ((n - 1) * 16) as usize);
            let mut av = pval(pt, x, y, z);
            if v <= ld_f32(pt) {
                r = av + (v - ld_f32(pt)) * ld_f32(at(pt, 4));
            } else {
                let mut bv = pval(end, x, y, z);
                if v >= ld_f32(end) {
                    r = bv + (v - ld_f32(end)) * ld_f32(at(end, 4));
                } else {
                    pt = at(pt, 16);
                    let mut k: i32 = 1;
                    bv = pval(pt, x, y, z);
                    r = bv;
                    while k < n {
                        if v < ld_f32(pt) {
                            let prev = pt - 16;
                            let tdx = ld_f32(pt) - ld_f32(prev);
                            let t = (v - ld_f32(prev)) / tdx;
                            let curve = bv - av;
                            let d0 = ld_f32(prev + 4) * tdx - curve;
                            let d1 = curve - ld_f32(at(pt, 4)) * tdx;
                            r = flerp(av, bv, t) + (t * (1.0 - t)) * flerp(d0, d1, t);
                            break;
                        }
                        av = bv;
                        k += 1;
                        if k >= n {
                            break;
                        }
                        pt = at(pt, 16);
                        bv = pval(pt, x, y, z);
                        r = bv;
                    }
                }
            }
        }
        _ => r = 0.0,
    }

    st_i32(stamp_p, EPOCH);
    st_f32(at(VAL, ii * 4), r);
    r
}

#[no_mangle]
pub extern "C" fn d263_setup(
    ops: i32,
    tbl: i32,
    stack: i32,
    layer: i32,
    grid: i32,
    val: i32,
    stamp: i32,
    grad: i32,
    dbl: i32,
) -> i32 {
    unsafe {
        OPS = as_ptr(ops);
        TBL = as_ptr(tbl);
        STACK = as_ptr(stack);
        LAYER = as_ptr(layer);
        GRID = as_ptr(grid);
        VAL = as_ptr(val);
        STAMP = as_ptr(stamp);
        GRADT = as_ptr(grad);
        DBL = as_ptr(dbl);
    }
    0
}

/// Save the currently installed d263 table pointers (terrain stage keeps its own).
pub(crate) unsafe fn save_tables() -> [usize; 9] {
    [OPS, TBL, STACK, LAYER, GRID, VAL, STAMP, GRADT, DBL]
}

/// Put a previously saved table pointer set back into the d263 globals.
pub(crate) unsafe fn restore_tables(t: [usize; 9]) {
    OPS = t[0];
    TBL = t[1];
    STACK = t[2];
    LAYER = t[3];
    GRID = t[4];
    VAL = t[5];
    STAMP = t[6];
    GRADT = t[7];
    DBL = t[8];
}

#[no_mangle]
pub extern "C" fn d263_version() -> i32 {
    2
}

/// Sample several roots on a regular grid (biome climate cells).
#[allow(clippy::too_many_arguments)]
#[no_mangle]
pub extern "C" fn d263_grid(
    roots: i32,
    nroots: i32,
    gx: i32,
    gy: i32,
    gz: i32,
    ox: i32,
    oy: i32,
    oz: i32,
    sx: i32,
    sy: i32,
    sz: i32,
    out: i32,
) -> i32 {
    unsafe {
        let mut y = 0i32;
        while y < gy {
            let py = f64::from(oy + y * sy);
            let mut z = 0i32;
            while z < gz {
                let pz = f64::from(oz + z * sz);
                let mut x = 0i32;
                while x < gx {
                    let px = f64::from(ox + x * sx);
                    let ci = x + (z * gx + (y * gz) * gx);
                    let base = at(as_ptr(out), (ci * (nroots * 4)) as usize);
                    let mut r = 0i32;
                    while r < nroots {
                        EPOCH += 1;
                        let v = eval(ld_i32(at(as_ptr(roots), (r * 4) as usize)), px, py, pz);
                        st_f32(at(base, (r * 4) as usize), v);
                        r += 1;
                    }
                    x += 1;
                }
                z += 1;
            }
            y += 1;
        }
    }
    0
}

// Block bounds for d263_biome. The biome parameter table has thousands of
// rows (7594 in 26.3). A block is a run of 32 rows; its bounding box in the
// 6 climate dimensions gives an exact lower bound on the distance from a cell
// to any row in the block. A block whose lower bound cannot beat the current
// best is skipped. Every block and row is still visited in table order with
// the same strict `<` update, so first-minimum ties are unchanged.
const BIOME_BLOCK: usize = 32;
const MAX_BIOME_BLOCKS: usize = 512;
// bounds layout copied per block: [lo,hi] for each of the 6 dims (12 i32).
static mut BK: [i32; MAX_BIOME_BLOCKS * 12] = [0; MAX_BIOME_BLOCKS * 12];

#[inline(always)]
fn biome_dim_dist(v: i32, lo: i32, hi: i32) -> i32 {
    let mut d = v.wrapping_sub(hi);
    let l = lo.wrapping_sub(v);
    if d < l {
        d = l;
    }
    if d < 0 {
        d = 0;
    }
    d
}

#[inline(always)]
fn biome_sq(v: i32, lo: i32, hi: i32) -> f64 {
    let d = biome_dim_dist(v, lo, hi);
    f64::from(d.wrapping_mul(d))
}

/// 26.3 multi-noise biome selection: vanilla's branch-and-bound parameter
/// search (same row order, first minimum wins, stop at an exact fit).
#[no_mangle]
pub extern "C" fn d263_biome(
    bounds: i32,
    off: i32,
    n: i32,
    cells: i32,
    ncells: i32,
    out: i32,
) -> i32 {
    unsafe {
        let bounds = as_ptr(bounds);
        let off = as_ptr(off);
        let cells = as_ptr(cells);
        let out = as_ptr(out);
        let nb = ((n as usize) + BIOME_BLOCK - 1) / BIOME_BLOCK;
        if n > 0 && nb <= MAX_BIOME_BLOCKS {
            // Build the block bounding boxes once per call (cheap: one pass
            // over the bounds table).
            let mut b = 0usize;
            while b < nb {
                let k0 = b * BIOME_BLOCK;
                let k1 = if k0 + BIOME_BLOCK < n as usize { k0 + BIOME_BLOCK } else { n as usize };
                let dst = core::ptr::addr_of_mut!(BK) as *mut i32;
                let mut d = 0usize;
                while d < 6 {
                    let mut lo = i32::MAX;
                    let mut hi = i32::MIN;
                    let mut k = k0;
                    while k < k1 {
                        let bp = bounds + k * 48 + d * 8;
                        let l = ld_i32(bp);
                        let h = ld_i32(at(bp, 4));
                        if l < lo {
                            lo = l;
                        }
                        if h > hi {
                            hi = h;
                        }
                        k += 1;
                    }
                    *dst.add(b * 12 + d * 2) = lo;
                    *dst.add(b * 12 + d * 2 + 1) = hi;
                    d += 1;
                }
                b += 1;
            }
            let bk = core::ptr::addr_of!(BK) as *const i32;
            let mut c = 0i32;
            while c < ncells {
                let cp = cells + (c as usize) * 24;
                let t = ld_i32(cp);
                let h = ld_i32(at(cp, 4));
                let cc = ld_i32(at(cp, 8));
                let e = ld_i32(at(cp, 12));
                let dd = ld_i32(at(cp, 16));
                let w = ld_i32(at(cp, 20));
                let mut best = f64::from_bits(0x7ff0000000000000);
                let mut best_idx = -1i32;
                let mut b = 0usize;
                while b < nb {
                    // Lower bound for the whole block: distance to its box.
                    let bp0 = bk.add(b * 12) as usize;
                    let mut lb = biome_sq(t, ld_i32(bp0), ld_i32(at(bp0, 4)));
                    lb += biome_sq(h, ld_i32(at(bp0, 8)), ld_i32(at(bp0, 12)));
                    lb += biome_sq(cc, ld_i32(at(bp0, 16)), ld_i32(at(bp0, 20)));
                    lb += biome_sq(e, ld_i32(at(bp0, 24)), ld_i32(at(bp0, 28)));
                    lb += biome_sq(dd, ld_i32(at(bp0, 32)), ld_i32(at(bp0, 36)));
                    lb += biome_sq(w, ld_i32(at(bp0, 40)), ld_i32(at(bp0, 44)));
                    if lb < best {
                        let k0 = b * BIOME_BLOCK;
                        let k1 = if k0 + BIOME_BLOCK < n as usize { k0 + BIOME_BLOCK } else { n as usize };
                        let mut k = k0;
                        while k < k1 {
                            let bp = bounds + k * 48;
                            let mut fit = biome_sq(t, ld_i32(bp), ld_i32(at(bp, 4)));
                            if fit < best {
                                fit += biome_sq(h, ld_i32(at(bp, 8)), ld_i32(at(bp, 12)));
                                if fit < best {
                                    fit += biome_sq(cc, ld_i32(at(bp, 16)), ld_i32(at(bp, 20)));
                                    fit += biome_sq(e, ld_i32(at(bp, 24)), ld_i32(at(bp, 28)));
                                    if fit < best {
                                        fit += biome_sq(dd, ld_i32(at(bp, 32)), ld_i32(at(bp, 36)));
                                        fit += biome_sq(w, ld_i32(at(bp, 40)), ld_i32(at(bp, 44)));
                                        let o = ld_f64(off + k * 8);
                                        fit += o * o;
                                        if fit < best {
                                            best = fit;
                                            best_idx = k as i32;
                                            if fit == 0.0 {
                                                k = k1;
                                                b = nb;
                                                break;
                                            }
                                        }
                                    }
                                }
                            }
                            k += 1;
                        }
                    }
                    b += 1;
                }
                st_i32(out + (c as usize) * 4, best_idx);
                c += 1;
            }
            return 0;
        }
        // Fallback: plain row scan per cell (very large tables).
        let mut c = 0i32;
        while c < ncells {
            let cp = (c * 24) as usize;
            let t = ld_i32(at(cells, cp));
            let h = ld_i32(at(cells, cp + 4));
            let cc = ld_i32(at(cells, cp + 8));
            let e = ld_i32(at(cells, cp + 12));
            let dd = ld_i32(at(cells, cp + 16));
            let w = ld_i32(at(cells, cp + 20));
            let mut best = f64::from_bits(0x7ff0000000000000);
            let mut best_idx = -1i32;
            let mut k = 0i32;
            while k < n {
                let bp = at(bounds, (k * 48) as usize);
                let mut fit = biome_sq(t, ld_i32(bp), ld_i32(at(bp, 4)));
                if fit < best {
                    fit += biome_sq(h, ld_i32(at(bp, 8)), ld_i32(at(bp, 12)));
                    if fit < best {
                        fit += biome_sq(cc, ld_i32(at(bp, 16)), ld_i32(at(bp, 20)));
                        fit += biome_sq(e, ld_i32(at(bp, 24)), ld_i32(at(bp, 28)));
                        if fit < best {
                            fit += biome_sq(dd, ld_i32(at(bp, 32)), ld_i32(at(bp, 36)));
                            fit += biome_sq(w, ld_i32(at(bp, 40)), ld_i32(at(bp, 44)));
                            let o = ld_f64(at(off, (k * 8) as usize));
                            fit += o * o;
                            if fit < best {
                                best = fit;
                                best_idx = k;
                                if fit == 0.0 {
                                    break;
                                }
                            }
                        }
                    }
                }
                k += 1;
            }
            st_i32(at(out, (c * 4) as usize), best_idx);
            c += 1;
        }
    }
    0
}

/// 26.3 BiomeManager.getBiome fiddle: LCG chain over the seed, 8 quart
/// corners with a +-0.45 jitter; returns the winning corner (0..7).
#[inline(always)]
fn lcg(r: i64, c: i64) -> i64 {
    r.wrapping_mul(r.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407))
        .wrapping_add(c)
}

#[inline(always)]
fn fiddle(r: i64) -> f64 {
    let mut m = (r >> 24) % 1024;
    m = (m + 1024) % 1024;
    ((m as i32) as f64 / 1024.0 - 0.5) * 0.9
}

#[no_mangle]
pub extern "C" fn d263_fuzz(slo: i32, shi: i32, x: i32, y: i32, z: i32) -> i32 {
    let seed = ((shi as i64) << 32) | ((slo as u32) as i64);
    let px = (x.wrapping_sub(2)) >> 2;
    let py = (y.wrapping_sub(2)) >> 2;
    let pz = (z.wrapping_sub(2)) >> 2;
    let fx = f64::from((x.wrapping_sub(2)) & 3) / 4.0;
    let fy = f64::from((y.wrapping_sub(2)) & 3) / 4.0;
    let fz = f64::from((z.wrapping_sub(2)) & 3) / 4.0;
    let mut best_d: f64 = 1e300;
    let mut best: i32 = 0;
    let mut i: i32 = 0;
    while i < 8 {
        let (ax, axd0) = if (i & 4) == 0 {
            (px, fx)
        } else {
            (px + 1, fx - 1.0)
        };
        let (ay, ayd0) = if (i & 2) == 0 {
            (py, fy)
        } else {
            (py + 1, fy - 1.0)
        };
        let (az, azd0) = if (i & 1) == 0 {
            (pz, fz)
        } else {
            (pz + 1, fz - 1.0)
        };
        let mut r = seed;
        r = lcg(r, i64::from(ax));
        r = lcg(r, i64::from(ay));
        r = lcg(r, i64::from(az));
        r = lcg(r, i64::from(ax));
        r = lcg(r, i64::from(ay));
        r = lcg(r, i64::from(az));
        let gx = fiddle(r);
        r = lcg(r, seed);
        let gy = fiddle(r);
        r = lcg(r, seed);
        let gz = fiddle(r);
        let axd = axd0 + gx;
        let ayd = ayd0 + gy;
        let azd = azd0 + gz;
        let d = azd * azd + ayd * ayd + axd * axd;
        if d < best_d {
            best_d = d;
            best = i;
        }
        i += 1;
    }
    best
}

/// Fill every interpolation corner grid for one chunk, then the block volume.
/// out layout matches the engine chunk: (y << 8) | (z << 4) | x.
#[no_mangle]
pub extern "C" fn d263_chunk(
    root: i32,
    cx: i32,
    cz: i32,
    min_y: i32,
    height: i32,
    out: i32,
    ngrid: i32,
) -> i32 {
    unsafe {
        GX0 = cx * 16;
        GY0 = min_y;
        GZ0 = cz * 16;
        let out = as_ptr(out);
        let mut g = 0i32;
        while g < ngrid {
            let gp = at(GRID, (g as u32 as usize) * 32);
            let inp = ld_i32(gp);
            let cxz = ld_i32(at(gp, 4));
            let cy = ld_i32(at(gp, 8));
            let w = ld_i32(at(gp, 12));
            let h = ld_i32(at(gp, 16));
            let d = ld_i32(at(gp, 20));
            let vp = as_ptr(ld_i32(at(gp, 24)));
            let mut oy = 0i32;
            while oy < h {
                let mut oz = 0i32;
                while oz < d {
                    let mut ox = 0i32;
                    while ox < w {
                        EPOCH += 1;
                        let v = eval(
                            inp,
                            f64::from(GX0 + ox * cxz),
                            f64::from(GY0 + oy * cy),
                            f64::from(GZ0 + oz * cxz),
                        );
                        st_f32(
                            at(vp, (4 * (ox + (oz * w + (oy * w) * d))) as usize),
                            v,
                        );
                        ox += 1;
                    }
                    oz += 1;
                }
                oy += 1;
            }
            g += 1;
        }
        let mut i = 0i32;
        while i < height {
            let y = GY0 + i;
            let mut lz = 0i32;
            while lz < 16 {
                let mut lx = 0i32;
                while lx < 16 {
                    EPOCH += 1;
                    let v = eval(root, f64::from(GX0 + lx), f64::from(y), f64::from(GZ0 + lz));
                    st_f32(
                        at(
                            out,
                            ((((i << 8) | (lz << 4)) | lx) << 2) as usize,
                        ),
                        v,
                    );
                    lx += 1;
                }
                lz += 1;
            }
            i += 1;
        }
    }
    0
}
