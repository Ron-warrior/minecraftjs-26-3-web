//! Shared types for the section mesher port.
//!
//! Every value here comes from the client's own tables through the benchmark
//! harness (`tools/section-bench.mjs`), so the Rust side never guesses a block
//! flag, a model quad or a biome colour. The JS `Mesher` reads the same data
//! from `getBlock`, `store.bakeVariant`, `world.getBiome` and `biomes.js`.

/// Packed terrain vertex size, same as `VBuf` in `client/js/render/mesher.js`.
pub const BYTES_PER_VERTEX: usize = 20;

/// Blocks in one section (`16³`), indexed `(y << 8) | (z << 4) | x`.
pub const SECTION_VOLUME: usize = 4096;

/// The `Block` fields the mesher reads. Mirrors the client block registry:
/// `opaque`, `aoLight`, `emitLight`, `translucent`, `isLiquid`, `isLeaves`,
/// `useNeighborBrightness`, `viewBlocking`, `filterLight`, `isPane`,
/// `hasModel`, `renderLayer`, `modelOffset`.
#[derive(Clone, Copy, Debug)]
pub struct BlockProps {
    pub opaque: bool,
    pub translucent: bool,
    pub is_liquid: bool,
    pub is_leaves: bool,
    pub use_neighbor_brightness: bool,
    pub view_blocking: bool,
    pub filter_light: u8,
    pub is_pane: bool,
    pub has_model: bool,
    /// `boundingBox === 'block'` — the fluid code's "solid" test.
    pub bounding_box_block: bool,
    /// `faceFlags()` bit 2 without the translucent test: glass, stained glass,
    /// ice, frosted ice, slime and the nether portal hide their shared faces
    /// by name even though they are not `translucent`.
    pub glass_like: bool,
    /// `getBlock(state).name === 'glass'`: plain glass, the one non-translucent
    /// block `coversFluidFace` refuses to treat as a fluid-face cover.
    pub is_glass: bool,
    /// `LOD_SKIP.has(name)` — the small plants the `lod` build drops
    /// (`mesher.js` 113-117). Computed by the caller from the block name, so
    /// the synthetic-model path carries it too.
    pub lod_skip: bool,
    /// Index into the model table, `-1` when the state has no model.
    pub model: i32,
    /// Stable per-name id, for `own.id === nid` identity compares.
    pub name_id: u16,
    /// `0` solid, `1` cutout, `2` cutout_mipped, `3` translucent, `4` tripwire.
    pub render_layer: u8,
    pub model_offset: bool,
    /// `Block.EnumOffsetType`: 0 none, 1 XZ, 2 XYZ. The fallback table.
    pub offset_type: u8,
    /// The extracted native `modelOffsets` policy (`client/data/
    /// blockCollisionShapes.json`): 0 = no policy, use [`BlockProps::offset_type`];
    /// 1 = XZ, 2 = XYZ. Set by `k_section_offsets` from `nativeModelOffset`'s
    /// own inputs, so Rust need not carry the per-block name table.
    pub native_offset: u8,
    /// `policy.horizontal` / `policy.vertical` amplitudes.
    pub offset_horizontal: f32,
    pub offset_vertical: f32,
    pub ao_light: f64,
    pub emit_light: u8,
    /// `tintFor` classification: 0 none, 1 grass blend, 2 foliage blend,
    /// 3 spruce constant, 4 birch constant, 5 lily pad, 6 attached stem,
    /// 7 pumpkin/melon stem (reads [`BlockProps::tint_prop`] as `age`),
    /// 8 redstone wire (reads it as `power`), 9 pink petals.
    pub tint_kind: u8,
    /// `getStateProperties(state)` pane connections, bit 0 `north`, bit 1
    /// `south`, bit 2 `west`, bit 3 `east` — the property is `true` when the
    /// pane joins that side. Read by `shouldRenderFace`'s end-cap rule only.
    pub pane_dirs: u8,
    /// The integer state property a `tintFor` case reads: the stem `age`
    /// (kind 7, 0..7) or the redstone `power` (kind 8, 0..15); 0 elsewhere.
    pub tint_prop: u8,
    /// `(name === 'tall_grass' || name === 'large_fern') && props.half === 'upper'`:
    /// the grass tint is sampled one block lower (`tintFor`'s `y - 1`).
    pub tint_y_minus_one: bool,
    /// `faceMask263(state)` (0..63): full touching planes of the occlusion shape.
    pub face_mask: u8,
    /// `sameStateCullIds[block.id]`: identical states hide shared faces.
    pub same_state_cull: bool,
    /// `Mesher263.opaqueLight[state]` (`solidRender && faceMask == 63`): AO/light opaque test.
    pub opaque_light: bool,
}

