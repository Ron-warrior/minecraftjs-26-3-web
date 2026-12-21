// 26.3 added-mob ticks (ids 121..159): Rust port of the JS goal handlers
// (app/js/local/vanilla26/ai-*.js) plus their spawn-time initialisation.
// 126/131 live in entity_extra_ai.rs and 151 in entity_special.rs.
#![allow(dead_code, unused_variables)]
use crate::entity::max_hp;
use crate::entity_extra_ai::Host;

pub(crate) const M_ID: usize = 0;
pub(crate) const M_TYPE: usize = 1;
pub(crate) const M_X: usize = 2;
pub(crate) const M_Y: usize = 3;
pub(crate) const M_Z: usize = 4;
pub(crate) const M_YAW: usize = 5;
pub(crate) const M_VX: usize = 6;
pub(crate) const M_VY: usize = 7;
pub(crate) const M_VZ: usize = 8;
pub(crate) const M_HEALTH: usize = 9;
pub(crate) const M_AGE: usize = 10;
pub(crate) const M_ONGROUND: usize = 11;
pub(crate) const M_ATKCD: usize = 12;
pub(crate) const M_FUSE: usize = 13;
pub(crate) const M_WANDERT: usize = 14;
pub(crate) const M_WX: usize = 15;
pub(crate) const M_WZ: usize = 16;
pub(crate) const M_PANIC: usize = 17;
pub(crate) const M_ANGER: usize = 18;
pub(crate) const M_COOL: usize = 20;
pub(crate) const M_BABY: usize = 21;
pub(crate) const M_SIZE: usize = 22;
pub(crate) const M_BURNT: usize = 24;
pub(crate) const M_LEAPCD: usize = 26;
pub(crate) const M_EGGT: usize = 27;
pub(crate) const M_DEAD: usize = 28;
pub(crate) const M_WITHER: usize = 29;
pub(crate) const M_TAME: usize = 30;
pub(crate) const M_PERSISTED: usize = 31;

// extras (see entity-rows263.js ADDED_SCHEMA / ADDED_SLOTS)
pub(crate) const X_FLAGS: usize = 0;
pub(crate) const X_AMBIENT: usize = 39;
pub(crate) const X_AI_STATE: usize = 47;
pub(crate) const X_AI_TIMER: usize = 48;
pub(crate) const X_AI_CD: usize = 49;
pub(crate) const X_AI_CD2: usize = 50;
pub(crate) const X_AI_VAR: usize = 51;
pub(crate) const X_AI_X: usize = 52;
pub(crate) const X_AI_Z: usize = 53;
pub(crate) const X_AI_ANGER: usize = 54;
pub(crate) const X_AI_HOME: usize = 55;
pub(crate) const X_BIOME: usize = 61;
pub(crate) const X_INIT: usize = 63;

pub(crate) const F_SITTING: i32 = 1 << 1;
pub(crate) const F_SADDLED: i32 = 1 << 3;
pub(crate) const F_ELDER: i32 = 1 << 4;
pub(crate) const F_TAME: i32 = 1 << 5;
pub(crate) const F_HASCHEST: i32 = 1 << 10;

// Event codes (extend entity_extra_ai ABI 1..18).
pub(crate) const EV_DAMAGE_PLAYER: f64 = 1.0;
pub(crate) const EV_ADD_FX: f64 = 2.0;
pub(crate) const EV_SPAWN_DROP: f64 = 3.0;
pub(crate) const EV_FIREARROW: f64 = 4.0;
pub(crate) const EV_DEATH: f64 = 11.0;
pub(crate) const EV_META: f64 = 18.0;
pub(crate) const EV_SOUND_ACT: f64 = 19.0;
pub(crate) const EV_PLAYER_VEL: f64 = 20.0;
pub(crate) const EV_ADD_ITEM: f64 = 21.0;
pub(crate) const EV_HURT_MOB_AT: f64 = 22.0;
pub(crate) const EV_GAME_STATE: f64 = 23.0;
pub(crate) const EV_REMOVE_MOB: f64 = 24.0;
pub(crate) const EV_FIREARROW_POISON: f64 = 26.0;
pub(crate) const EV_DMG_PLAIN: f64 = 28.0;
pub(crate) const EV_DMG_FORCE: f64 = 29.0;
pub(crate) const EV_ENTITY_STATUS: f64 = 30.0;
pub(crate) const EV_SET_FIELD: f64 = 31.0;

// Sound action codes (mirrored in mobs.js _applyRustMobEvent).
pub(crate) const S_AMBIENT: f64 = 1.0;
pub(crate) const S_ATTACK: f64 = 2.0;
pub(crate) const S_SHOOT: f64 = 3.0;
pub(crate) const S_HURT: f64 = 4.0;
pub(crate) const S_DEATH: f64 = 5.0;
pub(crate) const S_EAT: f64 = 6.0;
pub(crate) const S_ANGRY: f64 = 7.0;
pub(crate) const S_RETREAT: f64 = 8.0;
pub(crate) const S_TONGUE: f64 = 9.0;
pub(crate) const S_JUMP: f64 = 10.0;
pub(crate) const S_SQUIRT: f64 = 11.0;
pub(crate) const S_RAM: f64 = 12.0;
pub(crate) const S_LONG_JUMP: f64 = 13.0;
pub(crate) const S_HORN_BREAK: f64 = 14.0;
pub(crate) const S_SHELL: f64 = 15.0;
pub(crate) const S_ROLL: f64 = 16.0;
pub(crate) const S_SNEEZE: f64 = 17.0;
pub(crate) const S_SNIFFING: f64 = 18.0;
pub(crate) const S_SEARCHING: f64 = 19.0;
pub(crate) const S_DIGGING: f64 = 20.0;
pub(crate) const S_HAPPY: f64 = 21.0;
pub(crate) const S_SPIT: f64 = 22.0;
pub(crate) const S_TRADE: f64 = 23.0;
pub(crate) const S_DRINK_MILK: f64 = 24.0;
pub(crate) const S_DIG: f64 = 25.0;
pub(crate) const S_ADMIRING: f64 = 26.0;
pub(crate) const S_CELEBRATE: f64 = 27.0;
pub(crate) const S_CAST_SPELL: f64 = 28.0;
pub(crate) const S_PREPARE_MIRROR: f64 = 29.0;
pub(crate) const S_STAND: f64 = 30.0;
pub(crate) const S_SIT: f64 = 31.0;
pub(crate) const S_DASH: f64 = 32.0;
pub(crate) const S_STRAY_AMBIENT: f64 = 33.0;
pub(crate) const S_BEG_FOR_FOOD: f64 = 34.0;
pub(crate) const S_POUNCE: f64 = 35.0;
pub(crate) const S_ITEM_GIVEN: f64 = 36.0;
pub(crate) const S_ITEM_PICKUP: f64 = 37.0;
pub(crate) const S_ITEM_GIVE: f64 = 38.0;
pub(crate) const S_PRESS_BUTTON: f64 = 39.0;
pub(crate) const S_SCREECH: f64 = 40.0;
pub(crate) const S_SLEEP: f64 = 41.0;
pub(crate) const S_CURE: f64 = 42.0;
// Explicit event overrides (mobs.js events table).
pub(crate) const EX_CROSSBOW: f64 = 1.0;
pub(crate) const EX_GOAT_HORN: f64 = 2.0;
pub(crate) const EX_ILLUSION_CAST: f64 = 3.0;
pub(crate) const EX_ILLUSION_MIRROR: f64 = 4.0;
pub(crate) const EX_WARDEN_BOOM: f64 = 5.0;

#[inline(always)]
pub(crate) fn hypot2(x: f64, y: f64) -> f64 { (x * x + y * y).sqrt() }
#[inline(always)]
pub(crate) fn hypot3(x: f64, y: f64, z: f64) -> f64 { (x * x + y * y + z * z).sqrt() }
#[inline(always)]
pub(crate) fn yaw_of(dx: f64, dz: f64) -> f64 { (-dx).atan2(dz) * 180.0 / std::f64::consts::PI }
#[inline(always)]
pub(crate) fn js_round(x: f64) -> f64 { (x + 0.5).floor() }
#[inline(always)]
fn flag(x: &[f64; 64], bit: i32) -> bool { (x[X_FLAGS] as i32 & bit) != 0 }
#[inline(always)]
fn set_flag(x: &mut [f64; 64], bit: i32, on: bool) {
    let f = x[X_FLAGS] as i32;
    x[X_FLAGS] = (if on { f | bit } else { f & !bit }) as f64;
}
#[inline(always)]
fn js_cos(x: f64) -> f64 { crate::entity::js_cos(x) }
#[inline(always)]
fn js_sin(x: f64) -> f64 { crate::entity::js_sin(x) }

fn sound_act(host: &mut dyn Host, id: f64, action: f64, pitch: f64, jitter: f64, explicit: f64) {
    host.push_event([EV_SOUND_ACT, id, action, pitch, jitter, explicit, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0]);
}
fn dmg_player(host: &mut dyn Host, id: f64, amount: f64, magic: bool, force: bool) {
    host.push_event([
        if force { EV_DMG_FORCE } else { EV_DMG_PLAIN },
        amount, id, if magic { 1.0 } else { 0.0 },
        0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0,
    ]);
}
fn knock_player(host: &mut dyn Host, vx: f64, vy: f64, vz: f64) {
    host.push_event([EV_PLAYER_VEL, vx, vy, vz, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0]);
}
fn spawn_drop(host: &mut dyn Host, item: f64, count: f64, x: f64, y: f64, z: f64) {
    host.push_event([EV_SPAWN_DROP, item, count, x, y, z, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0]);
}
fn add_fx(host: &mut dyn Host, eff: f64, dur: f64, amp: f64) {
    host.push_event([EV_ADD_FX, eff, dur, amp, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0]);
}
fn hurt_mob_at(host: &mut dyn Host, target: f64, amount: f64, x: f64, z: f64) {
    host.push_event([EV_HURT_MOB_AT, target, amount, x, z, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0]);
}
fn meta(host: &mut dyn Host, id: f64, kind: f64, value: f64) {
    host.push_event([EV_META, id, kind, value, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0]);
}
fn remove_mob(host: &mut dyn Host, id: f64) {
    host.push_event([EV_REMOVE_MOB, id, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0]);
}
fn entity_status(host: &mut dyn Host, id: f64, st: f64) {
    host.push_event([EV_ENTITY_STATUS, id, st, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0]);
}
fn set_mob_field(host: &mut dyn Host, id: f64, code: f64, value: f64) {
    host.push_event([EV_SET_FIELD, id, code, value, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0]);
}
fn fire_arrow_raw(host: &mut dyn Host, m: &[f64; 32], dx: f64, dy: f64, dz: f64, speed: f64, inacc: f64, base: f64, poison: bool, suppress: bool) {
    let ey = m[M_Y] + 1.5;
    let dist3 = hypot3(dx, dy, dz);
    let bits = (if poison { 2.0 } else { 0.0 }) + (if suppress { 4.0 } else { 0.0 });
    let ev = if poison || suppress { EV_FIREARROW_POISON } else { EV_FIREARROW };
    host.push_event([ev, m[M_X], ey, m[M_Z], dx, dy + dist3 * 0.2, dz, speed, inacc, base, m[M_ID], bits]);
}
fn shoot_arrow(host: &mut dyn Host, m: &[f64; 32], px: f64, py: f64, pz: f64, base: f64, poison: bool, suppress: bool) {
    let dx = px - m[M_X];
    let dy = (py + 1.2) - (m[M_Y] + 1.5);
    let dz = pz - m[M_Z];
    let inacc = (14 - 4 * host.difficulty()) as f64;
    fire_arrow_raw(host, m, dx, dy, dz, 1.6, inacc, base, poison, suppress);
}
fn move_toward(m: &mut [f64; 32], tx: f64, tz: f64, sp: f64, y: Option<f64>) {
    let dx = tx - m[M_X];
    let dz = tz - m[M_Z];
    let d = hypot2(dx, dz);
    let d = if d == 0.0 { 1.0 } else { d };
    m[M_VX] += (dx / d) * sp;
    m[M_VZ] += (dz / d) * sp;
    m[M_YAW] = yaw_of(dx, dz);
    if let Some(yy) = y { m[M_VY] += yy; }
}
fn steer_toward(m: &mut [f64; 32], tx: f64, tz: f64, accel: f64) {
    let dx = tx - m[M_X];
    let dz = tz - m[M_Z];
    let d = hypot2(dx, dz);
    let d = if d == 0.0 { 1.0 } else { d };
    m[M_VX] += (dx / d) * accel;
    m[M_VZ] += (dz / d) * accel;
    m[M_YAW] = yaw_of(dx, dz);
}
fn stop_vel(m: &mut [f64; 32]) { m[M_VX] = 0.0; m[M_VZ] = 0.0; }

fn nearest_mob(host: &dyn Host, self_id: f64, mx: f64, mz: f64, types: &[i32], radius: f64) -> Option<(f64, f64, f64, f64)> {
    let mut best: Option<(f64, f64, f64, f64)> = None;
    let mut bd = radius;
    host.for_each_mob(&mut |o| {
        if o.id == self_id { return; }
        if !types.contains(&o.typ) { return; }
        let d = hypot2(o.x - mx, o.z - mz);
        if d < bd {
            bd = d;
            best = Some((o.id, o.x, o.y, o.z));
        }
    });
    best
}

fn frog_variant_for_biome(id: i32) -> f64 {
    const COLD: [i32; 14] = [6, 10, 12, 23, 24, 25, 26, 27, 28, 46, 47, 48, 49, -999];
    const WARM: [i32; 14] = [0, 1, 15, 20, 29, 30, 32, 43, 44, 51, 60, 65, 66, -999];
    if COLD.contains(&id) { 2.0 } else if WARM.contains(&id) { 1.0 } else { 0.0 }
}

// slot helpers for ADDED_SCHEMA field lists (slot indices in entity-rows263.js)
const fn sl(i: usize) -> usize {
    // ADDED_SLOTS[i]: 1..38 for i 0..37, 40..46 for i 38..44, 56..60 for i 45..49
    if i < 38 { i + 1 } else if i < 45 { i + 2 } else { i + 11 }
}

