// blockEntities263.js — native 26.3 block-entity type registry.
// 49 types in BuiltInRegistries.BLOCK_ENTITY_TYPE order. Chunk263 keeps the
// wire block-entity records verbatim; this maps their names to ids and back.

let types = [];
let byName = new Map();

export function initBlockEntityTypes263(data) {
  const src = Array.isArray(data) ? data : data?.types;
  if (!Array.isArray(src) || src.length !== 49) {
    throw new Error('mc263 block entity types: expected 49 entries, got ' + (src ? src.length : 'none'));
  }
  types = src.slice();
  byName = new Map(types.map((name, id) => [name, id]));
  return api;
}

export async function loadBlockEntityTypes263(url = 'data/mc263-block-entity-types.json') {
  const res = await fetch(url);
  if (!res.ok) throw new Error('mc263 block entity types fetch failed: ' + res.status);
  return initBlockEntityTypes263(await res.json());
}

// --- chiseled bookshelf and decorated pot rules -------------------------
// Source: docs/bookshelf-parity.md and docs/archaeology-pot-parity.md from
// the parity bundle (1.19.4 / 1.20.6 client jars). Both blocks exist in the
// 26.3 registry (app/data/mc263-blocks.json) but not in the 1.8 live table,
// so these are the data rules the 26.3 path needs; nothing calls them yet.

export const BOOKSHELF_SLOTS = 6; // six slots, two rows of three

export const BOOKSHELF_BOOKS_TAG = 'minecraft:bookshelf_books';

// Server tag wins; this is the native fallback list. knowledge_book is 1.20.6
// only (accepted since 1.20 RC1), and 1.19.4 must not receive it.
const BOOKS = ['book', 'writable_book', 'written_book', 'enchanted_book'];
export function bookshelfDefaultBooks(knowledgeBook = false) {
  return knowledgeBook ? BOOKS.concat('knowledge_book') : BOOKS.slice();
}

// Native back/left/right/front side order for the 24 brick/sherd mappings.
// An unknown non-sherd item uses the brick side.
export const POT_SIDES = ['back', 'left', 'right', 'front'];
export const POT_BRICK_SIDE = 'brick';

// Pot block event 1: positive wobble 7 ticks, negative wobble 10 ticks.
export const POT_WOBBLE_TICKS = Object.freeze({ positive: 7, negative: 10 });

// Brushing: starts on a block only, stops after 200 ticks, and every tenth
// tick at offset five plays the sound and emits 7 to 12 terrain particles.
export const POT_BRUSH_MAX_TICKS = 200;
export const POT_BRUSH_CADENCE = 10;
export const POT_BRUSH_OFFSET = 5;
export const POT_BRUSH_PARTICLES = Object.freeze([7, 12]);
export function potBrushTick(tick) { return tick % POT_BRUSH_CADENCE === POT_BRUSH_OFFSET; }

export function blockEntityType263(id) { return id >= 0 && id < types.length ? types[id] : null; }
export function blockEntityTypeId263(name) { return byName.has(name) ? byName.get(name) : null; }
export function blockEntityTypeCount263() { return types.length; }
export { types as blockEntityTypes263 };

const api = {
  initBlockEntityTypes263, loadBlockEntityTypes263, blockEntityType263, blockEntityTypeId263, blockEntityTypeCount263,
  BOOKSHELF_SLOTS, BOOKSHELF_BOOKS_TAG, bookshelfDefaultBooks,
  POT_SIDES, POT_BRICK_SIDE, POT_WOBBLE_TICKS, POT_BRUSH_MAX_TICKS, POT_BRUSH_CADENCE, POT_BRUSH_OFFSET,
  POT_BRUSH_PARTICLES, potBrushTick,
};
export default api;
