// Item-13 part 4: chiseled bookshelf per-item spine textures and models.
// Run: node tests/test-chiseled-bookshelf263.mjs
import fs from 'node:fs';
import {
  BOOKSHELF_SLOTS263, BOOKSHELF_SPINE_VARIANTS263, BOOKSHELF_SPINE_VARIANT_NAMES263,
  bookshelfSpineVariant263, bookshelfSpineTexture263, bookshelfSpineModelName263,
  bookshelfSpineModel263, bookshelfSpineItems263,
  bookshelfSpinesGeometry263, bookshelfSpinesNode263,
} from '../app/js/render/chiseled-bookshelf263.js';
import { GENERATED, generatedTexture } from '../app/js/render/gen-textures.js';
import { Atlas } from '../app/js/render/atlas.js';
import { FORMAT } from '../app/js/gfx/device.js';
import { setModelDevice } from '../app/js/render/boxmodel.js';
import { TileEntityRenderer } from '../app/js/render/tile-renderer.js';
import { LocalServer } from '../app/js/local/server.js';
import { simplify } from '../app/js/protocol/nbt.js';
import { bookshelfProps263, normalizeBookshelfItems263 } from '../app/js/world/bookshelfSigns263.js';
import { initIds263, blockState263FromCell } from '../app/js/world/ids263.js';
import { initBlocks263, stateWith263, describeState263, blockForState } from '../app/js/world/blocks263.js';
import { initItems263 } from '../app/js/world/items263.js';
import { initBlocks } from '../app/js/world/blocks.js';
import { initItemDefaults263 } from '../app/js/world/itemDefaults263.js';
import * as EntityModels from '../app/js/render/entity-models.js';

const root = process.cwd() + '/';
const load = (p) => JSON.parse(fs.readFileSync(root + p, 'utf8'));
const blocks18 = load('app/data/blocks.json');
const items18 = load('app/data/items.json');
const blocks263 = load('app/data/mc263-blocks.json');
const items263 = load('app/data/mc263-items.json');
const entities263 = load('app/data/mc263-entities.json');
const defaults263 = load('app/data/mc263-item-defaults.json');
const convert = new Uint8Array(fs.readFileSync(root + 'app/data/mc263-convert.bin'));
EntityModels.setJarModels(load('app/assets/bundles/entity-models.json'));
initItemDefaults263(defaults263);
initIds263({ blocks263, items263, entities263, blocks18, items18, convertTables: convert });
initBlocks263(blocks263);
initItems263(items263);
initBlocks(blocks18, load('app/data/blockCollisionShapes.json'));

let passed = 0, failed = 0;
const failures = [];
function ok(name, cond, detail = '') {
  if (cond) { passed++; return; }
  failed++; failures.push(name + (detail ? ': ' + detail : ''));
  console.log('FAIL ' + name + (detail ? ': ' + detail : ''));
}
const eq = (name, a, b) => ok(name + ' = ' + JSON.stringify(b), a === b, a);
const near = (a, b, t = 1e-4) => Math.abs(a - b) <= t;
const itemId = (name) => { const r = items18.find((x) => x.name === name); return r ? r.id : null; };
const item = (id, extra = {}) => ({ id, count: 1, damage: 0, nbt: null, ...extra });

const VARIANTS = BOOKSHELF_SPINE_VARIANT_NAMES263;
const BOOK_ITEMS = ['book', 'enchanted_book', 'written_book', 'writable_book', 'knowledge_book'];

