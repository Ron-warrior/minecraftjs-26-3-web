//mcjs-module {"id":"create-machines","name":"Create Machines","version":"1.3.0","apiVersion":1,"core":"core@1","type":"js","entry":"create-machines.js","description":"Windmill and crank power, shafts, cogwheels, gearboxes, belts, press, mixer, deployer and casing: Create-style machines built on our own modding API.","permissions":["content","world","player","storage","chat","commands"]}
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
//   Windmill Bearing a rotational source like the crank, but free and faster.
//                   It needs at least 4 Sail blocks around it and open sky
//                   above it. Its speed grows with the number of sails.
//   Sail            the windmill's cloth. Placed touching the bearing.
//   Gearbox         passes rotation on along its facing and sets the output:
//                   same speed, opposite direction, double or half (mode 0..3
//                   in its meta, right-click to change).
//   Mechanical Mixer a head above a Basin. While it turns it mixes the basin's
//                   input items into one output (see MIXER_RECIPES).
//   Basin           holds the mixer input and its output. Right-click with an
//                   item to put it in; right-click with an empty hand to take
//                   the output out.
//   Deployer        turns on a shaft. It holds one item (right-click with the
//                   item) and uses it on the block it faces (see DEPLOY_RULES).
//   Andesite Casing a plain block with a riveted panel on one face, to hide
//                   machinery and make a build look like a Create build.
//   Shaft Bracket   a clamp that sits around a shaft and hides the joint.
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
const ANDESITE_DARK = [74, 76, 80, 255];
const ANDESITE_MID = [108, 110, 116, 255];
const ANDESITE_BODY = [126, 128, 134, 255];
const ANDESITE_LIGHT = [156, 158, 164, 255];
const CLOTH = [228, 228, 222, 255];
const CLOTH_DARK = [196, 196, 190, 255];
const WATER_BLUE = [70, 118, 196, 255];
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

// Cockpit: the two 1.3.0 cloth and mixer textures turn with a phase, so a
// turning windmill and a turning mixer look like they turn.
function sailCloth(phase) {
  return png16((x, y) => {
    if (x < 2 || x > 13 || y < 2 || y > 13) return WOOD_MID;
    if (x === 2 || x === 13 || y === 2 || y === 13) return WOOD_DARK;
    return (x + y + phase * 2) % 8 < 4 ? CLOTH : CLOTH_DARK;
  });
}
const SAIL_PHASES = [0, 1, 2, 3].map(sailCloth);

function mixerBlades(phase) {
  return png16((x, y) => {
    const dx = x - 7.5, dy = y - 7.5;
    const d = Math.sqrt(dx * dx + dy * dy);
    if (d < 2.2) return IRON_LIGHT;
    if (d > 7.2) return CLEAR;
    const t = (Math.atan2(dy, dx) + phase * Math.PI / 8 + 8) % (Math.PI / 2);
    return t < 0.55 ? IRON_MID : IRON_DARK;
  });
}
const MIXER_PHASES = [0, 1, 2, 3].map(mixerBlades);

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
  // --- 1.3.0
  andesite: png16((x, y) => {
    const n = (x * 7 + y * 13) % 11;
    return n === 0 ? ANDESITE_DARK : n < 4 ? ANDESITE_MID : (x * 3 + y) % 9 === 0 ? ANDESITE_LIGHT : ANDESITE_BODY;
  }),
  casingFlat: png16((x, y) => {
    if (x < 1 || y < 1 || x > 14 || y > 14) return ANDESITE_DARK;
    if ((x === 3 || x === 12) && (y === 3 || y === 12)) return IRON_LIGHT;
    return (x * 5 + y * 3) % 17 === 0 ? ANDESITE_LIGHT : ANDESITE_BODY;
  }),
  casingPanel: png16((x, y) => {
    if (x < 4 || y < 4 || x > 11 || y > 11) return ANDESITE_MID;
    if (x === 4 || y === 4) return ANDESITE_DARK;
    return (x + y) % 5 === 0 ? ANDESITE_LIGHT : ANDESITE_BODY;
  }),
  sailPhases: SAIL_PHASES,
  mixerPhases: MIXER_PHASES,
  gearboxBody: png16((x, y) => {
    if (x === 0 || y === 0 || x === 15 || y === 15) return ANDESITE_DARK;
    if ((x === 2 || x === 13) && (y === 2 || y === 13)) return IRON_LIGHT;
    return y % 4 === 2 ? ANDESITE_MID : ANDESITE_BODY;
  }),
  gearboxPlate: png16((x, y) => {
    const d = Math.sqrt((x - 7.5) ** 2 + (y - 7.5) ** 2);
    if (d < 2) return IRON_LIGHT;
    if (d < 6) return (x + y) % 4 === 0 ? IRON_LIGHT : IRON_MID;
    return ANDESITE_DARK;
  }),
  basinSide: png16((x, y) => {
    if (y < 3) return IRON_LIGHT;
    if (y === 3) return IRON_MID;
    if (y === 15) return IRON_DARK;
    return x % 5 === 0 ? IRON_MID : IRON_DARK;
  }),
  basinInner: png16((x, y) => ((x + y) % 7 === 0 ? WATER_BLUE : IRON_DARK)),
  deployerArm: png16((x, y) => (y < 4 ? IRON_LIGHT : (x === 0 || x === 15 ? IRON_DARK : IRON_MID))),
  deployerHand: png16((x, y) => ((x + y) % 4 === 0 ? WOOD_LIGHT : WOOD_MID)),
  bracketWood: png16((x, y) => (y % 6 === 0 ? WOOD_DARK : WOOD_MID)),
  andesiteAlloy: png16((x, y) => {
    if (x < 3 || y < 3 || x > 12 || y > 12) return CLEAR;
    return (x + y) % 5 === 0 ? ANDESITE_LIGHT : ANDESITE_MID;
  }),
  dough: png16((x, y) => {
    const d = Math.sqrt((x - 7.5) ** 2 + (y - 7.5) ** 2);
    if (d > 6.5) return CLEAR;
    return d > 5 ? [206, 190, 150, 255] : d > 2.5 ? [226, 210, 168, 255] : [238, 226, 190, 255];
  }),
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

