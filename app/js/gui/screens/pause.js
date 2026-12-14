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
    const cx = this.width / 2, y = this.height / 4;
    this.buttons.push(new Button(4, cx - 100, y + 24 - 16, 200, 20, tr('menu.returnToGame'), () => this.close()));
    this.buttons.push(new Button(5, cx - 100, y + 48 - 16, 98, 20, tr('gui.achievements'), () => {
      import('./stats.js').then((m) => g.screens.open(new m.AchievementsScreen(g, this)));
    }));
    this.buttons.push(new Button(6, cx + 2, y + 48 - 16, 98, 20, tr('gui.stats'), () => {
      import('./stats.js').then((m) => g.screens.open(new m.StatsScreen(g, this)));
    }));
    this.buttons.push(new Button(0, cx - 100, y + 96 - 16, 98, 20, tr('menu.options'), () => {
      import('./options.js').then((m) => g.screens.open(new m.OptionsScreen(g, this)));
    }));
    const lan = new Button(7, cx + 2, y + 96 - 16, 98, 20, tr('menu.shareToLan'), () => {
      import('../../modules/runtime.js').then(({ loadModule, moduleApi }) => loadModule('singleplayer').then(() => moduleApi().openScreen('lan', this))).catch(() => {});
    });
    this.buttons.push(lan);
    // Schematic import belongs in the world too: paste happens at your feet.
    this.buttons.push(new Button(8, cx - 100, y + 72 - 16, 200, 20, 'Schematics', () => {
      import('./schematic-import.js').then((m) => g.screens.open(new m.SchematicImportScreen(g, this)));
    }));
    // One paste, one undo: the same record the import screen uses.
    if (g.localServer && g.localServer.lastPasteUndo) {
      this.buttons.push(new Button(9, cx - 100, y + 120 - 16, 200, 20, 'Undo paste', () => {
        const res = g.localServer.undoSchematicPaste();
        this.buttons = [];
        this.init();
        // after init(), which clears it: keep the result on screen
        this.status = res ? 'Undo done: ' + res.cells + ' cells put back.' : 'Nothing to undo.';
      }));
    } else if (!this.status) {
      this.status = '';
    }
    // GuiIngameMenu: singleplayer (integrated server) saves and quits to the
    // title; remote servers just disconnect.
    this.buttons.push(new Button(1, cx - 100, y + 144 - 16, 200, 20, g.localServer ? tr('menu.returnToMenu') : tr('menu.disconnect'), () => g.disconnect(false)));
  }

  renderContent(gui) {
    gui.textCentered(tr('menu.game'), this.width / 2, 40, 0xffffff);
    if (this.status) gui.textCentered(this.status, this.width / 2, 50, 0xffffa0, false);
  }
}
