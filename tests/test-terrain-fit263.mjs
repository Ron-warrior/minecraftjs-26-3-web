// 26.3 terrain adaptation (Beardifier equivalent) gate, item 10.
// Run: node tests/test-terrain-fit263.mjs
//
// Unit-tests terrain-fit263.js on a synthetic world (foundation fill, beard
// ring, bury, encapsulate, template protection, determinism, chunk locality,
// dimension materials) and then checks real generated chunks from
// createGenerator263Adapter to prove terrain adaptation keeps template air
// cells air and never leaves a rigid piece floating.
import fs from 'node:fs';

const root = process.cwd() + '/';
const { blockForState, defaultState263, initBlocks263, isAir263 } = await import(root + 'app/js/modules/shared.js');
const TF = await import(root + 'app/js/local/vanilla26/terrain-fit263.js');

const load = (p) => JSON.parse(fs.readFileSync(root + p, 'utf8'));
const blocks263 = load('app/data/mc263-blocks.json');
initBlocks263(blocks263);

const MIN_Y = -64, HEIGHT = 384;
const bare = (v) => String(v ?? '').replace(/^minecraft:/, '').toLowerCase();
let checks = 0, fails = 0;
const t0 = Date.now();
const ok = (c, m) => {
  checks++;
  if (c) console.log('PASS ' + m);
  else { console.error('FAIL ' + m); fails++; }
};
const S = (name) => defaultState263(bare(name));
const AIR = S('air');

// ---- synthetic world ------------------------------------------------------
// A flat world with a configurable surface height per column (first air Y).
class TestWorld263 {
  constructor(chunksXZ = [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) {
    this.minY = MIN_Y; this.height = HEIGHT;
    this.chunks = new Map();
    this.writes = 0;
    for (const [cx, cz] of chunksXZ) {
      this.chunks.set(cx + ',' + cz, { cx, cz, blocks: new Uint16Array(256 * HEIGHT) });
    }
  }
  chunkAt(x, z) { return this.chunks.get((x >> 4) + ',' + (z >> 4)); }
  inWorld(x, z) { return this.chunks.has((x >> 4) + ',' + (z >> 4)); }
  idx(x, y, z) { return (x & 15) + ((z & 15) << 4) + ((y - MIN_Y) << 8); }
  stateAt(x, y, z) {
    if (y < MIN_Y || y >= MIN_Y + HEIGHT) return AIR;
    const c = this.chunkAt(x, z);
    return c ? c.blocks[this.idx(x, y, z)] | 0 : AIR;
  }
  setState(x, y, z, state) {
    if (y < MIN_Y || y >= MIN_Y + HEIGHT) return false;
    const c = this.chunkAt(x, z);
    if (!c) return false;
    c.blocks[this.idx(x, y, z)] = state;
    this.writes++;
    return true;
  }
  heightAt(x, z) {
    const c = this.chunkAt(x, z);
    if (!c) return MIN_Y;
    for (let y = MIN_Y + HEIGHT - 1; y >= MIN_Y; y--) {
      if (!isAir263(c.blocks[this.idx(x, y, z)] | 0)) return y + 1;
    }
    return MIN_Y;
  }
}
function nameAtWorld(world, x, y, z) {
  return bare(blockForState(world.stateAt(x, y, z))?.name || 'air');
}
function buildTerrain(world, surfaceAt = () => 64) {
  for (const c of world.chunks.values()) {
    for (let lz = 0; lz < 16; lz++) for (let lx = 0; lx < 16; lx++) {
      const x = c.cx * 16 + lx, z = c.cz * 16 + lz;
      const surf = Math.max(MIN_Y + 4, Math.min(MIN_Y + HEIGHT - 8, surfaceAt(x, z) | 0));
      for (let y = MIN_Y; y < surf; y++) {
        const d = surf - 1 - y;
        const st = d === 0 ? S('grass_block') : d <= 3 ? S('dirt') : (y < 0 ? S('deepslate') : S('stone'));
        c.blocks[world.idx(x, y, z)] = st;
      }
      for (let y = surf; y < surf + 24 && y < MIN_Y + HEIGHT; y++) c.blocks[world.idx(x, y, z)] = AIR;
    }
  }
}
const cloneChunks = (world) => new Map([...world.chunks].map(([k, c]) => [k, { ...c, blocks: c.blocks.slice() }]));
const countDiff = (a, b) => {
  let d = 0;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) d++;
  return d;
};
const PIECE = (bb, extra = {}) => ({
  boundingBox: bb, projection: 'rigid', groundLevelDelta: 0, junctions: [], ...extra,
});

