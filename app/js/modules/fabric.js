// Fabric converter: a real Fabric mod jar -> a mcjs mod pack, offline.
//
// Reads the jar's own data only (fabric.mod.json, blockstates, models,
// textures, lang, recipes, loot tables, item/block tags) and turns the parts
// our modding API can express into a pack. Everything else comes back in the
// report with its path and a plain reason, so no file is ever dropped without
// a word.
//
// Big jars: the reader lists the zip central directory and decompresses only
// the entries it needs, in chunks with progress, so a 140 MB mod never has to
// be inflated up front and the page never freezes.
//
// It also recognises a Sodium jar, an Iris jar and a shader pack zip, and
// reports what each one is and what can be done here.
//
// Pure JS (no DOM), so tests import it in Node. No network.
import { openZip, zipStored } from './zip.js';
import { toBase64, VANILLA } from './generator.js';
import { ITEM_TABLE } from './vanilla-items.js';
import { validateApiManifest } from './mod-api.js';
import { encodePng } from '../util/png.js';

const dec = new TextDecoder();
const text = (bytes) => (typeof bytes === 'string' ? bytes : dec.decode(bytes));
const base = (p) => p.slice(p.lastIndexOf('/') + 1).replace(/\.[^./]+$/, '');
const slug = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'fabric-mod';

function parseJson(bytes) {
  if (!bytes) return null;
  try { return JSON.parse(text(bytes)); } catch { return null; }
}

const namesOf = (files) => {
  if (!files) return [];
  if (Array.isArray(files)) return files;
  if (files instanceof Map) return [...files.keys()];
  if (Array.isArray(files.names)) return files.names;
  if (typeof files.keys === 'function') return [...files.keys()];
  return [];
};

const entryOf = async (source, path) => {
  if (!source) return null;
  if (source instanceof Map) {
    const v = source.get(path);
    return v === undefined ? null : v;
  }
  try { return await source.read(path); } catch (err) { throw err; }
};

// Read JSON entries lazily and keep the parsed value. Every path read is
// recorded so the report can name the entries that were not needed.
function makeJsonReader(source, used) {
  const cache = new Map();
  return async (path) => {
    if (used) used.add(path);
    if (cache.has(path)) return cache.get(path);
    const bytes = await entryOf(source, path);
    const parsed = bytes ? parseJson(bytes) : null;
    cache.set(path, parsed);
    return parsed;
  };
}

const yieldToUi = () => new Promise((r) => setTimeout(r, 0));

// Run fn over a list in chunks, yielding to the event loop between chunks so a
// big jar keeps the page responsive. progress(label, fraction).
async function inChunks(list, chunk, fn, progress, label, opts = {}) {
  const every = Math.max(50, opts.yieldEvery || 150);
  let done = 0;
  for (let i = 0; i < list.length; i += every) {
    const slice = list.slice(i, i + every);
    for (const item of slice) await fn(item);
    done += slice.length;
    if (progress) progress(label, list.length ? done / list.length : 1);
    await yieldToUi();
  }
  if (progress) progress(label, 1);
}

// ---------------------------------------------------------------- shaders

