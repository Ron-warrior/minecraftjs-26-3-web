// pumpkin-local.js — singleplayer, served by the real Pumpkin server.
//
// The tab runs Pumpkin itself: the whole game server (tools/pumpkin-wasm/server)
// is compiled to WebAssembly and started here. Nothing of the world, the
// terrain, the mobs or the game rules comes from this client — Pumpkin owns all
// of it. This file is only the wire between the client and that server.
//
//   openPumpkinLocal() -> { write(bytes), close(), on('data'|'close'|'error') }
//
// `write` takes framed bytes (VarInt length + packet body), exactly what
// VanillaSocket._send produces. The transport removes the length, hands the
// body to Pumpkin's packet decoder, and returns Pumpkin's own answer bytes.
//
// Split-screen LAN sharing: the host world can open up to three more
// connections on the same Pumpkin server (`startLanShare`). Other split-screen
// sides join over a BroadcastChannel (net/lan.js), and their packets are fed
// into the same server and world. Each player has their own connection, player
// entity and inventory.
//
// The module is a WebAssembly System Interface program (wasm32-wasip1), so the
// page gives it a small WASI implementation: a clock, randomness, and an
// in-memory filesystem. Pumpkin reads and writes no real file in a tab.
//
// Module URL: globalThis.__PUMPKIN_WASM_URL__ wins, else the build output next
// to the client. globalThis.__PUMPKIN_WASM_BYTES__ (Uint8Array or ArrayBuffer)
// skips fetching — the headless probe uses it.

import {
  WASI,
  File,
  Directory,
  OpenFile,
  ConsoleStdout,
  PreopenDirectory,
} from '../../vendor/browser_wasi_shim/index.js';
import { collectFiles, treeSignature, loadWorldFiles, saveWorldFiles } from './pumpkin-storage.js';
import { decodeBase85 } from '../util/base85.js';
import { FLAT_PRESETS, SINGLE_BIOMES, gameRuleBits } from './pumpkin-options-data.js';
import { LAN_CHANNEL, LAN_MAX_PLAYERS, randomLanId, toBytes } from './lan.js';
import { sharedAsync } from '../shared-cache.js';
import { splitPlayerSeat } from '../platform/player-scope.js';

const DEFAULT_WASM = (() => {
  try { return new URL('../../pumpkin/pumpkin_server.wasm', import.meta.url).href; }
  catch (e) { return 'pumpkin/pumpkin_server.wasm'; }
})();

// Tick interval. Pumpkin ticks 20 times a second, and the module returns at once
// when no tick is due, so a short interval only adds a cheap wake-up and never
// keeps the main thread busy between ticks.
const PUMP_TIME_MS = 25;

function wasmUrl(options = {}) {
  if (options.url) return options.url;
  if (globalThis.__PUMPKIN_WASM_URL__) return globalThis.__PUMPKIN_WASM_URL__;
  return DEFAULT_WASM;
}

// Hosts that cap the size of one file get the module as parts; the page joins
// them into one buffer before compiling it.
async function modulePartsBytes(url) {
  const partsUrl = new URL('parts.json', url).href;
  const res = await fetch(partsUrl);
  if (!res.ok) return null;
  const manifest = await res.json();
  if (!manifest || !Array.isArray(manifest.parts) || !manifest.parts.length) return null;
  const base = partsUrl.slice(0, partsUrl.lastIndexOf('/') + 1);
  const chunks = await Promise.all(
    manifest.parts.map(async (part) => {
      // A part is named relative to parts.json. Older manifests listed a bare
      // file name while the files sat in parts/, so try that folder too.
      const names = part.name.includes('/') ? [part.name] : [part.name, 'parts/' + part.name];
      let status = 0;
      for (const name of names) {
        const reply = await fetch(base + name);
        if (reply.ok) return new Uint8Array(await reply.arrayBuffer());
        status = reply.status;
      }
      throw new Error('Could not load the Pumpkin server part ' + part.name + ' (HTTP ' + status + ')');
    }),
  );
  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const joined = new Uint8Array(total);
  let at = 0;
  for (const chunk of chunks) { joined.set(chunk, at); at += chunk.length; }
  return joined;
}

// Single-file HTML builds embed the server module in a script tag
// (#gravrust-pumpkin); decode it once when a world is opened.
let embeddedPumpkin;
function embeddedPumpkinBytes() {
  if (embeddedPumpkin !== undefined) return embeddedPumpkin;
  embeddedPumpkin = null;
  try {
    const el = typeof document !== 'undefined' && document.getElementById('gravrust-pumpkin');
    if (el) {
      const text = el.textContent.trim();
      el.remove();
      embeddedPumpkin = el.dataset.encoding === 'base85'
        ? decodeBase85(text, Number(el.dataset.bytes))
        : Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
    }
  } catch (e) {
    console.warn('[pumpkin] embedded server unavailable: ' + ((e && e.message) || e));
  }
  return embeddedPumpkin;
}

async function moduleBytes(url) {
  const injected = globalThis.__PUMPKIN_WASM_BYTES__;
  if (injected instanceof Uint8Array || injected instanceof ArrayBuffer) return injected;
  const embedded = embeddedPumpkinBytes();
  if (embedded) return embedded;
  // A missing parts.json means a single-file build; a failed part request is a
  // real error, so it must not fall back to a URL that is also absent.
  const parts = await modulePartsBytes(url);
  if (parts) return parts;
  const res = await fetch(url);
  if (!res.ok) throw new Error('Could not load the Pumpkin server (HTTP ' + res.status + ')');
  return res.arrayBuffer();
}

