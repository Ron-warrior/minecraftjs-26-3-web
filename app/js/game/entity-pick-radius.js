// Exact target Entity.getPickRadius overrides.
// docs/entity-pick-radius-parity.md, modern row (1.12.2 through 1.19.4 and later):
//   Entity default 0, ItemFrame 0, AbstractHurtingProjectile 1.
// The 1.8.9 row's widened .1f default is not used: this client reports 26.3.
//
// Item 3 (other entities): the same 26.3 rules apply to the 26.3 names and
// spawn-packet entity263 data. Item frames (normal and glow) keep pick radius
// 0; displays, area-effect clouds and leash knots are not pickable (0).
const DEFAULT_RADIUS = 0;
const FIREBALLS = new Set(['fireball', 'small_fireball', 'dragon_fireball', 'wither_skull']);
const ZERO_RADIUS_NAMES = new Set([
  'item_frame', 'glow_item_frame', 'painting', 'item_display', 'block_display',
  'text_display', 'area_effect_cloud', 'leash_knot', 'fishing_bobber',
]);
const ZERO_RADIUS_KINDS = new Set(['itemframe', 'display', 'cloud', 'leash']);

function bareName(v) {
  return typeof v === 'string' ? v.replace(/^minecraft:/, '') : '';
}

export function entityPickRadius(entity) {
  if (!entity) return DEFAULT_RADIUS;
  if (entity.pickRadius !== undefined) return entity.pickRadius;
  const names = [entity.name263, entity.entityName263, entity.entityName, entity.name].map(bareName);
  const label = names.find(Boolean) || '';
  if (ZERO_RADIUS_KINDS.has(entity.kind) || ZERO_RADIUS_NAMES.has(label)) return 0;
  if (FIREBALLS.has(label) || entity.kind === 'projectile' && [63, 64, 66, 93].includes(entity.type)) return 1;
  return DEFAULT_RADIUS;
}

// 26.3 entity registry sizes (mc263-entities.json) for the item 3 entities.
// Boats/carts share one size per family; frames/painting/leash/bobber/cloud
// and displays use their exact registry width x height.
const OTHER_DIMS263 = Object.freeze({
  item_frame: [0.5, 0.5], glow_item_frame: [0.5, 0.5], painting: [0.5, 0.5],
  item_display: [0, 0], block_display: [0, 0], text_display: [0, 0],
  leash_knot: [0.375, 0.5], fishing_bobber: [0.25, 0.25],
  area_effect_cloud: [6, 0.5], item: [0.25, 0.25], experience_orb: [0.5, 0.5],
  minecart: [0.98, 0.7], chest_minecart: [0.98, 0.7], furnace_minecart: [0.98, 0.7],
  tnt_minecart: [0.98, 0.7], spawner_minecart: [0.98, 0.7],
  hopper_minecart: [0.98, 0.7], command_block_minecart: [0.98, 0.7],
});

export function otherEntityDims263(name) {
  const n = bareName(name);
  if (!n) return null;
  if (OTHER_DIMS263[n]) return OTHER_DIMS263[n];
  if (/_boat$|_chest_boat$|_raft$|_chest_raft$/.test(n)) return [1.375, 0.5625];
  if (/_minecart$/.test(n)) return [0.98, 0.7];
  return null;
}

/** Width x height of an entity from its 26.3 packet data or its registry name. */
export function entityBox263(entity) {
  if (!entity || typeof entity !== 'object') return { width: 0, height: 0 };
  const e263 = entity.entity263;
  if (e263 && Number.isFinite(e263.width) && Number.isFinite(e263.height)) {
    return { width: e263.width, height: e263.height };
  }
  if (Number.isFinite(entity.width263) && Number.isFinite(entity.height263)) {
    return { width: entity.width263, height: entity.height263 };
  }
  for (const key of ['name263', 'entityName263', 'entityName', 'name', 'kind']) {
    const d = otherEntityDims263(entity[key]);
    if (d) return { width: d[0], height: d[1] };
  }
  if (entity.kind === 'itemframe') return { width: 0.5, height: 0.5 };
  if (entity.kind === 'display') return { width: 0, height: 0 };
  if (entity.kind === 'cloud') return { width: 6, height: 0.5 };
  if (entity.kind === 'leash') return { width: 0.375, height: 0.5 };
  const width = Number.isFinite(entity.width) ? entity.width : 0;
  const height = Number.isFinite(entity.height) ? entity.height : 0;
  return { width, height };
}
