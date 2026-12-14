// Modules screen: download, delete and import game modules (see
// docs/MODULES.md). Built-in modules (singleplayer, multiplayer) are plain
// bundles that load on first use; the user can also fetch or remove them
// here by hand. Imported modules are third-party code: the manifest is
// checked before install, and the warning stays on screen because a module
// runs code in this tab.
import { Screen } from './manager.js';
import { Button, TextField } from '../widgets.js';
import { platform } from '../../platform/platform.js';
import { TitleScreen } from './menus.js';
import {
  listModules, installBytes, uninstall, loadModule, parseManifest,
  parseManifestAsync,
  isInstalled, installedBytes, installedManifest, clearSoundCache,
  soundCacheStats, fmtSize,
} from '../../modules/runtime.js';
import { buildCopyPastePrompt, parseAiReply } from '../../modules/ai-maker.js';
import { modContent } from '../../modules/mod-api.js';
import { ModGeneratorScreen } from './mod-generator.js';
import { FabricConvertScreen } from './fabric-convert.js';
import { SchematicImportScreen } from './schematic-import.js';

export const BUILTIN_MODULES = [
  { id: 'singleplayer', name: 'Singleplayer', desc: 'Worlds, world generation, mobs' },
  { id: 'multiplayer', name: 'Multiplayer', desc: 'Server connections, proxies, skins' },
];

// Example packs that ship with the game. The page carries the text: the
// single-file build inlines examples/*.js into window.__mcExamplePacks, and a
// dev server serves the examples/ folder. Either way the player installs one
// with a click, through the same import path and the same warning dialog.
export const EXAMPLE_MODULES = [
  {
    id: 'create-machines',
    name: 'Create Machines (example)',
    desc: 'Windmill, cranks, shafts, gearbox, belts, press, mixer, deployer and casing',
    file: 'examples/create-machines.js',
  },
  {
    id: 'creatures',
    name: 'Creatures (example)',
    desc: 'Eight creatures with levels and evolution, a craftable capture ball, a turn battle, a party with a HUD, a PC box and a heal station',
    file: 'examples/creatures.js',
  },
];

// The bytes of a shipped example: the text the page carries, or the file.
async function exampleBytes(row) {
  const inline = window.__mcExamplePacks && window.__mcExamplePacks[row.id];
  if (typeof inline === 'string' && inline.length) return new TextEncoder().encode(inline);
  const res = await fetch(row.file, { cache: 'no-store' });
  if (!res.ok) throw new Error('example file not found: ' + row.file);
  return new Uint8Array(await res.arrayBuffer());
}

export class ModulesScreen extends Screen {
  constructor(game, parent) {
    super(game);
    this.parent = parent || null;
    this.background = 'dirt';
    this.loading = 'Loading modules…';
    this.status = '';
    this.rows = [];
    this.builtin = new Map(BUILTIN_MODULES.map((m) => [m.id, m]));
    this.refresh();
  }

  init() {
    this.rebuild();
    this.refresh();
  }

  async refresh() {
    // Two refreshes can overlap (screen open, then an install). Only the
    // newest one may write the rows, or the older list wins the race.
    const seq = (this.refreshSeq = (this.refreshSeq || 0) + 1);
    try {
      const stored = await listModules().catch(() => []);
      const sounds = await soundCacheStats().catch(() => ({ count: 0, bytes: 0 }));
      const rows = [];
      for (const b of BUILTIN_MODULES) {
        const size = await installedBytes(b.id).catch(() => 0);
        rows.push({ id: b.id, name: b.name, desc: b.desc, size, installed: size > 0, builtin: true });
      }
      rows.push({ id: 'sounds', name: 'Sounds', desc: 'Downloaded sound files', size: sounds.bytes, installed: sounds.count > 0, sounds: true });
      for (const s of stored) {
        if (this.builtin.has(s.id)) continue;
        rows.push({ id: s.id, name: (s.manifest && s.manifest.name) || s.id, desc: (s.manifest && s.manifest.description) || 'Imported module', size: s.size, installed: true, version: s.manifest && s.manifest.version });
      }
      // A shipped example shows as a row until it is installed; after that the
      // stored row above is the one with the Delete button.
      for (const ex of EXAMPLE_MODULES) {
        if (this.builtin.has(ex.id) || rows.some((r) => r.id === ex.id)) continue;
        rows.push({ id: ex.id, name: ex.name, desc: ex.desc, size: 0, installed: false, example: true, file: ex.file });
      }
      if (seq !== this.refreshSeq) return;
      this.rows = rows;
      this.loading = '';
      this.rebuild();
    } catch (e) {
      if (seq !== this.refreshSeq) return;
      this.loading = 'Could not list modules: ' + e.message;
      this.rebuild();
    }
  }

