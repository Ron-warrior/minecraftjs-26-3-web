//! Section mesher — the solid, full-cube path of `client/js/render/mesher.js`.
//!
//! `Mesher.buildSection` walks a 16³ section, culls faces against opaque
//! neighbours, resolves a model per state and packs every vertex with
//! `VBuf.push10`. This module is the fused Rust equivalent for full cubes:
//! the per-vertex work and the section loop are one function, so no typed-array
//! store and no per-vertex call boundary exists.
//!
//! Model resolution, fluids, ambient occlusion, cutout/translucent layers and
//! per-block biome tint are the remaining parts of the JS mesher; they are
//! listed in `rust/PERF-AUDIT.md` as the next batch.

/// Packed terrain vertex, 20 bytes: pos unorm16 ×4, uv unorm16 ×2,
/// colour unorm8 ×4, light unorm8 ×2 (+2 pad). Same layout as `VBuf`.
pub const BYTES_PER_VERTEX: usize = 20;

/// `FACE_SHADE` in `client/js/render/mesher.js`, indexed by `Direction`.
pub const FACE_SHADE: [f64; 6] = [0.5, 1.0, 0.8, 0.8, 0.6, 0.6];

/// `DIR_OFFSETS` in `client/js/world/blocks.js`: down, up, north, south, west, east.
pub const DIR_OFFSETS: [[i32; 3]; 6] = [
    [0, -1, 0],
    [0, 1, 0],
    [0, 0, -1],
    [0, 0, 1],
    [-1, 0, 0],
    [1, 0, 0],
];

/// Blocks in one section (`16³`), indexed `(y << 8) | (z << 4) | x` like `Section`.
pub const SECTION_VOLUME: usize = 4096;

/// `Uint16Array` store semantics: truncate toward zero, then take the value
/// modulo 2¹⁶.
#[inline]
pub fn to_u16(v: f64) -> u16 {
    (v as i64) as u16
}

/// `Uint8Array` store semantics.
#[inline]
pub fn to_u8(v: f64) -> u8 {
    (v as i64) as u8
}

/// `VBuf.push10` from `client/js/render/mesher.js`.
///
/// Bytes 18–19 are padding the JS never writes; they are cleared here so a
/// reused output buffer stays deterministic (a fresh `ArrayBuffer` is zeroed,
/// and `VBuf` never writes them either).
#[allow(clippy::too_many_arguments)]
pub fn push10(
    out: &mut [u8],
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
    animation: f64,
) {
    debug_assert!(out.len() >= BYTES_PER_VERTEX);
    let put16 = |out: &mut [u8], i: usize, val: u16| {
        out[i * 2..i * 2 + 2].copy_from_slice(&val.to_le_bytes());
    };
    put16(out, 0, to_u16((x + 8.0) * 2048.0 + 0.5));
    put16(out, 1, to_u16((y + 8.0) * 2048.0 + 0.5));
    put16(out, 2, to_u16((z + 8.0) * 2048.0 + 0.5));
    put16(out, 3, to_u16(animation));
    put16(out, 4, to_u16(u * 65535.0 + 0.5));
    put16(out, 5, to_u16(v * 65535.0 + 0.5));
    let clamp_hi = |v: f64| if v > 1.0 { 1.0 } else { v };
    out[12] = to_u8(clamp_hi(r) * 255.0 + 0.5);
    out[13] = to_u8(clamp_hi(g) * 255.0 + 0.5);
    out[14] = to_u8(clamp_hi(b) * 255.0 + 0.5);
    out[15] = 255;
    out[16] = to_u8(sky * 17.0 + 0.5);
    out[17] = to_u8(blk * 17.0 + 0.5);
    out[18] = 0;
    out[19] = 0;
}

/// One face of the unit cube: block-local corner positions in the order the
/// model loader emits them. `dir` is the `Direction` the face belongs to, which
/// is also its cull face.
pub struct CubeFace {
    pub dir: usize,
    pub pos: [[f64; 3]; 4],
}

/// The six faces of a full cube, matching the synthetic `cube_all` model the
/// benchmark feeds the JS mesher.
pub const CUBE_FACES: [CubeFace; 6] = [
    CubeFace {
        dir: 0,
        pos: [
            [0.0, 0.0, 0.0],
            [1.0, 0.0, 0.0],
            [1.0, 0.0, 1.0],
            [0.0, 0.0, 1.0],
        ],
    },
    CubeFace {
        dir: 1,
        pos: [
            [0.0, 1.0, 1.0],
            [1.0, 1.0, 1.0],
            [1.0, 1.0, 0.0],
            [0.0, 1.0, 0.0],
        ],
    },
    CubeFace {
        dir: 2,
        pos: [
            [1.0, 0.0, 0.0],
            [1.0, 1.0, 0.0],
            [0.0, 1.0, 0.0],
            [0.0, 0.0, 0.0],
        ],
    },
    CubeFace {
        dir: 3,
        pos: [
            [0.0, 0.0, 1.0],
            [0.0, 1.0, 1.0],
            [1.0, 1.0, 1.0],
            [1.0, 0.0, 1.0],
        ],
    },
    CubeFace {
        dir: 4,
        pos: [
            [0.0, 0.0, 0.0],
            [0.0, 1.0, 0.0],
            [0.0, 1.0, 1.0],
            [0.0, 0.0, 1.0],
        ],
    },
    CubeFace {
        dir: 5,
        pos: [
            [1.0, 0.0, 1.0],
            [1.0, 1.0, 1.0],
            [1.0, 1.0, 0.0],
            [1.0, 0.0, 0.0],
        ],
    },
];

