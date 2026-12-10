import { chromium } from "playwright";
const combos = [
 ["base-swiftshader", ["--use-angle=swiftshader","--enable-unsafe-swiftshader","--ignore-gpu-blocklist","--enable-unsafe-webgpu"]],
 ["vulkan-swift", ["--ignore-gpu-blocklist","--enable-unsafe-webgpu","--enable-features=Vulkan,WebGPUDeveloperFeatures","--use-vulkan=swiftshader","--enable-vulkan"]],
 ["vulkan-angle", ["--ignore-gpu-blocklist","--enable-unsafe-webgpu","--use-angle=vulkan","--enable-features=Vulkan"]],
 ["gl-egl", ["--use-gl=angle","--use-angle=swiftshader-webgl","--enable-unsafe-webgpu","--ignore-gpu-blocklist"]],
];
for (const [name, args] of combos) {
  try {
    const b = await chromium.launch({ args: [...args, "--no-sandbox","--disable-dev-shm-usage"] });
    const p = await b.newPage();
    await p.goto("http://127.0.0.1:3000/", { waitUntil: "domcontentloaded", timeout: 30000 }).catch(()=>{});
    const r = await p.evaluate(async () => {
      const out = { hasGpu: !!navigator.gpu, secure: window.isSecureContext };
      if (navigator.gpu) {
        try { const a = await navigator.gpu.requestAdapter({ powerPreference: "high-performance" }); out.adapter = a ? { info: a.info ? [a.info.vendor,a.info.architecture,a.info.device,a.info.description] : null, features: a.features?.size } : null; if (a) { const d = await a.requestDevice(); out.device = !!d; } } catch(e){ out.err = String(e); }
      }
      return out;
    });
    console.log(name, JSON.stringify(r));
    await b.close();
  } catch(e){ console.log(name, "FAIL", String(e).slice(0,200)); }
}
