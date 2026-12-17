// end_noise.rs — exact vanilla 26.3 LegacyRandomSource + SimplexNoise used by
// the End outer-island density function (minecraft:end_outer_islands) and the
// End biome source's erosion sample.
//
// Ported from the Mojang 26.x decompilation:
//   LegacyRandomSource: 48-bit java.util.Random LCG
//     seed = (seed ^ 25214903917) & 281474976710655
//     next(bits): seed = (seed * 25214903917 + 11) & mask; return seed >> (48-bits)
//   BitRandomSource.nextInt(bound):
//     power of two -> (int)((long)bound * (long)next(31) >> 31)
//     otherwise sample = next(31), modulo = sample % bound, retry while
//     sample - modulo + (bound - 1) < 0 (signed 32-bit overflow)
//   BitRandomSource.nextDouble: ((next(26) << 27) + next(27)) * 1.110223E-16F
//   RandomSource.consumeCount(n): n calls of nextInt() (next(32))
//   SimplexNoise(RandomSource):
//     xo/yo/zo = nextDouble()*256 (unused by the 2D getValue)
//     p[0..255] = 0..255, Fisher-Yates shuffle with nextInt(256 - i)
//   SimplexNoise.getValue(x, y): 2D simplex noise, 70*(n0+n1+n2), base 0.5,
//     16-entry GRADIENT table indexed with % 12.

const LCG_MULT: u64 = 25_214_903_917;
const LCG_INC: u64 = 11;
const LCG_MASK: u64 = 0x0000_FFFF_FFFF_FFFF;

/// vanilla LegacyRandomSource (48-bit Java LCG).
pub struct LegacyRandom {
    seed: u64,
}

impl LegacyRandom {
    pub fn new(seed: u64) -> Self {
        LegacyRandom {
            seed: (seed ^ LCG_MULT) & LCG_MASK,
        }
    }

    #[inline(always)]
    pub fn next(&mut self, bits: u32) -> i32 {
        self.seed = self
            .seed
            .wrapping_mul(LCG_MULT)
            .wrapping_add(LCG_INC)
            & LCG_MASK;
        (self.seed >> (48 - bits)) as i32
    }

    #[inline(always)]
    pub fn next_int_bound(&mut self, bound: i32) -> i32 {
        // BitRandomSource.nextInt(int). Only called with 1..=256.
        if (bound & (bound - 1)) == 0 {
            let v = ((bound as i64) * (self.next(31) as i64)) >> 31;
            return v as i32;
        }
        loop {
            let sample = self.next(31);
            let modulo = sample % bound;
            let check = sample
                .wrapping_sub(modulo)
                .wrapping_add(bound - 1);
            if check >= 0 {
                return modulo;
            }
        }
    }

    #[inline(always)]
    pub fn next_double(&mut self) -> f64 {
        let upper = self.next(26) as i64;
        let lower = self.next(27) as i64;
        let combined = (upper << 27) + lower;
        (combined as f64) * (1.110223e-16_f32 as f64)
    }

    /// RandomSource.consumeCount: `count` calls of nextInt() (next(32)).
    pub fn consume_count(&mut self, count: i32) {
        let mut i = 0;
        while i < count {
            self.next(32);
            i += 1;
        }
    }
}

const GRADIENT: [[i32; 3]; 16] = [
    [1, 1, 0],
    [-1, 1, 0],
    [1, -1, 0],
    [-1, -1, 0],
    [1, 0, 1],
    [-1, 0, 1],
    [1, 0, -1],
    [-1, 0, -1],
    [0, 1, 1],
    [0, -1, 1],
    [0, 1, -1],
    [0, -1, -1],
    [1, 1, 0],
    [0, -1, 1],
    [-1, 1, 0],
    [0, -1, -1],
];

/// vanilla SimplexNoise (2D getValue path).
pub struct SimplexNoise {
    p: [u16; 256],
}

impl SimplexNoise {
    /// `new SimplexNoise(random)` after the caller's consumeCount.
    pub fn new(rng: &mut LegacyRandom) -> Self {
        // Origin offsets: consumed exactly like vanilla, unused by 2D getValue.
        let _xo = rng.next_double() * 256.0;
        let _yo = rng.next_double() * 256.0;
        let _zo = rng.next_double() * 256.0;
        let mut p = [0u16; 256];
        let mut i = 0usize;
        while i < 256 {
            p[i] = i as u16;
            i += 1;
        }
        let mut i = 0usize;
        while i < 256 {
            let offset = rng.next_int_bound((256 - i) as i32) as usize;
            p.swap(i, offset + i);
            i += 1;
        }
        SimplexNoise { p }
    }

