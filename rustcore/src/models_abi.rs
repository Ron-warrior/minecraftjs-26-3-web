//! `k_models_*` — the ABI for `crate::mc_render::models` (the `models.js` port).
//!
//! Layouts and semantics are specified in `rust/MODELS-ABI.md`; the driver is
//! `tools/models-bench.mjs`. Every export tolerates null pointers and malformed
//! input: an unknown index answers `-1`, a bad bundle answers `0`, and no path
//! panics across the ABI.
//!
//! As in `section_abi`, the store lives in `static mut` and is only ever
//! reached through `core::ptr::addr_of_mut!` (wasm without threads is
//! single-threaded).

use std::collections::HashMap;

use crate::mc_render::json;
use crate::mc_render::models::{Atlas, Baked, ModelStore};

/// One registered sprite: `atlas.uv(name)`, `hasAlpha(name)`, `uvShrink(name)`
/// and the index used by the dump's `tex_id`.
struct AtlasEntry {
    uv: Option<[f64; 4]>,
    alpha: bool,
    shrink: f64,
    index: u32,
}

pub(crate) static mut MODELS: Option<ModelStore> = None;
static mut ATLAS: Option<HashMap<String, AtlasEntry>> = None;
static mut ATLAS_NEXT: u32 = 0;

pub(crate) struct GlobalAtlas;

/// The one atlas the wasm side bakes against (reads the `ATLAS` map).
pub(crate) const GLOBAL_ATLAS: GlobalAtlas = GlobalAtlas;

impl Atlas for GlobalAtlas {
    fn uv(&self, tex: &str) -> Option<[f64; 4]> {
        // SAFETY: single-threaded; the map is only mutated by `k_models_atlas`
        // and `k_models_begin`, never while a bake is running.
        let map = unsafe { (*core::ptr::addr_of!(ATLAS)).as_ref() };
        map.and_then(|m| m.get(tex)).and_then(|e| e.uv)
    }

    fn has_alpha(&self, tex: &str) -> bool {
        let map = unsafe { (*core::ptr::addr_of!(ATLAS)).as_ref() };
        map.and_then(|m| m.get(tex))
            .map(|e| e.alpha)
            .unwrap_or(false)
    }

    fn uv_shrink(&self, tex: &str) -> f64 {
        let map = unsafe { (*core::ptr::addr_of!(ATLAS)).as_ref() };
        map.and_then(|m| m.get(tex))
            .map(|e| e.shrink)
            .unwrap_or(0.0)
    }
}

fn atlas_index(tex: &str) -> u32 {
    let map = unsafe { (*core::ptr::addr_of!(ATLAS)).as_ref() };
    map.and_then(|m| m.get(tex))
        .map(|e| e.index)
        .unwrap_or(u32::MAX)
}

/// Runs `f` on the model store, if one has been created by `k_models_begin`.
pub(crate) fn with_store<R>(f: impl FnOnce(&mut ModelStore) -> R) -> Option<R> {
    // SAFETY: single-threaded; the reference is confined to the call.
    let slot = unsafe { (*core::ptr::addr_of_mut!(MODELS)).as_mut() }?;
    Some(f(slot))
}

fn store() -> *mut Option<ModelStore> {
    core::ptr::addr_of_mut!(MODELS)
}

/// Copies `len` bytes from linear memory; a null pointer yields an empty vec.
unsafe fn read_bytes(ptr: u32, len: u32) -> Vec<u8> {
    if ptr == 0 || len == 0 {
        return Vec::new();
    }
    let mut out = vec![0u8; len as usize];
    unsafe { core::ptr::copy_nonoverlapping(ptr as *const u8, out.as_mut_ptr(), len as usize) };
    out
}

unsafe fn read_str(ptr: u32, len: u32) -> Option<String> {
    let bytes = unsafe { read_bytes(ptr, len) };
    if bytes.is_empty() {
        return None;
    }
    String::from_utf8(bytes).ok()
}

