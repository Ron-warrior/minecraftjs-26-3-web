import { dirtyMipRegions } from './dirty-mips.js';
import{DYNAMIC_WGSL}from'./dynamic-lighting.js';
import {INVENTORY_LIGHT0, INVENTORY_LIGHT1} from './inventory-lighting.js';
// WebGPU implementation of the graphics device contract (see device.js).
import { DEFAULT_PARAMS, PIPELINE_FORMAT, quadIndices, buildMips, vertexLayout } from './device.js';
import { mat4 } from './math.js';

const HEADER = /* wgsl */`
struct Globals { view: mat4x4f, proj: mat4x4f, fog: vec4f, fogColor: vec4f, lights:array<vec4f,6> };
struct Draw { model: mat4x4f, p: array<vec4f, 4> };
@group(0) @binding(0) var<uniform> G: Globals;
@group(0) @binding(1) var lmTex: texture_2d<f32>;
@group(0) @binding(2) var lmSamp: sampler;
@group(1) @binding(0) var<uniform> D: Draw;
@group(2) @binding(0) var tex0: texture_2d<f32>;
@group(2) @binding(1) var samp0: sampler;
${DYNAMIC_WGSL}
fn fogFactor(d: f32) -> f32 {
  // Mirrors the WebGL 2 fog curve: mode 0 linear, 1 exponential, 2 none, 3 squared exponential.
  if (G.fog.w > 1.5 && G.fog.w < 2.5) { return 0.0; }
  if (G.fog.w > 2.5) { return 1.0 - clamp(exp(-pow(G.fog.z * d, 2.0)), 0.0, 1.0); }
  if (G.fog.w < 0.5) { return clamp((d - G.fog.x) / max(0.0001, G.fog.y - G.fog.x), 0.0, 1.0); }
  return 1.0 - clamp(exp(-G.fog.z * d), 0.0, 1.0);
}
fn lightmap(l: vec2f) -> vec3f { return textureSampleLevel(lmTex, lmSamp, vec2f((l.y + 0.5) / 16.0, (l.x + 0.5) / 16.0), 0.0).rgb; }
fn project(mv: vec4f) -> vec4f { var p = G.proj * mv; p.z = p.z * 0.5 + p.w * 0.5; return p; }
struct VOut { @builtin(position) pos: vec4f, @location(0) uv: vec2f, @location(1) col: vec4f, @location(2) light: vec2f, @location(3) depth: f32, @location(4) shade: f32 };
`;

