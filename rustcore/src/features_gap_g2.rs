// Gap features group 2 (Rust): overlay, pillars, patchy square, root system,
// sculk patch, neighbor spread, stepped columns, speleothems.
use crate::features::*;
use crate::features_gap::*;

const G2_J_OBJ: i32 = 170;
const G2_J_ARR: i32 = 171;
const G2_J_STR: i32 = 172;
const G2_J_NUM: i32 = 173;
const G2_J_REF: i32 = 176;

const DIRS_ALL: [[i32; 3]; 6] = [
    [0, -1, 0], [0, 1, 0], [0, 0, -1], [0, 0, 1], [-1, 0, 0], [1, 0, 0],
];
const DIRS_HORIZ: [[i32; 3]; 4] = [[0, 0, -1], [1, 0, 0], [0, 0, 1], [-1, 0, 0]];
const FACE_NAMES: [&str; 6] = ["down", "up", "north", "south", "west", "east"];

static mut G2_G_HAS: bool = false;
static mut G2_G_VAL: f64 = 0.0;

fn g2_strip(s: &str) -> &str {
    s.strip_prefix("minecraft:").unwrap_or(s)
}

unsafe fn g2_name_is(state: i32, name: &str) -> bool {
    str_bytes(state_name(state)) == name.as_bytes()
}

unsafe fn g2_is_air(state: i32) -> bool {
    is_air(state)
}

unsafe fn g2_is_water_block(state: i32) -> bool {
    g2_name_is(state, "water")
}

unsafe fn g2_is_lava(state: i32) -> bool {
    g2_name_is(state, "lava")
}

unsafe fn g2_empty_or_water(state: i32) -> bool {
    g2_is_air(state) || g2_is_water_block(state)
}

unsafe fn g2_neither_empty_nor_water(state: i32) -> bool {
    !g2_empty_or_water(state)
}

unsafe fn g2_int_field(node: i32, key: &str, def: i32) -> i32 {
    let v = jfield(node, key);
    if jkind(v) == G2_J_NUM { jnum(v) as i32 } else { def }
}

unsafe fn g2_num_field(node: i32, key: &str, def: f32) -> f32 {
    let v = jfield(node, key);
    if jkind(v) == G2_J_NUM { jnum(v) as f32 } else { def }
}

unsafe fn g2_spec_matches(spec: i32, state: i32) -> bool {
    match jkind(spec) {
        G2_J_STR => {
            let s = jstr(spec);
            if let Some(tag) = s.strip_prefix('#') {
                state_in_tag_named(state, tag)
            } else {
                g2_name_is(state, g2_strip(s))
            }
        }
        G2_J_ARR => {
            let n = jlen(spec);
            let mut i = 0;
            while i < n {
                if g2_spec_matches(jat(spec, i), state) {
                    return true;
                }
                i += 1;
            }
            false
        }
        _ => false,
    }
}

unsafe fn g2_anchor_value(a: i32, min_y: i32, height: i32, sea: i32) -> i32 {
    match jkind(a) {
        G2_J_NUM => jnum(a) as i32,
        G2_J_OBJ => {
            let v = jfield(a, "absolute");
            if jkind(v) == G2_J_NUM { return jnum(v) as i32; }
            let v = jfield(a, "above_bottom");
            if jkind(v) == G2_J_NUM { return min_y + jnum(v) as i32; }
            let v = jfield(a, "below_top");
            if jkind(v) == G2_J_NUM { return min_y + height - 1 - jnum(v) as i32; }
            let v = jfield(a, "relative_to_sea_level");
            if jkind(v) == G2_J_NUM { return sea + jnum(v) as i32; }
            0
        }
        _ => 0,
    }
}

