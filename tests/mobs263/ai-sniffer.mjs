// Sniffer 149 AI state transitions and 26.3 stats.
import { MOB_AI263, SEEDS_BY_BIOME, TORCHFLOWER_SEEDS, PITCHER_POD } from '../../app/js/local/vanilla26/ai-nature263.js';
import { makeMockSim, tickAI, mobStats, makeChecker } from './ai-harness.mjs';
const c = makeChecker('sniffer');
const st = mobStats(149);
c.ok('stats type/name', st && st.type === 149 && st.name === 'sniffer');
for (const k of ['maxHealth', 'movementSpeed', 'followRange', 'attackDamage', 'armor', 'knockbackResistance', 'width', 'height', 'eyeHeight']) c.ok('stat ' + k, st && typeof st[k] === 'number' && Number.isFinite(st[k]), String(st && st[k]));
c.ok('xpDrop', st && st.xpDrop && st.xpDrop.min >= 0 && st.xpDrop.max >= st.xpDrop.min);
c.ok('stats values', st.maxHealth === 14 && st.movementSpeed === 0.1 && st.width === 1.9 && st.height === 1.75);
c.ok('goals', Array.isArray(MOB_AI263[149].goals) && MOB_AI263[149].goals.length >= 4);
c.ok('seed table', SEEDS_BY_BIOME.warm === TORCHFLOWER_SEEDS && SEEDS_BY_BIOME.cold === PITCHER_POD && TORCHFLOWER_SEEDS === 6259 && PITCHER_POD === 6260);

function runDig(biome) {
  const sim = makeMockSim();
  sim.s.biomeNameAt = () => biome;
  const m = sim.addMob(sim.makeMob(149, 2, 65, 0));
  m.aiState = 'idle'; m.sniffT = 1; m.digCd = 0;
  tickAI(MOB_AI263, sim, m);
  const s1 = m.aiState;
  for (let i = 0; i < 30; i++) tickAI(MOB_AI263, sim, m);
  const s2 = m.aiState;
  for (let i = 0; i < 30; i++) tickAI(MOB_AI263, sim, m);
  const s3 = m.aiState;
  for (let i = 0; i < 60; i++) tickAI(MOB_AI263, sim, m);
  return { sim, m, s1, s2, s3 };
}

// warm biome digs torchflower seeds
{
  const r = runDig('desert');
  c.ok('sniffing starts', r.s1 === 'sniffing', r.s1);
  c.ok('sniffing -> searching', r.s2 === 'searching', r.s2);
  c.ok('searching -> digging', r.s3 === 'digging', r.s3);
  c.ok('dig yields torchflower seeds', r.m.aiState === 'happy' && r.m.digs === 1 && r.m.lastSeed === TORCHFLOWER_SEEDS, JSON.stringify({ s: r.m.aiState, seed: r.m.lastSeed }));
  c.ok('seed drop spawned', r.sim.events.drops.some((d) => d.stack && d.stack.id === TORCHFLOWER_SEEDS && d.stack.count === 1));
  for (let i = 0; i < 20; i++) tickAI(MOB_AI263, r.sim, r.m);
  c.ok('happy -> cooldown -> idle', r.m.aiState === 'cooldown' || r.m.aiState === 'idle', r.m.aiState);
  for (let i = 0; i < 20; i++) tickAI(MOB_AI263, r.sim, r.m);
  c.ok('cooldown ends idle', r.m.aiState === 'idle', r.m.aiState);
}

// cold biome digs pitcher pods
{
  const r = runDig('snowy_plains');
  c.ok('cold biome digs pitcher pod', r.m.lastSeed === PITCHER_POD && r.sim.events.drops.some((d) => d.stack.id === PITCHER_POD), JSON.stringify({ seed: r.m.lastSeed, biome: r.m.lastSeedBiome }));
  c.ok('happy state after cold dig', r.m.aiState === 'happy', r.m.aiState);
}

// temperate default
{
  const r = runDig('plains');
  c.ok('temperate biome seed', r.m.lastSeed === TORCHFLOWER_SEEDS && r.m.digs === 1, JSON.stringify({ seed: r.m.lastSeed }));
}
c.done();