const SHADERS = {
  terrain: `
@vertex fn vs(@location(0) pp: vec4f, @location(1) uv: vec2f, @location(2) col: vec4f, @location(3) light: vec2f) -> VOut {
  let p = pp.xyz * (65535.0 / 2048.0) - 8.0;
  var o: VOut; let mv = G.view * D.model * vec4f(p, 1.0);
  o.pos = project(mv); o.uv = uv; o.col = vec4f(col.rgb, 1.0); o.light = vec2f(light.x*15.0,dynamicBlockLight((D.model*vec4f(p,1.0)).xyz,light.y*15.0)); o.depth = length(mv.xyz); o.shade = 1.0; return o;
}
@fragment fn fs(i: VOut) -> @location(0) vec4f {
  let t = textureSampleBias(tex0, samp0, i.uv, D.p[0].z); // D.p[0].z: mip bias (far LOD sections)
  if (t.a < D.p[0].x) { discard; }
  let c = t.rgb * i.col.rgb * lightmap(i.light);
  return vec4f(mix(c, G.fogColor.rgb, fogFactor(i.depth)), t.a * D.p[0].y);
}`,
  lit: `
@vertex fn vs(@location(0) p: vec3f, @location(1) uv: vec2f, @location(2) col: vec4f, @location(3) light: vec2f) -> VOut {
  var o: VOut; let mv = G.view * D.model * vec4f(p, 1.0);
  o.pos = project(mv); o.uv = uv; o.col = col; o.light = vec2f(light.x,dynamicBlockLight((D.model*vec4f(p,1.0)).xyz,light.y)); o.depth = length(mv.xyz); o.shade = 1.0; return o;
}
@fragment fn fs(i: VOut) -> @location(0) vec4f {
  let t = textureSample(tex0, samp0, i.uv);
  if (t.a < D.p[0].x) { discard; }
  var lm = vec3f(1.0);
  if (i.light.x >= 0.0) { lm = lightmap(i.light); }
  let c = t.rgb * i.col.rgb * lm;
  return vec4f(mix(c, G.fogColor.rgb, fogFactor(i.depth)), t.a * i.col.a);
}`,
  entity: `
@vertex fn vs(@location(0) p: vec3f, @location(1) uv: vec2f, @location(2) nrm: vec3f, @location(3) col: vec3f) -> VOut {
  var o: VOut; let mv = G.view * D.model * vec4f(p, 1.0);
  let m3 = mat3x3f(D.model[0].xyz, D.model[1].xyz, D.model[2].xyz);
  let n = normalize(m3 * nrm);
  // lighting mode p[2].w: 0 world item lighting, 1 none, 2 GUI item lighting, 3 inventory player (see the WebGL 2 shader)
  let gui = D.p[2].w > 1.5;
  let l0 = select(select(normalize(vec3f(0.2, 1.0, -0.7)), vec3f(-0.237910, -0.634435, 0.735453), gui), vec3f(${INVENTORY_LIGHT0.join(", ")}), D.p[2].w > 2.5);
  let l1 = select(select(normalize(vec3f(-0.2, 1.0, 0.7)), vec3f(0.028667, -0.927375, -0.373034), gui), vec3f(${INVENTORY_LIGHT1.join(", ")}), D.p[2].w > 2.5);
  let d = 0.4 + 0.6 * (max(dot(n, l0), 0.0) + max(dot(n, l1), 0.0));
  let us = select(1.0, D.p[3].w, D.p[3].w > 0.0);
  o.pos = project(mv); o.uv = uv * us + D.p[3].yz; o.col = vec4f(col, 1.0); o.light = vec2f(D.p[2].x,select(D.p[2].y,dynamicBlockLight((D.model*vec4f(p,1.0)).xyz,D.p[2].y),D.p[2].w<1.5)); o.depth = length(mv.xyz);
  o.shade = select(min(1.0, d), 1.0, D.p[2].w > 0.5 && !gui); return o;
}
@fragment fn fs(i: VOut) -> @location(0) vec4f {
  let t = textureSample(tex0, samp0, i.uv);
  if (t.a < D.p[3].x) { discard; }
  var lm = vec3f(1.0);
  if (D.p[2].z < 0.5) { lm = lightmap(i.light); }
  var c = t.rgb * D.p[0].rgb * i.col.rgb;
  c = mix(c, D.p[1].rgb, D.p[1].a);
  c = c * i.shade * lm;
  return vec4f(mix(c, G.fogColor.rgb, fogFactor(i.depth)), t.a * D.p[0].a);
}`,
  color: `
@vertex fn vs(@location(0) p: vec3f, @location(1) uv: vec2f, @location(2) col: vec4f) -> VOut {
  var o: VOut; let mv = G.view * D.model * vec4f(p, 1.0);
  o.pos = project(mv); o.uv = uv; o.col = col; o.light = vec2f(0.0); o.depth = length(mv.xyz); o.shade = 1.0; return o;
}
@fragment fn fs(i: VOut) -> @location(0) vec4f {
  let t = textureSample(tex0, samp0, i.uv) * i.col * D.p[0];
  if (t.a < D.p[1].x) { discard; }
  var c = t.rgb;
  if (D.p[1].y > 0.5) { c = mix(c, G.fogColor.rgb, fogFactor(i.depth)); }
  return vec4f(c, t.a);
}`,
  // TileEntityEndPortalRenderer (1.8) layer (see the WebGL 2 shader); the model-space position rides in col.xyz
  endportal: `
@vertex fn vs(@location(0) p: vec3f, @location(1) uv: vec2f, @location(2) col: vec4f) -> VOut {
  var o: VOut; let mv = G.view * D.model * vec4f(p, 1.0);
  o.pos = project(mv); o.uv = uv; o.col = vec4f(p, 1.0); o.light = vec2f(0.0); o.depth = length(mv.xyz); o.shade = 1.0; return o;
}
@fragment fn fs(i: VOut) -> @location(0) vec4f {
  let h = D.p[2].y - D.p[2].w;
  let k = (h + D.p[1].w) / h;
  let rel = vec2f(D.p[3].x + i.col.x - D.p[2].x, D.p[3].y + i.col.z - D.p[2].z);
  let q = -(rel * k + D.p[2].xz) - 0.5;
  let c = cos(D.p[1].y); let sn = sin(D.p[1].y);
  let uv = (vec2f(q.x * c - q.y * sn, q.x * sn + q.y * c) + 0.5) * D.p[1].x + vec2f(0.0, D.p[1].z);
  let t = textureSample(tex0, samp0, fract(uv));
  let col = t.rgb * D.p[0].rgb;
  let f = fogFactor(i.depth);
  if (D.p[0].w < 0.5) { return vec4f(mix(col, G.fogColor.rgb, f), t.a); }
  return vec4f(col * (1.0 - f), 1.0);
}`,
  // Vanilla post-processing programs (see device.js and the WebGL 2 shader); render targets are stored top-down here
  post: `
@vertex fn vs(@location(0) p: vec3f, @location(1) uv: vec2f, @location(2) col: vec4f) -> VOut {
  var o: VOut; o.pos = vec4f(p.xy, 0.0, 1.0); o.uv = vec2f(uv.x, 1.0 - uv.y); o.col = col; o.light = vec2f(0.0); o.depth = 0.0; o.shade = 1.0; return o;
}
fn fetchIn(c: vec2f) -> vec4f {
  let n = vec2i(textureDimensions(tex0, 0));
  return textureLoad(tex0, clamp(vec2i(floor(vec2f(c.x, 1.0 - c.y) * vec2f(n))), vec2i(0), n - 1), 0);
}
fn fetchAux(c: vec2f) -> vec4f {
  let n = vec2i(textureDimensions(lmTex, 0));
  return textureLoad(lmTex, clamp(vec2i(floor(vec2f(c.x, 1.0 - c.y) * vec2f(n))), vec2i(0), n - 1), 0);
}
@fragment fn fs(i: VOut) -> @location(0) vec4f {
  let m = i32(D.p[0].x + 0.5);
  let tc = i.uv;
  let inSize = vec2f(textureDimensions(tex0, 0));
  // 17: Glowing outline (see glow-outline.js). tex0 is the silhouette mask:
  // alpha 1 where the glowing model covers, 0 elsewhere. Keep a ring around it
  // of D.p[1].y pixels, hollow inside, coloured D.p[1..4].
  if (m == 17) {
    let one = 1.0 / inSize;
    if (fetchIn(tc).a > 0.5) { discard; }
    let R = max(1.0, D.p[1].y);
    var cc = vec3f(0.0);
    var sw = 0.0;
    var off = array<vec2f, 12>(
      vec2f(1.0, 0.0), vec2f(-1.0, 0.0), vec2f(0.0, 1.0), vec2f(0.0, -1.0),
      vec2f(1.0, 1.0), vec2f(1.0, -1.0), vec2f(-1.0, 1.0), vec2f(-1.0, -1.0),
      vec2f(2.0, 0.0), vec2f(-2.0, 0.0), vec2f(0.0, 2.0), vec2f(0.0, -2.0));
    var wt = array<f32, 12>(1.0, 1.0, 1.0, 1.0, 0.75, 0.75, 0.75, 0.75, 0.45, 0.45, 0.45, 0.45);
    for (var i = 0; i < 12; i = i + 1) {
      let s = fetchIn(tc + off[i] * one * R);
      let k = s.a * wt[i];
      cc = cc + s.rgb * k;
      sw = sw + k;
    }
    if (sw < 0.02) { discard; }
    return vec4f(cc / sw, D.p[1].x * min(1.0, sw));
  }
  if (m == 0) { return fetchIn(tc) * D.p[1]; }
  if (m == 1) { let d = fetchIn(tc); return vec4f(mix(d, 1.0 - d, D.p[0].y).rgb, 1.0); }
  if (m == 2) {
    let t = fetchIn(tc).rgb;
    let c = vec3f(dot(t, D.p[1].xyz), dot(t, D.p[2].xyz), dot(t, D.p[3].xyz));
    let l = dot(c, vec3f(0.3, 0.59, 0.11));
    return vec4f((c - l) * D.p[0].y + l, 1.0);
  }
  if (m == 3) {
    let mis = inSize / D.p[0].w;
    let b = fetchIn(tc - fract(tc * mis) / mis);
    let f = b.rgb - fract(b.rgb * D.p[0].y) / D.p[0].y;
    let l = dot(f, vec3f(0.3, 0.59, 0.11));
    return vec4f(l + (f - l) * D.p[0].z, 1.0);
  }
  if (m == 4) {
    let one = 1.0 / inSize;
    let R = D.p[1].z;
    var acc = vec4f(0.0); var ta = 0.0;
    for (var r = -R; r <= R; r += 1.0) { let s = fetchIn(tc + one * r * D.p[1].xy); ta += s.a; acc += s; }
    return vec4f(acc.rgb / (R * 2.0 + 1.0), ta);
  }
  let one = 1.0 / inSize;
  if (m == 6) {
    let c = fetchIn(tc);
    let t = (c - fetchIn(tc - vec2f(one.x, 0.0))) + (c - fetchIn(tc + vec2f(one.x, 0.0))) + (c - fetchIn(tc - vec2f(0.0, one.y))) + (c - fetchIn(tc + vec2f(0.0, one.y)));
    return vec4f(clamp(t, vec4f(0.0), vec4f(1.0)).rgb, 1.0);
  }
  if (m == 7) {
    let rx = D.p[3].xyz; let ry = D.p[0].yzw;
    let cx = tc.x * rx + D.p[1].xyz * one.x - (rx - 1.0) * 0.5;
    let cy = tc.y * ry + D.p[2].xyz * one.y - (ry - 1.0) * 0.5;
    return vec4f(fetchIn(vec2f(cx.x, cy.x)).r, fetchIn(vec2f(cx.y, cy.y)).g, fetchIn(vec2f(cx.z, cy.z)).b, 1.0);
  }
  if (m == 8) { return vec4f(max(fetchAux(tc).rgb * D.p[1].xyz, fetchIn(tc).rgb), 1.0); }
  if (m == 9) {
    let c = fetchIn(tc);
    let nc = normalize(c);
    let du = dot(nc, normalize(fetchIn(tc + vec2f(0.0, -one.y)))); let dd = dot(nc, normalize(fetchIn(tc + vec2f(0.0, one.y))));
    let dl = dot(nc, normalize(fetchIn(tc + vec2f(-one.x, 0.0)))); let dr = dot(nc, normalize(fetchIn(tc + vec2f(one.x, 0.0))));
    let f = 1.0 + (du * 64.0 - dd * 64.0) + (dr * 64.0 - dl * 64.0);
    return vec4f((c * clamp(f, 0.5, 2.0)).rgb, 1.0);
  }
  if (m == 10) {
    var ks = array<vec2f, 12>(vec2f(0.0, -1.0), vec2f(0.0, 1.0), vec2f(-1.0, 0.0), vec2f(1.0, 0.0), vec2f(-1.0, -1.0), vec2f(1.0, 1.0),
      vec2f(-1.0, 1.0), vec2f(1.0, -1.0), vec2f(0.0, -2.0), vec2f(0.0, 2.0), vec2f(-2.0, 0.0), vec2f(2.0, 0.0));
    var v = fetchIn(tc);
    for (var i = 0; i < 12; i++) { v = min(v, fetchIn(tc + ks[i] * one)); }
    return vec4f(v.rgb, 1.0);
  }
  if (m == 11) {
    let R = D.p[0].y;
    var mx = fetchIn(tc);
    for (var u = 0.0; u <= R; u += 1.0) {
      for (var v = 0.0; v <= R; v += 1.0) {
        let w = select(1.0, 0.0, sqrt(u * u + v * v) / R > 1.0);
        let t = max(max(fetchIn(tc + vec2f(-u, -v) * one), fetchIn(tc + vec2f(u, v) * one)), max(fetchIn(tc + vec2f(-u, v) * one), fetchIn(tc + vec2f(u, -v) * one)));
        mx = mix(mx, max(mx, t), w);
      }
    }
    return vec4f(mx.rgb, 1.0);
  }
  if (m == 12) {
    let c = fetchIn(tc);
    let v1 = mix(c, mix(fetchIn(tc - vec2f(one.x, 0.0)), fetchIn(tc - vec2f(one.x * 2.0, 0.0)), 0.667), 0.75);
    let v2 = mix(c, mix(fetchIn(tc + vec2f(one.x, 0.0)), fetchIn(tc + vec2f(one.x * 2.0, 0.0)), 0.667), 0.75);
    let v3 = mix(c, mix(fetchIn(tc - vec2f(0.0, one.y)), fetchIn(tc - vec2f(0.0, one.y * 2.0)), 0.667), 0.75);
    let v4 = mix(c, mix(fetchIn(tc + vec2f(0.0, one.y)), fetchIn(tc + vec2f(0.0, one.y * 2.0)), 0.667), 0.75);
    return vec4f(mix(mix(v1, v2, 0.5), mix(v3, v4, 0.5), 0.5).rgb, 1.0);
  }
  if (m == 13) {
    let inT = fetchIn(tc);
    let pu = tc * 2.0 - 1.0;
    let r2 = pow(length(pu), 2.0);
    let sc = tc * (1.0 - 0.02 * 0.2) + 0.02 * 0.1 + pu * 0.02 * r2;
    if (sc.x < 0.0 || sc.y < 0.0 || sc.x > 1.0 || sc.y > 1.0) { discard; }
    let bm = sin(sc.y * inSize.y * 0.25 * 3.1415926535);
    let br = mix(1.0, (bm * bm + 1.0) * 0.5, 0.8);
    let t = vec3f(0.05) + vec3f(0.95) * (inT.rgb * br);
    return vec4f(pow(t, vec3f(0.8)), 1.0);
  }
  if (m == 14) {
    let T = D.p[0].y;
    let off = vec2f(sin(tc.y * D.p[1].x + T * 6.283185307) * D.p[1].z, cos(tc.x * D.p[1].y + T * 6.283185307) * D.p[1].w);
    let rgb = fetchIn(tc + off).rgb;
    var hsv = vec3f(0.0, 0.0, max(rgb.r, max(rgb.g, rgb.b)));
    let c = hsv.z - min(rgb.r, min(rgb.g, rgb.b));
    if (c != 0.0) {
      hsv.y = c / hsv.z;
      var d = (hsv.z - rgb) / c;
      d = d - d.brg;
      d = vec3f(d.r + 2.0, d.g + 4.0, d.b);
      var hx = d.g;
      if (rgb.r >= hsv.z) { hx = d.b; } else if (rgb.g >= hsv.z) { hx = d.r; }
      hsv.x = fract(hx / 6.0);
    }
    hsv.x = fract(hsv.x + T);
    let h = clamp(vec3f(abs(hsv.x * 6.0 - 3.0) - 1.0, 2.0 - abs(hsv.x * 6.0 - 2.0), 2.0 - abs(hsv.x * 6.0 - 4.0)), vec3f(0.0), vec3f(1.0));
    return vec4f(((h - 1.0) * hsv.y + 1.0) * hsv.z, 1.0);
  }
  if (m == 15) {
    let c = fetchIn(tc);
    var sum = vec4f(0.0);
    for (var i = 1; i <= 2; i++) {
      let k = f32(i);
      sum += abs(c - fetchIn(tc + vec2f(0.0, -one.y) * k)) + abs(c - fetchIn(tc + vec2f(one.x, 0.0) * k))
        + abs(c - fetchIn(tc + vec2f(-one.x, 0.0) * k)) + abs(c - fetchIn(tc + vec2f(0.0, one.y) * k));
    }
    let gray = vec4f(0.3, 0.59, 0.11, 0.0);
    let sl = 1.0 - dot(clamp(sum, vec4f(0.0), vec4f(1.0)), gray);
    var L = dot(c + (c - pow(c, vec4f(D.p[0].y))), gray);
    L = L - fract(L * D.p[0].z) / D.p[0].z;
    L = L * (D.p[0].z / (D.p[0].z - 1.0)) * sl;
    return vec4f(L, L, L, 1.0);
  }
  if (m == 16) { return fetchIn(vec2f(tc.x, 1.0 - tc.y)) * D.p[1]; }
  let a = D.p[0].y * 0.0174532925; let cs = cos(a); let sn = sin(a);
  let sc = vec2f(tc.x * cs - tc.y * sn, tc.y * cs + tc.x * sn) * D.p[1].xy + D.p[1].zw;
  let S = D.p[2]; let V = D.p[3];
  let B = fetchAux(tc);
  var O = fetchIn(sc);
  if (sc.x < S.x || sc.y < S.y || sc.x > S.z || sc.y > S.w) { O = B; }
  if (sc.x < V.x) { O = mix(B, O, (S.x - sc.x) / (S.x - V.x)); }
  if (sc.y < V.y) { O = mix(B, O, (S.y - sc.y) / (S.y - V.y)); }
  if (sc.x > V.z) { O = mix(B, O, (S.z - sc.x) / (S.z - V.z)); }
  if (sc.y > V.w) { O = mix(B, O, (S.w - sc.y) / (S.w - V.w)); }
  return vec4f(O.rgb, 1.0);
}`,
};

