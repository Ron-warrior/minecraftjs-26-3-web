// structures3_camp.rs — abandoned camps (26.3) for the Rust structure stage.
//
// Included inside structures.rs by rust-integration, so it uses the shared
// table/piece/RNG/height helpers directly. This is a 1:1 port of
// app/js/local/vanilla26/abandoned_camp263.js: RNG order, piece list, local ->
// world transform, beard_thin terrain fit and every painted block state must
// stay byte-identical to the JS path.
//
// Piece kind: K_ABANDONED_CAMP (201, defined in structures.rs).
// Public entry points:
//   unsafe fn s3_camp_generate(ctx, all, cx, cz) -> i32
//   unsafe fn s3_camp_paint(ctx, p, clip, rng)

const S3_CAMP_VARIANTS: [&str; 18] = [
    "bamboo_jungle", "birch_forest", "cherry_grove", "dappled_forest", "flower_forest",
    "forest", "meadow", "old_growth_pine_taiga", "old_growth_birch_forest",
    "old_growth_spruce_taiga", "pale_garden", "savanna", "snowy_taiga", "sparse_jungle",
    "swamp", "taiga", "windswept_forest", "wooded_badlands",
];

const S3_CAMP_TREE_POOLS: [&[&str]; 18] = [
    &["bamboo"],
    &["birch", "birch_bees"],
    &["cherry", "cherry_bees"],
    &["oak", "fancy_oak"],
    &["oak"],
    &["oak", "fancy_oak"],
    &["oak", "fancy_oak"],
    &["pine"],
    &["super_birch_bees"],
    &["spruce"],
    &["pale_oak"],
    &["acacia"],
    &["spruce_on_snow"],
    &["jungle"],
    &["oak"],
    &["pine"],
    &["oak", "fancy_oak"],
    &["oak"],
];

struct S3CampStyle {
    planks: &'static str,
    log: &'static str,
    wool_a: &'static str,
    wool_b: &'static str,
    bed: &'static str,
    ground_top: &'static str,
    filler: &'static str,
}

const S3_CAMP_STYLES: [S3CampStyle; 18] = [
    S3CampStyle { planks: "jungle_planks", log: "jungle_log", wool_a: "lime_wool", wool_b: "green_wool", bed: "white_bed", ground_top: "grass_block", filler: "dirt" },
    S3CampStyle { planks: "birch_planks", log: "birch_log", wool_a: "light_gray_wool", wool_b: "white_wool", bed: "light_gray_bed", ground_top: "grass_block", filler: "dirt" },
    S3CampStyle { planks: "cherry_planks", log: "cherry_log", wool_a: "pink_wool", wool_b: "white_wool", bed: "white_bed", ground_top: "grass_block", filler: "dirt" },
    S3CampStyle { planks: "oak_planks", log: "oak_log", wool_a: "orange_wool", wool_b: "brown_wool", bed: "red_bed", ground_top: "grass_block", filler: "dirt" },
    S3CampStyle { planks: "oak_planks", log: "oak_log", wool_a: "pink_wool", wool_b: "magenta_wool", bed: "red_bed", ground_top: "grass_block", filler: "dirt" },
    S3CampStyle { planks: "oak_planks", log: "oak_log", wool_a: "brown_wool", wool_b: "light_gray_wool", bed: "white_bed", ground_top: "grass_block", filler: "dirt" },
    S3CampStyle { planks: "oak_planks", log: "oak_log", wool_a: "yellow_wool", wool_b: "lime_wool", bed: "white_bed", ground_top: "grass_block", filler: "dirt" },
    S3CampStyle { planks: "spruce_planks", log: "spruce_log", wool_a: "brown_wool", wool_b: "white_wool", bed: "white_bed", ground_top: "podzol", filler: "dirt" },
    S3CampStyle { planks: "birch_planks", log: "birch_log", wool_a: "light_gray_wool", wool_b: "white_wool", bed: "light_gray_bed", ground_top: "grass_block", filler: "dirt" },
    S3CampStyle { planks: "spruce_planks", log: "spruce_log", wool_a: "brown_wool", wool_b: "white_wool", bed: "white_bed", ground_top: "podzol", filler: "dirt" },
    S3CampStyle { planks: "pale_oak_planks", log: "pale_oak_log", wool_a: "gray_wool", wool_b: "white_wool", bed: "white_bed", ground_top: "grass_block", filler: "dirt" },
    S3CampStyle { planks: "acacia_planks", log: "acacia_log", wool_a: "yellow_wool", wool_b: "orange_wool", bed: "yellow_bed", ground_top: "coarse_dirt", filler: "coarse_dirt" },
    S3CampStyle { planks: "spruce_planks", log: "spruce_log", wool_a: "white_wool", wool_b: "light_gray_wool", bed: "white_bed", ground_top: "snow_block", filler: "snow_block" },
    S3CampStyle { planks: "jungle_planks", log: "jungle_log", wool_a: "green_wool", wool_b: "lime_wool", bed: "white_bed", ground_top: "grass_block", filler: "dirt" },
    S3CampStyle { planks: "oak_planks", log: "oak_log", wool_a: "green_wool", wool_b: "brown_wool", bed: "light_gray_bed", ground_top: "mud", filler: "mud" },
    S3CampStyle { planks: "spruce_planks", log: "spruce_log", wool_a: "brown_wool", wool_b: "white_wool", bed: "white_bed", ground_top: "podzol", filler: "dirt" },
    S3CampStyle { planks: "oak_planks", log: "oak_log", wool_a: "cyan_wool", wool_b: "light_gray_wool", bed: "white_bed", ground_top: "grass_block", filler: "dirt" },
    S3CampStyle { planks: "oak_planks", log: "oak_log", wool_a: "orange_wool", wool_b: "brown_wool", bed: "yellow_bed", ground_top: "coarse_dirt", filler: "coarse_dirt" },
];

