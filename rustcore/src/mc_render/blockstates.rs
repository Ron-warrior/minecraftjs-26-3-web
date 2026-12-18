//! `client/js/world/blockstates.js` `resolveState` and
//! `Mesher.getModel` (`client/js/render/mesher.js:153`), in Rust.
//!
//! With this module the section builder no longer needs JavaScript to turn a
//! world state into a baked model: [`Resolver`] holds the state table (name,
//! properties, `isStairs`, `hasModel`), resolves it exactly like
//! `resolveState`, builds the same cache key, bakes through
//! [`crate::mc_render::models::ModelStore`] and applies the same weighted-variant pick.
//!
//! The state table is data, not logic: the harness sends one row per state
//! (`{"n": name, "p": props, "s": isStairs, "m": hasModel, "id": blockId}`).

use std::cell::RefCell;
use std::collections::HashMap;
use std::rc::Rc;

use crate::mc_render::json::Json;
use crate::mc_render::models::{pick_weighted_index, Atlas, ModelStore};
use crate::mc_render::scene::{ModelSource, WorldView};

/// `OFFS` in `blockstates.js` / `mesher.js`.
fn off(dir: &str) -> [i32; 3] {
    match dir {
        "north" => [0, 0, -1],
        "south" => [0, 0, 1],
        "west" => [-1, 0, 0],
        "east" => [1, 0, 0],
        "up" => [0, 1, 0],
        "down" => [0, -1, 0],
        _ => [0, 0, 0],
    }
}

/// `OPP` in `blockstates.js`.
fn opp(dir: &str) -> &'static str {
    match dir {
        "north" => "south",
        "south" => "north",
        "east" => "west",
        "west" => "east",
        "up" => "down",
        "down" => "up",
        // The JS indexes `OPP[dir]` and would throw; only a stairs state with
        // a broken `facing` can get here.
        _ => "north",
    }
}

/// `ROT_CCW` in `blockstates.js`.
fn rot_ccw(dir: &str) -> &'static str {
    match dir {
        "north" => "west",
        "west" => "south",
        "south" => "east",
        "east" => "north",
        _ => "north",
    }
}

/// `axisOf`.
fn axis_of(dir: &str) -> &'static str {
    match dir {
        "north" | "south" => "z",
        "east" | "west" => "x",
        _ => "y",
    }
}

/// One row of the state table: `getStateInfo(state)` + `getBlock(state)`.
#[derive(Clone, Debug, Default)]
pub struct StateRow {
    /// `getStateInfo(state).name` — the blockstate file name.
    pub name: String,
    /// `getStateInfo(state).properties`, insertion-ordered.
    pub props: Vec<(String, Json)>,
    /// `getBlock(state).isStairs`.
    pub is_stairs: bool,
    /// `getBlock(state).hasModel`.
    pub has_model: bool,
    /// `getBlock(state).id`; `0` is air.
    pub block_id: u16,
}

impl StateRow {
    fn prop(&self, key: &str) -> Option<&Json> {
        self.props.iter().find(|(k, _)| k == key).map(|(_, v)| v)
    }

    fn prop_str(&self, key: &str) -> Option<&str> {
        self.prop(key).and_then(Json::as_str)
    }
}

/// `states[]` from `blocks.js`: one [`StateRow`] per world state id.
#[derive(Clone, Debug, Default)]
pub struct StateTable {
    rows: Vec<StateRow>,
}

impl StateTable {
    /// Parses `[{"n","p","s","m","id"}, …]` (index = state id).
    pub fn from_json(v: &Json) -> Self {
        let rows = v
            .as_array()
            .map(|a| a.iter().map(row_from_json).collect())
            .unwrap_or_default();
        Self { rows }
    }

    pub fn len(&self) -> usize {
        self.rows.len()
    }

    pub fn is_empty(&self) -> bool {
        self.rows.is_empty()
    }

