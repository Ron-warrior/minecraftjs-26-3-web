// Item 14 part 5: world gameplay/fishing RandomSequence (26.3 Xoroshiro128++)
// seed, exact draw order, persistence state, and live server wiring.
// Run: node tests/test-fishing-randomsequence263.mjs
import fs from 'node:fs';
import {
  FISHING_RANDOM_SEQUENCE_KEY, randomSequenceSeed128263,
  FishingRandomSequence263, createFishingSequence263, rollFishingLoot263,
} from '../app/js/local/vanilla26/fishing263.js';
import { LocalServer } from '../app/js/local/server.js';

let passed = 0, failed = 0;
const failures = [];
function ok(name, cond, detail = '') {
  if (cond) { passed++; return true; }
  failed++;
  failures.push(name + (detail ? ': ' + detail : ''));
  console.error('FAIL ' + name + (detail ? ': ' + detail : ''));
  return false;
}
const near = (a, b, eps = 1e-7) => Math.abs(a - b) <= eps;
const root = new URL('../', import.meta.url).pathname;
const itemsRaw = JSON.parse(fs.readFileSync(root + 'app/data/items.json', 'utf8'));
const items18 = Array.isArray(itemsRaw) ? itemsRaw : itemsRaw.items;
const liveIdFor = (name) => {
  const bare = String(name || '').replace(/^minecraft:/, '');
  const row = items18.find((r) => r && r.name === bare);
  return row ? row.id : null;
};
const liveName = (id) => (items18.find((r) => r && r.id === (id | 0)) || {}).name || '';

// Exact expected initial Xoroshiro128++ state for world seeds, key
// "minecraft:gameplay/fishing" (independent Python emulation of 26.3
// RandomSequences / RandomSequence / RandomSupport / Xoroshiro128PlusPlus).
const EXPECT_STATE = {
  '0': { lo: '0xd05de126d4727399', hi: '0x4852362e092e3ac7' },
  '42': { lo: '0xf8326e5c2c4f1ef9', hi: '0xabd85b21c51f6943' },
  '-1': { lo: '0x1ff252bcdccbab2e', hi: '0xa42dcfbe5306e16f' },
  '123456789': { lo: '0x1d697da6505ea1ed', hi: '0xe6702f56d7a299c3' },
};
const EXPECT_DRAWS = {
  '0': { ints: [19, 94, 16, 40, 77], floats: [0.39684343338012695, 0.9236055612564087, 0.18563836812973022] },
  '42': { ints: [23, 40, 52, 43, 56], floats: [0.7002260088920593, 0.7259972095489502, 0.6336020231246948] },
  '-1': { ints: [96, 24, 99, 84, 1], floats: [0.5485246181488037, 0.2892202138900757, 0.30655771493911743] },
  '123456789': { ints: [78, 83, 59, 96, 54], floats: [0.31522858142852783, 0.12339192628860474, 0.9787706136703491] },
};

// ---- 1. RandomSequence seed, key mix and exact draw vectors ----------------
ok('fishing RandomSequence key is minecraft:gameplay/fishing',
  FISHING_RANDOM_SEQUENCE_KEY === 'minecraft:gameplay/fishing');
for (const seed of Object.keys(EXPECT_STATE)) {
  const seq = createFishingSequence263(seed);
  const state = seq.state();
  ok(`world seed ${seed} RandomSequence initial state matches real seed mix`,
    state.key === FISHING_RANDOM_SEQUENCE_KEY &&
    state.lo === EXPECT_STATE[seed].lo && state.hi === EXPECT_STATE[seed].hi,
    JSON.stringify(state));
  const prev = randomSequenceSeed128263(seed);
  ok(`world seed ${seed} seed128 helper agrees with state`,
    '0x' + prev.lo.toString(16).padStart(16, '0') === EXPECT_STATE[seed].lo &&
    '0x' + prev.hi.toString(16).padStart(16, '0') === EXPECT_STATE[seed].hi);
  const ints = [];
  for (let i = 0; i < 5; i++) ints.push(seq.nextInt(100));
  const floats = [];
  for (let i = 0; i < 3; i++) floats.push(seq.nextFloat());
  ok(`world seed ${seed} nextInt(100) sequence matches 26.3 Xoroshiro128++`,
    JSON.stringify(ints) === JSON.stringify(EXPECT_DRAWS[seed].ints), JSON.stringify(ints));
  ok(`world seed ${seed} nextFloat sequence matches 26.3 Xoroshiro128++`,
    floats.every((v, i) => near(v, EXPECT_DRAWS[seed].floats[i], 1e-12)), JSON.stringify(floats));
}
{
  const a = randomSequenceSeed128263('42', 'minecraft:gameplay/fishing');
  const b = randomSequenceSeed128263('42', 'minecraft:gameplay/fishing/fish');
  ok('sequence key hash changes the RandomSequence seed', a.lo !== b.lo || a.hi !== b.hi);
  const seqA = createFishingSequence263('42');
  const seqB = createFishingSequence263('42', 'minecraft:gameplay/fishing/fish');
  ok('different sequence keys produce different draw streams', seqA.nextInt(1000) !== seqB.nextInt(1000));
  const negative = createFishingSequence263('-1').state();
  const positive = createFishingSequence263('18446744073709551615').state();
  ok('world seed is treated as a wrapped 64-bit long (-1 == 2^64-1)',
    negative.lo === positive.lo && negative.hi === positive.hi, JSON.stringify({ negative, positive }));
}

