// Real 26.3 (protocol 777) map-data packet wire layout in the legacy 1.8
// binary decoder (packets.js) and minimal proto-modern decoder (proto-modern.js),
// both decode and encode, with target decorations round-tripping.
// Source: ClientboundMapItemDataPacket.java, MapId.java, MapDecoration.java,
// MapDecorationType(s).java, MapItemSavedData.MapPatch, ComponentSerialization.
// Run: node tests/test-map-packets263.mjs
import { Writer, Reader } from '../app/js/protocol/buffer.js';
import {
  decodePacket, encodePacket263, encodeMapBody263, encodeMapPacket263, encodeMapData263, encodeMap263,
  MAP_DECORATION_TYPES263, MAP_DECORATION_TYPE_BY_ID263, mapDecorationType263,
  mapDecorationTypeId263,
} from '../app/js/protocol/packets.js';
import {
  PLAY_CLIENT_IDS, decodeModernPlay, encodeModernPlay, decodeMapItemData,
  encodeMapItemData263, unframedMapItemData263, framedMapItemData263,
} from '../app/js/protocol/proto-modern.js';
import { decodeModernGamePacket } from '../app/js/protocol/modern-play.js';

let passed = 0, failed = 0;
const failures = [];
function ok(name, cond, detail = '') {
  if (cond) { passed++; return true; }
  failed++;
  failures.push(name + (detail ? ': ' + detail : ''));
  console.error('FAIL ' + name + (detail ? ': ' + detail : ''));
  return false;
}
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const hex = (arr) => [...arr].map((b) => b.toString(16).padStart(2, '0')).join(' ');
const near = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps;

// ---- 1. exact 26.3 field order and varint sizes ----------------------------
{
  // mapId 300 = VarInt AC 02, scale 1, locked true, decorations present,
  // one red_x (registry id 26 = 1A), x 98 (62), y/z 72 (48), rot 8 (08),
  // no name (00), no color patch (width 0 = 00).
  const pkt = {
    mapId: 300, scale: 1, locked: true,
    decorations: [{ type: 'red_x', x: 98, z: 72, rot: 8 }],
    columns: 0,
  };
  const body = encodeMapBody263(pkt);
  const expected = new Uint8Array([0xac, 0x02, 0x01, 0x01, 0x01, 0x01, 0x1a, 0x62, 0x48, 0x08, 0x00, 0x00]);
  ok('26.3 map body exact bytes: mapId VarInt(300)=AC 02, scale, locked, decorations, type 1A, x/y/rot, no patch',
    eq([...body], [...expected]), hex(body));

  const raw = encodeMapPacket263(pkt);
  ok('legacy binary encoder prefixes packet id 0x34 and uses the same 26.3 body',
    raw[0] === 0x34 && eq([...raw.subarray(1)], [...expected]), hex(raw));
  ok('encodeMapData263 aliases the body encoder and encodeMap263 the packet encoder',
    eq([...encodeMapData263(pkt)], [...body]) && eq([...encodeMap263(pkt)], [...raw]));

  const d = decodePacket(raw);
  ok('legacy 1.8 binary decoder (decodePacket 0x34) reads the 26.3 layout with no trailing bytes',
    d.name === 'map' && d.mapId === 300 && d.itemDamage === 300 && d.scale === 1 && d.locked === true &&
    d._extra === undefined && d.columns === 0 && d.patch === null, JSON.stringify(d));
  ok('present decoration list records both decorationsPresent and hasDecorations as true',
    d.decorationsPresent === true && d.hasDecorations === true);
  ok('target red_x decoration round-trips type id/name, x, z/y and rotation',
    d.decorations.length === 1 && d.decorations[0].typeId === 26 && d.decorations[0].type === 'red_x' &&
    d.decorations[0].typeKey === 'red_x' && d.decorations[0].x === 98 &&
    d.decorations[0].z === 72 && d.decorations[0].y === 72 && d.decorations[0].rot === 8,
    JSON.stringify(d.decorations));

  const d2 = decodeModernPlay(PLAY_CLIENT_IDS.MAP_ITEM_DATA, body);
  ok('minimal proto-modern decoder (decodeModernPlay 0x34) reads the same 26.3 fields',
    d2.name === 'map' && d2.mapId === 300 && d2.scale === 1 && d2.locked === true &&
    d2.decorations.length === 1 && d2.decorations[0].type === 'red_x' &&
    d2.decorations[0].x === 98 && d2.decorations[0].z === 72 && d2.decorations[0].rot === 8,
    JSON.stringify(d2));

  const unframed = unframedMapItemData263(pkt);
  ok('proto-modern unframed encoder is packet id 0x34 + exact 26.3 body',
    unframed[0] === PLAY_CLIENT_IDS.MAP_ITEM_DATA && eq([...unframed.subarray(1)], [...expected]), hex(unframed));
  const framed = framedMapItemData263(pkt);
  const fr = new Reader(framed);
  const len = fr.varint();
  ok('proto-modern framed encoder uses a 1-byte length VarInt for this packet and the exact body',
    len === 1 + body.length && fr.u8() === 0x34 && eq([...fr.rest()], [...body]), `len=${len}`);
  ok('encodeMapItemData263 is the body encoder',
    eq([...encodeMapItemData263(pkt)], [...body]));

  const back = encodeMapItemData263(d);
  ok('legacy-decoded 26.3 packet re-encodes byte-identically', eq([...back], [...body]), hex(back));
  const back2 = encodeMapItemData263(d2);
  ok('proto-modern-decoded 26.3 packet re-encodes byte-identically', eq([...back2], [...body]), hex(back2));
}

