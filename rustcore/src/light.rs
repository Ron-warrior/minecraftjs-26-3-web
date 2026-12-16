// light.rs — 26.3-height sky/block light flood fill.
//
// Port of the JS light pass in app/js/world/anvil.js `computeLights`
// (the current JS implementation): 24 sections, world y -64..319. Sky light
// is computed top-down per column and then spread by a breadth-first flood;
// block light is seeded from every emissive cell and flooded the same way.
// Attenuation is `filter + 1` per step, and a cell with filter 15 blocks light.
// The JS pass uses per-state callbacks (`filterLight` / `emitLight`); here the
// caller passes dense per-state tables indexed by the 16-bit state id, so the
// same kernel serves 1.8 `id<<4|meta` states and native 26.3 global states.
//
// Layout:
//   states  = 24 * 4096 u16, section s at [s*4096, s*4096+4096),
//             cell index (y<<8)|(z<<4)|x inside a section.
//   filter  = per-state light opacity (0..15), indexed by state id.
//   emit    = per-state emission (0..15), indexed by state id.
//   sky/blk = 24 * 4096 u8, value 0..15, same index as `states`.
//   queue   = caller scratch, 1<<20 u32 (no allocation inside the core).
//
// Exports:
//   light_compute(states, filter, emit, sky, blk, queue) -> 0 / 1 (nulls)
//   light_volume() -> 98304 (state/light cell count)
//   light_sections() -> 24

const SECTIONS: usize = 24;
const SECTION_VOLUME: usize = 4096;
const VOLUME: usize = SECTIONS * SECTION_VOLUME;
const MIN_Y: i32 = -64;
const MAX_Y: i32 = 319;
const QUEUE_LEN: usize = 1 << 20;

#[inline(always)]
fn idx(x: i32, y: i32, z: i32) -> usize {
    (((y - MIN_Y) << 8) | (z << 4) | x) as usize
}

#[inline(always)]
unsafe fn state_at(states: *const u16, x: i32, y: i32, z: i32) -> u16 {
    if x < 0 || x > 15 || z < 0 || z > 15 || y < MIN_Y || y > MAX_Y {
        return 0;
    }
    *states.add(idx(x, y, z))
}

#[inline(always)]
fn pack(x: i32, y: i32, z: i32, l: i32) -> u32 {
    (((y - MIN_Y) as u32) << 12) | ((z as u32) << 8) | (x as u32) | ((l as u32) << 21)
}

#[inline(always)]
fn unpack(e: u32) -> (i32, i32, i32, i32) {
    let x = (e & 15) as i32;
    let z = ((e >> 8) & 15) as i32;
    let y = ((e >> 12) & 0x1ff) as i32 + MIN_Y;
    let l = (e >> 21) as i32;
    (x, y, z, l)
}

#[inline(always)]
fn dir(d: usize) -> (i32, i32, i32) {
    match d {
        0 => (1, 0, 0),
        1 => (-1, 0, 0),
        2 => (0, 1, 0),
        3 => (0, -1, 0),
        4 => (0, 0, 1),
        _ => (0, 0, -1),
    }
}

