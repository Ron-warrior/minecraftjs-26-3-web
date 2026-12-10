import { chromium } from "playwright";
const flagSets = {
  "minimal": [],
  "unsafe-only": ["--enable-unsafe-webgpu"],
  "blocklist-only": ["--ignore-gpu-blocklist"],
  "swiftshader-only": ["--enable-unsafe-swiftshader"],
};
for (const [name, base] of Object.entries(flagSets)) {
  const args = [...base, "--disable-dev-shm-usage", "--no-sandbox"];
  try {
    const b = await chromium.launch({ headless: true, args });
    const p = await b.newPage();
    await p.goto("http://127.0.0.1:3000/", { waitUntil: "domcontentloaded", timeout: 30000 }).catch(() => {});
    const r = await p.evaluate(async () => {
      const out = { hasGpu: !!navigator.gpu };
      try {
        const a = await navigator.gpu.requestAdapter({ powerPreference: "high-performance" });
        out.adapter = !!a;
        if (!a) return out;
        const d = await a.requestDevice();
        let lost = null; d.lost.then((i) => { lost = i && i.message; });
        const canvas = document.createElement("canvas"); canvas.width = 1280; canvas.height = 800;
        document.body.appendChild(canvas);
        const cx = canvas.getContext("webgpu");
        const fmt = navigator.gpu.getPreferredCanvasFormat();
        cx.configure({ device: d, format: fmt, alphaMode: "opaque", usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC });
        const mod = d.createShaderModule({ code: `@vertex fn vs(@builtin(vertex_index) i:u32)->@builtin(position) vec4f{var p=array(vec2f(-1.,-1.),vec2f(3.,-1.),vec2f(-1.,3.));return vec4f(p[i],0.,1.);} @fragment fn fs()->@location(0) vec4f{return vec4f(1.,0.,0.,1.);}` });
        const pipe = d.createRenderPipeline({ layout: "auto", vertex: { module: mod, entryPoint: "vs" },
          fragment: { module: mod, entryPoint: "fs", targets: [{ format: fmt }] }, primitive: { topology: "triangle-list" } });
        const t0 = performance.now();
        for (let f = 0; f < 20; f++) {
          const enc = d.createCommandEncoder();
          const pass = enc.beginRenderPass({ colorAttachments: [{ view: cx.getCurrentTexture().createView(), loadOp: "clear", clearValue: { r: 1, g: 0, b: 0, a: 1 }, storeOp: "store" }] });
          pass.setPipeline(pipe); pass.draw(3); pass.end();
          d.queue.submit([enc.finish()]);
          await d.queue.onSubmittedWorkDone();
        }
        out.frames20Ms = Math.round(performance.now() - t0);
        out.lost = lost;
        // Now the game's shape: depth attachment too.
        const buf = d.createBuffer({ size: 1024 * 1024, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
        const depth = d.createTexture({ size: [1280, 800], format: "depth24plus", usage: GPUTextureUsage.RENDER_ATTACHMENT });
        const enc2 = d.createCommandEncoder();
        const p2 = enc2.beginRenderPass({ colorAttachments: [{ view: cx.getCurrentTexture().createView(), loadOp: "clear", clearValue: { r: 0, g: 1, b: 0, a: 1 }, storeOp: "store" }],
          depthStencilAttachment: { view: depth.createView(), depthLoadOp: "clear", depthClearValue: 1, depthStoreOp: "store" } });
        p2.end();
        d.queue.submit([enc2.finish()]);
        await d.queue.onSubmittedWorkDone();
        out.depthPass = "ok";
        out.lostAfterDepth = lost;
      } catch (e) { out.err = String(e).slice(0, 250); }
      return out;
    });
    console.log(name, JSON.stringify(r));
    await b.close();
  } catch (e) { console.log(name, "FAIL", String(e).slice(0, 200)); }
}
