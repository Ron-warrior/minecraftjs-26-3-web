//mcjs-module {"id":"create-machines","name":"Create Machines","version":"1.2.0","apiVersion":1,"core":"core@1","type":"js","entry":"create-machines.js","description":"Shafts, cogwheels, belts and a mechanical press: Create-style machines built on our own modding API.","permissions":["content","world","player","storage","chat","commands"]}
//
// Create Machines — a native answer to the Create jar.
//
// The Create jar can never convert: its machines are Java code, not recipes and
// block tables. This mod shows the other way. It is ordinary JavaScript on our
// own modding API (app/js/modules/mod-api.js), so the machines really run,
// really save their state and really rotate.
//
// What it adds
//   Hand Crank      a rotational source. Right-click it to start or stop it.
//   Shaft           carries rotation to touching shafts along its own axis.
//   Cogwheel        two touching cogwheels turn the rotation by 90 degrees.
//                   Its texture turns while it has rotation.
//   Belt            a conveyor. Items on a belt move along it at a speed set by
//                   the rotation, and fall off the far end. Its light top has
//                   stripes that move while it runs.
//   Mechanical Press a block above a belt. With rotation it presses an item that
//                   passes under it and converts it (see PRESS_RECIPES). Its
//                   head moves down and up again.
//
// Rotation model
//   A hand crank gives speed 4 for 200 ticks per right-click. Speed spreads
//   through touching machines: shafts only pass it on along their axis, a
//   cogwheel passes it on to anything that touches it (that is the 90 degree
//   turn), belts and presses consume it. The network is rebuilt only when a
//   machine is placed or broken and every 40 ticks; a tick costs one Map lookup
//   per machine, and nothing runs when no player is within 48 blocks.
//
// State that survives a save
//   The block state meta (shaft axis, cogwheel frame, belt direction and
//   stripe frame, press head) is part of the world save. The crank's remaining
//   run time lives in the block entity data, which the host saves with this
//   mod's data.
//
// Another mod can read or set the rotation speed:
//   const rotation = api.service('rotation');
//   rotation.speedAt(x, y, z);            // some speed
//   rotation.setSpeed(x, y, z, 8);        // force this machine to 8
//   rotation.clearSpeed(x, y, z);         // drop the force
//   rotation.networkSize();               // machines in the last network
//   rotation.stats();                     // { belts, pressed, moved }
//
// No imports: the runtime runs this file inside a module blob. Everything here
// uses only the api it is given.

