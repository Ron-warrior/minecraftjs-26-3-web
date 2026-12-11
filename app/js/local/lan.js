// Local-SP multiplayer extras (R5): Share-to-LAN flow + Realms notice.
// Upstream (pause.js/menus.js) holds only one-line open-hooks each —
// every behavior lives here and in LocalServer (lanOpen/allowCheats).
import { tr } from '../modules/shared.js';
import { Screen } from '../modules/shared.js';
import { Button } from '../modules/shared.js';

// GuiShareToLan (vanilla layout): mode-for-others + cheats toggles,
// Start publishes (local effects only — see LocalServer.openLan),
// Cancel returns. Browser clients can't bind a LAN port (a later,
// transport-sized rung), so no port is ever printed.
export class ShareToLanScreen extends Screen {
  constructor(game, parent) {
    super(game);
    this.parent = parent || null;
    this.background = 'dirt';
    const S = game.localServer;
    this.mode = (S && S.lanMode) || 'survival';
    this.cheats = S ? !!S.allowCheats : false;
  }

  modeLabel() { return tr('selectWorld.gameMode') + ': ' + tr('selectWorld.gameMode.' + this.mode); }

  cheatsLabel() { return tr('selectWorld.allowCommands').replace(/:\s*$/, '') + ': ' + tr(this.cheats ? 'options.on' : 'options.off'); }

  init() {
    const g = this.game, cx = Math.floor(this.width / 2), y = this.height / 4;
    this.buttons.push(new Button(0, cx - 154, y, 308, 20, this.modeLabel(), () => {
      this.mode = this.mode === 'survival' ? 'creative' : this.mode === 'creative' ? 'adventure' : 'survival';
      this.buttons[0].label = this.modeLabel();
    }));
    this.buttons.push(new Button(1, cx - 154, y + 24, 308, 20, this.cheatsLabel(), () => {
      this.cheats = !this.cheats;
      this.buttons[1].label = this.cheatsLabel();
    }));
    this.buttons.push(new Button(2, cx - 154, y + 82, 155, 20, tr('lanServer.start'), () => this.start()));
    this.buttons.push(new Button(3, cx + 5, y + 82, 149, 20, tr('gui.cancel'), () => g.screens.open(this.parent)));
  }

  start() {
    const S = this.game.localServer;
    if (S) S.openLan(this.mode, this.cheats);
    this.game.screens.open(null); // vanilla closes to the game
  }

  renderContent(gui) {
    gui.textCentered(tr('menu.shareToLan'), this.width / 2, 40, 0xffffff, true);
  }
}

// Realms without a Mojang session (vanilla would bounce to an auth
// error): enabled button, honest notice, back out. No fake portal.
export class RealmsNoticeScreen extends Screen {
  constructor(game, parent) {
    super(game);
    this.parent = parent || null;
    this.background = 'dirt';
  }
  init() {
    this.lines = [
      'Minecraft Realms needs a signed-in Mojang account,',
      'and this client runs offline: single-player worlds',
      'plus direct and relayed servers only.',
    ];
    this.buttons.push(new Button(0, this.width / 2 - 100, this.height - 66, 200, 20, tr('gui.back'), () => this.game.screens.open(this.parent)));
  }
  renderContent(gui) {
    gui.textCentered(tr('menu.online'), this.width / 2, 40, 0xffffff, true);
    let y = this.height / 2 - 20;
    for (const l of this.lines) { gui.textCentered(l, this.width / 2, y, 0xa0a0a0); y += 12; }
  }
}