// ===========================================================================
// 1. real slot rectangles, per-item textures and models
// ===========================================================================
{
  eq('five real bookshelf_books items', VARIANTS.join(','), BOOK_ITEMS.join(','));
  // The six rectangles come straight from the 26.3 template models.
  const fixtureModels = root + 'tests/fixtures/assets263/models/block/';
  for (const s of BOOKSHELF_SLOTS263) {
    const tpl = load('tests/fixtures/assets263/models/block/template_chiseled_bookshelf_slot_' + s.name + '.json');
    const el = tpl.elements[0];
    eq(`slot ${s.slot} ${s.name} from matches template`, JSON.stringify(s.from), JSON.stringify(el.from));
    eq(`slot ${s.slot} ${s.name} to matches template`, JSON.stringify(s.to), JSON.stringify(el.to));
    eq(`slot ${s.slot} ${s.name} uv matches template`, JSON.stringify(s.uv), JSON.stringify(el.faces.north.uv));
  }
  ok('slot table has six slots 0..5', BOOKSHELF_SLOTS263.length === 6 && BOOKSHELF_SLOTS263.every((s, i) => s.slot === i));

  const textures = new Set(), models = new Set(), depths = [], signatures = new Set();
  const atlas = new Atlas();
  atlas.build([], {});
  for (const name of BOOK_ITEMS) {
    eq(`${name} variant`, bookshelfSpineVariant263(name), name);
    eq(`${name} variant with namespace`, bookshelfSpineVariant263('minecraft:' + name), name);
    const tex = bookshelfSpineTexture263(name);
    const model = bookshelfSpineModelName263(name);
    textures.add(tex); models.add(model);
    eq(`${name} texture path`, tex, 'block/chiseled_bookshelf_spine_' + name);
    eq(`${name} model name`, model, 'chiseled_bookshelf_spine_' + name);
    ok(`${name} has generated spine sprite`, typeof GENERATED[tex] === 'function');
    const img = generatedTexture(tex);
    ok(`${name} spine sprite is 16x16 RGBA`, img && img.width === 16 && img.height === 16 && img.data.length === 16 * 16 * 4);
    ok(`${name} spine sprite is opaque`, img && img.data.every((v, i) => i % 4 !== 3 || v === 255));
    ok(`${name} spine sprite is in the atlas`, atlas.has(tex) && Array.isArray(atlas.uv(tex)));
    const m = bookshelfSpineModel263(name, 0);
    eq(`${name} model variant`, m.variant, name);
    eq(`${name} model texture`, m.texture, tex);
    ok(`${name} model has spine + extras`, m.boxes.length >= 1 && m.boxes[0].part === 'spine');
    ok(`${name} model boxes sit in real slot 0 rect`, m.boxes.every((b) => b.from[0] >= 10 / 16 - 1e-9 && b.to[0] <= 1 + 1e-9 &&
      b.from[1] >= 0.5 - 1e-9 && b.to[1] <= 1 + 1e-9 && b.from[2] < 0 && b.to[2] <= 1e-9));
    ok(`${name} spine cover ends at the shelf front`, near(m.boxes[0].to[2], 0, 1e-6));
    depths.push(m.boxes[0].pixels.d);
    signatures.add(JSON.stringify(m.boxes.map((b) => [b.part, b.pixels])));
  }
  eq('five distinct spine textures', textures.size, 5);
  eq('five distinct spine models', models.size, 5);
  eq('five distinct model geometries', signatures.size, 5);
  eq('five distinct spine depths', new Set(depths).size, 5);
  ok('spine sprites differ pixel-for-pixel', new Set(BOOK_ITEMS.map((n) => Array.from(generatedTexture(bookshelfSpineTexture263(n)).data).join(','))).size === 5);
  // Non-book names fall back to the plain book model; namespace is ignored.
  eq('unknown item falls back to book variant', bookshelfSpineVariant263('stone'), 'book');
  eq('variant name with namespace', bookshelfSpineVariant263('minecraft:chiseled_bookshelf_spine_enchanted_book'), 'enchanted_book');
  ok('default export exposes the variant table', BOOKSHELF_SPINE_VARIANTS263.enchanted_book.extras.length === 1);

  // Slot geometry: middle/right slots are 5 px wide, left slots 6 px wide.
  for (let i = 0; i < 6; i++) {
    const m = bookshelfSpineModel263('book', i);
    const s = BOOKSHELF_SLOTS263[i];
    const x0 = s.from[0] / 16, x1 = s.to[0] / 16, y0 = s.from[1] / 16, y1 = s.to[1] / 16;
    ok(`slot ${i} spine stays inside slot rect`, m.boxes.every((b) => b.from[0] >= x0 - 1e-9 && b.to[0] <= x1 + 1e-9 &&
      b.from[1] >= y0 - 1e-9 && b.to[1] <= y1 + 1e-9));
  }
}

