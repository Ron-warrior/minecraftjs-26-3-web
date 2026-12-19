// Modding API v1: content registry, event bus, per-mod save data, permissions.
//
// This file is the contract between a module pack (the "mod") and the game.
// It holds three things:
//
//   1. The content registry. A mod asks for a block, an item, a recipe, a block
//      entity type or a loot rule; this file hands out engine ids that sit above
//      the last engine ids (block 342, item 441) and hands the entries to the
//      asset pipeline (app/js/assets.js) and the crafting table
//      (app/js/game/crafting.js), which merge them before the atlas, the model
//      store and the mesh workers are built.
//   2. The event bus. Named game events (server tick, block place/break, entity
//      hurt, player join/leave, world save/load, command) reach every listening
//      mod. A listener that throws is logged and skipped; it never breaks the
//      game loop.
//   3. Per-mod save data. One JSON object per mod id, written through a host
//      the runtime installs, so two mods can never collide.
//
// Ids are namespaced: a mod calls its block "gem_block" and the engine name
// becomes "<modid>_gem_block" (flatName) while anything the mod sees is
// "<modid>:gem_block" (qualifiedId). The flat name is safe for blockstate,
// model and texture keys, which are plain file names.
//
// Ids never renumber: allocBlockId/allocItemId only ever move up, and a
// duplicate name is an error rather than an id reuse.
//
// No DOM is touched at import time, so tests import this file in plain Node.

export const MOD_API_VERSION = 1;
// First mod block id. The live table now carries the full 26.3 block set up
// to id 1360, so mod ids start above it (1500) and keep clear of every
// vanilla block.
export const MOD_BLOCK_BASE = 1500;
// First mod item id. The engine's last item id is 441 (the lingering potion),
// and post-1.8 block items use block id + 2100, so plain items start higher.
export const MOD_ITEM_BASE = 10000;
// Highest ids the engine tables can hold (block ids are packed as id << 4 | meta).
export const MOD_BLOCK_MAX = 4095;
export const MOD_ITEM_MAX = 32767;

// What a mod may touch. A manifest lists the ones it needs; anything left out
// throws a clear error when the mod calls it.
export const PERMISSIONS = ['content', 'world', 'player', 'storage', 'chat', 'commands', 'render'];
const DEFAULT_PERMISSIONS = PERMISSIONS.filter((p) => p !== 'render');

// Which permission each api call needs. '*' means "no extra permission".
export const API_PERMISSION = {
  registerBlock: 'content',
  registerItem: 'content',
  registerRecipe: 'content',
  registerSmelting: 'content',
  registerBlockEntity: 'content',
  registerLoot: 'content',
  registerDispenserBehavior: 'content',
  registerCreativeItem: 'content',
  provide: '*',
  service: '*',
  on: '*',
  off: '*',
  data: 'storage',
  command: 'commands',
  chat: 'chat',
  world: 'world',
  player: 'player',
};

// Event names a mod may listen to.
export const MOD_EVENTS = [
  'server:tick',
  'block:place',
  'block:break',
  'entity:hurt',
  'player:join',
  'player:leave',
  'world:save',
  'world:load',
  'command',
];
const EVENT_SET = new Set(MOD_EVENTS);

const ID_RE = /^[a-z0-9][a-z0-9-]*$/;
const NAME_RE = /^[a-z0-9][a-z0-9_-]*$/;
const FLAT_RE = /^[a-z0-9_]+$/;
// Ids the engine or the runtime already owns.
const RESERVED_IDS = new Set(['minecraft', 'core', 'singleplayer', 'multiplayer']);

// ---------------------------------------------------------------- registry

function emptyRegistry() {
  return {
    mods: new Map(),      // mod id -> manifest
    blocks: [],           // { id, name, qualified, modId, displayName, hardness, light, opaque, textureKey }
    items: [],            // { id, name, qualified, modId, displayName, stackSize, textureKey }
    recipes: [],          // { modId, result, shape, keys, ingredients }
    smelting: [],         // { modId, input: { id, meta }, result: { id, count, damage }, cookTime }
    blockEntities: [],    // { name, blockId, modId, onTick, onCreate, onDestroy }
    loot: [],             // { blockId, modId, fn }
    dispensers: [],       // { modId, items: [id], fn(ctx) }
    creative: [],         // { modId, id, damage, tab } — items a mod adds to a creative tab
    textures: new Map(),  // 'block/<flat>' | 'item/<flat>' -> { bytes, modId }
    models: {},           // model name -> model JSON
    blockstates: {},      // flat block name -> blockstate JSON
    nextBlockId: MOD_BLOCK_BASE,
    nextItemId: MOD_ITEM_BASE,
    reset() { return resetRegistry(); },
  };
}

export let registry = emptyRegistry();

function resetRegistry() {
  const fresh = emptyRegistry();
  registry.mods = fresh.mods;
  registry.blocks = fresh.blocks;
  registry.items = fresh.items;
  registry.recipes = fresh.recipes;
  registry.smelting = fresh.smelting;
  registry.blockEntities = fresh.blockEntities;
  registry.loot = fresh.loot;
  registry.dispensers = fresh.dispensers;
  registry.creative = fresh.creative;
  registry.textures = fresh.textures;
  registry.models = fresh.models;
  registry.blockstates = fresh.blockstates;
  registry.nextBlockId = MOD_BLOCK_BASE;
  registry.nextItemId = MOD_ITEM_BASE;
  return registry;
}

// The asset pipeline and the crafting table read this.
export function modContent() { return registry; }

// The placement rule a converted block carries ('facing', 'axis', 'half'), or
// null. The singleplayer server reads it when it places the block.
export function modPlacementOf(id) {
  const b = registry.blocks.find((x) => x.id === (id | 0));
  return b && b.modPlacement ? b.modPlacement : null;
}

