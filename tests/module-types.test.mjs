// Plain Node test for the module pack helpers (no test framework).
// Run: node tests/module-types.test.mjs   (exit code non-zero on failure)
import { createRequire } from 'node:module';
import {
  detectPack, validateManifest, normalizeId, parseManifestFromBytes, manifestToLine,
} from '../app/js/modules/module-types.js';
import { unzip, zipStored, crc32 } from '../app/js/modules/zip.js';
import { createBridge, bytesToBase64, base64ToBytes, toJSONable, fromJSONable } from '../app/js/modules/bridge.js';

const require = createRequire(import.meta.url);
const { deflateRawSync } = require('node:zlib');

let failures = 0;
let checks = 0;
function ok(cond, label) {
  checks++;
  if (!cond) { failures++; console.error('FAIL:', label); }
}
function throws(fn, label) {
  checks++;
  try { fn(); failures++; console.error('FAIL (no throw):', label); }
  catch { /* expected */ }
}
const enc = new TextEncoder();
const dec = new TextDecoder();
const bytes = (s) => enc.encode(s);

// ---------------------------------------------------------------- normalizeId
ok(normalizeId('Cool Mod!!') === 'cool-mod', 'normalizeId basic slug');
ok(normalizeId('') === 'module', 'normalizeId empty fallback');
ok(normalizeId('--__--') === 'module', 'normalizeId symbols fallback');
ok(normalizeId('My_Cool--Mod 26.3') === 'my-cool-mod-26-3', 'normalizeId mixed separators');
ok(normalizeId('x'.repeat(100)).length === 64, 'normalizeId length cap');
ok(/^[a-z0-9]/.test(normalizeId('  9Lives')), 'normalizeId starts alphanumeric');

// ---------------------------------------------------------------- detectPack
ok(detectPack(bytes('PK\x03\x04....'), 'mod.bin') === 'zip', 'detect zip magic');
ok(detectPack(new Uint8Array([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0]), 'mod.bin') === 'wasm', 'detect wasm magic');
// Note: bytes('PK\x03\x04') encodes control chars as UTF-8; use raw arrays.
ok(detectPack(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0, 0]), 'mod.bin') === 'zip', 'detect zip magic raw');
ok(detectPack(bytes('//mcjs-module {"id":"x"}\nexport {}'), 'mod.txt') === 'js', 'detect js manifest comment');
ok(detectPack(bytes('# mcjs-module {"id":"x"}\npass'), 'mod.txt') === 'py', 'detect py manifest comment');
ok(detectPack(bytes('plain text'), 'main.py') === 'py', 'detect by extension py');
ok(detectPack(bytes('plain text'), 'main.wasm') === 'wasm', 'detect by extension wasm');
ok(detectPack(bytes('plain text'), 'pack.zip') === 'zip', 'detect by extension zip');
ok(detectPack(bytes('plain text'), 'main.mjs') === 'js', 'detect by extension mjs');
ok(detectPack(new Uint8Array(0), 'x') === 'js', 'detect empty defaults js');

// ---------------------------------------------------------------- validateManifest
const m1 = validateManifest({ id: 'my-mod', name: 'My Mod', core: 'core@1', type: 'js' });
ok(m1.entry === 'main.js', 'validate default js entry');
ok(m1.version === '1', 'validate default version');
ok(m1.description === '', 'validate default description');
ok(validateManifest({ id: 'p', type: 'py', core: 'core@1' }).entry === 'main.py', 'validate default py entry');
ok(validateManifest({ id: 'w', type: 'wasm', entry: 'core.wasm', main: 'glue.js', core: 'core@1' }).main === 'glue.js', 'validate wasm glue main');
ok(validateManifest({ id: 'w', type: 'wasm', core: 'core@1' }).entry === 'main.wasm', 'validate default wasm entry');
ok(validateManifest({ id: 'z', type: 'zip', core: 'core@1' }).entry === 'main.js', 'validate default zip entry');
ok(validateManifest({ id: 'j', type: 'javascript', core: 'core@1' }).type === 'js', 'validate javascript alias');
ok(validateManifest({ id: 'j', type: 'python', core: 'core@1' }).type === 'py', 'validate python alias');
ok(validateManifest({ id: 'i', entry: 'game.wasm', core: 'core@1' }).type === 'wasm', 'validate infer wasm from entry');
ok(validateManifest({ id: 'i', entry: 'game.py', core: 'core@1' }).type === 'py', 'validate infer py from entry');
const mExtra = validateManifest({ id: 'e', core: 'core@1', type: 'js', custom: 42, assets: ['./a.png', 'b.txt'], capabilities: { net: true } });
ok(mExtra.custom === 42, 'validate preserves unknown fields');
ok(mExtra.assets[0] === 'a.png', 'validate strips ./ from assets');
ok(mExtra.capabilities.net === true, 'validate keeps capabilities');

