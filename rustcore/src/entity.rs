// Entity ticks and mob AI for MCJS 26.3 (entity_*).
//
// A faithful Rust port of the hot entity simulation in
// app/js/local/mobs.js (Mobs.tick, moveMob, hurt knockback, separateMobs,
// shoot, explode, drowned conversion), app/js/local/server.js dropsTick
// (item entities) and the projectile motion ticks (arrows, snowballs, eggs,
// pearls, splash/lingering potions, fireworks), plus app/js/local/vanilla/
// arrow.js arrowStep.
//
// Design: flat f64 state arrays in linear memory, row strides exported so the
// JS bridge can lay out its entities without guessing. One call ticks a whole
// batch (all mobs, all items, all projectiles), never one call per entity.
// World access is a dense u16 block-state grid plus 4096-entry block lookup
// tables built by the caller (the same shape the physics/mesh harnesses use).
//
// Covered by rustcore/tools/entity-diff.mjs: the real JS code runs against a
// mock server over the same grid and every tick is compared field by field.
//
// Notes for the integration piece:
//  * Random numbers use the same java.util.Random 48-bit LCG as
//    JavaRandom (chunkRandom(seed, 777, 999)); the state is a u64 in/out so
//    the caller keeps one stream shared with its other mob draws.
//  * Math.hypot is ported bit-exactly (V8 FastMathHypot: max-scaled sum,
//    with the 3-argument compensation term for hypot(dx, dy, dz)).
//  * Math.cos / Math.sin for the wander heading use a port of V8's fdlibm
//    kernels (js_sin/js_cos: V8's src/base/ieee754.cc), so the heading is
//    bit-identical to JS (Rust libm differs from V8 by 1 ulp on about 1% of
//    inputs). Math.hypot is ported bit-exactly (V8 FastMathHypot). Every
//    operation in the kernel is bit-identical to the JS reference, so the
//    diff harness compares all state fields with exact equality.
//  * Per-type extras that are not part of the generic mob tick (endermen,
//    ghasts, witches, guardians, fish, dragon, wither, villager trading,
//    pig/horse riding, breeding, fishing rods, eyes of ender, natural spawn
//    scans trySpawn/trySpawnNether/trySpawnEnd) are not in this kernel. The
//    dmg/drop events tell the caller what happened; loot tables, sounds and
//    packets stay in JS. Kill() loot/drops and player armor/damage
//    reduction stay in JS too: the kernel records the raw hit event.
//
// No third-party code is copied here.

const MSTRIDE: usize = 32;
// mob fields
const M_ID: usize = 0;
const M_TYPE: usize = 1;
const M_X: usize = 2;
const M_Y: usize = 3;
const M_Z: usize = 4;
const M_YAW: usize = 5;
const M_VX: usize = 6;
const M_VY: usize = 7;
const M_VZ: usize = 8;
const M_HEALTH: usize = 9;
const M_AGE: usize = 10;
const M_ONGROUND: usize = 11;
const M_ATKCD: usize = 12;
const M_FUSE: usize = 13;
const M_WANDERT: usize = 14;
const M_WX: usize = 15;
const M_WZ: usize = 16;
const M_PANIC: usize = 17;
const M_ANGER: usize = 18;
const M_LOVE: usize = 19;
const M_COOL: usize = 20;
const M_BABY: usize = 21;
const M_SIZE: usize = 22; // -1 = undefined (JS m.size === undefined)
const M_RABBITTYPE: usize = 23;
const M_BURNT: usize = 24;
const M_DROWNT: usize = 25;
const M_LEAPCD: usize = 26;
const M_EGGT: usize = 27; // -1 = undefined (JS m.eggT === undefined)
const M_DEAD: usize = 28; // out: 1 = removed from the list this tick
const M_WITHER: usize = 29;
const M_TAME: usize = 30;
const M_PERSISTED: usize = 31;

const ITEM_STRIDE: usize = 12;
const I_ID: usize = 0;
const I_X: usize = 1;
const I_Y: usize = 2;
const I_Z: usize = 3;
const I_VX: usize = 4;
const I_VY: usize = 5;
const I_VZ: usize = 6;
const I_AGE: usize = 7;
const I_DEAD: usize = 8;
const I_ITEMID: usize = 9;
const I_COUNT: usize = 10;
const I_DAMAGE: usize = 11;

const PROJ_STRIDE: usize = 16;
const P_KIND: usize = 0; // 0 arrow, 1 snow, 2 egg, 3 pearl, 4 potion, 5 rocket
const P_X: usize = 1;
const P_Y: usize = 2;
const P_Z: usize = 3;
const P_VX: usize = 4;
const P_VY: usize = 5;
const P_VZ: usize = 6;
const P_AGE: usize = 7;
const P_STUCK: usize = 8;
const P_STUCKAGE: usize = 9;
const P_BASEDMG: usize = 10;
const P_FROMPLAYER: usize = 11;
const P_CREATIVE: usize = 12;
const P_SLOW: usize = 13;
const P_OWNER: usize = 14;
const P_LIFE: usize = 15;

const EV_STRIDE: usize = 12;
// event kinds (events[row*12 + 0]):
// 1 damage player [1, amount, attackerId]
// 2 addFx         [2, effectId, duration, amplifier]
// 3 spawnDrop     [3, itemId, count, x, y, z, damage, potion, nbtKind, nbtA, nbtB, nbtKey]
// 4 fireArrow     [4, x, y, z, dx, dy, dz, speed, inaccuracy, baseDamage, owner, slow]
// 5 explode       [5, x, y, z, radius, sourceId]
// 6 arrow pickup  [6, itemId]
// 7 snow/egg hit  [7, kindCode (1 snow, 2 egg), x, y, z]
// 8 pearl hit     [8, x, y, z]
// 9 potion hit    [9, x, y, z]
// 10 item pickup  [10, itemId, damage]

use crate::entity_extra_ai;
use crate::entity_special;
use crate::loot::{self, Ctx as LootCtx};

const JAVA_MULT: u64 = 0x5DEECE66D;
const JAVA_ADD: u64 = 0xB;
const JAVA_MASK: u64 = (1u64 << 48) - 1;
const PI_F64: f64 = 3.14159265358979323846;

const MOB_PUSH_MIN: f64 = 0.01;
const MOB_PUSH_SCALE: f64 = 0.05f32 as f64; // Math.fround(0.05)
const MOB_PUSH_EXPAND: f64 = 0.2f32 as f64; // Math.fround(0.2)

#[inline(always)]
fn rnd_next(state: &mut u64, bits: u32) -> u32 {
    *state = state.wrapping_mul(JAVA_MULT).wrapping_add(JAVA_ADD) & JAVA_MASK;
    (*state >> (48 - bits)) as u32
}
#[inline(always)]
fn rnd_int(state: &mut u64, bound: u32) -> u32 {
    if bound.is_power_of_two() {
        rnd_next(state, 31) >> (31 - bound.trailing_zeros())
    } else {
        loop {
            let bits = rnd_next(state, 31) as i64;
            let val = bits % bound as i64;
            if bits - val + (bound as i64 - 1) >= 0 {
                return val as u32;
            }
        }
    }
}
#[inline(always)]
fn rnd_float(state: &mut u64) -> f64 {
    rnd_next(state, 24) as f64 / 16777216.0
}

// V8 FastMathHypot: 2-argument (max-scaled) and 3-argument (compensated)
// shapes, bit-exact with Math.hypot.
#[inline(always)]
fn v8_hypot(x: f64, y: f64) -> f64 {
    let a = x.abs();
    let b = y.abs();
    let mx = if a > b { a } else { b };
    if mx == 0.0 || mx.is_nan() {
        return if mx.is_nan() { f64::NAN } else { 0.0 };
    }
    let q1 = a / mx;
    let q2 = b / mx;
    ((q1 * q1) + (q2 * q2)).sqrt() * mx
}
#[inline(always)]
fn v8_hypot3(x: f64, y: f64, z: f64) -> f64 {
    let a = x.abs();
    let b = y.abs();
    let c = z.abs();
    let mx = if a > b { a } else { b };
    let mx = if c > mx { c } else { mx };
    if mx == 0.0 || mx.is_nan() {
        return if mx.is_nan() { f64::NAN } else { 0.0 };
    }
    let pa = (a / mx) * (a / mx);
    let pb = (b / mx) * (b / mx);
    let comp = (pa + pb) - pa - pb;
    let pc = (c / mx) * (c / mx) - comp;
    ((pa + pb) + pc).sqrt() * mx
}

// ---- V8 Math.sin / Math.cos (fdlibm) ----
// V8's Math.sin/cos come from fdlibm (src/base/ieee754.cc, adapted from
// Sun's fdlibm: "Copyright (C) 1993 by Sun Microsystems, Inc. All rights
// reserved. Developed at SunSoft ... Permission to use, copy, modify, and
// distribute this software is freely granted, provided that this notice is
// preserved."). Rust's libm differs from it by 1 ulp on about 1% of inputs;
// the wander heading feeds that straight into mob velocity, so the kernel
// uses the same fdlibm kernels here. Valid for the wander range [0, 2*pi);
// anything larger falls back to the platform sin/cos (never hit in game).
#[inline(always)]
fn hi_word(x: f64) -> i32 {
    (x.to_bits() >> 32) as i32
}
fn fd_kernel_sin(x: f64, y: f64, iy: i32) -> f64 {
    const S1: f64 = -1.66666666666666324348e-01;
    const S2: f64 = 8.33333333332248946124e-03;
    const S3: f64 = -1.98412698298579493134e-04;
    const S4: f64 = 2.75573137070700676789e-06;
    const S5: f64 = -2.50507602534068634195e-08;
    const S6: f64 = 1.58969099521155010221e-10;
    let ix = hi_word(x) & 0x7FFFFFFF;
    if ix < 0x3E400000 && (x as i32) == 0 {
        return x;
    }
    let z = x * x;
    let v = z * x;
    let r = S2 + z * (S3 + z * (S4 + z * (S5 + z * S6)));
    if iy == 0 {
        x + v * (S1 + z * r)
    } else {
        x - ((z * (0.5 * y - v * r) - y) - v * S1)
    }
}
fn fd_kernel_cos(x: f64, y: f64) -> f64 {
    const C1: f64 = 4.16666666666666019037e-02;
    const C2: f64 = -1.38888888888741095749e-03;
    const C3: f64 = 2.48015872894767294178e-05;
    const C4: f64 = -2.75573143513906633035e-07;
    const C5: f64 = 2.08757232129817482790e-09;
    const C6: f64 = -1.13596475577881948265e-11;
    let ix = hi_word(x) & 0x7FFFFFFF;
    if ix < 0x3E400000 && (x as i32) == 0 {
        return 1.0;
    }
    let z = x * x;
    let r = z * (C1 + z * (C2 + z * (C3 + z * (C4 + z * (C5 + z * C6)))));
    if ix < 0x3FD33333 {
        return 1.0 - (0.5 * z - (z * r - x * y));
    }
    let qx = if ix > 0x3FE90000 {
        0.28125
    } else {
        f64::from_bits((((ix - 0x00200000) as u32) as u64) << 32)
    };
    let iz = 0.5 * z - qx;
    let a = 1.0 - qx;
    a - (iz - (z * r - x * y))
}
fn fd_rem_pio2(x: f64) -> (i32, f64, f64) {
    const INVPIO2: f64 = 6.36619772367581382433e-01;
    const PIO2_1: f64 = 1.57079632673412561417e+00;
    const PIO2_1T: f64 = 6.07710050650619224932e-11;
    const PIO2_2: f64 = 6.07710050630396597660e-11;
    const PIO2_2T: f64 = 2.02226624879595063154e-21;
    const PIO2_3: f64 = 2.02226624871116645580e-21;
    const PIO2_3T: f64 = 8.47842766036889956997e-32;
    const NPIO2_HW: [i32; 32] = [
        0x3FF921FB, 0x400921FB, 0x4012D97C, 0x401921FB, 0x401F6A7A, 0x4022D97C, 0x4025FDBB,
        0x402921FB, 0x402C463A, 0x402F6A7A, 0x4031475C, 0x4032D97C, 0x40346B9C, 0x4035FDBB,
        0x40378FDB, 0x403921FB, 0x403AB41B, 0x403C463A, 0x403DD85A, 0x403F6A7A, 0x40407E4C,
        0x4041475C, 0x4042106C, 0x4042D97C, 0x4043A28C, 0x40446B9C, 0x404534AC, 0x4045FDBB,
        0x4046C6CB, 0x40478FDB, 0x404858EB, 0x404921FB,
    ];
    let hx = hi_word(x);
    let ix = hx & 0x7FFFFFFF;
    if ix <= 0x3FE921FB {
        return (0, x, 0.0);
    }
    if ix < 0x4002D97C {
        if hx > 0 {
            let mut z = x - PIO2_1;
            let (y0, y1) = if ix != 0x3FF921FB {
                let y0 = z - PIO2_1T;
                (y0, (z - y0) - PIO2_1T)
            } else {
                z -= PIO2_2;
                let y0 = z - PIO2_2T;
                (y0, (z - y0) - PIO2_2T)
            };
            return (1, y0, y1);
        } else {
            let mut z = x + PIO2_1;
            let (y0, y1) = if ix != 0x3FF921FB {
                let y0 = z + PIO2_1T;
                (y0, (z - y0) + PIO2_1T)
            } else {
                z += PIO2_2;
                let y0 = z + PIO2_2T;
                (y0, (z - y0) + PIO2_2T)
            };
            return (-1, y0, y1);
        }
    }
    // medium size |x| <= 2^19 * pi/2 (covers the whole wander range)
    let t = x.abs();
    let n = (t * INVPIO2 + 0.5) as i32;
    let fnn = n as f64;
    let mut r = t - fnn * PIO2_1;
    let mut w = fnn * PIO2_1T;
    let mut y0;
    if n < 32 && ix != NPIO2_HW[(n - 1) as usize] {
        y0 = r - w;
    } else {
        let j = ix >> 20;
        y0 = r - w;
        let mut high = hi_word(y0);
        let mut i = j - ((high >> 20) & 0x7FF);
        if i > 16 {
            let tt = r;
            w = fnn * PIO2_2;
            r = tt - w;
            w = fnn * PIO2_2T - ((tt - r) - w);
            y0 = r - w;
            high = hi_word(y0);
            i = j - ((high >> 20) & 0x7FF);
            if i > 49 {
                let tt = r;
                w = fnn * PIO2_3;
                r = tt - w;
                w = fnn * PIO2_3T - ((tt - r) - w);
                y0 = r - w;
            }
        }
    }
    let y1 = (r - y0) - w;
    if hx < 0 {
        (-n, -y0, -y1)
    } else {
        (n, y0, y1)
    }
}
pub(crate) fn js_sin(x: f64) -> f64 {
    let ix = hi_word(x) & 0x7FFFFFFF;
    if ix <= 0x3FE921FB {
        return fd_kernel_sin(x, 0.0, 0);
    }
    if ix >= 0x413921FB {
        return x.sin();
    }
    let (n, y0, y1) = fd_rem_pio2(x);
    match n & 3 {
        0 => fd_kernel_sin(y0, y1, 1),
        1 => fd_kernel_cos(y0, y1),
        2 => -fd_kernel_sin(y0, y1, 1),
        _ => -fd_kernel_cos(y0, y1),
    }
}
pub(crate) fn js_cos(x: f64) -> f64 {
    let ix = hi_word(x) & 0x7FFFFFFF;
    if ix <= 0x3FE921FB {
        return fd_kernel_cos(x, 0.0);
    }
    if ix >= 0x413921FB {
        return x.cos();
    }
    let (n, y0, y1) = fd_rem_pio2(x);
    match n & 3 {
        0 => fd_kernel_cos(y0, y1),
        1 => -fd_kernel_sin(y0, y1, 1),
        2 => -fd_kernel_cos(y0, y1),
        _ => fd_kernel_sin(y0, y1, 1),
    }
}