class Emitter {
  constructor(buffered = false) { this.handlers = {}; this.pending = buffered ? {} : null; }
  on(ev, fn) {
    (this.handlers[ev] ||= []).push(fn);
    const waiting = this.pending?.[ev];
    if (waiting) { delete this.pending[ev]; for (const value of waiting) fn(value); }
    return this;
  }
  emit(ev, value) {
    const handlers = this.handlers[ev] || [];
    if (!handlers.length && this.pending) (this.pending[ev] ||= []).push(value);
    else for (const fn of handlers) fn(value);
  }
}

const concat = (parts) => {
  let n = 0;
  for (const p of parts) n += p.length;
  const out = new Uint8Array(n);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
};

function readVarint(b, o) {
  let v = 0, n = 0, x;
  do {
    if (o + n >= b.length) return null;
    x = b[o + n];
    v |= (x & 0x7f) << (7 * n);
    n++;
    if (n > 5) throw new Error('VarInt too big');
  } while (x & 0x80);
  return { value: v >>> 0, length: n };
}

// The module is compiled once for the page. Each world gets its own instance,
// so its folder starts from that world's saved files and no two worlds share a
// chunk.
let modulePromise = null;
let serverPromise = null;
let serverKey = null;
let currentServer = null;

async function compiledModule(url) {
  if (!modulePromise) {
    modulePromise = sharedAsync('wasmAsync', 'pumpkin:' + url, async () => {
      const bytes = await moduleBytes(url);
      // compile is async: a synchronous compile of a 54 MB module is refused
      // on the main thread by every browser.
      return WebAssembly.compile(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes));
    }).catch((error) => { modulePromise = null; throw error; });
  }
  return modulePromise;
}

function worldKey(world) {
  if (!world) return 'default';
  // The cached server belongs to one world id and one full option set. Without
  // the id, two worlds with the same seed (or a re-created world) would reuse
  // the first server and its in-memory world instead of loading their own files.
  const rules = typeof world.gameRuleBits === 'number' ? world.gameRuleBits : JSON.stringify(world.gameRules || {});
  return [
    world.id || '', world.seed ?? '', world.gameMode ?? 0, world.type || 'normal',
    world.difficulty ?? 2, world.hardcore ? 1 : 0, world.allowCommands ? 1 : 0,
    world.bonusChest ? 1 : 0, world.generateStructures === false ? 0 : 1,
    world.flatPreset || '', world.singleBiome || '', rules,
    world.viewDistance || 8, world.simulationDistance || 12,
  ].join('|');
}

// The seed travels as two 32-bit halves, like a Java long split in two.
function worldSeed(world) {
  const text = String(world?.seed ?? '').trim();
  let value;
  if (/^-?\d+$/.test(text)) value = BigInt.asUintN(64, BigInt(text));
  else if (text) {
    let hash = 0;
    for (let i = 0; i < text.length; i++) hash = (Math.imul(31, hash) + text.charCodeAt(i)) | 0;
    value = BigInt.asUintN(64, BigInt(hash));
  } else {
    const buffer = new Uint32Array(2);
    globalThis.crypto?.getRandomValues?.(buffer);
    value = (BigInt(buffer[0]) << 32n) | BigInt(buffer[1]);
  }
  return { lo: Number(value & 0xffffffffn), hi: Number((value >> 32n) & 0xffffffffn) };
}

// Puts one saved file into the folder tree the server sees.
function putFile(tree, path, data) {
  const parts = path.split('/');
  let dir = tree;
  for (let i = 0; i < parts.length - 1; i++) {
    let next = dir.get(parts[i]);
    if (!next || !(next.contents instanceof Map)) {
      next = new Directory(new Map());
      dir.set(parts[i], next);
    }
    dir = next.contents;
  }
  dir.set(parts[parts.length - 1], new File(data));
}

// World type -> preset number passed to the in-tab host (pw_world_options).
// Must match the PRESETS table in tools/pumpkin-wasm/server/src/lib.rs.
const WORLD_PRESET = {
  normal: 0, flat: 1, large_biomes: 2, amplified: 3, single_biome_surface: 4,
  debug_all_block_states: 5, flat_all_dimensions: 6,
};