const BLENDS = {
  alpha: { color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha' }, alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' } },
  add: { color: { srcFactor: 'src-alpha', dstFactor: 'one' }, alpha: { srcFactor: 'one', dstFactor: 'one' } },
  invert: { color: { srcFactor: 'one-minus-dst', dstFactor: 'one-minus-src' }, alpha: { srcFactor: 'one', dstFactor: 'one' } },
  darken: { color: { srcFactor: 'zero', dstFactor: 'one-minus-src' }, alpha: { srcFactor: 'zero', dstFactor: 'one' } },
  multiply: { color: { srcFactor: 'dst', dstFactor: 'src' }, alpha: { srcFactor: 'zero', dstFactor: 'one' } },
};

const DRAW_STRIDE = 256;
const GLOBAL_STRIDE = 256;
const WEBGPU_CREATE_TIMEOUT_MS = 8000;

const bootLost = (message) => {
  const e = new Error(message || 'WebGPU device lost during startup');
  e.code = 'webgpu-boot-lost';
  return e;
};

// Bound GPU-promise waits so a wedged adapter/device cannot stall boot forever.
function withTimeout(promise, ms, label, code = '') {
  let timer = null;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      const e = new Error(`${label} timed out after ${ms} ms`);
      if (code) e.code = code;
      reject(e);
    }, ms);
  });
  return Promise.race([
    Promise.resolve(promise).finally(() => clearTimeout(timer)),
    timeout,
  ]);
}

