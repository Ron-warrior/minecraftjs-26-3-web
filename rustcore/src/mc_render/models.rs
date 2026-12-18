//! Block/item model resolution and baking — `client/js/render/models.js`
//! (351 lines, a port of vanilla `FaceBakery`).
//!
//! What the JS does and this module reproduces, function for function:
//!
//! * `resolveModel` walks the `parent` chain (max 32 links), merges `textures`
//!   with `Object.assign`, keeps the last `elements`, clears `ambientocclusion`
//!   on an explicit `false`, merges `display`, remembers `builtin/…` and the
//!   root model's `overrides`, and resolves `#variable` texture references
//!   (max 16 hops).
//! * `bakeModel` turns every element face into a quad: corner positions from
//!   `from`/`to`, optional element rotation (with `rescale`), optional model
//!   rotation `x` then `y` about the block centre, direction and cull-face
//!   rotation, default or explicit UVs, `rotation` in 90° steps, `uvlock`
//!   reprojection, and the final map into the atlas rectangle followed by `/16`
//!   to block space. 26.3 dropped the 1.20.6 sprite-shrink step, so there is
//!   none here either.
//! * `bakeVariant` / `findVariant` / `_variants` / `pickWeighted` select the
//!   blockstate variant (exact key first, then highest-scoring property
//!   subset) and pick from a weighted `multi` list.
//! * `bakeMultipart` evaluates `when` conditions (single key, `OR`, `AND`,
//!   `!` negation, `a|b` lists) and concatenates every matching part.
//!
//! Every arithmetic step is `f64` in the JS order, so results are bit-identical.
//! The atlas (`uv`, `hasAlpha`, `uvShrink`) is the only host-provided piece;
//! it is a trait because it is a GPU texture at runtime and a table in tests.

use std::collections::HashMap;

use crate::mc_render::json::Json;

/// The texture atlas the baker samples. `models.js` uses
/// `atlas.uv(name)`, `atlas.hasAlpha(name)` and the optional `atlas.uvShrink`.
pub trait Atlas {
    /// `[u0, v0, u1, v1]` in 0..1 atlas space, or `None` when the sprite is not
    /// in the atlas (the JS `_bakeFace` then drops the face).
    fn uv(&self, tex: &str) -> Option<[f64; 4]>;
    /// Whether the sprite has transparent texels (`alpha` on the baked quad).
    fn has_alpha(&self, tex: &str) -> bool;
    /// `FaceBakery`'s uv-shrink ratio; `0.0` when the atlas has none.
    fn uv_shrink(&self, tex: &str) -> f64;
}

/// `FACE_INDEX` in `models.js`.
const FACE_NAMES: [&str; 6] = ["down", "up", "north", "south", "west", "east"];

/// `DIR_VEC` in `models.js`.
const DIR_VEC: [[i32; 3]; 6] = [
    [0, -1, 0],
    [0, 1, 0],
    [0, 0, -1],
    [0, 0, 1],
    [-1, 0, 0],
    [1, 0, 0],
];

/// `FACE_CORNERS`: 0 picks `from`, 1 picks `to`, per axis.
const FACE_CORNERS: [[[u8; 3]; 4]; 6] = [
    [[0, 0, 1], [0, 0, 0], [1, 0, 0], [1, 0, 1]], // down
    [[0, 1, 0], [0, 1, 1], [1, 1, 1], [1, 1, 0]], // up
    [[1, 1, 0], [1, 0, 0], [0, 0, 0], [0, 1, 0]], // north
    [[0, 1, 1], [0, 0, 1], [1, 0, 1], [1, 1, 1]], // south
    [[0, 1, 0], [0, 0, 0], [0, 0, 1], [0, 1, 1]], // west
    [[1, 1, 1], [1, 0, 1], [1, 0, 0], [1, 1, 0]], // east
];

/// One baked face. Field-for-field the object `_bakeFace` returns.
#[derive(Clone, Debug, PartialEq)]
pub struct BakedQuad {
    pub dir: u8,
    pub cull: i8,
    pub tint: i8,
    pub shade: bool,
    pub alpha: bool,
    pub tex: String,
    /// `[x, y, z] * 4`, block space 0..1.
    pub pos: [f64; 12],
    /// `[u, v] * 4`, atlas space.
    pub uv: [f64; 8],
}

/// One baked model: `{ quads, ao, bounds, particle, builtin, display }`.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Baked {
    pub quads: Vec<BakedQuad>,
    pub ao: bool,
    /// `[minx, miny, minz, maxx, maxy, maxz]` in block space, or `None`.
    pub bounds: Option<[f64; 6]>,
    pub particle: Option<String>,
    pub builtin: Option<String>,
    pub display: Json,
}

/// A resolved model — the object `resolveModel` caches.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct ResolvedModel {
    pub name: String,
    pub textures: Vec<(String, Json)>,
    pub elements: Option<Json>,
    pub ao: bool,
    pub gui_light: String,
    pub display: Json,
    pub builtin: Option<String>,
    pub overrides: Option<Json>,
}

fn truthy(v: &Json) -> bool {
    match v {
        Json::Null => false,
        Json::Bool(b) => *b,
        Json::Num(n) => *n != 0.0 && !n.is_nan(),
        Json::Str(s) => !s.is_empty(),
        Json::Arr(_) | Json::Obj(_) => true,
    }
}

/// `resourceName` from `client/js/resource-models.js`: drop a leading
/// `minecraft:`. Other namespaces are kept, exactly like the JS regex.
pub fn resource_name(name: &str) -> &str {
    name.strip_prefix("minecraft:").unwrap_or(name)
}

fn face_index(name: &str) -> Option<usize> {
    FACE_NAMES.iter().position(|n| *n == name)
}

fn arr3(v: Option<&Json>) -> Option<[f64; 3]> {
    let a = v?.as_array()?;
    if a.len() < 3 {
        return None;
    }
    Some([a[0].f64_or_zero(), a[1].f64_or_zero(), a[2].f64_or_zero()])
}

fn arr4(v: &Json) -> Option<[f64; 4]> {
    let a = v.as_array()?;
    if a.len() < 4 {
        return None;
    }
    Some([
        a[0].f64_or_zero(),
        a[1].f64_or_zero(),
        a[2].f64_or_zero(),
        a[3].f64_or_zero(),
    ])
}

