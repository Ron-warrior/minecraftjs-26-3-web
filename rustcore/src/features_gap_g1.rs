// Gap feature group 1: bamboo, block piles, blue ice, iceberg, forest rock,
// netherrack replace blobs, freeze top layer, ice spike.
//
// Mirrors the vanilla feature classes (26.1/26.3) call-for-call so the RNG
// stream and block writes match the Java server.

use crate::features::*;
use crate::features_gap::*;

const SUPPORTS_BAMBOO: &[&str] = &[
    "bamboo", "bamboo_sapling", "coarse_dirt", "dirt", "grass_block", "gravel",
    "moss_block", "mud", "muddy_mangrove_roots", "mycelium", "pale_moss_block",
    "podzol", "red_sand", "rooted_dirt", "sand", "suspicious_gravel", "suspicious_sand",
];
const BENEATH_BAMBOO_PODZOL: &[&str] = &[
    "coarse_dirt", "dirt", "grass_block", "moss_block", "mud",
    "muddy_mangrove_roots", "mycelium", "pale_moss_block", "podzol", "rooted_dirt",
];
const CANNOT_SUPPORT_SNOW: &[&str] = &["barrier", "ice", "packed_ice"];
const SUPPORT_OVERRIDE_SNOW: &[&str] = &["honey_block", "mud", "soul_sand"];

#[inline(always)]
unsafe fn name_is(state: i32, name: &str) -> bool {
    str_bytes(state_name(state)) == name.as_bytes()
}

unsafe fn block_name_in(state: i32, list: &[&str]) -> bool {
    let b = str_bytes(state_name(state));
    let mut i = 0;
    while i < list.len() {
        if b == list[i].as_bytes() {
            return true;
        }
        i += 1;
    }
    false
}

#[inline(always)]
fn ceil_f32(v: f32) -> i32 {
    let t = v as i32;
    if v > t as f32 { t + 1 } else { t }
}

#[inline(always)]
fn trunc_div(a: i32, b: i32) -> i32 {
    a / b
}

// ---------------------------------------------------------------------------
// BambooFeature
// ---------------------------------------------------------------------------
unsafe fn bamboo(cfg: i32, origin: &Pos) -> bool {
    let ox = origin.x;
    let oy = origin.y;
    let oz = origin.z;
    if !is_air(state_at(ox, oy, oz)) {
        return false;
    }
    let below = state_at(ox, oy - 1, oz);
    if block_name_in(below, SUPPORTS_BAMBOO) {
        let height = rng_int_bound(12) + 5;
        let prob = jnum(jfield(cfg, "probability")) as f32;
        if (rng_float() as f32) < prob {
            let r = rng_int_bound(4) + 1;
            let mut xx = ox - r;
            while xx <= ox + r {
                let mut zz = oz - r;
                while zz <= oz + r {
                    let xd = xx - ox;
                    let zd = zz - oz;
                    if xd * xd + zd * zd <= r * r {
                        let top = height_at(xx, zz, 3) - 1;
                        if in_world(xx, zz) {
                            let st = state_at(xx, top, zz);
                            if block_name_in(st, BENEATH_BAMBOO_PODZOL) {
                                let podzol = state_named("minecraft:podzol");
                                if podzol >= 0 {
                                    set_state(xx, top, zz, podzol);
                                }
                            }
                        }
                    }
                    zz += 1;
                }
                xx += 1;
            }
        }
        let mut base = state_named("minecraft:bamboo");
        if base >= 0 {
            base = state_named_prop(base, "age", "1");
            base = state_named_prop(base, "leaves", "none");
            base = state_named_prop(base, "stage", "0");
        }
        let trunk = base;
        let top_large = state_named_prop(trunk, "leaves", "large");
        let top_small = state_named_prop(trunk, "leaves", "small");
        let final_large = state_named_prop(top_large, "stage", "1");
        let mut y = oy;
        let mut i = 0;
        while i < height && is_air(state_at(ox, y, oz)) {
            set_state(ox, y, oz, trunk);
            y += 1;
            i += 1;
        }
        if y - oy >= 3 {
            set_state(ox, y, oz, final_large);
            set_state(ox, y - 1, oz, top_large);
            set_state(ox, y - 2, oz, top_small);
        }
    }
    // Vanilla increments the placed counter whenever the origin was empty.
    true
}