// ---------------------------------------------------------------- names

// "my-mod", "gem block" -> "my_mod_gem_block": safe for file-shaped keys.
export function flatName(modId, name) {
  const raw = String(modId == null ? '' : modId) + '_' + String(name == null ? '' : name);
  const s = raw.toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/_+/g, '_').replace(/^_+|_+$/g, '');
  if (!s || !FLAT_RE.test(s)) throw new Error('Cannot build a file-safe name from "' + raw + '"');
  return s;
}

// "my-mod", "gem_block" -> "my-mod:gem_block". This is what a mod sees.
export function qualifiedId(modId, name) {
  const id = String(modId == null ? '' : modId);
  const n = String(name == null ? '' : name);
  if (!ID_RE.test(id)) throw new Error('Bad mod id "' + id + '"');
  if (!NAME_RE.test(n)) throw new Error('Bad content name "' + n + '": use lowercase letters, numbers, - and _');
  return id + ':' + n;
}

// ---------------------------------------------------------------- manifest

// Check the API part of a module manifest: version, dependencies, permissions.
// `opts.installed` lists the mod ids that are installed (for dependencies).
export function validateApiManifest(manifest, opts = {}) {
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
    throw new Error('Bad module manifest (not an object)');
  }
  const id = manifest.id;
  if (typeof id !== 'string' || !ID_RE.test(id)) {
    throw new Error('Bad module manifest (id must match ^[a-z0-9][a-z0-9-]*$)');
  }
  if (RESERVED_IDS.has(id)) throw new Error('Mod id "' + id + '" is reserved by the game');

  const rawApi = manifest.apiVersion == null ? 1 : manifest.apiVersion;
  const apiVersion = typeof rawApi === 'string' ? Number(rawApi) : rawApi;
  if (!Number.isInteger(apiVersion) || apiVersion < 1) {
    throw new Error('Bad module manifest (apiVersion must be a whole number, 1 or more)');
  }
  if (apiVersion > MOD_API_VERSION) {
    throw new Error('Mod ' + id + ' needs modding api ' + apiVersion + ', this build is ' + MOD_API_VERSION);
  }

  const deps = manifest.dependencies == null ? [] : manifest.dependencies;
  if (!Array.isArray(deps) || deps.some((d) => typeof d !== 'string')) {
    throw new Error('Bad module manifest (dependencies must be an array of mod ids)');
  }
  const installed = Array.isArray(opts.installed) ? opts.installed : [];
  for (const dep of deps) {
    if (dep === id) throw new Error('Mod ' + id + ' cannot depend on itself');
    if (!installed.includes(dep)) {
      throw new Error('Mod ' + id + ' needs mod ' + dep + ', which is not installed');
    }
  }

  const rawPerms = manifest.permissions == null ? DEFAULT_PERMISSIONS : manifest.permissions;
  if (!Array.isArray(rawPerms) || rawPerms.some((p) => typeof p !== 'string')) {
    throw new Error('Bad module manifest (permissions must be an array of permission names)');
  }
  const permissions = [];
  for (const p of rawPerms) {
    if (!PERMISSIONS.includes(p)) {
      throw new Error('Unknown permission "' + p + '" (use: ' + PERMISSIONS.join(', ') + ')');
    }
    if (!permissions.includes(p)) permissions.push(p);
  }
  return { apiVersion, dependencies: [...deps], permissions };
}

export function hasPermission(manifest, perm) {
  if (!perm || perm === '*') return true;
  const list = manifest && Array.isArray(manifest.permissions) ? manifest.permissions : DEFAULT_PERMISSIONS;
  return list.includes(perm);
}

export function checkPermission(manifest, perm) {
  if (hasPermission(manifest, perm)) return true;
  const id = manifest && manifest.id ? manifest.id : 'mod';
  throw new Error('Mod ' + id + ' is not allowed to use ' + perm + ': add it to the manifest permissions');
}

// ---------------------------------------------------------------- ids

// Monotonic: an id is never handed out twice and never moves down.
export function allocBlockId(ref = registry) {
  const id = ref.nextBlockId;
  if (!Number.isInteger(id) || id < MOD_BLOCK_BASE) throw new Error('Mod block ids must start at ' + MOD_BLOCK_BASE);
  if (id > MOD_BLOCK_MAX) throw new Error('Out of block ids: the mod block range ' + MOD_BLOCK_BASE + '..' + MOD_BLOCK_MAX + ' is full');
  ref.nextBlockId = id + 1;
  return id;
}

export function allocItemId(ref = registry) {
  const id = ref.nextItemId;
  if (!Number.isInteger(id) || id < MOD_ITEM_BASE) throw new Error('Mod item ids must start at ' + MOD_ITEM_BASE);
  if (id > MOD_ITEM_MAX) throw new Error('Out of item ids: the mod item range 10000..' + MOD_ITEM_MAX + ' is full');
  ref.nextItemId = id + 1;
  return id;
}

function manifestOf(manifest) {
  if (!manifest || typeof manifest !== 'object' || typeof manifest.id !== 'string') {
    throw new Error('registerBlock/registerItem/... need the mod manifest');
  }
  return manifest;
}

function bytesOf(texture) {
  if (texture instanceof Uint8Array) return texture;
  if (texture instanceof ArrayBuffer) return new Uint8Array(texture);
  if (typeof texture === 'string') {
    // Inline data URL: decode "data:image/png;base64,..."
    const m = /^data:[^,]*,([\s\S]*)$/.exec(texture);
    if (!m) throw new Error('A texture must be PNG bytes, an ArrayBuffer or a data URL');
    const b64 = m[1];
    if (typeof atob === 'function') {
      const bin = atob(b64);
      const out = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
      return out;
    }
    if (typeof Buffer !== 'undefined') return new Uint8Array(Buffer.from(b64, 'base64'));
    throw new Error('Cannot decode a data URL texture here');
  }
  throw new Error('A texture must be PNG bytes, an ArrayBuffer or a data URL');
}

