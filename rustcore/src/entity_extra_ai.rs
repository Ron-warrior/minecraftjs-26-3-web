// Extra special-mob AI for MCJS 26.3 (Rust port of the remaining JS tick helpers).
//
// This module is the second half of the special-mob port.  The first half
// (entity_special.rs) owns creepers, slimes, ghasts, blazes, endermen, witches,
// skeletons, spiders, zombies, villagers, sheep, snow golems, iron golems and
// the passive-core helpers.  This file owns:
//
//   63 ender dragon, 64 wither, 65 bat, 68 guardian/elder guardian,
//   69 shulker (generic fallback), 90 pig (ridden steering),
//   95 wolf, 98 ocelot, 100/118/119 horse family (ridden steering),
//   101 rabbit (generic + hop marker), 104 phantom, 105/106/108 fish,
//   107 pufferfish, 109 dolphin, 112 polar bear, 114 evoker, 115 vex,
//   116 llama, 117 parrot.
//
// It is a pure Rust module with no third-party dependencies and no extern
// exports: entity.rs supplies a `Host` implementation (world probes, shared
// JavaRandom draws, event sink, spawn sink, entity-id counter) and calls
// `special_tick(...)`.
//
// `special_tick` returns true when it has fully simulated the mob this tick
// (JS early-`continue` helpers: dragon, wither, bat, ridden pig/horse,
// phantom, fish, puffer, dolphin, vex, parrot).  Returning false means the
// caller still runs the generic seek/wander + moveMob path after this side
// effect (guardian, wolf, ocelot, rabbit, bear, evoker, llama, shulker, and
// unridden pig/horse).  Creatures that are removed (void, daylight, life
// expiry) set M_DEAD = 1 and emit event 11 so the caller can clean up.
//
// Event codes follow out/entity-abi.md.  Sound event 17 carries the ABI codes
// 1..14 and the following extra codes used only by these helpers:
//   15 phantom flap, 16 phantom swoop, 17 puffer blow, 18 puffer sting,
//   19 dolphin jump, 20 evoker prepare_attack, 21 evoker prepare_wololo,
//   22 evoker prepare_summon, 23 evoker cast_spell, 24 vex charge,
//   25 vex hurt, 26 wither spawn, 27 wither shoot, 28 bat/parrot? reserved,
//   29 parrot imitate (ev[7] = mob type), 30 parrot ambient,
//   31 parrot fly, 32 horse dismount.
// Additional meta event 18 kinds used only here (ABI 0..11 remain):
//   12 wither armorT (meta20), 13 guardian beam target (meta17),
//   14 wolf flags (meta16), 15 wolf tail hp (meta18), 16 wolf collar (meta20),
//   17 ocelot flags/skin (meta16+18), 18 bear stand (meta16),
//   19 vex phase (meta16), 20 parrot flags/variant (meta16/19/22),
//   21 horse flags/variant/armor (meta16/19/20/22), 22 pig saddle (meta16),
//   23 shulker/other reserved, 24 puffer puff (meta16, same as ABI 6).
//
// Extras layout matches out/entity-abi.md stride 64.  Spare slots 45..63 are
// reused per type as noted below (types never overlap in the same row).

const M_ID: usize = 0;
const M_TYPE: usize = 1;
const M_X: usize = 2;
const M_Y: usize = 3;
const M_Z: usize = 4;
const M_YAW: usize = 5;
const M_VX: usize = 6;
const M_VY: usize = 7;
const M_VZ: usize = 8;
const M_HEALTH: usize = 9;
const M_AGE: usize = 10;
const M_ONGROUND: usize = 11;
const M_ATKCD: usize = 12;
const M_FUSE: usize = 13;
const M_WANDERT: usize = 14;
const M_WX: usize = 15;
const M_WZ: usize = 16;
const M_PANIC: usize = 17;
const M_ANGER: usize = 18;
const M_LOVE: usize = 19;
const M_COOL: usize = 20;
const M_BABY: usize = 21;
const M_SIZE: usize = 22;
const M_BURNT: usize = 24;
const M_LEAPCD: usize = 26;
const M_EGGT: usize = 27;
const M_DEAD: usize = 28;
const M_WITHER: usize = 29;
const M_TAME: usize = 30;
const M_PERSISTED: usize = 31;

// ABI extras 0..44
const X_FLAGS: usize = 0;
const X_TARGET: usize = 7;
const X_OWNER: usize = 8;
const X_BEAMCD: usize = 12;
const X_SPELLCD: usize = 13;
const X_LIFE: usize = 22;
const X_PHASE: usize = 23;
const X_SWOOPCD: usize = 24;
const X_HITCD: usize = 25;
const X_STRENGTH: usize = 26;
const X_COAT: usize = 27;
const X_VARIANT: usize = 28;
const X_ARMOR: usize = 29;
const X_MOIST: usize = 30;
const X_PUFF: usize = 31;
const X_PHANTOMSIZE: usize = 36;
const X_TEMPER: usize = 37;
const X_MAXTEMPER: usize = 38;
const X_SPITCD: usize = 43;
const X_SHOOTCD: usize = 44;

// Spare extras reused per type.
const X_BUCKT: usize = 45;      // horse buckT / pig boostT
const X_SIDE: usize = 46;       // parrot shoulder side (1 L, -1 R)
const X_FLYT: usize = 47;       // parrot flyT / bat timer
const X_WPX: usize = 48;
const X_WPY: usize = 49;
const X_WPZ: usize = 50;
const X_WPT: usize = 51;
const X_SWOOP: usize = 52;      // dragon swoop / parrot dancing
const X_AURACD: usize = 53;
const X_ATKCD2: usize = 54;     // wither contact cd / wolf hp sent / bear stand sent
const X_OUTT: usize = 55;       // fish out-of-water timer
const X_INFLATE: usize = 56;
const X_DEFLATET: usize = 57;
const X_STINGCD: usize = 58;
const X_FANGS_DX: usize = 59;
const X_FANGS_DZ: usize = 60;
const X_FANGS_T: usize = 61;
const X_ANCHORY: usize = 62;
const X_INIT: usize = 63;       // per-row init/waypoint-set flag
// 26.3 added-mob AI slots (same extras indices as entity-rows263.js MOBX 47..54;
// type-scoped reuse of the spare 45..63 block above).
const X_AI_STATE: usize = 47;
const X_AI_TIMER: usize = 48;
const X_AI_CD: usize = 49;
const X_AI_CD2: usize = 50;
const X_AI_VAR: usize = 51;
const X_AI_X: usize = 52;
const X_AI_Z: usize = 53;
const X_AI_ANGER: usize = 54;

// FLAGS bits (ABI)
const F_CHARGED: i32 = 1 << 0;
const F_SITTING: i32 = 1 << 1;
const F_SHEARED: i32 = 1 << 2;
const F_SADDLED: i32 = 1 << 3;
const F_ELDER: i32 = 1 << 4;
const F_TAME: i32 = 1 << 5;
const F_ANGRY: i32 = 1 << 6;
const F_NOCLIP: i32 = 1 << 7;
const F_SHOULDERED: i32 = 1 << 8;
const F_HASCHEST: i32 = 1 << 10;

// Event codes from out/entity-abi.md
const EV_DAMAGE_PLAYER: f64 = 1.0;
const EV_ADD_FX: f64 = 2.0;
const EV_FIREARROW: f64 = 4.0;
const EV_EXPLODE: f64 = 5.0;
const EV_DEATH: f64 = 11.0;
const EV_FIREBALL: f64 = 12.0;
const EV_TELEPORT: f64 = 13.0;
const EV_SET_BLOCK: f64 = 14.0;
const EV_HURT_MOB: f64 = 16.0;
const EV_SOUND: f64 = 17.0;
const EV_META: f64 = 18.0;

const SOUND_PHANTOM_FLAP: f64 = 33.0;
const SOUND_PHANTOM_SWOOP: f64 = 34.0;
const SOUND_PUFFER_BLOW: f64 = 17.0;
const SOUND_PUFFER_STING: f64 = 18.0;
const SOUND_DOLPHIN_JUMP: f64 = 19.0;
const SOUND_EVOKER_PREPARE_ATTACK: f64 = 20.0;
const SOUND_EVOKER_PREPARE_WOLOLO: f64 = 21.0;
const SOUND_EVOKER_PREPARE_SUMMON: f64 = 22.0;
const SOUND_EVOKER_CAST_SPELL: f64 = 23.0;
const SOUND_VEX_CHARGE: f64 = 24.0;
const SOUND_VEX_HURT: f64 = 25.0;
const SOUND_WITHER_SPAWN: f64 = 26.0;
const SOUND_WITHER_SHOOT: f64 = 27.0;
const SOUND_PARROT_IMITATE: f64 = 29.0;
const SOUND_PARROT_AMBIENT: f64 = 30.0;
const SOUND_PARROT_FLY: f64 = 31.0;
const SOUND_HORSE_DISMOUNT: f64 = 32.0;

const META_WITHER_ARMOR: f64 = 12.0;
const META_GUARDIAN_BEAM: f64 = 13.0;
const META_WOLF_FLAGS: f64 = 14.0;
const META_WOLF_HP: f64 = 15.0;
const META_WOLF_COLLAR: f64 = 16.0;
const META_OCELOT: f64 = 17.0;
const META_BEAR: f64 = 18.0;
const META_VEX: f64 = 19.0;
const META_PARROT: f64 = 20.0;
const META_HORSE: f64 = 21.0;
const META_PIG: f64 = 22.0;
const META_PUFFER: f64 = 6.0;

const PI: f64 = 3.14159265358979323846;

/// A read-only snapshot of another live mob for neighbour scans.
pub struct MobRef {
    pub id: f64,
    pub typ: i32,
    pub x: f64,
    pub y: f64,
    pub z: f64,
    pub health: f64,
    pub baby: f64,
    pub flags: f64,
    pub owner: f64,
    pub fleece: f64,
    pub shouldered: f64,
    pub variant: f64,
    pub size: f64,
    pub extra: [f64; 64],
}