const S3_CAMP_DIR_VEC: [(i32, i32); 4] = [(0, -1), (1, 0), (0, 1), (-1, 0)];
const S3_CAMP_TREE_OFFSETS: [(i32, i32); 4] = [(22, 2), (-16, 20), (18, -18), (-20, -12)];

// ---- table string helpers (same table the module parses) ------------------

unsafe fn s3_camp_str_ptr_len(i: i32) -> (*const u8, usize) {
    let k = i as usize;
    ((TBL_PTR + STR_OFF[k]) as *const u8, STR_LEN[k])
}

unsafe fn s3_camp_str_prefix(i: i32, prefix: &str) -> bool {
    if i < 0 || i >= N_STR {
        return false;
    }
    let (p, len) = s3_camp_str_ptr_len(i);
    let q = prefix.as_bytes();
    if q.len() > len {
        return false;
    }
    let mut j = 0;
    while j < q.len() {
        if *p.add(j) != q[j] {
            return false;
        }
        j += 1;
    }
    true
}

unsafe fn s3_camp_str_has(i: i32, needle: &str) -> bool {
    if i < 0 || i >= N_STR {
        return false;
    }
    let (p, len) = s3_camp_str_ptr_len(i);
    let q = needle.as_bytes();
    if q.len() > len {
        return false;
    }
    let mut off = 0usize;
    while off + q.len() <= len {
        let mut ok = true;
        let mut j = 0usize;
        while j < q.len() {
            if *p.add(off + j) != q[j] {
                ok = false;
                break;
            }
            j += 1;
        }
        if ok {
            return true;
        }
        off += 1;
    }
    false
}

unsafe fn s3_camp_str_is_variant(i: i32, variant: &str) -> bool {
    if i < 0 || i >= N_STR {
        return false;
    }
    let (p, len) = s3_camp_str_ptr_len(i);
    let a = b"abandoned_camp_";
    let b = variant.as_bytes();
    if len != a.len() + b.len() {
        return false;
    }
    let mut j = 0usize;
    while j < a.len() {
        if *p.add(j) != a[j] {
            return false;
        }
        j += 1;
    }
    j = 0;
    while j < b.len() {
        if *p.add(a.len() + j) != b[j] {
            return false;
        }
        j += 1;
    }
    true
}

unsafe fn s3_camp_variant_idx(all: i32) -> i32 {
    let sid = ST_BARE_STR[all as usize];
    let mut i = 0;
    while i < 18 {
        if s3_camp_str_is_variant(sid, S3_CAMP_VARIANTS[i]) {
            return i as i32;
        }
        i += 1;
    }
    15 // taiga fallback, same as JS normalizeVariant
}

// ---- geometry helpers ------------------------------------------------------

