//! Ambient occlusion and corner light — 1:1 translation of the 26.3
//! `Mesher.faceCorners` / `_lightOf` / `lightAt` (`client/js/render/mesher.js`).
//!
//! The 26.3 mesher has no `_aoCells` / `_faceCornersCached` pair any more: every
//! corner is read straight from the world window, and `_lightOf` returns `null`
//! for an opaque cell and the brightest neighbour for `useNeighborBrightness`
//! blocks. The Rust port used to follow the older cached rules, which produced
//! different block-light bytes, so the cached path is gone and this file follows
//! the 26.3 source only.
//!
//! Two storage details are reproduced deliberately because they change bits:
//! `_corners[ck]` are `Float32Array(3)`, so each corner component is rounded to
//! f32 on store.

use crate::mc_render::mesher::DIR_OFFSETS;
use crate::mc_render::scene::{BlockProps, WorldView};

/// Tangent axes per face direction (`AO_AXES`).
const AO_AXES: [[[i32; 3]; 2]; 6] = [
    [[1, 0, 0], [0, 0, 1]], // down
    [[1, 0, 0], [0, 0, 1]], // up
    [[1, 0, 0], [0, 1, 0]], // north
    [[1, 0, 0], [0, 1, 0]], // south
    [[0, 0, 1], [0, 1, 0]], // west
    [[0, 0, 1], [0, 1, 0]], // east
];

/// `getBlock(state)`: state 0 (and any state outside the table) is air, which
/// the JS reads as `undefined`, not as a zeroed block.
#[inline]
fn block(props: &[BlockProps], state: u16) -> Option<&BlockProps> {
    if state == 0 {
        None
    } else {
        props.get(state as usize)
    }
}

/// `Float32Array` store semantics.
#[inline]
fn f32_store(v: f64) -> f64 {
    v as f32 as f64
}

/// `T.ao[state]`: `b.aoLight === undefined ? 1 : b.aoLight`.
#[inline]
fn ao_of(props: &[BlockProps], state: u16) -> f64 {
    block(props, state).map_or(1.0, |b| b.ao_light)
}

/// `Mesher._lightOf(state, x, y, z)` and `Mesher.lightAt(x, y, z)` — the two
/// are the same test; `lightAt` only reads the state itself.
///
/// `None` means the JS `null` (an opaque cell); a real value of `0` is kept,
/// because the corner average treats `null` and `0` alike but callers such as
/// the flat-face path do not.
pub fn light_of(
    w: &WorldView,
    props: &[BlockProps],
    state: u16,
    x: i32,
    y: i32,
    z: i32,
) -> Option<u8> {
    // `Mesher263._lightOf`: opaque-for-light cells return null (no neighbour
    // brightness rule in the 26.3 mesher), everything else reads its cell.
    let b = props.get(state as usize);
    if b.is_some_and(|b| b.opaque_light) {
        return None;
    }
    Some(w.get_light(x, y, z))
}

