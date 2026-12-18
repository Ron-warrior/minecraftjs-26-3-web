// Dedicated worker entry for the integrated Pumpkin server.
//
// The server module (WASM + WASI) runs here, off the game's frame thread, so
// chunk generation never blocks rendering and keeps running while menus draw.
// Messages carry framed client packets, server packets, RPC calls and status.
import { openPumpkinLocalInline } from './pumpkin-local.js';

const streams = new Map();
const states = new Map();
const post = (msg, transfer) => self.postMessage(msg, transfer || []);

for (const level of ['log', 'info', 'warn', 'error']) {
  // The page receives one copy through the worker channel and prints it there.
  console[level] = (...args) => {
    try {
      const text = args.map((a) => (typeof a === 'string' ? a : (a && a.stack) || String(a))).join(' ');
      post({ type: 'log', level, text });
    } catch (e) { /* console must never break the server */ }
  };
}

self.addEventListener('error', (event) => {
  post({ type: 'fatal', message: String(event.message || event.error || 'Worker error') });
});
self.addEventListener('unhandledrejection', (event) => {
  post({ type: 'fatal', message: String((event.reason && event.reason.message) || event.reason || 'Worker rejection') });
});

function sendStatus(id, stream) {
  try {
    const info = stream.lanInfo ? stream.lanInfo() : null;
    const stats = stream.stats ? stream.stats() : null;
    const simulationDistance = stream.simulationDistance ? stream.simulationDistance() : 0;
    post({
      type: 'status',
      id,
      supportsLanShare: !!stream.supportsLanShare,
      status: { info, stats, simulationDistance },
    });
  } catch (e) { /* stream is closing */ }
}

async function openStream(msg) {
  const state = { pending: [], ready: false, stream: null };
  states.set(msg.id, state);
  try {
    if (msg.seat !== undefined) globalThis.__GRAVRUST_PLAYER_SEAT__ = msg.seat;
    // A single-file page cannot fetch the server module by URL; it sends the
    // embedded bytes with the open request instead.
    if (msg.bytes) {
      globalThis.__PUMPKIN_WASM_BYTES__ = msg.bytes instanceof Uint8Array ? msg.bytes : new Uint8Array(msg.bytes);
    }
    const stream = await openPumpkinLocalInline({ url: msg.url, world: msg.world || null });
    state.stream = stream;
    streams.set(msg.id, stream);
    stream.setLoop?.(4, 12);
    stream.on('data', (bytes) => {
      post({ type: 'data', id: msg.id, bytes }, [bytes.buffer]);
    });
    stream.on('close', (reason) => {
      streams.delete(msg.id);
      states.delete(msg.id);
      post({ type: 'close', id: msg.id, reason: typeof reason === 'string' ? reason : null });
    });
    stream.on('error', (error) => {
      post({ type: 'error', id: msg.id, message: String((error && error.message) || error) });
    });
    state.ready = true;
    post({ type: 'ready', id: msg.id, supportsLanShare: !!stream.supportsLanShare });
    sendStatus(msg.id, stream);
    for (const item of state.pending.splice(0)) route(msg.id, item);
  } catch (error) {
    states.delete(msg.id);
    post({ type: 'open_error', id: msg.id, message: String((error && error.message) || error) });
  }
}

const RPC_METHODS = new Set([
  'startLanShare', 'stopLanShare', 'detachLocal', 'lanInfo', 'stats', 'statsReset',
  'pause', 'resume', 'saveNow', 'setSimulationDistance',
]);

function route(id, msg) {
  const state = states.get(id);
  if (!state) return;
  if (!state.ready) { state.pending.push(msg); return; }
  const stream = state.stream;
  if (!stream) return;
  if (msg.type === 'write') {
    try { stream.write(msg.bytes); }
    catch (error) { post({ type: 'error', id, message: String((error && error.message) || error) }); }
    return;
  }
  if (msg.type === 'close') {
    try { stream.close(); } catch (e) { /* already closed */ }
    return;
  }
  if (msg.type !== 'rpc') return;
  const { callId, method, args } = msg;
  try {
    if (!RPC_METHODS.has(method) || typeof stream[method] !== 'function') {
      throw new Error('Unknown integrated server call: ' + method);
    }
    const result = stream[method](...(args || []));
    if (result && typeof result.then === 'function') {
      result.then(
        (value) => post({ type: 'rpc_result', id, callId, value: value === undefined ? null : value }),
        (error) => post({ type: 'rpc_result', id, callId, error: String((error && error.message) || error) }),
      );
    } else {
      post({ type: 'rpc_result', id, callId, value: result === undefined ? null : result });
    }
  } catch (error) {
    post({ type: 'rpc_result', id, callId, error: String((error && error.message) || error) });
  }
  if (method === 'startLanShare' || method === 'stopLanShare' || method === 'detachLocal' || method === 'setSimulationDistance') {
    sendStatus(id, stream);
  }
}

self.onmessage = (event) => {
  const msg = event.data;
  if (!msg || typeof msg !== 'object') return;
  if (msg.type === 'open') { void openStream(msg); return; }
  route(msg.id, msg);
};

// Keep the page's synchronous status getters (stats, lanPlayers, lanShared)
// fresh without sending a message for every packet.
setInterval(() => {
  for (const [id, stream] of streams) sendStatus(id, stream);
}, 250);