fn s3_camp_floor_mod(a: i32, b: i32) -> i32 {
    ((a % b) + b) % b
}

fn s3_camp_rot_to_ori(rot: i32) -> i32 {
    match s3_camp_floor_mod(rot, 4) {
        0 => DIR_N,
        1 => DIR_E,
        2 => DIR_S,
        _ => DIR_W,
    }
}

fn s3_camp_rotate_offset(dx: i32, dz: i32, rot: i32) -> (i32, i32) {
    match s3_camp_floor_mod(rot, 4) {
        1 => (-dz, dx),
        2 => (-dx, -dz),
        3 => (dz, -dx),
        _ => (dx, dz),
    }
}

// JS localFacing is always "SOUTH" for camps; keep the full orientation rule.
fn s3_camp_world_facing(local: &str, ori: i32) -> &'static str {
    let mut d: i32 = match local {
        "NORTH" | "north" => 0,
        "EAST" | "east" => 1,
        "SOUTH" | "south" => 2,
        "WEST" | "west" => 3,
        _ => 0,
    };
    let mirror = ori == DIR_S || ori == DIR_W;
    let rotate = ori == DIR_W || ori == DIR_E;
    if mirror {
        if d == 1 {
            d = 3;
        } else if d == 3 {
            d = 1;
        }
    }
    if rotate {
        d = (d + 1) % 4;
    }
    match d {
        0 => "north",
        1 => "east",
        2 => "south",
        _ => "west",
    }
}

fn s3_camp_box_around(cx: i32, y0: i32, cz: i32, half: i32, height: i32) -> BBox {
    BBox::new(cx - half, y0, cz - half, cx + half, y0 + height - 1, cz + half)
}

unsafe fn s3_camp_put(ctx: i32, p: &Piece, lx: i32, ly: i32, lz: i32, key: &str, clip: &BBox) {
    let wx = get_world_x(p, lx, lz);
    let wy = get_world_y(p, ly);
    let wz = get_world_z(p, lx, lz);
    if !clip.inside(wx, wy, wz) {
        return;
    }
    features::structures_set_state(wx, wy, wz, s3_state(key));
}

unsafe fn s3_camp_put_air(ctx: i32, p: &Piece, lx: i32, ly: i32, lz: i32, key: &str, clip: &BBox) {
    let wx = get_world_x(p, lx, lz);
    let wy = get_world_y(p, ly);
    let wz = get_world_z(p, lx, lz);
    if !clip.inside(wx, wy, wz) {
        return;
    }
    let cur = features::structures_state_at(wx, wy, wz);
    if !(cur == 0 || features::structures_is_air(cur)) {
        return;
    }
    features::structures_set_state(wx, wy, wz, s3_state(key));
}

unsafe fn s3_camp_beard(ctx: i32, p: &Piece, clip: &BBox, st: &S3CampStyle) {
    let bb = p.bb;
    let mut z = bb.z0;
    while z <= bb.z1 {
        let mut x = bb.x0;
        while x <= bb.x1 {
            if clip.inside(x, bb.y0, z) {
                let h = s3_height_at(ctx, x, z, 0);
                if h != i32::MIN && bb.y0 > h {
                    let mut y = h;
                    while y < bb.y0 {
                        if clip.inside(x, y, z) {
                            let key = if y == bb.y0 - 1 { st.ground_top } else { st.filler };
                            features::structures_set_state(x, y, z, s3_state(key));
                        }
                        y += 1;
                    }
                }
            }
            x += 1;
        }
        z += 1;
    }
}

// ---- painting --------------------------------------------------------------