// ---- 2. VarInt sizes: 1 byte vs 2 bytes, negative coords, patch length ------
{
  const p0 = encodeMapBody263({ mapId: 5, scale: 0, locked: false, decorations: null });
  ok('empty map packet: mapId 1 byte, locked false, decorations absent, width 0',
    eq([...p0], [0x05, 0x00, 0x00, 0x00, 0x00]), hex(p0));
  const p1 = encodeMapBody263({
    mapId: 128, scale: 4, locked: true, decorations: [],
    columns: 1, rows: 1, x: 2, y: 3, data: [0x42],
  });
  ok('mapId 128 is a 2-byte VarInt; present empty decorations list is 01 00; patch fields follow width/height/startX/startY',
    eq([...p1], [0x80, 0x01, 0x04, 0x01, 0x01, 0x00, 0x01, 0x01, 0x02, 0x03, 0x01, 0x42]), hex(p1));
  const p1raw = new Writer().varint(0x34).raw(p1).build();
  const d1 = decodePacket(p1raw);
  ok('empty present decoration list decodes as [], not absent',
    Array.isArray(d1.decorations) && d1.decorations.length === 0 &&
    d1.hasDecorations === true && d1.decorationsPresent === true);
  ok('empty present decoration list re-encodes byte-identically through legacy decoder',
    eq([...encodeMapPacket263(d1)], [...p1raw]), hex(encodeMapPacket263(d1)));
  const d1m = decodeModernPlay(PLAY_CLIENT_IDS.MAP_ITEM_DATA, p1);
  ok('empty present decoration list re-encodes byte-identically through proto-modern decoder',
    d1m.decorationsPresent === true && d1m.hasDecorations === true &&
    eq([...encodeMapItemData263(d1m)], [...p1]) &&
    eq([...unframedMapItemData263(d1m)], [...p1raw]), hex(encodeMapItemData263(d1m)));

  // Absent optional decoration list: exact bytes 05 00 00 00 00 must stay
  // absent after decode->encode, not gain a present-empty list 01 00.
  const absentBody = new Uint8Array([0x05, 0x00, 0x00, 0x00, 0x00]);
  const absentRaw = new Writer().varint(0x34).raw(absentBody).build();
  const da = decodePacket(absentRaw);
  ok('absent decoration list decodes with decorationsPresent=false and hasDecorations=false',
    da.decorationsPresent === false && da.hasDecorations === false &&
    Array.isArray(da.decorations) && da.decorations.length === 0, JSON.stringify(da));
  ok('absent decoration list re-encodes exact bytes through legacy binary path',
    eq([...encodeMapPacket263(da)], [...absentRaw]) &&
    eq([...encodeMapBody263(da)], [...absentBody]) &&
    eq([...encodePacket263(da)], [...absentRaw]),
    hex(encodeMapPacket263(da)));
  const dam = decodeModernPlay(PLAY_CLIENT_IDS.MAP_ITEM_DATA, absentBody);
  ok('absent decoration list decodes with flag false through proto-modern path',
    dam.decorationsPresent === false && dam.hasDecorations === false &&
    eq([...encodeMapItemData263(dam)], [...absentBody]) &&
    eq([...unframedMapItemData263(dam)], [...absentRaw]) &&
    eq([...encodeModernPlay(PLAY_CLIENT_IDS.MAP_ITEM_DATA, dam)], [...absentRaw]),
    hex(encodeMapItemData263(dam)));

  // MapPatch mapColors length uses a VarInt (255 -> FF 01).
  const colors = new Uint8Array(255);
  for (let i = 0; i < 255; i++) colors[i] = i;
  const p2 = {
    mapId: 1, scale: 2, locked: false,
    decorations: [{ type: 'target_x', x: -128, z: 127, rot: 15 }],
    colorPatch: { startX: 4, startY: 5, width: 15, height: 17, mapColors: colors },
  };
  const b2 = encodeMapBody263(p2);
  const off = 2 + 1 + 1 + 1 + 1 + 1 + 1 + 1 + 1; // mapId..name absent
  // mapId(1) scale(1) locked(1) present(1) count(1) type(1) x(1) y(1) rot(1) name(0)
  ok('color patch bytes start width 0F, height 11, startX 04, startY 05, then VarInt length FF 01',
    eq([...b2.subarray(off, off + 6)], [0x0f, 0x11, 0x04, 0x05, 0xff, 0x01]), hex(b2.subarray(off, off + 10)));
  const d2 = decodeModernPlay(PLAY_CLIENT_IDS.MAP_ITEM_DATA, b2);
  ok('target_x negative x, positive y and rot 15 round-trip',
    d2.decorations[0].type === 'target_x' && d2.decorations[0].typeId === 4 &&
    d2.decorations[0].x === -128 && d2.decorations[0].y === 127 && d2.decorations[0].rot === 15,
    JSON.stringify(d2.decorations[0]));
  ok('255-byte color patch round-trips through width/height/startX/startY/VarInt-length data',
    d2.columns === 15 && d2.rows === 17 && d2.x === 4 && d2.y === 5 &&
    d2.data.length === 255 && d2.data[0] === 0 && d2.data[254] === 254 &&
    d2.patch.width === 15 && d2.patch.height === 17 && d2.patch.startX === 4 && d2.patch.startY === 5 &&
    eq([...d2.patch.mapColors], [...colors]), `${d2.data && d2.data.length}`);
}

