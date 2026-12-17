// structures3_trial.rs — 26.3 trial chambers layout, pieces, processors and
// terrain fit (encapsulated), included inside structures.rs.
//
// Line-for-line port of app/js/local/vanilla26/trial_chambers263.js (the JS
// fallback is the ground truth for the Rust pass). Piece kind K_TRIAL_CHAMBERS
// (200); block states come from the structure table's named-state section.

const S3T_ORIENTATIONS: [i32; 4] = [DIR_N, DIR_E, DIR_S, DIR_W];
const S3T_DX: [i32; 4] = [0, 1, 0, -1];
const S3T_DZ: [i32; 4] = [-1, 0, 1, 0];
const S3T_CELL: i32 = 16;
const S3T_MAX_PIECES: i32 = 20;
const S3T_MAX_DISTANCE: i32 = 116;
const S3T_MAX_ATTEMPTS: i32 = 64;
const S3T_MAX_LAYOUT: usize = 32;
const S3T_MAX_QUEUE: usize = 256;

// piece codes (order of PIECE_NAMES in trial_chambers263.js)
const S3T_P_END: i32 = 0;
const S3T_P_CORRIDOR: i32 = 1;
const S3T_P_CORNER: i32 = 2;
const S3T_P_HALLWAY: i32 = 3;
const S3T_P_ASSEMBLY: i32 = 4;
const S3T_P_ERUPTION: i32 = 5;
const S3T_P_PEDESTAL: i32 = 6;
const S3T_P_SLANTED: i32 = 7;
const S3T_P_ATRIUM: i32 = 8;
const S3T_P_ENTRANCE: i32 = 9;
const S3T_P_REWARD: i32 = 10;
const S3T_P_CHEST: i32 = 11;
const S3T_P_DISPENSER: i32 = 12;

const S3T_NAMES: [&str; 13] = [
    "trial_chambers/end",
    "trial_chambers/corridor",
    "trial_chambers/corridor_corner",
    "trial_chambers/hallway",
    "trial_chambers/chamber/assembly",
    "trial_chambers/chamber/eruption",
    "trial_chambers/chamber/pedestal",
    "trial_chambers/chamber/slanted",
    "trial_chambers/atrium",
    "trial_chambers/entrance",
    "trial_chambers/reward",
    "trial_chambers/chest_supply",
    "trial_chambers/dispenser_room",
];

#[derive(Clone, Copy)]
struct S3TLayoutPiece {
    code: i32,
    dir: i32,
    depth: i32,
    bb: BBox,
}

#[derive(Clone, Copy)]
struct S3TSlot {
    gx: i32,
    gz: i32,
    dir: i32,
    depth: i32,
}

fn s3t_dims(code: i32, dir: i32) -> (i32, i32, i32) {
    match code {
        S3T_P_CORRIDOR | S3T_P_HALLWAY => {
            if dir % 2 == 1 { (11, 5, 5) } else { (5, 5, 11) }
        }
        S3T_P_CORNER => (11, 5, 11),
        S3T_P_ASSEMBLY | S3T_P_ERUPTION | S3T_P_PEDESTAL | S3T_P_SLANTED => (15, 9, 15),
        S3T_P_ATRIUM => (17, 10, 17),
        S3T_P_ENTRANCE | S3T_P_END => (11, 8, 11),
        S3T_P_REWARD => (11, 7, 11),
        S3T_P_CHEST | S3T_P_DISPENSER => (9, 6, 9),
        _ => (5, 5, 11),
    }
}

fn s3t_make_bb(cx: i32, cz: i32, w: i32, h: i32, d: i32, y: i32) -> BBox {
    let min_x = cx - w / 2;
    let min_z = cz - d / 2;
    BBox::new(min_x, y, min_z, min_x + w - 1, y + h - 1, min_z + d - 1)
}

fn s3t_in_range(bb: &BBox, ox: i32, oz: i32) -> bool {
    let dx = (bb.x0 - ox).abs().max((bb.x1 - ox).abs());
    let dz = (bb.z0 - oz).abs().max((bb.z1 - oz).abs());
    dx <= S3T_MAX_DISTANCE && dz <= S3T_MAX_DISTANCE
}

