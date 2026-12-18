// Vanilla item data for this engine's item stacks.
//
// Stack shape in this engine: { id: <1.8 numeric id>, count, damage, nbt }.
// `nbt` is a plain object (the protocol layer already simplified it) with item
// tag fields such as ench, display, CustomPotionEffects, BlockEntityTag,
// Fireworks and AttributeModifiers.
//
// On disk we write the 26.3 item shape (id + count + components) and also the
// older 1.20.4 fields (Count + tag) from the same data:
//
//   { id: 'minecraft:oak_planks', count: Int, components: {...},
//     Count: Byte, Slot?: Byte, tag: {...} }
//
// A 26.3 reader uses `components` and needs no datafixer. A 1.20.4 reader uses
// `tag`. Both are written from the same tag object, so the two never disagree.
// The reader takes `tag` when it is present and `components` when it is not.
//
// Every field of nbt is written; fields the reader does not know are passed
// through (number -> Int, string -> string, boolean -> Byte(0/1), array ->
// list, object -> compound), so no data is dropped silently. Tag keys with no
// component of their own (HideFlags, and any key this file does not name) go
// into `minecraft:custom_data`, which vanilla keeps untouched.
//
// Normalisation (exported as canonItemNbt) so a reload gives a comparable
// object:
//   - booleans become 0/1 and BigInts inside the safe range become numbers
//     (NBT has no boolean, and Long is read back as a number when it fits)
//   - `Enchantments` is derived from `ench` for modern readers and dropped on
//     read, since `ench` already holds the same data
//   - `fb_id` (numeric fallback id) is dropped on read
//   - a shulker's BlockEntityTag carries `id: minecraft:shulker_box`
//   - a plain custom name comes back as a JSON text component (that is the
//     only form vanilla keeps); a name that already is JSON is unchanged
import {
  Byte, Short, Int, Float, Double, Long, ByteArray, IntArray, LongArray,
  ListTag, TAG, writeNbt, readNbt,
} from './nbt.js';

const WRAPPER_NAMES = new Set(['Byte', 'Short', 'Int', 'Long', 'Float', 'Double', 'ByteArray', 'IntArray', 'LongArray', 'ListTag']);
const isWrapper = (v) => !!(v && typeof v === 'object' && WRAPPER_NAMES.has(v.constructor && v.constructor.name));

// NBT has no boolean; 1.8/26.x item tags use Byte for flags.
function toTagValue(v) {
  if (v === null || v === undefined) return null;
  if (isWrapper(v)) return v;
  if (typeof v === 'boolean') return new Byte(v ? 1 : 0);
  if (typeof v === 'bigint') return new Long(v);
  if (typeof v === 'number') return Number.isInteger(v) ? new Int(v) : new Float(v);
  if (typeof v === 'string') return v;
  if (Array.isArray(v)) {
    const items = [];
    for (const x of v) { const t = toTagValue(x); if (t !== null) items.push(t); }
    if (!items.length) return new ListTag(TAG.COMPOUND, []);
    return items;
  }
  if (typeof v === 'object') {
    const out = {};
    for (const [k, val] of Object.entries(v)) {
      const t = toTagValue(val);
      if (t !== null) out[k] = t;
    }
    return out;
  }
  return null;
}

// NBT wrappers carry their value in `.value`; tag builders use them, so every
// reader here goes through this first.
const unwrap = (v) => (v && typeof v === 'object' && 'value' in v ? v.value : v);
function intOr(v, d) { const n = Number(unwrap(v)); return Number.isFinite(n) ? Math.trunc(n) : d; }

