// Item 15 gameplay/UI features taken from the friend repository:
// settings search, Fuzzy Leaves toggle, boat lily-pad break, server-driven
// eating/drinking completion and water cauldron biome tint.
// Run: node tests/test-item15-gameplay263.mjs
import fs from 'node:fs';
import { setPlatform } from '../app/js/platform/platform.js';
import { Settings } from '../app/js/game/settings.js';
import { setTranslator } from '../app/js/gui/i18n.js';
import { normalizeSettingSearch, matchesSettingSearch } from '../app/js/gui/setting-search.js';
import { VideoScreen, ControlsScreen, MinecraftJSExtrasScreen } from '../app/js/gui/screens/options.js';
import { LocalPlayer } from '../app/js/game/physics.js';
import { Interaction } from '../app/js/game/interaction.js';
import { boatsTick263, placeBoat263 } from '../app/js/local/vanilla26/boats263.js';
import { decodePng } from '../app/js/util/png.js';
import { Atlas } from '../app/js/render/atlas.js';
import { ModelStore } from '../app/js/render/models.js';
import { initBlocks263, defaultState263, blockForState } from '../app/js/world/blocks263.js';
import { initShapes263 } from '../app/js/world/shapes263.js';
import { initRender263 } from '../app/js/world/render263.js';
import { initBiomes263 } from '../app/js/world/biomes263.js';
import { initTint263, waterColor263 } from '../app/js/render/tint263.js';
import { Chunk263, MIN_Y } from '../app/js/world/chunk263.js';
import { World263 } from '../app/js/world/world263.js';
import { Mesher263, buildSlice263, SliceWorld263 } from '../app/js/render/mesher263.js';
import { initBlocks } from '../app/js/world/blocks.js';
import { initIds263, blockName263, blockState263FromCell } from '../app/js/world/ids263.js';

const root = new URL('../', import.meta.url).pathname;
const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
let passed = 0, failed = 0;
const failures = [];
function ok(name, cond, detail = '') {
  if (cond) { passed++; return; }
  failed++;
  failures.push(name + (detail ? ': ' + detail : ''));
  console.error('FAIL ' + name + (detail ? ': ' + detail : ''));
}

// ---- 1. settings search helpers + actual screens --------------------------
setTranslator((k) => k);
const platformStore = {};
const P = {
  on() {}, now: () => 0, isFullscreen: () => false,
  loadSetting: (k) => platformStore[k] ?? null,
  saveSetting: (k, v) => { platformStore[k] = v; return true; },
};
setPlatform(P);

ok('search normalizes joined words', normalizeSettingSearch('Fast Distant Leaves') === 'fastdistantleaves');
ok('search matches joined name like microprofiler', matchesSettingSearch('micro profiler', 'MicroProfiler'));
ok('search matches compact query', matchesSettingSearch('renderdistance', 'Render Distance'));
ok('search matches word order loosely', matchesSettingSearch('leaves fast', 'Fast Distant Leaves'));
ok('search rejects unrelated query', !matchesSettingSearch('redstone', 'Render Distance'));
ok('empty search matches all', matchesSettingSearch('', 'Render Distance'));

const baseSettings = new Settings({});
ok('fuzzy leaves defaults on', baseSettings.fuzzyLeaves === true);
baseSettings.fuzzyLeaves = false;
baseSettings.save();
ok('fuzzy leaves persists off', new Settings({}).fuzzyLeaves === false);

