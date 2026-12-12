// WebRTC transport with a manual copy-paste handshake.
//
// Why manual: the site is a static asset Worker with no room state and no
// server-side socket, so there is nowhere to post an offer for the other
// browser to pick up. A copy-paste offer/answer needs no server at all and
// works between two tabs or two devices behind most NATs. An automatic join
// code needs a small stateful signaling endpoint (a Durable Object with a
// WebSocket room) and a TURN relay for strict NATs.
const PREFIX = 'MCJSLAN1:';

export function rtcSupported() {
  return typeof RTCPeerConnection === 'function' && typeof window !== 'undefined';
}

function pack(obj) {
  const bytes = new TextEncoder().encode(JSON.stringify(obj));
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return PREFIX + btoa(bin);
}

function unpack(code) {
  const s = String(code || '').trim().replace(/\s+/g, '');
  if (!s.startsWith(PREFIX)) throw new Error('Not a LAN code');
  const bin = atob(s.slice(PREFIX.length));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return JSON.parse(new TextDecoder().decode(bytes));
}

// Gathering can take several seconds (the browser registers an mDNS host
// name first), so wait for the first candidate rather than a fixed 4 s.
function waitIce(pc, ms = 12000, count = null) {
  return new Promise((resolve) => {
    if (pc.iceGatheringState === 'complete') return resolve();
    let t0 = Date.now(), first = 0;
    const done = () => { clearInterval(timer); pc.removeEventListener('icegatheringstatechange', check); resolve(); };
    const check = () => { if (pc.iceGatheringState === 'complete') done(); };
    pc.addEventListener('icegatheringstatechange', check);
    const timer = setInterval(() => {
      const n = count ? count() : 0;
      if (n > 0 && !first) first = Date.now();
      if (pc.iceGatheringState === 'complete' || (n > 0 && Date.now() - first > 1500) || Date.now() - t0 > ms) done();
    }, 100);
  });
}

function wrap(pc, channel, hooks) {
  const t = {
    pc, channel,
    buf: [],
    _msg: null, _open: null, _close: null, opened: false, closed: false,
    onMessage(fn) { t._msg = fn; for (const m of t.buf) fn(m); t.buf = []; },
    onOpen(fn) { t._open = fn; if (t.opened) fn(); },
    onClose(fn) { t._close = fn; if (t.closed) fn('closed'); },
    send(text) { if (channel.readyState === 'open') channel.send(text); },
    close() { try { channel.close(); } catch {} try { pc.close(); } catch {} },
    _openEv() { t.opened = true; if (t._open) t._open(); hooks.onOpen && hooks.onOpen(); },
    _msgEv(m) { if (t._msg) t._msg(m); else t.buf.push(m); hooks.onMessage && hooks.onMessage(m); },
    _closeEv(r) { if (t.closed) return; t.closed = true; if (t._close) t._close(r); hooks.onClose && hooks.onClose(r); },
  };
  channel.onopen = () => t._openEv();
  channel.onmessage = (ev) => t._msgEv(typeof ev.data === 'string' ? ev.data : '');
  channel.onclose = () => t._closeEv('peer closed');
  let goneTimer = 0;
  pc.onconnectionstatechange = () => {
    // a data channel can report 'disconnected' for a few seconds and then
    // recover (a throttled tab, an ICE hiccup). Only give up when it stays
    // down, or when the connection has failed for good.
    if (pc.connectionState === 'connected') { if (goneTimer) { clearTimeout(goneTimer); goneTimer = 0; } return; }
    if (pc.connectionState === 'failed') { t._closeEv('connection failed'); return; }
    if (pc.connectionState === 'disconnected' && !goneTimer) {
      goneTimer = setTimeout(() => { goneTimer = 0; if (pc.connectionState !== 'connected') t._closeEv('connection lost'); }, 8000);
    }
  };
  return t;
}

// ICE candidates are carried in the code itself: a copy-paste handshake has
// no trickle channel, and Chrome's gathered set is often outside the SDP.
async function addCands(pc, list) {
  for (const c of Array.isArray(list) ? list : []) {
    try { await pc.addIceCandidate({ candidate: c, sdpMid: '0', sdpMLineIndex: 0 }); } catch {}
  }
}

