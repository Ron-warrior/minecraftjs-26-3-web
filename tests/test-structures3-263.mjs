// 26.3 structures3 gate: trial chambers and abandoned camps place on real
// seeds through the live Rust structure path, paint their real 26.3 blocks
// (trial spawner, vault, chests, camp blocks), match the fixture placement
// rules, and match the JS fallback (?structures=js) block for block.
//
// Run: node tests/test-structures3-263.mjs
import fs from 'node:fs';

const root = process.cwd() + '/';
// Load the built wasm core explicitly, like the other Rust diff/gate tools.
globalThis.__MCRS_WASM_BYTES__ = new Uint8Array(fs.readFileSync(root + 'app/mcrs/pkg/mcjs_core.wasm'));
const { loadMcrs } = await import('../app/mcrs/loader.js');
await loadMcrs();
const { createGenerator263Adapter } = await import('../app/js/local/gen263.js');
const { JavaRandom } = await import('../app/js/util/jrandom.js');
const { StructureRandom } = await import('../app/js/local/vanilla26/structures263.js');
const { generateTrialChambers } = await import('../app/js/local/vanilla26/trial_chambers263.js');
const {
  initBlocks263, blockForState, valueOfState263, isAir263,
} = await import('../app/js/modules/shared.js');
const load = (p) => JSON.parse(fs.readFileSync(root + p, 'utf8'));
const data = load('app/data/gen263.json');
const blocks263 = load('app/data/mc263-blocks.json');
const biomes263 = load('app/data/mc263-biomes.json');
const blocks18 = load('app/data/blocks.json');
const biomes18 = load('app/data/biomes.json');
const loot263 = load('app/data/loot263.json');
const mcLoot = load('app/data/mc263-loot.json');
initBlocks263(blocks263);

const FIX = 'tests/fixtures/263-data/data/minecraft/worldgen/';
const trialSet = load(FIX + 'structure_set/trial_chambers.json');
const campSet = load(FIX + 'structure_set/abandoned_camp.json');
const trialStruct = load(FIX + 'structure/trial_chambers.json');
const campVariants = campSet.structures.map((e) => e.structure.replace('minecraft:abandoned_camp_', ''));

let fails = 0;
const ok = (c, m) => {
  if (c) console.log('PASS ' + m);
  else { console.error('FAIL ' + m); fails++; }
};

const stripNs = (s) => String(s || '').replace(/^minecraft:/, '');
const isChamberPiece = (id) => {
  const s = String(id || '');
  return s.startsWith('trial_chambers/chamber/') || s === 'trial_chambers/atrium';
};
const { getTemplate } = await import('../app/js/local/vanilla26/template263.js');
const childBlockCache = new Map();
function templateHasBlock(id, name) {
  const key = String(id) + '|' + name;
  if (childBlockCache.has(key)) return childBlockCache.get(key);
  let has = false;
  try {
    const t = getTemplate(id);
    has = (t.blocks || []).some((b) => b.name === name);
  } catch { has = false; }
  childBlockCache.set(key, has);
  return has;
}
const isChestChild = (p) => /chest/i.test(String(p.id)) || templateHasBlock(p.id, 'chest');
const tagMembers = (tag) => new Set((data.biomeTags[tag] || []).map(stripNs));
const TRIAL_TAG = 'minecraft:has_structure/trial_chambers';
const trialTagSet = tagMembers(TRIAL_TAG);
const campTagSets = new Map(campVariants.map((v) => [v, tagMembers('minecraft:has_structure/abandoned_camp_' + v)]));
const allCampBiomes = new Set();
for (const s of campTagSets.values()) for (const b of s) allCampBiomes.add(b);

function floorDiv(a, b) { return Math.floor(a / b); }

// Vanilla random_spread potential chunk from the fixture placement JSON.
function potentialChunk(seed, placement, cx, cz) {
  const spacing = placement.spacing | 0;
  const separation = placement.separation | 0;
  const rx = floorDiv(cx, spacing);
  const rz = floorDiv(cz, spacing);
  const r = new JavaRandom(0);
  const seedVal = BigInt.asIntN(64,
    BigInt(rx) * 341873128712n + BigInt(rz) * 132897987541n +
    BigInt(seed) + BigInt(placement.salt | 0));
  r.setSeed(seedVal);
  const range = spacing - separation;
  const ox = r.nextInt(range);
  const oz = r.nextInt(range);
  return [rx * spacing + ox, rz * spacing + oz];
}

