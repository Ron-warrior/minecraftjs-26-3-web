// Terrain-particle colours, from docs/quick-visual-fixes-2026-11-04.md:
//   "terrain particles now ask the existing native-version block/biome colour
//    provider for tint index 0. Grass-block dirt particles stay untinted;
//    precoloured leaf textures stay precoloured; black explicit tints are
//    preserved. Hit/sprint particles carry their source block position. A
//    complete break burst computes its colour once instead of repeating the
//    biome blend 64 times."
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { Particles } from '../app/js/render/particles.js';
import { initBlocks, blocksByName } from '../app/js/world/blocks.js';

const here = dirname(fileURLToPath(import.meta.url));
const data = name => JSON.parse(readFileSync(join(here, '..', 'app', 'data', name), 'utf8'));
initBlocks(data('blocks.json'), data('blockCollisionShapes.json'));

let checks = 0, failed = 0;
const ok = (cond, msg) => { checks++; if (cond) console.log('ok   ' + msg); else { failed++; console.log('FAIL ' + msg); } };
const src = readFileSync(new URL('../app/js/render/particles.js', import.meta.url), 'utf8');

const stateOf = (name, meta = 0) => {
  const b = blocksByName[name];
  if (!b) throw new Error('no such block: ' + name);
  return (b.id << 4) | meta;
};
// The particle colour path needs only a biome source for the blend.
const world = { getBiome: () => 1, getState: () => 0, getLight: () => [15, 0] };
const tint = (name, meta = 0, x = 0, y = 64, z = 0) =>
  Particles.prototype._blockTint.call({ game: { world, settings: {} } }, stateOf(name, meta), x, y, z);

// ---- tint index 0 comes from the engine's own block/biome provider ---------
ok(/Mesher\.prototype\.tintFor\.call\(context,state,0,/.test(src),
  'terrain particles ask the block colour provider for tint index 0');

// ---- grass block: no green tint on its dirt particles ----------------------
ok(tint('grass') === 0xffffff, 'grass-block particles stay untinted (0xffffff)');

// ---- plants take the biome grass colour, not white ------------------------
const grassTint = tint('tallgrass');
ok(grassTint !== 0xffffff, 'a grass plant is tinted, not left white');
const r = (grassTint >> 16) & 255, g = (grassTint >> 8) & 255, b = grassTint & 255;
ok(g > r && g > b, 'the grass plant tint is green-dominant (got ' + grassTint.toString(16) + ')');

// ---- precoloured leaves keep their fixed colour ---------------------------
ok(tint('leaves', 1) === 0x619961, 'spruce-style leaves keep the fixed 0x619961');
ok(tint('leaves', 2) === 0x80a755, 'birch-style leaves keep the fixed 0x80a755');
const biomeLeaf = tint('leaves', 0);
ok(biomeLeaf !== 0xffffff && biomeLeaf !== 0x619961 && biomeLeaf !== 0x80a755,
  'oak-style leaves (meta 0) take the biome foliage blend (got ' + biomeLeaf.toString(16) + ')');
ok(tint('leaves2', 0) !== 0xffffff, 'the second leaf block also takes the foliage blend');

// ---- a plain block is not tinted ------------------------------------------
ok(tint('stone') === 0xffffff, 'stone particles are untinted');
ok(tint('waterlily') === 0x208030, 'a fixed-tint block keeps its own colour');

// ---- black explicit tint survives, only null/undefined skip --------------
ok(/tint !== undefined && tint !== null/.test(src),
  'only a missing tint skips the multiply, so an explicit black tint is kept');
ok(/p\.r \*= \(\(tint >> 16\) & 255\) \/ 255/.test(src), 'the tint multiplies the particle colour');

// ---- hit and sprint particles carry their source block position -----------
ok(/digging\(px, py, pz, 0, 0, 0, st, undefined, \[x,y,z\]\)/.test(src),
  'a hit particle passes the source block position for the biome blend');
ok(/state,undefined,\[Math\.floor\(e\.x\),Math\.floor\(e\.y-Math\.fround\(\.2\)\),Math\.floor\(e\.z\)\]/.test(src),
  'a sprint particle passes its source block position');

// ---- one break burst, one colour ------------------------------------------
ok(/const tint=this\._blockTint\(state,x,y,z\);[\s\S]{0,220}this\.digging\(px, py, pz, px - x - 0\.5, py - y - 0\.5, pz - z - 0\.5, state, tint\)/.test(src),
  'a 4x4x4 break burst computes the colour once and passes it to all 64 particles');

console.log(`\n${checks} checks, ${failed} failed`);
process.exit(failed ? 1 : 0);
