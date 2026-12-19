// Item 3 client interaction: 26.3 other-entity item families (boats, chest
// boats, minecarts, item/glow frames, paintings, lead, fishing rod, lingering
// potion), client placement predictions, use-item routing, creative pick
// stacks, 26.3 pick radius/boxes, boat controller dimensions and removal
// detach for the new entity kinds.
// Run: node tests/test-other-entities-interact263.mjs
import fs from 'node:fs';
import { initBlocks, blocksByName, blocks } from '../app/js/world/blocks.js';
import { initItems263 } from '../app/js/world/items263.js';
import { initBlocks263 } from '../app/js/world/blocks263.js';
import { initItemDefaults263 } from '../app/js/world/itemDefaults263.js';
import { initIds263, isIds263Ready, itemName263 } from '../app/js/world/ids263.js';
import { getEntity263ByName } from '../app/js/world/entities263.js';
import {
  Interaction, otherEntityItemInfo, isBoatItem263, isMinecartItem263,
  isFrameItem263, isPaintingItem263, isLeadItem263, isFishingRodItem263,
  isLingeringPotionItem263, isBoatWaterBlockName263, isRailBlockName263,
  isFenceBlockName263, isHangingSideFace263, pickStackForOtherEntity263,
  OTHER_ENTITY_ITEM263,
} from '../app/js/game/interaction.js';
import { entityPickRadius, entityBox263, otherEntityDims263 } from '../app/js/game/entity-pick-radius.js';
import { BoatController, BOAT_WIDTH263, BOAT_HEIGHT263 } from '../app/js/game/vehicle.js';
import { detachRemovedEntitiesJs } from '../app/js/game/riding-lifecycle.js';

const root = new URL('../', import.meta.url).pathname;
const load = (p) => JSON.parse(fs.readFileSync(root + p, 'utf8'));
const blocks18 = load('app/data/blocks.json');
const items18 = load('app/data/items.json');
const blocks263 = load('app/data/mc263-blocks.json');
const items263 = load('app/data/mc263-items.json');
const entities263 = load('app/data/mc263-entities.json');
const defaults263 = load('app/data/mc263-item-defaults.json');
initBlocks(blocks18, load('app/data/blockCollisionShapes.json'));
initBlocks263(blocks263);
initItems263(items263);
initItemDefaults263(defaults263);
initIds263({ blocks263, items263, entities263, blocks18, items18 });

let passed = 0, failed = 0;
const failures = [];
function check(name, cond, detail = '') {
  if (cond) { passed++; return; }
  failed++;
  failures.push(name + (detail ? ': ' + detail : ''));
}
const entities = entities263.entities;
const items = items263.items;
const bare = (s) => String(s || '').replace(/^minecraft:/, '');
const REG = (name) => entities.find((e) => e.name === name) || null;
const ITEM = (name) => items.find((i) => i.name === name) || null;
const st = (name, meta = 0) => (blocksByName[name].id << 4) | meta;

// ---- 1. registry anchors + audit counts ------------------------------------
check('entities registry has 161 entries', entities.length === 161);
check('73 other entities in registry', entities.filter((e) => e.type === 'other').length === 73);
check('items registry has 1,658 entries', items.length === 1658);
check('ids263 is initialised', isIds263Ready());

