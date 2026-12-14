// Writes the three real structure files used by the live schematic proof.
// Run: node tools/make-schematic-proofs.mjs
// Output: out/proofs/proof-house.schem (Sponge v3, gzip),
//         out/proofs/proof-tower.litematic (gzip),
//         out/proofs/proof-shack.nbt (vanilla structure, gzip)
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  encodeNbt, gzipBytes, nbtByte, nbtBytes, nbtShort, nbtInt, nbtString, nbtCompound, nbtList, nbtLongs, nbtInts, TAG,
} from '../app/js/modules/nbt.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'out/proofs');
await mkdir(OUT, { recursive: true });

// ---------------------------------------------------------------- house .schem
const W = 5, H = 4, L = 5;
const cells = new Array(W * H * L).fill(0);
const idx = (x, y, z) => (y * L + z) * W + x;
const put = (x, y, z, i) => { cells[idx(x, y, z)] = i; };
// 0 air, 1 stone, 2 oak planks, 3 oak log, 4 glass, 5 oak stairs, 6 chest, 7 sign
for (let x = 0; x < W; x++) for (let z = 0; z < L; z++) put(x, 0, z, 1);
for (let y = 1; y <= 2; y++) for (let x = 0; x < W; x++) for (let z = 0; z < L; z++) {
  const edge = x === 0 || z === 0 || x === W - 1 || z === L - 1;
  if (!edge) continue;
  const corner = (x === 0 || x === W - 1) && (z === 0 || z === L - 1);
  put(x, y, z, corner ? 3 : 2);
}
// roof, a door hole and two glass windows
for (let x = 0; x < W; x++) for (let z = 0; z < L; z++) put(x, 3, z, 2);
put(2, 1, 0, 0); put(2, 2, 0, 0);
put(0, 2, 2, 4); put(4, 2, 2, 4);
put(2, 1, 1, 6);   // chest inside
put(3, 1, 1, 7);   // sign inside
put(1, 1, 1, 5);   // stairs

const palette = [
  'minecraft:air',
  'minecraft:stone',
  'minecraft:oak_planks',
  'minecraft:oak_log[axis=y]',
  'minecraft:glass',
  'minecraft:oak_stairs[facing=south,half=bottom]',
  'minecraft:chest[facing=south]',
  'minecraft:oak_sign[rotation=8,waterlogged=false]',
];
const sponge = nbtCompound({
  Version: nbtInt(3),
  DataVersion: nbtInt(3955),
  Width: nbtShort(W), Height: nbtShort(H), Length: nbtShort(L),
  PaletteMax: nbtInt(palette.length),
  Palette: nbtCompound(Object.fromEntries(palette.map((k, i) => [k, nbtInt(i)]))),
  BlockData: nbtBytes(cells), // one VarInt byte per cell (all indices < 128)
  BlockEntities: nbtList(TAG.COMPOUND, [
    nbtCompound({
      Id: nbtString('minecraft:chest'),
      Pos: nbtInts([2, 1, 1]),
      Items: nbtList(TAG.COMPOUND, [
        nbtCompound({ Slot: nbtByte(0), id: nbtString('minecraft:diamond'), Count: nbtByte(3) }),
        nbtCompound({ Slot: nbtByte(4), id: nbtString('minecraft:bread'), Count: nbtByte(2) }),
      ]),
    }),
    nbtCompound({
      Id: nbtString('minecraft:sign'),
      Pos: nbtInts([3, 1, 1]),
      Text1: nbtString('MCJS 24'),
      Text2: nbtString('chest to the left'),
      Text3: nbtString('schem proof'),
      Text4: nbtString(''),
    }),
  ]),
  Entities: nbtList(TAG.COMPOUND, []),
});
await writeFile(join(OUT, 'proof-house.schem'), await gzipBytes(encodeNbt('Schematic', sponge)));

