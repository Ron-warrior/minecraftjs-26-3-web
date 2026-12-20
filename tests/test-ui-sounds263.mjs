// Item-5 UI, touch, prediction, ambient and client item-sound checks.
//
// Covers the client side of the sound brief with a real SoundManager attached
// to a fake audio device: every UI click (mouse, touch, screen) resolves to the
// real 26.3 event on the master channel, inventory open/close uses the soft
// real UI click, block prediction uses material-specific 26.3 block events,
// minecart/ambient/portal/weather loops use real events and channels, and the
// note block, jukebox and world-event handlers emit real 26.3 events.
// Run: node tests/test-ui-sounds263.mjs
import { readFileSync, readdirSync } from 'node:fs';
import {
  SoundManager, soundTypeOf, MINING_HIT_CATEGORY, fallbackSoundEvent263,
} from '../app/js/audio/sound.js';
import {
  SOUND_EVENTS263, hasSoundEvent263, resolveSoundEvent263, soundCategory263,
  soundRange263, blockSoundEvent263, toggleSoundEvent263,
} from '../app/js/audio/sound263.js';
import { initBlocks, blocksByName } from '../app/js/world/blocks.js';
import { Button, Slider } from '../app/js/gui/widgets.js';
import { Interaction } from '../app/js/game/interaction.js';
import { ContainerScreen, InventoryScreen, CreativeScreen } from '../app/js/gui/screens/containers.js';
import { setPlatform } from '../app/js/platform/platform.js';
import { Input } from '../app/js/game/input.js';
import { DEFAULT_KEYS } from '../app/js/game/settings.js';
import { TouchControls } from '../app/js/game/touch.js';
import { EntityManager } from '../app/js/game/entities.js';
import { Particles } from '../app/js/render/particles.js';
import { Weather } from '../app/js/render/weather.js';
import { tickPortal } from '../app/js/game/portal.js';
import { consumeEffect } from '../app/js/audio/consume-sounds.js';

const root = new URL('../', import.meta.url);
const read = (rel) => readFileSync(new URL(rel, root), 'utf8');
const defs = JSON.parse(read('app/assets/minecraft/sounds.json'));
const data = (f) => JSON.parse(read('app/data/' + f));
initBlocks(data('blocks.json'), data('blockCollisionShapes.json'));

let checks = 0, failed = 0;
const ok = (name, cond, got) => {
  checks++;
  if (cond) { console.log('ok   ' + name); return true; }
  failed++;
  console.log('FAIL ' + name + (got === undefined ? '' : '  (got ' + JSON.stringify(got) + ')'));
  return false;
};
const eq = (name, a, b) => ok(name + ' = ' + JSON.stringify(b), a === b, a);

function hasSoundDef(event) {
  let n = event;
  for (let hop = 0; hop < 4; hop++) {
    if (defs[n] && Array.isArray(defs[n].sounds) && defs[n].sounds.length) return true;
    const alt = fallbackSoundEvent263(n);
    if (!alt || alt === n) return false;
    n = alt;
  }
  return false;
}

function realEvent(name, category, range = 16) {
  const resolved = resolveSoundEvent263(name);
  const good = !!resolved && hasSoundEvent263(resolved) && !!SOUND_EVENTS263[resolved] &&
    hasSoundDef(resolved) && (category === undefined || soundCategory263(resolved) === category) &&
    (range === undefined || soundRange263(resolved, 1) === range);
  return ok(`real 26.3 event ${name}${category ? ' (' + category + ')' : ''}`, good,
    { resolved, category: resolved ? soundCategory263(resolved) : null, hasDef: resolved ? hasSoundDef(resolved) : false });
}

const flush = () => new Promise((r) => setTimeout(r, 15));

function mkManager() {
  const settings = {
    masterVolume: 1,
    soundVolumes: { music: 1, record: 1, weather: 1, block: 1, hostile: 1, neutral: 1, player: 1, ambient: 1 },
  };
  const played = [], cats = [], picks = [];
  const audio = {
    async decode() { return {}; },
    play(buf, opts) {
      const voice = {
        opts, position: opts.pos ? [...opts.pos] : null, stopped: false,
        setPosition(p) { this.position = [...p]; },
        setVolume() {}, setPitch() {}, stop() { this.stopped = true; if (opts.onEnd) opts.onEnd(); },
      };
      played.push(voice);
      return voice;
    },
    setListener() {},
  };
  const game = {
    settings,
    assets: { readSound: async () => ({}), loadSoundDefinitions: async () => defs },
    world: { getState: () => 0, isLoaded: () => true, getSkyLight: () => 0, getBlockLight: () => 0 },
    player: { x: 0, y: 64, z: 0 },
    renderer: { camPos: [0, 64, 0] },
    entities: { get() { return null; } },
    screens: { current: null },
    inWorld: false, dimension: 0,
    lookVector: () => [0, 0, 1],
    hud: { bars: [], setActionBar(s) { this.bars.push(s); } },
    particles: { itemCrack() {}, note() {} },
    items: { useAction: () => 'none' },
  };
  const s = Object.create(SoundManager.prototype);
  Object.assign(s, {
    game, audio, defs, buffers: new Map(), playing: new Set(), generation: 1,
    musicTimer: 9999999, music: null,
  });
  const origPick = s._pick.bind(s);
  s._pick = (name, seen) => { picks.push(String(name)); return origPick(name, seen); };
  const origVol = s.volumeFor.bind(s);
  s.volumeFor = (cat) => { cats.push(cat); return origVol(cat); };
  game.sound = s;
  return { s, game, audio, played, cats, picks, settings };
}