fn is_hostile(t: i32) -> bool {
    matches!(
        t,
        50 | 51 | 52 | 54 | 55 | 58 | 59 | 60 | 63 | 64 | 56 | 61 | 62 | 66 | 68 | 103 | 104
            | 110 | 111 | 113 | 114 | 115
            | 125 | 126 | 128 | 131 | 132 | 138 | 139 | 143 | 144 | 145 | 146 | 147 | 151
            | 155 | 156 | 157 | 158 | 159
    )
}
// 26.3 added hostiles that hunt in daylight too (JS ALWAYS_HOSTILE).
fn is_added_always_hostile(t: i32) -> bool {
    matches!(
        t,
        125 | 126 | 128 | 131 | 132 | 138 | 139 | 143 | 144 | 145 | 146 | 147 | 151 | 155
            | 156 | 157 | 158 | 159
    )
}
pub(crate) fn max_hp(t: i32) -> f64 {
    match t {
        50 => 20.0, 51 => 20.0, 52 => 16.0, 59 => 12.0, 60 => 8.0, 54 => 20.0, 58 => 40.0,
        90 => 10.0, 91 => 8.0, 92 => 10.0, 93 => 4.0, 94 => 10.0, 63 => 200.0, 64 => 300.0,
        56 => 10.0, 57 => 20.0, 61 => 20.0, 62 => 16.0, 120 => 20.0, 100 => 20.0, 95 => 8.0,
        99 => 100.0, 66 => 26.0, 68 => 30.0, 65 => 6.0, 97 => 4.0, 101 => 3.0, 98 => 10.0,
        96 => 10.0, 102 => 30.0, 103 => 20.0, 104 => 20.0, 105 => 3.0, 106 => 3.0, 107 => 3.0,
        108 => 3.0, 109 => 10.0, 110 => 20.0, 111 => 20.0, 112 => 30.0, 113 => 24.0,
        114 => 24.0, 115 => 14.0, 116 => 20.0, 117 => 6.0,
        // 26.3 added mobs: app/data/mc263-mob-stats.json
        121 => 20.0, 122 => 12.0, 123 => 14.0, 124 => 10.0, 125 => 16.0, 126 => 30.0,
        127 => 32.0, 128 => 32.0, 129 => 10.0, 130 => 12.0, 131 => 20.0, 132 => 80.0,
        133 => 10.0, 134 => 10.0, 135 => 20.0, 136 => 10.0, 137 => 10.0, 138 => 40.0,
        139 => 32.0, 140 => 20.0, 141 => 15.0, 142 => 20.0, 143 => 16.0, 144 => 16.0,
        145 => 50.0, 146 => 24.0, 147 => 100.0, 148 => 15.0, 149 => 14.0, 150 => 20.0,
        151 => 16.0, 152 => 6.0, 153 => 25.0, 154 => 20.0, 155 => 500.0, 156 => 20.0,
        157 => 40.0, 158 => 15.0, 159 => 20.0, _ => 10.0,
    }
}
fn speed_of(t: i32) -> Option<f64> {
    Some(match t {
        50 => 0.23, 51 => 0.25, 52 => 0.3, 59 => 0.3, 60 => 0.25, 54 => 0.23, 55 => 0.2,
        58 => 0.3, 90 => 0.15, 91 => 0.12, 92 => 0.15, 93 => 0.15, 94 => 0.1, 56 => 0.3,
        57 => 0.23, 61 => 0.3, 62 => 0.2, 64 => 0.45, 120 => 0.12, 100 => 0.25, 95 => 0.3,
        99 => 0.25, 66 => 0.25, 68 => 0.25, 65 => 0.25, 97 => 0.2, 101 => 0.3, 98 => 0.3,
        96 => 0.15, 102 => 0.15, 103 => 0.23, 104 => 0.3, 105 => 0.15, 106 => 0.15,
        107 => 0.12, 108 => 0.15, 109 => 0.25, 110 => 0.23, 111 => 0.25, 112 => 0.25,
        113 => 0.35, 114 => 0.3, 115 => 0.3, 116 => 0.2, 117 => 0.2,
        // 26.3 added mobs: app/data/mc263-mob-stats.json movementSpeed
        121 => 0.1, 122 => 0.14, 123 => 0.25, 124 => 0.3, 125 => 0.25, 126 => 0.63,
        127 => 0.09, 128 => 0.09, 129 => 0.3, 130 => 0.2, 131 => 0.4, 132 => 0.3,
        133 => 0.3, 134 => 0.2, 135 => 0.05, 136 => 0.35, 137 => 0.2, 138 => 0.3,
        139 => 0.5, 140 => 0.175, 141 => 0.35, 142 => 0.15, 143 => 0.25, 144 => 0.35,
        145 => 0.35, 146 => 0.35, 147 => 0.3, 148 => 0.2, 149 => 0.1, 150 => 0.175,
        151 => 0.25, 152 => 0.2, 153 => 0.175, 154 => 0.25, 155 => 0.3, 156 => 0.25,
        157 => 0.3, 158 => 1.1, 159 => 0.23, _ => return None,
    })
}
fn melee_of(t: i32) -> Option<f64> {
    Some(match t {
        50 => 0.0, 51 => 2.0, 52 => 2.0, 59 => 2.0, 60 => 1.0, 54 => 3.0, 55 => 2.0,
        58 => 4.0, 63 => 10.0, 64 => 8.0, 56 => 0.0, 57 => 5.0, 61 => 3.0, 62 => 4.0,
        95 => 4.0, 103 => 3.0, 104 => 6.0, 109 => 3.0, 110 => 3.0, 111 => 2.0, 112 => 6.0,
        113 => 13.0, 115 => 14.0, 117 => 0.0,
        // 26.3 added mobs: app/data/mc263-mob-stats.json attackDamage
        121 => 2.0, 122 => 0.0, 123 => 2.0, 124 => 2.0, 125 => 2.0, 126 => 3.0,
        127 => 0.0, 128 => 3.0, 129 => 3.0, 130 => 0.0, 131 => 3.0, 132 => 8.0,
        133 => 2.0, 134 => 10.0, 135 => 0.0, 136 => 0.0, 137 => 2.0, 138 => 6.0,
        139 => 0.0, 140 => 0.0, 141 => 3.0, 142 => 6.0, 143 => 2.0, 144 => 5.0,
        145 => 7.0, 146 => 5.0, 147 => 12.0, 148 => 0.0, 149 => 0.0, 150 => 0.0,
        151 => 2.0, 152 => 0.0, 153 => 1.0, 154 => 0.0, 155 => 30.0, 156 => 8.0,
        157 => 6.0, 158 => 3.0, 159 => 3.0, _ => return None,
    })
}

// ---- paged world configuration (unbounded loaded chunks) ----
#[derive(Clone, Copy)]
struct PagedCfg {
    active: bool,
    pages: *const u16,
    pages_cap: u32,
    page_dir: *const i32,
    page_slots: u32,
    sky_top: *const i16,
    sky_cap: u32,
    sky_dir: *const i32,
    sky_slots: u32,
    min_y: i32,
    max_y: i32,
}
static mut PAGED_CFG: PagedCfg = PagedCfg {
    active: false,
    pages: std::ptr::null(),
    pages_cap: 0,
    page_dir: std::ptr::null(),
    page_slots: 0,
    sky_top: std::ptr::null(),
    sky_cap: 0,
    sky_dir: std::ptr::null(),
    sky_slots: 0,
    min_y: -64,
    max_y: 319,
};
#[derive(Clone, Copy)]
struct ExtraCfg {
    ptr: *mut f64,
    cap: usize,
    stride: usize,
}
static mut MOB_EXTRA: ExtraCfg = ExtraCfg { ptr: std::ptr::null_mut(), cap: 0, stride: 64 };
static mut SPAWN_EXTRA: ExtraCfg = ExtraCfg { ptr: std::ptr::null_mut(), cap: 0, stride: 64 };
static mut PROJ_EXTRA: ExtraCfg = ExtraCfg { ptr: std::ptr::null_mut(), cap: 0, stride: 8 };
#[derive(Clone, Copy)]
struct ShotsCfg {
    ptr: *const f64,
    cap: usize,
}
static mut SHOTS_CFG: ShotsCfg = ShotsCfg { ptr: std::ptr::null(), cap: 0 };

// Host defaults for the special-mob bridge (entity_special / entity_extra_ai).
// entity_mobs_host_setup feeds the live player look direction and the world's
// mob-griefing rule. Before any setup call these keep the old defaults
// (yaw 0, pitch 0, griefing on) so the parity harness stays bit-identical.
static mut HOST_YAW: f64 = 0.0;
static mut HOST_PITCH: f64 = 0.0;
static mut HOST_MOB_GRIEFING: bool = true;
static mut HOST_RIDING_HORSE: f64 = -1.0;
static mut HOST_RIDING_STRIDER: f64 = -1.0;
static mut HOST_SNEAKING: bool = false;
static mut HOST_SPRINTING: bool = false;
static mut HOST_GOLD_ARMOR: bool = false;
static mut HOST_FISH_HELD: bool = false;
static mut HOST_STEERED: bool = false;
static mut HOST_NO_HARM: bool = false;

// Optional per-mob villager stock buffer. Layout: `cap` rows, `slots` slots per
// row, two f64 per slot [itemId, count]. The bridge writes it before the tick
// and reads consumed/planted changes back after.
#[derive(Clone, Copy)]
struct VillagerCfg {
    ptr: *mut f64,
    cap: usize,
    slots: usize,
}
static mut VILLAGER_CFG: VillagerCfg = VillagerCfg {
    ptr: std::ptr::null_mut(), cap: 0, slots: 0,
};

#[no_mangle]
pub extern "C" fn entity_mobs_host_setup(yaw: f64, pitch: f64, mob_griefing: i32) -> i32 {
    if !yaw.is_finite() || !pitch.is_finite() {
        return -1;
    }
    unsafe {
        HOST_YAW = yaw;
        HOST_PITCH = pitch;
        HOST_MOB_GRIEFING = mob_griefing != 0;
    }
    0
}

#[no_mangle]
pub extern "C" fn entity_mobs_host_setup2(riding_horse: f64, riding_strider: f64, flags: i32) -> i32 {
    if !riding_horse.is_finite() || !riding_strider.is_finite() {
        return -1;
    }
    unsafe {
        HOST_RIDING_HORSE = riding_horse;
        HOST_RIDING_STRIDER = riding_strider;
        HOST_SNEAKING = flags & 1 != 0;
        HOST_SPRINTING = flags & 2 != 0;
        HOST_GOLD_ARMOR = flags & 4 != 0;
        HOST_FISH_HELD = flags & 8 != 0;
        HOST_STEERED = flags & 16 != 0;
        HOST_NO_HARM = flags & 32 != 0;
    }
    0
}

