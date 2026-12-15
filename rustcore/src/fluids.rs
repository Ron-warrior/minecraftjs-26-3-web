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

// ---------------- batched fluid tick ----------------
// One wasm call plans every due fluid cell of a tick in queue order.
// Input record (32 bytes): x,y,z (i32), 10 states (u16) at +12.
// Output record (32 bytes): tx,ty,tz (i32), op,newState,oldState,src (u32), pad.
// Writes from earlier cells update the local grid so later cells see them.
struct FGrid {
    p: usize,
    nx: i32,
    ny: i32,
    nz: i32,
    ox: i32,
    oy: i32,
    oz: i32,
}
impl FGrid {
    #[inline(always)]
    unsafe fn get(&self, x: i32, y: i32, z: i32) -> u16 {
        let lx = x - self.ox;
        let ly = y - self.oy;
        let lz = z - self.oz;
        if lx < 0 || ly < 0 || lz < 0 || lx >= self.nx || ly >= self.ny || lz >= self.nz {
            return 0;
        }
        let i = (((ly * self.nz + lz) * self.nx) + lx) as usize;
        ld_u16(self.p + i * 2)
    }
    #[inline(always)]
    unsafe fn set(&self, x: i32, y: i32, z: i32, v: u16) {
        let lx = x - self.ox;
        let ly = y - self.oy;
        let lz = z - self.oz;
        if lx < 0 || ly < 0 || lz < 0 || lx >= self.nx || ly >= self.ny || lz >= self.nz {
            return;
        }
        let i = (((ly * self.nz + lz) * self.nx) + lx) as usize;
        core::ptr::write_unaligned((self.p + i * 2) as *mut u16, v);
    }
}

#[allow(clippy::too_many_arguments)]
unsafe fn try_set_fluid_grid(
    out_p: usize,
    n: &mut usize,
    grid: &FGrid,
    src: u32,
    tx: i32,
    ty: i32,
    tz: i32,
    water: bool,
    lvl: u32,
    mut falling: bool,
) -> bool {
    if ty < -64 || ty > 319 {
        return false;
    }
    let target_state = grid.get(tx, ty, tz);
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
        let new_s = meta_state(ns, 0);
        grid.set(tx, ty, tz, new_s);
        let p = out_p + *n * 32;
        st_u32(p, tx as u32);
        st_u32(p + 4, ty as u32);
        st_u32(p + 8, tz as u32);
        st_u32(p + 12, 2);
        st_u32(p + 16, new_s as u32);
        st_u32(p + 20, target_state as u32);
        st_u32(p + 24, src);
        *n += 1;
        return true;
    }
    if id == my_flow {
        if (m & 7) <= lvl {
            return false;
        }
        if (m & 8) != 0 && !falling {
            let bi = (grid.get(tx, ty - 1, tz) as u32) >> 4;
            if bi == 0 || is_fluid_id(bi) {
                falling = true;
            }
        }
    } else if id != 0 && !is_fragile(id) {
        return false;
    }
    let want = (if falling { 8 } else { 0 }) | (lvl & 7);
    let new_s = meta_state(my_flow, want);
    grid.set(tx, ty, tz, new_s);
    let p = out_p + *n * 32;
    st_u32(p, tx as u32);
    st_u32(p + 4, ty as u32);
    st_u32(p + 8, tz as u32);
    st_u32(p + 12, 1);
    st_u32(p + 16, new_s as u32);
    st_u32(p + 20, target_state as u32);
    st_u32(p + 24, src);
    *n += 1;
    true
}

