// nether.rs — 26.3 nether terrain stage (nether26_*), standalone.
//
// Rust implementation of the 26.3 nether dimension terrain pipeline from the
// fixture datapack (tests/fixtures/263-data/data/minecraft/worldgen):
//   noise_settings/nether.json      height 128, min_y 0, sea_level 32,
//                                    default_block netherrack,
//                                    default_fluid lava, material_rule nether,
//                                    no aquifers (aquifers disabled)
//   dimension_type/the_nether.json  height 256, min_y 0, logical_height 128
//
// Height note: the Nether dimension is 256 blocks tall (sections 4..19 in the
// engine layout), but its logical_height and noise_settings height are both
// 128. Vanilla therefore fills only y = 0..127 (sections 4..11) with noise,
// material rules and nether_cave carving; everything above y = 127 stays air.
// This stage fills that full used height (y = 0..127) and rejects larger
// heights in nether26_setup because MAX_HEIGHT == 128.
//   noise_router.final_density      add(squeeze(interpolated(4,8,
//                                    mul(blend_density(lerp(gradient y -8..24,
//                                    0..1, 2.5, lerp(gradient y 104..128,
//                                    1..0, 0.9375, nether/base_3d_noise))),
//                                    0.64))), beardifier=0)
//   multi_noise biome rows          tests/fixtures/263-data/biome-parameters.json
//                                    ['minecraft:nether'] (5 rows)
//   material_rule/nether.json       full sequence (bedrock_floor, bedrock_roof,
//                                    y>=below_top5 -> netherrack, basalt_deltas,
//                                    soul_sand_valley, on_floor lava/warped/
//                                    crimson, nether_wastes, netherrack)
//   carver/nether_cave.json         run through crate::nether_cave
//
// The JS repo has no 26.3 nether generator (only the legacy 1.8
// app/js/local/nethergen.js), so this stage is new/deterministic and checked by
// snapshot tests (rustcore/tools/nether-diff.mjs), not a JS diff.
//
// ABI (see lib.rs):
//   nether26_version() -> i32
//   nether26_setup(roots, nroots, seeds, states, min_y, height, sea) -> i32
//   nether26_chunk(seed_lo, seed_hi, cx, cz, out_blocks, out_biomes) -> i32
//
// roots (compiled by the harness with compileDensity263, in this exact order):
//   0 final_density (router.final_density)
//   1 temperature   (router.temperature: noise minecraft:nether/temperature,
//                    xz_scale 0.25, y_scale 0)
//   2 vegetation    (router.vegetation: noise minecraft:nether/vegetation,
//                    xz_scale 0.25, y_scale 0)
//   3 noise minecraft:patch                 (raw xz=1, y=1)
//   4 noise minecraft:nether_state_selector (raw)
//   5 noise minecraft:gravel_layer          (raw)
//   6 noise minecraft:netherrack            (raw)
//   7 noise minecraft:nether_wart           (raw)
//   8 noise minecraft:soul_sand_layer       (raw)
//   9 noise minecraft:surface               (raw; surfaceDepth)
//  10 noise minecraft:surface_secondary     (raw; unused by nether rules)
//
// seeds: 4 i32 per name, order [bedrock_floor, bedrock_roof, surface,
// surface_secondary] (same Xoroshiro positional layout the terrain bridge
// uploads: [seedLo lo, seedLo hi, seedHi lo, seedHi hi]).
//
// states: i32[16] order [air, netherrack, lava, bedrock, basalt, blackstone,
// gravel, soul_sand, soul_soil, warped_nylium, warped_wart_block,
// crimson_nylium, nether_wart_block, 3 unused].
//
// Pipeline (matching vanilla NoiseBasedChunkGenerator + MaterialSystem):
//   1. density volume (d263 root 0; nether final_density has exactly one
//      interpolated(4,8) node, so plan.gridCount == 1). >0 -> netherrack,
//      <=0 -> y < sea ? lava : air (aquifers disabled, default_fluid lava).
//   2. 4x4x4 biome grid from temperature/vegetation and the 5 nether
//      multi-noise rows; quantized climate = trunc(f32 * 10000).
//   3. nether material rule per column, top-down (same stoneDepthAbove /
//      stoneDepthBelow / surfaceDepth / hole / noise_threshold semantics as
//      vanilla26/material263.js; column biome sampled at the column top,
//      clamped to the last valid quart cell because nether fills to y=127).
//   4. minecraft:nether_cave carving mask (crate::nether_cave); carved cells
//      skip bedrock and become y < sea ? lava : air (disabled fluid picker).
//      No post-carve topMaterial: nether base has no grass/mycelium column.
//
// Everything is caller-supplied linear memory: no allocator, no std heap.
#![allow(static_mut_refs)]

