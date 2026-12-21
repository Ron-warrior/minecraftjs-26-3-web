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

// Lingering potion: the 26.3 sprite is a round bottle with a dotted halo of
// dragon's breath around the neck. The pack carries splash_potion.png but no
// lingering sprite, so the real shape is drawn here. Greyscale pixels let the
// potion colour tint them (the overlay layer carries the colour).
function lingeringPotionItem() {
  const data = new Uint8Array(SIZE * SIZE * 4);
  const put = (x, y, v, a = 255) => {
    if (x < 0 || y < 0 || x >= SIZE || y >= SIZE) return;
    const i = (y * SIZE + x) * 4;
    data[i] = v; data[i + 1] = v; data[i + 2] = v; data[i + 3] = a;
  };
  // cork
  for (let y = 1; y <= 3; y++) for (let x = 7; x <= 8; x++) put(x, y, y === 1 ? 150 : 210);
  // neck
  for (let y = 4; y <= 6; y++) for (let x = 6; x <= 9; x++) put(x, y, x === 6 || x === 9 ? 120 : 190);
  // round body (radius 4 around 7.5, 10.5), outline darker
  for (let y = 6; y < SIZE; y++) {
    for (let x = 1; x < SIZE - 1; x++) {
      const dx = x - 7.5, dy = y - 10.5;
      const d = Math.sqrt(dx * dx + dy * dy);
      if (d > 4.6 || y < 7) continue;
      if (d > 3.6) put(x, y, 110);
      else put(x, y, 235);
    }
  }
  // halo: dotted ring of breath around the neck, clearly not the splash spikes
  const ring = [
    [3, 5], [4, 3], [6, 2], [10, 2], [12, 4], [13, 6],
    [2, 8], [1, 10], [2, 12], [13, 9], [14, 11], [12, 13],
  ];
  for (const [x, y] of ring) put(x, y, 250);
  // a bottom shine so it reads as glass, not a blob
  for (let x = 6; x <= 9; x++) put(x, 13, 255);
  return { width: SIZE, height: SIZE, data };
}

// potion overlay: a plain liquid fill used when the pack has no potion_overlay
function potionOverlayItem() {
  const data = new Uint8Array(SIZE * SIZE * 4);
  for (let y = 8; y < 14; y++) {
    for (let x = 3; x < 13; x++) {
      const dx = x - 7.5, dy = y - 10.5;
      if (Math.sqrt(dx * dx + dy * dy) > 3.4) continue;
      const i = (y * SIZE + x) * 4;
      data[i] = 255; data[i + 1] = 255; data[i + 2] = 255; data[i + 3] = 255;
    }
  }
  return { width: SIZE, height: SIZE, data };
}

