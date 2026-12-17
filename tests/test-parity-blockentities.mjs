// Parity locks for the chiseled bookshelf and the decorated pot.
// Numbers come from the parity docs (bookshelf-parity.md, archaeology-pot-parity.md).
// Run: node tests/test-parity-blockentities.mjs
import fs from 'node:fs';
import {
  initBlockEntityTypes263, blockEntityType263, blockEntityTypeId263,
  BOOKSHELF_SLOTS, BOOKSHELF_BOOKS_TAG, bookshelfDefaultBooks,
  POT_SIDES, POT_BRICK_SIDE, POT_WOBBLE_TICKS, POT_BRUSH_MAX_TICKS,
  POT_BRUSH_CADENCE, POT_BRUSH_OFFSET, POT_BRUSH_PARTICLES, potBrushTick,
} from '../app/js/world/blockEntities263.js';

const root = new URL('../', import.meta.url).pathname;
const read = (p) => JSON.parse(fs.readFileSync(root + p, 'utf8'));

let passed = 0, failed = 0;
const failures = [];
function check(name, cond, detail = '') {
  if (cond) { passed++; return; }
  failed++;
  failures.push(name + (detail ? ': ' + detail : ''));
}

// --- where the two blocks exist -----------------------------------------
const liveBlocks = read('app/data/blocks.json');
const liveNames = new Set((liveBlocks.blocks || liveBlocks).map((b) => (typeof b === 'string' ? b : b.name)));
check('chiseled_bookshelf is in the full 26.3 live table', liveNames.has('chiseled_bookshelf'));
check('decorated_pot is in the full 26.3 live table', liveNames.has('decorated_pot'));

const mc263 = read('app/data/mc263-blocks.json');
const names263 = new Set(mc263.blocks.map((b) => b.name));
check('chiseled_bookshelf is in the 26.3 registry', names263.has('chiseled_bookshelf'));
check('decorated_pot is in the 26.3 registry', names263.has('decorated_pot'));

const types = read('app/data/mc263-block-entity-types.json');
initBlockEntityTypes263(types);
check('49 block entity types', types.types ? types.types.length === 49 : types.length === 49);
check('chiseled_bookshelf block entity type', blockEntityTypeId263('chiseled_bookshelf') !== null);
check('decorated_pot block entity type', blockEntityTypeId263('decorated_pot') !== null);
check('type round-trip', blockEntityType263(blockEntityTypeId263('decorated_pot')) === 'decorated_pot');

// --- chiseled bookshelf -------------------------------------------------
check('six slots', BOOKSHELF_SLOTS === 6);
check('books tag', BOOKSHELF_BOOKS_TAG === 'minecraft:bookshelf_books');
const r194 = bookshelfDefaultBooks(false);
const r1206 = bookshelfDefaultBooks(true);
check('1.19.4 fallback has four books', r194.length === 4, r194.join(','));
check('1.19.4 books', r194.join(',') === 'book,writable_book,written_book,enchanted_book', r194.join(','));
check('1.19.4 has no knowledge book', !r194.includes('knowledge_book'));
check('1.20.6 fallback has five books', r1206.length === 5, r1206.join(','));
check('1.20.6 adds knowledge book', r1206.includes('knowledge_book'));
check('fallback lists are copies', bookshelfDefaultBooks(false) !== bookshelfDefaultBooks(false));

// --- decorated pot ------------------------------------------------------
check('side order back, left, right, front', POT_SIDES.join(',') === 'back,left,right,front', POT_SIDES.join(','));
check('unknown item uses the brick side', POT_BRICK_SIDE === 'brick');
check('positive wobble 7 ticks', POT_WOBBLE_TICKS.positive === 7);
check('negative wobble 10 ticks', POT_WOBBLE_TICKS.negative === 10);
check('wobble table is frozen', Object.isFrozen(POT_WOBBLE_TICKS));

check('brush stops after 200 ticks', POT_BRUSH_MAX_TICKS === 200);
check('brush cadence 10', POT_BRUSH_CADENCE === 10);
check('brush offset 5', POT_BRUSH_OFFSET === 5);
check('brush particles 7 to 12', POT_BRUSH_PARTICLES[0] === 7 && POT_BRUSH_PARTICLES[1] === 12);
check('tick 5 brushes', potBrushTick(5) === true);
check('tick 15 brushes', potBrushTick(15) === true);
check('tick 0 does not brush', potBrushTick(0) === false);
check('tick 4 does not brush', potBrushTick(4) === false);
let hits = 0;
for (let t = 0; t < POT_BRUSH_MAX_TICKS; t++) if (potBrushTick(t)) hits++;
check('20 brush moments in 200 ticks', hits === 20, String(hits));

if (failed) {
  console.error(failures.join('\n'));
  console.error(`${passed} checks, ${failed} failed`);
  process.exit(1);
}
console.log(`${passed} checks, 0 failed`);