// ---------------------------------------------------------------- 1. UI event + master channel
{
  eq('legacy gui.button.press resolves to ui.button.click', resolveSoundEvent263('gui.button.press'), 'ui.button.click');
  eq('ui.button.click resolves to itself', resolveSoundEvent263('ui.button.click'), 'ui.button.click');
  realEvent('ui.button.click', 'master', 16);
  realEvent('ui.cartography_table.take_result', 'master', 16);
  realEvent('ui.loom.select_pattern', 'master', 16);
  realEvent('ui.stonecutter.take_result', 'master', 16);
  realEvent('ui.toast.in', 'master', 16);
  realEvent('ui.toast.out', 'master', 16);

  const { s, settings, played, cats, picks, game } = mkManager();
  const h = await s.playUi('gui.button.press', 1);
  await flush();
  ok('playUi returns a voice handle', !!h);
  eq('playUi picks the resolved UI event', resolveSoundEvent263(picks[0]), 'ui.button.click');
  ok('playUi uses the master channel', cats.includes('master'), cats);
  eq('playUi is non-positional (global)', played[0]?.opts?.pos, null);
  eq('playUi range is the real 16-block UI range', played[0]?.opts?.maxDistance, 16);
  ok('playUi reaches the audio device', played.length === 1, played.length);

  settings.masterVolume = 0;
  const before = played.length;
  const muted = await s.playUi('ui.button.click', 0.5);
  await flush();
  eq('masterVolume 0 mutes UI clicks', muted, null);
  eq('muted UI click does not reach audio.play', played.length, before);
  settings.masterVolume = 1;

  for (const key of Object.keys(settings.soundVolumes)) settings.soundVolumes[key] = 0;
  const allZero = await s.playUi('gui.button.press', 1);
  await flush();
  ok('UI clicks ignore every non-master channel slider', !!allZero && played.length === before + 1, played.length);

  settings.masterVolume = 0.5;
  settings.soundVolumes.record = 0;
  const half = await s.playUi('ui.button.click', 0.5);
  await flush();
  ok('UI clicks still follow masterVolume with channels muted', !!half && played.length === before + 2);
  settings.masterVolume = 1;
  for (const key of Object.keys(settings.soundVolumes)) settings.soundVolumes[key] = 1;

  let pressed = 0;
  const b = new Button(1, 10, 20, 100, 20, 'Test', () => { pressed++; });
  await b.mouseDown(20, 30, game); await flush();
  eq('mouse click on a Button calls its handler', pressed, 1);
  eq('mouse click on a Button picks gui.button.press', picks[picks.length - 1], 'gui.button.press');
  eq('mouse click uses the master channel', cats[cats.length - 1], 'master');
  ok('mouse click plays the real ui.button.click', played.length === before + 3 && hasSoundEvent263('ui.button.click'));

  const countBefore = played.length;
  eq('click outside a Button is ignored', b.mouseDown(200, 200, game), false);
  b.enabled = false;
  eq('disabled Button ignores clicks', b.mouseDown(20, 30, game), false);
  await flush();
  eq('ignored button clicks play no sound', played.length, countBefore);
  b.enabled = true;

  let custom = 0;
  const b2 = new Button(2, 10, 20, 100, 20, 'Custom', () => {});
  b2.pressSound = (g) => { custom++; g.sound.playUi('ui.button.click', 0.5); };
  await b2.mouseDown(20, 30, game); await flush();
  ok('Button pressSound override runs instead of the default', custom === 1);
  eq('Button pressSound override still uses the real UI event', resolveSoundEvent263(picks[picks.length - 1]), 'ui.button.click');
  eq('Button pressSound override uses the master channel', cats[cats.length - 1], 'master');

  let sliderValue = 0;
  const sl = new Slider(3, 10, 50, 100, 20, () => 'slider', 0, (v) => { sliderValue = v; });
  await sl.mouseDown(60, 60, game); await flush();
  eq('slider mouseDown changes its value', sliderValue > 0, true);
  eq('slider mouseDown picks gui.button.press', picks[picks.length - 1], 'gui.button.press');
  eq('slider mouseDown uses master channel', cats[cats.length - 1], 'master');
  sl.mouseUp();
}