// ---------------------------------------------------------------- PNG writer
// Textures are drawn at load time, so this file has no binary assets and stays
// a single .js pack. A PNG is signature + IHDR + IDAT (zlib, stored) + IEND.

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf, start, end) {
  let c = 0xFFFFFFFF;
  for (let i = start; i < end; i++) c = CRC_TABLE[(c ^ buf[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}

function adler32(buf) {
  let a = 1, b = 0;
  for (let i = 0; i < buf.length; i++) { a = (a + buf[i]) % 65521; b = (b + a) % 65521; }
  return ((b << 16) | a) >>> 0;
}

function pngChunk(type, data) {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out, 4, 8 + data.length));
  return out;
}

// 16x16 RGBA PNG from a pixel function: draw(x, y) -> [r, g, b, a?]
function png16(draw) {
  const n = 16, stride = n * 4 + 1;
  const raw = new Uint8Array(n * stride);
  for (let y = 0; y < n; y++) {
    raw[y * stride] = 0; // filter: none
    for (let x = 0; x < n; x++) {
      const p = draw(x, y) || [0, 0, 0, 0];
      const o = y * stride + 1 + x * 4;
      raw[o] = p[0]; raw[o + 1] = p[1]; raw[o + 2] = p[2]; raw[o + 3] = p[3] === undefined ? 255 : p[3];
    }
  }
  // zlib stream with one stored deflate block
  const z = new Uint8Array(2 + 5 + raw.length + 4);
  z[0] = 0x78; z[1] = 0x01;
  z[2] = 1;                                   // final, stored
  z[3] = raw.length & 255; z[4] = (raw.length >>> 8) & 255;
  z[5] = (~raw.length) & 255; z[6] = ((~raw.length) >>> 8) & 255;
  z.set(raw, 7);
  new DataView(z.buffer).setUint32(7 + raw.length, adler32(raw));
  const ihdr = new Uint8Array(13);
  const hv = new DataView(ihdr.buffer);
  hv.setUint32(0, n); hv.setUint32(4, n);
  ihdr[8] = 8; ihdr[9] = 6; // 8-bit, RGBA
  const sig = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const parts = [sig, pngChunk('IHDR', ihdr), pngChunk('IDAT', z), pngChunk('IEND', new Uint8Array(0))];
  let total = 0;
  for (const p of parts) total += p.length;
  const out = new Uint8Array(total);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

// ---------------------------------------------------------------- textures

const IRON_DARK = [62, 63, 70, 255];
const IRON_MID = [124, 126, 136, 255];
const IRON_LIGHT = [198, 200, 210, 255];
const WOOD_DARK = [90, 62, 36, 255];
const WOOD_MID = [124, 88, 52, 255];
const WOOD_LIGHT = [156, 116, 72, 255];
const BELT_RUBBER = [38, 38, 44, 255];
const BELT_RUBBER_HI = [58, 58, 66, 255];
const BELT_RUBBER_MID = [66, 66, 74, 255];
const BELT_CLEAT = [138, 142, 154, 255];
const BELT_RAIL = [190, 192, 200, 255];
const BELT_RAIL_MID = [150, 152, 160, 255];
const BELT_RAIL_EDGE = [96, 98, 106, 255];
const GOLD_MID = [214, 168, 52, 255];
const GOLD_LIGHT = [246, 214, 118, 255];
const CLEAR = [0, 0, 0, 0];

function gear(frame) {
  const a0 = frame ? Math.PI / 16 : 0;
  return png16((x, y) => {
    const dx = x - 7.5, dy = y - 7.5;
    const d = Math.sqrt(dx * dx + dy * dy);
    const t = Math.atan2(dy, dx) + a0;
    const tooth = Math.cos(t * 8) > 0.2;
    if (d < 2.2) return IRON_LIGHT;
    if (d < 5.2) return tooth ? IRON_MID : IRON_DARK;
    if (d < 7.2) return tooth ? IRON_LIGHT : IRON_MID;
    return CLEAR;
  });
}

function sheet(base, light) {
  return png16((x, y) => {
    if (x < 2 || x > 13 || y < 3 || y > 12) return CLEAR;
    if (x < 3 || x > 12 || y < 4 || y > 11) return light;
    if (y === 4 && x < 10) return light;
    return base;
  });
}

// Belt top: a near-black rubber body between two light grey side rails, with
// bright cleats across it. `along` runs along the belt, `across` is the width,
// so the cleats always run the right way. `phase` moves the cleats by 3 of the
// 6 pixels of their spacing, so a running belt visibly moves and still looks
// like a belt from a few blocks away.
function beltTop(dir, phase) {
  return png16((x, y) => {
    const along = dir === 0 ? x : dir === 1 ? 15 - x : dir === 2 ? y : 15 - y;
    const across = dir === 2 || dir === 3 ? x : y;
    if (across === 0 || across === 15) return BELT_RAIL_EDGE;    // dark rim
    if (across === 1 || across === 14) return BELT_RAIL;         // light side rails
    if (across === 2 || across === 13) return BELT_RAIL_MID;     // rail shadow
    if ((along + phase * 3) % 6 < 2) return BELT_CLEAT;          // moving cleats
    return (along * 5 + across * 3) % 11 === 0 ? BELT_RUBBER_HI : BELT_RUBBER;
  });
}

// Two stripe frames for each of the four belt directions.
const BELT_TOPS = [
  [beltTop(0, 0), beltTop(0, 1)],
  [beltTop(1, 0), beltTop(1, 1)],
  [beltTop(2, 0), beltTop(2, 1)],
  [beltTop(3, 0), beltTop(3, 1)],
];

const TEX = {
  shaftSide: png16((x, y) => {
    if (x === 0 || x === 15) return IRON_DARK;
    if (y % 5 === 0) return WOOD_DARK;
    return (x + y) % 3 === 0 ? WOOD_MID : WOOD_LIGHT;
  }),
  shaftEnd: png16((x, y) => {
    const d = Math.sqrt((x - 7.5) ** 2 + (y - 7.5) ** 2);
    return d < 3.5 ? IRON_LIGHT : d < 6 ? IRON_MID : IRON_DARK;
  }),
  cogA: gear(0),
  cogB: gear(1),
  cogRim: png16((x, y) => (x < 2 || y < 2) ? IRON_LIGHT : IRON_MID),
  beltTops: BELT_TOPS,
  // The side shows the belt's thickness: a light rail strip along the top
  // edge, then the dark rubber band with a few cleat bumps.
  beltSide: png16((x, y) => {
    if (y < 2) return BELT_RAIL;
    if (y === 2) return BELT_RAIL_MID;
    if (y === 15) return BELT_RUBBER_HI;
    return y % 6 === 3 ? BELT_RUBBER_MID : BELT_RUBBER;
  }),
  pressFrame: png16((x, y) => (x === 0 || y === 0 || x === 15 || y === 15) ? IRON_DARK : ((x + y) % 6 === 0 ? IRON_LIGHT : IRON_MID)),
  pressPipe: png16((x, y) => (y === 0 || x === 0 ? IRON_DARK : (y % 4 === 0 ? IRON_LIGHT : IRON_MID))),
  pressHead: png16((x, y) => (y > 12 ? IRON_LIGHT : (x % 5 === 0 ? IRON_DARK : IRON_MID))),
  pressBase: png16((x, y) => (y < 4 ? IRON_LIGHT : (x === 0 || x === 15 ? IRON_DARK : IRON_MID))),
  crankBody: png16((x, y) => {
    const d = Math.abs(x - y) < 3 ? 1 : 0;
    return d ? IRON_LIGHT : (x < 3 || y < 3 ? IRON_DARK : IRON_MID);
  }),
  crankBodyOn: png16((x, y) => {
    const d = Math.abs(x - y) < 3 ? 1 : 0;
    return d ? [230, 190, 90, 255] : (x < 3 || y < 3 ? IRON_DARK : IRON_MID);
  }),
  crankHandle: png16((x, y) => (x % 4 === 0 ? WOOD_DARK : WOOD_MID)),
  ironSheet: sheet(IRON_MID, IRON_LIGHT),
  goldSheet: sheet(GOLD_MID, GOLD_LIGHT),
};

// ---------------------------------------------------------------- models
// A model box for one variant. `tex` is a key name or a map per face; a face
// the map does not name falls back to `all`.

const FACES = ['down', 'up', 'north', 'south', 'west', 'east'];

function box(from, to, tex) {
  const faces = {};
  for (const f of FACES) faces[f] = { texture: '#' + (typeof tex === 'string' ? tex : (tex[f] || tex.all)), uv: [0, 0, 16, 16] };
  return { from, to, faces };
}

// Shaft: a 2x2 rod along one axis. meta 0 = Y, 1 = X, 2 = Z.
function shaftVariants() {
  const tex = { side: TEX.shaftSide, end: TEX.shaftEnd };
  return [
    { textures: tex, elements: [box([7, 0, 7], [9, 16, 9], { up: 'end', down: 'end', all: 'side' })] },
    { textures: tex, elements: [box([0, 7, 7], [16, 9, 9], { east: 'end', west: 'end', all: 'side' })] },
    { textures: tex, elements: [box([7, 7, 0], [9, 9, 16], { north: 'end', south: 'end', all: 'side' })] },
  ];
}

// Cogwheel: a plate on the axis with the gear face on both sides, plus its
// axle. meta = axis * 2 + frame, so two frames make the wheel look turning.
function cogVariants() {
  const out = [];
  const cog = { a: TEX.cogA, b: TEX.cogB, rim: TEX.cogRim, side: TEX.shaftSide, end: TEX.shaftEnd };
  for (let axis = 0; axis < 3; axis++) {
    for (let frame = 0; frame < 2; frame++) {
      const face = frame ? 'b' : 'a';
      const elements = axis === 0
        ? [box([0, 6, 0], [16, 10, 16], { up: face, down: face, all: 'rim' }), box([7, 0, 7], [9, 16, 9], { up: 'end', down: 'end', all: 'side' })]
        : axis === 1
          ? [box([6, 0, 0], [10, 16, 16], { east: face, west: face, all: 'rim' }), box([0, 7, 7], [16, 9, 9], { east: 'end', west: 'end', all: 'side' })]
          : [box([0, 0, 6], [16, 16, 10], { south: face, north: face, all: 'rim' }), box([7, 7, 0], [9, 9, 16], { north: 'end', south: 'end', all: 'side' })];
      out.push({ textures: cog, elements });
    }
  }
  return out;
}

// Belt: a conveyor block with a light striped top. A full block, so an item
// rests on it and the press above has something to press against.
// meta = direction (0 = +X, 1 = -X, 2 = +Z, 3 = -Z) + 4 * stripe frame, so a
// running belt swaps its stripes and the line looks like it moves. A belt
// saved by an older pack has meta 0..3, which reads as frame 0.
function beltVariants() {
  const out = [];
  for (let dir = 0; dir < 4; dir++) {
    for (let phase = 0; phase < 2; phase++) {
      out.push({
        textures: { top: TEX.beltTops[dir][phase], side: TEX.beltSide },
        elements: [box([0, 0, 0], [16, 16, 16], { up: 'top', all: 'side' })],
      });
    }
  }
  return out;
}

// Mechanical press: a base, a frame, a head and a pipe on the side it faces.
// meta = facing * 4 + head phase, facing 0..3 = +X, -X, +Z, -Z and phase 0 =
// head up, 1..3 = head coming down. So a placed press keeps the way the player
// looked, and a running press looks like a piston.
function pressVariants() {
  const out = [];
  const tex = { frame: TEX.pressFrame, head: TEX.pressHead, base: TEX.pressBase, pipe: TEX.pressPipe };
  const heights = [[9, 12], [7, 10], [5, 8], [2, 5]];
  const pipes = [
    [[13, 3, 6], [16, 11, 10]],  // +X
    [[0, 3, 6], [3, 11, 10]],    // -X
    [[6, 3, 13], [10, 11, 16]],  // +Z
    [[6, 3, 0], [10, 11, 3]],    // -Z
  ];
  for (let facing = 0; facing < 4; facing++) {
    for (const [lo, hi] of heights) {
      out.push({
        textures: tex,
        elements: [
          box([2, 13, 2], [14, 16, 14], 'frame'),
          box([4, lo, 4], [12, hi, 12], 'head'),
          box(pipes[facing][0], pipes[facing][1], 'pipe'),
        ],
      });
    }
  }
  return out;
}

// Hand crank: a body and a handle. meta 0 = off, 1 = running.
function crankVariants() {
  return [
    { textures: { body: TEX.crankBody, handle: TEX.crankHandle }, elements: [box([3, 3, 3], [13, 13, 13], 'body'), box([13, 7, 7], [16, 9, 9], 'handle')] },
    { textures: { body: TEX.crankBodyOn, handle: TEX.crankHandle }, elements: [box([3, 3, 3], [13, 13, 13], 'body'), box([13, 2, 7], [16, 4, 9], 'handle')] },
  ];
}

// ---------------------------------------------------------------- constants

// The item table this build uses (1.8.9 ids).
const ITEM = { COBBLESTONE: 4, PLANKS: 5, SAND: 12, GRAVEL: 13, LOG: 17, IRON_INGOT: 265, GOLD_INGOT: 266 };

const CRANK_TICKS = 200;    // one right-click runs the crank for 200 ticks (10 s)
const CRANK_SPEED = 4;
const BELT_PER_SPEED = 0.012; // blocks per tick at speed 1
const NEAR = 48;             // no machine work when the player is farther away
const MAX_NODES = 300;       // network size cap
const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]]; // belt meta 0..3 -> [dx, dz]
const N6 = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];

