// Special-mob AI for the MCJS 26.3 Rust entity kernel.
//
// This module ports the special, per-type behaviours of app/js/local/mobs.js
// for the named special mobs. It is deliberately self-contained: entity.rs
// implements `Host` (world block reads, shared JavaRandom draws, event buffer,
// spawn buffer) and calls `special_tick` / `special_post_tick` /
// `special_death`. That keeps this file independent of the private internals
// of entity.rs and easy to unit-test.
//
// Integration contract:
//   * Call `special_tick(...)` at the start of a mob tick (before generic AI).
//     If it returns true, skip generic seek/wander/move/hop/mob-behaviour for
//     this tick (the JS `continue` paths).
//   * Call `special_post_tick(...)` after generic AI / speed cap and before
//     moveMob for type 61 (blaze), matching the JS tick order. It returns true
//     only when the mob died/removed in the post step (never for blaze today).
//   * Call `special_death(...)` when a mob's health reaches <= 0 (before loot
//     rolling). If it returns true, the death was handled by special code
//     (slime/magma split) and the caller must skip loot for the parent.
//
// Mob core row field indexes match entity.rs (stride 32) and the extra array
// indexes match out/entity-abi.md (stride 64).
//
// No third-party code is copied here.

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
pub(crate) const M_LOVE: usize = 19;
pub(crate) const M_COOL: usize = 20;
pub(crate) const M_BABY: usize = 21;
pub(crate) const M_SIZE: usize = 22;
pub(crate) const M_RABBITTYPE: usize = 23;
pub(crate) const M_BURNT: usize = 24;
pub(crate) const M_DROWNT: usize = 25;
pub(crate) const M_LEAPCD: usize = 26;
pub(crate) const M_EGGT: usize = 27;
pub(crate) const M_DEAD: usize = 28;
pub(crate) const M_WITHER: usize = 29;
pub(crate) const M_TAME: usize = 30;
pub(crate) const M_PERSISTED: usize = 31;

// Extra (companion) row indexes. Keep in sync with out/entity-abi.md.
pub(crate) const E_FLAGS: usize = 0;
pub(crate) const E_CARRIED: usize = 1;
pub(crate) const E_FLEECE: usize = 2;
pub(crate) const E_CATTYPE: usize = 3;
pub(crate) const E_PROF: usize = 4;
pub(crate) const E_TRADESEED: usize = 5;
pub(crate) const E_WILLING: usize = 6;
pub(crate) const E_TARGET: usize = 7;
pub(crate) const E_OWNER: usize = 8;
pub(crate) const E_TELECD: usize = 9;
pub(crate) const E_THROWCD: usize = 10;
pub(crate) const E_DRINKCD: usize = 11;
pub(crate) const E_BEAMCD: usize = 12;
pub(crate) const E_SPELLCD: usize = 13;
pub(crate) const E_BURST: usize = 14;
pub(crate) const E_BURSTT: usize = 15;
pub(crate) const E_GRAZET: usize = 16;
pub(crate) const E_DOORT: usize = 17;
pub(crate) const E_DOORSTAGE: usize = 18;
pub(crate) const E_RIDER: usize = 19;
pub(crate) const E_RIDEROF: usize = 20;
pub(crate) const E_RIDING: usize = 21;
pub(crate) const E_LIFE: usize = 22;
pub(crate) const E_PHASE: usize = 23;
pub(crate) const E_SWOOPCD: usize = 24;
pub(crate) const E_HITCD: usize = 25;
pub(crate) const E_STRENGTH: usize = 26;
pub(crate) const E_COAT: usize = 27;
pub(crate) const E_VARIANT: usize = 28;
pub(crate) const E_ARMOR: usize = 29;
pub(crate) const E_MOIST: usize = 30;
pub(crate) const E_PUFF: usize = 31;
pub(crate) const E_DIGT: usize = 32;
pub(crate) const E_HOMEX: usize = 33;
pub(crate) const E_HOMEZ: usize = 34;
pub(crate) const E_HASEGG: usize = 35;
pub(crate) const E_PHANTOMSIZE: usize = 36;
pub(crate) const E_TEMPER: usize = 37;
pub(crate) const E_MAXTEMPER: usize = 38;
pub(crate) const E_SPITCD: usize = 43;
pub(crate) const E_SHOOTCD: usize = 44;

// Extra flags bits (E_FLAGS).
pub(crate) const FLAG_CHARGED: u32 = 1 << 0;
pub(crate) const FLAG_SITTING: u32 = 1 << 1;
pub(crate) const FLAG_SHEARED: u32 = 1 << 2;
pub(crate) const FLAG_SADDLED: u32 = 1 << 3;
pub(crate) const FLAG_ELDER: u32 = 1 << 4;
pub(crate) const FLAG_TAME: u32 = 1 << 5;
pub(crate) const FLAG_ANGRY: u32 = 1 << 6;
pub(crate) const FLAG_NOCLIP: u32 = 1 << 7;
pub(crate) const FLAG_SHOULDERED: u32 = 1 << 8;
pub(crate) const FLAG_HASCHEST: u32 = 1 << 10;
pub(crate) const FLAG_RIDING_PLAYER: u32 = 1 << 11;
pub(crate) const FLAG_WITCH_AGGRO: u32 = 1 << 15;

// Spare extras used by this module for per-mob scratch state not in the
// first 48 documented slots.
pub(crate) const E_WP_X: usize = 48;
pub(crate) const E_WP_Y: usize = 49;
pub(crate) const E_WP_Z: usize = 50;
pub(crate) const E_WPT: usize = 51;
pub(crate) const E_WP_SET: usize = 52;
pub(crate) const E_HOME_SET: usize = 53;
pub(crate) const E_FANG_DX: usize = 54;
pub(crate) const E_FANG_DZ: usize = 55;
pub(crate) const E_FANG_T: usize = 56;

