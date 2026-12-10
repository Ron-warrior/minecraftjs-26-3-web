import { chromium } from "playwright";
const browser = await chromium.launch({ args: ["--use-angle=swiftshader","--enable-unsafe-swiftshader","--ignore-gpu-blocklist"] });
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
const log = [];
page.on("console", m => log.push(m.type()+": "+m.text().slice(0,240)));
page.on("pageerror", e => log.push("pageerror: "+String(e).slice(0,400)));
const URL = process.argv[2] || "http://127.0.0.1:3000/";
await page.goto(URL, { waitUntil: "load", timeout: 120000 });
await page.waitForTimeout(2000);
await page.evaluate(() => { document.getElementById("ownChk").click(); document.getElementById("ownBtn").click(); });
let text = "";
for (let i = 0; i < 240; i++) {
  await page.waitForTimeout(1000);
  text = await page.evaluate(() => document.getElementById("loading-text")?.textContent || "");
  if (i % 8 === 0) console.log("[t" + i + "]", text, "| game:", await page.evaluate(() => !!window.game));
  if (/Failed/.test(text)) break;
  if (await page.evaluate(() => !!(window.game && window.game.screens && window.game.screens.current))) break;
}
console.log("FINAL:", text, "game:", await page.evaluate(() => !!window.game));
console.log("screen:", await page.evaluate(() => window.game?.screens?.current?.constructor?.name || null));
await page.mouse.click(640, 371);
await page.waitForTimeout(2500);
console.log("screen2:", await page.evaluate(() => window.game?.screens?.current?.constructor?.name || null));
await page.mouse.click(875, 674);
await page.waitForTimeout(2500);
await page.screenshot({ path: "artifacts/shots/share-create.png" });
console.log("screen3:", await page.evaluate(() => window.game?.screens?.current?.constructor?.name || null));
await page.mouse.click(400, 745);
for (let i = 0; i < 60; i++) {
  await page.waitForTimeout(2000);
  const st = await page.evaluate(() => ({ inWorld: !!window.game?.inWorld, screen: window.game?.screens?.current?.constructor?.name || null }));
  if (i % 5 === 0) console.log("[w" + i + "]", JSON.stringify(st));
  if (st.inWorld) break;
}
await page.waitForTimeout(6000);
await page.screenshot({ path: "artifacts/shots/share-world-file.png" });
console.log("inWorld:", await page.evaluate(() => !!window.game?.inWorld));
console.log("pos:", await page.evaluate(() => JSON.stringify(window.game?.player ? [window.game.player.x, window.game.player.y, window.game.player.z] : null)));
console.log("errors:", log.filter(l => l.startsWith("pageerror") || l.includes("error")).slice(0, 10).join(" | "));
await browser.close();
