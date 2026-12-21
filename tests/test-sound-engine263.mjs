// Item-5 client sound engine checks: real 26.3 range/category playback,
// entity follow, local-prediction/server-echo dedupe, real block events,
// world-event mapping, record playback and legacy parity coexistence.
import { readFileSync } from 'node:fs';
import {
  SoundManager, soundTypeOf,
} from '../app/js/audio/sound.js';
import {
  resolveSoundEvent263, soundCategory263, soundRange263, blockSoundEvent263,
  toggleSoundEvent263, redstoneClickEvent263,
} from '../app/js/audio/sound263.js';
import { consumeEffect } from '../app/js/audio/consume-sounds.js';
import { blocksByName, initBlocks } from '../app/js/world/blocks.js';

const root = new URL('../', import.meta.url);
const read = (rel) => readFileSync(new URL(rel, root), 'utf8');
const defs = JSON.parse(read('app/assets/minecraft/sounds.json'));
const readData = (f) => JSON.parse(readDataText('app/data/' + f));
function readDataText(rel) { return readFileSync(new URL(rel, root), 'utf8'); }
initBlocks(readData('blocks.json'), readData('blockCollisionShapes.json'));

let checks = 0, failed = 0;
const ok = (name, cond, got) => {
  checks++;
  if (cond) { console.log('ok   ' + name); return; }
  failed++;
  console.log('FAIL ' + name + (got === undefined ? '' : '  (got ' + JSON.stringify(got) + ')'));
};
const eq = (name, a, b) => ok(name + ' = ' + JSON.stringify(b), a === b, a);

function mkManager() {
  const settings = {
    masterVolume: 1,
    soundVolumes: { music: 1, record: 1, weather: 1, block: 1, hostile: 1, neutral: 1, player: 1, ambient: 1 },
  };
  const entities = new Map();
  const played = [];
  const audio = {
    played,
    listener: null,
    async decode() { return {}; },
    play(buf, opts) {
      const voice = {
        opts, position: opts.pos ? [...opts.pos] : null, stopped: false,
        setVolume() {}, setPitch() {},
        setPosition(p) { this.position = [...p]; },
        stop() { this.stopped = true; if (opts.onEnd) opts.onEnd(); },
      };
      played.push(voice);
      return voice;
    },
    setListener(pos, f, up) { this.listener = { pos, f, up }; },
  };
  const game = {
    settings,
    assets: { readSound: async () => ({}), loadSoundDefinitions: async () => defs },
    world: { getState: () => 0, isLoaded: () => true, getSkyLight: () => 0, getBlockLight: () => 0 },
    player: { x: 0, y: 64, z: 0 },
    renderer: { camPos: [0, 64, 0] },
    entities: { map: entities, get(id) { return entities.get(id); } },
    screens: { current: null },
    inWorld: false, dimension: 0,
    lookVector: () => [0, 0, 1],
    hud: { bars: [], setActionBar(s) { this.bars.push(s); } },
    particles: { itemCrack() {} },
    items: { useAction: () => 'none' },
  };
  const s = Object.create(SoundManager.prototype);
  Object.assign(s, {
    game, audio, defs, buffers: new Map(), playing: new Set(),
    generation: 1, musicTimer: 9999999, music: null,
  });
  return { s, game, audio, played, entities, settings };
}

// ---- 1. Real 26.3 table helpers ----
eq('stone break event resolves', resolveSoundEvent263('block.stone.break'), 'block.stone.break');
eq('legacy random.click resolves to lever click', resolveSoundEvent263('random.click'), 'block.lever.click');
eq('note.bd resolves to basedrum', resolveSoundEvent263('note.bd'), 'block.note_block.basedrum');
eq('stone break range at volume 1 is 16', soundRange263('block.stone.break', 1), 16);
eq('stone break range at volume 4 is 64', soundRange263('block.stone.break', 4), 64);
eq('ui click category is master', soundCategory263('ui.button.click'), 'master');
eq('note block category is record', soundCategory263('block.note_block.harp'), 'record');
eq('zombie hurt category is hostile', soundCategory263('entity.zombie.hurt'), 'hostile');
eq('player hurt category is player', soundCategory263('entity.player.hurt'), 'player');
eq('weather rain category is weather', soundCategory263('weather.rain'), 'weather');
eq('anvil block events are specific', blockSoundEvent263(blocksByName['anvil'], 'break'), 'block.anvil.break');
eq('anvil step is specific', blockSoundEvent263(blocksByName['anvil'], 'step'), 'block.anvil.step');
eq('planks keep wood sound fallback', blockSoundEvent263(blocksByName['planks'], 'break'), 'block.wood.break');
eq('stone break block event', blockSoundEvent263(blocksByName['stone'], 'break'), 'block.stone.break');
eq('door toggle cherry', toggleSoundEvent263('cherry_door', true), 'block.cherry_wood_door.open');
eq('trapdoor toggle iron', toggleSoundEvent263('iron_trapdoor', false), 'block.iron_trapdoor.close');
eq('fence gate toggle', toggleSoundEvent263('fence_gate', true), 'block.fence_gate.open');
eq('pressure plate on stone', redstoneClickEvent263('stone_pressure_plate', true), 'block.stone_pressure_plate.click_on');
eq('button off wood', redstoneClickEvent263('wooden_button', false), 'block.wooden_button.click_off');

