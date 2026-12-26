// LAN join policy + relay lobby end-to-end.
// Run: node tests/test-lan-relay263.mjs
import { LanAccess, parseLanWhitelist, cleanLanName } from '../app/js/net/lan-access.js';
import { T, encode, decode } from '../app/js/net/lan-proto.js';
import { LanHost, LanGuest } from '../app/js/net/lan-session.js';
import { fakePair } from '../app/js/net/lan-fake.js';
import {
  LanRelayHost, LanRelayGuest, listLanRooms, resolveLanRelayUrl, LAN_RELAY_PROTOCOL,
} from '../app/js/net/lan-relay.js';
import { createLanRelayServer } from '../tools/lan-relay-server.mjs';
import { LanHostBridge, installLanCleanup } from '../app/js/local/lan-bridge.js';
import { ShareToLanScreen } from '../app/js/local/lan.js';

let checks = 0, failed = 0;
const ok = (name, cond, got) => {
  checks++;
  if (cond) { console.log('ok   ' + name); return; }
  failed++;
  console.log('FAIL ' + name + (got === undefined ? '' : '  (got ' + JSON.stringify(got) + ')'));
};
const eq = (name, a, b) => ok(name + ' = ' + JSON.stringify(b), a === b, a);
const wait = (ms = 25) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 1500) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { if (fn()) return true; await wait(10); }
  return !!fn();
}

// ---- 1. join policy -------------------------------------------------------
{
  eq('clean name strips formatting and trims', cleanLanName(' §aAlice  Smith '), 'Alice Smith');
  eq('clean name falls back', cleanLanName('', 'Guest'), 'Guest');
  const list = parseLanWhitelist('Alice, bob\nALICE\n; Carol');
  ok('whitelist parses comma/newline/semicolon and dedupes', list.length === 3 && list[0] === 'Alice' && list[2] === 'Carol', list);

  const open = new LanAccess();
  eq('open world accepts', open.decide('Alice').action, 'accept');

  const locked = new LanAccess({ locked: true });
  eq('locked world denies everyone', locked.decide('Alice').action, 'deny');
  ok('locked summary has a lock icon', locked.summary().icon === '🔒');

  const white = new LanAccess({ whitelist: ['Alice'] });
  eq('whitelisted name enters', white.decide('alice').action, 'accept');
  eq('unlisted name is refused on a whitelist world', white.decide('Bob').action, 'deny');
  eq('whitelist world says why', white.decide('Bob').reason, "You are not on this world's whitelist.");

  const ask = new LanAccess({ askToJoin: true });
  eq('ask-to-join holds a guest', ask.decide('Bob').action, 'ask');
  const askWhite = new LanAccess({ askToJoin: true, whitelist: ['Alice'] });
  eq('whitelisted name enters without an ask', askWhite.decide('Alice').action, 'accept');
  eq('other name can still ask when Ask to Join is on', askWhite.decide('Bob').action, 'ask');
  eq('round trip keeps policy', JSON.stringify(LanAccess.fromJSON(askWhite.toJSON()).toJSON()), JSON.stringify(askWhite.toJSON()));
  eq('whitelist summary marks the mode', new LanAccess({ whitelist: ['Alice'] }).summary().whitelist.length, 1);
}

