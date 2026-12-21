// Item-12 follow-up: every added-mob Rust handler is real (no empty stubs)
// and the JS-vs-Rust parity suite covers all 39 added mobs.
// Run: node tests/test-rust-stubs263.mjs
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';

const root = new URL('../', import.meta.url);
const src = fs.readFileSync(new URL('rustcore/src/entity_added_ai.rs', root), 'utf8');

let passed = 0, failed = 0;
const ok = (name, cond, got) => {
  if (cond) { passed++; console.log('ok   ' + name); }
  else { failed++; console.log('FAIL ' + name + (got === undefined ? '' : '  (got ' + JSON.stringify(got) + ')')); }
};

function bodyOf(name) {
  const m = new RegExp(`fn ${name}\\([\\s\\S]*?\\)(?:\\s*->\\s*[^\\{]+)?\\s*\\{`).exec(src);
  if (!m) return '';
  let i = m.index + m[0].length, depth = 1, start = i;
  while (i < src.length && depth > 0) {
    const c = src[i];
    if (c === '{') depth++;
    else if (c === '}') depth--;
    i++;
  }
  return src.slice(start, i - 1).trim();
}

const TS_FUNCS = [
  ['mule_tick', 140], ['skeleton_horse_tick', 148], ['sniffer_tick', 149],
  ['strider_tick', 150], ['tadpole_tick', 152], ['trader_llama_tick', 153],
  ['wandering_trader_tick', 154], ['warden_tick', 155], ['wither_skeleton_tick', 156],
  ['zoglin_tick', 157], ['zombie_nautilus_tick', 158], ['zombie_villager_tick', 159],
];

for (const [fn, type] of TS_FUNCS) {
  const body = bodyOf(fn);
  const compact = body.replace(/\s+/g, '');
  ok(`${fn} (${type}) exists`, body.length > 0, body.length);
  ok(`${fn} (${type}) is not an empty stub`, compact.length > 80 && compact !== '0' && compact !== '', compact.length);
  ok(`${fn} (${type}) updates AI state`, /\b(x\[X_AI_(STATE|TIMER|CD|CD2|ANGER)\]|x\[sl\(|m\[M_)/.test(body), body.slice(0, 80));
}

for (const fn of ['guardian132_tick', 'guardian132_ai_tick']) {
  const body = bodyOf(fn);
  ok(`${fn} (132) exists and is not an empty stub`, body.replace(/\s+/g, '').length > 80, body.length);
}

// Spot checks: the ported handlers use the same real 26.3 events / effects as
// the JS handlers (ai-special263.js / ai-nature263.js / ai-hostile263.js).
const all = TS_FUNCS.map(([f]) => bodyOf(f)).join('\n') + bodyOf('sniffer_seed_biome') + bodyOf('guardian132_tick') + bodyOf('guardian132_ai_tick');
ok('sniffer drops torchflower/pitcher seeds and plays sniff/search/dig/happy',
  /S_SNIFFING/.test(all) && /S_SEARCHING/.test(all) && /S_DIGGING/.test(all) && /S_HAPPY/.test(all) && /6259\.0/.test(all) && /6260\.0/.test(all));
ok('strider applies cold damage directly in handler order', /M_HEALTH\]\s*-=\s*2\.0/.test(bodyOf('strider_tick')));
ok('trader llama spits a real arrow + sound', /EV_FIREARROW/.test(bodyOf('trader_llama_tick')) && /S_SPIT/.test(bodyOf('trader_llama_tick')));
ok('wandering trader spawns two trader llamas with chests and despawns at 48000',
  /spawn_added_impl\(host,\s*153/.test(bodyOf('wandering_trader_tick')) && /F_HASCHEST/.test(bodyOf('wandering_trader_tick')) && /48000\.0/.test(bodyOf('wandering_trader_tick')) && /S_TRADE/.test(bodyOf('wandering_trader_tick')) && /S_DRINK_MILK/.test(bodyOf('wandering_trader_tick')));
ok('warden raises anger, fires sonic boom, digs out and despawns',
  /EX_WARDEN_BOOM/.test(bodyOf('warden_tick')) && /S_DIG\b/.test(bodyOf('warden_tick')) && /EV_REMOVE_MOB|remove_mob/.test(bodyOf('warden_tick')));
ok('tadpole grows into frog 134 with biome variant and cure converts zombie villager',
  /spawn_added_impl\(host,\s*134/.test(bodyOf('tadpole_tick')) && /frog_variant_for_biome/.test(bodyOf('tadpole_tick')) && /spawn_legacy_basic\(host,\s*120/.test(bodyOf('zombie_villager_tick')) && /S_CURE/.test(bodyOf('zombie_villager_tick')));
ok('elder guardian 132 does beam/aura + state machine',
  /EV_GAME_STATE/.test(bodyOf('guardian132_tick')) && /S_ATTACK/.test(bodyOf('guardian132_tick')) && /S_AMBIENT/.test(bodyOf('guardian132_ai_tick')));

// The full added-mob parity suite must pass (all 39 mobs, 0 failed).
const r = spawnSync(process.execPath, [new URL('test-mob-tick-parity263.mjs', import.meta.url).pathname], { encoding: 'utf8' });
const out = (r.stdout || '') + (r.stderr || '');
const m = /mob-tick-parity263: (\d+) passed, (\d+) failed/.exec(out);
ok('parity suite runs to completion', r.status === 0 && !!m, r.status + ' ' + out.slice(-200));
ok('parity suite has 0 failures', !!m && Number(m[2]) === 0, m ? m[0] : 'no summary');
ok('parity suite covers all 39 added mobs + remaining 13', !!m && Number(m[1]) >= 181, m ? m[1] : 0);

console.log(`\nrust-stubs263: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