impl Default for BlockProps {
    fn default() -> Self {
        Self {
            opaque: false,
            translucent: false,
            is_liquid: false,
            is_leaves: false,
            use_neighbor_brightness: false,
            view_blocking: true,
            filter_light: 15,
            is_pane: false,
            has_model: false,
            bounding_box_block: false,
            glass_like: false,
            is_glass: false,
            lod_skip: false,
            model: -1,
            name_id: 0,
            render_layer: 0,
            model_offset: false,
            offset_type: 0,
            native_offset: 0,
            offset_horizontal: 0.25,
            offset_vertical: 0.2,
            ao_light: 1.0,
            emit_light: 0,
            tint_kind: 0,
            pane_dirs: 0,
            tint_prop: 0,
            tint_y_minus_one: false,
            face_mask: 0,
            same_state_cull: false,
            opaque_light: false,
        }
    }
}

/// `getFluidState(state)` for one state: `is_fluid` false means the state is
/// not a fluid at all. `level` is the `level` property.
#[derive(Clone, Copy, Debug, Default)]
pub struct FluidProps {
    pub is_fluid: bool,
    pub is_lava: bool,
    pub level: u8,
}

/// One baked model quad, already in block-local coordinates exactly as
/// `store.bakeVariant` produced it on the JS side.
#[derive(Clone, Copy, Debug)]
pub struct Quad {
    /// `Direction` (0 down … 5 east) the quad belongs to.
    pub dir: u8,
    /// Cull face direction, `-1` when the quad is never culled.
    pub cull: i8,
    /// Tint index, `-1` when untinted.
    pub tint: i8,
    pub shade: bool,
    /// `alpha` — the quad needs the cutout layer.
    pub alpha: bool,
    pub pos: [f64; 12],
    pub uv: [f64; 8],
    /// Explicit output layer: 0 solid, 1 cutout, 2 translucent; 3 = legacy
    /// rule from the block props (the Rust-side resolver path).
    pub layer: u8,
}

/// A baked model: `model.quads` plus `model.ao`.
#[derive(Clone, Debug, Default)]
pub struct Model {
    pub quads: Vec<Quad>,
    pub ao: bool,
    /// Weighted variant table (model indices + weights) for our JS-baked
    /// model table; empty for a single baked model.
    pub variants: Vec<(i32, u32)>,
}

/// Read-only window over a padded block/light grid. The client worker hands the
/// mesher a `SliceWorld`; the harness serialises the same window. Reads outside
/// the window return air (`0`) and `light_outside`, exactly like the harness's
/// `world.getState` / `world.getLight`.
pub struct WorldView<'a> {
    pub states: &'a [u16],
    pub light: &'a [u8],
    /// Side length of the cubic window.
    pub n: usize,
    /// World position of cell `(0, 0, 0)`.
    pub ox: i32,
    pub oy: i32,
    pub oz: i32,
    pub light_outside: u8,
}

impl<'a> WorldView<'a> {
    #[inline]
    pub fn index(&self, x: i32, y: i32, z: i32) -> Option<usize> {
        let lx = x - self.ox;
        let ly = y - self.oy;
        let lz = z - self.oz;
        let n = self.n as i32;
        if lx < 0 || ly < 0 || lz < 0 || lx >= n || ly >= n || lz >= n {
            return None;
        }
        Some(((ly as usize * self.n) + lz as usize) * self.n + lx as usize)
    }

    #[inline]
    pub fn get_state(&self, x: i32, y: i32, z: i32) -> u16 {
        match self.index(x, y, z) {
            Some(i) => self.states[i],
            None => 0,
        }
    }

    /// `SliceWorld.getLight`: outside the window the coordinate is **clamped**
    /// to the nearest copied cell (the 26.3 worker world does not return a
    /// constant there). `light_outside` is kept for the ABI and for callers
    /// that build a degenerate window.
    #[inline]
    pub fn get_light(&self, x: i32, y: i32, z: i32) -> u8 {
        if self.n == 0 || self.light.len() < self.n * self.n * self.n {
            return self.light_outside;
        }
        let n = self.n as i32;
        let lx = (x - self.ox).clamp(0, n - 1) as usize;
        let ly = (y - self.oy).clamp(0, n - 1) as usize;
        let lz = (z - self.oz).clamp(0, n - 1) as usize;
        self.light[(ly * self.n + lz) * self.n + lx]
    }
}

