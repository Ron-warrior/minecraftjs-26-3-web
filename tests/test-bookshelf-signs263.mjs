// Item-12 part 6: chiseled bookshelf + hanging signs (26.3) gate.
// Covers pure helper rules, LocalServer behaviours (insert/remove/sounds,
// comparator, break drops, wall/ceiling placement, support break, editing,
// wax, NBT/save hooks) and tile-renderer decode/build.
// Run: node tests/test-bookshelf-signs263.mjs
import fs from 'node:fs';
import {
  BOOKSHELF263, HANGING_SIGN263, bookshelfFacing263, bookshelfSlotFromHit263,
  bookshelfSlotAt263, bookshelfProps263, bookshelfOccupiedMask263,
  bookshelfOccupiedCount263, bookshelfComparatorOutput263, isBookshelfBookName263,
  isBookshelfBookStack263, isEnchantedBookStack263, bookshelfInteractionSound263,
  normalizeBookshelfItems263, bookshelfUseSlot263, bookshelfItemsNbt263,
  bookshelfItemsFromNbt263, hangingSignWood263, isHangingSign263,
  isWallHangingSign263, hangingSignBlockName263, hangingSignItemName263,
  hangingSignSoundEvent263, hangingSignRotation263, hangingSignFacing263,
  hangingSignPlacement263, hangingSignSupportOk263, hangingSignCanPlaceBelow263,
  createHangingSignData263, hangingSignEditLines263, applyHangingSignEdit263,
  waxHangingSign263, hangingSignPlainNbt263, hangingSignFromPlainNbt263,
} from '../app/js/world/bookshelfSigns263.js';
import { LocalServer } from '../app/js/local/server.js';
import {
  initIds263, blockState263FromCell,
} from '../app/js/world/ids263.js';
import {
  initBlocks263, stateWith263, describeState263, blockForState,
} from '../app/js/world/blocks263.js';
import { initItems263 } from '../app/js/world/items263.js';
import { initBlocks } from '../app/js/world/blocks.js';
import { initItemDefaults263 } from '../app/js/world/itemDefaults263.js';
import { hasSoundEvent263, soundCategory263 } from '../app/js/audio/sound263.js';
import { TileEntityRenderer } from '../app/js/render/tile-renderer.js';
import * as EntityModels from '../app/js/render/entity-models.js';
import { setModelDevice } from '../app/js/render/boxmodel.js';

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
const item = (id, extra = {}) => ({ id, count: 1, damage: 0, nbt: null, ...extra });
const itemId = (name) => { const r = items18.find((x) => x.name === name); return r ? r.id : null; };
const nameOfStack = (st) => (st && st.id === itemId('enchanted_book')) ? 'enchanted_book' : (st && st.id === itemId('book')) ? 'book' : 'stone';

