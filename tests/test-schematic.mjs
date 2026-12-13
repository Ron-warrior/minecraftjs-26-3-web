// Schematic importer checks: build a small .schem (v2 and v3 gzip), a
// .schematic (gzip) and a .litematic in code, import each, map it onto the
// game's block table and assert exact positions and states. Plain Node.
import { readFileSync } from 'node:fs';
import { initBlocks, blocks } from '../app/js/world/blocks.js';
import {
  parseNbt, encodeNbt, gzipBytes, nbtByte, nbtShort, nbtInt, nbtString, nbtBytes,
  nbtCompound, nbtList, nbtLongs, nbtLong, TAG,
} from '../app/js/modules/nbt.js';
import { parseSchematic, mapPalette, rotateBlocks } from '../app/js/modules/schematic.js';

initBlocks(JSON.parse(readFileSync(new URL('../app/data/blocks.json', import.meta.url), 'utf8')), null);

let checks = 0, fails = 0;
const ok = (name, cond) => { checks++; if (!cond) { fails++; console.log('FAIL ' + name); } else console.log('ok   ' + name); };
const idOf = (name) => {
  const b = blocks.find((x) => x && x.name === name);
  if (!b) throw new Error('test needs block ' + name);
  return b.id;
};
const state = (name, meta) => ((idOf(name) << 4) | meta) >>> 0;

const STAIRS = state('oak_stairs', 5);      // facing west (1) + half top (4)
const LOG_X = state('log', 4);              // oak log, axis x
const STONE = state('stone', 0);
const GLASS = state('glass', 0);

const SIZE = { x: 3, y: 2, z: 1 };
// index = (y * size.z + z) * size.x + x
const ORDER = [
  'minecraft:stone',
  'minecraft:oak_stairs[facing=west,half=top]',
  'minecraft:oak_log[axis=x]',
  'minecraft:glass',
  'minecraft:not_a_real_block',
  'minecraft:stone',
];

// ------------------------------------------------------------------ .schem v2
const palette = {
  'minecraft:stone': 0,
  'minecraft:oak_stairs[facing=west,half=top]': 1,
  'minecraft:oak_log[axis=x]': 2,
  'minecraft:glass': 3,
  'minecraft:not_a_real_block': 4,
};
const indices = ORDER.map((k) => palette[k]);
const v2Tag = nbtCompound({
  Version: nbtInt(2),
  DataVersion: nbtInt(3465),
  Width: nbtShort(SIZE.x), Height: nbtShort(SIZE.y), Length: nbtShort(SIZE.z),
  Palette: nbtCompound(Object.fromEntries(Object.entries(palette).map(([k, v]) => [k, nbtInt(v)]))),
  PaletteMax: nbtInt(5),
  BlockData: nbtBytes(indices),
  BlockEntities: nbtList(TAG.COMPOUND, []),
});
const v2 = encodeNbt('Schematic', v2Tag);

// ------------------------------------------------------------------ .schem v3 (gzip)
const v3Tag = nbtCompound({
  Version: nbtInt(3),
  DataVersion: nbtInt(3700),
  Width: nbtShort(SIZE.x), Height: nbtShort(SIZE.y), Length: nbtShort(SIZE.z),
  Palette: nbtCompound(Object.fromEntries(Object.entries(palette).map(([k, v]) => [k, nbtInt(v)]))),
  PaletteMax: nbtInt(5),
  BlockData: nbtBytes(indices), // all indices < 128, so VarInt == one byte
});
const v3 = await gzipBytes(encodeNbt('Schematic', v3Tag));

// ------------------------------------------------------------------ .schematic
const legacyTag = nbtCompound({
  Width: nbtShort(SIZE.x), Height: nbtShort(SIZE.y), Length: nbtShort(SIZE.z),
  Materials: nbtString('Alpha'),
  Blocks: nbtBytes([idOf('stone'), idOf('oak_stairs'), idOf('log'), idOf('glass'), idOf('stone'), idOf('stone')]),
  Data: nbtBytes([0, 5, 4, 0, 0, 0]),
  Entities: nbtList(TAG.COMPOUND, []),
  TileEntities: nbtList(TAG.COMPOUND, []),
});
const schematic = await gzipBytes(encodeNbt('Schematic', legacyTag));

// ------------------------------------------------------------------ .litematic
const litPalette = [
  'minecraft:stone',
  'minecraft:oak_stairs[facing=west,half=top]',
  'minecraft:oak_log[axis=x]',
  'minecraft:glass',
  'minecraft:not_a_real_block',
  'minecraft:air',
];
const bits = 3;
const packed = new Array(Math.ceil((ORDER.length * bits) / 64)).fill(0n);
ORDER.forEach((key, i) => {
  const idx = litPalette.indexOf(key);
  const bit = i * bits;
  const li = Math.floor(bit / 64), off = bit % 64;
  packed[li] |= BigInt(idx) << BigInt(off);
});
const litRegion = nbtCompound({
  Position: nbtCompound({ x: nbtInt(0), y: nbtInt(0), z: nbtInt(0) }),
  Size: nbtCompound({ x: nbtInt(SIZE.x), y: nbtInt(SIZE.y), z: nbtInt(SIZE.z) }),
  BlockStatePalette: nbtList(TAG.COMPOUND, litPalette.map((key) => {
    const [name, propsText] = key.split('[');
    const props = {};
    if (propsText) for (const pair of propsText.replace(/\]$/, '').split(',')) {
      const [k, v] = pair.split('=');
      props[k] = nbtString(v);
    }
    return nbtCompound({ Name: nbtString(name), Properties: nbtCompound(props) });
  })),
  BlockStates: nbtLongs(packed),
  TileEntities: nbtList(TAG.COMPOUND, []),
  Entities: nbtList(TAG.COMPOUND, []),
});
const litematicTag = nbtCompound({
  Version: nbtInt(6),
  MinecraftDataVersion: nbtInt(3700),
  Metadata: nbtCompound({ Name: nbtString('shape'), Author: nbtString('test') }),
  Regions: nbtCompound({ shape: litRegion }),
});
const litematic = await gzipBytes(encodeNbt('', litematicTag));

