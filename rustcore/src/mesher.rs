// mesher.rs — 26.3 chunk-section mesher.
//
// Port of the hot path in app/js/render/mesher263.js: the 20^3 slice walk,
// per-state face culling, smooth-light/AO corner sampling, fluid geometry,
// tint blending, visibility graph and the packed 20-byte terrain vertex
// layout. Model baking (blockstate JSON -> quads) stays in JS; the caller
// uploads dense per-state tables and baked quads once, then calls
// `mesher26_chunk` for each section. No allocation happens in the core.
//
// Slice layout (same as app/js/world/slice.js):
//   states = 20^3 u16, index ly*400 + lz*20 + lx
//   light  = 20^3 u8,  sky << 4 | block
//   biomes = 20^2 u8,  index lz*20 + lx
//   origin = (cx*16 - 2, sy*16 - 64 - 2, cz*16 - 2)
//
// Per-state tables are indexed by the 26.3 global state id:
//   face_mask, render_shape, solid_render, emission, fluid_kind, fluid_level,
//   fluid_source, opaque_light, same_state_cull, tint_kind, offset_type
//   shade (f32), tint_color (u32), offset_h/offset_v (f32)
//
// Model table:
//   model_index[state] -> model index or -1
//   models[m*2 + 0] = variant count, models[m*2 + 1] = first variant
//   variants[v*4 + 0..3] = weight, quad offset, quad count, ao
//   quads[q*25 + 0..24] = pos[12] f32, uv[8] f32, dir, cull, layer, tint, shade
//
// Exports:
//   mesher26_setup(...) -> 0 / -1
//   mesher26_chunk(...) -> 0 ok, -1 bad args, -2 output overflow
//   mesher26_scratch_ptr / mesher26_scratch_len
//   mesher26_quad_stride / mesher26_model_stride / mesher26_variant_stride

use core::ptr::addr_of;

const SLICE: usize = 20;
const SLICE_AREA: usize = SLICE * SLICE;
const SLICE_VOLUME: usize = SLICE_AREA * SLICE;
const SECTION_VOLUME: usize = 4096;
const MIN_Y: i32 = -64;

const DIRS: [[i32; 3]; 6] = [
    [0, -1, 0],
    [0, 1, 0],
    [0, 0, -1],
    [0, 0, 1],
    [-1, 0, 0],
    [1, 0, 0],
];

const AO_AXES: [[[i32; 3]; 2]; 6] = [
    [[1, 0, 0], [0, 0, 1]],
    [[1, 0, 0], [0, 0, 1]],
    [[1, 0, 0], [0, 1, 0]],
    [[1, 0, 0], [0, 1, 0]],
    [[0, 0, 1], [0, 1, 0]],
    [[0, 0, 1], [0, 1, 0]],
];

const FACE_SHADE: [f64; 6] = [0.5, 1.0, 0.8, 0.8, 0.6, 0.6];

const QUAD_STRIDE: usize = 25;
const MODEL_STRIDE: usize = 2;
const VARIANT_STRIDE: usize = 4;

const SCRATCH_BASE: i32 = 4 * 1024 * 1024;
const SCRATCH_LEN: i32 = 27 * 1024 * 1024;

#[derive(Clone, Copy)]
struct Tables {
    state_count: usize,
    face_mask: *const u8,
    shade: *const f32,
    render_shape: *const u8,
    solid_render: *const u8,
    emission: *const u8,
    fluid_kind: *const u8,
    fluid_level: *const u8,
    fluid_source: *const u8,
    opaque_light: *const u8,
    same_state_cull: *const u8,
    tint_kind: *const u8,
    tint_color: *const u32,
    offset_type: *const u8,
    offset_h: *const f32,
    offset_v: *const f32,
    model_index: *const i32,
    models: *const u32,
    variants: *const u32,
    quads: *const f32,
    water_still: *const f32,
    water_flow: *const f32,
    lava_still: *const f32,
    lava_flow: *const f32,
    mode18: bool,
    fancy: bool,
    water_visual: u16,
    grass_y: *const u32,
    foliage_y: *const u32,
    model_count: usize,
    variant_count: usize,
    quad_count: usize,
}

const NULL_TABLES: Tables = Tables {
    state_count: 0,
    face_mask: core::ptr::null(),
    shade: core::ptr::null(),
    render_shape: core::ptr::null(),
    solid_render: core::ptr::null(),
    emission: core::ptr::null(),
    fluid_kind: core::ptr::null(),
    fluid_level: core::ptr::null(),
    fluid_source: core::ptr::null(),
    opaque_light: core::ptr::null(),
    same_state_cull: core::ptr::null(),
    tint_kind: core::ptr::null(),
    tint_color: core::ptr::null(),
    offset_type: core::ptr::null(),
    offset_h: core::ptr::null(),
    offset_v: core::ptr::null(),
    model_index: core::ptr::null(),
    models: core::ptr::null(),
    variants: core::ptr::null(),
    quads: core::ptr::null(),
    water_still: core::ptr::null(),
    water_flow: core::ptr::null(),
    lava_still: core::ptr::null(),
    lava_flow: core::ptr::null(),
    mode18: false,
    fancy: true,
    water_visual: 0,
    grass_y: core::ptr::null(),
    foliage_y: core::ptr::null(),
    model_count: 0,
    variant_count: 0,
    quad_count: 0,
};

static mut TABLES: Tables = NULL_TABLES;

#[inline(always)]
fn position_random(x: i32, y: i32, z: i32) -> i32 {
    let i = x.wrapping_mul(3129871) ^ z.wrapping_mul(116129781) ^ y;
    i.wrapping_mul(i)
        .wrapping_mul(42317861)
        .wrapping_add(i.wrapping_mul(11))
}

#[inline(always)]
unsafe fn state_at(t: &Tables, states: *const u16, ox: i32, oy: i32, oz: i32, x: i32, y: i32, z: i32) -> u16 {
    let lx = x - ox;
    let ly = y - oy;
    let lz = z - oz;
    if lx < 0 || ly < 0 || lz < 0 || lx >= SLICE as i32 || ly >= SLICE as i32 || lz >= SLICE as i32 {
        return 0;
    }
    let i = (ly as usize) * SLICE_AREA + (lz as usize) * SLICE + lx as usize;
    let s = *states.add(i) as usize;
    if s >= t.state_count {
        0
    } else {
        s as u16
    }
}

