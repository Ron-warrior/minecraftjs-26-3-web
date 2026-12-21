// Item-12 part 2: real 26.3 sound loops, ambient block sounds, container
// open/close events, jukebox LevelEvent 1010/1011 and crossbow charge ticks.
// Run: node tests/test-sounds-loops263.mjs
import { readFileSync } from 'node:fs';
import {
  SoundManager,
} from '../app/js/audio/sound.js';
import {
  hasSoundEvent263, resolveSoundEvent263, soundCategory263,
} from '../app/js/audio/sound263.js';
import {
  LOOP_EVENTS263, LOOP_CATEGORY263, CONTAINER_EVENTS263,
  containerSoundKey263, containerOpenCloseEvent263,
  underwaterFadeStep263, underwaterAdditionEvent263,
  biomeLoopStep263, beeLoopParams263, guardianAttackParams263,
  elytraLoopParams263, minecartRollParams263, ridingLoopVolume263,
  ambientBlockSounds263, crossbowChargeDuration263, crossbowChargingSounds263,
  crossbowChargeTick263, crossbowShotPitch263,
} from '../app/js/audio/sound-loops263.js';
import {
  JUKEBOX_SONGS263, jukeboxSongById263, jukeboxSongForItem263,
  isJukeboxDiscItem263,
} from '../app/js/world/jukeboxSongs263.js';
import { initBlocks, blocksByName } from '../app/js/world/blocks.js';

const root = new URL('../', import.meta.url);
const read = (rel) => readFileSync(new URL(rel, root), 'utf8');
const data = (f) => JSON.parse(read('app/data/' + f));
initBlocks(data('blocks.json'), data('blockCollisionShapes.json'));
const defs = JSON.parse(read('app/assets/minecraft/sounds.json'));

let checks = 0, failed = 0;
const ok = (name, cond, got) => {
  checks++;
  if (cond) { console.log('ok   ' + name); return true; }
  failed++;
  console.log('FAIL ' + name + (got === undefined ? '' : '  (got ' + JSON.stringify(got) + ')'));
  return false;
};
const eq = (name, a, b) => ok(name + ' = ' + JSON.stringify(b), a === b, a);
const flush = () => new Promise((r) => setTimeout(r, 0));
const hasDef = (ev) => {
  let n = ev;
  for (let i = 0; i < 4; i++) {
    if (defs[n]?.sounds?.length) return true;
    n = resolveSoundEvent263(n);
    if (!n) return false;
  }
  return false;
};
const real = (ev, cat) => hasSoundEvent263(ev) && resolveSoundEvent263(ev) === ev && hasDef(ev) &&
  (cat === undefined || soundCategory263(ev) === cat);

// ---- 1. loop/container helper constants are real 26.3 events --------------
for (const [k, ev] of Object.entries(LOOP_EVENTS263)) {
  const wantCat = LOOP_CATEGORY263[k];
  ok(`loop event ${k} = ${ev} is real 26.3${wantCat ? ' on ' + wantCat : ''}`, real(ev, wantCat), ev);
}
for (const [name, pair] of Object.entries(CONTAINER_EVENTS263)) {
  for (const dir of ['open', 'close', 'use', 'activate', 'ambient', 'deactivate', 'powerSelect', 'select', 'take']) {
    if (pair[dir]) ok(`container event ${name}.${dir} = ${pair[dir]} is real`, real(pair[dir]), pair[dir]);
  }
}
eq('crafting table opens silently', containerSoundKey263('crafting_table'), null);
eq('furnace opens silently', containerOpenCloseEvent263('furnace', true), null);
eq('chest open event', containerOpenCloseEvent263('chest', true), 'block.chest.open');
eq('chest close event', containerOpenCloseEvent263('trapped_chest', false), 'block.chest.close');
eq('barrel open event', containerOpenCloseEvent263('barrel', true), 'block.barrel.open');
eq('white shulker box maps to shulker box events', containerOpenCloseEvent263('white_shulker_box', false), 'block.shulker_box.close');
eq('weathered copper chest open event', containerOpenCloseEvent263('weathered_copper_chest', true), 'block.copper_chest_weathered.open');
eq('oxidized copper chest close event', containerOpenCloseEvent263('oxidized_copper_chest', false), 'block.copper_chest_oxidized.close');

