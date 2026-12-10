// vanilla26/noise-settings.js — runtime loader for the MODERN (26.3)
// overworld datapack JSON, read from the already-cached 26.3 client jar.
//
// Ground rule: never vendor Mojang bytes. The full noise_settings/overworld.json,
// dimension/overworld.json and worldgen/biome/*.json ship inside the 26.3 client
// jar; this module reads them at RUNTIME via the jar object (ZipArchive from
// adapter/mojang-source.js, or any {readText|read,list}-shaped fake in tests).
// Only field NAMES appear below — no Mojang file contents are vendored.
//
// Status: loader lands first (this file). The NoiseChunkGenerator-class density
// pipeline that CONSUMES these settings is not built yet; see tests/
// CURRENT_TASK.md ("vanilla 26.3 parity").

export const NS_PATH = "data/minecraft/worldgen/noise_settings/overworld.json";
export const DIM_PATH = "data/minecraft/dimension/overworld.json";
export const BIOME_PREFIX = "data/minecraft/worldgen/biome/";

function decode(bytes) {
  if (typeof bytes === "string") return bytes;
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (typeof TextDecoder !== "undefined") return new TextDecoder().decode(u8);
  // very old fallback — ascii only, datapack JSON is ascii-safe
  let s = "";
  for (let i = 0; i < u8.length; i++) s += String.fromCharCode(u8[i]);
  return s;
}

function readTextJar(jar, name) {
  if (!jar) return null;
  try {
    if (typeof jar.readText === "function") {
      const t = jar.readText(name);
      if (t != null) return t;
    }
    if (typeof jar.read === "function") {
      const b = jar.read(name);
      if (b != null) return decode(b);
    }
    if (typeof jar.get === "function") {
      // Map-shaped fakes: {path -> string|Uint8Array}
      const v = jar.get(name);
      if (v != null) return decode(v);
    }
  } catch {
    return null;
  }
  return null;
}

function parseJson(text, path) {
  try {
    return JSON.parse(text);
  } catch (e) {
    throw new Error("vanilla26: invalid JSON at " + path + ": " + (e && e.message || e));
  }
}

// datapack block refs are either "minecraft:stone" or {"Name": "minecraft:stone"}
function blockName(v, fallback) {
  if (typeof v === "string") return v;
  if (v && typeof v.Name === "string") return v.Name;
  if (v && typeof v.name === "string") return v.name;
  return fallback;
}

const DEFAULT_NOISE = Object.freeze({ minY: -64, height: 384, sizeHorizontal: 1, sizeVertical: 2 });

export function normalizeNoiseSettings(raw) {
  const src = (raw && typeof raw === "object") ? raw : {};
  const nz = (src.noise && typeof src.noise === "object") ? src.noise : {};
  const noise = {
    minY: Number.isFinite(+nz.min_y) ? +nz.min_y : DEFAULT_NOISE.minY,
    height: Number.isFinite(+nz.height) ? +nz.height : DEFAULT_NOISE.height,
    sizeHorizontal: Number.isFinite(+nz.size_horizontal) ? +nz.size_horizontal : DEFAULT_NOISE.sizeHorizontal,
    sizeVertical: Number.isFinite(+nz.size_vertical) ? +nz.size_vertical : DEFAULT_NOISE.sizeVertical,
  };
  const out = {
    seaLevel: Number.isFinite(+src.sea_level) ? +src.sea_level : 63,
    disableMobGeneration: src.disable_mob_generation === true,
    // 26.3 replaced the `aquifers_enabled` flag with the aquifer noise tree.
    aquifersEnabled: src.aquifers !== undefined && src.aquifers !== null,
    aquifers: (src.aquifers && typeof src.aquifers === "object") ? src.aquifers : null,
    legacyRandomSource: src.legacy_random_source === true,
    defaultBlock: blockName(src.default_block, "minecraft:stone"),
    defaultFluid: blockName(src.default_fluid, "minecraft:water"),
    noise,
    // passthrough subtrees — interpreted by the density pipeline (lands later)
    noiseRouter: (src.noise_router && typeof src.noise_router === "object") ? src.noise_router : null,
    // 26.3 calls the surface tree `material_rule`, a dimension rule reference.
    materialRule: src.material_rule !== undefined ? src.material_rule : null,
    surfaceRule: src.material_rule !== undefined ? src.material_rule : null,
    debugFunctions: Array.isArray(src.debug_functions) ? src.debug_functions : [],
    spawnTarget: Array.isArray(src.spawn_target) ? src.spawn_target : [],
  };
  return Object.freeze(out);
}

// Reads + normalizes the overworld noise settings from the jar. Throws when the
// entry is missing or unparsable — the modern path cannot run on guesses.
export async function loadOverworldNoiseSettings(jar) {
  const text = readTextJar(jar, NS_PATH);
  if (text == null) throw new Error("vanilla26: missing " + NS_PATH + " in jar");
  return normalizeNoiseSettings(parseJson(text, NS_PATH));
}

export function listBiomeNames(jar) {
  try {
    const names = (jar && typeof jar.list === "function") ? jar.list(BIOME_PREFIX) : [];
    return (names || [])
      .filter((n) => n.endsWith(".json"))
      .map((n) => n.slice(BIOME_PREFIX.length, -".json".length));
  } catch {
    return [];
  }
}

export async function loadDimensionOverworld(jar) {
  const text = readTextJar(jar, DIM_PATH);
  if (text == null) return null;
  return parseJson(text, DIM_PATH);
}

export function describeSettings(s) {
  if (!s) return "vanilla26: <none>";
  return "vanilla26: sea=" + s.seaLevel + " y=[" + s.noise.minY + "," +
    (s.noise.minY + s.noise.height) + ") hs=" + s.noise.sizeHorizontal +
    " vs=" + s.noise.sizeVertical + " aquifer=" + s.aquifersEnabled +
    " veins=" + s.oreVeinsEnabled + " legacy=" + s.legacyRandomSource +
    " router=" + (s.noiseRouter ? "present" : "MISSING") +
    " material=" + (s.materialRule ? "present" : "MISSING");
}