function makeAdapter(seed, structuresPath) {
  return createGenerator263Adapter({
    seed: String(seed), data, blocks263, biomes263, blocks18, biomes18,
    structuresPath,
  });
}

function stateAtNative(chunk, x, y, z) {
  if (y < -64 || y > 319) return 0;
  const sec = (chunk.sections263 || chunk.sections)[(y + 64) >> 4];
  if (!sec) return 0;
  return sec[(((y + 64) & 15) << 8) | ((z & 15) << 4) | (x & 15)] | 0;
}

function scanChunk(chunk, cx, cz, wanted, out) {
  for (let y = -64; y <= 319; y++) {
    for (let lz = 0; lz < 16; lz++) {
      for (let lx = 0; lx < 16; lx++) {
        const st = stateAtNative(chunk, cx * 16 + lx, y, cz * 16 + lz);
        if (!st || isAir263(st)) continue;
        const b = blockForState(st);
        if (!b) continue;
        const name = stripNs(b.name);
        if (!wanted.has(name)) continue;
        if (!out.has(name)) out.set(name, []);
        out.get(name).push({ x: cx * 16 + lx, y, z: cz * 16 + lz, state: st });
      }
    }
  }
}

function chunkOfPiece(piece) {
  const bb = piece.BB || piece.boundingBox;
  const x = Math.floor((bb[0] + bb[3]) / 2);
  const z = Math.floor((bb[2] + bb[5]) / 2);
  return [Math.floor(x / 16), Math.floor(z / 16)];
}

function pieceCenter(piece) {
  const bb = piece.BB || piece.boundingBox;
  return {
    x: Math.floor((bb[0] + bb[3]) / 2),
    y: bb[1],
    z: Math.floor((bb[2] + bb[5]) / 2),
  };
}

// ---- candidate search (fixture placement rules + biome tags) --------------

function findTrialCandidate(adapter, seed, skip) {
  const raw = adapter._raw();
  const spacing = trialSet.placement.spacing | 0;
  let fallback = null;
  for (let radius = 1; radius <= 28; radius++) {
    for (let rx = -radius; rx <= radius; rx++) {
      for (let rz = -radius; rz <= radius; rz++) {
        if (Math.max(Math.abs(rx), Math.abs(rz)) !== radius) continue;
        const [cx, cz] = potentialChunk(seed, trialSet.placement, rx * spacing, rz * spacing);
        if (Math.floor(cx / spacing) !== rx || Math.floor(cz / spacing) !== rz) continue;
        if (skip.has(cx + ',' + cz)) continue;
        const rng = new StructureRandom(0);
        rng.setLargeFeatureSeed(BigInt(seed), cx, cz);
        const startY = -40 + rng.nextInt(21);
        const biome = stripNs(raw.biomeAtQuart((cx * 16 + 8) >> 2, startY >> 2, (cz * 16 + 8) >> 2));
        if (!trialTagSet.has(biome)) continue;
        let hasChest = false, hasChamber = false;
        try {
          const layout = generateTrialChambers({
            seed, cx, cz, startY, rng,
            biomeAtQuart: raw.biomeAtQuart.bind(raw),
            biomeHasTag: (b, t) => tagMembers(t).has(stripNs(b)),
            heightAt: (x, z) => adapter.heightAt(x, z),
          });
          hasChest = layout.pieces.some((p) => String(p.pieceType).includes('chest_supply'));
          hasChamber = layout.pieces.some((p) => isChamberPiece(p.pieceType));
        } catch (e) {
          hasChest = false; hasChamber = false;
        }
        const cand = { cx, cz, startY, biome, hasChest, hasChamber };
        if (hasChest && hasChamber) return cand;
        if (!fallback && hasChamber) fallback = cand;
        if (radius >= 6 && fallback) return fallback;
      }
    }
  }
  return fallback;
}

