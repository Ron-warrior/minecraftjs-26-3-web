// Vanilla 1.8.9 seed pipeline for the GenLayer biome stack.
//
// Ported from cubiomes rng.h (which mirrors java.util.Random and
// GenLayer's initWorldGenSeed/initChunkSeed exactly). All values are
// unsigned 64-bit — BigInt with explicit 2^64 masking, since JS Numbers
// cannot hold them. Negative int coords wrap via & M64 (same bit pattern
// as C's int->uint64 conversion).
//
// Verification plan: hand-computed vectors below live in the G1 harness
// (page_eval). G2 gates (fully vanilla-fixed 1.8 stack, proven by compiling
// external/remote vanilla-gen notes (b10.c) on Compiler Explorer, mc=11): getRef bits6 =
// 0x2ee07b66, bits10 = 0x70f9ac07 (with biome 161: vanilla 1.8 slot 161 is
// filled by megaTaiga.createMutatedBiome(161); see genlayer.js note).
// History: stale-salt stack gated 0xbc75e996/0xb3363967 (VOID — hills salts
// were 0,0 not 1000,1001); no-161 stack gated 0x33ff6ff2/0x44e25bac
// (VOID — BiomeGenBase.java:615 missed). See external/remote vanilla-gen notes (gates-F3.json).

import { mcrsSync } from '../../../mcrs/loader.js';

const M64 = (1n << 64n) - 1n;
const I63 = 1n << 63n;

// reinterpret unsigned bits as signed (C (int64) cast)
export function asI64(u) {
  u &= M64;
  return u >= I63 ? u - (1n << 64n) : u;
}

// mcStepSeed: cs = s*(s*A + B) + salt, all mod 2^64
export function stepSeed(s, salt) {
  try {
    const m = mcrsSync();
    if (m && m.impl === 'wasm') return BigInt.asUintN(64, m.seedStep(s, salt));
  } catch {}
  s &= M64; salt &= M64;
  return (s * (((s * 6364136223846793005n + 1442695040888963407n) & M64)) + salt) & M64;
}

// mcFirstInt: ((int64)s >> 24) % mod, corrected to [0, mod)
export function firstInt(s, mod) {
  try {
    const mc = mcrsSync();
    if (mc && mc.impl === 'wasm') return mc.seedFirstInt(s, mod);
  } catch {}
  const mm = BigInt(mod);
  let v = (asI64(s) >> 24n) % mm;
  if (v < 0n) v += mm;
  return Number(v);
}

// mcFirstIsZero: 1 when firstInt would be 0 (C returns int)
export function firstIsZero(s, mod) {
  try {
    const mc = mcrsSync();
    if (mc && mc.impl === 'wasm') return mc.seedFirstIsZero(s, mod);
  } catch {}
  return firstInt(s, mod) === 0 ? 1 : 0;
}

// getChunkSeed: per-cell seed from a layer's startSeed
export function chunkSeed(ss, x, z) {
  try {
    const mc = mcrsSync();
    if (mc && mc.impl === 'wasm') return BigInt.asUintN(64, mc.seedChunk(ss, x, z));
  } catch {}
  let cs = (ss + BigInt(x)) & M64;
  cs = stepSeed(cs, BigInt(z));
  cs = stepSeed(cs, BigInt(x));
  cs = stepSeed(cs, BigInt(z));
  return cs;
}

// getLayerSalt: layerSalt from the setup salt base (S column);
// salt base 0 stays 0 (no 1.8 layer uses base 0; hills-branch zooms
// are 1000/1001 in vanilla 1.8)
export function layerSaltFromBase(saltbase) {
  try {
    const mc = mcrsSync();
    if (mc && mc.impl === 'wasm') return BigInt.asUintN(64, mc.seedLayerSalt(saltbase));
  } catch {}
  const b = BigInt(saltbase);
  if (b === 0n) return 0n;
  const ls = stepSeed(b, b);
  return stepSeed(stepSeed(ls, b), b);
}

// startSalt/startSeed from worldSeed + layerSalt (setLayerSeed)
export function startSaltFor(worldSeed, ls) {
  try {
    const mc = mcrsSync();
    if (mc && mc.impl === 'wasm') return BigInt.asUintN(64, mc.seedStartSalt(worldSeed, ls));
  } catch {}
  let st = BigInt(worldSeed) & M64;
  st = stepSeed(st, ls);
  st = stepSeed(st, ls);
  st = stepSeed(st, ls);
  return st;
}

export function startSeedFor(worldSeed, ls) {
  try {
    const mc = mcrsSync();
    if (mc && mc.impl === 'wasm') return BigInt.asUintN(64, mc.seedStartSeed(worldSeed, ls));
  } catch {}
  return stepSeed(startSaltFor(worldSeed, ls), 0n);
}

// one call: salt base + world seed -> { st, ss } for a layer
export function layerSeeds(worldSeed, saltbase) {
  const ls = layerSaltFromBase(saltbase);
  if (ls === 0n) return { st: 0n, ss: 0n, ls: 0n };
  const st = startSaltFor(worldSeed, ls);
  return { st, ss: stepSeed(st, 0n), ls };
}
