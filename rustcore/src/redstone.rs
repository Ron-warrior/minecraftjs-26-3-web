// redstone.rs — 26.3 redstone logic in Rust.
//
// Exact port of the redstone power core of app/js/local/server.js:
// strong sources, opaque-block relays, wire levels, poweredAt, torch feed,
// repeater/comparator feed, observer output, rails shape, doors and the
// piston structure planner (local/pistons.js).
//
// Pure kernels over a 5x5x5 box of block states around one target cell
// (dx,dy,dz in -2..2) plus per-cell auxiliary bytes:
//   aux[cell*4 + 0] = analog level (sensor / weighted plate)
//   aux[cell*4 + 1] = comparator output level, 255 when absent (JS ?? 15)
//   aux[cell*4 + 2] = 1 when an open trapped chest is at the cell
// The JavaScript server still owns block writes, sounds, drops and queues.
//
// Piston planning uses a caller-supplied larger grid (29x29x29 around the
// piston) and a per-block-id flags table uploaded once:
//   bits 0..1 mobility (0 normal, 1 destroy, 2 block)
//   bit 2 tile entity, bit 3 piston, bit 4 slime, bit 5 obsidian,
//   bit 6 negative hardness, bit 7 shulker box (tile / destroy)
#![allow(static_mut_refs)]

const N: i32 = 5;
const CELLS: usize = 125;

static mut OPAQUE: [u8; 4096] = [0; 4096];
static mut PISTON_TBL: [u8; 4096] = [0; 4096];

#[inline(always)]
fn as_ptr(p: i32) -> usize {
    (p as u32) as usize
}
#[inline(always)]
unsafe fn ld_u16(p: usize) -> u16 {
    core::ptr::read_unaligned(p as *const u16)
}
#[inline(always)]
unsafe fn ld_u8(p: usize) -> u8 {
    *(p as *const u8)
}
#[inline(always)]
unsafe fn st_u32(p: usize, v: u32) {
    core::ptr::write_unaligned(p as *mut u32, v)
}
#[inline(always)]
fn meta_state(id: u32, meta: u32) -> u16 {
    ((id << 4) | (meta & 15)) as u16
}

// Block ids (vanilla 1.8 engine ids, matching the B table in server.js).
const LEVER: u32 = 69;
const RS_BLOCK: u32 = 152;
const WIRE: u32 = 55;
const TORCH_RS: u32 = 76;
const REPEATER: u32 = 93;
const REPEATER_ON: u32 = 94;
const COMPARATOR: u32 = 149;
const COMPARATOR_ON: u32 = 150;
const OBSERVER: u32 = 218;
const HOOK: u32 = 131;
const TRAPPED: u32 = 146;
const CMDB: u32 = 137;
const RAIL: u32 = 66;
const RAIL_POWER: u32 = 27;
const RAIL_DETECT: u32 = 28;
const RAIL_ACTIV: u32 = 157;
const PISTON: u32 = 33;
const PISTON_STICKY: u32 = 29;
const PISTON_HEAD: u32 = 34;

const NB6: [(i32, i32, i32); 6] = [
    (1, 0, 0),
    (-1, 0, 0),
    (0, 1, 0),
    (0, -1, 0),
    (0, 0, 1),
    (0, 0, -1),
];
const FACE: [(i32, i32, i32); 6] = [
    (0, -1, 0),
    (0, 1, 0),
    (0, 0, -1),
    (0, 0, 1),
    (-1, 0, 0),
    (1, 0, 0),
];
// wireLevel source loop order: +x, -x, +z, -z, down, up.
const WIRE_NB: [(i32, i32, i32); 6] = [
    (1, 0, 0),
    (-1, 0, 0),
    (0, 0, 1),
    (0, 0, -1),
    (0, -1, 0),
    (0, 1, 0),
];

#[inline(always)]
fn is_plate_id(id: u32) -> bool {
    id == 70 || id == 72 || (298..=302).contains(&id)
}
#[inline(always)]
fn is_button_id(id: u32) -> bool {
    id == 77 || id == 143 || (303..=307).contains(&id)
}
#[inline(always)]
fn is_rail_id(id: u32) -> bool {
    id == RAIL || id == RAIL_POWER || id == RAIL_DETECT || id == RAIL_ACTIV
}

// ---------------- 5x5x5 box access ----------------

#[derive(Copy, Clone)]
struct Box5 {
    s: usize,
    a: usize,
    grid: bool,
    nx: i32,
    ny: i32,
    nz: i32,
    ox: i32,
    oy: i32,
    oz: i32,
    cx: i32,
    cy: i32,
    cz: i32,
}

