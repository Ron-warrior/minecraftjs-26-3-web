// features_tpl.rs — Rust implementations of the 26.3 TemplateFeature and
// FossilFeature placed features.
//
// The feature table appends the real .nbt template blocks (in palette/NBT
// order) for every template referenced by a template/fossil feature, plus a
// precomputed orientation row for each state the templates or processors use.
// This mirrors app/js/local/vanilla26/features-gap-g3-263.js (TemplateFeature)
// and features-gap-g4-263.js (FossilFeature), including vanilla draw order,
// half-size placement offsets, clip, block_rot / rule / protected_blocks
// processors, positional JavaRandom loot seeds and the APPLY_WATERLOGGING
// cell state rule.
#![allow(static_mut_refs)]
#![allow(clippy::too_many_arguments)]

use crate::features::*;
use crate::features::{feature_record_push, FeatureRecord};
use crate::features_gap::*;

const MAX_FTPL: usize = 256;
static mut FTPL_READY: bool = false;
static mut FTPL_N: usize = 0;
static mut FTPL_PTRS: [usize; MAX_FTPL] = [0; MAX_FTPL];
static mut FTPL_IDS: [i32; MAX_FTPL] = [-1; MAX_FTPL];
static mut FTPL_ORIENT_PTR: usize = 0;
static mut FTPL_ORIENT_N: usize = 0;

const J_OBJ: i32 = 170;
const J_ARR: i32 = 171;
const J_STR: i32 = 172;
const J_NUM: i32 = 173;
const J_BOOL: i32 = 174;
const J_NULL: i32 = 175;

#[inline(always)]
unsafe fn rdu16(p: usize) -> i32 {
    core::ptr::read_unaligned(p as *const u16) as i32
}
#[inline(always)]
unsafe fn rdu16u(p: usize) -> u16 {
    core::ptr::read_unaligned(p as *const u16)
}
#[inline(always)]
unsafe fn rdu32(p: usize) -> u32 {
    core::ptr::read_unaligned(p as *const u32)
}
#[inline(always)]
unsafe fn rdu8(p: usize) -> u8 {
    *(p as *const u8)
}

#[inline(always)]
fn bare(s: &str) -> &str {
    s.strip_prefix("minecraft:").unwrap_or(s)
}

unsafe fn fi(node: i32, key: &str, def: i32) -> i32 {
    let v = jfield(node, key);
    if jkind(v) == J_NUM { jint(v) } else { def }
}
unsafe fn fd(node: i32, key: &str, def: f64) -> f64 {
    let v = jfield(node, key);
    if jkind(v) == J_NUM { jnum(v) } else { def }
}

/// Parse the appended feature-template section. Returns false (feature
/// templates unavailable) for an old table without the section.
pub(crate) unsafe fn ftpl_setup(start: usize, end: usize) -> bool {
    FTPL_READY = false;
    FTPL_N = 0;
    if start == 0 || start.checked_add(4).map_or(true, |v| v > end) {
        return false;
    }
    let n = rdu32(start) as usize;
    if n > MAX_FTPL {
        return false;
    }
    let mut q = start + 4;
    let mut i = 0usize;
    while i < n {
        if q.checked_add(12).map_or(true, |v| v > end) {
            return false;
        }
        FTPL_PTRS[i] = q;
        FTPL_IDS[i] = rdu32(q) as i32;
        let palc = rdu16(q + 10) as usize;
        q += 12;
        let mut p = 0usize;
        while p < palc {
            if q.checked_add(4).map_or(true, |v| v > end) {
                return false;
            }
            let cnt = rdu32(q) as usize;
            q += 4;
            let bytes = match cnt.checked_mul(9) {
                Some(v) => v,
                None => return false,
            };
            if q.checked_add(bytes).map_or(true, |v| v > end) {
                return false;
            }
            q += bytes;
            p += 1;
        }
        i += 1;
    }
    if q.checked_add(4).map_or(true, |v| v > end) {
        return false;
    }
    let on = rdu32(q) as usize;
    q += 4;
    let obytes = match on.checked_mul(26) {
        Some(v) => v,
        None => return false,
    };
    if q.checked_add(obytes).map_or(true, |v| v > end) {
        return false;
    }
    FTPL_ORIENT_PTR = q;
    FTPL_ORIENT_N = on;
    FTPL_N = n;
    FTPL_READY = true;
    true
}

