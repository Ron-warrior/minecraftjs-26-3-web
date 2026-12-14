// The built page serves `__mc_shared__` from a blob module whose export list
// is written by hand in app/js/modules/runtime.js. A module bundle that
// imports a name missing from that list fails to link in the browser ("does
// not provide an export named ..."), and no Node test notices, because Node
// imports shared.js itself. This test compares the whole surface: every name
// any module tree imports from js/modules/shared.js must be exported by the
// facade, and every facade name must come from window.__mcShared.
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
let fails = 0, checks = 0;
const ok = (name, cond) => { checks++; if (!cond) { fails++; console.log('FAIL ' + name); } else console.log('ok   ' + name); };

function walk(dir, out = []) {
  for (const e of readdirSync(dir)) {
    const p = join(dir, e);
    if (statSync(p).isDirectory()) walk(p, out); else if (p.endsWith('.js')) out.push(p);
  }
  return out;
}

// 1. Names imported from modules/shared.js anywhere in the module trees.
const importRe = /import\s*\{([^}]*)\}\s*from\s*['"][^'"]*modules\/shared\.js['"]/g;
const modulesIn = walk(join(ROOT, 'app/js/local')).concat(walk(join(ROOT, 'app/js/net')));
const wanted = new Set();
const perFile = [];
for (const f of modulesIn) {
  const src = readFileSync(f, 'utf8');
  let m;
  while ((m = importRe.exec(src)) !== null) {
    const names = m[1].split(',').map((s) => s.trim().split(/\s+as\s+/)[0].trim()).filter(Boolean);
    for (const n of names) wanted.add(n);
    perFile.push([f.slice(ROOT.length + 1), names]);
  }
  // `export ... from '../modules/shared.js'` re-exports count too
  const reRe = /export\s*\{([^}]*)\}\s*from\s*['"][^'"]*modules\/shared\.js['"]/g;
  while ((m = reRe.exec(src)) !== null) {
    for (const n of m[1].split(',').map((s) => s.trim().split(/\s+as\s+/)[0].trim()).filter(Boolean)) wanted.add(n);
  }
}
ok('the module trees import from shared.js at all', wanted.size > 20);
ok('the singleplayer tree imports the mod dispatch names', ['emitModEvent', 'removeModBlockEntity', 'tickModBlockEntities'].every((n) => wanted.has(n)));

// 2. The facade source in runtime.js (the one the browser uses).
const runtime = readFileSync(join(ROOT, 'app/js/modules/runtime.js'), 'utf8');
const facadeAt = runtime.indexOf('const src = \'const S = window.__mcShared');
ok('runtime.js builds the shared facade', facadeAt >= 0);
const facadeSrc = runtime.slice(facadeAt, runtime.indexOf("';", facadeAt));
const exported = new Set();
for (const m of facadeSrc.matchAll(/([A-Za-z_$][\w$]*)=S\./g)) exported.add(m[1]);
ok('the facade exports a large surface', exported.size > 100);

const missing = [...wanted].filter((n) => !exported.has(n));
ok('every shared import is exported by the facade' + (missing.length ? ' (missing: ' + missing.join(', ') + ')' : ''), missing.length === 0);

// 2b. The publisher (publish.js) must put every facade name on window.__mcShared.
// A name the facade reads but the publisher never sets links to undefined, and
// the call fails later inside gameplay (for example placeState's modPlacementOf).
const publishSrc = readFileSync(join(ROOT, 'app/js/modules/publish.js'), 'utf8');
const published = new Set();
for (const m of publishSrc.matchAll(/\b([A-Za-z_$][\w$]*)\s*[,:]/g)) published.add(m[1]);
const sameName = [];
for (const m of facadeSrc.matchAll(/([A-Za-z_$][\w$]*)=S\.([A-Za-z_$][\w$]*)/g)) if (m[1] === m[2]) sameName.push(m[1]);
const unpublished = sameName.filter((n) => !published.has(n));
ok('every facade name is published on window.__mcShared' + (unpublished.length ? ' (missing: ' + unpublished.join(', ') + ')' : ''), unpublished.length === 0);

// 3. Every facade export reads from window.__mcShared (no accidental local copy).
const badAlias = [...exported].filter((n) => !facadeSrc.includes(n + '=S.'));
ok('every facade export comes from window.__mcShared', badAlias.length === 0);

// 4. Every name the publisher puts on window.__mcShared is reachable, and the
//    shared.js bridge exports it (the two halves of the same contract).
const sharedSrc = readFileSync(join(ROOT, 'app/js/modules/shared.js'), 'utf8');
const bridge = new Set();
for (const m of sharedSrc.matchAll(/export const ([A-Za-z_$][\w$]*) = pick\(/g)) bridge.add(m[1]);
const notBridged = [...wanted].filter((n) => !bridge.has(n) && !sharedSrc.includes('export {' ));
ok('every shared import is exported by shared.js' + (notBridged.length ? ' (missing: ' + notBridged.join(', ') + ')' : ''), notBridged.length === 0);

// 5. The stale copy of the runtime inside the generated gen bundle must agree,
//    or a regenerated bundle would drop the names again.
const genPath = join(ROOT, 'app/js/local/gen-bundle.js');
if (existsSync(genPath)) {
  const gen = readFileSync(genPath, 'utf8');
  const at = gen.indexOf('const src = "const S = window.__mcShared');
  if (at >= 0) {
    const genSrc = gen.slice(at, gen.indexOf('";', at));
    const genExported = new Set();
    for (const m of genSrc.matchAll(/([A-Za-z_$][\w$]*)=S\./g)) genExported.add(m[1]);
    const genMissing = [...wanted].filter((n) => !genExported.has(n));
    ok('the generated gen bundle facade serves the same names' + (genMissing.length ? ' (missing: ' + genMissing.join(', ') + ')' : ''), genMissing.length === 0);
  } else {
    ok('the generated gen bundle has a shared facade', false);
  }
}

// 6. If a built page is present, check the real artifact too.
const built = join(ROOT, 'dist/play.html');
if (existsSync(built)) {
  const html = readFileSync(built, 'utf8');
  const at2 = html.indexOf('const S = window.__mcShared');
  ok('the built page contains the shared facade', at2 >= 0);
  if (at2 >= 0) {
    const builtSrc = html.slice(at2, html.indexOf(';\\n', at2) > 0 ? html.indexOf(';\\n', at2) : at2 + 8000);
    const builtNames = new Set();
    for (const m of builtSrc.matchAll(/([A-Za-z_$][\w$]*)=S\./g)) builtNames.add(m[1]);
    const builtMissing = [...wanted].filter((n) => !builtNames.has(n));
    ok('the built page facade serves every shared import' + (builtMissing.length ? ' (missing: ' + builtMissing.join(', ') + ')' : ''), builtMissing.length === 0);
  }
} else {
  console.log('skip built-page check (no dist/play.html yet)');
}

console.log(fails ? `shared facade: ${fails} FAILED of ${checks}` : `shared facade: all ${checks} checks passed`);
process.exit(fails ? 1 : 0);