/// Host services supplied by rustcore/src/entity.rs.
///
/// Only the first block of methods is required.  The rest have safe defaults;
/// entity.rs should override them where the live world exposes the answer.
pub trait Host {
    /// Legacy 16-bit block cell (`id << 4 | meta`) at integer block coords.
    fn block(&self, x: i32, y: i32, z: i32) -> i32;
    /// Solid collision test at world coordinates (floors x/y/z internally).
    fn solid(&self, x: f64, y: f64, z: f64) -> bool;
    /// Shared java.util.Random bound draw (same stream as Mob.rnd).
    fn rnd_int(&mut self, bound: u32) -> u32;
    /// Shared java.util.Random nextFloat().
    fn rnd_float(&mut self) -> f64;
    /// Push one 12-field event row (out/entity-abi.md §5).
    fn push_event(&mut self, ev: [f64; 12]);
    /// Spawn a new mob row + extras row (e.g. evoker vexes, splits).
    fn spawn_mob(&mut self, row: &[f64; 32], extra: &[f64; 64]);
    /// Server entity id counter (increments by one).
    fn next_eid(&mut self) -> f64;
    fn player_pos(&self) -> (f64, f64, f64);
    fn player_health(&self) -> f64;
    fn difficulty(&self) -> i32;
    fn dim(&self) -> i32;
    fn tick_n(&self) -> i32;

    // ---- optional environment probes (safe defaults) ----
    fn player_yaw(&self) -> f64 { 0.0 }
    fn player_pitch(&self) -> f64 { 0.0 }
    fn player_on_ground(&self) -> bool { true }
    fn player_sneaking(&self) -> bool { false }
    fn player_sleeping(&self) -> bool { false }
    fn player_game_mode(&self) -> i32 { 0 }
    fn player_riding_boat(&self) -> bool { false }
    fn player_riding_pig(&self, _mob_id: f64) -> bool { false }
    fn player_riding_horse(&self, _mob_id: f64) -> bool { false }
    fn player_fwd(&self) -> f64 { 0.0 }
    fn player_side(&self) -> f64 { 0.0 }
    fn player_just_jumped(&self) -> bool { false }
    fn player_hurt_since(&self) -> bool { false }
    fn no_harm(&self) -> bool { false }
    fn mob_griefing(&self) -> bool { true }
    fn sky_open(&self, _x: f64, _y: f64, _z: f64) -> bool { true }
    fn ground_y(&self, _x: i32, _z: i32, y: i32) -> i32 { y }
    fn solid_block_id(&self, id: i32) -> bool {
        id != 0 && id != 8 && id != 9 && id != 10 && id != 11
    }
    fn for_each_mob(&self, _f: &mut dyn FnMut(&MobRef)) {}
    fn mob_pos(&self, _id: f64) -> Option<(f64, f64, f64)> { None }
    fn mob_health(&self, _id: f64) -> f64 { 0.0 }
    fn mob_type(&self, _id: f64) -> i32 { 0 }
    fn has_crystal_near(&self, _x: f64, _y: f64, _z: f64, _r: f64) -> bool { false }
    fn nearest_tame_cat(&self, _x: f64, _z: f64, _r: f64) -> bool { false }
    fn juke_near(&self, _x: f64, _y: f64, _z: f64, _r: f64) -> bool { false }
    fn set_mob_fleece(&mut self, _id: f64, _fleece: f64) -> bool { false }
    // ---- added-mob (121..159) probes (safe defaults for standalone tests) ----
    fn in_water(&self, x: f64, y: f64, z: f64) -> bool {
        let id = self.block(x.floor() as i32, (y + 0.3).floor() as i32, z.floor() as i32) >> 4;
        id == 8 || id == 9 || id == 279
    }
    fn player_sprinting(&self) -> bool { false }
    fn player_wearing_gold(&self) -> bool { false }
    fn player_fish_held(&self) -> bool { false }
    fn player_riding_horse_263(&self, _mob_id: f64) -> bool { false }
    fn player_riding_strider(&self, _mob_id: f64) -> bool { false }
    fn player_steered(&self) -> bool { false }
    fn incoming_projectile(&self, _x: f64, _z: f64, _r: f64) -> Option<(f64, f64)> { None }
}

#[inline(always)]
fn hypot2(x: f64, y: f64) -> f64 {
    (x * x + y * y).sqrt()
}

#[inline(always)]
fn hypot3(x: f64, y: f64, z: f64) -> f64 {
    (x * x + y * y + z * z).sqrt()
}

#[inline(always)]
fn yaw_of(dx: f64, dz: f64) -> f64 {
    (-dx).atan2(dz) * 180.0 / PI
}

#[inline(always)]
fn flag(x: &[f64; 64], bit: i32) -> bool {
    (x[X_FLAGS] as i32 & bit) != 0
}

#[inline(always)]
fn set_flag(x: &mut [f64; 64], bit: i32, on: bool) {
    let f = x[X_FLAGS] as i32;
    let nf = if on { f | bit } else { f & !bit };
    x[X_FLAGS] = nf as f64;
}

#[inline(always)]
fn is_tame(m: &[f64; 32], x: &[f64; 64]) -> bool {
    flag(x, F_TAME) || m[M_TAME] != 0.0
}

fn push_sound(host: &mut dyn Host, code: f64, x: f64, y: f64, z: f64, vol: f64, pitch: f64, extra: f64) {
    host.push_event([EV_SOUND, code, x, y, z, vol, pitch, extra, 0.0, 0.0, 0.0, 0.0]);
}

fn push_meta(host: &mut dyn Host, id: f64, kind: f64, value: f64) {
    host.push_event([EV_META, id, kind, value, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0]);
}

fn push_death(host: &mut dyn Host, m: &mut [f64; 32], flags: f64, killed_by_player: bool) {
    m[M_DEAD] = 1.0;
    host.push_event([
        EV_DEATH,
        m[M_ID],
        m[M_TYPE],
        m[M_X],
        m[M_Y],
        m[M_Z],
        flags,
        if killed_by_player { 1.0 } else { 0.0 },
        0.0, 0.0, 0.0, 0.0,
    ]);
}

fn damage_player(host: &mut dyn Host, m: &[f64; 32], amount: f64) {
    host.push_event([EV_DAMAGE_PLAYER, amount, m[M_ID], 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0]);
}

fn teleport_mob(host: &mut dyn Host, m: &[f64; 32]) {
    host.push_event([
        EV_TELEPORT, m[M_ID], m[M_X], m[M_Y], m[M_Z],
        0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0,
    ]);
}

fn fire_at(host: &mut dyn Host, m: &[f64; 32], px: f64, py: f64, pz: f64, power: f64, kind: f64, sound_code: f64) {
    let dx = px - m[M_X];
    let dy = (py + 1.2) - (m[M_Y] + 1.5);
    let dz = pz - m[M_Z];
    let d = hypot3(dx, dy, dz);
    let d = if d == 0.0 { 1.0 } else { d };
    let sp = if kind == 2.0 { 1.2 } else { 1.0 };
    let x = m[M_X];
    let y = m[M_Y] + 1.5;
    let z = m[M_Z];
    host.push_event([
        EV_FIREBALL, x, y, z,
        dx / d * sp, dy / d * sp, dz / d * sp,
        power, m[M_ID], kind, 0.0, 0.0,
    ]);
    push_sound(host, sound_code, x, y, z, 1.0, 1.0, 0.0);
}

/// Faithful port of Mobs.moveMob for helpers that fly/walk themselves.
/// Returns true when the mob fell out of the world and was marked dead.
fn move_mob(host: &mut dyn Host, m: &mut [f64; 32]) -> bool {
    let ty = m[M_TYPE] as i32;
    m[M_VY] = (-3.0f64).max(m[M_VY] - 0.08);
    let cell = host.block(
        m[M_X].floor() as i32,
        (m[M_Y] + 0.3).floor() as i32,
        m[M_Z].floor() as i32,
    );
    if (cell >> 4) == 279 {
        if cell & 1 != 0 {
            m[M_VY] = (-0.9f64).max(m[M_VY] - 0.04);
        } else {
            m[M_VY] = 1.8f64.min(m[M_VY] + 0.7);
        }
    }
    let w = 0.3f64;
    let h = if ty == 59 {
        0.5
    } else if ty == 52 || ty == 93 {
        1.0
    } else {
        1.7
    };
    let grounded = m[M_ONGROUND] != 0.0;
    m[M_ONGROUND] = 0.0;
    let climb = ty == 52 || ty == 59;

    // X pass
    {
        let nx = m[M_X] + m[M_VX];
        let ny = m[M_Y];
        let nz = m[M_Z];
        let xs = [(nx - w).floor() as i32, (nx + w).floor() as i32];
        let ys = [ny.floor() as i32, (ny + h - 0.2).floor() as i32];
        let zs = [(nz - w).floor() as i32, (nz + w).floor() as i32];
        let mut hit = false;
        'outer: for cx in xs {
            for cy in ys {
                for cz in zs {
                    if host.solid(cx as f64 + 0.5, cy as f64 + 0.5, cz as f64 + 0.5) {
                        hit = true;
                        break 'outer;
                    }
                }
            }
        }
        if hit {
            if climb {
                m[M_VY] = m[M_VY].max(0.25);
            } else {
                if grounded && ty != 94 && !host.solid(m[M_X], m[M_Y] + 1.6, m[M_Z]) {
                    m[M_VY] = 0.42;
                }
                m[M_VX] = 0.0;
                m[M_VZ] = 0.0;
            }
        } else {
            m[M_X] = nx;
        }
    }
    // Z pass
    {
        let nx = m[M_X];
        let ny = m[M_Y];
        let nz = m[M_Z] + m[M_VZ];
        let xs = [(nx - w).floor() as i32, (nx + w).floor() as i32];
        let ys = [ny.floor() as i32, (ny + h - 0.2).floor() as i32];
        let zs = [(nz - w).floor() as i32, (nz + w).floor() as i32];
        let mut hit = false;
        'outer: for cx in xs {
            for cy in ys {
                for cz in zs {
                    if host.solid(cx as f64 + 0.5, cy as f64 + 0.5, cz as f64 + 0.5) {
                        hit = true;
                        break 'outer;
                    }
                }
            }
        }
        if hit {
            if climb {
                m[M_VY] = m[M_VY].max(0.25);
            } else {
                if grounded && ty != 94 && !host.solid(m[M_X], m[M_Y] + 1.6, m[M_Z]) {
                    m[M_VY] = 0.42;
                }
                m[M_VX] = 0.0;
                m[M_VZ] = 0.0;
            }
        } else {
            m[M_Z] = nz;
        }
    }
    // Y pass
    {
        let nx = m[M_X];
        let ny = m[M_Y] + m[M_VY];
        let nz = m[M_Z];
        let xs = [(nx - w).floor() as i32, (nx + w).floor() as i32];
        let ys = [ny.floor() as i32, (ny + h - 0.2).floor() as i32];
        let zs = [(nz - w).floor() as i32, (nz + w).floor() as i32];
        let mut hit = false;
        'outer: for cx in xs {
            for cy in ys {
                for cz in zs {
                    if host.solid(cx as f64 + 0.5, cy as f64 + 0.5, cz as f64 + 0.5) {
                        hit = true;
                        break 'outer;
                    }
                }
            }
        }
        if hit {
            if m[M_VY] < 0.0 {
                m[M_ONGROUND] = 1.0;
            }
            m[M_VY] = 0.0;
        } else {
            m[M_Y] = ny;
        }
    }
    m[M_VX] *= 0.8;
    m[M_VZ] *= 0.8;
    if m[M_Y] < -64.0 {
        push_death(host, m, 2.0, false); // bit1 void
        return true;
    }
    false
}