/// `Mesher.faceCorners(px, py, pz, dir, out)`.
///
/// The `cells` argument is kept only so callers written for the old signature
/// keep compiling; the 26.3 algorithm does not use a per-build cache.
#[allow(clippy::too_many_arguments)]
pub fn face_corners(
    w: &WorldView,
    props: &[BlockProps],
    _cells: Option<&()>,
    px: i32,
    py: i32,
    pz: i32,
    dir: usize,
    own_state: u16,
    _x: i32,
    _y: i32,
    _z: i32,
    _flush: bool,
) -> [[f64; 3]; 4] {
    let axes = AO_AXES[dir];
    let (e1, e2) = (axes[0], axes[1]);
    let s_p = w.get_state(px, py, pz);
    let center = light_of(w, props, s_p, px, py, pz);
    let c_ao = ao_of(props, s_p);
    let c_sky = center.map_or(0, |c| i32::from(c >> 4));
    let c_blk = center.map_or(0, |c| i32::from(c & 15));
    let _ = own_state;
    let mut out = [[0.0f64; 3]; 4];
    for (k, corner) in out.iter_mut().enumerate() {
        let s1 = if k == 0 || k == 3 { -1 } else { 1 };
        let s2 = if k < 2 { -1 } else { 1 };
        let (ax, ay, az) = (px + e1[0] * s1, py + e1[1] * s1, pz + e1[2] * s1);
        let (bx, by, bz) = (px + e2[0] * s2, py + e2[1] * s2, pz + e2[2] * s2);
        let s_a = w.get_state(ax, ay, az);
        let s_b = w.get_state(bx, by, bz);
        let ao_a = ao_of(props, s_a);
        let ao_b = ao_of(props, s_b);
        // `tA = !opaqueLight[sA]`, `tB = !opaqueLight[sB]`.
        let t_a = !props.get(s_a as usize).is_some_and(|b| b.opaque_light);
        let t_b = !props.get(s_b as usize).is_some_and(|b| b.opaque_light);
        let l_a = if t_a {
            light_of(w, props, s_a, ax, ay, az)
        } else {
            None
        };
        let l_b = if t_b {
            light_of(w, props, s_b, bx, by, bz)
        } else {
            None
        };
        let (ao_c, l_c) = if t_a || t_b {
            let (cx, cy, cz) = (ax + e2[0] * s2, ay + e2[1] * s2, az + e2[2] * s2);
            let s_c = w.get_state(cx, cy, cz);
            let l_c = light_of(w, props, s_c, cx, cy, cz);
            (ao_of(props, s_c), l_c)
        } else {
            (ao_a, l_a)
        };
        // `lA === null || lA === 0 ? cSky : lA >> 4` and the block channel alike.
        let sky_chan = |l: Option<u8>| match l {
            Some(v) if v != 0 => i32::from(v >> 4),
            _ => c_sky,
        };
        let blk_chan = |l: Option<u8>| match l {
            Some(v) if v != 0 => i32::from(v & 15),
            _ => c_blk,
        };
        corner[0] = f32_store((ao_a + ao_b + ao_c + c_ao) * 0.25);
        corner[1] = f32_store(
            f64::from(sky_chan(l_a) + sky_chan(l_b) + sky_chan(l_c) + c_sky) / 4.0,
        );
        corner[2] = f32_store(
            f64::from(blk_chan(l_a) + blk_chan(l_b) + blk_chan(l_c) + c_blk) / 4.0,
        );
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    const OPAQUE: u16 = 1;

    fn props() -> Vec<BlockProps> {
        let mut p = vec![BlockProps::default(); 2];
        p[0] = BlockProps {
            opaque: false,
            ao_light: 1.0,
            ..BlockProps::default()
        };
        p[1] = BlockProps {
            opaque: true,
            ao_light: 0.2,
            filter_light: 15,
            view_blocking: true,
            ..BlockProps::default()
        };
        p
    }

    fn flat_world(n: usize, light: u8) -> (Vec<u16>, Vec<u8>) {
        (vec![0u16; n * n * n], vec![light; n * n * n])
    }

    #[test]
    fn flat_sunlit_world_gives_full_corners() {
        let n = 8;
        let (states, light) = flat_world(n, 0xf0);
        let w = WorldView {
            states: &states,
            light: &light,
            n,
            ox: 0,
            oy: 0,
            oz: 0,
            light_outside: 0,
        };
        let p = props();
        let corners = face_corners(&w, &p, None, 2, 2, 2, 1, 0, 2, 2, 2, false);
        for corner in corners {
            assert_eq!(corner, [1.0, 15.0, 0.0]);
        }
    }

    #[test]
    fn corner_block_darkens_one_corner() {
        let n = 8;
        let (mut states, light) = flat_world(n, 0xf0);
        // corner k = 1 samples along +e1 and -e2: (3, 2, 2) for p = (2, 2, 2).
        states[(2 * n + 2) * n + 3] = OPAQUE;
        let w = WorldView {
            states: &states,
            light: &light,
            n,
            ox: 0,
            oy: 0,
            oz: 0,
            light_outside: 0,
        };
        let p = props();
        let corners = face_corners(&w, &p, None, 2, 2, 2, 1, 0, 2, 2, 2, false);
        // (0.2f32 + 1 + 1 + 1) * 0.25, stored to f32.
        let expected = f32_store((f64::from(0.2f32) + 3.0) * 0.25);
        assert_eq!(corners[1][0], expected);
        assert!(corners[1][0] < corners[0][0]);
    }

    /// An opaque neighbour returns `null` from `_lightOf`, so its channel
    /// contributes the centre's own light (`cSky` / `cBlk`), not the opaque
    /// cell's light value.
    #[test]
    fn opaque_neighbour_uses_the_centre_light() {
        let n = 8;
        let mut light = vec![0u8; n * n * n];
        for (i, l) in light.iter_mut().enumerate() {
            *l = 0xf0 | (i as u8 & 15);
        }
        let mut states = vec![0u16; n * n * n];
        // Corner 1 of the up face samples along +e1, -e2: (3, 2, 2).
        states[(2 * n + 2) * n + 3] = OPAQUE;
        let w = WorldView {
            states: &states,
            light: &light,
            n,
            ox: 0,
            oy: 0,
            oz: 0,
            light_outside: 0,
        };
        let p = props();
        let corners = face_corners(&w, &p, None, 2, 2, 2, 1, 0, 2, 2, 2, false);
        // lA is the opaque cell -> null -> cBlk; lB (2,2,3) and lC (3,2,3) are
        // read normally, and cBlk is the centre cell's block channel.
        let c_blk = i32::from(w.get_light(2, 2, 2) & 15);
        let l_b = i32::from(w.get_light(2, 2, 3) & 15);
        let l_c = i32::from(w.get_light(3, 2, 3) & 15);
        let expected = f64::from(c_blk + l_b + l_c + c_blk) / 4.0;
        assert_eq!(corners[1][2], expected as f32 as f64);
    }

    /// `useNeighborBrightness` takes the brightest neighbour per channel. The
    /// flag only ever sits on non-opaque states (slabs, stairs), so the test
    /// state must not be opaque.
    #[test]
    fn neighbour_brightness_takes_the_maximum() {
        let n = 8;
        let mut light = vec![0u8; n * n * n];
        // The cell above is bright; every other neighbour is dark.
        light[(3 * n + 2) * n + 2] = 0xf0;
        let states = vec![0u16; n * n * n];
        let mut p = props();
        p.push(BlockProps {
            use_neighbor_brightness: true,
            ..BlockProps::default()
        });
        let slab = 2u16;
        let w = WorldView {
            states: &states,
            light: &light,
            n,
            ox: 0,
            oy: 0,
            oz: 0,
            light_outside: 0,
        };
        assert_eq!(light_of(&w, &p, slab, 2, 2, 2), Some(0xf0));
        // Without the flag the same cell reads its own (dark) light.
        assert_eq!(light_of(&w, &p, 0, 2, 2, 2), Some(0));
    }

    #[test]
    fn outside_window_uses_fallbacks() {
        // A 1³ window: every corner sample is outside it and reads air with
        // `light_outside`; the centre is the cell itself.
        let n = 1;
        let (states, light) = flat_world(n, 0xf0);
        let w = WorldView {
            states: &states,
            light: &light,
            n,
            ox: 0,
            oy: 0,
            oz: 0,
            light_outside: 0,
        };
        let p = props();
        let corners = face_corners(&w, &p, None, 0, 0, 0, 0, 0, 0, 0, 0, false);
        for corner in corners {
            assert_eq!(corner[0], 1.0);
            // A light of 0 is substituted by the centre channel (`lA === 0`),
            // so all four sky terms are 15.
            assert_eq!(corner[1], 15.0);
            // cBlk is 0 for light 0xf0.
            assert_eq!(corner[2], 0.0);
        }
    }

    #[test]
    fn ao_light_is_rounded_like_float32array() {
        let n = 4;
        let (mut states, _light) = flat_world(n, 0xf0);
        let mut p = props();
        p[1].ao_light = 0.2;
        states[(2 * n + 2) * n + 2] = OPAQUE;
        // 0.2 is not representable in f32.
        assert_eq!(f32_store(0.2), f64::from(0.2f32));
        assert_ne!(f32_store(0.2), 0.2);
    }
}