/// `Mesher._lightColor` for an already-fetched light value: block light is
/// raised to the state's own emission (`(l & 15) < e ? (l & 0xf0) | e : l`).
#[inline]
pub fn light_color(light: u8, emit: u8) -> u8 {
    if (light & 15) < emit {
        (light & 0xf0) | emit
    } else {
        light
    }
}

/// `aoOpen(b)`: a missing block, or one that blocks no light, or (1.17+)
/// one that is not view-blocking.
#[inline]
pub fn ao_open(b: Option<&BlockProps>) -> bool {
    match b {
        None => true,
        Some(b) => b.filter_light == 0 || !b.view_blocking,
    }
}

/// `blockModelOffset`: every offset is 0 for blocks without an offset type.
#[derive(Clone, Copy, Debug, Default)]
pub struct ModelOffset {
    pub x: f64,
    pub y: f64,
    pub z: f64,
}

/// The climate/colour half of `biomes.js`: one entry per biome id.
#[derive(Clone, Copy, Debug, Default)]
pub struct BiomeProps {
    pub temperature: f64,
    pub rainfall: f64,
    /// `effects.grass_color`, `-1` when absent.
    pub grass_color: i64,
    /// `effects.foliage_color`, `-1` when absent.
    pub foliage_color: i64,
    /// `effects.water_color` (or the flat `waterColor`), `-1` when absent.
    pub water_color: i64,
    /// `0` none, `1` `dark_forest`, `2` `swamp`.
    pub grass_modifier: u8,
    /// `WATER_BIOMES[id][0]`, `-1` when absent (kept for the old ABI layout).
    pub water_biome: i64,
    /// 26.3 `dry_foliage_color`, `-1` when absent (falls back to foliage color).
    pub dry_color: i64,
    pub is_swamp: bool,
}

/// Everything `biomeBlend` needs: the biome grid, the biome table and the two
/// 256×256 colour maps (`grass.png` / `foliage.png` pixels, RGBA).
pub struct BiomeView<'a> {
    /// Biome ids, `layers × biome_n × biome_n`, row-major `((ly * n) + z) * n + x`.
    /// `layers == 1` is the flat grid the through-the-harness scenarios use;
    /// the client's `buildSlice` sends `SLICE` layers, one per world y.
    pub ids: &'a [i32],
    pub biome_n: usize,
    /// Number of y layers in `ids` (at least 1).
    pub layers: usize,
    pub ox: i32,
    /// World y of layer 0 (`buildSlice`'s `oy`, `sy * 16 - SLICE_MARGIN`).
    pub oy: i32,
    pub oz: i32,
    pub table: &'a [BiomeProps],
    pub grass_map: &'a [u8],
    pub foliage_map: &'a [u8],
}

impl<'a> BiomeView<'a> {
    /// Biome id for layer 0 — the flat grid older callers use.
    #[inline]
    pub fn id_at(&self, x: i32, z: i32) -> i32 {
        self.id_at_y(x, z, self.oy)
    }

    /// `SliceWorld.getBiome(x, z, y)` (`client/js/world/slice.js`): the layer is
    /// `floor(y - oy)` clamped to `0..layers`.
    #[inline]
    pub fn id_at_y(&self, x: i32, z: i32, y: i32) -> i32 {
        let lx = x - self.ox;
        let lz = z - self.oz;
        let n = self.biome_n as i32;
        if lx < 0 || lz < 0 || lx >= n || lz >= n {
            return 1;
        }
        let layers = self.layers.max(1) as i32;
        let mut ly = y.saturating_sub(self.oy);
        if ly < 0 {
            ly = 0;
        } else if ly >= layers {
            ly = layers - 1;
        }
        let base = (ly as usize) * self.biome_n * self.biome_n;
        self.ids
            .get(base + (lz as usize) * self.biome_n + lx as usize)
            .copied()
            .unwrap_or(1)
    }

