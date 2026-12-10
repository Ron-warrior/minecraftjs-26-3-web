// Vanilla 1.8.9 ChunkProviderSettings port (W3a) — the "Customized" world
// type's JSON settings string (WorldSettings chunkProviderSettingsJson).
//
// Sources: external/ vanilla-src mirror (ChunkProviderSettings.java) (MCP decompile
// mirror; structures unchanged 1.8->1.8.9):
//   - Factory defaults (func_177863_a) verbatim, incl. seaLevel 63,
//     useLavaOceans false, fixedBiome -1, biomeSize/riverSize 4, ore
//     tables (dirt 33x10 ... lapis center-16 spread-16).
//   - Serializer.deserialize verbatim: fresh Factory (defaults), per-key
//     JsonUtils.get{Float,Int,Boolean} with current-value fallback, whole
//     parse wrapped so ANY exception yields defaults; fixedBiome clamp
//     (<38 && >=-1, +2 when >= hell id 8 to skip hell/sky, else -1).
//   - jsonToFactory: empty string -> defaults (no parse attempt).
//
// Consumed by worldgen.js (customized dispatch): noise fields flow into
// terrain.createTerrain, biomeSize/riverSize/fixedBiome into
// genlayer.buildStack18, lake/dungeon/ore/structure/sea fields into
// decorate.computeOrigin (via the cust param) + structures.structPopulate
// (via ctx.settings) + ctx.avgGround (worldIn.func_181544_b(seaLevel)).
// Floats are Math.fround'ed like terrain.defaultSettings so the density pass
// sees the exact float bit patterns; ints are Math.trunc'ed; booleans pass
// through only when actually boolean (JsonUtils would throw otherwise, and
// the surrounding try/catch keeps the field default — same observable).
const f = (x) => Math.fround(x);

const FLOAT_FIELDS = [
  'coordinateScale', 'heightScale', 'upperLimitScale', 'lowerLimitScale',
  'depthNoiseScaleX', 'depthNoiseScaleZ', 'depthNoiseScaleExponent',
  'mainNoiseScaleX', 'mainNoiseScaleY', 'mainNoiseScaleZ',
  'baseSize', 'stretchY',
  'biomeDepthWeight', 'biomeDepthOffset', 'biomeScaleWeight', 'biomeScaleOffset',
];
const INT_FIELDS = [
  'seaLevel', 'dungeonChance', 'waterLakeChance', 'lavaLakeChance',
  'fixedBiome', 'biomeSize', 'riverSize',
  'dirtSize', 'dirtCount', 'dirtMinHeight', 'dirtMaxHeight',
  'gravelSize', 'gravelCount', 'gravelMinHeight', 'gravelMaxHeight',
  'graniteSize', 'graniteCount', 'graniteMinHeight', 'graniteMaxHeight',
  'dioriteSize', 'dioriteCount', 'dioriteMinHeight', 'dioriteMaxHeight',
  'andesiteSize', 'andesiteCount', 'andesiteMinHeight', 'andesiteMaxHeight',
  'coalSize', 'coalCount', 'coalMinHeight', 'coalMaxHeight',
  'ironSize', 'ironCount', 'ironMinHeight', 'ironMaxHeight',
  'goldSize', 'goldCount', 'goldMinHeight', 'goldMaxHeight',
  'redstoneSize', 'redstoneCount', 'redstoneMinHeight', 'redstoneMaxHeight',
  'diamondSize', 'diamondCount', 'diamondMinHeight', 'diamondMaxHeight',
  'lapisSize', 'lapisCount', 'lapisCenterHeight', 'lapisSpread',
];
const BOOL_FIELDS = [
  'useCaves', 'useDungeons', 'useStrongholds', 'useVillages', 'useMineShafts',
  'useTemples', 'useMonuments', 'useRavines',
  'useWaterLakes', 'useLavaLakes', 'useLavaOceans',
];

