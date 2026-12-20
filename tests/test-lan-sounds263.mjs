// LAN/remote sound forwarding (item 5): protocol validation round trips,
// host LocalServer packaged sound forwarding, guest delivery and entity-id
// remapping, peer gating, and teardown without echo loops.
// Run: node tests/test-lan-sounds263.mjs
import {
  T, encode, decode, PROTO_VERSION, WORLD_SOUND_EFFECTS, BLOCK_ACTION_BLOCK_IDS,
} from '../app/js/net/lan-proto.js';
import { LanHost, LanGuest } from '../app/js/net/lan-session.js';
import {
  installHostSync, installGuestSync, soundPacketFromServer, guestSoundPacket,
  explosionPacketFromServer, worldEventPacketFromServer, blockActionPacketFromServer,
  soundCarrierFromServer, guestExplosionPacket, guestWorldEventPacket, guestBlockActionPacket,
  playGuestExplosion, playGuestWorldEvent, playGuestBlockAction,
  installHostSoundForwarding, uninstallHostSoundForwarding,
} from '../app/js/local/lan-sync.js';
import { fakePair } from '../app/js/net/lan-fake.js';

let checks = 0, failed = 0;
const ok = (name, cond, got) => {
  checks++;
  if (cond) { console.log('ok   ' + name); return; }
  failed++;
  console.log('FAIL ' + name + (got === undefined ? '' : '  (got ' + JSON.stringify(got) + ')'));
};
const eq = (name, a, b) => ok(name + ' = ' + JSON.stringify(b), a === b, a);
const tick = () => new Promise((r) => setTimeout(r, 0));