impl Box5 {
    fn new(states_ptr: i32, aux_ptr: i32) -> Box5 {
        Box5 {
            s: as_ptr(states_ptr), a: as_ptr(aux_ptr), grid: false,
            nx: 0, ny: 0, nz: 0, ox: 0, oy: 0, oz: 0, cx: 0, cy: 0, cz: 0,
        }
    }
    #[allow(clippy::too_many_arguments)]
    fn grid_box(
        states_ptr: i32, aux_ptr: i32, nx: i32, ny: i32, nz: i32,
        ox: i32, oy: i32, oz: i32, tx: i32, ty: i32, tz: i32,
    ) -> Box5 {
        Box5 {
            s: as_ptr(states_ptr), a: as_ptr(aux_ptr), grid: true,
            nx, ny, nz, ox, oy, oz, cx: tx, cy: ty, cz: tz,
        }
    }
    #[inline(always)]
    fn grid_idx(&self, dx: i32, dy: i32, dz: i32) -> Option<usize> {
        let lx = self.cx + dx - self.ox;
        let ly = self.cy + dy - self.oy;
        let lz = self.cz + dz - self.oz;
        if lx < 0 || ly < 0 || lz < 0 || lx >= self.nx || ly >= self.ny || lz >= self.nz {
            return None;
        }
        Some((((ly * self.nz + lz) * self.nx) + lx) as usize)
    }
    #[inline(always)]
    fn idx(dx: i32, dy: i32, dz: i32) -> Option<usize> {
        if dx < -2 || dx > 2 || dy < -2 || dy > 2 || dz < -2 || dz > 2 {
            return None;
        }
        Some(((dy + 2) * N + (dz + 2)) as usize * N as usize + (dx + 2) as usize)
    }
    #[inline(always)]
    unsafe fn state(&self, dx: i32, dy: i32, dz: i32) -> u16 {
        if self.grid {
            return match self.grid_idx(dx, dy, dz) {
                Some(i) => ld_u16(self.s + i * 2),
                None => 0,
            };
        }
        match Box5::idx(dx, dy, dz) {
            Some(i) => ld_u16(self.s + i * 2),
            None => 0,
        }
    }
    #[inline(always)]
    unsafe fn id(&self, dx: i32, dy: i32, dz: i32) -> u32 {
        (self.state(dx, dy, dz) as u32) >> 4
    }
    #[inline(always)]
    unsafe fn aux(&self, dx: i32, dy: i32, dz: i32, off: usize, dflt: u8) -> u8 {
        if self.grid {
            if self.a == 0 {
                return dflt;
            }
            return match self.grid_idx(dx, dy, dz) {
                Some(i) => ld_u8(self.a + i * 4 + off),
                None => dflt,
            };
        }
        match Box5::idx(dx, dy, dz) {
            Some(i) => ld_u8(self.a + i * 4 + off),
            None => dflt,
        }
    }
    #[inline(always)]
    unsafe fn analog(&self, dx: i32, dy: i32, dz: i32) -> i32 {
        self.aux(dx, dy, dz, 0, 0) as i32
    }
    #[inline(always)]
    unsafe fn comp_lvl(&self, dx: i32, dy: i32, dz: i32) -> i32 {
        let v = self.aux(dx, dy, dz, 1, 255);
        if v == 255 { 15 } else { v as i32 }
    }
    #[inline(always)]
    unsafe fn trapped_open(&self, dx: i32, dy: i32, dz: i32) -> bool {
        self.aux(dx, dy, dz, 2, 0) != 0
    }
    #[inline(always)]
    unsafe fn opaque(&self, dx: i32, dy: i32, dz: i32) -> bool {
        let id = self.id(dx, dy, dz);
        if id == 0 || id >= 4096 {
            return false;
        }
        (OPAQUE[id as usize] & 1) != 0
    }
}

// ---------------- pure power helpers ----------------

#[inline(always)]
fn diode_out(m: u32) -> (i32, i32) {
    match m & 3 {
        0 => (0, 1),
        1 => (-1, 0),
        2 => (0, -1),
        _ => (1, 0),
    }
}

/// torchAttach: meta 5 = below, 1..4 = side walls; default below.
#[inline(always)]
fn torch_attach_rel(dx: i32, dy: i32, dz: i32, m: u32) -> (i32, i32, i32) {
    match m & 7 {
        5 => (dx, dy - 1, dz),
        1 => (dx - 1, dy, dz),
        2 => (dx + 1, dy, dz),
        3 => (dx, dy, dz - 1),
        4 => (dx, dy, dz + 1),
        _ => (dx, dy - 1, dz),
    }
}

/// attachOf for levers/buttons: meta 5 down, 0 up, 1..4 sides; default down.
#[inline(always)]
fn attach_of_rel(dx: i32, dy: i32, dz: i32, m: u32) -> (i32, i32, i32) {
    match m & 7 {
        5 => (dx, dy - 1, dz),
        0 => (dx, dy + 1, dz),
        1 => (dx - 1, dy, dz),
        2 => (dx + 1, dy, dz),
        3 => (dx, dy, dz - 1),
        4 => (dx, dy, dz + 1),
        _ => (dx, dy - 1, dz),
    }
}

/// hookMount: hookDir(h & 3) = S(0,1), W(-1,0), N(0,-1), E(1,0); mount behind.
#[inline(always)]
fn hook_mount_rel(dx: i32, dy: i32, dz: i32, m: u32) -> (i32, i32, i32) {
    let (ox, oz) = match m & 3 {
        0 => (0, 1),
        1 => (-1, 0),
        2 => (0, -1),
        _ => (1, 0),
    };
    (dx - ox, dy, dz - oz)
}

unsafe fn strong_src(b: &Box5, dx: i32, dy: i32, dz: i32) -> i32 {
    let s = b.state(dx, dy, dz) as u32;
    let id = s >> 4;
    let m = s & 15;
    if id == LEVER && (m & 8) != 0 {
        return 15;
    }
    if id == RS_BLOCK {
        return 15;
    }
    if is_button_id(id) && (m & 8) != 0 {
        return 15;
    }
    if is_plate_id(id) && (m & 1) != 0 {
        return 15;
    }
    if id == TRAPPED && b.trapped_open(dx, dy, dz) {
        return 15;
    }
    if id == HOOK && (m & 4) != 0 {
        return 15;
    }
    0
}

#[inline(always)]
unsafe fn wire_pow(b: &Box5, dx: i32, dy: i32, dz: i32) -> i32 {
    let s = b.state(dx, dy, dz) as u32;
    if (s >> 4) == WIRE { (s & 15) as i32 } else { 0 }
}

#[inline(always)]
unsafe fn torch_lit(b: &Box5, dx: i32, dy: i32, dz: i32) -> bool {
    b.id(dx, dy, dz) == TORCH_RS
}