function startServer(url, world) {
  const key = world?.id || worldKey(world);
  if (serverPromise && serverKey === key) return serverPromise;
  const pending = (async () => {
    // The world that was open has to reach its saved copy before it is dropped.
    if (currentServer && serverKey !== key) await currentServer.saveNow();
    const module = await compiledModule(url);
    const tree = new Map();
    const savedFiles = await loadWorldFiles(world?.id);
    for (const [path, data] of savedFiles) putFile(tree, path, data);
    // level.dat is a real file kept next to the region files in IndexedDB.
    // Pumpkin's WASM world-info lives in Rust memory, so restore the saved
    // copy and seed a fresh one from the world options on first boot.
    if (!savedFiles.has('level.dat') && world?.levelDat) {
      const bytes = world.levelDat instanceof Uint8Array ? world.levelDat : new Uint8Array(world.levelDat);
      putFile(tree, 'level.dat', bytes);
    }
    const fds = [
      new OpenFile(new File([])),                                       // stdin
      ConsoleStdout.lineBuffered((msg) => console.log('[pumpkin] ' + msg)),
      ConsoleStdout.lineBuffered((msg) => console.info('[pumpkin] ' + msg)),
      new PreopenDirectory('.', tree),                                  // cwd
    ];
    const wasi = new WASI([], [], fds, { debug: false });
    let instance;
    try {
      instance = await WebAssembly.instantiate(module, { wasi_snapshot_preview1: wasi.wasiImport });
    } catch (e) {
      // If a module compiled in the top page cannot be instantiated in this
      // iframe, compile a local copy and retry once.
      const bytes = await moduleBytes(url);
      const local = await WebAssembly.compile(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes));
      instance = await WebAssembly.instantiate(local, { wasi_snapshot_preview1: wasi.wasiImport });
    }
    wasi.initialize(instance);
    const x = instance.exports;
    if (typeof x.pw_boot !== 'function' || !x.memory) {
      throw new Error('The Pumpkin server module is missing its entry points');
    }
    if (typeof x.pw_world_options === 'function') {
      const seed = worldSeed(world);
      const view = Math.max(2, Math.min(32, Number(world?.viewDistance) || 8));
      const preset = WORLD_PRESET[world?.type] ?? 0;
      let code;
      if (typeof x.pw_world_options_ext === 'function') {
        const flags = (world?.hardcore ? 1 : 0) | (world?.allowCommands !== false ? 2 : 0)
          | (world?.bonusChest ? 4 : 0) | (world?.generateStructures !== false ? 8 : 0);
        const flat = Math.max(0, FLAT_PRESETS.indexOf(world?.flatPreset || 'classic_flat'));
        const biome = Math.max(0, SINGLE_BIOMES.indexOf(world?.singleBiome || 'plains'));
        code = x.pw_world_options_ext(
          seed.lo, seed.hi,
          Number(world?.gameMode) || 0,
          preset, view,
          Math.max(0, Math.min(3, Number(world?.difficulty ?? 2))),
          flags, flat, biome,
          gameRuleBits(world?.gameRules || {}),
        );
      } else {
        code = x.pw_world_options(seed.lo, seed.hi, Number(world?.gameMode) || 0, preset, view);
      }
      if (code !== 0) throw new Error('Pumpkin did not accept the world options');
    }
    if (typeof x.pw_world_simulation_distance === 'function') {
      const sim = Math.max(5, Math.min(32, Number(world?.simulationDistance) || 12));
      x.pw_world_simulation_distance(sim);
    }
    const code = x.pw_boot();
    if (code !== 0) throw new Error('Pumpkin did not start (code ' + code + ')');
    // Writes the world folder back to IndexedDB, so the next visit finds it.
    // Overlapping saves are merged into one follow-up pass while the current
    // one is finishing, so a slow save never copies the tree twice at once.
    let savedSignature = -1;
    let saveInFlight = null;
    let saveAgain = false;
    const saveOnce = async () => {
      if (!world?.id) return false;
      // Ask Pumpkin to flush its queued region/player writes before the
      // snapshot. Without this only world/data files were visible before
      // close(); drain the returned packet count through the normal output
      // path so the output cursor stays in step.
      try {
        if (typeof x.pw_flush === 'function' && typeof server?.drain === 'function') {
          const n = x.pw_flush();
          if (n > 0) server.drain(n);
        }
      } catch (e) { /* a storage flush must not stop the game */ }
      const files = collectFiles(tree);
      const signature = treeSignature(files);
      if (signature === savedSignature) return false;
      const ok = await saveWorldFiles(world.id, files);
      if (ok) savedSignature = signature;
      return ok;
    };
    const saveNow = () => {
      // `server` is declared below; saveOnce only runs after it exists.
      if (saveInFlight) {
        saveAgain = true;
        return saveInFlight;
      }
      saveInFlight = (async () => {
        let ok = await saveOnce();
        while (saveAgain) {
          saveAgain = false;
          const again = await saveOnce();
          if (again) ok = true;
        }
        return ok;
      })().finally(() => { saveInFlight = null; });
      return saveInFlight;
    };
    const server = {
      x,
      world,
      tree,
      saveNow,
      memory: () => new Uint8Array(x.memory.buffer),
      outPtr: () => x.pw_out_ptr(),
      connect: () => x.pw_connect(),
      disconnect: () => (typeof x.pw_disconnect === 'function' ? x.pw_disconnect() : 0),
      supportsPeers: typeof x.pw_peer_connect === 'function'
        && typeof x.pw_peer_feed === 'function'
        && typeof x.pw_peer_disconnect === 'function'
        && typeof x.pw_peer_out_len === 'function'
        && typeof x.pw_peer_out_ptr === 'function'
        && typeof x.pw_peer_out_clear === 'function',
      peerConnect: (id) => (typeof x.pw_peer_connect === 'function' ? x.pw_peer_connect(id) : -1),
      peerFeed: (id, ptr, len) => x.pw_peer_feed(id, ptr, len),
      peerDisconnect: (id) => (typeof x.pw_peer_disconnect === 'function' ? x.pw_peer_disconnect(id) : 0),
      peerOutLen: (id) => (typeof x.pw_peer_out_len === 'function' ? x.pw_peer_out_len(id) : 0),
      peerOutPtr: (id) => (typeof x.pw_peer_out_ptr === 'function' ? x.pw_peer_out_ptr(id) : 0),
      peerOutClear: (id) => { if (typeof x.pw_peer_out_clear === 'function') x.pw_peer_out_clear(id); },
      // Profiler counters: 0..4 are microseconds, 4..8 call counts.
      stat: (index) => (typeof x.pw_stat === 'function' ? Number(x.pw_stat(index)) : 0),
      statReset: () => (typeof x.pw_stat_reset === 'function' ? x.pw_stat_reset() : 0),
      tick: () => x.pw_tick(),
      setSimulationDistance: (distance) => (typeof x.pw_set_simulation_distance === 'function' ? x.pw_set_simulation_distance(distance) : -1),
      setPumpSlice: (ms) => (typeof x.pw_set_pump_slice === 'function' ? x.pw_set_pump_slice(ms) : 0),
    };
    currentServer = server;
    serverKey = key;
    return server;
  })().catch((error) => { if (serverPromise === pending) { serverPromise = null; serverKey = null; } throw error; });
  serverPromise = pending;
  return pending;
}

