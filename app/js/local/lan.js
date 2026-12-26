// Local-SP multiplayer extras: Share-to-LAN, relay LAN worlds, Join a LAN
// world, and the Realms notice. Every holder runs through the same join policy
// (lock, whitelist, Ask to Join) and the same LanHostBridge/LanGuestBridge.
import { tr } from '../modules/shared.js';
import { Screen } from '../modules/shared.js';
import { Button } from '../modules/shared.js';
import { hostTransport, guestTransport, rtcSupported } from '../net/lan-rtc.js';
import { localCode, isLocalCode, localTransport } from '../net/lan-local.js';
import { LanHostBridge, LanGuestBridge, installLanCleanup } from './lan-bridge.js';
import { lanPanel } from './lan-ui.js';
import { LanAccess, cleanLanName } from '../net/lan-access.js';
import { LanRelayHost, LanRelayGuest, listLanRooms, resolveLanRelayUrl } from '../net/lan-relay.js';

function defaultLanRelayUrl(game) {
  try {
    return String((game && game.settings && (game.settings.lanRelay || (game.settings.config && game.settings.config.lanRelay))) || '').trim();
  } catch { return ''; }
}

function roomLabel(room) {
  const lock = room.locked ? '🔒' : '🔓';
  const flags = [];
  if (room.askToJoin) flags.push('Ask to Join');
  if (room.whitelistOnly) flags.push('Whitelist');
  const extra = flags.length ? ' · ' + flags.join(' · ') : '';
  return `${lock} ${room.name} — ${room.hostName} (${room.players}/${room.maxPlayers})${extra}`;
}

// Accept/Deny buttons on a host panel, shown only while an Ask to Join request
// is pending. Replaces any previous buttons when requests arrive one by one.
function wireHostAsk(panel, bridge) {
  let req = null;
  let acceptBtn = null;
  let denyBtn = null;
  const hide = () => {
    if (acceptBtn) acceptBtn.style.display = 'none';
    if (denyBtn) denyBtn.style.display = 'none';
  };
  bridge.askHandler = (peer) => {
    req = peer;
    if (!acceptBtn) {
      acceptBtn = panel.addButton('Accept', () => {
        if (!req) return;
        const p = req; req = null;
        bridge.acceptJoin(p.id);
      });
      denyBtn = panel.addButton('Deny', () => {
        if (!req) return;
        const p = req; req = null;
        bridge.denyJoin(p.id, 'The host refused the join.');
      });
    }
    acceptBtn.textContent = 'Accept ' + peer.name;
    acceptBtn.style.display = '';
    denyBtn.style.display = '';
    const lock = bridge.access && bridge.access.locked ? '🔒 ' : '';
    panel.setStatus(`${lock}Ask to Join: ${peer.name} wants to join.`, '#ffd479');
  };
  bridge.world.onAskAnswered = (peer, accepted, reason) => {
    if (req && req.id === peer.id) req = null;
    hide();
    if (accepted) panel.setStatus(`🔓 ${peer.name} joined the world.`, '#9f9');
    else panel.setStatus(`Refused ${peer.name}${reason ? ': ' + reason : ''}`, '#ff8080');
  };
}

// A separate Ask to Join prompt for a relay host whose main panel was hidden.
function openRelayAskPrompt(lobby) {
  let current = null;
  const ask = (guest) => {
    if (current && current.isOpen()) {
      current.setStatus(`🔒 Ask to Join: ${guest.name} wants to join.`, '#ffd479');
      current._guest = guest;
      return;
    }
    current = lanPanel({
      title: 'Ask to Join',
      lines: [
        '🔒 A player wants to join your relay LAN world.',
        'Accept to let them in. Deny keeps them out.',
        'Names are typed by each player; this is not a login.',
      ],
      input: null,
      buttons: [
        { label: 'Accept', onClick: (p) => {
          const g = p._guest; if (!g) return;
          p._guest = null;
          lobby.acceptGuest(g.id);
          p.setStatus('Accepted. Loading their world...', '#9f9');
          setTimeout(() => p.close(), 500);
        } },
        { label: 'Deny', onClick: (p) => {
          const g = p._guest; if (!g) return;
          p._guest = null;
          lobby.denyGuest(g.id, 'The host refused the join.');
          p.setStatus('Refused.', '#ff8080');
          setTimeout(() => p.close(), 500);
        } },
        { label: 'Close', onClick: (p) => p.close() },
      ],
      onClose: () => { current = null; },
    });
    current._guest = guest;
    current.setStatus(`🔒 Ask to Join: ${guest.name} wants to join.`, '#ffd479');
  };
  const clear = (guest) => {
    if (!current) return;
    if (guest && current._guest && current._guest.id !== guest.id) return;
    current._guest = null;
    try { current.close(); } catch {}
    current = null;
  };
  return { ask, clear, close: () => { if (current) { current._guest = null; current.close(); current = null; } } };
}