#[inline(always)]
unsafe fn light_at_raw(light: *const u8, ox: i32, oy: i32, oz: i32, x: i32, y: i32, z: i32) -> u8 {
    let mut lx = x - ox;
    let mut ly = y - oy;
    let mut lz = z - oz;
    if lx < 0 {
        lx = 0;
    } else if lx >= SLICE as i32 {
        lx = SLICE as i32 - 1;
    }
    if ly < 0 {
        ly = 0;
    } else if ly >= SLICE as i32 {
        ly = SLICE as i32 - 1;
    }
    if lz < 0 {
        lz = 0;
    } else if lz >= SLICE as i32 {
        lz = SLICE as i32 - 1;
    }
    *light.add((ly as usize) * SLICE_AREA + (lz as usize) * SLICE + lx as usize)
}

#[inline(always)]
unsafe fn biome_at(biomes: *const u8, ox: i32, oz: i32, x: i32, z: i32) -> u8 {
    let mut lx = x - ox;
    let mut lz = z - oz;
    if lx < 0 {
        lx = 0;
    } else if lx >= SLICE as i32 {
        lx = SLICE as i32 - 1;
    }
    if lz < 0 {
        lz = 0;
    } else if lz >= SLICE as i32 {
        lz = SLICE as i32 - 1;
    }
    *biomes.add((lz as usize) * SLICE + lx as usize)
}

#[inline(always)]
unsafe fn tint_blend(grid: *const u32, ox: i32, oz: i32, x: i32, z: i32) -> u32 {
    let mut r: i64 = 0;
    let mut g: i64 = 0;
    let mut b: i64 = 0;
    for dz in -1..=1i32 {
        for dx in -1..=1i32 {
            let mut lx = x + dx - ox;
            let mut lz = z + dz - oz;
            if lx < 0 {
                lx = 0;
            } else if lx >= SLICE as i32 {
                lx = SLICE as i32 - 1;
            }
            if lz < 0 {
                lz = 0;
            } else if lz >= SLICE as i32 {
                lz = SLICE as i32 - 1;
            }
            let c = *grid.add((lz as usize) * SLICE + lx as usize);
            r += ((c >> 16) & 255) as i64;
            g += ((c >> 8) & 255) as i64;
            b += (c & 255) as i64;
        }
    }
    (((r / 9) as u32) << 16) | (((g / 9) as u32) << 8) | ((b / 9) as u32)
}

#[inline(always)]
unsafe fn tint_blend_y(grid: *const u32, ox: i32, oy: i32, oz: i32, x: i32, y: i32, z: i32) -> u32 {
    let mut layer = y - oy;
    if layer < 0 { layer = 0; } else if layer >= SLICE as i32 { layer = SLICE as i32 - 1; }
    tint_blend(grid.add((layer as usize) * SLICE_AREA), ox, oz, x, z)
}

#[inline(always)]
unsafe fn tint_for(
    t: &Tables,
    state: usize,
    tint: i32,
    x: i32,
    y: i32,
    z: i32,
    ox: i32,
    oy: i32,
    oz: i32,
    grass: *const u32,
    foliage: *const u32,
    dry: *const u32,
    water: *const u32,
) -> u32 {
    if tint < 0 {
        return 0xffffff;
    }
    match *t.tint_kind.add(state) {
        1 => {
            let g = if t.mode18 && !t.grass_y.is_null() { t.grass_y } else { grass };
            if t.mode18 && !t.grass_y.is_null() { tint_blend_y(g, ox, oy, oz, x, y, z) } else { tint_blend(g, ox, oz, x, z) }
        }
        2 => tint_blend(dry, ox, oz, x, z),
        3 => {
            let f = if t.mode18 && !t.foliage_y.is_null() { t.foliage_y } else { foliage };
            if t.mode18 && !t.foliage_y.is_null() { tint_blend_y(f, ox, oy, oz, x, y, z) } else { tint_blend(f, ox, oz, x, z) }
        }
        4 => *t.tint_color.add(state),
        5 => tint_blend(water, ox, oz, x, z),
        _ => 0xffffff,
    }
}

#[inline(always)]
unsafe fn offset_for(t: &Tables, state: usize, x: i32, y: i32, z: i32) -> [f64; 3] {
    let ty = *t.offset_type.add(state);
    if ty == 0 {
        return [0.0, 0.0, 0.0];
    }
    let r = position_random(x, y, z) as u32;
    let h = *t.offset_h.add(state) as f64;
    let v = *t.offset_v.add(state) as f64;
    let ox = (((r >> 16) & 15) as f64 / 15.0 - 0.5) * 2.0 * h;
    let oy = if ty >= 2 {
        (((r >> 20) & 15) as f64 / 15.0 - 1.0) * v
    } else {
        0.0
    };
    let oz = (((r >> 24) & 15) as f64 / 15.0 - 0.5) * 2.0 * h;
    [ox, oy, oz]
}

#[inline(always)]
unsafe fn should_render_face(t: &Tables, state: usize, neighbor: usize, dir: usize) -> bool {
    let flags = *t.same_state_cull.add(neighbor);
    // Bit 2 marks leaves: fast leaves cull all touching faces like opaque cubes.
    if !t.fancy && (flags & 2) != 0 {
        return false;
    }
    if (*t.face_mask.add(neighbor) & (1u8 << (dir ^ 1))) != 0 {
        return false;
    }
    if neighbor == state && (flags & 1) != 0 {
        return false;
    }
    true
}

#[inline(always)]
unsafe fn light_of(t: &Tables, light: *const u8, ox: i32, oy: i32, oz: i32, state: usize, x: i32, y: i32, z: i32) -> Option<u8> {
    if *t.opaque_light.add(state) != 0 {
        None
    } else {
        Some(light_at_raw(light, ox, oy, oz, x, y, z))
    }
}