    /// `getStateInfo(state)` with its documented fallbacks: the state itself,
    /// else `states[0]`, else a synthetic air row.
    pub fn row(&self, state: u16) -> &StateRow {
        self.rows
            .get(state as usize)
            .or_else(|| self.rows.first())
            .unwrap_or(&EMPTY_ROW)
    }

    /// `getStateProperties(state).facing || 'north'`.
    pub fn stairs_facing(&self, state: u16) -> &str {
        match self.row(state).prop_str("facing") {
            Some(f) if !f.is_empty() => f,
            _ => "north",
        }
    }

    /// `getStateProperties(state).half || 'bottom'`.
    pub fn stairs_half(&self, state: u16) -> &str {
        match self.row(state).prop_str("half") {
            Some(h) if !h.is_empty() => h,
            _ => "bottom",
        }
    }

    /// `stairsShape(get, x, y, z, state)`.
    ///
    /// The `& 15` on the neighbour states is in the JS source and is kept: it
    /// looks up `states[0..16]` rather than the neighbour's full state. It is
    /// reachable only when a stairs state lacks a `shape` property, which the
    /// 1.13 data never does.
    pub fn stairs_shape(
        &self,
        x: i32,
        y: i32,
        z: i32,
        state: u16,
        get: &dyn Fn(i32, i32, i32) -> u16,
    ) -> &'static str {
        let facing = self.stairs_facing(state);
        let half = self.stairs_half(state);
        let same_half = |s: u16| self.row(s).is_stairs && self.stairs_half(s) == half;
        let different = |dir: &str| {
            let o = off(dir);
            let s = get(x + o[0], y + o[1], z + o[2]);
            let r = self.row(s);
            !r.is_stairs || self.stairs_facing(s) != facing || self.stairs_half(s) != half
        };
        let o = off(facing);
        let back = get(x + o[0], y, z + o[2]);
        if same_half(back) {
            let f1 = self.stairs_facing(back & 15);
            if axis_of(f1) != axis_of(facing) && different(opp(f1)) {
                return if f1 == rot_ccw(facing) {
                    "outer_left"
                } else {
                    "outer_right"
                };
            }
        }
        let o = off(opp(facing));
        let front = get(x + o[0], y, z + o[2]);
        if same_half(front) {
            let f2 = self.stairs_facing(front & 15);
            if axis_of(f2) != axis_of(facing) && different(f2) {
                return if f2 == rot_ccw(facing) {
                    "inner_left"
                } else {
                    "inner_right"
                };
            }
        }
        "straight"
    }

    /// `resolveState(state, get, x, y, z)` — the 1.13 path.
    ///
    /// Returns `None` when the block has no model. `dynamic` is the JS
    /// `staticState` inverse: `resolveState` read a neighbour (stairs without a
    /// `shape` property), so the answer cannot be cached per state.
    pub fn resolve_state(
        &self,
        state: u16,
        x: i32,
        y: i32,
        z: i32,
        get: &dyn Fn(i32, i32, i32) -> u16,
    ) -> Option<ResolvedState> {
        let info = self.row(state);
        if !info.has_model {
            return None;
        }
        let mut props = info.props.clone();
        let dynamic = info.is_stairs && info.prop("shape").is_none();
        if dynamic {
            let shape = self.stairs_shape(x, y, z, state, get);
            props.push(("shape".to_string(), Json::Str(shape.to_string())));
        }
        Some(ResolvedState {
            file: info.name.clone(),
            props,
            dynamic,
        })
    }
}

static EMPTY_ROW: StateRow = StateRow {
    name: String::new(),
    props: Vec::new(),
    is_stairs: false,
    has_model: false,
    block_id: 0,
};

fn row_from_json(v: &Json) -> StateRow {
    StateRow {
        name: v.get("n").and_then(Json::as_str).unwrap_or("").to_string(),
        props: v
            .get("p")
            .map(|p| match p {
                Json::Obj(o) => o.clone(),
                _ => Vec::new(),
            })
            .unwrap_or_default(),
        is_stairs: v.get("s").is_some_and(|b| b.as_bool() == Some(true)),
        has_model: v.get("m").is_some_and(|b| b.as_bool() == Some(true)),
        block_id: v.get("id").and_then(Json::as_f64).unwrap_or(0.0) as u16,
    }
}