unsafe fn source_aimed_at(b: &Box5, tx: i32, ty: i32, tz: i32) -> bool {
    for (dx, dy, dz) in NB6.iter() {
        let sx = tx + dx;
        let sy = ty + dy;
        let sz = tz + dz;
        let s = b.state(sx, sy, sz) as u32;
        let id = s >> 4;
        let m = s & 15;
        if (id == LEVER || is_button_id(id)) && (m & 8) != 0 {
            let (ax, ay, az) = attach_of_rel(sx, sy, sz, m & 7);
            if ax == tx && ay == ty && az == tz {
                return true;
            }
        }
        if id == HOOK && (m & 4) != 0 {
            let (ax, ay, az) = hook_mount_rel(sx, sy, sz, m);
            if ax == tx && ay == ty && az == tz {
                return true;
            }
        }
    }
    false
}

#[inline(always)]
unsafe fn observer_out_power(b: &Box5, tx: i32, ty: i32, tz: i32) -> i32 {
    for (dx, dy, dz) in FACE.iter() {
        let nx = tx + dx;
        let ny = ty + dy;
        let nz = tz + dz;
        let s = b.state(nx, ny, nz) as u32;
        if (s >> 4) != OBSERVER || (s & 8) == 0 {
            continue;
        }
        let mi = (s & 7) as usize;
        let (ox, oy, oz) = if mi < 6 { FACE[mi] } else { (0, 0, 0) };
        if nx - ox == tx && ny - oy == ty && nz - oz == tz {
            return 15;
        }
    }
    0
}

unsafe fn diode_output_into(b: &Box5, tx: i32, ty: i32, tz: i32) -> bool {
    for (dx, dz) in [(1, 0), (-1, 0), (0, 1), (0, -1)].iter() {
        let nx = tx + dx;
        let nz = tz + dz;
        let s = b.state(nx, ty, nz) as u32;
        let id = s >> 4;
        if id != REPEATER_ON && id != COMPARATOR_ON {
            continue;
        }
        let (qx, qz) = diode_out(s & 15);
        if nx + qx == tx && nz + qz == tz {
            return true;
        }
    }
    false
}

#[inline(always)]
unsafe fn repeater_out_power(b: &Box5, dx: i32, dy: i32, dz: i32) -> i32 {
    let s = b.state(dx, dy, dz) as u32;
    let id = s >> 4;
    if id == REPEATER_ON {
        return 15;
    }
    if id == COMPARATOR_ON {
        return b.comp_lvl(dx, dy, dz);
    }
    0
}

#[inline(always)]
unsafe fn diode_aims_at(b: &Box5, sx: i32, sy: i32, sz: i32, tx: i32, ty: i32, tz: i32) -> bool {
    let s = b.state(sx, sy, sz) as u32;
    let (qx, qz) = diode_out(s & 15);
    sx + qx == tx && sy == ty && sz + qz == tz
}

#[inline(always)]
unsafe fn observer_aims_at(b: &Box5, sx: i32, sy: i32, sz: i32, tx: i32, ty: i32, tz: i32) -> bool {
    let s = b.state(sx, sy, sz) as u32;
    if (s >> 4) != OBSERVER || (s & 8) == 0 {
        return false;
    }
    let mi = (s & 7) as usize;
    let (ox, oy, oz) = if mi < 6 { FACE[mi] } else { (0, 0, 0) };
    sx - ox == tx && sy - oy == ty && sz - oz == tz
}

unsafe fn strong_block(b: &Box5, dx: i32, dy: i32, dz: i32) -> bool {
    if !b.opaque(dx, dy, dz) {
        return false;
    }
    for (ox, oy, oz) in NB6.iter() {
        if b.id(dx + ox, dy + oy, dz + oz) == RS_BLOCK {
            return true;
        }
    }
    if source_aimed_at(b, dx, dy, dz) {
        return true;
    }
    if diode_output_into(b, dx, dy, dz) {
        return true;
    }
    if observer_out_power(b, dx, dy, dz) > 0 {
        return true;
    }
    let s = b.state(dx, dy + 1, dz) as u32;
    let id = s >> 4;
    if is_plate_id(id) && (s & 1) != 0 {
        return true;
    }
    false
}

unsafe fn weak_block(b: &Box5, dx: i32, dy: i32, dz: i32) -> bool {
    if !b.opaque(dx, dy, dz) {
        return false;
    }
    if strong_block(b, dx, dy, dz) {
        return true;
    }
    wire_pow(b, dx, dy + 1, dz) > 0
}

unsafe fn weak_pow(b: &Box5, dx: i32, dy: i32, dz: i32) -> i32 {
    let mut p = strong_src(b, dx, dy, dz);
    if p >= 15 {
        return 15;
    }
    p = p.max(wire_pow(b, dx, dy, dz));
    p = p.max(b.analog(dx, dy, dz));
    if torch_lit(b, dx, dy, dz) {
        p = p.max(15);
    }
    p = p.max(repeater_out_power(b, dx, dy, dz));
    p = p.max(observer_out_power(b, dx, dy, dz));
    if strong_block(b, dx, dy, dz) || weak_block(b, dx, dy, dz) {
        p = p.max(15);
    }
    p
}

unsafe fn powered_at(b: &Box5, dx: i32, dy: i32, dz: i32) -> bool {
    for (ox, oy, oz) in NB6.iter() {
        if weak_pow(b, dx + ox, dy + oy, dz + oz) > 0 {
            return true;
        }
    }
    false
}

