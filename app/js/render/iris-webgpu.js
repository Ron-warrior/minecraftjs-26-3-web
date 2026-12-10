// Iris/OptiFine shader packs on the WebGPU backend: translated-WGSL
// fullscreen post chain (composite*/deferred*/final) over the vanilla scene.
//
// Phase 1 (this file): single-target post programs only — the same capability
// the WebGL2 path offers (multi-target programs are skipped with a warning,
// like validatePostOutputs does there). Geometry routing (gbuffers), the
// shadow pass, depthtex sampling and extended colortex are explicit TODOs.
// Imports iris-translate.js for expansion + translation; the caller
// (shader-pack.js) supplies zip access, user options and the live game.
import {expandIrisIncludes, extractDrawBuffers, irisProgramToWGSLUnified} from './iris-translate.js';

export const IRIS_MC_VERSION = '12106';

// Dimension flags matching the translator battery (world0 overworld default).
export function irisDimEnv(dimension) {
  const env = {MC_VERSION: IRIS_MC_VERSION, IS_IRIS: '1', MC_RENDER_QUALITY: '1.0'};
  if (dimension === -1) env.NETHER = '';
  else if (dimension === 1) env.THE_END = '';
  return env;
}

// Byte size of one WGSL uniform binding of GLSL type t (arrays unsupported).
export function uniformByteSize(t) {
  switch (t) {
    case 'float': case 'int': case 'uint': case 'bool': return 4;
    case 'vec2': case 'ivec2': case 'uvec2': return 8;
    case 'vec3': case 'ivec3': case 'uvec3': return 16; // padded: uniform vec3 aligns to 16
    case 'vec4': case 'ivec4': case 'uvec4': case 'mat2': return 16;
    case 'mat3': return 48;
    case 'mat4': return 64;
    default: throw Error('Unsupported Iris uniform type: ' + t);
  }
}

// Write a JS value (number or array-like) into a DataView as WGSL uniform data.
export function writeUniformValue(dv, type, value) {
  const num = (v) => (typeof v === 'number' ? v : 0);
  if (type === 'float') { dv.setFloat32(0, num(value), true); return; }
  if (type === 'int' || type === 'bool') { dv.setInt32(0, num(value) | 0, true); return; }
  if (type === 'uint') { dv.setUint32(0, num(value) >>> 0, true); return; }
  const a = value && value.length !== undefined ? value : [value];
  const f = (i) => num(a[i]);
  if (type === 'vec2') { dv.setFloat32(0, f(0), true); dv.setFloat32(4, f(1), true); return; }
  if (type === 'ivec2') { dv.setInt32(0, f(0) | 0, true); dv.setInt32(4, f(1) | 0, true); return; }
  if (type === 'uvec2') { dv.setUint32(0, f(0) >>> 0, true); dv.setUint32(4, f(1) >>> 0, true); return; }
  if (type === 'vec3') { dv.setFloat32(0, f(0), true); dv.setFloat32(4, f(1), true); dv.setFloat32(8, f(2), true); return; }
  if (type === 'ivec3') { dv.setInt32(0, f(0) | 0, true); dv.setInt32(4, f(1) | 0, true); dv.setInt32(8, f(2) | 0, true); return; }
  if (type === 'uvec3') { dv.setUint32(0, f(0) >>> 0, true); dv.setUint32(4, f(1) >>> 0, true); dv.setUint32(8, f(2) >>> 0, true); return; }
  if (type === 'vec4' || type === 'mat2') { for (let i = 0; i < 4; i++) dv.setFloat32(i * 4, f(i), true); return; }
  if (type === 'ivec4' || type === 'uvec4') { for (let i = 0; i < 4; i++) dv.setInt32(i * 4, f(i) | 0, true); return; }
  if (type === 'mat3') { for (let i = 0; i < 9; i++) dv.setFloat32(i * 4, f(i), true); return; }
  if (type === 'mat4') { for (let i = 0; i < 16; i++) dv.setFloat32(i * 4, f(i), true); return; }
  throw Error('Unsupported Iris uniform type: ' + type);
}