// ---- 2. protocol and session Ask to Join ----------------------------------
{
  const hello = decode(encode({ t: T.HELLO, id: 'g1', name: 'Alice' }));
  ok('HELLO keeps id and name', hello && hello.id === 'g1' && hello.name === 'Alice', hello);
  const waitMsg = decode(encode({ t: T.JOIN_WAIT }));
  eq('JOIN_WAIT round trips', waitMsg && waitMsg.t, T.JOIN_WAIT);
  const denyMsg = decode(encode({ t: T.JOIN_DENY, reason: 'No room' }));
  ok('JOIN_DENY keeps a reason', denyMsg && denyMsg.reason === 'No room', denyMsg);
  eq('JOIN_DENY caps a long reason', decode(JSON.stringify({ v: 1, t: T.JOIN_DENY, reason: 'x'.repeat(400) })).reason.length, 160);

  // Ask -> guest waits -> host accepts -> welcome arrives.
  {
    const [chA, chB] = fakePair();
    const events = [];
    const host = new LanHost(chA, {
      snapshot: () => ({ seed: '5', name: 'Ask World', edits: [], players: [] }),
      onJoinRequest: (peer) => { events.push('request:' + peer.name); return { action: 'ask' }; },
      onJoinPending: (peer) => events.push('pending:' + peer.name),
      onJoinAnswered: (peer, accepted) => events.push('answered:' + peer.name + ':' + accepted),
    });
    const guest = new LanGuest(chB, {
      onJoinWait: () => events.push('guest-wait'),
      onWelcome: (m) => events.push('welcome:' + m.name),
      onJoinDenied: (r) => events.push('denied:' + r),
    }, { id: 'g1', name: 'Alice' });
    chA.open(); chB.open();
    await until(() => host.pendingJoins.has('g1') && events.includes('guest-wait'));
    ok('an Ask to Join request waits instead of attaching', host.peer === null && host.pendingJoins.has('g1'), [...host.pendingJoins.keys()]);
    ok('guest gets JOIN_WAIT', events.includes('guest-wait'), events);
    ok('host sees the pending guest name', events.includes('pending:Alice'), events);
    await wait();
    ok('guest has no welcome before the host accepts', guest.welcome === null);
    eq('host acceptJoin finds the pending guest', host.acceptJoin('g1'), true);
    await until(() => !!guest.welcome);
    ok('accepting sends the world', guest.welcome && guest.welcome.seed === '5', guest.welcome);
    ok('peer is attached after accept', host.peer && host.peer.id === 'g1', host.peer);
    ok('accept answer callback fires', events.includes('answered:Alice:true'), events);
    host.close('done');
  }

  // Deny -> guest sees the reason and is closed.
  {
    const [chA, chB] = fakePair();
    let denied = '';
    let closed = false;
    const host = new LanHost(chA, {
      snapshot: () => ({ seed: '1', edits: [] }),
      onJoinRequest: () => ({ action: 'deny', reason: 'World is full' }),
    });
    const guest = new LanGuest(chB, {
      onJoinDenied: (r) => { denied = r; },
      onClose: () => { closed = true; },
    }, { id: 'g2', name: 'Bob' });
    chA.open(); chB.open();
    await until(() => !!denied && guest.closed);
    eq('a refused guest gets the reason', denied, 'World is full');
    ok('a refused guest session closes', closed && guest.closed === true);
    ok('a refused guest is never attached', host.peer === null);
    ok('refusal closes both sides of the channel', chA.closed && chB.closed, { host: chA.closed, guest: chB.closed });
    host.close('done');
  }

  // Pending guests cannot change blocks, chat, move or hit before acceptance.
  {
    const [chA, chB] = fakePair();
    const counts = { blocks: 0, chats: 0, moves: 0, hits: 0 };
    const host = new LanHost(chA, {
      snapshot: () => ({ seed: '7', edits: [] }),
      onJoinRequest: () => ({ action: 'ask' }),
      onGuestBlock: () => { counts.blocks++; },
      onGuestChat: () => { counts.chats++; },
      onGuestMove: () => { counts.moves++; },
      onGuestHit: () => { counts.hits++; },
    });
    const guest = new LanGuest(chB, {}, { id: 'p1', name: 'Pending' });
    chA.open(); chB.open();
    await until(() => host.pendingJoins.has('p1'));
    guest.sendBlock(1, 2, 3, 16);
    guest.sendChat('Pending', 'hi');
    guest.sendMove({ x: 1, y: 64, z: 1 });
    guest.sendHit('host', 3);
    await wait(40);
    ok('a pending guest cannot change the world or chat', counts.blocks === 0 && counts.chats === 0 && counts.moves === 0 && counts.hits === 0, counts);
    eq('a pending guest is not attached', host.peer, null);
    eq('the host can still refuse the pending guest', host.denyJoin('p1', 'No room'), true);
    await until(() => guest.closed && chA.closed && chB.closed);
  }

  // A channel that ignores JOIN_DENY is permanently unauthorized.
  {
    const [chA, chB] = fakePair();
    let blocks = 0, chats = 0, moves = 0, hits = 0;
    const host = new LanHost(chA, {
      snapshot: () => ({ seed: '8', edits: [] }),
      onJoinRequest: () => ({ action: 'deny', reason: 'Not allowed' }),
      onGuestBlock: () => { blocks++; },
      onGuestChat: () => { chats++; },
      onGuestMove: () => { moves++; },
      onGuestHit: () => { hits++; },
    });
    chA.open(); chB.open();
    chB.send(encode({ t: T.HELLO, id: 'rogue', name: 'Rogue' }));
    await wait(20);
    chB.send(encode({ t: T.BLOCK, x: 0, y: 64, z: 0, state: 16 }));
    chB.send(encode({ t: T.CHAT, name: 'Rogue', text: 'spam' }));
    chB.send(encode({ t: T.MOVE, x: 1, y: 64, z: 1 }));
    chB.send(encode({ t: T.HIT, id: 'host', damage: 2 }));
    await wait(40);
    ok('a denied guest cannot change the world or chat', blocks === 0 && chats === 0 && moves === 0 && hits === 0, { blocks, chats, moves, hits });
    eq('a denied guest is not attached', host.peer, null);
    host.close('done');
  }

  // Unknown policy results fail closed; pending requests expire cleanly.
  {
    const [chA, chB] = fakePair();
    let welcome = null, denied = '', answered = null;
    const host = new LanHost(chA, {
      snapshot: () => ({ seed: '9', edits: [] }),
      onJoinRequest: () => ({ action: 'waiting' }),
      onJoinAnswered: (peer, accepted, reason) => { answered = { name: peer.name, accepted, reason }; },
    });
    const guest = new LanGuest(chB, {
      onWelcome: (m) => { welcome = m; },
      onJoinDenied: (r) => { denied = r; },
    }, { id: 'u1', name: 'Unknown' });
    chA.open(); chB.open();
    await until(() => !!denied && guest.closed);
    ok('an unknown join policy fails closed', !welcome && /could not check/i.test(denied), { welcome, denied, answered });
  }
  {
    const [chA, chB] = fakePair();
    let answered = null;
    const host = new LanHost(chA, {
      snapshot: () => ({ seed: '10', edits: [] }),
      pendingTimeoutMs: 40,
      onJoinRequest: () => ({ action: 'ask' }),
      onJoinAnswered: (peer, accepted, reason) => { answered = { name: peer.name, accepted, reason }; },
    });
    const guest = new LanGuest(chB, {}, { id: 'slow', name: 'Slow' });
    chA.open(); chB.open();
    await until(() => !!answered, 500);
    await until(() => guest.closed && chA.closed, 500);
    ok('a pending request expires and rejects its guest', answered && answered.accepted === false && host.pendingJoins.size === 0 && guest.closed, { answered, pending: host.pendingJoins.size, closed: guest.closed });
  }

  // Only one pending request is held per direct channel.
  {
    const [chA, chB] = fakePair();
    const host = new LanHost(chA, {
      snapshot: () => ({ seed: '11', edits: [] }),
      pendingTimeoutMs: 1000,
      onJoinRequest: () => ({ action: 'ask' }),
    });
    chA.open(); chB.open();
    chB.send(encode({ t: T.HELLO, id: 'first', name: 'First' }));
    await until(() => host.pendingJoins.has('first'));
    chB.send(encode({ t: T.HELLO, id: 'second', name: 'Second' }));
    await wait(30);
    ok('a second pending request on one channel is refused', host.pendingJoins.size === 1 && host.pendingJoins.has('first'), [...host.pendingJoins.keys()]);
    host.close('done');
  }

  // A second guest is held only for the first, and a default world still auto-accepts.
  {
    const [chA, chB] = fakePair();
    let welcome = null;
    const host = new LanHost(chA, { snapshot: () => ({ seed: '9', edits: [] }) });
    new LanGuest(chB, { onWelcome: (m) => { welcome = m; } }, { id: 'plain', name: 'Plain' });
    chA.open(); chB.open();
    await until(() => !!welcome);
    eq('a world without a join policy still accepts', welcome && welcome.seed, '9');
    host.close('done');
  }
}

