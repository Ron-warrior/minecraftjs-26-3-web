// LAN join policy: locked worlds, a name whitelist and Ask to Join.
//
// The host decides every join. A locked world refuses everyone. A whitelisted
// name enters at once. When Ask to Join is on, a non-whitelisted guest waits
// for the host to accept. With Ask to Join off, a non-empty whitelist admits
// only listed names, and an empty whitelist is the classic open LAN world.
export function cleanLanName(value, fallback = 'Player') {
  let s = String(value == null ? '' : value).replace(/§./g, '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
  s = s.replace(/\s+/g, ' ').slice(0, 32);
  return s || fallback;
}

export function parseLanWhitelist(value) {
  const raw = Array.isArray(value) ? value : String(value == null ? '' : value).split(/[\n,;]+/);
  const seen = new Set();
  const out = [];
  for (const item of raw) {
    const name = cleanLanName(item, '');
    if (!name) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(name);
    if (out.length >= 64) break;
  }
  return out;
}

export class LanAccess {
  constructor(opts = {}) {
    this.locked = false;
    this.askToJoin = false;
    this.whitelist = [];
    this.setWhitelist(opts.whitelist || []);
    this.setAskToJoin(!!opts.askToJoin);
    this.setLocked(!!opts.locked);
  }

  setLocked(value) { this.locked = !!value; return this; }
  setAskToJoin(value) { this.askToJoin = !!value; return this; }
  setWhitelist(value) { this.whitelist = parseLanWhitelist(value); return this; }
  addWhitelist(value) { return this.setWhitelist([...this.whitelist, ...parseLanWhitelist(value)]); }
  clearWhitelist() { this.whitelist = []; return this; }

  isWhitelisted(name) {
    const key = cleanLanName(name, '').toLowerCase();
    return !!key && this.whitelist.some((n) => n.toLowerCase() === key);
  }

  // -> { action: 'accept' | 'ask' | 'deny', reason, name }
  decide(rawName) {
    const name = cleanLanName(rawName, 'Guest');
    if (this.locked) return { action: 'deny', reason: 'This world is locked.', name };
    if (this.isWhitelisted(name)) return { action: 'accept', reason: 'On the whitelist.', name };
    if (this.askToJoin) return { action: 'ask', reason: 'Waiting for the host to let you join...', name };
    if (this.whitelist.length) return { action: 'deny', reason: 'You are not on this world\'s whitelist.', name };
    return { action: 'accept', reason: 'Open to LAN.', name };
  }

  summary() {
    return {
      locked: this.locked,
      askToJoin: this.askToJoin,
      whitelist: [...this.whitelist],
      icon: this.locked ? '🔒' : '🔓',
    };
  }

  toJSON() {
    return { locked: this.locked, askToJoin: this.askToJoin, whitelist: [...this.whitelist] };
  }

  static fromJSON(value) {
    return new LanAccess(value && typeof value === 'object' ? value : {});
  }
}
