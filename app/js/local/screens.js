// Singleplayer screens: world list + rename + create-world + boot glue, ported
// 1:1 from vanilla 1.8.9 GuiSelectWorld / GuiRenameWorld / GuiCreateWorld /
// GuiScreenWorking (OxideWaveLength MCP decompile). No upstream changes needed
// except the one-line Singleplayer button hook in menus.js.
import { tr } from '../modules/shared.js';
import { Screen } from '../modules/shared.js';
import { Button, TextField, Slider } from '../modules/shared.js';
import { ConfirmScreen, TitleScreen } from '../modules/shared.js';
import { SlotList, ListOf } from '../modules/shared.js';
import { LocalServer } from './server.js';
import { seedFromText } from './random.js';
import { GEN_BIOMES } from './biomes.js';
import {
  parseFlatString, flatToString, defaultFlat, flatLayerTitle, FLAT_PRESETS,
} from './vanilla/flat.js';
import {
  customDefaults, parseCustomSettings, customToString, CUSTOM_PRESETS,
} from './vanilla/custom.js';
import { buildWorldArchive, readWorldArchive, readRegion, encodeBase64, decodeBase64, blocks as regBlocks } from '../modules/shared.js';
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

export async function playWorld(game, root, entry) {
  const kv = kvFolder(root);
  let saved = null;
  if (kv) { try { saved = await kv.get(entry.key); } catch { saved = null; } }
  const server = new LocalServer(game, { root, kv, worldKey: entry.key, meta: entry });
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
    this.renameBtn = new Button(6, cx - 154, this.height - 28, 72, 20, tr('selectWorld.renameButton'), () => {
      const w = this.worlds[this.selected];
      if (w) g.screens.open(new RenameWorldScreen(g, this, this.root, w));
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
    if (w.hardcore) mode = '§4' + tr('selectWorld.gameMode.hardcore');
    else mode = w.gameMode === 'creative' ? tr('gameMode.creative') : tr('gameMode.survival');
    if (w.allowCheats) mode += ', ' + tr('selectWorld.cheats');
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

export class CreateWorldScreen extends Screen {
  // Vanilla GuiCreateWorld (1.8.9): name field and seed field share (cx-100, 60);
  // game-mode button at (cx-75, 115); more-options toggles the seed view with
  // [structures][world type] at y=100, [cheats][bonus] at y=151, More/Done at
  // y=187; Create/Cancel at height-28. World type cycles the creatable
  // WorldType.worldTypes entries in vanilla id order (func_175299_g skips
  // non-creatable; DEBUG_5 shift-only and DEFAULT_1_1 never selectable).
  // generatorOptions carries the flat/customized settings string
  // (W2 flat / W3 customized). Customize (id 8) opens the flat layers
  // editor or the customized sliders screen (W3b); the settings string
  // resets on every type change like vanilla.
  static WORLD_TYPES = ['default', 'flat', 'largeBiomes', 'amplified', 'customized'];
  // canBeCreated per WorldType.getCanBeCreated (DEBUG_5 shift-only and
  // DEFAULT_1_1 omitted — never selectable outside a shift-click debug
  // path vanilla itself gates).
  static CREATABLE = { default: true, flat: true, largeBiomes: true, amplified: true, customized: true };
  constructor(game, parent, root, opts) {
    super(game);
    this.parent = parent;
    this.root = root;
    this.background = 'dirt';
    this.mode = 'survival'; // survival -> hardcore -> creative (vanilla order)
    this.hardcore = false;
    this.mapFeatures = true; // Generate Structures
    this.worldType = 'default'; // WorldType id (vanilla selectedIndex)
    this.generatorOptions = ''; // chunkProviderSettingsJson (W2 flat / W3 customized)
    this.bonus = false; // Bonus Chest
    this.allowCheats = false;
    this.cheatsTouched = false; // user explicitly toggled Allow Commands
    this.more = false;
    this.copySeed = null;
    if (opts && opts.copyOf) {
      // Vanilla func_146318_a (re-create from world info).
      const w = opts.copyOf;
      this.copyName = tr('selectWorld.newWorld.copyOf', w.name || '');
      this.copySeed = (w.seed !== undefined && w.seed !== null) ? String(w.seed) : null;
      this.mapFeatures = w.generateStructures !== false;
      this.allowCheats = !!w.allowCheats;
      this.cheatsTouched = true;
      if (typeof w.worldType === 'string' && CreateWorldScreen.CREATABLE[w.worldType]) this.worldType = w.worldType;
      if (typeof w.generatorOptions === 'string') this.generatorOptions = w.generatorOptions;
      if (w.hardcore) { this.mode = 'hardcore'; this.hardcore = true; }
      else if (w.gameMode === 'creative') this.mode = 'creative';
    }
  }

  modeButtonLabel() {
    const m = this.mode === 'creative' ? tr('selectWorld.gameMode.creative')
      : this.mode === 'hardcore' ? tr('selectWorld.gameMode.hardcore') : tr('selectWorld.gameMode.survival');
    return tr('selectWorld.gameMode') + ': ' + m;
  }

  typeName(id) {
    // Vanilla getTranslateName: "generator." + name; en_US names are
    // Default / Superflat / Large Biomes / AMPLIFIED / Customized.
    const t = tr('generator.' + id);
    if (t !== 'generator.' + id) return t;
    return { default: 'Default', flat: 'Superflat', largeBiomes: 'Large Biomes', amplified: 'AMPLIFIED', customized: 'Customized' }[id] || id;
  }

  cycleType() {
    // Vanilla id-5 branch (actionPerformed): selectedIndex++ with wraparound,
    // skipping entries where func_175299_g fails (null, !canBeCreated,
    // DEBUG without shift). generatorOptions reset on every change.
    const order = CreateWorldScreen.WORLD_TYPES;
    let i = order.indexOf(this.worldType);
    for (let n = 0; n < order.length; n++) {
      i = (i + 1) % order.length;
      if (CreateWorldScreen.CREATABLE[order[i]]) break;
    }
    this.worldType = order[i];
    this.generatorOptions = '';
    this.updateLabels();
  }

  updateLabels() {
    if (this.modeBtn) { this.modeBtn.label = this.modeButtonLabel(); this.modeBtn.visible = !this.more; }
    if (this.moreBtn) this.moreBtn.label = this.more ? tr('gui.done') : tr('selectWorld.moreWorldOptions');
    if (this.featuresBtn) {
      this.featuresBtn.label = tr('selectWorld.mapFeatures') + ' ' + tr(this.mapFeatures ? 'options.on' : 'options.off');
      // Vanilla func_146316_a: mapFeatures hidden for CUSTOMIZED (its
      // settings own the structure toggles).
      this.featuresBtn.visible = this.more && this.worldType !== 'customized';
    }
    if (this.typeBtn) {
      this.typeBtn.label = tr('selectWorld.mapType') + ' ' + this.typeName(this.worldType);
      this.typeBtn.visible = this.more;
    }
    if (this.cheatsBtn) {
      this.cheatsBtn.label = tr('selectWorld.allowCommands') + ' ' + tr(this.allowCheats && !this.hardcore ? 'options.on' : 'options.off');
      this.cheatsBtn.visible = this.more;
    }
    if (this.customizeBtn) {
      // Vanilla func_146316_a: visible on More only for FLAT/CUSTOMIZED.
      this.customizeBtn.label = t('selectWorld.customizeType', 'Customize');
      this.customizeBtn.visible = this.more && (this.worldType === 'flat' || this.worldType === 'customized');
    }
    if (this.bonusBtn) {
      this.bonusBtn.label = tr('selectWorld.bonusItems') + ' ' + tr(this.bonus && !this.hardcore ? 'options.on' : 'options.off');
      this.bonusBtn.visible = this.more;
    }
    if (this.nameField) this.nameField.visible = !this.more;
    if (this.seedField) this.seedField.visible = this.more;
  }

  init() {
    const g = this.game;
    const cx = Math.floor(this.width / 2);
    // Consume one-shot Recreate prefill (survives text edits + resizes after this).
    const copyName = this.copyName; this.copyName = undefined;
    const copySeed = this.copySeed; this.copySeed = null;
    const nameText = copyName !== undefined ? copyName
      : (this.nameField ? this.nameField.text : tr('selectWorld.newWorld'));
    const seedText = copySeed !== null && copySeed !== undefined ? copySeed
      : (this.seedField ? this.seedField.text : '');
    if (!this.existing) loadIndex(this.root).then((list) => { this.existing = list; });
    this.nameField = new TextField(cx - 100, 60, 200, 20, {
      text: nameText, maxLength: 32, focused: !this.more,
      onEnter: () => this.create(),
    });
    this.seedField = new TextField(cx - 100, 60, 200, 20, {
      text: seedText, maxLength: 32, focused: false, visible: this.more,
      onEnter: () => this.create(),
    });
    this.fields.push(this.nameField, this.seedField);
    this.createBtn = new Button(0, cx - 155, this.height - 28, 150, 20, tr('selectWorld.create'), () => this.create());
    this.buttons.push(this.createBtn);
    this.buttons.push(new Button(1, cx + 5, this.height - 28, 150, 20, tr('gui.cancel'), () => g.screens.open(this.parent)));
    this.modeBtn = new Button(2, cx - 75, 115, 150, 20, '', () => this.cycleMode());
    this.buttons.push(this.modeBtn);
    this.moreBtn = new Button(3, cx - 75, 187, 150, 20, '', () => {
      this.more = !this.more;
      this.updateLabels();
      this.nameField.focused = !this.more;
      this.seedField.focused = this.more;
    });
    this.buttons.push(this.moreBtn);
    this.featuresBtn = new Button(4, cx - 155, 100, 150, 20, '', () => { this.mapFeatures = !this.mapFeatures; this.updateLabels(); });
    this.buttons.push(this.featuresBtn);
    this.typeBtn = new Button(5, cx + 5, 100, 150, 20, '', () => this.cycleType());
    this.typeBtn.enabled = true; // cycles creatable world types (vanilla id 5)
    this.buttons.push(this.typeBtn);
    this.cheatsBtn = new Button(6, cx - 155, 151, 150, 20, '', () => {
      this.cheatsTouched = true;
      this.allowCheats = !this.allowCheats;
      this.updateLabels();
    });
    this.buttons.push(this.cheatsBtn);
    this.bonusBtn = new Button(7, cx + 5, 151, 150, 20, '', () => { this.bonus = !this.bonus; this.updateLabels(); });
    this.buttons.push(this.bonusBtn);
    // Vanilla id 8 "Customize" at (cx+5, 120): flat layers editor or
    // customized settings screen. Hidden unless More + flat/customized.
    this.customizeBtn = new Button(8, cx + 5, 120, 150, 20, '', () => this.openCustomize());
    this.buttons.push(this.customizeBtn);
    this.updateLabels();
    if (this.hardcore) { this.cheatsBtn.enabled = false; this.bonusBtn.enabled = false; }
    if (copySeed !== null && copySeed !== undefined) {
      this.more = true;
      this.updateLabels();
      this.nameField.focused = false;
      this.seedField.focused = true;
    }
  }

  cycleMode() {
    // Vanilla actionPerformed id 2: survival -> hardcore (cheats/bonus locked)
    // -> creative -> survival, preserving an explicit cheats choice.
    if (this.mode === 'survival') {
      if (!this.cheatsTouched) this.allowCheats = false;
      this.hardcore = true;
      this.mode = 'hardcore';
      this.cheatsBtn.enabled = false;
      this.bonusBtn.enabled = false;
    } else if (this.mode === 'hardcore') {
      if (!this.cheatsTouched) this.allowCheats = true;
      this.hardcore = false;
      this.mode = 'creative';
      this.cheatsBtn.enabled = true;
      this.bonusBtn.enabled = true;
    } else {
      if (!this.cheatsTouched) this.allowCheats = false;
      this.mode = 'survival';
      this.cheatsBtn.enabled = true;
      this.bonusBtn.enabled = true;
    }
    this.updateLabels();
  }

  gameModeLines() {
    return [
      tr('selectWorld.gameMode.' + this.mode + '.line1'),
      tr('selectWorld.gameMode.' + this.mode + '.line2'),
    ];
  }

  openCustomize() {
    // Vanilla id-8 branch: FLAT opens the flat layers editor, otherwise
    // the customized settings screen.
    if (this.worldType === 'flat') this.game.screens.open(new FlatCustomizeScreen(this.game, this));
    else if (this.worldType === 'customized') this.game.screens.open(new CustomizeWorldScreen(this.game, this));
  }

  async create() {
    if (!this.nameField.text.length) return; // vanilla disables Create on empty
    const displayName = this.nameField.text.trim();
    const seed = seedFromText(this.seedField.text);
    const list = await loadIndex(this.root);
    const folder = worldFolderFor(list, displayName || 'World');
    const entry = {
      key: 'w' + Date.now().toString(36), folder, name: displayName, seed,
      gameMode: this.mode === 'creative' ? 'creative' : 'survival',
      difficulty: 2, hardcore: this.hardcore,
      allowCheats: this.allowCheats && !this.hardcore,
      generateStructures: this.mapFeatures,
      worldType: this.worldType, generatorOptions: this.generatorOptions || '',
      bonusChest: this.bonus && !this.hardcore,
      updated: Date.now(),
    };
    list.push({ ...entry });
    await saveIndex(this.root, list);
    // Vanilla create-and-play shows the working screen while booting.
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
    // Vanilla enables Create only while the name field is non-empty.
    if (this.createBtn && this.nameField) this.createBtn.enabled = this.nameField.text.length > 0;
    if (this.background === 'dirt') gui.dirtBackground();
    else gui.worldBackground();
    this.renderContent(gui, mx, my, partial);
    for (const b of this.buttons) b.render(gui, mx, my);
    for (const f of this.fields) f.render(gui);
    const hov = this.buttons.find((b) => b.tip && b.visible !== false && b.enabled === false && b.hovered && b.hovered(mx, my));
    if (hov) gui.tooltip(gui.font.wrap(hov.tip, Math.min(300, this.width - 20)), mx, my);
  }

  renderContent(gui) {
    const cx = this.width / 2;
    gui.textCentered(tr('selectWorld.create'), cx, 20, 0xffffff, true);
    if (this.more) {
      gui.text(tr('selectWorld.enterSeed'), cx - 100, 47, 0xa0a0a0, false);
      gui.text(tr('selectWorld.seedInfo'), cx - 100, 85, 0xa0a0a0, false);
      gui.text(tr('selectWorld.mapFeatures.info'), cx - 150, 122, 0xa0a0a0, false);
      gui.text(tr('selectWorld.allowCommands.info'), cx - 150, 172, 0xa0a0a0, false);
      // Vanilla showWorldInfoNotice (only AMPLIFIED sets it): info text
      // under the Map Type button. Shown only when the lang provides the
      // string (tr echoes the key when missing — never render a raw key).
      if (this.worldType === 'amplified') {
        const info = tr('generator.amplified.info');
        if (info !== 'generator.amplified.info' && gui.font && gui.font.wrap) {
          let y = 122;
          for (const line of gui.font.wrap(info, 148)) { gui.text(line, cx + 7, y, 0xa0a0a0, false); y += 9; }
        }
      }
    } else {
      gui.text(tr('selectWorld.enterName'), cx - 100, 47, 0xa0a0a0, false);
      gui.text(tr('selectWorld.resultFolder') + ' ' + worldFolderFor(this.existing || [], this.nameField ? (this.nameField.text.trim() || 'World') : 'World'), cx - 100, 85, 0xa0a0a0, false);
      const [l1, l2] = this.gameModeLines();
      gui.text(l1, cx - 100, 137, 0xa0a0a0, false);
      gui.text(l2, cx - 100, 149, 0xa0a0a0, false);
    }
  }

  key(e) {
    if ((e.code === 'Enter' || e.code === 'NumpadEnter') && !this.nameField.focused && !this.seedField.focused) {
      this.create();
      return true;
    }
    return super.key(e);
  }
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
