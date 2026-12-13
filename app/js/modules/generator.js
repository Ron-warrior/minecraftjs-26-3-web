// Mod Generator: turns a plain description into a working mod pack.
//
// Local and offline. No network, no AI service, no key, no cost. This file is
// a small vocabulary plus a grammar over the modding API v1 (mod-api.js):
// blocks (colour, hardness, light, drops), items (jump and speed effects),
// shaped/shapeless recipes, block break/place events, chat commands and
// per-mod config values.
//
// generateMod(text) -> { ok, manifest, manifestJson, source, pixels, dataUrl,
//                        spec, unsupported, summary, notes }
// A description part that the grammar cannot express is listed in
// `unsupported` (the exact words) and the rest is still generated. The mod is
// never silently empty: when nothing is understood, generateMod throws.
//
// Pure: no DOM and no browser globals, so tests import it in plain Node. The
// PNG writer builds the texture bytes the API expects. The manifest is checked
// with the API's own validator before a result is returned, so the generator
// can never hand back a pack the installer will refuse.
import { validateApiManifest } from './mod-api.js';

// ---------------------------------------------------------------- vocabulary

// Colour words -> RGB. The texture shades these, so one word is enough.
export const COLOURS = {
  purple: [138, 43, 226], violet: [148, 0, 211], magenta: [199, 21, 133],
  pink: [255, 105, 180], red: [200, 40, 40], orange: [230, 126, 34],
  yellow: [240, 208, 64], lime: [140, 200, 60], green: [70, 160, 70],
  teal: [0, 150, 136], cyan: [60, 200, 220], blue: [60, 90, 220],
  white: [235, 235, 235], gray: [130, 130, 130], grey: [130, 130, 130],
  black: [40, 40, 40], brown: [130, 90, 50], gold: [240, 200, 60],
  golden: [240, 200, 60], silver: [190, 190, 200],
};

// Vanilla item/block ids a description may name (1.8.9 table, the same ids this
// build uses). "gold ingot" and "gold_ingot" both resolve.
export const VANILLA = {
  stone: 1, grass: 2, dirt: 3, cobblestone: 4, planks: 5, sand: 12, gravel: 13,
  log: 17, glass: 20, wool: 35, torch: 50, glowstone: 89, apple: 260, arrow: 262,
  coal: 263, diamond: 264, iron_ingot: 265, gold_ingot: 266, stick: 280,
  string: 287, feather: 288, gunpowder: 289, wheat: 296, bread: 297, flint: 318,
  bucket: 325, water_bucket: 326, lava_bucket: 327, redstone: 331, snowball: 332,
  leather: 334, brick: 336, clay_ball: 337, paper: 339, book: 340, slime_ball: 341,
  egg: 344, bone: 352, sugar: 353, rotten_flesh: 367, ender_pearl: 368,
  blaze_rod: 369, spider_eye: 375, emerald: 388, carrot: 391, potato: 392,
  nether_star: 399,
};

// id -> canonical name, for messages and the generated comment.
export const ITEM_NAMES = (() => {
  const out = {};
  for (const [name, id] of Object.entries(VANILLA)) if (!out[id]) out[id] = name;
  return out;
})();

const BLOCK_WORDS = ['block', 'cube'];
const ITEM_WORDS = ['gem', 'crystal', 'shard', 'ingot', 'item', 'orb', 'charm', 'amulet', 'ring', 'token', 'pearl'];
const LIGHT_WORDS = ['glow', 'glows', 'glowing', 'glowed', 'shines', 'shining', 'light', 'lights', 'lamp', 'bright', 'radiant', 'luminous'];
const HARD_WORDS = ['hard', 'harder', 'tough', 'sturdy', 'solid', 'durable'];
const SOFT_WORDS = ['soft', 'brittle', 'fragile', 'weak'];
const EVENT_BREAK = ['when broken', 'on break', 'when mined', 'on mine', 'when destroyed'];
const EVENT_PLACE = ['when placed', 'on place', 'when you place'];
const EFFECT_WORDS = ['jump', 'jumps', 'jumping', 'leap', 'leaps', 'higher', 'boost', 'speed', 'fast', 'faster', 'swift', 'quick'];
const CONFIG_WORDS = ['config', 'setting', 'settings', 'option', 'value'];