// ---------------------------------------------------------------------------
// BlockPileFeature
// ---------------------------------------------------------------------------
unsafe fn block_pile(cfg: i32, origin: &Pos) -> bool {
    let ox = origin.x;
    let oy = origin.y;
    let oz = origin.z;
    if oy < world_min_y() + 5 {
        return false;
    }
    let xr = 2 + rng_int_bound(2);
    let zr = 2 + rng_int_bound(2);
    let prov = jfield(cfg, "state_provider");
    let mut z = oz - zr;
    while z <= oz + zr {
        let mut y = oy;
        while y <= oy + 1 {
            let mut x = ox - xr;
            while x <= ox + xr {
                let xd = ox - x;
                let zd = oz - z;
                let diag = (xd * xd + zd * zd) as f32;
                let f1 = rng_float() as f32;
                let f2 = rng_float() as f32;
                let rhs = f1 * 10.0f32 - f2 * 6.0f32;
                let mut try_place = diag <= rhs;
                if !try_place {
                    if (rng_float() as f32 as f64) < 0.031 {
                        try_place = true;
                    }
                }
                if try_place && is_air(state_at(x, y, z)) {
                    let below = state_at(x, y - 1, z);
                    let may = if name_is(below, "dirt_path") {
                        rng_bool()
                    } else {
                        is_solid(below)
                    };
                    if may {
                        let st = j_eval_provider(prov, x, y, z);
                        if st >= 0 {
                            set_state(x, y, z, st);
                        }
                    }
                }
                x += 1;
            }
            y += 1;
        }
        z += 1;
    }
    true
}

// ---------------------------------------------------------------------------
// BlueIceFeature
// ---------------------------------------------------------------------------
unsafe fn blue_ice(origin: &Pos) -> bool {
    let ox = origin.x;
    let oy = origin.y;
    let oz = origin.z;
    if oy > world_sea() - 1 {
        return false;
    }
    let st_here = state_at(ox, oy, oz);
    let st_below = state_at(ox, oy - 1, oz);
    if !name_is(st_here, "water") && !name_is(st_below, "water") {
        return false;
    }
    // Direction.values() minus DOWN: UP, NORTH, SOUTH, WEST, EAST
    const DIRS: [(i32, i32, i32); 6] = [
        (0, -1, 0), (0, 1, 0), (0, 0, -1), (0, 0, 1), (-1, 0, 0), (1, 0, 0),
    ];
    let mut found_packed = false;
    let mut i = 1;
    while i < 6 {
        let d = DIRS[i];
        if name_is(state_at(ox + d.0, oy + d.1, oz + d.2), "packed_ice") {
            found_packed = true;
            break;
        }
        i += 1;
    }
    if !found_packed {
        return false;
    }
    let blue = state_named("minecraft:blue_ice");
    set_state(ox, oy, oz, blue);
    let mut n = 0;
    while n < 200 {
        let r5 = rng_int_bound(5);
        let r6 = rng_int_bound(6);
        let y_off = r5 - r6;
        let mut xz_diff = 3;
        if y_off < 2 {
            xz_diff += trunc_div(y_off, 2);
        }
        if xz_diff >= 1 {
            let rx1 = rng_int_bound(xz_diff);
            let rx2 = rng_int_bound(xz_diff);
            let dx = rx1 - rx2;
            let rz1 = rng_int_bound(xz_diff);
            let rz2 = rng_int_bound(xz_diff);
            let dz = rz1 - rz2;
            let px = ox + dx;
            let py = oy + y_off;
            let pz = oz + dz;
            let place_state = state_at(px, py, pz);
            let is_air_ = is_air(place_state);
            let ok = is_air_
                || name_is(place_state, "water")
                || name_is(place_state, "packed_ice")
                || name_is(place_state, "ice");
            if ok {
                let mut d_i = 0;
                while d_i < 6 {
                    let d = DIRS[d_i];
                    if name_is(state_at(px + d.0, py + d.1, pz + d.2), "blue_ice") {
                        set_state(px, py, pz, blue);
                        break;
                    }
                    d_i += 1;
                }
            }
        }
        n += 1;
    }
    true
}