unsafe fn wire_level_at(b: &Box5, dx: i32, dy: i32, dz: i32) -> i32 {
    let mut best = 0;
    for (ox, oy, oz) in WIRE_NB.iter() {
        let nx = dx + ox;
        let ny = dy + oy;
        let nz = dz + oz;
        let s = strong_src(b, nx, ny, nz);
        if s > best {
            best = s;
        }
        if torch_lit(b, nx, ny, nz) && best < 15 {
            best = 15;
        }
        if strong_block(b, nx, ny, nz) {
            best = 15;
        }
        let al = b.analog(nx, ny, nz);
        if al > best {
            best = al;
        }
        if repeater_out_power(b, nx, ny, nz) != 0
            && diode_aims_at(b, nx, ny, nz, dx, dy, dz)
        {
            best = best.max(repeater_out_power(b, nx, ny, nz));
        }
        if observer_aims_at(b, nx, ny, nz, dx, dy, dz) {
            best = best.max(15);
        }
    }
    for (ox, oz) in [(1, 0), (-1, 0), (0, 1), (0, -1)].iter() {
        let p = wire_pow(b, dx + ox, dy, dz + oz) - 1;
        if p > best {
            best = p;
        }
        let pd = wire_pow(b, dx + ox, dy - 1, dz + oz) - 1;
        if pd > best {
            best = pd;
        }
        let pu = wire_pow(b, dx + ox, dy + 1, dz + oz) - 1;
        if pu > best {
            best = pu;
        }
    }
    let dn = wire_pow(b, dx, dy - 1, dz) - 1;
    if dn > best {
        best = dn;
    }
    let up = wire_pow(b, dx, dy + 1, dz) - 1;
    if up > best {
        best = up;
    }
    best.clamp(0, 15)
}

unsafe fn torch_fed(b: &Box5, dx: i32, dy: i32, dz: i32) -> bool {
    let s = b.state(dx, dy, dz) as u32;
    let m = s & 15;
    let (ax, ay, az) = torch_attach_rel(dx, dy, dz, m);
    strong_src(b, ax, ay, az) > 0
        || wire_pow(b, ax, ay, az) > 0
        || strong_block(b, ax, ay, az)
        || weak_block(b, ax, ay, az)
}

// ---------------- exported redstone kernels ----------------

#[no_mangle]
pub extern "C" fn redstone26_version() -> i32 {
    1
}

/// Upload the 4096-byte opaque table and 4096-byte piston-flag table.
#[no_mangle]
pub extern "C" fn redstone26_setup(opaque_ptr: i32, piston_ptr: i32) -> i32 {
    unsafe {
        let op = as_ptr(opaque_ptr);
        let pp = as_ptr(piston_ptr);
        core::ptr::copy_nonoverlapping(op as *const u8, OPAQUE.as_mut_ptr(), 4096);
        core::ptr::copy_nonoverlapping(pp as *const u8, PISTON_TBL.as_mut_ptr(), 4096);
        1
    }
}

#[no_mangle]
pub extern "C" fn redstone26_strong_block(states_ptr: i32, aux_ptr: i32) -> i32 {
    unsafe {
        let b = Box5::new(states_ptr, aux_ptr);
        if strong_block(&b, 0, 0, 0) { 1 } else { 0 }
    }
}

#[no_mangle]
pub extern "C" fn redstone26_weak_block(states_ptr: i32, aux_ptr: i32) -> i32 {
    unsafe {
        let b = Box5::new(states_ptr, aux_ptr);
        if weak_block(&b, 0, 0, 0) { 1 } else { 0 }
    }
}

#[no_mangle]
pub extern "C" fn redstone26_weak_pow(states_ptr: i32, aux_ptr: i32) -> i32 {
    unsafe {
        let b = Box5::new(states_ptr, aux_ptr);
        weak_pow(&b, 0, 0, 0)
    }
}

#[no_mangle]
pub extern "C" fn redstone26_powered(states_ptr: i32, aux_ptr: i32) -> i32 {
    unsafe {
        let b = Box5::new(states_ptr, aux_ptr);
        if powered_at(&b, 0, 0, 0) { 1 } else { 0 }
    }
}

#[no_mangle]
pub extern "C" fn redstone26_wire_level(states_ptr: i32, aux_ptr: i32) -> i32 {
    unsafe {
        let b = Box5::new(states_ptr, aux_ptr);
        wire_level_at(&b, 0, 0, 0)
    }
}

/// 1 when the redstone torch at the box centre wants to be lit (!fed).
#[no_mangle]
pub extern "C" fn redstone26_torch_want(states_ptr: i32, aux_ptr: i32) -> i32 {
    unsafe {
        let b = Box5::new(states_ptr, aux_ptr);
        if torch_fed(&b, 0, 0, 0) { 0 } else { 1 }
    }
}

#[no_mangle]
pub extern "C" fn redstone26_repeater_fed(states_ptr: i32, aux_ptr: i32, m: i32) -> i32 {
    unsafe {
        let b = Box5::new(states_ptr, aux_ptr);
        let (qx, qz) = diode_out((m as u32) & 15);
        if weak_pow(&b, -qx, 0, -qz) > 0 { 1 } else { 0 }
    }
}

/// Comparator feed level 0..15. `measure` is the JS measureContainer value
/// at the back cell (-1 when not a container), `cmdb_ok` its SuccessCount.
#[no_mangle]
pub extern "C" fn redstone26_comparator_fed(
    states_ptr: i32,
    aux_ptr: i32,
    m: i32,
    measure: i32,
    cmdb_ok: i32,
) -> i32 {
    unsafe {
        let b = Box5::new(states_ptr, aux_ptr);
        let (qx, qz) = diode_out((m as u32) & 15);
        let bx = -qx;
        let bz = -qz;
        let back;
        if measure < 0 {
            if b.id(bx, 0, bz) == CMDB {
                back = cmdb_ok.clamp(0, 15);
            } else {
                back = weak_pow(&b, bx, 0, bz);
            }
        } else {
            back = measure.max(weak_pow(&b, bx, 0, bz));
        }
        let sx1 = weak_pow(&b, qz, 0, -qx);
        let sx2 = weak_pow(&b, -qz, 0, qx);
        let side = sx1.max(sx2);
        let mm = (m as u32) & 15;
        if (mm & 4) != 0 {
            (back - side).max(0)
        } else if back >= side {
            back
        } else {
            0
        }
    }
}

#[no_mangle]
pub extern "C" fn redstone26_observer_power(states_ptr: i32, aux_ptr: i32) -> i32 {
    unsafe {
        let b = Box5::new(states_ptr, aux_ptr);
        observer_out_power(&b, 0, 0, 0)
    }
}