// ---- 2. Persisted sequence state (snapshot/restore) ------------------------
{
  const s1 = createFishingSequence263('42');
  s1.nextInt(100); s1.nextFloat();
  const snap = s1.state();
  const s2 = createFishingSequence263('42', FISHING_RANDOM_SEQUENCE_KEY, snap);
  const s3 = new FishingRandomSequence263('42', FISHING_RANDOM_SEQUENCE_KEY, { lo: snap.lo, hi: snap.hi });
  const a = [s1.nextInt(100), s1.nextFloat(), s1.nextBoolean(), s1.nextInt(1000)];
  const b = [s2.nextInt(100), s2.nextFloat(), s2.nextBoolean(), s2.nextInt(1000)];
  const c = [s3.nextInt(100), s3.nextFloat(), s3.nextBoolean(), s3.nextInt(1000)];
  ok('snapshot state resumes the exact same draw stream', JSON.stringify(a) === JSON.stringify(b) && JSON.stringify(a) === JSON.stringify(c),
    JSON.stringify({ a, b, c }));
  const fresh = createFishingSequence263('42');
  ok('resumed stream is not a fresh per-call seed', JSON.stringify(a) !== JSON.stringify([fresh.nextInt(100), fresh.nextFloat(), fresh.nextBoolean(), fresh.nextInt(1000)]));
  ok('restoring null/invalid state keeps the seeded stream', (() => {
    const x = createFishingSequence263('42');
    const bad = createFishingSequence263('42', FISHING_RANDOM_SEQUENCE_KEY, { lo: 'bad', hi: '0x1' });
    const y = createFishingSequence263('42');
    return bad.nextInt(100) === x.nextInt(100);
  })());
  ok('state keys are JSON-safe hex strings (16 digits each)',
    /^0x[0-9a-f]{16}$/.test(snap.lo) && /^0x[0-9a-f]{16}$/.test(snap.hi) && snap.key === FISHING_RANDOM_SEQUENCE_KEY);
}

// ---- 3. Full catch roll consumes one persistent sequence -------------------
{
  const seq = createFishingSequence263('42');
  const catches = [];
  for (let i = 0; i < 8; i++) catches.push(rollFishingLoot263({ rng: seq, luck: 0, inOpenWater: true, biome: 'plains' }));
  const names = catches.map((c) => c.item.name);
  const cats = catches.map((c) => c.category);
  ok('eight consecutive world-seed-42 catches follow saved-sequence draw order',
    JSON.stringify(names) === JSON.stringify(['cod', 'cod', 'cod', 'pufferfish', 'fishing_rod', 'cod', 'cod', 'pufferfish']),
    JSON.stringify(names));
  ok('category order includes the fourth-catch pufferfish and fifth-catch treasure',
    JSON.stringify(cats) === JSON.stringify(['fish', 'fish', 'fish', 'fish', 'treasure', 'fish', 'fish', 'fish']), JSON.stringify(cats));
  ok('fifth sequential catch treasure fishing_rod keeps exact set_damage 49 and real enchants',
    catches[4].item.damage === 49 && Array.isArray(catches[4].item.nbt?.ench) &&
    JSON.stringify(catches[4].item.nbt.ench) === JSON.stringify([{ id: 61, lvl: 2 }, { id: 78, lvl: 1 }, { id: 62, lvl: 2 }]),
    JSON.stringify(catches[4].item));
  const freshEach = [];
  for (let i = 0; i < 8; i++) freshEach.push(rollFishingLoot263({ seed: 42, luck: 0, inOpenWater: true, biome: 'plains' }).item.name);
  ok('fresh-seed-per-catch stream repeats one catch and differs from the real persistent sequence',
    freshEach.every((n) => n === freshEach[0]) && freshEach[3] !== names[3] && names[3] === 'pufferfish',
    JSON.stringify({ freshEach, names }));
  const again = rollFishingLoot263({ rng: createFishingSequence263('42'), luck: 0, inOpenWater: true, biome: 'plains' });
  ok('a recreated sequence for the same world repeats the first catch exactly', again.item.name === names[0]);
}