// A shader pack zip: the files Iris takes. Which programs our pipeline runs is
// decided by the real loader at run time; this is the report the user sees.
export function shaderPackReport(files) {
  const paths = namesOf(files).filter((p) => /(^|\/)shaders\//.test(p)).sort();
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
  const raw = files instanceof Map ? files.get('fabric.mod.json') : null;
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

// A jar made by Forge or NeoForge, not by Fabric. Name-only markers are
// enough for most jars; a jar that only has FML in its manifest is caught by
// forgeMarkOf with the manifest text.
const FORGE_LINE = 'This is a Forge jar, not a Fabric mod. Only its shaders were imported.';
const forgeMarkOf = (names, manifest = '') => {
  if (names.includes('META-INF/mods.toml') || names.includes('META-INF/neoforge.mods.toml')) return 'META-INF/mods.toml';
  if (names.includes('mcmod.info')) return 'mcmod.info';
  if (/\bFML\b|FMLModType|FMLAT|Forge Mod Loader/i.test(String(manifest || ''))) return 'META-INF/MANIFEST.MF';
  if (names.some((p) => /^META-INF\/.*\.(SF|RSA)$/i.test(p)) && names.some((p) => /\.class$/.test(p))) return 'signed Java jar';
  return '';
};

export function detectSpecial(mod, files) {
  const id = mod ? mod.id : '';
  const name = mod ? mod.name : '';
  const names = namesOf(files);
  const sodium = id === 'sodium' || /^sodium$/i.test(name) || names.some((p) => p.startsWith('net/caffeinemc/mods/sodium/'));
  const iris = id === 'iris' || /^iris$/i.test(name) || names.some((p) => p.startsWith('net/irisshaders/'));
  return { sodium, iris };
}

// ---------------------------------------------------------------- items

// Modern flat names that the game's 1.8-style item table spells differently.
const NAME_ALIASES = {
  oak_planks: 'planks', spruce_planks: 'planks', birch_planks: 'planks', jungle_planks: 'planks',
  acacia_planks: 'planks', dark_oak_planks: 'planks',
  oak_log: 'log', spruce_log: 'log', birch_log: 'log', jungle_log: 'log', acacia_log: 'log', dark_oak_log: 'log',
  oak_leaves: 'leaves', spruce_leaves: 'leaves', birch_leaves: 'leaves', jungle_leaves: 'leaves',
  acacia_leaves: 'leaves', dark_oak_leaves: 'leaves',
  oak_sapling: 'sapling', spruce_sapling: 'sapling', birch_sapling: 'sapling', jungle_sapling: 'sapling',
  acacia_sapling: 'sapling', dark_oak_sapling: 'sapling',
  oak_slab: 'wooden_slab', spruce_slab: 'wooden_slab', birch_slab: 'wooden_slab', jungle_slab: 'wooden_slab',
  acacia_slab: 'wooden_slab', dark_oak_slab: 'wooden_slab',
  stone_slab: 'stone_slab', cobblestone_slab: 'stone_slab',
  oak_fence: 'fence', spruce_fence: 'fence', birch_fence: 'fence', jungle_fence: 'fence',
  acacia_fence: 'fence', dark_oak_fence: 'fence',
  oak_fence_gate: 'fence_gate', spruce_fence_gate: 'fence_gate',
  oak_door: 'wooden_door', spruce_door: 'wooden_door',
  oak_trapdoor: 'trapdoor', spruce_trapdoor: 'trapdoor',
  oak_button: 'wooden_button', spruce_button: 'wooden_button',
  oak_pressure_plate: 'wooden_pressure_plate', spruce_pressure_plate: 'wooden_pressure_plate',
};
const ITEM_ID_BY_NAME = new Map(Object.entries(ITEM_TABLE));

function vanillaItemId(name) {
  if (VANILLA[name] != null) return VANILLA[name];
  const alias = NAME_ALIASES[name];
  if (alias && VANILLA[alias] != null) return VANILLA[alias];
  if (alias && ITEM_ID_BY_NAME.has(alias)) return ITEM_ID_BY_NAME.get(alias);
  if (ITEM_ID_BY_NAME.has(name)) return ITEM_ID_BY_NAME.get(name);
  return null;
}

function itemRefId(ref, ctx) {
  const raw = typeof ref === 'string' ? ref : ref && (ref.item || ref.id);
  if (typeof raw !== 'string') return null;
  const [ns, name] = raw.includes(':') ? raw.split(':') : ['minecraft', raw];
  if (ns === 'minecraft') {
    const id = vanillaItemId(name);
    if (id != null) return { id, name: 'minecraft:' + name };
    // block items that the game's id table knows under another name
    const aliased = { emerald_block: 133, gold_block: 41, iron_block: 42, diamond_block: 57, stone: 1 };
    if (aliased[name] != null) return { id: aliased[name], name: 'minecraft:' + name };
    return null;
  }
  const hit = ctx.content.get(ns + ':' + name);
  if (hit) return { id: null, expr: hit.varName + '.id', name: ns + ':' + name };
  return null;
}

// ---------------------------------------------------------------- tags

// Vanilla item tags the game can build from its own item table. Names are the
// table's own names; a suffix rule is enough for the wood families.
const WOOD_TYPES = ['oak', 'spruce', 'birch', 'jungle', 'acacia', 'dark_oak'];
const VANILLA_TAG_NAMES = {
  'minecraft:planks': ['planks'],
  'minecraft:logs': ['log', 'log2'],
  'minecraft:leaves': ['leaves', 'leaves2'],
  'minecraft:saplings': ['sapling'],
  'minecraft:wooden_slabs': ['wooden_slab', 'oak_slab', 'spruce_slab', 'birch_slab', 'jungle_slab', 'acacia_slab', 'dark_oak_slab'],
  'minecraft:wooden_stairs': ['oak_stairs', 'spruce_stairs', 'birch_stairs', 'jungle_stairs', 'acacia_stairs', 'dark_oak_stairs'],
  'minecraft:wooden_buttons': ['wooden_button', ...WOOD_TYPES.map((w) => w + '_button')],
  'minecraft:wooden_pressure_plates': ['wooden_pressure_plate', ...WOOD_TYPES.map((w) => w + '_pressure_plate')],
  'minecraft:wooden_fences': ['fence', ...WOOD_TYPES.map((w) => w + '_fence')],
  'minecraft:wooden_fence_gates': ['fence_gate', ...WOOD_TYPES.map((w) => w + '_fence_gate')],
  'minecraft:wooden_doors': ['wooden_door', ...WOOD_TYPES.map((w) => w + '_door')],
  'minecraft:wooden_trapdoors': ['trapdoor', ...WOOD_TYPES.map((w) => w + '_trapdoor')],
  'minecraft:stone_crafting_materials': ['stone', 'cobblestone', 'granite', 'diorite', 'andesite', 'stonebrick'],
  'minecraft:stone_bricks': ['stonebrick', 'stone_bricks'],
  'minecraft:coals': ['coal', 'charcoal'],
  'minecraft:coal': ['coal'],
  'minecraft:wool': ['wool'],
  'minecraft:sand': ['sand'],
  'minecraft:dirt': ['dirt'],
  'minecraft:flowers': ['yellow_flower', 'red_flower'],
};

// The `c:` convention (Fabric common tags) names items that other mods would
// supply. Where the item is one this game really has, the tag is the same set
// of one item; where it is not (copper), the tag stays unresolved and the
// recipe is refused with a reason.
const COMMON_TAG_NAMES = {
  'c:wooden_rods': ['stick'],
  'c:iron_ingots': ['iron_ingot'],
  'c:gold_ingots': ['gold_ingot'],
  'c:iron_blocks': ['iron_block'],
  'c:iron_nuggets': [],
  'c:glass_blocks': ['glass', 'stained_glass'],
  'c:stone': ['stone'],
  'c:cobblestone': ['cobblestone'],
  'c:netherrack': ['netherrack'],
  'c:red_sand': ['sand'],
  'c:colorless_sand': ['sand'],
  'c:quartz': ['quartz'],
  'c:slimeballs': ['slime_ball'],
  'c:feathers': ['feather'],
  'c:eggs': ['egg'],
  'c:string': ['string'],
  'c:dusts/redstone': ['redstone'],
  'c:wooden_barrels': [],
  'minecraft:small_flowers': ['yellow_flower', 'red_flower'],
  'minecraft:buttons': ['wooden_button', 'stone_button'],
};
for (const c of ['white', 'orange', 'magenta', 'light_blue', 'yellow', 'lime', 'pink', 'gray', 'light_gray', 'cyan', 'purple', 'blue', 'brown', 'green', 'red', 'black']) {
  COMMON_TAG_NAMES['c:' + c + '_dyes'] = ['dye'];
}

function vanillaTagIds(tag) {
  const names = VANILLA_TAG_NAMES[tag] || COMMON_TAG_NAMES[tag];
  if (!names) return null;
  const ids = [];
  for (const n of names) {
    const id = vanillaItemId(n);
    if (id != null && !ids.includes(id)) ids.push(id);
  }
  return ids.length ? ids : null;
}

// Read data/<ns>/tags/{item(s),block(s)}/*.json into tagName -> raw values.
function readTagFiles(jsonRead, paths) {
  const files = paths.filter((p) => /^data\/[^/]+\/tags\/(items?|blocks?)\/.+\.json$/.test(p));
  return { files };
}

async function collectTags(jsonRead, files, progress) {
  const raw = new Map(); // 'ns:name' -> values[]  (both item and block tags)
  const kindOf = new Map(); // 'ns:name' -> 'item' | 'block'
  await inChunks(files, 150, async (path) => {
    const data = await jsonRead(path);
    if (!data) return;
    const m = /^data\/([^/]+)\/tags\/(items?|blocks?)\/(.+)\.json$/.exec(path);
    if (!m) return;
    const ns = m[1];
    const kind = m[2].startsWith('block') ? 'block' : 'item';
    const name = m[3];
    const key = ns + ':' + name;
    const values = Array.isArray(data.values) ? data.values : Array.isArray(data) ? data : null;
    if (!values) return;
    kindOf.set(key, kind);
    raw.set(key, values);
  }, progress, 'Reading tags…');
  return { raw, kindOf };
}

// Resolve a tag (recursively) to item ids / mod item expressions. Returns
// { tag, ids:[number|expr], unresolved } or null when the tag is unknown.
function makeTagResolver(tags, ctx) {
  const cache = new Map();
  const resolving = new Set();
  const resolve = (tag) => {
    if (cache.has(tag)) return cache.get(tag);
    if (resolving.has(tag)) return { tag, ids: [], unresolved: 0 };
    resolving.add(tag);
    const ids = [];
    const seen = new Set();
    let unresolved = 0;
    const addRef = (ref) => {
      const r = itemRefId(ref, ctx);
      if (!r) { unresolved++; return; }
      const key = r.expr || String(r.id);
      if (seen.has(key)) return;
      seen.add(key);
      ids.push(r.expr || r.id);
    };
    const values = tags.raw.get(tag);
    if (!values) {
      const vanilla = vanillaTagIds(tag);
      resolving.delete(tag);
      const out = vanilla ? { tag, ids: vanilla, unresolved: 0 } : null;
      cache.set(tag, out);
      return out;
    }
    const walk = (list, depth) => {
      if (depth > 8) return;
      for (const v of list) {
        if (typeof v === 'string') {
          if (v.startsWith('#')) {
            const inner = resolve(v.slice(1));
            if (inner) {
              for (const id of inner.ids) {
                const key = String(id);
                if (!seen.has(key)) { seen.add(key); ids.push(id); }
              }
              unresolved += inner.unresolved;
            } else unresolved++;
          } else addRef(v);
        } else if (v && typeof v === 'object') {
          const id = v.id || v.name;
          if (typeof id === 'string' && id.startsWith('#')) {
            const inner = resolve(id.slice(1));
            if (inner) {
              for (const x of inner.ids) {
                const key = String(x);
                if (!seen.has(key)) { seen.add(key); ids.push(x); }
              }
            } else if (v.required !== false) unresolved++;
          } else if (typeof id === 'string') {
            addRef(id);
          }
        }
      }
    };
    walk(values, 0);
    resolving.delete(tag);
    const out = ids.length ? { tag, ids, unresolved } : { tag, ids: [], unresolved: unresolved || 1 };
    cache.set(tag, out);
    return out;
  };
  return resolve;
}

// ---------------------------------------------------------------- textures

function resolveTextureNames(names, ns, ref) {
  if (!ref || typeof ref !== 'string') return null;
  let value = ref.trim();
  if (value.startsWith('#')) return null;
  let paint = ns;
  if (value.includes(':')) { const [a, b] = value.split(':'); paint = a; value = b; }
  return 'assets/' + paint + '/textures/' + value.replace(/^textures\//, '') + '.png';
}

async function readPng(source, path, used) {
  try {
    const bytes = await entryOf(source, path);
    if (bytes && used) used.add(path);
    return bytes || null;
  } catch { return null; }
}

// ---------------------------------------------------------------- models
//
// A jar's blockstate points at a model; the model may point at a parent and
// name its textures with "#keys". To draw a real block we need the whole
// chain: the elements (the boxes) and the sprite behind every face. The
// functions here resolve that graph, so a slab is a slab and a cogwheel is a
// cogwheel instead of a cube.

function splitRef(ref, defaultNs) {
  const raw = String(ref == null ? '' : ref).trim();
  if (!raw) return null;
  if (raw.includes(':')) {
    const [ns, path] = raw.split(':');
    return { ns: ns || defaultNs, path };
  }
  return { ns: defaultNs, path: raw };
}

async function modelGraph(jsonRead, ns, modelRef, depth = 0, seen = null) {
  if (!modelRef || depth > 8) return null;
  const ref = splitRef(modelRef, ns);
  if (!ref) return null;
  const file = 'assets/' + ref.ns + '/models/' + ref.path + '.json';
  const guard = seen || new Set();
  if (guard.has(file)) return null;
  guard.add(file);
  const model = await jsonRead(file);
  if (!model) return null;
  const parent = model.parent ? await modelGraph(jsonRead, ref.ns, model.parent, depth + 1, guard) : null;
  return {
    file,
    textures: { ...(parent ? parent.textures : {}), ...(model.textures || {}) },
    elements: Array.isArray(model.elements) ? model.elements : (parent && parent.elements) || null,
    ns: ref.ns,
  };
}

// "#side" -> "create:block/copper_side" -> assets/create/textures/block/copper_side.png
function texturePathOf(graph, ref, depth = 0) {
  if (!graph || typeof ref !== 'string' || depth > 8) return null;
  let value = ref.trim();
  if (!value) return null;
  if (value.startsWith('#')) {
    const inner = graph.textures[value.slice(1)];
    return inner ? texturePathOf(graph, inner, depth + 1) : null;
  }
  const split = splitRef(value, graph.ns);
  if (!split) return null;
  return 'assets/' + split.ns + '/textures/' + split.path.replace(/^textures\//, '') + '.png';
}

// Rotate a model's boxes around the block's own Y axis (0/90/180/270).
const Y_FACE = { 0: null, 90: { north: 'east', east: 'south', south: 'west', west: 'north' }, 180: { north: 'south', south: 'north', east: 'west', west: 'east' }, 270: { north: 'west', west: 'south', south: 'east', east: 'north' } };
function rotateElements(elements, degrees) {
  const d = ((degrees % 360) + 360) % 360;
  if (!d || !Array.isArray(elements)) return elements || null;
  const rot = (p) => {
    const [x, y, z] = p;
    if (d === 90) return [16 - z, y, x];
    if (d === 180) return [16 - x, y, 16 - z];
    return [z, y, 16 - x];
  };
  const facesOf = (faces) => {
    if (!faces || typeof faces !== 'object') return faces;
    const map = Y_FACE[d] || {};
    const out = {};
    for (const [name, face] of Object.entries(faces)) out[map[name] || name] = face;
    return out;
  };
  return elements.map((el) => {
    if (!el || !Array.isArray(el.from) || !Array.isArray(el.to)) return el;
    const a = rot(el.from), b = rot(el.to);
    const from = [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.min(a[2], b[2])];
    const to = [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.max(a[2], b[2])];
    return { ...el, from, to, faces: facesOf(el.faces) };
  });
}

// The sprite list a model needs, keyed by the face keys its elements use.
async function spriteSet(source, graph, cache, used) {
  const wanted = new Set();
  const add = (ref) => { if (typeof ref === 'string') wanted.add(ref); };
  add(graph.textures.particle);
  for (const el of graph.elements || []) for (const face of Object.values(el.faces || {})) add(face && face.texture);
  const keys = Object.keys(graph.textures);
  const single = keys.find((k) => !['particle'].includes(k));
  if (!wanted.size && single) add('#' + single);
  const out = {};
  for (const ref of wanted) {
    if (ref.startsWith('#')) {
      const name = ref.slice(1);
      const path = texturePathOf(graph, ref);
      if (!path) continue;
      if (!cache.has(path)) cache.set(path, await readPng(source, path, used));
      const bytes = cache.get(path);
      if (bytes) out[name] = { key: name, path, bytes };
    }
  }
  return out;
}

// The model a block gets when it has no elements of its own: one full cube,
// textured per face from the model's own keys (top/bottom/side/all/particle).
function cubeFromTextures(graph) {
  const t = graph.textures || {};
  const pick = (keys) => { for (const k of keys) if (typeof t[k] === 'string' && !t[k].startsWith('#')) return '#' + k; return null; };
  const side = pick(['side', 'all', 'north', 'east', 'particle', 'top', 'bottom']) || '#side';
  const top = pick(['top', 'all', 'up', 'particle', 'side']) || side;
  const bottom = pick(['bottom', 'all', 'down', 'particle', 'side', 'top']) || side;
  return [{ from: [0, 0, 0], to: [16, 16, 16], faces: {
    down: { texture: bottom }, up: { texture: top },
    north: { texture: side }, south: { texture: side }, west: { texture: side }, east: { texture: side },
  } }];
}

// Which axes a blockstate turns around: 'facing' (4), 'axis' (3), 'both' or
// 'none'. Read from the state's own property names, which the jar ships.
function placementOf(stateKeys, props) {
  const keys = stateKeys.join(' ');
  if (/facing/.test(keys) && /north|south|east|west/.test(props)) return { kind: 'facing', variants: 4 };
  if (/facing/.test(keys) && /up|down/.test(props)) return { kind: 'both', variants: 6 };
  if (/axis/.test(keys)) return { kind: 'axis', variants: 3 };
  if (/(half|type)/.test(keys) && /top|bottom/.test(props)) return { kind: 'half', variants: 2 };
  return { kind: 'none', variants: 1 };
}

async function modelTexture(source, jsonRead, names, ns, modelPath, depth = 0, used = null) {
  if (!modelPath || depth > 4) return null;
  let paint = ns, path = String(modelPath);
  if (path.includes(':')) { const [a, b] = path.split(':'); paint = a; path = b; }
  const file = 'assets/' + paint + '/models/' + path.replace(/^models\//, '') + '.json';
  const model = await jsonRead(file);
  if (!model) return null;
  const textures = model.textures || {};
  const pick = textures.all || textures.side || textures.particle || textures.top || textures.bottom || Object.values(textures)[0];
  const tryRef = async (ref) => {
    if (typeof ref !== 'string') return null;
    let target = ref;
    if (target.startsWith('#')) {
      const named = textures[target.slice(1)];
      if (typeof named !== 'string') return null;
      target = named;
      if (target.startsWith('#')) return null;
    }
    const texPath = resolveTextureNames(names, paint, target);
    if (!texPath) return null;
    const bytes = await readPng(source, texPath, used);
    return bytes ? { path: texPath, bytes } : null;
  };
  const hit = await tryRef(pick);
  if (hit) return hit;
  if (model.parent) return modelTexture(source, jsonRead, names, paint, model.parent, depth + 1, used);
  return null;
}

// A block whose model only names vanilla textures has no PNG in the jar to
// draw. It still becomes a real block: a steady colour from its own name, so
// it can be placed and seen, and the report says why it is plain.
const placeholderCache = new Map();
export function placeholderPng(name) {
  if (placeholderCache.has(name)) return placeholderCache.get(name);
  let h = 0;
  for (const ch of String(name)) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const r = 70 + (h & 127), g = 70 + ((h >> 7) & 127), b = 70 + ((h >> 14) & 127);
  const rgba = new Uint8Array(16 * 16 * 4);
  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 16; x++) {
      const edge = x === 0 || y === 0 || x === 15 || y === 15;
      const i = (y * 16 + x) * 4;
      rgba[i] = edge ? Math.max(0, r - 40) : r;
      rgba[i + 1] = edge ? Math.max(0, g - 40) : g;
      rgba[i + 2] = edge ? Math.max(0, b - 40) : b;
      rgba[i + 3] = 255;
    }
  }
  const bytes = encodePng(16, 16, rgba);
  placeholderCache.set(name, bytes);
  return bytes;
}

// ---------------------------------------------------------------- behaviour

const CUBE_BOX = (el) => {
  const f = el.from, t = el.to;
  return f && t && f[0] <= 0 && f[1] <= 0 && f[2] <= 0 && t[0] >= 16 && t[1] >= 16 && t[2] >= 16;
};
export function shapeOfModel(elements) {
  if (!Array.isArray(elements) || !elements.length) return 'cube';
  if (elements.length === 1 && CUBE_BOX(elements[0])) return 'cube';
  return 'custom';
}

// What a block really does, read from the jar's own data: its blockstate
// property names (facing, axis, lit, age, waterlogged) and its name. Only
// rules this engine can really run are returned.
const LIGHT_NAMES = /lamp|lantern|glow|candle|torch|lava|light_?stone|shroomlight|lit_/;
const CONTAINER_NAMES = /chest|barrel|crate|bin|drawer|box|case|cupboard|shelf/;
const CROP_NAMES = /crop|wheat|carrot|potato|beetroot|sapling|flower|plant|bush|grass|vine|berry/;
const COOKING_NAMES = /furnace|kiln|oven|smoker|campfire|stove|forge|heater/;

export function classifyBlockBehaviour(name, entries, placement) {
  const keys = entries.map((e) => String(e.key)).join(' ');
  const out = { placement: placement.kind, light: 0, toggle: false, container: false, crop: false, cooking: false, note: '' };
  if (/lit|powered|active|powered=true/.test(keys)) out.toggle = true;
  if (LIGHT_NAMES.test(name)) out.light = 14;
  if (CONTAINER_NAMES.test(name)) out.container = true;
  if (CROP_NAMES.test(name)) out.crop = true;
  if (COOKING_NAMES.test(name)) out.cooking = true;
  return out;
}

// ---------------------------------------------------------------- recipes

const RECIPE_BLOCKS = {
  'minecraft:stonecutting': 'Stonecutter',
  'minecraft:smithing_transform': 'Smithing Table',
  'minecraft:smithing': 'Smithing Table',
  'minecraft:smelting': 'Furnace',
  'minecraft:blasting': 'Blast Furnace',
  'minecraft:smoking': 'Smoker',
  'minecraft:campfire_cooking': 'Campfire',
  'create:milling': 'Millstone',
  'create:crushing': 'Crushing Wheel',
  'create:mixing': 'Mechanical Mixer',
  'create:compacting': 'Mechanical Press',
  'create:pressing': 'Mechanical Press',
  'create:cutting': 'Mechanical Saw',
  'create:deploying': 'Deployer',
  'create:splashing': 'Encased Fan',
  'create:haunting': 'Encased Fan',
  'create:washing': 'Encased Fan',
  'create:filling': 'Spout',
  'create:emptying': 'Item Drain',
  'create:polishing': 'Sandpaper on a Mechanical Belt',
  'create:sequenced_assembly': 'Sequenced Assembly',
  'create:item_application': 'Deployer',
  'create:conversion': 'Encased Fan',
};

function recipeBlock(type) {
  if (RECIPE_BLOCKS[type]) return RECIPE_BLOCKS[type];
  const ns = String(type).split(':')[0];
  if (ns && ns !== 'minecraft') return 'the ' + ns + ' mod block for "' + type + '"';
  return 'the block for "' + (type || 'unknown recipe type') + '"';
}

function refusal(type, extra) {
  const block = recipeBlock(type);
  return 'needs the ' + block + ' block, which this game has no block for' + (extra ? ': ' + extra : '');
}

// A recipe ingredient: a plain item or a tag (which becomes a list of ids).
async function ingredientRef(value, ctx) {
  if (!value || typeof value !== 'object') return { error: 'ingredient is not an object' };
  if (value.tag) {
    const tag = String(value.tag);
    const hit = ctx.resolveTag(tag);
    if (!hit || !hit.ids.length) {
      return { error: 'uses the tag "' + tag + '"; no item in that tag exists in this game or in the jar' };
    }
    return { ref: { tag, ids: hit.ids }, unresolved: hit.unresolved };
  }
  const ref = itemRefId(value.item || value.id, ctx);
  if (!ref) return { error: 'ingredient "' + (value.item || value.id) + '" is not an item this game has or the jar adds' };
  return { ref };
}

async function readRecipe(file, data, ctx) {
  const type = String(data.type || '');
  const resultRaw = data.result;
  const result = resultRaw && typeof resultRaw === 'object' ? resultRaw : null;
  const resultRef = result ? itemRefId(result.item || result.id, ctx) : null;
  const count = result ? Math.max(1, Math.min(64, result.count | 0 || 1)) : 1;
  if (!resultRef) {
    return { kind: 'unsupported', path: file, type, reason: 'result "' + (result ? result.item || result.id : typeof resultRaw === 'string' ? resultRaw : 'none') + '" is not an item this game has or the jar adds' };
  }
  const out = { kind: 'recipe', path: file, type, result: { ...resultRef, count } };
  let unresolved = 0;
  if (type === 'minecraft:crafting_shaped') {
    const pattern = Array.isArray(data.pattern) ? data.pattern.map(String) : [];
    if (!pattern.length) return { kind: 'unsupported', path: file, type, reason: 'shaped recipe without a pattern' };
    const width = Math.max(...pattern.map((r) => r.length));
    if (width > 3 || pattern.length > 3) return { kind: 'unsupported', path: file, type, reason: 'pattern is ' + width + 'x' + pattern.length + ', the crafting table is 3x3' };
    const keys = {};
    for (const [ch, value] of Object.entries(data.key || {})) {
      if (ch === ' ') continue;
      const got = await ingredientRef(value, ctx);
      if (got.error) return { kind: 'unsupported', path: file, type, tag: value && value.tag, reason: 'key "' + ch + '": ' + got.error };
      unresolved += got.unresolved || 0;
      keys[ch] = got.ref;
    }
    out.shape = pattern;
    out.keys = keys;
  } else if (type === 'minecraft:crafting_shapeless') {
    const list = Array.isArray(data.ingredients) ? data.ingredients : [];
    if (!list.length) return { kind: 'unsupported', path: file, type, reason: 'shapeless recipe without ingredients' };
    const ing = [];
    for (const value of list) {
      const got = await ingredientRef(value, ctx);
      if (got.error) return { kind: 'unsupported', path: file, type, tag: value && value.tag, reason: got.error };
      unresolved += got.unresolved || 0;
      ing.push(got.ref);
    }
    out.ingredients = ing;
  } else {
    return { kind: 'unsupported', path: file, type, reason: refusal(type) };
  }
  if (unresolved) out.unresolved = unresolved;
  return out;
}

// minecraft:smelting -> the game's furnace list. `cookingtime` is the real
// cook length; the furnace default is 200 ticks.
async function readSmelting(file, data, ctx) {
  const ing = data.ingredient;
  if (!ing || typeof ing !== 'object') return { kind: 'unsupported', path: file, type: 'minecraft:smelting', reason: 'smelting recipe without an ingredient' };
  const got = await ingredientRef(ing, ctx);
  if (got.error) return { kind: 'unsupported', path: file, type: 'minecraft:smelting', tag: ing.tag, reason: got.error };
  const inRef = got.ref;
  const resRaw = data.result;
  const res = resRaw && typeof resRaw === 'object' ? resRaw : null;
  const resId = res ? (res.item || res.id) : (typeof resRaw === 'string' ? resRaw : null);
  const resRef = resId ? itemRefId(resId, ctx) : null;
  if (!resRef) return { kind: 'unsupported', path: file, type: 'minecraft:smelting', reason: 'result "' + (res ? res.item || res.id : typeof resRaw === 'string' ? resRaw : 'none') + '" is not an item this game has or the jar adds' };
  const count = res ? Math.max(1, Math.min(64, res.count | 0 || 1)) : 1;
  const cook = Number.isFinite(data.cookingtime) ? Math.max(1, Math.min(72000, data.cookingtime | 0)) : 200;
  return { kind: 'smelting', path: file, input: inRef, result: { ...resRef, count }, cookTime: cook, tag: !!inRef.ids };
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

// ---------------------------------------------------------------- ignored

// Bucket every entry that is not content. Returns {reason, group} or null for
// paths that are read as content. Every path lands in exactly one bucket.
function classifyIgnored(path) {
  if (/^fabric\.mod\.json$/.test(path)) return null;
  if (/^assets\/[^/]+\/(blockstates|models|textures|lang)\//.test(path)) return null;
  if (/^data\/[^/]+\/(recipes|loot_tables|tags)\//.test(path)) return null;
  if (/\.class$/.test(path)) return { reason: 'compiled Java code', group: 'java' };
  if (/mixins?.*\.json$|refmap/i.test(path)) return { reason: 'mixin config (patches Java classes at run time)', group: 'mixin' };
  if (/\.accesswidener$/.test(path)) return { reason: 'access widener (changes Java visibility)', group: 'access' };
  if (/^META-INF\//.test(path)) return { reason: 'jar metadata (signatures, manifests)', group: 'meta' };
  if (/^data\//.test(path)) return { reason: 'data pack content outside recipes, loot tables and tags', group: 'data' };
  if (/^assets\//.test(path)) return { reason: 'asset type this game does not read from mod jars', group: 'assets' };
  return { reason: 'other jar file', group: 'other' };
}

// ---------------------------------------------------------------- convert

export async function convertJar(bytes, opts = {}) {
  const progress = typeof opts.onProgress === 'function' ? opts.onProgress : null;
  const report = (label, pct) => { if (progress) { try { progress(label, pct); } catch { /* listener error */ } } };
  report('Opening the jar…', 0);

  const isMap = bytes instanceof Map;
  const source = isMap ? null : await openZip(bytes);
  const names = isMap ? [...bytes.keys()] : source.names.filter((n) => !n.endsWith('/'));
  const nameSet = new Set(names);
  const usedPaths = new Set(['fabric.mod.json']);
  const jsonRead = isMap ? makeJsonReader(bytes, usedPaths) : makeJsonReader(source, usedPaths);

  // an Iris shader pack zip (shaders/ at the root) is not a mod
  const shaders = shaderPackReport(isMap ? bytes : names);
  if (shaders && !nameSet.has('fabric.mod.json')) {
    // A Forge jar also carries shaders/ sometimes. Say what the jar is
    // instead of calling it a shader pack: only the shaders come across.
    let forge = forgeMarkOf(names);
    if (!forge) {
      const mf = isMap ? bytes.get('META-INF/MANIFEST.MF') : await source.read('META-INF/MANIFEST.MF').catch(() => null);
      forge = mf ? forgeMarkOf(names, text(mf)) : '';
    }
    const lines = shaderReportLines(shaders);
    if (forge) lines.unshift(FORGE_LINE);
    return {
      ok: !!shaders.programs.final, kind: 'shader', shader: shaders, forge: !!forge, forgeMark: forge || '',
      files: isMap ? bytes : null, report: lines, manifest: null, source: '',
    };
  }

  const modRaw = isMap ? bytes.get('fabric.mod.json') : await (async () => {
    const b = await source.read('fabric.mod.json').catch(() => null);
    return b;
  })();
  const { mod, error } = readFabricMod(modRaw ? new Map([['fabric.mod.json', modRaw]]) : new Map());
  const special = detectSpecial(mod, isMap ? bytes : names);

  const out = {
    jar: mod,
    error,
    blocks: [], items: [], recipes: [], smelting: [], loot: [],
    unsupported: [], ignored: [], notes: [],
    tags: { files: 0, item: 0, block: 0, resolvedIds: 0 },
    counts: { entries: names.length, java: 0, mixins: 0, data: 0, assets: 0, other: 0, classes: 0 },
    summarySections: [],
    cannot: [],
  };
  if (special.sodium) {
    out.notes.push('Sodium is a rendering engine: it replaces the chunk renderer in Java. This game has its own renderer, so no Sodium code can run here.');
    out.notes.push('Closest real thing: a renderer profile with the settings this renderer really has (render distance, chunk build budget, mipmaps, fog, leaves). The Convert screen applies it and measures the FPS.');
  }
  if (special.iris) {
    out.notes.push('Iris runs GLSL shader packs on top of Sodium in Java. It cannot run here, but this game has its own shader pack pipeline (the same shaders/ layout).');
    out.notes.push('Closest real thing: choose a shader pack zip in the Convert screen and the game loads it through its own pipeline, then lists what ran and what was ignored.');
  }

  // ---- classify everything that is not content (names only, no inflate)
  const groups = new Map();
  const addIgnored = (path, reason, group) => {
    if (!groups.has(reason)) groups.set(reason, { list: [], group });
    groups.get(reason).list.push(path);
  };
  for (const path of names) {
    const hit = classifyIgnored(path);
    if (!hit) continue;
    addIgnored(path, hit.reason, hit.group);
    if (hit.group === 'java') out.counts.java++, out.counts.classes++;
    else if (hit.group === 'mixin') out.counts.mixins++;
    else if (hit.group === 'data') out.counts.data++;
    else if (hit.group === 'assets') out.counts.assets++;
    else if (hit.group === 'other') out.counts.other++;
  }

  const content = new Map(); // "ns:name" -> { varName, kind }
  const nsList = [...new Set(names.map((p) => (/^assets\/([^/]+)\//.exec(p) || [])[1]).filter(Boolean))].sort();
  const langFor = async (ns) => {
    const parsed = await jsonRead('assets/' + ns + '/lang/en_us.json');
    return parsed && typeof parsed === 'object' ? parsed : {};
  };
  const langs = new Map();
  for (const ns of nsList) langs.set(ns, await langFor(ns));
  const nameFrom = (ns, kind, name, fallback) => {
    const lang = langs.get(ns) || {};
    return lang[kind + '.' + ns + '.' + name] || lang['block.' + ns + '.' + name] || fallback;
  };

  // ---- tags (item and block)
  const tagPaths = readTagFiles(jsonRead, names).files;
  out.tags.files = tagPaths.length;
  out.tags.block = tagPaths.filter((p) => /\/tags\/blocks?\//.test(p)).length;
  out.tags.item = out.tags.files - out.tags.block;
  const tagData = await collectTags(jsonRead, tagPaths, report);

  // ---- blocks: every blockstate, with its real model boxes and its sprites
  const spriteCache = new Map();
  const plainBlocks = new Set();
  const blockstatePaths = names.filter((p) => /^assets\/[^/]+\/blockstates\/.+\.json$/.test(p));
  await inChunks(blockstatePaths, 40, async (file) => {
    const m = /^assets\/([^/]+)\/blockstates\/(.+)\.json$/.exec(file);
    if (!m) return;
    const ns = m[1];
    const name = base(file);
    const state = await jsonRead(file) || {};
    const entries = []; // one per blockstate variant: { key, model, x, y }
    if (state.variants && typeof state.variants === 'object') {
      for (const [key, value] of Object.entries(state.variants)) {
        const v = Array.isArray(value) ? value[0] : value;
        if (v && typeof v.model === 'string') entries.push({ key, model: v.model, x: v.x | 0, y: v.y | 0 });
        if (entries.length >= 40) break;
      }
    } else if (Array.isArray(state.multipart)) {
      for (const part of state.multipart) {
        const apply = part && part.apply;
        const v = Array.isArray(apply) ? apply[0] : apply;
        if (v && typeof v.model === 'string') entries.push({ key: 'multipart', model: v.model, x: v.x | 0, y: v.y | 0 });
        if (entries.length >= 12) break;
      }
    }
    if (!entries.length) {
      out.unsupported.push({ path: file, type: 'model', reason: 'blockstate names no model' });
      return;
    }
    // One variant per distinct look, in a stable order: facing north/east/
    // south/west, then axis x/y/z, then the first state. Meta = index.
    const seenLook = new Set();
    const looks = [];
    const order = ['north', 'east', 'south', 'west', 'up', 'down', 'x', 'y', 'z'];
    const ranked = entries.slice().sort((a, b) => {
      const ia = order.findIndex((o) => a.key.split(',').some((p) => p.endsWith('=' + o)));
      const ib = order.findIndex((o) => b.key.split(',').some((p) => p.endsWith('=' + o)));
      return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
    });
    for (const e of ranked) {
      const sig = e.model + '|' + e.x + '|' + e.y;
      if (seenLook.has(sig)) continue;
      seenLook.add(sig);
      looks.push(e);
      if (looks.length >= 8) break;
    }
    const placement = placementOf(entries.map((e) => e.key), entries.map((e) => e.key).join(' '));
    const variants = [];
    let firstTexture = null;
    for (const look of looks) {
      const graph = await modelGraph(jsonRead, ns, look.model);
      if (!graph) { out.unsupported.push({ path: file, type: 'model', reason: 'model ' + look.model + ' is not in the jar' }); continue; }
      let elements = graph.elements ? rotateElements(graph.elements, look.y) : null;
      if (!elements) elements = cubeFromTextures(graph);
      const sprites = await spriteSet(source, graph, spriteCache, usedPaths);
      const textures = {};
      for (const [key, sprite] of Object.entries(sprites)) textures[key] = sprite.bytes;
      if (!Object.keys(textures).length) {
        // Only vanilla textures behind this model: keep the block, give it a
        // steady colour, and name it in the report.
        textures.all = placeholderPng(name);
        if (!firstTexture) firstTexture = 'placeholder:' + name;
        plainBlocks.add(ns + ':' + name);
      } else if (!firstTexture) {
        firstTexture = Object.values(sprites)[0].path;
      }
      variants.push({ textures, elements, model: look.model, y: look.y });
    }
    if (!variants.length) return;
    const varName = 'b_' + name.replace(/[^a-z0-9_]/gi, '_');
    content.set(ns + ':' + name, { varName, kind: 'block', name });
    const behaviour = classifyBlockBehaviour(name, entries, placement);
    out.blocks.push({
      path: file, ns, name, model: looks[0].model, texture: firstTexture,
      displayName: nameFrom(ns, 'block', name, name.replace(/_/g, ' ')),
      textureBytes: Object.values(variants[0].textures)[0],
      variants, placement: placement.kind, variantCount: variants.length,
      shape: shapeOfModel(variants[0].elements), behaviour, props: entries.map((e) => e.key).join(' | ').slice(0, 200),
    });
  }, (label, pct) => report('Reading blockstates… ' + Math.round(pct * 100) + '%', 0.1 + pct * 0.3), 'blockstates', opts);

  // ---- items: every item model that is not a block item
  const itemModelPaths = names.filter((p) => /^assets\/[^/]+\/models\/item\/.+\.json$/.test(p));
  await inChunks(itemModelPaths, 40, async (file) => {
    const m = /^assets\/([^/]+)\/models\/item\/(.+)\.json$/.exec(file);
    if (!m) return;
    const ns = m[1];
    const name = base(file);
    if (content.has(ns + ':' + name)) return; // a block item, already a block
    const graph = await modelGraph(jsonRead, ns, ns + ':item/' + name);
    if (!graph) { out.unsupported.push({ path: file, type: 'model', reason: 'item model is not in the jar' }); return; }
    // The sprite an item draws: layer0 first (the vanilla item layer), then
    // any other key the model names.
    const pick = ['layer0', 'layer1', 'texture', 'all', 'particle'].find((k) => graph.textures[k] != null)
      || Object.keys(graph.textures)[0];
    let path = pick ? texturePathOf(graph, graph.textures[pick]) : null;
    let bytes = path ? (spriteCache.has(path) ? spriteCache.get(path) : (spriteCache.set(path, await readPng(source, path, usedPaths)), spriteCache.get(path))) : null;
    if (!bytes) {
      // A tool or a 3D item names its sprite somewhere deeper: walk the model
      // once more the old way (any texture key, any depth) before giving up.
      const tex = await modelTexture(source, jsonRead, nameSet, ns, ns + ':item/' + name, 0, usedPaths);
      if (tex) { path = tex.path; bytes = tex.bytes; }
    }
    if (!bytes) { path = 'placeholder:' + name; bytes = placeholderPng('item-' + name); }
    const varName = 'i_' + name.replace(/[^a-z0-9_]/gi, '_');
    content.set(ns + ':' + name, { varName, kind: 'item', name });
    out.items.push({
      path: file, ns, name, texture: path,
      displayName: nameFrom(ns, 'item', name, name.replace(/_/g, ' ')),
      textureBytes: bytes,
    });
  }, (label, pct) => report('Reading item models… ' + Math.round(pct * 100) + '%', 0.4 + pct * 0.25), 'items', opts);

  out.stats = {
    blockModels: new Set(out.blocks.map((b) => b.ns + ':' + b.model)).size,
    blockElements: out.blocks.filter((b) => b.shape === 'custom').length,
    blockVariants: out.blocks.reduce((a, b) => a + (b.variantCount || 1), 0),
    placed: out.blocks.filter((b) => b.placement && b.placement !== 'none').length,
    plainTextured: plainBlocks.size,
    sprites: spriteCache.size,
    behaviours: out.blocks.filter((b) => b.behaviour && (b.behaviour.toggle || b.behaviour.light)).length,
  };
  if (plainBlocks.size) out.notes.push(plainBlocks.size + ' blocks use only vanilla textures; they keep a steady colour so they still place.');

  await yieldToUi();

  const ctx = { content, resolveTag: null };
  ctx.resolveTag = makeTagResolver(tagData, ctx);

  // ---- recipes and loot tables (both data namespaces are read)
  const recipePaths = names.filter((p) => /^data\/[^/]+\/recipes\/.*\.json$/.test(p));
  await inChunks(recipePaths, 150, async (path) => {
    const data = await jsonRead(path);
    if (!data) { out.unsupported.push({ path, type: 'recipe', reason: 'recipe file is not valid JSON' }); return; }
    const type = String(data.type || '');
    // Every cooking type becomes a furnace recipe: the furnace is the one
    // cooking block this game has, and the real cook time is kept (a blast
    // furnace and a smoker are twice as fast, a campfire three times slower).
    const cookKinds = {
      'minecraft:smelting': { scale: 1, block: 'Furnace' },
      'minecraft:blasting': { scale: 0.5, block: 'Blast Furnace' },
      'minecraft:smoking': { scale: 0.5, block: 'Smoker' },
      'minecraft:campfire_cooking': { scale: 3, block: 'Campfire' },
    };
    if (cookKinds[type]) {
      const kind = cookKinds[type];
      const s = await readSmelting(path, data, { ...ctx, type });
      if (s.kind === 'smelting') {
        s.cookTime = Math.max(20, Math.round(s.cookTime * kind.scale));
        s.via = kind.block;
        s.type = type;
        out.smelting.push(s);
      } else out.unsupported.push({ path: s.path, type: type, tag: s.tag, reason: s.reason });
      return;
    }
    if (type === 'minecraft:stonecutting') {
      const got = await ingredientRef(data.ingredient, ctx);
      // 1.20 writes the result of a stonecutting recipe as a plain item id.
      const raw = typeof data.result === 'string' ? { item: data.result, count: data.count } : data.result;
      const resRef = raw ? itemRefId(raw.item || raw.id, ctx) : null;
      const count = Math.max(1, Math.min(64, (raw && raw.count) | 0 || 1));
      if (got.error || !resRef) {
        out.unsupported.push({ path, type, reason: got.error || 'result is not an item this game has or the jar adds' });
        return;
      }
      // One input, one output: the crafting grid with one ingredient is the
      // real machine this game has for a stonecutter.
      out.recipes.push({ kind: 'recipe', path, type, via: 'crafting grid (one input)', result: { ...resRef, count }, ingredients: [got.ref] });
      return;
    }
    if (type === 'minecraft:smithing_transform' || type === 'minecraft:smithing') {
      const list = [];
      for (const key of ['template', 'base', 'addition']) {
        if (!data[key]) continue;
        const got = await ingredientRef(data[key], ctx);
        if (got.error) { out.unsupported.push({ path, type, reason: key + ': ' + got.error }); return; }
        list.push(got.ref);
      }
      const resId = data.result && (data.result.item || data.result.id);
      const resRef = resId ? itemRefId(resId, ctx) : null;
      if (!resRef || !list.length) { out.unsupported.push({ path, type, reason: 'result is not an item this game has or the jar adds' }); return; }
      out.recipes.push({ kind: 'recipe', path, type, via: 'crafting grid', result: { ...resRef, count: 1 }, ingredients: list });
      return;
    }
    if (type !== 'minecraft:crafting_shaped' && type !== 'minecraft:crafting_shapeless') {
      out.unsupported.push({ path, type, reason: refusal(type || '(none)') });
      return;
    }
    const r = await readRecipe(path, data, ctx);
    if (r.kind === 'recipe') { r.via = 'crafting table'; out.recipes.push(r); }
    else out.unsupported.push({ path: r.path, type: type, tag: r.tag, reason: r.reason });
  }, (label, pct) => report('Reading recipes… ' + Math.round(pct * 100) + '%', 0.7 + pct * 0.15), 'recipes', opts);

  const blockNames = new Set(out.blocks.map((b) => b.ns + ':' + b.name));
  const lootPaths = names.filter((p) => /^data\/[^/]+\/loot_tables\/blocks\/.*\.json$/.test(p));
  await inChunks(lootPaths, 150, async (path) => {
    const data = await jsonRead(path);
    if (!data) { out.unsupported.push({ path, reason: 'loot table is not valid JSON' }); return; }
    const l = readLoot(path, data, ctx);
    if (l.kind !== 'loot') { out.unsupported.push({ path: l.path, reason: l.reason }); return; }
    const key = [...blockNames].find((k) => k.split(':')[1] === l.block);
    if (!key) { out.unsupported.push({ path, reason: 'loot table for a block the jar does not add' }); return; }
    out.loot.push({ ...l, blockKey: key });
  }, (label, pct) => report('Reading loot tables… ' + Math.round(pct * 100) + '%', 0.85 + pct * 0.05), 'loot', opts);

  for (const mixin of (mod ? mod.mixins : [])) {
    if (typeof mixin === 'string') out.unsupported.push({ path: mixin, reason: 'mixin config: patches Java classes, nothing to convert' });
  }
  for (const [kind, list] of Object.entries(mod ? mod.entrypoints : {})) {
    for (const entry of (Array.isArray(list) ? list : [list])) {
      if (typeof entry === 'string') out.unsupported.push({ path: entry, reason: kind + ' entrypoint: Java code, not data' });
    }
  }

  // Every content-typed path that was not needed for this conversion is
  // named too: no jar entry is silently dropped.
  for (const path of names) {
    if (usedPaths.has(path)) continue;
    if (classifyIgnored(path)) continue;
    addIgnored(path, 'asset or data file this conversion did not need', 'unused');
  }

  // anything already named in the report is not repeated here
  const reported = new Set(out.unsupported.map((u) => u.path));
  for (const [reason, group] of [...groups.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    const keep = group.list.filter((p) => !reported.has(p));
    if (!keep.length) continue;
    const sample = keep.slice(0, 3).join(', ');
    out.ignored.push({ path: sample + (keep.length > 3 ? ' (+' + (keep.length - 3) + ' more)' : ''), count: keep.length, reason, group: group.group });
  }

  const namedSet = new Set(usedPaths);
  for (const group of groups.values()) for (const p of group.list) namedSet.add(p);
  for (const u of out.unsupported) if (nameSet.has(u.path)) namedSet.add(u.path);
  out.counts.named = namedSet.size;
  out.counts.entries = names.length;
  out.counts.unmentioned = names.filter((p) => !namedSet.has(p)).length;

  report('Writing the pack…', 0.95);
  await yieldToUi();

  const manifest = buildManifest(mod, special, opts, out);
  let sourceCode = '';
  if (out.blocks.length || out.items.length || out.recipes.length || out.smelting.length || out.loot.length) {
    sourceCode = buildSource(mod, out, manifest);
    try { validateApiManifest(manifest, { installed: [] }); } catch (e) { out.error = e.message; }
  }
  out.tags.resolvedIds = new Set(out.recipes.flatMap((r) => [...Object.values(r.keys || {}), ...(r.ingredients || [])].filter((i) => i && i.ids).flatMap((i) => i.ids.map(String)))).size;
  const exportFiles = buildExport(mod, out, manifest, sourceCode);
  const summarySections = buildSummarySections(out, groups);
  const cannot = summarySections.filter((s) => s.count > 0).map((s) => s.line);
  out.summarySections = summarySections;
  out.cannot = cannot;
  report('Done', 1);

  return {
    ok: !out.error && !!sourceCode,
    kind: 'fabric',
    files: isMap ? bytes : null,
    jarInfo: isMap ? null : (source ? { entries: source.count, bytes: source.bytes, reads: source.stats().reads } : null),
    mod,
    special,
    report: out,
    manifest,
    source: sourceCode,
    exportFiles,
    unsupported: out.unsupported,
    summary: summaryOf(out),
    summarySections,
    cannot,
  };
}

// One plain sentence per kind of thing a jar cannot do, with real counts.
function buildSummarySections(rep, groups) {
  const out = [];
  const add = (key, count, line) => { if (count > 0) out.push({ key, count, line }); };
  add('java', rep.counts.java, rep.counts.java + ' compiled Java ' + (rep.counts.java === 1 ? 'class' : 'classes') + ': Java code cannot run in this game.');
  add('mixins', rep.counts.mixins, rep.counts.mixins + ' mixin ' + (rep.counts.mixins === 1 ? 'config' : 'configs') + ': they patch Java classes at run time.');
  const typeCounts = new Map();
  for (const u of rep.unsupported) {
    if (!u.type || /^(model|recipe|loot)$/.test(u.type) && !String(u.type).includes(':')) continue;
    if (!String(u.type).includes(':')) continue;
    if (u.type === 'minecraft:crafting_shaped' || u.type === 'minecraft:crafting_shapeless') continue;
    typeCounts.set(u.type, (typeCounts.get(u.type) || 0) + 1);
  }
  const COOKING = /^minecraft:(smelting|blasting|smoking|campfire_cooking)$/;
  for (const [type, count] of [...typeCounts.entries()].sort((a, b) => b[1] - a[1])) {
    const line = COOKING.test(type)
      ? count + ' ' + type + ' ' + (count === 1 ? 'recipe' : 'recipes') + ': the item or tag it uses is not in this game, so the furnace has nothing to cook.'
      : count + ' ' + type + ' ' + (count === 1 ? 'recipe' : 'recipes') + ': needs the ' + recipeBlock(type) + ' block, which this game has no block for.';
    out.push({ key: 'type:' + type, type, count, line });
  }
  const models = rep.unsupported.filter((u) => u.type === 'model').length;
  add('models', models, models + ' custom ' + (models === 1 ? 'model' : 'models') + ' with no PNG in the jar: nothing to draw.');
  const lootFns = rep.unsupported.filter((u) => /loot function/.test(String(u.reason))).length;
  add('lootfns', lootFns, lootFns + ' loot ' + (lootFns === 1 ? 'table uses a function' : 'tables use functions') + ' this game cannot run.');
  const dataGroup = groups.get('data pack content outside recipes, loot tables and tags');
  add('data', dataGroup ? dataGroup.list.length : 0, (dataGroup ? dataGroup.list.length : 0) + ' other data files (advancements, worldgen, structure data): this game does not read them from mod jars.');
  const assetGroup = groups.get('asset type this game does not read from mod jars');
  add('assets', assetGroup ? assetGroup.list.length : 0, (assetGroup ? assetGroup.list.length : 0) + ' other asset files (sounds, shaders, particles): this game does not read them from mod jars.');
  const otherGroup = groups.get('other jar file');
  add('other', otherGroup ? otherGroup.list.length : 0, (otherGroup ? otherGroup.list.length : 0) + ' other jar files: not data this game reads.');
  const unusedGroup = groups.get('asset or data file this conversion did not need');
  add('unused', unusedGroup ? unusedGroup.list.length : 0, (unusedGroup ? unusedGroup.list.length : 0) + ' asset files (textures, models, languages) the converted blocks and items do not use.');
  return out;
}

function summaryOf(report) {
  const bits = [];
  if (report.blocks.length) bits.push(report.blocks.length + (report.blocks.length === 1 ? ' block' : ' blocks'));
  if (report.stats && report.stats.blockElements) bits.push(report.stats.blockElements + ' with real model boxes');
  if (report.stats && report.stats.placed) bits.push(report.stats.placed + ' that turn when placed');
  if (report.items.length) bits.push(report.items.length + (report.items.length === 1 ? ' item' : ' items'));
  if (report.recipes.length) bits.push(report.recipes.length + (report.recipes.length === 1 ? ' recipe' : ' recipes'));
  if (report.smelting.length) bits.push(report.smelting.length + (report.smelting.length === 1 ? ' smelting recipe' : ' smelting recipes'));
  if (report.loot.length) bits.push(report.loot.length + (report.loot.length === 1 ? ' drop' : ' drops'));
  return bits.length ? bits.join(', ') : 'nothing this game can run';
}

export { FORGE_LINE, forgeMarkOf };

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

// Emit one ingredient: { id } for a plain item, { tag, ids:[...] } for a tag.
function emitIngredient(k) {
  const exprOf = (v) => (typeof v === 'string' ? v : String(v));
  if (k && Array.isArray(k.ids)) {
    const tag = k.tag ? JSON.stringify(k.tag) : 'null';
    return '{ tag: ' + tag + ', ids: [' + k.ids.map(exprOf).join(', ') + '] }';
  }
  return '{ id: ' + (k && (k.expr || String(k.id))) + ' }';
}

export function buildSource(mod, report, manifest) {
  const L = [];
  const q = (s) => "'" + String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n') + "'";
  L.push('// Converted from Fabric jar ' + (mod ? mod.id + ' ' + mod.version : '(no id)') + ' by the mcjs Fabric converter.');
  L.push('// Blocks: ' + report.blocks.length + ', items: ' + report.items.length + ', recipes: ' + report.recipes.length + ', smelting: ' + report.smelting.length + ', drops: ' + report.loot.length + '.');
  L.push('export function activate(api) {');
  const vars = new Map();
  const toggles = [];
  for (const b of report.blocks) {
    const ref = 'b_' + b.name.replace(/[^a-z0-9_]/gi, '_');
    vars.set(b.ns + ':' + b.name, ref);
    const light = b.behaviour && b.behaviour.light ? b.behaviour.light | 0 : 0;
    const opaque = b.shape === 'cube' ? 'true' : 'false';
    L.push('  const ' + ref + ' = api.registerBlock({');
    L.push('    name: ' + q(b.name) + ',');
    L.push('    displayName: ' + q(b.displayName) + ',');
    if (b.placement && b.placement !== 'none') L.push('    placement: ' + q(b.placement) + ',');
    if (b.variants && b.variants.length) {
      L.push('    light: ' + light + ', opaque: ' + opaque + ',');
      L.push('    variants: [');
      for (const v of b.variants) {
        const tex = Object.entries(v.textures).map(([k, bytes]) => q(k) + ': ' + q(png107x(bytes))).join(', ');
        L.push('      { textures: { ' + tex + ' }, elements: ' + JSON.stringify(v.elements) + ' },');
      }
      L.push('    ],');
    } else {
      L.push('    texture: ' + q(png107x(b.textureBytes)) + ',');
      L.push('    hardness: 1.5, light: ' + light + ', opaque: ' + opaque + ',');
    }
    L.push('  });');
    if (b.behaviour && b.behaviour.toggle && b.variants && b.variants.length > 1) toggles.push(ref);
  }
  if (toggles.length) {
    L.push('  // A block with a lit/powered state: a right-click flips it, and the');
    L.push('  // variant for the other state is the one the jar already ships.');
    L.push('  const toggles = [' + toggles.map((r) => r + '.id').join(', ') + '];');
    L.push('  api.onUseBlock((api, game, x, y, z, state) => {');
    L.push('    const id = state >> 4;');
    L.push('    if (toggles.indexOf(id) < 0) return false;');
    L.push('    api.world().setBlock(x, y, z, (id << 4) | ((state & 15) ? 0 : 1));');
    L.push('    return true;');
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
    const res = s.result.expr || String(s.result.id);
    L.push('  api.registerSmelting({ input: ' + emitIngredient(s.input) + ', result: { id: ' + res + ', count: ' + s.result.count + ' }, cookTime: ' + s.cookTime + ' });');
  }
  for (const r of report.recipes) {
    const res = r.result.expr || String(r.result.id);
    if (r.shape) {
      const keys = Object.entries(r.keys).map(([ch, k]) => q(ch) + ': ' + emitIngredient(k)).join(', ');
      L.push('  api.registerRecipe({ result: { id: ' + res + ', count: ' + r.result.count + ' }, shape: ' + JSON.stringify(r.shape) + ', keys: { ' + keys + ' } });');
    } else {
      const ing = r.ingredients.map((k) => emitIngredient(k)).join(', ');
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
  for (const r of report.recipes) lines.push('  ' + r.path + (r.keys ? '  (' + Object.values(r.keys).filter((k) => k && k.ids).length + ' tag keys)' : ''));
  lines.push('Smelting (' + report.smelting.length + '):');
  for (const s of report.smelting) lines.push('  ' + s.path + ' -> ' + (s.result.name || s.result.id) + ' x' + s.result.count + ' (' + s.cookTime + ' ticks)');
  lines.push('Drops (' + report.loot.length + '):');
  for (const l of report.loot) lines.push('  ' + l.path + ' -> ' + (l.drop.name || l.drop.id) + ' x' + l.drop.count);
  lines.push('');
  lines.push('Tags: ' + report.tags.item + ' item tag files, ' + report.tags.block + ' block tag files');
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
