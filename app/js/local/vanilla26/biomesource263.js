// vanilla26/biomesource263.js — 26.3 multi-noise biome selection.
//
// 26.3 samples six climate densities (temperature, vegetation, continents,
// erosion, depth, ridges), quantizes each to 1/10000, and picks the parameter
// point with the smallest squared distance (plus parameter offset). The table
// for the built-in overworld preset is dumped from the jar at build time into
// `tests/fixtures/263-data/biome-parameters.json`; the runtime version can rebuild it
// from jar classes, but the selection math here is the product code.

export function quantizeClimate263(v) {
  // Java: (long)(float * 10000.0F) — truncation toward zero.
  return Math.trunc(v * 10000);
}

function distance263(min, max, v) {
  if (v > max) return v - max;
  if (v < min) return min - v;
  return 0;
}

import { getBiome263ByName } from '../../modules/shared.js';

export class BiomeSource263 {
  // parameters: Array<[name, tMin,tMax, hMin,hMax, cMin,cMax, eMin,eMax,
  //                    dMin,dMax, wMin,wMax, offset]>
  constructor(parameters) {
    this.parameters = parameters;
    this.names = parameters.map((p) => p[0]);
    this.ids = new Map();
    for (let i = 0; i < this.names.length; i++) if (!this.ids.has(this.names[i])) this.ids.set(this.names[i], i);
    // ~7,600 parameter rows: flatten the bounds so the per-cell search walks
    // typed arrays instead of 7,600 nested JS arrays.
    const n = parameters.length;
    this.bounds = new Int32Array(n * 12);
    this.offsets = new Float64Array(n);
    for (let i = 0, k = 0; i < n; i++, k += 12) {
      const p = parameters[i];
      for (let j = 0; j < 12; j++) this.bounds[k + j] = p[j + 1] | 0;
      this.offsets[i] = +p[13] || 0;
    }
    // The selection depends only on the six quantized climate values, so a
    // region repeats the same tuples thousands of times. Measured: this search
    // was 30% of a decorated chunk's time; the cache removes almost all of it.
    this.cache = new Map();
  }

  // climate: {temperature,humidity,continentalness,erosion,depth,weirdness}
  // each a float sampled at (x,y,z).
  find(climate) {
    const t = quantizeClimate263(climate.temperature);
    const h = quantizeClimate263(climate.humidity);
    const c = quantizeClimate263(climate.continentalness);
    const e = quantizeClimate263(climate.erosion);
    const d = quantizeClimate263(climate.depth);
    const w = quantizeClimate263(climate.weirdness);
    const key = t + ',' + h + ',' + c + ',' + e + ',' + d + ',' + w;
    const hit = this.cache.get(key);
    if (hit !== undefined) return hit;
    let best = Infinity, bestName = null;
    const b = this.bounds, off = this.offsets, names = this.names, n = names.length;
    for (let i = 0, k = 0; i < n; i++, k += 12) {
      let tMin = b[k], tMax = b[k + 1];
      let dt = t > tMax ? t - tMax : t < tMin ? tMin - t : 0;
      let hMin = b[k + 2], hMax = b[k + 3];
      let dh = h > hMax ? h - hMax : h < hMin ? hMin - h : 0;
      let cMin = b[k + 4], cMax = b[k + 5];
      let dc = c > cMax ? c - cMax : c < cMin ? cMin - c : 0;
      let eMin = b[k + 6], eMax = b[k + 7];
      let de = e > eMax ? e - eMax : e < eMin ? eMin - e : 0;
      let dMin = b[k + 8], dMax = b[k + 9];
      let dd = d > dMax ? d - dMax : d < dMin ? dMin - d : 0;
      let wMin = b[k + 10], wMax = b[k + 11];
      let dw = w > wMax ? w - wMax : w < wMin ? wMin - w : 0;
      const o = off[i];
      // Branch-and-bound: the fit only grows, so stop as soon as the partial
      // sum cannot beat the best match (most rows exit after one or two axes).
      let fit = dt * dt + dh * dh;
      if (fit < best) {
        fit += dc * dc + de * de;
        if (fit < best) {
          fit += dd * dd + dw * dw + o * o;
          if (fit < best) {
            best = fit;
            bestName = names[i];
            if (best === 0) break;
          }
        }
      }
    }
    this.cache.set(key, bestName);
    if (this.cache.size > 30000) this.cache.clear();
    return bestName;
  }

