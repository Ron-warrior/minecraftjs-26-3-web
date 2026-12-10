// SP worldgen headless test 1: determinism, seams, biomes, spawn, timing, round-trip.
import { createGenerator } from '../app/js/local/worldgen.js';
import { serializeChunk } from '../app/js/local/chunkio.js';
import { GEN_BIOMES, SEA } from '../app/js/local/biomes.js';
import { Chunk } from '../app/js/world/chunk.js';

export async function run() {
  const out = {};
  const g1 = createGenerator(123456789);
  const g2 = createGenerator(123456789);
  const t0 = performance.now();
  const c1 = g1.genChunk(0, 0);
  const t1 = performance.now();
  const c2 = g2.genChunk(0, 0);
  const s1 = serializeChunk(c1), s2 = serializeChunk(c2);
  out.genMs = Math.round((t1 - t0) * 10) / 10;
  out.detEqual = s1.data.length === s2.data.length && s1.data.every((v, i) => v === s2.data[i]);
  out.bitMap = s1.bitMap.toString(16);

  // neighbor continuity: max surface-height delta across the shared edge
  const hAt = (x, z) => {
    // read top solid from generated neighbors (pure check via heightAt)
    return g1.heightAt(x, z);
  };
  let maxD = 0;
  for (let z = 0; z < 16; z++) maxD = Math.max(maxD, Math.abs(hAt(15, z * 4) - hAt(16, z * 4)));
  out.edgeMaxDelta = Math.round(maxD * 100) / 100;

  // biome census over 128x128
  const seen = {};
  let unknown = 0, land = 0, ocean = 0;
  for (let x = -64; x < 64; x += 2) for (let z = -64; z < 64; z += 2) {
    const b = g1.biomeAt(x, z);
    seen[b] = (seen[b] || 0) + 1;
    if (!GEN_BIOMES[b]) unknown++;
    const h = g1.heightAt(x, z);
    if (h >= SEA) land++; else ocean++;
  }
  out.biomeCount = Object.keys(seen).length;
  out.biomes = Object.entries(seen).sort((a, b) => b[1] - a[1]).slice(0, 12).map(([k, v]) => k + ':' + v).join(',');
  out.unknown = unknown;
  out.landVsOcean = land + '/' + ocean;

  // spawn
  const sp = g1.findSpawn();
  out.spawn = [Math.round(sp.x), Math.round(sp.y), Math.round(sp.z)].join(',');
  out.spawnBiome = g1.biomeAt(Math.floor(sp.x), Math.floor(sp.z));

  // round-trip: parse serialized bytes with the real client Chunk
  const ch = new Chunk(0, 0, true);
  ch.load(s1.data, 0, s1.bitMap, true, true);
  const sx = Math.floor(sp.x) - 0, sz = Math.floor(sp.z) - 0;
  let top = -1;
  for (let y = 255; y > 0; y--) { if ((ch.getState(sx & 15, y, sz & 15) >> 4) !== 0) { top = y; break; } }
  out.roundTripTop = top + ':' + (ch.getState(sx & 15, top, sz & 15) >> 4);
  out.chunkBiome = ch.biomes[((sz & 15) << 4) | (sx & 15)];

  // timing: average of 4 more chunks
  const t2 = performance.now();
  g1.genChunk(2, -1); g1.genChunk(-3, 5); g1.genChunk(10, 10); g1.genChunk(-7, -7);
  out.avgGenMs = Math.round(((performance.now() - t2) / 4) * 10) / 10;
  return out;
}
