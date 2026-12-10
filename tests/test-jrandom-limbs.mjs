// Compare a 24-bit two-limb java.util.Random with the current 16-bit
// three-limb implementation: bit-exactness over millions of draws + speed.
import { JavaRandom } from '../app/js/util/jrandom.js';

const MULT = 0x5DEECE66Dn;
const MASK = (1n << 48n) - 1n;
const M0 = 0xECE66D; // MULT & 0xFFFFFF
const M1 = 0x5DE;    // MULT >>> 24
const P24 = 16777216;
const P48 = 281474976710656;
const POW = new Float64Array(48);
for (let i = 0; i < 48; i++) POW[i] = 2 ** i;

class JavaRandom2 {
  constructor(seed = 0) { this.setSeed(seed); }
  setSeed(seed) {
    const s48 = Number((BigInt.asIntN(64, BigInt(seed)) ^ MULT) & MASK);
    this.a = Math.floor(s48 / P24);
    this.b = s48 % P24;
  }
  next(bits) {
    const a = this.a, b = this.b;
    const t = a * M0 + b * M1;
    const lo = t % P24;
    let r = b * M0 + lo * P24 + 11;
    r %= P48;
    this.a = Math.floor(r / P24);
    this.b = r % P24;
    const v = Math.floor(r / POW[48 - bits]);
    if (bits === 32) return v >= 2147483648 ? v - 4294967296 : v;
    return v;
  }
  nextInt(bound) {
    if (bound === undefined) return this.next(32);
    if ((bound & -bound) === bound) return this.next(31) >>> (31 - (31 - Math.clz32(bound)));
    let bits, val;
    do { bits = this.next(31); val = bits % bound; } while (bits - val + (bound - 1) < 0);
    return val;
  }
  nextFloat() { return this.next(24) / (1 << 24); }
  nextBoolean() { return this.next(1) !== 0; }
  nextDouble() { return ((this.next(26) * 134217728) + this.next(27)) / 9007199254740992; }
}

let fails = 0;
const seeds = [0, 1, -1, 42, 123456789, -987654321];
for (const seed of seeds) {
  const a = new JavaRandom(seed), b = new JavaRandom2(seed);
  for (let i = 0; i < 300000; i++) {
    const bits = 1 + (i % 32);
    const x = a.next(bits), y = b.next(bits);
    if (x !== y) { if (fails++ < 3) console.log('next mismatch', seed, i, bits, x, y); }
  }
  for (const bound of [2, 3, 5, 16, 17, 1000, 2147483647]) {
    const a2 = new JavaRandom(seed), b2 = new JavaRandom2(seed);
    for (let i = 0; i < 100000; i++) {
      const x = a2.nextInt(bound), y = b2.nextInt(bound);
      if (x !== y && fails++ < 6) console.log('nextInt mismatch', seed, bound, i, x, y);
    }
  }
  {
    const a3 = new JavaRandom(seed), b3 = new JavaRandom2(seed);
    for (let i = 0; i < 200000; i++) {
      const x = a3.nextDouble(), y = b3.nextDouble();
      if (x !== y && fails++ < 9) console.log('nextDouble mismatch', seed, i, x, y);
      const f = a3.nextFloat(), g = b3.nextFloat();
      if (f !== g && fails++ < 12) console.log('nextFloat mismatch', seed, i, f, g);
    }
  }
}
console.log(fails === 0 ? 'EXACT: all draws match' : `FAIL: ${fails} mismatches`);

function bench(Ctor, name) {
  const r = new Ctor(42);
  let acc = 0;
  const t0 = performance.now();
  for (let i = 0; i < 20000000; i++) acc += r.nextInt(31);
  const t1 = performance.now();
  for (let i = 0; i < 5000000; i++) acc += r.nextInt(1000);
  const t2 = performance.now();
  for (let i = 0; i < 5000000; i++) acc += r.nextInt(16);
  const t3 = performance.now();
  console.log(name, { nextInt31: Math.round(t1 - t0), nextInt1000: Math.round(t2 - t1), nextInt16: Math.round(t3 - t2), acc: acc | 0 });
}
bench(JavaRandom, 'three-limb');
bench(JavaRandom2, 'two-limb  ');