// ---- 1. pure helpers ------------------------------------------------------
{
  ok(Math.abs(TF.BEARD_KERNEL_RADIUS - 12) < 1e-9 && TF.BEARD_KERNEL_SIZE === 24, 'beard kernel constants match Beardifier (12 radius, 24 size)');
  const k0 = TF.beardKernel(0, 0, 0);
  ok(Math.abs(k0 - Math.exp(-0.25 / 16)) < 1e-12, 'beardKernel(0,0,0) = exp(-0.25/16)');
  ok(Math.abs(TF.beardKernel(2, 3, 4) - Math.exp(-(4 + 12.25 + 16) / 16)) < 1e-12, 'beardKernel uses dx^2 + (dy+0.5)^2 + dz^2 over 16');
  ok(TF.beardKernel(100, 0, 0) > 0 && TF.beardKernel(100, 0, 0) < 1e-20, 'beardKernel decays to ~0 far away');
  ok(TF.beardContribution(0, 0, 0, 10) < 0, 'beardContribution is negative above the ground plane (erodes terrain)');
  ok(TF.beardContribution(0, 0, 0, -10) > 0, 'beardContribution is positive below the ground plane (fills terrain)');
  ok(TF.beardContribution(20, 0, 0, 0) === 0, 'beardContribution is 0 outside the 24^3 kernel');
  ok(Math.abs(TF.buryContribution(0, 0, 0) - 1) < 1e-9, 'buryContribution at the piece is 1');
  ok(Math.abs(TF.buryContribution(3, 0, 0) - 0.5) < 1e-9, 'buryContribution at distance 3 is 0.5');
  ok(TF.buryContribution(6, 0, 0) === 0 && TF.buryContribution(7, 0, 0) === 0, 'buryContribution ends at distance 6');
  ok(TF.normalizeAdaptation263('minecraft:beard_thin') === 'beard_thin' && TF.normalizeAdaptation263('beard_box') === 'beard_box', 'normalizeAdaptation263 strips namespace');
  ok(TF.normalizeAdaptation263('encapsulate') === 'encapsulate' && TF.normalizeAdaptation263('bury') === 'bury' && TF.normalizeAdaptation263(null) === 'none' && TF.normalizeAdaptation263('bogus') === 'none', 'normalizeAdaptation263 handles all enum values and junk');
  ok(TF.terrainAdaptationForPiece({ terrainAdaptation: 'bury' }, { terrain_adaptation: 'beard_thin' }) === 'bury', 'piece terrainAdaptation wins over def');
  ok(TF.terrainAdaptationForPiece({}, { terrain_adaptation: 'minecraft:beard_box' }) === 'beard_box', 'terrainAdaptationForPiece falls back to structure def');
  const b1 = TF.pieceBox263({ boundingBox: [10, 20, 30, 5, 1, 2] });
  ok(b1[0] === 5 && b1[1] === 1 && b1[2] === 2 && b1[3] === 10 && b1[4] === 20 && b1[5] === 30, 'pieceBox263 sorts array box values');
  const b2 = TF.pieceBox263({ boundingBox: { minX: 1, minY: 2, minZ: 3, maxX: 4, maxY: 5, maxZ: 6 } });
  ok(b2 && b2.join(',') === '1,2,3,4,5,6', 'pieceBox263 normalizes object boxes to arrays');
  ok(TF.packCell263(1, 2, 3) === '1,2,3' && TF.normalizeCellSet263(['1,2,3']).has('1,2,3'), 'packCell263 and normalizeCellSet263 agree on keys');
  ok(TF.normalizeCellSet263([{ x: 4, y: 5, z: 6 }]).has('4,5,6'), 'normalizeCellSet263 accepts {x,y,z} records');
  ok(TF.normalizeCellSet263(null) === null && TF.normalizeCellSet263(new Set()) === null, 'empty cell sets normalize to null');
  ok(TF.isFillableState263(S('air')) && TF.isFillableState263(S('water')) && TF.isFillableState263(S('lava')), 'air, water and lava are fillable');
  ok(!TF.isFillableState263(S('stone')) && !TF.isFillableState263(S('oak_planks')), 'solid blocks are not fillable');
}
// sampleBeardifier (exact Beardifier density formula helper)
{
  const rigids = [{ boundingBox: [0, 64, 0, 4, 68, 4], groundLevelDelta: 0, terrainAdjustment: 'beard_thin' }];
  const near = TF.sampleBeardifier(rigids, [], 2, 60, 2);
  const far = TF.sampleBeardifier(rigids, [], 60, 60, 60);
  ok(near > 0, 'sampleBeardifier beard_thin below ground is positive (' + near.toFixed(4) + ')');
  ok(TF.sampleBeardifier(rigids, [], 2, 70, 2) < 0, 'sampleBeardifier beard_thin above ground is negative');
  ok(far === 0, 'sampleBeardifier is 0 far from pieces');
  ok(TF.sampleBeardifier([{ boundingBox: [0, 64, 0, 4, 68, 4], terrainAdaptation: 'none' }], [], 2, 60, 2) === 0, 'adaptation none contributes no density');
  ok(TF.sampleBeardifier([{ boundingBox: [0, 64, 0, 4, 68, 4], terrainAdaptation: 'bury' }], [], 2, 62, 2) > 0, 'bury contributes inside its 6-block kernel');
  ok(TF.sampleBeardifier([], [{ sourceX: 2, sourceGroundY: 64, sourceZ: 2 }], 2, 70, 2) !== 0, 'junctions contribute to the beard sample');
}