throws(() => validateManifest(null), 'validate rejects null');
throws(() => validateManifest({}), 'validate rejects missing id');
throws(() => validateManifest({ id: 'Bad Id', core: 'core@1' }), 'validate rejects bad id');
throws(() => validateManifest({ id: '-bad', core: 'core@1' }), 'validate rejects leading dash id');
throws(() => validateManifest({ id: 'ok', core: 'core@2' }), 'validate rejects other core version');
throws(() => validateManifest({ id: 'ok', core: 'core@1', type: 'cobol' }), 'validate rejects unknown type');
throws(() => validateManifest({ id: 'ok', core: 'core@1', assets: 'x' }), 'validate rejects non-array assets');

// ---------------------------------------------------------------- parseManifestFromBytes
const jsSrc = bytes('//mcjs-module {"id":"chat-log","name":"Chat Log","version":"2","core":"core@1","entry":"chat-log.js","description":"logs"}\nexport function activate(api){}\n');
const pm = parseManifestFromBytes(jsSrc);
ok(pm.id === 'chat-log' && pm.type === 'js' && pm.entry === 'chat-log.js', 'parse js manifest');
const pySrc = bytes('# mcjs-module {"id":"py-mod","core":"core@1"}\npass\n');
const pp = parseManifestFromBytes(pySrc);
ok(pp.type === 'py' && pp.entry === 'main.py', 'parse py manifest infers type + default entry');
throws(() => parseManifestFromBytes(bytes('//mcjs-module {oops}\n')), 'parse rejects bad JSON');
throws(() => parseManifestFromBytes(bytes('just text\n')), 'parse rejects no manifest');
throws(() => parseManifestFromBytes(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0, 0])), 'parse rejects bare zip (needs manifest.json inside)');
throws(() => parseManifestFromBytes(new Uint8Array([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0])), 'parse rejects bare wasm');

// manifestToLine round-trips through parseManifestFromBytes
const line = manifestToLine({ id: 'rt', name: 'Round Trip', version: '3', core: 'core@1', type: 'js', entry: 'rt.js', description: 'd' }, 'js');
ok(line.startsWith('//mcjs-module '), 'manifestToLine js prefix');
const rt = parseManifestFromBytes(bytes(line + '\ncode'));
ok(rt.id === 'rt' && rt.version === '3' && rt.entry === 'rt.js', 'manifestToLine round-trip');
const pyLine = manifestToLine({ id: 'rt2', type: 'py', entry: 'main.py', core: 'core@1' }, 'py');
ok(pyLine.startsWith('# mcjs-module '), 'manifestToLine py prefix');
ok(parseManifestFromBytes(bytes(pyLine + '\npass')).type === 'py', 'py line round-trip');

// ---------------------------------------------------------------- crc32 + zip stored round-trip
ok(crc32(bytes('')) === 0, 'crc32 empty');
ok(crc32(bytes('123456789')) === 0xcbf43926, 'crc32 known vector 123456789');

const files = new Map([
  ['manifest.json', bytes('{"id":"demo"}')],
  ['main.js', bytes('//mcjs-module {"id":"demo"}\nhello world hello world')],
  ['assets/blob.bin', new Uint8Array([0, 1, 2, 250, 255])],
  ['empty.txt', bytes('')],
]);
const zipBytes = zipStored(files);
ok(zipBytes[0] === 0x50 && zipBytes[1] === 0x4b && zipBytes[2] === 0x03 && zipBytes[3] === 0x04, 'zipStored starts with PK\\x03\\x04');
ok(detectPack(zipBytes, 'x.bin') === 'zip', 'detectPack sees written zip');

const back = await unzip(zipBytes);
ok(back.size === 4, 'unzip stored count');
ok(dec.decode(back.get('manifest.json')) === '{"id":"demo"}', 'unzip stored manifest');
ok([...back.get('assets/blob.bin')].join(',') === '0,1,2,250,255', 'unzip stored binary');
ok(back.get('empty.txt').length === 0, 'unzip stored empty file');