  rebuild() {
    this.buttons = [];
    this.fields = [];
    const g = this.game, cx = Math.floor(this.width / 2);
    let y = 44;
    for (let i = 0; i < this.rows.length; i++) {
      const r = this.rows[i];
      let label;
      if (r.sounds) label = window.__mcSoundsEnabled === false ? 'Download' : 'Delete';
      else if (r.example) label = 'Install';
      else label = r.installed ? 'Delete' : 'Download';
      const act = new Button(100 + i * 2, cx + 118, y, 84, 20, label, () => (r.example ? this.installExample(r) : this.toggle(r)));
      act.enabled = !r.busy && !this.loading;
      this.buttons.push(act);
      y += 26;
    }
    // Two rows of three, sized from the screen so phones keep every button visible.
    const by = this.height - 78, by2 = by + 26;
    const narrow = this.width < 460;
    if (narrow) {
      const bw = Math.floor((this.width - 24) / 3), step = bw + 6;
      this.buttons.push(new Button(1, 6, by, bw, 20, 'Generate', () => this.openGenerator()));
      this.buttons.push(new Button(5, 6 + step, by, bw, 20, 'Convert', () => this.game.screens.open(new FabricConvertScreen(this.game, this))));
      this.buttons.push(new Button(6, 6 + step * 2, by, bw, 20, 'Schematics', () => this.game.screens.open(new SchematicImportScreen(this.game, this))));
      this.buttons.push(new Button(2, 6, by2, bw, 20, 'Import', () => this.importModule()));
      this.buttons.push(new Button(3, 6 + step, by2, bw, 20, 'Make with AI', () => this.game.screens.open(new AiMakerScreen(this.game, this))));
      this.buttons.push(new Button(4, 6 + step * 2, by2, bw, 20, 'Guide', () => this.openGuide()));
      this.buttons.push(new Button(0, 6, by2 + 26, bw, 20, 'Done', () => g.screens.open(this.parent || new TitleScreen(g))));
    } else {
      this.buttons.push(new Button(1, cx - 206, by, 80, 20, 'Generate', () => this.openGenerator()));
      this.buttons.push(new Button(5, cx - 124, by, 80, 20, 'Convert', () => this.game.screens.open(new FabricConvertScreen(this.game, this))));
      this.buttons.push(new Button(6, cx - 42, by, 80, 20, 'Schematics', () => this.game.screens.open(new SchematicImportScreen(this.game, this))));
      this.buttons.push(new Button(2, cx + 40, by, 80, 20, 'Import', () => this.importModule()));
      this.buttons.push(new Button(3, cx - 206, by2, 124, 20, 'Make with AI', () => this.game.screens.open(new AiMakerScreen(this.game, this))));
      this.buttons.push(new Button(4, cx - 78, by2, 124, 20, 'Guide', () => this.openGuide()));
      this.buttons.push(new Button(0, cx + 50, by2, 156, 20, 'Done', () => g.screens.open(this.parent || new TitleScreen(g))));
    }
  }

  isEnabledRow(row) {
    if (row.sounds) return window.__mcSoundsEnabled !== false;
    return row.installed || undefined;
  }

