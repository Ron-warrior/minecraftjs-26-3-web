// mcrs — MineCraft Rust Support core, API v4.
//
// Zero-dependency Rust: protocol framing, java.util.Random, the GenLayer
// seed pipeline (u64 wrapping arithmetic — no BigInt anywhere), noise-field
// init + eval kernels (1.8 vanilla simplex/perlin/value), modern
// paletted chunk-section unpacking, and the 1.8 chunk sky/block light flood
// fill over flat section buffers.
//
// Compiled to wasm32-unknown-unknown with NO wasm-bindgen: plain
// `extern "C"` exports over linear memory, so the browser loads it with a
// bare `WebAssembly.instantiate` (no glue, no COOP/COEP requirement).
// Canonical semantics live in loader.js too (pure-JS fallback); the two MUST
// agree — enforced by `mcrs_selftest` (Rust) vs `runMcrsSelfTest` (JS) plus
// hardcoded cross vectors in both.
//
// Build A (canonical, needs a Rust toolchain):
//   rustc --target wasm32-unknown-unknown -O --crate-type cdylib mcrs.rs -o pkg/mcrs_core.wasm
// Build B (no toolchain — faithful WAT translation in mcrs.wat, assembled
// with binaryen in the agent worker; see tools/build-wasm.mjs):
//   identical exports + semantics, verified by the same selftest mask.
// Output: src/mcrs/pkg/mcrs_core.wasm.

// 26.3 density / biome-search pipeline (Rust port of the d263 section of
// app/mcrs/mcrs.wat). Exports d263_* with the same ABI.
mod simd;
mod d263;
// 26.3 Beardifier density contribution (d263 op 33, d263_beardifier_set).
mod beardifier;
// 26.3 terrain stage: aquifer, material rules, carvers (terrain26_*).
mod terrain;
// 26.3 cave/canyon carver, standalone (carver26_*).
mod carver;
// 26.3 noise-based aquifer, standalone (aquifer26_*).
mod aquifer;
pub use aquifer::{
    aquifer26_version, aquifer26_setup, aquifer26_reset, aquifer26_ready,
    aquifer26_surface_level, aquifer26_compute_substance, aquifer26_fill,
};
pub use carver::{
    carver26_version, carver26_setup, carver26_chunk, carver26_mask_ptr,
    carver26_mask_size,
};
// 26.3 surface/material rules stage (surface26_*).
mod surface;
pub use surface::{
    surface26_version, surface26_setup, surface26_apply, surface26_top_material,
};
// 26.3 nether terrain stage (nether26_*) and minecraft:nether_cave carver.
mod nether_cave;
mod nether;
pub use nether_cave::{nether_cave26_version, nether_cave26_chunk};
pub use nether::{nether26_version, nether26_setup, nether26_chunk};
// 26.3 end terrain stage (end26_*) with its exact vanilla LegacyRandomSource/SimplexNoise.
mod end_noise;
mod end;
pub use end::{end26_version, end26_setup, end26_chunk};
// 26.3 decoration stage: placement modifiers, ores and vegetal features (features26_*).
mod features;
mod features_gap;
mod features_gap_g1;
mod features_gap_g2;
mod features_gap_g3;
mod features_gap_g4;
mod features_tpl;
// 26.3 structure placement and terrain fit (structures26_*).
mod structures;
// Fixed-address storage for large caches (keeps the static data segment small).
mod fixedmem;
// 26.3 modern structures: stronghold, ancient city, mansion, trail ruins, fortress, bastion, end city (R7b).
mod structures2;
// 26.3 block-state conversion (convert26_*).
mod convert;
mod codec;
mod templates;
pub use templates::{
    tpl263_clear_stats, tpl263_fallback, tpl263_fallback_count, tpl263_find, tpl263_last_count,
    tpl263_load, tpl263_paint, tpl263_paint_at, tpl263_ready, tpl263_result_len, tpl263_result_ptr,
    tpl263_state_count, tpl263_template_count, tpl263_version,
};
// R9: entity ticks and mob AI (entity_*).
mod loot;
mod loot_tables;
mod entity_special;
mod entity_extra_ai;
mod entity_added_ai;
mod entity;
pub use entity::{
    entity_mobs_tick, entity_mobs_hurt, entity_items_tick, entity_projectiles_tick,
    entity_projectiles_tick_ext, entity_world_paged_setup, entity_world_paged_clear,
    entity_mobs_extra_setup, entity_mobs_spawn_extra_setup, entity_proj_extra_setup,
    entity_mobs_host_setup, entity_mobs_host_setup2, entity_mobs_host_reset, entity_mobs_villager_setup,
    entity_mobs_shots_setup,
    entity_mob_stride, entity_item_stride, entity_proj_stride, entity_event_stride,
    entity_mob_max_hp,
};
pub use loot::{entity_loot_roll, entity_loot_table_for_mob};
// 26.3 fluid rules (fluids26_*).
mod fluids;
// scheduled block-tick queues (ticks26_*).
mod ticks;
// redstone logic and piston planning (redstone26_*).
mod redstone;
// R5: block collision lookup, swept movement, player/boat movement (physics_*).
mod physics;
pub use physics::{
    physics_setup, physics_world_setup, physics_world_state, physics_world_loaded,
    physics_collision_boxes, physics_get_collisions, physics_placement_intersects,
    physics_bubble_motion_y, physics_player_state_count, physics_player_init,
    physics_player_set_state, physics_player_get_state, physics_player_tick,
    physics_player_move, physics_player_move_flying, physics_player_move_heading,
    physics_player_move_with_heading, physics_player_jump, physics_player_update_swimming,
    physics_player_handle_water, physics_player_is_in_lava, physics_player_is_on_ladder,
    physics_player_is_offset_in_liquid, physics_player_push_out_of_blocks,
    physics_player_bubble_drag, physics_player_bubble_air_above, physics_boat_init,
    physics_boat_tick, physics_boat_set_server, physics_detach_removed,
};
// 26.3 chunk-section mesher (mesher26_*).
mod mesher;
// Friend's 26.3 section builder port (mc-render) + its wasm entry (k_*).
pub mod mc_render;
mod models_abi;
mod section_abi;
mod section_batch_abi;
// Strict 26.3 chunk column decoder (k_chunk26_decode_into), live network path.
mod chunk26_abi;
pub use chunk26_abi::{k_chunk26_decode_into, k_chunk26_error, k_chunk26_version};

/// Allocate `len` zero-free bytes for the wasm ABI (leaks until `mc_free`).
#[no_mangle]
pub extern "C" fn mc_alloc(len: usize) -> *mut u8 {
    let mut v: Vec<u8> = Vec::with_capacity(len);
    let p = v.as_mut_ptr();
    core::mem::forget(v);
    p
}

/// Free a buffer from [`mc_alloc`].
#[no_mangle]
pub unsafe extern "C" fn mc_free(ptr: *mut u8, len: usize) {
    if ptr.is_null() {
        return;
    }
    drop(unsafe { Vec::from_raw_parts(ptr, 0, len) });
}
// 26.3-height sky/block light flood fill (light_*).
mod light;

pub use light::{light_compute, light_sections, light_volume};
pub use mesher::{
    mesher26_chunk, mesher26_model_stride, mesher26_quad_stride, mesher26_scratch_len,
    mesher26_scratch_ptr, mesher26_set_fancy, mesher26_setup, mesher26_variant_stride,
};

// ---- varint (protobuf-style LE128, 32-bit) ----

/// Encode `value` as varint into `out[..]`; returns bytes written (1..5).
/// Caller must provide >= 5 bytes.
#[no_mangle]
pub extern "C" fn varint_encode_u32(mut value: u32, out: *mut u8) -> u32 {
    let mut n: u32 = 0;
    unsafe {
        loop {
            let mut b = (value & 0x7f) as u8;
            value >>= 7;
            if value != 0 {
                b |= 0x80;
            }
            *out.add(n as usize) = b;
            n += 1;
            if value == 0 {
                break;
            }
        }
    }
    n
}

/// Decode a varint from `ptr[..len]`; writes value to `value_out`.
/// Returns bytes consumed (1..5), or -1 on truncation/overflow.
#[no_mangle]
pub extern "C" fn varint_decode_u32(ptr: *const u8, len: usize, value_out: *mut u32) -> i32 {
    let mut value: u32 = 0;
    let mut shift = 0u32;
    let mut i = 0usize;
    unsafe {
        while i < len {
            let b = *ptr.add(i);
            i += 1;
            value |= ((b & 0x7f) as u32) << shift;
            shift += 7;
            if b & 0x80 == 0 {
                *value_out = value;
                return i as i32;
            }
            if shift >= 35 {
                return -1;
            }
        }
    }
    -1
}

/// Bytes a u32 varint would occupy (1..5).
#[no_mangle]
pub extern "C" fn varint_size_u32(value: u32) -> u32 {
    if value == 0 {
        1
    } else {
        (32 - value.leading_zeros() + 6) / 7
    }
}

// ---- varlong (signed LEB128, 64-bit; Minecraft wire format) ----

/// Encode `value` (bit pattern of the i64) as signed LEB128; 1..10 bytes.
/// Caller must provide >= 10 bytes.
#[no_mangle]
pub extern "C" fn varlong_encode_u64(mut value: i64, out: *mut u8) -> u32 {
    let mut n: u32 = 0;
    unsafe {
        loop {
            let mut b = (value & 0x7f) as u8;
            value >>= 7; // arithmetic
            let done = (value == 0 && (b & 0x40) == 0) || (value == -1 && (b & 0x40) != 0);
            if !done {
                b |= 0x80;
            }
            *out.add(n as usize) = b;
            n += 1;
            if done {
                break;
            }
        }
    }
    n
}