// ---- 1. protocol: round trip and validation --------------------------------
{
  const full = {
    t: T.SOUND, soundName: 'entity.zombie.hurt', x: 12.5, y: 64, z: -3.25,
    volume: 0.8, pitch: 1.2, category: 'hostile', range: 16, entityId: 42,
  };
  const back = decode(encode(full));
  ok('SOUND round trip decodes', !!back && back.t === T.SOUND);
  eq('soundName survives', back && back.soundName, full.soundName);
  eq('x survives', back && back.x, full.x);
  eq('y survives', back && back.y, full.y);
  eq('z survives', back && back.z, full.z);
  eq('volume survives', back && back.volume, full.volume);
  eq('pitch survives', back && back.pitch, full.pitch);
  eq('category survives', back && back.category, 'hostile');
  eq('range survives', back && back.range, 16);
  eq('entityId survives', back && back.entityId, 42);
  ok('encoded SOUND message is small', encode(full).length < 256, encode(full).length);

  const minimal = decode(encode({ t: T.SOUND, soundName: 'block.stone.break', x: 1, y: 2, z: 3, volume: 1, pitch: 1 }));
  ok('minimal SOUND decodes', !!minimal && minimal.soundName === 'block.stone.break');
  ok('optional fields are omitted when absent',
    minimal && !('category' in minimal) && !('range' in minimal) && !('entityId' in minimal), minimal);

  // Optional fields with null/undefined are treated as absent.
  const nulls = decode(encode({ t: T.SOUND, soundName: 'ui.button.click', x: 0, y: 0, z: 0, volume: 0.25, pitch: 1, category: null, range: null, entityId: null }));
  ok('null optional fields are omitted', !!nulls && !('category' in nulls) && !('range' in nulls) && !('entityId' in nulls), nulls);

  const bads = [
    ['missing soundName', { t: T.SOUND, x: 0, y: 0, z: 0, volume: 1, pitch: 1 }],
    ['empty soundName', { t: T.SOUND, soundName: '', x: 0, y: 0, z: 0, volume: 1, pitch: 1 }],
    ['bad soundName characters', { t: T.SOUND, soundName: 'entity zombie', x: 0, y: 0, z: 0, volume: 1, pitch: 1 }],
    ['path soundName', { t: T.SOUND, soundName: '../bad', x: 0, y: 0, z: 0, volume: 1, pitch: 1 }],
    ['long soundName', { t: T.SOUND, soundName: 'a'.repeat(129), x: 0, y: 0, z: 0, volume: 1, pitch: 1 }],
    ['non-numeric x', { t: T.SOUND, soundName: 'block.stone.break', x: '1', y: 0, z: 0, volume: 1, pitch: 1 }],
    ['infinite y', { t: T.SOUND, soundName: 'block.stone.break', x: 0, y: Infinity, z: 0, volume: 1, pitch: 1 }],
    ['non-numeric z', { t: T.SOUND, soundName: 'block.stone.break', x: 0, y: 0, z: null, volume: 1, pitch: 1 }],
    ['negative volume', { t: T.SOUND, soundName: 'block.stone.break', x: 0, y: 0, z: 0, volume: -1, pitch: 1 }],
    ['huge volume', { t: T.SOUND, soundName: 'block.stone.break', x: 0, y: 0, z: 0, volume: 100001, pitch: 1 }],
    ['zero pitch', { t: T.SOUND, soundName: 'block.stone.break', x: 0, y: 0, z: 0, volume: 1, pitch: 0 }],
    ['huge pitch', { t: T.SOUND, soundName: 'block.stone.break', x: 0, y: 0, z: 0, volume: 1, pitch: 9 }],
    ['missing volume', { t: T.SOUND, soundName: 'block.stone.break', x: 0, y: 0, z: 0, pitch: 1 }],
    ['bad category', { t: T.SOUND, soundName: 'block.stone.break', x: 0, y: 0, z: 0, volume: 1, pitch: 1, category: 'bogus' }],
    ['non-string category', { t: T.SOUND, soundName: 'block.stone.break', x: 0, y: 0, z: 0, volume: 1, pitch: 1, category: 4 }],
    ['zero range', { t: T.SOUND, soundName: 'block.stone.break', x: 0, y: 0, z: 0, volume: 1, pitch: 1, range: 0 }],
    ['negative range', { t: T.SOUND, soundName: 'block.stone.break', x: 0, y: 0, z: 0, volume: 1, pitch: 1, range: -4 }],
    ['huge range', { t: T.SOUND, soundName: 'block.stone.break', x: 0, y: 0, z: 0, volume: 1, pitch: 1, range: 1000001 }],
    ['fractional entityId', { t: T.SOUND, soundName: 'block.stone.break', x: 0, y: 0, z: 0, volume: 1, pitch: 1, entityId: 1.5 }],
    ['string entityId', { t: T.SOUND, soundName: 'block.stone.break', x: 0, y: 0, z: 0, volume: 1, pitch: 1, entityId: '1' }],
    ['far x', { t: T.SOUND, soundName: 'block.stone.break', x: 30000001, y: 0, z: 0, volume: 1, pitch: 1 }],
    ['far y', { t: T.SOUND, soundName: 'block.stone.break', x: 0, y: 100001, z: 0, volume: 1, pitch: 1 }],
  ];
  for (const [name, msg] of bads) ok('rejects SOUND with ' + name, decode(encode(msg)) === null, decode(encode(msg)));
  ok('rejects wrong protocol version for SOUND',
    decode(JSON.stringify({ v: PROTO_VERSION + 1, t: T.SOUND, soundName: 'ui.button.click', x: 0, y: 0, z: 0, volume: 1, pitch: 1 })) === null);
  ok('accepts minecraft: prefixed sound event',
    decode(encode({ t: T.SOUND, soundName: 'minecraft:entity.zombie.hurt', x: 0, y: 0, z: 0, volume: 1, pitch: 1 }))?.soundName === 'minecraft:entity.zombie.hurt');

  // EXPLOSION: coordinates, radius, motion and block-offset records.
  const ex = {
    t: T.EXPLOSION, x: 10.5, y: 64, z: -3, radius: 4,
    motionX: 0.1, motionY: 0.2, motionZ: -0.3, records: [{ x: 1, y: -1, z: 0 }, { x: -2, y: 0, z: 3 }],
  };
  const exBack = decode(encode(ex));
  ok('EXPLOSION round trip decodes', !!exBack && exBack.t === T.EXPLOSION);
  eq('explosion x survives', exBack && exBack.x, ex.x);
  eq('explosion radius survives', exBack && exBack.radius, 4);
  eq('explosion records survive', exBack && exBack.records && exBack.records.length, 2);
  ok('explosion record x survives', exBack && exBack.records[0].x === 1 && exBack.records[1].x === -2);
  eq('explosion motion survives', exBack && exBack.motionZ, -0.3);
  ok('explosion records default empty array', (() => {
    const m = decode(encode({ t: T.EXPLOSION, x: 0, y: 64, z: 0, radius: 4 }));
    return !!m && Array.isArray(m.records) && m.records.length === 0;
  })());
  const badExplosions = [
    ['missing radius', { t: T.EXPLOSION, x: 0, y: 64, z: 0, records: [] }],
    ['zero radius', { t: T.EXPLOSION, x: 0, y: 64, z: 0, radius: 0, records: [] }],
    ['huge radius', { t: T.EXPLOSION, x: 0, y: 64, z: 0, radius: 101, records: [] }],
    ['string x', { t: T.EXPLOSION, x: '1', y: 64, z: 0, radius: 4, records: [] }],
    ['far y', { t: T.EXPLOSION, x: 0, y: 100001, z: 0, radius: 4, records: [] }],
    ['non-array records', { t: T.EXPLOSION, x: 0, y: 64, z: 0, radius: 4, records: 'bad' }],
    ['too many records', { t: T.EXPLOSION, x: 0, y: 64, z: 0, radius: 4, records: Array.from({ length: 4097 }, () => ({ x: 0, y: 0, z: 0 })) }],
    ['non-object record', { t: T.EXPLOSION, x: 0, y: 64, z: 0, radius: 4, records: [5] }],
    ['fractional record offset', { t: T.EXPLOSION, x: 0, y: 64, z: 0, radius: 4, records: [{ x: 0.5, y: 0, z: 0 }] }],
    ['far record offset', { t: T.EXPLOSION, x: 0, y: 64, z: 0, radius: 4, records: [{ x: 513, y: 0, z: 0 }] }],
    ['huge motion', { t: T.EXPLOSION, x: 0, y: 64, z: 0, radius: 4, motionX: 1001, records: [] }],
    ['bad motion', { t: T.EXPLOSION, x: 0, y: 64, z: 0, radius: 4, motionY: 'x', records: [] }],
  ];
  for (const [name, msg] of badExplosions) ok('rejects EXPLOSION with ' + name, decode(encode(msg)) === null, decode(encode(msg)));

  // WORLD_EVENT: sound-carrying jukebox/door/misc events only.
  ok('WORLD_SOUND_EFFECTS lists jukebox and zombie door sounds',
    [1005, 1010, 1012, 2001, 2002].every((id) => WORLD_SOUND_EFFECTS.includes(id)));
  const we = decode(encode({ t: T.WORLD_EVENT, effectId: 1005, location: { x: 4, y: 64, z: -2 }, data: 6296, global: false }));
  ok('WORLD_EVENT round trip decodes', !!we && we.t === T.WORLD_EVENT && we.effectId === 1005);
  ok('world event location survives', we && we.location.x === 4 && we.location.y === 64 && we.location.z === -2);
  eq('world event data survives', we && we.data, 6296);
  eq('world event global defaults false', decode(encode({ t: T.WORLD_EVENT, effectId: 1010, location: { x: 0, y: 64, z: 0 }, data: 0 }))?.global, false);
  ok('world event door break 1012 decodes', decode(encode({ t: T.WORLD_EVENT, effectId: 1012, location: { x: 0, y: 64, z: 0 }, data: 0 }))?.effectId === 1012);
  ok('world event block break 2001 decodes', decode(encode({ t: T.WORLD_EVENT, effectId: 2001, location: { x: 0, y: 64, z: 0 }, data: (64 << 4) }))?.data === (64 << 4));
  const badWorldEvents = [
    ['unknown effect', { t: T.WORLD_EVENT, effectId: 9999, location: { x: 0, y: 64, z: 0 }, data: 0 }],
    ['non-sound effect 1019', { t: T.WORLD_EVENT, effectId: 1019, location: { x: 0, y: 64, z: 0 }, data: 0 }],
    ['fractional effect', { t: T.WORLD_EVENT, effectId: 1005.5, location: { x: 0, y: 64, z: 0 }, data: 0 }],
    ['missing location', { t: T.WORLD_EVENT, effectId: 1005, data: 0 }],
    ['far location', { t: T.WORLD_EVENT, effectId: 1005, location: { x: 0, y: 100001, z: 0 }, data: 0 }],
    ['string data', { t: T.WORLD_EVENT, effectId: 1005, location: { x: 0, y: 64, z: 0 }, data: '6296' }],
    ['fractional data', { t: T.WORLD_EVENT, effectId: 1005, location: { x: 0, y: 64, z: 0 }, data: 1.5 }],
    ['huge data', { t: T.WORLD_EVENT, effectId: 2001, location: { x: 0, y: 64, z: 0 }, data: 0x80000000 }],
    ['non-boolean global', { t: T.WORLD_EVENT, effectId: 1005, location: { x: 0, y: 64, z: 0 }, data: 6296, global: 'yes' }],
  ];
  for (const [name, msg] of badWorldEvents) ok('rejects WORLD_EVENT with ' + name, decode(encode(msg)) === null, decode(encode(msg)));

  // BLOCK_ACTION: piston and note-block sound actions only.
  ok('BLOCK_ACTION_BLOCK_IDS lists piston and note block ids',
    [25, 29, 33, 436].every((id) => BLOCK_ACTION_BLOCK_IDS.includes(id)));
  const ba = decode(encode({ t: T.BLOCK_ACTION, location: { x: 1, y: 65, z: 2 }, byte1: 0, byte2: 5, blockId: 33 }));
  ok('BLOCK_ACTION round trip decodes', !!ba && ba.t === T.BLOCK_ACTION && ba.blockId === 33);
  ok('block action location/bytes survive', ba && ba.location.x === 1 && ba.byte1 === 0 && ba.byte2 === 5);
  ok('note block 25 block action decodes', decode(encode({ t: T.BLOCK_ACTION, location: { x: 0, y: 64, z: 0 }, byte1: 4, byte2: 12, blockId: 25 }))?.byte1 === 4);
  ok('note block 436 block action decodes', decode(encode({ t: T.BLOCK_ACTION, location: { x: 0, y: 64, z: 0 }, byte1: 0, byte2: 0, blockId: 436 }))?.blockId === 436);
  const badBlockActions = [
    ['non-sound block id', { t: T.BLOCK_ACTION, location: { x: 0, y: 64, z: 0 }, byte1: 0, byte2: 0, blockId: 1 }],
    ['missing block id', { t: T.BLOCK_ACTION, location: { x: 0, y: 64, z: 0 }, byte1: 0, byte2: 0 }],
    ['negative byte1', { t: T.BLOCK_ACTION, location: { x: 0, y: 64, z: 0 }, byte1: -1, byte2: 0, blockId: 33 }],
    ['huge byte1', { t: T.BLOCK_ACTION, location: { x: 0, y: 64, z: 0 }, byte1: 256, byte2: 0, blockId: 33 }],
    ['fractional byte2', { t: T.BLOCK_ACTION, location: { x: 0, y: 64, z: 0 }, byte1: 0, byte2: 1.5, blockId: 33 }],
    ['missing location', { t: T.BLOCK_ACTION, byte1: 0, byte2: 0, blockId: 33 }],
    ['far location', { t: T.BLOCK_ACTION, location: { x: 0, y: 0, z: 30000001 }, byte1: 0, byte2: 0, blockId: 33 }],
  ];
  for (const [name, msg] of badBlockActions) ok('rejects BLOCK_ACTION with ' + name, decode(encode(msg)) === null, decode(encode(msg)));
}

