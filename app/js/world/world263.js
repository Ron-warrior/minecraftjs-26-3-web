// world263.js — native 26.3 live-world chunk map.
//
// Chunk263 owns one column; this owns the columns and converts world
// coordinates to chunk/local coordinates (including negative X/Z, where `>> 4`
// and `& 15` are correct only because both are arithmetic on integers:
// Math.floor(x / 16) is used for the chunk index to keep it obvious).
//
// The 1.8 World remains untouched and still drives the current renderer/local
// server. This is the store the native simulation/renderer path will use.
//
// States and biomes are native 26.3 ids (0..35722 / 0..66). Unloaded columns
// read as air (0) and biome 1; setState/setBiome create a column by default.

import { Chunk263, MIN_Y, WORLD_HEIGHT } from './chunk263.js';

const key = (cx, cz) => cx + ',' + cz;

export class World263 {
  constructor(opts = {}) {
    this.chunks = new Map();
    this.airStates = opts.airStates || null;
    this.autoCreate = opts.autoCreate !== false;
    this.minY = MIN_Y;
    this.maxY = MIN_Y + WORLD_HEIGHT - 1;
  }

  chunkX(x) { return Math.floor(x / 16); }
  chunkZ(z) { return Math.floor(z / 16); }

  setChunk(chunk) {
    if (!(chunk instanceof Chunk263)) throw new Error('World263.setChunk expects a Chunk263');
    this.chunks.set(key(chunk.x, chunk.z), chunk);
    return chunk;
  }

  getChunk(cx, cz) { return this.chunks.get(key(cx, cz)) || null; }
  hasChunk(cx, cz) { return this.chunks.has(key(cx, cz)); }
  getChunkAt(x, z) { return this.getChunk(this.chunkX(x), this.chunkZ(z)); }
  removeChunk(cx, cz) { return this.chunks.delete(key(cx, cz)); }
  get chunkCount() { return this.chunks.size; }

  *chunksInOrder() {
    for (const c of this.chunks.values()) yield c;
  }

  getState(x, y, z) {
    if (y < MIN_Y || y >= MIN_Y + WORLD_HEIGHT) return 0;
    const c = this.getChunkAt(x, z);
    return c ? c.getState(x, y, z) : 0;
  }

  setState(x, y, z, state) {
    if (y < MIN_Y || y >= MIN_Y + WORLD_HEIGHT) return 0;
    let c = this.getChunkAt(x, z);
    if (!c) {
      if (!this.autoCreate) return 0;
      c = new Chunk263(this.chunkX(x), this.chunkZ(z), { airStates: this.airStates });
      this.setChunk(c);
    }
    return c.setState(x, y, z, state);
  }

  getBiome(x, y, z) {
    if (y < MIN_Y || y >= MIN_Y + WORLD_HEIGHT) return 1;
    const c = this.getChunkAt(x, z);
    return c ? c.getBiome(x, y, z) : 1;
  }

  setBiome(x, y, z, id) {
    if (y < MIN_Y || y >= MIN_Y + WORLD_HEIGHT) return;
    let c = this.getChunkAt(x, z);
    if (!c) {
      if (!this.autoCreate) return;
      c = new Chunk263(this.chunkX(x), this.chunkZ(z), { airStates: this.airStates });
      this.setChunk(c);
    }
    c.setBiome(x, y, z, id);
  }

  getBlockEntities(x, z) {
    return this.getChunkAt(x, z)?.blockEntities || [];
  }
}

export default World263;