unsafe fn find_template(id: &str) -> Option<usize> {
    if !FTPL_READY {
        return None;
    }
    let want = bare(id).as_bytes();
    let mut i = 0usize;
    while i < FTPL_N {
        let sid = FTPL_IDS[i];
        if str_bytes(sid) == want {
            return Some(FTPL_PTRS[i]);
        }
        i += 1;
    }
    None
}

#[inline(always)]
unsafe fn tpl_sx(t: usize) -> i32 { rdu16(t + 4) }
#[inline(always)]
unsafe fn tpl_sy(t: usize) -> i32 { rdu16(t + 6) }
#[inline(always)]
unsafe fn tpl_sz(t: usize) -> i32 { rdu16(t + 8) }
#[inline(always)]
unsafe fn tpl_palettes(t: usize) -> i32 { rdu16(t + 10) }

/// (pointer to first block, block count) for palette `pidx`.
unsafe fn palette_at(t: usize, pidx: usize) -> Option<(usize, usize)> {
    let palc = tpl_palettes(t) as usize;
    if pidx >= palc {
        return None;
    }
    let mut q = t + 12;
    let mut p = 0usize;
    while p < pidx {
        let cnt = rdu32(q) as usize;
        q += 4 + cnt * 9;
        p += 1;
    }
    let cnt = rdu32(q) as usize;
    Some((q + 4, cnt))
}

/// Oriented state for rotation 0..3 and mirror NONE, from the build-time
/// orientation table. Unknown states stay unchanged (build validates the set).
unsafe fn orient_state(state: i32, rot: i32) -> i32 {
    if !FTPL_READY || FTPL_ORIENT_N == 0 || state < 0 {
        return state;
    }
    let target = state as u16;
    let mut lo = 0usize;
    let mut hi = FTPL_ORIENT_N;
    while lo < hi {
        let mid = (lo + hi) >> 1;
        let key = rdu16u(FTPL_ORIENT_PTR + mid * 26);
        if key < target {
            lo = mid + 1;
        } else {
            hi = mid;
        }
    }
    if lo < FTPL_ORIENT_N && rdu16u(FTPL_ORIENT_PTR + lo * 26) == target {
        let r = ((rot % 4 + 4) % 4) as usize;
        return rdu16(FTPL_ORIENT_PTR + lo * 26 + 2 + r * 3 * 2);
    }
    state
}

// ---------------------------------------------------------------------------
// positional JavaRandom (RuleProcessor / append_loot use Mth.getSeed)
// ---------------------------------------------------------------------------
struct JLcg {
    s: u64,
}

impl JLcg {
    fn new(seed: i64) -> JLcg {
        JLcg { s: ((seed as u64) ^ 0x5DEECE66D) & 0xFFFF_FFFF_FFFF }
    }
    fn next(&mut self, bits: u32) -> i32 {
        self.s = self.s.wrapping_mul(0x5DEECE66D).wrapping_add(0xB) & 0xFFFF_FFFF_FFFF;
        let sh = 48 - bits;
        let v = (self.s >> sh) as u32;
        if bits == 32 {
            v as i32
        } else {
            (v & ((1u32 << bits) - 1)) as i32
        }
    }
    fn next_float(&mut self) -> f64 {
        (self.next(24) as f64) / 16777216.0
    }
    fn next_long(&mut self) -> u64 {
        // Java's ((long)next(32) << 32) + next(32): both halves are signed
        // ints widened to long, so a low half with bit 31 set subtracts 2^32.
        let hi = self.next(32) as i64;
        let lo = self.next(32) as i64;
        hi.wrapping_shl(32).wrapping_add(lo) as u64
    }
}

/// Mth.getSeed(x,y,z): signed 64-bit, exact for negative coordinates.
fn mth_get_seed(x: i32, y: i32, z: i32) -> i64 {
    let xi = x.wrapping_mul(3129871);
    let zp = (z as i64).wrapping_mul(116129781);
    let s = (xi as i64) ^ zp ^ (y as i64);
    let mixed = s.wrapping_mul(s).wrapping_mul(42317861).wrapping_add(s.wrapping_mul(11));
    mixed >> 16
}

// ---------------------------------------------------------------------------
// state providers / predicate helpers
// ---------------------------------------------------------------------------
fn strip_props(s: &str) -> &str {
    match s.find('[') {
        Some(i) => &s[..i],
        None => s,
    }
}