// ---------------------------------------------------------- 1.3.0 models
// The face of a horizontal facing: 0 = +X, 1 = -X, 2 = +Z, 3 = -Z.
const FACE_NAME = ['east', 'west', 'south', 'north'];

// Windmill bearing: a plate with a hub on the side the sails attach. The hub
// switches to its lit texture on the second frame, so a turning bearing shows
// movement, like the crank. meta = facing * 2 + frame.
function bearingVariants() {
  const tex = { iron: TEX.crankBody, ironOn: TEX.crankBodyOn, axle: TEX.shaftSide, end: TEX.shaftEnd };
  const plate = [
    box([11, 2, 2], [16, 14, 14], 'iron'),
    box([0, 2, 2], [5, 14, 14], 'iron'),
    box([2, 2, 11], [14, 14, 16], 'iron'),
    box([2, 2, 0], [14, 14, 5], 'iron'),
  ];
  const hub = [
    box([7, 7, 7], [16, 9, 9], { east: 'end', all: 'axle' }),
    box([0, 7, 7], [9, 9, 9], { west: 'end', all: 'axle' }),
    box([7, 7, 7], [9, 9, 16], { south: 'end', all: 'axle' }),
    box([7, 7, 0], [9, 9, 9], { north: 'end', all: 'axle' }),
  ];
  const out = [];
  for (let facing = 0; facing < 4; facing++) {
    for (let frame = 0; frame < 2; frame++) {
      const t = { ...tex, iron: frame ? TEX.crankBodyOn : TEX.crankBody };
      out.push({ textures: t, elements: [plate[facing], hub[facing]] });
    }
  }
  return out;
}

// Sail: a cloth sheet on a wooden frame. meta = phase 0..3, so a running
// windmill swings its sails round.
function sailVariants() {
  const out = [];
  for (let phase = 0; phase < 4; phase++) {
    out.push({ textures: { cloth: TEX.sailPhases[phase] }, elements: [box([0, 0, 0], [16, 16, 16], 'cloth')] });
  }
  return out;
}

// Gearbox: a casing with a gear plate on the face it sends rotation out of.
// meta = facing * 4 + mode, mode 0..3 = same, opposite, double, half.
function gearboxVariants() {
  const out = [];
  const tex = { body: TEX.gearboxBody, plate: TEX.gearboxPlate };
  for (let facing = 0; facing < 4; facing++) {
    for (let mode = 0; mode < 4; mode++) {
      const f = {};
      for (const n of FACES) f[n] = 'body';
      f[FACE_NAME[facing]] = 'plate';
      out.push({ textures: tex, elements: [box([0, 0, 0], [16, 16, 16], f)] });
    }
  }
  return out;
}

// Mechanical mixer: a frame and a blade plate under it. meta = phase 0..3.
function mixerVariants() {
  const out = [];
  for (let phase = 0; phase < 4; phase++) {
    out.push({
      textures: { frame: TEX.pressFrame, blade: TEX.mixerPhases[phase] },
      elements: [box([0, 12, 0], [16, 16, 16], 'frame'), box([1, 4, 1], [15, 6, 15], { down: 'blade', all: 'frame' })],
    });
  }
  return out;
}

// Basin: a shallow iron bowl. meta 0 = empty, 1 = holds input or output.
function basinVariants() {
  const out = [];
  for (let full = 0; full < 2; full++) {
    const tex = { side: TEX.basinSide, inner: TEX.basinInner };
    out.push({
      textures: tex,
      elements: [
        box([0, 0, 0], [16, 3, 16], { up: 'inner', all: 'side' }),
        box([0, 3, 0], [16, 13, 1], 'side'),
        box([0, 3, 15], [16, 13, 16], 'side'),
        box([0, 3, 1], [1, 13, 15], 'side'),
        box([15, 3, 1], [16, 13, 15], 'side'),
        ...(full ? [box([2, 3, 2], [14, 6, 14], { up: 'inner', all: 'side' })] : []),
      ],
    });
  }
  return out;
}

