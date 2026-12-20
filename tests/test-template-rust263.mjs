// 26.3 Rust template painter parity gate.
//
// Proves that the Rust template painter (rustcore/src/templates.rs through
// templates-wasm263.js) emits exactly the same block set as the JS template
// engine (template263.js processTemplate) for the same template, rotation,
// mirror, palette, clip and keepJigsaws flags, over a broad sample of the
// 1,511 real 26.3 templates. Also checks the explicit JS fallback flag.
//
// Run: node tests/test-template-rust263.mjs
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd() + '/';
globalThis.__MCRS_WASM_BYTES__ = new Uint8Array(fs.readFileSync(root + 'app/mcrs/pkg/mcjs_core.wasm'));
const { loadMcrs } = await import('../app/mcrs/loader.js');
await loadMcrs();
const tm = await import('../app/js/local/vanilla26/template263.js');
const paint = await import('../app/js/local/vanilla26/templates-wasm263.js');

const MIRRORS = ['NONE', 'LEFT_RIGHT', 'FRONT_BACK'];
let fails = 0;
let checks = 0;
const ok = (c, m) => {
  checks++;
  if (!c) { console.error('FAIL ' + m); fails++; }
};

const t0 = Date.now();
ok(tm.tryLoadDefaultPackNode(), 'template pack loads');
const ids = tm.listTemplateIds();
ok(ids.length === 1511, 'template pack has 1511 templates (got ' + ids.length + ')');

const packPath = root + 'app/assets/minecraft/structure-templates-paint.bin';
ok(fs.existsSync(packPath), 'paint pack asset exists');
const packBytes = fs.readFileSync(packPath);
ok(packBytes.length > 500000 && packBytes.length < 2015184, 'paint pack size in budget (' + packBytes.length + ')');
ok(packBytes.subarray(0, 8).toString('latin1') === 'MCT263R1', 'paint pack magic MCT263R1');

ok(paint.templatePaintReady(), 'template paint ready');
ok(paint.loadTemplatePaintPack(new Uint8Array(packBytes)), 'paint pack loads through wrapper');
const st0 = paint.templatePaintStats();
ok(st0.ready && st0.loaded, 'stats ready/loaded');
ok(st0.templates === 1511, 'stats templates 1511 (got ' + st0.templates + ')');
ok(st0.states === 35723, 'stats states 35723 (got ' + st0.states + ')');
ok(st0.paletteRecords === 1651, 'stats palette records 1651 (got ' + st0.paletteRecords + ')');
ok(st0.rustPainted === 0 && st0.jsFallback === 0 && st0.fallbackTemplates.length === 0, 'stats start clean');

const api = (await import('../app/mcrs/loader.js')).mcrsSync();
const raw = api.raw;
ok(raw.tpl263_version() === 1, 'wasm tpl263_version 1');
ok(raw.tpl263_ready() === 1, 'wasm tpl263_ready 1');
ok(raw.tpl263_template_count() === 1511, 'wasm tpl263_template_count 1511');
ok(raw.tpl263_state_count() === 35723, 'wasm tpl263_state_count 35723');
ok(raw.tpl263_result_ptr() === 56 * 1024 * 1024 - 512 * 1024, 'wasm result pointer in reserved tail');

// tpl263_find: reuse our own result scratch for the id bytes (before painting).
{
  const buf = new Uint8Array(api.mcrsMemory().buffer, raw.tpl263_result_ptr(), 512);
  const enc = new TextEncoder();
  const probe = (id) => {
    const b = enc.encode(id);
    buf.set(b, 0);
    return raw.tpl263_find(raw.tpl263_result_ptr(), b.length);
  };
  ok(probe('trial_chambers/chamber/assembly') >= 0, 'tpl263_find finds a known template');
  const idxA = probe(ids[0]);
  const idxZ = probe(ids[ids.length - 1]);
  ok(idxA === 0, 'tpl263_find first template index 0 (got ' + idxA + ')');
  ok(idxZ === ids.length - 1, 'tpl263_find last template index ' + (ids.length - 1) + ' (got ' + idxZ + ')');
  ok(probe('no/such/template') === -1, 'tpl263_find missing template -1');
  ok(probe('trial_chambers/chamber/assembly_extra') === -1, 'tpl263_find rejects prefix match');
  const full = ids.find((id) => id.includes('/')) + '';
  ok(probe(full) === ids.indexOf(full), 'tpl263_find agrees with sorted index for ' + full);
}