function findBlockByQualified(q) {
  return registry.blocks.find((b) => b.qualified === q || b.name === q) || null;
}

// ---------------------------------------------------------------- blocks

// Register a full cube block with its own texture. The block is also its own
// item (vanilla shape: block items reuse the block id), so it can be placed.
//
// Machines need more than one look per block: a shaft turns along three axes,
// a cogwheel spins, a press head moves. `variants` gives one model per meta
// value (index = meta 0..15), so the block state itself — which the world save
// keeps — decides the look. Each variant is:
//
//   { textures: { all | top | bottom | side | north | south | east | west | <any key>: pngBytes },
//     model: 'block/cube_all',      // parent model, default cube_all / cube
//     elements: [ ... ] }           // optional model boxes; faces use "#<key>"
//
// A mod block resolves its look through the blockstate property `meta`, which
// app/js/world/blockstates.js fills in for every block registered here.
// A mod element may say { up: 'top', all: 'side' }: 'all' is a shorthand for
// every other face, which the model baker does not know. Expand it here so a
// cube is textured on all six faces instead of only the one that was named.
const MODEL_FACES = ['down', 'up', 'north', 'south', 'west', 'east'];
// FNV-1a over the whole PNG: same image, same key.
const spritePool = new Map();
function spriteSig(bytes) {
  let h = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i++) { h ^= bytes[i]; h = Math.imul(h, 0x01000193); }
  return bytes.length + ':' + (h >>> 0).toString(36);
}
function expandAllFaces(elements) {
  return elements.map((el) => {
    const f = el && el.faces;
    if (!f || f.all == null) return el;
    const faces = {};
    for (const name of MODEL_FACES) faces[name] = f[name] || f.all;
    return { ...el, faces };
  });
}

export function registerBlock(manifest, opts = {}) {
  const m = manifestOf(manifest);
  const name = String(opts.name == null ? '' : opts.name);
  const qualified = qualifiedId(m.id, name);
  const alreadyBlock = findBlockByQualified(qualified);
  if (alreadyBlock) {
    // A module started twice in one session (install, delete, install again)
    // must reuse its own entry: the id is already in saved worlds, and a new
    // id would leave the old blocks in the world unregistered.
    if (alreadyBlock.modId === m.id) return { ...alreadyBlock };
    throw new Error('Block ' + qualified + ' is already registered');
  }
  const flat = flatName(m.id, name);
  if (registry.blockstates[flat] || registry.models['block/' + flat]) {
    throw new Error('Block ' + qualified + ' collides with an existing block model/state name "' + flat + '"');
  }
  const entry = {
    id: allocBlockId(),
    name: flat,
    qualified,
    modId: m.id,
    displayName: String(opts.displayName || name),
    hardness: Number.isFinite(opts.hardness) ? opts.hardness : 1.5,
    light: Number.isFinite(opts.light) ? Math.max(0, Math.min(15, opts.light | 0)) : 0,
    opaque: opts.opaque === undefined ? true : !!opts.opaque,
    textureKey: 'block/' + flat,
    // Marks the block for the renderer: resolveState() gives it a `meta`
    // property, so a blockstate can hold one variant per meta value.
    modBlock: true,
    metaStates: 1,
    // How the player's look direction picks the meta value on placement:
    // 'facing' (north, east, south, west), 'axis' (x, y, z), 'half' (bottom,
    // top) or 'none'. A converted Fabric block sets it from its blockstate.
    modPlacement: /^(facing|axis|half|both)$/.test(String(opts.placement || '')) ? String(opts.placement) : null,
  };
  const variants = Array.isArray(opts.variants) ? opts.variants.slice(0, 16) : null;
  if (variants && variants.length) {
    const states = {};
    for (let i = 0; i < variants.length; i++) {
      const v = variants[i] || {};
      const raw = v.textures || (v.texture != null ? { all: v.texture } : null);
      if (!raw) throw new Error('Block ' + qualified + ' variant ' + i + ' needs a texture or textures');
      const sprite = {};
      for (const [key, bytes] of Object.entries(raw)) {
        const data = bytesOf(bytes);
        // A converted block repeats the same PNG once per variant (four
        // rotations, three axes): one atlas sprite per distinct image keeps
        // a 600-block conversion from bloating the atlas.
        const sig = spriteSig(data);
        let texKey = spritePool.get(sig);
        if (!texKey) {
          texKey = 'block/' + flat + '_' + i + '_' + key;
          spritePool.set(sig, texKey);
          registry.textures.set(texKey, { bytes: data, modId: m.id });
        }
        sprite[key] = texKey;
      }
      const modelName = 'block/' + flat + '_' + i;
      const model = {};
      if (Array.isArray(v.elements)) {
        model.textures = sprite;
        model.elements = expandAllFaces(v.elements);
      } else {
        model.parent = v.model || opts.model || (sprite.all ? 'block/cube_all' : 'block/cube');
        model.textures = sprite;
      }
      registry.models[modelName] = model;
      const meta = v.meta === undefined ? i : (v.meta | 0) & 15;
      states['meta=' + meta] = { model: modelName };
    }
    registry.blockstates[flat] = { variants: states };
    entry.metaStates = variants.length;
  } else {
    const tex = bytesOf(opts.texture);
    registry.textures.set(entry.textureKey, { bytes: tex, modId: m.id });
    registry.blockstates[flat] = { variants: { normal: { model: 'block/' + flat } } };
    registry.models['block/' + flat] = { parent: 'block/cube_all', textures: { all: 'block/' + flat } };
  }
  registry.blocks.push(entry);
  return { ...entry, itemId: entry.id };
}

