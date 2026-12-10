// Boot check: open play.html, wait for the game, report device + a world load.
import { chromium } from "playwright";
const url = process.env.BENCH_URL || "http://127.0.0.1:3000/";
const profile = process.env.BENCH_PROFILE || "/tmp/boot-profile";
const exe = process.env.BENCH_EXE || undefined;
const ctx = await chromium.launchPersistentContext(profile, {
  headless: true, viewport: { width: 1280, height: 800 },
  args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--enable-unsafe-webgpu", "--disable-dev-shm-usage", "--no-sandbox"],
  executablePath: exe,
});
const page = await ctx.newPage();
const errs = [];
page.on("pageerror", (e) => errs.push(String(e).slice(0, 200)));
page.on("console", (m) => { if (m.type() === "error") errs.push(m.text().slice(0, 200)); });
await page.goto(url, { waitUntil: "domcontentloaded", timeout: 60000 }).catch((e) => errs.push("goto: " + e.message));
await page.waitForTimeout(2000);
await page.evaluate(() => { document.getElementById("ownChk")?.click(); document.getElementById("ownBtn")?.click(); }).catch(() => {});
const snap = async () => page.evaluate(() => {
  const g = globalThis.game;
  return g ? { dev: g.device?.name, inWorld: !!g.inWorld, sel: g.device?.graphicsSelection } : null;
}).catch(() => null);
let s = null;
for (let i = 0; i < 40; i++) {
  s = await snap();
  if (s && s.dev) break;
  await page.waitForTimeout(1500);
}
console.log("BOOT:", JSON.stringify(s));
console.log("HTML:", (await page.content().catch(() => "")).slice(0, 400).replace(/\s+/g, " "));
console.log("ERRS:", JSON.stringify(errs.slice(0, 5)));
await ctx.close().catch(() => {});