#[no_mangle]
pub extern "C" fn redstone26_rail_shape(states_ptr: i32, curved: i32) -> i32 {
    unsafe {
        let b = Box5::new(states_ptr, 0);
        // N S W E order of up[] (dx,dz) and asc[] metas
        let up = [(0, -1), (0, 1), (-1, 0), (1, 0)];
        let asc = [4, 5, 3, 2];
        for i in 0..4 {
            if is_rail_id(b.id(up[i].0, 1, up[i].1)) {
                return asc[i];
            }
        }
        let ns = (if is_rail_id(b.id(0, 0, -1)) { 1 } else { 0 })
            + (if is_rail_id(b.id(0, 0, 1)) { 1 } else { 0 });
        let ew = (if is_rail_id(b.id(-1, 0, 0)) { 1 } else { 0 })
            + (if is_rail_id(b.id(1, 0, 0)) { 1 } else { 0 });
        if ns != 0 && ew == 0 {
            return 0;
        }
        if ew != 0 && ns == 0 {
            return 1;
        }
        if ns != 0 && ew != 0 {
            if curved == 0 {
                return 0;
            }
            let s = is_rail_id(b.id(0, 0, 1));
            let e = is_rail_id(b.id(1, 0, 0));
            let n = is_rail_id(b.id(0, 0, -1));
            if s && e {
                return 6;
            }
            if s {
                return 7;
            }
            if !n {
                return 7;
            }
            return if e { 9 } else { 8 };
        }
        let dns = (if is_rail_id(b.id(0, -1, -1)) { 1 } else { 0 })
            + (if is_rail_id(b.id(0, -1, 1)) { 1 } else { 0 });
        let dew = (if is_rail_id(b.id(-1, -1, 0)) { 1 } else { 0 })
            + (if is_rail_id(b.id(1, -1, 0)) { 1 } else { 0 });
        if (dns != 0 && dew == 0) || (dns == 0 && dew != 0) {
            return if dns != 0 { 0 } else { 1 };
        }
        0
    }
}

/// Door neighbour decision with the box centred at the LOWER half.
/// Writes out[0]=code, [1]=new lower state, [2]=new upper state, [3]=want.
/// code 0 no change, 2 upper missing, 3 floor missing, 4 toggle.
#[no_mangle]
pub extern "C" fn redstone26_door(
    states_ptr: i32,
    aux_ptr: i32,
    id: i32,
    out_ptr: i32,
) -> i32 {
    unsafe {
        let b = Box5::new(states_ptr, aux_ptr);
        let out = as_ptr(out_ptr);
        let ls = b.state(0, 0, 0) as u32;
        let m = ls & 15;
        let us = b.state(0, 1, 0) as u32;
        let uid = id as u32;
        let upper_is = (us >> 4) == uid && (us & 8) != 0;
        st_u32(out, 0);
        st_u32(out + 4, ls);
        st_u32(out + 8, us);
        st_u32(out + 12, 0);
        if !upper_is {
            st_u32(out, 2);
            return 2;
        }
        if !b.opaque(0, -1, 0) {
            st_u32(out, 3);
            return 3;
        }
        let want = if powered_at(&b, 0, 0, 0) { 1u32 } else { 0u32 };
        let um = us & 15;
        let remembered = if (um & 2) != 0 { 1u32 } else { 0u32 };
        st_u32(out + 4, meta_state(uid, (m & 3) | if want != 0 { 4 } else { 0 }) as u32);
        st_u32(
            out + 8,
            meta_state(uid, 8 | (um & 1) | if want != 0 { 2 } else { 0 }) as u32,
        );
        st_u32(out + 12, want);
        if want != remembered {
            st_u32(out, 4);
            4
        } else {
            0
        }
    }
}

// ---------------- piston planning ----------------

const FACING: [(i32, i32, i32); 6] = [
    (0, -1, 0),
    (0, 1, 0),
    (0, 0, -1),
    (0, 0, 1),
    (-1, 0, 0),
    (1, 0, 0),
];
const OPPOSITE: [i32; 6] = [1, 0, 3, 2, 5, 4];
const AXIS: [i32; 6] = [1, 1, 2, 2, 0, 0];

#[inline(always)]
fn off(p: (i32, i32, i32), f: i32, n: i32) -> (i32, i32, i32) {
    let d = FACING[f as usize];
    (p.0 + d.0 * n, p.1 + d.1 * n, p.2 + d.2 * n)
}

#[inline(always)]
fn flags_of_state(st: u32) -> u8 {
    let id = st >> 4;
    if id >= 4096 { 0 } else { unsafe { PISTON_TBL[id as usize] } }
}
#[inline(always)]
fn mobility(st: u32) -> u8 {
    flags_of_state(st) & 3
}
#[inline(always)]
fn is_piston_state(st: u32) -> bool {
    (flags_of_state(st) & 8) != 0
}
#[inline(always)]
fn is_obsidian_state(st: u32) -> bool {
    (flags_of_state(st) & 32) != 0
}
#[inline(always)]
fn is_tile_state(st: u32) -> bool {
    let f = flags_of_state(st);
    (f & 4) != 0 || (f & 128) != 0
}
#[inline(always)]
fn is_slime_state(st: u32) -> bool {
    (flags_of_state(st) & 16) != 0
}

struct Planner {
    grid: usize,
    nx: i32,
    ny: i32,
    nz: i32,
    ox: i32,
    oy: i32,
    oz: i32,
    piston: (i32, i32, i32),
    facing: i32,
    move_dir: i32,
    block_to_move: (i32, i32, i32),
    to_move: Vec<(i32, i32, i32)>,
    to_destroy: Vec<(i32, i32, i32)>,
}