// The creative tabs a mod may add to (the vanilla 26.3 tab labels, in display
// order). Old mods used the 1.8 labels; those aliases map to the closest
// vanilla 26.3 tab so existing packs keep loading and their items still show.
const CREATIVE_TABS = [
  'buildingBlocks', 'coloredBlocks', 'natural', 'functional', 'redstone', 'hotbar',
  'search', 'tools', 'combat', 'foodAndDrink', 'ingredients', 'spawnEggs', 'op', 'inventory',
];
const CREATIVE_TAB_ALIASES = {
  decorations: 'functional',
  transportation: 'tools',
  misc: 'functional',
  food: 'foodAndDrink',
  brewing: 'ingredients',
  materials: 'ingredients',
};
const DEFAULT_CREATIVE_TAB = 'functional';

// Put a registered mod block or item into a creative tab, so a player can take
// it without crafting. `item` is an id or a qualified name; `tab` defaults to
// 'functional'. A 'search' entry also makes the item findable by its name.
export function registerCreativeItem(manifest, opts = {}) {
  const m = manifestOf(manifest);
  const raw = opts.item != null ? opts.item : opts.id;
  const found = typeof raw === 'number'
    ? (registry.blocks.find((b) => b.id === (raw | 0)) || registry.items.find((i) => i.id === (raw | 0)) || null)
    : (registry.blocks.find((b) => b.qualified === raw) || registry.items.find((i) => i.qualified === raw) || null);
  if (!found) throw new Error('Creative entry ' + raw + ' is not a registered mod block or item');
  const asked = String(opts.tab || DEFAULT_CREATIVE_TAB);
  const tab = Object.prototype.hasOwnProperty.call(CREATIVE_TAB_ALIASES, asked) ? CREATIVE_TAB_ALIASES[asked] : asked;
  if (!CREATIVE_TABS.includes(tab)) throw new Error('Unknown creative tab "' + asked + '" (use: ' + CREATIVE_TABS.join(', ') + ')');
  const entry = { modId: m.id, id: found.id | 0, damage: Number.isFinite(opts.damage) ? opts.damage | 0 : 0, tab };
  const dupe = registry.creative.find((c) => c.modId === entry.modId && c.id === entry.id && c.damage === entry.damage && c.tab === entry.tab);
  if (dupe) return dupe; // a second activation of the same module
  registry.creative.push(entry);
  return entry;
}

// Every creative entry a mod added (app/js/assets.js merges them into the tabs).
export function modCreativeEntries() { return registry.creative; }

// ---------------------------------------------------------------- services
//
// A tiny named service table, so one mod can call another: the machines mod
// provides 'rotation' and any mod reads or sets a speed through it. Kept on
// globalThis like the event buses, because the core bundle and the modules
// bundle each carry a copy of this file.
const SERVICES_KEY = '__mcjsModServices';
const services = globalThis[SERVICES_KEY] || (globalThis[SERVICES_KEY] = new Map());

export function provideService(modId, name, impl) {
  const key = String(name == null ? '' : name);
  if (!key) throw new Error('A service needs a name');
  if (impl === undefined || impl === null) throw new Error('Service ' + key + ' needs an object to provide');
  services.set(key, { modId, impl });
  return () => { if (services.get(key) && services.get(key).modId === modId) services.delete(key); };
}

export function getService(name) {
  const hit = services.get(String(name == null ? '' : name));
  return hit ? hit.impl : null;
}

export function listServices() { return [...services.keys()]; }

export function clearServices() { services.clear(); }

// A plain item (not a block) with its own texture.
export function registerItem(manifest, opts = {}) {
  const m = manifestOf(manifest);
  const name = String(opts.name == null ? '' : opts.name);
  const qualified = qualifiedId(m.id, name);
  const alreadyItem = registry.items.find((i) => i.qualified === qualified);
  if (alreadyItem) {
    if (alreadyItem.modId === m.id) return { ...alreadyItem }; // same module twice
    throw new Error('Item ' + qualified + ' is already registered');
  }
  const flat = flatName(m.id, name);
  if (registry.models['item/' + flat]) throw new Error('Item ' + qualified + ' collides with an existing item model name "' + flat + '"');
  const entry = {
    id: allocItemId(),
    name: flat,
    qualified,
    modId: m.id,
    displayName: String(opts.displayName || name),
    stackSize: Number.isFinite(opts.stackSize) ? Math.max(1, Math.min(64, opts.stackSize | 0)) : 64,
    textureKey: 'item/' + flat,
  };
  const tex = bytesOf(opts.texture);
  registry.textures.set(entry.textureKey, { bytes: tex, modId: m.id });
  registry.models['item/' + flat] = { parent: 'item/generated', textures: { layer0: 'item/' + flat } };
  registry.items.push(entry);
  return { ...entry };
}

// ---------------------------------------------------------------- recipes