  async toggle(row) {
    if (row.busy) return;
    row.busy = true;
    this.status = row.installed ? `Deleting ${row.name}…` : `Downloading ${row.name}…`;
    this.rebuild();
    try {
      if (row.sounds) {
        if (window.__mcSoundsEnabled === false) {
          window.__mcSoundsEnabled = true;
          try { this.game.sound?.preload?.(); } catch {}
          this.status = 'Sounds on. They download as the game uses them.';
        } else {
          await clearSoundCache();
          window.__mcSoundsEnabled = false;
          try { this.game.sound?.buffers?.clear?.(); } catch {}
          try { this.game.sound?.stopAll?.(); } catch {}
          this.status = 'Sounds deleted. The game runs silent now.';
        }
      } else if (row.installed) {
        await uninstall(row.id);
        this.status = `${row.name} deleted. It downloads again on first use.`;
      } else {
        await loadModule(row.id, (done, total) => {
          this.status = total ? `Downloading ${row.name}… ${Math.round(done / total * 100)}%` : `Downloading ${row.name}…`;
          this.rebuild();
        });
        this.status = `${row.name} installed.`;
      }
    } catch (e) {
      this.status = 'Failed: ' + e.message;
    }
    row.busy = false;
    await this.refresh();
  }

  async importModule() {
    const picked = await platform().pickFiles({ accept: '.js,.py,.wasm,.zip', multiple: false }).catch(() => []);
    if (!picked || !picked.length) return;
    const file = picked[0];
    this.status = 'Checking module…';
    this.rebuild();
    try {
      const manifest = await parseManifestAsync(file.bytes, file.name || '');
      // The trust warning is part of the flow: ask before the code ever runs.
      const trusted = await this.confirmImport(manifest);
      if (!trusted) { this.status = 'Import cancelled.'; this.rebuild(); return; }
      await installBytes(manifest.id, file.bytes, file.name || '');
      this.status = `Imported ${manifest.name} (${manifest.id}). Starting it now…`;
      try {
        await loadModule(manifest.id);
        this.status = `Imported ${manifest.name} (${manifest.id}). Making its content…`;
        this.rebuild();
        await this.applyModContent();
        this.status = `Imported ${manifest.name} (${manifest.id}), and started it.`;
      } catch (loadErr) {
        this.status = `Imported ${manifest.name} (${manifest.id}). It starts on next use. (${loadErr.message})`;
      }
    } catch (e) {
      this.status = 'Import failed: ' + e.message;
    }
    await this.refresh();
  }

  // A module that adds blocks, items or textures must be merged into the block
  // table, the model store and the atlas before a player can use it. The boot
  // path does this in app/js/main.js; a module installed here runs later, so
  // do it now rather than wait for the next page load.
  async applyModContent() {
    const c = modContent();
    if (!((c.blocks && c.blocks.length) || (c.items && c.items.length) || (c.textures && c.textures.size))) return;
    try {
      await this.game.reloadResources();
      const craft = await import('../../game/crafting.js');
      for (const r of c.recipes || []) {
        if (r._added) continue;
        r._added = true;
        if (r.shape) craft.addShapedRecipe({ result: r.result, shape: r.shape, keys: r.keys });
        else if (r.ingredients) craft.addShapelessRecipe({ result: r.result, ingredients: r.ingredients });
      }
    } catch (e) {
      console.warn('mod content apply failed', e && e.message ? e.message : e);
    }
  }

  // Install a shipped example: read its bytes, check the manifest, ask with the
  // same dialog as Import, then install and start it.
  async installExample(row) {
    if (row.busy) return;
    row.busy = true;
    this.status = `Reading ${row.name}…`;
    this.rebuild();
    try {
      const bytes = await exampleBytes(row);
      const fileName = row.file.split('/').pop();
      const manifest = await parseManifestAsync(bytes, fileName);
      const trusted = await this.confirmImport(manifest);
      if (!trusted) { this.status = 'Install cancelled.'; row.busy = false; this.rebuild(); return; }
      await installBytes(manifest.id, bytes, fileName);
      this.status = `Installed ${manifest.name} (${manifest.id}). Starting it now…`;
      try {
        await loadModule(manifest.id);
        this.status = `Installed ${manifest.name} (${manifest.id}). Making its content…`;
        this.rebuild();
        await this.applyModContent();
        this.status = `Installed ${manifest.name} (${manifest.id}), and started it.`;
      } catch (loadErr) {
        this.status = `Installed ${manifest.name} (${manifest.id}). It starts on next use. (${loadErr.message})`;
      }
    } catch (e) {
      this.status = 'Install failed: ' + e.message;
    }
    row.busy = false;
    await this.refresh();
  }