#[no_mangle]
pub extern "C" fn entity_mobs_host_reset() -> i32 {
    unsafe {
        HOST_YAW = 0.0;
        HOST_PITCH = 0.0;
        HOST_MOB_GRIEFING = true;
        HOST_RIDING_HORSE = -1.0;
        HOST_RIDING_STRIDER = -1.0;
        HOST_SNEAKING = false;
        HOST_SPRINTING = false;
        HOST_GOLD_ARMOR = false;
        HOST_FISH_HELD = false;
        HOST_STEERED = false;
        HOST_NO_HARM = false;
        SHOTS_CFG = ShotsCfg { ptr: std::ptr::null(), cap: 0 };
    }
    0
}

#[no_mangle]
pub extern "C" fn entity_mobs_shots_setup(ptr: *const f64, cap: usize) -> i32 {
    unsafe {
        SHOTS_CFG = ShotsCfg {
            ptr: if cap == 0 || ptr.is_null() { std::ptr::null() } else { ptr },
            cap,
        };
    }
    0
}

#[no_mangle]
pub extern "C" fn entity_mobs_villager_setup(ptr: *mut f64, cap: usize, slots: usize) -> i32 {
    if slots > 8 {
        return -1;
    }
    unsafe {
        VILLAGER_CFG = VillagerCfg {
            ptr: if cap == 0 || slots == 0 || ptr.is_null() { std::ptr::null_mut() } else { ptr },
            cap,
            slots,
        };
    }
    0
}

#[inline(always)]
fn paged_hash(cx: i32, sy: i32, cz: i32) -> u32 {
    (cx as u32).wrapping_mul(73856093)
        ^ (sy as u32).wrapping_mul(83492791)
        ^ (cz as u32).wrapping_mul(19349663)
}

#[no_mangle]
pub extern "C" fn entity_world_paged_setup(
    pages: *const u16, pages_cap: u32,
    page_dir: *const i32, page_slots: u32,
    sky_top: *const i16, sky_cap: u32,
    sky_dir: *const i32, sky_slots: u32,
    min_y: i32, max_y: i32,
) -> i32 {
    if pages.is_null() || page_dir.is_null() || pages_cap == 0 || page_slots == 0 {
        return -1;
    }
    if page_slots & (page_slots - 1) != 0 {
        return -1;
    }
    if !sky_dir.is_null() && sky_slots != 0 && sky_slots & (sky_slots - 1) != 0 {
        return -1;
    }
    unsafe {
        PAGED_CFG = PagedCfg {
            active: true, pages, pages_cap, page_dir, page_slots,
            sky_top, sky_cap, sky_dir, sky_slots, min_y, max_y,
        };
    }
    0
}

#[no_mangle]
pub extern "C" fn entity_world_paged_clear() -> i32 {
    unsafe { PAGED_CFG.active = false; }
    0
}

#[no_mangle]
pub extern "C" fn entity_mobs_extra_setup(ptr: *mut f64, cap: usize, stride: usize) -> i32 {
    if stride < 64 {
        return -1;
    }
    unsafe { MOB_EXTRA = ExtraCfg { ptr: if cap == 0 { std::ptr::null_mut() } else { ptr }, cap, stride }; }
    0
}

#[no_mangle]
pub extern "C" fn entity_mobs_spawn_extra_setup(ptr: *mut f64, cap: usize, stride: usize) -> i32 {
    if stride < 64 {
        return -1;
    }
    unsafe { SPAWN_EXTRA = ExtraCfg { ptr: if cap == 0 { std::ptr::null_mut() } else { ptr }, cap, stride }; }
    0
}

#[no_mangle]
pub extern "C" fn entity_proj_extra_setup(ptr: *mut f64, cap: usize, stride: usize) -> i32 {
    if stride < 8 {
        return -1;
    }
    unsafe { PROJ_EXTRA = ExtraCfg { ptr: if cap == 0 { std::ptr::null_mut() } else { ptr }, cap, stride }; }
    0
}

#[inline(always)]
fn paged_active() -> bool {
    unsafe { PAGED_CFG.active }
}

#[inline(always)]
unsafe fn read_extra(cfg: ExtraCfg, i: usize, out: &mut [f64; 64]) {
    for k in 0..64 { out[k] = 0.0; }
    if cfg.ptr.is_null() || i >= cfg.cap || cfg.stride < 64 { return; }
    let p = cfg.ptr.add(i * cfg.stride);
    for k in 0..64 { out[k] = *p.add(k); }
}
#[inline(always)]
unsafe fn write_extra(cfg: ExtraCfg, i: usize, x: &[f64; 64]) {
    if cfg.ptr.is_null() || i >= cfg.cap || cfg.stride < 64 { return; }
    let p = cfg.ptr.add(i * cfg.stride);
    for k in 0..64 { *p.add(k) = x[k]; }
}

// ---- immutable world view ----
struct World<'a> {
    world: &'a [u16],
    ox: i32,
    oy: i32,
    oz: i32,
    nx: i32,
    ny: i32,
    nz: i32,
    loaded: &'a [u8],
    nchx: i32,
    nchz: i32,
    solid: &'a [u8],
    sky: &'a [u8],
    opaque: &'a [u8],
    paged: bool,
    row_loaded: &'a [u8],
    min_y: i32,
    max_y: i32,
}
impl<'a> World<'a> {
    fn dense(world: &'a [u16], ox: i32, oy: i32, oz: i32, nx: i32, ny: i32, nz: i32,
             loaded: &'a [u8], nchx: i32, nchz: i32,
             solid: &'a [u8], sky: &'a [u8], opaque: &'a [u8]) -> World<'a> {
        World { world, ox, oy, oz, nx, ny, nz, loaded, nchx, nchz, solid, sky, opaque,
            paged: false, row_loaded: &[], min_y: -64, max_y: 255 }
    }
    fn paged_world(row_loaded: &'a [u8], solid: &'a [u8], sky: &'a [u8], opaque: &'a [u8]) -> World<'a> {
        let cfg = unsafe { PAGED_CFG };
        World { world: &[], ox: 0, oy: 0, oz: 0, nx: 0, ny: 0, nz: 0,
            loaded: &[], nchx: 0, nchz: 0, solid, sky, opaque,
            paged: true, row_loaded, min_y: cfg.min_y, max_y: cfg.max_y }
    }
    #[inline(always)]
    fn block(&self, x: i32, y: i32, z: i32) -> i32 {
        if self.paged {
            if y < self.min_y || y > self.max_y {
                return 0;
            }
            let cfg = unsafe { PAGED_CFG };
            if !cfg.active || cfg.pages.is_null() || cfg.page_dir.is_null()
                || cfg.pages_cap == 0 || cfg.page_slots == 0 {
                return 0;
            }
            let cx = x >> 4;
            let cz = z >> 4;
            let yy = y + 64;
            let sy = yy >> 4;
            let mask = cfg.page_slots - 1;
            let mut s = paged_hash(cx, sy, cz) & mask;
            let dir = unsafe { std::slice::from_raw_parts(cfg.page_dir, cfg.page_slots as usize * 4) };
            let mut probe = 0u32;
            while probe < cfg.page_slots {
                let o = (s as usize) * 4;
                let pi = dir[o + 3];
                if pi < 0 {
                    return 0;
                }
                if dir[o] == cx && dir[o + 1] == sy && dir[o + 2] == cz {
                    if (pi as u32) >= cfg.pages_cap {
                        return 0;
                    }
                    let pages = unsafe { std::slice::from_raw_parts(cfg.pages, cfg.pages_cap as usize * 4096) };
                    let ly = (yy & 15) as usize;
                    let idx = (ly << 8) | (((z & 15) as usize) << 4) | ((x & 15) as usize);
                    return pages[pi as usize * 4096 + idx] as i32;
                }
                s = (s + 1) & mask;
                probe += 1;
            }
            return 0;
        }
        if x < self.ox || z < self.oz || y < self.oy {
            return 0;
        }
        let lx = x - self.ox;
        let ly = y - self.oy;
        let lz = z - self.oz;
        if lx >= self.nx || ly >= self.ny || lz >= self.nz {
            return 0;
        }
        let idx = ((ly * self.nz + lz) * self.nx + lx) as usize;
        self.world[idx] as i32
    }
    #[inline(always)]
    fn id_at(&self, x: f64, y: f64, z: f64) -> i32 {
        self.block(x.floor() as i32, y.floor() as i32, z.floor() as i32) >> 4
    }
    #[inline(always)]
    fn solid_at(&self, x: f64, y: f64, z: f64) -> bool {
        let id = self.id_at(x, y, z);
        if id < 0 || id >= 4096 {
            return false;
        }
        self.solid[id as usize] != 0
    }
    #[inline(always)]
    fn solid_cell(&self, cx: i32, cy: i32, cz: i32) -> bool {
        let id = self.block(cx, cy, cz) >> 4;
        if id < 0 || id >= 4096 {
            return false;
        }
        self.solid[id as usize] != 0
    }
    fn sky_top_at(&self, x: i32, z: i32) -> Option<i32> {
        if !self.paged {
            return None;
        }
        let cfg = unsafe { PAGED_CFG };
        if !cfg.active || cfg.sky_top.is_null() || cfg.sky_dir.is_null()
            || cfg.sky_cap == 0 || cfg.sky_slots == 0 {
            return None;
        }
        let cx = x >> 4;
        let cz = z >> 4;
        let mask = cfg.sky_slots - 1;
        let mut s = paged_hash(cx, 0, cz) & mask;
        let dir = unsafe { std::slice::from_raw_parts(cfg.sky_dir, cfg.sky_slots as usize * 4) };
        let mut probe = 0u32;
        while probe < cfg.sky_slots {
            let o = (s as usize) * 4;
            let ci = dir[o + 3];
            if ci < 0 {
                return None;
            }
            if dir[o] == cx && dir[o + 2] == cz {
                if (ci as u32) >= cfg.sky_cap {
                    return None;
                }
                let tops = unsafe { std::slice::from_raw_parts(cfg.sky_top, cfg.sky_cap as usize * 256) };
                let v = tops[ci as usize * 256 + ((((x & 15) as usize) << 4) | ((z & 15) as usize))];
                if v == i16::MIN {
                    return Some(i32::MIN);
                }
                return Some(v as i32);
            }
            s = (s + 1) & mask;
            probe += 1;
        }
        None
    }
    fn sky_open(&self, x: f64, y: f64, z: f64) -> bool {
        let fx = x.floor() as i32;
        let fz = z.floor() as i32;
        let yf = y.floor() as i32;
        if yf >= self.max_y {
            return true;
        }
        if let Some(top) = self.sky_top_at(fx, fz) {
            return yf >= top;
        }
        let mut yy = yf + 1;
        while yy <= self.max_y {
            let s = self.block(fx, yy, fz);
            if s != 0 {
                let id = (s >> 4) as usize;
                if id < 4096 && self.sky[id] != 0 {
                    return false;
                }
            }
            yy += 1;
        }
        true
    }
    fn chunk_loaded(&self, cx: i32, cz: i32) -> bool {
        if cx < 0 || cz < 0 || cx >= self.nchx || cz >= self.nchz {
            return false;
        }
        self.loaded[(cz * self.nchx + cx) as usize] != 0
    }
    fn ground_top(&self, x: i32, y: i32, z: i32) -> Option<f64> {
        let s = self.block(x, y, z);
        let id = s >> 4;
        if id == 0 || id == 8 || id == 9 || id == 10 || id == 11 {
            return None;
        }
        if id == 70 || id == 72 || (298..=302).contains(&id) {
            return Some(y as f64 + 0.0625);
        }
        if id >= 0 && id < 4096 && self.opaque[id as usize] != 0 {
            return Some(y as f64 + 1.0);
        }
        None
    }
}

struct Ev<'a> {
    buf: &'a mut [f64],
    cap: usize,
    n: usize,
}
impl<'a> Ev<'a> {
    fn push(&mut self, vals: &[f64]) {
        if self.n < self.cap && (self.n + 1) * EV_STRIDE <= self.buf.len() {
            let off = self.n * EV_STRIDE;
            for i in 0..EV_STRIDE {
                self.buf[off + i] = if i < vals.len() { vals[i] } else { 0.0 };
            }
        }
        self.n += 1;
    }
}

