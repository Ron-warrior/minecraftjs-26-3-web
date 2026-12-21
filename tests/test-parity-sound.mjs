// Parity lock for docs/seeded-sound-attenuation-parity.md and
// docs/sound-native-followup.md against this engine (1.8.9 target row).
import { readFileSync } from 'node:fs';
import { SoundManager, soundTypeOf, MINING_HIT_CATEGORY } from '../app/js/audio/sound.js';
import { sampleAttenuation } from '../app/js/audio/sample-attenuation.js';
import { blocks, blocksByName, initBlocks } from '../app/js/world/blocks.js';

const readData = (f) => JSON.parse(readFileSync(new URL('../app/data/' + f, import.meta.url), 'utf8'));
initBlocks(readData('blocks.json'), readData('blockCollisionShapes.json'));

let checks = 0, failed = 0;
const ok = (name, cond, got) => {
  checks++;
  if (cond) { console.log('ok   ' + name); return; }
  failed++; console.log('FAIL ' + name + (got === undefined ? '' : '  (got ' + JSON.stringify(got) + ')'));
};
const eq = (name, a, b) => ok(name + ' = ' + JSON.stringify(b), a === b, a);

const source = readFileSync(new URL('../app/js/audio/sound.js', import.meta.url), 'utf8');

// ---- 1. Sample attenuation radius: 1.8.9 row = max(instanceVolume, 1) * 16 ----
eq('radius at volume 1', sampleAttenuation(1, { volume: 1 }), 16);
eq('radius at volume 0.5 floors at 16', sampleAttenuation(0.5, { volume: 1 }), 16);
eq('radius at volume 0 (silent) still 16', sampleAttenuation(0, { volume: 1 }), 16);
eq('radius at volume 4 is 64', sampleAttenuation(4, { volume: 1 }), 64);
eq('radius ignores the sample volume on 1.8.9', sampleAttenuation(2, { volume: 0.25 }), 32);
eq('radius at volume 0.15 (step sound) is 16', sampleAttenuation(0.15, { volume: 1 }), 16);
ok('radius uses float rounding (Math.fround)', sampleAttenuation(1.00000001, {}) === 16);
ok('play() passes the radius as maxDistance', /maxDistance: sampleAttenuation\(volume,def\)/.test(source));
ok('looped sounds use the same radius helper', /const maxDistance = Number\.isFinite\(opts\.maxDistance263\) \? opts\.maxDistance263 : sampleAttenuation\(1, def\);/.test(source));
ok('the network SoundEvent range is not used for attenuation', !/\.range\b/.test(source));

// ---- 2. Sample selection: weighted, and no server seed on a 1.8.9 target ----
const sm = () => { const s = Object.create(SoundManager.prototype); s.defs = {}; s.audio = null; return s; };

{
  const s = sm();
  s.defs = { 'parity.one': { sounds: [{ name: 'a' }, { name: 'b' }, { name: 'c' }] } };
  const seen = new Set();
  for (let i = 0; i < 200; i++) seen.add(s._pick('parity.one').file);
  ok('uniform samples are all reachable', seen.size === 3, [...seen]);
}

{
  const s = sm();
  s.defs = { 'parity.weight': { sounds: [{ name: 'rare', weight: 1 }, { name: 'common', weight: 3 }] } };
  let rare = 0;
  const N = 8000;
  for (let i = 0; i < N; i++) if (s._pick('parity.weight').file === 'rare') rare++;
  const ratio = rare / N;
  ok('weight 1 of 4 is picked about a quarter of the time (' + ratio.toFixed(3) + ')', ratio > 0.20 && ratio < 0.30, ratio);
}

{
  const s = sm();
  s.defs = {
    'parity.event': { sounds: [{ name: 'parity.leaf', type: 'event' }] },
    'parity.leaf': { sounds: [{ name: 'leaf.ogg', volume: 0.5, pitch: 1.5 }] },
  };
  const p = s._pick('parity.event');
  ok('a nested event resolves to its leaf sample', p && p.file === 'leaf.ogg', p);
  eq('nested event keeps the leaf volume', p.volume, 0.5);
  eq('nested event keeps the leaf pitch', p.pitch, 1.5);
}

ok('a missing event picks nothing', sm()._pick('parity.none') === null);
ok('an empty event picks nothing', (() => { const s = sm(); s.defs = { 'parity.empty': { sounds: [] } }; return s._pick('parity.empty') === null; })());
ok('_weight counts leaf weights through events', (() => {
  const s = sm();
  s.defs = { 'parity.w': { sounds: [{ name: 'x', weight: 2 }, { name: 'parity.leaf2', type: 'event', weight: 1 }] }, 'parity.leaf2': { sounds: [{ name: 'y', weight: 5 }] } };
  // An event entry inlines its leaves' weights: 2 + 5.
  return s._weight('parity.w') === 7;
})());
// A server seed exists only from 1.19.4; this target must keep the plain RNG.
ok('no seed field is read from a sound packet', !/opts\.seed|def\.seed|\.seed\b/.test(source));
ok('the sample choice still uses Math.random', /Math\.random\(\) \* total/.test(source));

// ---- 3. Mining hit: break sound, (volume + 1) / 8, volume * 0.5, Neutral ----
{
  const stone = blocksByName['stone'];
  ok('the block table has stone', !!stone);
  const state = (stone.id << 4);
  const s = sm();
  const calls = [];
  s.play = (...args) => calls.push(args);
  s.playBlockHit(3, 64, 7, state);
  const [name, x, y, z, volume, pitch, opts] = calls[0] || [];
  eq('the hit plays the break sound, not the step sound', name, 'block.stone.break');
  eq('the hit is centred on the block (x)', x, 3.5);
  eq('the hit is centred on the block (y)', y, 64.5);
  eq('the hit is centred on the block (z)', z, 7.5);
  eq('the hit volume is (volume + 1) / 8', volume, (soundTypeOf(stone)[3] + 1) / 8);
  eq('the hit pitch is volume * 0.5', pitch, soundTypeOf(stone)[4] * 0.5);
  eq('the hit category is Neutral on 1.8.9', opts.category, 'neutral');
  eq('MINING_HIT_CATEGORY is neutral', MINING_HIT_CATEGORY, 'neutral');
}
{
  const wood = blocksByName['planks'];
  if (wood) {
    const s = sm(); const calls = []; s.play = (...a) => calls.push(a);
    s.playBlockHit(0, 0, 0, wood.id << 4);
    eq('a wooden hit plays the wood break sound', calls[0][0], 'block.wood.break');
    eq('a wooden hit keeps its pitch 0.5', calls[0][5], 0.5);
  }
}
ok('playBlockBreak still uses the break sound', /playBlockBreak\(x, y, z, state\) \{\n\s+const block=blocks\[state>>4\];\n\s+if\(!block\|\|block\.id===0\)return;\n\s+const st = soundTypeOf\(block\);\n\s+this\.play\(st\[1\]/.test(source));

// The hit sound is no longer routed through the block category table.
ok('playBlockHit passes an explicit category', /this\.play\(st\[1\][^\n]*\{ category: MINING_HIT_CATEGORY \}\)/.test(source));

console.log(`\n${checks} checks, ${failed} failed`);
process.exit(failed ? 1 : 0);
