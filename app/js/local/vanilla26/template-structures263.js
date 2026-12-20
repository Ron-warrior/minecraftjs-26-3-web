// template-structures263.js — real 26.3 NBT templates for the single-template
// (non-jigsaw) structure families: shipwreck, ocean ruin, ruined portal,
// igloo, nether fossil, end city and woodland mansion.
//
// Each assembler ports the matching vanilla 26.3 class
// (ShipwreckPieces, OceanRuinPieces, RuinedPortalStructure, IglooPieces,
// NetherFossilPieces/Structure, EndCityPieces/Structure,
// WoodlandMansionPieces/Structure) and returns real template pieces that the
// generator paints with template263.placeTemplate().
//
// Piece positions use the template263 convention: `position` is the min
// corner of the rotated/mirrored box; `boundingBox` is inclusive
// [minX,minY,minZ,maxX,maxY,maxZ]; `mirror` is false, 'LEFT_RIGHT' or
// 'FRONT_BACK'.  Vanilla template positions and rotation pivots are converted
// to that convention with the exact vanilla transform math below.
//
// Data markers (structure_block with mode=DATA) are resolved into
// `piece.markers`: vanilla handleDataMarker loot tables, chest markers and
// structure mobs (shipwreck loot, ocean ruin chest/drowned, igloo chest, end
// city chests/shulkers/elytra frame, mansion chests/evoker/vindicator/allays).
// Use collectPieceMarkers(pieces) to read them.

import { JavaRandom } from '../../util/jrandom.js';
import {
  hasTemplatePack, tryLoadDefaultPackNode, listTemplateIds, getTemplate,
  getStructureDef, resolveId, transformedSize, placeTemplate,
  transformPosition,
} from './template263.js';

const NS = 'minecraft:';

export const TEMPLATE_PIECE_TYPES = [
  'minecraft:shipwreck',
  'minecraft:shipwreck_beached',
  'minecraft:ocean_ruin_cold',
  'minecraft:ocean_ruin_warm',
  'minecraft:ruined_portal',
  'minecraft:ruined_portal_desert',
  'minecraft:ruined_portal_jungle',
  'minecraft:ruined_portal_mountain',
  'minecraft:ruined_portal_nether',
  'minecraft:ruined_portal_ocean',
  'minecraft:ruined_portal_swamp',
  'minecraft:igloo',
  'minecraft:nether_fossil',
  'minecraft:end_city',
  'minecraft:mansion',
  'minecraft:woodland_mansion',
];

const PIECE_TYPE_SET = new Set(TEMPLATE_PIECE_TYPES);
// structure JSON file ids (mansion.json vs the mansion/woodland_mansion aliases)
const DEF_ID = { woodland_mansion: 'mansion' };

export function isTemplatePieceType(id) {
  return PIECE_TYPE_SET.has(NS + resolveId(id));
}

// ---- deterministic RNG helper (vanilla draw semantics) ------------------

function normalizeRng(env, start) {
  let r = env && env.rng;
  if (!r) {
    const seed = (env && env.seed !== undefined)
      ? env.seed
      : ((start.chunkX ?? start.ChunkX ?? 0) * 341873128712
        + (start.chunkZ ?? start.ChunkZ ?? 0) * 132897987541 + 263);
    r = new JavaRandom(seed);
  }
  const raw = r;
  return {
    nextInt(n) {
      if (n === undefined) {
        if (typeof raw.nextInt === 'function') {
          // CarverRandom forwards nextInt(undefined) to JavaRandom.next(32).
          try { return raw.nextInt(undefined) | 0; } catch { /* fall through */ }
        }
        if (raw.r && typeof raw.r.next === 'function') return raw.r.next(32) | 0;
        return Math.floor(nextFloat() * 4294967296) | 0;
      }
      n = n | 0;
      if (n <= 0) return 0;
      // IMPORTANT: n === 1 still consumes RNG bits in vanilla (next(31)).
      if (typeof raw.nextInt === 'function') return raw.nextInt(n);
      if (raw.r && typeof raw.r.nextInt === 'function') return raw.r.nextInt(n);
      return Math.floor(nextFloat() * n);
    },
    nextFloat() {
      if (typeof raw.nextFloat === 'function') return raw.nextFloat();
      if (typeof raw.nextDouble === 'function') return raw.nextDouble();
      return 0;
    },
    nextDouble() {
      if (typeof raw.nextDouble === 'function') return raw.nextDouble();
      // CarverRandom keeps its JavaRandom in .r; use exact 26+27 bit draw.
      if (raw.r && typeof raw.r.nextDouble === 'function') return raw.r.nextDouble();
      return typeof raw.nextFloat === 'function' ? raw.nextFloat() : 0;
    },
    nextBoolean() {
      if (typeof raw.nextBoolean === 'function') return !!raw.nextBoolean();
      if (raw.r && typeof raw.r.nextBoolean === 'function') return raw.r.nextBoolean();
      return (typeof raw.nextFloat === 'function' ? raw.nextFloat() : 0) < 0.5;
    },
  };
}

function nextInt(rng, n) { return rng.nextInt(n | 0); }
function nextIntInclusive(rng, min, max) { return min + nextInt(rng, max - min + 1); }
function nextFloat(rng) { return rng.nextFloat(); }
function nextDouble(rng) { return rng.nextDouble(); }
function nextBoolean(rng) { return rng.nextBoolean(); }
function utilShuffle(list, rng) {
  for (let i = list.length; i > 1; i--) {
    const j = nextInt(rng, i);
    const t = list[i - 1]; list[i - 1] = list[j]; list[j] = t;
  }
  return list;
}
function pickOf(rng, arr) { return arr[nextInt(rng, arr.length)]; }

// ---- template pack helpers ----------------------------------------------

function ensurePack() {
  if (hasTemplatePack()) return true;
  try { return tryLoadDefaultPackNode(); } catch { return false; }
}

let knownIds = null;
function templateExists(id) {
  if (!knownIds) {
    try { knownIds = new Set(listTemplateIds()); } catch { knownIds = new Set(); }
  }
  return knownIds.has(id) || knownIds.has(resolveId(id));
}

function tpl(id) {
  const rid = resolveId(id);
  const t = getTemplate(rid);
  if (t.name === undefined) t.name = rid;
  return t;
}

function defFor(id) {
  try {
    return getStructureDef(DEF_ID[id] || id) || null;
  } catch { return null; }
}

// ---- vanilla transform / bounding box math ------------------------------

function normMirror(m) {
  if (m === undefined || m === null || m === false || m === 0 || m === 'NONE') return 'NONE';
  if (m === true || m === 1) return 'LEFT_RIGHT';
  const s = String(m).trim().toLowerCase().replace(/^minecraft:/, '');
  if (s === 'left_right' || s === 'left-right') return 'LEFT_RIGHT';
  if (s === 'front_back' || s === 'front-back') return 'FRONT_BACK';
  return 'NONE';
}
function outMirror(m) {
  const n = normMirror(m);
  return n === 'NONE' ? false : n;
}
function normRot(r) { return ((r | 0) % 4 + 4) % 4; }

/** Exact StructureTemplate.transform(BlockPos, Mirror, Rotation, BlockPos pivot). */
function vTransform(pos, mirror, rotation, pivot) {
  let x = pos[0] | 0, y = pos[1] | 0, z = pos[2] | 0;
  const m = normMirror(mirror);
  let wasMirrored = true;
  if (m === 'LEFT_RIGHT') z = -z;
  else if (m === 'FRONT_BACK') x = -x;
  else wasMirrored = false;
  const px = pivot ? (pivot[0] | 0) : 0;
  const pz = pivot ? (pivot[2] | 0) : 0;
  switch (normRot(rotation)) {
    case 3: return [px - pz + z, y, px + pz - x];
    case 1: return [px + pz - z, y, pz - px + x];
    case 2: return [px + px - x, y, pz + pz - z];
    default: return wasMirrored ? [x, y, z] : [x, y, z];
  }
}

/** Exact StructureTemplate.getBoundingBox(position, rotation, pivot, mirror, size). */
function calcBBox(template, tpos, mirror, rotation, pivot) {
  const sz = template.size;
  const a = vTransform([0, 0, 0], mirror, rotation, pivot);
  const b = vTransform([sz[0] - 1, sz[1] - 1, sz[2] - 1], mirror, rotation, pivot);
  const x0 = tpos[0] + Math.min(a[0], b[0]);
  const x1 = tpos[0] + Math.max(a[0], b[0]);
  const y0 = tpos[1] + Math.min(a[1], b[1]);
  const y1 = tpos[1] + Math.max(a[1], b[1]);
  const z0 = tpos[2] + Math.min(a[2], b[2]);
  const z1 = tpos[2] + Math.max(a[2], b[2]);
  return [x0, y0, z0, x1, y1, z1];
}

/** Exact StructureTemplate.getZeroPositionWithTransform(zeroPos, mirror, rotation, sizeX, sizeZ). */
function zeroPosWithTransform(zeroPos, mirror, rotation, sizeX, sizeZ) {
  const m = normMirror(mirror);
  const sx = (sizeX | 0) - 1, sz = (sizeZ | 0) - 1;
  const mdx = m === 'FRONT_BACK' ? sx : 0;
  const mdz = m === 'LEFT_RIGHT' ? sz : 0;
  switch (normRot(rotation)) {
    case 3: return [zeroPos[0] + mdz, zeroPos[1], zeroPos[2] + sx - mdx];
    case 1: return [zeroPos[0] + sz - mdz, zeroPos[1], zeroPos[2] + mdx];
    case 2: return [zeroPos[0] + sx - mdx, zeroPos[1], zeroPos[2] + sz - mdz];
    default: return [zeroPos[0] + mdx, zeroPos[1], zeroPos[2] + mdz];
  }
}

// ---- geometry / directions ------------------------------------------------

function bbIntersects(a, b) {
  return a[0] <= b[3] && a[3] >= b[0]
    && a[1] <= b[4] && a[4] >= b[1]
    && a[2] <= b[5] && a[5] >= b[2];
}

/** Rotate an XZ vector clockwise (vanilla BlockPos.rotate / Direction.rotate). */
function rotXZ(x, z, rotation) {
  switch (normRot(rotation)) {
    case 1: return [-z, x];       // CLOCKWISE_90
    case 2: return [-x, -z];      // CLOCKWISE_180
    case 3: return [z, -x];       // COUNTERCLOCKWISE_90
    default: return [x, z];
  }
}

const DIRV = { north: [0, -1], south: [0, 1], west: [-1, 0], east: [1, 0] };
const OPP = { north: 'south', south: 'north', east: 'west', west: 'east' };
const CW = { north: 'east', east: 'south', south: 'west', west: 'north' };
const CCW = { north: 'west', west: 'south', south: 'east', east: 'north' };
const HORIZONTAL = ['north', 'east', 'south', 'west']; // Plane.HORIZONTAL order
const FROM_2D = ['south', 'west', 'north', 'east'];    // Direction.from2DDataValue

function rotDir(d, rotation) {
  const [x, z] = rotXZ(DIRV[d][0], DIRV[d][1], rotation);
  if (x === 0 && z === -1) return 'north';
  if (x === 0 && z === 1) return 'south';
  if (x === -1 && z === 0) return 'west';
  return 'east';
}
function relPos(pos, dir, n) {
  const d = DIRV[dir];
  return [pos[0] + d[0] * n, pos[1], pos[2] + d[1] * n];
}

// ---- piece helpers ---------------------------------------------------------

export function piecesBoundingBox(pieces) {
  if (!pieces || !pieces.length) return null;
  let x0 = Infinity, y0 = Infinity, z0 = Infinity;
  let x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
  for (const p of pieces) {
    const b = p.boundingBox;
    if (!b) continue;
    if (b[0] < x0) x0 = b[0];
    if (b[1] < y0) y0 = b[1];
    if (b[2] < z0) z0 = b[2];
    if (b[3] > x1) x1 = b[3];
    if (b[4] > y1) y1 = b[4];
    if (b[5] > z1) z1 = b[5];
  }
  if (!Number.isFinite(x0)) return null;
  return [x0, y0, z0, x1, y1, z1];
}

export function chooseRotationMirror(rng, allowMirror = true) {
  const r = normalizeRng(rng ? { rng } : {});
  return {
    rotation: nextInt(r, 4),
    mirror: allowMirror ? (nextBoolean(r) ? 'LEFT_RIGHT' : false) : false,
  };
}

/**
 * Public helper: build a piece from a template263 min-corner origin.
 * (Keep old signature: origin is the min corner of the rotated box.)
 */
