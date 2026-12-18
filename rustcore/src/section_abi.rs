//! `k_section_*` — the batch ABI for `crate::mc_render::section::build_section`.
//!
//! Every input is copied out of linear memory into owned storage by a setter,
//! then `k_section_build` assembles a `SectionInput` over those copies and
//! writes the five layer buffers. Layouts and semantics are specified in
//! `rust/SECTION-ABI.md`; the driver is `tools/section-bench.mjs`.
//!
//! The module is single-threaded (wasm without threads), so the stored inputs
//! live in one `static mut` and every access goes through a raw pointer taken
//! with `core::ptr::addr_of_mut!`; no reference to the static is ever formed.

use std::collections::HashMap;
use std::rc::Rc;

use crate::mc_render::blockstates::{ModelPick, Resolver, ResolverCache, StateTable};
use crate::mc_render::json;
use crate::mc_render::mesh_queue::{Entry, MeshBuildQueue};
use crate::mc_render::mesh_service::{BuildRequest, Layers, Options, Service};
use crate::mc_render::models::{Baked, ModelStore};
use crate::mc_render::scene::{
    BiomeProps, BiomeView, BlockProps, FluidProps, Model, ModelSource, Quad, SectionInput,
    TileProps, WorldView,
};
use crate::mc_render::section::{build_section, Outputs};
use crate::mc_render::visgraph::{compute_visibility, compute_visibility_with};

/// Bytes copied for each 256x256 RGBA biome colour map.
const MAP_BYTES: usize = 256 * 256 * 4;

/// `BlockProps` wire size, see `SECTION-ABI.md`.
const PROPS_STRIDE: usize = 24;
/// `FluidProps` wire size.
const FLUID_STRIDE: usize = 4;
/// `Quad` wire size.
const QUAD_STRIDE: usize = 168;
/// `BiomeProps` wire size.
const BIOME_STRIDE: usize = 64;
/// Largest input blob copied in one call; anything bigger is refused rather
/// than aborting the wasm instance on allocation.
const MAX_INPUT_BYTES: usize = 64 << 20;
/// Largest output buffer the build will treat as valid. The caller sizes each
/// layer for the 4096-block worst case (a few MiB); a bogus capacity can then
/// only truncate output instead of fabricating a huge slice.
const MAX_LAYER_BYTES: usize = 16 << 20;

struct Stored {
    world_states: Vec<u16>,
    world_light: Vec<u8>,
    world_n: usize,
    world_ox: i32,
    world_oy: i32,
    world_oz: i32,
    light_outside: u8,
    section: Vec<u16>,
    section_ox: i32,
    section_oy: i32,
    section_oz: i32,
    props: Vec<BlockProps>,
    fluids: Vec<FluidProps>,
    boxes: Vec<Vec<[f64; 6]>>,
    models: Vec<Model>,
    tile_props: Vec<TileProps>,
    biome_ids: Vec<i32>,
    biome_n: usize,
    /// y layers in `biome_ids` (`1` for `k_section_biome`).
    biome_layers: usize,
    biome_ox: i32,
    biome_oy: i32,
    biome_oz: i32,
    biome_table: Vec<BiomeProps>,
    grass_map: Vec<u8>,
    foliage_map: Vec<u8>,
    uv: [[f64; 4]; 4],
    smooth: bool,
    fancy: bool,
    lod: bool,
    water_visual_state: u16,
    /// `options.biomeBlendRadius`, 0..7; `2` is the client default.
    blend_radius: u8,
    /// `computeVisibility` result of the last `k_section_build`, for `k_section_vis`.
    last_vis: [u8; 6],
}

impl Stored {
    const fn new() -> Self {
        Self {
            world_states: Vec::new(),
            world_light: Vec::new(),
            world_n: 0,
            world_ox: 0,
            world_oy: 0,
            world_oz: 0,
            light_outside: 0,
            section: Vec::new(),
            section_ox: 0,
            section_oy: 0,
            section_oz: 0,
            props: Vec::new(),
            fluids: Vec::new(),
            boxes: Vec::new(),
            models: Vec::new(),
            tile_props: Vec::new(),
            biome_ids: Vec::new(),
            biome_n: 0,
            biome_layers: 1,
            biome_ox: 0,
            biome_oy: 0,
            biome_oz: 0,
            biome_table: Vec::new(),
            grass_map: Vec::new(),
            foliage_map: Vec::new(),
            uv: [[0.0; 4]; 4],
            smooth: true,
            fancy: true,
            lod: false,
            water_visual_state: 0,
            blend_radius: 2,
            last_vis: [0u8; 6],
        }
    }
}

static mut STORE: Stored = Stored::new();

#[inline]
fn store() -> *mut Stored {
    core::ptr::addr_of_mut!(STORE)
}

// ------------------------------------------------------- Rust-side resolving
//
// With `k_section_states` loaded, `k_section_build` resolves every state to a
// baked model itself (`blockstates.js` `resolveState` + `Mesher.getModel`), so
// the driver no longer sends model indices per blockstate. The result is
// cached against a hash of the world window: re-building the same section
// (as the five layers do) reuses the resolves, exactly like the JS
// `stateModels` cache surviving between layers.

/// `blocks.js` `states[]`, as sent by `k_section_states`.
static mut STATES: Option<StateTable> = None;

/// Whether `k_section_build` resolves models itself. Off by default so the
/// synthetic-model scenarios keep using their `props[].model` indices.
static mut RESOLVE_ON: bool = false;

struct ResolvedSection {
    /// The world window this resolution was built from (compared element by
    /// element, cheaper than re-hashing 13,824 states every build).
    states: Vec<u16>,
    n: usize,
    ox: i32,
    oy: i32,
    oz: i32,
    table_len: usize,
    baked: usize,
    /// The tile-entity props this resolution was built from.
    tiles: Vec<TileProps>,
    /// Resolution-cache generation this window was built under.
    gen: u32,
    /// Per state, for states whose model ignores neighbours and position.
    picks: Vec<Option<Rc<ModelPick>>>,
    /// Per window position (`(y*n + z)*n + x`): a block with tile props, or a
    /// state whose model read a neighbour, resolved at that position.
    overrides: Vec<bool>,
    values: Vec<Option<Rc<ModelPick>>>,
}

static mut RESOLVED: Option<ResolvedSection> = None;

/// Stable local model table: store baked index -> index in `models`. Survives
/// section builds so a resolved `ModelPick` keeps pointing at the same quads
/// instead of being copied again for every 16³ section.
struct ModelTable {
    models: Vec<Model>,
    map: HashMap<usize, i32>,
}

static mut MODEL_TABLE: Option<ModelTable> = None;

/// `Mesher.stateModels` / `Mesher.cache` / `Mesher.dynamicStates`, kept across
/// sections exactly like the JS mesher keeps them for its lifetime.
static mut RESOLVER_CACHE: Option<ResolverCache> = None;

/// Bumped whenever the state table, model bundle or atlas changes; the
/// resolution caches are only valid for one generation.
static mut RESOLVE_GEN: u32 = 0;

/// Drops every resolution-derived cache. Called by the setters that invalidate
/// them (state table, model bundle, atlas registration).
pub(crate) fn invalidate_resolution() {
    unsafe {
        *core::ptr::addr_of_mut!(RESOLVED) = None;
        *core::ptr::addr_of_mut!(RESOLVER_CACHE) = None;
        *core::ptr::addr_of_mut!(MODEL_TABLE) = None;
        *core::ptr::addr_of_mut!(RESOLVE_GEN) += 1;
    }
}

/// `ModelSource` over a pre-resolved per-state table plus per-position
/// overrides (tile props and dynamic states).
struct PickTable<'a> {
    picks: &'a [Option<Rc<ModelPick>>],
    overrides: &'a [bool],
    values: &'a [Option<Rc<ModelPick>>],
    n: usize,
    ox: i32,
    oy: i32,
    oz: i32,
}

