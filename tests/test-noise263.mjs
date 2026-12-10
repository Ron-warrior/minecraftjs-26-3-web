// Bit-exact gate: native 26.3 noise vs a dump from the real 26.3 jar.
// Run: node tests/test-noise263.mjs [oracle.json]
import fs from 'node:fs';
import path from 'node:path';
import { Xoroshiro263, NormalNoise263, NOISE_CONSTANTS } from '../app/js/local/vanilla26/noise263.js';

const oraclePaths = process.argv.slice(2);
if (!oraclePaths.length) oraclePaths.push('tests/fixtures/263-data/noise42.json');
const root = path.resolve('tests/fixtures/263-data/data/minecraft/worldgen/noise');

let checks = 0, failed = 0;
const fails = [];
function eq(label, got, want) {
  checks++;
  if (got !== want) { failed++; if (fails.length < 20) fails.push(`${label}: got ${got} want ${want}`); }
}

for (const oraclePath of oraclePaths) {
const oracle = JSON.parse(fs.readFileSync(oraclePath, 'utf8'));

// --- RNG core ---
{
  const r = Xoroshiro263.fromSeed(oracle.seed);
  oracle.rng.longs.forEach((v, i) => eq(`nextLong[${i}]`, r.nextLong().toString(), v));
  oracle.rng.doubles.forEach((bits, i) => {
    const d = r.nextDouble();
    const b = new DataView(new ArrayBuffer(8));
    b.setFloat64(0, d);
    eq(`nextDouble[${i}]`, b.getBigInt64(0).toString(), bits);
  });
  oracle.rng.ints256.forEach((v, i) => eq(`nextInt(256)[${i}]`, r.nextIntBound(256), v));

  const r2 = Xoroshiro263.fromSeed(oracle.seed);
  const f1 = r2.forkPositional();
  const f2 = r2.forkPositional();
  const h = Xoroshiro263.fromHashOf(f1, 'octave_-9');
  oracle.rng.hashOctave.forEach((v, i) => eq(`hashOctave[${i}]`, h.nextLong().toString(), v));
  const h2 = Xoroshiro263.fromHashOf(f2, 'octave_-9');
  oracle.rng.hashOctave2.forEach((v, i) => eq(`hashOctave2[${i}]`, h2.nextLong().toString(), v));
}

// --- Gradient noise values ---
const XZ = [-33554432.25, -16777216, -12345.5, 0.0, 0.5, 13.7, 16777211.75, 33554432.25];
const Y = [-64, -40, -17.5, 0, 1.25, 64, 128, 32000000.5];
const floatBits = new Float32Array(1), intBits = new Int32Array(floatBits.buffer);

for (const [name, want] of Object.entries(oracle.noises)) {
  const params = JSON.parse(fs.readFileSync(path.join(root, name + '.json'), 'utf8'));
  const nn = new NormalNoise263(params);
  const noise = nn.create(Xoroshiro263.fromSeed(oracle.seed));
  let i = 0;
  for (const x of XZ) for (const y of Y) for (const z of XZ) {
    floatBits[0] = noise.get(x, y, z);
    eq(`seed${oracle.seed} ${name}(${x},${y},${z})`, intBits[0], want[i++]);
  }
}
}

console.log(`noise263: ${checks} checks, ${failed} failed`);
if (fails.length) console.log(fails.join('\n'));
process.exit(failed ? 1 : 0);
