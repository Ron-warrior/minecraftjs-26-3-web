// beardifier.rs — 26.3 Beardifier (terrain adaptation density contribution).
//
// Exact port of net.minecraft.world.level.levelgen.Beardifier for the d263
// density pipeline. The JS side compiles a `beardifier` density node to op 33;
// d263 eval calls `sample(blockX, blockY, blockZ)` here. The caller uploads
// the rigid pieces and jigsaw junctions for the current chunk with
// `d263_beardifier_set` (8 i32 per rigid: minX,minY,minZ,maxX,maxY,maxZ,
// adaptCode,groundLevelDelta; 3 i32 per junction: sourceX,sourceGroundY,
// sourceZ; adaptCode 0=none 1=bury 2=beard_thin 3=beard_box 4=encapsulate).
//
// All arithmetic follows the Java float/double types in Beardifier.java:
// kernel table values are computed in double and stored as f32, the kernel
// lookup uses integer offsets, getBeardContribution uses Java float math and
// the exact magic-constant Mth.fastInvSqrt.
#![allow(static_mut_refs)]

const KERNEL_SIZE: usize = 24;
const KERNEL_LEN: usize = 24 * 24 * 24;

/// Scratch buffers the JS bridge writes the encoded arrays into before
/// calling d263_beardifier_set. Kept in wasm linear memory (BSS).
const MAX_RIGIDS: usize = 8192;
const MAX_JUNCTIONS: usize = 8192;

static mut KERNEL: [f32; KERNEL_LEN] = [0.0; KERNEL_LEN];
static mut KERNEL_READY: bool = false;

static mut SCRATCH_RIGIDS: [i32; MAX_RIGIDS * 8] = [0; MAX_RIGIDS * 8];
static mut SCRATCH_JUNCTIONS: [i32; MAX_JUNCTIONS * 3] = [0; MAX_JUNCTIONS * 3];

static mut RIGIDS: Vec<[i32; 8]> = Vec::new();
static mut JUNCTIONS: Vec<[i32; 3]> = Vec::new();

// Union of every rigid box and junction point, inflated by 24 (vanilla
// Beardifier.affectedBox). sampleValue returns 0 outside it.
static mut HAS_BOX: bool = false;
static mut BOX_MIN_X: i32 = 0;
static mut BOX_MIN_Y: i32 = 0;
static mut BOX_MIN_Z: i32 = 0;
static mut BOX_MAX_X: i32 = 0;
static mut BOX_MAX_Y: i32 = 0;
static mut BOX_MAX_Z: i32 = 0;

/// Exact Java Mth.fastInvSqrt(double).
#[inline(always)]
fn fast_inv_sqrt(x: f64) -> f64 {
    let xhalf = 0.5f64 * x;
    let bits = x.to_bits() as i64;
    let i = 6910469410427058090i64.wrapping_sub(bits >> 1);
    let y = f64::from_bits(i as u64);
    y * (1.5f64 - xhalf * y * y)
}

/// Exact Java Mth.sqrt(float): (float)Math.sqrt((double)x).
#[inline(always)]
fn mth_sqrt(x: f32) -> f32 {
    (x as f64).sqrt() as f32
}

/// computeBeardContribution(xi-12, yi-12, zi-12): exp(-d^2/16) in double,
/// stored as float in BEARD_KERNEL[zi*24*24 + xi*24 + yi].
unsafe fn ensure_kernel() {
    if KERNEL_READY {
        return;
    }
    let mut zi = 0usize;
    while zi < KERNEL_SIZE {
        let dz = (zi as i32 - 12) as f64;
        let mut xi = 0usize;
        while xi < KERNEL_SIZE {
            let dx = (xi as i32 - 12) as f64;
            let mut yi = 0usize;
            while yi < KERNEL_SIZE {
                let dy = (yi as i32 - 12) as f64 + 0.5;
                let distance_sqr = dx * dx + dy * dy + dz * dz;
                let v = (-(distance_sqr / 16.0)).exp();
                KERNEL[zi * 24 * 24 + xi * 24 + yi] = v as f32;
                yi += 1;
            }
            xi += 1;
        }
        zi += 1;
    }
    KERNEL_READY = true;
}