impl PickTable<'_> {
    #[inline]
    fn at(&self, x: i32, y: i32, z: i32) -> Option<usize> {
        let lx = x - self.ox;
        let ly = y - self.oy;
        let lz = z - self.oz;
        let n = self.n as i32;
        if lx < 0 || ly < 0 || lz < 0 || lx >= n || ly >= n || lz >= n {
            return None;
        }
        Some(((ly as usize * self.n) + lz as usize) * self.n + lx as usize)
    }

    fn pick(&self, state: u16, x: i32, y: i32, z: i32) -> Option<Rc<ModelPick>> {
        if let Some(i) = self.at(x, y, z) {
            if self.overrides.get(i).copied().unwrap_or(false) {
                return self.values.get(i).cloned().flatten();
            }
        }
        self.picks.get(state as usize).cloned().flatten()
    }
}

impl ModelSource for PickTable<'_> {
    fn model_at(
        &self,
        state: u16,
        x: i32,
        y: i32,
        z: i32,
        _world: &WorldView<'_>,
    ) -> Option<Rc<ModelPick>> {
        self.pick(state, x, y, z)
    }

    /// Tile props were already merged into the override, so the pre-resolved
    /// answer is final.
    fn model_at_tile(
        &self,
        state: u16,
        x: i32,
        y: i32,
        z: i32,
        _world: &WorldView<'_>,
        _tile: &[(String, json::Json)],
    ) -> Option<Rc<ModelPick>> {
        self.pick(state, x, y, z)
    }
}

fn baked_to_model(b: &Baked) -> Model {
    Model {
        ao: b.ao,
        variants: Vec::new(),
        quads: b
            .quads
            .iter()
            .map(|q| Quad {
                dir: q.dir,
                cull: q.cull,
                tint: q.tint,
                shade: q.shade,
                alpha: q.alpha,
                pos: q.pos,
                uv: q.uv,
                layer: 3,
            })
            .collect(),
    }
}

/// Maps a store-baked index into the stable local model table, copying the
/// baked quads only the first time this model is seen.
fn realize_index(store: &ModelStore, baked: i32, table: &mut ModelTable) -> i32 {
    if baked < 0 {
        return -1;
    }
    let b = baked as usize;
    if let Some(&local) = table.map.get(&b) {
        return local;
    }
    let model = store.baked(b).map(baked_to_model).unwrap_or_default();
    let local = table.models.len() as i32;
    table.models.push(model);
    table.map.insert(b, local);
    local
}

/// Resolves every state in the world window, plus every position that needs
/// its own answer (tile props, dynamic states).
fn build_resolved(world: &WorldView, table: &StateTable, tiles: &[TileProps]) -> ResolvedSection {
    let n = table.len().max(1);
    let side = world.n;
    let cells = side.saturating_mul(side).saturating_mul(side);
    let mut picks: Vec<Option<Rc<ModelPick>>> = vec![None; n];
    let mut overrides = vec![false; cells];
    let mut values: Vec<Option<Rc<ModelPick>>> = vec![None; cells];
    crate::models_abi::with_store(|store| {
        {
            // Reuse the previous section's state/key caches, like the JS
            // `stateModels`/`cache` maps that live for the mesher's lifetime.
            let cache = unsafe { (*core::ptr::addr_of_mut!(RESOLVER_CACHE)).take() }
                .unwrap_or_else(ResolverCache::new);
            let res = Resolver::new_cached(store, &crate::models_abi::GLOBAL_ATLAS, table, cache);
            let mut seen = vec![false; n];
            let mut dynamic = vec![false; n];
            for y in 0..side {
                for z in 0..side {
                    for x in 0..side {
                        let (wx, wy, wz) = (
                            world.ox + x as i32,
                            world.oy + y as i32,
                            world.oz + z as i32,
                        );
                        let state = world.get_state(wx, wy, wz);
                        let slot = (state as usize).min(n - 1);
                        if seen[slot] {
                            continue;
                        }
                        seen[slot] = true;
                        picks[slot] = res.model_at(state, wx, wy, wz, world);
                        dynamic[slot] = res.was_dynamic(state);
                    }
                }
            }
            // Positions whose model is not the per-state one.
            for y in 0..side {
                for z in 0..side {
                    for x in 0..side {
                        let (wx, wy, wz) = (
                            world.ox + x as i32,
                            world.oy + y as i32,
                            world.oz + z as i32,
                        );
                        let state = world.get_state(wx, wy, wz);
                        let slot = (state as usize).min(n - 1);
                        let tile = tiles
                            .iter()
                            .find(|t| t.x == wx && t.y == wy && t.z == wz)
                            .map(|t| t.props.as_slice());
                        if !dynamic[slot] && tile.is_none() {
                            continue;
                        }
                        let i = (y * side + z) * side + x;
                        overrides[i] = true;
                        values[i] = res.model_at_with(state, wx, wy, wz, world, tile);
                    }
                }
            }
            // Hand the caches back before the resolver releases the store.
            unsafe { *core::ptr::addr_of_mut!(RESOLVER_CACHE) = Some(res.take_cache()) };
        }
        // The resolver is done; rewrite store indices into the stable local
        // model table (copies only models this process has not seen yet).
        let store: &ModelStore = store;
        let models = unsafe {
            (*core::ptr::addr_of_mut!(MODEL_TABLE)).get_or_insert_with(|| ModelTable {
                models: Vec::new(),
                map: HashMap::new(),
            })
        };
        let mut rewrite = |p: &ModelPick| ModelPick {
            single: realize_index(store, p.single, models),
            multi: p
                .multi
                .iter()
                .map(|(i, w)| (realize_index(store, *i, models), *w))
                .collect(),
        };
        for p in picks.iter_mut().flatten() {
            *p = Rc::new(rewrite(p));
        }
        for p in values.iter_mut().flatten() {
            *p = Rc::new(rewrite(p));
        }
    });
    ResolvedSection {
        states: world.states.to_vec(),
        n: world.n,
        ox: world.ox,
        oy: world.oy,
        oz: world.oz,
        table_len: table.len(),
        baked: crate::models_abi::with_store(|s| s.baked_count()).unwrap_or(0),
        tiles: tiles.to_vec(),
        gen: unsafe { *core::ptr::addr_of!(RESOLVE_GEN) },
        picks,
        overrides,
        values,
    }
}

/// Whether the cached resolution still matches this build's inputs.
fn cache_is_current(
    r: &ResolvedSection,
    world: &WorldView,
    table: &StateTable,
    tiles: &[TileProps],
) -> bool {
    r.gen == unsafe { *core::ptr::addr_of!(RESOLVE_GEN) }
        && r.n == world.n
        && r.ox == world.ox
        && r.oy == world.oy
        && r.oz == world.oz
        && r.table_len == table.len()
        && r.baked == crate::models_abi::with_store(|s| s.baked_count()).unwrap_or(0)
        && r.tiles.as_slice() == tiles
        && r.states == world.states
}

/// Returns the cached resolution, rebuilding it when an input changed.
fn ensure_resolved(
    world: &WorldView,
    table: &StateTable,
    tiles: &[TileProps],
) -> *const ResolvedSection {
    unsafe {
        let current = (*core::ptr::addr_of!(RESOLVED))
            .as_ref()
            .is_some_and(|r| cache_is_current(r, world, table, tiles));
        if !current {
            *core::ptr::addr_of_mut!(RESOLVED) = Some(build_resolved(world, table, tiles));
        }
        (*core::ptr::addr_of!(RESOLVED))
            .as_ref()
            .map(|r| r as *const ResolvedSection)
            .unwrap_or(core::ptr::null())
    }
}

