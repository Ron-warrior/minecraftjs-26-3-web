// Local-SP multiplayer extras (R5): Share-to-LAN flow + Realms notice.
// Upstream (pause.js/menus.js) holds only one-line open-hooks each —
// every behavior lives here and in LocalServer (lanOpen/allowCheats).
import { tr } from '../modules/shared.js';
import { Screen } from '../modules/shared.js';
import { Button } from '../modules/shared.js';
import { hostTransport, guestTransport, rtcSupported } from '../net/lan-rtc.js';
import { localCode, isLocalCode, localTransport } from '../net/lan-local.js';
import { LanHostBridge, LanGuestBridge } from './lan-bridge.js';
import { lanPanel } from './lan-ui.js';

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
    // second tab on this computer: BroadcastChannel, one short join code
    this.buttons.push(new Button(4, cx - 154, y + 110, 308, 20, 'Start for a second tab (this browser)', () => this.startLocal()));
  }

  startLocal() {
    const g = this.game;
    const S = g.localServer;
    if (!S) return;
    const code = localCode();
    const t = localTransport(code, 'host');
    const bridge = new LanHostBridge(g, t);
    g.lanHost = bridge;
    bridge.start();
    S.openLan(this.mode, this.cheats);
    const panel = lanPanel({
      title: 'Open to LAN (this browser)',
      lines: [
        'Open this page in a second tab or window on this computer.',
        'Choose Join a LAN world and paste the join code. No answer code is needed.',
        'For a player on another device, close this and use the WebRTC codes instead.',
      ],
      code,
      codeLabel: 'Join code',
      input: null,
      buttons: [{ label: 'Close', onClick: (p) => p.close() }],
    });
    panel.setStatus('Hosting. Waiting for the second tab…');
    const wait = setInterval(() => {
      if (bridge.session.closed) { clearInterval(wait); panel.setStatus('The connection closed.', '#ff8080'); }
      else if (bridge.session.open && S.remotePlayers && S.remotePlayers.size) panel.setStatus('A player joined.', '#9f9');
    }, 500);
    g.screens.open(null);
  }

  async start() {
    const g = this.game;
    const S = g.localServer;
    if (!S) return;
    if (!rtcSupported()) {
      lanPanel({ title: 'Open to LAN', lines: ['This browser has no WebRTC, so a second player cannot join.'], input: null, buttons: [{ label: 'Back', onClick: (p) => p.close() }] });
      return;
    }
    const panel = lanPanel({
      title: 'Open to LAN',
      lines: [
        'Send the offer code to the other player (any chat, mail or notes app).',
        'They open this page, choose Join a LAN world, paste it, and send back the answer code.',
        'Then paste the answer code here and press Connect.',
      ],
      codeLabel: 'Offer code (send this)',
      inputLabel: 'Answer code from the other player',
      buttons: [
        { label: 'Connect', onClick: async (p) => {
          try {
            await t.acceptAnswer(p.getInput());
            p.setStatus('Waiting for the other player to finish connecting...');
          } catch (e) { p.setStatus('Could not use that code: ' + (e && e.message || e), '#ff8080'); }
        } },
        { label: 'Close', onClick: (p) => { p.close(); g.screens.open(this.parent); } },
      ],
    });
    let t;
    try { t = await hostTransport(); } catch (e) { panel.setStatus('WebRTC failed: ' + (e.message || e), '#ff8080'); return; }
    panel.setCode(t.offerCode);
    const bridge = new LanHostBridge(g, t);
    g.lanHost = bridge;
    bridge.start();
    S.openLan(this.mode, this.cheats);
    const wait = setInterval(() => {
      if (!bridge.session) return;
      if (bridge.session.open) {
        clearInterval(wait);
        panel.setStatus('Connected. ' + (S.remotePlayers && S.remotePlayers.size ? 'A player joined.' : ''), '#9f9');
        setTimeout(() => { panel.close(); g.screens.open(null); }, 700);
      } else if (bridge.session.closed) {
        clearInterval(wait);
        panel.setStatus('The connection closed.', '#ff8080');
      }
    }, 250);
  }

  renderContent(gui) {
    gui.textCentered(tr('menu.shareToLan'), this.width / 2, 40, 0xffffff, true);
  }
}

// Join a LAN world: paste the host's offer code, send back the answer code.
// The guest runs an in-memory world with the host's seed, so nothing is saved
// on the guest's machine and no host save is touched.
export function joinLan(game, root) {
  if (!rtcSupported()) {
    lanPanel({ title: 'Join a LAN world', lines: ['This browser has no WebRTC, so it cannot join.'], input: null, buttons: [{ label: 'Back', onClick: (p) => p.close() }] });
    return;
  }
  let joined = false;
  const panel = lanPanel({
    title: 'Join a LAN world',
    lines: [
      'Paste the offer code the host sent you, then press Continue.',
      'Send the answer code back to the host. When they press Connect, you join.',
    ],
    codeLabel: 'Answer code (send this back)',
    inputLabel: 'Offer code from the host',
    buttons: [
      { label: 'Continue', onClick: async (p) => {
        if (joined) return;
        let t, bridge;
        const input = p.getInput();
        if (isLocalCode(input)) {
          // same browser, second tab
          t = localTransport(input, 'guest');
          bridge = new LanGuestBridge(game, root, t);
          game.lanGuest = bridge;
          bridge.onJoined = () => { joined = true; p.setStatus('Joined the host in this browser.', '#9f9'); setTimeout(() => p.close(), 600); };
          p.setStatus('Joining in this browser…');
          return;
        }
        try { t = await guestTransport(input); } catch (e) { p.setStatus('Could not use that code: ' + (e && e.message || e), '#ff8080'); return; }
        bridge = new LanGuestBridge(game, root, t);
        game.lanGuest = bridge;
        bridge.onJoined = () => {
          joined = true;
          p.setStatus('Connected. ' + (t.answerCode ? 'World loaded.' : ''), '#9f9');
          setTimeout(() => p.close(), 600);
        };
        p.setCode(t.answerCode);
        p.setStatus('Send the answer code to the host, then wait.');
        const wait = setInterval(() => {
          if (t.closed && !joined) { clearInterval(wait); p.setStatus('The connection closed before the world loaded.', '#ff8080'); }
        }, 500);
      } },
      { label: 'Cancel', onClick: (p) => p.close() },
    ],
  });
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