// Deployer: a body with an arm toward its facing. meta = facing * 2 + armed,
// where armed says whether it holds an item.
function deployerVariants() {
  const arms = [
    box([13, 6, 6], [16, 10, 10], 'arm'),
    box([0, 6, 6], [3, 10, 10], 'arm'),
    box([6, 6, 13], [10, 10, 16], 'arm'),
    box([6, 6, 0], [10, 10, 3], 'arm'),
  ];
  const hands = [
    box([15, 7, 7], [16, 9, 9], 'hand'),
    box([0, 7, 7], [1, 9, 9], 'hand'),
    box([7, 7, 15], [9, 9, 16], 'hand'),
    box([7, 7, 0], [9, 9, 1], 'hand'),
  ];
  const out = [];
  for (let facing = 0; facing < 4; facing++) {
    for (let armed = 0; armed < 2; armed++) {
      const elements = [box([2, 2, 2], [14, 14, 14], 'body'), arms[facing]];
      if (armed) elements.push(hands[facing]);
      out.push({ textures: { body: TEX.pressFrame, arm: TEX.deployerArm, hand: TEX.deployerHand }, elements });
    }
  }
  return out;
}

// Andesite casing: a full block with a riveted panel on its facing. meta =
// facing 0..3, so four casings around a machine can all face the same way.
function casingVariants() {
  const out = [];
  for (let facing = 0; facing < 4; facing++) {
    const f = {};
    for (const n of FACES) f[n] = 'flat';
    f[FACE_NAME[facing]] = 'panel';
    out.push({ textures: { flat: TEX.casingFlat, panel: TEX.casingPanel }, elements: [box([0, 0, 0], [16, 16, 16], f)] });
  }
  return out;
}

// Shaft bracket: a wooden clamp around a shaft. meta = shaft axis (0 Y, 1 X, 2 Z).
function bracketVariants() {
  return [
    // Y: four corner posts, a ring at the top and one at the bottom
    { textures: { wood: TEX.bracketWood, iron: TEX.gearboxPlate }, elements: [
      box([1, 0, 1], [4, 16, 4], 'wood'), box([12, 0, 1], [15, 16, 4], 'wood'),
      box([1, 0, 12], [4, 16, 15], 'wood'), box([12, 0, 12], [15, 16, 15], 'wood'),
      box([4, 6, 1], [12, 10, 4], 'iron'), box([4, 6, 12], [12, 10, 15], 'iron'),
      box([1, 6, 4], [4, 10, 12], 'iron'), box([12, 6, 4], [15, 10, 12], 'iron'),
    ] },
    // X
    { textures: { wood: TEX.bracketWood, iron: TEX.gearboxPlate }, elements: [
      box([0, 1, 1], [16, 4, 4], 'wood'), box([0, 12, 1], [16, 15, 4], 'wood'),
      box([0, 1, 12], [16, 4, 15], 'wood'), box([0, 12, 12], [16, 15, 15], 'wood'),
      box([6, 4, 1], [10, 12, 4], 'iron'), box([6, 4, 12], [10, 12, 15], 'iron'),
      box([6, 1, 4], [10, 4, 12], 'iron'), box([6, 12, 4], [10, 15, 12], 'iron'),
    ] },
    // Z
    { textures: { wood: TEX.bracketWood, iron: TEX.gearboxPlate }, elements: [
      box([1, 1, 0], [4, 4, 16], 'wood'), box([12, 1, 0], [15, 4, 16], 'wood'),
      box([1, 12, 0], [4, 15, 16], 'wood'), box([12, 12, 0], [15, 15, 16], 'wood'),
      box([4, 1, 6], [12, 4, 10], 'iron'), box([4, 12, 6], [12, 15, 10], 'iron'),
      box([1, 4, 6], [4, 12, 10], 'iron'), box([12, 4, 6], [15, 12, 10], 'iron'),
    ] },
  ];
}

// ---------------------------------------------------------------- constants

// The item table this build uses (1.8.9 ids).
const ITEM = { STONE: 1, ANDESITE: 1, COBBLESTONE: 4, PLANKS: 5, SAND: 12, GRAVEL: 13, LOG: 17, IRON_INGOT: 265, GOLD_INGOT: 266, WHEAT: 296, WATER_BUCKET: 326 };
const ANDESITE_DAMAGE = 1;   // 1.8.9 stone with damage 1 is andesite

const CRANK_TICKS = 200;    // one right-click runs the crank for 200 ticks (10 s)
const CRANK_SPEED = 4;
const WINDMILL_BASE = 4;      // a windmill turns at 4 even with the minimum sails
const WINDMILL_PER_SAIL = 1;  // and one more for every sail above the minimum
const WINDMILL_MAX = 16;
const WINDMILL_MIN_SAILS = 4;
const SAIL_RADIUS = 4;        // sails are counted in a 9x9x9 box round the bearing
const MIX_TICKS = 60;         // default mixing time, overridden per recipe
const DEPLOY_TICKS = 20;      // one deployer action per second of rotation
const BELT_PER_SPEED = 0.012; // blocks per tick at speed 1
const NEAR = 48;             // no machine work when the player is farther away
const MAX_NODES = 300;       // network size cap
const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]]; // belt meta 0..3 -> [dx, dz]
const N6 = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];

