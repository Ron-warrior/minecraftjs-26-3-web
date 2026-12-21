import {sampleAttenuation} from './sample-attenuation.js';
import {soundGain} from './sound-gain.js';
// Sound engine: vanilla sounds.json (+ resource packs), played through the platform audio interface.
import { blocks } from '../world/blocks.js';
import { platform } from '../platform/platform.js';
import { resolveSoundEvent263, soundCategory263, soundRange263, blockSoundEvent263 } from './sound263.js';
import { entitySound263, LEGACY_MOB_SOUND_ENTITY263 } from './entity-sounds263.js';
import {
  LOOP_EVENTS263, biomeAmbient263, underwaterFadeStep263, underwaterAdditionEvent263,
  biomeLoopStep263, beeLoopParams263, guardianAttackParams263, elytraLoopParams263,
  minecartRollParams263, ridingLoopVolume263, ambientBlockSounds263, AMBIENT_BLOCK_NAMES263,
} from './sound-loops263.js';
import { jukeboxSongById263, jukeboxSongForItem263 } from '../world/jukeboxSongs263.js';

// Mining hits use Neutral through 1.14.4 (Blocks from 1.15.2).
export const MINING_HIT_CATEGORY = 'neutral';

// Block.SoundType equivalents: [stepName, breakName, placeName, volume, pitch]
// (modern block.* events; 1.8 clients used step./dig. — see LEGACY_SOUND)
const SOUND_TYPES = {
  stone: ['block.stone.step', 'block.stone.break', 'block.stone.place', 1, 1],
  wood: ['block.wood.step', 'block.wood.break', 'block.wood.place', 1, 1],
  gravel: ['block.gravel.step', 'block.gravel.break', 'block.gravel.place', 1, 1],
  grass: ['block.grass.step', 'block.grass.break', 'block.grass.place', 1, 1],
  metal: ['block.stone.step', 'block.metal.break', 'block.metal.place', 1, 1.5],
  glass: ['block.stone.step', 'block.glass.break', 'block.glass.place', 1, 1],
  cloth: ['block.wool.step', 'block.wool.break', 'block.wool.place', 1, 1],
  sand: ['block.sand.step', 'block.sand.break', 'block.sand.place', 1, 1],
  snow: ['block.snow.step', 'block.snow.break', 'block.snow.place', 1, 1],
  ladder: ['block.ladder.step', 'block.wood.break', 'block.wood.place', 1, 1],
  anvil: ['block.stone.step', 'block.stone.break', 'block.anvil.place', 0.3, 1],
  slime: ['entity.slime.squish_small', 'entity.slime.squish', 'entity.slime.squish', 1, 1],
};

function soundTypeOf(b) {
  if (!b) return SOUND_TYPES.stone;
  const snd = b.sound;
  let baseArr = null, vol = 1, pitch = 1;
  // Expanded 26.3 rows carry their vanilla SoundType events directly.
  if (Array.isArray(snd) && snd.length >= 3) {
    baseArr = snd;
    vol = Number.isFinite(snd[3]) ? snd[3] : 1;
    pitch = Number.isFinite(snd[4]) ? snd[4] : 1;
  } else if (snd && typeof snd === 'object' && snd.step && snd.break && snd.place) {
    vol = Number.isFinite(snd.volume) ? snd.volume : 1;
    pitch = Number.isFinite(snd.pitch) ? snd.pitch : 1;
    baseArr = [snd.step, snd.break, snd.place, vol, pitch];
  } else {
    const n = b.name;
    if (snd && typeof snd.type === 'string' && SOUND_TYPES[snd.type]) baseArr = SOUND_TYPES[snd.type];
    else if (n === 'slime') baseArr = SOUND_TYPES.slime;
    else if (n === 'anvil') baseArr = SOUND_TYPES.anvil;
    else if (n === 'ladder') baseArr = SOUND_TYPES.ladder;
    else if (/glass|^ice$|packed_ice|frosted_ice|glowstone|beacon|sea_lantern|redstone_lamp|portal/.test(n)) baseArr = SOUND_TYPES.glass;
    else if (/wool|carpet|cactus|cake/.test(n)) baseArr = SOUND_TYPES.cloth;
    else if (/^sand$|soul_sand|concrete_powder/.test(n)) baseArr = SOUND_TYPES.sand;
    else if (/snow/.test(n)) baseArr = SOUND_TYPES.snow;
    else if (/gravel|^dirt$|farmland|^clay$/.test(n)) baseArr = SOUND_TYPES.gravel;
    else if (/^grass$|mycelium|leaves|sapling|tallgrass|deadbush|flower|vine|reeds|waterlily|hay_block|^tnt$|sponge|double_plant|wheat|carrots|potatoes|beetroots|nether_wart|stem|mushroom$|cocoa|redstone_wire|tripwire$|chorus/.test(n)) baseArr = SOUND_TYPES.grass;
    else if (/iron|gold_block|diamond_block|emerald_block|lapis_block|redstone_block|rail|hopper|cauldron|piston/.test(n) && !/ore$/.test(n)) baseArr = SOUND_TYPES.metal;
    else if (b.material === 'wood' || /pumpkin|melon_block|bookshelf|chest|crafting|jukebox|noteblock|sign|_door|fence|trapdoor|log|planks|end_rod/.test(n)) baseArr = SOUND_TYPES.wood;
    else if (b.material === 'plant' || b.material === 'leaves') baseArr = SOUND_TYPES.grass;
    else if (b.material === 'dirt') baseArr = SOUND_TYPES.gravel;
    else if (b.material === 'wool') baseArr = SOUND_TYPES.cloth;
    else baseArr = SOUND_TYPES.stone;
    vol = Number.isFinite(baseArr[3]) ? baseArr[3] : 1;
    pitch = Number.isFinite(baseArr[4]) ? baseArr[4] : 1;
  }
  // Per-block 26.3 events win over the generic material events when they exist.
  const pick = (kind, fallback) => blockSoundEvent263(b, kind) || resolveSoundEvent263(fallback) || fallback;
  return [pick('step', baseArr[0]), pick('break', baseArr[1]), pick('place', baseArr[2]), vol, pitch];
}

const MOB_SOUNDS = {
  50: ['entity.creeper.primed', 'entity.creeper.death'], 51: ['entity.skeleton.hurt', 'entity.skeleton.death'], 52: ['entity.spider.ambient', 'entity.spider.death'],
  54: ['entity.zombie.hurt', 'entity.zombie.death'], 55: ['entity.slime.squish_small', 'entity.slime.squish_small'], 56: ['entity.ghast.hurt', 'entity.ghast.death'],
  57: ['entity.zombified_piglin.hurt', 'entity.zombified_piglin.death'], 58: ['entity.enderman.hurt', 'entity.enderman.death'], 59: ['entity.spider.ambient', 'entity.spider.death'],
  60: ['entity.silverfish.hurt', 'entity.silverfish.death'], 61: ['entity.blaze.hurt', 'entity.blaze.death'], 62: ['entity.magma_cube.squish_small', 'entity.magma_cube.squish_small'],
  64: ['entity.wither.hurt', 'entity.wither.death'], 65: ['entity.bat.hurt', 'entity.bat.death'], 66: ['entity.witch.hurt', 'entity.witch.death'],
  67: ['entity.endermite.hurt', 'entity.endermite.death'], 68: ['entity.guardian.hurt', 'entity.guardian.death'], 90: ['entity.pig.ambient', 'entity.pig.death'],
  91: ['entity.sheep.ambient', 'entity.sheep.ambient'], 92: ['entity.cow.hurt', 'entity.cow.hurt'], 93: ['entity.chicken.hurt', 'entity.chicken.hurt'],
  94: ['entity.squid.ambient', 'entity.squid.death'], 95: ['entity.wolf.hurt', 'entity.wolf.death'], 96: ['entity.cow.hurt', 'entity.cow.hurt'], 98: ['entity.cat.hurt', 'entity.cat.hurt'],
  99: ['entity.iron_golem.hurt', 'entity.iron_golem.death'], 100: ['entity.horse.hurt', 'entity.horse.death'], 101: ['entity.rabbit.hurt', 'entity.rabbit.death'],
  102: ['entity.turtle.hurt', 'entity.turtle.death'], 103: ['entity.drowned.hurt', 'entity.drowned.death'],
  104: ['entity.phantom.hurt', 'entity.phantom.death'], 105: ['entity.cod.hurt', 'entity.cod.death'],
  106: ['entity.salmon.hurt', 'entity.salmon.death'], 107: ['entity.puffer_fish.hurt', 'entity.puffer_fish.death'],
  108: ['entity.tropical_fish.hurt', 'entity.tropical_fish.death'], 109: ['entity.dolphin.hurt', 'entity.dolphin.death'],
  110: ['entity.husk.hurt', 'entity.husk.death'], 111: ['entity.stray.hurt', 'entity.stray.death'],
  112: ['entity.polar_bear.hurt', 'entity.polar_bear.death'],
  113: ['entity.vindicator.hurt', 'entity.vindicator.death'], 114: ['entity.evoker.hurt', 'entity.evoker.death'],
  115: ['entity.vex.hurt', 'entity.vex.death'], 116: ['entity.llama.hurt', 'entity.llama.death'],
  117: ['entity.parrot.hurt', 'entity.parrot.death'],
  120: ['entity.villager.hurt', 'entity.villager.death'],
  53: ['entity.zombie.hurt', 'entity.zombie.death'],
  69: ['entity.shulker.hurt', 'entity.shulker.death'],
  118: ['entity.zombie_horse.hurt', 'entity.zombie_horse.death'],
  119: ['entity.donkey.hurt', 'entity.donkey.death'],
};