// Shaped: { result:{id,count,damage}, shape:['XXX','X X','XXX'], keys:{X:{id,meta}} }
// Shapeless: { result:{...}, ingredients:[{id,meta}, ...] }
// A tag ingredient is { ids:[...] , tag:'ns:name' } and matches any listed id.
const checkIng = (i, where) => {
  if (!i || typeof i !== 'object') throw new Error(where + ' needs an ingredient object');
  if (Array.isArray(i.ids)) {
    const ids = i.ids.map((n) => n | 0).filter((n) => Number.isFinite(n) && n > 0);
    if (!ids.length) throw new Error(where + ' has an empty tag id list');
    return { ids, tag: typeof i.tag === 'string' ? i.tag : null };
  }
  if (typeof i.id !== 'number' || !Number.isFinite(i.id)) throw new Error(where + ' needs a numeric id');
  return { id: i.id | 0, meta: Number.isFinite(i.meta) ? i.meta | 0 : -1 };
};
export function registerRecipe(manifest, opts = {}) {
  const m = manifestOf(manifest);
  const res = opts.result;
  if (!res || typeof res.id !== 'number' || !Number.isFinite(res.id)) {
    throw new Error('A recipe needs a result id (a number): { result: { id, count } }');
  }
  const result = {
    id: res.id | 0,
    count: Number.isFinite(res.count) ? Math.max(1, Math.min(64, res.count | 0)) : 1,
    damage: Number.isFinite(res.damage) ? res.damage | 0 : 0,
  };
  let shape = null, keys = null, ingredients = null;
  if (opts.shape != null) {
    if (!Array.isArray(opts.shape) || !opts.shape.length) throw new Error('A shaped recipe needs shape rows');
    shape = opts.shape.map((r) => String(r));
    const w = shape[0].length;
    if (shape.some((r) => r.length !== w)) throw new Error('A shaped recipe needs rows of the same length');
    if (w > 3 || shape.length > 3) throw new Error('A shaped recipe fits a 3x3 grid at most');
    keys = {};
    const kw = opts.keys || {};
    const used = new Set(shape.join('').replace(/ /g, '').split(''));
    for (const ch of used) {
      const k = kw[ch];
      if (!k) throw new Error('Recipe shape uses "' + ch + '" but keys has no entry for it');
      keys[ch] = checkIng(k, 'Recipe key "' + ch + '"');
    }
  } else if (opts.ingredients != null) {
    if (!Array.isArray(opts.ingredients) || !opts.ingredients.length) throw new Error('A shapeless recipe needs ingredients');
    ingredients = opts.ingredients.map((i) => checkIng(i, 'Each ingredient'));
    if (ingredients.length > 9) throw new Error('A shapeless recipe fits 9 ingredients at most');
  } else {
    throw new Error('A recipe needs a shape (shaped) or ingredients (shapeless)');
  }
  const entry = { modId: m.id, result, shape, keys, ingredients };
  const signature = JSON.stringify([entry.result, shape, keys, ingredients]);
  const dupe = registry.recipes.find((r) => r.modId === m.id && JSON.stringify([r.result, r.shape, r.keys, r.ingredients]) === signature);
  if (dupe) return dupe; // a second activation of the same module
  registry.recipes.push(entry);
  return entry;
}

// A furnace recipe: { input: { id, meta? }, result: { id, count?, damage? }, cookTime? }.
// meta -1 (the default) matches any damage value, like a vanilla ingredient.
export function registerSmelting(manifest, opts = {}) {
  const m = manifestOf(manifest);
  const inp = opts.input;
  if (!inp || typeof inp.id !== 'number' || !Number.isFinite(inp.id)) {
    throw new Error('A smelting recipe needs an input id (a number): { input: { id } }');
  }
  const res = opts.result;
  if (!res || typeof res.id !== 'number' || !Number.isFinite(res.id)) {
    throw new Error('A smelting recipe needs a result id (a number): { result: { id, count } }');
  }
  const entry = {
    modId: m.id,
    input: { id: inp.id | 0, meta: Number.isFinite(inp.meta) ? inp.meta | 0 : -1 },
    result: {
      id: res.id | 0,
      count: Number.isFinite(res.count) ? Math.max(1, Math.min(64, res.count | 0)) : 1,
      damage: Number.isFinite(res.damage) ? res.damage | 0 : 0,
    },
    cookTime: Number.isFinite(opts.cookTime) ? Math.max(1, opts.cookTime | 0) : 200,
  };
  registry.smelting.push(entry);
  return entry;
}

// The smelting recipe for an input stack, or null. A recipe with a meta value
// only matches that damage value; -1 matches any.
export function modSmeltingFor(item) {
  if (!item || !Number.isFinite(item.id)) return null;
  const meta = item.damage | 0;
  return registry.smelting.find((r) => r.input.id === (item.id | 0) && (r.input.meta < 0 || r.input.meta === meta)) || null;
}

// ---------------------------------------------------------------- entities, loot

export function registerBlockEntity(manifest, opts = {}) {
  const m = manifestOf(manifest);
  const block = String(opts.block == null ? '' : opts.block);
  // the id that registerBlock returned, or the mod block's name
  const numBE = Number(opts.block);
  const found = Number.isInteger(numBE) && numBE > 0
    ? { id: numBE, qualified: 'minecraft:' + numBE }
    : findBlockByQualified(block);
  if (!found) throw new Error('Block entity ' + block + ' needs a registered mod block (register the block first)');
  const entry = {
    name: qualifiedId(m.id, String(opts.name || found.qualified.split(':')[1])),
    blockId: found.id,
    modId: m.id,
    onTick: typeof opts.onTick === 'function' ? opts.onTick : null,
    onCreate: typeof opts.onCreate === 'function' ? opts.onCreate : null,
    onDestroy: typeof opts.onDestroy === 'function' ? opts.onDestroy : null,
  };
  // One record per block for this module: a second activation replaces the
  // handlers instead of adding a second tick per block entity.
  const at = registry.blockEntities.findIndex((e) => e.modId === entry.modId && e.blockId === entry.blockId);
  if (at >= 0) { registry.blockEntities[at] = entry; return entry; }
  registry.blockEntities.push(entry);
  return entry;
}