unsafe fn face_corners(
    t: &Tables,
    states: *const u16,
    light: *const u8,
    ox: i32,
    oy: i32,
    oz: i32,
    px: i32,
    py: i32,
    pz: i32,
    dir: usize,
    out: &mut [[f64; 3]; 4],
) {
    let e1 = AO_AXES[dir][0];
    let e2 = AO_AXES[dir][1];
    let sp = state_at(t, states, ox, oy, oz, px, py, pz) as usize;
    let center = light_of(t, light, ox, oy, oz, sp, px, py, pz);
    let cao = *t.shade.add(sp) as f64;
    let csky = match center {
        None => 0.0,
        Some(v) => (v >> 4) as f64,
    };
    let cblk = match center {
        None => 0.0,
        Some(v) => (v & 15) as f64,
    };
    for k in 0..4usize {
        let s1 = if k == 0 || k == 3 { -1 } else { 1 };
        let s2 = if k < 2 { -1 } else { 1 };
        let ax = px + e1[0] * s1;
        let ay = py + e1[1] * s1;
        let az = pz + e1[2] * s1;
        let bx = px + e2[0] * s2;
        let by = py + e2[1] * s2;
        let bz = pz + e2[2] * s2;
        let cx = ax + e2[0] * s2;
        let cy = ay + e2[1] * s2;
        let cz = az + e2[2] * s2;
        let sa = state_at(t, states, ox, oy, oz, ax, ay, az) as usize;
        let sb = state_at(t, states, ox, oy, oz, bx, by, bz) as usize;
        let aoa = *t.shade.add(sa) as f64;
        let aob = *t.shade.add(sb) as f64;
        let ta = *t.opaque_light.add(sa) == 0;
        let tb = *t.opaque_light.add(sb) == 0;
        let la = light_of(t, light, ox, oy, oz, sa, ax, ay, az);
        let lb = light_of(t, light, ox, oy, oz, sb, bx, by, bz);
        let (aoc, lc) = if ta || tb {
            let sc = state_at(t, states, ox, oy, oz, cx, cy, cz) as usize;
            (
                *t.shade.add(sc) as f64,
                light_of(t, light, ox, oy, oz, sc, cx, cy, cz),
            )
        } else {
            (aoa, la)
        };
        let ao = (aoa + aob + aoc + cao) * 0.25;
        let sky = (match la {
            None => csky,
            Some(0) => csky,
            Some(v) => (v >> 4) as f64,
        } + match lb {
            None => csky,
            Some(0) => csky,
            Some(v) => (v >> 4) as f64,
        } + match lc {
            None => csky,
            Some(0) => csky,
            Some(v) => (v >> 4) as f64,
        } + csky)
            / 4.0;
        let blk = (match la {
            None => cblk,
            Some(0) => cblk,
            Some(v) => (v & 15) as f64,
        } + match lb {
            None => cblk,
            Some(0) => cblk,
            Some(v) => (v & 15) as f64,
        } + match lc {
            None => cblk,
            Some(0) => cblk,
            Some(v) => (v & 15) as f64,
        } + cblk)
            / 4.0;
        out[k] = [ao, sky, blk];
    }
}

#[inline(always)]
unsafe fn push10(
    buf: *mut u8,
    n: &mut usize,
    cap: usize,
    x: f64,
    y: f64,
    z: f64,
    u: f64,
    v: f64,
    r: f64,
    g: f64,
    b: f64,
    sky: f64,
    blk: f64,
    state: u16,
) -> bool {
    if *n >= cap {
        return false;
    }
    let w = *n * 10;
    let by = *n * 20;
    let u16p = buf as *mut u16;
    *u16p.add(w) = ((x + 8.0) * 2048.0 + 0.5) as u16;
    *u16p.add(w + 1) = ((y + 8.0) * 2048.0 + 0.5) as u16;
    *u16p.add(w + 2) = ((z + 8.0) * 2048.0 + 0.5) as u16;
    *u16p.add(w + 3) = state;
    *u16p.add(w + 4) = (u * 65535.0 + 0.5) as u16;
    *u16p.add(w + 5) = (v * 65535.0 + 0.5) as u16;
    let r8 = if r > 1.0 { 1.0 } else { r };
    let g8 = if g > 1.0 { 1.0 } else { g };
    let b8 = if b > 1.0 { 1.0 } else { b };
    *buf.add(by + 12) = (r8 * 255.0 + 0.5) as u8;
    *buf.add(by + 13) = (g8 * 255.0 + 0.5) as u8;
    *buf.add(by + 14) = (b8 * 255.0 + 0.5) as u8;
    *buf.add(by + 15) = 255;
    *buf.add(by + 16) = (sky * 17.0 + 0.5) as u8;
    *buf.add(by + 17) = (blk * 17.0 + 0.5) as u8;
    *buf.add(by + 18) = 0;
    *buf.add(by + 19) = 0;
    *n += 1;
    true
}

unsafe fn compute_visibility(t: &Tables, blocks: *const u16) -> [u8; 6] {
    let mut seen = [0u8; SECTION_VOLUME];
    let mut stack = [0i32; SECTION_VOLUME];
    let mut opaque = 0usize;
    for i in 0..SECTION_VOLUME {
        let s = *blocks.add(i) as usize;
        let leaf = (*t.same_state_cull.add(s) & 2) != 0;
        if (!t.fancy && leaf) || (*t.face_mask.add(s) == 63 && !(t.fancy && leaf)) {
            seen[i] = 1;
            opaque += 1;
        }
    }
    if opaque < 256 {
        return [63, 63, 63, 63, 63, 63];
    }
    let mut vis = [0u8; 6];
    if opaque == SECTION_VOLUME {
        return vis;
    }
    for i in 0..SECTION_VOLUME {
        if seen[i] != 0 {
            continue;
        }
        let x = (i & 15) as i32;
        let z = ((i >> 4) & 15) as i32;
        let y = (i >> 8) as i32;
        if x != 0 && x != 15 && y != 0 && y != 15 && z != 0 && z != 15 {
            continue;
        }
        let mut faces: u8 = 0;
        let mut sp = 0usize;
        stack[sp] = i as i32;
        sp += 1;
        seen[i] = 1;
        while sp > 0 {
            sp -= 1;
            let j = stack[sp] as usize;
            let jx = (j & 15) as i32;
            let jz = ((j >> 4) & 15) as i32;
            let jy = (j >> 8) as i32;
            if jy == 0 {
                faces |= 1;
            } else if seen[j - 256] == 0 {
                seen[j - 256] = 1;
                stack[sp] = (j - 256) as i32;
                sp += 1;
            }
            if jy == 15 {
                faces |= 2;
            } else if seen[j + 256] == 0 {
                seen[j + 256] = 1;
                stack[sp] = (j + 256) as i32;
                sp += 1;
            }
            if jz == 0 {
                faces |= 4;
            } else if seen[j - 16] == 0 {
                seen[j - 16] = 1;
                stack[sp] = (j - 16) as i32;
                sp += 1;
            }
            if jz == 15 {
                faces |= 8;
            } else if seen[j + 16] == 0 {
                seen[j + 16] = 1;
                stack[sp] = (j + 16) as i32;
                sp += 1;
            }
            if jx == 0 {
                faces |= 16;
            } else if seen[j - 1] == 0 {
                seen[j - 1] = 1;
                stack[sp] = (j - 1) as i32;
                sp += 1;
            }
            if jx == 15 {
                faces |= 32;
            } else if seen[j + 1] == 0 {
                seen[j + 1] = 1;
                stack[sp] = (j + 1) as i32;
                sp += 1;
            }
        }
        for a in 0..6usize {
            if (faces & (1u8 << a)) != 0 {
                vis[a] |= faces;
            }
        }
    }
    vis
}