// ---------------------------------------------------------------- tower .litematic
const TW = 3, TH = 4, TL = 3;
const litPal = [
  'minecraft:air',
  'minecraft:stone_bricks',
  'minecraft:oak_stairs[facing=north,half=top]',
  'minecraft:stone_slab[type=top]',
  'minecraft:torch',
  'minecraft:chest[facing=west]',
];
const litCells = new Array(TW * TH * TL).fill(0);
const lp = (x, y, z, i) => { litCells[(y * TL + z) * TW + x] = i; };
for (let y = 0; y < TH; y++) for (let x = 0; x < TW; x++) for (let z = 0; z < TL; z++) {
  const edge = x === 0 || z === 0 || x === TW - 1 || z === TL - 1;
  if (edge) lp(x, y, z, 1);
}
lp(1, 0, 1, 1); lp(1, 1, 1, 5); lp(1, 2, 1, 4); lp(1, 3, 1, 3); lp(0, 3, 0, 2);
const bits = 3;
const packed = new Array(Math.ceil((litCells.length * bits) / 64)).fill(0n);
litCells.forEach((v, i) => {
  const bit = i * bits, li = Math.floor(bit / 64), off = bit % 64;
  packed[li] |= BigInt(v) << BigInt(off);
});
const litematic = nbtCompound({
  Version: nbtInt(6),
  MinecraftDataVersion: nbtInt(3955),
  Metadata: nbtCompound({ Name: nbtString('proof tower'), Author: nbtString('MCJS 24') }),
  Regions: nbtCompound({
    tower: nbtCompound({
      Position: nbtCompound({ x: nbtInt(0), y: nbtInt(0), z: nbtInt(0) }),
      Size: nbtCompound({ x: nbtInt(TW), y: nbtInt(TH), z: nbtInt(TL) }),
      BlockStatePalette: nbtList(TAG.COMPOUND, litPal.map((key) => {
        const [name, propsText] = key.split('[');
        const props = {};
        if (propsText) for (const pair of propsText.replace(/\]$/, '').split(',')) {
          const [k, v] = pair.split('=');
          props[k] = nbtString(v);
        }
        return nbtCompound({ Name: nbtString(name), Properties: nbtCompound(props) });
      })),
      BlockStates: nbtLongs(packed),
      TileEntities: nbtList(TAG.COMPOUND, [
        nbtCompound({ id: nbtString('minecraft:chest'), Pos: nbtInts([1, 1, 1]), Items: nbtList(TAG.COMPOUND, [
          nbtCompound({ Slot: nbtByte(2), id: nbtString('minecraft:gold_ingot'), Count: nbtByte(7) }),
          nbtCompound({ Slot: nbtByte(5), id: nbtString('minecraft:bread'), Count: nbtByte(1) }),
        ]) }),
      ]),
      Entities: nbtList(TAG.COMPOUND, []),
    }),
  }),
});
await writeFile(join(OUT, 'proof-tower.litematic'), await gzipBytes(encodeNbt('', litematic)));

// ---------------------------------------------------------------- shack .nbt
const SW = 4, SH = 2, SL = 3;
const shackPal = [
  nbtCompound({ Name: nbtString('minecraft:air') }),
  nbtCompound({ Name: nbtString('minecraft:cobblestone') }),
  nbtCompound({ Name: nbtString('minecraft:spruce_planks') }),
  nbtCompound({ Name: nbtString('minecraft:chest'), Properties: nbtCompound({ facing: nbtString('east') }) }),
  nbtCompound({ Name: nbtString('minecraft:oak_sign'), Properties: nbtCompound({ rotation: nbtString('12'), waterlogged: nbtString('false') }) }),
];
const sBlocks = [];
for (let x = 0; x < SW; x++) for (let z = 0; z < SL; z++) {
  sBlocks.push(nbtCompound({ pos: nbtList(TAG.INT, [nbtInt(x), nbtInt(0), nbtInt(z)]), state: nbtInt(1) }));
  const edge = x === 0 || z === 0 || x === SW - 1 || z === SL - 1;
  if (edge) sBlocks.push(nbtCompound({ pos: nbtList(TAG.INT, [nbtInt(x), nbtInt(1), nbtInt(z)]), state: nbtInt(2) }));
}
sBlocks.push(nbtCompound({
  pos: nbtList(TAG.INT, [nbtInt(1), nbtInt(1), nbtInt(1)]), state: nbtInt(3),
  nbt: nbtCompound({ id: nbtString('minecraft:chest'), Items: nbtList(TAG.COMPOUND, [
    nbtCompound({ Slot: nbtByte(1), id: nbtString('minecraft:emerald'), Count: nbtByte(4) }),
    nbtCompound({ Slot: nbtByte(7), id: nbtString('minecraft:bread'), Count: nbtByte(3) }),
  ]) }),
}));
sBlocks.push(nbtCompound({
  pos: nbtList(TAG.INT, [nbtInt(2), nbtInt(1), nbtInt(1)]), state: nbtInt(4),
  nbt: nbtCompound({
    id: nbtString('minecraft:sign'),
    front_text: nbtCompound({ messages: nbtList(TAG.STRING, [
      nbtString('{"text":"MCJS 24"}'), nbtString('{"text":"structure nbt"}'), nbtString('{"text":"proof"}'), nbtString('{"text":""}'),
    ]) }),
  }),
}));
const structure = nbtCompound({
  DataVersion: nbtInt(3955),
  size: nbtList(TAG.INT, [nbtInt(SW), nbtInt(SH), nbtInt(SL)]),
  palette: nbtList(TAG.COMPOUND, shackPal),
  blocks: nbtList(TAG.COMPOUND, sBlocks),
  entities: nbtList(TAG.COMPOUND, []),
});
await writeFile(join(OUT, 'proof-shack.nbt'), await gzipBytes(encodeNbt('', structure)));