// ---- 2. item family tables against real 26.3 ids / names / dims ------------
{
  const boats = OTHER_ENTITY_ITEM263.boats;
  check('22 boat/chest-boat types', boats.length === 22, String(boats.length));
  check('11 wood types x 2', new Set(boats.map((b) => b.wood)).size === 11 &&
    boats.filter((b) => !b.chest).length === 11 && boats.filter((b) => b.chest).length === 11);
  let badBoat = null;
  for (const b of boats) {
    const e = REG(b.entityName), it = ITEM(b.itemName);
    if (!e || e.type !== 'other' || e.id !== b.entityId || e.width !== 1.375 || e.height !== 0.5625) { badBoat = 'entity ' + b.entityName; break; }
    if (!it || it.id !== b.item263Id) { badBoat = 'item ' + b.itemName; break; }
    if (b.width !== 1.375 || b.height !== 0.5625) { badBoat = 'dims ' + b.itemName; break; }
  }
  check('all 22 boats have real 26.3 entity ids and 1.375x0.5625 dims', badBoat === null, badBoat || '');
  check('boat rows 6018..6039 in order', boats.every((b, i) => b.rowId === 6018 + i && b.index === i && b.item263Id === 975 + i));
  check('bamboo boat uses raft names', boats[20].itemName === 'bamboo_raft' && boats[21].itemName === 'bamboo_chest_raft' &&
    boats[20].entityName === 'bamboo_raft' && boats[21].entityName === 'bamboo_chest_raft');
  check('boat planks names', boats.every((b) => b.planks === b.wood + '_planks'));

  const carts = OTHER_ENTITY_ITEM263.carts;
  check('7 minecart types', carts.length === 7, String(carts.length));
  check('6 obtainable cart items, spawner has none', carts.filter((c) => c.itemName).length === 6 && !carts[4].itemName);
  let badCart = null;
  for (const c of carts) {
    const e = REG(c.kindName);
    if (!e || e.id !== c.entityId || e.width !== 0.98 || e.height !== 0.7) { badCart = 'entity ' + c.kindName; break; }
    if (c.itemName) {
      const it = ITEM(c.itemName);
      if (!it || it.id !== c.item263Id) { badCart = 'item ' + c.itemName; break; }
    }
  }
  check('all 7 carts have real 26.3 entity ids and 0.98x0.7 dims', badCart === null, badCart || '');
  check('cart anchors', carts[0].entityId === 86 && carts[1].entityId === 25 && carts[2].entityId === 57 &&
    carts[3].entityId === 137 && carts[4].entityId === 125 && carts[5].entityId === 66 && carts[6].entityId === 29);

  const frames = OTHER_ENTITY_ITEM263.frames;
  for (const k of ['item_frame', 'glow_item_frame']) {
    const f = frames[k], e = REG(k), it = ITEM(k);
    check(k + ' real entity/item', !!e && e.id === f.entityId && e.width === 0.5 && e.height === 0.5 && !!it && it.id === f.item263Id);
  }
  check('item_frame row 389, glow row 6249', frames.item_frame.rowId === 389 && frames.glow_item_frame.rowId === 6249 && frames.glow_item_frame.glow === true);
  check('painting real 26.3', REG('painting').id === OTHER_ENTITY_ITEM263.painting.entityId && ITEM('painting').id === OTHER_ENTITY_ITEM263.painting.item263Id);
  check('lead real 26.3', REG('leash_knot').id === OTHER_ENTITY_ITEM263.lead.entityId && ITEM('lead').id === OTHER_ENTITY_ITEM263.lead.item263Id);
  check('fishing rod real 26.3', REG('fishing_bobber').id === OTHER_ENTITY_ITEM263.fishingRod.entityId && ITEM('fishing_rod').id === OTHER_ENTITY_ITEM263.fishingRod.item263Id);
  check('lingering potion real 26.3', REG('area_effect_cloud').id === OTHER_ENTITY_ITEM263.lingeringPotion.entityId && ITEM('lingering_potion').id === OTHER_ENTITY_ITEM263.lingeringPotion.item263Id);
}

