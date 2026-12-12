// Generated textures for blocks that a pack may not carry.
//
// A 26.3 block that 1.8 has no id for (copper ore, deepslate copper ore) is
// drawn from a small deterministic pattern when the resource pack has no
// sprite for it, so a missing pack entry never shows the stone placeholder.
// The pattern is stable: same name -> same pixels, no randomness at runtime.

const SIZE = 16;

function baseRock(seed, tint) {
  const data = new Uint8Array(SIZE * SIZE * 4);
  let s = seed >>> 0;
  const rnd = () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return (s >>> 8) / 0x1000000;
  };
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const n = rnd();
      const v = 105 + Math.floor(n * 40);
      const i = (y * SIZE + x) * 4;
      data[i] = Math.min(255, v + tint[0]);
      data[i + 1] = Math.min(255, v + tint[1]);
      data[i + 2] = Math.min(255, v + tint[2]);
      data[i + 3] = 255;
    }
  }
  return data;
}

function speckle(data, seed, count, color) {
  let s = seed >>> 0;
  const rnd = () => {
    s = (Math.imul(s, 1103515245) + 12345) >>> 0;
    return (s >>> 9) / 0x800000;
  };
  for (let n = 0; n < count; n++) {
    const cx = Math.floor(rnd() * SIZE), cy = Math.floor(rnd() * SIZE);
    const r = rnd() < 0.5 ? 1 : 2;
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (Math.abs(dx) + Math.abs(dy) > r) continue;
        const x = cx + dx, y = cy + dy;
        if (x < 0 || y < 0 || x >= SIZE || y >= SIZE) continue;
        const i = (y * SIZE + x) * 4;
        data[i] = color[0]; data[i + 1] = color[1]; data[i + 2] = color[2]; data[i + 3] = 255;
      }
    }
  }
}

const COPPER = [196, 120, 68];
const TEAL = [82, 168, 148];

function copperOre(dark) {
  const data = baseRock(dark ? 77 : 42, dark ? [-18, -12, -4] : [0, 0, 0]);
  speckle(data, dark ? 91 : 17, dark ? 7 : 6, COPPER);
  speckle(data, dark ? 92 : 18, 3, TEAL);
  return { width: SIZE, height: SIZE, data };
}

function rawCopperItem() {
  const data = new Uint8Array(SIZE * SIZE * 4);
  let s = 5;
  const rnd = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return (s >>> 8) / 0x1000000; };
  for (let y = 3; y < 13; y++) {
    for (let x = 3; x < 13; x++) {
      const dx = x - 7.5, dy = y - 7.5;
      if (dx * dx + dy * dy > 20) continue;
      const v = 0.35 + rnd() * 0.5;
      const i = (y * SIZE + x) * 4;
      data[i] = Math.min(255, COPPER[0] * v + 70);
      data[i + 1] = Math.min(255, COPPER[1] * v + 40);
      data[i + 2] = Math.min(255, COPPER[2] * v + 25);
      data[i + 3] = 255;
    }
  }
  return { width: SIZE, height: SIZE, data };
}

// name -> texture; the atlas asks for these when the pack has nothing.
export const GENERATED = {
  'block/copper_ore': () => copperOre(false),
  'blocks/copper_ore': () => copperOre(false),
  'block/deepslate_copper_ore': () => copperOre(true),
  'blocks/deepslate_copper_ore': () => copperOre(true),
  'item/raw_copper': rawCopperItem,
  'items/raw_copper': rawCopperItem,
};

export function generatedTexture(name) {
  const make = GENERATED[name];
  return make ? make() : null;
}