// Per-item chiseled-bookshelf spine sprites. Vanilla 26.3 only ships the
// generic occupied/empty slot textures; these 16x16 sprites use the real 26.3
// item palettes (book, enchanted_book, written_book, writable_book,
// knowledge_book) so each stored book renders its own spine texture/model.
const BOOKSPINE_PALETTES = {
  book: { edge: [49, 33, 4], base: [101, 75, 23], hi: [138, 105, 39], band: [183, 183, 183], mark: [228, 210, 160], pages: [222, 222, 222] },
  enchanted_book: { edge: [38, 20, 66], base: [93, 52, 140], hi: [150, 108, 214], band: [64, 222, 220], mark: [255, 220, 120], pages: [210, 190, 240] },
  written_book: { edge: [57, 16, 3], base: [117, 50, 30], hi: [164, 79, 49], band: [183, 183, 183], mark: [240, 220, 180], pages: [230, 225, 210] },
  writable_book: { edge: [57, 16, 3], base: [117, 50, 30], hi: [160, 96, 62], band: [222, 222, 222], mark: [245, 245, 245], pages: [235, 235, 235] },
  knowledge_book: { edge: [27, 54, 27], base: [42, 89, 42], hi: [86, 173, 86], band: [240, 210, 90], mark: [250, 232, 130], pages: [210, 235, 210] },
};
const SPINE_MARKS = {
  book: [[7, 5], [6, 6], [7, 6], [8, 6], [5, 7], [6, 7], [7, 7], [8, 7], [9, 7], [6, 8], [7, 8], [8, 8], [7, 9]],
  enchanted_book: [[7, 4], [7, 5], [5, 6], [6, 6], [7, 6], [8, 6], [9, 6], [6, 7], [8, 7], [7, 8], [5, 9], [9, 9]],
  written_book: [[5, 5], [6, 5], [7, 5], [8, 5], [9, 5], [5, 7], [6, 7], [7, 7], [8, 7], [5, 9], [6, 9], [7, 9]],
  writable_book: [[5, 9], [6, 8], [7, 8], [8, 7], [9, 6], [9, 5], [10, 5], [8, 8], [8, 9]],
  knowledge_book: [[7, 4], [5, 5], [9, 5], [4, 7], [10, 7], [5, 9], [9, 9], [7, 10], [7, 5], [7, 6], [7, 7], [7, 8], [7, 9]],
};
function bookshelfSpine(variant) {
  const p = BOOKSPINE_PALETTES[variant] || BOOKSPINE_PALETTES.book;
  const data = new Uint8Array(SIZE * SIZE * 4);
  const put = (x, y, col) => {
    if (x < 0 || y < 0 || x >= SIZE || y >= SIZE) return;
    const i = (y * SIZE + x) * 4;
    data[i] = col[0]; data[i + 1] = col[1]; data[i + 2] = col[2]; data[i + 3] = 255;
  };
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) put(x, y, p.edge);
  for (let y = 1; y < 15; y++) {
    for (let x = 1; x < 15; x++) {
      const col = x <= 2 ? p.hi : x >= 13 ? p.edge : x >= 12 ? p.band : p.base;
      put(x, y, col);
    }
  }
  // raised spine bands and the page block at the bottom
  for (let x = 1; x < 15; x++) { put(x, 2, p.band); put(x, 3, p.band); put(x, 11, p.band); put(x, 12, p.band); }
  for (let x = 2; x < 14; x++) { put(x, 13, p.pages); put(x, 14, p.pages); }
  for (const [x, y] of SPINE_MARKS[variant] || SPINE_MARKS.book) put(x, y, p.mark);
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
  'item/lingering_potion': lingeringPotionItem,
  'items/lingering_potion': lingeringPotionItem,
  'item/potion_overlay': potionOverlayItem,
  'items/potion_overlay': potionOverlayItem,
  'block/chiseled_bookshelf_spine_book': () => bookshelfSpine('book'),
  'block/chiseled_bookshelf_spine_enchanted_book': () => bookshelfSpine('enchanted_book'),
  'block/chiseled_bookshelf_spine_written_book': () => bookshelfSpine('written_book'),
  'block/chiseled_bookshelf_spine_writable_book': () => bookshelfSpine('writable_book'),
  'block/chiseled_bookshelf_spine_knowledge_book': () => bookshelfSpine('knowledge_book'),
};

// The 1.8 sign texture (ModelSign: a 24x12 board at 0,0 and a 2x14 stick at
// 0,14 in a 64x32 sheet). A 26.3 pack has no textures/entity/sign.png, so the
// world sign board had no texture and did not draw. This fills the two boxes
// with oak planks so a placed sign shows its board and its text.
export function signTexture() {
  const w = 64, h = 32;
  const data = new Uint8Array(w * h * 4);
  const put = (x, y, r, g, b) => {
    if (x < 0 || y < 0 || x >= w || y >= h) return;
    const i = (y * w + x) * 4;
    data[i] = Math.max(0, Math.min(255, r)); data[i + 1] = Math.max(0, Math.min(255, g));
    data[i + 2] = Math.max(0, Math.min(255, b)); data[i + 3] = 255;
  };
  // board: four plank rows with a seam and a little grain
  for (let y = 0; y < 12; y++) for (let x = 0; x < 24; x++) {
    const row = (y / 3) | 0;
    const seam = y % 3 === 0;
    const grain = (x * 7 + y * 13 + row * 29) % 17;
    const shade = grain < 2 ? -14 : grain < 4 ? 8 : 0;
    const base = seam ? [120, 92, 54] : [170, 136, 82];
    put(x, y, base[0] + shade, base[1] + shade, base[2] + shade);
  }
  for (let x = 0; x < 24; x++) { put(x, 0, 104, 79, 47); put(x, 11, 104, 79, 47); }
  for (let y = 0; y < 12; y++) { put(0, y, 104, 79, 47); put(23, y, 104, 79, 47); }
  // stick
  for (let y = 14; y < 28; y++) for (let x = 0; x < 2; x++) put(x, y, x === 0 ? 110 : 140, x === 0 ? 84 : 110, x === 0 ? 50 : 70);
  return { width: w, height: h, data };
}

export function generatedTexture(name) {
  const make = GENERATED[name];
  return make ? make() : null;
}
