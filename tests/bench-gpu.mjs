#!/usr/bin/env node
// bench-gpu.mjs — measure WebGL 2 vs WebGPU in the same single-player world.
// Usage: PLAYWRIGHT_BROWSERS_PATH=/tmp/pwcache LD_LIBRARY_PATH=... node tests/bench-gpu.mjs [label]
// The world is created once (WebGL 2), then loaded by both backends from the
// same browser profile, so seed, spawn and loaded chunks match. Menus are
// driven by code (button click()), not pixels. Fixed camera + no movement
// during the capture window.
import { chromium } from "playwright";
import { writeFileSync, mkdirSync } from "node:fs";

const LABEL = process.argv[2] || "run";
const URL = process.env.BENCH_URL || "http://127.0.0.1:3000/";
const SECONDS = Number(process.env.BENCH_SECONDS || 8);
const SETTLE_MS = Number(process.env.BENCH_SETTLE_MS || 20000);
const PROFILE_DIR = process.env.BENCH_PROFILE || "/tmp/bench-profile";
mkdirSync("artifacts/shots", { recursive: true });

const ARGS = [
  "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist",
  "--enable-unsafe-webgpu", "--disable-dev-shm-usage", "--no-sandbox",
];
// BENCH_ONLY=gl|gpu runs one pass only (the world must already exist in the profile).

async function boot(page, api) {
  await page.goto(URL, { waitUntil: "load", timeout: 120000 });
  await page.evaluate((a) => {
    try {
      const cur = JSON.parse(localStorage.getItem("minecraftjs.settings") || "{}");
      localStorage.setItem("minecraftjs.settings", JSON.stringify({ ...cur, graphicsApi: a, maxFps: 0, enableVsync: false, renderDistance: 4, simulationDistance: 4, fancyGraphics: true, fabulousGraphics: false, smoothLighting: true }));
    } catch {}
  }, api);
  await page.reload({ waitUntil: "load" });
  await page.waitForTimeout(1200);
  await page.evaluate(() => { document.getElementById("ownChk")?.click(); document.getElementById("ownBtn")?.click(); }).catch(() => {});
  for (let i = 0; i < 240; i++) {
    await page.waitForTimeout(1000);
    const ok = await page.evaluate(() => !!(window.game && window.game.screens && window.game.screens.current)).catch(() => false);
    if (ok) break;
  }
  return page.evaluate(() => ({
    device: window.game?.device?.name || null,
    sel: window.game?.device?.graphicsSelection || null,
  })).catch(() => ({}));
}

async function clickButton(page, labelRe) {
  return page.evaluate((src) => {
    const g = window.game; const scr = g?.screens?.current; if (!scr) return "no screen";
    const re = new RegExp(src, "i");
    for (const b of scr.buttons || []) {
      if (re.test(b.label || "")) {
        // Button.mouseDown(mx, my, game) fires onClick when hovered+enabled.
        const cx = b.x + Math.floor(b.w / 2), cy = b.y + Math.floor(b.h / 2);
        if (typeof b.mouseDown === "function") b.mouseDown(cx, cy, g);
        else if (b.onClick) b.onClick(b);
        return "clicked:" + b.label;
      }
    }
    return "notfound:" + (scr.buttons || []).map((b) => b.label).join("|");
  }, labelRe).catch((e) => "err:" + String(e).slice(0, 150));
}

async function waitInWorld(page, ms = 180000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const st = await page.evaluate(() => ({ inWorld: !!window.game?.inWorld })).catch(() => ({}));
    if (st.inWorld) return st;
    await page.waitForTimeout(2000);
  }
  return { inWorld: false };
}

async function openSingleplayer(page) {
  let r = await clickButton(page, "singleplayer");
  console.log("  click singleplayer:", r);
  for (let i = 0; i < 30; i++) {
    await page.waitForTimeout(1000);
    const hasCreate = await page.evaluate(() => (window.game?.screens?.current?.buttons || []).some((b) => /create/i.test(b.label || ""))).catch(() => false);
    if (hasCreate) break;
  }
}