fn in_water_cell(host: &dyn Host, m: &[f64; 32]) -> bool {
    let id = host.block(
        m[M_X].floor() as i32,
        (m[M_Y] + 0.3).floor() as i32,
        m[M_Z].floor() as i32,
    ) >> 4;
    id == 8 || id == 9 || id == 279
}

fn difficulty_mul(diff: i32) -> f64 {
    match diff {
        0 => 0.0,
        1 => 0.5,
        3 => 1.5,
        _ => 1.0,
    }
}

// ---- 63 ender dragon -------------------------------------------------------

fn dragon_tick(host: &mut dyn Host, m: &mut [f64; 32], x: &mut [f64; 64], px: f64, py: f64, pz: f64) -> bool {
    let mut wp_t = x[X_WPT] - 1.0;
    x[X_WPT] = wp_t;
    let have_wp = x[X_INIT] != 0.0;
    if !have_wp || wp_t <= 0.0 {
        if host.player_health() > 0.0 && !host.no_harm() && host.rnd_float() < 0.3 {
            x[X_WPX] = px;
            x[X_WPY] = py + 1.0;
            x[X_WPZ] = pz;
            wp_t = 200.0;
            x[X_WPT] = wp_t;
            x[X_SWOOP] = 1.0;
        } else {
            let a = host.rnd_float() * PI * 2.0;
            x[X_WPX] = a.cos() * 28.0;
            x[X_WPY] = 72.0 + host.rnd_float() * 14.0;
            x[X_WPZ] = a.sin() * 28.0;
            wp_t = 300.0;
            x[X_WPT] = wp_t;
            x[X_SWOOP] = 0.0;
        }
        x[X_INIT] = 1.0;
    }
    let dx = x[X_WPX] - m[M_X];
    let dy = x[X_WPY] - m[M_Y];
    let dz = x[X_WPZ] - m[M_Z];
    let d = hypot3(dx, dy, dz);
    let d = if d == 0.0 { 1.0 } else { d };
    let sp = if x[X_SWOOP] != 0.0 { 0.9 } else { 0.55 };
    m[M_VX] += (dx / d * sp - m[M_VX]) * 0.08;
    m[M_VY] += (dy / d * sp - m[M_VY]) * 0.08;
    m[M_VZ] += (dz / d * sp - m[M_VZ]) * 0.08;
    m[M_X] += m[M_VX];
    m[M_Y] += m[M_VY];
    m[M_Z] += m[M_VZ];
    if hypot2(m[M_X], m[M_Z]) > 150.0 {
        m[M_X] *= 0.9;
        m[M_Z] *= 0.9;
    }
    m[M_YAW] = yaw_of(m[M_VX], m[M_VZ]);
    // smash soft blocks in the flight path (no drops)
    let bx0 = m[M_X].floor() as i32;
    let by0 = m[M_Y].floor() as i32;
    let bz0 = m[M_Z].floor() as i32;
    for bx in -1..=1 {
        for by in -1..=2 {
            for bz in -1..=1 {
                let wx = bx0 + bx;
                let wy = by0 + by;
                let wz = bz0 + bz;
                let bid = host.block(wx, wy, wz) >> 4;
                if bid != 0
                    && bid != 7
                    && bid != 49
                    && bid != 121
                    && bid != 90
                    && bid != 119
                    && bid != 120
                {
                    host.push_event([EV_SET_BLOCK, wx as f64, wy as f64, wz as f64, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0]);
                }
            }
        }
    }
    let dpx = px - m[M_X];
    let dpz = pz - m[M_Z];
    let dist = hypot2(dpx, dpz);
    if dist < 4.0 && host.player_health() > 0.0 && !host.no_harm() {
        let old = m[M_ATKCD];
        m[M_ATKCD] = old - 1.0;
        if old <= 0.0 {
            m[M_ATKCD] = 20.0;
            let mul = difficulty_mul(host.difficulty());
            damage_player(host, m, 10.0 * mul);
        }
    }
    if host.tick_n() % 20 == 0 && m[M_HEALTH] < 200.0 && host.has_crystal_near(m[M_X], m[M_Y], m[M_Z], 32.0) {
        m[M_HEALTH] = 200.0f64.min(m[M_HEALTH] + 1.0);
    }
    true
}

// ---- 64 wither -------------------------------------------------------------

fn wither_tick(host: &mut dyn Host, m: &mut [f64; 32], x: &mut [f64; 64], px: f64, py: f64, pz: f64) -> bool {
    if x[X_INIT] == 0.0 {
        // armorT lives in slot 45 for wither rows; JS server sets 220 on spawn.
        // If the bridge did not set it we treat it as already grown (0).
        x[X_INIT] = 1.0;
    }
    let armor_t = x[X_BUCKT];
    if armor_t > 0.0 {
        let at = armor_t - 1.0;
        x[X_BUCKT] = at;
        push_meta(host, m[M_ID], META_WITHER_ARMOR, at);
        if at <= 0.0 {
            if host.mob_griefing() {
                host.push_event([EV_EXPLODE, m[M_X], m[M_Y], m[M_Z], 7.0, m[M_ID], 0.0, 0.0, 0.0, 0.0, 0.0, 0.0]);
            } else {
                host.push_event([EV_EXPLODE, m[M_X], m[M_Y], m[M_Z], 7.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0]);
            }
            push_sound(host, SOUND_WITHER_SPAWN, m[M_X], m[M_Y], m[M_Z], 1.0, 1.0, 0.0);
        }
        return true;
    }
    if host.tick_n() % 20 == 0 && m[M_HEALTH] < 300.0 {
        m[M_HEALTH] = 300.0f64.min(m[M_HEALTH] + 1.0);
    }
    let mut wp_t = x[X_WPT] - 1.0;
    x[X_WPT] = wp_t;
    let have_wp = x[X_INIT] != 0.0;
    let dw = if have_wp {
        hypot3(x[X_WPX] - m[M_X], x[X_WPY] - m[M_Y], x[X_WPZ] - m[M_Z])
    } else {
        99.0
    };
    if !have_wp || wp_t <= 0.0 || dw < 3.0 {
        let a = host.rnd_float() * PI * 2.0;
        let r = 6.0 + host.rnd_float() * 10.0;
        let pyv = host.player_pos().1;
        x[X_WPX] = px + a.cos() * r;
        x[X_WPY] = pyv + 4.0 + host.rnd_float() * 4.0;
        x[X_WPZ] = pz + a.sin() * r;
        x[X_WPT] = 100.0;
        x[X_INIT] = 1.0;
    }
    let dx = x[X_WPX] - m[M_X];
    let dy = x[X_WPY] - m[M_Y];
    let dz = x[X_WPZ] - m[M_Z];
    let d = hypot3(dx, dy, dz);
    let d = if d == 0.0 { 1.0 } else { d };
    let sp = 0.5;
    m[M_VX] += (dx / d * sp - m[M_VX]) * 0.08;
    m[M_VY] += (dy / d * sp - m[M_VY]) * 0.08;
    m[M_VZ] += (dz / d * sp - m[M_VZ]) * 0.08;
    let nx = m[M_X] + m[M_VX];
    let ny = m[M_Y] + m[M_VY];
    let nz = m[M_Z] + m[M_VZ];
    if host.solid(nx, ny, nz) {
        x[X_WPT] = 0.0;
        m[M_VX] = 0.0;
        m[M_VY] = 0.0;
        m[M_VZ] = 0.0;
    } else {
        m[M_X] = nx;
        m[M_Y] = ny;
        m[M_Z] = nz;
    }
    m[M_YAW] = yaw_of(px - m[M_X], pz - m[M_Z]);
    if host.mob_griefing() {
        let bx0 = m[M_X].floor() as i32;
        let by0 = m[M_Y].floor() as i32;
        let bz0 = m[M_Z].floor() as i32;
        for bx in -1..=1 {
            for by in -1..=2 {
                for bz in -1..=1 {
                    let wx = bx0 + bx;
                    let wy = by0 + by;
                    let wz = bz0 + bz;
                    let bid = host.block(wx, wy, wz) >> 4;
                    if bid != 0
                        && bid != 7
                        && bid != 90
                        && bid != 119
                        && bid != 120
                        && bid != 137
                        && bid != 52
                    {
                        host.push_event([EV_SET_BLOCK, wx as f64, wy as f64, wz as f64, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0]);
                    }
                }
            }
        }
    }
    let dist = hypot2(px - m[M_X], pz - m[M_Z]);
    if dist < 3.0 && host.player_health() > 0.0 && !host.no_harm() && x[X_ATKCD2] <= 0.0 {
        x[X_ATKCD2] = 20.0;
        let dm = difficulty_mul(host.difficulty());
        damage_player(host, m, 8.0 * dm);
    } else if x[X_ATKCD2] > 0.0 {
        x[X_ATKCD2] -= 1.0;
    }
    if m[M_ATKCD] > 0.0 {
        m[M_ATKCD] -= 1.0;
    } else if dist < 48.0 && dist > 2.0 && m[M_HEALTH] > 0.0 && host.player_health() > 0.0 && !host.no_harm() {
        m[M_ATKCD] = 40.0;
        fire_at(host, m, px, py, pz, 1.0, 2.0, SOUND_WITHER_SHOOT);
    }
    true
}

// ---- 65 bat ----------------------------------------------------------------

