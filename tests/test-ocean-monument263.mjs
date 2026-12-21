// tests/test-ocean-monument263.mjs — item 13 part 1 gate.
// Run: node tests/test-ocean-monument263.mjs
//
// Covers the real 26.3 OceanMonumentPieces port:
//   1. room graph/RNG, piece fitter set, all 12 piece types and all four
//      orientations (west/north = chunkMin - 29, y39..61, OMB top piece);
//   2. real post-process blocks at the seed-42 monument: footprint, core gold
//      placement, wet sponge clusters (no dry-sponge shell), foundation
//      columns, no chests and three exact elder guardian spawns;
//   3. Rust structures facade and JS structure path paint identical blocks,
//      starts and structure entities (both use the one exact generator);
//   4. the old deterministic shell painter stays in structures263.js only as
//      the fallback branch;
//   5. OceanMonumentStructure biome gates: the 29-block
//      required_ocean_monument_surrounding cube (3D quart bounds), center
//      biome at getFirstOccupiedHeight - 1, and real seed-42 candidate
//      acceptance/rejection through the structure context.
import fs from 'node:fs';

const root = process.cwd() + '/';
const load = (p) => JSON.parse(fs.readFileSync(root + p, 'utf8'));
globalThis.__MCRS_WASM_BYTES__ = new Uint8Array(fs.readFileSync(root + 'app/mcrs/pkg/mcjs_core.wasm'));
const { loadMcrs } = await import(root + 'app/mcrs/loader.js');
await loadMcrs();

const { initBlocks } = await import(root + 'app/js/world/blocks.js');
const { initItemDefaults263 } = await import(root + 'app/js/world/itemDefaults263.js');
const { initIds263 } = await import(root + 'app/js/world/ids263.js');
const { initBlocks263, blockForState } = await import(root + 'app/js/world/blocks263.js');
const { initBiomes263 } = await import(root + 'app/js/world/biomes263.js');
const T = await import(root + 'app/js/local/vanilla26/template263.js');
const { createGenerator263Adapter } = await import(root + 'app/js/local/gen263.js');

const blocks18 = load('app/data/blocks.json');
const items18 = load('app/data/items.json');
const blocks263 = load('app/data/mc263-blocks.json');
const biomes263 = load('app/data/mc263-biomes.json');
const biomes18 = load('app/data/biomes.json');
const items263 = load('app/data/mc263-items.json');
const entities263 = load('app/data/mc263-entities.json');
const data = load('app/data/gen263.json');
const convert = new Uint8Array(fs.readFileSync(root + 'app/data/mc263-convert.bin'));
const s2Tables = new Uint8Array(fs.readFileSync(root + 'app/data/mc263-structures2.bin'));

initItemDefaults263(load('app/data/mc263-item-defaults.json'));
initIds263({ blocks263, items263, entities263, blocks18, items18, convertTables: convert });
initBlocks263(blocks263);
initBiomes263(biomes263);
initBlocks(blocks18, load('app/data/blockCollisionShapes.json'));
T.tryLoadDefaultPackNode();

const { StructureRandom, createStructureContext263 } = await import(root + 'app/js/local/vanilla26/structures263.js');
const { WorldgenRandom263 } = await import(root + 'app/js/local/vanilla26/random.js');
const {
  createOceanMonumentStart263, RoomDefinition, OCEAN_MONUMENT_PIECE_IDS,
  oceanMonumentSurroundingCheck263, OCEAN_MONUMENT_BIOME_RANGE_CHECK,
  REQUIRED_OCEAN_MONUMENT_SURROUNDING_TAG,
} = await import(root + 'app/js/local/vanilla26/ocean-monument263.js');

let passed = 0, failed = 0;
const fails = [];
function ok(cond, name, detail = '') {
  if (cond) { passed++; return true; }
  failed++;
  fails.push(name + (detail ? ': ' + detail : ''));
  console.error('FAIL ' + name + (detail ? ': ' + detail : ''));
  return false;
}
const nameOf = (st) => { const b = blockForState(st); return b ? b.name : ''; };
const makeStart = (seed, cx, cz, forcedOrientation = null) => {
  const base = new StructureRandom(0);
  base.setLargeFeatureSeed(seed, cx, cz);
  let first = true;
  const rng = forcedOrientation === null ? base : {
    nextInt(n) {
      if (first && n === 4) { first = false; return forcedOrientation; }
      first = false;
      return base.nextInt(n);
    },
  };
  return createOceanMonumentStart263({ rng, cx, cz, seaLevel: 63 });
};