// WebGPU vertex format for a translated vertex input type.
export function wgslVertexFormat(type) {
  switch (type) {
    case 'float': return 'float32';
    case 'vec2': return 'float32x2';
    case 'vec3': return 'float32x3';
    case 'vec4': return 'float32x4';
    case 'int': return 'sint32';
    case 'ivec2': return 'sint32x2';
    case 'ivec3': return 'sint32x3';
    case 'ivec4': return 'sint32x4';
    case 'uint': return 'uint32';
    case 'uvec2': return 'uint32x2';
    case 'uvec3': return 'uint32x3';
    case 'uvec4': return 'uint32x4';
    default: throw Error('Unsupported Iris vertex input type: ' + type);
  }
}

// Fullscreen-triangle attribute data (3 vertices) for a translated input.
// mcjs_Vertex carries clip positions; mcjs_MTC0 carries UVs; the rest are
// neutral defaults (post programs only read position/UV in practice).
// Array inputs expand to N locations; only element 0 carries UVs.
export function fullscreenInputData(name, type, sub = 0) {
  const tri = (v3) => {
    const flat = [];
    for (const v of v3) for (const c of v) flat.push(c);
    return new Float32Array(flat);
  };
  if (name === 'mcjs_VertexID') return {format: 'sint32', data: new Int32Array([0, 1, 2])};
  if (sub > 0) {
    const fmt = wgslVertexFormat(type);
    const size = Number(fmt.match(/(\d+)$/)?.[1] || 1);
    return {format: fmt, data: new Float32Array(3 * size)};
  }
  if (name === 'mcjs_Vertex') return {format: 'float32x4', data: tri([[-1, -1, 0, 1], [3, -1, 0, 1], [-1, 3, 0, 1]])};
  if (name === 'mcjs_Normal') return {format: 'float32x3', data: tri([[0, 0, 1], [0, 0, 1], [0, 0, 1]])};
  if (name === 'mcjs_Color') return {format: 'float32x4', data: tri([[1, 1, 1, 1], [1, 1, 1, 1], [1, 1, 1, 1]])};
  if (/^mcjs_MTC/.test(name)) return {format: 'float32x4', data: tri([[0, 0, 0, 1], [2, 0, 0, 1], [0, 2, 0, 1]])};
  const fmt = wgslVertexFormat(type);
  const size = Number(fmt.match(/(\d+)$/)?.[1] || 1);
  return {format: fmt, data: new Float32Array(3 * size)};
}

// Where a translated program writes. final goes to the screen; anything
// with multiple outputs or an ambiguous/multi draw-buffer comment is
// skipped (same rule as the WebGL2 path's validatePostOutputs).
export function resolveDrawTarget(tr, isFinal) {
  if (isFinal) return {kind: 'screen'};
  if (tr.targets.length > 1) return {kind: 'skip', reason: 'needs multiple colour attachments'};
  if (tr.drawBuffers.length !== 1) {
    if (!tr.drawBuffers.length) return {kind: 'colortex', index: 0};
    return {kind: 'skip', reason: 'ambiguous draw buffers (' + tr.drawBuffers.join('/') + ')'};
  }
  const v = tr.drawBuffers[0];
  if (v.length !== 1 || v === 'N') return {kind: 'skip', reason: 'needs unsupported attachment configuration'};
  const index = Number(v);
  if (!(index >= 0 && index <= 7)) return {kind: 'skip', reason: 'needs extended colortex' + v};
  return {kind: 'colortex', index};
}

const clamp01 = (x) => Math.max(0, Math.min(1, x));
const smooth = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };

// Day/night blend factors from world time (Iris dayMoment/dayMixer/
// nightMixer drive sky grading in post vertex shaders). dayT 0 = sunrise,
// 0.25 = noon, 0.5 = sunset, 0.75 = midnight (vanilla day phases).
export function irisDayFactors(worldTime) {
  const t = (((worldTime % 24000) + 24000) % 24000) / 24000;
  const elev = Math.sin(t * Math.PI * 2);
  const dayMixer = smooth(-0.12, 0.12, elev);
  return {dayMoment: Math.floor(worldTime / 24000) + t, dayMixer, nightMixer: 1 - dayMixer};
}

const IDENTITY_MAT4 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