  sample(sampler) {
    return this.find({
      temperature: sampler.temperature,
      humidity: sampler.humidity,
      continentalness: sampler.continentalness,
      erosion: sampler.erosion,
      depth: sampler.depth,
      weirdness: sampler.weirdness,
    });
  }

  // Parameter entries name biomes with their registry key; chunk biome storage
  // uses the numeric registry id, not the parameter-list index.
  idFor(name) { return getBiome263ByName(name)?.id ?? -1; }
}

/**
 * Exact fast nearest-row lookup for the shipped overworld biome parameters.
 *
 * All shipped parameter rows have offset 0 and axis-aligned bounds drawn from
 * a small set of endpoints per climate axis. The depth=0 and depth=10000
 * groups partition the other five axes into 5D boxes (29,400 of 31,500 bins,
 * no overlaps); a 5D bin table gives the two containing rows directly and only
 * the 4 cave/deep rows need a full distance check. Any unusual table (nonzero
 * offsets, overlaps, uncovered bins, axis endpoint hits) falls back to the
 * exact linear scan, so this stays byte-identical to BiomeSource263.find.
 */
export function createFastBiomeLookup263(biomeSource) {
  const params = biomeSource.parameters || [];
  const n = params.length;
  const bounds = new Float64Array(n * 12);
  const offsets = new Float64Array(n);
  let offsetsZero = true;
  for (let i = 0; i < n; i++) {
    const p = params[i];
    for (let j = 0; j < 12; j++) bounds[i * 12 + j] = p[j + 1] | 0;
    const o = +p[13] || 0;
    offsets[i] = o;
    if (o !== 0) offsetsZero = false;
  }
  const dims = [0, 1, 2, 3, 5]; // t, h, c, e and weirdness; depth is handled separately
  const eps = dims.map((d) => {
    const s = new Set();
    for (let i = 0; i < n; i++) {
      s.add(bounds[i * 12 + d * 2]);
      s.add(bounds[i * 12 + d * 2 + 1]);
    }
    return [...s].sort((a, b) => a - b);
  });
  const nB = eps.map((a) => a.length - 1);
  const strides = [
    nB[1] * nB[2] * nB[3] * nB[4],
    nB[2] * nB[3] * nB[4],
    nB[3] * nB[4],
    nB[4],
    1,
  ];
  const binIdx = eps.map((a) => new Map(a.map((v, i) => [v, i])));
  let built = false, enabled = offsetsZero;
  let table0 = null, table1 = null, special = [];

  function build() {
    built = true;
    if (!enabled) return;
    const D5 = nB[0] * nB[1] * nB[2] * nB[3] * nB[4];
    table0 = new Int32Array(D5);
    table1 = new Int32Array(D5);
    special = [];
    for (let i = 0; i < n; i++) {
      const b = i * 12;
      const dLo = bounds[b + 8], dHi = bounds[b + 9];
      let tb = null;
      if (dLo === 0 && dHi === 0) tb = table0;
      else if (dLo === 10000 && dHi === 10000) tb = table1;
      else { special.push(i); continue; }
      const lo = [0, 0, 0, 0, 0], hi = [0, 0, 0, 0, 0];
      let aligned = true;
      for (let k = 0; k < 5; k++) {
        const d = dims[k];
        const a = binIdx[k].get(bounds[b + d * 2]);
        const z = binIdx[k].get(bounds[b + d * 2 + 1]);
        if (a === undefined || z === undefined || z <= a) { aligned = false; break; }
        lo[k] = a; hi[k] = z - 1;
      }
      if (!aligned) { enabled = false; return; }
      for (let a = lo[0]; a <= hi[0]; a++) {
        for (let c = lo[1]; c <= hi[1]; c++) {
          for (let e = lo[2]; e <= hi[2]; e++) {
            for (let g = lo[3]; g <= hi[3]; g++) {
              for (let w = lo[4]; w <= hi[4]; w++) {
                const id = a * strides[0] + c * strides[1] + e * strides[2] + g * strides[3] + w;
                if (tb[id] !== 0 && tb[id] !== i + 1) { enabled = false; return; }
                tb[id] = i + 1;
              }
            }
          }
        }
      }
    }
  }

  // -1 means an exact interior endpoint (rare) or invalid; caller scans linearly.
  function binOf(k, v) {
    const a = eps[k];
    if (v <= a[0]) return 0;
    const last = a.length - 1;
    if (v >= a[last]) return last - 1;
    let lo = 0, hi = last;
    while (lo < hi - 1) {
      const m = (lo + hi) >> 1;
      if (a[m] <= v) lo = m; else hi = m;
    }
    if (v === a[lo] || v === a[hi]) return -1;
    return lo;
  }

  function fitRow(i, q0, q1, q2, q3, q4, q5) {
    const b = i * 12;
    let dt = 0, dh = 0, dc = 0, de = 0, dd = 0, dw = 0;
    if (q0 < bounds[b]) dt = bounds[b] - q0; else if (q0 > bounds[b + 1]) dt = q0 - bounds[b + 1];
    if (q1 < bounds[b + 2]) dh = bounds[b + 2] - q1; else if (q1 > bounds[b + 3]) dh = q1 - bounds[b + 3];
    if (q2 < bounds[b + 4]) dc = bounds[b + 4] - q2; else if (q2 > bounds[b + 5]) dc = q2 - bounds[b + 5];
    if (q3 < bounds[b + 6]) de = bounds[b + 6] - q3; else if (q3 > bounds[b + 7]) de = q3 - bounds[b + 7];
    if (q4 < bounds[b + 8]) dd = bounds[b + 8] - q4; else if (q4 > bounds[b + 9]) dd = q4 - bounds[b + 9];
    if (q5 < bounds[b + 10]) dw = bounds[b + 10] - q5; else if (q5 > bounds[b + 11]) dw = q5 - bounds[b + 11];
    const o = offsets[i];
    return dt * dt + dh * dh + dc * dc + de * de + dd * dd + dw * dw + o * o;
  }

  function linearIndex(q0, q1, q2, q3, q4, q5) {
    let best = Infinity, bestIdx = -1;
    for (let i = 0; i < n; i++) {
      const f = fitRow(i, q0, q1, q2, q3, q4, q5);
      if (f < best) { best = f; bestIdx = i; }
    }
    return bestIdx;
  }

  function findIndex(q0, q1, q2, q3, q4, q5) {
    if (!built) build();
    if (!enabled) return linearIndex(q0, q1, q2, q3, q4, q5);
    const b0 = binOf(0, q0), b1 = binOf(1, q1), b2 = binOf(2, q2), b3 = binOf(3, q3), b4 = binOf(4, q5);
    if ((b0 | b1 | b2 | b3 | b4) < 0) return linearIndex(q0, q1, q2, q3, q4, q5);
    const id = b0 * strides[0] + b1 * strides[1] + b2 * strides[2] + b3 * strides[3] + b4;
    const r0 = table0[id] - 1, r1 = table1[id] - 1;
    if (r0 < 0 && r1 < 0) return linearIndex(q0, q1, q2, q3, q4, q5);
    let best = Infinity, bestIdx = -1;
    if (r0 >= 0) {
      const d0 = q4; // table0 rows have depth [0, 0]
      best = d0 * d0; bestIdx = r0;
    }
    if (r1 >= 0) {
      const d1 = q4 < 10000 ? 10000 - q4 : q4 - 10000; // table1 rows have depth [10000, 10000]
      const f = d1 * d1;
      if (f < best || (f === best && r1 < bestIdx)) { best = f; bestIdx = r1; }
    }
    for (let k = 0; k < special.length; k++) {
      const ri = special[k];
      const f = fitRow(ri, q0, q1, q2, q3, q4, q5);
      if (f < best || (f === best && ri < bestIdx)) { best = f; bestIdx = ri; }
    }
    return bestIdx;
  }

  /** Fill out[c] with rowBiomeIds[findIndex(climate cell c)] from a 6-float-per-cell grid. */
  function fillSquare(climate, out, rowBiomeIds) {
    if (!built) build();
    if (!enabled) return false;
    const cells = out.length;
    if (climate.length < cells * 6) return false;
    for (let c = 0, s = 0; c < cells; c++, s += 6) {
      const q0 = Math.trunc(climate[s] * 10000);
      const q1 = Math.trunc(climate[s + 1] * 10000);
      const q2 = Math.trunc(climate[s + 2] * 10000);
      const q3 = Math.trunc(climate[s + 3] * 10000);
      const q4 = Math.trunc(climate[s + 4] * 10000);
      const q5 = Math.trunc(climate[s + 5] * 10000);
      const idx = findIndex(q0, q1, q2, q3, q4, q5);
      out[c] = rowBiomeIds ? rowBiomeIds[idx] : idx;
    }
    return true;
  }

  return {
    get ready() { if (!built) build(); return enabled; },
    findIndex,
    fillSquare,
  };
}

export function loadBiomeParameters263(data) {
  return new BiomeSource263(data);
}
