use crate::features::*;
use crate::features_gap::*;

#[inline(always)]
fn dir_off(d: i32) -> (i32, i32, i32) {
    match d {
        0 => (0, 0, -1),  // north
        1 => (1, 0, 0),   // east
        2 => (0, 0, 1),   // south
        3 => (-1, 0, 0),  // west
        4 => (0, 1, 0),   // up
        _ => (0, -1, 0),  // down
    }
}

#[inline(always)]
unsafe fn off(p: &Pos, d: i32) -> Pos {
    let (dx, dy, dz) = dir_off(d);
    Pos { x: p.x + dx, y: p.y + dy, z: p.z + dz }
}

#[inline(always)]
unsafe fn name_is(state: i32, s: &str) -> bool {
    str_bytes(state_name(state)) == s.as_bytes()
}

// ---- coral_tree / coral_claw (26.3 placed-feature form) ------------------

unsafe fn coral_tree(cfg: i32, origin: &Pos) -> bool {
    let feature = jfield(cfg, "feature");
    let mut cur = Pos { x: origin.x, y: origin.y, z: origin.z };
    let trunk_height = rng_int_bound(3) + 1;
    let mut i = 0;
    while i < trunk_height {
        if !j_place_ref(feature, &cur) {
            return true;
        }
        cur.y += 1;
        i += 1;
    }
    let top = cur;
    let n_branches = rng_int_bound(3) + 2;
    let mut dirs = [0i32, 1, 2, 3];
    let mut k = 3i32;
    while k >= 1 {
        let j = rng_int_bound(k + 1) as usize;
        dirs.swap(k as usize, j);
        k -= 1;
    }
    let mut b = 0;
    while b < n_branches {
        let d = dirs[b as usize];
        let (ddx, _, ddz) = dir_off(d);
        let mut bp = Pos { x: top.x + ddx, y: top.y, z: top.z + ddz };
        let branch_height = rng_int_bound(5) + 2;
        let mut segment_length = 0;
        let mut j = 0;
        while j < branch_height {
            if !j_place_ref(feature, &bp) {
                break;
            }
            segment_length += 1;
            bp.y += 1;
            if j == 0 || (segment_length >= 2 && rng_float() < 0.25) {
                bp.x += ddx;
                bp.z += ddz;
                segment_length = 0;
            }
            j += 1;
        }
        b += 1;
    }
    true
}

unsafe fn coral_claw(cfg: i32, origin: &Pos) -> bool {
    let feature = jfield(cfg, "feature");
    let pos = Pos { x: origin.x, y: origin.y, z: origin.z };
    if !j_place_ref(feature, &pos) {
        return false;
    }
    let claw = rng_int_bound(4);
    let n_branches = rng_int_bound(2) + 2;
    let mut possible = [claw, (claw + 1) % 4, (claw + 3) % 4];
    let mut i = 2i32;
    while i >= 1 {
        let j = rng_int_bound(i + 1) as usize;
        possible.swap(i as usize, j);
        i -= 1;
    }
    let mut b = 0;
    while b < n_branches {
        let branch_dir = possible[b as usize];
        let mut mp = Pos { x: pos.x, y: pos.y, z: pos.z };
        let sideway_length = rng_int_bound(2) + 1;
        mp = off(&mp, branch_dir);
        let seg_dir;
        let inway_length;
        if branch_dir == claw {
            seg_dir = claw;
            inway_length = rng_int_bound(3) + 2;
        } else {
            mp.y += 1;
            seg_dir = if rng_bool() { branch_dir } else { 4 };
            inway_length = rng_int_bound(3) + 3;
        }
        let mut s = 0;
        while s < sideway_length {
            if !j_place_ref(feature, &mp) {
                break;
            }
            mp = off(&mp, seg_dir);
            s += 1;
        }
        let opp = if seg_dir == 4 { 5 } else if seg_dir == 5 { 4 } else { (seg_dir + 2) % 4 };
        mp = off(&mp, opp);
        mp.y += 1;
        let mut t = 0;
        while t < inway_length {
            mp = off(&mp, claw);
            if !j_place_ref(feature, &mp) {
                break;
            }
            if rng_float() < 0.25 {
                mp.y += 1;
            }
            t += 1;
        }
        b += 1;
    }
    true
}