export class WebGPUDevice {
  static async create(canvas, timeoutMs = WEBGPU_CREATE_TIMEOUT_MS) {
    if(globalThis.isSecureContext===false)throw new Error('WebGPU requires HTTPS or localhost; this page uses an insecure connection');
    if (typeof navigator === 'undefined' || !navigator.gpu) throw new Error('This browser does not expose WebGPU');
    // Ask for the fast GPU first (integrated GPUs can otherwise win by default
    // and run the game at half speed); fall back to any adapter that gives a device.
    let adapter = null, device = null, lastError = null;
    for (const opts of [{ powerPreference: 'high-performance' }, undefined]) {
      try {
        const a = await withTimeout(navigator.gpu.requestAdapter(opts), timeoutMs, 'WebGPU adapter request', 'webgpu-boot-lost');
        if (!a) continue;
        const d = await withTimeout(a.requestDevice(), timeoutMs, 'WebGPU device request', 'webgpu-boot-lost');
        adapter = a; device = d; break;
      } catch (e) { lastError = e; }
    }
    if (!device) {
      if (lastError && lastError.code === 'webgpu-boot-lost') throw lastError;
      throw new Error('No WebGPU adapter' + (lastError ? ` (${lastError.message || lastError})` : ''));
    }
    let d;
    try {
      d = new WebGPUDevice(canvas, device);
      if (d.lostInfo) throw bootLost('WebGPU device lost during initialization');
      try { await d.validateShaders(timeoutMs); }
      catch (e) {
        if (d.lostInfo) throw bootLost('WebGPU device lost during initialization');
        throw e;
      }
      if (d.lostInfo) throw bootLost('WebGPU device lost during initialization');
    } catch (e) {
      try { device.destroy?.(); } catch {}
      throw e;
    }
    const ai = adapter.info || {};
    d.info = { vendor: ai.vendor || 'unknown', renderer: [ai.architecture, ai.device, ai.description].filter(Boolean).join(' ') || 'WebGPU adapter', version: 'WebGPU' };
    return d;
  }

