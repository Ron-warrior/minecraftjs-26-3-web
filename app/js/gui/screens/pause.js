// GuiIngameMenu
import { tr } from '../i18n.js';
import { Screen } from './manager.js';
import { Button } from '../widgets.js';

export class PauseScreen extends Screen {
  constructor(game) {
    super(game);
  }

  init() {
    const g = this.game;
    const s = g.settings || {};
    const touch = !!(s.touchscreen || (g.touch && g.touch.active));
    const bh = touch ? 30 : 20;
    const gap = touch ? 6 : 4;
    const step = bh + gap;
    const w = Math.min(touch ? 240 : 200, Math.max(160, this.width - 20));
    const cx = Math.floor(this.width / 2);
    const x0 = cx - Math.floor(w / 2);
    const colW = Math.floor((w - 4) / 2);
    // Rows: Return / Achievements+Stats / Edit World / Options+LAN /
    // Schematics / Undo paste (when present) / Save and Quit.
    const rows = 6 + (g.localServer && g.localServer.lastPasteUndo ? 1 : 0);
    const y0 = Math.max(touch ? 54 : 34, Math.floor((this.height - rows * step) / 2) - 8);
    let row = 0;
    const rowY = () => y0 + (row++) * step;

    this.buttons.push(new Button(4, x0, rowY(), w, bh, tr('menu.returnToGame'), () => this.close()));
    this.buttons.push(new Button(5, x0, rowY(), colW, bh, tr('gui.achievements'), () => {
      import('./stats.js').then((m) => g.screens.open(new m.AchievementsScreen(g, this)));
    }));
    this.buttons.push(new Button(6, x0 + w - colW, y0 + (row - 1) * step, colW, bh, tr('gui.stats'), () => {
      import('./stats.js').then((m) => g.screens.open(new m.StatsScreen(g, this)));
    }));
    if (g.localServer) {
      this.buttons.push(new Button(10, x0, rowY(), w, bh, 'Edit World', () => {
        import('../../modules/runtime.js')
          .then(({ loadModule, moduleApi }) => loadModule('singleplayer').then(() => {
            const srv = g.localServer;
            if (!srv) return;
            moduleApi().openScreen('edit-world', this, srv.root || {}, srv.meta, srv);
          }))
          .catch(() => {});
      }));
    }
    this.buttons.push(new Button(0, x0, rowY(), colW, bh, tr('menu.options'), () => {
      import('./options.js').then((m) => g.screens.open(new m.OptionsScreen(g, this)));
    }));
    this.buttons.push(new Button(7, x0 + w - colW, y0 + (row - 1) * step, colW, bh, tr('menu.shareToLan'), () => {
      import('../../modules/runtime.js').then(({ loadModule, moduleApi }) => loadModule('singleplayer').then(() => moduleApi().openScreen('lan', this))).catch(() => {});
    }));
    this.buttons.push(new Button(8, x0, rowY(), w, bh, 'Schematics', () => {
      import('./schematic-import.js').then((m) => g.screens.open(new m.SchematicImportScreen(g, this)));
    }));
    if (g.localServer && g.localServer.lastPasteUndo) {
      this.buttons.push(new Button(9, x0, rowY(), w, bh, 'Undo paste', () => {
        const res = g.localServer.undoSchematicPaste();
        this.buttons = [];
        this.init();
        this.status = res ? 'Undo done: ' + res.cells + ' cells put back.' : 'Nothing to undo.';
      }));
    } else if (!this.status) {
      this.status = '';
    }
    this.buttons.push(new Button(1, x0, rowY(), w, bh, g.localServer ? tr('menu.returnToMenu') : tr('menu.disconnect'), () => g.disconnect(false)));
    this.y0 = y0;
  }

  renderContent(gui) {
    const touch = !!(this.game.settings && this.game.settings.touchscreen);
    gui.textCentered(tr('menu.game'), this.width / 2, touch ? 20 : 18, 0xffffff);
    if (this.status) gui.textCentered(this.status, this.width / 2, touch ? 38 : 32, 0xffffa0, false);
  }
}