// ---- 26.3 item components ---------------------------------------------------
// Numeric ids this engine keeps in its tag are not names, so the tables below
// turn them into the names a vanilla client needs.
const ENCH_NAMES = {
  0: 'protection', 1: 'fire_protection', 2: 'feather_falling', 3: 'blast_protection',
  4: 'projectile_protection', 5: 'respiration', 6: 'aqua_affinity', 7: 'thorns',
  8: 'depth_strider', 9: 'frost_walker', 10: 'binding_curse', 11: 'soul_speed',
  12: 'swift_sneak', 16: 'sharpness', 17: 'smite', 18: 'bane_of_arthropods',
  19: 'knockback', 20: 'fire_aspect', 21: 'looting', 22: 'sweeping_edge',
  32: 'efficiency', 33: 'silk_touch', 34: 'unbreaking', 35: 'fortune', 48: 'power',
  49: 'punch', 50: 'flame', 51: 'infinity', 61: 'luck_of_the_sea', 62: 'lure',
  70: 'mending', 71: 'vanishing_curse',
};
const ENCH_IDS = Object.fromEntries(Object.entries(ENCH_NAMES).map(([k, v]) => [v, Number(k)]));
const EFFECT_NAMES = {
  1: 'speed', 2: 'slowness', 3: 'haste', 4: 'mining_fatigue', 5: 'strength',
  6: 'instant_health', 7: 'instant_damage', 8: 'jump_boost', 9: 'nausea',
  10: 'regeneration', 11: 'resistance', 12: 'fire_resistance', 13: 'water_breathing',
  14: 'invisibility', 15: 'blindness', 16: 'night_vision', 17: 'hunger', 18: 'weakness',
  19: 'poison', 20: 'wither', 21: 'health_boost', 22: 'absorption', 23: 'saturation',
  24: 'glowing', 25: 'levitation', 26: 'luck', 27: 'unluck',
  28: 'slow_falling', 29: 'conduit_power', 30: 'dolphins_grace',
  31: 'infested', 32: 'oozing', 33: 'weaving', 34: 'wind_charged',
};
const EFFECT_IDS = Object.fromEntries(Object.entries(EFFECT_NAMES).map(([k, v]) => [v, Number(k)]));
// Dye order used by Minecraft (0 = white). Team colours use another order.
const COLOR_NAMES = ['white', 'orange', 'magenta', 'light_blue', 'yellow', 'lime', 'pink',
  'gray', 'light_gray', 'cyan', 'purple', 'blue', 'brown', 'green', 'red', 'black'];
const SHAPE_NAMES = ['minecraft:small_ball', 'minecraft:large_ball', 'minecraft:star',
  'minecraft:creeper', 'minecraft:burst'];
const OPERATION_NAMES = ['add_value', 'add_multiplied_base', 'add_multiplied_total'];

const ns = (n) => { const s = String(unwrap(n) || ''); return s.includes(':') ? s : 'minecraft:' + s; };
const bare = (n) => String(unwrap(n) || '').replace(/^minecraft:/, '');
const colorName = (i) => COLOR_NAMES[intOr(i, 0) & 15] || 'white';
const colorIndex = (n) => { const i = COLOR_NAMES.indexOf(bare(n)); return i < 0 ? 0 : i; };

// A text component: keep JSON as it is, wrap a plain string.
function textComponent(s) {
  const t = s === undefined || s === null ? '' : String(s);
  const c = t.trim()[0];
  if (c === '{' || c === '[' || c === '"') return t;
  return JSON.stringify({ text: t });
}

// `levels` map of the enchantments component.
function levelsOf(list) {
  const out = {};
  for (const e of list || []) {
    if (!e || typeof e !== 'object') continue;
    const name = ENCH_NAMES[intOr(e.id, -1)];
    if (!name) continue; // unknown numeric id: the legacy tag keeps it
    out[ns(name)] = new Int(intOr(e.lvl ?? e.level, 1));
  }
  return out;
}

function containerComponent(list, opts) {
  const out = [];
  const arr = Array.isArray(list) ? list : [];
  for (let i = 0; i < arr.length; i++) {
    let it = arr[i];
    if (!it) continue;
    const slot = it.Slot !== undefined ? intOr(it.Slot, i) : i;
    // the source may be an engine stack or an item already in vanilla form
    if (isVanillaItemCompound(it)) it = itemFromNbt(it, opts) || it;
    if (isVanillaItemCompound(it)) { out.push({ slot: new Byte(slot & 255), item: { id: it.id, count: it.count || new Int(1) } }); continue; }
    const full = itemToNbt(it, { ...opts, slot: undefined });
    if (!full) continue;
    delete full.Slot; delete full.Count; delete full.tag;
    out.push({ slot: new Byte(slot & 255), item: full });
  }
  return out;
}

