// Parity locks for entity shader lighting and the fence lead knot.
// docs/entity-lighting-and-fence-knots.md:
//   - the client light coordinates are (sky, block); a bridge that swaps them
//     breaks both entity and terrain exposure
//   - world entities use the same light inputs as terrain, GUI entity draws keep
//     native GUI lighting, full-bright materials stay full-bright
//   - the native 1.14.4 LeashKnotRenderer translates straight to the entity
//     position, then scales by (-1,-1,1) at 1/16, with NO extra +0.5 Y
import { readFileSync } from 'node:fs';
import { EntityParams } from '../app/js/gfx/device.js';

let checks = 0, failed = 0;
const ok = (cond, msg) => { checks++; if (cond) console.log('ok   ' + msg); else { failed++; console.log('FAIL ' + msg); } };
const src = readFileSync(new URL('../app/js/render/entity-renderer.js', import.meta.url), 'utf8');

// ---- light coordinates are (sky, block) ----------------------------------
const p = new EntityParams();
ok(p.p[8] === 15 && p.p[9] === 15, 'a new material starts at full sky and full block light');
p.setLight(7, 3);
ok(p.p[8] === 7, 'the first light argument lands in the sky slot');
ok(p.p[9] === 3, 'the second light argument lands in the block slot');
p.setLight(0, 15);
ok(p.p[8] === 0 && p.p[9] === 15, 'a dark-sky, lit-block cell keeps the two channels apart');
p.setLight(15, 0);
ok(p.p[8] === 15 && p.p[9] === 0, 'a bright-sky, unlit cell is the mirror case, so the order is not a copy');

// ---- the entity renderer feeds it in that order --------------------------
ok(/_light\(x, y, z\) \{[\s\S]*?return \[w\.getSkyLight\(bx, by, bz\), w\.getBlockLight\(bx, by, bz\)\];/.test(src),
  '_light returns [sky light, block light] in that order');
ok(/const light = this\._light\(p\.x, p\.y \+ \(e\.eyeHeight \|\| 0\.5\), p\.z\);/.test(src),
  'the entity light is sampled at the eye position, like the native renderer');
ok(/for \(const m of v\.materials\) m\.params\.setLight\(light\[0\], light\[1\]\);/.test(src),
  'every material of the entity gets the same sky/block pair');
ok(!/setLight\(light\[1\], light\[0\]\)/.test(src), 'no render path swaps the pair');

// ---- full-bright and GUI lighting are separate fields --------------------
p.setLight(4, 4); p.setFullBright(true);
ok(p.p[10] === 1 && p.p[8] === 4 && p.p[9] === 4, 'full-bright is its own field, not a light value');
ok(/addLayer\(M\.creeper\(\), [\s\S]{0,160}fullBright: true/.test(src), 'the charged creeper layer is full-bright');
ok(/endercrystal[\s\S]{0,80}fullBright: true/.test(src), 'the end crystal is full-bright');
const g = new EntityParams(); g.setGuiLighting(true);
ok(g.p[11] === 2, 'GUI lighting is mode 2 on the lighting field');
const inv = new EntityParams(); inv.setInventoryLighting(true);
ok(inv.p[11] === 3, 'the inventory player preview is mode 3, so a world light value cannot leak in');
const plain = new EntityParams();
ok(plain.p[11] === 0, 'a normal world entity has no GUI lighting mode');

// ---- fence lead knot: position only, then (-1,-1,1) at 1/16 --------------
const leashCase = src.slice(src.indexOf("case 'leash'"), src.indexOf("default: v = { root: new Node(), kind: 'none'"));
ok(leashCase.length > 0 && leashCase.length < 600, 'the leash visual is a small block');
ok(/blockModel\('leash', \['knot'\]\)\.knot/.test(leashCase), 'it draws the native ModelLeashKnot');
ok(/scale\.set\(-1 \/ 16, -1 \/ 16, 1 \/ 16\)/.test(leashCase), 'the knot scales by (-1/16, -1/16, 1/16)');
ok(!/position\.set/.test(leashCase), 'the knot adds no translation of its own');
ok(!/\+\s*0\.5/.test(leashCase), 'no extra +0.5 Y survives on the knot: the root is already at the knot centre');
ok(/case 'leash': \{[\s\S]{0,160}const mat = this\._mat\(v, (?:\(\) => this\.game\.assets\.texture\(OTHER\.leashKnotTexturePath\(\)\)|'entity\/lead_knot\.png')/.test(src),
  'the knot uses the lead_knot texture (26.3 asset or legacy literal)');

console.log(`\n${checks} checks, ${failed} failed`);
process.exit(failed ? 1 : 0);