/// V8 `Math.cos`/`Math.sin` results, keyed by the exact radian argument.
///
/// `models.js` computes `angle * Math.PI / 180` and calls `Math.cos`/`Math.sin`
/// on it. V8's fdlibm and Rust's libm disagree by 1 ulp on some of these
/// angles (22.5 deg in particular), and the baked vertex then differs in its
/// last bits, which the byte comparison in `tools/models-bench.mjs` sees. The
/// table is captured from node for every angle the client's model data uses
/// (0, +/-22.5, +/-45) plus the quarter turns `rotateVertex` rounds. Anything
/// else falls back to Rust's `cos`/`sin`.
const JS_TRIG: [(u64, u64, u64); 11] = [
    (
        0x0000_0000_0000_0000,
        0x3ff0_0000_0000_0000,
        0x0000_0000_0000_0000,
    ),
    (
        0x3fd9_21fb_5444_2d18,
        0x3fed_906b_cf32_8d46,
        0x3fd8_7de2_a6ae_a963,
    ),
    (
        0xbfd9_21fb_5444_2d18,
        0x3fed_906b_cf32_8d46,
        0xbfd8_7de2_a6ae_a963,
    ),
    (
        0x3fe9_21fb_5444_2d18,
        0x3fe6_a09e_667f_3bcd,
        0x3fe6_a09e_667f_3bcc,
    ),
    (
        0xbfe9_21fb_5444_2d18,
        0x3fe6_a09e_667f_3bcd,
        0xbfe6_a09e_667f_3bcc,
    ),
    (
        0x3ff9_21fb_5444_2d18,
        0x3c91_a626_3314_5c07,
        0x3ff0_0000_0000_0000,
    ),
    (
        0xbff9_21fb_5444_2d18,
        0x3c91_a626_3314_5c07,
        0xbff0_0000_0000_0000,
    ),
    (
        0x4009_21fb_5444_2d18,
        0xbff0_0000_0000_0000,
        0x3ca1_a626_3314_5c07,
    ),
    (
        0xc009_21fb_5444_2d18,
        0xbff0_0000_0000_0000,
        0xbca1_a626_3314_5c07,
    ),
    (
        0x4012_d97c_7f33_21d2,
        0xbcaa_7939_4c9e_8a0a,
        0xbff0_0000_0000_0000,
    ),
    (
        0xc012_d97c_7f33_21d2,
        0xbcaa_7939_4c9e_8a0a,
        0x3ff0_0000_0000_0000,
    ),
];

thread_local! {
    /// Radian arguments that missed [`JS_TRIG`]. See [`js_cos_sin`].
    static UNCOVERED_TRIG: std::cell::RefCell<Vec<f64>> = const { std::cell::RefCell::new(Vec::new()) };
}

/// `(Math.cos(a), Math.sin(a))` with V8's bits.
///
/// A miss is **recorded**, not silently rounded differently: the caller still
/// gets libm's values so a mismatch is visible in the harness instead of
/// corrupting a comparison, and `models-bench.mjs` fails when
/// [`uncovered_trig_angles`] is non-empty (`k_models_trig_misses` in the ABI).
/// Add the missing angle to [`JS_TRIG`] with node's bits.
#[inline]
fn js_cos_sin(a: f64) -> (f64, f64) {
    let bits = a.to_bits();
    for (arg, cos, sin) in JS_TRIG {
        if arg == bits {
            return (f64::from_bits(cos), f64::from_bits(sin));
        }
    }
    UNCOVERED_TRIG.with(|v| {
        let mut v = v.borrow_mut();
        if !v.contains(&a) {
            v.push(a);
        }
    });
    (a.cos(), a.sin())
}

/// Radian arguments that were not in [`JS_TRIG`], in the order first seen.
pub fn uncovered_trig_angles() -> Vec<f64> {
    UNCOVERED_TRIG.with(|v| v.borrow().clone())
}

/// Clears the [`uncovered_trig_angles`] record (the harness calls this first).
pub fn clear_uncovered_trig() {
    UNCOVERED_TRIG.with(|v| v.borrow_mut().clear());
}

/// `defaultUV` (`models.js` 17-27). `from`/`to` are 0..16 texture-space coords.
pub fn default_uv(dir: usize, from: [f64; 3], to: [f64; 3]) -> [f64; 4] {
    match dir {
        0 => [from[0], 16.0 - to[2], to[0], 16.0 - from[2]],
        1 => [from[0], from[2], to[0], to[2]],
        2 => [16.0 - to[0], 16.0 - to[1], 16.0 - from[0], 16.0 - from[1]],
        3 => [from[0], 16.0 - to[1], to[0], 16.0 - from[1]],
        4 => [from[2], 16.0 - to[1], to[2], 16.0 - from[1]],
        5 => [16.0 - to[2], 16.0 - to[1], 16.0 - from[2], 16.0 - from[1]],
        _ => [0.0, 0.0, 16.0, 16.0],
    }
}

/// `rotateVertex` (`models.js` 292-311): rotate one point about the block
/// centre, by `-rx` around X then `-ry` around Y. Cos/sin are rounded, so the
/// rotation stays exact for multiples of 90 degrees.
fn rotate_point_xyz(p: &mut [f64; 3], rx: i32, ry: i32) {
    let (mut x, mut y, mut z) = (p[0] - 8.0, p[1] - 8.0, p[2] - 8.0);
    if rx != 0 {
        let a = -(rx as f64) * std::f64::consts::PI / 180.0;
        let (c, s) = js_cos_sin(a);
        let (c, s) = (c.round(), s.round());
        let ny = y * c - z * s;
        let nz = y * s + z * c;
        y = ny;
        z = nz;
    }
    if ry != 0 {
        let a = -(ry as f64) * std::f64::consts::PI / 180.0;
        let (c, s) = js_cos_sin(a);
        let (c, s) = (c.round(), s.round());
        let nx = x * c + z * s;
        let nz = -x * s + z * c;
        x = nx;
        z = nz;
    }
    p[0] = x + 8.0;
    p[1] = y + 8.0;
    p[2] = z + 8.0;
}

/// `rotateVertex` over one corner of the baked `pos` array.
///
/// `pos` is a `Float32Array` in `models.js`, so each of the three stores rounds
/// to f32; the rotated values themselves are computed in f64 from f32 reads.
fn rotate_vertex_at(pos: &mut [f32; 12], i: usize, rx: i32, ry: i32) {
    let mut p = [
        f64::from(pos[i]),
        f64::from(pos[i + 1]),
        f64::from(pos[i + 2]),
    ];
    rotate_point_xyz(&mut p, rx, ry);
    pos[i] = p[0] as f32;
    pos[i + 1] = p[1] as f32;
    pos[i + 2] = p[2] as f32;
}

/// `rotateDir` (`models.js` 313-323): rotate the face normal and match it back
/// to a direction.
pub fn rotate_dir(dir: usize, rx: i32, ry: i32) -> usize {
    let d = DIR_VEC[dir];
    let mut v = [
        d[0] as f64 * 8.0 + 8.0,
        d[1] as f64 * 8.0 + 8.0,
        d[2] as f64 * 8.0 + 8.0,
    ];
    rotate_point_xyz(&mut v, rx, ry);
    let x = (v[0] - 8.0).round();
    let y = (v[1] - 8.0).round();
    let z = (v[2] - 8.0).round();
    for (i, dv) in DIR_VEC.iter().enumerate() {
        if dv[0] as f64 * 8.0 == x && dv[1] as f64 * 8.0 == y && dv[2] as f64 * 8.0 == z {
            return i;
        }
    }
    dir
}