export function makeTemplatePiece(templateId, origin, rotation, mirror, depth = 0, extra = {}) {
  const id = resolveId(templateId);
  const t = tpl(id);
  const rot = normRot(rotation);
  const s = transformedSize(t.size, rot);
  const ox = origin.x | 0, oy = origin.y | 0, oz = origin.z | 0;
  const bb = [ox, oy, oz, ox + s[0] - 1, oy + s[1] - 1, oz + s[2] - 1];
  const piece = {
    templateId: id,
    position: { x: ox, y: oy, z: oz },
    rotation: rot,
    mirror: outMirror(mirror),
    processors: extra.processors ?? null,
    projection: extra.projection || 'rigid',
    depth: depth | 0,
    boundingBox: bb,
    elementType: extra.elementType || 'piece',
    structureId: extra.structureId,
  };
  for (const k of ['sourcePool', 'feature', 'layers', 'components', 'markers', 'ignoreEntities',
    'keepJigsawBlocks', 'groundLevelDelta', 'overwrite']) {
    if (extra[k] !== undefined) piece[k] = extra[k];
  }
  return piece;
}

/**
 * Build a piece from a vanilla templatePosition + rotation pivot, converting
 * to the min-corner origin convention. Returns the piece (and pushes it when
 * `out` is an array).
 */
function vanillaPiece(out, templateId, tpos, rotation, mirror, pivot, extra = {}) {
  const id = resolveId(templateId);
  const t = tpl(id);
  const rot = normRot(rotation);
  const m = normMirror(mirror);
  const bb = calcBBox(t, tpos, m, rot, pivot);
  const piece = {
    templateId: id,
    position: { x: bb[0], y: bb[1], z: bb[2] },
    rotation: rot,
    mirror: outMirror(m),
    processors: extra.processors ?? null,
    projection: extra.projection || 'rigid',
    depth: extra.depth | 0,
    boundingBox: bb,
    elementType: extra.elementType || 'piece',
    structureId: extra.structureId,
    sourcePool: extra.sourcePool,
    templatePosition: { x: tpos[0] | 0, y: tpos[1] | 0, z: tpos[2] | 0 },
  };
  const reserved = new Set(['processors', 'projection', 'depth', 'elementType', 'structureId', 'sourcePool']);
  for (const k of Object.keys(extra)) {
    if (reserved.has(k)) continue;
    if (extra[k] !== undefined) piece[k] = extra[k];
  }
  if (Array.isArray(out)) out.push(piece);
  return piece;
}

/** Shift a piece (and its markers) in XZ; used to anchor S2 template starts on
 * the project's chunk-center start convention (cx*16+8, cz*16+8). */
function translatePiece(piece, dx, dz) {
  if (!piece || (dx === 0 && dz === 0)) return piece;
  piece.position.x += dx; piece.position.z += dz;
  if (piece.boundingBox) {
    piece.boundingBox[0] += dx; piece.boundingBox[3] += dx;
    piece.boundingBox[2] += dz; piece.boundingBox[5] += dz;
  }
  if (piece.templatePosition) { piece.templatePosition.x += dx; piece.templatePosition.z += dz; }
  if (Array.isArray(piece.markers)) {
    for (const m of piece.markers) {
      m.x += dx; m.z += dz;
      if (m.target) { m.target.x += dx; m.target.z += dz; }
    }
  }
  if (Array.isArray(piece.layers)) {
    for (const l of piece.layers) if (l.position) { l.position.x += dx; l.position.z += dz; }
  }
  return piece;
}
function centerDelta(piece, cx, cz) {
  const b = piece && piece.boundingBox;
  if (!b) return [0, 0];
  const centerX = Math.floor((b[0] + b[3] + 1) / 2);
  const centerZ = Math.floor((b[2] + b[5] + 1) / 2);
  return [cx * 16 + 8 - centerX, cz * 16 + 8 - centerZ];
}

// ---- data markers ---------------------------------------------------------

const LOOT_SHIP = {
  supply_chest: 'minecraft:chests/shipwreck_supply',
  map_chest: 'minecraft:chests/shipwreck_map',
  treasure_chest: 'minecraft:chests/shipwreck_treasure',
};

/** Transform structure_block DATA markers of a piece into world-space records. */
function scanMarkers(template, piece, kind, opts = {}) {
  const out = [];
  const rot = piece.rotation | 0;
  const mirror = piece.mirror || false;
  const base = piece.position;
  const sz = template.size;
  for (const b of template.blocks) {
    if (b.name !== 'structure_block') continue;
    const nbt = b.nbt;
    if (!nbt || typeof nbt.metadata !== 'string' || nbt.metadata.length === 0) continue;
    if (nbt.mode !== undefined && String(nbt.mode).toUpperCase() !== 'DATA') continue;
    const marker = nbt.metadata;
    const [dx, dy, dz] = transformPosition(b.x | 0, b.y | 0, b.z | 0, sz, rot, mirror);
    const x = base.x + dx, y = base.y + dy, z = base.z + dz;
    const rec = { marker, x, y, z, pieceTemplateId: piece.templateId };
    let handled = false;
    if (kind === 'shipwreck') {
      const lt = LOOT_SHIP[marker];
      if (lt) {
        rec.kind = 'chest'; rec.lootTable = lt;
        rec.target = { x, y: y - 1, z };
        handled = true;
      }
    } else if (kind === 'ocean_ruin') {
      if (marker === 'chest') {
        rec.kind = 'chest'; rec.block = 'minecraft:chest';
        rec.lootTable = opts.isLarge ? 'minecraft:chests/underwater_ruin_big' : 'minecraft:chests/underwater_ruin_small';
        rec.target = { x, y, z };
        rec.replaceMarker = true;
        handled = true;
      } else if (marker === 'drowned') {
        rec.kind = 'entity'; rec.entity = 'minecraft:drowned';
        rec.target = { x, y, z };
        rec.replaceMarker = true;
        handled = true;
      }
    } else if (kind === 'igloo') {
      if (marker === 'chest') {
        rec.kind = 'chest'; rec.lootTable = 'minecraft:chests/igloo_chest';
        rec.target = { x, y: y - 1, z };
        rec.replaceMarker = true; // marker becomes air
        handled = true;
      }
    } else if (kind === 'end_city') {
      if (marker.startsWith('Chest')) {
        rec.kind = 'chest'; rec.lootTable = 'minecraft:chests/end_city_treasure';
        rec.target = { x, y: y - 1, z };
        handled = true;
      } else if (marker.startsWith('Sentry')) {
        rec.kind = 'entity'; rec.entity = 'minecraft:shulker';
        rec.target = { x, y, z };
        handled = true;
      } else if (marker.startsWith('Elytra')) {
        rec.kind = 'entity'; rec.entity = 'minecraft:item_frame'; rec.item = 'minecraft:elytra';
        rec.facing = rotDir('south', rot);
        rec.target = { x, y, z };
        handled = true;
      }
    } else if (kind === 'mansion') {
      if (marker.startsWith('Chest')) {
        rec.kind = 'chest'; rec.block = 'minecraft:chest';
        rec.lootTable = 'minecraft:chests/woodland_mansion';
        let facing = 'north';
        if (marker === 'ChestWest') facing = rotDir('west', rot);
        else if (marker === 'ChestEast') facing = rotDir('east', rot);
        else if (marker === 'ChestSouth') facing = rotDir('south', rot);
        else if (marker === 'ChestNorth') facing = rotDir('north', rot);
        rec.facing = facing;
        rec.target = { x, y, z };
        rec.replaceMarker = true;
        handled = true;
      } else if (marker === 'Mage') {
        rec.kind = 'entity'; rec.entity = 'minecraft:evoker';
        rec.target = { x, y, z }; rec.replaceMarker = true; handled = true;
      } else if (marker === 'Warrior') {
        rec.kind = 'entity'; rec.entity = 'minecraft:vindicator';
        rec.target = { x, y, z }; rec.replaceMarker = true; handled = true;
      } else if (marker === 'Group of Allays') {
        rec.kind = 'entity'; rec.entity = 'minecraft:allay'; rec.countRange = [1, 3];
        rec.target = { x, y, z }; rec.replaceMarker = true; handled = true;
      }
    }
    if (handled) out.push(rec);
  }
  return out;
}

/** Flat list of world-space marker records for a piece list. */
export function collectPieceMarkers(pieces) {
  const out = [];
  for (const p of pieces || []) {
    if (Array.isArray(p.markers)) for (const m of p.markers) out.push(m);
  }
  return out;
}

// ---- processor specs -------------------------------------------------------

const IGNORE_STRUCTURE = [{ processor_type: 'minecraft:block_ignore', blocks: ['minecraft:structure_block'] }];
const IGNORE_STRUCTURE_AIR = [{
  processor_type: 'minecraft:block_ignore',
  blocks: ['minecraft:structure_block', 'minecraft:air'],
}];

function archRuleProcessor(candidateBlock, replacementBlock, lootTable) {
  return {
    processor_type: 'minecraft:capped',
    delegate: {
      processor_type: 'minecraft:rule',
      rules: [{
        input_predicate: { predicate_type: 'minecraft:block_match', block: `minecraft:${candidateBlock}` },
        location_predicate: { predicate_type: 'minecraft:always_true' },
        position_predicate: { predicate_type: 'minecraft:always_true' },
        output_state: { Name: `minecraft:${replacementBlock}` },
        block_entity_modifier: { type: 'minecraft:append_loot', loot_table: lootTable },
      }],
    },
    limit: { type: 'minecraft:constant', value: 5 },
  };
}

const WARM_SUSPICIOUS_PROCESSOR = archRuleProcessor('sand', 'suspicious_sand', 'minecraft:archaeology/ocean_ruin_warm');
const COLD_SUSPICIOUS_PROCESSOR = archRuleProcessor('gravel', 'suspicious_gravel', 'minecraft:archaeology/ocean_ruin_cold');

function oceanRuinProcessors(integrity, warm) {
  return [
    { processor_type: 'minecraft:block_rot', integrity },
    { processor_type: 'minecraft:block_ignore', blocks: ['minecraft:structure_block', 'minecraft:air'] },
    warm ? WARM_SUSPICIOUS_PROCESSOR : COLD_SUSPICIOUS_PROCESSOR,
  ];
}

function ruleReplace(sourceBlock, targetBlock, probability) {
  const input = probability === undefined
    ? { predicate_type: 'minecraft:block_match', block: `minecraft:${sourceBlock}` }
    : { predicate_type: 'minecraft:random_block_match', block: `minecraft:${sourceBlock}`, probability };
  return {
    input_predicate: input,
    location_predicate: { predicate_type: 'minecraft:always_true' },
    position_predicate: { predicate_type: 'minecraft:always_true' },
    output_state: { Name: `minecraft:${targetBlock}` },
  };
}

function ruinedPortalProcessors(properties, placement) {
  const list = [];
  list.push(properties.airPocket
    ? { processor_type: 'minecraft:block_ignore', blocks: ['minecraft:structure_block'] }
    : { processor_type: 'minecraft:block_ignore', blocks: ['minecraft:structure_block', 'minecraft:air'] });
  const rules = [];
  rules.push(ruleReplace('gold_block', 'air', 0.3));
  if (placement === 'on_ocean_floor') rules.push(ruleReplace('lava', 'magma_block'));
  else if (properties.cold) rules.push(ruleReplace('lava', 'netherrack'));
  else rules.push(ruleReplace('lava', 'magma_block', 0.2));
  if (!properties.cold) rules.push(ruleReplace('netherrack', 'magma_block', 0.07));
  list.push({ processor_type: 'minecraft:rule', rules });
  list.push({ processor_type: 'minecraft:block_age', mossiness: properties.mossiness });
  list.push({ processor_type: 'minecraft:protected_blocks', value: '#minecraft:features_cannot_replace' });
  list.push({ processor_type: 'minecraft:lava_submerged_block' });
  if (properties.replaceWithBlackstone) list.push({ processor_type: 'minecraft:blackstone_replace' });
  return list;
}

// ---- individual families ---------------------------------------------------

// ===== Shipwreck ============================================================