// ---- 2. foundation fill (no floating pieces) ------------------------------
{
  const world = new TestWorld263();
  buildTerrain(world, () => 64);
  // Floating rigid piece: bottom at y=70, surface top at y=63 -> 6 air cells below.
  const piece = PIECE([4, 70, 4, 10, 74, 10], { terrainAdaptation: 'beard_thin' });
  for (let x = 4; x <= 10; x++) for (let z = 4; z <= 10; z++) world.setState(x, 70, z, S('stone_bricks'));
  for (let x = 4; x <= 10; x++) for (let z = 4; z <= 10; z++) world.setState(x, 72, z, S('oak_planks')); // template solid to protect
  const before = world.stateAt(7, 72, 7);
  const stats = TF.applyTerrainFit263(world, { cx: 0, cz: 0 }, [piece], { dim: 0, minY: MIN_Y, height: HEIGHT });
  ok(stats.pieces === 1, 'foundation: one rigid piece processed');
  let gaps = 0, filled = 0;
  for (let x = 4; x <= 10; x++) for (let z = 4; z <= 10; z++) {
    for (let y = 64; y <= 69; y++) {
      const nm = nameAtWorld(world, x, y, z);
      if (nm === 'air' || nm === 'water') gaps++; else filled++;
    }
  }
  ok(gaps === 0 && filled === 49 * 6, 'foundation fills every air cell under the piece footprint (' + filled + '/294)');
  ok(world.stateAt(7, 72, 7) === before, 'foundation never overwrites a template solid block');
  ok(stats.filled >= 294 && stats.columns >= 49, 'foundation stats count filled cells and columns (' + stats.filled + ')');
  ok(['stone', 'dirt', 'grass_block'].includes(nameAtWorld(world, 7, 69, 7)), 'foundation top fill is a ground block (' + nameAtWorld(world, 7, 69, 7) + ')');
  ok(nameAtWorld(world, 7, 63, 7) === 'grass_block', 'existing surface under the piece is untouched');
}
// foundation uses the piece's own bottom, not a far-below groundLevelDelta
{
  const world = new TestWorld263();
  buildTerrain(world, () => 64);
  const piece = PIECE([4, 70, 4, 10, 74, 10], { groundLevelDelta: -12, terrainAdaptation: 'encapsulate' });
  TF.applyTerrainFit263(world, { cx: 0, cz: 0 }, [piece], { dim: 0, minY: MIN_Y, height: HEIGHT });
  ok(nameAtWorld(world, 7, 69, 7) !== 'air', 'foundation fills at piece bottom even when groundLevelDelta is far below');
  ok(nameAtWorld(world, 7, 68, 7) !== 'air', 'foundation continues down to the terrain surface');
}

// ---- 3. beard_thin ring ---------------------------------------------------
{
  // Terrain dips to surface 58 just east of the piece (default 64).
  const world = new TestWorld263();
  buildTerrain(world, (x) => (x >= 13 && x <= 20 ? 58 : 64));
  const piece = PIECE([6, 64, 6, 12, 68, 12], { terrainAdaptation: 'beard_thin' });
  const stats = TF.applyTerrainFit263(world, { cx: 0, cz: 0 }, [piece], { dim: 0, minY: MIN_Y, height: HEIGHT });
  const top13 = world.heightAt(13, 6) - 1;
  const topFar = world.heightAt(30, 6) - 1;
  ok(top13 > 57, 'beard_thin raises the dipped ring column next to the piece (top ' + top13 + ')');
  ok(topFar === 63, 'beard_thin leaves terrain far from the piece unchanged (top ' + topFar + ')');
  ok(stats.filled > 0 && stats.columns > 0, 'beard_thin stats count raised columns (' + stats.filled + ' blocks)');
  ok(nameAtWorld(world, 13, top13, 6) === 'grass_block', 'beard_thin raised ring top is grass_block');
  ok(nameAtWorld(world, 7, 63, 7) === 'grass_block', 'beard_thin does not replace existing natural surface under/around the piece');
  let farChanged = 0;
  for (let x = 21; x < 32; x++) if (world.heightAt(x, 6) - 1 !== 63) farChanged++;
  ok(farChanged === 0, 'beard_thin never edits columns beyond the 12-block kernel');
}
// beard_thin fill versus template air protection
{
  const world = new TestWorld263();
  buildTerrain(world, () => 64);
  const piece = PIECE([6, 64, 6, 12, 68, 12], { terrainAdaptation: 'beard_thin' });
  for (let x = 6; x <= 12; x++) for (let z = 6; z <= 12; z++) world.setState(x, 65, z, AIR); // template air inside box
  TF.applyTerrainFit263(world, { cx: 0, cz: 0 }, [piece], { dim: 0, minY: MIN_Y, height: HEIGHT });
  let airBad = 0;
  for (let x = 6; x <= 12; x++) for (let z = 6; z <= 12; z++) if (world.stateAt(x, 65, z) !== AIR) airBad++;
  ok(airBad === 0, 'beard_thin never fills template air cells inside the piece box');
}