// 1.8 event name -> 26.3 sounds.json event (all targets verified in-jar).
// Single choke point: _pick/_weight normalize through here, so client
// callers, level events and server named_sound_effect packets all resolve.
const LEGACY_SOUND = {
  'step.stone': 'block.stone.step', 'step.wood': 'block.wood.step', 'step.grass': 'block.grass.step',
  'step.gravel': 'block.gravel.step', 'step.sand': 'block.sand.step', 'step.snow': 'block.snow.step',
  'step.cloth': 'block.wool.step', 'step.ladder': 'block.ladder.step',
  'dig.stone': 'block.stone.break', 'dig.wood': 'block.wood.break', 'dig.grass': 'block.grass.break',
  'dig.gravel': 'block.gravel.break', 'dig.sand': 'block.sand.break', 'dig.snow': 'block.snow.break',
  'dig.cloth': 'block.wool.break', 'dig.glass': 'block.glass.break',
  'random.anvil_land': 'block.anvil.land', 'random.anvil_break': 'block.anvil.break', 'random.anvil_use': 'block.anvil.use',
  'random.click': 'block.lever.click', 'random.bow': 'entity.skeleton.shoot',
  'random.door_open': 'block.wooden_door.open', 'random.door_close': 'block.wooden_door.close',
  'random.fizz': 'block.fire.extinguish', 'random.explode': 'entity.generic.explode',
  'random.eat': 'entity.generic.eat', 'random.drink': 'entity.generic.drink',
  'random.break': 'entity.item.break', 'random.pop': 'entity.item.pickup',
  'random.glass': 'block.glass.break', 'random.splash': 'entity.splash_potion.break',
  'random.successful_hit': 'entity.player.attack.knockback', 'random.breath': 'entity.player.breath',
  'liquid.splash': 'entity.generic.splash', 'liquid.swim': 'entity.generic.swim',
  'liquid.water': 'block.water.ambient', 'liquid.lava': 'block.lava.ambient', 'liquid.lavapop': 'block.lava.pop',
  'tile.piston.out': 'block.piston.extend', 'tile.piston.in': 'block.piston.contract',
  'ambient.weather.rain': 'weather.rain', 'ambient.weather.thunder': 'entity.lightning_bolt.thunder',
  'ambient.cave.cave': 'ambient.cave',
  'portal.trigger': 'block.portal.trigger', 'portal.travel': 'block.portal.travel', 'portal.ambient': 'block.portal.ambient',
  'game.player.hurt': 'entity.player.hurt', 'game.player.die': 'entity.player.death',
  'game.player.hurt.fall.big': 'entity.player.big_fall', 'game.player.hurt.fall.small': 'entity.player.small_fall',
  'game.player.swim': 'entity.player.swim', 'game.player.swim.splash': 'entity.player.splash',
  'game.hostile.hurt': 'entity.generic.hurt', 'game.hostile.die': 'entity.generic.death',
  'game.neutral.hurt': 'entity.generic.hurt', 'game.neutral.die': 'entity.generic.death',
  'game.tnt.primed': 'entity.tnt.primed',
  'gui.button.press': 'ui.button.click',
  'minecart.base': 'entity.minecart.riding', 'minecart.inside': 'entity.minecart.inside',
  'mob.creeper.say': 'entity.creeper.primed', 'mob.creeper.death': 'entity.creeper.death',
  'mob.skeleton.hurt': 'entity.skeleton.hurt', 'mob.skeleton.death': 'entity.skeleton.death',
  'mob.spider.say': 'entity.spider.ambient', 'mob.spider.death': 'entity.spider.death',
  'mob.zombie.hurt': 'entity.zombie.hurt', 'mob.zombie.death': 'entity.zombie.death',
  'mob.zombie.wood': 'entity.zombie.attack_wooden_door', 'mob.zombie.metal': 'entity.zombie.attack_iron_door',
  'mob.zombie.woodbreak': 'entity.zombie.break_wooden_door', 'mob.zombie.infect': 'entity.zombie.infect',
  'mob.zombie.unfect': 'entity.zombie_villager.converted',
  'mob.slime.small': 'entity.slime.squish_small', 'mob.slime.big': 'entity.slime.squish',
  'mob.ghast.scream': 'entity.ghast.hurt', 'mob.ghast.death': 'entity.ghast.death',
  'mob.ghast.charge': 'entity.ghast.warn', 'mob.ghast.fireball': 'entity.ghast.shoot',
  'mob.zombiepig.zpighurt': 'entity.zombified_piglin.hurt', 'mob.zombiepig.zpigdeath': 'entity.zombified_piglin.death',
  'mob.endermen.hit': 'entity.enderman.hurt', 'mob.endermen.death': 'entity.enderman.death',
  'mob.endermen.portal': 'entity.enderman.teleport',
  'mob.endermen.scream': 'entity.enderman.scream', 'mob.endermen.stare': 'entity.enderman.stare',
  'mob.silverfish.hit': 'entity.silverfish.hurt', 'mob.silverfish.kill': 'entity.silverfish.death',
  'mob.blaze.hit': 'entity.blaze.hurt', 'mob.blaze.death': 'entity.blaze.death', 'mob.blaze.breathe': 'entity.blaze.burn',
  'mob.wither.hurt': 'entity.wither.hurt', 'mob.wither.death': 'entity.wither.death',
  'mob.wither.spawn': 'entity.wither.spawn', 'mob.wither.shoot': 'entity.wither.shoot',
  'mob.bat.hurt': 'entity.bat.hurt', 'mob.bat.death': 'entity.bat.death', 'mob.bat.takeoff': 'entity.bat.takeoff',
  'mob.witch.hurt': 'entity.witch.hurt', 'mob.witch.death': 'entity.witch.death',
  'mob.guardian.hit': 'entity.guardian.hurt', 'mob.guardian.death': 'entity.guardian.death',
  'mob.guardian.elder.hit': 'entity.elder_guardian.hurt', 'mob.guardian.elder.death': 'entity.elder_guardian.death',
  'mob.guardian.curse': 'entity.elder_guardian.curse',
  'mob.enderdragon.hit': 'entity.ender_dragon.hurt', 'mob.enderdragon.end': 'entity.ender_dragon.death',
  'mob.enderdragon.growl': 'entity.ender_dragon.growl',
  'mob.pig.say': 'entity.pig.ambient', 'mob.pig.death': 'entity.pig.death',
  'mob.sheep.say': 'entity.sheep.ambient', 'mob.sheep.shear': 'entity.sheep.shear',
  'mob.cow.hurt': 'entity.cow.hurt', 'mob.chicken.hurt': 'entity.chicken.hurt',
  'mob.chicken.plop': 'entity.chicken.egg',
  'mob.wolf.hurt': 'entity.wolf.hurt', 'mob.wolf.death': 'entity.wolf.death',
  'mob.cat.hitt': 'entity.cat.hurt',
  'mob.irongolem.hit': 'entity.iron_golem.hurt', 'mob.irongolem.death': 'entity.iron_golem.death',
  'mob.horse.hit': 'entity.horse.hurt', 'mob.horse.death': 'entity.horse.death',
  'mob.horse.donkey.hit': 'entity.donkey.hurt', 'mob.horse.donkey.death': 'entity.donkey.death',
  'mob.horse.skeleton.hit': 'entity.skeleton_horse.hurt', 'mob.horse.skeleton.death': 'entity.skeleton_horse.death',
  'mob.horse.zombie.hit': 'entity.zombie_horse.hurt', 'mob.horse.zombie.death': 'entity.zombie_horse.death',
  'mob.rabbit.hurt': 'entity.rabbit.hurt', 'mob.rabbit.death': 'entity.rabbit.death',
  'mob.villager.hit': 'entity.villager.hurt', 'mob.villager.death': 'entity.villager.death',
  'mob.villager.yes': 'entity.villager.yes', 'mob.villager.no': 'entity.villager.no', 'mob.villager.trade': 'entity.villager.trade',
  'damage.thorns': 'enchant.thorns.hit', 'music.game.creative': 'music.creative',
  // 26.3 event names that legacy callers still spell the old way.
  'fire.fire': 'block.fire.ambient', 'portal.portal': 'block.portal.ambient',
  'game.potion.smash': 'entity.splash_potion.break',
  'fireworks.blast': 'entity.firework_rocket.blast',
  'fireworks.largeBlast': 'entity.firework_rocket.large_blast',
  'fireworks.blast_far': 'entity.firework_rocket.blast_far',
  'fireworks.largeBlast_far': 'entity.firework_rocket.large_blast_far',
  'fireworks.twinkle': 'entity.firework_rocket.twinkle',
  'fireworks.twinkle_far': 'entity.firework_rocket.twinkle_far',
  'music.game.end': 'music.end', 'music.game.end.dragon': 'music.dragon',
  'music.game.end.credits': 'music.credits', 'music.nether': 'music.nether.nether_wastes',
};
// Item-3 (26.3 entity) event names that a legacy or reduced sounds.json may
// not define. Each alias points to a close 26.3 vanilla event that exists in
// the default asset set (26.3 nibble uses FISHING_BOBBER_SPLASH; 26.3 leash
// events are the item.lead.* names).
export const MODERN_FALLBACK263 = {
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
  'entity.boat.paddle_land263': 'entity.boat.paddle_land',
  'entity.minecart.rolling': 'entity.minecart.riding',
  'entity.minecart.inside263': 'entity.minecart.inside',
  'entity.itemframe.add_item': 'entity.item_frame.add_item',
  'entity.itemframe.remove_item': 'entity.item_frame.remove_item',
  'entity.itemframe.rotate_item': 'entity.item_frame.rotate_item',
  'entity.itemframe.break': 'entity.item_frame.break',
  'entity.itemframe.place': 'entity.item_frame.place',
  'block.conduit.attack': 'block.conduit.attack.target',
  'block.conduit.ambient_short': 'block.conduit.ambient.short',
};