export function registerLoot(manifest, opts = {}) {
  const m = manifestOf(manifest);
  const block = String(opts.block == null ? '' : opts.block);
  // A numeric block id lets a mod override a vanilla block's drops (stone = 1);
  // a name must be a mod block, so a typo cannot silently take over a vanilla id.
  const numId = Number(opts.block);
  const found = Number.isInteger(numId) && numId > 0
    ? { id: numId, qualified: 'minecraft:' + numId }
    : findBlockByQualified(block);
  if (!found) throw new Error('Loot rule ' + block + ' needs a registered mod block or a numeric block id');
  if (typeof opts.fn !== 'function') throw new Error('A loot rule needs a fn(event) that returns the drops');
  const entry = { blockId: found.id, modId: m.id, fn: opts.fn };
  registry.loot.push(entry);
  return entry;
}

// A dispenser behaviour for one or more items. opts: { item | items: ids or
// mod names, fn(ctx) } where fn returns true when it used the item. ctx has
// { itemId, x, y, z, facing, direction, target, drop(item) }: direction is
// the way the dispenser points, target is the block in front, and drop()
// throws an item into the world from that block.
export function registerDispenserBehavior(manifest, opts = {}) {
  const m = manifestOf(manifest);
  const raw = [];
  if (opts.item != null) raw.push(opts.item);
  if (Array.isArray(opts.items)) raw.push(...opts.items);
  const items = raw.map((v) => {
    if (typeof v === 'number' && Number.isFinite(v)) return v | 0;
    const found = registry.items.find((i) => i.qualified === v || i.name === v)
      || registry.blocks.find((b) => b.qualified === v || b.name === v);
    if (!found) throw new Error('Dispenser behaviour item "' + v + '" is not a registered mod item or block');
    return found.id | 0;
  });
  if (!items.length) throw new Error('A dispenser behaviour needs item or items (ids or mod names)');
  if (typeof opts.fn !== 'function') throw new Error('A dispenser behaviour needs a fn(ctx) that returns true when it handled the item');
  const entry = { modId: m.id, items, fn: opts.fn };
  registry.dispensers.push(entry);
  return entry;
}

// The mod behaviour that owns an item id, or null (the engine handles it then).
export function modDispenserFor(itemId) {
  const id = itemId | 0;
  return registry.dispensers.find((d) => d.items.includes(id)) || null;
}

// Run the mod behaviour for an item. Returns true only when the mod used it;
// a throw is logged and the engine's own behaviour runs instead.
export function runModDispenser(itemId, ctx = {}) {
  const reg = modDispenserFor(itemId);
  if (!reg) return false;
  try { return reg.fn({ itemId: itemId | 0, ...ctx }) === true; }
  catch (e) { logModError(reg.modId, 'dispenser behaviour', e); return false; }
}

// ---------------------------------------------------------------- event bus

// modId -> Map<event, Set<fn>>. Kept on globalThis: the core bundle and the
// modules bundle each carry a copy of this file, and a mod registers its
// listeners through one copy while the game loop emits through the other.
// One shared table means api.on() fires no matter which copy loaded the mod.
const BUS_KEY = '__mcjsModBuses';
const buses = globalThis[BUS_KEY] || (globalThis[BUS_KEY] = new Map());

export function createEventBus(modId) {
  // A module can start again in the same session (install, delete, install),
  // and its previous listeners belong to the old activation. Start from an
  // empty bus, or every listener would run twice per event.
  const bus = new Map();
  buses.set(modId, bus);
  return {
    on(name, fn) {
      if (!EVENT_SET.has(name)) throw new Error('Unknown mod event "' + name + '" (use: ' + MOD_EVENTS.join(', ') + ')');
      if (typeof fn !== 'function') throw new Error('api.on needs a function');
      let set = bus.get(name);
      if (!set) { set = new Set(); bus.set(name, set); }
      set.add(fn);
      return () => { set.delete(fn); };
    },
    off(name, fn) {
      const set = bus.get(name);
      if (set && fn) set.delete(fn);
      else if (set) set.clear();
    },
    emit(name, payload) {
      const set = bus.get(name);
      if (!set) return 0;
      let n = 0;
      for (const fn of [...set]) {
        try { fn(payload); n++; } catch (e) { logModError(modId, 'event ' + name, e); }
      }
      return n;
    },
  };
}

export function emitModEvent(name, payload) {
  let n = 0;
  for (const [modId, bus] of buses) {
    const set = bus.get(name);
    if (!set) continue;
    for (const fn of [...set]) {
      try { fn(payload); n++; } catch (e) { logModError(modId, 'event ' + name, e); }
    }
  }
  return n;
}

export function listenerCount(modId, name) {
  const bus = buses.get(modId);
  if (!bus) return 0;
  if (name) return bus.get(name) ? bus.get(name).size : 0;
  let n = 0;
  for (const set of bus.values()) n += set.size;
  return n;
}

function logModError(modId, what, e) {
  const msg = e && e.message ? e.message : String(e);
  if (typeof console !== 'undefined' && console.warn) console.warn('[mcjs-mod] ' + modId + ' ' + what + ' failed: ' + msg);
}

// ---------------------------------------------------------------- save data

let dataHost = null;
const dataByMod = new Map(); // modId -> plain object

// The runtime installs a host: { load(modId) -> object|null, save(modId, obj) }.
export function setDataHost(host) { dataHost = host || null; }

function dataOf(modId) {
  let obj = dataByMod.get(modId);
  if (obj) return obj;
  obj = null;
  try { obj = dataHost && typeof dataHost.load === 'function' ? dataHost.load(modId) : null; } catch (e) { logModError(modId, 'data load', e); }
  // A thenable is never data: an async host once put a Promise here, which
  // made get() miss and flush() save {}. Treat it as empty instead.
  if (!obj || typeof obj !== 'object' || Array.isArray(obj) || typeof obj.then === 'function') obj = {};
  dataByMod.set(modId, obj);
  return obj;
}

