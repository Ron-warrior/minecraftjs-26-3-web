// Item-3 sound coverage: every 26.3 sound event the other-entity modules and
// the server emit resolves through the client SoundManager to a real asset in
// app/assets/minecraft/sounds, or falls back through MODERN_FALLBACK263 to a
// close vanilla 26.3 event. Legacy keys (random.*, game.*, mob.*) keep working.
import { readFileSync, existsSync } from 'node:fs';
import {
  SoundManager, MODERN_FALLBACK263, fallbackSoundEvent263, modernSound,
} from '../app/js/audio/sound.js';

const root = new URL('../', import.meta.url);
const read = (rel) => readFileSync(new URL(rel, root), 'utf8');
const defs = JSON.parse(read('app/assets/minecraft/sounds.json'));
const defKeys = new Set(Object.keys(defs));
const soundFile = (file) => new URL('app/assets/minecraft/sounds/' + file + '.ogg', root);

let checks = 0, failed = 0;
const ok = (name, cond, got) => {
  checks++;
  if (cond) { console.log('ok   ' + name); return; }
  failed++; console.log('FAIL ' + name + (got === undefined ? '' : '  (got ' + JSON.stringify(got) + ')'));
};
const eq = (name, a, b) => ok(name + ' = ' + JSON.stringify(b), a === b, a);

const sm = (d = defs) => { const s = Object.create(SoundManager.prototype); s.defs = d; s.audio = null; return s; };
const pickOk = (s, name) => {
  const p = s._pick(name);
  return !!p && !!p.file && existsSync(soundFile(p.file)) ? p : null;
};

// ---- 1. Collect every sound event emitted by the item-3 server modules ----
const modules = [
  'app/js/local/vanilla26/boats263.js',
  'app/js/local/vanilla26/minecarts263.js',
  'app/js/local/vanilla26/frames-paintings263.js',
  'app/js/local/vanilla26/fishing263.js',
  'app/js/local/vanilla26/leash263.js',
  'app/js/local/vanilla26/area-cloud263.js',
  'app/js/local/vanilla26/conduit263.js',
  'app/js/local/vanilla26/display263.js',
];
const emitted = new Set();
const EVENT_RE = /'((?:entity|block|item|ui|random|game|mob|ambient|music|weather)\.[a-z0-9_.]+)'/g;
for (const rel of modules) {
  const src = read(rel);
  for (const m of src.matchAll(EVENT_RE)) emitted.add(m[1]);
}
// Fishing bobber sounds are sent by the server.js fishing delegate.
const serverSrc = read('app/js/local/server.js');
for (const m of serverSrc.matchAll(/'((?:entity\.fishing_bobber|block\.conduit|item\.lead|entity\.(?:item_frame|glow_item_frame|painting)\.)[a-z0-9_.]+)'/g)) emitted.add(m[1]);

const real263 = [
  'entity.fishing_bobber.throw', 'entity.fishing_bobber.splash', 'entity.fishing_bobber.retrieve',
  'entity.painting.place', 'entity.painting.break',
  'entity.item_frame.place', 'entity.item_frame.add_item', 'entity.item_frame.rotate_item', 'entity.item_frame.remove_item', 'entity.item_frame.break',
  'entity.glow_item_frame.place', 'entity.glow_item_frame.add_item', 'entity.glow_item_frame.rotate_item', 'entity.glow_item_frame.remove_item', 'entity.glow_item_frame.break',
  'entity.splash_potion.break', 'entity.lingering_potion.throw',
  'entity.boat.paddle_water', 'entity.boat.paddle_land', 'entity.minecart.riding', 'entity.tnt.primed',
  'block.conduit.activate', 'block.conduit.deactivate', 'block.conduit.ambient', 'block.conduit.ambient.short', 'block.conduit.attack.target',
  'item.lead.tied', 'item.lead.untied', 'item.lead.break',
];
for (const n of real263) {
  ok('module set includes real 26.3 event ' + n, emitted.has(n));
  ok('sounds.json defines ' + n, defKeys.has(n));
  const p = pickOk(sm(), n);
  ok('SoundManager picks a real asset for ' + n, !!p, p);
}
// Item 5 migrated the ported modules off legacy spellings; they now emit the
// real boat/minecart events above. Legacy aliases stay covered in section 5.
for (const n of ['random.splash', 'game.tnt.primed']) {
  ok('module set no longer emits legacy key ' + n, !emitted.has(n));
  ok('legacy ' + n + ' maps to a real 26.3 event', !defKeys.has(n) && !!modernSound(n) && defKeys.has(modernSound(n)), modernSound(n));
  const p = pickOk(sm(), n);
  ok('SoundManager picks a real asset for legacy ' + n, !!p, p);
}
eq('random.splash -> entity.splash_potion.break', modernSound('random.splash'), 'entity.splash_potion.break');
eq('game.tnt.primed -> entity.tnt.primed', modernSound('game.tnt.primed'), 'entity.tnt.primed');
ok('26.3 sounds.json has no entity.fishing_bobber.bite (nibble uses splash)',
  !defKeys.has('entity.fishing_bobber.bite') && typeof defs['entity.fishing_bobber.splash'] === 'object');

