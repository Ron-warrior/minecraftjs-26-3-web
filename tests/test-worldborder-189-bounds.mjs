// 1.8.9 world border bounds: every edge clamps on ONE side only.
//
// Source (net.minecraft.world.border.WorldBorder 1.8.9):
//   minX = centerX - diameter / 2;  if (minX < -worldSize) minX = -worldSize;
//   maxX = centerX + diameter / 2;  if (maxX >  worldSize) maxX =  worldSize;
// and the same for Z. A modern border instead clamps each value into
// [-max, max], so it also caps the *inner* side.
//
// His rule (world-border-look-parity.md): 1.8.9 has one-sided absolute bounds.
// The game builds its border with legacyBounds:true; this file pins the numbers
// against the 1.8.9 source and shows where the two rules differ.
// Run: node tests/test-worldborder-189-bounds.mjs
import { WorldBorder } from '../app/js/world/world-border.js';

let passed = 0, failed = 0;
const failures = [];
function check(name, cond, detail = '') {
  if (cond) { passed++; return; }
  failed++;
  failures.push(name + (detail ? ': ' + detail : ''));
}

// WorldBorder.java 1.8.9, written out.
function legacy189(cx, cz, size, worldSize = 29999984) {
  let minX = cx - size / 2; if (minX < -worldSize) minX = -worldSize;
  let maxX = cx + size / 2; if (maxX > worldSize) maxX = worldSize;
  let minZ = cz - size / 2; if (minZ < -worldSize) minZ = -worldSize;
  let maxZ = cz + size / 2; if (maxZ > worldSize) maxZ = worldSize;
  return [minX, minZ, maxX, maxZ];
}

const border = (legacy) => new WorldBorder(() => 0, { legacyBounds: legacy });
const same = (a, b) => a.length === b.length && a.every((v, i) => Object.is(v, b[i]));

const cases = [
  ['default world, centre 0, size 59999968', 0, 0, 59999968],
  ['1.8.9 default diameter 60000000', 0, 0, 60000000],
  ['small border at the origin', 0, 0, 100],
  ['centre moved off the origin', 10, -10, 100],
  ['size 1 at the origin', 0, 0, 1],
  ['west edge inside the world', -29999900, 0, 1000],
  ['centre beyond the world (+40M)', 40000000, 0, 100],
  ['centre beyond the world (-40M)', -40000000, 0, 100],
  ['centre on the north edge', 0, 30000000, 100],
];

for (const [name, cx, cz, size] of cases) {
  const b = border(true);
  b.setSize(size); b.x = cx; b.z = cz;
  const got = b.bounds(), want = legacy189(cx, cz, size);
  check('1.8.9 bounds: ' + name, same(got, want), JSON.stringify(got) + ' vs ' + JSON.stringify(want));
  console.log('  1.8.9 ' + name.padEnd(40) + ' ' + JSON.stringify(got));
}

// The numbers that matter: every one-sided clamp is the same value 1.8.9 gives.
{
  const b = border(true);
  b.setSize(59999968);
  const got = b.bounds();
  check('default size reads -29999984 / 29999984', got[0] === -29999984 && got[3] === 29999984, JSON.stringify(got));
  check('the same box from 1.8.9 diameter 60000000', same(legacy189(0, 0, 60000000), got), JSON.stringify(legacy189(0, 0, 60000000)));
}

// Where the modern two-sided clamp differs, and why that place is not reachable
// in a generated world: the inner side only differs when the whole border sits
// outside the world edge.
{
  const modern = border(false);
  modern.setSize(100); modern.x = 40000000;
  const m = modern.bounds(), l = legacy189(40000000, 0, 100);
  console.log('  centre 40000000 size 100: legacy ' + JSON.stringify(l) + ' modern ' + JSON.stringify(m));
  check('modern clamp moves the west edge to the world cap', m[0] === 29999984, String(m[0]));
  check('1.8.9 keeps the west edge at 39999950', l[0] === 39999950, String(l[0]));
}
{
  const modern = border(false);
  modern.setSize(100); modern.x = -40000000;
  const m = modern.bounds(), l = legacy189(-40000000, 0, 100);
  console.log('  centre -40000000 size 100: legacy ' + JSON.stringify(l) + ' modern ' + JSON.stringify(m));
  check('1.8.9 keeps the inverted east edge at -39999950', l[2] === -39999950, String(l[2]));
  check('modern clamp makes the box empty at -29999984', m[0] === -29999984 && m[2] === -29999984, JSON.stringify(m));
}

// The world this build generates: border size 59999968 (1.8.9 diameter
// 60000000), centre 0. Both rules give the same six numbers there.
{
  const a = border(true), b = border(false);
  a.setSize(59999968); b.setSize(59999968);
  a.x = b.x = 0; a.z = b.z = 0;
  check('legacy and modern agree on the generated world', same(a.bounds(), b.bounds()), JSON.stringify(a.bounds()) + ' vs ' + JSON.stringify(b.bounds()));
  check('at the centre the distance is 29999984', a.distance(0, 0) === 29999984, String(a.distance(0, 0)));
  check('outside the edge the distance is negative', a.distance(30000000, 0) === -16, String(a.distance(30000000, 0)));
}

console.log(`worldborder-189-bounds: ${passed} passed, ${failed} failed`);
if (failed) {
  for (const f of failures.slice(0, 20)) console.log('  FAIL ' + f);
  process.exit(1);
}