function saveData(modId) {
  const obj = dataByMod.get(modId) || {};
  try { if (dataHost && typeof dataHost.save === 'function') dataHost.save(modId, obj); } catch (e) { logModError(modId, 'data save', e); }
  return obj;
}

// Read one mod's saved object (the host uses this to write it out).
export function modDataSnapshot(modId) { return { ...dataOf(modId) }; }

// Replace a mod's saved object (the host uses this after a world load).
export function setModData(modId, obj) {
  if (obj && typeof obj === 'object' && !Array.isArray(obj)) dataByMod.set(modId, { ...obj });
  else dataByMod.delete(modId);
}

export function flushModData() {
  for (const modId of dataByMod.keys()) saveData(modId);
}

// ---------------------------------------------------------------- commands

const commands = new Map(); // name -> { modId, fn }

export function listModCommands() { return [...commands.keys()]; }

// Run a chat command. Returns true when a mod handled it.
export function runModCommand(name, args = [], reply = () => {}) {
  const hit = commands.get(String(name));
  if (!hit) return false;
  try { hit.fn({ name: String(name), args: [...args], reply, modId: hit.modId }); }
  catch (e) { logModError(hit.modId, 'command ' + name, e); }
  return true;
}

// ---------------------------------------------------------------- api attach

// Add the content/event/data/command part of the api to a module api object.
// `api` already has game(), world(), player(), chat() from game-api.js; the
// permission wrappers below only replace the ones that exist.
export function attachContentApi(api, manifest) {
  const m = manifestOf(manifest);
  validateApiManifest(m, { installed: [...registry.mods.keys(), ...(m.dependencies || [])] });
  registry.mods.set(m.id, m);
  const bus = createEventBus(m.id);

  api.manifest = m;
  api.apiVersion = MOD_API_VERSION;
  api.content = { blocks: [], items: [], recipes: [], smelting: [], blockEntities: [], loot: [], dispensers: [], creative: [] };
  api.registerBlock = (opts) => { checkPermission(m, 'content'); const e = registerBlock(m, opts); api.content.blocks.push(e); return e; };
  api.registerItem = (opts) => { checkPermission(m, 'content'); const e = registerItem(m, opts); api.content.items.push(e); return e; };
  api.registerRecipe = (opts) => { checkPermission(m, 'content'); const e = registerRecipe(m, opts); api.content.recipes.push(e); return e; };
  api.registerSmelting = (opts) => { checkPermission(m, 'content'); const e = registerSmelting(m, opts); api.content.smelting.push(e); return e; };
  api.registerBlockEntity = (opts) => { checkPermission(m, 'content'); const e = registerBlockEntity(m, opts); api.content.blockEntities.push(e); return e; };
  api.registerLoot = (opts) => { checkPermission(m, 'content'); const e = registerLoot(m, opts); api.content.loot.push(e); return e; };
  api.registerDispenserBehavior = (opts) => { checkPermission(m, 'content'); const e = registerDispenserBehavior(m, opts); api.content.dispensers.push(e); return e; };
  api.registerCreativeItem = (opts) => { checkPermission(m, 'content'); const e = registerCreativeItem(m, opts); api.content.creative.push(e); return e; };

  // Cross-mod services: provide one, or call another mod's.
  api.provide = (name, impl) => provideService(m.id, name, impl);
  api.service = (name) => getService(name);
  api.services = () => listServices();

  api.on = (name, fn) => bus.on(name, fn);
  api.off = (name, fn) => bus.off(name, fn);

  api.data = {
    get(key, fallback = null) {
      checkPermission(m, 'storage');
      const d = dataOf(m.id);
      return Object.prototype.hasOwnProperty.call(d, key) ? d[key] : fallback;
    },
    set(key, value) {
      checkPermission(m, 'storage');
      const d = dataOf(m.id);
      if (value === undefined) delete d[key]; else d[key] = value;
      saveData(m.id);
      return true;
    },
    delete(key) {
      checkPermission(m, 'storage');
      const d = dataOf(m.id);
      if (!Object.prototype.hasOwnProperty.call(d, key)) return false;
      delete d[key];
      saveData(m.id);
      return true;
    },
    keys() {
      checkPermission(m, 'storage');
      return Object.keys(dataOf(m.id));
    },
    flush() { checkPermission(m, 'storage'); return saveData(m.id); },
  };

  api.command = (name, fn) => {
    checkPermission(m, 'commands');
    if (typeof name !== 'string' || !NAME_RE.test(name)) throw new Error('Bad command name "' + name + '"');
    if (typeof fn !== 'function') throw new Error('api.command needs a function');
    commands.set(name, { modId: m.id, fn });
    return () => { if (commands.get(name) && commands.get(name).modId === m.id) commands.delete(name); };
  };

  // Permission wrappers. Only the calls that already exist on the api are
  // wrapped, so the api keeps working on a bare object (tests, early boot).
  for (const [name, perm] of [['world', 'world'], ['player', 'player'], ['chat', 'chat']]) {
    const orig = api[name];
    if (typeof orig !== 'function') continue;
    api[name] = (...args) => { checkPermission(m, perm); return orig.apply(api, args); };
  }
  return api;
}

// ---------------------------------------------------------------- dispatch
//
// The game calls these from the singleplayer server: it owns the world, the
// tick loop and the block break path. They run the blocks a mod registered at
// the moment the game needs them, and never throw into the game loop.

// The mod-qualified name (mod:id) of a registered block or item id, or null.
export function modQualifiedName(id) {
  const n = id | 0;
  const hit = registry.blocks.find((b) => b.id === n) || registry.items.find((i) => i.id === n);
  return hit ? hit.qualified : null;
}

