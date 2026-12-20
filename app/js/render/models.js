import {resourceName} from '../resource-models.js';
// Block/item model resolution and baking (port of vanilla FaceBakery). Worker-safe.
// Baked quad: { pos: Float32Array(12) [0..1 block space], uv: Float32Array(8) [atlas],
//   dir, cull, tint, shade, alpha (texture has transparency), ao }

const FACE_INDEX = { down: 0, up: 1, north: 2, south: 3, west: 4, east: 5 };
const DIR_VEC = [[0, -1, 0], [0, 1, 0], [0, 0, -1], [0, 0, 1], [-1, 0, 0], [1, 0, 0]];

// Vertex corner order per face (vanilla EnumFaceDirection). Values pick min (0) or max (1) per axis.
const FACE_CORNERS = [
  [[0, 0, 1], [0, 0, 0], [1, 0, 0], [1, 0, 1]], // down
  [[0, 1, 0], [0, 1, 1], [1, 1, 1], [1, 1, 0]], // up
  [[1, 1, 0], [1, 0, 0], [0, 0, 0], [0, 1, 0]], // north
  [[0, 1, 1], [0, 0, 1], [1, 0, 1], [1, 1, 1]], // south
  [[0, 1, 0], [0, 0, 0], [0, 0, 1], [0, 1, 1]], // west
  [[1, 1, 1], [1, 0, 1], [1, 0, 0], [1, 1, 0]], // east
];

function defaultUV(dir, from, to) {
  switch (dir) {
    case 0: return [from[0], 16 - to[2], to[0], 16 - from[2]];
    case 1: return [from[0], from[2], to[0], to[2]];
    case 2: return [16 - to[0], 16 - to[1], 16 - from[0], 16 - from[1]];
    case 3: return [from[0], 16 - to[1], to[0], 16 - from[1]];
    case 4: return [from[2], 16 - to[1], to[2], 16 - from[1]];
    case 5: return [16 - to[2], 16 - to[1], 16 - from[2], 16 - from[1]];
    default: return [0, 0, 16, 16];
  }
}

// 1.13-flattening renames: 1.8 blockstate file -> 26.3 file (exact names).
// The 1.8 engine (world/blockstates.js) keeps emitting 1.8 names; this table
// (+ the patterns in resolveFile) is the single place that maps them forward.
const FILE_ALIAS = {
  grass: 'grass_block', bed: 'red_bed', web: 'cobweb', reeds: 'sugar_cane',
  portal: 'nether_portal', lit_pumpkin: 'jack_o_lantern', fence: 'oak_fence',
  fence_gate: 'oak_fence_gate', trapdoor: 'oak_trapdoor', wooden_button: 'oak_button',
  wooden_pressure_plate: 'oak_pressure_plate', unlit_redstone_torch: 'redstone_torch',
  lit_furnace: 'furnace', mob_spawner: 'spawner', brick_block: 'bricks',
  quartz_column: 'quartz_pillar', snow_layer: 'snow', daylight_detector_inverted: 'daylight_detector',
  smooth_granite: 'polished_granite', smooth_diorite: 'polished_diorite',
  smooth_andesite: 'polished_andesite', wooden_door: 'oak_door',
  stone_monster_egg: 'infested_stone', cobblestone_monster_egg: 'infested_cobblestone',
  stone_brick_monster_egg: 'infested_stone_bricks', mossy_brick_monster_egg: 'infested_mossy_stone_bricks',
  cracked_brick_monster_egg: 'infested_cracked_stone_bricks', chiseled_brick_monster_egg: 'infested_chiseled_stone_bricks',
  stonebrick: 'stone_bricks', mossy_stonebrick: 'mossy_stone_bricks',
  cracked_stonebrick: 'cracked_stone_bricks', chiseled_stonebrick: 'chiseled_stone_bricks',
  noteblock: 'note_block', golden_rail: 'powered_rail', melon_block: 'melon',
  waterlily: 'lily_pad', nether_brick: 'nether_bricks', quartz_ore: 'nether_quartz_ore',
  slime: 'slime_block', hardened_clay: 'terracotta',
  lit_redstone_ore: 'redstone_ore', lit_redstone_lamp: 'redstone_lamp',
};
export class ModelStore {
  // models: { 'block/stone': json, 'item/apple': json, ... }; blockstates: { name: json }
  // atlas: { uv(name) -> [u0,v0,u1,v1] | null, hasAlpha(name) -> bool }
  constructor(models, blockstates, atlas) {
    this.models = models;
    this.blockstates = blockstates;
    this.atlas = atlas;
    this.resolved = new Map();
    this.baked = new Map();
    this.variantIndex = new Map();
  }

