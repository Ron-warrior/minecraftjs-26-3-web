// 26.3 gap placed features: generic JSON config evaluation helpers and dispatch.
//
// tools/build-feature-tables.mjs encodes the config of every previously skipped
// feature as a small JSON AST under K_F_GAP. This module evaluates that AST
// (state providers, block predicates, int providers, placed refs) and
// dispatches the feature types to the group modules.

use crate::features::*;

const J_OBJ: i32 = 170;
const J_ARR: i32 = 171;
const J_STR: i32 = 172;
const J_NUM: i32 = 173;
const J_BOOL: i32 = 174;
const J_NULL: i32 = 175;
const J_REF: i32 = 176;

#[inline(always)]
pub(crate) unsafe fn jkind(n: i32) -> i32 {
    if n < 0 { -1 } else { node_kind(n) }
}

#[inline(always)]
pub(crate) unsafe fn sstr(i: i32) -> &'static str {
    core::str::from_utf8_unchecked(str_bytes(i))
}

#[inline(always)]
fn strip_mc(s: &str) -> &str {
    s.strip_prefix("minecraft:").unwrap_or(s)
}

#[inline(always)]
pub(crate) unsafe fn jstr_idx(n: i32) -> i32 {
    if jkind(n) == J_STR { nf(n, 1) } else { -1 }
}

#[inline(always)]
pub(crate) unsafe fn jstr(n: i32) -> &'static str {
    let i = jstr_idx(n);
    if i < 0 { "" } else { sstr(i) }
}

#[inline(always)]
pub(crate) unsafe fn jnum(n: i32) -> f64 {
    if jkind(n) == J_NUM { dbl(nf(n, 1)) } else { 0.0 }
}

#[inline(always)]
pub(crate) unsafe fn jint(n: i32) -> i32 {
    if jkind(n) == J_NUM { dbl(nf(n, 1)) as i32 } else { 0 }
}

#[inline(always)]
pub(crate) unsafe fn jbool(n: i32) -> bool {
    if jkind(n) == J_BOOL { nf(n, 1) != 0 } else { false }
}

#[inline(always)]
pub(crate) unsafe fn jlen(n: i32) -> i32 {
    if jkind(n) == J_ARR { nf(n, 2) } else { 0 }
}

#[inline(always)]
pub(crate) unsafe fn jat(n: i32, i: i32) -> i32 {
    if jkind(n) == J_ARR { int_at(nf(n, 1), i) } else { -1 }
}

pub(crate) unsafe fn jfield(n: i32, key: &str) -> i32 {
    if jkind(n) != J_OBJ {
        return -1;
    }
    let off = nf(n, 1);
    let cnt = nf(n, 2);
    let mut i = 0;
    while i < cnt {
        let k = int_at(off, i * 2);
        if str_bytes(k) == key.as_bytes() {
            return int_at(off, i * 2 + 1);
        }
        i += 1;
    }
    -1
}

pub(crate) unsafe fn jfield_str(n: i32, key: &str) -> &'static str {
    jstr(jfield(n, key))
}

unsafe fn jint_field(n: i32, key: &str, def: i32) -> i32 {
    let v = jfield(n, key);
    if jkind(v) == J_NUM { jint(v) } else { def }
}

unsafe fn jf64_field(n: i32, key: &str, def: f64) -> f64 {
    let v = jfield(n, key);
    if jkind(v) == J_NUM { jnum(v) } else { def }
}

pub(crate) unsafe fn jtype(n: i32) -> &'static str {
    strip_mc(jfield_str(n, "type"))
}

unsafe fn i32_to_buf(v: i32, buf: &mut [u8; 12]) -> &str {
    let neg = v < 0;
    let mut u = if neg { -(v as i64) } else { v as i64 };
    let mut tmp = [0u8; 12];
    let mut n = 0usize;
    if u == 0 {
        tmp[0] = b'0';
        n = 1;
    } else {
        while u > 0 {
            tmp[n] = b'0' + (u % 10) as u8;
            u /= 10;
            n += 1;
        }
    }
    let mut k = 0usize;
    if neg {
        buf[0] = b'-';
        k = 1;
    }
    let mut j = n;
    while j > 0 {
        j -= 1;
        buf[k] = tmp[j];
        k += 1;
    }
    core::str::from_utf8_unchecked(&buf[..k])
}