const MCX = -51, MCZ = -364;

// ---------------------------------------------------------------------------
// 1. room graph / pieces / all orientations
// ---------------------------------------------------------------------------
{
  const HORIZ = ['NORTH', 'EAST', 'SOUTH', 'WEST'];
  for (let oi = 0; oi < 4; oi++) {
    const st = makeStart(42n, MCX, MCZ, oi);
    const b = st.pieces[0];
    ok(b.pieceType === 'minecraft:omb', `orientation ${oi}: top piece is the real OMB building`);
    ok(b.orientation === HORIZ[oi], `orientation ${oi}: Plane.HORIZONTAL order is N/E/S/W`, b.orientation);
    ok(b.boundingBox.minX === -845 && b.boundingBox.maxX === -788
      && b.boundingBox.minY === 39 && b.boundingBox.maxY === 61
      && b.boundingBox.minZ === -5853 && b.boundingBox.maxZ === -5796,
      `orientation ${oi}: building box is chunkMin-29 .. +28 at y39..61`);
    // StructurePiece.getWorldPos orientation mapping.
    const p = b.getWorldPos(10, 0, 20);
    const want = oi === 0 ? { x: -835, y: 39, z: -5816 }
      : oi === 1 ? { x: -825, y: 39, z: -5843 }
        : oi === 2 ? { x: -835, y: 39, z: -5833 }
          : { x: -808, y: 39, z: -5843 };
    ok(p.x === want.x && p.y === want.y && p.z === want.z,
      `orientation ${oi}: local -> world corner mapping matches StructurePiece`, JSON.stringify(p));
    ok(b.childPieces.length > 20 && b.childPieces.every((c) => c.orientation === HORIZ[oi]),
      `orientation ${oi}: every child piece inherits the building orientation`);
    ok(b.childPieces.every((c) => c.boundingBox.minX >= -845 && c.boundingBox.maxX <= -788
      && c.boundingBox.minZ >= -5853 && c.boundingBox.maxZ <= -5796
      && c.boundingBox.minY >= 39 && c.boundingBox.maxY <= 61),
      `orientation ${oi}: every child piece box lies inside the 58x23x58 building box`);
  }

  const rng = new StructureRandom(0);
  rng.setLargeFeatureSeed(42n, MCX, MCZ);
  const st = createOceanMonumentStart263({ rng, cx: MCX, cz: MCZ, seaLevel: 63 });
  const b = st.pieces[0];
  ok(st.pieces.length === 1 && st.structure === 'minecraft:monument' && st.chunkX === MCX && st.chunkZ === MCZ,
    'monument start has one OMB child like OceanMonumentStructure.generatePieces');
  ok(b.orientation === 'NORTH' && b.childPieces.length === 31,
    'seed-42 monument has 31 child pieces and NORTH orientation', `${b.orientation}/${b.childPieces.length}`);
  const types = b.childPieces.map((c) => c.pieceType);
  ok(types[0] === 'minecraft:omentry' && types[1] === 'minecraft:omcr',
    'entry room and core room are the first two children in vanilla order');
  ok(types[types.length - 3] === 'minecraft:omwr' && types[types.length - 2] === 'minecraft:omwr'
    && types[types.length - 1] === 'minecraft:ompenthouse',
    'left wing, right wing and penthouse are the last three children');
  ok(types.filter((t) => t === 'minecraft:omentry').length === 1
    && types.filter((t) => t === 'minecraft:omcr').length === 1
    && types.filter((t) => t === 'minecraft:omwr').length === 2
    && types.filter((t) => t === 'minecraft:ompenthouse').length === 1,
    'seed-42 piece counts: 1 entry, 1 core, 2 wings, 1 penthouse');
  const core = b.childPieces[1];
  ok(core.boundingBox.minX === -828 && core.boundingBox.maxX === -813
    && core.boundingBox.minY === 39 && core.boundingBox.maxY === 46
    && core.boundingBox.minZ === -5849 && core.boundingBox.maxZ === -5834,
    'core room box matches its 2x2x2 room-grid coordinates');
  const wings = b.childPieces.slice(-3, -1);
  ok(JSON.stringify(wings.map((w) => [w.boundingBox.minX, w.boundingBox.minY, w.boundingBox.minZ, w.boundingBox.maxX, w.boundingBox.maxY, w.boundingBox.maxZ]))
    === JSON.stringify([[-844, 40, -5817, -822, 47, -5797], [-811, 40, -5817, -789, 47, -5797]]),
    'wing room boxes match getWorldPos(1,1,1..23,8,21) and (34..56)');
  const pent = b.childPieces[b.childPieces.length - 1];
  ok(JSON.stringify([pent.boundingBox.minX, pent.boundingBox.minY, pent.boundingBox.minZ, pent.boundingBox.maxX, pent.boundingBox.maxY, pent.boundingBox.maxZ])
    === JSON.stringify([-823, 52, -5831, -810, 56, -5818]),
    'penthouse box matches getWorldPos(22,13,22..35,17,35)');
  ok(pent.mainDesign === undefined && wings[0].mainDesign === 1 && wings[1].mainDesign === 0,
    'wing mainDesign values come from the two vanilla wing random parities');
  ok(b.sourceRoom.index === 2 && b.sourceRoom.isSource === true && b.coreRoom.index >= 10 && b.coreRoom.index <= 13,
    'source room is index 2 and the core is a random y0/z2 room (index 10..13)');
  ok(b.sourceRoom.claimed && b.coreRoom.claimed,
    'source and core rooms are claimed during graph generation');

  // Every fitter and piece type must occur over real starts; the room graph is
  // deterministic for the same seed/chunk.
  const seenTypes = new Set();
  const samplePieces = new Map();
  const orients = new Set();
  let starts = 0;
  for (const seed of [42n, 0n, 263n]) {
    for (let cx = 0; cx < 12; cx++) {
      for (let cz = 0; cz < 8; cz++) {
        const s = makeStart(seed, cx, cz);
        const bb = s.pieces[0];
        starts++;
        orients.add(bb.orientation);
        seenTypes.add(bb.pieceType);
        if (!samplePieces.has(bb.pieceType)) samplePieces.set(bb.pieceType, bb);
        for (const c of bb.childPieces) {
          seenTypes.add(c.pieceType);
          if (!samplePieces.has(c.pieceType)) samplePieces.set(c.pieceType, c);
        }
      }
    }
  }
  ok(starts === 288 && orients.size === 4, 'sample starts cover all four horizontal orientations');
  ok(OCEAN_MONUMENT_PIECE_IDS.every((id) => seenTypes.has(id)),
    'sample starts cover all 12 OceanMonumentPieces piece types (' + seenTypes.size + '/12)',
    [...OCEAN_MONUMENT_PIECE_IDS].filter((id) => !seenTypes.has(id)).join(','));
  // Execute every piece postProcess once (covers double-XY/YZ rooms that the
  // seed-42 layout does not use) against a tiny in-memory world.
  {
    const paintBB = {
      minX: -100000, minY: -64, minZ: -100000,
      maxX: 100000, maxY: 319, maxZ: 100000,
      isInside() { return true; },
    };
    const rnd = new WorldgenRandom263(0);
    rnd.setSeed(12345n);
    let allRan = true, allWrote = true;
    const bad = [];
    for (const id of OCEAN_MONUMENT_PIECE_IDS) {
      const piece = samplePieces.get(id);
      if (!piece) { allRan = false; bad.push(id + ':missing'); continue; }
      const map = new Map();
      const world = {
        minY: -64, height: 384,
        stateAt(x, y, z) { return map.get(x + ',' + y + ',' + z) || 0; },
        setState(x, y, z, st) { map.set(x + ',' + y + ',' + z, st); return true; },
      };
      try {
        piece.postProcess(world, rnd, paintBB);
        if (map.size === 0) { allWrote = false; bad.push(id + ':empty'); }
      } catch (e) {
        allRan = false;
        bad.push(id + ':' + (e && e.message));
      }
    }
    ok(allRan, 'all 12 OceanMonumentPieces postProcess methods run without error', bad.join(','));
    ok(allWrote, 'all 12 OceanMonumentPieces postProcess methods write their blocks', bad.join(','));
  }
  const again = makeStart(42n, MCX, MCZ);
  ok(JSON.stringify(again.pieces[0].childPieces.map((c) => [c.pieceType, c.boundingBox.minX, c.boundingBox.minY, c.boundingBox.minZ]))
    === JSON.stringify(b.childPieces.map((c) => [c.pieceType, c.boundingBox.minX, c.boundingBox.minY, c.boundingBox.minZ])),
    'room graph/fitters are deterministic for the same seed and chunk');

  // RoomDefinition connection/reachability semantics.
  const d0 = new RoomDefinition(0), d1 = new RoomDefinition(1);
  d0.setConnection(5, d1); // EAST
  ok(d0.connections[5] === d1 && d1.connections[4] === d0, 'setConnection wires both directions (EAST <-> WEST)');
  d0.opening[5] = true; d1.opening[4] = true; d0.isSource = true;
  ok(d1.findSource(7) === true, 'findSource reaches the marked source room');
  ok(d1.countOpenings() === 1 && new RoomDefinition(1001).isSpecial() === true && new RoomDefinition(74).isSpecial() === false,
    'openings count and special-piece index boundary are exact');
}