// ChunkProviderSettings.Factory defaults (func_177863_a verbatim).
export function customDefaults() {
  return {
    coordinateScale: f(684.412), heightScale: f(684.412),
    upperLimitScale: f(512.0), lowerLimitScale: f(512.0),
    depthNoiseScaleX: f(200.0), depthNoiseScaleZ: f(200.0),
    depthNoiseScaleExponent: f(0.5),
    mainNoiseScaleX: f(80.0), mainNoiseScaleY: f(160.0), mainNoiseScaleZ: f(80.0),
    baseSize: f(8.5), stretchY: f(12.0),
    biomeDepthWeight: f(1.0), biomeDepthOffset: f(0.0),
    biomeScaleWeight: f(1.0), biomeScaleOffset: f(0.0),
    seaLevel: 63,
    useCaves: true,
    useDungeons: true, dungeonChance: 8,
    useStrongholds: true, useVillages: true, useMineShafts: true,
    useTemples: true, useMonuments: true, useRavines: true,
    useWaterLakes: true, waterLakeChance: 4,
    useLavaLakes: true, lavaLakeChance: 80,
    useLavaOceans: false,
    fixedBiome: -1, biomeSize: 4, riverSize: 4,
    dirtSize: 33, dirtCount: 10, dirtMinHeight: 0, dirtMaxHeight: 256,
    gravelSize: 33, gravelCount: 8, gravelMinHeight: 0, gravelMaxHeight: 256,
    graniteSize: 33, graniteCount: 10, graniteMinHeight: 0, graniteMaxHeight: 80,
    dioriteSize: 33, dioriteCount: 10, dioriteMinHeight: 0, dioriteMaxHeight: 80,
    andesiteSize: 33, andesiteCount: 10, andesiteMinHeight: 0, andesiteMaxHeight: 80,
    coalSize: 17, coalCount: 20, coalMinHeight: 0, coalMaxHeight: 128,
    ironSize: 9, ironCount: 20, ironMinHeight: 0, ironMaxHeight: 64,
    goldSize: 9, goldCount: 2, goldMinHeight: 0, goldMaxHeight: 32,
    redstoneSize: 8, redstoneCount: 8, redstoneMinHeight: 0, redstoneMaxHeight: 16,
    diamondSize: 8, diamondCount: 1, diamondMinHeight: 0, diamondMaxHeight: 16,
    lapisSize: 7, lapisCount: 1, lapisCenterHeight: 16, lapisSpread: 16,
  };
}

const hasOwn = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
// Gson JsonUtils.get* on an explicit JSON null throws (caught upstream,
// field keeps its default) — so null/undefined fall back here too.
const toFloat = (v, d) => {
  if (v === null || v === undefined) return d;
  const n = Number(v);
  return (typeof n === 'number' && isFinite(n)) ? f(n) : d;
};
const toInt = (v, d) => {
  if (v === null || v === undefined) return d;
  const n = Number(v);
  return (typeof n === 'number' && isFinite(n)) ? Math.trunc(n) : d;
};

// ChunkProviderSettings.Factory.jsonToFactory verbatim (empty -> defaults,
// exception -> defaults; per-field fallback to current/default value).
export function parseCustomSettings(json) {
  const d = customDefaults();
  if (typeof json !== 'string' || json.length === 0) return d;
  let o;
  try {
    o = JSON.parse(json);
  } catch {
    return d;
  }
  if (!o || typeof o !== 'object' || Array.isArray(o)) return d;
  const out = { ...d };
  try {
    for (const k of FLOAT_FIELDS) if (hasOwn(o, k)) out[k] = toFloat(o[k], d[k]);
    for (const k of INT_FIELDS) if (hasOwn(o, k)) out[k] = toInt(o[k], d[k]);
    for (const k of BOOL_FIELDS) {
      if (hasOwn(o, k)) out[k] = typeof o[k] === 'boolean' ? o[k] : d[k];
    }
    // fixedBiome clamp (Serializer.deserialize verbatim; hell id 8, sky 9
    // are skipped via +2 so the slider never lands on the nether/end ids).
    let fb = out.fixedBiome;
    if (fb < 38 && fb >= -1) {
      if (fb >= 8) fb += 2;
    } else {
      fb = -1;
    }
    out.fixedBiome = fb;
  } catch {
    // vanilla swallows the per-field exception mid-deserialize and returns
    // whatever parsed so far over defaults — same observable here.
  }
  return out;
}