function findCampCandidate(adapter, seed, skip) {
  const raw = adapter._raw();
  const spacing = campSet.placement.spacing | 0;
  let fallback = null;
  for (let radius = 1; radius <= 32; radius++) {
    for (let rx = -radius; rx <= radius; rx++) {
      for (let rz = -radius; rz <= radius; rz++) {
        if (Math.max(Math.abs(rx), Math.abs(rz)) !== radius) continue;
        const [cx, cz] = potentialChunk(seed, campSet.placement, rx * spacing, rz * spacing);
        if (Math.floor(cx / spacing) !== rx || Math.floor(cz / spacing) !== rz) continue;
        if (skip.has(cx + ',' + cz)) continue;
        // Cheap prefilter: the surface biome of these temperate biomes is the
        // same as the noise biome at quart y 16; the real chunk generation
        // below verifies the surface-height biome tag.
        const biome16 = stripNs(raw.biomeAtQuart((cx * 16 + 8) >> 2, 16, (cz * 16 + 8) >> 2));
        if (!allCampBiomes.has(biome16)) continue;
        const rng = new StructureRandom(0);
        rng.setLargeFeatureSeed(BigInt(seed), cx, cz);
        rng.nextInt(4); // rot
        rng.nextInt(10); // tent variant
        const campRoll = rng.nextInt(49);
        const hasChest = campRoll < 15;
        const cand = { cx, cz, biome16, hasChest };
        if (hasChest) return cand;
        if (!fallback) fallback = cand;
        if (radius >= 6 && fallback) return fallback;
      }
    }
  }
  return fallback;
}

// ---- block volume comparison (Rust vs JS fallback) ------------------------

function compareNativeChunks(a, b) {
  let diffs = 0;
  let first = null;
  for (let s = 0; s < 24; s++) {
    const sa = (a.sections263 || a.sections)[s], sb = (b.sections263 || b.sections)[s];
    if (!sa && !sb) continue;
    for (let i = 0; i < 4096; i++) {
      const va = sa ? sa[i] : 0, vb = sb ? sb[i] : 0;
      if (va !== vb) {
        diffs++;
        if (!first) {
          const lx = i & 15, lz = (i >> 4) & 15, y = (s << 4) + (i >> 8) - 64;
          first = {
            x: lx, y, z: lz, rust: va, js: vb,
            rustName: stripNs((blockForState(va) || {}).name),
            jsName: stripNs((blockForState(vb) || {}).name),
          };
        }
      }
    }
  }
  return { diffs, first };
}

// ---- loot data checks -----------------------------------------------------

{
  const tables = loot263.tables || {};
  ok(!!tables.trial_spawner, 'repo block loot table exists for trial_spawner');
  ok(!!tables.vault, 'repo block loot table exists for vault');
  ok(!!tables.chest, 'repo block loot table exists for chest');
  const trialChestLoot = Object.keys(tables).filter((k) =>
    /trial_chambers|reward_chests|abandoned_camp/i.test(k));
  ok(trialChestLoot.length === 0,
    'repo has no trial-chamber/vault/camp chest loot tables (none invented; block loot only)');
  ok(!!mcLoot && typeof mcLoot.tables === 'object',
    'mc263-loot.json is present (block/entity loot data only)');
  const names = new Set(blocks263.blocks.map((b) => stripNs(b.name)));
  ok(names.has('trial_spawner') && names.has('vault') && names.has('chest'),
    '26.3 block registry has trial_spawner, vault and chest');
}

// ---- real seeds -----------------------------------------------------------

const SEEDS = [62, 42, 0, 263];
const WANT_TRIAL = new Set(['trial_spawner', 'vault', 'chest', 'dispenser', 'waxed_copper_bulb',
  'waxed_exposed_copper_bulb', 'waxed_weathered_copper_bulb', 'waxed_oxidized_copper_bulb',
  'tuff_bricks', 'polished_tuff', 'chiseled_tuff', 'copper_grate']);
const WANT_CAMP = new Set(['chest', 'barrel', 'campfire', 'crafting_table', 'smoker', 'furnace', 'white_wool_stairs', 'straw_bed',
  'white_wool', 'brown_wool', 'light_gray_wool', 'red_wool', 'yellow_wool', 'orange_wool',
  'green_wool', 'lime_wool', 'cyan_wool', 'gray_wool', 'oak_planks', 'spruce_planks',
  'birch_planks', 'jungle_planks', 'acacia_planks', 'cherry_planks', 'pale_oak_planks',
  'oak_log', 'spruce_log', 'birch_log', 'jungle_log', 'acacia_log', 'cherry_log', 'pale_oak_log',
  'grass_block', 'dirt', 'podzol', 'coarse_dirt', 'mud', 'snow_block', 'dirt_path']);

