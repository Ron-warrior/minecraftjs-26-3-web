// probe-structures263.mjs — inventory of vanilla 26.3 structure sets/types vs
// what the live 26.3 generator actually places on real seeds.
//
//   node tests/probe-structures263.mjs [--root <repo>] [--seeds 62,42,0,263]
//        [--radius 48] [--json] [--no-structures2]
//
// Reads the 26.3 fixture data (tests/fixtures/263-data/.../worldgen/structure_set
// and structure), compares it with the implemented sets in
// app/js/local/vanilla26/structures263.js and the structures2 module
// (rustcore/src/structures2.rs / structures2-wasm263.js), then probes the live
// generator (createGenerator263Adapter) for starts in a chunk square around
// the origin on each seed. structures2 starts are probed through the same
// wasm bridge the live generator uses (overworld sets only; nether/end sets
// are reported as covered by structures2 and checked by structures2-diff).
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const args = process.argv.slice(2);
const argVal = (name, def) => {
  const i = args.indexOf(name);
  return i >= 0 && i + 1 < args.length ? args[i + 1] : def;
};
const ROOT = path.resolve(argVal('--root', path.resolve(new URL('../', import.meta.url).pathname)));
const SEEDS = String(argVal('--seeds', '62,42,0,263')).split(',').map((s) => s.trim()).filter(Boolean);
const RADIUS = Number(argVal('--radius', '48'));
const JSON_OUT = args.includes('--json');
const NO_S2 = args.includes('--no-structures2');
const FIX = path.join(ROOT, 'tests/fixtures/263-data/data/minecraft/worldgen');
const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
const url = (p) => pathToFileURL(path.join(ROOT, p)).href;

// ---- fixture inventory ----------------------------------------------------
const setFiles = fs.readdirSync(path.join(FIX, 'structure_set')).filter((f) => f.endsWith('.json')).sort();
const typeFiles = fs.readdirSync(path.join(FIX, 'structure')).filter((f) => f.endsWith('.json')).sort();
const fixtureSets = setFiles.map((f) => {
  const j = readJson(path.join(FIX, 'structure_set', f));
  return {
    name: f.replace(/\.json$/, ''),
    placement: j.placement,
    entries: j.structures.map((e) => ({ structure: e.structure.replace(/^minecraft:/, ''), weight: e.weight })),
  };
});
const fixtureTypes = typeFiles.map((f) => f.replace(/\.json$/, ''));
const fixtureEntries = fixtureSets.flatMap((s) => s.entries.map((e) => e.structure));