// ---------------------------------------------------------------------------
// IcebergFeature
// ---------------------------------------------------------------------------
unsafe fn iceberg_name(state: i32) -> bool {
    name_is(state, "packed_ice") || name_is(state, "snow_block") || name_is(state, "blue_ice")
}

unsafe fn iceberg_signed_ellipse(xo: i32, zo: i32, lx: i32, lz: i32, a: i32, c: i32, angle: f64) -> f64 {
    let dx = (xo - lx) as f64;
    let dz = (zo - lz) as f64;
    let ca = angle.cos();
    let sa = angle.sin();
    let t1 = (dx * ca - dz * sa) / (a as f64);
    let t2 = (dx * sa + dz * ca) / (c as f64);
    t1 * t1 + t2 * t2 - 1.0
}

unsafe fn iceberg_radius_round(y_off: i32, height: i32, width: i32) -> i32 {
    let k = 3.5f32 - rng_float() as f32;
    let yf = y_off as f32;
    let hf = height as f32;
    let wf = width as f32;
    let mut scale = (1.0f32 - (yf * yf) / (hf * k)) * wf;
    let r5 = rng_int_bound(5);
    if height > 15 + r5 {
        let r6 = rng_int_bound(6);
        let temp_y = if y_off < 3 + r6 { trunc_div(y_off, 2) } else { y_off };
        scale = (1.0f32 - (temp_y as f32) / (hf * k * 0.4f32)) * wf;
    }
    ceil_f32(scale / 2.0f32)
}

unsafe fn iceberg_radius_ellipse(y_off: i32, height: i32, width: i32) -> i32 {
    let yf = y_off as f32;
    let hf = height as f32;
    let wf = width as f32;
    let scale = (1.0f32 - (yf * yf) / (hf * 1.0f32)) * wf;
    ceil_f32(scale / 2.0f32)
}

unsafe fn iceberg_radius_steep(y_off: i32, height: i32, width: i32) -> i32 {
    let k = 1.0f32 + (rng_float() as f32) / 2.0f32;
    let scale = (1.0f32 - (y_off as f32) / ((height as f32) * k)) * (width as f32);
    ceil_f32(scale / 2.0f32)
}

unsafe fn iceberg_ellipse_c(y_off: i32, height: i32, shape_c: i32) -> i32 {
    if y_off > 0 && height - y_off <= 3 {
        shape_c - (4 - (height - y_off))
    } else {
        shape_c
    }
}

unsafe fn iceberg_signed_circle(xo: i32, zo: i32, radius: i32) -> f64 {
    let raw = rng_float() as f32;
    let clamped = if raw < 0.2f32 { 0.2f32 } else if raw > 0.8f32 { 0.8f32 } else { raw };
    let off = (10.0f32 * clamped) / (radius as f32);
    let dx = xo as f64;
    let dz = zo as f64;
    let r = radius as f64;
    (off as f64) + dx * dx + dz * dz - r * r
}

