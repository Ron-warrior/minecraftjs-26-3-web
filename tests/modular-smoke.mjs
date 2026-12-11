// Modular smoke: title loads core only, first Singleplayer click downloads
// the module and opens the world list, Modules screen opens.
import { chromium } from "playwright";
const URL = process.argv[2] || "http://127.0.0.1:8791/play.html";
const profile = "/tmp/modular-profile-" + Date.now();
const ctx = await chromium.launchPersistentContext(profile, {
  headless: true, viewport: { width: 1280, height: 800 },
  args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--disable-dev-shm-usage", "--no-sandbox"],
});
const page = await ctx.newPage();
const log = [];
page.on("console", (m) => log.push(m.type() + ": " + m.text().slice(0, 240)));
page.on("pageerror", (e) => log.push("pageerror: " + String(e).slice(0, 400)));
page.on("request", (r) => { if (/modules\//.test(r.url())) log.push("REQ " + r.url()); });
await page.goto(URL, { waitUntil: "domcontentloaded", timeout: 60000 }).catch((e) => log.push("goto: " + e.message));
await page.evaluate(() => { document.getElementById("ownChk")?.click(); document.getElementById("ownBtn")?.click(); }).catch(() => {});
const screenName = () => page.evaluate(() => window.game?.screens?.current?.constructor?.name || null);
for (let i = 0; i < 60; i++) {
  await page.waitForTimeout(1500);
  const n = await screenName();
  if (n === "TitleScreen") break;
  if (i % 10 === 0) console.log("[boot", i + "]", n, await page.evaluate(() => document.getElementById("loading-text")?.textContent || ""));
}
console.log("TITLE:", await screenName());
console.log("buttons:", await page.evaluate(() => {
  const g = window.game; if (!g) return null;
  return g.screens.current.buttons.map((b) => b.label);
}));
// Click Singleplayer (first button) via mouse at its center.
const sp = await page.evaluate(() => {
  const b = window.game.screens.current.buttons.find((x) => /Singleplayer/i.test(x.label));
  return b ? { x: b.x + b.width / 2, y: b.y + b.height / 2, w: window.innerWidth, h: window.innerHeight } : null;
});
console.log("SP button:", JSON.stringify(sp));
if (sp) {
  await page.mouse.click(sp.x * 1280 / sp.w, sp.y * 800 / sp.h);
}
for (let i = 0; i < 40; i++) {
  await page.waitForTimeout(1500);
  const n = await screenName();
  if (i % 5 === 0 || /Singleplayer|SelectWorld|ModuleLoad/.test(n || "")) console.log("[sp", i + "]", n);
  if (n && n !== "TitleScreen" && n !== "ModuleLoadScreen") break;
}
console.log("AFTER SP:", await screenName());
console.log("module requests:", log.filter((l) => l.startsWith("REQ")).slice(0, 6).join(" | "));
console.log("errors:", log.filter((l) => l.startsWith("pageerror") || l.includes("error")).slice(0, 8).join(" | "));
await page.screenshot({ path: "artifacts/shots/modular-sp.png" }).catch(() => {});
await ctx.close().catch(() => {});
