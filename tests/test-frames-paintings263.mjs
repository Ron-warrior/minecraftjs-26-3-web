// 26.3 paintings and item frames: all 51 real variants, placement, rotation,
// drops, hitboxes, map-in-frame and save round trips.
// Run: node tests/test-frames-paintings263.mjs
import fs from 'node:fs';
import {
  PAINTING_VARIANTS263, PAINTING_VARIANT_COUNT263, FRAME_KINDS263, FRAME_ITEM263_IDS,
  FILLED_MAP_ITEM263_ID, LEGACY_PAINTING_TITLE263, paintingVariant263, paintingVariants263,
  PAINTING_PLACEABLE_IDS263, PAINTING_PLACEABLE_COUNT263, isPaintingPlaceable263,
  legacyPaintingTitle263, isPaintingStack, paintingEntity263, paintingLayout263, paintingFoot263, paintingFits263,
  paintingCandidates263, pickPaintingCandidate263, paintingLoc263, paintingSpawnPacket263,
  paintingAt263, paintingDropStack263, placePainting263, spawnPaintings263, breakPainting263,
  popPaintings263, packPaintings263, loadPaintings263, paintingNbt263, frameKindForName,
  frameEntity263, frameInfoForStack, isFilledMapStack, frameMapInfo263, frameAt263,
  frameMeta263, frameSpawnPacket263, frameHitbox263, frameDropStack263, spawnFrames263,
  placeFrame263, frameUse263, frameHit263, popFrames263, packFrames263, loadFrames263, frameNbt263,
} from '../app/js/local/vanilla26/frames-paintings263.js';
import { initIds263, itemName263 } from '../app/js/world/ids263.js';
import { getEntity263ByName } from '../app/js/world/entities263.js';
import { getItem263ByName } from '../app/js/world/items263.js';

const root = new URL('../', import.meta.url).pathname;
const load = (p) => JSON.parse(fs.readFileSync(root + p, 'utf8'));
const blocks263 = load('app/data/mc263-blocks.json');
const items263 = load('app/data/mc263-items.json');
const entities263 = load('app/data/mc263-entities.json');
const blocks18 = load('app/data/blocks.json');
const items18 = load('app/data/items.json');
initIds263({ blocks263, items263, entities263, blocks18, items18 });
const rowsByName = new Map();
for (const it of items18.items || items18) if (it && it.name && !rowsByName.has(it.name)) rowsByName.set(it.name, it.id | 0);

let passed = 0, failed = 0;
const failures = [];
function ok(name, cond, detail = '') {
  if (cond) { passed++; return; }
  failed++;
  failures.push(name + (detail ? ': ' + detail : ''));
  console.log('FAIL ' + name + (detail ? ': ' + detail : ''));
}
const close = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps;
const key = (x, y, z) => x + ',' + y + ',' + z;

function makeServer() {
  const s = {
    _b: new Map(), sent: [], drops: [], nextEid: 1000, paintings: [], frames: [],
    rules: { doEntityDrops: true }, creative: false, dirty: 0, synced: 0,
    game: { heldSlot: 0 }, sinv: { main: [null] },
    getBlock(x, y, z) { return this._b.get(key(Math.floor(x), Math.floor(y), Math.floor(z))) || 0; },
    setBlock(x, y, z, cell) { this._b.set(key(Math.floor(x), Math.floor(y), Math.floor(z)), cell | 0); },
    wall(x0, x1, y0, y1, z, cell = (1 << 4)) {
      for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) this._b.set(key(x, y, z), cell);
      return this;
    },
    send(p) { this.sent.push(p); },
    spawnDrop(x, y, z, stack) { this.drops.push({ x, y, z, stack }); return this.nextEid++; },
    markDirty() { this.dirty++; },
    syncInventory() { this.synced++; },
    isCreative() { return this.creative; },
    itemId263ForDrop(name) {
      const n = String(name).replace(/^minecraft:/, '');
      return rowsByName.has(n) ? rowsByName.get(n) : null;
    },
  };
  return s;
}

// ---- 1. registry counts and real 26.3 entity data ---------------------------
ok('entity registry has 161 types', entities263.entities.length === 161);
{
  const p = paintingEntity263();
  const reg = getEntity263ByName('painting');
  ok('painting entity uses real 26.3 id 94', p.id === 94 && p.name === 'painting', JSON.stringify(p));
  ok('painting entity dims match registry 0.5x0.5', p.width === reg.width && p.height === reg.height && p.width === 0.5 && p.height === 0.5);
  ok('painting item 26.3 id 1099 exists', !!getItem263ByName('painting') && getItem263ByName('painting').id === 1099);
  ok('FRAME_KINDS263 has 2 kinds', FRAME_KINDS263.length === 2);
  for (const k of FRAME_KINDS263) {
    const reg2 = getEntity263ByName(k.entityName);
    const item = getItem263ByName(k.itemName);
    ok(`frame ${k.kind} entity 26.3 id`, !!reg2 && k.entityId === reg2.id, `${k.entityId}/${reg2 && reg2.id}`);
    ok(`frame ${k.kind} dims 0.5x0.5 from registry`, reg2 && reg2.width === 0.5 && reg2.height === 0.5 && frameEntity263(k).width === 0.5);
    ok(`frame ${k.kind} item 26.3 id`, !!item && k.item263Id === item.id && FRAME_ITEM263_IDS[k.kind] === item.id, `${k.item263Id}/${item && item.id}`);
    ok(`frame ${k.kind} glow flag`, (k.kind === 'glow_item_frame') === k.glow);
  }
  ok('frame anchors', getEntity263ByName('item_frame').id === 74 && getEntity263ByName('glow_item_frame').id === 61);
  ok('filled_map 26.3 id', getItem263ByName('filled_map').id === FILLED_MAP_ITEM263_ID && FILLED_MAP_ITEM263_ID === 1238);
}

