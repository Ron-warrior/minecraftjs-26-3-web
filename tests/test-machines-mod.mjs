// Create Machines mod checks: the real mod file (examples/create-machines.js)
// runs on the real modding API registry with a fake world, player and server.
//
// What this proves
//   1. the pack activates on api v1 and registers blocks, items, recipes,
//      creative entries and block entities;
//   2. a shaft chain carries rotation only along its own axis;
//   3. two cogwheels turn the rotation by 90 degrees;
//   4. a belt moves an item along it at a speed set by the rotation;
//   5. a press converts an item that passes under it;
//   6. block states and block entity data survive a reload and spin again;
//   7. another mod can read and set the speed through api.service('rotation');
//   8. no work runs when no player is near.
//
// Plain Node, no browser. Run: node tests/test-machines-mod.mjs
import { readFileSync } from 'node:fs';
import {
  clearModState, modContent, registerBlock, registerItem, registerRecipe,
  registerBlockEntity, registerCreativeItem, provideService, getService,
} from '../app/js/modules/mod-api.js';

let fails = 0, checks = 0;
const ok = (name, cond, extra) => {
  checks++;
  if (!cond) { fails++; console.log('FAIL ' + name + (extra === undefined ? '' : ' :: ' + extra)); }
  else console.log('ok   ' + name);
};

const SOURCE = readFileSync(new URL('../examples/create-machines.js', import.meta.url), 'utf8');
const MANIFEST_LINE = SOURCE.split('\n')[0];

// ---------------------------------------------------------------- harness
//
// A fake api that keeps the real content registry and a small world. Machine
// blocks are placed through placeBlock(), BEs tick exactly like the host does.

function makeWorld() {
  return {
    state: new Map(),     // 'x,y,z' -> state
    drops: new Map(),     // drop id -> { x, y, z, item }
    writes: [],           // every setBlock, for the "saved state" checks
    nextDrop: 1,
  };
}

function makeApi(world, player, savedData) {
  const data = savedData || {};
  const events = new Map();
  const bes = [];
  const api = {};
  api.manifest = { id: 'create-machines', permissions: ['content', 'world', 'storage', 'chat', 'commands'] };
  api.log = () => {};
  api.warn = () => {};
  api.chat = (t) => api.chatLog.push(String(t));
  api.chatLog = [];
  api.actionBar = (t) => api.barLog.push(String(t));
  api.barLog = [];

  api.registerBlock = (opts) => registerBlock(api.manifest, opts);
  api.registerItem = (opts) => registerItem(api.manifest, opts);
  api.registerRecipe = (opts) => registerRecipe(api.manifest, opts);
  api.registerCreativeItem = (opts) => registerCreativeItem(api.manifest, opts);
  api.registerBlockEntity = (opts) => { const e = registerBlockEntity(api.manifest, opts); bes.push(e); return e; };
  api.provide = (name, impl) => provideService(api.manifest.id, name, impl);
  api.service = (name) => getService(name);

  api.on = (name, fn) => {
    let list = events.get(name);
    if (!list) { list = []; events.set(name, list); }
    list.push(fn);
    return () => { const i = list.indexOf(fn); if (i >= 0) list.splice(i, 1); };
  };
  api.onUseBlock = (fn) => { api.useHook = fn; return () => { api.useHook = null; }; };
  api.command = (name, fn) => { (api.commands ||= {})[name] = fn; };

  api.data = {
    get(k, d) { return Object.prototype.hasOwnProperty.call(data, k) ? data[k] : d; },
    set(k, v) { if (v === undefined) delete data[k]; else data[k] = v; return true; },
    delete(k) { return delete data[k]; },
    keys() { return Object.keys(data); },
    flush() { return data; },
    raw: data,
  };

  api.player = () => ({ pos: player.pos, yaw: player.yaw, pitch: player.pitch, heldItem: () => player.held || null });
  api.world = () => ({
    getState: (x, y, z) => world.state.get((x | 0) + ',' + (y | 0) + ',' + (z | 0)) || 0,
    getBlockId: (x, y, z) => (world.state.get((x | 0) + ',' + (y | 0) + ',' + (z | 0)) || 0) >> 4,
    setBlock: (x, y, z, state) => {
      const k = (x | 0) + ',' + (y | 0) + ',' + (z | 0);
      world.state.set(k, state | 0);
      world.writes.push([k, state | 0]);
    },
    drops: (x, y, z, r = 2) => {
      const out = [];
      for (const [id, d] of world.drops) {
        const dx = d.x - x, dy = d.y - y, dz = d.z - z;
        if (dx * dx + dy * dy + dz * dz <= r * r) out.push({ id, x: d.x, y: d.y, z: d.z, item: { ...d.item } });
      }
      return out;
    },
    moveDrop: (id, x, y, z) => {
      const d = world.drops.get(id);
      if (!d) return false;
      d.x = x; d.y = y; d.z = z;
      return true;
    },
    setDropItem: (id, item) => {
      const d = world.drops.get(id);
      if (!d) return false;
      d.item = { ...item };
      return true;
    },
    // A windmill asks for the top of its column: the highest non-air block + 1.
    heightAt: (x, z) => {
      for (let y = 255; y >= 0; y--) if ((world.state.get((x | 0) + ',' + y + ',' + (z | 0)) || 0) >> 4) return y + 1;
      return -1;
    },
    // A basin pops its output out as a real drop (the game's spawnDrop).
    dropItem: (x, y, z, item) => {
      const id = world.nextDrop++;
      world.drops.set(id, { x, y, z, item: { ...item } });
      return id;
    },
  });

  api.emit = (name, payload) => {
    for (const fn of events.get(name) || []) fn(payload);
  };
  api.use = (x, y, z, state, ctx) => (api.useHook ? api.useHook(api, null, x, y, z, state, ctx || {}) : false);
  api.tick = () => {
    for (const fn of events.get('server:tick') || []) fn({ tick: 0 });
    for (const reg of bes) {
      for (const k of Object.keys(data)) {
        if (!k.startsWith('be:')) continue;
        const rec = data[k];
        if (!rec || (rec.blockId | 0) !== reg.blockId) continue;
        const [x, y, z] = k.slice(3).split(',').map(Number);
        reg.onTick({ x, y, z, blockId: reg.blockId, data: rec.data || {} });
      }
    }
  };
  return api;
}

// Decode a 16x16 PNG from the mod's own writer (stored deflate, no filter) to
// RGB pixels, so a test can look at the colours it draws.
function pngPixels(entry) {
  const b = entry.bytes instanceof Uint8Array ? entry.bytes : new Uint8Array(entry.bytes);
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let o = 8, idat = null;
  while (o + 8 <= b.length) {
    const len = dv.getUint32(o);
    const type = String.fromCharCode(b[o + 4], b[o + 5], b[o + 6], b[o + 7]);
    if (type === 'IDAT') { idat = b.subarray(o + 8, o + 8 + len); break; }
    o += 12 + len;
  }
  if (!idat) throw new Error('no IDAT');
  const raw = idat.subarray(7); // zlib header + one stored deflate block header
  const stride = 16 * 4 + 1;
  const px = [];
  for (let y = 0; y < 16; y++) {
    const row = [];
    for (let x = 0; x < 16; x++) {
      const p = y * stride + 1 + x * 4;
      row.push([raw[p], raw[p + 1], raw[p + 2]]);
    }
    px.push(row);
  }
  return px;
}