/// `{ file, props }` from `resolveState`.
#[derive(Clone, Debug, PartialEq)]
pub struct ResolvedState {
    pub file: String,
    pub props: Vec<(String, Json)>,
    /// `resolveState` read a neighbour, so this answer is position-dependent.
    pub dynamic: bool,
}

/// One baked model choice: `null`, a single model, or a weighted list
/// (`{ multi, weights }` in `Mesher.getModel`).
#[derive(Clone, Debug, Default, PartialEq)]
pub struct ModelPick {
    /// Model index, `-1` for `null`.
    pub single: i32,
    /// `(model index, weight)` pairs; empty for a single model.
    pub multi: Vec<(i32, f64)>,
}

/// `MathHelper.getPositionRandom`, low 32 bits.
pub use crate::mc_render::model::position_random;

/// `rs.props = { ...rs.props, ...tp }`: an existing key keeps its position and
/// takes the new value, a new key is appended (JS object-spread order, which
/// the cache key depends on).
fn merge_props(props: &mut Vec<(String, Json)>, tile: &[(String, Json)]) {
    for (k, v) in tile {
        match props.iter_mut().find(|(pk, _)| pk == k) {
            Some(slot) => slot.1 = v.clone(),
            None => props.push((k.clone(), v.clone())),
        }
    }
}

impl ModelPick {
    /// `Mesher._pick`: the weighted choice for this block position.
    pub fn pick(&self, x: i32, y: i32, z: i32) -> i32 {
        if self.multi.is_empty() {
            return self.single;
        }
        let total: f64 = self.multi.iter().map(|(_, w)| *w).sum();
        if total == 0.0 {
            return self.multi[0].0;
        }
        let mut r = f64::from(position_random(x, y, z) >> 16).abs() % total;
        for (i, w) in &self.multi {
            r -= *w;
            if r < 0.0 {
                return *i;
            }
        }
        self.multi[0].0
    }
}

#[derive(Clone, Debug)]
enum Cached {
    Unknown,
    Null,
    Pick(Rc<ModelPick>),
}

/// `Mesher.stateModels` + `Mesher.cache` + `dynamicStates`, lifted out of a
/// `Resolver` so they can survive across sections (the JS mesher keeps these
/// for its whole lifetime). The cached picks use `ModelStore` baked indices;
/// the caller must drop the cache when the store or state table is replaced.
pub struct ResolverCache {
    states: Vec<Cached>,
    dynamic: Vec<bool>,
    keys: HashMap<String, Option<Rc<ModelPick>>>,
}

impl ResolverCache {
    pub fn new() -> Self {
        Self {
            states: Vec::new(),
            dynamic: Vec::new(),
            keys: HashMap::new(),
        }
    }
}

impl Default for ResolverCache {
    fn default() -> Self {
        Self::new()
    }
}

/// `Mesher.getModel` + `resolveState` for one world: state cache, key cache and
/// baking, with no JavaScript in the loop.
pub struct Resolver<'a> {
    store: RefCell<&'a mut ModelStore>,
    atlas: &'a dyn Atlas,
    /// Borrowed, not cloned: a rebuild must not copy 26k state rows.
    table: &'a StateTable,
    /// `this.stateModels`: per state, only filled for static states.
    states: RefCell<Vec<Cached>>,
    /// `this.cache`: keyed by `file|variant` + properties.
    keys: RefCell<HashMap<String, Option<Rc<ModelPick>>>>,
    /// Per state, whether `resolveState` had to read a neighbour, so the model
    /// depends on the position (`this.dynamicStates`).
    dynamic_states: RefCell<Vec<bool>>,
    /// Number of `resolveState` calls that had to read a neighbour.
    dynamic_lookups: std::cell::Cell<u64>,
}