// Fill one uniform binding. ctx: {uniforms (shaderFrameUniforms output),
// w, h, time, delta, frame, worldTime}. Returns {value} or {missing}.
export function resolveIrisUniform(name, type, ctx) {
  const U = ctx.uniforms || {};
  if (U[name] !== undefined) return {value: U[name]};
  const day = irisDayFactors(ctx.worldTime || 0);
  switch (name) {
    case 'viewWidth': case 'ViewWidth': return {value: ctx.w};
    case 'viewHeight': case 'ViewHeight': return {value: ctx.h};
    case 'aspectRatio': return {value: ctx.w / Math.max(1, ctx.h)};
    case 'aspectRatioInverse': return {value: ctx.h / Math.max(1, ctx.w)};
    case 'pixelSizeX': case 'view_pixel_sizeX': return {value: 1 / Math.max(1, ctx.w)};
    case 'pixelSizeY': case 'view_pixel_sizeY': return {value: 1 / Math.max(1, ctx.h)};
    case 'frameTimeCounter': return {value: ctx.time};
    case 'frameTime': return {value: ctx.delta};
    case 'frameCounter': return {value: ctx.frame | 0};
    case 'frameMod': return {value: (ctx.frame | 0) % 1024};
    case 'ditherShift': case 'softLod': return {value: 0};
    case 'dayMoment': return {value: day.dayMoment};
    case 'dayMixer': return {value: day.dayMixer};
    case 'nightMixer': return {value: day.nightMixer};
    case 'previousCameraPosition': return {value: U.cameraPosition || [0, 0, 0]};
    case 'gbufferPreviousProjection': return {value: U.gbufferProjection || IDENTITY_MAT4};
    case 'gbufferPreviousModelView': return {value: U.gbufferModelView || IDENTITY_MAT4};
    case 'mcjs_MVP': return {value: IDENTITY_MAT4};
    default:
      if (name.startsWith('mcjs_sizeof_')) return {missing: 'texture-sizeof'};
      if (/mat/i.test(type)) return {value: IDENTITY_MAT4, missing: name};
      if (/vec/i.test(type)) return {value: 0, missing: name};
      return {value: 0, missing: name};
  }
}