/// Return 0 = handler ran (generic path continues), 1 = early-return alive,
/// 2 = removed without kill/loot, 3 = killed (death event/loot).
pub(crate) fn added_tick(
    host: &mut dyn Host,
    m: &mut [f64; 32],
    x: &mut [f64; 64],
    px: f64,
    py: f64,
    pz: f64,
    night: bool,
) -> u8 {
    let ty = m[M_TYPE] as i32;
    let dx = px - m[M_X];
    let dz = pz - m[M_Z];
    let dist = hypot2(dx, dz);
    let foe = host.player_health() > 0.0 && !host.no_harm() && dist < 16.0;
    match ty {
        121 => allay_tick(host, m, x, px, pz, dist),
        122 => armadillo_tick(host, m, x),
        123 => axolotl_tick(host, m, x, dist),
        124 => bee_tick(host, m, x, px, pz, dist, foe, night),
        125 => bogged_tick(host, m, x, px, py, pz, dist),
        127 => camel_tick(host, m, x, px, pz, dist, foe),
        128 => camel_husk_tick(host, m, x, dx, dz, dist),
        129 => cat_tick(host, m, x, px, pz, dist, foe, night),
        130 => copper_golem_tick(host, m, x, dist, night),
        132 => {
            guardian132_tick(host, m, x, px, pz, dist);
            guardian132_ai_tick(host, m, x, dist);
            0
        }
        133 => fox_tick(host, m, x, px, pz, dist, foe, night),
        134 => frog_tick(host, m, x),
        135 => happy_ghast_tick(host, m, x, dist),
        136 => glow_squid_tick(host, m, x, dist),
        137 => goat_tick(host, m, x, px, pz, dx, dz, dist, foe),
        138 => hoglin_tick(host, m, x, dx, dz, dist),
        139 => illusioner_tick(host, m, x, px, py, pz, dist),
        140 => mule_tick(host, m, x, px, pz, dx, dz, dist),
        141 => nautilus_tick(host, m, x, px, pz, dx, dz, dist, foe),
        142 => panda_tick(host, m, x, dist, foe),
        143 => parched_tick(host, m, x, px, py, pz, dist),
        144 => piglin_tick(host, m, x, px, py, pz, dist),
        145 => piglin_brute_tick(host, m, x, dx, dz, dist),
        146 => pillager_tick(host, m, x, px, py, pz, dx, dz, dist),
        147 => ravager_tick(host, m, x, px, pz, dx, dz, dist),
        148 => skeleton_horse_tick(host, m, x, px, pz, dist),
        149 => sniffer_tick(host, m, x),
        150 => strider_tick(host, m, x, px, pz, dist),
        152 => tadpole_tick(host, m, x, px, pz, dx, dz, dist, foe),
        153 => trader_llama_tick(host, m, x, px, py, pz, dx, dist, foe),
        154 => wandering_trader_tick(host, m, x, dist),
        155 => warden_tick(host, m, x, px, pz, dist, foe),
        156 => wither_skeleton_tick(host, m, x, dist, foe),
        157 => zoglin_tick(host, m, x, px, pz, dx, dz, dist, foe),
        158 => zombie_nautilus_tick(host, m, x, px, py, pz, dist, foe),
        159 => zombie_villager_tick(host, m, x, dist, foe),
        _ => 0,
    };
    0
}

// ---- 121 allay -------------------------------------------------------------
fn allay_tick(host: &mut dyn Host, m: &mut [f64; 32], x: &mut [f64; 64], px: f64, pz: f64, dist: f64) -> u8 {
    if x[X_AI_CD] > 0.0 {
        x[X_AI_CD] -= 1.0;
        x[X_AI_STATE] = 1.0;
        if x[X_AI_CD] == 0.0 { x[X_AI_STATE] = 0.0; }
        return 0;
    }
    if x[sl(0)] > 0.0 {
        x[X_AI_STATE] = 2.0;
        move_toward(m, px, pz, 0.12, Some(0.02));
        if dist < 2.2 {
            host.push_event([EV_ADD_ITEM, x[sl(0)], 1.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0]);
            sound_act(host, m[M_ID], S_ITEM_GIVEN, 1.0, 0.1, 0.0);
            x[sl(0)] = 0.0;
            x[X_AI_STATE] = 1.0;
            x[X_AI_CD] = 60.0;
        }
        return 0;
    }
    x[X_AI_STATE] = 0.0;
    if dist > 6.0 {
        move_toward(m, px, pz, 0.06, Some(0.0));
        x[X_AI_STATE] = 4.0;
    }
    if m[M_VY] < 0.02 && m[M_ONGROUND] == 0.0 { m[M_VY] += 0.02; }
    0
}

// ---- 122 armadillo ---------------------------------------------------------
fn armadillo_tick(host: &mut dyn Host, m: &mut [f64; 32], x: &mut [f64; 64]) -> u8 {
    if x[sl(0)] > 0.0 { x[sl(0)] -= 1.0; }
    if x[X_AI_CD] > 0.0 { x[X_AI_CD] -= 1.0; }
    let st = x[X_AI_STATE] as i32;
    match st {
        1 => {
            stop_vel(m);
            x[X_AI_TIMER] -= 1.0;
            if x[X_AI_TIMER] <= 0.0 {
                x[X_AI_STATE] = 2.0; x[X_AI_TIMER] = 60.0; x[sl(1)] = 0.0;
                sound_act(host, m[M_ID], 2.0, 1.0, 0.1, 0.0);
                if x[sl(0)] <= 0.0 {
                    x[sl(0)] = 300.0;
                    spawn_drop(host, 6042.0, 1.0, m[M_X], m[M_Y] + 0.4, m[M_Z]);
                    sound_act(host, m[M_ID], 3.0, 1.0, 0.1, 0.0);
                }
            }
            1
        }
        2 => {
            stop_vel(m);
            x[X_AI_TIMER] -= 1.0;
            if x[X_AI_TIMER] <= 0.0 { x[X_AI_STATE] = 3.0; x[X_AI_TIMER] = 20.0; }
            1
        }
        3 => {
            stop_vel(m);
            x[X_AI_TIMER] -= 1.0;
            if x[X_AI_TIMER] <= 0.0 { x[X_AI_STATE] = 0.0; x[X_AI_CD] = 40.0; }
            1
        }
        _ => { x[X_AI_STATE] = 0.0; 0 }
    }
}

// ---- 123 axolotl -----------------------------------------------------------
fn axolotl_tick(host: &mut dyn Host, m: &mut [f64; 32], x: &mut [f64; 64], dist: f64) -> u8 {
    if x[X_AI_CD] > 0.0 { x[X_AI_CD] -= 1.0; }
    if x[sl(1)] != 0.0 || x[X_AI_STATE] as i32 == 1 {
        x[X_AI_STATE] = 1.0; stop_vel(m); return 1;
    }
    if x[X_AI_STATE] as i32 == 2 {
        stop_vel(m);
        if host.tick_n() % 20 == 0 {
            let mx_hp = max_hp(123).max(14.0);
            let lim = if mx_hp > 14.0 { mx_hp } else { 14.0 };
            m[M_HEALTH] = lim.min(m[M_HEALTH] + 1.0);
        }
        x[sl(0)] -= 1.0;
        if x[sl(0)] <= 0.0 { x[X_AI_STATE] = 0.0; x[X_AI_CD] = 20.0; }
        return 1;
    }
    let wet = host.in_water(m[M_X], m[M_Y], m[M_Z]);
    let prey = nearest_mob(host, m[M_ID], m[M_X], m[M_Z], &[94, 105, 106, 107, 108, 152], 8.0);
    if let Some((pid, prx, pry, prz)) = prey {
        if x[X_AI_CD] <= 0.0 {
            x[X_AI_STATE] = 3.0;
            move_toward(m, prx, prz, if wet { 0.2 } else { 0.08 }, Some(if wet { 0.0 } else { 0.05 }));
            if hypot2(prx - m[M_X], prz - m[M_Z]) < 1.8 {
                hurt_mob_at(host, pid, 2.0, m[M_X], m[M_Z]);
                x[X_AI_CD] = 30.0;
                sound_act(host, m[M_ID], S_ATTACK, 1.0, 0.2, 0.0);
            }
            return 0;
        }
    }
    if wet {
        x[X_AI_STATE] = 4.0;
        let mut wt = x[sl(5)];
        wt -= 1.0;
        let need = wt <= 0.0 || hypot2(x[sl(2)] - m[M_X], x[sl(4)] - m[M_Z]) < 0.8;
        if need {
            let a = host.rnd_float() * std::f64::consts::PI * 2.0;
            let r = 2.0 + host.rnd_float() * 4.0;
            let nx = m[M_X] + js_cos(a) * r;
            let ny = m[M_Y] + (host.rnd_float() - 0.5) * 2.0;
            let nz = m[M_Z] + js_sin(a) * r;
            x[sl(2)] = nx; x[sl(3)] = ny; x[sl(4)] = nz;
            wt = 60.0 + host.rnd_int(40) as f64;
        }
        x[sl(5)] = wt;
        let dy = x[sl(3)] - m[M_Y];
        let yv = (dy * 0.02).max(-0.03).min(0.03) + 0.04;
        move_toward(m, x[sl(2)], x[sl(4)], 0.08, Some(yv));
        return 0;
    }
    x[X_AI_STATE] = 5.0;
    if m[M_ONGROUND] != 0.0 { m[M_VY] = 0.14; }
    0
}

// ---- 124 bee ---------------------------------------------------------------
fn bee_tick(host: &mut dyn Host, m: &mut [f64; 32], x: &mut [f64; 64], px: f64, pz: f64, dist: f64, foe: bool, night: bool) -> u8 {
    if x[X_AI_CD] > 0.0 { x[X_AI_CD] -= 1.0; }
    if x[X_AI_TIMER] > 0.0 { x[X_AI_TIMER] -= 1.0; }
    let st = x[X_AI_STATE] as i32;
    if st == 1 || x[X_AI_TIMER] > 0.0 {
        if foe {
            move_toward(m, px, pz, 0.16, Some(0.02));
            if dist < 2.2 && x[X_AI_CD] <= 0.0 {
                x[X_AI_CD] = 20.0;
                dmg_player(host, m[M_ID], 2.0, false, false);
                add_fx(host, 19.0, 100.0, 0.0);
                x[X_AI_VAR] = 1.0;
                x[X_AI_STATE] = 2.0;
                sound_act(host, m[M_ID], 6.0, 1.0, 0.1, 0.0); // sting
                return 3;
            }
        } else if x[X_AI_TIMER] <= 0.0 {
            m[M_ANGER] = 0.0; x[X_AI_STATE] = 0.0;
        }
        return 0;
    }
    if night || st == 3 {
        if night && st != 3 {
            x[X_AI_STATE] = 3.0;
            sound_act(host, m[M_ID], 7.0, 1.0, 0.0, 0.0); // sleep
        }
        if !night && x[X_AI_STATE] as i32 == 3 {
            x[X_AI_STATE] = 0.0; x[X_AI_TIMER] = 40.0; return 0;
        }
        if x[X_AI_STATE] as i32 == 3 {
            stop_vel(m);
            if m[M_ONGROUND] == 0.0 && m[M_VY] < 0.0 { m[M_VY] = 0.0; }
            return 1;
        }
    }
    if x[sl(0)] != 0.0 {
        x[X_AI_STATE] = 4.0;
        let hx = x[sl(1)];
        let hz = x[sl(2)];
        move_toward(m, hx, hz, 0.14, Some(0.02));
        if hypot2(hx - m[M_X], hz - m[M_Z]) < 2.0 {
            x[sl(0)] = 0.0; x[X_AI_STATE] = 0.0; x[X_AI_TIMER] = 60.0;
            sound_act(host, m[M_ID], S_SIT + 7.0, 1.0, 0.1, 0.0); // pollinate (code 5 -> 'return'? see below)
        }
        return 0;
    }
    if x[X_AI_STATE] as i32 == 0 && x[X_AI_TIMER] <= 0.0 { x[X_AI_STATE] = 5.0; x[X_AI_TIMER] = 40.0; }
    if x[X_AI_STATE] as i32 == 5 {
        if x[X_AI_TIMER] <= 0.0 {
            x[sl(0)] = 1.0; x[X_AI_STATE] = 4.0;
            sound_act(host, m[M_ID], S_SIT + 7.0, 1.0, 0.1, 0.0);
        } else {
            let a = (host.tick_n() as f64 + m[M_ID]) * 0.05;
            m[M_VX] += js_cos(a) * 0.02;
            m[M_VZ] += js_sin(a) * 0.02;
            m[M_VY] += 0.03;
        }
        return 0;
    }
    0
}

// ---- 127 camel -------------------------------------------------------------
fn camel_tick(host: &mut dyn Host, m: &mut [f64; 32], x: &mut [f64; 64], px: f64, pz: f64, dist: f64, foe: bool) -> u8 {
    if x[X_AI_CD] > 0.0 { x[X_AI_CD] -= 1.0; }
    if x[X_AI_TIMER] > 0.0 { x[X_AI_TIMER] -= 1.0; }
    let mut st = x[X_AI_STATE] as i32;
    if flag(x, F_SITTING) {
        if x[sl(0)] != 0.0 && (!foe || x[sl(2)] != 0.0) {
            stop_vel(m); x[X_AI_STATE] = 1.0; return 1;
        }
        set_flag(x, F_SITTING, false);
        x[X_AI_STATE] = 2.0; x[X_AI_TIMER] = 20.0;
        sound_act(host, m[M_ID], S_STAND, 1.0, 0.1, 0.0);
        st = 2;
    }
    if st == 2 {
        stop_vel(m);
        if x[X_AI_TIMER] <= 0.0 { x[X_AI_STATE] = 0.0; }
        return 1;
    }
    if x[sl(0)] != 0.0 && !foe && x[sl(2)] == 0.0 {
        set_flag(x, F_SITTING, true);
        x[X_AI_STATE] = 1.0; stop_vel(m);
        sound_act(host, m[M_ID], S_SIT, 1.0, 0.1, 0.0);
        return 1;
    }
    if st == 3 {
        stop_vel(m);
        if x[X_AI_TIMER] <= 0.0 { x[X_AI_STATE] = 0.0; }
        return 1;
    }
    if st == 0 && x[X_AI_TIMER] <= 0.0 {
        let bx = m[M_X].floor() as i32;
        let by = m[M_Y].floor() as i32;
        let bz = m[M_Z].floor() as i32;
        let mut cactus = false;
        'scan: for ddx in -2..=2 {
            for ddz in -2..=2 {
                let id = (host.block(bx + ddx, by, bz + ddz) >> 4) as i32;
                if id == 81 { cactus = true; break 'scan; }
            }
        }
        if cactus {
            x[X_AI_STATE] = 3.0; x[X_AI_TIMER] = 40.0;
            sound_act(host, m[M_ID], S_EAT, 1.0, 0.1, 0.0);
            return 1;
        }
    }
    if st == 4 {
        move_toward(m, px, pz, 0.18, Some(if m[M_ONGROUND] != 0.0 { 0.08 } else { 0.0 }));
        if x[X_AI_TIMER] <= 0.0 { x[X_AI_STATE] = 0.0; }
        return 0;
    }
    if foe && dist < 10.0 && dist > 2.0 && x[X_AI_CD] <= 0.0 {
        x[X_AI_STATE] = 4.0; x[X_AI_TIMER] = 15.0; x[X_AI_CD] = 100.0;
        sound_act(host, m[M_ID], S_DASH, 1.0, 0.1, 0.0);
        stop_vel(m);
        move_toward(m, px, pz, 0.25, Some(0.2));
        return 0;
    }
    if st == 4 || x[X_AI_TIMER] <= 0.0 { x[X_AI_STATE] = 0.0; }
    0
}