// ===========================================================================
// 1. pure chiseled bookshelf helpers
// ===========================================================================
{
  eq('bookshelf has 6 slots (2 rows x 3 cols)', BOOKSHELF263.slots, 6);
  for (const action of ['insert', 'pickup', 'place', 'break', 'hit', 'step', 'fall']) {
    const ev = BOOKSHELF263.sounds[action];
    ok(`bookshelf sound ${action} is real 26.3 block event`, hasSoundEvent263(ev) && soundCategory263(ev) === 'block', ev);
  }
  ok('enchanted insert/pickup sound names are real',
    hasSoundEvent263('block.chiseled_bookshelf.insert.enchanted') && hasSoundEvent263('block.chiseled_bookshelf.pickup.enchanted'));

  eq('facing numeric north', bookshelfFacing263(2), 'north');
  eq('facing numeric south', bookshelfFacing263(0), 'south');
  eq('facing invalid falls back north', bookshelfFacing263('bogus'), 'north');

  // 2x3 slot hit mapping: slot 0 top-left as seen from the front.
  eq('north top-left is slot 0', bookshelfSlotFromHit263('north', 0.9, 0.8, 0.5), 0);
  eq('north top-mid is slot 1', bookshelfSlotFromHit263('north', 0.5, 0.8, 0.5), 1);
  eq('north top-right is slot 2', bookshelfSlotFromHit263('north', 0.1, 0.8, 0.5), 2);
  eq('north bottom-left is slot 3', bookshelfSlotFromHit263('north', 0.9, 0.2, 0.5), 3);
  eq('north bottom-right is slot 5', bookshelfSlotFromHit263('north', 0.1, 0.2, 0.5), 5);
  eq('south top-left is slot 0 (x small)', bookshelfSlotFromHit263('south', 0.1, 0.8, 0.5), 0);
  eq('south bottom-right is slot 5 (x large)', bookshelfSlotFromHit263('south', 0.9, 0.2, 0.5), 5);
  eq('east top-left is slot 0 (z large)', bookshelfSlotFromHit263('east', 0.5, 0.8, 0.9), 0);
  eq('east top-right is slot 2 (z small)', bookshelfSlotFromHit263('east', 0.5, 0.8, 0.1), 2);
  eq('west top-left is slot 0 (z small)', bookshelfSlotFromHit263('west', 0.5, 0.8, 0.1), 0);
  eq('west top-right is slot 2 (z large)', bookshelfSlotFromHit263('west', 0.5, 0.8, 0.9), 2);
  eq('out of block hit returns -1', bookshelfSlotFromHit263('north', 1.5, 0.5, 0.5), -1);
  eq('NaN hit returns -1', bookshelfSlotFromHit263('north', NaN, 0.5, 0.5), -1);
  eq('slotAt(0,0) top-left 0', bookshelfSlotAt263(0, 0), 0);
  eq('slotAt(2,0) top-right 2', bookshelfSlotAt263(2, 0), 2);
  eq('slotAt(0,1) bottom-left 3', bookshelfSlotAt263(0, 1), 3);

  const props = bookshelfProps263('south', 0b100101);
  eq('props facing', props.facing, 'south');
  eq('props slot 0 occupied', props.slot_0_occupied, 'true');
  eq('props slot 1 empty', props.slot_1_occupied, 'false');
  eq('props slot 2 occupied', props.slot_2_occupied, 'true');
  eq('props slot 5 occupied', props.slot_5_occupied, 'true');
  eq('occupied mask round trip', bookshelfOccupiedMask263(props), 0b100101);
  eq('occupied count', bookshelfOccupiedCount263(props), 3);
  eq('mask count', bookshelfOccupiedCount263(bookshelfProps263('north', 0b111111)), 6);
  eq('props parse boolean values too', bookshelfOccupiedMask263({ slot_0_occupied: true, slot_4_occupied: true }), 0b10001);

  eq('comparator output equals number of books', bookshelfComparatorOutput263([item(340), null, item(340), null, null, item(340)]), 3);
  eq('comparator from mask popcounts bits', bookshelfComparatorOutput263(null, 0b100101), 3);
  eq('comparator from props', bookshelfComparatorOutput263(bookshelfProps263('north', 0b111)), 3);
  eq('comparator empty is 0', bookshelfComparatorOutput263([]), 0);
  eq('comparator full is 6', bookshelfComparatorOutput263([1, 2, 3, 4, 5, 6]), 6);

  for (const n of ['book', 'enchanted_book', 'writable_book', 'written_book', 'knowledge_book', 'minecraft:book'])
    ok(`book name ${n} accepted`, isBookshelfBookName263(n));
  for (const n of ['stone', 'dirt', 'oak_planks', 'paper', ''])
    ok(`non-book name ${JSON.stringify(n)} rejected`, !isBookshelfBookName263(n));
  ok('book stack accepted', isBookshelfBookStack263(item(340), () => 'book'));
  ok('enchanted book detected', isEnchantedBookStack263(item(403), () => 'enchanted_book'));
  eq('normal insert sound', bookshelfInteractionSound263(item(340), 'insert', () => 'book'), 'block.chiseled_bookshelf.insert');
  eq('enchanted insert sound', bookshelfInteractionSound263(item(403), 'insert', () => 'enchanted_book'), 'block.chiseled_bookshelf.insert.enchanted');
  eq('normal pickup sound', bookshelfInteractionSound263(item(340), 'remove', () => 'book'), 'block.chiseled_bookshelf.pickup');
  eq('enchanted pickup sound', bookshelfInteractionSound263(item(403), 'remove', () => 'enchanted_book'), 'block.chiseled_bookshelf.pickup.enchanted');

  const norm = normalizeBookshelfItems263([item(340), null, item(403), null, null, null]);
  eq('normalize keeps 6 slots', norm.length, 6);
  eq('normalize pads missing tail', normalizeBookshelfItems263([item(340)]).slice(1).every((x) => x === null), true);

  // insert into empty slot
  let res = bookshelfUseSlot263(new Array(6).fill(null), 2, item(340), () => 'book');
  ok('insert book into empty slot ok', res.ok && res.action === 'insert' && res.sound === 'block.chiseled_bookshelf.insert');
  eq('insert stores one copy', res.items[2]?.count, 1);
  eq('insert returns no previous', res.previous, null);
  // occupied slot cannot be overwritten; click removes it
  res = bookshelfUseSlot263(res.items, 2, item(itemId('enchanted_book')), nameOfStack);
  ok('occupied slot removes instead of replacing', res.ok && res.action === 'remove' && res.items[2] === null);
  eq('remove returns previous stack', res.previous?.id, itemId('book'));
  eq('remove pickup sound', res.sound, 'block.chiseled_bookshelf.pickup');
  // enchanted insert/remove sounds
  res = bookshelfUseSlot263(new Array(6).fill(null), 0, item(itemId('enchanted_book')), nameOfStack);
  eq('enchanted insert sound selected', res.sound, 'block.chiseled_bookshelf.insert.enchanted');
  res = bookshelfUseSlot263(res.items, 0, null, nameOfStack);
  eq('enchanted pickup sound selected', res.sound, 'block.chiseled_bookshelf.pickup.enchanted');
  // non-book and empty hand on empty slot do nothing
  ok('non-book on empty slot refused', !bookshelfUseSlot263(new Array(6).fill(null), 1, item(1), () => 'stone').ok);
  ok('empty hand on empty slot refused', !bookshelfUseSlot263(new Array(6).fill(null), 1, null).ok);
  ok('invalid slot refused', !bookshelfUseSlot263(new Array(6).fill(null), 6, item(340), () => 'book').ok);

  const nbt = bookshelfItemsNbt263([item(itemId('book')), null, item(itemId('enchanted_book')), null, null, item(itemId('book'))], nameOfStack);
  eq('bookshelf NBT has three item entries', nbt.length, 3);
  eq('NBT entry slot 0', nbt[0].Slot + '/' + nbt[0].id + '/' + nbt[0].Count, '0/minecraft:book/1');
  eq('NBT entry slot 2 enchanted book', nbt[1].Slot + '/' + nbt[1].id, '2/minecraft:enchanted_book');
  const fromNbt = bookshelfItemsFromNbt263(nbt, ({ slot, id, count }) => ({ id: id === 'enchanted_book' ? itemId('enchanted_book') : itemId('book'), count, slot }));
  eq('bookshelf NBT round trip restores slot 2', fromNbt[2]?.id, itemId('enchanted_book'));
  eq('bookshelf NBT round trip restores slot 5', fromNbt[5]?.id, itemId('book'));
  eq('bookshelf NBT empty slot stays null', fromNbt[1], null);
  const wrapped = bookshelfItemsFromNbt263({ type: 9, value: [{ Slot: { type: 1, value: 4 }, id: { type: 8, value: 'minecraft:book' }, Count: { type: 1, value: 1 } }] },
    ({ id, count }) => ({ id: id === 'book' ? 340 : 0, count }));
  eq('bookshelf NBT accepts typed {value} tags', wrapped[4]?.id, 340);
}

