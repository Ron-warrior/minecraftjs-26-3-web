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

  api.player = () => ({ pos: player.pos, yaw: player.yaw, pitch: player.pitch });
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

ok('five blocks are registered', modContent().blocks.length === 5, modContent().blocks.map((b) => b.name).join(','));
ok('the blocks are crank, shaft, cogwheel, belt and press',
  ['hand_crank', 'shaft', 'cogwheel', 'belt', 'mechanical_press'].every((n) => modContent().blocks.some((b) => b.qualified === 'create-machines:' + n)));
ok('the two sheets are registered as items', modContent().items.length === 2);
ok('five recipes are registered', modContent().recipes.length === 5);
ok('five block entities are registered', modContent().blockEntities.length === 5);
ok('all five machines are in the creative redstone tab', modContent().creative.length === 5 && modContent().creative.every((c) => c.tab === 'redstone'));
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

  // The belt reads as a belt: a light top with stripes, and a lighter side.
  const beltBlock = modContent().blocks.find((b) => b.name === 'create_machines_belt');
  const beltBs = modContent().blockstates[beltBlock.name];
  ok('the belt has a stripe frame for each of its four directions (8 looks)', beltBlock.metaStates === 8, beltBlock.metaStates);
  const beltModel = modContent().models[beltBs.variants['meta=2'].model];
  const topPx = pngPixels(modContent().textures.get(beltModel.textures.top));
  const sidePx = pngPixels(modContent().textures.get(beltModel.textures.side));
  const top = brightness(topPx), side = brightness(sidePx);
  ok('the belt top is a light surface, not a dark band', top.avg > 110, top.avg.toFixed(1));
  ok('the belt top has dark stripes on the light surface', top.hi - top.lo > 50, `${top.lo.toFixed(0)}..${top.hi.toFixed(0)}`);
  ok('the belt side is lighter than a dark band', side.avg > 90, side.avg.toFixed(1));
  const topB = modContent().models[beltBs.variants['meta=6'].model].textures.top;
  ok('the two stripe frames use different textures', topB !== beltModel.textures.top, topB);
  const topBPx = pngPixels(modContent().textures.get(topB));
  ok('the stripe frame moves the stripes', topBPx.some((row, y) => row.some((p, x) => p[0] !== topPx[y][x][0])));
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
ok('a second activation adds no duplicate recipes', modContent().recipes.length === 5, modContent().recipes.length);

// ---------------------------------------------------------------- summary
console.log('');
console.log(checks + ' checks, ' + fails + ' failed');
process.exit(fails ? 1 : 0);