// Filler words that carry no meaning of their own. Verbs that a construct
// uses (gives, drops, breaks) are NOT here: a clause that says "gives you 5
// diamonds" must report that phrase, so the verb stays part of the leftover.
const STOP_WORDS = new Set([
  'a', 'an', 'the', 'one', 'some', 'of', 'and', 'then', 'it', 'its', 'that', 'which',
  'with', 'when', 'while', 'into', 'to', 'from', 'on', 'in', 'at', 'by', 'for', 'so',
  'makes', 'make', 'made', 'broken', 'mined', 'destroyed', 'placed', 'level',
  'is', 'are', 'you', 'your', 'my', 'me', 'us', 'any', 'all', 'this', 'holds',
  'should', 'would', 'will', 'can', 'could', 'must', 'may', 'might', 'please',
  'held', 'holding', 'hand', 'use', 'uses', 'used', 'called', 'named', 'it',
]);

const normalise = (s) => String(s == null ? '' : s).toLowerCase().replace(/[^a-z0-9_\- ]+/g, ' ').replace(/\s+/g, ' ').trim();
const has = (words, w) => words.includes(w);

// Resolve an item phrase like "gold ingot", "apples", "stone" to a vanilla id.
export function resolveItem(phrase) {
  let p = normalise(phrase)
    .replace(/\b(blocks?|items?|pieces?|x)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!p) return null;
  const underscored = p.replace(/ /g, '_');
  const tries = [p, underscored,
    underscored.replace(/ies$/, 'y'), underscored.replace(/es$/, ''), underscored.replace(/s$/, ''),
    p.replace(/ies$/, 'y'), p.replace(/es$/, ''), p.replace(/s$/, '')];
  for (const t of tries) {
    if (VANILLA[t]) return { id: VANILLA[t], name: t };
  }
  // Last word or two: "a shiny apple" -> "apple".
  const words = p.split(' ');
  for (let n = Math.min(2, words.length); n >= 1; n--) {
    for (let i = 0; i + n <= words.length; i++) {
      const t = words.slice(i, i + n).join('_');
      if (VANILLA[t]) return { id: VANILLA[t], name: t };
    }
  }
  return null;
}

export function colourOf(text) {
  const words = normalise(text).split(' ');
  for (const w of words) if (COLOURS[w]) return { name: w, rgb: COLOURS[w] };
  return null;
}

export function kindOf(text) {
  const words = normalise(text).split(' ');
  if (words.some((w) => has(BLOCK_WORDS, w))) return 'block';
  if (words.some((w) => has(ITEM_WORDS, w))) return 'item';
  return null;
}

// ---------------------------------------------------------------- parsing

// Split into clauses so an unsupported part can be named exactly.
export function splitClauses(text) {
  return String(text || '')
    .split(/[,.;!?]|\band\b|\bthen\b/i)
    .map((s) => s.trim())
    .filter(Boolean);
}

const RECIPE_SPLIT = /\s+(?:into|to|makes?|gives?|crafts?|creates?|becomes?)\s+/;