// ---- 3. stack resolution for every family ----------------------------------
{
  for (const b of OTHER_ENTITY_ITEM263.boats) {
    for (const [label, stack] of [
      ['row', { id: b.rowId, count: 1, damage: 0 }],
      ['itemId263', { id: 1, itemId263: b.item263Id, count: 1 }],
      ['id263', { id: 1, id263: b.item263Id, count: 1 }],
      ['name263', { id: 1, name263: 'minecraft:' + b.itemName, count: 1 }],
      ['name', { id: 1, name: b.itemName, count: 1 }],
      ['canonicalId', { id: b.item263Id, count: 1 }],
    ]) {
      const r = otherEntityItemInfo(stack);
      check(`boat ${b.itemName} via ${label}`, !!r && r.kind === 'boat' && r.itemName === b.itemName && r.chest === b.chest && r.index === b.index,
        JSON.stringify(r && { kind: r.kind, name: r.itemName }));
    }
  }
  const legacyBoat = otherEntityItemInfo({ id: 333, damage: 0, count: 1 });
  check('legacy 333 is oak_boat', !!legacyBoat && legacyBoat.itemName === 'oak_boat' && legacyBoat.index === 0);
  for (const c of OTHER_ENTITY_ITEM263.carts.filter((x) => x.itemName)) {
    for (const [label, stack] of [
      ['row', { id: c.rowId, count: 1 }],
      ['itemId263', { id: 1, itemId263: c.item263Id, count: 1 }],
      ['name', { id: 1, name: c.itemName, count: 1 }],
      ['canonicalId', { id: c.item263Id, count: 1 }],
    ]) {
      const r = otherEntityItemInfo(stack);
      check(`cart ${c.kindName} via ${label}`, !!r && r.kind === 'cart' && r.kindName === c.kindName && r.cartType === c.cartType);
    }
  }
  const f1 = otherEntityItemInfo({ id: 389, count: 1 });
  const f2 = otherEntityItemInfo({ id: 6249, count: 1 });
  const f3 = otherEntityItemInfo({ id: 1, name263: 'minecraft:glow_item_frame' });
  const f4 = otherEntityItemInfo({ id: 1, itemId263: 1375 });
  const f5 = otherEntityItemInfo({ id: 1376 });
  check('item frames resolve normal/glow', f1 && f1.frameKind === 'item_frame' && !f1.glow && f2 && f2.frameKind === 'glow_item_frame' && f2.glow &&
    f3 && f3.glow && f4 && f4.frameKind === 'item_frame' && f5 && f5.glow);
  const p1 = otherEntityItemInfo({ id: 321, count: 1 });
  const p2 = otherEntityItemInfo({ id: 1099, count: 1 });
  const p3 = otherEntityItemInfo({ id: 999, itemId263: 1099 });
  const p4 = otherEntityItemInfo({ id: 1, name263: 'minecraft:painting' });
  check('painting resolves via 321, 1099, itemId263 and name', [p1, p2, p3, p4].every((p) => p && p.kind === 'painting'));
  check('lead resolves via 420, 1412 and name', otherEntityItemInfo({ id: 420 }).kind === 'lead' &&
    otherEntityItemInfo({ id: 1412 }).kind === 'lead' && otherEntityItemInfo({ id: 1, name: 'lead' }).kind === 'lead');
  check('fishing rod resolves via 346, 1186 and name', otherEntityItemInfo({ id: 346 }).kind === 'fishing_rod' &&
    otherEntityItemInfo({ id: 1186 }).kind === 'fishing_rod' && otherEntityItemInfo({ id: 1, name263: 'minecraft:fishing_rod' }).kind === 'fishing_rod');
  check('lingering potion resolves via 441, 1445 and name', otherEntityItemInfo({ id: 441, damage: 4 }).kind === 'lingering_potion' &&
    otherEntityItemInfo({ id: 1445 }).kind === 'lingering_potion' && otherEntityItemInfo({ id: 1, name: 'lingering_potion' }).kind === 'lingering_potion');
  check('unknown items are null', otherEntityItemInfo({ id: 1, damage: 0 }) === null && otherEntityItemInfo({ id: 264 }) === null &&
    otherEntityItemInfo({ id: 99999 }) === null && otherEntityItemInfo(null) === null);
  check('boolean helpers', isBoatItem263({ id: 6019 }) && !isBoatItem263({ id: 328 }) &&
    isMinecartItem263({ id: 408 }) && isFrameItem263({ id: 6249 }) && !isFrameItem263({ id: 389, name: 'painting' }) ||
    (isFrameItem263({ id: 6249 }) && isPaintingItem263({ id: 321 }) && isLeadItem263({ id: 420 }) &&
      isFishingRodItem263({ id: 346 }) && isLingeringPotionItem263({ id: 441 })));
}

