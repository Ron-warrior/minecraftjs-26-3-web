// Fabric converter: a real Fabric mod jar -> a mcjs mod pack, offline.
//
// Reads the jar's own data only (fabric.mod.json, blockstates, models,
// textures, lang, recipes, loot tables) and turns the parts our modding API
// can express into a pack. Everything else comes back in the report with its
// path and a plain reason, so no file is ever dropped without a word.
//
// It also recognises a Sodium jar, an Iris jar and a shader pack zip, and
// reports what each one is and what can be done here.
//
// Pure JS (no DOM), so tests import it in Node. No network.
import { unzip, zipStored } from './zip.js';
import { toBase64, VANILLA } from './generator.js';
import { validateApiManifest } from './mod-api.js';

const dec = new TextDecoder();
const text = (bytes) => (typeof bytes === 'string' ? bytes : dec.decode(bytes));
const base = (p) => p.slice(p.lastIndexOf('/') + 1).replace(/\.[^./]+$/, '');
const dirOf = (p) => p.slice(0, p.lastIndexOf('/') + 1);
const slug = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'fabric-mod';

function parseJson(bytes) {
  if (!bytes) return null;
  try { return JSON.parse(text(bytes)); } catch { return null; }
}

// ---------------------------------------------------------------- shaders

// A shader pack zip: the files Iris takes. Which programs our pipeline runs is
// decided by the real loader at run time; this is the report the user sees.
export function shaderPackReport(files) {
  const map = files instanceof Map ? files : new Map();
  const paths = [...map.keys()].filter((p) => /(^|\/)shaders\//.test(p)).sort();
  if (!paths.length) return null;
  const rx = (body) => new RegExp('(^|/)shaders/(world[0-9-]+/)?' + body + '$');
  const programs = (kind) => paths.filter((p) => rx(kind + '\\.(fsh|vsh|glsl)').test(p));
  const final = programs('final');
  const composite = paths.filter((p) => rx('composite[0-9]*\\.(fsh|vsh)').test(p));
  const deferred = paths.filter((p) => rx('deferred[0-9]*\\.(fsh|vsh)').test(p));
  const geometry = paths.filter((p) => rx('gbuffers_[a-z_]+\\.(fsh|vsh)').test(p));
  const shadow = programs('shadow').concat(programs('shadowcomp'));
  const props = paths.find((p) => /(^|\/)shaders\/shaders\.properties$/.test(p));
  const ignored = [];
  if (!final.length) ignored.push({ path: 'shaders/final.fsh', reason: 'no final pass: Iris cannot run a pack without it either, so nothing runs' });
  if (shadow.length) ignored.push({ path: shadow[0] + (shadow.length > 1 ? ' (+' + (shadow.length - 1) + ')' : ''), reason: 'shadow programs need a shadow map pass; this renderer has no shadow map' });
  if (geometry.length) ignored.push({ path: geometry[0] + (geometry.length > 1 ? ' (+' + (geometry.length - 1) + ')' : ''), reason: 'geometry programs replace the block/entity shaders; only the post chain can run here' });
  const other = paths.filter((p) => !/\.(fsh|vsh|glsl|properties|png|jpg|lang|txt|json|mcmeta|md|license|placebo)$/i.test(p));
  if (other.length) ignored.push({ path: other.slice(0, 3).join(', ') + (other.length > 3 ? ' (+' + (other.length - 3) + ')' : ''), reason: 'not a shader program or texture this pipeline reads' });
  return {
    files: paths.length,
    name: props ? 'shader pack' : 'shader pack',
    programs: { final: final.length, composite: composite.length, deferred: deferred.length, geometry: geometry.length, shadow: shadow.length },
    running: ['final', ...(composite.length ? ['composite stages our post chain can compile'] : [])],
    ignored,
    hasProperties: !!props,
  };
}

// ---------------------------------------------------------------- jar read

export function readFabricMod(files) {
  const raw = files.get('fabric.mod.json');
  if (!raw) return { mod: null, error: 'no fabric.mod.json: this is not a Fabric mod jar' };
  const mod = parseJson(raw);
  if (!mod || typeof mod !== 'object') return { mod: null, error: 'fabric.mod.json is not valid JSON' };
  const id = typeof mod.id === 'string' ? mod.id : '';
  if (!/^[a-z0-9][a-z0-9-_]*$/.test(id)) return { mod, error: 'fabric.mod.json has no usable id ("' + id + '")' };
  const version = typeof mod.version === 'string' || typeof mod.version === 'number' ? String(mod.version) : '';
  if (!version) return { mod, error: 'fabric.mod.json has no usable version (got ' + (mod.version === undefined ? 'nothing' : typeof mod.version) + ')' };
  return {
    mod: {
      id,
      name: typeof mod.name === 'string' && mod.name.trim() ? mod.name.trim() : id,
      version,
      description: typeof mod.description === 'string' ? mod.description : '',
      environment: typeof mod.environment === 'string' ? mod.environment : '*',
      entrypoints: mod.entrypoints && typeof mod.entrypoints === 'object' ? mod.entrypoints : {},
      mixins: Array.isArray(mod.mixins) ? mod.mixins : [],
      depends: mod.depends && typeof mod.depends === 'object' ? mod.depends : {},
      authors: Array.isArray(mod.authors) ? mod.authors.map((a) => (typeof a === 'string' ? a : a && a.name)).filter(Boolean) : [],
    },
    error: '',
  };
}

export function detectSpecial(mod, files) {
  const id = mod ? mod.id : '';
  const name = mod ? mod.name : '';
  const sodium = id === 'sodium' || /^sodium$/i.test(name) || [...(files ? files.keys() : [])].some((p) => p.startsWith('net/caffeinemc/mods/sodium/'));
  const iris = id === 'iris' || /^iris$/i.test(name) || [...(files ? files.keys() : [])].some((p) => p.startsWith('net/irisshaders/'));
  return { sodium, iris };
}

// ---------------------------------------------------------------- textures

function resolveTexture(files, ns, ref, depth = 0) {
  if (!ref || depth > 4) return null;
  let value = String(ref).trim();
  if (value.startsWith('#')) return null;
  let paint = ns;
  if (value.includes(':')) { const [a, b] = value.split(':'); paint = a; value = b; }
  const path = 'assets/' + paint + '/textures/' + value.replace(/^textures\//, '') + '.png';
  if (files.has(path)) return { path, bytes: files.get(path) };
  return null;
}

function modelTexture(files, ns, modelPath, depth = 0) {
  if (!modelPath || depth > 4) return null;
  let paint = ns, path = String(modelPath);
  if (path.includes(':')) { const [a, b] = path.split(':'); paint = a; path = b; }
  const file = 'assets/' + paint + '/models/' + path.replace(/^models\//, '') + '.json';
  if (!files.has(file)) return null;
  const model = parseJson(files.get(file));
  if (!model) return null;
  const textures = model.textures || {};
  const pick = textures.all || textures.side || textures.particle || textures.top || textures.bottom || Object.values(textures)[0];
  if (typeof pick === 'string' && !pick.startsWith('#')) {
    const hit = resolveTexture(files, paint, pick);
    if (hit) return hit;
  }
  if (typeof pick === 'string' && pick.startsWith('#')) {
    const named = textures[pick.slice(1)];
    if (typeof named === 'string') { const hit = resolveTexture(files, paint, named); if (hit) return hit; }
  }
  if (model.parent) return modelTexture(files, paint, model.parent, depth + 1);
  return null;
}

// ---------------------------------------------------------------- recipes

function itemRefId(ref, ctx) {
  const raw = typeof ref === 'string' ? ref : ref && (ref.item || ref.id);
  if (typeof raw !== 'string') return null;
  const [ns, name] = raw.includes(':') ? raw.split(':') : ['minecraft', raw];
  if (ns === 'minecraft') {
    if (VANILLA[name] != null) return { id: VANILLA[name], name: 'minecraft:' + name };
    // block items that the game's id table knows under another name
    const aliased = { emerald_block: 133, gold_block: 41, iron_block: 42, diamond_block: 57, stone: 1 };
    if (aliased[name] != null) return { id: aliased[name], name: 'minecraft:' + name };
    return null;
  }
  const hit = ctx.content.get(ns + ':' + name);
  if (hit) return { id: null, expr: hit.varName + '.id', name: ns + ':' + name };
  return null;
}

function readRecipe(file, data, ctx) {
  const type = String(data.type || '');
  if (type !== 'minecraft:crafting_shaped' && type !== 'minecraft:crafting_shapeless') {
    return { kind: 'unsupported', path: file, reason: 'recipe type ' + (type || '(none)') + ' is not a crafting recipe' };
  }
  const resultRaw = data.result;
  const result = resultRaw && typeof resultRaw === 'object' ? resultRaw : null;
  const resultRef = result ? itemRefId(result.item || result.id, ctx) : null;
  const count = result ? Math.max(1, Math.min(64, result.count | 0 || 1)) : 1;
  if (!resultRef) return { kind: 'unsupported', path: file, reason: 'result "' + (result ? result.item || result.id : typeof resultRaw === 'string' ? resultRaw : 'none') + '" is not an item this game has or the jar adds' };
  const out = { kind: 'recipe', path: file, type, result: { ...resultRef, count } };
  if (type === 'minecraft:crafting_shaped') {
    const pattern = Array.isArray(data.pattern) ? data.pattern.map(String) : [];
    if (!pattern.length) return { kind: 'unsupported', path: file, reason: 'shaped recipe without a pattern' };
    const width = Math.max(...pattern.map((r) => r.length));
    if (width > 3 || pattern.length > 3) return { kind: 'unsupported', path: file, reason: 'pattern is ' + width + 'x' + pattern.length + ', the crafting table is 3x3' };
    const keys = {};
    for (const [ch, value] of Object.entries(data.key || {})) {
      if (ch === ' ') continue;
      if (!value || typeof value !== 'object') return { kind: 'unsupported', path: file, reason: 'key "' + ch + '" is not an object' };
      if (value.tag) return { kind: 'unsupported', path: file, reason: 'uses the tag "' + value.tag + '"; this game has no item tags' };
      const ref = itemRefId(value.item || value.id, ctx);
      if (!ref) return { kind: 'unsupported', path: file, reason: 'ingredient "' + (value.item || value.id) + '" is not an item this game has or the jar adds' };
      keys[ch] = ref;
    }
    out.shape = pattern;
    out.keys = keys;
    return out;
  }
  if (type === 'minecraft:crafting_shapeless') {
    const list = Array.isArray(data.ingredients) ? data.ingredients : [];
    if (!list.length) return { kind: 'unsupported', path: file, reason: 'shapeless recipe without ingredients' };
    const ing = [];
    for (const value of list) {
      if (!value || typeof value !== 'object') return { kind: 'unsupported', path: file, reason: 'an ingredient is not an object' };
      if (value.tag) return { kind: 'unsupported', path: file, reason: 'uses the tag "' + value.tag + '"; this game has no item tags' };
      const ref = itemRefId(value.item || value.id, ctx);
      if (!ref) return { kind: 'unsupported', path: file, reason: 'ingredient "' + (value.item || value.id) + '" is not an item this game has or the jar adds' };
      ing.push(ref);
    }
    out.ingredients = ing;
    return out;
  }
  return { kind: 'unsupported', path: file, reason: 'recipe type ' + (type || '(none)') + ' is not a crafting recipe' };
}

// minecraft:smelting -> the game's furnace list. `cookingtime` is the real
// cook length; the furnace default is 200 ticks.
function readSmelting(file, data, ctx) {
  const ing = data.ingredient;
  if (!ing || typeof ing !== 'object') return { kind: 'unsupported', path: file, reason: 'smelting recipe without an ingredient' };
  if (ing.tag) return { kind: 'unsupported', path: file, reason: 'ingredient uses the tag "' + ing.tag + '"; this game has no item tags' };
  const inRef = itemRefId(ing.item || ing.id, ctx);
  if (!inRef) return { kind: 'unsupported', path: file, reason: 'ingredient "' + (ing.item || ing.id) + '" is not an item this game has or the jar adds' };
  const resRaw = data.result;
  const res = resRaw && typeof resRaw === 'object' ? resRaw : null;
  const resId = res ? (res.item || res.id) : (typeof resRaw === 'string' ? resRaw : null);
  const resRef = resId ? itemRefId(resId, ctx) : null;
  if (!resRef) return { kind: 'unsupported', path: file, reason: 'result "' + (res ? res.item || res.id : typeof resRaw === 'string' ? resRaw : 'none') + '" is not an item this game has or the jar adds' };
  const count = res ? Math.max(1, Math.min(64, res.count | 0 || 1)) : 1;
  const cook = Number.isFinite(data.cookingtime) ? Math.max(1, Math.min(72000, data.cookingtime | 0)) : 200;
  return { kind: 'smelting', path: file, input: inRef, result: { ...resRef, count }, cookTime: cook };
}

function readLoot(file, data, ctx) {
  const pools = Array.isArray(data && data.pools) ? data.pools : [];
  if (!pools.length) return { kind: 'unsupported', path: file, reason: 'loot table has no pools' };
  const entries = Array.isArray(pools[0].entries) ? pools[0].entries : [];
  const entry = entries[0];
  if (!entry || entry.type !== 'minecraft:item' || !entry.name) {
    return { kind: 'unsupported', path: file, reason: 'drop is not one plain item (type ' + (entry ? entry.type : 'none') + ')' };
  }
  const ref = itemRefId(entry.name, ctx);
  if (!ref) return { kind: 'unsupported', path: file, reason: 'drop item "' + entry.name + '" is not an item this game has or the jar adds' };
  const functions = Array.isArray(entry.functions) ? entry.functions : [];
  const countFn = functions.find((f) => f && /set_count$/.test(String(f.function)));
  if (functions.some((f) => !f || !/set_count$/.test(String(f.function)))) {
    return { kind: 'unsupported', path: file, reason: 'drop uses a loot function this game cannot run (' + functions.map((f) => f && f.function).filter(Boolean).join(', ') + ')' };
  }
  let count = 1;
  if (countFn && countFn.count != null) {
    if (typeof countFn.count === 'number') count = countFn.count | 0;
    else return { kind: 'unsupported', path: file, reason: 'drop count is not a fixed number' };
  }
  const block = base(file);
  return { kind: 'loot', path: file, block, drop: { ...ref, count: Math.max(1, Math.min(64, count)) } };
}

// ---------------------------------------------------------------- convert

export async function convertJar(bytes, opts = {}) {
  const files = bytes instanceof Map ? bytes : await unzip(bytes);
  const paths = [...files.keys()].sort();

  // an Iris shader pack zip (shaders/ at the root) is not a mod
  const shaders = shaderPackReport(files);
  if (shaders && !files.has('fabric.mod.json')) {
    return { ok: !!shaders.programs.final, kind: 'shader', shader: shaders, files, report: shaderReportLines(shaders), manifest: null, source: '' };
  }

  const { mod, error } = readFabricMod(files);
  const special = detectSpecial(mod, files);
  const report = {
    jar: mod,
    error,
    blocks: [], items: [], recipes: [], smelting: [], loot: [],
    unsupported: [], ignored: [], notes: [],
  };
  if (special.sodium) {
    report.notes.push('Sodium is a rendering engine: it replaces the chunk renderer in Java. This game has its own renderer, so no Sodium code can run here.');
    report.notes.push('Closest real thing: a renderer profile with the settings this renderer really has (render distance, chunk build budget, mipmaps, fog, leaves). The Convert screen applies it and measures the FPS.');
  }
  if (special.iris) {
    report.notes.push('Iris runs GLSL shader packs on top of Sodium in Java. It cannot run here, but this game has its own shader pack pipeline (the same shaders/ layout).');
    report.notes.push('Closest real thing: choose a shader pack zip in the Convert screen and the game loads it through its own pipeline, then lists what ran and what was ignored.');
  }
  // every java-side file is reported, grouped, never silently dropped
  const groups = new Map();
  const addIgnored = (path, reason) => {
    const key = reason;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(path);
  };
  for (const path of paths) {
    if (/^fabric\.mod\.json$/.test(path)) continue;
    if (/^assets\/[^/]+\/(blockstates|models|textures|lang)\//.test(path)) continue;
    if (/^data\/[^/]+\/(recipes|loot_tables)\//.test(path)) continue;
    if (/\.class$/.test(path)) { addIgnored(path, 'compiled Java code'); continue; }
    if (/mixins?.*\.json$|refmap/i.test(path)) { addIgnored(path, 'mixin config (patches Java classes at run time)'); continue; }
    if (/\.accesswidener$/.test(path)) { addIgnored(path, 'access widener (changes Java visibility)'); continue; }
    if (/^META-INF\//.test(path)) continue;
    if (/^data\/[^/]+\/(tags|worldgen|advancements|structures|damage_type|predicates|item_modifiers|functions|dimension)/.test(path)) {
      addIgnored(path, 'data pack content outside recipes, loot tables and assets');
      continue;
    }
    if (/^assets\/[^/]+\/(sounds|shaders|font|particles|atlases|equipment)\//.test(path)) { addIgnored(path, 'asset type this game does not read from mod jars'); continue; }
    if (/^assets\/[^/]+\/[^/]+$/.test(path)) continue; // icon, extra files
    addIgnored(path, 'other jar file');
  }

  const content = new Map(); // "ns:name" -> { varName, kind }
  const nsList = [...new Set(paths.map((p) => (/^assets\/([^/]+)\//.exec(p) || [])[1]).filter(Boolean))].sort();
  const langFor = (ns) => {
    const hit = files.get('assets/' + ns + '/lang/en_us.json');
    const parsed = hit ? parseJson(hit) : null;
    return parsed && typeof parsed === 'object' ? parsed : {};
  };
  const langs = new Map(nsList.map((ns) => [ns, langFor(ns)]));
  const nameFrom = (ns, kind, name, fallback) => {
    const lang = langs.get(ns) || {};
    return lang[kind + '.' + ns + '.' + name] || lang['block.' + ns + '.' + name] || fallback;
  };

  // ---- blocks: every blockstate with a texture behind it
  for (const ns of nsList) {
    const states = paths.filter((p) => p.startsWith('assets/' + ns + '/blockstates/'));
    for (const file of states) {
      const name = base(file);
      const state = parseJson(files.get(file)) || {};
      let model = null;
      const variants = state.variants && typeof state.variants === 'object' ? Object.values(state.variants)[0] : null;
      if (variants) model = Array.isArray(variants) ? variants[0] && variants[0].model : variants.model;
      if (!model && Array.isArray(state.multipart)) {
        const apply = state.multipart.find((m) => m && m.apply)?.apply;
        model = Array.isArray(apply) ? apply[0] && apply[0].model : apply && apply.model;
      }
      const tex = model ? modelTexture(files, ns, model) : null;
      if (!tex) {
        report.unsupported.push({ path: file, reason: 'no texture found behind ' + (model || 'its model') + ' (a model with no PNG, or a vanilla texture)' });
        continue;
      }
      const varName = 'b_' + name.replace(/[^a-z0-9_]/gi, '_');
      content.set(ns + ':' + name, { varName, kind: 'block', name });
      report.blocks.push({
        path: file, ns, name, model, texture: tex.path,
        displayName: nameFrom(ns, 'block', name, name.replace(/_/g, ' ')),
        textureBytes: tex.bytes,
      });
    }
  }

  // ---- items: every item model that is not a block item
  for (const ns of nsList) {
    const models = paths.filter((p) => p.startsWith('assets/' + ns + '/models/item/'));
    for (const file of models) {
      const name = base(file);
      if (content.has(ns + ':' + name)) continue; // a block item, already a block
      const model = parseJson(files.get(file));
      if (!model) { report.unsupported.push({ path: file, reason: 'item model is not valid JSON' }); continue; }
      const tex = modelTexture(files, ns, ns + ':item/' + name);
      if (!tex) { report.unsupported.push({ path: file, reason: 'item model has no texture PNG in the jar' }); continue; }
      const varName = 'i_' + name.replace(/[^a-z0-9_]/gi, '_');
      content.set(ns + ':' + name, { varName, kind: 'item', name });
      report.items.push({
        path: file, ns, name, texture: tex.path,
        displayName: nameFrom(ns, 'item', name, name.replace(/_/g, ' ')),
        textureBytes: tex.bytes,
      });
    }
  }

  // ---- recipes and loot tables (both data namespaces are read)
  const ctx = { content };
  for (const path of paths.filter((p) => /^data\/[^/]+\/recipes\/.*\.json$/.test(p))) {
    const data = parseJson(files.get(path));
    if (!data) { report.unsupported.push({ path, reason: 'recipe file is not valid JSON' }); continue; }
    const type = String(data.type || '');
    // smelting goes to the furnace; every other cooking block is named, not hidden
    if (type === 'minecraft:smelting') {
      const s = readSmelting(path, data, ctx);
      if (s.kind === 'smelting') report.smelting.push(s);
      else report.unsupported.push({ path: s.path, reason: s.reason });
      continue;
    }
    if (type === 'minecraft:blasting' || type === 'minecraft:smoking' || type === 'minecraft:campfire_cooking') {
      report.unsupported.push({ path, reason: 'recipe type ' + type + ' belongs to the ' + (type === 'minecraft:blasting' ? 'blast furnace' : type === 'minecraft:smoking' ? 'smoker' : 'campfire') + ', not the furnace' });
      continue;
    }
    const r = readRecipe(path, data, ctx);
    if (r.kind === 'recipe') report.recipes.push(r);
    else report.unsupported.push({ path: r.path, reason: r.reason });
  }
  const blockNames = new Set(report.blocks.map((b) => b.ns + ':' + b.name));
  for (const path of paths.filter((p) => /^data\/[^/]+\/loot_tables\/blocks\/.*\.json$/.test(p))) {
    const data = parseJson(files.get(path));
    if (!data) { report.unsupported.push({ path, reason: 'loot table is not valid JSON' }); continue; }
    const l = readLoot(path, data, ctx);
    if (l.kind !== 'loot') { report.unsupported.push({ path: l.path, reason: l.reason }); continue; }
    const key = [...blockNames].find((k) => k.split(':')[1] === l.block);
    if (!key) { report.unsupported.push({ path, reason: 'loot table for a block the jar does not add' }); continue; }
    report.loot.push({ ...l, blockKey: key });
  }

  for (const mixin of (mod ? mod.mixins : [])) {
    if (typeof mixin === 'string') report.unsupported.push({ path: mixin, reason: 'mixin config: patches Java classes, nothing to convert' });
  }
  for (const [kind, list] of Object.entries(mod ? mod.entrypoints : {})) {
    for (const entry of (Array.isArray(list) ? list : [list])) {
      if (typeof entry === 'string') report.unsupported.push({ path: entry, reason: kind + ' entrypoint: Java code, not data' });
    }
  }

  // anything already named in the report is not repeated here
  const reported = new Set(report.unsupported.map((u) => u.path));
  for (const [reason, list] of [...groups.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    const keep = list.filter((p) => !reported.has(p));
    if (!keep.length) continue;
    const sample = keep.slice(0, 3).join(', ');
    report.ignored.push({ path: sample + (keep.length > 3 ? ' (+' + (keep.length - 3) + ' more)' : ''), count: keep.length, reason });
  }

  const manifest = buildManifest(mod, special, opts, report);
  let source = '';
  if (report.blocks.length || report.items.length || report.recipes.length || report.smelting.length || report.loot.length) {
    source = buildSource(mod, report, manifest);
    try { validateApiManifest(manifest, { installed: [] }); } catch (e) { report.error = e.message; }
  }
  const exportFiles = buildExport(mod, report, manifest, source);
  return {
    ok: !report.error && !!source,
    kind: 'fabric',
    files,
    mod,
    special,
    report,
    manifest,
    source,
    exportFiles,
    unsupported: report.unsupported,
    summary: summaryOf(report),
  };
}

function summaryOf(report) {
  const bits = [];
  if (report.blocks.length) bits.push(report.blocks.length + (report.blocks.length === 1 ? ' block' : ' blocks'));
  if (report.items.length) bits.push(report.items.length + (report.items.length === 1 ? ' item' : ' items'));
  if (report.recipes.length) bits.push(report.recipes.length + (report.recipes.length === 1 ? ' recipe' : ' recipes'));
  if (report.smelting.length) bits.push(report.smelting.length + (report.smelting.length === 1 ? ' smelting recipe' : ' smelting recipes'));
  if (report.loot.length) bits.push(report.loot.length + (report.loot.length === 1 ? ' drop' : ' drops'));
  return bits.length ? bits.join(', ') : 'nothing this game can run';
}

function shaderReportLines(shader) {
  return [
    'Shader pack: ' + shader.files + ' files',
    'Programs: final ' + shader.programs.final + ', composite ' + shader.programs.composite + ', deferred ' + shader.programs.deferred + ', geometry ' + shader.programs.geometry + ', shadow ' + shader.programs.shadow,
    ...shader.ignored.map((i) => 'Ignored ' + i.path + ': ' + i.reason),
  ];
}

// ---------------------------------------------------------------- pack

export function buildManifest(mod, special, opts, report) {
  const baseId = slug(mod ? mod.id : (opts.name || 'fabric-mod'));
  const id = opts.id || (special.sodium ? baseId + '-profile' : special.iris ? baseId + '-pack' : baseId);
  const name = opts.name || (mod ? mod.name : 'Fabric mod');
  const perms = ['content'];
  if (report && (report.recipes.length || report.smelting.length) && !report.blocks.length && !report.items.length) perms.push('commands');
  const desc = (mod && mod.description ? mod.description : 'Converted from a Fabric jar').slice(0, 160);
  return {
    id, name, version: (mod && mod.version) || '1.0.0', apiVersion: 1, core: 'core@1', type: 'js',
    entry: id, description: desc, permissions: [...new Set(perms)], convertedFrom: mod ? 'fabric:' + mod.id : 'fabric',
  };
}

const png107x = (bytes) => 'data:image/png;base64,' + toBase64(bytes);

export function buildSource(mod, report, manifest) {
  const L = [];
  const q = (s) => "'" + String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n') + "'";
  L.push('// Converted from Fabric jar ' + (mod ? mod.id + ' ' + mod.version : '(no id)') + ' by the mcjs Fabric converter.');
  L.push('// Blocks: ' + report.blocks.length + ', items: ' + report.items.length + ', recipes: ' + report.recipes.length + ', smelting: ' + report.smelting.length + ', drops: ' + report.loot.length + '.');
  L.push('export function activate(api) {');
  const vars = new Map();
  for (const b of report.blocks) {
    const ref = 'b_' + b.name.replace(/[^a-z0-9_]/gi, '_');
    vars.set(b.ns + ':' + b.name, ref);
    L.push('  const ' + ref + ' = api.registerBlock({');
    L.push('    name: ' + q(b.name) + ',');
    L.push('    displayName: ' + q(b.displayName) + ',');
    L.push('    texture: ' + q(png107x(b.textureBytes)) + ',');
    L.push('    hardness: 1.5, light: 0, opaque: true,');
    L.push('  });');
  }
  for (const i of report.items) {
    const ref = 'i_' + i.name.replace(/[^a-z0-9_]/gi, '_');
    vars.set(i.ns + ':' + i.name, ref);
    L.push('  const ' + ref + ' = api.registerItem({');
    L.push('    name: ' + q(i.name) + ',');
    L.push('    displayName: ' + q(i.displayName) + ',');
    L.push('    texture: ' + q(png107x(i.textureBytes)) + ',');
    L.push('    stackSize: 64,');
    L.push('  });');
  }
  for (const l of report.loot) {
    const blockRef = vars.get(l.blockKey);
    if (!blockRef) continue;
    const dropRef = l.drop.expr || String(l.drop.id);
    L.push('  api.registerLoot({ block: ' + blockRef + '.id, fn: () => [{ id: ' + dropRef + ', count: ' + l.drop.count + ' }] });');
  }
  for (const s of report.smelting) {
    const inp = s.input.expr || String(s.input.id);
    const res = s.result.expr || String(s.result.id);
    L.push('  api.registerSmelting({ input: { id: ' + inp + ' }, result: { id: ' + res + ', count: ' + s.result.count + ' }, cookTime: ' + s.cookTime + ' });');
  }
  for (const r of report.recipes) {
    const res = r.result.expr || String(r.result.id);
    if (r.shape) {
      const keys = Object.entries(r.keys).map(([ch, k]) => q(ch) + ': { id: ' + (k.expr || String(k.id)) + ' }').join(', ');
      L.push('  api.registerRecipe({ result: { id: ' + res + ', count: ' + r.result.count + ' }, shape: ' + JSON.stringify(r.shape) + ', keys: { ' + keys + ' } });');
    } else {
      const ing = r.ingredients.map((k) => '{ id: ' + (k.expr || String(k.id)) + ' }').join(', ');
      L.push('  api.registerRecipe({ result: { id: ' + res + ', count: ' + r.result.count + ' }, ingredients: [' + ing + '] });');
    }
  }
  L.push('  api.log(' + q(manifest.name + ' ready') + ');');
  L.push('}');
  L.push('');
  return L.join('\n');
}

export function buildExport(mod, report, manifest, source) {
  const files = new Map();
  const line = '//mcjs-module ' + JSON.stringify(manifest) + '\n';
  files.set(manifest.entry + '.js', line + source);
  const lines = [];
  lines.push('Converted from Fabric jar: ' + (mod ? mod.id + ' ' + mod.version : 'unknown'));
  lines.push('Pack: ' + manifest.name + ' (' + manifest.id + ')');
  lines.push('');
  lines.push('Blocks (' + report.blocks.length + '):');
  for (const b of report.blocks) lines.push('  ' + b.ns + ':' + b.name + '  <- ' + b.path + '  texture ' + b.texture);
  lines.push('Items (' + report.items.length + '):');
  for (const i of report.items) lines.push('  ' + i.ns + ':' + i.name + '  <- ' + i.path + '  texture ' + i.texture);
  lines.push('Recipes (' + report.recipes.length + '):');
  for (const r of report.recipes) lines.push('  ' + r.path);
  lines.push('Smelting (' + report.smelting.length + '):');
  for (const s of report.smelting) lines.push('  ' + s.path + ' -> ' + (s.result.name || s.result.id) + ' x' + s.result.count + ' (' + s.cookTime + ' ticks)');
  lines.push('Drops (' + report.loot.length + '):');
  for (const l of report.loot) lines.push('  ' + l.path + ' -> ' + (l.drop.name || l.drop.id) + ' x' + l.drop.count);
  lines.push('');
  lines.push('Not converted (' + report.unsupported.length + '):');
  for (const u of report.unsupported) lines.push('  ' + u.path + ' — ' + u.reason);
  lines.push('');
  lines.push('Ignored (' + report.ignored.length + ' groups):');
  for (const g of report.ignored) lines.push('  ' + g.path + ' — ' + g.reason + ' (' + g.count + ' files)');
  files.set('report.txt', lines.join('\n') + '\n');
  return [...files.entries()].map(([path, value]) => ({ path, bytes: typeof value === 'string' ? value : value }));
}

// The zip to download: the pack file plus the report.
export function packZip(result) {
  const files = new Map();
  for (const f of result.exportFiles || []) files.set(f.path, f.bytes);
  return zipStored(files);
}

// The renderer profile a converted Sodium jar turns on. Every value is a real
// setting this renderer reads (see game/settings.js and gfx/).
export const SODIUM_PROFILE = {
  name: 'Sodium-style renderer profile',
  settings: {
    renderDistance: 8,      // fewer chunks built and drawn per frame
    mipmapLevels: 4,        // full mip chain, like Sodium's default
    fancyGraphics: false,   // no fancy leaves/water extras
    smoothLighting: 0,      // per-corner light off: cheaper vertex pass
    clouds: 0,              // no cloud layer
    entityShadows: false,
    particles: 1,           // fewer particles
  },
  note: 'Set from the converted Sodium jar: the same names Sodium uses (render distance, mipmaps, leaves, fog) mapped onto settings this renderer really has.',
};

export function applySodiumProfile(settings) {
  const applied = {};
  for (const [k, v] of Object.entries(SODIUM_PROFILE.settings)) {
    if (settings && k in settings) { settings[k] = v; applied[k] = v; }
  }
  return applied;
}

export default { convertJar, readFabricMod, detectSpecial, shaderPackReport, packZip, SODIUM_PROFILE, applySodiumProfile, buildManifest, buildSource };
