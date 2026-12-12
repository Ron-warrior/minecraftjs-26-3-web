// Paired in-memory channels: the same session code without a network.
// Used by the headless two-peer test and by a same-tab loopback.
export class FakeChannel {
  constructor(name = 'ch') {
    this.name = name;
    this.peer = null;
    this._msg = [];
    this._open = [];
    this._close = [];
    this.opened = false;
    this.closed = false;
  }

  onMessage(fn) { this._msg.push(fn); }
  onOpen(fn) { this._open.push(fn); if (this.opened) fn(); }
  onClose(fn) { this._close.push(fn); if (this.closed) fn(); }

  open() {
    if (this.opened) return;
    this.opened = true;
    for (const fn of this._open) fn();
  }

  send(text) {
    if (this.closed) throw new Error('channel closed');
    const peer = this.peer;
    if (!peer || peer.closed) throw new Error('no peer');
    // async like a real channel: never re-enter the sender's stack
    Promise.resolve().then(() => { if (!peer.closed) for (const fn of peer._msg) fn(text); });
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    for (const fn of this._close) fn();
    if (this.peer && !this.peer.closed) this.peer.close();
  }
}

export function fakePair() {
  const a = new FakeChannel('a');
  const b = new FakeChannel('b');
  a.peer = b; b.peer = a;
  return [a, b];
}