async function createWorld(page) {
  await openSingleplayer(page);
  for (let i = 0; i < 30; i++) {
    await page.waitForTimeout(1000);
    const lbls = await page.evaluate(() => (window.game?.screens?.current?.buttons || []).map((b) => b.label)).catch(() => []);
    if (lbls.some((l) => /create/i.test(l || ""))) break;
  }
  console.log("  click create:", await clickButton(page, "create new world|create"));
  let createReady = false;
  for (let i = 0; i < 30 && !createReady; i++) {
    await page.waitForTimeout(1000);
    createReady = await page.evaluate(() => {
      const scr = window.game?.screens?.current;
      return !!(scr && scr.nameField && typeof scr.create === "function");
    }).catch(() => false);
  }
  const r = await page.evaluate(async () => {
    const scr = window.game.screens.current;
    if (!scr || !scr.nameField || typeof scr.create !== "function")
      return "not create screen: buttons=" + (scr?.buttons || []).map((b) => b.label).join("|");
    scr.nameField.text = "BenchWorld";
    if (scr.seedField) scr.seedField.text = "12345";
    await scr.create();
    return "created";
  }).catch((e) => "err:" + String(e).slice(0, 250));
  console.log("  create():", r);
}

async function loadWorld(page) {
  await openSingleplayer(page);
  const r = await page.evaluate(async () => {
    const scr = window.game.screens.current;
    if (!scr || typeof scr.play !== "function") return "not sp: buttons=" + (scr?.buttons || []).map((b) => b.label).join("|");
    scr.worlds = scr.worlds || [];
    if (!scr.worlds.length) return "no worlds";
    scr.selected = 0;
    await scr.play(scr.worlds[0]);
    return "playing:" + scr.worlds[0].name;
  }).catch((e) => "err:" + String(e).slice(0, 250));
  console.log("  play():", r);
}

async function measure(page, tag) {
  await page.waitForTimeout(SETTLE_MS);
  const snap = await page.evaluate(() => {
    const g = window.game;
    return {
      device: g.device?.name, w: g.device?.width, h: g.device?.height,
      pos: g.player ? [+g.player.x.toFixed(2), +g.player.y.toFixed(2), +g.player.z.toFixed(2)] : null,
      yaw: g.player?.yaw, pitch: g.player?.pitch,
      chunks: g.world?.chunks?.size, sections: g.renderer?.sections?.size,
      visible: g.renderer?.visibleSections,
      visibleList: g.renderer?.visibleList ? g.renderer.visibleList.count : null,
      settings: { rd: g.settings?.renderDistance, api: g.settings?.graphicsApi, potato: g.settings?.superPotato },
      drawCount: g.device?.drawCount,
    };
  }).catch((e) => ({ error: String(e).slice(0, 200) }));
  console.log(`[${tag}] snapshot:`, JSON.stringify(snap));
  await page.screenshot({ path: `artifacts/shots/bench-${tag}.png` }).catch(() => {});
  const cap = await page.evaluate(async (secs) => {
    const g = window.game;
    if (!g.microprofile) return { error: "no microprofile" };
    let px = null, py = null, pz = null;
    const hold = setInterval(() => {
      try {
        const p = g.player; if (!p) return;
        if (px === null) { px = p.x; py = p.y; pz = p.z; }
        p.x = px; p.y = py; p.z = pz;
        p.yaw = 45; p.pitch = -10; p.prevYaw = 45; p.prevPitch = -10;
        p.vx = 0; p.vy = 0; p.vz = 0; p.onGround = true;
      } catch {}
    }, 33);
    const prof = g.microprofile({ seconds: secs, limit: 3600 });
    await new Promise((r) => setTimeout(r, secs * 1000 + 2000));
    clearInterval(hold);
    const dump = prof.dump();
    try { prof.stop(); } catch {}
    return dump;
  }, SECONDS).catch((e) => ({ error: String(e).slice(0, 400) }));
  await page.screenshot({ path: `artifacts/shots/bench-${tag}-after.png` }).catch(() => {});
  return { snap, cap };
}