unsafe fn s3_camp_paint_tent(ctx: i32, p: &Piece, clip: &BBox, st: &S3CampStyle) {
    // floor (local 9x9 at ly=0)
    let mut lx = 0;
    while lx < 9 {
        let mut lz = 0;
        while lz < 9 {
            s3_camp_put(ctx, p, lx, 0, lz, st.planks, clip);
            lz += 1;
        }
        lx += 1;
    }
    // interior air (local 1..7, ly 1..3)
    let mut ly = 1;
    while ly <= 3 {
        let mut lx = 1;
        while lx <= 7 {
            let mut lz = 1;
            while lz <= 7 {
                s3_camp_put(ctx, p, lx, ly, lz, "cave_air", clip);
                lz += 1;
            }
            lx += 1;
        }
        ly += 1;
    }
    // side walls
    let mut lz = 0;
    while lz < 9 {
        let mut ly = 1;
        while ly <= 2 {
            s3_camp_put(ctx, p, 0, ly, lz, st.wool_b, clip);
            s3_camp_put(ctx, p, 8, ly, lz, st.wool_b, clip);
            ly += 1;
        }
        lz += 1;
    }
    // gable ends + stepped roof
    let mut lx: i32 = 0;
    while lx < 9 {
        let d = (lx - 4).abs();
        let top = if d <= 1 { 4 } else if d <= 3 { 3 } else { 2 };
        let mut ly = 1;
        while ly <= top {
            s3_camp_put(ctx, p, lx, ly, 0, st.wool_a, clip);
            s3_camp_put(ctx, p, lx, ly, 8, st.wool_a, clip);
            ly += 1;
        }
        let mut lz = 0;
        while lz < 9 {
            s3_camp_put(ctx, p, lx, top, lz, st.wool_a, clip);
            lz += 1;
        }
        lx += 1;
    }
    // corner posts + ridge pole
    let corners: [(i32, i32); 4] = [(0, 0), (0, 8), (8, 0), (8, 8)];
    let mut i = 0;
    while i < 4 {
        let (cx, cz) = corners[i];
        let mut ly = 1;
        while ly <= 3 {
            s3_camp_put(ctx, p, cx, ly, cz, st.log, clip);
            ly += 1;
        }
        i += 1;
    }
    let mut lz = 0;
    while lz < 9 {
        s3_camp_put(ctx, p, 4, 4, lz, st.log, clip);
        lz += 1;
    }
    // doorway in the lz=0 gable (local lx 3..5, ly 1..2)
    let mut lx = 3;
    while lx <= 5 {
        let mut ly = 1;
        while ly <= 2 {
            s3_camp_put(ctx, p, lx, ly, 0, "cave_air", clip);
            ly += 1;
        }
        lx += 1;
    }
    // bed inside: foot at lz=3, head at lz=4
    let bed_facing = s3_camp_world_facing("SOUTH", p.ori);
    let foot = format!("{}:foot_{}", st.bed, bed_facing);
    let head = format!("{}:head_{}", st.bed, bed_facing);
    s3_camp_put(ctx, p, 6, 1, 3, &foot, clip);
    s3_camp_put(ctx, p, 6, 1, 4, &head, clip);
    // interior torch
    s3_camp_put(ctx, p, 2, 2, 2, "torch", clip);
}

unsafe fn s3_camp_paint_camp(ctx: i32, p: &Piece, clip: &BBox, st: &S3CampStyle) {
    // platform 9x9 at ly=0
    let mut lx = 2;
    while lx <= 10 {
        let mut lz = 2;
        while lz <= 10 {
            s3_camp_put(ctx, p, lx, 0, lz, "dirt_path", clip);
            lz += 1;
        }
        lx += 1;
    }
    let mut ly = 1;
    while ly <= 2 {
        let corners: [(i32, i32); 4] = [(2, 2), (2, 10), (10, 2), (10, 10)];
        let mut i = 0;
        while i < 4 {
            let (cx, cz) = corners[i];
            s3_camp_put(ctx, p, cx, ly, cz, st.log, clip);
            i += 1;
        }
        ly += 1;
    }
    // campfire + log seats at local (6,1,6)
    let fire_facing = s3_camp_world_facing("SOUTH", p.ori);
    let fire_key = format!("campfire:lit_{}", fire_facing);
    s3_camp_put(ctx, p, 6, 1, 6, &fire_key, clip);
    let seats: [(i32, i32); 4] = [(5, 6), (7, 6), (6, 5), (6, 7)];
    let mut i = 0;
    while i < 4 {
        let (sx, sz) = seats[i];
        s3_camp_put(ctx, p, sx, 1, sz, st.log, clip);
        i += 1;
    }
    let pid = p.id;
    if s3_camp_str_has(pid, "_chest_") {
        let key = format!("chest:facing_{}", s3_camp_world_facing("SOUTH", p.ori));
        s3_camp_put(ctx, p, 9, 1, 4, &key, clip);
    } else if s3_camp_str_has(pid, "_barrel_") {
        s3_camp_put(ctx, p, 9, 1, 4, "barrel", clip);
    } else {
        // special / variant campsite piece: small work area
        s3_camp_put(ctx, p, 4, 1, 4, "crafting_table", clip);
        s3_camp_put(ctx, p, 8, 1, 4, "smoker", clip);
        s3_camp_put(ctx, p, 4, 1, 8, "furnace", clip);
    }
    s3_camp_put(ctx, p, 4, 1, 3, "lantern:ground", clip);
    s3_camp_put(ctx, p, 8, 1, 8, "torch", clip);
}