// ---- 2. underwater fade + addition event rules ----------------------------
{
  eq('underwater fade below zero stops', underwaterFadeStep263(-1, true).stop, true);
  eq('underwater fade increments by 1', underwaterFadeStep263(0, true).fade, 1);
  eq('underwater fade caps at 40', underwaterFadeStep263(40, true).fade, 40);
  eq('out of water fades by -2', underwaterFadeStep263(10, false).fade, 8);
  eq('underwater additions ultra rare', underwaterAdditionEvent263(() => 0.00005), 'ambient.underwater.loop.additions.ultra_rare');
  eq('underwater additions rare', underwaterAdditionEvent263(() => 0.0005), 'ambient.underwater.loop.additions.rare');
  eq('underwater additions normal', underwaterAdditionEvent263(() => 0.005), 'ambient.underwater.loop.additions');
  eq('underwater additions none', underwaterAdditionEvent263(() => 0.5), null);
}
{
  const a = biomeLoopStep263(40, 1); eq('biome loop caps at 40', a.fade, 40); eq('biome loop full volume', a.volume, 1);
  const b = biomeLoopStep263(1, -2); ok('biome loop fade-out stops below 0', b.stop && b.fade < 0, b);
}
{
  const bee = beeLoopParams263(0.5, false);
  ok('adult bee loop audible', bee.audible, bee);
  ok('adult bee pitch inside 0.7..1.1', bee.pitch >= 0.7 && bee.pitch <= 1.1, bee.pitch);
  ok('adult bee volume inside 0..1.2', bee.volume >= 0 && bee.volume <= 1.2, bee.volume);
  eq('still bee is silent', beeLoopParams263(0.005, false).audible, false);
  const baby = beeLoopParams263(0.5, true);
  ok('baby bee pitch inside 1.1..1.6', baby.pitch >= 1.1 && baby.pitch <= 1.6, baby.pitch);
  const g0 = guardianAttackParams263(0, true), g1 = guardianAttackParams263(80, true);
  eq('guardian attack start volume 0', g0.volume, 0);
  eq('guardian attack full volume 1', g1.volume, 1);
  eq('guardian attack full pitch 1.2', Math.round(g1.pitch * 100) / 100, 1.2);
  ok('guardian attack stops without target', guardianAttackParams263(40, false).stop);
  const e0 = elytraLoopParams263(0, 4, true), e20 = elytraLoopParams263(19, 4, true), e40 = elytraLoopParams263(39, 4, true);
  eq('elytra silent before tick 20', e0.volume, 0);
  eq('elytra silent at tick 20', e20.volume, 0);
  eq('elytra full volume at tick 40', e40.volume, 1);
  ok('elytra pitch rises above 0.8 volume', e40.pitch > 1);
  ok('elytra stops after landing', elytraLoopParams263(50, 0, false).stop);
  const m = minecartRollParams263(0.5, false, 0.5);
  ok('minecart roll volume and pitch', m.volume > 0 && m.pitch > 0.5, m);
  eq('still minecart silent', minecartRollParams263(0, false, 0).volume, 0);
  eq('off-rail minecart silent', minecartRollParams263(0.5, true, 0).volume, 0);
  eq('riding sound volume 0 when underwater state differs', ridingLoopVolume263(0.5, true, false), 0);
  ok('riding sound volume rises with speed', ridingLoopVolume263(0.5, false, false, 0, 0.75) > 0);
}

