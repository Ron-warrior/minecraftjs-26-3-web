// Local-SP transport: a fake Connection the client talks to as if it were a
// socket, plus a decoder for serverbound (client->server) play packets that
// mirrors the C encoders in net/packets.js.
import { Reader, copy } from '../modules/shared.js';

const decoders = {
  0x00: (r) => ({ name: 'keep_alive', keepAliveId: r.varint() }),
  0x01: (r) => ({ name: 'chat', message: r.string() }),
  0x02: (r) => {
    const p = { name: 'use_entity', target: r.varint(), mouse: r.varint() };
    if (p.mouse === 2) p.hit = { x: r.f32(), y: r.f32(), z: r.f32() };
    return p;
  },
  0x03: (r) => ({ name: 'flying', onGround: r.bool() }),
  0x04: (r) => ({ name: 'position', x: r.f64(), y: r.f64(), z: r.f64(), onGround: r.bool() }),
  0x05: (r) => ({ name: 'look', yaw: r.f32(), pitch: r.f32(), onGround: r.bool() }),
  0x06: (r) => ({ name: 'position_look', x: r.f64(), y: r.f64(), z: r.f64(), yaw: r.f32(), pitch: r.f32(), onGround: r.bool() }),
  0x07: (r) => ({ name: 'block_dig', status: r.u8(), location: r.position(), face: r.i8() }),
  0x08: (r) => ({ name: 'block_place', location: r.position(), face: r.i8(), item: r.slot(), cx: r.i8(), cy: r.i8(), cz: r.i8() }),
  0x09: (r) => ({ name: 'held_item_slot', slot: r.i16() }),
  0x0a: (r) => ({ name: 'arm_animation' }),
  0x0b: (r) => ({ name: 'entity_action', entityId: r.varint(), action: r.varint(), jumpBoost: r.varint() }),
  0x0c: (r) => ({ name: 'steer_vehicle', sideways: r.f32(), forward: r.f32(), flags: r.u8() }),
  0x0d: (r) => ({ name: 'close_window', windowId: r.u8() }),
  0x0e: (r) => ({ name: 'window_click', windowId: r.u8(), slot: r.i16(), button: r.i8(), action: r.i16(), mode: r.u8(), item: r.slot() }),
  0x0f: (r) => ({ name: 'transaction', windowId: r.i8(), action: r.i16(), accepted: r.bool() }),
  0x10: (r) => ({ name: 'creative_slot', slot: r.i16(), item: r.slot() }),
  0x11: (r) => ({ name: 'enchant_item', windowId: r.u8(), enchantment: r.u8() }),
  0x12: (r) => {
    const p = { name: 'update_sign', location: r.position(), lines: [] };
    for (let i = 0; i < 4; i++) { try { p.lines.push(JSON.parse(r.string()).text || ''); } catch { p.lines.push(''); } }
    // Optional trailing side byte for a 26.3 hanging-sign back-face edit.
    if (r.remaining() > 0) p.side = r.u8() === 1 ? 'back' : 'front';
    return p;
  },
  0x13: (r) => ({ name: 'abilities', flags: r.i8(), flySpeed: r.f32(), walkSpeed: r.f32() }),
  0x14: (r) => {
    const p = { name: 'tab_complete', text: r.string(), hasBlock: r.bool() };
    if (p.hasBlock) p.block = r.position();
    return p;
  },
  0x15: (r) => ({ name: 'settings', locale: r.string(), viewDistance: r.i8(), chatFlags: r.i8(), chatColors: r.bool(), skinParts: r.u8() }),
  0x16: (r) => ({ name: 'client_command', action: r.varint() }),
  0x17: (r) => ({ name: 'custom_payload', channel: r.string(), data: r.rest() }),
  0x18: (r) => ({ name: 'spectate', uuid: r.uuid() }),
  0x19: (r) => ({ name: 'resource_pack_status', hash: r.string(), result: r.varint() }),
};

export function decodeServerbound(bytes) {
  const r = new Reader(bytes);
  const id = r.varint();
  const dec = decoders[id];
  if (!dec) return { name: 'unknown', id };
  try {
    const p = dec(r);
    p.id = id;
    return p;
  } catch (e) {
    return { name: 'malformed', id };
  }
}

// Fake Connection: same surface game.js uses (send/on/close + control/packet
// events). Server code feeds clientbound packet objects via toClient(); bytes
// from game.send() arrive at onClientBytes.
export class FakeConn {
  constructor() {
    this.handlers = {};
    this.state = 'login';
    this.bytesIn = 0;
    this.bytesOut = 0;
    this.packetsIn = 0;
    this.closed = false;
  }
  on(ev, fn) { (this.handlers[ev] ||= []).push(fn); }
  emit(ev, ...a) { for (const fn of this.handlers[ev] || []) fn(...a); }
  // game -> server
  send(bytes) {
    if (this.closed) return;
    this.bytesOut += bytes.length;
    const p = decodeServerbound(bytes);
    this.packetsIn++;
    this.emit('serverbound', p);
  }
  // server -> game (already-decoded clientbound packet object). A real socket
  // would hand over fresh objects; this one must too, or the client and the
  // server would share one item stack and one click would change both.
  toClient(p) {
    if (this.closed) return;
    this.bytesIn += 1;
    if (p && p.name === 'window_items' && Array.isArray(p.items)) p = { ...p, items: p.items.map(copy) };
    else if (p && p.name === 'set_slot') p = { ...p, item: copy(p.item) };
    this.emit('packet', p);
  }
  control(m) { if (!this.closed) this.emit('control', m); }
  close() {
    if (this.closed) return;
    this.closed = true;
    this.state = 'closed';
    this.emit('close');
  }
}
