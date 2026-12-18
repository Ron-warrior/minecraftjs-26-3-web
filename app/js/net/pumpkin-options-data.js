// Shared Create New World option tables. The orders match tools/pumpkin-wasm/server/src/lib.rs.
export const FLAT_PRESETS = ['classic_flat', 'snowy_kingdom', 'bottomless_pit', 'desert', 'overworld', 'redstone_ready', 'the_void', 'tunnelers_dream', 'water_world'];
export const SINGLE_BIOMES = ['plains', 'desert', 'forest', 'taiga', 'snowy_plains', 'jungle', 'swamp', 'savanna', 'badlands', 'cherry_grove', 'mushroom_fields', 'ocean', 'deep_ocean', 'beach', 'river', 'birch_forest', 'dark_forest', 'mountains', 'ice_spikes', 'meadow'];
// Order must match GAME_RULES in the server wrapper. Bit i of the rule mask is entry i.
export const GAME_RULES = [
  ['advance_time', true], ['advance_weather', true], ['keep_inventory', false], ['mob_griefing', true],
  ['spawn_mobs', true], ['fall_damage', true], ['fire_damage', true], ['drowning_damage', true],
  ['pvp', true], ['natural_health_regeneration', true], ['immediate_respawn', false], ['tnt_explodes', true],
];
export const EXPERIMENTS = ['bundle', 'locator_bar', 'minecart_improvements', 'redstone_experiments', 'trade_rebalance', 'update_1_20', 'update_1_21', 'winter_drop'];

export function defaultGameRules() {
  return Object.fromEntries(GAME_RULES.map(([name, value]) => [name, value]));
}

export function gameRuleBits(rules = {}) {
  let bits = 0;
  GAME_RULES.forEach(([name, def], i) => { if (rules[name] ?? def) bits |= (1 << i); });
  return bits >>> 0;
}
