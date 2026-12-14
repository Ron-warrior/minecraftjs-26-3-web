// Server-side placement support parity (docs/placement-support-1.20.6.md,
// docs/vanilla-gaps-26.3.md).
//
// The client already used the native face-support geometry (faceSturdy in
// game/interaction.js). The authoritative LocalServer.placeState() only
// returned a torch state, so a LAN guest or a stray packet could place a
// torch on a bottom slab and was refused on a top slab. The server now uses
// the same rule: top slab up face yes; bottom slab and bottom-half stair no.
// Run: node tests/test-parity-placement-server.mjs
import fs from 'node:fs';
import { LocalServer } from '../app/js/local/server.js';
import { initBlocks, blocksByName } from '../app/js/world/blocks.js';

const root = new URL('../', import.meta.url).pathname;
initBlocks(
  JSON.parse(fs.readFileSync(root + 'app/data/blocks.json', 'utf8')),
  JSON.parse(fs.readFileSync(root + 'app/data/blockCollisionShapes.json', 'utf8')),
);

let fails = 0, checks = 0;
const assert = (c, m) => { checks++; if (!c) { console.error('FAIL:', m); fails++; } else console.log('ok  ', m); };

const B = { TORCH: 50, SLAB: 44, STAIRS: blocksByName.oak_stairs.id, STONE: blocksByName.stone.id };
const st = (id, meta = 0) => (id << 4) | meta;

// A LocalServer with only the fields placeState needs, real methods on the
// prototype, and a small block map.
function mkServer(blocks = []) {
  const s = Object.create(LocalServer.prototype);
  const map = new Map(blocks);
  s.getBlock = (x, y, z) => map.get(x + ',' + y + ',' + z) ?? 0;
  s.setBlock = (x, y, z, state) => map.set(x + ',' + y + ',' + z, state);
  s.itemToBlock = (itemId) => (itemId === B.TORCH ? B.TORCH : -1);
  s.slabDouble = () => 0;
  s.isOpaqueCube = (x, y, z) => {
    const id = s.getBlock(x, y, z) >> 4;
    return id === B.STONE;
  };
  s.pos = { x: 0.5, y: 64, z: 0.5, yaw: 0, pitch: 0 };
  s.game = { heldSlot: 0 };
  s.sinv = { main: [null] };
  s.send = () => {};
  s.syncInventory = () => {};
  s.stat = () => {};
  s.markDirty = () => {};
  s.rules = {};
  s.dim = 0;
  return { s, map };
}

// placeState(itemId, damage, face, p, tx, ty, tz); face 1 = the clicked top face.
const TORCH = st(B.TORCH, 5);

// ---- top slab: accepted (blockY + 1 cell, standing torch) -------------------
{
  const { s } = mkServer([['0,63,0', st(B.SLAB, 8)]]);
  const got = s.placeState(B.TORCH, 0, 1, {}, 0, 64, 0);
  assert(got === TORCH, 'server places a torch on a top slab (got ' + got + ')');
  assert(s.faceSturdyAt(0, 63, 0, 1) === true, 'top slab up face is sturdy on the server');
}
// ---- bottom slab: refused ---------------------------------------------------
{
  const { s } = mkServer([['0,63,0', st(B.SLAB, 0)]]);
  const got = s.placeState(B.TORCH, 0, 1, {}, 0, 64, 0);
  assert(got === null, 'server refuses a torch on a bottom slab (got ' + got + ')');
  assert(s.faceSturdyAt(0, 63, 0, 1) === false, 'bottom slab up face is not sturdy on the server');
}
// ---- bottom-half stairs: refused -------------------------------------------
{
  const { s } = mkServer([['0,63,0', st(B.STAIRS, 2)]]);
  const got = s.placeState(B.TORCH, 0, 1, {}, 0, 64, 0);
  assert(got === null, 'server refuses a torch on a bottom-half stair (got ' + got + ')');
  assert(s.faceSturdyAt(0, 63, 0, 1) === false, 'bottom-half stair up face is not sturdy on the server');
}
// ---- top-half stairs: accepted (the upper layer covers the up face) ---------
{
  const { s } = mkServer([['0,63,0', st(B.STAIRS, 2 | 4)]]);
  const got = s.placeState(B.TORCH, 0, 1, {}, 0, 64, 0);
  assert(got === TORCH, 'server places a torch on a top-half stair (got ' + got + ')');
}
// ---- stone: accepted -------------------------------------------------------
{
  const { s } = mkServer([['0,63,0', st(B.STONE)]]);
  const got = s.placeState(B.TORCH, 0, 1, {}, 0, 64, 0);
  assert(got === TORCH, 'server places a torch on stone');
}
// ---- wall torch: the clicked side face must be sturdy -----------------------
{
  const { s } = mkServer([['0,63,0', st(B.STONE)]]);
  const got = s.placeState(B.TORCH, 0, 3, {}, 0, 63, 1);
  assert(got === st(B.TORCH, 3), 'server places a wall torch on a stone side (got ' + got + ')');
}
{
  const { s } = mkServer([['0,63,0', st(B.SLAB, 0)]]);
  const got = s.placeState(B.TORCH, 0, 3, {}, 0, 63, 1);
  assert(got === null, 'server refuses a wall torch on a bottom slab side (got ' + got + ')');
}
// ---- floating torch: no support at all --------------------------------------
{
  const { s } = mkServer();
  assert(s.placeState(B.TORCH, 0, 1, {}, 0, 64, 0) === null, 'server refuses a torch on air');
  assert(s.placeState(B.TORCH, 0, 3, {}, 0, 63, 1) === null, 'server refuses a wall torch on air');
}

console.log(fails ? `${fails} CHECK(S) FAILED` : `ALL CHECKS PASSED (${checks})`);
process.exit(fails ? 1 : 0);