// ---- 3. ambient block sound rules -----------------------------------------
{
  eq('flowing water ambient fires at 1/64', ambientBlockSounds263('water', { level: 1 }, () => 0)[0]?.event, 'block.water.ambient');
  eq('source water has no ambient', ambientBlockSounds263('water', { level: 0 }, () => 0).length, 0);
  eq('falling water has no ambient', ambientBlockSounds263('water', { level: 8 }, () => 0).length, 0);
  eq('fire ambient event', ambientBlockSounds263('fire', {}, () => 0)[0]?.event, 'block.fire.ambient');
  eq('portal ambient event', ambientBlockSounds263('portal', {}, () => 0)[0]?.event, 'block.portal.ambient');
  eq('lit campfire crackle', ambientBlockSounds263('campfire', { lit: true }, () => 0)[0]?.event, 'block.campfire.crackle');
  eq('unlit campfire silent', ambientBlockSounds263('campfire', { lit: false }, () => 0).length, 0);
  eq('bubble column rising event', ambientBlockSounds263('bubble_column', { drag: 'false' }, () => 0)[0]?.event, 'block.bubble_column.upwards_ambient');
  eq('bubble column dragging event', ambientBlockSounds263('bubble_column', { drag: 'true' }, () => 0)[0]?.event, 'block.bubble_column.whirlpool_ambient');
  eq('lava ambient only with air above', ambientBlockSounds263('lava', {}, () => 0, { airAbove: true })[0]?.event, 'block.lava.pop');
  eq('sealed lava has no ambient', ambientBlockSounds263('lava', {}, () => 0, { airAbove: false }).length, 0);
  eq('candle ambient event', ambientBlockSounds263('candle', { lit: true }, () => 0)[0]?.event, 'block.candle.ambient');
}