// Extra event 18 meta kinds beyond the ABI baseline (documented in the report).
pub(crate) const META_ENDER_ANGRY: f64 = 12.0; // entity_metadata 18 = 1
pub(crate) const META_ENDER_CARRIED: f64 = 13.0; // entity_metadata 16 = block, 17 = 0
pub(crate) const META_WITCH_WAG: f64 = 14.0; // entity_metadata 21 = aggro

// Hostile set from app/js/local/mobs.js (HOSTILE).
pub(crate) fn is_hostile_type(t: i32) -> bool {
    matches!(
        t,
        50 | 51 | 52 | 54 | 55 | 56 | 58 | 59 | 60 | 61 | 62 | 63 | 64 | 66 | 68 | 103 | 104
            | 110 | 111 | 113 | 114 | 115
    )
}

const HOSTILE_TYPES: [i32; 22] = [
    50, 51, 52, 54, 55, 56, 58, 59, 60, 61, 62, 63, 64, 66, 68, 103, 104, 110, 111, 113, 114,
    115,
];

// JavaRandom-compatible draws come from the Host so the entity kernel's
// shared RNG stream stays in lockstep with the JS reference path.
pub trait Host {
    fn block(&self, x: i32, y: i32, z: i32) -> i32;
    fn solid_at(&self, x: f64, y: f64, z: f64) -> bool;
    fn sky_open(&self, x: f64, y: f64, z: f64) -> bool;
    fn player_pos(&self) -> (f64, f64, f64);
    /// Player yaw and pitch in degrees (s.pos.yaw / s.pos.pitch).
    fn player_look(&self) -> (f64, f64) {
        (0.0, 0.0)
    }
    fn player_health(&self) -> f64;
    fn no_harm(&self) -> bool {
        false
    }
    fn difficulty(&self) -> i32;
    fn dim(&self) -> i32;
    fn tick_n(&self) -> i32;
    fn raining(&self) -> bool;
    fn mob_griefing(&self) -> bool {
        true
    }
    fn rnd_int(&mut self, bound: u32) -> u32;
    fn rnd_float(&mut self) -> f64;
    fn push_event(&mut self, ev: [f64; 12]);
    fn spawn_mob(&mut self, row: [f64; 32], extra: [f64; 64]);
    fn next_eid(&mut self) -> f64;
    fn for_each_mob(&self, f: &mut dyn FnMut(&[f64; 32], &[f64; 64]));
    /// Villager inventory snapshot as (itemId, count) pairs (for farmerTick).
    fn villager_inventory(&self, _mob_id: f64) -> Vec<(i32, i32)> {
        Vec::new()
    }
    /// Consume `n` items of `item_id` from a villager's inventory.
    fn villager_consume(&mut self, _mob_id: f64, _item_id: i32, _n: i32) {}
    fn ground_y(&self, x: f64, z: f64, from_y: f64) -> f64 {
        let fx = x.floor();
        let fz = z.floor();
        let mut y = 319i32.min(from_y.floor() as i32);
        while y >= -64 {
            if self.solid_at(fx, y as f64, fz) {
                return (y + 1) as f64;
            }
            y -= 1;
        }
        1.0
    }
}

#[inline(always)]
fn block_id(host: &dyn Host, x: i32, y: i32, z: i32) -> i32 {
    host.block(x, y, z) >> 4
}

#[inline(always)]
fn hypot2(x: f64, z: f64) -> f64 {
    let ax = x.abs();
    let az = z.abs();
    let mx = if ax > az { ax } else { az };
    if mx == 0.0 || mx.is_nan() {
        return if mx.is_nan() { f64::NAN } else { 0.0 };
    }
    let q1 = ax / mx;
    let q2 = az / mx;
    ((q1 * q1) + (q2 * q2)).sqrt() * mx
}

#[inline(always)]
fn hypot3(x: f64, y: f64, z: f64) -> f64 {
    let ax = x.abs();
    let ay = y.abs();
    let az = z.abs();
    let mx = ax.max(ay).max(az);
    if mx == 0.0 || mx.is_nan() {
        return if mx.is_nan() { f64::NAN } else { 0.0 };
    }
    let qx = ax / mx;
    let qy = ay / mx;
    let qz = az / mx;
    ((qx * qx) + (qy * qy) + (qz * qz)).sqrt() * mx
}

fn flags(x: &[f64; 64]) -> u32 {
    x[E_FLAGS] as u32
}
fn has_flag(x: &[f64; 64], bit: u32) -> bool {
    (flags(x) & bit) != 0
}
fn set_flag(x: &mut [f64; 64], bit: u32, on: bool) {
    let mut f = flags(x);
    if on {
        f |= bit;
    } else {
        f &= !bit;
    }
    x[E_FLAGS] = f as f64;
}

fn event_drop(host: &mut dyn Host, item: i32, count: i32, x: f64, y: f64, z: f64, damage: i32) {
    // Event 3 extended: [3, itemId, count, x, y, z, damage, potion]
    host.push_event([
        3.0, item as f64, count as f64, x, y, z, damage as f64, 0.0, 0.0, 0.0, 0.0, 0.0,
    ]);
}

fn event_sound(host: &mut dyn Host, code: i32, x: f64, y: f64, z: f64, volume: f64, pitch: f64) {
    host.push_event([
        17.0, code as f64, x, y, z, volume, pitch, 0.0, 0.0, 0.0, 0.0, 0.0,
    ]);
}

fn event_meta(host: &mut dyn Host, mob_id: f64, kind: f64, value: f64) {
    host.push_event([18.0, mob_id, kind, value, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0]);
}

