// Vanilla 1.8.9 flat world — exact port of FlatGeneratorInfo.java
// (createFlatGeneratorFromString + layer parse + defaults) and
// ChunkProviderFlat.java (layer fill, structure/lake/dungeon/decoration
// flags, average-ground thickness). Populate order and per-feature gates
// are verbatim; structure/decorate draws reuse vanilla/structures.js and
// vanilla/decorate.js with a flat base getter (same 9-origin merge shape
// as worldgen.js genChunk, but over flat columns).
import { FLAT_BLOCKS } from './flatblocks.js';
import {
  populateKL, originRand, genLake, populateDungeons, populatePatches,
  populateTreePreHook, populateFloraPreHook, oresInStream, populateTrees,
  populateFlora, populatePostHook, populateFreeze,
} from './decorate.js';
import {
  structVillage, structMineshaft, structStronghold, structScattered,
  structMonument, strongholdCoords,
} from './structures.js';
import { makeStructureStart } from '../structure-starts.js';

// Java Integer.parseInt semantics (no whitespace/0x/float tolerance).
function parseStrict(s, def) {
  if (typeof s !== 'string' || !/^[+-]?\d+$/.test(s)) return def;
  const v = parseInt(s, 10);
  return Number.isSafeInteger(v) ? v : def;
}

// Java String.split(sep) with limit 0: trailing empties are dropped.
// ("," and " " splits use it; ";" uses limit -1 and keeps them.)
function split0(s, sep) {
  const a = String(s).split(sep);
  while (a.length && a[a.length - 1] === '') a.pop();
  return a;
}

const VALID_IDS = new Set(Object.values(FLAT_BLOCKS));

// FlatLayerInfo parse (FlatGeneratorInfo.func_180715_a verbatim).
function parseLayer(v, tok, y) {
  let count = 1, rest = tok;
  const cntSep = v >= 3 ? '*' : 'x';
  const a = tok.split(cntSep, 2);
  if (a.length === 2) {
    count = parseStrict(a[0], null);
    if (count === null) return null;
    if (y + count >= 256) count = 256 - y;
    if (count < 0) count = 0;
    rest = a[1];
  }
  let id, meta = 0;
  if (v >= 3) {
    const b = rest.split(':', 3);
    if (b.length > 1) {
      const named = FLAT_BLOCKS[b[0] + ':' + b[1]];
      if (named !== undefined) {
        id = named;
        if (b.length > 2) {
          meta = parseStrict(b[2], null);
          if (meta === null) return null;
        }
      } else {
        const base = FLAT_BLOCKS[b[0]];
        if (base === undefined) return null;
        id = base;
        if (b.length > 1) {
          meta = parseStrict(b[1], null);
          if (meta === null) return null;
        }
      }
    } else {
      const base = FLAT_BLOCKS[b[0]];
      if (base === undefined) return null;
      id = base;
    }
  } else {
    const b = rest.split(':', 2);
    id = parseStrict(b[0], null);
    if (id === null || !VALID_IDS.has(id)) return null;
    if (b.length > 1) {
      meta = parseStrict(b[1], null);
      if (meta === null) return null;
    }
  }
  if (id === 0) meta = 0; // Blocks.air forces meta 0 (both versions)
  if (meta < 0 || meta > 15) meta = 0;
  return { count, id, meta, minY: y };
}

function parseLayers(v, s) {
  if (s == null || s.length < 1) return null;
  const out = [];
  let y = 0;
  for (const tok of split0(s, ',')) {
    const L = parseLayer(v, tok, y);
    if (!L) return null;
    out.push(L);
    y += L.count;
  }
  return out;
}