use crate::d263;

const MAX_HEIGHT: i32 = 128;
const MAX_BLOCKS: usize = 16 * 128 * 16;

#[inline(always)]
unsafe fn ld_i32(p: usize) -> i32 {
    core::ptr::read_unaligned(p as *const i32)
}
#[inline(always)]
unsafe fn ld_u8(p: usize) -> u8 {
    *((p) as *const u8)
}
#[inline(always)]
unsafe fn st_u8(p: usize, v: u8) {
    *((p) as *mut u8) = v;
}
#[inline(always)]
unsafe fn st_u16(p: usize, v: u16) {
    core::ptr::write_unaligned(p as *mut u16, v);
}
#[inline(always)]
unsafe fn ld_u16(p: usize) -> u16 {
    core::ptr::read_unaligned(p as *const u16)
}
#[inline(always)]
fn at(base: usize, off: usize) -> usize {
    base.wrapping_add(off)
}
#[inline(always)]
fn as_ptr(p: i32) -> usize {
    (p as u32) as usize
}
#[inline(always)]
fn fldiv(a: i32, b: i32) -> i32 {
    if a >= 0 {
        a / b
    } else {
        -((-a + b - 1) / b)
    }
}

// ---------------------------------------------------------------------------
// 26.3 xoroshiro128++ positional random (same as noise263.js / terrain.rs)
// ---------------------------------------------------------------------------

#[derive(Clone, Copy)]
struct Xoro {
    lo: u64,
    hi: u64,
}

#[inline(always)]
fn rotl64(x: u64, k: u32) -> u64 {
    (x << k) | (x >> (64 - k))
}

impl Xoro {
    fn new(lo: u64, hi: u64) -> Xoro {
        if lo == 0 && hi == 0 {
            Xoro {
                lo: 0x9E3779B97F4A7C15,
                hi: 0x6A09E667F3BCC909,
            }
        } else {
            Xoro { lo, hi }
        }
    }
    #[inline(always)]
    fn next_long(&mut self) -> u64 {
        let s0 = self.lo;
        let mut s1 = self.hi;
        let result = rotl64(s0.wrapping_add(s1), 17).wrapping_add(s0);
        s1 ^= s0;
        self.lo = rotl64(s0, 49) ^ s1 ^ (s1 << 21);
        self.hi = rotl64(s1, 28);
        result
    }
    #[inline(always)]
    fn next_bits(&mut self, bits: u32) -> u64 {
        self.next_long() >> (64 - bits)
    }
    #[inline(always)]
    fn next_double(&mut self) -> f64 {
        (self.next_bits(53) as f64) * 1.1102230246251565e-16
    }
    #[inline(always)]
    fn next_float(&mut self) -> f64 {
        (self.next_bits(24) as f64) * 5.960464477539063e-8
    }
}

#[inline(always)]
fn mth_seed(x: i32, y: i32, z: i32) -> i64 {
    let l = ((x.wrapping_mul(3129871)) as i64)
        ^ ((z as i64).wrapping_mul(116129781))
        ^ (y as i64);
    let square = l.wrapping_mul(l);
    square
        .wrapping_mul(42317861)
        .wrapping_add(l.wrapping_mul(11))
        .wrapping_shr(16)
}

// ---------------------------------------------------------------------------
// setup state
// ---------------------------------------------------------------------------

