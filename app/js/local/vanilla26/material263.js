// vanilla26/material263.js — 26.3 material-rule pass.
//
// Native port of MaterialSystem / MaterialRuleContext for the overworld rule
// tree. The base terrain is generated first (density + aquifer), then each
// column is walked from the top down exactly like MaterialSystem.buildSurface:
// stoneDepthAbove resets on air and counts solid blocks, the water column top
// is remembered, and side gradients come from the column height map.

import { Xoroshiro263 } from './noise263.js';

const AIR = 0;

function floorDiv(a, b) { return Math.floor(a / b); }

function quantize(v, step) { return Math.floor(v / step) * step; }

export class MaterialContext263 {
  /**
   * @param {object} opts
   * @param {object} opts.ctx density context
   * @param {Map<string,object>} opts.rules material_rule JSON by key
   * @param {Map<string,object>} opts.conditions material_condition JSON by key
   * @param {(name:string)=>number} opts.stateFor block name -> state id
   * @param {(x:number,z:number)=>number} opts.surfaceLevel preliminary surface
   * @param {(x:number,y:number,z:number)=>number} opts.biomeAt
   * @param {number} opts.minY
   * @param {number} opts.height
   * @param {number} opts.seaLevel
   */
  constructor({ ctx, rules, conditions, stateFor, surfaceLevel, biomeAt, minY, height, seaLevel }) {
    this.ctx = ctx;
    this.rules = rules;
    this.conditions = conditions;
    this.stateFor = stateFor;
    this.surfaceLevel = surfaceLevel;
    this.biomeAt = biomeAt;
    this.minY = minY | 0;
    this.height = height | 0;
    this.seaLevel = seaLevel | 0;

    this.surfaceNoise = ctx.noiseFor('minecraft:surface');
    this.secondaryNoise = ctx.noiseFor('minecraft:surface_secondary');
    this.surfaceRandom = Xoroshiro263.fromHashOf(ctx.rootFactory, 'minecraft:surface').forkPositional();
    this.bedrockFloorRandom = Xoroshiro263.fromHashOf(ctx.rootFactory, 'minecraft:bedrock_floor').forkPositional();
    this.bedrockRoofRandom = Xoroshiro263.fromHashOf(ctx.rootFactory, 'minecraft:bedrock_roof').forkPositional();
    this.deepslateRandom = Xoroshiro263.fromHashOf(ctx.rootFactory, 'minecraft:deepslate').forkPositional();
    this.randoms = new Map();
    this.baseRule = rules.get('minecraft:overworld');
    this.depthCache = new Map();
  }

  randomFor(name) {
    let f = this.randoms.get(name);
    if (!f) {
      f = Xoroshiro263.fromHashOf(this.ctx.rootFactory, name).forkPositional();
      this.randoms.set(name, f);
    }
    return f;
  }

  surfaceDepthAt(x, z) {
    const key = x + ',' + z;
    let v = this.depthCache.get(key);
    if (v === undefined) {
      const n = this.surfaceNoise.get(x, 0, z) * 2.75 + 3;
      const r = this.surfaceRandom.at(x, 0, z).nextDouble() * 0.25;
      v = Math.trunc(n + r);
      this.depthCache.set(key, v);
    }
    return v;
  }

  surfaceSecondaryAt(x, z) { return this.secondaryNoise.get(x, 0, z); }

  minSurfaceAt(x, z, surfaceDepth) {
    // MaterialRuleContext samples the preliminary surface density at the exact
    // column (not the aquifer's 4-block-quantized cache).
    const level = this.ctx.sample('minecraft:overworld/preliminary_surface_level', x, 0, z);
    return Math.floor(level) + surfaceDepth - 8;
  }

  anchorY(a) {
    if (!a) return this.minY;
    if (a.absolute !== undefined) return a.absolute | 0;
    if (a.above_bottom !== undefined) return this.minY + (a.above_bottom | 0);
    if (a.below_top !== undefined) return this.minY + this.height - (a.below_top | 0);
    return this.minY;
  }

  state(name) { return this.stateFor(name); }

  isAir(state) { return state === AIR; }