// ---- 2. all 51 real 26.3 painting variants ----------------------------------
{
  ok('51 painting variants', PAINTING_VARIANT_COUNT263 === 51 && PAINTING_VARIANTS263.length === 51 && paintingVariants263().length === 51);
  const disk = load('app/data/paintings263.json');
  ok('paintings263.json has 51 variants', disk.count === 51 && disk.variants.length === 51 && disk.version === '26.3');
  ok('painting variants JS and JSON match', JSON.stringify(disk.variants) === JSON.stringify(PAINTING_VARIANTS263));
  const pngDir = root + 'app/assets/minecraft/textures/painting/';
  const pngs = fs.readdirSync(pngDir).filter((f) => f.endsWith('.png') && f !== 'back.png').sort();
  ok('51 painting PNG textures online', pngs.length === 51, String(pngs.length));
  const ids = new Set();
  let bad = 0;
  for (const v of PAINTING_VARIANTS263) {
    if (ids.has(v.id)) bad++;
    ids.add(v.id);
    if (!v.id || v.name !== 'minecraft:' + v.id || !v.title || !v.author) bad++;
    if (!(v.width >= 1 && v.width <= 4 && v.height >= 1 && v.height <= 4)) bad++;
    if (v.wPx !== v.width * 16 || v.hPx !== v.height * 16) bad++;
    const file = pngDir + v.id + '.png';
    if (!fs.existsSync(file)) { bad++; continue; }
    const b = fs.readFileSync(file);
    if (b.readUInt32BE(16) !== v.wPx || b.readUInt32BE(20) !== v.hPx) bad++;
    if (v.texture !== 'painting/' + v.id + '.png') bad++;
  }
  ok('every variant has real name, title, author, texture and PNG size/16 dimensions', bad === 0, String(bad));
  ok('all 51 texture ids covered by variants', pngs.every((f) => ids.has(f.slice(0, -4))) && ids.size === 51);
  ok('kebab anchor', paintingVariant263('kebab').width === 1 && paintingVariant263('kebab').height === 1 && paintingVariant263('kebab').title === 'Kebab med tre pepperoni');
  ok('minecraft: prefix resolves variant', paintingVariant263('minecraft:pond').id === 'pond');
  ok('backyard 3x4', paintingVariant263('backyard').width === 3 && paintingVariant263('backyard').height === 4);
  ok('burning_skull 4x4 (not BurningSkull)', paintingVariant263('burning_skull').width === 4 && paintingVariant263('burning_skull').height === 4);
  ok('changing 4x2', paintingVariant263('changing').width === 4 && paintingVariant263('changing').height === 2);
  ok('pond 3x4', paintingVariant263('pond').width === 3 && paintingVariant263('pond').height === 4);
  ok('26 legacy titles map to real variants', Object.keys(LEGACY_PAINTING_TITLE263).length === 26 && Object.values(LEGACY_PAINTING_TITLE263).every((id) => !!paintingVariant263(id)));
  ok('legacy title lookup', paintingVariant263('SkullAndRoses').id === 'skull_and_roses' && paintingVariant263('BurningSkull').id === 'burning_skull');
  ok('legacy renderer title for old motive', legacyPaintingTitle263('kebab') === 'Kebab' && legacyPaintingTitle263('donkey_kong') === 'DonkeyKong');
  ok('unknown variant null', paintingVariant263('not_a_painting') === null);
  const sizeSet = new Set(PAINTING_VARIANTS263.map((v) => v.width + 'x' + v.height));
  ok('26.3 painting sizes include tall, wide and huge variants', ['1x1', '1x2', '2x1', '2x2', '3x3', '3x4', '4x2', '4x3', '4x4'].every((s) => sizeSet.has(s)), [...sizeSet].join(','));
  ok('painting item helper', isPaintingStack({ id: 321 }) && isPaintingStack({ id: 1099, itemId263: 1099 }) && isPaintingStack({ name: 'painting' }) && !isPaintingStack({ id: 1 }));
}