// GuiShareToLan (vanilla layout): mode-for-others + cheats toggles, plus lock,
// whitelist, Ask to Join and cross-device relay sharing. Cancel returns.
export class ShareToLanScreen extends Screen {
  constructor(game, parent) {
    super(game);
    this.parent = parent || null;
    this.background = 'dirt';
    const S = game.localServer;
    this.mode = (S && S.lanMode) || 'survival';
    this.cheats = S ? !!S.allowCheats : false;
    this.access = LanAccess.fromJSON(game.lanAccess || {});
  }

  modeLabel() { return tr('selectWorld.gameMode') + ': ' + tr('selectWorld.gameMode.' + this.mode); }
  cheatsLabel() { return tr('selectWorld.allowCommands').replace(/:\s*$/, '') + ': ' + tr(this.cheats ? 'options.on' : 'options.off'); }
  lockLabel() { return 'Lock world: ' + (this.access.locked ? 'ON' : 'OFF'); }
  askLabel() { return 'Ask to Join: ' + (this.access.askToJoin ? 'ON' : 'OFF'); }
  whitelistLabel() { return 'Whitelist (' + this.access.whitelist.length + ')'; }

  syncAccess() {
    const g = this.game;
    g.lanAccess = this.access.toJSON();
    if (this.lockBtn) this.lockBtn.label = this.lockLabel();
    if (this.askBtn) this.askBtn.label = this.askLabel();
    if (this.whitelistBtn) this.whitelistBtn.label = this.whitelistLabel();
    if (g.lanHost && typeof g.lanHost.setAccess === 'function') {
      try { g.lanHost.setAccess(this.access.toJSON()); } catch {}
    }
    if (g.lanRelayHost && !g.lanRelayHost.closed && typeof g.lanRelayHost.updateAccess === 'function') {
      try { g.lanRelayHost.updateAccess(this.access.toJSON()); } catch {}
    }
  }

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
    this.lockBtn = new Button(5, cx - 154, y + 138, 155, 20, this.lockLabel(), () => {
      this.access.setLocked(!this.access.locked);
      this.syncAccess();
    });
    this.askBtn = new Button(6, cx + 5, y + 138, 149, 20, this.askLabel(), () => {
      this.access.setAskToJoin(!this.access.askToJoin);
      this.syncAccess();
    });
    this.whitelistBtn = new Button(7, cx - 154, y + 166, 308, 20, this.whitelistLabel(), () => this.openWhitelist());
    this.buttons.push(this.lockBtn, this.askBtn, this.whitelistBtn);
    this.buttons.push(new Button(8, cx - 154, y + 194, 308, 20, 'Share via relay (other devices)', () => this.startRelay()));
  }

  openWhitelist() {
    const panel = lanPanel({
      title: 'LAN whitelist',
      lines: ['Names on this list enter at once. With Ask to Join off, only listed names can enter.', 'Names are typed by each player; this list is not a password or account login.'],
      input: null,
      fields: [{ key: 'names', label: 'Player names (one per line, or comma separated)', value: this.access.whitelist.join('\n'), placeholder: 'Alice\nBob', multiline: true, rows: 5 }],
      buttons: [
        { label: 'Save', onClick: (p) => {
          this.access.setWhitelist(p.getField('names'));
          this.syncAccess();
          p.close();
        } },
        { label: 'Cancel', onClick: (p) => p.close() },
      ],
    });
  }

  startLocal() {
    const g = this.game;
    const S = g.localServer;
    if (!S) return;
    this.syncAccess();
    const code = localCode();
    const t = localTransport(code, 'host');
    const bridge = new LanHostBridge(g, t, { access: this.access });
    g.lanHost = bridge;
    bridge.start();
    S.openLan(this.mode, this.cheats);
    const lock = this.access.locked ? '🔒 Locked' : '🔓 Open';
    const panel = lanPanel({
      title: 'Open to LAN (this browser)',
      lines: [
        'Open this page in a second tab or window on this computer.',
        'Choose Join a LAN world and paste the join code. No answer code is needed.',
        'For another device, close this and use the relay or WebRTC codes instead.',
      ],
      code,
      codeLabel: 'Join code',
      input: null,
      buttons: [{ label: 'Hide panel', onClick: (p) => p.hide() }],
    });
    wireHostAsk(panel, bridge);
    panel.setStatus(`Hosting (${lock}). Waiting for the second tab…`);
    const wait = setInterval(() => {
      if (bridge.session.closed) { clearInterval(wait); if (panel.isOpen()) panel.setStatus('The connection closed.', '#ff8080'); }
      else if (bridge.session.open && S.remotePlayers && S.remotePlayers.size && panel.isOpen()) panel.setStatus(`A player joined (${lock}).`, '#9f9');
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
    this.syncAccess();
    const panel = lanPanel({
      title: 'Open to LAN (WebRTC codes)',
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
        { label: 'Hide panel', onClick: (p) => { p.hide(); g.screens.open(this.parent); } },
      ],
    });
    let t;
    try { t = await hostTransport(); } catch (e) { panel.setStatus('WebRTC failed: ' + (e.message || e), '#ff8080'); return; }
    panel.setCode(t.offerCode);
    panel.setStatus(`World mode: ${this.mode}, cheats ${this.cheats ? 'ON' : 'OFF'} · ${this.access.locked ? '🔒 Locked' : '🔓 Open'}`);
    const bridge = new LanHostBridge(g, t, { access: this.access });
    g.lanHost = bridge;
    wireHostAsk(panel, bridge);
    bridge.start();
    S.openLan(this.mode, this.cheats);
    const wait = setInterval(() => {
      if (!bridge.session) return;
      if (bridge.session.open && bridge.session.peer) {
        clearInterval(wait);
        if (panel.isOpen()) panel.setStatus('Connected. ' + (S.remotePlayers && S.remotePlayers.size ? 'A player joined.' : ''), '#9f9');
        setTimeout(() => { if (panel.isOpen()) { panel.hide(); g.screens.open(null); } }, 700);
      } else if (bridge.session.closed) {
        clearInterval(wait);
        if (panel.isOpen()) panel.setStatus('The connection closed.', '#ff8080');
      }
    }, 250);
  }

  async startRelay() {
    const g = this.game;
    const S = g.localServer;
    if (!S) return;
    // Wrap leaveWorld before publishing: a relay host can leave before any
    // guest is paired, so no LanHostBridge exists yet to install cleanup.
    installLanCleanup(g);
    this.syncAccess();
    let lobby = null;
    let askPrompt = null;
    let panel = null;
    const clearInlineAsk = (guest) => {
      if (!panel) return;
      if (guest && panel._guest && panel._guest.id !== guest.id) return;
      panel._guest = null;
      if (panel._accept) panel._accept.style.display = 'none';
      if (panel._deny) panel._deny.style.display = 'none';
    };
    const clearAskPrompt = (guest) => {
      if (!askPrompt) return;
      if (guest && typeof askPrompt.clear === 'function') { try { askPrompt.clear(guest); } catch {} }
      else if (!guest) { try { askPrompt.close(); } catch {} askPrompt = null; }
    };
    const stopRelay = () => {
      clearInlineAsk();
      clearAskPrompt();
      askPrompt = null;
      try { if (lobby && !lobby.closed) lobby.close(); } catch {}
      if (g.lanRelayHost === lobby) g.lanRelayHost = null;
      if (g.lanHost && g.lanHost._relay) { try { g.lanHost.stopHosting(); } catch {} g.lanHost = null; }
    };
    panel = lanPanel({
      title: 'Share via relay',
      lines: [
        'Publish this world to a LAN relay lobby. Other computers on the internet can then find it in Join a LAN world → Browse relay worlds.',
        'The relay only sees room text and forwards your encrypted-free game messages: share the address with people you trust.',
      ],
      input: null,
      fields: [
        { key: 'relay', label: 'Relay WebSocket address', value: defaultLanRelayUrl(g), placeholder: 'wss://your-relay.example/lan' },
        { key: 'whitelist', label: 'Whitelist (optional; one name per line)', value: this.access.whitelist.join('\n'), placeholder: 'Alice\nBob', multiline: true, rows: 3 },
      ],
      buttons: [
        { label: 'Publish world', onClick: async (p) => {
          const url = resolveLanRelayUrl(p.getField('relay'));
          if (!url) { p.setStatus('Enter a WebSocket relay address, for example wss://relay.example/lan.', '#ff8080'); return; }
          this.access.setWhitelist(p.getField('whitelist'));
          this.syncAccess();
          if (lobby) return;
          const room = {
            name: (S.meta && S.meta.name) || 'LAN World',
            hostName: cleanLanName(g.username, 'Host'),
            mode: this.mode, worldType: S.worldType || 'default',
            players: 1, maxPlayers: 2,
          };
          lobby = new LanRelayHost({
            url,
            room,
            access: this.access,
            onAskToJoin: (guest) => {
              if (panel && panel.isOpen()) {
                // show inline buttons and status on the main panel
                if (!panel._accept) {
                  panel._accept = panel.addButton('Accept', () => {
                    const current = panel._guest;
                    if (!current) return;
                    clearInlineAsk();
                    clearAskPrompt();
                    lobby && lobby.acceptGuest(current.id);
                    panel.setStatus('Accepted. Loading their world...', '#9f9');
                  });
                  panel._deny = panel.addButton('Deny', () => {
                    const current = panel._guest;
                    if (!current) return;
                    clearInlineAsk();
                    clearAskPrompt();
                    lobby && lobby.denyGuest(current.id, 'The host refused the join.');
                    panel.setStatus('Refused.', '#ff8080');
                  });
                }
                panel._guest = guest;
                panel._accept.style.display = '';
                panel._deny.style.display = '';
                panel._accept.textContent = 'Accept ' + guest.name;
                panel.setStatus(`🔒 Ask to Join: ${guest.name} wants to join.`, '#ffd479');
              } else {
                if (!askPrompt) askPrompt = openRelayAskPrompt(lobby);
                askPrompt.ask(guest);
              }
            },
            onAskCancelled: (guest, reason) => {
              clearInlineAsk(guest);
              clearAskPrompt(guest);
              if (panel && panel.isOpen()) panel.setStatus(`Ask to Join for ${guest.name} ended${reason ? ': ' + reason : '.'}`, '#ffd479');
            },
            onPeerChannel: (channel, guest) => {
              clearInlineAsk();
              clearAskPrompt();
              channel._relay = true;
              const bridge = new LanHostBridge(g, channel, { access: this.access, autoAccept: true });
              if (g.lanHost && g.lanHost !== bridge) { try { g.lanHost.stopHosting(); } catch {} }
              bridge._relay = true;
              g.lanHost = bridge;
              bridge.start();
              S.openLan(this.mode, this.cheats);
              if (panel && panel.isOpen()) panel.setStatus(`🔓 ${guest.name} joined the world.`, '#9f9');
              const hideTimer = setTimeout(() => { try { panel && panel.hide(); g.screens.open(null); } catch {} }, 700);
              if (hideTimer && hideTimer.unref) hideTimer.unref();
            },
            onPeerLeft: (guest, reason) => {
              clearInlineAsk(guest);
              clearAskPrompt(guest);
              if (panel && panel.isOpen()) panel.setStatus(`🔓 ${guest.name} left. The world is still listed.`, '#ffd479');
            },
            onError: (e) => { if (panel && panel.isOpen()) panel.setStatus('Relay error: ' + (e && e.message || e), '#ff8080'); },
          });
          lobby._closeUi = () => {
            clearInlineAsk();
            clearAskPrompt();
            askPrompt = null;
            try { panel && panel.close(); } catch {}
          };
          g.lanRelayHost = lobby;
          p.setStatus('Publishing the world to the relay...');
          try {
            const published = await lobby.start();
            if (panel && panel.isOpen()) {
              panel.setStatus(`🔓 Listed as “${published.name}” (room ${lobby.roomId}). Share the relay address with your friends.`, '#9f9');
            }
          } catch (e) {
            p.setStatus('Could not publish: ' + (e && e.message || e), '#ff8080');
            try { lobby.close(); } catch {}
            if (g.lanRelayHost === lobby) g.lanRelayHost = null;
            lobby = null;
          }
        } },
        { label: 'Hide panel', onClick: (p) => p.hide() },
        { label: 'Stop sharing', onClick: (p) => { stopRelay(); p.close(); } },
      ],
      onClose: () => { /* Hide keeps the room; Stop sharing cleans up explicitly. */ },
    });
    const relayLockBtn = panel.addButton('Lock world: ' + (this.access.locked ? 'ON' : 'OFF'), () => {
      this.access.setLocked(!this.access.locked);
      this.syncAccess();
      relayLockBtn.textContent = 'Lock world: ' + (this.access.locked ? 'ON' : 'OFF');
      if (panel) panel.setStatus(`World is ${this.access.locked ? '🔒 locked' : '🔓 open'}.`, '#ffd479');
    });
    const relayAskBtn = panel.addButton('Ask to Join: ' + (this.access.askToJoin ? 'ON' : 'OFF'), () => {
      this.access.setAskToJoin(!this.access.askToJoin);
      this.syncAccess();
      relayAskBtn.textContent = 'Ask to Join: ' + (this.access.askToJoin ? 'ON' : 'OFF');
      if (panel) panel.setStatus(`Ask to Join is ${this.access.askToJoin ? 'ON' : 'OFF'}.`, '#ffd479');
    });
    panel._lobby = lobby;
  }

  renderContent(gui) {
    gui.textCentered(tr('menu.shareToLan'), this.width / 2, 30, 0xffffff, true);
  }
}