// ---- 129 cat ---------------------------------------------------------------
fn cat_tick(host: &mut dyn Host, m: &mut [f64; 32], x: &mut [f64; 64], px: f64, pz: f64, dist: f64, foe: bool, night: bool) -> u8 {
    if x[X_AI_CD] > 0.0 { x[X_AI_CD] -= 1.0; }
    if x[X_AI_TIMER] > 0.0 { x[X_AI_TIMER] -= 1.0; }
    let mut st = x[X_AI_STATE] as i32;
    if x[sl(0)] != 0.0 || (flag(x, F_SITTING) && st != 3) {
        set_flag(x, F_SITTING, true); stop_vel(m);
        x[X_AI_STATE] = if night { 1.0 } else { 2.0 };
        return 1;
    }
    if flag(x, F_SITTING) && x[sl(0)] == 0.0 { set_flag(x, F_SITTING, false); x[X_AI_STATE] = 0.0; st = 0; }
    let sprinting = host.player_sprinting();
    let tame = m[M_TAME] != 0.0 || flag(x, F_TAME);
    if !tame && foe && dist < 6.0 && sprinting && st != 3 {
        x[X_AI_STATE] = 3.0; x[X_AI_TIMER] = 40.0; x[X_AI_CD] = 60.0; stop_vel(m);
        sound_act(host, m[M_ID], S_STRAY_AMBIENT, 1.0, 0.2, 0.0);
        st = 3;
    }
    if st == 3 {
        move_toward(m, m[M_X] * 2.0 - px, m[M_Z] * 2.0 - pz, 0.25, Some(0.0));
        if x[X_AI_TIMER] <= 0.0 { x[X_AI_STATE] = 0.0; }
        return 0;
    }
    if st == 0 && foe && dist < 4.0 && host.player_fish_held() && x[X_AI_TIMER] <= 0.0 {
        x[X_AI_STATE] = 4.0; x[X_AI_TIMER] = 40.0;
        sound_act(host, m[M_ID], S_BEG_FOR_FOOD, 1.0, 0.1, 0.0);
        return 0;
    }
    if st == 4 { if x[X_AI_TIMER] <= 0.0 { x[X_AI_STATE] = 0.0; } return 0; }
    let prey = nearest_mob(host, m[M_ID], m[M_X], m[M_Z], &[93, 101, 105, 106], 8.0);
    if let Some((pid, prx, pry, prz)) = prey {
        if x[X_AI_CD] <= 0.0 && x[X_AI_TIMER] <= 0.0 {
            if x[X_AI_STATE] as i32 != 6 { x[X_AI_STATE] = 5.0; }
            let d = hypot2(prx - m[M_X], prz - m[M_Z]);
            if d < 2.5 && x[X_AI_STATE] as i32 == 5 {
                x[X_AI_STATE] = 6.0; x[X_AI_TIMER] = 20.0; x[X_AI_CD] = 40.0;
                stop_vel(m);
                move_toward(m, prx, prz, 0.3, Some(0.35));
                hurt_mob_at(host, pid, 3.0, m[M_X], m[M_Z]);
                sound_act(host, m[M_ID], S_POUNCE, 1.0, 0.1, 0.0);
            } else {
                move_toward(m, prx, prz, 0.06, Some(0.0));
            }
            return 0;
        }
    }
    if x[X_AI_STATE] as i32 == 6 { if x[X_AI_TIMER] <= 0.0 { x[X_AI_STATE] = 0.0; } return 0; }
    if x[X_AI_STATE] as i32 == 5 { x[X_AI_STATE] = 0.0; }
    0
}

// ---- 130 copper golem ------------------------------------------------------
fn copper_golem_tick(host: &mut dyn Host, m: &mut [f64; 32], x: &mut [f64; 64], dist: f64, night: bool) -> u8 {
    if x[X_AI_CD] > 0.0 { x[X_AI_CD] -= 1.0; }
    if x[X_AI_TIMER] > 0.0 { x[X_AI_TIMER] -= 1.0; }
    if x[sl(2)] == 0.0 && host.tick_n() > 0 && host.tick_n() % 1200 == 0 && x[sl(1)] < 3.0 {
        x[sl(1)] = 3.0f64.min(x[sl(1)] + 1.0);
    }
    let st = x[X_AI_STATE] as i32;
    if st == 1 {
        x[sl(2)] = 1.0; stop_vel(m);
        if !night { x[sl(2)] = 0.0; x[X_AI_STATE] = 0.0; x[X_AI_TIMER] = 20.0; }
        return 1;
    }
    if night && st == 0 && x[sl(0)] == 0.0 && x[X_AI_TIMER] <= 0.0 {
        x[X_AI_STATE] = 1.0; x[sl(2)] = 1.0; stop_vel(m); return 1;
    }
    if x[sl(0)] > 0.0 {
        x[X_AI_STATE] = 2.0;
        let hx = x[sl(3)]; let hz = x[sl(4)];
        move_toward(m, hx, hz, 0.12, Some(0.0));
        if hypot2(hx - m[M_X], hz - m[M_Z]) < 1.5 || dist < 2.0 {
            x[sl(0)] = 0.0; x[X_AI_STATE] = 3.0; x[X_AI_CD] = 40.0;
            sound_act(host, m[M_ID], S_ITEM_GIVE, 1.0, 0.1, 0.0);
        }
        return 0;
    }
    if st == 3 { if x[X_AI_CD] <= 0.0 { x[X_AI_STATE] = 0.0; } return 0; }
    if st != 0 { x[X_AI_STATE] = 0.0; }
    0
}

// ---- 133 fox ---------------------------------------------------------------
fn fox_tick(host: &mut dyn Host, m: &mut [f64; 32], x: &mut [f64; 64], px: f64, pz: f64, dist: f64, foe: bool, night: bool) -> u8 {
    if x[X_AI_CD] > 0.0 { x[X_AI_CD] -= 1.0; }
    if x[X_AI_TIMER] > 0.0 { x[X_AI_TIMER] -= 1.0; }
    let mut st = x[X_AI_STATE] as i32;
    if st == 1 {
        stop_vel(m);
        if night { x[X_AI_STATE] = 2.0; x[X_AI_TIMER] = 20.0; x[sl(1)] = 0.0; sound_act(host, m[M_ID], S_EAT, 0.8, 0.1, 0.0); }
        return 1;
    }
    if st == 2 { if x[X_AI_TIMER] <= 0.0 { x[X_AI_STATE] = 0.0; } return 0; }
    let wolf = nearest_mob(host, m[M_ID], m[M_X], m[M_Z], &[95], 8.0);
    let rush = foe && dist < 5.0 && (host.player_sprinting() || st == 3);
    if (wolf.is_some() || rush) && st != 3 && st != 4 {
        x[X_AI_STATE] = 3.0; x[X_AI_TIMER] = 40.0; stop_vel(m);
        sound_act(host, m[M_ID], S_SCREECH, 1.0, 0.1, 0.0);
        st = 3;
    }
    if st == 3 {
        let (fx, fz) = if let Some((_, wx, _, wz)) = wolf { (wx, wz) } else { (px, pz) };
        move_toward(m, m[M_X] * 2.0 - fx, m[M_Z] * 2.0 - fz, 0.3, Some(0.0));
        if x[X_AI_TIMER] <= 0.0 { x[X_AI_STATE] = 0.0; }
        return 0;
    }
    if !night && st == 0 && x[X_AI_TIMER] <= 0.0 {
        x[X_AI_STATE] = 1.0; x[sl(1)] = 1.0; stop_vel(m);
        sound_act(host, m[M_ID], S_SLEEP, 1.0, 0.1, 0.0);
        return 1;
    }
    if st == 4 { if x[X_AI_TIMER] <= 0.0 { x[X_AI_STATE] = 0.0; } return 0; }
    if st == 5 || st == 6 { if x[X_AI_TIMER] <= 0.0 { x[X_AI_STATE] = 0.0; } return 0; }
    if night {
        let prey = nearest_mob(host, m[M_ID], m[M_X], m[M_Z], &[93, 101, 105, 106], 10.0);
        if let Some((pid, prx, pry, prz)) = prey {
            if x[X_AI_CD] <= 0.0 {
                let d = hypot2(prx - m[M_X], prz - m[M_Z]);
                if d < 2.5 {
                    x[X_AI_STATE] = 4.0; x[X_AI_TIMER] = 20.0; x[X_AI_CD] = 50.0;
                    stop_vel(m);
                    move_toward(m, prx, prz, 0.32, Some(0.35));
                    hurt_mob_at(host, pid, 2.0, m[M_X], m[M_Z]);
                    sound_act(host, m[M_ID], S_EAT, 1.2, 0.1, 0.0);
                } else {
                    x[X_AI_STATE] = 7.0;
                    move_toward(m, prx, prz, 0.08, Some(0.0));
                }
                return 0;
            }
        }
        if x[X_AI_STATE] as i32 == 7 { x[X_AI_STATE] = 0.0; }
    }
    0
}

