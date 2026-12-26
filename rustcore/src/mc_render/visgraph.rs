//! `computeVisibility` from `client/js/render/visgraph.js` — which faces of a
//! 16³ section can see each other through non-opaque blocks.
//!
//! Vanilla `VisGraph`. `Mesher.buildSection` runs it once per build and the
//! 6-byte result ships in every `built` worker message, so it stays a fixed
//! `[u8; 6]` with a fixed stack: no allocation, no recursion (a 4096-deep
//! recursive flood fill would overflow the real stack).

use crate::mc_render::scene::BlockProps;

/// Blocks in one section (`16³`), indexed `(y << 8) | (z << 4) | x`.
const VOLUME: usize = 4096;

/// `ALL` from `visgraph.js`: every face sees every face.
pub const ALL_VISIBLE: [u8; 6] = [63; 6];

/// Below this many blocking blocks vanilla assumes the section is open enough
/// that every face connects (`opaqueCount < 256`).
const OPEN_SHORTCUT: usize = 256;

/// `allVisible()`: a fresh copy of `ALL` (the JS returns `ALL.slice()` so the
/// caller cannot mutate the shared constant).
#[inline]
pub fn all_visible() -> [u8; 6] {
    ALL_VISIBLE
}

/// `computeVisibility(blocksArr, fancyLeaves)`.
///
/// `blocks` is the section in `Mesher.buildSection`'s index order; a state past
/// the end of `props` is air. Result bit `b` of entry `a` is set when face `a`
/// connects to face `b`, in `DIR_OFFSETS` order (down, up, north, south, west,
/// east).
pub fn compute_visibility(blocks: &[u16], props: &[BlockProps], fancy_leaves: bool) -> [u8; 6] {
    // `b && b.opaque && !(fancyLeaves && b.name.endsWith('_leaves'))`
    // `computeVisibility263`: a state blocks vision when faceMask === 63.
    let _ = fancy_leaves;
    compute_visibility_with(blocks, |state| match props.get(state as usize) {
        Some(p) => p.face_mask == 63,
        None => false,
    })
}

/// [`compute_visibility`] with the caller's own "blocks vision" test, for
/// callers that already have an opaque table (the benchmark ABI).
pub fn compute_visibility_with(
    blocks: &[u16],
    mut is_blocking: impl FnMut(u16) -> bool,
) -> [u8; 6] {
    let mut seen = [0u8; VOLUME];
    let mut blocking_count = 0usize;
    for (i, slot) in seen.iter_mut().enumerate() {
        let state = blocks.get(i).copied().unwrap_or(0);
        if is_blocking(state) {
            *slot = 1;
            blocking_count += 1;
        }
    }
    // Vanilla shortcut: nearly empty sections connect everything.
    if blocking_count < OPEN_SHORTCUT {
        return all_visible();
    }
    let mut vis = [0u8; 6];
    if blocking_count == VOLUME {
        return vis;
    }
    // `Int32Array(4096)`: every cell is pushed at most once (a push marks it
    // seen), so the fixed stack cannot overflow.
    let mut stack = [0i32; VOLUME];
    for i in 0..VOLUME {
        if seen[i] != 0 {
            continue;
        }
        let x = i & 15;
        let z = (i >> 4) & 15;
        let y = i >> 8;
        if x != 0 && x != 15 && y != 0 && y != 15 && z != 0 && z != 15 {
            continue;
        }
        let mut faces = 0u8;
        let mut sp = 0usize;
        stack[sp] = i as i32;
        sp += 1;
        seen[i] = 1;
        while sp > 0 {
            sp -= 1;
            let j = stack[sp] as usize;
            let jx = j & 15;
            let jz = (j >> 4) & 15;
            let jy = j >> 8;
            if jy == 0 {
                faces |= 1;
            } else if seen[j - 256] == 0 {
                seen[j - 256] = 1;
                if sp < VOLUME {
                    stack[sp] = (j - 256) as i32;
                    sp += 1;
                }
            }
            if jy == 15 {
                faces |= 2;
            } else if seen[j + 256] == 0 {
                seen[j + 256] = 1;
                if sp < VOLUME {
                    stack[sp] = (j + 256) as i32;
                    sp += 1;
                }
            }
            if jz == 0 {
                faces |= 4;
            } else if seen[j - 16] == 0 {
                seen[j - 16] = 1;
                if sp < VOLUME {
                    stack[sp] = (j - 16) as i32;
                    sp += 1;
                }
            }
            if jz == 15 {
                faces |= 8;
            } else if seen[j + 16] == 0 {
                seen[j + 16] = 1;
                if sp < VOLUME {
                    stack[sp] = (j + 16) as i32;
                    sp += 1;
                }
            }
            if jx == 0 {
                faces |= 16;
            } else if seen[j - 1] == 0 {
                seen[j - 1] = 1;
                if sp < VOLUME {
                    stack[sp] = (j - 1) as i32;
                    sp += 1;
                }
            }
            if jx == 15 {
                faces |= 32;
            } else if seen[j + 1] == 0 {
                seen[j + 1] = 1;
                if sp < VOLUME {
                    stack[sp] = (j + 1) as i32;
                    sp += 1;
                }
            }
        }
        for (a, slot) in vis.iter_mut().enumerate() {
            if faces & (1 << a) != 0 {
                *slot |= faces;
            }
        }
    }
    vis
}