// ---- chorus_plant -------------------------------------------------------

#[inline(always)]
unsafe fn chorus_plantish(state: i32) -> bool {
    name_is(state, "chorus_plant") || name_is(state, "chorus_flower")
}

unsafe fn set_chorus_plant(p: &Pos) {
    let down_st = state_at(p.x, p.y - 1, p.z);
    let down = chorus_plantish(down_st)
        || state_in_tag_named(down_st, "minecraft:supports_chorus_plant")
        || name_is(down_st, "end_stone");
    let up = chorus_plantish(state_at(p.x, p.y + 1, p.z));
    let north = chorus_plantish(state_at(p.x, p.y, p.z - 1));
    let east = chorus_plantish(state_at(p.x + 1, p.y, p.z));
    let south = chorus_plantish(state_at(p.x, p.y, p.z + 1));
    let west = chorus_plantish(state_at(p.x - 1, p.y, p.z));
    let mut st = state_named("chorus_plant");
    st = state_named_prop(st, "down", if down { "true" } else { "false" });
    st = state_named_prop(st, "up", if up { "true" } else { "false" });
    st = state_named_prop(st, "north", if north { "true" } else { "false" });
    st = state_named_prop(st, "east", if east { "true" } else { "false" });
    st = state_named_prop(st, "south", if south { "true" } else { "false" });
    st = state_named_prop(st, "west", if west { "true" } else { "false" });
    set_state(p.x, p.y, p.z, st);
}

unsafe fn chorus_neighbors_empty(p: &Pos, ignore: i32) -> bool {
    let mut d = 0i32;
    while d < 4 {
        if d != ignore {
            let n = off(p, d);
            if !is_air(state_at(n.x, n.y, n.z)) {
                return false;
            }
        }
        d += 1;
    }
    true
}

unsafe fn place_dead_flower(p: &Pos) {
    let st = state_named_prop(state_named("chorus_flower"), "age", "5");
    set_state(p.x, p.y, p.z, st);
}

unsafe fn grow_chorus(current: &Pos, start: &Pos, depth: i32) {
    let mut height = rng_int_bound(4) + 1;
    if depth == 0 {
        height += 1;
    }
    let mut i = 0;
    while i < height {
        let target = Pos { x: current.x, y: current.y + i + 1, z: current.z };
        if !chorus_neighbors_empty(&target, -1) {
            return;
        }
        set_chorus_plant(&target);
        let below = Pos { x: target.x, y: target.y - 1, z: target.z };
        set_chorus_plant(&below);
        i += 1;
    }
    let top = Pos { x: current.x, y: current.y + height, z: current.z };
    let mut placed_stem = false;
    if depth < 4 {
        let mut stems = rng_int_bound(4);
        if depth == 0 {
            stems += 1;
        }
        let mut s = 0;
        while s < stems {
            let d = rng_int_bound(4);
            let target = off(&top, d);
            let below = Pos { x: target.x, y: target.y - 1, z: target.z };
            let dx = (target.x - start.x).abs();
            let dz = (target.z - start.z).abs();
            if dx < 8 && dz < 8
                && is_air(state_at(target.x, target.y, target.z))
                && is_air(state_at(below.x, below.y, below.z))
                && chorus_neighbors_empty(&target, (d + 2) % 4)
            {
                placed_stem = true;
                set_chorus_plant(&target);
                set_chorus_plant(&top);
                grow_chorus(&target, start, depth + 1);
            }
            s += 1;
        }
    }
    if !placed_stem {
        place_dead_flower(&top);
    }
}