impl Planner {
    unsafe fn st(&self, p: (i32, i32, i32)) -> u32 {
        let lx = p.0 - self.ox;
        let ly = p.1 - self.oy;
        let lz = p.2 - self.oz;
        if lx < 0 || ly < 0 || lz < 0 || lx >= self.nx || ly >= self.ny || lz >= self.nz {
            return 0;
        }
        let idx = (((ly * self.nz + lz) * self.nx) + lx) as usize;
        ld_u16(self.grid + idx * 2) as u32
    }
    fn has(&self, p: (i32, i32, i32)) -> bool {
        self.to_move.iter().any(|q| *q == p)
    }
    fn index_of(&self, p: (i32, i32, i32)) -> Option<usize> {
        self.to_move.iter().position(|q| *q == p)
    }
    fn is_piston_pos(&self, p: (i32, i32, i32)) -> bool {
        p == self.piston
    }

    unsafe fn can_push(&self, st: u32, p: (i32, i32, i32), facing_arg: i32, destroy_blocks: bool) -> bool {
        if is_obsidian_state(st) {
            return false;
        }
        if p.0.abs() >= 29999984 || p.2.abs() >= 29999984 {
            return false;
        }
        if p.1 < 0 || (facing_arg == 0 && p.1 == 0) {
            return false;
        }
        if p.1 > 255 || (facing_arg == 1 && p.1 == 255) {
            return false;
        }
        if !is_piston_state(st) {
            if (flags_of_state(st) & 64) != 0 {
                return false;
            }
            match mobility(st) {
                2 => return false,
                1 => return destroy_blocks,
                _ => {}
            }
        } else if (st & 8) != 0 {
            return false;
        }
        if is_tile_state(st) {
            return false;
        }
        true
    }

    unsafe fn can_move(&mut self) -> bool {
        self.to_move.clear();
        self.to_destroy.clear();
        let st = self.st(self.block_to_move);
        if !self.can_push(st, self.block_to_move, self.move_dir, false) {
            if mobility(st) == 1 {
                self.to_destroy.push(self.block_to_move);
                return true;
            }
            return false;
        }
        if !self.add_block_line(self.block_to_move, self.move_dir) {
            return false;
        }
        let mut i = 0usize;
        while i < self.to_move.len() {
            let p = self.to_move[i];
            if is_slime_state(self.st(p)) && !self.add_branching(p) {
                return false;
            }
            i += 1;
        }
        true
    }

    unsafe fn add_block_line(&mut self, origin: (i32, i32, i32), dir: i32) -> bool {
        let mut st = self.st(origin);
        if (st >> 4) == 0 {
            return true;
        }
        if !self.can_push(st, origin, self.move_dir, false) {
            return true;
        }
        if self.is_piston_pos(origin) || self.has(origin) {
            return true;
        }
        let mut i = 1i32;
        if i as usize + self.to_move.len() > 12 {
            return false;
        }
        let back = OPPOSITE[self.move_dir as usize];
        while is_slime_state(st) {
            let p = off(origin, back, i);
            st = self.st(p);
            if (st >> 4) == 0
                || !self.can_push(st, p, self.move_dir, false)
                || self.is_piston_pos(p)
            {
                break;
            }
            i += 1;
            if i as usize + self.to_move.len() > 12 {
                return false;
            }
        }
        let mut i1 = 0usize;
        let mut j = i - 1;
        while j >= 0 {
            self.to_move.push(off(origin, back, j));
            i1 += 1;
            j -= 1;
        }
        let mut j1 = 1i32;
        loop {
            let p1 = off(origin, self.move_dir, j1);
            if let Some(k) = self.index_of(p1) {
                let m = self.to_move.clone();
                let len = m.len();
                let end_mid = len - i1;
                let mut nm: Vec<(i32, i32, i32)> = Vec::with_capacity(len);
                nm.extend_from_slice(&m[..k]);
                if end_mid <= len && end_mid >= k {
                    nm.extend_from_slice(&m[end_mid..]);
                    nm.extend_from_slice(&m[k..end_mid]);
                }
                self.to_move = nm;
                let lim = (k + i1).min(self.to_move.len().saturating_sub(1));
                for l in 0..=lim {
                    let p2 = self.to_move[l];
                    if is_slime_state(self.st(p2)) && !self.add_branching(p2) {
                        return false;
                    }
                }
                return true;
            }
            st = self.st(p1);
            if (st >> 4) == 0 {
                return true;
            }
            if !self.can_push(st, p1, self.move_dir, true) || self.is_piston_pos(p1) {
                return false;
            }
            if mobility(st) == 1 {
                self.to_destroy.push(p1);
                return true;
            }
            if self.to_move.len() >= 12 {
                return false;
            }
            if is_slime_state(st) && !self.add_branching(p1) {
                return false;
            }
            self.to_move.push(p1);
            i1 += 1;
            j1 += 1;
        }
    }

    unsafe fn add_branching(&mut self, p: (i32, i32, i32)) -> bool {
        for f in 0..6i32 {
            if AXIS[f as usize] != AXIS[self.move_dir as usize] {
                let q = off(p, f, 1);
                if !self.add_block_line(q, f) {
                    return false;
                }
            }
        }
        true
    }
}