struct S3CampTreeProfile {
    bamboo: bool,
    log: &'static str,
    leaves: &'static str,
    h: i32,
    bee: bool,
}

fn s3_camp_tree_profile(key: &str) -> S3CampTreeProfile {
    match key {
        "bamboo" => S3CampTreeProfile { bamboo: true, log: "bamboo", leaves: "", h: 5, bee: false },
        "fancy_oak" => S3CampTreeProfile { bamboo: false, log: "oak_log", leaves: "oak_leaves", h: 5, bee: false },
        "birch" => S3CampTreeProfile { bamboo: false, log: "birch_log", leaves: "birch_leaves", h: 5, bee: false },
        "birch_bees" => S3CampTreeProfile { bamboo: false, log: "birch_log", leaves: "birch_leaves", h: 5, bee: true },
        "super_birch_bees" => S3CampTreeProfile { bamboo: false, log: "birch_log", leaves: "birch_leaves", h: 6, bee: true },
        "cherry" => S3CampTreeProfile { bamboo: false, log: "cherry_log", leaves: "cherry_leaves", h: 5, bee: false },
        "cherry_bees" => S3CampTreeProfile { bamboo: false, log: "cherry_log", leaves: "cherry_leaves", h: 5, bee: true },
        "pale_oak" => S3CampTreeProfile { bamboo: false, log: "pale_oak_log", leaves: "pale_oak_leaves", h: 5, bee: false },
        "acacia" => S3CampTreeProfile { bamboo: false, log: "acacia_log", leaves: "acacia_leaves", h: 4, bee: false },
        "jungle" | "mega_jungle" => S3CampTreeProfile { bamboo: false, log: "jungle_log", leaves: "jungle_leaves", h: 6, bee: false },
        "pine" | "mega_pine" | "thick_spruce" => S3CampTreeProfile { bamboo: false, log: "spruce_log", leaves: "spruce_leaves", h: 6, bee: false },
        "spruce" | "spruce_on_snow" => S3CampTreeProfile { bamboo: false, log: "spruce_log", leaves: "spruce_leaves", h: 5, bee: false },
        "orange_poplar" | "red_poplar" | "yellow_poplar" =>
            S3CampTreeProfile { bamboo: false, log: "oak_log", leaves: "oak_leaves", h: 5, bee: false },
        _ => S3CampTreeProfile { bamboo: false, log: "oak_log", leaves: "oak_leaves", h: 4, bee: false },
    }
}

unsafe fn s3_camp_paint_tree(ctx: i32, p: &Piece, clip: &BBox, prof: &S3CampTreeProfile) {
    let h = prof.h;
    if prof.bamboo {
        let mut ly = 0;
        while ly < h {
            s3_camp_put(ctx, p, 2, ly, 2, "bamboo", clip);
            ly += 1;
        }
        let cols: [(i32, i32); 4] = [(1, 2), (3, 2), (2, 1), (2, 3)];
        let mut i = 0;
        while i < 4 {
            let (lx, lz) = cols[i];
            let hh = h - 1;
            let mut ly = 0;
            while ly < hh {
                s3_camp_put(ctx, p, lx, ly, lz, "bamboo", clip);
                ly += 1;
            }
            i += 1;
        }
        return;
    }
    let mut ly = 0;
    while ly < h {
        s3_camp_put(ctx, p, 2, ly, 2, prof.log, clip);
        ly += 1;
    }
    if prof.bee {
        s3_camp_put(ctx, p, 2, h - 2, 2, "bee_nest", clip);
    }
    let mut dy = h - 2;
    while dy <= h {
        let r = if dy == h { 1 } else { 2 };
        let mut dx: i32 = -r;
        while dx <= r {
            let mut dz: i32 = -r;
            while dz <= r {
                if !(r == 2 && dx.abs() == 2 && dz.abs() == 2) {
                    s3_camp_put_air(ctx, p, 2 + dx, dy, 2 + dz, prof.leaves, clip);
                }
                dz += 1;
            }
            dx += 1;
        }
        dy += 1;
    }
}