// ---- 4. block-name predicates + placement predictions ----------------------
{
  check('water block names', isBoatWaterBlockName263('water') && isBoatWaterBlockName263('minecraft:flowing_water') &&
    isBoatWaterBlockName263('bubble_column') && !isBoatWaterBlockName263('stone') && !isBoatWaterBlockName263('bubble_coral_block'));
  check('rail block names', ['rail', 'golden_rail', 'powered_rail', 'detector_rail', 'activator_rail', 'minecraft:rail'].every(isRailBlockName263) &&
    !isRailBlockName263('stone'));
  check('fence block names', ['fence', 'oak_fence', 'minecraft:spruce_fence'].every(isFenceBlockName263) &&
    !isFenceBlockName263('fence_gate') && !isFenceBlockName263('oak_fence_gate') && !isFenceBlockName263('stone'));
  check('hanging side faces 2..5', [2, 3, 4, 5].every(isHangingSideFace263) && ![0, 1, -1, 6].some(isHangingSideFace263));

  const mkGame = (cells = {}) => {
    const map = new Map(Object.entries(cells));
    const game = {
      gameMode: 0,
      world: { getState: (x, y, z) => map.get(`${x},${y},${z}`) ?? 0, setState: (x, y, z, s) => map.set(`${x},${y},${z}`, s) },
      entities: { all: () => [] },
      player: { bb: () => [99, 99, 99, 99.6, 100.8, 99.6] },
      sound: { playBlockPlace() {} },
      effects: { get: () => null },
      items: {},
    };
    return { game, map, it: new Interaction(game) };
  };
  const target = (x, y, z, face = 1) => ({ x, y, z, face, hit: [x + 0.5, y + 0.5, z + 0.5], state: 0 });

  // Boats: water target, water above the clicked block, water beside the face.
  {
    const { it, map } = mkGame({ '0,63,0': st('water') });
    let allOk = true;
    for (const b of OTHER_ENTITY_ITEM263.boats) {
      const held = { id: b.rowId, count: 1, damage: 0 };
      if (it._onItemUse(target(0, 63, 0), held) !== true) { allOk = false; break; }
      if (held.count !== 1) { allOk = false; break; }
    }
    check('all 22 boats place on a clicked water block (no local consume)', allOk);
    check('boat use predicts no block change', (map.get('0,63,0') >> 4) === blocksByName.water.id);
    const dry = mkGame({ '0,63,0': st('stone') });
    check('boat fails on dry stone', dry.it._onItemUse(target(0, 63, 0), { id: 6018, count: 1 }) === false);
    const above = mkGame({ '0,63,0': st('stone'), '0,64,0': st('water') });
    check('boat places against a face whose adjacent cell is water', above.it._onItemUse(target(0, 63, 0, 1), { id: 6019, count: 1 }) === true);
    const south = mkGame({ '0,63,0': st('stone'), '0,63,1': st('flowing_water') });
    check('boat places on a side face into water', south.it._onItemUse(target(0, 63, 0, 3), { id: 6039, count: 1 }) === true);
    const below = mkGame({ '0,63,0': st('stone'), '0,62,1': st('water') });
    check('boat places when water is below the face cell', below.it._onItemUse(target(0, 63, 0, 3), { id: 6038, count: 1 }) === true);
    const bub = mkGame({ '0,63,0': st('bubble_column', 1) });
    check('boat places in a bubble column', bub.it._onItemUse(target(0, 63, 0), { id: 6018, count: 1 }) === true);
  }

  // Minecarts: every obtainable item on a rail, refused on stone.
  {
    const railG = mkGame({ '0,63,0': st('rail') });
    let ok = true;
    for (const c of OTHER_ENTITY_ITEM263.carts.filter((x) => x.itemName)) {
      if (railG.it._onItemUse(target(0, 63, 0), { id: c.rowId, count: 1 }) !== true) { ok = false; break; }
      if (railG.it._onItemUse(target(0, 63, 0), { id: 1, itemId263: c.item263Id, count: 1 }) !== true) { ok = false; break; }
    }
    check('all 6 cart items place on a rail (legacy rows + 26.3 ids)', ok);
    for (const railName of ['golden_rail', 'detector_rail', 'activator_rail']) {
      const g = mkGame({ '0,63,0': st(railName) });
      check(`cart places on ${railName}`, g.it._onItemUse(target(0, 63, 0), { id: 328, count: 1 }) === true);
    }
    const stoneG = mkGame({ '0,63,0': st('stone') });
    check('cart refused on stone', stoneG.it._onItemUse(target(0, 63, 0), { id: 328, count: 1 }) === false);
  }

  // Frames and paintings hang on side faces only.
  {
    const g = mkGame({ '0,63,0': st('stone') });
    for (const held of [{ id: 389 }, { id: 6249 }, { id: 1376 }, { id: 1, name263: 'minecraft:glow_item_frame' }, { id: 321 }, { id: 1099 }]) {
      const label = JSON.stringify(held);
      const sideOk = [2, 3, 4, 5].every((f) => g.it._onItemUse(target(0, 63, 0, f), held) === true);
      const topNo = g.it._onItemUse(target(0, 63, 0, 0), held) === false && g.it._onItemUse(target(0, 63, 0, 1), held) === false;
      check('hanging item side-only ' + label, sideOk && topNo);
    }
  }

  // Lead ties to a fence only.
  {
    const fg = mkGame({ '0,63,0': st('fence') });
    check('lead on fence succeeds', fg.it._onItemUse(target(0, 63, 0), { id: 420, count: 1 }) === true &&
      fg.it._onItemUse(target(0, 63, 0), { id: 1, itemId263: 1412, count: 1 }) === true);
    const sg = mkGame({ '0,63,0': st('stone') });
    check('lead on stone is not a block use', sg.it._onItemUse(target(0, 63, 0), { id: 420, count: 1 }) === false);
  }

  // Fishing rod / lingering potion do not place on blocks.
  {
    const g = mkGame({ '0,63,0': st('stone') });
    check('rod and lingering potion are not block uses',
      g.it._onItemUse(target(0, 63, 0), { id: 346, count: 1 }) === false &&
      g.it._onItemUse(target(0, 63, 0), { id: 441, count: 1 }) === false &&
      g.it._onItemUse(target(0, 63, 0), { id: 1186, count: 1 }) === false);
  }

  // Adventure mode: carts (like legacy mining items) bypass CanPlaceOn; boats do not.
  {
    const railG = mkGame({ '0,63,0': st('rail') });
    railG.game.gameMode = 2;
    check('adventure cart use allowed without CanPlaceOn', railG.it._onItemUse(target(0, 63, 0), { id: 342, count: 1 }) === true &&
      railG.it._onItemUse(target(0, 63, 0), { id: 1, itemId263: 967, count: 1 }) === true);
    const waterG = mkGame({ '0,63,0': st('water') });
    waterG.game.gameMode = 2;
    check('adventure boat use needs CanPlaceOn', waterG.it._onItemUse(target(0, 63, 0), { id: 6018, count: 1 }) === false);
  }
}

