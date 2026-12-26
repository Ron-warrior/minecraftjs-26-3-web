// Regression gate for the WebGPU boot freeze:
// - the glow-outline post shader must use valid WGSL indexing/types
// - shader compile errors are detected before WebGPU is handed to the game
// - adapter/device/compile waits are bounded and losses during create carry
//   the webgpu-boot-lost code so main.js can reload once on WebGL 2.
import assert from 'node:assert/strict';

const modules = [];
let mode = 'valid';
let hangAdapter = null;

globalThis.GPUTextureUsage = { TEXTURE_BINDING: 1, RENDER_ATTACHMENT: 2, COPY_DST: 4, COPY_SRC: 8 };
globalThis.GPUBufferUsage = { UNIFORM: 1, COPY_DST: 2, VERTEX: 4, INDEX: 8, MAP_READ: 16 };
globalThis.GPUShaderStage = { VERTEX: 1, FRAGMENT: 2 };
globalThis.GPUMapMode = { READ: 1 };

const canvas = () => ({ width: 8, height: 8, getContext: () => ({ configure() {} }) });

function makeDevice(opts = {}) {
  let resolveLost;
  const lost = new Promise((r) => { resolveLost = r; });
  if (opts.lostEarly) queueMicrotask(() => resolveLost({ reason: 'unknown', message: 'early' }));
  const dev = {
    destroyed: false,
    lost,
    info: { vendor: 'test', architecture: 'fake', device: 'GPU', description: '' },
    queue: {
      writeBuffer() {}, writeTexture() {}, submit() {}, onSubmittedWorkDone: async () => {},
    },
    lostInfo: null,
    createShaderModule({ code }) {
      const mod = {
        code,
        getCompilationInfo: async () => {
          if (opts.hangCompile) return new Promise(() => {});
          const bad = opts.invalidShader || (code.includes('if (m == 17)') && (code.includes('D.p[5]') || code.includes('D.p[1] * min(1.0, sw)')));
          return { messages: bad ? [{ type: 'error', lineNum: 50, linePos: 26, message: 'index 5 out of bounds [0..3]' }] : [] };
        },
      };
      modules.push(mod);
      return mod;
    },
    createBindGroupLayout: () => ({}),
    createPipelineLayout: () => ({}),
    createBuffer: () => ({ destroy() {} }),
    createBindGroup: () => ({}),
    createSampler: () => ({}),
    createTexture: () => ({ createView: () => ({}), destroy() {} }),
    createRenderPipeline: () => ({}),
    createCommandEncoder: () => ({}),
    destroy() { this.destroyed = true; resolveLost?.({ reason: 'destroyed', message: 'destroyed' }); },
  };
  return { dev, resolveLost };
}

const gpu = {
  getPreferredCanvasFormat: () => 'rgba8unorm',
  async requestAdapter() {
    if (hangAdapter === 'always') return new Promise(() => {});
    if (hangAdapter === 'first') {
      hangAdapter = null;
      return { info: { vendor: 'test' }, requestDevice: () => new Promise(() => {}) };
    }
    if (mode === 'null-adapter') return null;
    return {
      info: { vendor: 'test', architecture: 'fake', device: 'GPU', description: 'Test GPU' },
      async requestDevice() {
        if (mode === 'hang-device') return new Promise(() => {});
        if (mode === 'device-error') throw new Error('requestDevice rejected');
        return makeDevice({ invalidShader: mode === 'invalid', hangCompile: mode === 'hang-compile', lostEarly: mode === 'lost-early' }).dev;
      },
    };
  },
};
Object.defineProperty(globalThis, 'navigator', { value: { gpu }, configurable: true });