/// Loads `blocks.js` states: `[{"n","p","s","m","id"}, …]`, index = state id.
/// Returns `1` when parsed, `0` on malformed input (old resolution path stays).
#[no_mangle]
pub extern "C" fn k_section_states(ptr: u32, len: u32) -> u32 {
    let bytes = unsafe { copy_bytes(ptr, len as usize) };
    // Strict UTF-8: a replacement character would silently name another block.
    let parsed = core::str::from_utf8(&bytes)
        .ok()
        .and_then(|s| json::parse(s).ok())
        .map(|j| StateTable::from_json(&j));
    match parsed {
        Some(t) if !t.is_empty() => {
            // SAFETY: single-threaded; no reference to the statics is alive yet.
            unsafe {
                *core::ptr::addr_of_mut!(STATES) = Some(t);
            }
            invalidate_resolution();
            1
        }
        _ => 0,
    }
}

// ---------------------------------------------------------------- raw reads
//
// All input blocks are only byte-aligned (`mc_alloc` returns a `u8` buffer), so
// every multi-byte field is read unaligned.

#[inline]
unsafe fn u8_at(p: *const u8, off: usize) -> u8 {
    unsafe { *p.add(off) }
}

#[inline]
unsafe fn u16_at(p: *const u8, off: usize) -> u16 {
    unsafe { core::ptr::read_unaligned(p.add(off) as *const u16) }
}

#[inline]
unsafe fn i32_at(p: *const u8, off: usize) -> i32 {
    unsafe { core::ptr::read_unaligned(p.add(off) as *const i32) }
}

#[inline]
unsafe fn u32_at(p: *const u8, off: usize) -> u32 {
    unsafe { core::ptr::read_unaligned(p.add(off) as *const u32) }
}

#[inline]
unsafe fn i64_at(p: *const u8, off: usize) -> i64 {
    unsafe { core::ptr::read_unaligned(p.add(off) as *const i64) }
}

#[inline]
unsafe fn f64_at(p: *const u8, off: usize) -> f64 {
    unsafe { core::ptr::read_unaligned(p.add(off) as *const f64) }
}

/// Copies `len` bytes from `ptr`; a null pointer yields an empty vector.
unsafe fn copy_bytes(ptr: u32, len: usize) -> Vec<u8> {
    if ptr == 0 || len == 0 || len > MAX_INPUT_BYTES {
        return Vec::new();
    }
    let src = ptr as *const u8;
    let mut out = vec![0u8; len];
    unsafe { core::ptr::copy_nonoverlapping(src, out.as_mut_ptr(), len) };
    out
}

/// Copies `len` `u16`s; a null pointer yields an empty vector.
unsafe fn copy_u16(ptr: u32, len: usize) -> Vec<u16> {
    if ptr == 0 || len == 0 {
        return Vec::new();
    }
    let src = ptr as *const u8;
    let mut out = vec![0u16; len];
    for (i, slot) in out.iter_mut().enumerate() {
        *slot = unsafe { u16_at(src, i * 2) };
    }
    out
}

// --------------------------------------------------------------- setters

/// Clears every stored input.
#[no_mangle]
pub extern "C" fn k_section_begin() {
    let p = store();
    // SAFETY: wasm is single-threaded and no reference to `STORE` outlives this
    // call; every field is reset to a value the later setters expect.
    unsafe {
        let s = &mut *p;
        s.world_states.clear();
        s.world_light.clear();
        s.world_n = 0;
        s.world_ox = 0;
        s.world_oy = 0;
        s.world_oz = 0;
        s.light_outside = 0;
        s.section_ox = 0;
        s.section_oy = 0;
        s.section_oz = 0;
        s.section.clear();
        s.props.clear();
        s.fluids.clear();
        s.boxes.clear();
        s.models.clear();
        s.tile_props.clear();
        s.biome_ids.clear();
        s.biome_n = 0;
        s.biome_layers = 1;
        s.biome_ox = 0;
        s.biome_oy = 0;
        s.biome_oz = 0;
        s.biome_table.clear();
        s.grass_map.clear();
        s.foliage_map.clear();
        s.uv = [[0.0; 4]; 4];
        s.smooth = true;
        s.fancy = true;
        s.lod = false;
        s.water_visual_state = 0;
        s.blend_radius = 2;
        s.last_vis = [0u8; 6];
    }
}

/// Cubic window of `n³` states and `n³` lights.
#[no_mangle]
pub extern "C" fn k_section_world(
    states: u32,
    light: u32,
    n: u32,
    ox: i32,
    oy: i32,
    oz: i32,
    light_outside: u32,
) {
    let p = store();
    let n = n as usize;
    let len = match n.checked_mul(n).and_then(|v| v.checked_mul(n)) {
        Some(v) => v,
        None => return,
    };
    let s_states = unsafe { copy_u16(states, len) };
    let s_light = unsafe { copy_bytes(light, len) };
    // SAFETY: single-threaded; the copies above are complete before the store.
    unsafe {
        let s = &mut *p;
        s.world_states = s_states;
        s.world_light = s_light;
        s.world_n = n;
        s.world_ox = ox;
        s.world_oy = oy;
        s.world_oz = oz;
        s.light_outside = light_outside as u8;
    }
}

/// The section's own 4096 states (`(y << 8) | (z << 4) | x`).
#[no_mangle]
pub extern "C" fn k_section_section(states: u32) {
    let copy = unsafe { copy_u16(states, crate::mc_render::scene::SECTION_VOLUME) };
    let p = store();
    // SAFETY: single-threaded; `copy` is owned and complete.
    unsafe {
        (*p).section = copy;
    }
}

/// World position of the section's `(0, 0, 0)` block.
#[no_mangle]
pub extern "C" fn k_section_origin(ox: i32, oy: i32, oz: i32) {
    let p = store();
    // SAFETY: single-threaded scalar stores.
    unsafe {
        let s = &mut *p;
        s.section_ox = ox;
        s.section_oy = oy;
        s.section_oz = oz;
    }
}

/// `count` packed `BlockProps` entries.
#[no_mangle]
pub extern "C" fn k_section_props(ptr: u32, count: u32) {
    let count = count as usize;
    let mut props = Vec::with_capacity(count);
    if ptr != 0 && count != 0 {
        let base = ptr as *const u8;
        for i in 0..count {
            // SAFETY: the caller guarantees `count * 24` readable bytes.
            unsafe {
                let b = base.add(i * PROPS_STRIDE);
                let f0 = u8_at(b, 0);
                let f1 = u8_at(b, 1);
                props.push(BlockProps {
                    opaque: f0 & 1 != 0,
                    translucent: f0 & 2 != 0,
                    is_liquid: f0 & 4 != 0,
                    is_leaves: f0 & 8 != 0,
                    use_neighbor_brightness: f0 & 16 != 0,
                    view_blocking: f0 & 32 != 0,
                    is_pane: f0 & 64 != 0,
                    has_model: f0 & 128 != 0,
                    bounding_box_block: f1 & 1 != 0,
                    model_offset: f1 & 2 != 0,
                    glass_like: f1 & 4 != 0,
                    is_glass: f1 & 16 != 0,
                    lod_skip: f1 & 8 != 0,
                    tint_y_minus_one: f1 & 32 != 0,
                    same_state_cull: f1 & 64 != 0,
                    opaque_light: f1 & 128 != 0,
                    face_mask: u8_at(b, 21),
                    render_layer: u8_at(b, 2),
                    offset_type: u8_at(b, 3),
                    model: i32_at(b, 4),
                    name_id: u16_at(b, 8),
                    filter_light: u8_at(b, 10),
                    emit_light: u8_at(b, 11),
                    ao_light: f64_at(b, 12),
                    // Bytes 20..22: the `tintFor` classification, the state
                    // property its stem/redstone cases read, and the pane
                    // connection mask `shouldRenderFace` needs. 23 is padding.
                    tint_kind: u8_at(b, 20),
                    pane_dirs: 0,
                    tint_prop: u8_at(b, 22),
                    // Filled by `k_section_offsets`; 0 keeps the old table.
                    native_offset: 0,
                    offset_horizontal: 0.25,
                    offset_vertical: 0.2,
                });
            }
        }
    }
    let p = store();
    // SAFETY: single-threaded; `props` is owned.
    unsafe {
        (*p).props = props;
    }
}