fn event_set_block(host: &mut dyn Host, x: i32, y: i32, z: i32, state: i32) {
    host.push_event([
        14.0, x as f64, y as f64, z as f64, state as f64, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0,
    ]);
}

fn fire_at(host: &mut dyn Host, m: &[f64; 32], kind: i32, power: f64) {
    // kind: 0 ghast fireball (legacy object 63), 1 blaze small fireball (64),
    // 2 wither skull (66), 3 snow golem snowball (61).
    let (px, py, pz) = host.player_pos();
    let dx = px - m[M_X];
    let dy = (py + 1.2) - (m[M_Y] + 1.5);
    let dz = pz - m[M_Z];
    let d = hypot3(dx, dy, dz);
    let d = if d == 0.0 { 1.0 } else { d };
    let sp = if kind == 2 { 1.2 } else { 1.0 };
    host.push_event([
        12.0,
        m[M_X],
        m[M_Y] + 1.5,
        m[M_Z],
        dx / d * sp,
        dy / d * sp,
        dz / d * sp,
        power,
        m[M_ID],
        kind as f64,
        0.0,
        0.0,
    ]);
}

fn new_spawn_row(id: f64, ty: i32, x: f64, y: f64, z: f64, yaw: f64, health: f64) -> [f64; 32] {
    let mut r = [0.0f64; 32];
    r[M_ID] = id;
    r[M_TYPE] = ty as f64;
    r[M_X] = x;
    r[M_Y] = y;
    r[M_Z] = z;
    r[M_YAW] = yaw;
    r[M_HEALTH] = health;
    r[M_FUSE] = -1.0;
    r[M_SIZE] = -1.0;
    r[M_EGGT] = -1.0;
    r
}

fn slime_child_health(size: f64) -> f64 {
    size * size
}

fn ender_teleport(host: &mut dyn Host, m: &mut [f64; 32]) -> bool {
    for _ in 0..16 {
        let nx = m[M_X] + (host.rnd_float() - 0.5) * 64.0;
        let nz = m[M_Z] + (host.rnd_float() - 0.5) * 64.0;
        let ny = host.ground_y(nx, nz, m[M_Y] + 4.0);
        if ny < -62.0 || ny > 317.0 {
            continue;
        }
        let bx = nx.floor() as i32;
        let bz = nz.floor() as i32;
        let surf = block_id(host, bx, ny.floor() as i32 - 1, bz);
        if surf == 8 || surf == 9 {
            continue;
        }
        if block_id(host, bx, ny.floor() as i32, bz) != 0 {
            continue;
        }
        if block_id(host, bx, ny.floor() as i32 + 1, bz) != 0 {
            continue;
        }
        m[M_X] = nx;
        m[M_Y] = ny;
        m[M_Z] = nz;
        m[M_VX] = 0.0;
        m[M_VY] = 0.0;
        m[M_VZ] = 0.0;
        host.push_event([
            13.0, m[M_ID], nx, ny, nz, m[M_YAW], 0.0, 0.0, 0.0, 0.0, 0.0, 0.0,
        ]);
        event_sound(host, 8, nx, ny, nz, 1.0, 1.0); // mob.endermen.portal
        return true;
    }
    false
}

fn ender_pickup(host: &mut dyn Host, m: &mut [f64; 32], x: &mut [f64; 64]) -> bool {
    const SET: [i32; 11] = [2, 3, 12, 13, 37, 38, 39, 40, 46, 81, 82];
    let mx = m[M_X].floor() as i32;
    let my = m[M_Y].floor() as i32;
    let mz = m[M_Z].floor() as i32;
    for _ in 0..6 {
        let bx = mx + host.rnd_int(5) as i32 - 2;
        let by = my + host.rnd_int(3) as i32 - 1;
        let bz = mz + host.rnd_int(5) as i32 - 2;
        let id = block_id(host, bx, by, bz);
        if SET.contains(&id) {
            event_set_block(host, bx, by, bz, 0);
            x[E_CARRIED] = id as f64;
            event_meta(host, m[M_ID], META_ENDER_CARRIED, id as f64);
            return true;
        }
    }
    false
}

fn enderman_tick(host: &mut dyn Host, m: &mut [f64; 32], x: &mut [f64; 64], py: f64, px: f64, pz: f64, dist: f64, raining: bool) {
    let ph = host.player_health();
    if !has_flag(x, FLAG_ANGRY) && ph > 0.0 && dist < 64.0 {
        let (pyaw, ppitch) = host.player_look();
        let yaw_r = pyaw * std::f64::consts::PI / 180.0;
        let pitch_r = ppitch * std::f64::consts::PI / 180.0;
        let lx = -yaw_r.sin() * pitch_r.cos();
        let ly = -pitch_r.sin();
        let lz = yaw_r.cos() * pitch_r.cos();
        let dx = m[M_X] - px;
        let dy = (m[M_Y] + 1.5) - (py + 1.6);
        let dz = m[M_Z] - pz;
        let d = hypot3(dx, dy, dz);
        let d = if d == 0.0 { 1.0 } else { d };
        if (lx * dx + ly * dy + lz * dz) / d > 1.0 - 0.025 / d {
            set_flag(x, FLAG_ANGRY, true);
            x[E_TELECD] = 0.0;
            event_meta(host, m[M_ID], META_ENDER_ANGRY, 1.0);
        }
    }
    if has_flag(x, FLAG_ANGRY) {
        let feet = block_id(host, m[M_X].floor() as i32, m[M_Y].floor() as i32, m[M_Z].floor() as i32);
        if feet == 8 || feet == 9 || (raining && host.sky_open(m[M_X], m[M_Y], m[M_Z])) {
            m[M_HEALTH] -= 1.0;
            if m[M_HEALTH] <= 0.0 {
                return;
            }
            ender_teleport(host, m);
        } else {
            let cd = if x[E_TELECD] <= 0.0 { 40.0 } else { x[E_TELECD] };
            if cd - 1.0 <= 0.0 {
                x[E_TELECD] = 40.0 + host.rnd_int(60) as f64;
                ender_teleport(host, m);
            } else {
                x[E_TELECD] = cd - 1.0;
            }
        }
        if x[E_CARRIED] == 0.0 && host.mob_griefing() && host.rnd_int(2000) == 0 {
            ender_pickup(host, m, x);
        }
    }
}

