// tests/test-beardifier-structures263.mjs — item 11 family gate.
// Run: node tests/test-beardifier-structures263.mjs
//
// One real structure per family is checked before and after terrain:
//   * the real start/template pieces exist for the structure;
//   * templatePass.beardifierNear() exports the right rigid pieces and the
//     right 26.3 TerrainAdjustment (beard_thin, beard_box, bury, encapsulate)
//     or none for unadapted families;
//   * the Beardifier field at a fixed column under a piece has the vanilla
//     sign (positive below beard_thin/beard_box/bury/encapsulate; negative
//     above beard_thin/beard_box; bury/encapsulate are non-negative and have
//     no post-pass shell/fill);
//   * raw terrain generated with structures (Beardifier in the density stage)
//     differs from base terrain around adapted pieces and lies inside the
//     affected box, while unadapted families leave terrain byte-identical;
//   * the decorated chunk still paints the item 10 structure (palette blocks
//     present for template families and the procedural ocean monument).
//
// Families covered (seed 42):
//   jigsaw s26 : village_plains (beard_thin), trial_chambers (encapsulate),
//                pillager_outpost (beard_thin),
//                abandoned_camp_old_growth_birch_forest (beard_thin)
//   jigsaw s2  : ancient_city (beard_box), trail_ruins (bury),
//                stronghold (bury, Rust structures2 geometry)
//   non-jigsaw : shipwreck, ocean_ruin_cold, ruined_portal, igloo (all none),
//                woodland_mansion (s2, none)
//   procedural : ocean_monument (none)
//   dim 1 / 2  : nether_fossil (dim 1, beard_thin), bastion_remnant (dim 1,
//                none), end_city (dim 2, none). 26.3 Nether/End final_density
//                both end in a `beardifier` node, so nether_fossil is also
//                checked against live Nether terrain (before/after).
import fs from 'node:fs';

const root = process.cwd() + '/';
globalThis.__MCRS_WASM_BYTES__ = new Uint8Array(fs.readFileSync(root + 'app/mcrs/pkg/mcjs_core.wasm'));
const { loadMcrs } = await import(root + 'app/mcrs/loader.js');
await loadMcrs();
const { createGenerator263Adapter, buildStateTable } = await import(root + 'app/js/local/gen263.js');
const T = await import(root + 'app/js/local/vanilla26/template263.js');
const S = await import(root + 'app/js/local/vanilla26/structures263.js');
const P = await import(root + 'app/js/local/vanilla26/templates-pass263.js');
const B = await import(root + 'app/js/local/vanilla26/beardifier263.js');
const shared = await import(root + 'app/js/modules/shared.js');
const { blockForState, initBlocks263, initBiomes263 } = shared;
const { createNether263Generator } = await import(root + 'app/js/local/vanilla26/nether-end-wasm263.js');

const load = (p) => JSON.parse(fs.readFileSync(root + p, 'utf8'));
const data = load('app/data/gen263.json');
const blocks263 = load('app/data/mc263-blocks.json');
const biomes263 = load('app/data/mc263-biomes.json');
const blocks18 = load('app/data/blocks.json');
const biomes18 = load('app/data/biomes.json');
const s2Tables = new Uint8Array(fs.readFileSync(root + 'app/data/mc263-structures2.bin'));
initBlocks263(blocks263);
initBiomes263(biomes263);
T.tryLoadDefaultPackNode();

const biomeTags = new Map(Object.entries(data.biomeTags).map(([k, v]) => [k, new Set(v)]));
const stripNs = (s) => String(s ?? '').replace(/^minecraft:/, '');
const bare = stripNs;

let checks = 0, fails = 0;
const t0 = Date.now();
const ok = (cond, msg) => {
  checks++;
  if (cond) console.log('PASS ' + msg);
  else { console.error('FAIL ' + msg); fails++; }
  return !!cond;
};

const OPTS = { seed: '42', data, blocks263, biomes263, blocks18, biomes18, structure2Tables: s2Tables };
const adapter = createGenerator263Adapter(OPTS);
const raw = adapter._raw();
const noStruct = createGenerator263Adapter({ ...OPTS, structures: false })._raw();
const tp = raw.templatePass;