// One clause -> what it asks for. Every match in the clause is kept, so
// "a glowing purple block that drops apples" yields colour, light, kind and
// drops together. Returns null when the clause says nothing this knows.
export function parseClause(clause) {
  const c = normalise(clause);
  if (!c) return null;
  const words = c.split(' ');
  const out = { text: clause.trim(), features: [], residue: [] };

  // Word positions in the clause as written, so a part this grammar cannot
  // express is reported with its own words instead of being dropped.
  const raw = String(clause == null ? '' : clause);
  const toks = [...raw.matchAll(/[A-Za-z0-9_-]+/g)].map((m) => ({ w: m[0].toLowerCase(), at: m.index }));
  const used = new Array(toks.length).fill(false);
  const useWords = (pred) => { for (let i = 0; i < toks.length; i++) if (pred(toks[i].w)) used[i] = true; };
  const useText = (phrase) => {
    const p = String(phrase == null ? '' : phrase).toLowerCase();
    if (!p) return;
    const at = raw.toLowerCase().indexOf(p);
    if (at < 0) return;
    const end = at + p.length;
    for (let i = 0; i < toks.length; i++) if (toks[i].at >= at && toks[i].at < end) used[i] = true;
  };
  // Leftover = the runs of words no construct used. Filler words inside a run
  // stay with it, so "sets you on fire" comes back whole.
  const finish = () => {
    for (let i = 0; i < toks.length; i++) {
      if (used[i] || STOP_WORDS.has(toks[i].w) || /^-?\d+(?:\.\d+)?$/.test(toks[i].w)) continue;
      let end = i;
      for (let j = i; j < toks.length; j++) { if (used[j]) break; end = j; }
      const phrase = raw.slice(toks[i].at, toks[end].at + toks[end].w.length).replace(/\s+/g, ' ').trim();
      if (phrase) out.residue.push(phrase);
      i = end;
    }
    return out.features.length || out.residue.length ? out : null;
  };

  // recipe: "turns 4 stone into a gold ingot", "4 stone makes a gold ingot"
  if (RECIPE_SPLIT.test(c)) {
    const parts = c.replace(/^.*?\bturns?\b\s+/, '').split(RECIPE_SPLIT);
    if (parts.length >= 2) {
      const left = /(\d+)\s+(.+)$/.exec(parts[0]) || [null, '1', parts[0].replace(/^.*\bturns?\b\s+/, '')];
      const right = /(\d+)\s+(.+)$/.exec(parts[parts.length - 1]) || [null, '1', parts[parts.length - 1]];
      const ing = resolveItem(left[2]);
      const res = resolveItem(right[2]);
      if (ing && res) {
        out.features.push('recipe');
        out.recipe = {
          ingredient: ing,
          ingredientCount: Math.max(1, Math.min(9, parseInt(left[1] || '1', 10))),
          result: res,
          resultCount: Math.max(1, Math.min(64, parseInt(right[1] || '1', 10))),
        };
        used.fill(true); // a matched recipe accounts for the whole clause
        return finish();
      }
    }
  }

  // "crafted from 4 stone": the recipe makes this mod's own block or item.
  const cf = /\b(?:crafted|made|crafts?|built)\s+from\s+(?:(\d+)\s+)?(.+)$/.exec(c);
  if (cf) {
    const ing = resolveItem(cf[2]);
    if (ing) {
      out.features.push('recipe');
      const col = colourOf(c);
      if (col) { out.features.push('colour'); out.colour = col; }
      const kd = kindOf(c);
      if (kd) { out.features.push('kind'); out.kind = kd; }
      if (words.some((w) => LIGHT_WORDS.includes(w))) { out.features.push('light'); out.light = true; }
      out.recipe = {
        ingredient: ing,
        ingredientCount: Math.max(1, Math.min(9, parseInt(cf[1] || '1', 10))),
        result: null,
        resultCount: 1,
      };
      used.fill(true);
      return finish();
    }
  }

  // drops: "drops apples", "gives 3 apples when broken", "breaks into 2 diamonds"
  const dm = /(?:drops?|breaks?\s+into|gives?)\s+(?:(\d+)\s+)?(.+?)(?:\s+when\s+(?:broken|mined|destroyed))?$/.exec(c);
  if (dm) {
    const item = resolveItem(dm[2]);
    if (item) {
      out.features.push('drops');
      out.drops = { item, count: Math.max(1, Math.min(64, parseInt(dm[1] || '1', 10))) };
      useText(dm[0]);
    }
  }

  const evb = /when broken|on break|when mined|when destroyed/.exec(c);
  if (evb) { out.features.push('event:break'); useText(evb[0]); useWords((w) => w === 'broken' || w === 'mined' || w === 'destroyed'); }
  const evp = /when placed|on place/.exec(c);
  if (evp) { out.features.push('event:place'); useText(evp[0]); }

  // command: "command fireball", "a command called sparkle"
  const cm = /\bcommand\s+(?:called\s+|named\s+)?([a-z0-9_-]+)/.exec(c);
  if (cm && cm[1] !== 'that' && cm[1] !== 'which') {
    out.features.push('command');
    out.command = cm[1];
    useText(cm[0]);
    useWords((w) => w === 'command' || w === 'called' || w === 'named' || w === cm[1]);
  }

  // config: "config speed = 2", "setting power 3"
  const fm = /\b(?:config|setting|option|value)\s+([a-z0-9_-]+)(?:\s*(?:=|is|of)\s*|\s+)(-?\d+(?:\.\d+)?)/.exec(c);
  if (fm) {
    out.features.push('config');
    out.config = { key: fm[1], value: Number(fm[2]) };
    useText(fm[0]);
    useWords((w) => CONFIG_WORDS.includes(w) || w === fm[1]);
  } else if (words.some((w) => CONFIG_WORDS.includes(w)) && /-?\d/.test(c)) {
    const num = /(-?\d+(?:\.\d+)?)/.exec(c);
    const key = words.filter((w) => !CONFIG_WORDS.includes(w) && !/^-?\d/.test(w) && !STOP_WORDS.has(w))[0] || 'value';
    out.features.push('config');
    out.config = { key, value: Number(num[1]) };
  }

  const colour = colourOf(c);
  if (colour) { out.features.push('colour'); out.colour = colour; useText(colour.name); }
  if (words.some((w) => LIGHT_WORDS.includes(w))) { out.features.push('light'); out.light = true; useWords((w) => LIGHT_WORDS.includes(w)); }
  const lm = /light\s*level\s*(\d+)/.exec(c) || /(?:glow|light|shines?)\s*(\d+)/.exec(c);
  if (lm && !out.light) { out.features.push('light'); out.light = true; useText(lm[0]); }
  if (lm) out.lightLevel = Math.max(0, Math.min(15, parseInt(lm[1], 10)));
  if (words.some((w) => HARD_WORDS.includes(w))) { out.features.push('hardness'); out.hardness = 'hard'; useWords((w) => HARD_WORDS.includes(w)); }
  if (words.some((w) => SOFT_WORDS.includes(w))) { out.features.push('hardness'); out.hardness = 'soft'; useWords((w) => SOFT_WORDS.includes(w)); }
  if (words.some((w) => EFFECT_WORDS.includes(w))) {
    const jump = /\b(jump|jumps|jumping|leap|leaps|higher)\b/.test(c);
    out.features.push('effect');
    out.effect = { type: jump ? 'jump' : 'speed', jump };
    useWords((w) => EFFECT_WORDS.includes(w));
    // "when held" / "while you hold it" belongs to the effect.
    useWords((w) => w === 'held' || w === 'holding' || w === 'hold' || w === 'hand');
  }
  const k = kindOf(c);
  if (k) { out.features.push('kind'); out.kind = k; useWords((w) => BLOCK_WORDS.includes(w) || ITEM_WORDS.includes(w)); }
  return finish();
}