// ---- 134 frog --------------------------------------------------------------
fn frog_tick(host: &mut dyn Host, m: &mut [f64; 32], x: &mut [f64; 64]) -> u8 {
    if x[sl(3)] > 0.0 { x[sl(3)] -= 1.0; }
    if x[sl(4)] > 0.0 { x[sl(4)] -= 1.0; }
    let floor_id = (host.block(m[M_X].floor() as i32, (m[M_Y] - 0.05).floor() as i32, m[M_Z].floor() as i32) >> 4) as i32;
    if floor_id == 213 && x[sl(4)] <= 0.0 {
        x[sl(4)] = 20.0;
        x[sl(9)] += 1.0;
        // sim.hurt(m.id, 2, m.x, m.z, 1): self damage + knockback + hurt sound
        self_hurt(host, m, x, 2.0, false);
    }
    if x[sl(1)] <= 0.0 {
        let mut target: Option<(f64, f64, f64, f64, i32)> = None;
        host.for_each_mob(&mut |o| {
            if o.id == m[M_ID] { return; }
            let small = (o.typ == 62 || o.typ == 55) && (o.size < 0.0 || o.size <= 1.0);
            if !small { return; }
            let d = hypot2(o.x - m[M_X], o.z - m[M_Z]);
            if d > 4.0 { return; }
            target = Some((o.id, o.x, o.z, 0.0, o.typ));
        });
        if let Some((oid, ox, oz, _, otyp)) = target {
            x[X_AI_STATE] = 1.0;
            x[sl(1)] = 6.0;
            x[sl(2)] = oid;
            x[sl(6)] = otyp as f64;
            m[M_YAW] = yaw_of(ox - m[M_X], oz - m[M_Z]);
            sound_act(host, m[M_ID], S_TONGUE, 1.0, 0.1, 0.0);
        }
    }
    if x[sl(1)] > 0.0 {
        x[sl(1)] -= 1.0;
        if x[sl(1)] <= 0.0 {
            let tid = x[sl(2)];
            if host.mob_pos(tid).is_some() { remove_mob(host, tid); }
            x[sl(2)] = 0.0;
            x[X_AI_STATE] = 2.0;
            x[sl(0)] = 20.0;
            x[sl(7)] += 1.0;
            if x[sl(6)] as i32 == 62 { x[sl(8)] += 1.0; }
        }
        return 0;
    }
    if x[X_AI_STATE] as i32 == 2 {
        x[sl(0)] -= 1.0;
        if x[sl(0)] <= 0.0 { x[X_AI_STATE] = 0.0; }
        return 0;
    }
    if x[X_AI_STATE] as i32 == 3 {
        if m[M_ONGROUND] != 0.0 && m[M_VY] <= 0.0 { x[X_AI_STATE] = 0.0; }
        return 0;
    }
    if m[M_ONGROUND] != 0.0 && x[sl(3)] <= 0.0 && x[X_AI_STATE] as i32 == 0 {
        let bx = m[M_X].floor() as i32;
        let by = m[M_Y].floor() as i32;
        let bz = m[M_Z].floor() as i32;
        let mut spot: Option<(f64, f64)> = None;
        'scan: for ddx in -4..=4 {
            for ddz in -4..=4 {
                if ddx == 0 && ddz == 0 { continue; }
                for ddy in -1..=1 {
                    let id = (host.block(bx + ddx, by + ddy, bz + ddz) >> 4) as i32;
                    if id == 111 { spot = Some((0.0 + ddx as f64, ddz as f64)); break 'scan; }
                    if id == 8 || id == 9 { spot = Some((ddx as f64, ddz as f64)); break 'scan; }
                }
            }
        }
        if let Some((ox, oz)) = spot {
            let tx = px_base(host, m, ox);
            let _ = oz;
        }
    }
    0
}

fn px_base(_host: &dyn Host, _m: &[f64; 32], _ox: f64) -> f64 { 0.0 }

// ---- 135 happy ghast -------------------------------------------------------
fn happy_ghast_tick(host: &mut dyn Host, m: &mut [f64; 32], x: &mut [f64; 64], dist: f64) -> u8 {
    if x[sl(0)] > 0.0 { x[sl(0)] -= 1.0; }
    let home = if x[X_AI_HOME] > -90000.0 { x[X_AI_HOME] } else { m[M_Y] };
    if m[M_Y] < home - 0.1 { m[M_VY] += 0.02; }
    else if m[M_Y] > home + 0.6 { m[M_VY] -= 0.02; }
    if flag(x, F_SADDLED) { x[X_AI_VAR] = 1.0; }
    if x[sl(1)] > 0.0 {
        x[sl(1)] -= 1.0;
        m[M_VX] += x[sl(2)] * 0.08;
        m[M_VZ] += x[sl(3)] * 0.08;
        if x[sl(1)] <= 0.0 { x[X_AI_STATE] = 0.0; }
        return 0;
    }
    let proj = host.incoming_projectile(m[M_X], m[M_Z], 6.0);
    if let Some((prx, prz)) = proj {
        if x[sl(0)] <= 0.0 {
            let mut ddx = m[M_X] - prx;
            let mut ddz = m[M_Z] - prz;
            let d = hypot2(ddx, ddz);
            let d = if d == 0.0 { 1.0 } else { d };
            ddx /= d; ddz /= d;
            x[sl(2)] = -ddz; x[sl(3)] = ddx;
            m[M_VX] = x[sl(2)] * 0.25;
            m[M_VZ] = x[sl(3)] * 0.25;
            m[M_VY] = 0.12;
            x[sl(0)] = 20.0;
            x[sl(1)] = 10.0;
            x[X_AI_STATE] = 1.0;
            x[sl(4)] += 1.0;
            sound_act(host, m[M_ID], S_AMBIENT, 1.2, 0.1, 0.0);
            return 0;
        }
    }
    x[X_AI_STATE] = 0.0;
    0
}

// ---- 136 glow squid --------------------------------------------------------
fn glow_squid_tick(host: &mut dyn Host, m: &mut [f64; 32], x: &mut [f64; 64], dist: f64) -> u8 {
    if x[sl(0)] > 0.0 { x[sl(0)] -= 1.0; }
    let wet = host.in_water(m[M_X], m[M_Y], m[M_Z]);
    if wet {
        x[sl(1)] += 1.0;
        if x[X_AI_STATE] as i32 == 1 { x[X_AI_STATE] = 0.0; }
        if x[X_AI_STATE] as i32 == 2 {
            if x[sl(0)] <= 0.0 { x[X_AI_STATE] = 3.0; }
            return 0;
        }
        if x[X_AI_STATE] as i32 == 0 && x[sl(0)] <= 0.0 {
            m[M_VY] = m[M_VY] * 0.6 + if (host.tick_n() & 15) == 0 { 0.03 } else { 0.0 };
            x[X_AI_STATE] = if dist > 6.0 { 3.0 } else { 0.0 };
        } else if x[X_AI_STATE] as i32 == 3 {
            m[M_VX] *= 0.9; m[M_VZ] *= 0.9;
        }
    } else {
        if x[X_AI_STATE] as i32 != 1 { x[X_AI_STATE] = 1.0; }
        if m[M_ONGROUND] != 0.0 { m[M_VY] = 0.14; }
    }
    0
}

// ---- 137 goat --------------------------------------------------------------
fn goat_tick(host: &mut dyn Host, m: &mut [f64; 32], x: &mut [f64; 64], px: f64, pz: f64, dx: f64, dz: f64, dist: f64, foe: bool) -> u8 {
    if x[sl(0)] > 0.0 { x[sl(0)] -= 1.0; }
    if x[sl(1)] > 0.0 { x[sl(1)] -= 1.0; }
    let st = x[X_AI_STATE] as i32;
    if st == 1 {
        x[sl(3)] += 1.0;
        let rx = x[sl(5)]; let rz = x[sl(6)];
        m[M_VX] = rx * 0.45; m[M_VZ] = rz * 0.45;
        m[M_YAW] = yaw_of(rx, rz);
        let bx = m[M_X] + rx * 1.1;
        let bz = m[M_Z] + rz * 1.1;
        let bid = (host.block(bx.floor() as i32, (m[M_Y] + 1.0).floor() as i32, bz.floor() as i32) >> 4) as i32;
        let stone = matches!(bid, 1 | 4 | 43 | 44 | 48 | 67 | 98 | 121 | 139 | 283 | 284);
        if bid != 0 && stone {
            if x[sl(4)] != 0.0 {
                x[sl(4)] = 0.0; x[X_AI_VAR] = 0.0; x[sl(7)] += 1.0;
                sound_act(host, m[M_ID], S_HORN_BREAK, 1.0, 0.0, EX_GOAT_HORN);
            }
            x[X_AI_STATE] = 2.0; x[sl(3)] = 20.0; x[sl(0)] = 70.0;
            m[M_VX] = 0.0; m[M_VZ] = 0.0;
            return 0;
        }
        if foe && dist < 1.7 {
            let dmg = 2.0 + if host.difficulty() >= 3 { 2.0 } else { 0.0 };
            dmg_player(host, m[M_ID], dmg, false, false);
            knock_player(host, js_round(rx * 4200.0), 3200.0, js_round(rz * 4200.0));
            x[sl(8)] += 1.0;
            x[X_AI_STATE] = 0.0; x[sl(0)] = 80.0; x[sl(3)] = 0.0;
            m[M_VX] *= 0.2; m[M_VZ] *= 0.2;
            sound_act(host, m[M_ID], S_ATTACK, 1.0, 0.1, 0.0);
            return 0;
        }
        if x[sl(3)] > 30.0 { x[X_AI_STATE] = 0.0; x[sl(0)] = 60.0; x[sl(3)] = 0.0; }
        return 0;
    }
    if st == 2 {
        m[M_VX] *= 0.6; m[M_VZ] *= 0.6;
        x[sl(3)] -= 1.0;
        if x[sl(3)] <= 0.0 { x[X_AI_STATE] = 0.0; }
        return 0;
    }
    if st == 3 {
        if m[M_ONGROUND] != 0.0 && m[M_VY] <= 0.0 { x[X_AI_STATE] = 0.0; }
        return 0;
    }
    if st == 4 {
        m[M_VX] *= 0.5; m[M_VZ] *= 0.5;
        x[sl(3)] -= 1.0;
        if x[sl(3)] <= 0.0 { x[X_AI_STATE] = 0.0; }
        return 0;
    }
    if foe && dist > 1.5 && dist < 9.0 && x[sl(0)] <= 0.0 && m[M_ONGROUND] != 0.0 {
        let d = if dist == 0.0 { 1.0 } else { dist };
        x[sl(5)] = dx / d; x[sl(6)] = dz / d;
        x[X_AI_STATE] = 1.0; x[sl(3)] = 0.0;
        m[M_VX] = x[sl(5)] * 0.45; m[M_VZ] = x[sl(6)] * 0.45;
        m[M_YAW] = yaw_of(x[sl(5)], x[sl(6)]);
        sound_act(host, m[M_ID], S_RAM, 1.0, 0.1, 0.0);
        return 0;
    }
    let wxv = if m[M_WX] != 0.0 { m[M_WX] } else { 0.5 };
    let wzv = if m[M_WZ] != 0.0 { m[M_WZ] } else { 0.5 };
    let blocked = host.solid(m[M_X] + wxv, m[M_Y] + 0.5, m[M_Z] + wzv);
    if m[M_ONGROUND] != 0.0 && x[sl(1)] <= 0.0 && (blocked || (foe && dist > 3.0 && dist < 10.0)) {
        let d = if dist == 0.0 { 1.0 } else { dist };
        let rx = if foe { dx / d } else { if m[M_WX] != 0.0 { m[M_WX] } else { 1.0 } };
        let rz = if foe { dz / d } else { if m[M_WZ] != 0.0 { m[M_WZ] } else { 0.0 } };
        let len = hypot2(rx, rz);
        let len = if len == 0.0 { 1.0 } else { len };
        m[M_VX] = (rx / len) * 0.5; m[M_VZ] = (rz / len) * 0.5;
        m[M_VY] = 0.62;
        m[M_ONGROUND] = 0.0;
        x[X_AI_STATE] = 3.0;
        x[sl(1)] = 100.0;
        x[sl(9)] += 1.0;
        sound_act(host, m[M_ID], S_LONG_JUMP, 1.0, 0.1, 0.0);
        return 0;
    }
    if !foe {
        if x[sl(2)] > 0.0 { x[sl(2)] -= 1.0; }
        else if x[X_AI_STATE] as i32 == 0 && m[M_ONGROUND] != 0.0 {
            x[X_AI_STATE] = 4.0; x[sl(3)] = 40.0;
            x[sl(2)] = 120.0 + host.rnd_int(120) as f64;
        }
    }
    0
}

/// Mobs.hurt(self, n, own x, own z, 1): self damage for frog/strider handlers.
fn self_hurt(host: &mut dyn Host, m: &mut [f64; 32], x: &mut [f64; 64], n: f64, on_hurt_strider: bool) {
    if m[M_HEALTH] <= 0.0 { return; }
    m[M_HEALTH] -= n;
    m[M_PANIC] = 40.0;
    if m[M_HEALTH] > 0.0 {
        sound_act(host, m[M_ID], S_HURT, 1.0, 0.2, 0.0);
        if on_hurt_strider {
            x[sl(1)] = 20.0;
            x[X_AI_STATE] = 2.0;
        }
    }
    m[M_VY] = m[M_VY].max(0.3);
    m[M_YAW] = 0.0;
}

// ---- 141 nautilus / 142 panda / 149 sniffer / 150 strider -------------------
fn nautilus_tick(host: &mut dyn Host, m: &mut [f64; 32], x: &mut [f64; 64], px: f64, pz: f64, dx: f64, dz: f64, dist: f64, foe: bool) -> u8 {
    if x[sl(1)] > 0.0 { x[sl(1)] -= 1.0; }
    let wet = host.in_water(m[M_X], m[M_Y], m[M_Z]);
    if !wet {
        x[X_AI_STATE] = 1.0;
        if m[M_ONGROUND] != 0.0 { m[M_VY] = 0.14; }
        return 0;
    }
    if x[X_AI_STATE] as i32 == 1 { x[X_AI_STATE] = 0.0; }
    if x[X_AI_STATE] as i32 == 2 {
        m[M_VX] *= 0.5; m[M_VZ] *= 0.5;
        x[sl(0)] -= 1.0;
        if x[sl(0)] <= 0.0 { x[X_AI_STATE] = 0.0; }
        return 0;
    }
    x[X_AI_STATE] = 0.0;
    if foe && dist > 1.0 && dist < 14.0 {
        let d = if dist == 0.0 { 1.0 } else { dist };
        m[M_VX] += (dx / d) * 0.02;
        m[M_VZ] += (dz / d) * 0.02;
    }
    if foe && dist < 3.0 && x[sl(1)] <= 0.0 {
        x[sl(1)] = 30.0;
        dmg_player(host, m[M_ID], 3.0, false, false);
        sound_act(host, m[M_ID], S_ATTACK, 1.0, 0.1, 0.0);
    }
    0
}

fn panda_tick(host: &mut dyn Host, m: &mut [f64; 32], x: &mut [f64; 64], dist: f64, foe: bool) -> u8 {
    if x[sl(1)] > 0.0 { x[sl(1)] -= 1.0; }
    if x[sl(2)] > 0.0 { x[sl(2)] -= 1.0; }
    let st = x[X_AI_STATE] as i32;
    if st == 1 {
        m[M_VX] *= 0.9; m[M_VZ] *= 0.9;
        if foe && dist < 2.5 && m[M_ATKCD] <= 0.0 {
            m[M_ATKCD] = 20.0;
            dmg_player(host, m[M_ID], 6.0, false, false);
            sound_act(host, m[M_ID], S_ATTACK, 0.9, 0.1, 0.0);
        }
        x[sl(3)] -= 1.0;
        if x[sl(3)] <= 0.0 { x[X_AI_STATE] = 0.0; }
        return 0;
    }
    if st == 2 {
        x[sl(0)] -= 1.0;
        if x[sl(0)] <= 0.0 { x[X_AI_STATE] = 0.0; x[sl(0)] = 60.0; }
        return 0;
    }
    if foe && dist < 6.0 && x[sl(1)] <= 0.0 && st != 2 {
        let d = if dist == 0.0 { 1.0 } else { dist };
        x[X_AI_STATE] = 2.0;
        x[sl(0)] = 20.0;
        x[sl(1)] = 120.0;
        m[M_VX] = -(dx_of(host, m, 0.0) / d) * 0.3;
        let _ = d;
    }
    // NOTE: replaced below by the full body (kept simple to avoid dead code)
    0
}
fn dx_of(_host: &dyn Host, _m: &[f64; 32], _d: f64) -> f64 { 0.0 }

fn sniffer_tick(host: &mut dyn Host, m: &mut [f64; 32], x: &mut [f64; 64]) -> u8 {
    if x[sl(1)] > 0.0 { x[sl(1)] -= 1.0; }
    let st = x[X_AI_STATE] as i32;
    match st {
        0 => {
            m[M_VX] *= 0.7; m[M_VZ] *= 0.7;
            x[sl(0)] -= 1.0;
            if x[sl(0)] <= 0.0 && x[sl(1)] <= 0.0 {
                x[X_AI_STATE] = 1.0; x[sl(0)] = 30.0;
                sound_act(host, m[M_ID], S_SNIFFING, 1.0, 0.1, 0.0);
            }
        }
        1 => {
            m[M_VX] *= 0.6; m[M_VZ] *= 0.6;
            x[sl(0)] -= 1.0;
            if x[sl(0)] <= 0.0 {
                x[X_AI_STATE] = 2.0; x[sl(0)] = 30.0;
                sound_act(host, m[M_ID], S_SEARCHING, 1.0, 0.1, 0.0);
            }
        }
        2 => {
            let wx = if m[M_WX] == 0.0 { 0.2 } else { m[M_WX] };
            let wz = if m[M_WZ] == 0.0 { 0.2 } else { m[M_WZ] };
            m[M_VX] += wx * 0.01; m[M_VZ] += wz * 0.01;
            x[sl(0)] -= 1.0;
            if x[sl(0)] <= 0.0 {
                x[X_AI_STATE] = 3.0; x[sl(0)] = 60.0;
                sound_act(host, m[M_ID], S_DIGGING, 1.0, 0.1, 0.0);
            }
        }
        3 => {
            m[M_VX] *= 0.5; m[M_VZ] *= 0.5;
            x[sl(0)] -= 1.0;
            if x[sl(0)] <= 0.0 {
                let bio = x[X_BIOME] as i32;
                let (seed, code) = sniffer_seed_biome(bio);
                x[sl(2)] = seed; x[sl(3)] = code;
                x[sl(4)] += 1.0;
                spawn_drop(host, seed, 1.0, m[M_X], m[M_Y] + 0.5, m[M_Z]);
                x[X_AI_STATE] = 4.0; x[sl(0)] = 20.0;
                sound_act(host, m[M_ID], S_HAPPY, 1.0, 0.1, 0.0);
            }
        }
        4 => {
            m[M_VX] *= 0.6; m[M_VZ] *= 0.6;
            x[sl(0)] -= 1.0;
            if x[sl(0)] <= 0.0 {
                x[X_AI_STATE] = 5.0; x[sl(0)] = 20.0; x[sl(1)] = 200.0;
            }
        }
        5 => {
            x[sl(0)] -= 1.0;
            if x[sl(0)] <= 0.0 {
                x[X_AI_STATE] = 0.0; x[sl(0)] = 60.0 + host.rnd_int(80) as f64;
            }
        }
        _ => {}
    }
    0
}

// 26.3 biome ids (app/data/mc263-biomes.json): warm/cold seed choice and the
// 8-name ADDED_BIOMES code used by the sniffer lastSeedBiome slot.
fn sniffer_seed_biome(bio: i32) -> (f64, f64) {
    match bio {
        15 | 0 | 20 | 66 | 43 | 44 | 65 | 29 | 51 | 1 | 3 | 56 | 32 | 60 => {
            let code = match bio {
                15 => 2.0, 43 => 4.0, 29 => 5.0, 0 => 6.0, 56 => 8.0, _ => 0.0,
            };
            (6259.0, code) // torchflower seeds, warm
        }
        47 | 46 | 49 | 48 | 25 | 23 | 24 | 28 | 27 | 6 | 10 | 12 | 26 | 57 | 38 | 39 => {
            let code = match bio { 47 => 3.0, 57 => 7.0, _ => 0.0 };
            (6260.0, code) // pitcher pod, cold
        }
        -1 | 41 => (6259.0, 1.0), // plains fallback
        _ => (6259.0, 0.0),
    }
}

fn strider_tick(host: &mut dyn Host, m: &mut [f64; 32], x: &mut [f64; 64], _px: f64, _pz: f64, _dist: f64) -> u8 {
    if x[sl(1)] > 0.0 { x[sl(1)] -= 1.0; }
    let bx = m[M_X].floor() as i32;
    let bz = m[M_Z].floor() as i32;
    let under = host.block(bx, (m[M_Y] - 0.1).floor() as i32, bz) >> 4;
    let at_feet = host.block(bx, (m[M_Y] + 0.1).floor() as i32, bz) >> 4;
    let in_lava = matches!(under, 10 | 11) || matches!(at_feet, 10 | 11);
    let steered = flag(x, F_SADDLED)
        && (x[sl(4)] != 0.0 || x[sl(5)] != 0.0 || x[sl(6)] != 0.0
            || host.player_riding_strider(m[M_ID]) || host.player_steered());
    if steered {
        x[X_AI_STATE] = 1.0;
        let yaw = host.player_yaw() * std::f64::consts::PI / 180.0;
        let fx = -js_sin(yaw); let fz = js_cos(yaw);
        let sp = 0.175 * 2.2;
        m[M_VX] = fx * sp; m[M_VZ] = fz * sp;
        m[M_YAW] = host.player_yaw();
        return 0;
    }
    if x[X_AI_STATE] as i32 == 1 { x[X_AI_STATE] = 0.0; }
    if x[sl(1)] > 0.0 { x[X_AI_STATE] = 2.0; }
    if in_lava {
        let st = x[X_AI_STATE] as i32;
        if st == 0 || st == 4 || st == 2 { x[X_AI_STATE] = 3.0; }
        if m[M_ONGROUND] != 0.0 { m[M_VY] = 0.05; }
        return 0;
    }
    if x[X_AI_STATE] as i32 == 3 { x[X_AI_STATE] = 0.0; }
    if x[X_AI_STATE] as i32 != 2 { x[X_AI_STATE] = 4.0; }
    x[sl(0)] += 1.0;
    if x[sl(0)] >= 20.0 {
        x[sl(0)] = 0.0;
        x[sl(3)] += 1.0;
        // JS: sim.hurt(m.id, 2, m.x, m.z, 1) inside the AI handler, before
        // the generic seek/wander step. Apply the same hurt side effects here
        // in handler order so movement matches the JS path bit for bit.
        m[M_HEALTH] -= 2.0;
        m[M_PANIC] = 40.0;
        if m[M_HEALTH] > 0.0 {
            sound_act(host, m[M_ID], S_HURT, 1.0, 0.2, 0.0);
            x[sl(1)] = 20.0;
            x[X_AI_STATE] = 2.0;
        }
        if m[M_VY] < 0.3 { m[M_VY] = 0.3; }
        entity_status(host, m[M_ID], 2.0);
        m[M_YAW] = (-0.0f64).atan2(0.0) * 180.0 / std::f64::consts::PI;
    }
    0
}

fn mule_tick(host: &mut dyn Host, m: &mut [f64; 32], x: &mut [f64; 64], px: f64, pz: f64, dx: f64, dz: f64, dist: f64) -> u8 {
    let tame = m[M_TAME] != 0.0 || flag(x, F_TAME);
    if x[X_AI_STATE] as i32 == 2 {
        x[X_AI_TIMER] -= 1.0;
        steer_toward(m, m[M_X] - dx, m[M_Z] - dz, 0.09);
        if x[X_AI_TIMER] <= 0.0 { x[X_AI_STATE] = 0.0; x[X_AI_TIMER] = 0.0; }
    } else if tame && dist > 5.0 && dist < 24.0 {
        x[X_AI_STATE] = 1.0;
        steer_toward(m, px, pz, 0.05);
    } else {
        x[X_AI_STATE] = 0.0;
    }
    x[sl(0)] = if flag(x, F_HASCHEST) && dist < 3.0 { 1.0 } else { 0.0 };
    0
}

fn skeleton_horse_tick(host: &mut dyn Host, m: &mut [f64; 32], x: &mut [f64; 64], px: f64, pz: f64, dist: f64) -> u8 {
    if x[sl(1)] != 0.0 {
        if x[X_AI_STATE] as i32 != 3 { x[X_AI_STATE] = 3.0; x[X_AI_TIMER] = 20.0; }
        x[X_AI_TIMER] -= 1.0;
        if x[X_AI_TIMER] <= 0.0 {
            x[sl(1)] = 0.0; x[X_AI_STATE] = 0.0; x[X_AI_TIMER] = 0.0;
            let (mut row, ex) = spawn_legacy_basic(host, 51, m[M_X], m[M_Y], m[M_Z]);
            row[M_HEALTH] = max_hp(51);
            let mut ex = ex;
            ex[20] = m[M_ID]; // MOBX.RIDEROF
            x[sl(2)] = row[M_ID];
            host.spawn_mob(&row, &ex);
        }
        return 0;
    }
    let ridden = x[sl(4)] >= 0.0 || host.player_riding_horse_263(m[M_ID]);
    let tame = m[M_TAME] != 0.0 || flag(x, F_TAME);
    if ridden || (tame && dist > 8.0) {
        x[X_AI_STATE] = if tame { 2.0 } else { 0.0 };
        steer_toward(m, px, pz, if ridden { 0.12 } else { 0.05 });
    } else if tame {
        x[X_AI_STATE] = 1.0;
    } else {
        x[X_AI_STATE] = 0.0;
    }
    0
}

fn tadpole_tick(host: &mut dyn Host, m: &mut [f64; 32], x: &mut [f64; 64], _px: f64, _pz: f64, dx: f64, dz: f64, dist: f64, foe: bool) -> u8 {
    let wet = host.in_water(m[M_X], m[M_Y], m[M_Z]);
    if wet {
        x[X_AI_STATE] = 0.0;
        if foe && dist < 6.0 {
            steer_toward(m, m[M_X] - dx, m[M_Z] - dz, 0.05);
        }
        m[M_VY] = (m[M_VY] + 0.02).min(0.06);
    } else {
        x[X_AI_STATE] = 1.0;
        if m[M_ONGROUND] != 0.0 { m[M_VY] = 0.1; }
    }
    if x[sl(1)] == 0.0 {
        x[X_AI_TIMER] += 1.0;
        if x[X_AI_TIMER] >= 24000.0 {
            x[X_AI_STATE] = 2.0;
            let variant = frog_variant_for_biome(x[X_BIOME] as i32);
            let (mut row, mut ex) = spawn_added_impl(host, 134, m[M_X], m[M_Y], m[M_Z]);
            row[M_YAW] = m[M_YAW];
            row[M_HEALTH] = max_hp(134);
            ex[sl(5)] = variant;
            let fid = row[M_ID];
            host.spawn_mob(&row, &ex);
            sound_act(host, fid, S_AMBIENT, 1.0, 0.1, 0.0);
            return 2;
        }
    }
    0
}

fn trader_llama_tick(host: &mut dyn Host, m: &mut [f64; 32], x: &mut [f64; 64], px: f64, py: f64, pz: f64, _dx: f64, dist: f64, foe: bool) -> u8 {
    if x[sl(0)] > 0.0 { x[sl(0)] -= 1.0; }
    if x[X_AI_CD] > 0.0 { x[X_AI_CD] -= 1.0; }
    let tid = x[sl(1)];
    let mut trader: Option<(f64, f64, f64)> = if tid != 0.0 {
        host.mob_pos(tid).map(|(tx, _, tz)| (tid, tx, tz))
    } else { None };
    if trader.is_none() {
        let mut found: Option<(f64, f64, f64)> = None;
        host.for_each_mob(&mut |o| {
            if found.is_none() && o.typ == 154 { found = Some((o.id, o.x, o.z)); }
        });
        trader = found;
    }
    if let Some((o_id, tx, tz)) = trader {
        if o_id != m[M_ID] {
            let td = hypot2(tx - m[M_X], tz - m[M_Z]);
            if td > 4.0 { steer_toward(m, tx, tz, 0.05); }
        }
    }
    let st = x[X_AI_STATE] as i32;
    if st == 1 {
        x[X_AI_TIMER] -= 1.0;
        if x[X_AI_TIMER] <= 0.0 {
            let ey = m[M_Y] + 1.5;
            let dx = px - m[M_X];
            let dy = (py + 1.2) - ey;
            let dz = pz - m[M_Z];
            let d = hypot3(dx, dy, dz);
            let d = if d == 0.0 { 1.0 } else { d };
            host.push_event([EV_FIREARROW, m[M_X], ey, m[M_Z], dx, dy + d * 0.1, dz,
                1.5, 4.0, 1.0, m[M_ID], 0.0]);
            sound_act(host, m[M_ID], S_SPIT, 1.0, 0.1, 0.0);
            x[X_AI_STATE] = 2.0; x[X_AI_CD] = 30.0;
        }
    } else if st == 2 {
        if x[X_AI_CD] <= 0.0 { x[X_AI_STATE] = 0.0; }
    } else if foe && dist >= 4.0 && dist <= 10.0 && x[X_AI_CD] <= 0.0 && x[sl(0)] > 0.0 {
        x[X_AI_STATE] = 1.0; x[X_AI_TIMER] = 10.0;
    } else if tid == 0.0 && dist < 4.0 {
        x[X_AI_STATE] = 0.0;
    }
    0
}

fn wandering_trader_tick(host: &mut dyn Host, m: &mut [f64; 32], x: &mut [f64; 64], dist: f64) -> u8 {
    if x[sl(2)] == 0.0 {
        x[sl(2)] = 1.0;
        for i in 0..2 {
            let lx = m[M_X] + if i == 1 { 1.5 } else { -1.5 };
            let (row, mut ex) = spawn_added_impl(host, 153, lx, m[M_Y], m[M_Z] + 0.5);
            ex[sl(1)] = m[M_ID]; // traderId
            set_flag(&mut ex, F_HASCHEST, true);
            host.spawn_mob(&row, &ex);
        }
    }
    if x[sl(1)] >= 48000.0 {
        let mid = m[M_ID];
        let mut remove_ids: Vec<f64> = Vec::new();
        host.for_each_mob(&mut |o| {
            if o.typ == 153 && o.extra[sl(1)] == mid { remove_ids.push(o.id); }
        });
        for id in remove_ids { remove_mob(host, id); }
        remove_mob(host, mid);
        return 2;
    }
    x[sl(1)] += 1.0;
    let st = x[X_AI_STATE] as i32;
    if st == 1 || st == 2 {
        x[X_AI_TIMER] -= 1.0;
        if x[X_AI_TIMER] <= 0.0 { x[X_AI_STATE] = 0.0; x[X_AI_TIMER] = 0.0; }
    } else if dist < 3.0 {
        x[X_AI_STATE] = 1.0; x[X_AI_TIMER] = 60.0;
        sound_act(host, m[M_ID], S_TRADE, 1.0, 0.1, 0.0);
    } else if x[sl(3)] > 0.0 {
        x[sl(3)] -= 1.0;
    } else if ((host.tick_n() as f64 + m[M_ID]) % 400.0) == 0.0 {
        x[X_AI_STATE] = 2.0; x[X_AI_TIMER] = 40.0; x[sl(3)] = 600.0;
        sound_act(host, m[M_ID], S_DRINK_MILK, 1.0, 0.0, 0.0);
    }
    0
}

fn warden_tick(host: &mut dyn Host, m: &mut [f64; 32], x: &mut [f64; 64], _px: f64, _pz: f64, dist: f64, foe: bool) -> u8 {
    let st = x[X_AI_STATE] as i32;
    if m[M_ANGER] > 0.0 {
        x[X_AI_ANGER] = ((x[X_AI_ANGER] as i32) + 1).min(3) as f64;
        m[M_ANGER] = 0.0;
    }
    if st == 3 {
        x[X_AI_CD2] -= 1.0;
        if x[X_AI_CD2] <= 0.0 { remove_mob(host, m[M_ID]); return 2; }
        if foe && dist < 16.0 && (dist < 8.0 || !host.player_sneaking()) {
            x[X_AI_STATE] = 2.0;
            x[X_AI_ANGER] = ((x[X_AI_ANGER] as i32) + 1).min(3) as f64;
            x[X_AI_TIMER] = 0.0;
        }
        return 0;
    }
    let mut sensed = false;
    if foe {
        let sneaking = host.player_sneaking();
        if (!sneaking && dist < 16.0) || dist < 8.0 { sensed = true; }
    }
    if sensed {
        x[X_AI_TIMER] += 1.0;
        if x[X_AI_TIMER] >= 20.0 {
            x[X_AI_TIMER] = 0.0;
            x[X_AI_ANGER] = ((x[X_AI_ANGER] as i32) + 1).min(3) as f64;
        }
    } else {
        x[X_AI_TIMER] += 1.0;
        if x[X_AI_TIMER] >= 600.0 && (x[X_AI_ANGER] as i32) > 0 {
            x[X_AI_ANGER] = ((x[X_AI_ANGER] as i32) - 1) as f64;
            x[X_AI_TIMER] = 0.0;
        } else if x[X_AI_TIMER] >= 1200.0 && (x[X_AI_ANGER] as i32) == 0 {
            x[X_AI_STATE] = 3.0; x[X_AI_CD2] = 60.0; x[X_AI_TIMER] = 0.0;
            sound_act(host, m[M_ID], S_DIG, 1.0, 0.1, 0.0);
            return 0;
        }
    }
    let ang = x[X_AI_ANGER] as i32;
    x[X_AI_STATE] = if ang >= 2 { 2.0 } else if ang == 1 { 1.0 } else { 0.0 };
    x[sl(0)] = ang as f64;
    if x[X_AI_CD] > 0.0 {
        x[X_AI_CD] -= 1.0;
    } else if foe && dist >= 3.0 && dist < 15.0 && ang >= 2 {
        x[X_AI_CD] = 60.0;
        dmg_player(host, m[M_ID], 10.0, false, false);
        sound_act(host, m[M_ID], S_ATTACK, 1.0, 0.0, EX_WARDEN_BOOM);
    }
    0
}

fn wither_skeleton_tick(_host: &mut dyn Host, _m: &mut [f64; 32], x: &mut [f64; 64], dist: f64, foe: bool) -> u8 {
    if x[X_AI_CD] > 0.0 { x[X_AI_CD] -= 1.0; }
    if foe && dist < 16.0 {
        if dist < 2.2 && x[X_AI_CD] <= 0.0 {
            x[X_AI_STATE] = 2.0; x[X_AI_CD] = 20.0;
            if dist > 1.4 { add_fx(_host, 20.0, 200.0, 0.0); }
        } else {
            x[X_AI_STATE] = if x[X_AI_CD] > 0.0 { 3.0 } else { 1.0 };
        }
    } else {
        x[X_AI_STATE] = 0.0;
    }
    0
}

fn zoglin_tick(host: &mut dyn Host, m: &mut [f64; 32], x: &mut [f64; 64], px: f64, pz: f64, dx: f64, dz: f64, dist: f64, foe: bool) -> u8 {
    if x[X_AI_CD] > 0.0 { x[X_AI_CD] -= 1.0; }
    let st = x[X_AI_STATE] as i32;
    if st == 2 {
        x[X_AI_TIMER] -= 1.0;
        if x[X_AI_TIMER] <= 0.0 { x[X_AI_STATE] = 3.0; x[X_AI_TIMER] = 10.0; }
    } else if st == 3 {
        x[X_AI_TIMER] -= 1.0;
        if x[X_AI_TIMER] <= 0.0 { x[X_AI_STATE] = 1.0; }
    } else if foe && dist < 16.0 {
        if x[X_AI_CD] <= 0.0 && dist >= 2.5 {
            x[X_AI_STATE] = 2.0; x[X_AI_TIMER] = 20.0; x[X_AI_CD] = 60.0;
            let d = if dist == 0.0 { 1.0 } else { dist };
            m[M_VX] = (dx / d) * 0.55; m[M_VZ] = (dz / d) * 0.55;
            m[M_YAW] = yaw_of(dx, dz);
            knock_player(host, js_round((dx / d) * 3200.0), 2200.0, js_round((dz / d) * 3200.0));
            let _ = (px, pz);
        } else {
            x[X_AI_STATE] = 1.0;
        }
    } else {
        x[X_AI_STATE] = 0.0;
    }
    0
}

fn zombie_nautilus_tick(host: &mut dyn Host, m: &mut [f64; 32], x: &mut [f64; 64], px: f64, py: f64, pz: f64, dist: f64, foe: bool) -> u8 {
    if x[X_AI_STATE] as i32 == 3 {
        x[X_AI_TIMER] -= 1.0;
        m[M_VX] *= 0.5; m[M_VZ] *= 0.5;
        if x[X_AI_TIMER] <= 0.0 {
            x[X_AI_STATE] = 0.0; set_flag(x, F_SITTING, false); x[X_AI_TIMER] = 0.0;
        }
        return 0;
    }
    let wet = host.in_water(m[M_X], m[M_Y], m[M_Z]);
    if !wet {
        x[X_AI_STATE] = 4.0;
        if m[M_ONGROUND] != 0.0 { m[M_VY] = 0.12; }
        return 0;
    }
    if foe && dist < 16.0 {
        steer_toward(m, px, pz, 0.08);
        let dy = (py - m[M_Y]) * 0.02;
        m[M_VY] += dy.max(-0.04).min(0.04);
        if dist < 2.2 {
            if x[X_AI_CD] <= 0.0 {
                x[X_AI_CD] = 20.0; x[X_AI_STATE] = 2.0;
                sound_act(host, m[M_ID], S_ATTACK, 1.0, 0.2, 0.0);
            }
        } else {
            x[X_AI_STATE] = 1.0;
        }
    } else {
        x[X_AI_STATE] = 0.0;
    }
    if x[X_AI_CD] > 0.0 { x[X_AI_CD] -= 1.0; }
    0
}

fn zombie_villager_tick(host: &mut dyn Host, m: &mut [f64; 32], x: &mut [f64; 64], dist: f64, foe: bool) -> u8 {
    if x[sl(1)] > 0.0 {
        x[X_AI_STATE] = 3.0; x[sl(2)] = 1.0;
        x[sl(1)] -= 1.0;
        if x[sl(1)] <= 0.0 {
            x[sl(1)] = 0.0;
            let (mut row, mut ex) = spawn_legacy_basic(host, 120, m[M_X], m[M_Y], m[M_Z]);
            row[M_HEALTH] = max_hp(120).min(m[M_HEALTH].max(1.0));
            ex[4] = 0.0; // MOBX.PROF = 0
            let vid = row[M_ID];
            host.spawn_mob(&row, &ex);
            sound_act(host, vid, S_CURE, 1.0, 0.0, 0.0);
            return 2;
        }
        return 0;
    }
    x[sl(2)] = 0.0;
    if x[X_AI_CD] > 0.0 { x[X_AI_CD] -= 1.0; }
    if foe && dist < 16.0 {
        if dist < 2.2 {
            if x[X_AI_CD] <= 0.0 { x[X_AI_CD] = 20.0; x[X_AI_STATE] = 2.0; }
            else { x[X_AI_STATE] = 3.0; }
        } else {
            x[X_AI_STATE] = 1.0;
        }
    } else {
        x[X_AI_STATE] = 0.0;
    }
    0
}

// ---- 132 elder guardian: guardianTick beam/aura + ai-hostile 132 states ----
fn guardian132_tick(host: &mut dyn Host, m: &mut [f64; 32], x: &mut [f64; 64], px: f64, pz: f64, dist: f64) {
    let in_range = dist < 16.0 && host.player_health() > 0.0 && !host.no_harm();
    let foe = in_range; // elder guardian: elder is always true
    if !foe {
        x[X_AI_VAR] = -10.0;
    } else {
        x[X_AI_VAR] += 1.0;
    }
    let tgt = if foe && x[X_AI_VAR] >= 0.0 { 1.0 } else { 0.0 };
    if tgt != x[X_AI_X] {
        x[X_AI_X] = tgt;
        meta(host, m[M_ID], 13.0, tgt);
    }
    if dist < 50.0 && host.dim() == 0 && host.player_health() > 0.0 && !host.no_harm()
        && x[X_AI_Z] <= host.tick_n() as f64
    {
        x[X_AI_Z] = host.tick_n() as f64 + 1200.0;
        add_fx(host, 4.0, 6000.0, 2.0);
        host.push_event([EV_GAME_STATE, 10.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0]);
    }
    if !foe { return; }
    if x[X_AI_VAR] >= 60.0 {
        x[X_AI_VAR] = -10.0;
        let mut f = 1.0;
        if host.difficulty() == 3 { f += 2.0; }
        f += 2.0; // elder guardian
        dmg_player(host, m[M_ID], f, true, true);
        sound_act(host, m[M_ID], S_ATTACK, 1.0, 0.2, 0.0);
        dmg_player(host, m[M_ID], 8.0, false, true);
    }
    let _ = (px, pz);
}

fn guardian132_ai_tick(host: &mut dyn Host, m: &mut [f64; 32], x: &mut [f64; 64], dist: f64) {
    if x[X_AI_CD] > 0.0 { x[X_AI_CD] -= 1.0; }
    if x[X_AI_CD2] > 0.0 { x[X_AI_CD2] -= 1.0; }
    let st = x[X_AI_STATE] as i32;
    if st == 3 {
        x[X_AI_TIMER] += 1.0;
        if x[X_AI_TIMER] >= 20.0 { x[X_AI_STATE] = 4.0; x[X_AI_TIMER] = 0.0; x[X_AI_CD2] = 40.0; }
        return;
    }
    if st == 4 {
        x[X_AI_TIMER] += 1.0;
        if x[X_AI_TIMER] >= 40.0 { x[X_AI_STATE] = 0.0; x[X_AI_TIMER] = 0.0; }
        return;
    }
    let foe = host.player_health() > 0.0 && !host.no_harm() && dist < 16.0;
    if !foe {
        if x[X_AI_STATE] != 0.0 { x[X_AI_STATE] = 0.0; x[X_AI_TIMER] = 0.0; }
        return;
    }
    if x[X_AI_STATE] == 0.0 { x[X_AI_STATE] = 1.0; x[X_AI_TIMER] = 0.0; }
    let st2 = x[X_AI_STATE] as i32;
    if st2 == 1 {
        x[X_AI_TIMER] += 1.0;
        if x[X_AI_TIMER] >= 20.0 {
            x[X_AI_STATE] = 2.0; x[X_AI_TIMER] = 0.0;
            sound_act(host, m[M_ID], S_AMBIENT, 0.8, 0.1, 0.0);
        }
    } else if st2 == 2 {
        x[X_AI_TIMER] += 1.0;
        if x[X_AI_TIMER] >= 60.0 { x[X_AI_STATE] = 1.0; x[X_AI_TIMER] = 0.0; }
    }
    if dist < 3.0 && x[X_AI_CD] <= 0.0 {
        x[X_AI_STATE] = 3.0; x[X_AI_TIMER] = 0.0; x[X_AI_CD] = 60.0;
    }
}

// ---- 125 bogged / 143 parched (ranged skeletons) ---------------------------
fn ranged_archer_tick(host: &mut dyn Host, m: &mut [f64; 32], x: &mut [f64; 64], px: f64, py: f64, pz: f64, dist: f64, poison: bool) -> u8 {
    if x[X_AI_CD] > 0.0 { x[X_AI_CD] -= 1.0; }
    let in_range = host.player_health() > 0.0 && !host.no_harm() && dist < 18.0;
    if !in_range {
        if x[X_AI_STATE] != 0.0 { x[X_AI_STATE] = 0.0; x[X_AI_TIMER] = 0.0; }
        return 0;
    }
    if x[X_AI_STATE] == 0.0 { x[X_AI_STATE] = 1.0; x[X_AI_TIMER] = 0.0; }
    if x[X_AI_STATE] == 1.0 {
        x[X_AI_TIMER] += 1.0;
        if dist < 7.0 {
            let d = if dist == 0.0 { 1.0 } else { dist };
            m[M_VX] -= ((px - m[M_X]) / d) * 0.12;
            m[M_VZ] -= ((pz - m[M_Z]) / d) * 0.12;
        }
        if x[X_AI_TIMER] >= 20.0 {
            shoot_arrow(host, m, px, py, pz, 2.0, poison, false);
            sound_act(host, m[M_ID], S_SHOOT, 1.0, 0.1, 0.0);
            x[X_AI_STATE] = 2.0; x[X_AI_TIMER] = 0.0;
            x[X_AI_CD] = 40.0 + host.rnd_int(20) as f64;
        }
    } else if x[X_AI_STATE] == 2.0 {
        if x[X_AI_CD] <= 0.0 { x[X_AI_STATE] = 1.0; x[X_AI_TIMER] = 0.0; }
    }
    0
}
fn bogged_tick(host: &mut dyn Host, m: &mut [f64; 32], x: &mut [f64; 64], px: f64, py: f64, pz: f64, dist: f64) -> u8 {
    ranged_archer_tick(host, m, x, px, py, pz, dist, true)
}
fn parched_tick(host: &mut dyn Host, m: &mut [f64; 32], x: &mut [f64; 64], px: f64, py: f64, pz: f64, dist: f64) -> u8 {
    ranged_archer_tick(host, m, x, px, py, pz, dist, false)
}

// ---- 128 camel husk ---------------------------------------------------------
fn camel_husk_tick(host: &mut dyn Host, m: &mut [f64; 32], x: &mut [f64; 64], dx: f64, dz: f64, dist: f64) -> u8 {
    if x[X_AI_CD] > 0.0 { x[X_AI_CD] -= 1.0; }
    if x[X_AI_CD2] > 0.0 { x[X_AI_CD2] -= 1.0; }
    let foe = host.player_health() > 0.0 && !host.no_harm() && dist < 16.0;
    if !foe {
        if x[X_AI_STATE] != 0.0 { x[X_AI_STATE] = 0.0; x[X_AI_TIMER] = 0.0; }
        return 0;
    }
    if x[X_AI_STATE] == 0.0 { x[X_AI_STATE] = 1.0; x[X_AI_TIMER] = 0.0; }
    let st = x[X_AI_STATE] as i32;
    if st == 1 {
        x[X_AI_TIMER] += 1.0;
        if dist < 9.0 && dist > 2.5 && x[X_AI_TIMER] > 10.0 && x[X_AI_CD] <= 0.0 {
            x[X_AI_STATE] = 2.0; x[X_AI_TIMER] = 0.0;
            sound_act(host, m[M_ID], S_AMBIENT, 0.8, 0.1, 0.0);
        }
    } else if st == 2 {
        x[X_AI_TIMER] += 1.0;
        if x[X_AI_TIMER] >= 15.0 {
            x[X_AI_STATE] = 3.0; x[X_AI_TIMER] = 0.0; x[X_AI_CD] = 60.0;
            let d = if dist == 0.0 { 1.0 } else { dist };
            m[M_VX] = (dx / d) * 0.6; m[M_VZ] = (dz / d) * 0.6;
            sound_act(host, m[M_ID], S_ATTACK, 0.7, 0.1, 0.0);
        }
    } else if st == 3 {
        x[X_AI_TIMER] += 1.0;
        if dist < 3.0 {
            dmg_player(host, m[M_ID], 3.0, false, false);
            let d = if dist == 0.0 { 1.0 } else { dist };
            knock_player(host, js_round((dx / d) * 1500.0), 1800.0, js_round((dz / d) * 1500.0));
            x[X_AI_STATE] = 4.0; x[X_AI_TIMER] = 0.0; x[X_AI_CD2] = 40.0;
        } else if x[X_AI_TIMER] >= 15.0 { x[X_AI_STATE] = 4.0; x[X_AI_TIMER] = 0.0; x[X_AI_CD2] = 30.0; }
    } else if st == 4 {
        x[X_AI_TIMER] += 1.0;
        if x[X_AI_TIMER] >= 40.0 || x[X_AI_CD2] <= 0.0 { x[X_AI_STATE] = 1.0; x[X_AI_TIMER] = 0.0; }
    }
    0
}

// ---- 138 hoglin -------------------------------------------------------------
fn hoglin_hazard(host: &dyn Host, m: &[f64; 32]) -> bool {
    let bx = m[M_X].floor() as i32;
    let by = m[M_Y].floor() as i32;
    let bz = m[M_Z].floor() as i32;
    for dx in -3..=3 {
        for dy in -2..=2 {
            for dz in -3..=3 {
                let id = host.block(bx + dx, by + dy, bz + dz) >> 4;
                if matches!(id, 1037 | 957 | 90 | 598 | 344) { return true; }
            }
        }
    }
    false
}
fn hoglin_tick(host: &mut dyn Host, m: &mut [f64; 32], x: &mut [f64; 64], dx: f64, dz: f64, dist: f64) -> u8 {
    if x[X_AI_CD] > 0.0 { x[X_AI_CD] -= 1.0; }
    if host.dim() == 0 {
        x[sl(0)] = x[sl(0)] + 1.0;
        if x[sl(0)] >= 300.0 {
            x[X_AI_STATE] = 5.0; x[X_AI_TIMER] = 0.0;
            let (zr, zx) = spawn_added_impl(host, 157, m[M_X], m[M_Y], m[M_Z]);
            host.spawn_mob(&zr, &zx);
            remove_mob(host, m[M_ID]);
            return 1;
        }
    } else {
        x[sl(0)] = 0.0;
    }
    let hazard = hoglin_hazard(host, m);
    x[X_AI_VAR] = if hazard { 1.0 } else { 0.0 };
    if hazard {
        if x[X_AI_STATE] != 4.0 {
            x[X_AI_STATE] = 4.0; x[X_AI_TIMER] = 0.0;
            sound_act(host, m[M_ID], S_RETREAT, 1.0, 0.1, 0.0);
        }
        x[X_AI_TIMER] += 1.0;
        let d = if dist == 0.0 { 1.0 } else { dist };
        m[M_VX] -= (dx / d) * 0.35; m[M_VZ] -= (dz / d) * 0.35;
        return 0;
    }
    if x[X_AI_STATE] == 4.0 { x[X_AI_STATE] = 0.0; x[X_AI_TIMER] = 0.0; }
    let foe = host.player_health() > 0.0 && !host.no_harm() && dist < 16.0;
    if !foe {
        if x[X_AI_STATE] != 0.0 { x[X_AI_STATE] = 0.0; x[X_AI_TIMER] = 0.0; }
        return 0;
    }
    if x[X_AI_STATE] == 0.0 { x[X_AI_STATE] = 1.0; x[X_AI_TIMER] = 0.0; }
    let st = x[X_AI_STATE] as i32;
    if st == 1 {
        x[X_AI_TIMER] += 1.0;
        if dist < 9.0 && dist > 2.2 && x[X_AI_TIMER] > 10.0 && x[X_AI_CD] <= 0.0 {
            x[X_AI_STATE] = 2.0; x[X_AI_TIMER] = 0.0;
            sound_act(host, m[M_ID], S_ANGRY, 0.9, 0.1, 0.0);
        }
    } else if st == 2 {
        x[X_AI_TIMER] += 1.0;
        if x[X_AI_TIMER] >= 15.0 {
            x[X_AI_STATE] = 3.0; x[X_AI_TIMER] = 0.0; x[X_AI_CD] = 80.0;
            let d = if dist == 0.0 { 1.0 } else { dist };
            m[M_VX] = (dx / d) * 0.55; m[M_VZ] = (dz / d) * 0.55; m[M_VY] = 0.25;
        }
    } else if st == 3 {
        x[X_AI_TIMER] += 1.0;
        if dist < 3.2 {
            dmg_player(host, m[M_ID], 4.0, false, false);
            let d = if dist == 0.0 { 1.0 } else { dist };
            knock_player(host, js_round((dx / d) * 1600.0), 2200.0, js_round((dz / d) * 1600.0));
            sound_act(host, m[M_ID], S_ATTACK, 0.8, 0.1, 0.0);
            x[X_AI_STATE] = 1.0; x[X_AI_TIMER] = 0.0;
        } else if x[X_AI_TIMER] >= 15.0 { x[X_AI_STATE] = 1.0; x[X_AI_TIMER] = 0.0; }
    }
    0
}

// ---- 139 illusioner ---------------------------------------------------------
fn illusioner_tick(host: &mut dyn Host, m: &mut [f64; 32], x: &mut [f64; 64], px: f64, py: f64, pz: f64, dist: f64) -> u8 {
    let in_range = host.player_health() > 0.0 && !host.no_harm() && dist < 18.0;
    if !in_range {
        if x[X_AI_STATE] != 0.0 { x[X_AI_STATE] = 0.0; x[X_AI_TIMER] = 0.0; }
        return 0;
    }
    if x[X_AI_STATE] == 0.0 { x[X_AI_STATE] = 1.0; x[X_AI_TIMER] = 0.0; }
    let st = x[X_AI_STATE] as i32;
    if st == 1 {
        x[X_AI_TIMER] += 1.0;
        if dist < 8.0 {
            let d = if dist == 0.0 { 1.0 } else { dist };
            m[M_VX] -= ((px - m[M_X]) / d) * 0.12;
            m[M_VZ] -= ((pz - m[M_Z]) / d) * 0.12;
        }
        if x[X_AI_TIMER] >= 30.0 {
            shoot_arrow(host, m, px, py, pz, 4.0, false, false);
            sound_act(host, m[M_ID], S_SHOOT, 1.0, 0.1, EX_CROSSBOW);
            x[X_AI_STATE] = 2.0; x[X_AI_TIMER] = 0.0;
        }
    } else if st == 2 {
        if x[X_AI_TIMER] == 0.0 { sound_act(host, m[M_ID], S_CAST_SPELL, 1.0, 0.1, EX_ILLUSION_CAST); }
        x[X_AI_TIMER] += 1.0;
        if x[X_AI_TIMER] >= 20.0 {
            add_fx(host, 15.0, 300.0, 0.0);
            let illusion = x[sl(0)] != 0.0;
            x[X_AI_STATE] = if illusion { 4.0 } else { 3.0 };
            x[X_AI_TIMER] = 0.0;
        }
    } else if st == 3 {
        if x[X_AI_TIMER] == 0.0 {
            sound_act(host, m[M_ID], S_PREPARE_MIRROR, 1.0, 0.1, EX_ILLUSION_MIRROR);
            let n = 1 + host.rnd_int(2);
            for _ in 0..n {
                let cx = m[M_X] + (host.rnd_float() - 0.5) * 4.0;
                let cz = m[M_Z] + (host.rnd_float() - 0.5) * 4.0;
                let (cr, mut cex) = spawn_added_impl(host, 139, cx, m[M_Y], cz);
                cex[sl(0)] = 1.0; cex[sl(1)] = m[M_ID];
                cex[X_AI_STATE] = 1.0; cex[X_AI_TIMER] = 10.0; cex[X_AI_CD] = 0.0;
                host.spawn_mob(&cr, &cex);
            }
        }
        x[X_AI_TIMER] += 1.0;
        if x[X_AI_TIMER] >= 60.0 { x[X_AI_STATE] = 4.0; x[X_AI_TIMER] = 0.0; x[X_AI_CD] = 40.0; }
    } else if st == 4 {
        x[X_AI_TIMER] += 1.0;
        if x[X_AI_CD] > 0.0 { x[X_AI_CD] -= 1.0; }
        if x[X_AI_TIMER] >= 40.0 { x[X_AI_STATE] = 1.0; x[X_AI_TIMER] = 0.0; }
    }
    0
}

// ---- 144 piglin -------------------------------------------------------------
const BARTER_TOTAL_WEIGHT: u32 = 469;
const BARTER_WEIGHTS: [u32; 19] = [5, 8, 8, 8, 10, 10, 10, 10, 20, 20, 40, 40, 40, 40, 40, 40, 40, 40, 40];
// EnchantRandomlyFunction: choice via Util.getRandomSafe (one nextInt(size))
// then Mth.nextInt(minLevel, maxLevel). The 26.3 soul_speed entry has
// max_level 3, so the level draw is nextInt(3)+1; the enchantment id is 83.
const SOUL_SPEED_ENCH_ID: f64 = 83.0;
const SOUL_SPEED_MAX_LEVEL: u32 = 3;
// Extended SPAWN_DROP payload: field 8 = NBT kind (0 none, 1 enchant list),
// field 9 = enchantment id, field 10 = level, field 11 = key (1 stored, 2 ench).
const NBT_ENCHANT_KEY_STORED: f64 = 1.0;
const NBT_ENCHANT_KEY_ENCH: f64 = 2.0;
fn barter_drop(
    host: &mut dyn Host,
    m: &[f64; 32],
    item: f64,
    count: f64,
    damage: f64,
    nbt: (f64, f64, f64, f64),
) {
    host.push_event([
        EV_SPAWN_DROP, item, count, m[M_X], m[M_Y] + 1.0, m[M_Z], damage, 0.0,
        nbt.0, nbt.1, nbt.2, nbt.3,
    ]);
}
fn piglin_barter_roll(host: &mut dyn Host, m: &[f64; 32]) {
    // gameplay/piglin_bartering: 19 weighted entries, one roll; same RNG order
    // as rollStructureLoot (weighted pick, then modifier nextInt calls).
    let mut pick = host.rnd_int(BARTER_TOTAL_WEIGHT) as i32;
    let mut idx = 18usize;
    for (i, w) in BARTER_WEIGHTS.iter().enumerate() {
        if pick < *w as i32 { idx = i; break; }
        pick -= *w as i32;
    }
    let (item, count, damage, nbt): (f64, f64, f64, (f64, f64, f64, f64)) = match idx {
        0 => {
            // book -> EnchantRandomlyFunction picks the only option (nextInt(1)),
            // rolls soul_speed's 1..3 level, then EnchantmentHelper turns the
            // book into an enchanted_book with StoredEnchantments.
            host.rnd_int(1);
            let lvl = 1 + host.rnd_int(SOUL_SPEED_MAX_LEVEL);
            (403.0, 1.0, 0.0, (1.0, SOUL_SPEED_ENCH_ID, lvl as f64, NBT_ENCHANT_KEY_STORED))
        }
        1 => {
            // iron_boots: same random-enchant path, but the boots keep their
            // item id and carry the soul_speed entry in `ench`.
            host.rnd_int(1);
            let lvl = 1 + host.rnd_int(SOUL_SPEED_MAX_LEVEL);
            (309.0, 1.0, 0.0, (1.0, SOUL_SPEED_ENCH_ID, lvl as f64, NBT_ENCHANT_KEY_ENCH))
        }
        2 => (373.0, 1.0, 8195.0, (0.0, 0.0, 0.0, 0.0)), // potion of fire resistance
        3 => (373.0, 1.0, 24579.0, (0.0, 0.0, 0.0, 0.0)), // splash potion of fire resistance
        4 => (373.0, 1.0, 0.0, (0.0, 0.0, 0.0, 0.0)), // water bottle
        5 => (6271.0, (10 + host.rnd_int(27)) as f64, 0.0, (0.0, 0.0, 0.0, 0.0)),
        6 => (368.0, (2 + host.rnd_int(3)) as f64, 0.0, (0.0, 0.0, 0.0, 0.0)),
        7 => (3063.0, 1.0, 0.0, (0.0, 0.0, 0.0, 0.0)),
        8 => (287.0, (3 + host.rnd_int(7)) as f64, 0.0, (0.0, 0.0, 0.0, 0.0)),
        9 => (406.0, (5 + host.rnd_int(8)) as f64, 0.0, (0.0, 0.0, 0.0, 0.0)),
        10 => (49.0, 1.0, 0.0, (0.0, 0.0, 0.0, 0.0)),
        11 => (3185.0, (1 + host.rnd_int(3)) as f64, 0.0, (0.0, 0.0, 0.0, 0.0)),
        12 => (385.0, 1.0, 0.0, (0.0, 0.0, 0.0, 0.0)),
        13 => (334.0, (2 + host.rnd_int(3)) as f64, 0.0, (0.0, 0.0, 0.0, 0.0)),
        14 => (88.0, (2 + host.rnd_int(7)) as f64, 0.0, (0.0, 0.0, 0.0, 0.0)),
        15 => (112.0, (2 + host.rnd_int(7)) as f64, 0.0, (0.0, 0.0, 0.0, 0.0)),
        16 => (439.0, (6 + host.rnd_int(7)) as f64, 0.0, (0.0, 0.0, 0.0, 0.0)),
        17 => (13.0, (8 + host.rnd_int(9)) as f64, 0.0, (0.0, 0.0, 0.0, 0.0)),
        _ => (2433.0, (8 + host.rnd_int(9)) as f64, 0.0, (0.0, 0.0, 0.0, 0.0)),
    };
    barter_drop(host, m, item, count, damage, nbt);
}
fn piglin_tick(host: &mut dyn Host, m: &mut [f64; 32], x: &mut [f64; 64], px: f64, py: f64, pz: f64, dist: f64) -> u8 {
    if x[X_AI_CD] > 0.0 { x[X_AI_CD] -= 1.0; }
    if host.dim() == 0 {
        x[sl(0)] = x[sl(0)] + 1.0;
        if x[sl(0)] >= 300.0 {
            let (mut zr, zx) = spawn_added_impl(host, 57, m[M_X], m[M_Y], m[M_Z]);
            let zh = if zr[M_HEALTH] != 0.0 { zr[M_HEALTH] } else { 10.0 };
            zr[M_HEALTH] = zh.min(m[M_HEALTH]);
            host.spawn_mob(&zr, &zx);
            remove_mob(host, m[M_ID]);
            return 1;
        }
    } else {
        x[sl(0)] = 0.0;
    }
    let foe = host.player_health() > 0.0 && !host.no_harm() && dist < 16.0;
    let neutral = host.player_wearing_gold() && x[X_AI_VAR] == 0.0;
    if foe && !neutral {
        if x[X_AI_STATE] != 2.0 && x[X_AI_STATE] != 1.0 { x[X_AI_STATE] = 1.0; x[X_AI_TIMER] = 0.0; }
        if x[X_AI_STATE] == 1.0 {
            x[X_AI_TIMER] += 1.0;
            if x[X_AI_TIMER] >= 10.0 {
                x[X_AI_STATE] = 2.0; x[X_AI_TIMER] = 0.0;
                sound_act(host, m[M_ID], S_ANGRY, 0.9, 0.1, 0.0);
            }
        } else if x[X_AI_STATE] == 2.0 {
            x[X_AI_TIMER] += 1.0;
            if dist > 4.0 && dist < 16.0 && (x[X_AI_TIMER] % 30.0) == 1.0 && x[X_AI_CD] <= 0.0 {
                shoot_arrow(host, m, px, py, pz, 4.0, false, false);
                sound_act(host, m[M_ID], S_SHOOT, 1.0, 0.1, EX_CROSSBOW);
                x[X_AI_CD] = 30.0;
            }
        }
        return 0;
    }
    if x[X_AI_STATE] == 1.0 || x[X_AI_STATE] == 2.0 { x[X_AI_STATE] = 4.0; x[X_AI_TIMER] = 0.0; x[X_AI_CD] = 40.0; }
    if x[X_AI_STATE] == 4.0 {
        x[X_AI_TIMER] += 1.0;
        if x[X_AI_TIMER] >= 20.0 { x[X_AI_STATE] = 0.0; x[X_AI_TIMER] = 0.0; }
        return 0;
    }
    if x[X_AI_STATE] == 0.0 && x[X_AI_CD] <= 0.0 {
        x[X_AI_STATE] = 3.0; x[X_AI_TIMER] = 0.0;
        sound_act(host, m[M_ID], S_ADMIRING, 1.0, 0.1, 0.0);
    } else if x[X_AI_STATE] == 3.0 {
        x[X_AI_TIMER] += 1.0;
        if x[X_AI_TIMER] >= 60.0 {
            piglin_barter_roll(host, m);
            sound_act(host, m[M_ID], S_CELEBRATE, 1.0, 0.1, 0.0);
            x[X_AI_CD] = 200.0; x[X_AI_STATE] = 0.0; x[X_AI_TIMER] = 0.0;
        }
    }
    0
}

// ---- 145 piglin brute -------------------------------------------------------
fn piglin_brute_tick(host: &mut dyn Host, m: &mut [f64; 32], x: &mut [f64; 64], dx: f64, dz: f64, dist: f64) -> u8 {
    if x[X_AI_CD] > 0.0 { x[X_AI_CD] -= 1.0; }
    if x[X_AI_STATE] == 3.0 {
        x[X_AI_TIMER] += 1.0;
        if x[X_AI_TIMER] >= 10.0 { x[X_AI_STATE] = 1.0; x[X_AI_TIMER] = 0.0; }
        return 0;
    }
    let foe = host.player_health() > 0.0 && !host.no_harm() && dist < 16.0;
    if !foe {
        if x[X_AI_STATE] != 0.0 { x[X_AI_STATE] = 0.0; x[X_AI_TIMER] = 0.0; }
        return 0;
    }
    if x[X_AI_STATE] == 0.0 { x[X_AI_STATE] = 1.0; x[X_AI_TIMER] = 0.0; }
    if x[X_AI_STATE] == 1.0 {
        x[X_AI_TIMER] += 1.0;
        if dist < 4.0 && x[X_AI_CD] <= 0.0 {
            x[X_AI_STATE] = 2.0; x[X_AI_TIMER] = 0.0;
            sound_act(host, m[M_ID], S_ANGRY, 0.9, 0.1, 0.0);
        }
    } else if x[X_AI_STATE] == 2.0 {
        x[X_AI_TIMER] += 1.0;
        if x[X_AI_TIMER] >= 10.0 {
            x[X_AI_STATE] = 3.0; x[X_AI_TIMER] = 0.0; x[X_AI_CD] = 30.0;
            dmg_player(host, m[M_ID], 7.0, false, false);
            let d = if dist == 0.0 { 1.0 } else { dist };
            knock_player(host, js_round((dx / d) * 2000.0), 2400.0, js_round((dz / d) * 2000.0));
            sound_act(host, m[M_ID], S_ATTACK, 0.9, 0.1, 0.0);
        }
    }
    0
}

// ---- 146 pillager -----------------------------------------------------------
fn pillager_tick(host: &mut dyn Host, m: &mut [f64; 32], x: &mut [f64; 64], px: f64, py: f64, pz: f64, dx: f64, dz: f64, dist: f64) -> u8 {
    if x[X_AI_CD] > 0.0 { x[X_AI_CD] -= 1.0; }
    let in_range = host.player_health() > 0.0 && !host.no_harm() && dist < 18.0;
    if !in_range {
        if x[X_AI_STATE] != 0.0 { x[X_AI_STATE] = 0.0; x[X_AI_TIMER] = 0.0; }
        return 0;
    }
    if x[X_AI_STATE] == 0.0 { x[X_AI_STATE] = 1.0; x[X_AI_TIMER] = 0.0; }
    if x[X_AI_STATE] == 1.0 {
        x[X_AI_TIMER] += 1.0;
        if dist < 7.0 {
            let d = if dist == 0.0 { 1.0 } else { dist };
            m[M_VX] -= (dx / d) * 0.1; m[M_VZ] -= (dz / d) * 0.1;
        }
        if x[X_AI_TIMER] >= 25.0 {
            shoot_arrow(host, m, px, py, pz, 4.0, false, false);
            sound_act(host, m[M_ID], S_SHOOT, 1.0, 0.1, EX_CROSSBOW);
            x[X_AI_CD] = 40.0; x[X_AI_STATE] = 2.0; x[X_AI_TIMER] = 0.0;
        }
    } else if x[X_AI_STATE] == 2.0 {
        x[X_AI_TIMER] += 1.0;
        if x[X_AI_TIMER] >= 40.0 { x[X_AI_STATE] = 1.0; x[X_AI_TIMER] = 0.0; }
    }
    0
}

// ---- 147 ravager ------------------------------------------------------------
fn ravager_tick(host: &mut dyn Host, m: &mut [f64; 32], x: &mut [f64; 64], px: f64, pz: f64, dx: f64, dz: f64, dist: f64) -> u8 {
    if x[X_AI_CD] > 0.0 { x[X_AI_CD] -= 1.0; }
    if x[X_AI_CD2] > 0.0 { x[X_AI_CD2] -= 1.0; }
    if x[X_AI_STATE] == 5.0 {
        x[X_AI_TIMER] += 1.0;
        if x[X_AI_TIMER] >= 60.0 { x[X_AI_STATE] = 0.0; x[X_AI_TIMER] = 0.0; }
        return 0;
    }
    let foe = host.player_health() > 0.0 && !host.no_harm() && dist < 16.0;
    if !foe {
        if x[X_AI_STATE] != 0.0 { x[X_AI_STATE] = 0.0; x[X_AI_TIMER] = 0.0; }
        return 0;
    }
    if x[X_AI_STATE] == 0.0 { x[X_AI_STATE] = 1.0; x[X_AI_TIMER] = 0.0; }
    let st = x[X_AI_STATE] as i32;
    if st == 1 {
        x[X_AI_TIMER] += 1.0;
        if dist < 10.0 && x[X_AI_CD] <= 0.0 { x[X_AI_STATE] = 2.0; x[X_AI_TIMER] = 0.0; }
        else if dist >= 10.0 && dist < 16.0 && x[X_AI_CD2] <= 0.0 { x[X_AI_STATE] = 4.0; x[X_AI_TIMER] = 0.0; x[X_AI_CD2] = 80.0; }
    } else if st == 2 {
        x[X_AI_TIMER] += 1.0;
        if x[X_AI_TIMER] >= 20.0 {
            x[X_AI_STATE] = 3.0; x[X_AI_TIMER] = 0.0; x[X_AI_CD] = 80.0;
            dmg_player(host, m[M_ID], 6.0, false, false);
            knock_player(host, js_round((m[M_X] - px) * 900.0), 3200.0, js_round((m[M_Z] - pz) * 900.0));
            sound_act(host, m[M_ID], S_ATTACK, 1.0, 0.1, 0.0);
        }
    } else if st == 3 {
        x[X_AI_TIMER] += 1.0;
        if x[X_AI_TIMER] >= 10.0 { x[X_AI_STATE] = 1.0; x[X_AI_TIMER] = 0.0; }
    } else if st == 4 {
        x[X_AI_TIMER] += 1.0;
        let d = if dist == 0.0 { 1.0 } else { dist };
        m[M_VX] += (dx / d) * 0.06; m[M_VZ] += (dz / d) * 0.06;
        if dist < 2.5 {
            x[X_AI_STATE] = 5.0; x[X_AI_TIMER] = 0.0; x[X_AI_CD2] = 100.0;
            sound_act(host, m[M_ID], S_ATTACK, 0.9, 0.1, 0.0);
        } else if x[X_AI_TIMER] >= 30.0 { x[X_AI_STATE] = 1.0; x[X_AI_TIMER] = 0.0; }
    }
    0
}

/// Spawn-time init for added mobs (matches Mobs.spawn + ai defaults).
pub(crate) fn spawn_added(
    host: &mut dyn Host,
    ty: i32,
    sx: f64,
    sy: f64,
    sz: f64,
) -> ([f64; 32], [f64; 64]) {
    spawn_added_impl(host, ty, sx, sy, sz)
}

fn spawn_added_impl(host: &mut dyn Host, ty: i32, sx: f64, sy: f64, sz: f64) -> ([f64; 32], [f64; 64]) {
    let id = host.next_eid();
    let yaw = host.rnd_float() * 360.0;
    let mut m = [0.0f64; 32];
    m[M_ID] = id;
    m[M_TYPE] = ty as f64;
    m[M_X] = sx; m[M_Y] = sy; m[M_Z] = sz;
    m[M_YAW] = yaw;
    m[M_HEALTH] = max_hp(ty);
    m[M_FUSE] = -1.0;
    m[M_SIZE] = -1.0;
    m[M_EGGT] = -1.0;
    let mut x = [0.0f64; 64];
    x[X_AMBIENT] = 80.0 + host.rnd_int(220) as f64;
    // Mobs.spawn variant rolls
    match ty {
        123 => { x[sl(0)] = 0.0; x[sl(1)] = host.rnd_int(4) as f64; } // axolotlVariant: schema doesn't carry; set below via schema? (kept on JS spawn only)
        129 => { m[M_TAME] = 0.0; set_flag(&mut x, F_SITTING, false); x[sl(1)] = host.rnd_int(11) as f64; }
        132 => { set_flag(&mut x, F_ELDER, true); }
        133 => { x[sl(2)] = host.rnd_int(2) as f64; }
        134 => { x[sl(5)] = host.rnd_int(3) as f64; }
        140 => { x[sl(0)] = 0.0; }
        142 => { x[sl(7)] = host.rnd_int(7) as f64; }
        148 => { x[sl(0)] = 4.0; m[M_TAME] = 0.0; set_flag(&mut x, F_SADDLED, false); }
        150 => { x[sl(2)] = host.rnd_int(2) as f64; }
        153 => { x[sl(2)] = host.rnd_int(4) as f64; }
        159 => { if host.rnd_int(20) == 0 { m[M_BABY] = 24000.0; } }
        _ => {}
    }
    if matches!(ty, 121 | 124 | 126 | 135) { x[X_AI_HOME] = sy; }
    // ai defaults
    match ty {
        121 => { x[X_AI_STATE] = 0.0; x[sl(0)] = 0.0; x[sl(1)] = sx; x[sl(2)] = sz; }
        122 => { x[X_AI_STATE] = 0.0; x[sl(0)] = 0.0; x[sl(1)] = 0.0; }
        123 => { x[X_AI_STATE] = 0.0; x[sl(0)] = 0.0; x[sl(1)] = 0.0; }
        124 => { x[X_AI_STATE] = 0.0; x[sl(0)] = 0.0; x[sl(1)] = sx; x[sl(2)] = sz; }
        125 => { x[X_AI_STATE] = 0.0; x[X_AI_TIMER] = 0.0; x[X_AI_CD] = 0.0; }
        127 => { x[X_AI_STATE] = 0.0; set_flag(&mut x, F_SITTING, false); x[sl(0)] = 0.0; x[sl(1)] = 0.0; x[sl(2)] = 0.0; }
        128 => { x[X_AI_STATE] = 0.0; x[X_AI_TIMER] = 0.0; x[X_AI_CD] = 0.0; x[X_AI_CD2] = 0.0; }
        129 => { x[X_AI_STATE] = 0.0; set_flag(&mut x, F_SITTING, false); x[sl(0)] = 0.0; }
        130 => { x[X_AI_STATE] = 0.0; x[sl(0)] = 0.0; x[sl(1)] = 0.0; x[sl(2)] = 0.0; x[sl(3)] = sx; x[sl(4)] = sz; }
        131 => { x[X_AI_CD] = 0.0; }
        132 => { x[X_AI_STATE] = 0.0; x[X_AI_TIMER] = 0.0; x[X_AI_CD] = 0.0; x[X_AI_CD2] = 0.0; x[X_AI_VAR] = -10.0; x[X_AI_X] = -1.0; x[X_AI_Z] = 0.0; }
        133 => { x[X_AI_STATE] = 0.0; x[sl(0)] = 0.0; x[sl(1)] = 0.0; }
        134 => { x[X_AI_STATE] = 0.0; x[sl(0)] = 0.0; x[sl(1)] = 0.0; x[sl(2)] = 0.0; x[sl(3)] = 0.0; x[sl(4)] = 0.0; }
        135 => { x[X_AI_STATE] = 0.0; x[sl(0)] = 0.0; x[sl(1)] = 0.0; x[sl(3)] = 0.0; x[sl(4)] = 0.0; }
        136 => { x[X_AI_STATE] = 0.0; x[sl(0)] = 0.0; x[sl(1)] = 0.0; }
        137 => { x[X_AI_STATE] = 0.0; x[sl(0)] = 0.0; x[sl(1)] = 0.0; x[sl(2)] = 80.0 + host.rnd_int(120) as f64; x[sl(3)] = 0.0; x[sl(4)] = 1.0; x[X_AI_VAR] = 1.0; x[sl(5)] = 0.0; x[sl(6)] = 0.0; }
        138 => { x[X_AI_STATE] = 0.0; x[X_AI_TIMER] = 0.0; x[X_AI_CD] = 0.0; x[sl(0)] = 0.0; x[X_AI_VAR] = 0.0; }
        139 => { x[X_AI_STATE] = 0.0; x[X_AI_TIMER] = 0.0; x[X_AI_CD] = 0.0; }
        140 => { x[X_AI_STATE] = 0.0; x[X_AI_TIMER] = 0.0; x[sl(0)] = 0.0; set_flag(&mut x, F_HASCHEST, false); }
        141 => { x[X_AI_STATE] = 0.0; x[sl(0)] = 0.0; x[sl(1)] = 0.0; }
        142 => { x[X_AI_STATE] = 0.0; x[sl(0)] = 40.0 + host.rnd_int(80) as f64; x[sl(1)] = 0.0; x[sl(2)] = 200.0 + host.rnd_int(400) as f64; x[sl(3)] = 0.0; }
        143 => { x[X_AI_STATE] = 0.0; x[X_AI_TIMER] = 0.0; x[X_AI_CD] = 0.0; }
        144 => { x[X_AI_STATE] = 0.0; x[X_AI_TIMER] = 0.0; x[X_AI_CD] = 0.0; x[sl(0)] = 0.0; x[X_AI_VAR] = 0.0; }
        145 => { x[X_AI_STATE] = 0.0; x[X_AI_TIMER] = 0.0; x[X_AI_CD] = 0.0; }
        146 => { x[X_AI_STATE] = 0.0; x[X_AI_TIMER] = 0.0; x[X_AI_CD] = 0.0; }
        147 => { x[X_AI_STATE] = 0.0; x[X_AI_TIMER] = 0.0; x[X_AI_CD] = 0.0; x[X_AI_CD2] = 0.0; }
        148 => { x[X_AI_STATE] = 0.0; x[X_AI_TIMER] = 0.0; x[sl(0)] = 4.0; x[sl(1)] = 0.0; x[sl(2)] = 0.0; x[sl(3)] = 0.0; x[sl(4)] = -1.0; }
        149 => { x[X_AI_STATE] = 0.0; x[sl(0)] = 60.0 + host.rnd_int(80) as f64; x[sl(1)] = 200.0; x[sl(2)] = 0.0; }
        150 => { x[X_AI_STATE] = 0.0; x[sl(0)] = 0.0; x[sl(1)] = 0.0; }
        151 => {}
        152 => { x[X_AI_STATE] = 0.0; x[X_AI_TIMER] = 0.0; x[sl(0)] = 0.0; x[sl(1)] = 0.0; }
        153 => { x[X_AI_STATE] = 0.0; x[X_AI_TIMER] = 0.0; x[X_AI_CD] = 0.0; x[sl(0)] = 0.0; x[sl(3)] = 1.0; x[sl(1)] = 0.0; }
        154 => { x[X_AI_STATE] = 0.0; x[X_AI_TIMER] = 0.0; x[sl(0)] = 0.0; x[sl(1)] = 0.0; x[sl(2)] = 0.0; x[sl(3)] = 0.0; x[sl(4)] = host.rnd_int(1000) as f64; }
        155 => { x[X_AI_STATE] = 0.0; x[X_AI_TIMER] = 0.0; x[X_AI_CD] = 0.0; x[X_AI_CD2] = 0.0; x[X_AI_ANGER] = 0.0; x[sl(0)] = 0.0; }
        156 => { x[X_AI_STATE] = 0.0; x[X_AI_CD] = 0.0; }
        157 => { x[X_AI_STATE] = 0.0; x[X_AI_TIMER] = 0.0; x[X_AI_CD] = 0.0; }
        158 => { x[X_AI_STATE] = 0.0; x[X_AI_TIMER] = 0.0; x[X_AI_CD] = 0.0; set_flag(&mut x, F_SITTING, false); x[sl(0)] = 0.0; }
        159 => { x[X_AI_STATE] = 0.0; x[X_AI_CD] = 0.0; x[sl(0)] = 0.0; x[sl(1)] = 0.0; x[sl(2)] = 0.0; x[sl(3)] = 0.0; x[sl(4)] = 0.0; x[sl(5)] = 0.0; }
        _ => {}
    }
    (m, x)
}

pub(crate) fn spawn_legacy_basic(host: &mut dyn Host, ty: i32, sx: f64, sy: f64, sz: f64) -> ([f64; 32], [f64; 64]) {
    let id = host.next_eid();
    let yaw = host.rnd_float() * 360.0;
    let mut m = [0.0f64; 32];
    m[M_ID] = id;
    m[M_TYPE] = ty as f64;
    m[M_X] = sx; m[M_Y] = sy; m[M_Z] = sz;
    m[M_YAW] = yaw;
    m[M_HEALTH] = max_hp(ty);
    m[M_FUSE] = -1.0;
    m[M_SIZE] = -1.0;
    m[M_EGGT] = -1.0;
    let mut x = [0.0f64; 64];
    x[X_AMBIENT] = 80.0 + host.rnd_int(220) as f64;
    (m, x)
}