  confirmImport(manifest) {
    const g = this.game;
    return new Promise((resolve) => {
      const scr = new ImportConfirmScreen(g, manifest, (yes) => {
        g.screens.open(this);
        resolve(yes);
      });
      g.screens.open(scr);
    });
  }

  openGuide() {
    this.game.screens.open(new ModuleGuideScreen(this.game, this));
  }

  openGenerator() {
    this.game.screens.open(new ModGeneratorScreen(this.game, this));
  }

  renderContent(gui, mx, my) {
    const cx = this.width / 2;
    gui.textCentered('Modules', cx, 8, 0xffffff, true);
    if (this.loading) { gui.textCentered(this.loading, cx, 60, 0xffffff, true); return; }
    gui.textCentered('Download parts when you need them. Delete parts to save space.', cx, 22, 0xa0a0a0, false);
    let y = 44;
    for (const r of this.rows) {
      const x = Math.floor(cx) - 202;
      gui.text(r.name + (r.version ? '  v' + r.version : ''), x, y + 5, 0xffffff, true);
      gui.text(r.desc, x, y + 15, 0x808080, false);
      gui.text(r.installed ? fmtSize(r.size) : r.example ? 'Example' : 'Not downloaded', x + 330, y + 5, 0xa0a0a0, false);
      y += 26;
    }
    if (this.status) gui.textCentered(gui.font.trimToWidth(this.status, this.width - 40), cx, this.height - 104, 0xffffa0, false);
    gui.textCentered('Warning: a module runs code in this tab. Only import modules from people you trust.', cx, this.height - 94, 0xff5555, false);
  }

  close() { this.game.screens.open(this.parent || new TitleScreen(this.game)); }
}

// Make a module with your own AI. The game never calls an AI service.
// Flow: type an idea, press Copy Prompt, paste the prompt into any AI chat,
// paste the AI reply back here, press Install. Paste uses the browser paste
// event into the focused field (Ctrl+V). Fields are single-line in the
// vanilla widget set, so long text scrolls inside the field.
export class AiMakerScreen extends Screen {
  constructor(game, parent, idea = '') {
    super(game);
    this.parent = parent || null;
    this.background = 'dirt';
    this.initialIdea = idea || '';
    this.status = '';
    this.pending = null; // { code, manifest } checked and ready to install
  }

  init() {
    const g = this.game, cx = Math.floor(this.width / 2);
    const w = Math.min(340, this.width - 40);
    const x = cx - Math.floor(w / 2);
    this.ideaField = new TextField(x, 44, w, 14, { maxLength: 4000, text: this.initialIdea });
    this.pasteField = new TextField(x, 92, w, 14, { maxLength: 12000 });
    this.replyField = new TextField(x, 140, w, 14, { maxLength: 12000 });
    this.ideaField.focused = true;
    this.fields.push(this.ideaField, this.pasteField, this.replyField);
    const by = this.height - 28;
    this.copyBtn = new Button(1, cx - 206, by, 100, 20, 'Copy Prompt', () => this.copyPrompt());
    this.checkBtn = new Button(2, cx - 102, by, 100, 20, 'Check Reply', () => this.checkReply());
    this.installBtn = new Button(3, cx + 2, by, 100, 20, 'Install', () => this.installReply());
    this.installBtn.enabled = false;
    this.buttons.push(this.copyBtn, this.checkBtn, this.installBtn);
    this.buttons.push(new Button(0, cx + 106, by, 100, 20, 'Back', () => g.screens.open(this.parent || new TitleScreen(g))));
  }

  copyPrompt() {
    let prompt;
    try {
      prompt = buildCopyPastePrompt({ idea: this.ideaField.text, pasted: this.pasteField.text });
    } catch (e) {
      this.status = e.message;
      return;
    }
    let copied = false;
    try { copied = !!platform().setClipboard(prompt); } catch {}
    this.status = copied
      ? 'Prompt copied. Paste it into your AI chat, then paste the reply below.'
      : 'Copy failed. Your browser blocked clipboard access. Press Ctrl+A in the idea box and Ctrl+C, or check the console.';
    if (!copied) console.log('[ai-maker] Prompt:\n' + prompt);
  }