impl<'a> Resolver<'a> {
    pub fn new(store: &'a mut ModelStore, atlas: &'a dyn Atlas, table: &'a StateTable) -> Self {
        Self::new_cached(store, atlas, table, ResolverCache::new())
    }

    /// Builds a resolver over a previous session's caches. A cache from a
    /// different state-table length is discarded rather than indexed wrongly.
    pub fn new_cached(
        store: &'a mut ModelStore,
        atlas: &'a dyn Atlas,
        table: &'a StateTable,
        cache: ResolverCache,
    ) -> Self {
        let n = table.len().max(1);
        let ResolverCache {
            mut states,
            mut dynamic,
            keys,
        } = cache;
        if states.len() != n {
            states = vec![Cached::Unknown; n];
            dynamic = vec![false; n];
        }
        Self {
            store: RefCell::new(store),
            atlas,
            table,
            states: RefCell::new(states),
            keys: RefCell::new(keys),
            dynamic_states: RefCell::new(dynamic),
            dynamic_lookups: std::cell::Cell::new(0),
        }
    }

    /// Hands the state/key caches back to the caller, leaving this resolver
    /// empty. Call after the last `model_at` call.
    pub fn take_cache(&self) -> ResolverCache {
        ResolverCache {
            states: std::mem::take(&mut *self.states.borrow_mut()),
            dynamic: std::mem::take(&mut *self.dynamic_states.borrow_mut()),
            keys: std::mem::take(&mut *self.keys.borrow_mut()),
        }
    }

    pub fn table(&self) -> &StateTable {
        self.table
    }

    /// States resolved through a neighbour read (the JS `_reads > 0` counter).
    pub fn dynamic_lookups(&self) -> u64 {
        self.dynamic_lookups.get()
    }

    /// Whether `state`'s model depends on its position, so a per-state cache
    /// entry would be wrong for it.
    pub fn was_dynamic(&self, state: u16) -> bool {
        let flags = self.dynamic_states.borrow();
        let i = (state as usize).min(flags.len().saturating_sub(1));
        flags.get(i).copied().unwrap_or(false)
    }

    /// Model index / weighted list for `state` at `(x, y, z)`, or `None`.
    pub fn model_at(
        &self,
        state: u16,
        x: i32,
        y: i32,
        z: i32,
        world: &WorldView<'_>,
    ) -> Option<Rc<ModelPick>> {
        self.model_at_with(state, x, y, z, world, None)
    }

    /// `Mesher.getModel` with the position's tile-entity properties: the JS
    /// merges them into the resolved props and keeps that position out of the
    /// per-state cache (`staticState = this._reads === 0 && !hasTp`). The
    /// `file|props` key cache still applies, to the merged props.
    pub fn model_at_with(
        &self,
        state: u16,
        x: i32,
        y: i32,
        z: i32,
        world: &WorldView<'_>,
        tile: Option<&[(String, Json)]>,
    ) -> Option<Rc<ModelPick>> {
        let cached_ok = tile.is_none();
        let slot = (state as usize).min(self.states.borrow().len() - 1);
        if cached_ok {
            match &self.states.borrow()[slot] {
                Cached::Pick(p) => return Some(Rc::clone(p)),
                Cached::Null => return None,
                Cached::Unknown => {}
            }
        }
        let get = |gx: i32, gy: i32, gz: i32| world.get_state(gx, gy, gz);
        let mut resolved = match self.table.resolve_state(state, x, y, z, &get) {
            Some(r) => r,
            None => {
                if cached_ok {
                    self.states.borrow_mut()[slot] = Cached::Null;
                }
                return None;
            }
        };
        if let Some(tile) = tile {
            merge_props(&mut resolved.props, tile);
        }
        if resolved.dynamic {
            self.dynamic_lookups.set(self.dynamic_lookups.get() + 1);
            self.dynamic_states.borrow_mut()[slot] = true;
        }
        let key = cache_key(&resolved);
        // The `Ref` from `borrow()` must be dropped before `bake` can take the
        // store's `borrow_mut`, so the lookup result is cloned out first.
        let hit = self.keys.borrow().get(&key).cloned();
        let pick = match hit {
            Some(hit) => hit,
            None => {
                let baked = self.bake(&resolved);
                self.keys.borrow_mut().insert(key, baked.clone());
                baked
            }
        };
        if cached_ok && !resolved.dynamic {
            let mut states = self.states.borrow_mut();
            states[slot] = match &pick {
                Some(p) => Cached::Pick(Rc::clone(p)),
                None => Cached::Null,
            };
        }
        pick
    }