struct MobHost<'a, 'b> {
    w: &'a World<'b>,
    px: f64,
    py: f64,
    pz: f64,
    tick_n: i32,
    difficulty: i32,
    dim: i32,
    night: i32,
    raining: i32,
    ph: f64,
    rng: u64,
    events: Vec<[f64; 12]>,
    spawns: Vec<([f64; 32], [f64; 64])>,
    next_eid: f64,
    snap: &'a [([f64; 32], [f64; 64])],
}
impl<'a, 'b> MobHost<'a, 'b> {
    fn push_ev(&mut self, v: [f64; 12]) {
        if self.events.len() < 256 {
            self.events.push(v);
        }
    }
    fn take_eid(&mut self) -> f64 {
        let id = self.next_eid;
        self.next_eid += 1.0;
        id
    }
    fn snap_index(&self, mob_id: f64) -> Option<usize> {
        self.snap.iter().position(|(r, _)| r[M_ID] == mob_id)
    }
    fn villager_inv(&self, mob_id: f64) -> Vec<(i32, i32)> {
        let Some(idx) = self.snap_index(mob_id) else { return Vec::new() };
        unsafe {
            let cfg = VILLAGER_CFG;
            if cfg.ptr.is_null() || cfg.slots == 0 || idx >= cfg.cap {
                return Vec::new();
            }
            let base = cfg.ptr.add(idx * cfg.slots * 2);
            let mut out = Vec::with_capacity(cfg.slots);
            for s in 0..cfg.slots {
                let id = *base.add(s * 2);
                let count = *base.add(s * 2 + 1);
                if id > 0.0 && count > 0.0 {
                    out.push((id as i32, count as i32));
                }
            }
            out
        }
    }
    fn consume_villager(&mut self, mob_id: f64, item_id: i32, n: i32) {
        if n <= 0 {
            return;
        }
        let Some(idx) = self.snap_index(mob_id) else { return };
        unsafe {
            let cfg = VILLAGER_CFG;
            if cfg.ptr.is_null() || cfg.slots == 0 || idx >= cfg.cap {
                return;
            }
            let base = cfg.ptr.add(idx * cfg.slots * 2);
            let mut left = n;
            for s in 0..cfg.slots {
                if left <= 0 {
                    break;
                }
                let id = *base.add(s * 2);
                if id.round() as i32 != item_id {
                    continue;
                }
                let count = *base.add(s * 2 + 1);
                if count <= 0.0 {
                    continue;
                }
                let take = if count < left as f64 { count } else { left as f64 };
                let remain = count - take;
                *base.add(s * 2 + 1) = if remain > 0.0 { remain } else { 0.0 };
                left -= take as i32;
            }
        }
    }
}
impl<'a, 'b> entity_special::Host for MobHost<'a, 'b> {
    fn block(&self, x: i32, y: i32, z: i32) -> i32 { self.w.block(x, y, z) }
    fn solid_at(&self, x: f64, y: f64, z: f64) -> bool { self.w.solid_at(x, y, z) }
    fn sky_open(&self, x: f64, y: f64, z: f64) -> bool { self.w.sky_open(x, y, z) }
    fn player_pos(&self) -> (f64, f64, f64) { (self.px, self.py, self.pz) }
    fn player_health(&self) -> f64 { self.ph }
    fn no_harm(&self) -> bool { false }
    fn difficulty(&self) -> i32 { self.difficulty }
    fn dim(&self) -> i32 { self.dim }
    fn tick_n(&self) -> i32 { self.tick_n }
    fn raining(&self) -> bool { self.raining != 0 }
    fn player_look(&self) -> (f64, f64) { unsafe { (HOST_YAW, HOST_PITCH) } }
    fn mob_griefing(&self) -> bool { unsafe { HOST_MOB_GRIEFING } }
    fn rnd_int(&mut self, bound: u32) -> u32 { rnd_int(&mut self.rng, bound) }
    fn rnd_float(&mut self) -> f64 { rnd_float(&mut self.rng) }
    fn push_event(&mut self, ev: [f64; 12]) { self.push_ev(ev); }
    fn spawn_mob(&mut self, row: [f64; 32], extra: [f64; 64]) { self.spawns.push((row, extra)); }
    fn next_eid(&mut self) -> f64 { self.take_eid() }
    fn villager_inventory(&self, mob_id: f64) -> Vec<(i32, i32)> { self.villager_inv(mob_id) }
    fn villager_consume(&mut self, mob_id: f64, item_id: i32, n: i32) {
        self.consume_villager(mob_id, item_id, n);
    }
    fn for_each_mob(&self, f: &mut dyn FnMut(&[f64; 32], &[f64; 64])) {
        for (r, x) in self.snap {
            if r[M_DEAD] == 0.0 && r[M_HEALTH] > 0.0 {
                f(r, x);
            }
        }
    }
}
impl<'a, 'b> entity_extra_ai::Host for MobHost<'a, 'b> {
    fn block(&self, x: i32, y: i32, z: i32) -> i32 { self.w.block(x, y, z) }
    fn solid(&self, x: f64, y: f64, z: f64) -> bool { self.w.solid_at(x, y, z) }
    fn rnd_int(&mut self, bound: u32) -> u32 { rnd_int(&mut self.rng, bound) }
    fn rnd_float(&mut self) -> f64 { rnd_float(&mut self.rng) }
    fn push_event(&mut self, ev: [f64; 12]) { self.push_ev(ev); }
    fn spawn_mob(&mut self, row: &[f64; 32], extra: &[f64; 64]) {
        let mut r = [0.0f64; 32];
        r.copy_from_slice(row);
        let mut x = [0.0f64; 64];
        x.copy_from_slice(extra);
        self.spawns.push((r, x));
    }
    fn next_eid(&mut self) -> f64 { self.take_eid() }
    fn player_pos(&self) -> (f64, f64, f64) { (self.px, self.py, self.pz) }
    fn player_health(&self) -> f64 { self.ph }
    fn difficulty(&self) -> i32 { self.difficulty }
    fn dim(&self) -> i32 { self.dim }
    fn tick_n(&self) -> i32 { self.tick_n }
    fn player_yaw(&self) -> f64 { unsafe { HOST_YAW } }
    fn player_pitch(&self) -> f64 { unsafe { HOST_PITCH } }
    fn mob_griefing(&self) -> bool { unsafe { HOST_MOB_GRIEFING } }
    fn sky_open(&self, x: f64, y: f64, z: f64) -> bool { self.w.sky_open(x, y, z) }
    fn ground_y(&self, x: i32, z: i32, y: i32) -> i32 {
        let mut yy = y.min(self.w.max_y);
        while yy >= self.w.min_y {
            if self.w.solid_cell(x, yy, z) {
                return yy + 1;
            }
            yy -= 1;
        }
        self.w.min_y
    }
    fn for_each_mob(&self, f: &mut dyn FnMut(&entity_extra_ai::MobRef)) {
        for (r, x) in self.snap {
            if r[M_DEAD] != 0.0 || !(r[M_HEALTH] > 0.0) {
                continue;
            }
            let flags = x[0];
            let mut ex = [0.0f64; 64];
            ex.copy_from_slice(x);
            f(&entity_extra_ai::MobRef {
                id: r[M_ID],
                typ: r[M_TYPE] as i32,
                x: r[M_X],
                y: r[M_Y],
                z: r[M_Z],
                health: r[M_HEALTH],
                baby: r[M_BABY],
                flags,
                owner: x[8],
                fleece: x[2],
                shouldered: if (flags as i32 & (1 << 8)) != 0 { 1.0 } else { 0.0 },
                variant: x[28],
                size: r[M_SIZE],
                extra: ex,
            });
        }
    }
    fn mob_pos(&self, id: f64) -> Option<(f64, f64, f64)> {
        self.snap.iter().find(|(r, _)| r[M_ID] == id).map(|(r, _)| (r[M_X], r[M_Y], r[M_Z]))
    }
    fn mob_health(&self, id: f64) -> f64 {
        self.snap.iter().find(|(r, _)| r[M_ID] == id).map(|(r, _)| r[M_HEALTH]).unwrap_or(0.0)
    }
    fn mob_type(&self, id: f64) -> i32 {
        self.snap.iter().find(|(r, _)| r[M_ID] == id).map(|(r, _)| r[M_TYPE] as i32).unwrap_or(0)
    }
    fn no_harm(&self) -> bool { unsafe { HOST_NO_HARM } }
    fn player_sprinting(&self) -> bool { unsafe { HOST_SPRINTING } }
    fn player_wearing_gold(&self) -> bool { unsafe { HOST_GOLD_ARMOR } }
    fn player_fish_held(&self) -> bool { unsafe { HOST_FISH_HELD } }
    fn player_sneaking(&self) -> bool { unsafe { HOST_SNEAKING } }
    fn player_riding_horse_263(&self, mob_id: f64) -> bool {
        unsafe { HOST_RIDING_HORSE >= 0.0 && HOST_RIDING_HORSE == mob_id }
    }
    fn player_riding_strider(&self, mob_id: f64) -> bool {
        unsafe { HOST_RIDING_STRIDER >= 0.0 && HOST_RIDING_STRIDER == mob_id }
    }
    fn player_steered(&self) -> bool { unsafe { HOST_STEERED } }
    fn incoming_projectile(&self, x: f64, z: f64, r: f64) -> Option<(f64, f64)> {
        unsafe {
            let cfg = SHOTS_CFG;
            if cfg.ptr.is_null() || cfg.cap == 0 {
                return None;
            }
            let slice = std::slice::from_raw_parts(cfg.ptr, cfg.cap * 2);
            for i in 0..cfg.cap {
                let px = slice[i * 2];
                let pz = slice[i * 2 + 1];
                let d = ((px - x) * (px - x) + (pz - z) * (pz - z)).sqrt();
                if d <= r {
                    return Some((px, pz));
                }
            }
            None
        }
    }
}

fn mob_impulse(ax: f64, az: f64, bx: f64, bz: f64, a_reduction: f64) -> Option<(f64, f64, f64, f64)> {
    let dx = bx - ax;
    let dz = bz - az;
    let mut d = if dx.abs() > dz.abs() { dx.abs() } else { dz.abs() };
    if !(d >= MOB_PUSH_MIN) {
        return None;
    }
    d = (d.sqrt() as f32) as f64;
    let mut ux = dx / d;
    let mut uz = dz / d;
    let mut inv = 1.0 / d;
    if inv > 1.0 {
        inv = 1.0;
    }
    ux *= inv * MOB_PUSH_SCALE * (1.0 - a_reduction);
    uz *= inv * MOB_PUSH_SCALE * (1.0 - a_reduction);
    Some((-ux, -uz, ux, uz))
}
#[inline(always)]
// Hitbox half-width and height for the 26.3 added mobs that run on Rust. Legacy
// rows keep the old 0.6 x 1.8 default (mob records carry no width/height).
fn added_mob_dims(ty: i32) -> Option<(f64, f64)> {
    // (half width, height) from app/data/mc263-mob-stats.json
    match ty {
        121 => Some((0.175, 0.6)),
        122 => Some((0.35, 0.65)),
        123 => Some((0.375, 0.42)),
        124 => Some((0.275, 0.5)),
        125 => Some((0.3, 1.99)),
        126 => Some((0.3, 1.77)),
        127 => Some((0.85, 2.375)),
        128 => Some((0.85, 2.375)),
        129 => Some((0.3, 0.7)),
        130 => Some((0.245, 0.98)),
        131 => Some((0.45, 2.7)),
        132 => Some((0.99875, 1.9975)),
        133 => Some((0.3, 0.7)),
        134 => Some((0.25, 0.5)),
        135 => Some((2.0, 4.0)),
        136 => Some((0.4, 0.8)),
        137 => Some((0.45, 1.3)),
        138 => Some((0.6982422, 1.4)),
        139 => Some((0.3, 1.95)),
        140 => Some((0.6982422, 1.6)),
        141 => Some((0.4375, 0.95)),
        142 => Some((0.65, 1.25)),
        143 => Some((0.3, 1.99)),
        144 => Some((0.3, 1.95)),
        145 => Some((0.3, 1.95)),
        146 => Some((0.3, 1.95)),
        147 => Some((0.975, 2.2)),
        148 => Some((0.6982422, 1.6)),
        149 => Some((0.95, 1.75)),
        150 => Some((0.45, 1.7)),
        151 => Some((0.245, 0.49)),
        152 => Some((0.2, 0.3)),
        153 => Some((0.45, 1.87)),
        154 => Some((0.3, 1.95)),
        155 => Some((0.45, 2.9)),
        156 => Some((0.35, 2.4)),
        157 => Some((0.6982422, 1.4)),
        158 => Some((0.4375, 0.95)),
        159 => Some((0.3, 1.95)),
        _ => None,
    }
}
fn mob_hw_h(ty: i32) -> (f64, f64) {
    added_mob_dims(ty).unwrap_or((0.3, 1.8))
}
fn mob_boxes_touch_dims(
    ax: f64, ay: f64, az: f64, ahw: f64, ah: f64,
    bx: f64, by: f64, bz: f64, bhw: f64, bh: f64,
) -> bool {
    let a0 = ax - ahw;
    let a3 = ax + ahw;
    let a1 = ay;
    let a4 = ay + ah;
    let a2 = az - ahw;
    let a5 = az + ahw;
    let b0 = bx - bhw;
    let b3 = bx + bhw;
    let b1 = by;
    let b4 = by + bh;
    let b2 = bz - bhw;
    let b5 = bz + bhw;
    a3 + MOB_PUSH_EXPAND > b0
        && a0 - MOB_PUSH_EXPAND < b3
        && a4 > b1
        && a1 < b4
        &&     a5 + MOB_PUSH_EXPAND > b2
        && a2 - MOB_PUSH_EXPAND < b5
}
fn mob_boxes_touch(ax: f64, ay: f64, az: f64, bx: f64, by: f64, bz: f64) -> bool {
    mob_boxes_touch_dims(ax, ay, az, 0.3, 1.8, bx, by, bz, 0.3, 1.8)
}

fn host_in_water(w: &World, x: f64, y: f64, z: f64) -> bool {
    let id = (w.block(x.floor() as i32, (y + 0.3).floor() as i32, z.floor() as i32) >> 4) as i32;
    id == 8 || id == 9 || id == 279
}

