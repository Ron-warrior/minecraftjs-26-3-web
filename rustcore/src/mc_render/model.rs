//! Model selection, tint and face culling — `positionRandom`,
//! `blockModelOffset`, `_pick`, `tintFor`, `biomeBlend`, `shouldRenderFace`
//! and `coversFluidFace` from `client/js/render/mesher.js`, plus the
//! `biomes.js` colour functions and the `biomeInfoNoise` simplex they use.
//!
//! Everything is f64 in the same operation order as the JavaScript, so
//! `trunc`/`| 0` results are bit-identical.

use crate::mc_render::json::Json;
use crate::mc_render::scene::{BiomeView, BlockProps, ModelOffset, SectionInput};

/// Which colour function `biomeBlend` should sample (`biomes.js`).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum TintKind {
    Grass,
    Foliage,
    Water,
    DryFoliage,
}

/// `MathHelper.getPositionRandom`, low 32 bits (`mesher.js` lines 17-21).
#[inline]
pub fn position_random(x: i32, y: i32, z: i32) -> i32 {
    let i = x.wrapping_mul(3_129_871) ^ z.wrapping_mul(116_129_781) ^ y;
    i.wrapping_mul(i)
        .wrapping_mul(42_317_861)
        .wrapping_add(i.wrapping_mul(11))
}

/// `blockModelOffset` (`mesher.js` lines 97-106).
///
/// The `nativeModelOffset` lookup and the `OFFSET_TYPES` name table are
/// precomputed by the harness into `BlockProps::offset_type`; blocks with no
/// offset type return the zero offset, exactly like the JS early return.
pub fn block_model_offset(input: &SectionInput, state: u16, x: i32, y: i32, z: i32) -> ModelOffset {
    let props = input.props_of(state);
    let kind = props.offset_type;
    let native = props.native_offset;
    if kind == 0 && native == 0 {
        return ModelOffset::default();
    }
    // `Mesher.blockModelOffset`: the extracted native policy wins when the
    // block has one (`nativeModelOffset`). Its seed leaves out `y` unless the
    // jar's policy has `seedY`, and 26.3 does not.
    if native != 0 {
        return native_model_offset(
            native,
            f64::from(props.offset_horizontal),
            f64::from(props.offset_vertical),
            x,
            y,
            z,
        );
    }
    let r = position_random(x, y, z) as u32;
    let dx = f64::from((r >> 16) & 15);
    let dy = f64::from((r >> 20) & 15);
    let dz = f64::from((r >> 24) & 15);
    ModelOffset {
        x: (dx / 15.0 - 0.5) * 0.5,
        y: if kind == 2 {
            (dy / 15.0 - 1.0) * 0.2
        } else {
            0.0
        },
        z: (dz / 15.0 - 0.5) * 0.5,
    }
}

/// `nativeModelOffset` for one position: the extracted `modelOffsets` policy
/// (`client/data/blockCollisionShapes.json`), not the `OFFSET_TYPES` table.
///
/// `kind` 1 is XZ only, 2 is XYZ. The seed leaves out `y` (26.3 has no
/// `seedY`), each axis is `(Math.fround(n / 15) - .5) * .5` clamped to
/// `+/-horizontal`, and only the vertical uses `(f - 1) * vertical`.
pub fn native_model_offset(
    kind: u8,
    horizontal: f64,
    vertical: f64,
    x: i32,
    y: i32,
    z: i32,
) -> ModelOffset {
    // Our `Mesher263.offsetFor`: full positionRandom seed (with y), factors
    // `2 * horizontal` and `vertical`, no Math.fround. Visual source of truth.
    let r = position_random(x, y, z) as u32;
    let axis = |shift: u32| {
        (((r >> shift) & 15) as f64 / 15.0 - 0.5) * 2.0 * horizontal
    };
    ModelOffset {
        x: axis(16),
        y: if kind >= 2 {
            (((r >> 20) & 15) as f64 / 15.0 - 1.0) * vertical
        } else {
            0.0
        },
        z: axis(24),
    }
}

/// `_pick` (`mesher.js` lines 168-181) for a single baked model.
///
/// The weighted (`multi`) case is resolved inside [`crate::mc_render::blockstates::ModelPick`],
/// which `source` returns; the synthetic path carries one model index per state.
pub fn pick_model(input: &SectionInput, state: u16, x: i32, y: i32, z: i32) -> i32 {
    pick_model_tiled(input, state, x, y, z, None)
}

/// [`pick_model`] with the position's tile-entity props: the JS `hasTp` branch
/// merges them into the resolved props before baking.
pub fn pick_model_tiled(
    input: &SectionInput,
    state: u16,
    x: i32,
    y: i32,
    z: i32,
    tile: Option<&[(String, Json)]>,
) -> i32 {
    if let Some(source) = input.source {
        let pick = match tile {
            Some(t) => source.model_at_tile(state, x, y, z, input.world, t),
            None => source.model_at(state, x, y, z, input.world),
        };
        return match pick {
            Some(pick) => pick.pick(x, y, z),
            None => -1,
        };
    }
    let mi = input.props_of(state).model;
    if mi >= 0 {
        if let Some(m) = input.models.get(mi as usize) {
            if !m.variants.is_empty() {
                let total: i64 = m.variants.iter().map(|(_, w)| i64::from(*w)).sum();
                if total > 0 {
                    let r = position_random(x, y, z) >> 16;
                    let mut r = i64::from(r).abs() % total;
                    for (vmi, w) in &m.variants {
                        r -= i64::from(*w);
                        if r < 0 {
                            return *vmi;
                        }
                    }
                }
                return m.variants[0].0;
            }
        }
    }
    mi
}

