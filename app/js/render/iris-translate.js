// Iris/OptiFine GLSL (desktop 120-style) -> GLSL 1.30 with split samplers,
// ready for naga parseGlsl -> WGSL. Used for full-program (gbuffers/shadow/
// composite/final) pack support on the WebGPU backend.
//
// Pipeline per stage: expand #includes -> resolve #if/#ifdef conditionals
// (reuses activeGLSL) -> expand object-like and function-like #defines ->
// strip directives -> rewrite legacy (attribute/varying/gl_*) names ->
// split combined samplers (+ sampler-typed params) -> layout(binding=N).
//
// The existing WebGL2 path (final pass + waving only) is untouched; this
// module feeds the WebGPU Iris runtime. Pure functions except the injected
// file reader and naga instance, so headless drivers can exercise it.
import {glslCondition} from './glsl-preprocessor.js';

const IDENT = '[A-Za-z_]\\w*';

// Huber-style: resolve `shaders/`-rooted includes. readFile(path) must be a
// sync (path)->string|null. `/lib/x` is rooted at shadersRoot; anything else
// resolves relative to the including file. Returns expanded source.
export function expandIrisIncludes(entryPath, readFile, shadersRoot = 'shaders/') {
  const norm = (p) => {
    const out = [];
    for (const part of p.split('/')) {
      if (part === '..') { if (!out.length) throw Error('Shader include escapes shaders folder: ' + entryPath); out.pop(); }
      else if (part && part !== '.') out.push(part);
    }
    return out.join('/');
  };
  const read = (name, chain = []) => {
    name = norm(name);
    if (chain.includes(name)) throw Error('Cyclic shader include: ' + [...chain, name].join(' -> '));
    if (chain.length > 64) throw Error('Too many shader include levels: ' + name);
    let source = readFile(name);
    if (source === null || source === undefined) throw Error('Missing shader include: ' + name);
    source = String(source).replace(/\r\n?/g, '\n').replace(/\\\n/g, ' ');
    return source.replace(/^[ \t]*#include\s+"([^"]+)"[ \t]*$/gm, (_, path) =>
      read(path.startsWith('/') ? shadersRoot + path.slice(1) : name.slice(0, name.lastIndexOf('/') + 1) + path, [...chain, name]));
  };
  return read(entryPath);
}

// Evaluate #if conditions with pack macros. Unknown/erroring expressions
// resolve to 0 (pack mistake surfaces later as a naga error, not a crash).
function evalCondition(expr, macros) {
  try { return !!glslCondition(expr, macros); }
  catch { return false; }
}

// Conditional selection + directive bookkeeping. Returns {source, macros}
// where source has directives stripped (except #error, reported) and macros
// is name -> {params: [...pname]|null, body}. env seeds the macro table
// (e.g. {MC_VERSION:'12106', IS_IRIS:'1'}); dimension flags (THE_END/
// NETHER) and user option overrides are the caller's to add.
export function preprocessIrisStage(source, env = {}) {
  const macros = new Map(Object.entries(env).map(([k, v]) => [k, {params: null, body: String(v ?? '')}]));
  const stack = [];
  let active = true;
  const out = [];
  const errors = [];
  const clean = String(source).replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, (s) => s.replace(/[^\n]/g, ' '));
  const lines = String(source).split('\n');
  const clines = clean.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const d = /^[ \t]*#(\w+)\b[ \t]*(.*)$/.exec(clines[i]);
    if (!d) { if (active) out.push(line); continue; }
    const [, op, rawBody] = d;
    const body = rawBody.trim();
    if (op === 'if' || op === 'ifdef' || op === 'ifndef') {
      const yes = active && (op === 'if' ? evalCondition(body, condMap(macros))
        : op === 'ifdef' ? macros.has(body) : !macros.has(body));
      stack.push({parent: active, taken: yes});
      active = yes;
      continue;
    }
    if (op === 'elif' || op === 'else' || op === 'endif') {
      const top = stack.pop();
      if (!top) throw Error('Unmatched shader #' + op);
      if (op === 'endif') active = top.parent;
      else {
        const yes = top.parent && !top.taken && (op === 'else' || evalCondition(body, condMap(macros)));
        stack.push({parent: top.parent, taken: top.taken || yes});
        active = yes;
      }
      continue;
    }
    if (!active) continue;
    if (op === 'define') {
      const m = /^(\w+)(\(([^)]*)\))?[ \t]*(.*)$/.exec(rawBody);
      if (m) {
        const params = m[2] ? m[3].split(',').map((s) => s.trim()).filter(Boolean) : null;
        const cleanBody = m[4].replace(/\/\*[\s\S]*?\*\/|\/\/.*$/g, '').trim();
        macros.set(m[1], {params, body: cleanBody});
      }
      continue;
    }
    if (op === 'undef') { macros.delete(body.split(/\s/)[0]); continue; }
    if (op === 'error') { errors.push(rawBody.trim()); continue; }
    // #version/#extension/#line/#pragma and unknown directives: dropped.
  }
  if (stack.length) throw Error('Unclosed shader condition');
  return {macros, errors, source: out.join('\n')};
}

// glslCondition wants Map(name->string); function-likes read as '1' so bare
// references stay truthy, object-likes expand for numeric compares.
function condMap(macros) {
  const m = new Map();
  for (const [k, v] of macros) m.set(k, v.params ? '1' : v.body || '1');
  return m;
}