unsafe fn parse_state_str_full(s: &str) -> i32 {
    let s = s.trim();
    let (name_part, props) = match s.find('[') {
        Some(i) => {
            if s.ends_with(']') {
                (&s[..i], Some(&s[i + 1..s.len() - 1]))
            } else {
                (&s[..i], None)
            }
        }
        None => (s, None),
    };
    let mut st = state_named(bare(name_part));
    if st < 0 {
        return -1;
    }
    if let Some(ps) = props {
        for kv in ps.split(',') {
            if kv.is_empty() {
                continue;
            }
            if let Some(eq) = kv.find('=') {
                let k = kv[..eq].trim();
                let v = kv[eq + 1..].trim();
                st = state_named_prop(st, k, v);
            }
        }
    }
    st
}

unsafe fn parse_state_value(node: i32) -> i32 {
    if node < 0 {
        return -1;
    }
    match jkind(node) {
        J_STR => parse_state_str_full(jstr(node)),
        J_OBJ => {
            let mut id = jfield(node, "Name");
            if jkind(id) != J_STR { id = jfield(node, "id"); }
            if jkind(id) != J_STR { id = jfield(node, "name"); }
            if jkind(id) != J_STR { return -1; }
            let mut st = state_named(bare(jstr(id)));
            if st < 0 {
                return -1;
            }
            let mut props = jfield(node, "Properties");
            if jkind(props) != J_OBJ { props = jfield(node, "properties"); }
            if jkind(props) == J_OBJ {
                let off = nf(props, 1);
                let cnt = nf(props, 2);
                let mut i = 0;
                while i < cnt {
                    let k = int_at(off, i * 2);
                    let v = int_at(off, i * 2 + 1);
                    let mut buf = [0u8; 24];
                    let vs: &str = match jkind(v) {
                        J_STR => sstr(nf(v, 1)),
                        J_BOOL => if nf(v, 1) != 0 { "true" } else { "false" },
                        J_NUM => {
                            let n = jnum(v) as i32;
                            let neg = n < 0;
                            let mut u = if neg { -(n as i64) } else { n as i64 };
                            let mut tmp = [0u8; 24];
                            let mut len = 0usize;
                            if u == 0 { tmp[0] = b'0'; len = 1; }
                            while u > 0 { tmp[len] = b'0' + (u % 10) as u8; u /= 10; len += 1; }
                            let mut k2 = 0usize;
                            if neg { buf[0] = b'-'; k2 = 1; }
                            let mut j = len;
                            while j > 0 { j -= 1; buf[k2] = tmp[j]; k2 += 1; }
                            core::str::from_utf8_unchecked(&buf[..k2])
                        }
                        _ => "",
                    };
                    if !vs.is_empty() {
                        st = state_named_prop(st, sstr(k), vs);
                    }
                    i += 1;
                }
            }
            st
        }
        _ => -1,
    }
}

unsafe fn state_matches_block_node(state: i32, node: i32) -> bool {
    if node < 0 {
        return false;
    }
    if jkind(node) == J_STR {
        let s = jstr(node);
        if let Some(tag) = s.strip_prefix('#') {
            return state_in_tag_named(state, tag);
        }
        let name = bare(strip_props(s));
        return !name.is_empty() && str_bytes(state_name(state)) == name.as_bytes();
    }
    if jkind(node) == J_OBJ {
        let tag = jfield(node, "tag");
        if jkind(tag) == J_STR {
            let s = jstr(tag);
            return state_in_tag_named(state, s.strip_prefix('#').unwrap_or(s));
        }
        let mut id = jfield(node, "Name");
        if jkind(id) != J_STR { id = jfield(node, "id"); }
        if jkind(id) != J_STR { id = jfield(node, "name"); }
        if jkind(id) != J_STR { id = jfield(node, "block"); }
        if jkind(id) == J_STR {
            let name = bare(strip_props(jstr(id)));
            return !name.is_empty() && str_bytes(state_name(state)) == name.as_bytes();
        }
    }
    false
}

unsafe fn state_matches_blockset(state: i32, spec: i32) -> bool {
    if spec < 0 || jkind(spec) == J_NULL {
        return false;
    }
    if jkind(spec) == J_STR || jkind(spec) == J_OBJ {
        return state_matches_block_node(state, spec);
    }
    if jkind(spec) == J_ARR {
        let n = jlen(spec);
        let mut i = 0;
        while i < n {
            if state_matches_blockset(state, jat(spec, i)) {
                return true;
            }
            i += 1;
        }
    }
    false
}