/// Plan a piston move. Returns 1 on success and writes:
///   out[0]=n_move, out[1]=n_destroy,
///   out[2..2+3*n_move] move coords, out[38..38+3*n_destroy] destroy coords.
#[allow(clippy::too_many_arguments)]
#[no_mangle]
pub extern "C" fn redstone26_piston_plan(
    grid_ptr: i32,
    nx: i32,
    ny: i32,
    nz: i32,
    ox: i32,
    oy: i32,
    oz: i32,
    px: i32,
    py: i32,
    pz: i32,
    facing: i32,
    extending: i32,
    out_ptr: i32,
) -> i32 {
    unsafe {
        if nx <= 0 || ny <= 0 || nz <= 0 || facing < 0 || facing > 5 {
            return 0;
        }
        let pos = (px, py, pz);
        let move_dir = if extending != 0 { facing } else { OPPOSITE[facing as usize] };
        let block_to_move = off(pos, facing, if extending != 0 { 1 } else { 2 });
        let mut pl = Planner {
            grid: as_ptr(grid_ptr),
            nx,
            ny,
            nz,
            ox,
            oy,
            oz,
            piston: pos,
            facing,
            move_dir,
            block_to_move,
            to_move: Vec::new(),
            to_destroy: Vec::new(),
        };
        if !pl.can_move() {
            return 0;
        }
        let out = as_ptr(out_ptr);
        st_u32(out, pl.to_move.len() as u32);
        st_u32(out + 4, pl.to_destroy.len() as u32);
        for (i, p) in pl.to_move.iter().enumerate() {
            let q = out + 8 + i * 12;
            st_u32(q, p.0 as u32);
            st_u32(q + 4, p.1 as u32);
            st_u32(q + 8, p.2 as u32);
        }
        for (i, p) in pl.to_destroy.iter().enumerate().take(64) {
            let q = out + 152 + i * 12;
            st_u32(q, p.0 as u32);
            st_u32(q + 4, p.1 as u32);
            st_u32(q + 8, p.2 as u32);
        }
        1
    }
}

/// Sticky piston retract pullable check (pistonPullable in server.js).
#[no_mangle]
pub extern "C" fn redstone26_piston_pullable(st: u32, x: i32, y: i32, z: i32, facing: i32) -> i32 {
    if facing < 0 || facing > 5 {
        return 0;
    }
    let p = (x, y, z);
    let facing_arg = OPPOSITE[facing as usize];
    let pl = Planner {
        grid: 0,
        nx: 0,
        ny: 0,
        nz: 0,
        ox: 0,
        oy: 0,
        oz: 0,
        piston: (0, 0, 0),
        facing,
        move_dir: facing_arg,
        block_to_move: p,
        to_move: Vec::new(),
        to_destroy: Vec::new(),
    };
    unsafe {
        if !pl.can_push(st, p, facing_arg, false) {
            return 0;
        }
    }
    if mobility(st) == 0 || is_piston_state(st) { 1 } else { 0 }
}

// Silence unused warnings for ids used only in future expansions.

// ------------- dense-grid query exports -------------
// The grid holds a world box of states (u16) and optional aux (4 bytes per
// cell). Each query runs the same kernel over a 5x5x5 window cut from it.

#[allow(clippy::too_many_arguments)]
#[no_mangle]
pub extern "C" fn redstone26_strong_block_grid(s: i32, a: i32, nx: i32, ny: i32, nz: i32, ox: i32, oy: i32, oz: i32, tx: i32, ty: i32, tz: i32) -> i32 {
    unsafe {
        let b = Box5::grid_box(s, a, nx, ny, nz, ox, oy, oz, tx, ty, tz);
        if strong_block(&b, 0, 0, 0) { 1 } else { 0 }
    }
}

#[allow(clippy::too_many_arguments)]
#[no_mangle]
pub extern "C" fn redstone26_weak_block_grid(s: i32, a: i32, nx: i32, ny: i32, nz: i32, ox: i32, oy: i32, oz: i32, tx: i32, ty: i32, tz: i32) -> i32 {
    unsafe {
        let b = Box5::grid_box(s, a, nx, ny, nz, ox, oy, oz, tx, ty, tz);
        if weak_block(&b, 0, 0, 0) { 1 } else { 0 }
    }
}

#[allow(clippy::too_many_arguments)]
#[no_mangle]
pub extern "C" fn redstone26_weak_pow_grid(s: i32, a: i32, nx: i32, ny: i32, nz: i32, ox: i32, oy: i32, oz: i32, tx: i32, ty: i32, tz: i32) -> i32 {
    unsafe {
        let b = Box5::grid_box(s, a, nx, ny, nz, ox, oy, oz, tx, ty, tz);
        weak_pow(&b, 0, 0, 0)
    }
}

#[allow(clippy::too_many_arguments)]
#[no_mangle]
pub extern "C" fn redstone26_powered_grid(s: i32, a: i32, nx: i32, ny: i32, nz: i32, ox: i32, oy: i32, oz: i32, tx: i32, ty: i32, tz: i32) -> i32 {
    unsafe {
        let b = Box5::grid_box(s, a, nx, ny, nz, ox, oy, oz, tx, ty, tz);
        if powered_at(&b, 0, 0, 0) { 1 } else { 0 }
    }
}

#[allow(clippy::too_many_arguments)]
#[no_mangle]
pub extern "C" fn redstone26_wire_level_grid(s: i32, a: i32, nx: i32, ny: i32, nz: i32, ox: i32, oy: i32, oz: i32, tx: i32, ty: i32, tz: i32) -> i32 {
    unsafe {
        let b = Box5::grid_box(s, a, nx, ny, nz, ox, oy, oz, tx, ty, tz);
        wire_level_at(&b, 0, 0, 0)
    }
}

#[allow(clippy::too_many_arguments)]
#[no_mangle]
pub extern "C" fn redstone26_torch_want_grid(s: i32, a: i32, nx: i32, ny: i32, nz: i32, ox: i32, oy: i32, oz: i32, tx: i32, ty: i32, tz: i32) -> i32 {
    unsafe {
        let b = Box5::grid_box(s, a, nx, ny, nz, ox, oy, oz, tx, ty, tz);
        if torch_fed(&b, 0, 0, 0) { 0 } else { 1 }
    }
}

#[allow(clippy::too_many_arguments)]
#[no_mangle]
pub extern "C" fn redstone26_repeater_fed_grid(s: i32, a: i32, nx: i32, ny: i32, nz: i32, ox: i32, oy: i32, oz: i32, tx: i32, ty: i32, tz: i32, m: i32) -> i32 {
    unsafe {
        let b = Box5::grid_box(s, a, nx, ny, nz, ox, oy, oz, tx, ty, tz);
        let (qx, qz) = diode_out((m as u32) & 15); if weak_pow(&b, -qx, 0, -qz) > 0 { 1 } else { 0 }
    }
}