// ---------------------------------------------------------------- 2. inventory open/close + container cue
{
  const makeScreenGame = () => {
    const calls = [], sent = [];
    const inv = { windowId: 0, craft: [null, null, null, null], craftResult: { id: 1 }, cursor: null };
    const game = {
      sound: { playUi: (n, p) => calls.push({ n, p }) },
      inventory: inv, gui: { width: 800, height: 600 }, effects: { size: 0 },
      screens: { current: null, open() {} }, send: (p) => sent.push(p),
      input: { lock() {} }, inWorld: false,
      assets: { creative: { tabs: [] }, translate: (s) => s },
    };
    return { game, calls, sent, inv };
  };

  {
    const { game, calls, sent, inv } = makeScreenGame();
    const scr = new InventoryScreen(game);
    game.screens.current = scr;
    eq('InventoryScreen open plays one soft click', calls.length, 1);
    eq('InventoryScreen open event is ui.button.click', calls[0]?.n, 'ui.button.click');
    eq('InventoryScreen open click volume is soft 0.5', calls[0]?.p, 0.5);
    eq('inventory open click resolves to the real UI event', resolveSoundEvent263(calls[0]?.n), 'ui.button.click');
    eq('inventory open click is on the master channel', soundCategory263(resolveSoundEvent263(calls[0]?.n)), 'master');
    scr.close();
    eq('InventoryScreen close sends close_window', sent.length, 1);
    eq('InventoryScreen close plays a soft click', calls.length, 2);
    eq('InventoryScreen close event is ui.button.click', calls[1]?.n, 'ui.button.click');
    eq('InventoryScreen close clears the crafting grid', inv.craft.every((x) => x === null) && inv.craftResult === null, true);
  }
  {
    const { game, calls, sent } = makeScreenGame();
    const scr = new CreativeScreen(game);
    game.screens.current = scr;
    eq('CreativeScreen open plays one soft click', calls.length, 1);
    eq('CreativeScreen open event is ui.button.click', calls[0]?.n, 'ui.button.click');
    scr.close();
    eq('CreativeScreen close sends close_window', sent.length, 1);
    eq('CreativeScreen close plays a soft click', calls.length, 2);
    eq('CreativeScreen close event is ui.button.click', calls[1]?.n, 'ui.button.click');
  }
  {
    const { game, calls, sent } = makeScreenGame();
    let closed = false;
    const container = { windowId: 7, onClose() { closed = true; } };
    game.window = { id: 7 };
    const scr = new ContainerScreen(game, container);
    eq('generic container open has no local click (server owns chest/container open)', calls.length, 0);
    scr.close();
    eq('generic container close still sends close_window', sent.length, 1);
    ok('generic container close callback runs', closed);
    eq('generic container close clears g.window', game.window, null);
    eq('generic container close leaves the local click to the server (no duplicate)', calls.length, 0);
  }
  const gameSrc = read('app/js/game/game.js');
  ok('game.openInventory plays the soft real ui.button.click',
    /openInventory\(\) \{[\s\S]{0,600}playUi\('ui\.button\.click', 0\.5\)/.test(gameSrc));

  // Every literal playUi argument in client UI code resolves to a real 26.3 event on master.
  const files = [];
  const walk = (rel) => {
    const abs = new URL(rel, root);
    for (const ent of readdirSync(abs, { withFileTypes: true })) {
      if (ent.isDirectory()) walk(rel.replace(/\/$/, '') + '/' + ent.name + '/');
      else if (ent.name.endsWith('.js')) files.push(rel + ent.name);
    }
  };
  walk('app/js/gui/'); walk('app/js/game/');
  const lits = new Set();
  for (const f of files) {
    const src = read(f);
    for (const m of src.matchAll(/playUi\(\s*'([^']+)'/g)) lits.add(m[1]);
  }
  ok('client UI code has playUi literals', lits.size > 0, [...lits]);
  for (const lit of lits) {
    const ev = resolveSoundEvent263(lit);
    ok(`playUi literal ${lit} resolves to a real 26.3 event`, !!ev && hasSoundEvent263(ev), ev);
    eq(`playUi literal ${lit} channel is master`, soundCategory263(ev), 'master');
  }
}

// ---------------------------------------------------------------- 3. touch path
{
  const P = { on() {}, now: () => 1000, pxScale: 2, dpr: 2, loadSetting: () => null, saveSetting: () => {} };
  setPlatform(P);
  const makeGui = () => ({
    width: 390, height: 844, scale: 2, assets: null, buttons: [], rects: [], quads: [],
    button(x, y, w, h, label) { this.buttons.push({ x, y, w, h, label }); },
    rect() {}, quad() {}, textCentered() {}, blit() {},
  });
  const makeTouchGame = (screen) => {
    const { s, game: base, played, cats, picks } = mkManager();
    const input = new Input({ keys: { ...DEFAULT_KEYS } });
    const game = {
      ...base,
      gui: makeGui(),
      settings: { ...base.settings, touchscreen: true, keys: { ...DEFAULT_KEYS } },
      input, inWorld: true, dead: false, hideGui: false,
      screens: {
        current: screen,
        onMouse() {}, onMove() {},
        close() { this.current = null; },
      },
      openInventory() {},
      selected: -1,
      selectSlot(i) { this.selected = i; },
      sound: s,
    };
    base.settings = game.settings;
    return { game, s, played, cats, picks };
  };

  {
    const { game, played, cats, picks } = makeTouchGame(null);
    game.touch = new TouchControls(game);
    game.touch.seen = true;
    game.touch.render(game.gui);
    ok('touch overlay builds its buttons', game.touch.buttons.length === 10);
    await game.touch._pressButton(game.touch.buttons.find((b) => b.id === 'jump'), 1);
    await flush();
    ok('touch jump button calls playUi', picks.includes('gui.button.press'));
    eq('touch button click uses the master channel', cats[cats.length - 1], 'master');
    eq('touch button click resolves to ui.button.click', resolveSoundEvent263(picks[picks.length - 1]), 'ui.button.click');
    eq('touch button click reaches audio.play', played[played.length - 1]?.opts?.pos, null);
    ok('touch button click plays the real 26.3 event', hasSoundEvent263('ui.button.click'));
    eq('touch jump held the virtual jump key', game.input.down.has(game.settings.keys.jump), true);
  }
  {
    const screen = { recipeBook: null, onMouse() {} };
    const { game, picks } = makeTouchGame(screen);
    game.touch = new TouchControls(game);
    game.touch.seen = true;
    game.touch.render(game.gui);
    const c = game.touch.closeBtn;
    game.touch.screenStart({ id: 9, x: (c.x + 2) * game.gui.scale / 2, y: (c.y + 2) * game.gui.scale / 2 });
    await flush();
    ok('touch close X plays a UI click', picks.includes('gui.button.press'), picks);
    eq('touch close X closes the screen', game.screens.current, null);
    eq('touch close X resolves to the real UI event', resolveSoundEvent263(picks[picks.length - 1]), 'ui.button.click');
  }
  {
    const { game, played, picks } = makeTouchGame(null);
    game.touch = new TouchControls(game);
    game.touch.seen = true;
    game.touch.render(game.gui);
    // Tap the middle of the hotbar.
    const h = game.touch.hotbar;
    await game.touch.pressStart({ id: 4, x: (h.x0 + 20 * 4 + 10) * game.gui.scale / 2, y: (h.y0 + 10) * game.gui.scale / 2 });
    await flush();
    eq('touch hotbar tap selects the slot', game.selected, 4);
    ok('touch hotbar tap plays a UI click', picks.includes('gui.button.press'));
    eq('touch hotbar click reaches audio.play', played[played.length - 1]?.opts?.pos, null);
  }
  const touchSrc = read('app/js/game/touch.js');
  ok('touch _pressButton plays playUi', /_pressButton\(b, id\) \{[\s\S]{0,220}playUi\('gui\.button\.press'/.test(touchSrc));
  ok('touch close X plays playUi', /screenStart\(t\) \{[\s\S]{0,700}playUi\('gui\.button\.press'/.test(touchSrc));
  ok('touch hotbar tap plays playUi', /hotbarSlot\(x, y\);[\s\S]{0,180}playUi\('gui\.button\.press'/.test(touchSrc));
}

// ---------------------------------------------------------------- 4. block prediction: step/fall/hit/break/place/toggle
{
  const anvil = blocksByName['anvil'], stone = blocksByName['stone'], planks = blocksByName['planks'];
  const stA = soundTypeOf(anvil), stS = soundTypeOf(stone), stW = soundTypeOf(planks);
  eq('anvil step event is block.anvil.step', stA[0], 'block.anvil.step');
  eq('anvil break event is block.anvil.break', stA[1], 'block.anvil.break');
  eq('anvil place event is block.anvil.place', stA[2], 'block.anvil.place');
  eq('stone step event is block.stone.step', stS[0], 'block.stone.step');
  eq('stone break event is block.stone.break', stS[1], 'block.stone.break');
  eq('planks keep the real wood events', stW[0] + '|' + stW[1] + '|' + stW[2], 'block.wood.step|block.wood.break|block.wood.place');
  for (const ev of [stA[0], stA[1], stA[2], stS[0], stS[1], stS[2], stW[0], stW[1], stW[2]]) {
    ok(`block prediction event ${ev} is real on block channel`,
      hasSoundEvent263(ev) && resolveSoundEvent263(ev) === ev && soundCategory263(ev) === 'block');
  }
  for (const [b, kind, want] of [
    [anvil, 'hit', 'block.anvil.hit'], [anvil, 'step', 'block.anvil.step'],
    [stone, 'hit', 'block.stone.hit'], [stone, 'place', 'block.stone.place'],
    [planks, 'break', 'block.wood.break'],
  ]) eq(`blockSoundEvent263 ${b.name} ${kind}`, blockSoundEvent263(b, kind), want);

  // playBlockHit / playBlockBreak keep the legacy signatures and real block names.
  for (const [label, b, wantEv] of [['stone', stone, 'block.stone.break'], ['anvil', anvil, 'block.anvil.break'], ['planks', planks, 'block.wood.break']]) {
    const s = Object.create(SoundManager.prototype);
    const calls = [];
    s.play = (...a) => calls.push(a);
    s.playBlockHit(3, 64, 7, b.id << 4);
    eq(`playBlockHit ${label} uses real event`, calls[0]?.[0], wantEv);
    eq(`playBlockHit ${label} centers x`, calls[0]?.[1], 3.5);
    eq(`playBlockHit ${label} centers y`, calls[0]?.[2], 64.5);
    eq(`playBlockHit ${label} centers z`, calls[0]?.[3], 7.5);
    eq(`playBlockHit ${label} keeps (volume+1)/8`, calls[0]?.[4], (soundTypeOf(b)[3] + 1) / 8);
    eq(`playBlockHit ${label} keeps volume*0.5 pitch`, calls[0]?.[5], soundTypeOf(b)[4] * 0.5);
    eq(`playBlockHit ${label} keeps neutral category`, calls[0]?.[6]?.category, 'neutral');
  }
  eq('MINING_HIT_CATEGORY stays neutral', MINING_HIT_CATEGORY, 'neutral');
  {
    const s = Object.create(SoundManager.prototype);
    const calls = [];
    s.play = (...a) => calls.push(a);
    s.playBlockBreak(3, 64, 7, anvil.id << 4);
    eq('playBlockBreak anvil uses block.anvil.break', calls[0]?.[0], 'block.anvil.break');
    eq('playBlockBreak centers the block', calls[0]?.[1] + ',' + calls[0]?.[2] + ',' + calls[0]?.[3], '3.5,64.5,7.5');
    eq('playBlockBreak keeps (volume+1)/2', calls[0]?.[4], (soundTypeOf(anvil)[3] + 1) / 2);
  }

  const soundSrc = read('app/js/audio/sound.js');
  ok('legacy play() still contains the sampleAttenuation lock', /maxDistance: sampleAttenuation\(volume,def\)/.test(soundSrc));
  ok('legacy playLoop() still contains the sampleAttenuation lock', /maxDistance: sampleAttenuation\(1,def\)/.test(soundSrc));
  ok('sound.js never uses the network .range property', !/\.range\b/.test(soundSrc));

  // Real Manager: place/step/fall pick real events and the right channels/ranges.
  {
    const { s, game, played, picks, cats } = mkManager();
    s.game.world.getState = (x, y, z) => (y === 64 ? (anvil.id << 4) : 0);
    s.playBlockPlace(1, 64, 3, anvil.id << 4);
    await flush();
    eq('playBlockPlace picks block.anvil.place', picks[0], 'block.anvil.place');
    eq('playBlockPlace uses block channel', cats[0], 'block');
    eq('playBlockPlace sets real range', played[0]?.opts?.maxDistance, 16);
    eq('playBlockPlace plays at block centre', JSON.stringify(played[0]?.opts?.pos), JSON.stringify([1.5, 64.5, 3.5]));
  }
  {
    const { s, played, picks, cats } = mkManager();
    s.game.world.getState = (x, y, z) => (y === 64 ? (anvil.id << 4) : 0);
    s.playStep(2, 64, 4, anvil.id << 4);
    await flush();
    eq('playStep picks block.anvil.step', picks[0], 'block.anvil.step');
    eq('playStep uses block channel', cats[0], 'block');
    eq('playStep uses the 16-block step range', played[0]?.opts?.maxDistance, 16);
    ok('playStep volume is 0.15', Math.abs(played[0]?.opts?.volume - 0.25 * 0.6) < 0.2, played[0]?.opts?.volume);
  }
  {
    const { s, played, picks, cats } = mkManager();
    s.playFall(6, 2, 64, 4, anvil.id << 4);
    await flush();
    ok('playFall(>4) picks big_fall then real block step',
      picks[0] === 'entity.player.big_fall' && picks[1] === 'block.anvil.step', picks);
    ok('playFall channels are player then block', cats[0] === 'player' && cats[1] === 'block', cats);
    ok('playFall big/small events are real 26.3 player events',
      hasSoundEvent263('entity.player.big_fall') && hasSoundEvent263('entity.player.small_fall'));
    ok('playFall plays two voices', played.length === 2, played.length);
  }
  {
    const { s, picks, cats } = mkManager();
    s.playFall(2, 2, 64, 4, anvil.id << 4);
    await flush();
    eq('playFall(<=4) picks small_fall', picks[0], 'entity.player.small_fall');
    eq('playFall small first channel is player', cats[0], 'player');
  }

  for (const [n, opening, want, cat] of [
    ['cherry_door', true, 'block.cherry_wood_door.open', 'block'],
    ['cherry_door', false, 'block.cherry_wood_door.close', 'block'],
    ['iron_door', true, 'block.iron_door.open', 'block'],
    ['trapdoor', true, 'block.wooden_trapdoor.open', 'block'],
    ['iron_trapdoor', false, 'block.iron_trapdoor.close', 'block'],
    ['cherry_trapdoor', true, 'block.cherry_wood_trapdoor.open', 'block'],
    ['fence_gate', true, 'block.fence_gate.open', 'block'],
    ['cherry_fence_gate', false, 'block.cherry_wood_fence_gate.close', 'block'],
  ]) {
    const b = blocksByName[n];
    const got = toggleSoundEvent263(b, opening);
    eq(`toggleSoundEvent263 ${n} ${opening ? 'open' : 'close'}`, got, want);
    ok(`toggle event ${got} is real on block channel`,
      hasSoundEvent263(got) && resolveSoundEvent263(got) === got && soundCategory263(got) === cat);
  }

  // Interaction.predictToggle emits the material-specific real event.
  {
    const b = blocksByName['cherry_door'];
    const calls = [];
    const cells = new Map([['0,64,0', b.id << 4]]);
    const g = {
      world: {
        getState(x, y, z) { return cells.get(x + ',' + y + ',' + z) ?? 0; },
        setState(x, y, z, v) { cells.set(x + ',' + y + ',' + z, v); },
      },
      sound: { playSound263(...a) { calls.push(a); } },
    };
    const it = new Interaction(g);
    it.predictToggle({ x: 0, y: 64, z: 0 }, b);
    eq('predictToggle closed cherry door plays real open event', calls[0]?.[0], 'block.cherry_wood_door.open');
    eq('predictToggle door event position is block centre', calls[0]?.[1] + ',' + calls[0]?.[2] + ',' + calls[0]?.[3], '0.5,64.5,0.5');
    eq('predictToggle door volume is 1', calls[0]?.[4], 1);
    ok('predictToggle door pitch is inside 0.9..1.0', calls[0]?.[5] >= 0.9 && calls[0]?.[5] <= 1.0, calls[0]?.[5]);
    ok('predictToggle door event is real 26.3', hasSoundEvent263(calls[0]?.[0]) && soundCategory263(calls[0][0]) === 'block');
    it.predictToggle({ x: 0, y: 64, z: 0 }, b);
    eq('predictToggle open cherry door plays real close event', calls[1]?.[0], 'block.cherry_wood_door.close');
  }
  {
    const b = blocksByName['trapdoor'];
    const calls = [];
    const g = {
      world: { state: (b.id << 4) | 4, getState() { return this.state; }, setState(x, y, z, v) { this.state = v; } },
      sound: { playSound263(...a) { calls.push(a); } },
    };
    new Interaction(g).predictToggle({ x: 1, y: 65, z: 2 }, b);
    eq('predictToggle open oak trapdoor plays real close event', calls[0]?.[0], 'block.wooden_trapdoor.close');
    ok('predictToggle trapdoor event is real', hasSoundEvent263(calls[0]?.[0]));
  }
  {
    const b = blocksByName['fence_gate'];
    const calls = [];
    const g = {
      world: { state: b.id << 4, getState() { return this.state; }, setState(x, y, z, v) { this.state = v; } },
      sound: { playSound263(...a) { calls.push(a); } },
    };
    new Interaction(g).predictToggle({ x: 2, y: 66, z: 3 }, b);
    eq('predictToggle oak fence gate plays real open event', calls[0]?.[0], 'block.fence_gate.open');
    eq('predictToggle gate plays at its block', calls[0]?.[1] + ',' + calls[0]?.[2] + ',' + calls[0]?.[3], '2.5,66.5,3.5');
  }
}

// ---------------------------------------------------------------- 5. note block, jukebox, world events
{
  const s = Object.create(SoundManager.prototype);
  const calls = [];
  let notes = 0;
  s.game = { hud: { setActionBar() {} }, particles: { note() { notes++; } } };
  s.playSound263 = async (name, x, y, z, vol, pitch, opts) => { calls.push({ name, x, y, z, vol, pitch, opts }); return null; };

  const noteBlock = blocksByName['noteblock'];
  const insts = ['harp', 'basedrum', 'snare', 'hat', 'bass'];
  for (let i = 0; i < insts.length; i++) {
    s.onBlockAction({ blockId: noteBlock.id, location: { x: 5, y: 64, z: 6 }, byte1: i, byte2: 24 });
    const want = 'block.note_block.' + insts[i];
    eq(`note block byte1=${i} plays ${want}`, calls[i]?.name, want);
    eq(`note block ${insts[i]} position is centered`, calls[i]?.x + ',' + calls[i]?.y + ',' + calls[i]?.z, '5.5,64.5,6.5');
    eq(`note block ${insts[i]} volume is 3`, calls[i]?.vol, 3);
    eq(`note block ${insts[i]} pitch follows byte2`, Math.round(calls[i]?.pitch * 1000) / 1000, 2);
    ok(`note block ${insts[i]} is real 26.3 on record channel`,
      hasSoundEvent263(want) && resolveSoundEvent263(want) === want && soundCategory263(want) === 'record');
  }
  eq('note block plays a note particle per action', notes, 5);
  for (const extra of ['chime', 'guitar', 'flute', 'bell', 'xylophone', 'iron_xylophone', 'cow_bell', 'didgeridoo', 'bit', 'banjo', 'pling']) {
    ok(`note block instrument block.note_block.${extra} is real 26.3`,
      hasSoundEvent263('block.note_block.' + extra) && soundCategory263('block.note_block.' + extra) === 'record');
  }
  calls.length = 0;
  const piston = blocksByName['piston'];
  s.onBlockAction({ blockId: piston.id, location: { x: 1, y: 2, z: 3 }, byte1: 0, byte2: 0 });
  s.onBlockAction({ blockId: piston.id, location: { x: 1, y: 2, z: 3 }, byte1: 1, byte2: 0 });
  eq('piston extend uses real block.piston.extend', calls[0]?.name, 'block.piston.extend');
  eq('piston contract uses real block.piston.contract', calls[1]?.name, 'block.piston.contract');
  ok('piston events are real block-channel events',
    hasSoundEvent263('block.piston.extend') && hasSoundEvent263('block.piston.contract') &&
    soundCategory263('block.piston.extend') === 'block' && soundCategory263('block.piston.contract') === 'block');

  // World events used by anvil, doors and potion splash.
  calls.length = 0;
  const broken = [];
  s.playBlockBreak = (x, y, z, state) => broken.push({ x, y, z, state });
  s.onWorldEvent({ effectId: 1003, location: { x: 1, y: 2, z: 3 }, data: 0 });
  s.onWorldEvent({ effectId: 1006, location: { x: 1, y: 2, z: 3 }, data: 0 });
  s.onWorldEvent({ effectId: 1020, location: { x: 1, y: 2, z: 3 }, data: 0 });
  s.onWorldEvent({ effectId: 1021, location: { x: 1, y: 2, z: 3 }, data: 0 });
  s.onWorldEvent({ effectId: 1022, location: { x: 1, y: 2, z: 3 }, data: 0 });
  s.onWorldEvent({ effectId: 2002, location: { x: 1, y: 2, z: 3 }, data: 0 });
  const anvil = blocksByName['anvil'];
  s.onWorldEvent({ effectId: 2001, location: { x: 1, y: 2, z: 3 }, data: anvil.id });
  const wantWorld = [
    ['block.wooden_door.open', 'block'],
    ['block.wooden_door.close', 'block'],
    ['block.anvil.break', 'block'],
    ['block.anvil.use', 'block'],
    ['block.anvil.land', 'block'],
    ['entity.splash_potion.break', 'neutral'],
  ];
  for (let i = 0; i < wantWorld.length; i++) {
    const [ev, cat] = wantWorld[i];
    eq(`world event ${i} plays ${ev}`, calls[i]?.name, ev);
    ok(`world event ${ev} is real on ${cat} channel`,
      hasSoundEvent263(ev) && resolveSoundEvent263(ev) === ev && soundCategory263(ev) === cat);
  }
  eq('world event 2001 calls playBlockBreak with anvil state', broken[0]?.state >> 4, anvil.id);
  ok('world event 2001 is centered', broken[0]?.x === 1 && broken[0]?.y === 2 && broken[0]?.z === 3);

  // Jukebox records: real music_disc events, record channel, volume 4/range 64.
  const discs = ['13', 'cat', 'blocks', 'chirp', 'far', 'mall', 'mellohi', 'stal', 'strad', 'ward', '11', 'wait',
    'bounce', 'creator', 'creator_music_box', 'lava_chicken', 'otherside', 'relic', '5', 'pigstep', 'precipice', 'tears'];
  let goodDiscs = 0;
  for (const d of discs) {
    const ev = 'music_disc.' + d;
    if (hasSoundEvent263(ev) && resolveSoundEvent263(ev) === ev && soundCategory263(ev) === 'record' && hasSoundDef(ev)) goodDiscs++;
  }
  eq('all jukebox music_disc events exist in the 26.3 table and sounds.json', goodDiscs, discs.length);
  {
    const m = Object.create(SoundManager.prototype);
    const recs = [];
    m.game = { hud: { setActionBar(s) { this.bar = s; } }, particles: {} };
    m.playSound263 = async (name, x, y, z, vol, pitch, opts) => {
      recs.push({ name, x, y, z, vol, pitch, opts });
      return { voice: { stop() { this.stopped = true; } } };
    };
    await m.playRecord(2257, 3, 70, 9);
    eq('legacy disc id 2257 plays music_disc.cat', recs[0]?.name, 'music_disc.cat');
    eq('jukebox record volume is 4', recs[0]?.vol, 4);
    eq('jukebox record pitch is 1', recs[0]?.pitch, 1);
    eq('jukebox record category is record', recs[0]?.opts?.category, 'record');
    eq('jukebox record position is the block', recs[0]?.x + ',' + recs[0]?.y + ',' + recs[0]?.z, '3,70,9');
    eq('jukebox record range at volume 4 is real 64', soundRange263(recs[0]?.name, recs[0]?.vol), 64);
    ok('jukebox action bar names the disc', /cat/.test(m.game.hud.bar || ''), m.game.hud.bar);
    let stopped = false;
    m.record = { voice: { stop() { stopped = true; } } };
    await m.playRecord(0, 3, 70, 9);
    ok('playRecord(0) stops the current record', stopped && m.record === null);
    await m.playRecord(6276, 3, 70, 9);
    eq('26.3 disc id 6276 plays music_disc.cat', recs[1]?.name, 'music_disc.cat');
  }
}

// ---------------------------------------------------------------- 6. ambient loops, portal, weather, consume
{
  const calls = [];
  const game = {
    sound: { playSound263(...a) { calls.push(a); return null; } },
    world: { getBlockId() { return 0; }, getState() { return 0; } },
    settings: { particles: 0 },
  };
  const p = Object.create(Particles.prototype);
  Object.assign(p, { game, smoke() {}, flame() {}, portal() {}, simpleRising() {}, smoke2() {}, drip() {}, lava() {} });
  const run = (state, limit) => {
    const before = calls.length;
    for (let i = 0; i < limit && calls.length === before; i++) p.randomDisplayTick(0, 64, 0, state);
    return calls.slice(before).map((c) => c[0]);
  };
  const fire = run(blocksByName['fire'].id << 4, 600);
  ok('fire randomDisplayTick plays block.fire.ambient', fire.includes('block.fire.ambient'), fire);
  const portal = run(blocksByName['portal'].id << 4, 1200);
  ok('portal randomDisplayTick plays block.portal.ambient', portal.includes('block.portal.ambient'), portal);
  const water = run((blocksByName['water'].id << 4) | 1, 1500);
  ok('flowing water randomDisplayTick plays block.water.ambient', water.includes('block.water.ambient'), water);
  const beforeLava = calls.length;
  for (let i = 0; i < 6000 && calls.length < beforeLava + 2; i++) p.randomDisplayTick(0, 64, 0, blocksByName['lava'].id << 4);
  const lava = calls.slice(beforeLava).map((c) => c[0]);
  ok('lava randomDisplayTick plays real lava pop/ambient',
    lava.some((n) => n === 'block.lava.pop' || n === 'block.lava.ambient'), lava);
  for (const ev of ['block.fire.ambient', 'block.portal.ambient', 'block.water.ambient', 'block.lava.ambient', 'block.lava.pop']) {
    ok(`ambient event ${ev} is real on block channel`,
      hasSoundEvent263(ev) && resolveSoundEvent263(ev) === ev && soundCategory263(ev) === 'block');
  }

  // Portal trigger
  {
    const pcalls = [];
    const pg = {
      player: { x: 1, y: 64, z: 2, bb: () => [0.7, 64, 1.7, 1.3, 65.8, 2.3] },
      world: { getState: () => blocksByName['portal'].id << 4 },
      sound: { playSound263(...a) { pcalls.push(a); } },
    };
    tickPortal(pg);
    eq('portal contact plays block.portal.trigger', pcalls[0]?.[0], 'block.portal.trigger');
    eq('portal trigger is global at the player', JSON.stringify(pcalls[0]?.slice(1, 4)) + '|' + pcalls[0]?.[6]?.global,
      JSON.stringify([1, 64, 2]) + '|true');
    ok('portal trigger pitch is 0.8..1.2', pcalls[0]?.[5] >= 0.8 && pcalls[0]?.[5] <= 1.2, pcalls[0]?.[5]);
    ok('portal trigger event is real 26.3 on block channel',
      hasSoundEvent263(pcalls[0]?.[0]) && soundCategory263(pcalls[0][0]) === 'block');
    tickPortal(pg);
    eq('portal trigger sounds once on contact', pcalls.length, 1);
    ok('portal time advances', pg.portalTime > 0);
  }

  // Weather rain loop
  {
    const rcalls = [];
    const stone = blocksByName['stone'].id << 4;
    const w = {
      rainStrength: 1,
      getState(x, y, z) { return y === 64 ? stone : 0; },
      getBiome() { return 'plains'; }, getBiome263() { return null; },
    };
    const wg = {
      inWorld: true, world: w, dimension: 0, player: { x: 0, y: 65, z: 0 },
      settings: { particles: 0 }, particles: { rain() {}, smoke() {} },
      sound: { playSound263(...a) { rcalls.push(a); return null; } },
    };
    const we = Object.create(Weather.prototype);
    Object.assign(we, { game: wg, rainSoundCounter: 0 });
    for (let i = 0; i < 40 && !rcalls.length; i++) we._rainParticles();
    ok('rain splash plays weather.rain', rcalls.some((c) => c[0] === 'weather.rain'), rcalls);
    const r = rcalls.find((c) => c[0] === 'weather.rain');
    eq('weather.rain uses the weather channel', soundCategory263(resolveSoundEvent263(r?.[0])), 'weather');
    ok('weather.rain range is the real 16-block range', soundRange263(r?.[0], 0.2) === 16);
    ok('weather.rain event is real 26.3', hasSoundEvent263('weather.rain') && resolveSoundEvent263('weather.rain') === 'weather.rain');
    const weatherSrc = read('app/js/render/weather.js');
    ok('weather uses playSound263 when available', /playSound263\('weather\.rain'/.test(weatherSrc));
  }

  // Consume remains particle-only on the client (server owns eat/drink audio).
  {
    let cracks = 0;
    const cg = {
      items: { useAction: (it) => it.action },
      particles: { itemCrack() { cracks++; } },
      sound: {
        play() { throw new Error('consumeEffect must not play local audio'); },
        playSound263() { throw new Error('consumeEffect must not play local audio'); },
        playUi() { throw new Error('consumeEffect must not play local audio'); },
      },
    };
    consumeEffect(cg, { action: 'eat' }, 6);
    eq('eating still spawns food particles', cracks, 1);
    let threw = false;
    try { consumeEffect(cg, { action: 'drink' }, 6); } catch { threw = true; }
    ok('drinking does not play local audio', !threw);
  }
}

// ---------------------------------------------------------------- 7. minecart loops
{
  const entSrc = read('app/js/game/entities.js');
  ok('minecart rolling loop uses entity.minecart.riding literal', entSrc.includes("playLoop('entity.minecart.riding'"));
  ok('minecart inside loop uses entity.minecart.inside literal', entSrc.includes("'entity.minecart.inside'"));
  ok('minecart underwater inside loop uses entity.minecart.inside.underwater literal', entSrc.includes("'entity.minecart.inside.underwater'"));
  for (const ev of ['entity.minecart.riding', 'entity.minecart.inside', 'entity.minecart.inside.underwater']) {
    ok(`minecart loop event ${ev} is real on neutral channel`,
      hasSoundEvent263(ev) && resolveSoundEvent263(ev) === ev && soundCategory263(ev) === 'neutral' && hasSoundDef(ev));
  }

  const mkCartManager = (water = false) => {
    const loops = [];
    const worldState = water ? (blocksByName['water'].id << 4) : 0;
    const game = {
      player: { x: 0, y: 64, z: 0 },
      ridingEntityId: 5,
      world: { getState: () => worldState },
      sound: {
        playLoop(name, x, y, z, opts) {
          const h = {
            name, x, y, z, opts, position: [x, y, z], volume: 0, stopped: false,
            setPosition(p) { this.position = [...p]; },
            setVolume(v) { this.volume = v; },
            stop() { this.stopped = true; },
          };
          loops.push(h);
          return Promise.resolve(h);
        },
      },
    };
    const cart = { id: 5, kind: 'minecart', x: 1, y: 64, z: 1, prevX: 1, prevZ: 1 };
    const mgr = { game, map: new Map([[5, cart]]) };
    return { mgr, game, cart, loops };
  };

  {
    const { mgr, game, cart, loops } = mkCartManager(false);
    EntityManager.prototype._minecartSounds.call(mgr);
    await flush();
    const riding = loops.find((l) => l.name === 'entity.minecart.riding');
    const inside = loops.find((l) => l.name === 'entity.minecart.inside');
    ok('minecart creates a rolling loop with entity.minecart.riding', !!riding, loops.map((l) => l.name));
    ok('ridden minecart creates a global inside loop with entity.minecart.inside', !!inside && inside.opts?.global === true);
    cart.x = 2; cart.prevX = 1;
    EntityManager.prototype._minecartSounds.call(mgr);
    eq('minecart rolling loop moves with the cart', JSON.stringify(riding?.position), JSON.stringify([2, 64, 1]));
    ok('moving minecart raises its rolling volume', riding?.volume > 0, riding?.volume);
    ok('moving minecart raises its inside volume', inside?.volume > 0, inside?.volume);
    game.ridingEntityId = -1;
    EntityManager.prototype._minecartSounds.call(mgr);
    ok('leaving the cart stops the inside loop', inside?.stopped === true);
  }
  {
    const { mgr, loops } = mkCartManager(true);
    EntityManager.prototype._minecartSounds.call(mgr);
    await flush();
    const under = loops.find((l) => l.name === 'entity.minecart.inside.underwater');
    ok('submerged ridden minecart uses entity.minecart.inside.underwater', !!under, loops.map((l) => l.name));
    ok('underwater inside loop is global', under?.opts?.global === true);
  }
  {
    const { mgr, cart, loops } = mkCartManager(false);
    cart.x = 40; cart.z = 40; cart.prevX = 40; cart.prevZ = 40;
    EntityManager.prototype._minecartSounds.call(mgr);
    await flush();
    eq('far minecart creates no rolling loop', loops.length, 0);
  }
}

console.log('\n' + checks + ' checks, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