/// RuleTest.test(state, pos, random), matching template263.js testRuleTest.
unsafe fn test_rule_test(pred: i32, state: i32, x: i32, y: i32, z: i32, rng: &mut JLcg) -> bool {
    if pred < 0 || jkind(pred) != J_OBJ {
        return true;
    }
    let mut ty = jfield_str(pred, "predicate_type");
    if ty.is_empty() { ty = jfield_str(pred, "type"); }
    let ty = bare(ty);
    match ty {
        "always_true" | "" => true,
        "block_match" => state_matches_block_node(state, jfield(pred, "block")),
        "blockstate_match" => {
            let mut v = jfield(pred, "block_state");
            if jkind(v) != J_STR && jkind(v) != J_OBJ { v = jfield(pred, "state"); }
            if jkind(v) != J_STR && jkind(v) != J_OBJ { v = jfield(pred, "block"); }
            let want = parse_state_value(v);
            want >= 0 && state == want
        }
        "tag_match" => {
            let tag = jfield(pred, "tag");
            if jkind(tag) != J_STR {
                return false;
            }
            let s = jstr(tag);
            state_in_tag_named(state, s.strip_prefix('#').unwrap_or(s))
        }
        "random_block_match" => {
            if !state_matches_block_node(state, jfield(pred, "block")) {
                return false;
            }
            rng.next_float() < fd(pred, "probability", 1.0)
        }
        "random_blockstate_match" => {
            let mut v = jfield(pred, "block_state");
            if jkind(v) != J_STR && jkind(v) != J_OBJ { v = jfield(pred, "state"); }
            if jkind(v) != J_STR && jkind(v) != J_OBJ { v = jfield(pred, "block"); }
            let want = parse_state_value(v);
            if want < 0 || state != want {
                return false;
            }
            rng.next_float() < fd(pred, "probability", 1.0)
        }
        "all_of" => {
            let arr = jfield(pred, "rules");
            let n = jlen(arr);
            let mut i = 0;
            while i < n {
                if !test_rule_test(jat(arr, i), state, x, y, z, rng) {
                    return false;
                }
                i += 1;
            }
            true
        }
        "any_of" => {
            let arr = jfield(pred, "rules");
            let n = jlen(arr);
            let mut i = 0;
            while i < n {
                if test_rule_test(jat(arr, i), state, x, y, z, rng) {
                    return true;
                }
                i += 1;
            }
            false
        }
        "not" => !test_rule_test(jfield(pred, "rule"), state, x, y, z, rng),
        "height_match" => {
            let min = fd(pred, "min_inclusive", -1e30);
            let max = fd(pred, "max_inclusive", 1e30);
            (y as f64) >= min && (y as f64) <= max
        }
        _ => true,
    }
}

// ---------------------------------------------------------------------------
// template placement (runTemplate subset used by TemplateFeature/Fossil)
// ---------------------------------------------------------------------------
unsafe fn inside_clip(c: &[i32; 6], x: i32, y: i32, z: i32) -> bool {
    x >= c[0] && x <= c[3] && y >= c[1] && y <= c[4] && z >= c[2] && z <= c[5]
}

/// APPLY_WATERLOGGING: the fluid the template block replaces in its own cell
/// waterlogs a waterloggable block (water source/flowing and waterlogged
/// blocks count; lava never does; double slabs refuse it).
unsafe fn apply_waterlogging(state: i32, x: i32, y: i32, z: i32) -> i32 {
    let prev = state_at(x, y, z);
    let pname = str_bytes(state_name(prev));
    let mut water = pname == b"water";
    if !water && pname != b"lava" {
        let wl = find_str_runtime("waterlogged");
        if wl >= 0 {
            let v = state_prop_value(prev, wl);
            if v >= 0 && str_bytes(v) == b"true" {
                water = true;
            }
        }
    }
    if !water {
        return state;
    }
    let wl = find_str_runtime("waterlogged");
    if wl < 0 || !block_has_prop(state_block(state), wl) {
        return state;
    }
    if name_ends_with(state_name(state), "_slab") {
        let ty = find_str_runtime("type");
        if ty >= 0 {
            let v = state_prop_value(state, ty);
            if v >= 0 && str_bytes(v) == b"double" {
                return state;
            }
        }
    }
    state_named_prop(state, "waterlogged", "true")
}