/// Flood-fill sky and block light for one 16x16x384 chunk column.
/// Returns 0 on success, 1 when any pointer is null.
#[no_mangle]
pub extern "C" fn light_compute(
    states: *const u16,
    filter: *const u8,
    emit: *const u8,
    sky: *mut u8,
    blk: *mut u8,
    queue: *mut u32,
) -> u32 {
    if states.is_null()
        || filter.is_null()
        || emit.is_null()
        || sky.is_null()
        || blk.is_null()
        || queue.is_null()
    {
        return 1;
    }
    unsafe {
        for i in 0..VOLUME {
            *sky.add(i) = 0;
            *blk.add(i) = 0;
        }

        // 1. Sky: top-down per column, then a horizontal BFS.
        let mut qh: usize = 0;
        let mut qt: usize = 0;
        for z in 0..16i32 {
            for x in 0..16i32 {
                let mut l = 15i32;
                for y in (MIN_Y..=MAX_Y).rev() {
                    let st = state_at(states, x, y, z) as usize;
                    let f = *filter.add(st) as i32;
                    if f >= 15 {
                        l = 0;
                        continue;
                    }
                    if l > 0 {
                        let i = idx(x, y, z);
                        *sky.add(i) = l as u8;
                        if l > 1 && qt < QUEUE_LEN {
                            *queue.add(qt) = pack(x, y, z, l);
                            qt += 1;
                        }
                    }
                    l -= f + 1;
                    if l < 0 {
                        l = 0;
                    }
                }
            }
        }
        while qh < qt {
            let e = *queue.add(qh);
            qh += 1;
            let (x, y, z, l) = unpack(e);
            if l <= 1 {
                continue;
            }
            for d in 0..6usize {
                let (dx, dy, dz) = dir(d);
                let nx = x + dx;
                let ny = y + dy;
                let nz = z + dz;
                if nx < 0 || nx > 15 || nz < 0 || nz > 15 || ny < MIN_Y || ny > MAX_Y {
                    continue;
                }
                let nst = state_at(states, nx, ny, nz) as usize;
                let f = *filter.add(nst) as i32;
                if f >= 15 {
                    continue;
                }
                let nl = l - (f + 1);
                if nl <= 0 {
                    continue;
                }
                let i = idx(nx, ny, nz);
                if nl as u8 > *sky.add(i) {
                    *sky.add(i) = nl as u8;
                    if qt < QUEUE_LEN {
                        *queue.add(qt) = pack(nx, ny, nz, nl);
                        qt += 1;
                    }
                }
            }
        }

        // 2. Block light: seed every emissive cell, then the same BFS.
        qh = 0;
        qt = 0;
        for y in MIN_Y..=MAX_Y {
            for z in 0..16i32 {
                for x in 0..16i32 {
                    let st = state_at(states, x, y, z) as usize;
                    let e = *emit.add(st) as i32;
                    if e > 0 {
                        let i = idx(x, y, z);
                        *blk.add(i) = e as u8;
                        if qt < QUEUE_LEN {
                            *queue.add(qt) = pack(x, y, z, e);
                            qt += 1;
                        }
                    }
                }
            }
        }
        while qh < qt {
            let e = *queue.add(qh);
            qh += 1;
            let (x, y, z, l) = unpack(e);
            if l <= 1 {
                continue;
            }
            for d in 0..6usize {
                let (dx, dy, dz) = dir(d);
                let nx = x + dx;
                let ny = y + dy;
                let nz = z + dz;
                if nx < 0 || nx > 15 || nz < 0 || nz > 15 || ny < MIN_Y || ny > MAX_Y {
                    continue;
                }
                let nst = state_at(states, nx, ny, nz) as usize;
                let f = *filter.add(nst) as i32;
                if f >= 15 {
                    continue;
                }
                let nl = l - (f + 1);
                if nl <= 0 {
                    continue;
                }
                let i = idx(nx, ny, nz);
                if nl as u8 > *blk.add(i) {
                    *blk.add(i) = nl as u8;
                    if qt < QUEUE_LEN {
                        *queue.add(qt) = pack(nx, ny, nz, nl);
                        qt += 1;
                    }
                }
            }
        }
    }
    0
}

/// Number of state/light cells in one column (24 * 4096).
#[no_mangle]
pub extern "C" fn light_volume() -> u32 {
    VOLUME as u32
}

/// Number of 16-high sections in one column.
#[no_mangle]
pub extern "C" fn light_sections() -> u32 {
    SECTIONS as u32
}

// ---------------------------------------------------------------------------
// 24-section column light for the legacy 1.8 cell palette (chunkio.js fast
// path). Bit-identical to the JS BFS in app/js/local/chunkio.js: the caller
// supplies dense 65536-entry tables indexed by the 16-bit state id:
//   opq[state] = 1 for opaque cells
//   emi[state] = emitted block light 0..15
//   flt[state] = raw light filter 0..15 (chunkio attenuation tiers)
// `secs` is 24 * 4096 u16 (section s at s*4096, world y -64..319).
// `sky`/`blk` are 24 * 2048 nibble planes (even index low nibble, odd high).
// `queue` is caller scratch of 1<<21 u32. Returns 0, or 1 on null args.

const L24_SECTIONS: usize = 24;
const L24_VOLUME: usize = L24_SECTIONS * 4096;
const L24_PLANE: usize = L24_SECTIONS * 2048;
const L24_MIN_Y: i32 = -64;
const L24_MAX_Y: i32 = 319;
const L24_Q_LEN: usize = 1 << 21;
const L24_Q_MASK: usize = L24_Q_LEN - 1;

#[inline(always)]
unsafe fn l24_get(buf: *const u8, i: usize) -> i32 {
    ((*buf.add(i >> 1) >> ((i & 1) << 2)) & 15) as i32
}

#[inline(always)]
unsafe fn l24_set(buf: *mut u8, i: usize, v: i32) {
    let p = buf.add(i >> 1);
    let b = *p;
    *p = if (i & 1) == 1 {
        (b & 0x0f) | ((v as u8 & 15) << 4)
    } else {
        (b & 0xf0) | (v as u8 & 15)
    };
}

#[inline(always)]
fn l24_pack(x: i32, z: i32, y: i32, l: i32) -> u32 {
    ((x as u32) | ((z as u32) << 4) | (((y - L24_MIN_Y) as u32) << 8) | ((l as u32) << 17)) as u32
}