// ---- 3. painting placement: placeable tag, layout, largest-area rule --------
{
  const s = makeServer();
  s.wall(0, 0, 64, 64, 0);
  // Only a 1x1 wall cell: only 1x1 variants fit.
  const cands = paintingCandidates263(s, 0, 64, 1, 0);
  const ones = PAINTING_VARIANTS263.filter((v) => v.width === 1 && v.height === 1 && isPaintingPlaceable263(v));
  ok('placeable tag has 47 of 51 variants (earth, fire, water, wind excluded)', PAINTING_PLACEABLE_COUNT263 === 47 && PAINTING_PLACEABLE_IDS263.length === 47 &&
    ['earth', 'fire', 'water', 'wind'].every((id) => !isPaintingPlaceable263(id)));
  ok('only 1x1 placeable variants fit a 1x1 wall', cands.length === ones.length && cands.every((c) => c.variant.width === 1 && c.variant.height === 1), `${cands.length}/${ones.length}`);
  ok('paintingFits rejects outside world height', !paintingFits263(s, 0, -70, 1, 1, 1, 0));
  ok('footprint count = w*h', paintingFoot263(2, 64, 3, 3, 4, 0).length === 12);
  ok('no wall means no fit', paintingCandidates263(makeServer(), 0, 64, 1, 0).length === 0);

  // Painting.calculateBoundingBox layout: fixed hang cell, counter-clockwise
  // footprint, even width/height centred by 0.5, footprint extends up.
  const L = (dir, w, h) => paintingLayout263(10, 20, 30, dir, w, h);
  ok('layout south 4x4 keeps x and centres y', JSON.stringify(L(0, 4, 4)) === JSON.stringify({ x: 9, y: 19, z: 30 }), JSON.stringify(L(0, 4, 4)));
  ok('layout north 4x4 extends toward -x', JSON.stringify(L(2, 4, 4)) === JSON.stringify({ x: 8, y: 19, z: 30 }), JSON.stringify(L(2, 4, 4)));
  ok('layout west 3x2 extends toward +z', JSON.stringify(L(1, 3, 2)) === JSON.stringify({ x: 10, y: 20, z: 29 }), JSON.stringify(L(1, 3, 2)));
  ok('layout east 2x1 extends toward -z', JSON.stringify(L(3, 2, 1)) === JSON.stringify({ x: 10, y: 20, z: 29 }), JSON.stringify(L(3, 2, 1)));
  ok('layout 1x1 is the hang cell', JSON.stringify(L(2, 1, 1)) === JSON.stringify({ x: 10, y: 20, z: 30 }));
  ok('layout south 2x1 starts at the hang cell column', JSON.stringify(L(0, 2, 1)) === JSON.stringify({ x: 10, y: 20, z: 30 }));
  ok('layout north 2x1 extends toward -x', JSON.stringify(L(2, 2, 1)) === JSON.stringify({ x: 9, y: 20, z: 30 }));

  s.creative = true;
  s.sent.length = 0;
  const held = { id: 321, count: 1, damage: 0, nbt: null };
  const placed = placePainting263(s, 0, 64, 0, 3, held, () => 0);
  ok('placePainting on south face succeeds', placed && s.paintings.length === 1);
  const pt = s.paintings[0];
  ok('held painting is not consumed in creative', held.count === 1);
  const pkt = s.sent.find((p) => p.name === 'spawn_entity_painting');
  ok('painting spawn packet carries real 26.3 entity and variant', !!pkt && pkt.entity263.id === 94 && pkt.entity263.name === 'painting' &&
    pkt.entity263.width === 0.5 && pkt.variant === pt.variant && pkt.width === pt.w && pkt.height === pt.h, JSON.stringify(pkt && { v: pkt.variant, e: pkt.entity263 }));
  ok('painting packet keeps legacy fields', pkt && typeof pkt.title === 'string' && pkt.location && pkt.direction === 0);
  ok('second painting in the same cell is blocked', !placePainting263(s, 0, 64, 0, 3, held, () => 0));
  ok('top and bottom faces are rejected', !placePainting263(s, 0, 64, 0, 1, held) && !placePainting263(s, 0, 64, 0, 0, held));
  ok('air block click is rejected', !placePainting263(s, 5, 64, 5, 3, held));

  // North-facing wall: clicked block (0,64,2) on its -z face, hang cell (0,64,1), footprint extends -x.
  {
    const t = makeServer(); t.creative = true;
    t.wall(-1, 0, 64, 64, 2);
    const csN = paintingCandidates263(t, 0, 64, 1, 2);
    const areaN = Math.max(...csN.map((c) => c.variant.width * c.variant.height));
    const bestN = csN.filter((c) => c.variant.width * c.variant.height === areaN);
    const goodN = placePainting263(t, 0, 64, 2, 2, { id: 321, count: 1 }, () => 0.5 / bestN.length);
    const pN = t.paintings[0];
    const locN = pN ? paintingLoc263(pN) : null;
    ok('north-facing 2x1 painting uses the counter-clockwise footprint and hang cell', goodN && pN.facing === 2 && pN.w === 2 && pN.x === -1 && pN.z === 1 && locN.x === 0 && locN.y === 64 && locN.z === 1, JSON.stringify({ pN, locN }));
  }

  // Every placeable variant can be placed with its real size at the vanilla anchor.
  let placedAll = 0, badPlace = null;
  for (const v of PAINTING_VARIANTS263) {
    if (!isPaintingPlaceable263(v)) continue;
    const t = makeServer();
    t.creative = true;
    const a = paintingLayout263(0, 64, 1, 0, v.width, v.height);
    // Wall behind exactly this footprint.
    t.wall(a.x, a.x + v.width - 1, a.y, a.y + v.height - 1, 0);
    const cs = paintingCandidates263(t, 0, 64, 1, 0);
    const maxArea = Math.max(...cs.map((c) => c.variant.width * c.variant.height));
    const best = cs.filter((c) => c.variant.width * c.variant.height === maxArea);
    const idx = best.findIndex((c) => c.variant.id === v.id);
    if (idx < 0) { badPlace = v.id + ' not in best: ' + cs.map((c) => c.variant.id).join(','); continue; }
    const good = placePainting263(t, 0, 64, 0, 3, { id: 321, count: 1 }, () => (idx + 0.25) / best.length);
    const got = t.paintings[0];
    if (good && got && got.variant === v.id && got.w === v.width && got.h === v.height && got.x === a.x && got.y === a.y && got.z === a.z) placedAll++;
    else badPlace = v.id + ' placed ' + JSON.stringify(got);
  }
  ok('all 47 placeable variants place with their real size and vanilla anchor', placedAll === 47, `${placedAll} ${badPlace || ''}`);

  // The 4 elemental 2x2 variants are never picked by natural placement.
  let excludedBad = 0;
  for (const id of ['earth', 'fire', 'water', 'wind']) {
    const t = makeServer(); t.creative = true; t.wall(-4, 4, 60, 68, 0);
    const v = paintingVariant263(id);
    if (!v || v.width !== 2 || v.height !== 2) excludedBad++;
    if (paintingCandidates263(t, 0, 64, 1, 0).some((c) => c.variant.id === id)) excludedBad++;
    for (let i = 0; i < 20; i++) {
      const p = pickPaintingCandidate263(t, 0, 64, 1, 0, () => (i + 0.5) / 20);
      if (p && p.variant.id === id) excludedBad++;
    }
  }
  ok('earth, fire, water, wind exist as 2x2 variants but are never picked naturally', excludedBad === 0, String(excludedBad));
  {
    const t = makeServer();
    loadPaintings263(t, [{ x: 0, y: 64, z: 1, w: 2, h: 2, sx: 0, sy: 64, sz: 0, facing: 0, variant: 'fire' }]);
    t.sent.length = 0;
    spawnPaintings263(t);
    ok('explicit non-placeable variant (fire) loads and spawns with real 2x2 size', t.paintings[0].variant === 'fire' && t.paintings[0].w === 2 && t.sent[0].variant === 'fire' && t.sent[0].width === 2);
  }

  // Full 9x9 wall: all 47 placeable variants fit; only the largest area is picked.
  const big = makeServer();
  big.creative = true;
  big.wall(-4, 4, 60, 68, 0);
  const all = paintingCandidates263(big, 0, 64, 1, 0);
  ok('all 47 placeable variants fit a 9x9 wall', all.length === 47, String(all.length));
  const maxArea = Math.max(...all.map((c) => c.variant.width * c.variant.height));
  const best = all.filter((c) => c.variant.width * c.variant.height === maxArea);
  const first = pickPaintingCandidate263(big, 0, 64, 1, 0, () => 0);
  const last = pickPaintingCandidate263(big, 0, 64, 1, 0, () => 0.999999);
  ok('pick with rand 0 takes first largest-area variant', first.variant.id === best[0].variant.id && first.variant.width * first.variant.height === maxArea && maxArea === 16, first.variant.id);
  ok('pick with rand near 1 takes last largest-area variant', last.variant.id === best[best.length - 1].variant.id, last.variant.id);
  const counts = new Map();
  for (let i = 0; i < 4700; i++) {
    const r = ((i + 0.5) / 4700);
    const p = pickPaintingCandidate263(big, 0, 64, 1, 0, () => r);
    counts.set(p.variant.id, (counts.get(p.variant.id) || 0) + 1);
  }
  const per = 4700 / best.length;
  ok('largest-area rule: only max-area variants are picked, uniformly', counts.size === best.length && best.every((c) => counts.get(c.variant.id) === per) && all.filter((c) => c.variant.width * c.variant.height < maxArea).every((c) => !counts.has(c.variant.id)), `${counts.size}/${best.length} per=${per} max=${maxArea}`);
}