// Join a LAN world: paste the host's local/offer code, or browse a relay lobby.
// The guest runs an in-memory world with the host's seed, so nothing is saved
// on the guest's machine and no host save is touched.
export function joinLan(game, root) {
  let joined = false;
  let relayGuest = null;
  let roomButtons = [];
  const panel = lanPanel({
    title: 'Join a LAN world',
    lines: [
      'Same browser: paste the local join code and press Continue.',
      'WebRTC code: paste the offer code, press Continue, and send the answer code back to the host.',
      'Relay: enter the relay WebSocket address and press Browse relay worlds.',
    ],
    codeLabel: 'Answer code (WebRTC only; send this back)',
    inputLabel: 'Join code or offer code from the host',
    fields: [{ key: 'relay', label: 'Relay WebSocket address', value: defaultLanRelayUrl(game), placeholder: 'wss://your-relay.example/lan' }],
    buttons: [
      { label: 'Continue', onClick: async (p) => {
        if (joined) return;
        let t, bridge;
        const input = p.getInput();
        const guestName = cleanLanName(game && game.username, 'Guest');
        if (isLocalCode(input)) {
          // same browser, second tab
          t = localTransport(input, 'guest');
          bridge = new LanGuestBridge(game, root, t);
          game.lanGuest = bridge;
          bridge.onJoinWait = () => p.setStatus('Waiting for the host to let you join...', '#ffd479');
          bridge.onJoinDenied = (reason) => p.setStatus('Could not join: ' + reason, '#ff8080');
          bridge.onJoined = () => { joined = true; p.setStatus('Joined the host in this browser.', '#9f9'); setTimeout(() => p.close(), 600); };
          p.setStatus('Joining in this browser…');
          return;
        }
        if (!input || !String(input).trim().startsWith('MCJSLAN1:')) {
          p.setStatus('Paste a local join code or WebRTC offer code, or browse the relay list.', '#ff8080');
          return;
        }
        try { t = await guestTransport(input); } catch (e) { p.setStatus('Could not use that code: ' + (e && e.message || e), '#ff8080'); return; }
        bridge = new LanGuestBridge(game, root, t);
        game.lanGuest = bridge;
        bridge.onJoinWait = () => p.setStatus('Waiting for the host to let you join...', '#ffd479');
        bridge.onJoinDenied = (reason) => p.setStatus('Could not join: ' + reason, '#ff8080');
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
        void guestName;
      } },
      { label: 'Browse relay worlds', onClick: (p) => browseRelay(p) },
      { label: 'Close', onClick: (p) => p.close() },
    ],
    onClose: () => {
      if (!joined && relayGuest) { try { relayGuest.close(); } catch {} relayGuest = null; }
    },
  });

  function clearRoomButtons() {
    for (const b of roomButtons.splice(0)) { try { b.remove(); } catch {} }
  }

  async function browseRelay(p) {
    const url = resolveLanRelayUrl(p.getField('relay'));
    if (!url) { p.setStatus('Enter a WebSocket relay address, for example wss://relay.example/lan.', '#ff8080'); return; }
    clearRoomButtons();
    p.setStatus('Looking for LAN worlds on the relay...');
    let rooms;
    try { rooms = await listLanRooms(url, { WebSocketImpl: globalThis.WebSocket }); }
    catch (e) { p.setStatus('Could not reach the relay: ' + (e && e.message || e), '#ff8080'); return; }
    if (!rooms.length) { p.setStatus('No LAN worlds are listed on this relay.', '#ffd479'); return; }
    p.setStatus(`${rooms.length} LAN world${rooms.length === 1 ? '' : 's'} found. Pick one to join.`, '#9f9');
    for (const room of rooms) {
      const b = p.addButton(roomLabel(room), async () => {
        if (joined) return;
        if (room.locked) { p.setStatus('That world is locked.', '#ff8080'); return; }
        clearRoomButtons();
        const guestName = cleanLanName(game && game.username, 'Guest');
        p.setStatus(`Asking to join “${room.name}”` + (room.askToJoin ? ' (Ask to Join)' : '') + '...');
        const guest = new LanRelayGuest({
          url,
          name: guestName,
          onWait: () => p.setStatus('Waiting for the host to let you join...', '#ffd479'),
          onDenied: (reason) => p.setStatus('Could not join: ' + reason, '#ff8080'),
          onError: (e) => p.setStatus('Relay error: ' + (e && e.message || e), '#ff8080'),
          onChannel: (channel, info) => {
            const bridge = new LanGuestBridge(game, root, channel);
            game.lanGuest = bridge;
            bridge.onJoinWait = () => p.setStatus('Waiting for the host to let you join...', '#ffd479');
            bridge.onJoinDenied = (reason) => p.setStatus('Could not join: ' + reason, '#ff8080');
            bridge.onJoined = () => {
              joined = true;
              p.setStatus(`Joined “${info.room && info.room.name || room.name}”. World loaded.`, '#9f9');
              setTimeout(() => p.close(), 600);
            };
          },
          onPeerLeft: (reason) => {
            if (game.lanRelayGuest === guest) game.lanRelayGuest = null;
            if (!joined) p.setStatus('The host closed the room.', '#ff8080');
          },
        });
        relayGuest = guest;
        game.lanRelayGuest = guest;
        try {
          await guest.join(room.id, guestName);
          p.setStatus('The host accepted. Loading the world...', '#9f9');
        } catch (e) {
          p.setStatus('Could not join: ' + (e && e.message || e), '#ff8080');
          try { guest.close(); } catch {}
          if (relayGuest === guest) relayGuest = null;
          if (game.lanRelayGuest === guest) game.lanRelayGuest = null;
        }
      });
      if (room.locked) b.disabled = true;
      roomButtons.push(b);
    }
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
    let y = this.height / 2 - 30;
    for (const l of this.lines) { gui.textCentered(l, this.width / 2, y, 0xa0a0a0); y += 12; }
  }
}