// ===========================================================================
// 2. pure hanging sign helpers
// ===========================================================================
{
  eq('hanging sign wood oak', hangingSignWood263('oak_hanging_sign'), 'oak');
  eq('hanging sign wood cherry wall', hangingSignWood263('minecraft:cherry_wall_hanging_sign'), 'cherry');
  eq('hanging sign wood rejects normal sign', hangingSignWood263('oak_sign'), null);
  eq('isHangingSign263', isHangingSign263('bamboo_hanging_sign'), true);
  eq('isWallHangingSign263', isWallHangingSign263('bamboo_wall_hanging_sign'), true);
  eq('wall hanging sign is not ceiling', isWallHangingSign263('bamboo_hanging_sign'), false);
  eq('hanging block name wall', hangingSignBlockName263('crimson', true), 'crimson_wall_hanging_sign');
  eq('hanging block name ceiling', hangingSignBlockName263('crimson', false), 'crimson_hanging_sign');
  eq('hanging sign item name from wall block', hangingSignItemName263('pale_oak_wall_hanging_sign'), 'pale_oak_hanging_sign');
  for (const wood of HANGING_SIGN263.woods) {
    const ev = hangingSignSoundEvent263(wood + '_hanging_sign', 'place');
    ok(`hanging sign sound for ${wood} is real 26.3`, hasSoundEvent263(ev) && soundCategory263(ev) === 'block', ev);
    ok(`hanging sign break event for ${wood} is real`, hasSoundEvent263(hangingSignSoundEvent263(wood + '_hanging_sign', 'break')));
  }
  eq('cherry sound uses cherry wood family', hangingSignSoundEvent263('cherry_hanging_sign', 'place'), 'block.cherry_wood_hanging_sign.place');
  eq('nether sound uses nether wood family', hangingSignSoundEvent263('warped_wall_hanging_sign', 'break'), 'block.nether_wood_hanging_sign.break');
  eq('bamboo sound uses bamboo wood family', hangingSignSoundEvent263('bamboo_hanging_sign', 'step'), 'block.bamboo_wood_hanging_sign.step');
  eq('waxed fail event real', hasSoundEvent263(hangingSignSoundEvent263('oak_hanging_sign', 'waxed_fail')), true);

  eq('rotation yaw 0 -> 8', hangingSignRotation263(0), 8);
  eq('rotation yaw 180 -> 0', hangingSignRotation263(180), 0);
  eq('rotation yaw -90 -> 4', hangingSignRotation263(-90), 4);
  eq('rotation yaw 90 -> 12', hangingSignRotation263(90), 12);
  eq('facing numeric 2 north', hangingSignFacing263(2), 'north');
  eq('facing string west', hangingSignFacing263('minecraft:west'), 'west');

  let p = hangingSignPlacement263('oak', 2, 0, { x: 1, y: 64, z: 2, hasSupport: true });
  ok('wall placement north face ok', p.ok && p.wall && p.block === 'oak_wall_hanging_sign' && p.tx === 1 && p.tz === 2);
  eq('wall placement facing matches clicked face', p.props.facing, 'north');
  eq('wall placement waterlogged false', p.props.waterlogged, 'false');
  p = hangingSignPlacement263('spruce', 5, 0, { x: 1, y: 64, z: 2, hasSupport: false });
  ok('wall placement refused without support', !p.ok && p.reason === 'no_support');
  p = hangingSignPlacement263('cherry', 0, 90, { x: 1, y: 63, z: 2, canPlaceHanging: true, inWater: true });
  ok('ceiling placement below ok', p.ok && !p.wall && p.block === 'cherry_hanging_sign');
  eq('ceiling placement rotation from yaw', p.props.rotation, String(hangingSignRotation263(90)));
  eq('ceiling attached false default', p.props.attached, 'false');
  eq('ceiling waterlogged from water', p.props.waterlogged, 'true');
  p = hangingSignPlacement263('cherry', 0, 0, { x: 1, y: 63, z: 2, canPlaceHanging: false });
  ok('ceiling placement refused without ceiling', !p.ok && p.reason === 'no_ceiling');
  p = hangingSignPlacement263('cherry', 1, 0, { x: 1, y: 63, z: 2 });
  ok('face 1 without ceiling context refused', !p.ok && p.reason === 'bad_face');
  p = hangingSignPlacement263('cherry', 1, 0, { x: 1, y: 63, z: 2, canPlaceHanging: true });
  ok('face 1 with ceiling context allowed (ceiling chain)', p.ok && p.block === 'cherry_hanging_sign');

  // support checks
  const getBlock = (map) => (x, y, z) => map[x + ',' + y + ',' + z] || '';
  const solid = (x, y, z, bn) => !!bn && !isHangingSign263(bn);
  let map = { '0,64,1': 'oak_hanging_sign' };
  ok('wall sign needs support behind (south side +z)', !hangingSignSupportOk263('oak_wall_hanging_sign', { facing: 'north' }, getBlock(map), 0, 64, 0, solid));
  map['0,64,1'] = 'stone';
  ok('wall sign survives with solid block behind', hangingSignSupportOk263('oak_wall_hanging_sign', { facing: 'north' }, getBlock(map), 0, 64, 0, solid));
  map = { '0,65,0': 'stone' };
  ok('ceiling sign survives under solid ceiling', hangingSignSupportOk263('oak_hanging_sign', { rotation: '0' }, getBlock(map), 0, 64, 0, solid));
  map = { '0,65,0': 'oak_hanging_sign' };
  ok('ceiling sign can chain to a hanging sign above', hangingSignSupportOk263('oak_hanging_sign', { rotation: '0' }, getBlock(map), 0, 64, 0, solid));
  map = {};
  ok('ceiling sign falls with air above', !hangingSignSupportOk263('oak_hanging_sign', { rotation: '0' }, getBlock(map), 0, 64, 0, solid));
  ok('wall sign is not hanging-sign support above ceiling', !hangingSignCanPlaceBelow263('oak_hanging_sign', {}, getBlock({ '0,65,0': 'oak_wall_hanging_sign' }), 0, 64, 0, solid));
  ok('can place under hanging sign above', hangingSignCanPlaceBelow263('oak_hanging_sign', {}, getBlock({ '0,65,0': 'oak_hanging_sign' }), 0, 64, 0, solid));

  // text editing / wax / NBT
  let data = createHangingSignData263({});
  eq('new hanging sign has 4 empty front lines', data.front.lines.length, 4);
  eq('new hanging sign default colour black', data.front.color, 'black');
  eq('new hanging sign not waxed', data.waxed, false);
  const parsed = hangingSignEditLines263([JSON.stringify({ text: 'Hello' }), 'World', '{"text":"C","extra":[{"text":"D"}]}', '']);
  eq('edit lines parse JSON chat components', parsed.join('|'), 'Hello|World|CD|');
  eq('edit lines cap at 4', hangingSignEditLines263(['a', 'b', 'c', 'd', 'e']).join(''), 'abcd');
  eq('non-array edit refused', hangingSignEditLines263('nope'), null);
  let applied = applyHangingSignEdit263(data, 'front', ['Line 1', 'Line 2', '', ''], { color: 'red', glowing: true });
  ok('apply front edit ok', applied.ok && applied.changed && applied.side === 'front');
  eq('front line updated', applied.data.front.lines[0], 'Line 1');
  eq('front color updated', applied.data.front.color, 'red');
  eq('front glow updated', applied.data.front.glowing, true);
  applied = applyHangingSignEdit263(applied.data, 'back', ['Back'], { color: 'blue' });
  ok('apply back edit ok', applied.ok && applied.data.back.lines[0] === 'Back' && applied.data.back.color === 'blue');
  eq('front keeps lines after back edit', applied.data.front.lines[1], 'Line 2');
  const waxed = waxHangingSign263(applied.data, true);
  eq('waxed flag set', waxed.waxed, true);
  const refused = applyHangingSignEdit263(waxed, 'front', ['X']);
  ok('waxed sign refuses edits', !refused.ok && refused.reason === 'waxed' && refused.sound === 'block.hanging_sign.waxed_interact_fail');
  eq('waxed sign data unchanged', refused.data.front.lines[0], 'Line 1');
  ok('unwax restores editing', applyHangingSignEdit263(waxHangingSign263(waxed, false), 'front', ['New']).ok);

  const plain = hangingSignPlainNbt263(waxed);
  ok('plain NBT has front/back text and waxed', plain.is_waxed === true && plain.front_text.messages.length === 4 &&
    plain.back_text.messages[0].includes('Back') && plain.front_text.color === 'red' && plain.front_text.has_glowing_text === true);
  const back = hangingSignFromPlainNbt263(plain);
  eq('plain NBT round trip front line', back.front.lines[0], 'Line 1');
  eq('plain NBT round trip front line 2', back.front.lines[1], 'Line 2');
  eq('plain NBT round trip back line', back.back.lines[0], 'Back');
  eq('plain NBT round trip colour', back.back.color, 'blue');
  eq('plain NBT round trip glow', back.front.glowing, true);
  eq('plain NBT round trip waxed', back.waxed, true);
  // typed NBT tag form ({front_text:{messages:{value:[...]}}})
  const typed = hangingSignFromPlainNbt263({
    v: {
      is_waxed: { value: 1 }, front_text: { color: { value: 'green' }, has_glowing_text: { value: 1 }, messages: { value: ['{"text":"Hi"}'] } },
      back_text: { color: 'white', messages: [] },
    },
  });
  eq('typed NBT front line', typed.front.lines[0], 'Hi');
  eq('typed NBT front colour', typed.front.color, 'green');
  eq('typed NBT glowing', typed.front.glowing, true);
  eq('typed NBT waxed', typed.waxed, true);
}