/// `rotateBox` (`models.js` 325-334): rotated min/max bounds, divided by 16.
pub fn rotate_box(from: [f64; 3], to: [f64; 3], rx: i32, ry: i32) -> [f64; 6] {
    let mut a = from;
    let mut b = to;
    if rx != 0 || ry != 0 {
        rotate_point_xyz(&mut a, rx, ry);
        rotate_point_xyz(&mut b, rx, ry);
    }
    [
        a[0].min(b[0]) / 16.0,
        a[1].min(b[1]) / 16.0,
        a[2].min(b[2]) / 16.0,
        a[0].max(b[0]) / 16.0,
        a[1].max(b[1]) / 16.0,
        a[2].max(b[2]) / 16.0,
    ]
}

/// `applyElementRotation` (`models.js` 264-290).
pub fn apply_element_rotation(pos: &mut [f32; 12], r: &Json) {
    let o = arr3(r.get("origin")).unwrap_or([8.0, 8.0, 8.0]);
    let angle = r.get("angle").and_then(Json::as_f64).unwrap_or(0.0);
    let a = angle * std::f64::consts::PI / 180.0;
    let (c, s) = js_cos_sin(a);
    let mut scale = [1.0f64, 1.0, 1.0];
    if r.get("rescale").is_some_and(truthy) {
        let k = if angle.abs() == 22.5 {
            1.0 / js_cos_sin(std::f64::consts::PI / 8.0).0 - 1.0
        } else {
            1.0 / js_cos_sin(std::f64::consts::PI / 4.0).0 - 1.0
        };
        scale = match r.get("axis").and_then(Json::as_str) {
            Some("x") => [1.0, 1.0 + k, 1.0 + k],
            Some("y") => [1.0 + k, 1.0, 1.0 + k],
            _ => [1.0 + k, 1.0 + k, 1.0],
        };
    }
    for i in 0..4 {
        // `pos` is a `Float32Array`: read as f64, compute, store rounds to f32.
        let x = f64::from(pos[i * 3]) - o[0];
        let y = f64::from(pos[i * 3 + 1]) - o[1];
        let z = f64::from(pos[i * 3 + 2]) - o[2];
        let (mut nx, mut ny, mut nz) = (x, y, z);
        match r.get("axis").and_then(Json::as_str) {
            Some("x") => {
                ny = y * c - z * s;
                nz = y * s + z * c;
            }
            Some("y") => {
                nx = x * c + z * s;
                nz = -x * s + z * c;
            }
            _ => {
                nx = x * c - y * s;
                ny = x * s + y * c;
            }
        }
        pos[i * 3] = (nx * scale[0] + o[0]) as f32;
        pos[i * 3 + 1] = (ny * scale[1] + o[1]) as f32;
        pos[i * 3 + 2] = (nz * scale[2] + o[2]) as f32;
    }
}

/// `_pick`/`pickWeighted` (`models.js` 244-252, 336-342).
///
/// A weighted list picks by `Math.abs(rand) % total`; `rand` is the per-position
/// `positionRandom` hash or a variant index. `None` is the JS `null`.
pub fn pick_weighted(v: &Json, rand: f64) -> Option<Json> {
    match v.as_array() {
        Some(list) => pick_weighted_index(list, rand).and_then(|i| list.get(i).cloned()),
        None => {
            if truthy(v) {
                Some(v.clone())
            } else {
                None
            }
        }
    }
}

/// The index `pickWeighted` would return, without cloning the entry. `None`
/// for an empty or all-zero-weight list.
pub fn pick_weighted_index(list: &[Json], rand: f64) -> Option<usize> {
    let weight = |e: &Json| match e.get("weight") {
        Some(w) if truthy(w) => w.f64_or_zero(),
        _ => 1.0,
    };
    let total: f64 = list.iter().map(weight).sum();
    if list.is_empty() || total == 0.0 {
        return None;
    }
    let mut r = rand.abs() % total;
    for (i, e) in list.iter().enumerate() {
        r -= weight(e);
        if r < 0.0 {
            return Some(i);
        }
    }
    Some(0)
}

/// `matchWhen` (`models.js` 344-363).
pub fn match_when(when: &Json, props: &Json) -> bool {
    let keys = match when.as_object() {
        Some(k) => k,
        None => return true,
    };
    if keys.len() == 1 {
        if let Some(list) = when.get("OR").and_then(Json::as_array) {
            return list.iter().any(|w| match_when(w, props));
        }
        if let Some(list) = when.get("AND").and_then(Json::as_array) {
            return list.iter().all(|w| match_when(w, props));
        }
    }
    for (k, expected) in keys {
        let p = match props.get(k) {
            Some(v) => v.js_string(),
            None => "false".to_string(),
        };
        let mut s = expected.js_string();
        let negate = s.starts_with('!');
        if negate {
            s = s[1..].to_string();
        }
        if s.split('|').any(|part| part == p) == negate {
            return false;
        }
    }
    true
}

/// A texture entry is either `"block/stone"` or, since 26.3, an object
/// `{ "sprite": "block/stone", "force_translucent": true }`. `textureName()` in
/// `models.js` reads `.sprite` for the object form.
fn sprite_name(v: &Json) -> Option<&str> {
    v.as_str()
        .or_else(|| v.get("sprite").and_then(Json::as_str))
}

fn resolve_tex(m: &ResolvedModel, t: Option<&str>) -> Option<String> {
    let mut cur = t?.to_string();
    let mut guard = 0;
    while let Some(rest) = cur.strip_prefix('#') {
        if guard >= 16 {
            break;
        }
        guard += 1;
        cur = m
            .textures
            .iter()
            .find(|(k, _)| k == rest)
            .and_then(|(_, v)| sprite_name(v))?
            .to_string();
    }
    let name = resource_name(&cur);
    if name.is_empty() {
        None
    } else {
        Some(name.to_string())
    }
}