/// Per-state native model-offset policy, 9 bytes each: `u8` kind (0 = no
/// policy, use the `BlockProps.offset_type` table; 1 = XZ, 2 = XYZ), then an
/// `f32` horizontal and an `f32` vertical amplitude, both unaligned.
///
/// The client builds it from `nativeModelOffset`'s extracted policy and calls
/// it after [`k_section_props`]; `k_section_begin` clears it with the props.
#[no_mangle]
pub extern "C" fn k_section_offsets(ptr: u32, count: u32) {
    if ptr == 0 || count == 0 {
        return;
    }
    let p = store();
    // SAFETY: single-threaded; the caller guarantees `count * 9` readable
    // bytes, and the loop only reads its own `props` after writing it.
    unsafe {
        let s = &mut *p;
        let base = ptr as *const u8;
        let n = (count as usize).min(s.props.len());
        for i in 0..n {
            let b = base.add(i * 9);
            let kind = u8_at(b, 0);
            let horizontal = core::ptr::read_unaligned(b.add(1) as *const f32);
            let vertical = core::ptr::read_unaligned(b.add(5) as *const f32);
            let props = &mut s.props[i];
            props.native_offset = kind;
            props.offset_horizontal = horizontal;
            props.offset_vertical = vertical;
        }
    }
}

/// `world.tileProps`, as `[[x, y, z, {"contents":"poppy"}], …]`.
///
/// Only meaningful with `k_section_resolve(1)`: the props are merged into the
/// resolved blockstate props before baking (`Mesher.getModel`'s `hasTp`
/// branch). Cleared by `k_section_begin`. Returns `1` when the JSON is an
/// array, `0` on malformed input (the build then runs without tile props).
#[no_mangle]
pub extern "C" fn k_section_tile_props(ptr: u32, len: u32) -> u32 {
    let bytes = unsafe { copy_bytes(ptr, len as usize) };
    let parsed = core::str::from_utf8(&bytes)
        .ok()
        .and_then(|s| json::parse(s).ok());
    let rows = match parsed {
        Some(json::Json::Arr(rows)) => rows,
        _ => return 0,
    };
    let mut out = Vec::with_capacity(rows.len());
    for row in rows {
        let Some(a) = row.as_array() else { continue };
        if a.len() < 4 {
            continue;
        }
        let (Some(x), Some(y), Some(z)) = (a[0].as_f64(), a[1].as_f64(), a[2].as_f64()) else {
            continue;
        };
        let props = match &a[3] {
            json::Json::Obj(pairs) => pairs.clone(),
            _ => continue,
        };
        out.push(TileProps {
            x: x as i32,
            y: y as i32,
            z: z as i32,
            props,
        });
    }
    // Stable order: the resolved-section cache compares this list directly.
    out.sort_by_key(|t| (t.x, t.y, t.z));
    let p = store();
    // SAFETY: single-threaded; `out` is owned.
    unsafe {
        (*p).tile_props = out;
    }
    1
}

/// `count` packed `FluidProps` entries.
#[no_mangle]
pub extern "C" fn k_section_fluids(ptr: u32, count: u32) {
    let count = count as usize;
    let mut fluids = Vec::with_capacity(count);
    if ptr != 0 && count != 0 {
        let base = ptr as *const u8;
        for i in 0..count {
            // SAFETY: the caller guarantees `count * 4` readable bytes.
            unsafe {
                let b = base.add(i * FLUID_STRIDE);
                fluids.push(FluidProps {
                    is_fluid: u8_at(b, 0) != 0,
                    is_lava: u8_at(b, 1) != 0,
                    level: u8_at(b, 2),
                });
            }
        }
    }
    let p = store();
    // SAFETY: single-threaded; `fluids` is owned.
    unsafe {
        (*p).fluids = fluids;
    }
}

/// Per-state collision boxes: `counts[i]` boxes for state `i`, stored at
/// `offsets[i]` (in `f64`s) inside the `boxes_len`-`f64` array at `boxes`, 6
/// `f64` each. An entry that would read past `boxes_len` is left empty.
#[no_mangle]
pub extern "C" fn k_section_boxes(counts: u32, offsets: u32, boxes: u32, boxes_len: u32) {
    let boxes_len = boxes_len as usize;
    let mut out: Vec<Vec<[f64; 6]>> = Vec::new();
    if counts != 0 && offsets != 0 && boxes != 0 {
        // The state count is whatever the props table holds; `counts`/`offsets`
        // must describe that many entries.
        let n = unsafe { (*store()).props.len() };
        let counts_p = counts as *const u8;
        let offsets_p = offsets as *const u8;
        let boxes_p = boxes as *const u8;
        out.reserve(n);
        for i in 0..n {
            // SAFETY: the caller guarantees `n` bytes at `counts`, `n * u32` at
            // `offsets` and that every offset/length pair is in range of
            // `boxes`; a bad pair would still not be read past the caller's
            // buffer because only `count` entries per state are copied.
            let (count, off) = unsafe {
                (
                    u8_at(counts_p, i) as usize,
                    u32_at(offsets_p, i * 4) as usize,
                )
            };
            // Never read outside the caller's box array.
            if off
                .checked_add(count.saturating_mul(6))
                .is_none_or(|end| end > boxes_len)
            {
                out.push(Vec::new());
                continue;
            }
            let mut list = Vec::with_capacity(count);
            for k in 0..count {
                let mut b = [0.0f64; 6];
                // SAFETY: `off + k * 6 + 5` is within the box array by contract.
                unsafe {
                    let base = boxes_p.add((off + k * 6) * 8);
                    for (j, slot) in b.iter_mut().enumerate() {
                        *slot = f64_at(base, j * 8);
                    }
                }
                list.push(b);
            }
            out.push(list);
        }
    }
    let p = store();
    // SAFETY: single-threaded; `out` is owned.
    unsafe {
        (*p).boxes = out;
    }
}

/// One baked model: `nquads` packed quads at `quads`, plus its `ao` flag.
#[no_mangle]
pub extern "C" fn k_section_model(index: u32, quads: u32, nquads: u32, ao: u32) {
    let index = index as usize;
    let nquads = nquads as usize;
    let mut model = Model {
        quads: Vec::with_capacity(nquads),
        ao: ao != 0,
        variants: Vec::new(),
    };
    if quads != 0 && nquads != 0 {
        let base = quads as *const u8;
        for i in 0..nquads {
            // SAFETY: the caller guarantees `nquads * 168` readable bytes.
            unsafe {
                let q = base.add(i * QUAD_STRIDE);
                let flags = u8_at(q, 3);
                let mut pos = [0.0f64; 12];
                let mut uv = [0.0f64; 8];
                for (j, slot) in pos.iter_mut().enumerate() {
                    *slot = f64_at(q, 8 + j * 8);
                }
                for (j, slot) in uv.iter_mut().enumerate() {
                    *slot = f64_at(q, 104 + j * 8);
                }
                let layer_code = (flags >> 2) & 3;
                model.quads.push(Quad {
                    dir: u8_at(q, 0),
                    cull: u8_at(q, 1) as i8,
                    tint: u8_at(q, 2) as i8,
                    shade: flags & 1 != 0,
                    alpha: flags & 2 != 0,
                    pos,
                    uv,
                    layer: if layer_code <= 2 { layer_code } else { 3 },
                });
            }
        }
    }
    let p = store();
    // SAFETY: single-threaded; the slot is grown with default models first.
    unsafe {
        let models = &mut (*p).models;
        if models.len() <= index {
            models.resize_with(index + 1, Model::default);
        }
        models[index] = model;
    }
}