export function activate(api) {
  const kindOf = new Map();   // block id -> 'crank' | 'shaft' | 'cog' | 'belt' | 'press'
  const speed = new Map();    // 'x,y,z' -> rotation speed
  const forced = new Map();   // 'x,y,z' -> speed another mod set
  const stats = { pressed: 0, moved: 0, belts: 0, mixed: 0, deployed: 0 };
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

  // --- 1.3.0: the second half of the machine set
  const bearing = api.registerBlock({
    name: 'windmill_bearing', displayName: 'Windmill Bearing', hardness: 1.5, opaque: false, variants: bearingVariants(),
  });
  const sail = api.registerBlock({
    name: 'sail', displayName: 'Sail', hardness: 0.6, opaque: true, variants: sailVariants(),
  });
  const gearbox = api.registerBlock({
    name: 'gearbox', displayName: 'Gearbox', hardness: 1.5, opaque: true, variants: gearboxVariants(),
  });
  const mixer = api.registerBlock({
    name: 'mechanical_mixer', displayName: 'Mechanical Mixer', hardness: 1.5, opaque: false, variants: mixerVariants(),
  });
  const basin = api.registerBlock({
    name: 'basin', displayName: 'Basin', hardness: 1.5, opaque: false, variants: basinVariants(),
  });
  const deployer = api.registerBlock({
    name: 'deployer', displayName: 'Deployer', hardness: 1.5, opaque: false, variants: deployerVariants(),
  });
  const casing = api.registerBlock({
    name: 'andesite_casing', displayName: 'Andesite Casing', hardness: 2, opaque: true, variants: casingVariants(),
  });
  const bracket = api.registerBlock({
    name: 'shaft_bracket', displayName: 'Shaft Bracket', hardness: 1.2, opaque: false, variants: bracketVariants(),
  });

  const ironSheet = api.registerItem({ name: 'iron_sheet', displayName: 'Iron Sheet', texture: TEX.ironSheet, stackSize: 64 });
  const goldSheet = api.registerItem({ name: 'gold_sheet', displayName: 'Gold Sheet', texture: TEX.goldSheet, stackSize: 64 });
  const andesiteAlloy = api.registerItem({ name: 'andesite_alloy', displayName: 'Andesite Alloy', texture: TEX.andesiteAlloy, stackSize: 64 });
  const dough = api.registerItem({ name: 'dough', displayName: 'Dough', texture: TEX.dough, stackSize: 64 });

  kindOf.set(crank.id, 'crank');
  kindOf.set(shaft.id, 'shaft');
  kindOf.set(cog.id, 'cog');
  kindOf.set(belt.id, 'belt');
  kindOf.set(press.id, 'press');
  kindOf.set(bearing.id, 'bearing');
  kindOf.set(sail.id, 'sail');
  kindOf.set(gearbox.id, 'gearbox');
  kindOf.set(mixer.id, 'mixer');
  kindOf.set(basin.id, 'basin');
  kindOf.set(deployer.id, 'deployer');
  kindOf.set(casing.id, 'casing');
  kindOf.set(bracket.id, 'bracket');

  // What the press makes. The item keeps its place on the belt and changes id.
  const PRESS_RECIPES = new Map([
    [ITEM.IRON_INGOT, ironSheet.id],
    [ITEM.GOLD_INGOT, goldSheet.id],
    [ITEM.COBBLESTONE, ITEM.GRAVEL],
    [ITEM.GRAVEL, ITEM.SAND],
  ]);

  // What the mixer makes, after how many ticks. A user can add a line here:
  // the items go in by right-click, the mixer matches the whole set.
  const MIXER_RECIPES = [
    {
      name: 'andesite alloy', ticks: MIX_TICKS,
      in: [{ id: ITEM.ANDESITE, damage: ANDESITE_DAMAGE, count: 1 }, { id: ITEM.IRON_INGOT, count: 1 }],
      out: { id: andesiteAlloy.id, count: 1 },
    },
    {
      name: 'dough', ticks: MIX_TICKS - 20,
      in: [{ id: ITEM.WHEAT, count: 1 }, { id: ITEM.WATER_BUCKET, count: 1 }],
      out: { id: dough.id, count: 1 },
    },
  ];

  // What the deployer can use. A user can add a line: an item it can put down.
  const DEPLOY_RULES = [
    { item: ITEM.COBBLESTONE, place: ITEM.COBBLESTONE },
    { item: ITEM.PLANKS, place: ITEM.PLANKS },
    { item: ITEM.SAND, place: ITEM.SAND },
  ];

  const recipe = (block, count, shape, keys) => api.registerRecipe({ result: { id: block.id, count }, shape, keys });
  recipe(shaft, 4, ['L', 'I', 'L'], { L: { id: ITEM.LOG }, I: { id: ITEM.IRON_INGOT } });
  recipe(cog, 1, [' I ', 'IPI', ' I '], { I: { id: ITEM.IRON_INGOT }, P: { id: ITEM.PLANKS } });
  recipe(belt, 6, ['PPP', 'III'], { P: { id: ITEM.PLANKS }, I: { id: ITEM.IRON_INGOT } });
  recipe(press, 1, ['III', ' C ', 'CCC'], { I: { id: ITEM.IRON_INGOT }, C: { id: ITEM.COBBLESTONE } });
  recipe(crank, 1, [' I', 'I '], { I: { id: ITEM.IRON_INGOT } });
  recipe(bearing, 1, [' I ', 'ISI', ' I '], { I: { id: ITEM.IRON_INGOT }, S: { id: shaft.id } });
  recipe(sail, 3, ['PPP', 'PPP', 'PPP'], { P: { id: ITEM.PLANKS } });
  recipe(gearbox, 1, ['IPI', 'ICI', 'IPI'], { I: { id: ITEM.IRON_INGOT }, P: { id: ITEM.PLANKS }, C: { id: cog.id } });
  recipe(mixer, 1, ['III', 'ISI', 'III'], { I: { id: ITEM.IRON_INGOT }, S: { id: shaft.id } });
  recipe(basin, 1, ['I I', 'III', 'III'], { I: { id: ITEM.IRON_INGOT } });
  recipe(deployer, 1, ['III', 'ICI', ' I '], { I: { id: ITEM.IRON_INGOT }, C: { id: cog.id } });
  recipe(casing, 4, ['SS', 'SS'], { S: { id: ITEM.STONE } });
  recipe(bracket, 2, ['P P', 'PIP', 'P P'], { P: { id: ITEM.PLANKS }, I: { id: ITEM.IRON_INGOT } });

  for (const b of [crank, shaft, cog, belt, press, bearing, sail, gearbox, mixer, basin, deployer, casing, bracket]) {
    api.registerCreativeItem({ item: b.id, tab: 'redstone' });
  }

  // ------------------------------------------------------------ helpers

  const stateAt = (x, y, z) => world().getState(x, y, z);
  const kindAt = (x, y, z) => kindOf.get(stateAt(x, y, z) >> 4) || null;
  const metaAt = (x, y, z) => stateAt(x, y, z) & 15;

  function axisOf(kind, meta) {
    if (kind === 'shaft' || kind === 'bracket') return meta === 0 ? 1 : meta === 1 ? 0 : 2; // 0=X, 1=Y, 2=Z
    if (kind === 'cog') return (meta >> 1) & 3;
    return 1;
  }

  // A cogwheel's axle as a direction index in d-space (0 = X, 1 = Y, 2 = Z).
  const cogAxisD = (meta) => { const a = (meta >> 1) & 3; return a === 0 ? 1 : a === 1 ? 0 : 2; };

  // Gearbox modes: 0 same, 1 opposite, 2 double, 3 half.
  const GEARBOX_FACTOR = [1, -1, 2, 0.5];
  const GEARBOX_MODE = ['same', 'opposite', 'double', 'half'];

  // How much rotation goes from a machine of `kindA` (meta `metaA`) to a
  // neighbour of `kindB` in direction d (0..2 = X, Y, Z) and sign (+1/-1).
  // 0 = no link. A negative factor turns the other way. Integer speeds with a
  // sign keep "opposite direction" visible in the number.
  function transfer(kindA, metaA, d, sign, kindB, metaB) {
    // Decoration and the basin carry no rotation.
    if (kindB === 'sail' || kindB === 'casing' || kindB === 'basin' || kindB === 'bracket') return 0;
    if (kindA === 'sail' || kindA === 'casing' || kindA === 'basin' || kindA === 'bracket') return 0;
    if (kindA === 'crank' || kindA === 'bearing') return 1;  // a source drives what touches it
    if (kindA === 'press' || kindA === 'mixer' || kindA === 'deployer') return 0; // driven only
    if (kindA === 'belt') {
      if (kindB === 'press') return d === 1 ? 1 : 0;    // the press above the belt is driven by it
      if (kindB === 'belt') return d === ((metaA & 2) === 0 ? 0 : 2) ? 1 : 0; // end to end along the belt
      return 0;
    }
    if (kindA === 'gearbox') {
      const facing = (metaA >> 2) & 3;
      const outAxis = facing < 2 ? 0 : 2;
      const outSign = (facing === 0 || facing === 2) ? 1 : -1;
      if (d !== outAxis || sign !== outSign) return 0;  // only the output face sends rotation on
      return GEARBOX_FACTOR[(metaA & 3) | 0];
    }
    if (kindA === 'cog' && kindB === 'cog') {
      // Two cogwheels facing each other on one axle halve the speed.
      return d === cogAxisD(metaA) ? 0.5 : 1;
    }
    if (kindB === 'belt' || kindB === 'press' || kindB === 'mixer' || kindB === 'deployer' || kindB === 'gearbox') return 1;
    if (kindA === 'shaft' && kindB === 'shaft') return axisOf('shaft', metaA) === d ? 1 : 0; // only along the axis
    if (kindA === 'shaft' && kindB === 'cog') return 1;
    if (kindA === 'cog') return 1;           // a cogwheel meshes with any touching machine
    return 0;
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
      if (!rec || !rec.data) continue;
      const id = rec.blockId | 0;
      const at = k.slice(3);
      if (id === crank.id) {
        if ((rec.data.run | 0) > 0 && local(at)) queue.push([at, rec.data.speed || CRANK_SPEED]);
      } else if (id === bearing.id) {
        // A windmill keeps its speed in its data, so a reload keeps it turning.
        if ((rec.data.speed | 0) > 0 && local(at)) queue.push([at, rec.data.speed | 0]);
      }
    }
    let visits = 0;
    while (queue.length && visits < MAX_NODES) {
      const [k, s] = queue.shift();
      if (speed.has(k)) {
        if (Math.abs(speed.get(k) | 0) >= Math.abs(s | 0)) continue;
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
          const f = transfer(kindA, metaA, d, sign, kindB, metaAt(nx, ny, nz));
          if (!f) continue;
          const out = Math.trunc(s * f) || (s > 0 ? 1 : -1);
          const nk = key(nx, ny, nz);
          if (!speed.has(nk)) queue.push([nk, out]);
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
    const [dx0, dz0] = DIRS[dir];
    const dirSign = s < 0 ? -1 : 1;   // a gearbox in "opposite" runs the belt backwards
    const dx = dx0 * dirSign, dz = dz0 * dirSign;
    const step = BELT_PER_SPEED * Math.max(1, Math.abs(s));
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

  // ---------------------------------------------------------- 1.3.0 machines

  // A windmill bearing counts its sails and the sky above it, then becomes a
  // source at WINDMILL_BASE, plus one speed for every sail over the minimum.
  // The count runs every 20 ticks: the box scan is 729 reads.
  function tickBearing(be) {
    const k = 'be:' + be.x + ',' + be.y + ',' + be.z;
    if ((tickCount % 20) !== 0) {
      const run = (be.data.speed | 0) > 0;
      if (run && (tickCount & 3) === 0) {
        const meta = metaAt(be.x, be.y, be.z);
        setMeta(be.x, be.y, be.z, bearing.id, ((meta >> 1) << 1) | (((meta & 1) ^ 1) & 1));
      }
      return;
    }
    let sails = 0;
    const R = SAIL_RADIUS;
    for (let dx = -R; dx <= R; dx++) {
      for (let dy = -R; dy <= R; dy++) {
        for (let dz = -R; dz <= R; dz++) {
          if (kindAt(be.x + dx, be.y + dy, be.z + dz) === 'sail') sails++;
        }
      }
    }
    let open = true;
    try {
      const top = world().heightAt ? world().heightAt(be.x, be.z) : -1;
      open = top < 0 || top <= be.y + 1;   // nothing over the bearing
    } catch { open = false; }
    const speed = sails >= WINDMILL_MIN_SAILS && open
      ? Math.min(WINDMILL_MAX, WINDMILL_BASE + (sails - WINDMILL_MIN_SAILS) * WINDMILL_PER_SAIL)
      : 0;
    const changed = (be.data.speed | 0) !== speed || (be.data.sails | 0) !== sails;
    be.data.sails = sails;
    be.data.speed = speed;
    be.data.open = open;
    if (changed) api.data.set(k, { blockId: bearing.id, data: be.data });
    const meta = metaAt(be.x, be.y, be.z);
    setMeta(be.x, be.y, be.z, bearing.id, (meta >> 1) << 1);
  }

  // ------------------------------------------------------------ mixer
  // The basin under a mixer keeps its input, its timer and its output in one
  // block entity record, so a save and a reload keep them.
  function basinRecord(bx, by, bz) {
    const k = 'be:' + bx + ',' + by + ',' + bz;
    let rec = api.data.get(k);
    if (!rec || (rec.blockId | 0) !== basin.id) {
      rec = { blockId: basin.id, data: { input: [], timer: 0, output: null } };
      api.data.set(k, rec);
    }
    rec.data = rec.data || {};
    rec.data.input = Array.isArray(rec.data.input) ? rec.data.input : [];
    return rec;
  }

  const stackKey = (s) => (s.id | 0) + ':' + (s.damage | 0);

  // The recipe whose whole set of inputs the basin holds, or null.
  function mixerMatch(input) {
    const have = new Map();
    for (const s of input) { const k = stackKey(s); have.set(k, (have.get(k) || 0) + (s.count | 0)); }
    for (const r of MIXER_RECIPES) {
      const need = new Map();
      for (const s of r.in) { const k = stackKey(s); need.set(k, (need.get(k) || 0) + (s.count | 0)); }
      if (have.size !== need.size) continue;
      let all = true;
      for (const [k, n] of need) if ((have.get(k) || 0) !== n) { all = false; break; }
      if (all) return r;
    }
    return null;
  }

  // A turning mixer mixes the basin under it. The blades turn, the recipe
  // waits its ticks, then the inputs become one output in the basin.
  function tickMixer(be, s) {
    const bx = be.x, by = be.y - 1, bz = be.z;
    if (kindAt(bx, by, bz) !== 'basin') return;
    const meta = metaAt(be.x, be.y, be.z);
    if ((tickCount & 3) === 0) setMeta(be.x, be.y, be.z, mixer.id, ((meta + 1) & 3));
    if (Math.abs(s) <= 0) return;
    const rec = basinRecord(bx, by, bz);
    const data = rec.data;
    if (data.output) return;
    const save = () => api.data.set('be:' + bx + ',' + by + ',' + bz, rec);
    if (!((data.timer | 0) > 0)) {
      const r = mixerMatch(data.input);
      if (!r) return;
      data.timer = r.ticks | 0;
      save();
      api.actionBar('Mixer: ' + r.name + ' starts (' + r.ticks + ' ticks)');
      return;
    }
    data.timer = (data.timer | 0) - 1;
    if (data.timer > 0) { save(); return; }
    const r = mixerMatch(data.input);
    data.timer = 0;
    if (!r) { save(); return; }
    // take the recipe's inputs out of the basin
    for (const want of r.in) {
      let left = want.count | 0;
      for (const s2 of data.input) {
        if (left <= 0) break;
        if (stackKey(s2) !== stackKey(want)) continue;
        const take = Math.min(left, s2.count | 0);
        s2.count = (s2.count | 0) - take;
        left -= take;
      }
      data.input = data.input.filter((s2) => (s2.count | 0) > 0);
    }
    data.output = { id: r.out.id | 0, count: r.out.count | 0, damage: 0 };
    stats.mixed++;
    save();
    setMeta(bx, by, bz, basin.id, 1);
    api.actionBar('Mixer: ' + r.name + ' ready (item ' + data.output.id + ')');
  }

  // ------------------------------------------------------------ deployer
  // A turning deployer uses the item it holds on the block it faces. The item
  // table is DEPLOY_RULES, so a user can add what a deployer can put down.
  function tickDeployer(be, s) {
    if (Math.abs(s) <= 0) return;
    const data = be.data;
    const held = data.held;
    if (!held || (held.count | 0) <= 0) return;
    if ((tickCount % DEPLOY_TICKS) !== 0) return;
    const facing = (metaAt(be.x, be.y, be.z) >> 1) & 3;
    const [dx, dz] = DIRS[facing];
    const tx = be.x + dx, ty = be.y, tz = be.z + dz;
    const rule = DEPLOY_RULES.find((r) => (r.item | 0) === (held.id | 0));
    if (!rule) return;
    if ((stateAt(tx, ty, tz) >> 4) !== 0) return;   // only into an empty cell
    world().setBlock(tx, ty, tz, (rule.place | 0) << 4);
    held.count = (held.count | 0) - 1;
    if (held.count <= 0) data.held = null;
    stats.deployed++;
    api.data.set('be:' + be.x + ',' + be.y + ',' + be.z, { blockId: deployer.id, data });
    setMeta(be.x, be.y, be.z, deployer.id, (facing << 1) | (data.held ? 1 : 0));
    api.actionBar('Deployer: placed item ' + (rule.place | 0));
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
    if (Math.abs(s) <= 0) return;
    if (kind === 'cog') tickCog(be, s);
    else if (kind === 'belt') tickBelt(be, s);
    else if (kind === 'press') tickPress(be, s);
    else if (kind === 'mixer') tickMixer(be, s);
    else if (kind === 'deployer') tickDeployer(be, s);
  }

  // ------------------------------------------------------------ host hooks

  for (const [blockEntry, kind] of [
    [crank, 'crank'], [shaft, 'shaft'], [cog, 'cog'], [belt, 'belt'], [press, 'press'],
    [bearing, 'bearing'], [gearbox, 'gearbox'], [mixer, 'mixer'], [basin, 'basin'], [deployer, 'deployer'],
  ]) {
    api.registerBlockEntity({
      block: blockEntry.id,
      name: kind,
      onTick: (be) => {
        if (!playerNear) return;
        if (!near(be.x, be.y, be.z)) return;
        if (kind === 'crank') { tickCrank(be, CRANK_SPEED); return; }
        if (kind === 'bearing') { tickBearing(be); return; }
        if (kind === 'basin') return;              // the mixer owns the basin's data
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
    } else if (kind === 'bearing') {
      meta = facing * 2;                             // sails on the face you look at
    } else if (kind === 'gearbox') {
      meta = facing * 4;                             // output on the face you look at, mode "same"
    } else if (kind === 'deployer') {
      meta = facing * 2;                             // works on the block it faces
    } else if (kind === 'casing') {
      meta = facing;                                 // the riveted panel faces you
    } else if (kind === 'bracket') {
      meta = Math.abs(pitch) > 60 ? 0 : alongX ? 1 : 2; // holds a shaft on that axis
    }
    setMeta(x, y, z, id, meta);
    api.data.set('be:' + key(x, y, z), { blockId: id, data: kind === 'basin' ? { input: [], timer: 0, output: null } : {} });
    if (kind === 'basin') basinRecord(x, y, z);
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
    if (kind === 'gearbox') {
      const facing = (state & 15) >> 2;
      const mode = (((state & 15) & 3) + 1) & 3;
      setMeta(x, y, z, id, (facing << 2) | mode);
      api.chat('Gearbox: output ' + GEARBOX_MODE[mode] + ' on ' + ['+X', '-X', '+Z', '-Z'][facing]);
      rebuild();
      return true;
    }
    if (kind === 'bearing') {
      const rec = api.data.get('be:' + k) || { data: {} };
      const d = rec.data || {};
      api.chat('Windmill: ' + (d.sails | 0) + ' sails, ' + (d.open === false ? 'no open sky' : 'open sky') +
        ', rotation ' + (d.speed | 0));
      return true;
    }
    if (kind === 'basin') {
      const rec = basinRecord(x, y, z);
      const data = rec.data;
      if (data.output) {
        const out = data.output;
        data.output = null;
        data.timer = 0;
        api.data.set('be:' + k, rec);
        setMeta(x, y, z, basin.id, 0);
        world().dropItem(x + 0.5, y + 1.2, z + 0.5, out);
        api.chat('Basin: took out item ' + (out.id | 0));
        return true;
      }
      let held = null;
      try { held = api.player().heldItem(); } catch { held = null; }
      if (held && (held.id | 0) > 0) {
        data.input.push({ id: held.id | 0, count: 1, damage: held.damage | 0 });
        api.data.set('be:' + k, rec);
        setMeta(x, y, z, basin.id, 1);
        api.chat('Basin: put in item ' + (held.id | 0) + ' (' + data.input.length + ' in)');
        return true;
      }
      api.chat('Basin: ' + (data.input.length ? data.input.length + ' items, no output yet' : 'empty'));
      return true;
    }
    if (kind === 'deployer') {
      const rec = api.data.get('be:' + k) || { blockId: id, data: {} };
      rec.data = rec.data || {};
      let held = null;
      try { held = api.player().heldItem(); } catch { held = null; }
      if (held && (held.id | 0) > 0) {
        rec.data.held = { id: held.id | 0, count: Math.max(1, held.count | 0), damage: held.damage | 0 };
        api.data.set('be:' + k, rec);
        setMeta(x, y, z, id, ((state & 15) & 14) | 1);
        api.chat('Deployer: holds item ' + (held.id | 0) + ' x' + rec.data.held.count);
      } else {
        api.chat('Deployer: ' + (rec.data.held ? 'holds item ' + rec.data.held.id + ' x' + rec.data.held.count : 'empty'));
      }
      return true;
    }
    const s = speed.get(k) || 0;
    const meta = state & 15;
    let extra = '';
    if (kind === 'shaft') extra = ' axis ' + ['X', 'Y', 'Z'][meta === 0 ? 1 : meta === 1 ? 0 : 2];
    else if (kind === 'cog') extra = ' axis ' + ['X', 'Y', 'Z'][(meta >> 1) & 3] + ' frame ' + (meta & 1);
    else if (kind === 'belt') extra = ' direction ' + ['+X', '-X', '+Z', '-Z'][meta & 3];
    else if (kind === 'press') extra = ' facing ' + ['+X', '-X', '+Z', '-Z'][meta >> 2] + ' head ' + ((meta & 3) + 1) + '/4';
    api.chat(({ crank: 'Hand Crank', shaft: 'Shaft', cog: 'Cogwheel', belt: 'Belt', press: 'Mechanical Press',
      mixer: 'Mechanical Mixer', sail: 'Sail', casing: 'Andesite Casing', bracket: 'Shaft Bracket' })[kind] +
      extra + ': rotation ' + s + (s !== 0 ? ' (' + networkSize + ' machines)' : ' (no rotation)'));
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
      ' mixed=' + stats.mixed + ' deployed=' + stats.deployed +
      ' crank=' + crank.id + ' shaft=' + shaft.id + ' cog=' + cog.id + ' belt=' + belt.id + ' press=' + press.id +
      ' bearing=' + bearing.id + ' sail=' + sail.id + ' gearbox=' + gearbox.id + ' mixer=' + mixer.id +
      ' basin=' + basin.id + ' deployer=' + deployer.id + ' casing=' + casing.id + ' bracket=' + bracket.id);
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
    blocks() {
      return {
        crank: crank.id, shaft: shaft.id, cogwheel: cog.id, belt: belt.id, press: press.id,
        bearing: bearing.id, sail: sail.id, gearbox: gearbox.id, mixer: mixer.id, basin: basin.id,
        deployer: deployer.id, casing: casing.id, bracket: bracket.id,
      };
    },
    pressRecipes() { return Object.fromEntries(PRESS_RECIPES); },
    // The two data tables, so another mod (or a player) can read or copy them.
    mixerRecipes() {
      return MIXER_RECIPES.map((r) => ({
        name: r.name, ticks: r.ticks | 0,
        in: r.in.map((s) => ({ id: s.id | 0, count: s.count | 0, damage: s.damage | 0 })),
        out: { id: r.out.id | 0, count: r.out.count | 0 },
      }));
    },
    deployRules() { return DEPLOY_RULES.map((r) => ({ item: r.item | 0, place: r.place | 0 })); },
    basin(x, y, z) { const rec = basinRecord(x | 0, y | 0, z | 0); return JSON.parse(JSON.stringify(rec.data)); },
    windmillAt(x, y, z) {
      const rec = api.data.get('be:' + key(x, y, z));
      return rec && rec.data ? { ...rec.data } : null;
    },
  });

  api.log('create-machines ready: crank ' + crank.id + ', shaft ' + shaft.id + ', cogwheel ' + cog.id +
    ', belt ' + belt.id + ', press ' + press.id + ', sheets ' + ironSheet.id + '/' + goldSheet.id +
    ' | 1.3.0: bearing ' + bearing.id + ', sail ' + sail.id + ', gearbox ' + gearbox.id +
    ', mixer ' + mixer.id + ', basin ' + basin.id + ', deployer ' + deployer.id +
    ', casing ' + casing.id + ', bracket ' + bracket.id + ', alloy ' + andesiteAlloy.id + ', dough ' + dough.id);
}