pub(crate) unsafe fn tag_name_idx(str_idx: i32) -> i32 {
    let want = str_bytes(str_idx);
    let mut t = 0;
    while t < T_TAG_N {
        let nm = core::ptr::read_unaligned((T_TAG_NAMES + (t as usize) * 4) as *const u32) as i32;
        if str_bytes(nm) == want {
            return t;
        }
        t += 1;
    }
    -1
}

unsafe fn state_named_tag(tag_str_idx: i32, state: i32) -> bool {
    let t = tag_name_idx(tag_str_idx);
    t >= 0 && state_tag(state, t)
}

unsafe fn apply_props(state: i32, props: i32) -> i32 {
    if jkind(props) != J_OBJ || state < 0 {
        return state;
    }
    let mut st = state;
    let off = nf(props, 1);
    let cnt = nf(props, 2);
    let mut i = 0;
    while i < cnt {
        let k = int_at(off, i * 2);
        let v = int_at(off, i * 2 + 1);
        let mut buf = [0u8; 12];
        let val: &str = match jkind(v) {
            J_STR => sstr(nf(v, 1)),
            J_BOOL => if nf(v, 1) != 0 { "true" } else { "false" },
            J_NUM => i32_to_buf(jnum(v) as i32, &mut buf),
            _ => "",
        };
        if !val.is_empty() {
            st = state_named_prop(st, sstr(k), val);
        }
        i += 1;
    }
    st
}

unsafe fn random_tag_state(tag_str_idx: i32) -> i32 {
    let t = tag_name_idx(tag_str_idx);
    if t < 0 {
        return -1;
    }
    let mut ids = [0i32; 1024];
    let mut count = 0usize;
    let mut bid = 0i32;
    while bid < T_BLOCK_N {
        let def = block_field(bid, 3);
        if state_tag(def, t) {
            if count < ids.len() {
                ids[count] = bid;
                count += 1;
            }
        }
        bid += 1;
    }
    if count == 0 {
        return -1;
    }
    // lexicographic block-name order (matches JS names.sort())
    let mut i = 1usize;
    while i < count {
        let v = ids[i];
        let vn = str_bytes(block_field(v, 0));
        let mut j = i;
        while j > 0 {
            let pn = str_bytes(block_field(ids[j - 1], 0));
            if pn <= vn {
                break;
            }
            ids[j] = ids[j - 1];
            j -= 1;
        }
        ids[j] = v;
        i += 1;
    }
    let pick = rng_int_bound(count as i32) as usize;
    block_field(ids[pick], 3)
}

unsafe fn rotate_state(state: i32, dir: &str) -> i32 {
    if state < 0 {
        return state;
    }
    let steps: i32 = match dir {
        "east" => 1,
        "south" => 2,
        "west" => 3,
        "north" => 0,
        _ => return state,
    };
    if steps == 0 {
        return state;
    }
    let mut st = state;
    let facing = find_str_runtime("facing");
    if facing >= 0 {
        let cur = state_prop_value(st, facing);
        if cur >= 0 {
            let order = ["north", "east", "south", "west"];
            let mut idx = -1;
            let mut k = 0;
            while k < 4 {
                if str_bytes(cur) == order[k].as_bytes() {
                    idx = k as i32;
                    break;
                }
                k += 1;
            }
            if idx >= 0 {
                st = state_named_prop(st, "facing", order[((idx + steps) % 4) as usize]);
            }
        }
    }
    let axis = find_str_runtime("axis");
    if axis >= 0 {
        let cur = state_prop_value(st, axis);
        if cur >= 0 && (str_bytes(cur) == b"x" || str_bytes(cur) == b"z") {
            let is_x = str_bytes(cur) == b"x";
            let newx = if steps % 2 == 1 { !is_x } else { is_x };
            st = state_named_prop(st, "axis", if newx { "x" } else { "z" });
        }
    }
    st
}