// ---- 2. server packet -> LAN message sanitization ---------------------------
{
  const m = soundPacketFromServer({
    name: 'named_sound_effect', soundName: ' block.stone.break ', x: 1, y: 2, z: 3,
    volume: 0.5, pitch: 0.8, category: 'block', range: 16, entityId: 9,
  });
  ok('valid named_sound_effect becomes a SOUND message', !!m && m.t === T.SOUND);
  eq('sound name is trimmed', m && m.soundName, 'block.stone.break');
  eq('server volume is kept', m && m.volume, 0.5);
  eq('server pitch is kept', m && m.pitch, 0.8);
  eq('server category is kept', m && m.category, 'block');
  eq('server range is kept', m && m.range, 16);
  eq('server entity id is kept', m && m.entityId, 9);
  ok('malformed server packets are ignored',
    soundPacketFromServer({ name: 'named_sound_effect', soundName: 'bad name', x: 0, y: 0, z: 0, volume: 1, pitch: 1 }) === null &&
    soundPacketFromServer({ name: 'named_sound_effect', soundName: 'block.stone.break', x: NaN, y: 0, z: 0, volume: 1, pitch: 1 }) === null &&
    soundPacketFromServer({ name: 'chat', soundName: 'x', x: 0, y: 0, z: 0, volume: 1, pitch: 1 }) === null);
  const fallback = soundPacketFromServer({ name: 'named_sound_effect', soundName: 'ui.button.click', x: 0, y: 0, z: 0, volume: 'bad', pitch: NaN });
  ok('bad volume/pitch default safely', !!fallback && fallback.volume === 1 && fallback.pitch === 1, fallback);
  const noCat = soundPacketFromServer({ name: 'named_sound_effect', soundName: 'entity.zombie.hurt', x: 0, y: 0, z: 0, volume: 1, pitch: 1, category: 'bogus' });
  ok('invalid category is omitted, sound still forwards', !!noCat && !('category' in noCat), noCat);
  const badRange = soundPacketFromServer({ name: 'named_sound_effect', soundName: 'entity.zombie.hurt', x: 0, y: 0, z: 0, volume: 1, pitch: 1, range: -2 });
  ok('invalid range is omitted', !!badRange && !('range' in badRange), badRange);
}