export async function openPumpkinLocalInline(options = {}) {
  const server = await startServer(wasmUrl(options), options.world || null);
  const stream = new Emitter();
  const memory = server.memory;
  let closed = false;
  let paused = false;
  let pending = new Uint8Array(0);

  // Server packets must not reach the client inside its own write(). The client
  // changes protocol phase after it sends the packet, so a reply delivered
  // inline is decoded in the old phase. Queue every event and flush it in a
  // microtask instead.
  let queue = [];
  let queued = false;
  const flush = () => {
    queued = false;
    const items = queue;
    queue = [];
    for (const item of items) {
      if (item.type === 'data') stream.emit('data', item.value);
      else if (item.type === 'close') stream.emit('close', item.value);
      else stream.emit('error', item.value);
    }
  };
  const schedule = (item) => {
    queue.push(item);
    if (queued) return;
    queued = true;
    queueMicrotask(flush);
  };

  // Copies everything Pumpkin wrote since the last call, as framed bytes.
  const drainStats = { bytes: 0, maxCount: 0 };
  const drain = (count) => {
    if (!(count > 0)) return;
    drainStats.bytes += count;
    if (count > drainStats.maxCount) drainStats.maxCount = count;
    if (count > 1048576) console.warn('[pumpkin] large output ' + (count / 1048576).toFixed(1) + ' MB');
    const at = server.outPtr();
    schedule({ type: 'data', value: memory().slice(at, at + count) });
  };

  // ------------------------------------------------ LAN peers on this server

  const peers = new Map(); // clientId -> { clientId, id, pending, seen, playerName }
  let lanChannel = null;
  let lanShared = false;
  let lanHostId = null;
  let lanTimer = null;
  let lanWorldName = '';
  let lanHostName = '';
  // Normally the host pane counts as one of the four players. When the normal
  // page shares a world it was already in, its player connection is detached,
  // so all four split-screen panes can join without a hidden extra player.
  let lanIncludeHost = true;
  const lanMaxPeers = () => LAN_MAX_PLAYERS - (lanIncludeHost ? 1 : 0);
  const lanPlayers = () => (lanIncludeHost ? 1 : 0) + peers.size;

  const hostInfo = () => ({
    type: 'lan:host',
    hostId: lanHostId,
    worldName: lanWorldName,
    hostName: lanHostName,
    players: lanPlayers(),
    maxPlayers: LAN_MAX_PLAYERS,
    at: Date.now(),
  });

  const announceLan = () => {
    if (!lanChannel || !lanShared) return;
    try { lanChannel.postMessage(hostInfo()); } catch (e) { /* channel closed */ }
  };

  // Send one peer's waiting server packets over the channel.
  const drainPeerOut = () => {
    if (!lanShared || !lanChannel || typeof server.peerOutLen !== 'function') return;
    for (const peer of peers.values()) {
      const n = server.peerOutLen(peer.id);
      if (!(n > 0)) continue;
      const at = server.peerOutPtr(peer.id);
      const bytes = memory().slice(at, at + n);
      server.peerOutClear(peer.id);
      try {
        lanChannel.postMessage({ type: 'lan:data', hostId: lanHostId, clientId: peer.clientId, peerId: peer.id, bytes });
      } catch (e) { /* channel closed */ }
    }
  };

  // Read framed client bytes, remove the VarInt length, feed each body.
  const feedPeerFramed = (peer, bytes) => {
    peer.pending = peer.pending.length ? concat([peer.pending, bytes]) : bytes;
    for (;;) {
      const len = readVarint(peer.pending, 0);
      if (!len) break;
      const total = len.length + len.value;
      if (peer.pending.length < total) break;
      const body = peer.pending.slice(len.length, total);
      peer.pending = peer.pending.subarray(total);
      const ptr = server.x.pw_alloc(body.length);
      memory().set(body, ptr);
      drain(server.peerFeed(peer.id, ptr, body.length));
      drainPeerOut();
    }
  };

  function leavePeer(clientId) {
    const peer = peers.get(clientId);
    if (!peer) return;
    peers.delete(clientId);
    const n = server.peerDisconnect(peer.id);
    if (n > 0) drain(n);
    server.peerOutClear(peer.id);
    drainPeerOut();
    announceLan();
  }

  function joinPeer(message) {
    if (!lanChannel || !lanShared) return;
    const channel = lanChannel;
    const clientId = String(message.clientId || '');
    if (!clientId) return;
    if (!server.supportsPeers) {
      try { channel.postMessage({ type: 'lan:denied', hostId: lanHostId, clientId, reason: 'This build cannot share worlds.' }); } catch (e) { /* closed */ }
      return;
    }
    // A retry from the same side replaces its old slot.
    if (peers.has(clientId)) leavePeer(clientId);
    if (peers.size >= lanMaxPeers()) {
      try { channel.postMessage({ type: 'lan:denied', hostId: lanHostId, clientId, reason: 'The world is full (4 players).' }); } catch (e) { /* closed */ }
      return;
    }
    let id = 0;
    for (let n = 1; n <= lanMaxPeers(); n++) {
      if (![...peers.values()].some((p) => p.id === n)) { id = n; break; }
    }
    if (!id) {
      try { channel.postMessage({ type: 'lan:denied', hostId: lanHostId, clientId, reason: 'The world is full (4 players).' }); } catch (e) { /* closed */ }
      return;
    }
    const peer = {
      clientId,
      id,
      pending: new Uint8Array(0),
      seen: Date.now(),
      playerName: String(message.playerName || 'Player').slice(0, 16),
    };
    peers.set(clientId, peer);
    const n = server.peerConnect(id);
    if (n < 0) {
      peers.delete(clientId);
      try { channel.postMessage({ type: 'lan:denied', hostId: lanHostId, clientId, reason: 'The world could not open another player slot.' }); } catch (e) { /* closed */ }
      return;
    }
    if (n > 0) drain(n);
    drainPeerOut();
    try { channel.postMessage({ type: 'lan:accepted', hostId: lanHostId, clientId, peerId: id, worldName: lanWorldName }); } catch (e) { /* closed */ }
    announceLan();
  }

  const onLanMessage = (event) => {
    const m = event.data;
    if (!m || typeof m !== 'object' || !lanShared) return;
    if (m.type === 'lan:list') {
      const info = hostInfo();
      if (m.nonce) info.nonce = m.nonce;
      try { lanChannel?.postMessage(info); } catch (e) { /* closed */ }
    } else if (m.type === 'lan:join' && m.hostId === lanHostId) {
      joinPeer(m);
    } else if (m.type === 'lan:data' && m.hostId === lanHostId) {
      const peer = peers.get(m.clientId);
      if (!peer || peer.id !== m.peerId) return;
      peer.seen = Date.now();
      const bytes = toBytes(m.bytes);
      if (bytes && bytes.length) feedPeerFramed(peer, bytes);
    } else if (m.type === 'lan:ping' && m.hostId === lanHostId) {
      const peer = peers.get(m.clientId);
      if (peer && peer.id === m.peerId) peer.seen = Date.now();
    } else if (m.type === 'lan:leave' && m.hostId === lanHostId) {
      leavePeer(m.clientId);
    }
  };

  function startLanShare(opts = {}) {
    if (closed) throw new Error('The world is closed.');
    if (lanShared) return lanHostId;
    if (!server.supportsPeers) throw new Error('This build cannot share worlds. Rebuild the singleplayer server.');
    if (typeof BroadcastChannel === 'undefined') throw new Error('This browser cannot share worlds in split-screen.');
    lanWorldName = String(opts.worldName || server.world?.name || 'Singleplayer World');
    lanHostName = String(opts.hostName || 'Host');
    lanIncludeHost = opts.includeHost !== false;
    lanHostId = String(opts.hostId || randomLanId('host'));
    lanChannel = new BroadcastChannel(LAN_CHANNEL);
    lanChannel.onmessage = onLanMessage;
    lanShared = true;
    announceLan();
    lanTimer = setInterval(() => {
      // A pane that crashed or vanished without sending lan:leave must not hold
      // its player slot forever. Live guests ping every second.
      const now = Date.now();
      for (const peer of [...peers.values()]) if (now - peer.seen > 30000) leavePeer(peer.clientId);
      announceLan();
      drainPeerOut();
    }, 1000);
    return lanHostId;
  }

  function stopLanShare() {
    if (!lanShared) return;
    lanShared = false;
    if (lanTimer) { clearInterval(lanTimer); lanTimer = null; }
    try { lanChannel?.postMessage({ type: 'lan:closed', hostId: lanHostId }); } catch (e) { /* closed */ }
    for (const clientId of [...peers.keys()]) leavePeer(clientId);
    try { lanChannel?.close(); } catch (e) { /* closed */ }
    lanChannel = null;
  }

  const fail = (error) => {
    if (closed) return;
    closed = true;
    try { stopLanShare(); } catch (e) { /* best effort */ }
    schedule({ type: 'error', value: error });
    schedule({ type: 'close', value: String((error && error.message) || error) });
  };

  // One client packet body in; Pumpkin's answer out.
  const feed = (body) => {
    const ptr = server.x.pw_alloc(body.length);
    memory().set(body, ptr);
    drain(server.x.pw_feed(ptr, body.length));
    drainPeerOut();
  };

  // Lets saveNow() flush region files through the output cursor.
  server.drain = drain;
  try {
    server.connect();
  } catch (error) {
    fail(error);
    return stream;
  }

  // Pumpkin's world moves on its own ticks; the tab only has to call it.
  // A recursive timeout keeps the loop delay independent of how long one pump
  // took, and lets the worker run a much tighter pump cadence than a page.
  const calls = { count: 0, total: 0, max: 0 };
  let loopDelay = PUMP_TIME_MS;
  let timer = null;
  const tickLoop = () => {
    timer = null;
    if (closed) return;
    if (!paused) {
      const started = performance.now();
      try {
        drain(server.tick());
        drainPeerOut();
      } catch (error) {
        fail(error);
        return;
      }
      const took = performance.now() - started;
      calls.count += 1;
      calls.total += took;
      if (took > calls.max) calls.max = took;
    }
    if (!closed) timer = setTimeout(tickLoop, loopDelay);
  };
  timer = setTimeout(tickLoop, loopDelay);

  // The server keeps its world in memory; this copies it out every few seconds
  // so leaving the page does not lose the world.
  const saveTimer = setInterval(() => { server.saveNow().catch(() => {}); }, 5000);
  stream.saveNow = () => server.saveNow();
  stream.setSimulationDistance = (distance) => {
    const d = Math.max(5, Math.min(32, Math.round(Number(distance) || 12)));
    if (closed) return -1;
    let n = -1;
    try { n = server.setSimulationDistance(d); } catch (e) { return -1; }
    if (n > 0) drain(n);
    drainPeerOut();
    return d;
  };
  stream.setPumpSlice = (ms) => { try { server.setPumpSlice(ms); } catch (e) { /* optional */ } };
  stream.setLoop = (delayMs, sliceMs) => {
    loopDelay = Math.max(1, Math.min(100, Math.round(Number(delayMs) || PUMP_TIME_MS)));
    if (Number.isFinite(Number(sliceMs))) stream.setPumpSlice(Number(sliceMs));
    if (timer !== null) {
      clearTimeout(timer);
      timer = setTimeout(tickLoop, loopDelay);
    }
  };
  stream.simulationDistance = () => Number(server.x.pw_simulation_distance?.() ?? 0);

  stream.local = true;
  stream.protocol = 777;
  stream.supportsLanShare = !!server.supportsPeers;
  stream.startLanShare = startLanShare;
  stream.stopLanShare = stopLanShare;
  // Detach the page's own player from the still-running server (used when the
  // normal page's world becomes the split-screen world). Client 0 can reconnect
  // later with pw_connect on the same server and world.
  stream.detachLocal = () => {
    try { server.disconnect(); return true; } catch (e) { return false; }
  };
  stream.lanInfo = () => ({
    shared: lanShared,
    hostId: lanHostId,
    worldName: lanWorldName,
    hostName: lanHostName,
    players: lanPlayers(),
    maxPlayers: LAN_MAX_PLAYERS,
    includeHost: lanIncludeHost,
  });
  Object.defineProperties(stream, {
    lanShared: { get: () => lanShared, enumerable: true },
    lanHostId: { get: () => lanHostId, enumerable: true },
    lanPlayers: { get: () => lanPlayers(), enumerable: true },
  });
  stream.stats = () => {
    const names = ['tick', 'drive', 'pump', 'feed'];
    const out = {};
    for (let i = 0; i < names.length; i++) {
      const count = server.stat(i + 4);
      out[names[i]] = { calls: count, avgMs: count ? server.stat(i) / count / 1000 : 0 };
    }
    out.calls = {
      calls: calls.count,
      avgMs: calls.count ? calls.total / calls.count : 0,
      maxMs: calls.max,
    };
    out.wasmMB = server.x.memory.buffer.byteLength / 1048576;
    out.outMB = drainStats.bytes / 1048576;
    out.outMaxKB = Math.round(drainStats.maxCount / 1024);
    out.lanPeers = peers.size;
    return out;
  };
  stream.statsReset = () => {
    server.statReset();
    calls.count = 0;
    calls.total = 0;
    calls.max = 0;
  };
  // Diagnostics: stop and restart the tick loop, to measure what it costs.
  stream.pause = () => { paused = true; };
  stream.resume = () => { paused = false; };
  globalThis.__pumpkinLocal = stream;
  stream.write = (bytes) => {
    if (closed || !bytes || !bytes.length) return;
    pending = pending.length ? concat([pending, bytes]) : bytes;
    for (;;) {
      const len = readVarint(pending, 0);
      if (!len) break;
      const total = len.length + len.value;
      if (pending.length < total) break;
      const body = pending.slice(len.length, total);
      pending = pending.subarray(total);
      try {
        feed(body);
      } catch (error) {
        if (timer !== null) clearTimeout(timer);
        fail(error);
        return;
      }
    }
  };
  stream.close = () => {
    if (closed) return;
    closed = true;
    stopLanShare();
    if (timer !== null) clearTimeout(timer);
    clearInterval(saveTimer);
    // Tell Pumpkin the socket is gone, so it removes the player at once.
    try { server.disconnect(); } catch (e) { /* the page is leaving anyway */ }
    // Quitting a world writes it out before the page forgets it.
    try {
      if (typeof server.x.pw_flush === 'function') drain(server.x.pw_flush());
      else server.tick();
    } catch (e) { /* the page is leaving anyway */ }
    server.saveNow().catch(() => {});
    schedule({ type: 'close', value: null });
  };
  return stream;
}