// Tag object -> components map (the 26.3 side).
function tagToComponents(tag, opts = {}) {
  const c = {};
  const custom = {};
  const used = new Set();
  const take = (k) => { used.add(k); return tag[k]; };
  if (tag.Damage !== undefined) c['minecraft:damage'] = new Int(intOr(take('Damage'), 0));
  if (tag.Unbreakable) { take('Unbreakable'); c['minecraft:unbreakable'] = {}; }
  if (Array.isArray(tag.ench) && tag.ench.length) {
    take('ench');
    c['minecraft:enchantments'] = { levels: levelsOf(tag.ench) };
  }
  if (Array.isArray(tag.StoredEnchantments) && tag.StoredEnchantments.length) {
    take('StoredEnchantments');
    c['minecraft:stored_enchantments'] = { levels: levelsOf(tag.StoredEnchantments) };
  }
  if (tag.display && typeof tag.display === 'object') {
    const d = take('display');
    const left = {};
    for (const [k, v] of Object.entries(d)) {
      if (k === 'Name') c['minecraft:custom_name'] = textComponent(v);
      else if (k === 'Lore' && Array.isArray(v)) c['minecraft:lore'] = v.map(textComponent);
      else if (k === 'color') c['minecraft:dyed_color'] = { rgb: new Int(intOr(v, 0) & 0xffffff) };
      else left[k] = v;
    }
    if (Object.keys(left).length) custom.display = left;
  }
  if (tag.Potion !== undefined || Array.isArray(tag.CustomPotionEffects) || tag.CustomPotionColor !== undefined) {
    const pc = {};
    if (tag.Potion !== undefined) pc.potion = ns(bare(take('Potion')));
    // the colour a lingering or custom potion tinted the bottle and the cloud
    if (tag.CustomPotionColor !== undefined) pc.custom_color = new Int(intOr(take('CustomPotionColor'), 0) & 0xffffff);
    if (Array.isArray(tag.CustomPotionEffects)) {
      const list = take('CustomPotionEffects');
      pc.custom_effects = list.map((e) => {
        const o = {
          amplifier: new Byte(intOr(e.Amplifier ?? e.amplifier, 0)),
          duration: new Int(intOr(e.Duration ?? e.duration, 0)),
          show_particles: new Byte(e.ShowParticles === undefined ? 1 : (e.ShowParticles ? 1 : 0)),
        };
        const name = EFFECT_NAMES[intOr(e.Id ?? e.id, -1)];
        if (name) o.id = ns(name);
        return o;
      });
    }
    c['minecraft:potion_contents'] = pc;
  }
  if (tag.title !== undefined || tag.author !== undefined || Array.isArray(tag.pages)) {
    const bc = { pages: [], generation: new Int(0), resolved: new Byte(1) };
    if (Array.isArray(tag.pages)) bc.pages = take('pages').map((p) => ({ raw: textComponent(p) }));
    if (tag.title !== undefined) bc.title = { raw: textComponent(take('title')) };
    if (tag.author !== undefined) bc.author = String(take('author'));
    c['minecraft:written_book_content'] = bc;
  }
  if (tag.BlockEntityTag && typeof tag.BlockEntityTag === 'object') {
    const be = take('BlockEntityTag');
    const left = { id: be.id };
    for (const [k, v] of Object.entries(be)) {
      if (k === 'Items' || k === 'Patterns' || k === 'Base' || k === 'id') continue;
      left[k] = v;
    }
    if (Array.isArray(be.Items)) c['minecraft:container'] = containerComponent(be.Items, opts);
    if (Array.isArray(be.Patterns)) {
      c['minecraft:banner_patterns'] = {
        patterns: be.Patterns.map((p) => ({
          pattern: ns(p.Pattern || p.pattern || 'base'),
          color: colorName(p.Color ?? p.color),
        })),
      };
      if (be.Base !== undefined) c['minecraft:base_color'] = colorName(be.Base);
    }
    if (Object.keys(left).length) custom.BlockEntityTag = left;
  }
  if (tag.Fireworks && typeof tag.Fireworks === 'object') {
    const fw = take('Fireworks');
    c['minecraft:fireworks'] = {
      flight_duration: new Byte(intOr(fw.Flight ?? fw.flight, 1)),
      explosions: (fw.Explosions || fw.explosions || []).map((ex) => ({
        shape: SHAPE_NAMES[intOr(ex.Type ?? ex.type, 0)] || SHAPE_NAMES[0],
        colors: intList(ex.Colors || ex.colors).map((v) => new Int(v)),
        fade_colors: intList(ex.FadeColors || ex.fadeColors).map((v) => new Int(v)),
        has_trail: new Byte(ex.Trail || ex.trail ? 1 : 0),
        has_twinkle: new Byte(ex.Flicker || ex.flicker ? 1 : 0),
      })),
    };
  }
  if (Array.isArray(tag.AttributeModifiers) && tag.AttributeModifiers.length) {
    const list = take('AttributeModifiers');
    c['minecraft:attribute_modifiers'] = {
      modifiers: list.map((a) => ({
        type: ns(a.AttributeName || a.name || 'generic.movement_speed'),
        id: ns(a.Name || 'modifier'),
        amount: new Double(Number(unwrap(a.Amount ?? a.amount) ?? 0)),
        operation: OPERATION_NAMES[intOr(a.Operation ?? a.operation, 0)] || OPERATION_NAMES[0],
        slot: String(a.Slot || a.slot || 'mainhand'),
      })),
    };
  }
  // everything else is kept, not dropped
  for (const [k, v] of Object.entries(tag)) {
    if (used.has(k) || k === 'Enchantments' || k === 'HideFlags') { if (k === 'HideFlags') custom.HideFlags = v; continue; }
    custom[k] = v;
  }
  if (Object.keys(custom).length) c['minecraft:custom_data'] = custom;
  return c;
}