    /// The JS body after `resolveState`: blockstate lookup, weighted variants,
    /// `bakeVariant`.
    fn bake(&self, rs: &ResolvedState) -> Option<Rc<ModelPick>> {
        let props = Json::Obj(rs.props.clone());
        let mut store = self.store.borrow_mut();
        if !store.has_blockstate(&rs.file) {
            return None;
        }
        if let Some(list) = store.find_variant_list(&rs.file, &props, None) {
            let mut multi = Vec::with_capacity(list.len());
            for (i, entry) in list.iter().enumerate() {
                // `variants.map((v, i) => bakeVariant(file, props, variant, i))`:
                // `i` is the *rand*, so a weighted list repeats entries.
                let baked = match pick_weighted_index(&list, i as f64) {
                    Some(j) => store.bake_entry(&list[j], self.atlas) as i32,
                    None => -1,
                };
                let w = match entry.get("weight").and_then(Json::as_f64) {
                    Some(w) if w != 0.0 => w,
                    _ => 1.0,
                };
                multi.push((baked, w));
            }
            return Some(Rc::new(ModelPick { single: -1, multi }));
        }
        store
            .bake_variant(&rs.file, &props, None, 0.0, self.atlas)
            .map(|i| {
                Rc::new(ModelPick {
                    single: i as i32,
                    multi: Vec::new(),
                })
            })
    }
}

/// `file + '|' + (variant || '')` then `key + '=' + props[key] + ','`.
pub fn cache_key(rs: &ResolvedState) -> String {
    let mut key = String::with_capacity(rs.file.len() + 32);
    key.push_str(&rs.file);
    key.push('|');
    for (k, v) in &rs.props {
        key.push_str(k);
        key.push('=');
        key.push_str(&v.js_string());
        key.push(',');
    }
    key
}