unsafe fn iceberg_set_block(main_state: i32, snow_on_top: bool, h_diff: i32, height: i32, ellipse: bool, sx: i32, sy: i32, sz: i32) {
    let cur = state_at(sx, sy, sz);
    let ok = is_air(cur) || name_is(cur, "snow_block") || name_is(cur, "ice") || name_is(cur, "water");
    if !ok {
        return;
    }
    let randomness = if !ellipse { true } else { rng_double() > 0.05 };
    let divisor = if ellipse { 3 } else { 2 };
    let mut snow = false;
    if snow_on_top && !name_is(cur, "water") {
        let mut lim = height / divisor;
        if lim < 1 {
            lim = 1;
        }
        let r = rng_int_bound(lim);
        if (h_diff as f64) <= (r as f64) + (height as f64) * 0.6 && randomness {
            snow = true;
        }
    }
    let out = if snow { state_named("minecraft:snow_block") } else { main_state };
    if out >= 0 {
        set_state(sx, sy, sz, out);
    }
}

unsafe fn iceberg_gen_block(
    origin: &Pos, height: i32, xo: i32, y_off: i32, zo: i32, radius: i32, a: i32,
    ellipse: bool, shape_c: i32, angle: f64, snow_on_top: bool, main_state: i32,
) {
    let signed = if ellipse {
        let c = iceberg_ellipse_c(y_off, height, shape_c);
        iceberg_signed_ellipse(xo, zo, 0, 0, a, c, angle)
    } else {
        iceberg_signed_circle(xo, zo, radius)
    };
    if signed < 0.0 {
        let px = origin.x + xo;
        let py = origin.y + y_off;
        let pz = origin.z + zo;
        let compare = if ellipse {
            -0.5f64
        } else {
            (-6 - rng_int_bound(3)) as f64
        };
        if signed > compare && rng_double() > 0.9 {
            return;
        }
        iceberg_set_block(main_state, snow_on_top, height - y_off, height, ellipse, px, py, pz);
    }
}

unsafe fn iceberg_carve(radius: i32, y_off: i32, origin: &Pos, under_water: bool, angle: f64, lx: i32, lz: i32, shape_a: i32, shape_c: i32) {
    let a = radius + 1 + shape_a / 3;
    let c = if radius - 3 < 3 { radius - 3 } else { 3 } + shape_c / 2 - 1;
    let mut xo = -a;
    while xo < a {
        let mut zo = -a;
        while zo < a {
            let sd = iceberg_signed_ellipse(xo, zo, lx, lz, a, c, angle);
            if sd < 0.0 {
                let px = origin.x + xo;
                let py = origin.y + y_off;
                let pz = origin.z + zo;
                let st = state_at(px, py, pz);
                if iceberg_name(st) || name_is(st, "snow_block") {
                    if under_water {
                        set_state(px, py, pz, state_named("minecraft:water"));
                    } else {
                        set_state(px, py, pz, state_named("minecraft:air"));
                        if name_is(state_at(px, py + 1, pz), "snow") {
                            set_state(px, py + 1, pz, state_named("minecraft:air"));
                        }
                    }
                }
            }
            zo += 1;
        }
        xo += 1;
    }
}