/// Clears the store, the atlas table and the texture counter.
#[no_mangle]
pub extern "C" fn k_models_begin() {
    // SAFETY: single-threaded writes; no reference outlives the call.
    unsafe {
        *core::ptr::addr_of_mut!(MODELS) = Some(ModelStore::new());
        *core::ptr::addr_of_mut!(ATLAS) = Some(HashMap::new());
        *core::ptr::addr_of_mut!(ATLAS_NEXT) = 0;
    }
    crate::section_abi::invalidate_resolution();
}

/// Parses the `{models, blockstates}` bundle. Returns `1` on success, `0` when
/// the JSON is malformed or the pointer is null.
#[no_mangle]
pub extern "C" fn k_models_bundle(ptr: u32, len: u32) -> u32 {
    let bytes = unsafe { read_bytes(ptr, len) };
    match json::parse_bytes(&bytes) {
        Ok(bundle) => {
            let s = ModelStore::from_bundle(&bundle);
            // SAFETY: single-threaded store swap.
            unsafe {
                *core::ptr::addr_of_mut!(MODELS) = Some(s);
                if (*core::ptr::addr_of!(ATLAS)).is_none() {
                    *core::ptr::addr_of_mut!(ATLAS) = Some(HashMap::new());
                }
            }
            crate::section_abi::invalidate_resolution();
            1
        }
        Err(_) => 0,
    }
}

/// Registers one texture name with the numbers the JS atlas returns for it.
#[no_mangle]
#[allow(clippy::too_many_arguments)]
pub extern "C" fn k_models_atlas(
    ptr: u32,
    len: u32,
    has_uv: u32,
    u0: f64,
    v0: f64,
    u1: f64,
    v1: f64,
    has_alpha: u32,
    shrink: f64,
) {
    let name = match unsafe { read_str(ptr, len) } {
        Some(n) => n,
        None => return,
    };
    // SAFETY: single-threaded map insert; the counter is monotonic.
    unsafe {
        if (*core::ptr::addr_of!(ATLAS)).is_none() {
            *core::ptr::addr_of_mut!(ATLAS) = Some(HashMap::new());
        }
        let next = *core::ptr::addr_of!(ATLAS_NEXT);
        *core::ptr::addr_of_mut!(ATLAS_NEXT) = next.wrapping_add(1);
        if let Some(map) = (*core::ptr::addr_of_mut!(ATLAS)).as_mut() {
            map.insert(
                name,
                AtlasEntry {
                    uv: if has_uv != 0 {
                        Some([u0, v0, u1, v1])
                    } else {
                        None
                    },
                    alpha: has_alpha != 0,
                    shrink,
                    index: next,
                },
            );
        }
    }
    // Baked quads embed the old UVs/alpha/shrink; force the next build to
    // realise models again against the updated atlas.
    crate::section_abi::invalidate_resolution();
}

/// `ModelStore.bakeVariant(file, props, exact, rand)`. Returns the baked index
/// or `-1`.
#[no_mangle]
#[allow(clippy::too_many_arguments)]
pub extern "C" fn k_models_bake(
    file_ptr: u32,
    file_len: u32,
    props_ptr: u32,
    props_len: u32,
    exact_ptr: u32,
    exact_len: u32,
    rand: f64,
) -> i32 {
    let file = match unsafe { read_str(file_ptr, file_len) } {
        Some(f) => f,
        None => return -1,
    };
    let props = match json::parse_bytes(&unsafe { read_bytes(props_ptr, props_len) }) {
        Ok(p) => p,
        Err(_) => json::Json::Obj(Vec::new()),
    };
    let exact = unsafe { read_str(exact_ptr, exact_len) };
    let atlas = GlobalAtlas;
    // SAFETY: single-threaded; the store is replaced only by `begin`/`bundle`.
    let s = unsafe { (*store()).as_mut() };
    let s = match s {
        Some(s) => s,
        None => return -1,
    };
    match s.bake_variant(&file, &props, exact.as_deref(), rand, &atlas) {
        Some(i) => i as i32,
        None => -1,
    }
}