  /** Column base palette is state ids; water is 89 in 26.3 but infer from callback. */
  applyColumn(x, z, column, { air, water, isAir, isFluid }) {
    const surfaceDepth = this.surfaceDepthAt(x, z);
    const secondary = this.surfaceSecondaryAt(x, z);
    const minSurface = this.minSurfaceAt(x, z, surfaceDepth);
    let top = this.height - 1;
    while (top >= 0 && isAir(column[top])) top--;
    const biome = this.biomeAt(x, this.minY + top + 1, z);
    const heights = [];
    for (let dz = -1; dz <= 1; dz += 2) {
      for (let dx = -1; dx <= 1; dx += 2) {
        const nx = Math.max(0, Math.min(15, (x & 15) + dx));
        const nz = Math.max(0, Math.min(15, (z & 15) + dz));
        heights.push(this.columnTop(nx, nz));
      }
    }
    // Vanilla gradients only look inside the chunk (clamped x/z).
    const gx = this.columnTop(Math.min(15, (x & 15) + 1), z & 15) -
      this.columnTop(Math.max(0, (x & 15) - 1), z & 15);
    const gz = this.columnTop(x & 15, Math.min(15, (z & 15) + 1)) -
      this.columnTop(x & 15, Math.max(0, (z & 15) - 1));
    void heights;

    let stoneDepthAbove = 0;
    let waterHeight = -2147483648;
    let stoneDepthBelow = 0;
    for (let i = top; i >= 0; i--) {
      const st = column[i];
      const y = this.minY + i;
      if (isAir(st)) {
        stoneDepthAbove = 0;
        waterHeight = -2147483648;
        continue;
      }
      if (isFluid(st)) {
        // MaterialSystem updates the water column and skips rule evaluation on
        // fluid blocks entirely (the jump to the loop tail in buildSurface).
        if (waterHeight === -2147483648) waterHeight = y + 1;
        continue;
      }
      stoneDepthAbove++;
      // stoneDepthBelow: solid run below until first non-solid.
      let j = i - 1, depth = 1;
      while (j >= 0 && !isAir(column[j]) && !isFluid(column[j])) { j--; depth++; }
      stoneDepthBelow = depth;
      const rc = {
        x, y, z, column, index: i, biome, surfaceDepth, secondary,
        minSurface, waterHeight, stoneDepthAbove, stoneDepthBelow,
        gradientX: gx, gradientZ: gz,
        air, water, isAir, isFluid,
      };
      const out = this.evalRule(this.baseRule, rc);
      if (out !== null && out !== undefined) column[i] = out;
    }
  }

  columnTop(x, z) {
    return this.topMap ? (this.topMap.get(x + ',' + z) ?? 0) : 0;
  }

  /**
   * MaterialSystem.topMaterial: evaluate the surface rule at one position with
   * the context applyCarvingMask uses (stoneDepthAbove/Below = 1, waterHeight
   * = y+1 only under a fluid, minSurfaceLevel = y). WorldSurface heightmap
   * gradients are clamped inside the chunk exactly like getSurfaceGradientX/Z.
   * @param {(lx:number,lz:number)=>number} surfaceTop live WORLD_SURFACE_WG height (first free y)
   */
  topMaterialAt(x, y, z, underFluid, surfaceTop) {
    const lx = x & 15, lz = z & 15;
    const rc = {
      x, y, z,
      biome: this.biomeAt(x, y, z),
      surfaceDepth: this.surfaceDepthAt(x, z),
      secondary: this.surfaceSecondaryAt(x, z),
      minSurface: y,
      waterHeight: underFluid ? y + 1 : -2147483648,
      stoneDepthAbove: 1,
      stoneDepthBelow: 1,
      gradientX: surfaceTop(Math.min(lx + 1, 15), lz) - surfaceTop(Math.max(lx - 1, 0), lz),
      gradientZ: surfaceTop(lx, Math.min(lz + 1, 15)) - surfaceTop(lx, Math.max(lz - 1, 0)),
    };
    const out = this.evalRule(this.baseRule, rc);
    return out === null || out === undefined ? null : out;
  }

  evalRule(node, rc) {
    if (node === undefined || node === null) return null;
    if (typeof node === 'string') {
      if (this.rules.has(node)) return this.evalRule(this.rules.get(node), rc);
      if (this.conditions.has(node)) return this.evalCondition(this.conditions.get(node), rc) ? 1 : null;
      return null;
    }
    const type = String(node.type || '').replace('minecraft:', '');
    switch (type) {
      case 'sequence': {
        for (const r of node.sequence || []) {
          const v = this.evalRule(r, rc);
          if (v !== null && v !== undefined) return v;
        }
        return null;
      }
      case 'condition':
        return this.evalCondition(node.if_true, rc) ? this.evalRule(node.then_run, rc) : null;
      case 'block':
        return this.resolveState(node.result_state, rc) ? this.state(this.resolveState(node.result_state, rc)) : 0;
      case 'ore_vein':
        return this.oreVein(node, rc);
      case 'bandlands':
        return this.bandlands(rc);
      default:
        return null;
    }
  }