pub(crate) unsafe fn j_eval_provider(node: i32, x: i32, y: i32, z: i32) -> i32 {
    match jkind(node) {
        J_STR => {
            let s = jstr(node);
            if s.is_empty() {
                return -1;
            }
            if s.starts_with('#') {
                let idx = find_str_runtime(&s[1..]);
                return if idx >= 0 { random_tag_state(idx) } else { -1 };
            }
            state_named(s)
        }
        J_OBJ => {
            let id = jfield(node, "id");
            if jkind(id) == J_STR {
                let name = jstr(id);
                let base = state_named(name);
                return apply_props(base, jfield(node, "properties"));
            }
            match jtype(node) {
                "simple_state_provider" => j_eval_provider(jfield(node, "state"), x, y, z),
                "weighted_state_provider" | "weighted" => {
                    let mut entries = jfield(node, "entries");
                    if jkind(entries) != J_ARR {
                        entries = jfield(node, "distribution");
                    }
                    let n = jlen(entries);
                    if n <= 0 {
                        return -1;
                    }
                    let mut total = 0;
                    let mut i = 0;
                    while i < n {
                        let e = jat(entries, i);
                        total += jint_field(e, "weight", 1);
                        i += 1;
                    }
                    let mut roll = rng_int_bound(total);
                    i = 0;
                    while i < n {
                        let e = jat(entries, i);
                        roll -= jint_field(e, "weight", 1);
                        if roll < 0 {
                            let data = jfield(e, "data");
                            let data = if jkind(data) < 0 { jfield(e, "state") } else { data };
                            return j_eval_provider(data, x, y, z);
                        }
                        i += 1;
                    }
                    -1
                }
                "randomized_int_state_provider" | "randomized_int" => {
                    let base = j_eval_provider(jfield(node, "source"), x, y, z);
                    if base < 0 {
                        return -1;
                    }
                    let v = j_eval_int(jfield(node, "values"));
                    let prop = jfield_str(node, "property");
                    let mut buf = [0u8; 12];
                    let vs = i32_to_buf(v, &mut buf);
                    state_named_prop(base, prop, vs)
                }
                "rule_based_state_provider" | "rule_based" => {
                    let rules = jfield(node, "rules");
                    let n = jlen(rules);
                    let mut i = 0;
                    while i < n {
                        let r = jat(rules, i);
                        if j_eval_predicate(jfield(r, "if_true"), x, y, z) {
                            let s = j_eval_provider(jfield(r, "then"), x, y, z);
                            if s >= 0 {
                                return s;
                            }
                        }
                        i += 1;
                    }
                    let fb = jfield(node, "fallback");
                    if jkind(fb) >= 0 {
                        j_eval_provider(fb, x, y, z)
                    } else {
                        -1
                    }
                }
                "rotated" => {
                    let base = j_eval_provider(jfield(node, "state"), x, y, z);
                    let dir = jfield_str(node, "direction");
                    rotate_state(base, dir)
                }
                "random_block" => {
                    let blocks = jfield(node, "blocks");
                    if jkind(blocks) == J_STR {
                        let s = jstr(blocks);
                        if s.starts_with('#') {
                            let idx = find_str_runtime(&s[1..]);
                            return if idx >= 0 { random_tag_state(idx) } else { -1 };
                        }
                        return state_named(s);
                    }
                    if jkind(blocks) == J_ARR {
                        let n = jlen(blocks);
                        if n <= 0 {
                            return -1;
                        }
                        let pick = rng_int_bound(n);
                        let e = jat(blocks, pick);
                        if jkind(e) == J_STR {
                            let s = jstr(e);
                            if s.starts_with('#') {
                                let idx = find_str_runtime(&s[1..]);
                                return if idx >= 0 { random_tag_state(idx) } else { -1 };
                            }
                            return state_named(s);
                        }
                        return j_eval_provider(e, x, y, z);
                    }
                    -1
                }
                _ => -1,
            }
        }
        _ => -1,
    }
}

pub(crate) unsafe fn state_in_tag_named(state: i32, tag_str: &str) -> bool {
    let s = tag_str.strip_prefix('#').unwrap_or(tag_str);
    let mut idx = find_str_runtime(s);
    if idx < 0 {
        idx = find_str_runtime(strip_mc(s));
    }
    if idx < 0 {
        return false;
    }
    let t = tag_name_idx(idx);
    t >= 0 && state_tag(state, t)
}