// ---- 2. soundTypeOf uses real block-specific events ----
{
  const anvil = soundTypeOf(blocksByName['anvil']);
  const stone = soundTypeOf(blocksByName['stone']);
  const wood = soundTypeOf(blocksByName['planks']);
  eq('soundTypeOf anvil break', anvil[1], 'block.anvil.break');
  eq('soundTypeOf anvil place', anvil[2], 'block.anvil.place');
  eq('soundTypeOf stone break', stone[1], 'block.stone.break');
  eq('soundTypeOf planks break', wood[1], 'block.wood.break');
  eq('soundTypeOf keeps step volume', stone[3], 1);
}

// ---- 3. playSound263: real range, category channel, position ----
{
  const { s, settings, audio } = mkManager();
  const h = await s.playSound263('block.note_block.harp', 1, 2, 3, 3, 1);
  ok('playSound263 returns a handle', !!h);
  const p = audio.played[0].opts;
  eq('volume 3 note block gets real range 48', p.maxDistance, 48);
  ok('positional panner gets world coordinates', JSON.stringify(p.pos) === JSON.stringify([1, 2, 3]), p.pos);
  settings.soundVolumes.record = 0;
  ok('record slider mutes note block', (await s.playSound263('block.note_block.harp', 9, 2, 3, 1, 1)) === null);
  eq('muted call does not reach audio.play', audio.played.length, 1);
  settings.soundVolumes.record = 1;
  settings.soundVolumes.hostile = 0;
  ok('hostile slider mutes zombie hurt', (await s.playSound263('entity.zombie.hurt', 20, 2, 3, 1, 1)) === null);
  settings.soundVolumes.hostile = 1;
  await s.playSound263('entity.zombie.hurt', 21, 2, 3, 1, 1);
  eq('zombie hurt plays on hostile channel at range 16', audio.played[audio.played.length - 1].opts.maxDistance, 16);
  settings.soundVolumes.weather = 0;
  ok('weather slider mutes weather.rain', (await s.playSound263('weather.rain', 1, 1, 1, 1, 1)) === null);
  settings.soundVolumes.weather = 1;
  ok('unknown 26.3 event returns null', (await s.playSound263('entity.no_such_sound.hurt', 0, 0, 0, 1, 1)) === null);
  const global = await s.playSound263('ui.button.click', 0, 0, 0, 0.25, 1, { global: true });
  ok('global sound has no panner', !!global && audio.played[audio.played.length - 1].opts.pos === null);
  const uiCount = audio.played.length;
  const g2 = await s.playSound263('ui.button.click', 0, 0, 0, 0.25, 1, { global: true });
  const g3 = await s.playSound263('ui.button.click', 0, 0, 0, 0.25, 1, { global: true });
  ok('rapid UI clicks are not deduped', !!g2 && !!g3 && audio.played.length === uiCount + 2, audio.played.length - uiCount);
}

// ---- 4. Legacy play path + strict 26.3 delegation ----
{
  const { s, audio } = mkManager();
  const h = await s.play('block.stone.break', 0, 0, 0, 1, 1);
  ok('legacy play still works', !!h);
  eq('legacy play keeps sample attenuation', audio.played[0].opts.maxDistance, 16);
  const g = await s.play('block.stone.break', 5, 0, 0, 1, 1, { strict263: true, maxDistance263: 77, category: 'player' });
  ok('strict263 delegates to the 26.3 path', !!g);
  eq('strict263 uses the server maxDistance', audio.played[1].opts.maxDistance, 77);
  const h2 = await s.play('random.bow', 8, 8, 8, 1, 1, { skipDedupe: true });
  ok('legacy alias still resolves through play', !!h2);
}

