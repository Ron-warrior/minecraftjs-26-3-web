// simd.rs — small f32x4 SIMD128 helpers for the worldgen core (d263/terrain).
//
// Written for this crate. No code was copied from horizon-simd; its
// wasm.rs (https://github.com/horizon-rust/horizon, LGPL-3.0-or-later)
// was only read for the intrinsic naming and the "never fuse mul+add"
// rule, which matches our bit-exact parity requirement.
//
// Bit-exact rules:
// - add/sub/mul/div are lane-wise IEEE-754 f32 operations in the same
//   order as the scalar code (no FMA contraction).
// - min/max match the scalar `fmin`/`fmax` helpers in d263.rs:
//   NaN in any lane -> canonical positive NaN (0x7fc00000);
//   -0.0 loses to +0.0 for min and +0.0 wins for max.
//
// On non-wasm hosts a plain [f32; 4] fallback with the same semantics is
// used, so `cargo check` on the host target still compiles.
//
// The wasm32 build must enable the simd128 target feature
// (`-C target-feature=+simd128`, set by tools/build-rust.mjs).

#[cfg(target_arch = "wasm32")]
mod imp {
    use core::arch::wasm32::*;

    pub type F32x4 = v128;

    #[inline(always)]
    pub fn splat(v: f32) -> F32x4 {
        f32x4_splat(v)
    }

    #[inline(always)]
    pub fn from_lanes(v: [f32; 4]) -> F32x4 {
        f32x4(v[0], v[1], v[2], v[3])
    }

    /// Unaligned load of four f32 values.
    #[inline(always)]
    pub unsafe fn load(ptr: *const f32) -> F32x4 {
        v128_load(ptr as *const v128)
    }

    /// Unaligned store of four f32 values.
    #[inline(always)]
    pub unsafe fn store(ptr: *mut f32, v: F32x4) {
        v128_store(ptr as *mut v128, v)
    }

    #[inline(always)]
    pub fn add(a: F32x4, b: F32x4) -> F32x4 {
        f32x4_add(a, b)
    }
    #[inline(always)]
    pub fn sub(a: F32x4, b: F32x4) -> F32x4 {
        f32x4_sub(a, b)
    }
    #[inline(always)]
    pub fn mul(a: F32x4, b: F32x4) -> F32x4 {
        f32x4_mul(a, b)
    }
    #[inline(always)]
    pub fn div(a: F32x4, b: F32x4) -> F32x4 {
        f32x4_div(a, b)
    }
    #[inline(always)]
    pub fn neg(a: F32x4) -> F32x4 {
        f32x4_neg(a)
    }
    #[inline(always)]
    pub fn abs(a: F32x4) -> F32x4 {
        f32x4_abs(a)
    }
    #[inline(always)]
    pub fn sqrt(a: F32x4) -> F32x4 {
        f32x4_sqrt(a)
    }

    /// Canonical positive NaN (0x7fc00000) in every lane where `x` is NaN.
    #[inline(always)]
    fn fix_nan(x: F32x4) -> F32x4 {
        let nan = f32x4_ne(x, x);
        v128_bitselect(f32x4_splat(f32::from_bits(0x7fc0_0000)), x, nan)
    }

    /// Lane-wise fmin with the d263 scalar `fmin` semantics.
    #[inline(always)]
    pub fn min(a: F32x4, b: F32x4) -> F32x4 {
        fix_nan(f32x4_min(a, b))
    }

    /// Lane-wise fmax with the d263 scalar `fmax` semantics.
    #[inline(always)]
    pub fn max(a: F32x4, b: F32x4) -> F32x4 {
        fix_nan(f32x4_max(a, b))
    }

    #[inline(always)]
    pub fn cmp_lt(a: F32x4, b: F32x4) -> F32x4 {
        f32x4_lt(a, b)
    }
    #[inline(always)]
    pub fn cmp_le(a: F32x4, b: F32x4) -> F32x4 {
        f32x4_le(a, b)
    }
    #[inline(always)]
    pub fn cmp_gt(a: F32x4, b: F32x4) -> F32x4 {
        f32x4_gt(a, b)
    }
    #[inline(always)]
    pub fn cmp_ge(a: F32x4, b: F32x4) -> F32x4 {
        f32x4_ge(a, b)
    }
    #[inline(always)]
    pub fn cmp_eq(a: F32x4, b: F32x4) -> F32x4 {
        f32x4_eq(a, b)
    }