pub(crate) unsafe fn j_eval_int(node: i32) -> i32 {
    match jkind(node) {
        J_NUM => jint(node),
        J_OBJ => {
            let ty = jtype(node);
            let min = {
                let v = jfield(node, "min_inclusive");
                if jkind(v) == J_NUM { jint(v) } else { jint_field(node, "min", 0) }
            };
            let max = {
                let v = jfield(node, "max_inclusive");
                if jkind(v) == J_NUM { jint(v) } else { jint_field(node, "max", 0) }
            };
            match ty {
                "constant" => jint_field(node, "value", 0),
                "uniform" | "" => min + rng_int_bound(max - min + 1),
                "clamped" => {
                    let v = j_eval_int(jfield(node, "source"));
                    if v < min { min } else if v > max { max } else { v }
                }
                "clamped_normal" => {
                    let mean = jf64_field(node, "mean", 0.0);
                    let dev = jf64_field(node, "deviation", 1.0);
                    let mut u1 = rng_double();
                    if u1 < 1e-12 { u1 = 1e-12; }
                    let u2 = rng_double();
                    let zz = (-2.0 * u1.ln()).sqrt() * (2.0 * core::f64::consts::PI * u2).cos();
                    let v = mean + zz * dev;
                    let r = (v + 0.5).floor() as i32;
                    if r < min { min } else if r > max { max } else { r }
                }
                "biased_to_bottom" => {
                    let inner = jint_field(node, "inner", 1);
                    if max - min - inner + 1 <= 0 {
                        return min;
                    }
                    let limit = rng_int_bound(max - min - inner + 1);
                    rng_int_bound(limit + inner) + min
                }
                "very_biased_to_bottom" => {
                    let inner = jint_field(node, "inner", 1);
                    if max - min - inner + 1 <= 0 {
                        return min;
                    }
                    let upper = min + rng_int_bound(max - (min + inner) + 1);
                    let biased = min + rng_int_bound(upper - min);
                    min + rng_int_bound(biased - min + inner)
                }
                "trapezoid" => {
                    let plateau = jint_field(node, "plateau", 0);
                    if plateau == 0 && max == -min {
                        return rng_int_bound(max + 1) - rng_int_bound(max + 1);
                    }
                    let range = max - min;
                    if plateau >= range {
                        return min + rng_int_bound(range + 1);
                    }
                    let pstart = (range - plateau) / 2;
                    let pend = range - pstart;
                    min + rng_int_bound(pend + 1) + rng_int_bound(pstart + 1)
                }
                "weighted_list" => {
                    let mut dist = jfield(node, "distribution");
                    if jkind(dist) != J_ARR {
                        dist = jfield(node, "entries");
                    }
                    let n = jlen(dist);
                    let mut total = 0;
                    let mut i = 0;
                    while i < n {
                        total += jint_field(jat(dist, i), "weight", 1);
                        i += 1;
                    }
                    if total <= 0 {
                        return 0;
                    }
                    let mut pick = rng_int_bound(total);
                    i = 0;
                    while i < n {
                        let e = jat(dist, i);
                        pick -= jint_field(e, "weight", 1);
                        if pick < 0 {
                            let data = jfield(e, "data");
                            let data = if jkind(data) < 0 { jfield(e, "value") } else { data };
                            return j_eval_int(data);
                        }
                        i += 1;
                    }
                    0
                }
                _ => min,
            }
        }
        _ => 0,
    }
}

unsafe fn j_state_matches_named(state: i32, str_idx: i32) -> bool {
    let s = sstr(str_idx);
    if s.starts_with('#') {
        let idx = find_str_runtime(&s[1..]);
        return idx >= 0 && state_named_tag(idx, state);
    }
    let name = strip_mc(s);
    str_bytes(state_name(state)) == name.as_bytes()
}

unsafe fn j_match_names(state: i32, field: i32) -> bool {
    if jkind(field) == J_STR {
        return j_state_matches_named(state, nf(field, 1));
    }
    if jkind(field) == J_ARR {
        let n = jlen(field);
        let mut i = 0;
        while i < n {
            let e = jat(field, i);
            if jkind(e) == J_STR && j_state_matches_named(state, nf(e, 1)) {
                return true;
            }
            i += 1;
        }
    }
    false
}