// Full description -> spec. `unsupported` names every clause that was dropped.
export function parseDescription(text) {
  const clauses = splitClauses(text);
  const spec = {
    text: String(text || '').trim(),
    kind: null, colour: null, light: 0, hardness: 1.5, drops: null,
    effect: null, recipe: null, events: [], command: null, config: null,
    unsupported: [],
    understood: false,
  };
  const seen = new Set();
  for (const clause of clauses) {
    const p = parseClause(clause);
    if (!p) { spec.unsupported.push(clause.trim()); continue; }
    // Every part of the clause the grammar could not express, verbatim.
    if (p.residue) for (const part of p.residue) if (part && !spec.unsupported.includes(part)) spec.unsupported.push(part);
    if (p.features.length) spec.understood = true;
    for (const f of p.features) {
      if (seen.has(f) && !/^(colour|light|hardness|effect)$/.test(f)) continue;
      seen.add(f);
      if (f === 'number') continue;
    }
    if (p.kind && !spec.kind) spec.kind = p.kind;
    if (p.colour) { spec.colour = p.colour; spec.kind = spec.kind || 'block'; }
    if (p.light) { spec.light = p.lightLevel != null ? p.lightLevel : 12; spec.kind = spec.kind || 'block'; }
    if (p.hardness) spec.hardness = p.hardness === 'hard' ? 5 : 0.4;
    if (p.drops) { spec.drops = p.drops; spec.kind = spec.kind || 'block'; }
    if (p.effect) { spec.effect = p.effect; spec.kind = spec.kind || 'item'; }
    if (p.recipe) { spec.recipe = p.recipe; }
    if (p.events) for (const e of p.events) if (!spec.events.includes(e)) spec.events.push(e);
    if (p.features.includes('event:break') && !spec.events.includes('break')) spec.events.push('break');
    if (p.features.includes('event:place') && !spec.events.includes('place')) spec.events.push('place');
    if (p.command && !spec.command) spec.command = p.command;
    if (p.config && !spec.config) spec.config = p.config;
  }
  // A drop or a colour alone still means a block.
  if (!spec.kind && (spec.drops || spec.colour)) spec.kind = 'block';
  if (!spec.kind && spec.effect) spec.kind = 'item';
  // "crafted from 4 stone" with no result given: it makes this mod's block/item.
  if (spec.recipe && !spec.recipe.result) {
    if (!spec.kind) spec.kind = 'block';
    spec.recipe.result = { id: null, name: 'this ' + spec.kind };
  }
  return spec;
}

