// vanilla26/mining263.js — 26.3 block break speed and can-harvest rules.
//
// Reads the real 26.3 data through tags263.js:
//   * the 4 mined-with block tags: mineable/pickaxe, mineable/axe,
//     mineable/shovel, mineable/hoe;
//   * the tool tier tags: needs_stone_tool (1), needs_iron_tool (2),
//     needs_diamond_tool (3);
//   * the item `tool` data component from mc263-item-defaults.json: ordered
//     rules such as {blocks:"#minecraft:incorrect_for_wooden_tool",
//     correct_for_drops:false} followed by {blocks:"#minecraft:mineable/pickaxe",
//     correct_for_drops:true, speed:2}. First matching rule wins; a rule with
//     no speed mines at 1.0; no matching rule means 1.0 and no correct drops.
//
// Pure module: no DOM, no shared state, safe in the server module and tests.
// Legacy 1.8 code paths are untouched; the server calls this only on the 26.3
// path.
//
// "Requires a correct tool for drops" is a per-block Java property in 26.3
// (requiresCorrectToolForDrops), not a tag. blockNeedsTool263 reads the exact
// 26.3 Blocks.java property from requires-tool263-data.js (470 of 1286 blocks):
//   * legacy rows carry an explicit boolean `requiresTool` (checked against
//     26.3 Blocks.java in tools/enrich-legacy-blocks263.mjs);
//   * every 26.3 block name uses the extracted Blocks.class property, so the
//     old tag/tier/hand-free derivation approximation is gone (copper_doors,
//     lanterns, amethyst buds, packed_mud, crafter, command blocks, ...).
import {
  bare263Tag, hasTag263, tag263, toolComponent263, toolRuleFor263,
} from './tags263.js';
import {
  REQUIRES_TOOL263, HAND_FREE_PICKAXE263, EXTRA_REQUIRES_TOOL263,
} from './requires-tool263-data.js';

export { REQUIRES_TOOL263, HAND_FREE_PICKAXE263, EXTRA_REQUIRES_TOOL263 };

/** Tool material tiers: wood/gold 0, copper/stone 1, iron 2, diamond 3, netherite 4. */
export const TOOL_TIERS263 = Object.freeze({
  wooden: 0, golden: 0, copper: 1, stone: 1, iron: 2, diamond: 3, netherite: 4,
});

// Real 26.3 tool speeds by material (item tool component rules) for the
// fallback path used when an item has no tool component (legacy items, mods).
const MATERIAL_SPEED263 = Object.freeze({
  wooden: 2, golden: 12, copper: 5, stone: 4, iron: 6, diamond: 8, netherite: 9,
});

export const MINED_WITH_TAGS263 = Object.freeze(['pickaxe', 'axe', 'shovel', 'hoe']);

const HAND_FREE_PICKAXE_SET263 = new Set(HAND_FREE_PICKAXE263);
const REQUIRES_TOOL_SET263 = new Set(REQUIRES_TOOL263);
function isHandFreePickaxe263(name) {
  return HAND_FREE_PICKAXE_SET263.has(name);
}

const TOOL_NAME_RE = /^(wooden|golden|copper|stone|iron|diamond|netherite)_(pickaxe|axe|shovel|hoe|sword)$/;
const ANY_TOOL_RE = /(?:^|_)(pickaxe|axe|shovel|hoe|sword)$/;

/** Kind, material tier and flags of a tool item name (26.3 bare name). */
export function toolInfo263(itemName) {
  const name = bare263Tag(itemName);
  if (!name) return null;
  if (name === 'shears') return { name, kind: 'shears', tier: 0, material: null, isShears: true, isSword: false };
  let m = TOOL_NAME_RE.exec(name);
  if (m) {
    const material = m[1];
    const kind = m[2];
    return { name, kind, tier: TOOL_TIERS263[material], material, isShears: false, isSword: kind === 'sword' };
  }
  m = ANY_TOOL_RE.exec(name);
  if (m) {
    const kind = m[1];
    return { name, kind, tier: -1, material: null, isShears: false, isSword: kind === 'sword' };
  }
  return null;
}

/** The mined-with class of a block from the 4 mineable block tags, or null. */
export function requiredToolClass263(blockName) {
  const b = bare263Tag(blockName);
  if (!b) return null;
  for (const kind of MINED_WITH_TAGS263) if (hasTag263('block', 'mineable/' + kind, b)) return kind;
  return null;
}