const SHIP_BEACHED = [
  'shipwreck/with_mast', 'shipwreck/sideways_full', 'shipwreck/sideways_fronthalf',
  'shipwreck/sideways_backhalf', 'shipwreck/rightsideup_full',
  'shipwreck/rightsideup_fronthalf', 'shipwreck/rightsideup_backhalf',
  'shipwreck/with_mast_degraded', 'shipwreck/rightsideup_full_degraded',
  'shipwreck/rightsideup_fronthalf_degraded', 'shipwreck/rightsideup_backhalf_degraded',
];
const SHIP_OCEAN = [
  'shipwreck/with_mast', 'shipwreck/upsidedown_full', 'shipwreck/upsidedown_fronthalf',
  'shipwreck/upsidedown_backhalf', 'shipwreck/sideways_full', 'shipwreck/sideways_fronthalf',
  'shipwreck/sideways_backhalf', 'shipwreck/rightsideup_full',
  'shipwreck/rightsideup_fronthalf', 'shipwreck/rightsideup_backhalf',
  'shipwreck/with_mast_degraded', 'shipwreck/upsidedown_full_degraded',
  'shipwreck/upsidedown_fronthalf_degraded', 'shipwreck/upsidedown_backhalf_degraded',
  'shipwreck/sideways_full_degraded', 'shipwreck/sideways_fronthalf_degraded',
  'shipwreck/sideways_backhalf_degraded', 'shipwreck/rightsideup_full_degraded',
  'shipwreck/rightsideup_fronthalf_degraded', 'shipwreck/rightsideup_backhalf_degraded',
];
const SHIP_PIVOT = [4, 0, 15];

function buildShipwreck(info, env, rng) {
  const def = defFor(info.id);
  const beached = def && def.is_beached !== undefined ? !!def.is_beached : info.id === 'shipwreck_beached';
  const rotation = nextInt(rng, 4); // Rotation.getRandom
  const list = beached ? SHIP_BEACHED : SHIP_OCEAN;
  const templateId = pickOf(rng, list);
  const t = tpl(templateId);
  const baseX = info.cx * 16, baseZ = info.cz * 16;
  const heightFn = env && env.terrainHeightAt;
  let y = info.baseY;
  if (typeof heightFn === 'function') {
    // ShipwreckPiece.postProcess height adjustment.
    let minY = Infinity, sum = 0, n = 0;
    for (let dz = 0; dz < t.size[2]; dz++) {
      for (let dx = 0; dx < t.size[0]; dx++) {
        const h = Math.floor(heightFn(baseX + dx, baseZ + dz));
        if (h < minY) minY = h;
        sum += h; n++;
      }
    }
    if (beached) y = minY - Math.floor(t.size[1] / 2) - nextInt(rng, 3);
    else y = n ? Math.floor(sum / n) : info.baseY;
  } else if (beached) {
    // Keep the vanilla draw (calculateBeachedPosition) even without terrain.
    nextInt(rng, 3);
  }
  const extra = {
    structureId: info.fullId,
    sourcePool: beached ? 'shipwreck_beached' : 'shipwreck',
    processors: IGNORE_STRUCTURE_AIR,
  };
  const piece = vanillaPiece(null, templateId, [baseX, y, baseZ], rotation, 'NONE', SHIP_PIVOT, extra);
  piece.markers = scanMarkers(t, piece, 'shipwreck');
  const [sdx, sdz] = centerDelta(piece, info.cx, info.cz);
  translatePiece(piece, sdx, sdz);
  return [piece];
}

// ===== Ocean ruin ===========================================================

const WARM_RUINS = [
  'underwater_ruin/warm_1', 'underwater_ruin/warm_2', 'underwater_ruin/warm_3', 'underwater_ruin/warm_4',
  'underwater_ruin/warm_5', 'underwater_ruin/warm_6', 'underwater_ruin/warm_7', 'underwater_ruin/warm_8',
];
const RUINS_BRICK = [1, 2, 3, 4, 5, 6, 7, 8].map((i) => `underwater_ruin/brick_${i}`);
const RUINS_CRACKED = [1, 2, 3, 4, 5, 6, 7, 8].map((i) => `underwater_ruin/cracked_${i}`);
const RUINS_MOSSY = [1, 2, 3, 4, 5, 6, 7, 8].map((i) => `underwater_ruin/mossy_${i}`);
const BIG_RUINS_BRICK = [1, 2, 3, 8].map((i) => `underwater_ruin/big_brick_${i}`);
const BIG_RUINS_CRACKED = [1, 2, 3, 8].map((i) => `underwater_ruin/big_cracked_${i}`);
const BIG_RUINS_MOSSY = [1, 2, 3, 8].map((i) => `underwater_ruin/big_mossy_${i}`);
const BIG_WARM_RUINS = [4, 5, 6, 7].map((i) => `underwater_ruin/big_warm_${i}`);

function oceanRuinY(env, info, x, z) {
  if (env && typeof env.terrainHeightAt === 'function') {
    const h = Math.floor(env.terrainHeightAt(x, z));
    if (Number.isFinite(h)) return h;
  }
  return info.baseY;
}

/** Cold ruin primary piece: brick/cracked/mossy layers at the same spot. */
function coldRuinPiece(info, tpos, rotation, isLarge, baseIntegrity) {
  const bricks = isLarge ? BIG_RUINS_BRICK : RUINS_BRICK;
  const cracked = isLarge ? BIG_RUINS_CRACKED : RUINS_CRACKED;
  const mossy = isLarge ? BIG_RUINS_MOSSY : RUINS_MOSSY;
  const idx = nextInt(info.rng, bricks.length);
  const layers = [
    { templateId: bricks[idx], integrity: baseIntegrity },
    { templateId: cracked[idx], integrity: 0.7 },
    { templateId: mossy[idx], integrity: 0.5 },
  ].map((l) => ({
    ...l,
    processors: oceanRuinProcessors(l.integrity, false),
  }));
  const parts = layers.map((l) => {
    const t = tpl(l.templateId);
    return { t, bb: calcBBox(t, tpos, 'NONE', rotation, [0, 0, 0]) };
  });
  let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
  for (const p of parts) {
    x0 = Math.min(x0, p.bb[0]); y0 = Math.min(y0, p.bb[1]); z0 = Math.min(z0, p.bb[2]);
    x1 = Math.max(x1, p.bb[3]); y1 = Math.max(y1, p.bb[4]); z1 = Math.max(z1, p.bb[5]);
  }
  const bb = [x0, y0, z0, x1, y1, z1];
  // A single piece carries the three vanilla layers so overlapping decorators
  // do not double-count as separate overlapping pieces. Paint both
  // piece.templateId (with piece.processors) and piece.layers for fidelity.
  const piece = {
    templateId: layers[0].templateId,
    position: { x: bb[0], y: bb[1], z: bb[2] },
    rotation: normRot(rotation),
    mirror: false,
    processors: layers[0].processors,
    projection: 'rigid',
    depth: 0,
    boundingBox: bb,
    elementType: 'piece',
    structureId: info.fullId,
    sourcePool: 'ocean_ruin_cold',
    templatePosition: { x: tpos[0] | 0, y: tpos[1] | 0, z: tpos[2] | 0 },
    layers: layers.map((l) => ({ ...l })),
    components: layers.map((l) => ({
      templateId: l.templateId,
      processors: l.processors,
      projection: 'rigid',
      elementType: 'single_pool_element',
      offset: [0, 0, 0],
      integrity: l.integrity,
    })),
    isLarge: !!isLarge,
  };
  // Markers come from the first layer (brick) and any layer that has them.
  const seen = new Set();
  const markers = [];
  for (const l of parts) {
    for (const m of scanMarkers(l.t, piece, 'ocean_ruin', { isLarge })) {
      const key = `${m.marker}|${m.x},${m.y},${m.z}`;
      if (seen.has(key)) continue;
      seen.add(key);
      markers.push(m);
    }
  }
  piece.markers = markers;
  return piece;
}

function warmRuinPiece(info, tpos, rotation, isLarge, baseIntegrity) {
  const templateId = isLarge ? pickOf(info.rng, BIG_WARM_RUINS) : pickOf(info.rng, WARM_RUINS);
  const t = tpl(templateId);
  const piece = vanillaPiece(null, templateId, tpos, rotation, 'NONE', [0, 0, 0], {
    structureId: info.fullId,
    sourcePool: 'ocean_ruin_warm',
    processors: oceanRuinProcessors(baseIntegrity, true),
    isLarge: !!isLarge,
  });
  piece.markers = scanMarkers(t, piece, 'ocean_ruin', { isLarge });
  return piece;
}

function oceanRuinAllPositions(rng, origin) {
  const p = [];
  const off = (dx, dy, dz) => [origin[0] + dx, origin[1] + dy, origin[2] + dz];
  p.push(off(-16 + nextIntInclusive(rng, 1, 8), 0, 16 + nextIntInclusive(rng, 1, 7)));
  p.push(off(-16 + nextIntInclusive(rng, 1, 8), 0, nextIntInclusive(rng, 1, 7)));
  p.push(off(-16 + nextIntInclusive(rng, 1, 8), 0, -16 + nextIntInclusive(rng, 4, 8)));
  p.push(off(nextIntInclusive(rng, 1, 7), 0, 16 + nextIntInclusive(rng, 1, 7)));
  p.push(off(nextIntInclusive(rng, 1, 7), 0, -16 + nextIntInclusive(rng, 4, 6)));
  p.push(off(16 + nextIntInclusive(rng, 1, 7), 0, 16 + nextIntInclusive(rng, 3, 8)));
  p.push(off(16 + nextIntInclusive(rng, 1, 7), 0, nextIntInclusive(rng, 1, 7)));
  p.push(off(16 + nextIntInclusive(rng, 1, 7), 0, -16 + nextIntInclusive(rng, 4, 8)));
  return p;
}

function addOceanRuinPiece(pieces, info, warm, tpos, rotation, isLarge, baseIntegrity) {
  // OceanRuinPiece.postProcess: templatePosition.y = height at (x,z) + scan.
  const y = oceanRuinY(info.env, info, tpos[0], tpos[2]);
  const pos = [tpos[0], y, tpos[2]];
  let piece;
  if (warm) piece = warmRuinPiece(info, pos, rotation, isLarge, baseIntegrity);
  else piece = coldRuinPiece(info, pos, rotation, isLarge, baseIntegrity);
  pieces.push(piece);
  return piece;
}

function buildOceanRuin(info, env, rng) {
  info.rng = rng;
  info.env = env;
  const def = defFor(info.id);
  const warm = def && def.biome_temp ? String(def.biome_temp).toLowerCase() === 'warm' : info.id.includes('_warm');
  const largeProbability = def && def.large_probability !== undefined ? Number(def.large_probability) : 0.3;
  const clusterProbability = def && def.cluster_probability !== undefined ? Number(def.cluster_probability) : 0.9;
  const rotation = nextInt(rng, 4);
  const base = [info.cx * 16, 90, info.cz * 16];
  const isLarge = nextFloat(rng) <= largeProbability;
  const baseIntegrity = isLarge ? 0.9 : 0.8;
  const pieces = [];
  addOceanRuinPiece(pieces, info, warm, base, rotation, isLarge, baseIntegrity);
  if (isLarge && nextFloat(rng) <= clusterProbability) {
    const parentPos = [base[0], 90, base[2]];
    const relCorner = vTransform([15, 0, 15], 'NONE', rotation, [0, 0, 0]);
    const parentCorner = [parentPos[0] + relCorner[0], 90, parentPos[2] + relCorner[2]];
    const parentBB = [
      Math.min(parentPos[0], parentCorner[0]), 90, Math.min(parentPos[2], parentCorner[2]),
      Math.max(parentPos[0], parentCorner[0]), 90, Math.max(parentPos[2], parentCorner[2]),
    ];
    const parentBottomLeft = [parentBB[0], 90, parentBB[2]];
    const positions = oceanRuinAllPositions(rng, parentBottomLeft);
    const ruins = nextIntInclusive(rng, 4, 8);
    for (let i = 0; i < ruins; i++) {
      if (positions.length === 0) continue;
      const idx = nextInt(rng, positions.length);
      const pos = positions.splice(idx, 1)[0];
      const nextRotation = nextInt(rng, 4);
      const relN = vTransform([5, 0, 6], 'NONE', nextRotation, [0, 0, 0]);
      const nx0 = Math.min(pos[0], pos[0] + relN[0]), nz0 = Math.min(pos[2], pos[2] + relN[2]);
      const nx1 = Math.max(pos[0], pos[0] + relN[0]), nz1 = Math.max(pos[2], pos[2] + relN[2]);
      const nextBB = [nx0, 90, nz0, nx1, 90, nz1];
      if (!bbIntersects(nextBB, parentBB)) {
        addOceanRuinPiece(pieces, info, warm, pos, nextRotation, false, 0.8);
      }
    }
  }
  const [odx, odz] = centerDelta(pieces[0], info.cx, info.cz);
  for (const p of pieces) translatePiece(p, odx, odz);
  return pieces;
}

// ===== Ruined portal ========================================================