// ---- helpers --------------------------------------------------------------

const FILLABLE = new Set(['air', 'cave_air', 'void_air', 'water', 'lava']);
const COMMON = new Set([
  'air', 'cave_air', 'void_air', 'stone', 'granite', 'diorite', 'andesite', 'deepslate',
  'tuff', 'dirt', 'coarse_dirt', 'grass_block', 'gravel', 'sand', 'red_sand', 'sandstone',
  'water', 'lava', 'ice', 'snow', 'snow_block', 'packed_ice', 'clay', 'netherrack', 'basalt',
  'blackstone', 'soul_sand', 'soul_soil', 'end_stone', 'bedrock', 'moss_block', 'calcite',
  'dripstone_block', 'mud', 'rooted_dirt',
]);
const stateName = (state) => bare(blockForState(state | 0)?.name || '');
const isFillable = (state) => FILLABLE.has(stateName(state));

function paletteCounts(ch) {
  const m = new Map();
  const secs = ch.sections263 || ch.sections || [];
  for (let s = 0; s < secs.length; s++) {
    const arr = secs[s];
    if (!arr) continue;
    for (let i = 0; i < arr.length; i++) {
      const nm = bare(blockForState(arr[i] | 0)?.name);
      if (nm) m.set(nm, (m.get(nm) || 0) + 1);
    }
  }
  return m;
}

function pieceBox(p) {
  const b = p && (p.boundingBox || p.box);
  if (!b) return null;
  return Array.isArray(b) ? b.map((v) => v | 0) : [b.minX | 0, b.minY | 0, b.minZ | 0, b.maxX | 0, b.maxY | 0, b.maxZ | 0];
}
function boxInChunk(b, cx, cz) {
  return !!b && b[3] >= cx * 16 && b[0] <= cx * 16 + 15 && b[5] >= cz * 16 && b[2] <= cz * 16 + 15;
}
function templateNames(p) {
  const out = new Set();
  const ids = [];
  if (p && p.templateId) ids.push(p.templateId);
  for (const c of (p && Array.isArray(p.components) ? p.components : [])) if (c && c.templateId) ids.push(c.templateId);
  for (const id of ids) {
    let t = null;
    try { t = T.getTemplate(id); } catch { t = null; }
    for (const bl of (t && t.blocks) || []) {
      const nm = bare(bl.name);
      if (nm && !COMMON.has(nm)) out.add(nm);
    }
  }
  return out;
}
function entryNames(entry, cx, cz, onlyChunk = true) {
  const out = new Set();
  for (const p of (entry && entry.pieces) || []) {
    const b = pieceBox(p);
    if (onlyChunk && b && !boxInChunk(b, cx, cz)) continue;
    for (const n of templateNames(p)) out.add(n);
  }
  return out;
}
function paletteHit(names, counts) {
  const hit = [];
  for (const n of names) if ((counts.get(n) || 0) > 0) hit.push(n);
  return hit;
}

function compareTerrain(before, after, cx, cz, affectedBox) {
  let diffs = 0, fills = 0, carves = 0, other = 0, outside = 0;
  const n = Math.min(before.blocks.length, after.blocks.length);
  for (let i = 0; i < n; i++) {
    const a = before.blocks[i] | 0, b = after.blocks[i] | 0;
    if (a === b) continue;
    diffs++;
    const fa = isFillable(a), fb = isFillable(b);
    if (fa && !fb) fills++;
    else if (!fa && fb) carves++;
    else other++;
    if (affectedBox) {
      const lx = i & 15, lz = (i >> 4) & 15, y = (i >> 8) + before.minY;
      const wx = cx * 16 + lx, wz = cz * 16 + lz;
      if (wx < affectedBox[0] || wx > affectedBox[3] || y < affectedBox[1] ||
          y > affectedBox[4] || wz < affectedBox[2] || wz > affectedBox[5]) outside++;
    } else {
      outside++;
    }
  }
  return { diffs, fills, carves, other, outside };
}

// ---- Overworld families: one real structure per family --------------------