// ---------------------------------------------------------------- worker proxy

const emptyStats = () => ({
  tick: { calls: 0, avgMs: 0 }, drive: { calls: 0, avgMs: 0 },
  pump: { calls: 0, avgMs: 0 }, feed: { calls: 0, avgMs: 0 },
  calls: { calls: 0, avgMs: 0, maxMs: 0 },
  wasmMB: 0, outMB: 0, outMaxKB: 0, lanPeers: 0,
});
const copyStats = (stats) => {
  if (!stats) return emptyStats();
  const out = emptyStats();
  for (const name of ['tick', 'drive', 'pump', 'feed']) {
    if (stats[name]) out[name] = { calls: Number(stats[name].calls) || 0, avgMs: Number(stats[name].avgMs) || 0 };
  }
  if (stats.calls) out.calls = { calls: Number(stats.calls.calls) || 0, avgMs: Number(stats.calls.avgMs) || 0, maxMs: Number(stats.calls.maxMs) || 0 };
  out.wasmMB = Number(stats.wasmMB) || 0;
  out.outMB = Number(stats.outMB) || 0;
  out.outMaxKB = Number(stats.outMaxKB) || 0;
  out.lanPeers = Number(stats.lanPeers) || 0;
  return out;
};

let sharedWorker = null;
let workerFailed = null;
let nextStreamId = 1;
const localProxies = new Map();