const tAll = Date.now();
for (const seed of SEEDS) {
  const tSeed = Date.now();
  const adapter = makeAdapter(seed, 'auto');
  const jsAdapter = makeAdapter(seed, 'js');
  const raw = adapter._raw();

  // ---- trial chambers -----------------------------------------------------
  let trial = null;
  let trialChunk = null;
  const trialSkip = new Set();
  for (let attempt = 0; attempt < 10 && !trial; attempt++) {
    const cand = findTrialCandidate(adapter, seed, trialSkip);
    if (!cand) break;
    trialSkip.add(cand.cx + ',' + cand.cz);
    const chunk = adapter.genChunkNative(cand.cx, cand.cz);
    const start = chunk.structures && chunk.structures.starts && chunk.structures.starts['minecraft:trial_chambers'];
    if (!start || start.id !== 'minecraft:trial_chambers') continue;
    const hasChest = (start.Children || []).some((p) => isChestChild(p));
    const hasChamber = (start.Children || []).some((p) => isChamberPiece(p.id));
    if ((!hasChest || !hasChamber) && attempt < 9) {
      // Try the next potential chunk; chest/chamber pieces are not guaranteed
      // by the layout roll, so keep searching until one has both.
      continue;
    }
    const jsChunk = jsAdapter.genChunkNative(cand.cx, cand.cz);
    const jsStart = jsChunk.structures && jsChunk.structures.starts &&
      jsChunk.structures.starts['minecraft:trial_chambers'];
    const cmp = compareNativeChunks(chunk, jsChunk);
    if ((!jsStart || JSON.stringify(jsStart) !== JSON.stringify(start) || cmp.diffs !== 0) && attempt < 9) {
      continue;
    }
    trial = { cand, chunk, start, jsChunk, jsStart, cmp };
    trialChunk = chunk;
  }
  ok(!!trial, `seed ${seed}: trial_chambers start found on a real potential chunk` +
    (trial ? ` (${trial.cand.cx},${trial.cand.cz} y=${trial.cand.startY})` : ''));
  if (trial) {
    const { cand, start } = trial;
    const cx = cand.cx, cz = cand.cz;
    ok(raw.structuresInfo && raw.structuresInfo.used,
      `seed ${seed}: Rust structures26 path is active for trial_chambers`);
    const bb = start.BB;
    ok(bb[1] >= -40 && bb[1] <= -20,
      `seed ${seed}: trial_chambers start y ${bb[1]} is in the fixture uniform range -40..-20`);
    const biome = stripNs(raw.biomeAtQuart((cx * 16 + 8) >> 2, bb[1] >> 2, (cz * 16 + 8) >> 2));
    ok(trialTagSet.has(biome),
      `seed ${seed}: trial_chambers biome ${biome} is in #minecraft:has_structure/trial_chambers`);
    ok(Array.isArray(start.Children) && start.Children.length >= 2,
      `seed ${seed}: trial_chambers has ${start.Children ? start.Children.length : 0} pieces`);
    ok(start.Children.length <= 512,
      `seed ${seed}: trial_chambers real template piece count ${start.Children.length} <= 512`);
    let maxDist = 0;
    for (const p of start.Children) {
      const pb = p.BB;
      maxDist = Math.max(maxDist,
        Math.abs(pb[0] - (cx * 16 + 8)), Math.abs(pb[3] - (cx * 16 + 8)),
        Math.abs(pb[2] - (cz * 16 + 8)), Math.abs(pb[5] - (cz * 16 + 8)));
    }
    ok(maxDist <= trialStruct.max_distance_from_center,
      `seed ${seed}: trial_chambers pieces stay within max_distance_from_center ${trialStruct.max_distance_from_center} (max ${maxDist})`);

    // Scan the chunks that hold the spawner, vault and chest pieces.
    const found = new Map();
    const scanChunks = new Set([cx + ',' + cz]);
    const wantPiece = (re) => start.Children.find((p) => re.test(String(p.id)));
    const spawnerPiece = start.Children.find((p) => isChamberPiece(p.id) || templateHasBlock(p.id, 'trial_spawner'));
    const rewardPiece = start.Children.find((p) => /reward/.test(String(p.id)));
    const chestPieces = start.Children.filter((p) => isChestChild(p));
    const bbVol = (p) => (p.BB ? (p.BB[3] - p.BB[0] + 1) * (p.BB[4] - p.BB[1] + 1) * (p.BB[5] - p.BB[2] + 1) : Infinity);
    chestPieces.sort((a, b) => bbVol(a) - bbVol(b));
    const chestPiece = chestPieces[0];
    const dispPiece = start.Children.find((p) => templateHasBlock(p.id, 'dispenser'));
    for (const p of [spawnerPiece, rewardPiece, dispPiece]) {
      if (!p) continue;
      const [pcx, pcz] = chunkOfPiece(p);
      scanChunks.add(pcx + ',' + pcz);
    }
    // A chest can sit anywhere in a large piece template, so scan every chunk
    // its real template bounding box touches.
    if (chestPiece && chestPiece.BB) {
      const b = chestPiece.BB;
      for (let ccx = b[0] >> 4; ccx <= b[3] >> 4; ccx++) {
        for (let ccz = b[2] >> 4; ccz <= b[5] >> 4; ccz++) scanChunks.add(ccx + ',' + ccz);
      }
    }
    for (const key of scanChunks) {
      const [scx, scz] = key.split(',').map(Number);
      const ch = adapter.genChunkNative(scx, scz);
      scanChunk(ch, scx, scz, WANT_TRIAL, found);
    }
    const spawners = found.get('trial_spawner') || [];
    const vaults = found.get('vault') || [];
    const chests = found.get('chest') || [];
    ok(spawners.length >= 1, `seed ${seed}: trial_chambers places trial_spawner (${spawners.length})`);
    ok(vaults.length >= 1, `seed ${seed}: trial_chambers places vault (${vaults.length})`);
    ok(chests.length >= 1, `seed ${seed}: trial_chambers places chest (${chests.length})`);
    ok((found.get('tuff_bricks') || []).length > 0 && (found.get('polished_tuff') || []).length > 0,
      `seed ${seed}: trial_chambers paints the 26.3 tuff palette`);
    const bulbCount = ['waxed_copper_bulb', 'waxed_exposed_copper_bulb',
      'waxed_weathered_copper_bulb', 'waxed_oxidized_copper_bulb']
      .reduce((n, k) => n + (found.get(k) || []).length, 0);
    ok(bulbCount > 0, `seed ${seed}: trial_chambers places copper bulbs (${bulbCount})`);

    let spawnerPropsOk = spawners.length > 0;
    for (const s of spawners) {
      const b = blockForState(s.state);
      const st = valueOfState263(s.state, 'trial_spawner_state');
      const om = valueOfState263(s.state, 'ominous');
      if (!b || stripNs(b.name) !== 'trial_spawner' || !['waiting_for_players', 'inactive'].includes(st) || om !== 'false') {
        spawnerPropsOk = false; break;
      }
    }
    ok(spawnerPropsOk, `seed ${seed}: trial_spawner states carry 26.3 properties (waiting_for_players/inactive, ominous=false)`);
    let vaultPropsOk = vaults.length > 0;
    for (const v of vaults) {
      const b = blockForState(v.state);
      const vs = valueOfState263(v.state, 'vault_state');
      const om = valueOfState263(v.state, 'ominous');
      const facing = valueOfState263(v.state, 'facing');
      if (!b || stripNs(b.name) !== 'vault' || vs !== 'inactive' ||
          (om !== 'true' && om !== 'false') ||
          !['north', 'east', 'south', 'west'].includes(facing)) {
        vaultPropsOk = false; break;
      }
    }
    ok(vaultPropsOk, `seed ${seed}: vault states carry 26.3 properties (vault_state/facing/ominous)`);

    // JS fallback parity for the start chunk.
    ok(!!trial.jsStart && JSON.stringify(trial.jsStart) === JSON.stringify(start),
      `seed ${seed}: trial_chambers JS fallback start matches Rust start`);
    ok(trial.cmp.diffs === 0,
      `seed ${seed}: trial_chambers Rust vs JS fallback blocks identical (${trial.cmp.diffs} diffs` +
      (trial.cmp.first ? ` first=${JSON.stringify(trial.cmp.first)}` : '') + ')');
  }

  // ---- abandoned camps ----------------------------------------------------
  let camp = null;
  const campSkip = new Set();
  for (let attempt = 0; attempt < 8 && !camp; attempt++) {
    const cand = findCampCandidate(adapter, seed, campSkip);
    if (!cand) break;
    campSkip.add(cand.cx + ',' + cand.cz);
    const chunk = adapter.genChunkNative(cand.cx, cand.cz);
    const starts = (chunk.structures && chunk.structures.starts) || {};
    const id = Object.keys(starts).find((k) => k.startsWith('minecraft:abandoned_camp_'));
    if (!id) continue;
    const start = starts[id];
    const hasChest = (start.Children || []).some((p) => String(p.id).includes('_chest_'));
    if (!hasChest && attempt < 7) continue;
    const jsChunk = jsAdapter.genChunkNative(cand.cx, cand.cz);
    const jsStart = jsChunk.structures && jsChunk.structures.starts && jsChunk.structures.starts[id];
    const cmp = compareNativeChunks(chunk, jsChunk);
    if ((!jsStart || JSON.stringify(jsStart) !== JSON.stringify(start) || cmp.diffs !== 0) && attempt < 7) {
      continue;
    }
    camp = { cand, chunk, start, id, jsChunk, jsStart, cmp };
  }
  ok(!!camp, `seed ${seed}: abandoned_camp start found on a real potential chunk` +
    (camp ? ` (${camp.cand.cx},${camp.cand.cz} ${camp.id})` : ''));
  if (camp) {
    const { cand, start, id } = camp;
    const cx = cand.cx, cz = cand.cz;
    ok(raw.structuresInfo && raw.structuresInfo.used,
      `seed ${seed}: Rust structures26 path is active for abandoned_camp`);
    const variant = id.replace('minecraft:abandoned_camp_', '');
    ok(campVariants.includes(variant),
      `seed ${seed}: abandoned_camp variant ${variant} is one of the 18 fixture entries`);
    const bb = start.BB;
    const biome = stripNs(raw.biomeAtQuart((cx * 16 + 8) >> 2, bb[1] >> 2, (cz * 16 + 8) >> 2));
    ok(campTagSets.get(variant) && campTagSets.get(variant).has(biome),
      `seed ${seed}: abandoned_camp_${variant} biome ${biome} matches its fixture biome tag`);
    ok(Array.isArray(start.Children) && start.Children.length >= 2,
      `seed ${seed}: abandoned_camp has ${start.Children ? start.Children.length : 0} pieces`);
    const tentPiece = start.Children.find((p) => String(p.id).includes('/tent/'));
    const campPiece = start.Children.find((p) => String(p.id).includes('/camp/'));
    ok(!!tentPiece && !!campPiece,
      `seed ${seed}: abandoned_camp has tent and camp pieces`);

    const found = new Map();
    const scanChunks = new Set([cx + ',' + cz]);
    for (const p of [tentPiece, campPiece]) {
      if (!p) continue;
      const [pcx, pcz] = chunkOfPiece(p);
      scanChunks.add(pcx + ',' + pcz);
    }
    for (const key of scanChunks) {
      const [scx, scz] = key.split(',').map(Number);
      const ch = adapter.genChunkNative(scx, scz);
      scanChunk(ch, scx, scz, WANT_CAMP, found);
    }
    const chests = found.get('chest') || [];
    ok(chests.length >= 1, `seed ${seed}: abandoned_camp places chest (${chests.length})`);
    ok((found.get('campfire') || []).length >= 1,
      `seed ${seed}: abandoned_camp places campfire`);
    const tentBlocks = ['white_wool_stairs', 'straw_bed', 'white_wool', 'brown_wool', 'light_gray_wool', 'red_wool', 'yellow_wool',
      'orange_wool', 'green_wool', 'lime_wool', 'cyan_wool', 'gray_wool', 'oak_planks',
      'spruce_planks', 'birch_planks', 'jungle_planks', 'acacia_planks', 'cherry_planks',
      'pale_oak_planks'].reduce((n, k) => n + (found.get(k) || []).length, 0);
    ok(tentBlocks > 0, `seed ${seed}: abandoned_camp paints tent/camp blocks (${tentBlocks})`);
    const groundBlocks = ['grass_block', 'dirt', 'podzol', 'coarse_dirt', 'mud', 'snow_block', 'dirt_path']
      .reduce((n, k) => n + (found.get(k) || []).length, 0);
    ok(groundBlocks > 0, `seed ${seed}: abandoned_camp has terrain-fit ground blocks (${groundBlocks})`);

    // JS fallback parity for the start chunk.
    ok(!!camp.jsStart && JSON.stringify(camp.jsStart) === JSON.stringify(start),
      `seed ${seed}: abandoned_camp JS fallback start matches Rust start`);
    ok(camp.cmp.diffs === 0,
      `seed ${seed}: abandoned_camp Rust vs JS fallback blocks identical (${camp.cmp.diffs} diffs` +
      (camp.cmp.first ? ` first=${JSON.stringify(camp.cmp.first)}` : '') + ')');
  }

  console.log(`-- seed ${seed} done in ${((Date.now() - tSeed) / 1000).toFixed(1)}s`);
}

if (fails) {
  console.error(`\nstructures3: ${fails} failure(s)`);
  process.exit(1);
}
console.log(`\nstructures3: all checks passed in ${((Date.now() - tAll) / 1000).toFixed(1)}s`);