static mut ROOTS: usize = 0;
static mut NROOTS: i32 = 0;
static mut SEEDS: usize = 0;
static mut STATES: [i32; 16] = [0; 16];
static mut MIN_Y: i32 = 0;
static mut HEIGHT: i32 = 0;
static mut SEA: i32 = 0;
static mut READY: bool = false;

const R_FINAL: i32 = 0;
const R_TEMP: i32 = 1;
const R_VEG: i32 = 2;
const R_PATCH: i32 = 3;
const R_STATE_SEL: i32 = 4;
const R_GRAVEL_LAYER: i32 = 5;
const R_NETHERRACK: i32 = 6;
const R_NETHER_WART: i32 = 7;
const R_SOUL_SAND_LAYER: i32 = 8;
const R_SURFACE_NOISE: i32 = 9;
// Slot 10 is noise minecraft:surface_secondary (unused: every nether
// stone_depth condition has secondary_depth_range 0).
const RN: i32 = 11;

const NAME_BEDROCK_FLOOR: i32 = 0;
const NAME_BEDROCK_ROOF: i32 = 1;
const NAME_SURFACE: i32 = 2;

// State table slots.
const S_AIR: usize = 0;
const S_NETHERRACK: usize = 1;
const S_LAVA: usize = 2;
const S_BEDROCK: usize = 3;
const S_BASALT: usize = 4;
const S_BLACKSTONE: usize = 5;
const S_GRAVEL: usize = 6;
const S_SOUL_SAND: usize = 7;
const S_SOUL_SOIL: usize = 8;
const S_WARPED_NYLIUM: usize = 9;
const S_WARPED_WART: usize = 10;
const S_CRIMSON_NYLIUM: usize = 11;
const S_NETHER_WART: usize = 12;

// Biome registry ids from app/data/mc263-biomes.json.
const B_BASALT_DELTAS: i32 = 2;
const B_CRIMSON_FOREST: i32 = 7;
const B_NETHER_WASTES: i32 = 35;
const B_SOUL_SAND_VALLEY: i32 = 50;
const B_WARPED_FOREST: i32 = 61;

// ---------------------------------------------------------------------------
// workspace (static, no allocator)
// ---------------------------------------------------------------------------

static mut DENS: [f32; MAX_BLOCKS] = [0.0; MAX_BLOCKS];
static mut COL: [i32; MAX_HEIGHT as usize] = [0; MAX_HEIGHT as usize];
static mut RUN_BELOW: [i32; MAX_HEIGHT as usize] = [0; MAX_HEIGHT as usize];
static mut MASK: [u8; MAX_BLOCKS] = [0; MAX_BLOCKS];
static mut CUR_BIOMES: usize = 0;

#[inline(always)]
unsafe fn root_op(slot: i32) -> i32 {
    ld_i32(at(ROOTS, (slot as usize) * 4))
}

#[inline(always)]
unsafe fn eval_root(slot: i32, x: f64, y: f64, z: f64) -> f32 {
    d263::bump_epoch();
    d263::eval_op(root_op(slot), x, y, z)
}

unsafe fn xoro_at(name: i32, x: i32, y: i32, z: i32) -> Xoro {
    let base = at(SEEDS, (name as usize) * 16);
    let lo = (ld_i32(base) as u32 as u64) | ((ld_i32(at(base, 4)) as u32 as u64) << 32);
    let hi = (ld_i32(at(base, 8)) as u32 as u64)
        | ((ld_i32(at(base, 12)) as u32 as u64) << 32);
    Xoro::new((mth_seed(x, y, z) as u64) ^ lo, hi)
}

#[inline(always)]
unsafe fn state(slot: usize) -> i32 {
    STATES[slot]
}

#[inline(always)]
unsafe fn is_air_id(s: i32) -> bool {
    s == STATES[S_AIR]
}