  checkReply() {
    this.pending = null;
    try {
      const { code, manifest } = parseAiReply(this.replyField.text, (bytes) => parseManifest(bytes));
      this.pending = { code, manifest };
      this.status = 'Ready: ' + manifest.name + ' (' + manifest.id + '). Press Install to add it.';
    } catch (e) {
      this.status = 'Check failed: ' + e.message;
    }
    if (this.installBtn) this.installBtn.enabled = !!this.pending;
  }

  async installReply() {
    if (!this.pending) { this.checkReply(); if (!this.pending) return; }
    const { code, manifest } = this.pending;
    try {
      await installBytes(manifest.id, new TextEncoder().encode(code));
      this.status = 'Installed ' + manifest.name + '. It starts now; if it adds hooks, they run in the next world.';
      this.pending = null;
      if (this.installBtn) this.installBtn.enabled = false;
    } catch (e) {
      this.status = 'Install failed: ' + e.message;
    }
  }

  renderContent(gui) {
    const cx = this.width / 2;
    gui.textCentered('Make a Module with AI', cx, 8, 0xffffff, true);
    gui.textCentered('The game does not call AI. You use the AI you like.', cx, 22, 0xa0a0a0, false);
    const lx = cx - 170;
    gui.text('1. Your idea:', lx, 32, 0xffffff, true);
    gui.text('2. Paste extra text or code (optional, Ctrl+V):', lx, 80, 0xffffff, true);
    gui.text('3. Paste the AI reply here (Ctrl+V):', lx, 128, 0xffffff, true);
    if (this.status) {
      const lines = gui.font.wrap ? gui.font.wrap(this.status, Math.min(420, this.width - 40)) : [this.status];
      let y = this.height - 66;
      for (const line of lines) { gui.textCentered(line, cx, y, 0xffffa0, false); y += 11; }
    }
  }

  close() { this.game.screens.open(this.parent || new TitleScreen(this.game)); }
}

class ImportConfirmScreen extends Screen {
  constructor(game, manifest, callback) {
    super(game);
    this.background = 'dirt';
    this.manifest = manifest;
    this.callback = callback;
  }

  init() {
    const cx = Math.floor(this.width / 2);
    this.buttons.push(new Button(0, cx - 155, this.height / 6 + 96, 150, 20, 'Import', () => this.callback(true)));
    this.buttons.push(new Button(1, cx + 5, this.height / 6 + 96, 150, 20, 'Cancel', () => this.callback(false)));
  }

  renderContent(gui) {
    gui.textCentered('Import this module?', this.width / 2, 70, 0xffffff, true);
    const m = this.manifest;
    gui.textCentered(`${m.name} (${m.id})  version ${m.version}`, this.width / 2, 88, 0xffffff, false);
    if (m.description) gui.textCentered(m.description, this.width / 2, 100, 0xa0a0a0, false);
    const lines = [
      'A module runs code in this tab.',
      'Only import it if you trust its author.',
      'This check reads the manifest only. It cannot stop bad code.',
    ];
    let y = 126;
    for (const l of lines) { gui.textCentered(l, this.width / 2, y, 0xffffa0, false); y += 12; }
    gui.textCentered('Built-in modules from the game site are trusted.', this.width / 2, y + 6, 0x808080, false);
  }

  close() { this.callback(false); }
}

export class ModuleGuideScreen extends Screen {
  constructor(game, parent) {
    super(game);
    this.parent = parent || null;
    this.background = 'dirt';
    this.scroll = 0;
  }

  init() {
    const cx = Math.floor(this.width / 2);
    this.buttons.push(new Button(0, cx - 50, this.height - 28, 100, 20, 'Back', () => this.game.screens.open(this.parent || new TitleScreen(this.game))));
  }