unsafe fn iceberg_cut_out(origin: &Pos, width: i32, height: i32, ellipse: bool, shape_a: i32, angle0: f64, shape_c: i32) {
    let sign_x = if rng_bool() { -1 } else { 1 };
    let sign_z = if rng_bool() { -1 } else { 1 };
    let mut lim = width / 2 - 2;
    if lim < 1 { lim = 1; }
    let mut x_off = rng_int_bound(lim);
    if rng_bool() {
        let mut l2 = width - width / 2 - 1;
        if l2 < 1 { l2 = 1; }
        x_off = width / 2 + 1 - rng_int_bound(l2);
    }
    let mut z_off = rng_int_bound(lim);
    if rng_bool() {
        let mut l2 = width - width / 2 - 1;
        if l2 < 1 { l2 = 1; }
        z_off = width / 2 + 1 - rng_int_bound(l2);
    }
    if ellipse {
        let mut la = shape_a - 5;
        if la < 1 { la = 1; }
        let v = rng_int_bound(la);
        x_off = v;
        z_off = v;
    }
    let lx = sign_x * x_off;
    let lz = sign_z * z_off;
    let angle = if ellipse {
        angle0 + core::f64::consts::PI / 2.0
    } else {
        rng_double() * 2.0 * core::f64::consts::PI
    };
    let mut y_off = 0;
    while y_off < height - 3 {
        let radius = iceberg_radius_round(y_off, height, width);
        iceberg_carve(radius, y_off, origin, false, angle, lx, lz, shape_a, shape_c);
        y_off += 1;
    }
    let mut y_off = -1;
    loop {
        let limit = -height + rng_int_bound(5);
        if !(y_off > limit) {
            break;
        }
        let radius = iceberg_radius_steep(-y_off, height, width);
        iceberg_carve(radius, y_off, origin, true, angle, lx, lz, shape_a, shape_c);
        y_off -= 1;
    }
}

unsafe fn iceberg_smooth(origin: &Pos, width: i32, height: i32, ellipse: bool, shape_a: i32) {
    let a = if ellipse { shape_a } else { width / 2 };
    let mut x = -a;
    while x <= a {
        let mut z = -a;
        while z <= a {
            let mut y_off = 0;
            while y_off <= height {
                let px = origin.x + x;
                let py = origin.y + y_off;
                let pz = origin.z + z;
                let st = state_at(px, py, pz);
                if iceberg_name(st) || name_is(st, "snow") {
                    if is_air(state_at(px, py - 1, pz)) {
                        set_state(px, py, pz, state_named("minecraft:air"));
                        set_state(px, py + 1, pz, state_named("minecraft:air"));
                    } else if iceberg_name(st) {
                        let sides = [
                            state_at(px - 1, py, pz), state_at(px + 1, py, pz),
                            state_at(px, py, pz - 1), state_at(px, py, pz + 1),
                        ];
                        let mut counter = 0;
                        let mut i = 0;
                        while i < 4 {
                            if !iceberg_name(sides[i]) {
                                counter += 1;
                            }
                            i += 1;
                        }
                        if counter >= 3 {
                            set_state(px, py, pz, state_named("minecraft:air"));
                        }
                    }
                }
                y_off += 1;
            }
            z += 1;
        }
        x += 1;
    }
}

unsafe fn iceberg(cfg: i32, origin: &Pos) -> bool {
    let ox = origin.x;
    let oz = origin.z;
    let oy = world_sea();
    let snow_on_top = rng_double() > 0.7;
    let main_state = state_named(jfield_str(cfg, "state"));
    let shape_angle = rng_double() * 2.0 * core::f64::consts::PI;
    let shape_a = 11 - rng_int_bound(5);
    let shape_c = 3 + rng_int_bound(3);
    let ellipse = rng_double() > 0.7;
    let mut over_height = if ellipse {
        rng_int_bound(6) + 6
    } else {
        rng_int_bound(15) + 3
    };
    if !ellipse && rng_double() > 0.9 {
        over_height += rng_int_bound(19) + 7;
    }
    let under_height = {
        let v = over_height + rng_int_bound(11);
        if v < 18 { v } else { 18 }
    };
    let width = {
        let v = over_height + rng_int_bound(7) - rng_int_bound(5);
        if v < 11 { v } else { 11 }
    };
    let a = if ellipse { shape_a } else { 11 };
    let o = Pos { x: ox, y: oy, z: oz };
    let mut xo = -a;
    while xo < a {
        let mut zo = -a;
        while zo < a {
            let mut y_off = 0;
            while y_off < over_height {
                let radius = if ellipse {
                    iceberg_radius_ellipse(y_off, over_height, width)
                } else {
                    iceberg_radius_round(y_off, over_height, width)
                };
                if ellipse || xo < radius {
                    iceberg_gen_block(&o, over_height, xo, y_off, zo, radius, a, ellipse, shape_c, shape_angle, snow_on_top, main_state);
                }
                y_off += 1;
            }
            zo += 1;
        }
        xo += 1;
    }
    iceberg_smooth(&o, width, over_height, ellipse, shape_a);
    xo = -a;
    while xo < a {
        let mut zo = -a;
        while zo < a {
            let mut y_off = -1;
            while y_off > -under_height {
                let new_a = if ellipse {
                    let yf = y_off as f32;
                    let v = (a as f32) * (1.0f32 - (yf * yf) / ((under_height as f32) * 8.0f32));
                    ceil_f32(v)
                } else {
                    a
                };
                let radius = iceberg_radius_steep(-y_off, under_height, width);
                if xo < radius {
                    iceberg_gen_block(&o, under_height, xo, y_off, zo, radius, new_a, ellipse, shape_c, shape_angle, snow_on_top, main_state);
                }
                y_off -= 1;
            }
            zo += 1;
        }
        xo += 1;
    }
    let d = rng_double();
    let do_cut = if ellipse { d > 0.1 } else { d > 0.7 };
    if do_cut {
        iceberg_cut_out(&o, width, over_height, ellipse, shape_a, shape_angle, shape_c);
    }
    true
}

