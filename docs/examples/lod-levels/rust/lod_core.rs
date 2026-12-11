// LOD Levels — Rust core. Compiled to WebAssembly (lod_core.wasm).
//
// The JavaScript glue (main.js) calls two functions from this file:
//
//   in_band(x, z, cell, px, pz, inner, outer) -> 1 or 0
//     Is the square cell [x, x+cell) x [z, z+cell) at distance
//     [inner, outer) from the point (px, pz)? Distance is measured to
//     the nearest corner of the cell, in whole blocks.
//
//   avg_top(ptr, len) -> i32
//     Rounded average of len i32 values at ptr in this module's memory.
//     Returns -1 for an empty run. The glue writes the column heights
//     of one cell into memory (see alloc) and reads the average back.
//
//   alloc(len) -> ptr (0 when the run is too long for the scratch buffer)
//   lod_version() -> 1, so the glue can tell which build it loaded.
//
// Build (needs rustc with the wasm32-unknown-unknown target):
//
//   rustc --target wasm32-unknown-unknown --crate-type cdylib \
//     -O -C panic=abort -C strip=symbols \
//     rust/lod_core.rs -o lod_core.wasm
//
// tools/build-example-packs.mjs runs that build for you when rustc is
// present. When it is not, the pack uses the checked-in lod_core.wasm.

#![no_std]

use core::panic::PanicInfo;

#[panic_handler]
fn panic(_info: &PanicInfo) -> ! {
    loop {}
}

// Scratch buffer the glue writes height runs into (max 64 per cell in
// this pack, but 4096 leaves room for bigger cells in user mods).
static mut BUF: [i32; 4096] = [0; 4096];

#[no_mangle]
pub extern "C" fn lod_version() -> i32 {
    1
}

#[no_mangle]
pub extern "C" fn alloc(len: i32) -> *mut i32 {
    if len < 0 || len > 4096 {
        return core::ptr::null_mut();
    }
    unsafe { BUF.as_mut_ptr() }
}

#[no_mangle]
pub extern "C" fn avg_top(ptr: *const i32, len: i32) -> i32 {
    if ptr.is_null() || len <= 0 {
        return -1;
    }
    let mut sum: i64 = 0;
    let mut n = 0i32;
    unsafe {
        let mut i = 0;
        while i < len {
            let v = *ptr.add(i as usize);
            if v >= 0 {
                sum += v as i64;
                n += 1;
            }
            i += 1;
        }
    }
    if n == 0 {
        return -1;
    }
    // Rounded average (halves round up), matching the JS fallback.
    ((sum + (n as i64) / 2) / n as i64) as i32
}

#[no_mangle]
pub extern "C" fn in_band(x: i32, z: i32, cell: i32, px: i32, pz: i32, inner: i32, outer: i32) -> i32 {
    // Distance from the point to the cell rectangle (0 when inside).
    let dx = if px < x {
        x - px
    } else if px >= x + cell {
        px - (x + cell) + 1
    } else {
        0
    };
    let dz = if pz < z {
        z - pz
    } else if pz >= z + cell {
        pz - (z + cell) + 1
    } else {
        0
    };
    let d2 = dx as i64 * dx as i64 + dz as i64 * dz as i64;
    let lo = inner as i64;
    let hi = outer as i64;
    if d2 >= lo * lo && d2 < hi * hi {
        1
    } else {
        0
    }
}