// ---------------------------------------------------------------- name, id

const TITLE = (s) => String(s || '').replace(/(^|[\s_-])([a-z])/g, (m, a, b) => a + b.toUpperCase());

export function displayNameFor(spec) {
  const colour = spec.colour ? TITLE(spec.colour.name) : '';
  if (spec.kind === 'item') {
    const kind = spec.effect ? (spec.effect.type === 'jump' ? 'Jump Gem' : 'Speed Gem') : 'Gem';
    return (colour ? colour + ' ' : '') + kind;
  }
  if (spec.kind === 'block') {
    const light = spec.light > 0 ? 'Glow ' : '';
    return (colour ? colour + ' ' : '') + light + 'Block';
  }
  if (spec.recipe) return 'Recipe: ' + TITLE(ITEM_NAMES[spec.recipe.result.id] || 'result').replace(/_/g, ' ');
  return 'Generated Mod';
}

export function slugOf(name) {
  return String(name || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+/, '')
    .replace(/-+$/, '')
    .slice(0, 48) || 'generated-mod';
}

// ---------------------------------------------------------------- textures

function rng(seed) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}

const clamp = (v) => Math.max(0, Math.min(255, Math.round(v)));
const shade = (rgb, f) => [clamp(rgb[0] * f), clamp(rgb[1] * f), clamp(rgb[2] * f)];

// 16x16 block face: a base colour with a lit top-left edge, a dark bottom-right
// edge and a little deterministic noise, so it reads as a Minecraft block.
export function blockPixels(rgb, seed = 1) {
  const rand = rng(seed);
  const px = new Uint32Array(256);
  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 16; x++) {
      let f = 1;
      if (y < 2 || x < 2) f = 1.18;
      else if (y > 13 || x > 13) f = 0.72;
      else f = 0.94 + rand() * 0.12;
      const c = shade(rgb, f);
      px[y * 16 + x] = (255 << 24) | (c[2] << 16) | (c[1] << 8) | c[0];
    }
  }
  return px;
}

// 16x16 item: a gem shape (a rhombus with a bright facet), transparent outside.
export function gemPixels(rgb, seed = 2) {
  const rand = rng(seed);
  const px = new Uint32Array(256);
  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 16; x++) {
      const dx = Math.abs(x - 7.5), dy = Math.abs(y - 7.5);
      const inside = dx * 1.05 + dy * 0.95 <= 7.2;
      if (!inside) { px[y * 16 + x] = 0; continue; }
      let f = 0.85 + rand() * 0.1;
      if (x + y < 13) f = 1.25;
      else if (x + y > 20) f = 0.72;
      const c = shade(rgb, f);
      px[y * 16 + x] = (255 << 24) | (c[2] << 16) | (c[1] << 8) | c[0];
    }
  }
  return px;
}