unsafe fn g2_predicate(node: i32, x0: i32, y0: i32, z0: i32) -> bool {
    if node < 0 || jkind(node) < 0 {
        return true;
    }
    let mut x = x0;
    let mut y = y0;
    let mut z = z0;
    let off = jfield(node, "offset");
    if jkind(off) == G2_J_ARR && jlen(off) >= 3 {
        x += jnum(jat(off, 0)) as i32;
        y += jnum(jat(off, 1)) as i32;
        z += jnum(jat(off, 2)) as i32;
    }
    match jtype(node) {
        "height_range" => {
            let mn_node = jfield(node, "min_inclusive");
            let mx_node = jfield(node, "max_inclusive");
            let mn = if jkind(mn_node) < 0 || jkind(mn_node) == 175 {
                i32::MIN
            } else {
                g2_anchor_value(mn_node, world_min_y(), world_height(), world_sea())
            };
            let mx = if jkind(mx_node) < 0 || jkind(mx_node) == 175 {
                i32::MAX
            } else {
                g2_anchor_value(mx_node, world_min_y(), world_height(), world_sea())
            };
            y >= mn && y <= mx
        }
        "all_of" => {
            let arr = jfield(node, "predicates");
            let n = jlen(arr);
            let mut i = 0;
            while i < n {
                if !g2_predicate(jat(arr, i), x0, y0, z0) {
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
                if g2_predicate(jat(arr, i), x0, y0, z0) {
                    return true;
                }
                i += 1;
            }
            false
        }
        "not" => !g2_predicate(jfield(node, "predicate"), x0, y0, z0),
        _ => j_eval_predicate(node, x0, y0, z0),
    }
}

unsafe fn g2_is_base(state: i32, base_name: &str, replaceable: i32) -> bool {
    g2_name_is(state, base_name) || g2_spec_matches(replaceable, state)
}

unsafe fn g2_place_base_if_possible(x: i32, y: i32, z: i32, base_state: i32, replaceable: i32) -> bool {
    if !ensure_can_write(x, y, z) {
        return false;
    }
    if !g2_spec_matches(replaceable, state_at(x, y, z)) {
        return false;
    }
    set_state(x, y, z, base_state)
}

fn g2_clamp_map_f(value: f32, from_min: f32, from_max: f32, to_min: f32, to_max: f32) -> f32 {
    let mut t = (value - from_min) / (from_max - from_min);
    if t < 0.0 { t = 0.0; } else if t > 1.0 { t = 1.0; }
    t * (to_max - to_min) + to_min
}

unsafe fn g2_sample_float(provider: i32) -> f32 {
    match jkind(provider) {
        G2_J_NUM => jnum(provider) as f32,
        G2_J_OBJ => match jtype(provider) {
            "uniform" => {
                let min = g2_num_field(provider, "min_inclusive", 0.0);
                let max = g2_num_field(provider, "max_exclusive", 0.0);
                (rng_float() as f32) * (max - min) + min
            }
            "clamped_normal" => {
                let mean = g2_num_field(provider, "mean", 0.0);
                let dev = g2_num_field(provider, "deviation", 1.0);
                let min = g2_num_field(provider, "min", 0.0);
                let max = g2_num_field(provider, "max", 0.0);
                let g = (g2_next_gaussian() * dev as f64) as f32;
                let v = mean + g;
                if v < min { min } else if v > max { max } else { v }
            }
            "constant" => g2_num_field(provider, "value", 0.0),
            "trapezoid" => {
                let min = g2_num_field(provider, "min", 0.0);
                let max = g2_num_field(provider, "max", 0.0);
                let plateau = g2_num_field(provider, "plateau", 0.0);
                let range = max - min;
                if plateau >= range {
                    return min + (rng_float() as f32) * range;
                }
                let pstart = (range - plateau) / 2.0;
                let pend = range - pstart;
                min + (rng_float() as f32) * pend + (rng_float() as f32) * pstart
            }
            _ => 0.0,
        },
        _ => 0.0,
    }
}

unsafe fn g2_next_gaussian() -> f64 {
    if G2_G_HAS {
        G2_G_HAS = false;
        return G2_G_VAL;
    }
    loop {
        let d = 2.0 * rng_double() - 1.0;
        let e = 2.0 * rng_double() - 1.0;
        let s = d * d + e * e;
        if s < 1.0 && s != 0.0 {
            let g = (-2.0 * s.ln() / s).sqrt();
            G2_G_VAL = e * g;
            G2_G_HAS = true;
            return d * g;
        }
    }
}

unsafe fn g2_pointed_state(pointed_default: i32, thickness: &str, dir: i32, waterlogged: bool) -> i32 {
    let mut st = state_named_prop(pointed_default, "thickness", thickness);
    st = state_named_prop(st, "vertical_direction", if dir > 0 { "up" } else { "down" });
    state_named_prop(st, "waterlogged", if waterlogged { "true" } else { "false" })
}

unsafe fn g2_grow_speleothem(
    x: i32, y: i32, z: i32, dir: i32, height: i32, merged: bool,
    base_name: &str, base_state: i32, pointed_default: i32, replaceable: i32,
) {
    let base_y = y - dir;
    if !g2_is_base(state_at(x, base_y, z), base_name, replaceable) {
        return;
    }
    let mut py = y;
    let mut remaining = height;
    while remaining >= 1 {
        let is_base_col = remaining == height;
        let thickness = if remaining == 2 {
            "frustum"
        } else if remaining == 1 {
            if merged { "tip_merge" } else { "tip" }
        } else if is_base_col {
            "base"
        } else {
            "middle"
        };
        let wl = fluid_of(state_at(x, py, z)) == 1;
        let st = g2_pointed_state(pointed_default, thickness, dir, wl);
        set_state(x, py, z, st);
        py += dir;
        remaining -= 1;
    }
}

#[derive(Clone, Copy)]
struct G2Col {
    floor: i32,
    ceiling: i32,
}

unsafe fn g2_inside(state: i32, mode: i32) -> bool {
    if mode == 0 {
        g2_empty_or_water(state)
    } else {
        g2_empty_or_water(state)
    }
}

unsafe fn g2_edge(state: i32, mode: i32, base_name: &str, replaceable: i32) -> bool {
    if mode == 0 {
        g2_neither_empty_nor_water(state)
    } else {
        g2_is_base(state, base_name, replaceable) || g2_is_lava(state)
    }
}

unsafe fn g2_scan_column(
    x: i32, y: i32, z: i32, range: i32, mode: i32, base_name: &str, replaceable: i32,
) -> Option<G2Col> {
    if !g2_inside(state_at(x, y, z), mode) {
        return None;
    }
    let scan = |step: i32| -> i32 {
        let mut cy = y;
        let mut i = 1;
        while i < range && g2_inside(state_at(x, cy, z), mode) {
            cy += step;
            i += 1;
        }
        if g2_edge(state_at(x, cy, z), mode, base_name, replaceable) { cy } else { i32::MIN }
    };
    let ceiling = scan(1);
    let floor = scan(-1);
    Some(G2Col { floor, ceiling })
}

// ---- overlay ------------------------------------------------------------
unsafe fn g2_overlay(cfg: i32, origin: &Pos) -> bool {
    let arr = jfield(cfg, "features");
    let n = jlen(arr);
    let mut any = false;
    let mut i = 0;
    while i < n {
        if j_place_ref(jat(arr, i), origin) {
            any = true;
        }
        i += 1;
    }
    any
}

// ---- single_block_pillar ------------------------------------------------
unsafe fn g2_single_block_pillar(cfg: i32, origin: &Pos) -> bool {
    let dir = if jfield_str(cfg, "direction") == "down" { -1 } else { 1 };
    let chance_f = jfield(cfg, "chance_to_continue");
    let chance: f32 = if jkind(chance_f) == G2_J_NUM { jnum(chance_f) as f32 } else { 1.0 };
    let can_replace = jfield(cfg, "can_replace");
    let block_prov = jfield(cfg, "block");
    let mut x = origin.x;
    let mut y = origin.y;
    let z = origin.z;
    while g2_predicate(can_replace, x, y, z)
        && (rng_float() as f32) < chance
        && y >= world_min_y() && y < world_min_y() + world_height()
    {
        let st = j_eval_provider(block_prov, x, y, z);
        if st >= 0 {
            set_state(x, y, z, st);
        }
        y += dir;
    }
    y -= dir;
    let cap = jfield(cfg, "cap_feature");
    if jkind(cap) >= 0 {
        j_place_ref(cap, &Pos { x, y, z });
    }
    true
}

// ---- projected_random_patchy_square ------------------------------------
unsafe fn g2_projected_patchy(cfg: i32, origin: &Pos) -> bool {
    let size = j_eval_int(jfield(cfg, "size"));
    let bound = size * size + 1;
    let project_through = jfield(cfg, "project_through");
    let block_prov = jfield(cfg, "block");
    let max_proj = g2_int_field(cfg, "max_projection_height", 0);
    let mut dx = -size;
    while dx <= size {
        let mut dz = -size;
        while dz <= size {
            let probability = dx.abs() * dz.abs();
            if rng_int_bound(bound) < bound - probability {
                let mut bx = origin.x + dx;
                let mut by = origin.y;
                let bz = origin.z + dz;
                let mut drop = max_proj;
                while g2_predicate(project_through, bx, by - 1, bz) {
                    by -= 1;
                    drop -= 1;
                    if drop <= 0 {
                        break;
                    }
                }
                let st = j_eval_provider(block_prov, bx, by, bz);
                if st >= 0 {
                    set_state(bx, by, bz, st);
                }
            }
            dz += 1;
        }
        dx += 1;
    }
    true
}

// ---- root_system --------------------------------------------------------
unsafe fn g2_root_system(cfg: i32, origin: &Pos) -> bool {
    if !is_air(state_at(origin.x, origin.y, origin.z)) {
        return false;
    }
    let req_space = g2_int_field(cfg, "required_vertical_space_for_tree", 0);
    let level_dist = g2_int_field(cfg, "level_test_distance", 0);
    let max_dev = g2_int_field(cfg, "max_level_deviation", 0);
    let root_radius = g2_int_field(cfg, "root_radius", 1).max(1);
    let root_attempts = g2_int_field(cfg, "root_placement_attempts", 0);
    let root_max_h = g2_int_field(cfg, "root_column_max_height", 0);
    let hang_radius = g2_int_field(cfg, "hanging_root_radius", 1).max(1);
    let hang_span = g2_int_field(cfg, "hanging_roots_vertical_span", 1).max(1);
    let hang_attempts = g2_int_field(cfg, "hanging_root_placement_attempts", 0);
    let allowed_water = g2_int_field(cfg, "allowed_vertical_water_for_tree", 0);
    let allowed_tree_pos = jfield(cfg, "allowed_tree_position");
    let root_replaceable = jfield(cfg, "root_replaceable");
    let root_provider = jfield(cfg, "root_state_provider");
    let feature_ref = jfield(cfg, "feature");
    let hang_provider = jfield(cfg, "hanging_root_state_provider");

    let place_dirt_column = |target_y: i32| {
        let mut y = origin.y;
        while y < target_y {
            let mut a = 0;
            while a < root_attempts {
                let dx = rng_int_bound(root_radius) - rng_int_bound(root_radius);
                let dz = rng_int_bound(root_radius) - rng_int_bound(root_radius);
                let px = origin.x + dx;
                let pz = origin.z + dz;
                let st = state_at(px, y, pz);
                if g2_spec_matches(root_replaceable, st) {
                    let rs = j_eval_provider(root_provider, px, y, pz);
                    if rs >= 0 {
                        set_state(px, y, pz, rs);
                    }
                }
                a += 1;
            }
            y += 1;
        }
    };

    let mut dirt_and_tree = false;
    let mut wx = origin.x;
    let mut wy = origin.y;
    let wz = origin.z;
    let mut yy = 0;
    while yy < root_max_h {
        wy += 1;
        let surface = height_at(wx, wz, 3); // WORLD_SURFACE
        if surface < wy {
            break;
        }
        let mut ok_pos = g2_predicate(allowed_tree_pos, wx, wy, wz);
        if ok_pos {
            let mut i = 1;
            while i <= req_space {
                let st = state_at(wx, wy + i, wz);
                let allowed = is_air(st) || (i < allowed_water && g2_is_water_block(st));
                if !allowed {
                    ok_pos = false;
                    break;
                }
                i += 1;
            }
        }
        if ok_pos && level_dist > 0 {
            let dirs: [[i32; 2]; 4] = [[0, 1], [-1, 0], [0, -1], [1, 0]];
            let mut i = 0;
            while i < 4 {
                let cx = wx + dirs[i][0] * level_dist;
                let cz = wz + dirs[i][1] * level_dist;
                let below = state_at(cx, wy - max_dev, cz);
                let above = state_at(cx, wy + max_dev, cz);
                if is_air(below) || !is_air(above) {
                    ok_pos = false;
                    break;
                }
                i += 1;
            }
        }
        if ok_pos {
            let below = state_at(wx, wy - 1, wz);
            if g2_is_lava(below) || !is_solid(below) {
                break;
            }
            if j_place_ref(feature_ref, &Pos { x: wx, y: wy, z: wz }) {
                place_dirt_column(origin.y + yy);
                dirt_and_tree = true;
                break;
            }
        }
        yy += 1;
    }
    if dirt_and_tree {
        let mut a = 0;
        while a < hang_attempts {
            let dx = rng_int_bound(hang_radius) - rng_int_bound(hang_radius);
            let dy = rng_int_bound(hang_span) - rng_int_bound(hang_span);
            let dz = rng_int_bound(hang_radius) - rng_int_bound(hang_radius);
            let px = origin.x + dx;
            let py = origin.y + dy;
            let pz = origin.z + dz;
            if is_air(state_at(px, py, pz)) {
                let above = state_at(px, py + 1, pz);
                if is_solid(above) {
                    let hs = j_eval_provider(hang_provider, px, py, pz);
                    if hs >= 0 {
                        set_state(px, py, pz, hs);
                    }
                }
            }
            a += 1;
        }
    }
    true
}

// ---- sculk helpers ------------------------------------------------------
// Real 26.3 SculkPatchFeature / SculkSpreader / SculkBlock / SculkVeinBlock /
// MultifaceSpreader world-generation path; mirrors sculk-patch263.js.
const SCULK_NON_CORNER: [[i32; 3]; 18] = [
    [0, -1, -1], [-1, 0, -1], [0, 0, -1], [1, 0, -1], [0, 1, -1],
    [-1, -1, 0], [0, -1, 0], [1, -1, 0], [-1, 0, 0], [1, 0, 0], [-1, 1, 0], [0, 1, 0], [1, 1, 0],
    [0, -1, 1], [-1, 0, 1], [0, 0, 1], [1, 0, 1], [0, 1, 1],
];
const SCULK_DIR_AXIS: [i32; 6] = [1, 1, 2, 2, 0, 0]; // y, y, z, z, x, x
const SCULK_REPLACEABLE_TOKENS: &str = "air cave_air void_air water lava short_grass tall_grass fern large_fern dead_bush seagrass tall_seagrass kelp kelp_plant sugar_cane bamboo snow fire soul_fire vine glow_lichen hanging_roots spore_blossom big_dripleaf small_dripleaf dandelion poppy blue_orchid allium azure_bluet red_tulip orange_tulip white_tulip pink_tulip oxeye_daisy cornflower lily_of_the_valley wither_rose torchflower closed_eyeblossom open_eyeblossom pink_petals wildflowers leaf_litter bush firefly_bush short_dry_grass tall_dry_grass sunflower lilac rose_bush peony pitcher_plant sweet_berry_bush oak_sapling spruce_sapling birch_sapling jungle_sapling acacia_sapling dark_oak_sapling cherry_sapling pale_oak_sapling structure_void light bubble_column";
const SCULK_WORLDGEN_TOKENS: &str = "andesite basalt black_terracotta blackstone blue_terracotta brown_terracotta calcite cinnabar clay coarse_dirt cobbled_deepslate cracked_deepslate_bricks cracked_deepslate_tiles crimson_nylium cyan_terracotta deepslate deepslate_bricks deepslate_tiles diorite dirt dripstone_block end_stone granite grass_block gravel gray_terracotta green_terracotta light_blue_terracotta light_gray_terracotta lime_terracotta magenta_terracotta moss_block mud muddy_mangrove_roots mycelium netherrack orange_terracotta pale_moss_block pink_terracotta podzol polished_deepslate purple_terracotta red_sand red_sandstone red_terracotta rooted_dirt sand sandstone smooth_basalt soul_sand soul_soil stone sulfur terracotta tuff warped_nylium white_terracotta yellow_terracotta";

unsafe fn sculk_token(state: i32, list: &'static str) -> bool {
    let name = g2_strip(sstr(state_name(state)));
    let mut rest = list;
    while !rest.is_empty() {
        let bytes = rest.as_bytes();
        let mut cut = 0usize;
        while cut < bytes.len() && bytes[cut] != b' ' && bytes[cut] != b'\n' {
            cut += 1;
        }
        let tok = &rest[..cut];
        if tok == name {
            return true;
        }
        rest = rest[cut..].trim_start();
    }
    false
}

unsafe fn sculk_is_behaviour(state: i32) -> bool {
    g2_name_is(state, "sculk") || g2_name_is(state, "sculk_vein")
}

unsafe fn sculk_has_waterlogged(state: i32) -> bool {
    let p = find_str_runtime("waterlogged");
    if p < 0 {
        return false;
    }
    let v = state_prop_value(state, p);
    v >= 0 && str_bytes(v) == b"true"
}

unsafe fn sculk_water_source(state: i32) -> bool {
    if !g2_name_is(state, "water") {
        return false;
    }
    let p = find_str_runtime("level");
    if p < 0 {
        return true;
    }
    let v = state_prop_value(state, p);
    v < 0 || str_bytes(v) == b"0"
}

unsafe fn sculk_fluid_name(state: i32) -> i32 {
    if g2_name_is(state, "water") || g2_name_is(state, "bubble_column") || g2_name_is(state, "seagrass")
        || g2_name_is(state, "tall_seagrass") || g2_name_is(state, "kelp") || g2_name_is(state, "kelp_plant")
        || sculk_has_waterlogged(state)
    {
        1
    } else if g2_name_is(state, "lava") {
        2
    } else {
        0
    }
}

unsafe fn sculk_water_fluid_source(state: i32) -> bool {
    if g2_name_is(state, "water") {
        return sculk_water_source(state);
    }
    if sculk_has_waterlogged(state) {
        return true;
    }
    g2_name_is(state, "bubble_column") || g2_name_is(state, "seagrass") || g2_name_is(state, "tall_seagrass")
        || g2_name_is(state, "kelp") || g2_name_is(state, "kelp_plant")
}

unsafe fn sculk_is_fire(state: i32) -> bool {
    state_in_tag_named(state, "minecraft:fire") || g2_name_is(state, "fire") || g2_name_is(state, "soul_fire")
}

unsafe fn sculk_is_growth_inhibitor(state: i32) -> bool {
    state_in_tag_named(state, "minecraft:sculk_growth_inhibitors")
        || g2_name_is(state, "sculk_sensor") || g2_name_is(state, "sculk_shrieker")
}

unsafe fn sculk_is_replaceable_state(state: i32) -> bool {
    is_air(state) || sculk_token(state, SCULK_REPLACEABLE_TOKENS)
}

unsafe fn sculk_is_replaceable_world_gen(state: i32) -> bool {
    state_in_tag_named(state, "minecraft:sculk_replaceable_world_gen") || sculk_token(state, SCULK_WORLDGEN_TOKENS)
}

unsafe fn sculk_is_replaceable_substrate(state: i32) -> bool {
    state_in_tag_named(state, "minecraft:sculk_replaceable") || sculk_token(state, SCULK_WORLDGEN_TOKENS)
}

unsafe fn sculk_has_face(state: i32, dir_idx: i32) -> bool {
    if !g2_name_is(state, "sculk_vein") {
        return false;
    }
    let p = find_str_runtime(FACE_NAMES[dir_idx as usize]);
    if p < 0 {
        return false;
    }
    let v = state_prop_value(state, p);
    v >= 0 && str_bytes(v) == b"true"
}

unsafe fn sculk_with_face(state: i32, dir_idx: i32, val: bool) -> i32 {
    state_named_prop(state, FACE_NAMES[dir_idx as usize], if val { "true" } else { "false" })
}

unsafe fn sculk_has_any_face(state: i32) -> bool {
    let mut i = 0;
    while i < 6 {
        if sculk_has_face(state, i) {
            return true;
        }
        i += 1;
    }
    false
}

unsafe fn sculk_face_mask(state: i32) -> u8 {
    let mut m = 0u8;
    let mut i = 0;
    while i < 6 {
        if sculk_has_face(state, i) {
            m |= 1u8 << i;
        }
        i += 1;
    }
    m
}

unsafe fn sculk_on_discharged(x: i32, y: i32, z: i32) {
    let st = state_at(x, y, z);
    if !g2_name_is(st, "sculk_vein") {
        return;
    }
    let mut out = st;
    let mut i = 0;
    while i < 6 {
        if sculk_has_face(out, i) {
            let d = DIRS_ALL[i as usize];
            let nb = state_at(x + d[0], y + d[1], z + d[2]);
            if g2_name_is(nb, "sculk") {
                out = sculk_with_face(out, i, false);
            }
        }
        i += 1;
    }
    if !sculk_has_any_face(out) {
        out = if fluid_of(st) != 0 {
            state_named("minecraft:water")
        } else {
            state_named("minecraft:air")
        };
    }
    set_state(x, y, z, out);
}

unsafe fn sculk_can_attach_to(face: i32, nx: i32, ny: i32, nz: i32) -> bool {
    let _ = face;
    is_solid(state_at(nx, ny, nz))
}

unsafe fn sculk_valid_state_for_placement(target: i32, tx: i32, ty: i32, tz: i32, face: i32) -> bool {
    if g2_name_is(target, "sculk_vein") && sculk_has_face(target, face) {
        return false;
    }
    let d = DIRS_ALL[face as usize];
    sculk_can_attach_to(face, tx + d[0], ty + d[1], tz + d[2])
}

unsafe fn sculk_vein_state_can_be_replaced(
    ox: i32, oy: i32, oz: i32, tx: i32, ty: i32, tz: i32, face: i32, target: i32,
) -> bool {
    let fd = DIRS_ALL[face as usize];
    let nb = state_at(tx + fd[0], ty + fd[1], tz + fd[2]);
    if g2_name_is(nb, "sculk") || g2_name_is(nb, "sculk_catalyst") || g2_name_is(nb, "moving_piston") {
        return false;
    }
    if (ox - tx).abs() + (oy - ty).abs() + (oz - tz).abs() == 2 {
        let opp = DIRS_ALL[(face ^ 1) as usize];
        if is_solid(state_at(ox + opp[0], oy + opp[1], oz + opp[2])) {
            return false;
        }
    }
    let fluid = sculk_fluid_name(target);
    if fluid != 0 && fluid != 1 {
        return false;
    }
    if sculk_is_fire(target) {
        return false;
    }
    if sculk_is_replaceable_state(target) {
        return true;
    }
    if is_air(target) {
        return true;
    }
    if g2_name_is(target, "sculk_vein") {
        return true;
    }
    if g2_name_is(target, "water") && sculk_water_source(target) {
        return true;
    }
    false
}

unsafe fn sculk_vein_placement_state(target: i32, tx: i32, ty: i32, tz: i32, face: i32) -> i32 {
    if !sculk_valid_state_for_placement(target, tx, ty, tz, face) {
        return -1;
    }
    if g2_name_is(target, "sculk_vein") {
        return sculk_with_face(target, face, true);
    }
    let mut res = state_named("minecraft:sculk_vein");
    if sculk_fluid_name(target) == 1 && sculk_water_fluid_source(target) {
        res = state_named_prop(res, "waterlogged", "true");
    }
    sculk_with_face(res, face, true)
}

unsafe fn sculk_place_spread(sx: i32, sy: i32, sz: i32, face: i32, target: i32) -> bool {
    let st = sculk_vein_placement_state(target, sx, sy, sz, face);
    if st < 0 {
        return false;
    }
    set_state(sx, sy, sz, st)
}

// MultifaceSpreader.spreadAll; mode 0 = SAME_POSITION only (sameSpaceSpreader),
// mode 1 = SAME_POSITION, SAME_PLANE, WRAP_AROUND.
unsafe fn sculk_spread_all(snapshot: i32, x: i32, y: i32, z: i32, mode: i32) -> bool {
    let other_valid = !g2_name_is(snapshot, "sculk_vein");
    let mut placed = 0i32;
    let ntypes = if mode == 0 { 1 } else { 3 };
    let mut d = 0;
    while d < 6 {
        if !(other_valid || sculk_has_face(snapshot, d)) {
            d += 1;
            continue;
        }
        let mut s = 0;
        while s < 6 {
            if SCULK_DIR_AXIS[s as usize] != SCULK_DIR_AXIS[d as usize]
                && !sculk_has_face(snapshot, s)
            {
                let sd = DIRS_ALL[s as usize];
                let fd = DIRS_ALL[d as usize];
                let mut ti = 0;
                while ti < ntypes {
                    let (sx, sy, sz, face) = if ti == 0 {
                        (x, y, z, s)
                    } else if ti == 1 {
                        (x + sd[0], y + sd[1], z + sd[2], d)
                    } else {
                        (x + sd[0] + fd[0], y + sd[1] + fd[1], z + sd[2] + fd[2], s ^ 1)
                    };
                    let target = state_at(sx, sy, sz);
                    if sculk_vein_state_can_be_replaced(x, y, z, sx, sy, sz, face, target)
                        && sculk_valid_state_for_placement(target, sx, sy, sz, face)
                    {
                        if sculk_place_spread(sx, sy, sz, face, target) {
                            placed += 1;
                        }
                        break;
                    }
                    ti += 1;
                }
            }
            s += 1;
        }
        d += 1;
    }
    placed > 0
}

unsafe fn sculk_regrow(x: i32, y: i32, z: i32, state: i32, mask: u8) -> bool {
    let mut st = state_named("minecraft:sculk_vein");
    let mut any = false;
    let mut d = 0;
    while d < 6 {
        if (mask & (1u8 << d)) != 0 {
            let dd = DIRS_ALL[d as usize];
            if sculk_can_attach_to(d, x + dd[0], y + dd[1], z + dd[2]) {
                st = sculk_with_face(st, d, true);
                any = true;
            }
        }
        d += 1;
    }
    if !any {
        return false;
    }
    if sculk_fluid_name(state) != 0 {
        st = state_named_prop(st, "waterlogged", "true");
    }
    set_state(x, y, z, st)
}

unsafe fn sculk_has_substrate_access(state: i32, x: i32, y: i32, z: i32) -> bool {
    if !g2_name_is(state, "sculk_vein") {
        return false;
    }
    let mut d = 0;
    while d < 6 {
        if sculk_has_face(state, d) {
            let dd = DIRS_ALL[d as usize];
            if sculk_is_replaceable_substrate(state_at(x + dd[0], y + dd[1], z + dd[2])) {
                return true;
            }
        }
        d += 1;
    }
    false
}

unsafe fn sculk_attempt_place_sculk(x: i32, y: i32, z: i32) -> bool {
    let state = state_at(x, y, z);
    if !g2_name_is(state, "sculk_vein") {
        return false;
    }
    let mut order: [i32; 6] = [0, 1, 2, 3, 4, 5];
    let mut i = 6;
    while i > 1 {
        let j = rng_int_bound(i);
        let t = order[(i - 1) as usize];
        order[(i - 1) as usize] = order[j as usize];
        order[j as usize] = t;
        i -= 1;
    }
    let mut oi = 0;
    while oi < 6 {
        let dir_idx = order[oi];
        if sculk_has_face(state, dir_idx) {
            let d = DIRS_ALL[dir_idx as usize];
            let nx = x + d[0];
            let ny = y + d[1];
            let nz = z + d[2];
            let nst = state_at(nx, ny, nz);
            if sculk_is_replaceable_world_gen(nst) {
                set_state(nx, ny, nz, state_named("minecraft:sculk"));
                sculk_spread_all(state_named("minecraft:sculk"), nx, ny, nz, 1);
                let opposite = dir_idx ^ 1;
                let mut vd = 0;
                while vd < 6 {
                    if vd != opposite {
                        let vdir = DIRS_ALL[vd as usize];
                        let vx = nx + vdir[0];
                        let vy = ny + vdir[1];
                        let vz = nz + vdir[2];
                        if g2_name_is(state_at(vx, vy, vz), "sculk_vein") {
                            sculk_on_discharged(vx, vy, vz);
                        }
                    }
                    vd += 1;
                }
                return true;
            }
        }
        oi += 1;
    }
    false
}

unsafe fn sculk_can_place_growth(x: i32, y: i32, z: i32) -> bool {
    let above = state_at(x, y + 1, z);
    if !(is_air(above) || g2_name_is(above, "water")) {
        return false;
    }
    let mut count = 0;
    let mut dx = -4;
    while dx <= 4 {
        let mut dz = -4;
        while dz <= 4 {
            let mut dy = 0;
            while dy <= 2 {
                if sculk_is_growth_inhibitor(state_at(x + dx, y + dy, z + dz)) {
                    count += 1;
                    if count > 2 {
                        return false;
                    }
                }
                dy += 1;
            }
            dz += 1;
        }
        dx += 1;
    }
    true
}

unsafe fn sculk_growth_state(x: i32, y: i32, z: i32) -> i32 {
    let mut state;
    if rng_int_bound(11) == 0 {
        state = state_named("minecraft:sculk_shrieker");
        state = state_named_prop(state, "can_summon", "true");
        state = state_named_prop(state, "shrieking", "false");
        state = state_named_prop(state, "waterlogged", "false");
    } else {
        state = state_named("minecraft:sculk_sensor");
        state = state_named_prop(state, "power", "0");
        state = state_named_prop(state, "sculk_sensor_phase", "inactive");
        state = state_named_prop(state, "waterlogged", "false");
    }
    if fluid_of(state_at(x, y, z)) != 0 {
        state = state_named_prop(state, "waterlogged", "true");
    }
    state
}

#[derive(Clone, Copy)]
struct G2Cursor {
    x: i32,
    y: i32,
    z: i32,
    charge: i32,
    update_delay: i32,
    decay_delay: i32,
    facings_valid: bool,
    facings_mask: u8,
}

unsafe fn sculk_decay_penalty(c: &G2Cursor, origin: &Pos, charge: i32) -> i32 {
    let dx = (c.x - origin.x) as f64;
    let dy = (c.y - origin.y) as f64;
    let dz = (c.z - origin.z) as f64;
    let dist = (dx * dx + dy * dy + dz * dz).sqrt();
    let outer = (dist as f32) - 1.0f32;
    let g = outer * outer;
    let denom = ((24 - 1) * (24 - 1)) as f32;
    let factor = (g / denom).min(1.0f32);
    (((charge as f32) * factor * 0.5f32) as i32).max(1)
}

unsafe fn sculk_block_use_charge(c: &G2Cursor, origin: &Pos) -> i32 {
    let charge = c.charge;
    if charge != 0 && rng_int_bound(5) == 0 {
        let dx = c.x - origin.x;
        let dy = c.y - origin.y;
        let dz = c.z - origin.z;
        let close = dx * dx + dy * dy + dz * dz < 1;
        if !close && sculk_can_place_growth(c.x, c.y, c.z) {
            let cost = 50;
            if rng_int_bound(cost) < charge {
                let gy = c.y + 1;
                let gs = sculk_growth_state(c.x, gy, c.z);
                if ensure_can_write(c.x, gy, c.z) {
                    set_state(c.x, gy, c.z, gs);
                }
            }
            return (charge - cost).max(0);
        }
        if rng_int_bound(10) == 0 {
            if close {
                return charge - 1;
            }
            return charge - sculk_decay_penalty(c, origin, charge);
        }
    }
    charge
}

unsafe fn sculk_vein_use_charge(c: &G2Cursor, spread_veins: bool) -> i32 {
    if spread_veins && sculk_attempt_place_sculk(c.x, c.y, c.z) {
        return c.charge - 1;
    }
    if rng_int_bound(5) == 0 {
        return ((c.charge as f32) * 0.5f32).floor() as i32;
    }
    c.charge
}

unsafe fn sculk_is_unobstructed(x: i32, y: i32, z: i32, dir_idx: i32) -> bool {
    let d = DIRS_ALL[dir_idx as usize];
    !is_solid(state_at(x + d[0], y + d[1], z + d[2]))
}

unsafe fn sculk_movement_unobstructed(ox: i32, oy: i32, oz: i32, cx: i32, cy: i32, cz: i32) -> bool {
    if (ox - cx).abs() + (oy - cy).abs() + (oz - cz).abs() == 1 {
        return true;
    }
    let dx = cx - ox;
    let dy = cy - oy;
    let dz = cz - oz;
    let dir_x = if dx < 0 { 4 } else { 5 };
    let dir_y = if dy < 0 { 0 } else { 1 };
    let dir_z = if dz < 0 { 2 } else { 3 };
    if dx == 0 {
        return sculk_is_unobstructed(ox, oy, oz, dir_y) || sculk_is_unobstructed(ox, oy, oz, dir_z);
    }
    if dy == 0 {
        return sculk_is_unobstructed(ox, oy, oz, dir_x) || sculk_is_unobstructed(ox, oy, oz, dir_z);
    }
    sculk_is_unobstructed(ox, oy, oz, dir_x) || sculk_is_unobstructed(ox, oy, oz, dir_y)
}

unsafe fn sculk_valid_movement_pos(c: &G2Cursor, origin: &Pos) -> Option<(i32, i32, i32)> {
    let mut order = SCULK_NON_CORNER;
    let mut i = 18;
    while i > 1 {
        let j = rng_int_bound(i);
        let t = order[(i - 1) as usize];
        order[(i - 1) as usize] = order[j as usize];
        order[j as usize] = t;
        i -= 1;
    }
    let mut best = (origin.x, origin.y, origin.z);
    let mut oi = 0;
    while oi < 18 {
        let off = order[oi];
        let nx = origin.x + off[0];
        let ny = origin.y + off[1];
        let nz = origin.z + off[2];
        let ddx = c.x - nx;
        let ddz = c.z - nz;
        if ddx * ddx + ddz * ddz > 144 {
            oi += 1;
            continue;
        }
        let nst = state_at(nx, ny, nz);
        if !sculk_is_behaviour(nst) {
            oi += 1;
            continue;
        }
        if !sculk_movement_unobstructed(origin.x, origin.y, origin.z, nx, ny, nz) {
            oi += 1;
            continue;
        }
        best = (nx, ny, nz);
        if sculk_has_substrate_access(nst, nx, ny, nz) {
            break;
        }
        oi += 1;
    }
    if best == (origin.x, origin.y, origin.z) {
        None
    } else {
        Some(best)
    }
}

unsafe fn sculk_update_cursor(c: &mut G2Cursor, origin: &Pos, spread_veins: bool) {
    if c.charge <= 0 {
        return;
    }
    if c.update_delay > 0 {
        c.update_delay -= 1;
        return;
    }
    let mut state = state_at(c.x, c.y, c.z);
    let mut beh = if g2_name_is(state, "sculk") {
        1
    } else if g2_name_is(state, "sculk_vein") {
        2
    } else {
        0
    };
    if spread_veins {
        let spread = if beh != 0 {
            sculk_spread_all(state_at(c.x, c.y, c.z), c.x, c.y, c.z, 1)
        } else if !c.facings_valid {
            sculk_spread_all(state_at(c.x, c.y, c.z), c.x, c.y, c.z, 0)
        } else if c.facings_mask != 0 && (is_air(state) || sculk_fluid_name(state) == 1) {
            sculk_regrow(c.x, c.y, c.z, state, c.facings_mask)
        } else {
            sculk_spread_all(state_at(c.x, c.y, c.z), c.x, c.y, c.z, 1)
        };
        if spread && beh != 1 {
            state = state_at(c.x, c.y, c.z);
            beh = if g2_name_is(state, "sculk") {
                1
            } else if g2_name_is(state, "sculk_vein") {
                2
            } else {
                0
            };
        }
    }
    if beh == 1 {
        let nv = sculk_block_use_charge(c, origin);
        c.charge = nv;
    } else if beh == 2 {
        let nv = sculk_vein_use_charge(c, spread_veins);
        c.charge = nv;
    } else if c.decay_delay <= 0 {
        c.charge = 0;
    }
    if c.charge <= 0 {
        if beh == 2 {
            sculk_on_discharged(c.x, c.y, c.z);
        }
        return;
    }
    if let Some(m) = sculk_valid_movement_pos(c, origin) {
        if beh == 2 {
            sculk_on_discharged(c.x, c.y, c.z);
        }
        c.x = m.0;
        c.y = m.1;
        c.z = m.2;
        state = state_at(c.x, c.y, c.z);
        if g2_name_is(state, "sculk") {
            c.facings_valid = true;
            c.facings_mask = 0;
        } else if g2_name_is(state, "sculk_vein") {
            c.facings_valid = true;
            c.facings_mask = sculk_face_mask(state);
        }
        c.decay_delay = 1;
        c.update_delay = 1;
    } else {
        if beh == 2 {
            sculk_on_discharged(c.x, c.y, c.z);
        }
        c.charge = 0;
    }
}

unsafe fn sculk_can_spread_from(x: i32, y: i32, z: i32) -> bool {
    let state = state_at(x, y, z);
    if sculk_is_behaviour(state) {
        return true;
    }
    if !(is_air(state) || (g2_name_is(state, "water") && sculk_water_source(state))) {
        return false;
    }
    let mut d = 0;
    while d < 6 {
        let dd = DIRS_ALL[d as usize];
        if is_solid(state_at(x + dd[0], y + dd[1], z + dd[2])) {
            return true;
        }
        d += 1;
    }
    false
}

unsafe fn g2_sculk_patch(cfg: i32, origin: &Pos) -> bool {
    let charge_count = g2_int_field(cfg, "charge_count", 0);
    let amount_per_charge = g2_int_field(cfg, "amount_per_charge", 0);
    let spread_attempts = g2_int_field(cfg, "spread_attempts", 0);
    let growth_rounds = g2_int_field(cfg, "growth_rounds", 0);
    let spread_rounds = g2_int_field(cfg, "spread_rounds", 0);
    if !sculk_can_spread_from(origin.x, origin.y, origin.z) {
        return false;
    }
    let empty = G2Cursor {
        x: 0, y: 0, z: 0, charge: 0, update_delay: 0, decay_delay: 0,
        facings_valid: false, facings_mask: 0,
    };
    let mut cursors: [G2Cursor; 32] = [empty; 32];
    let mut n_cursors = 0usize;
    let total_rounds = spread_rounds + growth_rounds;
    let mut round = 0;
    while round < total_rounds {
        let mut ci = 0;
        while ci < charge_count {
            let mut charge = amount_per_charge;
            while charge > 0 {
                let cur = charge.min(1000);
                if n_cursors < 32 {
                    cursors[n_cursors] = G2Cursor {
                        x: origin.x, y: origin.y, z: origin.z, charge: cur,
                        update_delay: 0, decay_delay: 1, facings_valid: false, facings_mask: 0,
                    };
                    n_cursors += 1;
                }
                charge -= cur;
            }
            ci += 1;
        }
        let spread_veins = round < spread_rounds;
        let mut attempt = 0;
        while attempt < spread_attempts {
            if n_cursors == 0 {
                attempt += 1;
                continue;
            }
            let mut next: [G2Cursor; 32] = cursors;
            let mut n_next = 0usize;
            let mut idx = 0usize;
            while idx < n_cursors {
                let mut c = cursors[idx];
                let chess = (c.x - origin.x).abs().max((c.y - origin.y).abs()).max((c.z - origin.z).abs());
                if chess > 1024 {
                    idx += 1;
                    continue;
                }
                sculk_update_cursor(&mut c, origin, spread_veins);
                if c.charge > 0 {
                    next[n_next] = c;
                    n_next += 1;
                }
                idx += 1;
            }
            cursors = next;
            n_cursors = n_next;
            attempt += 1;
        }
        n_cursors = 0; // SculkSpreader.clear() at the end of every round
        round += 1;
    }
    true
}

// ---- random_neighbor_spread --------------------------------------------
unsafe fn g2_random_neighbor_spread(cfg: i32, origin: &Pos) -> bool {
    let block_prov = jfield(cfg, "block");
    let os = j_eval_provider(block_prov, origin.x, origin.y, origin.z);
    if os >= 0 {
        set_state(origin.x, origin.y, origin.z, os);
    }
    let attempts = j_eval_int(jfield(cfg, "attempts"));
    let can_replace = jfield(cfg, "can_replace");
    let accepted = jfield(cfg, "accepted_neighbors");
    let xz_prov = jfield(cfg, "xz_offset");
    let y_prov = jfield(cfg, "y_offset");
    let mut a = 0;
    while a < attempts {
        let dx = j_eval_int(xz_prov);
        let dy = j_eval_int(y_prov);
        let dz = j_eval_int(xz_prov);
        let px = origin.x + dx;
        let py = origin.y + dy;
        let pz = origin.z + dz;
        if g2_predicate(can_replace, px, py, pz) {
            let mut neighbours = 0;
            let mut i = 0;
            while i < 6 {
                let d = DIRS_ALL[i as usize];
                let ns = state_at(px + d[0], py + d[1], pz + d[2]);
                if g2_spec_matches(accepted, ns) {
                    neighbours += 1;
                    if neighbours > 1 {
                        break;
                    }
                }
                i += 1;
            }
            if neighbours == 1 {
                let st = j_eval_provider(block_prov, px, py, pz);
                if st >= 0 {
                    set_state(px, py, pz, st);
                }
            }
        }
        a += 1;
    }
    true
}

// ---- stepped_column_cluster --------------------------------------------
unsafe fn g2_stepped_column_cluster(cfg: i32, origin: &Pos) -> bool {
    let cannot_spec = jfield(cfg, "cannot_place_on");
    let can_replace = jfield(cfg, "can_replace");
    let continue_through = jfield(cfg, "continue_through");
    let block_prov = jfield(cfg, "block");
    let can_place_at = |x: i32, y: i32, z: i32| -> bool {
        if !g2_predicate(can_replace, x, y, z) {
            return false;
        }
        let below = state_at(x, y - 1, z);
        !is_air(below) && !g2_spec_matches(cannot_spec, below)
    };
    if !can_place_at(origin.x, origin.y, origin.z) {
        return false;
    }
    let column_height = j_eval_int(jfield(cfg, "height"));
    let cluster_reach = column_height.min(j_eval_int(jfield(cfg, "cluster_reach")));
    let count = j_eval_int(jfield(cfg, "column_count"));
    let mut placed = false;
    let width = 2 * cluster_reach + 1;
    let depth = 2 * cluster_reach + 1;
    let find_surface = |x: i32, y: i32, z: i32, limit: i32| -> Option<Pos> {
        let mut cy = y;
        let mut lim = limit;
        while cy > world_min_y() + 1 && lim > 0 {
            lim -= 1;
            if can_place_at(x, cy, z) {
                return Some(Pos { x, y: cy, z });
            }
            cy -= 1;
        }
        None
    };
    let find_air = |x: i32, y: i32, z: i32, limit: i32| -> Option<Pos> {
        let mut cy = y;
        let mut lim = limit;
        let max_y = world_min_y() + world_height() - 1;
        while cy <= max_y && lim > 0 {
            lim -= 1;
            let st = state_at(x, cy, z);
            if g2_spec_matches(cannot_spec, st) {
                return None;
            }
            if is_air(st) {
                return Some(Pos { x, y: cy, z });
            }
            cy += 1;
        }
        None
    };
    let mut ci = 0;
    while ci < count {
        let rx = rng_int_bound(width);
        let _ry = rng_int_bound(1);
        let rz = rng_int_bound(depth);
        let px = origin.x - cluster_reach + rx;
        let py = origin.y;
        let pz = origin.z - cluster_reach + rz;
        let blocks_to_place_y = column_height - (px - origin.x).abs() - (pz - origin.z).abs();
        if blocks_to_place_y >= 0 {
            let reach = j_eval_int(jfield(cfg, "column_reach"));
            let mut any = false;
            let mut z = pz - reach;
            while z <= pz + reach {
                let mut x = px - reach;
                while x <= px + reach {
                    let step_limit = (x - px).abs() + (z - pz).abs();
                    let col = if g2_predicate(can_replace, x, py, z) {
                        find_surface(x, py, z, step_limit)
                    } else {
                        find_air(x, py, z, step_limit)
                    };
                    if let Some(c) = col {
                        let mut blocks_y = blocks_to_place_y - step_limit / 2;
                        let mut cursor = c;
                        while blocks_y >= 0 {
                            if g2_predicate(can_replace, cursor.x, cursor.y, cursor.z) {
                                let st = j_eval_provider(block_prov, cursor.x, cursor.y, cursor.z);
                                if st >= 0 {
                                    set_state(cursor.x, cursor.y, cursor.z, st);
                                }
                                cursor.y += 1;
                                any = true;
                            } else {
                                if !g2_predicate(continue_through, cursor.x, cursor.y, cursor.z) {
                                    break;
                                }
                                cursor.y += 1;
                            }
                            blocks_y -= 1;
                        }
                    }
                    x += 1;
                }
                z += 1;
            }
            if any {
                placed = true;
            }
        }
        ci += 1;
    }
    placed
}

// ---- speleothem (single) ------------------------------------------------
unsafe fn g2_speleothem(cfg: i32, origin: &Pos) -> bool {
    let base_name = {
        let s = jfield_str(cfg, "base_block");
        if s.is_empty() { "dripstone_block" } else { g2_strip(s) }
    };
    let pointed_name = {
        let s = jfield_str(cfg, "pointed_block");
        if s.is_empty() { "pointed_dripstone" } else { g2_strip(s) }
    };
    let replaceable = jfield(cfg, "replaceable_blocks");
    let chance_taller = g2_num_field(cfg, "chance_of_taller_generation", 0.2);
    let chance_dir = g2_num_field(cfg, "chance_of_directional_spread", 0.7);
    let chance_r2 = g2_num_field(cfg, "chance_of_spread_radius2", 0.5);
    let chance_r3 = g2_num_field(cfg, "chance_of_spread_radius3", 0.5);
    let base_state = state_named(base_name);
    let pointed_default = state_named(pointed_name);
    let can_above = g2_is_base(state_at(origin.x, origin.y + 1, origin.z), base_name, replaceable);
    let can_below = g2_is_base(state_at(origin.x, origin.y - 1, origin.z), base_name, replaceable);
    let dir: i32;
    if can_above && can_below {
        dir = if rng_bool() { -1 } else { 1 };
    } else if can_above {
        dir = -1;
    } else if can_below {
        dir = 1;
    } else {
        return false;
    }
    let root_y = origin.y - dir;
    g2_place_base_if_possible(origin.x, root_y, origin.z, base_state, replaceable);
    let mut di = 0;
    while di < 4 {
        let d = DIRS_HORIZ[di];
        if (rng_float() as f32) > chance_dir {
            di += 1;
            continue;
        }
        let p1x = origin.x + d[0];
        let p1z = origin.z + d[2];
        g2_place_base_if_possible(p1x, root_y, p1z, base_state, replaceable);
        if (rng_float() as f32) > chance_r2 {
            di += 1;
            continue;
        }
        let d2 = DIRS_ALL[rng_int_bound(6) as usize];
        let p2x = p1x + d2[0];
        let p2y = root_y + d2[1];
        let p2z = p1z + d2[2];
        g2_place_base_if_possible(p2x, p2y, p2z, base_state, replaceable);
        if (rng_float() as f32) > chance_r3 {
            di += 1;
            continue;
        }
        let d3 = DIRS_ALL[rng_int_bound(6) as usize];
        let p3x = p2x + d3[0];
        let p3y = p2y + d3[1];
        let p3z = p2z + d3[2];
        g2_place_base_if_possible(p3x, p3y, p3z, base_state, replaceable);
        di += 1;
    }
    let above_origin = state_at(origin.x, origin.y + dir, origin.z);
    let height = if (rng_float() as f32) < chance_taller && g2_empty_or_water(above_origin) { 2 } else { 1 };
    g2_grow_speleothem(
        origin.x, origin.y, origin.z, dir, height, false,
        base_name, base_state, pointed_default, replaceable,
    );
    true
}

unsafe fn g2_speleo_height_normal(mean: f32, dev: f32, min: f32, max: f32) -> f32 {
    let v = mean + g2_next_gaussian() as f32 * dev;
    if v < min { min } else if v > max { max } else { v }
}

// ---- speleothem_cluster -------------------------------------------------
unsafe fn g2_speleothem_cluster(cfg: i32, origin: &Pos) -> bool {
    G2_G_HAS = false;
    G2_G_VAL = 0.0;
    let base_name = {
        let s = jfield_str(cfg, "base_block");
        if s.is_empty() { "dripstone_block" } else { g2_strip(s) }
    };
    let pointed_name = {
        let s = jfield_str(cfg, "pointed_block");
        if s.is_empty() { "pointed_dripstone" } else { g2_strip(s) }
    };
    let replaceable = jfield(cfg, "replaceable_blocks");
    let search_range = g2_int_field(cfg, "floor_to_ceiling_search_range", 0);
    let max_diff = g2_int_field(cfg, "max_stalagmite_stalactite_height_diff", 0);
    let height_dev = g2_int_field(cfg, "height_deviation", 0) as f32;
    let chance_max = g2_num_field(cfg, "chance_of_speleothem_at_max_distance_from_center", 0.0);
    let max_edge_dist = g2_int_field(cfg, "max_distance_from_edge_affecting_chance_of_speleothem", 0);
    let max_center_dist = g2_int_field(cfg, "max_distance_from_center_affecting_height_bias", 0);
    let base_state = state_named(base_name);
    let pointed_default = state_named(pointed_name);
    if !g2_empty_or_water(state_at(origin.x, origin.y, origin.z)) {
        return false;
    }
    let height = j_eval_int(jfield(cfg, "height"));
    let wetness = g2_sample_float(jfield(cfg, "wetness"));
    let density = g2_sample_float(jfield(cfg, "density"));
    let x_radius = j_eval_int(jfield(cfg, "radius"));
    let z_radius = j_eval_int(jfield(cfg, "radius"));
    let thickness_prov = jfield(cfg, "speleothem_block_layer_thickness");

    let mut dx = -x_radius;
    while dx <= x_radius {
        let mut dz = -z_radius;
        while dz <= z_radius {
            let xe = x_radius - dx.abs();
            let ze = z_radius - dz.abs();
            let dist_edge = xe.min(ze) as f32;
            let chance = g2_clamp_map_f(dist_edge, 0.0, max_edge_dist as f32, chance_max, 1.0) as f64;
            let px = origin.x + dx;
            let py = origin.y;
            let pz = origin.z + dz;
            // place_column inline
            let scanned = g2_scan_column(px, py, pz, search_range, 0, base_name, replaceable);
            if let Some(col) = scanned {
                let ceiling = col.ceiling;
                let mut floor = col.floor;
                let has_ceiling = ceiling != i32::MIN;
                let has_floor = floor != i32::MIN;
                if has_ceiling || has_floor {
                    let want_pool = (rng_float() as f32) < wetness;
                    if has_floor && want_pool {
                        let fx = px;
                        let fy = floor;
                        let fz = pz;
                        let fstate = state_at(fx, fy, fz);
                        let mut can_pool = !(g2_is_water_block(fstate) || g2_name_is(fstate, base_name) || g2_name_is(fstate, pointed_name));
                        if can_pool && fluid_of(state_at(fx, fy + 1, fz)) == 1 {
                            can_pool = false;
                        }
                        if can_pool {
                            let mut hi = 0;
                            while hi < 4 {
                                let d = DIRS_HORIZ[hi];
                                let nx = fx + d[0];
                                let nz = fz + d[2];
                                let ns = state_at(nx, fy, nz);
                                if !(state_in_tag_named(ns, "minecraft:base_stone_overworld") || fluid_of(state_at(nx, fy, nz)) == 1) {
                                    can_pool = false;
                                    break;
                                }
                                hi += 1;
                            }
                        }
                        if can_pool {
                            let down = state_at(fx, fy - 1, fz);
                            if !(state_in_tag_named(down, "minecraft:base_stone_overworld") || fluid_of(state_at(fx, fy - 1, fz)) == 1) {
                                can_pool = false;
                            }
                        }
                        if can_pool {
                            set_state(fx, fy, fz, state_named("minecraft:water"));
                            floor = fy - 1;
                        }
                    }
                    let has_floor2 = floor != i32::MIN;
                    let col_height: Option<i32> = if has_ceiling && has_floor2 {
                        Some(ceiling - floor - 1)
                    } else {
                        None
                    };
                    let want_stalactite = rng_double() < chance;
                    let mut stalactite_height = 0i32;
                    if has_ceiling && want_stalactite && !g2_is_lava(state_at(px, ceiling, pz)) {
                        let thickness = j_eval_int(thickness_prov);
                        let mut cc = 0;
                        let mut py2 = ceiling;
                        while cc < thickness {
                            if !g2_spec_matches(replaceable, state_at(px, py2, pz)) {
                                break;
                            }
                            set_state(px, py2, pz, base_state);
                            py2 += 1;
                            cc += 1;
                        }
                        let max_h = if has_ceiling && has_floor2 {
                            height.min(ceiling - floor)
                        } else {
                            height
                        };
                        if (rng_float() as f32) > density {
                            stalactite_height = 0;
                        } else {
                            let dist_center = dx.abs() + dz.abs();
                            let mean = g2_clamp_map_f(
                                dist_center as f32, 0.0, max_center_dist as f32, (max_h as f32) / 2.0f32, 0.0,
                            );
                            stalactite_height = g2_speleo_height_normal(mean, height_dev, 0.0, max_h as f32) as i32;
                        }
                    }
                    let want_stalagmite = rng_double() < chance;
                    let mut stalagmite_height = 0i32;
                    if has_floor2 && want_stalagmite && !g2_is_lava(state_at(px, floor, pz)) {
                        let thickness = j_eval_int(thickness_prov);
                        let mut cc = 0;
                        let mut py2 = floor;
                        while cc < thickness {
                            if !g2_spec_matches(replaceable, state_at(px, py2, pz)) {
                                break;
                            }
                            set_state(px, py2, pz, base_state);
                            py2 -= 1;
                            cc += 1;
                        }
                        if has_ceiling {
                            let extra = -max_diff + rng_int_bound(2 * max_diff + 1);
                            stalagmite_height = (stalactite_height + extra).max(0);
                        } else if (rng_float() as f32) > density {
                            stalagmite_height = 0;
                        } else {
                            let dist_center = dx.abs() + dz.abs();
                            let mean = g2_clamp_map_f(
                                dist_center as f32, 0.0, max_center_dist as f32, (height as f32) / 2.0f32, 0.0,
                            );
                            stalagmite_height = g2_speleo_height_normal(mean, height_dev, 0.0, height as f32) as i32;
                        }
                    }
                    let mut actual_stalactite = stalactite_height;
                    let mut actual_stalagmite = stalagmite_height;
                    if has_ceiling && has_floor2 && ceiling - stalactite_height <= floor + stalagmite_height {
                        let lowest = (ceiling - stalactite_height).max(floor + 1);
                        let highest = (floor + stalagmite_height).min(ceiling - 1);
                        let actual_bottom = lowest + rng_int_bound(highest + 1 - lowest + 1);
                        let actual_top = actual_bottom - 1;
                        actual_stalactite = ceiling - actual_bottom;
                        actual_stalagmite = actual_top - floor;
                    }
                    if has_ceiling {
                        let mut avail = 0;
                        let mut yy = ceiling - 1;
                        while avail < actual_stalactite && g2_empty_or_water(state_at(px, yy, pz)) {
                            avail += 1;
                            yy -= 1;
                        }
                        actual_stalactite = avail;
                    }
                    if has_floor2 {
                        let mut avail = 0;
                        let mut yy = floor + 1;
                        while avail < actual_stalagmite && g2_empty_or_water(state_at(px, yy, pz)) {
                            avail += 1;
                            yy += 1;
                        }
                        actual_stalagmite = avail;
                    }
                    let merge_tips = rng_bool() && actual_stalactite > 0 && actual_stalagmite > 0
                        && col_height == Some(actual_stalactite + actual_stalagmite);
                    if has_ceiling {
                        g2_grow_speleothem(
                            px, ceiling - 1, pz, -1, actual_stalactite, merge_tips,
                            base_name, base_state, pointed_default, replaceable,
                        );
                    }
                    if has_floor2 {
                        g2_grow_speleothem(
                            px, floor + 1, pz, 1, actual_stalagmite, merge_tips,
                            base_name, base_state, pointed_default, replaceable,
                        );
                    }
                }
            }
            dz += 1;
        }
        dx += 1;
    }
    true
}

// ---- large_dripstone ----------------------------------------------------
fn g2_speleothem_height(xz_dist: f64, radius: f64, scale: f64, bluntness: f64) -> f64 {
    const CUTOFF: f64 = 0.384;
    let xz = if xz_dist > bluntness { xz_dist } else { bluntness };
    let r = xz / radius * CUTOFF;
    let part1 = 0.75 * r.powf(4.0 / 3.0);
    let part2 = r.powf(2.0 / 3.0);
    let part3 = (1.0 / 3.0) * r.ln();
    let h = (scale * (part1 - part2 - part3)).max(0.0);
    h / CUTOFF * radius
}

#[derive(Clone, Copy)]
struct G2Wind {
    active: bool,
    wind_x: f32,
    wind_z: f32,
    origin_y: i32,
    max_offset: i32,
}

#[derive(Clone, Copy)]
struct G2LargeSpeleo {
    root_x: i32,
    root_y: i32,
    root_z: i32,
    pointing_up: bool,
    radius: i32,
    blunt: f32,
    scale: f32,
}

unsafe fn g2_wind_offset(w: &G2Wind, x: i32, y: i32, z: i32) -> Pos {
    if !w.active {
        return Pos { x, y, z };
    }
    let dy = (w.origin_y - y) as f64;
    let mut dx = (w.wind_x as f64 * dy).floor() as i32;
    let mut dz = (w.wind_z as f64 * dy).floor() as i32;
    if dx < -w.max_offset { dx = -w.max_offset; } else if dx > w.max_offset { dx = w.max_offset; }
    if dz < -w.max_offset { dz = -w.max_offset; } else if dz > w.max_offset { dz = w.max_offset; }
    Pos { x: x + dx, y, z: z + dz }
}

unsafe fn g2_large_speleo_height_at(s: &G2LargeSpeleo, check_r: f32) -> i32 {
    g2_speleothem_height(check_r as f64, s.radius as f64, s.scale as f64, s.blunt as f64) as i32
}

unsafe fn g2_circle_embedded(center: Pos, xz_radius: i32) -> bool {
    let cstate = state_at(center.x, center.y, center.z);
    if is_air(cstate) || g2_is_water_block(cstate) || g2_is_lava(cstate) {
        return false;
    }
    let inc = 6.0f32 / xz_radius as f32;
    let mut angle = 0.0f32;
    let tau = core::f64::consts::PI * 2.0;
    while (angle as f64) < tau {
        let dx = ((angle as f64).cos() * xz_radius as f64) as f32 as i32;
        let dz = ((angle as f64).sin() * xz_radius as f64) as f32 as i32;
        let st = state_at(center.x + dx, center.y, center.z + dz);
        if is_air(st) || g2_is_water_block(st) || g2_is_lava(st) {
            return false;
        }
        angle += inc;
    }
    true
}

unsafe fn g2_move_back(s: &mut G2LargeSpeleo, wind: &G2Wind) -> bool {
    while s.radius > 1 {
        let mut nx = s.root_x;
        let mut ny = s.root_y;
        let nz = s.root_z;
        let max_tries = 10.min(g2_large_speleo_height_at(s, 0.0));
        let mut t = 0;
        while t < max_tries {
            if g2_is_lava(state_at(nx, ny, nz)) {
                return false;
            }
            let wpos = g2_wind_offset(wind, nx, ny, nz);
            if g2_circle_embedded(wpos, s.radius) {
                s.root_x = nx;
                s.root_y = ny;
                s.root_z = nz;
                return true;
            }
            ny += if s.pointing_up { -1 } else { 1 };
            t += 1;
        }
        s.radius /= 2;
    }
    false
}

unsafe fn g2_large_place_blocks(s: &G2LargeSpeleo, wind: &G2Wind, base_state: i32) {
    let mut dx = -s.radius;
    while dx <= s.radius {
        let mut dz = -s.radius;
        while dz <= s.radius {
            let cur_r = ((dx * dx + dz * dz) as f32).sqrt();
            if cur_r <= s.radius as f32 {
                let mut h = g2_large_speleo_height_at(s, cur_r);
                if h > 0 {
                    if rng_float() < 0.2 {
                        let mul = ((rng_float() as f32) as f64 * (0.2f32 as f64) + (0.8f32 as f64)) as f32;
                        h = ((h as f32) * mul) as i32;
                    }
                    let mut x = s.root_x + dx;
                    let mut y = s.root_y;
                    let z = s.root_z + dz;
                    let mut out_of_stone = false;
                    let max_y = if s.pointing_up {
                        height_at(x, z, 1) // WORLD_SURFACE_WG
                    } else {
                        i32::MAX
                    };
                    let mut i = 0;
                    while i < h && y < max_y {
                        let wp = g2_wind_offset(wind, x, y, z);
                        let st = state_at(wp.x, wp.y, wp.z);
                        if is_air(st) || g2_is_water_block(st) || g2_is_lava(st) {
                            out_of_stone = true;
                            set_state(wp.x, wp.y, wp.z, base_state);
                        } else if out_of_stone && state_in_tag_named(st, "minecraft:base_stone_overworld") {
                            break;
                        }
                        y += if s.pointing_up { 1 } else { -1 };
                        i += 1;
                    }
                }
            }
            dz += 1;
        }
        dx += 1;
    }
}

unsafe fn g2_large_dripstone(cfg: i32, origin: &Pos) -> bool {
    G2_G_HAS = false;
    G2_G_VAL = 0.0;
    let base_name = "dripstone_block";
    let replaceable = jfield(cfg, "replaceable_blocks");
    let search_range = g2_int_field(cfg, "floor_to_ceiling_search_range", 30);
    let max_ratio = g2_num_field(cfg, "max_column_radius_to_cave_height_ratio", 0.0);
    let min_radius_wind = g2_int_field(cfg, "min_radius_for_wind", 0);
    let min_blunt_wind = g2_num_field(cfg, "min_bluntness_for_wind", 0.0);
    let col_prov = jfield(cfg, "column_radius");
    let col_min = g2_num_field(col_prov, "min_inclusive", 0.0);
    let col_max = g2_num_field(col_prov, "max_inclusive", 0.0);
    let base_state = state_named("minecraft:dripstone_block");
    let empty_or_water_or_lava = |st: i32| -> bool {
        is_air(st) || g2_is_water_block(st) || g2_is_lava(st)
    };
    let ostate = state_at(origin.x, origin.y, origin.z);
    if !g2_empty_or_water(ostate) {
        return false;
    }
    let scanned = g2_scan_column(origin.x, origin.y, origin.z, search_range, 1, base_name, replaceable);
    let scanned = match scanned {
        Some(c) => c,
        None => return false,
    };
    if scanned.floor == i32::MIN || scanned.ceiling == i32::MIN {
        return false;
    }
    let column_height = scanned.ceiling - scanned.floor - 1;
    if column_height < 4 {
        return false;
    }
    let max_by_height = ((column_height as f32) * max_ratio) as i32;
    let max_r = col_min.max(col_max.min(max_by_height as f32));
    let radius = col_min as i32 + rng_int_bound((max_r - col_min + 1.0) as i32);
    let blunt1 = g2_sample_float(jfield(cfg, "stalactite_bluntness"));
    let scale1 = g2_sample_float(jfield(cfg, "height_scale"));
    let mut stalactite = G2LargeSpeleo {
        root_x: origin.x, root_y: scanned.ceiling - 1, root_z: origin.z,
        pointing_up: false, radius, blunt: blunt1, scale: scale1,
    };
    let blunt2 = g2_sample_float(jfield(cfg, "stalagmite_bluntness"));
    let scale2 = g2_sample_float(jfield(cfg, "height_scale"));
    let mut stalagmite = G2LargeSpeleo {
        root_x: origin.x, root_y: scanned.floor + 1, root_z: origin.z,
        pointing_up: true, radius, blunt: blunt2, scale: scale2,
    };
    let suitable = |s: &G2LargeSpeleo| -> bool {
        s.radius >= min_radius_wind && s.blunt >= min_blunt_wind
    };
    let mut wind = G2Wind { active: false, wind_x: 0.0, wind_z: 0.0, origin_y: 0, max_offset: 0 };
    if suitable(&stalactite) && suitable(&stalagmite) {
        let speed = g2_sample_float(jfield(cfg, "wind_speed"));
        let direction = (rng_float() as f32) * (core::f32::consts::PI);
        wind = G2Wind {
            active: true,
            wind_x: ((direction as f64).cos() * speed as f64) as f32,
            wind_z: ((direction as f64).sin() * speed as f64) as f32,
            origin_y: origin.y,
            max_offset: 16 - stalactite.radius,
        };
    }
    let stal_valid = g2_move_back(&mut stalactite, &wind);
    let stag_valid = g2_move_back(&mut stalagmite, &wind);
    if stal_valid {
        g2_large_place_blocks(&stalactite, &wind, base_state);
    }
    if stag_valid {
        g2_large_place_blocks(&stalagmite, &wind, base_state);
    }
    true
}

pub(crate) unsafe fn try_eval(ty: &str, cfg: i32, origin: &Pos) -> Option<bool> {
    match ty {
        "overlay" => Some(g2_overlay(cfg, origin)),
        "single_block_pillar" => Some(g2_single_block_pillar(cfg, origin)),
        "projected_random_patchy_square" => Some(g2_projected_patchy(cfg, origin)),
        "root_system" => Some(g2_root_system(cfg, origin)),
        "sculk_patch" => Some(g2_sculk_patch(cfg, origin)),
        "random_neighbor_spread" => Some(g2_random_neighbor_spread(cfg, origin)),
        "stepped_column_cluster" => Some(g2_stepped_column_cluster(cfg, origin)),
        "speleothem" => Some(g2_speleothem(cfg, origin)),
        "speleothem_cluster" => Some(g2_speleothem_cluster(cfg, origin)),
        "large_dripstone" => Some(g2_large_dripstone(cfg, origin)),
        _ => None,
    }
}
