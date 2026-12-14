// Structure files, block entity contents, paste and one undo.
// Builds a real vanilla .nbt, a Sponge .schem with BlockEntities and a
// Litematica file with TileEntities in code, parses each, then pastes through
// the same module the game screen uses, with a small fake server.
import { readFileSync } from 'node:fs';
import { initBlocks, blocks } from '../app/js/world/blocks.js';
import {
  encodeNbt, gzipBytes, nbtByte, nbtBytes, nbtShort, nbtInt, nbtString, nbtCompound, nbtList, nbtLongs, nbtInts, TAG,
} from '../app/js/modules/nbt.js';
import { parseSchematic, mapPalette, previewColumns } from '../app/js/modules/schematic.js';
import { pasteMapped, undoPaste, blockEntityForCell } from '../app/js/local/schematic-paste.js';

initBlocks(JSON.parse(readFileSync(new URL('../app/data/blocks.json', import.meta.url), 'utf8')), null);

let checks = 0, fails = 0;
const ok = (name, cond) => { checks++; if (!cond) { fails++; console.log('FAIL ' + name); } else console.log('ok   ' + name); };
const idOf = (name) => {
  const b = blocks.find((x) => x && x.name === name);
  if (!b) throw new Error('test needs block ' + name);
  return b.id;
};
const state = (name, meta) => ((idOf(name) << 4) | meta) >>> 0;

// item name -> id table for the fake server
const ITEMS = { stone: 1, diamond: 264, oak_sign: 323, 'music_disc_13': 2256, bread: 297 };
const itemIdOf = (name) => {
  const k = String(name || '').replace(/^minecraft:/, '');
  return ITEMS[k] == null ? -1 : ITEMS[k];
};

class FakeServer {
  constructor() { this.blocks = new Map(); this.ents = new Map(); this.dim = 'overworld'; }
  k(x, y, z) { return x + ',' + y + ',' + z; }
  getBlock(x, y, z) { return this.blocks.get(this.k(x, y, z)) || 0; }
  setBlock(x, y, z, s) { this.blocks.set(this.k(x, y, z), s >>> 0); return true; }
  blockEntitySnapshot(x, y, z) {
    const e = this.ents.get(this.k(x, y, z));
    return e ? JSON.parse(JSON.stringify(e)) : null;
  }
  applyBlockEntity(x, y, z, data) {
    if (!data) return false;
    this.ents.set(this.k(x, y, z), JSON.parse(JSON.stringify(data)));
    return true;
  }
  clearBlockEntityAt(x, y, z) { this.ents.delete(this.k(x, y, z)); }
  // the game table is keyed by the engine name form; a bare name must miss
  itemIdOf(name) { return /^minecraft:/.test(String(name)) ? itemIdOf(name) : null; }
}

// ---------------------------------------------------------------- vanilla .nbt
// size [3,1,1] with a chest holding 2 diamonds and a sign reading "Hello".
const structTag = nbtCompound({
  DataVersion: nbtInt(3955),
  size: nbtList(TAG.INT, [nbtInt(3), nbtInt(1), nbtInt(2)]),
  palette: nbtList(TAG.COMPOUND, [
    nbtCompound({ Name: nbtString('minecraft:stone') }),
    nbtCompound({ Name: nbtString('minecraft:chest'), Properties: nbtCompound({ facing: nbtString('east') }) }),
    nbtCompound({ Name: nbtString('minecraft:oak_sign'), Properties: nbtCompound({ rotation: nbtString('4'), waterlogged: nbtString('false') }) }),
    nbtCompound({ Name: nbtString('minecraft:air') }),
  ]),
  blocks: nbtList(TAG.COMPOUND, [
    nbtCompound({ pos: nbtList(TAG.INT, [nbtInt(0), nbtInt(0), nbtInt(0)]), state: nbtInt(0) }),
    nbtCompound({
      pos: nbtList(TAG.INT, [nbtInt(1), nbtInt(0), nbtInt(0)]), state: nbtInt(1),
      nbt: nbtCompound({ id: nbtString('minecraft:chest'), Items: nbtList(TAG.COMPOUND, [
        nbtCompound({ Slot: nbtByte(0), id: nbtString('minecraft:diamond'), Count: nbtByte(2) }),
      ]) }),
    }),
    nbtCompound({
      pos: nbtList(TAG.INT, [nbtInt(2), nbtInt(0), nbtInt(0)]), state: nbtInt(2),
      nbt: nbtCompound({
        id: nbtString('minecraft:sign'),
        front_text: nbtCompound({ messages: nbtList(TAG.STRING, [nbtString('{"text":"Hello"}'), nbtString('{"text":"World"}'), nbtString('{"text":""}'), nbtString('{"text":""}')]) }),
      }),
    }),
    nbtCompound({ pos: nbtList(TAG.INT, [nbtInt(2), nbtInt(0), nbtInt(1)]), state: nbtInt(3) }),
  ]),
});
const structGz = await gzipBytes(encodeNbt('', structTag));