#[allow(clippy::too_many_arguments)]
#[no_mangle]
pub extern "C" fn redstone26_observer_power_grid(s: i32, a: i32, nx: i32, ny: i32, nz: i32, ox: i32, oy: i32, oz: i32, tx: i32, ty: i32, tz: i32) -> i32 {
    unsafe {
        let b = Box5::grid_box(s, a, nx, ny, nz, ox, oy, oz, tx, ty, tz);
        observer_out_power(&b, 0, 0, 0)
    }
}

#[allow(clippy::too_many_arguments)]
#[no_mangle]
pub extern "C" fn redstone26_rail_shape_grid(s: i32, a: i32, nx: i32, ny: i32, nz: i32, ox: i32, oy: i32, oz: i32, tx: i32, ty: i32, tz: i32, curved: i32) -> i32 {
    unsafe {
        let b = Box5::grid_box(s, a, nx, ny, nz, ox, oy, oz, tx, ty, tz);
        let up = [(0, -1), (0, 1), (-1, 0), (1, 0)];
        let asc = [4, 5, 3, 2];
        for i in 0..4 {
            if is_rail_id(b.id(up[i].0, 1, up[i].1)) { return asc[i]; }
        }
        let ns = (if is_rail_id(b.id(0, 0, -1)) { 1 } else { 0 })
            + (if is_rail_id(b.id(0, 0, 1)) { 1 } else { 0 });
        let ew = (if is_rail_id(b.id(-1, 0, 0)) { 1 } else { 0 })
            + (if is_rail_id(b.id(1, 0, 0)) { 1 } else { 0 });
        if ns != 0 && ew == 0 { return 0; }
        if ew != 0 && ns == 0 { return 1; }
        if ns != 0 && ew != 0 {
            if curved == 0 { return 0; }
            let nw = is_rail_id(b.id(-1, 0, -1));
            let ne = is_rail_id(b.id(1, 0, -1));
            let sw = is_rail_id(b.id(-1, 0, 1));
            let se = is_rail_id(b.id(1, 0, 1));
            if nw && !ne && !sw && !se { return 2; }
            if ne && !nw && !sw && !se { return 3; }
            if se && !nw && !sw && !ne { return 4; }
            if sw && !nw && !ne && !se { return 5; }
            return 0;
        }
        let dns = (if is_rail_id(b.id(0, -1, -1)) { 1 } else { 0 })
            + (if is_rail_id(b.id(0, -1, 1)) { 1 } else { 0 });
        let dew = (if is_rail_id(b.id(-1, -1, 0)) { 1 } else { 0 })
            + (if is_rail_id(b.id(1, -1, 0)) { 1 } else { 0 });
        if (dns != 0 && dew == 0) || (dns == 0 && dew != 0) {
            return if dns != 0 { 0 } else { 1 };
        }
        0
    }
}

#[allow(clippy::too_many_arguments)]
#[no_mangle]
pub extern "C" fn redstone26_comparator_fed_grid(s: i32, a: i32, nx: i32, ny: i32, nz: i32, ox: i32, oy: i32, oz: i32, tx: i32, ty: i32, tz: i32, m: i32, measure: i32, cmdb_ok: i32) -> i32 {
    unsafe {
        let b = Box5::grid_box(s, a, nx, ny, nz, ox, oy, oz, tx, ty, tz);
        let (qx, qz) = diode_out((m as u32) & 15);
        let bx = -qx;
        let bz = -qz;
        let back;
        if measure < 0 {
            if b.id(bx, 0, bz) == CMDB { back = cmdb_ok.clamp(0, 15); }
            else { back = weak_pow(&b, bx, 0, bz); }
        } else {
            back = measure.max(weak_pow(&b, bx, 0, bz));
        }
        let side = weak_pow(&b, qz, 0, -qx).max(weak_pow(&b, -qz, 0, qx));
        let mm = (m as u32) & 15;
        if (mm & 4) != 0 { (back - side).max(0) }
        else if back >= side { back } else { 0 }
    }
}

#[allow(clippy::too_many_arguments)]
#[no_mangle]
pub extern "C" fn redstone26_door_grid(
    s: i32, a: i32, nx: i32, ny: i32, nz: i32, ox: i32, oy: i32, oz: i32,
    tx: i32, ty: i32, tz: i32, id: i32, out_ptr: i32,
) -> i32 {
    unsafe {
        let b = Box5::grid_box(s, a, nx, ny, nz, ox, oy, oz, tx, ty, tz);
        let out = as_ptr(out_ptr);
        let ls = b.state(0, 0, 0) as u32;
        let m = ls & 15;
        let us = b.state(0, 1, 0) as u32;
        let uid = id as u32;
        let upper_is = (us >> 4) == uid && (us & 8) != 0;
        st_u32(out, 0);
        st_u32(out + 4, ls);
        st_u32(out + 8, us);
        st_u32(out + 12, 0);
        if !upper_is { st_u32(out, 2); return 2; }
        if !b.opaque(0, -1, 0) { st_u32(out, 3); return 3; }
        let want = if powered_at(&b, 0, 0, 0) { 1u32 } else { 0u32 };
        let um = us & 15;
        let remembered = if (um & 2) != 0 { 1u32 } else { 0u32 };
        st_u32(out + 4, meta_state(uid, (m & 3) | if want != 0 { 4 } else { 0 }) as u32);
        st_u32(out + 8, meta_state(uid, 8 | (um & 1) | if want != 0 { 2 } else { 0 }) as u32);
        st_u32(out + 12, want);
        if want != remembered { st_u32(out, 4); 4 } else { 0 }
    }
}