// The block entity registration for a block id, or null.
export function modBlockEntityFor(blockId) {
  const id = blockId | 0;
  return registry.blockEntities.find((b) => b.blockId === id) || null;
}

// The loot rule for a block id, or null (a mod may override a vanilla block).
export function modLootFor(blockId) {
  const id = blockId | 0;
  return registry.loot.find((l) => l.blockId === id) || null;
}

// A block entity lives in the owning mod's save data under "be:<x>,<y>,<z>",
// so it is saved and reloaded with that mod and can never collide.
const BE_PREFIX = 'be:';
const beKey = (x, y, z) => BE_PREFIX + (x | 0) + ',' + (y | 0) + ',' + (z | 0);

// Create the block entity for a placed mod block. Called by the server when a
// block of that id appears (place, setblock, fill, world load).
export function spawnModBlockEntity(world, x, y, z, blockId) {
  const reg = modBlockEntityFor(blockId);
  if (!reg) return null;
  const d = dataOf(reg.modId);
  const key = beKey(x, y, z);
  let rec = d[key];
  if (!rec) {
    rec = { blockId: blockId | 0, data: {} };
    d[key] = rec;
  }
  const be = { x: x | 0, y: y | 0, z: z | 0, blockId: blockId | 0, data: rec.data, name: reg.name };
  try { if (typeof reg.onCreate === 'function') reg.onCreate(be); } catch (e) { logModError(reg.modId, 'block entity create', e); }
  saveData(reg.modId);
  return be;
}

// Destroy the block entity at a position (block broken, replaced, unloaded).
export function removeModBlockEntity(world, x, y, z) {
  const key = beKey(x, y, z);
  let found = null;
  for (const reg of registry.blockEntities) {
    const d = dataOf(reg.modId);
    if (!d[key]) continue;
    found = reg;
    const be = { x: x | 0, y: y | 0, z: z | 0, blockId: d[key].blockId | 0, data: d[key].data || {} };
    try { if (typeof reg.onDestroy === 'function') reg.onDestroy(be); } catch (e) { logModError(reg.modId, 'block entity destroy', e); }
    delete d[key];
    saveData(reg.modId);
    break;
  }
  return !!found;
}

// Read the mod block entity data at one cell as a plain object (a deep copy,
// so a caller cannot edit the mod's saved state by accident).
export function modBlockEntityData(world, x, y, z) {
  const key = beKey(x, y, z);
  for (const reg of registry.blockEntities) {
    let d;
    try { d = dataOf(reg.modId); } catch (e) { continue; }
    const rec = d[key];
    if (!rec) continue;
    let copy;
    try { copy = JSON.parse(JSON.stringify(rec.data || {})); } catch (e) { copy = {}; }
    return { blockId: rec.blockId | 0, modId: reg.modId, data: copy };
  }
  return null;
}

// Merge data into an existing mod block entity (a schematic paste, an undo).
// Unknown keys are kept; the mod owns what it reads. Returns true when the
// cell holds a mod block entity.
export function setModBlockEntityData(world, x, y, z, data) {
  if (!data || typeof data !== 'object') return false;
  const key = beKey(x, y, z);
  for (const reg of registry.blockEntities) {
    let d;
    try { d = dataOf(reg.modId); } catch (e) { continue; }
    const rec = d[key];
    if (!rec) continue;
    rec.data = { ...(rec.data || {}), ...data };
    try { saveData(reg.modId); } catch (e) { logModError(reg.modId, 'block entity data', e); }
    return true;
  }
  return false;
}

// Tick every registered block entity once. The server calls this in its tick.
export function tickModBlockEntities() {
  for (const reg of registry.blockEntities) {
    if (typeof reg.onTick !== 'function') continue;
    let d;
    try { d = dataOf(reg.modId); } catch (e) { continue; }
    for (const key of Object.keys(d)) {
      if (!key.startsWith(BE_PREFIX)) continue;
      const rec = d[key];
      if (!rec || (rec.blockId | 0) !== reg.blockId) continue;
      const p = key.slice(BE_PREFIX.length).split(',');
      const be = { x: +p[0], y: +p[1], z: +p[2], blockId: reg.blockId, data: rec.data || {}, name: reg.name };
      try { reg.onTick(be); } catch (e) { logModError(reg.modId, 'block entity tick', e); }
    }
  }
}

// Run a mod's loot rule for a block. Returns an array of drops or null when no
// mod rule owns this block. `ctx` is { x, y, z, blockId, meta, tool }.
export function modLootDrops(blockId, ctx = {}) {
  const reg = modLootFor(blockId);
  if (!reg) return null;
  try {
    const out = reg.fn({ blockId: blockId | 0, ...ctx });
    if (!Array.isArray(out)) return [];
    return out.filter((d) => d && Number.isFinite(d.id)).map((d) => ({
      id: d.id | 0,
      count: Math.max(1, d.count | 0),
      damage: d.damage | 0,
    }));
  } catch (e) {
    logModError(reg.modId, 'loot rule', e);
    return [];
  }
}

// ---------------------------------------------------------------- reset

// Drop every registry entry, event listener, command and data object.
export function clearModState() {
  resetRegistry();
  buses.clear();
  commands.clear();
  dataByMod.clear();
  services.clear();
  dataHost = null;
}

export default {
  MOD_API_VERSION, MOD_BLOCK_BASE, MOD_ITEM_BASE, PERMISSIONS, registry,
  validateApiManifest, attachContentApi, registerBlock, registerItem, registerRecipe, registerSmelting,
  registerBlockEntity, registerLoot, registerDispenserBehavior, modDispenserFor, runModDispenser,
  registerCreativeItem, modCreativeEntries, provideService, getService, listServices, clearServices,
  modContent, modSmeltingFor, modPlacementOf, emitModEvent, setDataHost, clearModState,
};