// ---- 4. beard_box ring (raise and carve) ----------------------------------
{
  // A mound 3 blocks higher than the piece ground near the piece; beard_box
  // lowers the ring surface toward the piece ground.
  const world = new TestWorld263();
  buildTerrain(world, (x) => (x >= 13 && x <= 16 ? 67 : 64));
  const piece = PIECE([6, 64, 6, 12, 68, 12], { terrainAdaptation: 'beard_box' });
  const stats = TF.applyTerrainFit263(world, { cx: 0, cz: 0 }, [piece], { dim: 0, minY: MIN_Y, height: HEIGHT });
  const topNear = world.heightAt(13, 6) - 1;
  ok(topNear < 66, 'beard_box carves the raised ring column toward piece ground (top ' + topNear + ')');
  ok(topNear >= 63, 'beard_box never carves the ring below the piece ground level');
  ok(world.heightAt(15, 6) - 1 <= 66, 'beard_box lowers neighboring raised columns');
  ok(world.heightAt(30, 6) - 1 === 63, 'beard_box leaves far columns untouched');
  ok(stats.carved > 0, 'beard_box stats count carved blocks (' + stats.carved + ')');
  ok(nameAtWorld(world, 13, 62, 6) !== 'air', 'beard_box keeps ground below the carved surface');
}
{
  // Dip with beard_box raises the ring like beard_thin (with a weaker weight).
  const world = new TestWorld263();
  buildTerrain(world, (x) => (x >= 13 && x <= 20 ? 60 : 64));
  const piece = PIECE([6, 64, 6, 12, 68, 12], { terrainAdaptation: 'beard_box' });
  const stats = TF.applyTerrainFit263(world, { cx: 0, cz: 0 }, [piece], { dim: 0, minY: MIN_Y, height: HEIGHT });
  ok(world.heightAt(13, 6) - 1 > 59, 'beard_box raises a dipped ring column (' + (world.heightAt(13, 6) - 1) + ')');
  ok(stats.filled > 0, 'beard_box counts raised blocks');
}

// ---- 5. bury --------------------------------------------------------------
{
  const world = new TestWorld263();
  // Terrain around the piece is at surface 70, but directly over the piece
  // (x 6..10, z 6..10) the area above piece top y=68 is air (a hole).
  buildTerrain(world, (x, z) => (x >= 6 && x <= 10 && z >= 6 && z <= 10 ? 60 : 70));
  for (let x = 6; x <= 10; x++) for (let z = 6; z <= 10; z++) {
    // piece occupies y 64..68 in the air; leave y 60..63 as natural ground
    for (let y = 60; y <= 68; y++) world.setState(x, y, z, AIR);
    world.setState(x, 68, z, S('bricks')); // piece top
    world.setState(x, 65, z, AIR);          // template air inside box
  }
  const piece = PIECE([6, 64, 6, 10, 68, 10], { terrainAdaptation: 'bury' });
  const stats = TF.applyTerrainFit263(world, { cx: 0, cz: 0 }, [piece], { dim: 0, minY: MIN_Y, height: HEIGHT });
  ok(nameAtWorld(world, 8, 69, 8) !== 'air', 'bury fills air directly above the piece top');
  ok(nameAtWorld(world, 8, 69, 8) === 'dirt' || nameAtWorld(world, 8, 69, 8) === 'grass_block', 'bury fill above the piece is ground material');
  ok(world.stateAt(8, 65, 8) === AIR, 'bury leaves template air cells inside the piece box air');
  ok(nameAtWorld(world, 8, 68, 8) === 'bricks', 'bury never overwrites the piece top block');
  ok(stats.buried > 0, 'bury stats count buried cells (' + stats.buried + ')');
  // Existing natural terrain above a piece top is never cut or rewritten.
  const w2 = new TestWorld263();
  buildTerrain(w2, () => 64);
  const b2 = [8, 50, 8, 12, 54, 12];
  w2.setState(10, 55, 10, S('coal_ore'));
  TF.applyTerrainFit263(w2, { cx: 0, cz: 0 }, [PIECE(b2, { terrainAdaptation: 'bury' })], { dim: 0, minY: MIN_Y, height: HEIGHT });
  ok(nameAtWorld(w2, 10, 55, 10) === 'coal_ore', 'bury does not replace existing solid natural terrain above the piece');
}