unsafe fn processor_array(holder: i32) -> i32 {
    if holder < 0 {
        return -1;
    }
    let k = jkind(holder);
    if k == J_ARR {
        return holder;
    }
    if k == J_OBJ {
        let p = jfield(holder, "processors");
        if jkind(p) == J_ARR {
            return p;
        }
    }
    -1
}

/// Run one template palette through processors and write the emitted blocks.
unsafe fn place_template_instance(
    t: usize,
    template_id_str: i32,
    palette_idx: usize,
    js_origin: &Pos,
    target_pos: &Pos,
    rotation: i32,
    processors_holder: i32,
    clip: Option<[i32; 6]>,
) -> bool {
    let (blocks_ptr, block_count) = match palette_at(t, palette_idx) {
        Some(v) => v,
        None => return false,
    };
    let sx = tpl_sx(t);
    let sz = tpl_sz(t);
    let rot = (rotation % 4 + 4) % 4;
    let proc_arr = processor_array(processors_holder);
    let proc_n = if proc_arr >= 0 { jlen(proc_arr) } else { 0 };
    let _ = template_id_str;
    let _ = target_pos;
    let mut bi = 0usize;
    while bi < block_count {
        let bp = blocks_ptr + bi * 9;
        let lx = rdu16(bp);
        let ly = rdu16(bp + 2);
        let lz = rdu16(bp + 4);
        let raw_state = rdu16(bp + 6);
        let raw_nbt_kind = rdu8(bp + 8) as i32;
        bi += 1;
        // mirror NONE, then clockwise rotation (min-corner box coordinates)
        let (fx, fz) = match rot {
            1 => (sz - 1 - lz, lx),
            2 => (sx - 1 - lx, sz - 1 - lz),
            3 => (lz, sx - 1 - lx),
            _ => (lx, lz),
        };
        let wx = js_origin.x + fx;
        let wy = js_origin.y + ly;
        let wz = js_origin.z + fz;
        if let Some(c) = clip {
            if !inside_clip(&c, wx, wy, wz) {
                continue;
            }
        }
        let mut state = raw_state;
        let mut nbt_kind = raw_nbt_kind;
        let mut nbt_alive = raw_nbt_kind != 0;
        let mut loot_str: i32 = -1;
        let mut seed_lo: u32 = 0;
        let mut seed_hi: u32 = 0;
        let mut removed = false;
        let mut pi = 0;
        while pi < proc_n {
            let proc = jat(proc_arr, pi);
            pi += 1;
            let mut pty = jfield_str(proc, "processor_type");
            if pty.is_empty() { pty = jfield_str(proc, "type"); }
            match bare(pty) {
                "block_rot" => {
                    let integrity = fd(proc, "integrity", 1.0);
                    if rng_float() > integrity {
                        removed = true;
                        break;
                    }
                }
                "protected_blocks" => {
                    let ws = state_at(wx, wy, wz);
                    if state_matches_blockset(ws, jfield(proc, "value")) {
                        removed = true;
                        break;
                    }
                }
                "rule" => {
                    let mut jr = JLcg::new(mth_get_seed(wx, wy, wz));
                    let rules = jfield(proc, "rules");
                    let rn = jlen(rules);
                    let mut ri = 0;
                    while ri < rn {
                        let rule = jat(rules, ri);
                        ri += 1;
                        if !test_rule_test(jfield(rule, "input_predicate"), state, wx, wy, wz, &mut jr) {
                            continue;
                        }
                        let loc = jfield(rule, "location_predicate");
                        if jkind(loc) == J_OBJ {
                            let mut lt = jfield_str(loc, "predicate_type");
                            if lt.is_empty() { lt = jfield_str(loc, "type"); }
                            let lt = bare(lt);
                            if !lt.is_empty() && lt != "always_true" {
                                let ws = state_at(wx, wy, wz);
                                if !test_rule_test(loc, ws, wx, wy, wz, &mut jr) {
                                    continue;
                                }
                            }
                        }
                        // No position_predicate in the 26.3 template/fossil
                        // processor lists; keep the rule skipped if one appears.
                        if jkind(jfield(rule, "position_predicate")) == J_OBJ {
                            continue;
                        }
                        let st = parse_state_value(jfield(rule, "output_state"));
                        if st < 0 {
                            continue;
                        }
                        state = st;
                        let modn = jfield(rule, "block_entity_modifier");
                        if jkind(modn) == J_OBJ {
                            let mut mt = jfield_str(modn, "type");
                            if mt.is_empty() { mt = jfield_str(modn, "processor_type"); }
                            match bare(mt) {
                                "append_loot" => {
                                    let ls = jfield(modn, "loot_table");
                                    loot_str = if jkind(ls) == J_STR { jstr_idx(ls) } else { -1 };
                                    let seed = jr.next_long();
                                    seed_lo = (seed & 0xFFFF_FFFF) as u32;
                                    seed_hi = (seed >> 32) as u32;
                                    nbt_alive = true;
                                    if nbt_kind == 0 { nbt_kind = 2; }
                                }
                                "clear" | "clear_loot" => {
                                    nbt_alive = false;
                                    nbt_kind = 0;
                                    loot_str = -1;
                                }
                                "append_static" | "passthrough" => {}
                                _ => {}
                            }
                        }
                        break;
                    }
                }
                _ => {}
            }
        }
        if removed {
            continue;
        }
        if let Some(c) = clip {
            if !inside_clip(&c, wx, wy, wz) {
                continue;
            }
        }
        let mut out_state = orient_state(state, rot);
        let fm = str_bytes(state_name(out_state));
        if fm == b"structure_void" || fm == b"structure_block" {
            continue;
        }
        out_state = apply_waterlogging(out_state, wx, wy, wz);
        set_state(wx, wy, wz, out_state);
        if nbt_alive && nbt_kind != 0 {
            feature_record_push(FeatureRecord {
                x: wx,
                y: wy,
                z: wz,
                block_str: state_name(out_state),
                nbt_kind,
                loot_str,
                seed_lo,
                seed_hi,
            });
        }
    }
    true
}