// Translate the runnable post stages of a pack for one dimension.
// readFile(rel) -> string|null for rel like 'world0/composite.vsh';
// applyOptions(src) -> src with user options applied; naga pre-inited.
// stages: [{name, isFinal}]. DRAWBUFFERS routing + target planning included.
export function translatePostChain({readFile, applyOptions, naga, dimension, stages}) {
  const env = irisDimEnv(dimension);
  const passes = [];
  const skipped = [];
  for (const {name, isFinal} of stages) {
    const dir = dimension === -1 ? 'world-1/' : dimension === 1 ? 'world1/' : 'world0/';
    // World-dir file wins over the root one (mirrors shaderStagePlan).
    const entry = (ext) => (readFile(dir + name + ext) != null ? dir : '') + name + ext;
    let vSrc, fSrc;
    try {
      vSrc = applyOptions(expandIrisIncludes(entry('.vsh'), readFile, ''));
      fSrc = applyOptions(expandIrisIncludes(entry('.fsh'), readFile, ''));
    } catch (e) { skipped.push({name, reason: 'include/options error: ' + (e.message || e).slice(0, 160)}); continue; }
    let tr;
    try { tr = irisProgramToWGSLUnified(naga, vSrc, fSrc, {env}); }
    catch (e) { skipped.push({name, reason: 'translate threw: ' + (e.message || e).slice(0, 160)}); continue; }
    if (!tr.ok) { skipped.push({name, reason: (tr.stage || 'translate') + ': ' + (tr.error || (tr.errors || []).join('; ') || 'failed').slice(0, 200)}); continue; }
    const write = resolveDrawTarget(tr, isFinal);
    if (write.kind === 'skip') { skipped.push({name, reason: write.reason, fSrc}); continue; }
    const depth = tr.bindings.filter((b) => b.kind === 'texture' && /^depthtex\d+_T$/.test(b.name)).map((b) => b.name);
    if (depth.length) { skipped.push({name, reason: 'needs scene-depth sampling (' + depth.join(',') + ')'}); continue; }
    // Sampler bases resolve at run time: colortex*/gaux* from chain targets,
    // noisetex from the pack png, shadow* to a white dummy (no shadow pass
    // yet), custom stage textures from shaders.properties; anything else
    // falls back to white with a warning when the chain runs.
    try {
      for (const b of tr.bindings) if (b.kind === 'uniform') uniformByteSize(b.type.replace(/\[\d+\]$/, ''));
      for (const i of tr.inputs) wgslVertexFormat(i.type);
    } catch (e) { skipped.push({name, reason: e.message.slice(0, 160)}); continue; }
    passes.push({name, isFinal, ...tr, write});
  }
  // Bloom-source emulation: a skipped multi-target writer (MakeUp's
  // composite: DRAWBUFFERS:016, FragData[0] = blockColor * bloom_luma)
  // means colortex0 holds highlights-only, NOT the scene. Detect the
  // SEUS-family idiom (a FragData write modulated by bloom_luma) and map
  // the FragData index through the active DRAWBUFFERS comment so the
  // chain can seed that base with a thresholded copy of the scene.
  const bloomSources = [];
  for (const s of skipped) {
    if (!s.fSrc || !/^#define\s+BLOOM\b/m.test(s.fSrc)) continue;
    const m = /gl_FragData\[(\d+)\]\s*=[^;]*bloom_luma/.exec(s.fSrc);
    if (!m) continue;
    const db = (extractDrawBuffers(s.fSrc, env).values || []).filter((v) => /^[0-7]+$/.test(v));
    const digits = db.length ? db[db.length - 1] : '';
    const ch = digits[Number(m[1]) | 0];
    if (ch !== undefined && /^[0-7]$/.test(ch) && !bloomSources.includes('colortex' + ch)) bloomSources.push('colortex' + ch);
    delete s.fSrc;
  }
  return {passes, skipped, bloomSources};
}

// Sampler base names a translated program reads (colortex0, gaux3,
// noisetex, shadowtex0, ...), without the _T suffix.
export function programTextureBases(tr) {
  return tr.bindings.filter((b) => b.kind === 'texture').map((b) => b.name.replace(/_T$/, ''));
}

// Create one compiled fullscreen pass on a raw GPUDevice.
export function createIrisPass(gpu, format, tr, {name, write}) {
  const VS = globalThis.GPUShaderStage?.VERTEX ?? 1;
  const FS = globalThis.GPUShaderStage?.FRAGMENT ?? 2;
  const vertMod = gpu.createShaderModule({code: tr.vertWgsl});
  const fragMod = gpu.createShaderModule({code: tr.fragWgsl});
  const vis = (b) => (b.stages.includes('vert') ? VS : 0) | (b.stages.includes('frag') ? FS : 0);
  const entries = [];
  for (const b of tr.bindings) {
    if (b.kind === 'texture') entries.push({binding: b.binding, visibility: vis(b), texture: {sampleType: 'float', viewDimension: '2d', multisampled: false}});
    else if (b.kind === 'sampler') entries.push({binding: b.binding, visibility: vis(b), sampler: {type: 'filtering'}});
    else entries.push({binding: b.binding, visibility: vis(b), buffer: {type: 'uniform', minBindingSize: uniformByteSize(b.type.replace(/\[\d+\]$/, ''))}});
  }
  const bgl = gpu.createBindGroupLayout({entries});
  const layout = gpu.createPipelineLayout({bindGroupLayouts: [bgl]});
  // Vertex buffers: one per input attribute (arrays expand to N locations).
  const buffers = [];
  const vbos = [];
  const expInputs = [];
  for (const inp of tr.inputs) {
    const n = Number((inp.array.match(/\[(\d+)\]/) || [])[1] || 1);
    for (let k = 0; k < n; k++) expInputs.push({...inp, location: inp.location + k, sub: k, array: ''});
  }
  for (const inp of expInputs) {
    const d = fullscreenInputData(inp.name, inp.type, inp.sub || 0);
    const bytes = d.data.byteLength;
    const buf = gpu.createBuffer({size: Math.max(16, bytes), usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST});
    gpu.queue.writeBuffer(buf, 0, d.data.buffer, d.data.byteOffset, bytes);
    const stride = d.data.BYTES_PER_ELEMENT * (d.data.length / 3);
    buffers.push({arrayStride: stride, attributes: [{shaderLocation: inp.location, offset: 0, format: d.format}]});
    vbos.push(buf);
  }
  const maxTarget = tr.targets.length ? Math.max(...tr.targets) : 0;
  const pipeline = gpu.createRenderPipeline({
    layout,
    vertex: {module: vertMod, entryPoint: 'main', buffers},
    fragment: {module: fragMod, entryPoint: 'main', targets: Array.from({length: maxTarget + 1}, () => ({format}))},
    primitive: {topology: 'triangle-list', cullMode: 'none'},
  });
  const uniformBufs = new Map();
  for (const b of tr.bindings) {
    if (b.kind !== 'uniform') continue;
    const size = Math.max(16, uniformByteSize(b.type.replace(/\[\d+\]$/, '')));
    uniformBufs.set(b.binding, {buffer: gpu.createBuffer({size, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST}), size, type: b.type.replace(/\[\d+\]$/, ''), name: b.name});
  }
  const scratch = new DataView(new ArrayBuffer(64));
  return {
    name, write, targets: tr.targets,
    neededUniforms: tr.bindings.filter((b) => b.kind === 'uniform'),
    neededTextures: programTextureBases(tr),
    pipeline, bgl, vbos,
    draw(enc, colorView, views, values, samplers) {
      for (const u of uniformBufs.values()) {
        const v = values.get(u.name);
        writeUniformValue(scratch, u.type, v);
        gpu.queue.writeBuffer(u.buffer, 0, scratch.buffer, 0, Math.min(u.size, 64));
      }
      const bgEntries = [];
      for (const b of tr.bindings) {
        if (b.kind === 'texture') bgEntries.push({binding: b.binding, resource: views.get(b.name.replace(/_T$/, ''))});
        else if (b.kind === 'sampler') bgEntries.push({binding: b.binding, resource: samplers.linear});
        else bgEntries.push({binding: b.binding, resource: {buffer: uniformBufs.get(b.binding).buffer}});
      }
      const bg = gpu.createBindGroup({layout: bgl, entries: bgEntries});
      const pass = enc.beginRenderPass({colorAttachments: [{view: colorView, loadOp: 'clear', storeOp: 'store'}]});
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, bg);
      vbos.forEach((buf, i) => pass.setVertexBuffer(i, buf));
      pass.draw(3);
      pass.end();
    },
    destroy() {
      for (const b of vbos) b.destroy();
      for (const u of uniformBufs.values()) u.buffer.destroy();
    },
  };
}