// Components map -> tag object (the way back).
function componentsToTag(comp, opts = {}) {
  const out = {};
  const g = (name) => comp['minecraft:' + name];
  const known = new Set(['damage', 'unbreakable', 'enchantments', 'stored_enchantments',
    'custom_name', 'lore', 'dyed_color', 'potion_contents', 'written_book_content',
    'container', 'banner_patterns', 'base_color', 'fireworks', 'attribute_modifiers',
    'custom_data']);
  const levelsToEnch = (levels) => {
    const list = [];
    for (const [name, lvl] of Object.entries(levels || {})) {
      const id = ENCH_IDS[bare(name)];
      if (id === undefined) continue;
      list.push({ id, lvl: intOr(lvl, 1) });
    }
    return list;
  };
  if (g('damage') !== undefined) out.Damage = intOr(g('damage'), 0);
  if (g('unbreakable') !== undefined) out.Unbreakable = 1;
  if (g('enchantments')) {
    const e = levelsToEnch(g('enchantments').levels);
    if (e.length) out.ench = e;
  }
  if (g('stored_enchantments')) {
    const e = levelsToEnch(g('stored_enchantments').levels);
    if (e.length) out.StoredEnchantments = e;
  }
  const display = {};
  if (g('custom_name') !== undefined) display.Name = String(g('custom_name'));
  if (Array.isArray(g('lore'))) display.Lore = g('lore').map((l) => String(l));
  if (g('dyed_color') !== undefined) {
    const d = g('dyed_color');
    display.color = intOr(d && d.rgb !== undefined ? d.rgb : d, 0);
  }
  if (Object.keys(display).length) out.display = display;
  if (g('potion_contents')) {
    const pc = g('potion_contents');
    if (pc.potion) out.Potion = ns(bare(pc.potion));
    if (pc.custom_color !== undefined) out.CustomPotionColor = intOr(pc.custom_color, 0) & 0xffffff;
    if (Array.isArray(pc.custom_effects)) {
      out.CustomPotionEffects = pc.custom_effects.map((e) => ({
        Id: e.id !== undefined ? (EFFECT_IDS[bare(e.id)] ?? 0) : 0,
        Amplifier: intOr(e.amplifier, 0),
        Duration: intOr(e.duration, 0),
        ShowParticles: e.show_particles === undefined ? 1 : (e.show_particles ? 1 : 0),
      }));
    }
  }
  if (g('written_book_content')) {
    const b = g('written_book_content');
    if (Array.isArray(b.pages)) out.pages = b.pages.map((p) => String(p && p.raw !== undefined ? p.raw : p));
    if (b.title && b.title.raw !== undefined) out.title = String(b.title.raw);
    if (b.author !== undefined) out.author = String(b.author);
  }
  if (Array.isArray(g('container'))) {
    const items = [];
    for (const e of g('container')) {
      if (!e || !e.item) continue;
      const it = itemFromNbt({ ...e.item, Slot: e.slot }, opts);
      if (it) { delete it.Slot; items.push(it); }
      else items.push({ ...e.item, Slot: intOr(e.slot, 0) });
    }
    out.BlockEntityTag = { Items: items };
  }
  if (g('banner_patterns') || g('base_color') !== undefined) {
    const be = out.BlockEntityTag || {};
    const bp = g('banner_patterns');
    if (bp && Array.isArray(bp.patterns)) {
      be.Patterns = bp.patterns.map((p) => ({ Pattern: bare(p.pattern), Color: colorIndex(p.color) }));
    }
    if (g('base_color') !== undefined) be.Base = colorIndex(g('base_color'));
    out.BlockEntityTag = be;
  }
  if (g('fireworks')) {
    const fw = g('fireworks');
    out.Fireworks = {
      Flight: intOr(fw.flight_duration, 1),
      Explosions: (fw.explosions || []).map((ex) => ({
        Type: Math.max(0, SHAPE_NAMES.indexOf(String(ex.shape))),
        Colors: intList(ex.colors),
        FadeColors: intList(ex.fade_colors),
        Trail: ex.has_trail ? 1 : 0,
        Flicker: ex.has_twinkle ? 1 : 0,
      })),
    };
  }
  if (g('attribute_modifiers') && Array.isArray(g('attribute_modifiers').modifiers)) {
    out.AttributeModifiers = g('attribute_modifiers').modifiers.map((m) => ({
      AttributeName: ns(m.type),
      Name: bare(m.id),
      Amount: Number(unwrap(m.amount)) || 0,
      Operation: Math.max(0, OPERATION_NAMES.indexOf(String(m.operation))),
      Slot: String(m.slot || 'mainhand'),
    }));
  }
  // custom_data rides back into the tag; display leftovers join the display tag
  const cd = g('custom_data');
  if (cd && typeof cd === 'object') {
    for (const [k, v] of Object.entries(cd)) {
      if (k === 'display' && v && typeof v === 'object') {
        out.display = { ...(out.display || {}), ...v };
      } else if (k === 'BlockEntityTag' && v && typeof v === 'object') {
        out.BlockEntityTag = { ...(out.BlockEntityTag || {}), ...v };
      } else out[k] = v;
    }
  }
  // components this file does not name are kept whole, so a second write puts
  // them back under their own name
  const rest = {};
  for (const [k, v] of Object.entries(comp || {})) {
    if (!k.startsWith('minecraft:')) { rest[k] = v; continue; }
    if (!known.has(k.slice('minecraft:'.length))) rest[k] = v;
  }
  if (Object.keys(rest).length) out.__components = rest;
  return out;
}