fn bat_tick(host: &mut dyn Host, m: &mut [f64; 32], x: &mut [f64; 64]) -> bool {
    let have = x[X_INIT] != 0.0;
    x[X_WPT] -= 1.0;
    let d_wp = if have {
        hypot3(x[X_WPX] - m[M_X], x[X_WPY] - m[M_Y], x[X_WPZ] - m[M_Z])
    } else {
        99.0
    };
    if !have || d_wp < 1.0 || x[X_WPT] <= 0.0 {
        x[X_WPX] = m[M_X] + (host.rnd_float() - 0.5) * 10.0;
        x[X_WPY] = m[M_Y] + (host.rnd_float() - 0.5) * 4.0;
        x[X_WPZ] = m[M_Z] + (host.rnd_float() - 0.5) * 10.0;
        x[X_WPT] = 60.0 + host.rnd_int(60) as f64;
        x[X_INIT] = 1.0;
    }
    let dx = x[X_WPX] - m[M_X];
    let dy = x[X_WPY] - m[M_Y];
    let dz = x[X_WPZ] - m[M_Z];
    let d = hypot3(dx, dy, dz);
    let d = if d == 0.0 { 1.0 } else { d };
    let sp = 0.3;
    m[M_VX] = dx / d * sp;
    m[M_VZ] = dz / d * sp;
    m[M_VY] = (-0.2f64).max(0.2f64.min(dy / d * sp));
    m[M_YAW] = yaw_of(dx, dz);
    let _ = move_mob(host, m);
    true
}

// ---- 68 guardian / elder guardian ------------------------------------------

fn guardian_tick(host: &mut dyn Host, m: &mut [f64; 32], x: &mut [f64; 64], px: f64, pz: f64) -> bool {
    if x[X_INIT] == 0.0 {
        x[X_BEAMCD] = -10.0;
        x[X_AURACD] = 0.0;
        x[X_OUTT] = -1.0; // beamT sentinel (-1 = unset)
        x[X_INIT] = 1.0;
    }
    let dist = hypot2(px - m[M_X], pz - m[M_Z]);
    let elder = flag(x, F_ELDER);
    let in_range = dist < 16.0 && host.player_health() > 0.0 && !host.no_harm();
    let foe = in_range && (elder || dist > 3.0);
    let ck = if elder { 60.0 } else { 80.0 };
    if !foe {
        x[X_BEAMCD] = -10.0;
    } else {
        x[X_BEAMCD] += 1.0;
    }
    let tgt = if foe && x[X_BEAMCD] >= 0.0 { 1.0 } else { 0.0 };
    if tgt != x[X_OUTT] {
        x[X_OUTT] = tgt;
        push_meta(host, m[M_ID], META_GUARDIAN_BEAM, tgt);
    }
    if elder
        && dist < 50.0
        && host.dim() == 0
        && host.player_health() > 0.0
        && !host.no_harm()
        && x[X_AURACD] <= host.tick_n() as f64
    {
        x[X_AURACD] = host.tick_n() as f64 + 1200.0;
        host.push_event([EV_ADD_FX, 4.0, 6000.0, 2.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0]);
    }
    if !foe {
        return false;
    }
    if x[X_BEAMCD] >= ck {
        x[X_BEAMCD] = -10.0;
        let mut f = 1.0;
        if host.difficulty() == 3 {
            f += 2.0;
        }
        if elder {
            f += 2.0;
        }
        damage_player(host, m, f);
        damage_player(host, m, if elder { 8.0 } else { 6.0 });
    }
    false
}

// ---- 90 pig / 100 horse family (ridden steering) ---------------------------

fn pig_tick(host: &mut dyn Host, m: &mut [f64; 32], x: &mut [f64; 64]) -> bool {
    if !host.player_riding_pig(m[M_ID]) {
        return false;
    }
    if x[X_BUCKT] > 0.0 {
        x[X_BUCKT] -= 1.0;
    }
    let fwd = host.player_fwd();
    let side = host.player_side();
    let a = host.player_yaw() * PI / 180.0;
    let sp = (if x[X_BUCKT] > 0.0 { 0.4 } else { 0.2 }) * fwd;
    let st = 0.15 * side;
    m[M_VX] = -a.sin() * sp + a.cos() * st;
    m[M_VZ] = a.cos() * sp + a.sin() * st;
    m[M_YAW] = host.player_yaw();
    let _ = move_mob(host, m);
    true
}

fn horse_tick(host: &mut dyn Host, m: &mut [f64; 32], x: &mut [f64; 64]) -> bool {
    if x[X_BUCKT] > 0.0 {
        x[X_BUCKT] -= 1.0;
        if x[X_BUCKT] <= 0.0 && !is_tame(m, x) {
            push_sound(host, SOUND_HORSE_DISMOUNT, m[M_X], m[M_Y], m[M_Z], 1.0, 1.0, 0.0);
        }
    }
    if !host.player_riding_horse(m[M_ID]) {
        return false;
    }
    if is_tame(m, x) && flag(x, F_SADDLED) {
        let fwd = host.player_fwd();
        let side = host.player_side();
        let a = host.player_yaw() * PI / 180.0;
        let sp = 0.25 * fwd;
        let st = 0.2 * side;
        m[M_VX] = -a.sin() * sp + a.cos() * st;
        m[M_VZ] = a.cos() * sp + a.sin() * st;
        m[M_YAW] = host.player_yaw();
    } else {
        m[M_VX] *= 0.8;
        m[M_VZ] *= 0.8;
    }
    let _ = move_mob(host, m);
    true
}

// ---- 95 wolf ---------------------------------------------------------------

fn wolf_tick(host: &mut dyn Host, m: &mut [f64; 32], x: &mut [f64; 64], px: f64, pz: f64) -> bool {
    let hp_now = ((m[M_HEALTH] - 0.000001).ceil()).max(1.0);
    if x[X_ATKCD2] != hp_now {
        x[X_ATKCD2] = hp_now;
        push_meta(host, m[M_ID], META_WOLF_HP, hp_now);
    }
    let sitting = flag(x, F_SITTING);
    if sitting {
        m[M_WX] = 0.0;
        m[M_WZ] = 0.0;
        m[M_VX] = 0.0;
        m[M_VZ] = 0.0;
        m[M_WANDERT] = 10.0;
    }
    if !is_tame(m, x) || sitting {
        return false;
    }
    let target_alive = x[X_TARGET] != 0.0 && host.mob_health(x[X_TARGET]) > 0.0;
    let dist = hypot2(px - m[M_X], pz - m[M_Z]);
    if !target_alive && dist > 3.0 {
        x[X_TARGET] = 0.0;
        let dx = px - m[M_X];
        let dz = pz - m[M_Z];
        let d = hypot2(dx, dz);
        let d = if d == 0.0 { 1.0 } else { d };
        if dist > 24.0 {
            m[M_X] = px + 1.0;
            m[M_Z] = pz + 1.0;
            m[M_Y] = host.player_pos().1;
            m[M_VX] = 0.0;
            m[M_VY] = 0.0;
            m[M_VZ] = 0.0;
            teleport_mob(host, m);
        } else {
            m[M_WX] = dx / d;
            m[M_WZ] = dz / d;
            m[M_WANDERT] = 10.0;
        }
    }
    false
}

// ---- 98 ocelot / cat -------------------------------------------------------

fn ocelot_tick(host: &mut dyn Host, m: &mut [f64; 32], x: &mut [f64; 64], px: f64, py: f64, pz: f64) -> bool {
    let sitting = flag(x, F_SITTING);
    if sitting {
        m[M_WX] = 0.0;
        m[M_WZ] = 0.0;
        m[M_VX] = 0.0;
        m[M_VZ] = 0.0;
        m[M_WANDERT] = 10.0;
    }
    let dist = hypot2(px - m[M_X], pz - m[M_Z]);
    if !is_tame(m, x) {
        let scare = if host.player_sneaking() { 4.0 } else { 10.0 };
        if dist < scare && (py - m[M_Y]).abs() < 4.0 {
            let ax = m[M_X] - px;
            let az = m[M_Z] - pz;
            let ad = hypot2(ax, az);
            let ad = if ad == 0.0 { 1.0 } else { ad };
            m[M_WX] = ax / ad * 2.0;
            m[M_WZ] = az / ad * 2.0;
            m[M_WANDERT] = 10.0;
            m[M_PANIC] = m[M_PANIC].max(10.0);
            return false;
        }
        // hunt nearest chicken (93) or rabbit (101) within 10
        let mut best: Option<(f64, f64, f64, f64)> = None; // id,x,y,z
        let mut bd = 10.0;
        host.for_each_mob(&mut |o| {
            if (o.typ != 93 && o.typ != 101) || o.health <= 0.0 {
                return;
            }
            let d = hypot2(o.x - m[M_X], o.z - m[M_Z]);
            if d < bd {
                bd = d;
                best = Some((o.id, o.x, o.y, o.z));
            }
        });
        if let Some((bid, bx, _by, bz)) = best {
            let hx = bx - m[M_X];
            let hz = bz - m[M_Z];
            let hd = hypot2(hx, hz);
            let hd = if hd == 0.0 { 1.0 } else { hd };
            m[M_YAW] = yaw_of(hx, hz);
            if hd < 1.9 {
                let old = m[M_ATKCD];
                m[M_ATKCD] = old - 1.0;
                if old <= 0.0 {
                    m[M_ATKCD] = 20.0;
                    host.push_event([EV_HURT_MOB, bid, 3.0, m[M_ID], 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0]);
                }
            } else {
                m[M_WX] = hx / hd * 2.0;
                m[M_WZ] = hz / hd * 2.0;
                m[M_WANDERT] = 10.0;
            }
        }
        return false;
    }
    if sitting {
        return false;
    }
    if x[X_TARGET] != 0.0 && host.mob_health(x[X_TARGET]) <= 0.0 {
        x[X_TARGET] = 0.0;
    }
    if dist > 3.0 {
        let dx = px - m[M_X];
        let dz = pz - m[M_Z];
        let d = hypot2(dx, dz);
        let d = if d == 0.0 { 1.0 } else { d };
        if dist > 24.0 {
            m[M_X] = px + 1.0;
            m[M_Z] = pz + 1.0;
            m[M_Y] = py;
            m[M_VX] = 0.0;
            m[M_VY] = 0.0;
            m[M_VZ] = 0.0;
            teleport_mob(host, m);
        } else {
            m[M_WX] = dx / d;
            m[M_WZ] = dz / d;
            m[M_WANDERT] = 10.0;
        }
    }
    false
}

// ---- 104 phantom -----------------------------------------------------------