// ===========================================================================
// 2. item-list parsing, geometry and node building
// ===========================================================================
{
  const raw = { Items: [
    { Slot: 0, id: 'minecraft:book', Count: 1 },
    { Slot: 1, id: 'minecraft:enchanted_book', Count: 1 },
    { Slot: 4, id: 'minecraft:knowledge_book', Count: 1 },
    { Slot: 3, id: 'minecraft:stone', Count: 1 },
  ] };
  const parsed = bookshelfSpineItems263(raw, { mask: 0b011111 });
  eq('slot 0 maps to book', parsed[0], 'book');
  eq('slot 1 maps to enchanted_book', parsed[1], 'enchanted_book');
  eq('slot 2 occupied fallback is book', parsed[2], 'book');
  eq('slot 3 non-book keeps occupied fallback', parsed[3], 'book');
  eq('slot 4 maps to knowledge_book', parsed[4], 'knowledge_book');
  eq('empty non-occupied slot stays null', parsed[5], null);
  const empty = bookshelfSpineItems263(null, { mask: 0b100001 });
  ok('no item data fills occupied bits with book', empty[0] === 'book' && empty[5] === 'book' && empty[1] === null);
  const named = bookshelfSpineItems263([{ Slot: 2, value: 340 }], { nameFn: (v) => (v.value === 340 ? 'minecraft:writable_book' : '') });
  eq('nameFn resolves numeric stack to writable_book', named[2], 'writable_book');

  const atlas = new Atlas();
  atlas.build([], {});
  const geo = bookshelfSpinesGeometry263({
    items: { Items: [
      { Slot: 0, id: 'minecraft:book' },
      { Slot: 2, id: 'minecraft:enchanted_book' },
      { Slot: 3, id: 'minecraft:book' },
      { Slot: 5, id: 'minecraft:knowledge_book' },
    ] },
    mask: 0b101101, facing: 'west', atlas,
  });
  eq('geometry keeps six variants', geo.variants.length, 6);
  eq('geometry facing', geo.facing, 'west');
  eq('geometry distinct variant groups', geo.groups.length, 3);
  eq('geometry occupied slots', geo.slots.length, 4);
  ok('geometry groups use per-item textures', new Set(geo.groups.map((g) => g.texture)).size === 3);
  ok('geometry groups use per-item models', new Set(geo.groups.map((g) => g.model)).size === 3);
  for (const s of geo.slots) {
    const g = geo.groups.find((x) => x.variant === s.variant);
    ok(`slot ${s.slot} has textured quads`, !!g && g.quads.length > 0);
  }
  // Each box has six faces: 2 books + 2 extra boxes on enchanted/knowledge.
  const boxCount = 1 + 2 + 1 + 3; // book@0 (1), enchanted@2 (2), book@3 (1), knowledge@5 (3)
  eq('geometry quad count = boxes * six faces', geo.quads.length, boxCount * 6);
  for (const q of geo.quads) {
    const uv = q.uv.slice();
    const entry = atlas.uv(bookshelfSpineTexture263(q.variant));
    ok(`quad ${q.variant}/${q.face} uv inside atlas rect`, uv.every((v, i) => (i % 2 === 0 ? v >= entry[0] - 1e-9 && v <= entry[2] + 1e-9 : v >= entry[1] - 1e-9 && v <= entry[3] + 1e-9)));
    const len = Math.hypot(q.nor[0], q.nor[1], q.nor[2]);
    ok(`quad ${q.variant}/${q.face} normal is unit`, near(len, 1, 1e-6));
    ok(`quad ${q.variant}/${q.face} has 4 vertices`, q.pos.length === 12 && uv.length === 8);
  }
  ok('north-facing geometry protrudes on -Z', geo.quads.some((q) => q.face === 'north' && q.pos[2] < 0));

  // Node build with fake device.
  const fakeDevice = {
    createMesh(format, data) { return { format, data: data ? Array.from(data) : [], destroyed: false }; },
    destroyMesh() {},
  };
  setModelDevice(fakeDevice);
  const built = bookshelfSpinesNode263({
    items: { Items: [
      { Slot: 0, id: 'minecraft:book' },
      { Slot: 1, id: 'minecraft:enchanted_book' },
      { Slot: 2, id: 'minecraft:written_book' },
      { Slot: 3, id: 'minecraft:writable_book' },
      { Slot: 4, id: 'minecraft:knowledge_book' },
      { Slot: 5, id: 'minecraft:enchanted_book' },
    ] },
    mask: 0b111111, facing: 'east', atlas, atlasTexture: { id: 'atlas' },
  });
  ok('node build returns holder + inner', !!built && built.node.children.length === 1 && built.inner.position.x === -0.5);
  eq('node inner rotates east by -90deg', Math.round(built.inner.rotation.y * 180 / Math.PI), -90);
  eq('node has one mesh/material per variant', built.meshes.length, 5);
  eq('node materials match meshes', built.materials.length, 5);
  eq('node textures are all five spine sprites', new Set(built.textures).size, 5);
  ok('node meshes are entity format with atlas UVs', built.meshes.every((m) => m.format === FORMAT.entity && m.data.length > 0 && m.data.length % 44 === 0));
  ok('node materials use entity pipeline with atlas texture', built.materials.every((m) => m.pipeline === 'entity' && m.tex === built.materials[0].tex));
  ok('empty shelf produces no node', bookshelfSpinesNode263({ items: null, mask: 0, atlas, atlasTexture: { id: 'atlas' } }) === null);
  eq('south rotation 180deg', Math.round(bookshelfSpinesNode263({ mask: 1, facing: 'south', atlas, atlasTexture: { id: 'atlas' } }).inner.rotation.y * 180 / Math.PI), 180);
  eq('north rotation 0deg', Math.round(bookshelfSpinesNode263({ mask: 1, facing: 'north', atlas, atlasTexture: { id: 'atlas' } }).inner.rotation.y * 180 / Math.PI), 0);
  eq('west rotation 90deg', Math.round(bookshelfSpinesNode263({ mask: 1, facing: 'west', atlas, atlasTexture: { id: 'atlas' } }).inner.rotation.y * 180 / Math.PI), 90);
}