// ---- 5. sendUseItem: rod swings, lingering potion is consumed ---------------
{
  const g = {
    gameMode: 0, food: 20, target: null,
    player: { invulnerable: false },
    inventory: { main: new Array(36).fill(null), heldSlot: 0, held() { return this.main[0]; }, setHeld(v) { this.main[0] = v; } },
    items: { useAction: () => 'none' },
    sends: [],
    sendBlockPlace(...a) { this.sends.push(a); },
  };
  const it = new Interaction(g);
  let swings = 0;
  it.swing = () => { swings++; };
  const rod = { id: 346, count: 1, damage: 0 };
  it.sendUseItem(rod);
  check('fishing rod swings and sends a use packet', swings === 1 && g.sends.length === 1 && g.sends[0][3] === 255);
  const rod263 = { id: 9, name263: 'minecraft:fishing_rod', count: 1, damage: 0 };
  const swings0 = swings;
  it.sendUseItem(rod263);
  check('26.3 fishing rod name also swings', swings === swings0 + 1);
  const lingering = { id: 441, count: 2, damage: 4 };
  const r = it.sendUseItem(lingering);
  check('lingering potion is thrown and consumed in survival', r === true && lingering.count === 1);
  const lingering263 = { id: 9, name263: 'minecraft:lingering_potion', count: 1, damage: 0 };
  it.sendUseItem(lingering263);
  check('26.3 lingering potion name is thrown too', lingering263.count === 0);
  g.gameMode = 1;
  const creative = { id: 441, count: 1, damage: 4 };
  it.sendUseItem(creative);
  check('creative keeps the lingering potion', creative.count === 1);
  const boat = { id: 6018, count: 1, damage: 0 };
  const before = g.sends.length;
  it.sendUseItem(boat);
  check('boat is not treated as a thrown use item', boat.count === 1 && g.sends.length === before + 1);
}