/// Decode signed LEB128; writes the raw u64 bit pattern. Returns bytes
/// consumed (1..10), or -1 on truncation/overlong (>10 bytes). Stricter than
/// the JS twin on malformed input (JS loops); identical on valid input.
#[no_mangle]
pub extern "C" fn varlong_decode_u64(ptr: *const u8, len: usize, value_out: *mut u64) -> i32 {
    let mut result: u64 = 0;
    let mut shift = 0u32;
    let mut i = 0usize;
    unsafe {
        while i < len {
            let b = *ptr.add(i);
            i += 1;
            if shift >= 64 {
                return -1;
            }
            result |= ((b & 0x7f) as u64) << shift;
            shift += 7;
            if b & 0x80 == 0 {
                if shift < 64 && (b & 0x40) != 0 {
                    result |= (!0u64) << shift;
                }
                *value_out = result;
                return i as i32;
            }
            if i == 10 {
                return -1;
            }
        }
    }
    -1
}

/// Bytes a signed varlong would occupy (1..10).
#[no_mangle]
pub extern "C" fn varlong_size_i64(value: i64) -> u32 {
    let mut v = value;
    let mut n: u32 = 0;
    loop {
        n += 1;
        let b = (v & 0x7f) as u8;
        v >>= 7;
        if (v == 0 && (b & 0x40) == 0) || (v == -1 && (b & 0x40) != 0) {
            break;
        }
    }
    n
}

// ---- java.util.Random (48-bit LCG, vanilla worldgen) ----

const JAVA_MULT: u64 = 0x5DEECE66D;
const JAVA_ADD: u64 = 0xB;
const JAVA_MASK: u64 = (1u64 << 48) - 1;

/// Initial scrambling: `setSeed(seed) = (seed ^ MULT) & MASK`.
#[no_mangle]
pub extern "C" fn java_scramble(seed: u64) -> u64 {
    (seed ^ JAVA_MULT) & JAVA_MASK
}

#[inline(always)]
fn rnd_next(state: &mut u64, bits: u32) -> u32 {
    *state = state.wrapping_mul(JAVA_MULT).wrapping_add(JAVA_ADD) & JAVA_MASK;
    (*state >> (48 - bits)) as u32
}

/// Advance LCG state, return the next `bits` bits (like Random.next(bits)).
/// New state written to `state_out`.
#[no_mangle]
pub extern "C" fn java_next(state: u64, bits: u32, state_out: *mut u64) -> u32 {
    let mut s = state;
    let v = rnd_next(&mut s, bits);
    unsafe {
        *state_out = s;
    }
    v
}

/// Full `nextInt(bound)` (vanilla rejection sampling + power-of-2 fast path).
/// Returns 0..bound-1, or -1 for bound == 0. New state to `state_out`.
#[no_mangle]
pub extern "C" fn java_next_bounded(mut state: u64, bound: u32, state_out: *mut u64) -> i32 {
    if bound == 0 {
        return -1;
    }
    let v: i32;
    if bound & bound.wrapping_neg() == bound {
        let n = rnd_next(&mut state, 31);
        v = (n >> bound.leading_zeros()) as i32;
    } else {
        loop {
            let bits = rnd_next(&mut state, 31) as i64;
            let val = bits % bound as i64;
            if bits - val + (bound as i64 - 1) >= 0 {
                v = val as i32;
                break;
            }
        }
    }
    unsafe {
        *state_out = state;
    }
    v
}

/// `nextFloat()`: next(24) / 2^24.
#[no_mangle]
pub extern "C" fn java_next_float(mut state: u64, state_out: *mut u64) -> f32 {
    let n = rnd_next(&mut state, 24);
    unsafe {
        *state_out = state;
    }
    (n as f32) / 16777216.0
}

/// `nextDouble()`: (next(26)*2^27 + next(27)) / 2^53.
#[no_mangle]
pub extern "C" fn java_next_double(mut state: u64, state_out: *mut u64) -> f64 {
    let a = rnd_next(&mut state, 26) as f64;
    let b = rnd_next(&mut state, 27) as f64;
    unsafe {
        *state_out = state;
    }
    (a * 134217728.0 + b) / 9007199254740992.0
}

/// `nextLong()` raw bits: ((long)next(32) << 32) + next(32).
#[no_mangle]
pub extern "C" fn java_next_long(mut state: u64, state_out: *mut u64) -> u64 {
    let hi = rnd_next(&mut state, 32) as i32 as i64;
    let lo = rnd_next(&mut state, 32) as i32 as u32 as u64;
    unsafe {
        *state_out = state;
    }
    ((hi << 32) | lo as i64) as u64
}

/// Fused `chunkRandom(seed, cx, cz)` + `setSeed`: returns the LCG state the
/// `new JavaRandom(...)` in local/random.js would hold.
/// s = (seed ^ (cx*341873128712 + cz*132897987541)) wrapping; (s ^ MULT)&MASK.
#[no_mangle]
pub extern "C" fn java_chunk_state(seed: u64, cx: i32, cz: i32) -> u64 {
    let mix = (cx as i64 as u64)
        .wrapping_mul(341873128712)
        .wrapping_add((cz as i64 as u64).wrapping_mul(132897987541));
    ((seed ^ mix) ^ JAVA_MULT) & JAVA_MASK
}

// ---- GenLayer seed pipeline (all u64 wrapping; mirrors vanilla/seed.js) ----

const SEED_A: u64 = 6364136223846793005;
const SEED_B: u64 = 1442695040888963407;

/// mcStepSeed: cs = s*(s*A + B) + salt, all mod 2^64.
#[no_mangle]
pub extern "C" fn seed_step(s: u64, salt: u64) -> u64 {
    s.wrapping_mul(s.wrapping_mul(SEED_A).wrapping_add(SEED_B))
        .wrapping_add(salt)
}

/// mcFirstInt: ((int64)s >> 24) % mod, corrected to [0, mod).
#[no_mangle]
pub extern "C" fn seed_first_int(s: u64, m: u32) -> i32 {
    let mut v = ((s as i64) >> 24) % (m as i64);
    if v < 0 {
        v += m as i64;
    }
    v as i32
}

/// 1 when firstInt would be 0, else 0.
#[no_mangle]
pub extern "C" fn seed_first_is_zero(s: u64, m: u32) -> u32 {
    if seed_first_int(s, m) == 0 {
        1
    } else {
        0
    }
}

/// getChunkSeed: per-cell seed from a layer's startSeed.
#[no_mangle]
pub extern "C" fn seed_chunk(ss: u64, x: i32, z: i32) -> u64 {
    let mut cs = ss.wrapping_add(x as i64 as u64);
    cs = seed_step(cs, z as i64 as u64);
    cs = seed_step(cs, x as i64 as u64);
    cs = seed_step(cs, z as i64 as u64);
    cs
}

/// Fused per-cell draw: firstInt(chunkSeed(ss,x,z), mod).
#[no_mangle]
pub extern "C" fn seed_chunk_first_int(ss: u64, x: i32, z: i32, m: u32) -> i32 {
    seed_first_int(seed_chunk(ss, x, z), m)
}

/// Fused per-cell zero test.
#[no_mangle]
pub extern "C" fn seed_chunk_first_is_zero(ss: u64, x: i32, z: i32, m: u32) -> u32 {
    seed_first_is_zero(seed_chunk(ss, x, z), m)
}

/// Layer salt from the setup salt base (base 0 stays 0).
#[no_mangle]
pub extern "C" fn seed_layer_salt(base: u64) -> u64 {
    if base == 0 {
        return 0;
    }
    let ls = seed_step(base, base);
    seed_step(seed_step(ls, base), base)
}

#[no_mangle]
pub extern "C" fn seed_start_salt(world: u64, ls: u64) -> u64 {
    let st = seed_step(world, ls);
    let st = seed_step(st, ls);
    seed_step(st, ls)
}

#[no_mangle]
pub extern "C" fn seed_start_seed(world: u64, ls: u64) -> u64 {
    seed_step(seed_start_salt(world, ls), 0)
}

/// 32-bit zoom stepping (C uint32_t arithmetic): cs = cs*(cs*ZA + ZB).
#[no_mangle]
pub extern "C" fn zoom_step(cs: u32) -> u32 {
    cs.wrapping_mul(cs.wrapping_mul(1284865837).wrapping_add(4150755663))
}

/// tests.c hash32 used by the G2 gates.
#[no_mangle]
pub extern "C" fn hash32(mut x: u32) -> u32 {
    x ^= x >> 15;
    x = x.wrapping_mul(0xd168aaad);
    x ^= x >> 15;
    x = x.wrapping_mul(0xaf723597);
    x ^= x >> 15;
    x
}

// ---- noise-field init (one call replaces hundreds of java draws) ----

