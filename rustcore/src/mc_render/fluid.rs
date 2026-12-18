//! Fluids — `fluidMatches`, `fluidHeight`, `flowDecay`, `flowDirection` and
//! `renderFluid` (port of `BlockFluidRenderer`) from
//! `client/js/render/mesher.js` (lines 493-643).
//!
//! Every function keeps the JS operation order; the JS is the spec.

use crate::mc_render::model::TintKind;
use crate::mc_render::scene::{SectionInput, VertexSink};

#[inline]
pub fn fluid_matches(input: &SectionInput, state: u16, lava: bool) -> bool {
    let f = input.fluid_of(state);
    f.is_fluid && f.is_lava == lava
}

/// `getBlock(s).boundingBox === 'block' && b.id !== 0`
#[inline]
fn is_solid(input: &SectionInput, state: u16) -> bool {
    state != 0 && input.props_of(state).bounding_box_block
}

/// `Mesher.fluidHeight`.
pub fn fluid_height(input: &SectionInput, x: i32, y: i32, z: i32, lava: bool) -> f64 {
    let mut count = 0i64;
    let mut sum = 0.0f64;
    for j in 0..4i32 {
        let bx = x - (j & 1);
        let bz = z - ((j >> 1) & 1);
        if fluid_matches(input, input.state_at(bx, y + 1, bz), lava) {
            return 1.0;
        }
        let s = input.state_at(bx, y, bz);
        if !fluid_matches(input, s, lava) {
            if !is_solid(input, s) {
                sum += 1.0;
                count += 1;
            }
        } else {
            let k = i64::from(input.fluid_of(s).level);
            let pct = ((if k >= 8 { 0 } else { k }) + 1) as f64 / 9.0;
            if k >= 8 || k == 0 {
                sum += pct * 10.0;
                count += 10;
            }
            sum += pct;
            count += 1;
        }
    }
    if count != 0 {
        1.0 - sum / count as f64
    } else {
        0.0
    }
}

/// `Mesher.flowDecay`.
pub fn flow_decay(input: &SectionInput, x: i32, y: i32, z: i32, lava: bool) -> i32 {
    let s = input.state_at(x, y, z);
    if !fluid_matches(input, s, lava) {
        return -1;
    }
    let l = i64::from(input.fluid_of(s).level);
    if l >= 8 {
        0
    } else {
        l as i32
    }
}

/// `Mesher.flowDirection`. Returns `-1000` when there is no flow.
pub fn flow_direction(input: &SectionInput, x: i32, y: i32, z: i32, lava: bool) -> f64 {
    let mut vx = 0.0f64;
    let mut vz = 0.0f64;
    let i = flow_decay(input, x, y, z, lava);
    for (dx, dz) in [(0i32, -1i32), (1, 0), (0, 1), (-1, 0)] {
        let mut j = flow_decay(input, x + dx, y, z + dz, lava);
        if j < 0 {
            let s = input.state_at(x + dx, y, z + dz);
            let blocks_movement = is_solid(input, s);
            if !blocks_movement {
                j = flow_decay(input, x + dx, y - 1, z + dz, lava);
                if j >= 0 {
                    let k = f64::from(j - (i - 8));
                    vx += f64::from(dx) * k;
                    vz += f64::from(dz) * k;
                }
            }
        } else {
            let k = f64::from(j - i);
            vx += f64::from(dx) * k;
            vz += f64::from(dz) * k;
        }
    }
    if vx == 0.0 && vz == 0.0 {
        return -1000.0;
    }
    vz.atan2(vx) - std::f64::consts::PI / 2.0
}

#[inline]
fn u_of(uv: &[f64; 4], t: f64) -> f64 {
    uv[0] + (uv[2] - uv[0]) * t / 16.0
}

#[inline]
fn v_of(uv: &[f64; 4], t: f64) -> f64 {
    uv[1] + (uv[3] - uv[1]) * t / 16.0
}


struct Ctx<'a> {
    out: &'a mut dyn VertexSink,
    cr: f64,
    cg: f64,
    cb: f64,
    lx: f64,
    ly: f64,
    lz: f64,
    emit_l: f64,
    lava: bool,
    render_top: bool,
    visual_state: u16,
}

impl Ctx<'_> {
    fn quad(&mut self, verts: [[f64; 5]; 4], shade: f64, sky: f64, blk: f64) {
        for v in verts.iter() {
            self.vertex(v, shade, sky, blk);
        }
        for k in (0..4).rev() {
            self.vertex(&verts[k], shade, sky, blk);
        }
    }

    #[inline]
    fn vertex(&mut self, v: &[f64; 5], shade: f64, sky: f64, blk: f64) {
        // Our `Mesher263` writes the raw state id in the material word (no
        // top-half animation flag, no water visual state).
        let _ = (self.lava, self.render_top, v[1]);
        let m = self.visual_state;
        self.out.push([
            self.lx + v[0],
            self.ly + v[1],
            self.lz + v[2],
            v[3],
            v[4],
            self.cr * shade,
            self.cg * shade,
            self.cb * shade,
            sky,
            blk.max(self.emit_l),
            f64::from(m),
        ]);
    }
}