// ---- 4. SoundManager loop manager wiring ----------------------------------
function mkSM() {
  const calls = [], loops = [], handles = [];
  const player = { x: 0.5, y: 64, z: 0.5, eyeHeight: 1.62, vx: 0, vy: 0, vz: 0 };
  const cells = new Map();
  let biome = null;
  const sm = Object.create(SoundManager.prototype);
  sm.game = {
    inWorld: true, settings: { renderDistance: 8 },
    player,
    world: {
      getState(x, y, z) { return cells.get(x + ',' + y + ',' + z) ?? 0; },
      isLoaded() { return true; },
      getSkyLight() { return 0; }, getBlockLight() { return 0; },
      getBiomeInfo() { return biome ? { effects: biome } : null; },
    },
    entities: { map: new Map(), get(id) { return this.map.get(id); } },
    hud: { bars: [], setActionBar(s) { this.bars.push(s); } },
  };
  sm._loops = new Map(); sm._wasUnderwater = false; sm._uwFade = -1; sm._uwLoop = null; sm._uwLoopPending = false;
  sm._biomeLoop = null; sm._biomeLoopPending = false; sm._biomeLoopEvent = null; sm._biomeLoopFade = -1;
  sm._elytraLoop = null; sm._elytraLoopPending = false; sm._elytraTime = 0;
  sm.playLoop = (name, x, y, z, opts = {}) => {
    const h = {
      name, opts, vol: 0, pitch: 1, stopped: false,
      setVolume(v) { this.vol = v; }, setPitch(v) { this.pitch = v; }, setPosition(p) { this.pos = [...p]; },
      stop() { this.stopped = true; },
    };
    loops.push(h); handles.push(h);
    return Promise.resolve(h);
  };
  sm.playSound263 = (name, x, y, z, vol, pitch, opts) => {
    calls.push({ name, x, y, z, vol, pitch, opts });
    return Promise.resolve({ name, voice: { stop() { this.stopped = true; } } });
  };
  return { sm, player, cells, calls, loops, setBiome(b) { biome = b; } };
}
{
  const { sm, player, cells, calls, loops } = mkSM();
  const water = blocksByName['water'] || blocksByName['flowing_water'];
  cells.set('0,65,0', (water.id << 4) | 1);
  sm._underwaterTick(); await flush();
  eq('underwater loop starts when the eye is in water', loops[0]?.name, 'ambient.underwater.loop');
  ok('underwater loop volume ramps', loops[0].vol === 1 || loops[0].vol > 0, loops[0].vol);
  // run to full fade
  for (let i = 0; i < 45; i++) sm._underwaterTick();
  eq('underwater loop volume reaches 1 at fade 40', loops[0].vol, 1);
  cells.clear();
  for (let i = 0; i < 25; i++) sm._underwaterTick();
  ok('underwater loop stops after leaving water', loops[0].stopped, loops[0]);
  // addition event via Math.random replacement
  const oldR = Math.random; Math.random = () => 0.005;
  try { cells.set('0,65,0', water.id << 4); sm._underwaterTick(); } finally { Math.random = oldR; }
  ok('underwater addition event plays while submerged', calls.some((c) => c.name === 'ambient.underwater.loop.additions'), calls.map((c) => c.name));
  ok('underwater events are real 26.3', real('ambient.underwater.loop', 'ambient') && real('ambient.underwater.loop.additions', 'ambient'));
}
{
  const { sm, setBiome, loops, calls } = mkSM();
  setBiome({ ambient_sound: 'minecraft:ambient.crimson_forest.loop', mood_sound: { sound: 'minecraft:ambient.cave', tick_delay: 1, block_search_extent: 4 } });
  sm._biomeAmbientTick(); await flush();
  eq('biome ambient loop starts from the 26.3 biome effects', loops.at(-1)?.name, 'ambient.crimson_forest.loop');
  eq('biome ambient loop event is real', real('ambient.crimson_forest.loop', 'ambient'), true);
  for (let i = 0; i < 45; i++) sm._biomeAmbientTick();
  eq('biome loop volume ramps to 1', loops.at(-1).vol, 1);
  setBiome(null);
  for (let i = 0; i < 25; i++) sm._biomeAmbientTick();
  ok('biome loop stops when the biome effect is gone', loops.at(-1).stopped, loops.at(-1));
  setBiome(null);
  ok('cave mood event is real 26.3', real('ambient.cave', 'ambient'));
}
{
  const { sm, player, loops } = mkSM();
  const bee = { id: 7, type: 140, name263: 'minecraft:bee', x: 3, y: 65, z: 3, vx: 0.5, vz: 0 };
  const guard = { id: 8, type: 68, name263: 'minecraft:guardian', x: 4, y: 65, z: 4, attackTarget: 1, attackTime: 80 };
  const cart = { id: 9, name263: 'minecraft:minecart', x: 5, y: 64, z: 5, vx: 0.5, vz: 0, onRail: true };
  sm.game.entities.map.set(7, bee); sm.game.entities.map.set(8, guard); sm.game.entities.map.set(9, cart);
  player.gliding = true; player.vx = 1; player.vz = 1;
  sm._entityLoopsTick(); await flush();
  const names = loops.map((h) => h.name);
  ok('bee loop uses entity.bee.loop', names.includes('entity.bee.loop'), names);
  ok('guardian attack loop uses entity.guardian.attack', names.includes('entity.guardian.attack'), names);
  ok('minecart loop uses entity.minecart.riding', names.includes('entity.minecart.riding'), names);
  ok('elytra loop uses item.elytra.flying', names.includes('item.elytra.flying'), names);
  sm.game.entities.map.clear(); player.gliding = false;
  for (let i = 0; i < 25; i++) sm._entityLoopsTick();
  ok('entity loops stop when the entities are gone', loops.every((h) => h.stopped), loops.map((h) => [h.name, h.stopped]));
}
{
  const { sm, calls } = mkSM();
  const fire = blocksByName['fire'];
  sm.game.world.getState = () => (fire.id << 4);
  const oldR = Math.random; Math.random = () => 0;
  try { sm._ambientBlocksTick(); } finally { Math.random = oldR; }
  ok('client ambient block tick plays block.fire.ambient', calls.some((c) => c.name === 'block.fire.ambient'), calls.map((c) => c.name));
  ok('ambient block event is real on block channel', real('block.fire.ambient', 'block'));
}