// ---- 2b. bridge applies the same join policy ------------------------------
{
  const [ch] = fakePair();
  const game = { username: 'Host', gameMode: 0, localServer: {
    seed: '42', meta: { name: 'Bridge Policy' }, time: 0, age: 0,
    pos: { x: 0, y: 64, z: 0, yaw: 0, pitch: 0 }, edits: new Map(),
  } };
  const bridge = new LanHostBridge(game, ch, { access: { askToJoin: true, whitelist: ['Alice'] } });
  eq('bridge whitelists a listed name', bridge.onJoinRequest({ id: 'a', name: 'Alice' }).action, 'accept');
  eq('bridge asks for a non-listed name when Ask to Join is on', bridge.onJoinRequest({ id: 'b', name: 'Bob' }).action, 'ask');
  bridge.setAccess({ askToJoin: false });
  eq('bridge refuses a non-listed name with Ask to Join off', bridge.onJoinRequest({ id: 'b', name: 'Bob' }).action, 'deny');
  bridge.setAccess({ locked: true });
  eq('bridge refuses everyone when locked', bridge.onJoinRequest({ id: 'a', name: 'Alice' }).action, 'deny');
  ok('bridge summary carries the lock icon', bridge.setAccess({}).icon === '🔒', bridge.access.summary());
  bridge.stopHosting();
}