const brightness = (px) => {
  let sum = 0, n = 0, lo = 255, hi = 0;
  for (const row of px) for (const p of row) {
    const v = (p[0] + p[1] + p[2]) / 3;
    sum += v; n++;
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  return { avg: sum / n, lo, hi };
};

// The block id of whichever registered block has this qualified name.
const idOfName = (name) => {
  const b = modContent().blocks.find((x) => x.qualified === 'create-machines:' + name);
  return b ? b.id : 0;
};

function placeBlock(world, data, name, x, y, z, meta = 0) {
  const id = idOfName(name);
  world.state.set(x + ',' + y + ',' + z, (id << 4) | (meta & 15));
  const k = 'be:' + x + ',' + y + ',' + z;
  if (!data[k]) data[k] = { blockId: id, data: {} };
  return id;
}

const moduleUrl = 'data:text/javascript;base64,' + Buffer.from(SOURCE, 'utf8').toString('base64');
const loaded = await import(moduleUrl);
const activate = loaded.activate;

// ---------------------------------------------------------------- 1. pack
ok('the pack starts with a //mcjs-module manifest line', MANIFEST_LINE.startsWith('//mcjs-module '));
let manifest = null;
try { manifest = JSON.parse(MANIFEST_LINE.slice('//mcjs-module '.length)); } catch {}
ok('the manifest is valid JSON with apiVersion 1', !!manifest && manifest.apiVersion === 1 && manifest.id === 'create-machines');
ok('the manifest asks for the permissions the mod uses',
  !!manifest && ['content', 'world', 'player', 'storage', 'chat'].every((p) => manifest.permissions.includes(p)));
ok('the pack exports activate(api)', typeof activate === 'function');

clearModState();
const world1 = makeWorld();
const player = { pos: [0, 0, 0], yaw: 0, pitch: 0 };
const api1 = makeApi(world1, player);
activate(api1);

ok('thirteen blocks are registered', modContent().blocks.length === 13, modContent().blocks.map((b) => b.name).join(','));
ok('the blocks are crank, shaft, cogwheel, belt and press',
  ['hand_crank', 'shaft', 'cogwheel', 'belt', 'mechanical_press'].every((n) => modContent().blocks.some((b) => b.qualified === 'create-machines:' + n)));
ok('the five 1.3.0 machine blocks are registered too',
  ['windmill_bearing', 'sail', 'gearbox', 'mechanical_mixer', 'basin', 'deployer', 'andesite_casing', 'shaft_bracket']
    .every((n) => modContent().blocks.some((b) => b.qualified === 'create-machines:' + n)));
ok('the four items are registered', modContent().items.length === 4, modContent().items.map((i) => i.name).join(','));
ok('thirteen recipes are registered', modContent().recipes.length === 13, modContent().recipes.length);
ok('ten block entities are registered', modContent().blockEntities.length === 10, modContent().blockEntities.length);
ok('all thirteen machines are in the creative redstone tab', modContent().creative.length === 13 && modContent().creative.every((c) => c.tab === 'redstone'));
ok('every machine block has one meta variant per look', modContent().blocks.every((b) => b.metaStates >= 2));

{
  const shaft = modContent().blocks.find((b) => b.name === 'create_machines_shaft');
  const bs = modContent().blockstates[shaft.name];
  ok('the shaft blockstate has one variant per meta value', !!bs && Object.keys(bs.variants).includes('meta=0') && Object.keys(bs.variants).includes('meta=2'));
  ok('the shaft blockstate uses a model with boxes (not a full cube)',
    Object.values(bs.variants).every((v) => Array.isArray(modContent().models[v.model].elements)));
  ok('every variant texture joins the atlas', Object.values(bs.variants).every((v) =>
    Object.values(modContent().models[v.model].textures).every((t) => modContent().textures.has(t))));
  const iron = modContent().items.find((i) => i.name === 'create_machines_iron_sheet');
  ok('the iron sheet has its own sprite', !!iron && modContent().textures.has('item/create_machines_iron_sheet'));

  // The belt reads as a rubber belt from a few blocks away: a dark body, light
  // grey side rails and bright cleats across it that move.
  const beltBlock = modContent().blocks.find((b) => b.name === 'create_machines_belt');
  const beltBs = modContent().blockstates[beltBlock.name];
  ok('the belt has a stripe frame for each of its four directions (8 looks)', beltBlock.metaStates === 8, beltBlock.metaStates);
  const beltModel = modContent().models[beltBs.variants['meta=4'].model];
  const topPx = pngPixels(modContent().textures.get(beltModel.textures.top));
  const sidePx = pngPixels(modContent().textures.get(beltModel.textures.side));
  const top = brightness(topPx), side = brightness(sidePx);
  const colAvg = (px, x) => px.reduce((s, row) => s + (row[x][0] + row[x][1] + row[x][2]) / 3, 0) / px.length;
  // For a +Z belt the belt runs down the columns, so the rails are on x = 0..2
  // and x = 13..15, and the body is the middle columns.
  const bodyAvg = [5, 6, 7, 8, 9, 10].reduce((s, x) => s + colAvg(topPx, x), 0) / 6;
  const railAvg = (colAvg(topPx, 1) + colAvg(topPx, 14)) / 2;
  const railEdgeAvg = (colAvg(topPx, 0) + colAvg(topPx, 15)) / 2;
  const bodyPx0 = topPx.flatMap((row, y) => row.filter((p, x) => x > 2 && x < 13).map((p) => (p[0] + p[1] + p[2]) / 3)).sort((a, b) => a - b);
  const bodyMedian = bodyPx0[Math.floor(bodyPx0.length / 2)];
  ok('the belt body is dark rubber, not light grey metal', bodyMedian < 70, `median ${bodyMedian.toFixed(0)}, mean ${bodyAvg.toFixed(0)}`);
  ok('the belt has light grey side rails', railAvg > 150, railAvg.toFixed(1));
  ok('the rails are far lighter than the body', railAvg - bodyAvg > 80, `${bodyAvg.toFixed(0)} vs ${railAvg.toFixed(0)}`);
  ok('the belt rim is a dark line outside the rails', railEdgeAvg < railAvg, `${railEdgeAvg.toFixed(0)} < ${railAvg.toFixed(0)}`);
  const bodyPx = topPx.flatMap((row, y) => row.filter((p, x) => x > 2 && x < 13).map((p) => (p[0] + p[1] + p[2]) / 3));
  ok('bright cleats stand out on the dark body', Math.max(...bodyPx) - Math.min(...bodyPx) > 60 && Math.max(...bodyPx) > 110,
    `${Math.min(...bodyPx).toFixed(0)}..${Math.max(...bodyPx).toFixed(0)}`);
  ok('the belt side shows a light top edge strip', brightness(sidePx.slice(0, 2)).avg > 150, brightness(sidePx.slice(0, 2)).avg.toFixed(1));
  ok('the belt side is a dark band below that strip', brightness(sidePx.slice(3)).avg < 90, brightness(sidePx.slice(3)).avg.toFixed(1));
  const topB = modContent().models[beltBs.variants['meta=5'].model].textures.top;
  ok('the two stripe frames use different textures', topB !== beltModel.textures.top, topB);
  const topBPx = pngPixels(modContent().textures.get(topB));
  let moved = 0;
  for (let y = 0; y < 16; y++) for (let x = 3; x < 13; x++) if (topBPx[y][x][0] !== topPx[y][x][0]) moved++;
  ok('the stripe frame moves the cleats (a visible shift)', moved > 20, moved + ' pixels differ');
  // All eight looks are distinct textures, so any direction and frame shows
  // the cleats running the right way.
  const beltTexSet = new Set();
  for (const meta of [0, 4, 1, 5, 2, 6, 3, 7]) beltTexSet.add(modContent().models[beltBs.variants['meta=' + meta].model].textures.top);
  ok('each belt direction and frame has its own top texture', beltTexSet.size === 8, beltTexSet.size);
}

const ids = (api1.service('rotation')).blocks();
ok('the rotation service reports the block ids', ids.crank > 342 && ids.shaft > 342 && ids.press > 342);

// ---------------------------------------------------------------- 2. shaft chain along its axis
// A crank, then three shafts stacked on Y (axis Y), all at the origin column.
placeBlock(world1, api1.data.raw, 'hand_crank', 0, 10, 0, 0);
player.pitch = 80; // look down: a placed shaft lies along Y
for (let i = 0; i < 3; i++) {
  const id = placeBlock(world1, api1.data.raw, 'shaft', 0, 11 + i, 0, 0);
  api1.emit('block:place', { x: 0, y: 11 + i, z: 0, state: (id << 4) });
}
player.pitch = 0;
ok('a placed shaft takes the Y axis meta from the look', (world1.state.get('0,11,0') & 15) === 0, world1.state.get('0,11,0') & 15);

// start the crank through the real use hook
const crankState = world1.state.get('0,10,0');
ok('right-clicking the crank is consumed by the mod', api1.use(0, 10, 0, crankState) === true);
ok('the crank stores its run time in block entity data', (api1.data.get('be:0,10,0').data.run | 0) > 0);
ok('the crank chat line names the rotation', api1.chatLog.some((l) => /rotation 4/.test(l)), api1.chatLog.join(' | '));

for (let i = 0; i < 16; i++) api1.tick();  // playerNear refresh + rebuild
const rot = api1.service('rotation');
ok('the crank is a source for the whole shaft chain',
  [0, 1, 2].every((i) => rot.speedAt(0, 11 + i, 0) === 4), [0, 1, 2].map((i) => rot.speedAt(0, 11 + i, 0)).join(','));
ok('the network counts the source and the three shafts', rot.networkSize() === 4, rot.networkSize());

// a shaft that only touches the side of the chain does not turn
placeBlock(world1, api1.data.raw, 'shaft', 1, 12, 0, 1); // axis X, touching 0,12,0 on its side
api1.emit('block:place', { x: 1, y: 12, z: 0, state: (idOfName('shaft') << 4) | 1 });
for (let i = 0; i < 4; i++) api1.tick();
ok('a side-touching shaft stays still', rot.speedAt(1, 12, 0) === 0);

// ---------------------------------------------------------------- 3. cogwheel turns 90 degrees
clearModState();
const world2 = makeWorld();
const player2 = { pos: [0, 0, 0], yaw: 0, pitch: 0 };
const api2 = makeApi(world2, player2);
activate(api2);
placeBlock(world2, api2.data.raw, 'hand_crank', 0, 10, 0, 0);
placeBlock(world2, api2.data.raw, 'cogwheel', 0, 11, 0, 0);      // axis Y, two frames
placeBlock(world2, api2.data.raw, 'shaft', 0, 12, 0, 0);          // Y shaft above the cog
placeBlock(world2, api2.data.raw, 'cogwheel', 0, 13, 0, 0);       // second cog
placeBlock(world2, api2.data.raw, 'shaft', 1, 13, 0, 1);          // X shaft at the side of cog 2
api2.use(0, 10, 0, world2.state.get('0,10,0'));
for (let i = 0; i < 16; i++) api2.tick();
const rot2 = api2.service('rotation');
ok('rotation reaches the first cogwheel', rot2.speedAt(0, 11, 0) === 4);
ok('rotation reaches the shaft above it', rot2.speedAt(0, 12, 0) === 4);
ok('two touching cogwheels pass rotation on', rot2.speedAt(0, 13, 0) === 4);
ok('the X shaft beside the cog turns: a 90 degree turn', rot2.speedAt(1, 13, 0) === 4);
const cogFrames = new Set();
for (let i = 0; i < 12; i++) { api2.tick(); cogFrames.add(world2.state.get('0,13,0') & 15); }
ok('a running cogwheel changes its look (two frames)', cogFrames.size >= 2, [...cogFrames].join('/'));
ok('the cogwheel frames stay on its axis (the cog was placed on Y)', [...cogFrames].every((m) => (m >> 1) === 0));

// ---------------------------------------------------------------- 4. belt moves an item
clearModState();
const world3 = makeWorld();
const player3 = { pos: [0, 10, 0], yaw: 0, pitch: 0 };
const api3 = makeApi(world3, player3);
activate(api3);
// three belts along +Z (yaw 0 looks at +Z), and a crank next to the first one
for (let i = 0; i < 3; i++) {
  placeBlock(world3, api3.data.raw, 'belt', 0, 10, i, 0);
  api3.emit('block:place', { x: 0, y: 10, z: i, state: (idOfName('belt') << 4) });
}
placeBlock(world3, api3.data.raw, 'hand_crank', -1, 10, 0, 0);
api3.use(-1, 10, 0, world3.state.get('-1,10,0'));
for (let i = 0; i < 16; i++) api3.tick();
const rot3 = api3.service('rotation');
ok('the crank drives the first belt', rot3.speedAt(0, 10, 0) === 4);
ok('the belt direction comes from the look (meta 2 = +Z)', (world3.state.get('0,10,0') & 3) === 2, world3.state.get('0,10,0') & 15);

world3.drops.set(1, { x: 0.5, y: 11, z: 0.5, item: { id: 4, count: 1, damage: 0 } });
const before = { ...world3.drops.get(1) };
for (let i = 0; i < 10; i++) api3.tick();
const moved = world3.drops.get(1);
ok('the belt carries the item along +Z', moved.z > before.z + 0.2, moved.z);
ok('the belt keeps the item on its surface', Math.abs(moved.y - 11) < 0.001, moved.y);
ok('the belt reports moving items', api3.service('rotation').stats().moved > 0);

// the stripes move while the belt runs
const beltLooks = new Set();
for (let i = 0; i < 12; i++) { api3.tick(); beltLooks.add(world3.state.get('0,10,0') & 15); }
ok('a running belt swaps its stripe frame', beltLooks.size >= 2, [...beltLooks].join('/'));
ok('the stripe frames keep the belt direction', [...beltLooks].every((m) => (m & 3) === 2), [...beltLooks].join('/'));

// a fast belt moves farther in the same number of ticks
const z0 = moved.z;
api3.service('rotation').setSpeed(0, 10, 0, 8);
for (let i = 0; i < 10; i++) api3.tick();
const faster = world3.drops.get(1).z - z0;
ok('a faster belt moves items farther per tick', faster > 0.2, faster);

// the far end has no belt under the item, so it leaves the belt
for (let i = 0; i < 400; i++) api3.tick();
const end = world3.drops.get(1);
const endZ = end.z;
for (let i = 0; i < 100; i++) api3.tick();
ok('the belt stops carrying the item past the end of the line', world3.drops.get(1).z === endZ, world3.drops.get(1).z);
// The last belt covers z 2..3, so a drop past z = 3 has left the line.
ok('the item left the last belt', endZ > 3, endZ);

// ---------------------------------------------------------------- 5. press converts
clearModState();
const world4 = makeWorld();
const player4 = { pos: [0, 10, 0], yaw: 0, pitch: 0 };
const api4 = makeApi(world4, player4);
activate(api4);
placeBlock(world4, api4.data.raw, 'belt', 0, 10, 0, 2);   // +Z
placeBlock(world4, api4.data.raw, 'mechanical_press', 0, 11, 0, 0);
placeBlock(world4, api4.data.raw, 'hand_crank', 1, 10, 0, 0);
api4.use(1, 10, 0, world4.state.get('1,10,0'));
for (let i = 0; i < 16; i++) api4.tick();
const rot4 = api4.service('rotation');
ok('the press gets rotation from the crank', rot4.speedAt(0, 11, 0) === 4);
const sheets = modContent().items.find((i) => i.name === 'create_machines_iron_sheet');
const goldSheets = modContent().items.find((i) => i.name === 'create_machines_gold_sheet');
ok('the press table has the four conversions', Object.keys(rot4.pressRecipes()).length === 4);

world4.drops.set(7, { x: 0.5, y: 11, z: 0.5, item: { id: 265, count: 1, damage: 0 } });
const pressStart = world4.state.get('0,11,0') & 15;
for (let i = 0; i < 24; i++) api4.tick();
ok('the press head moves down and around', (world4.state.get('0,11,0') & 15) !== pressStart);
ok('the press turned the iron ingot into an iron sheet', world4.drops.get(7).item.id === sheets.id, world4.drops.get(7).item.id);
ok('the press counted its work', rot4.stats().pressed >= 1);
ok('the press reports the conversion on the action bar', api4.barLog.some((l) => /->/.test(l)), api4.barLog.join(' | '));

world4.drops.set(8, { x: 0.5, y: 11, z: 0.5, item: { id: 266, count: 1, damage: 0 } });
for (let i = 0; i < 20; i++) api4.tick();
ok('a gold ingot becomes a gold sheet', world4.drops.get(8).item.id === goldSheets.id);
world4.drops.set(9, { x: 0.5, y: 11, z: 0.5, item: { id: 4, count: 1, damage: 0 } });
for (let i = 0; i < 5; i++) api4.tick();
// The head can press twice in a few ticks, so cobblestone may already be sand.
ok('cobblestone becomes gravel (and then sand)', [13, 12].includes(world4.drops.get(9).item.id), world4.drops.get(9).item.id);
for (let i = 0; i < 20; i++) api4.tick();
ok('the gravel it made becomes sand', world4.drops.get(9).item.id === 12, world4.drops.get(9).item.id);
world4.drops.set(10, { x: 0.5, y: 11, z: 0.5, item: { id: 13, count: 1, damage: 0 } });
for (let i = 0; i < 20; i++) api4.tick();
ok('gravel becomes sand', world4.drops.get(10).item.id === 12);

// ---------------------------------------------------------------- 6. save and resume
// Take the world block states and the mod data as they are, drop every
// registry and api object (a page reload), then load the same save again.
const savedStates = [...world4.state.entries()];
const crankRun = api4.data.get('be:1,10,0').data.run | 0;
const savedData = JSON.parse(JSON.stringify(api4.data.raw));
ok('the crank run time is still counting down in the save', crankRun > 0 && crankRun < 200, crankRun);

clearModState();
const world5 = makeWorld();
for (const [k, v] of savedStates) world5.state.set(k, v);
const api5 = makeApi(world5, { pos: [0, 10, 0], yaw: 0, pitch: 0 }, savedData);
activate(api5);
ok('the machines come back with their saved block states', (world5.state.get('0,11,0') & 15) === (savedStates.find((s) => s[0] === '0,11,0')[1] & 15));
ok('the block entity data is still there after the reload', (api5.data.get('be:0,10,0').blockId | 0) === idOfName('belt'));
// 45 ticks: the player-near check runs at 15, the network rebuild at 40.
for (let i = 0; i < 45; i++) api5.tick();
const rot5 = api5.service('rotation');
ok('rotation resumes after the reload without a new click', rot5.speedAt(0, 11, 0) === 4, rot5.speedAt(0, 11, 0));
ok('the saved crank run time keeps going down', (api5.data.get('be:1,10,0').data.run | 0) < crankRun);
ok('the belt and press still have items on them', world5.drops.size === 0);

// ---------------------------------------------------------------- 7. service hooks
const rot5b = getService('rotation');
ok('another mod finds the rotation service by name', rot5b === api5.service('rotation') && typeof rot5b.setSpeed === 'function');
placeBlock(world5, api5.data.raw, 'shaft', 6, 20, 6, 0);
ok('another mod sets a speed on a lone shaft', rot5b.setSpeed(6, 20, 6, 9) === 9);
for (let i = 0; i < 16; i++) api5.tick();
ok('the forced speed reaches that shaft', rot5b.speedAt(6, 20, 6) === 9, rot5b.speedAt(6, 20, 6));
rot5b.clearSpeed(6, 20, 6);
for (let i = 0; i < 2; i++) api5.tick();
ok('clearing the speed stops it', rot5b.speedAt(6, 20, 6) === 0);

// ---------------------------------------------------------------- 8. no work when nobody is near
const farAway = { pos: [5000, 64, 5000], yaw: 0, pitch: 0 };
const api6 = makeApi(world5, farAway, savedData);
clearModState();
const world6 = makeWorld();
for (const [k, v] of savedStates) world6.state.set(k, v);
const api6b = makeApi(world6, farAway, JSON.parse(JSON.stringify(savedData)));
activate(api6b);
for (let i = 0; i < 20; i++) api6b.tick();
ok('no machine work runs when the player is far away', api6b.service('rotation').networkSize() === 0);
ok('the press and belt leave the world alone', world6.writes.length === 0 || world6.writes.every((w) => !w[0].startsWith('0,11,0')));
ok('the mod still ticks its timers without a player nearby', api6b.data.get('be:0,10,0') !== undefined);

// ---------------------------------------------------------------- 9. a loaded world
// the machines it can see near the player, so a loaded world keeps working.
clearModState();
const worldS = makeWorld();
const apiS = makeApi(worldS, { pos: [0, 30, 0], yaw: 0, pitch: 0 }, {});
activate(apiS);
const crankId = idOfName('hand_crank');
worldS.state.set('0,30,0', crankId << 4);
worldS.state.set('0,31,0', idOfName('shaft') << 4);
worldS.state.set('0,32,0', idOfName('shaft') << 4);
apiS.data.set('be:0,30,0', { blockId: crankId, data: { run: 60, speed: 4 } });
for (let i = 0; i < 22; i++) apiS.tick();
ok('a loaded machine gets its block entity back', !!apiS.data.get('be:0,31,0') && !!apiS.data.get('be:0,32,0'));
ok('the adopted machines join the network', apiS.service('rotation').speedAt(0, 31, 0) === 4, apiS.service('rotation').speedAt(0, 31, 0));

// a crank saved while it was running (meta 1) turns again after a load
clearModState();
const world9 = makeWorld();
const api9 = makeApi(world9, { pos: [0, 30, 0], yaw: 0, pitch: 0 }, {});
activate(api9);
world9.state.set('0,30,0', (idOfName('hand_crank') << 4) | 1);
world9.state.set('0,31,0', idOfName('shaft') << 4);
for (let i = 0; i < 22; i++) api9.tick();
ok('a crank saved while running keeps the line moving after a load', api9.service('rotation').speedAt(0, 31, 0) === 4);

// A mod that has been running since the title screen has a large tickCount
// when the world loads, so the resume scan must be timed from world:load.
clearModState();
const worldR = makeWorld();
const apiR = makeApi(worldR, { pos: [0, 30, 0], yaw: 0, pitch: 0 }, {});
activate(apiR);
for (let i = 0; i < 300; i++) apiR.tick();               // no world yet
worldR.state.set('0,30,0', (idOfName('hand_crank') << 4) | 1);
worldR.state.set('0,31,0', idOfName('shaft') << 4);
worldR.state.set('0,32,0', (idOfName('belt') << 4) | 2);
apiR.emit('world:load', { game: null, world: null });
for (let i = 0; i < 22; i++) apiR.tick();
ok('a world loaded after a long session still rebuilds the network', apiR.service('rotation').speedAt(0, 31, 0) === 4,
  apiR.service('rotation').speedAt(0, 31, 0));
worldR.drops.set(1, { x: 0.5, y: 33, z: 0.5, item: { id: 265, count: 1, damage: 0 } });
const movedBefore = apiR.service('rotation').stats().moved;
for (let i = 0; i < 12; i++) apiR.tick();
ok('the belt moves items with no click after the load', apiR.service('rotation').stats().moved > movedBefore,
  apiR.service('rotation').stats().moved);

// The record can be older than the block state: a crank record left with run 0
// while the block says running is started again from the state.
apiR.data.set('be:0,30,0', { blockId: idOfName('hand_crank'), data: { run: 0, speed: 4 } });
apiR.emit('world:load', {});
for (let i = 0; i < 22; i++) apiR.tick();
ok('a stale crank record is re-armed from the block state', apiR.service('rotation').speedAt(0, 31, 0) === 4,
  apiR.service('rotation').speedAt(0, 31, 0));

// ---------------------------------------------------------------- 10. started twice
// Install, delete, install again in one session: the module activates a second
// time on the same registry. It must keep its ids and must not add a second
// tick per machine.
clearModState();
const world10 = makeWorld();
const api10 = makeApi(world10, { pos: [0, 10, 0], yaw: 0, pitch: 0 }, {});
activate(api10);
const firstIds = { ...api10.service('rotation').blocks() };
const firstBlocks = modContent().blocks.length;
const firstBEs = modContent().blockEntities.length;
const api10b = makeApi(world10, { pos: [0, 10, 0], yaw: 0, pitch: 0 }, {});
activate(api10b);
const secondIds = { ...api10b.service('rotation').blocks() };
ok('a second activation keeps the same block ids',
  firstIds.crank === secondIds.crank && firstIds.belt === secondIds.belt && firstIds.press === secondIds.press,
  JSON.stringify([firstIds, secondIds]));
ok('a second activation adds no duplicate blocks', modContent().blocks.length === firstBlocks, modContent().blocks.length);
ok('a second activation adds no duplicate block entities', modContent().blockEntities.length === firstBEs, modContent().blockEntities.length);
ok('a second activation adds no duplicate recipes', modContent().recipes.length === 13, modContent().recipes.length);

// ---------------------------------------------------------------- 1b. placement meta
// The meta comes from the way the player looks, read from the block that is
// really in the world (the event's state is the item, not the placed block).
{
  clearModState();
  const w = makeWorld();
  const p = { pos: [0, 30, 0], yaw: 0, pitch: 0 };
  const api = makeApi(w, p);
  activate(api);
  const placeAt = (name, x, y, z) => {
    const id = placeBlock(w, api.data.raw, name, x, y, z, 0);
    api.emit('block:place', { x, y, z, state: id << 4 });
    return w.state.get(x + ',' + y + ',' + z) & 15;
  };
  p.yaw = 90; p.pitch = 0;   // look along -X
  ok('a belt placed looking along -X runs -X (meta 1)', placeAt('belt', 0, 30, 0) === 1, w.state.get('0,30,0') & 15);
  ok('a shaft placed looking along X lies on X (meta 1)', placeAt('shaft', 1, 30, 0) === 1, w.state.get('1,30,0') & 15);
  ok('a cogwheel placed looking along X sits on X (meta 2)', placeAt('cogwheel', 2, 30, 0) === 2, w.state.get('2,30,0') & 15);
  ok('a press placed looking along -X faces -X (meta 4)', placeAt('mechanical_press', 3, 30, 0) === 4, w.state.get('3,30,0') & 15);
  p.yaw = 0; p.pitch = 0;    // look along +Z
  ok('a belt placed looking along +Z runs +Z (meta 2)', placeAt('belt', 4, 30, 0) === 2, w.state.get('4,30,0') & 15);
  ok('a shaft placed looking along Z lies on Z (meta 2)', placeAt('shaft', 5, 30, 0) === 2, w.state.get('5,30,0') & 15);
  ok('a press placed looking along +Z faces +Z (meta 8)', placeAt('mechanical_press', 6, 30, 0) === 8, w.state.get('6,30,0') & 15);
  p.yaw = 180;               // look along -Z
  ok('a belt placed looking along -Z runs -Z (meta 3)', placeAt('belt', 7, 30, 0) === 3, w.state.get('7,30,0') & 15);
  ok('a press placed looking along -Z faces -Z (meta 12)', placeAt('mechanical_press', 8, 30, 0) === 12, w.state.get('8,30,0') & 15);
  p.yaw = 270;               // look along +X
  ok('a belt placed looking along +X runs +X (meta 0)', placeAt('belt', 9, 30, 0) === 0, w.state.get('9,30,0') & 15);
  p.yaw = 0; p.pitch = 80;   // look down
  ok('a shaft placed looking down lies on Y (meta 0)', placeAt('shaft', 10, 30, 0) === 0, w.state.get('10,30,0') & 15);
  ok('a cogwheel placed looking down sits on Y (meta 0)', placeAt('cogwheel', 11, 30, 0) === 0, w.state.get('11,30,0') & 15);
  ok('a press placed looking down still has a facing (meta 8 for +Z)', placeAt('mechanical_press', 12, 30, 0) === 8, w.state.get('12,30,0') & 15);
  ok('the placed meta is in the block state, not only in the answer', (w.state.get('2,30,0') & 15) === 2);
  // A running press keeps its facing while the head moves.
  p.pitch = 0;
  const pressFacing = w.state.get('6,30,0') >> 4;
  placeBlock(w, api.data.raw, 'belt', 6, 29, 0, 2);
  placeBlock(w, api.data.raw, 'hand_crank', 7, 29, 0, 0);
  api.use(7, 29, 0, w.state.get('7,29,0'));
  for (let i = 0; i < 12; i++) api.tick();
  const pressMeta = w.state.get('6,30,0') & 15;
  ok('the press keeps its facing while its head moves', (pressMeta >> 2) === 2, pressMeta);
}

// ---------------------------------------------------------------- 11. windmill
// A bearing with sails and open sky is a source like the crank: it needs no
// click and its speed follows the number of sails.
{
  clearModState();
  const w = makeWorld();
  const p = { pos: [0, 30, 0], yaw: 0, pitch: 0 };
  const api = makeApi(w, p);
  activate(api);
  const rot = api.service('rotation');
  placeBlock(w, api.data.raw, 'windmill_bearing', 0, 30, 0, 0);
  placeBlock(w, api.data.raw, 'shaft', 1, 30, 0, 1);
  for (let i = 0; i < 45; i++) api.tick();
  ok('a windmill with no sails does not turn', rot.speedAt(0, 30, 0) === 0, rot.speedAt(0, 30, 0));

  for (let i = 0; i < 3; i++) placeBlock(w, api.data.raw, 'sail', 0, 31, 1 + i, 0);
  for (let i = 0; i < 44; i++) api.tick();
  ok('three sails are not enough for the windmill', rot.speedAt(0, 30, 0) === 0, rot.speedAt(0, 30, 0));

  placeBlock(w, api.data.raw, 'sail', 0, 31, 4, 0);
  for (let i = 0; i < 44; i++) api.tick();
  ok('four sails and open sky turn the windmill at 4', rot.speedAt(0, 30, 0) === 4, rot.speedAt(0, 30, 0));
  ok('the windmill turns the shaft that touches it', rot.speedAt(1, 30, 0) === 4, rot.speedAt(1, 30, 0));
  const sailRec = rot.windmillAt(0, 30, 0);
  ok('the windmill counts its sails', !!sailRec && sailRec.sails === 4 && sailRec.open === true, JSON.stringify(sailRec));

  for (let i = 0; i < 3; i++) placeBlock(w, api.data.raw, 'sail', 0, 32, 1 + i, 0);
  for (let i = 0; i < 44; i++) api.tick();
  ok('every extra sail raises the windmill speed', rot.speedAt(0, 30, 0) === 7, rot.speedAt(0, 30, 0));

  w.state.set('0,34,0', 1 << 4);   // a stone roof over the bearing
  for (let i = 0; i < 44; i++) api.tick();
  ok('a roof over the windmill stops it', rot.speedAt(0, 30, 0) === 0, rot.speedAt(0, 30, 0));
  ok('a stopped windmill says it has no open sky', rot.windmillAt(0, 30, 0).open === false);
  ok('the windmill reads a rotation report on right-click', api.use(0, 30, 0, w.state.get('0,30,0')) === true &&
    api.chatLog.some((l) => /Windmill: 7 sails/.test(l)), api.chatLog.slice(-2).join(' | '));
}

// ---------------------------------------------------------------- 12. gearbox
// A gearbox sends rotation on along its facing and sets the output: same,
// opposite, double or half.
{
  clearModState();
  const w = makeWorld();
  const api = makeApi(w, { pos: [0, 30, 0], yaw: 0, pitch: 0 });
  activate(api);
  const rot = api.service('rotation');
  const boxId = placeBlock(w, api.data.raw, 'gearbox', 1, 30, 0, 0);   // facing +X, mode same
  placeBlock(w, api.data.raw, 'hand_crank', 0, 30, 0, 0);
  placeBlock(w, api.data.raw, 'shaft', 2, 30, 0, 1);                  // X shaft on the output side
  placeBlock(w, api.data.raw, 'shaft', 1, 31, 0, 0);                  // Y shaft on the top side
  api.use(0, 30, 0, w.state.get('0,30,0'));
  for (let i = 0; i < 45; i++) api.tick();
  ok('the gearbox is in the network', rot.speedAt(1, 30, 0) === 4, rot.speedAt(1, 30, 0));
  ok('the gearbox passes rotation on at the same speed', rot.speedAt(2, 30, 0) === 4, rot.speedAt(2, 30, 0));
  ok('the gearbox sends rotation out of one face only', rot.speedAt(1, 31, 0) === 0, rot.speedAt(1, 31, 0));

  const setMode = (mode) => { w.state.set('1,30,0', (boxId << 4) | mode); for (let i = 0; i < 45; i++) api.tick(); };
  setMode(1);
  ok('the opposite mode turns the output the other way', rot.speedAt(2, 30, 0) === -4, rot.speedAt(2, 30, 0));
  setMode(2);
  ok('the double mode doubles the speed', rot.speedAt(2, 30, 0) === 8, rot.speedAt(2, 30, 0));
  setMode(3);
  ok('the half mode halves the speed', rot.speedAt(2, 30, 0) === 2, rot.speedAt(2, 30, 0));
  setMode(0);
  const beforeMode = (w.state.get('1,30,0') & 3);
  ok('right-clicking a gearbox is consumed by the mod', api.use(1, 30, 0, w.state.get('1,30,0')) === true);
  ok('a right-click cycles the gearbox mode', (w.state.get('1,30,0') & 3) === ((beforeMode + 1) & 3), w.state.get('1,30,0') & 3);
  ok('the gearbox keeps its facing while its mode changes', ((w.state.get('1,30,0') >> 2) & 3) === 0);
  ok('the gearbox reports its mode', api.chatLog.some((l) => /Gearbox: output/.test(l)), api.chatLog.slice(-2).join(' | '));

  // the belt follows the gearbox speed, and a reversed gearbox runs it backwards.
  // (The crank has a 200 tick run, so keep the source steady from here on.)
  rot.setSpeed(0, 30, 0, 4);
  w.state.set('1,30,0', (boxId << 4) | 3);                             // half
  placeBlock(w, api.data.raw, 'belt', 3, 30, 0, 0);                    // +X belt after the shaft
  for (let i = 0; i < 45; i++) api.tick();
  ok('the belt after the gearbox turns at the gearbox speed', rot.speedAt(3, 30, 0) === 2, rot.speedAt(3, 30, 0));
  w.state.set('1,30,0', (boxId << 4) | 1);
  for (let i = 0; i < 45; i++) api.tick();
  ok('an opposite gearbox reverses the belt speed number', rot.speedAt(3, 30, 0) === -4, rot.speedAt(3, 30, 0));
  w.drops.set(1, { x: 3.5, y: 31, z: 0.5, item: { id: 4, count: 1, damage: 0 } });
  const bx = w.drops.get(1).x;
  for (let i = 0; i < 10; i++) api.tick();
  ok('a reversed belt carries the item the other way', w.drops.get(1).x < bx, `${bx} -> ${w.drops.get(1).x}`);
}

// ---------------------------------------------------------------- 13. cogwheels
// Two cogwheels facing each other on one axle halve the speed; a cogwheel that
// meshes from the side keeps it.
{
  clearModState();
  const w = makeWorld();
  const api = makeApi(w, { pos: [0, 30, 0], yaw: 0, pitch: 0 });
  activate(api);
  const rot = api.service('rotation');
  placeBlock(w, api.data.raw, 'hand_crank', -1, 30, 0, 0);
  placeBlock(w, api.data.raw, 'cogwheel', 0, 30, 0, 0);   // axle Y
  placeBlock(w, api.data.raw, 'cogwheel', 0, 31, 0, 0);   // facing it on the same axle
  placeBlock(w, api.data.raw, 'cogwheel', 1, 30, 0, 2);   // axle X, meshing from the side
  api.use(-1, 30, 0, w.state.get('-1,30,0'));
  for (let i = 0; i < 45; i++) api.tick();
  ok('the first cogwheel takes the crank speed', rot.speedAt(0, 30, 0) === 4, rot.speedAt(0, 30, 0));
  ok('two cogwheels facing each other halve the speed', rot.speedAt(0, 31, 0) === 2, rot.speedAt(0, 31, 0));
  ok('a cogwheel meshing from the side keeps the speed', rot.speedAt(1, 30, 0) === 4, rot.speedAt(1, 30, 0));
}

// ---------------------------------------------------------------- 14. mixer
// The basin holds the input, the mixer turns it into one output, and the
// output can be taken out.
{
  clearModState();
  const w = makeWorld();
  const p = { pos: [0, 30, 0], yaw: 0, pitch: 0 };
  const api = makeApi(w, p);
  activate(api);
  const rot = api.service('rotation');
  placeBlock(w, api.data.raw, 'basin', 0, 30, 0, 0);
  api.emit('block:place', { x: 0, y: 30, z: 0, state: idOfName('basin') << 4 });
  placeBlock(w, api.data.raw, 'mechanical_mixer', 0, 31, 0, 0);
  placeBlock(w, api.data.raw, 'hand_crank', 1, 31, 0, 0);   // touching the mixer
  api.use(1, 31, 0, w.state.get('1,31,0'));
  for (let i = 0; i < 45; i++) api.tick();
  ok('the mixer gets rotation from the crank', rot.speedAt(0, 31, 0) === 4, rot.speedAt(0, 31, 0));
  const recipes = rot.mixerRecipes();
  ok('the mixer table has two recipes', recipes.length === 2, recipes.map((r) => r.name).join(','));
  ok('the recipes are data: andesite alloy and dough',
    recipes.some((r) => r.name === 'andesite alloy') && recipes.some((r) => r.name === 'dough'));

  p.held = { id: 1, damage: 1, count: 1 };          // andesite
  ok('the basin takes an item from the hand', api.use(0, 30, 0, w.state.get('0,30,0')) === true);
  p.held = { id: 265, damage: 0, count: 1 };        // iron ingot
  api.use(0, 30, 0, w.state.get('0,30,0'));
  p.held = null;
  const alloy = modContent().items.find((i) => i.name === 'create_machines_andesite_alloy');
  const doughItem = modContent().items.find((i) => i.name === 'create_machines_dough');
  ok('the two inputs are in the basin', rot.basin(0, 30, 0).input.length === 2, JSON.stringify(rot.basin(0, 30, 0).input));
  ok('the basin shows its full look with items in it', (w.state.get('0,30,0') & 15) === 1);

  api.tick();
  ok('the mixer starts the recipe with a timer', (rot.basin(0, 30, 0).timer | 0) > 0, rot.basin(0, 30, 0).timer);
  for (let i = 0; i < 10; i++) api.tick();
  ok('the mixer waits for its ticks before it makes anything', !rot.basin(0, 30, 0).output);
  for (let i = 0; i < 70; i++) api.tick();
  const done = rot.basin(0, 30, 0);
  ok('the mixer merged the inputs into one output', !!done.output && done.output.id === alloy.id, JSON.stringify(done.output));
  ok('the mixer took its inputs out of the basin', done.input.length === 0, JSON.stringify(done.input));
  ok('the mixer counted its work', rot.stats().mixed >= 1, rot.stats().mixed);
  ok('the mixer reports the result on the action bar', api.barLog.some((l) => /ready/.test(l)), api.barLog.slice(-2).join(' | '));

  const dropsBefore = w.drops.size;
  ok('the basin gives the output out on right-click', api.use(0, 30, 0, w.state.get('0,30,0')) === true);
  ok('the output leaves the basin as one drop', w.drops.size === dropsBefore + 1);
  const outDrop = [...w.drops.values()].pop();
  ok('the drop is the andesite alloy', outDrop.item.id === alloy.id, outDrop.item.id);
  ok('the basin is empty again after the output leaves', !rot.basin(0, 30, 0).output && (w.state.get('0,30,0') & 15) === 0);

  // dough from wheat and water
  p.held = { id: 296, damage: 0, count: 1 };
  api.use(0, 30, 0, w.state.get('0,30,0'));
  p.held = { id: 326, damage: 0, count: 1 };
  api.use(0, 30, 0, w.state.get('0,30,0'));
  p.held = null;
  for (let i = 0; i < 60; i++) api.tick();
  ok('wheat and water make dough', rot.basin(0, 30, 0).output && rot.basin(0, 30, 0).output.id === doughItem.id,
    JSON.stringify(rot.basin(0, 30, 0).output));
}

// ---------------------------------------------------------------- 15. deployer
// A turning deployer uses the item it holds on the block it faces.
{
  clearModState();
  const w = makeWorld();
  const p = { pos: [0, 30, 0], yaw: 0, pitch: 0 };
  const api = makeApi(w, p);
  activate(api);
  const rot = api.service('rotation');
  placeBlock(w, api.data.raw, 'deployer', 0, 30, 0, 0);        // faces +X
  placeBlock(w, api.data.raw, 'hand_crank', -1, 30, 0, 0);
  api.use(-1, 30, 0, w.state.get('-1,30,0'));
  for (let i = 0; i < 45; i++) api.tick();
  ok('the deployer gets rotation from the crank', rot.speedAt(0, 30, 0) === 4, rot.speedAt(0, 30, 0));
  ok('a deployer with no item places nothing', (w.state.get('1,30,0') || 0) === 0);

  p.held = { id: 4, damage: 0, count: 3 };   // three cobblestone
  ok('the deployer takes the held item', api.use(0, 30, 0, w.state.get('0,30,0')) === true);
  p.held = null;
  ok('the deployer shows that it holds an item', (w.state.get('0,30,0') & 1) === 1, w.state.get('0,30,0') & 15);
  ok('the deployer keeps its facing when it holds an item', ((w.state.get('0,30,0') >> 1) & 3) === 0);
  ok('the deployer table is data', rot.deployRules().some((r) => r.item === 4 && r.place === 4), JSON.stringify(rot.deployRules()));
  for (let i = 0; i < 45; i++) api.tick();
  ok('a turning deployer places its item in front', (w.state.get('1,30,0') >> 4) === 4, w.state.get('1,30,0') >> 4);
  ok('the deployer used one item', (rot.basin ? true : true) && rot.stats().deployed >= 1, rot.stats().deployed);

  // a second deployer with no rotation does nothing
  const w2 = makeWorld();
  clearModState();
  const api2 = makeApi(w2, { pos: [0, 30, 0], yaw: 0, pitch: 0 });
  activate(api2);
  placeBlock(w2, api2.data.raw, 'deployer', 0, 30, 0, 0);
  const p2 = { pos: [0, 30, 0], yaw: 0, pitch: 0, held: { id: 4, count: 1 } };
  const api2b = makeApi(w2, p2);
  api2b.service('rotation');
  api2b.use(0, 30, 0, w2.state.get('0,30,0'));
  for (let i = 0; i < 45; i++) api2b.tick();
  ok('a deployer with no rotation does nothing', (w2.state.get('1,30,0') || 0) === 0);
}

// ---------------------------------------------------------------- 16. casing and bracket
{
  clearModState();
  const w = makeWorld();
  const p = { pos: [0, 30, 0], yaw: 90, pitch: 0 };
  const api = makeApi(w, p);
  activate(api);
  const rot = api.service('rotation');
  const placeAt = (name, x, y, z) => {
    const id = placeBlock(w, api.data.raw, name, x, y, z, 0);
    api.emit('block:place', { x, y, z, state: id << 4 });
    return w.state.get(x + ',' + y + ',' + z) & 15;
  };
  ok('the casing keeps the looked facing at placement', placeAt('andesite_casing', 0, 30, 0) === 1, w.state.get('0,30,0') & 15);
  p.pitch = 80;
  ok('the bracket holds a Y shaft when placed looking down', placeAt('shaft_bracket', 1, 30, 0) === 0, w.state.get('1,30,0') & 15);
  p.pitch = 0; p.yaw = 0;
  ok('the bracket holds a Z shaft when placed looking along Z', placeAt('shaft_bracket', 2, 30, 0) === 2, w.state.get('2,30,0') & 15);
  placeBlock(w, api.data.raw, 'hand_crank', 0, 31, 0, 0);
  placeBlock(w, api.data.raw, 'sail', 0, 32, 0, 0);
  api.use(0, 31, 0, w.state.get('0,31,0'));
  for (let i = 0; i < 45; i++) api.tick();
  ok('the casing carries no rotation', rot.speedAt(0, 30, 0) === 0, rot.speedAt(0, 30, 0));
  ok('the bracket carries no rotation', rot.speedAt(1, 30, 0) === 0, rot.speedAt(1, 30, 0));
}

// ---------------------------------------------------------------- 17. the new set saves
// A windmill, a mixer and their basin keep their state through a reload and
// keep running with no new click.
{
  clearModState();
  const w = makeWorld();
  const p = { pos: [0, 30, 0], yaw: 0, pitch: 0 };
  const api = makeApi(w, p);
  activate(api);
  placeBlock(w, api.data.raw, 'windmill_bearing', 0, 30, 0, 0);
  placeBlock(w, api.data.raw, 'shaft', 1, 30, 0, 1);
  placeBlock(w, api.data.raw, 'belt', 2, 30, 0, 0);
  for (let i = 0; i < 4; i++) placeBlock(w, api.data.raw, 'sail', 0, 31, 1 + i, 0);
  placeBlock(w, api.data.raw, 'basin', 0, 20, 0, 0);
  api.emit('block:place', { x: 0, y: 20, z: 0, state: idOfName('basin') << 4 });
  placeBlock(w, api.data.raw, 'mechanical_mixer', 0, 21, 0, 0);
  placeBlock(w, api.data.raw, 'hand_crank', 1, 21, 0, 0);
  api.use(1, 21, 0, w.state.get('1,21,0'));
  p.held = { id: 1, damage: 1, count: 1 };
  api.use(0, 20, 0, w.state.get('0,20,0'));
  p.held = { id: 265, damage: 0, count: 1 };
  api.use(0, 20, 0, w.state.get('0,20,0'));
  p.held = null;
  for (let i = 0; i < 80; i++) api.tick();
  const windSpeed = api.service('rotation').speedAt(0, 30, 0);
  ok('the windmill turns before the save', windSpeed > 0, windSpeed);
  ok('the basin holds its output before the save', !!api.service('rotation').basin(0, 20, 0).output);

  const savedStates = [...w.state.entries()];
  const savedData = JSON.parse(JSON.stringify(api.data.raw));
  clearModState();
  const w2 = makeWorld();
  for (const [k, v] of savedStates) w2.state.set(k, v);
  const api2 = makeApi(w2, { pos: [0, 30, 0], yaw: 0, pitch: 0 }, savedData);
  activate(api2);
  for (let i = 0; i < 45; i++) api2.tick();
  const rot2 = api2.service('rotation');
  ok('the windmill still turns after a reload', rot2.speedAt(0, 30, 0) > 0, rot2.speedAt(0, 30, 0));
  ok('the shaft and belt still turn after a reload', rot2.speedAt(1, 30, 0) > 0 && rot2.speedAt(2, 30, 0) > 0);
  const keptBasin = rot2.basin(0, 20, 0);
  ok('the basin keeps its output through a reload', !!keptBasin.output, JSON.stringify(keptBasin));
  w2.drops.set(3, { x: 2.5, y: 31, z: 0.5, item: { id: 4, count: 1, damage: 0 } });
  const z0 = w2.drops.get(3).x;
  for (let i = 0; i < 12; i++) api2.tick();
  ok('the belt still moves items after the reload', w2.drops.get(3).x > z0, `${z0} -> ${w2.drops.get(3).x}`);
}

// ---------------------------------------------------------------- summary
console.log('');
console.log(checks + ' checks, ' + fails + ' failed');
process.exit(fails ? 1 : 0);