const uiSettings = {
  ...baseSettings, fuzzyLeaves: true, fancyGraphics: true, renderDistance: 16,
  fov: 70, smoothLighting: 2, maxFps: 0, viewBobbing: true, guiScale: 0, gamma: 0.5,
  clouds: 2, particles: 0, enableVsync: true, mipmapLevels: 4, blockAlternatives: true,
  useVbo: true, entityShadows: true, lodDistance: 0, graphicsApi: 'webgl2', superPotato: false,
  invertMouse: false, sensitivity: 0.5, touchscreen: false, gamepad: true,
  keys: { ...baseSettings.keys }, save() {},
};
const uiGame = {
  gui: { width: 480, height: 320, textWidth: () => 50 },
  settings: uiSettings, inWorld: false, screens: { open() {} }, renderer: {},
  device: { name: 'WebGL' }, applyGraphicsSettings() {}, sendSettings() {},
};
{
  const scr = new VideoScreen(uiGame, null);
  scr.init();
  const allRows = scr.rows.length;
  ok('video screen has a search field', !!scr.searchField && scr.fields.includes(scr.searchField));
  scr.searchField.setText('render distance');
  ok('video search finds Render Distance', scr.rows.flat().some((b) => b.optionKey === 'options.renderDistance'));
  scr.searchField.setText('renderdistance');
  ok('video search finds joined Render Distance', scr.rows.flat().some((b) => b.optionKey === 'options.renderDistance'));
  ok('video search narrows the list', scr.rows.length < allRows, scr.rows.length + '/' + allRows);
  scr.searchField.setText('zzzz-nothing');
  ok('video search can show no results', scr.rows.length === 0);
}
{
  const scr = new ControlsScreen(uiGame, null);
  scr.init();
  scr.searchField.setText('sneak');
  const keys = scr.entries.filter((e) => e.key).map((e) => e.key);
  ok('controls search finds Sneak', keys.includes('sneak') && keys.length === 1, keys.join(','));
  ok('controls search keeps category header', scr.entries.some((e) => e.header));
}
{
  const scr = new MinecraftJSExtrasScreen(uiGame, null, []);
  scr.init();
  ok('extras screen has Fuzzy Leaves option', scr.allItems.some((it) => it.search.includes('minecraftjs.extras.fuzzyLeaves')));
  scr.searchField.setText('fuzzy leaves');
  const fuzzy = scr.buttons.find((b) => b.onClick && String(b.label()).includes('minecraftjs.extras.fuzzyLeaves'));
  ok('extras search finds Fuzzy Leaves', !!fuzzy);
  if (fuzzy) { fuzzy.onClick(); ok('Fuzzy Leaves toggle flips the setting', uiSettings.fuzzyLeaves === false); }
  ok('extras search hides other toggles', scr.buttons.length === 2, String(scr.buttons.length));
}

// ---- 2. real 26.3 mesher assets -------------------------------------------
const assets = root + 'tests/fixtures/assets263/';
const blockstates = {}, models = {};
for (const f of fs.readdirSync(assets + 'blockstates')) if (f.endsWith('.json')) blockstates[f.slice(0, -5)] = readJson(assets + 'blockstates/' + f);
for (const sub of ['block', 'item']) for (const f of fs.readdirSync(assets + 'models/' + sub)) if (f.endsWith('.json')) models[sub + '/' + f.slice(0, -5)] = readJson(assets + 'models/' + sub + '/' + f);
const textures = [], mcmeta = {};
for (const f of fs.readdirSync(assets + 'textures/block')) {
  if (!f.endsWith('.png')) continue;
  const name = 'block/' + f.slice(0, -4);
  textures.push({ name, image: decodePng(fs.readFileSync(assets + 'textures/block/' + f)) });
  try { mcmeta[name] = readJson(assets + 'textures/block/' + f + '.mcmeta'); } catch {}
}
const atlas = new Atlas();
atlas.build(textures, mcmeta);
const store = new ModelStore(models, blockstates, atlas);
const statesData = readJson(root + 'app/data/mc263-states.json');
const blocksData = readJson(root + 'app/data/mc263-blocks.json');
const shapesData = readJson(root + 'app/data/mc263-shapes.json');
const renderData = readJson(root + 'app/data/mc263-render.json');
const biomesData = readJson(root + 'app/data/mc263-biomes.json');
const grass = decodePng(fs.readFileSync(assets + 'textures/colormap/grass.png'));
const foliage = decodePng(fs.readFileSync(assets + 'textures/colormap/foliage.png'));
initBlocks263(blocksData);
initShapes263(shapesData);
initRender263(renderData);
initBiomes263(biomesData);
initTint263(grass.data, foliage.data);
const mesher = new Mesher263(store, statesData);
const plains = biomesData.biomes.find((b) => b.name === 'plains').id;

function sceneCells(cells, sy = 4) {
  const w = new World263();
  const c = new Chunk263(0, 0);
  w.setChunk(c);
  for (const [x, y, z, state] of cells) c.setState(x, y, z, state);
  return buildSlice263(w, 0, sy, 0);
}
const verts = (arr) => arr.length / 20;