// ---- 4. paint breaks, drops, support pops, persistence ----------------------
{
  const s = makeServer();
  s.wall(-4, 4, 60, 68, 0);
  // Pick a big 4x4 variant: burning_skull is 4x4.
  const v = paintingVariant263('burning_skull');
  const cs = paintingCandidates263(s, 0, 64, 1, 0);
  const maxArea = Math.max(...cs.map((c) => c.variant.width * c.variant.height));
  const best = cs.filter((c) => c.variant.width * c.variant.height === maxArea);
  const idx = best.findIndex((c) => c.variant.id === v.id);
  const held = { id: 321, count: 1, damage: 0, nbt: null };
  ok('place 4x4 burning_skull in survival', placePainting263(s, 0, 64, 0, 3, held, () => (idx + 0.25) / best.length));
  ok('survival consumes one painting', held.count === 0 && s.sinv.main[0] === null && s.synced >= 1);
  const pt = s.paintings[0];
  ok('recorded footprint is 4x4 at the vanilla anchor', pt.w === 4 && pt.h === 4 && pt.variant === 'burning_skull' && pt.x === -1 && pt.y === 63 && pt.z === 1, JSON.stringify(pt));
  const loc4 = paintingLoc263(pt);
  ok('protocol location is the vanilla hang cell (0,64,1)', loc4.x === 0 && loc4.y === 64 && loc4.z === 1, JSON.stringify(loc4));
  s.sent.length = 0; s.drops.length = 0;
  const bp = paintingNbt263(pt);
  ok('painting NBT carries real 26.3 variant id and lowercase facing', bp.id === 'minecraft:painting' && bp.variant === 'minecraft:burning_skull' && bp.facing === 0 && bp.Facing === undefined);

  // Support pop: remove one wall cell behind the footprint.
  const wallCell = [pt.x, pt.y, pt.sz];
  const popped = popPaintings263(s, wallCell[0], wallCell[1], wallCell[2]);
  ok('support pop removes the painting', popped === 1 && s.paintings.length === 0);
  ok('support pop drops the painting item', s.drops.length === 1 && itemName263(s.drops[0].stack.id, 0) === 'minecraft:painting', JSON.stringify(s.drops));
  ok('pop sends entity_destroy', s.sent.some((p) => p.name === 'entity_destroy' && p.entityIds.includes(pt.eid)));

  // break in survival drops; creative and doEntityDrops=false do not.
  const s2 = makeServer(); s2.wall(0, 0, 64, 64, 0);
  const h2 = { id: 321, count: 2, damage: 0, nbt: null };
  placePainting263(s2, 0, 64, 0, 3, h2, () => 0);
  const p2 = s2.paintings[0];
  s2.drops.length = 0;
  ok('breakPainting returns true and drops', breakPainting263(s2, p2.eid) && s2.drops.length === 1 && s2.paintings.length === 0);
  const s3 = makeServer(); s3.wall(0, 0, 64, 64, 0); s3.creative = true;
  placePainting263(s3, 0, 64, 0, 3, { id: 321, count: 1 }, () => 0);
  s3.drops.length = 0;
  breakPainting263(s3, s3.paintings[0].eid);
  ok('creative break drops nothing', s3.drops.length === 0);
  const s4 = makeServer(); s4.wall(0, 0, 64, 64, 0); s4.rules.doEntityDrops = false;
  placePainting263(s4, 0, 64, 0, 3, { id: 321, count: 1 }, () => 0);
  s4.drops.length = 0;
  breakPainting263(s4, s4.paintings[0].eid);
  ok('doEntityDrops=false drops nothing', s4.drops.length === 0);

  // Persistence and boot re-emit; old title-only saves resolve to a variant.
  const sP = makeServer(); sP.wall(0, 0, 64, 64, 0); sP.creative = true;
  placePainting263(sP, 0, 64, 0, 3, { id: 321, count: 1 }, () => 0);
  const packed = packPaintings263(sP);
  ok('pack keeps variant, size and support', packed.length === 1 && !!paintingVariant263(packed[0].variant) && packed[0].w === 1 && packed[0].h === 1);
  const s5 = makeServer();
  loadPaintings263(s5, [{ x: 1, y: 64, z: 0, w: 1, h: 1, sx: 2, sy: 64, sz: 0, facing: 2, title: 'Aztec' }, { x: 3, y: 64, z: 0, w: 2, h: 1, sx: 4, sy: 64, sz: 0, facing: 2, title: 'Pool' }]);
  ok('old title-only painting loads as its real variant', s5.paintings[0].variant === 'aztec' && s5.paintings[1].variant === 'pool' && s5.paintings[1].w === 2);
  packPaintings263(s5);
  s5.sent.length = 0;
  const emitted = spawnPaintings263(s5);
  ok('spawnPaintings re-emits both paintings with eids', emitted === 2 && s5.paintings.every((p) => p.eid > 0) && s5.sent.filter((p) => p.name === 'spawn_entity_painting').length === 2);
  ok('spawn packet for saved painting has 26.3 fields', s5.sent[0].entity263.id === 94 && s5.sent[0].variant === 'aztec' && s5.sent[0].width === 1);
  ok('pack/load round trip keeps all fields', JSON.stringify(loadPaintings263(makeServer(), packed).map((p) => ({ v: p.variant, x: p.x, y: p.y, z: p.z, f: p.facing }))) ===
    JSON.stringify([{ v: packed[0].variant, x: packed[0].x, y: packed[0].y, z: packed[0].z, f: packed[0].facing }]));
}