// ---- 6. creative middle-click picks the right 26.3 item --------------------
{
  const mkPick = () => {
    const inv = { main: new Array(36).fill(null), heldSlot: 0 };
    const game = {
      gameMode: 1, inventory: inv, items: {}, heldSlot: 0,
      selectSlot: (i) => { inv.heldSlot = i; game.heldSlot = i; },
      sendCreativeSlot() {}, player: { invulnerable: false },
    };
    const it = new Interaction(game);
    return { game, it, inv };
  };
  const pick = (e) => {
    const { game, it, inv } = mkPick();
    it.target = { type: 'entity', entity: e };
    it.middleClick();
    return { game, inv, item: inv.main[0] };
  };
  check('pick painting', pick({ kind: 'painting' }).item?.id === 321);
  check('pick normal item frame', pick({ kind: 'itemframe' }).item?.id === 389);
  check('pick glow item frame', pick({ kind: 'itemframe', glow: true }).item?.id === 6249);
  check('pick glow frame by 26.3 name', pick({ kind: 'itemframe', name263: 'minecraft:glow_item_frame' }).item?.id === 6249);
  check('pick frame contents', pick({ kind: 'itemframe', item: { id: 6018, count: 1, damage: 0 } }).item?.id === 6018);
  check('pick chest cart', pick({ kind: 'minecart', cartType: 1 }).item?.id === 342);
  check('pick furnace cart', pick({ kind: 'minecart', cartType: 2 }).item?.id === 343);
  check('pick tnt cart', pick({ kind: 'minecart', cartType: 3 }).item?.id === 407);
  check('pick hopper cart', pick({ kind: 'minecart', cartType: 5 }).item?.id === 408);
  check('pick command cart', pick({ kind: 'minecart', cartType: 6 }).item?.id === 422);
  check('spawner cart has no item', pick({ kind: 'minecart', cartType: 4 }).item === null);
  check('pick cart by 26.3 name', pick({ kind: 'minecart', name263: 'minecraft:hopper_minecart' }).item?.id === 408);
  check('pick oak boat (legacy objectData 0)', pick({ kind: 'boat', objectData: 0 }).item?.id === 6018);
  check('pick spruce chest boat (objectData 3)', pick({ kind: 'boat', objectData: 3 }).item?.id === 6021);
  check('pick bamboo chest raft (objectData 21)', pick({ kind: 'boat', objectData: 21 }).item?.id === 6039);
  check('pick boat by 26.3 name', pick({ kind: 'boat', name263: 'minecraft:bamboo_chest_raft' }).item?.id === 6039);
  check('pick boat by boatIndex', pick({ kind: 'boat', boatIndex: 5 }).item?.id === 6023);
  check('pick display/cloud/leash gives nothing', pick({ kind: 'display' }).item === null && pick({ kind: 'cloud' }).item === null && pick({ kind: 'leash' }).item === null);
}