// ---------------------------------------------------------------------------
// 2. real painted blocks, wet sponge, gold core, elders
// ---------------------------------------------------------------------------
{
  const adapter = createGenerator263Adapter({
    seed: '42', data, blocks263, biomes263, blocks18, biomes18, structure2Tables: s2Tables,
  });
  const pal = new Set(['prismarine', 'prismarine_bricks', 'dark_prismarine', 'sea_lantern', 'gold_block', 'wet_sponge', 'sponge']);
  const counts = new Map();
  let nBlocks = 0, xmin = Infinity, xmax = -Infinity, zmin = Infinity, zmax = -Infinity, ymin = Infinity, ymax = -Infinity;
  let chests = 0;
  const entities = [];
  for (let cx = MCX - 2; cx <= MCX + 2; cx++) for (let cz = MCZ - 2; cz <= MCZ + 2; cz++) {
    const ch = adapter.genChunkNative(cx, cz);
    chests += (ch.structureChests || []).length;
    for (const e of ch.structureEntities || []) entities.push(e);
    for (let y = 20; y <= 66; y++) {
      const sec = (ch.sections263 || [])[(y + 64) >> 4];
      if (!sec) continue;
      for (let lz = 0; lz < 16; lz++) for (let lx = 0; lx < 16; lx++) {
        const st = sec[(((y + 64) & 15) << 8) | (lz << 4) | lx] | 0;
        const b = blockForState(st);
        if (!b || !pal.has(b.name)) continue;
        const x = cx * 16 + lx, z = cz * 16 + lz;
        counts.set(b.name, (counts.get(b.name) || 0) + 1);
        nBlocks++;
        if (x < xmin) xmin = x; if (x > xmax) xmax = x;
        if (z < zmin) zmin = z; if (z > zmax) zmax = z;
        if (y < ymin) ymin = y; if (y > ymax) ymax = y;
      }
    }
  }
  ok(xmin === -845 && xmax === -788 && zmin === -5853 && zmax === -5796,
    'painted monument solid footprint is the real OMB box (-845..-788, -5853..-5796)',
    `${xmin}..${xmax}/${zmin}..${zmax}`);
  ok(ymin <= 38 && ymax === 60, 'monument main box tops at y60 with fillColumnDown supports below y39', `${ymin}..${ymax}`);
  ok(nBlocks > 12000, 'monument paints a full real piece set (' + nBlocks + ' palette blocks)');
  ok((counts.get('prismarine_bricks') || 0) > 6000 && (counts.get('prismarine') || 0) > 6000
    && (counts.get('dark_prismarine') || 0) > 250 && (counts.get('sea_lantern') || 0) > 100,
    'monument has real prismarine brick, rough prismarine, dark prismarine and sea-lantern blocks',
    JSON.stringify(Object.fromEntries(counts)));
  ok((counts.get('wet_sponge') || 0) > 50 && (counts.get('sponge') || 0) === 0,
    'simple top rooms place real wet sponge clusters and no dry sponge shell',
    JSON.stringify(Object.fromEntries(counts)));
  ok((counts.get('gold_block') || 0) === 8, 'core room places exactly 8 gold blocks');
  const chunkAt = (x, y, z) => {
    const ch = adapter.genChunkNative(Math.floor(x / 16), Math.floor(z / 16));
    const sec = (ch.sections263 || [])[(y + 64) >> 4];
    return sec ? (sec[(((y + 64) & 15) << 8) | ((z & 15) << 4) | (x & 15)] | 0) : 0;
  };
  let goldCells = 0;
  for (let gx = -821; gx <= -820; gx++) for (let gy = 43; gy <= 44; gy++) for (let gz = -5842; gz <= -5841; gz++) {
    if (nameOf(chunkAt(gx, gy, gz)) === 'gold_block') goldCells++;
  }
  ok(goldCells === 8, 'gold core is the real core-room (7..8,4..5,7..8) 2x2x2 box', `${goldCells}/8`);
  ok(nameOf(chunkAt(-845, 38, -5853)) === 'prismarine_bricks'
    && nameOf(chunkAt(-845, 39, -5853)) === 'prismarine_bricks',
    'fillColumnDown pillar reaches below the y39 base under the corner pillar');
  ok(nameOf(chunkAt(-828, 39, -5849)) === 'prismarine'
    && nameOf(chunkAt(-828, 64, -5825)) === 'air',
    'core base slab and above-sea-level water box use prismarine/air correctly',
    `${nameOf(chunkAt(-828, 39, -5849))}/${nameOf(chunkAt(-828, 64, -5825))}`);
  ok(chests === 0, 'ocean monument records no chest loot (vanilla monument loot is wet sponge only)');

  // Exact elder guardian positions from the wing rooms and penthouse.
  const rng = new StructureRandom(0);
  rng.setLargeFeatureSeed(42n, MCX, MCZ);
  const building = createOceanMonumentStart263({ rng, cx: MCX, cz: MCZ, seaLevel: 63 }).pieces[0];
  const want = [];
  for (const c of building.childPieces) {
    if (c.pieceType === 'minecraft:omwr') {
      const [lx, ly, lz] = c.mainDesign === 0 ? [11, 2, 16] : [11, 5, 13];
      want.push([c.getWorldX(lx, lz) + 0.5, c.getWorldY(ly), c.getWorldZ(lx, lz) + 0.5]);
    } else if (c.pieceType === 'minecraft:ompenthouse') {
      want.push([c.getWorldX(6, 6) + 0.5, c.getWorldY(1), c.getWorldZ(6, 6) + 0.5]);
    }
  }
  want.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);
  const got = entities.map((e) => [e.x, e.y, e.z]).sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);
  ok(entities.length === 3 && got.every((g, i) => g[0] === want[i][0] && g[1] === want[i][1] && g[2] === want[i][2]),
    'three elder guardian records sit at the exact wing/penthouse spawn positions',
    `${JSON.stringify(got)} != ${JSON.stringify(want)}`);
  ok(entities.every((e) => e.nbt && e.nbt.id === 'minecraft:elder_guardian'
    && Array.isArray(e.nbt.Pos) && e.nbt.Pos.length === 3),
    'elder guardian records carry the real entity id and NBT position');
}