/// Weighted variant model: model `index` picks one of `count` variant model
/// indices (`variants`: i32, `weights`: u32) by `positionRandom(x, y, z) >> 16`,
/// matching `Mesher263._pick`. Used by our JS-baked model table.
#[no_mangle]
pub extern "C" fn k_section_model_multi(index: u32, variants: u32, weights: u32, count: u32) {
    let count = count as usize;
    let mut list = Vec::with_capacity(count);
    if count != 0 && variants != 0 && weights != 0 {
        let vp = variants as *const u8;
        let wp = weights as *const u8;
        for i in 0..count {
            // SAFETY: the caller guarantees `count` i32/u32 entries.
            unsafe {
                let mi = i32_at(vp, i * 4);
                let w = u32_at(wp, i * 4);
                list.push((mi, w));
            }
        }
    }
    let p = store();
    // SAFETY: single-threaded; grows like k_section_model.
    unsafe {
        let models = &mut (*p).models;
        let index = index as usize;
        if models.len() <= index {
            models.resize_with(index + 1, Model::default);
        }
        models[index] = Model {
            quads: Vec::new(),
            ao: true,
            variants: list,
        };
    }
}

/// Flat biome grid (one layer, `oy = 0`), biome table and the two 256x256 RGBA
/// colour maps. `k_section_biome_layers` is the layered variant the live client
/// uses.
#[allow(clippy::too_many_arguments)]
#[no_mangle]
pub extern "C" fn k_section_biome(
    ids: u32,
    n: u32,
    ox: i32,
    oz: i32,
    table: u32,
    table_count: u32,
    grass_map: u32,
    foliage_map: u32,
) {
    // Flat grid: one layer at world y 0, exactly the pre-layers behaviour.
    store_biome(
        ids,
        n,
        1,
        ox,
        0,
        oz,
        table,
        table_count,
        grass_map,
        foliage_map,
    );
}

/// Layered biome grid: `client/js/world/slice.js` `buildSlice` fills
/// `SLICE × biomeSize × biomeSize` ids, one layer per world y.
#[allow(clippy::too_many_arguments)]
#[no_mangle]
pub extern "C" fn k_section_biome_layers(
    ids: u32,
    n: u32,
    layers: u32,
    ox: i32,
    oy: i32,
    oz: i32,
    table: u32,
    table_count: u32,
    grass_map: u32,
    foliage_map: u32,
) {
    store_biome(
        ids,
        n,
        layers,
        ox,
        oy,
        oz,
        table,
        table_count,
        grass_map,
        foliage_map,
    );
}

/// Reads `count` packed 56-byte `BiomeProps` rows.
///
/// # Safety
/// `table` must point to `count * BIOME_STRIDE` readable bytes, or be 0.
unsafe fn read_biome_table(table: u32, count: u32) -> Vec<BiomeProps> {
    let mut out = Vec::with_capacity(count as usize);
    if table == 0 || count == 0 {
        return out;
    }
    let base = table as *const u8;
    for i in 0..count as usize {
        // SAFETY: the caller guarantees `count * 56` readable bytes.
        unsafe {
            let b = base.add(i * BIOME_STRIDE);
            out.push(BiomeProps {
                temperature: f64_at(b, 0),
                rainfall: f64_at(b, 8),
                grass_color: i64_at(b, 16),
                foliage_color: i64_at(b, 24),
                water_color: i64_at(b, 32),
                water_biome: -1,
                // 26.3 dry foliage colour (see docs/mesher26-wasm263.md).
                dry_color: i64_at(b, 40),
                grass_modifier: u8_at(b, 48),
                is_swamp: u8_at(b, 49) != 0,
            });
        }
    }
    out
}

#[allow(clippy::too_many_arguments)]
fn store_biome(
    ids: u32,
    n: u32,
    layers: u32,
    ox: i32,
    oy: i32,
    oz: i32,
    table: u32,
    table_count: u32,
    grass_map: u32,
    foliage_map: u32,
) {
    let n = n as usize;
    let layers = (layers as usize).max(1);
    let len = match n.checked_mul(n).and_then(|v| v.checked_mul(layers)) {
        Some(v) => v,
        None => return,
    };
    let mut id_list = Vec::with_capacity(len);
    if ids != 0 && len != 0 {
        let base = ids as *const u8;
        for i in 0..len {
            // SAFETY: the caller guarantees `n * n * layers` readable `i32`s.
            id_list.push(unsafe { i32_at(base, i * 4) });
        }
    }
    // SAFETY: the caller guarantees `table_count * 56` readable bytes.
    let biome_table = unsafe { read_biome_table(table, table_count) };
    let grass = unsafe { copy_bytes(grass_map, MAP_BYTES) };
    let foliage = unsafe { copy_bytes(foliage_map, MAP_BYTES) };
    let p = store();
    // SAFETY: single-threaded; every copy above is owned.
    unsafe {
        let s = &mut *p;
        s.biome_ids = id_list;
        s.biome_n = n;
        s.biome_layers = layers;
        s.biome_ox = ox;
        s.biome_oy = oy;
        s.biome_oz = oz;
        s.biome_table = biome_table;
        s.grass_map = grass;
        s.foliage_map = foliage;
    }
}

/// `options.biomeBlendRadius` (`mesher.js` clamps it to `0..7`). The default is
/// 2, which every existing scenario keeps using.
#[no_mangle]
pub extern "C" fn k_section_blend_radius(radius: u32) {
    // SAFETY: single-threaded scalar store.
    unsafe {
        (*store()).blend_radius = radius.min(7) as u8;
    }
}

/// Writes the 6 `computeVisibility` bytes of the most recent `k_section_build`
/// (`buildSection` returns them as `vis`). All zero before the first build.
#[no_mangle]
pub extern "C" fn k_section_vis(out: u32) {
    if out == 0 {
        return;
    }
    // SAFETY: the caller guarantees 6 writable bytes.
    unsafe {
        let vis = (*store()).last_vis;
        core::ptr::copy_nonoverlapping(vis.as_ptr(), out as *mut u8, 6);
    }
}

/// Static biome data: the 256-row table and the two 256x256 RGBA colormaps.
/// The live adapter uploads this once, after its single `k_section_begin`, and
/// again after `serverBiomes` — never per build. `k_section_begin` clears it
/// like every other input, so a caller that resets per section must re-upload.
#[no_mangle]
pub extern "C" fn k_section_biome_static(
    table: u32,
    table_count: u32,
    grass_map: u32,
    foliage_map: u32,
) {
    // SAFETY: the caller guarantees `table_count * 56` readable bytes.
    let biome_table = unsafe { read_biome_table(table, table_count) };
    let grass = unsafe { copy_bytes(grass_map, MAP_BYTES) };
    let foliage = unsafe { copy_bytes(foliage_map, MAP_BYTES) };
    let p = store();
    // SAFETY: single-threaded; the copies above are owned.
    unsafe {
        let s = &mut *p;
        s.biome_table = biome_table;
        s.grass_map = grass;
        s.foliage_map = foliage;
    }
}