#[inline(always)]
unsafe fn fluid_matches(t: &Tables, state: usize, kind: u8) -> bool {
    kind != 0 && *t.fluid_kind.add(state) == kind
}

unsafe fn fluid_height(
    t: &Tables,
    states: *const u16,
    ox: i32,
    oy: i32,
    oz: i32,
    x: i32,
    y: i32,
    z: i32,
    kind: u8,
) -> f64 {
    let mut count: i64 = 0;
    let mut sum: f64 = 0.0;
    for j in 0..4i32 {
        let bx = x - (j & 1);
        let bz = z - ((j >> 1) & 1);
        if fluid_matches(t, state_at(t, states, ox, oy, oz, bx, y + 1, bz) as usize, kind) {
            return 1.0;
        }
        let s = state_at(t, states, ox, oy, oz, bx, y, bz) as usize;
        if !fluid_matches(t, s, kind) {
            if *t.solid_render.add(s) == 0 {
                sum += 1.0;
                count += 1;
            }
        } else {
            let k = *t.fluid_level.add(s) as i32;
            let pct = ((if k >= 8 { 0 } else { k }) + 1) as f64 / 9.0;
            if k >= 8 || k == 0 {
                sum += pct * 10.0;
                count += 10;
            }
            sum += pct;
            count += 1;
        }
    }
    1.0 - sum / count as f64
}

unsafe fn flow_decay(
    t: &Tables,
    states: *const u16,
    ox: i32,
    oy: i32,
    oz: i32,
    x: i32,
    y: i32,
    z: i32,
    kind: u8,
) -> i32 {
    let s = state_at(t, states, ox, oy, oz, x, y, z) as usize;
    if !fluid_matches(t, s, kind) {
        return -1;
    }
    let l = *t.fluid_level.add(s) as i32;
    if l >= 8 {
        0
    } else {
        l
    }
}

unsafe fn flow_direction(
    t: &Tables,
    states: *const u16,
    ox: i32,
    oy: i32,
    oz: i32,
    x: i32,
    y: i32,
    z: i32,
    kind: u8,
) -> f64 {
    let mut vx = 0.0f64;
    let mut vz = 0.0f64;
    let i = flow_decay(t, states, ox, oy, oz, x, y, z, kind);
    for n in 0..4i32 {
        let dx = if n == 1 { 1 } else if n == 3 { -1 } else { 0 };
        let dz = if n == 0 { -1 } else if n == 2 { 1 } else { 0 };
        let mut j = flow_decay(t, states, ox, oy, oz, x + dx, y, z + dz, kind);
        if j < 0 {
            let ns = state_at(t, states, ox, oy, oz, x + dx, y, z + dz) as usize;
            if *t.solid_render.add(ns) == 0 {
                j = flow_decay(t, states, ox, oy, oz, x + dx, y - 1, z + dz, kind);
                if j >= 0 {
                    let k = (j - (i - 8)) as f64;
                    vx += dx as f64 * k;
                    vz += dz as f64 * k;
                }
            }
        } else {
            let k = (j - i) as f64;
            vx += dx as f64 * k;
            vz += dz as f64 * k;
        }
    }
    if vx == 0.0 && vz == 0.0 {
        return -1000.0;
    }
    vz.atan2(vx) - core::f64::consts::PI / 2.0
}

