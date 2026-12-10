const d = window.game.device;
const { FORMAT } = await import('/js/gfx/device.js');
const fmt = FORMAT.terrain; // 20-byte packed stride; content irrelevant, bytes counted
const out = { api: d.name };
for (const kb of [64, 256, 1024]) {
  const verts = new Float32Array((kb * 1024 / 4) | 0);
  for (let i = 0; i < verts.length; i += 4096) verts[i] = i;
  const mesh = d.createMesh(fmt, verts, { quads: true });
  const ts = [];
  for (let i = 0; i < 30; i++) {
    verts[0] = i;
    const t = performance.now();
    d.updateMesh(mesh, verts, { quads: true });
    ts.push(performance.now() - t);
  }
  d.destroyMesh(mesh);
  ts.sort((a, b) => a - b);
  out[kb + 'kB'] = +ts[15].toFixed(3);
}
return out;