// FlatGeneratorInfo.createFlatGeneratorFromString verbatim (null on any
// parse failure -> caller falls back to getDefaultFlatGenerator).
export function parseFlatString(s) {
  if (s == null) return null;
  const parts = String(s).split(';'); // Java split(";",-1): keeps trailing
  const v = parts.length === 1 ? 0 : parseStrict(parts[0], 0);
  if (v === null || v < 0 || v > 3) return null;
  let j = parts.length === 1 ? 0 : 1;
  const layers = parseLayers(v, parts[j++]);
  if (!layers || !layers.length) return null;
  let y = 0;
  for (const L of layers) { L.minY = y; y += L.count; } // func_82645_d
  let biome = 1; // BiomeGenBase.plains
  if (v > 0 && parts.length > j) biome = parseStrict(parts[j++], 1);
  const features = new Map();
  if (v > 0 && parts.length > j) {
    for (const f of split0(parts[j++], ',')) {
      const fb = f.split('(', 2);
      if (!fb[0].length) continue;
      const params = new Map();
      if (fb.length > 1 && fb[1].endsWith(')') && fb[1].length > 1) {
        for (const kv of split0(fb[1].slice(0, -1), ' ')) {
          const kvp = kv.split('=', 2);
          if (kvp.length === 2) params.set(kvp[0], kvp[1]);
        }
      }
      features.set(fb[0].toLowerCase(), params);
    }
  } else {
    features.set('village', new Map());
  }
  return { version: v, layers, biome, features };
}

// FlatGeneratorInfo.toString verbatim (version hardcoded 3; layers
// bottom-to-top "count*name[:meta]"; biome; features lowercased, params
// "(k=v ...)" space-joined; empty features -> trailing ";").
export function flatToString(F) {
  const parts = ['3'];
  const layers = F.layers.map((L) => {
    const name = flatNameFor(L.id);
    let s = (L.count > 1 ? L.count + '*' : '') + name;
    if (L.meta > 0) s += ':' + L.meta;
    return s;
  });
  parts.push(layers.join(','));
  parts.push(String(F.biome));
  const feats = [];
  for (const [k, params] of F.features) {
    const name = String(k).toLowerCase();
    if (params && params.size) {
      const kv = [];
      for (const [pk, pv] of params) kv.push(pk + '=' + pv);
      feats.push(name + '(' + kv.join(' ') + ')');
    } else feats.push(name);
  }
  if (feats.length) parts.push(feats.join(','));
  else parts.push('');
  return parts.join(';');
}

const FLAT_ID_TO_NAME = new Map();
for (const [name, id] of Object.entries(FLAT_BLOCKS)) {
  if (!FLAT_ID_TO_NAME.has(id)) FLAT_ID_TO_NAME.set(id, name);
}
// FlatLayerInfo.toString name lookup: registry name for the id (meta lives
// outside the name, like vanilla's resourcelocation + ":" + meta).
export function flatNameFor(id) {
  return FLAT_ID_TO_NAME.get(id) || 'minecraft:air';
}

// Human layer title for the flat list (vanilla draws the item's display
// name; we render "name xN" text — same information, no item renderer).
export function flatLayerTitle(L) {
  const n = flatNameFor(L.id).replace(/^minecraft:/, '');
  return n + ' x' + L.count;
}

// GuiFlatPresets static block (vanilla strings, bottom-to-top layer order).
export const FLAT_PRESETS = [
  { label: 'Classic Flat', settings: '3;minecraft:bedrock,2*minecraft:dirt,minecraft:grass;1;village' },
  { label: "Tunneler's Dream", settings: '3;minecraft:bedrock,230*minecraft:stone,5*minecraft:dirt,minecraft:grass;3;biome_1,dungeon,decoration,stronghold,mineshaft' },
  { label: 'Water World', settings: '3;minecraft:bedrock,5*minecraft:stone,5*minecraft:dirt,5*minecraft:sand,90*minecraft:water;24;biome_1,oceanmonument' },
  { label: 'Overworld', settings: '3;minecraft:bedrock,59*minecraft:stone,3*minecraft:dirt,minecraft:grass;1;village,biome_1,decoration,stronghold,mineshaft,dungeon,lake,lava_lake' },
  { label: 'Snowy Kingdom', settings: '3;minecraft:bedrock,59*minecraft:stone,3*minecraft:dirt,minecraft:grass,minecraft:snow_layer;12;village,biome_1' },
  { label: 'Bottomless Pit', settings: '3;2*minecraft:cobblestone,3*minecraft:dirt,minecraft:grass;1;village,biome_1' },
  { label: 'Desert', settings: '3;minecraft:bedrock,3*minecraft:stone,52*minecraft:sandstone,8*minecraft:sand;2;village,biome_1,decoration,stronghold,mineshaft,dungeon' },
  { label: 'Redstone Ready', settings: '3;minecraft:bedrock,3*minecraft:stone,52*minecraft:sandstone;2;' },
];