/// Exact Beardifier.getBuryContribution(float dx, float dy, float dz).
#[inline(always)]
fn get_bury_contribution(dx: f32, dy: f32, dz: f32) -> f32 {
    let distance_sq = dx * dx + dy * dy + dz * dz;
    if distance_sq >= 36.0f32 {
        0.0
    } else {
        1.0f32 - mth_sqrt(distance_sq) / 6.0f32
    }
}

/// Exact Beardifier.getBeardContribution(int dx, int dy, int dz, int yToGround).
#[inline(always)]
unsafe fn get_beard_contribution(dx: i32, dy: i32, dz: i32, y_to_ground: i32) -> f32 {
    let xi = dx + 12;
    let yi = dy + 12;
    let zi = dz + 12;
    if xi < 0 || xi >= 24 || yi < 0 || yi >= 24 || zi < 0 || zi >= 24 {
        return 0.0;
    }
    let dy_with_offset = (y_to_ground as f32) + 0.5f32;
    let fdx = dx as f32;
    let fdz = dz as f32;
    let distance_sqr = fdx * fdx + dy_with_offset * dy_with_offset + fdz * fdz;
    let inv = fast_inv_sqrt((distance_sqr / 2.0f32) as f64) as f32;
    let value = -dy_with_offset * inv / 2.0f32;
    value * KERNEL[(zi * 24 * 24 + xi * 24 + yi) as usize]
}

/// Exact Beardifier.sampleValueUnchecked(blockX, blockY, blockZ).
pub(crate) unsafe fn sample(block_x: i32, block_y: i32, block_z: i32) -> f32 {
    if !HAS_BOX
        || block_x < BOX_MIN_X
        || block_x > BOX_MAX_X
        || block_y < BOX_MIN_Y
        || block_y > BOX_MAX_Y
        || block_z < BOX_MIN_Z
        || block_z > BOX_MAX_Z
    {
        return 0.0;
    }
    ensure_kernel();
    let mut noise_value = 0.0f32;

    for r in RIGIDS.iter() {
        let min_x = r[0];
        let min_y = r[1];
        let min_z = r[2];
        let max_x = r[3];
        let max_y = r[4];
        let max_z = r[5];
        let adapt = r[6];
        let ground_level_delta = r[7];

        let dx = 0.max((min_x - block_x).max(block_x - max_x));
        let dz = 0.max((min_z - block_z).max(block_z - max_z));
        let ground_y = min_y + ground_level_delta;
        let dy_to_ground = block_y - ground_y;

        let dy = match adapt {
            1 | 2 => dy_to_ground,
            3 => 0.max((ground_y - block_y).max(block_y - max_y)),
            4 => 0.max((min_y - block_y).max(block_y - max_y)),
            _ => 0,
        };

        noise_value += match adapt {
            1 => get_bury_contribution(dx as f32, dy as f32 / 2.0f32, dz as f32),
            2 | 3 => get_beard_contribution(dx, dy, dz, dy_to_ground) * 0.8f32,
            4 => get_bury_contribution(
                dx as f32 / 2.0f32,
                dy as f32 / 2.0f32,
                dz as f32 / 2.0f32,
            ) * 0.8f32,
            _ => 0.0,
        };
    }

    for j in JUNCTIONS.iter() {
        let dx = block_x - j[0];
        let dy = block_y - j[1];
        let dz = block_z - j[2];
        noise_value += get_beard_contribution(dx, dy, dz, dy) * 0.4f32;
    }

    noise_value
}

/// Pointer to the 24^3 float32 kernel table. The JS bridge uploads the
/// exact JS/Java Math.pow(E, x) values once so the wasm exponent (compiler
/// builtins exp, <=1 ulp off) cannot drift from the JS sampler.
#[no_mangle]
pub extern "C" fn d263_beardifier_kernel_buf() -> i32 {
    unsafe { KERNEL.as_mut_ptr() as i32 }
}

/// Mark the kernel table uploaded by d263_beardifier_kernel_buf as ready.
#[no_mangle]
pub extern "C" fn d263_beardifier_kernel_ready() -> i32 {
    unsafe {
        KERNEL_READY = true;
    }
    0
}

/// Pointer to the JS scratch buffer for rigid records (8 i32 each).
#[no_mangle]
pub extern "C" fn d263_beardifier_rigid_buf() -> i32 {
    unsafe { SCRATCH_RIGIDS.as_mut_ptr() as i32 }
}

