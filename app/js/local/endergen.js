// End dimension generator: vanilla-1.8-shaped main island. End stone disc
// with a rim falloff, 10 obsidian pillars in a ring (topped flat, iron
// bars + crystal handled by the dragon rung), and a bedrock exit fountain
// near the center. API mirrors worldgen.js: createEndGenerator(seed) ->
// { genChunk(cx,cz) } with { sections, biomes } (biome 9 = sky/end).
const st = (id, meta = 0) => (id << 4) | meta;
const AIR = 0, ENDSTONE = 121, OBSIDIAN = 49, BEDROCK = 7;

export function createEndGenerator(seed) {
  const R = 44; // island radius
  const pillars = [];
  {
    let r = seed >>> 0 || 1;
    const rnd = () => (r = (Math.imul(r, 1664525) + 1013904223) >>> 0) / 4294967296;
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2 + rnd() * 0.3;
      const d = 14 + Math.floor(rnd() * 26);
      const h = 6 + Math.floor(rnd() * 18);
      pillars.push({ x: Math.round(Math.cos(a) * d), z: Math.round(Math.sin(a) * d), h });
    }
  }
  function genChunk(cx, cz) {
    const secs = new Array(16).fill(null);
    const set = (x, y, z, s2) => {
      let s = secs[y >> 4];
      if (!s) { if ((s2 >> 4) === 0) return; s = secs[y >> 4] = new Uint16Array(4096); }
      s[((y & 15) << 8) | ((z & 15) << 4) | (x & 15)] = s2;
    };
    for (let lx = 0; lx < 16; lx++) for (let lz = 0; lz < 16; lz++) {
      const x = cx * 16 + lx, z = cz * 16 + lz;
      const d = Math.hypot(x, z);
      if (d < R + 6) {
        // island top ~y62 with noisy rim falloff
        const wob = ((x * 31 + z * 17 + seed) % 7 + 7) % 7 - 3;
        const top = d < R ? 62 : 62 - Math.floor((d - R + wob) * 2.5);
        for (let y = 40; y <= top; y++) set(x, y, z, st(ENDSTONE));
        if (d < R && top >= 40) set(x, top, z, st(ENDSTONE));
      }
      for (const p of pillars) {
        const dx = x - p.x, dz = z - p.z;
        if (dx >= -1 && dx <= 1 && dz >= -1 && dz <= 1 && d < R) {
          for (let y = 62; y < 62 + p.h; y++) set(x, y, z, st(OBSIDIAN));
        }
      }
      // exit fountain: bedrock pillar + bowl near center, exit portal in it
      if (Math.abs(x - 2) + Math.abs(z - 2) <= 4 && d < R) {
        set(x, 63, z, st(BEDROCK));
        if (Math.abs(x - 2) <= 1 && Math.abs(z - 2) <= 1 && !(x === 2 && z === 2)) set(x, 64, z, st(BEDROCK));
        if (x === 2 && z === 2) set(x, 64, z, st(119));
      }
      // entry platform (vanilla spawns arrivals away from the island)
      if (Math.abs(x - 100) <= 2 && Math.abs(z) <= 2) {
        set(x, 48, z, st(OBSIDIAN));
        for (let y = 49; y <= 51; y++) set(x, y, z, st(AIR));
      }
    }
    return { sections: secs, biomes: new Uint8Array(256).fill(9) }; // 9 = sky
  }
  return { genChunk, seed, pillars };
}