#[allow(clippy::too_many_arguments)]
unsafe fn render_fluid(
    t: &Tables,
    states: *const u16,
    light: *const u8,
    biomes: *const u8,
    water_grid: *const u32,
    ox: i32,
    oy: i32,
    oz: i32,
    state: u16,
    kind: u8,
    x: i32,
    y: i32,
    z: i32,
    buf: *mut u8,
    n: &mut usize,
    cap: usize,
    lx: i32,
    ly: i32,
    lz: i32,
    still: [f64; 4],
    flow: [f64; 4],
) -> bool {
    let lava = kind == 2;
    let col = if lava {
        0xffffffu32
    } else if t.mode18 {
        tint_blend(water_grid, ox, oz, x, z)
    } else {
        let b = biome_at(biomes, ox, oz, x, z) as usize;
        *water_grid.add(b)
    };
    let cr = ((col >> 16) & 255) as f64 / 255.0;
    let cg = ((col >> 8) & 255) as f64 / 255.0;
    let cb = (col & 255) as f64 / 255.0;
    let up = state_at(t, states, ox, oy, oz, x, y + 1, z) as usize;
    let render_top = !fluid_matches(t, up, kind);
    let down = state_at(t, states, ox, oy, oz, x, y - 1, z) as usize;
    let render_bottom = !fluid_matches(t, down, kind) && *t.solid_render.add(down) == 0;
    let mut sides = [false; 4];
    let s0 = state_at(t, states, ox, oy, oz, x, y, z - 1) as usize;
    sides[0] = !fluid_matches(t, s0, kind) && *t.solid_render.add(s0) == 0;
    let s1 = state_at(t, states, ox, oy, oz, x, y, z + 1) as usize;
    sides[1] = !fluid_matches(t, s1, kind) && *t.solid_render.add(s1) == 0;
    let s2 = state_at(t, states, ox, oy, oz, x - 1, y, z) as usize;
    sides[2] = !fluid_matches(t, s2, kind) && *t.solid_render.add(s2) == 0;
    let s3 = state_at(t, states, ox, oy, oz, x + 1, y, z) as usize;
    sides[3] = !fluid_matches(t, s3, kind) && *t.solid_render.add(s3) == 0;
    if !render_top && !render_bottom && !sides[0] && !sides[1] && !sides[2] && !sides[3] {
        return true;
    }

    let mut h00 = fluid_height(t, states, ox, oy, oz, x, y, z, kind);
    let mut h01 = fluid_height(t, states, ox, oy, oz, x, y, z + 1, kind);
    let mut h11 = fluid_height(t, states, ox, oy, oz, x + 1, y, z + 1, kind);
    let mut h10 = fluid_height(t, states, ox, oy, oz, x + 1, y, z, kind);
    let uu = |uv: [f64; 4], v: f64| uv[0] + (uv[2] - uv[0]) * v / 16.0;
    let vv = |uv: [f64; 4], v: f64| uv[1] + (uv[3] - uv[1]) * v / 16.0;
    let l0 = light_at_raw(light, ox, oy, oz, x, y, z);
    let l1 = light_at_raw(light, ox, oy, oz, x, y + 1, z);
    let lt = ((l0 >> 4).max(l1 >> 4)) as f64;
    let lb = ((l0 & 15).max(l1 & 15)) as f64;
    let emit_l = if lava { 15.0 } else { 0.0 };
    let mut any = false;
    let visual_state = if t.mode18 && !lava { t.water_visual } else { state };

    let mut quad = |verts: [[f64; 5]; 4], shade: f64, sky: f64, blk: f64| -> bool {
        let rr = cr * shade;
        let gg = cg * shade;
        let bb = cb * shade;
        let ll = blk.max(emit_l);
        for i in 0..4usize {
            let v = verts[i];
            let mat = if t.mode18 && !lava && render_top && v[1] > 0.001 { visual_state | 0x8000 } else { visual_state };
            if !push10(
                buf,
                n,
                cap,
                lx as f64 + v[0],
                ly as f64 + v[1],
                lz as f64 + v[2],
                v[3],
                v[4],
                rr,
                gg,
                bb,
                sky,
                ll,
                mat,
            ) {
                return false;
            }
        }
        for i in (0..4usize).rev() {
            let v = verts[i];
            let mat = if t.mode18 && !lava && render_top && v[1] > 0.001 { visual_state | 0x8000 } else { visual_state };
            if !push10(
                buf,
                n,
                cap,
                lx as f64 + v[0],
                ly as f64 + v[1],
                lz as f64 + v[2],
                v[3],
                v[4],
                rr,
                gg,
                bb,
                sky,
                ll,
                mat,
            ) {
                return false;
            }
        }
        true
    };

    if render_top {
        h00 -= 0.001;
        h01 -= 0.001;
        h11 -= 0.001;
        h10 -= 0.001;
        let dir_a = flow_direction(t, states, ox, oy, oz, x, y, z, kind);
        let uvs: [[f64; 2]; 4];
        if dir_a < -999.0 {
            uvs = [
                [uu(still, 0.0), vv(still, 0.0)],
                [uu(still, 0.0), vv(still, 16.0)],
                [uu(still, 16.0), vv(still, 16.0)],
                [uu(still, 16.0), vv(still, 0.0)],
            ];
        } else {
            let s = dir_a.sin() * 0.25;
            let c = dir_a.cos() * 0.25;
            uvs = [
                [uu(flow, 8.0 + (-c - s) * 16.0), vv(flow, 8.0 + (-c + s) * 16.0)],
                [uu(flow, 8.0 + (-c + s) * 16.0), vv(flow, 8.0 + (c + s) * 16.0)],
                [uu(flow, 8.0 + (c + s) * 16.0), vv(flow, 8.0 + (c - s) * 16.0)],
                [uu(flow, 8.0 + (c - s) * 16.0), vv(flow, 8.0 + (-c - s) * 16.0)],
            ];
        }
        if !quad(
            [
                [0.0, h00, 0.0, uvs[0][0], uvs[0][1]],
                [0.0, h01, 1.0, uvs[1][0], uvs[1][1]],
                [1.0, h11, 1.0, uvs[2][0], uvs[2][1]],
                [1.0, h10, 0.0, uvs[3][0], uvs[3][1]],
            ],
            1.0,
            lt,
            lb,
        ) {
            return false;
        }
        any = true;
    }
    if render_bottom {
        let l = light_at_raw(light, ox, oy, oz, x, y - 1, z);
        if !quad(
            [
                [0.0, 0.0, 1.0, uu(still, 0.0), vv(still, 16.0)],
                [0.0, 0.0, 0.0, uu(still, 0.0), vv(still, 0.0)],
                [1.0, 0.0, 0.0, uu(still, 16.0), vv(still, 0.0)],
                [1.0, 0.0, 1.0, uu(still, 16.0), vv(still, 16.0)],
            ],
            0.5,
            (l >> 4) as f64,
            (l & 15) as f64,
        ) {
            return false;
        }
        any = true;
    }
    let side_defs: [[f64; 7]; 4] = [
        [h00, h10, 0.0, 1.0, 0.001, 0.001, 0.0],
        [h11, h01, 1.0, 0.0, 0.999, 0.999, 0.0],
        [h01, h00, 0.001, 0.001, 1.0, 0.0, 0.0],
        [h10, h11, 0.999, 0.999, 0.0, 1.0, 0.0],
    ];
    let side_off: [[i32; 3]; 4] = [[0, 0, -1], [0, 0, 1], [-1, 0, 0], [1, 0, 0]];
    for j in 0..4usize {
        if !sides[j] {
            continue;
        }
        let f20 = side_defs[j][0];
        let f21 = side_defs[j][1];
        let d3 = side_defs[j][2];
        let d4 = side_defs[j][3];
        let d5 = side_defs[j][4];
        let d6 = side_defs[j][5];
        let u0 = uu(flow, 0.0);
        let u1 = uu(flow, 8.0);
        let v0 = vv(flow, (1.0 - f20) * 16.0 * 0.5);
        let v1 = vv(flow, (1.0 - f21) * 16.0 * 0.5);
        let v2 = vv(flow, 8.0);
        let o = side_off[j];
        let l = light_at_raw(light, ox, oy, oz, x + o[0], y + o[1], z + o[2]);
        let shade = if j < 2 { 0.8 } else { 0.6 };
        if !quad(
            [
                [d3, f20, d5, u0, v0],
                [d4, f21, d6, u1, v1],
                [d4, 0.0, d6, u1, v2],
                [d3, 0.0, d5, u0, v2],
            ],
            shade,
            (l >> 4) as f64,
            (l & 15) as f64,
        ) {
            return false;
        }
        any = true;
    }
    any
}

#[inline(always)]
fn mat_word(t: &Tables, state: u16, vv: f64, mid: f64) -> u16 {
    if t.mode18 && vv < mid { state | 0x8000 } else { state }
}