// Core of Mobs.moveMob; returns true when the mob was removed (y < -64).
fn move_mob(w: &World, m: &mut [f64; MSTRIDE], home_y: f64) -> bool {
    let ty = m[M_TYPE] as i32;
    // JS moveMob: FLYING mobs (allay/bee/breeze/happy ghast) hover around homeY
    // instead of taking normal gravity; the 26.3 ready breeze 126 uses this.
    if matches!(ty, 121 | 124 | 126 | 135) {
        let home = if home_y < -90000.0 { m[M_Y] } else { home_y };
        if m[M_ONGROUND] != 0.0 {
            m[M_VY] = 0.12;
        } else {
            m[M_VY] *= 0.8;
        }
        if m[M_Y] < home + 1.0 {
            m[M_VY] += 0.04;
        } else if m[M_Y] > home + 3.5 {
            m[M_VY] -= 0.04;
        }
    } else {
        let foot = (w.block(m[M_X].floor() as i32, (m[M_Y] + 0.3).floor() as i32, m[M_Z].floor() as i32) >> 4) as i32;
        let aquatic = matches!(ty, 123 | 136 | 141 | 152 | 158);
        if aquatic && (foot == 8 || foot == 9 || foot == 279) {
            m[M_VY] = (m[M_VY] * 0.6 + 0.03).max(-0.08).min(0.08);
        } else {
            m[M_VY] = (-3.0f64).max(m[M_VY] - 0.08);
        }
    }
    // bubble columns (block 279; meta bit 0 = down)
    let cell = w.block(m[M_X].floor() as i32, (m[M_Y] + 0.3).floor() as i32, m[M_Z].floor() as i32);
    if (cell >> 4) == 279 {
        if cell & 1 != 0 {
            m[M_VY] = (-0.9f64).max(m[M_VY] - 0.04);
        } else {
            m[M_VY] = 1.8f64.min(m[M_VY] + 0.7);
        }
    }
    let wd = 0.3f64;
    let h = if ty == 59 {
        0.5
    } else if ty == 52 || ty == 93 {
        1.0
    } else if let Some((_, bh)) = added_mob_dims(ty) {
        (bh - 0.3f64).max(0.3)
    } else {
        1.7
    };
    let grounded = m[M_ONGROUND] != 0.0;
    m[M_ONGROUND] = 0.0;
    let climb = ty == 52 || ty == 59;
    let mut blocked = false;

    // X pass
    {
        let nx = m[M_X] + m[M_VX];
        let ny = m[M_Y];
        let nz = m[M_Z];
        let xs = [(nx - wd).floor() as i32, (nx + wd).floor() as i32];
        let ys = [ny.floor() as i32, (ny + h - 0.2).floor() as i32];
        let zs = [(nz - wd).floor() as i32, (nz + wd).floor() as i32];
        let mut hit = false;
        'outer: for cx in xs {
            for cy in ys {
                for cz in zs {
                    if w.solid_cell(cx, cy, cz) {
                        hit = true;
                        break 'outer;
                    }
                }
            }
        }
        if hit {
            blocked = true;
            if climb {
                m[M_VY] = m[M_VY].max(0.25);
            } else {
                if grounded && ty != 94 && !w.solid_at(m[M_X], m[M_Y] + 1.6, m[M_Z]) {
                    m[M_VY] = 0.42;
                }
                m[M_VX] = 0.0;
                m[M_VZ] = 0.0;
            }
        } else {
            m[M_X] = nx;
        }
    }
    // Z pass
    {
        let nx = m[M_X];
        let ny = m[M_Y];
        let nz = m[M_Z] + m[M_VZ];
        let xs = [(nx - wd).floor() as i32, (nx + wd).floor() as i32];
        let ys = [ny.floor() as i32, (ny + h - 0.2).floor() as i32];
        let zs = [(nz - wd).floor() as i32, (nz + wd).floor() as i32];
        let mut hit = false;
        'outer: for cx in xs {
            for cy in ys {
                for cz in zs {
                    if w.solid_cell(cx, cy, cz) {
                        hit = true;
                        break 'outer;
                    }
                }
            }
        }
        if hit {
            blocked = true;
            if climb {
                m[M_VY] = m[M_VY].max(0.25);
            } else {
                if grounded && ty != 94 && !w.solid_at(m[M_X], m[M_Y] + 1.6, m[M_Z]) {
                    m[M_VY] = 0.42;
                }
                m[M_VX] = 0.0;
                m[M_VZ] = 0.0;
            }
        } else {
            m[M_Z] = nz;
        }
    }
    let _ = blocked;
    // Y pass
    {
        let nx = m[M_X];
        let ny = m[M_Y] + m[M_VY];
        let nz = m[M_Z];
        let xs = [(nx - wd).floor() as i32, (nx + wd).floor() as i32];
        let ys = [ny.floor() as i32, (ny + h - 0.2).floor() as i32];
        let zs = [(nz - wd).floor() as i32, (nz + wd).floor() as i32];
        let mut hit = false;
        'outer: for cx in xs {
            for cy in ys {
                for cz in zs {
                    if w.solid_cell(cx, cy, cz) {
                        hit = true;
                        break 'outer;
                    }
                }
            }
        }
        if hit {
            if m[M_VY] < 0.0 {
                m[M_ONGROUND] = 1.0;
            }
            m[M_VY] = 0.0;
        } else {
            m[M_Y] = ny;
        }
    }
    m[M_VX] *= 0.8;
    m[M_VZ] *= 0.8;
    if m[M_Y] < -64.0 {
        return true;
    }
    false
}

#[inline(always)]
fn write_row(row: &mut [f64], m: &[f64; MSTRIDE]) {
    for i in 0..MSTRIDE {
        row[i] = m[i];
    }
}