fn s3t_try_place(
    pieces: &mut [S3TLayoutPiece; S3T_MAX_LAYOUT],
    n: &mut usize,
    code: i32,
    dir: i32,
    center_x: i32,
    center_z: i32,
    depth: i32,
    start_y: i32,
    ox: i32,
    oz: i32,
) -> bool {
    let (w, h, d) = s3t_dims(code, dir);
    let bb = s3t_make_bb(center_x, center_z, w, h, d, start_y);
    if !s3t_in_range(&bb, ox, oz) {
        return false;
    }
    let mut i = 0;
    while i < *n {
        if bb.intersects(&pieces[i].bb) {
            return false;
        }
        i += 1;
    }
    if *n >= S3T_MAX_LAYOUT {
        return false;
    }
    pieces[*n] = S3TLayoutPiece { code, dir, depth, bb };
    *n += 1;
    true
}

unsafe fn s3_trial_generate(ctx: i32, all: i32, cx: i32, cz: i32) -> i32 {
    // Match the JS pipeline: fresh large-feature-seeded rng, sample startY,
    // check the biome tag at the start center, then lay out with the same rng.
    let mut rng = JR::new();
    rng.set_large_feature_seed(SEED, cx, cz);
    let start_y = -40 + rng.next_int(21);
    let qx = (cx * 16 + 8) >> 2;
    let qz = (cz * 16 + 8) >> 2;
    let biome = terrain::biome_at_quart(qx, start_y >> 2, qz);
    if !biome_has_tag(biome, ST_TAG[all as usize]) {
        return -1;
    }

    let ox = cx * 16 + 8;
    let oz = cz * 16 + 8;
    let mut pieces: [S3TLayoutPiece; S3T_MAX_LAYOUT] = [S3TLayoutPiece {
        code: 0, dir: 0, depth: 0, bb: BBox::new(0, 0, 0, 0, 0, 0),
    }; S3T_MAX_LAYOUT];
    let root_ori = rng.next_int(4);
    let root_bb = s3t_make_bb(ox, oz, 11, 8, 11, start_y);
    pieces[0] = S3TLayoutPiece { code: S3T_P_END, dir: root_ori, depth: 0, bb: root_bb };
    let mut n = 1usize;

    let mut queue: [S3TSlot; S3T_MAX_QUEUE] = [S3TSlot { gx: 0, gz: 0, dir: 0, depth: 0 }; S3T_MAX_QUEUE];
    let mut head = 0usize;
    let mut tail = 0usize;
    queue[tail] = S3TSlot {
        gx: S3T_DX[root_ori as usize],
        gz: S3T_DZ[root_ori as usize],
        dir: root_ori,
        depth: 1,
    };
    tail += 1;

    let mut has_entrance = false;
    let mut has_atrium = false;
    let mut has_chest = false;
    let mut has_dispenser = false;
    let mut has_reward = false;
    let mut attempts = 0;

    while head < tail && (n as i32) < S3T_MAX_PIECES && attempts < S3T_MAX_ATTEMPTS {
        attempts += 1;
        let slot = queue[head];
        head += 1;
        let sx = ox + slot.gx * S3T_CELL;
        let sz = oz + slot.gz * S3T_CELL;
        let dir = ((slot.dir % 4) + 4) % 4;
        let depth = slot.depth;
        let roll = rng.next_int(100);
        let code: i32;
        let mut exits: [S3TSlot; 3] = [S3TSlot { gx: 0, gz: 0, dir: 0, depth: 0 }; 3];
        let mut exits_n = 0usize;
        if roll < 40 {
            code = if rng.next_bool() { S3T_P_CORRIDOR } else { S3T_P_HALLWAY };
            exits[exits_n] = S3TSlot {
                gx: slot.gx + S3T_DX[dir as usize],
                gz: slot.gz + S3T_DZ[dir as usize],
                dir,
                depth: depth + 1,
            };
            exits_n += 1;
        } else if roll < 55 {
            code = S3T_P_CORNER;
            let turn = if rng.next_bool() { 1 } else { -1 };
            let new_dir = (dir + turn + 4) % 4;
            exits[exits_n] = S3TSlot {
                gx: slot.gx + S3T_DX[dir as usize] + S3T_DX[new_dir as usize],
                gz: slot.gz + S3T_DZ[dir as usize] + S3T_DZ[new_dir as usize],
                dir: new_dir,
                depth: depth + 1,
            };
            exits_n += 1;
        } else if roll < 72 {
            let idx = rng.next_int(4);
            code = S3T_P_ASSEMBLY + idx;
            exits[exits_n] = S3TSlot {
                gx: slot.gx + S3T_DX[dir as usize],
                gz: slot.gz + S3T_DZ[dir as usize],
                dir,
                depth: depth + 1,
            };
            exits_n += 1;
            let side = (dir + 1) % 4;
            exits[exits_n] = S3TSlot {
                gx: slot.gx + S3T_DX[side as usize],
                gz: slot.gz + S3T_DZ[side as usize],
                dir: side,
                depth: depth + 1,
            };
            exits_n += 1;
        } else if roll < 80 {
            if !has_entrance {
                code = S3T_P_ENTRANCE;
                has_entrance = true;
            } else {
                code = S3T_P_CORRIDOR;
            }
            exits[exits_n] = S3TSlot {
                gx: slot.gx + S3T_DX[dir as usize],
                gz: slot.gz + S3T_DZ[dir as usize],
                dir,
                depth: depth + 1,
            };
            exits_n += 1;
        } else if roll < 86 {
            if !has_atrium {
                code = S3T_P_ATRIUM;
                has_atrium = true;
            } else {
                code = S3T_P_CORRIDOR;
            }
            exits[exits_n] = S3TSlot {
                gx: slot.gx + S3T_DX[dir as usize],
                gz: slot.gz + S3T_DZ[dir as usize],
                dir,
                depth: depth + 1,
            };
            exits_n += 1;
            let right = (dir + 1) % 4;
            let left = (dir + 3) % 4;
            exits[exits_n] = S3TSlot {
                gx: slot.gx + S3T_DX[right as usize],
                gz: slot.gz + S3T_DZ[right as usize],
                dir: right,
                depth: depth + 1,
            };
            exits_n += 1;
            exits[exits_n] = S3TSlot {
                gx: slot.gx + S3T_DX[left as usize],
                gz: slot.gz + S3T_DZ[left as usize],
                dir: left,
                depth: depth + 1,
            };
            exits_n += 1;
        } else if roll < 92 {
            if !has_chest {
                code = S3T_P_CHEST;
                has_chest = true;
            } else {
                code = S3T_P_CORRIDOR;
            }
            exits[exits_n] = S3TSlot {
                gx: slot.gx + S3T_DX[dir as usize],
                gz: slot.gz + S3T_DZ[dir as usize],
                dir,
                depth: depth + 1,
            };
            exits_n += 1;
        } else if roll < 97 {
            if !has_dispenser {
                code = S3T_P_DISPENSER;
                has_dispenser = true;
            } else {
                code = S3T_P_CORRIDOR;
            }
            exits[exits_n] = S3TSlot {
                gx: slot.gx + S3T_DX[dir as usize],
                gz: slot.gz + S3T_DZ[dir as usize],
                dir,
                depth: depth + 1,
            };
            exits_n += 1;
        } else {
            code = S3T_P_CORRIDOR;
            exits[exits_n] = S3TSlot {
                gx: slot.gx + S3T_DX[dir as usize],
                gz: slot.gz + S3T_DZ[dir as usize],
                dir,
                depth: depth + 1,
            };
            exits_n += 1;
        }
        if code == S3T_P_REWARD {
            has_reward = true;
        }

        let mut placed_code = -1i32;
        if s3t_try_place(&mut pieces, &mut n, code, dir, sx, sz, depth, start_y, ox, oz) {
            placed_code = code;
        } else {
            // Retry as a plain straight corridor at the same slot, then drop it.
            if s3t_try_place(&mut pieces, &mut n, S3T_P_CORRIDOR, dir, sx, sz, depth, start_y, ox, oz) {
                placed_code = S3T_P_CORRIDOR;
                exits_n = 1;
                exits[0] = S3TSlot {
                    gx: slot.gx + S3T_DX[dir as usize],
                    gz: slot.gz + S3T_DZ[dir as usize],
                    dir,
                    depth: depth + 1,
                };
                if has_reward {
                    has_reward = false;
                }
            } else {
                exits_n = 0;
            }
        }
        if placed_code >= 0 {
            let mut e = 0;
            while e < exits_n {
                if tail < S3T_MAX_QUEUE {
                    queue[tail] = exits[e];
                    tail += 1;
                }
                e += 1;
            }
            if placed_code == S3T_P_REWARD {
                has_reward = true;
            }
            if placed_code != code {
                if code == S3T_P_ENTRANCE {
                    has_entrance = false;
                } else if code == S3T_P_ATRIUM {
                    has_atrium = false;
                } else if code == S3T_P_CHEST {
                    has_chest = false;
                } else if code == S3T_P_DISPENSER {
                    has_dispenser = false;
                }
            }
        }
    }

    if !has_reward {
        let last = pieces[n - 1];
        let lc_x = last.bb.x0 + (last.bb.x1 - last.bb.x0 + 1) / 2;
        let lc_z = last.bb.z0 + (last.bb.z1 - last.bb.z0 + 1) / 2;
        let mut i = 0;
        while i < 8 {
            let d = rng.next_int(4);
            let cx2 = lc_x + S3T_DX[d as usize] * S3T_CELL * 2;
            let cz2 = lc_z + S3T_DZ[d as usize] * S3T_CELL * 2;
            if s3t_try_place(&mut pieces, &mut n, S3T_P_REWARD, d, cx2, cz2, last.depth + 1, start_y, ox, oz) {
                has_reward = true;
                break;
            }
            i += 1;
        }
    }
    if !has_reward {
        let fallback: [[i32; 2]; 7] = [
            [36, 0], [36, 36], [-36, 36], [-36, -36], [0, 36], [0, -36], [-36, 0],
        ];
        let mut i = 0;
        while i < 7 {
            if s3t_try_place(&mut pieces, &mut n, S3T_P_REWARD, root_ori, ox + fallback[i][0], oz + fallback[i][1], 1, start_y, ox, oz) {
                has_reward = true;
                break;
            }
            i += 1;
        }
    }

    // Emit pieces in layout order and the structure start.
    let save_pieces = PIECE_COUNT[ctx as usize];
    let build_from = save_pieces;
    let mut min_x = i32::MAX;
    let mut min_y = i32::MAX;
    let mut min_z = i32::MAX;
    let mut max_x = i32::MIN;
    let mut max_y = i32::MIN;
    let mut max_z = i32::MIN;
    let mut i = 0;
    while i < n {
        let lp = pieces[i];
        let ori = S3T_ORIENTATIONS[lp.dir as usize];
        let p = Piece {
            kind: K_TRIAL_CHAMBERS,
            id: s3_str(S3T_NAMES[lp.code as usize]),
            ori,
            dir: ori,
            depth: lp.depth,
            bb: lp.bb,
            ty: -1,
            flags: 0,
            sections: 0,
            roff: 0,
            rcnt: 0,
        };
        if piece_add(ctx, &p) < 0 {
            PIECE_COUNT[ctx as usize] = save_pieces;
            return -1;
        }
        if lp.bb.x0 < min_x { min_x = lp.bb.x0; }
        if lp.bb.y0 < min_y { min_y = lp.bb.y0; }
        if lp.bb.z0 < min_z { min_z = lp.bb.z0; }
        if lp.bb.x1 > max_x { max_x = lp.bb.x1; }
        if lp.bb.y1 > max_y { max_y = lp.bb.y1; }
        if lp.bb.z1 > max_z { max_z = lp.bb.z1; }
        i += 1;
    }
    let start_bb = BBox::new(min_x, min_y, min_z, max_x, max_y, max_z);
    let s = start_new(ctx, all, cx, cz, &start_bb, build_from, n as i32, 0);
    if s < 0 {
        PIECE_COUNT[ctx as usize] = save_pieces;
        return -1;
    }
    s
}