// ---------------------------------------------------------------------------
// 26.3 nether multi-noise biome source (biome-parameters.json minecraft:nether)
// ---------------------------------------------------------------------------
// Rows as dumped from the jar:
//   nether_wastes      t [0,0]       h [0,0]
//   soul_sand_valley   t [0,0]       h [-5000,-5000]
//   crimson_forest     t [4000,4000] h [0,0]
//   warped_forest      t [0,0]       h [5000,5000]  offset 3750
//   basalt_deltas      t [-5000,-5000] h [0,0]      offset 1750
// The other four axes (continentalness, erosion, depth, weirdness) are all
// [0,0] in every row. Selection is the same branch-and-bound squared-distance
// search as BiomeSource263.find (first minimum wins, stop at exact fit 0).

struct BiomeRow {
    id: i32,
    t_min: i32,
    t_max: i32,
    h_min: i32,
    h_max: i32,
    offset: f64,
}

const NETHER_ROWS: [BiomeRow; 5] = [
    BiomeRow { id: B_NETHER_WASTES, t_min: 0, t_max: 0, h_min: 0, h_max: 0, offset: 0.0 },
    BiomeRow { id: B_SOUL_SAND_VALLEY, t_min: 0, t_max: 0, h_min: -5000, h_max: -5000, offset: 0.0 },
    BiomeRow { id: B_CRIMSON_FOREST, t_min: 4000, t_max: 4000, h_min: 0, h_max: 0, offset: 0.0 },
    BiomeRow { id: B_WARPED_FOREST, t_min: 0, t_max: 0, h_min: 5000, h_max: 5000, offset: 3750.0 },
    BiomeRow { id: B_BASALT_DELTAS, t_min: -5000, t_max: -5000, h_min: 0, h_max: 0, offset: 1750.0 },
];

#[inline(always)]
fn dist_outside(v: i32, min: i32, max: i32) -> i32 {
    if v > max {
        v - max
    } else if v < min {
        min - v
    } else {
        0
    }
}

fn find_biome(t: i32, h: i32) -> i32 {
    let mut best = f64::INFINITY;
    let mut best_id = B_NETHER_WASTES;
    let mut i = 0usize;
    while i < NETHER_ROWS.len() {
        let r = &NETHER_ROWS[i];
        let dt = dist_outside(t, r.t_min, r.t_max);
        let dh = dist_outside(h, r.h_min, r.h_max);
        // Continentalness/erosion/depth/weirdness are quantized 0 in the
        // nether router and every row has [0,0] for them.
        let mut fit = (dt * dt) as f64 + (dh * dh) as f64;
        if fit < best {
            fit += r.offset * r.offset;
            if fit < best {
                best = fit;
                best_id = r.id;
                if best == 0.0 {
                    break;
                }
            }
        }
        i += 1;
    }
    best_id
}

#[inline(always)]
fn quantize_climate(v: f32) -> i32 {
    (v as f64 * 10000.0).trunc() as i32
}

#[inline(always)]
unsafe fn biome_at(x: i32, y: i32, z: i32) -> i32 {
    let max_y = MIN_Y + HEIGHT - 1;
    let cy = if y < MIN_Y {
        MIN_Y
    } else if y > max_y {
        max_y
    } else {
        y
    };
    let sy = fldiv(cy - MIN_Y, 16).max(0).min((HEIGHT >> 4) - 1);
    let qy = ((cy - MIN_Y - sy * 16) >> 2).max(0).min(3);
    let qx = (x & 15) >> 2;
    let qz = (z & 15) >> 2;
    let idx = ((sy * 4 + qy) * 16 + qz * 4 + qx) as usize;
    ld_u8(at(CUR_BIOMES, idx)) as i32
}

unsafe fn fill_biomes(cx: i32, cz: i32) {
    let ncells = ((HEIGHT >> 2) * 16) as usize; // quart y cells * 4 * 4
    let mut i = 0usize;
    while i < ncells {
        let sy = (i >> 6) as i32;
        let r = (i & 63) as i32;
        let qy = r >> 4;
        let r2 = r & 15;
        let qz = r2 >> 2;
        let qx = r2 & 3;
        let wx = cx * 16 + qx * 4;
        let wy = MIN_Y + sy * 16 + qy * 4;
        let wz = cz * 16 + qz * 4;
        let t = quantize_climate(eval_root(R_TEMP, wx as f64, wy as f64, wz as f64));
        let h = quantize_climate(eval_root(R_VEG, wx as f64, wy as f64, wz as f64));
        st_u8(at(CUR_BIOMES, i), find_biome(t, h) as u8);
        i += 1;
    }
}