pub(crate) unsafe fn j_eval_predicate(node: i32, x0: i32, y0: i32, z0: i32) -> bool {
    if node < 0 || jkind(node) == J_NULL {
        return true;
    }
    if jkind(node) != J_OBJ {
        return true;
    }
    let mut x = x0;
    let mut y = y0;
    let mut z = z0;
    let off = jfield(node, "offset");
    if jkind(off) == J_ARR && jlen(off) >= 3 {
        x += jint(jat(off, 0));
        y += jint(jat(off, 1));
        z += jint(jat(off, 2));
    }
    let ty = jtype(node);
    match ty {
        "true" => true,
        "false" => false,
        "matching_blocks" => {
            let st = state_at(x, y, z);
            j_match_names(st, jfield(node, "blocks"))
        }
        "matching_block_tag" => {
            let tag = jfield(node, "tag");
            if jkind(tag) != J_STR {
                return false;
            }
            let s = jstr(tag);
            let s = s.strip_prefix('#').unwrap_or(s);
            let mut idx = find_str_runtime(s);
            if idx < 0 {
                idx = find_str_runtime(strip_mc(s));
            }
            idx >= 0 && state_named_tag(idx, state_at(x, y, z))
        }
        "matching_fluids" => {
            let f = fluid_of(state_at(x, y, z));
            if f == 0 {
                return false;
            }
            let fluids = jfield(node, "fluids");
            let check = |idx: i32| -> bool {
                let s = strip_mc(sstr(idx));
                (f == 1 && s == "water") || (f == 2 && s == "lava")
            };
            if jkind(fluids) == J_STR {
                return check(nf(fluids, 1));
            }
            if jkind(fluids) == J_ARR {
                let n = jlen(fluids);
                let mut i = 0;
                while i < n {
                    let e = jat(fluids, i);
                    if jkind(e) == J_STR && check(nf(e, 1)) {
                        return true;
                    }
                    i += 1;
                }
            }
            false
        }
        "solid" | "has_sturdy_face" => is_solid(state_at(x, y, z)),
        "inside_world_bounds" => y >= world_min_y() && y < world_min_y() + world_height() && in_world(x, z),
        "replaceable" => !is_solid(state_at(x, y, z)),
        "would_survive" => {
            let sp = jfield(node, "state");
            let st = if jkind(sp) == J_STR {
                state_named(jstr(sp))
            } else if jkind(sp) == J_OBJ {
                let sd = jfield(sp, "state");
                if jkind(sd) == J_OBJ {
                    let id = jfield(sd, "id");
                    if jkind(id) == J_STR {
                        apply_props(state_named(jstr(id)), jfield(sd, "properties"))
                    } else {
                        j_eval_provider(sd, x, y, z)
                    }
                } else {
                    let id = jfield(sp, "Name");
                    let id = if jkind(id) == J_STR { id } else { jfield(sp, "id") };
                    if jkind(id) == J_STR {
                        let mut base = state_named(jstr(id));
                        let props = jfield(sp, "Properties");
                        let props = if jkind(props) < 0 { jfield(sp, "properties") } else { props };
                        base = apply_props(base, props);
                        base
                    } else {
                        -1
                    }
                }
            } else {
                j_eval_provider(sp, x, y, z)
            };
            st >= 0 && can_survive(st, x, y, z)
        }
        "unobstructed" => true,
        "matching_biomes" => {
            let biome = biome_id_at_fuzzed(x, y, z);
            let name = biome_name_of(biome);
            if name < 0 {
                return false;
            }
            let bs = jfield(node, "biomes");
            let check = |idx: i32| -> bool {
                let s = strip_mc(sstr(idx));
                str_bytes(name) == s.as_bytes()
            };
            if jkind(bs) == J_STR {
                return check(nf(bs, 1));
            }
            if jkind(bs) == J_ARR {
                let n = jlen(bs);
                let mut i = 0;
                while i < n {
                    let e = jat(bs, i);
                    if jkind(e) == J_STR && check(nf(e, 1)) {
                        return true;
                    }
                    i += 1;
                }
            }
            false
        }
        "all_of" => {
            let arr = jfield(node, "predicates");
            let n = jlen(arr);
            let mut i = 0;
            while i < n {
                if !j_eval_predicate(jat(arr, i), x0, y0, z0) {
                    return false;
                }
                i += 1;
            }
            true
        }
        "any_of" => {
            let arr = jfield(node, "predicates");
            let n = jlen(arr);
            let mut i = 0;
            while i < n {
                if j_eval_predicate(jat(arr, i), x0, y0, z0) {
                    return true;
                }
                i += 1;
            }
            false
        }
        "not" => !j_eval_predicate(jfield(node, "predicate"), x0, y0, z0),
        "volume_match" => {
            let mn = jfield(node, "min");
            let mx = jfield(node, "max");
            if jkind(mn) != J_ARR || jkind(mx) != J_ARR || jlen(mn) < 3 || jlen(mx) < 3 {
                return false;
            }
            let minx = x + jint(jat(mn, 0));
            let miny = y + jint(jat(mn, 1));
            let minz = z + jint(jat(mn, 2));
            let maxx = x + jint(jat(mx, 0));
            let maxy = y + jint(jat(mx, 1));
            let maxz = z + jint(jat(mx, 2));
            let m = jfield(node, "match");
            let mut py = miny;
            while py <= maxy {
                let mut pz = minz;
                while pz <= maxz {
                    let mut px = minx;
                    while px <= maxx {
                        if !j_eval_predicate(m, px, py, pz) {
                            return false;
                        }
                        px += 1;
                    }
                    pz += 1;
                }
                py += 1;
            }
            true
        }
        _ => true,
    }
}