#[inline]
fn state_at(states: &[u16], x: i32, y: i32, z: i32) -> u16 {
    if !(0..=15).contains(&x) || !(0..=15).contains(&y) || !(0..=15).contains(&z) {
        return 0;
    }
    states[((y << 8) | (z << 4) | x) as usize]
}

/// `world.getLight(x, y, z)` as the benchmark world defines it: the section's
/// light array indexed with each coordinate masked to 4 bits.
#[inline]
fn light_at(light: &[u8], x: i32, y: i32, z: i32) -> u8 {
    light[((x & 15) | ((z & 15) << 4) | ((y & 15) << 8)) as usize]
}

/// Builds the `solid` buffer for one 16³ section of full-cube blocks.
///
/// `states` is `(y << 8) | (z << 4) | x`; `opaque` is the state id treated as an
/// opaque full cube (everything else is air). `uv` is the atlas rect
/// `[u0, v0, u1, v1]` shared by all six faces. Returns the byte length written.
///
/// This mirrors `Mesher.buildSection` with `options.smooth = 0` (no ambient
/// occlusion), `fancy = true`, no fluids, no tile entities and no biome tint:
/// exactly the paths the JS benchmark exercises.
pub fn build_solid_section(
    states: &[u16],
    light: &[u8],
    opaque: u16,
    uv: [f64; 4],
    out: &mut [u8],
) -> usize {
    let [u0, v0, u1, v1] = uv;
    let mid_v = (v0.min(v1) + v0.max(v1)) * 0.5;
    let mut verts = 0usize;
    for (i, &state) in states.iter().take(SECTION_VOLUME).enumerate() {
        if state == 0 {
            continue;
        }
        let x = (i & 15) as i32;
        let z = ((i >> 4) & 15) as i32;
        let y = (i >> 8) as i32;
        let lx = x as f64;
        let ly = y as f64;
        let lz = z as f64;
        for face in CUBE_FACES.iter() {
            let o = DIR_OFFSETS[face.dir];
            if state_at(states, x + o[0], y + o[1], z + o[2]) == opaque {
                continue;
            }
            let l = light_at(light, x + o[0], y + o[1], z + o[2]);
            let sky = f64::from(l >> 4);
            let blk = f64::from(l & 15);
            let shade = FACE_SHADE[face.dir];
            let material = state | 32768;
            for (k, p) in face.pos.iter().enumerate() {
                let u = if k == 0 || k == 3 { u0 } else { u1 };
                let v = if k < 2 { v1 } else { v0 };
                let anim = if v < mid_v { material } else { state };
                push10(
                    &mut out[verts * BYTES_PER_VERTEX..],
                    lx + p[0],
                    ly + p[1],
                    lz + p[2],
                    u,
                    v,
                    shade,
                    shade,
                    shade,
                    sky,
                    blk,
                    f64::from(anim),
                );
                verts += 1;
            }
        }
    }
    verts * BYTES_PER_VERTEX
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn push10_clears_padding() {
        let mut out = [0xAAu8; BYTES_PER_VERTEX];
        push10(
            &mut out, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0, 1.0, 1.0, 15.0, 15.0, 0.0,
        );
        assert_eq!(out[18], 0);
        assert_eq!(out[19], 0);
        assert_eq!(out[15], 255);
        assert_eq!(out[16], 255);
        assert_eq!(out[17], 255);
    }

    #[test]
    fn single_block_emits_six_faces() {
        let mut states = vec![0u16; SECTION_VOLUME];
        states[0] = 1; // x=0, y=0, z=0
        let light = vec![0xF0u8; SECTION_VOLUME];
        let mut out = vec![0u8; SECTION_VOLUME * 6 * 4 * BYTES_PER_VERTEX];
        let n = build_solid_section(&states, &light, 1, [0.0, 0.0, 0.0625, 0.0625], &mut out);
        assert_eq!(n, 6 * 4 * BYTES_PER_VERTEX);
        // First vertex is the down face at block-local (0,0,0): the packed
        // position is (0 + 8) * 2048 + 0.5 -> 16384 for x, y and z.
        assert_eq!(&out[0..2], &16384u16.to_le_bytes());
        assert_eq!(&out[2..4], &16384u16.to_le_bytes());
        assert_eq!(&out[4..6], &16384u16.to_le_bytes());
    }

    #[test]
    fn interior_faces_are_culled() {
        let mut states = vec![0u16; SECTION_VOLUME];
        states.fill(7);
        let light = vec![0xF0u8; SECTION_VOLUME];
        let mut out = vec![0u8; SECTION_VOLUME * 6 * 4 * BYTES_PER_VERTEX];
        let n = build_solid_section(&states, &light, 7, [0.0, 0.0, 1.0, 1.0], &mut out);
        // 16 × 16 faces on each of the six sides of the section.
        assert_eq!(n, 6 * 256 * 4 * BYTES_PER_VERTEX);
    }
}