// ---- 2. Every sound event literal in server.js resolves to a real asset ----
// Item 5 routes server sends through sounds263.js (no raw soundName literals),
// so collect the event literals passed to the helpers and any remaining
// soundName values.
const serverLits = new Set([
  ...[...serverSrc.matchAll(/soundName:\s*'([^']+)'/g)].map((m) => m[1]),
  ...[...serverSrc.matchAll(/'((?:entity|block|item|ui|random|game|mob|ambient|music|weather|enchant)\.[a-z0-9_.]+)'/g)].map((m) => m[1]),
]);
for (const n of ['entity.lightning_bolt.impact', 'entity.arrow.shoot', 'entity.item.pickup', 'entity.generic.drink', 'entity.player.death', 'block.chest.open', 'block.enchantment_table.use', 'item.shield.block', 'weather.rain', 'entity.fishing_bobber.throw'])
  ok('server.js event set has real 26.3 event ' + n, serverLits.has(n));
ok('server.js has no fake ui.button.click event (item 12 removed UI click approximations)', !serverLits.has('ui.button.click'));
for (const n of ['random.splash', 'random.bow', 'random.pop', 'random.drink', 'random.explode', 'game.tnt.primed'])
  ok('server.js event set no longer has legacy key ' + n, !serverLits.has(n));