// ---- 3. map decoration registry ids (40 types) and aliases ------------------
{
  ok('26.3 map_decoration_type has 40 entries in registry order 0..39',
    MAP_DECORATION_TYPES263.length === 40 &&
    MAP_DECORATION_TYPES263.every((t, i) => t.id === i && MAP_DECORATION_TYPE_BY_ID263[i] === t));
  const first = MAP_DECORATION_TYPES263[0], house = MAP_DECORATION_TYPES263[8];
  const redX = MAP_DECORATION_TYPES263[26], warmRuin = MAP_DECORATION_TYPES263[39];
  ok('ids: 0 player, 8 mansion/woodland_mansion, 26 red_x, 39 ocean_ruin_warm/warm_ocean_ruins',
    first.key === 'player' && first.assetId === 'player' &&
    house.key === 'mansion' && house.assetId === 'woodland_mansion' &&
    redX.key === 'red_x' && redX.assetId === 'red_x' &&
    warmRuin.key === 'ocean_ruin_warm' && warmRuin.assetId === 'warm_ocean_ruins',
    JSON.stringify([first, house, redX, warmRuin]));
  ok('decoration type alias lookup accepts registry key and asset id',
    mapDecorationTypeId263('mansion') === 8 && mapDecorationTypeId263('woodland_mansion') === 8 &&
    mapDecorationTypeId263('minecraft:mansion') === 8 &&
    mapDecorationTypeId263('village_desert') === 27 && mapDecorationTypeId263('desert_village') === 27 &&
    mapDecorationTypeId263('ocean_ruin_warm') === 39 && mapDecorationTypeId263('warm_ocean_ruins') === 39 &&
    mapDecorationTypeId263(26) === 26 && mapDecorationType263('nope') === null);

  let roundTripBad = 0;
  for (const t of MAP_DECORATION_TYPES263) {
    const pkt = {
      mapId: t.id, scale: 0, locked: false,
      decorations: [{ type: t.key, x: (t.id * 3) & 127, z: ((-t.id * 2) & 127), rot: t.id & 15 }],
      columns: 0,
    };
    const body = encodeMapBody263(pkt);
    const d = decodeModernPlay(PLAY_CLIENT_IDS.MAP_ITEM_DATA, body);
    if (d.decorations[0].typeId !== t.id || d.decorations[0].typeKey !== t.key ||
        d.decorations[0].type !== t.assetId || d.decorations[0].x !== ((t.id * 3) & 127) ||
        d.decorations[0].rot !== (t.id & 15) || !eq([...encodeMapItemData263(d)], [...body])) {
      roundTripBad++;
    }
  }
  ok('all 40 map decoration types encode/decode/re-encode exactly', roundTripBad === 0, String(roundTripBad));
}

