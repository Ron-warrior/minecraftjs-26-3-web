// ticks.rs — scheduled block-tick queues in Rust.
//
// Insertion-ordered queues keyed by (x, y, z), matching the JavaScript Map
// queues in app/js/local/server.js:
//   ticks26_schedule  add if absent, keep the existing position/due
//   ticks26_set       add or update in place (position preserved)
//   ticks26_cancel    remove one key, preserving the order of the rest
//   ticks26_pop_due   scan the oldest max_scan entries, remove the due ones and
//                     return them in insertion order
// Queues are selected by a small integer id (0 fluid, 1 diode, 2 torch,
// 3 lamp, 4 observer, 5 dispenser). The caller owns the payload/value fields.
#![allow(static_mut_refs)]

use std::vec::Vec;

#[derive(Copy, Clone)]
struct Entry {
    x: i32,
    y: i32,
    z: i32,
    due: i32,
    payload: u32,
}

static mut QUEUES: Vec<Vec<Entry>> = Vec::new();

unsafe fn queues() -> &'static mut Vec<Vec<Entry>> {
    if QUEUES.is_empty() {
        // enough ids for every queue type; more are created on demand
        QUEUES = vec![Vec::new(); 8];
    }
    &mut QUEUES
}

unsafe fn qmut(qid: i32) -> &'static mut Vec<Entry> {
    let qs = queues();
    let qi = if qid < 0 { 0 } else { qid as usize };
    while qs.len() <= qi {
        qs.push(Vec::new());
    }
    &mut qs[qi]
}

#[inline(always)]
fn as_ptr(p: i32) -> usize {
    (p as u32) as usize
}
#[inline(always)]
unsafe fn st_u32(p: usize, v: u32) {
    core::ptr::write_unaligned(p as *mut u32, v)
}

#[no_mangle]
pub extern "C" fn ticks26_version() -> i32 {
    1
}

/// Insert if absent; returns 1 when added, 0 when the key already exists.
#[no_mangle]
pub extern "C" fn ticks26_schedule(qid: i32, x: i32, y: i32, z: i32, due: i32, payload: u32) -> i32 {
    unsafe {
        let q = qmut(qid);
        for e in q.iter() {
            if e.x == x && e.y == y && e.z == z {
                return 0;
            }
        }
        q.push(Entry { x, y, z, due, payload });
        1
    }
}

/// Add or update in place; returns 1 when inserted, 0 when updated.
#[no_mangle]
pub extern "C" fn ticks26_set(qid: i32, x: i32, y: i32, z: i32, due: i32, payload: u32) -> i32 {
    unsafe {
        let q = qmut(qid);
        for e in q.iter_mut() {
            if e.x == x && e.y == y && e.z == z {
                e.due = due;
                e.payload = payload;
                return 0;
            }
        }
        q.push(Entry { x, y, z, due, payload });
        1
    }
}

#[no_mangle]
pub extern "C" fn ticks26_cancel(qid: i32, x: i32, y: i32, z: i32) -> i32 {
    unsafe {
        let q = qmut(qid);
        if let Some(i) = q.iter().position(|e| e.x == x && e.y == y && e.z == z) {
            q.remove(i);
            1
        } else {
            0
        }
    }
}

#[no_mangle]
pub extern "C" fn ticks26_has(qid: i32, x: i32, y: i32, z: i32) -> i32 {
    unsafe {
        let q = qmut(qid);
        if q.iter().any(|e| e.x == x && e.y == y && e.z == z) { 1 } else { 0 }
    }
}

#[no_mangle]
pub extern "C" fn ticks26_size(qid: i32) -> i32 {
    unsafe { qmut(qid).len() as i32 }
}

#[no_mangle]
pub extern "C" fn ticks26_clear(qid: i32) {
    unsafe {
        qmut(qid).clear();
    }
}

/// Read entry at insertion index; writes (x,y,z,due,payload) and returns 1,
/// or returns 0 when the index is out of range.
#[no_mangle]
pub extern "C" fn ticks26_get(qid: i32, index: i32, out_ptr: i32) -> i32 {
    unsafe {
        if index < 0 {
            return 0;
        }
        let q = qmut(qid);
        let i = index as usize;
        if i >= q.len() {
            return 0;
        }
        let e = q[i];
        let p = as_ptr(out_ptr);
        st_u32(p, e.x as u32);
        st_u32(p + 4, e.y as u32);
        st_u32(p + 8, e.z as u32);
        st_u32(p + 12, e.due as u32);
        st_u32(p + 16, e.payload);
        1
    }
}