/// One baked face — `_bakeFace` (`models.js` 110-176).
#[allow(clippy::too_many_arguments)]
fn bake_face(
    m: &ResolvedModel,
    el: &Json,
    dir: usize,
    face: &Json,
    rx: i32,
    ry: i32,
    uvlock: bool,
    atlas: &dyn Atlas,
) -> Option<BakedQuad> {
    let tex = resolve_tex(m, face.get("texture").and_then(sprite_name))?;
    // `Atlas.uv` (`render/atlas.js`): an unknown sprite falls back to
    // `block/stone`, so a missing texture never drops the face. Dropping it
    // here lost every pane face that uses a sprite absent from the atlas.
    let auv = atlas
        .uv(&tex)
        .or_else(|| atlas.uv("block/stone"))
        .or_else(|| atlas.uv("missingno"))?;
    let from = arr3(el.get("from")).unwrap_or([0.0, 0.0, 0.0]);
    let to = arr3(el.get("to")).unwrap_or([0.0, 0.0, 0.0]);

    // `pos` and `uv` are `Float32Array`s in `_bakeFace`; every store rounds.
    let mut pos = [0.0f32; 12];
    let corners = FACE_CORNERS[dir];
    for (i, c) in corners.iter().enumerate() {
        pos[i * 3] = (if c[0] != 0 { to[0] } else { from[0] }) as f32;
        pos[i * 3 + 1] = (if c[1] != 0 { to[1] } else { from[1] }) as f32;
        pos[i * 3 + 2] = (if c[2] != 0 { to[2] } else { from[2] }) as f32;
    }

    if let Some(rot) = el.get("rotation") {
        if truthy(rot) {
            apply_element_rotation(&mut pos, rot);
        }
    }
    if rx != 0 || ry != 0 {
        for i in 0..4 {
            rotate_vertex_at(&mut pos, i * 3, rx, ry);
        }
    }

    let ndir = rotate_dir(dir, rx, ry);
    let mut cull: i32 = match face.get("cullface").and_then(Json::as_str) {
        Some(name) => face_index(name).map(|d| d as i32).unwrap_or(-1),
        None => -1,
    };
    if cull >= 0 {
        cull = rotate_dir(cull as usize, rx, ry) as i32;
    }

    let uvs = match face.get("uv").and_then(arr4) {
        Some(u) => u,
        None => default_uv(dir, from, to),
    };
    let rot = ((face.get("rotation").and_then(Json::as_f64).unwrap_or(0.0)) / 90.0) as i32;
    let mut uv = [0.0f32; 8];
    if uvlock && (rx != 0 || ry != 0) {
        for i in 0..4 {
            let x = f64::from(pos[i * 3]);
            let y = f64::from(pos[i * 3 + 1]);
            let z = f64::from(pos[i * 3 + 2]);
            let (u, v) = match ndir {
                0 => (x, 16.0 - z),
                1 => (x, z),
                2 => (16.0 - x, 16.0 - y),
                3 => (x, 16.0 - y),
                4 => (z, 16.0 - y),
                _ => (16.0 - z, 16.0 - y),
            };
            uv[i * 2] = u as f32;
            uv[i * 2 + 1] = v as f32;
        }
    } else {
        for i in 0..4 {
            let j = ((i as i32 + rot).rem_euclid(4)) as usize;
            uv[i * 2] = uvs[if j != 0 && j != 1 { 2 } else { 0 }] as f32;
            uv[i * 2 + 1] = uvs[if j != 0 && j != 3 { 3 } else { 1 }] as f32;
        }
    }

    // 26.3 `_bakeFace` maps the element UVs straight into the atlas rect: the
    // 1.20.6 `uvShrink` step was removed, so `atlas.uv_shrink` is no longer read
    // here. Verified by `tools/test-model-bake-26.3.mjs` against the real
    // bundle (the test hands the baker a non-zero shrink on purpose).
    let du = (auv[2] - auv[0]) / 16.0;
    let dv = (auv[3] - auv[1]) / 16.0;
    for i in 0..4 {
        uv[i * 2] = (auv[0] + f64::from(uv[i * 2]) * du) as f32;
        uv[i * 2 + 1] = (auv[1] + f64::from(uv[i * 2 + 1]) * dv) as f32;
    }
    for p in pos.iter_mut() {
        *p = (f64::from(*p) / 16.0) as f32;
    }
    let mut pos64 = [0.0f64; 12];
    for (i, v) in pos.iter().enumerate() {
        pos64[i] = f64::from(*v);
    }
    let mut uv64 = [0.0f64; 8];
    for (i, v) in uv.iter().enumerate() {
        uv64[i] = f64::from(*v);
    }

    Some(BakedQuad {
        dir: ndir as u8,
        cull: cull as i8,
        tint: match face.get("tintindex") {
            Some(v) if !matches!(v, Json::Null) => v.f64_or_zero() as i8,
            _ => -1,
        },
        shade: !matches!(el.get("shade"), Some(Json::Bool(false))),
        alpha: atlas.has_alpha(&tex),
        tex,
        pos: pos64,
        uv: uv64,
    })
}

#[derive(Clone, Debug)]
struct VariantEntry {
    key: String,
    props: Vec<(String, Option<String>)>,
    val: Json,
}

/// The model store — `class ModelStore` (`models.js` 40-262).
pub struct ModelStore {
    models: HashMap<String, Json>,
    blockstates: HashMap<String, Json>,
    resolved: HashMap<String, ResolvedModel>,
    variants: HashMap<String, Vec<VariantEntry>>,
    multipart: HashMap<String, std::rc::Rc<Vec<Json>>>,
    baked: Vec<Baked>,
    baked_key: HashMap<String, usize>,
}

impl Default for ModelStore {
    fn default() -> Self {
        Self::new()
    }
}

impl ModelStore {
    /// An empty store.
    pub fn new() -> Self {
        Self {
            models: HashMap::new(),
            blockstates: HashMap::new(),
            resolved: HashMap::new(),
            variants: HashMap::new(),
            multipart: HashMap::new(),
            baked: Vec::new(),
            baked_key: HashMap::new(),
        }
    }

    /// Builds the store from the `{models, blockstates}` bundle the client
    /// ships (`client/assets/bundles/models.json`). A bundle of another shape
    /// yields an empty store rather than an error, like `new ModelStore({}, {})`.
    pub fn from_bundle(bundle: &Json) -> Self {
        let mut s = Self::new();
        if let Some(Json::Obj(pairs)) = bundle.get("models") {
            for (k, v) in pairs {
                s.models.insert(k.clone(), v.clone());
            }
        }
        if let Some(Json::Obj(pairs)) = bundle.get("blockstates") {
            for (k, v) in pairs {
                s.blockstates.insert(k.clone(), v.clone());
            }
        }
        s
    }

    /// `resolveModel` (`models.js` 54-94), cached.
    pub fn resolve_model(&mut self, name: &str) -> ResolvedModel {
        let key = resource_name(name).to_string();
        if let Some(m) = self.resolved.get(&key) {
            return m.clone();
        }
        let m = self.build_resolved(&key);
        self.resolved.insert(key, m.clone());
        m
    }