function workerScript() {
  try {
    if (typeof __PUMPKIN_WORKER_SOURCE__ === 'string' && __PUMPKIN_WORKER_SOURCE__) {
      if (globalThis.location?.protocol === 'file:') {
        return { url: 'data:text/javascript;charset=utf-8,' + encodeURIComponent(__PUMPKIN_WORKER_SOURCE__), module: false };
      }
      return { url: URL.createObjectURL(new Blob([__PUMPKIN_WORKER_SOURCE__], { type: 'text/javascript' })), module: false, blob: true };
    }
  } catch (e) { /* fall through to the module worker */ }
  try {
    return { url: new URL('./pumpkin-worker.js', import.meta.url).href, module: true };
  } catch (e) { return null; }
}

function getPumpkinWorker() {
  if (sharedWorker) return sharedWorker;
  if (workerFailed) throw workerFailed;
  const spec = workerScript();
  if (!spec) throw new Error('No worker script is available.');
  try {
    sharedWorker = spec.module ? new Worker(spec.url, { type: 'module' }) : new Worker(spec.url);
  } catch (error) {
    if (spec.blob) { try { URL.revokeObjectURL(spec.url); } catch (e) { /* ignore */ } }
    workerFailed = error;
    throw error;
  }
  sharedWorker.onmessage = (event) => {
    const msg = event.data;
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'log') {
      const line = String(msg.text ?? '');
      if (msg.level === 'error') console.error(line);
      else if (msg.level === 'warn') console.warn(line);
      else console.info(line);
      return;
    }
    if (msg.type === 'fatal') {
      const error = new Error(String(msg.message || 'The integrated server stopped.'));
      dropPumpkinWorker();
      for (const proxy of [...localProxies.values()]) proxy._fail(error);
      return;
    }
    const proxy = localProxies.get(msg.id);
    if (proxy) proxy._message(msg);
  };
  sharedWorker.onerror = (event) => {
    const error = new Error(String((event && event.message) || 'The integrated server worker failed.'));
    dropPumpkinWorker();
    for (const proxy of [...localProxies.values()]) proxy._fail(error);
  };
  return sharedWorker;
}