// ---- 5. Local prediction + server echo dedupe ----
{
  const { s, audio } = mkManager();
  const a = await s.play('block.stone.place', 4, 64, 4, 1, 0.8);
  ok('first placement prediction plays', !!a);
  const b = await s.playSound263('block.stone.place', 4, 64, 4, 1, 0.8);
  ok('server echo at same block within 70ms is suppressed', b === null);
  eq('only one voice started', audio.played.length, 1);
  const c = await s.playSound263('block.stone.place', 6, 64, 4, 1, 0.8);
  ok('a different block still plays', !!c);
  eq('second voice started at another position', audio.played.length, 2);
  // Expire the dedupe window.
  for (const k of s._recentPlays.keys()) s._recentPlays.set(k, Date.now() - 500);
  const d = await s.playSound263('block.stone.place', 4, 64, 4, 1, 0.8);
  ok('same event after the dedupe window plays again', !!d);
  // Local playAtPlayer uses the player position, so the matching server
  // packet at the same coordinates is suppressed even though the local call
  // is non-positional.
  s.game.player.x = 3; s.game.player.y = 64; s.game.player.z = 7;
  const local = await s.playAtPlayer('entity.player.swim', 1, 1);
  ok('local player sound plays', !!local);
  const echo = await s.playSound263('entity.player.swim', 3, 64, 7, 1, 1);
  ok('server echo of a player sound is deduped', echo === null);
}

// ---- 6. Entity follow updates the voice each tick ----
{
  const { s, entities, audio } = mkManager();
  entities.set(42, { id: 42, x: 10, y: 64, z: 5, height: 2 });
  const h = await s.playSound263('entity.zombie.ambient', 10, 65, 5, 1, 1, { entityId: 42 });
  ok('follow handle stores the entity id', h && h.followEntityId === 42);
  const voice = audio.played[0];
  s.tick();
  ok('tick follows the entity centre', JSON.stringify(voice.position) === JSON.stringify([10, 65, 5]), voice.position);
  entities.get(42).x = 13;
  entities.get(42).z = 9;
  s.tick();
  ok('tick tracks entity movement', JSON.stringify(voice.position) === JSON.stringify([13, 65, 9]), voice.position);
  entities.delete(42);
  s.tick();
  ok('voice stops when the followed entity is gone', voice.stopped === true);
  ok('stopped follow voice leaves the playing set', !s.playing.has(h));
}

// ---- 7. World events, block actions and records use real 26.3 names ----
{
  const { s, game } = mkManager();
  const calls = [];
  s.playSound263 = async (name, x, y, z, vol, pitch, opts) => { calls.push({ name, x, y, z, vol, pitch, opts }); return null; };
  // Real 26.3 LevelEvent ids: 1019 zombie wooden door, 1009 fire extinguish,
  // 1031 anvil land, 1053 spell potion splash.
  s.onWorldEvent({ effectId: 1019, location: { x: 1, y: 2, z: 3 }, data: 0, global: false });
  s.onWorldEvent({ effectId: 1009, location: { x: 1, y: 2, z: 3 }, data: 0, global: false });
  s.onWorldEvent({ effectId: 1031, location: { x: 1, y: 2, z: 3 }, data: 0, global: false });
  s.onWorldEvent({ effectId: 1053, location: { x: 1, y: 2, z: 3 }, data: 0, global: false });
  eq('door world event plays wooden door attack', calls[0]?.name, 'entity.zombie.attack_wooden_door');
  eq('fizz world event plays fire extinguish', calls[1]?.name, 'block.fire.extinguish');
  eq('anvil land world event plays anvil.land', calls[2]?.name, 'block.anvil.land');
  eq('potion break world event plays splash potion break', calls[3]?.name, 'entity.splash_potion.break');

  calls.length = 0;
  const note = blocksByName['noteblock'];
  s.onBlockAction({ blockId: note ? note.id : 25, location: { x: 0, y: 0, z: 0 }, byte1: 1, byte2: 12 });
  s.onBlockAction({ blockId: note ? note.id : 25, location: { x: 0, y: 0, z: 0 }, byte1: 4, byte2: 12 });
  eq('note block byte1 1 plays basedrum', calls[0]?.name, 'block.note_block.basedrum');
  eq('note block byte1 4 plays bass', calls[1]?.name, 'block.note_block.bass');
  calls.length = 0;
  const piston = blocksByName['piston'];
  s.onBlockAction({ blockId: piston ? piston.id : 33, location: { x: 0, y: 0, z: 0 }, byte1: 0, byte2: 0 });
  eq('piston block action plays piston.extend', calls[0]?.name, 'block.piston.extend');

  let rec = null;
  s.playSound263 = async (name, x, y, z, vol, pitch, opts) => { rec = { name, x, y, z, vol, pitch, opts }; return { voice: { stop() {} } }; };
  await s.playRecord(6294, 3, 70, 9);
  eq('jukebox pigstep uses real event', rec?.name, 'music_disc.pigstep');
  eq('jukebox disc category is record', rec?.opts?.category, 'record');
  eq('jukebox disc keeps volume 4', rec?.vol, 4);
  ok('jukebox action bar names the disc', game.hud.bars.some((s) => /pigstep/.test(s)), game.hud.bars);
}