export function fallbackSoundEvent263(name) {
  if (!name) return null;
  name = String(name).replace(/^minecraft:/, '');
  const direct = MODERN_FALLBACK263[name];
  if (direct) return direct;
  // Glow item frames share the item frame samples in 26.3 sounds.json.
  if (name.startsWith('entity.glow_item_frame.')) return 'entity.item_frame.' + name.slice('entity.glow_item_frame.'.length);
  return null;
}

// dig.X/step.X (server digSound + footsteps), note.X (noteblock), records.X (jukebox)
const DIG_ROOT = { cloth: 'wool' };
function modernSound(name) {
  if (!name) return name;
  name = String(name).replace(/^minecraft:/, '');
  const m = LEGACY_SOUND[name];
  if (m) return m;
  if (name.startsWith('dig.')) return 'block.' + (DIG_ROOT[name.slice(4)] || name.slice(4)) + '.break';
  if (name.startsWith('step.')) return 'block.' + (DIG_ROOT[name.slice(5)] || name.slice(5)) + '.step';
  if (name.startsWith('note.')) return 'block.note_block.' + name.slice(5);
  if (name.startsWith('records.')) return 'music_disc.' + name.slice(8);
  return name;
}

const CATEGORY_OF = (name) => {
  if (name.startsWith('music.')) return 'music';
  if (name.startsWith('records.')) return 'record';
  if (name.startsWith('ambient.weather')) return 'weather';
  if (name.startsWith('step.') || name.startsWith('dig.') || name.startsWith('tile.') || name.startsWith('random.door') || name.startsWith('random.chest') || name.startsWith('note.') || name.startsWith('fire.') || name.startsWith('liquid.')) return 'block';
  if (/^mob\.(zombie|skeleton|spider|creeper|blaze|ghast|endermen|slime|magmacube|silverfish|witch|wither|enderdragon|guardian|zombiepig)/.test(name)) return 'hostile';
  if (name.startsWith('mob.')) return 'neutral';
  if (name.startsWith('game.player') || name.startsWith('random.')) return 'player';
  if (name.startsWith('ambient.')) return 'ambient';
  return 'master';
};

// SoundSource of a modern 26.3 event name. sounds.json has no category field,
// so the source comes from the event prefix and the vanilla mob class.
const HOSTILE_SOUND = /^entity\.(creeper|skeleton|wither_skeleton|stray|bogged|spider|cave_spider|zombie|husk|drowned|zombie_villager|giant|blaze|ghast|enderman|slime|magma_cube|silverfish|witch|wither|ender_dragon|guardian|elder_guardian|shulker|phantom|vindicator|evoker|vex|pillager|ravager|zoglin|hoglin|piglin|piglin_brute|breeze|warden|creaking|parched|zombie_nautilus|mannequin|illusioner)\./;
function modernCategoryOf(name) {
  if (!name) return 'master';
  const n = String(name).replace(/^minecraft:/, '');
  if (n.startsWith('block.')) return 'block';
  if (n.startsWith('item.')) return 'player';
  if (n.startsWith('entity.player.')) return 'player';
  if (n.startsWith('entity.lightning_bolt.')) return 'weather';
  if (n.startsWith('entity.')) return HOSTILE_SOUND.test(n) ? 'hostile' : 'neutral';
  if (n.startsWith('music_disc.')) return 'record';
  if (n.startsWith('music.')) return 'music';
  if (n.startsWith('weather.')) return 'weather';
  if (n.startsWith('ambient.')) return 'ambient';
  if (n.startsWith('ui.') || n.startsWith('gui.')) return 'master';
  if (n.startsWith('enchant.')) return 'player';
  return CATEGORY_OF(n);
}
function categoryOf(name) {
  return modernCategoryOf(modernSound(name));
}

export class SoundManager {
  constructor(game) {
    this.game = game;
    this.audio = platform().createAudio();
    this.defs = null;
    this.buffers = new Map();
    this.playing = new Set();
    this.musicTimer = 100;
    this.music = null;
    this._loops = new Map();
    this._wasUnderwater = false;
    this._uwFade = -1;
    this._uwLoop = null;
    this._uwLoopPending = false;
    this._biomeLoop = null;
    this._biomeLoopPending = false;
    this._biomeLoopEvent = null;
    this._biomeLoopFade = -1;
    this._elytraLoop = null;
    this._elytraLoopPending = false;
    this._elytraTime = 0;
    this.reload();
  }

  // (Re)load sound definitions, e.g. after resource packs change
  reload() {
    this.stopAll();
    this.buffers.clear();
    const generation=this.generation=(this.generation||0)+1;this.defs=null;this.ready=this.game.assets.loadSoundDefinitions().then(d=>{if(this.generation===generation)this.defs=d;}).catch(()=>{if(this.generation===generation)this.defs={};});return this.ready;
  }

  async preload(names=['ui.button.click','entity.player.hurt','entity.generic.explode','block.stone.place','block.grass.place']){
    if (typeof window !== 'undefined' && window.__mcSoundsEnabled === false) return 0;
    await this.ready;const files=new Set(),seen=new Set();const visit=name=>{if(seen.has(name))return;seen.add(name);for(const raw of this.defs?.[name]?.sounds||[]){const item=typeof raw==='string'?{name:raw}:raw;if(item.type==='event')visit(item.name);else if(!item.stream)files.add(item.name);}};for(const name of names)visit(name);await Promise.all([...files].slice(0,64).map(file=>this._buffer(file)));return files.size;
  }

  volumeFor(cat) {
    const s = this.game.settings;
    const v = cat === 'master' ? 1 : (s.soundVolumes[cat] !== undefined ? s.soundVolumes[cat] : 1);
    return s.masterVolume * v;
  }

  // Resolve an event to its sound list, following MODERN_FALLBACK263 aliases
  // (26.3 item-3 names, glow frame alias) when the event is not defined.
  _entriesFor(name) {
    let n = name;
    for (let hop = 0; hop < 4; hop++) {
      const entries = this.defs?.[n]?.sounds;
      if (entries?.length) return entries;
      const alt = fallbackSoundEvent263(n);
      if (!alt || alt === n) return null;
      n = alt;
    }
    return null;
  }

  _weight(name, seen = new Set()) {
    name = modernSound(String(name || '').replace(/^minecraft:/, ''));
    if (seen.has(name)) return 0;
    const next = new Set(seen).add(name);
    return (this._entriesFor(name) || []).reduce((sum, raw) => {
      const e = typeof raw === 'string' ? { name: raw } : raw;
      return sum + (e.type === 'event' ? this._weight(e.name, next) : e.weight ?? 1);
    }, 0);
  }

