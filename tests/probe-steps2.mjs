import { chromium } from "playwright";
const extra = (process.env.PROBE_ARGS || "--enable-unsafe-webgpu").split(" ").filter(Boolean);
const exe = process.env.PROBE_EXE || undefined;
const b = await chromium.launch({ headless: true, args: [...extra, "--disable-dev-shm-usage", "--no-sandbox"], ...(exe ? { executablePath: exe } : {}) });
const p = await b.newPage();
p.on("console", (m) => console.log("PAGE:", m.text().slice(0, 200)));
await p.goto("http://127.0.0.1:3000/", { waitUntil: "domcontentloaded", timeout: 30000 });
const r = await p.evaluate(async () => {
  const log = (s) => console.log("STEP " + s);
  try {
    log("start");
    const a = await navigator.gpu.requestAdapter({ powerPreference: "high-performance" });
    log("adapter " + !!a);
    const d = await a.requestDevice();
    log("device");
    d.lost.then((i) => log("LOST " + (i && i.message)));
    const canvas = document.createElement("canvas"); canvas.width = 320; canvas.height = 200;
    document.body.appendChild(canvas);
    const fmt = navigator.gpu.getPreferredCanvasFormat();
    log("fmt " + fmt);
    const cx = canvas.getContext("webgpu");
    log("ctx " + !!cx);
    cx.configure({ device: d, format: fmt, alphaMode: "opaque" });
    log("configured");
    const mod = d.createShaderModule({ code: `@vertex fn vs(@builtin(vertex_index) i:u32)->@builtin(position) vec4f{var p=array(vec2f(-1.,-1.),vec2f(3.,-1.),vec2f(-1.,3.));return vec4f(p[i],0.,1.);} @fragment fn fs()->@location(0) vec4f{return vec4f(1.,0.,0.,1.);}` });
    log("module");
    const pipe = d.createRenderPipeline({ layout: "auto", vertex: { module: mod, entryPoint: "vs" },
      fragment: { module: mod, entryPoint: "fs", targets: [{ format: fmt }] }, primitive: { topology: "triangle-list" } });
    log("pipeline");
    const enc = d.createCommandEncoder();
    const tex = cx.getCurrentTexture();
    log("texture " + !!tex);
    const pass = enc.beginRenderPass({ colorAttachments: [{ view: tex.createView(), loadOp: "clear", clearValue: { r: 1, g: 0, b: 0, a: 1 }, storeOp: "store" }] });
    log("pass");
    pass.setPipeline(pipe); pass.draw(3); pass.end();
    log("encoded");
    d.queue.submit([enc.finish()]);
    log("submitted");
    await d.queue.onSubmittedWorkDone();
    log("done");
    return "ok";
  } catch (e) {
    log("ERR " + String(e));
    return "err " + String(e);
  }
});
console.log("RESULT:", r);
await b.close();