// ---- 6. encapsulate -------------------------------------------------------
{
  const world = new TestWorld263();
  buildTerrain(world, () => 64);
  // Underground piece at y 20..24; carve a cave pocket in the shell 2 blocks away.
  const bb = [4, 20, 4, 8, 24, 8];
  for (let x = 4; x <= 8; x++) for (let z = 4; z <= 8; z++) {
    world.setState(x, 23, z, AIR); // template air inside the piece
    world.setState(x, 24, z, S('deepslate_bricks'));
  }
  world.setState(10, 22, 6, AIR);   // shell air pocket (2 blocks east of box)
  world.setState(13, 22, 6, AIR);   // far cave (outside shell radius 3)
  const stats = TF.applyTerrainFit263(world, { cx: 0, cz: 0 }, [PIECE(bb, { terrainAdaptation: 'encapsulate', structureId: 'trial_chambers' })], { dim: 0, minY: MIN_Y, height: HEIGHT });
  ok(nameAtWorld(world, 10, 22, 6) === 'tuff', 'encapsulate closes a shell air pocket with tuff');
  ok(nameAtWorld(world, 13, 22, 6) === 'air', 'encapsulate leaves caves outside the shell radius alone');
  ok(world.stateAt(6, 23, 6) === AIR, 'encapsulate keeps template air inside the piece box air');
  ok(nameAtWorld(world, 6, 24, 6) === 'deepslate_bricks', 'encapsulate keeps template solid blocks');
  ok(nameAtWorld(world, 6, 19, 6) !== 'air', 'encapsulate foundation fills directly below the piece');
  ok(stats.shell > 0 && stats.filled > 0, 'encapsulate stats count shell and foundation cells (' + stats.shell + '/' + stats.filled + ')');
  // A shell cell listed in templateAir/protectedCells is never filled.
  const w2 = new TestWorld263();
  buildTerrain(w2, () => 64);
  w2.setState(10, 22, 6, AIR);
  TF.applyTerrainFit263(w2, { cx: 0, cz: 0 }, [PIECE(bb, { terrainAdaptation: 'encapsulate' })], { dim: 0, minY: MIN_Y, height: HEIGHT, protectedCells: new Set(['10,22,6']) });
  ok(w2.stateAt(10, 22, 6) === AIR, 'encapsulate skips explicit protectedCells');
}

// ---- 7. adaptation none / terrain_matching / dimensions -------------------
{
  const world = new TestWorld263();
  buildTerrain(world, () => 64);
  const snap = cloneChunks(world);
  const s = TF.applyTerrainFit263(world, { cx: 0, cz: 0 }, [PIECE([6, 70, 6, 10, 74, 10], { terrainAdaptation: 'none' })], { dim: 0, minY: MIN_Y, height: HEIGHT });
  let diffs = 0;
  for (const [k, c] of world.chunks) diffs += countDiff(c.blocks, snap.get(k).blocks);
  ok(s.pieces === 0 && diffs === 0, 'adaptation none makes no block changes');
  const s2 = TF.applyTerrainFit263(world, { cx: 0, cz: 0 }, [PIECE([6, 70, 6, 10, 74, 10], { terrainAdaptation: 'beard_thin', projection: 'terrain_matching' })], { dim: 0, minY: MIN_Y, height: HEIGHT });
  diffs = 0;
  for (const [k, c] of world.chunks) diffs += countDiff(c.blocks, snap.get(k).blocks);
  ok(s2.pieces === 0 && diffs === 0, 'terrain_matching pieces are skipped by the rigid beard pass');
  const s3 = TF.applyTerrainFit263(world, { cx: 0, cz: 0 }, [PIECE([6, 70, 6, 10, 74, 10], { terrainAdaptation: 'beard_thin', projection: 'terrain_matching' })], { dim: 0, minY: MIN_Y, height: HEIGHT, includeTerrainMatching: true });
  ok(s3.pieces === 1, 'includeTerrainMatching lets terrain_matching pieces take part');
}
// Nether and End ground materials
{
  const wN = new TestWorld263();
  buildTerrain(wN, (x) => (x >= 13 && x <= 20 ? 58 : 64));
  TF.applyTerrainFit263(wN, { cx: 0, cz: 0 }, [PIECE([6, 64, 6, 12, 68, 12], { terrainAdaptation: 'beard_thin' })], { dim: 1, minY: MIN_Y, height: HEIGHT });
  ok(nameAtWorld(wN, 13, wN.heightAt(13, 6) - 1, 6) === 'netherrack', 'Nether beard fill uses netherrack');
  const wE = new TestWorld263();
  buildTerrain(wE, (x) => (x >= 13 && x <= 20 ? 58 : 64));
  TF.applyTerrainFit263(wE, { cx: 0, cz: 0 }, [PIECE([6, 64, 6, 12, 68, 12], { terrainAdaptation: 'beard_thin' })], { dim: 2, minY: MIN_Y, height: HEIGHT });
  ok(nameAtWorld(wE, 13, wE.heightAt(13, 6) - 1, 6) === 'end_stone', 'End beard fill uses end_stone');
}

