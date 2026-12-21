// build-structure-tables.mjs — compile the 26.3 structure data into a compact
// binary the Rust core reads (app/data/mc263-structures.bin).
//
// Input: the structure sets/types/tag rules from our own JS pass
// (app/js/local/vanilla26/structures263.js), the biome tags in
// app/data/gen263.json, the block registry (app/data/mc263-blocks.json) and the
// biome registry (app/data/mc263-biomes.json).
//
// Output: one little-endian file. Nothing in it is Mojang code: it is the
// registry data the game ships as JSON, re-encoded as integers.
//
//   magic "S263" | u32 version
//   u32 nScalars | i32 scalars[]
//   u32 nTypes   | (i32 isMesa, woodState, planksState, fenceState)*
//   u32 nStrings | (u32 len, bytes)*
//   u32 nOriented | (i32 state, u16 out[5])
//                  out index: 0 none, 1 north, 2 south, 3 west, 4 east
//   u32 nTags    | (i32 nameStr, i32 count, i32 biomeIds[count])*
//   u32 nStructures | (i32 idStr, i32 bareStr, i32 tag, i32 typeIdx, i32 kind)*
//   u32 nSets    | (12 i32 record)*
//   u32 nEntries | (i32 allIdx, i32 weight)*
//   u32 nNamedStates | (i32 nameStr, i32 stateId)*   (structures3 append)
//
//   node tools/build-structure-tables.mjs
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(new URL('../', import.meta.url).pathname);
const read = (p) => JSON.parse(fs.readFileSync(path.join(ROOT, p), 'utf8'));

const gen = read('app/data/gen263.json');
const blocks263 = read('app/data/mc263-blocks.json');
const biomes263 = read('app/data/mc263-biomes.json');

const shared = await import('../app/js/modules/shared.js');
const { initBlocks263, defaultState263, stateWith263, stateCount263 } = shared;
const { SETS, STRUCTURE_TYPES, structureTag, orientState263 } = await import('../app/js/local/vanilla26/structures263.js');
initBlocks263(blocks263);

// ---- scalar state slots (same order as rustcore/src/structures.rs) -------
const SCALAR_DEFS = [
  ['cut_sandstone'], ['sandstone'], ['sand'], ['spruce_stairs'], ['oak_planks'], ['chest'],
  ['mossy_cobblestone'], ['stone_bricks'], ['snow_block'], ['oak_fence'], ['oak_log'],
  ['dark_prismarine'], ['prismarine_bricks'], ['sea_lantern'], ['cobblestone'], ['obsidian'],
  ['crying_obsidian'], ['stone'], ['dark_oak_log'], ['dark_oak_planks'], ['dark_oak_fence'],
  ['cave_air'], ['cobweb'], ['rail'], ['wall_torch'], ['iron_chain'], ['spawner'],
  ['rail', { shape: 'north_south' }],
  ['rail', { shape: 'east_west' }],
  ['oak_fence', { west: true }],
  ['oak_fence', { east: true }],
  ['dark_oak_fence', { west: true }],
  ['dark_oak_fence', { east: true }],
  ['wall_torch', { facing: 'south' }],
  ['wall_torch', { facing: 'north' }],
  ['water'],
  ['prismarine'], ['gold_block'], ['sponge'],
];
const scalars = SCALAR_DEFS.map(([name, props]) => {
  const s = props ? stateWith263(name, props) : defaultState263(name);
  if (typeof s !== 'number' || !Number.isFinite(s)) throw new Error('structure table: bad state for ' + name);
  return s | 0;
});

// ---- string table --------------------------------------------------------
const strings = [];
const strIdx = new Map();
const S = (s) => {
  const key = String(s);
  let i = strIdx.get(key);
  if (i === undefined) { i = strings.length; strings.push(key); strIdx.set(key, i); }
  return i;
};

// ---- types ---------------------------------------------------------------
const typeKeys = Object.keys(STRUCTURE_TYPES);
const typeIndex = new Map(typeKeys.map((k, i) => [k, i]));
const typeRecords = typeKeys.map((k) => {
  const t = STRUCTURE_TYPES[k];
  return [
    t.id === 'mesa' ? 1 : 0,
    defaultState263(t.wood) | 0,
    defaultState263(t.planks) | 0,
    defaultState263(t.fence) | 0,
  ];
});