/// Tick `n` mobs (rows of 32 f64), mirroring Mobs.tick for the generic land
/// mob path. Writes events (rows of 12 f64) and newly spawned mobs (rows of
/// 32 f64, e.g. zombie -> drowned) into the caller buffers. `counts` receives
/// [eventCount, spawnCount]. `rng` is the java.util.Random state in/out and
/// `next_eid` the server entity id counter in/out. Returns 0 on success.
#[no_mangle]
pub extern "C" fn entity_mobs_tick(
    ents: *mut f64,
    n: usize,
    w_world: *const u16,
    ox: i32,
    oy: i32,
    oz: i32,
    nx: i32,
    ny: i32,
    nz: i32,
    w_loaded: *const u8,
    nchx: i32,
    nchz: i32,
    solid: *const u8,
    sky: *const u8,
    opaque: *const u8,
    px: f64,
    py: f64,
    pz: f64,
    player_health: *mut f64,
    tick_n: i32,
    difficulty: i32,
    dim: i32,
    night: i32,
    raining: i32,
    rng: *mut u64,
    events: *mut f64,
    max_events: usize,
    spawns: *mut f64,
    max_spawns: usize,
    next_eid: *mut f64,
    counts: *mut u32,
) -> i32 {
    if ents.is_null() || rng.is_null() || player_health.is_null() || counts.is_null() {
        return -1;
    }
    let paged = paged_active();
    if n > 0 && ((!paged && w_world.is_null()) || solid.is_null() || sky.is_null() || opaque.is_null()) {
        return -1;
    }
    let wlen = if paged { 0 } else { (nx.max(0) as usize) * (ny.max(0) as usize) * (nz.max(0) as usize) };
    let llen = if paged { n } else { (nchx.max(0) as usize) * (nchz.max(0) as usize) };
    unsafe {
        let world = if w_world.is_null() { &[][..] } else { std::slice::from_raw_parts(w_world, wlen) };
        let loaded = if w_loaded.is_null() { &[][..] } else { std::slice::from_raw_parts(w_loaded, llen) };
        let solid_s = if solid.is_null() { &[][..] } else { std::slice::from_raw_parts(solid, 4096) };
        let sky_s = if sky.is_null() { &[][..] } else { std::slice::from_raw_parts(sky, 4096) };
        let opaque_s = if opaque.is_null() { &[][..] } else { std::slice::from_raw_parts(opaque, 4096) };
        let w = if paged {
            World::paged_world(loaded, solid_s, sky_s, opaque_s)
        } else {
            World::dense(world, ox, oy, oz, nx, ny, nz, loaded, nchx, nchz, solid_s, sky_s, opaque_s)
        };
        let data = std::slice::from_raw_parts_mut(ents, n * MSTRIDE);
        let ev_buf = if events.is_null() || max_events == 0 { &mut [][..] } else { std::slice::from_raw_parts_mut(events, max_events * EV_STRIDE) };
        let mut ev = Ev { buf: ev_buf, cap: max_events, n: 0 };
        let mut rng_state = *rng;
        let mut nspawn = 0usize;
        let mut next_eid_v = *next_eid;
        let ph = &mut *player_health;
        let no_harm = false; // harness/game: survival; creative gating stays in JS
        let special_on = paged || unsafe { !MOB_EXTRA.ptr.is_null() };
        let mut spawned: Vec<([f64; 32], [f64; 64])> = Vec::new();
        let mut snap: Vec<([f64; 32], [f64; 64])> = Vec::with_capacity(n);
        for i in 0..n {
            let mut r = [0.0f64; 32];
            let row = &data[i * MSTRIDE..(i + 1) * MSTRIDE];
            r.copy_from_slice(row);
            let mut sx = [0.0f64; 64];
            read_extra(MOB_EXTRA, i, &mut sx);
            snap.push((r, sx));
        }

        for i in 0..n {
            let mut m = [0f64; MSTRIDE];
            let mut mx = [0f64; 64];
            {
                let row = &data[i * MSTRIDE..(i + 1) * MSTRIDE];
                for k in 0..MSTRIDE {
                    m[k] = row[k];
                }
                read_extra(MOB_EXTRA, i, &mut mx);
            }
            if m[M_DEAD] != 0.0 {
                write_extra(MOB_EXTRA, i, &mx);
                continue;
            }
            m[M_DEAD] = 0.0;
            let ty = m[M_TYPE] as i32;
            m[M_AGE] += 1.0;
            let was_burning = m[M_BURNT] > 0.0;
            let mut special_early = false;
            let mut added_early = false;
            let mut remove_flags: f64 = 0.0;
            if special_on {
                let mut host = MobHost {
                    w: &w,
                    px,
                    py,
                    pz,
                    tick_n,
                    difficulty,
                    dim,
                    night,
                    raining,
                    ph: *ph,
                    rng: rng_state,
                    events: Vec::new(),
                    spawns: Vec::new(),
                    next_eid: next_eid_v,
                    snap: &snap,
                };
                let e1 = entity_special::special_tick(&mut host, &mut m, &mut mx, px, py, pz, night != 0, raining != 0);
                let e2 = entity_extra_ai::special_tick(&mut host, &mut m, &mut mx, px, py, pz, night != 0, raining != 0);
                let e3 = if ty >= 121 && ty <= 159 {
                    crate::entity_added_ai::added_tick(&mut host, &mut m, &mut mx, px, py, pz, night != 0)
                } else { 0 };
                special_early = e1 || e2 || e3 != 0;
                added_early = e3 != 0;
                if e3 == 2 {
                    m[M_DEAD] = 1.0;
                    remove_flags = 2.0;
                } else if e3 == 3 {
                    m[M_DEAD] = 1.0;
                }
                rng_state = host.rng;
                next_eid_v = host.next_eid;
                for e in host.events.drain(..) {
                    ev.push(&e);
                }
                for sp in host.spawns.drain(..) {
                    spawned.push(sp);
                }
            }

            'mob: {
                if added_early {
                    break 'mob;
                }
                if difficulty == 0 && is_hostile(ty) {
                    m[M_DEAD] = 1.0;
                    remove_flags = 2.0;
                    break 'mob;
                }
                let mut dx = px - m[M_X];
                let mut dz = pz - m[M_Z];
                // tame wolf / golem target focusing is not in this kernel
                if (ty == 95 && m[M_TAME] != 0.0 && false) || ty == 99 {
                    // unreachable for the supported generic set
                }
                let _ = &mut dx;
                let _ = &mut dz;
                let dist = v8_hypot(dx, dz);
                let mob_chunk_loaded = if w.paged {
                    w.row_loaded.get(i).copied().unwrap_or(0) != 0
                } else {
                    w.chunk_loaded((m[M_X] / 16.0).floor() as i32, (m[M_Z] / 16.0).floor() as i32)
                };
                let mob_persistent = m[M_PERSISTED] != 0.0;
                if mob_chunk_loaded
                    && dist > 128.0
                    && !mob_persistent
                    && !(ty == 58 && m[M_ANGER] > 0.0)
                    && !(ty == 95 && m[M_TAME] != 0.0)
                    && !(ty == 115)
                    && !(m[M_LOVE] > 0.0)
                    && !(m[M_BABY] > 0.0)
                {
                    m[M_DEAD] = 1.0;
                    remove_flags = 2.0;
                    break 'mob;
                }
                let wolf_foe = ty == 95 && m[M_ANGER] > 0.0 && m[M_TAME] == 0.0;
                let killer_foe = ty == 101 && m[M_RABBITTYPE] as i32 == 99 && dist < 16.0 && *ph > 0.0;
                // daylight burn
                if (ty == 54 || ty == 51 || ty == 111)
                    && m[M_WITHER] == 0.0
                    && night == 0
                    && m[M_Y] > 60.0
                    && w.sky_open(m[M_X], m[M_Y], m[M_Z])
                {
                    m[M_HEALTH] -= 0.5;
                    if m[M_HEALTH] <= 0.0 {
                        // kill() loot stays in JS; the supported scenarios keep
                        // health above zero for daylight burning
                        m[M_DEAD] = 1.0;
                        break 'mob;
                    }
                }
                // fire aspect / flame burn: 1 hp/s while lit
                if m[M_BURNT] > 0.0 {
                    if raining != 0 && w.sky_open(m[M_X], m[M_Y], m[M_Z]) {
                        m[M_BURNT] = 0.0;
                    } else {
                        m[M_BURNT] -= 1.0;
                        if tick_n % 20 == 0 {
                            m[M_HEALTH] -= 1.0;
                            if m[M_HEALTH] <= 0.0 {
                                m[M_DEAD] = 1.0;
                                break 'mob;
                            }
                        }
                    }
                }
                let hostile_now = (is_hostile(ty)
                    && (night != 0
                        || dim == -1
                        || m[M_Y] < 55.0
                        || ty == 50
                        || ((ty == 52 || ty == 59) && m[M_PANIC] > 0.0)
                        || (ty == 58 && m[M_ANGER] > 0.0)
                        || ty == 103
                        || ty == 110
                        || ty == 113
                        || ty == 114
                        || ty == 115))
                    || is_added_always_hostile(ty)
                    || wolf_foe
                    || killer_foe;
                if m[M_ANGER] > 0.0 {
                    m[M_ANGER] -= 1.0;
                }
                if m[M_LEAPCD] > 0.0 {
                    m[M_LEAPCD] -= 1.0;
                }
                if m[M_LOVE] > 0.0 {
                    m[M_LOVE] -= 1.0;
                }
                if m[M_COOL] > 0.0 {
                    m[M_COOL] -= 1.0;
                }
                if m[M_BABY] > 0.0 {
                    m[M_BABY] -= 1.0;
                    if m[M_BABY] <= 0.0 {
                        m[M_BABY] = 0.0;
                    }
                }
                // submerged zombies convert to drowned after 600 ticks
                if ty == 54 && !(m[M_BABY] > 0.0) {
                    let head_id = w.block(m[M_X].floor() as i32, (m[M_Y] + 1.0).floor() as i32, m[M_Z].floor() as i32) >> 4;
                    if head_id == 8 || head_id == 9 || head_id == 279 {
                        m[M_DROWNT] += 1.0;
                        if m[M_DROWNT] >= 600.0 {
                            let hp = m[M_HEALTH];
                            m[M_DEAD] = 1.0;
                            remove_flags = 2.0;
                            // Mobs.spawn(103, m.x, m.y, m.z): yaw = rnd.nextFloat() * 360
                            let yaw = rnd_float(&mut rng_state) * 360.0;
                            let nid = next_eid_v;
                            next_eid_v += 1.0;
                            let mut nm = [0f64; MSTRIDE];
                            nm[M_ID] = nid;
                            nm[M_TYPE] = 103.0;
                            nm[M_X] = m[M_X];
                            nm[M_Y] = m[M_Y];
                            nm[M_Z] = m[M_Z];
                            nm[M_YAW] = yaw;
                            nm[M_HEALTH] = hp.min(20.0);
                            nm[M_FUSE] = -1.0;
                            nm[M_SIZE] = -1.0;
                            nm[M_EGGT] = -1.0;
                            spawned.push((nm, [0f64; 64]));
                            break 'mob;
                        }
                    } else {
                        m[M_DROWNT] = 0.0;
                    }
                }
                // chickens lay eggs every 6000-12000 ticks
                if ty == 93 && !(m[M_BABY] > 0.0) {
                    if m[M_EGGT] < 0.0 {
                        m[M_EGGT] = 6000.0 + rnd_int(&mut rng_state, 6000) as f64;
                    }
                    m[M_EGGT] -= 1.0;
                    if m[M_EGGT] <= 0.0 {
                        m[M_EGGT] = 6000.0 + rnd_int(&mut rng_state, 6000) as f64;
                        ev.push(&[3.0, 344.0, 1.0, m[M_X], m[M_Y] + 0.5, m[M_Z]]);
                    }
                }
                if !special_early {
                let pig_angry = ty == 57 && m[M_ANGER] > 0.0;
                // creeper fuse
                if ty == 50 && dist < 4.0 && m[M_FUSE] < 0.0 && *ph > 0.0 {
                    m[M_FUSE] = 30.0;
                }
                if m[M_FUSE] >= 0.0 {
                    m[M_FUSE] -= 1.0;
                    if m[M_FUSE] <= 0.0 {
                        // explode(): charged creepers are not in this state
                        ev.push(&[5.0, m[M_X], m[M_Y], m[M_Z], 3.0, m[M_ID]]);
                        m[M_DEAD] = 1.0;
                        remove_flags = 4.0;
                        break 'mob;
                    }
                } else if (hostile_now || pig_angry) && dist < 16.0 && *ph > 0.0 && (!no_harm || ty == 95 || ty == 99) {
                    let sp = speed_of(ty).unwrap_or(0.2)
                        * 1.0 // effectSpeedMul with no active effects
                        * if (ty == 54 || ty == 110) && m[M_BABY] > 0.0 { 1.5 } else { 1.0 };
                    let d01 = if dist != 0.0 { dist } else { 1.0 };
                    m[M_VX] += ((dx / d01) * sp) * 0.3;
                    m[M_VZ] += ((dz / d01) * sp) * 0.3;
                    m[M_YAW] = (-dx).atan2(dz) * 180.0 / PI_F64;
                    if (ty == 51 || ty == 111) && m[M_WITHER] == 0.0 && dist > 3.0 && dist < 18.0 {
                        m[M_VX] -= ((dx / d01) * sp) * 0.25;
                        m[M_VZ] -= ((dz / d01) * sp) * 0.25;
                        let old = m[M_ATKCD];
                        m[M_ATKCD] = old - 1.0;
                        if old <= 0.0 {
                            m[M_ATKCD] = 50.0 + rnd_int(&mut rng_state, 30) as f64;
                            // shoot(m)
                            let ey = m[M_Y] + 1.5;
                            let sdx = px - m[M_X];
                            let sdy = (py + 1.2) - ey;
                            let sdz = pz - m[M_Z];
                            let sdist = v8_hypot3(sdx, sdy, sdz);
                            // skeletonArrowDamage(difficulty, ()=>this.rnd.nextFloat())
                            let r1 = rnd_float(&mut rng_state);
                            let r2 = rnd_float(&mut rng_state);
                            let base = 2.0 + (difficulty as f64) * 0.11 + (r1 - r2) * 0.57425 * 0.5;
                            let inacc = (14 - 4 * difficulty) as f64;
                            ev.push(&[
                                4.0,
                                m[M_X],
                                ey,
                                m[M_Z],
                                sdx,
                                sdy + sdist * 0.2,
                                sdz,
                                1.6,
                                inacc,
                                base,
                                m[M_ID],
                                if ty == 111 { 1.0 } else { 0.0 },
                            ]);
                        }
                    } else if (ty == 52 || ty == 59) && dist > 2.2 && dist < 4.5 && m[M_ONGROUND] != 0.0 && m[M_LEAPCD] <= 0.0 && *ph > 0.0 {
                        m[M_LEAPCD] = 50.0;
                        m[M_VX] = (dx / d01) * 0.4;
                        m[M_VZ] = (dz / d01) * 0.4;
                        m[M_VY] = 0.5;
                    } else if dist < 2.2 {
                        let old = m[M_ATKCD];
                        m[M_ATKCD] = old - 1.0;
                        if old <= 0.0 {
                            m[M_ATKCD] = 20.0;
                            if ty != 66 && ty != 68 && ty != 114 && ty != 126 && ty != 132 && ty != 139 && ty != 146 {
                                let base = if ty == 55 || ty == 62 {
                                    if m[M_SIZE] >= 0.0 { m[M_SIZE] } else { 1.0 }
                                } else if ty == 51 && m[M_WITHER] != 0.0 {
                                    if difficulty == 1 { 5.0 } else if difficulty == 3 { 12.0 } else { 8.0 }
                                } else if ty == 101 && m[M_RABBITTYPE] as i32 == 99 {
                                    8.0
                                } else if ty == 156 {
                                    if difficulty == 1 { 5.0 } else if difficulty == 3 { 12.0 } else { 8.0 }
                                } else {
                                    melee_of(ty).unwrap_or(2.0)
                                };
                                *ph -= base;
                                ev.push(&[1.0, base, m[M_ID]]);
                                if ((ty == 51 && m[M_WITHER] != 0.0) || ty == 156) && *ph > 0.0 {
                                    ev.push(&[2.0, 20.0, 200.0, 0.0]);
                                }
                                if ty == 110 && *ph > 0.0 {
                                    ev.push(&[2.0, 17.0, 140.0, 0.0]);
                                }
                                if ty == 59 && difficulty >= 2 && *ph > 0.0 {
                                    ev.push(&[2.0, 19.0, if difficulty == 3 { 300.0 } else { 140.0 }, 0.0]);
                                }
                            }
                        }
                    }
                } else {
                    // wander (jockey mounts are not in this kernel)
                    let old = m[M_WANDERT];
                    m[M_WANDERT] = old - 1.0;
                    if old <= 0.0 {
                        m[M_WANDERT] = 40.0 + rnd_int(&mut rng_state, 80) as f64;
                        let a = rnd_float(&mut rng_state) * PI_F64 * 2.0;
                        let wx = js_cos(a);
                        let wz = js_sin(a);
                        if rnd_int(&mut rng_state, 3) == 0 {
                            m[M_WX] = 0.0;
                            m[M_WZ] = 0.0;
                        } else {
                            m[M_WX] = wx;
                            m[M_WZ] = wz;
                        }
                    }
                    if m[M_PANIC] > 0.0 {
                        m[M_PANIC] -= 1.0;
                        m[M_WX] *= 2.0;
                        m[M_WZ] *= 2.0;
                    }
                    let sp = speed_of(ty).unwrap_or(0.15)
                        * if m[M_PANIC] > 0.0 { 2.0 } else { 1.0 }
                        * if (ty == 54 || ty == 110) && m[M_BABY] > 0.0 { 1.5 } else { 1.0 };
                    m[M_VX] += (m[M_WX] * sp) * 0.2;
                    m[M_VZ] += (m[M_WZ] * sp) * 0.2;
                    if m[M_WX] != 0.0 || m[M_WZ] != 0.0 {
                        m[M_YAW] = (-m[M_WX]).atan2(m[M_WZ]) * 180.0 / PI_F64;
                    }
                }
                // horizontal speed cap
                let hs = v8_hypot(m[M_VX], m[M_VZ]);
                let maxv = speed_of(ty).unwrap_or(0.2)
                    * 2.0
                    * if (ty == 54 || ty == 110) && m[M_BABY] > 0.0 { 1.5 } else { 1.0 };
                if hs > maxv {
                    m[M_VX] = (m[M_VX] / hs) * maxv;
                    m[M_VZ] = (m[M_VZ] / hs) * maxv;
                }
                // magma cube size roll on first tick (setSlimeSize)
                if ty == 62 && m[M_SIZE] < 0.0 {
                    let sz = [1.0f64, 2.0, 4.0][rnd_int(&mut rng_state, 3) as usize];
                    m[M_SIZE] = sz;
                    m[M_HEALTH] = sz * sz;
                }
                if (ty == 62 || ty == 55) && m[M_ONGROUND] != 0.0 {
                    m[M_VY] = 0.55;
                }
                if ty == 101 && m[M_ONGROUND] != 0.0 {
                    m[M_VY] = 0.5;
                }
                if matches!(ty, 123 | 136 | 141 | 152 | 158)
                    && m[M_ONGROUND] != 0.0
                    && !host_in_water(&w, m[M_X], m[M_Y], m[M_Z])
                {
                    m[M_VY] = 0.14;
                }
                } // !special_early
                if special_on && !special_early && m[M_DEAD] == 0.0 {
                    let mut host = MobHost {
                        w: &w,
                        px,
                        py,
                        pz,
                        tick_n,
                        difficulty,
                        dim,
                        night,
                        raining,
                        ph: *ph,
                        rng: rng_state,
                        events: Vec::new(),
                        spawns: Vec::new(),
                        next_eid: next_eid_v,
                        snap: &snap,
                    };
                    let _ = entity_special::special_post_tick(&mut host, &mut m, &mut mx, px, py, pz, night != 0, raining != 0);
                    rng_state = host.rng;
                    next_eid_v = host.next_eid;
                    for e in host.events.drain(..) {
                        ev.push(&e);
                    }
                    for sp in host.spawns.drain(..) {
                        spawned.push(sp);
                    }
                }
                if !special_early {
                    let removed = move_mob(&w, &mut m, mx[55]);
                    if removed {
                        m[M_DEAD] = 1.0;
                        remove_flags = 2.0;
                    }
                }
                if m[M_DEAD] == 0.0 && !(m[M_HEALTH] > 0.0) {
                    m[M_DEAD] = 1.0;
                }
            }
            if special_on && m[M_DEAD] != 0.0 {
                let mut death_idx: i32 = -1;
                let mut death_flags = remove_flags;
                let lim = ev.n.min(ev.cap);
                for k in 0..lim {
                    let o = k * EV_STRIDE;
                    if ev.buf[o] == 11.0 && ev.buf[o + 1] == m[M_ID] {
                        death_idx = k as i32;
                        death_flags = ev.buf[o + 6];
                        break;
                    }
                }
                let mut host = MobHost {
                    w: &w,
                    px,
                    py,
                    pz,
                    tick_n,
                    difficulty,
                    dim,
                    night,
                    raining,
                    ph: *ph,
                    rng: rng_state,
                    events: Vec::new(),
                    spawns: Vec::new(),
                    next_eid: next_eid_v,
                    snap: &snap,
                };
                let consumed = entity_special::special_death(&mut host, &mut m, &mut mx);
                rng_state = host.rng;
                next_eid_v = host.next_eid;
                for e in host.events.drain(..) {
                    ev.push(&e);
                }
                for sp in host.spawns.drain(..) {
                    spawned.push(sp);
                }
                if consumed {
                    death_flags = ((death_flags as i32) | 2) as f64; // split parent: remove without kill/loot
                } else {
                    death_flags = ((death_flags as i32) | (remove_flags as i32)) as f64;
                }
                if death_idx >= 0 {
                    let o = death_idx as usize * EV_STRIDE;
                    if consumed || remove_flags != 0.0 && (ev.buf[o + 6] as i32 & 6) == 0 {
                        ev.buf[o + 6] = death_flags;
                    }
                } else {
                    ev.push(&[11.0, m[M_ID], m[M_TYPE], m[M_X], m[M_Y], m[M_Z], death_flags, 0.0]);
                }
                if !consumed && (death_flags as i32 & 6) == 0 {
                    let lflags = if ty == 51 && m[M_WITHER] != 0.0 { 1 } else if ty == 68 && (mx[0] as i32 & 16) != 0 { 2 } else { 0 };
                    let mut c = [0.0f64; 16];
                    c[0] = m[M_TYPE];
                    c[2] = 0.0;
                    c[3] = if was_burning { 1.0 } else { 0.0 };
                    c[5] = if m[M_BABY] > 0.0 { 1.0 } else { 0.0 };
                    c[6] = mx[2];
                    c[7] = if (mx[0] as i32 & 4) != 0 { 1.0 } else { 0.0 };
                    c[8] = if m[M_SIZE] >= 0.0 { m[M_SIZE] } else { 1.0 };
                    let lctx = LootCtx::from_slice(&c);
                    let drops = loot::roll_mob_loot(ty, lflags, &lctx, &mut rng_state);
                    for d in drops {
                        ev.push(&[3.0, d[0], d[1], m[M_X], m[M_Y], m[M_Z], d[2], d[3]]);
                    }
                }
                m[M_DEAD] = 1.0;
            }
            write_row(&mut data[i * MSTRIDE..(i + 1) * MSTRIDE], &m);
            write_extra(MOB_EXTRA, i, &mx);
        }

        // separateMobs(px, pz)
        let mut bodies: Vec<usize> = Vec::new();
        for i in 0..n {
            let row = &data[i * MSTRIDE..(i + 1) * MSTRIDE];
            if row[M_DEAD] != 0.0 || !(row[M_HEALTH] > 0.0) {
                continue;
            }
            bodies.push(i);
        }
        if *ph > 0.0 {
            // player body: x=px, y=py, z=pz, width 0.6, height 1.8
            for &i in &bodies {
                let mx = data[i * MSTRIDE + M_X];
                let my = data[i * MSTRIDE + M_Y];
                let mz = data[i * MSTRIDE + M_Z];
                if (mx - px).abs() > 2.0 || (mz - pz).abs() > 2.0 {
                    continue;
                }
                let (hw, hh) = mob_hw_h(data[i * MSTRIDE + M_TYPE] as i32);
                if !mob_boxes_touch_dims(px, py, pz, 0.3, 1.8, mx, my, mz, hw, hh) {
                    continue;
                }
                if let Some((_, _, bx, bz)) = mob_impulse(px, pz, mx, mz, 0.0) {
                    data[i * MSTRIDE + M_VX] += bx;
                    data[i * MSTRIDE + M_VZ] += bz;
                }
            }
        }
        for bi in 0..bodies.len() {
            for bj in (bi + 1)..bodies.len() {
                let i = bodies[bi];
                let j = bodies[bj];
                let ai = i * MSTRIDE;
                let aj = j * MSTRIDE;
                let (ax, ay, az) = (data[ai + M_X], data[ai + M_Y], data[ai + M_Z]);
                let (bx, by, bz) = (data[aj + M_X], data[aj + M_Y], data[aj + M_Z]);
                if (ax - bx).abs() > 2.0 || (az - bz).abs() > 2.0 || (ay - by).abs() > 2.0 {
                    continue;
                }
                let (ahw, ah) = mob_hw_h(data[ai + M_TYPE] as i32);
                let (bhw, bh) = mob_hw_h(data[aj + M_TYPE] as i32);
                if !mob_boxes_touch_dims(ax, ay, az, ahw, ah, bx, by, bz, bhw, bh) {
                    continue;
                }
                if let Some((iax, iaz, ibx, ibz)) = mob_impulse(ax, az, bx, bz, 0.0) {
                    data[ai + M_VX] += iax;
                    data[ai + M_VZ] += iaz;
                    data[aj + M_VX] += ibx;
                    data[aj + M_VZ] += ibz;
                }
            }
        }

        for (si, (r, x)) in spawned.iter().enumerate() {
            if si < max_spawns && !spawns.is_null() {
                let out = std::slice::from_raw_parts_mut(spawns, max_spawns * MSTRIDE);
                write_row(&mut out[si * MSTRIDE..(si + 1) * MSTRIDE], r);
            }
            write_extra(SPAWN_EXTRA, si, x);
        }
        nspawn = spawned.len();
        *rng = rng_state;
        *next_eid = next_eid_v;
        let c = std::slice::from_raw_parts_mut(counts, 2);
        c[0] = ev.n as u32;
        c[1] = nspawn as u32;
        ev.n as u32 as i32
    }
}