  resolveModel(name) {
    name=resourceName(name);
    if (this.resolved.has(name)) return this.resolved.get(name);
    const chain = [];
    let cur = name;
    let guard = 0;
    while (cur && guard++ < 32) {
      if (cur.startsWith('builtin/')) { chain.push({ builtin: cur }); break; }
      const j = this.models[cur] || this.models['block/' + cur];
      if (!j) break;
      chain.push(j);
      cur = resourceName(j.parent);
    }
    const textures = {};
    let elements = null;
    let ao = true;
    let display = {};
    let builtin = null;
    for (let i = chain.length - 1; i >= 0; i--) {
      const j = chain[i];
      if (j.builtin) { builtin = j.builtin; continue; }
      if (j.textures) Object.assign(textures, j.textures);
      if (j.elements) elements = j.elements;
      if (j.ambientocclusion === false) ao = false;
      if (j.display) display = Object.assign({}, display, j.display);
    }
    const resolveTex = (t) => {
      let g = 0;
      while (g++ < 16) {
        if (typeof t === 'string' && t.startsWith('#')) t = textures[t.slice(1)];
        else if (t && typeof t === 'object') t = t.sprite; // 26.3 complex refs: {force_translucent, sprite}
        else break;
      }
      return resourceName(t) || null;
    };
    const res = { name, textures, elements, ao, display, builtin, resolveTex };
    this.resolved.set(name, res);
    return res;
  }

  // Bake a model with rotation; result cached by key
  bakeModel(modelName, rx = 0, ry = 0, uvlock = false) {
    const key = modelName + '|' + rx + '|' + ry + '|' + (uvlock ? 1 : 0);
    let b = this.baked.get(key);
    if (b) return b;
    const m = this.resolveModel(modelName);
    const quads = [];
    let bounds = null;
    if (m.elements) {
      for (const el of m.elements) {
        for (const [faceName, face] of Object.entries(el.faces || {})) {
          const dir = FACE_INDEX[faceName];
          if (dir === undefined) continue;
          const q = this._bakeFace(m, el, dir, face, rx, ry, uvlock);
          if (q) quads.push(q);
        }
        // selection/visual bounds after rotation
        const bb = rotateBox(el.from, el.to, rx, ry);
        if (!bounds) bounds = bb; else {
          for (let i = 0; i < 3; i++) { bounds[i] = Math.min(bounds[i], bb[i]); bounds[i + 3] = Math.max(bounds[i + 3], bb[i + 3]); }
        }
      }
    }
    b = { quads, ao: m.ao, bounds, particle: m.resolveTex('#particle'), builtin: m.builtin, display: m.display };
    this.baked.set(key, b);
    return b;
  }

