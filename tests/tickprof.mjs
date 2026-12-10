// Tick-children breakdown (10s flight): wraps each LocalServer tick child.
// Run: page_eval {path:"tests/tickprof.mjs"}
const g = window.game;
if (!g.inWorld) return { error: 'not in world' };
const sv = g.localServer;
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
const stats = {};
function wrap(obj, name, label) {
  if (!obj) return;
  const orig = obj[name];
  if (!orig || obj['__tp_' + name]) return;
  obj['__tp_' + name] = true;
  const st = (stats[label] = { calls: 0, ms: 0, max: 0 });
  obj[name] = function (...a) {
    const t0 = performance.now();
    try { return orig.apply(this, a); } finally {
      const dt = performance.now() - t0;
      st.calls++; st.ms += dt; if (dt > st.max) st.max = dt;
    }
  };
  obj['__tp_un_' + name] = () => { obj[name] = orig; };
}
const kids = ['streamingTick','playerTick','furnacesTick','hoppersTick','brewsTick','potionsTick','beaconsTick','conduitsTick','bubblesTick','tntTick','fluidTick','fireTick','growTick','redstoneTick','cmdbTick','dropsTick','sleepTick','weatherTick','pearlsTick','eyesTick','rocketsTick','fishTick','snowsTick','shotsTick','fallsTick','boatsTick','cartsTick','standsTick','mapsTick'];
for (const k of kids) wrap(sv, k, 'sv.' + k);
if (sv.mobs) { wrap(sv.mobs, 'tick', 'mobs.tick'); wrap(sv.mobs, 'scanChunk', 'mobs.scan'); wrap(sv.mobs, 'trySpawn', 'mobs.trySpawn'); }
const t0 = Date.now();
while (Date.now() - t0 < 10000) {
  await new Promise((r) => setTimeout(r, 1000));
  try { inp.locked = true; if (pl.y < 115) pl.setPosition(pl.x, 130, pl.z); } catch (e) { break; }
}
g.touch.update = origTouchUpdate;
inp.isDown = origIsDown;
for (const k of kids) { const u = sv['__tp_un_' + k]; if (u) { u(); delete sv['__tp_' + k]; delete sv['__tp_un_' + k]; } }
if (sv.mobs) for (const k of ['tick','scanChunk','trySpawn']) { const u = sv.mobs['__tp_un_' + k]; if (u) { u(); delete sv.mobs['__tp_' + k]; delete sv.mobs['__tp_un_' + k]; } }
const out = {};
for (const [k, s] of Object.entries(stats)) out[k] = { calls: s.calls, total: +s.ms.toFixed(1), avg: +(s.calls ? s.ms / s.calls : 0).toFixed(2), max: +s.max.toFixed(1) };
return { moved: Math.round(pl.x), pos: [Math.round(pl.x), Math.round(pl.y), Math.round(pl.z)], stats: out };