/// Layered biome grid with 8-bit ids (the client slice stores `Uint8Array`).
/// Leaves the table/colormaps from [`k_section_biome_static`] in place.
#[no_mangle]
pub extern "C" fn k_section_biome_ids8(ids: u32, n: u32, layers: u32, ox: i32, oy: i32, oz: i32) {
    let n = n as usize;
    let layers = (layers as usize).max(1);
    let len = match n.checked_mul(n).and_then(|v| v.checked_mul(layers)) {
        Some(v) => v,
        None => return,
    };
    let mut id_list = vec![0i32; len];
    if ids != 0 && len != 0 {
        let base = ids as *const u8;
        for (i, slot) in id_list.iter_mut().enumerate() {
            // SAFETY: the caller guarantees `len` readable bytes.
            *slot = i32::from(unsafe { u8_at(base, i) });
        }
    }
    let p = store();
    // SAFETY: single-threaded; `id_list` is owned.
    unsafe {
        let s = &mut *p;
        s.biome_ids = id_list;
        s.biome_n = n;
        s.biome_layers = layers;
        s.biome_ox = ox;
        s.biome_oy = oy;
        s.biome_oz = oz;
    }
}

/// `kind`: 0 water still, 1 water flow, 2 lava still, 3 lava flow.
#[no_mangle]
pub extern "C" fn k_section_uv(kind: u32, ptr: u32) {
    let kind = kind as usize;
    if kind >= 4 || ptr == 0 {
        return;
    }
    let base = ptr as *const u8;
    let mut rect = [0.0f64; 4];
    for (i, slot) in rect.iter_mut().enumerate() {
        // SAFETY: the caller guarantees 4 readable `f64`s.
        *slot = unsafe { f64_at(base, i * 8) };
    }
    let p = store();
    // SAFETY: single-threaded; `kind` was bounds-checked.
    unsafe {
        (*p).uv[kind] = rect;
    }
}

/// Mesher options: `smooth`, `fancy`, `lod` and the water visual state id.
#[no_mangle]
pub extern "C" fn k_section_options(smooth: u32, fancy: u32, lod: u32, water_visual: u32) {
    let p = store();
    // SAFETY: single-threaded scalar stores.
    unsafe {
        let s = &mut *p;
        s.smooth = smooth != 0;
        s.fancy = fancy != 0;
        s.lod = lod != 0;
        s.water_visual_state = water_visual as u16;
    }
}

/// Builds the stored section into `bufs`: the `Mesher.buildSection` body for
/// one section, shared by `k_section_build` and the mesh-service build path.
/// Returns each layer's byte length (in `Layer` order) and the section's
/// `computeVisibility` result, which a worker `built` message carries.
///
/// # Safety
/// `bufs` must be writable for their full length and the stored world, props,
/// fluids, biome and section arrays must have been set by their setters.
unsafe fn build_stored(s: &Stored, bufs: [&mut [u8]; 5]) -> ([usize; 5], [u8; 6]) {
    let world = WorldView {
        states: &s.world_states,
        light: &s.world_light,
        n: s.world_n,
        ox: s.world_ox,
        oy: s.world_oy,
        oz: s.world_oz,
        light_outside: s.light_outside,
    };
    let biome = BiomeView {
        ids: &s.biome_ids,
        biome_n: s.biome_n,
        layers: s.biome_layers,
        ox: s.biome_ox,
        oy: s.biome_oy,
        oz: s.biome_oz,
        table: &s.biome_table,
        grass_map: &s.grass_map,
        foliage_map: &s.foliage_map,
    };
    // Rust-side model resolution when the state table is loaded.
    let resolve_on = unsafe { *core::ptr::addr_of!(RESOLVE_ON) };
    let resolved = unsafe { &*core::ptr::addr_of!(STATES) }
        .as_ref()
        .filter(|_| resolve_on)
        .map(|table| ensure_resolved(&world, table, &s.tile_props))
        .filter(|p| !p.is_null());
    let (models_slice, source): (&[Model], Option<PickTable<'_>>) = match resolved {
        // SAFETY: the cache is only mutated while no `PickTable` is alive:
        // `ensure_resolved` ran above and the next build re-checks the hash.
        Some(p) => {
            let r = unsafe { &*p };
            let models: &[Model] = unsafe {
                (*core::ptr::addr_of!(MODEL_TABLE))
                    .as_ref()
                    .map(|t| t.models.as_slice())
                    .unwrap_or(&[])
            };
            (
                models,
                Some(PickTable {
                    picks: &r.picks,
                    overrides: &r.overrides,
                    values: &r.values,
                    n: r.n,
                    ox: r.ox,
                    oy: r.oy,
                    oz: r.oz,
                }),
            )
        }
        None => (&s.models, None),
    };
    let input = SectionInput {
        world: &world,
        props: &s.props,
        fluids: &s.fluids,
        boxes: &s.boxes,
        biome: &biome,
        models: models_slice,
        source: source.as_ref().map(|t| t as &dyn ModelSource),
        tile_props: &s.tile_props,
        section: &s.section,
        ox: s.section_ox,
        oy: s.section_oy,
        oz: s.section_oz,
        smooth: s.smooth,
        fancy: s.fancy,
        lod: s.lod,
        water_still: s.uv[0],
        water_flow: s.uv[1],
        lava_still: s.uv[2],
        lava_flow: s.uv[3],
        water_visual_state: s.water_visual_state,
        blend_radius: s.blend_radius,
    };
    // `buildSection` returns `vis: computeVisibility(blocksArr, options.fancy)`.
    let vis = compute_visibility(&s.section, &s.props, s.fancy);
    let mut out = Outputs { bufs };
    (build_section(&input, &mut out), vis)
}

/// Builds the stored section into the five caller buffers.
///
/// `out_ptrs`, `out_caps` and `out_lens` each point at five `u32`s; `out_lens`
/// receives the byte length written per layer. Returns the total size.
#[no_mangle]
pub extern "C" fn k_section_build(out_ptrs: u32, out_caps: u32, out_lens: u32) -> u32 {
    if out_ptrs == 0 || out_caps == 0 || out_lens == 0 {
        return 0;
    }
    let ptr_base = out_ptrs as *const u8;
    let cap_base = out_caps as *const u8;
    let lens_p = out_lens as *mut u8;
    let p = store();

    // SAFETY: the caller guarantees 5 readable `u32`s at each input pointer and
    // 5 writable `u32`s at `out_lens`; each output pointer/capacity pair must
    // describe that many writable bytes (the harness allocates the worst case).
    unsafe {
        let s = &*p;
        let layer = |i: usize| -> &mut [u8] {
            let cap = (u32_at(cap_base, i * 4) as usize).min(MAX_LAYER_BYTES);
            core::slice::from_raw_parts_mut(u32_at(ptr_base, i * 4) as *mut u8, cap)
        };
        let bufs: [&mut [u8]; 5] = [layer(0), layer(1), layer(2), layer(3), layer(4)];
        let (lens, vis) = build_stored(s, bufs);
        (*p).last_vis = vis;
        let mut total = 0u32;
        for (i, len) in lens.iter().enumerate() {
            let clamped = u32::try_from(*len).unwrap_or(u32::MAX);
            core::ptr::write_unaligned(lens_p.add(i * 4) as *mut u32, clamped);
            total = total.saturating_add(clamped);
        }
        total
    }
}

/// Vertices the last `k_section_build` could not write because a layer buffer
/// was too small. Non-zero means the section is truncated and the JS driver
/// must rebuild it with the growing `VBuf` mesher instead of drawing holes.
#[no_mangle]
pub extern "C" fn k_section_dropped() -> u32 {
    u32::try_from(crate::mc_render::section::DROPPED_VERTICES.load(core::sync::atomic::Ordering::Relaxed))
        .unwrap_or(u32::MAX)
}

