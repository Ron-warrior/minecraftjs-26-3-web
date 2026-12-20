// JS reference evaluator for real 26.3 mob loot tables.
// Mirrors rustcore/src/loot.rs (same draw order, same Java LCG).
import DATA from './loot-data263.js';
import { entityHasTag263 } from './entity-tags263.js';
import { damageHasTag263 } from './damage263.js';

const TABLES = DATA.tables;
const TABLE_NAMES = Object.keys(TABLES);
const TABLE_INDEX = new Map(TABLE_NAMES.map((n, i) => [n, i]));
const MULT = 0x5DEECE66Dn;
const ADD = 0xBn;
const MASK = (1n << 48n) - 1n;

function nextBits(state, bits) {
  state.s = (state.s * MULT + ADD) & MASK;
  return Number(state.s >> BigInt(48 - bits));
}
function nextInt(state, bound) {
  if (bound <= 0) return 0;
  if ((bound & (bound - 1)) === 0) {
    return nextBits(state, 31) >>> (31 - Math.log2(bound));
  }
  for (;;) {
    const bits = nextBits(state, 31);
    const val = bits % bound;
    if (bits - val + (bound - 1) >= 0) return val;
  }
}
function nextFloat(state) {
  return nextBits(state, 24) / 16777216;
}

const MOB_TABLE = {
  50: 'entities/creeper', 51: 'entities/skeleton', 52: 'entities/spider',
  53: 'entities/giant', 54: 'entities/zombie', 55: 'entities/slime',
  56: 'entities/ghast', 57: 'entities/zombified_piglin', 58: 'entities/enderman',
  59: 'entities/cave_spider', 60: 'entities/silverfish', 61: 'entities/blaze',
  62: 'entities/magma_cube', 63: 'entities/ender_dragon', 64: 'entities/wither',
  65: 'entities/bat', 66: 'entities/witch', 67: 'entities/endermite',
  68: 'entities/guardian', 69: 'entities/shulker', 90: 'entities/pig',
  91: 'entities/sheep', 92: 'entities/cow', 93: 'entities/chicken',
  94: 'entities/squid', 95: 'entities/wolf', 96: 'entities/mooshroom',
  97: 'entities/snow_golem', 98: 'entities/ocelot', 99: 'entities/iron_golem',
  100: 'entities/horse', 101: 'entities/rabbit', 102: 'entities/turtle',
  103: 'entities/drowned', 104: 'entities/phantom', 105: 'entities/cod',
  106: 'entities/salmon', 107: 'entities/pufferfish', 108: 'entities/tropical_fish',
  109: 'entities/dolphin', 110: 'entities/husk', 111: 'entities/stray',
  112: 'entities/polar_bear', 113: 'entities/vindicator', 114: 'entities/evoker',
  115: 'entities/vex', 116: 'entities/llama', 117: 'entities/parrot',
  118: 'entities/zombie_horse', 119: 'entities/donkey', 120: 'entities/villager',
  // 26.3 roster: legacy ids 121-159 (audit order).
  121: 'entities/allay', 122: 'entities/armadillo', 123: 'entities/axolotl',
  124: 'entities/bee', 125: 'entities/bogged', 126: 'entities/breeze',
  127: 'entities/camel', 128: 'entities/camel_husk', 129: 'entities/cat',
  130: 'entities/copper_golem', 131: 'entities/creaking', 132: 'entities/elder_guardian',
  133: 'entities/fox', 134: 'entities/frog', 135: 'entities/happy_ghast',
  136: 'entities/glow_squid', 137: 'entities/goat', 138: 'entities/hoglin',
  139: 'entities/illusioner', 140: 'entities/mule', 141: 'entities/nautilus',
  142: 'entities/panda', 143: 'entities/parched', 144: 'entities/piglin',
  145: 'entities/piglin_brute', 146: 'entities/pillager', 147: 'entities/ravager',
  148: 'entities/skeleton_horse', 149: 'entities/sniffer', 150: 'entities/strider',
  151: 'entities/sulfur_cube', 152: 'entities/tadpole', 153: 'entities/trader_llama',
  154: 'entities/wandering_trader', 155: 'entities/warden', 156: 'entities/wither_skeleton',
  157: 'entities/zoglin', 158: 'entities/zombie_nautilus', 159: 'entities/zombie_villager',
};

export function lootTableForMob(mobType, flags = 0) {
  let name = MOB_TABLE[mobType | 0];
  if (!name) return -1;
  if (mobType === 51 && (flags & 1)) name = 'entities/wither_skeleton';
  if (mobType === 68 && (flags & 2)) name = 'entities/elder_guardian';
  const idx = TABLE_INDEX.get(name);
  return idx === undefined ? -1 : idx;
}

export function lootTableNameAt(id) {
  return TABLE_NAMES[id] || null;
}