// ===========================================================================
// 3. LocalServer chiseled bookshelf + hanging sign behaviours
// ===========================================================================
function makeServer() {
  const s = Object.create(LocalServer.prototype);
  const native = new Map();
  const sent = [], sounds = [], drops = [];
  const player = { x: 2.5, y: 64, z: 2.5, yaw: 0, pitch: 0 };
  s.pos = player;
  s.sneaking = false; s.gameMode = 0;
  s.rules = { doTileDrops: true };
  s.bookshelves = new Map(); s.hangingSigns = new Map(); s.signs = new Map();
  s.bookshelves = new Map();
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
    s.setBlockStateCalls.push({ x, y, z, state263: stt });
    return true;
  };
  s.setBlockStateCalls = [];
  s.setBlock = (x, y, z, cell, opts = {}) => {
    const k = x + ',' + y + ',' + z;
    let stt = opts.state263 !== undefined ? (opts.state263 | 0) : 0;
    if (opts.state263 === undefined && cell) { try { stt = blockState263FromCell(cell) | 0; } catch { stt = 0; } }
    if (!stt) native.delete(k); else native.set(k, stt);
    if (!opts.noSupport) { try { s.checkSSAround263(x, y, z); } catch (e) { s.supportErr = e; } }
    return true;
  };
  s.isOpaqueCube = (x, y, z) => { const stt = native.get(x + ',' + y + ',' + z) | 0; if (!stt) return false; const b = blockForState(stt); return !!b && !/air|water|lava/.test(b.name); };
  s.isCreative = () => false;
  s.syncInventory = () => {};
  s.markDirty = () => {};
  s.notifyRS = () => {};
  s.spawnDrop = (x, y, z, it) => { drops.push({ x, y, z, it }); return 1000 + drops.length; };
  s.send = (p) => sent.push(p);
  s.playSoundEvent263 = (ev, x, y, z, vol, pitch) => { sounds.push({ ev, x, y, z, vol, pitch }); sent.push({ name: 'named_sound_effect', soundName: ev, x, y, z, volume: vol, pitch }); };
  s.itemBareName263 = (st) => { const it = items18.find((x) => x.id === (st && st.id)); return it ? it.name : (st && st.name) || ''; };
  s.itemId263ForDrop = (name) => { const it = items18.find((x) => x.name === name); return it ? it.id : null; };
  s.itemIdOf = (name) => { const it = items18.find((x) => x.name === name); return it ? it.id : null; };
  s.putState = (x, y, z, stt) => { native.set(x + ',' + y + ',' + z, stt); };
  s.native = native;
  return s;
}