/// Pop due entries among the oldest `max_scan` entries (<= 0 means all).
/// Writes up to the returned count records of 5 u32 (x,y,z,due,payload).
#[no_mangle]
pub extern "C" fn ticks26_pop_due(qid: i32, tick: i32, max_scan: i32, out_ptr: i32) -> i32 {
    unsafe {
        let q = qmut(qid);
        let len = q.len();
        if len == 0 {
            return 0;
        }
        let limit = if max_scan <= 0 || (max_scan as usize) > len {
            len
        } else {
            max_scan as usize
        };
        let mut due_idx: Vec<usize> = Vec::new();
        for i in 0..limit {
            if tick >= q[i].due {
                due_idx.push(i);
            }
        }
        if due_idx.is_empty() {
            return 0;
        }
        let op = as_ptr(out_ptr);
        for (n, &i) in due_idx.iter().enumerate() {
            let e = q[i];
            let p = op + n * 20;
            st_u32(p, e.x as u32);
            st_u32(p + 4, e.y as u32);
            st_u32(p + 8, e.z as u32);
            st_u32(p + 12, e.due as u32);
            st_u32(p + 16, e.payload);
        }
        // Remove the popped indices from back to front (order of the rest kept).
        let mut k = due_idx.len();
        while k > 0 {
            k -= 1;
            q.remove(due_idx[k]);
        }
        due_idx.len() as i32
    }
}

/// Batch tick: upload the whole JS map order for a queue, pop due entries,
/// and return them in one call. Input entries are 5 u32 (x,y,z,due,payload)
/// each at entries_ptr; output uses the same layout at out_ptr. Scans at most
/// max_scan oldest entries (<=0 means all). Returns the due count.
#[no_mangle]
pub extern "C" fn ticks26_tick_batch(
    qid: i32,
    tick: i32,
    max_scan: i32,
    entries_ptr: i32,
    n: i32,
    out_ptr: i32,
    out_cap: i32,
) -> i32 {
    unsafe {
        let q = qmut(qid);
        q.clear();
        if n > 0 && entries_ptr != 0 {
            let p = as_ptr(entries_ptr);
            for i in 0..n as usize {
                let e = p + i * 20;
                q.push(Entry {
                    x: core::ptr::read_unaligned(e as *const i32),
                    y: core::ptr::read_unaligned((e + 4) as *const i32),
                    z: core::ptr::read_unaligned((e + 8) as *const i32),
                    due: core::ptr::read_unaligned((e + 12) as *const i32),
                    payload: core::ptr::read_unaligned((e + 16) as *const u32),
                });
            }
        }
        let len = q.len();
        if len == 0 {
            return 0;
        }
        let limit = if max_scan <= 0 || (max_scan as usize) > len {
            len
        } else {
            max_scan as usize
        };
        let mut due_idx: Vec<usize> = Vec::new();
        for i in 0..limit {
            if tick >= q[i].due {
                due_idx.push(i);
            }
        }
        if due_idx.is_empty() {
            return 0;
        }
        let cap = if out_cap <= 0 { due_idx.len() } else { (out_cap as usize).min(due_idx.len()) };
        let op = as_ptr(out_ptr);
        for (k, &i) in due_idx.iter().enumerate() {
            if k >= cap {
                break;
            }
            let e = q[i];
            let p = op + k * 20;
            st_u32(p, e.x as u32);
            st_u32(p + 4, e.y as u32);
            st_u32(p + 8, e.z as u32);
            st_u32(p + 12, e.due as u32);
            st_u32(p + 16, e.payload);
        }
        let mut k = due_idx.len();
        while k > 0 {
            k -= 1;
            q.remove(due_idx[k]);
        }
        cap as i32
    }
}

/// Apply a batch of resident-queue mutations in one call. Each op record is
/// 6 u32 (24 bytes): op, x, y, z, due, payload. op 0 = clear, 1 = set/update in
/// place (insert at end when absent), 2 = cancel. Returns the op count.
#[no_mangle]
pub extern "C" fn ticks26_apply(qid: i32, ops_ptr: i32, n: i32) -> i32 {
    unsafe {
        let q = qmut(qid);
        let p = as_ptr(ops_ptr);
        for i in 0..n as usize {
            let b = p + i * 24;
            let op = core::ptr::read_unaligned(b as *const u32);
            if op == 0 {
                q.clear();
                continue;
            }
            let x = core::ptr::read_unaligned((b + 4) as *const i32);
            let y = core::ptr::read_unaligned((b + 8) as *const i32);
            let z = core::ptr::read_unaligned((b + 12) as *const i32);
            if op == 1 {
                let due = core::ptr::read_unaligned((b + 16) as *const i32);
                let payload = core::ptr::read_unaligned((b + 20) as *const u32);
                let mut found = false;
                for e in q.iter_mut() {
                    if e.x == x && e.y == y && e.z == z {
                        e.due = due;
                        e.payload = payload;
                        found = true;
                        break;
                    }
                }
                if !found {
                    q.push(Entry { x, y, z, due, payload });
                }
            } else if op == 2 {
                if let Some(i) = q.iter().position(|e| e.x == x && e.y == y && e.z == z) {
                    q.remove(i);
                }
            }
        }
        n
    }
}