  _bakeFace(m, el, dir, face, rx, ry, uvlock) {
    const tex = m.resolveTex(face.texture);
    const auv = tex ? this.atlas.uv(tex) : null;
    if (!auv) return null;
    const from = el.from, to = el.to;
    const pos = new Float32Array(12);
    const corners = FACE_CORNERS[dir];
    for (let i = 0; i < 4; i++) {
      const c = corners[i];
      pos[i * 3] = c[0] ? to[0] : from[0];
      pos[i * 3 + 1] = c[1] ? to[1] : from[1];
      pos[i * 3 + 2] = c[2] ? to[2] : from[2];
    }
    // Element rotation
    if (el.rotation) applyElementRotation(pos, el.rotation);
    // Model rotation (x then y), around block centre
    if (rx || ry) for (let i = 0; i < 4; i++) rotateVertex(pos, i * 3, rx, ry);
    let ndir = rotateDir(dir, rx, ry);
    let cull = face.cullface !== undefined ? FACE_INDEX[face.cullface] : -1;
    if (cull !== undefined && cull >= 0) cull = rotateDir(cull, rx, ry);
    if (cull === undefined) cull = -1;

    // UVs (in 0..16 texture space)
    const uvs = face.uv || defaultUV(dir, from, to);
    const rot = ((face.rotation || 0) / 90) | 0;
    const uv = new Float32Array(8);
    if (uvlock && (rx || ry)) {
      // Project rotated vertices back onto the face plane in world space
      for (let i = 0; i < 4; i++) {
        const x = pos[i * 3], y = pos[i * 3 + 1], z = pos[i * 3 + 2];
        let u, v;
        switch (ndir) {
          case 0: u = x; v = 16 - z; break;
          case 1: u = x; v = z; break;
          case 2: u = 16 - x; v = 16 - y; break;
          case 3: u = x; v = 16 - y; break;
          case 4: u = z; v = 16 - y; break;
          default: u = 16 - z; v = 16 - y; break;
        }
        uv[i * 2] = u; uv[i * 2 + 1] = v;
      }
    } else {
      for (let i = 0; i < 4; i++) {
        const j = (i + rot) % 4;
        uv[i * 2] = uvs[j !== 0 && j !== 1 ? 2 : 0];
        uv[i * 2 + 1] = uvs[j !== 0 && j !== 3 ? 3 : 1];
      }
    }
    // Map to atlas
    const du = (auv[2] - auv[0]) / 16, dv = (auv[3] - auv[1]) / 16;
    for (let i = 0; i < 4; i++) {
      uv[i * 2] = auv[0] + uv[i * 2] * du;
      uv[i * 2 + 1] = auv[1] + uv[i * 2 + 1] * dv;
    }
    for (let i = 0; i < 12; i++) pos[i] /= 16;
    return {
      pos, uv, dir: ndir, cull, tint: face.tintindex !== undefined ? face.tintindex : -1,
      shade: el.shade !== false, alpha: this.atlas.hasAlpha(tex), tex,
      // 26.3 ChunkSectionLayer: 0 solid, 1 cutout, 2 translucent (sprite contents).
      layer: this.atlas.layer ? this.atlas.layer(tex) : (this.atlas.hasAlpha(tex) ? 1 : 0),
    };
  }

  // Precompute variant property maps for subset matching
  _variants(file) {
    let idx = this.variantIndex.get(file);
    if (idx) return idx;
    const bs = this.blockstates[file];
    idx = [];
    if (bs && bs.variants) {
      for (const [key, val] of Object.entries(bs.variants)) {
        const props = {};
        // 26.3 uses partial variant keys (`""` for propless blocks): skip empties.
        if (key !== '' && key !== 'normal' && key !== 'all' && key !== 'inventory') {
          for (const kv of key.split(',')) {
            if (!kv || kv.indexOf('=') < 0) continue;
            const [k, v] = kv.split('=');
            props[k] = v;
          }
        }
        idx.push({ key, props, val });
      }
    }
    this.variantIndex.set(file, idx);
    return idx;
  }

  // Find the variant whose properties all match `props`
  findVariant(file, props, exactKey) {
    file = this.resolveFile(file);
    const idx = this._variants(file);
    if (!idx.length) return null;
    if (exactKey) {
      const e = idx.find((v) => v.key === exactKey);
      if (e) return e.val;
    }
    let best = null;
    let bestScore = -1;
    for (const v of idx) {
      let ok = true;
      let score = 0;
      for (const [k, val] of Object.entries(v.props)) {
        const p = props[k];
        if (p === undefined) continue;
        if (String(p) !== val) { ok = false; break; }
        score++;
      }
      if (ok && score > bestScore) { best = v.val; bestScore = score; }
    }
    return best || idx[0].val;
  }

  // Returns baked model for a blockstate (file, props); `rand` picks among weighted variants
  bakeVariant(file, props, exactKey, rand = 0) {
    const a = this.aliasState(file, props, exactKey);
    let v = this.findVariant(a.file, a.props, a.variant);
    if (!v) return null;
    if (Array.isArray(v)) {
      let total = 0;
      for (const e of v) total += e.weight || 1;
      let r = Math.abs(rand) % total;
      let pick = v[0];
      for (const e of v) { r -= e.weight || 1; if (r < 0) { pick = e; break; } }
      v = pick;
    }
    // 26.3 model refs are already qualified (`minecraft:block/stone`); pass
    // through — resolveModel() handles bare 1.8-style names via block/ fallback.
    return this.bakeModel(v.model, v.x || 0, v.y || 0, !!v.uvlock);
  }

  // File-only mapping (no props): exact 1.13 renames + regular patterns.
  resolveFile(file) {
    if (!file) return file;
    const ex = FILE_ALIAS[file];
    if (ex) return ex;
    // Chained (a name can hit several): silver_ wool is now light_gray_,
    // hardened clay is terracotta, double slabs merged into the slab.
    let f = file;
    if (f.startsWith('silver_')) f = 'light_gray_' + f.slice(7);
    if (f.endsWith('_stained_hardened_clay')) f = f.slice(0, -22) + '_terracotta';
    if (f.endsWith('_double_slab')) f = f.slice(0, -12) + '_slab';
    if (f === 'unpowered_repeater' || f === 'powered_repeater') f = 'repeater';
    if (f === 'unpowered_comparator' || f === 'powered_comparator') f = 'comparator';
    return f;
  }