// ---- structures (ALL_STRUCTURE_IDS order) --------------------------------
function simpleKind(structureId) {
  const id = String(structureId);
  if (id === 'minecraft:desert_pyramid') return 'desert';
  if (id.startsWith('minecraft:shipwreck')) return 'shipwreck';
  if (id === 'minecraft:buried_treasure') return 'buried_treasure';
  if (id === 'minecraft:jungle_pyramid') return 'jungle';
  if (id === 'minecraft:igloo') return 'igloo';
  if (id === 'minecraft:swamp_hut') return 'swamp';
  if (id === 'minecraft:monument') return 'monument';
  if (id.startsWith('minecraft:ocean_ruin')) return 'ocean_ruin';
  if (id.startsWith('minecraft:ruined_portal')) return 'ruined_portal';
  if (id === 'minecraft:pillager_outpost') return 'pillager_outpost';
  if (id.startsWith('minecraft:village_')) return 'village';
  if (id === 'minecraft:trial_chambers') return 'trial_chambers';
  if (id.startsWith('minecraft:abandoned_camp_')) return 'abandoned_camp';
  return 'default';
}
const KIND_IDS = ['default', 'desert', 'shipwreck', 'buried_treasure', 'jungle', 'igloo',
  'swamp', 'monument', 'ocean_ruin', 'ruined_portal', 'pillager_outpost', 'village',
  'trial_chambers', 'abandoned_camp'];

// Tag name -> biome ids (from the biome registry names, bare like the JS sets).
const biomeIdsByName = new Map();
for (const b of biomes263.biomes) {
  biomeIdsByName.set(b.name, b.id);
  biomeIdsByName.set('minecraft:' + b.name, b.id);
}
function tagMembers(tag) {
  const list = gen.biomeTags && gen.biomeTags[tag];
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const name of list) {
    const id = biomeIdsByName.get(name) ?? biomeIdsByName.get(String(name).replace(/^minecraft:/, ''));
    if (id !== undefined && id >= 0) out.push(id | 0);
  }
  out.sort((a, b) => a - b);
  return out;
}

const allIds = SETS.flatMap((s) => s.entries.map((e) => e.structure));
const tagDefs = []; // ordered unique tag names
const tagIndex = new Map();
const tagIdx = (name) => {
  let i = tagIndex.get(name);
  if (i === undefined) {
    i = tagDefs.length;
    tagDefs.push({ name, str: S(name) });
    tagIndex.set(name, i);
  }
  return i;
};
tagIdx('minecraft:mineshaft_blocking');
const structures = allIds.map((id, i) => {
  const tag = structureTag(id);
  const tIdx = typeIndex.has(id) ? typeIndex.get(id) : -1;
  const kind = tIdx >= 0 ? -1 : KIND_IDS.indexOf(simpleKind(id));
  if (tIdx < 0 && kind < 0) throw new Error('structure table: unknown kind for ' + id);
  return {
    allIndex: i,
    id,
    idStr: S(id),
    bareStr: S(String(id).replace(/^minecraft:/, '')),
    tag,
    tagIdx: tagIdx(tag),
    typeIdx: tIdx,
    kind,
  };
});
// Piece type words for serialized mineshaft pieces.
for (const p of ['room', 'corridor', 'crossing', 'stairs']) S(p);
const tags = tagDefs.map((t) => ({ ...t, members: tagMembers(t.name) }));

// ---- sets ----------------------------------------------------------------
const REDUCTION = { default: 0, legacy_type_1: 1, legacy_type_2: 2, legacy_type_3: 3 };
const entries = [];
const setRecords = SETS.map((set, si) => {
  const entryOff = entries.length;
  for (const e of set.entries) {
    const all = allIds.indexOf(e.structure);
    if (all < 0) throw new Error('structure table: entry not in ALL_STRUCTURE_IDS: ' + e.structure);
    entries.push([all | 0, (e.weight ?? 1) | 0]);
  }
  const red = REDUCTION[set.reduction || 'default'];
  if (red === undefined) throw new Error('structure table: bad reduction ' + set.reduction);
  let exclCount = -1, exclOther = -1;
  if (set.exclusionZone) {
    exclCount = set.exclusionZone.chunkCount | 0;
    exclOther = SETS.findIndex((s) => s.name === set.exclusionZone.otherSet);
    if (exclOther < 0) throw new Error('structure table: bad exclusion other set');
  }
  const bits = new DataView(new ArrayBuffer(8));
  bits.setFloat64(0, +set.frequency, true);
  const lo = bits.getUint32(0, true) | 0;
  const hi = bits.getUint32(4, true) | 0;
  return [
    S(set.name), set.spacing | 0, set.separation | 0, set.salt | 0,
    set.spread === 'triangular' ? 1 : 0, red, exclCount, exclOther,
    entryOff, set.entries.length, lo, hi,
  ];
});
void setRecords;