unsafe fn s3_camp_paint(ctx: i32, p: &Piece, clip: &BBox, rng: &mut dyn PostRng) {
    let _ = rng; // camp painting consumes no RNG (same as JS)
    let vi = if p.flags >= 0 && p.flags < 18 { p.flags as usize } else { 15 };
    let st = &S3_CAMP_STYLES[vi];
    if s3_camp_str_prefix(p.id, "abandoned_camp/tent/") {
        s3_camp_beard(ctx, p, clip, st);
        s3_camp_paint_tent(ctx, p, clip, st);
    } else if s3_camp_str_prefix(p.id, "abandoned_camp/camp/") {
        s3_camp_beard(ctx, p, clip, st);
        s3_camp_paint_camp(ctx, p, clip, st);
    } else {
        // tree: key is the part after abandoned_camp/trees/
        let key = if p.id >= 0 && p.id < N_STR {
            let (ptr, len) = s3_camp_str_ptr_len(p.id);
            let pre = b"abandoned_camp/trees/";
            let sl = if len > pre.len() { ptr.add(pre.len()) } else { ptr };
            let n = len.saturating_sub(pre.len());
            // compare against known keys without allocating a slice
            let mut found = "oak";
            let mut k = 0;
            while k < 20 {
                let cand = S3_TREE_KEYS[k];
                if cand.len() == n {
                    let mut ok = true;
                    let mut j = 0usize;
                    while j < n {
                        if *sl.add(j) != cand.as_bytes()[j] {
                            ok = false;
                            break;
                        }
                        j += 1;
                    }
                    if ok {
                        found = cand;
                        break;
                    }
                }
                k += 1;
            }
            found
        } else {
            "oak"
        };
        let prof = s3_camp_tree_profile(key);
        s3_camp_beard(ctx, p, clip, st);
        s3_camp_paint_tree(ctx, p, clip, &prof);
    }
}

const S3_TREE_KEYS: [&str; 20] = [
    "oak", "fancy_oak", "birch", "birch_bees", "super_birch_bees", "cherry", "cherry_bees",
    "pale_oak", "acacia", "jungle", "mega_jungle", "pine", "spruce", "spruce_on_snow",
    "mega_pine", "thick_spruce", "orange_poplar", "red_poplar", "yellow_poplar", "bamboo",
];

// ---- generation ------------------------------------------------------------

unsafe fn s3_camp_need_heights(ctx: i32, bb: &BBox) -> bool {
    let cx0 = bb.x0 >> 4;
    let cx1 = bb.x1 >> 4;
    let cz0 = bb.z0 >> 4;
    let cz1 = bb.z1 >> 4;
    let mut cz = cz0;
    while cz <= cz1 {
        let mut cx = cx0;
        while cx <= cx1 {
            let h = s3_height_at(ctx, cx * 16 + 8, cz * 16 + 8, 0);
            if h == i32::MIN {
                return true;
            }
            cx += 1;
        }
        cz += 1;
    }
    false
}

unsafe fn s3_camp_make_piece(
    ctx: i32, id: i32, ori: i32, depth: i32, bb: BBox, variant: i32,
) -> i32 {
    let piece = Piece {
        kind: K_ABANDONED_CAMP,
        id,
        ori,
        dir: 0,
        depth,
        bb,
        ty: -1,
        flags: variant,
        sections: 0,
        roff: 0,
        rcnt: 0,
    };
    piece_add(ctx, &piece)
}

