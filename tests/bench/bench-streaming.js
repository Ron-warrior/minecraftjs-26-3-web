const g = window.game;
g.settings.renderDistance = 12;
g.renderer.renderDistance = 12;
try { g.touch.update = () => {}; } catch (e) {}
const pl = g.player;
pl.yaw = 0.6; pl.pitch = -0.1;
// fixed short grace (mirrors the gl2 run's 6.7 s to first sample), then sample
// 600 frames straight through the streaming window — no settle wait
await new Promise((r) => setTimeout(r, 7000));
const sec0 = g.renderer.sections.size;
const deltas = [];
await new Promise((done) => {
  let prev = performance.now(), frames = 0;
  const loop = (t) => { deltas.push(t - prev); prev = t; if (++frames < 600) requestAnimationFrame(loop); else done(); };
  requestAnimationFrame(loop);
});
deltas.sort((a, b) => a - b);
const pct = (p) => deltas[Math.min(deltas.length - 1, Math.floor(p * deltas.length))];
const p50 = pct(0.5);
return {
  api: g.device.name, secStart: sec0, secEnd: g.renderer.sections.size,
  frames: deltas.length,
  p50ms: +p50.toFixed(2), p95ms: +pct(0.95).toFixed(2), p99ms: +pct(0.99).toFixed(2),
  fps: +(1000 / p50).toFixed(1),
};