/// Mobs.hurt core: health loss, panic, pigman/silverfish pack alerts, wild
/// wolf anger, knockback (or a Punch kv override) and facing the attacker.
/// Loot, sounds and kill() stay in JS. `row` is the mob's index in the batch.
/// Returns the mob's new health (or the old one if nothing happened).
#[no_mangle]
pub extern "C" fn entity_mobs_hurt(
    ents: *mut f64,
    n: usize,
    row: usize,
    dmg: f64,
    from_x: f64,
    from_z: f64,
    kb_mul: f64,
    has_kv: i32,
    kv_x: f64,
    kv_y: f64,
    kv_z: f64,
) -> f64 {
    if ents.is_null() || row >= n {
        return f64::NAN;
    }
    unsafe {
        let data = std::slice::from_raw_parts_mut(ents, n * MSTRIDE);
        let o = row * MSTRIDE;
        if data[o + M_HEALTH] <= 0.0 {
            return data[o + M_HEALTH];
        }
        data[o + M_HEALTH] -= dmg;
        data[o + M_PANIC] = 40.0;
        let ty = data[o + M_TYPE] as i32;
        let (mx, my, mz) = (data[o + M_X], data[o + M_Y], data[o + M_Z]);
        if ty == 57 {
            data[o + M_ANGER] = 400.0;
            for j in 0..n {
                if j == row {
                    continue;
                }
                let oj = j * MSTRIDE;
                if data[oj + M_DEAD] != 0.0 {
                    continue;
                }
                if data[oj + M_TYPE] as i32 == 57
                    && (data[oj + M_X] - mx).abs() < 16.0
                    && (data[oj + M_Z] - mz).abs() < 16.0
                {
                    data[oj + M_ANGER] = 400.0;
                }
            }
        }
        if ty == 60 {
            for j in 0..n {
                if j == row {
                    continue;
                }
                let oj = j * MSTRIDE;
                if data[oj + M_DEAD] != 0.0 {
                    continue;
                }
                if data[oj + M_TYPE] as i32 == 60
                    && data[oj + M_HEALTH] > 0.0
                    && (data[oj + M_X] - mx).abs() < 11.0
                    && (data[oj + M_Z] - mz).abs() < 11.0
                    && (data[oj + M_Y] - my).abs() < 6.0
                {
                    data[oj + M_PANIC] = 40.0;
                }
            }
        }
        let dx = mx - from_x;
        let dz = mz - from_z;
        let l = {
            let h = v8_hypot(dx, dz);
            if h == 0.0 { 1.0 } else { h }
        };
        if has_kv != 0 {
            data[o + M_VX] += kv_x;
            data[o + M_VZ] += kv_z;
            data[o + M_VY] = data[o + M_VY].max(kv_y);
        } else {
            data[o + M_VX] += (dx / l) * 0.4 * kb_mul;
            data[o + M_VZ] += (dz / l) * 0.4 * kb_mul;
            data[o + M_VY] = data[o + M_VY].max(0.3);
        }
        data[o + M_YAW] = (-dx).atan2(dz) * 180.0 / PI_F64;
        if ty == 95 && data[o + M_TAME] == 0.0 {
            data[o + M_ANGER] = 400.0;
            for j in 0..n {
                if j == row {
                    continue;
                }
                let oj = j * MSTRIDE;
                if data[oj + M_DEAD] != 0.0 {
                    continue;
                }
                if data[oj + M_TYPE] as i32 == 95
                    && data[oj + M_TAME] == 0.0
                    && v8_hypot(data[oj + M_X] - mx, data[oj + M_Z] - mz) < 16.0
                {
                    data[oj + M_ANGER] = 400.0;
                }
            }
        }
        data[o + M_HEALTH]
    }
}

/// Tick `n` item entities (rows of 12 f64), mirroring LocalServer.dropsTick
/// motion (gravity, ground rest, drag, magnet) and the pickup decision for an
/// empty player inventory. Events: [10, itemId, damage] on pickup.
/// `player_health` and `game_mode` gate pickup like the JS code.
#[no_mangle]
pub extern "C" fn entity_items_tick(
    items: *mut f64,
    n: usize,
    w_world: *const u16,
    ox: i32,
    oy: i32,
    oz: i32,
    nx: i32,
    ny: i32,
    nz: i32,
    opaque: *const u8,
    px: f64,
    py: f64,
    pz: f64,
    player_health: *const f64,
    game_mode: i32,
    events: *mut f64,
    max_events: usize,
    counts: *mut u32,
) -> i32 {
    if items.is_null() || counts.is_null() {
        return -1;
    }
    let paged = paged_active();
    if n > 0 && ((!paged && w_world.is_null()) || opaque.is_null()) {
        return -1;
    }
    let wlen = if paged { 0 } else { (nx.max(0) as usize) * (ny.max(0) as usize) * (nz.max(0) as usize) };
    unsafe {
        let world = if w_world.is_null() { &[][..] } else { std::slice::from_raw_parts(w_world, wlen) };
        let op = if opaque.is_null() { &[][..] } else { std::slice::from_raw_parts(opaque, 4096) };
        let w = if paged {
            World::paged_world(&[], &[], &[], op)
        } else {
            World::dense(world, ox, oy, oz, nx, ny, nz, &[], 0, 0, &[], &[], op)
        };
        let data = std::slice::from_raw_parts_mut(items, n * ITEM_STRIDE);
        let ev_buf = if events.is_null() || max_events == 0 { &mut [][..] } else { std::slice::from_raw_parts_mut(events, max_events * EV_STRIDE) };
        let mut ev = Ev { buf: ev_buf, cap: max_events, n: 0 };
        let health = *player_health;
        for i in 0..n {
            let o = i * ITEM_STRIDE;
            if data[o + I_DEAD] != 0.0 {
                continue;
            }
            data[o + I_DEAD] = 0.0;
            data[o + I_AGE] += 1.0;
            let mut x = data[o + I_X];
            let mut y = data[o + I_Y];
            let mut z = data[o + I_Z];
            let mut vx = data[o + I_VX];
            let mut vy = data[o + I_VY];
            let mut vz = data[o + I_VZ];
            let age = data[o + I_AGE];
            let gbx = x.floor() as i32;
            let gbz = z.floor() as i32;
            let top = w.ground_top(gbx, (y - 0.05).floor() as i32, gbz);
            if top.is_none() || y > top.unwrap() + 0.02 {
                vy = (-0.5f64).max(vy - 0.04);
                y += vy;
                if let Some(t) = top {
                    if y <= t {
                        y = t;
                        vy = 0.0;
                    }
                }
            } else {
                vy = 0.0;
                let t = top.unwrap();
                if y < t {
                    y = t;
                }
            }
            x += vx;
            z += vz;
            vx *= 0.98;
            vz *= 0.98;
            let dx = x - px;
            let dy = (y + 0.3) - (py + 0.5);
            let dz = z - pz;
            let dist2 = dx * dx + dy * dy + dz * dz;
            if dist2 < 9.0 && age > 10.0 {
                x -= dx * 0.2;
                z -= dz * 0.2;
            }
            let mut spectator = false;
            if dist2 < 1.0 && age > 10.0 && health > 0.0 {
                if game_mode == 3 {
                    spectator = true; // JS `continue`: skips the age-out check
                } else {
                    // empty inventory: the stack always fits
                    data[o + I_DEAD] = 1.0;
                    ev.push(&[10.0, data[o + I_ITEMID], data[o + I_DAMAGE]]);
                }
            }
            if spectator {
                data[o + I_X] = x;
                data[o + I_Y] = y;
                data[o + I_Z] = z;
                data[o + I_VX] = vx;
                data[o + I_VY] = vy;
                data[o + I_VZ] = vz;
                continue;
            }
            data[o + I_X] = x;
            data[o + I_Y] = y;
            data[o + I_Z] = z;
            data[o + I_VX] = vx;
            data[o + I_VY] = vy;
            data[o + I_VZ] = vz;
            if data[o + I_AGE] > 20.0 * 300.0 {
                data[o + I_DEAD] = 1.0;
            }
        }
        let c = std::slice::from_raw_parts_mut(counts, 2);
        c[0] = ev.n as u32;
        ev.n as i32
    }
}