// Fullscreen chain: owns colortex/gaux targets, noise + custom textures,
// and runs the translated passes in order over the captured scene.
export class IrisWebGPUChain {
  constructor(device) {
    this.device = device; // WebGPUDevice (gfx/webgpu.js)
    this.passes = [];
    this.targets = new Map(); // colortex0..7, gaux1..4 -> {gpu, view, w, h}
    this.snap = null; // snapshot target for self-read-write programs
    this.white = null;
    this.noise = null;
    this.custom = new Map();
    this.w = 0; this.h = 0;
    this.samplers = null;
    this.warned = new Set();
    this.bloomSources = []; // colortex bases seeded with a highlights-only threshold copy of the scene
    this.exposureEst = 1; // fixed Phase-1 exposure (auto-exposure needs the deferred luminance write)
  }

  get gpu() { return this.device.device; }

  ensureSize(w, h) {
    if (this.w === w && this.h === h) return;
    this.w = w; this.h = h;
    for (const [k, t] of this.targets) { this.device.destroyTexture(t); this.targets.delete(k); }
    if (this.snap) { this.device.destroyTexture(this.snap); this.snap = null; }
  }

  allocTarget() {
    // COPY_SRC: self-read programs snapshot the target before writing.
    const t = this.gpu.createTexture({size: [Math.max(1, this.w), Math.max(1, this.h)], format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC});
    const o = {gpu: t, view: t.createView(), width: this.w, height: this.h};
    return o;
  }

  // Buffers the skipped geometry chain would maintain persistently
  // (gauxNClear=false in the pack): seed with neutral constants at (re)alloc.
  // gaux3 is MakeUp's exposure auxiliar sampled at (0.5).r and multiplied
  // into the final image — zeros would mean a black screen.
  // NOTE: colortex buffers are NOT seeded here. They are seeded per-pass
  // in run(): any colortex input with no earlier running pass writing it
  // this frame gets the scene (its skipped writer's only sane substitute).
  // Seeding only "never-written" targets is wrong: composite1 reads AND
  // writes colortex1, so it would start from zeros and accumulate bloom
  // across frames until the screen blows out to white.
  seedFills() { return new Map([['gaux3', [1, 0, 0, 0]]]); }