  _pick(name, seen = new Set()) {
    name = modernSound(String(name || '').replace(/^minecraft:/, ''));
    if (seen.has(name)) return null;
    const entries = this._entriesFor(name);
    if (!entries?.length) return null;
    const next = new Set(seen).add(name), weighted = entries.map(raw => {
      const e = typeof raw === 'string' ? { name: raw } : raw;
      return [e, e.type === 'event' ? this._weight(e.name, next) : e.weight ?? 1];
    });
    const total = weighted.reduce((sum, [, weight]) => sum + weight, 0);
    if (!total) return null;
    let choice = Math.random() * total, pick;
    for (const [entry, weight] of weighted) { choice -= weight; if (choice < 0) { pick = entry; break; } }
    if (!pick) return null;
    if (pick.type === 'event') {
      const sound = this._pick(pick.name, next);
      return sound ? { ...sound, volume: sound.volume * (pick.volume ?? 1), pitch: sound.pitch * (pick.pitch ?? 1), stream: sound.stream || !!pick.stream } : null;
    }
    return { file: pick.name, volume: pick.volume ?? 1, pitch: pick.pitch ?? 1, stream: !!pick.stream };
  }

  async _buffer(file) {
    let b = this.buffers.get(file);
    if (b) return b;
    b = this.game.assets.readSound(file + '.ogg').then((bytes) => (bytes ? this.audio.decode(bytes) : null)).catch(() => null);
    this.buffers.set(file, b);
    return b;
  }

  _playKey(name, x, y, z, opts = {}) {
    const n = resolveSoundEvent263(name) || modernSound(String(name || '').replace(/^minecraft:/, ''));
    const q = (v) => Math.round((Number(v) || 0) * 2);
    return n + '|' + q(x) + '|' + q(y) + '|' + q(z);
  }

  _allowPlay(name, x, y, z, opts = {}) {
    if (opts.skipDedupe) return true;
    const resolved = resolveSoundEvent263(name) || modernSound(String(name || '').replace(/^minecraft:/, ''));
    // UI clicks are intentionally repeatable and never have a server echo.
    if (opts.global && /^(ui|gui)\./.test(resolved)) return true;
    const now = Date.now();
    if (!this._recentPlays) this._recentPlays = new Map();
    const k = this._playKey(name, x, y, z, opts);
    const t = this._recentPlays.get(k);
    if (t !== undefined && now - t < 70) return false;
    this._recentPlays.set(k, now);
    if (this._recentPlays.size > 256) {
      for (const [key, ts] of this._recentPlays) if (now - ts > 500) this._recentPlays.delete(key);
    }
    return true;
  }

  // Positional sound at world coordinates
  async play(name, x, y, z, volume = 1, pitch = 1, opts = {}) {
    if (opts.strict263 || opts.maxDistance263 !== undefined) return this.playSound263(name, x, y, z, volume, pitch, opts);
    if (!this.audio) return null;
    if (!this._allowPlay(name, x, y, z, opts)) return null;
    const def = this._pick(name);
    if (!def) return null;
    const cat = opts.category || def.category || categoryOf(name);
    const catVol = this.volumeFor(cat);
    if (catVol <= 0) return null;
    const generation = this.generation;
    const buf = await this._buffer(def.file);
    if (!buf || generation !== this.generation) return null;
    const handle = { name, onEnd: null };
    if (opts.entityId !== undefined && opts.entityId !== null) {
      handle.followEntityId = opts.entityId;
      handle._followSeen = false;
    }
    const voice = this.audio.play(buf, {
      volume: soundGain(volume*def.volume,cat,this.game.settings),
      pitch: Math.max(0.5, Math.min(2, pitch * def.pitch)),
      pos: !opts.global && x !== undefined ? [x, y, z] : null,
      maxDistance: sampleAttenuation(volume,def),
      onEnd: () => { this.playing.delete(handle); if (handle.onEnd) handle.onEnd(); },
    });
    if (!voice) return null;
    handle.voice = voice;
    this.playing.add(handle);
    return handle;
  }

  // 26.3 server-driven sound path: real SoundSource category and
  // SoundEvent.getRange attenuation, with optional entity follow.
  async playSound263(name, x, y, z, volume = 1, pitch = 1, opts = {}) {
    if (!this.audio) return null;
    const real = resolveSoundEvent263(name);
    const lookup = real || modernSound(String(name || '').replace(/^minecraft:/, ''));
    const def = this._pick(lookup) || this._pick(name);
    if (!def) return null;
    const cat = opts.category || (real ? soundCategory263(real) : categoryOf(name));
    const catVol = this.volumeFor(cat);
    if (catVol <= 0) return null;
    if (!this._allowPlay(lookup, x, y, z, opts)) return null;
    const generation = this.generation;
    const buf = await this._buffer(def.file);
    if (!buf || generation !== this.generation) return null;
    const maxDistance = Number.isFinite(opts.maxDistance263) ? opts.maxDistance263 : soundRange263(lookup, volume);
    const handle = { name: lookup, onEnd: null };
    if (opts.entityId !== undefined && opts.entityId !== null) {
      handle.followEntityId = opts.entityId;
      handle._followSeen = false;
    }
    const voice = this.audio.play(buf, {
      volume: soundGain(volume * def.volume, cat, this.game.settings),
      pitch: Math.max(0.5, Math.min(2, pitch * def.pitch)),
      pos: !opts.global && x !== undefined ? [x, y, z] : null,
      maxDistance,
      onEnd: () => { this.playing.delete(handle); if (handle.onEnd) handle.onEnd(); },
    });
    if (!voice) return null;
    handle.voice = voice;
    this.playing.add(handle);
    return handle;
  }

  playAtPlayer(name, volume = 1, pitch = 1, category) {
    const p = this.game && this.game.player;
    const x = p && Number.isFinite(p.x) ? p.x : 0;
    const y = p && Number.isFinite(p.y) ? p.y : 0;
    const z = p && Number.isFinite(p.z) ? p.z : 0;
    return this.play(name, x, y, z, volume, pitch, category?{global:true,category}:{global:true});
  }

  // SoundHandler.getRandomSoundFromCategories: any sound event of those categories
  randomEvent(categories) {
    const names = Object.keys(this.defs || {}).filter((n) => categories.includes(modernCategoryOf(n)));
    return names.length ? names[Math.floor(Math.random() * names.length)] : null;
  }

  playUi(name, pitch = 1) { return this.play(name, 0, 0, 0, 0.25, pitch, { global: true }); }

  stopAll() {
    this.generation = (this.generation || 0) + 1;
    for (const h of this.playing) { try { h.voice.stop(); } catch {} }
    this.playing.clear();
    if (this.music) { this.music.voice.stop(); this.music = null; }
    this.record = null;
    this._loops.clear();
    this._wasUnderwater = false; this._uwFade = -1; this._uwLoop = null; this._uwLoopPending = false;
    this._biomeLoop = null; this._biomeLoopPending = false; this._biomeLoopEvent = null; this._biomeLoopFade = -1;
    this._elytraLoop = null; this._elytraLoopPending = false; this._elytraTime = 0;
  }

  // Footsteps (Entity.playStepSound)
  // Entity.playStepSound: block below (snow layer on top wins), volume * 0.15, played at the entity's feet
  playStep(x, y, z, state, at = null) {
    let b = blocks[state >> 4];
    const above = blocks[this.game.world.getState(x, y + 1, z) >> 4];
    if (above && (above.name === 'snow_layer')) b = above;
    if (!b || b.id === 0 || b.isLiquid) return;
    const st = soundTypeOf(b);
    const p = at || [x + 0.5, y + 0.5, z + 0.5];
    this.playSound263(st[0], p[0], p[1], p[2], st[3] * 0.15, st[4]);
  }

  // EntityLivingBase.fall (client side for the local player): fall thud, then the landing block's step sound
  playFall(damage, x, y, z, state) {
    this.playSound263(damage > 4 ? 'entity.player.big_fall' : 'entity.player.small_fall', x, y, z, 1, 1);
    const b = blocks[state >> 4];
    if (b && b.id !== 0) {
      const st = soundTypeOf(b);
      this.playSound263(st[0], x, y, z, st[3] * 0.5, st[4] * 0.75);
    }
  }

  // Looping sound whose volume / position the caller updates every tick (vanilla ITickableSound)
  async playLoop(name, x, y, z, opts = {}) {
    if (!this.audio) return null;
    const real = resolveSoundEvent263(name) || modernSound(String(name || '').replace(/^minecraft:/, ''));
    const def = this._pick(real) || this._pick(name);
    if (!def) return null;
    const cat = opts.category || (resolveSoundEvent263(name) ? soundCategory263(real) : (def.category || modernCategoryOf(modernSound(name))));
    const generation = this.generation;
    const buf = await this._buffer(def.file);
    if (!buf || generation !== this.generation) return null;
    const base = def.volume * this.volumeFor(cat);
    const maxDistance = Number.isFinite(opts.maxDistance263) ? opts.maxDistance263 : sampleAttenuation(1, def);
    const voice = this.audio.play(buf, { volume: 0, pitch: Math.max(0.5, Math.min(2, def.pitch)), pos: opts.global ? null : [x, y, z], maxDistance, loop: true });
    if (!voice) return null;
    const handle = { name: real, voice, base, opts: { ...opts },
      stop: () => { try { voice.stop(); } catch {} this.playing.delete(handle); },
      setVolume: (v) => voice.setVolume && voice.setVolume(soundGain(v * def.volume, cat, this.game.settings)),
      setPosition: (p) => voice.setPosition && voice.setPosition(p),
      setPitch: (v) => voice.setPitch?.(Math.max(0.5, Math.min(2, v * def.pitch))) };
    if (opts.entityId !== undefined && opts.entityId !== null) {
      handle.followEntityId = opts.entityId;
      handle._followSeen = false;
    }
    this.playing.add(handle);
    return handle;
  }