// Public: components map for a tag object (used by the writers and tests).
export function itemComponents(nbt) {
  return tagToComponents(nbt && typeof nbt === 'object' ? nbt : {});
}

// Long -> number when it fits, so a reload compares equal to the source object.
function fromTagValue(v) {
  if (ArrayBuffer.isView(v)) return Array.from(v, (x) => (typeof x === 'bigint' ? Number(x) : x));
  if (v instanceof Long) {
    const b = v.value;
    return (b <= 9007199254740991n && b >= -9007199254740991n) ? Number(b) : b;
  }
  if (v instanceof ByteArray || v instanceof IntArray || v instanceof LongArray) {
    return v instanceof LongArray ? Array.from(v.value, (x) => Number(x)) : Array.from(v.value);
  }
  if (v instanceof Byte || v instanceof Short || v instanceof Int || v instanceof Float || v instanceof Double) return v.value;
  if (v instanceof ListTag) return v.value.map(fromTagValue);
  if (Array.isArray(v)) return v.map(fromTagValue);
  if (v && typeof v === 'object') {
    const out = {};
    for (const [k, val] of Object.entries(v)) out[k] = fromTagValue(val);
    return out;
  }
  return v;
}

// Public: the comparable form of an item tag (see the header note).
export function canonItemNbt(nbt) {
  const out = {};
  for (const [k, v] of Object.entries(nbt || {})) {
    if (k === 'Enchantments' || k === 'fb_id') continue;
    if (v && typeof v === 'boolean') { out[k] = v ? 1 : 0; continue; }
    if (typeof v === 'bigint') { out[k] = (v <= 9007199254740991n && v >= -9007199254740991n) ? Number(v) : v; continue; }
    if (Array.isArray(v)) { out[k] = v.map((x) => (x && typeof x === 'object' && !Array.isArray(x) ? canonItemNbt(x) : (typeof x === 'boolean' ? (x ? 1 : 0) : x))); continue; }
    if (v && typeof v === 'object') { out[k] = canonItemNbt(v); continue; }
    out[k] = v;
  }
  if (out.BlockEntityTag && typeof out.BlockEntityTag === 'object' && !out.BlockEntityTag.id) {
    out.BlockEntityTag.id = 'minecraft:shulker_box';
  }
  return out;
}