#[cfg(test)]
mod tests {
    use super::*;

    fn index(x: usize, y: usize, z: usize) -> usize {
        (y << 8) | (z << 4) | x
    }

    /// A props table with one opaque, non-leaf state at index 1.
    fn opaque_props() -> [BlockProps; 2] {
        let mut v = [BlockProps::default(); 2];
        v[1] = BlockProps {
            opaque: true,
            ..BlockProps::default()
        };
        v
    }

    fn air() -> Vec<u16> {
        vec![0u16; VOLUME]
    }

    #[test]
    fn empty_section_connects_everything() {
        let blocks = air();
        assert_eq!(
            compute_visibility(&blocks, &opaque_props(), true),
            ALL_VISIBLE
        );
    }

    #[test]
    fn solid_section_connects_nothing() {
        let blocks = vec![1u16; VOLUME];
        assert_eq!(compute_visibility(&blocks, &opaque_props(), true), [0; 6]);
    }

    /// One air cell in the corner of an otherwise solid section: the cavity
    /// touches the down, north and west faces only, so those three faces join
    /// each other and nothing else.
    #[test]
    fn single_corner_cavity_joins_its_three_faces() {
        let mut blocks = vec![1u16; VOLUME];
        blocks[0] = 0;
        // down (1) | north (4) | west (16) = 21
        assert_eq!(
            compute_visibility(&blocks, &opaque_props(), true),
            [21, 0, 21, 0, 21, 0]
        );
    }

    /// An opaque plate at y = 8 splits the section in two. The lower half
    /// touches down and all four sides (1|4|8|16|32 = 61), the upper half up
    /// and all four sides (2|4|8|16|32 = 62); each side face therefore joins
    /// both halves (63) while down and up stay apart.
    #[test]
    fn plate_splits_down_from_up() {
        let mut blocks = air();
        for x in 0..16 {
            for z in 0..16 {
                blocks[index(x, 8, z)] = 1;
            }
        }
        assert_eq!(
            compute_visibility(&blocks, &opaque_props(), true),
            [61, 62, 63, 63, 63, 63]
        );
    }

    /// The shortcut boundary is 256 blocking blocks: 255 take `allVisible()`,
    /// 256 go through the flood fill.
    #[test]
    fn shortcut_boundary_is_255_versus_256() {
        let mut blocks = air();
        for x in 0..16 {
            for z in 0..16 {
                blocks[index(x, 8, z)] = 1;
            }
        }
        // 256 opaque: separated.
        assert_eq!(
            compute_visibility(&blocks, &opaque_props(), true),
            [61, 62, 63, 63, 63, 63]
        );
        // 255 opaque (one hole): open enough for the shortcut.
        blocks[index(3, 8, 3)] = 0;
        assert_eq!(
            compute_visibility(&blocks, &opaque_props(), true),
            ALL_VISIBLE
        );
    }

    /// A wall of leaves across z = 8. With `fancyLeaves` the leaves are not
    /// vision-blocking, so the section is empty and takes the shortcut; without
    /// it the wall splits north from south the same way the plate split down
    /// from up (north half 1|2|4|16|32 = 55, south half 1|2|8|16|32 = 59).
    #[test]
    fn fancy_leaves_do_not_block_vision() {
        let mut leaves_props = opaque_props();
        leaves_props[1].is_leaves = true;
        let mut blocks = air();
        for x in 0..16 {
            for y in 0..16 {
                blocks[index(x, y, 8)] = 1;
            }
        }
        assert_eq!(
            compute_visibility(&blocks, &leaves_props, true),
            ALL_VISIBLE
        );
        assert_eq!(
            compute_visibility(&blocks, &leaves_props, false),
            [63, 63, 55, 59, 63, 63]
        );
    }

    /// A cavity fully enclosed by the shell reaches no face: every border cell
    /// is solid, so the flood fill never starts.
    #[test]
    fn enclosed_cavity_connects_nothing() {
        let mut blocks = air();
        for y in 0..16 {
            for z in 0..16 {
                for x in 0..16 {
                    if x == 0 || x == 15 || y == 0 || y == 15 || z == 0 || z == 15 {
                        blocks[index(x, y, z)] = 1;
                    }
                }
            }
        }
        assert_eq!(compute_visibility(&blocks, &opaque_props(), true), [0; 6]);
    }

    /// Short input reads as air instead of panicking across the ABI.
    #[test]
    fn short_input_is_air() {
        assert_eq!(compute_visibility(&[], &opaque_props(), true), ALL_VISIBLE);
        assert_eq!(compute_visibility(&[1u16], &[], true), ALL_VISIBLE);
    }
}
