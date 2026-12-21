import {appendAdventureTooltips,tooltipHideFlags} from './adventure-tooltip.js';
// Item metadata helpers: names, tooltips, stack sizes, durability, use actions, tool speeds.
import { simplify } from '../protocol/nbt.js';
import { blocks } from '../world/blocks.js';
import {
  initLive263, itemToolInfo, isRichBlockDef, tierCanHarvest,
  blockName263ForRow, is263AwareBlockDef,
} from '../world/live263.js';
import { initItemDefaults263, itemDefault263 } from '../world/itemDefaults263.js';
import * as mining263 from '../local/vanilla26/mining263.js';
import { ItemNames } from './itemnames.js';
import { POTIONS, getPotionEffects, liquidColor, modifierAmount } from './potionhelper.js';

const ENCH_NAMES = {
  0: 'protect.all', 1: 'protect.fire', 2: 'protect.fall', 3: 'protect.explosion', 4: 'protect.projectile', 5: 'oxygen',
  6: 'waterWorker', 7: 'thorns', 8: 'waterWalker', 16: 'damage.all', 17: 'damage.undead', 18: 'damage.arthropods',
  19: 'knockback', 20: 'fire', 21: 'lootBonus', 32: 'digging', 33: 'untouching', 34: 'durability', 35: 'lootBonusDigger',
  48: 'arrowDamage', 49: 'arrowKnockback', 50: 'arrowFire', 51: 'arrowInfinite', 61: 'lootBonusFishing', 62: 'fishingSpeed',
  // 26.3 post-1.8 enchantments (ids 70..87 from app/data/mc263-enchantments.json);
  // LANG_ALIAS in assets.js maps 'enchantment.<name>' to enchantment.minecraft.<name>.
  70: 'binding_curse', 71: 'breach', 72: 'channeling', 73: 'density', 74: 'frost_walker',
  75: 'impaling', 76: 'loyalty', 77: 'lunge', 78: 'mending', 79: 'multishot', 80: 'piercing',
  81: 'quick_charge', 82: 'riptide', 83: 'soul_speed', 84: 'sweeping_edge', 85: 'swift_sneak',
  86: 'vanishing_curse', 87: 'wind_burst',
};