// ---------------------------------------------------------------------------
// BlockBlobFeature (forest rock)
// ---------------------------------------------------------------------------
unsafe fn block_blob(cfg: i32, origin: &Pos) -> bool {
    let mut ox = origin.x;
    let mut oy = origin.y;
    let mut oz = origin.z;
    let pred = jfield(cfg, "can_place_on");
    let state = state_named(jfield_str(cfg, "state"));
    while oy > world_min_y() + 3 && !j_eval_predicate(pred, ox, oy - 1, oz) {
        oy -= 1;
    }
    if oy <= world_min_y() + 3 {
        return false;
    }
    let mut c = 0;
    while c < 3 {
        let xr = rng_int_bound(2);
        let yr = rng_int_bound(2);
        let zr = rng_int_bound(2);
        let tr = ((xr + yr + zr) as f32) * 0.333f32 + 0.5f32;
        let tr2 = (tr * tr) as f64;
        let mut z = oz - zr;
        while z <= oz + zr {
            let mut y = oy - yr;
            while y <= oy + yr {
                let mut x = ox - xr;
                while x <= ox + xr {
                    let ddx = (x - ox) as f64;
                    let ddy = (y - oy) as f64;
                    let ddz = (z - oz) as f64;
                    if ddx * ddx + ddy * ddy + ddz * ddz <= tr2 {
                        if state >= 0 {
                            set_state(x, y, z, state);
                        }
                    }
                    x += 1;
                }
                y += 1;
            }
            z += 1;
        }
        let nx = -1 + rng_int_bound(2);
        let ny = -rng_int_bound(2);
        let nz = -1 + rng_int_bound(2);
        ox += nx;
        oy += ny;
        oz += nz;
        c += 1;
    }
    true
}

