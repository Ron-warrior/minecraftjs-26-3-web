// Modules screen: download, delete and import game modules (see
// docs/MODULES.md). Built-in modules (singleplayer, multiplayer) are plain
// bundles that load on first use; the user can also fetch or remove them
// here by hand. Imported modules are third-party code: the manifest is
// checked before install, and the warning stays on screen because a module
// runs code in this tab.
import { Screen } from './manager.js';
import { Button } from '../widgets.js';
import { platform } from '../../platform/platform.js';
import { TitleScreen } from './menus.js';
import {
  listModules, installBytes, uninstall, loadModule, parseManifest,
  isInstalled, installedBytes, installedManifest, clearSoundCache,
  soundCacheStats, fmtSize,
} from '../../modules/runtime.js';

export const BUILTIN_MODULES = [
  { id: 'singleplayer', name: 'Singleplayer', desc: 'Worlds, world generation, mobs' },
  { id: 'multiplayer', name: 'Multiplayer', desc: 'Server connections, proxies, skins' },
];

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
  }

  async refresh() {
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
      this.rows = rows;
      this.loading = '';
      this.rebuild();
    } catch (e) {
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
      else label = r.installed ? 'Delete' : 'Download';
      const act = new Button(100 + i * 2, cx + 118, y, 84, 20, label, () => this.toggle(r));
      act.enabled = !r.busy && !this.loading;
      this.buttons.push(act);
      y += 26;
    }
    const by = this.height - 52;
    this.buttons.push(new Button(1, cx - 154, by, 100, 20, 'Import Module', () => this.importModule()));
    this.buttons.push(new Button(2, cx - 50, by, 100, 20, 'Guide', () => this.openGuide()));
    this.buttons.push(new Button(0, cx + 54, by, 100, 20, 'Done', () => g.screens.open(this.parent || new TitleScreen(g))));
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
    const picked = await platform().pickFiles({ accept: '.js', multiple: false }).catch(() => []);
    if (!picked || !picked.length) return;
    const file = picked[0];
    this.status = 'Checking module…';
    this.rebuild();
    try {
      const manifest = parseManifest(file.bytes);
      // The trust warning is part of the flow: ask before the code ever runs.
      const trusted = await this.confirmImport(manifest);
      if (!trusted) { this.status = 'Import cancelled.'; this.rebuild(); return; }
      await installBytes(manifest.id, file.bytes);
      this.status = `Imported ${manifest.name} (${manifest.id}). It starts on next use.`;
    } catch (e) {
      this.status = 'Import failed: ' + e.message;
    }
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
      gui.text(r.installed ? fmtSize(r.size) : 'Not downloaded', x + 330, y + 5, 0xa0a0a0, false);
      y += 26;
    }
    if (this.status) gui.textCentered(gui.font.trimToWidth(this.status, this.width - 40), cx, this.height - 78, 0xffffa0, false);
    gui.textCentered('Warning: a module runs code in this tab. Only import modules from people you trust.', cx, this.height - 68, 0xff5555, false);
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
      'A module is one JavaScript file (.js).',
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