const PORTAL_NORMAL = [
  'ruined_portal/portal_1', 'ruined_portal/portal_2', 'ruined_portal/portal_3', 'ruined_portal/portal_4',
  'ruined_portal/portal_5', 'ruined_portal/portal_6', 'ruined_portal/portal_7', 'ruined_portal/portal_8',
  'ruined_portal/portal_9', 'ruined_portal/portal_10',
];
const PORTAL_GIANT = ['ruined_portal/giant_portal_1', 'ruined_portal/giant_portal_2', 'ruined_portal/giant_portal_3'];

function coldBiome(env, x, y, z) {
  if (!env) return false;
  if (typeof env.coldAt === 'function') { try { return !!env.coldAt(x, y, z); } catch { /* ignore */ } }
  if (typeof env.cold === 'boolean') return env.cold;
  const b = typeof env.biome === 'string' ? env.biome.toLowerCase() : '';
  return /(snow|ice|frozen|taiga|tundra|grove|peak|glacier|cold|mountain)/.test(b);
}

function buildRuinedPortal(info, env, rng) {
  const def = defFor(info.id);
  const setups = def && Array.isArray(def.setups) && def.setups.length ? def.setups : [{
    placement: 'on_land_surface', air_pocket_probability: 0, mossiness: 0.2, overgrown: false,
    vines: false, can_be_cold: true, replace_with_blackstone: false, weight: 1,
  }];
  let setup;
  if (setups.length > 1) {
    let total = 0;
    for (const s of setups) total += Number(s.weight ?? 1);
    let pick = nextFloat(rng);
    setup = null;
    for (const s of setups) {
      pick -= Number(s.weight ?? 1) / total;
      if (pick < 0) { setup = s; break; }
    }
    if (!setup) setup = setups[setups.length - 1];
  } else {
    setup = setups[0];
  }
  const airLimit = Number(setup.air_pocket_probability ?? 0);
  const airPocket = airLimit === 0 ? false : airLimit === 1 ? true : nextFloat(rng) < airLimit;
  let templateId;
  if (nextFloat(rng) < 0.05) templateId = PORTAL_GIANT[nextInt(rng, PORTAL_GIANT.length)];
  else templateId = PORTAL_NORMAL[nextInt(rng, PORTAL_NORMAL.length)];
  const t = tpl(templateId);
  const rotation = nextInt(rng, 4);
  const mirror = nextFloat(rng) < 0.5 ? 'NONE' : 'FRONT_BACK';
  const pivot = [Math.floor(t.size[0] / 2), 0, Math.floor(t.size[2] / 2)];
  const baseX = info.cx * 16, baseZ = info.cz * 16;
  const bbAt0 = calcBBox(t, [baseX, 0, baseZ], mirror, rotation, pivot);
  const centerX = bbAt0[0] + Math.floor((bbAt0[3] - bbAt0[0] + 1) / 2);
  const centerZ = bbAt0[2] + Math.floor((bbAt0[5] - bbAt0[2] + 1) / 2);
  const ySpan = bbAt0[4] - bbAt0[1] + 1;
  const heightFn = env && env.terrainHeightAt;
  const hasHeight = typeof heightFn === 'function';
  const surfaceYAtCenter = hasHeight ? Math.floor(heightFn(centerX, centerZ)) - 1 : info.baseY;
  const placement = String(setup.placement || 'on_land_surface').toLowerCase();
  const minY = ((env && Number.isFinite(env.minY)) ? (env.minY | 0) : -64) + 15;
  let newY;
  if (placement === 'in_nether') {
    if (airPocket) newY = nextIntInclusive(rng, 32, 100);
    else if (nextFloat(rng) < 0.5) newY = nextIntInclusive(rng, 27, 29);
    else newY = nextIntInclusive(rng, 29, 100);
  } else if (placement === 'in_mountain') {
    const maxY = surfaceYAtCenter - ySpan;
    newY = 70 < maxY ? nextIntInclusive(rng, 70, maxY) : maxY;
  } else if (placement === 'underground') {
    const maxY = surfaceYAtCenter - ySpan;
    newY = minY < maxY ? nextIntInclusive(rng, minY, maxY) : maxY;
  } else if (placement === 'partly_buried') {
    newY = surfaceYAtCenter - ySpan + nextIntInclusive(rng, 2, 8);
  } else {
    newY = surfaceYAtCenter;
  }
  let projectedY = newY;
  if (hasHeight) {
    // findSuitableY: project down until 3 of the 4 bbox corners are solid.
    const corners = [
      [bbAt0[0], bbAt0[2]], [bbAt0[3], bbAt0[2]], [bbAt0[0], bbAt0[5]], [bbAt0[3], bbAt0[5]],
    ];
    const tops = corners.map(([x, z]) => Math.floor(heightFn(x, z)) - 1).sort((a, b) => b - a);
    projectedY = Math.min(newY, tops[2]);
    if (projectedY < minY) projectedY = minY;
  }
  const cold = !!setup.can_be_cold && coldBiome(env, baseX, projectedY, baseZ);
  const properties = {
    cold,
    mossiness: Number(setup.mossiness ?? 0),
    airPocket,
    overgrown: !!setup.overgrown,
    vines: !!setup.vines,
    replaceWithBlackstone: !!setup.replace_with_blackstone,
  };
  const piece = vanillaPiece(null, templateId, [baseX, projectedY, baseZ], rotation, mirror, pivot, {
    structureId: info.fullId,
    sourcePool: info.id,
    processors: ruinedPortalProcessors(properties, placement),
    properties,
    verticalPlacement: placement,
    airPocket,
  });
  const [pdx, pdz] = centerDelta(piece, info.cx, info.cz);
  translatePiece(piece, pdx, pdz);
  return [piece];
}

// ===== Igloo ================================================================

const IGLOO_PIVOTS = {
  'igloo/top': [3, 5, 5],
  'igloo/middle': [1, 3, 1],
  'igloo/bottom': [3, 6, 7],
};
const IGLOO_OFFSETS = {
  'igloo/top': [0, 0, 0],
  'igloo/middle': [2, -3, 4],
  'igloo/bottom': [0, -3, -2],
};

function iglooPiece(info, env, rotation, templateId, baseX, baseZ, depthDown) {
  const off = IGLOO_OFFSETS[templateId];
  const pivot = IGLOO_PIVOTS[templateId];
  const tposX = baseX + off[0];
  const tposZ = baseZ + off[2];
  const tposY0 = 90 + off[1] - depthDown; // pre-postProcess position
  let y;
  if (env && typeof env.terrainHeightAt === 'function') {
    // entrancePos = templatePosition + calculateRelativePosition(settings, (3-off.x, 0, -off.z))
    const rel = vTransform([3 - off[0], 0, -off[2]], 'NONE', rotation, pivot);
    const h = Math.floor(env.terrainHeightAt(baseX + rel[0], baseZ + rel[2]));
    y = tposY0 + (h - 90 - 1);
  } else {
    y = info.baseY + off[1] - depthDown;
  }
  const piece = vanillaPiece(null, templateId, [tposX, y, tposZ], rotation, 'NONE', pivot, {
    structureId: info.fullId,
    sourcePool: 'igloo',
    processors: IGNORE_STRUCTURE,
    liquidSettings: 'IGNORE_WATERLOGGING',
  });
  piece.markers = scanMarkers(tpl(templateId), piece, 'igloo');
  return piece;
}

function buildIgloo(info, env, rng) {
  const baseX = info.cx * 16, baseZ = info.cz * 16;
  const rotation = nextInt(rng, 4);
  const pieces = [];
  if (nextDouble(rng) < 0.5) {
    const depth = nextInt(rng, 8) + 4;
    pieces.push(iglooPiece(info, env, rotation, 'igloo/bottom', baseX, baseZ, depth * 3));
    for (let i = 0; i < depth - 1; i++) {
      pieces.push(iglooPiece(info, env, rotation, 'igloo/middle', baseX, baseZ, i * 3));
    }
  }
  pieces.push(iglooPiece(info, env, rotation, 'igloo/top', baseX, baseZ, 0));
  const [idx, idz] = centerDelta(pieces[pieces.length - 1], info.cx, info.cz);
  for (const p of pieces) translatePiece(p, idx, idz);
  return pieces;
}

// ===== Nether fossil ========================================================

const FOSSILS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14].map((i) => `nether_fossils/fossil_${i}`);

function buildNetherFossil(info, env, rng) {
  const def = defFor('nether_fossil');
  const baseX = info.cx * 16 + nextInt(rng, 16);
  const baseZ = info.cz * 16 + nextInt(rng, 16);
  // HeightProvider sample (uniform absolute 32 .. below_top 2) on the dimension.
  const minWorldY = (env && Number.isFinite(env.minY)) ? (env.minY | 0) : 0;
  const worldHeight = (env && Number.isFinite(env.height)) ? (env.height | 0) : 256;
  let lo = 32, hi = minWorldY + worldHeight - 1 - 2;
  const hp = def && def.height;
  if (hp && hp.min_inclusive && Number.isFinite(hp.min_inclusive.absolute)) lo = hp.min_inclusive.absolute | 0;
  if (hp && hp.max_inclusive) {
    if (Number.isFinite(hp.max_inclusive.below_top)) hi = minWorldY + worldHeight - 1 - (hp.max_inclusive.below_top | 0);
    else if (Number.isFinite(hp.max_inclusive.absolute)) hi = hp.max_inclusive.absolute | 0;
  }
  if (hi < lo) hi = lo;
  let y = nextIntInclusive(rng, lo, hi);
  const seaLevel = (env && Number.isFinite(env.seaLevel)) ? (env.seaLevel | 0) : 32;
  if (env && typeof env.terrainHeightAt === 'function') {
    const top = Math.floor(env.terrainHeightAt(baseX, baseZ)) - 1;
    if (Number.isFinite(top)) y = Math.min(y, top);
  }
  if (y <= seaLevel) return [];
  const rotation = nextInt(rng, 4); // Rotation.getRandom first
  const templateId = pickOf(rng, FOSSILS);
  const piece = vanillaPiece(null, templateId, [baseX, y, baseZ], rotation, 'NONE', [0, 0, 0], {
    structureId: info.fullId,
    sourcePool: 'nether_fossils',
    processors: IGNORE_STRUCTURE_AIR,
  });
  return [piece];
}

// ===== End city =============================================================

function ecPieces(templateId, overwrite) {
  return overwrite ? IGNORE_STRUCTURE : IGNORE_STRUCTURE_AIR;
}

