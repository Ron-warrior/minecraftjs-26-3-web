use crate::features::*;
use crate::features_gap::*;

unsafe fn small_int_str(v: i32, buf: &mut [u8; 12]) -> &str {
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

// ---------------------------------------------------------------------------
// huge_fungus (vanilla HugeFungusFeature)
// ---------------------------------------------------------------------------
unsafe fn huge_is_replaceable(cfg: i32, x: i32, y: i32, z: i32, check_plants: bool) -> bool {
    let st = state_at(x, y, z);
    if !is_solid(st) {
        return true;
    }
    if check_plants {
        let pred = jfield(cfg, "replaceable_blocks");
        if pred >= 0 && j_eval_predicate(pred, x, y, z) {
            return true;
        }
    }
    false
}

unsafe fn huge_weeping_vines_column(
    x: i32,
    y0: i32,
    z: i32,
    total_height: i32,
    min_age: i32,
    max_age: i32,
) {
    let plant = state_named("weeping_vines_plant");
    let head_base = state_named("weeping_vines");
    let mut y = y0;
    let mut height = 0;
    while height <= total_height {
        if is_air(state_at(x, y, z)) {
            if height == total_height || !is_air(state_at(x, y - 1, z)) {
                let age = min_age + rng_int_bound(max_age - min_age + 1);
                let mut buf = [0u8; 12];
                let age_s = small_int_str(age, &mut buf);
                let st = if head_base >= 0 {
                    state_named_prop(head_base, "age", age_s)
                } else {
                    -1
                };
                set_state(x, y, z, st);
                break;
            }
            set_state(x, y, z, plant);
        }
        y -= 1;
        height += 1;
    }
}

unsafe fn huge_try_weeping_vines(x: i32, y: i32, z: i32) {
    let py = y - 1;
    if !is_air(state_at(x, py, z)) {
        return;
    }
    let mut goal = 1 + rng_int_bound(5);
    if rng_int_bound(7) == 0 {
        goal *= 2;
    }
    huge_weeping_vines_column(x, py, z, goal, 23, 25);
}

unsafe fn huge_place_hat_block(
    x: i32,
    y: i32,
    z: i32,
    hat: i32,
    decor: i32,
    decor_prob: f32,
    hat_prob: f32,
    vines_prob: f32,
) {
    if (rng_float() as f32) < decor_prob {
        set_state(x, y, z, decor);
    } else if (rng_float() as f32) < hat_prob {
        set_state(x, y, z, hat);
        if (rng_float() as f32) < vines_prob {
            huge_try_weeping_vines(x, y, z);
        }
    }
}

unsafe fn huge_place_hat_drop_block(
    x: i32,
    y: i32,
    z: i32,
    hat: i32,
    place_vines: bool,
) {
    let below = state_at(x, y - 1, z);
    if str_bytes(state_name(below)) == str_bytes(state_name(hat)) {
        set_state(x, y, z, hat);
    } else if rng_float() < 0.15 {
        set_state(x, y, z, hat);
        if place_vines && rng_int_bound(11) == 0 {
            huge_try_weeping_vines(x, y, z);
        }
    }
}

unsafe fn eval_huge_fungus(cfg: i32, origin: &Pos) -> bool {
    let valid = j_eval_provider(jfield(cfg, "valid_base_block"), origin.x, origin.y, origin.z);
    let stem = j_eval_provider(jfield(cfg, "stem_state"), origin.x, origin.y, origin.z);
    let hat = j_eval_provider(jfield(cfg, "hat_state"), origin.x, origin.y, origin.z);
    let decor = j_eval_provider(jfield(cfg, "decor_state"), origin.x, origin.y, origin.z);
    if valid < 0 || stem < 0 || hat < 0 || decor < 0 {
        return false;
    }
    let below = state_at(origin.x, origin.y - 1, origin.z);
    if str_bytes(state_name(below)) != str_bytes(state_name(valid)) {
        return false;
    }
    let mut total_height = 4 + rng_int_bound(10);
    if rng_int_bound(12) == 0 {
        total_height *= 2;
    }
    let planted = jbool(jfield(cfg, "planted"));
    if !planted && origin.y + total_height + 1 >= world_height() {
        return false;
    }
    let is_huge = !planted && (rng_float() as f32) < 0.06f32;

    let air = state_named("air");
    set_state(origin.x, origin.y, origin.z, air);

    // placeStem
    let stem_radius = if is_huge { 1 } else { 0 };
    let mut dx: i32 = -stem_radius;
    while dx <= stem_radius {
        let mut dz: i32 = -stem_radius;
        while dz <= stem_radius {
            let corner_of_huge_stem =
                is_huge && dx.abs() == stem_radius && dz.abs() == stem_radius;
            let mut dy = 0;
            while dy < total_height {
                let x = origin.x + dx;
                let y = origin.y + dy;
                let z = origin.z + dz;
                if huge_is_replaceable(cfg, x, y, z, true) {
                    if planted {
                        set_state(x, y, z, stem);
                    } else if corner_of_huge_stem {
                        if (rng_float() as f32) < 0.1f32 {
                            set_state(x, y, z, stem);
                        }
                    } else {
                        set_state(x, y, z, stem);
                    }
                }
                dy += 1;
            }
            dz += 1;
        }
        dx += 1;
    }

    // placeHat
    let place_vines = str_bytes(state_name(hat)) == b"nether_wart_block";
    let hat_height = core::cmp::min(
        rng_int_bound(1 + total_height / 3) + 5,
        total_height,
    );
    let hat_start_y = total_height - hat_height;
    let mut dy = hat_start_y;
    while dy <= total_height {
        let threshold = total_height - rng_int_bound(3);
        let mut radius = if dy < threshold { 2 } else { 1 };
        if hat_height > 8 && dy < hat_start_y + 4 {
            radius = 3;
        }
        if is_huge {
            radius += 1;
        }
        let mut dx = -radius;
        while dx <= radius {
            let mut dz = -radius;
            while dz <= radius {
                let is_edge_x = dx == -radius || dx == radius;
                let is_edge_z = dz == -radius || dz == radius;
                let inside = !is_edge_x && !is_edge_z && dy != total_height;
                let corner = is_edge_x && is_edge_z;
                let is_hat_bottom = dy < hat_start_y + 3;
                let x = origin.x + dx;
                let y = origin.y + dy;
                let z = origin.z + dz;
                if huge_is_replaceable(cfg, x, y, z, false) {
                    if is_hat_bottom {
                        if !inside {
                            huge_place_hat_drop_block(x, y, z, hat, place_vines);
                        }
                    } else if inside {
                        huge_place_hat_block(
                            x, y, z, hat, decor, 0.1f32, 0.2f32,
                            if place_vines { 0.1f32 } else { 0.0f32 },
                        );
                    } else if corner {
                        huge_place_hat_block(
                            x, y, z, hat, decor, 0.01f32, 0.7f32,
                            if place_vines { 0.083f32 } else { 0.0f32 },
                        );
                    } else {
                        huge_place_hat_block(
                            x, y, z, hat, decor, 5.0e-4f32, 0.98f32,
                            if place_vines { 0.07f32 } else { 0.0f32 },
                        );
                    }
                }
                dz += 1;
            }
            dx += 1;
        }
        dy += 1;
    }
    true
}

// ---------------------------------------------------------------------------
// delta_feature (vanilla DeltaFeature)
// ---------------------------------------------------------------------------
unsafe fn delta_is_clear(x: i32, y: i32, z: i32, contents_block: &[u8]) -> bool {
    let st = state_at(x, y, z);
    let name = state_name(st);
    if str_bytes(name) == contents_block {
        return false;
    }
    let names: [&str; 7] = [
        "bedrock", "nether_bricks", "nether_brick_fence", "nether_brick_stairs",
        "nether_wart", "chest", "spawner",
    ];
    let nb = str_bytes(name);
    let mut i = 0;
    while i < names.len() {
        if nb == names[i].as_bytes() {
            return false;
        }
        i += 1;
    }
    if !is_air(state_at(x, y + 1, z)) {
        return false;
    }
    if is_air(state_at(x, y - 1, z)) {
        return false;
    }
    if is_air(state_at(x + 1, y, z)) || is_air(state_at(x - 1, y, z))
        || is_air(state_at(x, y, z + 1)) || is_air(state_at(x, y, z - 1))
    {
        return false;
    }
    true
}

unsafe fn delta_process(
    x: i32,
    y: i32,
    z: i32,
    rim_x: i32,
    rim_z: i32,
    has_rim: bool,
    rim_state: i32,
    contents_state: i32,
    contents_bname: &[u8],
) -> bool {
    let mut placed = false;
    if !delta_is_clear(x, y, z, contents_bname) {
        return false;
    }
    if has_rim {
        placed = true;
        set_state(x, y, z, rim_state);
    }
    let ox = x + rim_x;
    let oz = z + rim_z;
    if delta_is_clear(ox, y, oz, contents_bname) {
        placed = true;
        set_state(ox, y, oz, contents_state);
    }
    placed
}

unsafe fn eval_delta(cfg: i32, origin: &Pos) -> bool {
    let contents = j_eval_provider(jfield(cfg, "contents"), origin.x, origin.y, origin.z);
    let rim = j_eval_provider(jfield(cfg, "rim"), origin.x, origin.y, origin.z);
    if contents < 0 || rim < 0 {
        return false;
    }
    let contents_name_idx = state_name(contents);
    let contents_bname = str_bytes(contents_name_idx);
    let spawn_rim = rng_double() < 0.9;
    let rim_x = if spawn_rim { j_eval_int(jfield(cfg, "rim_size")) } else { 0 };
    let rim_z = if spawn_rim { j_eval_int(jfield(cfg, "rim_size")) } else { 0 };
    let has_rim = spawn_rim && rim_x != 0 && rim_z != 0;
    let radius_x = j_eval_int(jfield(cfg, "size"));
    let radius_z = j_eval_int(jfield(cfg, "size"));
    let radius_limit = core::cmp::max(radius_x, radius_z);
    let mut any = false;

    let mut depth = 0;
    while depth <= radius_limit {
        let max_x = core::cmp::min(radius_x, depth);
        let mut dx = -max_x;
        while dx <= max_x {
            let zz = depth - dx.abs();
            if zz <= radius_z {
                if delta_process(
                    origin.x + dx, origin.y, origin.z + zz,
                    rim_x, rim_z, has_rim, rim, contents, contents_bname,
                ) {
                    any = true;
                }
                if zz != 0 && delta_process(
                    origin.x + dx, origin.y, origin.z - zz,
                    rim_x, rim_z, has_rim, rim, contents, contents_bname,
                ) {
                    any = true;
                }
            }
            dx += 1;
        }
        depth += 1;
    }
    any
}

// ---------------------------------------------------------------------------
// scattered_ore (vanilla ScatteredOreFeature)
// ---------------------------------------------------------------------------
unsafe fn scattered_offset_in_axis(max_dist: i32) -> i32 {
    let a = rng_float() as f32;
    let b = rng_float() as f32;
    let v = (a - b) * (max_dist as f32);
    (v + 0.5f32).floor() as i32
}

unsafe fn scattered_can_place(rule: i32, discard: f32, x: i32, y: i32, z: i32) -> bool {
    let st = state_at(x, y, z);
    if !j_eval_rule(rule, st, x, y, z) {
        return false;
    }
    if discard <= 0.0f32 {
        return true;
    }
    if discard < 1.0f32 && (rng_float() as f32) >= discard {
        return true;
    }
    if is_air(state_at(x, y - 1, z)) || is_air(state_at(x, y + 1, z))
        || is_air(state_at(x, y, z - 1)) || is_air(state_at(x, y, z + 1))
        || is_air(state_at(x - 1, y, z)) || is_air(state_at(x + 1, y, z))
    {
        return false;
    }
    true
}

unsafe fn eval_scattered_ore(cfg: i32, origin: &Pos) -> bool {
    let size = jint(jfield(cfg, "size"));
    let discard = jnum(jfield(cfg, "discard_chance_on_air_exposure")) as f32;
    let targets = jfield(cfg, "targets");
    let nt = jlen(targets);
    let number_of_tries = rng_int_bound(size + 1);
    let mut i = 0;
    while i < number_of_tries {
        let max_dist = if i < 7 { i } else { 7 };
        let dx = scattered_offset_in_axis(max_dist);
        let dy = scattered_offset_in_axis(max_dist);
        let dz = scattered_offset_in_axis(max_dist);
        let tx = origin.x + dx;
        let ty = origin.y + dy;
        let tz = origin.z + dz;
        let mut t = 0;
        while t < nt {
            let target = jat(targets, t);
            let rule = jfield(target, "target");
            if scattered_can_place(rule, discard, tx, ty, tz) {
                let st = j_eval_provider(jfield(target, "state"), tx, ty, tz);
                if st >= 0 {
                    set_state(tx, ty, tz, st);
                }
                break;
            }
            t += 1;
        }
        i += 1;
    }
    true
}

// ---------------------------------------------------------------------------
// fossil: requires NBT structure templates not present in the repo data.
// ---------------------------------------------------------------------------
pub(crate) unsafe fn try_eval(ty: &str, cfg: i32, origin: &Pos) -> Option<bool> {
    match ty {
        "huge_fungus" => Some(eval_huge_fungus(cfg, origin)),
        "delta_feature" => Some(eval_delta(cfg, origin)),
        "scattered_ore" => Some(eval_scattered_ore(cfg, origin)),
        "fossil" => Some(false),
        _ => None,
    }
}