  // Minecraft.clickMouse (1.8.9): the mining hit plays the block's BREAK sound
  // (Block.SoundType.getBreakSound) at (volume + 1) / 8 and pitch volume * 0.5.
  // It is a PositionedSoundRecord with no category, so SoundCategory.NEUTRAL;
  // Blocks only from 1.15.2 (docs/sound-native-followup.md).
  playBlockHit(x, y, z, state) {
    const st = soundTypeOf(blocks[state >> 4]);
    this.play(st[1], x + 0.5, y + 0.5, z + 0.5, (st[3] + 1) / 8, st[4] * 0.5, { category: MINING_HIT_CATEGORY });
  }

  playBlockBreak(x, y, z, state) {
    const block=blocks[state>>4];
    if(!block||block.id===0)return;
    const st = soundTypeOf(block);
    this.play(st[1], x + 0.5, y + 0.5, z + 0.5, (st[3] + 1) / 2, st[4] * 0.8);
  }

  // Explosion.finalizeExplosion: the explosion packet owns this client-local sound.
  playExplosion(x, y, z) {
    this.play('random.explode', x, y, z, 4, (1 + (Math.random() - Math.random()) * .2) * .7, { category: 'block' });
  }

  playBlockPlace(x, y, z, state) {
    const st = soundTypeOf(blocks[state >> 4]);
    this.playSound263(st[2], x + 0.5, y + 0.5, z + 0.5, (st[3] + 1) / 2, st[4] * 0.8);
  }

  // EntityLiving.getHurtSound / getDeathSound mapped from the real 26.3
  // entity sound table (all live mobs + variants).
  _mobSounds(e) {
    if (!e) return [null, null];
    let name = e.name263 ? String(e.name263).replace(/^minecraft:/, '') : LEGACY_MOB_SOUND_ENTITY263[e.type | 0];
    if (e.type === 100 && e.horseType) {
      name = ['horse', 'donkey', 'mule', 'zombie_horse', 'skeleton_horse'][e.horseType | 0] || name;
    }
    if (e.type === 68 && e.elder) name = 'elder_guardian';
    if (e.type === 63) name = 'ender_dragon';
    if (e.type === 96) name = 'mooshroom';
    if (e.type === 98) name = 'ocelot';
    const opts = {
      baby: (e.child || (e.baby | 0) > 0), angry: !!e.angry,
      small: (e.type === 55 || e.type === 62 || e.type === 151) && (e.size || 1) <= 1,
    };
    return [entitySound263(name, 'hurt', opts), entitySound263(name, 'death', opts)];
  }

  playEntityHurt(e) {
    if (e.kind === 'player') { this.playAtPlayer('entity.player.hurt', 1, (Math.random() - Math.random()) * 0.2 + 1, 'player'); return; }
    const s = this._mobSounds(e);
    if (s && s[0]) this.playSound263(s[0], e.x, e.y, e.z, 1, (Math.random() - Math.random()) * 0.2 + (e.child ? 1.5 : 1), { entityId: e.id });
  }

  playEntityDeath(e) {
    if (e.kind === 'player') { this.playAtPlayer('entity.player.death', 1, (Math.random() - Math.random()) * 0.2 + 1, 'player'); return; }
    const s = this._mobSounds(e);
    if (s && s[1]) this.playSound263(s[1], e.x, e.y, e.z, 1, (Math.random() - Math.random()) * 0.2 + (e.child ? 1.5 : 1), { entityId: e.id });
  }

  _playerPos() {
    const p = this.game && this.game.player;
    return p && Number.isFinite(p.x) ? p : null;
  }

  _playerUnderwater() {
    const g = this.game || {}, p = this._playerPos(), w = g.world;
    if (!p || !w || typeof w.getState !== 'function') return false;
    const eh = Number.isFinite(p.eyeHeight) ? p.eyeHeight : 1.62;
    try {
      const b = blocks[w.getState(Math.floor(p.x), Math.floor(p.y + eh), Math.floor(p.z)) >> 4];
      return !!(b && (b.isWater || /(?:^|_)water$/.test(String(b.name263 || b.name || ''))));
    } catch { return false; }
  }

  _biomeEffects() {
    const g = this.game || {}, p = this._playerPos(), w = g.world;
    if (!p || !w) return null;
    try {
      const info = typeof w.getBiomeInfo === 'function' ? w.getBiomeInfo(Math.floor(p.x), Math.floor(p.z)) : null;
      return info && info.effects ? info.effects : null;
    } catch { return null; }
  }

  _addLoop(key, kind, promise) {
    if (this._loops.has(key)) return;
    const rec = { kind, handle: null, stopping: false };
    this._loops.set(key, rec);
    Promise.resolve(promise).then((h) => {
      if (!h) { if (this._loops.get(key) === rec) this._loops.delete(key); return; }
      if (rec.stopping || this._loops.get(key) !== rec) { rec.stopping = true; try { h.stop && h.stop(); } catch {} return; }
      rec.handle = h;
    }).catch(() => { if (this._loops.get(key) === rec) this._loops.delete(key); });
  }

  _stopLoop(key) {
    const rec = this._loops.get(key);
    if (!rec) return;
    rec.stopping = true;
    this._loops.delete(key);
    if (rec.handle) { try { rec.handle.stop && rec.handle.stop(); } catch {} }
  }

  // Real 26.3 underwater loop (AmbientSoundHandler.UnderwaterAmbientSoundHandler):
  // start when the eye enters water, stop 40 ticks after leaving; rare
  // underwater additions around the player while submerged.
  _underwaterTick() {
    const g = this.game || {}, p = this._playerPos();
    if (!g.inWorld || !p) return;
    const under = this._playerUnderwater();
    if (under) {
      const step = underwaterFadeStep263(Math.max(0, this._uwFade), true);
      this._uwFade = step.fade;
      if (!this._uwLoop && !this._uwLoopPending) {
        this._uwLoopPending = true;
        const pr = this.playLoop(LOOP_EVENTS263.underwater, p.x, p.y, p.z, { category: 'ambient', global: true });
        Promise.resolve(pr).then((h) => {
          this._uwLoopPending = false;
          if (h && this._wasUnderwater) { this._uwLoop = h; h.setVolume && h.setVolume(underwaterFadeStep263(this._uwFade, true).volume); }
          else if (h) { try { h.stop(); } catch {} }
        });
      } else if (this._uwLoop && this._uwLoop.setVolume) this._uwLoop.setVolume(step.volume);
      // AmbientSoundHandler: one random float each tick; 0.01 %, 0.1 %, 1 %.
      const ev = underwaterAdditionEvent263(Math.random);
      if (ev) this.playSound263(ev, p.x, p.y, p.z, 0.5, 1);
    } else if (this._uwFade >= 0) {
      const step = underwaterFadeStep263(this._uwFade, false);
      this._uwFade = step.fade;
      if (this._uwLoop && this._uwLoop.setVolume) this._uwLoop.setVolume(step.volume);
      if (step.stop || step.fade < 0) {
        if (this._uwLoop) { try { this._uwLoop.stop(); } catch {} }
        this._uwLoop = null; this._uwLoopPending = false;
      }
    }
    this._wasUnderwater = under;
  }