/// Shared ctor shape of NoiseGeneratorSimplex + NoiseGeneratorImproved:
/// 3 nextDouble offsets, then Fisher-Yates over 256 with nextInt(256-l)+l.
/// `perm` must hold 512 u8 (mirrored); `off` holds 3 f64 bits (u64).
#[no_mangle]
pub extern "C" fn noise_init(seed: u64, perm: *mut u8, off: *mut u64) -> i32 {
    if perm.is_null() || off.is_null() {
        return -1;
    }
    unsafe {
        let mut st = java_scramble(seed);
        let xo = {
            let a = rnd_next(&mut st, 26) as f64;
            let b = rnd_next(&mut st, 27) as f64;
            (a * 134217728.0 + b) / 9007199254740992.0 * 256.0
        };
        let yo = {
            let a = rnd_next(&mut st, 26) as f64;
            let b = rnd_next(&mut st, 27) as f64;
            (a * 134217728.0 + b) / 9007199254740992.0 * 256.0
        };
        let zo = {
            let a = rnd_next(&mut st, 26) as f64;
            let b = rnd_next(&mut st, 27) as f64;
            (a * 134217728.0 + b) / 9007199254740992.0 * 256.0
        };
        *off.add(0) = xo.to_bits();
        *off.add(1) = yo.to_bits();
        *off.add(2) = zo.to_bits();
        for i in 0..256usize {
            *perm.add(i) = i as u8;
        }
        for l in 0..256u32 {
            // nextInt(256-l)+l with inline rejection (bound > 0 always here)
            let bound = 256 - l;
            let j = if bound & bound.wrapping_neg() == bound {
                (rnd_next(&mut st, 31) >> bound.leading_zeros()) + l
            } else {
                loop {
                    let bits = rnd_next(&mut st, 31) as i64;
                    let val = bits % bound as i64;
                    if bits - val + (bound as i64 - 1) >= 0 {
                        break val as u32 + l;
                    }
                }
            };
            let a = *perm.add(l as usize);
            *perm.add(l as usize) = *perm.add(j as usize);
            *perm.add(j as usize) = a;
            *perm.add(l as usize + 256) = *perm.add(l as usize);
        }
    }
    0
}

/// noise.js makePerm shape: no offsets, shuffle `for i=255..1: j=nextInt(i+1)`.
/// `out` must hold 512 u8 (mirrored).
#[no_mangle]
pub extern "C" fn nz_perm_fill(seed: u64, out: *mut u8) -> i32 {
    if out.is_null() {
        return -1;
    }
    unsafe {
        let mut st = java_scramble(seed);
        for i in 0..256usize {
            *out.add(i) = i as u8;
        }
        let mut i: i64 = 255;
        while i > 0 {
            let bound = (i + 1) as u32;
            let j = if bound & bound.wrapping_neg() == bound {
                (rnd_next(&mut st, 31) >> bound.leading_zeros()) as i64
            } else {
                loop {
                    let bits = rnd_next(&mut st, 31) as i64;
                    let val = bits % bound as i64;
                    if bits - val + (bound as i64 - 1) >= 0 {
                        break val;
                    }
                }
            };
            let a = *out.add(i as usize);
            *out.add(i as usize) = *out.add(j as usize);
            *out.add(j as usize) = a;
            i -= 1;
        }
        for i in 0..256usize {
            *out.add(i + 256) = *out.add(i);
        }
    }
    0
}

// ---- noise eval (1.8 vanilla, f64; op order mirrors the JS ports) ----

const SQRT3: f64 = 1.7320508075688772;
const SX_F2: f64 = 0.5 * (SQRT3 - 1.0);
const SX_G2: f64 = (3.0 - SQRT3) / 6.0;
// 12-entry 2D gradient (z column unused by the 2D dot, kept for shape).
const SX_GRAD: [[f64; 2]; 12] = [
    [1.0, 1.0], [-1.0, 1.0], [1.0, -1.0], [-1.0, -1.0],
    [1.0, 0.0], [-1.0, 0.0], [1.0, 0.0], [-1.0, 0.0],
    [0.0, 1.0], [0.0, -1.0], [0.0, 1.0], [0.0, -1.0],
];

#[inline(always)]
fn sx_fl(n: f64) -> i32 {
    // JS _fl: n > 0 ? trunc(n) : trunc(n) - 1  == floor for our range.
    n.floor() as i32
}

/// NoiseGeneratorSimplex.single (func_151605_a). `perm` = 512 u8.
#[no_mangle]
pub extern "C" fn sx_single(perm: *const u8, xin: f64, zin: f64) -> f64 {
    unsafe {
        let d4 = (xin + zin) * SX_F2;
        let i = sx_fl(xin + d4);
        let j = sx_fl(zin + d4);
        let d6 = ((i + j) as f64) * SX_G2;
        let d9 = xin - (i as f64 - d6);
        let d10 = zin - (j as f64 - d6);
        let (k, l) = if d9 > d10 { (1, 0) } else { (0, 1) };
        let d11 = d9 - k as f64 + SX_G2;
        let d12 = d10 - l as f64 + SX_G2;
        let d13 = d9 - 1.0 + 2.0 * SX_G2;
        let d14 = d10 - 1.0 + 2.0 * SX_G2;
        let i1 = (i & 255) as usize;
        let j1 = (j & 255) as usize;
        let k1 = *perm.add(i1 + *perm.add(j1) as usize) as usize % 12;
        let l1 = *perm.add(i1 + k + *perm.add(j1 + l) as usize) as usize % 12;
        let i2 = *perm.add(i1 + 1 + *perm.add(j1 + 1) as usize) as usize % 12;
        let mut t = 0.5 - d9 * d9 - d10 * d10;
        let d0 = if t < 0.0 {
            0.0
        } else {
            t *= t;
            let g = SX_GRAD[k1];
            t * t * (g[0] * d9 + g[1] * d10)
        };
        t = 0.5 - d11 * d11 - d12 * d12;
        let d1 = if t < 0.0 {
            0.0
        } else {
            t *= t;
            let g = SX_GRAD[l1];
            t * t * (g[0] * d11 + g[1] * d12)
        };
        t = 0.5 - d13 * d13 - d14 * d14;
        let d2 = if t < 0.0 {
            0.0
        } else {
            t *= t;
            let g = SX_GRAD[i2];
            t * t * (g[0] * d13 + g[1] * d14)
        };
        70.0 * (d0 + d1 + d2)
    }
}

/// NoiseGeneratorSimplex.addGrid accumulate (func_151606_a).
/// `out` = xs*zs f64 array, accumulated with `+= 70*(…)*amp`.
#[no_mangle]
pub extern "C" fn sx_addgrid(
    perm: *const u8,
    xo: f64,
    yo: f64,
    out: *mut f64,
    xoff: f64,
    zoff: f64,
    xs: usize,
    zs: usize,
    xsc: f64,
    zsc: f64,
    amp: f64,
) -> i32 {
    if perm.is_null() || out.is_null() {
        return -1;
    }
    unsafe {
        let mut idx = 0usize;
        for j in 0..zs {
            let d0 = (zoff + j as f64) * zsc + yo;
            for k in 0..xs {
                let d1 = (xoff + k as f64) * xsc + xo;
                let d5 = (d1 + d0) * SX_F2;
                let l = sx_fl(d1 + d5);
                let i1 = sx_fl(d0 + d5);
                let d6 = ((l + i1) as f64) * SX_G2;
                let d9 = d1 - (l as f64 - d6);
                let d10 = d0 - (i1 as f64 - d6);
                let (j1, k1) = if d9 > d10 { (1, 0) } else { (0, 1) };
                let d11 = d9 - j1 as f64 + SX_G2;
                let d12 = d10 - k1 as f64 + SX_G2;
                let d13 = d9 - 1.0 + 2.0 * SX_G2;
                let d14 = d10 - 1.0 + 2.0 * SX_G2;
                let l1 = (l & 255) as usize;
                let i2 = (i1 & 255) as usize;
                let j2 = *perm.add(l1 + *perm.add(i2) as usize) as usize % 12;
                let k2 = *perm.add(l1 + j1 as usize + *perm.add(i2 + k1 as usize) as usize)
                    as usize
                    % 12;
                let l2 = *perm.add(l1 + 1 + *perm.add(i2 + 1) as usize) as usize % 12;
                let mut t = 0.5 - d9 * d9 - d10 * d10;
                let d2 = if t < 0.0 {
                    0.0
                } else {
                    t *= t;
                    let g = SX_GRAD[j2];
                    t * t * (g[0] * d9 + g[1] * d10)
                };
                t = 0.5 - d11 * d11 - d12 * d12;
                let d3 = if t < 0.0 {
                    0.0
                } else {
                    t *= t;
                    let g = SX_GRAD[k2];
                    t * t * (g[0] * d11 + g[1] * d12)
                };
                t = 0.5 - d13 * d13 - d14 * d14;
                let d4 = if t < 0.0 {
                    0.0
                } else {
                    t *= t;
                    let g = SX_GRAD[l2];
                    t * t * (g[0] * d13 + g[1] * d14)
                };
                *out.add(idx) += 70.0 * (d2 + d3 + d4) * amp;
                idx += 1;
            }
        }
    }
    0
}

// Classic-Perlin gradient tables (NoiseGeneratorImproved).
const GRAD_X: [i32; 16] = [1, -1, 1, -1, 1, -1, 1, -1, 0, 0, 0, 0, 1, 0, -1, 0];
const GRAD_Y: [i32; 16] = [1, 1, -1, -1, 0, 0, 0, 0, 1, -1, 1, -1, 1, -1, 1, -1];
const GRAD_Z: [i32; 16] = [0, 0, 0, 0, 1, 1, -1, -1, 1, 1, -1, -1, 0, 1, 0, -1];
const GRAD_2X: [i32; 16] = [1, -1, 1, -1, 1, -1, 1, -1, 0, 0, 0, 0, 1, 0, -1, 0];
const GRAD_2Z: [i32; 16] = [0, 0, 0, 0, 1, 1, -1, -1, 1, 1, -1, -1, 0, 1, 0, -1];

#[inline(always)]
fn imp_grad2(idx: usize, x: f64, z: f64) -> f64 {
    let i = idx & 15;
    GRAD_2X[i] as f64 * x + GRAD_2Z[i] as f64 * z
}

#[inline(always)]
fn imp_grad(idx: usize, x: f64, y: f64, z: f64) -> f64 {
    let i = idx & 15;
    GRAD_X[i] as f64 * x + GRAD_Y[i] as f64 * y + GRAD_Z[i] as f64 * z
}