// ---------------------------------------------------------------------------
// ReplaceBlobsFeature (netherrack_replace_blobs)
// ---------------------------------------------------------------------------
unsafe fn netherrack_replace_blobs(cfg: i32, origin: &Pos) -> bool {
    let target_name = jfield_str(cfg, "target");
    let target_name = target_name.strip_prefix("minecraft:").unwrap_or(target_name);
    let replace_state = state_named(jfield_str(cfg, "state"));
    let radius_node = jfield(cfg, "radius");
    let min_y = world_min_y();
    let max_y = world_min_y() + world_height() - 1;
    let mut cy = origin.y;
    if cy < min_y + 1 { cy = min_y + 1; }
    if cy > max_y { cy = max_y; }
    let mut found = false;
    while cy > min_y + 1 {
        let st = state_at(origin.x, cy, origin.z);
        if str_bytes(state_name(st)) == target_name.as_bytes() {
            found = true;
            break;
        }
        cy -= 1;
    }
    if !found {
        return false;
    }
    let rx = j_eval_int(radius_node);
    let ry = j_eval_int(radius_node);
    let rz = j_eval_int(radius_node);
    let max_r = rx.max(ry).max(rz);
    let mut replaced = false;
    let mut dx = -rx;
    while dx <= rx {
        let mut dy = -ry;
        while dy <= ry {
            let mut dz = -rz;
            while dz <= rz {
                if dx.abs() + dy.abs() + dz.abs() <= max_r {
                    let px = origin.x + dx;
                    let py = cy + dy;
                    let pz = origin.z + dz;
                    let st = state_at(px, py, pz);
                    if str_bytes(state_name(st)) == target_name.as_bytes() {
                        if replace_state >= 0 {
                            set_state(px, py, pz, replace_state);
                        }
                        replaced = true;
                    }
                }
                dz += 1;
            }
            dy += 1;
        }
        dx += 1;
    }
    replaced
}

// ---------------------------------------------------------------------------
// SnowAndFreezeFeature (freeze_top_layer)
// ---------------------------------------------------------------------------
unsafe fn freeze_top_layer(origin: &Pos) -> bool {
    let ox = origin.x;
    let oz = origin.z;
    let ice = state_named("minecraft:ice");
    let snow = state_named("minecraft:snow");
    let mut dx = 0;
    while dx < 16 {
        let mut dz = 0;
        while dz < 16 {
            let x = ox + dx;
            let z = oz + dz;
            let y = height_at(x, z, 4);
            let below_y = y - 1;
            // Freeze branch: biome.temperature at the below position.
            if should_freeze(x, below_y, z) && in_world(x, z) && below_y >= world_min_y() && below_y < world_min_y() + world_height() {
                let st_below = state_at(x, below_y, z);
                if str_bytes(state_name(st_below)) == b"water" && fluid_of(st_below) == 1 {
                    if ice >= 0 {
                        set_state(x, below_y, z, ice);
                    }
                }
            }
            // Snow branch: biome.shouldSnow at the top position.
            if should_freeze(x, y, z) && in_world(x, z) && y >= world_min_y() && y < world_min_y() + world_height() {
                let top_state = state_at(x, y, z);
                if is_air(top_state) || name_is(top_state, "snow") {
                    let below = state_at(x, below_y, z);
                    let can_support = if block_name_in(below, CANNOT_SUPPORT_SNOW) {
                        false
                    } else if block_name_in(below, SUPPORT_OVERRIDE_SNOW) {
                        true
                    } else {
                        is_solid(below) || (name_is(below, "snow") && {
                            let layers = find_str_runtime("layers");
                            if layers >= 0 {
                                str_bytes(state_prop_value(below, layers)) == b"8"
                            } else {
                                false
                            }
                        })
                    };
                    if can_support {
                        if snow >= 0 {
                            set_state(x, y, z, snow);
                        }
                        let has_snowy = find_str_runtime("snowy");
                        if has_snowy >= 0 && state_prop_value(below, has_snowy) >= 0 {
                            let nb = state_named_prop(below, "snowy", "true");
                            if nb >= 0 {
                                set_state(x, below_y, z, nb);
                            }
                        }
                    }
                }
            }
            dz += 1;
        }
        dx += 1;
    }
    true
}

