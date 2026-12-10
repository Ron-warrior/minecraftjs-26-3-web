// Flora-on-sand check: scan loaded desert-biome columns for flora that
// vanilla forbids on sand (tallgrass 31, flowers 37/38, mushrooms 39/40).
// Deadbush 32 / cactus 81 / reeds 83 on sand are vanilla-valid (excluded).
// Run: page_eval {path:"tests/floracheck.mjs"}
const g = window.game;
if (!g.inWorld) return { error: 'not in world' };
const sv = g.localServer;
const px = Math.floor(sv.pos.x / 16), pz = Math.floor(sv.pos.z / 16);
const BAD = new Set([31, 37, 38, 39, 40]);
let desertCols = 0, bad = 0;
const examples = [];
const R = 10;
for (let dx = -R; dx <= R; dx++) for (let dz = -R; dz <= R; dz++) {
  const c = sv.chunks.get(sv.dim + ':' + (px + dx) + ',' + (pz + dz));
  if (!c || !c.secs || !c.biomes) continue;
  for (let lz = 0; lz < 16; lz++) for (let lx = 0; lx < 16; lx++) {
    if (c.biomes[(lz << 4) | lx] !== 2) continue;
    desertCols++;
    const wx = (px + dx) * 16 + lx, wz = (pz + dz) * 16 + lz;
    for (let y = 255; y > 0; y--) {
      const sec = c.secs[y >> 4];
      const st = sec ? sec[((y & 15) << 8) | (lz << 4) | lx] : 0;
      if ((st >> 4) === 0) continue;
      const id = st >> 4;
      if (BAD.has(id)) {
        const belowSec = c.secs[(y - 1) >> 4];
        const below = belowSec ? (belowSec[(((y - 1) & 15) << 8) | (lz << 4) | lx] >> 4) : -1;
        if (below === 12) { bad++; if (examples.length < 10) examples.push({ id, x: wx, y, z: wz }); }
      }
      break;
    }
  }
}
return { desertCols, bad, examples };