#[inline(always)]
fn imp_lerp(a: f64, b: f64, c: f64) -> f64 {
    b + a * (c - b)
}

#[inline(always)]
fn fade(t: f64) -> f64 {
    t * t * t * (t * (t * 6.0 - 15.0) + 10.0)
}

/// NoiseGeneratorImproved.populateNoiseArray, ySize == 1 branch.
/// `out` = xs*zs f64, accumulated with `+= d21 * (1/noiseScale)`.
#[no_mangle]
pub extern "C" fn imp_populate2d(
    perm: *const u8,
    xc: f64,
    yc: f64,
    zc: f64,
    out: *mut f64,
    xoff: f64,
    zoff: f64,
    xs: usize,
    zs: usize,
    xsc: f64,
    zsc: f64,
    nsc: f64,
) -> i32 {
    if perm.is_null() || out.is_null() {
        return -1;
    }
    unsafe {
        let d16 = 1.0 / nsc;
        let mut l5 = 0usize;
        for j2 in 0..xs {
            let mut d17 = xoff + j2 as f64 * xsc + xc;
            let mut i6 = d17.trunc() as i32;
            if d17 < i6 as f64 {
                i6 -= 1;
            }
            let k2 = (i6 & 255) as usize;
            d17 -= i6 as f64;
            let d18 = fade(d17);
            for j6 in 0..zs {
                let mut d19 = zoff + j6 as f64 * zsc + zc;
                let mut k6 = d19.trunc() as i32;
                if d19 < k6 as f64 {
                    k6 -= 1;
                }
                let l6 = (k6 & 255) as usize;
                d19 -= k6 as f64;
                let d20 = fade(d19);
                let i5 = *perm.add(k2) as usize;
                let j5 = *perm.add(i5) as usize + l6;
                let jj = *perm.add(k2 + 1) as usize;
                let k5 = *perm.add(jj) as usize + l6;
                let d14 = imp_lerp(
                    d18,
                    imp_grad2(*perm.add(j5) as usize, d17, d19),
                    imp_grad(*perm.add(k5) as usize, d17 - 1.0, 0.0, d19),
                );
                let d15 = imp_lerp(
                    d18,
                    imp_grad(*perm.add(j5 + 1) as usize, d17, 0.0, d19 - 1.0),
                    imp_grad(*perm.add(k5 + 1) as usize, d17 - 1.0, 0.0, d19 - 1.0),
                );
                let d21 = imp_lerp(d20, d14, d15);
                let i7 = l5;
                l5 += 1;
                *out.add(i7) += d21 * d16;
            }
        }
        let _ = yc;
    }
    0
}

/// NoiseGeneratorImproved.populateNoiseArray, ySize > 1 branch (with the
/// j4/l4 lattice cache, verbatim).
#[no_mangle]
pub extern "C" fn imp_populate3d(
    perm: *const u8,
    xc: f64,
    yc: f64,
    zc: f64,
    out: *mut f64,
    xoff: f64,
    yoff: f64,
    zoff: f64,
    xs: usize,
    ys: usize,
    zs: usize,
    xsc: f64,
    ysc: f64,
    zsc: f64,
    nsc: f64,
) -> i32 {
    if perm.is_null() || out.is_null() {
        return -1;
    }
    unsafe {
        let mut i = 0usize;
        let d0 = 1.0 / nsc;
        let mut k: usize = usize::MAX;
        let mut l = 0usize;
        let mut i1 = 0usize;
        let mut j1 = 0usize;
        let mut k1 = 0usize;
        let mut l1 = 0usize;
        let mut i2 = 0usize;
        let mut d1 = 0.0;
        let mut d2 = 0.0;
        let mut d3 = 0.0;
        let mut d4 = 0.0;
        for l2 in 0..xs {
            let mut d5 = xoff + l2 as f64 * xsc + xc;
            let mut i3 = d5.trunc() as i32;
            if d5 < i3 as f64 {
                i3 -= 1;
            }
            let j3 = (i3 & 255) as usize;
            d5 -= i3 as f64;
            let d6 = fade(d5);
            for k3 in 0..zs {
                let mut d7 = zoff + k3 as f64 * zsc + zc;
                let mut l3 = d7.trunc() as i32;
                if d7 < l3 as f64 {
                    l3 -= 1;
                }
                let i4 = (l3 & 255) as usize;
                d7 -= l3 as f64;
                let d8 = fade(d7);
                for j4 in 0..ys {
                    let mut d9 = yoff + j4 as f64 * ysc + yc;
                    let mut k4 = d9.trunc() as i32;
                    if d9 < k4 as f64 {
                        k4 -= 1;
                    }
                    let l4 = (k4 & 255) as usize;
                    d9 -= k4 as f64;
                    let d10 = fade(d9);
                    if j4 == 0 || l4 != k {
                        k = l4;
                        l = *perm.add(j3) as usize + l4;
                        i1 = *perm.add(l) as usize + i4;
                        j1 = *perm.add(l + 1) as usize + i4;
                        k1 = *perm.add(j3 + 1) as usize + l4;
                        l1 = *perm.add(k1) as usize + i4;
                        i2 = *perm.add(k1 + 1) as usize + i4;
                        d1 = imp_lerp(
                            d6,
                            imp_grad(*perm.add(i1) as usize, d5, d9, d7),
                            imp_grad(*perm.add(l1) as usize, d5 - 1.0, d9, d7),
                        );
                        d2 = imp_lerp(
                            d6,
                            imp_grad(*perm.add(j1) as usize, d5, d9 - 1.0, d7),
                            imp_grad(*perm.add(i2) as usize, d5 - 1.0, d9 - 1.0, d7),
                        );
                        d3 = imp_lerp(
                            d6,
                            imp_grad(*perm.add(i1 + 1) as usize, d5, d9, d7 - 1.0),
                            imp_grad(*perm.add(l1 + 1) as usize, d5 - 1.0, d9, d7 - 1.0),
                        );
                        d4 = imp_lerp(
                            d6,
                            imp_grad(*perm.add(j1 + 1) as usize, d5, d9 - 1.0, d7 - 1.0),
                            imp_grad(*perm.add(i2 + 1) as usize, d5 - 1.0, d9 - 1.0, d7 - 1.0),
                        );
                    }
                    let d11 = imp_lerp(d10, d1, d2);
                    let d12 = imp_lerp(d10, d3, d4);
                    let d13 = imp_lerp(d8, d11, d12);
                    let j7 = i;
                    i += 1;
                    *out.add(j7) += d13 * d0;
                }
            }
        }
    }
    0
}

// noise.js (local-SP climate) 2D simplex: floor lattice, 8-entry gradient.
const NZ_F2: f64 = 0.5 * (SQRT3 - 1.0);
const NZ_G2: f64 = (3.0 - SQRT3) / 6.0;
const NZ_GRAD: [[f64; 2]; 8] = [
    [1.0, 1.0], [-1.0, 1.0], [1.0, -1.0], [-1.0, -1.0],
    [1.0, 0.0], [-1.0, 0.0], [0.0, 1.0], [0.0, -1.0],
];

/// noise.js makeSimplex2 point eval. `perm` = 512 u8.
#[no_mangle]
pub extern "C" fn nz_simplex2(perm: *const u8, xin: f64, zin: f64) -> f64 {
    unsafe {
        let s = (xin + zin) * NZ_F2;
        let i = (xin + s).floor() as i32;
        let j = (zin + s).floor() as i32;
        let t = ((i + j) as f64) * NZ_G2;
        let x0 = xin - (i as f64 - t);
        let y0 = zin - (j as f64 - t);
        let (i1, j1) = if x0 > y0 { (1, 0) } else { (0, 1) };
        let x1 = x0 - i1 as f64 + NZ_G2;
        let y1 = y0 - j1 as f64 + NZ_G2;
        let x2 = x0 - 1.0 + 2.0 * NZ_G2;
        let y2 = y0 - 1.0 + 2.0 * NZ_G2;
        let ii = (i & 255) as usize;
        let jj = (j & 255) as usize;
        let mut t0 = 0.5 - x0 * x0 - y0 * y0;
        let n0 = if t0 < 0.0 {
            0.0
        } else {
            let g = NZ_GRAD[*perm.add(ii + *perm.add(jj) as usize) as usize & 7];
            t0 *= t0;
            t0 * t0 * (g[0] * x0 + g[1] * y0)
        };
        let mut t1 = 0.5 - x1 * x1 - y1 * y1;
        let n1 = if t1 < 0.0 {
            0.0
        } else {
            let g = NZ_GRAD[*perm.add(ii + i1 + *perm.add(jj + j1) as usize) as usize & 7];
            t1 *= t1;
            t1 * t1 * (g[0] * x1 + g[1] * y1)
        };
        let mut t2 = 0.5 - x2 * x2 - y2 * y2;
        let n2 = if t2 < 0.0 {
            0.0
        } else {
            let g = NZ_GRAD[*perm.add(ii + 1 + *perm.add(jj + 1) as usize) as usize & 7];
            t2 *= t2;
            t2 * t2 * (g[0] * x2 + g[1] * y2)
        };
        70.0 * (n0 + n1 + n2)
    }
}