// Expand object-like and function-like macros over code text. Runs to a
// fixpoint (bounded); expanding names are banned inside their own bodies.
export function expandIrisMacros(source, macros) {
  function findCall(str, openIdx) {
    let depth = 0;
    for (let i = openIdx; i < str.length; i++) {
      const c = str[i];
      if (c === '(') depth++;
      else if (c === ')') { if (!--depth) return str.slice(openIdx + 1, i); }
      else if ((c === '"' || c === "'") && depth === 1) {
        // skip string literals at the top call level (good enough for args)
        let j = i + 1;
        while (j < str.length && str[j] !== c) j += str[j] === '\\' ? 2 : 1;
        i = j;
      }
    }
    return null;
  }
  function splitArgs(argStr) {
    const parts = [];
    let d0 = 0, q = null, cur = '';
    for (let i = 0; i < argStr.length; i++) {
      const c = argStr[i];
      if (q) { cur += c; if (c === q) q = null; else if (c === '\\' && i + 1 < argStr.length) cur += argStr[++i]; continue; }
      if (c === '"' || c === "'") { q = c; cur += c; continue; }
      if (c === '(') d0++;
      else if (c === ')') d0--;
      else if (c === ',' && !d0) { parts.push(cur); cur = ''; continue; }
      cur += c;
    }
    parts.push(cur);
    return parts;
  }
  function expandOnce(str, banned) {
    // Fresh regex per call: expansion recurses into macro bodies, so a
    // shared global regex would have its lastIndex clobbered mid-scan.
    const identRe = new RegExp('\\b(' + IDENT + ')\\b', 'g');
    let res = '', last = 0, m;
    identRe.lastIndex = 0;
    while ((m = identRe.exec(str))) {
      const name = m[1];
      const mac = macros.get(name);
      if (!mac || banned.has(name)) continue;
      if (mac.params) {
        const rest = str.slice(identRe.lastIndex);
        const pm = /^\s*\(/.exec(rest);
        if (!pm) continue;
        const openIdx = identRe.lastIndex + pm[0].length - 1;
        const argStr = findCall(str, openIdx);
        if (argStr === null) continue;
        const args = splitArgs(argStr);
        if (args.length !== mac.params.length) continue;
        let body = mac.body;
        mac.params.forEach((p, i) => {
          body = body.replace(new RegExp('\\b' + p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b', 'g'), args[i].trim());
        });
        res += str.slice(last, m.index) + expandText(body, new Set([...banned, name]));
        last = openIdx + 1 + argStr.length + 1; // skip past the call's closing paren
        identRe.lastIndex = last;
      } else if (mac.body) {
        res += str.slice(last, m.index) + expandText(mac.body, new Set([...banned, name]));
        last = identRe.lastIndex;
      } else {
        // flag define used as a value: leave the name (conditions already resolved it)
        continue;
      }
    }
    return res + str.slice(last);
  }
  function expandText(str, banned) {
    let prev = str;
    for (let i = 0; i < 50; i++) {
      const next = expandOnce(prev, banned);
      if (next === prev) return next;
      prev = next;
    }
    return prev;
  }
  return expandText(source, new Set());
}

// Rewrite legacy GLSL names for a 1.30-frontend parse. isVert selects
// in/out for varyings and attribute handling. Returns {source, attributes}
// where attributes lists pack-named vertex inputs the runtime must bind.
export function rewriteIrisStage(source, isVert) {
  let s = source;
  s = s.replace(/^[ \t]*#version[^\n]*$/gm, '');
  s = s.replace(/^[ \t]*#extension[^\n]*$/gm, '');
  s = s.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' ')).replace(/\/\/[^\n]*/g, '');
  s = s.replace(/\btexture2DLodEXT\b/g, 'textureLod');
  s = s.replace(/\btexture2DLod\b/g, 'textureLod');
  s = s.replace(/\btexture2DProj\b/g, 'textureProj');
  s = s.replace(/\btexture2D\b/g, 'texture');
  // legacy built-in uniforms/attributes -> declared mcjs_* names
  s = s.replace(/\bgl_MultiTexCoord0\b/g, 'mcjs_MTC0');
  s = s.replace(/\bgl_MultiTexCoord1\b/g, 'mcjs_MTC1');
  s = s.replace(/\bgl_MultiTexCoord\b/g, 'mcjs_MTC');
  s = s.replace(/\bgl_TextureMatrix\b/g, 'mcjs_TextureMatrix');
  s = s.replace(/\bgl_ModelViewProjectionMatrix\b/g, 'mcjs_MVP');
  s = s.replace(/\bgl_ModelViewMatrix\b/g, 'mcjs_MV');
  s = s.replace(/\bgl_ProjectionMatrix\b/g, 'mcjs_P');
  s = s.replace(/\bgl_NormalMatrix\b/g, 'mcjs_NM');
  s = s.replace(/\bgl_FogFragCoord\b/g, 'mcjs_FogFragCoord');
  s = s.replace(/\bgl_Normal\b/g, 'mcjs_Normal');
  s = s.replace(/\bgl_Color\b/g, 'mcjs_Color');
  s = s.replace(/\bgl_Vertex\b/g, 'mcjs_Vertex');
  // gl_Position/gl_FragCoord/gl_VertexID/gl_FrontFacing stay builtin.
  const attributes = [];
  const inputs = [];   // pack/legacy vertex inputs needing runtime binding
  const outputs = [];  // vertex varyings (fragment `in`s collected separately)
  if (isVert) {
    s = s.replace(/^[ \t]*attribute[ \t]+(highp[ \t]+|mediump[ \t]+|lowp[ \t]+)?(\w+)[ \t]+(\w+)(\s*\[[^\]]*\])?[ \t]*;/gm,
      (_, _p, type, name, arr) => {
        attributes.push({name, type, array: (arr || '').trim()});
        inputs.push(name);
        return 'in ' + type + ' ' + name + (arr || '') + ';';
      });
    s = s.replace(/\bvarying\b/g, 'out');
  } else {
    s = s.replace(/^[ \t]*attribute[ \t]+[\w<>]+[ \t]+\w+(\s*\[[^\]]*\])?[ \t]*;/gm, '');
    s = s.replace(/\bvarying\b/g, 'in');
  }
  // naga rejects matrix-typed in/out globals: split `in/out mat4 NAME;`
  // into 4 vec4s, rewriting writes (`NAME = expr;` -> per-column) and reads
  // (`NAME` -> mat4(c0,c1,c2,c3), which also keeps indexed reads working).
  s = (() => {
    const names = [];
    let t = s.replace(/(layout\s*\([^)]*\)\s*)?(in|out)[ \t]+(?:(?:highp|mediump|lowp)[ \t]+)?mat4[ \t]+(\w+)[ \t]*;/g,
      (full, _lay, dir, name) => {
        names.push(name);
        let d = '';
        for (let c = 0; c < 4; c++) d += dir + ' vec4 ' + name + '_mcjs_c' + c + ';\n';
        return d;
      });
    for (const name of names) {
      const esc = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      // writes: NAME = <expr>; (depth-aware to the terminating semicolon)
      const wRe = new RegExp('(?<![=!<>])\\b' + esc + '\\s*=\\s*(?![=>])', 'g');
      let res = '', last = 0, m;
      while ((m = wRe.exec(t))) {
        const es = m.index + m[0].length;
        let d0 = 0, d1 = 0, i = es;
        for (; i < t.length; i++) {
          const c = t[i];
          if (c === '(') d0++; else if (c === ')') d0--;
          else if (c === ';' && !d0 && !d1) break;
        }
        if (i >= t.length) break;
        const expr = '(' + t.slice(es, i).trim() + ')';
        let rep = '';
        for (let c = 0; c < 4; c++) rep += name + '_mcjs_c' + c + ' = ' + expr + '[' + c + '];\n';
        res += t.slice(last, m.index) + rep;
        last = i + 1;
        wRe.lastIndex = last;
      }
      if (last) t = res + t.slice(last);
      t = t.replace(new RegExp('\\b' + esc + '\\b', 'g'),
        'mat4(' + name + '_mcjs_c0,' + name + '_mcjs_c1,' + name + '_mcjs_c2,' + name + '_mcjs_c3)');
    }
    return t;
  })();
  const uses = (re) => re.test(s);
  let decl = '';
  if (isVert) {
    for (const n of ['mcjs_Vertex', 'mcjs_Normal', 'mcjs_Color', 'mcjs_MTC0', 'mcjs_MTC1']) {
      const type = n === 'mcjs_Normal' ? 'vec3' : 'vec4';
      if (uses(new RegExp('\\b' + n + '\\b'))) { decl += 'in ' + type + ' ' + n + ';\n'; inputs.push(n); }
    }
    if (uses(/\bmcjs_MTC\b/)) { decl += 'in vec4 mcjs_MTC[8];\n'; inputs.push('mcjs_MTC'); }
    if (uses(/\bmcjs_MV\b/)) decl += 'uniform mat4 mcjs_MV;\n';
    if (uses(/\bmcjs_P\b/)) decl += 'uniform mat4 mcjs_P;\n';
    if (uses(/\bmcjs_MVP\b/)) decl += 'uniform mat4 mcjs_MVP;\n';
    if (uses(/\bmcjs_NM\b/)) decl += 'uniform mat3 mcjs_NM;\n';
    if (uses(/\bmcjs_TextureMatrix\b/)) decl += 'uniform mat4 mcjs_TextureMatrix[8];\n';
    // naga's frontend does not know gl_VertexID: emulate as a vertex input
    // the runtime fills with the vertex index.
    if (uses(/\bgl_VertexID\b/)) {
      s = s.replace(/\bgl_VertexID\b/g, 'mcjs_VertexID');
      decl += 'in int mcjs_VertexID;\n';
      inputs.push('mcjs_VertexID');
    }
    if (uses(/\bmcjs_FogFragCoord\b/)) { decl += 'out float mcjs_FogFragCoord;\n'; outputs.push('mcjs_FogFragCoord'); }
  } else if (uses(/\bmcjs_FogFragCoord\b/)) decl += 'in float mcjs_FogFragCoord;\n';
  s = decl + s;
  // collect global in/out names (line-anchored; params never end lines with `;`)
  const seen = new Set();
  const varRe = /^[ \t]*(in|out)[ \t]+(?:(?:highp|mediump|lowp)[ \t]+)?\w+((?:[ \t]+\w+(?:\s*\[[^\]]*\])?)(?:\s*,\s*\w+(?:\s*\[[^\]]*\])?)*)[ \t]*;/gm;
  let vm;
  while ((vm = varRe.exec(s))) {
    const isOut = vm[1] === 'out';
    for (const piece of vm[2].split(',')) {
      const nm = /(\w+)(?:\s*\[[^\]]*\])?\s*$/.exec(piece.trim());
      if (!nm) continue;
      if (isVert ? (isOut && !seen.has(nm[1])) : (!isOut && !seen.has(nm[1]))) {
        seen.add(nm[1]);
        if (isVert && !isOut) { /* vertex inputs already recorded in order */ }
        else outputs.push(nm[1]);
      }
    }
  }
  return {source: s, attributes, inputs, varyings: outputs};
}