// ---- 5. frames: info, map-in-frame, hitbox ----------------------------------
{
  const f = frameKindForName('item_frame'), g = frameKindForName('glow_item_frame');
  ok('frameKindForName anchors', f.kind === 'item_frame' && g.kind === 'glow_item_frame' && frameKindForName('minecraft:glow_item_frame') === g);
  ok('frameInfoForStack legacy 389', frameInfoForStack({ id: 389 }).kind === 'item_frame');
  ok('frameInfoForStack glow row/name/26.3 id', frameInfoForStack({ id: 6249, name: 'glow_item_frame', itemId263: 1376 }).kind === 'glow_item_frame' &&
    frameInfoForStack({ id: 999, itemId263: 1376 }).kind === 'glow_item_frame' && frameInfoForStack({ name: 'minecraft:glow_item_frame' }).kind === 'glow_item_frame');
  ok('frameInfoForStack non-frame null', frameInfoForStack({ id: 1, name: 'stone' }) === null && frameInfoForStack(null) === null);
  ok('isFilledMapStack legacy 358 and canonical name', isFilledMapStack({ id: 358, damage: 3 }) && isFilledMapStack({ name: 'filled_map' }) && isFilledMapStack({ itemId263: 1238 }) && !isFilledMapStack({ id: 1 }));
  const mi = frameMapInfo263({ rotation: 5, item: { id: 358, damage: 7, nbt: null } });
  ok('map in frame: map id from damage and rotation % 4', mi.isMap && mi.mapId === 7 && mi.rotationStep === 1, JSON.stringify(mi));
  const mi2 = frameMapInfo263({ rotation: 2, item: { id: 358, damage: 1, nbt: { MapId: 12 } } });
  ok('map in frame: NBT MapId wins', mi2.isMap && mi2.mapId === 12 && mi2.rotationStep === 2);
  ok('non-map frame item rotation is 45 degree steps', frameMapInfo263({ rotation: 5, item: { id: 1 } }).isMap === false && frameMapInfo263({ rotation: 5, item: { id: 1 } }).rotationStep === 5);
  // ItemFrame.createBoundingBox: 0.75 x 0.75 x 0.0625, 0.46875 toward the wall; 1x1 with a map.
  const fr = { x: 2, y: 64, z: 5, facing: 0, glow: false, kind: 'item_frame' };
  const hb = frameHitbox263(fr);
  ok('frame hitbox is 0.75 x 0.75 x 0.0625', hb.width === 0.75 && hb.height === 0.75 && hb.depth === 0.0625 && close(hb.maxX - hb.minX, 0.75) && close(hb.maxY - hb.minY, 0.75) && close(hb.maxZ - hb.minZ, 0.0625), JSON.stringify(hb));
  ok('frame hitbox sits 0.46875 in front of the wall', close(hb.center.x, 2.5) && close(hb.center.y, 64.5) && close(hb.center.z, 5.5 - 0.46875), JSON.stringify(hb.center));
  ok('south frame hitbox touches the wall face z=5.0', close(hb.minX, 2.125) && close(hb.maxX, 2.875) && close(hb.minY, 64.125) && close(hb.maxY, 64.875) && close(hb.minZ, 5.0) && close(hb.maxZ, 5.0625), JSON.stringify(hb));
  const hbMap = frameHitbox263({ ...fr, item: { id: 358, count: 1, damage: 2, nbt: null } });
  ok('map in frame hitbox grows to 1.0 x 1.0 x 0.0625', hbMap.width === 1 && hbMap.height === 1 && hbMap.depth === 0.0625 && close(hbMap.maxX - hbMap.minX, 1) && close(hbMap.minY, 64) && close(hbMap.maxY, 65) && close(hbMap.maxZ - hbMap.minZ, 0.0625), JSON.stringify(hbMap));
  const hbN = frameHitbox263({ x: 2, y: 64, z: 5, facing: 2, glow: true, kind: 'glow_item_frame' });
  ok('glow frame hitbox turns to the north wall', close(hbN.center.z, 5.5 + 0.46875) && close(hbN.minZ, 5.9375) && close(hbN.maxZ, 6.0) && hbN.kind === 'glow_item_frame', JSON.stringify(hbN));
  const hbW = frameHitbox263({ x: 2, y: 64, z: 5, facing: 1, kind: 'item_frame' });
  ok('west frame hitbox is 0.0625 thick on X and 0.75 wide on Z', close(hbW.center.x, 2.5 + 0.46875) && close(hbW.maxX - hbW.minX, 0.0625) && close(hbW.maxZ - hbW.minZ, 0.75) && close(hbW.maxX, 3.0), JSON.stringify(hbW));
  const hbE = frameHitbox263({ x: 2, y: 64, z: 5, facing: 3, kind: 'item_frame' });
  ok('east frame hitbox sits toward -X and is 0.0625 thick', close(hbE.center.x, 2.5 - 0.46875) && close(hbE.minX, 2.0) && close(hbE.maxX, 2.0625) && close(hbE.maxZ - hbE.minZ, 0.75), JSON.stringify(hbE));
}

