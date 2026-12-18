// Singleplayer screens: world list + rename + create-world + boot glue, ported
// 1:1 from vanilla 1.8.9 GuiSelectWorld / GuiRenameWorld / GuiCreateWorld /
// GuiScreenWorking (OxideWaveLength MCP decompile). No upstream changes needed
// except the one-line Singleplayer button hook in menus.js.
import { tr, initBlocks263 } from '../modules/shared.js';
import { buildPumpkinWorldOptions, mapFlatPreset, mapSingleBiome } from '../net/pumpkin-options.js';
import { Screen } from '../modules/shared.js';
import { Button, TextField, Slider } from '../modules/shared.js';
import { ConfirmScreen, TitleScreen } from '../modules/shared.js';
import { SlotList, ListOf } from '../modules/shared.js';
import { LocalServer, GAME_RULE_DEFAULTS, gameModeId, gameModeName } from './server.js';
import { seedFromText } from './random.js';
import { claimWarmServer, cancelTitleWarmup, retargetTitleWarmup, startTitleWarmup } from './server-warm.js';
import { GEN_BIOMES } from './biomes.js';
import {
  parseFlatString, flatToString, defaultFlat, flatLayerTitle, FLAT_PRESETS,
} from './vanilla/flat.js';
import {
  customDefaults, parseCustomSettings, customToString, CUSTOM_PRESETS,
} from './vanilla/custom.js';
import { buildWorldArchive, readWorldArchive, readRegion, encodeBase64, decodeBase64, writeLevelDat, blocks as regBlocks } from '../modules/shared.js';
import { joinLan } from './lan.js';

// tr() echoes the key when the lang entry is missing — never render a raw
// key to the user; fall back to the vanilla en_US string.
const t = (key, fallback) => {
  const s = tr(key);
  return s !== key ? s : fallback;
};

const kvFolder = (root) => (root && root.kv && root.kv.spWorlds) || null;
const INDEX_KEY = '__index';

export async function loadIndex(root) {
  const kv = kvFolder(root);
  if (!kv) return [];
  try {
    const v = await kv.get(INDEX_KEY);
    return Array.isArray(v) ? v : [];
  } catch { return []; }
}

async function saveIndex(root, list) {
  const kv = kvFolder(root);
  if (kv) { try { await kv.set(INDEX_KEY, list); } catch {} }
}

// Newest-played first (vanilla SaveFormatComparator sorts by lastTimePlayed desc).
function sortWorlds(list) {
  return list.sort((a, b) => (b.updated || 0) - (a.updated || 0));
}

// Vanilla GuiCreateWorld.func_146317_a: folder-safe save name derived from the
// display name (ChatAllowedCharacters -> '_', [./"] stripped, OS-reserved
// names wrapped, deduped with '-' suffix; empty -> "World").
const DISALLOWED_FOLDERS = new Set(['CON', 'PRN', 'AUX', 'NUL', 'CLOCK$',
  'COM1', 'COM2', 'COM3', 'COM4', 'COM5', 'COM6', 'COM7', 'COM8', 'COM9',
  'LPT1', 'LPT2', 'LPT3', 'LPT4', 'LPT5', 'LPT6', 'LPT7', 'LPT8', 'LPT9']);