{
  const s = makeServer();
  const x = 1, y = 64, z = 1;
  const bsState = stateWith263('chiseled_bookshelf', bookshelfProps263('north', 0));
  s.putState(x, y, z, bsState);
  s.putState(x, y + 1, z, stateWith263('oak_planks', {}));
  const book = item(itemId('book'), { count: 1 });
  s.sinv.main[0] = book;
  // north shelf: left-top slot 0 is +X (cx 14..15), top (cy >= 8)
  let used = s.chiseledBookshelfUse(x, y, z, book, { face: 2, cx: 14, cy: 12, cz: 8 });
  ok('server inserts book into chiseled bookshelf slot 0', used === true);
  eq('book consumed from hand', book.count, 0);
  let entry = s.bookshelves.get(x + ',' + y + ',' + z);
  eq('stored slot 0 is the book', entry?.items[0]?.id, itemId('book'));
  eq('lastInteractedSlot is 0', entry?.lastInteractedSlot, 0);
  let nb = s.nativeBlock263At(x, y, z);
  eq('blockstate slot_0_occupied true after insert', nb.props.slot_0_occupied, 'true');
  eq('blockstate slot_1_occupied false', nb.props.slot_1_occupied, 'false');
  ok('insert plays real insert sound', s.sounds.some((q) => q.ev === 'block.chiseled_bookshelf.insert' && near(q.x, 1.5) && near(q.y, 64.5)));
  eq('comparator output after one book = 1', s.measureContainer(x, y, z), 1);

  // clicking the same (occupied) slot removes it even with a non-book in hand
  s.drops.length = 0; s.sounds.length = 0;
  used = s.chiseledBookshelfUse(x, y, z, item(itemId('stone')), { face: 2, cx: 14, cy: 12, cz: 8 });
  ok('server removes book from occupied slot', used === true);
  eq('removed book drops at block centre', s.drops[0]?.it?.id + '@' + s.drops[0]?.x + ',' + s.drops[0]?.y + ',' + s.drops[0]?.z, itemId('book') + '@1.5,64.5,1.5');
  eq('slot 0 empty after remove', s.bookshelves.get(x + ',' + y + ',' + z).items[0], null);
  eq('blockstate slot_0_occupied false after remove', s.nativeBlock263At(x, y, z).props.slot_0_occupied, 'false');
  ok('remove plays real pickup sound', s.sounds.some((q) => q.ev === 'block.chiseled_bookshelf.pickup'));
  eq('comparator output after remove = 0', s.measureContainer(x, y, z), 0);

  // enchanted book sounds + different slot (bottom-mid = slot 4):
  // north bottom-mid x ~ .5 (cx 8), y bottom (cy 4)
  const ench = item(itemId('enchanted_book'));
  s.sounds.length = 0;
  used = s.chiseledBookshelfUse(x, y, z, ench, { face: 2, cx: 8, cy: 4, cz: 8 });
  ok('enchanted book insert works', used && ench.count === 0);
  ok('enchanted insert uses .enchanted sound', s.sounds.some((q) => q.ev === 'block.chiseled_bookshelf.insert.enchanted'), JSON.stringify(s.sounds.map((q) => q.ev)));
  s.sounds.length = 0;
  used = s.chiseledBookshelfUse(x, y, z, null, { face: 2, cx: 8, cy: 4, cz: 8 });
  ok('enchanted book remove uses .enchanted pickup sound', used && s.sounds.some((q) => q.ev === 'block.chiseled_bookshelf.pickup.enchanted'));

  // non-book on empty slot returns false, top/bottom face returns false
  const stone = item(itemId('stone'));
  s.sinv.main[0] = stone;
  ok('non-book on empty slot refused', s.chiseledBookshelfUse(x, y, z, stone, { face: 2, cx: 14, cy: 12, cz: 8 }) === false);
  ok('top face does not select a slot', s.chiseledBookshelfUse(x, y, z, book, { face: 1, cx: 8, cy: 15, cz: 8 }) === false);

  // two occupied slots -> comparator output 2
  s.chiseledBookshelfUse(x, y, z, item(itemId('book')), { face: 2, cx: 14, cy: 12, cz: 8 });
  s.chiseledBookshelfUse(x, y, z, item(itemId('book')), { face: 2, cx: 8, cy: 12, cz: 8 });
  eq('comparator output with two books = 2', s.measureContainer(x, y, z), 2);
  eq('comparator output full shelf = 6', bookshelfComparatorOutput263(bookshelfProps263('north', 0b111111)), 6);

  // applyBlockEntity kind bookshelf restores items
  const s2 = makeServer();
  s2.applyBlockEntity(5, 64, 5, { kind: 'bookshelf', items: [item(itemId('book')), null, null, null, null, item(itemId('writable_book'))] });
  eq('applyBlockEntity bookshelf restores 6 slots', normalizeBookshelfItems263(s2.bookshelves.get('5,64,5')?.items)[5]?.id, itemId('writable_book'));
}