pub(crate) unsafe fn j_eval_rule(rule: i32, state: i32, x: i32, y: i32, z: i32) -> bool {
    if rule < 0 || jkind(rule) != J_OBJ {
        return false;
    }
    let mut ty = jtype(rule);
    if ty.is_empty() {
        ty = strip_mc(jfield_str(rule, "predicate_type"));
    }
    match ty {
        "tag_match" => {
            let tag = jfield(rule, "tag");
            jkind(tag) == J_STR && state_named_tag(nf(tag, 1), state)
        }
        "block_match" => {
            let b = jfield(rule, "block");
            jkind(b) == J_STR && j_state_matches_named(state, nf(b, 1))
        }
        "height_match" => {
            let mn = jfield(rule, "min_inclusive");
            let mx = jfield(rule, "max_inclusive");
            let lo = if jkind(mn) == J_NUM { jint(mn) } else { i32::MIN };
            let hi = if jkind(mx) == J_NUM { jint(mx) } else { i32::MAX };
            y >= lo && y <= hi
        }
        "all_of" | "any_of" | "not" => {
            let ty2 = if ty == "not" { "not" } else { ty };
            let field = if ty2 == "not" { jfield(rule, "rule") } else { jfield(rule, "rules") };
            if ty2 == "not" {
                !j_eval_rule(field, state, x, y, z)
            } else {
                let n = jlen(field);
                let mut i = 0;
                while i < n {
                    let ok = j_eval_rule(jat(field, i), state, x, y, z);
                    if ty2 == "all_of" && !ok {
                        return false;
                    }
                    if ty2 == "any_of" && ok {
                        return true;
                    }
                    i += 1;
                }
                ty2 == "all_of"
            }
        }
        _ => false,
    }
}

/// Place an inline placed reference (`K_JSON_REF`) at origin.
pub(crate) unsafe fn j_place_ref(node: i32, origin: &Pos) -> bool {
    if jkind(node) == J_REF {
        let idx = nf(node, 1);
        return idx >= 0 && place_nested(idx, Pos { x: origin.x, y: origin.y, z: origin.z });
    }
    false
}

// ---------------------------------------------------------------------------
// feature type dispatch
// ---------------------------------------------------------------------------
pub(crate) unsafe fn eval_gap(type_idx: i32, cfg: i32, origin: &Pos) -> bool {
    let ty = sstr(type_idx);
    let ty = strip_mc(ty);
    if ty == "template" {
        return crate::features_tpl::eval_template(cfg, origin);
    }
    if ty == "fossil" {
        return crate::features_tpl::eval_fossil(cfg, origin);
    }
    if let Some(r) = crate::features_gap_g1::try_eval(ty, cfg, origin) {
        return r;
    }
    if let Some(r) = crate::features_gap_g2::try_eval(ty, cfg, origin) {
        return r;
    }
    if let Some(r) = crate::features_gap_g3::try_eval(ty, cfg, origin) {
        return r;
    }
    if let Some(r) = crate::features_gap_g4::try_eval(ty, cfg, origin) {
        return r;
    }
    false
}