  // Full state mapping: file + prop fixups for 1.8-vs-26.3 schema differences.
  aliasState(file, props = {}, variant) {
    const orig = file;
    let f = this.resolveFile(file);
    let p = props;
    const v = null; // 1.8 exact keys ('all'/'normal') don't exist in 26.3: always best-match
    const set = (k, val) => { if (p[k] === undefined) { if (p === props) p = { ...props }; p[k] = val; } };
    if (f.endsWith('_slab')) {
      if (p.half !== undefined && p.type === undefined) set('type', p.half);
      else if (f !== orig && p.type === undefined) set('type', 'double');
    }
    if (f === 'furnace') set('lit', orig === 'lit_furnace');
    if (f === 'redstone_ore') set('lit', orig === 'lit_redstone_ore');
    if (f === 'redstone_lamp') set('lit', orig === 'lit_redstone_lamp');
    if (f === 'daylight_detector') set('inverted', orig === 'daylight_detector_inverted');
    if (f === 'repeater' || f === 'comparator') set('powered', orig.startsWith('powered_'));
    if (f === 'redstone_torch') {
      set('lit', orig !== 'unlit_redstone_torch');
      if (p.facing !== undefined && p.facing !== 'up') f = 'redstone_wall_torch';
    }
    if (orig === 'torch' && p.facing !== undefined && p.facing !== 'up') f = 'wall_torch';
    if (f === 'anvil' && p.damage !== undefined) f = ['anvil', 'chipped_anvil', 'damaged_anvil'][Math.min(2, p.damage | 0)];
    return { file: f, props: p, variant: v };
  }

  // Multipart `when` matcher (26.3 blockstates): implicit AND, OR/AND groups,
  // `a|b` alternation. Boolean true also matches connected-states (low/tall/
  // side/up); 'true'/'false' match 1/0 too (1.8 props are numbers/bools).
  matchWhen(when, props) {
    if (!when) return true;
    if (Array.isArray(when)) return when.every((c) => this.matchWhen(c, props));
    if (when.OR) return when.OR.some((c) => this.matchWhen(c, props));
    if (when.AND) return when.AND.every((c) => this.matchWhen(c, props));
    return Object.entries(when).every(([k, v]) => {
      const ps = String(props[k]);
      return String(v).split('|').some((alt) => alt === ps ||
        (ps === 'true' && (alt === 'low' || alt === 'tall' || alt === 'side' || alt === 'up')) ||
        (alt === 'true' && ps === '1') || (alt === 'false' && ps === '0'));
    });
  }

  _multipartParts(bs, props, rand = 0) {
    const out = [];
    for (const part of bs.multipart) {
      if (!this.matchWhen(part.when, props)) continue;
      let app = part.apply;
      if (Array.isArray(app)) {
        let total = 0;
        for (const e of app) total += e.weight || 1;
        let r = Math.abs(rand) % total;
        app = app[0];
        for (const e of part.apply) { r -= e.weight || 1; if (r < 0) { app = e; break; } }
      }
      out.push({ model: app.model, x: app.x || 0, y: app.y || 0, uvlock: !!app.uvlock });
    }
    return out;
  }

  // Fallback for the degenerate wall state up=false with all four sides none.
  // The real 26.3 wall blockstate has no matching part for it (the post is
  // gated on up=true, like world/blockstates263.js), so use the same
  // blockstate's own real post part (<wall>_wall_post).
  _wallPostFallbackParts(bs, props, rand = 0) {
    if (!props) return [];
    const isFalse = (v) => v === false || v === 0 || v === 'false' || v === '0';
    const isNone = (v) => v === undefined || v === null || isFalse(v) || v === 'none';
    if (!isFalse(props.up)) return [];
    if (!['north', 'east', 'south', 'west'].every((k) => isNone(props[k]))) return [];
    const parts = this._multipartParts(bs, { ...props, up: 'true' }, rand);
    return parts.length && parts.every((p) => /(^|\/)[a-z0-9_]+_wall_post$/.test(String(p.model).replace(/^minecraft:/, ''))) ? parts : [];
  }