  // Real 26.3 biome ambient loop, plus mood and additions sounds from the
  // 26.3 biome effects JSON (BiomeAmbientSoundsHandler).
  _biomeAmbientTick() {
    const g = this.game || {}, p = this._playerPos();
    if (!g.inWorld || !p) return;
    const fx = this._biomeEffects();
    const amb = fx && fx.ambient_sound ? String(fx.ambient_sound).replace(/^minecraft:/, '') : null;
    if (amb && (this._biomeLoopEvent === null || this._biomeLoopEvent === undefined)) {
      this._biomeLoopEvent = amb;
      this._biomeLoopFade = 0;
    } else if (amb && this._biomeLoopEvent !== amb && this._biomeLoop) {
      // Biome changed: fade out the old loop; a new one starts after it stops.
      this._biomeLoopPending = false;
    }
    if (this._biomeLoopEvent && !this._biomeLoop && !this._biomeLoopPending) {
      const ev = this._biomeLoopEvent;
      this._biomeLoopPending = true;
      const pr = this.playLoop(ev, p.x, p.y, p.z, { category: 'ambient', global: true });
      Promise.resolve(pr).then((h) => {
        this._biomeLoopPending = false;
        if (h && this._biomeLoopEvent === ev) { this._biomeLoop = h; h.setVolume && h.setVolume(biomeLoopStep263(this._biomeLoopFade, 0).volume); }
        else if (h) { try { h.stop(); } catch {} }
      });
    } else if (this._biomeLoop) {
      const fadingOut = this._biomeLoopEvent !== amb;
      const step = biomeLoopStep263(this._biomeLoopFade, fadingOut ? -2 : 1);
      this._biomeLoopFade = step.fade;
      if (this._biomeLoop.setVolume) this._biomeLoop.setVolume(step.volume);
      if (step.stop) {
        try { this._biomeLoop.stop(); } catch {}
        this._biomeLoop = null; this._biomeLoopEvent = amb; this._biomeLoopFade = 0;
      }
    } else if (!amb && this._biomeLoopEvent) {
      this._biomeLoopEvent = null;
    }
    // Mood sound: countdown and darkness check, event from biome effects.
    if (fx && fx.mood_sound && fx.mood_sound.sound) {
      const m = fx.mood_sound;
      if (this.moodCountdown === undefined) this.moodCountdown = Math.floor(Math.random() * (m.tick_delay || 6000));
      if (this.moodCountdown-- <= 0) {
        const rng = Math.random() * (m.tick_delay || 6000);
        const rd = Math.min(g.settings?.renderDistance || 8, 7);
        const pcx = Math.floor(p.x) >> 4, pcz = Math.floor(p.z) >> 4;
        const extent = Number.isFinite(m.block_search_extent) ? m.block_search_extent : 8;
        for (let n = 0; n < 10; n++) {
          const cx = pcx + Math.floor(Math.random() * (rd * 2 + 1)) - rd, cz = pcz + Math.floor(Math.random() * (rd * 2 + 1)) - rd;
          if (typeof g.world.isLoaded === 'function' && !g.world.isLoaded(cx << 16 >> 0, cz << 4)) continue;
          const x = (cx << 4) + Math.floor(Math.random() * 16), z = (cz << 4) + Math.floor(Math.random() * 16);
          const y = Math.max(-64, Math.min(319, Math.floor(p.y) + Math.floor(Math.random() * 2 * extent) - extent));
          let st = 0; try { st = g.world.getState(x, y, z) >> 4; } catch { continue; }
          if (st) continue;
          const sl = typeof g.world.getSkyLight === 'function' ? g.world.getSkyLight(x, y, z) : 0;
          if (sl > 0) continue;
          const dx = p.x - x - 0.5, dy = p.y - y - 0.5, dz = p.z - z - 0.5;
          if (dx * dx + dy * dy + dz * dz > 4) {
            const ev = String(m.sound).replace(/^minecraft:/, '');
            this.playSound263(ev, x + 0.5, y + 0.5, z + 0.5, 0.7, 0.8 + Math.random() * 0.2);
            this.moodCountdown = rng;
            break;
          }
        }
      }
    }
    // Additions sound: rare, event from biome effects.
    if (fx && fx.additions_sound && fx.additions_sound.sound) {
      const a = fx.additions_sound;
      if (Math.random() < (Number(a.tick_chance) || 0)) {
        const ev = String(a.sound).replace(/^minecraft:/, '');
        this.playSound263(ev, p.x + (Math.random() * 2 - 1) * 8, p.y + (Math.random() * 2 - 1) * 8, p.z + (Math.random() * 2 - 1) * 8, 0.5, 1);
      }
    }
  }

  // WorldClient.playMoodSoundAndCheckLight: legacy cave mood sound for old biomes.
  _moodTick() {
    const g = this.game, w = g.world;
    if (!g.inWorld) return;
    const fx = this._biomeEffects();
    if (fx && fx.mood_sound && fx.mood_sound.sound) return; // 26.3 biome mood handled above
    if (this.ambientCountdown === undefined) this.ambientCountdown = Math.floor(Math.random() * 12000);
    if (this.ambientCountdown > 0) { this.ambientCountdown--; return; }
    const rd = Math.min(g.settings.renderDistance, 7);
    const pcx = Math.floor(g.player.x) >> 4, pcz = Math.floor(g.player.z) >> 4;
    this.lcg = this.lcg === undefined ? (Math.random() * 0x7fffffff) | 0 : this.lcg;
    for (let n = 0; n < 10; n++) {
      const cx = pcx + Math.floor(Math.random() * (rd * 2 + 1)) - rd, cz = pcz + Math.floor(Math.random() * (rd * 2 + 1)) - rd;
      if (!w.isLoaded(cx << 4, cz << 4)) continue;
      this.lcg = (Math.imul(this.lcg, 3) + 1013904223) | 0;
      const i = this.lcg >> 2;
      const x = (cx << 4) + (i & 15), z = (cz << 4) + ((i >> 8) & 15), y = (i >> 16) & 255;
      if (w.getState(x, y, z) >> 4) continue;
      const light = Math.max(w.getSkyLight(x, y, z), w.getBlockLight(x, y, z));
      if (light <= Math.floor(Math.random() * 8) && w.getSkyLight(x, y, z) <= 0) {
        const dx = g.player.x - x - 0.5, dy = g.player.y - y - 0.5, dz = g.player.z - z - 0.5;
        if (dx * dx + dy * dy + dz * dz > 4) {
          this.playSound263('ambient.cave', x + 0.5, y + 0.5, z + 0.5, 0.7, 0.8 + Math.random() * 0.2);
          this.ambientCountdown = Math.floor(Math.random() * 12000) + 6000;
          return;
        }
      }
    }
  }