/// `Mesher.renderFluid`: writes the top, bottom and visible side quads of one
/// fluid block into `out` (the caller picks the solid buffer for lava and the
/// translucent buffer for water). `lx, ly, lz` are the section-local block
/// coordinates used for the emitted positions.
#[allow(clippy::too_many_arguments)]
pub fn render_fluid(
    input: &SectionInput,
    state: u16,
    x: i32,
    y: i32,
    z: i32,
    lx: f64,
    ly: f64,
    lz: f64,
    out: &mut dyn VertexSink,
) {
    // Port of our `Mesher263.renderFluid` (app/js/render/mesher263.js) — the
    // live look is the source of truth, so this follows its culling
    // (`solidRender263`), its unblended `waterColor263`, and its raw state id.
    let f = input.fluid_of(state);
    let lava = f.is_lava;
    let still = if lava { input.lava_still } else { input.water_still };
    let flow = if lava { input.lava_flow } else { input.water_flow };
    let col = if lava {
        0x00ff_ffffu32
    } else {
        let _ = (TintKind::Water, y);
        let id = input.biome.id_at(x, z);
        let p = input.biome.props(id);
        if p.water_color >= 0 { p.water_color as u32 } else { 0x3f_76e4 }
    };
    let cr = f64::from((col >> 16) & 255) / 255.0;
    let cg = f64::from((col >> 8) & 255) / 255.0;
    let cb = f64::from(col & 255) / 255.0;
    let up = input.state_at(x, y + 1, z);
    let down = input.state_at(x, y - 1, z);
    let side_states = [
        input.state_at(x, y, z - 1),
        input.state_at(x, y, z + 1),
        input.state_at(x - 1, y, z),
        input.state_at(x + 1, y, z),
    ];
    let render_top = !fluid_matches(input, up, lava);
    let render_bottom = !fluid_matches(input, down, lava) && !is_solid(input, down);
    let mut sides = [false; 4];
    for i in 0..4 {
        let s = side_states[i];
        sides[i] = !fluid_matches(input, s, lava) && !is_solid(input, s);
    }
    if !render_top && !render_bottom && !sides.iter().any(|&v| v) {
        return;
    }

    let mut h00 = fluid_height(input, x, y, z, lava);
    let mut h01 = fluid_height(input, x, y, z + 1, lava);
    let mut h11 = fluid_height(input, x + 1, y, z + 1, lava);
    let mut h10 = fluid_height(input, x + 1, y, z, lava);
    let uu = |uv: [f64; 4], t: f64| uv[0] + (uv[2] - uv[0]) * t / 16.0;
    let vv = |uv: [f64; 4], t: f64| uv[1] + (uv[3] - uv[1]) * t / 16.0;
    let l_here = input.light_at(x, y, z);
    let l_up = input.light_at(x, y + 1, z);
    let lt = f64::from((l_here >> 4).max(l_up >> 4));
    let lb = f64::from((l_here & 15).max(l_up & 15));
    let emit_l = if lava { 15.0 } else { 0.0 };

    let mut ctx = Ctx {
        out,
        cr,
        cg,
        cb,
        lx,
        ly,
        lz,
        emit_l,
        lava,
        render_top,
        visual_state: state,
    };

    if render_top {
        h00 -= 0.001;
        h01 -= 0.001;
        h11 -= 0.001;
        h10 -= 0.001;
        let dir_a = flow_direction(input, x, y, z, lava);
        let uvs: [[f64; 2]; 4] = if dir_a < -999.0 {
            [
                [uu(still, 0.0), vv(still, 0.0)],
                [uu(still, 0.0), vv(still, 16.0)],
                [uu(still, 16.0), vv(still, 16.0)],
                [uu(still, 16.0), vv(still, 0.0)],
            ]
        } else {
            let sn = dir_a.sin() * 0.25;
            let cs = dir_a.cos() * 0.25;
            [
                [uu(flow, 8.0 + (-cs - sn) * 16.0), vv(flow, 8.0 + (-cs + sn) * 16.0)],
                [uu(flow, 8.0 + (-cs + sn) * 16.0), vv(flow, 8.0 + (cs + sn) * 16.0)],
                [uu(flow, 8.0 + (cs + sn) * 16.0), vv(flow, 8.0 + (cs - sn) * 16.0)],
                [uu(flow, 8.0 + (cs - sn) * 16.0), vv(flow, 8.0 + (-cs - sn) * 16.0)],
            ]
        };
        ctx.quad(
            [
                [0.0, h00, 0.0, uvs[0][0], uvs[0][1]],
                [0.0, h01, 1.0, uvs[1][0], uvs[1][1]],
                [1.0, h11, 1.0, uvs[2][0], uvs[2][1]],
                [1.0, h10, 0.0, uvs[3][0], uvs[3][1]],
            ],
            1.0,
            lt,
            lb,
        );
    }

    if render_bottom {
        let l = input.light_at(x, y - 1, z);
        ctx.quad(
            [
                [0.0, 0.0, 1.0, uu(still, 0.0), vv(still, 16.0)],
                [0.0, 0.0, 0.0, uu(still, 0.0), vv(still, 0.0)],
                [1.0, 0.0, 0.0, uu(still, 16.0), vv(still, 0.0)],
                [1.0, 0.0, 1.0, uu(still, 16.0), vv(still, 16.0)],
            ],
            0.5,
            f64::from(l >> 4),
            f64::from(l & 15),
        );
    }

    let side_defs: [[f64; 6]; 4] = [
        [h00, h10, 0.0, 1.0, 0.001, 0.001],
        [h11, h01, 1.0, 0.0, 0.999, 0.999],
        [h01, h00, 0.001, 0.001, 1.0, 0.0],
        [h10, h11, 0.999, 0.999, 0.0, 1.0],
    ];
    for (j, def) in side_defs.iter().enumerate() {
        if !sides[j] {
            continue;
        }
        let [f20, f21, d3, d4, d5, d6] = *def;
        let u0 = uu(flow, 0.0);
        let u1 = uu(flow, 8.0);
        let v0 = vv(flow, (1.0 - f20) * 16.0 * 0.5);
        let v1 = vv(flow, (1.0 - f21) * 16.0 * 0.5);
        let v2 = vv(flow, 8.0);
        let shade = if j < 2 { 0.8 } else { 0.6 };
        let (sdx, sdz) = [(0, -1), (0, 1), (-1, 0), (1, 0)][j];
        let l_side = input.light_at(x + sdx, y, z + sdz);
        ctx.quad(
            [
                [d3, f20, d5, u0, v0],
                [d4, f21, d6, u1, v1],
                [d4, 0.0, d6, u1, v2],
                [d3, 0.0, d5, u0, v2],
            ],
            shade,
            f64::from(l_side >> 4),
            f64::from(l_side & 15),
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::mc_render::scene::{BiomeProps, BiomeView, BlockProps, FluidProps, Model, WorldView};

    const WATER: u16 = 1;
    const LAVA: u16 = 2;
    /// Water one level down; `level` is a per-state property, so it needs its
    /// own state id.
    const WATER1: u16 = 3;
    const N: usize = 6;

    struct Fx {
        world_states: Vec<u16>,
        world_light: Vec<u8>,
        props: Vec<BlockProps>,
        fluids: Vec<FluidProps>,
        boxes: Vec<Vec<[f64; 6]>>,
        biome_ids: Vec<i32>,
        biome_table: Vec<BiomeProps>,
        models: Vec<Model>,
        section: Vec<u16>,
        grass: Vec<u8>,
        foliage: Vec<u8>,
    }

    impl Fx {
        fn new() -> Self {
            let mut water = BlockProps {
                is_liquid: true,
                ..BlockProps::default()
            };
            water.bounding_box_block = false;
            let mut lava = water;
            lava.is_liquid = true;
            Self {
                world_states: vec![0; N * N * N],
                world_light: vec![0xf0; N * N * N],
                props: vec![BlockProps::default(), water, lava, water],
                fluids: vec![
                    FluidProps::default(),
                    FluidProps {
                        is_fluid: true,
                        is_lava: false,
                        level: 0,
                    },
                    FluidProps {
                        is_fluid: true,
                        is_lava: true,
                        level: 0,
                    },
                    FluidProps {
                        is_fluid: true,
                        is_lava: false,
                        level: 1,
                    },
                ],
                boxes: vec![Vec::new(), Vec::new(), Vec::new(), Vec::new()],
                biome_ids: vec![1; N * N],
                biome_table: vec![BiomeProps::default(); 2],
                models: Vec::new(),
                section: vec![0; 4096],
                grass: Vec::new(),
                foliage: Vec::new(),
            }
        }

        fn set_state(&mut self, x: usize, y: usize, z: usize, s: u16) {
            self.world_states[(y * N + z) * N + x] = s;
        }

        fn with_input<R>(&self, f: impl FnOnce(&SectionInput) -> R) -> R {
            let world = WorldView {
                states: &self.world_states,
                light: &self.world_light,
                n: N,
                ox: 0,
                oy: 0,
                oz: 0,
                light_outside: 0,
            };
            let biome = BiomeView {
                ids: &self.biome_ids,
                biome_n: N,
                layers: 1,
                ox: 0,
                oy: 0,
                oz: 0,
                table: &self.biome_table,
                grass_map: &self.grass,
                foliage_map: &self.foliage,
            };
            let input = SectionInput {
                world: &world,
                props: &self.props,
                fluids: &self.fluids,
                boxes: &self.boxes,
                biome: &biome,
                models: &self.models,
                source: None,
                tile_props: &[],
                section: &self.section,
                ox: 0,
                oy: 0,
                oz: 0,
                smooth: false,
                fancy: true,
                lod: false,
                water_still: [0.0, 0.0, 0.25, 0.25],
                water_flow: [0.25, 0.0, 0.5, 0.25],
                lava_still: [0.5, 0.0, 0.75, 0.25],
                lava_flow: [0.75, 0.0, 1.0, 0.25],
                water_visual_state: WATER,
                blend_radius: 2,
            };
            f(&input)
        }
    }

    struct Rec {
        verts: Vec<[f64; 11]>,
    }

    impl VertexSink for Rec {
        fn push(&mut self, v: [f64; 11]) {
            self.verts.push(v);
        }
    }

    #[test]
    fn water_under_water_has_height_one() {
        let mut fx = Fx::new();
        fx.set_state(0, 0, 0, WATER);
        fx.set_state(0, 1, 0, WATER);
        let h = fx.with_input(|i| fluid_height(i, 0, 0, 0, false));
        assert_eq!(h, 1.0);
    }

    #[test]
    fn isolated_water_flows_nowhere() {
        let mut fx = Fx::new();
        fx.set_state(1, 0, 1, WATER);
        let d = fx.with_input(|i| flow_direction(i, 1, 0, 1, false));
        assert_eq!(d, -1000.0);
    }

    #[test]
    fn water_flows_toward_lower_level() {
        let mut fx = Fx::new();
        fx.set_state(0, 0, 0, WATER);
        fx.set_state(1, 0, 0, WATER1);
        let d = fx.with_input(|i| flow_direction(i, 0, 0, 0, false));
        assert!((d - -std::f64::consts::PI / 2.0).abs() < 1e-12, "dir = {d}");
    }

    #[test]
    fn lava_is_not_water() {
        let fx = Fx::new();
        assert!(!fx.with_input(|i| fluid_matches(i, LAVA, false)));
        assert!(fx.with_input(|i| fluid_matches(i, LAVA, true)));
        assert!(fx.with_input(|i| fluid_matches(i, WATER, false)));
        assert!(!fx.with_input(|i| fluid_matches(i, WATER, true)));
    }

    #[test]
    fn glass_does_not_cover_a_fluid_face() {
        let mut fx = Fx::new();
        const GLASS: u16 = 4;
        fx.props.push(BlockProps {
            is_glass: true,
            bounding_box_block: true,
            ..BlockProps::default()
        });
        fx.boxes.push(vec![[0.0, 0.0, 0.0, 1.0, 1.0, 1.0]]);
        assert!(!fx.with_input(|i| covers_fluid_face(i, GLASS, 1, 1.0)));
        // Every other full-collision block (here: the same state without the
        // `name === 'glass'` exemption) does cover it.
        fx.props[GLASS as usize].is_glass = false;
        assert!(fx.with_input(|i| covers_fluid_face(i, GLASS, 1, 1.0)));
    }

    #[test]
    fn render_fluid_emits_six_quads() {
        let mut fx = Fx::new();
        fx.set_state(2, 2, 2, WATER);
        let mut rec = Rec { verts: Vec::new() };
        fx.with_input(|i| render_fluid(i, WATER, 2, 2, 2, 2.0, 2.0, 2.0, &mut rec));
        // top + bottom + four sides, each pushed forward then reversed.
        assert_eq!(rec.verts.len(), 6 * 8);
        // The top quad starts at section-local (2, ~0.999, 2).
        assert_eq!(rec.verts[0][0], 2.0);
        assert_eq!(rec.verts[0][2], 2.0);
        // Fluid height is below a full block: 2.0 + (0, 1).
        assert!(rec.verts[0][1] > 2.0 && rec.verts[0][1] < 3.0);
        // Second half of the top quad is the reverse of the first half.
        assert_eq!(rec.verts[4], rec.verts[3]);
        assert_eq!(rec.verts[7], rec.verts[0]);
    }
}