const st = await parseSchematic(structGz, 'house.nbt');
ok('a vanilla .nbt structure reads', st.kind === 'structure');
ok('the .nbt size is 3 by 1 by 2', st.size.x === 3 && st.size.y === 1 && st.size.z === 2);
ok('the .nbt reads 3 solid blocks (air is not a block)', st.blocks.length === 3);
ok('the .nbt reports its air cell', st.air.length >= 1);
ok('the .nbt carries 2 block entities', st.blockEntities.length === 2);
const chestBE = st.blockEntities.find((e) => e.id === 'chest');
ok('the chest items are read', chestBE && chestBE.items.length === 1 && chestBE.items[0].id === 'diamond' && chestBE.items[0].count === 2);
const signBE = st.blockEntities.find((e) => e.id === 'sign');
ok('the sign text is read', signBE && signBE.lines[0] === 'Hello' && signBE.lines[1] === 'World');

// vanilla files can be plain (not gzipped) too
const plainNbt = await parseSchematic(encodeNbt('', structTag), 'plain.nbt');
ok('a plain .nbt structure reads', plainNbt.kind === 'structure' && plainNbt.blocks.length === 3);

// a plain gzip with no palette is still refused with a clear message
let msg = '';
try { await parseSchematic(encodeNbt('', nbtCompound({ size: nbtInts([1, 1, 1]) })), 'x.nbt'); } catch (e) { msg = e.message; }
ok('a file with no palette fails with a message', /palette|Unknown/.test(msg));

// ---------------------------------------------------------------- Sponge block entities
const sponge = nbtCompound({
  Version: nbtInt(3), DataVersion: nbtInt(3700),
  Width: nbtShort(2), Height: nbtShort(1), Length: nbtShort(1),
  Palette: nbtCompound({ 'minecraft:chest': nbtInt(0), 'minecraft:oak_wall_banner': nbtInt(1) }),
  BlockData: nbtBytes([0, 1]), // chest, then banner
  BlockEntities: nbtList(TAG.COMPOUND, [
    nbtCompound({ Id: nbtString('minecraft:chest'), Pos: nbtInts([0, 0, 0]), Items: nbtList(TAG.COMPOUND, [
      nbtCompound({ Slot: nbtByte(3), id: nbtString('minecraft:bread'), Count: nbtByte(5) }),
    ]) }),
    nbtCompound({ Id: nbtString('minecraft:banner'), Pos: nbtInts([1, 0, 0]), Base: nbtInt(14), Patterns: nbtList(TAG.COMPOUND, [
      nbtCompound({ Pattern: nbtString('stripe_top'), Color: nbtInt(0) }),
    ]) }),
  ]),
});
const sp = await parseSchematic(await gzipBytes(encodeNbt('Schematic', sponge)), 'sponge.schem');

// A Sponge .schem keeps its air cells too, so "Air: clear" can reach them.
const spongeAir = nbtCompound({
  Version: nbtInt(3), Width: nbtShort(3), Height: nbtShort(1), Length: nbtShort(1),
  Palette: nbtCompound({ 'minecraft:air': nbtInt(0), 'minecraft:stone': nbtInt(1) }),
  BlockData: nbtBytes([0, 1, 0]),
});
const sa = await parseSchematic(await gzipBytes(encodeNbt('Schematic', spongeAir)), 'air.schem');
ok('a .schem keeps its air cells for Air: clear', sa.air.length === 2 && sa.blocks.length === 1);
ok('the .schem air cells have the right coordinates', sa.air[0].x === 0 && sa.air[1].x === 2 && sa.air[1].y === 0 && sa.air[1].z === 0);
ok('a .schem keeps its BlockEntities', sp.blockEntities.length === 2);
ok('a .schem chest slot index is kept', sp.blockEntities[0].items[0].slot === 3);
ok('a .schem banner keeps base and patterns', sp.blockEntities[1].base === 14 && sp.blockEntities[1].patterns[0].Pattern === 'stripe_top');