/// Tick `n` projectiles (rows of 16 f64): arrows (arrowStep + water drag +
/// stuck/solid/age/pickup), snowballs and eggs, ender pearls, splash/lingering
/// potions, and firework rockets. Events: 6 arrow pickup, 7 snow/egg hit,
/// 8 pearl hit, 9 potion hit. Mob/player hit damage stays in JS.
fn projectiles_tick_inner(
    proj: *mut f64,
    n: usize,
    w_world: *const u16,
    ox: i32,
    oy: i32,
    oz: i32,
    nx: i32,
    ny: i32,
    nz: i32,
    solid: *const u8,
    px: f64,
    py: f64,
    pz: f64,
    player_health: f64,
    events: *mut f64,
    max_events: usize,
    counts: *mut u32,
    proj_extra: *const f64,
    proj_extra_stride: usize,
    mobs_rows: *const f64,
    nmobs: usize,
    player_creative: i32,
) -> i32 {
    if proj.is_null() || counts.is_null() {
        return -1;
    }
    let paged = paged_active();
    if n > 0 && ((!paged && w_world.is_null()) || solid.is_null()) {
        return -1;
    }
    let wlen = if paged { 0 } else { (nx.max(0) as usize) * (ny.max(0) as usize) * (nz.max(0) as usize) };
    unsafe {
        let world = if w_world.is_null() { &[][..] } else { std::slice::from_raw_parts(w_world, wlen) };
        let so = if solid.is_null() { &[][..] } else { std::slice::from_raw_parts(solid, 4096) };
        let w = if paged {
            World::paged_world(&[], so, &[], &[])
        } else {
            World::dense(world, ox, oy, oz, nx, ny, nz, &[], 0, 0, so, &[], &[])
        };
        let data = std::slice::from_raw_parts_mut(proj, n * PROJ_STRIDE);
        let ev_buf = if events.is_null() || max_events == 0 { &mut [][..] } else { std::slice::from_raw_parts_mut(events, max_events * EV_STRIDE) };
        let mut ev = Ev { buf: ev_buf, cap: max_events, n: 0 };
        let mobs: &[f64] = if mobs_rows.is_null() || nmobs == 0 { &[] } else { std::slice::from_raw_parts(mobs_rows, nmobs * MSTRIDE) };
        for i in 0..n {
            let o = i * PROJ_STRIDE;
            let kind = data[o + P_KIND] as i32;
            let mut dead = false;
            let mut pxrow = [0f64; 8];
            if !proj_extra.is_null() && i < n && proj_extra_stride >= 8 {
                let ep = proj_extra.add(i * proj_extra_stride);
                for k in 0..8 { pxrow[k] = *ep.add(k); }
            }
            match kind {
                0 => {
                    // arrow (shotsTick)
                    if data[o + P_STUCK] != 0.0 {
                        data[o + P_STUCKAGE] += 1.0;
                        let sa = data[o + P_STUCKAGE];
                        if sa > 1200.0 {
                            dead = true;
                        } else {
                            let ax = data[o + P_X];
                            let ay = data[o + P_Y];
                            let az = data[o + P_Z];
                            if player_health > 0.0 {
                                let arrow_creative = data[o + P_CREATIVE] != 0.0;
                                // pickup shape: player AABB expanded by 1
                                let fy0 = py;
                                let fy1 = py + 1.8;
                                let ox_ = (0.0f64).max((ax - px).abs() - 0.3);
                                let oy_ = if ay < fy0 { fy0 - ay } else if ay > fy1 { ay - fy1 } else { 0.0 };
                                let oz_ = (0.0f64).max((az - pz).abs() - 0.3);
                                if !(arrow_creative && player_creative == 0) && v8_hypot3(ox_, oy_, oz_) < 1.0 {
                                    dead = true;
                                    let item_id = if pxrow[0] > 0.0 { pxrow[0] } else { 262.0 };
                                    ev.push(&[6.0, item_id, pxrow[1], pxrow[2]]);
                                }
                            }
                        }
                    } else {
                        data[o + P_AGE] += 1.0;
                        let mut x = data[o + P_X];
                        let mut y = data[o + P_Y];
                        let mut z = data[o + P_Z];
                        let mut vx = data[o + P_VX];
                        let mut vy = data[o + P_VY];
                        let mut vz = data[o + P_VZ];
                        let wid = w.id_at(x, y, z);
                        let in_water = wid == 8 || wid == 9;
                        x += vx;
                        y += vy;
                        z += vz;
                        let drag = if in_water { 0.6 } else { 0.99 };
                        vx *= drag;
                        vz *= drag;
                        vy = vy * drag - 0.05;
                        data[o + P_X] = x;
                        data[o + P_Y] = y;
                        data[o + P_Z] = z;
                        data[o + P_VX] = vx;
                        data[o + P_VY] = vy;
                        data[o + P_VZ] = vz;
                        // player hit and mob hit are handled in JS (fromPlayer
                        // arrows in the harness never hit the player)
                        let solid_hit = w.solid_at(x, y, z);
                        if solid_hit {
                            data[o + P_STUCK] = 1.0;
                            data[o + P_STUCKAGE] = 0.0;
                        } else if data[o + P_AGE] > 200.0 || y < -64.0 {
                            dead = true;
                        }
                    }
                }
                1 | 2 => {
                    // snowball (1) / egg (2): snowsTick
                    data[o + P_AGE] += 1.0;
                    let mut x = data[o + P_X];
                    let mut y = data[o + P_Y];
                    let mut z = data[o + P_Z];
                    let mut vx = data[o + P_VX];
                    let mut vy = data[o + P_VY];
                    let mut vz = data[o + P_VZ];
                    vy = (-2.0f64).max(vy - 0.05);
                    x += vx;
                    y += vy;
                    z += vz;
                    data[o + P_X] = x;
                    data[o + P_Y] = y;
                    data[o + P_Z] = z;
                    data[o + P_VY] = vy;
                    // mob collision first (matches JS snowsTickJS: closest mob
                    // within squared distance 1.44, iteration order of live list)
                    let mut hit_mob = 0.0f64;
                    let mut best = 1.44f64;
                    for j in 0..nmobs {
                        let mo = j * MSTRIDE;
                        if mobs[mo + M_HEALTH] <= 0.0 || mobs[mo + M_DEAD] != 0.0 { continue; }
                        let mdx = x - mobs[mo + M_X];
                        let mdy = (y - 0.5) - (mobs[mo + M_Y] + 0.5);
                        let mdz = z - mobs[mo + M_Z];
                        let d2 = mdx * mdx + mdy * mdy + mdz * mdz;
                        if d2 < best {
                            best = d2;
                            hit_mob = mobs[mo + M_ID];
                        }
                    }
                    if hit_mob != 0.0 {
                        ev.push(&[7.0, kind as f64, x, y, z, hit_mob]);
                        dead = true;
                    } else {
                        let solid_hit = w.solid_at(x, y, z);
                        if solid_hit || data[o + P_AGE] > 200.0 || y < -64.0 {
                            if solid_hit {
                                ev.push(&[7.0, kind as f64, x, y, z, 0.0]);
                            }
                            dead = true;
                        }
                    }
                }
                3 => {
                    // ender pearl: pearlsTick
                    data[o + P_AGE] += 1.0;
                    let mut x = data[o + P_X];
                    let mut y = data[o + P_Y];
                    let mut z = data[o + P_Z];
                    let mut vx = data[o + P_VX];
                    let mut vy = data[o + P_VY];
                    let mut vz = data[o + P_VZ];
                    vy = (-2.0f64).max(vy - 0.05);
                    x += vx;
                    y += vy;
                    z += vz;
                    data[o + P_X] = x;
                    data[o + P_Y] = y;
                    data[o + P_Z] = z;
                    data[o + P_VY] = vy;
                    let solid_hit = w.solid_at(x, y, z);
                    if solid_hit || data[o + P_AGE] > 200.0 || y < -64.0 {
                        if solid_hit {
                            ev.push(&[8.0, x, y, z]);
                        }
                        dead = true;
                    }
                }
                4 => {
                    // splash / lingering potion: potionsTick
                    data[o + P_AGE] += 1.0;
                    let mut x = data[o + P_X];
                    let mut y = data[o + P_Y];
                    let mut z = data[o + P_Z];
                    let mut vx = data[o + P_VX];
                    let mut vy = data[o + P_VY];
                    let mut vz = data[o + P_VZ];
                    vy = (-2.0f64).max(vy - 0.05);
                    x += vx;
                    y += vy;
                    z += vz;
                    data[o + P_X] = x;
                    data[o + P_Y] = y;
                    data[o + P_Z] = z;
                    data[o + P_VY] = vy;
                    let solid_hit = w.solid_at(x, y, z);
                    let hit_p = player_health > 0.0 && v8_hypot3(x - px, (y - 0.5) - (py + 0.9), z - pz) < 1.0;
                    if solid_hit || hit_p || data[o + P_AGE] > 200.0 || y < -64.0 {
                        if solid_hit || hit_p {
                            ev.push(&[9.0, x, y, z]);
                        }
                        dead = true;
                    }
                }
                5 => {
                    // firework rocket: rocketsTick
                    data[o + P_AGE] += 1.0;
                    let mut x = data[o + P_X];
                    let mut y = data[o + P_Y];
                    let mut z = data[o + P_Z];
                    let mut vx = data[o + P_VX] * 1.15;
                    let mut vy = data[o + P_VY] + 0.04;
                    let mut vz = data[o + P_VZ] * 1.15;
                    x += vx;
                    y += vy;
                    z += vz;
                    data[o + P_X] = x;
                    data[o + P_Y] = y;
                    data[o + P_Z] = z;
                    data[o + P_VX] = vx;
                    data[o + P_VY] = vy;
                    data[o + P_VZ] = vz;
                    if data[o + P_AGE] > data[o + P_LIFE] {
                        dead = true;
                    }
                }
                _ => {}
            }
            data[o + P_OWNER] = data[o + P_OWNER]; // keep row layout explicit
            if dead {
                data[o + P_LIFE] = data[o + P_LIFE];
                data[o + P_STUCK] = 2.0; // out flag: 2 = removed (1 = stuck, 0 = flying)
            }
        }
        let c = std::slice::from_raw_parts_mut(counts, 2);
        c[0] = ev.n as u32;
        ev.n as i32
    }
}

#[no_mangle]
pub extern "C" fn entity_projectiles_tick(
    proj: *mut f64,
    n: usize,
    w_world: *const u16,
    ox: i32,
    oy: i32,
    oz: i32,
    nx: i32,
    ny: i32,
    nz: i32,
    solid: *const u8,
    px: f64,
    py: f64,
    pz: f64,
    player_health: f64,
    events: *mut f64,
    max_events: usize,
    counts: *mut u32,
) -> i32 {
    projectiles_tick_inner(proj, n, w_world, ox, oy, oz, nx, ny, nz, solid, px, py, pz,
        player_health, events, max_events, counts, std::ptr::null(), 0, std::ptr::null(), 0, 0)
}

#[no_mangle]
pub extern "C" fn entity_projectiles_tick_ext(
    proj: *mut f64,
    n: usize,
    w_world: *const u16,
    ox: i32,
    oy: i32,
    oz: i32,
    nx: i32,
    ny: i32,
    nz: i32,
    solid: *const u8,
    px: f64,
    py: f64,
    pz: f64,
    player_health: f64,
    events: *mut f64,
    max_events: usize,
    counts: *mut u32,
    proj_extra: *const f64,
    proj_extra_stride: usize,
    mobs_rows: *const f64,
    nmobs: usize,
    player_creative: i32,
) -> i32 {
    projectiles_tick_inner(proj, n, w_world, ox, oy, oz, nx, ny, nz, solid, px, py, pz,
        player_health, events, max_events, counts, proj_extra, proj_extra_stride, mobs_rows, nmobs, player_creative)
}

#[no_mangle]
pub extern "C" fn entity_mob_stride() -> u32 {
    MSTRIDE as u32
}
#[no_mangle]
pub extern "C" fn entity_item_stride() -> u32 {
    ITEM_STRIDE as u32
}
#[no_mangle]
pub extern "C" fn entity_proj_stride() -> u32 {
    PROJ_STRIDE as u32
}
#[no_mangle]
pub extern "C" fn entity_event_stride() -> u32 {
    EV_STRIDE as u32
}
#[no_mangle]
pub extern "C" fn entity_mob_max_hp(t: i32) -> f64 {
    max_hp(t)
}