unsafe fn chorus_plant_feature(origin: &Pos) -> bool {
    let p = Pos { x: origin.x, y: origin.y, z: origin.z };
    if !is_air(state_at(p.x, p.y, p.z)) {
        return false;
    }
    let below = state_at(p.x, p.y - 1, p.z);
    let supported = state_in_tag_named(below, "minecraft:supports_chorus_plant")
        || name_is(below, "end_stone");
    if !supported {
        return false;
    }
    set_chorus_plant(&p);
    grow_chorus(&p, &p, 0);
    true
}

// ---- end_gateway --------------------------------------------------------

unsafe fn end_gateway(origin: &Pos) -> bool {
    let air = state_named("air");
    let bedrock = state_named("bedrock");
    let gateway = state_named("end_gateway");
    let mut dx: i32 = -1;
    while dx <= 1 {
        let mut dy: i32 = -2;
        while dy <= 2 {
            let mut dz: i32 = -1;
            while dz <= 1 {
                let same_x = dx == 0;
                let same_y = dy == 0;
                let same_z = dz == 0;
                let end = dy.abs() == 2;
                let st = if same_x && same_y && same_z {
                    gateway
                } else if same_y {
                    air
                } else if (end && same_x && same_z) || ((same_x || same_z) && !end) {
                    bedrock
                } else {
                    air
                };
                set_state(origin.x + dx, origin.y + dy, origin.z + dz, st);
                dz += 1;
            }
            dy += 1;
        }
        dx += 1;
    }
    true
}

// ---- end_island ---------------------------------------------------------

unsafe fn end_island(origin: &Pos) -> bool {
    let end_stone = state_named("end_stone");
    let mut size = (rng_int_bound(3) as f32) + 4.0f32;
    let mut dy = 0i32;
    while size > 0.5f32 {
        let start = (-size).floor() as i32;
        let end = size.ceil() as i32;
        let radius_sq = (size + 1.0f32) * (size + 1.0f32);
        let mut dx = start;
        while dx <= end {
            let mut dz = start;
            while dz <= end {
                if ((dx * dx + dz * dz) as f32) <= radius_sq {
                    set_state(origin.x + dx, origin.y + dy, origin.z + dz, end_stone);
                }
                dz += 1;
            }
            dx += 1;
        }
        size -= (rng_int_bound(2) as f32) + 0.5f32;
        dy -= 1;
    }
    true
}

// ---- end_platform -------------------------------------------------------

unsafe fn end_platform(origin: &Pos) -> bool {
    let obsidian = state_named("obsidian");
    let air = state_named("air");
    let mut dx = -2;
    while dx <= 2 {
        let mut dz = -2;
        while dz <= 2 {
            let mut dy = -1;
            while dy < 3 {
                set_state(origin.x + dx, origin.y + dy, origin.z + dz, if dy == -1 { obsidian } else { air });
                dy += 1;
            }
            dz += 1;
        }
        dx += 1;
    }
    true
}

// ---- end_spike ----------------------------------------------------------

unsafe fn jint_or(node: i32, key: &str, def: i32) -> i32 {
    let v = jfield(node, key);
    if jkind(v) == 173 { jint(v) } else { def }
}

