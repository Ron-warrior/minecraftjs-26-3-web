// fluids.rs — 26.3 fluid simulation rules in Rust.
//
// Exact port of the decision kernel of LocalServer.updateFluid / trySetFluid
// in app/js/local/server.js. The JavaScript side still owns the block-store
// writes and the side effects (drops, art pops, sound); this module reads the
// ten cells around one fluid source/cell and returns the ordered actions.
//
// Input states (u16, 10 cells), in the JS updateFluid order:
//   0: centre, 1: below, 2..5: sides +x,-x,+z,-z,
//   6..9: the cell below each side (for the falling-column rule).
// Output: up to 5 compact actions of 6 u32 values:
//   (dx, dy, dz, op, newState, oldState)
// op 1 = flow write (drop fragile blocks + pop art, then setBlock)
// op 2 = water/lava contact (setBlock + fizz sound)
#![allow(static_mut_refs)]

const WATER: u32 = 8;
const WATER_S: u32 = 9;
const FLOW_LAVA: u32 = 10;
const LAVA_S: u32 = 11;
const COBBLE: u32 = 4;
const OBSIDIAN: u32 = 49;

const SIDE_DX: [i32; 4] = [1, -1, 0, 0];
const SIDE_DZ: [i32; 4] = [0, 0, 1, -1];

#[inline(always)]
unsafe fn ld_u16(p: usize) -> u16 {
    core::ptr::read_unaligned(p as *const u16)
}
#[inline(always)]
unsafe fn st_u32(p: usize, v: u32) {
    core::ptr::write_unaligned(p as *mut u32, v)
}
#[inline(always)]
fn as_ptr(p: i32) -> usize {
    (p as u32) as usize
}

#[inline(always)]
fn is_fluid_id(id: u32) -> bool {
    id == WATER || id == WATER_S || id == FLOW_LAVA || id == LAVA_S
}

/// The JS FRAGILE set: blocks flowing fluid washes away and drops.
#[inline(always)]
fn is_fragile(id: u32) -> bool {
    matches!(
        id,
        50 | 75 | 76 | 55 | 70 | 72 | 147 | 148 | 66 | 27 | 28 | 157 | 132 | 69 | 77
            | 143 | 93 | 94 | 149 | 150 | 31 | 32 | 37 | 38 | 78 | 83 | 51 | 140 | 176 | 177
    )
}

struct Out {
    ptr: usize,
    n: usize,
}

impl Out {
    unsafe fn push(&mut self, dx: i32, dy: i32, dz: i32, op: u32, new_state: u16, old_state: u16) {
        let p = self.ptr + self.n * 24;
        st_u32(p, dx as u32);
        st_u32(p + 4, dy as u32);
        st_u32(p + 8, dz as u32);
        st_u32(p + 12, op);
        st_u32(p + 16, new_state as u32);
        st_u32(p + 20, old_state as u32);
        self.n += 1;
    }
}

#[inline(always)]
fn meta_state(id: u32, meta: u32) -> u16 {
    ((id << 4) | (meta & 15)) as u16
}

/// trySetFluid decision for one target cell. Returns true when it emits an action.
#[allow(clippy::too_many_arguments)]
unsafe fn try_set_fluid(
    out: &mut Out,
    target_state: u16,
    below_state: u16,
    dx: i32,
    dy: i32,
    dz: i32,
    target_y: i32,
    water: bool,
    lvl: u32,
    mut falling: bool,
) -> bool {
    if target_y < -64 || target_y > 319 {
        return false;
    }
    let s = target_state as u32;
    let id = s >> 4;
    let m = s & 15;
    let my_flow = if water { WATER } else { FLOW_LAVA };
    let my_still = if water { WATER_S } else { LAVA_S };
    let op_flow = if water { FLOW_LAVA } else { WATER };
    let op_still = if water { LAVA_S } else { WATER_S };
    if id == my_still {
        return false;
    }
    if id == op_still || id == op_flow {
        let ns = if id == LAVA_S { OBSIDIAN } else { COBBLE };
        out.push(dx, dy, dz, 2, meta_state(ns, 0), target_state);
        return true;
    }
    if id == my_flow {
        if (m & 7) <= lvl {
            return false;
        }
        if (m & 8) != 0 && !falling {
            let bi = (below_state as u32) >> 4;
            if bi == 0 || is_fluid_id(bi) {
                falling = true;
            }
        }
    } else if id != 0 && !is_fragile(id) {
        return false;
    }
    let want = (if falling { 8 } else { 0 }) | (lvl & 7);
    out.push(dx, dy, dz, 1, meta_state(my_flow, want), target_state);
    true
}

/// Update one fluid cell: down first, then the four sides (+x,-x,+z,-z).
/// `y` is the world y of the centre cell. Returns the number of actions written.
#[no_mangle]
pub extern "C" fn fluids26_update(y: i32, states_ptr: i32, out_ptr: i32) -> i32 {
    unsafe {
        let sp = as_ptr(states_ptr);
        let out_p = as_ptr(out_ptr);
        let mut out = Out { ptr: out_p, n: 0 };
        let center = ld_u16(sp) as u32;
        let id = center >> 4;
        let m = center & 15;
        let water = id == WATER || id == WATER_S;
        let lava = id == FLOW_LAVA || id == LAVA_S;
        if !water && !lava {
            return 0;
        }
        let still = id == WATER_S || id == LAVA_S;
        let max_lvl: u32 = if water { 7 } else { 3 };
        let lvl = if still { 0 } else { m & 7 };
        let eff = if still || (m & 8) != 0 { 0 } else { lvl };
        let below = ld_u16(sp + 2);
        try_set_fluid(&mut out, below, 0, 0, -1, 0, y - 1, water, 0, true);
        if eff < max_lvl {
            for i in 0..4usize {
                let tstate = ld_u16(sp + 2 * (2 + i));
                let bstate = ld_u16(sp + 2 * (6 + i));
                try_set_fluid(
                    &mut out,
                    tstate,
                    bstate,
                    SIDE_DX[i],
                    0,
                    SIDE_DZ[i],
                    y,
                    water,
                    eff + 1,
                    false,
                );
            }
        }
        out.n as i32
    }
}

#[no_mangle]
pub extern "C" fn fluids26_version() -> i32 {
    1
}