// ===========================================================================
// 3. LocalServer block entity sync (action 9, typed Items NBT)
// ===========================================================================
function makeServer() {
  const s = Object.create(LocalServer.prototype);
  const native = new Map();
  const sent = [], sounds = [], drops = [];
  s.pos = { x: 2.5, y: 64, z: 2.5, yaw: 0, pitch: 0 };
  s.sneaking = false; s.gameMode = 0;
  s.rules = { doTileDrops: true };
  s.bookshelves = new Map(); s.hangingSigns = new Map(); s.signs = new Map();
  s.sent = sent; s.drops = drops; s.sounds = sounds;
  s.game = { heldSlot: 0 };
  s.sinv = { main: new Array(9).fill(null) };
  s.blocks = blocks18; s.itemsData = items18;
  const blocksById = new Map(blocks18.map((b) => [b.id, b]));
  s.blockDef = (id) => blocksById.get(id) || null;
  s.itemToBlock = (iid) => {
    if (iid === 326) return 8;
    const it = items18.find((x) => x.id === iid);
    return it && it.legacyBlockId !== undefined ? it.legacyBlockId : -1;
  };
  s.nativeBlock263At = (x, y, z) => {
    const stt = native.get(x + ',' + y + ',' + z) | 0;
    if (!stt) return { air: true, name: 'air', props: {}, state: 0 };
    const b = blockForState(stt), d = describeState263(stt);
    return { air: false, name: b ? b.name : '', props: d ? d.props : {}, state: stt, row: b ? blocksById.get(blocks18.find((r) => r.name === b.name)?.id) : null };
  };
  s.getBlock = (x, y, z) => {
    const stt = native.get(x + ',' + y + ',' + z) | 0;
    if (!stt) return 0;
    const b = blockForState(stt);
    const row = b ? blocks18.find((r) => r.name === b.name || r.name263 === b.name) : null;
    return row ? ((row.id << 4) | 0) : 0;
  };
  s.setBlockState263 = (x, y, z, stt) => {
    const k = x + ',' + y + ',' + z;
    if (!stt) native.delete(k); else native.set(k, stt);
    return true;
  };
  s.setBlock = (x, y, z, cell, opts = {}) => {
    const k = x + ',' + y + ',' + z;
    let stt = opts.state263 !== undefined ? (opts.state263 | 0) : 0;
    if (opts.state263 === undefined && cell) { try { stt = blockState263FromCell(cell) | 0; } catch { stt = 0; } }
    if (!stt) native.delete(k); else native.set(k, stt);
    return true;
  };
  s.isOpaqueCube = (x, y, z) => { const stt = native.get(x + ',' + y + ',' + z) | 0; if (!stt) return false; const b = blockForState(stt); return !!b && !/air|water|lava/.test(b.name); };
  s.isCreative = () => false;
  s.syncInventory = () => {};
  s.markDirty = () => {};
  s.notifyRS = () => {};
  s.spawnDrop = (x, y, z, it) => { drops.push({ x, y, z, it }); return 1000 + drops.length; };
  s.send = (p) => sent.push(p);
  s.playSoundEvent263 = (ev, x, y, z, vol, pitch) => { sounds.push({ ev, x, y, z, vol, pitch }); };
  s.itemBareName263 = (st) => { const it = items18.find((x) => x.id === (st && st.id)); return it ? it.name : (st && st.name) || ''; };
  s.itemId263ForDrop = (name) => { const it = items18.find((x) => x.name === name); return it ? it.id : null; };
  s.itemIdOf = (name) => { const it = items18.find((x) => x.name === name); return it ? it.id : null; };
  s.native = native;
  return s;
}