// ---------------------------------------------------------------------------
// 26.3 nether material rule (material_rule/nether.json)
// ---------------------------------------------------------------------------

#[derive(Clone, Copy)]
struct RC {
    x: i32,
    y: i32,
    z: i32,
    surface_depth: i32,
    stone_above: i32,
    stone_below: i32,
}

struct ColCtx {
    biome: i32,
    noise: [f32; 6],
    have: [u8; 6],
}

#[inline(always)]
fn noise_slot_idx(slot: i32) -> usize {
    (slot - R_PATCH) as usize
}

/// noise_threshold in the nether rule has no is_3d flag: sample (x, 0, z).
/// Cache each root per column (pure function of x,z) to keep the pass fast.
#[inline(always)]
unsafe fn col_noise(cc: &mut ColCtx, x: i32, z: i32, slot: i32) -> f32 {
    let idx = noise_slot_idx(slot);
    if cc.have[idx] == 0 {
        d263::bump_epoch();
        let v = d263::eval_op(root_op(slot), x as f64, 0.0, z as f64);
        cc.noise[idx] = v;
        cc.have[idx] = 1;
    }
    cc.noise[idx]
}

#[inline(always)]
unsafe fn noise_ge(cc: &mut ColCtx, x: i32, z: i32, slot: i32, min: f32) -> bool {
    col_noise(cc, x, z, slot) >= min
}

#[inline(always)]
fn y_above(rc: &RC, add_stone_depth: bool, anchor: i32) -> bool {
    let a = if add_stone_depth { rc.stone_above } else { 0 };
    rc.y + a >= anchor
}

/// material_condition/under_floor.json: stone_depth floor,
/// add_surface_depth=true, offset=0, secondary_depth_range=0.
#[inline(always)]
fn under_floor(rc: &RC) -> bool {
    rc.stone_above <= 1 + rc.surface_depth
}

/// material_condition/under_ceiling.json: stone_depth ceiling.
#[inline(always)]
fn under_ceiling(rc: &RC) -> bool {
    rc.stone_below <= 1 + rc.surface_depth
}

/// material_condition/on_floor.json: stone_depth floor, no surface depth.
#[inline(always)]
fn on_floor(rc: &RC) -> bool {
    rc.stone_above <= 1
}

#[inline(always)]
fn hole(rc: &RC) -> bool {
    rc.surface_depth <= 0
}

/// material_condition/bedrock_floor.json:
/// vertical_gradient true_at_and_below above_bottom 0 (y<=0), false at/above
/// above_bottom 5 (y>=5), random_name minecraft:bedrock_floor.
unsafe fn bedrock_floor(rc: &RC) -> bool {
    let true_y = MIN_Y;
    let false_y = MIN_Y + 5;
    if rc.y <= true_y {
        return true;
    }
    if rc.y >= false_y {
        return false;
    }
    let p = (rc.y - true_y) as f64 / (false_y - true_y) as f64;
    let mut rng = xoro_at(NAME_BEDROCK_FLOOR, rc.x, rc.y, rc.z);
    rng.next_float() < 1.0 - p
}

/// material_condition/bedrock_roof.json:
/// not(vertical_gradient true_at_and_below below_top 5 (y<=123),
///     false_at_and_above below_top 0 (y>=128), random_name bedrock_roof).
unsafe fn bedrock_roof(rc: &RC) -> bool {
    let true_y = MIN_Y + HEIGHT - 5;
    let false_y = MIN_Y + HEIGHT;
    let grad = if rc.y <= true_y {
        true
    } else if rc.y >= false_y {
        false
    } else {
        let p = (rc.y - true_y) as f64 / (false_y - true_y) as f64;
        let mut rng = xoro_at(NAME_BEDROCK_ROOF, rc.x, rc.y, rc.z);
        rng.next_float() < 1.0 - p
    };
    !grad
}