  targetFor(base) {
    // base: colortexN / gauxN. Everything else is resolved by the caller.
    if (!/^(colortex[0-7]|gaux[1-4])$/.test(base)) return null;
    let t = this.targets.get(base);
    if (!t || t.width !== this.w || t.height !== this.h) {
      if (t) this.device.destroyTexture(t);
      t = this.allocTarget();
      this.targets.set(base, t);
      const fill = this.seedFills().get(base);
      if (fill) {
        const px = new Uint8Array([fill[0] * 255, fill[1] * 255, fill[2] * 255, fill[3] * 255]);
        const row = new Uint8Array(this.w * 4);
        for (let x = 0; x < this.w; x++) row.set(px, x * 4);
        const all = new Uint8Array(this.w * this.h * 4);
        for (let y = 0; y < this.h; y++) all.set(row, y * this.w * 4);
        this.gpu.queue.writeTexture({texture: t.gpu}, all, {bytesPerRow: this.w * 4, rowsPerImage: this.h}, [this.w, this.h]);
      }
    }
    return t;
  }

  // Seed blit: scene (top-down rows) -> chain buffer (GL-convention
  // bottom-up rows, matching what Iris packs expect behind texcoord).
  // A plain copyTextureToTexture would leave the image upside down to the
  // pack (texcoord (0,0) must sample the bottom-left of the frame).
  ensureFlip() {
    if (this.flipPipe) return this.flipPipe;
    const gpu = this.gpu;
    const mod = gpu.createShaderModule({code: `
@group(0) @binding(0) var src: texture_2d<f32>;
@group(0) @binding(1) var sm: sampler;
struct VOut { @builtin(position) pos: vec4f, @location(0) uv: vec2f };
@vertex fn vs(@builtin(vertex_index) i: u32) -> VOut {
  var p = array(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0));
  var o: VOut; o.pos = vec4f(p[i], 0.0, 1.0); o.uv = vec2f(p[i].x * 0.5 + 0.5, 1.0 - (p[i].y * 0.5 + 0.5)); return o;
}
@fragment fn fs(i: VOut) -> @location(0) vec4f { return textureSampleLevel(src, sm, i.uv, 0.0); }`});
    const bgl = gpu.createBindGroupLayout({entries: [
      {binding: 0, visibility: 2, texture: {sampleType: 'float', viewDimension: '2d', multisampled: false}},
      {binding: 1, visibility: 2, sampler: {type: 'filtering'}}]});
    this.flipPipe = {
      pipeline: gpu.createRenderPipeline({layout: gpu.createPipelineLayout({bindGroupLayouts: [bgl]}),
        vertex: {module: mod, entryPoint: 'vs'}, fragment: {module: mod, entryPoint: 'fs', targets: [{format: 'rgba8unorm'}]},
        primitive: {topology: 'triangle-list', cullMode: 'none'}}),
      bgl,
      sampler: gpu.createSampler({magFilter: 'linear', minFilter: 'linear', addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge'}),
    };
    return this.flipPipe;
  }

  blitFlip(enc, srcView, dst) {
    const f = this.ensureFlip();
    const bg = this.gpu.createBindGroup({layout: f.bgl, entries: [{binding: 0, resource: srcView}, {binding: 1, resource: f.sampler}]});
    const pass = enc.beginRenderPass({colorAttachments: [{view: dst.view, loadOp: 'clear', storeOp: 'store'}]});
    pass.setPipeline(f.pipeline);
    pass.setBindGroup(0, bg);
    pass.draw(3);
    pass.end();
  }

  // Threshold seed blit: scene -> highlights-only buffer (the skipped
  // composite's "blockColor * bloom_luma" write, with bloom_luma =
  // smoothstep(0.85, 1.0, luma(rgb * exposure)) * 0.5). Same row flip as
  // blitFlip. exposureUniform: current exposure estimate (fixed 1.0 in
  // Phase 1; the smoothed auto-exposure needs the deferred luminance
  // write, which has no running writer yet).
  ensureThreshold() {
    if (this.threshPipe) return this.threshPipe;
    const gpu = this.gpu;
    const mod = gpu.createShaderModule({code: `
@group(0) @binding(0) var src: texture_2d<f32>;
@group(0) @binding(1) var sm: sampler;
@group(0) @binding(2) var<uniform> P: vec4f;
struct VOut { @builtin(position) pos: vec4f, @location(0) uv: vec2f };
@vertex fn vs(@builtin(vertex_index) i: u32) -> VOut {
  var p = array(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0));
  var o: VOut; o.pos = vec4f(p[i], 0.0, 1.0); o.uv = vec2f(p[i].x * 0.5 + 0.5, 1.0 - (p[i].y * 0.5 + 0.5)); return o;
}
@fragment fn fs(i: VOut) -> @location(0) vec4f {
  let c = textureSampleLevel(src, sm, i.uv, 0.0).rgb;
  let l = dot(c * P.x, vec3f(0.2126, 0.7152, 0.0722));
  let m = smoothstep(0.85, 1.0, l) * 0.5;
  return vec4f(c * m, 1.0); }`});
    const bgl = gpu.createBindGroupLayout({entries: [
      {binding: 0, visibility: 2, texture: {sampleType: 'float', viewDimension: '2d', multisampled: false}},
      {binding: 1, visibility: 2, sampler: {type: 'filtering'}},
      {binding: 2, visibility: 2, buffer: {type: 'uniform'}}]});
    this.threshPipe = {
      pipeline: gpu.createRenderPipeline({layout: gpu.createPipelineLayout({bindGroupLayouts: [bgl]}),
        vertex: {module: mod, entryPoint: 'vs'}, fragment: {module: mod, entryPoint: 'fs', targets: [{format: 'rgba8unorm'}]},
        primitive: {topology: 'triangle-list', cullMode: 'none'}}),
      bgl,
      sampler: gpu.createSampler({magFilter: 'linear', minFilter: 'linear', addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge'}),
      ubo: gpu.createBuffer({size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST}),
    };
    return this.threshPipe;
  }

  blitThreshold(enc, srcView, dst, exposure) {
    const f = this.ensureThreshold();
    this.gpu.queue.writeBuffer(f.ubo, 0, new Float32Array([exposure, 0, 0, 0]));
    const bg = this.gpu.createBindGroup({layout: f.bgl, entries: [{binding: 0, resource: srcView}, {binding: 1, resource: f.sampler}, {binding: 2, resource: {buffer: f.ubo}}]});
    const pass = enc.beginRenderPass({colorAttachments: [{view: dst.view, loadOp: 'clear', storeOp: 'store'}]});
    pass.setPipeline(f.pipeline);
    pass.setBindGroup(0, bg);
    pass.draw(3);
    pass.end();
  }

  setNoise(img) {
    if (this.noise) this.device.destroyTexture(this.noise);
    this.noise = null;
    if (!img) return;
    const t = this.gpu.createTexture({size: [img.width, img.height], format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST});
    const u8 = img.data instanceof Uint8Array ? img.data : new Uint8Array(img.data.buffer, img.data.byteOffset, img.data.byteLength);
    this.gpu.queue.writeTexture({texture: t}, u8, {bytesPerRow: img.width * 4, rowsPerImage: img.height}, [img.width, img.height]);
    this.noise = {gpu: t, view: t.createView(), width: img.width, height: img.height};
  }

  setCustom(name, img) {
    const old = this.custom.get(name);
    if (old) this.device.destroyTexture(old);
    this.custom.delete(name);
    if (!img) return;
    const t = this.gpu.createTexture({size: [img.width, img.height], format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST});
    const u8 = img.data instanceof Uint8Array ? img.data : new Uint8Array(img.data.buffer, img.data.byteOffset, img.data.byteLength);
    this.gpu.queue.writeTexture({texture: t}, u8, {bytesPerRow: img.width * 4, rowsPerImage: img.height}, [img.width, img.height]);
    this.custom.set(name, {gpu: t, view: t.createView(), width: img.width, height: img.height});
  }

  // Build passes from translated programs. Intermediate targets are
  // rgba8unorm; the final program renders to the canvas (its own format).
  build(passes) {
    this.clearPasses();
    for (const p of passes) {
      const format = p.write.kind === 'screen' ? (this.device.format || 'rgba8unorm') : 'rgba8unorm';
      this.passes.push(createIrisPass(this.gpu, format, p, p));
    }
  }

  clearPasses() {
    for (const p of this.passes) p.destroy();
    this.passes = [];
  }

  destroy() {
    if (this.threshPipe) { this.threshPipe.ubo.destroy(); this.threshPipe = null; }
    if (this.flipPipe) this.flipPipe = null;
    this.clearPasses();
    for (const [, t] of this.targets) this.device.destroyTexture(t);
    this.targets.clear();
    if (this.snap) { this.device.destroyTexture(this.snap); this.snap = null; }
    if (this.white) { this.device.destroyTexture(this.white); this.white = null; }
    if (this.noise) { this.device.destroyTexture(this.noise); this.noise = null; }
    for (const [, t] of this.custom) this.device.destroyTexture(t);
    this.custom.clear();
  }

  ensureWhite() {
    if (this.white) return this.white;
    const t = this.gpu.createTexture({size: [1, 1], format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST});
    this.gpu.queue.writeTexture({texture: t}, new Uint8Array([255, 255, 255, 255]), {bytesPerRow: 4}, [1, 1]);
    this.white = {gpu: t, view: t.createView(), width: 1, height: 1};
    return this.white;
  }

  // Run the chain. scene: captured scene colour target ({view,...}).
  // frame: {uniforms, w, h, time, delta, frame, worldTime}. warnings: array.
  run(scene, frame, warnings) {
    const d = this.device;
    this.ensureSize(d.width, d.height);
    if (!this.samplers) {
      this.samplers = {
        linear: this.gpu.createSampler({magFilter: 'linear', minFilter: 'linear', addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge'}),
      };
    }
    const ctx = {uniforms: frame.uniforms, w: d.width, h: d.height, time: frame.time, delta: frame.delta, frame: frame.frame, worldTime: frame.worldTime};
    d.withRawEncoder((enc) => {
      // Seed each pass's colortex inputs that no earlier running pass
      // writes this frame: in the full chain a skipped writer (composite,
      // deferred, ...) would have produced them, and the scene is the only
      // sane substitute. This must be per-pass, not "never written": a
      // pass like composite1 reads AND writes colortex1, so without a
      // pre-seed it would start from zeros and accumulate bloom across
      // frames until the image blows out to white.
      const written = new Set();
      const seeded = new Set();
      const blooms = this.bloomSources || [];
      const seed = (base) => {
        if (seeded.has(base)) return;
        seeded.add(base);
        const t = this.targetFor(base);
        if (!t) return;
        if (blooms.includes(base)) this.blitThreshold(enc, scene.view, t, this.exposureEst || 1);
        else this.blitFlip(enc, scene.view, t);
      };
      for (const p of this.passes) {
        for (const base of p.neededTextures) {
          if (/^colortex[0-7]$/.test(base) && !written.has(base)) seed(base);
        }
        const views = new Map();
        for (const base of p.neededTextures) {
          if (base === 'noisetex') {
            if (!this.noise) { warnings.push(p.name + ': missing noisetex'); views.set(base, this.ensureWhite().view); }
            else views.set(base, this.noise.view);
          } else if (/^shadow(tex|color)/.test(base)) views.set(base, this.ensureWhite().view);
          else if (this.custom.has(base)) views.set(base, this.custom.get(base).view);
          else {
            const t = this.targetFor(base);
            if (!t) { warnings.push(p.name + ': no buffer for ' + base); views.set(base, this.ensureWhite().view); }
            else views.set(base, t.view);
          }
        }
        // sizeof uniforms read their texture's dimensions.
        const values = new Map();
        for (const u of p.neededUniforms) {
          if (u.name.startsWith('mcjs_sizeof_')) {
            const base = u.name.replace(/^mcjs_sizeof_/, '').replace(/_T$/, '');
            const t = base === 'noisetex' ? this.noise : this.targetFor(base);
            values.set(u.name, [t ? t.width : 1, t ? t.height : 1, 1]);
            continue;
          }
          const r = resolveIrisUniform(u.name, u.type.replace(/\[\d+\]$/, ''), ctx);
          if (r.missing && !this.warned.has(u.name)) { this.warned.add(u.name); warnings.push(p.name + ': unfilled uniform ' + u.name + ' (using default)'); }
          values.set(u.name, r.value);
        }
        let colorView;
        if (p.write.kind === 'screen') colorView = d.colorView;
        else {
          const t = this.targetFor('colortex' + p.write.index);
          colorView = t.view;
          if (p.neededTextures.includes('colortex' + p.write.index)) {
            // Self-read-write: snapshot first so reads see pre-pass contents.
            if (!this.snap || this.snap.width !== d.width || this.snap.height !== d.height) {
              if (this.snap) d.destroyTexture(this.snap);
              this.snap = this.allocTarget();
            }
            enc.copyTextureToTexture({texture: t.gpu}, {texture: this.snap.gpu}, [d.width, d.height]);
            views.set('colortex' + p.write.index, this.snap.view);
          }
        }
        p.draw(enc, colorView, views, values, this.samplers);
        if (p.write.kind === 'colortex') written.add('colortex' + p.write.index);
      }
    });
    // Restore the device's pass invariant (it expects an open pass until endFrame).
    d.setRenderTarget(null);
  }
}
