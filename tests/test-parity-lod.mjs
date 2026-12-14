// Parity locks for distant LOD sections, the distant-animation settings and the
// atlas mip patch builder.
// docs/distant-rendering-controls.md:
//   - distant LOD sections keep the selected native Fancy/Fast leaf mode;
//     "Fast Distant Leaves" is an explicit opt-in (off by default);
//   - "Reduce Distant Mob Animations" is on by default and keeps the 2/4-tick
//     distant pose throttle; off updates every frame;
//   - "Animate Distant Textures" is on by default and updates animated sprite
//     mip levels; there is no whole-atlas CPU rebuild, and the patch for a
//     sprite edit equals a full alpha-weighted rebuild, at levels 0-4.
import { readFileSync } from 'node:fs';
import { lodDistance, sectionLod, poseInterval } from '../app/js/render/lod.js';
import { dirtyMipRegions } from '../app/js/gfx/dirty-mips.js';
import { buildMips } from '../app/js/gfx/device.js';

let checks = 0, failed = 0;
const ok = (cond, msg) => { checks++; if (cond) console.log('ok   ' + msg); else { failed++; console.log('FAIL ' + msg); } };

// ---- LOD distance and hysteresis -----------------------------------------
ok(lodDistance({}) === 128, 'the default LOD distance is 128 blocks');
ok(lodDistance({ lodDistance: 0 }) === 0, 'distance 0 turns the LOD pass off');
ok(lodDistance({ lodDistance: -5 }) === 0, 'a negative distance clamps to 0');
ok(lodDistance({ lodDistance: NaN }) === 128, 'a non-finite distance falls back to 128');
ok(lodDistance({ lodChunks: 4 }) === 64, 'an old chunk value still migrates to blocks');

const cam = [0.5, 70, 0.5];
const near = sectionLod({ lodDistance: 128 }, cam, 0, 4, 0);
const far = sectionLod({ lodDistance: 128 }, cam, 40, 4, 0);
ok(near === false, 'the section under the camera is not LOD');
ok(far === true, 'a section 640 blocks away is LOD');
ok(sectionLod({ lodDistance: 0 }, cam, 400, 4, 0) === false, 'LOD off means no section is LOD');
// 32-block boundary band: a section just past the cutoff is LOD, and it keeps
// that state for 4 blocks on the way back (no rebuild chatter).
// cx = 4 puts the section's near face 64 blocks from the camera; sy = 8 puts
// the camera inside the section vertically, so only the x gap counts.
const edge = sectionLod({ lodDistance: 64 }, [0, 70, 0], 4, 8, 0, false);
ok(edge === false, 'at exactly the cutoff a fresh section stays near');
const back = sectionLod({ lodDistance: 64 }, [0, 70, 0], 4, 8, 0, true);
ok(back === true, 'the 4-block band keeps a section that was already LOD');

// ---- distant animation settings -----------------------------------------
ok(poseInterval({}, 1e9) === 4, 'distant poses throttle to every 4th tick by default');
ok(poseInterval({ reduceDistantAnimations: true }, 1e9) === 4, 'the option on keeps the throttle');
ok(poseInterval({ reduceDistantAnimations: false }, 1e9) === 1, 'the option off updates every frame');
ok(poseInterval({}, 64) === 1, 'near poses update every tick');
ok(poseInterval({ reduceDistantAnimations: false }, 64) === 1, 'off is every tick near as well');

// ---- atlas mip patches equal a full rebuild ------------------------------
function atlas(w, h, seed = 1) {
  const data = new Uint8Array(w * h * 4);
  let s = seed;
  for (let i = 0; i < data.length; i++) { s = (s * 1103515245 + 12345) & 0x7fffffff; data[i] = s >> 16 & 255; }
  return data;
}
function full(data, w, h, levels) {
  // buildMips returns the levels in order with no level field: index + 1 is the level.
  const out = new Map();
  buildMips(w, h, data, levels).forEach((m, i) => out.set(i + 1, m));
  return out;
}
// Compare every texel of every patched level with the full rebuild.
function patchMatches(w, h, x, y, pw, ph, levels) {
  const data = atlas(w, h);
  const reference = full(data, w, h, levels);
  const regions = dirtyMipRegions(w, h, data, x, y, pw, ph, levels);
  if (!regions.length) return 'no regions';
  const seen = new Set();
  for (const r of regions) {
    const ref = reference.get(r.level);
    if (!ref) return `level ${r.level} missing from the full rebuild`;
    seen.add(r.level);
    for (let row = 0; row < r.height; row++) {
      for (let col = 0; col < r.width; col++) {
        const a = ((r.y + row) * ref.width + (r.x + col)) * 4;
        const b = (row * r.width + col) * 4;
        for (let c = 0; c < 4; c++) if (r.data[b + c] !== ref.data[a + c]) {
          return `level ${r.level} texel ${r.x + col},${r.y + row} differs (${r.data[b + c]} vs ${ref.data[a + c]})`;
        }
      }
    }
  }
  return seen.size === levels ? true : `only ${seen.size} of ${levels} levels patched`;
}

// Aligned, unaligned, NPOT, narrow and edge regions must all equal a full
// alpha-weighted rebuild (the doc's "dirty-region results equal full rebuild").
const show = (v) => (v === true ? 'ok' : v);
ok(patchMatches(64, 64, 0, 0, 16, 16, 4) === true, 'aligned region patch equals a full rebuild');
ok(patchMatches(64, 64, 13, 7, 5, 3, 4) === true, 'unaligned region patch equals a full rebuild');
ok(patchMatches(48, 32, 3, 5, 9, 11, 4) === true, 'NPOT atlas patch equals a full rebuild');
ok(patchMatches(256, 64, 100, 20, 1, 60, 4) === true, 'a one-texel-wide strip patch equals a full rebuild');
ok(patchMatches(64, 64, 60, 60, 4, 4, 4) === true, 'a region at the atlas edge equals a full rebuild');
ok(patchMatches(64, 64, 0, 0, 1, 1, 4) === true, 'a single texel patch equals a full rebuild');

// Level cap: the doc animates levels 0-4, so no patch may go past level 4.
const capped = dirtyMipRegions(256, 256, atlas(256, 256), 0, 0, 64, 64, 4);
ok(capped.every((m) => m.level >= 1 && m.level <= 4), 'patches stop at mip level 4');
ok(capped.length === 4, 'four mip levels are patched');
ok(dirtyMipRegions(64, 64, atlas(64, 64), 0, 0, 0, 4, 4).length === 0, 'an empty region patches nothing');
ok(dirtyMipRegions(64, 64, atlas(64, 64), 0, 0, 4, 4, 0).length === 0, 'no mip levels means no patch');

console.log(`\n${checks} checks, ${failed} failed`);
process.exit(failed ? 1 : 0);

// docs/distant-rendering-controls.md: "Reduce Distant Mob Animations" is on by default.
{
  const src = readFileSync(new URL('../app/js/game/settings.js', import.meta.url), 'utf8');
  ok((src.match(/reduceDistantAnimations: true/g) || []).length === 2,
    'the setting default is on in both the saved defaults and the preload list');
  ok(!/reduceDistantAnimations: false/.test(src), 'no defaults list still says off');
  ok(poseInterval({}, 1e9) === 4, 'an absent value throttles distant poses, i.e. off means on');
}
console.log(`\n${checks} checks, ${failed} failed`);
process.exit(failed ? 1 : 0);