/// `ModelStore.bakeModel(name, rx, ry, uvlock)`. Returns the baked index or `-1`.
#[no_mangle]
pub extern "C" fn k_models_bake_model(
    name_ptr: u32,
    name_len: u32,
    rx: i32,
    ry: i32,
    uvlock: u32,
) -> i32 {
    let name = match unsafe { read_str(name_ptr, name_len) } {
        Some(n) => n,
        None => return -1,
    };
    let atlas = GlobalAtlas;
    let s = unsafe { (*store()).as_mut() };
    match s {
        Some(s) => s.bake_model(&name, rx, ry, uvlock != 0, &atlas) as i32,
        None => -1,
    }
}

/// Number of cached baked models.
#[no_mangle]
pub extern "C" fn k_models_baked_count() -> u32 {
    let s = unsafe { (*store()).as_ref() };
    s.as_ref().map(|s| s.baked_count() as u32).unwrap_or(0)
}

struct Writer<'a> {
    out: &'a mut [u8],
    at: usize,
}

impl Writer<'_> {
    fn u8(&mut self, v: u8) {
        self.out[self.at] = v;
        self.at += 1;
    }
    fn i8(&mut self, v: i8) {
        self.u8(v as u8);
    }
    fn u32(&mut self, v: u32) {
        self.out[self.at..self.at + 4].copy_from_slice(&v.to_le_bytes());
        self.at += 4;
    }
    fn f64(&mut self, v: f64) {
        self.out[self.at..self.at + 8].copy_from_slice(&v.to_bits().to_le_bytes());
        self.at += 8;
    }
    fn bytes(&mut self, v: &[u8]) {
        self.out[self.at..self.at + v.len()].copy_from_slice(v);
        self.at += v.len();
    }
}

/// Bytes the canonical dump of `b` needs.
fn dump_size(b: &Baked) -> usize {
    let var = b.particle.as_ref().map(|s| s.len()).unwrap_or(0)
        + b.builtin.as_ref().map(|s| s.len()).unwrap_or(0);
    4 + b.quads.len() * 176 + 1 + 1 + 48 + 4 + 4 + var
}

fn dump_into(b: &Baked, out: &mut [u8]) -> usize {
    let need = dump_size(b);
    if out.len() < need {
        return usize::MAX;
    }
    let mut w = Writer { out, at: 0 };
    w.u32(b.quads.len() as u32);
    for q in &b.quads {
        w.u8(q.dir);
        w.i8(q.cull);
        w.i8(q.tint);
        w.u8(u8::from(q.shade) | (u8::from(q.alpha) << 1));
        w.u32(atlas_index(&q.tex));
        for v in &q.pos {
            w.f64(*v);
        }
        for v in &q.uv {
            w.f64(*v);
        }
        for _ in 0..8 {
            w.u8(0);
        }
    }
    w.u8(u8::from(b.ao));
    match b.bounds {
        Some(bounds) => {
            w.u8(1);
            for v in bounds {
                w.f64(v);
            }
        }
        None => {
            w.u8(0);
            for _ in 0..6 {
                w.f64(0.0);
            }
        }
    }
    match &b.particle {
        Some(p) => {
            w.u32(p.len() as u32);
            match &b.builtin {
                Some(s) => w.u32(s.len() as u32),
                None => w.u32(u32::MAX),
            }
            w.bytes(p.as_bytes());
            if let Some(s) = &b.builtin {
                w.bytes(s.as_bytes());
            }
        }
        None => {
            w.u32(u32::MAX);
            match &b.builtin {
                Some(s) => w.u32(s.len() as u32),
                None => w.u32(u32::MAX),
            }
            if let Some(s) = &b.builtin {
                w.bytes(s.as_bytes());
            }
        }
    }
    w.at
}

