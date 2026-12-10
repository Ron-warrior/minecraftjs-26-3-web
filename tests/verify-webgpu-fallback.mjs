// verify-webgpu-fallback.mjs — force a real WebGPU device loss and check
// that the game restarts once on WebGL 2 without a reload loop.
// Usage: PLAYWRIGHT_BROWSERS_PATH=/tmp/pwcache node tests/verify-webgpu-fallback.mjs
import { chromium } from "playwright";
import { mkdirSync } from "node:fs";

const URL = process.env.FALLBACK_URL || "http://127.0.0.1:3000/";
mkdirSync("artifacts/shots", { recursive: true });
const ARGS = [
  "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist",
  "--enable-unsafe-webgpu", "--disable-dev-shm-usage", "--no-sandbox",
];
const browser = await chromium.launch({ args: ARGS });
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
const log = [];
page.on("console", (m) => log.push(m.type() + ": " + m.text().slice(0, 260)));
page.on("pageerror", (e) => log.push("pageerror: " + String(e).slice(0, 300)));
let navigations = 0;
page.on("framenavigated", (f) => { if (f === page.mainFrame()) navigations++; });

await page.goto(URL, { waitUntil: "load", timeout: 120000 });
await page.evaluate(() => {
  localStorage.setItem("mc-own", "yes");
  sessionStorage.removeItem("minecraftjs.webgpuDeviceLost");
  const cur = JSON.parse(localStorage.getItem("minecraftjs.settings") || "{}");
  localStorage.setItem("minecraftjs.settings", JSON.stringify({ ...cur, graphicsApi: "webgpu" }));
}).catch(() => {});

async function waitForGame(label, timeoutMs = 180000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    const st = await page.evaluate(() => ({
      hasGame: !!window.game,
      screen: window.game?.screens?.current?.constructor?.name || null,
      device: window.game?.device?.name || null,
      api: window.game?.settings?.graphicsApi || null,
      loading: document.getElementById("loading-text")?.textContent || "",
    })).catch(() => ({ hasGame: false }));
    if (st.hasGame && st.screen) return st;
    if (/Failed/.test(st.loading || "")) throw new Error(label + " failed to load: " + st.loading);
    await page.waitForTimeout(1000);
  }
  throw new Error(label + ": timed out waiting for game");
}

// Boot 1: WebGPU first. The assets come from the CDN, so first run is slow.
await page.reload({ waitUntil: "load" });
const boot1 = await waitForGame("boot1");
console.log("BOOT1", JSON.stringify(boot1), "nav:", navigations);
// The game booted on WebGL 2 even with `webgpu` saved. That means WebGPU
// failed or was lost before the first screen, so the fallback already ran.
// In that case verify the saved state and the one-reload rule instead of
// forcing a second loss.
if (boot1.api === "webgl2") {
  const st = await page.evaluate(() => ({
    savedApi: JSON.parse(localStorage.getItem("minecraftjs.settings") || "{}").graphicsApi || null,
    fallback: sessionStorage.getItem("minecraftjs.webgpuDeviceLost"),
    device: window.game.device.name,
    screen: window.game.screens.current.constructor.name,
  }));
  const navAtCheck = navigations;
  await page.waitForTimeout(15000);
  const stAfter = await page.evaluate(() => window.game?.device?.name || null).catch(() => null);
  console.log("EARLY_LOSS_STATE", JSON.stringify(st), "deviceAfter:", stAfter, "navDelta:", navigations - navAtCheck);
  console.log("WARN", log.filter((l) => l.includes("WebGPU device lost")).join(" | ") || "(none)");
  await page.screenshot({ path: "artifacts/shots/verify-webgpu-fallback.png" }).catch(() => {});
  const ok = st.savedApi === "webgl2" && st.fallback === "1" && st.device === "WebGL 2" && stAfter === "WebGL 2" && (navigations - navAtCheck) === 0;
  console.log("RESULT:", ok ? "PASS (early loss)" : "FAIL");
  console.log("LOGTAIL", log.slice(-15).join("\n"));
  await browser.close();
  process.exit(ok ? 0 : 1);
}

const before = await page.evaluate(() => ({
  savedApi: JSON.parse(localStorage.getItem("minecraftjs.settings") || "{}").graphicsApi || null,
  fallback: sessionStorage.getItem("minecraftjs.webgpuDeviceLost"),
}));
console.log("BEFORE_LOSS", JSON.stringify(before));

// Force the loss on the live device, exactly as browsers do on GPU crash.
const navAtLoss = navigations;
await page.evaluate(() => { window.game.device.device.destroy(); });
console.log("LOSS_FORCED nav:", navAtLoss);

// Boot 2: the handler should save webgl2, show the switching text, reload once.
let sawSwitchText = false;
let sawLostError = false;
const t0 = Date.now();
let st2 = null;
while (Date.now() - t0 < 180000) {
  st2 = await page.evaluate(() => ({
    hasGame: !!window.game,
    screen: window.game?.screens?.current?.constructor?.name || null,
    device: window.game?.device?.name || null,
    api: window.game?.settings?.graphicsApi || null,
    savedApi: JSON.parse(localStorage.getItem("minecraftjs.settings") || "{}").graphicsApi || null,
    fallback: sessionStorage.getItem("minecraftjs.webgpuDeviceLost"),
    loading: document.getElementById("loading-text")?.textContent || "",
    loadingVisible: getComputedStyle(document.getElementById("loading")).display !== "none",
  })).catch(() => null);
  if (st2) {
    if (/switching to WebGL 2/.test(st2.loading)) sawSwitchText = true;
    if (/device lost — WebGL 2 is unavailable/.test(st2.loading)) sawLostError = true;
    if (st2.hasGame && st2.screen) break;
  }
  await page.waitForTimeout(800);
}
console.log("BOOT2", JSON.stringify(st2), "nav:", navigations, "navDelta:", navigations - navAtLoss);
console.log("SWITCH_TEXT", sawSwitchText, "LOST_ERROR", sawLostError);
console.log("WARN", log.filter((l) => l.includes("WebGPU device lost")).join(" | ") || "(none)");

// Loop check: watch another 15 seconds. A correct run stays on WebGL 2.
await page.waitForTimeout(15000);
const st3 = await page.evaluate(() => ({
  hasGame: !!window.game,
  screen: window.game?.screens?.current?.constructor?.name || null,
  device: window.game?.device?.name || null,
  api: window.game?.settings?.graphicsApi || null,
})).catch(() => null);
console.log("AFTER_WAIT", JSON.stringify(st3), "nav:", navigations, "navDelta:", navigations - navAtLoss);
await page.screenshot({ path: "artifacts/shots/verify-webgpu-fallback.png" }).catch(() => {});

const ok = st2?.device === "WebGL 2" && st2?.api === "webgl2" && st2?.savedApi === "webgl2"
  && st2?.fallback === "1" && (navigations - navAtLoss) === 1 && st3?.device === "WebGL 2";
console.log("RESULT:", ok ? "PASS" : "FAIL");
console.log("LOGTAIL", log.slice(-15).join("\n"));
await browser.close();
process.exit(ok ? 0 : 1);