// ---- 6. frames: place, insert, rotate, break, drops, persistence ------------
{
  const s = makeServer();
  s.wall(0, 0, 64, 64, 0);
  const held = { id: 389, count: 2, damage: 0, nbt: null };
  ok('place item frame on south face', placeFrame263(s, 0, 64, 0, 3, held));
  ok('place consumes one frame item', held.count === 1);
  let fr = s.frames[0];
  ok('frame record has real 26.3 kind/glow and facing 0', fr.kind === 'item_frame' && fr.glow === false && fr.facing === 0 && fr.x === 0 && fr.y === 64 && fr.z === 1);
  let pkt = s.sent.find((p) => p.name === 'spawn_entity' && p.entityId === fr.eid);
  ok('frame spawn packet has real 26.3 id/name/dims and glow flag', pkt && pkt.type === 71 && pkt.name263 === 'minecraft:item_frame' && pkt.entity263.id === 74 &&
    pkt.entity263.width === 0.5 && pkt.glow === false && pkt.objectData === 0, JSON.stringify(pkt));
  ok('frame place sound uses 26.3 event', s.sent.some((p) => p.name === 'named_sound_effect' && p.soundName === 'entity.item_frame.place'));

  // glow frame in the cell above (wall extended).
  s.wall(0, 0, 65, 66, 0);
  const glow = { id: 6249, name: 'glow_item_frame', itemId263: 1376, count: 1, damage: 0, nbt: null };
  ok('place glow item frame above', placeFrame263(s, 0, 65, 0, 3, glow));
  const gfr = s.frames[1];
  ok('glow frame recorded', gfr.kind === 'glow_item_frame' && gfr.glow === true);
  pkt = s.sent.find((p) => p.name === 'spawn_entity' && p.entityId === gfr.eid);
  ok('glow frame spawn packet has real 26.3 entity 61', pkt && pkt.name263 === 'minecraft:glow_item_frame' && pkt.entity263.id === 61 && pkt.glow === true);
  ok('glow frame place sound', s.sent.some((p) => p.name === 'named_sound_effect' && p.soundName === 'entity.glow_item_frame.place'));

  // bad placements
  ok('non-frame item cannot place a frame', !placeFrame263(s, 0, 66, 0, 3, { id: 1, count: 1 }));
  ok('frame on top face rejected', !placeFrame263(s, 0, 66, 0, 1, { id: 389, count: 1 }));
  ok('frame into air rejected', !placeFrame263(s, 4, 64, 4, 3, { id: 389, count: 1 }));
  ok('frame into occupied cell rejected', !placeFrame263(s, 0, 64, 0, 3, { id: 389, count: 1 }));

  // map in frame
  const map = { id: 358, count: 1, damage: 4, nbt: null };
  s.sent.length = 0;
  ok('insert filled map into frame', frameUse263(s, fr, map));
  ok('map stored count 1 and map id readable', fr.item.id === 358 && fr.item.damage === 4 && fr.item.count === 1);
  const meta = s.sent.find((p) => p.name === 'entity_metadata');
  ok('frame item metadata sync (DATA_ITEM 9, DATA_ROTATION 10)', meta && meta.entityId === fr.eid && meta.metadata[9].id === 358 && meta.metadata[10] === 0);
  ok('map in frame info after insert', frameMapInfo263(fr).isMap && frameMapInfo263(fr).mapId === 4 && frameMapInfo263(fr).rotationStep === 0);
  // rotate step by step
  for (let i = 0; i < 5; i++) frameUse263(s, fr, null);
  ok('empty hand rotates 8 steps', fr.rotation === 5);
  ok('map rotation step uses rotation % 4', frameMapInfo263(fr).rotationStep === 1);
  ok('rotate sound uses 26.3 event', s.sent.some((p) => p.name === 'named_sound_effect' && p.soundName === 'entity.item_frame.rotate_item'));
  // 26.3 ItemFrame.interact: a non-empty frame always rotates, even with a held item
  const rotBefore = fr.rotation, itemBefore = JSON.stringify(fr.item);
  ok('occupied frame with a held item rotates the existing item (no replace)', frameUse263(s, fr, { id: 1, count: 1 }) && fr.rotation === (rotBefore + 1) % 8 && JSON.stringify(fr.item) === itemBefore);
  // empty frame with empty hand does nothing
  const sEmpty = makeServer(); sEmpty.wall(0, 0, 64, 64, 0); sEmpty.creative = true;
  placeFrame263(sEmpty, 0, 64, 0, 3, { id: 389, count: 1 });
  ok('empty frame + empty hand returns false', !frameUse263(sEmpty, sEmpty.frames[0], null));

  // punch: item first, then frame
  s.drops.length = 0; s.sent.length = 0;
  ok('first punch drops the map and keeps the frame', frameHit263(s, fr.eid) && s.drops.length === 1 && s.drops[0].stack.id === 358 && fr.item === null && s.frames.length === 2);
  ok('item removal metadata + sound', s.sent.some((p) => p.name === 'entity_metadata' && p.metadata[9] === null) && s.sent.some((p) => p.name === 'named_sound_effect' && p.soundName === 'entity.item_frame.remove_item'));
  s.drops.length = 0;
  ok('second punch breaks the frame and drops item_frame', frameHit263(s, fr.eid) && s.frames.length === 1 && s.drops.length === 1 &&
    s.drops[0].stack.id === 389 && itemName263(s.drops[0].stack.id, 0) === 'minecraft:item_frame');
  ok('frame break sound uses 26.3 event', s.sent.some((p) => p.name === 'named_sound_effect' && p.soundName === 'entity.item_frame.break'));

  // glow frame break drops glow_item_frame (row 6249, item 26.3 id 1376)
  s.drops.length = 0;
  ok('glow frame hit drops glow_item_frame', frameHit263(s, gfr.eid) && s.drops.length === 1 &&
    s.drops[0].stack.id === 6249 && itemName263(6249, 0) === 'minecraft:glow_item_frame');
  ok('glow frame break sound', s.sent.some((p) => p.name === 'named_sound_effect' && p.soundName === 'entity.glow_item_frame.break'));

  // creative hit drops nothing
  const sc = makeServer(); sc.wall(0, 0, 64, 64, 0); sc.creative = true;
  placeFrame263(sc, 0, 64, 0, 3, { id: 6249, name: 'glow_item_frame', count: 1 });
  sc.drops.length = 0;
  frameHit263(sc, sc.frames[0].eid);
  ok('creative frame break drops nothing', sc.frames.length === 0 && sc.drops.length === 0);

  // support pop: drops contents + the right frame item
  const sp = makeServer(); sp.wall(0, 0, 64, 64, 0); sp.creative = true;
  placeFrame263(sp, 0, 64, 0, 3, { id: 389, count: 1 });
  const pf = sp.frames[0];
  frameUse263(sp, pf, { id: 1, count: 1, damage: 0 });
  sp.creative = false; sp.drops.length = 0;
  ok('support pop removes frame', pf && popFrames263(sp, 0, 64, 0) === 1 && sp.frames.length === 0);
  ok('support pop drops content and frame item', sp.drops.length === 2 && sp.drops.some((d) => d.stack.id === 1) && sp.drops.some((d) => d.stack.id === 389));
  const sg = makeServer(); sg.wall(0, 0, 64, 64, 0); sg.creative = true;
  placeFrame263(sg, 0, 64, 0, 3, { id: 6249, name: 'glow_item_frame', count: 1 });
  sg.creative = false; sg.drops.length = 0;
  popFrames263(sg, 0, 64, 0);
  ok('glow frame support pop drops glow_item_frame', sg.drops.length === 1 && sg.drops[0].stack.id === 6249);

  // persistence round trip + boot re-emit
  const sn = makeServer(); sn.wall(0, 0, 64, 66, 0);
  placeFrame263(sn, 0, 64, 0, 3, { id: 389, count: 1 });
  frameUse263(sn, sn.frames[0], { id: 358, count: 1, damage: 2, nbt: { MapId: 2 } });
  frameUse263(sn, sn.frames[0], null);
  // second is a glow frame
  placeFrame263(sn, 0, 65, 0, 3, { id: 6249, name: 'glow_item_frame', count: 1 });
  const packed = packFrames263(sn);
  ok('pack keeps glow, kind, item and rotation', packed.length === 2 && packed[0].glow === false && packed[0].rotation === 1 && packed[0].item.id === 358 &&
    packed[1].glow === true && packed[1].kind === 'glow_item_frame');
  const sl = makeServer();
  loadFrames263(sl, packed);
  ok('load restores frames with eid null', sl.frames.length === 2 && sl.frames.every((f) => f.eid === null) && sl.frames[1].glow === true);
  loadFrames263(sl, [{ x: 0, y: 64, z: 1, sx: 0, sy: 64, sz: 0, facing: 0, item: null, rotation: 0 }]);
  ok('old saves without glow load as item_frame', sl.frames[0].kind === 'item_frame' && sl.frames[0].glow === false);
  sl.frames = []; // restore the packed two for the boot emit
  loadFrames263(sl, packed);
  sl.sent.length = 0;
  const count = spawnFrames263(sl);
  ok('spawnFrames re-emits both kinds with real 26.3 fields', count === 2 && sl.frames.every((f) => f.eid > 0) &&
    sl.sent.some((p) => p.name === 'spawn_entity' && p.glow === true && p.entity263.id === 61) &&
    sl.sent.some((p) => p.name === 'spawn_entity' && p.glow === false && p.entity263.id === 74 && p.entity263.width === 0.5));
  ok('frame metadata re-emitted for rotated map frame (item 9, rotation 10)', sl.sent.some((p) => p.name === 'entity_metadata' && p.metadata[9] && p.metadata[10] === 1));
  const nb = frameNbt263(sl.frames[1]);
  ok('frame NBT uses real 26.3 entity id', nb.id === 'minecraft:glow_item_frame' && nb.Facing === 0 && nb.ItemRotation === 0);
  const nb2 = frameNbt263(sl.frames[0]);
  ok('item frame NBT keeps rotation and map item', nb2.id === 'minecraft:item_frame' && nb2.ItemRotation === 1 && nb2.Item.damage === 2);
}