function endCityInternal(rng) {
  const pieces = []; // globally committed pieces (vanilla `pieces` from startHouseTower)
  let shipCreated = false;

  const makeInternal = (templateId, tpos, rotation, overwrite) => {
    const rotationN = normRot(rotation);
    const bb = calcBBox(tpl(templateId), tpos, 'NONE', rotationN, [0, 0, 0]);
    return {
      templateId, tpos: [tpos[0] | 0, tpos[1] | 0, tpos[2] | 0], rotation: rotationN,
      overwrite: !!overwrite, boundingBox: bb, genDepth: 0,
    };
  };

  // EndCityPieces.addPiece: parent.template.calculateConnectedPosition(...)
  const emit = (list, parent, offset, name, rotation, overwrite) => {
    const templateId = 'end_city/' + name;
    const child = makeInternal(templateId, parent.tpos, rotation, overwrite);
    const a = vTransform(offset, 'NONE', parent.rotation, [0, 0, 0]);
    const b = vTransform([0, 0, 0], 'NONE', child.rotation, [0, 0, 0]);
    child.tpos = [parent.tpos[0] + a[0] - b[0], parent.tpos[1] + a[1] - b[1], parent.tpos[2] + a[2] - b[2]];
    child.boundingBox = calcBBox(tpl(templateId), child.tpos, 'NONE', child.rotation, [0, 0, 0]);
    return child;
  };
  const addHelper = (list, piece) => { list.push(piece); return piece; };

  // Vanilla StructurePiece.findCollisionPiece: first intersecting piece.
  const findCollisionPiece = (list, box) => {
    for (const p of list) if (bbIntersects(p.boundingBox, box)) return p;
    return null;
  };

  // recursiveChildren: searches the list passed in (global at top level,
  // parent batch list for nested calls), commits the whole batch on success.
  const recursive = (gen, genDepth, parent, offset, targetList) => {
    if (genDepth > 8) return false;
    const childPieces = [];
    if (!gen.generate(genDepth, parent, offset, childPieces)) return false;
    const childTag = nextInt(rng) | 0; // random.nextInt() (signed 32-bit)
    let collision = false;
    for (const child of childPieces) {
      child.genDepth = childTag;
      const hit = findCollisionPiece(targetList, child.boundingBox);
      if (hit && hit.genDepth !== parent.genDepth) { collision = true; break; }
    }
    if (collision) return false;
    for (const c of childPieces) targetList.push(c);
    return true;
  };

  const TOWER_BRIDGES = [
    [0, [1, -1, 0]], [1, [6, -1, 1]], [3, [0, -1, 5]], [2, [5, -1, 6]],
  ];
  const FAT_TOWER_BRIDGES = [
    [0, [4, -1, 0]], [1, [12, -1, 4]], [3, [0, -1, 8]], [2, [8, -1, 12]],
  ];

  const TOWER_BRIDGE = {
    generate(genDepth, parent, offset, list) {
      const rotation = parent.rotation;
      const bridgeLength = nextInt(rng, 4) + 1;
      let last = addHelper(list, emit(list, parent, [0, 0, -4], 'bridge_piece', rotation, true));
      last.genDepth = -1;
      let nextY = 0;
      for (let i = 0; i < bridgeLength; i++) {
        if (nextBoolean(rng)) {
          last = addHelper(list, emit(list, last, [0, nextY, -4], 'bridge_piece', rotation, true));
          nextY = 0;
        } else {
          if (nextBoolean(rng)) {
            last = addHelper(list, emit(list, last, [0, nextY, -4], 'bridge_steep_stairs', rotation, true));
          } else {
            last = addHelper(list, emit(list, last, [0, nextY, -8], 'bridge_gentle_stairs', rotation, true));
          }
          nextY = 4;
        }
      }
      if (!shipCreated && nextInt(rng, 10 - genDepth) === 0) {
        addHelper(list, emit(list, last, [-8 + nextInt(rng, 8), nextY, -70 + nextInt(rng, 10)], 'ship', rotation, true));
        shipCreated = true;
      } else if (!recursive(HOUSE_TOWER, genDepth + 1, last, [-3, nextY + 1, -11], list)) {
        return false;
      }
      last = addHelper(list, emit(list, last, [4, nextY, 0], 'bridge_end', (rotation + 2) % 4, true));
      last.genDepth = -1;
      return true;
    },
  };

  const FAT_TOWER = {
    generate(genDepth, parent, offset, list) {
      const rotation = parent.rotation;
      let last = addHelper(list, emit(list, parent, [-3, 4, -3], 'fat_tower_base', rotation, true));
      last = addHelper(list, emit(list, last, [0, 4, 0], 'fat_tower_middle', rotation, true));
      for (let i = 0; i < 2 && nextInt(rng, 3) !== 0; i++) {
        last = addHelper(list, emit(list, last, [0, 8, 0], 'fat_tower_middle', rotation, true));
        for (const [addRot, off] of FAT_TOWER_BRIDGES) {
          if (nextBoolean(rng)) {
            const bridgeStart = addHelper(list, emit(list, last, off, 'bridge_end', (rotation + addRot) % 4, true));
            recursive(TOWER_BRIDGE, genDepth + 1, bridgeStart, [0, 0, 0], list);
          }
        }
      }
      addHelper(list, emit(list, last, [-2, 8, -2], 'fat_tower_top', rotation, true));
      return true;
    },
  };

  const TOWER = {
    generate(genDepth, parent, offset, list) {
      const rotation = parent.rotation;
      let last = addHelper(list, emit(list, parent, [3 + nextInt(rng, 2), -3, 3 + nextInt(rng, 2)], 'tower_base', rotation, true));
      last = addHelper(list, emit(list, last, [0, 7, 0], 'tower_piece', rotation, true));
      let bridgePiece = nextInt(rng, 3) === 0 ? last : null;
      const towerHeight = 1 + nextInt(rng, 3);
      for (let i = 0; i < towerHeight; i++) {
        last = addHelper(list, emit(list, last, [0, 4, 0], 'tower_piece', rotation, true));
        if (i < towerHeight - 1 && nextBoolean(rng)) bridgePiece = last;
      }
      if (bridgePiece !== null) {
        for (const [addRot, off] of TOWER_BRIDGES) {
          if (nextBoolean(rng)) {
            const bridgeStart = addHelper(list, emit(list, bridgePiece, off, 'bridge_end', (rotation + addRot) % 4, true));
            recursive(TOWER_BRIDGE, genDepth + 1, bridgeStart, [0, 0, 0], list);
          }
        }
        addHelper(list, emit(list, last, [-1, 4, -1], 'tower_top', rotation, true));
      } else {
        if (genDepth !== 7) return recursive(FAT_TOWER, genDepth + 1, last, [0, 0, 0], list);
        addHelper(list, emit(list, last, [-1, 4, -1], 'tower_top', rotation, true));
      }
      return true;
    },
  };

  const HOUSE_TOWER = {
    generate(genDepth, parent, offset, list) {
      if (genDepth > 8) return false;
      const rotation = parent.rotation;
      let last = addHelper(list, emit(list, parent, offset, 'base_floor', rotation, true));
      const numFloors = nextInt(rng, 3);
      if (numFloors === 0) {
        addHelper(list, emit(list, last, [-1, 4, -1], 'base_roof', rotation, true));
      } else if (numFloors === 1) {
        last = addHelper(list, emit(list, last, [-1, 0, -1], 'second_floor_2', rotation, false));
        last = addHelper(list, emit(list, last, [-1, 8, -1], 'second_roof', rotation, false));
        recursive(TOWER, genDepth + 1, last, [0, 0, 0], list);
      } else if (numFloors === 2) {
        last = addHelper(list, emit(list, last, [-1, 0, -1], 'second_floor_2', rotation, false));
        last = addHelper(list, emit(list, last, [-1, 4, -1], 'third_floor_2', rotation, false));
        last = addHelper(list, emit(list, last, [-1, 8, -1], 'third_roof', rotation, true));
        recursive(TOWER, genDepth + 1, last, [0, 0, 0], list);
      }
      return true;
    },
  };

  const start = (origin, rotation) => {
    let last = makeInternal('end_city/base_floor', origin, rotation, true);
    pieces.push(last);
    // addPiece: child templatePosition = parent.templatePosition + connected position
    const chain = (parent, off, name, overwrite) => {
      const child = emit([], parent, off, name, rotation, overwrite);
      pieces.push(child);
      return child;
    };
    last = chain(last, [-1, 0, -1], 'second_floor_1', false);
    last = chain(last, [-1, 4, -1], 'third_floor_1', false);
    last = chain(last, [-1, 8, -1], 'third_roof', true);
    shipCreated = false;
    recursive(TOWER, 1, last, [0, 0, 0], pieces);
    return pieces;
  };

  return { start, pieces };
}

function buildEndCity(info, env, rng) {
  const blockX = info.cx * 16 + 7, blockZ = info.cz * 16 + 7;
  const rotation = nextInt(rng, 4);
  let y;
  if (env && typeof env.terrainHeightAt === 'function') {
    const [ox, oz] = [[5, 5], [-5, 5], [-5, -5], [5, -5]][rotation];
    const h = (x, z) => Math.floor(env.terrainHeightAt(x, z)) - 1;
    y = Math.min(h(blockX, blockZ), h(blockX + ox, blockZ), h(blockX, blockZ + oz), h(blockX + ox, blockZ + oz));
  } else {
    y = info.baseY;
  }
  if (y < 60) return [];
  const builder = endCityInternal(rng);
  const internal = builder.start([blockX, y, blockZ], rotation);
  const out = [];
  for (const ip of internal) {
    const t = tpl(ip.templateId);
    const piece = vanillaPiece(out, ip.templateId, ip.tpos, ip.rotation, 'NONE', [0, 0, 0], {
      structureId: info.fullId,
      sourcePool: 'end_city',
      processors: ecPieces(ip.templateId, ip.overwrite),
      ignoreEntities: true,
      overwrite: ip.overwrite,
      genDepth: ip.genDepth,
      depth: 0,
    });
    piece.markers = scanMarkers(t, piece, 'end_city');
  }
  return out;
}

// ===== Woodland mansion =====================================================

class SimpleGrid {
  constructor(width, height, outside) {
    this.width = width;
    this.height = height;
    this.outside = outside;
    this.cells = new Int32Array(width * height);
  }
  set(x, y, v) {
    if (x >= 0 && x < this.width && y >= 0 && y < this.height) this.cells[x * this.height + y] = v | 0;
  }
  setArea(x0, y0, x1, y1, v) {
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) this.set(x, y, v);
  }
  get(x, y) {
    return (x >= 0 && x < this.width && y >= 0 && y < this.height)
      ? this.cells[x * this.height + y] : this.outside;
  }
  setIf(x, y, ifValue, value) {
    if (this.get(x, y) === ifValue) this.set(x, y, value);
  }
  edgesTo(x, y, v) {
    return this.get(x - 1, y) === v || this.get(x + 1, y) === v
      || this.get(x, y + 1) === v || this.get(x, y - 1) === v;
  }
}

const M_ROOM_1x1 = 65536;
const M_ROOM_1x2 = 131072;
const M_ROOM_2x2 = 262144;
const M_ORIGIN = 1048576;
const M_DOOR = 2097152;
const M_STAIRS = 4194304;
const M_CORRIDOR = 8388608;

function isHouse(grid, x, y) {
  const v = grid.get(x, y);
  return v === 1 || v === 2 || v === 3 || v === 4;
}

class MansionGrid {
  constructor(rng) {
    this.random = rng;
    this.entranceX = 7;
    this.entranceY = 4;
    this.baseGrid = new SimpleGrid(11, 11, 5);
    this.baseGrid.setArea(7, 4, 8, 5, 3);
    this.baseGrid.setArea(6, 4, 6, 5, 2);
    this.baseGrid.setArea(9, 2, 10, 7, 5);
    this.baseGrid.setArea(8, 2, 8, 3, 1);
    this.baseGrid.setArea(8, 6, 8, 7, 1);
    this.baseGrid.set(6, 3, 1);
    this.baseGrid.set(6, 6, 1);
    this.baseGrid.setArea(0, 0, 11, 1, 5);
    this.baseGrid.setArea(0, 9, 11, 11, 5);
    this.recursiveCorridor(this.baseGrid, 7, 2, 'west', 6);
    this.recursiveCorridor(this.baseGrid, 7, 7, 'west', 6);
    this.recursiveCorridor(this.baseGrid, 5, 3, 'west', 3);
    this.recursiveCorridor(this.baseGrid, 5, 6, 'west', 3);
    while (this.cleanEdges(this.baseGrid)) { /* repeat */ }
    this.floorRooms = [new SimpleGrid(11, 11, 5), new SimpleGrid(11, 11, 5), new SimpleGrid(11, 11, 5)];
    this.identifyRooms(this.baseGrid, this.floorRooms[0]);
    this.identifyRooms(this.baseGrid, this.floorRooms[1]);
    this.floorRooms[0].setArea(8, 4, 8, 5, M_CORRIDOR);
    this.floorRooms[1].setArea(8, 4, 8, 5, M_CORRIDOR);
    this.thirdFloorGrid = new SimpleGrid(this.baseGrid.width, this.baseGrid.height, 5);
    this.setupThirdFloor();
    this.identifyRooms(this.thirdFloorGrid, this.floorRooms[2]);
  }

  isRoomId(grid, x, y, floor, roomId) {
    return (this.floorRooms[floor].get(x, y) & 65535) === roomId;
  }

  get1x2RoomDirection(grid, x, y, floorNum, roomId) {
    for (const d of HORIZONTAL) {
      const dv = DIRV[d];
      if (this.isRoomId(grid, x + dv[0], y + dv[1], floorNum, roomId)) return d;
    }
    return null;
  }

  recursiveCorridor(grid, x, y, heading, depth) {
    if (depth <= 0) return;
    const hd = DIRV[heading];
    grid.set(x, y, 1);
    grid.setIf(x + hd[0], y + hd[1], 0, 1);
    for (let attempts = 0; attempts < 8; attempts++) {
      const nextDir = FROM_2D[nextInt(this.random, 4)];
      if (nextDir !== OPP[heading] && (nextDir !== 'east' || !nextBoolean(this.random))) {
        const nd = DIRV[nextDir];
        const nx = x + hd[0], ny = y + hd[1];
        if (grid.get(nx + nd[0], ny + nd[1]) === 0
          && grid.get(nx + nd[0] * 2, ny + nd[1] * 2) === 0) {
          this.recursiveCorridor(grid, x + hd[0] + nd[0], y + hd[1] + nd[1], nextDir, depth - 1);
          break;
        }
      }
    }
    const cwv = DIRV[CW[heading]];
    const ccwv = DIRV[CCW[heading]];
    grid.setIf(x + cwv[0], y + cwv[1], 0, 2);
    grid.setIf(x + ccwv[0], y + ccwv[1], 0, 2);
    grid.setIf(x + hd[0] + cwv[0], y + hd[1] + cwv[1], 0, 2);
    grid.setIf(x + hd[0] + ccwv[0], y + hd[1] + ccwv[1], 0, 2);
    grid.setIf(x + hd[0] * 2, y + hd[1] * 2, 0, 2);
    grid.setIf(x + cwv[0] * 2, y + cwv[1] * 2, 0, 2);
    grid.setIf(x + ccwv[0] * 2, y + ccwv[1] * 2, 0, 2);
  }