impl ModelSource for Resolver<'_> {
    fn model_at(
        &self,
        state: u16,
        x: i32,
        y: i32,
        z: i32,
        world: &WorldView<'_>,
    ) -> Option<Rc<ModelPick>> {
        Resolver::model_at(self, state, x, y, z, world)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn table(json: &str) -> StateTable {
        StateTable::from_json(&crate::mc_render::json::parse(json).unwrap())
    }

    fn stairs_table() -> StateTable {
        // 0: air, 1: oak_stairs north bottom, 2: oak_stairs north top,
        // 3: oak_stairs east bottom, 4: stone (no shape property, has model)
        table(
            r#"[
              {"n":"air","p":{},"s":false,"m":false,"id":0},
              {"n":"oak_stairs","p":{"facing":"north","half":"bottom","shape":"straight"},"s":true,"m":true,"id":1},
              {"n":"oak_stairs","p":{"facing":"north","half":"top","shape":"straight"},"s":true,"m":true,"id":1},
              {"n":"oak_stairs","p":{"facing":"east","half":"bottom","shape":"straight"},"s":true,"m":true,"id":1},
              {"n":"stone","p":{},"s":false,"m":true,"id":2}
            ]"#,
        )
    }

    #[test]
    fn row_falls_back_to_state_zero() {
        let t = stairs_table();
        assert_eq!(t.row(1).name, "oak_stairs");
        assert_eq!(t.row(99).name, "air");
        assert_eq!(t.row(99).block_id, 0);
    }

    #[test]
    fn resolve_state_copies_props_and_skips_models() {
        let t = stairs_table();
        let none = t.resolve_state(0, 0, 0, 0, &|_, _, _| 0);
        assert!(none.is_none());
        let r = t.resolve_state(4, 0, 0, 0, &|_, _, _| 0).unwrap();
        assert_eq!(r.file, "stone");
        assert!(r.props.is_empty());
        assert!(!r.dynamic);
    }

    #[test]
    fn resolve_state_only_reads_neighbours_without_a_shape_property() {
        let t = stairs_table();
        let reads = std::cell::Cell::new(0);
        let get = |x: i32, _y: i32, _z: i32| {
            reads.set(reads.get() + 1);
            if x > 0 {
                3
            } else {
                0
            }
        };
        // The 1.13 data always carries `shape`, so nothing is read.
        let r = t.resolve_state(1, 0, 0, 0, &get).unwrap();
        assert!(!r.dynamic);
        assert_eq!(reads.get(), 0);
        assert_eq!(
            r.props[2],
            ("shape".to_string(), Json::Str("straight".into()))
        );
    }

    #[test]
    fn stairs_shape_is_absolute_and_keeps_the_js_nibble_quirk() {
        let t = stairs_table();
        // Everything straight: the neighbour states resolve through `states[& 15]`.
        let straight = t.stairs_shape(0, 0, 0, 1, &|_, _, _| 0);
        assert_eq!(straight, "straight");
        // A `shape`-less stairs row takes the dynamic path and appends a shape.
        let dyn_table = table(
            r#"[{"n":"air","p":{},"s":false,"m":false,"id":0},
                {"n":"oak_stairs","p":{"facing":"north","half":"bottom"},"s":true,"m":true,"id":1}]"#,
        );
        let reads = std::cell::Cell::new(0);
        let get = |_x: i32, _y: i32, _z: i32| {
            reads.set(reads.get() + 1);
            0
        };
        let r = dyn_table.resolve_state(1, 0, 0, 0, &get).unwrap();
        assert!(r.dynamic);
        assert!(reads.get() >= 2);
        assert_eq!(
            r.props.last(),
            Some(&("shape".to_string(), Json::Str("straight".into())))
        );
    }

    #[test]
    fn weighted_pick_matches_the_java_formula() {
        assert_eq!(position_random(0, 0, 0), 0);
        // Deterministic per position, and `>> 16` bounded to 16 bits.
        let p = ModelPick {
            single: -1,
            multi: vec![(10, 1.0), (11, 1.0), (12, 1.0)],
        };
        let mut seen = [0usize; 3];
        for x in 0..64 {
            let pick = p.pick(x, 0, 0);
            seen[(pick - 10) as usize] += 1;
        }
        assert!(
            seen.iter().all(|c| *c > 0),
            "all weights must be reachable: {seen:?}"
        );
        let single = ModelPick {
            single: 7,
            multi: Vec::new(),
        };
        assert_eq!(single.pick(3, 4, 5), 7);
    }

    #[test]
    fn tile_props_overwrite_in_place_and_append() {
        // `{ ...rs.props, ...tp }`: `type` keeps its slot, `contents` appends.
        let mut props = vec![
            ("type".to_string(), Json::Str("bottom".into())),
            ("waterlogged".to_string(), Json::Str("false".into())),
        ];
        merge_props(
            &mut props,
            &[
                ("type".to_string(), Json::Str("top".into())),
                ("contents".to_string(), Json::Str("poppy".into())),
            ],
        );
        assert_eq!(
            props,
            vec![
                ("type".to_string(), Json::Str("top".into())),
                ("waterlogged".to_string(), Json::Str("false".into())),
                ("contents".to_string(), Json::Str("poppy".into())),
            ]
        );
    }

    #[test]
    fn cache_key_matches_the_js_string() {
        let rs = ResolvedState {
            file: "oak_stairs".into(),
            props: vec![
                ("facing".into(), Json::Str("north".into())),
                ("half".into(), Json::Str("bottom".into())),
            ],
            dynamic: false,
        };
        assert_eq!(cache_key(&rs), "oak_stairs|facing=north,half=bottom,");
    }
}
