// Flight profiler v3: disables touch.update's pointer-lock clearing (background
// tab can't pointer-lock), spoofs forward+sprint, teleports via setPosition
// (keeps the physics AABB fresh). Run: page_eval {path:"tests/flyprof.mjs"}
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
pl.allowFlying = true;
pl.flying = true;
pl.flySpeed = Math.fround(0.12);
pl.setPosition(Math.floor(pl.x) + 0.5, 130, Math.floor(pl.z) + 0.5);
pl.motionX = 0; pl.motionY = 0; pl.motionZ = 0;
pl.yaw = -90; pl.pitch = 0;
const x0 = pl.x;
const cap = capturePerformance(g, { seconds: 30, limit: 1800 });
await new Promise((r) => {
  const t0 = Date.now();
  const iv = setInterval(() => {
    try {
      inp.locked = true;
      if (pl.y < 115) pl.setPosition(pl.x, 130, pl.z);
      if (!cap.dump().active) { clearInterval(iv); r(); }
      else if (Date.now() - t0 > 90000) { clearInterval(iv); r(); }
    } catch (e) { clearInterval(iv); r(); }
  }, 500);
});
g.touch.update = origTouchUpdate;
inp.isDown = origIsDown;
const d = cap.stop();
const t = d.timings;
const top = Object.entries(t).map(([k, v]) => [k, v.calls, +v.selfMs.toFixed(1), +v.maxMs.toFixed(1)]).sort((a, b) => b[2] - a[2]).slice(0, 22);
return {
  moved: +((pl.x - x0).toFixed(1)),
  clientPos: [Math.round(pl.x), Math.round(pl.y), Math.round(pl.z)],
  serverPos: g.localServer ? [Math.round(g.localServer.pos.x), Math.round(g.localServer.pos.y), Math.round(g.localServer.pos.z)] : null,
  renderIntervalMs: d.renderIntervalMs,
  frameCount: d.frameCount,
  chunks: d.current.chunks, sections: d.current.sections,
  dirty: d.current.dirtySections,
  pendingMeshes: d.current.pendingMeshes, pendingUploads: d.current.pendingUploads,
  meshBuilds: d.current.meshBuilds, meshWorkerMs: Math.round(d.current.meshWorkerMs || 0),
  top,
};