// ---- 3. relay address helper ----------------------------------------------
{
  eq('relay root resolves to /lan', resolveLanRelayUrl('https://relay.example'), 'wss://relay.example/lan');
  eq('relay /relay resolves to /lan', resolveLanRelayUrl('wss://relay.example/relay'), 'wss://relay.example/lan');
  eq('relay /lan is kept', resolveLanRelayUrl('ws://localhost:8787/lan'), 'ws://localhost:8787/lan');
  eq('bare relay host resolves to /lan', resolveLanRelayUrl('relay.example'), 'wss://relay.example/lan');
  eq('bare /relay resolves to /lan', resolveLanRelayUrl('relay.example/relay'), 'wss://relay.example/lan');
  eq('bare /relay/ trailing slash resolves to /lan', resolveLanRelayUrl('relay.example/relay/'), 'wss://relay.example/lan');
  eq('bare query is kept unchanged', resolveLanRelayUrl('relay.example?x=1'), 'wss://relay.example/lan?x=1');
  eq('bare hash is kept unchanged', resolveLanRelayUrl('relay.example#frag'), 'wss://relay.example/lan#frag');
  eq('bare loopback uses ws', resolveLanRelayUrl('localhost:8787'), 'ws://localhost:8787/lan');
  eq('empty relay address is rejected', resolveLanRelayUrl(''), null);
  eq('bad scheme is rejected', resolveLanRelayUrl('ftp://relay.example'), null);
}

// ---- 4. real relay server end-to-end --------------------------------------
const relay = createLanRelayServer({ heartbeatMs: 60000, pendingTimeoutMs: 4000 });
const info = await relay.listen(0, '127.0.0.1');
const url = info.url;
ok('relay starts on loopback', url === `ws://127.0.0.1:${info.port}/lan`, url);