#[inline(always)]
unsafe fn read_quad(t: &Tables, qi: usize) -> ([f64; 12], [f64; 8], i32, i32, i32, i32, i32) {
    let base = t.quads.add(qi * QUAD_STRIDE);
    let mut pos = [0.0f64; 12];
    let mut uv = [0.0f64; 8];
    for i in 0..12 {
        pos[i] = *base.add(i) as f64;
    }
    for i in 0..8 {
        uv[i] = *base.add(12 + i) as f64;
    }
    (
        pos,
        uv,
        *base.add(20) as i32,
        *base.add(21) as i32,
        *base.add(22) as i32,
        *base.add(23) as i32,
        *base.add(24) as i32,
    )
}

#[inline(always)]
unsafe fn pick_model(t: &Tables, state: usize, x: i32, y: i32, z: i32) -> Option<(usize, usize, i32)> {
    let mi = *t.model_index.add(state);
    if mi < 0 {
        return None;
    }
    pick_model_mi(t, mi as usize, x, y, z)
}

#[inline(always)]
unsafe fn pick_model_mi(t: &Tables, mi: usize, x: i32, y: i32, z: i32) -> Option<(usize, usize, i32)> {
    if mi >= t.model_count {
        return None;
    }
    let vcount = *t.models.add(mi * MODEL_STRIDE) as usize;
    let voff = *t.models.add(mi * MODEL_STRIDE + 1) as usize;
    if vcount == 0 || voff + vcount > t.variant_count {
        return None;
    }
    let mut vi = voff;
    if vcount > 1 {
        let mut total: i64 = 0;
        for i in 0..vcount {
            total += *t.variants.add((voff + i) * VARIANT_STRIDE) as i64;
        }
        if total > 0 {
            let r = (position_random(x, y, z) >> 16) as i64;
            let mut r = r.abs() % total;
            for i in 0..vcount {
                let w = *t.variants.add((voff + i) * VARIANT_STRIDE) as i64;
                r -= w;
                if r < 0 {
                    vi = voff + i;
                    break;
                }
            }
        }
    }
    let qoff = *t.variants.add(vi * VARIANT_STRIDE + 1) as usize;
    let qcount = *t.variants.add(vi * VARIANT_STRIDE + 2) as usize;
    let ao = *t.variants.add(vi * VARIANT_STRIDE + 3) as i32;
    if qoff + qcount > t.quad_count {
        return None;
    }
    Some((qoff, qcount, ao))
}

#[allow(clippy::too_many_arguments)]
#[no_mangle]
pub extern "C" fn mesher26_setup(
    state_count: u32,
    face_mask: *const u8,
    shade: *const f32,
    render_shape: *const u8,
    solid_render: *const u8,
    emission: *const u8,
    fluid_kind: *const u8,
    fluid_level: *const u8,
    fluid_source: *const u8,
    opaque_light: *const u8,
    same_state_cull: *const u8,
    tint_kind: *const u8,
    tint_color: *const u32,
    offset_type: *const u8,
    offset_h: *const f32,
    offset_v: *const f32,
    model_index: *const i32,
    models: *const u32,
    variants: *const u32,
    quads: *const f32,
    water_still: *const f32,
    water_flow: *const f32,
    lava_still: *const f32,
    lava_flow: *const f32,
    model_count: u32,
    variant_count: u32,
    quad_count: u32,
) -> i32 {
    if state_count == 0
        || face_mask.is_null()
        || shade.is_null()
        || render_shape.is_null()
        || solid_render.is_null()
        || emission.is_null()
        || fluid_kind.is_null()
        || fluid_level.is_null()
        || fluid_source.is_null()
        || opaque_light.is_null()
        || same_state_cull.is_null()
        || tint_kind.is_null()
        || tint_color.is_null()
        || offset_type.is_null()
        || offset_h.is_null()
        || offset_v.is_null()
        || model_index.is_null()
        || models.is_null()
        || variants.is_null()
        || quads.is_null()
        || water_still.is_null()
        || water_flow.is_null()
        || lava_still.is_null()
        || lava_flow.is_null()
    {
        return -1;
    }
    unsafe {
        TABLES = Tables {
            state_count: state_count as usize,
            face_mask,
            shade,
            render_shape,
            solid_render,
            emission,
            fluid_kind,
            fluid_level,
            fluid_source,
            opaque_light,
            same_state_cull,
            tint_kind,
            tint_color,
            offset_type,
            offset_h,
            offset_v,
            model_index,
            models,
            variants,
            quads,
            water_still,
            water_flow,
            lava_still,
            lava_flow,
            mode18: false,
            fancy: true,
            water_visual: 0,
            grass_y: core::ptr::null(),
            foliage_y: core::ptr::null(),
            model_count: model_count as usize,
            variant_count: variant_count as usize,
            quad_count: quad_count as usize,
        };
    }
    0
}

#[allow(clippy::too_many_arguments)]
#[no_mangle]
pub extern "C" fn mesher26_chunk(
    states: *const u16,
    light: *const u8,
    biomes: *const u8,
    grass: *const u32,
    foliage: *const u32,
    dry: *const u32,
    water: *const u32,
    ox: i32,
    oy: i32,
    oz: i32,
    solid: *mut u8,
    solid_cap: usize,
    cutout: *mut u8,
    cutout_cap: usize,
    trans: *mut u8,
    trans_cap: usize,
    vis_out: *mut u8,
    counts: *mut u32,
) -> i32 {
    unsafe {
        chunk_impl(states, light, biomes, grass, foliage, dry, water, ox, oy, oz,
            solid, solid_cap, cutout, cutout_cap, trans, trans_cap, vis_out, counts, core::ptr::null())
    }
}

#[allow(clippy::too_many_arguments)]
#[no_mangle]
pub extern "C" fn mesher18_chunk(
    states: *const u16,
    light: *const u8,
    biomes: *const u8,
    grass: *const u32,
    foliage: *const u32,
    dry: *const u32,
    water: *const u32,
    ox: i32,
    oy: i32,
    oz: i32,
    solid: *mut u8,
    solid_cap: usize,
    cutout: *mut u8,
    cutout_cap: usize,
    trans: *mut u8,
    trans_cap: usize,
    vis_out: *mut u8,
    counts: *mut u32,
    overrides: *const i32,
) -> i32 {
    unsafe {
        chunk_impl(states, light, biomes, grass, foliage, dry, water, ox, oy, oz,
            solid, solid_cap, cutout, cutout_cap, trans, trans_cap, vis_out, counts, overrides)
    }
}