// ---- 4. optional Component display names (NBT round-trip) -------------------
{
  const pkt = {
    mapId: 9, scale: 1, locked: false,
    decorations: [
      { type: 'red_x', x: 1, z: 2, rot: 3, name: { text: 'Treasure', color: 'red' } },
      { type: 'village_plains', x: 4, z: 5, rot: 6, name: 'Plain' },
    ],
    columns: 0,
  };
  const body = encodeMapBody263(pkt);
  const d = decodePacket(new Writer().varint(0x34).raw(body).build());
  ok('optional Component display name (compound) round-trips as plain component object',
    eq(d.decorations[0].name, { text: 'Treasure', color: 'red' }) &&
    d.decorations[0].nameTag && d.decorations[0].nameTag.t === 10,
    JSON.stringify(d.decorations[0]));
  ok('optional Component display name (string) round-trips as a string',
    d.decorations[1].name === 'Plain' && d.decorations[1].nameTag && d.decorations[1].nameTag.t === 8,
    JSON.stringify(d.decorations[1]));
  ok('display name optional bool is written before its NBT tag for each decoration',
    // mapId scale locked present count type x y rot then name-present bool 1, NBT tag 0x0a
    body[9] === 1 && body[10] === 0x0a && body[0] === 9, hex(body.subarray(0, 16)));
  ok('re-encoding decorations with decoded component names is byte-identical',
    eq([...encodeMapItemData263(d)], [...body]));
  const noName = encodeMapBody263({
    mapId: 9, scale: 1, locked: false, decorations: [{ type: 'red_x', x: 1, z: 2, rot: 3 }], columns: 0,
  });
  ok('decoration without a display name has optional bool false and no NBT',
    noName[9] === 0 && decodePacket(new Writer().varint(0x34).raw(noName).build()).decorations[0].name === undefined);
}

// ---- 5. local server packet shape (player icons + target decoration) --------
{
  const local = {
    name: 'map', itemDamage: 300, scale: 1, locked: false,
    icons: [{ type: 0, direction: 8, x: 64, z: 65 }],
    decorations: [{ id: '+', type: 'red_x', x: 98, z: 72, rot: 8 }],
    columns: 0,
  };
  const body = encodeMapBody263(local);
  const d = decodeModernPlay(PLAY_CLIENT_IDS.MAP_ITEM_DATA, body);
  ok('local map packet icons + target decorations both encode as 26.3 MapDecoration entries',
    d.decorations.length === 2 && d.decorations[0].type === 'player' &&
    d.decorations[0].x === 64 && d.decorations[0].z === 65 && d.decorations[0].rot === 8 &&
    d.decorations[1].type === 'red_x' && d.decorations[1].x === 98 && d.decorations[1].z === 72 &&
    d.decorations[1].rot === 8, JSON.stringify(d.decorations));
  ok('re-encoded packet from decoded local shape preserves both decorations',
    eq([...encodeMapItemData263(d)], [...body]));

  // item 13 target decoration from the server uses type woodland_mansion (asset
  // name alias), x/z and target rotation 180 in local degrees; wire rotation is
  // masked by the real MapDecoration constructor to rot & 15.
  const mansion = encodeMapBody263({
    mapId: 7, scale: 1, locked: false, decorations: [{ id: '+', type: 'woodland_mansion', x: 3, z: 4, rot: 180 }],
  });
  const dm = decodeModernPlay(PLAY_CLIENT_IDS.MAP_ITEM_DATA, mansion);
  ok('woodland_mansion alias maps to registry id 8 and wire byte follows MapDecoration rot & 15',
    dm.decorations[0].typeId === 8 && dm.decorations[0].typeKey === 'mansion' &&
    dm.decorations[0].type === 'woodland_mansion' && dm.decorations[0].rot === 4,
    JSON.stringify(dm.decorations[0]));
}

// ---- 6. minimal proto-modern direct helper + modern game event --------------
{
  const pkt = {
    mapId: 42, scale: 3, locked: true,
    decorations: [{ type: 'red_x', x: -1, z: 2, rot: 7, name: { text: 'X' } }],
    columns: 2, rows: 2, x: 10, y: 11, data: [0, 1, 2, 3],
  };
  const body = encodeMapItemData263(pkt);
  const d = decodeMapItemData(new Reader(body));
  ok('decodeMapItemData(Reader) reads the 26.3 body directly',
    d.name === 'map' && d.mapId === 42 && d.scale === 3 && d.locked === true &&
    d.decorations[0].type === 'red_x' && d.decorations[0].rot === 7 && d.columns === 2);
  const ev = decodeModernGamePacket(PLAY_CLIENT_IDS.MAP_ITEM_DATA, body, {});
  ok('modern-play bridge turns 0x34 into a local map event with target decorations',
    ev && ev.events && ev.events.length === 1 && ev.events[0].name === 'map' &&
    ev.events[0].mapId === 42 && ev.events[0].decorations[0].type === 'red_x' &&
    ev.events[0].decorations[0].x === -1 && ev.events[0].decorations[0].z === 2 &&
    ev.events[0].columns === 2 && eq([...ev.events[0].data], [0, 1, 2, 3]),
    JSON.stringify(ev));
}