// ---- 2b. explosion / world_event / block_action server sanitization -------
{
  const ex = explosionPacketFromServer({
    name: 'explosion', x: 10.5, y: 64, z: -3, radius: 4,
    motionX: 0, motionY: 0.2, motionZ: 0, records: [{ x: 1, y: -1, z: 0 }, { x: 9999, y: 0, z: 0 }, { x: 0.5, y: 0, z: 0 }],
  });
  ok('valid explosion becomes an EXPLOSION message', !!ex && ex.t === T.EXPLOSION);
  eq('explosion packet radius is kept', ex && ex.radius, 4);
  eq('explosion packet motion is kept', ex && ex.motionY, 0.2);
  eq('explosion packet sanitizes records', ex && ex.records.length, 1);
  ok('explosion packet record is integer offsets', ex && ex.records[0].x === 1 && ex.records[0].y === -1);
  ok('explosion packet with too many records is capped',
    (() => {
      const huge = [];
      for (let i = 0; i < 5000; i++) huge.push({ x: 0, y: 0, z: 0 });
      const m = explosionPacketFromServer({ name: 'explosion', x: 0, y: 64, z: 0, radius: 4, records: huge });
      return !!m && m.records.length === 4096;
    })());
  ok('malformed explosion packets are ignored',
    explosionPacketFromServer({ name: 'explosion', x: NaN, y: 64, z: 0, radius: 4, records: [] }) === null &&
    explosionPacketFromServer({ name: 'explosion', x: 0, y: 64, z: 0, radius: 0, records: [] }) === null &&
    explosionPacketFromServer({ name: 'chat', x: 0, y: 64, z: 0 }) === null);

  const we = worldEventPacketFromServer({ name: 'world_event', effectId: 1005, location: { x: 4, y: 64, z: -2 }, data: 6296, global: false });
  ok('valid jukebox world_event becomes a WORLD_EVENT message', !!we && we.t === T.WORLD_EVENT && we.effectId === 1005);
  ok('world_event data and location are kept', we && we.data === 6296 && we.location.x === 4 && we.global === false, we);
  ok('zombie door 1010/1012/2001 world_events become WORLD_EVENT messages',
    [[1010, 0], [1012, 0], [2001, 64]].every(([effectId, data]) => {
      const m = worldEventPacketFromServer({ name: 'world_event', effectId, location: { x: 0, y: 64, z: 0 }, data });
      return !!m && m.t === T.WORLD_EVENT && m.effectId === effectId && m.data === data;
    }));
  ok('malformed/non-sound world_events are ignored',
    worldEventPacketFromServer({ name: 'world_event', effectId: 9999, location: { x: 0, y: 64, z: 0 }, data: 0 }) === null &&
    worldEventPacketFromServer({ name: 'world_event', effectId: 1019, location: { x: 0, y: 64, z: 0 }, data: 0 }) === null &&
    worldEventPacketFromServer({ name: 'world_event', effectId: 1005, location: { x: 'bad', y: 64, z: 0 }, data: 1 }) === null &&
    worldEventPacketFromServer({ name: 'world_event', effectId: 1005, location: { x: 0, y: 64, z: 0 }, data: 1.5 }) === null);
  const weDefaultData = worldEventPacketFromServer({ name: 'world_event', effectId: 1005, location: { x: 0, y: 64, z: 0 } });
  ok('world_event missing data defaults to 0', !!weDefaultData && weDefaultData.data === 0);

  const ba = blockActionPacketFromServer({ name: 'block_action', location: { x: 1, y: 65, z: 2 }, byte1: 0, byte2: 5, blockId: 33 });
  ok('valid piston block_action becomes a BLOCK_ACTION message', !!ba && ba.t === T.BLOCK_ACTION && ba.blockId === 33 && ba.byte1 === 0);
  ok('note block 25/436 block_actions are forwarded',
    blockActionPacketFromServer({ name: 'block_action', location: { x: 0, y: 64, z: 0 }, byte1: 4, byte2: 12, blockId: 25 })?.t === T.BLOCK_ACTION &&
    blockActionPacketFromServer({ name: 'block_action', location: { x: 0, y: 64, z: 0 }, byte1: 0, byte2: 0, blockId: 436 })?.t === T.BLOCK_ACTION);
  ok('malformed/non-sound block_actions are ignored',
    blockActionPacketFromServer({ name: 'block_action', location: { x: 0, y: 64, z: 0 }, byte1: 0, byte2: 0, blockId: 1 }) === null &&
    blockActionPacketFromServer({ name: 'block_action', location: { x: 0, y: 64, z: 0 }, byte1: 256, byte2: 0, blockId: 33 }) === null &&
    blockActionPacketFromServer({ name: 'block_action', location: { x: NaN, y: 64, z: 0 }, byte1: 0, byte2: 0, blockId: 33 }) === null);

  ok('soundCarrierFromServer dispatches named/explosion/world_event/block_action',
    soundCarrierFromServer({ name: 'named_sound_effect', soundName: 'ui.button.click', x: 0, y: 0, z: 0, volume: 1, pitch: 1 })?.t === T.SOUND &&
    soundCarrierFromServer({ name: 'explosion', x: 0, y: 64, z: 0, radius: 4, records: [] })?.t === T.EXPLOSION &&
    soundCarrierFromServer({ name: 'world_event', effectId: 1005, location: { x: 0, y: 64, z: 0 }, data: 6296 })?.t === T.WORLD_EVENT &&
    soundCarrierFromServer({ name: 'block_action', location: { x: 0, y: 64, z: 0 }, byte1: 0, byte2: 0, blockId: 33 })?.t === T.BLOCK_ACTION);
  ok('soundCarrierFromServer ignores non-sound packets',
    soundCarrierFromServer({ name: 'chat', message: 'hi' }) === null &&
    soundCarrierFromServer({ name: 'world_event', effectId: 1019, location: { x: 0, y: 64, z: 0 } }) === null &&
    soundCarrierFromServer({ name: 'block_action', location: { x: 0, y: 64, z: 0 }, byte1: 0, byte2: 0, blockId: 1 }) === null);
}