/// noise.js makeValueNoise3 point eval. `perm` = 512 u8.
#[no_mangle]
pub extern "C" fn nz_value3(perm: *const u8, x: f64, y: f64, z: f64) -> f64 {
    unsafe {
        let xi = x.floor() as i32;
        let yi = y.floor() as i32;
        let zi = z.floor() as i32;
        let xf = x - xi as f64;
        let yf = y - yi as f64;
        let zf = z - zi as f64;
        let h = |px: i32, py: i32, pz: i32| -> f64 {
            *perm.add(
                (*perm.add((*perm.add((px & 255) as usize) as usize + py as usize & 255) as usize)
                    as usize
                    + pz as usize)
                    & 255,
            ) as f64
                / 255.0
        };
        let fade = |t: f64| t * t * t * (t * (t * 6.0 - 15.0) + 10.0);
        let lerp = |a: f64, b: f64, t: f64| a + t * (b - a);
        let u = fade(xf);
        let v = fade(yf);
        let w = fade(zf);
        let c000 = h(xi, yi, zi);
        let c100 = h(xi + 1, yi, zi);
        let c010 = h(xi, yi + 1, zi);
        let c110 = h(xi + 1, yi + 1, zi);
        let c001 = h(xi, yi, zi + 1);
        let c101 = h(xi + 1, yi, zi + 1);
        let c011 = h(xi, yi + 1, zi + 1);
        let c111 = h(xi + 1, yi + 1, zi + 1);
        lerp(
            lerp(lerp(c000, c100, u), lerp(c010, c110, u), v),
            lerp(lerp(c001, c101, u), lerp(c011, c111, u), v),
            w,
        ) * 2.0
            - 1.0
    }
}

// ---- fused octave / region drivers (eliminate per-octave wasm crossings) ----

/// Fused Improved-octave driver, 3D: replicates NoiseGeneratorOctaves::
/// generateNoiseOctaves exactly (per-octave d0/d1/d2 wrap + populate with
/// halving d3). `perms` = n*512 u8, `offs` = n*3 f64 (x/y/zCoord per
/// octave). Zeroes `out` (xs*ys*zs f64) then accumulates. Returns 0/-1.
#[no_mangle]
pub extern "C" fn imp_octaves3d(
    perms: *const u8,
    offs: *const f64,
    n: usize,
    out: *mut f64,
    xoff: f64,
    yoff: f64,
    zoff: f64,
    xs: usize,
    ys: usize,
    zs: usize,
    xsc: f64,
    ysc: f64,
    zsc: f64,
) -> i32 {
    if perms.is_null() || offs.is_null() || out.is_null() {
        return -1;
    }
    unsafe {
        let len = match xs.checked_mul(ys).and_then(|v| v.checked_mul(zs)) {
            Some(v) => v,
            None => return -1,
        };
        for i in 0..len {
            *out.add(i) = 0.0;
        }
        let mut d3 = 1.0;
        for jj in 0..n {
            let d0 = xoff * d3 * xsc;
            let d1 = yoff * d3 * ysc;
            let d2 = zoff * d3 * zsc;
            let kk = d0.floor();
            let ll = d2.floor();
            let r0 = d0 - kk + (kk % 16777216.0);
            let r2 = d2 - ll + (ll % 16777216.0);
            let pp = perms.add(jj * 512);
            let xc = *offs.add(jj * 3);
            let yc = *offs.add(jj * 3 + 1);
            let zc = *offs.add(jj * 3 + 2);
            let rc = imp_populate3d(
                pp, xc, yc, zc, out, r0, d1, r2, xs, ys, zs,
                xsc * d3, ysc * d3, zsc * d3, d3,
            );
            if rc != 0 {
                return rc;
            }
            d3 /= 2.0;
        }
    }
    0
}

/// Fused Improved-octave driver, 2D (ySize == 1 branch). Same contract as
/// imp_octaves3d with ys == 1.
#[no_mangle]
pub extern "C" fn imp_octaves2d(
    perms: *const u8,
    offs: *const f64,
    n: usize,
    out: *mut f64,
    xoff: f64,
    zoff: f64,
    xs: usize,
    zs: usize,
    xsc: f64,
    zsc: f64,
) -> i32 {
    if perms.is_null() || offs.is_null() || out.is_null() {
        return -1;
    }
    unsafe {
        let len = match xs.checked_mul(zs) {
            Some(v) => v,
            None => return -1,
        };
        for i in 0..len {
            *out.add(i) = 0.0;
        }
        let mut d3 = 1.0;
        for jj in 0..n {
            let d0 = xoff * d3 * xsc;
            let d2 = zoff * d3 * zsc;
            let kk = d0.floor();
            let ll = d2.floor();
            let r0 = d0 - kk + (kk % 16777216.0);
            let r2 = d2 - ll + (ll % 16777216.0);
            let pp = perms.add(jj * 512);
            let xc = *offs.add(jj * 3);
            let yc = *offs.add(jj * 3 + 1);
            let zc = *offs.add(jj * 3 + 2);
            let rc = imp_populate2d(
                pp, xc, yc, zc, out, r0, r2, xs, zs, xsc * d3, zsc * d3, d3,
            );
            if rc != 0 {
                return rc;
            }
            d3 /= 2.0;
        }
    }
    0
}

/// Fused simplex-Perlin region: replicates NoiseGeneratorPerlin::region
/// exactly. `perms` = n*512 u8, `xos`/`yos` = n f64 each. Zeroes `out`
/// (xs*zs f64) then accumulates `addGrid(..., xsc*d0*d1, zsc*d0*d1,
/// 0.55/d1)` with `d0 *= exp; d1 *= 0.5`.
#[no_mangle]
pub extern "C" fn sx_perlin_region(
    perms: *const u8,
    xos: *const f64,
    yos: *const f64,
    n: usize,
    out: *mut f64,
    x: f64,
    z: f64,
    xs: usize,
    zs: usize,
    xsc: f64,
    zsc: f64,
    exp: f64,
) -> i32 {
    if perms.is_null() || xos.is_null() || yos.is_null() || out.is_null() {
        return -1;
    }
    unsafe {
        let len = match xs.checked_mul(zs) {
            Some(v) => v,
            None => return -1,
        };
        for i in 0..len {
            *out.add(i) = 0.0;
        }
        let mut d0 = 1.0;
        let mut d1 = 1.0;
        for j in 0..n {
            let rc = sx_addgrid(
                perms.add(j * 512),
                *xos.add(j),
                *yos.add(j),
                out,
                x,
                z,
                xs,
                zs,
                xsc * d0 * d1,
                zsc * d0 * d1,
                0.55 / d1,
            );
            if rc != 0 {
                return rc;
            }
            d0 *= exp;
            d1 *= 0.5;
        }
    }
    0
}

/// Bit-24 test of a chunk seed (GenLayer mapSmooth): 1 when
/// `(chunkSeed(ss,x,z) >> 24) & 1` is set, else 0.
#[no_mangle]
pub extern "C" fn seed_chunk_bit24(ss: u64, x: i32, z: i32) -> u32 {
    ((seed_chunk(ss, x, z) >> 24) & 1) as u32
}

// ---- paletted container unpack (modern chunk sections) ----

/// Unpack `count` indices of `bpe` bits from vanilla SimpleBitStorage u64
/// `longs` into `out[]`. Mirrors chunk-modern.js `unpackPaletteIndices`
/// exactly: LSB-first, entry i is in long i/per at bit (i%per)*bpe with
/// per = 64/bpe; entries never span longs (remainder bits are padding).
/// Returns 0 on success, -1 on bad args.
#[no_mangle]
pub extern "C" fn palette_unpack(
    longs: *const u64,
    longs_len: usize,
    bpe: u32,
    count: usize,
    out: *mut u32,
) -> i32 {
    if bpe == 0 || bpe > 32 || count == 0 {
        return -1;
    }
    let mask: u64 = if bpe == 32 { u64::MAX } else { (1u64 << bpe) - 1 };
    unsafe {
        let per: usize = 64 / bpe as usize;
        for i in 0..count {
            let cell = i / per;
            if cell >= longs_len {
                return -1;
            }
            let a = *longs.add(cell);
            let v: u64 = (a >> ((i % per) * bpe as usize)) & mask;
            *out.add(i) = v as u32;
        }
    }
    0
}

/// Fused variant of `palette_unpack` for the chunk-section hot loop: reads
/// vanilla SimpleBitStorage longs as u32 hi/lo `pairs` ([hi0,lo0,hi1,lo1..],
/// exactly the layout chunk-modern.js `readLongsAsPairs` emits), unpacks
/// `count` indices of `bpe` bits, and maps each through `pal` inline
/// (`pal_len` entries; out-of-range index yields 0, mirroring the JS
/// `palette[v] ?? 0`). With `pal_len == 0` the raw indices are emitted
/// (direct/global-palette path). Output is u16 (state ids < 2^16).
/// Returns 0 on success, -1 on bad args (bpe 0 or > 32, count 0, or a cell
/// past `nlongs`).
#[no_mangle]
pub extern "C" fn palette_unpack_fused(
    pairs: *const u32,
    nlongs: usize,
    bpe: u32,
    pal: *const u32,
    pal_len: usize,
    count: usize,
    out: *mut u16,
) -> i32 {
    if bpe == 0 || bpe > 32 || count == 0 {
        return -1;
    }
    let mask: u32 = if bpe == 32 { u32::MAX } else { (1u32 << bpe) - 1 };
    let per: usize = 64 / bpe as usize;
    unsafe {
        for i in 0..count {
            let cell = i / per;
            if cell >= nlongs {
                return -1;
            }
            let o = (i % per) * bpe as usize;
            let h = *pairs.add(cell * 2);
            let l = *pairs.add(cell * 2 + 1);
            let v: u32 = if o + bpe as usize <= 32 {
                (l >> o) & mask
            } else if o >= 32 {
                (h >> (o - 32)) & mask
            } else {
                let take = 32 - o;
                let need = bpe as usize - take;
                let lo_part = l >> o;
                let hi_part = h & ((1u32 << need) - 1);
                ((hi_part << take) | lo_part) & mask
            };
            let m: u32 = if pal_len == 0 {
                v
            } else if (v as usize) < pal_len {
                *pal.add(v as usize)
            } else {
                0
            };
            *out.add(i) = (m & 0xffff) as u16;
        }
    }
    0
}