unsafe fn place_spike(cx: i32, cz: i32, radius: i32, height: i32, guarded: bool) {
    let obsidian = state_named("obsidian");
    let air = state_named("air");
    let bedrock = state_named("bedrock");
    let fire = state_named("fire");
    let min_y = world_min_y();
    let mut y = min_y;
    while y <= height + 10 {
        let mut x = cx - radius;
        while x <= cx + radius {
            let mut z = cz - radius;
            while z <= cz + radius {
                let ddx = x - cx;
                let ddz = z - cz;
                let d2 = ddx * ddx + ddz * ddz;
                if d2 <= radius * radius + 1 && y < height {
                    set_state(x, y, z, obsidian);
                } else if y > 65 {
                    set_state(x, y, z, air);
                }
                z += 1;
            }
            x += 1;
        }
        y += 1;
    }
    set_state(cx, height, cz, bedrock);
    set_state(cx, height + 1, cz, fire);
    if guarded {
        let mut dy = 0;
        while dy <= 3 {
            let mut dx: i32 = -2;
            while dx <= 2 {
                let mut dz: i32 = -2;
                while dz <= 2 {
                    let x_wall = dx.abs() == 2;
                    let z_wall = dz.abs() == 2;
                    let on_top = dy == 3;
                    if x_wall || z_wall || on_top {
                        let x_edge = x_wall || on_top;
                        let z_edge = z_wall || on_top;
                        let north = x_edge && dz != -2;
                        let south = x_edge && dz != 2;
                        let west = z_edge && dx != -2;
                        let east = z_edge && dx != 2;
                        let mut st = state_named("iron_bars");
                        st = state_named_prop(st, "north", if north { "true" } else { "false" });
                        st = state_named_prop(st, "south", if south { "true" } else { "false" });
                        st = state_named_prop(st, "west", if west { "true" } else { "false" });
                        st = state_named_prop(st, "east", if east { "true" } else { "false" });
                        st = state_named_prop(st, "waterlogged", "false");
                        set_state(cx + dx, height + dy, cz + dz, st);
                    }
                    dz += 1;
                }
                dx += 1;
            }
            dy += 1;
        }
    }
}

unsafe fn end_spike(cfg: i32, origin: &Pos) -> bool {
    let spikes = jfield(cfg, "spikes");
    let n = jlen(spikes);
    if n <= 0 {
        // Vanilla derives the 10 pillars from the world seed when the config
        // list is empty; the world seed is not exposed to the feature modules,
        // so the empty-list form is a deterministic no-op here.
        return true;
    }
    let ochunk_x = origin.x >> 4;
    let ochunk_z = origin.z >> 4;
    let mut i = 0;
    while i < n {
        let s = jat(spikes, i);
        let cx = {
            let v = jfield(s, "center_x");
            if jkind(v) == 173 { jint(v) } else { jint_or(s, "centerX", 0) }
        };
        let cz = {
            let v = jfield(s, "center_z");
            if jkind(v) == 173 { jint(v) } else { jint_or(s, "centerZ", 0) }
        };
        if (cx >> 4) == ochunk_x && (cz >> 4) == ochunk_z {
            let radius = jint_or(s, "radius", 0);
            let height = jint_or(s, "height", 0);
            let guarded = jbool(jfield(s, "guarded"));
            place_spike(cx, cz, radius, height, guarded);
        }
        i += 1;
    }
    true
}

// ---- void_start_platform ------------------------------------------------

unsafe fn void_start_platform(origin: &Pos) -> bool {
    let chunk_x = origin.x >> 4;
    let chunk_z = origin.z >> 4;
    if chunk_x.abs().max(chunk_z.abs()) > 1 {
        return true;
    }
    let platform_y = origin.y + 3;
    let min_x = chunk_x * 16;
    let min_z = chunk_z * 16;
    let stone = state_named("stone");
    let cobble = state_named("cobblestone");
    let mut z = min_z;
    while z <= min_z + 15 {
        let mut x = min_x;
        while x <= min_x + 15 {
            if (8 - x).abs().max((8 - z).abs()) <= 16 {
                set_state(x, platform_y, z, if x == 8 && z == 8 { cobble } else { stone });
            }
            x += 1;
        }
        z += 1;
    }
    true
}

pub(crate) unsafe fn try_eval(ty: &str, cfg: i32, origin: &Pos) -> Option<bool> {
    match ty {
        "coral_tree" => Some(coral_tree(cfg, origin)),
        "coral_claw" => Some(coral_claw(cfg, origin)),
        "chorus_plant" => Some(chorus_plant_feature(origin)),
        "end_gateway" => Some(end_gateway(origin)),
        "end_island" => Some(end_island(origin)),
        "end_platform" => Some(end_platform(origin)),
        "end_spike" => Some(end_spike(cfg, origin)),
        "void_start_platform" => Some(void_start_platform(origin)),
        "template" => Some(false),
        _ => None,
    }
}