// ---- 7. legacy 1.8 packet fallback (icons list still decodes) ---------------
{
  // 1.8: id 0x34, mapId 7, scale 0, one icon (type 1 frame, direction 0),
  // x 10, z 11, columns 0.
  const legacy = new Uint8Array([0x34, 0x07, 0x00, 0x01, 0x10, 0x0a, 0x0b, 0x00]);
  const d = decodePacket(legacy);
  ok('legacy 1.8 map packet with icons still decodes (never break the old path)',
    d.name === 'map' && d.itemDamage === 7 && d.scale === 0 && d.icons.length === 1 &&
    d.icons[0].type === 1 && d.icons[0].direction === 0 && d.icons[0].x === 10 && d.icons[0].z === 11 &&
    d.columns === 0 && d.decorationsPresent === false && d.hasDecorations === false,
    JSON.stringify(d));
  const legacyIcon263 = encodeMapPacket263(d);
  const legacyIconBack = decodeModernPlay(PLAY_CLIENT_IDS.MAP_ITEM_DATA, legacyIcon263.subarray(1));
  ok('legacy 1.8 icons are still carried when re-encoded into the 26.3 decoration list',
    legacyIcon263[4] === 0x01 && legacyIconBack.decorations.length === 1 &&
    legacyIconBack.decorations[0].typeId === 1 && legacyIconBack.decorations[0].x === 10 &&
    legacyIconBack.decorations[0].z === 11, hex(legacyIcon263));
  // Icon-free 1.8 layout is byte-identical to 26.3 locked=false/decorations absent.
  const iconFree = new Uint8Array([0x34, 0x07, 0x00, 0x00, 0x01, 0x01, 0x02, 0x03, 0x01, 0x55]);
  const df = decodePacket(iconFree);
  ok('icon-free 1.8 map packet decodes through the 26.3 layout with the same patch bytes',
    df.columns === 1 && df.rows === 1 && df.x === 2 && df.y === 3 && df.data[0] === 0x55 &&
    df.decorationsPresent === false && df.hasDecorations === false, JSON.stringify(df));
  const iconFree263 = encodeMapPacket263(df);
  const iconFreeBack = decodeModernPlay(PLAY_CLIENT_IDS.MAP_ITEM_DATA, iconFree263.subarray(1));
  ok('icon-free 1.8 packet re-encodes to 26.3 absent decorations with patch intact',
    iconFree263[4] === 0x00 && iconFreeBack.decorationsPresent === false &&
    iconFreeBack.hasDecorations === false && iconFreeBack.patch.width === 1 &&
    iconFreeBack.patch.height === 1 && iconFreeBack.patch.startX === 2 &&
    iconFreeBack.patch.startY === 3 && iconFreeBack.patch.mapColors[0] === 0x55,
    hex(iconFree263));
}

// ---- 8. invalid data is rejected clearly ------------------------------------
{
  let badEncode = false;
  try { encodeMapBody263({ mapId: 1, scale: 0, decorations: [{ type: 'not_a_type', x: 0, z: 0, rot: 0 }] }); }
  catch { badEncode = true; }
  ok('unknown decoration type fails encoding instead of writing a corrupt registry id', badEncode);
  let badDecode = false;
  try { decodeMapItemData(new Writer().varint(1).i8(0).bool(false).bool(true).varint(1).varint(40).i8(0).i8(0).i8(0).bool(false).u8(0).build()); }
  catch { badDecode = true; }
  ok('unknown decoration registry id fails decoding', badDecode);
  let badCount = false;
  try { decodeMapItemData(new Writer().varint(1).i8(0).bool(false).bool(true).varint(-1).build()); }
  catch { badCount = true; }
  ok('negative decoration list count fails decoding', badCount);
}

console.log(`map-packets263: ${passed} passed, ${failed} failed`);
if (failed) {
  for (const f of failures.slice(0, 30)) console.log('  FAIL ' + f);
  process.exit(1);
}