/// Strict variant for the validated column path: like the fused unpack but
/// returns -2 on the first out-of-range palette index instead of emitting 0
/// (lets chunk-modern.js do raw+validate+map in ONE call). -1 = bad args.
#[no_mangle]
pub extern "C" fn palette_map_checked(
    pairs: *const u32,
    nlongs: usize,
    bpe: u32,
    pal: *const u32,
    pal_len: usize,
    count: usize,
    out: *mut u16,
) -> i32 {
    if bpe == 0 || bpe > 32 || count == 0 || pal_len == 0 {
        return -1;
    }
    let mask: u32 = if bpe == 32 { u32::MAX } else { (1u32 << bpe) - 1 };
    let per: usize = 64 / bpe as usize;
    unsafe {
        for i in 0..count {
            let cell = i / per;
            if cell >= nlongs {
                return -1;
            }
            let o = (i % per) * bpe as usize;
            let h = *pairs.add(cell * 2);
            let l = *pairs.add(cell * 2 + 1);
            let v: u32 = if o + bpe as usize <= 32 {
                (l >> o) & mask
            } else if o >= 32 {
                (h >> (o - 32)) & mask
            } else {
                let take = 32 - o;
                let need = bpe as usize - take;
                let lo_part = l >> o;
                let hi_part = h & ((1u32 << need) - 1);
                ((hi_part << take) | lo_part) & mask
            };
            if (v as usize) >= pal_len {
                *out.add(i) = 0;
                return -2;
            }
            *out.add(i) = (*pal.add(v as usize) & 0xffff) as u16;
        }
    }
    0
}

/// Count nonzero u16 entries (section non_empty check).
#[no_mangle]
pub extern "C" fn count_nonzero_u16(ptr: *const u16, count: usize) -> u32 {
    let mut n: u32 = 0;
    unsafe {
        for i in 0..count {
            if *ptr.add(i) != 0 {
                n += 1;
            }
        }
    }
    n
}

// ---- chunk lighting (vanilla 1.8 sky+block flood fill, mirrors chunkio.js) ----
//
// Flat layout: `secs` = 65536 u16 states, index (y<<8)|(z<<4)|x (callers pack
// null sections as air/0). `opq`/`emi`/`flt` = 4096-byte tables indexed by
// block id (state>>4). `sky`/`blk` = 32768-byte nibble arrays, zeroed here
// first. `queue` = 1<<20 u32 caller scratch (no 4 MiB static inside the core).
// op-for-op identical to computeLights (nibble RMW, `qt < 1<<20` gate on every
// sky push, unchecked block-seed pushes). Returns 0 on success, 1 on nulls.
const LIGHT_Q: usize = 1 << 20;
const LIGHT_DIRS: [[i32; 3]; 6] = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];

#[inline(always)]
unsafe fn light_get(buf: *const u8, x: i32, y: i32, z: i32) -> u32 {
    let i = (((y & 15) << 8) | (z << 4) | x) as usize;
    let b = *buf.add((y >> 4) as usize * 2048 + (i >> 1));
    ((b >> ((i & 1) << 2)) & 15) as u32
}

#[inline(always)]
unsafe fn light_set(buf: *mut u8, x: i32, y: i32, z: i32, v: u32) {
    let i = (((y & 15) << 8) | (z << 4) | x) as usize;
    let p = buf.add((y >> 4) as usize * 2048 + (i >> 1));
    let b = *p;
    *p = if i & 1 == 1 {
        (b & 0x0f) | ((v as u8) << 4)
    } else {
        (b & 0xf0) | (v as u8)
    };
}

#[no_mangle]
pub extern "C" fn lights_compute(
    secs: *const u16,
    opq: *const u8,
    emi: *const u8,
    flt: *const u8,
    sky: *mut u8,
    blk: *mut u8,
    queue: *mut u32,
) -> u32 {
    if secs.is_null()
        || opq.is_null()
        || emi.is_null()
        || flt.is_null()
        || sky.is_null()
        || blk.is_null()
        || queue.is_null()
    {
        return 1;
    }
    unsafe {
        for i in 0..32768usize {
            *sky.add(i) = 0;
            *blk.add(i) = 0;
        }
        let mut qh: usize = 0;
        let mut qt: usize = 0;
        // 1. top-down sky seed: 15 above the first opaque block per column
        for x in 0..16i32 {
            for z in 0..16i32 {
                let mut y = 255i32;
                while y >= 0 {
                    let id = (*secs.add(((y << 8) | (z << 4) | x) as usize) >> 4) as usize;
                    if *opq.add(id) != 0 {
                        break;
                    }
                    // Seed-write quirk (chunkio.js): the odd-i write stomps the
                    // WHOLE byte (0xf0), wiping the even-x sibling column's
                    // seeded low nibble; BFS later only climbs back to 14
                    // there. Replicated exactly — RMW here diverges (0xff).
                    let i = (((y & 15) << 8) | (z << 4) | x) as usize;
                    let p = sky.add((y >> 4) as usize * 2048 + (i >> 1));
                    if i & 1 == 1 {
                        *p = 0xf0;
                    } else {
                        *p = (*p & 0xf0) | 0x0f;
                    }
                    if qt < LIGHT_Q {
                        *queue.add(qt) =
                            ((y as u32) << 12) | ((z as u32) << 8) | (x as u32) | (15 << 20);
                        qt += 1;
                    }
                    y -= 1;
                }
            }
        }
        // 2. BFS sky through transparent cells
        while qh < qt {
            let e = *queue.add(qh);
            qh += 1;
            let l = e >> 20;
            if l <= 1 {
                continue;
            }
            let x = (e & 15) as i32;
            let z = ((e >> 8) & 15) as i32;
            let y = ((e >> 12) & 255) as i32;
            for d in 0..6usize {
                let nx = x + LIGHT_DIRS[d][0];
                let ny = y + LIGHT_DIRS[d][1];
                let nz = z + LIGHT_DIRS[d][2];
                if nx < 0 || nx > 15 || nz < 0 || nz > 15 || ny < 0 || ny > 255 {
                    continue;
                }
                let id = (*secs.add(((ny << 8) | (nz << 4) | nx) as usize) >> 4) as usize;
                if *opq.add(id) != 0 {
                    continue;
                }
                let fl = *flt.add(id) as u32;
                let nl = l as i32 - 1 - if fl >= 3 { 2 } else if fl >= 1 { 1 } else { 0 };
                if nl <= 0 {
                    continue;
                }
                let nl = nl as u32;
                if light_get(sky, nx, ny, nz) >= nl {
                    continue;
                }
                light_set(sky, nx, ny, nz, nl);
                if qt < LIGHT_Q {
                    *queue.add(qt) =
                        ((ny as u32) << 12) | ((nz as u32) << 8) | (nx as u32) | (nl << 20);
                    qt += 1;
                }
            }
        }
        // 3. block light: seed emissive cells (unchecked pushes, like JS),
        // then the same BFS with (light - 1 - filter>=1)
        qh = 0;
        qt = 0;
        for s in 0..16usize {
            for i in 0..4096usize {
                let li = *emi.add((*secs.add(s * 4096 + i) >> 4) as usize) as u32;
                if li > 0 {
                    let y = ((s << 4) | (i >> 8)) as i32;
                    let z = ((i >> 4) & 15) as i32;
                    let x = (i & 15) as i32;
                    light_set(blk, x, y, z, li);
                    *queue.add(qt) =
                        ((y as u32) << 12) | ((z as u32) << 8) | (x as u32) | (li << 20);
                    qt += 1;
                }
            }
        }
        while qh < qt {
            let e = *queue.add(qh);
            qh += 1;
            let l = e >> 20;
            if l <= 1 {
                continue;
            }
            let x = (e & 15) as i32;
            let z = ((e >> 8) & 15) as i32;
            let y = ((e >> 12) & 255) as i32;
            for d in 0..6usize {
                let nx = x + LIGHT_DIRS[d][0];
                let ny = y + LIGHT_DIRS[d][1];
                let nz = z + LIGHT_DIRS[d][2];
                if nx < 0 || nx > 15 || nz < 0 || nz > 15 || ny < 0 || ny > 255 {
                    continue;
                }
                let id = (*secs.add(((ny << 8) | (nz << 4) | nx) as usize) >> 4) as usize;
                if *opq.add(id) != 0 {
                    continue;
                }
                let nl = l as i32 - 1 - if *flt.add(id) >= 1 { 1 } else { 0 };
                if nl <= 0 {
                    continue;
                }
                let nl = nl as u32;
                if light_get(blk, nx, ny, nz) >= nl {
                    continue;
                }
                light_set(blk, nx, ny, nz, nl);
                if qt < LIGHT_Q {
                    *queue.add(qt) =
                        ((ny as u32) << 12) | ((nz as u32) << 8) | (nx as u32) | (nl << 20);
                    qt += 1;
                }
            }
        }
    }
    0
}

