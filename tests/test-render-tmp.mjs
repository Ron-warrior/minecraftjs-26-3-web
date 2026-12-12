import { chromium } from "playwright";
import { mkdirSync } from "node:fs";
const URL = "http://127.0.0.1:3000/";
mkdirSync("artifacts/shots", { recursive: true });
const ARGS = ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--disable-dev-shm-usage", "--no-sandbox"];
const browser = await chromium.launch({ args: ARGS });
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
page.on("console", (m) => { if (m.type()==="error") console.log("ERR:", m.text().slice(0,200)); });
page.on("pageerror", (e) => console.log("PAGEERR:", String(e).slice(0,200)));
await page.goto(URL, { waitUntil: "load", timeout: 120000 });
await page.evaluate(() => {
  localStorage.setItem("mc-own", "yes");
  const cur = JSON.parse(localStorage.getItem("minecraftjs.settings") || "{}");
  localStorage.setItem("minecraftjs.settings", JSON.stringify({ ...cur, graphicsApi: "webgl2", renderDistance: 8, simulationDistance: 8 }));
});
await page.reload({ waitUntil: "load" });
async function until(fn, timeoutMs = 120000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    const r = await page.evaluate(fn).catch(() => null);
    if (r) return r;
    await page.waitForTimeout(1000);
  }
  throw new Error("timeout");
}
await until(() => window.game && window.game.screens?.current ? true : null);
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
  }, reSrc);
}
console.log("SP:", await clickButton("singleplayer"));
await until(() => (window.game?.screens?.current?.buttons || []).some((b) => /create/i.test(b.label || "")));
console.log("CREATE_BTN:", await clickButton("create new world|create"));
await until(() => { const scr = window.game?.screens?.current; return scr && scr.nameField && typeof scr.create === "function" ? true : null; });
await page.evaluate(() => { const scr = window.game.screens.current; scr.nameField.text = "RenderTest"; if (scr.seedField) scr.seedField.text = "55"; });
await page.evaluate(async () => { await window.game.screens.current.create(); });
const inWorld = await until(() => window.game?.inWorld ? { pos: [Math.round(window.game.player.x), Math.round(window.game.player.y), Math.round(window.game.player.z)] } : null);
console.log("IN_WORLD", JSON.stringify(inWorld));
await page.waitForTimeout(8000);
await page.screenshot({ path: "artifacts/shots/level.png" });
await page.evaluate(() => { const g=window.game; g.player.pitch = 90; });
await page.waitForTimeout(1000);
await page.screenshot({ path: "artifacts/shots/down.png" });
await page.evaluate(() => { const g=window.game; g.player.pitch = -90; });
await page.waitForTimeout(1000);
await page.screenshot({ path: "artifacts/shots/up.png" });
await page.evaluate(() => { const g=window.game; g.player.pitch = 0; });
const st = await page.evaluate(() => {
  const r = window.game.renderer;
  return { renderDistance: r.renderDistance, visibleSections: r.visibleSections, cullerEnabled: r.culler.enabled, reachedCount: r.culler.reachedCount, sections: r.sections.size };
});
console.log("STATE", JSON.stringify(st));
await browser.close();
console.log("DONE");
PY