    #[inline]
    pub fn props(&self, id: i32) -> &BiomeProps {
        static FALLBACK: BiomeProps = BiomeProps {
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
        let id = id as usize;
        self.table
            .get(id)
            .or_else(|| self.table.get(1))
            .unwrap_or(&FALLBACK)
    }
}

/// One `world.tileProps` entry: block-entity properties for a single position,
/// merged into the resolved blockstate props exactly like
/// `Mesher.getModel`'s `rs.props = { ...rs.props, ...tp }`.
#[derive(Clone, Debug, PartialEq)]
pub struct TileProps {
    pub x: i32,
    pub y: i32,
    pub z: i32,
    /// Insertion-ordered, as the JS object literal is.
    pub props: Vec<(String, crate::mc_render::json::Json)>,
}

/// A model source for `buildSection`: `Mesher.getModel` in Rust.
///
/// When present, the section builder resolves each block's model through this
/// trait instead of the pre-resolved `BlockProps::model` index, so a build
/// needs no JavaScript-side state resolution.
pub trait ModelSource {
    /// The model (or weighted list) for `state` at world `(x, y, z)`.
    fn model_at(
        &self,
        state: u16,
        x: i32,
        y: i32,
        z: i32,
        world: &WorldView<'_>,
    ) -> Option<std::rc::Rc<crate::mc_render::blockstates::ModelPick>>;

    /// [`ModelSource::model_at`] with the position's tile-entity properties
    /// already merged into the props (the JS `hasTp` branch). The default
    /// ignores them, for sources that pre-resolved every position.
    fn model_at_tile(
        &self,
        state: u16,
        x: i32,
        y: i32,
        z: i32,
        world: &WorldView<'_>,
        _tile: &[(String, crate::mc_render::json::Json)],
    ) -> Option<std::rc::Rc<crate::mc_render::blockstates::ModelPick>> {
        self.model_at(state, x, y, z, world)
    }
}

pub struct SectionInput<'a> {
    pub world: &'a WorldView<'a>,
    pub props: &'a [BlockProps],
    pub fluids: &'a [FluidProps],
    pub boxes: &'a [Vec<[f64; 6]>],
    pub biome: &'a BiomeView<'a>,
    pub models: &'a [Model],
    /// When set, models are resolved from states (no `props[].model` needed).
    pub source: Option<&'a dyn ModelSource>,
    /// `world.tileProps` entries inside the section; empty in every build that
    /// has no block entities.
    pub tile_props: &'a [TileProps],
    pub section: &'a [u16],
    /// World position of the section's `(0, 0, 0)` block (`cx * 16`, …).
    pub ox: i32,
    pub oy: i32,
    pub oz: i32,
    pub smooth: bool,
    pub fancy: bool,
    pub lod: bool,
    pub water_still: [f64; 4],
    pub water_flow: [f64; 4],
    pub lava_still: [f64; 4],
    pub lava_flow: [f64; 4],
    pub water_visual_state: u16,
    /// `options.biomeBlendRadius`, 0..7 (`mesher.js` clamps it).
    pub blend_radius: u8,
}

impl<'a> SectionInput<'a> {
    #[inline]
    pub fn props_of(&self, state: u16) -> BlockProps {
        self.props.get(state as usize).copied().unwrap_or_default()
    }

    #[inline]
    pub fn fluid_of(&self, state: u16) -> FluidProps {
        self.fluids.get(state as usize).copied().unwrap_or_default()
    }

    #[inline]
    pub fn state_at(&self, x: i32, y: i32, z: i32) -> u16 {
        self.world.get_state(x, y, z)
    }

    #[inline]
    pub fn light_at(&self, x: i32, y: i32, z: i32) -> u8 {
        self.world.get_light(x, y, z)
    }

    /// The tile-entity props at `(x, y, z)`, if any. The list is section-local
    /// (the client's `buildSlice` filters it), so this is a short scan that is
    /// skipped entirely when there are no block entities.
    #[inline]
    pub fn tile_at(&self, x: i32, y: i32, z: i32) -> Option<&'a [(String, crate::mc_render::json::Json)]> {
        self.tile_props
            .iter()
            .find(|t| t.x == x && t.y == y && t.z == z)
            .map(|t| t.props.as_slice())
    }
}

/// A sink for one packed vertex: `(x, y, z, u, v, r, g, b, sky, blk,
/// animation)`, exactly the `VBuf.push10` argument list.
pub trait VertexSink {
    fn push(&mut self, v: [f64; 11]);
}

/// The five output layers `buildSection` returns.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Layer {
    Solid = 0,
    CutoutMipped = 1,
    Cutout = 2,
    Translucent = 3,
    Tripwire = 4,
}

impl Layer {
    pub const ALL: [Layer; 5] = [
        Layer::Solid,
        Layer::CutoutMipped,
        Layer::Cutout,
        Layer::Translucent,
        Layer::Tripwire,
    ];

    #[inline]
    pub fn index(self) -> usize {
        self as usize
    }
}
