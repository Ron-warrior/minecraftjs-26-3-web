// Shared matching for option-screen search boxes. Joined words match like the
// friend client: "micro profiler" and "microprofiler" find the same label.
export function normalizeSettingSearch(text) {
  return String(text == null ? '' : text).toLowerCase().replace(/[^a-z0-9]+/g, '');
}

export function matchesSettingSearch(query, ...labels) {
  const raw = String(query == null ? '' : query).trim().toLowerCase();
  if (!raw) return true;
  const hay = normalizeSettingSearch(labels.filter((x) => x != null && x !== '').join(' '));
  if (!hay) return false;
  const joined = normalizeSettingSearch(raw);
  if (joined && hay.includes(joined)) return true;
  const tokens = raw.split(/\s+/).map(normalizeSettingSearch).filter(Boolean);
  return tokens.length > 1 && tokens.every((t) => hay.includes(t));
}