const OW_CASES = [
  { family: 'jigsaw village (s26)', kind: 's26', sid: 'minecraft:village_plains', cx: 41, cz: -19, adapt: 'beard_thin' },
  { family: 'jigsaw trial chambers (s26)', kind: 's26', sid: 'minecraft:trial_chambers', cx: 19, cz: -15, adapt: 'encapsulate' },
  { family: 'jigsaw pillager outpost (s26)', kind: 's26', sid: 'minecraft:pillager_outpost', cx: 86, cz: -46, adapt: 'beard_thin' },
  { family: 'jigsaw abandoned camp (s26)', kind: 's26', sid: 'minecraft:abandoned_camp_old_growth_birch_forest', cx: -70, cz: 25, adapt: 'beard_thin' },
  { family: 'jigsaw ancient city (s2)', kind: 's2', sid: 'minecraft:ancient_city', cx: 51, cz: -47, adapt: 'beard_box' },
  { family: 'jigsaw trail ruins (s2)', kind: 's2', sid: 'minecraft:trail_ruins', cx: 2, cz: -34, adapt: 'bury' },
  { family: 'jigsaw stronghold (s2)', kind: 's2', sid: 'minecraft:stronghold', cx: -26, cz: -142, adapt: 'bury', proceduralStart: true },
  { family: 'non-jigsaw shipwreck', kind: 's26', sid: 'minecraft:shipwreck', cx: -59, cz: -294, adapt: null },
  { family: 'non-jigsaw ocean ruin', kind: 's26', sid: 'minecraft:ocean_ruin_cold', cx: 3, cz: 10, adapt: null },
  { family: 'non-jigsaw ruined portal', kind: 's26', sid: 'minecraft:ruined_portal', cx: 8, cz: 61, adapt: null },
  { family: 'non-jigsaw igloo', kind: 's26', sid: 'minecraft:igloo', cx: 208, cz: -305, adapt: null },
  { family: 'S2 woodland mansion', kind: 's2', sid: 'minecraft:mansion', cx: 670, cz: -387, adapt: null },
  { family: 'procedural ocean monument', kind: 'proc', sid: 'minecraft:monument', cx: -51, cz: -364, adapt: null },
];