// ---------------------------------------------------------------------------
// SpikeFeature (ice spike)
// ---------------------------------------------------------------------------
unsafe fn spike(cfg: i32, origin: &Pos) -> bool {
    let ox = origin.x;
    let mut oy = origin.y;
    let oz = origin.z;
    while is_air(state_at(ox, oy, oz)) && oy > world_min_y() + 2 {
        oy -= 1;
    }
    let can_place_on = jfield(cfg, "can_place_on");
    let can_replace = jfield(cfg, "can_replace");
    let state_cfg = state_named(jfield_str(cfg, "state"));
    if !j_eval_predicate(can_place_on, ox, oy, oz) {
        return false;
    }
    oy += rng_int_bound(4);
    let height = rng_int_bound(4) + 7;
    let width = height / 4 + rng_int_bound(2);
    if width > 1 && rng_int_bound(60) == 0 {
        oy += 10 + rng_int_bound(30);
    }
    let mut y_off = 0;
    while y_off < height {
        let scale = (1.0f32 - (y_off as f32) / (height as f32)) * (width as f32);
        let new_width = ceil_f32(scale);
        let mut xo = -new_width;
        while xo <= new_width {
            let dx = (if xo < 0 { -xo } else { xo }) as f32 - 0.25f32;
            let mut zo = -new_width;
            while zo <= new_width {
                let dz = (if zo < 0 { -zo } else { zo }) as f32 - 0.25f32;
                let a = (xo == 0 && zo == 0) || !(dx * dx + dz * dz > scale * scale);
                if a {
                    let c = (xo != -new_width && xo != new_width && zo != -new_width && zo != new_width)
                        || !((rng_float() as f32) > 0.75f32);
                    if c {
                        let px = ox + xo;
                        let py = oy + y_off;
                        let pz = oz + zo;
                        let st = state_at(px, py, pz);
                        if is_air(st) || j_eval_predicate(can_replace, px, py, pz) {
                            if state_cfg >= 0 {
                                set_state(px, py, pz, state_cfg);
                            }
                        }
                        if y_off != 0 && new_width > 1 {
                            let ny = oy - y_off;
                            let nst = state_at(px, ny, pz);
                            if is_air(nst) || j_eval_predicate(can_replace, px, ny, pz) {
                                if state_cfg >= 0 {
                                    set_state(px, ny, pz, state_cfg);
                                }
                            }
                        }
                    }
                }
                zo += 1;
            }
            xo += 1;
        }
        y_off += 1;
    }
    let mut pillar_width = width - 1;
    if pillar_width < 0 {
        pillar_width = 0;
    } else if pillar_width > 1 {
        pillar_width = 1;
    }
    let mut xo = -pillar_width;
    while xo <= pillar_width {
        let mut zo = -pillar_width;
        while zo <= pillar_width {
            let cx = ox + xo;
            let mut cy = oy - 1;
            let cz = oz + zo;
            let mut run_length = 50;
            if xo.abs() == 1 && zo.abs() == 1 {
                run_length = rng_int_bound(5);
            }
            while cy > 50 {
                let st = state_at(cx, cy, cz);
                if !is_air(st) && !j_eval_predicate(can_replace, cx, cy, cz) && st != state_cfg {
                    break;
                }
                if state_cfg >= 0 {
                    set_state(cx, cy, cz, state_cfg);
                }
                cy -= 1;
                run_length -= 1;
                if run_length <= 0 {
                    cy -= rng_int_bound(5) + 1;
                    run_length = rng_int_bound(5);
                }
            }
            zo += 1;
        }
        xo += 1;
    }
    true
}

pub(crate) unsafe fn try_eval(ty: &str, cfg: i32, origin: &Pos) -> Option<bool> {
    match ty {
        "bamboo" => Some(bamboo(cfg, origin)),
        "block_pile" => Some(block_pile(cfg, origin)),
        "blue_ice" => Some(blue_ice(origin)),
        "iceberg" => Some(iceberg(cfg, origin)),
        "block_blob" => Some(block_blob(cfg, origin)),
        "netherrack_replace_blobs" => Some(netherrack_replace_blobs(cfg, origin)),
        "freeze_top_layer" => Some(freeze_top_layer(origin)),
        "spike" => Some(spike(cfg, origin)),
        _ => None,
    }
}
