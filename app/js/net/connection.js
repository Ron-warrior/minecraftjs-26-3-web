// Socket link to the game server. Vanilla servers go through the selected proxy: a MinecraftJS proxy
// (platform().openSocket, the proxy logs in), or a Java relay / Wisp server carrying raw TCP (tcp.js, the client logs
// in); Eaglercraft servers (ws:// / wss:// addresses) are reached directly over their own WebSocket (eagler.js). All
// sockets look the same: binary frames carry raw play packets (varint id + body), text frames JSON control messages.
import { decodePacket } from '../modules/shared.js';
import { platform } from '../modules/shared.js';
import { parseAddress } from './address.js';
import { openEaglerSocket, pingEagler } from './eagler.js';
import { currentProxy, proxyType } from './proxies.js';
import { VanillaSocket } from './tcp.js';
import { MODERN_PROTOCOL } from '../modules/shared.js';

const NO_PROXY = 'No proxy selected: add one in Proxy Servers on the title screen (or join an Eaglercraft wss:// server)';

// A socket to the selected proxy (MinecraftJS proxy, or a relay / Wisp link handled in the client)
async function openProxySocket(options = {}) {
  // Explicit transport entries (singleplayer's in-tab server, LAN) bypass the
  // saved proxy list. Local uses a pre-opened Pumpkin stream supplied by
  // playWorld, so no proxy or WebSocket is needed.
  const p = options.entry || currentProxy();
  if (!p) throw new Error(NO_PROXY);
  if (p.type === 'local') return new VanillaSocket(p);
  if (proxyType(p) !== 'minecraftjs') return new VanillaSocket({ ...p, type: proxyType(p) });
  try { return await platform().openSocket(p.url); } catch (e) { throw new Error('Could not reach the MinecraftJS proxy'); }
}

export class Connection {
  constructor(options = {}) {
    this.options = options;
    this.ws = null;
    this.handlers = {};
    this.state = 'idle';
    this.bytesIn = 0;
    this.bytesOut = 0;
    this.packetsIn = 0;
  }

  on(ev, fn) { (this.handlers[ev] ||= []).push(fn); }
  emit(ev, ...a) { for (const fn of this.handlers[ev] || []) fn(...a); }

  async open(eagler) {
    if (this.ws) return;
    let sock;
    if (eagler) sock = await openEaglerSocket(eagler);
    else sock = await openProxySocket(this.options);
    this.ws = sock;
    sock.on('close', () => {
      const was = this.state;
      this.state = 'closed';
      this.ws = null;
      this.emit('close', was);
    });
    sock.on('text', (text) => {
      let msg;
      try { msg = JSON.parse(text); } catch (err) { return; }
      this.emit('control', msg);
    });
    sock.on('binary', (bytes) => {
      this.bytesIn += bytes.length;
      this.packetsIn++;
      let p;
      try {
        p = decodePacket(bytes);
      } catch (err) {
        this.emit('decode_error',{leadingByte:bytes[0],bytes:bytes.length,message:String(err?.message||err)});
        console.warn('Failed to decode packet', bytes[0], err);
        return;
      }
      this.emit('packet', p);
    });
    // Single-mode modern path: raw 777 play packets for the modern-play bridge.
    sock.on('modern_packet', (bytes) => {
      this.bytesIn += bytes.length;
      this.packetsIn++;
      this.emit('modern_packet', bytes);
    });
  }

  // auth: { accessToken, uuid } for online-mode servers (Microsoft accounts), else null.
  // host may be an Eaglercraft address (then port is ignored).
  async connect(host, port, username, auth = null) {
    const local = this.options?.entry?.type === 'local';
    const a = local ? null : parseAddress(host);
    const eagler = a && a.kind === 'eagler' ? a : null;
    await this.open(eagler);
    this.state = 'login';
    // Single-mode: modern protocol only (777). Raw-TCP relays carry it as-is;
    // Eaglercraft/minecraftjs-proxy paths are legacy and cannot serve 26.3.
    this.ws.sendText(JSON.stringify({ type: 'connect', host, port, username, auth: eagler ? null : auth, protocol: MODERN_PROTOCOL }));
  }

  async ping(host, port) {
    const a = parseAddress(host);
    if (a && a.kind === 'eagler') return pingEagler(a);
    // Use a separate socket so pings don't interfere with a live session
    let sock;
    try { sock = await openProxySocket(); } catch (e) { return { error: currentProxy() ? 'Proxy unreachable' : 'No proxy' }; }
    return new Promise((resolve) => {
      let done = false;
      const finish = (r) => { if (done) return; done = true; clearTimeout(timer); sock.close(); resolve(r); };
      const timer = setTimeout(() => finish({ error: 'Timed out' }), 6000);
      sock.on('text', (t) => { try { const m = JSON.parse(t); if (m.type === 'ping_result') finish(m); } catch (err) { finish({ error: 'Bad response' }); } });
      sock.on('close', () => finish({ error: 'Proxy closed the connection' }));
      sock.sendText(JSON.stringify({ type: 'ping', host, port, id: 1, protocol: MODERN_PROTOCOL }));
    });
  }

  send(bytes) {
    if (this.ws) {
      this.ws.sendBinary(bytes);
      this.bytesOut += bytes.length;
    }
  }

  close() {
    if (this.ws) this.ws.close();
  }
}