// ---- 8. determinism and chunk locality ------------------------------------
{
  const w1 = new TestWorld263(), w2 = new TestWorld263();
  buildTerrain(w1, (x) => (x >= 13 && x <= 20 ? 58 : 64));
  buildTerrain(w2, (x) => (x >= 13 && x <= 20 ? 58 : 64));
  const pieces = [PIECE([6, 64, 6, 12, 68, 12], { terrainAdaptation: 'beard_box', junctions: [{ sourceX: 12, sourceGroundY: 64, sourceZ: 12 }] })];
  const st1 = TF.applyTerrainFit263(w1, { cx: 0, cz: 0 }, pieces, { dim: 0, minY: MIN_Y, height: HEIGHT });
  const st2 = TF.applyTerrainFit263(w2, { cx: 0, cz: 0 }, pieces, { dim: 0, minY: MIN_Y, height: HEIGHT });
  ok(JSON.stringify(st1) === JSON.stringify(st2), 'applyTerrainFit263 stats are deterministic');
  let d = 0;
  for (const [k, c] of w1.chunks) d += countDiff(c.blocks, w2.chunks.get(k).blocks);
  ok(d === 0, 'applyTerrainFit263 is deterministic across fresh worlds');
  ok(!Number.isNaN(st1.filled) && st1.columns >= 0, 'stats are finite numbers');
}
{
  // Piece straddles the chunk 0|1 boundary at x=16; only chunk (0,0) clip may change.
  const world = new TestWorld263();
  buildTerrain(world, () => 64);
  const piece = PIECE([12, 70, 6, 19, 74, 10], { terrainAdaptation: 'encapsulate' });
  const neighborBefore = world.chunks.get('1,0').blocks.slice();
  const stats = TF.applyTerrainFit263(world, { cx: 0, cz: 0 }, [piece], { dim: 0, minY: MIN_Y, height: HEIGHT });
  ok(stats.filled > 0, 'chunk-local pass fills the part of the piece inside its clip');
  ok(countDiff(neighborBefore, world.chunks.get('1,0').blocks) === 0, 'chunk-local pass never writes blocks in the neighbouring chunk');
  ok(nameAtWorld(world, 15, 69, 8) !== 'air', 'cells inside the clip under the straddling piece are filled');
  ok(nameAtWorld(world, 16, 69, 8) === 'air', 'cells outside the clip stay untouched');
  // Explicit clip array is honoured too.
  const w2 = new TestWorld263();
  buildTerrain(w2, () => 64);
  TF.applyTerrainFit263(w2, [4, MIN_Y, 4, 6, MIN_Y + HEIGHT - 1, 6], [PIECE([0, 70, 0, 10, 74, 10], { terrainAdaptation: 'beard_thin' })], { dim: 0, minY: MIN_Y, height: HEIGHT });
  ok(w2.stateAt(5, 69, 5) !== AIR, 'explicit clip array limits writes to the clip');
  ok(w2.stateAt(8, 69, 8) === AIR, 'explicit clip array leaves cells outside the clip alone');
}
// Error tolerance: bad inputs return a zeroed stats object.
{
  ok(TF.applyTerrainFit263(null, { cx: 0, cz: 0 }, [], {}).filled === 0, 'missing world returns zero stats');
  ok(TF.applyTerrainFit263(new TestWorld263(), null, [], {}).filled === 0, 'missing chunk/clip returns zero stats');
  ok(TF.applyTerrainFit263(new TestWorld263(), { cx: 0, cz: 0 }, 'nope', {}).filled === 0, 'non-array pieces returns zero stats');
}

