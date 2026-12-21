// entityVariants263.js — real 26.3 entity variant registries (holders).
//
// The network metadata serializers for *VARIANT types carry a registry holder
// id (varint), not a name. Data comes from app/js/world/entity-variants263-data.js
// (extracted from the 26.3 client.jar data/minecraft/*_variant JSON files in
// resource-location order). This module maps ids <-> names and exposes the
// asset ids the renderer uses, so textures no longer come from legacy index
// tables.
import { VARIANT_REGISTRIES263, VARIANT_REGISTRY_NAMES263 } from './entity-variants263-data.js';

export { VARIANT_REGISTRIES263, VARIANT_REGISTRY_NAMES263 };

// Default variant of each registry (the vanilla defineId default).
export const VARIANT_DEFAULTS263 = Object.freeze({
  painting_variant: 'kebab',
  wolf_variant: 'pale',
  wolf_sound_variant: 'classic',
  cat_variant: 'black',
  cat_sound_variant: 'classic',
  cow_variant: 'temperate',
  cow_sound_variant: 'classic',
  pig_variant: 'temperate',
  pig_sound_variant: 'classic',
  chicken_variant: 'temperate',
  chicken_sound_variant: 'classic',
  frog_variant: 'temperate',
  zombie_nautilus_variant: 'temperate',
});

// Metadata serializer name -> registry name.
export const VARIANT_SERIALIZER_REGISTRY263 = Object.freeze({
  PAINTING_VARIANT: 'painting_variant',
  WOLF_VARIANT: 'wolf_variant',
  WOLF_SOUND_VARIANT: 'wolf_sound_variant',
  CAT_VARIANT: 'cat_variant',
  CAT_SOUND_VARIANT: 'cat_sound_variant',
  COW_VARIANT: 'cow_variant',
  COW_SOUND_VARIANT: 'cow_sound_variant',
  PIG_VARIANT: 'pig_variant',
  PIG_SOUND_VARIANT: 'pig_sound_variant',
  CHICKEN_VARIANT: 'chicken_variant',
  CHICKEN_SOUND_VARIANT: 'chicken_sound_variant',
  FROG_VARIANT: 'frog_variant',
  ZOMBIE_NAUTILUS_VARIANT: 'zombie_nautilus_variant',
});

const LISTS = new Map();
const BY_ID = new Map();
const BY_NAME = new Map();
for (const [reg, arr] of Object.entries(VARIANT_REGISTRIES263)) {
  LISTS.set(reg, arr);
  const byId = new Map();
  const byName = new Map();
  for (const e of arr) {
    byId.set(e.registryId, e);
    byName.set(e.id, e);
    byName.set(e.name, e);
  }
  BY_ID.set(reg, byId);
  BY_NAME.set(reg, byName);
}

export function variantList263(registry) {
  return LISTS.get(registry) || [];
}

export function variantInfo263(registry, idOrName) {
  if (idOrName === null || idOrName === undefined || idOrName === '') return null;
  const byId = BY_ID.get(registry);
  const byName = BY_NAME.get(registry);
  if (!byId || !byName) return null;
  if (typeof idOrName === 'number') return byId.get(idOrName | 0) || null;
  if (typeof idOrName === 'string') {
    const raw = idOrName.trim().toLowerCase();
    if (/^-?\d+$/.test(raw)) return byId.get(Number(raw)) || null;
    const bare = raw.startsWith('minecraft:') ? raw.slice(10) : raw;
    return byName.get(bare) || byName.get('minecraft:' + bare) || null;
  }
  if (typeof idOrName === 'object') {
    if (Number.isInteger(idOrName.registryId)) return byId.get(idOrName.registryId) || null;
    if (Number.isInteger(idOrName.id)) return byId.get(idOrName.id) || null;
    const v = idOrName.id ?? idOrName.name ?? idOrName.variant;
    if (v !== undefined) return variantInfo263(registry, v);
  }
  return null;
}

/** Registry holder id for a name/id; -1 when unknown. */
export function variantId263(registry, idOrName) {
  const v = variantInfo263(registry, idOrName);
  return v ? v.registryId : -1;
}

/** Bare variant name (e.g. "pale", "kebab") for an id/name; null when unknown. */
export function variantName263(registry, idOrName) {
  const v = variantInfo263(registry, idOrName);
  return v ? v.id : null;
}

export function defaultVariantInfo263(registry) {
  const name = VARIANT_DEFAULTS263[registry];
  return name ? variantInfo263(registry, name) : (variantList263(registry)[0] || null);
}

export function defaultVariantId263(registry) {
  const v = defaultVariantInfo263(registry);
  return v ? v.registryId : 0;
}

/** Strip a 26.3 asset resource name to a texture path (no .png). */
export function variantAssetPath263(asset) {
  if (!asset) return null;
  let s = String(asset);
  if (s.startsWith('minecraft:')) s = s.slice(10);
  return s.replace(/\.png$/, '');
}

/** Texture path without .png for a variant (null when the registry has none). */
export function variantTexture263(registry, idOrName, opts = {}) {
  const v = variantInfo263(registry, idOrName);
  if (!v) return null;
  if (registry === 'wolf_variant') {
    const state = opts.angry ? 'angry' : (opts.tamed ? 'tame' : 'wild');
    const assets = opts.baby && v.baby_assets ? v.baby_assets : v.assets;
    const asset = assets && (assets[state] || assets.wild || assets[Object.keys(assets)[0]]);
    return variantAssetPath263(asset);
  }
  if (registry === 'painting_variant') return v.texture ? String(v.texture).replace(/^.*textures\//, '').replace(/^painting\//, 'painting/') : null;
  const asset = opts.baby && v.baby_asset_id ? v.baby_asset_id : v.asset_id;
  return variantAssetPath263(asset);
}