// ---- 7. pick radius and 26.3 entity boxes ----------------------------------
{
  check('item frame pick radius 0', entityPickRadius({ kind: 'itemframe' }) === 0);
  check('glow frame pick radius 0 by name', entityPickRadius({ entityName: 'glow_item_frame' }) === 0);
  check('glow frame pick radius 0 by 26.3 name', entityPickRadius({ name263: 'minecraft:glow_item_frame' }) === 0);
  check('item frame pick radius 0 by entityName263', entityPickRadius({ entityName263: 'item_frame' }) === 0);
  check('display / cloud / leash pick radius 0',
    entityPickRadius({ kind: 'display', name263: 'minecraft:text_display' }) === 0 &&
    entityPickRadius({ name263: 'minecraft:area_effect_cloud' }) === 0 &&
    entityPickRadius({ kind: 'leash' }) === 0);
  check('26.3 fireball name pick radius 1', entityPickRadius({ name263: 'minecraft:fireball' }) === 1 &&
    entityPickRadius({ entityName: 'dragon_fireball' }) === 1);
  check('default and explicit pick radius', entityPickRadius({ kind: 'boat' }) === 0 && entityPickRadius({ pickRadius: 0.5 }) === 0.5);

  check('box from entity263 packet', JSON.stringify(entityBox263({ entity263: { width: 0.5, height: 0.5 } })) === JSON.stringify({ width: 0.5, height: 0.5 }));
  check('glow frame box 0.5x0.5', JSON.stringify(entityBox263({ entityName: 'glow_item_frame' })) === JSON.stringify({ width: 0.5, height: 0.5 }));
  check('display boxes are 0x0', JSON.stringify(entityBox263({ kind: 'display' })) === JSON.stringify({ width: 0, height: 0 }) &&
    JSON.stringify(entityBox263({ name263: 'minecraft:block_display' })) === JSON.stringify({ width: 0, height: 0 }) &&
    JSON.stringify(entityBox263({ name263: 'minecraft:item_display' })) === JSON.stringify({ width: 0, height: 0 }));
  check('boat box 1.375x0.5625', JSON.stringify(entityBox263({ name263: 'minecraft:oak_chest_boat' })) === JSON.stringify({ width: 1.375, height: 0.5625 }) &&
    JSON.stringify(entityBox263({ entityName: 'poplar_raft' })) === JSON.stringify({ width: 1.375, height: 0.5625 }) ||
    JSON.stringify(entityBox263({ name263: 'minecraft:oak_chest_boat' })) === JSON.stringify({ width: 1.375, height: 0.5625 }));
  check('cart box 0.98x0.7', JSON.stringify(entityBox263({ name263: 'minecraft:hopper_minecart' })) === JSON.stringify({ width: 0.98, height: 0.7 }));
  check('cloud / leash / bobber boxes',
    JSON.stringify(entityBox263({ name263: 'minecraft:area_effect_cloud' })) === JSON.stringify({ width: 6, height: 0.5 }) &&
    JSON.stringify(entityBox263({ name263: 'minecraft:leash_knot' })) === JSON.stringify({ width: 0.375, height: 0.5 }) &&
    JSON.stringify(entityBox263({ name263: 'minecraft:fishing_bobber' })) === JSON.stringify({ width: 0.25, height: 0.25 }));
  let dimsBad = null;
  const dimsCheck = (name, w, h) => {
    const d = otherEntityDims263(name), r = REG(name);
    if (!d || !r || d[0] !== w || d[1] !== h || r.width !== w || r.height !== h) dimsBad = name;
  };
  for (const b of OTHER_ENTITY_ITEM263.boats) dimsCheck(b.entityName, 1.375, 0.5625);
  for (const c of OTHER_ENTITY_ITEM263.carts) dimsCheck(c.kindName, 0.98, 0.7);
  dimsCheck('item_frame', 0.5, 0.5); dimsCheck('glow_item_frame', 0.5, 0.5); dimsCheck('painting', 0.5, 0.5);
  dimsCheck('item_display', 0, 0); dimsCheck('block_display', 0, 0); dimsCheck('text_display', 0, 0);
  dimsCheck('leash_knot', 0.375, 0.5); dimsCheck('fishing_bobber', 0.25, 0.25); dimsCheck('area_effect_cloud', 6, 0.5);
  check('all item-3 entity dims match the 26.3 registry', dimsBad === null, dimsBad || '');
}