/// Enables (`1`) or disables (`0`) Rust-side model resolution. Resolution also
/// needs `k_section_states` to have been loaded successfully.
#[no_mangle]
pub extern "C" fn k_section_resolve(on: u32) {
    // SAFETY: single-threaded scalar write.
    unsafe {
        *core::ptr::addr_of_mut!(RESOLVE_ON) = on != 0;
    }
}

// ------------------------------------------------------- mesh-service layer
//
// The ported `MeshService` / `MeshPool` / `MeshBuildQueue` behind the harness
// `tools/mesh-service-bench.mjs`. Messages are JSON with the JS field names and
// the reply is exactly `Reply::to_json`. Host behaviour stays in JS: Workers,
// `setTimeout`, `Date.now` (so `ms` is a parameter) and buffer transfer.

static mut SERVICE: Option<Service> = None;
static mut QUEUE: Option<MeshBuildQueue> = None;

/// Entry stride for the queue ABI: `key: i64`, `cx`/`sy`/`cz`: `i32`, 4 pad.
const ENTRY_STRIDE: usize = 24;

#[inline]
fn service() -> *mut Service {
    let slot = core::ptr::addr_of_mut!(SERVICE);
    // SAFETY: single-threaded wasm; only this module touches the slot.
    unsafe {
        if (*slot).is_none() {
            *slot = Some(Service::new());
        }
        match &mut *slot {
            Some(s) => s as *mut Service,
            None => core::ptr::null_mut(),
        }
    }
}

fn parse_options(o: &json::Json) -> Options {
    let mut out = Options::default();
    if let Some(v) = o.get("fancy").and_then(|v| v.as_bool()) {
        out.fancy = Some(v);
    }
    if let Some(v) = o.get("smooth").and_then(|v| v.as_f64()) {
        out.smooth = Some(v as u8);
    }
    if let Some(v) = o.get("alt").and_then(|v| v.as_bool()) {
        out.alt = Some(v);
    }
    if let Some(v) = o.get("biomeBlendRadius").and_then(|v| v.as_f64()) {
        out.biome_blend_radius = Some(v as u8);
    }
    if let Some(v) = o.get("lodFastLeaves").and_then(|v| v.as_bool()) {
        out.lod_fast_leaves = Some(v);
    }
    out
}

unsafe fn read_entry(ptr: u32) -> Entry {
    let b = ptr as *const u8;
    unsafe {
        Entry {
            key: i64_at(b, 0),
            cx: i32_at(b, 8),
            sy: i32_at(b, 12),
            cz: i32_at(b, 16),
        }
    }
}

unsafe fn read_entries(ptr: u32, count: usize) -> Vec<Entry> {
    let mut out = Vec::new();
    if ptr == 0 {
        return out;
    }
    for i in 0..count.min(1 << 16) {
        out.push(unsafe { read_entry(ptr + (i * ENTRY_STRIDE) as u32) });
    }
    out
}

unsafe fn write_entry(ptr: u32, e: &Entry) {
    let b = ptr as *mut u8;
    unsafe {
        core::ptr::write_unaligned(b as *mut i64, e.key);
        core::ptr::write_unaligned(b.add(8) as *mut i32, e.cx);
        core::ptr::write_unaligned(b.add(12) as *mut i32, e.sy);
        core::ptr::write_unaligned(b.add(16) as *mut i32, e.cz);
    }
}

/// Drops the service and queue state, like a freshly created worker.
#[no_mangle]
pub extern "C" fn k_mesh_reset() {
    // SAFETY: single-threaded; the old values are dropped in place.
    unsafe {
        *core::ptr::addr_of_mut!(SERVICE) = None;
        *core::ptr::addr_of_mut!(QUEUE) = None;
    }
}

/// `MeshService.handle(msg)`: `in_ptr`/`in_len` hold the JSON message and
/// `out_ptr`/`out_cap` receive the reply JSON, if any.
///
/// A `build` message builds the section the caller just uploaded (the analogue
/// of the slice the JS message carries) into `out_ptrs`/`out_lens`. Returns 0
/// for "no reply", otherwise the reply's JSON byte length (0 on malformed
/// input, so a bad message can never be mistaken for a reply).
#[no_mangle]
#[allow(clippy::too_many_arguments)]
pub extern "C" fn k_mesh_message(
    in_ptr: u32,
    in_len: u32,
    out_ptr: u32,
    out_cap: u32,
    out_ptrs: u32,
    out_caps: u32,
    out_lens: u32,
    ms: u32,
) -> u32 {
    // SAFETY: `copy_bytes` bounds-checks the length and the null pointer.
    let bytes = unsafe { copy_bytes(in_ptr, in_len as usize) };
    let parsed = core::str::from_utf8(&bytes)
        .ok()
        .and_then(|s| json::parse(s).ok());
    let Some(msg) = parsed else { return 0 };
    let kind = msg.get("type").and_then(|t| t.as_str()).unwrap_or("");
    let svc = service();
    if svc.is_null() {
        return 0;
    }
    // The live options drive the stored build flags, so an `options` message
    // changes the next build exactly like `Object.assign` in the JS.
    let opts = unsafe { (*svc).options() };
    let reply = unsafe {
        match kind {
            // `init` replies `{type:'ready'}` and applies a pending `options`.
            "init" => Some((*svc).handle_init(None)),
            "options" => {
                if let Some(o) = msg.get("options") {
                    (*svc).handle_options(&parse_options(o));
                }
                None
            }
            // `serverBiomes` has no reply and no Rust-side effect: biomes reach
            // the build through `k_section_biome`.
            "serverBiomes" => None,
            "build" => {
                let req = BuildRequest {
                    x: msg.get("x").and_then(|v| v.as_f64()).unwrap_or(0.0) as i32,
                    y: msg.get("y").and_then(|v| v.as_f64()).unwrap_or(0.0) as i32,
                    z: msg.get("z").and_then(|v| v.as_f64()).unwrap_or(0.0) as i32,
                    gen: msg.get("gen").and_then(|v| v.as_f64()).unwrap_or(0.0) as u32,
                    token: msg.get("token").and_then(|v| v.as_f64()).unwrap_or(0.0) as u32,
                    lod: msg.get("lod").and_then(|v| v.as_bool()).unwrap_or(false),
                };
                let mut build = |req: &BuildRequest| -> Option<Layers> {
                    let p = store();
                    // SAFETY: the caller uploaded this build's slice and sized
                    // the five output buffers for the worst case.
                    let s = &mut *p;
                    // `buildSection` returns null when `getSectionBlocks()` is
                    // null, i.e. when every block in the section is air; the
                    // service turns that into an `{empty:true}` reply.
                    if s.section.iter().all(|&v| v == 0) {
                        // No layers written: report five empty ones so the
                        // caller never reads a previous build's lengths.
                        if out_lens != 0 {
                            for i in 0..5usize {
                                core::ptr::write_unaligned(
                                    (out_lens as *mut u8).add(i * 4) as *mut u32,
                                    0,
                                );
                            }
                        }
                        return None;
                    }
                    s.lod = req.lod;
                    if let Some(f) = opts.fancy {
                        s.fancy = f;
                    }
                    if let Some(sm) = opts.smooth {
                        s.smooth = sm != 0;
                    }
                    let layer = |i: usize| -> &mut [u8] {
                        let cap =
                            (u32_at(out_caps as *const u8, i * 4) as usize).min(MAX_LAYER_BYTES);
                        core::slice::from_raw_parts_mut(
                            u32_at(out_ptrs as *const u8, i * 4) as *mut u8,
                            cap,
                        )
                    };
                    let bufs: [&mut [u8]; 5] = [layer(0), layer(1), layer(2), layer(3), layer(4)];
                    let (lens, vis) = build_stored(s, bufs);
                    if out_lens != 0 {
                        for (i, len) in lens.iter().enumerate() {
                            core::ptr::write_unaligned(
                                (out_lens as *mut u8).add(i * 4) as *mut u32,
                                *len as u32,
                            );
                        }
                    }
                    Some(Layers {
                        solid: lens[0],
                        cutout_mipped: lens[1],
                        cutout: lens[2],
                        translucent: lens[3],
                        tripwire: lens[4],
                        vis,
                        lod: s.lod,
                    })
                };
                (*svc).handle_build(&req, ms, &mut build)
            }
            _ => None,
        }
    };
    let Some(r) = reply else { return 0 };
    let text = r.to_json();
    let n = text.len().min(out_cap as usize);
    if n > 0 {
        // SAFETY: the caller guarantees `out_cap` writable bytes at `out_ptr`.
        unsafe { core::ptr::copy_nonoverlapping(text.as_ptr(), out_ptr as *mut u8, n) };
    }
    n as u32
}