fn phantom_tick(host: &mut dyn Host, m: &mut [f64; 32], x: &mut [f64; 64], px: f64, py: f64, pz: f64, night: bool, dist: f64) -> bool {
    if x[X_INIT] == 0.0 {
        x[X_INIT] = 1.0;
        x[X_ANCHORY] = m[M_Y];
        x[X_WPX] = m[M_X]; // anchor x (reuses home x slot)
        x[X_WPZ] = m[M_Z]; // anchor z
        x[X_WPY] = m[M_Y];
        x[X_SWOOPCD] = 60.0 + host.rnd_int(80) as f64;
        x[X_HITCD] = 0.0;
        x[X_PHASE] = 0.0;
    }
    if !night && m[M_Y] > 60.0 && host.sky_open(m[M_X], m[M_Y], m[M_Z]) {
        m[M_HEALTH] -= 0.5;
        if m[M_HEALTH] <= 0.0 {
            push_death(host, m, 8.0, false); // bit3 daylight
            return true;
        }
    }
    if (host.tick_n() as f64 + m[M_ID]) as i64 % 25 == 0 {
        push_sound(host, SOUND_PHANTOM_FLAP, m[M_X], m[M_Y], m[M_Z], 1.0, 1.0, 0.0);
    }
    let cat = host.nearest_tame_cat(m[M_X], m[M_Z], 16.0);
    x[X_SWOOPCD] = (x[X_SWOOPCD] - 1.0).max(0.0);
    let (mut tx, mut ty, mut tz, sp);
    if !cat && host.player_health() > 0.0 && !host.no_harm() && (x[X_PHASE] == 1.0 || (x[X_SWOOPCD] <= 0.0 && dist < 64.0)) {
        if x[X_PHASE] != 1.0 {
            x[X_PHASE] = 1.0;
            push_sound(host, SOUND_PHANTOM_SWOOP, m[M_X], m[M_Y], m[M_Z], 1.0, 1.0, 0.0);
        }
        tx = px;
        ty = py + 1.0;
        tz = pz;
        sp = 0.7;
        let d2 = (tx - m[M_X]) * (tx - m[M_X]) + (tz - m[M_Z]) * (tz - m[M_Z]);
        if d2 <= 4.0 && (ty - m[M_Y]).abs() < 2.5 && x[X_HITCD] <= 0.0 {
            x[X_HITCD] = 20.0;
            damage_player(host, m, 6.0 + x[X_PHANTOMSIZE]);
            x[X_PHASE] = 0.0;
            x[X_SWOOPCD] = 100.0 + host.rnd_int(100) as f64;
        }
    } else {
        if x[X_PHASE] != 0.0 {
            x[X_PHASE] = 0.0;
            x[X_SWOOPCD] = x[X_SWOOPCD].max(40.0);
        }
        let t = (host.tick_n() as f64 + m[M_ID]) * 0.03;
        tx = x[X_WPX] + t.cos() * 10.0;
        ty = x[X_ANCHORY];
        tz = x[X_WPZ] + t.sin() * 10.0;
        sp = 0.45;
    }
    if x[X_HITCD] > 0.0 {
        x[X_HITCD] -= 1.0;
    }
    let dx = tx - m[M_X];
    let dy = ty - m[M_Y];
    let dz = tz - m[M_Z];
    let d = hypot3(dx, dy, dz);
    let d = if d == 0.0 { 1.0 } else { d };
    m[M_VX] += (dx / d * sp - m[M_VX]) * 0.08;
    m[M_VY] += (dy / d * sp - m[M_VY]) * 0.08;
    m[M_VZ] += (dz / d * sp - m[M_VZ]) * 0.08;
    let nx = m[M_X] + m[M_VX];
    let ny = m[M_Y] + m[M_VY];
    let nz = m[M_Z] + m[M_VZ];
    if host.solid(nx, ny, nz) {
        m[M_VX] = 0.0;
        m[M_VY] = 0.0;
        m[M_VZ] = 0.0;
        if x[X_PHASE] == 1.0 {
            x[X_PHASE] = 0.0;
            x[X_SWOOPCD] = 60.0;
        }
    } else {
        m[M_X] = nx;
        m[M_Y] = ny;
        m[M_Z] = nz;
    }
    m[M_YAW] = yaw_of(m[M_VX], m[M_VZ]);
    true
}

// ---- 105/106/108 fish, 107 puffer, 109 dolphin -----------------------------

fn fish_swim(host: &mut dyn Host, m: &mut [f64; 32], x: &mut [f64; 64], sp: f64) {
    let have = x[X_INIT] != 0.0;
    x[X_WPT] -= 1.0;
    let dw = if have {
        hypot3(x[X_WPX] - m[M_X], x[X_WPY] - m[M_Y], x[X_WPZ] - m[M_Z])
    } else {
        99.0
    };
    if !have || x[X_WPT] <= 0.0 || dw < 1.0 {
        let a = host.rnd_float() * PI * 2.0;
        let r = 2.0 + host.rnd_float() * 6.0;
        x[X_WPX] = m[M_X] + a.cos() * r;
        x[X_WPY] = m[M_Y] + (host.rnd_float() * 4.0 - 2.0);
        x[X_WPZ] = m[M_Z] + a.sin() * r;
        x[X_WPT] = 60.0 + host.rnd_int(80) as f64;
        x[X_INIT] = 1.0;
    }
    let wid = host.block(x[X_WPX].floor() as i32, x[X_WPY].floor() as i32, x[X_WPZ].floor() as i32) >> 4;
    if wid != 8 && wid != 9 && wid != 279 {
        x[X_WPY] = m[M_Y];
        x[X_WPT] = 0.0;
    }
    let dx = x[X_WPX] - m[M_X];
    let dy = x[X_WPY] - m[M_Y];
    let dz = x[X_WPZ] - m[M_Z];
    let d = hypot3(dx, dy, dz);
    let d = if d == 0.0 { 1.0 } else { d };
    m[M_VX] += (dx / d * sp - m[M_VX]) * 0.1;
    m[M_VY] += (dy / d * sp - m[M_VY]) * 0.1;
    m[M_VZ] += (dz / d * sp - m[M_VZ]) * 0.1;
    let nx = m[M_X] + m[M_VX];
    let ny = m[M_Y] + m[M_VY];
    let nz = m[M_Z] + m[M_VZ];
    if host.solid(nx, ny, nz) {
        x[X_WPT] = 0.0;
        m[M_VX] = 0.0;
        m[M_VY] = 0.0;
        m[M_VZ] = 0.0;
    } else {
        m[M_X] = nx;
        m[M_Y] = ny;
        m[M_Z] = nz;
    }
    if hypot2(m[M_VX], m[M_VZ]) > 0.05 {
        m[M_YAW] = yaw_of(m[M_VX], m[M_VZ]);
    }
}

fn fish_flop(host: &mut dyn Host, m: &mut [f64; 32], x: &mut [f64; 64]) -> bool {
    x[X_OUTT] += 1.0;
    let _ = move_mob(host, m);
    let tn = host.tick_n() as f64 + m[M_ID];
    if m[M_ONGROUND] != 0.0 && (tn as i64 % 10) == 0 {
        m[M_VY] = 0.4;
        let a = host.rnd_float() * PI * 2.0;
        m[M_VX] = a.cos() * 0.2;
        m[M_VZ] = a.sin() * 0.2;
        m[M_YAW] = host.rnd_float() * 360.0;
    }
    if x[X_OUTT] > 200.0 && (tn as i64 % 20) == 0 {
        m[M_HEALTH] -= 1.0;
        if m[M_HEALTH] <= 0.0 {
            push_death(host, m, 0.0, false);
            return true;
        }
    }
    false
}

fn fish_tick(host: &mut dyn Host, m: &mut [f64; 32], x: &mut [f64; 64]) -> bool {
    if in_water_cell(host, m) {
        x[X_OUTT] = 0.0;
        let sp = match m[M_TYPE] as i32 {
            105 | 106 | 108 => 0.15,
            _ => 0.15,
        };
        fish_swim(host, m, x, sp);
    } else if fish_flop(host, m, x) {
        return true;
    }
    false
}

fn puffer_tick(host: &mut dyn Host, m: &mut [f64; 32], x: &mut [f64; 64], px: f64, py: f64, pz: f64, dist: f64) -> bool {
    fish_tick(host, m, x);
    if m[M_DEAD] != 0.0 {
        return true;
    }
    let near = dist < 2.0 && host.player_health() > 0.0;
    if near {
        x[X_INFLATE] += 1.0;
    } else {
        x[X_INFLATE] = (x[X_INFLATE] - 1.0).max(0.0);
    }
    if x[X_INFLATE] > 0.0 && x[X_PUFF] == 0.0 {
        x[X_PUFF] = 1.0;
        push_meta(host, m[M_ID], META_PUFFER, 1.0);
    }
    if x[X_INFLATE] > 40.0 && x[X_PUFF] == 1.0 {
        x[X_PUFF] = 2.0;
        push_meta(host, m[M_ID], META_PUFFER, 2.0);
        push_sound(host, SOUND_PUFFER_BLOW, m[M_X], m[M_Y], m[M_Z], 1.0, 1.0, 0.0);
    }
    if x[X_PUFF] == 2.0 {
        if !near {
            x[X_DEFLATET] += 1.0;
            if x[X_DEFLATET] > 60.0 {
                x[X_PUFF] = 1.0;
                x[X_INFLATE] = 0.0;
                x[X_DEFLATET] = 0.0;
                push_meta(host, m[M_ID], META_PUFFER, 1.0);
            }
        } else {
            x[X_DEFLATET] = 0.0;
        }
    }
    let dy = ((py + 0.9) - (m[M_Y] + 0.35)).abs();
    if x[X_PUFF] > 0.0
        && dist < 0.8
        && dy < 1.2
        && host.player_health() > 0.0
        && !host.no_harm()
        && x[X_STINGCD] <= 0.0
    {
        x[X_STINGCD] = 20.0;
        damage_player(host, m, 1.0 + x[X_PUFF]);
        host.push_event([EV_ADD_FX, 19.0, 60.0 * x[X_PUFF], 1.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0]);
        push_sound(host, SOUND_PUFFER_STING, m[M_X], m[M_Y], m[M_Z], 1.0, 1.0, 0.0);
    } else if x[X_STINGCD] > 0.0 {
        x[X_STINGCD] -= 1.0;
    }
    true
}