// ---- 7. painting and frame overlap ------------------------------------------
{
  const s = makeServer();
  s.wall(-1, 1, 62, 65, 0);
  // A 3x3 painting (bouquet is 3x3) then a frame inside its footprint.
  const v = paintingVariant263('bouquet');
  const cs = paintingCandidates263(s, 0, 64, 1, 0);
  const maxArea = Math.max(...cs.map((c) => c.variant.width * c.variant.height));
  const best = cs.filter((c) => c.variant.width * c.variant.height === maxArea);
  const idx = best.findIndex((c) => c.variant.id === v.id);
  s.creative = true;
  ok('place 3x3 painting', placePainting263(s, 0, 64, 0, 3, { id: 321, count: 1 }, () => (idx + 0.25) / best.length));
  const pt = s.paintings[0];
  ok('3x3 footprint recorded', pt && pt.w === 3 && pt.h === 3 && pt.x === -1 && pt.y === 63 && pt.z === 1, JSON.stringify(pt));
  ok('a frame cannot go inside a painting footprint', !placeFrame263(s, pt.x, pt.y, 0, 3, { id: 389, count: 1 }));
  ok('a painting cannot overlap another painting', !placePainting263(s, 0, 64, 0, 3, { id: 321, count: 1 }, () => 0));
}

console.log(`frames-paintings263: ${passed} passed, ${failed} failed`);
if (failed) {
  for (const f of failures.slice(0, 30)) console.log('  FAIL ' + f);
  process.exit(1);
}