export function worldFolderFor(list, name) {
  let f = String(name || '').replace(/[.\/"]/g, '_').replace(/[^\x20-\x7e§]/g, '_');
  if (!f) f = 'World';
  if (DISALLOWED_FOLDERS.has(f.toUpperCase())) f = '_' + f + '_';
  const taken = new Set((list || []).map((e) => e.folder || e.key));
  while (taken.has(f)) f += '-';
  return f;
}

export function wantsPumpkinServer(entry) {
  return !!(entry && (entry.realServer === true || entry.server === 'pumpkin' || entry.engine === 'pumpkin'));
}

function levelDatForEntry(entry) {
  try {
    return writeLevelDat({
      name: entry.name || 'World',
      seed: entry.seed,
      generator: '263',
      worldType: entry.worldType || 'default',
      gameMode: entry.hardcore ? 'survival' : (entry.gameMode || 'survival'),
      difficulty: entry.hardcore ? 3 : (entry.difficulty ?? 2),
      hardcore: !!entry.hardcore,
      allowCheats: !!(entry.allowCheats !== undefined ? entry.allowCheats : entry.allowCommands),
      generateStructures: entry.generateStructures !== false,
      bonusChest: !!(entry.bonusChest && !entry.hardcore),
      rules: entry.rules || entry.gameRules || {},
      experiments: entry.experiments || [],
      dataPacks: entry.dataPacks || [],
      spawn: { x: 0, y: 64, z: 0 },
      age: 0, time: 1000, player: {},
    }, { gzip: true, now: Date.now() });
  } catch (e) {
    console.warn('[pumpkin] could not build level.dat: ' + ((e && e.message) || e));
    return null;
  }
}

// Optional real-server mode: boot the Pumpkin 26.3 WASM server in its worker,
// then connect the normal 777 connection stack to the pre-opened stream. If
// boot fails, return false so playWorld falls back to the existing JS server.
async function playPumpkinWorld(game, root, entry) {
  let stream = null;
  try {
    if (typeof window === 'undefined' || typeof document === 'undefined') throw new Error('browser required');
    const { openPumpkinLocal } = await import('../net/pumpkin-local.js');
    const levelDat = levelDatForEntry(entry);
    const world = buildPumpkinWorldOptions(entry, game, levelDat);
    const wasmUrl = new URL('pumpkin/pumpkin_server.wasm', document.baseURI).href;
    stream = await openPumpkinLocal({ url: wasmUrl, world });
    if (stream && stream.ready) {
      let bootTimer = null;
      try {
        await Promise.race([
          stream.ready,
          new Promise((_, reject) => { bootTimer = setTimeout(() => reject(new Error('Pumpkin server boot timed out')), 120000); }),
        ]);
      } finally { if (bootTimer) clearTimeout(bootTimer); }
    }
    await game.connect('localhost', 25565, null, { type: 'local', stream, wasmUrl, world });
    if (!game.conn) throw new Error('The local connection did not start');
    game.pumpkinServer = stream;
    const saveNow = () => (stream && typeof stream.saveNow === 'function' ? stream.saveNow() : Promise.resolve(false));
    const saveSoon = () => { saveNow().catch(() => {}); };
    const onVisibility = () => { if (document.hidden) saveSoon(); };
    window.addEventListener('beforeunload', saveSoon);
    document.addEventListener('visibilitychange', onVisibility);
    const orig = game.disconnect.bind(game);
    let leaving = false;
    const finish = (silent, reason) => {
      window.removeEventListener('beforeunload', saveSoon);
      document.removeEventListener('visibilitychange', onVisibility);
      game.pumpkinServer = null;
      game.disconnect = orig;
      try { stream?.close?.(); } catch {}
      try { game.conn?.close?.(); } catch {}
      return orig(silent, reason);
    };
    game.disconnect = (silent, reason) => {
      if (leaving) return orig(silent, reason);
      leaving = true;
      if (silent) { saveSoon(); return finish(silent, reason); }
      // Wait for the real world files to reach IndexedDB before a reload.
      return Promise.resolve().then(saveNow).catch(() => {}).then(() => finish(silent, reason));
    };
    return true;
  } catch (e) {
    console.warn('[pumpkin] real-server mode failed; using JS singleplayer: ' + ((e && e.message) || e));
    try { stream?.close?.(); } catch {}
    try { if (game.conn) { game.conn.close(); game.conn = null; } } catch {}
    return false;
  }
}

export async function playWorld(game, root, entry) {
  if (wantsPumpkinServer(entry)) {
    const ok = await playPumpkinWorld(game, root, entry);
    if (ok) return;
  }
  return playJsWorld(game, root, entry);
}

async function playJsWorld(game, root, entry) {
  const kv = kvFolder(root);
  let saved = null;
  if (kv) { try { saved = await kv.get(entry.key); } catch { saved = null; } }
  // Use the title-time warm server when it matches this exact world/options.
  // Any mismatch or failure degrades silently to a fresh LocalServer below.
  let warm = null;
  try { warm = await claimWarmServer(game, root, entry, saved); } catch { warm = null; }
  const server = warm || new LocalServer(game, { root, kv, worldKey: entry.key, meta: entry });
  await server.start(saved);
  game.localServer = server;
  // Save-on-quit: wrap disconnect AFTER start() (start itself calls
  // disconnect() first — wrapping before would persist a fresh server
  // with saveN=1 over the good save). Covers pause-menu disconnect,
  // death-screen title button, and server kicks.
  const saveSoon = () => { if (server.running) { try { server.persist(); } catch {} } };
  const onVisibility = () => { if (document.hidden) saveSoon(); };
  window.addEventListener('beforeunload', saveSoon);
  document.addEventListener('visibilitychange', onVisibility);
  const orig = game.disconnect.bind(game);
  game.disconnect = (silent, reason) => {
    // Detach the save hooks: otherwise every world ever loaded keeps its whole
    // LocalServer alive and every later tab-hide serializes all of them.
    window.removeEventListener('beforeunload', saveSoon);
    document.removeEventListener('visibilitychange', onVisibility);
    try { server.stop(true); } catch {}
    game.localServer = null;
    game.disconnect = orig;
    return orig(silent, reason);
  };
}

// A screen that only makes sense before the world is on screen. Once the
// world is live these are dismissed (see dismissLoadingScreens), so a slow or
// resumed boot can never leave a menu covering a running game.
function dismissLoadingScreens(game) {
  if (!game || !game.inWorld) return;
  const cur = game.screens.current;
  if (cur && (cur.loadingScreen || cur.noWorldScreen)) game.screens.open(null);
}

// Vanilla GuiScreenWorking: "Loading world" + "Working... N%" on dirt.
export class WorkingScreen extends Screen {
  constructor(game, message) {
    super(game);
    this.loadingScreen = true;
    this.background = 'dirt';
    this.msg = message || tr('menu.loadingLevel');
    this.progress = 0;
  }
  renderContent(gui) {
    gui.textCentered(this.msg, this.width / 2, 70, 0xffffff, true);
    gui.textCentered('Working... ' + this.progress + '%', this.width / 2, 90, 0xffffff, true);
  }
}

// Vanilla GuiSelectWorld.selectWorld picks row 0 after the list loads; with no
// worlds there is no selection at all. Kept pure so the test can check it.
export function defaultSelection(count) {
  return count > 0 ? 0 : -1;
}

export class SingleplayerScreen extends Screen {
  constructor(game, parent, root) {
    super(game);
    this.parent = parent;
    this.root = root;
    this.background = 'dirt';
    this.noWorldScreen = true; // a menu: dismissed once the world is live
    this.worlds = null;
    this.selected = -1;
    this.status = '';
  }

  init() {
    const g = this.game;
    const cx = Math.floor(this.width / 2);
    if (this.worlds === null) {
      loadIndex(this.root).then((list) => {
        if (this.game.screens.current !== this) return; // user navigated away
        this.worlds = sortWorlds(list);
        // Vanilla: the first row is selected, so Play works at once. A
        // previous valid selection survives a reload of this screen.
        if (this.selected < 0 || this.selected >= this.worlds.length) this.selected = defaultSelection(this.worlds.length);
        this.buttons = []; this.fields = [];
        this.init();
      });
      return;
    }
    if (this.selected >= this.worlds.length) this.selected = defaultSelection(this.worlds.length);
    if (!this.worlds.length) this.status = tr('selectWorld.none');
    const prevScroll = this.list ? this.list.amountScrolled : 0;
    this.list = new WorldList(this);
    this.list.amountScrolled = prevScroll;
    // Vanilla GuiSelectWorld.func_146618_g bottom rows:
    // [Play][Create] / [Rename 72][Delete 72][Re-Create 72][Cancel 72]
    this.selectBtn = new Button(1, cx - 154, this.height - 52, 150, 20, tr('selectWorld.select'), () => this.play(this.worlds[this.selected]));
    this.buttons.push(this.selectBtn);
    this.buttons.push(new Button(3, cx + 4, this.height - 52, 150, 20, tr('selectWorld.create'), () => {
      g.screens.open(new CreateWorldScreen(g, this, this.root));
    }));
    this.renameBtn = new Button(6, cx - 154, this.height - 28, 72, 20, t('selectWorld.edit', 'Edit'), () => {
      const w = this.worlds[this.selected];
      if (w) g.screens.open(new EditWorldScreen(g, this, this.root, w));
    });
    this.buttons.push(this.renameBtn);
    this.deleteBtn = new Button(2, cx - 76, this.height - 28, 72, 20, tr('selectWorld.delete'), () => this.askDelete(this.worlds[this.selected]));
    this.buttons.push(this.deleteBtn);
    this.recreateBtn = new Button(7, cx + 4, this.height - 28, 72, 20, tr('selectWorld.recreate'), () => {
      const w = this.worlds[this.selected];
      if (w) g.screens.open(new CreateWorldScreen(g, this, this.root, { copyOf: w }));
    });
    this.buttons.push(this.recreateBtn);
    this.buttons.push(new Button(0, cx + 82, this.height - 28, 72, 20, tr('gui.cancel'), () => g.screens.open(this.parent || new TitleScreen(g))));
    // Real save files: export the selected world as a zip (level.dat +
    // region/*.mca + manifest), and import such a zip back into this list.
    this.exportBtn = new Button(9, cx - 154, this.height - 76, 72, 20, 'Export', () => this.exportWorld(this.worlds[this.selected]));
    this.buttons.push(this.exportBtn);
    this.buttons.push(new Button(10, cx - 76, this.height - 76, 72, 20, 'Import', () => this.importWorld()));
    // Open to LAN, guest side: paste the host's offer code and join in
    this.buttons.push(new Button(11, cx + 4, this.height - 76, 150, 20, 'Join a LAN world', () => joinLan(g, this.root)));
  }

  async exportWorld(w) {
    if (!w) return;
    const kv = kvFolder(this.root);
    if (!kv) return;
    let save = null;
    try { save = await kv.get(w.key); } catch { save = null; }
    if (!save) return;
    // Native chunk encoding needs the 26.3 block table; make sure it is
    // loaded on this thread even if title warmup never reached enableGen263.
    try {
      const b263 = this.game && this.game.assets && this.game.assets.data && this.game.assets.data['mc263-blocks'];
      if (b263) initBlocks263(b263);
    } catch {}
    const chunks = [];
    if (save.regions) {
      for (const name of Object.keys(save.regions)) {
        const dim = name.startsWith('DIM-1/') ? -1 : (name.startsWith('DIM1/') ? 1 : 0);
        try { for (const c of readRegion(decodeBase64(save.regions[name]), dim)) chunks.push(c); } catch {}
      }
    }
    const nameForId = (id) => (regBlocks && regBlocks[id] && regBlocks[id].name) || 'stone';
    const { bytes } = buildWorldArchive({ ...save, name: save.name || w.name }, chunks, { nameForId });
    const blob = new Blob([bytes], { type: 'application/zip' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = String(save.name || w.name || 'world').replace(/[^\w.-]+/g, '_') + '.zip';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }

  importWorld() {
    if (typeof document === 'undefined') return;
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.zip,application/zip';
    input.style.display = 'none';
    document.body.appendChild(input);
    input.onchange = async () => {
      const file = input.files && input.files[0];
      input.remove();
      if (!file) return;
      try {
        const raw = new Uint8Array(await file.arrayBuffer());
        const read = readWorldArchive(raw);
        const list = await loadIndex(this.root);
        const name = read.save.name || (file.name || 'Imported').replace(/\.zip$/i, '');
        const key = 'w' + Date.now().toString(36);
        const regions = {};
        for (const [n, bytes] of read.regions) regions[n] = encodeBase64(bytes);
        const save = {
          ...read.save, name, saveFormat: 2,
          levelDat: encodeBase64(read.levelDat), regions,
          savedChunks: read.chunks.length, saveN: read.save.saveN || 0,
        };
        const kv = kvFolder(this.root);
        if (kv) await kv.set(key, save);
        list.push({
          key, folder: worldFolderFor(list, name), name, seed: save.seed,
          gameMode: save.gameMode || 'survival', difficulty: save.difficulty ?? 2,
          hardcore: !!save.hardcore, allowCheats: !!save.allowCheats,
          generateStructures: save.generateStructures !== false,
          worldType: save.worldType || 'default', generatorOptions: save.generatorOptions || '',
          bonusChest: false, updated: Date.now(),
        });
        await saveIndex(this.root, list);
      } catch (e) { console.error(e); }
      this.game.screens.open(new SingleplayerScreen(this.game, this.parent, this.root));
    };
    input.click();
  }

  select(i) { this.selected = i; }

  async play(w) {
    if (!w) {
      // Never swallow the click: say why nothing happened.
      this.status = this.worlds && this.worlds.length ? tr('selectWorld.noSelection') : tr('selectWorld.none');
      return;
    }
    this.status = '';
    // Stamp last-played so the list re-sorts newest-first (vanilla compareTo).
    try {
      const list = await loadIndex(this.root);
      const e = list.find((x) => x.key === w.key);
      if (e) { e.updated = Date.now(); await saveIndex(this.root, list); }
    } catch {}
    // Vanilla joinWorld shows the working screen while the integrated server boots.
    this.game.screens.open(new WorkingScreen(this.game));
    try {
      await playWorld(this.game, this.root, w);
      // The world is running now: drop the loading screen and this list, even
      // if a late step re-opened one. The old code relied on the loading
      // screen closing itself, so a resume could sit on Select World forever.
      dismissLoadingScreens(this.game);
    } catch (e) {
      console.error(e);
      this.game.screens.open(new SingleplayerScreen(this.game, this.parent, this.root));
    }
  }

  askDelete(w) {
    if (!w) return;
    this.game.screens.open(new ConfirmScreen(this.game, async (yes) => {
      if (yes) {
        const kv = kvFolder(this.root);
        if (kv) { try { await kv.delete(w.key); } catch {} }
        if (wantsPumpkinServer(w)) {
          try { const s = await import('../net/pumpkin-storage.js'); await s.deleteWorldFiles(w.key); } catch {}
        }
        const list = (await loadIndex(this.root)).filter((e) => e.key !== w.key);
        await saveIndex(this.root, list);
      }
      this.game.screens.open(new SingleplayerScreen(this.game, this.parent, this.root));
    }, tr('selectWorld.deleteQuestion'), `'${w.name}' ` + tr('selectWorld.deleteWarning'), tr('selectWorld.deleteButton'), tr('gui.cancel')));
  }

  render(gui, mx, my, partial) {
    gui.dirtBackground();
    const ok = this.worlds && this.selected >= 0 && this.selected < this.worlds.length;
    if (this.selectBtn) this.selectBtn.enabled = !!ok;
    if (this.deleteBtn) this.deleteBtn.enabled = !!ok;
    if (this.renameBtn) this.renameBtn.enabled = !!ok;
    if (this.recreateBtn) this.recreateBtn.enabled = !!ok;
    if (this.list) this.list.render(gui, mx, my);
    gui.textCentered(tr('selectWorld.title'), this.width / 2, 20, 0xffffff, true);
    if (this.worlds && !this.worlds.length) {
      gui.textCentered(tr('selectWorld.none'), this.width / 2, this.height / 2 - 4, 0xa0a0a0, true);
    }
    if (this.status) gui.textCentered(this.status, this.width / 2, this.height - 92, 0xffffa0, true);
    for (const b of this.buttons) b.render(gui, mx, my);
  }

  mouseDown(mx, my, button, e) {
    if (super.mouseDown(mx, my, button)) return true;
    if (this.list && this.list.mouseDown(mx, my, button, e)) {
      // GuiSelectWorld.List.elementClicked: double-click an entry to play it
      if (this.list.dblPlay >= 0) {
        const w = this.worlds[this.list.dblPlay];
        this.list.dblPlay = -1;
        if (w) this.play(w);
        return true;
      }
      return true;
    }
    return false;
  }
  mouseUp(mx, my, button) { super.mouseUp(mx, my, button); if (this.list) this.list.mouseUp(); }
  mouseMove(mx, my) { if (this.list) this.list.mouseMove(mx, my); }
  wheel(d) { if (this.list) this.list.wheel(d); }

  key(e) {
    if (e.code === 'Enter' || e.code === 'NumpadEnter') {
      const w = this.worlds && this.worlds[this.selected];
      if (w) { this.play(w); return true; }
    }
    return super.key(e);
  }
}

// GuiSelectWorld.List: 36px rows, text-only (vanilla draws no icons here):
// display name / "folder (date)" / "mode[, Cheats]".
class WorldList extends SlotList {
  constructor(screen) {
    super(screen, 32, screen.height - 64, 36);
    this.dblPlay = -1;
  }
  size() { return this.screen.worlds ? this.screen.worlds.length : 0; }
  isSelected(i) { return i === this.screen.selected; }
  clicked(i, dbl) {
    this.screen.select(i);
    if (dbl) this.dblPlay = i;
    return true;
  }
  drawSlot(gui, i, x, y, h, mx, my) {
    const w = this.screen.worlds[i];
    if (!w) return;
    const name = (w.name && String(w.name).trim()) ? w.name : tr('selectWorld.world') + ' ' + (i + 1);
    gui.text(name, x + 2, y + 1, 0xffffff, false);
    let date = '';
    try { date = w.updated ? new Date(w.updated).toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' }) : ''; } catch { date = ''; }
    const folder = w.folder || w.key;
    gui.text(date ? folder + ' (' + date + ')' : folder, x + 2, y + 12, 0x808080, false);
    let mode;
    if (w.hardcore) mode = '§4' + t('selectWorld.gameMode.hardcore', 'Hardcore');
    else if (w.gameMode === 'creative') mode = t('selectWorld.gameMode.creative', 'Creative');
    else if (w.gameMode === 'adventure') mode = t('selectWorld.gameMode.adventure', 'Adventure');
    else if (w.gameMode === 'spectator') mode = t('selectWorld.gameMode.spectator', 'Spectator');
    else mode = t('selectWorld.gameMode.survival', 'Survival');
    if (w.allowCheats && !w.hardcore) mode += ', ' + tr('selectWorld.cheats');
    gui.text(mode, x + 2, y + 22, 0x808080, false);
  }
}

// Vanilla GuiRenameWorld: field + stacked Rename/Cancel buttons, no title.
export class RenameWorldScreen extends Screen {
  constructor(game, parent, root, entry) {
    super(game);
    this.parent = parent;
    this.root = root;
    this.entry = entry;
    this.background = 'dirt';
  }
  init() {
    const g = this.game;
    const cx = Math.floor(this.width / 2);
    this.nameField = new TextField(cx - 100, 60, 200, 20, { text: this.entry.name || '', maxLength: 32, focused: true, onEnter: () => this.rename() });
    this.fields.push(this.nameField);
    this.buttons.push(new Button(0, cx - 100, this.height / 4 + 96 + 12, 200, 20, tr('selectWorld.renameButton'), () => this.rename()));
    this.buttons.push(new Button(1, cx - 100, this.height / 4 + 120 + 12, 200, 20, tr('gui.cancel'), () => g.screens.open(this.parent)));
  }
  async rename() {
    try {
      const list = await loadIndex(this.root);
      const e = list.find((x) => x.key === this.entry.key);
      if (e) { e.name = this.nameField.text.trim(); await saveIndex(this.root, list); }
    } catch {}
    this.game.screens.open(new SingleplayerScreen(this.game, this.parent && this.parent.parent, this.root));
  }
}

// ---- 26.3 Create New World / Edit World -------------------------------------
// The real 26.3 Create New World screen has three tabs: Game, World and More.
// Game holds name / game mode / difficulty / allow cheats; World holds world
// type / seed / generate structures / bonus chest / customize; More opens the
// data pack, experiment and game-rule screens. Everything is stored on the
// world entry and saved with the world (same save fields, no format change).

export const GAME_MODE_ORDER = ['survival', 'hardcore', 'creative', 'adventure', 'spectator'];
export const EDIT_MODE_ORDER = ['survival', 'adventure', 'creative', 'spectator'];
export const DIFFICULTY_ORDER = ['peaceful', 'easy', 'normal', 'hard'];
export const WORLD_TYPE_ORDER = ['default', 'flat', 'largeBiomes', 'amplified', 'singleBiome', 'debug'];
export const EXPERIMENT_PACKS = [
  { id: 'minecart_improvements', name: 'Minecart Improvements', desc: 'New minecart physics and fast minecarts.' },
  { id: 'redstone_experiments', name: 'Redstone Experiments', desc: 'Experimental redstone and copper bulb changes.' },
  { id: 'trade_rebalance', name: 'Villager Trade Rebalance', desc: 'New villager trades for every biome.' },
];
export const SINGLE_BIOMES = [
  'plains', 'forest', 'desert', 'taiga', 'snowy_plains', 'jungle', 'swamp',
  'savanna', 'badlands', 'beach', 'birch_forest', 'dark_forest', 'cherry_grove',
  'flower_forest', 'frozen_peaks', 'grove', 'ice_spikes', 'jagged_peaks',
  'lush_caves', 'dripstone_caves', 'mangrove_swamp', 'meadow', 'mushroom_fields',
  'ocean', 'warm_ocean', 'lukewarm_ocean', 'cold_ocean', 'deep_ocean',
  'deep_lukewarm_ocean', 'deep_cold_ocean', 'deep_frozen_ocean', 'frozen_ocean',
  'old_growth_birch_forest', 'old_growth_pine_taiga', 'old_growth_spruce_taiga',
  'snowy_beach', 'snowy_slopes', 'snowy_taiga', 'sparse_jungle', 'stony_peaks',
  'stony_shore', 'sunflower_plains', 'windswept_forest', 'windswept_hills',
  'windswept_gravelly_hills', 'windswept_savanna',
];
const GAME_RULE_LABELS = {
  commandBlockOutput: 'Command Block Output', doDaylightCycle: 'Do Daylight Cycle',
  doEntityDrops: 'Do Entity Drops', doFireTick: 'Do Fire Tick',
  doMobLoot: 'Do Mob Loot', doMobSpawning: 'Do Mob Spawning',
  doTileDrops: 'Do Tile Drops', keepInventory: 'Keep Inventory',
  logAdminCommands: 'Log Admin Commands', mobGriefing: 'Mob Griefing',
  naturalRegeneration: 'Natural Regeneration', randomTickSpeed: 'Random Tick Speed',
  reducedDebugInfo: 'Reduced Debug Info', sendCommandFeedback: 'Send Command Feedback',
  showDeathMessages: 'Show Death Messages',
};
const SPEED_STEPS = [0, 1, 2, 3, 5, 10, 20, 50, 100, 200, 500, 1000];

export function ruleLabel(key) {
  if (GAME_RULE_LABELS[key]) return GAME_RULE_LABELS[key];
  return String(key).replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, (c) => c.toUpperCase());
}
export function formatRuleValue(v) { return typeof v === 'boolean' ? (v ? 'ON' : 'OFF') : String(v); }
function nextSpeed(v) {
  const i = SPEED_STEPS.indexOf(Number(v));
  return i < 0 ? 3 : SPEED_STEPS[(i + 1) % SPEED_STEPS.length];
}
export function worldTypeName(id) {
  const key = 'generator.' + id;
  const s = tr(key);
  if (s !== key) return s;
  return { default: 'Default', flat: 'Superflat', largeBiomes: 'Large Biomes', amplified: 'AMPLIFIED', singleBiome: 'Single Biome', debug: 'Debug Mode', customized: 'Customized' }[id] || id;
}
export function gameModeDisplay(mode) {
  if (mode === 'hardcore') return tr('selectWorld.gameMode.hardcore');
  if (mode === 'creative') return tr('selectWorld.gameMode.creative');
  if (mode === 'adventure') return t('selectWorld.gameMode.adventure', 'Adventure');
  if (mode === 'spectator') return t('selectWorld.gameMode.spectator', 'Spectator');
  return tr('selectWorld.gameMode.survival');
}
export function difficultyDisplay(d) { return ['Peaceful', 'Easy', 'Normal', 'Hard'][d] || 'Normal'; }
export function biomeDisplay(id) {
  const bare = String(id || 'minecraft:plains').replace(/^minecraft:/, '');
  return bare.split('_').map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
}
function expName(id) { const e = EXPERIMENT_PACKS.find((x) => x.id === id); return e ? e.name : id; }
function menuMetrics(scr) {
  const g = scr.game;
  const touch = !!(g && ((g.settings && g.settings.touchscreen) || (g.touch && g.touch.active)));
  const bh = touch ? 30 : 20;
  const fh = touch ? 28 : 20;
  const gap = touch ? 6 : 4;
  const panelW = Math.max(200, Math.min(310, scr.width - 16));
  const twoCol = panelW >= 280;
  const colW = twoCol ? Math.floor((panelW - 10) / 2) : panelW;
  const cx = Math.floor(scr.width / 2);
  const x0 = cx - Math.floor(panelW / 2);
  const x1 = twoCol ? x0 + panelW - colW : x0;
  return { touch, bh, fh, gap, panelW, twoCol, colW, cx, x0, x1 };
}
function editWorldKv(scr) {
  const k = kvFolder(scr.root);
  if (k) return k;
  if (scr.liveServer && scr.liveServer.kv) return scr.liveServer.kv;
  const ls = scr.game && scr.game.localServer;
  return (ls && ls.kv) || null;
}

export class CreateWorldScreen extends Screen {
  static WORLD_TYPES = ['default', 'flat', 'largeBiomes', 'amplified', 'singleBiome', 'debug', 'customized'];
  static CREATABLE = {
    default: true, flat: true, largeBiomes: true, amplified: true,
    singleBiome: true, debug: true, customized: true,
  };
  constructor(game, parent, root, opts) {
    super(game);
    this.parent = parent;
    this.root = root;
    this.background = 'dirt';
    this.page = 'game';
    this.mode = 'survival';
    this.hardcore = false;
    this.difficulty = 2;
    this.allowCheats = false;
    this.cheatsTouched = false;
    this.difficultyTouched = false;
    this.mapFeatures = true;
    this.worldType = 'default';
    this.generatorOptions = '';
    this.singleBiome = 'minecraft:plains';
    this.bonus = false;
    this.realServer = false;
    this.more = false;
    this.rules = { ...GAME_RULE_DEFAULTS };
    this.experiments = [];
    this.dataPacks = ['vanilla'];
    this.worldName = tr('selectWorld.newWorld');
    this.seedText = '';
    this.pendingSeed = null;
    this._warmTimer = null;
    this._warmSig = '';
    this.copyName = undefined;
    this.copySeed = null;
    if (opts && opts.copyOf) {
      const w = opts.copyOf;
      this.worldName = t('selectWorld.newWorld.copyOf', 'Copy of %s').replace('%s', w.name || '');
      this.seedText = (w.seed !== undefined && w.seed !== null) ? String(w.seed) : '';
      this.mapFeatures = w.generateStructures !== false;
      this.allowCheats = w.allowCheats !== undefined ? !!w.allowCheats : false;
      this.cheatsTouched = true;
      if (typeof w.worldType === 'string' && CreateWorldScreen.CREATABLE[w.worldType]) this.worldType = w.worldType;
      if (typeof w.generatorOptions === 'string') this.generatorOptions = w.generatorOptions;
      if (w.worldType === 'singleBiome') this.singleBiome = this.generatorOptions || 'minecraft:plains';
      this.difficulty = w.difficulty !== undefined && Number.isFinite(+w.difficulty) ? Math.max(0, Math.min(3, +w.difficulty | 0)) : 2;
      this.difficultyTouched = w.difficulty !== undefined;
      this.hardcore = !!w.hardcore;
      this.mode = w.hardcore ? 'hardcore'
        : (w.gameMode === 'adventure' || w.gameMode === 'spectator' || w.gameMode === 'creative') ? w.gameMode : 'survival';
      if (this.worldType === 'debug') this.mode = 'spectator';
      if (this.hardcore) { this.hardcore = true; this.difficulty = 3; }
      this.bonus = !!w.bonusChest;
      this.realServer = wantsPumpkinServer(w);
      if (w.rules && typeof w.rules === 'object') this.rules = { ...GAME_RULE_DEFAULTS, ...w.rules };
      if (Array.isArray(w.experiments)) this.experiments = [...w.experiments];
      if (Array.isArray(w.dataPacks) && w.dataPacks.length) this.dataPacks = [...w.dataPacks];
    }
    void opts;
  }

  isDebug() { return this.worldType === 'debug'; }
  isHardcore() { return this.mode === 'hardcore' && !this.isDebug(); }
  effectiveMode() {
    if (this.isDebug()) return 'spectator';
    return this.hardcore ? 'survival' : this.mode;
  }
  effectiveCheats() {
    if (this.isDebug()) return true;
    if (this.hardcore) return false;
    return !!this.allowCheats;
  }
  effectiveBonus() {
    if (this.isHardcore() || this.isDebug()) return false;
    return !!this.bonus;
  }
  effectiveGeneratorOptions() {
    if (this.worldType === 'flat' || this.worldType === 'singleBiome' || this.worldType === 'customized') {
      const s = this.generatorOptions || '';
      if (this.worldType === 'singleBiome') return s || this.singleBiome || 'minecraft:plains';
      return s;
    }
    return '';
  }
  modeButtonLabel() {
    return tr('selectWorld.gameMode') + ': ' + gameModeDisplay(this.hardcore && !this.isDebug() ? 'hardcore' : this.effectiveMode());
  }
  typeName(id) { return worldTypeName(id); }

  setPage(p) {
    if (this.page === p) return;
    if (this.nameField) this.worldName = this.nameField.text;
    if (this.seedField) this.seedText = this.seedField.text;
    this.page = p;
    this.more = p === 'more';
    this.buttons = []; this.fields = [];
    this.init();
  }

  updateLabels() {
    const hc = this.isHardcore();
    if (this.modeBtn) {
      this.modeBtn.label = this.modeButtonLabel();
      this.modeBtn.enabled = !this.isDebug();
    }
    if (this.diffBtn) {
      this.diffBtn.label = t('selectWorld.difficulty', 'Difficulty') + ': ' + (hc ? 'Hard' : difficultyDisplay(this.difficulty));
      this.diffBtn.enabled = !hc;
    }
    if (this.cheatsBtn) {
      this.cheatsBtn.label = tr('selectWorld.allowCommands') + ': ' + (this.effectiveCheats() ? 'ON' : 'OFF');
      this.cheatsBtn.enabled = !hc && !this.isDebug();
    }
    if (this.typeBtn) this.typeBtn.label = tr('selectWorld.mapType') + ': ' + worldTypeName(this.worldType);
    if (this.featuresBtn) this.featuresBtn.label = tr('selectWorld.mapFeatures') + ': ' + (this.mapFeatures ? 'ON' : 'OFF');
    if (this.bonusBtn) {
      this.bonusBtn.label = tr('selectWorld.bonusItems') + ': ' + (this.effectiveBonus() ? 'ON' : 'OFF');
      this.bonusBtn.enabled = !hc && !this.isDebug();
    }
    if (this.customizeBtn) {
      this.customizeBtn.label = tr('selectWorld.customizeType');
      this.customizeBtn.enabled = this.worldType === 'flat' || this.worldType === 'singleBiome' || this.worldType === 'customized';
    }
    if (this.dpBtn) this.dpBtn.label = 'Data Packs';
    if (this.expBtn) this.expBtn.label = 'Experiments';
    if (this.rulesBtn) this.rulesBtn.label = 'Game Rules';
    if (this.serverBtn) this.serverBtn.label = 'Server: ' + (this.realServer ? 'Pumpkin WASM (real server)' : 'JS singleplayer (default)');
    if (this.tabBtns) for (const [id, b] of Object.entries(this.tabBtns)) b.enabled = id !== this.page;
    if (this.createBtn && this.nameField) this.createBtn.enabled = this.nameField.text.trim().length > 0;
  }

  init() {
    const g = this.game;
    const m = menuMetrics(this);
    this.ui = m;
    const { touch, bh, fh, gap, panelW, twoCol, colW, x0, x1 } = m;
    if (!this.existing) loadIndex(this.root).then((list) => { this.existing = list; });

    const tabY = touch ? 30 : 25;
    const tabH = touch ? 28 : 20;
    const tabW = Math.floor((panelW - 2 * gap) / 3);
    this.tabBtns = {};
    const tabs = [['game', 'Game'], ['world', 'World'], ['more', 'More']];
    tabs.forEach(([id, label], i) => {
      const b = new Button(100 + i, x0 + i * (tabW + gap), tabY, tabW, tabH, label, () => this.setPage(id));
      this.tabBtns[id] = b;
      this.buttons.push(b);
    });
    const contentY = tabY + tabH + (touch ? 14 : 8);
    this.contentY = contentY;

    if (this.page === 'game') this.initGame(m, contentY);
    else if (this.page === 'world') this.initWorld(m, contentY);
    else this.initMore(m, contentY);

    const fy = this.height - (touch ? 38 : 28);
    if (twoCol) {
      this.createBtn = new Button(0, x0, fy, colW, bh, tr('selectWorld.create'), () => this.create());
      this.buttons.push(this.createBtn);
      this.buttons.push(new Button(1, x1, fy, colW, bh, tr('gui.cancel'), () => g.screens.open(this.parent)));
    } else {
      this.createBtn = new Button(0, x0, this.height - (2 * bh + gap + 8), panelW, bh, tr('selectWorld.create'), () => this.create());
      this.buttons.push(this.createBtn);
      this.buttons.push(new Button(1, x0, this.height - (bh + 8), panelW, bh, tr('gui.cancel'), () => g.screens.open(this.parent)));
    }
    this.more = this.page === 'more';
    this.updateLabels();
    // Pick the blank-seed value once when the screen opens, then warm that
    // candidate while the player names the world/types a seed. The seed is
    // still a fresh random seed, same distribution and same seed->worldgen.
    if (this.pendingSeed === null) {
      const raw = this.seedField ? this.seedField.text : this.seedText;
      this.pendingSeed = raw && String(raw).trim() ? null : seedFromText('');
    }
    this.scheduleWarmRetarget();
  }

  warmEntryForSeed(seed) {
    const hardcore = this.isHardcore();
    const mode = this.effectiveMode();
    return {
      key: '__warm_create__', folder: 'Warmup',
      name: (this.nameField ? this.nameField.text : this.worldName) || 'Warmup',
      seed,
      gameMode: hardcore ? 'survival' : mode,
      difficulty: hardcore ? 3 : (this.difficulty | 0),
      hardcore,
      allowCheats: this.effectiveCheats(),
      generateStructures: !!this.mapFeatures,
      worldType: this.worldType,
      generatorOptions: this.effectiveGeneratorOptions(),
      bonusChest: this.effectiveBonus(),
      rules: { ...this.rules },
      experiments: [...this.experiments],
      dataPacks: [...this.dataPacks],
      updated: Date.now(),
    };
  }

  scheduleWarmRetarget(delay = 250) {
    if (this._warmTimer) { clearTimeout(this._warmTimer); this._warmTimer = null; }
    const run = () => {
      this._warmTimer = null;
      if (this.realServer) return;
      try {
        const raw = this.seedField ? this.seedField.text : this.seedText;
        const text = raw === undefined || raw === null ? '' : String(raw);
        const seed = text.trim() ? seedFromText(text) : (this.pendingSeed !== null ? this.pendingSeed : (this.pendingSeed = seedFromText('')));
        const entry = this.warmEntryForSeed(seed);
        const sig = JSON.stringify([seed, entry.worldType, entry.generatorOptions, entry.gameMode, entry.difficulty, entry.hardcore, entry.allowCheats, entry.generateStructures, entry.bonusChest]);
        if (sig === this._warmSig) return;
        this._warmSig = sig;
        const g = this.game;
        const root = this.root;
        Promise.resolve().then(() => retargetTitleWarmup(g, entry, null, { root, pregen: true, spawnRadius: 2 })).catch(() => {});
      } catch {}
    };
    if (delay > 0) this._warmTimer = setTimeout(run, delay);
    else run();
  }

  initGame(m, y) {
    const { touch, bh, fh, gap, panelW, twoCol, colW, x0, x1 } = m;
    this.nameField = new TextField(x0, y + 11, panelW, fh, {
      text: this.worldName, maxLength: 32, focused: true,
      onChange: (v) => { this.worldName = v; if (this.createBtn) this.createBtn.enabled = v.trim().length > 0; },
      onEnter: () => this.create(),
    });
    this.fields.push(this.nameField);
    const row1 = y + 11 + fh + (touch ? 18 : 12);
    this.modeBtn = new Button(2, x0, row1, colW, bh, '', () => this.cycleMode());
    this.diffBtn = new Button(12, twoCol ? x1 : x0, twoCol ? row1 : row1 + bh + gap, colW, bh, '', () => this.cycleDifficulty());
    this.buttons.push(this.modeBtn, this.diffBtn);
    const row2 = twoCol ? row1 + bh + gap : row1 + 2 * (bh + gap);
    this.row2Y = row2;
    this.cheatsBtn = new Button(6, x0, row2, colW, bh, '', () => {
      if (this.isHardcore() || this.isDebug()) return;
      this.cheatsTouched = true;
      this.allowCheats = !this.allowCheats;
      this.updateLabels();
    });
    this.buttons.push(this.cheatsBtn);
  }

  initWorld(m, y) {
    const { touch, bh, fh, gap, panelW, twoCol, colW, x0, x1 } = m;
    this.typeBtn = new Button(5, x0, y, panelW, bh, '', () => this.cycleType());
    this.buttons.push(this.typeBtn);
    this.worldInfoTop = y + bh + 3;
    let cur = y + bh + (touch ? 14 : 8);
    if (this.worldType === 'amplified') cur += touch ? 24 : 18;
    this.seedLabelY = cur;
    const sfY = cur + 10;
    this.seedField = new TextField(x0, sfY, panelW, fh, {
      text: this.seedText, maxLength: 32, focused: true,
      onChange: (v) => { this.seedText = v; if (String(v).trim()) this.pendingSeed = null; this.scheduleWarmRetarget(); },
      onEnter: () => this.create(),
    });
    this.fields.push(this.seedField);
    const rowY = sfY + fh + (touch ? 26 : 16);
    this.featuresBtn = new Button(4, x0, rowY, colW, bh, '', () => { this.mapFeatures = !this.mapFeatures; this.updateLabels(); });
    this.bonusBtn = new Button(7, twoCol ? x1 : x0, twoCol ? rowY : rowY + bh + gap, colW, bh, '', () => {
      if (this.isHardcore() || this.isDebug()) return;
      this.bonus = !this.bonus;
      this.updateLabels();
    });
    this.buttons.push(this.featuresBtn, this.bonusBtn);
    const custY = (twoCol ? rowY : rowY + 2 * (bh + gap)) + bh + gap;
    this.customizeBtn = new Button(8, x0, custY, panelW, bh, '', () => this.openCustomize());
    this.buttons.push(this.customizeBtn);
  }

  initMore(m, y) {
    const { bh, gap, panelW, x0 } = m;
    this.dpBtn = new Button(20, x0, y, panelW, bh, 'Data Packs', () => this.game.screens.open(new DataPacksScreen(this.game, this)));
    this.expBtn = new Button(21, x0, y + bh + gap, panelW, bh, 'Experiments', () => this.game.screens.open(new ExperimentsScreen(this.game, this)));
    this.rulesBtn = new Button(22, x0, y + 2 * (bh + gap), panelW, bh, 'Game Rules', () => this.game.screens.open(new GameRulesScreen(this.game, this)));
    this.serverBtn = new Button(23, x0, y + 3 * (bh + gap), panelW, bh, '', () => {
      this.realServer = !this.realServer;
      this.updateLabels();
      if (this.realServer) { try { cancelTitleWarmup('pumpkin server selected'); } catch {} }
      else this.scheduleWarmRetarget(0);
    });
    this.buttons.push(this.dpBtn, this.expBtn, this.rulesBtn, this.serverBtn);
  }

  cycleType() {
    const order = WORLD_TYPE_ORDER;
    let i = order.indexOf(this.worldType);
    if (i < 0) i = 0;
    const prev = this.worldType;
    for (let n = 0; n < order.length; n++) {
      i = (i + 1) % order.length;
      if (CreateWorldScreen.CREATABLE[order[i]]) break;
    }
    if (this.worldType === 'debug' && prev !== 'debug') {
      this._preDebugMode = this.mode === 'hardcore' ? 'survival' : this.mode;
    }
    this.worldType = order[i];
    if (this.worldType === 'debug') {
      if (prev !== 'debug') this._preDebugMode = this._preDebugMode || (this.mode === 'hardcore' ? 'survival' : this.mode);
      this.mode = 'spectator';
      this.hardcore = false;
      this.generatorOptions = '';
    } else if (prev === 'debug' && this._preDebugMode) {
      this.mode = this._preDebugMode;
      this.hardcore = this.mode === 'hardcore';
      if (this.hardcore) this.difficulty = 3;
      this._preDebugMode = null;
      if (this.worldType === 'singleBiome') { this.singleBiome = this.singleBiome || 'minecraft:plains'; this.generatorOptions = this.singleBiome; }
      else if (this.worldType === 'flat') this.generatorOptions = '';
      else if (this.worldType === 'singleBiome') this.generatorOptions = this.singleBiome || 'minecraft:plains';
      else if (this.worldType !== 'customized') this.generatorOptions = '';
    } else if (this.worldType === 'flat') {
      this.generatorOptions = '';
    } else if (this.worldType === 'singleBiome') {
      this.singleBiome = this.singleBiome || 'minecraft:plains';
      this.generatorOptions = this.singleBiome;
    } else if (this.worldType !== 'customized') {
      this.generatorOptions = '';
    }
    this.buttons = []; this.fields = [];
    this.init();
  }

  cycleMode() {
    if (this.isDebug()) return;
    const order = GAME_MODE_ORDER;
    let i = order.indexOf(this.mode);
    if (i < 0) i = 0;
    const prev = this.mode;
    this.mode = order[(i + 1) % order.length];
    if (this.mode === 'hardcore') {
      if (!this.cheatsTouched) this.allowCheats = false;
      this._preHardcoreDifficulty = this.difficulty;
      this.hardcore = true;
      this.difficulty = 3;
    } else {
      this.hardcore = false;
      if (prev === 'hardcore' && !this.difficultyTouched && this._preHardcoreDifficulty !== undefined) this.difficulty = this._preHardcoreDifficulty;
      if (!this.cheatsTouched) this.allowCheats = this.mode === 'creative';
    }
    this.updateLabels();
  }

  cycleDifficulty() {
    if (this.isHardcore()) return;
    this.difficulty = (this.difficulty + 1) % 4;
    this.difficultyTouched = true;
    this.updateLabels();
  }

  gameModeLines() {
    if (this.isDebug()) return [
      t('selectWorld.gameMode.spectator.line1', 'Fly around and observe the world without interacting'),
      'Debug Mode',
    ];
    const mode = this.mode;
    if (mode === 'adventure') return [
      t('selectWorld.gameMode.adventure.line1', 'Explore and adventure, but you cannot break blocks'),
      t('selectWorld.gameMode.adventure.line2', 'Adventure'),
    ];
    if (mode === 'spectator') return [
      t('selectWorld.gameMode.spectator.line1', 'Fly around and observe the world without interacting'),
      t('selectWorld.gameMode.spectator.line2', 'Spectator'),
    ];
    return [
      t('selectWorld.gameMode.' + mode + '.line1', ''),
      t('selectWorld.gameMode.' + mode + '.line2', ''),
    ];
  }

  openCustomize() {
    if (this.worldType === 'flat') this.game.screens.open(new FlatCustomizeScreen(this.game, this));
    else if (this.worldType === 'customized') this.game.screens.open(new CustomizeWorldScreen(this.game, this));
    else if (this.worldType === 'singleBiome') this.game.screens.open(new SingleBiomeScreen(this.game, this));
  }

  async create() {
    const displayName = (this.nameField ? this.nameField.text : this.worldName).trim();
    if (!displayName) return;
    const seedInput = this.seedField ? this.seedField.text : this.seedText;
    let seed;
    if (seedInput !== undefined && seedInput !== null && String(seedInput).trim() !== '') seed = seedFromText(seedInput);
    else seed = this.pendingSeed !== null ? this.pendingSeed : seedFromText('');
    if (this._warmTimer) { clearTimeout(this._warmTimer); this._warmTimer = null; }
    const list = await loadIndex(this.root);
    const folder = worldFolderFor(list, displayName);
    const hardcore = this.isHardcore();
    const mode = this.effectiveMode();
    const entry = {
      key: 'w' + Date.now().toString(36), folder, name: displayName, seed,
      gameMode: hardcore ? 'survival' : mode,
      difficulty: hardcore ? 3 : (this.difficulty | 0),
      hardcore,
      allowCheats: this.effectiveCheats(),
      generateStructures: !!this.mapFeatures,
      worldType: this.worldType,
      generatorOptions: this.effectiveGeneratorOptions(),
      bonusChest: this.effectiveBonus(),
      rules: { ...this.rules },
      experiments: [...this.experiments],
      dataPacks: [...this.dataPacks],
      updated: Date.now(),
    };
    entry.realServer = !!this.realServer;
    entry.server = this.realServer ? 'pumpkin' : 'js';
    entry.flatPreset = mapFlatPreset({ generatorOptions: entry.generatorOptions, worldType: entry.worldType });
    entry.singleBiome = mapSingleBiome({ generatorOptions: entry.generatorOptions, worldType: entry.worldType });
    list.push({ ...entry, rules: { ...entry.rules }, experiments: [...entry.experiments], dataPacks: [...entry.dataPacks] });
    await saveIndex(this.root, list);
    this.game.screens.open(new WorkingScreen(this.game));
    try {
      await playWorld(this.game, this.root, entry);
      dismissLoadingScreens(this.game);
    } catch (e) {
      console.error(e);
      this.game.screens.open(this.parent);
    }
  }

  render(gui, mx, my, partial) {
    if (this.createBtn && this.nameField) this.createBtn.enabled = this.nameField.text.trim().length > 0;
    gui.dirtBackground();
    this.renderContent(gui, mx, my, partial);
    for (const b of this.buttons) if (b.visible !== false) b.render(gui, mx, my);
    for (const f of this.fields) f.render(gui);
  }

  renderContent(gui) {
    const m = this.ui || menuMetrics(this);
    const { touch, fh, bh, gap, panelW, x0 } = m;
    const cx = this.width / 2;
    gui.textCentered(tr('selectWorld.create'), cx, touch ? 12 : 9, 0xffffff, true);
    if (this.page === 'game' && this.nameField) {
      gui.text(tr('selectWorld.enterName'), x0, this.contentY, 0xa0a0a0, false);
      const fold = worldFolderFor(this.existing || [], (this.nameField.text.trim() || 'World'));
      gui.text(tr('selectWorld.resultFolder') + ' ' + gui.font.trimToWidth(fold, panelW), x0, this.nameField.y + fh + (touch ? 7 : 2), 0x808080, false);
      const [l1, l2] = this.gameModeLines();
      const ly = this.row2Y + bh + 6;
      gui.text(gui.font.trimToWidth(l1, panelW), x0, ly, 0xa0a0a0, false);
      gui.text(l2, x0, ly + (touch ? 12 : 10), 0x808080, false);
      if (this.isDebug()) gui.text('Debug worlds lock the game mode to Spectator.', x0, ly + (touch ? 24 : 20), 0x808080, false);
    }
    if (this.page === 'world' && this.seedField) {
      if (this.worldType === 'amplified') {
        const info = t('generator.amplified.info', 'Amplified worlds generate extreme terrain and are not recommended for low-end devices.');
        let y = this.worldInfoTop;
        for (const line of gui.font.wrap(info, panelW)) { gui.text(line, x0, y, 0x808080, false); y += 9; }
      }
      gui.text(tr('selectWorld.enterSeed'), x0, this.seedLabelY, 0xa0a0a0, false);
      gui.text(tr('selectWorld.seedInfo'), x0, this.seedField.y + fh + 3, 0x808080, false);
      if (this.customizeBtn) {
        let cy = this.customizeBtn.y + bh + 5;
        if (this.worldType === 'singleBiome') gui.text('Biome: ' + biomeDisplay(this.effectiveGeneratorOptions()), x0, cy, 0xa0a0a0, false);
        else if (this.worldType === 'flat') gui.text('Flat preset: ' + (this.generatorOptions ? 'Custom' : 'Default'), x0, cy, 0x808080, false);
        else if (this.worldType === 'debug') gui.text('Debug Mode is locked to Spectator with cheats on.', x0, cy, 0x808080, false);
      }
    }
    if (this.page === 'more' && this.rulesBtn) {
      let y = (this.serverBtn ? this.serverBtn.y : this.rulesBtn.y) + bh + 12;
      const dp = ['Vanilla', ...this.dataPacks.filter((x) => x !== 'vanilla').map(expName)];
      gui.text(gui.font.trimToWidth('Data Packs: ' + dp.join(', ') + ' (enabled)', panelW), x0, y, 0xa0a0a0, false);
      y += 11;
      const exp = this.experiments.length ? this.experiments.map(expName).join(', ') + ' (enabled)' : 'None enabled';
      for (const line of gui.font.wrap('Experiments: ' + exp, panelW)) { gui.text(line, x0, y, 0xa0a0a0, false); y += 10; }
      y += 2;
      const changed = Object.keys(GAME_RULE_DEFAULTS).filter((k) => this.rules[k] !== GAME_RULE_DEFAULTS[k]).length;
      gui.text('Game Rules: ' + (changed ? changed + ' changed from default' : 'Default'), x0, y, 0x808080, false);
      y += 12;
      for (const line of gui.font.wrap('Data packs and experiments apply when this world is created.', panelW)) {
        gui.text(line, x0, y, 0x808080, false);
        y += 10;
      }
    }
  }

  key(e) {
    if ((e.code === 'Enter' || e.code === 'NumpadEnter') && (!this.nameField || !this.nameField.focused) && (!this.seedField || !this.seedField.focused)) {
      this.create();
      return true;
    }
    return super.key(e);
  }
}

// ---- Edit World -------------------------------------------------------------
// Renames the world and changes the options the running local server can apply
// live (game mode, difficulty, cheats, game rules). Seed, world type, terrain,
// structures, bonus chest, experiments and data packs are creation settings;
// they are shown read-only with their saved values.
export class EditWorldScreen extends Screen {
  static stateFrom(e) {
    const x = (e && typeof e === 'object') ? e : {};
    const hardcore = !!x.hardcore;
    let gm;
    if (typeof x.gameMode === 'string') gm = x.gameMode;
    else gm = gameModeName(gameModeId(x.gameMode));
    if (!['survival', 'creative', 'adventure', 'spectator'].includes(gm)) gm = 'survival';
    if (hardcore) gm = 'survival';
    const wt = CreateWorldScreen.CREATABLE[x.worldType] ? x.worldType : 'default';
    const d = x.difficulty !== undefined && Number.isFinite(+x.difficulty) ? Math.max(0, Math.min(3, +x.difficulty | 0)) : 2;
    return {
      name: x.name || tr('selectWorld.newWorld'),
      seed: x.seed !== undefined && x.seed !== null ? String(x.seed) : '',
      gameMode: gm, hardcore, difficulty: hardcore ? 3 : d,
      allowCheats: hardcore ? false : (x.allowCheats !== undefined ? !!x.allowCheats : gm === 'creative'),
      worldType: wt,
      generatorOptions: typeof x.generatorOptions === 'string' ? x.generatorOptions : '',
      generateStructures: x.generateStructures !== false,
      bonusChest: !hardcore && !!x.bonusChest,
      experiments: Array.isArray(x.experiments) ? [...x.experiments] : [],
      dataPacks: Array.isArray(x.dataPacks) && x.dataPacks.length ? [...x.dataPacks] : ['vanilla'],
      rules: { ...GAME_RULE_DEFAULTS, ...(x.rules && typeof x.rules === 'object' ? x.rules : {}) },
    };
  }
  constructor(game, parent, root, entry, liveServer = null) {
    super(game);
    this.parent = parent;
    this.liveServer = liveServer || null;
    this.root = root || (this.liveServer && this.liveServer.root) || {};
    this.entry = entry || (this.liveServer && this.liveServer.meta) || {};
    this.background = 'dirt';
    this.state = EditWorldScreen.stateFrom(this.entry);
    this.status = '';
    this._dirty = false;
    this._loaded = false;
  }
  get rules() { return this.state.rules; }
  set rules(v) { this.state.rules = v; }
  effectiveMode() { return this.state.hardcore ? 'survival' : this.state.gameMode; }

  async hydrate() {
    const kv = editWorldKv(this);
    if (!kv || !this.entry.key) return;
    try {
      const saved = await kv.get(this.entry.key);
      if (!saved || typeof saved !== 'object') return;
      const merged = { ...this.entry, ...saved };
      if (!saved.name && this.entry.name) merged.name = this.entry.name;
      const next = EditWorldScreen.stateFrom(merged);
      if (this._dirty) return;
      this.state = next;
      if (this.game.screens.current === this) {
        this.buttons = []; this.fields = [];
        this.init();
      }
    } catch { /* keep entry values */ }
  }

  init() {
    const g = this.game;
    const m = menuMetrics(this);
    this.ui = m;
    const { touch, bh, fh, gap, panelW, twoCol, colW, x0, x1 } = m;
    const fieldY = touch ? 48 : 38;
    this.nameLabelY = fieldY - (touch ? 11 : 10);
    this.nameField = new TextField(x0, fieldY, panelW, fh, {
      text: this.state.name, maxLength: 32, focused: true,
      onChange: (v) => { this.state.name = v; this._dirty = true; if (this.saveBtn) this.saveBtn.enabled = v.trim().length > 0; },
      onEnter: () => this.save(),
    });
    this.fields.push(this.nameField);
    const row1 = fieldY + fh + (touch ? 18 : 12);
    this.modeBtn = new Button(2, x0, row1, colW, bh, '', () => this.cycleMode());
    this.diffBtn = new Button(12, twoCol ? x1 : x0, twoCol ? row1 : row1 + bh + gap, colW, bh, '', () => this.cycleDifficulty());
    const row2 = twoCol ? row1 + bh + gap : row1 + 2 * (bh + gap);
    this.cheatsBtn = new Button(6, x0, row2, colW, bh, '', () => {
      if (this.state.hardcore) return;
      this.state.allowCheats = !this.state.allowCheats;
      this._dirty = true;
      this.updateLabels();
    });
    this.rulesBtn = new Button(22, twoCol ? x1 : x0, twoCol ? row2 : row2 + bh + gap, colW, bh, 'Game Rules', () => g.screens.open(new GameRulesScreen(g, this)));
    this.buttons.push(this.modeBtn, this.diffBtn, this.cheatsBtn, this.rulesBtn);
    this.infoY = (twoCol ? row2 : row2 + 2 * (bh + gap)) + bh + (touch ? 14 : 10);

    const fy = this.height - (touch ? 38 : 28);
    if (twoCol) {
      this.saveBtn = new Button(0, x0, fy, colW, bh, 'Save Changes', () => this.save());
      this.buttons.push(this.saveBtn);
      this.buttons.push(new Button(1, x1, fy, colW, bh, tr('gui.cancel'), () => this.closeToParent()));
    } else {
      this.saveBtn = new Button(0, x0, this.height - (2 * bh + gap + 8), panelW, bh, 'Save Changes', () => this.save());
      this.buttons.push(this.saveBtn);
      this.buttons.push(new Button(1, x0, this.height - (bh + 8), panelW, bh, tr('gui.cancel'), () => this.closeToParent()));
    }
    this.updateLabels();
    if (!this._loaded) { this._loaded = true; this.hydrate(); }
  }

  updateLabels() {
    const hc = this.state.hardcore;
    if (this.modeBtn) {
      this.modeBtn.label = tr('selectWorld.gameMode') + ': ' + (hc ? 'Hardcore (locked)' : gameModeDisplay(this.state.gameMode));
      this.modeBtn.enabled = !hc;
    }
    if (this.diffBtn) {
      this.diffBtn.label = t('selectWorld.difficulty', 'Difficulty') + ': ' + (hc ? 'Hard' : difficultyDisplay(this.state.difficulty));
      this.diffBtn.enabled = !hc;
    }
    if (this.cheatsBtn) {
      this.cheatsBtn.label = tr('selectWorld.allowCommands') + ': ' + (hc ? 'OFF (locked)' : (this.state.allowCheats ? 'ON' : 'OFF'));
      this.cheatsBtn.enabled = !hc;
    }
    if (this.rulesBtn) this.rulesBtn.label = 'Game Rules';
    if (this.saveBtn && this.nameField) this.saveBtn.enabled = this.nameField.text.trim().length > 0;
  }

  cycleMode() {
    if (this.state.hardcore) return;
    const order = EDIT_MODE_ORDER;
    let i = order.indexOf(this.state.gameMode);
    if (i < 0) i = 0;
    this.state.gameMode = order[(i + 1) % order.length];
    this._dirty = true;
    this.updateLabels();
  }
  cycleDifficulty() {
    if (this.state.hardcore) return;
    this.state.difficulty = (this.state.difficulty + 1) % 4;
    this._dirty = true;
    this.updateLabels();
  }

  infoLines() {
    const s = this.state;
    const wt = worldTypeName(s.worldType) + (s.worldType === 'singleBiome' ? ' (' + biomeDisplay(s.generatorOptions || 'minecraft:plains') + ')' : '');
    const dp = ['Vanilla', ...s.dataPacks.filter((x) => x !== 'vanilla').map(expName)].join(', ');
    const exp = s.experiments.length ? s.experiments.map(expName).join(', ') : 'None';
    return [
      'Seed: ' + (s.seed || 'Random'),
      'World Type: ' + wt + ' (locked)',
      'Generate Structures: ' + (s.generateStructures ? 'ON' : 'OFF') + '   Bonus Chest: ' + (s.bonusChest ? 'ON' : 'OFF'),
      'Data Packs: ' + dp,
      'Experiments: ' + exp,
    ];
  }

  render(gui, mx, my, partial) {
    if (this.saveBtn && this.nameField) this.saveBtn.enabled = this.nameField.text.trim().length > 0;
    gui.dirtBackground();
    this.renderContent(gui, mx, my, partial);
    for (const b of this.buttons) if (b.visible !== false) b.render(gui, mx, my);
    for (const f of this.fields) f.render(gui);
  }

  renderContent(gui) {
    const m = this.ui || menuMetrics(this);
    const { touch, panelW, x0 } = m;
    const cx = this.width / 2;
    gui.textCentered(t('selectWorld.editTitle', 'Edit World'), cx, touch ? 14 : 10, 0xffffff, true);
    gui.text(tr('selectWorld.enterName'), x0, this.nameLabelY, 0xa0a0a0, false);
    let y = this.infoY;
    const step = touch ? 12 : 10;
    for (const line of this.infoLines()) {
      for (const part of gui.font.wrap(line, panelW)) {
        gui.text(part, x0, y, 0xa0a0a0, false);
        y += step;
      }
    }
    for (const part of gui.font.wrap('Creation settings are locked. Seed, world type and packs need a new world.', panelW)) {
      gui.text(part, x0, y + 2, 0x707070, false);
      y += step;
    }
    if (this.status) gui.textCentered(gui.font.trimToWidth(this.status, panelW), cx, (this.saveBtn ? this.saveBtn.y : this.height - 28) - 13, 0xffffa0, true);
  }

  async save() {
    if (!this.nameField) return;
    const name = this.nameField.text.trim();
    if (!name) { this.status = 'Enter a world name.'; return; }
    this.state.name = name;
    const patch = {
      name,
      difficulty: this.state.hardcore ? 3 : (this.state.difficulty | 0),
      allowCheats: this.state.hardcore ? false : !!this.state.allowCheats,
      gameMode: this.effectiveMode(),
      rules: { ...this.state.rules },
    };
    if (this.liveServer && typeof this.liveServer.applyWorldOptions === 'function') {
      const res = this.liveServer.applyWorldOptions(patch);
      if (res && !res.ok) {
        this.status = (res.errors || ['Could not save world options.']).join(' ');
        if (!res.changed || !res.changed.length) return;
      }
    }
    try { await applyWorldEditToStore(editWorldKv(this), this.entry, patch); } catch (e) { console.error(e); }
    this.closeToParent();
  }

  closeToParent() {
    const g = this.game;
    if (this.parent instanceof SingleplayerScreen) {
      g.screens.open(new SingleplayerScreen(g, this.parent.parent, this.parent.root || this.root));
    } else {
      g.screens.open(this.parent || new TitleScreen(g));
    }
  }

  key(e) {
    if (e.code === 'Escape') { this.closeToParent(); return true; }
    return super.key(e);
  }
}

// Apply the live-changeable edit fields to the world index entry and to the
// saved world metadata. Chunk data and every unrelated save field is kept.
export async function applyWorldEditToStore(kv, entry, patch) {
  if (!kv || !entry || !entry.key) return false;
  const p = patch && typeof patch === 'object' ? patch : {};
  let list = [];
  try { const v = await kv.get(INDEX_KEY); list = Array.isArray(v) ? v : []; } catch { list = []; }
  const e = list.find((x) => x.key === entry.key);
  if (e) {
    if (p.name !== undefined) e.name = p.name;
    if (p.gameMode !== undefined) e.gameMode = p.gameMode === 'hardcore' ? 'survival' : p.gameMode;
    if (p.difficulty !== undefined) e.difficulty = p.difficulty;
    if (p.allowCheats !== undefined) e.allowCheats = !!p.allowCheats;
    if (p.rules !== undefined) e.rules = { ...(e.rules || {}), ...p.rules };
    e.updated = Date.now();
    try { await kv.set(INDEX_KEY, list); } catch {}
  }
  let saved = null;
  try { saved = await kv.get(entry.key); } catch { saved = null; }
  if (saved && typeof saved === 'object') {
    const s = { ...saved };
    if (p.name !== undefined) s.name = p.name;
    if (p.gameMode !== undefined) s.gameMode = gameModeId(p.gameMode);
    if (p.difficulty !== undefined) s.difficulty = p.difficulty;
    if (p.allowCheats !== undefined) s.allowCheats = !!p.allowCheats;
    if (p.rules !== undefined) s.rules = { ...(s.rules || {}), ...p.rules };
    try { await kv.set(entry.key, s); } catch {}
  }
  return true;
}

// ---- Game Rules -------------------------------------------------------------
export class GameRulesScreen extends Screen {
  constructor(game, parent) {
    super(game);
    this.parent = parent;
    this.background = 'dirt';
    this.keys = Object.keys(GAME_RULE_DEFAULTS);
  }
  get rules() {
    if (!this.parent.rules || typeof this.parent.rules !== 'object') this.parent.rules = { ...GAME_RULE_DEFAULTS };
    return this.parent.rules;
  }
  init() {
    const g = this.game;
    const m = menuMetrics(this);
    this.ui = m;
    const top = m.touch ? 44 : 36;
    const bottom = this.height - (m.touch ? 42 : 32);
    const lw = Math.max(200, Math.min(400, this.width - 16));
    const rowH = m.touch ? 32 : 22;
    const old = this.list;
    this.list = new ListOf(this, top, bottom, rowH, {
      size: () => this.keys.length,
      selected: () => false,
      draw: (gui, i, x, y, h, mx, my) => {
        const key = this.keys[i];
        const w = lw - 8;
        const label = ruleLabel(key) + ': ' + formatRuleValue(this.rules[key]);
        const hov = mx >= x && mx < x + w && my >= y && my < y + h;
        gui.button(x, y + 1, w, h - 2, label, hov, true);
      },
      click: (i) => { this.toggle(i); return true; },
    }, { listWidth: lw, selectionBox: false, scrollBarOffset: Math.max(0, Math.floor(lw / 2) - 118) });
    if (old) { this.list.amountScrolled = old.amountScrolled; this.list.clamp(); }
    this.doneBtn = new Button(0, m.cx - 100, this.height - (m.touch ? 35 : 27), 200, m.bh, tr('gui.done'), () => g.screens.open(this.parent));
    this.buttons.push(this.doneBtn);
  }
  toggle(i) {
    const key = this.keys[i];
    if (!key) return undefined;
    const cur = this.rules[key];
    if (typeof cur === 'boolean') this.rules[key] = !cur;
    else this.rules[key] = nextSpeed(cur);
    if (this.parent && typeof this.parent === 'object') this.parent._dirty = true;
    try { this.game.sound.playUi('gui.button.press', 1); } catch {}
    return this.rules[key];
  }
  render(gui, mx, my) {
    gui.dirtBackground();
    if (this.list) this.list.render(gui, mx, my);
    gui.textCentered('Game Rules', this.width / 2, this.ui.touch ? 16 : 12, 0xffffff, true);
    gui.textCentered('Tap a rule to change it. Changes are saved with the world.', this.width / 2, this.ui.touch ? 30 : 24, 0x808080, false);
    for (const b of this.buttons) if (b.visible !== false) b.render(gui, mx, my);
  }
  mouseDown(mx, my, button, e) {
    if (super.mouseDown(mx, my, button)) return true;
    return !!(this.list && this.list.mouseDown(mx, my, button, e));
  }
  mouseUp(mx, my, button) { super.mouseUp(mx, my, button); if (this.list) this.list.mouseUp(); }
  mouseMove(mx, my) { if (this.list) this.list.mouseMove(mx, my); }
  wheel(d) { if (this.list) this.list.wheel(d); }
  key(e) { if (e.code === 'Escape') { this.game.screens.open(this.parent); return true; } return super.key(e); }
}

// ---- Experiments ------------------------------------------------------------
export class ExperimentsScreen extends Screen {
  constructor(game, parent) {
    super(game);
    this.parent = parent;
    this.background = 'dirt';
  }
  get list() { if (!Array.isArray(this.parent.experiments)) this.parent.experiments = []; return this.parent.experiments; }
  get packs() { if (!Array.isArray(this.parent.dataPacks)) this.parent.dataPacks = ['vanilla']; return this.parent.dataPacks; }
  init() {
    const g = this.game;
    const m = menuMetrics(this);
    this.ui = m;
    const { touch, bh, gap, panelW, x0 } = m;
    const start = touch ? 62 : 48;
    this.rowStep = bh + (touch ? 34 : 22);
    this.expBtns = [];
    EXPERIMENT_PACKS.forEach((p, i) => {
      const b = new Button(200 + i, x0, start + i * this.rowStep, panelW, bh, '', () => {
        const idx = this.list.indexOf(p.id);
        if (idx >= 0) {
          this.list.splice(idx, 1);
          const di = this.packs.indexOf(p.id);
          if (di > 0) this.packs.splice(di, 1);
        } else {
          this.list.push(p.id);
          if (!this.packs.includes(p.id)) this.packs.push(p.id);
        }
        if (this.parent && typeof this.parent === 'object') this.parent._dirty = true;
        this.updateLabels();
      });
      this.expBtns.push(b);
      this.buttons.push(b);
    });
    this.doneBtn = new Button(0, m.cx - 100, this.height - (touch ? 35 : 27), 200, bh, tr('gui.done'), () => g.screens.open(this.parent));
    this.buttons.push(this.doneBtn);
    this.updateLabels();
  }
  updateLabels() {
    if (!this.expBtns) return;
    EXPERIMENT_PACKS.forEach((p, i) => {
      const on = this.list.includes(p.id);
      this.expBtns[i].label = p.name + ': ' + (on ? 'ON' : 'OFF');
    });
  }
  render(gui, mx, my) {
    gui.dirtBackground();
    this.renderContent(gui);
    for (const b of this.buttons) if (b.visible !== false) b.render(gui, mx, my);
  }
  renderContent(gui) {
    const m = this.ui || menuMetrics(this);
    const { x0, panelW, touch, bh } = m;
    const cx = this.width / 2;
    gui.textCentered('Experiments', cx, touch ? 14 : 10, 0xffffff, true);
    gui.textCentered('Experimental features are off by default.', cx, touch ? 30 : 24, 0xff5555, false);
    let y = null;
    EXPERIMENT_PACKS.forEach((p, i) => {
      y = (touch ? 62 : 48) + i * this.rowStep + bh + 2;
      for (const line of gui.font.wrap(p.desc, panelW)) { gui.text(line, x0, y, 0x808080, false); y += 10; }
    });
    if (y !== null) {
      let ny = (this.doneBtn ? this.doneBtn.y : this.height - 28) - (touch ? 18 : 12);
      for (const line of gui.font.wrap('Experiments cannot be changed after the world is created.', panelW)) {
        gui.text(line, x0, ny, 0x808080, false);
        ny += 10;
      }
    }
  }
  key(e) { if (e.code === 'Escape') { this.game.screens.open(this.parent); return true; } return super.key(e); }
}
// ---- Data Packs -------------------------------------------------------------
export class DataPacksScreen extends Screen {
  constructor(game, parent) {
    super(game);
    this.parent = parent;
    this.background = 'dirt';
  }
  get packs() { if (!Array.isArray(this.parent.dataPacks)) this.parent.dataPacks = ['vanilla']; return this.parent.dataPacks; }
  get experiments() { if (!Array.isArray(this.parent.experiments)) this.parent.experiments = []; return this.parent.experiments; }
  packList() {
    return [
      { id: 'vanilla', name: 'Vanilla', desc: 'The default data pack. Always enabled.', fixed: true },
      ...EXPERIMENT_PACKS.map((p) => ({ id: p.id, name: p.name, desc: p.desc, fixed: false })),
    ];
  }
  init() {
    const g = this.game;
    const m = menuMetrics(this);
    this.ui = m;
    const top = m.touch ? 50 : 40;
    const bottom = this.height - (m.touch ? 42 : 32);
    const lw = Math.max(200, Math.min(400, this.width - 16));
    const rowH = m.touch ? 32 : 24;
    this._packs = this.packList();
    const old = this.list;
    this.list = new ListOf(this, top, bottom, rowH, {
      size: () => this._packs.length,
      selected: () => false,
      draw: (gui, i, x, y, h, mx, my) => {
        const p = this._packs[i];
        const on = p.id === 'vanilla' || this.packs.includes(p.id);
        const label = p.name + ': ' + (on ? 'Enabled' : 'Available');
        const w = lw - 8;
        const hov = mx >= x && mx < x + w && my >= y && my < y + h;
        gui.button(x, y + 1, w, h - 2, label, hov, true);
      },
      click: (i) => { this.toggle(i); return true; },
    }, { listWidth: lw, selectionBox: false, scrollBarOffset: Math.max(0, Math.floor(lw / 2) - 118) });
    if (old) { this.list.amountScrolled = old.amountScrolled; this.list.clamp(); }
    this.doneBtn = new Button(0, m.cx - 100, this.height - (m.touch ? 35 : 27), 200, m.bh, tr('gui.done'), () => g.screens.open(this.parent));
    this.buttons.push(this.doneBtn);
  }
  toggle(i) {
    const p = this._packs[i];
    if (!p || p.fixed) return;
    const pi = this.packs.indexOf(p.id);
    if (pi >= 0) this.packs.splice(pi, 1);
    else this.packs.push(p.id);
    if (!this.packs.includes('vanilla')) this.packs.unshift('vanilla');
    const ei = this.experiments.indexOf(p.id);
    if (pi >= 0) { if (ei >= 0) this.experiments.splice(ei, 1); }
    else if (ei < 0) this.experiments.push(p.id);
    if (this.parent && typeof this.parent === 'object') this.parent._dirty = true;
    try { this.game.sound.playUi('gui.button.press', 1); } catch {}
  }
  render(gui, mx, my) {
    gui.dirtBackground();
    if (this.list) this.list.render(gui, mx, my);
    gui.textCentered('Data Packs', this.width / 2, this.ui.touch ? 14 : 10, 0xffffff, true);
    gui.textCentered('Vanilla is enabled. Toggle an experimental pack to enable it.', this.width / 2, this.ui.touch ? 30 : 24, 0x808080, false);
    for (const b of this.buttons) if (b.visible !== false) b.render(gui, mx, my);
  }
  mouseDown(mx, my, button, e) {
    if (super.mouseDown(mx, my, button)) return true;
    return !!(this.list && this.list.mouseDown(mx, my, button, e));
  }
  mouseUp(mx, my, button) { super.mouseUp(mx, my, button); if (this.list) this.list.mouseUp(); }
  mouseMove(mx, my) { if (this.list) this.list.mouseMove(mx, my); }
  wheel(d) { if (this.list) this.list.wheel(d); }
  key(e) { if (e.code === 'Escape') { this.game.screens.open(this.parent); return true; } return super.key(e); }
}

// ---- Single Biome customize -------------------------------------------------
export class SingleBiomeScreen extends Screen {
  constructor(game, parent) {
    super(game);
    this.parent = parent;
    this.background = 'dirt';
    this.selected = Math.max(0, SINGLE_BIOMES.indexOf(String(parent.generatorOptions || parent.singleBiome || 'minecraft:plains').replace(/^minecraft:/, '')));
  }
  init() {
    const g = this.game;
    const m = menuMetrics(this);
    this.ui = m;
    const top = m.touch ? 48 : 38;
    const bottom = this.height - (m.touch ? 42 : 32);
    const lw = Math.max(200, Math.min(320, this.width - 16));
    const rowH = m.touch ? 30 : 22;
    const old = this.list;
    this.list = new ListOf(this, top, bottom, rowH, {
      size: () => SINGLE_BIOMES.length,
      selected: (i) => i === this.selected,
      draw: (gui, i, x, y) => {
        const id = SINGLE_BIOMES[i];
        gui.text(biomeDisplay(id), x + 20, y + 5, 0xffffff, false);
      },
      click: (i) => { this.selected = i; return true; },
    }, { listWidth: lw, scrollBarOffset: Math.max(0, Math.floor(lw / 2) - 118) });
    if (old) { this.list.amountScrolled = old.amountScrolled; this.list.clamp(); }
    this.doneBtn = new Button(0, m.cx - 102, this.height - (m.touch ? 35 : 27), 100, m.bh, tr('gui.done'), () => this.done());
    this.buttons.push(this.doneBtn);
    this.buttons.push(new Button(1, m.cx + 2, this.height - (m.touch ? 35 : 27), 100, m.bh, tr('gui.cancel'), () => g.screens.open(this.parent)));
  }
  done() {
    const id = 'minecraft:' + SINGLE_BIOMES[Math.max(0, Math.min(SINGLE_BIOMES.length - 1, this.selected))];
    this.parent.singleBiome = id;
    this.parent.generatorOptions = id;
    if (this.parent && typeof this.parent === 'object') this.parent._dirty = true;
    this.game.screens.open(this.parent);
  }
  render(gui, mx, my) {
    gui.dirtBackground();
    if (this.list) this.list.render(gui, mx, my);
    gui.textCentered('Single Biome', this.width / 2, this.ui.touch ? 14 : 10, 0xffffff, true);
    gui.textCentered('Select one biome for the whole world.', this.width / 2, this.ui.touch ? 30 : 24, 0x808080, false);
    for (const b of this.buttons) if (b.visible !== false) b.render(gui, mx, my);
  }
  mouseDown(mx, my, button, e) {
    if (super.mouseDown(mx, my, button)) return true;
    return !!(this.list && this.list.mouseDown(mx, my, button, e));
  }
  mouseUp(mx, my, button) { super.mouseUp(mx, my, button); if (this.list) this.list.mouseUp(); }
  mouseMove(mx, my) { if (this.list) this.list.mouseMove(mx, my); }
  wheel(d) { if (this.list) this.list.wheel(d); }
  key(e) { if (e.code === 'Escape') { this.game.screens.open(this.parent); return true; } return super.key(e); }
}

// Vanilla GuiCreateFlatWorld (1.8.9): Superflat layer list (top-first) +
// Remove / Presets / Done / Cancel. Add/Edit Layer are NYI in vanilla
// itself (buttons hidden) — matched here. Done writes the settings string
// back to the create screen (chunkProviderSettingsJson).
export class FlatCustomizeScreen extends Screen {
  constructor(game, parent) {
    super(game);
    this.parent = parent;
    this.background = 'dirt';
    this.selected = -1; // display index (0 = top layer), like Details.field_148228_k
    this.draft = (parent && typeof parent.generatorOptions === 'string') ? parent.generatorOptions : '';
  }
  flat() {
    return parseFlatString(this.draft) || defaultFlat();
  }
  init() {
    const g = this.game, cx = Math.floor(this.width / 2);
    const old = this.list;
    this.list = new ListOf(this, 43, this.height - 60, 24, {
      size: () => this.flat().layers.length,
      selected: (i) => i === this.selected,
      draw: (gui, i, x, y) => {
        const F = this.flat();
        const L = F.layers[F.layers.length - 1 - i];
        if (!L) return;
        gui.text(flatLayerTitle(L), x + 20, y + 3, 0xffffff, false);
        const isTop = i === 0, isBot = i === F.layers.length - 1;
        const tag = isTop ? t('createWorld.customize.flat.layer.top', 'Top: ') : isBot ? t('createWorld.customize.flat.layer.bottom', 'Bottom: ') : t('createWorld.customize.flat.layer', 'Layer: ');
        const s = tag + L.count;
        gui.text(s, x + 213 - gui.font.width(s) + 2, y + 3, 0xffffff, false);
      },
      click: (i) => { this.selected = i; this.syncButtons(); return true; },
    });
    if (old) { this.list.amountScrolled = old.amountScrolled; this.list.clamp(); }
    this.removeBtn = new Button(4, cx - 155, this.height - 52, 150, 20, t('createWorld.customize.flat.removeLayer', 'Remove Layer'), () => this.removeSelected());
    this.buttons.push(this.removeBtn);
    this.buttons.push(new Button(5, cx + 5, this.height - 52, 150, 20, t('createWorld.customize.presets', 'Presets...'), () => g.screens.open(new FlatPresetsScreen(g, this))));
    this.buttons.push(new Button(0, cx - 155, this.height - 28, 150, 20, t('gui.done', 'Done'), () => this.done()));
    this.buttons.push(new Button(1, cx + 5, this.height - 28, 150, 20, t('gui.cancel', 'Cancel'), () => g.screens.open(this.parent)));
    this.syncButtons();
  }
  syncButtons() {
    const F = this.flat();
    if (this.removeBtn) this.removeBtn.enabled = this.selected > -1 && this.selected < F.layers.length;
  }
  removeSelected() {
    const F = this.flat();
    const i = F.layers.length - 1 - this.selected; // display top-first -> storage bottom-first
    if (i < 0 || i >= F.layers.length) return;
    F.layers.splice(i, 1);
    let y = 0;
    for (const L of F.layers) { L.minY = y; y += L.count; }
    this.draft = flatToString(F);
    this.selected = Math.min(this.selected, F.layers.length - 1);
    const old = this.list;
    this.list = new ListOf(this, 43, this.height - 60, 24, old.fns);
    this.list.amountScrolled = old.amountScrolled; this.list.clamp();
    this.syncButtons();
  }
  done() {
    // Vanilla id 0: chunkProviderSettingsJson = toString, back to create.
    const F = parseFlatString(this.draft);
    this.parent.generatorOptions = F ? flatToString(F) : this.draft;
    this.game.screens.open(this.parent);
  }
  render(gui, mx, my) {
    gui.dirtBackground();
    if (this.list) this.list.render(gui, mx, my);
    gui.textCentered(t('createWorld.customize.flat.title', 'Superflat Customization'), this.width / 2, 8, 0xffffff, true);
    const i = this.width / 2 - 92 - 16;
    gui.text(t('createWorld.customize.flat.tile', 'Tile'), i, 32, 0xffffff, false);
    const h = t('createWorld.customize.flat.height', 'Height');
    gui.text(h, i + 2 + 213 - gui.font.width(h), 32, 0xffffff, false);
    for (const b of this.buttons) b.render(gui, mx, my);
    this.syncButtons();
  }
  mouseDown(mx, my, button, e) { return super.mouseDown(mx, my, button) || (this.list && this.list.mouseDown(mx, my, button, e)); }
  mouseUp(mx, my, button) { super.mouseUp(mx, my, button); if (this.list) this.list.mouseUp(); }
  mouseMove(mx, my) { if (this.list) this.list.mouseMove(mx, my); }
  wheel(d) { if (this.list) this.list.wheel(d); }
  key(e) {
    if (e.code === 'Escape') { this.game.screens.open(this.parent); return true; }
    return super.key(e);
  }
}

// Vanilla GuiFlatPresets: 8 preset list + editable settings text. Select
// writes the text into the flat editor (vanilla: func_146383_a, no
// validation — invalid falls back to default on next parse).
export class FlatPresetsScreen extends Screen {
  constructor(game, parent) {
    super(game);
    this.parent = parent; // FlatCustomizeScreen
    this.background = 'dirt';
    this.selected = -1;
  }
  init() {
    const g = this.game, cx = Math.floor(this.width / 2);
    this.shareField = new TextField(50, 40, this.width - 100, 20, {
      text: this.shareText !== undefined ? this.shareText : this.parent.draft,
      maxLength: 4000,
      onChange: (v) => { this.shareText = v; },
    });
    this.shareText = this.shareField.text;
    this.fields.push(this.shareField);
    const old = this.list;
    this.list = new ListOf(this, 80, this.height - 37, 24, {
      size: () => FLAT_PRESETS.length,
      selected: (i) => i === this.selected,
      draw: (gui, i, x, y) => { gui.text(FLAT_PRESETS[i].label, x + 20, y + 6, 0xffffff, false); },
      click: (i) => {
        this.selected = i;
        this.shareText = FLAT_PRESETS[i].settings;
        this.shareField.setText(this.shareText);
        return true;
      },
    });
    if (old) { this.list.amountScrolled = old.amountScrolled; this.list.clamp(); }
    this.selectBtn = new Button(0, cx - 102, this.height - 27, 100, 20, t('createWorld.customize.presets.select', 'Select'), () => this.select());
    this.buttons.push(this.selectBtn);
    this.buttons.push(new Button(1, cx + 3, this.height - 27, 100, 20, t('gui.cancel', 'Cancel'), () => g.screens.open(this.parent)));
  }
  select() {
    // Vanilla id 0: parent.func_146383_a(text) then back (enabled when a
    // preset is picked or the text is non-trivial).
    if (!this.canSelect()) return;
    this.parent.draft = this.shareField.text;
    this.parent.selected = -1;
    this.game.screens.open(this.parent);
  }
  canSelect() {
    return (this.selected > -1 && this.selected < FLAT_PRESETS.length) || (this.shareField && this.shareField.text.length > 1);
  }
  render(gui, mx, my) {
    gui.dirtBackground();
    if (this.list) this.list.render(gui, mx, my);
    gui.textCentered(t('createWorld.customize.presets.title', 'Select a Preset'), this.width / 2, 8, 0xffffff, true);
    gui.text(t('createWorld.customize.presets.share', 'Share your preset: paste a flat string below, or pick one.'), 50, 30, 0xa0a0a0, false);
    gui.text(t('createWorld.customize.presets.list', 'Presets:'), 50, 70, 0xa0a0a0, false);
    for (const b of this.buttons) b.render(gui, mx, my);
    for (const f of this.fields) f.render(gui);
    if (this.selectBtn) this.selectBtn.enabled = this.canSelect();
  }
  mouseDown(mx, my, button, e) {
    if (super.mouseDown(mx, my, button)) return true;
    if (this.list && this.list.mouseDown(mx, my, button, e)) return true;
    return false;
  }
  mouseUp(mx, my, button) { super.mouseUp(mx, my, button); if (this.list) this.list.mouseUp(); }
  mouseMove(mx, my) { if (this.list) this.list.mouseMove(mx, my); }
  wheel(d) { if (this.list) this.list.wheel(d); }
  key(e) {
    if (e.code === 'Escape') { this.game.screens.open(this.parent); return true; }
    return super.key(e);
  }
}

// ---- customized world settings (GuiCustomizeWorldScreen, 4 pages) ----

// Page-0 toggles in vanilla construction order.
const CUST_TOGGLES_0 = [
  ['useCaves', 'createWorld.customize.custom.useCaves', 'Use Caves'],
  ['useStrongholds', 'createWorld.customize.custom.useStrongholds', 'Use Strongholds'],
  ['useVillages', 'createWorld.customize.custom.useVillages', 'Use Villages'],
  ['useMineShafts', 'createWorld.customize.custom.useMineShafts', 'Use Mineshafts'],
  ['useTemples', 'createWorld.customize.custom.useTemples', 'Use Temples'],
  ['useMonuments', 'createWorld.customize.custom.useMonuments', 'Use Monuments'],
  ['useRavines', 'createWorld.customize.custom.useRavines', 'Use Ravines'],
  ['useDungeons', 'createWorld.customize.custom.useDungeons', 'Use Dungeons'],
  ['useWaterLakes', 'createWorld.customize.custom.useWaterLakes', 'Use Water Lakes'],
  ['useLavaLakes', 'createWorld.customize.custom.useLavaLakes', 'Use Lava Lakes'],
  ['useLavaOceans', 'createWorld.customize.custom.useLavaOceans', 'Use Lava Oceans'],
];

const CUST_SLIDERS_0 = [
  { key: 'seaLevel', labelKey: 'createWorld.customize.custom.seaLevel', fallback: 'Sea Level', min: 1, max: 255 },
  { key: 'dungeonChance', labelKey: 'createWorld.customize.custom.dungeonChance', fallback: 'Dungeon Chance', min: 1, max: 100 },
  { key: 'waterLakeChance', labelKey: 'createWorld.customize.custom.waterLakeChance', fallback: 'Water Lake Chance', min: 1, max: 100 },
  { key: 'lavaLakeChance', labelKey: 'createWorld.customize.custom.lavaLakeChance', fallback: 'Lava Lake Chance', min: 10, max: 100 },
  { key: 'fixedBiome', labelKey: 'createWorld.customize.custom.fixedBiome', fallback: 'Biome', min: -1, max: 37, biome: true },
  { key: 'biomeSize', labelKey: 'createWorld.customize.custom.biomeSize', fallback: 'Biome Size', min: 1, max: 8 },
  { key: 'riverSize', labelKey: 'createWorld.customize.custom.riverSize', fallback: 'River Size', min: 1, max: 5 },
];

const CUST_ORES = [
  { tile: 'tile.dirt.name', fallback: 'Dirt', prefix: 'dirt' },
  { tile: 'tile.gravel.name', fallback: 'Gravel', prefix: 'gravel' },
  { tile: 'tile.stone.granite.name', fallback: 'Granite', prefix: 'granite' },
  { tile: 'tile.stone.diorite.name', fallback: 'Diorite', prefix: 'diorite' },
  { tile: 'tile.stone.andesite.name', fallback: 'Andesite', prefix: 'andesite' },
  { tile: 'tile.oreCoal.name', fallback: 'Coal Ore', prefix: 'coal' },
  { tile: 'tile.oreIron.name', fallback: 'Iron Ore', prefix: 'iron' },
  { tile: 'tile.oreGold.name', fallback: 'Gold Ore', prefix: 'gold' },
  { tile: 'tile.oreRedstone.name', fallback: 'Redstone Ore', prefix: 'redstone' },
  { tile: 'tile.oreDiamond.name', fallback: 'Diamond Ore', prefix: 'diamond' },
  { tile: 'tile.oreLapis.name', fallback: 'Lapis Ore', prefix: 'lapis', lapis: true },
];

// Page-2 advanced sliders (vanilla ids 100-115 ranges; fmt mirrors func_175330_b).
const CUST_SLIDERS_2 = [
  { key: 'mainNoiseScaleX', labelKey: 'createWorld.customize.custom.mainNoiseScaleX', fallback: 'Main Noise Scale X', min: 1, max: 5000, fmt: 'f3' },
  { key: 'mainNoiseScaleY', labelKey: 'createWorld.customize.custom.mainNoiseScaleY', fallback: 'Main Noise Scale Y', min: 1, max: 5000, fmt: 'f3' },
  { key: 'mainNoiseScaleZ', labelKey: 'createWorld.customize.custom.mainNoiseScaleZ', fallback: 'Main Noise Scale Z', min: 1, max: 5000, fmt: 'f3' },
  { key: 'depthNoiseScaleX', labelKey: 'createWorld.customize.custom.depthNoiseScaleX', fallback: 'Depth Noise Scale X', min: 1, max: 2000, fmt: 'f3' },
  { key: 'depthNoiseScaleZ', labelKey: 'createWorld.customize.custom.depthNoiseScaleZ', fallback: 'Depth Noise Scale Z', min: 1, max: 2000, fmt: 'f3' },
  { key: 'depthNoiseScaleExponent', labelKey: 'createWorld.customize.custom.depthNoiseScaleExponent', fallback: 'Depth Noise Scale Exponent', min: 0.01, max: 20, fmt: 'f2' },
  { key: 'baseSize', labelKey: 'createWorld.customize.custom.baseSize', fallback: 'Base Size', min: 1, max: 25, fmt: 'f2' },
  { key: 'coordinateScale', labelKey: 'createWorld.customize.custom.coordinateScale', fallback: 'Coordinate Scale', min: 1, max: 6000, fmt: 'f3' },
  { key: 'heightScale', labelKey: 'createWorld.customize.custom.heightScale', fallback: 'Height Scale', min: 1, max: 6000, fmt: 'f3' },
  { key: 'stretchY', labelKey: 'createWorld.customize.custom.stretchY', fallback: 'Stretch Y', min: 0.01, max: 50, fmt: 'f2' },
  { key: 'upperLimitScale', labelKey: 'createWorld.customize.custom.upperLimitScale', fallback: 'Upper Limit Scale', min: 1, max: 5000, fmt: 'f3' },
  { key: 'lowerLimitScale', labelKey: 'createWorld.customize.custom.lowerLimitScale', fallback: 'Lower Limit Scale', min: 1, max: 5000, fmt: 'f3' },
  { key: 'biomeDepthWeight', labelKey: 'createWorld.customize.custom.biomeDepthWeight', fallback: 'Biome Depth Weight', min: 1, max: 20, fmt: 'f2' },
  { key: 'biomeDepthOffset', labelKey: 'createWorld.customize.custom.biomeDepthOffset', fallback: 'Biome Depth Offset', min: 0, max: 20, fmt: 'f2' },
  { key: 'biomeScaleWeight', labelKey: 'createWorld.customize.custom.biomeScaleWeight', fallback: 'Biome Scale Weight', min: 1, max: 20, fmt: 'f2' },
  { key: 'biomeScaleOffset', labelKey: 'createWorld.customize.custom.biomeScaleOffset', fallback: 'Biome Scale Offset', min: 0, max: 20, fmt: 'f2' },
];

const CUST_PAGE_TITLES = [
  ['createWorld.customize.custom.page0', 'Basic Settings'],
  ['createWorld.customize.custom.page1', 'Ore Settings'],
  ['createWorld.customize.custom.page2', 'Advanced Settings'],
  ['createWorld.customize.custom.page3', 'Advanced Settings'],
];

// Vanilla GuiCustomizeWorldScreen port: 4 pages (basic / ores / advanced
// sliders / advanced text entry) + Prev/Next + Defaults(confirm) +
// Randomize + Presets + Done. Done writes Factory.toString back to the
// create screen (chunkProviderSettingsJson).
export class CustomizeWorldScreen extends Screen {
  constructor(game, parent) {
    super(game);
    this.parent = parent;
    this.background = 'dirt';
    this.page = 0;
    this.confirm = null; // 'defaults' while the vanilla Yes/No box is up
    this.scrolls = [0, 0, 0, 0];
    this._clean = customToString(customDefaults());
    this.setFactory((parent && typeof parent.generatorOptions === 'string') ? parent.generatorOptions : '', true);
  }
  setFactory(json, silent) {
    this.factory = parseCustomSettings(json);
    if (!silent) this.rebuild();
  }
  isDirty() {
    return customToString(this.factory) !== this._clean;
  }
  rebuild() {
    if (this.page < 3 && this.list) this.scrolls[this.page] = this.list.amountScrolled;
    this.buttons = []; this.fields = [];
    this.init();
  }
  setPage(p) {
    p = Math.max(0, Math.min(3, p));
    if (p === this.page) return;
    if (this.page < 3 && this.list) this.scrolls[this.page] = this.list.amountScrolled;
    this.page = p;
    this.buttons = []; this.fields = [];
    this.init();
  }
  sliderVal(desc) {
    const v = this.factory[desc.key];
    return Math.max(0, Math.min(1, (v - desc.min) / (desc.max - desc.min)));
  }
  // Vanilla onTick: float fields keep the raw float, everything else truncates.
  static FLOAT_KEYS = new Set(CUST_SLIDERS_2.map((d) => d.key));
  setSlider(desc, norm) {
    norm = Math.max(0, Math.min(1, norm));
    const raw = desc.min + norm * (desc.max - desc.min);
    this.factory[desc.key] = CustomizeWorldScreen.FLOAT_KEYS.has(desc.key) ? Math.fround(raw) : Math.trunc(raw);
    this.syncButtons();
  }
  fmtVal(desc) {
    const v = this.factory[desc.key];
    if (desc.biome) {
      if (v < 0) return t('gui.all', 'All');
      const b = GEN_BIOMES[v];
      return b ? b.key + ' (' + v + ')' : 'id ' + v;
    }
    if (desc.fmt === 'f3') return Number(v).toFixed(3);
    if (desc.fmt === 'f2') return Number(v).toFixed(2);
    return String(Math.trunc(v));
  }
  sliderLabel(desc) {
    return () => t(desc.labelKey, desc.fallback) + ': ' + this.fmtVal(desc);
  }
  toggleLabel(entry) {
    const [key, labelKey, fallback] = entry;
    return () => t(labelKey, fallback) + ': ' + tr(this.factory[key] ? 'options.on' : 'options.off');
  }
  makeToggle(entry) {
    const [key] = entry;
    return new Button(0, 0, 0, 150, 20, this.toggleLabel(entry), () => {
      this.factory[key] = !this.factory[key];
      this.syncButtons();
    });
  }
  makeSlider(desc) {
    return new Slider(0, 0, 0, 150, 20, this.sliderLabel(desc), this.sliderVal(desc), (v) => this.setSlider(desc, v));
  }
  twoCol(descs, make) {
    // Pair entries into rows of two like GuiPageButtonList.
    const rows = [];
    for (let i = 0; i < descs.length; i += 2) {
      const row = [make(descs[i])];
      if (i + 1 < descs.length) row.push(make(descs[i + 1]));
      rows.push(row);
    }
    return rows;
  }
  placeRows(rows) {
    const cx = Math.floor(this.width / 2);
    for (const row of rows) {
      if (row.length === 1) {
        row[0].x = cx - 155; row[0].w = 310;
      } else {
        row[0].x = cx - 155; row[0].w = 150;
        row[1].x = cx + 5; row[1].w = 150;
      }
    }
    return rows;
  }
  pageRows() {
    if (this.page === 0) {
      // Vanilla construction order: seaLevel, toggles..., chances, biome trio.
      const items = [];
      items.push({ slider: CUST_SLIDERS_0[0] });
      for (const e of CUST_TOGGLES_0.slice(0, 7)) items.push({ toggle: e });
      items.push({ toggle: CUST_TOGGLES_0[7] });
      items.push({ slider: CUST_SLIDERS_0[1] });
      items.push({ toggle: CUST_TOGGLES_0[8] });
      items.push({ slider: CUST_SLIDERS_0[2] });
      items.push({ toggle: CUST_TOGGLES_0[9] });
      items.push({ slider: CUST_SLIDERS_0[3] });
      items.push({ toggle: CUST_TOGGLES_0[10] });
      for (let i = 4; i < 7; i++) items.push({ slider: CUST_SLIDERS_0[i] });
      const rows = [];
      for (let i = 0; i < items.length; i += 2) {
        const row = [items[i].slider ? this.makeSlider(items[i].slider) : this.makeToggle(items[i].toggle)];
        if (i + 1 < items.length) {
          const n = items[i + 1];
          row.push(n.slider ? this.makeSlider(n.slider) : this.makeToggle(n.toggle));
        }
        rows.push(row);
      }
      return this.placeRows(rows);
    }
    if (this.page === 1) {
      const rows = [];
      for (const ore of CUST_ORES) {
        rows.push([{ header: t(ore.tile, ore.fallback) }]);
        const p = ore.prefix;
        const size = { key: p + 'Size', labelKey: 'createWorld.customize.custom.size', fallback: 'Size', min: 1, max: 50 };
        const count = { key: p + 'Count', labelKey: 'createWorld.customize.custom.count', fallback: 'Count', min: 0, max: 40 };
        const lo = ore.lapis
          ? { key: p + 'CenterHeight', labelKey: 'createWorld.customize.custom.center', fallback: 'Center', min: 0, max: 255 }
          : { key: p + 'MinHeight', labelKey: 'createWorld.customize.custom.minHeight', fallback: 'Min Height', min: 0, max: 255 };
        const hi = ore.lapis
          ? { key: p + 'Spread', labelKey: 'createWorld.customize.custom.spread', fallback: 'Spread', min: 0, max: 255 }
          : { key: p + 'MaxHeight', labelKey: 'createWorld.customize.custom.maxHeight', fallback: 'Max Height', min: 0, max: 255 };
        rows.push([this.makeSlider(size), this.makeSlider(count)]);
        rows.push([this.makeSlider(lo), this.makeSlider(hi)]);
      }
      return this.placeRows(rows);
    }
    // Page 2: advanced sliders, two per row.
    return this.placeRows(this.twoCol(CUST_SLIDERS_2, (d) => this.makeSlider(d)));
  }
  init() {
    const g = this.game;
    const cx = Math.floor(this.width / 2);
    this.prevBtn = new Button(302, 20, 5, 80, 20, t('createWorld.customize.custom.prev', 'Previous Page'), () => this.setPage(this.page - 1));
    this.nextBtn = new Button(303, this.width - 100, 5, 80, 20, t('createWorld.customize.custom.next', 'Next Page'), () => this.setPage(this.page + 1));
    this.buttons.push(this.prevBtn, this.nextBtn);
    if (this.page < 3) {
      const rows = (this.rows = this.pageRows());
      const old = this.scrolls[this.page] || 0;
      this.list = new ListOf(this, 32, this.height - 32, 25, {
        size: () => rows.length,
        draw: (gui, i, x, y, h, mx, my, rmx, rmy) => {
          const row = rows[i];
          if (row.length === 1 && row[0].header) {
            gui.textCentered(row[0].header, this.width / 2, y + 4, 0xffffff, false);
            return;
          }
          for (const b of row) {
            if (!b || !b.render) continue;
            b.y = y;
            b.render(gui, b.dragging ? rmx : mx, b.dragging ? rmy : my);
          }
        },
        click: (i, dbl, mx, my) => {
          const row = rows[i];
          if (row.length === 1 && row[0].header) return false;
          return row.some((b) => b && b.mouseDown && b.mouseDown(mx, my, this.game));
        },
      }, { listWidth: 400, scrollBarOffset: 32, selectionBox: false });
      this.list.amountScrolled = old;
      this.list.clamp();
      this.fields = [];
    } else {
      // Page 3: text-entry mirror of the page-2 sliders (vanilla ids
      // 132-147). Two label+box pairs per row, no scroll.
      this.list = null;
      this.textDescs = CUST_SLIDERS_2;
      const y0 = 44, rh = 24;
      for (let i = 0; i < this.textDescs.length; i++) {
        const d = this.textDescs[i];
        const col = i % 2, row = Math.floor(i / 2);
        // Label+box pairs: left pair ends at cx-5, right pair ends at
        // cx+205; box 65 wide at the pair's right end, label right-aligned
        // 3px before the box (vanilla GuiPageButtonList two-column rows).
        const fx = col === 0 ? cx - 70 : cx + 140;
        const f = new TextField(fx, y0 + row * rh, 65, 20, {
          text: this.fmtVal(d), maxLength: 32,
          onChange: (v) => this.onTextEdit(d, f, v),
        });
        f.textDesc = d;
        this.fields.push(f);
      }
    }
    // Bottom bar (vanilla ids/positions).
    this.defaultsBtn = new Button(304, cx - 187, this.height - 27, 90, 20, t('createWorld.customize.custom.defaults', 'Defaults'), () => {
      if (this.isDirty()) { this.confirm = 'defaults'; this.rebuild(); }
    });
    this.randomizeBtn = new Button(301, cx - 92, this.height - 27, 90, 20, t('createWorld.customize.custom.randomize', 'Randomize'), () => this.randomize());
    this.presetsBtn = new Button(305, cx + 3, this.height - 27, 90, 20, t('createWorld.customize.custom.presets', 'Presets'), () => g.screens.open(new CustomizePresetsScreen(g, this)));
    this.doneBtn = new Button(300, cx + 98, this.height - 27, 90, 20, t('gui.done', 'Done'), () => this.done());
    this.buttons.push(this.defaultsBtn, this.randomizeBtn, this.presetsBtn, this.doneBtn);
    if (this.confirm) {
      this.yesBtn = new Button(306, cx - 55, 160, 50, 20, t('gui.yes', 'Yes'), () => this.confirmYes());
      this.noBtn = new Button(307, cx + 5, 160, 50, 20, t('gui.no', 'No'), () => { this.confirm = null; this.rebuild(); });
      this.buttons.push(this.yesBtn, this.noBtn);
    }
    this.syncButtons();
  }
  onTextEdit(d, field, v) {
    // Vanilla predicate: empty or finite float >= 0; clamp to [min,max];
    // empty/NaN leaves the factory untouched (still typing).
    if (v.length === 0) return;
    const f = Number(v);
    if (!isFinite(f) || f < 0) return;
    const c = Math.max(d.min, Math.min(d.max, f));
    this.factory[d.key] = Math.fround(c);
    if (c !== f) field.setText(this.fmtVal(d));
    this.syncButtons();
  }
  allSliders() {
    const out = [...CUST_SLIDERS_0, ...CUST_SLIDERS_2];
    for (const ore of CUST_ORES) {
      const p = ore.prefix;
      out.push(
        { key: p + 'Size', min: 1, max: 50 }, { key: p + 'Count', min: 0, max: 40 },
        ore.lapis
          ? { key: p + 'CenterHeight', min: 0, max: 255 }
          : { key: p + 'MinHeight', min: 0, max: 255 },
        ore.lapis
          ? { key: p + 'Spread', min: 0, max: 255 }
          : { key: p + 'MaxHeight', min: 0, max: 255 },
      );
    }
    return out;
  }
  randomize() {
    // Vanilla id-301: sliders jitter around their norm, toggles coin-flip.
    const r = Math.random;
    const FLOAT = CustomizeWorldScreen.FLOAT_KEYS;
    for (const d of this.allSliders()) {
      const norm = Math.max(0, Math.min(1, (this.factory[d.key] - d.min) / (d.max - d.min)));
      const n = Math.max(0, Math.min(1, norm * (0.75 + r() * 0.5) + (r() * 0.1 - 0.05)));
      const raw = d.min + n * (d.max - d.min);
      this.factory[d.key] = FLOAT.has(d.key) ? Math.fround(raw) : Math.trunc(raw);
    }
    for (const [key] of CUST_TOGGLES_0) this.factory[key] = r() < 0.5;
    this.rebuild();
  }
  confirmYes() {
    // Vanilla func_175331_h/175326_g: reset to Factory defaults.
    this.factory = customDefaults();
    this.confirm = null;
    this.rebuild();
  }
  done() {
    // Vanilla id-300: chunkProviderSettingsJson = Factory.toString.
    this.parent.generatorOptions = customToString(this.factory);
    this.game.screens.open(this.parent);
  }
  syncButtons() {
    const dirty = this.isDirty();
    const confirming = !!this.confirm;
    if (this.prevBtn) this.prevBtn.enabled = this.page > 0 && !confirming;
    if (this.nextBtn) this.nextBtn.enabled = this.page < 3 && !confirming;
    if (this.defaultsBtn) this.defaultsBtn.enabled = dirty && !confirming;
    if (this.randomizeBtn) this.randomizeBtn.enabled = this.page !== 3 && !confirming;
    if (this.presetsBtn) this.presetsBtn.enabled = !confirming;
    if (this.doneBtn) this.doneBtn.enabled = !confirming;
  }
  render(gui, mx, my) {
    gui.dirtBackground();
    this._mx = mx; this._my = my;
    if (this.list) this.list.render(gui, mx, my);
    const cx = Math.floor(this.width / 2);
    gui.textCentered(t('options.customizeTitle', 'Customize World Settings'), cx, 2, 0xffffff, true);
    const indRaw = tr('book.pageIndicator', this.page + 1, 4);
    gui.textCentered(indRaw === 'book.pageIndicator' ? ('Page ' + (this.page + 1) + ' of 4') : indRaw, cx, 12, 0xffffff, true);
    const [tk, tf] = CUST_PAGE_TITLES[this.page];
    gui.textCentered(t(tk, tf), cx, 22, 0xffffff, true);
    if (this.page === 3) {
      // Label+box pairs (vanilla page-4 layout: label then edit box).
      for (const f of this.fields) {
        const d = f.textDesc;
        if (!d) continue;
        const lx = f.x - gui.font.width(t(d.labelKey, d.fallback) + ': ') - 3;
        gui.text(t(d.labelKey, d.fallback) + ':', lx, f.y + 6, 0xa0a0a0, false);
      }
    }
    for (const b of this.buttons) {
      if (this.confirm) continue; // overlay re-renders Yes/No below
      b.render(gui, mx, my);
    }
    if (!this.confirm) for (const f of this.fields) f.render(gui);
    if (this.confirm === 'defaults') {
      gui.rect(0, 0, this.width, this.height, 0x80000000);
      gui.rect(cx - 91, 99, cx + 91, 185, 0xff323232);
      gui.rect(cx - 90, 100, cx + 90, 184, 0xff000000);
      gui.textCentered(t('createWorld.customize.custom.confirmTitle', 'Reset to defaults?'), cx, 105, 0xffffff, true);
      gui.textCentered(t('createWorld.customize.custom.confirm1', 'All customized settings will be lost.'), cx, 125, 0xffffff, false);
      gui.textCentered(t('createWorld.customize.custom.confirm2', 'This cannot be undone.'), cx, 135, 0xffffff, false);
      this.yesBtn.render(gui, mx, my);
      this.noBtn.render(gui, mx, my);
    }
    this.syncButtons();
  }
  mouseDown(mx, my, button, e) {
    if (this.confirm) return super.mouseDown(mx, my, button);
    if (super.mouseDown(mx, my, button)) return true;
    if (this.list && this.list.mouseDown(mx, my, button, e)) return true;
    return false;
  }
  mouseUp(mx, my, button) {
    super.mouseUp(mx, my, button);
    if (this.rows) for (const row of this.rows) for (const b of row) {
      if (b && b.mouseUp) b.mouseUp();
    }
    if (this.list) this.list.mouseUp();
  }
  mouseMove(mx, my) { if (this.list) this.list.mouseMove(mx, my); }
  wheel(d) { if (this.list && !this.confirm) this.list.wheel(d); }
  key(e) {
    if (e.code === 'Escape') {
      if (this.confirm) { this.confirm = null; this.rebuild(); return true; }
      this.game.screens.open(this.parent);
      return true;
    }
    return super.key(e);
  }
}

// Vanilla GuiScreenCustomizePresets: 7 preset list + editable JSON text.
// Select parses the text through jsonToFactory (invalid -> defaults, like
// vanilla) and returns to the customize screen.
export class CustomizePresetsScreen extends Screen {
  constructor(game, parent) {
    super(game);
    this.parent = parent; // CustomizeWorldScreen
    this.background = 'dirt';
    this.selected = -1;
  }
  init() {
    const g = this.game;
    const cx = Math.floor(this.width / 2);
    this.shareField = new TextField(50, 40, this.width - 100, 20, {
      text: this.shareText !== undefined ? this.shareText : customToString(this.parent.factory),
      maxLength: 4000,
      onChange: (v) => { this.shareText = v; },
    });
    this.shareText = this.shareField.text;
    this.fields.push(this.shareField);
    const old = this.list;
    this.list = new ListOf(this, 80, this.height - 32, 38, {
      size: () => CUSTOM_PRESETS.length,
      selected: (i) => i === this.selected,
      draw: (gui, i, x, y) => {
        const p = CUSTOM_PRESETS[i];
        gui.text(t(p.key, p.fallback), x + 38, y + 12, 0xffffff, false);
      },
      click: (i) => {
        this.selected = i;
        this.shareText = CUSTOM_PRESETS[i].json;
        this.shareField.setText(this.shareText);
        return true;
      },
    });
    if (old) { this.list.amountScrolled = old.amountScrolled; this.list.clamp(); }
    this.selectBtn = new Button(0, cx - 102, this.height - 27, 100, 20, t('createWorld.customize.presets.select', 'Select'), () => this.select());
    this.buttons.push(this.selectBtn);
    this.buttons.push(new Button(1, cx + 3, this.height - 27, 100, 20, t('gui.cancel', 'Cancel'), () => g.screens.open(this.parent)));
  }
  select() {
    // Vanilla id 0: parent.func_175324_a(text) then back (enabled when a
    // preset is picked or the text is non-trivial).
    if (!this.canSelect()) return;
    this.parent.setFactory(this.shareField.text);
    this.game.screens.open(this.parent);
  }
  canSelect() {
    return (this.selected > -1 && this.selected < CUSTOM_PRESETS.length) || (this.shareField && this.shareField.text.length > 1);
  }
  render(gui, mx, my) {
    gui.dirtBackground();
    if (this.list) this.list.render(gui, mx, my);
    gui.textCentered(t('createWorld.customize.custom.presets.title', 'Customize World Presets'), this.width / 2, 8, 0xffffff, true);
    gui.text(t('createWorld.customize.presets.share', 'Share your preset: paste customized JSON below, or pick one.'), 50, 30, 0xa0a0a0, false);
    gui.text(t('createWorld.customize.presets.list', 'Presets:'), 50, 70, 0xa0a0a0, false);
    for (const b of this.buttons) b.render(gui, mx, my);
    for (const f of this.fields) f.render(gui);
    if (this.selectBtn) this.selectBtn.enabled = this.canSelect();
  }
  mouseDown(mx, my, button, e) {
    if (super.mouseDown(mx, my, button)) return true;
    if (this.list && this.list.mouseDown(mx, my, button, e)) return true;
    return false;
  }
  mouseUp(mx, my, button) { super.mouseUp(mx, my, button); if (this.list) this.list.mouseUp(); }
  mouseMove(mx, my) { if (this.list) this.list.mouseMove(mx, my); }
  wheel(d) { if (this.list) this.list.wheel(d); }
  key(e) {
    if (e.code === 'Escape') { this.game.screens.open(this.parent); return true; }
    return super.key(e);
  }
}