/// `computeVisibility(blocksArr, fancyLeaves)` from `client/js/render/visgraph.js`.
///
/// `blocks` points at the 4096 `u16` section states, `flags` at `flags_len`
/// per-state bytes (bit 0 blocks vision, bit 1 is leaves), `out` at 6 writable
/// bytes. Returns 1 when it wrote the mask, 0 on a null pointer.
/// Alias under the name the porting task uses (`k_visgraph_build`).
#[no_mangle]
pub extern "C" fn k_visgraph_build(
    blocks: u32,
    flags: u32,
    flags_len: u32,
    fancy_leaves: u32,
    out: u32,
) -> u32 {
    k_vis_build(blocks, flags, flags_len, fancy_leaves, out)
}

#[no_mangle]
pub extern "C" fn k_vis_build(
    blocks: u32,
    flags: u32,
    flags_len: u32,
    fancy_leaves: u32,
    out: u32,
) -> u32 {
    if blocks == 0 || out == 0 {
        return 0;
    }
    // SAFETY: the caller guarantees 4096 readable `u16`s at `blocks`.
    let states = unsafe {
        core::slice::from_raw_parts(blocks as *const u16, crate::mc_render::mesher::SECTION_VOLUME)
    };
    let flag_bytes: &[u8] = if flags == 0 || flags_len == 0 {
        &[]
    } else {
        // SAFETY: the caller guarantees `flags_len` readable bytes at `flags`.
        unsafe { core::slice::from_raw_parts(flags as *const u8, flags_len as usize) }
    };
    let fancy = fancy_leaves != 0;
    let vis = compute_visibility_with(states, |state| {
        match flag_bytes.get(state as usize) {
            Some(&f) => f & 1 != 0 && !(fancy && f & 2 != 0),
            None => false,
        }
    });
    // SAFETY: the caller guarantees 6 writable bytes at `out`.
    unsafe { core::ptr::copy_nonoverlapping(vis.as_ptr(), out as *mut u8, 6) };
    1
}

/// `new MeshBuildQueue(within, x, y, z, radius)`: `entries` are `within()`'s
/// output in the order the JS iterates it, `ENTRY_STRIDE` bytes each.
#[no_mangle]
pub extern "C" fn k_queue_new(entries: u32, count: u32, x: f64, y: f64, z: f64, radius: i32) {
    // SAFETY: the caller guarantees `count` entries at `entries`.
    let list = unsafe { read_entries(entries, count as usize) };
    let q = MeshBuildQueue::new(&list, x, y, z, radius);
    // SAFETY: single-threaded.
    unsafe { *core::ptr::addr_of_mut!(QUEUE) = Some(q) };
}

#[no_mangle]
pub extern "C" fn k_queue_add(entry: u32) {
    // SAFETY: one readable entry at `entry`.
    let e = unsafe { read_entry(entry) };
    // SAFETY: single-threaded.
    unsafe {
        if let Some(q) = &mut *core::ptr::addr_of_mut!(QUEUE) {
            q.add(e);
        }
    }
}

#[no_mangle]
pub extern "C" fn k_queue_matches(x: f64, y: f64, z: f64, radius: i32) -> u32 {
    // SAFETY: single-threaded.
    unsafe {
        match &*core::ptr::addr_of!(QUEUE) {
            Some(q) => u32::from(q.matches(x, y, z, radius)),
            None => 0,
        }
    }
}

/// `pop()`: `dirty_ptr` holds `dirty_count` `i64` keys that are still dirty.
/// Returns 1 and writes the entry to `out` when something popped, else 0.
#[no_mangle]
pub extern "C" fn k_queue_pop(dirty_ptr: u32, dirty_count: u32, out: u32) -> u32 {
    let n = (dirty_count as usize).min(1 << 16);
    let mut keys: Vec<i64> = Vec::with_capacity(n);
    if dirty_ptr != 0 {
        for i in 0..n {
            // SAFETY: `dirty_count` readable `i64`s at `dirty_ptr`.
            keys.push(unsafe {
                core::ptr::read_unaligned((dirty_ptr as *const u8).add(i * 8) as *const i64)
            });
        }
    }
    // SAFETY: single-threaded.
    unsafe {
        let Some(q) = (*core::ptr::addr_of_mut!(QUEUE)).as_mut() else {
            return 0;
        };
        match q.pop(&|k| keys.contains(&k)) {
            Some(e) => {
                write_entry(out, &e);
                1
            }
            None => 0,
        }
    }
}

/// The internal heap in array order, for the tie-break comparison: each item is
/// `f64` distance then `i64` key, 16 bytes. Returns the count written.
#[no_mangle]
pub extern "C" fn k_queue_dump(out: u32, cap: u32) -> u32 {
    // SAFETY: single-threaded.
    unsafe {
        let Some(q) = (*core::ptr::addr_of!(QUEUE)).as_ref() else {
            return 0;
        };
        let items = q.heap();
        let n = items.len().min(cap as usize);
        let b = out as *mut u8;
        for (i, (d, k)) in items.iter().take(n).enumerate() {
            core::ptr::write_unaligned(b.add(i * 16) as *mut f64, *d);
            core::ptr::write_unaligned(b.add(i * 16 + 8) as *mut i64, *k);
        }
        n as u32
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The two invalidation contracts the live adapter relies on: a bundle /
    /// atlas change drops both persistent caches, and `k_section_begin` clears
    /// the biome statics (the adapter uploads them after its one begin).
    #[test]
    fn cache_invalidation_and_begin_contracts() {
        // SAFETY: this is the only test in the crate that touches these statics.
        unsafe {
            *core::ptr::addr_of_mut!(RESOLVER_CACHE) = Some(ResolverCache::new());
            *core::ptr::addr_of_mut!(MODEL_TABLE) = Some(ModelTable {
                models: Vec::new(),
                map: HashMap::new(),
            });
        }
        invalidate_resolution();
        // SAFETY: single-threaded assertions over the statics set above.
        unsafe {
            assert!(core::ptr::addr_of!(RESOLVER_CACHE).read().is_none());
            assert!(core::ptr::addr_of!(MODEL_TABLE).read().is_none());
        }

        // SAFETY: single-threaded setup of the ABI store.
        unsafe {
            let s = &mut *store();
            s.biome_table = vec![BiomeProps {
                temperature: 0.8,
                rainfall: 0.4,
                grass_color: -1,
                foliage_color: -1,
                water_color: -1,
                water_biome: -1,
                dry_color: -1,
                grass_modifier: 0,
                is_swamp: false,
            }];
            s.grass_map = vec![7u8; MAP_BYTES];
            s.foliage_map = vec![9u8; MAP_BYTES];
        }
        k_section_begin();
        // SAFETY: single-threaded read after the reset.
        unsafe {
            let s = &*store();
            assert!(s.biome_table.is_empty());
            assert!(s.grass_map.is_empty());
            assert!(s.foliage_map.is_empty());
        }
    }
}