// ------------------------------------------------------------------ checks
const cases = [
  ['Sponge v2 .schem', v2],
  ['Sponge v3 .schem (gzip)', v3],
  ['MCEdit .schematic (gzip)', schematic],
  ['Litematica .litematic (gzip)', litematic],
];
for (const [label, bytes] of cases) {
  const parsed = await parseSchematic(bytes, label);
  ok(label + ': size is 3 by 2 by 1', parsed.size.x === 3 && parsed.size.y === 2 && parsed.size.z === 1);
  ok(label + ': reads ' + parsed.blocks.length + ' blocks', parsed.blocks.length >= 5);
  const mapped = mapPalette(parsed.blocks);
  const at = (x, y, z) => mapped.placeable.find((b) => b.x === x && b.y === y && b.z === z);
  ok(label + ': stone at 0,0,0', !!at(0, 0, 0) && at(0, 0, 0).state === STONE);
  ok(label + ': oak stairs facing west, top at 1,0,0', !!at(1, 0, 0) && at(1, 0, 0).state === STAIRS);
  ok(label + ': oak log axis x at 2,0,0', !!at(2, 0, 0) && at(2, 0, 0).state === LOG_X);
  ok(label + ': glass at 0,1,0', !!at(0, 1, 0) && at(0, 1, 0).state === GLASS);
  ok(label + ': stone at 2,1,0', !!at(2, 1, 0) && at(2, 1, 0).state === STONE);
  if (label.startsWith('Sponge') || label.startsWith('Litematica')) {
    ok(label + ': the unknown name is not placed', !at(1, 1, 0) || at(1, 1, 0).name === 'stone');
    ok(label + ': the unknown name is named with count 1', mapped.unmapped.length === 1 && mapped.unmapped[0].name === 'not_a_real_block' && mapped.unmapped[0].count === 1);
  }
}

// palette counts carry each entry
const parsedV2 = await parseSchematic(v2, 'v2.schem');
ok('palette counts list every entry', parsedV2.paletteCounts.length === 5);
ok('palette counts carry the stair properties', parsedV2.paletteCounts.some((e) => e.key === 'oak_stairs[facing=west,half=top]' && e.count === 1));

// rotation: 90 degrees swaps x/z and turns the stair facing
const rot = rotateBlocks(parsedV2.blocks, parsedV2.size, 90);
ok('rotation 90 swaps the footprint', rot.size.x === 1 && rot.size.z === 3);
const rotMapped = mapPalette(rot.blocks);
const rotStairs = rotMapped.placeable.find((b) => b.name === 'oak_stairs');
ok('rotation 90 turns west into north', !!rotStairs && rotStairs.state === state('oak_stairs', 3 + 4));
ok('rotation 90 keeps the log at y 0', rotMapped.placeable.some((b) => b.name === 'log' && b.y === 0));

// a legacy-only file with a block id the table lacks is named, not dropped
const legacyUnknown = nbtCompound({
  Width: nbtShort(1), Height: nbtShort(1), Length: nbtShort(1),
  Blocks: nbtBytes([82]), Data: nbtBytes([0]), AddBlocks: nbtBytes([0x10]),
});
const badLegacy = await parseSchematic(encodeNbt('Schematic', legacyUnknown), 'bad.schematic');
ok('an unknown legacy id is reported', badLegacy.warnings.some((w) => /\b338\b/.test(w)));

// a plain (not gzipped) .schem works
ok('plain .schem reads without gzip', (await parseSchematic(v2, 'plain.schem')).size.x === 3);

// bad input names the problem
let bad = '';
try { await parseSchematic(new Uint8Array([1, 2, 3]), 'x.schem'); } catch (e) { bad = e.message; }
ok('bad input fails with a message', !!bad);

// NBT round trip: every tag type we write reads back
const all = encodeNbt('rt', nbtCompound({
  b: nbtByte(-3), s: nbtShort(-300), i: nbtInt(-70000), l: nbtLong(1n), str: nbtString('héllo'),
  bytes: nbtBytes([1, 2, 255]), list: nbtList(TAG.INT, [nbtInt(1), nbtInt(2)]),
  compound: nbtCompound({ deep: nbtString('yes') }), longs: nbtLongs([1n, -2n]),
}));
const rt = parseNbt(all).value;
ok('NBT round trip keeps numbers', rt.b === -3 && rt.s === -300 && rt.i === -70000);
ok('NBT round trip keeps strings', rt.str === 'héllo' && rt.compound.deep === 'yes');
ok('NBT round trip keeps arrays', rt.bytes.length === 3 && rt.bytes[2] === 255 && rt.longs[1] === -2n);

console.log('\n' + checks + ' checks, ' + fails + ' failed');
process.exit(fails ? 1 : 0);