// ---------------------------------------------------------------------------
// TemplateFeature
// ---------------------------------------------------------------------------
struct Choice {
    id_node: i32,
    weight: i32,
    rots_node: i32,
}

unsafe fn choice_parts(entry: i32) -> Choice {
    if jkind(entry) == J_STR {
        return Choice { id_node: entry, weight: 1, rots_node: -1 };
    }
    if jkind(entry) != J_OBJ {
        return Choice { id_node: -1, weight: 0, rots_node: -1 };
    }
    let wv = jfield(entry, "weight");
    let mut weight = if jkind(wv) == J_NUM { jint(wv) } else { 1 };
    if weight < 0 {
        weight = 0;
    }
    let dv = jfield(entry, "data");
    let d = if dv >= 0 && jkind(dv) != J_NULL { dv } else { entry };
    if jkind(d) == J_STR {
        return Choice { id_node: d, weight, rots_node: -1 };
    }
    if jkind(d) == J_OBJ {
        let mut id = jfield(d, "id");
        if jkind(id) != J_STR { id = jfield(d, "template"); }
        if jkind(id) != J_STR { id = jfield(d, "location"); }
        let rots = jfield(d, "rotations");
        return Choice {
            id_node: if jkind(id) == J_STR { id } else { -1 },
            weight,
            rots_node: if jkind(rots) == J_ARR { rots } else { -1 },
        };
    }
    Choice { id_node: -1, weight, rots_node: -1 }
}

unsafe fn choice_count(raw: i32) -> i32 {
    match jkind(raw) {
        J_ARR => jlen(raw),
        J_OBJ | J_STR => 1,
        _ => 0,
    }
}
unsafe fn choice_at(raw: i32, i: i32) -> i32 {
    if jkind(raw) == J_ARR { jat(raw, i) } else { raw }
}

fn parse_rotation(v: i32) -> i32 {
    if v == 0 || v == 1 || v == 2 || v == 3 {
        return v;
    }
    v.rem_euclid(4)
}
unsafe fn parse_rotation_node(node: i32) -> i32 {
    if jkind(node) == J_NUM {
        return parse_rotation(jint(node));
    }
    if jkind(node) == J_STR {
        let mut s = jstr(node).trim().to_ascii_lowercase();
        if let Some(rest) = s.strip_prefix("minecraft:") {
            let r = rest.to_string();
            s = r;
        }
        if s == "none" || s == "0" { return 0; }
        if s == "clockwise_90" || s == "clockwise90" || s == "90" { return 1; }
        if s == "clockwise_180" || s == "180" || s == "cw180" { return 2; }
        if s == "counterclockwise_90" || s == "counter_clockwise_90" || s == "ccw90" || s == "270" { return 3; }
        return 0;
    }
    0
}