  // Real 26.3 per-entity loops (bee, guardian, elytra, minecart, riding, bat, sniffer).
  _entityLoopsTick() {
    const g = this.game || {}, p = this._playerPos();
    if (!g.inWorld || !p || !g.entities) return;
    const coll = g.entities;
    const list = typeof coll.all === 'function' ? coll.all()
      : (coll.map instanceof Map ? [...coll.map.values()]
        : (typeof coll.map === 'function' ? coll.map()
          : (coll.map && typeof coll.map[Symbol.iterator] === 'function' ? [...coll.map] : [])));
    const seen = new Set();
    const update = (key, vol, pitch) => {
      const rec = this._loops.get(key);
      if (!rec || !rec.handle) return;
      if (Number.isFinite(vol) && rec.handle.setVolume) rec.handle.setVolume(vol);
      if (Number.isFinite(pitch) && rec.handle.setPitch) rec.handle.setPitch(pitch);
    };
    for (const e of list) {
      if (!e || e.dead) continue;
      const name = String(e.name263 || e.type263 || '').replace(/^minecraft:/, '');
      const speed = Math.hypot(Number(e.vx) || 0, Number(e.vz) || 0);
      const isBee = e.type === 140 || name === 'bee' || e.bee;
      const isGuardian = e.type === 68 || name === 'guardian' || name === 'elder_guardian';
      const isMinecart = /minecart/.test(name) || e.type === 40 || (e.vehicle && /minecart/.test(String(e.vehicle.name263 || '')));
      const isSniffer = name === 'sniffer' || e.type === 151;
      if (isBee) {
        const key = 'bee:' + e.id; seen.add(key);
        const prm = beeLoopParams263(speed, !!(e.child || (e.baby | 0) > 0));
        if (prm.audible && !this._loops.has(key) && !(e.silent && e.silentLoops)) {
          const target = (e.angry || e.hasStung) ? LOOP_EVENTS263.beeAggressive : LOOP_EVENTS263.bee;
          this._addLoop(key, 'bee', this.playLoop(target, e.x, e.y, e.z, { entityId: e.id, category: 'neutral' }).then((h) => { if (h) { h.setPitch && h.setPitch(prm.pitch); h.setVolume && h.setVolume(prm.volume); } return h; }));
        } else update(key, prm.volume, prm.pitch);
      } else if (isGuardian) {
        const key = 'guardian:' + e.id; seen.add(key);
        const par = guardianAttackParams263(e.attackTime || 0, !!e.attackTarget);
        if (par.stop) { if (this._loops.has(key)) this._stopLoop(key); }
        else if (!this._loops.has(key)) {
          this._addLoop(key, 'guardian', this.playLoop(LOOP_EVENTS263.guardianAttack, e.x, e.y, e.z, { entityId: e.id, category: 'hostile', maxDistance263: 48 }).then((h) => { if (h) { h.setPitch && h.setPitch(par.pitch); h.setVolume && h.setVolume(par.volume); } return h; }));
        } else update(key, par.volume, par.pitch);
      } else if (isMinecart) {
        const key = 'minecart:' + e.id; seen.add(key);
        const rec = this._loops.get(key);
        const prm = minecartRollParams263(speed, e.onRail === false, rec ? rec.pitch : 0);
        if (prm.volume > 0) {
          if (rec) { rec.pitch = prm.pitch; update(key, prm.volume, prm.pitch); }
          else this._addLoop(key, 'minecart', this.playLoop(LOOP_EVENTS263.minecart, e.x, e.y, e.z, { entityId: e.id, category: 'neutral' }).then((h) => { if (h) { h.setPitch && h.setPitch(prm.pitch); h.setVolume && h.setVolume(prm.volume); } return h; }));
        }
      } else if (isSniffer) {
        const key = 'sniffer:' + e.id; seen.add(key);
        if (e.digging && !this._loops.has(key)) {
          this._addLoop(key, 'sniffer', this.playLoop(LOOP_EVENTS263.snifferDigging, e.x, e.y, e.z, { entityId: e.id, category: 'neutral' }));
        } else if (!e.digging && this._loops.has(key)) this._stopLoop(key);
      }
    }
    // Drop loops for entities no longer present.
    for (const key of [...this._loops.keys()]) {
      if (/^(bee|guardian|minecart|sniffer):/.test(key) && !seen.has(key)) this._stopLoop(key);
    }
    // Elytra loop: player is fall-flying (or gliding in our engine).
    const pl = g.player;
    const ely = !!(pl && (pl.gliding || pl.fallFlying || (pl.elytra && pl.flying && !pl.onGround)));
    const speedSq = pl ? (Number(pl.vx) || 0) ** 2 + (Number(pl.vy) || 0) ** 2 + (Number(pl.vz) || 0) ** 2 : 0;
    if (ely || this._elytraLoop || this._elytraLoopPending) {
      const eprm = elytraLoopParams263(this._elytraTime, speedSq, ely);
      this._elytraTime = eprm.time;
      if (!eprm.stop) {
        if (!this._elytraLoop && !this._elytraLoopPending) {
          this._elytraLoopPending = true;
          const pr = this.playLoop(LOOP_EVENTS263.elytra, pl.x, pl.y, pl.z, { entityId: pl.id, category: 'player' });
          Promise.resolve(pr).then((h) => { this._elytraLoopPending = false; if (h && ely) { this._elytraLoop = h; h.setPitch && h.setPitch(eprm.pitch); h.setVolume && h.setVolume(eprm.volume); } else if (h) { try { h.stop(); } catch {} } });
        } else if (this._elytraLoop) {
          this._elytraLoop.setPosition && this._elytraLoop.setPosition([pl.x, pl.y + 0.5, pl.z]);
          this._elytraLoop.setVolume && this._elytraLoop.setVolume(eprm.volume);
          this._elytraLoop.setPitch && this._elytraLoop.setPitch(eprm.pitch);
        }
      } else {
        if (this._elytraLoop) { try { this._elytraLoop.stop(); } catch {} }
        this._elytraLoop = null; this._elytraLoopPending = false; this._elytraTime = 0;
      }
    } else {
      this._elytraTime = 0;
    }
    // Riding loop: volume changes with the ridden entity speed.
    const ride = pl && pl.riding && g.entities.get ? g.entities.get(pl.riding) : null;
    if (ride) {
      const rname = String(ride.name263 || '').replace(/^minecraft:/, '');
      const isCart = /minecart/.test(rname) || ride.type === 40;
      const under = this._playerUnderwater();
      const rspeed = Math.hypot(Number(ride.vx) || 0, Number(ride.vz) || 0);
      const ev = isCart ? (under ? LOOP_EVENTS263.minecartInsideUnderwater : LOOP_EVENTS263.minecartInside) : 'entity.player.riding';
      const key = 'riding:' + ride.id;
      const vol = ridingLoopVolume263(rspeed, isCart, under);
      if (!this._loops.has(key)) this._addLoop(key, 'riding', this.playLoop(ev, ride.x, ride.y, ride.z, { entityId: ride.id, category: isCart ? 'neutral' : 'player' }).then((h) => { if (h && vol > 0) h.setVolume && h.setVolume(vol); return h; }));
      else update(key, vol, NaN);
    } else {
      for (const key of [...this._loops.keys()]) if (key.startsWith('riding:')) this._stopLoop(key);
    }
  }

  // Client-side block ambient sounds (AnimateTick in 26.3): water, lava,
  // portal, fire, candle, bubble column, brewing stand, etc.
  _ambientBlocksTick() {
    const g = this.game || {}, p = this._playerPos(), w = g.world;
    if (!g.inWorld || !p || !w || typeof w.getState !== 'function') return;
    let budget = 24;
    for (let n = 0; n < 32 && budget > 0; n++) {
      const x = Math.floor(p.x) + Math.floor(Math.random() * 33) - 16;
      const z = Math.floor(p.z) + Math.floor(Math.random() * 33) - 16;
      const y = Math.floor(p.y) + Math.floor(Math.random() * 17) - 8;
      let st;
      try { st = w.getState(x, y, z); } catch { continue; }
      const id = st >> 4, meta = st & 15;
      if (!id) continue;
      const b = blocks[id];
      if (!b) continue;
      let name = String(b.name263 || b.name || '').replace(/^minecraft:/, '');
      if (name === 'portal') name = 'nether_portal';
      if (!AMBIENT_BLOCK_NAMES263.has(name)) continue;
      // Furnace / campfire crackle is already sent by the server loop ticks.
      if (name === 'furnace' || name === 'smoker' || name === 'blast_furnace' || name === 'campfire' || name === 'soul_campfire') continue;
      budget--;
      const above = w.getState(x, y + 1, z) >> 4;
      const airAbove = !above || above === 0;
      const props = { level: meta, airAbove, lit: true, drag: meta === 1 ? 'true' : 'false', waterlogged: false };
      for (const s of ambientBlockSounds263(name, props, Math.random, { airAbove })) {
        if (s && s.event) this.playSound263(s.event, x + 0.5, y + 0.5, z + 0.5, s.volume, s.pitch, { category: s.category });
      }
    }
  }

  _loopsTick() {
    if (!this.game || !this.game.inWorld) return;
    this._underwaterTick();
    this._biomeAmbientTick();
    this._entityLoopsTick();
    this._ambientBlocksTick();
  }

  onBlockAction(p) {
    const b = blocks[p.blockId];
    if (!b) return;
    const { x, y, z } = p.location;
    if (b.name === 'noteblock' || b.name === 'note_block' || b.name263 === 'note_block' || b.id === 436 || b.id === 25) {
      const inst = ['harp', 'basedrum', 'snare', 'hat', 'bass'][p.byte1] || 'harp';
      const pitch = Math.pow(2, (p.byte2 - 12) / 12);
      this.playSound263('block.note_block.' + inst, x + 0.5, y + 0.5, z + 0.5, 3, pitch);
      this.game.particles.note && this.game.particles.note(x, y, z, p.byte2);
    } else if (b.name === 'piston' || b.name === 'sticky_piston') {
      this.playSound263(p.byte1 === 0 ? 'block.piston.extend' : 'block.piston.contract', x + 0.5, y + 0.5, z + 0.5, 0.5, Math.random() * 0.25 + 0.6);
    }
  }