/// Writes the canonical dump of baked model `index`. Returns the byte count, or
/// `0xFFFFFFFF` for an unknown index or a too-small buffer.
#[no_mangle]
pub extern "C" fn k_models_dump(index: u32, out: u32, cap: u32) -> u32 {
    if out == 0 {
        return u32::MAX;
    }
    let s = match unsafe { (*store()).as_ref() } {
        Some(s) => s,
        None => return u32::MAX,
    };
    let b = match s.baked(index as usize) {
        Some(b) => b,
        None => return u32::MAX,
    };
    let need = dump_size(b);
    if need > cap as usize {
        return u32::MAX;
    }
    // SAFETY: the caller guarantees `cap` writable bytes at `out`, and `need`
    // was just checked against `cap`.
    let slice = unsafe { core::slice::from_raw_parts_mut(out as *mut u8, cap as usize) };
    match dump_into(b, slice) {
        usize::MAX => u32::MAX,
        n => n as u32,
    }
}

/// Bytes one dumped bake needs, including texture names.
fn named_size(b: &Baked) -> usize {
    let names: usize = b.quads.iter().map(|q| q.tex.len() + 4).sum();
    let particle = b.particle.as_ref().map(|s| s.len() + 4).unwrap_or(4);
    let builtin = b.builtin.as_ref().map(|s| s.len() + 4).unwrap_or(4);
    4 + b.quads.len() * 168 + names + 1 + 48 + 1 + particle + builtin
}

/// The same canonical dump as `k_models_dump`, but every quad carries its
/// texture NAME instead of an atlas index, so a host can compare two bakers
/// that number their sprites differently.
///
/// Layout (little-endian): `u32 quads`, then per quad `u8 dir`, `i8 cull`,
/// `i8 tint`, `u8 flags` (bit 0 shade, bit 1 alpha), `u32 tex_len` + bytes,
/// `12 f64 pos`, `8 f64 uv`; then `u8 has_bounds` + `6 f64`, `u8 ao`,
/// `u32 particle_len` + bytes, `u32 builtin_len` + bytes. A length of
/// `0xFFFFFFFF` means `null`.
fn named_into(b: &Baked, out: &mut [u8]) -> usize {
    let need = named_size(b);
    if out.len() < need {
        return usize::MAX;
    }
    let mut w = Writer { out, at: 0 };
    w.u32(b.quads.len() as u32);
    for q in &b.quads {
        w.u8(q.dir);
        w.i8(q.cull);
        w.i8(q.tint);
        w.u8(u8::from(q.shade) | (u8::from(q.alpha) << 1));
        w.u32(q.tex.len() as u32);
        w.bytes(q.tex.as_bytes());
        for v in &q.pos {
            w.f64(*v);
        }
        for v in &q.uv {
            w.f64(*v);
        }
    }
    w.u8(u8::from(b.ao));
    match b.bounds {
        Some(bounds) => {
            w.u8(1);
            for v in bounds {
                w.f64(v);
            }
        }
        None => {
            w.u8(0);
            for _ in 0..6 {
                w.f64(0.0);
            }
        }
    }
    match &b.particle {
        Some(p) => {
            w.u32(p.len() as u32);
            w.bytes(p.as_bytes());
        }
        None => w.u32(u32::MAX),
    }
    match &b.builtin {
        Some(s) => {
            w.u32(s.len() as u32);
            w.bytes(s.as_bytes());
        }
        None => w.u32(u32::MAX),
    }
    w.at
}