for (const c of OW_CASES) {
  const tag = `${c.family} [${c.sid} @ ${c.cx},${c.cz}]`;
  const ch = adapter.genChunkNative(c.cx, c.cz);
  const entry = c.kind === 'proc' || c.proceduralStart ? null : tp.debugEntry(c.kind, c.sid, c.cx, c.cz);
  const near = tp.beardifierNear(c.cx, c.cz, 0);
  const own = (near.rigids || []).filter((r) => bare(r.structureId) === bare(c.sid));
  const counts = paletteCounts(ch);

  // 1. real start + template pieces + painted structure blocks (item 10).
  if (c.kind === 'proc') {
    const start = ch.structures && ch.structures.starts && ch.structures.starts[c.sid];
    ok(!!start, `${tag}: procedural start exists`);
    const hit = ['prismarine_bricks', 'dark_prismarine', 'sea_lantern', 'prismarine']
      .filter((n) => (counts.get(n) || 0) > 0);
    ok(hit.length > 0, `${tag}: painted monument palette present (${hit.join('+') || 'none'})`);
  } else if (c.proceduralStart) {
    const s2 = raw.structures2Chunk ? raw.structures2Chunk(c.cx, c.cz) : null;
    ok(!!s2 && s2.placed > 0 && s2.blocks > 0, `${tag}: Rust structures2 placed the stronghold (${JSON.stringify(s2)})`);
    ok((counts.get('stone_bricks') || 0) > 0 && (counts.get('mossy_stone_bricks') || 0) > 0 && (counts.get('iron_bars') || 0) > 0,
      `${tag}: stronghold palette present (stone_bricks ${counts.get('stone_bricks') || 0}, mossy ${counts.get('mossy_stone_bricks') || 0}, iron_bars ${counts.get('iron_bars') || 0})`);
  } else {
    ok(!!entry && entry.pieces.length > 0, `${tag}: template pieces assembled (${entry ? entry.pieces.length : 0})`);
    const start = ch.structures && ch.structures.starts && ch.structures.starts[c.sid];
    ok(!!start, `${tag}: start recorded on the decorated chunk`);
    let hit = paletteHit(entryNames(entry, c.cx, c.cz, true), counts);
    if (!hit.length && entry) {
      // Some start chunks hold only an air/base-plate piece (pillager outpost):
      // try the other piece chunks of the same start until the painted palette
      // shows up.
      for (const p of entry.pieces) {
        const b = pieceBox(p);
        if (!b) continue;
        const pcx = Math.floor((b[0] + b[3]) / 2) >> 4;
        const pcz = Math.floor((b[2] + b[5]) / 2) >> 4;
        if (pcx === c.cx && pcz === c.cz) continue;
        const names = templateNames(p);
        if (!names.size) continue;
        const c2 = paletteCounts(adapter.genChunkNative(pcx, pcz));
        hit = paletteHit(names, c2);
        if (hit.length) break;
      }
    }
    ok(hit.length > 0, `${tag}: painted template blocks present (${hit.slice(0, 4).join('+') || 'none'})`);
  }
  if (c.kind !== 'proc' && !c.proceduralStart) {
    const adapt = entry && entry.adaptation ? bare(entry.adaptation) : null;
    ok(adapt === c.adapt, `${tag}: template entry adaptation is ${c.adapt} (got ${adapt})`);
  }

  // 2. Beardifier inputs and field shape.
  if (c.adapt) {
    ok(own.length > 0, `${tag}: beardifierNear exports ${own.length} ${c.adapt} rigid pieces`);
    ok(own.every((r) => r.terrainAdjustment === c.adapt && Array.isArray(r.box) && r.box.length === 6 &&
      Number.isFinite(r.groundLevelDelta)),
      `${tag}: every rigid piece carries box, ${c.adapt} and groundLevelDelta`);
    if (own.length) {
      const r0 = own[0];
      const b = r0.box;
      const px = (b[0] + b[3]) >> 1;
      const pz = (b[2] + b[5]) >> 1;
      const gy = b[1] + (r0.groundLevelDelta | 0);
      const self = [r0];
      if (c.adapt === 'beard_thin' || c.adapt === 'beard_box') {
        const below = B.sampleBeardifier(self, [], px, gy - 2, pz);
        const yAbove = c.adapt === 'beard_thin' ? gy + 1 : (gy + 1 <= b[4] ? gy + 1 : b[4] + 1);
        const above = B.sampleBeardifier(self, [], px, yAbove, pz);
        ok(below > 0, `${tag}: ${c.adapt} field is positive below ground at (${px},${gy - 2},${pz}) = ${below.toFixed(4)}`);
        ok(above < 0, `${tag}: ${c.adapt} field is negative above ground at (${px},${yAbove},${pz}) = ${above.toFixed(4)}`);
      } else {
        // bury and encapsulate are non-negative density fields (bury radius 6
        // scaled by dy/2, encapsulate radius 6 scaled by 1/2 around the box).
        const yIn = Math.max(b[1], Math.min(b[4], gy));
        const atBox = B.sampleBeardifier(self, [], px, c.adapt === 'bury' ? gy : yIn, pz);
        ok(atBox > 0.5, `${tag}: ${c.adapt} field is strong at the piece (${atBox.toFixed(4)})`);
        let neg = 0;
        for (const dx of [-7, -3, 0, 3, 7]) for (const dz of [-7, -3, 0, 3, 7]) for (const dy of [-8, -3, 0, 3, 8]) {
          if (B.sampleBeardifier(self, [], px + dx, gy + dy, pz + dz) < -1e-6) neg++;
        }
        ok(neg === 0, `${tag}: ${c.adapt} field is never negative around the piece (${neg} negative samples)`);
        if (c.adapt === 'bury') {
          // dx is measured from the piece box edge, not from its centre.
          ok(B.sampleBeardifier(self, [], b[3] + 6, gy, pz) === 0, `${tag}: bury field ends at distance 6 from the box`);
        }
      }
    }
  } else {
    ok(own.length === 0, `${tag}: unadapted structure exports no rigid pieces`);
  }

  // 3. terrain before (structures off = no Beardifier) vs after (density stage).
  const before = noStruct.generateChunk(c.cx, c.cz);
  const after = raw.generateChunk(c.cx, c.cz);
  const affectedBox = (near.rigids.length || near.junctions.length)
    ? B.createBeardifier263(near.rigids, near.junctions).affectedBox : null;
  const d = compareTerrain(before, after, c.cx, c.cz, affectedBox);
  if (c.adapt) {
    ok(d.diffs > 0, `${tag}: terrain with Beardifier differs from base terrain (${d.diffs} blocks: fills ${d.fills}, carves ${d.carves})`);
    ok(d.outside === 0, `${tag}: all terrain differences lie inside the affected box (${d.outside} outside)`);
    if (c.adapt === 'bury' || c.adapt === 'encapsulate') {
      ok(d.carves === 0 && d.fills > 0, `${tag}: ${c.adapt} only adds density (fills ${d.fills}, carves ${d.carves}; no post-pass shell)`);
    } else if (c.adapt === 'beard_thin') {
      ok(d.fills > 0, `${tag}: beard_thin fills terrain below pieces (fills ${d.fills})`);
    } else if (c.adapt === 'beard_box') {
      ok(d.carves > 0, `${tag}: beard_box carves the box volume (carves ${d.carves})`);
    }
  } else {
    ok(near.rigids.length === 0 && near.junctions.length === 0,
      `${tag}: no adapted structure overlaps this chunk (rigids ${near.rigids.length}, junctions ${near.junctions.length})`);
    ok(d.diffs === 0, `${tag}: unadapted terrain is byte-identical before/after (${d.diffs} diffs)`);
  }
}

