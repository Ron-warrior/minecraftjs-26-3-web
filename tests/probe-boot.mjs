import { chromium } from "playwright";
const URL = process.env.BENCH_URL || "http://127.0.0.1:3000/";
const api = process.argv[2] || "webgpu";
const profile = process.env.BENCH_PROFILE || "/tmp/bench-profile";
const flagSets = {
  "angle-swift": ["--use-angle=swiftshader","--enable-unsafe-swiftshader","--ignore-gpu-blocklist","--enable-unsafe-webgpu"],
  "vulkan-swift": ["--use-vulkan=swiftshader","--enable-features=Vulkan","--enable-unsafe-webgpu","--ignore-gpu-blocklist","--enable-unsafe-swiftshader"],
  "vulkan-angle": ["--use-angle=vulkan","--enable-features=Vulkan","--enable-unsafe-webgpu","--ignore-gpu-blocklist"],
  "gl-egl": ["--use-gl=angle","--use-angle=swiftshader-webgl","--enable-unsafe-webgpu","--ignore-gpu-blocklist","--enable-unsafe-swiftshader"],
};
const args = [...(flagSets[process.env.BENCH_FLAGS] || flagSets["angle-swift"]), "--disable-dev-shm-usage", "--no-sandbox"];
console.log("flags:", process.env.BENCH_FLAGS || "angle-swift");
const ctx = await chromium.launchPersistentContext(profile, {
  headless: true, viewport: { width: 1280, height: 800 }, args,
});
const page = ctx.pages()[0] || await ctx.newPage();
const logs = [];
page.on("console", (m) => logs.push(m.type() + ": " + m.text().slice(0, 300)));
page.on("pageerror", (e) => logs.push("PAGEERROR: " + String(e).slice(0, 400)));
page.on("requestfailed", (r) => logs.push("REQFAIL: " + r.url().slice(0, 140)));
await page.goto(URL, { waitUntil: "load", timeout: 120000 });
const gpu0 = await page.evaluate(async () => {
  const o = { hasGpu: !!navigator.gpu, secure: window.isSecureContext };
  if (navigator.gpu) {
    const a = await navigator.gpu.requestAdapter({ powerPreference: "high-performance" });
    o.adapter = !!a;
    if (a) {
      o.info = [a.info?.vendor, a.info?.architecture, a.info?.device, a.info?.description];
      const d = await a.requestDevice();
      o.device = !!d;
      // Full mini-pass: submit a few frames of real work and see if the device survives.
      d.lost.then((i) => { window.__lostInfo = i && i.message; });
      const canvas = document.createElement("canvas"); canvas.width = 640; canvas.height = 400;
      document.body.appendChild(canvas);
      const cx = canvas.getContext("webgpu");
      cx.configure({ device: d, format: navigator.gpu.getPreferredCanvasFormat(), alphaMode: "opaque" });
      const mod = d.createShaderModule({ code: `@vertex fn vs(@builtin(vertex_index) i:u32)->@builtin(position) vec4f{var p=array(vec2f(-1.,-1.),vec2f(3.,-1.),vec2f(-1.,3.));return vec4f(p[i],0.,1.);} @fragment fn fs()->@location(0) vec4f{return vec4f(1.,0.,0.,1.);}` });
      const pipe = d.createRenderPipeline({ layout: "auto", vertex: { module: mod, entryPoint: "vs" }, fragment: { module: mod, entryPoint: "fs", targets: [{ format: navigator.gpu.getPreferredCanvasFormat() }] }, primitive: { topology: "triangle-list" } });
      for (let f = 0; f < 5; f++) {
        const enc = d.createCommandEncoder();
        const pass = enc.beginRenderPass({ colorAttachments: [{ view: cx.getCurrentTexture().createView(), loadOp: "clear", clearValue: { r: 1, g: 0, b: 0, a: 1 }, storeOp: "store" }] });
        pass.setPipeline(pipe); pass.draw(3); pass.end();
        d.queue.submit([enc.finish()]);
        await d.queue.onSubmittedWorkDone();
      }
      o.miniPass = "ok";
      o.lostAfter = window.__lostInfo || null;
    }
  }
  return o;
}).catch((e) => ({ err: String(e) }));
console.log("probe gpu:", JSON.stringify(gpu0));
await page.evaluate((a) => {
  try {
    const cur = JSON.parse(localStorage.getItem("minecraftjs.settings") || "{}");
    localStorage.setItem("minecraftjs.settings", JSON.stringify({ ...cur, graphicsApi: a, maxFps: 0, enableVsync: false }));
  } catch {}
}, api);
await page.reload({ waitUntil: "load" });
await page.waitForTimeout(1500);
await page.evaluate(() => { document.getElementById("ownChk")?.click(); document.getElementById("ownBtn")?.click(); }).catch(() => {});
for (let i = 0; i < 60; i++) {
  await page.waitForTimeout(2000);
  const st = await page.evaluate(() => ({
    hasGame: !!window.game,
    device: window.game?.device?.name || null,
    sel: window.game?.device?.graphicsSelection || null,
    loading: document.getElementById("loading-text")?.textContent || null,
    err: document.getElementById("loading")?.classList?.contains("error") || false,
  })).catch((e) => ({ evalErr: String(e).slice(0, 150) }));
  console.log("[t" + i * 2 + "s]", JSON.stringify(st));
  if (st.hasGame) break;
}
console.log("--- logs tail ---");
console.log(logs.slice(-25).join("\n"));
await page.screenshot({ path: "artifacts/shots/probe-boot-" + api + ".png" }).catch(() => {});
await ctx.close();
process.exit(0);