/// Evaluate material_rule/nether.json at one solid block. -1 = no rule
/// matched (only possible for inner sequences; the top-level sequence ends in
/// an unconditional netherrack block).
unsafe fn eval_rule(rc: &RC, cc: &mut ColCtx) -> i32 {
    // sequence[0..2]: bedrock_floor, bedrock_roof (already applied but kept
    // here so the function is the complete rule tree).
    if bedrock_floor(rc) {
        return state(S_BEDROCK);
    }
    if bedrock_roof(rc) {
        return state(S_BEDROCK);
    }

    // condition: y_above(below_top=5) -> netherrack (y >= 123).
    if y_above(rc, false, MIN_Y + HEIGHT - 5) {
        return state(S_NETHERRACK);
    }

    // biome basalt_deltas.
    if cc.biome == B_BASALT_DELTAS {
        if under_ceiling(rc) {
            return state(S_BASALT);
        }
        if under_floor(rc) {
            // patch >= -0.012 && y_above(add_stone_depth, absolute 30) &&
            // not(y_above(add_stone_depth, absolute 35)) -> gravel.
            if noise_ge(cc, rc.x, rc.z, R_PATCH, -0.012)
                && y_above(rc, true, 30)
                && !y_above(rc, true, 35)
            {
                return state(S_GRAVEL);
            }
            // nether_state_selector >= 0.0 -> basalt, else blackstone.
            if noise_ge(cc, rc.x, rc.z, R_STATE_SEL, 0.0) {
                return state(S_BASALT);
            }
            return state(S_BLACKSTONE);
        }
    }

    // biome soul_sand_valley.
    if cc.biome == B_SOUL_SAND_VALLEY {
        if under_ceiling(rc) {
            return if noise_ge(cc, rc.x, rc.z, R_STATE_SEL, 0.0) {
                state(S_SOUL_SAND)
            } else {
                state(S_SOUL_SOIL)
            };
        }
        if under_floor(rc) {
            if noise_ge(cc, rc.x, rc.z, R_PATCH, -0.012)
                && y_above(rc, true, 30)
                && !y_above(rc, true, 35)
            {
                return state(S_GRAVEL);
            }
            return if noise_ge(cc, rc.x, rc.z, R_STATE_SEL, 0.0) {
                state(S_SOUL_SAND)
            } else {
                state(S_SOUL_SOIL)
            };
        }
    }

    // on_floor top-level: lava in holes below y=32, warped/crimson nylium.
    if on_floor(rc) {
        if !y_above(rc, false, 32) && hole(rc) {
            return state(S_LAVA);
        }
        if cc.biome == B_WARPED_FOREST {
            // not(noise netherrack >= 0.54) -> y >= 31 ->
            // nether_wart >= 1.17 ? warped_wart_block : warped_nylium.
            if !noise_ge(cc, rc.x, rc.z, R_NETHERRACK, 0.54)
                && y_above(rc, false, 31)
            {
                return if col_noise(cc, rc.x, rc.z, R_NETHER_WART) >= 1.17 {
                    state(S_WARPED_WART)
                } else {
                    state(S_WARPED_NYLIUM)
                };
            }
        }
        if cc.biome == B_CRIMSON_FOREST {
            if !noise_ge(cc, rc.x, rc.z, R_NETHERRACK, 0.54)
                && y_above(rc, false, 31)
            {
                return if col_noise(cc, rc.x, rc.z, R_NETHER_WART) >= 1.17 {
                    state(S_NETHER_WART)
                } else {
                    state(S_CRIMSON_NYLIUM)
                };
            }
        }
    }

    // biome nether_wastes.
    if cc.biome == B_NETHER_WASTES {
        if under_floor(rc) {
            if noise_ge(cc, rc.x, rc.z, R_SOUL_SAND_LAYER, -0.012) {
                // sequence: not(hole) && y_above(add,30) &&
                // not(y_above(add,35)) -> soul_sand; then netherrack.
                if !hole(rc) && y_above(rc, true, 30) && !y_above(rc, true, 35) {
                    return state(S_SOUL_SAND);
                }
                return state(S_NETHERRACK);
            }
            // noise threshold false -> inner sequence yields null; falls on.
        }
        if on_floor(rc) {
            // y_above(absolute 31) && not(y_above(add_stone_depth, 35)) &&
            // noise gravel_layer >= -0.012 ->
            //   (y_above(absolute 32) || not(hole)) ? gravel : fallthrough.
            if y_above(rc, false, 31)
                && !y_above(rc, true, 35)
                && noise_ge(cc, rc.x, rc.z, R_GRAVEL_LAYER, -0.012)
            {
                if y_above(rc, false, 32) || !hole(rc) {
                    return state(S_GRAVEL);
                }
            }
        }
    }

    // Final unconditional block in the sequence.
    state(S_NETHERRACK)
}