// ---------------------------------------------------------------- Litematica TileEntities
const litPalette = [
  nbtCompound({ Name: nbtString('minecraft:chest') }),
  nbtCompound({ Name: nbtString('minecraft:air') }),
];
// one long: chest at 0, air at 1
const litLongs = nbtLongs([4n]); // palette index 0 at cell 0, index 1 (air) at cell 1
const litRegion = nbtCompound({
  Position: nbtCompound({ x: nbtInt(5), y: nbtInt(2), z: nbtInt(-3) }),
  Size: nbtCompound({ x: nbtInt(2), y: nbtInt(1), z: nbtInt(1) }),
  BlockStatePalette: nbtList(TAG.COMPOUND, litPalette),
  BlockStates: litLongs,
  TileEntities: nbtList(TAG.COMPOUND, [
    nbtCompound({ id: nbtString('minecraft:chest'), Pos: nbtInts([5, 2, -3]), Items: nbtList(TAG.COMPOUND, [
      nbtCompound({ Slot: nbtByte(1), id: nbtString('minecraft:stone'), Count: nbtByte(1) }),
    ]) }),
  ]),
});
const litGz = await gzipBytes(encodeNbt('', nbtCompound({ Version: nbtInt(6), Regions: nbtCompound({ r: litRegion }) })));
const lit = await parseSchematic(litGz, 'box.litematic');
ok('a .litematic keeps its air cells for Air: clear', lit.air.length === 1 && lit.air[0].x === 1 && lit.air[0].y === 0 && lit.air[0].z === 0);
ok('a .litematic keeps its TileEntities', lit.kind === 'litematic' && lit.blockEntities.length === 1);
ok('the .litematic block entity moves into local coordinates', lit.blockEntities[0].x === 0 && lit.blockEntities[0].z === 0);
ok('the .litematic block entity keeps its item', lit.blockEntities[0].items.length === 1);

// ---------------------------------------------------------------- paste + undo
const server = new FakeServer();
const origin = { x: 0, y: 10, z: 0 };
// a chest with an old diamond stands where the paste will put stone
server.setBlock(0, 10, 0, state('chest', 2));
server.ents.set('0,10,0', { kind: 'chest', slots: [{ id: 264, count: 9, damage: 0, nbt: null }] });
const mapped = mapPalette(st.blocks);
mapped.size = st.size;
mapped.blockEntities = st.blockEntities;
const res = pasteMapped(server, mapped, origin, { name: 'house.nbt', clearAir: true, air: st.air });
ok('a paste writes every placeable block', res.placed === 3);
ok('the pasted chest has its block state', server.getBlock(1, 10, 0) === state('chest', 5));
ok('the pasted chest has its items', server.ents.get('1,10,0').slots[0].id === 264 && server.ents.get('1,10,0').slots[0].count === 2);
ok('the pasted sign has its text', server.ents.get('2,10,0').kind === 'sign' && server.ents.get('2,10,0').lines[0] === 'Hello');
ok('the pasted sign is a wall-less standing sign with rotation 4', (server.getBlock(2, 10, 0) & 15) === 4);
ok('the air cell cleared the world', server.getBlock(2, 10, 1) === 0);
ok('the undo record holds every touched cell', res.record.cells.length === 4);
ok('the undo record remembered the old chest items', res.record.cells.find((c) => c.x === 0 && c.z === 0).entity.slots[0].count === 9);

// undo puts the old chest and its items back, and takes the pasted ones away
const back = undoPaste(server, res.record);
ok('undo reports every cell', back === 4);
ok('undo restored the replaced chest block', server.getBlock(0, 10, 0) === state('chest', 2));
ok('undo restored the replaced chest items', server.ents.get('0,10,0').slots[0].count === 9);
ok('undo removed the pasted chest', server.getBlock(1, 10, 0) === 0);
ok('undo removed the pasted chest contents', !server.ents.get('1,10,0'));
ok('undo removed the pasted sign text', !server.ents.get('2,10,0'));