  cleanEdges(grid) {
    let touched = false;
    for (let y = 0; y < grid.height; y++) {
      for (let x = 0; x < grid.width; x++) {
        if (grid.get(x, y) !== 0) continue;
        let direct = 0;
        if (isHouse(grid, x + 1, y)) direct++;
        if (isHouse(grid, x - 1, y)) direct++;
        if (isHouse(grid, x, y + 1)) direct++;
        if (isHouse(grid, x, y - 1)) direct++;
        if (direct >= 3) {
          grid.set(x, y, 2); touched = true;
        } else if (direct === 2) {
          let diagonal = 0;
          if (isHouse(grid, x + 1, y + 1)) diagonal++;
          if (isHouse(grid, x - 1, y + 1)) diagonal++;
          if (isHouse(grid, x + 1, y - 1)) diagonal++;
          if (isHouse(grid, x - 1, y - 1)) diagonal++;
          if (diagonal <= 1) { grid.set(x, y, 2); touched = true; }
        }
      }
    }
    return touched;
  }

  setupThirdFloor() {
    const potentialRooms = [];
    const floor = this.floorRooms[1];
    for (let y = 0; y < this.thirdFloorGrid.height; y++) {
      for (let x = 0; x < this.thirdFloorGrid.width; x++) {
        const roomData = floor.get(x, y);
        const roomType = roomData & 983040;
        if (roomType === M_ROOM_1x2 && (roomData & M_DOOR) === M_DOOR) potentialRooms.push({ x, y });
      }
    }
    if (potentialRooms.length === 0) {
      this.thirdFloorGrid.setArea(0, 0, this.thirdFloorGrid.width, this.thirdFloorGrid.height, 5);
      return;
    }
    const roomPos = potentialRooms[nextInt(this.random, potentialRooms.length)];
    const roomData = floor.get(roomPos.x, roomPos.y);
    floor.set(roomPos.x, roomPos.y, roomData | M_STAIRS);
    const roomDir = this.get1x2RoomDirection(this.baseGrid, roomPos.x, roomPos.y, 1, roomData & 65535);
    const rdv = DIRV[roomDir || 'north'];
    const roomEndX = roomPos.x + rdv[0];
    const roomEndY = roomPos.y + rdv[1];
    for (let y = 0; y < this.thirdFloorGrid.height; y++) {
      for (let xx = 0; xx < this.thirdFloorGrid.width; xx++) {
        if (!isHouse(this.baseGrid, xx, y)) {
          this.thirdFloorGrid.set(xx, y, 5);
        } else if (xx === roomPos.x && y === roomPos.y) {
          this.thirdFloorGrid.set(xx, y, 3);
        } else if (xx === roomEndX && y === roomEndY) {
          this.thirdFloorGrid.set(xx, y, 3);
          this.floorRooms[2].set(xx, y, M_CORRIDOR);
        }
      }
    }
    const potentialCorridors = [];
    for (const d of HORIZONTAL) {
      const dv = DIRV[d];
      if (this.thirdFloorGrid.get(roomEndX + dv[0], roomEndY + dv[1]) === 0) potentialCorridors.push(d);
    }
    if (potentialCorridors.length === 0) {
      this.thirdFloorGrid.setArea(0, 0, this.thirdFloorGrid.width, this.thirdFloorGrid.height, 5);
      floor.set(roomPos.x, roomPos.y, roomData);
      return;
    }
    const corridorDir = potentialCorridors[nextInt(this.random, potentialCorridors.length)];
    const cdv = DIRV[corridorDir];
    this.recursiveCorridor(this.thirdFloorGrid, roomEndX + cdv[0], roomEndY + cdv[1], corridorDir, 4);
    while (this.cleanEdges(this.thirdFloorGrid)) { /* repeat */ }
  }

  identifyRooms(fromGrid, roomGrid) {
    const roomPos = [];
    for (let y = 0; y < fromGrid.height; y++) {
      for (let x = 0; x < fromGrid.width; x++) {
        if (fromGrid.get(x, y) === 2) roomPos.push({ x, y });
      }
    }
    utilShuffle(roomPos, this.random);
    let roomId = 10;
    for (const pos of roomPos) {
      const xx = pos.x, y = pos.y;
      if (roomGrid.get(xx, y) !== 0) continue;
      let x0 = xx, x1 = xx, y0 = y, y1 = y;
      let type = M_ROOM_1x1;
      if (roomGrid.get(xx + 1, y) === 0 && roomGrid.get(xx, y + 1) === 0 && roomGrid.get(xx + 1, y + 1) === 0
        && fromGrid.get(xx + 1, y) === 2 && fromGrid.get(xx, y + 1) === 2 && fromGrid.get(xx + 1, y + 1) === 2) {
        x1 = xx + 1; y1 = y + 1; type = M_ROOM_2x2;
      } else if (roomGrid.get(xx - 1, y) === 0 && roomGrid.get(xx, y + 1) === 0 && roomGrid.get(xx - 1, y + 1) === 0
        && fromGrid.get(xx - 1, y) === 2 && fromGrid.get(xx, y + 1) === 2 && fromGrid.get(xx - 1, y + 1) === 2) {
        x0 = xx - 1; y1 = y + 1; type = M_ROOM_2x2;
      } else if (roomGrid.get(xx - 1, y) === 0 && roomGrid.get(xx, y - 1) === 0 && roomGrid.get(xx - 1, y - 1) === 0
        && fromGrid.get(xx - 1, y) === 2 && fromGrid.get(xx, y - 1) === 2 && fromGrid.get(xx - 1, y - 1) === 2) {
        x0 = xx - 1; y0 = y - 1; type = M_ROOM_2x2;
      } else if (roomGrid.get(xx + 1, y) === 0 && fromGrid.get(xx + 1, y) === 2) {
        x1 = xx + 1; type = M_ROOM_1x2;
      } else if (roomGrid.get(xx, y + 1) === 0 && fromGrid.get(xx, y + 1) === 2) {
        y1 = y + 1; type = M_ROOM_1x2;
      } else if (roomGrid.get(xx - 1, y) === 0 && fromGrid.get(xx - 1, y) === 2) {
        x0 = xx - 1; type = M_ROOM_1x2;
      } else if (roomGrid.get(xx, y - 1) === 0 && fromGrid.get(xx, y - 1) === 2) {
        y0 = y - 1; type = M_ROOM_1x2;
      }
      let doorX = nextBoolean(this.random) ? x0 : x1;
      let doorY = nextBoolean(this.random) ? y0 : y1;
      let doorFlag = M_DOOR;
      if (!fromGrid.edgesTo(doorX, doorY, 1)) {
        doorX = doorX === x0 ? x1 : x0;
        doorY = doorY === y0 ? y1 : y0;
        if (!fromGrid.edgesTo(doorX, doorY, 1)) {
          doorY = doorY === y0 ? y1 : y0;
          if (!fromGrid.edgesTo(doorX, doorY, 1)) {
            doorX = doorX === x0 ? x1 : x0;
            doorY = doorY === y0 ? y1 : y0;
            if (!fromGrid.edgesTo(doorX, doorY, 1)) {
              doorFlag = 0; doorX = x0; doorY = y0;
            }
          }
        }
      }
      for (let ry = y0; ry <= y1; ry++) {
        for (let rx = x0; rx <= x1; rx++) {
          if (rx === doorX && ry === doorY) roomGrid.set(rx, ry, M_ORIGIN | doorFlag | type | roomId);
          else roomGrid.set(rx, ry, type | roomId);
        }
      }
      roomId++;
    }
  }
}

// FloorRoomCollection: exact template name tables + RNG draw order.
function makeRoomCollection(floorIdx) {
  if (floorIdx === 0) {
    return {
      get1x1: (r) => '1x1_a' + (nextInt(r, 5) + 1),
      get1x1Secret: (r) => '1x1_as' + (nextInt(r, 4) + 1),
      get1x2SideEntrance: (r) => '1x2_a' + (nextInt(r, 9) + 1),
      get1x2FrontEntrance: (r) => '1x2_b' + (nextInt(r, 5) + 1),
      get1x2Secret: (r) => '1x2_s' + (nextInt(r, 2) + 1),
      get2x2: (r) => '2x2_a' + (nextInt(r, 4) + 1),
      get2x2Secret: () => '2x2_s1',
    };
  }
  return {
    get1x1: (r) => '1x1_b' + (nextInt(r, 5) + 1),
    get1x1Secret: (r) => '1x1_as' + (nextInt(r, 4) + 1),
    get1x2SideEntrance: (r, isStairs) => (isStairs ? '1x2_c_stairs' : '1x2_c' + (nextInt(r, 4) + 1)),
    get1x2FrontEntrance: (r, isStairs) => (isStairs ? '1x2_d_stairs' : '1x2_d' + (nextInt(r, 5) + 1)),
    get1x2Secret: (r) => '1x2_se' + (nextInt(r, 1) + 1),
    get2x2: (r) => '2x2_b' + (nextInt(r, 5) + 1),
    get2x2Secret: () => '2x2_s1',
  };
}

function buildMansion(info, env, rng) {
  const blockX = info.cx * 16 + 7, blockZ = info.cz * 16 + 7;
  const rotation = nextInt(rng, 4);
  let startY;
  if (env && typeof env.terrainHeightAt === 'function') {
    const [ox, oz] = [[5, 5], [-5, 5], [-5, -5], [5, -5]][rotation];
    const h = (x, z) => Math.floor(env.terrainHeightAt(x, z)) - 1;
    startY = Math.min(h(blockX, blockZ), h(blockX + ox, blockZ), h(blockX, blockZ + oz), h(blockX + ox, blockZ + oz));
  } else {
    startY = info.baseY;
  }
  if (startY < 60) return [];
  const origin = [blockX, startY, blockZ];
  const grid = new MansionGrid(rng);
  const rawPieces = [];
  const add = (name, pos, rot, mirror = 'NONE') => {
    const templateId = 'woodland_mansion/' + name;
    rawPieces.push({ templateId, tpos: [pos[0] | 0, pos[1] | 0, pos[2] | 0], rotation: normRot(rot), mirror: normMirror(mirror) });
  };
  const placer = new MansionPlacer(rng, grid, origin, rotation, add);
  placer.createMansion();
  const out = [];
  for (const rp of rawPieces) {
    const piece = vanillaPiece(out, rp.templateId, rp.tpos, rp.rotation, rp.mirror, [0, 0, 0], {
      structureId: info.fullId,
      sourcePool: 'mansion',
      processors: IGNORE_STRUCTURE,
      ignoreEntities: true,
    });
    piece.markers = scanMarkers(tpl(rp.templateId), piece, 'mansion');
  }
  return out;
}

class MansionPlacer {
  constructor(random, mansion, origin, rotation, add) {
    this.random = random;
    this.mansion = mansion;
    this.origin = origin;
    this.rotation = normRot(rotation);
    this.add = add;
    this.startX = mansion.entranceX + 1;
    this.startY = mansion.entranceY + 1;
  }

  rel(pos, dir, n) { return relPos(pos, dir, n); }
  rdir(dir, rot = this.rotation) { return rotDir(dir, rot); }
  addPiece(name, pos, rot, mirror = 'NONE') { this.add(name, pos, rot, mirror); }