    #[inline(always)]
    pub fn and(a: F32x4, b: F32x4) -> F32x4 {
        v128_and(a, b)
    }
    #[inline(always)]
    pub fn or(a: F32x4, b: F32x4) -> F32x4 {
        v128_or(a, b)
    }
    #[inline(always)]
    pub fn not(a: F32x4) -> F32x4 {
        v128_not(a)
    }

    /// Lane-wise select: `mask` lanes all-ones pick `a`, zero lanes pick `b`.
    #[inline(always)]
    pub fn select(mask: F32x4, a: F32x4, b: F32x4) -> F32x4 {
        v128_bitselect(a, b, mask)
    }

    #[inline(always)]
    pub fn any_true(mask: F32x4) -> bool {
        v128_any_true(mask)
    }

    #[inline(always)]
    pub fn to_lanes(v: F32x4) -> [f32; 4] {
        [f32x4_extract_lane::<0>(v), f32x4_extract_lane::<1>(v),
         f32x4_extract_lane::<2>(v), f32x4_extract_lane::<3>(v)]
    }
}

#[cfg(not(target_arch = "wasm32"))]
mod imp {
    #[derive(Clone, Copy)]
    pub struct F32x4(pub [f32; 4]);

    #[inline(always)]
    pub fn splat(v: f32) -> F32x4 {
        F32x4([v; 4])
    }
    #[inline(always)]
    pub fn from_lanes(v: [f32; 4]) -> F32x4 {
        F32x4(v)
    }
    #[inline(always)]
    pub unsafe fn load(ptr: *const f32) -> F32x4 {
        let mut a = [0.0f32; 4];
        for i in 0..4 {
            a[i] = core::ptr::read_unaligned(ptr.add(i));
        }
        F32x4(a)
    }
    #[inline(always)]
    pub unsafe fn store(ptr: *mut f32, v: F32x4) {
        for i in 0..4 {
            core::ptr::write_unaligned(ptr.add(i), v.0[i]);
        }
    }
    #[inline(always)]
    pub fn add(a: F32x4, b: F32x4) -> F32x4 {
        F32x4([a.0[0] + b.0[0], a.0[1] + b.0[1], a.0[2] + b.0[2], a.0[3] + b.0[3]])
    }
    #[inline(always)]
    pub fn sub(a: F32x4, b: F32x4) -> F32x4 {
        F32x4([a.0[0] - b.0[0], a.0[1] - b.0[1], a.0[2] - b.0[2], a.0[3] - b.0[3]])
    }
    #[inline(always)]
    pub fn mul(a: F32x4, b: F32x4) -> F32x4 {
        F32x4([a.0[0] * b.0[0], a.0[1] * b.0[1], a.0[2] * b.0[2], a.0[3] * b.0[3]])
    }
    #[inline(always)]
    pub fn div(a: F32x4, b: F32x4) -> F32x4 {
        F32x4([a.0[0] / b.0[0], a.0[1] / b.0[1], a.0[2] / b.0[2], a.0[3] / b.0[3]])
    }
    #[inline(always)]
    pub fn neg(a: F32x4) -> F32x4 {
        F32x4([-a.0[0], -a.0[1], -a.0[2], -a.0[3]])
    }
    #[inline(always)]
    pub fn abs(a: F32x4) -> F32x4 {
        F32x4([a.0[0].abs(), a.0[1].abs(), a.0[2].abs(), a.0[3].abs()])
    }
    #[inline(always)]
    pub fn sqrt(a: F32x4) -> F32x4 {
        F32x4([a.0[0].sqrt(), a.0[1].sqrt(), a.0[2].sqrt(), a.0[3].sqrt()])
    }
    #[inline(always)]
    fn smin(a: f32, b: f32) -> f32 {
        if a.is_nan() || b.is_nan() {
            f32::from_bits(0x7fc0_0000)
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
    fn smax(a: f32, b: f32) -> f32 {
        if a.is_nan() || b.is_nan() {
            f32::from_bits(0x7fc0_0000)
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
    #[inline(always)]
    pub fn min(a: F32x4, b: F32x4) -> F32x4 {
        F32x4([
            smin(a.0[0], b.0[0]), smin(a.0[1], b.0[1]),
            smin(a.0[2], b.0[2]), smin(a.0[3], b.0[3]),
        ])
    }
    #[inline(always)]
    pub fn max(a: F32x4, b: F32x4) -> F32x4 {
        F32x4([
            smax(a.0[0], b.0[0]), smax(a.0[1], b.0[1]),
            smax(a.0[2], b.0[2]), smax(a.0[3], b.0[3]),
        ])
    }
    #[inline(always)]
    fn mask(bit: bool) -> u32 {
        if bit { 0xffff_ffff } else { 0 }
    }
    #[inline(always)]
    pub fn cmp_lt(a: F32x4, b: F32x4) -> F32x4 {
        F32x4([
            f32::from_bits(mask(a.0[0] < b.0[0])), f32::from_bits(mask(a.0[1] < b.0[1])),
            f32::from_bits(mask(a.0[2] < b.0[2])), f32::from_bits(mask(a.0[3] < b.0[3])),
        ])
    }
    #[inline(always)]
    pub fn cmp_le(a: F32x4, b: F32x4) -> F32x4 {
        F32x4([
            f32::from_bits(mask(a.0[0] <= b.0[0])), f32::from_bits(mask(a.0[1] <= b.0[1])),
            f32::from_bits(mask(a.0[2] <= b.0[2])), f32::from_bits(mask(a.0[3] <= b.0[3])),
        ])
    }
    #[inline(always)]
    pub fn cmp_gt(a: F32x4, b: F32x4) -> F32x4 {
        F32x4([
            f32::from_bits(mask(a.0[0] > b.0[0])), f32::from_bits(mask(a.0[1] > b.0[1])),
            f32::from_bits(mask(a.0[2] > b.0[2])), f32::from_bits(mask(a.0[3] > b.0[3])),
        ])
    }
    #[inline(always)]
    pub fn cmp_ge(a: F32x4, b: F32x4) -> F32x4 {
        F32x4([
            f32::from_bits(mask(a.0[0] >= b.0[0])), f32::from_bits(mask(a.0[1] >= b.0[1])),
            f32::from_bits(mask(a.0[2] >= b.0[2])), f32::from_bits(mask(a.0[3] >= b.0[3])),
        ])
    }
    #[inline(always)]
    pub fn cmp_eq(a: F32x4, b: F32x4) -> F32x4 {
        F32x4([
            f32::from_bits(mask(a.0[0] == b.0[0])), f32::from_bits(mask(a.0[1] == b.0[1])),
            f32::from_bits(mask(a.0[2] == b.0[2])), f32::from_bits(mask(a.0[3] == b.0[3])),
        ])
    }
    #[inline(always)]
    fn bits(x: f32) -> u32 {
        x.to_bits()
    }
    #[inline(always)]
    pub fn and(a: F32x4, b: F32x4) -> F32x4 {
        F32x4([
            f32::from_bits(bits(a.0[0]) & bits(b.0[0])),
            f32::from_bits(bits(a.0[1]) & bits(b.0[1])),
            f32::from_bits(bits(a.0[2]) & bits(b.0[2])),
            f32::from_bits(bits(a.0[3]) & bits(b.0[3])),
        ])
    }
    #[inline(always)]
    pub fn or(a: F32x4, b: F32x4) -> F32x4 {
        F32x4([
            f32::from_bits(bits(a.0[0]) | bits(b.0[0])),
            f32::from_bits(bits(a.0[1]) | bits(b.0[1])),
            f32::from_bits(bits(a.0[2]) | bits(b.0[2])),
            f32::from_bits(bits(a.0[3]) | bits(b.0[3])),
        ])
    }
    #[inline(always)]
    pub fn not(a: F32x4) -> F32x4 {
        F32x4([
            f32::from_bits(!bits(a.0[0])), f32::from_bits(!bits(a.0[1])),
            f32::from_bits(!bits(a.0[2])), f32::from_bits(!bits(a.0[3])),
        ])
    }
    #[inline(always)]
    pub fn select(mask: F32x4, a: F32x4, b: F32x4) -> F32x4 {
        F32x4([
            if (bits(mask.0[0]) & 0x8000_0000) != 0 { a.0[0] } else { b.0[0] },
            if (bits(mask.0[1]) & 0x8000_0000) != 0 { a.0[1] } else { b.0[1] },
            if (bits(mask.0[2]) & 0x8000_0000) != 0 { a.0[2] } else { b.0[2] },
            if (bits(mask.0[3]) & 0x8000_0000) != 0 { a.0[3] } else { b.0[3] },
        ])
    }
    #[inline(always)]
    pub fn any_true(mask: F32x4) -> bool {
        (bits(mask.0[0]) | bits(mask.0[1]) | bits(mask.0[2]) | bits(mask.0[3])) != 0
    }
    #[inline(always)]
    pub fn to_lanes(v: F32x4) -> [f32; 4] {
        v.0
    }
}

pub use imp::*;
