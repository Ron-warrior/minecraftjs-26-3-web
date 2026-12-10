const g = window.game;
try { g.touch.update = () => {}; } catch (e) {}
const pl = g.player;
const R = g.renderer;
// --- chunk-load drain: teleport to fresh identical coords, wait for plateau
pl.setPosition(1500, 120, 0);
pl.yaw = 0; pl.pitch = 0;
let last = -1, stable = 0;
const t0 = performance.now();
const loadDeltas = [];
let stop = false, prev = performance.now();
const sampler = (t) => { loadDeltas.push(t - prev); prev = t; if (!stop) requestAnimationFrame(sampler); };
requestAnimationFrame(sampler);
while (performance.now() - t0 < 240000) {
  await new Promise((r) => setTimeout(r, 1000));
  const n = R.sections.size;
  if (n === last) { stable++; if (stable >= 5) break; } else stable = 0;
  last = n;
}
stop = true;
const drainMs = Math.round(performance.now() - t0);
loadDeltas.sort((a, b) => a - b);
const lp = (p) => loadDeltas[Math.min(loadDeltas.length - 1, Math.floor(p * loadDeltas.length))];
// --- streaming flight: 12 s at ~20 m/s pinned above terrain
const flyDeltas = [];
let flying = true;
const step = setInterval(() => { try { pl.setPosition(pl.x + 2, 120, pl.z); } catch (e) {} }, 100);
await new Promise((done) => {
  let p2 = performance.now();
  const loop = (t) => {
    flyDeltas.push(t - p2); p2 = t;
    if (performance.now() - flyT0 < 12000) requestAnimationFrame(loop); else done();
  };
  const flyT0 = performance.now();
  requestAnimationFrame(loop);
});
clearInterval(step);
flying = false;
flyDeltas.sort((a, b) => a - b);
const fp = (p) => flyDeltas[Math.min(flyDeltas.length - 1, Math.floor(p * flyDeltas.length))];
const f50 = fp(0.5);
return {
  api: g.device.name,
  drainMs, drainSections: R.sections.size,
  drainP50ms: +lp(0.5).toFixed(2), drainP95ms: +lp(0.95).toFixed(2),
  flyFrames: flyDeltas.length,
  flyP50ms: +f50.toFixed(2), flyP95ms: +fp(0.95).toFixed(2), flyP99ms: +fp(0.99).toFixed(2),
  flyFps: +(1000 / f50).toFixed(1),
};