// ---- implemented coverage (static parse; works on baseline and work tree) -
const s263Src = fs.readFileSync(path.join(ROOT, 'app/js/local/vanilla26/structures263.js'), 'utf8');
const setsBlock = (s263Src.match(/export const SETS = \[([\s\S]*?)\n\];/) || ['', ''])[1];
const implSets = [];
{
  const re = /\{\s*name:\s*'([^']+)'([\s\S]*?)entries:\s*\[([\s\S]*?)\]\s*\}/g;
  let m;
  while ((m = re.exec(setsBlock))) {
    const entries = [...m[3].matchAll(/structure:\s*'minecraft:([^']+)'/g)].map((x) => x[1]);
    implSets.push({ name: m[1], entries });
  }
}
const impl263 = new Set(implSets.flatMap((s) => s.entries));
const s2WasmSrc = fs.readFileSync(path.join(ROOT, 'app/js/local/vanilla26/structures2-wasm263.js'), 'utf8');
const s2TypeNames = (s2WasmSrc.match(/const TYPE_NAMES = \[([\s\S]*?)\];/) || ['', ''])[1]
  .split(',').map((s) => s.trim().replace(/^['"]|['"]$/g, '')).filter(Boolean);
const implS2 = new Set(s2TypeNames);
const s2SetNames = new Set(['strongholds', 'ancient_cities', 'woodland_mansions', 'trail_ruins',
  'nether_complexes', 'nether_fossils', 'end_cities']);

const inventory = fixtureSets.map((set) => {
  const entries = set.entries.map((e) => ({
    ...e,
    via263: impl263.has(e.structure),
    viaS2: implS2.has(e.structure),
    covered: impl263.has(e.structure) || implS2.has(e.structure),
  }));
  const missing = entries.filter((e) => !e.covered).map((e) => e.structure);
  return {
    name: set.name,
    placement: set.placement,
    entries,
    covered: missing.length === 0,
    missing,
    via: entries.every((e) => e.via263) ? 'structures263' : entries.every((e) => e.viaS2) ? 'structures2'
      : entries.some((e) => e.via263) ? 'structures263+structures2' : 'none',
  };
});
const missingSets = inventory.filter((s) => !s.covered).map((s) => s.name);
const missingEntries = inventory.flatMap((s) => s.missing.map((e) => ({ set: s.name, structure: e })));
const unknownTypes = fixtureTypes.filter((t) => !fixtureEntries.includes(t));
const unknownEntries = fixtureEntries.filter((t) => !fixtureTypes.includes(t));

// ---- live probe -----------------------------------------------------------
const data = readJson(path.join(ROOT, 'app/data/gen263.json'));
const blocks263 = readJson(path.join(ROOT, 'app/data/mc263-blocks.json'));
const biomes263 = readJson(path.join(ROOT, 'app/data/mc263-biomes.json'));
const blocks18 = readJson(path.join(ROOT, 'app/data/blocks.json'));
const biomes18 = readJson(path.join(ROOT, 'app/data/biomes.json'));
globalThis.__MCRS_WASM_BYTES__ = new Uint8Array(fs.readFileSync(path.join(ROOT, 'app/mcrs/pkg/mcjs_core.wasm')));
const { loadMcrs } = await import(url('app/mcrs/loader.js'));
await loadMcrs();
const { createGenerator263Adapter } = await import(url('app/js/local/gen263.js'));
const { isAir263 } = await import(url('app/js/modules/shared.js'));
const tables2 = new Uint8Array(fs.readFileSync(path.join(ROOT, 'app/data/mc263-structures2.bin')));
const biomeIdByName = new Map(biomes263.biomes.map((b) => [b.name, b.id]));

// structures2 overworld random_spread candidates (same rules as structures2.rs)
const { JavaRandom } = await import(url('app/js/util/jrandom.js'));
function potentialChunk(seed, set, cx, cz) {
  const rx = Math.floor(cx / set.spacing), rz = Math.floor(cz / set.spacing);
  const r = new JavaRandom(0);
  r.setSeed(BigInt(rx) * 341873128712n + BigInt(rz) * 132897987541n + BigInt(seed) + BigInt(set.salt));
  const range = set.spacing - set.separation;
  const ox = set.triangular ? (r.nextInt(range) + r.nextInt(range)) >> 1 : r.nextInt(range);
  const oz = set.triangular ? (r.nextInt(range) + r.nextInt(range)) >> 1 : r.nextInt(range);
  return [rx * set.spacing + ox, rz * set.spacing + oz];
}
const S2_SETS = [
  { name: 'ancient_cities', type: 'ancient_city', spacing: 24, separation: 8, salt: 20083232, tag: 'minecraft:has_structure/ancient_city', qy: -7 },
  { name: 'trail_ruins', type: 'trail_ruins', spacing: 34, separation: 8, salt: 83469867, tag: 'minecraft:has_structure/trail_ruins', qy: 12 },
  { name: 'woodland_mansions', type: 'mansion', spacing: 80, separation: 20, salt: 10387319, triangular: true, tag: 'minecraft:has_structure/woodland_mansion', qy: 16 },
];
const S2_SEARCH_RADIUS = 512;
const tagSets = new Map(Object.entries(data.biomeTags || {}).map(([k, v]) => [k, new Set(v.map((b) => String(b).replace(/^minecraft:/, '')))]));

const probe = {};
for (const seed of SEEDS) {
  const adapter = createGenerator263Adapter({
    seed: String(seed), data, blocks263, biomes263, blocks18, biomes18,
  });
  const raw = adapter._raw();
  const counts = {};
  const startsBySet = {};
  for (const set of fixtureSets) startsBySet[set.name] = {};
  let total = 0;
  const t0 = Date.now();
  // structures26 / JS structure context: query the live context for every
  // implemented structure id on every chunk in the square.
  const ids = [...new Set(implSets.flatMap((s) => s.entries))];
  for (let cz = -RADIUS; cz <= RADIUS; cz++) {
    for (let cx = -RADIUS; cx <= RADIUS; cx++) {
      for (const sid of ids) {
        const st = raw.structureCtx.startForChunk('minecraft:' + sid, cx, cz);
        if (!st) continue;
        counts[sid] = (counts[sid] || 0) + 1;
        total++;
        const set = fixtureSets.find((s) => s.entries.some((e) => e.structure === sid));
        if (set) startsBySet[set.name][sid] = (startsBySet[set.name][sid] || 0) + 1;
      }
    }
  }
  // structures2 overworld bridge (same wasm module the generator uses).
  const s2Counts = {};
  let s2Total = 0;
  if (!NO_S2) {
    const { createWasmStructures2_263 } = await import(url('app/js/local/vanilla26/structures2-wasm263.js'));
    const heightCache = new Map();
    const heightChunk = (cx, cz) => {
      const k = cx + ',' + cz;
      let c = heightCache.get(k);
      if (!c) {
        c = raw.generateChunk(cx, cz);
        heightCache.set(k, c);
      }
      return c;
    };
    const biomeAtQuart = (qx, qy, qz) => {
      const name = String(raw.biomeAtQuart(qx, qy, qz) || '').replace(/^minecraft:/, '');
      return biomeIdByName.has(name) ? biomeIdByName.get(name) : -1;
    };
    const bridge = createWasmStructures2_263({
      seed: String(seed), tables: tables2, biomeAtQuart, heightChunk, isAir: isAir263, dim: 0,
    });
    if (bridge.ready) {
      for (const set of S2_SETS) {
        const tag = tagSets.get(set.tag) || new Set();
        const seen = new Set();
        let checked = 0;
        const r0 = Math.floor(-S2_SEARCH_RADIUS / set.spacing);
        const r1 = Math.floor(S2_SEARCH_RADIUS / set.spacing);
        outer: for (let rz = r0; rz <= r1; rz++) {
          for (let rx = r0; rx <= r1; rx++) {
            const [cx, cz] = potentialChunk(seed, set, rx * set.spacing, rz * set.spacing);
            if (Math.abs(cx) > S2_SEARCH_RADIUS || Math.abs(cz) > S2_SEARCH_RADIUS) continue;
            const key = cx + ',' + cz;
            if (seen.has(key)) continue;
            seen.add(key);
            const biome = String(raw.biomeAtQuart(cx * 4 + 2, set.qy, cz * 4 + 2) || '').replace(/^minecraft:/, '');
            if (!tag.has(biome)) continue;
            if (++checked > 8) break outer;
            const starts = bridge.startsForChunk(cx, cz);
            for (const st of starts) {
              const id = String(st.id || '').replace(/^minecraft:/, '');
              if (id !== set.type) continue;
              s2Counts[id] = (s2Counts[id] || 0) + 1;
              s2Total++;
              startsBySet[set.name][id] = (startsBySet[set.name][id] || 0) + 1;
            }
          }
        }
      }
    }
  }
  probe[seed] = {
    ms: Date.now() - t0,
    radiusChunks: RADIUS,
    structures263Starts: total,
    structures263ByType: counts,
    structures2Starts: s2Total,
    structures2ByType: s2Counts,
    startsBySet,
    structuresInfo: raw.structuresInfo,
    structures2Info: raw.structures2Info,
  };
}

const out = {
  root: ROOT,
  fixture: {
    sets: fixtureSets.length,
    types: fixtureTypes.length,
    entries: fixtureEntries.length,
    unknownTypes,
    unknownEntries,
  },
  implemented: {
    structures263Sets: implSets.map((s) => ({ name: s.name, entries: s.entries })),
    structures2Types: s2TypeNames,
    structures2Sets: [...s2SetNames],
  },
  inventory,
  missingSets,
  missingEntries,
  probe,
};

if (JSON_OUT) {
  console.log(JSON.stringify(out, null, 2));
} else {
  console.log(`fixture: ${fixtureSets.length} sets, ${fixtureTypes.length} types, ${fixtureEntries.length} entries`);
  console.log(`structures263 sets: ${implSets.length} (${impl263.size} entries); structures2 types: ${s2TypeNames.length}`);
  console.log(`missing sets: ${missingSets.join(', ') || 'none'}`);
  console.log(`missing entries (${missingEntries.length}): ${missingEntries.map((e) => e.structure).join(', ') || 'none'}`);
  console.log('');
  console.log('set | entries | covered | via | starts per seed');
  for (const s of inventory) {
    const perSeed = SEEDS.map((seed) => {
      const m = probe[seed].startsBySet[s.name] || {};
      const n = Object.values(m).reduce((a, b) => a + b, 0);
      return `${seed}:${n}`;
    }).join(' ');
    console.log(`${s.name} | ${s.entries.length} | ${s.covered ? 'yes' : 'NO'} | ${s.via} | ${perSeed}`);
  }
  console.log('');
  for (const seed of SEEDS) {
    const p = probe[seed];
    console.log(`seed ${seed}: structures263 starts=${p.structures263Starts} ` +
      `[${Object.entries(p.structures263ByType).map(([k, v]) => `${k}=${v}`).join(', ') || 'none'}] ` +
      `structures2 starts=${p.structures2Starts} ` +
      `[${Object.entries(p.structures2ByType).map(([k, v]) => `${k}=${v}`).join(', ') || 'none'}] ` +
      `(${p.ms} ms, radius ${p.radiusChunks} chunks)`);
  }
}