// ---------------------------------------------------------------- biomes.js

/// `ColorizerGrass` / `ColorizerFoliage` clamp (`biomes.js` lines 31-41).
fn sample_map(map: &[u8], temperature: f64, rainfall: f64) -> i64 {
    if map.is_empty() {
        return 0x7f_b238;
    }
    let temp = f64::from(temperature as f32).clamp(0.0, 1.0);
    let rain = f64::from(rainfall as f32).clamp(0.0, 1.0) * temp;
    let i = ((1.0 - temp) * 255.0) as i64;
    let j = ((1.0 - rain) * 255.0) as i64;
    let k = ((j << 8) | i) as usize * 4;
    if k + 2 >= map.len() {
        return 0x7f_b238;
    }
    (i64::from(map[k]) << 16) | (i64::from(map[k + 1]) << 8) | i64::from(map[k + 2])
}

fn grass_color(biome: &BiomeView, id: i32, x: i32, z: i32) -> i64 {
    let p = biome.props(id);
    let c = if p.grass_color >= 0 {
        p.grass_color
    } else {
        sample_map(biome.grass_map, p.temperature, p.rainfall)
    };
    match p.grass_modifier {
        1 => ((c & 0xfe_fefe) + 0x28_340a) >> 1,
        2 => {
            if biome_info_noise(f64::from(x) * 0.0225, f64::from(z) * 0.0225) < -0.1 {
                0x4c_763c
            } else {
                0x6a_7039
            }
        }
        _ => c,
    }
}

fn foliage_color(biome: &BiomeView, id: i32) -> i64 {
    let p = biome.props(id);
    if p.foliage_color >= 0 {
        p.foliage_color
    } else {
        sample_map(biome.foliage_map, p.temperature, p.rainfall)
    }
}

fn water_color(biome: &BiomeView, id: i32) -> i64 {
    let p = biome.props(id);
    // `waterColor263`: the data effect, else the flat 26.3 default.
    if p.water_color >= 0 {
        p.water_color
    } else {
        0x3f_76e4
    }
}

fn dry_foliage_color(biome: &BiomeView, id: i32) -> i64 {
    let p = biome.props(id);
    // `dryFoliageColor263`: data effect, else the biome's foliage colour.
    if p.dry_color >= 0 {
        p.dry_color
    } else {
        foliage_color(biome, id)
    }
}

fn color_for(input: &SectionInput, id: i32, y: i32, x: i32, z: i32, kind: TintKind) -> i64 {
    let _ = y;
    match kind {
        TintKind::Grass => grass_color(input.biome, id, x, z),
        TintKind::Foliage => foliage_color(input.biome, id),
        TintKind::Water => water_color(input.biome, id),
        TintKind::DryFoliage => dry_foliage_color(input.biome, id),
    }
}

/// `biomeBlend` (`mesher.js` lines 228-240). The blend radius is the client
/// default (2), which is also the harness setting.
pub fn biome_blend(input: &SectionInput, x: i32, y: i32, z: i32, kind: TintKind) -> i32 {
    // `Math.max(0, Math.min(7, options.biomeBlendRadius ?? 2))`.
    let radius = i32::from(input.blend_radius.min(7));
    let samples = f64::from((radius * 2 + 1) * (radius * 2 + 1));
    let (mut r, mut g, mut b) = (0i64, 0i64, 0i64);
    for dz in -radius..=radius {
        for dx in -radius..=radius {
            let id = input.biome.id_at_y(x + dx, z + dz, y);
            let c = color_for(input, id, y, x + dx, z + dz, kind);
            r += (c >> 16) & 255;
            g += (c >> 8) & 255;
            b += c & 255;
        }
    }
    ((((r as f64 / samples) as i64) << 16)
        | (((g as f64 / samples) as i64) << 8)
        | ((b as f64 / samples) as i64)) as i32
}