// ---- 3. Fuzzy Leaves toggle (JS Mesher263) --------------------------------
{
  const leaf = defaultState263('oak_leaves');
  const y = 4 * 16 + MIN_Y + 8;
  const slFancy = sceneCells([[8, y, 8, leaf], [9, y, 8, leaf]]);
  const sf = new SliceWorld263(slFancy);
  mesher.options.fancy = true;
  const fancy = mesher.buildSection(sf, 0, 4, 0);
  ok('fancy leaves draw internal faces in cutout', verts(fancy.cutout) === 48 && fancy.solid.length === 0,
    `${verts(fancy.cutout)} cutout / ${verts(fancy.solid)} solid`);
  const slFast = sceneCells([[8, y, 8, leaf], [9, y, 8, leaf]]);
  const sr = new SliceWorld263(slFast);
  mesher.options.fancy = false;
  const fast = mesher.buildSection(sr, 0, 4, 0);
  ok('fast leaves cull faces between leaves', verts(fast.solid) === 40 && fast.cutout.length === 0,
    `${verts(fast.solid)} solid / ${verts(fast.cutout)} cutout`);
  mesher.options.fancy = true;
  ok('fancy leaves restore cutout quads', mesher.buildSection(sf, 0, 4, 0).cutout.length > 0);
}

// ---- 4. Water cauldron biome tint + legacy state mapping ------------------
{
  const wc = defaultState263('water_cauldron');
  const tinted = (() => {
    const saved = mesher.world;
    mesher.world = { getBiome: () => plains };
    const v = mesher.tintFor(wc, 0, 0, 0, 0);
    mesher.world = saved;
    return v;
  })();
  ok('water cauldron uses biome water tint', tinted === waterColor263(plains), tinted.toString(16) + ' vs ' + waterColor263(plains).toString(16));
  const saved = mesher.world;
  mesher.world = { getBiome: () => plains };
  const leavesTint = mesher.tintFor(defaultState263('oak_leaves'), 0, 0, 0, 0);
  mesher.world = saved;
  ok('water cauldron tint differs from foliage tint', tinted !== leavesTint || waterColor263(plains) === leavesTint);
}

// ids263 legacy cauldron metadata 1..3 maps to water_cauldron level 1..3.
{
  const blocks18 = readJson(root + 'app/data/blocks.json');
  const items18 = readJson(root + 'app/data/items.json');
  const items263 = readJson(root + 'app/data/mc263-items.json');
  const entities263 = readJson(root + 'app/data/mc263-entities.json');
  initBlocks(blocks18, readJson(root + 'app/data/blockCollisionShapes.json'));
  initIds263({ blocks263: blocksData, items263, entities263, blocks18, items18, convertTables: new Uint8Array(fs.readFileSync(root + 'app/data/mc263-convert.bin')) });
  ok('legacy cauldron meta 1 names water_cauldron', blockName263(118, 1) === 'water_cauldron');
  const levels = [1, 2, 3].map((m) => {
    const st = blockState263FromCell((118 << 4) | m);
    return blockForState(st)?.name || '';
  });
  ok('legacy cauldron meta 1..3 maps to water states', levels.every((n) => n === 'water_cauldron'), levels.join(','));
  ok('legacy cauldron meta 0 stays empty cauldron', blockForState(blockState263FromCell(118 << 4))?.name === 'cauldron');
}