/// Batch fluid tick. Input cells at cells_ptr (32 bytes each), grid scratch at
/// grid_ptr with max `grid_cap` cells, output actions at out_ptr (32 bytes,
/// max out_cap). Returns action count, or -1 when the grid does not fit.
#[allow(clippy::too_many_arguments)]
#[no_mangle]
pub extern "C" fn fluids26_tick_batch(
    grid_ptr: i32,
    grid_cap: i32,
    cells_ptr: i32,
    n: i32,
    out_ptr: i32,
    out_cap: i32,
) -> i32 {
    unsafe {
        if n <= 0 {
            return 0;
        }
        let cp = as_ptr(cells_ptr);
        let mut minx = i32::MAX;
        let mut maxx = i32::MIN;
        let mut miny = i32::MAX;
        let mut maxy = i32::MIN;
        let mut minz = i32::MAX;
        let mut maxz = i32::MIN;
        for i in 0..n as usize {
            let p = cp + i * 32;
            let x = core::ptr::read_unaligned(p as *const i32);
            let y = core::ptr::read_unaligned((p + 4) as *const i32);
            let z = core::ptr::read_unaligned((p + 8) as *const i32);
            if x - 1 < minx { minx = x - 1; }
            if x + 1 > maxx { maxx = x + 1; }
            if y - 1 < miny { miny = y - 1; }
            if y + 1 > maxy { maxy = y + 1; }
            if z - 1 < minz { minz = z - 1; }
            if z + 1 > maxz { maxz = z + 1; }
        }
        let nx = maxx - minx + 1;
        let ny = maxy - miny + 1;
        let nz = maxz - minz + 1;
        let cells = (nx as i64) * (ny as i64) * (nz as i64);
        if cells <= 0 || cells > grid_cap as i64 {
            return -1;
        }
        let grid = FGrid { p: as_ptr(grid_ptr), nx, ny, nz, ox: minx, oy: miny, oz: minz };
        core::ptr::write_bytes(grid_ptr as *mut u8, 0, (cells * 2) as usize);
        // Place every cell's 10 input states into the grid first.
        for i in 0..n as usize {
            let p = cp + i * 32;
            let x = core::ptr::read_unaligned(p as *const i32);
            let y = core::ptr::read_unaligned((p + 4) as *const i32);
            let z = core::ptr::read_unaligned((p + 8) as *const i32);
            let sp = p + 12;
            grid.set(x, y, z, ld_u16(sp));
            grid.set(x, y - 1, z, ld_u16(sp + 2));
            for k in 0..4usize {
                let dx = SIDE_DX[k];
                let dz = SIDE_DZ[k];
                grid.set(x + dx, y, z + dz, ld_u16(sp + 4 + k * 2));
                grid.set(x + dx, y - 1, z + dz, ld_u16(sp + 12 + k * 2));
            }
        }
        let out_p = as_ptr(out_ptr);
        let mut out_n: usize = 0;
        let cap = out_cap as usize;
        for i in 0..n as usize {
            let p = cp + i * 32;
            let x = core::ptr::read_unaligned(p as *const i32);
            let y = core::ptr::read_unaligned((p + 4) as *const i32);
            let z = core::ptr::read_unaligned((p + 8) as *const i32);
            let center = grid.get(x, y, z) as u32;
            let id = center >> 4;
            let m = center & 15;
            let water = id == WATER || id == WATER_S;
            let lava = id == FLOW_LAVA || id == LAVA_S;
            if !water && !lava {
                continue;
            }
            let still = id == WATER_S || id == LAVA_S;
            let max_lvl: u32 = if water { 7 } else { 3 };
            let lvl = if still { 0 } else { m & 7 };
            let eff = if still || (m & 8) != 0 { 0 } else { lvl };
            if out_n + 5 > cap {
                return -1;
            }
            // Down first, then four sides in +x,-x,+z,-z order.
            try_set_fluid_grid(out_p, &mut out_n, &grid, i as u32, x, y - 1, z, water, 0, true);
            if eff < max_lvl {
                for k in 0..4usize {
                    try_set_fluid_grid(
                        out_p,
                        &mut out_n,
                        &grid,
                        i as u32,
                        x + SIDE_DX[k],
                        y,
                        z + SIDE_DZ[k],
                        water,
                        eff + 1,
                        false,
                    );
                }
            }
        }
        out_n as i32
    }
}

/// Fluid tick over a resident world grid. Cells are 12 bytes each (x,y,z i32);
/// states are read and updated directly in the resident grid (no per-cell
/// neighbour packing). Output layout matches fluids26_tick_batch.
#[allow(clippy::too_many_arguments)]
#[no_mangle]
pub extern "C" fn fluids26_tick_grid(
    grid_ptr: i32,
    nx: i32,
    ny: i32,
    nz: i32,
    ox: i32,
    oy: i32,
    oz: i32,
    cells_ptr: i32,
    n: i32,
    out_ptr: i32,
    out_cap: i32,
) -> i32 {
    unsafe {
        let grid = FGrid { p: as_ptr(grid_ptr), nx, ny, nz, ox, oy, oz };
        let cp = as_ptr(cells_ptr);
        let out_p = as_ptr(out_ptr);
        let mut out_n: usize = 0;
        let cap = out_cap as usize;
        for i in 0..n as usize {
            let p = cp + i * 12;
            let x = core::ptr::read_unaligned(p as *const i32);
            let y = core::ptr::read_unaligned((p + 4) as *const i32);
            let z = core::ptr::read_unaligned((p + 8) as *const i32);
            let center = grid.get(x, y, z) as u32;
            let id = center >> 4;
            let m = center & 15;
            let water = id == WATER || id == WATER_S;
            let lava = id == FLOW_LAVA || id == LAVA_S;
            if !water && !lava {
                continue;
            }
            let still = id == WATER_S || id == LAVA_S;
            let max_lvl: u32 = if water { 7 } else { 3 };
            let lvl = if still { 0 } else { m & 7 };
            let eff = if still || (m & 8) != 0 { 0 } else { lvl };
            if out_n + 5 > cap {
                return -1;
            }
            try_set_fluid_grid(out_p, &mut out_n, &grid, i as u32, x, y - 1, z, water, 0, true);
            if eff < max_lvl {
                for k in 0..4usize {
                    try_set_fluid_grid(
                        out_p,
                        &mut out_n,
                        &grid,
                        i as u32,
                        x + SIDE_DX[k],
                        y,
                        z + SIDE_DZ[k],
                        water,
                        eff + 1,
                        false,
                    );
                }
            }
        }
        out_n as i32
    }
}