// ---------------------------------------------------------------------------
// 3. Rust structures facade vs JS path parity
// ---------------------------------------------------------------------------
{
  const mk = (structuresPath) => createGenerator263Adapter({
    seed: '42', data, blocks263, biomes263, blocks18, biomes18,
    structure2Tables: s2Tables, structuresPath,
  });
  const auto = mk('auto');
  const js = mk('js');
  const chunks = [[MCX, MCZ], [MCX - 2, MCZ], [MCX - 1, MCZ], [MCX + 1, MCZ], [MCX, MCZ + 1]];
  let blockDiffs = 0, startDiffs = 0, entityDiffs = 0;
  for (const [cx, cz] of chunks) {
    const a = auto.genChunkNative(cx, cz);
    const j = js.genChunkNative(cx, cz);
    for (let s = 0; s < 24; s++) {
      const sa = a.sections263[s], sj = j.sections263[s];
      if (!sa && !sj) continue;
      if (!sa || !sj) { blockDiffs++; continue; }
      for (let i = 0; i < 4096; i++) if (sa[i] !== sj[i]) blockDiffs++;
    }
    if (JSON.stringify(a.structures?.starts?.['minecraft:monument'] || null)
      !== JSON.stringify(j.structures?.starts?.['minecraft:monument'] || null)) startDiffs++;
    if (JSON.stringify(a.structureEntities || []) !== JSON.stringify(j.structureEntities || [])) entityDiffs++;
  }
  const autoInfo = auto._raw().structuresInfo;
  const rawAuto = auto._raw();
  ok(autoInfo && autoInfo.used && !autoInfo.error, 'Rust structures facade is active for auto path', JSON.stringify(autoInfo));
  ok(rawAuto.structureCtx !== rawAuto.jsStructureCtx, 'auto path really uses the Rust facade');
  ok(blockDiffs === 0, 'Rust facade and JS path paint identical monument blocks (' + chunks.length + ' chunks)', String(blockDiffs));
  ok(startDiffs === 0, 'Rust facade and JS path serialize identical monument starts');
  ok(entityDiffs === 0, 'Rust facade and JS path emit identical elder guardian records');

  const src = fs.readFileSync(root + 'app/js/local/vanilla26/structures263.js', 'utf8');
  const omSrc = fs.readFileSync(root + 'app/js/local/vanilla26/ocean-monument263.js', 'utf8');
  ok(/function paintMonument263/.test(src) && /case 'monument':/.test(src)
    && /createOceanMonumentStart263/.test(src) && /Fall through to the deterministic shell fallback/.test(src),
    'deterministic shell painter is kept only as the simpleGenerate fallback');
  ok(/HORIZONTAL = \['NORTH', 'EAST', 'SOUTH', 'WEST'\]/.test(omSrc)
    && /minecraft:omb/.test(omSrc) && /spawnElder/.test(omSrc),
    'ocean-monument263.js carries the real piece ids, orientation order and elder spawns');
}