// ---- 4. Live LocalServer fishLoot and reelRod use the world sequence -------
{
  const s = Object.create(LocalServer.prototype);
  s.seed = '42';
  s.effects = new Map();
  s.fish = null;
  s.sent = [];
  s.send = (p) => s.sent.push(p);
  s.itemId263ForDrop = liveIdFor;
  s.fishingRandomSequence263 = createFishingSequence263(s.seed);
  const rod = { id: 346, count: 1, damage: 0, nbt: null };
  const live = [];
  for (let i = 0; i < 8; i++) {
    const st = s.fishLoot(rod);
    live.push({ name: liveName(st.id), damage: st.damage, nbt: st.nbt });
  }
  const directSeq = createFishingSequence263('42');
  const direct = [];
  for (let i = 0; i < 8; i++) {
    const r = rollFishingLoot263({ rng: directSeq, luck: 0, inOpenWater: true, biome: '' });
    direct.push({ name: r.item.name, damage: r.item.damage, nbt: r.item.nbt });
  }
  ok('LocalServer.fishLoot consumes the server world gameplay/fishing RandomSequence',
    JSON.stringify(live) === JSON.stringify(direct), JSON.stringify({ live, direct }));
  ok('LocalServer.fishLoot catches match the expected 4th pufferfish and 5th enchanted rod',
    live[3].name === 'pufferfish' && live[4].name === 'fishing_rod' && live[4].damage === 49,
    JSON.stringify(live.slice(0, 5)));
  const liveState = s.fishingRandomSequence263.state();
  const directState = directSeq.state();
  ok('live server sequence state advances identically to the reference sequence',
    liveState.lo === directState.lo && liveState.hi === directState.hi, JSON.stringify({ liveState, directState }));
}
{
  // Live reelRod path: state 'bite', no open-water blocks -> inOpenWater false.
  const s = Object.create(LocalServer.prototype);
  s.seed = '42';
  s.effects = new Map();
  s.sent = [];
  s.send = (p) => s.sent.push(p);
  s.caught = [];
  s.addToPlayer = function (st) { this.caught.push(st); };
  s.stat = () => {};
  s.addXp = () => {};
  s.syncInventory = () => {};
  s.playSoundEvent263 = () => {};
  s.maxDura = new Map([[346, 64]]);
  s.game = { heldSlot: 0 };
  const rod = { id: 346, count: 1, damage: 0, nbt: null };
  s.sinv = { main: [rod] };
  s.isCreative = () => false;
  s.getBlock = () => 0; // all air -> fishingOpenWater263 false
  s.blocks = [];
  s.biomeAt = () => 'plains';
  s.itemId263ForDrop = liveIdFor;
  s.fishingRandomSequence263 = createFishingSequence263('42');
  const directSeq = createFishingSequence263('42');
  const liveNames = [], directNames = [];
  for (let i = 0; i < 4; i++) {
    s.fish = { id: 300 + i, state: 'bite', rod, x: 0.5, y: 64.5, z: 0.5, onGround: false };
    s.reelRod(rod);
    const got = s.caught[s.caught.length - 1];
    liveNames.push(liveName(got.id));
    const r = rollFishingLoot263({ rng: directSeq, luck: 0, inOpenWater: false, biome: 'plains' });
    directNames.push(r.item.name);
  }
  ok('LocalServer.reelRod uses the same persistent world sequence for each catch',
    JSON.stringify(liveNames) === JSON.stringify(directNames), JSON.stringify({ liveNames, directNames }));
  ok('sequential reelRod catches are not all identical fresh-seed catches',
    new Set(liveNames).size > 1, JSON.stringify(liveNames));
  const st = s.fishingRandomSequence263.state();
  const ds = directSeq.state();
  ok('reelRod leaves the server sequence at the same advanced state',
    st.lo === ds.lo && st.hi === ds.hi, JSON.stringify({ st, ds }));
}

console.log(`fishing-randomsequence263: ${passed} passed, ${failed} failed`);
if (failed) {
  for (const f of failures.slice(0, 30)) console.log('  FAIL ' + f);
  process.exit(1);
}
