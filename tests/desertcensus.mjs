// Census desert flora tops near player. Run: page_eval {path:"tests/desertcensus.mjs"}
const sv = window.game.localServer;
const px = Math.floor(sv.pos.x / 16), pz = Math.floor(sv.pos.z / 16);
let desertCols = 0, deadbush = 0, cactus = 0, grass = 0;
const R = 10;
for (let dx = -R; dx <= R; dx++) {
  for (let dz = -R; dz <= R; dz++) {
    const c = sv.chunks.get(sv.dim + ':' + (px + dx) + ',' + (pz + dz));
    if (!c || !c.secs || !c.biomes) continue;
    for (let lz = 0; lz < 16; lz++) {
      for (let lx = 0; lx < 16; lx++) {
        if (c.biomes[(lz << 4) | lx] !== 2) continue;
        desertCols++;
        for (let y = 255; y > 0; y--) {
          const sec = c.secs[y >> 4];
          const st = sec ? sec[((y & 15) << 8) | (lz << 4) | lx] : 0;
          if ((st >> 4) === 0) continue;
          const id = st >> 4;
          if (id === 32) deadbush++;
          else if (id === 81) cactus++;
          else if (id === 31) grass++;
          break;
        }
      }
    }
  }
}
return { desertCols, deadbush, cactus, grass };
