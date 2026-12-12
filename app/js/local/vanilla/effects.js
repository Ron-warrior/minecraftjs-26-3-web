// Generic status-effect map, the thing 1.8 stores as activeEffects and 26.3
// as MobEffects: id (1.8 numeric potion id) -> { duration, amplifier }.
// Any potion effect fits; the engine decides which ids it acts on.
//
// Vanilla merge rule (LivingEntity.addEffect): a weaker new instance is
// ignored; the same amplifier extends duration to the longer value; a
// stronger amplifier replaces the old instance outright.

export function newEffects() { return new Map(); }

export function addEffect(map, id, duration, amplifier = 0) {
  const dur = Math.max(1, Math.round(duration));
  const amp = Math.max(0, amplifier | 0);
  const cur = map.get(id);
  if (cur) {
    if (cur.amplifier > amp) return cur;
    if (cur.amplifier === amp) {
      cur.duration = Math.max(cur.duration, dur);
      return cur;
    }
  }
  const e = { duration: dur, amplifier: amp };
  map.set(id, e);
  return e;
}

export function effectAmp(map, id) {
  if (!map) return -1;
  const e = map.get(id);
  return e ? e.amplifier : -1;
}
export function hasEffect(map, id) { return !!map && map.has(id); }
export function effectDuration(map, id) {
  const e = map && map.get(id);
  return e ? e.duration : 0;
}
export function clearEffect(map, id) {
  if (!map) return false;
  return map.delete(id);
}

// One tick: age every instance, drop the expired ones. Returns the ids that
// ended this tick (callers may need to resend client metadata).
export function tickEffects(map) {
  const expired = [];
  if (!map) return expired;
  for (const [id, e] of map) {
    if (--e.duration <= 0) { map.delete(id); expired.push(id); }
  }
  return expired;
}

// Save shape: plain object, JSON-safe. Keeps {duration, amplifier}.
export function packEffects(map) {
  if (!map || map.size === 0) return null;
  const o = {};
  for (const [id, e] of map) o[id] = { duration: e.duration, amplifier: e.amplifier };
  return o;
}
// Reads {duration, amplifier} and the pre-effects {t, amp} save shape.
export function unpackEffects(obj) {
  const map = new Map();
  if (!obj) return map;
  for (const [k, v] of Object.entries(obj)) {
    if (!v) continue;
    const id = Number(k);
    if (!Number.isFinite(id)) continue;
    const duration = v.duration !== undefined ? v.duration : v.t;
    const amplifier = v.amplifier !== undefined ? v.amplifier : v.amp;
    if (duration === undefined) continue;
    map.set(id, { duration: Math.max(1, duration | 0), amplifier: Math.max(0, (amplifier || 0) | 0) });
  }
  return map;
}