/// Binding check + semantic self-test. Returns a bitmask of passed checks
/// (bits 0..19); 0xFFFFF means all pass. Bit 31 set = harness error.
#[no_mangle]
pub extern "C" fn mcrs_selftest() -> u32 {
    let mut pass: u32 = 0;
    // bit 0: varint round-trips incl. boundaries
    {
        let mut ok = true;
        let mut buf = [0u8; 5];
        for &v in &[0u32, 1, 127, 128, 300, 16384, 0x1fffff, 0xfffffff, u32::MAX] {
            let n = varint_encode_u32(v, buf.as_mut_ptr());
            let mut dec: u32 = 0;
            let m = varint_decode_u32(buf.as_ptr(), n as usize, &mut dec as *mut u32);
            if m != n as i32 || dec != v {
                ok = false;
            }
        }
        // truncation must fail
        let mut dec: u32 = 0;
        let t = [0x80u8];
        if varint_decode_u32(t.as_ptr(), 1, &mut dec as *mut u32) != -1 {
            ok = false;
        }
        if varint_size_u32(300) != 2 || varint_size_u32(0) != 1 {
            ok = false;
        }
        if ok {
            pass |= 1;
        }
    }
    // bit 1: java random known vector — seed 0: first next(16) after
    // scramble. (0 ^ MULT) state; next = (state*MULT+ADD)&MASK >> 32.
    {
        let s = java_scramble(0);
        let mut st: u64 = 0;
        let v = java_next(s, 16, &mut st as *mut u64);
        // reference computed by the LCG definition itself (internal
        // consistency + scramble check); cross-checked against JS impl.
        let expect = (((s.wrapping_mul(JAVA_MULT).wrapping_add(JAVA_ADD)) & JAVA_MASK) >> 32) as u32;
        if v == expect && s == (JAVA_MULT & JAVA_MASK) {
            pass |= 2;
        }
    }
    // bit 2: palette unpack — 4 entries @2bpe from long 0xE4
    {
        let longs = [0xE4u64];
        let mut out = [0u32; 4];
        let r = palette_unpack(longs.as_ptr(), 1, 2, 4, out.as_mut_ptr());
        // LSB-first: 0xE4 = 11100100 -> pairs (00,01,10,11) = [0,1,2,3]
        if r == 0 && out == [0, 1, 2, 3] {
            pass |= 4;
        }
    }
    // bit 3: palette unpack, non-divisible bpe=5 — index 12 in longs[1]
    {
        let vals: [u64; 13] = [3, 10, 17, 24, 31, 6, 13, 20, 27, 2, 9, 16, 23];
        let bpe = 5u32;
        let per = 64 / bpe as usize; // 12: entries never span longs
        let mut longs = [0u64; 2];
        for (i, &x) in vals.iter().enumerate() {
            longs[i / per] |= x << ((i % per) * bpe as usize);
        }
        let mut out = [0u32; 13];
        let r = palette_unpack(longs.as_ptr(), 2, bpe, 13, out.as_mut_ptr());
        if r == 0 && out == [3, 10, 17, 24, 31, 6, 13, 20, 27, 2, 9, 16, 23] {
            pass |= 8;
        }
    }
    // bit 4: bpe 0 / bad args rejected
    {
        let mut out = [0u32; 1];
        let longs = [0u64];
        if palette_unpack(longs.as_ptr(), 1, 0, 1, out.as_mut_ptr()) == -1 {
            pass |= 16;
        }
    }
    // bit 5 (32): varlong round-trips + overlong rejected
    {
        let mut ok = true;
        for &v in &[0i64, 1, -1, 63, -64, 300, -300, 1i64 << 53, -(1i64 << 53), i64::MAX, i64::MIN] {
            let mut buf = [0u8; 10];
            let n = varlong_encode_u64(v, buf.as_mut_ptr());
            let mut dec: u64 = 0;
            let m = varlong_decode_u64(buf.as_ptr(), n as usize, &mut dec as *mut u64);
            if m != n as i32 || dec as i64 != v || varlong_size_i64(v) != n {
                ok = false;
            }
        }
        let bad = [0x80u8; 10];
        let mut dec: u64 = 0;
        if varlong_decode_u64(bad.as_ptr(), 10, &mut dec as *mut u64) != -1 {
            ok = false;
        }
        if ok {
            pass |= 32;
        }
    }
    // bit 6 (64): java full draws match the live JS vectors (seed 12345:
    // next(31),next(31),next(16),nextInt(16) = 776966251,1102109080,61144,14)
    {
        let mut st = java_scramble(12345);
        let mut s2: u64 = 0;
        let a = java_next(st, 31, &mut s2 as *mut u64);
        st = s2;
        let b = java_next(st, 31, &mut s2 as *mut u64);
        st = s2;
        let c = java_next(st, 16, &mut s2 as *mut u64);
        st = s2;
        let d = java_next_bounded(st, 16, &mut s2 as *mut u64);
        let e = java_next_bounded(s2, 1, &mut s2 as *mut u64);
        if a == 776966251 && b == 1102109080 && c == 61144 && d == 14 && e == 0 {
            pass |= 64;
        }
    }
    // bit 7 (128): seed pipeline vectors (from live JS impls)
    {
        let ok = seed_step(1, 2) == 7806831264735756414
            && seed_first_int(0x123456789abcdef0, 299999) == 254155
            && seed_first_is_zero(0x123456789abcdef0, 10) == 1
            && seed_chunk(0x5eed5eed5eed5eed, -12345, 67890) == 6759061172878926186
            && seed_layer_salt(2000) == 9672642253349399552
            && seed_start_salt(12345, 0x9c7d7c8f3a5b2c1d) == 1359809411641609473
            && java_chunk_state(12345, -7, 19) == 117679573955
            && zoom_step(1) == 1140654204
            && hash32(12345) == 1214667634;
        if ok {
            pass |= 128;
        }
    }
    // bit 8 (256): noise_init(1234) offsets + perm prefix (live JS vectors)
    {
        let mut perm = [0u8; 512];
        let mut off = [0u64; 3];
        let rc = noise_init(1234, perm.as_mut_ptr(), off.as_mut_ptr());
        let ok = rc == 0
            && f64::from_bits(off[0]) == 165.52503303447696
            && f64::from_bits(off[1]) == 243.54757399536433
            && perm[0..8] == [117, 50, 97, 189, 20, 161, 53, 254]
            && perm[256..264] == [117, 50, 97, 189, 20, 161, 53, 254];
        if ok {
            pass |= 256;
        }
    }
    // bit 9 (512): sx_single on the seed-1234 perm (live JS vector)
    {
        let mut perm = [0u8; 512];
        let mut off = [0u64; 3];
        noise_init(1234, perm.as_mut_ptr(), off.as_mut_ptr());
        let v = sx_single(perm.as_ptr(), 10.25, -3.75);
        if v == -0.7541988565501971 {
            pass |= 512;
        }
    }
    // bit 10 (1024): nz vectors — perm fill + simplex2 + value3
    {
        let mut p = [0u8; 512];
        nz_perm_fill(12345, p.as_mut_ptr());
        let okp = p[0..4] == [200, 42, 20, 121] && p[256..260] == [200, 42, 20, 121];
        let s = nz_simplex2(p.as_ptr(), 10.25, -3.75);
        let mut p2 = [0u8; 512];
        nz_perm_fill(777, p2.as_mut_ptr());
        let v = nz_value3(p2.as_ptr(), 0.5, 0.5, 0.5);
        if okp && s == -0.9122225141044338 && v == -0.3529411764705883 {
            pass |= 1024;
        }
    }
    // bit 11 (2048): improved 2D first cell (live JS vector)
    {
        let mut perm = [0u8; 512];
        let mut off = [0u64; 3];
        noise_init(555, perm.as_mut_ptr(), off.as_mut_ptr());
        let mut out = [0f64; 6];
        let rc = imp_populate2d(
            perm.as_ptr(),
            f64::from_bits(off[0]),
            f64::from_bits(off[1]),
            f64::from_bits(off[2]),
            out.as_mut_ptr(),
            7.5, -3.25, 3, 2, 0.0625, 0.0625, 4.0,
        );
        if rc == 0 && out[0] == 0.0020587258998159817 && out[5] == -0.025993518120827636 {
            pass |= 2048;
        }
    }
    // bit 12 (4096): palette_map_checked strictness + count_nonzero_u16
    {
        // pairs for 4 entries @2bpe = [0,1,2,3] (long 0xE4 -> hi=0, lo=0xE4)
        let pairs = [0u32, 0xE4u32];
        let pal = [10u32, 20, 30, 40];
        let mut out = [0u16; 4];
        let ok1 = palette_map_checked(pairs.as_ptr(), 1, 2, pal.as_ptr(), 4, 4, out.as_mut_ptr()) == 0
            && out == [10, 20, 30, 40];
        let pal2 = [7u32];
        let mut out2 = [0u16; 4];
        let ok2 = palette_map_checked(pairs.as_ptr(), 1, 2, pal2.as_ptr(), 1, 4, out2.as_mut_ptr()) == -2;
        let cnt = count_nonzero_u16([0u16, 5, 0, 9].as_ptr(), 4);
        if ok1 && ok2 && cnt == 2 {
            pass |= 4096;
        }
    }
    // bit 13 (8192): java float/double/long edges
    {
        let mut s2: u64 = 0;
        let st = java_scramble(999);
        let f = java_next_float(st, &mut s2 as *mut u64);
        // recompute expected from the same draws via java_next
        let mut t = st;
        let mut u: u64 = 0;
        let n24 = java_next(t, 24, &mut u as *mut u64);
        t = u;
        let a = java_next(t, 26, &mut u as *mut u64);
        t = u;
        let b = java_next(t, 27, &mut u as *mut u64);
        let ef = (n24 as f32) / 16777216.0;
        let ed = (a as f64 * 134217728.0 + b as f64) / 9007199254740992.0;
        let ok = f == ef && f >= 0.0 && f < 1.0 && ed >= 0.0 && ed < 1.0;
        if ok {
            pass |= 8192;
        }
    }
    // bit 14 (16384): imp_octaves3d n=1 matches one wrapped populate call
    {
        let mut perm = [0u8; 512];
        let mut off = [0u64; 3];
        noise_init(555, perm.as_mut_ptr(), off.as_mut_ptr());
        let mut a = [0f64; 8];
        let mut b = [0f64; 8];
        // driver with d3 == 1 must equal the manual wrap + populate
        let r = imp_octaves3d(
            perm.as_ptr(), off.as_ptr() as *const f64, 1, a.as_mut_ptr(),
            1.5, 2.5, -0.5, 2, 2, 2, 0.125, 0.25, 0.125,
        );
        let d0: f64 = 1.5 * 1.0 * 0.125;
        let d1: f64 = 2.5 * 1.0 * 0.25;
        let d2: f64 = -0.5 * 1.0 * 0.125;
        let kk = d0.floor();
        let ll = d2.floor();
        let r0 = d0 - kk + (kk % 16777216.0);
        let r2 = d2 - ll + (ll % 16777216.0);
        let r2c = imp_populate3d(
            perm.as_ptr(),
            f64::from_bits(off[0]), f64::from_bits(off[1]), f64::from_bits(off[2]),
            b.as_mut_ptr(), r0, d1, r2, 2, 2, 2, 0.125, 0.25, 0.125, 1.0,
        );
        if r == 0 && r2c == 0 && a == b {
            pass |= 16384;
        }
    }
    // bit 15 (32768): imp_octaves2d n=2 vs two manual populates + sx region
    {
        let mut perm = [0u8; 512];
        let mut off = [0u64; 3];
        noise_init(555, perm.as_mut_ptr(), off.as_mut_ptr());
        let mut perms = [0u8; 1024];
        perms[..512].copy_from_slice(&perm);
        perms[512..].copy_from_slice(&perm);
        let offs = [off[0], off[1], off[2], off[0], off[1], off[2]];
        let mut a = [0f64; 6];
        let r = imp_octaves2d(
            perms.as_ptr(), offs.as_ptr() as *const f64, 2, a.as_mut_ptr(),
            7.5, -3.25, 3, 2, 0.0625, 0.0625,
        );
        // manual: zero, octave 1 (d3=1) then octave 2 (d3=0.5)
        let mut b = [0f64; 6];
        let xc = f64::from_bits(off[0]);
        let yc = f64::from_bits(off[1]);
        let zc = f64::from_bits(off[2]);
        let w = |d: f64| {
            let k = d.floor();
            d - k + (k % 16777216.0)
        };
        let r1 = imp_populate2d(
            perm.as_ptr(), xc, yc, zc, b.as_mut_ptr(),
            w(7.5 * 0.0625), w(-3.25 * 0.0625), 3, 2, 0.0625, 0.0625, 1.0,
        );
        let r2 = imp_populate2d(
            perm.as_ptr(), xc, yc, zc, b.as_mut_ptr(),
            w(7.5 * 0.5 * 0.0625), w(-3.25 * 0.5 * 0.0625), 3, 2,
            0.0625 * 0.5, 0.0625 * 0.5, 0.5,
        );
        // sx region n=1 vs one addgrid
        let mut p2 = [0u8; 512];
        noise_init(1234, p2.as_mut_ptr(), off.as_mut_ptr());
        let xo = [f64::from_bits(off[0])];
        let yo = [f64::from_bits(off[1])];
        let mut c = [0f64; 4];
        let mut d = [0f64; 4];
        let rr = sx_perlin_region(
            p2.as_ptr(), xo.as_ptr(), yo.as_ptr(), 1, c.as_mut_ptr(),
            100.0, -50.0, 2, 2, 0.05, 0.05, 1.0,
        );
        let rr2 = sx_addgrid(
            p2.as_ptr(), xo[0], yo[0], d.as_mut_ptr(),
            100.0, -50.0, 2, 2, 0.05, 0.05, 0.55,
        );
        if r == 0 && r1 == 0 && r2 == 0 && rr == 0 && rr2 == 0 && a == b && c == d {
            pass |= 32768;
        }
    }
    // bit 16 (65536): seed_chunk_bit24 matches the BigInt bit test
    {
        let cs = seed_chunk(0x5eed5eed5eed5eed, -12345, 67890);
        if seed_chunk_bit24(0x5eed5eed5eed5eed, -12345, 67890) == ((cs >> 24) & 1) as u32
        {
            pass |= 65536;
        }
    }
    // bit 17 (131072): imp_octaves3d n=0 zeroes output
    {
        let mut a = [7f64; 4];
        let r = imp_octaves3d(
            [0u8; 512].as_ptr(), [0.0f64; 3].as_ptr(), 0, a.as_mut_ptr(),
            0.0, 0.0, 0.0, 2, 1, 2, 1.0, 1.0, 1.0,
        );
        if r == 0 && a == [0.0; 4] {
            pass |= 131072;
        }
    }
    // bit 18 (262144): lights all-air — quirk makes every sky byte 0xfe,
    // blk all zero
    {
        let secs = vec![0u16; 65536];
        let opq = vec![0u8; 4096];
        let emi = vec![0u8; 4096];
        let flt = vec![0u8; 4096];
        let mut sky = vec![0u8; 32768];
        let mut blk = vec![0u8; 32768];
        let mut q = vec![0u32; 1 << 20];
        let r = lights_compute(
            secs.as_ptr(), opq.as_ptr(), emi.as_ptr(), flt.as_ptr(),
            sky.as_mut_ptr(), blk.as_mut_ptr(), q.as_mut_ptr(),
        );
        if r == 0 && sky[0] == 0xfe && sky[32767] == 0xfe && sky[12345] == 0xfe
            && blk[0] == 0 && blk[32767] == 0
        {
            pass |= 262144;
        }
    }
    // bit 19 (524288): lights stone floor + torch — sky[0]==0, y=1 row 0xff,
    // torch nibble 14 with 13 spilling next door
    {
        let mut secs = vec![0u16; 65536];
        for x in 0..16 {
            for z in 0..16 {
                secs[(z << 4) | x] = 1 << 4; // y=0 stone everywhere
            }
        }
        secs[(1 << 8) | (0 << 4) | 0] = 50 << 4; // torch at (0,1,0)
        let mut opq = vec![0u8; 4096];
        opq[1] = 1;
        let mut emi = vec![0u8; 4096];
        emi[50] = 14;
        let flt = vec![0u8; 4096];
        let mut sky = vec![0x5au8; 32768]; // nonzero fill proves zeroing
        let mut blk = vec![0x5au8; 32768];
        let mut q = vec![0u32; 1 << 20];
        let r = lights_compute(
            secs.as_ptr(), opq.as_ptr(), emi.as_ptr(), flt.as_ptr(),
            sky.as_mut_ptr(), blk.as_mut_ptr(), q.as_mut_ptr(),
        );
        // sky: y=0 row opaque (byte0 covers (0,0,0)+(1,0,0)) == 0x00;
        // seed-write quirk (odd-x 0xf0 stomps the sibling nibble) leaves
        // (0,1,0) at 14 while (1,1,0) keeps 15 -> byte 128 == 0xfe.
        // blk: torch cell (0,1,0) low nibble 14, (1,1,0) high nibble 13
        if r == 0 && sky[0] == 0x00 && sky[128] == 0xfe && blk[128] == 0xde {
            pass |= 524288;
        }
    }
    pass
}