// JS reference: blocks from processTemplate with no processors, no random
// source (palette 0 unless palette passed).
function jsKeys(id, opts) {
  const r = tm.processTemplate(id, {
    origin: opts.origin || { x: 0, y: 0, z: 0 },
    rotation: opts.rotation || 0,
    mirror: opts.mirror || 'NONE',
    palette: opts.palette || 0,
    clip: opts.clip || undefined,
    keepJigsawBlocks: !!opts.keepJigsaws,
    placeAir: true,
    ignoreEntities: true,
  });
  const out = new Array(r.blocks.length);
  for (let i = 0; i < r.blocks.length; i++) {
    const b = r.blocks[i];
    out[i] = b.x + ',' + b.y + ',' + b.z + ',' + b.state;
  }
  out.sort();
  return out;
}

function rustKeys(id, opts) {
  const r = paint.rustTemplatePaint(id, opts);
  if (r.fallback) return { fallback: true, keys: [] };
  const out = new Array(r.blocks.length);
  for (let i = 0; i < r.blocks.length; i++) {
    const b = r.blocks[i];
    out[i] = b.x + ',' + b.y + ',' + b.z + ',' + b.state;
  }
  out.sort();
  return { fallback: false, keys: out, count: r.count };
}

function sameKeys(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

function diffNote(a, b) {
  if (sameKeys(a, b)) return '';
  const sa = new Set(a), sb = new Set(b);
  let onlyA = 0, onlyB = 0, firstA = null, firstB = null;
  for (const k of a) if (!sb.has(k)) { onlyA++; if (!firstA) firstA = k; }
  for (const k of b) if (!sa.has(k)) { onlyB++; if (!firstB) firstB = k; }
  return ' js=' + a.length + ' rust=' + b.length + ' onlyJs=' + onlyA + (firstA ? ' (' + firstA + ')' : '') + ' onlyRust=' + onlyB + (firstB ? ' (' + firstB + ')' : '');
}

// 1. All 1,511 templates at rotation 0, mirror NONE, palette 0.
let allParity = 0;
let allFallbacks = 0;
let allBlocks = 0;
for (const id of ids) {
  const js = jsKeys(id, {});
  const rr = rustKeys(id, {});
  const same = !rr.fallback && sameKeys(js, rr.keys);
  if (!same) {
    ok(false, 'R0 parity ' + id + (rr.fallback ? ' (Rust fallback)' : diffNote(js, rr.keys)));
  } else allParity++;
  if (rr.fallback) allFallbacks++;
  allBlocks += js.length;
}
ok(allParity === 1511, 'rotation 0 parity: all 1511 templates match (' + allParity + '/1511, ' + allBlocks + ' blocks)');
ok(allFallbacks === 0, 'rotation 0: no JS fallbacks (' + allFallbacks + ')');

// 2. Broad sample: all 4 rotations x 3 mirrors, across size classes/prefixes.
const sampled = new Set();
const bySize = ids.map((id) => ({ id, t: tm.getTemplateRaw(id) }))
  .sort((a, b) => (b.t.size[0] * b.t.size[1] * b.t.size[2]) - (a.t.size[0] * a.t.size[1] * a.t.size[2]));
for (let i = 0; i < 160; i++) sampled.add(bySize[i].id); // biggest templates
for (const e of bySize) {
  const vol = e.t.size[0] * e.t.size[1] * e.t.size[2];
  if (e.t.palettes.length > 1) sampled.add(e.id);
  if (vol <= 1) sampled.add(e.id);
}
const stride = Math.max(1, Math.floor(ids.length / 160));
for (let i = 0; i < ids.length; i += stride) sampled.add(ids[i]);
sampled.add(ids[0]); sampled.add(ids[ids.length - 1]);
// Spread over every top-level prefix.
const prefixes = [...new Set(ids.map((id) => id.split('/')[0]))].sort();
for (const p of prefixes) {
  const list = ids.filter((id) => id.split('/')[0] === p);
  sampled.add(list[0]); sampled.add(list[Math.floor(list.length / 2)]); sampled.add(list[list.length - 1]);
}
const sampleIds = [...sampled].sort();
ok(sampleIds.length >= 250, 'sample has >=250 templates (' + sampleIds.length + ')');

let sampleChecks = 0, sampleFails = 0, sampleBlocks = 0;
for (const id of sampleIds) {
  for (let rot = 0; rot < 4; rot++) {
    for (const mir of MIRRORS) {
      const js = jsKeys(id, { rotation: rot, mirror: mir });
      const rr = rustKeys(id, { rotation: rot, mirror: mir });
      const same = !rr.fallback && sameKeys(js, rr.keys);
      sampleChecks++;
      sampleBlocks += js.length;
      if (!same) {
        sampleFails++;
        if (sampleFails <= 12) ok(false, 'parity ' + id + ' rot=' + rot + ' mirror=' + mir + (rr.fallback ? ' (Rust fallback)' : diffNote(js, rr.keys)));
      }
    }
  }
}
ok(sampleFails === 0, 'sample parity: ' + sampleIds.length + ' templates x 12 transforms = ' + sampleChecks + ' combos (' + sampleBlocks + ' blocks), ' + sampleFails + ' mismatches');
checks += sampleChecks - 1; // count every combo as a check

// 3. String rotation names and mirror boolean/true semantics match.
{
  const id = sampleIds.find((x) => x.includes('/')) || sampleIds[0];
  const pairs = [
    [{ rotation: 'clockwise_90', mirror: false }, { rotation: 1, mirror: 'NONE' }],
    [{ rotation: 'clockwise_180', mirror: true }, { rotation: 2, mirror: 'LEFT_RIGHT' }],
    [{ rotation: 'counterclockwise_90', mirror: 'front_back' }, { rotation: 3, mirror: 'FRONT_BACK' }],
  ];
  for (const [a, b] of pairs) {
    const ra = paint.rustTemplatePaint(id, a), rb = paint.rustTemplatePaint(id, b);
    ok(!ra.fallback && !rb.fallback && ra.count === rb.count, 'option alias match ' + JSON.stringify(a));
  }
}

// 4. Origins (negative and large) and clip rectangles.
{
  const clipIds = ['trial_chambers/chamber/assembly', 'village/plains/town_centers/plains_meeting_point_1',
    'pillager_outpost/watchtower', 'shipwreck/with_mast'];
  for (const active of clipIds) {
    ok(ids.includes(active), 'clip test template exists: ' + active);
    for (const origin of [{ x: 100, y: 64, z: -200 }, { x: -12345, y: -40, z: 9876 }]) {
      const js = jsKeys(active, { origin, rotation: 1, mirror: 'LEFT_RIGHT' });
      const rr = rustKeys(active, { origin, rotation: 1, mirror: 'LEFT_RIGHT' });
      ok(!rr.fallback && sameKeys(js, rr.keys), 'origin parity ' + active + ' ' + JSON.stringify(origin));
    }
    const ox = 512, oy = 70, oz = -512;
    const size = tm.getTemplateRaw(active).size;
    const ts = tm.transformedSize(size, 3);
    const clip = [ox, oy, oz, ox + Math.max(0, (ts[0] >> 1) - 1), oy + Math.max(0, (ts[1] >> 1) - 1), oz + Math.max(0, (ts[2] >> 1) - 1)];
    const place = { origin: { x: ox, y: oy, z: oz }, rotation: 3, mirror: 'FRONT_BACK' };
    const js = jsKeys(active, { ...place, clip });
    const rr = rustKeys(active, { ...place, clip });
    ok(!rr.fallback && sameKeys(js, rr.keys), 'clip parity ' + active + ' (' + js.length + ' vs ' + rr.keys.length + ')');
    const jsFull = jsKeys(active, place);
    ok(js.length > 0 && js.length < jsFull.length && rr.keys.length === js.length, 'clip trims ' + active + ' (' + js.length + ' of ' + jsFull.length + ')');
    const rrNo = paint.rustTemplatePaint(active, { ...place, clip: [10, 10, 10, -1, -1, -1] });
    ok(!rrNo.fallback && !sameKeys([], rrNo.blocks.map((b) => b.x + ',' + b.y + ',' + b.z + ',' + b.state).sort())
      && rrNo.blocks.map((b) => b.x + ',' + b.y + ',' + b.z + ',' + b.state).sort().join('|') === jsFull.join('|'), 'inverted clip = no clip ' + active);
    const rrObj = paint.rustTemplatePaint(active, { ...place, clip: { minX: clip[0], minY: clip[1], minZ: clip[2], maxX: clip[3], maxY: clip[4], maxZ: clip[5] } });
    ok(!rrObj.fallback && rrObj.count === rr.keys.length, 'clip object form ' + active);
  }
}

// 5. keepJigsaws: templates containing jigsaw blocks.
{
  const jigIds = ['abandoned_camp/camp/bamboo_jungle/campsite_bamboo_jungle_1'];
  for (const id of ids) {
    if (jigIds.length >= 8) break;
    if (id.startsWith('trial_chambers/') || id.startsWith('village/plains/') || id.startsWith('bastion/')) {
      const t = tm.getTemplateRaw(id);
      if (t.blocks.some((b) => b.name === 'jigsaw')) jigIds.push(id);
    }
  }
  ok(jigIds.length >= 4, 'keepJigsaws sample has >=4 templates (' + jigIds.length + ')');
  for (const id of jigIds) {
    for (const [rot, mir] of [[0, 'NONE'], [1, 'LEFT_RIGHT'], [3, 'FRONT_BACK']]) {
      const js = jsKeys(id, { rotation: rot, mirror: mir, keepJigsaws: true });
      const rr = rustKeys(id, { rotation: rot, mirror: mir, keepJigsaws: true });
      ok(!rr.fallback && sameKeys(js, rr.keys), 'keepJigsaws parity ' + id + ' rot=' + rot + ' mirror=' + mir + diffNote(js, rr.keys));
      // Keeping jigsaw blocks must differ from replacing them (raw jigsaw
      // state vs final_state) in both paths.
      const jsNoKeep = jsKeys(id, { rotation: rot, mirror: mir, keepJigsaws: false });
      const rrNoKeep = rustKeys(id, { rotation: rot, mirror: mir, keepJigsaws: false });
      ok(!sameKeys(js, jsNoKeep) && !sameKeys(rr.keys, rrNoKeep.keys), 'keepJigsaws differs from replacement ' + id + ' rot=' + rot + ' mirror=' + mir);
    }
  }
}

// 6. Non-primary palettes (multi-palette templates: shipwreck).
{
  const multi = ids.filter((id) => tm.getTemplateRaw(id).palettes.length > 1);
  ok(multi.length === 20, 'twenty multi-palette templates (' + multi.length + ')');
  for (const id of multi) {
    const n = tm.getTemplateRaw(id).palettes.length;
    for (let p = 0; p < n; p++) {
      const js = jsKeys(id, { rotation: p % 4, mirror: MIRRORS[p % 3], palette: p });
      const rr = rustKeys(id, { rotation: p % 4, mirror: MIRRORS[p % 3], palette: p });
      ok(!rr.fallback && sameKeys(js, rr.keys), 'palette ' + p + ' parity ' + id + ' (' + js.length + ' blocks)' + diffNote(js, rr.keys));
    }
  }
}

// 7. Determinism: same call twice gives identical results.
{
  const id = 'trial_chambers/chamber/assembly';
  const a = paint.rustTemplatePaint(id, { rotation: 2, mirror: 'LEFT_RIGHT' });
  const b = paint.rustTemplatePaint(id, { rotation: 2, mirror: 'LEFT_RIGHT' });
  ok(!a.fallback && !b.fallback && a.count === b.count && sameKeys(a.blocks.map((q) => JSON.stringify(q)), b.blocks.map((q) => JSON.stringify(q))), 'repeat call deterministic');
}

// 8. Fallback flag and counters.
{
  paint.resetTemplatePaintStats();
  let st = paint.templatePaintStats();
  ok(st.rustPainted === 0 && st.jsFallback === 0 && st.fallbackTemplates.length === 0 && st.wasmFallbacks === 0, 'reset clears stats');
  const miss = paint.rustTemplatePaint('does/not/exist', { rotation: 1 });
  ok(miss.fallback === true && miss.count === 0 && miss.blocks.length === 0, 'missing template returns fallback:true, no blocks');
  st = paint.templatePaintStats();
  ok(st.jsFallback === 1 && st.fallbackTemplates.includes('does/not/exist'), 'missing template counted in jsFallback and fallbackTemplates');
  ok(st.rustPainted === 0, 'fallback call is not counted as rustPainted');
  ok(raw.tpl263_fallback() === 1 && raw.tpl263_fallback_count() === 1, 'wasm tpl263_fallback flag and count set on fallback');
  const okCall = paint.rustTemplatePaint('trial_chambers/chamber/assembly', { rotation: 0 });
  ok(!okCall.fallback && okCall.count > 0, 'known template paints after fallback');
  st = paint.templatePaintStats();
  ok(st.rustPainted === 1 && st.jsFallback === 1 && st.fallbackTemplates.length === 1, 'fallback list keeps both kinds of counters');
  ok(raw.tpl263_fallback() === 0 && raw.tpl263_fallback_count() === 1, 'wasm fallback flag clears on success, cumulative count stays 1');
  ok(paint.templatePaintFallbackCount() === 1, 'templatePaintFallbackCount matches jsFallback');
  paint.resetTemplatePaintStats();
  st = paint.templatePaintStats();
  ok(st.jsFallback === 0 && st.rustPainted === 0 && st.fallbackTemplates.length === 0, 'reset after fallback clears');
}

// 9. Whole-pack fallback totals: every template painted in the sample runs
// without any fallback.
{
  paint.resetTemplatePaintStats();
  for (const id of sampleIds.slice(0, 40)) paint.rustTemplatePaint(id, { rotation: 2, mirror: 'LEFT_RIGHT' });
  const st = paint.templatePaintStats();
  ok(st.jsFallback === 0 && st.fallbackTemplates.length === 0, 'sampled run has zero JS fallbacks');
  ok(st.rustPainted === 40, 'sampled run counted 40 Rust paints (got ' + st.rustPainted + ')');
}

ok(sameKeys(['a'], ['a']), 'sanity: comparison helper');
const ms = Date.now() - t0;
console.log('template rust 263: ' + checks + ' checks, ' + (fails ? fails + ' failed' : 'all passed') + ' in ' + (ms / 1000).toFixed(1) + 's');
if (fails) process.exit(1);