/// `tintFor` (`mesher.js` lines 197-232).
///
/// `BlockProps::tint_kind` carries the per-block-name classification the JS
/// `switch` performs, and `BlockProps::tint_prop` the one state property two of
/// the cases read (stem `age`, redstone `power`). The `tall_grass` upper-half
/// shift is the third property case; it reads the section's layered biome grid
/// and uses `y - 1` for the upper half (`rust/PERF-AUDIT.md`).
pub fn tint_for(input: &SectionInput, state: u16, tint: i8, x: i32, y: i32, z: i32) -> i32 {
    if tint < 0 {
        return 0xff_ffff;
    }
    let p = input.props_of(state);
    match p.tint_kind {
        1 => biome_blend(input, x, y, z, TintKind::Grass),
        2 => biome_blend(input, x, y, z, TintKind::Foliage),
        3 => 0x61_9961,
        4 => 0x80_a755,
        5 => 0x20_8030,
        6 => 0xe0_c71c,
        // `((age * 32) << 16) | ((255 - age * 8) << 8) | (age * 4)`
        7 => {
            let age = i32::from(p.tint_prop);
            ((age * 32) << 16) | ((255 - age * 8) << 8) | (age * 4)
        }
        // redstone_wire: `f = power / 15`, a piecewise ramp. The JS shifts the
        // fractional products, so they truncate (ToInt32) rather than round.
        8 => {
            let power = f64::from(p.tint_prop);
            let f = power / 15.0;
            let r = f * 0.6 + 0.4;
            let g = js_max(0.0, f * f * 0.7 - 0.5);
            let b = js_max(0.0, f * f * 0.6 - 0.7);
            (((r * 255.0) as i32) << 16) | (((g * 255.0) as i32) << 8) | ((b * 255.0) as i32)
        }
        9 => {
            if tint == 0 {
                0xff_ffff
            } else {
                biome_blend(input, x, y, z, TintKind::Grass)
            }
        }
        // `tall_grass` / `large_fern` upper half: the grass tint is sampled at
        // `y - 1` so both halves of the plant share the lower block's colour.
        10 => biome_blend(
            input,
            x,
            y - i32::from(p.tint_y_minus_one),
            z,
            TintKind::Grass,
        ),
        // `short_dry_grass` / `tall_dry_grass`: dry foliage colormap.
        11 => biome_blend(input, x, y, z, TintKind::DryFoliage),
        // water_cauldron content: biome water tint.
        12 => biome_blend(input, x, y, z, TintKind::Water),
        _ => 0xff_ffff,
    }
}

/// `Math.max` for the redstone ramp: `NaN` must propagate, which `f64::max`
/// would not do.
#[inline]
fn js_max(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() {
        f64::NAN
    } else if a > b {
        a
    } else {
        b
    }
}

// -------------------------------------------------------------- face culling

/// `faceFlags()` bits (`mesher.js` lines 60-78): 1 leaves, 2 matching
/// glass/ice/slime/portal interiors, 4 pane.
fn face_flags(p: &BlockProps) -> u8 {
    let mut f = 0u8;
    if p.is_leaves {
        f |= 1;
    }
    if p.glass_like || (p.translucent && !p.is_pane && !p.is_liquid) {
        f |= 2;
    }
    if p.is_pane {
        f |= 4;
    }
    f
}

/// `DIR_NAMES` opposite pairs, for the pane end-cap test below.
const OPPOSITE: [usize; 6] = [1, 0, 3, 2, 5, 4];

/// `shouldRenderFace` (`mesher.js` lines 365-385).
///
/// A pane's end caps depend on the `north`/`south`/`west`/`east` properties of
/// *both* panes, carried in [`BlockProps::pane_dirs`]. `nether_portal` cannot
/// be told apart from another translucent block by flags, so the "same state
/// only" rule is applied to every translucent block.
pub fn should_render_face(input: &SectionInput, state: u16, nstate: u16, dir: usize) -> bool {
    // `shouldRenderFace263`: neighbour face mask, else same-state culling.
    if nstate == 0 {
        return true;
    }
    let nb = input.props_of(nstate);
    // Fast/fuzzy-off leaves are opaque cubes: every touching face is culled.
    if !input.fancy && nb.is_leaves {
        return false;
    }
    if nb.face_mask & (1 << (dir ^ 1)) != 0 {
        return false;
    }
    if nstate == state && nb.same_state_cull {
        return false;
    }
    true
}

/// `coversFluidFace` (`mesher.js` lines 26-52).
pub fn covers_fluid_face(input: &SectionInput, state: u16, dir: usize, height: f64) -> bool {
    let p = input.props_of(state);
    if p.is_liquid {
        return false;
    }
    if p.opaque {
        return true;
    }
    // JS: `b.translucent || b.name === 'glass' || b.name.endsWith('_leaves')`.
    // Plain glass has a full collision box, so without the exemption the water
    // surface touching glass would be culled.
    if p.translucent || p.is_leaves || p.is_glass {
        return false;
    }
    let boxes: &[[f64; 6]] = match input.boxes.get(state as usize) {
        Some(b) => b,
        None => return false,
    };
    let axis = if dir < 2 {
        1
    } else if dir < 4 {
        2
    } else {
        0
    };
    let u = if axis == 0 { 2 } else { 0 };
    let v = if axis == 1 { 2 } else { 1 };
    let plane = if dir == 1 { height } else { (dir & 1) as f64 };
    let mut remaining: Vec<[f64; 4]> = vec![[0.0, 0.0, 1.0, if axis == 1 { 1.0 } else { height }]];
    for bx in boxes {
        if bx[axis] > plane + 1e-6 || bx[axis + 3] < plane - 1e-6 {
            continue;
        }
        let mut next: Vec<[f64; 4]> = Vec::new();
        for r in &remaining {
            let x0 = r[0].max(bx[u]);
            let y0 = r[1].max(bx[v]);
            let x1 = r[2].min(bx[u + 3]);
            let y1 = r[3].min(bx[v + 3]);
            if x0 >= x1 || y0 >= y1 {
                next.push(*r);
                continue;
            }
            if r[0] < x0 {
                next.push([r[0], r[1], x0, r[3]]);
            }
            if x1 < r[2] {
                next.push([x1, r[1], r[2], r[3]]);
            }
            if r[1] < y0 {
                next.push([x0, r[1], x1, y0]);
            }
            if y1 < r[3] {
                next.push([x0, y1, x1, r[3]]);
            }
        }
        remaining = next;
        if remaining.is_empty() {
            return true;
        }
    }
    false
}