// ---- 3. host wrapper -> session -> guest delivery, entity remap, no echo ---
(async () => {
  const [cA, cB] = fakePair();
  const hostSent = [];
  const guestCalls = [];
  const guestGame = {
    handlePacket(p) { guestCalls.push(p); },
    entities: {
      map: new Map(),
      spawnMob(p) { this.map.set(p.entityId, { ...p, kind: 'mob', x: p.x, y: p.y, z: p.z, health: p.metadata ? p.metadata[6] : 20 }); },
      teleport() {}, onStatus() {},
    },
    entityRenderer: { remove() {} }, hud: { addChat() {} }, particles: { explosion() {} },
  };
  const hostGame = { entities: { map: new Map() }, entityRenderer: {}, particles: {}, hud: { addChat() {} } };
  const origSend = (p) => { hostSent.push(p); };
  const hostSrv = {
    mobs: { list: new Map(), hurt() {} }, pos: { x: 0, y: 64, z: 0 }, health: 20,
    drops: new Map(), shots: new Map(), dropsTick() {}, onUseEntity() {}, send: origSend,
  };
  const hostSession = new LanHost(cA, { snapshot: () => ({ seed: '7', name: 'W', edits: [], players: [] }) });
  const guestSession = new LanGuest(cB, {});
  const hostBridge = { game: hostGame, server: hostSrv, session: hostSession, guestPos: { x: 0, y: 64, z: 0 } };
  const guestBridge = { game: guestGame, server: null, session: guestSession };
  installHostSync(hostBridge);
  installGuestSync(guestBridge);
  ok('installHostSync wraps the server send once', hostSrv.send !== origSend && typeof hostSrv._lanOrigSend === 'function');
  cA.open(); cB.open();
  await tick(); // HELLO attaches the peer

  // before a peer is attached no sounds go out
  {
    const sent = [];
    const rec = { onMessage() {}, onOpen() {}, onClose() {}, send(t) { sent.push(t); }, close() {} };
    const h = new LanHost(rec, { snapshot: () => ({ seed: '1', edits: [] }) });
    const exMsg = { t: T.EXPLOSION, x: 0, y: 64, z: 0, radius: 4, motionX: 0, motionY: 0, motionZ: 0, records: [] };
    h.broadcastSound({ soundName: 'ui.button.click', x: 0, y: 0, z: 0, volume: 1, pitch: 1 });
    eq('no SOUND is sent before a peer attaches', sent.length, 0);
    h.broadcastLanEvent(exMsg);
    eq('no EXPLOSION is sent before a peer attaches', sent.length, 0);
    h._handle({ t: T.HELLO, id: 'g1' });
    sent.length = 0;
    eq('broadcastLanEvent returns true with an attached peer', h.broadcastLanEvent(exMsg), true);
    const backEx = decode(sent[0]);
    ok('broadcastLanEvent encodes EXPLOSION', !!backEx && backEx.t === T.EXPLOSION && backEx.radius === 4, sent[0]);
    sent.length = 0;
    eq('broadcastSound returns true with an attached peer', h.broadcastSound({ soundName: 'ui.button.click', x: 0, y: 0, z: 0, volume: 1, pitch: 1 }), true);
    const back = decode(sent[0]);
    ok('broadcastSound encodes SOUND', !!back && back.t === T.SOUND && back.soundName === 'ui.button.click', sent[0]);
    h.dropPeer('silent');
    sent.length = 0;
    h.broadcastSound({ soundName: 'ui.button.click', x: 0, y: 0, z: 0, volume: 1, pitch: 1 });
    eq('no SOUND is sent after the peer drops', sent.length, 0);
    h.broadcastLanEvent(exMsg);
    eq('no EXPLOSION is sent after the peer drops', sent.length, 0);
  }

  const localOnly = hostSent.length;
  hostSrv.send({
    name: 'named_sound_effect', soundName: 'entity.zombie.ambient', x: 4, y: 65, z: 6,
    volume: 1, pitch: 0.9, category: 'hostile', range: 16,
  });
  eq('the host local client still gets the packet', hostSent.length, localOnly + 1);
  await tick();
  eq('the guest receives one sound packet', guestCalls.length, 1);
  const p0 = guestCalls[0] || {};
  eq('guest packet is named_sound_effect', p0.name, 'named_sound_effect');
  eq('guest sound name is the real event', p0.soundName, 'entity.zombie.ambient');
  eq('guest x is preserved', p0.x, 4);
  eq('guest y is preserved', p0.y, 65);
  eq('guest z is preserved', p0.z, 6);
  eq('guest volume is preserved', p0.volume, 1);
  eq('guest pitch is preserved', p0.pitch, 0.9);
  eq('guest category is preserved', p0.category, 'hostile');
  eq('guest range is preserved', p0.range, 16);
  ok('guest packet has no entityId when none was sent', !('entityId' in p0), p0);

  // Non-sound packets are not mirrored as sounds.
  hostSrv.send({ name: 'chat', message: 'hello' });
  await tick();
  eq('non-sound packets do not reach the guest sound handler', guestCalls.length, 1);

  // Host mob id 7 is drawn on the guest under a client entity id; sound
  // follow ids must be remapped, unknown host ids dropped.
  hostSession.broadcastMobs([[7, 54, 3, 65, 4, 0, 20]]);
  await tick();
  hostSrv.send({
    name: 'named_sound_effect', soundName: 'entity.zombie.hurt', x: 3, y: 65, z: 4,
    volume: 1, pitch: 1, category: 'hostile', range: 16, entityId: 7,
  });
  await tick();
  eq('mapped sound reaches the guest', guestCalls.length, 2);
  const p1 = guestCalls[1] || {};
  ok('mapped entityId is a guest client entity id', Number.isFinite(p1.entityId) && p1.entityId !== 7, p1.entityId);
  ok('mapped entityId exists in the guest entity map', guestGame.entities.map.has(p1.entityId));

  hostSrv.send({
    name: 'named_sound_effect', soundName: 'entity.zombie.death', x: 3, y: 65, z: 4,
    volume: 1, pitch: 1, category: 'hostile', range: 16, entityId: 999,
  });
  await tick();
  eq('unmapped entity sound reaches the guest', guestCalls.length, 3);
  ok('unknown host entityId is dropped', !('entityId' in guestCalls[2]), guestCalls[2]);

  // Explosion carrier: the guest hears the blast and gets sanitized records.
  hostSrv.send({
    name: 'explosion', x: 10, y: 65, z: 12, radius: 4,
    motionX: 0.1, motionY: 0.2, motionZ: -0.1,
    records: [{ x: 1, y: 0, z: -1 }, { x: 9999, y: 0, z: 0 }],
  });
  await tick();
  eq('host explosion reaches the guest once', guestCalls.length, 4);
  const pe = guestCalls[3] || {};
  eq('guest explosion packet is explosion', pe.name, 'explosion');
  ok('guest explosion keeps coordinates', pe.x === 10 && pe.y === 65 && pe.z === 12, pe);
  eq('guest explosion keeps radius', pe.radius, 4);
  ok('guest explosion keeps valid records only', Array.isArray(pe.records) && pe.records.length === 1 && pe.records[0].x === 1, pe.records);
  ok('guest explosion keeps motion', pe.motionX === 0.1 && pe.motionY === 0.2 && pe.motionZ === -0.1, pe);

  // Jukebox play/stop world_event 1005.
  hostSrv.send({ name: 'world_event', effectId: 1005, location: { x: 4, y: 64, z: -2 }, data: 6296, global: false });
  await tick();
  eq('host jukebox world_event reaches the guest once', guestCalls.length, 5);
  const pw = guestCalls[4] || {};
  eq('guest jukebox packet is world_event', pw.name, 'world_event');
  eq('guest jukebox effect is 1005', pw.effectId, 1005);
  eq('guest jukebox record id is kept', pw.data, 6296);
  ok('guest jukebox location is kept', pw.location && pw.location.x === 4 && pw.location.y === 64 && pw.location.z === -2, pw.location);

  // Zombie door batter/break world events.
  hostSrv.send({ name: 'world_event', effectId: 1010, location: { x: 1, y: 64, z: 1 }, data: 0, global: false });
  await tick();
  eq('host zombie door attack world_event reaches the guest', guestCalls.length, 6);
  eq('guest zombie door attack effect is 1010', guestCalls[5] && guestCalls[5].effectId, 1010);
  hostSrv.send({ name: 'world_event', effectId: 1012, location: { x: 1, y: 64, z: 1 }, data: 0, global: false });
  await tick();
  eq('host zombie door break world_event reaches the guest', guestCalls.length, 7);
  eq('guest zombie door break effect is 1012', guestCalls[6] && guestCalls[6].effectId, 1012);
  hostSrv.send({ name: 'world_event', effectId: 2001, location: { x: 1, y: 64, z: 1 }, data: (64 << 4), global: false });
  await tick();
  eq('host door block-break world_event reaches the guest', guestCalls.length, 8);
  ok('guest door block-break effect carries data', guestCalls[7] && guestCalls[7].effectId === 2001 && guestCalls[7].data === (64 << 4), guestCalls[7]);

  // Piston and note-block block_action carriers.
  hostSrv.send({ name: 'block_action', location: { x: 2, y: 65, z: 3 }, byte1: 0, byte2: 5, blockId: 33 });
  await tick();
  eq('host piston block_action reaches the guest once', guestCalls.length, 9);
  const pb = guestCalls[8] || {};
  eq('guest piston packet is block_action', pb.name, 'block_action');
  ok('guest piston location and bytes are kept', pb.location && pb.location.x === 2 && pb.location.y === 65 && pb.location.z === 3 && pb.byte1 === 0 && pb.byte2 === 5, pb);
  eq('guest piston block id is kept', pb.blockId, 33);
  hostSrv.send({ name: 'block_action', location: { x: 3, y: 65, z: 3 }, byte1: 4, byte2: 12, blockId: 25 });
  await tick();
  eq('host note block block_action reaches the guest', guestCalls.length, 10);
  eq('guest note block block id is 25', guestCalls[9] && guestCalls[9].blockId, 25);

  // Malformed/non-sound carriers never reach the guest.
  hostSrv.send({ name: 'explosion', x: 0, y: 64, z: 0, radius: 0, records: [] });
  hostSrv.send({ name: 'world_event', effectId: 9999, location: { x: 0, y: 64, z: 0 }, data: 0 });
  hostSrv.send({ name: 'world_event', effectId: 1019, location: { x: 0, y: 64, z: 0 }, data: 0 });
  hostSrv.send({ name: 'block_action', location: { x: 0, y: 64, z: 0 }, byte1: 0, byte2: 0, blockId: 1 });
  await tick();
  eq('invalid/non-sound host carriers are not forwarded', guestCalls.length, 10);

  // A packet sent through the guest's own server is not mirrored back.
  const beforeEcho = guestCalls.length;
  guestSession._handle({ t: T.SOUND, soundName: 'entity.zombie.ambient', x: 0, y: 64, z: 0, volume: 1, pitch: 1 });
  eq('direct guest SOUND delivers once', guestCalls.length, beforeEcho + 1);
  guestSession._handle({ t: T.EXPLOSION, x: 0, y: 64, z: 0, radius: 4, motionX: 0, motionY: 0, motionZ: 0, records: [] });
  eq('direct guest EXPLOSION delivers once', guestCalls.length, beforeEcho + 2);
  eq('direct guest EXPLOSION becomes explosion packet', guestCalls[beforeEcho + 1] && guestCalls[beforeEcho + 1].name, 'explosion');
  guestSession._handle({ t: T.WORLD_EVENT, effectId: 1005, location: { x: 0, y: 64, z: 0 }, data: 6296, global: false });
  eq('direct guest WORLD_EVENT delivers once', guestCalls.length, beforeEcho + 3);
  eq('direct guest WORLD_EVENT becomes world_event packet', guestCalls[beforeEcho + 2] && guestCalls[beforeEcho + 2].name, 'world_event');
  guestSession._handle({ t: T.BLOCK_ACTION, location: { x: 0, y: 64, z: 0 }, byte1: 0, byte2: 0, blockId: 33 });
  eq('direct guest BLOCK_ACTION delivers once', guestCalls.length, beforeEcho + 4);
  eq('direct guest BLOCK_ACTION becomes block_action packet', guestCalls[beforeEcho + 3] && guestCalls[beforeEcho + 3].name, 'block_action');

  // Invalid wire carriers never reach the guest handler.
  const afterDirect = guestCalls.length;
  cA.send(undefined);
  cB._msg.forEach((fn) => fn(JSON.stringify({ v: PROTO_VERSION, t: T.SOUND, soundName: 'bad name', x: 0, y: 0, z: 0, volume: 1, pitch: 1 })));
  cB._msg.forEach((fn) => fn(JSON.stringify({ v: PROTO_VERSION, t: T.EXPLOSION, x: 0, y: 64, z: 0, radius: 0, records: [] })));
  cB._msg.forEach((fn) => fn(JSON.stringify({ v: PROTO_VERSION, t: T.WORLD_EVENT, effectId: 9999, location: { x: 0, y: 64, z: 0 }, data: 0 })));
  cB._msg.forEach((fn) => fn(JSON.stringify({ v: PROTO_VERSION, t: T.BLOCK_ACTION, location: { x: 0, y: 64, z: 0 }, byte1: 0, byte2: 0, blockId: 1 })));
  await tick();
  eq('invalid wire carriers are ignored', guestCalls.length, afterDirect);

  // Teardown restores the original send and stops forwarding.
  ok('uninstall restores the original server send', uninstallHostSoundForwarding(hostSrv, hostBridge) === true && hostSrv.send === origSend);
  ok('uninstall is idempotent', uninstallHostSoundForwarding(hostSrv, hostBridge) === false);
  const beforeStop = guestCalls.length;
  hostSrv.send({
    name: 'named_sound_effect', soundName: 'entity.zombie.death', x: 3, y: 65, z: 4,
    volume: 1, pitch: 1, category: 'hostile', range: 16,
  });
  hostSrv.send({ name: 'explosion', x: 0, y: 64, z: 0, radius: 4, records: [] });
  hostSrv.send({ name: 'world_event', effectId: 1005, location: { x: 0, y: 64, z: 0 }, data: 6296 });
  hostSrv.send({ name: 'block_action', location: { x: 0, y: 64, z: 0 }, byte1: 0, byte2: 0, blockId: 33 });
  await tick();
  eq('no sound carrier is forwarded after uninstall', guestCalls.length, beforeStop);

  // Guest fallback when the game has no handlePacket.
  {
    const [cC, cD] = fakePair();
    const fallbackCalls = [];
    const gs = new LanGuest(cD, {});
    const gb = { game: { on_named_sound_effect: (p) => fallbackCalls.push(p) }, server: null, session: gs };
    installGuestSync(gb);
    new LanHost(cC, { snapshot: () => ({ seed: '1', edits: [] }) });
    cC.open(); cD.open();
    await tick();
    gs._handle({ t: T.SOUND, soundName: 'ui.button.click', x: 0, y: 0, z: 0, volume: 0.25, pitch: 1 });
    eq('guest falls back to on_named_sound_effect', fallbackCalls.length, 1);
    eq('fallback packet keeps the event', fallbackCalls[0] && fallbackCalls[0].soundName, 'ui.button.click');
    // direct helper check
    eq('guestSoundPacket builds the packet', guestSoundPacket({ soundName: 'x.y', x: 1, y: 2, z: 3, volume: 1, pitch: 1 })?.name, 'named_sound_effect');
  }

  // Guest conversion helpers and non-handlePacket fallbacks.
  {
    eq('guestExplosionPacket builds explosion packet', guestExplosionPacket({ x: 1, y: 2, z: 3, radius: 4, records: [{ x: 1, y: 0, z: 0 }] })?.name, 'explosion');
    ok('guestExplosionPacket sanitizes and keeps records', guestExplosionPacket({ x: 1, y: 2, z: 3, radius: 4, records: [{ x: 1, y: 0, z: 0 }, { x: 9999, y: 0, z: 0 }] })?.records.length === 1);
    ok('guestExplosionPacket rejects bad input', guestExplosionPacket({ x: 1, y: 2, z: 3, radius: 0, records: [] }) === null && guestExplosionPacket(null) === null);
    eq('guestWorldEventPacket builds world_event packet', guestWorldEventPacket({ effectId: 1005, location: { x: 1, y: 2, z: 3 }, data: 6296 })?.name, 'world_event');
    ok('guestWorldEventPacket rejects non-sound/bad events', guestWorldEventPacket({ effectId: 9999, location: { x: 0, y: 64, z: 0 } }) === null && guestWorldEventPacket({ effectId: 1005, location: null }) === null);
    eq('guestBlockActionPacket builds block_action packet', guestBlockActionPacket({ location: { x: 1, y: 2, z: 3 }, byte1: 0, byte2: 1, blockId: 33 })?.name, 'block_action');
    ok('guestBlockActionPacket rejects non-sound/bad actions', guestBlockActionPacket({ location: { x: 0, y: 64, z: 0 }, byte1: 0, byte2: 0, blockId: 1 }) === null && guestBlockActionPacket({ location: { x: 0, y: 64, z: 0 }, byte1: -1, byte2: 0, blockId: 33 }) === null);
    const direct = [];
    const bridge = { game: { handlePacket: (p) => direct.push(p) } };
    eq('playGuestExplosion delivers via handlePacket', playGuestExplosion(bridge, { x: 1, y: 2, z: 3, radius: 4, records: [] }), true);
    eq('playGuestWorldEvent delivers via handlePacket', playGuestWorldEvent(bridge, { effectId: 1005, location: { x: 1, y: 2, z: 3 }, data: 6296 }), true);
    eq('playGuestBlockAction delivers via handlePacket', playGuestBlockAction(bridge, { location: { x: 1, y: 2, z: 3 }, byte1: 0, byte2: 0, blockId: 33 }), true);
    ok('three direct guest packets delivered', direct.length === 3 && direct[0].name === 'explosion' && direct[1].name === 'world_event' && direct[2].name === 'block_action', direct);
    let fbEx = null, fbWe = null, fbBa = null;
    playGuestExplosion({ game: { on_explosion: (p) => { fbEx = p; } } }, { x: 1, y: 2, z: 3, radius: 4, records: [] });
    playGuestWorldEvent({ game: { on_world_event: (p) => { fbWe = p; } } }, { effectId: 1010, location: { x: 1, y: 2, z: 3 }, data: 0 });
    playGuestBlockAction({ game: { on_block_action: (p) => { fbBa = p; } } }, { location: { x: 1, y: 2, z: 3 }, byte1: 0, byte2: 0, blockId: 25 });
    ok('guest falls back to on_explosion/on_world_event/on_block_action',
      !!fbEx && fbEx.name === 'explosion' && !!fbWe && fbWe.effectId === 1010 && !!fbBa && fbBa.blockId === 25);
  }

  // host forwarding helper standalone (no full sync install)
  {
    const sent = [];
    const S = { send(p) { sent.push(p); } };
    const bridge = { server: S, session: { closed: false, broadcastLanEvent(m) { this.msgs.push(m); }, broadcastSound(m) { this.msgs.push(m); }, msgs: [] } };
    ok('installHostSoundForwarding installs a wrapper', installHostSoundForwarding(bridge) === true && S.send !== undefined);
    S.send({ name: 'named_sound_effect', soundName: 'ui.button.click', x: 0, y: 0, z: 0, volume: 0.25, pitch: 1 });
    eq('standalone wrapper forwards one sound', bridge.session.msgs.length, 1);
    S.send({ name: 'explosion', x: 0, y: 64, z: 0, radius: 4, records: [] });
    S.send({ name: 'world_event', effectId: 1005, location: { x: 0, y: 64, z: 0 }, data: 6296 });
    S.send({ name: 'block_action', location: { x: 0, y: 64, z: 0 }, byte1: 0, byte2: 0, blockId: 33 });
    S.send({ name: 'chat', message: 'ignored' });
    eq('standalone wrapper forwards explosion/world_event/block_action only', bridge.session.msgs.length, 4);
    ok('standalone wrapper carrier types are correct',
      bridge.session.msgs[1].t === T.EXPLOSION && bridge.session.msgs[2].t === T.WORLD_EVENT && bridge.session.msgs[3].t === T.BLOCK_ACTION);
    ok('uninstallHostSoundForwarding removes it', uninstallHostSoundForwarding(S, bridge) === true);
  }

  console.log(`\n${checks} checks, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