// ---- hanging signs on the server ------------------------------------------
{
  const s = makeServer();
  const supportX = 2, supportY = 64, supportZ = 2;
  s.putState(supportX, supportY, supportZ, stateWith263('stone', {}));
  const held = item(itemId('oak_hanging_sign'), { count: 1 });
  s.sinv.main[0] = held;
  // face 0 (down): target is below the clicked ceiling block
  const placed = s.tryPlaceBookshelfOrHangingSign263(held, supportX, supportY, supportZ, 0, { face: 0 });
  ok('ceiling hanging sign placed below clicked ceiling', placed === true);
  const key = supportX + ',' + (supportY - 1) + ',' + supportZ;
  let nb = s.nativeBlock263At(supportX, supportY - 1, supportZ);
  ok('placed block is oak_hanging_sign', nb.name === 'oak_hanging_sign', nb.name);
  eq('placed state attached false', nb.props.attached, 'false');
  eq('placed state rotation from player yaw 0 -> 8', nb.props.rotation, '8');
  ok('hanging sign map entry created', s.hangingSigns.has(key));
  eq('held sign item consumed', held.count, 0);
  ok('place sends real block.hanging_sign.place', s.sounds.some((q) => q.ev === 'block.hanging_sign.place'));
  ok('place sends update_sign with 4 empty lines', s.sent.some((p) => p.name === 'update_sign' && p.lines.length === 4));
  ok('place sends tile_entity_data action 8', s.sent.some((p) => p.name === 'tile_entity_data' && p.action === 8 && p.nbtData?.front_text));
  ok('place opens the sign editor', s.sent.some((p) => p.name === 'open_sign_entity' && p.location.x === supportX && p.location.y === supportY - 1));

  // edit front through the sign UI packet
  s.sent.length = 0;
  s.onSign({ location: { x: supportX, y: supportY - 1, z: supportZ }, lines: ['Hello', 'Hanging', '', 'Sign'] });
  let data = s.hangingSigns.get(key);
  eq('sign edit stores front lines', data.front.lines.join('/'), 'Hello/Hanging//Sign');
  ok('sign edit sends update_sign back', s.sent.some((p) => p.name === 'update_sign' && p.lines[1].includes('Hanging')));
  ok('sign edit sends full block entity data', s.sent.some((p) => p.name === 'tile_entity_data' && p.action === 8 && p.nbtData.front_text.messages[0].includes('Hello')));
  // right-click opens editor seeded with existing lines
  s.sent.length = 0;
  ok('right-click opens hanging sign editor', s.openHangingSignEditor(supportX, supportY - 1, supportZ) === true);
  ok('editor receives existing front lines first', s.sent.findIndex((p) => p.name === 'update_sign') < s.sent.findIndex((p) => p.name === 'open_sign_entity'));
  eq('editor cache lines are the stored front lines', s.sent.find((p) => p.name === 'update_sign').lines[0], JSON.stringify({ text: 'Hello' }));

  // back side edit + NBT save shape
  s.onSign({ location: { x: supportX, y: supportY - 1, z: supportZ }, side: 'back', lines: ['Defaced'] });
  data = s.hangingSigns.get(key);
  eq('back side edit stored', data.back.lines[0], 'Defaced');
  const nbt = hangingSignPlainNbt263(data);
  eq('saved NBT front line', JSON.parse(nbt.front_text.messages[0]).text, 'Hello');
  eq('saved NBT back line', JSON.parse(nbt.back_text.messages[0]).text, 'Defaced');

  // waxing through sneak + honeycomb, and waxed interact fail
  s.sneaking = true;
  const honey = item(itemId('honeycomb'), { count: 2 });
  s.sinv.main[0] = honey;
  s.sounds.length = 0; s.sent.length = 0;
  // call the onPlace branch context via openHangingSignEditor after directly waxing is not enough;
  // exercise the wax path through onPlace's hanging-sign branch.
  const clicked = s.nativeBlock263At(supportX, supportY - 1, supportZ);
  ok('hanging sign native name detected at edit pos', isHangingSign263(clicked.name));
  s.hangingSigns.set(key, waxHangingSign263(data, true));
  s.sneaking = false; s.sent.length = 0; s.sounds.length = 0;
  ok('waxed right-click is consumed', s.openHangingSignEditor(supportX, supportY - 1, supportZ) === true);
  ok('waxed sign plays waxed interact fail sound', s.sounds.some((q) => q.ev === 'block.hanging_sign.waxed_interact_fail'));
  ok('waxed sign does not open editor', !s.sent.some((p) => p.name === 'open_sign_entity'));
  s.onSign({ location: { x: supportX, y: supportY - 1, z: supportZ }, lines: ['Cheat'] });
  eq('waxed sign rejects onSign edits', s.hangingSigns.get(key).front.lines[0], 'Hello');

  // support break drops the sign and clears block/data
  s.hangingSigns.set(key, waxHangingSign263(data, false));
  s.drops.length = 0; s.sounds.length = 0;
  s.setBlock(supportX, supportY, supportZ, 0, { state263: 0 });
  ok('breaking ceiling support removes hanging sign block', s.nativeBlock263At(supportX, supportY - 1, supportZ).air === true);
  ok('support break drops the hanging sign item', s.drops.some((d) => d.it.id === itemId('oak_hanging_sign') && d.x === supportX + 0.5 && d.y === supportY - 0.5));
  ok('support break plays hanging sign break sound', s.sounds.some((q) => q.ev === 'block.hanging_sign.break'));
  ok('support break clears hanging sign data', !s.hangingSigns.has(key));

  // wall hanging sign placement + support break
  const s2 = makeServer();
  s2.pos = { x: 4.5, y: 64, z: 5.5, yaw: 0, pitch: 0 };
  s2.putState(4, 64, 4, stateWith263('oak_planks', {}));
  const wHeld = item(itemId('spruce_hanging_sign'), { count: 1 });
  s2.sinv.main[0] = wHeld;
  const wPlaced = s2.tryPlaceBookshelfOrHangingSign263(wHeld, 4, 64, 4, 2, { face: 2 });
  ok('wall hanging sign placed on north face', wPlaced === true);
  const wn = s2.nativeBlock263At(4, 64, 3);
  ok('wall block is spruce_wall_hanging_sign facing north', wn.name === 'spruce_wall_hanging_sign' && wn.props.facing === 'north', JSON.stringify(wn));
  ok('wall place plays spruce place sound', s2.sounds.some((q) => q.ev === 'block.hanging_sign.place'));
  s2.drops.length = 0; s2.sounds.length = 0;
  s2.setBlock(4, 64, 4, 0, { state263: 0 });
  ok('breaking wall support removes wall hanging sign', s2.nativeBlock263At(4, 64, 3).air === true);
  ok('wall support break drops spruce_hanging_sign', s2.drops.some((d) => d.it.id === itemId('spruce_hanging_sign')));
  ok('wall sign data cleared', !s2.hangingSigns.has('4,64,3'));
  ok('wall support break plays break sound', s2.sounds.some((q) => q.ev === 'block.hanging_sign.break'));

  // bookshelf placement via held item
  const s3 = makeServer();
  s3.pos = { x: 2.5, y: 64, z: 2.5, yaw: 0, pitch: 0 };
  s3.putState(2, 63, 2, stateWith263('stone', {}));
  const bHeld = item(itemId('chiseled_bookshelf'), { count: 1 });
  s3.sinv.main[0] = bHeld;
  ok('chiseled bookshelf item places', s3.tryPlaceBookshelfOrHangingSign263(bHeld, 2, 63, 2, 1, { face: 1 }) === true);
  const bn = s3.nativeBlock263At(2, 64, 2);
  ok('placed block is chiseled_bookshelf facing the placer', bn.name === 'chiseled_bookshelf' && bn.props.facing === 'north', JSON.stringify(bn));
  ok('bookshelf place uses real place sound', s3.sounds.some((q) => q.ev === 'block.chiseled_bookshelf.place'));
  ok('bookshelf map entry initialised with 6 empty slots', s3.bookshelves.get('2,64,2')?.items?.length === 6);
  eq('bookshelf item consumed', bHeld.count, 0);

  // applyBlockEntity hanging_sign
  const s4 = makeServer();
  s4.applyBlockEntity(7, 64, 7, { kind: 'hanging_sign', front: { lines: ['A', 'B'], color: 'gold', glowing: true }, back: { lines: ['C'], color: 'aqua' }, waxed: true });
  const hs4 = s4.hangingSigns.get('7,64,7');
  ok('applyBlockEntity hanging_sign stores front/back/wax', hs4 && hs4.front.lines[1] === 'B' && hs4.back.lines[0] === 'C' && hs4.waxed === true && hs4.front.color === 'gold');
}