// ---------------------------------------------------------------------------
// 5. OceanMonumentStructure biome checks
// ---------------------------------------------------------------------------
{
  ok(OCEAN_MONUMENT_BIOME_RANGE_CHECK === 29
    && REQUIRED_OCEAN_MONUMENT_SURROUNDING_TAG === 'minecraft:required_ocean_monument_surrounding',
    'monument biome check uses the 26.3 range 29 and required_ocean_monument_surrounding tag');
  const biomeTags = new Map(Object.entries(data.biomeTags)
    .map(([k, v]) => [k, new Set(v.map((b) => String(b).replace(/^minecraft:/, '')))]));
  const reqSet = biomeTags.get(REQUIRED_OCEAN_MONUMENT_SURROUNDING_TAG);
  ok(!!reqSet && reqSet.size === 11
    && ['deep_frozen_ocean', 'deep_cold_ocean', 'deep_ocean', 'deep_lukewarm_ocean',
      'frozen_ocean', 'ocean', 'cold_ocean', 'lukewarm_ocean', 'warm_ocean',
      'river', 'frozen_river'].every((b) => reqSet.has(b)),
    'mc263-tags data resolves required_ocean_monument_surrounding to the exact 11 biomes');
  const allowed = (b) => reqSet.has(b);
  const baseOpts = {
    cx: MCX, cz: MCZ, seaLevel: 63,
    biomeAtQuart: () => 'minecraft:deep_lukewarm_ocean', biomeAllowed: allowed,
  };
  let helperCalls = 0;
  const allOk = oceanMonumentSurroundingCheck263({
    ...baseOpts,
    biomeAtQuart: () => { helperCalls++; return 'minecraft:deep_lukewarm_ocean'; },
  });
  // OceanMonumentStructure uses chunkPos.getBlockX(9)/getBlockZ(9) at sea
  // level with radius 29; BiomeSource.getBiomesWithin converts both cube ends
  // to quart coords inclusively: 15 x 16 x 15 = 3600 samples at seed-42 chunk.
  const wantBounds = { minQx: -209, maxQx: -195, minQy: 8, maxQy: 23, minQz: -1461, maxQz: -1447 };
  ok(allOk.ok && allOk.samples === 3600 && helperCalls === 3600,
    '29-block check samples every quart cell in the 15x15x16 cube (3600 samples)',
    JSON.stringify({ ok: allOk.ok, samples: allOk.samples, calls: helperCalls }));
  ok(JSON.stringify(allOk.bounds) === JSON.stringify(wantBounds),
    'negative-coordinate quart cube bounds match chunkMin+9 +/- 29 at sea level 63',
    JSON.stringify(allOk.bounds));
  let allRequiredPass = true;
  for (const b of reqSet) {
    if (!oceanMonumentSurroundingCheck263({ ...baseOpts, biomeAtQuart: () => b }).ok) allRequiredPass = false;
  }
  ok(allRequiredPass && oceanMonumentSurroundingCheck263({
    ...baseOpts,
    biomeAtQuart: (qx, qy, qz) => (qy === 8 ? 'minecraft:frozen_river' : qy === 9 ? 'minecraft:warm_ocean' : 'minecraft:deep_ocean'),
  }).ok, 'all 11 required ocean/river biomes pass the surrounding check');
  const cornerBad = oceanMonumentSurroundingCheck263({
    ...baseOpts,
    biomeAtQuart: (qx, qy, qz) => (qx === wantBounds.minQx && qy === wantBounds.minQy && qz === wantBounds.minQz
      ? 'minecraft:mushroom_fields' : 'minecraft:deep_ocean'),
  });
  ok(!cornerBad.ok && cornerBad.badBiomes.length === 1 && cornerBad.badBiomes[0] === 'mushroom_fields',
    'a non-tag biome at the outer min corner of the 3D quart cube rejects the monument',
    JSON.stringify(cornerBad.badBiomes));
  const noTag = oceanMonumentSurroundingCheck263({
    ...baseOpts,
    biomeAtQuart: (qx, qy, qz) => (qx === wantBounds.maxQx && qy === wantBounds.maxQy && qz === wantBounds.maxQz
      ? 'minecraft:plains' : 'minecraft:deep_ocean'),
  });
  ok(!noTag.ok && noTag.badBiomes[0] === 'plains',
    'a non-ocean biome at the outer max corner of the 3D quart cube rejects the monument');

  const makeCtx = (biomeAtQuart, heightAt) => createStructureContext263({
    seed: 42n, dim: 0, minY: -64, height: 384, seaLevel: 63,
    biomeAtQuart, biomeTags, heightAt,
  });
  const adapter42 = createGenerator263Adapter({
    seed: '42', data, blocks263, biomes263, blocks18, biomes18, structure2Tables: s2Tables,
  });
  const rawGen = adapter42._raw();
  const realCtx = makeCtx(rawGen.biomeAtQuart, () => 62);
  const seed42 = realCtx.startForChunk('minecraft:monument', MCX, MCZ);
  ok(!!seed42 && seed42.structure === 'minecraft:monument' && seed42.pieces.length === 1,
    'real seed-42 candidate (-51,-364) passes the 29-block surrounding check');
  // (-50,-335) is the ocean_monuments potential chunk in the next region north
  // (spacing 32/separation 5/triangular/salt 10387313) and its center biome is
  // deep_lukewarm_ocean, but mushroom_fields lies inside the 29-block cube.
  const potSet = { spacing: 32, separation: 5, salt: 10387313 };
  const rx = Math.floor(-50 / potSet.spacing), rz = Math.floor(-335 / potSet.spacing);
  const prng = new StructureRandom(0);
  prng.setSeed(BigInt(rx) * 341873128712n + BigInt(rz) * 132897987541n + 42n + BigInt(potSet.salt));
  const range = potSet.spacing - potSet.separation;
  const potX = rx * potSet.spacing + ((prng.nextInt(range) + prng.nextInt(range)) >> 1);
  const potZ = rz * potSet.spacing + ((prng.nextInt(range) + prng.nextInt(range)) >> 1);
  ok(potX === -50 && potZ === -335, '(-50,-335) is a real seed-42 ocean_monuments candidate chunk');
  const centerAt = rawGen.biomeAtQuart(Math.floor((-50 * 16 + 8) / 4), Math.floor(61 / 4), Math.floor((-335 * 16 + 8) / 4));
  const centerTag = biomeTags.get('minecraft:has_structure/ocean_monument');
  ok(String(centerAt).replace(/^minecraft:/, '') === 'deep_lukewarm_ocean'
    && centerTag.has('deep_lukewarm_ocean'),
    '(-50,-335) center biome is valid for has_structure/ocean_monument');
  const rejected = realCtx.startForChunk('minecraft:monument', -50, -335);
  ok(rejected === null,
    '29-block surrounding check rejects the (-50,-335) candidate that has mushroom_fields in range');
  const withoutMushroom = makeCtx((qx, qy, qz) => {
    const b = rawGen.biomeAtQuart(qx, qy, qz);
    return String(b).replace(/^minecraft:/, '') === 'mushroom_fields' ? 'minecraft:deep_ocean' : b;
  }, () => 62);
  const fixed = withoutMushroom.startForChunk('minecraft:monument', -50, -335);
  ok(!!fixed && fixed.structure === 'minecraft:monument',
    'replacing only the mushroom_fields samples lets (-50,-335) generate, proving the 29-block gate is the cause');
  const rejChunk = adapter42.genChunkNative(-50, -335);
  const monumentPalette = new Set(['prismarine', 'prismarine_bricks', 'dark_prismarine', 'sea_lantern', 'wet_sponge']);
  let rejectedPaletteBlocks = 0;
  for (const sec of rejChunk.sections263 || []) {
    if (!sec) continue;
    for (let i = 0; i < 4096; i++) {
      const n = nameOf(sec[i]);
      if (monumentPalette.has(n)) rejectedPaletteBlocks++;
    }
  }
  ok(!rejChunk.structures?.starts?.['minecraft:monument'] && rejectedPaletteBlocks === 0,
    'Rust facade + real generator emit no monument start or prismarine at rejected (-50,-335)',
    JSON.stringify({ start: rejChunk.structures?.starts?.['minecraft:monument'] || null, rejectedPaletteBlocks }));
  const badCornerCtx = makeCtx((qx, qy, qz) =>
    (qx === wantBounds.minQx && qy === wantBounds.minQy && qz === wantBounds.minQz
      ? 'minecraft:plains' : 'minecraft:deep_ocean'), () => 62);
  ok(badCornerCtx.startForChunk('minecraft:monument', MCX, MCZ) === null,
    'structure context rejects a monument whose center is valid but an outer cube corner is not');

  // Structure.findValidGenerationPoint checks has_structure/ocean_monument at
  // onTopOfChunkCenter's stub: chunk middle x/z and getFirstOccupiedHeight =
  // getBaseHeight - 1. With base height 64 the stub y is 63 (quart y 15);
  // with base height 65 it is 64 (quart y 16).
  const deepOnlyAtQy15 = (qx, qy, qz) => (qy === 15 ? 'minecraft:deep_ocean' : 'minecraft:ocean');
  const y63Ctx = makeCtx(deepOnlyAtQy15, () => 64);
  const y63Start = y63Ctx.startForChunk('minecraft:monument', MCX, MCZ);
  ok(!!y63Start && y63Start.structure === 'minecraft:monument',
    'monument center biome is sampled at firstOccupiedHeight - 1 (base 64 -> y63 -> quart 15)');
  const y64Ctx = makeCtx(deepOnlyAtQy15, () => 65);
  ok(y64Ctx.startForChunk('minecraft:monument', MCX, MCZ) === null,
    'monument is rejected when firstOccupiedHeight moves the center biome to a non-tag quart cell');
}

console.log(`ocean-monument263: ${passed} passed, ${failed} failed` + (fails.length ? '\n' + fails.join('\n') : ''));
if (failed) process.exit(1);