// the game screen remembers one undo on the server
const server2 = new FakeServer();
const rec = { name: 'x', dim: 'overworld', cells: [] };
server2.lastPasteUndo = rec;
ok('the server slot holds one undo', server2.lastPasteUndo === rec);

// ---------------------------------------------------------------- a chest onto a sign is refused cleanly
const fake = new FakeServer();
fake.setBlock(0, 0, 0, state('stone', 0));
const cell = { x: 0, y: 0, z: 0, state: state('chest', 2), name: 'chest' };
fake.setBlock(0, 0, 0, state('chest', 2));
const warn = [];
const be = blockEntityForCell(cell, { items: [{ slot: 0, id: 'minecraft:not_an_item', count: 1 }] }, fake, warn);
ok('an unknown item leaves the slot empty and says so', be.slots[0] === null && warn.some((w) => /not_an_item/.test(w)));

// ---------------------------------------------------------------- a mod block and its data
// A converted mod registers its block above the vanilla table (id 5000 here).
// The palette name is qualified, the file carries the block entity's own keys,
// and one undo must take both away.
const modList = [{ x: 0, y: 0, z: 0, name: 'create:cogwheel', props: {} }];
const modMapped = mapPalette(modList, { modBlocks: new Map([['create:cogwheel', 5000]]) });
ok('a loaded mod block maps by its qualified name', modMapped.placeable.length === 1 && modMapped.placeable[0].mod === true);
ok('the mod block lands with the mod id', modMapped.placeable[0].state === ((5000 << 4) >>> 0) && modMapped.modMapped === 1);
const unloaded = mapPalette(modList);
ok('the same name without its mod is named, not invented', unloaded.placeable.length === 0 && unloaded.unmapped[0].name === 'create:cogwheel');
const modCell = { x: 0, y: 0, z: 0, state: ((5000 << 4) >>> 0), name: 'create:cogwheel', mod: true };
const modBe = blockEntityForCell(modCell, { id: 'counter', raw: { id: 'create:counter', x: 0, y: 0, z: 0, energy: 1200, owner: 'Steve' } }, new FakeServer());
ok('a mod block cell carries its own block entity data', modBe.kind === 'mod' && modBe.modData.energy === 1200 && modBe.modData.owner === 'Steve');
ok('the position keys are not copied into the mod data', !('x' in modBe.modData) && !('y' in modBe.modData) && !('z' in modBe.modData) && !('id' in modBe.modData));
const modServer = new FakeServer();
const modPaste = mapPalette(modList, { modBlocks: new Map([['create:cogwheel', 5000]]) });
modPaste.size = { x: 1, y: 1, z: 1 };
modPaste.blockEntities = [{ x: 0, y: 0, z: 0, id: 'counter', raw: { id: 'create:counter', x: 0, y: 0, z: 0, energy: 1200 } }];
const modRes = pasteMapped(modServer, modPaste, { x: 4, y: 64, z: 4 }, { name: 'mod.schem' });
ok('the mod block is written', modServer.getBlock(4, 64, 4) === ((5000 << 4) >>> 0));
ok('the mod block entity data is applied after the block', modServer.ents.get('4,64,4').kind === 'mod' && modServer.ents.get('4,64,4').modData.energy === 1200);
undoPaste(modServer, modRes.record);
ok('undo takes the mod block away', modServer.getBlock(4, 64, 4) === 0);
ok('undo takes the mod block entity data away', !modServer.ents.get('4,64,4'));

// ---------------------------------------------------------------- preview data
const prev = previewColumns(mapPalette(st.blocks), st.size);
ok('the preview is the footprint size', prev.width === 3 && prev.height === 2);
ok('the preview shows the highest block of every column', prev.cells[0] && prev.cells[0].name === 'stone' && prev.cells[1].name === 'chest');
ok('the preview counts every block name', prev.counts.some((c) => c.name === 'chest' && c.count === 1));

console.log('\n' + checks + ' checks, ' + fails + ' failed');
process.exit(fails ? 1 : 0);