  // All multipart parts matching props, in file order (vanilla applies every match).
  bakeMultipart(file, props, rand = 0) {
    const bs = this.blockstates[this.resolveFile(file)];
    if (!bs || !bs.multipart) return null;
    const out = this._multipartParts(bs, props, rand);
    if (out.length) return out;
    return this._wallPostFallbackParts(bs, props, rand);
  }

  // Multipart parts merged into one pseudo baked model (mesher culls per-face as usual).
  bakeMultipartMerged(file, props, rand = 0) {
    const parts = this.bakeMultipart(file, props, rand);
    if (!parts || !parts.length) return null;
    const quads = [];
    let ao = true, particle = null;
    for (const pt of parts) {
      const b = this.bakeModel(pt.model, pt.x, pt.y, pt.uvlock);
      if (!b) continue;
      for (const q of b.quads) quads.push(q);
      ao = ao && b.ao;
      if (!particle && b.particle) particle = b.particle;
    }
    if (!quads.length) return null;
    return { quads, ao, bounds: null, particle, multipart: true };
  }
}

function applyElementRotation(pos, r) {
  const o = r.origin || [8, 8, 8];
  const a = (r.angle || 0) * Math.PI / 180;
  const c = Math.cos(a), s = Math.sin(a);
  let scale = [1, 1, 1];
  if (r.rescale) {
    const k = Math.abs(r.angle) === 22.5 ? 1 / Math.cos(Math.PI / 8) - 1 : 1 / Math.cos(Math.PI / 4) - 1;
    scale = r.axis === 'x' ? [1, 1 + k, 1 + k] : r.axis === 'y' ? [1 + k, 1, 1 + k] : [1 + k, 1 + k, 1];
  }
  for (let i = 0; i < 4; i++) {
    let x = pos[i * 3] - o[0], y = pos[i * 3 + 1] - o[1], z = pos[i * 3 + 2] - o[2];
    let nx = x, ny = y, nz = z;
    if (r.axis === 'x') { ny = y * c - z * s; nz = y * s + z * c; }
    else if (r.axis === 'y') { nx = x * c + z * s; nz = -x * s + z * c; }
    else { nx = x * c - y * s; ny = x * s + y * c; }
    pos[i * 3] = nx * scale[0] + o[0];
    pos[i * 3 + 1] = ny * scale[1] + o[1];
    pos[i * 3 + 2] = nz * scale[2] + o[2];
  }
}

// Vanilla ModelRotation: rotate by -x around X, then by -y around Y (degrees, multiples of 90)
function rotateVertex(pos, i, rx, ry) {
  let x = pos[i] - 8, y = pos[i + 1] - 8, z = pos[i + 2] - 8;
  if (rx) {
    const a = -rx * Math.PI / 180;
    const c = Math.round(Math.cos(a)), s = Math.round(Math.sin(a));
    const ny = y * c - z * s, nz = y * s + z * c;
    y = ny; z = nz;
  }
  if (ry) {
    const a = -ry * Math.PI / 180;
    const c = Math.round(Math.cos(a)), s = Math.round(Math.sin(a));
    const nx = x * c + z * s, nz = -x * s + z * c;
    x = nx; z = nz;
  }
  pos[i] = x + 8; pos[i + 1] = y + 8; pos[i + 2] = z + 8;
}

function rotateDir(dir, rx, ry) {
  const v = [DIR_VEC[dir][0] * 8 + 8, DIR_VEC[dir][1] * 8 + 8, DIR_VEC[dir][2] * 8 + 8];
  rotateVertex(v, 0, rx, ry);
  const x = Math.round(v[0] - 8), y = Math.round(v[1] - 8), z = Math.round(v[2] - 8);
  for (let d = 0; d < 6; d++) {
    const dv = DIR_VEC[d];
    if (dv[0] * 8 === x && dv[1] * 8 === y && dv[2] * 8 === z) return d;
  }
  return dir;
}

function rotateBox(from, to, rx, ry) {
  const a = [from[0], from[1], from[2]], b = [to[0], to[1], to[2]];
  if (rx || ry) { rotateVertex(a, 0, rx, ry); rotateVertex(b, 0, rx, ry); }
  return [
    Math.min(a[0], b[0]) / 16, Math.min(a[1], b[1]) / 16, Math.min(a[2], b[2]) / 16,
    Math.max(a[0], b[0]) / 16, Math.max(a[1], b[1]) / 16, Math.max(a[2], b[2]) / 16,
  ];
}

export { FACE_INDEX, DIR_VEC };
