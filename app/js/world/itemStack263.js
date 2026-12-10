// itemStack263.js — native 26.3 ItemStack (item + count + component patch).
//
// 26.3 removes item damage/metadata in favour of data components. A stack's
// effective value for a component is its patch if present, else the item's
// default from itemDefaults263. This class is the local model; the network
// envelope stays in item-slot-777.
//
// Requires initItems263() and initItemDefaults263() before stacks are created.

import { getItem263, getItem263ByName } from './items263.js';
import { getItemDefaults263 } from './itemDefaults263.js';

const EMPTY_ITEM = 'air';

export class ItemStack263 {
  constructor(item, count = 1, patch = null) {
    const def = typeof item === 'string' ? getItem263ByName(item) : getItem263(item);
    if (!def) throw new Error('unknown 26.3 item: ' + item);
    this.itemId = def.id;
    this.name = def.name;
    const defaults = getItemDefaults263(def.name)?.defaults || {};
    this.defaults = defaults;
    this.components = patch ? { ...patch } : {};
    this.count = 0;
    this.setCount(count);
  }

  static empty() { return new ItemStack263(EMPTY_ITEM, 0); }

  get maxStack() {
    const n = this.defaults.max_stack_size;
    return Number.isInteger(n) ? n : 64;
  }

  get maxDamage() { return this.getComponent('max_damage') || 0; }
  get damage() { return this.getComponent('damage') || 0; }
  get isDamageable() { return this.maxDamage > 0; }
  get isEmpty() { return this.itemId === 0 || this.count <= 0; }
  get isStackable() { return this.maxStack > 1; }

  getComponent(name) {
    return Object.prototype.hasOwnProperty.call(this.components, name) ? this.components[name] : this.defaults[name];
  }

  hasComponent(name) { return this.getComponent(name) !== undefined; }

  setComponent(name, value) {
    this.components[name] = value;
    return this;
  }

  removeComponent(name) { delete this.components[name]; return this; }

  setCount(count) {
    const n = Number.isFinite(count) ? Math.trunc(count) : 0;
    this.count = Math.max(0, Math.min(n, this.maxStack));
    return this;
  }

  setDamage(damage) {
    if (!this.isDamageable) return this;
    const n = Number.isFinite(damage) ? Math.trunc(damage) : 0;
    this.setComponent('damage', Math.max(0, Math.min(n, this.maxDamage)));
    return this;
  }

  grow(n) { this.setCount(this.count + (Number.isFinite(n) ? Math.trunc(n) : 0)); return this; }

  copy() { return new ItemStack263(this.itemId, this.count, { ...this.components }); }

  split(n) {
    const take = Math.max(0, Math.min(Number.isFinite(n) ? Math.trunc(n) : 0, this.count));
    if (take === 0) return ItemStack263.empty();
    this.count -= take;
    return new ItemStack263(this.itemId, take, { ...this.components });
  }

  matches(other) {
    if (!(other instanceof ItemStack263) || other.itemId !== this.itemId) return false;
    return stableComponents(this.components) === stableComponents(other.components);
  }

  toString() { return this.count + 'x ' + this.name + (this.components && Object.keys(this.components).length ? ' ' + JSON.stringify(this.components) : ''); }
}

function stableComponents(components) {
  const keys = Object.keys(components).sort();
  return JSON.stringify(keys.map((k) => [k, components[k]]));
}

export function createItemStack263(item, count = 1, components = null) {
  return new ItemStack263(item, count, components);
}

export default ItemStack263;