#[no_mangle]
pub extern "C" fn lights_compute24(
    secs: *const u16,
    opq: *const u8,
    emi: *const u8,
    flt: *const u8,
    sky: *mut u8,
    blk: *mut u8,
    queue: *mut u32,
) -> u32 {
    if secs.is_null()
        || opq.is_null()
        || emi.is_null()
        || flt.is_null()
        || sky.is_null()
        || blk.is_null()
        || queue.is_null()
    {
        return 1;
    }
    unsafe {
        for i in 0..L24_PLANE {
            *sky.add(i) = 0;
            *blk.add(i) = 0;
        }
        let mut qh: usize = 0;
        let mut qt: usize = 0;
        // 1. top-down sky seed: 15 above the first opaque cell per column.
        for x in 0..16i32 {
            for z in 0..16i32 {
                let mut y = L24_MAX_Y;
                while y >= L24_MIN_Y {
                    let i = (((y - L24_MIN_Y) << 8) | (z << 4) | x) as usize;
                    let st = *secs.add(i) as usize;
                    if *opq.add(st) != 0 {
                        break;
                    }
                    let j = i >> 1;
                    let p = sky.add(j);
                    // Preserve the chunkio.js odd-column quirk exactly.
                    if (i & 1) == 1 {
                        *p = 0xf0;
                    } else {
                        *p = (*p & 0xf0) | 0x0f;
                    }
                    if qt - qh < L24_Q_MASK {
                        *queue.add(qt & L24_Q_MASK) = l24_pack(x, z, y, 15);
                        qt += 1;
                    }
                    y -= 1;
                }
            }
        }
        // 2. BFS sky through transparent cells.
        while qh < qt {
            let e = *queue.add(qh & L24_Q_MASK);
            qh += 1;
            let l = ((e >> 17) & 15) as i32;
            if l <= 1 {
                continue;
            }
            let x = (e & 15) as i32;
            let z = ((e >> 4) & 15) as i32;
            let y = ((e >> 8) & 511) as i32 + L24_MIN_Y;
            for d in 0..6usize {
                let (dx, dy, dz) = dir(d);
                let nx = x + dx;
                let ny = y + dy;
                let nz = z + dz;
                if nx < 0 || nx > 15 || nz < 0 || nz > 15 || ny < L24_MIN_Y || ny > L24_MAX_Y {
                    continue;
                }
                let i = (((ny - L24_MIN_Y) << 8) | (nz << 4) | nx) as usize;
                let st = *secs.add(i) as usize;
                if *opq.add(st) != 0 {
                    continue;
                }
                let f = *flt.add(st) as i32;
                let nl = l - 1 - if f >= 3 { 2 } else if f >= 1 { 1 } else { 0 };
                if nl <= 0 {
                    continue;
                }
                if l24_get(sky, i) >= nl {
                    continue;
                }
                l24_set(sky, i, nl);
                if qt - qh < L24_Q_MASK {
                    *queue.add(qt & L24_Q_MASK) = l24_pack(nx, nz, ny, nl);
                    qt += 1;
                }
            }
        }
        // 3. block light: seed emissive cells, then the same BFS.
        qh = 0;
        qt = 0;
        for s in 0..L24_SECTIONS {
            for i in 0..4096usize {
                let idx = s * 4096 + i;
                let st = *secs.add(idx) as usize;
                let li = *emi.add(st) as i32;
                if li > 0 {
                    let x = (i & 15) as i32;
                    let z = ((i >> 4) & 15) as i32;
                    let y = L24_MIN_Y + ((s as i32) << 4) + ((i >> 8) as i32);
                    let p = blk.add(idx >> 1);
                    if (i & 1) == 1 {
                        *p = (*p & 0x0f) | ((li as u8 & 15) << 4);
                    } else {
                        *p = (*p & 0xf0) | (li as u8 & 15);
                    }
                    *queue.add(qt & L24_Q_MASK) = l24_pack(x, z, y, li);
                    qt += 1;
                }
            }
        }
        while qh < qt {
            let e = *queue.add(qh & L24_Q_MASK);
            qh += 1;
            let l = ((e >> 17) & 15) as i32;
            if l <= 1 {
                continue;
            }
            let x = (e & 15) as i32;
            let z = ((e >> 4) & 15) as i32;
            let y = ((e >> 8) & 511) as i32 + L24_MIN_Y;
            for d in 0..6usize {
                let (dx, dy, dz) = dir(d);
                let nx = x + dx;
                let ny = y + dy;
                let nz = z + dz;
                if nx < 0 || nx > 15 || nz < 0 || nz > 15 || ny < L24_MIN_Y || ny > L24_MAX_Y {
                    continue;
                }
                let i = (((ny - L24_MIN_Y) << 8) | (nz << 4) | nx) as usize;
                let st = *secs.add(i) as usize;
                if *opq.add(st) != 0 {
                    continue;
                }
                let nl = l - 1 - if *flt.add(st) >= 1 { 1 } else { 0 };
                if nl <= 0 {
                    continue;
                }
                if l24_get(blk, i) >= nl {
                    continue;
                }
                l24_set(blk, i, nl);
                if qt - qh < L24_Q_MASK {
                    *queue.add(qt & L24_Q_MASK) = l24_pack(nx, nz, ny, nl);
                    qt += 1;
                }
            }
        }
    }
    0
}