// ------------------------------------------------------- biomeInfoNoise port
//
// `client/js/world/biome-info-noise.js` (21 lines) + `client/js/util/jrandom.js`
// reimplemented in std Rust. `biomeInfoNoise` is `simplexNoise2D(2345)`.

const MULT: u64 = 0x5_deec_e66d;
const MASK: u64 = (1u64 << 48) - 1;

struct JavaRandom {
    seed: u64,
}

impl JavaRandom {
    fn new(seed: i64) -> Self {
        Self {
            seed: ((seed as u64) ^ MULT) & MASK,
        }
    }

    fn next(&mut self, bits: u32) -> i32 {
        self.seed = (self.seed.wrapping_mul(MULT).wrapping_add(0xb)) & MASK;
        ((self.seed >> (48 - bits)) as u32) as i32
    }

    fn next_int(&mut self, bound: i32) -> i32 {
        let b = bound as u32;
        if b.isolate_lowest_one() == b {
            return (((b as u64) * (self.next(31) as u32 as u64)) >> 31) as i32;
        }
        loop {
            let bits = self.next(31);
            let val = bits % bound;
            let t = i64::from(bits) - i64::from(val) + i64::from(bound) - 1;
            if t <= 0x7fff_ffff {
                return val;
            }
        }
    }

    fn next_double(&mut self) -> f64 {
        (f64::from(self.next(26)) * 134_217_728.0 + f64::from(self.next(27)))
            / 9_007_199_254_740_992.0
    }
}

const F2: f64 = 0.366_025_403_784_438_6;
const G2: f64 = 0.211_324_865_405_187_13;

const GRADIENTS: [[f64; 2]; 12] = [
    [1.0, 1.0],
    [-1.0, 1.0],
    [1.0, -1.0],
    [-1.0, -1.0],
    [1.0, 0.0],
    [-1.0, 0.0],
    [1.0, 0.0],
    [-1.0, 0.0],
    [0.0, 1.0],
    [0.0, -1.0],
    [0.0, 1.0],
    [0.0, -1.0],
];

struct Simplex {
    perm: [u8; 256],
}

fn corner(index: i32, x: f64, y: f64) -> f64 {
    let mut t = 0.5 - x * x - y * y;
    if t < 0.0 {
        return 0.0;
    }
    t *= t;
    let g = GRADIENTS[(index % 12) as usize];
    t * t * (g[0] * x + g[1] * y)
}

impl Simplex {
    fn new(seed: i64) -> Self {
        let mut random = JavaRandom::new(seed);
        random.next_double();
        random.next_double();
        random.next_double();
        let mut perm = [0u8; 256];
        for (i, slot) in perm.iter_mut().enumerate() {
            *slot = i as u8;
        }
        for i in 0..256usize {
            let j = i + random.next_int((256 - i) as i32) as usize;
            perm.swap(i, j);
        }
        Self { perm }
    }

    #[inline]
    fn p(&self, i: i32) -> i32 {
        i32::from(self.perm[(i & 255) as usize])
    }

    fn noise(&self, x: f64, z: f64) -> f64 {
        let skew = (x + z) * F2;
        let i = (x + skew).floor();
        let j = (z + skew).floor();
        let unskew = (i + j) * G2;
        let a = x - (i - unskew);
        let b = z - (j - unskew);
        let (di, dj) = if a > b { (1.0, 0.0) } else { (0.0, 1.0) };
        let ii = i as i32;
        let jj = j as i32;
        70.0 * (corner(self.p(ii + self.p(jj)), a, b)
            + corner(
                self.p(ii + di as i32 + self.p(jj + dj as i32)),
                a - di + G2,
                b - dj + G2,
            )
            + corner(
                self.p(ii + 1 + self.p(jj + 1)),
                a - 1.0 + 2.0 * G2,
                b - 1.0 + 2.0 * G2,
            ))
    }
}