  constructor(canvas, device) {
    this.name = 'WebGPU';
    this.canvas = canvas;
    this.device = device;
    this.ctx = canvas.getContext('webgpu');
    this.format = navigator.gpu.getPreferredCanvasFormat();
    this.ctx.configure({ device, format: this.format, alphaMode: 'opaque', usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC });
    this.width = canvas.width;
    this.height = canvas.height;
    this.modules = {};
    for (const [n, src] of Object.entries(SHADERS)) this.modules[n] = device.createShaderModule({ code: HEADER + src });
    this.bgl0 = device.createBindGroupLayout({ entries: [
      { binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'uniform', hasDynamicOffset: true } },
      { binding: 1, visibility: GPUShaderStage.FRAGMENT | GPUShaderStage.VERTEX, texture: {} },
      { binding: 2, visibility: GPUShaderStage.FRAGMENT | GPUShaderStage.VERTEX, sampler: {} },
    ] });
    this.bgl1 = device.createBindGroupLayout({ entries: [
      { binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'uniform', hasDynamicOffset: true } },
    ] });
    this.bgl2 = device.createBindGroupLayout({ entries: [
      { binding: 0, visibility: GPUShaderStage.FRAGMENT, texture: {} },
      { binding: 1, visibility: GPUShaderStage.FRAGMENT, sampler: {} },
    ] });
    this.layout = device.createPipelineLayout({ bindGroupLayouts: [this.bgl0, this.bgl1, this.bgl2] });
    this.pipelines = new Map();
    this._lastState = null;
    this._prevDraw = null;
    this.samplers = new Map();
    // Sized so a full render-distance frame fits without a mid-frame ring
    // grow (which forces a pass break and a buffer realloc).
    this.drawCapacity = 16384;
    this.globalCapacity = 256;
    this._allocUniforms();
    this.quadCapacity = 0;
    this._ensureQuads(1 << 16);
    this.white = this.createTexture({ width: 1, height: 1, data: new Uint8Array([255, 255, 255, 255]) });
    this.lightmap = this.white;
    // A lost device never recovers in place (all GPU objects are dead) — the
    // platform falls back to WebGL 2 and reloads once via onlost.
    this.lostInfo = null;
    this.onlost = null;
    this._bootLostResolvers = [];
    if (device.lost) device.lost.then((info) => {
      this.lostInfo = info || true;
      for (const resolve of this._bootLostResolvers.splice(0)) resolve(this.lostInfo);
      try { this.onlost && this.onlost(this.lostInfo); } catch {}
    });
    this.globalsData = new Float32Array(GLOBAL_STRIDE / 4);
    this.globalsData[35] = 0;
    this.deferredDestroy = [];
    this.captureWaiters = [];
    this._makeDepth();
  }

  // Check every shader module before the device is handed to the game. A
  // compile error then becomes a clean create() rejection, so browser.js falls
  // back to WebGL 2 instead of booting a device whose pipelines are invalid.
  async validateShaders(timeoutMs = WEBGPU_CREATE_TIMEOUT_MS) {
    const checks = [];
    for (const [name, mod] of Object.entries(this.modules || {})) {
      if (!mod || typeof mod.getCompilationInfo !== 'function') continue;
      checks.push((async () => {
        const info = await mod.getCompilationInfo();
        const err = (info?.messages || []).find((m) => m.type === 'error');
        if (err) {
          const where = err.lineNum != null ? ` (line ${err.lineNum}${err.linePos != null ? ':' + err.linePos : ''})` : '';
          throw new Error(`WebGPU shader '${name}' failed to compile${where}: ${err.message || 'unknown error'}`);
        }
      })());
    }
    if (checks.length) await withTimeout(Promise.all(checks), timeoutMs, 'WebGPU shader compilation check', 'webgpu-boot-lost');
  }

  // Resolves when the device is lost. main.js races this against the boot
  // asset load so a loss during startup fails the boot at once, instead of
  // letting the dead device be handed to new Game(...).
  awaitLost() {
    if (this.lostInfo) return Promise.resolve(this.lostInfo);
    return new Promise((resolve) => { this._bootLostResolvers.push(resolve); });
  }

  // Lets the platform fail a boot that is already waiting in main.js.
  failBoot() {
    if (!this.lostInfo) this.lostInfo = true;
    for (const resolve of this._bootLostResolvers.splice(0)) resolve(this.lostInfo);
  }

  _allocUniforms() {
    const d = this.device;
    this.drawBuf = d.createBuffer({ size: this.drawCapacity * DRAW_STRIDE, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.drawData = new Float32Array(this.drawCapacity * DRAW_STRIDE / 4);
    this.globalBuf = d.createBuffer({ size: this.globalCapacity * GLOBAL_STRIDE, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.globalData = new Float32Array(this.globalCapacity * GLOBAL_STRIDE / 4);
    this.bg1 = d.createBindGroup({ layout: this.bgl1, entries: [{ binding: 0, resource: { buffer: this.drawBuf, size: 128 } }] });
    this.bg0Cache = new Map();
  }

  _makeDepth() {
    if (this.depthTex) this.depthTex.destroy();
    this.depthTex = this.device.createTexture({ size: [Math.max(1, this.width), Math.max(1, this.height)], format: 'depth24plus', usage: GPUTextureUsage.RENDER_ATTACHMENT });
    this.depthView = this.depthTex.createView();
  }

  _ensureQuads(quads) {
    if (quads <= this.quadCapacity) return;
    let cap = Math.max(this.quadCapacity * 2, 1024);
    while (cap < quads) cap *= 2;
    const idx = quadIndices(cap);
    if (this.quadBuffer) this.deferredDestroy && this.deferredDestroy.push(this.quadBuffer);
    this.quadBuffer = this.device.createBuffer({ size: idx.byteLength, usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST });
    this.device.queue.writeBuffer(this.quadBuffer, 0, idx);
    this.quadCapacity = cap;
  }

  resize(w, h) {
    this.canvas.width = w; this.canvas.height = h;
    this.width = w; this.height = h;
    this._makeDepth();
  }

  _sampler(filter, wrap, mip) {
    const key = filter + wrap + mip;
    let s = this.samplers.get(key);
    if (!s) {
      const f = filter === 'nearest' ? 'nearest' : 'linear';
      const w = wrap === 'repeat' ? 'repeat' : 'clamp-to-edge';
      s = this.device.createSampler({ magFilter: f, minFilter: f, mipmapFilter: mip ? 'linear' : 'nearest', addressModeU: w, addressModeV: w });
      this.samplers.set(key, s);
    }
    return s;
  }

  // ---------------------------------------------------------------- textures

  createTexture(o) {
    const mipLevels = o.mipmaps === true ? 4 : Math.max(0, o.mipmaps | 0);
    const levels = mipLevels > 0 ? Math.min(1 + mipLevels, 1 + Math.floor(Math.log2(Math.max(o.width, o.height)))) : 1;
    const tex = this.device.createTexture({ size: [o.width, o.height], format: 'rgba8unorm', mipLevelCount: levels,
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
    const t = { gpu: tex, width: o.width, height: o.height, mipmaps: levels > 1, levels, filter: o.filter || 'nearest', wrap: o.wrap || 'clamp' };
    t.bg = this.device.createBindGroup({ layout: this.bgl2, entries: [
      { binding: 0, resource: tex.createView() }, { binding: 1, resource: this._sampler(t.filter, t.wrap, t.mipmaps) }] });
    if (o.data) this.updateTexture(t, o.data);
    return t;
  }

  updateTexture(t, data, x = 0, y = 0, w = t.width, h = t.height, options = null) {
    const u8 = data instanceof Uint8Array ? data : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    this.device.queue.writeTexture({ texture: t.gpu, origin: [x, y] }, u8, { bytesPerRow: w * 4, rowsPerImage: h }, [w, h]);
    if (t.mipmaps && x === 0 && y === 0 && w === t.width && h === t.height) {
      const mips = buildMips(t.width, t.height, u8, t.levels - 1);
      mips.forEach((m, i) => this.device.queue.writeTexture({ texture: t.gpu, mipLevel: i + 1 }, m.data, { bytesPerRow: m.width * 4, rowsPerImage: m.height }, [m.width, m.height]));
    }else if(t.mipmaps&&options?.mipmapSource)for(const m of dirtyMipRegions(t.width,t.height,options.mipmapSource,x,y,w,h,t.levels-1))this.device.queue.writeTexture({texture:t.gpu,mipLevel:m.level,origin:[m.x,m.y]},m.data,{bytesPerRow:m.width*4,rowsPerImage:m.height},[m.width,m.height]);
  }

  destroyTexture(t) { if(t?.gpu)this.deferredDestroy.push(t.gpu);if(t?.depthTex)this.deferredDestroy.push(t.depthTex); }

  // Offscreen colour + depth target; the returned object is also a normal (linear, clamped) texture
  createRenderTarget(w, h, { sampleDepth = false } = {}) {
    // COPY_SRC: the Iris post chain seeds its buffers from the scene colour.
    const tex = this.device.createTexture({ size: [w, h], format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC });
    const t = { gpu: tex, width: w, height: h, mipmaps: false, levels: 1, filter: 'linear', wrap: 'clamp', view: tex.createView() };
    t.bg = this.device.createBindGroup({ layout: this.bgl2, entries: [{ binding: 0, resource: t.view }, { binding: 1, resource: this._sampler('linear', 'clamp', false) }] });
    if (sampleDepth) {
      // Sampled depth (mirrors WebGL 2's depthTexture): the texture binding
      // lets a pack pass read scene depth; the render view draws into it.
      t.depthTex = this.device.createTexture({ size: [w, h], format: 'depth32float', usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC });
      t.depthView = t.depthTex.createView();
      t.depthTexture = { gpu: t.depthTex, width: w, height: h, mipmaps: false, levels: 1, filter: 'linear', wrap: 'clamp', view: t.depthView };
    } else {
      t.depthTex = this.device.createTexture({ size: [w, h], format: 'depth24plus', usage: GPUTextureUsage.RENDER_ATTACHMENT });
      t.depthView = t.depthTex.createView();
    }
    return t;
  }

  // Copy the depth of one target (or the screen) into another, like WebGL 2's copyDepth.
  copyDepth(from, to) {
    if (!from || !to || !to.depthTex) return;
    const enc = this.encoder;
    if (!enc) return;
    const src = from.depthTex;
    if (!src) return;
    this.withRawEncoder((e) => {
      e.copyTextureToTexture({ texture: src }, { texture: to.depthTex }, [to.width, to.height]);
    });
    this.setRenderTarget(this.target);
  }

  // Draw into a render target (null = the screen). clear = [r, g, b, a] clears colour + depth.
  setRenderTarget(t, clear) {
    this.target = t || null;
    if (!this.encoder) return;
    this.scissor = null;
    this._beginPass(clear ? { r: clear[0], g: clear[1], b: clear[2], a: clear[3] === undefined ? 1 : clear[3] } : null, !!clear);
  }

  // True while the GPU is more than a frame behind (used to pace uncapped frame rates)
  busy() { return (this.inflight || 0) >= 2; }

  // Run raw GPU commands inside this frame: ends the current render pass,
  // hands the encoder over (copies, custom multi-target passes, ...), then
  // drops all cached render state. The device is left WITHOUT an open pass;
  // call setRenderTarget afterwards to restore the normal drawing invariant.
  withRawEncoder(fn) {
    if (this.pass) { this.pass.end(); this.pass = null; }
    const r = fn(this.encoder);
    this._curPipe = null; this._curBg0 = null; this._curBg0Off = -1;
    this._curBg1Off = -1; this._curTex = null; this._curVBuf = null; this._curIBuf = null;
    this._depthDirty = true;
    if (this.scissor) { this.scissor = null; }
    return r;
  }

  // Blit a render-target texture to another target (or the screen). Used for
  // shader-pack passthrough when the pack is compiling or disabled.
  copyColor(from, to = null) {
    if (!from) return;
    const d = this.device;
    this._blitPipes = this._blitPipes || new Map();
    const format = to ? 'rgba8unorm' : this.format;
    let pipe = this._blitPipes.get(format);
    if (!pipe) {
      const mod = d.createShaderModule({code: `
@group(0) @binding(0) var t: texture_2d<f32>;
@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  var p = array(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0));
  return vec4f(p[i], 0.0, 1.0);
}
@fragment fn fs(@builtin(position) p: vec4f) -> @location(0) vec4f {
  return textureLoad(t, vec2i(p.xy), 0);
}`});
      const bgl = d.createBindGroupLayout({entries: [{binding: 0, visibility: 2, texture: {sampleType: 'float', viewDimension: '2d', multisampled: false}}]});
      pipe = d.createRenderPipeline({layout: d.createPipelineLayout({bindGroupLayouts: [bgl]}),
        vertex: {module: mod, entryPoint: 'vs'}, fragment: {module: mod, entryPoint: 'fs', targets: [{format}]},
        primitive: {topology: 'triangle-list', cullMode: 'none'}});
      pipe._bgl = bgl;
      this._blitPipes.set(format, pipe);
    }
    const view = from.view || from.gpu.createView();
    const bg = d.createBindGroup({layout: pipe._bgl, entries: [{binding: 0, resource: view}]});
    this.withRawEncoder((enc) => {
      const pass = enc.beginRenderPass({colorAttachments: [{view: to ? to.view : this.colorView, loadOp: 'clear', clearValue: {r: 0, g: 0, b: 0, a: 1}, storeOp: 'store'}]});
      pass.setPipeline(pipe);
      pass.setBindGroup(0, bg);
      pass.draw(3);
      pass.end();
    });
    this.setRenderTarget(to);
  }

  // ---------------------------------------------------------------- meshes

  createMesh(format, vertices, opts = {}) {
    const m = { format, vbuf: null, vsize: 0, ibuf: null, vertexCount: 0, indexCount: 0, quads: !!opts.quads };
    this.updateMesh(m, vertices, opts);
    return m;
  }

  // WebGPU-only water reflections. WebGL 2 copies the opaque scene here;
  // WebGPU exposes the same contract (waterReflection + reflectionActive +
  // reflectionInverseProj + reflectionSky) so renderer code can use either
  // device. copyTextureToTexture does the copy in one encoder pass.
  captureWaterReflection(projection, sky) {
    const enc = this.encoder;
    if (!enc) return;
    let r = this.waterReflection;
    if (!r || r.width !== this.width || r.height !== this.height) {
      this.clearWaterReflection();
      r = this.waterReflection = this.createRenderTarget(this.width, this.height, { sampleDepth: true });
    }
    const srcColor = this.target ? this.target.gpu : this.colorTex;
    const srcDepth = this.target ? this.target.depthTex : this.depthTex;
    this.withRawEncoder((e) => {
      if (srcColor) e.copyTextureToTexture({ texture: srcColor }, { texture: r.gpu }, [r.width, r.height]);
      if (srcDepth) e.copyTextureToTexture({ texture: srcDepth }, { texture: r.depthTex }, [r.width, r.height]);
    });
    this.setRenderTarget(this.target);
    try { this.reflectionInverseProj = mat4.invert(this.reflectionInverseProj || mat4.create(), projection); this.reflectionSky = sky; this.reflectionActive = true; } catch {}
  }

  clearWaterReflection() {
    const r = this.waterReflection;
    if (r) this.destroyTexture(r);
    this.waterReflection = null;
    this.reflectionActive = false;
  }

  setTerrainAnimation(animation, frame) { this.terrainAnimation = animation; if (animation) animation.frame = frame; }

  // No vertex waving on WebGPU yet: the GLSL waving code is not translated
  // to WGSL. This stub keeps the packed state-id texture and the animation
  // handle alive so pack loading does not break; plants do not wave.
  createTerrainAnimation(source, lookup, lighting = '', reflections = false) {
    const ids = this.createTexture({ ...(lookup || { width: 1, height: 1, data: new Uint8Array(4) }), filter: 'nearest' });
    this._terrainWave = null;
    return { ids, frame: null, reflections: !!reflections, destroy: () => { if (this.terrainAnimation?.ids === ids) this.terrainAnimation = null; this.destroyTexture(ids); } };
  }

  updateMesh(m, vertices, opts = {}) {
    const d = this.device;
    const bytes = Math.max(16, (vertices.byteLength + 3) & ~3);
    if (!m.vbuf || m.vsize < bytes) {
      if (m.vbuf) this.deferredDestroy.push(m.vbuf);
      m.vbuf = d.createBuffer({ size: bytes, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
      m.vsize = bytes;
    }
    if (vertices.byteLength) d.queue.writeBuffer(m.vbuf, 0, vertices.buffer, vertices.byteOffset, vertices.byteLength);
    m.vertexCount = vertices.byteLength / vertexLayout(m.format).byteStride;
    m.byteLength = vertices.byteLength;
    if (opts.quads !== undefined) m.quads = !!opts.quads;
    if (opts.indices) {
      const idx = opts.indices instanceof Uint32Array ? opts.indices : new Uint32Array(opts.indices);
      if (m.ibuf) this.deferredDestroy.push(m.ibuf);
      m.ibuf = d.createBuffer({ size: Math.max(16, (idx.byteLength + 3) & ~3), usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST });
      d.queue.writeBuffer(m.ibuf, 0, idx);
      m.indexCount = idx.length;
      m.quads = false;
    } else if (m.quads) {
      this._ensureQuads(m.vertexCount / 4);
      m.indexCount = (m.vertexCount / 4) * 6;
    } else m.indexCount = 0;
  }

  destroyMesh(m) {
    if (!m) return;
    if (m.vbuf) this.deferredDestroy.push(m.vbuf);
    if (m.ibuf) this.deferredDestroy.push(m.ibuf);
  }

  // ---------------------------------------------------------------- pipelines

  _pipeline(name, s, primitive) {
    const fmtOut = this.target ? 'rgba8unorm' : this.format;
    // Fast path: same state object as the previous draw (the section loops pass
    // one shared state object to hundreds of draws). Reference + field checks
    // replace the per-draw string build; the field snapshot also catches the
    // few callers that mutate a shared state object in place.
    if (s === this._lastState && this._lastPipeName === name && this._lastPrim === primitive && this._lastFmtOut === fmtOut && this._lastSnap && snapMatches(this._lastSnap, s)) return this._lastPipe;
    const cullKey = s.cull === 'front' ? 2 : (s.cull ? 1 : 0);
    const key = fmtOut + name + '|' + (s.blend || 'none') + (s.depthTest === false ? 0 : 1) + (s.depthWrite === false ? 0 : 1) + cullKey + (s.polygonOffset ? 1 : 0) + (s.depthFunc === 'equal' ? 'e' : '') + (s.colorWrite === false ? 'n' : '') + primitive;
    let p = this.pipelines.get(key);
    if (p) { this._lastState = s; this._lastPipeName = name; this._lastPrim = primitive; this._lastFmtOut = fmtOut; this._lastSnap = snapOf(s); this._lastPipe = p; return p; }
    const fmt = PIPELINE_FORMAT[name];
    const mod = this.modules[name];
    const target = { format: fmtOut };
    if (s.colorWrite === false) target.writeMask = 0;
    if (s.blend && s.blend !== 'none') target.blend = BLENDS[s.blend] || BLENDS.alpha;
    const tri = primitive !== 'lines';
    p = this.device.createRenderPipeline({
      layout: this.layout,
      vertex: {
        module: mod, entryPoint: 'vs',
        buffers: [(() => {
          const L = vertexLayout(fmt);
          const fmtName = (a) => (a.type === 'unorm16' ? 'unorm16x' : a.type === 'unorm8' ? 'unorm8x' : 'float32x') + a.size;
          return { arrayStride: L.byteStride, attributes: L.attrs.map((a, i) => ({ shaderLocation: i, offset: a.byteOffset, format: fmtName(a) })) };
        })()],
      },
      fragment: { module: mod, entryPoint: 'fs', targets: [target] },
      primitive: { topology: tri ? 'triangle-list' : 'line-list', cullMode: !tri ? 'none' : s.cull === 'front' ? 'front' : s.cull ? 'back' : 'none', frontFace: 'ccw' },
      depthStencil: {
        format: 'depth24plus', depthWriteEnabled: s.depthWrite !== false, depthCompare: s.depthTest === false ? 'always' : s.depthFunc === 'equal' ? 'equal' : 'less-equal',
        depthBias: s.polygonOffset && tri ? -1 : 0, depthBiasSlopeScale: s.polygonOffset && tri ? -1 : 0,
      },
    });
    this.pipelines.set(key, p);
    this._lastState = s; this._lastPipeName = name; this._lastPrim = primitive; this._lastFmtOut = fmtOut; this._lastSnap = snapOf(s); this._lastPipe = p;
    return p;
  }

  // ---------------------------------------------------------------- frame

  beginFrame(clear) {
    this.encoder = this.device.createCommandEncoder();
    this.target = null;
    this.colorTex = this.ctx.getCurrentTexture();
    this.colorView = this.colorTex.createView();
    this._prevDraw = null;
    this.drawCount = 0;
    this.globalCount = 0;
    this._pushGlobals();
    this._beginPass({ r: clear[0], g: clear[1], b: clear[2], a: 1 }, true);
  }

  _beginPass(clearColor, clearDepth) {
    if (this.pass) this.pass.end();
    this.pass = this.encoder.beginRenderPass({
      colorAttachments: [{ view: this.target ? this.target.view : this.colorView, loadOp: clearColor ? 'clear' : 'load', clearValue: clearColor || undefined, storeOp: 'store' }],
      depthStencilAttachment: { view: this.target ? this.target.depthView : this.depthView, depthLoadOp: clearDepth ? 'clear' : 'load', depthClearValue: 1, depthStoreOp: 'store' },
    });
    // WebGPU render state does not survive a pass break: drop all cached sets.
    this._curPipe = null; this._curBg0 = null; this._curBg0Off = -1;
    this._curBg1Off = -1; this._curTex = null; this._curVBuf = null; this._curIBuf = null;
    // After a depth clear the buffer is known-clean, so a later clearDepth is a
    // no-op until something actually writes depth (the sky never does — all its
    // draws are depthTest:false/depthWrite:false — so the post-sky clearDepth
    // in render() costs nothing instead of a full pass break).
    this._depthDirty = !clearDepth;
    if (this.scissor) this._applyScissor();
  }

  clearDepth() {
    if (!this._depthDirty) return;
    this._beginPass(null, true);
  }

  _makeBg0(lm) {
    return this.device.createBindGroup({ layout: this.bgl0, entries: [
      { binding: 0, resource: { buffer: this.globalBuf, size: GLOBAL_STRIDE } },
      { binding: 1, resource: lm.gpu.createView() },
      { binding: 2, resource: this._sampler('linear', 'clamp', false) }] });
  }

  // Grow the per-frame uniform rings instead of dropping draws. Commands
  // already recorded bind the buffer that existed then, so: keep that buffer
  // alive, upload its staged slice before submit, and start a fresh pass so
  // later draws use the new one.
  _growRings() {
    const oldDrawData = this.drawData, oldGlobalData = this.globalData;
    const oldDrawBuf = this.drawBuf, oldGlobalBuf = this.globalBuf;
    this.drawCapacity *= 2;
    this.globalCapacity *= 2;
    this._allocUniforms();
    this.drawData.set(oldDrawData);
    this.globalData.set(oldGlobalData);
    (this.retiredRings ||= []).push(
      { buf: oldDrawBuf, data: oldDrawData, bytes: this.drawCount * DRAW_STRIDE },
      { buf: oldGlobalBuf, data: oldGlobalData, bytes: this.globalCount * GLOBAL_STRIDE });
    this.deferredDestroy.push(oldDrawBuf, oldGlobalBuf);
    this.curBg0 = this._makeBg0(this.lightmap);
    this.bg0Cache.set(this.lightmap, this.curBg0);
    if (this.pass) this._beginPass(null, false);
  }

  _pushGlobals() {
    if (this.globalCount >= this.globalCapacity) this._growRings();
    this.globalData.set(this.globalsData, this.globalCount * GLOBAL_STRIDE / 4);
    this.curGlobalOffset = this.globalCount * GLOBAL_STRIDE;
    this.globalCount++;
    const lm = this.lightmap;
    let bg = this.bg0Cache.get(lm);
    if (!bg) { bg = this._makeBg0(lm); this.bg0Cache.set(lm, bg); }
    this.curBg0 = bg;
  }

  setGlobals(g) {
    const G = this.globalsData;
    if (g.view) G.set(g.view, 0);
    if (g.proj) G.set(g.proj, 16);
    if (g.fogStart !== undefined) G[32] = g.fogStart;
    if (g.fogEnd !== undefined) G[33] = g.fogEnd;
    if (g.fogDensity !== undefined) G[34] = g.fogDensity;
    if (g.fogMode !== undefined) G[35] = g.fogMode;
    if (g.fogColor) { G[36] = g.fogColor[0]; G[37] = g.fogColor[1]; G[38] = g.fogColor[2]; }
    if (g.lightmap) this.lightmap = g.lightmap;
    if(g.dynamicLights)G.set(g.dynamicLights,40);
    if (this.encoder) this._pushGlobals();
  }

  setScissor(r) {
    this.scissor = r;
    if (this.pass) this._applyScissor();
  }

  _applyScissor() {
    const r = this.scissor;
    const tw = this.target ? this.target.width : this.width, th = this.target ? this.target.height : this.height;
    if (!r) { this.pass.setScissorRect(0, 0, tw, th); return; }
    const x = Math.max(0, Math.floor(r[0])), y = Math.max(0, Math.floor(r[1]));
    const w = Math.max(0, Math.min(tw - x, Math.ceil(r[2]))), h = Math.max(0, Math.min(th - y, Math.ceil(r[3])));
    this.pass.setScissorRect(x, y, w, h);
  }

  draw(d) {
    const m = d.mesh;
    if (!m || !m.vertexCount || !this.pass) return;
    const w = this.drawCount * (DRAW_STRIDE / 4); // word offset of this draw's slot
    const model = d.model || IDENTITY;
    const params = d.params || DEFAULT_PARAMS[d.pipeline] || ZERO16;
    // When the previous draw used the same model+params arrays with unchanged
    // contents, reuse its ring slot: the bind group below gets the previous
    // dynamic offset, so the GPU reads identical bytes and no slot is spent.
    // (WebGPU has no persistent uniform location like WebGL, so the slot
    // itself must be reused — skipping the copy alone would leave zeros.)
    // The ring is append-only within a frame and survives pass breaks, and a
    // ring grow copies staged bytes to the new buffer at the same offsets,
    // so the reused offset stays valid in all three cases.
    const prev = this._prevDraw;
    let off;
    if (prev && prev.model === model && prev.params === params && same16(this.drawData, prev.w, model) && same16(this.drawData, prev.w + 16, params)) {
      off = prev.w * 4;
    } else {
      if (this.drawCount >= this.drawCapacity) this._growRings();
      const w = this.drawCount * (DRAW_STRIDE / 4);
      this.drawData.set(model, w);
      this.drawData.set(params, w + 16);
      this._prevDraw = { model, params, w };
      off = this.drawCount * DRAW_STRIDE;
      this.drawCount++;
    }
    const prim = d.primitive === 'lines' ? 'lines' : 'triangles';
    const pass = this.pass;
    // Skip redundant sets: the section loops draw hundreds of meshes with the
    // same pipeline/state/atlas back to back (mirrors the WebGL2 draw caches).
    const pipe = this._pipeline(d.pipeline, d.state || {}, prim);
    if (pipe !== this._curPipe) { pass.setPipeline(pipe); this._curPipe = pipe; }
    if (this.curBg0 !== this._curBg0 || this.curGlobalOffset !== this._curBg0Off) {
      pass.setBindGroup(0, this.curBg0, [this.curGlobalOffset]);
      this._curBg0 = this.curBg0; this._curBg0Off = this.curGlobalOffset;
    }
    if (off !== this._curBg1Off) { pass.setBindGroup(1, this.bg1, [off]); this._curBg1Off = off; }
    const t0 = (d.textures && d.textures[0] && d.textures[0].bg) ? d.textures[0] : this.white;
    if (t0 !== this._curTex) { pass.setBindGroup(2, t0.bg); this._curTex = t0; }
    if (m.vbuf !== this._curVBuf) { pass.setVertexBuffer(0, m.vbuf); this._curVBuf = m.vbuf; }
    if (d.state?.depthWrite !== false) this._depthDirty = true;
    if (m.quads || m.ibuf) {
      const ib = m.quads ? this.quadBuffer : m.ibuf;
      if (ib !== this._curIBuf) { pass.setIndexBuffer(ib, 'uint32'); this._curIBuf = ib; }
      const count = d.count !== undefined ? d.count : m.indexCount;
      if (count > 0) pass.drawIndexed(count, 1, d.first || 0, 0, 0);
    } else {
      const count = d.count !== undefined ? d.count : m.vertexCount;
      if (count > 0) pass.draw(count, 1, d.first || 0, 0);
    }
  }

  endFrame() {
    if (!this.encoder) return;
    this.pass.end();
    this.pass = null;
    const q = this.device.queue;
    // Rings retired by _growRings: their commands are already encoded against
    // the old buffers, so those slices must land before submit.
    if (this.retiredRings) for (const r of this.retiredRings) if (r.bytes) q.writeBuffer(r.buf, 0, r.data.buffer, 0, r.bytes);
    if (this.drawCount) q.writeBuffer(this.drawBuf, 0, this.drawData.buffer, 0, this.drawCount * DRAW_STRIDE);
    if (this.globalCount) q.writeBuffer(this.globalBuf, 0, this.globalData.buffer, 0, this.globalCount * GLOBAL_STRIDE);
    let readback = null;
    if (this.captureWaiters.length) {
      const bpr = Math.ceil(this.width * 4 / 256) * 256;
      readback = { buf: this.device.createBuffer({ size: bpr * this.height, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ }), bpr, w: this.width, h: this.height, waiters: this.captureWaiters.splice(0) };
      this.encoder.copyTextureToBuffer({ texture: this.colorTex }, { buffer: readback.buf, bytesPerRow: bpr }, [this.width, this.height]);
    }
    q.submit([this.encoder.finish()]);
    if (this.retiredRings) this.retiredRings.length = 0;
    this.encoder = null;
    this.target = null;
    this.inflight = (this.inflight || 0) + 1;
    const dead = this.deferredDestroy.splice(0);
    // A lost device rejects this (and every later submit is a no-op) — never
    // let it surface as an unhandled rejection; the onlost handler above
    // owns recovery (fall back to WebGL 2, then reload once).
    q.onSubmittedWorkDone().then(() => { this.inflight--; for (const b of dead) b.destroy(); }, () => { this.inflight--; });
    if (readback) this._finishReadback(readback);
    // Grow uniform rings for the next frame if this frame overflowed
    if (this.drawCount >= this.drawCapacity || this.globalCount >= this.globalCapacity) {
      this.deferredDestroy.push(this.drawBuf, this.globalBuf);
      if (this.drawCount >= this.drawCapacity) this.drawCapacity *= 2;
      if (this.globalCount >= this.globalCapacity) this.globalCapacity *= 2;
      this._allocUniforms();
    }
  }

  async _finishReadback(r) {
    await r.buf.mapAsync(GPUMapMode.READ);
    const src = new Uint8Array(r.buf.getMappedRange());
    const out = new Uint8Array(r.w * r.h * 4);
    const bgra = this.format.startsWith('bgra');
    for (let y = 0; y < r.h; y++) {
      for (let x = 0; x < r.w; x++) {
        const s = y * r.bpr + x * 4, o = (y * r.w + x) * 4;
        out[o] = src[s + (bgra ? 2 : 0)]; out[o + 1] = src[s + 1]; out[o + 2] = src[s + (bgra ? 0 : 2)]; out[o + 3] = 255;
      }
    }
    r.buf.unmap();
    r.buf.destroy();
    for (const w of r.waiters) w({ width: r.w, height: r.h, data: out });
  }

  capture() { return new Promise((res) => this.captureWaiters.push(res)); }
}

const IDENTITY = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
const ZERO16 = new Float32Array(16);
// True when the 16 floats at word offset `off` in `ring` equal `src`.
function same16(ring, off, src) {
  for (let i = 0; i < 16; i++) if (ring[off + i] !== src[i]) return false;
  return true;
}
// Snapshot of the pipeline-relevant state fields (see _pipeline's key).
function snapOf(s) {
  const cull = s.cull === 'front' ? 2 : (s.cull ? 1 : 0);
  return { blend: s.blend || 'none', dt: s.depthTest !== false, dw: s.depthWrite !== false, cull, po: !!s.polygonOffset, df: s.depthFunc === 'equal', cw: s.colorWrite !== false };
}
function snapMatches(snap, s) {
  const cull = s.cull === 'front' ? 2 : (s.cull ? 1 : 0);
  return (s.blend || 'none') === snap.blend && (s.depthTest !== false) === snap.dt && (s.depthWrite !== false) === snap.dw && cull === snap.cull && !!s.polygonOffset === snap.po && (s.depthFunc === 'equal') === snap.df && (s.colorWrite !== false) === snap.cw;
}