function dropPumpkinWorker() {
  const dead = sharedWorker;
  sharedWorker = null;
  if (!dead) return;
  try { dead.onmessage = null; dead.onerror = null; dead.terminate(); } catch (e) { /* already gone */ }
}

function openPumpkinLocalViaWorker(options = {}) {
  const url = wasmUrl(options);
  const world = options.world || null;
  const worker = getPumpkinWorker();
  const id = nextStreamId++;
  const stream = new Emitter(true);
  const info = {
    shared: false, hostId: null, worldName: String(world?.name || ''), hostName: '',
    players: 1, maxPlayers: LAN_MAX_PLAYERS, includeHost: true,
  };
  let stats = emptyStats();
  let support = true;
  let simDistance = 0;
  let closed = false;
  let callSeq = 0;
  const calls = new Map();
  let resolveReady;
  let rejectReady;
  const ready = new Promise((resolve, reject) => { resolveReady = resolve; rejectReady = reject; });
  // Avoid an unhandled rejection if a caller only listens for 'close'.
  ready.catch(() => {});

  const post = (msg) => {
    try { worker.postMessage({ ...msg, id }); } catch (e) { /* closed */ }
  };
  const rpc = (method, args = []) => new Promise((resolve, reject) => {
    if (closed) { reject(new Error('The world is closed.')); return; }
    const callId = ++callSeq;
    calls.set(callId, { resolve, reject });
    post({ type: 'rpc', callId, method, args });
  });
  const applyStatus = (payload) => {
    if (!payload) return;
    if (payload.info && typeof payload.info === 'object') {
      for (const key of ['shared', 'hostId', 'worldName', 'hostName', 'players', 'maxPlayers', 'includeHost']) {
        if (payload.info[key] !== undefined) info[key] = payload.info[key];
      }
    }
    if (payload.stats) stats = copyStats(payload.stats);
    if (payload.simulationDistance !== undefined) simDistance = Number(payload.simulationDistance) || 0;
    if (typeof payload.supportsLanShare === 'boolean') support = payload.supportsLanShare;
  };

  stream._message = (msg) => {
    if (msg.type === 'data') {
      if (closed) return;
      const bytes = toBytes(msg.bytes);
      if (bytes && bytes.length) stream.emit('data', bytes);
    } else if (msg.type === 'close') {
      const wasClosed = closed;
      closed = true;
      localProxies.delete(id);
      if (!wasClosed) stream.emit('close', msg.reason ?? null);
    } else if (msg.type === 'error') {
      if (!closed) stream.emit('error', new Error(String(msg.message || 'Integrated server error')));
    } else if (msg.type === 'open_error') {
      const error = new Error(String(msg.message || 'The integrated server did not start.'));
      rejectReady(error);
      stream._fail(error);
    } else if (msg.type === 'rpc_result') {
      const call = calls.get(msg.callId);
      if (call) {
        calls.delete(msg.callId);
        if (msg.error) call.reject(new Error(msg.error));
        else call.resolve(msg.value);
      }
    } else if (msg.type === 'ready' || msg.type === 'status') {
      if (!closed) applyStatus({ ...(msg.status || {}), supportsLanShare: msg.supportsLanShare ?? msg.status?.supportsLanShare });
      if (msg.type === 'ready') resolveReady(stream);
    }
  };
  stream._fail = (error) => {
    if (closed) return;
    closed = true;
    localProxies.delete(id);
    rejectReady(error);
    for (const call of calls.values()) call.reject(error);
    calls.clear();
    stream.emit('error', error);
    stream.emit('close', String((error && error.message) || error));
  };

  stream.ready = ready;
  stream.local = true;
  stream.protocol = 777;
  Object.defineProperty(stream, 'supportsLanShare', { get: () => support, enumerable: true });
  Object.defineProperties(stream, {
    lanShared: { get: () => !!info.shared, enumerable: true },
    lanHostId: { get: () => info.hostId || null, enumerable: true },
    lanPlayers: { get: () => Number(info.players) || (info.includeHost ? 1 : 0), enumerable: true },
  });
  stream.lanInfo = () => ({ ...info });
  stream.stats = () => copyStats(stats);
  stream.statsReset = () => {
    stats = emptyStats();
    post({ type: 'rpc', callId: ++callSeq, method: 'statsReset', args: [] });
  };
  stream.startLanShare = (opts = {}) => {
    if (closed) throw new Error('The world is closed.');
    if (info.shared) return info.hostId;
    if (typeof BroadcastChannel === 'undefined') throw new Error('This browser cannot share worlds in split-screen.');
    const hostId = String(opts.hostId || randomLanId('host'));
    info.shared = true;
    info.hostId = hostId;
    info.worldName = String(opts.worldName || world?.name || 'Singleplayer World');
    info.hostName = String(opts.hostName || 'Host');
    info.includeHost = opts.includeHost !== false;
    info.players = info.includeHost ? 1 : 0;
    info.maxPlayers = LAN_MAX_PLAYERS;
    post({ type: 'rpc', callId: ++callSeq, method: 'startLanShare', args: [{ ...opts, hostId }] });
    return hostId;
  };
  stream.stopLanShare = () => {
    if (!info.shared) return;
    info.shared = false;
    info.players = info.includeHost ? 1 : 0;
    post({ type: 'rpc', callId: ++callSeq, method: 'stopLanShare', args: [] });
  };
  stream.detachLocal = () => {
    if (closed) return false;
    post({ type: 'rpc', callId: ++callSeq, method: 'detachLocal', args: [] });
    return true;
  };
  stream.setSimulationDistance = (distance) => {
    if (closed) return -1;
    const d = Math.max(5, Math.min(32, Math.round(Number(distance) || 12)));
    simDistance = d;
    post({ type: 'rpc', callId: ++callSeq, method: 'setSimulationDistance', args: [d] });
    return d;
  };
  stream.simulationDistance = () => simDistance;
  stream.saveNow = () => (closed ? Promise.resolve(false) : rpc('saveNow', []));
  stream.pause = () => { if (!closed) post({ type: 'rpc', callId: ++callSeq, method: 'pause', args: [] }); };
  stream.resume = () => { if (!closed) post({ type: 'rpc', callId: ++callSeq, method: 'resume', args: [] }); };
  stream.write = (bytes) => {
    if (closed || !bytes || !bytes.length) return;
    const copy = bytes instanceof Uint8Array ? bytes.slice() : new Uint8Array(bytes).slice();
    post({ type: 'write', bytes: copy });
  };
  stream.close = () => {
    if (closed) return;
    closed = true;
    localProxies.delete(id);
    post({ type: 'close' });
  };

  localProxies.set(id, stream);
  globalThis.__pumpkinLocal = stream;
  // A single-file build has no URL to fetch the server module from; hand the
  // embedded copy to the worker with the open request.
  const embedded = embeddedPumpkinBytes();
  worker.postMessage({ type: 'open', id, url, world, seat: splitPlayerSeat(), bytes: embedded || undefined });
  return stream;
}

export async function openPumpkinLocal(options = {}) {
  const canUseWorker = typeof window !== 'undefined' && typeof Worker !== 'undefined'
    && !globalThis.__PUMPKIN_WASM_BYTES__;
  if (canUseWorker) {
    try { return openPumpkinLocalViaWorker(options); }
    catch (error) { console.warn('[pumpkin] worker unavailable, using the page thread: ' + ((error && error.message) || error)); }
  }
  return openPumpkinLocalInline(options);
}