  guideLines() {
    return [
      'How to make a module',
      '',
      'Fastest way: use Make with AI below.',
      'Type your idea. Press Copy Prompt.',
      'Paste the prompt into any AI chat you like.',
      'Copy the AI reply. Paste it here. Press Install.',
      'The game never calls AI and needs no AI key.',
      '',
      'A module pack is one of four shapes:',
      '  .js   one JavaScript file (most modules)',
      '  .py   one Python file; runs through Pyodide',
      '  .zip  manifest.json + entry file + extra files',
      '  wasm  inside a .zip pack, with small JS glue',
      '',
      'TypeScript, Rust, C, C++ and Java can join this way:',
      'compile them to JavaScript or WASM first (TypeScript to JS;',
      'Rust, C and C++ to WASM with a JS glue file), then pack as .zip.',
      '',
      'All-powerful api (api v2):',
      'api.world() / api.player() / api.camera() / api.input()',
      'api.onFrame / onTick / onKey / onChat / onBlockBreak / onBlockPlace',
      'api.onWorldStart / onWorldStop, api.chat, api.actionBar',
      'api.sound, api.soundAt, api.storage, api.log',
      'api.shared() and api.blocks give the core tables.',
      'api.setRenderer(custom) can replace the whole renderer.',
      'A custom renderer gives any of: render, renderBlank,',
      'renderPanorama, setCamera, updateEnvironment, cull, tick,',
      'resize, setSectionMesh, removeSection, removeChunk,',
      'clearSections, invalidateVisibility, setOutline,',
      'setBreakProgress, setBreakProgresses. Missing methods',
      'keep the built-in behaviour. Pass null to restore.',
      '',
      'The first line names the module:',
      '//mcjs-module {"id":"my-mod","name":"My Mod","version":"1","core":"core@1","entry":"my-mod"}',
      '',
      'The id uses letters, numbers and -.',
      'The entry is the file name without .js.',
      '',
      'When a module loads, the game calls activate(api).',
      'Use the api to add screens and hooks:',
      '',
      'export function activate(api) {',
      "  api.registerScreen('my-screen', (game, parent) => new MyScreen(game, parent));",
      "  api.onWorldStart(() => {});",
      '}',
      '',
      'api.game() returns the running game or null.',
      'api.platform() returns the platform (files, audio, sockets).',
      'api.openScreen(name) opens a screen from a module.',
      '',
      'Example module (saves chat lines to a file):',
      '//mcjs-module {"id":"chat-log","name":"Chat Log","version":"1","core":"core@1","entry":"chat-log"}',
      'export function activate(api) {',
      '  api.onWorldStart(() => {',
      "    const g = api.game();",
      "    if (g) api.platform().saveFile('chat.txt', new TextEncoder().encode('started\\n'));",
      '  });',
      '}',
      '',
      'Package steps:',
      '1. Write the file.  2. Test it.  3. Send the .js file.',
      'Players install it with Import Module on the Modules screen.',
      '',
      'Safety: a module runs code in the tab.',
      'The manifest check cannot stop bad code.',
      'Share the source. Check it before you import.',
    ];
  }

  renderContent(gui) {
    gui.textCentered('Module Guide', this.width / 2, 8, 0xffffff, true);
    const lines = this.guideLines();
    const top = 26, bottom = this.height - 36;
    const per = Math.max(1, Math.floor((bottom - top) / 11));
    const maxScroll = Math.max(0, lines.length - per);
    if (this.scroll > maxScroll) this.scroll = maxScroll;
    let y = top;
    for (let i = this.scroll; i < Math.min(lines.length, this.scroll + per); i++, y += 11) {
      gui.text(lines[i], 24, y, i === 0 ? 0xffffa0 : 0xffffff, i === 0);
    }
    gui.textCentered(maxScroll > 0 ? `Scroll: ${this.scroll + 1}-${Math.min(lines.length, this.scroll + per)} of ${lines.length}` : '', this.width / 2, bottom + 4, 0x808080, false);
  }

  wheel(d) {
    const lines = this.guideLines();
    const per = Math.max(1, Math.floor((this.height - 62) / 11));
    this.scroll = Math.max(0, Math.min(Math.max(0, lines.length - per), this.scroll + (d > 0 ? -3 : 3)));
    return true;
  }

  key(e) {
    if (e.code === 'ArrowDown' || e.code === 'PageDown') { this.wheel(-1); return true; }
    if (e.code === 'ArrowUp' || e.code === 'PageUp') { this.wheel(1); return true; }
    return super.key(e);
  }

  close() { this.game.screens.open(this.parent || new TitleScreen(this.game)); }
}