// ---- tag fields -----------------------------------------------------------

function enchantList(list, modern) {
  const out = [];
  for (const e of list || []) {
    if (!e || typeof e !== 'object') continue;
    out.push({
      id: modern ? new Int(intOr(e.id, 0)) : new Short(intOr(e.id, 0)),
      lvl: new Short(intOr(e.lvl ?? e.level, 1)),
    });
  }
  return out;
}

function displayTag(d) {
  const out = {};
  if (d.Name !== undefined && d.Name !== null) out.Name = String(d.Name);
  if (Array.isArray(d.Lore)) out.Lore = d.Lore.map((l) => String(l));
  if (d.color !== undefined && d.color !== null) out.color = new Int(intOr(d.color, 0));
  // anything else in display (LocName and friends) rides through
  for (const [k, v] of Object.entries(d)) {
    if (k === 'Name' || k === 'Lore' || k === 'color') continue;
    const t = toTagValue(v);
    if (t !== null) out[k] = t;
  }
  return out;
}

function potionEffectsTag(list) {
  const out = [];
  for (const e of list || []) {
    if (!e || typeof e !== 'object') continue;
    out.push({
      Id: new Byte(intOr(e.Id ?? e.id, 0)),
      Amplifier: new Byte(intOr(e.Amplifier ?? e.amplifier, 0)),
      Duration: new Int(intOr(e.Duration ?? e.duration, 0)),
      ShowParticles: new Byte(e.ShowParticles === undefined ? 1 : (e.ShowParticles ? 1 : 0)),
    });
  }
  return out;
}

function attributesTag(list) {
  const out = [];
  for (const a of list || []) {
    if (!a || typeof a !== 'object') continue;
    const e = {
      AttributeName: String(a.AttributeName || a.name || 'minecraft:generic.movement_speed'),
      Name: String(a.Name || a.name || 'modifier'),
      Amount: new Double(Number(a.Amount ?? a.amount ?? 0)),
      Operation: new Int(intOr(a.Operation ?? a.operation, 0)),
    };
    const uuid = a.UUID || a.uuid;
    if (uuid) e.UUID = new IntArray(Array.from(uuid, (x) => intOr(x, 0)));
    e.Slot = String(a.Slot || a.slot || 'mainhand');
    out.push(e);
  }
  return out;
}

// An int list may arrive plain, as a typed array or as an NBT wrapper.
function intList(v) {
  if (!v) return [];
  if (ArrayBuffer.isView(v)) return Array.from(v, (c) => intOr(c, 0));
  if (Array.isArray(v)) return v.map((c) => intOr(c, 0));
  if (v.value && ArrayBuffer.isView(v.value)) return Array.from(v.value, (c) => intOr(c, 0));
  return [];
}

function fireworksTag(fw) {
  const out = {};
  out.Flight = new Byte(intOr(fw.Flight ?? fw.flight, 1));
  const explosions = [];
  for (const ex of fw.Explosions || fw.explosions || []) {
    if (!ex || typeof ex !== 'object') continue;
    const e = {
      Type: new Byte(intOr(ex.Type ?? ex.type, 0)),
      Colors: new IntArray(intList(ex.Colors || ex.colors)),
    };
    const fade = ex.FadeColors || ex.fadeColors;
    if (fade) e.FadeColors = new IntArray(intList(fade));
    e.Trail = new Byte(ex.Trail || ex.trail ? 1 : 0);
    e.Flicker = new Byte(ex.Flicker || ex.flicker ? 1 : 0);
    explosions.push(e);
  }
  out.Explosions = explosions;
  return out;
}