// ---------------------------------------------------------------- PNG writer
// A real PNG: IHDR + one IDAT (stored deflate blocks) + IEND. No library, no
// network, works in Node and in the browser.

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(bytes, start = 0, end = bytes.length) {
  let c = 0xffffffff;
  for (let i = start; i < end; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function adler32(bytes) {
  let a = 1, b = 0;
  for (let i = 0; i < bytes.length; i++) { a = (a + bytes[i]) % 65521; b = (b + a) % 65521; }
  return ((b << 16) | a) >>> 0;
}

function chunk(type, data) {
  const out = new Uint8Array(12 + data.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  dv.setUint32(8 + data.length, crc32(out, 4, 8 + data.length));
  return out;
}

// RGBA pixels (0xAABBGGRR, as the block textures use) -> PNG bytes.
export function pixelsToPng(px, w = 16, h = 16) {
  const raw = new Uint8Array(h * (1 + w * 4));
  for (let y = 0; y < h; y++) {
    raw[y * (1 + w * 4)] = 0;
    for (let x = 0; x < w; x++) {
      const v = px[y * w + x] >>> 0;
      const a = (v >>> 24) & 0xff, b = (v >>> 16) & 0xff, g = (v >>> 8) & 0xff, r = v & 0xff;
      const o = y * (1 + w * 4) + 1 + x * 4;
      raw[o] = r; raw[o + 1] = g; raw[o + 2] = b; raw[o + 3] = a;
    }
  }
  // zlib wrapper, stored deflate blocks
  const blocks = Math.max(1, Math.ceil(raw.length / 65535));
  const z = new Uint8Array(2 + raw.length + blocks * 5 + 4);
  z[0] = 0x78; z[1] = 0x01;
  let p = 2, off = 0;
  for (let i = 0; i < blocks; i++) {
    const len = Math.min(65535, raw.length - off);
    z[p++] = i === blocks - 1 ? 1 : 0;
    z[p++] = len & 0xff; z[p++] = (len >>> 8) & 0xff;
    z[p++] = (~len) & 0xff; z[p++] = ((~len) >>> 8) & 0xff;
    z.set(raw.subarray(off, off + len), p);
    p += len; off += len;
  }
  const ad = adler32(raw);
  z[p++] = (ad >>> 24) & 0xff; z[p++] = (ad >>> 16) & 0xff; z[p++] = (ad >>> 8) & 0xff; z[p++] = ad & 0xff;

  const ihdr = new Uint8Array(13);
  const hv = new DataView(ihdr.buffer);
  hv.setUint32(0, w); hv.setUint32(4, h);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const parts = [
    Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', z.subarray(0, p)), chunk('IEND', new Uint8Array(0)),
  ];
  const total = parts.reduce((n, a) => n + a.length, 0);
  const out = new Uint8Array(total);
  let q = 0;
  for (const a of parts) { out.set(a, q); q += a.length; }
  return out;
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
export function toBase64(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i], b = i + 1 < bytes.length ? bytes[i + 1] : 0, c = i + 2 < bytes.length ? bytes[i + 2] : 0;
    out += B64[a >> 2] + B64[((a & 3) << 4) | (b >> 4)];
    out += i + 1 < bytes.length ? B64[((b & 15) << 2) | (c >> 6)] : '=';
    out += i + 2 < bytes.length ? B64[c & 63] : '=';
  }
  return out;
}

export function dataUrlFor(pixels) {
  return 'data:image/png;base64,' + toBase64(pixelsToPng(pixels));
}

// ---------------------------------------------------------------- manifest

export function buildManifest(spec, opts = {}) {
  const name = String(opts.name || displayNameFor(spec)).trim() || 'Generated Mod';
  const id = opts.id || slugOf(name);
  const perms = ['content'];
  if (spec.command) perms.push('commands', 'chat');
  if (spec.config) perms.push('storage');
  if (spec.kind === 'item' && spec.effect && !perms.includes('storage')) perms.push('storage');
  // An effect reads and writes the player (jump boost, speed, health): the
  // API refuses api.player() without this permission, so the generated code
  // would throw on its first tick.
  if (spec.effect) perms.push('player', 'chat');
  if (spec.events.length) perms.push('player', 'chat');
  const desc = spec.text ? ('Generated from: ' + spec.text).slice(0, 160) : 'Generated mod';
  return {
    id, name, version: '1.0.0', apiVersion: 1, core: 'core@1', type: 'js',
    entry: id, description: desc, permissions: [...new Set(perms)], generated: true,
  };
}

// ---------------------------------------------------------------- source

function jsString(s) {
  return "'" + String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n') + "'";
}

export function buildSource(spec, manifest, opts = {}) {
  const rgbName = spec.colour ? spec.colour.name : (spec.kind === 'item' ? 'cyan' : 'gray');
  const rgb = spec.colour ? spec.colour.rgb : (spec.kind === 'item' ? COLOURS.cyan : COLOURS.gray);
  const isItem = spec.kind === 'item';
  const pixels = isItem ? gemPixels(rgb, opts.seed || 7) : blockPixels(rgb, opts.seed || 3);
  const dataUrl = dataUrlFor(pixels);
  const lines = [];
  const describe = [
    spec.kind ? (isItem ? 'item' : 'block') : null,
    spec.colour ? spec.colour.name : null,
    spec.light ? ('light ' + spec.light) : null,
    spec.hardness !== 1.5 ? ('hardness ' + spec.hardness) : null,
    spec.drops ? ('drops ' + spec.drops.count + 'x ' + spec.drops.item.name) : null,
    spec.effect ? ('jump boost while held') : null,
    spec.recipe ? ('recipe ' + spec.recipe.ingredientCount + 'x ' + spec.recipe.ingredient.name + ' -> ' + spec.recipe.result.name) : null,
    spec.command ? ('command ' + spec.command) : null,
    spec.config ? ('config ' + spec.config.key + '=' + spec.config.value) : null,
  ].filter(Boolean);

  lines.push('// Generated by the MinecraftJS Mod Generator. Local, offline, no AI service.');
  lines.push('// ' + (spec.text ? ('From: ' + spec.text.replace(/\s+/g, ' ')).slice(0, 150) : 'No description.'));
  lines.push('// Features: ' + (describe.join(', ') || 'none'));
  lines.push('export function activate(api) {');
  lines.push('  const TEXTURE = ' + jsString(dataUrl) + ';');
  if (spec.config) {
    lines.push('  const CONFIG = { ' + JSON.stringify(spec.config.key) + ': ' + JSON.stringify(spec.config.value) + ' };');
  }
  if (spec.kind === 'block') {
    lines.push('  const block = api.registerBlock({');
    lines.push('    name: ' + jsString(opts.contentName || 'generated_block') + ',');
    lines.push('    displayName: ' + jsString(manifest.name) + ',');
    lines.push('    texture: TEXTURE,');
    lines.push('    hardness: ' + JSON.stringify(spec.hardness) + ',');
    lines.push('    light: ' + (spec.light | 0) + ',');
    lines.push('    opaque: ' + (spec.light > 0 ? 'false' : 'true') + ',');
    lines.push('  });');
        if (spec.drops) {
      lines.push('  // Drops: ' + spec.drops.count + 'x ' + spec.drops.item.name + ' (id ' + spec.drops.item.id + ').');
      lines.push('  api.registerLoot({ block: block.id, fn: () => [{ id: ' + spec.drops.item.id + ', count: ' + spec.drops.count + ' }] });');
    }
  } else if (spec.kind === 'item') {
    lines.push('  const gem = api.registerItem({');
    lines.push('    name: ' + jsString(opts.contentName || 'generated_gem') + ',');
    lines.push('    displayName: ' + jsString(manifest.name) + ',');
    lines.push('    texture: TEXTURE,');
    lines.push('    stackSize: 1,');
    lines.push('  });');
    if (spec.effect) {
      const jump = spec.effect.type === 'jump';
      // A real vanilla effect through the server: the client's own physics
      // reads it, so the jump (or the walk speed) really changes.
      const effect = jump ? 'jump_boost' : 'speed';
      lines.push('  // Effect while the item is in the held slot: ' + (jump ? 'higher jumps' : 'faster walking') + '.');
      lines.push('  let applied = false;');
      lines.push('  api.on(\'server:tick\', () => {');
      lines.push('    const p = api.player();');
      lines.push('    if (!p.available()) return;');
      lines.push('    const held = p.heldItem();');
      lines.push('    const on = !!(held && held.id === gem.id);');
      lines.push('    if (on) {');
      lines.push('      // 1 s, refreshed every tick: it lasts while held and stops after.');
      lines.push('      const ok = p.effect(' + jsString(effect) + ', 1, 1);');
      lines.push('      if (ok === false && !applied) api.chat(' + jsString(manifest.name + ' needs a singleplayer world.') + ');');
      lines.push('      applied = ok !== false;');
      lines.push('    } else if (applied) {');
      lines.push('      p.clearEffect(' + jsString(effect) + ');');
      lines.push('      applied = false;');
      lines.push('    }');
      lines.push('  });');
    }
  }
  if (spec.recipe) {
    const r = spec.recipe;
    const n = r.ingredientCount;
    const resultId = r.result.id != null ? String(r.result.id) : (isItem ? 'gem.id' : 'block.id');
    const result = 'result: { id: ' + resultId + ', count: ' + r.resultCount + ' }';
    if (n === 1) {
      lines.push('  api.registerRecipe({ ' + result + ', ingredients: [{ id: ' + r.ingredient.id + ' }] });');
    } else if (n <= 9 && n !== 4 && n !== 9) {
      const ing = Array.from({ length: n }, () => '{ id: ' + r.ingredient.id + ' }').join(', ');
      lines.push('  api.registerRecipe({ ' + result + ', ingredients: [' + ing + '] });');
    } else {
      // 4 and 9 fill a square: a shaped recipe reads better in the crafting table.
      const size = n === 4 ? 2 : 3;
      const key = 'X';
      const row = key.repeat(size);
      const rows = Array.from({ length: size }, () => jsString(row)).join(', ');
      lines.push('  api.registerRecipe({ ' + result + ', shape: [' + rows + '], keys: { ' + key + ': { id: ' + r.ingredient.id + ' } } });');
    }
  }
  if (spec.events.includes('break')) {
    lines.push('  api.on(\'block:break\', (e) => {');
    lines.push('    if (e && e.blockId != null) api.chat(\'Broken at \' + e.x + \',\' + e.y + \',\' + e.z);');
    lines.push('  });');
  }
  if (spec.events.includes('place')) {
    lines.push('  api.on(\'block:place\', (e) => {');
    lines.push('    if (e && e.blockId != null) api.chat(\'Placed at \' + e.x + \',\' + e.y + \',\' + e.z);');
    lines.push('  });');
  }
  if (spec.config) {
    lines.push('  api.data.set(\'config\', CONFIG);');
  }
  if (spec.command) {
    lines.push('  api.command(' + jsString(spec.command) + ', ({ reply }) => {');
    lines.push('    reply(' + jsString(manifest.name + ' v1.0.0') + ');');
    if (spec.config) lines.push('    reply(\'config ' + spec.config.key + '=\' + JSON.stringify(api.data.get(\'config\', CONFIG)));');
    lines.push('  });');
  }
  lines.push('  api.log(' + jsString(manifest.name + ' ready') + ');');
  lines.push('}');
  lines.push('');
  return { source: lines.join('\n'), pixels, dataUrl, colour: rgbName };
}

// ---------------------------------------------------------------- generate

// The whole job: description -> installable pack (one .js file).
// opts: { name, id, seed }
export function generateMod(description, opts = {}) {
  const text = String(description == null ? '' : description).trim();
  const spec = parseDescription(description);
  // Empty text is the only input that throws. Text the grammar cannot express
  // comes back with every part listed in `unsupported`, never silently.
  if (!text) {
    throw new Error('Nothing to generate. The description is empty. Say what you want, for example "a purple block that glows".');
  }
  if (!spec.kind && !spec.recipe) {
    return { ok: false, nothing: true, spec, unsupported: spec.unsupported.slice(), summary: '', notes: spec.unsupported.length ? ['Could not do: ' + spec.unsupported.join('; ')] : [] };
  }
  const manifest = buildManifest(spec, opts);
  // The API's own check: a bad id or permission fails here, not at install time.
  validateApiManifest(manifest, { installed: [] });
  const built = buildSource(spec, manifest, opts);
  const summary = [];
  if (spec.kind === 'block') summary.push('block ' + manifest.name);
  if (spec.kind === 'item') summary.push('item ' + manifest.name);
  if (spec.drops) summary.push('drops ' + spec.drops.count + 'x ' + spec.drops.item.name);
  if (spec.effect) summary.push('jump boost while held');
  if (spec.recipe) summary.push('recipe ' + spec.recipe.ingredientCount + 'x ' + spec.recipe.ingredient.name + ' -> ' + spec.recipe.resultCount + 'x ' + spec.recipe.result.name);
  if (spec.command) summary.push('command /' + spec.command);
  const notes = [];
  if (spec.unsupported.length) notes.push('Could not do: ' + spec.unsupported.join('; '));
  return {
    ok: true,
    spec,
    manifest,
    manifestJson: JSON.stringify(manifest),
    source: built.source,
    pixels: built.pixels,
    dataUrl: built.dataUrl,
    colour: built.colour,
    unsupported: spec.unsupported.slice(),
    summary: summary.join(', '),
    notes,
  };
}

// The installable bytes (one .js file; the manifest line comes first).
export function packBytes(result) {
  const line = '//mcjs-module ' + JSON.stringify(result.manifest) + '\n';
  return new TextEncoder().encode(line + result.source);
}

export default { generateMod, parseDescription, parseClause, COLOURS, VANILLA, packBytes };