try {
  const health = await (await fetch(`http://127.0.0.1:${info.port}/health`)).json();
  ok('relay health names its protocol', health.ok === true && health.protocol === LAN_RELAY_PROTOCOL, health);

  // Repeated ready()/listRooms() must not open extra sockets, and close must
  // drop the server client count back to zero.
  {
    const probe = new LanRelayGuest({ url, name: 'Probe' });
    await Promise.all([probe.ready(), probe.ready(), probe.ready()]);
    await probe.listRooms();
    await probe.listRooms();
    eq('repeated ready/listRooms keeps one relay socket', relay.clients.size, 1);
    probe.close();
    await until(() => relay.clients.size === 0, 500);
    eq('closing a relay guest drops its socket', relay.clients.size, 0);
  }

  const access = new LanAccess({ askToJoin: true });
  const hostEvents = [];
  let askGuest = null;
  let hostLobby = null;
  let hostChannel = null;
  let hostSession = null;
  let guestChannel = null;
  let guestSession = null;
  let guestWelcome = null;
  let hostBlock = null;
  let guestBlock = null;
  let guestChat = null;
  const hostWorld = () => ({
    snapshot: () => ({ seed: '42', name: 'Relay Test', edits: [[0, 64, 0, 16]], players: [] }),
    onGuestBlock: (b) => { hostBlock = b; },
    onGuestChat: (name, text) => { guestChat = name + ':' + text; },
  });

  hostLobby = new LanRelayHost({
    url,
    room: { name: 'Relay Test', hostName: 'Host', mode: 'creative', worldType: 'default' },
    access,
    onAskToJoin: (g) => { askGuest = g; },
    onPeerChannel: (channel, guest) => {
      hostChannel = channel;
      hostEvents.push('joined:' + guest.name);
      hostSession = new LanHost(channel, hostWorld());
      hostSession.broadcastBlock = (x, y, z, state) => hostChannel.send(encode({ t: T.BLOCK, x, y, z, state }));
    },
    onPeerLeft: (guest) => hostEvents.push('left:' + guest.name),
    onError: (e) => hostEvents.push('error:' + (e && e.message)),
  });
  const published = await hostLobby.start();
  ok('host publishes a room id', published.id && published.id.length >= 4, published);

  const rooms = await listLanRooms(url);
  ok('room list shows the published world', rooms.length === 1 && rooms[0].name === 'Relay Test' && rooms[0].hostName === 'Host', rooms);
  eq('room list shows creative mode', rooms[0].mode, 'creative');
  eq('room list shows Ask to Join and not locked', rooms[0].askToJoin === true && rooms[0].locked === false, true);
  eq('room list shows 1/2 players', rooms[0].players + '/' + rooms[0].maxPlayers, '1/2');

  let guestWaited = false;
  let guestDeniedReason = '';
  const guestLobby = new LanRelayGuest({
    url, name: 'Alice',
    onWait: () => { guestWaited = true; },
    onDenied: (r) => { guestDeniedReason = r; },
    onChannel: (channel, info) => {
      guestChannel = channel;
      guestSession = new LanGuest(channel, {
        onWelcome: (m) => { guestWelcome = m; },
        onBlock: (b) => { guestBlock = b; },
        onChat: (name, text) => { guestChat = name + ':' + text; },
      }, { name: 'Alice' });
      hostEvents.push('guest-channel:' + info.hostName);
    },
    onPeerLeft: (reason) => guestDeniedReason = 'peer-left:' + reason,
  });
  await guestLobby.ready();
  const listed = await guestLobby.listRooms();
  ok('a guest lists the room', listed.length === 1 && listed[0].id === published.id, listed);
  const joinPromise = guestLobby.join(published.id, 'Alice');
  await until(() => !!askGuest && guestWaited);
  ok('Ask to Join asks the host before pairing', askGuest && askGuest.name === 'Alice' && guestWaited, askGuest);
  eq('no channel is paired before accept', hostChannel, null);
  eq('host accepts the pending guest', hostLobby.acceptGuest(askGuest.id), true);
  const joined = await joinPromise;
  eq('guest receives the relay room info', joined.roomId, published.id);
  eq('host name travels with join_ok', joined.hostName, 'Host');
  await until(() => !!guestWelcome && hostSession && hostSession.peer);
  ok('welcome seed crosses the relay', guestWelcome && guestWelcome.seed === '42', guestWelcome);
  eq('the host session attaches the relay guest name', hostSession && hostSession.peer && hostSession.peer.name, 'Alice');
  ok('room list now shows 2/2', (await listLanRooms(url))[0].players === 2, (await listLanRooms(url))[0]);

  // world protocol flows through the relay both ways
  guestSession.sendBlock(2, 65, 2, 20 << 4);
  await until(() => !!hostBlock);
  ok('guest block reaches the host through the relay', hostBlock && hostBlock.x === 2 && hostBlock.state === (20 << 4), hostBlock);
  hostSession.broadcastBlock(3, 66, 3, 33 << 4);
  await until(() => !!guestBlock);
  ok('host block reaches the guest through the relay', guestBlock && guestBlock.x === 3 && guestBlock.state === (33 << 4), guestBlock);
  hostSession.broadcastChat('Host', 'hello over relay');
  await until(() => !!guestChat);
  eq('host chat reaches the guest through the relay', guestChat, 'Host:hello over relay');

  // leave keeps the host room listed
  guestLobby.close();
  await until(() => hostLobby.channel === null && hostEvents.some((e) => e.startsWith('left:Alice')));
  ok('guest leave closes the peer', hostLobby.channel === null, hostEvents);
  await wait(30);
  const afterLeave = await listLanRooms(url);
  ok('host room remains listed with 1/2 after guest leave', afterLeave.length === 1 && afterLeave[0].players === 1, afterLeave);

  // whitelist: Bob refused, Alice auto-accepted (Ask to Join is off for this check)
  hostEvents.length = 0;
  hostLobby.updateAccess({ askToJoin: false, whitelist: ['Alice'] });
  let acceptedInfo = null;
  const bob = new LanRelayGuest({
    url, name: 'Bob',
    onChannel: (channel) => {
      acceptedInfo = 'unexpected';
      channel.close();
    },
  });
  await bob.ready();
  await bob.join(published.id, 'Bob').then(() => { acceptedInfo = 'accepted'; }, (e) => { guestDeniedReason = e.message; });
  ok('a non-whitelisted guest is refused', guestDeniedReason === "You are not on this world's whitelist.", guestDeniedReason);
  eq('whitelist adds Wh list flag to room list', (await bob.listRooms())[0].whitelistOnly, true);
  bob.close();

  let aliceJoined = null;
  const alice = new LanRelayGuest({
    url, name: 'Alice',
    onChannel: (channel, info) => {
      aliceJoined = info;
      // hold the channel open briefly so join() can resolve
      setTimeout(() => { try { channel.close(); } catch {} }, 150);
    },
  });
  await alice.ready();
  const aliceInfo = await alice.join(published.id, 'Alice');
  ok('a whitelisted guest enters without asking', aliceJoined && aliceJoined.hostName === 'Host' && aliceInfo.roomId === published.id, aliceInfo);
  await wait(220);
  alice.close();
  await until(() => hostLobby.channel === null);

  // locked: listed as locked and refused without asking
  hostLobby.updateAccess({ locked: true, askToJoin: true });
  const lockedList = await listLanRooms(url);
  ok('locked room is listed locked', lockedList[0].locked === true, lockedList);
  let lockedReason = '';
  const carol = new LanRelayGuest({ url, name: 'Carol', onChannel: () => { lockedReason = 'unexpected'; }, onDenied: (r) => { lockedReason = r; } });
  await carol.ready();
  await carol.join(published.id, 'Carol').catch((e) => { lockedReason = e.message; });
  eq('a locked room refuses before asking the host', lockedReason, 'This world is locked.');
  carol.close();

  // leaving the world closes relay sharing and the guest's relay socket
  hostLobby.updateAccess({ locked: false, askToJoin: false, whitelist: [] });
  let dave = null, daveChannel = null, leaveLeft = false;
  dave = new LanRelayGuest({
    url, name: 'Dave',
    onChannel: (channel) => { daveChannel = channel; },
  });
  await dave.ready();
  await dave.join(published.id, 'Dave');
  await until(() => !!hostLobby.channel && !!daveChannel);
  ok('a guest is paired before the host leaves', !!daveChannel && hostLobby.channel !== null);
  const leaveGame = {
    lanRelayHost: hostLobby,
    lanRelayGuest: null,
    lanHost: null,
    lanGuest: null,
    leaveWorld() { leaveLeft = true; },
  };
  installLanCleanup(leaveGame);
  leaveGame.leaveWorld();
  await until(() => relay.rooms.size === 0 && dave.closed, 700);
  ok('leaving the world unpublishes the room and closes the guest socket', leaveLeft && relay.rooms.size === 0 && dave.closed, { leaveLeft, rooms: relay.rooms.size, daveClosed: dave.closed });

  // relay host leaving before any guest joins still unpublishes the room and
  // closes its socket (startRelay must install cleanup even without a bridge).
  {
    const prevDoc = globalThis.document;
    const panelHost = { id: '', style: {}, children: [], isConnected: true, parent: null };
    const allEls = new Map();
    const makeEl = (tag) => {
      const el = {
        tagName: String(tag).toUpperCase(), style: {}, children: [], parent: null,
        textContent: '', value: '', isConnected: true, id: '',
        appendChild(c) { c.parent = this; this.children.push(c); return c; },
        remove() { this.isConnected = false; if (this.parent) this.parent.children = this.parent.children.filter((c) => c !== this); },
      };
      allEls.set(el, true);
      return el;
    };
    const body = makeEl('body');
    const findButton = (el, label) => {
      if (el.textContent === label && el.tagName === 'BUTTON') return el;
      for (const c of el.children || []) { const b = findButton(c, label); if (b) return b; }
      return null;
    };
    globalThis.document = {
      body,
      createElement: makeEl,
      getElementById: (id) => (panelHost.id === id && panelHost.isConnected ? panelHost : null),
    };
    let left = false;
    const uiGame = {
      username: 'Host', gameMode: 0, lanAccess: {},
      settings: { lanRelay: url },
      screens: { open() {} },
      localServer: { seed: '42', meta: { name: 'Early Leave' }, worldType: 'default', lanMode: 'survival', allowCheats: false },
      leaveWorld() { left = true; },
    };
    try {
      const screen = new ShareToLanScreen(uiGame, null);
      await screen.startRelay();
      ok('relay publish installs world-leave cleanup before any guest joins', uiGame.__lanCleanupInstalled === true && !uiGame.lanRelayHost);
      const hostEl = body.children[body.children.length - 1];
      const pubBtn = findButton(hostEl, 'Publish world');
      ok('relay share panel has a Publish world button', !!pubBtn);
      pubBtn.onclick();
      await until(() => relay.rooms.size === 1 && uiGame.lanRelayHost && !uiGame.lanRelayHost.closed);
      ok('relay room publishes before any guest pairs', relay.rooms.size === 1, relay.rooms.size);
      uiGame.leaveWorld();
      await until(() => relay.rooms.size === 0 && uiGame.lanRelayHost === null, 700);
      ok('early relay host leave unpublishes the room', left && relay.rooms.size === 0 && uiGame.lanRelayHost === null, { left, rooms: relay.rooms.size });
      await until(() => relay.clients.size === 0, 700);
      eq('early relay host leave closes its relay socket', relay.clients.size, 0);
    } finally {
      if (globalThis.document === prevDoc) globalThis.document = prevDoc;
      else globalThis.document = prevDoc;
    }
  }

  // host close removes the room for everyone
  hostLobby.close();
  await wait(60);
  const afterClose = await listLanRooms(url);
  ok('closing the host removes the room', afterClose.length === 0, afterClose);
  ok('host room id is no longer listed', relay.rooms.size === 0, relay.rooms.size);
} finally {
  await relay.close();
}

if (failed) {
  console.error(failed + ' failure(s) / ' + checks + ' checks');
  process.exit(1);
}
console.log('lan relay: all ' + checks + ' checks passed');
