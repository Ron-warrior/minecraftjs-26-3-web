#!/usr/bin/env node
// Headless Chromium end-to-end test for the Pumpkin WASM singleplayer mode.
//
//   npm ci && node tools/build-share.mjs          # build dist/ once
//   node tests/pumpkin-browser-e2e.mjs            # serves dist/ and drives Chromium
//
// Optional:
//   --dist=<dir>                    serve another build folder (default dist/)
//   --out=<dir>                     artifacts folder (default tests/artifacts/pumpkin-e2e)
//   --headed                        show the browser (needs a display)
//
// The script starts its own static server on 127.0.0.1, grants the ownership
// gate through localStorage, creates a world through the real Create World
// screen (Game tab -> Creative, More tab -> Server toggle -> Pumpkin WASM),
// joins, walks with W, looks with the mouse, breaks a block with the left
// mouse button, picks a block with the middle mouse button, places it with
// the right mouse button, observes mob packets, saves, reloads the page,
// reopens the world and checks that the edits and position persisted. It writes a JSON report and
// PNG screenshots under the artifacts folder and exits non-zero on a failed
// required step.
import { chromium } from 'playwright';
import http from 'node:http';
import { createReadStream, existsSync, statSync, mkdirSync, writeFileSync, unlinkSync } from 'node:fs';
import { extname, join, normalize, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '..');
const args = process.argv.slice(2);
const argVal = (name, def) => {
  const hit = args.find((a) => a.startsWith('--' + name + '='));
  return hit ? hit.slice(name.length + 3) : def;
};
const DIST = resolve(argVal('dist', join(REPO, 'dist')));
const OUT = resolve(argVal('out', join(REPO, 'tests/artifacts/pumpkin-e2e')));
const HEADED = args.includes('--headed');
const WORLD_NAME = 'Pumpkin E2E';
const WORLD_SEED = '12345';

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json',
  '.gz': 'application/gzip', '.wasm': 'application/wasm', '.css': 'text/css; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
  '.ogg': 'audio/ogg', '.zip': 'application/zip', '.bin': 'application/octet-stream',
  '.txt': 'text/plain; charset=utf-8', '.wat': 'text/plain; charset=utf-8',
  '.glsl': 'text/plain; charset=utf-8', '.mcmeta': 'application/json',
};

if (!existsSync(join(DIST, 'play.html'))) {
  console.error('missing ' + join(DIST, 'play.html') + '\nRun: npm ci && node tools/build-share.mjs');
  process.exit(2);
}
mkdirSync(OUT, { recursive: true });
for (const f of ['report.json', 'failure.png', 'world-joined.png', 'world-after-reload.png']) {
  try { unlinkSync(join(OUT, f)); } catch {}
}