// ---- structures3 named states and piece names -----------------------------
// The trial chamber and abandoned camp JS helpers export NAMED_STATES
// (key -> [blockName, props|null]) and PIECE_NAMES. The table stores each key
// in the string table and its flattened 26.3 state id in an appended section.
const trialHelper = await import('../app/js/local/vanilla26/trial_chambers263.js');
const campHelper = await import('../app/js/local/vanilla26/abandoned_camp263.js');
const namedDefs = new Map();
const pieceNames = new Set();
for (const mod of [trialHelper, campHelper]) {
  const ns = mod && mod.NAMED_STATES ? mod.NAMED_STATES : {};
  for (const [key, def] of Object.entries(ns)) {
    const [name, props] = Array.isArray(def) ? def : [def, null];
    if (typeof name !== 'string' || !name) {
      throw new Error('structure table: bad named state definition for ' + key);
    }
    if (namedDefs.has(key)) {
      const prev = namedDefs.get(key);
      if (prev[0] !== name || JSON.stringify(prev[1] || null) !== JSON.stringify(props || null)) {
        throw new Error('structure table: conflicting named state ' + key);
      }
      continue;
    }
    namedDefs.set(key, [name, props || null]);
  }
  for (const p of (mod && mod.PIECE_NAMES) || []) pieceNames.add(String(p));
}
const named = [];
for (const [key, [name, props]] of namedDefs) {
  let st;
  try {
    st = props ? stateWith263(name, props) : defaultState263(name);
  } catch (e) {
    throw new Error('structure table: bad state for named ' + key + ' (' + name + '): ' + e.message);
  }
  if (typeof st !== 'number' || !Number.isFinite(st)) {
    throw new Error('structure table: bad state for named ' + key + ' (' + name + ')');
  }
  named.push([S(key), st | 0]);
}
for (const p of pieceNames) S(p);
if (named.length > 1024) throw new Error('structure table: too many named states ' + named.length);

// ---- orientation table ---------------------------------------------------
const ORIENT = [null, 'NORTH', 'SOUTH', 'WEST', 'EAST'];
// Only states the structure pass can place need orientation variants (other
// blocks have enum properties orientState263 does not handle).
const orientedStates = [...new Set([...scalars, ...typeRecords.flatMap((t) => [t[1], t[2], t[3]]), ...named.map((n) => n[1])])].sort((a, b) => a - b);
const orientRows = orientedStates.map((s) => {
  const row = new Uint16Array(5);
  row[0] = s & 0xffff;
  for (let o = 1; o < 5; o++) row[o] = orientState263(s, ORIENT[o]) & 0xffff;
  return { state: s, row };
});

// ---- encode --------------------------------------------------------------
const chunks = [];
const u32 = (v) => { const b = Buffer.alloc(4); b.writeUInt32LE(v >>> 0); chunks.push(b); };
const i32 = (v) => { const b = Buffer.alloc(4); b.writeInt32LE(v | 0); chunks.push(b); };
const u16 = (v) => { const b = Buffer.alloc(2); b.writeUInt16LE(v & 0xffff); chunks.push(b); };

chunks.push(Buffer.from('S263', 'ascii'));
u32(1);
u32(scalars.length);
for (const v of scalars) i32(v);
u32(typeRecords.length);
for (const t of typeRecords) for (const v of t) i32(v);
u32(strings.length);
for (const s of strings) { const b = Buffer.from(s, 'utf8'); u32(b.length); chunks.push(b); }
u32(orientRows.length);
for (const { state, row } of orientRows) { i32(state); for (let i = 0; i < 5; i++) u16(row[i]); }
u32(tags.length);
for (const t of tags) {
  i32(t.str);
  i32(t.members.length);
  for (const id of t.members) i32(id);
}
u32(structures.length);
for (const s of structures) {
  i32(s.idStr); i32(s.bareStr); i32(s.tagIdx); i32(s.typeIdx); i32(s.kind);
}
u32(setRecords.length);
for (const r of setRecords) for (const v of r) i32(v);
u32(entries.length);
for (const [all, w] of entries) { i32(all); i32(w); }
u32(named.length);
for (const [nameStr, state] of named) { i32(nameStr); i32(state); }

const bin = Buffer.concat(chunks);
const outPath = path.join(ROOT, 'app/data/mc263-structures.bin');
fs.writeFileSync(outPath, bin);

gen.structuresTablesB64 = bin.toString('base64');
fs.writeFileSync(path.join(ROOT, 'app/data/gen263.json'), JSON.stringify(gen));
console.log(`structure tables: ${bin.length} bytes, ${strings.length} strings, ` +
  `${orientRows.length} oriented states, ${tags.length} tags, ${structures.length} structures ` +
  `(${SETS.length} sets, ${entries.length} entries), ${scalars.length} scalar states, ` +
  `${named.length} named states, ${pieceNames.size} piece names`);