  createMansion() {
    const origin = this.origin, rotation = this.rotation, mansion = this.mansion, rng = this.random;
    const data = { position: origin.slice(), rotation, wallType: 'wall_flat' };
    const secondData = { position: null, rotation, wallType: 'wall_window' };
    this.entrance(data);
    secondData.position = [data.position[0], data.position[1] + 8, data.position[2]];
    const baseGrid = mansion.baseGrid;
    const thirdGrid = mansion.thirdFloorGrid;
    this.startX = mansion.entranceX + 1;
    this.startY = mansion.entranceY + 1;
    const endX = mansion.entranceX + 1;
    const endY = mansion.entranceY;
    this.traverseOuterWalls(data, baseGrid, 'south', this.startX, this.startY, endX, endY);
    this.traverseOuterWalls(secondData, baseGrid, 'south', this.startX, this.startY, endX, endY);
    const thirdData = { position: [data.position[0], data.position[1] + 19, data.position[2]], rotation, wallType: 'wall_window' };
    let done = false;
    for (let y = 0; y < thirdGrid.height && !done; y++) {
      for (let x = thirdGrid.width - 1; x >= 0 && !done; x--) {
        if (isHouse(thirdGrid, x, y)) {
          thirdData.position = this.rel(thirdData.position, this.rdir('south'), 8 + (y - this.startY) * 8);
          thirdData.position = this.rel(thirdData.position, this.rdir('east'), (x - this.startX) * 8);
          this.traverseWallPiece(thirdData);
          this.traverseOuterWalls(thirdData, thirdGrid, 'south', x, y, x, y);
          done = true;
        }
      }
    }
    this.createRoof([origin[0], origin[1] + 16, origin[2]], rotation, baseGrid, thirdGrid);
    this.createRoof([origin[0], origin[1] + 27, origin[2]], rotation, thirdGrid, null);
    const collections = [makeRoomCollection(0), makeRoomCollection(1), makeRoomCollection(2)];
    for (let floorNum = 0; floorNum < 3; floorNum++) {
      const floorOrigin = [origin[0], origin[1] + 8 * floorNum + (floorNum === 2 ? 3 : 0), origin[2]];
      const rooms = mansion.floorRooms[floorNum];
      const grid = floorNum === 2 ? thirdGrid : baseGrid;
      const southPiece = floorNum === 0 ? 'carpet_south_1' : 'carpet_south_2';
      const westPiece = floorNum === 0 ? 'carpet_west_1' : 'carpet_west_2';
      for (let y = 0; y < grid.height; y++) {
        for (let xx = 0; xx < grid.width; xx++) {
          if (grid.get(xx, y) !== 1) continue;
          let pos = this.rel(floorOrigin, this.rdir('south'), 8 + (y - this.startY) * 8);
          pos = this.rel(pos, this.rdir('east'), (xx - this.startX) * 8);
          this.addPiece('corridor_floor', pos, rotation);
          if (grid.get(xx, y - 1) === 1 || (rooms.get(xx, y - 1) & M_CORRIDOR) === M_CORRIDOR) {
            this.addPiece('carpet_north', [this.rel(pos, this.rdir('east'), 1)[0], pos[1] + 1, this.rel(pos, this.rdir('east'), 1)[2]], rotation);
          }
          if (grid.get(xx + 1, y) === 1 || (rooms.get(xx + 1, y) & M_CORRIDOR) === M_CORRIDOR) {
            let p = this.rel(pos, this.rdir('south'), 1);
            p = this.rel(p, this.rdir('east'), 5);
            this.addPiece('carpet_east', [p[0], p[1] + 1, p[2]], rotation);
          }
          if (grid.get(xx, y + 1) === 1 || (rooms.get(xx, y + 1) & M_CORRIDOR) === M_CORRIDOR) {
            let p = this.rel(pos, this.rdir('south'), 5);
            p = this.rel(p, this.rdir('west'), 1);
            this.addPiece(southPiece, p, rotation);
          }
          if (grid.get(xx - 1, y) === 1 || (rooms.get(xx - 1, y) & M_CORRIDOR) === M_CORRIDOR) {
            let p = this.rel(pos, this.rdir('west'), 1);
            p = this.rel(p, this.rdir('north'), 1);
            this.addPiece(westPiece, p, rotation);
          }
        }
      }
      const wallPiece = floorNum === 0 ? 'indoors_wall_1' : 'indoors_wall_2';
      const doorPiece = floorNum === 0 ? 'indoors_door_1' : 'indoors_door_2';
      for (let y = 0; y < grid.height; y++) {
        for (let xxx = 0; xxx < grid.width; xxx++) {
          let thirdFloorStartRoom = floorNum === 2 && grid.get(xxx, y) === 3;
          if (grid.get(xxx, y) !== 2 && !thirdFloorStartRoom) continue;
          const roomData = rooms.get(xxx, y);
          const roomType = roomData & 983040;
          const roomId = roomData & 65535;
          thirdFloorStartRoom = thirdFloorStartRoom && (roomData & M_CORRIDOR) === M_CORRIDOR;
          const doorDirs = [];
          if ((roomData & M_DOOR) === M_DOOR) {
            for (const direction of HORIZONTAL) {
              const dv = DIRV[direction];
              if (grid.get(xxx + dv[0], y + dv[1]) === 1) doorDirs.push(direction);
            }
          }
          let doorDir = null;
          if (doorDirs.length > 0) doorDir = doorDirs[nextInt(rng, doorDirs.length)];
          else if ((roomData & M_ORIGIN) === M_ORIGIN) doorDir = 'up';
          let roomPos = this.rel(floorOrigin, this.rdir('south'), 8 + (y - this.startY) * 8);
          roomPos = this.rel(roomPos, this.rdir('east'), -1 + (xxx - this.startX) * 8);
          if (isHouse(grid, xxx - 1, y) && !mansion.isRoomId(grid, xxx - 1, y, floorNum, roomId)) {
            this.addPiece(doorDir === 'west' ? doorPiece : wallPiece, roomPos, rotation);
          }
          if (grid.get(xxx + 1, y) === 1 && !thirdFloorStartRoom) {
            this.addPiece(doorDir === 'east' ? doorPiece : wallPiece, this.rel(roomPos, this.rdir('east'), 8), rotation);
          }
          if (isHouse(grid, xxx, y + 1) && !mansion.isRoomId(grid, xxx, y + 1, floorNum, roomId)) {
            let p = this.rel(roomPos, this.rdir('south'), 7);
            p = this.rel(p, this.rdir('east'), 7);
            this.addPiece(doorDir === 'south' ? doorPiece : wallPiece, p, (rotation + 1) % 4);
          }
          if (grid.get(xxx, y - 1) === 1 && !thirdFloorStartRoom) {
            let p = this.rel(roomPos, this.rdir('north'), 1);
            p = this.rel(p, this.rdir('east'), 7);
            this.addPiece(doorDir === 'north' ? doorPiece : wallPiece, p, (rotation + 1) % 4);
          }
          if (roomType === M_ROOM_1x1) {
            this.addRoom1x1(roomPos, rotation, doorDir, collections[floorNum]);
          } else if (roomType === M_ROOM_1x2 && doorDir !== null) {
            const roomDir = mansion.get1x2RoomDirection(grid, xxx, y, floorNum, roomId);
            const isStairsRoom = (roomData & M_STAIRS) === M_STAIRS;
            this.addRoom1x2(roomPos, rotation, roomDir, doorDir, collections[floorNum], isStairsRoom);
          } else if (roomType === M_ROOM_2x2 && doorDir !== null && doorDir !== 'up') {
            let roomDir = CW[doorDir];
            const dv = DIRV[roomDir];
            if (!mansion.isRoomId(grid, xxx + dv[0], y + dv[1], floorNum, roomId)) roomDir = OPP[roomDir];
            this.addRoom2x2(roomPos, rotation, roomDir, doorDir, collections[floorNum]);
          } else if (roomType === M_ROOM_2x2 && doorDir === 'up') {
            this.addRoom2x2Secret(roomPos, rotation, collections[floorNum]);
          }
        }
      }
    }
  }

  traverseOuterWalls(data, grid, gridDirection, startX, startY, endX, endY) {
    let gridX = startX, gridY = startY;
    const startDirection = gridDirection;
    let guard = 0;
    do {
      const dv = DIRV[gridDirection];
      const ccwv = DIRV[CCW[gridDirection]];
      if (!isHouse(grid, gridX + dv[0], gridY + dv[1])) {
        this.traverseTurn(data);
        gridDirection = CW[gridDirection];
        if (gridX !== endX || gridY !== endY || startDirection !== gridDirection) this.traverseWallPiece(data);
      } else if (isHouse(grid, gridX + dv[0], gridY + dv[1])
        && isHouse(grid, gridX + dv[0] + ccwv[0], gridY + dv[1] + ccwv[1])) {
        this.traverseInnerTurn(data);
        gridX += dv[0]; gridY += dv[1];
        gridDirection = CCW[gridDirection];
      } else {
        gridX += dv[0]; gridY += dv[1];
        if (gridX !== endX || gridY !== endY || startDirection !== gridDirection) this.traverseWallPiece(data);
      }
      if (++guard > 100000) break;
    } while (gridX !== endX || gridY !== endY || startDirection !== gridDirection);
  }

  createRoof(roofOrigin, rotation, grid, aboveGrid) {
    const rdir = (d) => this.rdir(d, rotation);
    for (let y = 0; y < grid.height; y++) {
      for (let x = 0; x < grid.width; x++) {
        let position = this.rel(roofOrigin, rdir('south'), 8 + (y - this.startY) * 8);
        position = this.rel(position, rdir('east'), (x - this.startX) * 8);
        const isAbove = aboveGrid !== null && isHouse(aboveGrid, x, y);
        if (isHouse(grid, x, y) && !isAbove) {
          this.addPiece('roof', [position[0], position[1] + 3, position[2]], rotation);
          if (!isHouse(grid, x + 1, y)) {
            this.addPiece('roof_front', this.rel(position, rdir('east'), 6), rotation);
          }
          if (!isHouse(grid, x - 1, y)) {
            let p2 = this.rel(position, rdir('east'), 0);
            p2 = this.rel(p2, rdir('south'), 7);
            this.addPiece('roof_front', p2, (rotation + 2) % 4);
          }
          if (!isHouse(grid, x, y - 1)) {
            this.addPiece('roof_front', this.rel(position, rdir('west'), 1), (rotation + 3) % 4);
          }
          if (!isHouse(grid, x, y + 1)) {
            let p2 = this.rel(position, rdir('east'), 6);
            p2 = this.rel(p2, rdir('south'), 6);
            this.addPiece('roof_front', p2, (rotation + 1) % 4);
          }
        }
      }
    }
    if (aboveGrid !== null) {
      for (let y = 0; y < grid.height; y++) {
        for (let xx = 0; xx < grid.width; xx++) {
          let p = this.rel(roofOrigin, rdir('south'), 8 + (y - this.startY) * 8);
          p = this.rel(p, rdir('east'), (xx - this.startX) * 8);
          const isAbove = isHouse(aboveGrid, xx, y);
          if (isHouse(grid, xx, y) && isAbove) {
            if (!isHouse(grid, xx + 1, y)) {
              this.addPiece('small_wall', this.rel(p, rdir('east'), 7), rotation);
            }
            if (!isHouse(grid, xx - 1, y)) {
              let p2 = this.rel(p, rdir('west'), 1);
              p2 = this.rel(p2, rdir('south'), 6);
              this.addPiece('small_wall', p2, (rotation + 2) % 4);
            }
            if (!isHouse(grid, xx, y - 1)) {
              let p2 = this.rel(p, rdir('west'), 0);
              p2 = this.rel(p2, rdir('north'), 1);
              this.addPiece('small_wall', p2, (rotation + 3) % 4);
            }
            if (!isHouse(grid, xx, y + 1)) {
              let p2 = this.rel(p, rdir('east'), 6);
              p2 = this.rel(p2, rdir('south'), 7);
              this.addPiece('small_wall', p2, (rotation + 1) % 4);
            }
            if (!isHouse(grid, xx + 1, y)) {
              if (!isHouse(grid, xx, y - 1)) {
                let p2 = this.rel(p, rdir('east'), 7);
                p2 = this.rel(p2, rdir('north'), 2);
                this.addPiece('small_wall_corner', p2, rotation);
              }
              if (!isHouse(grid, xx, y + 1)) {
                let p2 = this.rel(p, rdir('east'), 8);
                p2 = this.rel(p2, rdir('south'), 7);
                this.addPiece('small_wall_corner', p2, (rotation + 1) % 4);
              }
            }
            if (!isHouse(grid, xx - 1, y)) {
              if (!isHouse(grid, xx, y - 1)) {
                let p2 = this.rel(p, rdir('west'), 2);
                p2 = this.rel(p2, rdir('north'), 1);
                this.addPiece('small_wall_corner', p2, (rotation + 3) % 4);
              }
              if (!isHouse(grid, xx, y + 1)) {
                let p2 = this.rel(p, rdir('west'), 1);
                p2 = this.rel(p2, rdir('south'), 8);
                this.addPiece('small_wall_corner', p2, (rotation + 2) % 4);
              }
            }
          }
        }
      }
    }
    for (let y = 0; y < grid.height; y++) {
      for (let xxx = 0; xxx < grid.width; xxx++) {
        let p = this.rel(roofOrigin, rdir('south'), 8 + (y - this.startY) * 8);
        p = this.rel(p, rdir('east'), (xxx - this.startX) * 8);
        const isAbove = aboveGrid !== null && isHouse(aboveGrid, xxx, y);
        if (isHouse(grid, xxx, y) && !isAbove) {
          if (!isHouse(grid, xxx + 1, y)) {
            const p2 = this.rel(p, rdir('east'), 6);
            if (!isHouse(grid, xxx, y + 1)) {
              const p3 = this.rel(p2, rdir('south'), 6);
              this.addPiece('roof_corner', p3, rotation);
            } else if (isHouse(grid, xxx + 1, y + 1)) {
              const p3 = this.rel(p2, rdir('south'), 5);
              this.addPiece('roof_inner_corner', p3, rotation);
            }
            if (!isHouse(grid, xxx, y - 1)) {
              this.addPiece('roof_corner', p2, (rotation + 3) % 4);
            } else if (isHouse(grid, xxx + 1, y - 1)) {
              let p3 = this.rel(p, rdir('east'), 9);
              p3 = this.rel(p3, rdir('north'), 2);
              this.addPiece('roof_inner_corner', p3, (rotation + 1) % 4);
            }
          }
          if (!isHouse(grid, xxx - 1, y)) {
            const p2x = this.rel(this.rel(p, rdir('east'), 0), rdir('south'), 0);
            if (!isHouse(grid, xxx, y + 1)) {
              this.addPiece('roof_corner', this.rel(p2x, rdir('south'), 6), (rotation + 1) % 4);
            } else if (isHouse(grid, xxx - 1, y + 1)) {
              let p3 = this.rel(p2x, rdir('south'), 8);
              p3 = this.rel(p3, rdir('west'), 3);
              this.addPiece('roof_inner_corner', p3, (rotation + 3) % 4);
            }
            if (!isHouse(grid, xxx, y - 1)) {
              this.addPiece('roof_corner', p2x, (rotation + 2) % 4);
            } else if (isHouse(grid, xxx - 1, y - 1)) {
              const p3 = this.rel(p2x, rdir('south'), 1);
              this.addPiece('roof_inner_corner', p3, (rotation + 2) % 4);
            }
          }
        }
      }
    }
  }