#[allow(clippy::too_many_arguments)]
unsafe fn chunk_impl(
    states: *const u16,
    light: *const u8,
    biomes: *const u8,
    grass: *const u32,
    foliage: *const u32,
    dry: *const u32,
    water: *const u32,
    ox: i32,
    oy: i32,
    oz: i32,
    solid: *mut u8,
    solid_cap: usize,
    cutout: *mut u8,
    cutout_cap: usize,
    trans: *mut u8,
    trans_cap: usize,
    vis_out: *mut u8,
    counts: *mut u32,
    overrides: *const i32,
) -> i32 {
    if states.is_null()
        || light.is_null()
        || biomes.is_null()
        || grass.is_null()
        || foliage.is_null()
        || dry.is_null()
        || water.is_null()
        || solid.is_null()
        || cutout.is_null()
        || trans.is_null()
        || vis_out.is_null()
        || counts.is_null()
    {
        return -1;
    }
    let t = unsafe { &*addr_of!(TABLES) };
    if t.state_count == 0 {
        return -1;
    }
    unsafe {
        *counts.add(0) = 0;
        *counts.add(1) = 0;
        *counts.add(2) = 0;
        for i in 0..6 {
            *vis_out.add(i) = 63;
        }

        // Center 16^3 states; all-air sections produce no geometry.
        let mut blocks = [0u16; SECTION_VOLUME];
        let mut any_block = false;
        for y in 0..16usize {
            for z in 0..16usize {
                let src = (y + 2) * SLICE_AREA + (z + 2) * SLICE + 2;
                let dst = (y << 8) | (z << 4);
                for x in 0..16usize {
                    let v = *states.add(src + x);
                    blocks[dst | x] = v;
                    if v != 0 {
                        any_block = true;
                    }
                }
            }
        }
        if !any_block {
            return 0;
        }

        let bx0 = ox + 2;
        let by0 = oy + 2;
        let bz0 = oz + 2;
        let mut solid_n = 0usize;
        let mut cutout_n = 0usize;
        let mut trans_n = 0usize;
        let mut any_quad = false;
        let mut visible = [0u8; 6];
        let mut corner_valid = [0u8; 12];
        let mut corners = [[[0.0f64; 3]; 4]; 12];
        let mut tint_cache = [0u32; 16];
        let mut tint_valid = [0u8; 16];

        for i in 0..SECTION_VOLUME {
            let state = blocks[i] as usize;
            if state == 0 {
                continue;
            }
            let lx = (i & 15) as i32;
            let lz = ((i >> 4) & 15) as i32;
            let ly = (i >> 8) as i32;
            let x = bx0 + lx;
            let y = by0 + ly;
            let z = bz0 + lz;
            let kind = *t.fluid_kind.add(state);
            if kind != 0 {
                let (fbuf, fcap, nref) = if kind == 2 && !t.mode18 {
                    (solid, solid_cap, &mut solid_n)
                } else {
                    (trans, trans_cap, &mut trans_n)
                };
                let before = *nref;
                let still = if kind == 2 {
                    [
                        *t.lava_still.add(0) as f64,
                        *t.lava_still.add(1) as f64,
                        *t.lava_still.add(2) as f64,
                        *t.lava_still.add(3) as f64,
                    ]
                } else {
                    [
                        *t.water_still.add(0) as f64,
                        *t.water_still.add(1) as f64,
                        *t.water_still.add(2) as f64,
                        *t.water_still.add(3) as f64,
                    ]
                };
                let flow = if kind == 2 {
                    [
                        *t.lava_flow.add(0) as f64,
                        *t.lava_flow.add(1) as f64,
                        *t.lava_flow.add(2) as f64,
                        *t.lava_flow.add(3) as f64,
                    ]
                } else {
                    [
                        *t.water_flow.add(0) as f64,
                        *t.water_flow.add(1) as f64,
                        *t.water_flow.add(2) as f64,
                        *t.water_flow.add(3) as f64,
                    ]
                };
                let ok = render_fluid(
                    t, states, light, biomes, water, ox, oy, oz, blocks[i], kind, x, y, z, fbuf, nref, fcap,
                    lx, ly, lz, still, flow,
                );
                if !ok {
                    return -2;
                }
                if *nref > before {
                    any_quad = true;
                }
                if *t.fluid_source.add(state) != 0 {
                    continue;
                }
            }
            if *t.render_shape.add(state) != 2 {
                continue;
            }
            let omi = if !overrides.is_null() { *overrides.add(i) } else { -1 };
            let picked = match if omi >= 0 { pick_model_mi(t, omi as usize, x, y, z) } else { pick_model(t, state, x, y, z) } {
                Some(v) => v,
                None => continue,
            };
            let (qoff, qcount, model_ao) = picked;
            let mut off = [0.0f64; 3];
            if *t.offset_type.add(state) != 0 {
                off = offset_for(t, state, x, y, z);
            }
            let use_ao = model_ao != 0 && *t.emission.add(state) == 0;
            for d in 0..6usize {
                let o = DIRS[d];
                let ns = state_at(t, states, ox, oy, oz, x + o[0], y + o[1], z + o[2]) as usize;
                visible[d] = if should_render_face(t, state, ns, d) { 1 } else { 0 };
            }
            for c in corner_valid.iter_mut() {
                *c = 0;
            }
            for c in tint_valid.iter_mut() {
                *c = 0;
            }
            let own_light = light_of(t, light, ox, oy, oz, state, x, y, z);
            for qi in qoff..qoff + qcount {
                let (p, uv, dir, cull, layer, tint, shade_flag) = read_quad(t, qi);
                let dir = dir as usize;
                if cull >= 0 && visible[cull as usize] == 0 {
                    continue;
                }
                let fast_leaves = !t.fancy && (*t.same_state_cull.add(state) & 2) != 0;
                let (buf, cap, n) = if layer == 2 {
                    (trans, trans_cap, &mut trans_n)
                } else if layer == 1 && !fast_leaves {
                    (cutout, cutout_cap, &mut cutout_n)
                } else {
                    (solid, solid_cap, &mut solid_n)
                };
                let mut uv_mid = 0.0f64;
                if t.mode18 {
                    let mut lo = uv[1];
                    let mut hi = uv[1];
                    for k in 1..4usize {
                        let v = uv[k * 2 + 1];
                        if v < lo { lo = v; }
                        if v > hi { hi = v; }
                    }
                    uv_mid = (lo + hi) * 0.5;
                }
                let tint_color = if tint < 0 {
                    0xffffff
                } else if (tint as usize) < 16 {
                    let ti = tint as usize;
                    if tint_valid[ti] == 0 {
                        tint_cache[ti] = tint_for(t, state, tint, x, y, z, ox, oy, oz, grass, foliage, dry, water);
                        tint_valid[ti] = 1;
                    }
                    tint_cache[ti]
                } else {
                    tint_for(t, state, tint, x, y, z, ox, oy, oz, grass, foliage, dry, water)
                };
                let tr = ((tint_color >> 16) & 255) as f64 / 255.0;
                let tg = ((tint_color >> 8) & 255) as f64 / 255.0;
                let tb = (tint_color & 255) as f64 / 255.0;
                let shade = if shade_flag != 0 { FACE_SHADE[dir] } else { 1.0 };
                let axis = dir >> 1;
                let ci = if axis == 0 { 1 } else if axis == 1 { 2 } else { 0 };
                let plane_val = p[ci];
                let aligned = (p[3 + ci] - plane_val).abs() < 1e-4
                    && (p[6 + ci] - plane_val).abs() < 1e-4
                    && (p[9 + ci] - plane_val).abs() < 1e-4;
                if use_ao && aligned {
                    let flush = if (dir & 1) != 0 {
                        plane_val > 0.9999
                    } else {
                        plane_val < 0.0001
                    };
                    let o = DIRS[dir];
                    let px = if flush { x + o[0] } else { x };
                    let py = if flush { y + o[1] } else { y };
                    let pz = if flush { z + o[2] } else { z };
                    let ck = dir * 2 + if flush { 1 } else { 0 };
                    if corner_valid[ck] == 0 {
                        face_corners(t, states, light, ox, oy, oz, px, py, pz, dir, &mut corners[ck]);
                        corner_valid[ck] = 1;
                    }
                    let e1 = AO_AXES[dir][0];
                    let e2 = AO_AXES[dir][1];
                    for v in 0..4usize {
                        let vx = p[v * 3];
                        let vy = p[v * 3 + 1];
                        let vz = p[v * 3 + 2];
                        let t1 = vx * e1[0] as f64 + vy * e1[1] as f64 + vz * e1[2] as f64;
                        let t2 = vx * e2[0] as f64 + vy * e2[1] as f64 + vz * e2[2] as f64;
                        let w0 = (1.0 - t1) * (1.0 - t2);
                        let w1 = t1 * (1.0 - t2);
                        let w2 = t1 * t2;
                        let w3 = (1.0 - t1) * t2;
                        let ao = corners[ck][0][0] * w0
                            + corners[ck][1][0] * w1
                            + corners[ck][2][0] * w2
                            + corners[ck][3][0] * w3;
                        let sky = corners[ck][0][1] * w0
                            + corners[ck][1][1] * w1
                            + corners[ck][2][1] * w2
                            + corners[ck][3][1] * w3;
                        let blk = corners[ck][0][2] * w0
                            + corners[ck][1][2] * w1
                            + corners[ck][2][2] * w2
                            + corners[ck][3][2] * w3;
                        let f = shade * ao;
                        if !push10(
                            buf,
                            n,
                            cap,
                            lx as f64 + vx + off[0],
                            ly as f64 + vy + off[1],
                            lz as f64 + vz + off[2],
                            uv[v * 2],
                            uv[v * 2 + 1],
                            tr * f,
                            tg * f,
                            tb * f,
                            sky,
                            blk,
                            mat_word(t, blocks[i], uv[v * 2 + 1], uv_mid),
                        ) {
                            return -2;
                        }
                    }
                } else {
                    let mut l = own_light;
                    if cull >= 0 {
                        let o = DIRS[cull as usize];
                        let nl = light_of(t, light, ox, oy, oz, state, x + o[0], y + o[1], z + o[2]);
                        if nl.is_some() {
                            l = nl;
                        }
                    }
                    let l = match l {
                        Some(v) => v,
                        None => light_at_raw(light, ox, oy, oz, x, y, z),
                    };
                    let sky = (l >> 4) as f64;
                    let blk = (l & 15) as f64;
                    for v in 0..4usize {
                        if !push10(
                            buf,
                            n,
                            cap,
                            lx as f64 + p[v * 3] + off[0],
                            ly as f64 + p[v * 3 + 1] + off[1],
                            lz as f64 + p[v * 3 + 2] + off[2],
                            uv[v * 2],
                            uv[v * 2 + 1],
                            tr * shade,
                            tg * shade,
                            tb * shade,
                            sky,
                            blk,
                            mat_word(t, blocks[i], uv[v * 2 + 1], uv_mid),
                        ) {
                            return -2;
                        }
                    }
                }
                any_quad = true;
            }
        }

        if !any_quad {
            if t.mode18 {
                let vis = compute_visibility(t, blocks.as_ptr());
                for i in 0..6 {
                    *vis_out.add(i) = vis[i];
                }
            }
            return 0;
        }
        let vis = compute_visibility(t, blocks.as_ptr());
        for i in 0..6 {
            *vis_out.add(i) = vis[i];
        }
        *counts.add(0) = solid_n as u32;
        *counts.add(1) = cutout_n as u32;
        *counts.add(2) = trans_n as u32;
    }
    0
}

