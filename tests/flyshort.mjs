// Short flight check (12s): same harness as flyprof v3. Run: page_eval {path:"tests/flyshort.mjs"}
const { capturePerformance } = await import('../app/js/debug/capture-performance.js');
const g = window.game;
if (!g.inWorld) return { error: 'not in world' };
const pl = g.player;
const inp = g.input;
const origTouchUpdate = g.touch.update.bind(g.touch);
g.touch.update = () => {};
const origIsDown = inp.isDown;
inp.isDown = function (b) { return (b === 'forward' || b === 'sprint') ? true : origIsDown.call(this, b); };
inp.locked = true;
pl.allowFlying = true; pl.flying = true;
pl.flySpeed = Math.fround(0.12);
pl.setPosition(Math.floor(pl.x) + 0.5, 130, Math.floor(pl.z) + 0.5);
pl.motionX = 0; pl.motionY = 0; pl.motionZ = 0;
pl.yaw = -90; pl.pitch = 0;
const x0 = pl.x;
const cap = capturePerformance(g, { seconds: 12, limit: 900 });
// responsive waiter: returns promptly even if the page hitches
const t0 = Date.now();
let alive = true;
while (Date.now() - t0 < 45000) {
  await new Promise((r) => setTimeout(r, 1000));
  try {
    inp.locked = true;
    if (pl.y < 115) pl.setPosition(pl.x, 130, pl.z);
    if (!cap.dump().active) break;
  } catch (e) { alive = false; break; }
}
g.touch.update = origTouchUpdate;
inp.isDown = origIsDown;
let d;
try { d = cap.stop(); } catch (e) { return { error: 'stop failed', alive }; }
const t = d.timings;
const top = Object.entries(t).map(([k, v]) => [k, v.calls, +v.selfMs.toFixed(1), +v.maxMs.toFixed(1)]).sort((a, b) => b[2] - a[2]).slice(0, 22);
return {
  moved: +((pl.x - x0).toFixed(1)),
  renderIntervalMs: d.renderIntervalMs,
  frameCount: d.frameCount,
  chunks: d.current.chunks, sections: d.current.sections,
  dirty: d.current.dirtySections,
  pendingMeshes: d.current.pendingMeshes, pendingUploads: d.current.pendingUploads,
  meshBuilds: d.current.meshBuilds,
  top,
};