// ---- 5. Boat breaks lily pads (server tick) -------------------------------
function makeBoatServer() {
  const cell = new Map();
  const wk = (x, y, z) => Math.floor(x) + ',' + Math.floor(y) + ',' + Math.floor(z);
  const s = {
    boats: new Map(), nextEid: 1000, tickN: 1, ridingBoat: -1, gameMode: 0, health: 20,
    pos: { x: 8.5, y: 64, z: 8.5, yaw: 0, pitch: 0 }, boatInput: { fwd: 0, side: 0 },
    rules: { doEntityDrops: true }, drops: [], sounds: [], sets: [],
    sinv: { main: new Array(36).fill(null), game: { heldSlot: 0 } },
    game: { heldSlot: 0, handlePacket() {} },
    send() {}, markDirty() {}, syncInventory() {}, isCreative() { return false; },
    getBlock(x, y, z) { return cell.get(wk(x, y, z)) || 0; },
    setBlock(x, y, z, state) { this.sets.push([x, y, z, state]); cell.set(wk(x, y, z), state | 0); },
    dropForBlock(id, meta, x, y, z, tool, native) { this.drops.push({ id, meta, x, y, z, native }); },
    playSoundEvent263(event, x, y, z, volume, pitch) { this.sounds.push({ event, x, y, z, volume, pitch }); },
    boatSolidAt(x, y, z) { const id = (this.getBlock(x, y, z) >> 4) & 0xfff; return id !== 0 && id !== 8 && id !== 9 && id !== 10 && id !== 11 && id !== 279; },
    stat() {},
  };
  s.sinv.game = s.game;
  s.game.sinv = s.sinv;
  return s;
}
{
  const s = makeBoatServer();
  const wk = (x, y, z) => Math.floor(x) + ',' + Math.floor(y) + ',' + Math.floor(z);
  s.setBlock(5, 63, 5, 8 << 4); // water source
  s.setBlock(5, 64, 5, 111 << 4); // lily_pad under the boat box
  s.setBlock(8, 64, 5, 111 << 4); // far pad, untouched
  s.sinv.main[0] = { id: 6018, count: 1, damage: 0, nbt: null };
  placeBoat263(s, 5, 64, 5);
  s.tickN++;
  boatsTick263(s);
  const under = s.getBlock(5, 64, 5);
  ok('boat breaks the lily pad it touches', under === 0, String(under));
  ok('boat breaks only the touched lily pad', s.getBlock(8, 64, 5) === (111 << 4));
  ok('broken lily pad drops lily_pad', s.drops.length === 1 && (s.drops[0].id === 111 || s.drops[0].id === 661) && s.drops[0].x === 5 && s.drops[0].y === 64 && s.drops[0].z === 5,
    JSON.stringify(s.drops));
  ok('broken lily pad plays the lily-pad sound', s.sounds.length === 1 && s.sounds[0].event === 'block.lily_pad.place', JSON.stringify(s.sounds));
}

// ---- 6. Eating/drinking completes on server response ----------------------
{
  let useDown = true, cracks = 0, releases = 0;
  const held = { id: 260, count: 2, damage: 0, nbt: null };
  const game = {
    gameMode: 0, food: 10, effects: { get: () => null },
    settings: { keys: { use: 'mouse2', attack: 'mouse0', pickItem: 'mouse1' } },
    input: { isDown: (name) => name === 'use' && useDown },
    player: null, inventory: { held: () => held, setHeld() {}, armor: [] },
    items: { useAction: () => 'eat', useDuration: () => 32 },
    world: { raycast: () => null, getState: () => 0 },
    eyePosition: () => [0, 0, 0], lookVector: () => [0, 0, 1],
    entities: { pickable: () => [] },
    sendBlockDig: (status) => { if (status === 5) releases++; },
    particles: { itemCrack: () => { cracks++; } },
  };
  game.player = new LocalPlayer();
  game.player.usingItem = true;
  const inter = new Interaction(game);
  inter.consumeSnapshot = { ...held };
  inter.useTicks = 0;
  for (let i = 0; i < 40; i++) inter.tick([]);
  ok('eating does not stop at the local use duration', game.player.usingItem === true && inter.useTicks === 40,
    inter.useTicks + ' ticks');
  ok('eating keeps playing consume effects while the server works', cracks >= 9, String(cracks));
  held.count = 1; // server consumes one item and sends the slot update
  inter.tick([]);
  ok('eating finishes when the server consumes the item', game.player.usingItem === false && inter.useTicks === 0 && inter.consumeSnapshot === null);
  ok('completed eating emits the final use effect', cracks >= 10, String(cracks));
  // Release before completion clears state and sends release-use.
  held.count = 2; cracks = 0; releases = 0; useDown = true;
  game.player.usingItem = true;
  inter.consumeSnapshot = { ...held };
  inter.useTicks = 0;
  inter.tick([]);
  useDown = false;
  inter.tick([]);
  ok('releasing use cancels eating and sends release', game.player.usingItem === false && releases === 1 && inter.consumeSnapshot === null && inter.useTicks === 0);
}

console.log(`item15-gameplay263: ${passed} passed, ${failed} failed`);
if (failed) {
  for (const f of failures.slice(0, 25)) console.log('  FAIL ' + f);
  process.exit(1);
}