/// Bakes one model and writes the named dump. `cap == 0` only measures.
/// Returns the required bytes, or `0xFFFFFFFF` on a bad name or a short buffer.
#[no_mangle]
#[allow(clippy::too_many_arguments)]
pub extern "C" fn k_models_quads_model(
    name_ptr: u32,
    name_len: u32,
    rx: i32,
    ry: i32,
    uvlock: u32,
    out: u32,
    cap: u32,
) -> u32 {
    let name = match unsafe { read_str(name_ptr, name_len) } {
        Some(n) => n,
        None => return u32::MAX,
    };
    let atlas = GlobalAtlas;
    let s = match unsafe { (*store()).as_mut() } {
        Some(s) => s,
        None => return u32::MAX,
    };
    let index = s.bake_model(&name, rx, ry, uvlock != 0, &atlas);
    let need = match s.baked(index) {
        Some(b) => named_size(b),
        None => return u32::MAX,
    };
    if u32::try_from(need).is_err() {
        return u32::MAX;
    }
    if cap == 0 {
        return need as u32;
    }
    if (cap as usize) < need {
        return u32::MAX;
    }
    // SAFETY: the caller guarantees `cap` writable bytes at `out`; `need` was
    // just checked against `cap`.
    let slice = unsafe { core::slice::from_raw_parts_mut(out as *mut u8, cap as usize) };
    let b = match s.baked(index) {
        Some(b) => b,
        None => return u32::MAX,
    };
    match named_into(b, slice) {
        usize::MAX => u32::MAX,
        n => n as u32,
    }
}

/// `bakeVariant(file, props, exact, rand)` + the named dump. `cap == 0` only
/// measures. Returns the required bytes or `0xFFFFFFFF`.
#[no_mangle]
#[allow(clippy::too_many_arguments)]
pub extern "C" fn k_models_quads_variant(
    file_ptr: u32,
    file_len: u32,
    props_ptr: u32,
    props_len: u32,
    exact_ptr: u32,
    exact_len: u32,
    rand: f64,
    out: u32,
    cap: u32,
) -> u32 {
    let file = match unsafe { read_str(file_ptr, file_len) } {
        Some(f) => f,
        None => return u32::MAX,
    };
    let props = match json::parse_bytes(&unsafe { read_bytes(props_ptr, props_len) }) {
        Ok(p) => p,
        Err(_) => json::Json::Obj(Vec::new()),
    };
    let exact = unsafe { read_str(exact_ptr, exact_len) };
    let atlas = GlobalAtlas;
    let s = match unsafe { (*store()).as_mut() } {
        Some(s) => s,
        None => return u32::MAX,
    };
    let index = match s.bake_variant(&file, &props, exact.as_deref(), rand, &atlas) {
        Some(i) => i,
        None => return u32::MAX,
    };
    let need = match s.baked(index) {
        Some(b) => named_size(b),
        None => return u32::MAX,
    };
    if cap == 0 {
        return need as u32;
    }
    if (cap as usize) < need {
        return u32::MAX;
    }
    let slice = unsafe { core::slice::from_raw_parts_mut(out as *mut u8, cap as usize) };
    let b = match s.baked(index) {
        Some(b) => b,
        None => return u32::MAX,
    };
    match named_into(b, slice) {
        usize::MAX => u32::MAX,
        n => n as u32,
    }
}

/// Trig angles that were not in the V8 bit table (see
/// `crate::mc_render::models::uncovered_trig_angles`). The driver fails when this is
/// non-zero: a model used an angle whose JavaScript bits are not captured.
#[no_mangle]
pub extern "C" fn k_models_trig_misses() -> u32 {
    crate::mc_render::models::uncovered_trig_angles().len() as u32
}

/// The `i`-th uncovered angle in radians, or `NaN` past the end.
#[no_mangle]
pub extern "C" fn k_models_trig_miss(i: u32) -> f64 {
    crate::mc_render::models::uncovered_trig_angles()
        .get(i as usize)
        .copied()
        .unwrap_or(f64::NAN)
}

/// Clears the uncovered-angle record.
#[no_mangle]
pub extern "C" fn k_models_trig_clear() {
    crate::mc_render::models::clear_uncovered_trig();
}