function summarize(r) {
  const t = r?.cap?.timings || {};
  const f = r?.cap?.frames || [];
  const intervals = f.map((x) => x.intervalMs).filter((v) => v != null);
  const mean = intervals.length ? intervals.reduce((a, b) => a + b, 0) / intervals.length : null;
  const d = t.draw || {};
  return {
    ok: !r?.cap?.error, device: r?.snap?.device, snapshot: r?.snap,
    frames: r?.cap?.frameCount, durationMs: Math.round(r?.cap?.durationMs || 0),
    meanIntervalMs: mean ? +mean.toFixed(2) : null,
    fps: mean ? +(1000 / mean).toFixed(1) : null,
    p50: r?.cap?.renderIntervalMs?.p50, p95: r?.cap?.renderIntervalMs?.p95,
    draw: { calls: d.calls, selfMs: d.selfMs ? +d.selfMs.toFixed(1) : d.selfMs, pipelines: d.pipelines },
    frame: t.frame ? { selfMs: +t.frame.selfMs.toFixed(1), calls: t.frame.calls } : null,
    worldRender: t.worldRender ? { selfMs: +t.worldRender.selfMs.toFixed(1) } : null,
    error: r?.cap?.error || null,
  };
}

// ---- pass 1: create the world with WebGL 2, measure WebGL 2 ----
const ONLY = process.env.BENCH_ONLY || "";
const ctx1 = ONLY === "gpu" ? null : await chromium.launchPersistentContext(PROFILE_DIR, { headless: true, viewport: { width: 1280, height: 800 }, args: ARGS, executablePath: process.env.BENCH_EXE || undefined });
const page1 = ctx1 ? await ctx1.newPage() : null;
const log1 = [];
if (page1) page1.on("pageerror", (e) => log1.push("pageerror: " + String(e).slice(0, 220)));
let glResult = null, gpuResult = null;
if (ctx1) {
try {
  console.log("[gl] boot:", JSON.stringify(await boot(page1, "webgl2")));
  await createWorld(page1);
  console.log("[gl] inWorld:", JSON.stringify(await waitInWorld(page1)));
  const m = await measure(page1, "gl");
  glResult = summarize(m);
} catch (e) { console.log("[gl] FAILED:", String(e).slice(0, 400)); glResult = { ok: false, error: String(e).slice(0, 400) }; }
console.log("\n=== GL (webgl2) ==="); console.log(JSON.stringify(glResult, null, 1));
await ctx1.close().catch(() => {});
}

// ---- pass 2: same profile, load the same world with WebGPU ----
const ctx2 = ONLY === "gl" ? null : await chromium.launchPersistentContext(PROFILE_DIR, { headless: true, viewport: { width: 1280, height: 800 }, args: ARGS, executablePath: process.env.BENCH_EXE || undefined });
const page2 = ctx2 ? await ctx2.newPage() : null;
const log2 = [];
if (page2) page2.on("pageerror", (e) => log2.push("pageerror: " + String(e).slice(0, 220)));
if (ctx2) try {
  console.log("[gpu] boot:", JSON.stringify(await boot(page2, "webgpu")));
  await loadWorld(page2);
  console.log("[gpu] inWorld:", JSON.stringify(await waitInWorld(page2)));
  const m = await measure(page2, "gpu");
  gpuResult = summarize(m);
} catch (e) { console.log("[gpu] FAILED:", String(e).slice(0, 400)); gpuResult = { ok: false, error: String(e).slice(0, 400) }; }
console.log("\n=== GPU (webgpu) ==="); console.log(JSON.stringify(gpuResult, null, 1));
if (ctx2) await ctx2.close().catch(() => {});

const out = { label: LABEL, when: new Date().toISOString(), seconds: SECONDS, settleMs: SETTLE_MS, results: { gl: glResult, gpu: gpuResult }, errors: { gl: log1.slice(-8), gpu: log2.slice(-8) } };
writeFileSync(`artifacts/reports/bench-${LABEL}.json`, JSON.stringify(out, null, 2));
console.log("\nwrote artifacts/reports/bench-" + LABEL + ".json");
process.exit(0);