// BlockEntityTag (shulker contents, banner patterns, ...) with nested items.
function blockEntityTag(be, opts) {
  const out = {};
  for (const [k, v] of Object.entries(be)) {
    if (k === 'Items') continue;
    const t = toTagValue(v);
    if (t !== null) out[k] = t;
  }
  if (Array.isArray(be.Items)) out.Items = containerItems(be.Items, opts);
  else if (be.Items) { const t = toTagValue(be.Items); if (t !== null) out.Items = t; }
  if (!out.id) out.id = 'minecraft:shulker_box';
  return out;
}

// Nested slot list. Entries may be engine stacks ({id: 264, count, nbt}) or
// already-written vanilla compounds ({id: 'minecraft:x', Count: Byte}); both
// are accepted so a loaded shulker tag passes through unchanged.
function containerItems(list, opts) {
  const out = [];
  for (let i = 0; i < list.length; i++) {
    const item = list[i];
    if (!item) continue;
    if (isVanillaItemCompound(item)) {
      // Plain input ({Count: 3}) gets typed wrappers; Count and Slot are Byte
      // in vanilla, so they are set by hand instead of by inference.
      const copy = {};
      for (const [k, v] of Object.entries(item)) {
        if (k === 'Count' || k === 'Slot') continue;
        const t = toTagValue(v);
        if (t !== null) copy[k] = t;
      }
      copy.Count = new Byte(intOr(item.Count, 1));
      copy.Slot = item.Slot === undefined ? new Byte(i & 127) : new Byte(intOr(item.Slot, i));
      out.push(copy);
      continue;
    }
    if (!item.nbt && !item.id) continue;
    const c = itemToNbt(item, { ...opts, slot: item.Slot !== undefined ? item.Slot : i });
    if (c) out.push(c);
  }
  return out;
}

function isVanillaItemCompound(v) {
  // A vanilla item (1.20.4 or 26.3) has a string id; an engine stack has a number.
  return !!(v && typeof v === 'object' && typeof v.id === 'string');
}

// ---- public API -----------------------------------------------------------

// One stack -> vanilla item compound. `opts.slot` adds Slot (or item.Slot).
export function itemToNbt(item, opts = {}) {
  if (!item) return null;
  const nameById = opts.nameForId || (() => null);
  const idForName = opts.idForName || (() => null);
  const slot = opts.slot !== undefined ? opts.slot : item.Slot;
  const known = new Set(['Damage', 'Unbreakable', 'HideFlags', 'display', 'ench', 'Enchantments', 'StoredEnchantments', 'Potion', 'CustomPotionEffects', 'title', 'author', 'pages', 'BlockEntityTag', 'Fireworks', 'FireworkItem', 'AttributeModifiers']);
  let name = nameById(item.id);
  let fbId = null;
  if (!name || idForName(name) !== (item.id | 0)) {
    // keep the numeric id so a reload does not lose an item the registry misses
    fbId = item.id | 0;
    if (!name) name = 'minecraft:unknown_' + (item.id | 0);
  }
  const n = Math.max(1, Math.min(127, item.count | 0 || 1));
  const out = {
    id: String(name),
    count: new Int(n), // 26.3
    Count: new Byte(n), // 1.20.4
  };
  if (slot !== undefined && slot !== null) out.Slot = new Byte(intOr(slot, 0) & 127);
  const src = item.nbt || {};
  const tag = {};
  if (src.Damage !== undefined || (item.damage | 0) > 0) tag.Damage = new Int(intOr(src.Damage ?? item.damage, 0));
  if (src.Unbreakable) tag.Unbreakable = new Byte(1);
  if (src.HideFlags !== undefined) tag.HideFlags = new Int(intOr(src.HideFlags, 0));
  if (src.display && typeof src.display === 'object') tag.display = displayTag(src.display);
  if (Array.isArray(src.ench)) {
    tag.ench = enchantList(src.ench, false);
    tag.Enchantments = enchantList(src.ench, true); // modern spelling, same numbers
  }
  if (Array.isArray(src.StoredEnchantments)) tag.StoredEnchantments = enchantList(src.StoredEnchantments, true);
  if (src.Potion !== undefined) tag.Potion = String(src.Potion);
  if (Array.isArray(src.CustomPotionEffects)) tag.CustomPotionEffects = potionEffectsTag(src.CustomPotionEffects);
  for (const k of ['title', 'author']) if (src[k] !== undefined) tag[k] = String(src[k]);
  if (Array.isArray(src.pages)) tag.pages = src.pages.map((p) => String(p));
  if (src.BlockEntityTag && typeof src.BlockEntityTag === 'object') tag.BlockEntityTag = blockEntityTag(src.BlockEntityTag, opts);
  if (src.Fireworks && typeof src.Fireworks === 'object') tag.Fireworks = fireworksTag(src.Fireworks);
  if (src.FireworkItem !== undefined) tag.FireworkItem = new Byte(src.FireworkItem ? 1 : 0);
  if (Array.isArray(src.AttributeModifiers)) tag.AttributeModifiers = attributesTag(src.AttributeModifiers);
  for (const [k, v] of Object.entries(src)) {
    if (known.has(k)) continue;
    const t = toTagValue(v);
    if (t !== null) tag[k] = t;
  }
  if (fbId !== null) tag.fb_id = new Int(fbId);
  if (Object.keys(tag).length) out.tag = tag;
  const components = tagToComponents(tag, opts);
  if (Object.keys(components).length) out.components = components;
  return out;
}

