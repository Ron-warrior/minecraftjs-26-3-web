// Real 26.3 mob loot tables (generated in loot_tables.rs from vanilla data).
//
// Shared evaluator semantics with app/js/local/vanilla26/loot263.js: Java LCG
// draws in vanilla order, exactly-one-candidate takes without an RNG draw,
// conditions short-circuit, modifiers apply entry -> pool -> table.

use crate::loot_tables::TABLES;

pub enum Cond {
    KilledByPlayer,
    RandomChance(f64),
    RandomChanceEnchanted { unenchanted: f64, base: f64, per: f64 },
    All(&'static [Cond]),
    Any(&'static [Cond]),
    Not(&'static [Cond]),
    Flag { who: u8, flag: u8, value: bool },
    EntityTag { who: u8, tag: u8 },
    EntityIs { who: u8, kind: i32 },
    FrogVariant(i32),
    DamageTag { bit: u8, expected: bool },
    SheepColor(i32),
    SheepSheared(bool),
    CubeSize { op: u8, a: i32, b: i32 },
    Vehicle(i32),
    MainhandSmelts,
    Unknown,
}

pub enum Mod {
    Noop,
    SetCountConst(i32),
    SetCountUniform(i32, i32),
    LootInc { limit: i32, min: i32, max: i32 },
    FurnaceSmelt(&'static [Cond]),
    SetPotion(i32),
}

pub struct Entry {
    pub kind: u8,
    pub item_id: u16,
    pub damage: u16,
    pub weight: u16,
    pub table: u16,
    pub conds: &'static [Cond],
    pub mods: &'static [Mod],
}

pub struct Pool {
    pub rolls_min: i16,
    pub rolls_max: i16,
    pub conds: &'static [Cond],
    pub mods: &'static [Mod],
    pub entries: &'static [Entry],
}

pub struct Table {
    pub name: &'static str,
    pub pools: &'static [Pool],
}

const JAVA_MULT: u64 = 0x5DEECE66D;
const JAVA_ADD: u64 = 0xB;
const JAVA_MASK: u64 = (1u64 << 48) - 1;

#[inline(always)]
fn next_bits(state: &mut u64, bits: u32) -> u32 {
    *state = state.wrapping_mul(JAVA_MULT).wrapping_add(JAVA_ADD) & JAVA_MASK;
    (*state >> (48 - bits)) as u32
}
#[inline(always)]
fn next_int(state: &mut u64, bound: i32) -> i32 {
    if bound <= 0 {
        return 0;
    }
    let bound = bound as u32;
    if bound.is_power_of_two() {
        (next_bits(state, 31) >> (31 - bound.trailing_zeros())) as i32
    } else {
        loop {
            let bits = next_bits(state, 31) as i64;
            let val = bits % bound as i64;
            if bits - val + (bound as i64 - 1) >= 0 {
                return val as i32;
            }
        }
    }
}
#[inline(always)]
fn next_float(state: &mut u64) -> f64 {
    next_bits(state, 24) as f64 / 16777216.0
}

#[derive(Clone, Copy)]
pub struct Ctx {
    pub mob_type: i32,
    pub killed_by_player: bool,
    pub looting: i32,
    pub on_fire: bool,
    pub fire_aspect: bool,
    pub is_baby: bool,
    pub sheep_color: i32,
    pub sheep_sheared: bool,
    pub cube_size: i32,
    pub vehicle_kind: i32,
    pub attacker_kind: i32,
    pub direct_attacker_kind: i32,
    pub source_kind: i32,
    pub direct_kind: i32,
    pub frog_variant: i32,
    pub damage_bits: u32,
}
impl Ctx {
    pub fn from_slice(a: &[f64]) -> Ctx {
        let g = |i: usize| -> i32 { a.get(i).copied().unwrap_or(0.0) as i32 };
        Ctx {
            mob_type: g(0),
            killed_by_player: g(1) != 0,
            looting: g(2),
            on_fire: g(3) != 0,
            fire_aspect: g(4) != 0,
            is_baby: g(5) != 0,
            sheep_color: g(6),
            sheep_sheared: g(7) != 0,
            cube_size: g(8),
            vehicle_kind: g(9),
            attacker_kind: g(10),
            direct_attacker_kind: g(11),
            source_kind: g(12),
            direct_kind: g(13),
            frog_variant: g(14),
            damage_bits: g(15) as u32,
        }
    }
    fn who_kind(&self, who: u8) -> i32 {
        match who {
            1 => self.attacker_kind,
            2 => self.direct_attacker_kind,
            3 => self.source_kind,
            4 => self.direct_kind,
            _ => self.mob_type,
        }
    }
}

pub fn eval_cond(c: &Cond, ctx: &Ctx, rng: &mut u64) -> bool {
    match c {
        Cond::KilledByPlayer => ctx.killed_by_player,
        Cond::RandomChance(ch) => next_float(rng) < *ch,
        Cond::RandomChanceEnchanted { unenchanted, base, per } => {
            let ch = if ctx.looting > 0 { base + (ctx.looting - 1) as f64 * per } else { *unenchanted };
            next_float(rng) < ch
        }
        Cond::All(terms) => {
            for t in *terms {
                if !eval_cond(t, ctx, rng) {
                    return false;
                }
            }
            true
        }
        Cond::Any(terms) => {
            for t in *terms {
                if eval_cond(t, ctx, rng) {
                    return true;
                }
            }
            false
        }
        Cond::Not(terms) => !terms.iter().all(|t| eval_cond(t, ctx, rng)),
        Cond::Flag { who, flag, value } => {
            let v = if *who == 0 {
                if *flag == 1 { ctx.is_baby } else { ctx.on_fire }
            } else {
                false
            };
            v == *value
        }
        Cond::EntityTag { who, tag } => {
            let k = ctx.who_kind(*who);
            match tag {
                0 => k == 51 || k == 111 || k == 125 || k == 143 || k == 148 || k == 156,
                _ => false,
            }
        }
        Cond::EntityIs { who, kind } => ctx.who_kind(*who) == *kind,
        Cond::FrogVariant(v) => (ctx.source_kind == 134 || ctx.source_kind == 200) && ctx.frog_variant == *v,
        Cond::DamageTag { bit, expected } => {
            let set = (ctx.damage_bits & (*bit as u32)) != 0;
            set == *expected
        }
        Cond::SheepColor(col) => ctx.sheep_color == *col,
        Cond::SheepSheared(sh) => ctx.sheep_sheared == *sh,
        Cond::CubeSize { op, a, b } => match op {
            0 => ctx.cube_size == *a,
            1 => ctx.cube_size >= *a,
            _ => ctx.cube_size >= *a && ctx.cube_size <= *b,
        },
        Cond::Vehicle(kind) => ctx.vehicle_kind == *kind,
        Cond::MainhandSmelts => ctx.fire_aspect,
        Cond::Unknown => false,
    }
}

fn conds_pass(conds: &[Cond], ctx: &Ctx, rng: &mut u64) -> bool {
    for c in conds {
        if !eval_cond(c, ctx, rng) {
            return false;
        }
    }
    true
}

fn smelt_item(item: u16, damage: u16) -> (u16, u16) {
    match (item, damage) {
        (319, _) => (320, 0),
        (363, _) => (364, 0),
        (365, _) => (366, 0),
        (423, _) => (424, 0),
        (411, _) => (412, 0),
        (349, 0) => (350, 0),
        (349, 1) => (350, 1),
        (392, _) => (393, 0),
        _ => (item, damage),
    }
}

fn apply_mods(stacks: &mut Vec<[f64; 4]>, mods: &[Mod], ctx: &Ctx, rng: &mut u64) {
    for m in mods {
        match m {
            Mod::Noop => {}
            Mod::SetCountConst(v) => {
                for s in stacks.iter_mut() {
                    s[1] = *v as f64;
                }
            }
            Mod::SetCountUniform(lo, hi) => {
                let v = if hi >= lo { lo + next_int(rng, hi - lo + 1) } else { *lo };
                for s in stacks.iter_mut() {
                    s[1] = v as f64;
                }
            }
            Mod::LootInc { limit, min, max } => {
                if ctx.looting > 0 {
                    let f = next_float(rng);
                    let span = (*max - *min) as f64;
                    let add = ((*min as f64 + f * span) * ctx.looting as f64 + 0.5).floor() as i32;
                    for s in stacks.iter_mut() {
                        let mut c = s[1] as i32 + add;
                        if *limit > 0 && c > *limit {
                            c = *limit;
                        }
                        s[1] = c as f64;
                    }
                } else if *limit > 0 {
                    for s in stacks.iter_mut() {
                        if s[1] > *limit as f64 {
                            s[1] = *limit as f64;
                        }
                    }
                }
            }
            Mod::FurnaceSmelt(conds) => {
                let mut r = *rng;
                let pass = conds.is_empty() || conds_pass(conds, ctx, &mut r);
                *rng = r;
                if pass {
                    for s in stacks.iter_mut() {
                        let (i, d) = smelt_item(s[0] as u16, s[2] as u16);
                        s[0] = i as f64;
                        s[2] = d as f64;
                    }
                }
            }
            Mod::SetPotion(p) => {
                for s in stacks.iter_mut() {
                    s[3] = *p as f64;
                    s[2] = *p as f64;
                }
            }
        }
    }
}

fn roll_table_idx(idx: usize, ctx: &Ctx, rng: &mut u64, out: &mut Vec<[f64; 4]>, depth: u32) {
    if depth > 8 || idx >= TABLES.len() {
        return;
    }
    let table = &TABLES[idx];
    for pool in table.pools {
        if !conds_pass(pool.conds, ctx, rng) {
            continue;
        }
        let rolls = if pool.rolls_max > pool.rolls_min {
            pool.rolls_min as i32 + next_int(rng, (pool.rolls_max - pool.rolls_min) as i32 + 1)
        } else {
            pool.rolls_min as i32
        };
        for _ in 0..rolls {
            // Expand candidates in declaration order. Sheep alternatives are
            // represented as sequential conditional entries; each table only
            // has one matching color so selection is unambiguous.
            let mut cand: Vec<usize> = Vec::with_capacity(pool.entries.len());
            let mut total_weight: i32 = 0;
            for (ei, e) in pool.entries.iter().enumerate() {
                if e.weight == 0 {
                    continue;
                }
                if !conds_pass(e.conds, ctx, rng) {
                    continue;
                }
                cand.push(ei);
                total_weight += e.weight as i32;
            }
            if cand.is_empty() || total_weight <= 0 {
                continue;
            }
            let pick = if cand.len() == 1 {
                cand[0]
            } else {
                let mut r = next_int(rng, total_weight);
                let mut chosen = cand[0];
                for &ei in &cand {
                    let w = pool.entries[ei].weight as i32;
                    if r < w {
                        chosen = ei;
                        break;
                    }
                    r -= w;
                }
                chosen
            };
            let e = &pool.entries[pick];
            if e.kind == 1 {
                continue;
            }
            if e.kind == 0 {
                let mut stacks = vec![[e.item_id as f64, 1.0, e.damage as f64, 0.0]];
                apply_mods(&mut stacks, e.mods, ctx, rng);
                apply_mods(&mut stacks, pool.mods, ctx, rng);
                for s in stacks {
                    if s[1] > 0.0 && s[0] >= 0.0 && (s[0] as i32) < 65535 {
                        out.push(s);
                    }
                }
            } else if e.kind == 2 {
                let mut stacks: Vec<[f64; 4]> = Vec::new();
                roll_table_idx(e.table as usize, ctx, rng, &mut stacks, depth + 1);
                apply_mods(&mut stacks, e.mods, ctx, rng);
                apply_mods(&mut stacks, pool.mods, ctx, rng);
                for s in stacks {
                    if s[1] > 0.0 && s[0] >= 0.0 && (s[0] as i32) < 65535 {
                        out.push(s);
                    }
                }
            }
        }
    }
}

fn table_name_for_mob(mob_type: i32, flags: i32) -> Option<&'static str> {
    Some(match mob_type {
        50 => "entities/creeper",
        51 => if flags & 1 != 0 { "entities/wither_skeleton" } else { "entities/skeleton" },
        52 => "entities/spider",
        53 => "entities/giant",
        54 => "entities/zombie",
        55 => "entities/slime",
        56 => "entities/ghast",
        57 => "entities/zombified_piglin",
        58 => "entities/enderman",
        59 => "entities/cave_spider",
        60 => "entities/silverfish",
        61 => "entities/blaze",
        62 => "entities/magma_cube",
        63 => "entities/ender_dragon",
        64 => "entities/wither",
        65 => "entities/bat",
        66 => "entities/witch",
        67 => "entities/endermite",
        68 => if flags & 2 != 0 { "entities/elder_guardian" } else { "entities/guardian" },
        69 => "entities/shulker",
        90 => "entities/pig",
        91 => "entities/sheep",
        92 => "entities/cow",
        93 => "entities/chicken",
        94 => "entities/squid",
        95 => "entities/wolf",
        96 => "entities/mooshroom",
        97 => "entities/snow_golem",
        98 => "entities/ocelot",
        99 => "entities/iron_golem",
        100 => "entities/horse",
        101 => "entities/rabbit",
        102 => "entities/turtle",
        103 => "entities/drowned",
        104 => "entities/phantom",
        105 => "entities/cod",
        106 => "entities/salmon",
        107 => "entities/pufferfish",
        108 => "entities/tropical_fish",
        109 => "entities/dolphin",
        110 => "entities/husk",
        111 => "entities/stray",
        112 => "entities/polar_bear",
        113 => "entities/vindicator",
        114 => "entities/evoker",
        115 => "entities/vex",
        116 => "entities/llama",
        117 => "entities/parrot",
        118 => "entities/zombie_horse",
        119 => "entities/donkey",
        120 => "entities/villager",
        121 => "entities/allay",
        122 => "entities/armadillo",
        123 => "entities/axolotl",
        124 => "entities/bee",
        125 => "entities/bogged",
        126 => "entities/breeze",
        127 => "entities/camel",
        128 => "entities/camel_husk",
        129 => "entities/cat",
        130 => "entities/copper_golem",
        131 => "entities/creaking",
        132 => "entities/elder_guardian",
        133 => "entities/fox",
        134 => "entities/frog",
        135 => "entities/happy_ghast",
        136 => "entities/glow_squid",
        137 => "entities/goat",
        138 => "entities/hoglin",
        139 => "entities/illusioner",
        140 => "entities/mule",
        141 => "entities/nautilus",
        142 => "entities/panda",
        143 => "entities/parched",
        144 => "entities/piglin",
        145 => "entities/piglin_brute",
        146 => "entities/pillager",
        147 => "entities/ravager",
        148 => "entities/skeleton_horse",
        149 => "entities/sniffer",
        150 => "entities/strider",
        151 => "entities/sulfur_cube",
        152 => "entities/tadpole",
        153 => "entities/trader_llama",
        154 => "entities/wandering_trader",
        155 => "entities/warden",
        156 => "entities/wither_skeleton",
        157 => "entities/zoglin",
        158 => "entities/zombie_nautilus",
        159 => "entities/zombie_villager",
        _ => return None,
    })
}

fn find_table_idx(name: &str) -> i32 {
    for (i, t) in TABLES.iter().enumerate() {
        if t.name == name {
            return i as i32;
        }
    }
    -1
}

#[no_mangle]
pub extern "C" fn entity_loot_table_for_mob(mob_type: i32, flags: i32) -> i32 {
    match table_name_for_mob(mob_type, flags) {
        Some(name) => find_table_idx(name),
        None => -1,
    }
}

/// Internal helper for entity.rs: roll the death table for a mob, returning
/// rows [itemId, count, damage, potion].
pub fn roll_mob_loot(mob_type: i32, flags: i32, ctx: &Ctx, rng: &mut u64) -> Vec<[f64; 4]> {
    let mut out = Vec::new();
    let idx = entity_loot_table_for_mob(mob_type, flags);
    if idx >= 0 {
        roll_table_idx(idx as usize, ctx, rng, &mut out, 0);
    }
    out
}

#[no_mangle]
pub extern "C" fn entity_loot_roll(
    table_id: i32,
    ctx_ptr: *const f64,
    rng: *mut u64,
    drops: *mut f64,
    max_drops: usize,
    counts: *mut u32,
) -> i32 {
    if ctx_ptr.is_null() || rng.is_null() || counts.is_null() {
        return -1;
    }
    if table_id < 0 || table_id as usize >= TABLES.len() {
        unsafe { *counts = 0; }
        return 0;
    }
    let ctx_slice = unsafe { core::slice::from_raw_parts(ctx_ptr, 16) };
    let ctx = Ctx::from_slice(ctx_slice);
    let mut state = unsafe { *rng };
    let mut out = Vec::new();
    roll_table_idx(table_id as usize, &ctx, &mut state, &mut out, 0);
    unsafe { *rng = state; }
    let mut n = 0usize;
    if !drops.is_null() {
        for s in &out {
            if n >= max_drops {
                break;
            }
            unsafe {
                let p = drops.add(n * 4);
                *p = s[0];
                *p.add(1) = s[1];
                *p.add(2) = s[2];
                *p.add(3) = s[3];
            }
            n += 1;
        }
    } else {
        n = out.len();
    }
    unsafe { *counts = out.len() as u32; }
    n as i32
}