fn dolphin_tick(host: &mut dyn Host, m: &mut [f64; 32], x: &mut [f64; 64], px: f64, py: f64, pz: f64, dist: f64) -> bool {
    if x[X_INIT] == 0.0 && x[X_MOIST] == 0.0 {
        x[X_MOIST] = 2400.0;
        x[X_INIT] = 1.0;
    }
    if in_water_cell(host, m) {
        x[X_MOIST] = 2400.0;
        if host.player_riding_boat() && dist < 14.0 {
            x[X_WPX] = px;
            x[X_WPY] = py;
            x[X_WPZ] = pz;
            x[X_WPT] = x[X_WPT].max(10.0);
            x[X_INIT] = 1.0;
        }
        fish_swim(host, m, x, 0.25);
        if host.rnd_int(400) == 0 {
            m[M_VY] = 0.9;
            push_sound(host, SOUND_DOLPHIN_JUMP, m[M_X], m[M_Y], m[M_Z], 1.0, 1.0, 0.0);
        }
        let feet = host.block(px.floor() as i32, py.floor() as i32, pz.floor() as i32) >> 4;
        if (feet == 8 || feet == 9) && dist < 9.0 && ((host.tick_n() as f64 + m[M_ID]) as i64 % 100) == 0 {
            host.push_event([EV_ADD_FX, 30.0, 100.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0]);
        }
    } else {
        if x[X_INIT] == 0.0 {
            x[X_MOIST] = 2400.0;
            x[X_INIT] = 1.0;
        }
        x[X_MOIST] -= 1.0;
        if x[X_MOIST] <= 0.0 {
            m[M_HEALTH] -= 1.0;
            if m[M_HEALTH] <= 0.0 {
                push_death(host, m, 0.0, false);
                return true;
            }
        }
        let _ = move_mob(host, m);
    }
    true
}

// ---- 112 polar bear --------------------------------------------------------

fn bear_tick(host: &mut dyn Host, m: &mut [f64; 32], x: &mut [f64; 64], px: f64, pz: f64) -> bool {
    if !(m[M_BABY] > 0.0) && m[M_ANGER] <= 0.0 && host.player_health() > 0.0 && !host.no_harm() {
        let mut found = false;
        host.for_each_mob(&mut |o| {
            if found {
                return;
            }
            if o.typ == 112
                && o.baby > 0.0
                && hypot2(o.x - m[M_X], o.z - m[M_Z]) < 16.0
                && hypot2(px - o.x, pz - o.z) < 16.0
            {
                found = true;
            }
        });
        if found {
            m[M_ANGER] = 400.0;
            push_meta(host, m[M_ID], META_BEAR, 1.0);
        }
    }
    let st = if m[M_ANGER] > 0.0 && !(m[M_BABY] > 0.0) { 1.0 } else { 0.0 };
    if st != x[X_ATKCD2] {
        x[X_ATKCD2] = st;
        push_meta(host, m[M_ID], META_BEAR, st);
    }
    false
}

// ---- 114 evoker ------------------------------------------------------------

fn evoker_tick(host: &mut dyn Host, m: &mut [f64; 32], x: &mut [f64; 64], px: f64, pz: f64, dist: f64) -> bool {
    if x[X_SPELLCD] > 0.0 {
        x[X_SPELLCD] -= 1.0;
    } else if host.player_health() > 0.0 && !host.no_harm() && dist < 16.0 {
        let mut vexes = 0i32;
        let mid = m[M_ID];
        host.for_each_mob(&mut |o| {
            if o.typ == 115 && o.owner == mid {
                vexes += 1;
            }
        });
        if vexes < 8 && dist < 16.0 {
            x[X_SPELLCD] = 60.0 + host.rnd_int(60) as f64;
            push_sound(host, SOUND_EVOKER_PREPARE_SUMMON, m[M_X], m[M_Y], m[M_Z], 1.0, 1.0, 0.0);
            push_sound(host, SOUND_EVOKER_CAST_SPELL, m[M_X], m[M_Y], m[M_Z], 1.0, 1.0, 0.0);
            for _ in 0..3 {
                let vx = m[M_X] + (host.rnd_float() - 0.5) * 4.0;
                let vz = m[M_Z] + (host.rnd_float() - 0.5) * 4.0;
                let vy = m[M_Y] + 1.0;
                let yaw = host.rnd_float() * 360.0; // spawn() yaw draw
                let id = host.next_eid();
                let mut row = [0f64; 32];
                row[M_ID] = id;
                row[M_TYPE] = 115.0;
                row[M_X] = vx;
                row[M_Y] = vy;
                row[M_Z] = vz;
                row[M_YAW] = yaw;
                row[M_HEALTH] = 14.0;
                row[M_FUSE] = -1.0;
                row[M_SIZE] = -1.0;
                row[M_EGGT] = -1.0;
                let mut extra = [0f64; 64];
                extra[X_OWNER] = mid;
                host.spawn_mob(&row, &extra);
            }
        } else if dist <= 12.0 {
            x[X_SPELLCD] = 60.0 + host.rnd_int(60) as f64;
            let dx = px - m[M_X];
            let dz = pz - m[M_Z];
            let d = hypot2(dx, dz);
            let d = if d == 0.0 { 1.0 } else { d };
            x[X_FANGS_DX] = dx / d;
            x[X_FANGS_DZ] = dz / d;
            x[X_FANGS_T] = 20.0;
            push_sound(host, SOUND_EVOKER_PREPARE_ATTACK, m[M_X], m[M_Y], m[M_Z], 1.0, 1.0, 0.0);
        } else {
            x[X_SPELLCD] = 20.0;
        }
    } else {
        x[X_SPELLCD] = 20.0;
    }
    if x[X_FANGS_T] > 0.0 {
        x[X_FANGS_T] -= 1.0;
        if x[X_FANGS_T] <= 0.0 {
            x[X_FANGS_T] = 0.0;
            push_sound(host, SOUND_EVOKER_CAST_SPELL, m[M_X], m[M_Y], m[M_Z], 1.0, 1.0, 0.0);
            let dxp = px - m[M_X];
            let dzp = pz - m[M_Z];
            let along = dxp * x[X_FANGS_DX] + dzp * x[X_FANGS_DZ];
            let perp = (dxp * x[X_FANGS_DZ] - dzp * x[X_FANGS_DX]).abs();
            if host.player_health() > 0.0 && !host.no_harm() && along > 0.0 && along < 16.0 && perp < 1.2 {
                damage_player(host, m, 6.0);
            }
        }
    }
    if (host.tick_n() as f64 + m[M_ID]) as i64 % 100 == 0 {
        let mut sheep_id: Option<f64> = None;
        host.for_each_mob(&mut |o| {
            if sheep_id.is_some() {
                return;
            }
            if o.typ == 91 && o.fleece == 11.0 && o.baby <= 0.0 && hypot2(o.x - m[M_X], o.z - m[M_Z]) < 16.0 {
                sheep_id = Some(o.id);
            }
        });
        if let Some(sid) = sheep_id {
            host.set_mob_fleece(sid, 14.0);
            push_meta(host, sid, 1.0, 14.0);
            push_sound(host, SOUND_EVOKER_PREPARE_WOLOLO, m[M_X], m[M_Y], m[M_Z], 1.0, 1.0, 0.0);
        }
    }
    false
}

// ---- 115 vex ---------------------------------------------------------------

fn vex_tick(host: &mut dyn Host, m: &mut [f64; 32], x: &mut [f64; 64], px: f64, py: f64, pz: f64, dist: f64) -> bool {
    if x[X_LIFE] <= 0.0 {
        x[X_LIFE] = (33.0 + host.rnd_int(76) as f64) * 20.0;
    }
    x[X_LIFE] -= 1.0;
    if x[X_LIFE] <= 0.0 {
        push_death(host, m, 0.0, false);
        return true;
    }
    if x[X_HITCD] > 0.0 {
        x[X_HITCD] -= 1.0;
    }
    x[X_SWOOPCD] = (x[X_SWOOPCD] - 1.0).max(0.0);
    let (tx, ty, tz, sp);
    if host.player_health() > 0.0 && !host.no_harm() && (x[X_PHASE] == 1.0 || (x[X_SWOOPCD] <= 0.0 && dist < 64.0)) {
        if x[X_PHASE] != 1.0 {
            x[X_PHASE] = 1.0;
            push_meta(host, m[M_ID], META_VEX, 1.0);
            push_sound(host, SOUND_VEX_CHARGE, m[M_X], m[M_Y], m[M_Z], 1.0, 1.0, 0.0);
        }
        tx = px;
        ty = py + 1.0;
        tz = pz;
        sp = 0.9;
        let d2 = (tx - m[M_X]) * (tx - m[M_X]) + (tz - m[M_Z]) * (tz - m[M_Z]);
        if d2 <= 4.0 && (ty - m[M_Y]).abs() < 2.5 && x[X_HITCD] <= 0.0 {
            x[X_HITCD] = 20.0;
            damage_player(host, m, 14.0);
            push_sound(host, SOUND_VEX_HURT, m[M_X], m[M_Y], m[M_Z], 0.7, 1.0, 0.0);
            x[X_PHASE] = 0.0;
            push_meta(host, m[M_ID], META_VEX, 0.0);
            x[X_SWOOPCD] = 100.0 + host.rnd_int(100) as f64;
        }
    } else {
        if x[X_PHASE] != 0.0 {
            x[X_PHASE] = 0.0;
            push_meta(host, m[M_ID], META_VEX, 0.0);
            x[X_SWOOPCD] = x[X_SWOOPCD].max(40.0);
        }
        let (anchor_x, anchor_y, anchor_z);
        if x[X_WPX] == 0.0 && x[X_WPY] == 0.0 && x[X_WPZ] == 0.0 && x[X_ANCHORY] == 0.0 {
            x[X_WPX] = m[M_X];
            x[X_WPY] = m[M_Y];
            x[X_WPZ] = m[M_Z];
            x[X_ANCHORY] = m[M_Y];
        }
        anchor_x = x[X_WPX];
        anchor_z = x[X_WPZ];
        anchor_y = x[X_ANCHORY];
        let t = (host.tick_n() as f64 + m[M_ID]) * 0.05;
        tx = anchor_x + t.cos() * 6.0;
        ty = anchor_y + (t * 1.7).sin();
        tz = anchor_z + t.sin() * 6.0;
        sp = 0.45;
    }
    let dx = tx - m[M_X];
    let dy = ty - m[M_Y];
    let dz = tz - m[M_Z];
    let d = hypot3(dx, dy, dz);
    let d = if d == 0.0 { 1.0 } else { d };
    m[M_VX] += (dx / d * sp - m[M_VX]) * 0.1;
    m[M_VY] += (dy / d * sp - m[M_VY]) * 0.1;
    m[M_VZ] += (dz / d * sp - m[M_VZ]) * 0.1;
    m[M_X] += m[M_VX];
    m[M_Y] += m[M_VY];
    m[M_Z] += m[M_VZ];
    m[M_YAW] = yaw_of(m[M_VX], m[M_VZ]);
    true
}