// Split combined samplers (this naga build rejects `uniform sampler2D` but
// accepts Vulkan-style split texture+sampler), including sampler-typed
// function params (definition + call sites), and inject layout(binding=N)
// on every global uniform. Each sampler yields two bindings (<name>_T,
// <name>_S).
function splitTop(s, sep) {
  const parts = [];
  let d0 = 0, d1 = 0, d2 = 0, cur = '';
  for (const c of s) {
    if (c === '(') d0++; else if (c === ')') d0--;
    else if (c === '[') d1++; else if (c === ']') d1--;
    else if (c === '{') d2++; else if (c === '}') d2--;
    if (c === sep && !d0 && !d1 && !d2) { parts.push(cur); cur = ''; } else cur += c;
  }
  parts.push(cur);
  return parts;
}
function splitDecl(type, pname, arr) {
  // NOTE: sampler2DShadow intentionally splits to a REGULAR texture2D+sampler
  // pair: this naga build implements no shadow-sampler type at all, so the
  // runtime binds the shadow map as a plain depth texture and shadow2D* calls
  // are rewritten to manual depth compares (see below).
  return type === 'sampler2DShadow' ? 'texture2D ' + pname + '_T' + arr + ', sampler ' + pname + '_S'
    : type === 'sampler3D' ? 'texture3D ' + pname + '_T' + arr + ', sampler ' + pname + '_S'
    : type === 'samplerCube' ? 'textureCube ' + pname + '_T' + arr + ', sampler ' + pname + '_S'
    : 'texture2D ' + pname + '_T' + arr + ', sampler ' + pname + '_S';
}
function splitSamplerParams(src) {
  const funcs = [];
  const defRe = /(^|[;{}])\s*(?:\w+\s+)+(\w+)\s*\(([^();{}]*)\)\s*\{/gm;
  let m;
  while ((m = defRe.exec(src))) {
    const name = m[2];
    if (name === 'main') continue;
    const parts = splitTop(m[3], ',');
    const pos = [];
    parts.forEach((p, i) => {
      const pm = /(?:^|\s)(?:in|out|inout)?\s*(sampler\w+)\s+(\w+)\s*(\[[^\]]*\])?\s*$/.exec(p.trim());
      if (pm) pos.push({i, type: pm[1], pname: pm[2], arr: pm[3] || ''});
    });
    if (pos.length) funcs.push({name, pos});
  }
  if (!funcs.length) return {src, funcs, paramNames: []};
  const paramNames = [];
  let out = src;
  for (const f of funcs) {
    const esc = f.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const dre = new RegExp('(\\b' + esc + '\\s*\\()([^();{}]*)(\\))');
    out = out.replace(dre, (full, pre, params, post) => {
      const parts = splitTop(params, ',');
      for (const p of f.pos) {
        parts[p.i] = splitDecl(p.type, p.pname, p.arr);
        paramNames.push({name: p.pname, type: p.type});
      }
      return pre + parts.join(', ') + post;
    });
  }
  for (const f of funcs) {
    const esc = f.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const callRe = new RegExp('\\b' + esc + '\\s*\\(', 'g');
    let res = '', last = 0, cm;
    const sorted = [...f.pos].sort((a, b) => a.i - b.i);
    while ((cm = callRe.exec(out))) {
      const openIdx = cm.index + cm[0].length - 1;
      let depth = 0, i = openIdx;
      for (; i < out.length; i++) {
        if (out[i] === '(') depth++;
        else if (out[i] === ')') { depth--; if (depth === 0) break; }
      }
      if (i >= out.length) break;
      const argStr = out.slice(openIdx + 1, i);
      if (/texture2D|texture3D|texture_depth_2d|sampler/.test(argStr)) continue;
      const args = splitTop(argStr, ',');
      let shift = 0, changed = false;
      for (const p of sorted) {
        const ai = p.i + shift;
        if (ai >= args.length) break;
        const a = args[ai].trim().replace(/^[()]|[()]+$/g, '');
        const am = /^(\w+)$/.exec(a);
        if (am) { args.splice(ai, 1, am[1] + '_T', am[1] + '_S'); shift++; changed = true; }
      }
      if (changed) {
        res += out.slice(last, openIdx + 1) + args.join(', ') + ')';
        last = i + 1;
      }
      callRe.lastIndex = i + 1;
    }
    if (last) out = res + out.slice(last);
  }
  return {src: out, funcs, paramNames};
}
export function injectIrisBindings(src, extraSamplers, isVert = false) {
  const bindings = [];
  const samplers = [];
  let idx = 0;
  const out = src.replace(/^[ \t]*uniform[ \t]+(highp[ \t]+|mediump[ \t]+|lowp[ \t]+)?(\w+)[ \t]+(\w+)(\s*\[[^\]]*\])?[ \t]*(=[^;]*)?;/gm,
    (m, _prec, type, name, arr) => {
      if (/^sampler/i.test(type)) {
        const tex = name + '_T', smp = name + '_S';
        samplers.push({name, tex, smp, type});
        bindings.push({name: tex, kind: 'texture', type: type === 'sampler2DShadow' ? 'sampler2D' : type, binding: idx});
        bindings.push({name: smp, kind: 'sampler', binding: idx + 1});
        const b = idx; idx += 2;
        if (type === 'sampler2D' || type === 'sampler2DShadow') return 'layout(binding=' + b + ') uniform texture2D ' + tex + (arr || '') + ';\nlayout(binding=' + (b + 1) + ') uniform sampler ' + smp + ';';
        if (type === 'sampler3D') return 'layout(binding=' + b + ') uniform texture3D ' + tex + (arr || '') + ';\nlayout(binding=' + (b + 1) + ') uniform sampler ' + smp + ';';
        if (type === 'samplerCube') return 'layout(binding=' + b + ') uniform textureCube ' + tex + (arr || '') + ';\nlayout(binding=' + (b + 1) + ') uniform sampler ' + smp + ';';
        return m;
      }
      bindings.push({name, kind: 'uniform', type: type + (arr ? '[]' : ''), binding: idx});
      return 'layout(binding=' + (idx++) + ') uniform ' + type + ' ' + name + (arr || '') + ';';
    });
  const ident = (n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const allSamplers = samplers.concat((extraSamplers || []).map((p) => ({name: p.name, tex: p.name + '_T', smp: p.name + '_S', type: p.type})));
  // Replace one sampler's shadow2D/shadow2DProj calls with manual depth
  // compares. The pack consumes results as `.r` (desktop shadow2D returns
  // vec4), so the emulation yields vec4(0.0/1.0).
  function replaceShadowCalls(text, s) {
    const n = ident(s.name);
    const kinds = [
      {re: new RegExp('\\bshadow2DProj\\s*\\(\\s*' + n + '\\s*,', 'g'), proj: true},
      {re: new RegExp('\\bshadow2D\\s*\\(\\s*' + n + '\\s*,', 'g'), proj: false},
    ];
    for (const {re, proj} of kinds) {
      let res = '', last = 0, m;
      while ((m = re.exec(text))) {
        const coordStart = m.index + m[0].length;
        let depth = 1, i = coordStart;
        for (; i < text.length; i++) {
          if (text[i] === '(') depth++;
          else if (text[i] === ')') { depth--; if (!depth) break; }
        }
        if (i >= text.length) break;
        const coord = text.slice(coordStart, i).trim();
        const c = '(' + coord + ')';
        const uv = proj ? c + '.xy / ' + c + '.w' : c + '.xy';
        const z = proj ? c + '.z / ' + c + '.w' : c + '.z';
        // Shadow maps are single-level: lod 0 is exact, and keeps the tap
        // legal inside data-dependent branches in either stage.
        const tap = 'textureLod(sampler2D(' + s.tex + ',' + s.smp + '),' + uv + ',0.0).r';
        res += text.slice(last, m.index) + 'vec4(' + tap + ' >= ' + z + ' ? 1.0 : 0.0)';
        last = i + 1;
        re.lastIndex = last;
      }
      if (last) text = res + text.slice(last);
    }
    return text;
  }
  // Hoist implicit-LOD taps on mipmapped (non-screen-buffer) samplers out of
  // data-dependent `if` bodies into uniform control flow. Screen-buffer taps
  // already use lod 0 (exact: single-level), and vertex taps use textureLod;
  // only `texture(sampler2D/3D/Cube(...),...)` survivors need hoisting.
  // Semantics-preserving: taps are side-effect-free, and hoisting is
  // skipped when call args reference body-local declarations or loops.
  function hoistBranchTaps(src) {
    const LOCAL_DECL = /\b(?:float|int|uint|bool|vec[234]|ivec[234]|uvec[234]|mat[234]|sampler\w+)\s+(\w+)\s*(?:=|,|;|\[)/g;
    let n = 0;
    for (let pass = 0; pass < 24; pass++) {
      // loop ranges (never hoist across loops)
      const loops = [];
      for (const m of src.matchAll(/\b(?:for|while)\s*\(/g)) {
        let d = 1, i = m.index + m[0].length;
        for (; i < src.length; i++) {
          if (src[i] === '(') d++;
          else if (src[i] === ')') { if (!--d) break; }
        }
        if (i >= src.length) continue;
        let j = i + 1;
        while (j < src.length && /\s/.test(src[j])) j++;
        if (src[j] !== '{') continue;
        let dd = 1, k = j + 1;
        for (; k < src.length; k++) {
          if (src[k] === '{') dd++;
          else if (src[k] === '}') { if (!--dd) break; }
        }
        loops.push([m.index, k]);
      }
      // if statements with brace bodies (+ their plain-else bodies, which are
      // equally non-uniform regions; `else if` chains surface as their own
      // `if` matches)
      const ifs = [];
      for (const m of src.matchAll(/\bif\s*\(/g)) {
        let d = 1, i = m.index + m[0].length;
        for (; i < src.length; i++) {
          if (src[i] === '(') d++;
          else if (src[i] === ')') { if (!--d) break; }
        }
        if (i >= src.length) continue;
        let j = i + 1;
        while (j < src.length && /\s/.test(src[j])) j++;
        if (src[j] !== '{') continue;
        let dd = 1, k = j + 1;
        for (; k < src.length; k++) {
          if (src[k] === '{') dd++;
          else if (src[k] === '}') { if (!--dd) break; }
        }
        if (k >= src.length) continue;
        ifs.push({ifStart: m.index, bodyStart: j, bodyEnd: k});
        let e = k + 1;
        while (e < src.length && /\s/.test(src[e])) e++;
        if (src.startsWith('else', e) && !/[A-Za-z0-9_]/.test(src[e + 4] || '')) {
          let f = e + 4;
          while (f < src.length && /\s/.test(src[f])) f++;
          if (src.startsWith('if', f) && /^if\s*\(/.test(src.slice(f))) {
            // else-if: inner `if` is its own match; nothing extra to scan
          } else if (src[f] === '{') {
            let d2 = 1, g = f + 1;
            for (; g < src.length; g++) {
              if (src[g] === '{') d2++;
              else if (src[g] === '}') { if (!--d2) break; }
            }
            if (g < src.length) ifs.push({ifStart: m.index, bodyStart: f, bodyEnd: g});
          }
        }
      }
      if (!ifs.length) break;
      const inLoop = (pos) => loops.some(([a, b]) => pos > a && pos < b);
      let moved = false;
      for (let k = ifs.length - 1; k >= 0 && !moved; k--) {
        const f = ifs[k];
        if (inLoop(f.ifStart)) continue;
        const body = src.slice(f.bodyStart, f.bodyEnd + 1);
        const locals = new Set();
        for (const lm of body.matchAll(LOCAL_DECL)) locals.add(lm[1]);
        const callRe = /\btexture\s*\(\s*sampler(?:2D|3D|Cube)\s*\(/g;
        let cm;
        while ((cm = callRe.exec(body))) {
          const absStart = f.bodyStart + cm.index;
          // skip calls nested in loops within this body. cm[0] already
          // contains two opens (`texture(` + `sampler*(`, so depth starts at 2.
          let dd = 2, i = absStart + cm[0].length;
          for (; i < src.length; i++) {
            if (src[i] === '(') dd++;
            else if (src[i] === ')') { if (!--dd) break; }
          }
          if (i >= src.length) break;
          const callText = src.slice(absStart, i + 1);
          const argIds = new Set([...callText.matchAll(/\b([A-Za-z_]\w*)\b/g)].map((x) => x[1]));
          let bad = false;
          for (const id of argIds) if (locals.has(id)) { bad = true; break; }
          if (bad) continue;
          if (inLoop(absStart)) continue;
          const tmp = 'mcjs_hoist_' + (n++);
          const indent = /[ \t]*$/.exec(src.slice(0, f.ifStart))[0];
          // whole statement when the call is a lone declaration initializer
          const stmtStart = Math.max(src.lastIndexOf(';', absStart - 1), src.lastIndexOf('{', absStart - 1), src.lastIndexOf('}', absStart - 1)) + 1;
          const stmtHead = src.slice(stmtStart, absStart);
          if (/^\s*vec4\s+\w+\s*=\s*$/.test(stmtHead) && /^\s*;\s*$/.test(src.slice(i + 1, src.indexOf('\n', i + 1)))) {
            // `vec4 t = tap;` -> move whole statement before the if
            const stmtEnd = src.indexOf('\n', i + 1) + 1;
            const stmt = src.slice(stmtStart, stmtEnd);
            src = src.slice(0, stmtStart) + src.slice(stmtEnd, f.ifStart) + indent + stmt.trim() + '\n' + src.slice(f.ifStart);
          } else {
            src = src.slice(0, f.ifStart) + indent + 'vec4 ' + tmp + ' = ' + callText + ';\n' +
              src.slice(f.ifStart, absStart) + tmp + src.slice(i + 1);
          }
          moved = true;
          break;
        }
      }
      if (!moved) break;
    }
    return src;
  }
  // Buffers with explicit `Mipmap = true` keep implicit-LOD sampling (only
  // legal in uniform control flow, which fullscreen post passes satisfy).
  // Every other screen buffer (colortex/gaux/shadow/depth targets default
  // to a single level) is sampled with lod 0: exact for single-level
  // textures, and legal inside data-dependent branches.
  const mipmap = new Map();
  for (const m of src.matchAll(/const\s+bool\s+(\w+)Mipmap\s*=\s*(true|false)/g)) mipmap.set(m[1], m[2] === 'true');
  const isScreenBuffer = (base) => /^(colortex\d+|gaux\d+|shadowtex\d+|shadowcolor\d+|depthtex\d+)$/.test(base);
  const needsLod0 = (base) => isScreenBuffer(base) && !mipmap.get(base);
  // Balanced-scan sampling-call rewrite: captures the call's top-level args
  // so the vertex stage can force an explicit LOD (implicit-LOD texture()
  // is illegal in vertex shaders) and textureSize can be measured.
  function rewriteCalls(text, fnName, sampName, build) {
    const re = new RegExp('\\b' + fnName + '\\s*\\(\\s*' + ident(sampName) + '\\s*,', 'g');
    let res = '', last = 0, m;
    while ((m = re.exec(text))) {
      const argStart = m.index + m[0].length;
      let depth = 1, i = argStart;
      for (; i < text.length; i++) {
        if (text[i] === '(') depth++;
        else if (text[i] === ')') { depth--; if (!depth) break; }
      }
      if (i >= text.length) break;
      const args = splitTop(text.slice(argStart, i), ',');
      res += text.slice(last, m.index) + build(args);
      last = i + 1;
      re.lastIndex = last;
    }
    return last ? res + text.slice(last) : text;
  }
  // Emulate textureSize (unimplemented in this naga build) with a runtime-
  // filled ivec uniform per sampled texture.
  function sizeofName(tex) { return 'mcjs_sizeof_' + tex; }
  let fixed = out;
  for (const s of allSamplers) {
    const n = ident(s.name);
    if (s.type === 'sampler2DShadow') {
      fixed = replaceShadowCalls(fixed, s);
    } else {
      const combo = (kind) => kind === 'sampler3D' ? 'sampler3D(' : kind === 'samplerCube' ? 'samplerCube(' : 'sampler2D(';
      const samp = combo(s.type) + s.tex + ',' + s.smp + ')';
      // rewriteCalls consumes `FN(sampName,` so args[0] is the coordinate.
      if (isVert) {
        fixed = rewriteCalls(fixed, 'textureProj', s.name,
          (a) => 'textureProjLod(' + samp + ',' + (a.length > 1 ? a.join(',') : a.join(',') + ',0.0') + ')');
        fixed = rewriteCalls(fixed, 'texture', s.name,
          (a) => 'textureLod(' + samp + ',' + (a.length > 1 ? a.join(',') : a.join(',') + ',0.0') + ')');
      } else if (needsLod0(s.name)) {
        fixed = rewriteCalls(fixed, 'texture', s.name,
          (a) => 'textureLod(' + samp + ',' + (a.length > 1 ? a.join(',') : a.join(',') + ',0.0') + ')');
      } else {
        fixed = fixed.replace(new RegExp('\\btextureProj\\s*\\(\\s*' + n + '\\s*,', 'g'), 'textureProj(' + samp + ',');
        fixed = fixed.replace(new RegExp('\\btexture\\s*\\(\\s*' + n + '\\s*,', 'g'), 'texture(' + samp + ',');
      }
      fixed = fixed.replace(new RegExp('\\btextureLod\\s*\\(\\s*' + n + '\\s*,', 'g'), 'textureLod(' + samp + ',');
      fixed = fixed.replace(new RegExp('\\btexelFetch\\s*\\(\\s*' + n + '\\s*,', 'g'), 'texelFetch(' + s.tex + ',');
      const sizeRe = new RegExp('\\btextureSize\\s*\\(\\s*' + n + '\\s*(?:,\\s*[^)]*)?\\)', 'g');
      if (sizeRe.test(fixed)) {
        sizeRe.lastIndex = 0;
        const su = sizeofName(s.tex);
        const utype = s.type === 'sampler3D' ? 'ivec3' : 'ivec2';
        bindings.push({name: su, kind: 'uniform', type: utype, sizeOf: s.tex, binding: idx});
        fixed = 'layout(binding=' + (idx++) + ') uniform ' + utype + ' ' + su + ';\n' + fixed.replace(sizeRe, su);
      }
    }
  }
  if (!isVert) fixed = hoistBranchTaps(fixed);
  return {src: fixed, bindings};
}

// Map gl_FragData[i] to declared location outputs (voxy-style layout outs
// pass through untouched).
function declareFragOutputs(src) {
  const noC = src.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/\/\/[^\n]*/g, '');
  const idx = [...new Set([...noC.matchAll(/gl_FragData\s*\[\s*(\d+)\s*\]/g)].map((m) => Number(m[1])))].sort((a, b) => a - b);
  let decl = '';
  for (const i of idx) { decl += 'layout(location=' + i + ') out vec4 mcjsFragData' + i + ';\n'; src = src.replace(new RegExp('gl_FragData\\s*\\[\\s*' + i + '\\s*\\]', 'g'), 'mcjsFragData' + i); }
  if (/\bgl_FragColor\b/.test(src)) { decl += 'layout(location=0) out vec4 mcjsFragColor;\n'; src = src.replace(/\bgl_FragColor\b/g, 'mcjsFragColor'); }
  return {src: decl + src, targets: idx.length ? idx : (/\bmcjsFragColor\b/.test(decl) ? [0] : [])};
}

// This naga build requires explicit layout(location=N) on every in/out
// global. Vertex inputs take 0..k in declaration order; varyings share one
// alphabetically-ordered location map across both stages so producer and
// consumer agree. Decls already carrying a layout() pass through.
export function assignIrisLocations(src, orderedNames) {
  let out = src;
  orderedNames.forEach((name, i) => {
    const esc = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp('^([ \\t]*)((?:in|out)\\b[^;\\n]*?\\b' + esc + '\\b[^;\\n]*;)', 'gm');
    out = out.replace(re, (_, indent, rest) => indent + 'layout(location=' + i + ') ' + rest);
  });
  return out;
}

// Full per-stage transform: expanded source -> naga-ready GLSL 1.30.
export function irisStageToGLSL130(expanded, {isVert, env} = {}) {
  const pre = preprocessIrisStage(expanded, env);
  if (pre.errors.length) return {ok: false, errors: pre.errors};
  let src = expandIrisMacros(pre.source, pre.macros);
  const rw = rewriteIrisStage(src, isVert);
  src = rw.source;
  const split = splitSamplerParams(src);
  src = split.src;
  let targets = [];
  if (!isVert) { const d = declareFragOutputs(src); src = d.src; targets = d.targets; }
  const bound = injectIrisBindings(src, split.paramNames, isVert);
  return {ok: true, glsl: bound.src, bindings: bound.bindings, targets, attributes: rw.attributes, inputs: rw.inputs, varyings: rw.varyings};
}

// Iris draw-buffer routing: which colortexN each fragment output writes.
// Must be read from the *preprocessed* fsh (Iris selects one DRAWBUFFERS
// comment per #if branch; rewriteIrisStage strips comments later). Returns
// the distinct values in first-seen order, e.g. ['016'] or [].
export function extractDrawBuffers(fshExpanded, env = {}) {
  const pre = preprocessIrisStage(fshExpanded, env);
  if (pre.errors.length) return {ok: false, errors: pre.errors};
  const src = expandIrisMacros(pre.source, pre.macros);
  const seen = [];
  for (const m of src.matchAll(/\/\*\s*(?:DRAWBUFFERS|RENDERTARGETS)\s*:\s*([^*]*?)\*\//g)) {
    const v = m[1].trim();
    if (v && !seen.includes(v)) seen.push(v);
  }
  return {ok: true, values: seen};
}

// Translate one program (vsh+fsh expanded sources) to WGSL with naga,
// with ONE shared binding table across both stages. The per-stage translator
// above numbers bindings independently (both stages start at 0), which
// collides when merged into a single WebGPU bind group; here shared names
// share one binding and stage-private names take fresh indices (texture
// T/S pairs stay adjacent: first-seen order is preserved). naga: the
// naga-wasm module (init() already called). Returns {ok, vertWgsl,
// fragWgsl, bindings (union, each with stages:['vert'|'frag']), inputs,
// varyings, targets, drawBuffers} or {ok:false, stage, ...}.
export function irisProgramToWGSLUnified(naga, vshExpanded, fshExpanded, opts = {}) {
  const env = opts.env || {};
  const draws = extractDrawBuffers(fshExpanded, env);
  if (!draws.ok) return {ok: false, stage: 'frag', errors: draws.errors};
  const V = irisStageToGLSL130(vshExpanded, {isVert: true, env});
  if (!V.ok) return {ok: false, stage: 'vert', errors: V.errors};
  const F = irisStageToGLSL130(fshExpanded, {isVert: false, env});
  if (!F.ok) return {ok: false, stage: 'frag', errors: F.errors};
  const key = (b) => b.kind + ':' + b.name;
  const union = [];
  const at = new Map();
  const take = (b, stage) => {
    const k = key(b);
    const i = at.get(k);
    if (i === undefined) { at.set(k, union.length); union.push({...b, binding: -1, stages: [stage]}); }
    else {
      const u = union[i];
      if (u.type !== b.type) return 'binding type mismatch for ' + b.name + ': ' + u.type + ' vs ' + b.type;
      if (!u.stages.includes(stage)) u.stages.push(stage);
    }
    return null;
  };
  for (const b of V.bindings) { const e = take(b, 'vert'); if (e) return {ok: false, stage: 'link', error: e}; }
  for (const b of F.bindings) { const e = take(b, 'frag'); if (e) return {ok: false, stage: 'link', error: e}; }
  union.forEach((b, i) => { b.binding = i; });
  const remap = (stage) => {
    const map = new Map(stage.bindings.map((b) => [b.binding, union[at.get(key(b))].binding]));
    // Single pass: sequential replaces would re-rewrite numbers when an old
    // number equals another binding's new number (swap collision).
    return stage.glsl.replace(/layout\(binding=(\d+)\)/g, (m, n) => 'layout(binding=' + (map.get(Number(n)) ?? n) + ')');
  };
  V.glsl = remap(V);
  F.glsl = remap(F);
  const varyingOrder = [...new Set([...V.varyings, ...F.varyings])].sort();
  V.glsl = assignIrisLocations(V.glsl, V.inputs);
  V.glsl = assignIrisLocations(V.glsl, varyingOrder);
  F.glsl = assignIrisLocations(F.glsl, varyingOrder);
  const inputType = (name, a) => a ? a.type
    : name === 'mcjs_Normal' ? 'vec3' : name === 'mcjs_VertexID' ? 'int' : 'vec4';
  const inputs = V.inputs.map((name, i) => {
    const a = V.attributes.find((x) => x.name === name);
    return {name, location: i, type: inputType(name, a), array: a ? a.array : ''};
  });
  const go = (glsl, stage) => {
    const mod = naga.parseGlsl(glsl, {stage, version: {Desktop: 130}});
    const valid = naga.validate(mod);
    return naga.writeWgsl(mod, valid);
  };
  let vertWgsl;
  try { vertWgsl = String(go(V.glsl, 'vertex')); }
  catch (e) { return {ok: false, stage: 'vert', error: String(e?.message || e).slice(0, 800)}; }
  try {
    const fragWgsl = String(go(F.glsl, 'fragment'));
    return {ok: true, vertWgsl, fragWgsl, bindings: union, inputs, varyings: varyingOrder, targets: F.targets, drawBuffers: draws.values, vertGLSL: opts.keepGLSL ? V.glsl : undefined, fragGLSL: opts.keepGLSL ? F.glsl : undefined};
  } catch (e) {
    return {ok: false, stage: 'frag', error: String(e?.message || e).slice(0, 800)};
  }
}
export function irisProgramToWGSL(naga, vshExpanded, fshExpanded, opts = {}) {
  const env = opts.env || {};
  const V = irisStageToGLSL130(vshExpanded, {isVert: true, env});
  if (!V.ok) return {ok: false, stage: 'vert', errors: V.errors};
  const F = irisStageToGLSL130(fshExpanded, {isVert: false, env});
  if (!F.ok) return {ok: false, stage: 'frag', errors: F.errors};
  const varyingOrder = [...new Set([...V.varyings, ...F.varyings])].sort();
  V.glsl = assignIrisLocations(V.glsl, V.inputs);
  V.glsl = assignIrisLocations(V.glsl, varyingOrder);
  F.glsl = assignIrisLocations(F.glsl, varyingOrder);
  const inputType = (name, a) => a ? a.type
    : name === 'mcjs_Normal' ? 'vec3' : name === 'mcjs_VertexID' ? 'int' : 'vec4';
  const inputs = V.inputs.map((name, i) => {
    const a = V.attributes.find((x) => x.name === name);
    return {name, location: i, type: inputType(name, a), array: a ? a.array : ''};
  });
  const go = (glsl, stage) => {
    const mod = naga.parseGlsl(glsl, {stage, version: {Desktop: 130}});
    const valid = naga.validate(mod);
    return naga.writeWgsl(mod, valid);
  };
  try {
    const vwgsl = String(go(V.glsl, 'vertex'));
    try {
      const fwgsl = String(go(F.glsl, 'fragment'));
      return {ok: true, vertWgsl: vwgsl, fragWgsl: fwgsl, vertBindings: V.bindings, fragBindings: F.bindings, targets: F.targets, inputs, varyings: varyingOrder, vertGLSL: V.glsl, fragGLSL: F.glsl};
    } catch (e) {
      return {ok: false, stage: 'frag', error: String(e?.message || e).slice(0, 800), fragGLSL: F.glsl, vertWgslLen: vwgsl.length};
    }
  } catch (e) {
    return {ok: false, stage: 'vert', error: String(e?.message || e).slice(0, 800), vertGLSL: V.glsl};
  }
}