/** Minimum pickaxe tier a block asks for: 0 (none), 1 stone, 2 iron, 3 diamond. */
export function requiredTier263(blockName) {
  const b = bare263Tag(blockName);
  if (!b) return 0;
  if (hasTag263('block', 'needs_diamond_tool', b)) return 3;
  if (hasTag263('block', 'needs_iron_tool', b)) return 2;
  if (hasTag263('block', 'needs_stone_tool', b)) return 1;
  return 0;
}

/**
 * Real "requires a correct tool for drops" property of a block. Uses an
 * explicit row.requiresTool boolean when a legacy row is supplied, else
 * derives it from the real 26.3 data (see the header comment).
 */
export function blockNeedsTool263(blockName, row = null) {
  const b = bare263Tag(blockName);
  if (!b) return false;
  if (row && typeof row.requiresTool === 'boolean') return row.requiresTool;
  return REQUIRES_TOOL_SET263.has(b);
}

/** Does the block need the correct tool for drops? Uses opts.requiresTool when given, else blockNeedsTool263. */
export function blockRequiresTool263(blockName, opts = {}) {
  if (opts && opts.requiresTool !== undefined) return !!opts.requiresTool;
  return blockNeedsTool263(blockName, (opts && opts.row) || null);
}

function hasRules263(itemName) {
  const tool = toolComponent263(itemName);
  return !!(tool && Array.isArray(tool.rules) && tool.rules.length > 0);
}

/**
 * Block breaking speed of an item against a block (ItemStack.getDestroySpeed).
 * 26.3 tool rules are authoritative. Items without a tool component (legacy
 * or mod tools) fall back to the mined-with tags + tier speeds; a wrong class
 * or an under-tier tool gets speed 1.
 */
export function miningSpeed263(itemName, blockName) {
  const item = bare263Tag(itemName);
  const block = bare263Tag(blockName);
  if (!item || !block) return 1;
  const info = toolInfo263(item);
  if (!info) return 1;
  // Real 26.3 tool component rules (all 26.3 tools and shears carry this).
  if (toolComponent263(item)) {
    const rule = toolRuleFor263(item, block);
    return rule ? rule.speed : 1;
  }
  // Fallback for legacy items without a 26.3 tool component.
  if (info.isShears) {
    if (block === 'cobweb') return 15;
    if (hasTag263('block', 'shears_extreme_breaking_speed', block)) return 15;
    if (hasTag263('block', 'shears_major_breaking_speed', block)) return 5;
    if (hasTag263('block', 'shears_minor_breaking_speed', block)) return 2;
    return 1;
  }
  if (info.isSword) {
    if (block === 'cobweb') return 15;
    if (hasTag263('block', 'sword_instantly_mines', block)) return 3.4028235e38;
    if (hasTag263('block', 'sword_efficient', block)) return 1.5;
    return 1;
  }
  if (!MINED_WITH_TAGS263.includes(info.kind)) return 1;
  // Correct class for the block? The 4 mined-with tags decide.
  if (requiredToolClass263(block) !== info.kind) return 1;
  // Tier gating: needs_*_tool tags top out at diamond; a tool under the
  // required tier is "incorrect" for the block and mines at base speed.
  if (info.tier >= 0 && info.tier < requiredTier263(block)) return 1;
  if (info.material && MATERIAL_SPEED263[info.material] !== undefined) return MATERIAL_SPEED263[info.material];
  if (info.tier >= 0) return [2, 4, 6, 8, 9][info.tier] || 2;
  return 1;
}

/**
 * Can this item harvest the block (drops)? True for blocks that do not need a
 * correct tool. For tool-required blocks: the 26.3 tool rule's
 * correct_for_drops decides when the item has a tool component; otherwise
 * the mined-with class must match and the tier must reach needs_*_tool.
 */
export function canHarvest263(itemName, blockName, opts = {}) {
  const block = bare263Tag(blockName);
  if (!block) return false;
  if (!blockRequiresTool263(block, opts)) return true;
  const item = bare263Tag(itemName);
  if (!item) return false;
  const info = toolInfo263(item);
  if (!info) return false;
  if (toolComponent263(item)) {
    const rule = toolRuleFor263(item, block);
    return !!(rule && rule.correctForDrops);
  }
  // Fallback for items without a 26.3 tool component.
  if (info.isShears) {
    if (block === 'cobweb') return true;
    return false;
  }
  if (info.isSword) return false;
  if (!MINED_WITH_TAGS263.includes(info.kind)) return false;
  const needClass = requiredToolClass263(block) || (requiredTier263(block) > 0 ? 'pickaxe' : null);
  if (!needClass || needClass !== info.kind) return false;
  if (requiredTier263(block) === 0 && !opts.requiresTool) return true;
  return info.tier >= requiredTier263(block);
}