    fn build_resolved(&self, name: &str) -> ResolvedModel {
        let mut chain: Vec<Json> = Vec::new();
        let mut cur = name.to_string();
        let mut guard = 0;
        while !cur.is_empty() && guard < 32 {
            guard += 1;
            if cur.starts_with("builtin/") {
                chain.push(Json::Obj(vec![(
                    "builtin".to_string(),
                    Json::Str(cur.clone()),
                )]));
                break;
            }
            let j = self
                .models
                .get(&cur)
                .or_else(|| self.models.get(&format!("block/{cur}")));
            let j = match j {
                Some(j) => j.clone(),
                None => break,
            };
            cur = match j.get("parent").and_then(Json::as_str) {
                Some(p) => resource_name(p).to_string(),
                None => String::new(),
            };
            chain.push(j);
        }

        let mut textures = Json::Obj(Vec::new());
        let mut elements: Option<Json> = None;
        let mut ao = true;
        let mut gui_light = "side".to_string();
        let mut display = Json::Obj(Vec::new());
        let mut builtin: Option<String> = None;
        for j in chain.iter().rev() {
            if let Some(b) = j.get("builtin") {
                builtin = Some(b.js_string());
                continue;
            }
            if let Some(t) = j.get("textures") {
                Json::merge_into(&mut textures, t);
            }
            if let Some(e) = j.get("elements") {
                if truthy(e) {
                    elements = Some(e.clone());
                }
            }
            if let Some(Json::Bool(false)) = j.get("ambientocclusion") {
                ao = false;
            }
            if let Some(g) = j.get("gui_light") {
                if truthy(g) {
                    gui_light = g.js_string();
                }
            }
            if let Some(d) = j.get("display") {
                Json::merge_into(&mut display, d);
            }
        }

        let overrides = match chain.first() {
            Some(first) if first.get("builtin").is_none() => first.get("overrides").cloned(),
            _ => None,
        };

        let textures = match textures {
            Json::Obj(pairs) => pairs,
            _ => Vec::new(),
        };
        ResolvedModel {
            name: name.to_string(),
            textures,
            elements,
            ao,
            gui_light,
            display,
            builtin,
            overrides,
        }
    }

    /// `bakeModel` (`models.js` 97-124). Cached by `modelName|rx|ry|uvlock`;
    /// the index is stable for the lifetime of the store.
    pub fn bake_model(
        &mut self,
        model_name: &str,
        rx: i32,
        ry: i32,
        uvlock: bool,
        atlas: &dyn Atlas,
    ) -> usize {
        let key = format!("{model_name}|{rx}|{ry}|{}", u8::from(uvlock));
        if let Some(&i) = self.baked_key.get(&key) {
            return i;
        }
        let m = self.resolve_model(model_name);
        let mut quads = Vec::new();
        let mut bounds: Option<[f64; 6]> = None;
        if let Some(elements) = &m.elements {
            for el in elements.as_array().unwrap_or(&[]) {
                if let Some(faces) = el.get("faces").and_then(Json::as_object) {
                    for (face_name, face) in faces {
                        let dir = match face_index(face_name) {
                            Some(d) => d,
                            None => continue,
                        };
                        if let Some(q) = bake_face(&m, el, dir, face, rx, ry, uvlock, atlas) {
                            quads.push(q);
                        }
                    }
                }
                let from = arr3(el.get("from")).unwrap_or([0.0, 0.0, 0.0]);
                let to = arr3(el.get("to")).unwrap_or([0.0, 0.0, 0.0]);
                let bb = rotate_box(from, to, rx, ry);
                bounds = Some(match bounds {
                    None => bb,
                    Some(mut b) => {
                        for i in 0..3 {
                            b[i] = b[i].min(bb[i]);
                            b[i + 3] = b[i + 3].max(bb[i + 3]);
                        }
                        b
                    }
                });
            }
        }
        let particle = resolve_tex(&m, Some("#particle"));
        let baked = Baked {
            quads,
            ao: m.ao,
            bounds,
            particle,
            builtin: m.builtin.clone(),
            display: m.display.clone(),
        };
        let index = self.baked.len();
        self.baked.push(baked);
        self.baked_key.insert(key, index);
        index
    }

    /// `_variants` (`models.js` 178-196), cached. Fills the cache and borrows
    /// it, so a cache hit allocates nothing (the JS keeps the same array).
    fn variants_of(&mut self, file: &str) -> &[VariantEntry] {
        if !self.variants.contains_key(file) {
            let parsed = self.parse_variants(file);
            self.variants.insert(file.to_string(), parsed);
        }
        &self.variants[file]
    }

    fn parse_variants(&mut self, file: &str) -> Vec<VariantEntry> {
        let mut out = Vec::new();
        let entry = self
            .blockstates
            .get(file)
            .and_then(|bs| bs.get("variants"))
            .cloned();
        if let Some(Json::Obj(variants)) = entry {
            for (key, val) in variants {
                let mut props = Vec::new();
                if key != "normal" && key != "all" && key != "inventory" {
                    for kv in key.split(',') {
                        let mut it = kv.split('=');
                        let k = it.next().unwrap_or("").to_string();
                        let v = it.next().map(str::to_string);
                        props.push((k, v));
                    }
                }
                out.push(VariantEntry { key, props, val });
            }
        }
        out
    }

    /// `findVariant` (`models.js 199-219`): exact key first, then the variant
    /// with the most matching properties.
    pub fn find_variant(&mut self, file: &str, props: &Json, exact: Option<&str>) -> Option<Json> {
        let idx = self.variants_of(file);
        if idx.is_empty() {
            return None;
        }
        if let Some(exact) = exact {
            if !exact.is_empty() {
                if let Some(e) = idx.iter().find(|v| v.key == exact) {
                    return Some(e.val.clone());
                }
            }
        }
        let mut best: Option<&Json> = None;
        let mut best_score = -1i32;
        for v in idx {
            let mut ok = true;
            let mut score = 0i32;
            for (k, val) in &v.props {
                let p = match props.get(k) {
                    Some(p) => p,
                    None => continue,
                };
                match val {
                    Some(val) if &p.js_string() == val => score += 1,
                    _ => {
                        ok = false;
                        break;
                    }
                }
            }
            if ok && score > best_score {
                best = Some(&v.val);
                best_score = score;
            }
        }
        best.cloned().or_else(|| idx.first().map(|v| v.val.clone()))
    }

    fn multipart_of(&mut self, file: &str) -> Option<std::rc::Rc<Vec<Json>>> {
        if let Some(p) = self.multipart.get(file) {
            return Some(std::rc::Rc::clone(p));
        }
        let parts = self
            .blockstates
            .get(file)
            .and_then(|bs| bs.get("multipart"))
            .and_then(Json::as_array)
            .map(|a| std::rc::Rc::new(a.to_vec()));
        if let Some(p) = &parts {
            self.multipart
                .insert(file.to_string(), std::rc::Rc::clone(p));
        }
        parts
    }

    /// `bakeVariant` (`models.js` 222-231): multipart, else the weighted
    /// variant's model with its `x`/`y`/`uvlock`.
    pub fn bake_variant(
        &mut self,
        file: &str,
        props: &Json,
        exact: Option<&str>,
        rand: f64,
        atlas: &dyn Atlas,
    ) -> Option<usize> {
        if let Some(parts) = self.multipart_of(file) {
            return Some(self.bake_multipart(file, &parts, props, rand, atlas));
        }
        let v = self.find_variant(file, props, exact)?;
        let pick = pick_weighted(&v, rand)?;
        Some(self.bake_variant_entry(&pick, atlas))
    }