pub(crate) unsafe fn eval_template(cfg: i32, origin: &Pos) -> bool {
    let mut raw = jfield(cfg, "templates");
    if jkind(raw) == -1 { raw = jfield(cfg, "template"); }
    if jkind(raw) == -1 {
        let feat = jfield(cfg, "feature");
        if jkind(feat) == J_OBJ {
            raw = jfield(feat, "templates");
            if jkind(raw) == -1 { raw = jfield(feat, "template"); }
        }
    }
    let cnt = choice_count(raw);
    if cnt <= 0 {
        return false;
    }
    let mut total = 0i32;
    let mut i = 0;
    while i < cnt {
        let c = choice_parts(choice_at(raw, i));
        total = total.wrapping_add(c.weight);
        i += 1;
    }
    if total <= 0 {
        return false;
    }
    let mut roll = rng_int_bound(total);
    let mut chosen = -1i32;
    i = 0;
    while i < cnt {
        let c = choice_parts(choice_at(raw, i));
        if c.weight > 0 {
            roll -= c.weight;
            if roll < 0 {
                chosen = i;
                break;
            }
        }
        i += 1;
    }
    if chosen < 0 {
        chosen = cnt - 1;
    }
    let choice = choice_parts(choice_at(raw, chosen));
    if choice.id_node < 0 {
        return false;
    }
    let rotation = if choice.rots_node >= 0 {
        let n = jlen(choice.rots_node);
        if n <= 0 {
            return false;
        }
        let pick = rng_int_bound(n);
        parse_rotation_node(jat(choice.rots_node, pick))
    } else {
        rng_int_bound(4)
    };
    let t = match find_template(jstr(choice.id_node)) {
        Some(v) => v,
        None => return false,
    };
    let palettes = tpl_palettes(t);
    if palettes <= 0 {
        return false;
    }
    let sx = tpl_sx(t);
    let sy = tpl_sy(t);
    let sz = tpl_sz(t);
    if sx < 1 || sy < 1 || sz < 1 {
        return false;
    }
    let half_sx = sx >> 1;
    let half_sz = sz >> 1;
    let rot = (rotation % 4 + 4) % 4;
    let (ox, oz) = match rot {
        1 => (half_sz, -half_sx),
        2 => (half_sx, half_sz),
        3 => (-half_sz, half_sx),
        _ => (-half_sx, -half_sz),
    };
    let zero_x = if rot == 1 { sz - 1 } else if rot == 2 { sx - 1 } else { 0 };
    let zero_z = if rot == 2 { sz - 1 } else if rot == 3 { sx - 1 } else { 0 };
    let js_origin = Pos {
        x: origin.x + ox - zero_x,
        y: origin.y,
        z: origin.z + oz - zero_z,
    };
    let target_pos = Pos { x: origin.x + ox, y: origin.y, z: origin.z + oz };
    let palette = rng_int_bound(palettes) as usize;
    let id_str = jstr_idx(choice.id_node);
    place_template_instance(
        t,
        id_str,
        palette,
        &js_origin,
        &target_pos,
        rot,
        jfield(cfg, "processors"),
        None,
    )
}

// ---------------------------------------------------------------------------
// FossilFeature
// ---------------------------------------------------------------------------
unsafe fn zero_shift(sx: i32, sz: i32, rot: i32) -> (i32, i32) {
    match rot {
        1 => (sz - 1, 0),
        2 => (sx - 1, sz - 1),
        3 => (0, sx - 1),
        _ => (0, 0),
    }
}