unsafe fn s3_camp_generate(ctx: i32, all: i32, cx: i32, cz: i32) -> i32 {
    let vi = s3_camp_variant_idx(all);
    let variant = S3_CAMP_VARIANTS[vi as usize];
    let style_idx = vi as usize;

    let center_x = cx * 16 + 8;
    let center_z = cz * 16 + 8;
    let start_y = s3_height_at(ctx, center_x, center_z, 0);
    if start_y == i32::MIN {
        return -2;
    }
    let biome = terrain::biome_at_quart(center_x >> 2, start_y >> 2, center_z >> 2);
    if !biome_has_tag(biome, norm_tag(ST_TAG[all as usize])) {
        return -1;
    }

    // RNG order is shared with abandoned_camp263.js.
    let mut rng = JR::new();
    rng.set_large_feature_seed(SEED, cx, cz);
    let rot = rng.next_int(4);
    let tent_n = rng.next_int(10) + 1;
    let camp_roll = rng.next_int(49);
    let tree_count = rng.next_int(3) + 1;
    let ori = s3_camp_rot_to_ori(rot);

    let first_piece = PIECE_COUNT[ctx as usize];
    let mut bb = BBox::new(center_x, start_y, center_z, center_x, start_y, center_z);

    // 1. tent start piece (9x5x9)
    let tent_id = s3_str(&format!(
        "abandoned_camp/tent/{}/tent_{}_{}", variant, variant, tent_n
    ));
    let tent_bb = s3_camp_box_around(center_x, start_y, center_z, 4, 5);
    if s3_camp_make_piece(ctx, tent_id, ori, 0, tent_bb, vi) < 0 {
        return -1;
    }
    s3_camp_union(&mut bb, &tent_bb);

    // 2. camp piece (13x3x13) 12 blocks away along (rot+2)%4
    let camp_loc = if camp_roll < 15 {
        format!("abandoned_camp/camp/default/campsite_default_chest_{}", camp_roll + 1)
    } else if camp_roll < 30 {
        format!("abandoned_camp/camp/default/campsite_default_barrel_{}", camp_roll - 14)
    } else if camp_roll < 45 {
        format!("abandoned_camp/camp/default/campsite_default_special_{}", camp_roll - 29)
    } else {
        format!("abandoned_camp/camp/{}/campsite_{}_{}", variant, variant, camp_roll - 44)
    };
    let camp_id = s3_str(&camp_loc);
    let back = S3_CAMP_DIR_VEC[((rot + 2) % 4) as usize];
    let camp_cx = center_x + back.0 * 12;
    let camp_cz = center_z + back.1 * 12;
    let camp_bb = s3_camp_box_around(camp_cx, start_y, camp_cz, 6, 3);
    if s3_camp_make_piece(ctx, camp_id, ori, 1, camp_bb, vi) < 0 {
        return -1;
    }
    s3_camp_union(&mut bb, &camp_bb);

    // 3. trees (5x7x5 each)
    let keys = S3_CAMP_TREE_POOLS[style_idx];
    let mut i = 0;
    while i < tree_count {
        let key = keys[rng.next_int(keys.len() as i32) as usize];
        let _ = rng.next_int(1); // tree pool fixture has exactly one feature element
        let prof = s3_camp_tree_profile(key);
        let off = S3_CAMP_TREE_OFFSETS[(i % 4) as usize];
        let (rx, rz) = s3_camp_rotate_offset(off.0, off.1, rot);
        let tx = center_x + rx;
        let tz = center_z + rz;
        let ty = s3_height_at(ctx, tx, tz, 0);
        if ty == i32::MIN {
            return -2;
        }
        let tree_id = s3_str(&format!("abandoned_camp/trees/{}", key));
        let tree_bb = s3_camp_box_around(tx, ty, tz, 2, 7);
        let _ = prof;
        if s3_camp_make_piece(ctx, tree_id, ori, 1, tree_bb, vi) < 0 {
            return -1;
        }
        s3_camp_union(&mut bb, &tree_bb);
        i += 1;
    }

    // Make sure every column height needed by the beard_thin fit is cached
    // before this start becomes visible to the paint phase.
    let pcnt = PIECE_COUNT[ctx as usize] - first_piece;
    let mut pi = 0;
    while pi < pcnt {
        let q = piece_load(ctx, first_piece + pi);
        if s3_camp_need_heights(ctx, &q.bb) {
            return -2;
        }
        pi += 1;
    }

    let s = start_new(ctx, all, cx, cz, &bb, first_piece, pcnt, 0);
    if s < 0 {
        return -1;
    }
    s
}

fn s3_camp_union(bb: &mut BBox, q: &BBox) {
    if q.x0 < bb.x0 { bb.x0 = q.x0; }
    if q.y0 < bb.y0 { bb.y0 = q.y0; }
    if q.z0 < bb.z0 { bb.z0 = q.z0; }
    if q.x1 > bb.x1 { bb.x1 = q.x1; }
    if q.y1 > bb.y1 { bb.y1 = q.y1; }
    if q.z1 > bb.z1 { bb.z1 = q.z1; }
}