// FlatGeneratorInfo.getDefaultFlatGenerator verbatim:
// "3;minecraft:bedrock,2*minecraft:dirt,minecraft:grass;1;village".
export function defaultFlat() {
  return {
    version: 3, biome: 1,
    layers: [
      { count: 1, id: 7, meta: 0, minY: 0 },
      { count: 2, id: 3, meta: 0, minY: 1 },
      { count: 1, id: 2, meta: 0, minY: 3 },
    ],
    features: new Map([['village', new Map()]]),
  };
}

const ST_WATER = 9 << 4, ST_LAVA = 11 << 4;

export function createFlatGenerator(seed, opts) {
  const seedBig = typeof seed === 'bigint' ? seed : BigInt(typeof seed === 'string' ? seed : Math.trunc(Number(seed))); // string seeds keep full 64 bits
  let F = parseFlatString(opts && typeof opts.settings === 'string' ? opts.settings : '');
  if (!F) F = defaultFlat();
  const structuresOn = !opts || opts.structures !== false;

  // ChunkProviderFlat.<init> layer loop verbatim: cached states + the
  // thickness j (func_181544_b) and the all-air flag.
  const col = new Uint16Array(256);
  let thickness = 0, airRun = 0, anySolid = false;
  for (const L of F.layers) {
    const state = L.id === 0 ? 0 : (L.id << 4) | L.meta;
    if (state !== 0) {
      anySolid = true;
      for (let i = L.minY; i < L.minY + L.count; ++i) {
        if (i >= 0 && i < 256) col[i] = state;
      }
    }
    if (L.id === 0) airRun += L.count;
    else { thickness += L.count + airRun; airRun = 0; }
  }
  let topY = 0;
  for (let y = 255; y >= 0; --y) {
    if (col[y] !== 0) { topY = y; break; }
  }
  const hasDecoration = anySolid && F.features.has('decoration');
  const hasDungeons = F.features.has('dungeon');

  const flatCtx = {
    bio1: () => F.biome,
    bio4: (x, z, w, h) => new Int32Array(w * h).fill(F.biome),
    tag: 'flat:' + F.biome,
    avgGround: thickness, // provider.getAverageGroundLevel (func_181544_b)
  };
  const biomeAtXZ = () => F.biome;
  const heightAtXZ = () => topY;

  function popFlat(ox, oz, k, l) {
    const rnd = originRand(seedBig, k, l, ox, oz);
    const overlay = new Map();
    const key = (x, y, z) => x + ',' + y + ',' + z;
    const get = (x, y, z) => {
      const v = overlay.get(key(x, y, z));
      if (v !== undefined) return v;
      if (y < 0 || y > 255) return 0;
      return col[y];
    };
    let structPhase = false;
    const structKeys = new Set();
    const set = (x, y, z, s) => {
      const kk = key(x, y, z);
      overlay.set(kk, s);
      if (structPhase) structKeys.add(kk);
    };
    const rec = { chests: [], spawns: [], tiles: [], spawners: [], starts: [] };
    // Structures draw FIRST (ChunkProviderFlat.populate order mirrors
    // ChunkProviderGenerate: mineshaft, village, stronghold, scattered,
    // monuments), each gated by the flat feature flags.
    structPhase = true;
    let villageFlag = false;
    if (structuresOn) {
      const feat = F.features;
      if (feat.has('mineshaft')) structMineshaft(ox, oz, seedBig, rnd, get, set, rec);
      if (feat.has('village')) villageFlag = structVillage(ox, oz, seedBig, rnd, get, set, rec, flatCtx);
      if (feat.has('stronghold')) structStronghold(ox, oz, seedBig, rnd, get, set, rec, flatCtx);
      if (feat.has('biome_1')) structScattered(ox, oz, seedBig, rnd, get, set, rec, flatCtx);
      if (feat.has('oceanmonument')) structMonument(ox, oz, seedBig, rnd, get, set, rec, flatCtx);
    }
    structPhase = false;
    // Lakes (ChunkProviderFlat.populate 176-186 verbatim: village-flag and
    // 1/4 gates, lava height vs average-ground, literal 8/10 chances).
    if (F.features.has('lake') && !villageFlag && rnd.nextInt(4) === 0) {
      genLake(rnd, get, set,
        ox * 16 + rnd.nextInt(16) + 8, rnd.nextInt(256), oz * 16 + rnd.nextInt(16) + 8,
        ST_WATER, biomeAtXZ);
    }
    if (F.features.has('lava_lake') && !villageFlag && rnd.nextInt(8) === 0) {
      const ly = rnd.nextInt(rnd.nextInt(248) + 8);
      if (ly < thickness || rnd.nextInt(10) === 0) {
        genLake(rnd, get, set,
          ox * 16 + rnd.nextInt(16) + 8, ly, oz * 16 + rnd.nextInt(16) + 8,
          ST_LAVA, biomeAtXZ);
      }
    }
    if (hasDungeons) populateDungeons(ox, oz, rnd, get, set, rec);
    // Decoration (BiomeDecorator path, same calls as the default-terrain
    // pipeline minus lakes/dungeons/wells, which flat handles above).
    if (hasDecoration) {
      populateTreePreHook(ox, oz, rnd, get, set, biomeAtXZ);
      populateFloraPreHook(ox, oz, rnd, get, set, biomeAtXZ);
      oresInStream(rnd, get, set, ox * 16, oz * 16);
      populatePatches(ox, oz, rnd, get, set, biomeAtXZ);
      populateTrees(ox, oz, rnd, get, set, biomeAtXZ);
      populateFlora(ox, oz, rnd, get, set, biomeAtXZ);
      populatePostHook(ox, oz, rnd, get, set, biomeAtXZ);
      populateFreeze(ox, oz, get, set, biomeAtXZ);
    }
    const writes = [], structWrites = [];
    for (const [kk, s] of overlay) {
      const [x, y, z] = kk.split(',').map(Number);
      (structKeys.has(kk) ? structWrites : writes).push([x, y, z, s]);
    }
    return { writes, structWrites, chests: rec.chests, spawns: rec.spawns, tiles: rec.tiles, spawners: rec.spawners, starts: rec.starts };
  }

  function genChunk(cx, cz) {
    // Same 9-origin merge shape as the default provider (structWrites
    // first across origins, then main writes skipping struct cells).
    const secs = new Array(16).fill(null);
    for (let s = 0; s < 16; ++s) {
      // columns are flat-constant: every (lx,lz) shares the section slice
      let any = false;
      for (let i = 0; i < 16; ++i) if (col[(s << 4) + i] !== 0) { any = true; break; }
      if (any) {
        const sec = new Uint16Array(4096);
        for (let lz = 0; lz < 16; ++lz) for (let lx = 0; lx < 16; ++lx) {
          for (let ly = 0; ly < 16; ++ly) sec[(ly << 8) | (lz << 4) | lx] = col[(s << 4) + ly];
        }
        secs[s] = sec;
      }
    }
    const set = (x, y, z, state) => {
      if (y < 0 || y > 255) return;
      const lx = x - cx * 16, lz = z - cz * 16;
      if (lx < 0 || lx > 15 || lz < 0 || lz > 15) return;
      const i = ((y & 15) << 8) | ((lz & 15) << 4) | (lx & 15);
      let sec = secs[y >> 4];
      if (!sec) sec = secs[y >> 4] = new Uint16Array(4096);
      sec[i] = state;
    };
    const [k, l] = populateKL(seedBig);
    const origins = [];
    for (let nx = cx - 1; nx <= cx + 1; ++nx) for (let nz = cz - 1; nz <= cz + 1; ++nz) {
      origins.push(popFlat(nx, nz, k, l));
    }
    const structSet = new Set();
    for (const o of origins) {
      for (const [x, y, z] of (o.structWrites || [])) {
        if (x - cx * 16 >= 0 && x - cx * 16 < 16 && z - cz * 16 >= 0 && z - cz * 16 < 16) {
          structSet.add(x + ',' + y + ',' + z);
        }
      }
    }
    for (const o of origins) {
      for (const [x, y, z, s2] of (o.structWrites || [])) set(x, y, z, s2);
    }
    const skipped = new Set();
    for (const o of origins) {
      for (const [x, y, z, s2] of o.writes) {
        const kk = x + ',' + y + ',' + z;
        if (structSet.has(kk)) { skipped.add(kk); continue; }
        set(x, y, z, s2);
      }
    }
    const mergedChests = [], mergedSpawns = [], mergedTiles = [], mergedSpawners = [];
    const seenChest = new Set(), seenTile = new Set(), seenSpawn = new Set(), seenSpawner = new Set();
    for (const o of origins) {
      for (const ch of o.chests) {
        if (ch[0] - cx * 16 >= 0 && ch[0] - cx * 16 < 16 && ch[2] - cz * 16 >= 0 && ch[2] - cz * 16 < 16) {
          const kk = ch[0] + ',' + ch[1] + ',' + ch[2];
          if (skipped.has(kk) || seenChest.has(kk)) continue;
          seenChest.add(kk);
          mergedChests.push(ch);
        }
      }
      for (const sp of (o.spawns || [])) {
        if (sp.x - cx * 16 >= 0 && sp.x - cx * 16 < 16 && sp.z - cz * 16 >= 0 && sp.z - cz * 16 < 16) {
          const kk = sp.t + ':' + Math.round(sp.x * 2) + ',' + Math.round(sp.y * 2) + ',' + Math.round(sp.z * 2);
          if (seenSpawn.has(kk)) continue;
          seenSpawn.add(kk);
          mergedSpawns.push(sp);
        }
      }
      for (const t of (o.tiles || [])) {
        if (t[0] - cx * 16 >= 0 && t[0] - cx * 16 < 16 && t[2] - cz * 16 >= 0 && t[2] - cz * 16 < 16) {
          const kk = t[0] + ',' + t[1] + ',' + t[2];
          if (skipped.has(kk) || seenTile.has(kk)) continue;
          seenTile.add(kk);
          mergedTiles.push(t);
        }
      }
      for (const sp of (o.spawners || [])) {
        if (sp[0] - cx * 16 >= 0 && sp[0] - cx * 16 < 16 && sp[2] - cz * 16 >= 0 && sp[2] - cz * 16 < 16) {
          const kk = sp[0] + ',' + sp[1] + ',' + sp[2];
          if (seenSpawner.has(kk)) continue;
          seenSpawner.add(kk);
          mergedSpawners.push(sp);
        }
      }
    }
    // Starts this chunk owns, keyed by type (vanilla structures.starts).
    const starts = {};
    const seenStart = new Set();
    for (const o of origins) {
      for (const s2 of (o.starts || [])) {
        if ((s2.cx | 0) !== cx || (s2.cz | 0) !== cz) continue;
        const sk = s2.id + '|' + s2.cx + ',' + s2.cz;
        if (seenStart.has(sk)) continue;
        seenStart.add(sk);
        starts[s2.id] = makeStructureStart(s2.id, s2.cx, s2.cz, s2.bb);
      }
    }
    const biomes = new Uint8Array(256).fill(F.biome);
    return { sections: secs, biomes, chestLoot: mergedChests, spawns: mergedSpawns, tileLoot: mergedTiles, spawners: mergedSpawners, structures: { starts, References: {} } };
  }

  function findSpawn() {
    return { x: 8.5, y: thickness, z: 8.5 };
  }

  function nearestStronghold(x, z) {
    if (!structuresOn || !F.features.has('stronghold')) return null;
    let best = null, bd = Infinity;
    for (const c of strongholdCoords(flatCtx, seedBig)) {
      if (!c) continue;
      const bx = c.x * 16 + 8, bz = c.z * 16 + 8;
      const d = (bx - x) * (bx - x) + (bz - z) * (bz - z);
      if (d < bd) { bd = d; best = { x: bx, z: bz }; }
    }
    return best;
  }

  return {
    biomeAt: biomeAtXZ, heightAt: heightAtXZ, genChunk, findSpawn,
    monumentNear: () => false, nearestStronghold, seed,
    flat: F,
  };
}