// ---- 5. jukebox registry + world events 1010/1011 -------------------------
{
  eq('jukebox song registry count', JUKEBOX_SONGS263.length, 22);
  for (const s of JUKEBOX_SONGS263) {
    ok(`jukebox song ${s.id} ${s.key} uses real record event`, real(s.sound, 'record'), s.sound);
    eq(`jukebox song ${s.key} lookup by id`, jukeboxSongById263(s.id)?.key, s.key);
    ok(`jukebox comparator output ${s.comparatorOutput} is 1..15`, s.comparatorOutput >= 1 && s.comparatorOutput <= 15, s.comparatorOutput);
  }
  eq('legacy disc 2256 maps to song 13', jukeboxSongForItem263(2256)?.key, '13');
  eq('legacy disc 2267 maps to wait', jukeboxSongForItem263(2267)?.key, 'wait');
  eq('26.3 disc 6294 maps to pigstep', jukeboxSongForItem263(6294)?.key, 'pigstep');
  eq('non-disc has no jukebox song', jukeboxSongForItem263(1), null);
  ok('jukebox disc item test', isJukeboxDiscItem263(6296) && isJukeboxDiscItem263(2257) && !isJukeboxDiscItem263(261));
  const { sm, calls } = mkSM();
  const oldHandle = { voice: { stopped: false, stop() { this.stopped = true; } } };
  sm.playSound263 = (name, x, y, z, vol, pitch, opts) => {
    calls.push({ name, x, y, z, vol, pitch, opts });
    return Promise.resolve(oldHandle);
  };
  await sm.playJukeboxSong(14, 1, 2, 3);
  eq('world event 1010 plays the real music_disc event', calls.at(-1)?.name, 'music_disc.pigstep');
  eq('jukebox plays on record channel at volume 4', calls.at(-1)?.opts?.category + '/' + calls.at(-1)?.vol, 'record/4');
  ok('jukebox now-playing bar names the song', /pigstep/.test(sm.game.hud.bars.at(-1) || ''), sm.game.hud.bars);
  sm.onWorldEvent({ effectId: 1010, location: { x: 1, y: 2, z: 3 }, data: 5 });
  await flush();
  eq('world event 1010 data 5 plays music_disc.cat', calls.at(-1)?.name, 'music_disc.cat');
  sm.onWorldEvent({ effectId: 1011, location: { x: 1, y: 2, z: 3 }, data: 0 });
  ok('world event 1011 stops the jukebox voice', oldHandle.voice.stopped === true && sm.record === null);
  sm.onWorldEvent({ effectId: 1009, location: { x: 1, y: 2, z: 3 }, data: 0 });
  eq('world event 1009 plays block.fire.extinguish', calls.at(-1)?.name, 'block.fire.extinguish');
  sm.onWorldEvent({ effectId: 3008, location: { x: 1, y: 2, z: 3 }, data: 0 });
  eq('world event 3008 brush complete plays a real brush event', calls.at(-1)?.name, 'item.brush.brushing.generic');
}