// ---- painting ------------------------------------------------------------

unsafe fn s3t_air_or_liquid(state: i32) -> bool {
    if state == 0 {
        return true;
    }
    if features::structures_is_air(state) {
        return true;
    }
    name_is(state, "water") || name_is(state, "lava") || name_is(state, "bubble_column")
}

// trial_chambers_copper_bulb_degradation also runs a protected_blocks
// processor on #minecraft:features_cannot_replace. Never overwrite an
// existing protected world block (another structure's chest/spawner etc.).
unsafe fn s3t_protected(state: i32) -> bool {
    if state == 0 {
        return false;
    }
    name_is(state, "bedrock")
        || name_is(state, "spawner")
        || name_is(state, "chest")
        || name_is(state, "end_portal_frame")
        || name_is(state, "reinforced_deepslate")
        || name_is(state, "trial_spawner")
        || name_is(state, "vault")
}

#[inline(always)]
unsafe fn s3t_put(clip: &BBox, wx: i32, wy: i32, wz: i32, state: i32) {
    if clip.inside(wx, wy, wz) {
        let cur = features::structures_state_at(wx, wy, wz);
        if s3t_protected(cur) {
            return;
        }
        features::structures_set_state(wx, wy, wz, state);
    }
}

unsafe fn s3_trial_paint(ctx: i32, p: &Piece, clip: &BBox, rng: &mut dyn PostRng) {
    let b = p.bb;
    let ori = p.ori;

    // Named states, oriented like the JS helper's put(..., key, ori).
    let st_polished = orient_state(s3_state("polished_tuff"), ori);
    let st_bricks = orient_state(s3_state("tuff_bricks"), ori);
    let st_chiseled_tuff = orient_state(s3_state("chiseled_tuff"), ori);
    let st_chiseled_copper = orient_state(s3_state("chiseled_copper"), ori);
    let st_grate = orient_state(s3_state("waxed_copper_grate"), ori);
    let st_air = orient_state(s3_state("cave_air"), ori);
    let st_bulb_oxidized = orient_state(s3_state("waxed_oxidized_copper_bulb_lit"), ori);
    let st_bulb_weathered = orient_state(s3_state("waxed_weathered_copper_bulb_lit"), ori);
    let st_bulb_exposed = orient_state(s3_state("waxed_exposed_copper_bulb_lit"), ori);
    let st_bulb_copper = orient_state(s3_state("waxed_copper_bulb_lit"), ori);
    let st_pot = orient_state(s3_state("decorated_pot"), ori);
    // Special blocks are placed with no rotation in the JS helper.
    let st_spawner = s3_state("trial_spawner_inactive");
    let st_vault = s3_state("vault_inactive");
    let st_vault_ominous = s3_state("vault_inactive_ominous");
    let st_chest = s3_state("chest");
    let st_dispenser = s3_state("dispenser");
    let st_deepslate = s3_state("deepslate");
    let st_stone = s3_state("stone");

    // 1. Shell and interior. Loop order (y, z, x) matches JS so the copper bulb
    // processor consumes random floats in the same order. Approximation:
    // vanilla RuleProcessor rolls once per rule per block; we consume one
    // nextFloat per bulb and map the fixture thresholds in order (same states
    // and distribution, RNG stream not proven identical to vanilla).
    let mut wy = b.y0;
    while wy <= b.y1 {
        let mut wz = b.z0;
        while wz <= b.z1 {
            let mut wx = b.x0;
            while wx <= b.x1 {
                let edge_x = wx == b.x0 || wx == b.x1;
                let edge_z = wz == b.z0 || wz == b.z1;
                let floor = wy == b.y0;
                let ceiling = wy == b.y1;
                let key_state;
                if floor {
                    key_state = st_polished;
                } else if ceiling {
                    key_state = st_bricks;
                } else if edge_x && edge_z {
                    if wy == b.y1 - 1 {
                        let f = rng.p_next_float();
                        if f < 0.1 {
                            key_state = st_bulb_oxidized;
                        } else if f < 0.33333334 {
                            key_state = st_bulb_weathered;
                        } else if f < 0.5 {
                            key_state = st_bulb_exposed;
                        } else {
                            key_state = st_bulb_copper;
                        }
                    } else if wy == b.y0 + 1 || wy == b.y0 + 2 {
                        key_state = st_polished;
                    } else {
                        key_state = st_chiseled_tuff;
                    }
                } else if edge_x || edge_z {
                    let along = if edge_x { wz - b.z0 } else { wx - b.x0 };
                    let mid_y = b.y0 + (b.y1 - b.y0) / 2;
                    if wy == mid_y && along % 5 == 2 {
                        key_state = st_grate;
                    } else if (along + (wy - b.y0)) % 6 == 3 {
                        key_state = st_chiseled_tuff;
                    } else if (along + (wy - b.y0)) % 11 == 5 {
                        key_state = st_chiseled_copper;
                    } else {
                        key_state = st_bricks;
                    }
                } else {
                    key_state = st_air;
                }
                s3t_put(clip, wx, wy, wz, key_state);
                wx += 1;
            }
            wz += 1;
        }
        wy += 1;
    }

    // 2. Doorways at the two ends along the piece's facing axis.
    let c_x = b.x0 + (b.x1 - b.x0 + 1) / 2;
    let c_z = b.z0 + (b.z1 - b.z0 + 1) / 2;
    if ori == DIR_E || ori == DIR_W {
        let xs = [b.x0, b.x1];
        let mut xi = 0;
        while xi < 2 {
            let wx = xs[xi];
            let mut dz = -1;
            while dz <= 1 {
                let mut dy = 1;
                while dy <= 3 {
                    s3t_put(clip, wx, b.y0 + dy, c_z + dz, st_air);
                    dy += 1;
                }
                dz += 1;
            }
            xi += 1;
        }
    } else {
        let zs = [b.z0, b.z1];
        let mut zi = 0;
        while zi < 2 {
            let wz = zs[zi];
            let mut dx = -1;
            while dx <= 1 {
                let mut dy = 1;
                while dy <= 3 {
                    s3t_put(clip, c_x + dx, b.y0 + dy, wz, st_air);
                    dy += 1;
                }
                dx += 1;
            }
            zi += 1;
        }
    }

    // 3. Special blocks.
    let is_assembly = str_eq(p.id, "trial_chambers/chamber/assembly");
    let is_eruption = str_eq(p.id, "trial_chambers/chamber/eruption");
    let is_pedestal = str_eq(p.id, "trial_chambers/chamber/pedestal");
    let is_slanted = str_eq(p.id, "trial_chambers/chamber/slanted");
    let is_atrium = str_eq(p.id, "trial_chambers/atrium");
    let is_chamber = is_assembly || is_eruption || is_pedestal || is_slanted || is_atrium;
    if is_chamber {
        s3t_put(clip, c_x, b.y0 + 1, c_z, st_spawner);
        if is_atrium {
            s3t_put(clip, c_x - 3, b.y0 + 1, c_z, st_spawner);
            s3t_put(clip, c_x + 3, b.y0 + 1, c_z, st_spawner);
        }
        s3t_put(clip, b.x0 + 2, b.y0 + 1, b.z0 + 2, st_pot);
    } else if str_eq(p.id, "trial_chambers/entrance") {
        s3t_put(clip, c_x, b.y0 + 2, b.z1, st_dispenser);
    } else if str_eq(p.id, "trial_chambers/dispenser_room") {
        s3t_put(clip, b.x0, b.y0 + 2, c_z, st_dispenser);
        s3t_put(clip, b.x1, b.y0 + 2, c_z, st_dispenser);
    } else if str_eq(p.id, "trial_chambers/chest_supply") {
        s3t_put(clip, c_x - 1, b.y0 + 1, c_z, st_chest);
        s3t_put(clip, c_x + 1, b.y0 + 1, c_z, st_chest);
    } else if str_eq(p.id, "trial_chambers/reward") {
        let ominous = rng.p_next_bool();
        s3t_put(clip, c_x, b.y0 + 1, c_z, if ominous { st_vault_ominous } else { st_vault });
    }

    // 4. Encapsulate terrain adaptation: one-block ring outside the piece box
    // becomes solid rock where the world has air or fluid.
    let mut wy = b.y0 - 1;
    while wy <= b.y1 + 1 {
        let mut wz = b.z0 - 1;
        while wz <= b.z1 + 1 {
            let mut wx = b.x0 - 1;
            while wx <= b.x1 + 1 {
                if !b.inside(wx, wy, wz) && clip.inside(wx, wy, wz) && wy >= -64 && wy <= 319 {
                    // JS skips ring cells that fall inside another piece's box
                    // of the same start (S3_CUR_OFF/S3_CUR_CNT set by phase_b).
                    let mut in_other = false;
                    let (q0, q1) = if S3_CUR_OFF >= 0 {
                        (S3_CUR_OFF, S3_CUR_OFF + S3_CUR_CNT)
                    } else {
                        (0, PIECE_COUNT[ctx as usize])
                    };
                    let mut qi = q0;
                    while qi < q1 {
                        let q = piece_load(ctx, qi);
                        if q.kind == K_TRIAL_CHAMBERS
                            && !(q.bb.x0 == b.x0 && q.bb.y0 == b.y0 && q.bb.z0 == b.z0
                                && q.bb.x1 == b.x1 && q.bb.y1 == b.y1 && q.bb.z1 == b.z1)
                            && q.bb.inside(wx, wy, wz)
                        {
                            in_other = true;
                            break;
                        }
                        qi += 1;
                    }
                    if !in_other {
                        let cur = features::structures_state_at(wx, wy, wz);
                        if s3t_air_or_liquid(cur) {
                            let st = if wy < 0 { st_deepslate } else { st_stone };
                            s3t_put(clip, wx, wy, wz, st);
                        }
                    }
                }
                wx += 1;
            }
            wz += 1;
        }
        wy += 1;
    }
}