fn witch_tick(host: &mut dyn Host, m: &mut [f64; 32], x: &mut [f64; 64], py: f64, px: f64, pz: f64, dist: f64) {
    let ph = host.player_health();
    let foe = dist < 16.0 && ph > 0.0 && !host.no_harm();
    let ag = if foe { 1.0 } else { 0.0 };
    let old_ag = if has_flag(x, FLAG_WITCH_AGGRO) { 1.0 } else { 0.0 };
    if ag != old_ag {
        set_flag(x, FLAG_WITCH_AGGRO, ag != 0.0);
        event_meta(host, m[M_ID], META_WITCH_WAG, ag);
    }
    if !foe {
        return;
    }
    if x[E_THROWCD] > 0.0 {
        x[E_THROWCD] -= 1.0;
    } else {
        // throwWitch(m, dist)
        let dmg = if dist >= 8.0 { 24586.0 } else { 24588.0 };
        let dx = px - m[M_X];
        let dy = (py + 0.9) - (m[M_Y] + 1.5);
        let dz = pz - m[M_Z];
        let d = hypot3(dx, dy, dz);
        let d = if d == 0.0 { 1.0 } else { d };
        let sp = 1.2;
        host.push_event([
            15.0,
            m[M_X],
            m[M_Y] + 1.5,
            m[M_Z],
            dx / d * sp,
            dy / d * sp + 0.25,
            dz / d * sp,
            0.0,
            dmg,
            m[M_ID],
            0.0,
            0.0,
        ]);
        event_sound(host, 5, m[M_X], m[M_Y], m[M_Z], 0.7, 1.0);
        x[E_THROWCD] = 60.0 + host.rnd_int(40) as f64;
    }
    if m[M_HEALTH] < 26.0 {
        if x[E_DRINKCD] <= 0.0 {
            x[E_DRINKCD] = 150.0;
            m[M_HEALTH] = (m[M_HEALTH] + 6.0).min(26.0);
            event_sound(host, 4, m[M_X], m[M_Y], m[M_Z], 0.6, 0.9);
        } else {
            x[E_DRINKCD] -= 1.0;
        }
    } else {
        x[E_DRINKCD] = 0.0;
    }
}

fn ghast_tick(host: &mut dyn Host, m: &mut [f64; 32], x: &mut [f64; 64], py: f64, px: f64, pz: f64, dist: f64) {
    x[E_WPT] = (if x[E_WPT] == 0.0 { 0.0 } else { x[E_WPT] }) - 1.0;
    let has_wp = x[E_WP_SET] != 0.0;
    let dw = if has_wp {
        hypot3(x[E_WP_X] - m[M_X], x[E_WP_Y] - m[M_Y], x[E_WP_Z] - m[M_Z])
    } else {
        99.0
    };
    if !has_wp || x[E_WPT] <= 0.0 || dw < 2.0 {
        let a = host.rnd_float() * std::f64::consts::PI * 2.0;
        let r = 8.0 + host.rnd_float() * 12.0;
        let wy = (py + (host.rnd_float() * 10.0 - 3.0)).max(60.0);
        x[E_WP_X] = px + a.cos() * r;
        x[E_WP_Y] = wy;
        x[E_WP_Z] = pz + a.sin() * r;
        x[E_WPT] = 120.0;
        x[E_WP_SET] = 1.0;
    }
    let dx = x[E_WP_X] - m[M_X];
    let dy = x[E_WP_Y] - m[M_Y];
    let dz = x[E_WP_Z] - m[M_Z];
    let d = hypot3(dx, dy, dz);
    let d = if d == 0.0 { 1.0 } else { d };
    let sp = 0.35;
    m[M_VX] += ((dx / d) * sp - m[M_VX]) * 0.06;
    m[M_VY] += ((dy / d) * sp - m[M_VY]) * 0.06;
    m[M_VZ] += ((dz / d) * sp - m[M_VZ]) * 0.06;
    let nx = m[M_X] + m[M_VX];
    let ny = m[M_Y] + m[M_VY];
    let nz = m[M_Z] + m[M_VZ];
    if host.solid_at(nx, ny, nz) {
        x[E_WPT] = 0.0;
        m[M_VX] = 0.0;
        m[M_VY] = 0.0;
        m[M_VZ] = 0.0;
    } else {
        m[M_X] = nx;
        m[M_Y] = ny;
        m[M_Z] = nz;
    }
    m[M_YAW] = (-(px - m[M_X])).atan2(pz - m[M_Z]) * 180.0 / std::f64::consts::PI;
    if m[M_ATKCD] > 0.0 {
        m[M_ATKCD] -= 1.0;
    } else if dist < 48.0 && dist > 4.0 && host.player_health() > 0.0 && !host.no_harm() {
        m[M_ATKCD] = 60.0;
        fire_at(host, m, 0, 3.0);
    }
}