    #[inline(always)]
    fn p(&self, x: i32) -> i32 {
        self.p[(x & 255) as usize] as i32
    }

    #[inline(always)]
    fn corner_noise(&self, index: i32, x: f64, y: f64, z: f64, base: f64) -> f64 {
        let mut t0 = base - x * x - y * y - z * z;
        if t0 < 0.0 {
            0.0
        } else {
            t0 *= t0;
            let g = &GRADIENT[index as usize];
            t0 * t0
                * ((g[0] as f64) * x + (g[1] as f64) * y + (g[2] as f64) * z)
        }
    }

    /// SimplexNoise.getValue(double x, double y) — 2D.
    pub fn get_value(&self, xin: f64, yin: f64) -> f64 {
        let sqrt_3 = (3.0f32 as f64).sqrt();
        let f2 = 0.5 * (sqrt_3 - 1.0);
        let g2 = (3.0 - sqrt_3) / 6.0;
        let s = (xin + yin) * f2;
        let i = (xin + s).floor() as i32;
        let j = (yin + s).floor() as i32;
        let t = (i + j) as f64 * g2;
        let x0 = xin - (i as f64 - t);
        let y0 = yin - (j as f64 - t);
        let (i1, j1) = if x0 > y0 { (1, 0) } else { (0, 1) };
        let x1 = x0 - i1 as f64 + g2;
        let y1 = y0 - j1 as f64 + g2;
        let x2 = x0 - 1.0 + 2.0 * g2;
        let y2 = y0 - 1.0 + 2.0 * g2;
        let ii = i & 255;
        let jj = j & 255;
        let gi0 = self.p(ii + self.p(jj)) % 12;
        let gi1 = self.p(ii + i1 + self.p(jj + j1)) % 12;
        let gi2 = self.p(ii + 1 + self.p(jj + 1)) % 12;
        let n0 = self.corner_noise(gi0, x0, y0, 0.0, 0.5);
        let n1 = self.corner_noise(gi1, x1, y1, 0.0, 0.5);
        let n2 = self.corner_noise(gi2, x2, y2, 0.0, 0.5);
        70.0 * (n0 + n1 + n2)
    }
}

/// 26.3 `minecraft:end_outer_islands` height (EndIslandFunction getHeightValue).
/// Unlike 1.21/26.2, the 26.3 function no longer includes the main island:
/// `doffs` starts at -100.0F and only outer islands contribute.
pub fn end_outer_height(noise: &SimplexNoise, section_x: i32, section_z: i32) -> f32 {
    let chunk_x = section_x / 2;
    let chunk_z = section_z / 2;
    let sub_x = section_x % 2;
    let sub_z = section_z % 2;
    let mut doffs: f32 = -100.0;
    let threshold = -0.9f32 as f64;

    let mut xo = -12i32;
    while xo <= 12 {
        let mut zo = -12i32;
        while zo <= 12 {
            let total_x = (chunk_x + xo) as i64;
            let total_z = (chunk_z + zo) as i64;
            if total_x * total_x + total_z * total_z > 4096
                && noise.get_value(total_x as f64, total_z as f64) < threshold
            {
                let ax = (total_x as f32).abs();
                let az = (total_z as f32).abs();
                let island_size = (ax * 3439.0f32 + az * 147.0f32) % 13.0f32 + 9.0f32;
                let xd = (sub_x - xo * 2) as f32;
                let zd = (sub_z - zo * 2) as f32;
                let new_doffs =
                    100.0f32 - (xd * xd + zd * zd).sqrt() * island_size;
                let clamped = new_doffs.max(-100.0f32).min(80.0f32);
                if clamped > doffs {
                    doffs = clamped;
                }
            }
            zo += 1;
        }
        xo += 1;
    }
    doffs
}

/// 26.3 `minecraft:end_outer_islands` density sample at block coords:
/// blockX / 8, blockZ / 8 (Java truncating division) -> (height - 8) / 128.
#[inline(always)]
pub fn end_outer_density(noise: &SimplexNoise, block_x: i32, block_z: i32) -> f32 {
    let h = end_outer_height(noise, block_x / 8, block_z / 8);
    (h - 8.0f32) / 128.0f32
}