{
  const s = makeServer();
  const x = 1, y = 64, z = 1;
  s.putState = (px, py, pz, stt) => s.native.set(px + ',' + py + ',' + pz, stt);
  s.putState(x, y, z, stateWith263('chiseled_bookshelf', bookshelfProps263('north', 0)));
  // Insert a book
  const book = item(itemId('book'));
  s.sinv.main[0] = book;
  ok('server inserts book', s.chiseledBookshelfUse(x, y, z, book, { face: 2, cx: 14, cy: 12, cz: 8 }) === true);
  let pkt = [...s.sent].reverse().find((p) => p.name === 'tile_entity_data' && p.action === 9);
  ok('insert sends tile_entity_data action 9', !!pkt);
  let data = simplify(pkt.nbtData);
  eq('synced Items has one entry', data.Items.length, 1);
  eq('synced item id is minecraft:book', data.Items[0].id, 'minecraft:book');
  eq('synced item slot is 0', data.Items[0].Slot, 0);
  eq('synced last_interacted_slot is 0', data.last_interacted_slot, 0);

  // Insert enchanted book in another slot
  const ench = item(itemId('enchanted_book'));
  s.chiseledBookshelfUse(x, y, z, ench, { face: 2, cx: 8, cy: 4, cz: 8 });
  pkt = [...s.sent].reverse().find((p) => p.name === 'tile_entity_data' && p.action === 9);
  data = simplify(pkt.nbtData);
  eq('synced Items has two entries', data.Items.length, 2);
  ok('synced items keep slots 0 and 4', data.Items.some((e) => e.Slot === 0 && e.id === 'minecraft:book') &&
    data.Items.some((e) => e.Slot === 4 && e.id === 'minecraft:enchanted_book'));
  eq('synced last_interacted_slot is 4', data.last_interacted_slot, 4);

  // Place shelf -> empty Items list
  const s3 = makeServer();
  s3.pos = { x: 2.5, y: 64, z: 2.5, yaw: 0, pitch: 0 };
  s3.native.set('2,63,2', stateWith263('stone', {}));
  const held = item(itemId('chiseled_bookshelf'));
  s3.sinv.main[0] = held;
  ok('shelf places via item', s3.tryPlaceBookshelfOrHangingSign263(held, 2, 63, 2, 1, { face: 1 }) === true);
  const placePkt = s3.sent.find((p) => p.name === 'tile_entity_data' && p.action === 9);
  ok('placement sends tile_entity_data action 9', !!placePkt);
  const placeData = simplify(placePkt.nbtData);
  eq('new shelf syncs empty Items list', placeData.Items.length, 0);
  eq('new shelf last_interacted_slot -1', placeData.last_interacted_slot, -1);

  // applyBlockEntity kind bookshelf also syncs
  const s4 = makeServer();
  s4.applyBlockEntity(5, 64, 5, { kind: 'bookshelf', items: [item(itemId('book')), null, null, null, null, item(itemId('writable_book'))] });
  const applyPkt = s4.sent.find((p) => p.name === 'tile_entity_data' && p.action === 9);
  ok('applyBlockEntity bookshelf sends action 9', !!applyPkt);
  const applyData = simplify(applyPkt.nbtData);
  ok('applyBlockEntity synced Items ids', applyData.Items.some((e) => e.id === 'minecraft:book') && applyData.Items.some((e) => e.id === 'minecraft:writable_book'));

  // Chunk/reboot sync scope
  s4.sent.length = 0;
  s4.sendChiseledBookshelvesChunk(1, 1); // shelf at 5,64,5 is chunk 0,0
  eq('chunk sync skips shelves in other chunks', s4.sent.filter((p) => p.name === 'tile_entity_data' && p.action === 9).length, 0);
  s4.sendChiseledBookshelvesChunk(0, 0);
  eq('chunk sync sends shelves in the chunk', s4.sent.filter((p) => p.name === 'tile_entity_data' && p.action === 9).length, 1);
  s4.sent.length = 0;
  s4.sendChiseledBookshelves();
  eq('reboot sync sends every shelf', s4.sent.filter((p) => p.name === 'tile_entity_data' && p.action === 9).length, 1);

  // Source wiring guards
  const ssrc = fs.readFileSync(root + 'app/js/local/server.js', 'utf8');
  ok('chunk stream replays bookshelf block entities', /sendDecoratedPotsChunk\(cx, cz\);[\s\S]{0,200}sendChiseledBookshelvesChunk\(cx, cz\);/.test(ssrc));
  ok('reboot replays bookshelf block entities', /sendDecoratedPots\(\);[\s\S]{0,200}sendChiseledBookshelves\(\);/.test(ssrc));
  ok('dimension travel replays bookshelf block entities', /new dimension's persisted decorated pot faces[\s\S]{0,240}sendChiseledBookshelves\(\)/.test(ssrc));
  ok('book use syncs action 9', /playSoundEvent263\(res\.sound[\s\S]{0,200}sendChiseledBookshelf263\(x, y, z\)/.test(ssrc));
  const rsrc = fs.readFileSync(root + 'app/js/render/tile-renderer.js', 'utf8');
  ok('renderer uses per-item spine node builder', /bookshelfSpinesNode263\(/.test(rsrc) && /from '\.\/chiseled-bookshelf263\.js'/.test(rsrc));
  ok('renderer handles action 9 bookshelf items', /if \(action === 9\)[\s\S]{0,300}bookshelfItems/.test(rsrc));
  ok('renderer keeps bookshelf items across slot changes', /keepBookshelf/.test(rsrc));
}

// ===========================================================================
// 4. Tile renderer end-to-end: server packet -> items -> per-item meshes
// ===========================================================================
{
  const fakeDevice = {
    createMesh(format, data) { return { format, data: data ? Array.from(data) : [], destroyed: false }; },
    destroyMesh() {},
  };
  setModelDevice(fakeDevice);
  const atlas = new Atlas();
  atlas.build([], {});
  let worldState263 = stateWith263('chiseled_bookshelf', bookshelfProps263('east', 0b001001));
  const world = {
    getState263(x, y, z) { return (x === 0 && y === 64 && z === 0) ? worldState263 : 0; },
    getState() { return 0; },
    emit() {},
    getBlockDef() { return { id: 0 }; },
  };
  const r = Object.create(TileEntityRenderer.prototype);
  r.game = {
    world, device: fakeDevice,
    assets: { atlas, atlasTexture: { id: 'atlas' }, texture: () => ({ id: 'tex' }) },
    gui: { white: { id: 'white' }, font: { wrap: (t) => [t], width: () => 6, layout: () => ({ quads: [] }) } },
    settings: {}, renderer: {},
  };
  r.tiles = new Map(); r.signs = new Map(); r.group = { add() {}, remove() {} }; r.ticks = 0; r.device = fakeDevice;

  // Simulate the exact server -> client conversion: typed NBT -> simplify.
  const s = makeServer();
  s.native.set('0,64,0', stateWith263('chiseled_bookshelf', bookshelfProps263('east', 0b001001)));
  s.chiseledBookshelfUse(0, 64, 0, item(itemId('book')), { face: 4, cx: 8, cy: 12, cz: 14 });
  s.chiseledBookshelfUse(0, 64, 0, item(itemId('enchanted_book')), { face: 4, cx: 8, cy: 4, cz: 14 });
  worldState263 = s.nativeBlock263At(0, 64, 0).state;
  const syncPkt = [...s.sent].reverse().find((p) => p.name === 'tile_entity_data' && p.action === 9);
  const syncData = simplify(syncPkt.nbtData);
  r.setTileEntity({ x: 0, y: 64, z: 0 }, 9, syncData);
  const t = r._ensure(0, 64, 0, 0);
  ok('renderer tile exists after action 9', !!t && t.type === 'chiseled_bookshelf');
  ok('renderer stored block entity items', Array.isArray(t.bookshelfItems) && t.bookshelfItems.length === 2);
  r._build(t);
  ok('renderer built per-item bookshelf model', !!t.bookshelfModel);
  const bm = t.bookshelfModel;
  eq('renderer model facing east', bm.facing, 'east');
  eq('renderer variants per slot', bm.variants[0] + ',' + bm.variants[3], 'book,enchanted_book');
  eq('renderer keeps empty slots empty', bm.variants[1], null);
  eq('renderer groups book + enchanted meshes', t.ownMeshes.length, 2);
  ok('renderer meshes are textured entity meshes', t.ownMeshes.every((m) => m.format === FORMAT.entity && m.data.length > 8 * 9));
  ok('renderer per-item textures distinct', bm.textures.includes('block/chiseled_bookshelf_spine_book') &&
    bm.textures.includes('block/chiseled_bookshelf_spine_enchanted_book') && new Set(bm.textures).size === 2);
  ok('renderer per-item models distinct', bm.models.includes('chiseled_bookshelf_spine_book') &&
    bm.models.includes('chiseled_bookshelf_spine_enchanted_book') && new Set(bm.models).size === 2);
  ok('renderer materials use entity pipeline', t.mats.length === 2 && t.mats.every((m) => m.pipeline === 'entity'));

  // Props-only state change keeps the block entity items and rebuilds.
  const beforeItems = t.bookshelfItems;
  worldState263 = stateWith263('chiseled_bookshelf', bookshelfProps263('east', 0b011111));
  r.onBlockChanged(0, 64, 0, 512 << 4, 512 << 4);
  eq('slot change keeps bookshelf tile instance', r.tiles.get('0,64,0'), t);
  ok('slot change keeps stored items', t.bookshelfItems === beforeItems);
  r._build(t);
  eq('rebuilt shelf fills new occupied slots with book fallback', t.bookshelfModel.variants.slice(0, 6).join(','), 'book,book,book,enchanted_book,book,');

  // State-only shelf with an atlas uses the real spine model, not colour quads.
  const r2 = Object.create(TileEntityRenderer.prototype);
  r2.game = { ...r.game, world: { getState263: () => stateWith263('chiseled_bookshelf', bookshelfProps263('north', 0b000001)), getState: () => 0 } };
  r2.tiles = new Map(); r2.signs = new Map(); r2.group = { add() {}, remove() {} }; r2.device = fakeDevice; r2.ticks = 0;
  const t2 = r2._ensure(0, 64, 0, 0);
  r2._build(t2);
  ok('state-only shelf uses generated spine model', t2.ownMeshes.length === 1 && t2.ownMeshes[0].format === FORMAT.entity);
  eq('state-only occupied slot uses book spine texture', t2.bookshelfModel.textures[0], 'block/chiseled_bookshelf_spine_book');
}

console.log(`\nchiseled-bookshelf263: ${passed} passed, ${failed} failed`);
if (failed) { for (const f of failures.slice(0, 40)) console.log('FAILED: ' + f); process.exit(1); }