// ---- dim 1 / 2 families (synthetic template passes on the real dims) ------

{
  const dimCases = [
    { dim: 1, sid: 'minecraft:nether_fossil', set: 'nether_fossils', cx: 28, cz: -108, adapt: 'beard_thin', surfaceY: 64 },
    { dim: 1, sid: 'minecraft:bastion_remnant', set: 'nether_complexes', cx: -10, cz: -102, adapt: null, surfaceY: 64 },
    { dim: 2, sid: 'minecraft:end_city', set: 'end_cities', cx: -76, cz: -98, adapt: null, surfaceY: 64 },
  ];
  const nsN = load('tests/fixtures/263-data/data/minecraft/worldgen/noise_settings/nether.json');
  const nsE = load('tests/fixtures/263-data/data/minecraft/worldgen/noise_settings/end.json');
  ok(nsN.noise_router.final_density.right && bare(nsN.noise_router.final_density.right.type) === 'beardifier',
    '26.3 data: Nether final_density ends in a beardifier node');
  ok(nsE.noise_router.final_density.right && bare(nsE.noise_router.final_density.right.type) === 'beardifier',
    '26.3 data: End final_density ends in a beardifier node');

  for (const c of dimCases) {
    const biome = S.structureDefBiomes263(bare(c.sid), biomeTags).biomes[0];
    const s2Bridge = {
      ready: true,
      startsForChunk(px, pz) {
        return (px === c.cx && pz === c.cz)
          ? [{ id: c.sid, ChunkX: c.cx, ChunkZ: c.cz, BB: [c.cx * 16, c.surfaceY, c.cz * 16, c.cx * 16 + 15, c.surfaceY + 20, c.cz * 16 + 15] }]
          : [];
      },
    };
    const dimTp = P.createTemplatePass263({
      seed: '42', primaryCtx: null, s2Bridge, surfaceHeightAt: () => c.surfaceY,
      minY: -64, height: 384, dim: c.dim, biomeTags,
      biomeAtQuart: () => 'minecraft:' + biome,
      sets: [{ name: c.set, spacing: 1, separation: 0, salt: 0, triangular: false, radius: 0, ids: [c.sid] }],
    });
    const near = dimTp.beardifierNear(c.cx, c.cz, 0);
    const entry = dimTp.debugEntry('s2', c.sid, c.cx, c.cz);
    const tag = `dim ${c.dim} ${bare(c.sid)} [${c.cx},${c.cz}]`;
    ok(!!entry && entry.pieces.length > 0, `${tag}: pieces assemble (${entry ? entry.pieces.length : 0}, biome ${biome})`);
    if (c.adapt) {
      ok(near.rigids.length > 0 && near.rigids.every((r) => r.terrainAdjustment === c.adapt),
        `${tag}: beardifierNear exports ${near.rigids.length} ${c.adapt} rigid pieces`);
      if (near.rigids.length) {
        const b = near.rigids[0].box;
        const px = (b[0] + b[3]) >> 1, pz = (b[2] + b[5]) >> 1;
        const gy = b[1] + (near.rigids[0].groundLevelDelta | 0);
        const below = B.sampleBeardifier([near.rigids[0]], [], px, gy - 2, pz);
        const above = B.sampleBeardifier([near.rigids[0]], [], px, gy + 1, pz);
        ok(below > 0 && above < 0, `${tag}: ${c.adapt} field signs below/above ground (${below.toFixed(4)} / ${above.toFixed(4)})`);
      }
    } else {
      ok(near.rigids.length === 0 && near.junctions.length === 0,
        `${tag}: unadapted structure exports no Beardifier pieces (rigids ${near.rigids.length}, junctions ${near.junctions.length})`);
    }
  }
}