// ---------------------------------------------------------------- zip deflate path (hand-built)
{
  const content = bytes('deflated content '.repeat(50));
  const nameBytes = enc.encode('main.txt');
  const crc = crc32(content);
  const comp = deflateRawSync(content);

  const local = new Uint8Array(30);
  const lv = new DataView(local.buffer);
  lv.setUint32(0, 0x04034b50, true);
  lv.setUint16(4, 20, true);
  lv.setUint16(8, 8, true); // method deflate
  lv.setUint32(14, crc, true);
  lv.setUint32(18, comp.length, true);
  lv.setUint32(22, content.length, true);
  lv.setUint16(26, nameBytes.length, true);

  const cen = new Uint8Array(46);
  const cv = new DataView(cen.buffer);
  cv.setUint32(0, 0x02014b50, true);
  cv.setUint16(10, 8, true);
  cv.setUint32(16, crc, true);
  cv.setUint32(20, comp.length, true);
  cv.setUint32(24, content.length, true);
  cv.setUint16(28, nameBytes.length, true);

  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, 1, true);
  ev.setUint16(10, 1, true);
  ev.setUint32(12, cen.length + nameBytes.length, true);
  ev.setUint32(16, local.length + nameBytes.length + comp.length, true);

  const zip = new Uint8Array(local.length + nameBytes.length + comp.length + cen.length + nameBytes.length + eocd.length);
  let p = 0;
  for (const part of [local, nameBytes, comp, cen, nameBytes, eocd]) { zip.set(part, p); p += part.length; }

  if (typeof DecompressionStream === 'undefined') {
    console.warn('WARN: DecompressionStream unavailable in this Node; skipping deflate unzip check');
  } else {
    const got = await unzip(zip);
    ok(dec.decode(got.get('main.txt')) === dec.decode(content), 'unzip deflated entry via DecompressionStream');
  }
}

// unzip rejects junk
let threw = false;
try { await unzip(bytes('not a zip at all........')); } catch { threw = true; }
ok(threw, 'unzip rejects non-zip bytes');

// ---------------------------------------------------------------- bridge
const bridge = createBridge({ name: 'test' });
bridge.register({ activate: () => 1, add: (a, b) => a + b, nothing: () => undefined });
ok((await bridge.call('add', 2, 3)) === 5, 'bridge call registered function');
ok((await bridge.call('mc_activate')) === 1, 'bridge activate/mc_activate alias');
bridge.on('double', (arg) => arg * 2);
ok(JSON.parse(await bridge.hostCall('double', '21')) === 42, 'bridge hostCall handler');
const errReply = JSON.parse(await bridge.hostCall('missing', 'null'));
ok(typeof errReply.__error === 'string', 'bridge hostCall unknown handler returns __error');
const host = bridge.hostObject();
ok((await host.double(10)) === 20, 'bridge hostObject proxy call');

let callThrew = false;
try { await bridge.call('nope'); } catch { callThrew = true; }
ok(callThrew, 'bridge call unknown function throws');

// bridge hostCallSync + python arg encoding (regression: Terrain RT
// python helper always fell back to JS because host calls doubled
// answers and glue JSON strings were re-encoded in python-host call())
bridge.on('syncDouble', (a) => a * 3);
ok(JSON.parse(bridge.hostCallSync('syncDouble', '7')) === 21, 'bridge hostCallSync sync handler');
bridge.on('asyncDouble', async (a) => a * 2);
const asyncReply = JSON.parse(bridge.hostCallSync('asyncDouble', '4'));
ok(typeof asyncReply.__error === 'string' && /is async/.test(asyncReply.__error), 'bridge hostCallSync rejects async handler');
ok(JSON.parse(await bridge.hostCall('asyncDouble', '4')) === 8, 'bridge hostCall still awaits async handler');

// python-host call(): a JSON-string argument must reach Python verbatim,
// not re-encoded (json.loads in the helper must yield an object).
{
  const src = await (await import('node:fs/promises')).readFile(new URL('../app/js/modules/python-host.js', import.meta.url), 'utf8');
  ok(!src.includes('JSON.stringify(args[0] === undefined ? null'), 'python-host call() does not re-encode a string arg');
  ok(src.includes("typeof args[0] === 'string' ? args[0]"), 'python-host call() passes string args verbatim');
  ok(src.includes('hostCallSync'), 'python-host wires the sync host call');
}

// base64 + JSONable helpers
const raw = new Uint8Array([0, 1, 2, 253, 254, 255]);
ok([...base64ToBytes(bytesToBase64(raw))].join(',') === '0,1,2,253,254,255', 'base64 round-trip');
const wrapped = toJSONable({ data: raw, list: [raw] });
ok(typeof wrapped.data.__u8 === 'string', 'toJSONable wraps bytes');
const unwrapped = fromJSONable(wrapped);
ok(unwrapped.data instanceof Uint8Array && unwrapped.data[5] === 255, 'fromJSONable restores bytes');
ok(unwrapped.list[0] instanceof Uint8Array, 'fromJSONable restores nested bytes');

// ---------------------------------------------------------------- report
if (failures) {
  console.error(`\n${failures} of ${checks} checks FAILED`);
  process.exit(1);
}
console.log(`OK: all ${checks} checks passed`);