/// Version tag: 4 for this API revision.
#[no_mangle]
pub extern "C" fn mcrs_version() -> u32 {
    4
}

/// Copy the cells of one chunk section that fall inside the resident sim grid
/// into the grid. grid is u16 [nx,ny,nz] with origin (ox,oy,oz); section is
/// 4096 u16 in 1.8 layout (cy=(y+64)>>4, world y = cy*16 - 64 + ly). sec_ptr=0
/// fills the intersection with air. Returns the number of cells written.
#[allow(clippy::too_many_arguments)]
#[no_mangle]
pub extern "C" fn sim26_fill_grid_from_section(
    grid_ptr: i32,
    nx: i32,
    ny: i32,
    nz: i32,
    ox: i32,
    oy: i32,
    oz: i32,
    cx: i32,
    cz: i32,
    cy: i32,
    sec_ptr: i32,
) -> i32 {
    if grid_ptr == 0 || nx <= 0 || ny <= 0 || nz <= 0 {
        return -1;
    }
    unsafe {
        let gp = (grid_ptr as u32) as usize;
        let sp = (sec_ptr as u32) as usize;
        let xss = ox.max(cx * 16);
        let xse = (ox + nx - 1).min(cx * 16 + 15);
        let yss = oy.max(cy * 16 - 64);
        let yse = (oy + ny - 1).min(cy * 16 - 64 + 15);
        let zss = oz.max(cz * 16);
        let zse = (oz + nz - 1).min(cz * 16 + 15);
        if xss > xse || yss > yse || zss > zse {
            return 0;
        }
        let mut n = 0i32;
        for y in yss..=yse {
            let ly = (((y + 64) & 15) << 8) as usize;
            let gy = (y - oy) as usize;
            for z in zss..=zse {
                let lz = ((z & 15) << 4) as usize;
                let gz = (z - oz) as usize;
                let row = ((gy * nz as usize) + gz) * nx as usize;
                for x in xss..=xse {
                    let v: u16 = if sp != 0 {
                        core::ptr::read_unaligned((sp + ((ly | lz | ((x & 15) as usize)) * 2)) as *const u16)
                    } else {
                        0
                    };
                    let gi = row + (x - ox) as usize;
                    core::ptr::write_unaligned((gp + gi * 2) as *mut u16, v);
                    n += 1;
                }
            }
        }
        n
    }
}