// Host side: make an offer code, then take the guest's answer code.
export async function hostTransport(hooks = {}) {
  if (!rtcSupported()) throw new Error('This browser has no WebRTC');
  const pc = new RTCPeerConnection({ iceServers: [] });
  const channel = pc.createDataChannel('mcjs-lan', { ordered: true });
  const cands = [];
  pc.onicecandidate = (e) => { if (e.candidate) cands.push(e.candidate.candidate); };
  const t = wrap(pc, channel, hooks);
  await pc.setLocalDescription(await pc.createOffer());
  await waitIce(pc, 12000, () => cands.length);
  t.offerCode = pack({ type: 'offer', sdp: pc.localDescription.sdp, cands });
  t.acceptAnswer = async (code) => {
    const a = unpack(code);
    if (a.type !== 'answer' || typeof a.sdp !== 'string') throw new Error('That is not an answer code');
    await pc.setRemoteDescription({ type: 'answer', sdp: a.sdp });
    await addCands(pc, a.cands);
  };
  return t;
}

// Guest side: read the offer code, produce the answer code.
// The data channel only opens after the host pastes the answer back, so this
// returns a deferred transport: sends and handlers are buffered until then.
export async function guestTransport(code, hooks = {}) {
  if (!rtcSupported()) throw new Error('This browser has no WebRTC');
  const offer = unpack(code);
  if (offer.type !== 'offer' || typeof offer.sdp !== 'string') throw new Error('That is not an offer code');
  const pc = new RTCPeerConnection({ iceServers: [] });
  const t = {
    pc, channel: null, answerCode: '',
    opened: false, closed: false, sent: [], buf: [],
    _msg: null, _open: null, _close: null,
    onMessage(fn) { t._msg = fn; for (const m of t.buf) fn(m); t.buf = []; },
    onOpen(fn) { t._open = fn; if (t.opened) fn(); },
    onClose(fn) { t._close = fn; if (t.closed) fn('closed'); },
    send(text) {
      if (t.channel && t.channel.readyState === 'open') t.channel.send(text);
      else t.sent.push(text);
    },
    close() { try { t.channel && t.channel.close(); } catch {} try { pc.close(); } catch {} if (!t.closed) { t.closed = true; t._close && t._close('closed'); } },
  };
  pc.ondatachannel = (ev) => {
    const ch = ev.channel;
    t.channel = ch;
    ch.onopen = () => {
      t.opened = true;
      t._open && t._open();
      hooks.onOpen && hooks.onOpen();
      for (const m of t.sent) { try { ch.send(m); } catch {} }
      t.sent = [];
    };
    ch.onmessage = (e) => {
      const m = typeof e.data === 'string' ? e.data : '';
      if (t._msg) t._msg(m); else t.buf.push(m);
      hooks.onMessage && hooks.onMessage(m);
    };
    ch.onclose = () => { if (!t.closed) { t.closed = true; t._close && t._close('peer closed'); hooks.onClose && hooks.onClose('peer closed'); } };
  };
  let guestGone = 0;
  pc.onconnectionstatechange = () => {
    // same grace as the host side: 'disconnected' can recover
    if (pc.connectionState === 'connected') { if (guestGone) { clearTimeout(guestGone); guestGone = 0; } return; }
    if (pc.connectionState === 'failed') { if (!t.closed) { t.closed = true; t._close && t._close('connection failed'); hooks.onClose && hooks.onClose('connection failed'); } return; }
    if (pc.connectionState === 'disconnected' && !guestGone) {
      guestGone = setTimeout(() => { guestGone = 0; if (pc.connectionState !== 'connected' && !t.closed) { t.closed = true; t._close && t._close('connection lost'); hooks.onClose && hooks.onClose('connection lost'); } }, 8000);
    }
  };
  const cands = [];
  pc.onicecandidate = (e) => { if (e.candidate) cands.push(e.candidate.candidate); };
  await pc.setRemoteDescription({ type: 'offer', sdp: offer.sdp });
  await addCands(pc, offer.cands);
  await pc.setLocalDescription(await pc.createAnswer());
  await waitIce(pc, 12000, () => cands.length);
  t.answerCode = pack({ type: 'answer', sdp: pc.localDescription.sdp, cands });
  return t;
}
