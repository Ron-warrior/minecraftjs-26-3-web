// Same-computer transport: a BroadcastChannel between two tabs of this
// browser. It carries the same LAN protocol, so a second real tab joins the
// host's world with one short code and no copy-paste of an answer. It cannot
// reach another device: for that, use the WebRTC codes.
const PREFIX = 'MCJSLOCAL1:';

export function localCode() {
  return PREFIX + Math.random().toString(36).slice(2, 10);
}

export function isLocalCode(code) {
  return String(code || '').trim().startsWith(PREFIX);
}

export function localTransport(code, side) {
  const room = String(code).trim().slice(PREFIX.length).replace(/[^a-z0-9]/gi, '');
  const id = side + ':' + Math.random().toString(36).slice(2);
  const bc = new BroadcastChannel('mcjs-lan-' + room);
  const t = {
    local: true, room, opened: true, closed: false,
    _msg: null, _open: null, _close: null,
    onMessage(fn) { t._msg = fn; },
    onOpen(fn) { t._open = fn; if (t.opened) fn(); },
    onClose(fn) { t._close = fn; if (t.closed) fn('closed'); },
    send(text) { if (!t.closed) { try { bc.postMessage({ id, text }); } catch {} } },
    close() {
      if (t.closed) return;
      t.closed = true;
      try { bc.postMessage({ id, bye: true }); } catch {}
      try { bc.close(); } catch {}
      if (t._close) t._close('closed');
    },
  };
  bc.onmessage = (ev) => {
    const m = ev.data;
    if (!m || m.id === id) return;
    if (m.bye) { if (!t.closed) { t.closed = true; t._close && t._close('peer left'); } return; }
    if (t._msg) t._msg(m.text);
  };
  return t;
}