fn sheep_tick(host: &mut dyn Host, m: &mut [f64; 32], x: &mut [f64; 64]) {
    if !has_flag(x, FLAG_SHEARED) {
        return;
    }
    let mut g = if x[E_GRAZET] == 0.0 {
        200.0 + host.rnd_int(600) as f64
    } else {
        x[E_GRAZET]
    };
    g -= 1.0;
    if g <= 0.0 {
        let fx = m[M_X].floor() as i32;
        let fy = (m[M_Y] - 1.0).floor() as i32;
        let fz = m[M_Z].floor() as i32;
        let below = block_id(host, fx, fy, fz);
        let at_feet = block_id(host, fx, m[M_Y].floor() as i32, fz);
        g = 200.0 + host.rnd_int(600) as f64;
        if at_feet == 31 {
            event_set_block(host, fx, m[M_Y].floor() as i32, fz, 0);
            set_flag(x, FLAG_SHEARED, false);
            event_meta(host, m[M_ID], 1.0, x[E_FLEECE]);
        } else if below == 2 {
            set_flag(x, FLAG_SHEARED, false);
            event_set_block(host, fx, fy, fz, 3 << 4);
            event_meta(host, m[M_ID], 1.0, x[E_FLEECE]);
        }
    }
    x[E_GRAZET] = g;
}

fn nearest_hostile(host: &dyn Host, m: &[f64; 32], radius: f64) -> Option<(f64, f64, f64, f64, i32)> {
    let mut best_id = 0.0f64;
    let mut best_d = radius;
    let mut bx = 0.0;
    let mut by = 0.0;
    let mut bz = 0.0;
    let mut bt = 0i32;
    host.for_each_mob(&mut |o: &[f64; 32], _oe: &[f64; 64]| {
        let t = o[M_TYPE] as i32;
        if !is_hostile_type(t) || o[M_HEALTH] <= 0.0 || o[M_DEAD] != 0.0 {
            return;
        }
        let d = hypot2(o[M_X] - m[M_X], o[M_Z] - m[M_Z]);
        if d < best_d {
            best_d = d;
            best_id = o[M_ID];
            bx = o[M_X];
            by = o[M_Y];
            bz = o[M_Z];
            bt = t;
        }
    });
    if best_id != 0.0 {
        Some((best_id, bx, by, bz, bt))
    } else {
        None
    }
}

fn snow_tick(host: &mut dyn Host, m: &mut [f64; 32], x: &mut [f64; 64]) {
    let id = m[M_ID];
    let tick = host.tick_n();
    if (tick as i64 + id as i64) % 10 == 0 {
        let bx = m[M_X].floor() as i32;
        let by = m[M_Y].floor() as i32;
        let bz = m[M_Z].floor() as i32;
        if block_id(host, bx, by, bz) == 0 {
            let below = block_id(host, bx, by - 1, bz);
            if below != 0 && host.solid_at(bx as f64 + 0.5, by as f64 - 0.5, bz as f64 + 0.5) {
                event_set_block(host, bx, by, bz, 78 << 4);
            }
        }
    }
    let best = nearest_hostile(host, m, 10.0);
    if let Some((_tid, tx, ty, tz, _tt)) = best {
        if x[E_SHOOTCD] <= 0.0 {
            x[E_SHOOTCD] = 30.0;
            let dx = tx - m[M_X];
            let dy = (ty + 0.5) - (m[M_Y] + 1.5);
            let dz = tz - m[M_Z];
            let d = hypot3(dx, dy, dz);
            let d = if d == 0.0 { 1.0 } else { d };
            let sp = 1.5;
            host.push_event([
                12.0,
                m[M_X],
                m[M_Y] + 1.5,
                m[M_Z],
                dx / d * sp,
                dy / d * sp + 0.15,
                dz / d * sp,
                0.0,
                m[M_ID],
                3.0, // snowball spawn
                0.0,
                0.0,
            ]);
            event_sound(host, 1, m[M_X], m[M_Y], m[M_Z], 0.7, 1.0);
        } else {
            x[E_SHOOTCD] -= 1.0;
        }
    } else if x[E_SHOOTCD] > 0.0 {
        x[E_SHOOTCD] -= 1.0;
    }
}

fn golem_tick(host: &mut dyn Host, m: &mut [f64; 32], x: &mut [f64; 64]) {
    let best = nearest_hostile(host, m, 16.0);
    x[E_TARGET] = best.map(|b| b.0).unwrap_or(0.0);
}

fn turtle_tick(host: &mut dyn Host, m: &mut [f64; 32], x: &mut [f64; 64]) {
    if x[E_HASEGG] == 0.0 {
        x[E_DIGT] = 0.0;
        return;
    }
    if x[E_HOME_SET] == 0.0 {
        x[E_HOMEX] = m[M_X].floor();
        x[E_HOMEZ] = m[M_Z].floor();
        x[E_HOME_SET] = 1.0;
    }
    let dx = x[E_HOMEX] + 0.5 - m[M_X];
    let dz = x[E_HOMEZ] + 0.5 - m[M_Z];
    let d = hypot2(dx, dz);
    if d > 2.0 {
        m[M_WX] = dx / d;
        m[M_WZ] = dz / d;
        m[M_WANDERT] = m[M_WANDERT].max(20.0);
        x[E_DIGT] = 0.0;
        return;
    }
    let bx = m[M_X].floor() as i32;
    let by = (m[M_Y] - 1.0).floor() as i32;
    let bz = m[M_Z].floor() as i32;
    if block_id(host, bx, by, bz) != 12 || block_id(host, bx, by + 1, bz) != 0 {
        x[E_DIGT] = 0.0;
        return;
    }
    if !host.mob_griefing() {
        return;
    }
    m[M_WX] = 0.0;
    m[M_WZ] = 0.0;
    x[E_DIGT] += 1.0;
    let id = m[M_ID];
    if (host.tick_n() as i64 + id as i64) % 20 == 0 {
        event_sound(host, 16, m[M_X], m[M_Y], m[M_Z], 0.5, 1.0);
    }
    if x[E_DIGT] >= 200.0 {
        x[E_DIGT] = 0.0;
        x[E_HASEGG] = 0.0;
        let n = 1 + host.rnd_int(4) as i32;
        event_set_block(host, bx, by + 1, bz, (257i32 << 4) | ((n - 1) & 3));
    }
}