const { WebGPUDevice } = await import('../app/js/gfx/webgpu.js');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// 1. Valid shaders: create succeeds; the two old WGSL errors are gone.
mode = 'valid'; modules.length = 0;
const d = await WebGPUDevice.create(canvas(), 200);
assert.equal(d.name, 'WebGPU');
assert.ok(d.info.renderer.includes('fake'));
for (const mod of modules) assert.equal((await mod.getCompilationInfo()).messages.length, 0);
const post = modules.find((m) => m.code.includes('if (m == 17)'));
assert.ok(post, 'post shader compiled');
assert.ok(!post.code.includes('D.p[5]'), 'out-of-bounds D.p[5] is gone');
assert.ok(!post.code.includes('D.p[1] * min(1.0, sw)'), 'bad vec4f constructor argument is gone');
assert.ok(post.code.includes('let R = max(1.0, D.p[1].y);'));
assert.ok(post.code.includes('D.p[1].x * min(1.0, sw)'));
d.device.destroy();

// 2. Invalid shader: create rejects with a clear compile error and destroys the device.
mode = 'invalid'; modules.length = 0;
let destroyed = false;
const origGpu = gpu.requestAdapter;
gpu.requestAdapter = async () => ({
  info: { vendor: 'test' },
  async requestDevice() {
    const f = makeDevice({ invalidShader: true });
    const oldDestroy = f.dev.destroy.bind(f.dev);
    f.dev.destroy = () => { destroyed = true; oldDestroy(); };
    return f.dev;
  },
});
await assert.rejects(WebGPUDevice.create(canvas(), 200), /WebGPU shader '\w+' failed to compile.*line 50:26/);
assert.equal(destroyed, true, 'invalid device is destroyed');
gpu.requestAdapter = origGpu;

// 3. Hanging requestAdapter is bounded, then rejects clearly.
mode = 'valid'; hangAdapter = 'always';
const t0 = Date.now();
let err3 = null;
try { await WebGPUDevice.create(canvas(), 20); } catch (e) { err3 = e; }
assert.match(err3?.message || '', /WebGPU adapter request timed out after 20 ms/);
assert.equal(err3?.code, 'webgpu-boot-lost', 'hung adapter waits must ask for a fresh boot');
const dt = Date.now() - t0;
assert.ok(dt >= 25 && dt < 400, `adapter timeout elapsed ${dt} ms`);
hangAdapter = null;

// 4. Hanging requestDevice is bounded; the next adapter attempt succeeds.
mode = 'valid'; hangAdapter = 'first';
const t1 = Date.now();
const d2 = await WebGPUDevice.create(canvas(), 20);
assert.ok(Date.now() - t1 >= 15);
assert.equal(d2.name, 'WebGPU');
d2.device.destroy();
hangAdapter = null;

// 5. Hanging getCompilationInfo is bounded and marked as a boot-loss reload.
mode = 'hang-compile';
let err5 = null;
try { await WebGPUDevice.create(canvas(), 20); } catch (e) { err5 = e; }
assert.match(err5?.message || '', /shader compilation check timed out/);
assert.equal(err5?.code, 'webgpu-boot-lost', 'hung GPU compile asks for a fresh boot');
mode = 'valid';

// 6. requestDevice rejection still reports no adapter.
mode = 'device-error';
await assert.rejects(WebGPUDevice.create(canvas(), 50), /No WebGPU adapter.*requestDevice rejected/);
mode = 'valid';

// 7. Device lost during initialization is rejected and destroyed.
mode = 'lost-early';
let err7 = null;
try { await WebGPUDevice.create(canvas(), 200); } catch (e) { err7 = e; }
assert.match(err7?.message || '', /device lost during initialization/);
assert.equal(err7?.code, 'webgpu-boot-lost', 'loss during create asks for a fresh boot');
mode = 'valid';

// 8. No adapter at all is an ordinary error (falls back in-page, no reload needed).
mode = 'null-adapter';
let err8 = null;
try { await WebGPUDevice.create(canvas(), 50); } catch (e) { err8 = e; }
assert.match(err8?.message || '', /No WebGPU adapter/);
assert.notEqual(err8?.code, 'webgpu-boot-lost');
mode = 'valid';

await wait(1);
console.log('test-webgpu-boot263: ALL PASS');