ok('server.js has no raw named_sound_effect soundName literal', !/soundName:\s*'/.test(serverSrc));
let serverBad = [];
for (const n of serverLits) if (!pickOk(sm(), n)) serverBad.push(n);
ok('every server.js sound event literal picks a real asset (' + serverLits.size + ' keys)', serverBad.length === 0, serverBad);

// ---- 3. Client-side play() literals resolve too ----
const clientFiles = [
  'app/js/game/game.js', 'app/js/game/entities.js', 'app/js/game/interaction.js',
  'app/js/game/other-entities263.js', 'app/js/game/leash-knot.js', 'app/js/audio/consume-sounds.js',
];
const clientLits = new Set();
for (const rel of clientFiles) {
  const src = read(rel);
  for (const m of src.matchAll(/play(?:AtPlayer|Ui|Loop)?\(\s*'([^']+)'/g)) clientLits.add(m[1]);
}
const clientBad = [...clientLits].filter((n) => !pickOk(sm(), n));
ok('every client play literal picks a real asset (' + clientLits.size + ' keys)', clientBad.length === 0, clientBad);
ok('on_named_sound_effect routes through SoundManager.play', /on_named_sound_effect\(p\)\s*\{\s*this\.sound\.play\(p\.soundName/.test(read('app/js/game/game.js')));

// ---- 4. Fallbacks when an event is absent from sounds.json ----
const expectFallback = {
  'entity.fishing_bobber.bite': 'entity.fishing_bobber.splash',
  'item.lead.attach': 'item.lead.tied',
  'item.lead.untie': 'item.lead.untied',
  'item.lead.release': 'item.lead.untied',
  'entity.lead.attach': 'item.lead.tied',
  'entity.lead.tied': 'item.lead.tied',
  'entity.lead.untied': 'item.lead.untied',
  'entity.lead.untie': 'item.lead.untied',
  'entity.lead.break': 'item.lead.break',
  'entity.boat.paddle': 'entity.boat.paddle_water',
  'entity.minecart.rolling': 'entity.minecart.riding',
  'entity.itemframe.add_item': 'entity.item_frame.add_item',
  'block.conduit.attack': 'block.conduit.attack.target',
  'block.conduit.ambient_short': 'block.conduit.ambient.short',
};
for (const [from, to] of Object.entries(expectFallback)) {
  eq('fallback alias ' + from, fallbackSoundEvent263(from), to);
  const s = sm();
  ok('real sounds.json resolves alias ' + from + ' to ' + to + ' asset', !!pickOk(s, from));
  const entriesOf = (srv, n) => JSON.stringify(srv._entriesFor(n));
  ok('alias ' + from + ' uses the same sound list as ' + to, entriesOf(s, from) === entriesOf(s, to), { got: entriesOf(s, from), target: entriesOf(s, to) });
  const filesOf = (srv, n) => { const set = new Set(); for (let i = 0; i < 400; i++) { const p = srv._pick(n); if (p) set.add(p.file); } return [...set].sort().join(','); };
  eq('alias ' + from + ' reaches the same samples as ' + to, filesOf(s, from), filesOf(s, to));
}
// Glow item frame alias: item frame events are the 26.3 shared samples.
eq('glow frame alias -> item frame event', fallbackSoundEvent263('entity.glow_item_frame.place'), 'entity.item_frame.place');
{
  const partial = {};
  for (const k of real263) if (!k.startsWith('entity.glow_item_frame.')) partial[k] = defs[k];
  const s = sm(partial);
  const gp = s._pick('entity.glow_item_frame.place'), ip = s._pick('entity.item_frame.place');
  ok('glow frame falls back to item_frame asset when glow keys are absent', !!gp && !!ip && JSON.stringify(s._entriesFor('entity.glow_item_frame.place')) === JSON.stringify(s._entriesFor('entity.item_frame.place')), { gp, ip });
  ok('item.lead.attach falls back to item.lead.tied entries', !!pickOk(s, 'item.lead.attach') && JSON.stringify(s._entriesFor('item.lead.attach')) === JSON.stringify(s._entriesFor('item.lead.tied')));
}
// Missing everything: no crash, no pick.
ok('unknown event picks nothing', sm({})._pick('entity.fishing_bobber.bite') === null);
ok('unknown event weight is 0', sm({})._weight('entity.fishing_bobber.bite') === 0);
ok('null/empty names do not throw', sm()._pick(null) === null && sm()._pick('') === null && fallbackSoundEvent263('') === null);

// ---- 5. Legacy keys stay working and map to real 26.3 assets ----
const legacy = {
  'random.splash': 'entity.splash_potion.break', 'random.bow': 'entity.skeleton.shoot',
  'game.tnt.primed': 'entity.tnt.primed', 'random.click': 'block.lever.click',
  'random.pop': 'entity.item.pickup', 'random.drink': 'entity.generic.drink',
  'random.break': 'entity.item.break', 'random.glass': 'block.glass.break',
  'random.fizz': 'block.fire.extinguish', 'random.explode': 'entity.generic.explode',
  'random.anvil_land': 'block.anvil.land', 'game.player.swim.splash': 'entity.player.splash',
  'minecart.inside': 'entity.minecart.inside', 'minecart.base': 'entity.minecart.riding',
  'mob.zombie.hurt': 'entity.zombie.hurt', 'step.stone': 'block.stone.step',
  'dig.wood': 'block.wood.break', 'liquid.water': 'block.water.ambient',
  'game.potion.smash': 'entity.splash_potion.break',
};
for (const [oldName, modern] of Object.entries(legacy)) {
  eq('legacy ' + oldName + ' -> ' + modern, modernSound(oldName), modern);
  ok('legacy ' + oldName + ' picks a real asset', !!pickOk(sm(), oldName));
}
for (const k of Object.values(MODERN_FALLBACK263)) ok('fallback target ' + k + ' exists in sounds.json', defKeys.has(k));

console.log(`\n${checks} checks, ${failed} failed`);
process.exit(failed ? 1 : 0);