// ---- live Nether: nether_fossil (beard_thin) affects Nether terrain -------

{
  const stateTable = buildStateTable(blocks263, blocks18).table;
  const mkNether = (structures) => createNether263Generator({
    seed: '42', data, stateTable, structures,
    structures2: structures ? { tables: s2Tables, stateTable, biomes263 } : undefined,
    biomes263,
  });
  const ng = mkNether(true);
  const ngNo = mkNether(false);
  ok(ng.ready && ngNo.ready, 'Nether generators ready (structures on/off)');
  const cx = 10, cz = -14;
  const a = ng.genChunk(cx, cz);
  const b = ngNo.genChunk(cx, cz);
  const st = a.structures && a.structures.starts && a.structures.starts['minecraft:nether_fossil'];
  ok(!!st && (st.pieces || []).length > 0, 'live Nether: nether_fossil start exists at seed 42 (10,-14)');
  const boxes = [];
  for (const p of (st && st.pieces) || []) {
    const bb = p.BB || p.boundingBox;
    if (bb && bb.length >= 6) boxes.push(bb.map((v) => v | 0));
  }
  const inBoxes = (x, y, z) => boxes.some((q) => x >= q[0] && x <= q[3] && y >= q[1] && y <= q[4] && z >= q[2] && z <= q[5]);
  let diffs = 0, fills = 0, carves = 0;
  for (let y = 0; y < 128; y++) {
    const sec = (y + 64) >> 4;
    const sa = a.sections263[sec], sb = b.sections263[sec];
    for (let z = 0; z < 16; z++) for (let x = 0; x < 16; x++) {
      const idx = (((y + 64) & 15) << 8) | (z << 4) | x;
      const va = sa ? sa[idx] | 0 : 0, vb = sb ? sb[idx] | 0 : 0;
      if (va === vb) continue;
      const wx = cx * 16 + x, wz = cz * 16 + z;
      if (inBoxes(wx, y, wz)) continue; // template blocks painted after terrain
      diffs++;
      const fa = isFillable(va), fb = isFillable(vb);
      if (!fa && fb) fills++;
      else if (fa && !fb) carves++;
    }
  }
  ok(diffs > 0, `live Nether: nether_fossil beard_thin changes Nether terrain outside the fossil box (${diffs} diffs: fills ${fills}, carves ${carves})`);
  ok(fills > 0, `live Nether: nether_fossil beard_thin fills Nether terrain below the fossil (fills ${fills})`);
}

const ms = Date.now() - t0;
console.log(`\nbeardifier structures 263: ${checks} checks, ${fails ? fails + ' failed' : 'all passed'} in ${(ms / 1000).toFixed(1)}s`);
process.exit(fails ? 1 : 0);