// ===========================================================================
// 4. persistence + server wiring guards
// ===========================================================================
{
  const src = fs.readFileSync(root + 'app/js/local/server.js', 'utf8');
  ok('chunk NBT writes chiseled_bookshelf block entity items', /be\('minecraft:chiseled_bookshelf',[^)]*Items:\s*new NbtList/.test(src));
  ok('chunk NBT writes hanging_sign block entity text', /be\('minecraft:hanging_sign',[\s\S]{0,500}front_text:/.test(src));
  ok('chunk restore reads chiseled_bookshelf items', /name === 'chiseled_bookshelf'[\s\S]{0,500}bookshelfItemsFromNbt263/.test(src));
  ok('chunk restore reads hanging_sign NBT', /name === 'hanging_sign'[\s\S]{0,300}hangingSignFromPlainNbt263/.test(src));
  ok('JSON save includes bookshelves + hangingSigns', /bookshelves:\s*this\.bookshelves \? Object\.fromEntries\(this\.bookshelves\)/.test(src) && /hangingSigns:\s*this\.hangingSigns \? Object\.fromEntries\(this\.hangingSigns\)/.test(src));
  ok('dimension pack includes bookshelves + hangingSigns', /bookshelves:\s*m\(src\.bookshelves\), hangingSigns:\s*m\(src\.hangingSigns\)/.test(src));
  ok('server hooks chiseled_bookshelf interaction', /clickedName263 === 'chiseled_bookshelf'/.test(src));
  ok('server hooks hanging sign interaction', /isHangingSign263\(clickedName263\)/.test(src));
  ok('server writes exact 26.3 states for shelf/sign', /setBlockState263\(tx, ty, tz, stt, bid\)/.test(src));
  const rsrc = fs.readFileSync(root + 'app/js/render/tile-renderer.js', 'utf8');
  ok('renderer has chiseled shelf + hanging sign builders', /case 'chiseled_bookshelf'/.test(rsrc) && /case 'hanging_sign'/.test(rsrc));
  ok('renderer decodes hanging sign block entity text', /t\.type === 'hanging_sign' && \(data\.front_text/.test(rsrc));
  const ssrc = fs.readFileSync(root + 'app/js/gui/screens/sign.js', 'utf8');
  ok('sign editor seeds existing sign lines', /tileRenderer\.signs\.get/.test(ssrc));
}

// ===========================================================================
// 5. tile renderer decode/build
// ===========================================================================
{
  const { TileEntityRenderer: TER } = await import('../app/js/render/tile-renderer.js');
  const shelfState = stateWith263('chiseled_bookshelf', bookshelfProps263('east', 0b000011));
  const signState = stateWith263('oak_wall_hanging_sign', { facing: 'west', waterlogged: 'false' });
  const ceilState = stateWith263('cherry_hanging_sign', { attached: 'false', rotation: '3', waterlogged: 'false' });
  const world = {
    getState263(x, y, z) {
      if ((x === 0 || x === 3) && y === 64 && (z === 0 || z === 3)) return shelfState;
      if ((x === 1 || x === 4) && y === 64 && (z === 0 || z === 3)) return signState;
      if ((x === 2 || x === 5) && y === 64 && (z === 0 || z === 3)) return ceilState;
      return 0;
    },
    getState(x, y, z) { return 0; },
  };
  const fakeDevice = {
    createMesh(format, data) { return { format, data: data ? Array.from(data) : [], destroyed: false }; },
    destroyMesh() {},
  };
  setModelDevice(fakeDevice);
  const fakeFont = {
    wrap(t) { return [t]; }, width(t) { return String(t).length * 6; },
    layout(t) { return { quads: [{ x0: 0, y0: 0, x1: 6, y1: 8, u0: 0, v0: 0, u1: 1, v1: 1, color: [1, 1, 1, 1] }] }; },
  };
  const r = Object.create(TER.prototype);
  r.game = {
    world, device: fakeDevice,
    assets: { texture: () => ({ id: 'tex' }) },
    gui: { white: { id: 'white' }, font: fakeFont },
    settings: {}, renderer: {},
  };
  r.tiles = new Map(); r.signs = new Map(); r.group = { add() {}, remove() {} }; r.ticks = 0; r.device = fakeDevice;
  const infoShelf = r._tileInfoAt(0, 64, 0, 0);
  ok('renderer detects chiseled bookshelf from 26.3 state', infoShelf.type === 'chiseled_bookshelf' && infoShelf.props.facing === 'east', JSON.stringify(infoShelf));
  eq('renderer reads occupied slots from state', bookshelfOccupiedMask263(infoShelf.props), 0b000011);
  const infoWall = r._tileInfoAt(1, 64, 0, 0);
  ok('renderer detects wall hanging sign', infoWall.type === 'hanging_sign' && infoWall.name === 'oak_wall_hanging_sign' && infoWall.props.facing === 'west', JSON.stringify(infoWall));
  const infoCeil = r._tileInfoAt(2, 64, 0, 0);
  ok('renderer detects ceiling hanging sign rotation', infoCeil.type === 'hanging_sign' && infoCeil.props.rotation === '3', JSON.stringify(infoCeil));

  // _ensure + _build for bookshelf (two occupied book meshes)
  const tShelf = r._ensure(0, 64, 0, 0);
  ok('renderer ensures bookshelf tile', !!tShelf && tShelf.type === 'chiseled_bookshelf');
  r._build(tShelf);
  ok('bookshelf build creates a book mesh with 2 quads worth of vertices', tShelf.ownMeshes.length === 1 && tShelf.ownMeshes[0].data.length === 8 * 9, tShelf.ownMeshes[0]?.data?.length);
  ok('bookshelf tile object added', !!tShelf.obj && tShelf.obj.children.length > 0);
  // empty shelf has no book mesh
  const shelfEmpty = stateWith263('chiseled_bookshelf', bookshelfProps263('north', 0));
  const r2 = Object.create(TER.prototype);
  r2.game = r.game; r2.tiles = new Map(); r2.signs = new Map(); r2.group = { add() {}, remove() {} }; r2.device = fakeDevice; r2.ticks = 0;
  r2.game.world = { getState263: () => shelfEmpty, getState: () => 0 };
  const tEmpty = r2._ensure(0, 64, 0, 0);
  r2._build(tEmpty);
  eq('empty shelf draws no book meshes', tEmpty.ownMeshes.length, 0);
  r2.game.world = world;

  // hanging sign build with front+back text
  const tSign = r._ensure(1, 64, 0, 0);
  ok('renderer ensures wall hanging sign tile', !!tSign && tSign.type === 'hanging_sign');
  r.setTileEntity({ x: 1, y: 64, z: 0 }, 8, { front_text: { messages: ['{"text":"Front"}', '{"text":""}', '{"text":""}', '{"text":""}'], color: 'black', has_glowing_text: false }, back_text: { messages: ['{"text":"Back"}'], color: 'black', has_glowing_text: false }, is_waxed: false });
  r._build(tSign);
  ok('hanging sign text mesh built for front/back', Array.isArray(tSign.textMeshes) && tSign.textMeshes.length === 2, tSign.textMeshes?.length);
  ok('hanging sign tile object added with board+text', !!tSign.obj && tSign.obj.children.length > 0);
  // ceiling sign build
  const tCeil = r._ensure(2, 64, 0, 0);
  r._build(tCeil);
  ok('ceiling hanging sign builds chains + board', !!tCeil.obj && tCeil.obj.children.length > 0);
  r.signs.set('2,64,0', ['Hi', '', '', '']);
  tCeil.built = false; tCeil.obj = null; tCeil.hangingData = null; tCeil.textMeshes = null;
  r._build(tCeil);
  ok('ceiling hanging sign with lines builds text meshes', (tCeil.textMeshes || []).length > 0);

  // native scanChunk finds all three tiles
  const r3 = Object.create(TER.prototype);
  r3.game = r.game; r3.tiles = new Map(); r3.signs = new Map(); r3.group = { add() {}, remove() {} }; r3.device = fakeDevice;
  const sec = new Uint16Array(4096);
  const idx = (x, y, z) => (((y + 64) & 15) << 8) | ((z & 15) << 4) | (x & 15);
  sec[idx(3, 64, 3)] = shelfState;
  sec[idx(4, 64, 3)] = signState;
  sec[idx(5, 64, 3)] = ceilState;
  const secs263 = new Array(24).fill(null); secs263[8] = sec;
  r3.scanChunk({ x: 0, z: 0, sections263: secs263 });
  eq('scanChunk creates all three block-entity visuals', r3.tiles.size, 3);
}

console.log(`\nbookshelf-signs263: ${passed} passed, ${failed} failed`);
if (failed) { for (const f of failures.slice(0, 30)) console.log('FAILED: ' + f); process.exit(1); }