// ---- 116 llama -------------------------------------------------------------

fn llama_tick(host: &mut dyn Host, m: &mut [f64; 32], x: &mut [f64; 64]) -> bool {
    if x[X_SPITCD] > 0.0 {
        x[X_SPITCD] -= 1.0;
    }
    let mut best: Option<(f64, f64, f64)> = None; // id, x, z
    let mut bd = 10.0f64;
    let mid = m[M_ID];
    host.for_each_mob(&mut |o| {
        if o.typ != 116 || o.id == mid {
            return;
        }
        let d = hypot2(o.x - m[M_X], o.z - m[M_Z]);
        if d < bd && d > 2.0 {
            bd = d;
            best = Some((o.id, o.x, o.z));
        }
    });
    if let Some((_bid, bx, bz)) = best {
        let dx = bx - m[M_X];
        let dz = bz - m[M_Z];
        let d = hypot2(dx, dz);
        let d = if d == 0.0 { 1.0 } else { d };
        m[M_WX] = dx / d;
        m[M_WZ] = dz / d;
        m[M_WANDERT] = m[M_WANDERT].max(10.0);
    }
    false
}

// ---- 117 parrot ------------------------------------------------------------

fn parrot_fly(host: &mut dyn Host, m: &mut [f64; 32], x: &mut [f64; 64], sp: f64) {
    let have = x[X_INIT] != 0.0;
    x[X_WPT] -= 1.0;
    let dw = if have {
        hypot3(x[X_WPX] - m[M_X], x[X_WPY] - m[M_Y], x[X_WPZ] - m[M_Z])
    } else {
        99.0
    };
    if !have || x[X_WPT] <= 0.0 || dw < 1.0 {
        let gy = host.ground_y(m[M_X].floor() as i32, m[M_Z].floor() as i32, (m[M_Y] + 2.0).floor() as i32) as f64;
        let a = host.rnd_float() * PI * 2.0;
        let r = 2.0 + host.rnd_float() * 6.0;
        x[X_WPX] = m[M_X] + a.cos() * r;
        let wy = m[M_Y] + (host.rnd_float() * 4.0 - 2.0);
        x[X_WPY] = (gy + 1.0).max((gy + 6.0).min(wy));
        x[X_WPZ] = m[M_Z] + a.sin() * r;
        x[X_WPT] = 60.0 + host.rnd_int(80) as f64;
        x[X_INIT] = 1.0;
    }
    if host.solid(x[X_WPX], x[X_WPY], x[X_WPZ]) {
        x[X_WPT] = 0.0;
        x[X_FLYT] = 0.0;
        return;
    }
    let dx = x[X_WPX] - m[M_X];
    let dy = x[X_WPY] - m[M_Y];
    let dz = x[X_WPZ] - m[M_Z];
    let d = hypot3(dx, dy, dz);
    let d = if d == 0.0 { 1.0 } else { d };
    m[M_VX] += (dx / d * sp - m[M_VX]) * 0.1;
    m[M_VY] += (dy / d * sp - m[M_VY]) * 0.1;
    m[M_VZ] += (dz / d * sp - m[M_VZ]) * 0.1;
    let nx = m[M_X] + m[M_VX];
    let ny = m[M_Y] + m[M_VY];
    let nz = m[M_Z] + m[M_VZ];
    if host.solid(nx, ny, nz) {
        x[X_WPT] = 0.0;
        x[X_FLYT] = 0.0;
        m[M_VX] = 0.0;
        m[M_VY] = 0.0;
        m[M_VZ] = 0.0;
    } else {
        m[M_X] = nx;
        m[M_Y] = ny;
        m[M_Z] = nz;
    }
    if hypot2(m[M_VX], m[M_VZ]) > 0.05 {
        m[M_YAW] = yaw_of(m[M_VX], m[M_VZ]);
    }
}

fn parrot_pitch(host: &mut dyn Host) -> f64 {
    1.0 + (host.rnd_float() - host.rnd_float()) * 0.2
}

fn parrot_tick(host: &mut dyn Host, m: &mut [f64; 32], x: &mut [f64; 64], px: f64, py: f64, pz: f64, dist: f64) -> bool {
    // jukebox party
    let party = host.juke_near(m[M_X], m[M_Y], m[M_Z], 3.0);
    let was = x[X_SWOOP] != 0.0;
    if party != was {
        x[X_SWOOP] = if party { 1.0 } else { 0.0 };
        push_meta(host, m[M_ID], META_PARROT, 1.0);
    }
    // shoulder perch
    if flag(x, F_SHOULDERED) {
        let feet = host.block(px.floor() as i32, py.floor() as i32, pz.floor() as i32) >> 4;
        let in_water = feet == 8 || feet == 9;
        let flying = host.player_game_mode() == 1 && !host.player_on_ground();
        if host.player_health() <= 0.0
            || host.player_hurt_since()
            || in_water
            || host.player_sleeping()
            || host.player_just_jumped()
            || flying
            || host.player_riding_boat()
        {
            set_flag(x, F_SHOULDERED, false);
            let yr = host.player_yaw() * PI / 180.0;
            m[M_X] = px - yr.sin();
            m[M_Y] = py;
            m[M_Z] = pz + yr.cos();
            m[M_VX] = 0.0;
            m[M_VY] = 0.0;
            m[M_VZ] = 0.0;
            teleport_mob(host, m);
        } else {
            let yr = host.player_yaw() * PI / 180.0;
            let fx = -yr.sin();
            let fz = yr.cos();
            let side = if x[X_SIDE] == 1.0 { 1.0 } else { -1.0 };
            m[M_X] = px + fz * 0.45 * side;
            m[M_Z] = pz - fx * 0.45 * side;
            m[M_Y] = py + 1.25;
            m[M_VX] = 0.0;
            m[M_VY] = 0.0;
            m[M_VZ] = 0.0;
            m[M_YAW] = host.player_yaw();
        }
        return true;
    }
    // land on the owner's shoulder
    if is_tame(m, x)
        && !flag(x, F_SITTING)
        && m[M_AGE] > 100.0
        && dist < 1.2
        && (py - m[M_Y]).abs() < 1.5
        && host.player_health() > 0.0
        && host.player_game_mode() != 3
        && host.player_game_mode() != 1
    {
        let feet = host.block(px.floor() as i32, py.floor() as i32, pz.floor() as i32) >> 4;
        if feet != 8 && feet != 9 && !host.player_sleeping() && !host.player_riding_boat() {
            let mut side = 1.0;
            let mut left_taken = false;
            let mid = m[M_ID];
            host.for_each_mob(&mut |o| {
                if o.typ == 117 && o.id != mid && (o.flags as i32 & F_SHOULDERED) != 0 {
                    if o.shouldered == 1.0 {
                        left_taken = true;
                    }
                }
            });
            if left_taken {
                side = -1.0;
            }
            let mut taken = false;
            host.for_each_mob(&mut |o| {
                if o.typ == 117 && o.id != mid && (o.flags as i32 & F_SHOULDERED) != 0 && o.shouldered == side {
                    taken = true;
                }
            });
            if !taken {
                set_flag(x, F_SHOULDERED, true);
                x[X_SIDE] = side;
                x[X_INIT] = 0.0;
                x[X_FLYT] = 0.0;
                m[M_VX] = 0.0;
                m[M_VY] = 0.0;
                m[M_VZ] = 0.0;
                return true;
            }
        }
    }
    // mimic nearby mobs every 400t (50% gate)
    if ((host.tick_n() as f64 + m[M_ID]) as i64 % 400) == 0 && host.rnd_int(2) == 0 {
        let mut cands: Vec<i32> = Vec::new();
        host.for_each_mob(&mut |o| {
            if o.health <= 0.0 {
                return;
            }
            if (o.x - m[M_X]).abs() > 20.0 || (o.y - m[M_Y]).abs() > 20.0 || (o.z - m[M_Z]).abs() > 20.0 {
                return;
            }
            let ok = matches!(
                o.typ,
                50 | 51 | 52 | 54 | 55 | 56 | 59 | 60 | 61 | 62 | 64 | 66 | 67 | 68 | 103 | 104 | 110 | 111 | 113 | 114 | 115
            );
            if ok {
                cands.push(o.typ);
            }
        });
        if !cands.is_empty() {
            let idx = host.rnd_int(cands.len() as u32) as usize;
            let chosen = cands[idx % cands.len()];
            let pitch = parrot_pitch(host);
            push_sound(host, SOUND_PARROT_IMITATE, m[M_X], m[M_Y], m[M_Z], 0.7, pitch, chosen as f64);
        }
    }
    if ((host.tick_n() as f64 + m[M_ID]) as i64 % 1000) == 0 {
        let pitch = parrot_pitch(host);
        if host.difficulty() == 0 {
            push_sound(host, SOUND_PARROT_AMBIENT, m[M_X], m[M_Y], m[M_Z], 1.0, pitch, 0.0);
        } else {
            let idx = host.rnd_int(20);
            push_sound(host, SOUND_PARROT_AMBIENT, m[M_X], m[M_Y], m[M_Z], 1.0, pitch, idx as f64 + 1.0);
        }
    }
    let sitting = flag(x, F_SITTING);
    if sitting {
        m[M_WX] = 0.0;
        m[M_WZ] = 0.0;
        m[M_VX] = 0.0;
        m[M_VZ] = 0.0;
        m[M_WANDERT] = 10.0;
    }
    if !is_tame(m, x) || sitting {
        let _ = move_mob(host, m);
        return true;
    }
    // flight bursts
    if x[X_FLYT] > 0.0 {
        x[X_FLYT] -= 1.0;
        if m[M_ONGROUND] != 0.0 && host.rnd_int(50) == 0 {
            x[X_FLYT] = 0.0;
        } else {
            if m[M_VY] < 0.0 && ((host.tick_n() as f64 + m[M_ID]) as i64 % 20) == 0 {
                push_sound(host, SOUND_PARROT_FLY, m[M_X], m[M_Y], m[M_Z], 0.15, 1.0, 0.0);
            }
            parrot_fly(host, m, x, 0.2);
            if dist > 12.0 {
                x[X_WPX] = px;
                x[X_WPY] = py + 2.0;
                x[X_WPZ] = pz;
                x[X_INIT] = 1.0;
                x[X_WPT] = x[X_WPT].max(10.0);
            }
            return true;
        }
    } else if m[M_ONGROUND] != 0.0 && host.rnd_int(300) == 0 {
        x[X_FLYT] = 100.0 + host.rnd_int(100) as f64;
    }
    let _ = move_mob(host, m);
    if m[M_ONGROUND] == 0.0 && m[M_VY] < 0.0 {
        m[M_VY] *= 0.6;
    }
    if dist > 3.0 {
        let dx = px - m[M_X];
        let dz = pz - m[M_Z];
        let d = hypot2(dx, dz);
        let d = if d == 0.0 { 1.0 } else { d };
        if dist > 24.0 {
            m[M_X] = px + 1.0;
            m[M_Z] = pz + 1.0;
            m[M_Y] = py;
            m[M_VX] = 0.0;
            m[M_VY] = 0.0;
            m[M_VZ] = 0.0;
            x[X_FLYT] = 0.0;
            teleport_mob(host, m);
        } else {
            m[M_WX] = dx / d;
            m[M_WZ] = dz / d;
            m[M_WANDERT] = 10.0;
        }
    }
    true
}