fn farmer_tick(host: &mut dyn Host, m: &mut [f64; 32]) {
    let inv = host.villager_inventory(m[M_ID]);
    let has = |id: i32| inv.iter().any(|&(i, c)| i == id && c > 0);
    let farm_item = has(295) || has(391) || has(392);
    let mut bread = 0i32;
    let mut pot = 0i32;
    let mut car = 0i32;
    let mut wheat = 0i32;
    for &(i, c) in &inv {
        if i == 297 {
            bread += c;
        } else if i == 392 {
            pot += c;
        } else if i == 391 {
            car += c;
        } else if i == 296 {
            wheat += c;
        }
    }
    let quota = bread >= 15 || pot >= 60 || car >= 60 || wheat >= 45;
    let x0 = m[M_X].floor() as i32;
    let y0 = m[M_Y].floor() as i32;
    let z0 = m[M_Z].floor() as i32;
    let mut best: Option<(i32, i32, i32)> = None;
    let mut best_d2 = 1e9f64;
    let mut best_plant: Option<(i32, i32, i32)> = None;
    let mut best_plant_d2 = 1e9f64;
    for dx in -16..=16 {
        for dz in -16..=16 {
            for dy in -3..=3 {
                let st = host.block(x0 + dx, y0 + dy, z0 + dz);
                if (st >> 4) != 60 {
                    continue;
                }
                let above = host.block(x0 + dx, y0 + dy + 1, z0 + dz);
                let aid = above >> 4;
                let am = above & 15;
                let d2 = (dx * dx + dz * dz + dy * dy) as f64;
                let crop = aid == 59 || aid == 141 || aid == 142;
                if !quota && crop && am == 7 && d2 < best_d2 {
                    best_d2 = d2;
                    best = Some((x0 + dx, y0 + dy + 1, z0 + dz));
                } else if farm_item && aid == 0 && d2 < best_plant_d2 {
                    best_plant_d2 = d2;
                    best_plant = Some((x0 + dx, y0 + dy + 1, z0 + dz));
                }
            }
        }
    }
    let go = |m: &mut [f64; 32], tx: i32, tz: i32| {
        let dx = tx as f64 + 0.5 - m[M_X];
        let dz = tz as f64 + 0.5 - m[M_Z];
        let d = hypot2(dx, dz);
        let d = if d == 0.0 { 1.0 } else { d };
        m[M_WX] = dx / d;
        m[M_WZ] = dz / d;
        m[M_WANDERT] = 30.0;
    };
    if let Some((bx, by, bz)) = best {
        if best_d2 > 6.25 {
            go(m, bx, bz);
            return;
        }
        let aid = block_id(host, bx, by, bz);
        event_set_block(host, bx, by, bz, 0);
        if aid == 59 {
            event_drop(host, 296, 1, bx as f64 + 0.5, by as f64 + 0.5, bz as f64 + 0.5, 0);
            let n = host.rnd_int(4) as i32;
            for _ in 0..n {
                event_drop(host, 295, 1, bx as f64 + 0.5, by as f64 + 0.5, bz as f64 + 0.5, 0);
            }
        } else if aid == 141 {
            let n = 1 + host.rnd_int(4) as i32;
            for _ in 0..n {
                event_drop(host, 391, 1, bx as f64 + 0.5, by as f64 + 0.5, bz as f64 + 0.5, 0);
            }
        } else if aid == 142 {
            let n = 1 + host.rnd_int(4) as i32;
            for _ in 0..n {
                event_drop(host, 392, 1, bx as f64 + 0.5, by as f64 + 0.5, bz as f64 + 0.5, 0);
            }
        }
        return;
    }
    if let Some((bx, by, bz)) = best_plant {
        if best_plant_d2 > 6.25 {
            go(m, bx, bz);
            return;
        }
        let order = [295, 392, 391];
        let block = |pid: i32| -> i32 {
            match pid {
                295 => 59,
                392 => 142,
                _ => 141,
            }
        };
        for pid in order {
            if has(pid) {
                host.villager_consume(m[M_ID], pid, 1);
                event_set_block(host, bx, by, bz, block(pid) << 4);
                break;
            }
        }
    }
}

fn blaze_post_tick(host: &mut dyn Host, m: &mut [f64; 32], x: &mut [f64; 64], px: f64, pz: f64, night: bool, dist: f64) {
    let hostile_now = night || host.dim() == -1 || m[M_Y] < 55.0;
    if hostile_now && dist < 16.0 && dist > 2.0 {
        let sp = if dist == 0.0 { 1.0 } else { dist };
        m[M_VX] += ((px - m[M_X]) / sp) * 0.2 * 0.3;
        m[M_VZ] += ((pz - m[M_Z]) / sp) * 0.2 * 0.3;
        m[M_YAW] = (-(px - m[M_X])).atan2(pz - m[M_Z]) * 180.0 / std::f64::consts::PI;
    }
    let gy = host.ground_y(m[M_X], m[M_Z], m[M_Y] + 2.0);
    if m[M_Y] < gy + 1.0 && m[M_VY] < 0.3 {
        m[M_VY] = (m[M_VY] + 0.12).min(0.4);
    } else if m[M_Y] > gy + 3.0 {
        m[M_VY] -= 0.05;
    }
    if x[E_BURST] > 0.0 {
        x[E_BURSTT] -= 1.0;
        if x[E_BURSTT] <= 0.0 {
            x[E_BURSTT] = 10.0;
            x[E_BURST] -= 1.0;
            fire_at(host, m, 1, 2.0);
        }
    } else if m[M_ATKCD] > 0.0 {
        m[M_ATKCD] -= 1.0;
    } else if hostile_now && dist < 18.0 && dist > 2.0 && host.player_health() > 0.0 && !host.no_harm() {
        m[M_ATKCD] = 60.0;
        x[E_BURST] = 3.0;
        x[E_BURSTT] = 0.0;
    }
}