// Vanilla item compound -> this engine's stack.
export function itemFromNbt(compound, opts = {}) {
  if (!compound || typeof compound !== 'object') return null;
  const idForName = opts.idForName || (() => null);
  // Deep unwrap in one pass: plain() would turn a nested IntArray (already
  // unwrapped) into an object with numeric keys.
  const raw = fromTagValue(compound);
  let id = idForName(raw.id);
  const tagPlain = raw.tag && typeof raw.tag === 'object' ? fromTagValueShallow(raw.tag) : null;
  const compPlain = raw.components && typeof raw.components === 'object'
    ? componentsToTag(fromTagValueShallow(raw.components), opts) : null;
  const nbtRaw = tagPlain || compPlain;
  const fb = tagPlain && tagPlain.fb_id !== undefined ? tagPlain.fb_id
    : (compPlain && compPlain.fb_id !== undefined ? compPlain.fb_id : undefined);
  if ((id === null || id === undefined || id < 0) && fb !== undefined) id = fb | 0;
  if (id === null || id === undefined || id < 0) return null;
  const nbt = nbtRaw ? canonItemNbt(stripDerived(nbtRaw)) : null;
  const item = {
    id: id | 0,
    count: intOr(raw.count !== undefined ? raw.count : raw.Count, 1) || 1,
    damage: nbt && nbt.Damage !== undefined ? intOr(nbt.Damage, 0) : 0,
    nbt,
  };
  if (raw.Slot !== undefined) item.Slot = intOr(raw.Slot, 0);
  return item;
}

// `plain` looks only one level deep; run the numeric fix-ups over the tag.
function fromTagValueShallow(tag) {
  return fromTagValue(tag);
}

function stripDerived(tag) {
  const out = { ...tag };
  // `Enchantments` is written from `ench`; drop it so the reload equals the source.
  if (Array.isArray(out.ench) && Array.isArray(out.Enchantments)) delete out.Enchantments;
  delete out.fb_id;
  // The writer always adds the shulker box id; the source may not have had one.
  if (out.BlockEntityTag && typeof out.BlockEntityTag === 'object') {
    const be = { ...out.BlockEntityTag };
    if (be.id === 'minecraft:shulker_box') delete be.id;
    out.BlockEntityTag = be;
  }
  return out;
}

// A slot list (chest 27, hopper 5, ...): nulls stay null, items keep Slot.
export function stackToNbt(list, opts = {}) {
  const out = [];
  const arr = Array.isArray(list) ? list : [];
  for (let i = 0; i < arr.length; i++) {
    const it = arr[i];
    if (!it) continue;
    const c = itemToNbt(it, { ...opts, slot: it.Slot !== undefined ? it.Slot : i });
    if (c) out.push(c);
  }
  return out;
}

export function stackFromNbt(list, opts = {}) {
  const size = opts.size | 0;
  const out = size > 0 ? new Array(size).fill(null) : [];
  const items = Array.isArray(list) ? list : [];
  for (const c of items) {
    const it = itemFromNbt(c, opts);
    if (!it) continue;
    const slot = it.Slot !== undefined ? it.Slot : out.length;
    delete it.Slot;
    if (size > 0) { if (slot >= 0 && slot < size) out[slot] = it; }
    else out[slot] = it;
  }
  return out;
}

// Re-export so callers do not need a second import to check bytes.
export { writeNbt, readNbt };
