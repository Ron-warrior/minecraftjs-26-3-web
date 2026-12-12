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

export function loadBiomeParameters263(data) {
  return new BiomeSource263(data);
}