// ---- 9. real generated chunks (integration) -------------------------------
{
  globalThis.__MCRS_WASM_BYTES__ = new Uint8Array(fs.readFileSync(root + 'app/mcrs/pkg/mcjs_core.wasm'));
  const { loadMcrs } = await import(root + 'app/mcrs/loader.js');
  await loadMcrs();
  const { createGenerator263Adapter } = await import(root + 'app/js/local/gen263.js');
  const T = await import(root + 'app/js/local/vanilla26/template263.js');
  T.tryLoadDefaultPackNode();
  const data = load('app/data/gen263.json');
  const biomes263 = load('app/data/mc263-biomes.json');
  const blocks18 = load('app/data/blocks.json');
  const biomes18 = load('app/data/biomes.json');
  const structure2Tables = new Uint8Array(fs.readFileSync(root + 'app/data/mc263-structures2.bin'));
  const adapter = createGenerator263Adapter({
    seed: '42', data, blocks263, biomes263, blocks18, biomes18, structure2Tables,
  });
  const raw = adapter._raw();
  const tp = raw.templatePass;
  const chunkState = (ch, x, y, z) => {
    if (y < -64 || y > 319) return 0;
    const sec = (ch.sections263 || ch.sections)[(y + 64) >> 4];
    if (!sec) return 0;
    return sec[(((y + 64) & 15) << 8) | ((z & 15) << 4) | (x & 15)] | 0;
  };
  const chunkName = (ch, x, y, z) => bare(blockForState(chunkState(ch, x, y, z))?.name || 'air');

  function footprintGaps(entry, ch, cx, cz) {
    let cols = 0, gaps = 0, air = 0, okCols = 0;
    for (const p of entry.pieces) {
      if (!p || !p.boundingBox || (p.projection || 'rigid') !== 'rigid') continue;
      const b = p.boundingBox;
      if (b[3] < cx * 16 || b[0] > cx * 16 + 15 || b[5] < cz * 16 || b[2] > cz * 16 + 15) continue;
      for (let z = Math.max(b[2], cz * 16); z <= Math.min(b[5], cz * 16 + 15); z++) {
        for (let x = Math.max(b[0], cx * 16); x <= Math.min(b[3], cx * 16 + 15); x++) {
          cols++;
          const nm = chunkName(ch, x, b[1] - 1, z);
          if (!nm || nm === 'air' || nm === 'cave_air' || nm === 'void_air' || nm === 'water') gaps++;
          else okCols++;
        }
      }
    }
    return { cols, gaps, okCols };
  }
  function templateAirBad(entry, ch, cx, cz, cap = 12) {
    let checked = 0, bad = 0;
    for (const p of entry.pieces) {
      if (!p || !p.templateId || (p.projection || 'rigid') !== 'rigid') continue;
      const b = p.boundingBox;
      if (!b || b[3] < cx * 16 || b[0] > cx * 16 + 15 || b[5] < cz * 16 || b[2] > cz * 16 + 15) continue;
      let t;
      try { t = T.getTemplate(p.templateId); } catch { continue; }
      const mir = p.mirror === true ? 'LEFT_RIGHT' : (p.mirror || false);
      for (const blk of t.blocks) {
        if (blk.name !== 'air' || checked >= cap) continue;
        const [lx, ly, lz] = T.transformPosition(blk.x, blk.y, blk.z, t.size, p.rotation | 0, mir);
        const wx = p.position.x + lx, wy = p.position.y + ly, wz = p.position.z + lz;
        if (wx < cx * 16 || wx > cx * 16 + 15 || wz < cz * 16 || wz > cz * 16 + 15) continue;
        checked++;
        const nm = chunkName(ch, wx, wy, wz);
        if (nm && nm !== 'air' && nm !== 'cave_air' && nm !== 'void_air') bad++;
      }
    }
    return { checked, bad };
  }

  // trial chambers (encapsulate) chunk 19,-15 seed 42
  {
    const cx = 19, cz = -15;
    const ch = adapter.genChunkNative(cx, cz);
    const entry = tp.debugEntry('s26', 'minecraft:trial_chambers', cx, cz);
    ok(!!entry && entry.adaptation === 'encapsulate', 'trial_chambers entry uses encapsulate adaptation');
    const fg = footprintGaps(entry, ch, cx, cz);
    ok(fg.cols >= 100 && fg.gaps === 0, 'trial_chambers encapsulate: no air gaps under rigid piece footprints (' + fg.gaps + '/' + fg.cols + ')');
    const ta = templateAirBad(entry, ch, cx, cz, 12);
    ok(ta.checked >= 8 && ta.bad === 0, 'trial_chambers encapsulate keeps sampled template air cells air (' + ta.checked + '/' + ta.bad + ')');
    let tuff = 0;
    for (let x = cx * 16; x < cx * 16 + 16; x++) for (let z = cz * 16; z < cz * 16 + 16; z++) {
      for (let y = -40; y < 10; y++) if (chunkName(ch, x, y, z) === 'tuff') tuff++;
    }
    ok(tuff >= 100, 'trial_chambers encapsulate chunks carry tuff shell material (' + tuff + ')');
  }
  // village beard_thin chunk 41,-19 seed 42
  {
    const cx = 41, cz = -19;
    const ch = adapter.genChunkNative(cx, cz);
    const entry = tp.debugEntry('s26', 'minecraft:village_plains', cx, cz);
    ok(!!entry, 'village_plains entry exists at chunk 41,-19');
    const fg = footprintGaps(entry, ch, cx, cz);
    ok(fg.cols >= 20 && fg.gaps === 0, 'village beard_thin: no air gaps under rigid piece footprints (' + fg.gaps + '/' + fg.cols + ')');
    const va = templateAirBad(entry, ch, cx, cz, 12);
    ok(va.checked >= 8 && va.bad === 0, 'village houses are not buried: sampled template air cells stay air (' + va.checked + '/' + va.bad + ')');
  }
  // ancient city beard_box chunk 51,-47 seed 42
  {
    const cx = 51, cz = -47;
    const ch = adapter.genChunkNative(cx, cz);
    const entry = tp.debugEntry('s2', 'minecraft:ancient_city', cx, cz);
    ok(!!entry, 'ancient_city entry exists at chunk 51,-47');
    ok(entry && entry.adaptation === 'beard_box', 'ancient_city uses beard_box adaptation');
    const fg = footprintGaps(entry, ch, cx, cz);
    ok(fg.cols >= 100 && fg.gaps === 0, 'ancient_city beard_box: no air gaps under rigid piece footprints (' + fg.gaps + '/' + fg.cols + ')');
    // Ancient city templates overlap (rooms nested inside walls/roads), so
    // instead of sampling single template cells verify its deepslate palette
    // and terrain fit footprint (beard_box synthetic behaviour is covered above).
    let tiles = 0, bricks = 0;
    for (let x = cx * 16; x < cx * 16 + 16; x++) for (let z = cz * 16; z < cz * 16 + 16; z++) {
      for (let y = -56; y <= -18; y++) {
        const nm = chunkName(ch, x, y, z);
        if (nm === 'deepslate_tiles') tiles++;
        else if (nm === 'deepslate_bricks') bricks++;
      }
    }
    ok(tiles > 20 && bricks > 20, 'ancient_city chunk paints its deepslate_tiles/deepslate_bricks palette (' + tiles + '/' + bricks + ')');
  }
  // trail ruins (bury) chunk 2,-34 seed 42
  {
    const cx = 2, cz = -34;
    const ch = adapter.genChunkNative(cx, cz);
    const entry = tp.debugEntry('s2', 'minecraft:trail_ruins', cx, cz);
    ok(!!entry && entry.adaptation === 'bury', 'trail_ruins uses bury adaptation');
    const fg = footprintGaps(entry, ch, cx, cz);
    ok(fg.cols >= 30 && fg.gaps === 0, 'trail_ruins bury: no air gaps under rigid piece footprints (' + fg.gaps + '/' + fg.cols + ')');
    let cols = 0, covered = 0;
    const good = new Set(['dirt', 'stone', 'grass_block', 'coarse_dirt', 'gravel', 'mud', 'sand', 'deepslate', 'tuff']);
    for (const p of entry.pieces) {
      const b = p.boundingBox;
      if (!b || b[3] < cx * 16 || b[0] > cx * 16 + 15 || b[5] < cz * 16 || b[2] > cz * 16 + 15) continue;
      for (let z = Math.max(b[2], cz * 16); z <= Math.min(b[5], cz * 16 + 15); z++) {
        for (let x = Math.max(b[0], cx * 16); x <= Math.min(b[3], cx * 16 + 15); x++) {
          cols++;
          if (good.has(chunkName(ch, x, b[4] + 1, z))) covered++;
        }
      }
    }
    ok(cols >= 30 && covered === cols, 'trail_ruins bury covers every piece top column with ground (' + covered + '/' + cols + ')');
  }
  // deterministic re-generation with a fresh adapter
  {
    const fresh = createGenerator263Adapter({
      seed: '42', data, blocks263, biomes263, blocks18, biomes18, structure2Tables,
    });
    const a = adapter.genChunkNative(19, -15);
    const b = fresh.genChunkNative(19, -15);
    let diff = 0;
    for (let s = 0; s < 24; s++) {
      const x = a.sections263[s], y = b.sections263[s];
      if (!x && !y) continue;
      if (!x || !y) { diff++; continue; }
      for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) diff++;
    }
    ok(diff === 0, 'terrain adaptation is deterministic across fresh adapters (' + diff + ' block diffs)');
  }
}

console.log('\nterrain fit 263: ' + checks + ' checks, ' + (fails ? fails + ' failed' : 'all passed') + ' in ' + ((Date.now() - t0) / 1000).toFixed(1) + 's');
process.exit(fails ? 1 : 0);
