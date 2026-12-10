const g = window.game;
g.settings.renderDistance = 12;
g.renderer.renderDistance = 12;
try { g.touch.update = () => {}; } catch (e) {}
const pl = g.player;
pl.yaw = 0.6; pl.pitch = -0.1;
const R = g.renderer;
// settle until content matches the WebGPU run (~3200 sections) or deadline
const t0 = performance.now();
let last = -1, stable = 0, targetHit = false;
while (performance.now() - t0 < 300000) {
  await new Promise((r) => setTimeout(r, 1000));
  const n = R.sections ? R.sections.size : 0;
  if (n >= 3000) { targetHit = true; break; }
  if (n === last) { stable++; if (stable >= 10 && n > 200) break; } else stable = 0;
  last = n;
}
const settleMs = Math.round(performance.now() - t0);
const deltas = [];
await new Promise((done) => {
  let prev = performance.now(), frames = 0;
  const loop = (t) => { deltas.push(t - prev); prev = t; if (++frames < 600) requestAnimationFrame(loop); else done(); };
  requestAnimationFrame(loop);
});
deltas.sort((a, b) => a - b);
const pct = (p) => deltas[Math.min(deltas.length - 1, Math.floor(p * deltas.length))];
const p50 = pct(0.5), p95 = pct(0.95), p99 = pct(0.99);
return {
  api: g.device.name, settleMs, targetHit, sections: R.sections.size,
  visibleSections: R.visibleSections, frames: deltas.length,
  p50ms: +p50.toFixed(2), p95ms: +p95.toFixed(2), p99ms: +p99.toFixed(2),
  fps: +(1000 / p50).toFixed(1),
};