// ---- 6. crossbow real 26.3 charge timeline --------------------------------
{
  eq('crossbow charge duration default 25 ticks', crossbowChargeDuration263(0), 25);
  eq('crossbow quick charge I 20 ticks', crossbowChargeDuration263(1), 20);
  eq('crossbow quick charge II 15 ticks', crossbowChargeDuration263(2), 15);
  eq('crossbow quick charge III 10 ticks', crossbowChargeDuration263(3), 10);
  const quick = crossbowChargingSounds263(2);
  ok('quick charge II uses quick_charge_2 start and loading_end end',
    quick.start === 'item.crossbow.quick_charge_2' && quick.end === 'item.crossbow.loading_end' && quick.mid === null, quick);
  ok('crossbow quick charge sound events are real 26.3',
    real(quick.start, 'player') && real(quick.end, 'player'));
  const st = { startPlayed: false, midPlayed: false, endPlayed: false, charged: false };
  eq('no sound before 20 %', crossbowChargeTick263(st, 4, 0).events.length, 0);
  eq('start sound at tick 5 (20 %)', crossbowChargeTick263(st, 5, 0).events[0]?.event, 'item.crossbow.loading_start');
  eq('no middle sound at tick 12', crossbowChargeTick263(st, 12, 0).events.length, 0);
  eq('middle sound at tick 13 (50 %)', crossbowChargeTick263(st, 13, 0).events[0]?.event, 'item.crossbow.loading_middle');
  eq('end sound at tick 25 and charged', crossbowChargeTick263(st, 25, 0).events[0]?.event, 'item.crossbow.loading_end');
  eq('crossbow state reports charged', st.charged, true);
  const stq = { startPlayed: false, midPlayed: false, endPlayed: false, charged: false };
  eq('quick charge I starts at tick 4 (20 % of 20)', crossbowChargeTick263(stq, 4, 1).events[0]?.event, 'item.crossbow.quick_charge_1');
  eq('quick charge I skips middle sound', crossbowChargeTick263(stq, 15, 1).events.length, 0);
  eq('quick charge I ends at tick 20', crossbowChargeTick263(stq, 20, 1).events[0]?.event, 'item.crossbow.loading_end');
  eq('first crossbow shot pitch is 1', crossbowShotPitch263(0), 1);
  ok('later crossbow shots use the random pitch rule', crossbowShotPitch263(1, () => 0.5) > 0.9 && crossbowShotPitch263(2, () => 0.5) < 1.2);
}

// ---- 7. wiring guards: no soft fake events remain -------------------------
{
  const serverSrc = read('app/js/local/server.js');
  const contSrc = read('app/js/gui/screens/containers.js');
  const gameSrc = read('app/js/game/game.js');
  ok('server sends no world_event 1005', !/effectId:\s*1005/.test(serverSrc));
  ok('server jukebox sends LevelEvent 1010', /effectId:\s*1010/.test(serverSrc));
  ok('server jukebox stop sends LevelEvent 1011', /effectId:\s*1011/.test(serverSrc));
  ok('server has no soft open_window ui.button.click', !/open_window[\s\S]{0,160}ui\.button\.click/.test(serverSrc));
  ok('server close window has no soft ui.button.click', !/onCloseWindow\([\s\S]{0,5000}ui\.button\.click/.test(serverSrc));
  ok('server craft take has no fake item pickup', !/onCraftTake\([\s\S]{0,400}entity\.item\.pickup/.test(serverSrc));
  ok('inventory/creative screens do not play fake ui.button.click', !/'ui\.button\.click'/.test(contSrc));
  ok('game.openInventory has no fake ui.button.click', !/openInventory\(\)[\s\S]{0,600}ui\.button\.click/.test(gameSrc));
  ok('server crossbow uses crossbowChargeTick263', /crossbowChargeTick263\(/.test(serverSrc));
  ok('server beacon plays activate/ambient/deactivate', /block\.beacon\.activate/.test(serverSrc) && /block\.beacon\.ambient/.test(serverSrc) && /block\.beacon\.deactivate/.test(serverSrc));
  const soundSrc = read('app/js/audio/sound.js');
  ok('sound tick calls the loop manager', /this\._loopsTick\(\)/.test(soundSrc));
  ok('sound loop manager covers underwater/biome/entities/ambient blocks',
    /_underwaterTick\(\)/.test(soundSrc) && /_biomeAmbientTick\(\)/.test(soundSrc) &&
    /_entityLoopsTick\(\)/.test(soundSrc) && /_ambientBlocksTick\(\)/.test(soundSrc));
  ok('sound world events use 26.3 jukebox cases 1010/1011', /case 1010: this\.playJukeboxSong/.test(soundSrc) && /case 1011: this\.stopJukeboxSong/.test(soundSrc));
}

console.log(`\nsounds-loops263: ${checks} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
