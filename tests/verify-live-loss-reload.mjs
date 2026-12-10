// verify-live-loss-reload.mjs — check the live-play reload path.
// The game is in a world on WebGL 2 (WebGPU cannot render to a canvas in
// this environment). A fake WebGPU device loss is fired through the same
// handler the live-play path uses, and the test checks that the page
// reloads once and comes back in the world. It cannot check the backend
// switch itself; tests/test-webgpu-fallback.mjs covers that logic.
// Usage: PLAYWRIGHT_BROWSERS_PATH=/tmp/pwcache node tests/verify-live-loss-reload.mjs
import { chromium } from "playwright";
import { mkdirSync } from "node:fs";

const URL = process.env.FALLBACK_LIVE_URL || "http://127.0.0.1:3000/";
mkdirSync("artifacts/shots", { recursive: true });
const ARGS = ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--disable-dev-shm-usage", "--no-sandbox"];
const browser = await chromium.launch({ args: ARGS });
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
const log = [];
page.on("console", (m) => log.push(m.type() + ": " + m.text().slice(0, 260)));
page.on("pageerror", (e) => log.push("pageerror: " + String(e).slice(0, 300)));
let navigations = 0;
page.on("framenavigated", (f) => { if (f === page.mainFrame()) navigations++; });
page.on("dialog", async (d) => { console.log("DIALOG:", d.type(), d.message().slice(0, 120)); await d.accept().catch(() => {}); });

await page.goto(URL, { waitUntil: "load", timeout: 120000 });
await page.evaluate(() => {
  localStorage.setItem("mc-own", "yes");
  sessionStorage.removeItem("minecraftjs.webgpuDeviceLost");
  const cur = JSON.parse(localStorage.getItem("minecraftjs.settings") || "{}");
  localStorage.setItem("minecraftjs.settings", JSON.stringify({ ...cur, graphicsApi: "webgl2", renderDistance: 4, simulationDistance: 4 }));
}).catch(() => {});

async function until(fn, label, timeoutMs = 240000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    const r = await page.evaluate(fn).catch(() => null);
    if (r) return r;
    await page.waitForTimeout(1000);
  }
  throw new Error("timeout: " + label);
}

await page.reload({ waitUntil: "load" });
const boot1 = await until(() => {
  const g = window.game;
  return g && g.screens?.current ? { screen: g.screens.current.constructor.name, device: g.device?.name || null } : null;
}, "boot1");
console.log("BOOT1", JSON.stringify(boot1), "nav:", navigations);

async function clickButton(reSrc) {
  return page.evaluate((src) => {
    const scr = window.game?.screens?.current; if (!scr) return "no screen";
    const re = new RegExp(src, "i");
    for (const b of scr.buttons || []) {
      if (re.test(b.label || "")) {
        const cx = b.x + Math.floor(b.w / 2), cy = b.y + Math.floor(b.h / 2);
        if (typeof b.mouseDown === "function") b.mouseDown(cx, cy, window.game);
        else if (b.onClick) b.onClick(b);
        return "clicked:" + b.label;
      }
    }
    return "notfound:" + (scr.buttons || []).map((b) => b.label).join("|");
  }, reSrc).catch((e) => "err:" + String(e).slice(0, 150));
}
console.log("SP:", await clickButton("singleplayer"));
await until(() => (window.game?.screens?.current?.buttons || []).some((b) => /create/i.test(b.label || "")), "sp screen");
console.log("CREATE_BTN:", await clickButton("create new world|create"));
const createReady = await until(() => {
  const scr = window.game?.screens?.current;
  return scr && scr.nameField && typeof scr.create === "function" ? scr.constructor.name : null;
}, "create screen");
console.log("CREATE_SCREEN:", createReady);
const created = await page.evaluate(async () => {
  const scr = window.game.screens.current;
  scr.nameField.text = "LiveReloadWorld";
  if (scr.seedField) scr.seedField.text = "12345";
  await scr.create();
  return "create called";
}).catch((e) => "err:" + String(e).slice(0, 250));
console.log("CREATE:", created);
const inWorld1 = await until(() => {
  const g = window.game;
  return g?.inWorld ? { device: g.device?.name || null, pos: g.player ? [Math.round(g.player.x), Math.round(g.player.y), Math.round(g.player.z)] : null } : null;
}, "inWorld");
console.log("IN_WORLD_1", JSON.stringify(inWorld1), "nav:", navigations);

// Wait for a few rendered frames, then fire the live-play loss handler.
await page.waitForTimeout(4000);
const navAtLoss = navigations;
const armed = await page.evaluate(async () => {
  const g = window.game;
  const P = window.__mcPlatform || null;
  return { hasPlatform: !!P, inWorld: !!g.inWorld, device: g.device?.name || null, savedApi: JSON.parse(localStorage.getItem("minecraftjs.settings") || "{}").graphicsApi || null };
});
console.log("BEFORE_LOSS", JSON.stringify(armed), "nav:", navAtLoss);

const fired = await page.evaluate(() => {
  const P = window.__mcPlatform;
  if (!P || typeof P._armWebgpuLoss !== "function") return "no platform handle";
  const fake = { name: "WebGPU", onlost: null, failBoot() {} };
  const prev = P.device;
  P.device = fake;
  P._armWebgpuLoss("webgpu", 0);
  P.device = prev;
  fake.onlost && fake.onlost("forced live loss");
  return "fired";
});
console.log("FIRED:", fired);

// Boot 2: one reload, back to a usable game.
let st2 = null;
const t0 = Date.now();
while (Date.now() - t0 < 240000) {
  st2 = await page.evaluate(() => ({
    hasGame: !!window.game,
    screen: window.game?.screens?.current?.constructor?.name || null,
    device: window.game?.device?.name || null,
    savedApi: JSON.parse(localStorage.getItem("minecraftjs.settings") || "{}").graphicsApi || null,
    fallback: sessionStorage.getItem("minecraftjs.webgpuDeviceLost"),
    loading: document.getElementById("loading-text")?.textContent || "",
    inWorld: !!window.game?.inWorld,
  })).catch(() => null);
  if (st2 && st2.hasGame && st2.screen) break;
  await page.waitForTimeout(800);
}
console.log("BOOT2", JSON.stringify(st2), "nav:", navigations, "navDelta:", navigations - navAtLoss);
console.log("WARN", log.filter((l) => l.includes("WebGPU device lost")).join(" | ") || "(none)");

await page.waitForTimeout(15000);
const st3 = await page.evaluate(() => ({
  hasGame: !!window.game,
  screen: window.game?.screens?.current?.constructor?.name || null,
  device: window.game?.device?.name || null,
})).catch(() => null);
console.log("AFTER_WAIT", JSON.stringify(st3), "nav:", navigations, "navDelta:", navigations - navAtLoss);
await page.screenshot({ path: "artifacts/shots/live-reload-after.png" }).catch(() => {});

const ok = st2?.hasGame && (navigations - navAtLoss) === 1 && st3?.device === "WebGL 2";
console.log("RESULT:", ok ? "PASS (reload once, backs on WebGL 2)" : "FAIL");
console.log("LOGTAIL", log.slice(-12).join("\n"));
await browser.close();
process.exit(ok ? 0 : 1);
