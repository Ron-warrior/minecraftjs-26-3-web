// CPU-level check of the WebGPU draw() uniform-skip logic.
// Stubs the WebGPU pass/device, feeds real draw calls through the patched
// WebGPUDevice.draw(), and verifies the ring contents equal what the old
// always-copy code would have written. No GPU needed.
import { WebGPUDevice } from "../app/js/gfx/webgpu.js";
import { terrainParams, colorParams } from "../app/js/gfx/device.js";

// --- stubs ---
const passCalls = [];
const fakePass = {
  setPipeline(p) { passCalls.push(["pipe", p]); },
  setBindGroup(g, bg, offs) { passCalls.push(["bg", g, offs && offs[0]]); },
  setVertexBuffer(b) { passCalls.push(["vb", b]); },
  setIndexBuffer(b) { passCalls.push(["ib", b]); },
  draw(...a) { passCalls.push(["draw", ...a]); },
  drawIndexed(...a) { passCalls.push(["drawIndexed", ...a]); },
  end() {},
  setScissorRect() {},
};
const mkBuf = () => ({ label: "buf" + Math.random() });
const device = {
  createBuffer: () => mkBuf(),
  createBindGroup: () => ({}),
  createBindGroupLayout: () => ({}),
  createPipelineLayout: () => ({}),
  createShaderModule: () => ({}),
  createRenderPipeline: () => ({}),
  createSampler: () => ({}),
  createTexture: () => ({ createView: () => ({}) }),
  createCommandEncoder: () => ({ beginRenderPass: () => fakePass, finish: () => ({}) }),
  queue: { writeBuffer() {}, writeTexture() {}, submit() {}, onSubmittedWorkDone: () => Promise.resolve() },
};
globalThis.GPUBufferUsage = { UNIFORM: 1, COPY_DST: 2, INDEX: 4, VERTEX: 8 };
globalThis.GPUTextureUsage = { TEXTURE_BINDING: 1, COPY_DST: 2, RENDER_ATTACHMENT: 4, COPY_SRC: 8 };
globalThis.GPUShaderStage = { VERTEX: 1, FRAGMENT: 2 };
Object.defineProperty(globalThis, "navigator", { value: { gpu: { getPreferredCanvasFormat: () => "rgba8unorm" } }, configurable: true });

const canvas = {
  width: 320, height: 200,
  getContext: () => ({
    configure() {},
    getCurrentTexture: () => ({ createView: () => ({}) }),
  }),
};

const dev = Object.create(WebGPUDevice.prototype);
dev.device = device;
dev.canvas = canvas;
dev.name = "WebGPU-test";
dev.width = 320; dev.height = 200;
dev.modules = { terrain: {}, color: {} };
dev.bgl0 = {}; dev.bgl1 = {}; dev.bgl2 = {}; dev.layout = {};
dev.pipelines = new Map();
dev.samplers = new Map();
dev.drawCapacity = 4096; dev.globalCapacity = 64;
dev._prevDraw = null;
dev._allocUniforms();
dev.quadCapacity = 1 << 16;
dev.quadBuffer = mkBuf();
const whiteTex = { bg: {}, gpu: { createView: () => ({}) }, width: 1, height: 1 };
dev.white = whiteTex;
dev.lightmap = whiteTex;
dev.format = "rgba8unorm";
dev.target = null;
dev.encoder = device.createCommandEncoder();
dev.pass = fakePass;
dev._curPipe = null; dev._curBg0 = null; dev._curBg0Off = -1; dev._curBg1Off = -1; dev._curTex = null; dev._curVBuf = null; dev._curIBuf = null;
dev._depthDirty = false;
dev.curBg0 = {}; dev.curGlobalOffset = 0;
dev.globalsData = new Float32Array(64);
dev.bg0Cache = new Map();
dev.drawCount = 0; dev.globalCount = 0;
// _pipeline needs vertexLayout etc.; stub _pipeline to a fake cache instead:
dev._pipeline = function () { return { fake: true }; };

// mock mesh
const mesh = { vbuf: mkBuf(), vertexCount: 12, indexCount: 0, quads: false, ibuf: null };

// shared arrays like renderer.js
const P_SOLID = terrainParams(0, 1);
const P_CUTOUT = terrainParams(0.1, 1);
const SAME_MODEL_X = new Float32Array([1,0,0,0, 0,1,0,0, 0,0,1,0, 5,6,7,1]);
const SAME_MODEL_Y = new Float32Array([1,0,0,0, 0,1,0,0, 0,0,1,0, 9,6,7,1]); // differs at [12]

// Track the dynamic offset each draw bound (group 1), to check slot reuse.
const offsets = passCalls.filter((c) => c[0] === "bg" && c[1] === 1).map((c) => c[2]);
// 1) first draw: solid section with model X
dev.draw({ mesh, pipeline: "terrain", params: P_SOLID, model: SAME_MODEL_X, state: { blend: "none" } });
// 2) second draw: same model X + same params (slot reused, no new slot)
dev.draw({ mesh, pipeline: "terrain", params: P_SOLID, model: SAME_MODEL_X, state: { blend: "none" } });
// 3) third: model Y (must copy), params P_CUTOUT (must copy)
dev.draw({ mesh, pipeline: "terrain", params: P_CUTOUT, model: SAME_MODEL_Y, state: { blend: "none" } });
// 4) fourth: same Y, params back to P_SOLID (must copy — different array)
dev.draw({ mesh, pipeline: "terrain", params: P_SOLID, model: SAME_MODEL_Y, state: { blend: "none" } });
// 5) mutate P_SOLID contents in place, draw again (must copy — same16 catches it)
P_SOLID[0] = 0.5;
dev.draw({ mesh, pipeline: "terrain", params: P_SOLID, model: SAME_MODEL_Y, state: { blend: "none" } });

const WORDS = 64; // 256/4
function slot(i) { return dev.drawData.subarray(i * WORDS, i * WORDS + 32); }
const offs = passCalls.filter((c) => c[0] === "bg" && c[1] === 1).map((c) => c[2]);
let fail = 0;
function eq(name, got, want) {
  for (let i = 0; i < 32; i++) {
    const w = i < 16 ? want[0][i] : want[1][i - 16];
    if (got[i] !== w) { console.log("FAIL", name, "at", i, "got", got[i], "want", w); fail++; return; }
  }
  console.log("ok  ", name);
}
eq("slot0 X+SOLID(0)", slot(0), [SAME_MODEL_X, terrainParams(0, 1)]);
eq("slot1 Y+CUTOUT", slot(1), [SAME_MODEL_Y, terrainParams(0.1, 1)]);
eq("slot2 Y+SOLID(0)", slot(2), [SAME_MODEL_Y, terrainParams(0, 1)]);
const mutated = terrainParams(0, 1); mutated[0] = 0.5;
eq("slot3 Y+SOLID(0.5) mutated", slot(3), [SAME_MODEL_Y, mutated]);
console.log("bound offsets:", offs.join(","), "(want 0,256,512,768: draw2 reuses offset 0, already bound, so no new call)");
if (offs.join(",") !== "0,256,512,768") { console.log("FAIL offsets"); fail++; }
if (dev.drawCount !== 4) { console.log("FAIL drawCount"); fail++; }
console.log("drawCount:", dev.drawCount, "(want 4: one reuse)");
console.log(fail === 0 ? "ALL PASS" : fail + " FAILURES");
process.exit(fail ? 1 : 0);