#[no_mangle]
pub extern "C" fn mesher26_scratch_ptr() -> i32 {
    SCRATCH_BASE
}

#[no_mangle]
pub extern "C" fn mesher26_scratch_len() -> i32 {
    SCRATCH_LEN
}

#[no_mangle]
pub extern "C" fn mesher26_quad_stride() -> u32 {
    QUAD_STRIDE as u32
}

#[no_mangle]
pub extern "C" fn mesher26_model_stride() -> u32 {
    MODEL_STRIDE as u32
}

#[no_mangle]
pub extern "C" fn mesher26_variant_stride() -> u32 {
    VARIANT_STRIDE as u32
}

#[no_mangle]
pub extern "C" fn mesher26_set_fancy(fancy: u32) -> i32 {
    unsafe {
        TABLES.fancy = fancy != 0;
    }
    0
}

#[no_mangle]
pub extern "C" fn mesher18_set_mode(water_visual: u32, grass_y: *const u32, foliage_y: *const u32) -> i32 {
    unsafe {
        TABLES.mode18 = true;
        TABLES.water_visual = water_visual as u16;
        TABLES.grass_y = grass_y;
        TABLES.foliage_y = foliage_y;
    }
    0
}

#[no_mangle]
pub extern "C" fn mesher18_set_counts(model_count: u32, variant_count: u32, quad_count: u32) -> i32 {
    unsafe {
        TABLES.model_count = model_count as usize;
        TABLES.variant_count = variant_count as usize;
        TABLES.quad_count = quad_count as usize;
    }
    0
}