// ---------------------------------------------------------------- mod .schem
// A converted mod block by its qualified name, with the mod block entity's own
// keys. The live proof installs the api-test pack, then pastes this file.
const modPalette = ['minecraft:air', 'api-test:api_block', 'minecraft:stone'];
const modCells = [2, 1, 2, 1, 1, 1]; // 3 by 2 by 1: stone around, api block in the middle
const modSchem = nbtCompound({
  Version: nbtInt(3),
  DataVersion: nbtInt(3955),
  Width: nbtShort(3), Height: nbtShort(1), Length: nbtShort(2),
  PaletteMax: nbtInt(modPalette.length),
  Palette: nbtCompound(Object.fromEntries(modPalette.map((k, i) => [k, nbtInt(i)]))),
  BlockData: nbtBytes(modCells),
  BlockEntities: nbtList(TAG.COMPOUND, [
    nbtCompound({
      Id: nbtString('api-test:counter'),
      Pos: nbtInts([1, 0, 1]),
      schematic: nbtString('mod-be-proof'),
      ticks: nbtInt(4242),
    }),
  ]),
  Entities: nbtList(TAG.COMPOUND, []),
});
await writeFile(join(OUT, 'proof-mod.schem'), await gzipBytes(encodeNbt('Schematic', modSchem)));

// ---------------------------------------------------------------- air .schem
// 3 by 1 by 1: air, stone, air. With "Air: clear" on, the two air cells clear
// the blocks under them; undo puts those blocks back.
const airSchem = nbtCompound({
  Version: nbtInt(3),
  DataVersion: nbtInt(3955),
  Width: nbtShort(3), Height: nbtShort(1), Length: nbtShort(1),
  PaletteMax: nbtInt(2),
  Palette: nbtCompound({ 'minecraft:air': nbtInt(0), 'minecraft:stone': nbtInt(1) }),
  BlockData: nbtBytes([0, 1, 0]),
  BlockEntities: nbtList(TAG.COMPOUND, []),
  Entities: nbtList(TAG.COMPOUND, []),
});
await writeFile(join(OUT, 'proof-air.schem'), await gzipBytes(encodeNbt('Schematic', airSchem)));

// ---------------------------------------------------------------- sign .schem
// One standing oak sign that faces south, with three lines. The live proof
// pastes it and looks at the face in the 3D world.
const signSchem = nbtCompound({
  Version: nbtInt(3),
  DataVersion: nbtInt(3955),
  Width: nbtShort(1), Height: nbtShort(1), Length: nbtShort(1),
  PaletteMax: nbtInt(1),
  Palette: nbtCompound({ 'minecraft:oak_sign[rotation=8,waterlogged=false]': nbtInt(0) }),
  BlockData: nbtBytes([0]),
  BlockEntities: nbtList(TAG.COMPOUND, [
    nbtCompound({
      Id: nbtString('minecraft:sign'),
      Pos: nbtInts([0, 0, 0]),
      Text1: nbtString('MCJS 25'),
      Text2: nbtString('sign face'),
      Text3: nbtString('pasted'),
      Text4: nbtString(''),
    }),
  ]),
  Entities: nbtList(TAG.COMPOUND, []),
});
await writeFile(join(OUT, 'proof-sign.schem'), await gzipBytes(encodeNbt('Schematic', signSchem)));

console.log('wrote proof-house.schem, proof-tower.litematic, proof-shack.nbt, proof-mod.schem, proof-air.schem, proof-sign.schem in out/proofs');