// ---- 8. Entity hurt/death map covers new mobs, babies and slime sizes ----
{
  const { s } = mkManager();
  const calls = [];
  s.playSound263 = async (name, x, y, z, vol, pitch, opts) => { calls.push({ name, opts }); return null; };
  s.playEntityHurt({ kind: 'mob', id: 9, type: 159, x: 0, y: 64, z: 0 });
  s.playEntityDeath({ kind: 'mob', id: 9, type: 159, x: 0, y: 64, z: 0 });
  eq('zombie_villager hurt event', calls[0]?.name, 'entity.zombie_villager.hurt');
  eq('zombie_villager hurt follows entity', calls[0]?.opts?.entityId, 9);
  eq('zombie_villager death event', calls[1]?.name, 'entity.zombie_villager.death');
  calls.length = 0;
  s.playEntityHurt({ kind: 'mob', id: 10, type: 95, child: true, x: 0, y: 64, z: 0 });
  s.playEntityDeath({ kind: 'mob', id: 10, type: 95, child: true, x: 0, y: 64, z: 0 });
  eq('baby wolf hurt event', calls[0]?.name, 'entity.baby_wolf.hurt');
  eq('baby wolf death event', calls[1]?.name, 'entity.baby_wolf.death');
  calls.length = 0;
  s.playEntityHurt({ kind: 'mob', id: 11, type: 55, size: 1, x: 0, y: 64, z: 0 });
  s.playEntityDeath({ kind: 'mob', id: 11, type: 55, size: 1, x: 0, y: 64, z: 0 });
  eq('small slime hurt event', calls[0]?.name, 'entity.slime.hurt_small');
  eq('small slime death event', calls[1]?.name, 'entity.slime.death_small');
  calls.length = 0;
  s.playEntityHurt({ kind: 'mob', id: 12, type: 55, size: 4, x: 0, y: 64, z: 0 });
  eq('big slime hurt event', calls[0]?.name, 'entity.slime.hurt');
  calls.length = 0;
  s.playEntityHurt({ kind: 'mob', id: 13, type: 100, horseType: 3, x: 0, y: 64, z: 0 });
  s.playEntityDeath({ kind: 'mob', id: 13, type: 100, horseType: 3, x: 0, y: 64, z: 0 });
  eq('zombie horse hurt event', calls[0]?.name, 'entity.zombie_horse.hurt');
  eq('zombie horse death event', calls[1]?.name, 'entity.zombie_horse.death');
}

// ---- 9. randomEvent uses real categories; playLoop uses modern category ----
{
  const { s, settings, audio } = mkManager();
  const ev = s.randomEvent(['hostile']);
  ok('randomEvent returns a hostile 26.3 event', !!ev && soundCategory263(ev) === 'hostile', ev);
  const music = s.randomEvent(['music']);
  ok('randomEvent returns a music event', !!music && soundCategory263(music) === 'music', music);
  settings.soundVolumes.record = 0;
  const loop = await s.playLoop('music_disc.cat', 0, 0, 0);
  ok('playLoop resolves record category for its base volume', !!loop && loop.base === 0, loop && loop.base);
  const loop2 = await s.playLoop('entity.minecart.riding', 0, 0, 0);
  ok('playLoop resolves neutral category', !!loop2 && loop2.base > 0, loop2 && loop2.base);
  settings.soundVolumes.record = 1;
  ok('audio loop got the legacy loop radius', audio.played[audio.played.length - 1].opts.maxDistance === 16);
}

// ---- 10. Client wiring and consume sounds ----
{
  const gameSrc = read('app/js/game/game.js');
  ok('on_named_sound_effect forwards category/range/entityId/global',
    /on_named_sound_effect\(p\)\s*\{\s*this\.sound\.play\(p\.soundName,[^\n]*category:\s*p\.category[^\n]*maxDistance263:\s*p\.range[^\n]*entityId:\s*p\.entityId[^\n]*global:\s*p\.global/.test(gameSrc));
  ok('player hurt status no longer plays a local sound', (() => {
    const m = gameSrc.match(/on_entity_status\(p\) \{[\s\S]*?\n  \}/);
    return !!m && !/playAtPlayer\('game\.player\.hurt'/.test(m[0]);
  })());
  let sounds = 0, cracks = 0;
  const fakeGame = {
    items: { useAction: () => 'eat' },
    particles: { itemCrack() { cracks++; } },
    sound: { playAtPlayer() { sounds++; } },
  };
  consumeEffect(fakeGame, { id: 297 }, 5);
  eq('consumeEffect still emits eat particles', cracks, 1);
  eq('consumeEffect no longer duplicates server eat/drink audio', sounds, 0);
}

console.log(`\n${checks} checks, ${failed} failed`);
process.exit(failed ? 1 : 0);