pub(crate) unsafe fn eval_fossil(cfg: i32, origin: &Pos) -> bool {
    let base_arr = jfield(cfg, "fossil_structures");
    let over_arr = jfield(cfg, "overlay_structures");
    let bn = if jkind(base_arr) == J_ARR { jlen(base_arr) } else { 0 };
    let on = if jkind(over_arr) == J_ARR { jlen(over_arr) } else { 0 };
    if bn <= 0 || on <= 0 || bn != on {
        return false;
    }
    let rotation = rng_int_bound(4);
    let index = rng_int_bound(bn);
    let base_id_node = jat(base_arr, index);
    let over_id_node = jat(over_arr, index);
    if jkind(base_id_node) != J_STR || jkind(over_id_node) != J_STR {
        return false;
    }
    let base_t = match find_template(jstr(base_id_node)) {
        Some(v) => v,
        None => return false,
    };
    let over_t = match find_template(jstr(over_id_node)) {
        Some(v) => v,
        None => return false,
    };
    if tpl_palettes(base_t) <= 0 || tpl_palettes(over_t) <= 0 {
        return false;
    }
    let max_empty = fi(cfg, "max_empty_corners_allowed", 4);
    let ox = origin.x;
    let oy = origin.y;
    let oz = origin.z;
    let chunk_x = fldiv_pub(ox, 16);
    let chunk_z = fldiv_pub(oz, 16);
    let min_world_x = chunk_x * 16 - 16;
    let max_world_x = chunk_x * 16 + 31;
    let min_world_z = chunk_z * 16 - 16;
    let max_world_z = chunk_z * 16 + 31;
    let min_y = world_min_y();
    let height = world_height();
    let max_y_world = min_y + height - 1;
    let raw_sx = tpl_sx(base_t);
    let raw_sy = tpl_sy(base_t);
    let raw_sz = tpl_sz(base_t);
    let (size_x, size_z) = if rotation & 1 != 0 { (raw_sz, raw_sx) } else { (raw_sx, raw_sz) };
    let size_y = raw_sy;
    let low_x = ox - (size_x >> 1);
    let low_z = oz - (size_z >> 1);
    let mut lowest = oy;
    let mut xs = 0;
    while xs < size_x {
        let mut zs = 0;
        while zs < size_z {
            let h = height_at(low_x + xs, low_z + zs, 0);
            if h < lowest {
                lowest = h;
            }
            zs += 1;
        }
        xs += 1;
    }
    let target_y = core::cmp::max(lowest - 15 - rng_int_bound(10), min_y + 10);
    let (base_zero_x, base_zero_z) = zero_shift(raw_sx, raw_sz, rotation);
    let target_pos = Pos {
        x: low_x + base_zero_x,
        y: target_y,
        z: low_z + base_zero_z,
    };
    let box_min_y = target_y;
    let box_max_y = target_y + size_y - 1;
    let box_min_x = low_x;
    let box_max_x = low_x + size_x - 1;
    let box_min_z = low_z;
    let box_max_z = low_z + size_z - 1;
    let mut empty = 0i32;
    let ys = [box_min_y, box_max_y];
    let xsv = [box_min_x, box_max_x];
    let zsv = [box_min_z, box_max_z];
    let mut yi = 0;
    while yi < 2 {
        let mut xi = 0;
        while xi < 2 {
            let mut zi = 0;
            while zi < 2 {
                let st = state_at(xsv[xi], ys[yi], zsv[zi]);
                let nm = str_bytes(state_name(st));
                if is_air(st) || nm == b"air" || nm == b"cave_air" || nm == b"void_air"
                    || nm == b"water" || nm == b"lava"
                {
                    empty += 1;
                }
                zi += 1;
            }
            xi += 1;
        }
        yi += 1;
    }
    if empty > max_empty {
        return false;
    }
    let clip = [min_world_x, min_y, min_world_z, max_world_x, max_y_world, max_world_z];

    // Base template: palette draw, then blocks in NBT order.
    let base_pal = rng_int_bound(tpl_palettes(base_t)) as usize;
    let (bz_x, bz_z) = zero_shift(raw_sx, raw_sz, rotation);
    let base_origin = Pos {
        x: target_pos.x - bz_x,
        y: target_pos.y,
        z: target_pos.z - bz_z,
    };
    place_template_instance(
        base_t,
        jstr_idx(base_id_node),
        base_pal,
        &base_origin,
        &target_pos,
        rotation,
        jfield(cfg, "fossil_processors"),
        Some(clip),
    );

    // Overlay template: same targetPos, own palette draw and processors.
    let oraw_sx = tpl_sx(over_t);
    let oraw_sz = tpl_sz(over_t);
    let over_pal = rng_int_bound(tpl_palettes(over_t)) as usize;
    let (oz_x, oz_z) = zero_shift(oraw_sx, oraw_sz, rotation);
    let over_origin = Pos {
        x: target_pos.x - oz_x,
        y: target_pos.y,
        z: target_pos.z - oz_z,
    };
    place_template_instance(
        over_t,
        jstr_idx(over_id_node),
        over_pal,
        &over_origin,
        &target_pos,
        rotation,
        jfield(cfg, "overlay_processors"),
        Some(clip),
    );
    true
}