// Bare 26.3 item name for a live stack (legacy ids resolve through the item row).
const bare263Item = (s) => String(s == null ? '' : s).replace(/^#/, '').replace(/^minecraft:/, '');

// Does this block need the correct tool for drops? Legacy rows carry the
// explicit flag; rich/live rows read the 26.3 tag rule (blockNeedsTool263 from
// mining263.js when present, else the needs_*_tool tiers).
function blockNeedsTool263For(row, name) {
  if (row && typeof row.requiresTool === 'boolean') return row.requiresTool;
  if (typeof mining263.blockNeedsTool263 === 'function') return !!mining263.blockNeedsTool263(name);
  if (name === 'cobweb' || name === 'snow_block') return true;
  try { return mining263.requiredTier263(name) > 0; } catch { return false; }
}

const ROMAN = ['', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'];

// A 26.3 text component (custom name, lore line) to plain text. Handles a plain
// string, {text}, {translate} and {extra} lists; null when there is no text.
export function componentText(v) {
  if (v == null) return null;
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  if (Array.isArray(v)) {
    const parts = v.map(componentText).filter((s) => s != null);
    return parts.length ? parts.join('') : null;
  }
  if (typeof v === 'object') {
    if (v.text !== undefined || v.extra !== undefined) {
      const a = v.text !== undefined ? componentText(v.text) : '';
      const b = v.extra !== undefined ? componentText(v.extra) : '';
      return (a || '') + (b || '');
    }
    if (v.translate !== undefined) return v.translate;
  }
  return null;
}

const FOOD_IDS = new Set([260, 282, 297, 319, 320, 322, 349, 350, 357, 360, 363, 364, 365, 366, 367, 375, 391, 392, 393, 394, 396, 400, 411, 412, 413, 423, 424, 7001, 7002, 2408]);
const SWORDS = new Set([267, 268, 272, 276, 283]);
// Legacy 1.8 tool item ids used by the old harvestTools/material tables.
const OLD_TOOL_TIER = new Map();
for (const [id, name] of [
  [256, 'iron_shovel'], [257, 'iron_pickaxe'], [258, 'iron_axe'], [267, 'iron_sword'], [292, 'iron_hoe'],
  [269, 'wooden_shovel'], [270, 'wooden_pickaxe'], [271, 'wooden_axe'], [268, 'wooden_sword'], [290, 'wooden_hoe'],
  [273, 'stone_shovel'], [274, 'stone_pickaxe'], [275, 'stone_axe'], [272, 'stone_sword'], [291, 'stone_hoe'],
  [277, 'diamond_shovel'], [278, 'diamond_pickaxe'], [279, 'diamond_axe'], [276, 'diamond_sword'], [293, 'diamond_hoe'],
  [284, 'golden_shovel'], [285, 'golden_pickaxe'], [286, 'golden_axe'], [283, 'golden_sword'], [294, 'golden_hoe'],
]) OLD_TOOL_TIER.set(id, name);
const RARITY_UNCOMMON = new Set([384, 399, 2256, 2257, 2258, 2259, 2260, 2261, 2262, 2263, 2264, 2265, 2266, 2267, 397, 138, 116, 322]);

export class Items {
  constructor(assets) {
    this.assets = assets;
    try {
      if (assets && assets.data) {
        initLive263({ blocks: assets.data.blocks, items: assets.data.items });
        const d263 = assets.data['mc263-item-defaults'];
        if (d263) initItemDefaults263(d263);
      }
    } catch {}
    this.names = new ItemNames(assets, this);
    this.byId = assets.itemsById;
    this.byName = assets.itemsByName;
    this.maps = new Map();
    this.materials = assets.data.materials;
    this.foods = new Map();
    for (const f of assets.data.foods) this.foods.set(f.id, f);
  }

  def(id) { return this.byId.get(id) || null; }

  name(id) { const d = this.def(id); return d ? d.name : 'unknown'; }

  maxStack(id) {
    const d = this.def(id);
    return d && d.stackSize ? d.stackSize : 64;
  }

  maxDurability(id) {
    const d = this.def(id);
    if (!d) return 0;
    // Real 26.3 max_damage component when the defaults table is loaded; the
    // legacy maxDurability / max_damage row fields stay for old saves/mods.
    const real = itemDefault263(d.name263 || d.name, 'max_damage');
    return d.maxDurability || d.max_damage || real || (d.defaults && d.defaults.max_damage) || 0;
  }

  // A 26.3 stack (world/itemStack263.js) carries its values as data components;
  // a 1.8 stack carries damage + NBT. This view is what the item UI reads, so
  // every tooltip row works for both kinds of stack.
  stackComponents(item) {
    if (!item || typeof item.getComponent !== 'function' || !item.components) return null;
    const lore = item.getComponent('lore');
    const rawName = item.getComponent('item_name');
    const literal = rawName && (typeof rawName === 'string' || (typeof rawName === 'object' && rawName.text !== undefined));
    return {
      customName: componentText(item.getComponent('custom_name')),
      // a literal item_name is usable; a translation key belongs to the 26.3
      // language table, which this build does not carry, so fall back to the 1.8 name
      itemName: literal ? componentText(rawName) : null,
      lore: Array.isArray(lore) ? lore.map(componentText).filter((l) => l != null) : [],
      damage: item.getComponent('damage') || 0,
      maxDamage: item.getComponent('max_damage') || 0,
    };
  }

  damageOf(item) {
    const c = this.stackComponents(item);
    return c ? c.damage : (item && item.damage) || 0;
  }

  maxDamageOf(item) {
    const c = this.stackComponents(item);
    return c ? c.maxDamage : this.maxDurability(item.id);
  }

  isDamageable(item) { return this.maxDamageOf(item) > 0; }

  nbt(item) {
    if (!item || !item.nbt) return null;
    if (!item._simple) item._simple = simplify(item.nbt) || {};
    return item._simple;
  }

  // ItemStack.getDisplayName: custom name, else the translated item name
  displayName(item) {
    const c = this.stackComponents(item);
    if (c && c.customName) return c.customName;
    if (c && c.itemName) return c.itemName;
    if (c) {
      // 26.3 name -> the 1.8 item of the same name, else the name in words
      const d1 = this.byName && this.byName.get(item.name);
      return d1 ? d1.displayName : String(item.name || 'unknown').replace(/_/g, ' ');
    }
    const tag = this.nbt(item);
    if (tag && tag.display && tag.display.Name) return tag.display.Name;
    const d = this.def(item.id);
    if (!d) return 'Unknown (' + item.id + ')';
    if (item.id === 387 && tag && tag.title) return tag.title;
    if (item.id === 397 && item.damage === 3 && tag && tag.SkullOwner) {
      const owner = typeof tag.SkullOwner === 'string' ? tag.SkullOwner : tag.SkullOwner.Name;
      if (owner) return this.assets.translate('item.skull.player.name', [owner]);
    }
    let english = d.displayName;
    if (d.variations) {
      const v = d.variations.find((x) => x.metadata === item.damage);
      if (v) english = v.displayName;
    }
    return this.names.name(item, d, english);
  }

  potionName(item) { return this.names.potion(item); }

  // ItemPotion.getEffects: CustomPotionEffects, else PotionHelper.getPotionEffects(damage)
  potionEffects(item) {
    const tag = this.nbt(item);
    if (tag && Array.isArray(tag.CustomPotionEffects)) {
      return tag.CustomPotionEffects.filter((e) => POTIONS[e.Id & 255]).map((e) => ({ id: e.Id & 255, amplifier: e.Amplifier | 0, duration: e.Duration | 0, particles: e.ShowParticles === undefined ? true : !!e.ShowParticles }));
    }
    return getPotionEffects(item.damage || 0);
  }

  // ItemPotion.getColorFromItemStack: PotionHelper.getLiquidColor(damage); a
  // custom colour (CustomPotionColor) wins, and a lingering potion carries its
  // effects in the tag, so use those when the damage value has none.
  potionColor(item) {
    const tag = this.nbt(item);
    if (tag && tag.CustomPotionColor !== undefined) return tag.CustomPotionColor | 0;
    let effs = getPotionEffects(item.damage || 0);
    if (!effs.length) effs = this.potionEffects(item);
    if (!effs.length) return 0x385dc6; // PotionHelper water colour
    return liquidColor(effs);
  }

  // ItemPotion.addInformation (water bottles show nothing)
  potionTooltip(item, lines) {
    if (!item.damage) return;
    const t = (k, ...a) => this.assets.translate(k, a).trim();
    const effects = this.potionEffects(item), mods = [];
    if (!effects.length) lines.push('§7' + t('potion.empty'));
    for (const e of effects) {
      const p = POTIONS[e.id];
      let s = t(p.name);
      for (const [attr, amount, op] of p.mods || []) mods.push([attr, modifierAmount(e.id, e.amplifier, amount), op]);
      if (e.amplifier > 0) s += ' ' + t('potion.potency.' + e.amplifier);
      if (e.duration > 20) { const sec = Math.floor(e.duration / 20), m = Math.floor(sec / 60), r = sec % 60; s += ' (' + m + ':' + (r < 10 ? '0' : '') + r + ')'; }
      lines.push((p.bad ? '§c' : '§7') + s);
    }
    if (!mods.length) return;
    lines.push('');
    lines.push('§5' + t('potion.effects.whenDrank'));
    const fmt = (d) => String(Math.round(d * 100) / 100); // ItemStack.DECIMALFORMAT "#.##"
    for (const [attr, amount, op] of mods) {
      const d = op === 1 || op === 2 ? amount * 100 : amount;
      if (amount > 0) lines.push('§9' + t('attribute.modifier.plus.' + op, fmt(d), t('attribute.name.' + attr)));
      else if (amount < 0) lines.push('§c' + t('attribute.modifier.take.' + op, fmt(-d), t('attribute.name.' + attr)));
    }
  }

  // ItemStack.hasEffect (the glint): enchanted items, plus ItemPotion.hasEffect for potions with any effect
  hasEffect(item) {
    if (!item) return false;
    if (item.id === 373 && this.potionEffects(item).length) return true;
    return this.isEnchanted(item);
  }

  enchantments(item) {
    const tag = this.nbt(item);
    if (!tag) return [];
    const list = tag.ench || tag.StoredEnchantments || [];
    return list.map((e) => ({ id: e.id, lvl: e.lvl }));
  }

  isEnchanted(item) {
    if (!item) return false;
    if (item.id === 403 || item.id === 322 && item.damage === 1) return true;
    if (item.id === 384 || item.id === 399) return true;
    return this.enchantments(item).length > 0;
  }

  // Enchantment.getTranslatedName (1.8: name and level); null for an unknown enchantment
  enchantmentName(id, level) {
    if (!ENCH_NAMES[id]) return null;
    return this.assets.translate('enchantment.' + ENCH_NAMES[id]) + ' ' + this.assets.translate('enchantment.level.' + level);
  }

  enchantLevel(item, id) {
    if (!item) return 0;
    const e = this.enchantments(item).find((x) => x.id === id);
    return e ? e.lvl : 0;
  }

  tooltip(item, advanced = false) {
    const lines = [];
    let name = this.displayName(item);
    const tag = this.nbt(item);
    const comp = this.stackComponents(item);
    const hasCustom = (comp && comp.customName) || (tag && tag.display && tag.display.Name);
    let color = '';
    if (this.isEnchanted(item) && item.id !== 384) color = '§b';
    else if (RARITY_UNCOMMON.has(item.id)) color = '§e';
    if (item.id === 322 && item.damage === 1) color = '§d';
    if (item.id === 399) color = '§e';
    if (hasCustom) name = '§o' + name;
    if (advanced) {
      const d = this.def(item.id);
      const dmg = this.damageOf(item);
      const sub = dmg || this.maxDamageOf(item) ? `/${dmg}` : '';
      const idNum = item.id !== undefined ? item.id : item.itemId;
      name += ` (#${String(idNum ?? 0).padStart(4, '0')}${sub})`;
      void d;
    }
    lines.push(color + name);
    const t = (k, ...a) => this.assets.translate(k, a);
    if (item.id === 373) this.potionTooltip(item, lines);
    if (tag && tag.author && item.id === 387) lines.push('§7' + t('book.byAuthor', tag.author));
    const rec = this.names.recordDescription(item.id);
    if (rec) lines.push('§7' + rec);
    if (!(tooltipHideFlags(item)&1)) for (const e of this.enchantments(item)) {
      const key = 'enchantment.' + (ENCH_NAMES[e.id] || 'unknown');
      const ename = this.assets.translate(key);
      const lvl = this.assets.translate('enchantment.level.' + e.lvl);
      lines.push('§7' + ename + ' ' + (lvl.startsWith('enchantment.') ? e.lvl : lvl));
    }
    if (comp && comp.lore.length) for (const l of comp.lore) lines.push('§5§o' + l);
    if (tag && tag.display) {
      if (tag.display.color !== undefined && (item.id >= 298 && item.id <= 301)) {
        lines.push(advanced ? '§7Color: #' + tag.display.color.toString(16).toUpperCase() : '§7§o' + t('item.dyed'));
      }
      if (tag.display.Lore) for (const l of tag.display.Lore) lines.push('§5§o' + l);
    }
    const weapon = { 267: 6, 268: 4, 272: 5, 276: 7, 283: 4, 258: 3, 271: 3, 275: 4, 279: 6, 286: 3,
      256: 2.5, 269: 1, 273: 2, 277: 4, 284: 1, 257: 4, 270: 2, 274: 3, 278: 5, 285: 2 };
    if (!(tooltipHideFlags(item)&2) && weapon[item.id] !== undefined) {
      const sharp = this.enchantLevel(item, 16);
      const dmg = weapon[item.id] + 1 + sharp * 1.25;
      lines.push('');
      lines.push('§9' + t('attribute.modifier.plus.0', String(Math.round(dmg * 100) / 100), t('attribute.name.generic.attackDamage')));
    }
    appendAdventureTooltips(this,item,lines);
    if (advanced && this.isDamageable(item) && this.damageOf(item) > 0) {
      lines.push('Durability: ' + (this.maxDamageOf(item) - this.damageOf(item)) + ' / ' + this.maxDamageOf(item));
    }
    return lines;
  }

  // Use action: 'none' | 'eat' | 'drink' | 'block' | 'bow' | 'brush'
  useAction(item) {
    if (!item) return 'none';
    if (item.id === 373 && !(item.damage & 16384)) return 'drink';
    if (item.id === 335) return 'drink';
    if (FOOD_IDS.has(item.id)) return 'eat';
    const d = this.def(item.id);
    if (d && (d.food || itemDefault263(d.name263 || d.name, 'food') || (d.defaults && d.defaults.food))) return 'eat';
    if (SWORDS.has(item.id)) return 'block';
    if (d && /_sword$/.test(d.name || '')) return 'block';
    if (d && (d.name === 'brush' || d.name === 'minecraft:brush')) return 'brush';
    if (item.id === 261) return 'bow';
    return 'none';
  }

  useDuration(item) {
    const a = this.useAction(item);
    if (a === 'eat' || a === 'drink') return item.id === 322 ? 32 : 32;
    if (a === 'brush') return 200; // BrushItem.getUseDuration
    if (a === 'block' || a === 'bow') return 72000;
    return 0;
  }

  isFood(item) {
    if (!item) return false;
    if (FOOD_IDS.has(item.id)) return true;
    const d = this.def(item.id);
    return !!(d && (d.food || itemDefault263(d.name263 || d.name, 'food') || (d.defaults && d.defaults.food)));
  }

  // Legacy tool class of an old block, inferred from its harvestTools keys
  // and material when a post-1.8 tool id is used on a 1.8-shaped block.
  _legacyBlockTool(blockDef) {
    if (!blockDef) return 'none';
    const ht = blockDef.harvestTools || {};
    for (const k of Object.keys(ht)) {
      const name = OLD_TOOL_TIER.get(k | 0);
      if (name) return name.split('_').pop();
    }
    const m = blockDef.material;
    if (m === 'rock' || m === 'iron' || m === 'anvil' || m === 'ore') return 'pickaxe';
    if (m === 'wood') return 'axe';
    if (m === 'dirt' || m === 'sand' || m === 'snow' || m === 'clay') return 'shovel';
    if (m === 'plant' || m === 'leaves' || m === 'vine') return 'hoe';
    if (m === 'cloth') return 'shears';
    return 'none';
  }

  // 26.3 block break speed / harvest for a live block row, read from the real
  // tags (mined-with block tags, needs_*_tool tiers, item tool rules).
  miningInfo263(item, blockDef) {
    const name = blockName263ForRow(blockDef);
    const def = item ? this.def(item.id) : null;
    const itemName = item ? bare263Item((def && def.name) || item.name263 || item.name || '') : '';
    const requiresTool = blockNeedsTool263For(blockDef, name);
    return {
      blockName: name,
      itemName,
      requiresTool,
      speed: mining263.miningSpeed263(itemName, name),
      canHarvest: mining263.canHarvest263(itemName, name, { requiresTool }),
    };
  }

  // ItemTool.getStrVsBlock
  strVsBlock(item, blockDef, opts = {}) {
    // 26.3 rows (enriched legacy rows and rich live rows) use the tag-driven
    // rules. Plain 1.8 block defs, or opts.legacy from a legacy chunk, keep
    // the old 1.8 material/table path exactly as before.
    if (!opts.legacy && is263AwareBlockDef(blockDef)) {
      return item ? this.miningInfo263(item, blockDef).speed : this.miningInfo263(null, blockDef).speed;
    }
    if (!item) return 1;
    const def = this.def(item.id);
    const info = itemToolInfo(item, def);
    const rich = isRichBlockDef(blockDef);
    const name = blockDef && blockDef.name;
    const material = blockDef && blockDef.material;

    // Shears keep their vanilla exceptions on both old and new blocks.
    if (item.id === 359 || (info && info.isShears)) {
      if (name === 'web' || name === 'cobweb' || material === 'leaves' || material === 'plant' ||
          (rich && blockDef.tool === 'shears' && /leaves|vine|wool/.test(name || ''))) return 15;
      if (material === 'wool' || material === 'cloth' || (rich && blockDef.tool === 'shears')) return 5;
      return 1;
    }
    // Sword block speeds.
    if (SWORDS.has(item.id) || (info && info.isSword)) {
      if (name === 'web' || name === 'cobweb') return 15;
      const m = material;
      if (m === 'plant' || m === 'leaves' || name === 'vine' || name === 'pumpkin' || name === 'melon_block' ||
          (rich && (blockDef.tool === 'none' || /leaves|plant|flower|grass/.test(name || '')))) return 1.5;
      return 1;
    }

    if (rich) {
      if (!info || !info.kind) return 1;
      if (blockDef.tool && blockDef.tool !== 'none' && blockDef.tool !== info.kind) return 1;
      if (!blockDef.tool || blockDef.tool === 'none') return 1;
      if (Number.isFinite(info.speed)) return info.speed;
      const speeds = { 0: 2, 1: 4, 2: 6, 3: 8, 4: 9 };
      if (/^golden_/.test(info.name || '')) return 12;
      return speeds[info.tier] ?? 2;
    }

    // Legacy 1.8 block: old material table first (all 1.8 tool ids).
    const table = material ? this.materials[material] : null;
    if (table && info && typeof table[info.id] === 'number') return table[info.id];
    // A new 26.3 tool mining a 1.8-shaped block: infer the class and use the
    // tool's own 26.3 speed rule/tier.
    if (info && info.kind) {
      const need = this._legacyBlockTool(blockDef);
      if (need !== 'none' && need === info.kind) {
        if (Number.isFinite(info.speed)) return info.speed;
        if (/^golden_/.test(info.name || '')) return 12;
        return ({ 0: 2, 1: 4, 2: 6, 3: 8, 4: 9 })[info.tier] ?? 2;
      }
    }
    return 1;
  }

  canHarvest(item, blockDef, opts = {}) {
    if (!blockDef) return true;
    if (!opts.legacy && is263AwareBlockDef(blockDef)) return this.miningInfo263(item, blockDef).canHarvest;
    const ht = blockDef.harvestTools;
    const hasHt = ht && typeof ht === 'object' && Object.keys(ht).length > 0;
    const level = Number.isFinite(blockDef.harvestLevel) ? blockDef.harvestLevel : -1;
    // Legacy rows enriched from 26.3 data carry requiresTool explicitly.
    // requiresTool false means the block drops by hand even when it has a
    // preferred tool (planks, logs, dirt, ...).
    if (blockDef.requiresTool === false) return true;
    // Expanded 26.3 rows: harvestLevel <= 0 means no tool tier is required.
    // (Their harvestTools map only lists tools that speed up mining.)
    if (isRichBlockDef(blockDef) && level <= 0 && blockDef.requiresTool !== true) return true;
    const def = item ? this.def(item.id) : null;
    const info = item ? itemToolInfo(item, def) : null;
    // Expanded 26.3 rows carry harvestLevel + tool + a harvestTools map.
    // An empty map with harvestLevel <= 0 means no tool is required.
    if (hasHt) {
      if (item && ht[item.id]) return true;
      if (blockDef.tool && blockDef.tool !== 'none' && info && info.kind && info.kind !== blockDef.tool && !info.isSword) return false;
      if (!hasHt && level > 0) return tierCanHarvest(item, level, def);
      // Old 1.8 harvestTools list old tier ids: also accept a valid new tool
      // tier at or above the minimum tier represented in the old map.
      if (info && info.tier >= 0) {
        let minTier = 99;
        for (const k of Object.keys(ht)) {
          const nm = OLD_TOOL_TIER.get(k | 0);
          if (!nm) continue;
          const w = nm.split('_')[0];
          const t = w === 'iron' ? 2 : w === 'stone' ? 1 : w === 'diamond' ? 3 : w === 'netherite' ? 4 : w === 'copper' ? 1 : 0;
          if (t < minTier) minTier = t;
        }
        if (minTier < 99) {
          if (blockDef.tool && blockDef.tool !== 'none' && info.kind && info.kind !== blockDef.tool && !info.isSword) return false;
          return info.tier >= minTier;
        }
      }
      return false;
    }
    if (level > 0) {
      if (blockDef.tool && blockDef.tool !== 'none' && info && info.kind && info.kind !== blockDef.tool && !info.isSword) return false;
      return tierCanHarvest(item, level, def);
    }
    return true;
  }

  isBlockItem(id) {
    if (id > 0 && id < 4096 && !!blocks[id]) return true;
    // post-1.8 convention: block N >= 200 has item N + 2100
    const b = id - 2100;
    return b >= 200 && b < 4096 && !!blocks[b];
  }

  updateMap(p) {
    let m = this.maps.get(p.itemDamage);
    if (!m) { m = { colors: new Uint8Array(128 * 128), rgb: null, icons: [], scale: p.scale, version: 0 }; this.maps.set(p.itemDamage, m); }
    m.scale = p.scale;
    m.icons = p.icons;
    if (Array.isArray(p.decorations)) m.decorations = p.decorations;
    else if (!Array.isArray(m.decorations)) m.decorations = [];
    if (p.columns > 0 && p.data) {
      for (let i = 0; i < p.columns; i++) {
        for (let j = 0; j < p.rows; j++) {
          m.colors[(p.y + j) * 128 + p.x + i] = p.data[j * p.columns + i];
        }
      }
    }
    // Exact 26.3 biome-tinted RGB (optional; legacy packets omit it).
    if (p.columns > 0 && p.rgb) {
      if (!m.rgb) m.rgb = new Uint8Array(128 * 128 * 3);
      for (let j = 0; j < p.rows; j++) {
        for (let i = 0; i < p.columns; i++) {
          const src = (j * p.columns + i) * 3;
          const dst = ((p.y + j) * 128 + p.x + i) * 3;
          m.rgb[dst] = p.rgb[src]; m.rgb[dst + 1] = p.rgb[src + 1]; m.rgb[dst + 2] = p.rgb[src + 2];
        }
      }
    }
    m.version++;
  }
}

export { SWORDS, FOOD_IDS };