  onWorldEvent(p) {
    const { x, y, z } = p.location;
    const cx = x + 0.5, cy = y + 0.5, cz = z + 0.5;
    const r = () => Math.random();
    switch (p.effectId) {
      // Real 26.3 LevelEvent ids (net.minecraft.world.level.block.LevelEvent).
      case 1000: this.playSound263('block.dispenser.dispense', cx, cy, cz, 1, 1); break;
      case 1001: this.playSound263('block.dispenser.fail', cx, cy, cz, 1, 1.2); break;
      case 1002: this.playSound263('entity.arrow.shoot', cx, cy, cz, 1, 1.2); break;
      case 1004: this.playSound263('entity.firework_rocket.shoot', cx, cy, cz, 1, 1); break;
      case 1009: this.playSound263('block.fire.extinguish', cx, cy, cz, 0.5, 2.6 + (r() - r()) * 0.8); break;
      case 1010: this.playJukeboxSong(p.data, cx, cy, cz); break;
      case 1011: this.stopJukeboxSong(); break;
      case 1015: this.playSound263('entity.ghast.warn', cx, cy, cz, 10, (r() - r()) * 0.2 + 1); break;
      case 1016: this.playSound263('entity.ghast.shoot', cx, cy, cz, 10, (r() - r()) * 0.2 + 1); break;
      case 1017: this.playSound263('entity.ender_dragon.shoot', cx, cy, cz, 10, (r() - r()) * 0.2 + 1); break;
      case 1018: this.playSound263('entity.blaze.shoot', cx, cy, cz, 2, (r() - r()) * 0.2 + 1); break;
      case 1019: this.playSound263('entity.zombie.attack_wooden_door', cx, cy, cz, 2, (r() - r()) * 0.2 + 1); break;
      case 1020: this.playSound263('entity.zombie.attack_iron_door', cx, cy, cz, 2, (r() - r()) * 0.2 + 1); break;
      case 1021: this.playSound263('entity.zombie.break_wooden_door', cx, cy, cz, 2, (r() - r()) * 0.2 + 1); break;
      case 1022: this.playSound263('entity.wither.break_block', cx, cy, cz, 2, (r() - r()) * 0.2 + 1); break;
      case 1023: this.playSound263('entity.wither.spawn', cx, cy, cz, 1, 1, { global: true }); break;
      case 1024: this.playSound263('entity.wither.shoot', cx, cy, cz, 2, (r() - r()) * 0.2 + 1); break;
      case 1025: this.playSound263('entity.bat.takeoff', cx, cy, cz, 0.05, (r() - r()) * 0.2 + 1); break;
      case 1026: this.playSound263('entity.zombie.infect', cx, cy, cz, 2, (r() - r()) * 0.2 + 1); break;
      case 1027: this.playSound263('entity.zombie_villager.converted', cx, cy, cz, 2, (r() - r()) * 0.2 + 1); break;
      case 1028: this.playSound263('entity.ender_dragon.death', cx, cy, cz, 5, 1, { global: true }); break;
      case 1029: this.playSound263('block.anvil.destroy', cx, cy, cz, 1, r() * 0.1 + 0.9); break;
      case 1030: this.playSound263('block.anvil.use', cx, cy, cz, 1, r() * 0.1 + 0.9); break;
      case 1031: this.playSound263('block.anvil.land', cx, cy, cz, 0.3, r() * 0.1 + 0.9); break;
      case 1032: this.playSound263('block.portal.travel', cx, cy, cz, 0.25, r() * 0.4 + 0.8, { global: true }); break;
      case 1033: this.playSound263('block.chorus_flower.grow', cx, cy, cz, 1, 1); break;
      case 1034: this.playSound263('block.chorus_flower.death', cx, cy, cz, 1, 1); break;
      case 1035: this.playSound263('block.brewing_stand.brew', cx, cy, cz, 1, 1); break;
      case 1038: this.playSound263('block.end_portal.spawn', cx, cy, cz, 1, 1, { global: true }); break;
      case 1039: this.playSound263('entity.phantom.bite', cx, cy, cz, 1, 1); break;
      case 1040: this.playSound263('entity.zombie.converted_to_drowned', cx, cy, cz, 2, (r() - r()) * 0.2 + 1); break;
      case 1041: this.playSound263('entity.husk.converted_to_zombie', cx, cy, cz, 2, (r() - r()) * 0.2 + 1); break;
      case 1042: this.playSound263('block.grindstone.use', cx, cy, cz, 1, r() * 0.1 + 0.9); break;
      case 1043: this.playSound263('item.book.page_turn', cx, cy, cz, 1, r() * 0.1 + 0.9); break;
      case 1044: this.playSound263('block.smithing_table.use', cx, cy, cz, 1, r() * 0.1 + 0.9); break;
      case 1045: this.playSound263('block.pointed_dripstone.land', cx, cy, cz, 1, 1); break;
      case 1046: this.playSound263('block.pointed_dripstone.drip_lava_into_cauldron', cx, cy, cz, 1, 1); break;
      case 1047: this.playSound263('block.pointed_dripstone.drip_water_into_cauldron', cx, cy, cz, 1, 1); break;
      case 1048: this.playSound263('entity.skeleton.converted_to_stray', cx, cy, cz, 2, (r() - r()) * 0.2 + 1); break;
      case 1049: this.playSound263('block.crafter.craft', cx, cy, cz, 1, 1); break;
      case 1050: this.playSound263('block.crafter.fail', cx, cy, cz, 1, 1); break;
      case 1051: this.playSound263('entity.wind_charge.throw', cx, cy, cz, 1, 1); break;
      case 1053: this.playSound263('entity.splash_potion.break', cx, cy, cz, 1, r() * 0.1 + 0.9); break;
      case 1054: this.playSound263('entity.splash_potion.break', cx, cy, cz, 1, r() * 0.1 + 0.9); break;
      case 1500: this.playSound263('block.composter.fill', cx, cy, cz, 1, 0.9 + r() * 0.2); break;
      case 1501: this.playSound263('block.lava.extinguish', cx, cy, cz, 0.5, 2.6 + (r() - r()) * 0.8); break;
      case 1502: this.playSound263('block.redstone_torch.burnout', cx, cy, cz, 1, 0.9 + r() * 0.2); break;
      case 1503: this.playSound263('block.end_portal_frame.fill', cx, cy, cz, 1, 1); break;
      case 1504: this.playSound263('block.pointed_dripstone.drip_water', cx, cy, cz, 1, 1); break;
      case 1505: this.playSound263('block.big_dripleaf.tilt_down', cx, cy, cz, 1, 1); break;
      case 2001: {
        const id = p.data & 4095, meta = (p.data >> 12) & 15;
        this.playBlockBreak(x, y, z, (id << 4) | meta);
        break;
      }
      case 3008: this.playSound263('item.brush.brushing.generic', cx, cy, cz, 1, 1); break;
      default: break;
    }
  }

  async playJukeboxSong(songId, x, y, z) {
    this.stopJukeboxSong();
    const song = jukeboxSongById263(songId);
    if (!song) return null;
    this.game.hud?.setActionBar?.('§dNow playing: ' + song.key);
    const h = await this.playSound263(song.sound, x, y, z, 4, 1, { category: 'record' });
    this.record = h;
    return h;
  }

  stopJukeboxSong() {
    if (this.record) { try { this.record.voice.stop(); } catch {} this.record = null; }
  }

  async playRecord(itemId, x, y, z) {
    const song = itemId ? jukeboxSongForItem263(itemId) : null;
    if (!song) { this.stopJukeboxSong(); return null; }
    return this.playJukeboxSong(song.id, x, y, z);
  }

  // Minecraft.getAmbientMusicType: [event, minDelay, maxDelay]
  _musicType() {
    const g = this.game, scr = g.screens.current;
    if (scr && scr.isCredits) return ['music.credits', 2147483647, 2147483647];
    if (!g.inWorld) return ['music.menu', 20, 600];
    if (g.dimension === -1) return ['music.nether.nether_wastes', 1200, 3600];
    if (g.dimension === 1) return g.entities.boss && g.entities.boss() ? ['music.dragon', 0, 0] : ['music.end', 6000, 24000];
    if (g.player.creative && g.player.allowFlying) return ['music.creative', 1200, 3600];
    return ['music.game', 12000, 24000];
  }

  // MusicTicker.update
  _musicTick() {
    const [name, min, max] = this._musicType();
    const rand = (a, b) => (a >= b ? a : a + Math.floor(Math.random() * (b - a + 1)));
    if (this.music) {
      if (this.musicName !== name) {
        this.music.voice.stop();
        this.musicTimer = rand(0, Math.floor(min / 2));
      }
      if (this.music.voice.ended || this.musicName !== name) {
        this.music = null;
        this.musicTimer = Math.min(rand(min, max), this.musicTimer);
      }
    }
    if (!this.music && !this.musicPending && this.musicTimer-- <= 0) {
      this.musicPending = true;
      this.musicName = name;
      this.play(name, 0, 0, 0, 1, 1, { global: true }).then((h) => {
        this.musicPending = false;
        this.music = h;
        this.musicTimer = 2147483647;
        if (!h) this.musicTimer = rand(min, max);
      });
    }
  }

  tick() {
    const g = this.game;
    if (!this.audio) return;
    this._moodTick();
    this._loopsTick();
    // Listener follows camera
    const f = g.lookVector();
    this.audio.setListener(g.renderer.camPos, f, [0, 1, 0]);
    this._musicTick();
    // Voices started by a server entity sound follow the live entity position.
    if (this.playing.size) {
      const now = Date.now();
      for (const h of [...this.playing]) {
        if (h.followEntityId === undefined || h.followEntityId === null || !h.voice) continue;
        const e = g.entities && typeof g.entities.get === 'function' ? g.entities.get(h.followEntityId) : null;
        if (e && Number.isFinite(e.x) && Number.isFinite(e.y) && Number.isFinite(e.z)) {
          h._followSeen = true;
          const half = Number.isFinite(e.height) ? e.height * 0.5 : 0.9;
          h.voice.setPosition && h.voice.setPosition([e.x, e.y + half, e.z]);
        } else if (h._followSeen) {
          try { h.voice.stop && h.voice.stop(); } catch {}
          this.playing.delete(h);
        }
      }
      if (this._recentPlays) {
        for (const [key, ts] of this._recentPlays) if (now - ts > 500) this._recentPlays.delete(key);
      }
    }
  }
}

export { soundTypeOf, modernSound };