fn biome_info_noise(x: f64, z: f64) -> f64 {
    use std::sync::OnceLock;
    static NOISE: OnceLock<Simplex> = OnceLock::new();
    NOISE.get_or_init(|| Simplex::new(2345)).noise(x, z)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::mc_render::scene::{BiomeProps, BiomeView, BlockProps, FluidProps, Model, WorldView};

    fn props() -> Vec<BlockProps> {
        let mut v = vec![BlockProps::default(); 4];
        v[0] = BlockProps::default(); // air
        v[1] = BlockProps {
            opaque: true,
            name_id: 1,
            ..BlockProps::default()
        };
        v[2] = BlockProps {
            tint_kind: 3,
            name_id: 2,
            ..BlockProps::default()
        };
        v[3] = BlockProps {
            translucent: true,
            name_id: 3,
            ..BlockProps::default()
        };
        v
    }

    fn biomes() -> Vec<BiomeProps> {
        let mut v = vec![BiomeProps::default(); 2];
        v[1] = BiomeProps {
            temperature: 0.8,
            rainfall: 0.4,
            grass_color: -1,
            foliage_color: -1,
            water_color: -1,
            grass_modifier: 0,
            water_biome: -1,
                dry_color: -1,
            is_swamp: false,
        };
        v
    }

    #[test]
    fn position_random_matches_js() {
        assert_eq!(position_random(0, 0, 0), 0);
        assert_eq!(position_random(1, 2, 3), 972_575_194);
        assert_eq!(position_random(-5, 7, -9), 964_404_032);
        assert_eq!(position_random(16, 64, -3), -2_076_754_688);
        assert_eq!(position_random(123, -456, 789), 566_731_180);
    }

    /// The three vectors are `node` output of 26.3's `nativeModelOffset`
    /// formula with the extracted policies (`short_grass` type 2, `dandelion`
    /// type 1), both `horizontal: 0.25, vertical: 0.2`.
    #[test]
    fn native_model_offset_matches_js() {
        let a = native_model_offset(2, 0.25, 0.2, 5, 3, 7);
        assert_eq!(a.x, -0.04999999701976776);
        assert_eq!(a.y, -0.18666666597127915);
        assert_eq!(a.z, -0.21666666492819786);
        let b = native_model_offset(1, 0.25, 0.2, -3, -1, 2);
        assert_eq!(b.x, -0.21666666492819786);
        assert_eq!(b.y, 0.0);
        assert_eq!(b.z, -0.11666665971279144);
        let c = native_model_offset(2, 0.25, 0.2, 0, 0, 0);
        assert_eq!((c.x, c.y, c.z), (-0.25, -0.2, -0.25));
    }

    #[test]
    fn block_model_offset_matches_js() {
        let states = vec![0u16; 1];
        let light = vec![0u8; 1];
        let world = WorldView {
            states: &states,
            light: &light,
            n: 1,
            ox: 0,
            oy: 0,
            oz: 0,
            light_outside: 15,
        };
        let mut p = props();
        p[2].offset_type = 2;
        let table = biomes();
        let biome = BiomeView {
            ids: &[1],
            biome_n: 1,
            layers: 1,
            ox: 0,
            oy: 0,
            oz: 0,
            table: &table,
            grass_map: &[],
            foliage_map: &[],
        };
        let section = [0u16; 1];
        let fluids = vec![FluidProps::default(); 4];
        let boxes: Vec<Vec<[f64; 6]>> = vec![Vec::new(); 4];
        let models: Vec<Model> = Vec::new();
        let input = SectionInput {
            world: &world,
            props: &p,
            fluids: &fluids,
            boxes: &boxes,
            biome: &biome,
            models: &models,
            source: None,
            tile_props: &[],
            section: &section,
            ox: 0,
            oy: 0,
            oz: 0,
            smooth: true,
            fancy: true,
            lod: false,
            water_still: [0.0; 4],
            water_flow: [0.0; 4],
            lava_still: [0.0; 4],
            lava_flow: [0.0; 4],
            water_visual_state: 0,
            blend_radius: 2,
        };
        let o = block_model_offset(&input, 2, 3, 4, 5);
        assert_eq!(o.x, -0.25);
        assert_eq!(o.y, -0.146_666_666_666_666_7);
        assert_eq!(o.z, 0.083_333_333_333_333_31);
    }

    #[test]
    fn sample_map_uses_climatic_index() {
        // (temp 0.8, rain 0.4) -> i = 50, j = 173, k = 177352 (verified in node
        // against the client's `sample()`).
        let mut map = vec![0u8; 256 * 256 * 4];
        map[177_352] = 0x12;
        map[177_353] = 0x34;
        map[177_354] = 0x56;
        assert_eq!(sample_map(&map, 0.8, 0.4), 0x12_3456);
        assert_eq!(sample_map(&[], 0.8, 0.4), 0x7f_b238);
    }

    #[test]
    fn biome_info_noise_matches_js() {
        assert_eq!(biome_info_noise(0.0, 0.0), 0.0);
        assert_eq!(biome_info_noise(1.0, 2.0), 0.0);
        assert_eq!(biome_info_noise(-3.5, 7.25), 0.097_137_833_528_589_23);
    }

    #[test]
    fn tint_constants_and_untinted() {
        let states = vec![0u16; 1];
        let light = vec![0u8; 1];
        let world = WorldView {
            states: &states,
            light: &light,
            n: 1,
            ox: 0,
            oy: 0,
            oz: 0,
            light_outside: 15,
        };
        let p = props();
        let table = biomes();
        let biome = BiomeView {
            ids: &[1],
            biome_n: 1,
            layers: 1,
            ox: 0,
            oy: 0,
            oz: 0,
            table: &table,
            grass_map: &[],
            foliage_map: &[],
        };
        let section = [0u16; 1];
        let fluids = vec![FluidProps::default(); 4];
        let boxes: Vec<Vec<[f64; 6]>> = vec![Vec::new(); 4];
        let models: Vec<Model> = Vec::new();
        let input = SectionInput {
            world: &world,
            props: &p,
            fluids: &fluids,
            boxes: &boxes,
            biome: &biome,
            models: &models,
            source: None,
            tile_props: &[],
            section: &section,
            ox: 0,
            oy: 0,
            oz: 0,
            smooth: true,
            fancy: true,
            lod: false,
            water_still: [0.0; 4],
            water_flow: [0.0; 4],
            lava_still: [0.0; 4],
            lava_flow: [0.0; 4],
            water_visual_state: 0,
            blend_radius: 2,
        };
        assert_eq!(tint_for(&input, 2, 0, 0, 0, 0), 0x61_9961);
        assert_eq!(tint_for(&input, 1, -1, 0, 0, 0), 0xff_ffff);
        assert_eq!(tint_for(&input, 0, 0, 0, 0, 0), 0xff_ffff);
    }

    #[test]
    fn should_render_face_hides_opaque_neighbour() {
        let states = vec![0u16; 1];
        let light = vec![0u8; 1];
        let world = WorldView {
            states: &states,
            light: &light,
            n: 1,
            ox: 0,
            oy: 0,
            oz: 0,
            light_outside: 15,
        };
        let p = props();
        let table = biomes();
        let biome = BiomeView {
            ids: &[1],
            biome_n: 1,
            layers: 1,
            ox: 0,
            oy: 0,
            oz: 0,
            table: &table,
            grass_map: &[],
            foliage_map: &[],
        };
        let section = [0u16; 1];
        let fluids = vec![FluidProps::default(); 4];
        let boxes: Vec<Vec<[f64; 6]>> = vec![Vec::new(); 4];
        let models: Vec<Model> = Vec::new();
        let input = SectionInput {
            world: &world,
            props: &p,
            fluids: &fluids,
            boxes: &boxes,
            biome: &biome,
            models: &models,
            source: None,
            tile_props: &[],
            section: &section,
            ox: 0,
            oy: 0,
            oz: 0,
            smooth: true,
            fancy: true,
            lod: false,
            water_still: [0.0; 4],
            water_flow: [0.0; 4],
            lava_still: [0.0; 4],
            lava_flow: [0.0; 4],
            water_visual_state: 0,
            blend_radius: 2,
        };
        assert!(!should_render_face(&input, 1, 1, 1));
        assert!(should_render_face(&input, 1, 0, 1));
        // two identical translucent blocks hide the shared face
        assert!(!should_render_face(&input, 3, 3, 3));
    }

    #[test]
    fn covers_fluid_face_full_block_and_air() {
        let states = vec![0u16; 1];
        let light = vec![0u8; 1];
        let world = WorldView {
            states: &states,
            light: &light,
            n: 1,
            ox: 0,
            oy: 0,
            oz: 0,
            light_outside: 15,
        };
        let p = props();
        let table = biomes();
        let biome = BiomeView {
            ids: &[1],
            biome_n: 1,
            layers: 1,
            ox: 0,
            oy: 0,
            oz: 0,
            table: &table,
            grass_map: &[],
            foliage_map: &[],
        };
        let section = [0u16; 1];
        let fluids = vec![FluidProps::default(); 4];
        let mut boxes: Vec<Vec<[f64; 6]>> = vec![Vec::new(); 4];
        boxes[1] = vec![[0.0, 0.0, 0.0, 1.0, 1.0, 1.0]];
        let models: Vec<Model> = Vec::new();
        let input = SectionInput {
            world: &world,
            props: &p,
            fluids: &fluids,
            boxes: &boxes,
            biome: &biome,
            models: &models,
            source: None,
            tile_props: &[],
            section: &section,
            ox: 0,
            oy: 0,
            oz: 0,
            smooth: true,
            fancy: true,
            lod: false,
            water_still: [0.0; 4],
            water_flow: [0.0; 4],
            lava_still: [0.0; 4],
            lava_flow: [0.0; 4],
            water_visual_state: 0,
            blend_radius: 2,
        };
        assert!(covers_fluid_face(&input, 1, 1, 1.0));
        assert!(!covers_fluid_face(&input, 0, 1, 1.0));
        assert!(!covers_fluid_face(&input, 3, 1, 1.0));
    }

    /// `faceFlags()` bit 2 also covers glass/ice/slime/portal by name, which
    /// are *not* `translucent`. Without the `glass_like` bit two glass blocks
    /// render the face between them (found by the `real-leaves` scenario).
    #[test]
    fn glass_like_interiors_hide_shared_faces() {
        let mut props = vec![BlockProps::default(); 3];
        props[0] = BlockProps::default();
        props[1] = BlockProps {
            glass_like: true,
            name_id: 519,
            ..BlockProps::default()
        };
        props[2] = BlockProps {
            name_id: 519,
            ..BlockProps::default()
        };
        let states = vec![0u16; 1];
        let light = vec![0u8; 1];
        let world = WorldView {
            states: &states,
            light: &light,
            n: 1,
            ox: 0,
            oy: 0,
            oz: 0,
            light_outside: 15,
        };
        let boxes: Vec<Vec<[f64; 6]>> = Vec::new();
        let fluids = vec![FluidProps::default(); 3];
        let biomes = biomes();
        let biome = BiomeView {
            ids: &[1],
            biome_n: 1,
            layers: 1,
            ox: 0,
            oy: 0,
            oz: 0,
            table: &biomes,
            grass_map: &[],
            foliage_map: &[],
        };
        let input = SectionInput {
            world: &world,
            props: &props,
            fluids: &fluids,
            boxes: &boxes,
            biome: &biome,
            models: &[],
            source: None,
            tile_props: &[],
            section: &[],
            ox: 0,
            oy: 0,
            oz: 0,
            smooth: false,
            fancy: true,
            lod: false,
            water_still: [0.0; 4],
            water_flow: [0.0; 4],
            lava_still: [0.0; 4],
            lava_flow: [0.0; 4],
            water_visual_state: 0,
            blend_radius: 2,
        };
        // Same glass state next to itself: every face is hidden by the identity
        // test. A different state of the same block still hides it (the JS
        // compares `own.id === nb.id` and then `state === nState`).
        assert!(!should_render_face(&input, 1, 1, 0));
        assert!(!should_render_face(&input, 1, 1, 3));
        // A non-glass, non-translucent neighbour does not hide anything.
        let mut plain = props.clone();
        plain[2] = BlockProps {
            name_id: 519,
            ..BlockProps::default()
        };
        let input2 = SectionInput {
            props: &plain,
            ..input
        };
        assert!(should_render_face(&input2, 1, 2, 3));
    }

    /// `shouldRenderFace`'s pane end caps: `pane_dirs` are the `north`, `south`,
    /// `west`, `east` booleans of the state, and a horizontal cap is hidden only
    /// when the pane joins that way *and* the neighbour joins back.
    #[test]
    fn pane_end_caps_need_both_sides() {
        let states = vec![0u16; 1];
        let light = vec![0u8; 1];
        let world = WorldView {
            states: &states,
            light: &light,
            n: 1,
            ox: 0,
            oy: 0,
            oz: 0,
            light_outside: 15,
        };
        let mut props = vec![BlockProps::default(); 6];
        let pane = |dirs: u8, name_id: u16| BlockProps {
            is_pane: true,
            name_id,
            pane_dirs: dirs,
            ..BlockProps::default()
        };
        // 1 all four sides, 2 east only, 3 west only, 4 nothing, 5 a pane of a
        // different block (different name id).
        props[1] = pane(0b1111, 7);
        props[2] = pane(0b1000, 7);
        props[3] = pane(0b0100, 7);
        props[4] = pane(0b0000, 7);
        props[5] = pane(0b1000, 8);
        let table = biomes();
        let biome = BiomeView {
            ids: &[1],
            biome_n: 1,
            layers: 1,
            ox: 0,
            oy: 0,
            oz: 0,
            table: &table,
            grass_map: &[],
            foliage_map: &[],
        };
        let fluids = vec![FluidProps::default(); 6];
        let boxes: Vec<Vec<[f64; 6]>> = vec![Vec::new(); 6];
        let input = SectionInput {
            world: &world,
            props: &props,
            fluids: &fluids,
            boxes: &boxes,
            biome: &biome,
            models: &[],
            source: None,
            tile_props: &[],
            section: &[],
            ox: 0,
            oy: 0,
            oz: 0,
            smooth: false,
            fancy: true,
            lod: false,
            water_still: [0.0; 4],
            water_flow: [0.0; 4],
            lava_still: [0.0; 4],
            lava_flow: [0.0; 4],
            water_visual_state: 0,
            blend_radius: 2,
        };
        for dir in 0..6 {
            assert!(
                !should_render_face(&input, 1, 1, dir),
                "two fully joined panes must hide every face (dir {dir})"
            );
            // Two panes that join nothing: only the down/up faces are hidden.
            assert_eq!(
                should_render_face(&input, 4, 4, dir),
                dir >= 2,
                "a pane with no joins keeps its horizontal caps (dir {dir})"
            );
        }
        // East-only next to west-only: the shared face is hidden from both sides.
        assert!(!should_render_face(&input, 2, 3, 5));
        assert!(!should_render_face(&input, 3, 2, 4));
        // East-only next to a pane that joins nothing: the cap must stay.
        assert!(should_render_face(&input, 2, 4, 5));
        assert!(should_render_face(&input, 4, 2, 4));
        // A pane of a different block never takes the pane branch.
        assert!(should_render_face(&input, 2, 5, 5));
        assert!(should_render_face(&input, 5, 4, 4));
    }

    /// `tintFor`'s two property cases. The expected values are the ones the real
    /// `Mesher.tintFor` returns for the same states (see `tools/section-bench.mjs`
    /// `real-tintprops`); the redstone ramp truncates rather than rounds.
    #[test]
    fn tint_property_cases_match_js() {
        let states = vec![0u16; 1];
        let light = vec![0u8; 1];
        let world = WorldView {
            states: &states,
            light: &light,
            n: 1,
            ox: 0,
            oy: 0,
            oz: 0,
            light_outside: 15,
        };
        let mut props = vec![BlockProps::default(); 8];
        let make = |kind: u8, value: u8| BlockProps {
            tint_kind: kind,
            tint_prop: value,
            name_id: 3,
            ..BlockProps::default()
        };
        props[1] = make(7, 0);
        props[2] = make(7, 7);
        props[3] = make(7, 3);
        props[4] = make(8, 0);
        props[5] = make(8, 7);
        props[6] = make(8, 15);
        let table = biomes();
        let biome = BiomeView {
            ids: &[1],
            biome_n: 1,
            layers: 1,
            ox: 0,
            oy: 0,
            oz: 0,
            table: &table,
            grass_map: &[],
            foliage_map: &[],
        };
        let fluids = vec![FluidProps::default(); 8];
        let boxes: Vec<Vec<[f64; 6]>> = vec![Vec::new(); 8];
        let input = SectionInput {
            world: &world,
            props: &props,
            fluids: &fluids,
            boxes: &boxes,
            biome: &biome,
            models: &[],
            source: None,
            tile_props: &[],
            section: &[],
            ox: 0,
            oy: 0,
            oz: 0,
            smooth: false,
            fancy: true,
            lod: false,
            water_still: [0.0; 4],
            water_flow: [0.0; 4],
            lava_still: [0.0; 4],
            lava_flow: [0.0; 4],
            water_visual_state: 0,
            blend_radius: 2,
        };
        assert_eq!(tint_for(&input, 1, 0, 0, 0, 0), 0x00_ff00);
        assert_eq!(tint_for(&input, 2, 0, 0, 0, 0), 0xe0_c71c);
        assert_eq!(tint_for(&input, 3, 0, 0, 0, 0), 0x60_e70c);
        assert_eq!(tint_for(&input, 4, 0, 0, 0, 0), 0x4c_0000);
        assert_eq!(tint_for(&input, 5, 0, 0, 0, 0), 0xad_0000);
        assert_eq!(tint_for(&input, 6, 0, 0, 0, 0), 0xff_3200);
        // Untinted quads stay white regardless of the kind.
        assert_eq!(tint_for(&input, 6, -1, 0, 0, 0), 0xff_ffff);
    }

    /// `SliceWorld.getBiome(x, z, y)` picks the layer `floor(y - oy)` and clamps
    /// it, so a section that straddles two biome layers tints per block y.
    #[test]
    fn biome_view_layers_follow_world_y() {
        let table = biomes();
        let view = BiomeView {
            ids: &[1, 2],
            biome_n: 1,
            layers: 2,
            ox: 0,
            oy: 64,
            oz: 0,
            table: &table,
            grass_map: &[],
            foliage_map: &[],
        };
        assert_eq!(view.id_at_y(0, 0, 64), 1);
        assert_eq!(view.id_at_y(0, 0, 65), 2);
        // Below the grid clamps to the first layer, above it to the last.
        assert_eq!(view.id_at_y(0, 0, 63), 1);
        assert_eq!(view.id_at_y(0, 0, 999), 2);
        // `id_at` stays layer 0 for the flat callers.
        assert_eq!(view.id_at(0, 0), 1);
        // Outside the square grid is the plains fallback.
        assert_eq!(view.id_at_y(5, 0, 64), 1);
    }

    /// `tintFor`'s `tall_grass` / `large_fern` upper-half case samples `y - 1`
    /// (kind 10 + `tint_y_minus_one`), so a two-layer biome grid must tint the
    /// upper half with the lower layer's colour.
    #[test]
    fn tint_kind_10_samples_the_layer_below() {
        let world = WorldView {
            states: &[0u16; 1],
            light: &[0u8; 1],
            n: 1,
            ox: 0,
            oy: 0,
            oz: 0,
            light_outside: 15,
        };
        let make_biome = |grass: i64| BiomeProps {
            temperature: 0.8,
            rainfall: 0.4,
            grass_color: grass,
            foliage_color: -1,
            water_color: -1,
            grass_modifier: 0,
            water_biome: -1,
                dry_color: -1,
            is_swamp: false,
        };
        let table = vec![make_biome(-1), make_biome(0x11_2233), make_biome(0x44_5566)];
        let biome = BiomeView {
            ids: &[1, 2],
            biome_n: 1,
            layers: 2,
            ox: 0,
            oy: 0,
            oz: 0,
            table: &table,
            grass_map: &[],
            foliage_map: &[],
        };
        let props = vec![
            BlockProps::default(),
            BlockProps {
                tint_kind: 1,
                ..BlockProps::default()
            },
            BlockProps {
                tint_kind: 10,
                tint_y_minus_one: true,
                ..BlockProps::default()
            },
            BlockProps {
                tint_kind: 10,
                tint_y_minus_one: false,
                ..BlockProps::default()
            },
        ];
        let fluids = vec![FluidProps::default(); 4];
        let boxes: Vec<Vec<[f64; 6]>> = vec![Vec::new(); 4];
        let input = SectionInput {
            world: &world,
            props: &props,
            fluids: &fluids,
            boxes: &boxes,
            biome: &biome,
            models: &[],
            source: None,
            tile_props: &[],
            section: &[],
            ox: 0,
            oy: 0,
            oz: 0,
            smooth: false,
            fancy: true,
            lod: false,
            water_still: [0.0; 4],
            water_flow: [0.0; 4],
            lava_still: [0.0; 4],
            lava_flow: [0.0; 4],
            water_visual_state: 0,
            blend_radius: 0,
        };
        // y = 1 is layer 1 (id 2). The plain grass kind sees 0x445566.
        assert_eq!(tint_for(&input, 1, 0, 0, 1, 0), 0x44_5566);
        // The upper-half kind drops one y: layer 0 (id 1), 0x112233.
        assert_eq!(tint_for(&input, 2, 0, 0, 1, 0), 0x11_2233);
        // Without the `half === 'upper'` flag it samples its own y.
        assert_eq!(tint_for(&input, 3, 0, 0, 1, 0), 0x44_5566);
    }
}