// Main pre-AI hook. Returns true when the mob must skip the generic AI/move
// step for this tick.
pub(crate) fn special_tick(
    host: &mut dyn Host,
    m: &mut [f64; 32],
    x: &mut [f64; 64],
    px: f64,
    py: f64,
    pz: f64,
    night: bool,
    raining: bool,
) -> bool {
    let ty = m[M_TYPE] as i32;
    let dx = px - m[M_X];
    let dz = pz - m[M_Z];
    let dist = hypot2(dx, dz);
    match ty {
        50 => {
            // Creeper: the generic path starts the 30t fuse; once lit, this
            // owns the countdown and the charged explosion radius/power.
            if m[M_FUSE] >= 0.0 {
                m[M_FUSE] -= 1.0;
                if m[M_FUSE] <= 0.0 {
                    let charged = has_flag(x, FLAG_CHARGED);
                    let radius = if charged { 6.0 } else { 3.0 };
                    let power = if charged { 2.0 } else { 1.0 };
                    host.push_event([
                        5.0,
                        m[M_X],
                        m[M_Y],
                        m[M_Z],
                        radius,
                        m[M_ID],
                        power,
                        0.0,
                        0.0,
                        0.0,
                        0.0,
                        0.0,
                    ]);
                    event_sound(host, 11, m[M_X], m[M_Y], m[M_Z], 1.0, 1.0);
                    m[M_HEALTH] = 0.0;
                    m[M_DEAD] = 1.0;
                    return true;
                }
                return true;
            }
            false
        }
        55 => false,
        151 => {
            // 26.3 sulfur cube: slime-like hop while on the ground.
            if m[M_ONGROUND] != 0.0 {
                m[M_VY] = 0.35;
            }
            false
        }
        62 => {
            // Magma cube size roll on first tick (setSlimeSize).
            if m[M_SIZE] < 0.0 {
                let sz = match host.rnd_int(3) {
                    0 => 1.0,
                    1 => 2.0,
                    _ => 4.0,
                };
                m[M_SIZE] = sz;
                m[M_HEALTH] = sz * sz;
            }
            false
        }
        56 => {
            ghast_tick(host, m, x, py, px, pz, dist);
            true
        }
        58 => {
            enderman_tick(host, m, x, py, px, pz, dist, raining);
            // If water/rain killed it, skip generic AI but let death handling run.
            m[M_HEALTH] <= 0.0
        }
        66 => {
            witch_tick(host, m, x, py, px, pz, dist);
            false
        }
        91 => {
            sheep_tick(host, m, x);
            false
        }
        97 => {
            snow_tick(host, m, x);
            false
        }
        99 => {
            golem_tick(host, m, x);
            false
        }
        102 => {
            turtle_tick(host, m, x);
            false
        }
        120 => {
            if m[M_BABY] <= 0.0
                && (x[E_PROF] as i32) == 0
                && host.mob_griefing()
                && (host.tick_n() as i64 + m[M_ID] as i64) % 20 == 0
            {
                farmer_tick(host, m);
            }
            false
        }
        _ => false,
    }
}

// Post-AI hook (after generic seek/wander + speed cap, before moveMob). Only
// blaze needs this phase in the JS tick order. Returns true if the mob should
// skip moveMob / was removed (currently never).
pub(crate) fn special_post_tick(
    host: &mut dyn Host,
    m: &mut [f64; 32],
    x: &mut [f64; 64],
    px: f64,
    _py: f64,
    pz: f64,
    night: bool,
    _raining: bool,
) -> bool {
    let ty = m[M_TYPE] as i32;
    if ty == 61 {
        let dist = hypot2(px - m[M_X], pz - m[M_Z]);
        blaze_post_tick(host, m, x, px, pz, night, dist);
    } else if ty == 114 {
        // Evokers are handled by entity_ai_extra.rs, not this module.
    }
    false
}

// Death hook: slime/magma cube split into 2-4 children at half size. Returns
// true when the parent's death was consumed by the split (skip parent loot).
pub(crate) fn special_death(host: &mut dyn Host, m: &mut [f64; 32], _x: &mut [f64; 64]) -> bool {
    let ty = m[M_TYPE] as i32;
    if (ty == 55 || ty == 62) && (m[M_SIZE] <= 0.0 && 1.0 > 1.0 || m[M_SIZE] > 1.0) {
        let size = if m[M_SIZE] <= 0.0 { 1.0 } else { m[M_SIZE] };
        if size > 1.0 {
            let half = ((size as i32) >> 1).max(1) as f64;
            let n = 2.0 + (host.rnd_float() * 3.0).floor();
            let n = n as i32;
            for _ in 0..n {
                let ox = host.rnd_float() - 0.5;
                let oz = host.rnd_float() - 0.5;
                let yaw = host.rnd_float() * 360.0;
                let vx = (host.rnd_float() - 0.5) * 0.6;
                let vz = (host.rnd_float() - 0.5) * 0.6;
                let id = host.next_eid();
                let mut row = new_spawn_row(
                    id,
                    ty,
                    m[M_X] + ox,
                    m[M_Y] + 0.5,
                    m[M_Z] + oz,
                    yaw,
                    slime_child_health(half),
                );
                row[M_SIZE] = half;
                row[M_VX] = vx;
                row[M_VY] = 0.4;
                row[M_VZ] = vz;
                let extra = [0.0f64; 64];
                host.spawn_mob(row, extra);
            }
            event_sound(host, 15, m[M_X], m[M_Y], m[M_Z], 1.0, 1.0); // mob.slime.big
            m[M_DEAD] = 1.0;
            return true;
        }
    }
    false
}