// Factory.toString verbatim (Gson over the live Factory: all fields).
export function customToString(f) {
  return JSON.stringify({ ...f });
}

// GuiScreenCustomizePresets static block (vanilla JSON strings verbatim;
// parsed through jsonToFactory on selection like vanilla).
export const CUSTOM_PRESETS = [
  { key: 'createWorld.customize.custom.preset.waterWorld', fallback: 'Water World', json: '{ "coordinateScale":684.412, "heightScale":684.412, "upperLimitScale":512.0, "lowerLimitScale":512.0, "depthNoiseScaleX":200.0, "depthNoiseScaleZ":200.0, "depthNoiseScaleExponent":0.5, "mainNoiseScaleX":5000.0, "mainNoiseScaleY":1000.0, "mainNoiseScaleZ":5000.0, "baseSize":8.5, "stretchY":8.0, "biomeDepthWeight":2.0, "biomeDepthOffset":0.5, "biomeScaleWeight":2.0, "biomeScaleOffset":0.375, "useCaves":true, "useDungeons":true, "dungeonChance":8, "useStrongholds":true, "useVillages":true, "useMineShafts":true, "useTemples":true, "useRavines":true, "useWaterLakes":true, "waterLakeChance":4, "useLavaLakes":true, "lavaLakeChance":80, "useLavaOceans":false, "seaLevel":255 }' },
  { key: 'createWorld.customize.custom.preset.isleLand', fallback: 'Isle Land', json: '{"coordinateScale":3000.0, "heightScale":6000.0, "upperLimitScale":250.0, "lowerLimitScale":512.0, "depthNoiseScaleX":200.0, "depthNoiseScaleZ":200.0, "depthNoiseScaleExponent":0.5, "mainNoiseScaleX":80.0, "mainNoiseScaleY":160.0, "mainNoiseScaleZ":80.0, "baseSize":8.5, "stretchY":10.0, "biomeDepthWeight":1.0, "biomeDepthOffset":0.0, "biomeScaleWeight":1.0, "biomeScaleOffset":0.0, "useCaves":true, "useDungeons":true, "dungeonChance":8, "useStrongholds":true, "useVillages":true, "useMineShafts":true, "useTemples":true, "useRavines":true, "useWaterLakes":true, "waterLakeChance":4, "useLavaLakes":true, "lavaLakeChance":80, "useLavaOceans":false, "seaLevel":63 }' },
  { key: 'createWorld.customize.custom.preset.caveDelight', fallback: "Caver's Delight", json: '{"coordinateScale":684.412, "heightScale":684.412, "upperLimitScale":512.0, "lowerLimitScale":512.0, "depthNoiseScaleX":200.0, "depthNoiseScaleZ":200.0, "depthNoiseScaleExponent":0.5, "mainNoiseScaleX":5000.0, "mainNoiseScaleY":1000.0, "mainNoiseScaleZ":5000.0, "baseSize":8.5, "stretchY":5.0, "biomeDepthWeight":2.0, "biomeDepthOffset":1.0, "biomeScaleWeight":4.0, "biomeScaleOffset":1.0, "useCaves":true, "useDungeons":true, "dungeonChance":8, "useStrongholds":true, "useVillages":true, "useMineShafts":true, "useTemples":true, "useRavines":true, "useWaterLakes":true, "waterLakeChance":4, "useLavaLakes":true, "lavaLakeChance":80, "useLavaOceans":false, "seaLevel":63 }' },
  { key: 'createWorld.customize.custom.preset.mountains', fallback: 'Mountain Madness', json: '{"coordinateScale":738.41864, "heightScale":157.69133, "upperLimitScale":801.4267, "lowerLimitScale":1254.1643, "depthNoiseScaleX":374.93652, "depthNoiseScaleZ":288.65228, "depthNoiseScaleExponent":1.2092624, "mainNoiseScaleX":1355.9908, "mainNoiseScaleY":745.5343, "mainNoiseScaleZ":1183.464, "baseSize":1.8758626, "stretchY":1.7137525, "biomeDepthWeight":1.7553768, "biomeDepthOffset":3.4701107, "biomeScaleWeight":1.0, "biomeScaleOffset":2.535211, "useCaves":true, "useDungeons":true, "dungeonChance":8, "useStrongholds":true, "useVillages":true, "useMineShafts":true, "useTemples":true, "useRavines":true, "useWaterLakes":true, "waterLakeChance":4, "useLavaLakes":true, "lavaLakeChance":80, "useLavaOceans":false, "seaLevel":63 }' },
  { key: 'createWorld.customize.custom.preset.drought', fallback: 'Drought', json: '{"coordinateScale":684.412, "heightScale":684.412, "upperLimitScale":512.0, "lowerLimitScale":512.0, "depthNoiseScaleX":200.0, "depthNoiseScaleZ":200.0, "depthNoiseScaleExponent":0.5, "mainNoiseScaleX":1000.0, "mainNoiseScaleY":3000.0, "mainNoiseScaleZ":1000.0, "baseSize":8.5, "stretchY":10.0, "biomeDepthWeight":1.0, "biomeDepthOffset":0.0, "biomeScaleWeight":1.0, "biomeScaleOffset":0.0, "useCaves":true, "useDungeons":true, "dungeonChance":8, "useStrongholds":true, "useVillages":true, "useMineShafts":true, "useTemples":true, "useRavines":true, "useWaterLakes":true, "waterLakeChance":4, "useLavaLakes":true, "lavaLakeChance":80, "useLavaOceans":false, "seaLevel":20 }' },
  { key: 'createWorld.customize.custom.preset.caveChaos', fallback: 'Caves of Chaos', json: '{"coordinateScale":684.412, "heightScale":684.412, "upperLimitScale":2.0, "lowerLimitScale":64.0, "depthNoiseScaleX":200.0, "depthNoiseScaleZ":200.0, "depthNoiseScaleExponent":0.5, "mainNoiseScaleX":80.0, "mainNoiseScaleY":160.0, "mainNoiseScaleZ":80.0, "baseSize":8.5, "stretchY":12.0, "biomeDepthWeight":1.0, "biomeDepthOffset":0.0, "biomeScaleWeight":1.0, "biomeScaleOffset":0.0, "useCaves":true, "useDungeons":true, "dungeonChance":8, "useStrongholds":true, "useVillages":true, "useMineShafts":true, "useTemples":true, "useRavines":true, "useWaterLakes":true, "waterLakeChance":4, "useLavaLakes":true, "lavaLakeChance":80, "useLavaOceans":false, "seaLevel":6 }' },
  { key: 'createWorld.customize.custom.preset.goodLuck', fallback: 'Good Luck', json: '{"coordinateScale":684.412, "heightScale":684.412, "upperLimitScale":512.0, "lowerLimitScale":512.0, "depthNoiseScaleX":200.0, "depthNoiseScaleZ":200.0, "depthNoiseScaleExponent":0.5, "mainNoiseScaleX":80.0, "mainNoiseScaleY":160.0, "mainNoiseScaleZ":80.0, "baseSize":8.5, "stretchY":12.0, "biomeDepthWeight":1.0, "biomeDepthOffset":0.0, "biomeScaleWeight":1.0, "biomeScaleOffset":0.0, "useCaves":true, "useDungeons":true, "dungeonChance":8, "useStrongholds":true, "useVillages":true, "useMineShafts":true, "useTemples":true, "useRavines":true, "useWaterLakes":true, "waterLakeChance":4, "useLavaLakes":true, "lavaLakeChance":80, "useLavaOceans":true, "seaLevel":40 }' },
];