    /// Whether `blockstates/<file>` exists in the bundle (`bs` in `getModel`).
    pub fn has_blockstate(&self, file: &str) -> bool {
        self.blockstates.contains_key(file)
    }

    /// `findVariant` when its answer is an **array** (a weighted variant list):
    /// `Array.isArray(variants)` in `Mesher.getModel`, which builds a multi model.
    pub fn find_variant_list(
        &mut self,
        file: &str,
        props: &Json,
        exact: Option<&str>,
    ) -> Option<Vec<Json>> {
        match self.find_variant(file, props, exact) {
            Some(Json::Arr(a)) => Some(a),
            _ => None,
        }
    }

    /// Bakes one variant entry as it appears in a weighted list.
    pub fn bake_entry(&mut self, v: &Json, atlas: &dyn Atlas) -> usize {
        self.bake_variant_entry(v, atlas)
    }

    fn bake_variant_entry(&mut self, v: &Json, atlas: &dyn Atlas) -> usize {
        let model = v.get("model").and_then(Json::as_str).unwrap_or("");
        let x = v.get("x").and_then(Json::as_f64).unwrap_or(0.0) as i32;
        let y = v.get("y").and_then(Json::as_f64).unwrap_or(0.0) as i32;
        let uvlock = v.get("uvlock").is_some_and(truthy);
        self.bake_model(model, x, y, uvlock, atlas)
    }

    /// `bakeMultipart` (`models.js` 234-262).
    pub fn bake_multipart(
        &mut self,
        file: &str,
        parts: &[Json],
        props: &Json,
        rand: f64,
        atlas: &dyn Atlas,
    ) -> usize {
        let mut picks: Vec<(usize, usize)> = Vec::new();
        for (i, part) in parts.iter().enumerate() {
            if let Some(when) = part.get("when") {
                if truthy(when) && !match_when(when, props) {
                    continue;
                }
            }
            let apply = match part.get("apply") {
                Some(a) => a,
                None => continue,
            };
            let picked = match pick_weighted(apply, rand) {
                Some(p) => p,
                None => continue,
            };
            let k = match apply.as_array() {
                Some(list) => list.iter().position(|e| *e == picked).unwrap_or(0),
                None => 0,
            };
            picks.push((i, k));
        }
        let pick_key: Vec<String> = picks.iter().map(|(i, k)| format!("{i}:{k}")).collect();
        let key = format!("mp|{file}|{}", pick_key.join(","));
        if let Some(&i) = self.baked_key.get(&key) {
            return i;
        }

        let mut quads: Vec<BakedQuad> = Vec::new();
        let mut bounds: Option<[f64; 6]> = None;
        let mut first: Option<usize> = None;
        for &(i, k) in &picks {
            let apply = match parts[i].get("apply") {
                Some(a) => a,
                None => continue,
            };
            let v = match apply.as_array() {
                Some(list) => match list.get(k) {
                    Some(v) => v.clone(),
                    None => continue,
                },
                None => apply.clone(),
            };
            let index = self.bake_variant_entry(&v, atlas);
            if first.is_none() {
                first = Some(index);
            }
            let m = &self.baked[index];
            quads.extend(m.quads.iter().cloned());
            if let Some(mb) = m.bounds {
                bounds = Some(match bounds {
                    None => mb,
                    Some(mut b) => {
                        for j in 0..3 {
                            b[j] = b[j].min(mb[j]);
                            b[j + 3] = b[j + 3].max(mb[j + 3]);
                        }
                        b
                    }
                });
            }
        }

        let baked = match first {
            Some(i) => {
                let f = &self.baked[i];
                Baked {
                    quads,
                    ao: f.ao,
                    bounds,
                    particle: f.particle.clone(),
                    builtin: None,
                    display: f.display.clone(),
                }
            }
            None => Baked {
                quads,
                ao: true,
                bounds,
                particle: None,
                builtin: None,
                display: Json::Obj(Vec::new()),
            },
        };
        let index = self.baked.len();
        self.baked.push(baked);
        self.baked_key.insert(key, index);
        index
    }

    pub fn baked(&self, index: usize) -> Option<&Baked> {
        self.baked.get(index)
    }

    pub fn baked_count(&self) -> usize {
        self.baked.len()
    }