function condWhoKind(who, ctx) {
  if (who === 'attacker') return ctx[10] | 0;
  if (who === 'direct_attacker') return ctx[11] | 0;
  if (who === 'source_entity') return ctx[12] | 0;
  if (who === 'direct_entity') return ctx[13] | 0;
  return ctx[0] | 0;
}
// Raw who slot for entity-tag checks: a legacy mob type id or a bare 26.3
// entity name string ('zombie', 'minecraft:zombie').
function condWhoRaw(who, ctx) {
  if (who === 'attacker') return ctx[10];
  if (who === 'direct_attacker') return ctx[11];
  if (who === 'source_entity') return ctx[12];
  if (who === 'direct_entity') return ctx[13];
  return ctx[0];
}
// Legacy engine mob type id -> real 26.3 entity name (for entity tags).
function entityNameForKind(kind, ctx) {
  const k = kind | 0;
  let name = MOB_TABLE[k];
  if (!name) return '';
  if (k === 51 && ((ctx[16] | 0) & 1)) name = 'entities/wither_skeleton';
  if (k === 68 && ((ctx[16] | 0) & 2)) name = 'entities/elder_guardian';
  return name.replace(/^entities\//, '');
}
function condWhoEntityName(who, ctx) {
  const raw = condWhoRaw(who, ctx);
  if (typeof raw === 'string') {
    return raw.replace(/^minecraft:/, '').replace(/^entities\//, '');
  }
  const k = raw | 0;
  return k > 0 ? entityNameForKind(k, ctx) : '';
}
// ctx[15] damage-source contract:
//   string -> a damage cause or 26.3 damage type name ('arrow', 'lightning_bolt',
//             'in_fire', ...), checked with the real damage_type tag table;
//   number -> bit mask: 1 is_projectile, 2 is_lightning, 4 is_explosion,
//             8 is_fire, 16 is_freezing, 32 is_fall, 64 is_drowning.
const DAMAGE_TAG_BITS = {
  is_projectile: 1, is_lightning: 2, is_explosion: 4, is_fire: 8,
  is_freezing: 16, is_fall: 32, is_drowning: 64,
};
function evalCond(c, ctx, state) {
  if (!c) return true;
  switch (c.type) {
    case 'kbp': return (ctx[1] | 0) !== 0;
    case 'random': return nextFloat(state) < c.chance;
    case 'random_ench': {
      const L = ctx[2] | 0;
      const ch = L > 0 ? c.base + (L - 1) * c.per : c.unenchanted;
      return nextFloat(state) < ch;
    }
    case 'all': {
      for (const t of c.terms) if (!evalCond(t, ctx, state)) return false;
      return true;
    }
    case 'any': {
      for (const t of c.terms) if (evalCond(t, ctx, state)) return true;
      return false;
    }
    case 'not': return !evalCond(c.term, ctx, state);
    case 'flag': {
      if (c.who !== 'this') return false;
      const v = c.flag === 'is_baby' ? (ctx[5] | 0) !== 0 : (ctx[3] | 0) !== 0;
      return v === c.value;
    }
    case 'etype_tag': {
      // Real 26.3 entity_type tag lookup (skeletons, undead, arthropod, ...).
      const name = condWhoEntityName(c.who, ctx);
      return !!name && entityHasTag263(name, c.tag);
    }
    case 'etype': return condWhoKind(c.who, ctx) === (c.kind || 0);
    case 'direct_etype': return (ctx[13] | 0) === (c.kind || 0);
    case 'source_etype': return (ctx[12] | 0) === (c.kind || 0);
    case 'frog_variant': {
      const want = { warm: 1, cold: 2, temperate: 3 }[c.variant] || 0;
      const src = ctx[12] | 0;
      return (src === 134 || src === 200) && (ctx[14] | 0) === want;
    }
    case 'damage_tag': {
      const src = ctx[15];
      let set;
      if (typeof src === 'string' && src) {
        set = damageHasTag263(src, c.tag);
      } else {
        const bit = DAMAGE_TAG_BITS[c.tag] || 0;
        set = bit !== 0 && (((src | 0) & bit) !== 0);
      }
      return set === !!c.expected;
    }
    case 'sheep_color': return (ctx[6] | 0) === c.color;
    case 'sheep_sheared': return ((ctx[7] | 0) !== 0) === c.sheared;
    case 'cube_size': {
      const sz = ctx[8] | 0;
      if (c.op === 'eq') return sz === c.value;
      if (c.op === 'ge') return sz >= c.value;
      return sz >= c.value && sz <= c.value2;
    }
    case 'vehicle': return (ctx[9] | 0) === (c.kind || 0);
    case 'mainhand_smelts': return ctx[4] === true || (ctx[4] | 0) !== 0;
    default: return false;
  }
}

/** Evaluate one compact loot condition against a roll context (for tests/tools). */
export function lootConditionMatches263(cond, ctx, state = { s: 0n }) {
  return !!evalCond(cond, ctx, state);
}
function condsPass(conds, ctx, state) {
  if (!conds) return true;
  if (Array.isArray(conds)) {
    for (const c of conds) if (!evalCond(c, ctx, state)) return false;
    return true;
  }
  return evalCond(conds, ctx, state);
}

const SMELT = {
  '319:0': [320, 0], '363:0': [364, 0], '365:0': [366, 0], '423:0': [424, 0],
  '411:0': [412, 0], '349:0': [350, 0], '349:1': [350, 1], '392:0': [393, 0],
};
function applyMods(stacks, mods, ctx, state) {
  if (!mods) return;
  for (const m of mods) {
    switch (m.type) {
      case 'set_count':
        for (const s of stacks) s.count = m.min === m.max ? m.min : m.min + nextInt(state, m.max - m.min + 1);
        break;
      case 'loot_inc': {
        const L = ctx[2] | 0;
        if (L > 0) {
          const f = nextFloat(state);
          const span = (m.max || 0) - (m.min || 0);
          const add = Math.floor(((m.min || 0) + f * span) * L + 0.5);
          for (const s of stacks) {
            let c = s.count + add;
            if (m.limit > 0 && c > m.limit) c = m.limit;
            s.count = c;
          }
        } else if (m.limit > 0) {
          for (const s of stacks) if (s.count > m.limit) s.count = m.limit;
        }
        break;
      }
      case 'furnace_smelt': {
        const sub = { s: state.s };
        if (!m.cond || evalCond(m.cond, ctx, sub)) {
          state.s = sub.s;
          for (const s of stacks) {
            const r = SMELT[`${s.id}:${s.damage}`];
            if (r) { s.id = r[0]; s.damage = r[1]; }
          }
        }
        break;
      }
      case 'set_potion':
        for (const s of stacks) { s.potion = 8202; s.damage = 8202; }
        break;
      default: break;
    }
  }
}

function rollTableIdx(idx, ctx, state, out, depth) {
  if (depth > 8 || idx < 0 || idx >= TABLE_NAMES.length) return;
  const table = TABLES[TABLE_NAMES[idx]];
  for (const pool of table.pools) {
    if (!condsPass(pool.cond, ctx, state)) continue;
    const rolls = pool.rollsMax > pool.rollsMin
      ? pool.rollsMin + nextInt(state, pool.rollsMax - pool.rollsMin + 1)
      : pool.rollsMin;
    for (let r = 0; r < rolls; r++) {
      const cand = [];
      let total = 0;
      for (const e of pool.entries) {
        if (!e.weight) continue;
        if (!condsPass(e.cond, ctx, state)) continue;
        cand.push(e);
        total += e.weight;
      }
      if (!cand.length || total <= 0) continue;
      let chosen = cand[0];
      if (cand.length > 1) {
        let roll = nextInt(state, total);
        for (const e of cand) {
          if (roll < e.weight) { chosen = e; break; }
          roll -= e.weight;
        }
      }
      if (chosen.kind === 1) continue;
      if (chosen.kind === 0) {
        const stacks = [{ id: chosen.itemId, count: 1, damage: chosen.damage, potion: 0 }];
        applyMods(stacks, chosen.mods, ctx, state);
        applyMods(stacks, pool.mods, ctx, state);
        for (const s of stacks) {
          if (s.count > 0 && s.id >= 0 && s.id < 65535) out.push(s);
        }
      } else if (chosen.kind === 2) {
        const stacks = [];
        const ti = typeof chosen.table === 'number' ? chosen.table : TABLE_INDEX.get(chosen.table);
        rollTableIdx(ti === undefined ? -1 : ti, ctx, state, stacks, depth + 1);
        applyMods(stacks, chosen.mods, ctx, state);
        applyMods(stacks, pool.mods, ctx, state);
        for (const s of stacks) {
          if (s.count > 0 && s.id >= 0 && s.id < 65535) out.push(s);
        }
      }
    }
  }
}

export function rollMobLoot(ctxIn, rngState) {
  const ctx = Array.isArray(ctxIn) ? ctxIn : (ctxIn?.ctx || []);
  const state = { s: (typeof rngState === 'bigint' ? rngState : BigInt(rngState | 0 || 0)) & MASK };
  const out = [];
  const idx = tableIdxForCtx(ctx);
  rollTableIdx(idx, ctx, state, out, 0);
  return { drops: out, rngState: state.s, tableId: idx };
}

const TABLE_NAME_FOR_CTX = (ctx) => {
  const mobType = ctx[0] | 0;
  const flags = ctx[16] | 0;
  let name = MOB_TABLE[mobType];
  if (!name) return -1;
  if (mobType === 51 && (flags & 1)) name = 'entities/wither_skeleton';
  if (mobType === 68 && (flags & 2)) name = 'entities/elder_guardian';
  const idx = TABLE_INDEX.get(name);
  return idx === undefined ? -1 : idx;
};
function tableIdxForCtx(ctx) {
  return TABLE_NAME_FOR_CTX(ctx);
}