  entrance(data) {
    const west = this.rdir('west', data.rotation);
    this.addPiece('entrance', this.rel(data.position, west, 9), data.rotation);
    data.position = this.rel(data.position, this.rdir('south', data.rotation), 16);
  }

  traverseWallPiece(data) {
    this.addPiece(data.wallType, this.rel(data.position, this.rdir('east', data.rotation), 7), data.rotation);
    data.position = this.rel(data.position, this.rdir('south', data.rotation), 8);
  }

  traverseTurn(data) {
    data.position = this.rel(data.position, this.rdir('south', data.rotation), -1);
    this.addPiece('wall_corner', data.position, data.rotation);
    data.position = this.rel(data.position, this.rdir('south', data.rotation), -7);
    data.position = this.rel(data.position, this.rdir('west', data.rotation), -6);
    data.rotation = (data.rotation + 1) % 4;
  }

  traverseInnerTurn(data) {
    data.position = this.rel(data.position, this.rdir('south', data.rotation), 6);
    data.position = this.rel(data.position, this.rdir('east', data.rotation), 8);
    data.rotation = (data.rotation + 3) % 4;
  }

  addRoom1x1(roomPos, rotation, doorDir, rooms) {
    const rng = this.random;
    let pieceRot = 0;
    let roomType = rooms.get1x1(rng);
    if (doorDir !== 'east') {
      if (doorDir === 'north') pieceRot = 3;
      else if (doorDir === 'west') pieceRot = 2;
      else if (doorDir === 'south') pieceRot = 1;
      else roomType = rooms.get1x1Secret(rng);
    }
    let orientation = zeroPosWithTransform([1, 0, 0], 'NONE', pieceRot, 7, 7);
    pieceRot = (pieceRot + rotation) % 4;
    orientation = [...rotXZ(orientation[0], orientation[2], rotation)];
    const pos = [roomPos[0] + orientation[0], roomPos[1], roomPos[2] + orientation[1]];
    this.addPiece(roomType, pos, pieceRot);
  }

  addRoom1x2(roomPos, rotation, roomDir, doorDir, rooms, isStairsRoom) {
    const rng = this.random;
    const east = (n) => this.rel(roomPos, this.rdir('east'), n);
    if (doorDir === 'east' && roomDir === 'south') {
      this.addPiece(rooms.get1x2SideEntrance(rng, isStairsRoom), east(1), rotation);
    } else if (doorDir === 'east' && roomDir === 'north') {
      this.addPiece(rooms.get1x2SideEntrance(rng, isStairsRoom), this.rel(east(1), this.rdir('south'), 6), rotation, 'LEFT_RIGHT');
    } else if (doorDir === 'west' && roomDir === 'north') {
      this.addPiece(rooms.get1x2SideEntrance(rng, isStairsRoom), this.rel(east(7), this.rdir('south'), 6), (rotation + 2) % 4);
    } else if (doorDir === 'west' && roomDir === 'south') {
      this.addPiece(rooms.get1x2SideEntrance(rng, isStairsRoom), east(7), rotation, 'FRONT_BACK');
    } else if (doorDir === 'south' && roomDir === 'east') {
      this.addPiece(rooms.get1x2SideEntrance(rng, isStairsRoom), east(1), (rotation + 1) % 4, 'LEFT_RIGHT');
    } else if (doorDir === 'south' && roomDir === 'west') {
      this.addPiece(rooms.get1x2SideEntrance(rng, isStairsRoom), east(7), (rotation + 1) % 4);
    } else if (doorDir === 'north' && roomDir === 'west') {
      this.addPiece(rooms.get1x2SideEntrance(rng, isStairsRoom), this.rel(east(7), this.rdir('south'), 6), (rotation + 1) % 4, 'FRONT_BACK');
    } else if (doorDir === 'north' && roomDir === 'east') {
      this.addPiece(rooms.get1x2SideEntrance(rng, isStairsRoom), this.rel(east(1), this.rdir('south'), 6), (rotation + 3) % 4);
    } else if (doorDir === 'south' && roomDir === 'north') {
      this.addPiece(rooms.get1x2FrontEntrance(rng, isStairsRoom), this.rel(east(1), this.rdir('north'), 8), rotation);
    } else if (doorDir === 'north' && roomDir === 'south') {
      this.addPiece(rooms.get1x2FrontEntrance(rng, isStairsRoom), this.rel(east(7), this.rdir('south'), 14), (rotation + 2) % 4);
    } else if (doorDir === 'west' && roomDir === 'east') {
      this.addPiece(rooms.get1x2FrontEntrance(rng, isStairsRoom), east(15), (rotation + 1) % 4);
    } else if (doorDir === 'east' && roomDir === 'west') {
      this.addPiece(rooms.get1x2FrontEntrance(rng, isStairsRoom), this.rel(east(-7), this.rdir('south'), 6), (rotation + 3) % 4);
    } else if (doorDir === 'up' && roomDir === 'east') {
      this.addPiece(rooms.get1x2Secret(rng), east(15), (rotation + 1) % 4);
    } else if (doorDir === 'up' && roomDir === 'south') {
      this.addPiece(rooms.get1x2Secret(rng), this.rel(east(1), this.rdir('north'), 0), rotation);
    }
  }

  addRoom2x2(roomPos, rotation, roomDir, doorDir, rooms) {
    let east = 0, south = 0, rot = rotation, mirror = 'NONE';
    if (doorDir === 'east' && roomDir === 'south') { east = -7; }
    else if (doorDir === 'east' && roomDir === 'north') { east = -7; south = 6; mirror = 'LEFT_RIGHT'; }
    else if (doorDir === 'north' && roomDir === 'east') { east = 1; south = 14; rot = (rotation + 3) % 4; }
    else if (doorDir === 'north' && roomDir === 'west') { east = 7; south = 14; rot = (rotation + 3) % 4; mirror = 'LEFT_RIGHT'; }
    else if (doorDir === 'south' && roomDir === 'west') { east = 7; south = -8; rot = (rotation + 1) % 4; }
    else if (doorDir === 'south' && roomDir === 'east') { east = 1; south = -8; rot = (rotation + 1) % 4; mirror = 'LEFT_RIGHT'; }
    else if (doorDir === 'west' && roomDir === 'north') { east = 15; south = 6; rot = (rotation + 2) % 4; }
    else if (doorDir === 'west' && roomDir === 'south') { east = 15; mirror = 'FRONT_BACK'; }
    let pos = this.rel(roomPos, this.rdir('east'), east);
    pos = this.rel(pos, this.rdir('south'), south);
    this.addPiece(rooms.get2x2(this.random), pos, rot, mirror);
  }

  addRoom2x2Secret(roomPos, rotation, rooms) {
    const pos = this.rel(roomPos, this.rdir('east'), 1);
    this.addPiece(rooms.get2x2Secret(this.random), pos, rotation, 'NONE');
  }
}

// ---- public entry -----------------------------------------------------------

function normalizeStart(start, env) {
  start = start || {};
  const rawId = start.structure || start.id || (env && env.structureId) || '';
  const id = resolveId(rawId);
  const cx = (start.chunkX ?? start.ChunkX ?? 0) | 0;
  const cz = (start.chunkZ ?? start.ChunkZ ?? 0) | 0;
  let bb = start.BB || start.boundingBox || null;
  if (bb && !Array.isArray(bb)) {
    bb = [bb.minX | 0, bb.minY | 0, bb.minZ | 0, bb.maxX | 0, bb.maxY | 0, bb.maxZ | 0];
  }
  const baseY = bb ? (bb[1] | 0) : (((env && env.baseY) ?? 64) | 0);
  return { id, fullId: NS + id, cx, cz, bb, baseY };
}

/**
 * Assemble real template pieces for a non-jigsaw template-backed structure.
 * @param {object} start existing procedural start record (structure/id, chunkX/ChunkX, ...)
 * @param {object} env {rng, seed, biome, terrainHeightAt, cold, coldAt, minY, height, seaLevel}
 * @returns {Array|null} piece list (see file header) or null
 */
export function assembleTemplateStructure(start, env = {}) {
  if (!ensurePack()) return null;
  const info = normalizeStart(start, env);
  if (!PIECE_TYPE_SET.has(info.fullId)) return null;
  const rng = normalizeRng(env || {}, start || {});
  let pieces = null;
  if (info.id === 'shipwreck' || info.id === 'shipwreck_beached') {
    pieces = buildShipwreck(info, env, rng);
  } else if (info.id === 'ocean_ruin_cold' || info.id === 'ocean_ruin_warm') {
    pieces = buildOceanRuin(info, env, rng);
  } else if (info.id.startsWith('ruined_portal')) {
    pieces = buildRuinedPortal(info, env, rng);
  } else if (info.id === 'igloo') {
    pieces = buildIgloo(info, env, rng);
  } else if (info.id === 'nether_fossil') {
    pieces = buildNetherFossil(info, env, rng);
  } else if (info.id === 'end_city') {
    pieces = buildEndCity(info, env, rng);
  } else if (info.id === 'mansion' || info.id === 'woodland_mansion') {
    pieces = buildMansion(info, env, rng);
  }
  if (!pieces || !pieces.length) return null;
  const out = [];
  for (const p of pieces) {
    if (!p || !p.templateId) continue;
    p.structureId = p.structureId || info.fullId;
    p.boundingBox = p.boundingBox || makeTemplatePiece(p.templateId, p.position, p.rotation, p.mirror, p.depth, p).boundingBox;
    out.push(p);
  }
  return out.length ? out : null;
}

/** Names of the raw templates this module can place (for tests/diagnostics). */
export function templatePieceFamilies() {
  if (!ensurePack()) return {};
  const ids = listTemplateIds();
  const pickPrefix = (p) => ids.filter((id) => id.startsWith(p));
  return {
    shipwreck: pickPrefix('shipwreck/'),
    underwater_ruin: pickPrefix('underwater_ruin/'),
    ruined_portal: pickPrefix('ruined_portal/'),
    igloo: pickPrefix('igloo/'),
    nether_fossils: pickPrefix('nether_fossils/'),
    end_city: pickPrefix('end_city/'),
    woodland_mansion: pickPrefix('woodland_mansion/'),
  };
}

export { placeTemplate, transformPosition };