// ---- 69 shulker (26.3 AI, bit-identical to ai-shulker263.js) ---------------

const SHULKER_OFFSETS: [(i32, i32); 8] = [
    (8, 0), (0, 8), (-8, 0), (0, -8), (6, 6), (-6, 6), (6, -6), (-6, -6),
];

/// Teleport to the first valid nearby solid floor (deterministic, indexed by
/// mob id; JS and Rust choose the same destination without shared RNG).
fn shulker_teleport(host: &mut dyn Host, m: &mut [f64; 32]) -> bool {
    let bx = m[M_X].floor() as i32;
    let by = m[M_Y].floor() as i32;
    let bz = m[M_Z].floor() as i32;
    let start = (m[M_ID] as i32) & 7;
    for k in 0..8 {
        let o = SHULKER_OFFSETS[((start + k) & 7) as usize];
        let nx = bx + o.0;
        let nz = bz + o.1;
        if (host.block(nx, by - 1, nz) >> 4) == 0 {
            continue;
        }
        if (host.block(nx, by, nz) >> 4) != 0 {
            continue;
        }
        if (host.block(nx, by + 1, nz) >> 4) != 0 {
            continue;
        }
        m[M_X] = nx as f64 + 0.5;
        m[M_Y] = by as f64;
        m[M_Z] = nz as f64 + 0.5;
        teleport_mob(host, m);
        return true;
    }
    false
}

fn shulker_tick(host: &mut dyn Host, m: &mut [f64; 32], x: &mut [f64; 64], px: f64, pz: f64, dist: f64) -> bool {
    let mut ai_t = x[X_AI_TIMER];
    let mut ai_cd = x[X_AI_CD];
    let mut ai_cd2 = x[X_AI_CD2];
    let mut ai_x = x[X_AI_X];
    if x[X_INIT] == 0.0 {
        x[X_INIT] = 1.0;
        if ai_x == 0.0 {
            ai_x = 600.0;
        }
        if x[X_AI_VAR] == 0.0 {
            x[X_AI_VAR] = 16.0;
        }
    }
    let foe = dist < 16.0 && host.player_health() > 0.0 && !host.no_harm();
    if ai_cd > 0.0 {
        ai_cd -= 1.0;
    }
    let was_cd2 = ai_cd2;
    if ai_cd2 > 0.0 {
        ai_cd2 -= 1.0;
    }
    if ai_x > 0.0 {
        ai_x -= 1.0;
    }
    if foe {
        if ai_t < 100.0 {
            ai_t = 100.0f64.min(ai_t + 5.0);
        }
    } else if ai_t > 0.0 {
        ai_t = 0.0f64.max(ai_t - 10.0);
    }
    if foe && ai_t >= 100.0 && ai_cd <= 0.0 {
        ai_cd = 20.0;
        let dx = px - m[M_X];
        let dz = pz - m[M_Z];
        let dy = (host.player_pos().1 + 1.0) - (m[M_Y] + 0.5);
        host.push_event([
            EV_FIREARROW,
            m[M_X],
            m[M_Y] + 0.5,
            m[M_Z],
            dx,
            dy,
            dz,
            0.5,
            0.0,
            4.0,
            m[M_ID],
            0.0,
        ]);
    }
    let hurt_tp = was_cd2 == 1.0 && ai_cd2 == 0.0 && ai_t <= 0.0;
    let idle_tp = ai_t <= 0.0 && !foe && ai_x <= 0.0;
    if hurt_tp || idle_tp {
        if ai_t <= 0.0 {
            let _ = shulker_teleport(host, m);
        }
        if idle_tp {
            ai_x = 600.0;
        }
    }
    x[X_AI_TIMER] = ai_t;
    x[X_AI_CD] = ai_cd;
    x[X_AI_CD2] = ai_cd2;
    x[X_AI_X] = ai_x;
    x[X_AI_STATE] = if ai_t >= 100.0 {
        2.0
    } else if ai_t > 0.0 {
        1.0
    } else {
        0.0
    };
    true
}

// ---- entry point -----------------------------------------------------------

/// Run the extra special-mob tick.  Returns true when this helper owns the
/// whole tick (early-continue in mobs.js) and the caller must skip generic
/// seek/wander and moveMob.  Returns false for side-effect ticks; the caller
/// still runs the generic AI path.
pub(crate) fn special_tick(
    host: &mut dyn Host,
    m: &mut [f64; 32],
    x: &mut [f64; 64],
    px: f64,
    py: f64,
    pz: f64,
    night: bool,
    _raining: bool,
) -> bool {
    let ty = m[M_TYPE] as i32;
    let dist = hypot2(px - m[M_X], pz - m[M_Z]);
    match ty {
        // 26.3 added mobs on the Rust tick path (per-mob ready flag in
        // entity-rows263.js). Both helpers return false so the generic
        // seek/wander + moveMob path still runs, matching the JS handlers.
        126 => {
            // breeze: wind charge shot + wind charge jump away
            let aicd = x[X_AI_CD];
            if aicd > 0.0 {
                x[X_AI_CD] = aicd - 1.0;
            } else if dist > 2.0 && dist < 14.0 && host.player_health() > 0.0 && !host.no_harm() {
                x[X_AI_CD] = 60.0;
                let dx = px - m[M_X];
                let dy = (py + 1.0) - (m[M_Y] + 1.3);
                let dz = pz - m[M_Z];
                let d3 = hypot3(dx, dy, dz);
                let d3 = if d3 == 0.0 { 1.0 } else { d3 };
                host.push_event([
                    EV_FIREARROW,
                    m[M_X],
                    m[M_Y] + 1.3,
                    m[M_Z],
                    dx,
                    dy + d3 * 0.05,
                    dz,
                    0.8,
                    3.0,
                    1.0,
                    m[M_ID],
                    0.0,
                ]);
            }
            if dist < 6.0
                && m[M_ONGROUND] != 0.0
                && m[M_LEAPCD] <= 0.0
                && host.player_health() > 0.0
                && !host.no_harm()
            {
                m[M_LEAPCD] = 80.0;
                let d2 = if dist == 0.0 { 1.0 } else { dist };
                m[M_VY] = 0.6;
                m[M_VX] = -(px - m[M_X]) / d2 * 0.4;
                m[M_VZ] = -(pz - m[M_Z]) / d2 * 0.4;
            }
            false
        }
        131 => {
            // creaking: close crush with a 40-tick cooldown
            let aicd = x[X_AI_CD];
            if aicd > 0.0 {
                x[X_AI_CD] = aicd - 1.0;
            } else if dist < 3.5 && host.player_health() > 0.0 && !host.no_harm() {
                x[X_AI_CD] = 40.0;
                host.push_event([EV_DAMAGE_PLAYER, 3.0, m[M_ID], 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0]);
            }
            false
        }
        63 => dragon_tick(host, m, x, px, py, pz),
        64 => wither_tick(host, m, x, px, py, pz),
        65 => bat_tick(host, m, x),
        68 => guardian_tick(host, m, x, px, pz),
        69 => shulker_tick(host, m, x, px, pz, dist),
        90 => pig_tick(host, m, x),
        95 => wolf_tick(host, m, x, px, pz),
        98 => ocelot_tick(host, m, x, px, py, pz),
        100 | 118 | 119 => horse_tick(host, m, x),
        101 => false,
        104 => phantom_tick(host, m, x, px, py, pz, night, dist),
        105 | 106 | 108 => {
            fish_tick(host, m, x);
            true
        }
        107 => puffer_tick(host, m, x, px, py, pz, dist),
        109 => dolphin_tick(host, m, x, px, py, pz, dist),
        112 => bear_tick(host, m, x, px, pz),
        114 => evoker_tick(host, m, x, px, pz, dist),
        115 => vex_tick(host, m, x, px, py, pz, dist),
        116 => llama_tick(host, m, x),
        117 => parrot_tick(host, m, x, px, py, pz, dist),
        _ => false,
    }
}

// Keep unused-constant warnings quiet in standalone builds and document bits
// reserved for future use (charged creepers etc. are handled in entity_special).
#[allow(dead_code)]
const _EXTRA_AI_RESERVED: [i32; 5] = [
    F_CHARGED,
    F_SHEARED,
    F_ANGRY,
    F_NOCLIP,
    F_HASCHEST,
];
#[allow(dead_code)]
const _EXTRA_AI_RESERVED_X: [usize; 4] = [X_SHOOTCD, X_STRENGTH, X_COAT, X_VARIANT];
#[allow(dead_code)]
const _EXTRA_AI_RESERVED_X2: [usize; 3] = [X_ARMOR, X_TEMPER, X_MAXTEMPER];
#[allow(dead_code)]
const _EXTRA_AI_RESERVED_X3: [usize; 1] = [M_BURNT];
#[allow(dead_code)]
const _EXTRA_AI_RESERVED_X4: [usize; 3] = [M_LEAPCD, M_WITHER, M_PERSISTED];
#[allow(dead_code)]
const _EXTRA_AI_RESERVED_X5: [usize; 1] = [M_LOVE];
#[allow(dead_code)]
const _EXTRA_AI_RESERVED_X6: [usize; 3] = [X_TARGET, X_PHASE, X_OWNER];
#[allow(dead_code)]
const _EXTRA_AI_RESERVED_X7: [usize; 2] = [M_COOL, M_PANIC];
#[allow(dead_code)]
const _EXTRA_AI_RESERVED_X8: [usize; 1] = [M_FUSE];