export function activate(api) {
  const kindOf = new Map();   // block id -> 'crank' | 'shaft' | 'cog' | 'belt' | 'press'
  const speed = new Map();    // 'x,y,z' -> rotation speed
  const forced = new Map();   // 'x,y,z' -> speed another mod set
  const stats = { pressed: 0, moved: 0, belts: 0 };
  let networkSize = 0;
  let tickCount = 0;
  let playerNear = true;
  let lastPlayer = null;

  const key = (x, y, z) => (x | 0) + ',' + (y | 0) + ',' + (z | 0);
  const parseKey = (k) => k.split(',').map(Number);
  const world = () => api.world();

  // ------------------------------------------------------------ content

  const crank = api.registerBlock({
    name: 'hand_crank', displayName: 'Hand Crank', hardness: 1.2, opaque: false, variants: crankVariants(),
  });
  const shaft = api.registerBlock({
    name: 'shaft', displayName: 'Shaft', hardness: 1.2, opaque: false, variants: shaftVariants(),
  });
  const cog = api.registerBlock({
    name: 'cogwheel', displayName: 'Cogwheel', hardness: 1.2, opaque: false, variants: cogVariants(),
  });
  // A belt is a solid block: an item dropped on it rests on it.
  const belt = api.registerBlock({
    name: 'belt', displayName: 'Belt', hardness: 1.2, opaque: true, variants: beltVariants(),
  });
  const press = api.registerBlock({
    name: 'mechanical_press', displayName: 'Mechanical Press', hardness: 1.5, opaque: false, variants: pressVariants(),
  });

  const ironSheet = api.registerItem({ name: 'iron_sheet', displayName: 'Iron Sheet', texture: TEX.ironSheet, stackSize: 64 });
  const goldSheet = api.registerItem({ name: 'gold_sheet', displayName: 'Gold Sheet', texture: TEX.goldSheet, stackSize: 64 });

  kindOf.set(crank.id, 'crank');
  kindOf.set(shaft.id, 'shaft');
  kindOf.set(cog.id, 'cog');
  kindOf.set(belt.id, 'belt');
  kindOf.set(press.id, 'press');

  // What the press makes. The item keeps its place on the belt and changes id.
  const PRESS_RECIPES = new Map([
    [ITEM.IRON_INGOT, ironSheet.id],
    [ITEM.GOLD_INGOT, goldSheet.id],
    [ITEM.COBBLESTONE, ITEM.GRAVEL],
    [ITEM.GRAVEL, ITEM.SAND],
  ]);

  const recipe = (block, count, shape, keys) => api.registerRecipe({ result: { id: block.id, count }, shape, keys });
  recipe(shaft, 4, ['L', 'I', 'L'], { L: { id: ITEM.LOG }, I: { id: ITEM.IRON_INGOT } });
  recipe(cog, 1, [' I ', 'IPI', ' I '], { I: { id: ITEM.IRON_INGOT }, P: { id: ITEM.PLANKS } });
  recipe(belt, 6, ['PPP', 'III'], { P: { id: ITEM.PLANKS }, I: { id: ITEM.IRON_INGOT } });
  recipe(press, 1, ['III', ' C ', 'CCC'], { I: { id: ITEM.IRON_INGOT }, C: { id: ITEM.COBBLESTONE } });
  recipe(crank, 1, [' I', 'I '], { I: { id: ITEM.IRON_INGOT } });

  for (const b of [crank, shaft, cog, belt, press]) api.registerCreativeItem({ item: b.id, tab: 'redstone' });

  // ------------------------------------------------------------ helpers

  const stateAt = (x, y, z) => world().getState(x, y, z);
  const kindAt = (x, y, z) => kindOf.get(stateAt(x, y, z) >> 4) || null;
  const metaAt = (x, y, z) => stateAt(x, y, z) & 15;

  function axisOf(kind, meta) {
    if (kind === 'shaft') return meta === 0 ? 1 : meta === 1 ? 0 : 2; // 0=X, 1=Y, 2=Z
    if (kind === 'cog') return (meta >> 1) & 3;
    return 1;
  }

  // Does rotation go from a machine of `kindA` (meta `metaA`) to a neighbour of
  // `kindB` in direction d (0..2 = X, Y, Z)?
  function links(kindA, metaA, d, kindB) {
    if (kindA === 'crank') return true;         // a source drives what touches it
    if (kindA === 'press') return false;        // a press is driven, it drives nothing
    if (kindA === 'belt') {
      if (kindB === 'press') return d === 1;    // the press above the belt is driven by it
      if (kindB === 'belt') return d === ((metaA & 2) === 0 ? 0 : 2); // end to end along the belt
      return false;
    }
    if (kindB === 'belt' || kindB === 'press') return true;
    if (kindA === 'shaft' && kindB === 'shaft') return axisOf('shaft', metaA) === d; // only along the axis
    if (kindA === 'shaft' && kindB === 'cog') return true;
    if (kindA === 'cog') return true;           // a cogwheel meshes with any touching machine
    return false;
  }

  // The player to measure "nearby" against, or null.
  function player() {
    try { return api.player().pos; } catch { return null; }
  }

  function near(x, y, z) {
    const p = lastPlayer || player();
    if (!p) return false;
    const dx = p[0] - x, dy = p[1] - y, dz = p[2] - z;
    return dx * dx + dy * dy + dz * dz <= NEAR * NEAR;
  }

  // BEs for blocks that came back from a save. The host creates a block
  // entity when a mod block appears, but a world load opens saved chunks
  // without a setBlock per block, so the machines around the player get their
  // record back here. A 25x25x25 box is about 15k reads, once per load and a
  // few times while the chunks stream in.
  function adoptNearby() {
    const p = player();
    if (!p) return 0;
    const cx = Math.floor(p[0]), cy = Math.floor(p[1]), cz = Math.floor(p[2]);
    let n = 0;
    for (let x = cx - 12; x <= cx + 12; x++) {
      for (let z = cz - 12; z <= cz + 12; z++) {
        for (let y = cy - 12; y <= cy + 12; y++) {
          const state = world().getState(x, y, z);
          const id = state >> 4;
          if (!kindOf.has(id)) continue;
          const k = 'be:' + x + ',' + y + ',' + z;
          // A crank saved while it was running (meta 1) keeps turning after a
          // reload: its block state is the record of that. A saved stopped
          // crank (meta 0) stays stopped until a player turns it.
          const running = id === crank.id && (state & 15) === 1;
          const rec = api.data.get(k);
          if (!rec || (rec.blockId | 0) !== id) {
            api.data.set(k, { blockId: id, data: running ? { run: CRANK_TICKS, speed: CRANK_SPEED } : {} });
            n++;
            continue;
          }
          // The record can be older than the block state: a crank whose run
          // time reached 0 in the save but whose state still says running (the
          // save landed between two writes) is started again from the state.
          if (running && !((((rec.data || {}).run) | 0) > 0)) {
            rec.data = rec.data || {};
            rec.data.run = CRANK_TICKS;
            rec.data.speed = CRANK_SPEED;
            api.data.set(k, rec);
            n++;
          }
        }
      }
    }
    return n;
  }

  // Every machine on the network that a source drives. Sources are running
  // cranks and speeds another mod forced. Cost: one visit per machine, capped.
  function rebuild() {
    speed.clear();
    networkSize = 0;
    if (!playerNear) return;
    const queue = [];
    const local = (k) => { const [x, y, z] = parseKey(k); return near(x, y, z); };
    for (const [k, s] of forced) if (local(k)) queue.push([k, s]);
    for (const k of api.data.keys()) {
      if (k.indexOf('be:') !== 0) continue;
      const rec = api.data.get(k);
      if (!rec || !rec.data || !((rec.blockId | 0) === crank.id)) continue;
      if ((rec.data.run | 0) > 0 && local(k.slice(3))) queue.push([k.slice(3), rec.data.speed || CRANK_SPEED]);
    }
    let visits = 0;
    while (queue.length && visits < MAX_NODES) {
      const [k, s] = queue.shift();
      if (speed.has(k)) {
        if ((speed.get(k) | 0) >= (s | 0)) continue;
      }
      speed.set(k, s | 0);
      visits++;
      const [x, y, z] = parseKey(k);
      const kindA = kindAt(x, y, z);
      if (!kindA) { speed.delete(k); continue; }
      // Every machine on the network needs its block entity record, or its
      // onTick never runs. The host makes one when a mod block is placed; a
      // block restored from a save has none, so make it here.
      const bk = 'be:' + k;
      if (!api.data.get(bk)) api.data.set(bk, { blockId: stateAt(x, y, z) >> 4, data: {} });
      const metaA = metaAt(x, y, z);
      for (let d = 0; d < 3; d++) {
        for (const sign of [1, -1]) {
          const nx = x + (d === 0 ? sign : 0), ny = y + (d === 1 ? sign : 0), nz = z + (d === 2 ? sign : 0);
          const kindB = kindAt(nx, ny, nz);
          if (!kindB) continue;
          if (!links(kindA, metaA, d, kindB)) continue;
          const nk = key(nx, ny, nz);
          if (!speed.has(nk)) queue.push([nk, s]);
        }
      }
    }
    networkSize = speed.size;
  }

  // Write a block state through the local server (so it saves), and only when
  // the value changes, to keep packets and remeshes small.
  function setMeta(x, y, z, id, meta) {
    const want = (id << 4) | (meta & 15);
    if (stateAt(x, y, z) === want) return false;
    world().setBlock(x, y, z, want);
    return true;
  }

  function beltAt(x, y, z) {
    return kindAt(x, y, z) === 'belt';
  }

  // ------------------------------------------------------------ per machine

  // A running cogwheel looks like it turns: two model frames, swapped every 4
  // ticks. The frame is a block state, so a save keeps it too.
  function tickCog(be, s) {
    if ((tickCount & 3) !== 0) return;
    const meta = metaAt(be.x, be.y, be.z);
    const axis = (meta >> 1) & 3;
    const frame = (meta & 1) ^ 1;
    setMeta(be.x, be.y, be.z, cog.id, axis * 2 + frame);
  }

  // A belt pushes every drop that rests on it one step along its direction. At
  // the end of the line the item is left at the edge and falls off.
  function tickBelt(be, s) {
    const meta = metaAt(be.x, be.y, be.z);
    const dir = meta & 3;
    // The stripes move: swap the top texture frame every 4 ticks.
    if ((tickCount & 3) === 0) setMeta(be.x, be.y, be.z, belt.id, dir | ((((meta >> 2) & 1) ^ 1) << 2));
    const [dx, dz] = DIRS[dir];
    const step = BELT_PER_SPEED * Math.max(1, s);
    const drops = world().drops(be.x + 0.5, be.y + 1, be.z + 0.5, 0.75);
    for (const d of drops) {
      if (d.y < be.y + 0.5 || d.y > be.y + 1.4) continue;
      // Items ride on the belt's centre line, so a stray sideways nudge or
      // the item's own box cannot walk it off the edge. The line does not
      // clamp at the end: the item leaves the last belt and falls off.
      let nx = d.x + dx * step, nz = d.z + dz * step;
      if (dx !== 0) nz = be.z + 0.5; else nx = be.x + 0.5;
      if (world().moveDrop(d.id, nx, be.y + 1, nz)) stats.moved++;
    }
  }

  // A press with rotation presses the item that passes below it, on the belt
  // underneath, and converts it through PRESS_RECIPES. Its head cycles.
  function tickPress(be, s) {
    const bY = be.y - 1;
    if (!beltAt(be.x, bY, be.z)) return;
    const meta = metaAt(be.x, be.y, be.z);
    const facing = meta >> 2;          // the way the press was placed
    const phase = meta & 3;
    if ((tickCount & 3) === 0) setMeta(be.x, be.y, be.z, press.id, (facing << 2) | ((phase + 1) & 3));
    if (phase !== 3) return; // only the lowest frame presses
    const drops = world().drops(be.x + 0.5, bY + 1, be.z + 0.5, 0.75);
    for (const d of drops) {
      if (!d.item) continue;
      const out = PRESS_RECIPES.get(d.item.id | 0);
      if (out === undefined) continue;
      if (world().setDropItem(d.id, { ...d.item, id: out })) {
        stats.pressed++;
        api.actionBar('Press: ' + (d.item.id | 0) + ' -> ' + out);
      }
    }
  }

  function tickCrank(be, s) {
    const run = be.data.run | 0;
    if (run <= 0) return;
    be.data.run = run - 1;
    if (run - 1 === 0) {
      setMeta(be.x, be.y, be.z, crank.id, 0);
      api.data.set('be:' + be.x + ',' + be.y + ',' + be.z, { blockId: crank.id, data: { run: 0, speed: s } });
      rebuild();
      return;
    }
    if ((tickCount & 3) === 0) setMeta(be.x, be.y, be.z, crank.id, 1);
    // Write the run time back through api.data now and then: the record data
    // is a live object, so without a set() the host never saves the countdown
    // and a reload would find the crank stopped.
    if (run % 20 === 0) api.data.set('be:' + be.x + ',' + be.y + ',' + be.z, { blockId: crank.id, data: { run: run - 1, speed: s } });
  }

  function tickNode(be, kind) {
    if (!playerNear) return;
    if (!near(be.x, be.y, be.z)) return;
    const s = speed.get(key(be.x, be.y, be.z)) || 0;
    if (s <= 0) return;
    if (kind === 'cog') tickCog(be, s);
    else if (kind === 'belt') tickBelt(be, s);
    else if (kind === 'press') tickPress(be, s);
  }

  // ------------------------------------------------------------ host hooks

  for (const [blockEntry, kind] of [[crank, 'crank'], [shaft, 'shaft'], [cog, 'cog'], [belt, 'belt'], [press, 'press']]) {
    api.registerBlockEntity({
      block: blockEntry.id,
      name: kind,
      onTick: (be) => {
        if (kind === 'crank') tickCrank(be, CRANK_SPEED);
        tickNode(be, kind);
      },
      onDestroy: (be) => {
        const k = key(be.x, be.y, be.z);
        speed.delete(k);
        forced.delete(k);
      },
    });
  }

  // Placement picks the look from the way the player faces: a shaft lies along
  // that axis, a cogwheel sits on that axis, a belt runs that way and a press
  // faces that way. The host fires block:place after the block is in the world,
  // so the meta written here is the meta the save keeps.
  api.on('block:place', ({ x, y, z }) => {
    // Read the block that is really there: the event's state is the item, and
    // an earlier mod may have written the cell already.
    const id = stateAt(x, y, z) >> 4;
    const kind = kindOf.get(id);
    if (!kind) return;
    let yaw = 0, pitch = 0;
    try { yaw = api.player().yaw; pitch = api.player().pitch; } catch { return; }
    const rad = yaw * Math.PI / 180;
    const dx = -Math.sin(rad), dz = Math.cos(rad);
    const alongX = Math.abs(dx) >= Math.abs(dz);
    const facing = alongX ? (dx > 0 ? 0 : 1) : (dz > 0 ? 2 : 3); // +X, -X, +Z, -Z
    let meta = 0;
    if (kind === 'shaft') {
      if (Math.abs(pitch) > 60) meta = 0;            // looking up or down: along Y
      else meta = alongX ? 1 : 2;                    // along X or Z
    } else if (kind === 'cog') {
      const axis = Math.abs(pitch) > 60 ? 0 : alongX ? 1 : 2;
      meta = axis * 2;                               // axis, frame 0
    } else if (kind === 'belt') {
      meta = facing;                                 // runs the way you look
    } else if (kind === 'press') {
      meta = facing * 4;                             // faces you, head up
    }
    setMeta(x, y, z, id, meta);
    api.data.set('be:' + key(x, y, z), { blockId: id, data: {} });
    rebuild();
  });

  api.on('block:break', ({ x, y, z }) => {
    const k = key(x, y, z);
    speed.delete(k);
    forced.delete(k);
    rebuild();
  });

  // Right-click a crank to start or stop it. Right-click any machine to see its
  // rotation. Returning true stops the vanilla use and the block place.
  api.onUseBlock((a, game, x, y, z, state, ctx) => {
    if (ctx && ctx.sneaking) return false; // sneaking still places blocks
    const id = (state >> 4) | 0;
    const kind = kindOf.get(id);
    if (!kind) return false;
    const k = key(x, y, z);
    if (kind === 'crank') {
      const rec = api.data.get('be:' + k);
      const run = rec && rec.data ? rec.data.run | 0 : 0;
      if (run > 0) {
        if (rec && rec.data) { rec.data.run = 0; api.data.set('be:' + k, rec); }
        setMeta(x, y, z, id, 0);
        api.chat('Hand Crank stopped');
      } else {
        api.data.set('be:' + k, { blockId: id, data: { run: CRANK_TICKS, speed: CRANK_SPEED } });
        setMeta(x, y, z, id, 1);
        api.chat('Hand Crank started: rotation ' + CRANK_SPEED + ' for ' + (CRANK_TICKS / 20) + ' s');
      }
      rebuild();
      return true;
    }
    const s = speed.get(k) || 0;
    const meta = state & 15;
    let extra = '';
    if (kind === 'shaft') extra = ' axis ' + ['X', 'Y', 'Z'][meta === 0 ? 1 : meta === 1 ? 0 : 2];
    else if (kind === 'cog') extra = ' axis ' + ['X', 'Y', 'Z'][(meta >> 1) & 3] + ' frame ' + (meta & 1);
    else if (kind === 'belt') extra = ' direction ' + ['+X', '-X', '+Z', '-Z'][meta & 3];
    else if (kind === 'press') extra = ' facing ' + ['+X', '-X', '+Z', '-Z'][meta >> 2] + ' head ' + ((meta & 3) + 1) + '/4';
    api.chat(({ crank: 'Hand Crank', shaft: 'Shaft', cog: 'Cogwheel', belt: 'Belt', press: 'Mechanical Press' })[kind] +
      extra + ': rotation ' + s + (s > 0 ? ' (' + networkSize + ' machines)' : ' (no rotation)'));
    return true;
  });

  // Ticks since this world loaded. The mod can be active long before a world
  // (title screen, module install), so the resume scan is timed on this and
  // not on tickCount: after a reload the machines must come back on their own.
  let worldTicks = 0;
  api.on('world:load', () => { worldTicks = 0; });

  api.on('server:tick', () => {
    tickCount++;
    worldTicks++;
    if ((tickCount & 15) === 0) {
      lastPlayer = player();
      playerNear = !!lastPlayer;
    }
    // Pick up machines that came back from a save. Chunks stream in over the
    // first seconds, so try again a few times, then once every 200 ticks.
    if (worldTicks === 1 || worldTicks === 20 || worldTicks === 60 || worldTicks === 120 ||
        worldTicks === 240 || (worldTicks > 0 && (worldTicks % 200) === 0)) {
      adoptNearby();
      rebuild();
    } else if ((tickCount % 40) === 0) {
      rebuild();
    }
    if ((tickCount % 200) === 0) {
      api.data.set('machines', { tick: tickCount, pressed: stats.pressed, moved: stats.moved, network: networkSize });
      api.data.flush();
    }
  });

  // Stop the crank timers when the world goes away, so a reload starts clean.
  api.on('world:save', () => { api.data.flush(); });

  api.command('machines', ({ args, reply }) => {
    const sub = String(args[0] || 'status');
    if (sub === 'speed' && args.length >= 4) {
      const x = Number(args[1]) | 0, y = Number(args[2]) | 0, z = Number(args[3]) | 0, v = Number(args[4]) | 0;
      if (v > 0) forced.set(key(x, y, z), v); else forced.delete(key(x, y, z));
      rebuild();
      reply('machines: forced rotation ' + v + ' at ' + x + ',' + y + ',' + z);
      return;
    }
    reply('machines: network=' + networkSize + ' moved=' + stats.moved + ' pressed=' + stats.pressed +
      ' crank=' + crank.id + ' shaft=' + shaft.id + ' cog=' + cog.id + ' belt=' + belt.id + ' press=' + press.id);
  });

  // The service another mod uses. Kept simple and read-mostly.
  api.provide('rotation', {
    speedAt(x, y, z) { return speed.get(key(x, y, z)) || 0; },
    setSpeed(x, y, z, v) {
      const value = Number(v) | 0;
      if (value > 0) forced.set(key(x, y, z), value); else forced.delete(key(x, y, z));
      rebuild();
      return value;
    },
    clearSpeed(x, y, z) { forced.delete(key(x, y, z)); rebuild(); return true; },
    networkSize() { return networkSize; },
    stats() { return { ...stats }; },
    blocks() { return { crank: crank.id, shaft: shaft.id, cogwheel: cog.id, belt: belt.id, press: press.id }; },
    pressRecipes() { return Object.fromEntries(PRESS_RECIPES); },
  });

  api.log('create-machines ready: crank ' + crank.id + ', shaft ' + shaft.id + ', cogwheel ' + cog.id +
    ', belt ' + belt.id + ', press ' + press.id + ', sheets ' + ironSheet.id + '/' + goldSheet.id);
}