// ---------------------------------------------------------------------------
// exports
// ---------------------------------------------------------------------------

#[no_mangle]
pub extern "C" fn nether26_version() -> i32 {
    1
}

/// Install compiled density roots, random-name seed table, state table and
/// world window. Returns 0 on success, negative on bad arguments.
#[no_mangle]
pub extern "C" fn nether26_setup(
    roots: i32,
    nroots: i32,
    seeds: i32,
    states: i32,
    min_y: i32,
    height: i32,
    sea: i32,
) -> i32 {
    unsafe {
        READY = false;
        if roots == 0 || seeds == 0 || states == 0 {
            return -1;
        }
        if nroots < RN {
            return -2;
        }
        if height <= 0 || height > MAX_HEIGHT {
            return -3;
        }
        ROOTS = as_ptr(roots);
        NROOTS = nroots;
        SEEDS = as_ptr(seeds);
        let sp = as_ptr(states);
        let mut i = 0usize;
        while i < 16 {
            STATES[i] = ld_i32(at(sp, i * 4));
            i += 1;
        }
        MIN_Y = min_y;
        HEIGHT = height;
        SEA = sea;
        READY = true;
    }
    0
}

/// Generate one nether chunk. out_blocks is u16[16*height*16] (lx + lz*16 +
/// iy*256), out_biomes is u8[(height>>4)*64] (4x4x4 biome cells). Returns 0
/// on success, negative on error.
#[no_mangle]
pub extern "C" fn nether26_chunk(
    seed_lo: i32,
    seed_hi: i32,
    cx: i32,
    cz: i32,
    out_blocks: i32,
    out_biomes: i32,
) -> i32 {
    unsafe {
        if !READY || out_blocks == 0 || out_biomes == 0 {
            return -1;
        }
        let height = HEIGHT;
        let min_y = MIN_Y;
        let sea = SEA;

        // 1. Density volume via d263 root 0. Nether final_density contains
        //    exactly one interpolated(4,8) node, so the compiled plan has one
        //    grid entry (grid 0); d263_chunk fills it before sampling.
        let rc = d263::d263_chunk(
            root_op(R_FINAL),
            cx,
            cz,
            min_y,
            height,
            DENS.as_mut_ptr() as i32,
            1,
        );
        if rc != 0 {
            return rc;
        }

        // 2. Biomes: 4 x height/4 x 4 quart cells (same indexing as
        //    terrain.rs / generator263: cell index == quart cell linear index).
        CUR_BIOMES = as_ptr(out_biomes);
        fill_biomes(cx, cz);

        let outb = as_ptr(out_blocks);
        let air = state(S_AIR);
        let netherrack = state(S_NETHERRACK);
        let lava = state(S_LAVA);

        // 3. Base fill + material rule column by column (lz then lx, top-down),
        //    matching MaterialSystem.buildSurface / material263.js.
        let mut lz = 0i32;
        while lz < 16 {
            let mut lx = 0i32;
            while lx < 16 {
                let x = cx * 16 + lx;
                let z = cz * 16 + lz;
                let base = (lx + lz * 16) as usize;
                let mut i = 0i32;
                while i < height {
                    let y = min_y + i;
                    let d = DENS[base + ((i as usize) << 8)];
                    let st = if d > 0.0 {
                        netherrack
                    } else if y < sea {
                        lava
                    } else {
                        air
                    };
                    COL[i as usize] = st;
                    i += 1;
                }

                // Column top and top biome (sampled at top+1, clamped to the
                // last valid quart cell; see header note).
                let mut top = height - 1;
                while top >= 0 && is_air_id(COL[top as usize]) {
                    top -= 1;
                }
                let biome = biome_at(x, min_y + top + 1, z);
                // surfaceDepth from material263.js surfaceDepthAt.
                d263::bump_epoch();
                let sn = eval_root(R_SURFACE_NOISE, x as f64, 0.0, z as f64) as f64;
                let mut srng = xoro_at(NAME_SURFACE, x, 0, z);
                let surface_depth = (sn * 2.75 + 3.0 + srng.next_double() * 0.25).trunc() as i32;

                // stoneDepthBelow support: runs of non-air non-fluid blocks.
                let mut j = 0i32;
                while j < height {
                    let prev = if j > 0 { COL[(j - 1) as usize] } else { air };
                    RUN_BELOW[j as usize] = if j > 0 && !is_air_id(prev) && prev != lava {
                        RUN_BELOW[(j - 1) as usize] + 1
                    } else {
                        0
                    };
                    j += 1;
                }

                let mut cc = ColCtx {
                    biome,
                    noise: [0.0; 6],
                    have: [0; 6],
                };
                let mut stone_above = 0i32;
                let mut i = top;
                while i >= 0 {
                    let st = COL[i as usize];
                    let y = min_y + i;
                    if is_air_id(st) {
                        stone_above = 0;
                        i -= 1;
                        continue;
                    }
                    if st == lava {
                        // Fluid blocks skip rule evaluation.
                        i -= 1;
                        continue;
                    }
                    stone_above += 1;
                    let stone_below = 1 + RUN_BELOW[i as usize];
                    let rcc = RC {
                        x,
                        y,
                        z,
                        surface_depth,
                        stone_above,
                        stone_below,
                    };
                    let out = eval_rule(&rcc, &mut cc);
                    if out >= 0 {
                        COL[i as usize] = out;
                    }
                    i -= 1;
                }

                // Write column to output (u16 block states).
                let mut i = 0i32;
                while i < height {
                    st_u16(
                        at(outb, (base + ((i as usize) << 8)) * 2),
                        COL[i as usize] as u16,
                    );
                    i += 1;
                }
                lx += 1;
            }
            lz += 1;
        }

        // 4. Carve with minecraft:nether_cave. Disabled fluid picker: carved
        //    cells become lava below sea, air above; bedrock is skipped.
        let mask_ptr = MASK.as_mut_ptr();
        let nblocks = (16 * height * 16) as usize;
        let mut k = 0usize;
        while k < nblocks {
            MASK[k] = 0;
            k += 1;
        }
        let carved = crate::nether_cave::carve_mask(
            seed_lo, seed_hi, cx, cz, min_y, height, mask_ptr,
        );
        if carved > 0 {
            let bedrock = state(S_BEDROCK);
            let mut lz = 0i32;
            while lz < 16 {
                let mut lx = 0i32;
                while lx < 16 {
                    let base = (lx + lz * 16) as usize;
                    let mut i = 0i32;
                    while i < height {
                        let idx = base + ((i as usize) << 8);
                        if MASK[idx] != 0 {
                            let p = at(outb, idx * 2);
                            let old = ld_u16(p) as i32;
                            if old != bedrock {
                                let y = min_y + i;
                                st_u16(p, if y < sea { lava } else { air } as u16);
                            }
                        }
                        i += 1;
                    }
                    lx += 1;
                }
                lz += 1;
            }
        }
    }
    0
}