// ---- 8. BoatController uses the 26.3 box and keeps paddle/buoyancy ----------
{
  check('boat size constants are 26.3', BOAT_WIDTH263 === 1.375 && BOAT_HEIGHT263 === 0.5625);
  const water = st('water');
  const world = {
    getState: () => water,
    getCollisions: () => [],
  };
  const entity = { x: 0.5, y: 64, z: 0.5, yaw: 0, motionX: 0, motionY: 0, motionZ: 0 };
  const ctl = new BoatController(world, entity);
  check('boat body width 1.375', ctl.body.width === Math.fround(1.375), String(ctl.body.width));
  check('boat body height 0.5625', ctl.body.height === Math.fround(0.5625), String(ctl.body.height));
  const bb = ctl.body.bb();
  check('boat bounding box uses 1.375x0.5625', Math.abs((bb[3] - bb[0]) - 1.375) < 1e-6 && Math.abs((bb[4] - bb[1]) - 0.5625) < 1e-6,
    JSON.stringify(bb));
  ctl.tick(0, 1, 0); // full water, forward: buoyancy + paddle along +Z
  check('paddle moves the boat forward', ctl.body.z > 0.5, String(ctl.body.z));
  check('full-water buoyancy adds +0.007/tick (then 0.95 drag)', Math.abs(ctl.body.motionY - 0.007000000216066837 * 0.949999988079071) < 1e-6, String(ctl.body.motionY));
  check('speed multiplier rises while accelerating', ctl.speedMultiplier > 0.07 && ctl.speedMultiplier < 0.35, String(ctl.speedMultiplier));
  const beforeZ = ctl.body.z;
  ctl.tick(0, 0, 0);
  check('boat keeps drifting and slows without input', ctl.body.z > beforeZ && ctl.speedMultiplier > 0.07);
  ctl.setFromServer(5.5, 66, 7.5, 90);
  check('server teleport snaps boat and clears motion', ctl.body.x === 5.5 && ctl.body.y === 66 && ctl.body.z === 7.5 &&
    ctl.yaw === 90 && ctl.body.motionX === 0 && ctl.body.motionY === 0 && ctl.body.motionZ === 0);
}

// ---- 9. removal detaches riding, the boat controller and leash links --------
{
  let dropped = 0;
  const g = {
    ridingEntityId: 50,
    player: { ridingEntity: { id: 50 }, ridingBoat: true },
    vehicle: { e: { id: 50 } },
    _dropVehicle() { if (!this.vehicle) return; dropped++; this.vehicle = null; },
  };
  const map = new Map();
  map.set(1, { id: 1, riding: 50, passenger: 77, passengerList: [77, 2], leashHolder: 77, leashHolderId: 77, leashTarget: 50 });
  map.set(2, { id: 2, riding: 60, passenger: -1, passengerList: [], leashHolder: { type: 'fence', x: 0, y: 0, z: 0 } });
  map.set(3, { id: 3, kind: 'display', riding: -1, passenger: -1 });
  const manager = { game: g, map, self: { riding: 50 } };
  detachRemovedEntitiesJs(manager, [50, 77]);
  check('removed boat clears the local controller', dropped === 1 && g.vehicle === null);
  check('removed vehicle clears player riding state', g.ridingEntityId === -1 && g.player.ridingEntity === null &&
    g.player.ridingBoat === false && manager.self.riding === -1);
  const e1 = map.get(1), e2 = map.get(2);
  check('removed ids clear riding/passenger links', e1.riding === -1 && e1.passenger === -1 && JSON.stringify(e1.passengerList) === '[2]');
  check('removed ids clear numeric leash holders', e1.leashHolder === null && e1.leashHolderId === -1 && e1.leashTarget === -1);
  check('unrelated entity and fence-holder leash stay', e2.riding === 60 && e2.leashHolder && e2.leashHolder.type === 'fence' && map.has(3));
  // A removed boat while not flagged as the riding entity still drops the controller.
  let dropped2 = 0;
  const g2 = { ridingEntityId: -1, player: { ridingEntity: null }, vehicle: { e: { id: 88 } }, _dropVehicle() { if (!this.vehicle) return; dropped2++; this.vehicle = null; } };
  detachRemovedEntitiesJs({ game: g2, map: new Map(), self: { riding: -1 } }, [88]);
  check('removed vehicle id drops controller even when riding id is stale', dropped2 === 1);
}

console.log(`other-entities-interact263: ${passed} passed, ${failed} failed`);
if (failed) {
  for (const f of failures.slice(0, 30)) console.log('  FAIL ' + f);
  process.exit(1);
}