    /// Resolved texture name for a `#variable`/bare face texture, for callers
    /// that want the sprite name without baking (block overlay, particles).
    pub fn resolve_texture(&mut self, name: &str, tex: Option<&str>) -> Option<String> {
        let m = self.resolve_model(name);
        resolve_tex(&m, tex)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::mc_render::json::parse;

    struct FixedAtlas;
    impl Atlas for FixedAtlas {
        fn uv(&self, tex: &str) -> Option<[f64; 4]> {
            if tex == "block/missing" {
                None
            } else {
                Some([0.5, 0.5, 0.75, 0.75])
            }
        }
        fn has_alpha(&self, tex: &str) -> bool {
            tex.contains("leaves")
        }
        fn uv_shrink(&self, _tex: &str) -> f64 {
            0.0
        }
    }

    fn store(models: &str, blockstates: &str) -> ModelStore {
        let bundle = format!("{{\"models\":{},\"blockstates\":{}}}", models, blockstates);
        ModelStore::from_bundle(&parse(&bundle).unwrap())
    }

    /// Expected values read off `models.js`: `defaultUV` for each direction on
    /// a full cube, then the `(i + rot) % 4` corner-index permutation.
    #[test]
    fn default_uv_matches_the_javascript_table() {
        let from = [0.0, 0.0, 0.0];
        let to = [16.0, 16.0, 16.0];
        assert_eq!(default_uv(0, from, to), [0.0, 0.0, 16.0, 16.0]);
        assert_eq!(default_uv(1, from, to), [0.0, 0.0, 16.0, 16.0]);
        assert_eq!(default_uv(2, from, to), [0.0, 0.0, 16.0, 16.0]);
        // A non-cube box exercises the negations.
        let a = [2.0, 0.0, 4.0];
        let b = [14.0, 8.0, 12.0];
        assert_eq!(default_uv(0, a, b), [2.0, 4.0, 14.0, 12.0]);
        assert_eq!(default_uv(1, a, b), [2.0, 4.0, 14.0, 12.0]);
        assert_eq!(default_uv(2, a, b), [2.0, 8.0, 14.0, 16.0]);
        assert_eq!(default_uv(3, a, b), [2.0, 8.0, 14.0, 16.0]);
        assert_eq!(default_uv(4, a, b), [4.0, 8.0, 12.0, 16.0]);
        assert_eq!(default_uv(5, a, b), [4.0, 8.0, 12.0, 16.0]);
    }

    /// `rotateDir`: -90 around Y maps north (0,0,-1) to east.
    #[test]
    fn rotate_dir_matches_vanilla_model_rotation() {
        assert_eq!(rotate_dir(2, 0, 90), 5);
        assert_eq!(rotate_dir(2, 0, 180), 3);
        assert_eq!(rotate_dir(2, 0, 270), 4);
        assert_eq!(rotate_dir(1, 180, 0), 0);
        // down, -90 about X: the normal becomes +z (south).
        assert_eq!(rotate_dir(0, 90, 0), 3);
        assert_eq!(rotate_dir(3, 0, 0), 3);
    }

    #[test]
    fn rotate_box_takes_rotated_min_max_over_16() {
        let b = rotate_box([0.0, 0.0, 0.0], [16.0, 8.0, 16.0], 0, 90);
        // 16x8x16 about the centre still spans 0..1 in x/z, 0..0.5 in y.
        assert_eq!(b, [0.0, 0.0, 0.0, 1.0, 0.5, 1.0]);
        let b = rotate_box([4.0, 0.0, 4.0], [12.0, 16.0, 12.0], 90, 0);
        assert_eq!(b, [0.25, 0.25, 0.0, 0.75, 0.75, 1.0]);
    }

    /// `pickWeighted`: `Math.abs(rand) % total`, first list entry on a tie.
    #[test]
    fn weighted_variants_pick_like_javascript() {
        let list = parse(r##"[{"model":"a"},{"model":"b","weight":3}]"##).unwrap();
        assert_eq!(
            pick_weighted(&list, 0.0)
                .unwrap()
                .get("model")
                .unwrap()
                .as_str(),
            Some("a")
        );
        assert_eq!(
            pick_weighted(&list, 1.0)
                .unwrap()
                .get("model")
                .unwrap()
                .as_str(),
            Some("b")
        );
        assert_eq!(
            pick_weighted(&list, 4.0)
                .unwrap()
                .get("model")
                .unwrap()
                .as_str(),
            Some("a")
        );
        // Negative hashes use the absolute value.
        assert_eq!(
            pick_weighted(&list, -3.0)
                .unwrap()
                .get("model")
                .unwrap()
                .as_str(),
            Some("b")
        );
        // A single object is returned as-is, `null` stays `null`.
        let one = parse(r##"{"model":"c"}"##).unwrap();
        assert_eq!(
            pick_weighted(&one, 0.0)
                .unwrap()
                .get("model")
                .unwrap()
                .as_str(),
            Some("c")
        );
        assert!(pick_weighted(&Json::Null, 0.0).is_none());
    }

    #[test]
    fn multipart_conditions_match_the_selector_rules() {
        let props = parse(r##"{"north":"true","east":"false","snowy":false}"##).unwrap();
        assert!(match_when(&parse(r##"{"north":"true"}"##).unwrap(), &props));
        assert!(!match_when(
            &parse(r##"{"south":"true"}"##).unwrap(),
            &props
        ));
        // `!` negates the whole `a|b` list.
        assert!(match_when(&parse(r##"{"east":"!true"}"##).unwrap(), &props));
        assert!(!match_when(
            &parse(r##"{"north":"!true|false"}"##).unwrap(),
            &props
        ));
        // A JSON boolean is compared against its string form.
        assert!(match_when(
            &parse(r##"{"snowy":"false"}"##).unwrap(),
            &props
        ));
        assert!(match_when(
            &parse(r##"{"OR":[{"south":"true"},{"north":"true"}]}"##).unwrap(),
            &props
        ));
        assert!(!match_when(
            &parse(r##"{"AND":[{"south":"true"},{"north":"true"}]}"##).unwrap(),
            &props
        ));
        // A missing property reads as `String(false)`.
        assert!(match_when(
            &parse(r##"{"south":"false"}"##).unwrap(),
            &props
        ));
    }

    #[test]
    fn resolve_model_walks_the_parent_chain_and_resolves_textures() {
        let s = store(
            r##"{
              "block/base": {"textures": {"all": "block/stone"}, "elements": [{"from":[0,0,0],"to":[16,16,16],
                "faces":{"up":{"texture":"#all","cullface":"up"}}}], "ambientocclusion": false},
              "block/child": {"parent": "minecraft:block/base", "textures": {"particle": "#all"}}
            }"##,
            "{}",
        );
        let mut s = s;
        let m = s.resolve_model("child");
        assert_eq!(m.name, "child");
        assert!(!m.ao);
        assert!(m.elements.is_some());
        assert_eq!(
            s.resolve_texture("child", Some("#particle")),
            Some("block/stone".to_string())
        );
        // The `block/` fallback applies when the bare name is absent.
        assert_eq!(
            s.resolve_texture("base", Some("#all")),
            Some("block/stone".to_string())
        );
        // Unknown models resolve to an empty model, not a panic.
        let empty = s.resolve_model("nope");
        assert!(empty.elements.is_none());
        assert!(empty.ao);
        assert_eq!(empty.gui_light, "side");
    }

    /// One `up` face on a full cube, no rotation: positions are the
    /// `FACE_CORNERS[1]` pattern / 16, UVs are `defaultUV(1)` mapped through
    /// the atlas rect `[0.5, 0.5, 0.75, 0.75]` (du = dv = 0.25/16).
    #[test]
    fn trig_table_covers_the_data_and_reports_a_miss() {
        clear_uncovered_trig();
        let quarter = std::f64::consts::FRAC_PI_2;
        let (c, sn) = js_cos_sin(quarter);
        assert_eq!(c.to_bits(), 0x3c91_a626_3314_5c07);
        assert_eq!(sn, 1.0);
        assert!(uncovered_trig_angles().is_empty());
        // An angle the client's data does not use must be reported loudly.
        let odd = 1.0;
        let (c, sn) = js_cos_sin(odd);
        assert_eq!((c, sn), (odd.cos(), odd.sin()));
        assert_eq!(uncovered_trig_angles(), vec![odd]);
        clear_uncovered_trig();
        assert!(uncovered_trig_angles().is_empty());
    }

    #[test]
    fn bakes_a_full_cube_face_byte_exactly() {
        let mut s = store(
            r##"{"block/cube": {"textures": {"all": "block/stone", "particle": "#all"},
                 "elements": [{"from": [0,0,0], "to": [16,16,16],
                   "faces": {"up": {"texture": "#all", "cullface": "up", "tintindex": 0}}}]}}"##,
            "{}",
        );
        let idx = s.bake_model("block/cube", 0, 0, false, &FixedAtlas);
        let b = s.baked(idx).unwrap();
        assert_eq!(b.quads.len(), 1);
        let q = &b.quads[0];
        assert_eq!(q.dir, 1);
        assert_eq!(q.cull, 1);
        assert_eq!(q.tint, 0);
        assert!(q.shade);
        assert!(!q.alpha);
        assert_eq!(q.pos[0..3], [0.0, 1.0, 0.0]);
        assert_eq!(q.pos[3..6], [0.0, 1.0, 1.0]);
        assert_eq!(q.pos[6..9], [1.0, 1.0, 1.0]);
        assert_eq!(q.pos[9..12], [1.0, 1.0, 0.0]);
        // defaultUV(1) = [0,0,16,16] -> [0,0,1,1] in texture space -> atlas.
        assert_eq!(q.uv[0], 0.5);
        assert_eq!(q.uv[1], 0.5);
        assert_eq!(q.uv[2], 0.5);
        assert_eq!(q.uv[3], 0.75);
        assert_eq!(q.uv[4], 0.75);
        assert_eq!(q.uv[5], 0.75);
        assert_eq!(q.uv[6], 0.75);
        assert_eq!(q.uv[7], 0.5);
        assert_eq!(b.bounds, Some([0.0, 0.0, 0.0, 1.0, 1.0, 1.0]));
        assert_eq!(b.particle, Some("block/stone".to_string()));
    }

    #[test]
    fn a_face_without_an_atlas_sprite_uses_the_stone_fallback() {
        // `Atlas.uv` (`render/atlas.js`): `entries.get(name) || entries.get('block/stone')`.
        let mut s = store(
            r##"{"block/x": {"textures": {"all": "block/missing"},
                 "elements": [{"from": [0,0,0], "to": [16,16,16], "faces": {"up": {"texture": "#all"}}}]}}"##,
            "{}",
        );
        let idx = s.bake_model("block/x", 0, 0, false, &FixedAtlas);
        assert_eq!(s.baked(idx).unwrap().quads.len(), 1);
    }

    /// With no sprite at all — not even the fallback — the face is dropped,
    /// exactly like `_bakeFace`'s `if (!auv) return null`.
    #[test]
    fn a_face_without_any_sprite_is_dropped() {
        struct EmptyAtlas;
        impl Atlas for EmptyAtlas {
            fn uv(&self, _tex: &str) -> Option<[f64; 4]> {
                None
            }
            fn has_alpha(&self, _tex: &str) -> bool {
                false
            }
            fn uv_shrink(&self, _tex: &str) -> f64 {
                0.0
            }
        }
        let mut s = store(
            r##"{"block/x": {"textures": {"all": "block/missing"},
                 "elements": [{"from": [0,0,0], "to": [16,16,16], "faces": {"up": {"texture": "#all"}}}]}}"##,
            "{}",
        );
        let idx = s.bake_model("block/x", 0, 0, false, &EmptyAtlas);
        assert!(s.baked(idx).unwrap().quads.is_empty());
    }

    /// A `stone`-style weighted variant list: `bakeVariant` with `rand = 0`
    /// takes the first entry, with `rand = 1` the second.
    #[test]
    fn bake_variant_selects_weighted_entries_and_rotations() {
        let mut s = store(
            r##"{"block/m": {"textures": {"all": "block/stone"},
                 "elements": [{"from": [0,0,0], "to": [16,16,16], "faces": {"up": {"texture": "#all"}}}]}}"##,
            r##"{"stone": {"variants": {"": [{"model": "block/m"}, {"model": "block/m", "y": 180}]}}}"##,
        );
        let props = Json::Obj(Vec::new());
        let a = s
            .bake_variant("stone", &props, None, 0.0, &FixedAtlas)
            .unwrap();
        let b = s
            .bake_variant("stone", &props, None, 1.0, &FixedAtlas)
            .unwrap();
        assert_ne!(a, b);
        assert_eq!(s.baked(a).unwrap().quads[0].dir, 1);
        // 180 around Y keeps `up` as `up`; the x/z corners swap.
        let q = &s.baked(b).unwrap().quads[0];
        assert_eq!(q.dir, 1);
        assert_eq!(q.pos[0..3], [1.0, 1.0, 1.0]);
    }

    #[test]
    fn multipart_unions_matching_parts() {
        let mut s = store(
            r##"{"block/post": {"textures": {"p": "block/stone"},
                 "elements": [{"from": [6,0,6], "to": [10,16,10], "faces": {"up": {"texture": "#p"}}}]},
                "block/side": {"textures": {"p": "block/stone"},
                 "elements": [{"from": [0,0,7], "to": [16,16,9], "faces": {"up": {"texture": "#p"}}}]}}"##,
            r##"{"fence": {"multipart": [
                 {"apply": {"model": "block/post"}},
                 {"apply": {"model": "block/side"}, "when": {"north": "true"}},
                 {"apply": {"model": "block/side", "y": 90}, "when": {"east": "true"}}]}}"##,
        );
        let none = parse(r##"{"north":"false","east":"false"}"##).unwrap();
        let i = s
            .bake_variant("fence", &none, None, 0.0, &FixedAtlas)
            .unwrap();
        assert_eq!(s.baked(i).unwrap().quads.len(), 1);
        assert_eq!(
            s.baked(i).unwrap().bounds,
            Some([0.375, 0.0, 0.375, 0.625, 1.0, 0.625])
        );

        let both = parse(r##"{"north":"true","east":"true"}"##).unwrap();
        let i = s
            .bake_variant("fence", &both, None, 0.0, &FixedAtlas)
            .unwrap();
        assert_eq!(s.baked(i).unwrap().quads.len(), 3);
        // The union spans the full block.
        assert_eq!(
            s.baked(i).unwrap().bounds,
            Some([0.0, 0.0, 0.0, 1.0, 1.0, 1.0])
        );
    }

    #[test]
    fn find_variant_prefers_exact_then_the_best_subset() {
        let mut s = store(
            "{}",
            r##"{"slab": {"variants": {"type=bottom": {"model": "b"}, "type=top": {"model": "t"},
                 "waterlogged=false": {"model": "w"}}}}"##,
        );
        let p = parse(r##"{"type":"top"}"##).unwrap();
        assert_eq!(
            s.find_variant("slab", &p, None)
                .unwrap()
                .get("model")
                .unwrap()
                .as_str(),
            Some("t")
        );
        let p = parse(r##"{"type":"double"}"##).unwrap();
        // No property matches: the first *matching* variant wins. `waterlogged`
        // is absent from the query, so it scores 0 and beats the failures.
        assert_eq!(
            s.find_variant("slab", &p, None)
                .unwrap()
                .get("model")
                .unwrap()
                .as_str(),
            Some("w")
        );
        assert!(s.find_variant("missing", &p, None).is_none());
    }

    #[test]
    fn builtin_models_resolve_without_elements() {
        let mut s = store(r##"{"item/apple": {"parent": "builtin/generated"}}"##, "{}");
        let idx = s.bake_model("item/apple", 0, 0, false, &FixedAtlas);
        let b = s.baked(idx).unwrap();
        assert!(b.quads.is_empty());
        assert_eq!(b.builtin.as_deref(), Some("builtin/generated"));
    }
}