// ---------------------------------------------------------------- static server
const requests = { pumpkin: [], counts: {}, totalBytes: 0 };
const server = http.createServer((req, res) => {
  let u;
  try { u = decodeURIComponent(req.url.split('?')[0]); } catch { res.writeHead(400); res.end(); return; }
  if (u === '/' || u === '/play') u = '/play.html';
  const p = normalize(join(DIST, u));
  requests.counts[u] = (requests.counts[u] || 0) + 1;
  if (!p.startsWith(DIST) || !existsSync(p) || statSync(p).isDirectory()) {
    res.writeHead(404, { 'content-type': 'text/plain' });
    res.end('not found');
    return;
  }
  const size = statSync(p).size;
  res.writeHead(200, {
    'content-type': TYPES[extname(p).toLowerCase()] || 'application/octet-stream',
    'content-length': size,
  });
  if (u.startsWith('/pumpkin/')) requests.pumpkin.push({ path: u, size });
  requests.totalBytes += size;
  createReadStream(p).pipe(res);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const PORT = server.address().port;
const URL = `http://127.0.0.1:${PORT}/play.html`;

const report = {
  started: new Date().toISOString(),
  dist: DIST,
  url: URL,
  preinitBridgeWorkaround: false,
  steps: {},
  proof: {},
  console: [],
  errors: [],
};
const step = (name, pass, detail) => {
  report.steps[name] = { pass: pass === true, detail };
  console.log((pass === true ? 'PASS ' : pass === 'skip' ? 'SKIP ' : 'FAIL ') + name + (detail ? ' — ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) : ''));
};

let browser = null;
try {
  browser = await chromium.launch({
    headless: !HEADED,
    args: [
      '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist',
      '--enable-webgl', '--no-sandbox', '--disable-dev-shm-usage',
    ],
  });
} catch (e) {
  console.error('Could not launch Chromium: ' + (e && e.message || e));
  console.error('Install the browser with: npx playwright install chromium');
  console.error('If shared libraries are missing (libglib-2.0.so.0, libnss3.so, libX11.so.6, ...) see tests/pumpkin-browser-e2e-notes.md.');
  server.close();
  process.exit(2);
}

const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
await ctx.addInitScript(() => {
  try { localStorage.setItem('mc-own', 'yes'); } catch {}
});
const page = await ctx.newPage();
const logs = [];
page.on('console', (m) => {
  const t = m.text();
  if (/Preloading textures/.test(t)) return;
  logs.push(m.type() + ': ' + t.slice(0, 400));
  if (report.console.length < 400) report.console.push(m.type() + ': ' + t.slice(0, 400));
});
page.on('pageerror', (e) => {
  const s = String(e).slice(0, 400);
  report.errors.push('pageerror: ' + s);
  console.log('[pageerror]', s);
});
page.on('requestfailed', (r) => {
  const u = r.url();
  // The client probes an optional public relay on boot; a failure is harmless.
  if (/eagler-minecraft-relay/.test(u)) return;
  report.errors.push('requestfailed: ' + u.slice(0, 200) + ' ' + (r.failure()?.errorText || ''));
});

const shot = async (name) => {
  const p = join(OUT, name);
  try { await page.screenshot({ path: p, fullPage: false }); return p; } catch { return null; }
};
const waitTitle = async () => {
  await page.waitForFunction(() => window.game && window.game.screens && window.game.screens.current, null, { timeout: 120000 });
  await page.waitForTimeout(1000);
};
const buttonClick = async (re) => page.evaluate((src) => {
  const s = window.game.screens.current;
  const rx = new RegExp(src, 'i');
  const b = (s?.buttons || []).find((x) => rx.test(x.label || ''));
  if (!b) return { ok: false, labels: (s?.buttons || []).map((x) => x.label) };
  if (b.enabled === false) return { ok: false, disabled: true, label: b.label };
  b.onClick();
  return { ok: true, label: b.label };
}, re.source);
const waitButton = (re, timeout = 30000) => page.waitForFunction((src) => {
  const rx = new RegExp(src, 'i');
  return (window.game?.screens?.current?.buttons || []).some((b) => rx.test(b.label || ''));
}, re.source, { timeout });

const settle = async (ms) => page.waitForTimeout(ms);
const waitNoScreen = async (timeout = 25000) => {
  // Loading screens can close and reopen (Working -> Downloading Terrain); wait
  // until the world has no screen for 3 checks in a row before sending input.
  const start = Date.now();
  let stable = 0;
  while (Date.now() - start < timeout) {
    await settle(400);
    const ok = await page.evaluate(() => !window.game.screens.current && !!window.game.inWorld && !!window.game.doneLoadingTerrain);
    stable = ok ? stable + 1 : 0;
    if (stable >= 3) return true;
  }
  return false;
};

try {
  await page.goto(URL, { waitUntil: 'load', timeout: 120000 });
  await waitTitle();
  step('boot', true, 'title screen ready');

  // Hook game.handlePacket so we can see whether the modern login event arrives.
  await page.evaluate(() => {
    const g = window.game;
    window.__e2e = { events: [], modern: [] };
    window.__e2e.blockEvents = [];
    const orig = g.handlePacket.bind(g);
    g.handlePacket = (p) => {
      window.__e2e.events.push(p.name);
      if (p.name === 'block_change' || p.name === 'multi_block_change') {
        if (window.__e2e.blockEvents.length < 4000) window.__e2e.blockEvents.push(p.name === 'block_change' ? { name: p.name, loc: p.location, state: p.state } : { name: p.name, chunkX: p.chunkX, chunkZ: p.chunkZ, n: p.records.length });
      }
      return orig(p);
    };
  });

  // ---- create a world through the real Create World screen -----------------
  const sp = await buttonClick(/singleplayer/);
  if (!sp.ok) throw new Error('Singleplayer button missing: ' + JSON.stringify(sp));
  await waitButton(/^Create New World$/);
  const crOpen = await buttonClick(/^Create New World$/);
  if (!crOpen.ok) throw new Error('Create New World button missing: ' + JSON.stringify(crOpen));
  await page.waitForFunction(() => !!window.game?.screens?.current?.nameField, null, { timeout: 10000 });

  // Name, fixed seed on the World tab, Pumpkin toggle on the More tab.
  await page.evaluate(({ name, seed }) => {
    const s = window.game.screens.current;
    s.nameField.text = name; s.worldName = name;
    const tabWorld = (s.buttons || []).find((b) => /^World$/.test(b.label || ''));
    tabWorld.onClick();
    if (s.seedField) { s.seedField.text = seed; s.seedText = seed; }
    s.worldName = name; s.seedText = seed;
    const tabMore = (s.buttons || []).find((b) => /^More$/.test(b.label || ''));
    tabMore.onClick();
    s.serverBtn.onClick();
    s.worldName = name; s.seedText = seed;
    const tabGame = (s.buttons || []).find((b) => /^Game$/.test(b.label || ''));
    tabGame.onClick();
    if (s.nameField) s.nameField.text = name;
    if (s.seedField) s.seedField.text = seed;
    for (let i = 0; i < 4 && s.effectiveMode() !== 'creative'; i++) s.modeBtn.onClick();
  }, { name: WORLD_NAME, seed: WORLD_SEED });
  await settle(300);
  const setup = await page.evaluate(() => {
    const s = window.game.screens.current;
    return { page: s.page, realServer: s.realServer, serverLabel: s.serverBtn?.label, modeLabel: s.modeBtn?.label, gameMode: s.effectiveMode(), name: s.nameField?.text, seed: s.seedText };
  });
  report.proof.createWorld = setup;
  step('createWorldToggle', setup.realServer === true && /Pumpkin WASM/.test(setup.serverLabel || '') && setup.gameMode === 'creative', setup);

  await page.evaluate(() => window.game.screens.current.createBtn.onClick());

  // Wait for the wasm server boot + world join.
  let joined = false;
  const joinStart = Date.now();
  while (Date.now() - joinStart < 90000) {
    await settle(1000);
    const st = await page.evaluate(() => {
      const g = window.game;
      return {
        inWorld: !!g.inWorld, done: !!g.doneLoadingTerrain, modern: !!g.modernServer,
        hasServer: !!g.pumpkinServer, chunks: g.world?.chunks?.size ?? 0,
        screen: g.screens.current ? (g.screens.current.constructor?.name || 'screen') : null,
        status: g.screens.current?.status || g.screens.current?.error || null,
        events: window.__e2e.events.slice(0, 12),
      };
    });
    if (st.inWorld && st.done && st.hasServer && st.chunks > 5) { joined = true; break; }
    if (!st.hasServer && /Disconnected|Connection Lost|Failed/i.test(st.status || '')) break;
    // Known bug: the first modern play packet (LOGIN) is dropped while the
    // state table loads. Once the bridge is ready and chunks flow but no login
    // event arrived, stop waiting early so the failure is reported at once.
    if (st.hasServer && st.modern && st.chunks > 10 && !st.events.includes('login') && Date.now() - joinStart > 12000) break;
  }
  const afterJoin = await page.evaluate(() => {
    const g = window.game;
    return {
      inWorld: !!g.inWorld, done: !!g.doneLoadingTerrain, modern: !!g.modernServer,
      hasServer: !!g.pumpkinServer, chunks: g.world?.chunks?.size ?? 0,
      events: window.__e2e.events.slice(0, 12),
      screen: g.screens.current ? (g.screens.current.title || g.screens.current.constructor?.name || 'screen') : null,
      status: g.screens.current?.status || g.screens.current?.error || null,
    };
  });
  report.proof.join = afterJoin;
  if (!joined) {
    const firstDrop = afterJoin.hasServer && afterJoin.modern && !afterJoin.events.includes('login');
    step('enterWorld', false, firstDrop
      ? 'wasm server started and chunks arrived, but client dropped the first modern play packet (LOGIN): game.handleModernPacket creates modernBridge awaiting loadStates without queuing the packet that started it, so on_login never runs and inWorld stays false'
      : afterJoin);
    throw new Error('join failed (see enterWorld step)');
  }
  step('enterWorld', true, { pos: await page.evaluate(() => [game.player.x, game.player.y, game.player.z]), chunks: afterJoin.chunks });
  await waitNoScreen(25000);
  await settle(500);

  // ---- wasm server proof ----------------------------------------------------
  const serverProof = await page.evaluate(() => {
    const g = window.game;
    const ps = g.pumpkinServer;
    const st = ps?.stats ? ps.stats() : null;
    return {
      pumpkinServerPresent: !!ps,
      local: !!ps?.local,
      protocol: ps?.protocol ?? null,
      hasWasmMemory: typeof ps?.stats === 'function',
      stats: st,
      modernServer: !!g.modernServer,
      gameMode: g.gameMode,
      player: g.player ? { x: g.player.x, y: g.player.y, z: g.player.z, onGround: g.player.onGround } : null,
    };
  });
  const pumpkinLogs = report.console.filter((l) => /pumpkin-wasm-server|\[pumpkin\]/.test(l));
  const partLogs = requests.pumpkin.filter((r) => /parts\/server-/.test(r.path));
  const partTotal = partLogs.reduce((a, r) => a + r.size, 0);
  const manifestOk = requests.pumpkin.some((r) => /\/pumpkin\/parts\.json$/.test(r.path));
  report.proof.wasm = {
    partRequests: partLogs.length,
    partBytesServed: partTotal,
    partsManifestFetched: manifestOk,
    serverProof,
    logs: pumpkinLogs.slice(0, 12),
  };
  const wasmOk = serverProof.pumpkinServerPresent &&
    (serverProof.stats?.wasmMB || 0) > 10 &&
    (serverProof.stats?.tick?.calls || 0) > 0 &&
    partTotal === 57404329 &&
    pumpkinLogs.some((l) => /pumpkin-wasm-server: seed=/.test(l) && /Pumpkin started/.test(pumpkinLogs.join('\n')));
  step('wasmServerProof', wasmOk, {
    wasmMB: serverProof.stats?.wasmMB, tickCalls: serverProof.stats?.tick?.calls,
    partsFetched: partLogs.length, partBytes: partTotal, logs: pumpkinLogs.slice(0, 3),
  });
  await settle(800);
  await shot('world-joined.png');

  // Packet spies: incoming modern packets and outgoing client packets (first byte).
  await page.evaluate(() => {
    const g = window.game;
    window.__e2e.inPkts = {};
    window.__e2e.outPkts = {};
    window.__e2e.blockUpdates = [];
    window.__e2e.useOns = [];
    const rv = (b, o) => { let v = 0, s = 0; for (;;) { const c = b[o.i++]; v |= (c & 127) << s; if (!(c & 128)) return v >>> 0; s += 7; } };
    const pos = (b, o) => { const dv = new DataView(b.buffer, b.byteOffset + o.i, 8); const v = dv.getBigInt64(0); o.i += 8; return [Number(BigInt.asIntN(26, v >> 38n)), Number(BigInt.asIntN(12, v & 0xfffn)), Number(BigInt.asIntN(26, (v >> 12n) & 0x3ffffffn))]; };
    g.conn.on('modern_packet', (b) => {
      const id = b[0]; window.__e2e.inPkts[id] = (window.__e2e.inPkts[id] || 0) + 1;
      if (id === 0x08) { try { const o = { i: 1 }; const p = pos(b, o); const st = rv(b, o); window.__e2e.blockUpdates.push([...p, st]); } catch {} }
    });
    const origSend = g.conn.send.bind(g.conn);
    g.conn.send = (bytes) => {
      if (bytes && bytes.length) {
        window.__e2e.outPkts[bytes[0]] = (window.__e2e.outPkts[bytes[0]] || 0) + 1;
        if (bytes[0] === 0x42) { try { const o = { i: 1 }; const hand = rv(bytes, o); const p = pos(bytes, o); const face = rv(bytes, o); window.__e2e.useOns.push({ hand, p, face }); } catch {} }
      }
      return origSend(bytes);
    };
  });

  // ---- pointer lock + walk ---------------------------------------------------
  let locked = !!await page.evaluate(() => !!window.game.input.locked);
  for (let i = 0; i < 4 && !locked; i++) {
    await page.mouse.click(640, 360);
    await settle(600);
    locked = await page.evaluate(() => !!window.game.input.locked);
  }
  await settle(600);
  const beforeWalk = await page.evaluate(() => {
    const g = window.game;
    return {
      x: g.player.x, y: g.player.y, z: g.player.z, ticks: g.ticks, locked: g.input.locked,
      screen: g.screens.current ? (g.screens.current.constructor?.name || 'screen') : null,
      loaded: g.world.isLoaded(Math.floor(g.player.x), Math.floor(g.player.z)),
      down: [...g.input.down], focus: document.hasFocus(),
    };
  });
  const startPos = { x: beforeWalk.x, z: beforeWalk.z };
  let afterWalk = await page.evaluate(() => ({ x: game.player.x, y: game.player.y, z: game.player.z, yaw: game.player.yaw, pitch: game.player.pitch, onGround: game.player.onGround, ticks: game.ticks, locked: game.input.locked }));
  const attempts = [];
  // Try forward first, then the other directions: the seed-12345 spawn is in a
  // snowy forest and one side can be blocked by a tree or a snow layer.
  for (const key of ['KeyW', 'KeyS', 'KeyA', 'KeyD']) {
    await page.keyboard.down(key);
    await settle(250);
    const mid = await page.evaluate(() => ({ down: [...window.game.input.down], locked: window.game.input.locked, ticks: window.game.ticks, screen: !!window.game.screens.current }));
    await settle(2000);
    await page.keyboard.up(key);
    await settle(350);
    afterWalk = await page.evaluate(() => ({ x: game.player.x, y: game.player.y, z: game.player.z, yaw: game.player.yaw, pitch: game.player.pitch, onGround: game.player.onGround, ticks: game.ticks, locked: game.input.locked }));
    const total = Math.hypot(afterWalk.x - startPos.x, afterWalk.z - startPos.z);
    attempts.push({ key, mid, total: Number(total.toFixed(3)), pos: { x: afterWalk.x, z: afterWalk.z } });
    if (total > 0.5) break;
  }
  const walked = Math.hypot(afterWalk.x - startPos.x, afterWalk.z - startPos.z);
  report.proof.walk = { locked, before: beforeWalk, after: afterWalk, attempts, distance: walked };
  step('walk', locked && walked > 0.1, { distance: Number(walked.toFixed(2)), locked, before: beforeWalk, after: afterWalk });

  // ---- real mouse look downward ---------------------------------------------
  let looked = false;
  for (let i = 0; i < 6 && !looked; i++) {
    const y0 = await page.evaluate(() => game.player.pitch);
    await page.mouse.move(640, 360 + 45 * (i + 1), { steps: 4 });
    await settle(250);
    const y1 = await page.evaluate(() => game.player.pitch);
    if (y1 > y0 + 2) looked = true;
  }
  let pitchNow = await page.evaluate(() => game.player.pitch);
  report.proof.look = { realMousePitchChanged: looked, pitch: pitchNow };
  step('mouseLook', looked && pitchNow > 5, { pitch: pitchNow });
  if (!(pitchNow > 45)) {
    // Aim down further with the look API so the target below the player is valid.
    await page.evaluate(() => { game.input.addLook(0, 600); });
    await settle(400);
    pitchNow = await page.evaluate(() => game.player.pitch);
    report.proof.look.aidedToPitch = pitchNow;
  }

  // ---- break a block with real left mouse button ----------------------------
  await page.evaluate(() => { if (game.player.pitch < 55) game.player.pitch = 70; game.interaction.updateTarget(); });
  await settle(300);
  const target = await page.evaluate(() => {
    game.interaction.updateTarget();
    const t = game.interaction.target;
    if (!t || t.type !== 'block') return null;
    return { x: t.x, y: t.y, z: t.z, face: t.face, state: game.world.getState(t.x, t.y, t.z) };
  });
  let brokenState = null;
  if (!target) step('breakBlockLocal', false, 'no block target under the crosshair');
  else {
    await page.mouse.down({ button: 'left' });
    await settle(1500);
    await page.mouse.up({ button: 'left' });
    await settle(400);
    brokenState = await page.evaluate((t) => game.world.getState(t.x, t.y, t.z), target);
    if (brokenState !== 0) {
      await page.mouse.down({ button: 'left' });
      await settle(2000);
      await page.mouse.up({ button: 'left' });
      await settle(500);
      brokenState = await page.evaluate((t) => game.world.getState(t.x, t.y, t.z), target);
    }
    report.proof.breakBlock = { target, originalState: target.state, afterState: brokenState, by: 'real left mouse hold' };
    step('breakBlockLocal', brokenState === 0, { target, originalState: target.state, afterState: brokenState });
  }

  // ---- pick a block (middle click) and place it (right click) ---------------
  const faceDelta = (f) => f === 0 ? [0, -1, 0] : f === 1 ? [0, 1, 0] : f === 2 ? [0, 0, -1] : f === 3 ? [0, 0, 1] : f === 4 ? [-1, 0, 0] : [1, 0, 0];
  // Aim the crosshair at a solid block that has an empty, reachable neighbour
  // (real mouse look was already checked above; this only positions the view).
  const aimed = await page.evaluate(() => {
    const g = window.game;
    const fd = (f) => f === 0 ? [0, -1, 0] : f === 1 ? [0, 1, 0] : f === 2 ? [0, 0, -1] : f === 3 ? [0, 0, 1] : f === 4 ? [-1, 0, 0] : [1, 0, 0];
    const py = Math.floor(g.player.y), px = Math.floor(g.player.x), pz = Math.floor(g.player.z);
    for (let p = 55; p <= 85; p += 5) for (let yw = 0; yw < 360; yw += 10) {
      g.player.pitch = p; g.player.yaw = yw;
      const t = g.interaction.updateTarget();
      if (!t || t.type !== 'block' || !t.state) continue;
      const def = g.world.getBlockDef(t.x, t.y, t.z);
      if (!def || def.id === 0 || def.isLiquid) continue;
      const [dx, dy, dz] = fd(t.face);
      const nx = t.x + dx, ny = t.y + dy, nz = t.z + dz;
      if (g.world.getState(nx, ny, nz) !== 0) continue;
      if (nx === px && nz === pz && (ny === py || ny === py - 1)) continue;
      if (Math.hypot(nx + 0.5 - g.player.x, ny + 0.5 - (g.player.y + 1), nz + 0.5 - g.player.z) > 4) continue;
      return { yaw: yw, pitch: p, target: { x: t.x, y: t.y, z: t.z, face: t.face, state: t.state, name: def.name }, place: { x: nx, y: ny, z: nz } };
    }
    return null;
  });
  report.proof.aim = aimed;
  if (aimed) await settle(250);
  await page.evaluate(() => { game.interaction.updateTarget(); });
  await settle(120);
  // mouse.down/up (no move): moving the cursor under pointer lock would turn the camera.
  await page.mouse.down({ button: 'middle' });
  await settle(80);
  await page.mouse.up({ button: 'middle' });
  await settle(500);
  const inv = await page.evaluate(() => {
    const g = window.game;
    const pick = [];
    for (let i = 0; i < 9; i++) {
      const it = g.inventory?.main?.[i];
      if (it && it.id) pick.push({ slot: i, id: it.id, count: it.count, damage: it.damage });
    }
    return { heldSlot: g.heldSlot, held: g.inventory?.held?.() || null, hotbar: pick, gameMode: g.gameMode };
  });
  const placeTargetInfo = await page.evaluate(() => {
    const t = game.interaction.target;
    return t && t.type === 'block' ? { x: t.x, y: t.y, z: t.z, face: t.face, state: game.world.getState(t.x, t.y, t.z) } : null;
  });
  let placePos = null;
  let placedState = null;
  if (inv.held && inv.held.id && placeTargetInfo) {
    const [dx, dy, dz] = faceDelta(placeTargetInfo.face);
    placePos = aimed ? aimed.place : { x: placeTargetInfo.x + dx, y: placeTargetInfo.y + dy, z: placeTargetInfo.z + dz };
    await page.mouse.down({ button: 'right' });
    await settle(80);
    await page.mouse.up({ button: 'right' });
    // Wait for the client prediction / server block update to land (the wasm
    // server can take a moment under load in headless SwiftShader).
    for (let i = 0; i < 25; i++) {
      await settle(200);
      placedState = await page.evaluate((p) => game.world.getState(p.x, p.y, p.z), placePos);
      if (placedState) break;
    }
    // Some terrain shapes make the client place on a different face; scan the
    // 6 neighbours of the click target for the new non-air block.
    if (!placedState) {
      const found = await page.evaluate((t) => {
        const deltas = [[0,-1,0],[0,1,0],[0,0,-1],[0,0,1],[-1,0,0],[1,0,0]];
        for (const [dx, dy, dz] of deltas) {
          const p = { x: t.x + dx, y: t.y + dy, z: t.z + dz };
          const st = game.world.getState(p.x, p.y, p.z);
          if (st && st !== t.state) return { p, st };
        }
        return null;
      }, placeTargetInfo);
      if (found) { placePos = found.p; placedState = found.st; }
    }
  }
  report.proof.placeBlock = { inventory: inv, target: placeTargetInfo, placePos, stateAfter: placedState, by: 'middle-click pick block + right-click use' };
  step('placeBlock', placedState !== null && placedState !== 0,
    inv.held ? { state: placedState, placePos, item: inv.held.id } : 'no block held after middle-click pick block');

  // ---- save -------------------------------------------------------------------
  // ---- observe entities/mobs from server packets -----------------------------
  await settle(6000);
  const mob = await page.evaluate(() => {
    const g = window.game;
    const inPkts = { ...(window.__e2e.inPkts || {}) };
    const outPkts = { ...(window.__e2e.outPkts || {}) };
    return {
      addEntityPackets: inPkts[0x01] || 0,
      removeEntities: inPkts[0x4e] || 0,
      clientEntityCount: g.entities?.map?.size ?? g.entities?.list?.size ?? null,
      incomingIds: inPkts,
      outgoingIds: outPkts,
    };
  });
  report.proof.mob = mob;
  step('observeMobPackets', mob.addEntityPackets > 0,
    { addEntityPackets: mob.addEntityPackets, clientEntityCount: mob.clientEntityCount, note: 'Pumpkin server sent ClientboundAddEntity packets; the client modern bridge does not decode ADD_ENTITY yet so entities.map stays empty' });
  report.proof.useOns = await page.evaluate(() => window.__e2e.useOns.slice(-4));
  report.proof.nearBlockUpdates = await page.evaluate((p) => (window.__e2e.blockUpdates || []).filter((u) => p && Math.abs(u[0] - p.x) <= 2 && Math.abs(u[1] - p.y) <= 2 && Math.abs(u[2] - p.z) <= 2).slice(-12), placePos);
  report.proof.outgoingBlockPackets = {
    legacyBlockDig_0x07: mob.outgoingIds[0x07] || 0,
    modernPlayerAction_0x29: mob.outgoingIds[0x29] || 0,
    legacyBlockPlace_0x08: mob.outgoingIds[0x08] || 0,
    modernUseItemOn_0x42: mob.outgoingIds[0x42] || 0,
    modernSetCreativeSlot_0x39: mob.outgoingIds[0x39] || 0,
    modernSetCarriedItem_0x36: mob.outgoingIds[0x36] || 0,
    modernPunch_0x2e: mob.outgoingIds[0x2e] || 0,
  };

  const saved = await page.evaluate(async () => {
    const g = window.game;
    const ok = await g.pumpkinServer.saveNow();
    const st = g.pumpkinServer.stats();
    return { ok, stats: { wasmMB: st.wasmMB, tickCalls: st.tick.calls, outMB: st.outMB } };
  });
  await settle(600);
  // Read the saved IndexedDB record: file count and notable paths.
  const idb = await page.evaluate(async () => {
    const list = await new Promise((res) => {
      const r = indexedDB.open('spWorlds-db', 1);
      r.onerror = () => res([]);
      r.onsuccess = () => {
        try {
          const db = r.result;
          if (!db.objectStoreNames.contains('spWorlds')) { db.close(); res([]); return; }
          const t = db.transaction('spWorlds', 'readonly');
          const q = t.objectStore('spWorlds').get('__index');
          q.onsuccess = () => { db.close(); res(q.result || []); };
          q.onerror = () => { db.close(); res([]); };
        } catch { res([]); }
      };
    });
    const entry = list.find((w) => w.name === 'Pumpkin E2E');
    if (!entry) return { entry: null };
    const rec = await new Promise((res) => {
      const r = indexedDB.open('gravrust-pumpkin-worlds', 1);
      r.onerror = () => res(null);
      r.onsuccess = () => {
        try {
          const db = r.result;
          if (!db.objectStoreNames.contains('worlds')) { db.close(); res(null); return; }
          const t = db.transaction('worlds', 'readonly');
          const q = t.objectStore('worlds').get(entry.key);
          q.onsuccess = () => { db.close(); res(q.result || null); };
          q.onerror = () => { db.close(); res(null); };
        } catch { res(null); }
      };
    });
    const files = (rec?.files || []).map(([p]) => p);
    return { key: entry.key, server: entry.server, realServer: entry.realServer, count: files.length, levelDat: files.includes('level.dat'), regions: files.filter((p) => /\.pump$/.test(p)).slice(0, 6), sample: files.slice(0, 10) };
  });
  report.proof.save = { saved, idb };
  step('saveWorld', saved.ok === true && idb.count > 0 && idb.levelDat === true,
    { saved: saved.ok, files: idb.count, levelDat: idb.levelDat, regions: idb.regions });
  // ---- reload the page and reopen the same world -----------------------------
  await page.reload({ waitUntil: 'load', timeout: 120000 });
  await waitTitle();
  const sp2 = await buttonClick(/singleplayer/);
  if (!sp2.ok) throw new Error('Singleplayer button missing after reload: ' + JSON.stringify(sp2));
  await waitButton(/Play Selected World/i, 30000);
  await settle(800);
  const listInfo = await page.evaluate(() => ({
    worlds: (window.game.screens.current.worlds || []).map((w) => ({ key: w.key, name: w.name, seed: w.seed, server: w.server, realServer: w.realServer })),
  }));
  const picked = await page.evaluate((name) => {
    const s = window.game.screens.current;
    const i = (s.worlds || []).findIndex((w) => w.name === name);
    if (i >= 0) s.selected = i;
    const b = (s.buttons || []).find((x) => /Play Selected World/i.test(x.label || ''));
    if (b) b.onClick();
    return i;
  }, WORLD_NAME);
  report.proof.reloadList = { picked, ...listInfo };
  step('worldListedAfterReload', picked >= 0 && listInfo.worlds[picked]?.realServer === true, listInfo.worlds);

  let reopened = false;
  const reopenStart = Date.now();
  while (Date.now() - reopenStart < 90000) {
    await settle(1000);
    const st = await page.evaluate(() => {
      const g = window.game;
      return { inWorld: !!g.inWorld, done: !!g.doneLoadingTerrain, modern: !!g.modernServer, hasServer: !!g.pumpkinServer, chunks: g.world?.chunks?.size ?? 0, screen: !!g.screens.current };
    });
    if (st.inWorld && st.done && st.hasServer && st.chunks > 5) { reopened = true; break; }
  }
  if (!reopened) step('reopenWorld', false, 'world did not re-enter inWorld after reload');
  else {
    await waitNoScreen(20000);
    await settle(1200);
    const after = await page.evaluate(({ t, p }) => {
      const g = window.game;
      const st = g.pumpkinServer?.stats?.();
      return {
        pos: g.player ? { x: g.player.x, y: g.player.y, z: g.player.z } : null,
        blockState: t ? g.world.getState(t.x, t.y, t.z) : null,
        placedBlockState: p ? g.world.getState(p.x, p.y, p.z) : null,
        chunks: g.world?.chunks?.size ?? 0,
        modern: !!g.modernServer,
        stats: st ? { wasmMB: st.wasmMB, tickCalls: st.tick.calls } : null,
      };
    }, { t: target, p: placePos });
    const movedBack = after.pos && Math.hypot(after.pos.x - afterWalk.x, after.pos.z - afterWalk.z) < 1.0;
    report.proof.reopen = { reopened: true, before: afterWalk, after };
    step('reopenWorld', true, { pos: after.pos, chunks: after.chunks, tickCalls: after.stats?.tickCalls });
    step('playerPositionPersisted', movedBack === true, { saved: afterWalk, loaded: after.pos });
    if (target) {
      // The server must send its authoritative block back. If the client only
      // changed its local copy, the original state returns after reload.
      const persisted = after.blockState === 0 || (placedState !== null && placedState !== 0 && after.blockState === placedState);
      report.proof.blockPersistence = { target, originalState: target.state, afterSaveState: brokenState ?? null, placedState, afterReloadState: after.blockState, persisted: !!persisted };
      step('blockEditPersisted', persisted === true,
        persisted ? { state: after.blockState } : { original: target.state, expected: 0, gotAfterReload: after.blockState, note: 'client changed its local copy only; the Pumpkin server never received a 26.3 player_action/use_item_on packet' });
    }
  }

  await shot('world-after-reload.png');
  report.finished = new Date().toISOString();
  const failed = Object.entries(report.steps).filter(([, v]) => v.pass !== true && v.pass !== 'skip');
  report.summary = { passed: Object.values(report.steps).filter((v) => v.pass === true).length, failed: failed.length, failedSteps: failed.map(([k]) => k) };
  writeFileSync(join(OUT, 'report.json'), JSON.stringify(report, null, 2));
  console.log('\nSUMMARY', JSON.stringify(report.summary));
  console.log('report:', join(OUT, 'report.json'), 'screenshots:', join(OUT, 'world-joined.png'), join(OUT, 'world-after-reload.png'));
  await browser.close();
  server.close();
  process.exit(failed.length ? 1 : 0);
} catch (e) {
  report.errors.push('fatal: ' + String((e && e.stack) || e));
  report.finished = new Date().toISOString();
  const failed = Object.entries(report.steps).filter(([, v]) => v.pass !== true && v.pass !== 'skip');
  report.summary = { passed: Object.values(report.steps).filter((v) => v.pass === true).length, failed: failed.length, failedSteps: failed.map(([k]) => k), fatal: String((e && e.message) || e) };
  try { await shot('failure.png'); } catch {}
  writeFileSync(join(OUT, 'report.json'), JSON.stringify(report, null, 2));
  console.error('\nE2E FAILED:', String((e && e.message) || e));
  console.error('report:', join(OUT, 'report.json'));
  try { if (browser) await browser.close(); } catch {}
  server.close();
  process.exit(1);
}