/// Pointer to the JS scratch buffer for junction records (3 i32 each).
#[no_mangle]
pub extern "C" fn d263_beardifier_junction_buf() -> i32 {
    unsafe { SCRATCH_JUNCTIONS.as_mut_ptr() as i32 }
}

/// Copy the encoded rigid pieces and junctions for the current chunk into the
/// active Beardifier storage. Counts of 0 clear the Beardifier. Returns 0 on
/// success, negative on a bad count or null pointer.
#[no_mangle]
pub extern "C" fn d263_beardifier_set(
    rigid_ptr: i32,
    rigid_count: i32,
    junction_ptr: i32,
    junction_count: i32,
) -> i32 {
    unsafe {
        let nr = if rigid_count > 0 { rigid_count as usize } else { 0 };
        let nj = if junction_count > 0 {
            junction_count as usize
        } else {
            0
        };
        if nr > MAX_RIGIDS || nj > MAX_JUNCTIONS {
            return -1;
        }
        if nr > 0 && rigid_ptr == 0 {
            return -2;
        }
        if nj > 0 && junction_ptr == 0 {
            return -2;
        }
        RIGIDS.clear();
        JUNCTIONS.clear();
        HAS_BOX = false;
        if nr > 0 {
            RIGIDS.reserve(nr);
            let p = (rigid_ptr as u32 as usize) as *const i32;
            let mut i = 0usize;
            while i < nr {
                let q = p.add(i * 8);
                RIGIDS.push([
                    core::ptr::read_unaligned(q),
                    core::ptr::read_unaligned(q.add(1)),
                    core::ptr::read_unaligned(q.add(2)),
                    core::ptr::read_unaligned(q.add(3)),
                    core::ptr::read_unaligned(q.add(4)),
                    core::ptr::read_unaligned(q.add(5)),
                    core::ptr::read_unaligned(q.add(6)),
                    core::ptr::read_unaligned(q.add(7)),
                ]);
                i += 1;
            }
        }
        if nj > 0 {
            JUNCTIONS.reserve(nj);
            let p = (junction_ptr as u32 as usize) as *const i32;
            let mut i = 0usize;
            while i < nj {
                let q = p.add(i * 3);
                JUNCTIONS.push([
                    core::ptr::read_unaligned(q),
                    core::ptr::read_unaligned(q.add(1)),
                    core::ptr::read_unaligned(q.add(2)),
                ]);
                i += 1;
            }
        }
        let mut include = |x0: i32, y0: i32, z0: i32, x1: i32, y1: i32, z1: i32| {
            if !HAS_BOX {
                BOX_MIN_X = x0;
                BOX_MIN_Y = y0;
                BOX_MIN_Z = z0;
                BOX_MAX_X = x1;
                BOX_MAX_Y = y1;
                BOX_MAX_Z = z1;
                HAS_BOX = true;
            } else {
                if x0 < BOX_MIN_X { BOX_MIN_X = x0; }
                if y0 < BOX_MIN_Y { BOX_MIN_Y = y0; }
                if z0 < BOX_MIN_Z { BOX_MIN_Z = z0; }
                if x1 > BOX_MAX_X { BOX_MAX_X = x1; }
                if y1 > BOX_MAX_Y { BOX_MAX_Y = y1; }
                if z1 > BOX_MAX_Z { BOX_MAX_Z = z1; }
            }
        };
        for r in RIGIDS.iter() {
            include(r[0], r[1], r[2], r[3], r[4], r[5]);
        }
        for j in JUNCTIONS.iter() {
            include(j[0], j[1], j[2], j[0], j[1], j[2]);
        }
        if HAS_BOX {
            BOX_MIN_X -= 24;
            BOX_MIN_Y -= 24;
            BOX_MIN_Z -= 24;
            BOX_MAX_X += 24;
            BOX_MAX_Y += 24;
            BOX_MAX_Z += 24;
        }
    }
    0
}

/// Direct sample accessor used by the parity test harness.
#[no_mangle]
pub extern "C" fn d263_beardifier_sample(x: i32, y: i32, z: i32) -> f32 {
    unsafe { sample(x, y, z) }
}