  resolveState(v, rc) {
    if (typeof v === 'string') return v;
    if (v && typeof v.name === 'string') return v.name;
    return null;
  }

  evalCondition(c, rc) {
    if (c === undefined || c === null) return false;
    if (typeof c === 'string') {
      const n = this.conditions.get(c);
      return n ? this.evalCondition(n, rc) : false;
    }
    const type = String(c.type || '').replace('minecraft:', '');
    switch (type) {
      case 'not': return !this.evalCondition(c.invert, rc);
      case 'biome': {
        const list = Array.isArray(c.biome_is) ? c.biome_is : [c.biome_is];
        return list.includes(rc.biome);
      }
      case 'stone_depth': {
        const base = c.surface_type === 'ceiling' ? rc.stoneDepthBelow : rc.stoneDepthAbove;
        const add = c.add_surface_depth ? rc.surfaceDepth : 0;
        const sec = c.secondary_depth_range
          ? Math.trunc((rc.secondary + 1) / 2 * c.secondary_depth_range)
          : 0;
        // 26.3 StoneDepthCondition: stoneDepth <= 1 + offset + surfaceDepth + secondary.
        return base <= 1 + c.offset + add + sec;
      }
      case 'water': {
        if (rc.waterHeight === -2147483648) return true;
        const add = c.add_stone_depth ? rc.stoneDepthAbove : 0;
        return rc.y + add >= rc.waterHeight + c.offset + rc.surfaceDepth * c.surface_depth_multiplier;
      }
      case 'y_above': {
        const anchor = c.anchor?.absolute ?? 0;
        const add = c.add_stone_depth ? rc.stoneDepthAbove : 0;
        return rc.y + add >= anchor + rc.surfaceDepth * c.surface_depth_multiplier;
      }
      case 'vertical_gradient': {
        const trueY = this.anchorY(c.true_at_and_below);
        const falseY = this.anchorY(c.false_at_and_above);
        if (rc.y <= trueY) return true;
        if (rc.y >= falseY) return false;
        const p = (rc.y - trueY) / (falseY - trueY);
        return this.randomFor(c.random_name).at(rc.x, rc.y, rc.z).nextFloat() < 1 - p;
      }
      case 'noise_threshold': {
        const n = this.ctx.noiseFor(c.noise);
        const v = c.is_3d ? n.get(rc.x, rc.y, rc.z) : n.get(rc.x, 0, rc.z);
        return v >= c.min_threshold && v <= c.max_threshold;
      }
      case 'above_preliminary_surface':
        return rc.y >= rc.minSurface;
      case 'hole':
        return rc.surfaceDepth <= 0;
      case 'steep':
        return rc.gradientX <= -4 || rc.gradientZ >= 4;
      case 'temperature':
        return false;
      default:
        return false;
    }
  }

  oreVein(node, rc) {
    // OreVeinRule: density gates the vein, then richness and filler-gap pick
    // ore (raw/plain) or the filler block. The same positional RNG is used for
    // all three rolls at a block.
    const d = this.ctx.sample(node.density, rc.x, rc.y, rc.z);
    if (d <= 0) return null;
    const rng = this.randomFor('minecraft:ore').at(rc.x, rc.y, rc.z);
    if (rng.nextFloat() > d) return null;
    const rich = this.ctx.sample(node.richness, rc.x, rc.y, rc.z);
    if (rng.nextFloat() < rich && this.ctx.sample(node.filler_gap, rc.x, rc.y, rc.z) < 0) {
      const state = rng.nextFloat() < node.raw_ore_chance ? node.raw_ore_block : node.ore_block;
      return this.state(this.resolveState(state, rc));
    }
    return this.state(this.resolveState(node.filler_block, rc));
  }

  bandlands(rc) {
    if (!this.bandFn) return null;
    return this.bandFn(rc.x, rc.y, rc.z);
  }
}

export function loadMaterial263({ ctx, rules, conditions, ...rest }) {
  return new MaterialContext263({ ctx, rules, conditions, ...rest });
}