// Expose the hostile table for callers that need the same classification
// (e.g. iron golem / snow golem target scans).
pub(crate) fn hostile_types() -> &'static [i32] {
    &HOSTILE_TYPES
}

#[cfg(test)]
mod tests {
    use super::*;

    struct TestHost {
        rng: u64,
        events: Vec<[f64; 12]>,
        spawns: Vec<([f64; 32], [f64; 64])>,
        mobs: Vec<[f64; 32]>,
        px: f64,
        py: f64,
        pz: f64,
        tick: i32,
    }
    impl TestHost {
        fn new() -> Self {
            Self {
                rng: 0x123456789abcn,
                events: Vec::new(),
                spawns: Vec::new(),
                mobs: Vec::new(),
                px: 0.0,
                py: 64.0,
                pz: 0.0,
                tick: 0,
            }
        }
    }
    impl Host for TestHost {
        fn block(&self, _x: i32, _y: i32, _z: i32) -> i32 {
            0
        }
        fn solid_at(&self, _x: f64, _y: f64, _z: f64) -> bool {
            false
        }
        fn sky_open(&self, _x: f64, _y: f64, _z: f64) -> bool {
            true
        }
        fn player_pos(&self) -> (f64, f64, f64) {
            (self.px, self.py, self.pz)
        }
        fn player_health(&self) -> f64 {
            20.0
        }
        fn difficulty(&self) -> i32 {
            2
        }
        fn dim(&self) -> i32 {
            0
        }
        fn tick_n(&self) -> i32 {
            self.tick
        }
        fn raining(&self) -> bool {
            false
        }
        fn rnd_int(&mut self, bound: u32) -> u32 {
            self.rng = self.rng.wrapping_mul(0x5DEECE66D).wrapping_add(0xB) & ((1u64 << 48) - 1);
            let bits = (self.rng >> 17) as i64;
            (bits % bound.max(1) as i64) as u32
        }
        fn rnd_float(&mut self) -> f64 {
            self.rng = self.rng.wrapping_mul(0x5DEECE66D).wrapping_add(0xB) & ((1u64 << 48) - 1);
            (self.rng >> 24) as f64 / 16777216.0
        }
        fn push_event(&mut self, ev: [f64; 12]) {
            self.events.push(ev);
        }
        fn spawn_mob(&mut self, row: [f64; 32], extra: [f64; 64]) {
            self.spawns.push((row, extra));
        }
        fn next_eid(&mut self) -> f64 {
            100.0
        }
        fn for_each_mob(&self, f: &mut dyn FnMut(&[f64; 32], &[f64; 64])) {
            let zero = [0.0f64; 64];
            for r in &self.mobs {
                f(r, &zero);
            }
        }
    }

    fn mob(ty: i32, x: f64, y: f64, z: f64) -> [f64; 32] {
        let mut m = [0.0f64; 32];
        m[M_ID] = 7.0;
        m[M_TYPE] = ty as f64;
        m[M_X] = x;
        m[M_Y] = y;
        m[M_Z] = z;
        m[M_HEALTH] = 20.0;
        m[M_FUSE] = -1.0;
        m[M_SIZE] = -1.0;
        m[M_EGGT] = -1.0;
        m
    }

    #[test]
    fn creeper_charged_explosion_event_has_power() {
        let mut host = TestHost::new();
        let mut m = mob(50, 0.0, 64.0, 0.0);
        let mut x = [0.0f64; 64];
        m[M_FUSE] = 1.0;
        x[E_FLAGS] = FLAG_CHARGED as f64;
        assert!(special_tick(&mut host, &mut m, &mut x, 3.0, 64.0, 0.0, false, false));
        let ev = host.events.iter().find(|e| e[0] == 5.0).expect("explode event");
        assert_eq!(ev[4], 6.0);
        assert_eq!(ev[6], 2.0);
    }

    #[test]
    fn slime_size_one_does_not_split() {
        let mut host = TestHost::new();
        let mut m = mob(55, 0.0, 64.0, 0.0);
        m[M_SIZE] = 1.0;
        m[M_HEALTH] = 0.0;
        let mut x = [0.0f64; 64];
        assert!(!special_death(&mut host, &mut m, &mut x));
        assert!(host.spawns.is_empty());
    }

    #[test]
    fn slime_split_spawns_children() {
        let mut host = TestHost::new();
        let mut m = mob(55, 0.0, 64.0, 0.0);
        m[M_SIZE] = 4.0;
        m[M_HEALTH] = 0.0;
        let mut x = [0.0f64; 64];
        assert!(special_death(&mut host, &mut m, &mut x));
        assert!(!host.spawns.is_empty());
        for (r, _) in &host.spawns {
            assert_eq!(r[M_SIZE], 2.0);
            assert_eq!(r[M_HEALTH], 4.0);
        }
    }

    #[test]
    fn magma_cube_draws_size() {
        let mut host = TestHost::new();
        let mut m = mob(62, 0.0, 64.0, 0.0);
        let mut x = [0.0f64; 64];
        assert!(!special_tick(&mut host, &mut m, &mut x, 100.0, 64.0, 0.0, false, false));
        assert!(m[M_SIZE] >= 1.0);
        assert_eq!(m[M_HEALTH], m[M_SIZE] * m[M_SIZE]);
    }
}
