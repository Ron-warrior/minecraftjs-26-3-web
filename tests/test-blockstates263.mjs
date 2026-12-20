// Native 26.3 blockstate resolver tests against the real 26.3 assets.
// The blockstate JSON is read from tests/fixtures/assets263 (test data only; it does not ship in the game).
// Run: node tests/test-blockstates263.mjs
import fs from 'node:fs';
import path from 'node:path';
import { decode } from '../app/js/protocol/mc-states.js';
import { resolveState263, matchingParts263, plainMatchingParts263, wallPostState263, matchWhen263, hasBlockstate263 } from '../app/js/world/blockstates263.js';

const root = new URL('../', import.meta.url).pathname;
const states = JSON.parse(fs.readFileSync(root + 'app/data/mc263-states.json', 'utf8'));
const dir = root + 'tests/fixtures/assets263/blockstates';
const blockstates = {};
for (const f of fs.readdirSync(dir)) {
  if (!f.endsWith('.json')) continue;
  blockstates[f.slice(0, -5)] = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
}

let passed = 0, failed = 0;
const failures = [];
function check(name, cond, detail = '') {
  if (cond) { passed++; return; }
  failed++;
  failures.push(name + (detail ? ': ' + detail : ''));
}

check('blockstate files', Object.keys(blockstates).length === 1286, String(Object.keys(blockstates).length));
const blockNames = new Set(states.blocks.map((b) => b[0]));
let missing = 0;
for (const name of blockNames) if (!hasBlockstate263(blockstates, name)) { missing++; failures.push('missing blockstate ' + name); failed++; }
check('every block has a blockstate', missing === 0, String(missing));

let variantStates = 0, multipartStates = 0, plainEmpty = 0, wallFallback = 0, emptyMultipart = 0, noMatch = 0;
for (let s = 0; s < 35723; s++) {
  const { block, combo } = decode(states, s);
  const bs = blockstates[block];
  const res = resolveState263(states, blockstates, s);
  if (!res) { noMatch++; if (noMatch < 10) failures.push('no resolution ' + s + ' ' + block); continue; }
  check('resolved file ' + s, res.file === block, res.file + ' != ' + block);
  check('resolved props ' + s, JSON.stringify(res.props) === JSON.stringify(combo));
  if (bs.variants) {
    variantStates++;
    check('variant state ' + s, res.variant !== null && bs.variants[res.variant] !== undefined, String(res.variant));
    check('variant match ' + s, res.variant !== null && matchWhen263(Object.fromEntries((res.variant ? res.variant.split(',') : []).map((kv) => kv.split('='))), combo));
  } else if (bs.multipart) {
    multipartStates++;
    check('multipart state ' + s, res.multipart === true);
    const plain = plainMatchingParts263(bs, combo);
    const parts = matchingParts263(bs, combo);
    if (plain.length === 0) {
      // Real 26.3 wall blockstates have no part for up=false with all four
      // sides none (vanilla WallBlock.shouldHavePost keeps up=true when all
      // sides are none). Those 64 states fall back to the same blockstate's
      // own real post part (<wall>_wall_post).
      plainEmpty++;
      wallFallback++;
      check('wall fallback is wall ' + s, block.endsWith('_wall'), block);
      const postParts = bs.multipart.filter((p) => p.when && p.when.up === 'true');
      check('wall fallback post part ' + s,
        parts.length === 1 && postParts.length === 1 &&
        parts[0].apply.model === postParts[0].apply.model && /_wall_post$/.test(parts[0].apply.model),
        parts.length ? String(parts[0].apply.model) : 'none');
      const post = decode(states, wallPostState263(states, s));
      check('wall fallback post state ' + s, post.block === block && post.combo.up === 'true');
    } else {
      check('multipart has part ' + s, parts.length > 0);
      check('multipart plain unchanged ' + s, JSON.stringify(parts) === JSON.stringify(plain));
    }
    if (parts.length === 0) emptyMultipart++;
  } else {
    check('blockstate shape ' + s, false, block);
  }
}
check('all states resolve', variantStates + multipartStates === 35723, `${variantStates}+${multipartStates}`);
check('variant state count', variantStates === 20267, String(variantStates));
check('multipart state count', multipartStates === 15456, String(multipartStates));
check('64 plain-empty wall states', plainEmpty === 64, String(plainEmpty));
check('64 wall post fallback states', wallFallback === 64, String(wallFallback));
check('0 multipart states without a model part', emptyMultipart === 0, String(emptyMultipart));
check('no unresolvable states', noMatch === 0, String(noMatch));

// Known native resolutions.
function byName(name) {
  const b = states.blocks.find((x) => x[0] === name);
  return b[3] + b[2];
}
function res(name) { return resolveState263(states, blockstates, byName(name)); }
check('stone file', res('stone').file === 'stone' && res('stone').variant === '');
check('grass default', res('grass_block').variant === 'snowy=false');
check('grass snowy', resolveState263(states, blockstates, 8).variant === 'snowy=true');
check('oak stairs variant', /facing=.*half=.*shape=/.test(res('oak_stairs').variant));
check('water variant', res('water').variant === '');
check('oak fence multipart', res('oak_fence').multipart === true);
check('oak fence post always', matchingParts263(blockstates.oak_fence, res('oak_fence').props).length >= 1);
check('sandstone variants', !!blockstates.sandstone.variants);
check('unknown blockstate', resolveState263(states, blockstates, 0) !== null); // air has a file
check('no blockstate', resolveState263(states, {}, 0) === null);

// Variant-key / multipart matcher edge cases.
check('empty key', matchWhen263(null, {}) === true);
check('or group', matchWhen263({ OR: [{ a: '1' }, { b: '2' }] }, { b: '2' }) === true);
check('and group', matchWhen263({ AND: [{ a: '1' }, { b: '2' }] }, { a: '1', b: '2' }) === true);
check('alternation', matchWhen263({ facing: 'north|south' }, { facing: 'south' }) === true);
check('negative', matchWhen263({ facing: 'north' }, { facing: 'south' }) === false);

console.log(`blockstates263: ${passed} passed, ${failed} failed (${variantStates} variant, ${multipartStates} multipart states)`);
if (failed) {
  for (const f of failures.slice(0, 20)) console.log('  FAIL ' + f);
  process.exit(1);
}