/**
 * Player relative block hardness per tick (Block.getDestroyProgress):
 *   speed / hardness / (canHarvest ? 30 : 100)
 * with the vanilla speed modifiers: Efficiency (added while speed > 1),
 * Haste, Mining Fatigue, underwater without Aqua Affinity, airborne.
 */
export function relativeHardness263(itemName, blockName, opts = {}) {
  const hardness = opts.hardness === undefined ? 1 : Number(opts.hardness);
  if (!Number.isFinite(hardness)) return 0;
  if (hardness < 0) return 0;
  if (hardness === 0) return Infinity;
  let f = miningSpeed263(itemName, blockName);
  const eff = opts.efficiency | 0;
  if (f > 1 && eff > 0) f += eff * eff + 1;
  if (opts.haste !== undefined && opts.haste !== null) f *= 1 + 0.2 * ((opts.haste | 0) + 1);
  if (opts.fatigue !== undefined && opts.fatigue !== null) {
    const amp = Math.max(0, Math.min(3, opts.fatigue | 0));
    f *= [0.3, 0.09, 0.0027, 8.1e-4][amp];
  }
  if (opts.inWater && !opts.aquaAffinity) f /= 5;
  if (opts.onGround === false) f /= 5;
  const canHarvest = canHarvest263(itemName, blockName, opts);
  return f / hardness / (canHarvest ? 30 : 100);
}

/** Exact ticks at the relative hardness (e.g. 22.5 for a wooden pickaxe on stone). */
export function blockBreakTicksExact263(itemName, blockName, opts = {}) {
  const hardness = opts.hardness === undefined ? 1 : Number(opts.hardness);
  if (hardness === 0) return 0;
  if (hardness < 0) return Infinity;
  const rel = relativeHardness263(itemName, blockName, opts);
  if (rel <= 0) return Infinity;
  if (!Number.isFinite(rel)) return 0;
  return 1 / rel;
}

/**
 * Whole ticks until the block breaks: progress sums each tick and breaks at
 * >= 1, so ceil(exactTicks). Instant-break blocks (hardness 0) need 0 ticks;
 * unbreakable blocks (hardness < 0) are Infinity.
 */
export function blockBreakTicks263(itemName, blockName, opts = {}) {
  const hardness = opts.hardness === undefined ? 1 : Number(opts.hardness);
  if (hardness === 0) return 0;
  if (hardness < 0) return Infinity;
  const exact = blockBreakTicksExact263(itemName, blockName, opts);
  if (!Number.isFinite(exact)) return exact === Infinity ? Infinity : 0;
  if (!(exact > 0)) return 0;
  return Math.max(1, Math.ceil(exact - 1e-9));
}

/** One-call summary used by the server dig path and tests. */
export function miningInfo263(input = {}) {
  const blockName = bare263Tag(input.blockName);
  const itemName = bare263Tag(input.itemName);
  const info = toolInfo263(itemName);
  const hardness = input.hardness === undefined ? 1 : Number(input.hardness);
  const opts = { ...input, hardness };
  const speed = miningSpeed263(itemName, blockName);
  const canHarvest = canHarvest263(itemName, blockName, opts);
  const relativeHardness = relativeHardness263(itemName, blockName, opts);
  const exactTicks = blockBreakTicksExact263(itemName, blockName, opts);
  const ticks = blockBreakTicks263(itemName, blockName, opts);
  return {
    toolKind: info ? info.kind : null,
    tier: info ? info.tier : -1,
    toolClass: requiredToolClass263(blockName),
    requiredTier: requiredTier263(blockName),
    requiresTool: blockRequiresTool263(blockName, opts),
    speed,
    canHarvest,
    relativeHardness,
    exactTicks,
    ticks,
  };
}

export default {
  TOOL_TIERS263, HAND_FREE_PICKAXE263, EXTRA_REQUIRES_TOOL263, REQUIRES_TOOL263, blockNeedsTool263, MINED_WITH_TAGS263,
  toolInfo263, requiredToolClass263, requiredTier263, blockRequiresTool263,
  miningSpeed263, canHarvest263, relativeHardness263,
  blockBreakTicksExact263, blockBreakTicks263, miningInfo263,
};
