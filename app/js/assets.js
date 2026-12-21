import {readResourceStack,readResourceBytes,resourceMetadata,resourceNamespaces} from './resource-layers.js';
import{preloadTextures}from'./render/texture-preload.js';
import {applyPackModels,applyPackTextures} from './resource-models.js';
// Asset manager: base game assets (an assets/ folder next to the page, or the zip embedded in a single-file build)
// layered under user resource packs.
import { setJarModels } from './render/entity-models.js';
import { platform } from './platform/platform.js';
import { defaultAssetSource } from './asset-source.js';
import { decodePng } from './util/png.js';
import { composeLegacyGuiAtlases } from './gui/gui-compat.js';
import { composeLegacyParticleAtlases } from './render/particle-compat.js';
import { composeLegacySkyAtlases } from './render/sky-compat.js';
import { modContent } from './modules/mod-api.js';
import { registerBlockDef } from './world/blocks.js';

// Moved/renamed texture paths (1.8 -> 26.3 jar layout).
function legacyTextureAlias(rel) {
  // Default skins moved into player/wide|slim subdirs.
  if (rel === 'entity/steve.png') return 'entity/player/wide/steve.png';
  if (rel === 'entity/alex.png') return 'entity/player/slim/alex.png';
  // Enchantment glint split into item/armor variants.
  if (rel === 'misc/enchanted_item_glint.png') return 'misc/enchanted_glint_item.png';
  // Sun moved under celestial/.
  if (rel === 'environment/sun.png') return 'environment/celestial/sun.png';
  return rel;
}

// Renamed lang keys (1.8 -> 26.3), verified against the modern en_us.json.
export const LANG_ALIAS = {
  'chat.type.achievement': 'chat.type.advancement.task',
  'gui.achievements': 'gui.advancements',
  // B4d2: conduit power has no 1.8 potion.* key; modern name resolves in-jar.
  'potion.conduitPower': 'effect.minecraft.conduit_power',
  'potion.dolphinsGrace': 'effect.minecraft.dolphins_grace',
  // 1.8 general-stat names -> 26.3 stat.minecraft.* names (verified above).
  'stat.leaveGame': 'stat.minecraft.leave_game',
  'stat.playOneMinute': 'stat.minecraft.play_time',
  'stat.timeSinceDeath': 'stat.minecraft.time_since_death',
  'stat.walkOneCm': 'stat.minecraft.walk_one_cm',
  'stat.crouchOneCm': 'stat.minecraft.crouch_one_cm',
  'stat.sprintOneCm': 'stat.minecraft.sprint_one_cm',
  'stat.swimOneCm': 'stat.minecraft.swim_one_cm',
  'stat.fallOneCm': 'stat.minecraft.fall_one_cm',
  'stat.climbOneCm': 'stat.minecraft.climb_one_cm',
  'stat.flyOneCm': 'stat.minecraft.fly_one_cm',
  'stat.minecartOneCm': 'stat.minecraft.minecart_one_cm',
  'stat.boatOneCm': 'stat.minecraft.boat_one_cm',
  'stat.pigOneCm': 'stat.minecraft.pig_one_cm',
  'stat.horseOneCm': 'stat.minecraft.horse_one_cm',
  'stat.jump': 'stat.minecraft.jump',
  'stat.drop': 'stat.minecraft.drop',
  'stat.damageDealt': 'stat.minecraft.damage_dealt',
  'stat.damageTaken': 'stat.minecraft.damage_taken',
  'stat.deaths': 'stat.minecraft.deaths',
  'stat.mobKills': 'stat.minecraft.mob_kills',
  'stat.animalsBred': 'stat.minecraft.animals_bred',
  'stat.playerKills': 'stat.minecraft.player_kills',
  'stat.fishCaught': 'stat.minecraft.fish_caught',
  'stat.talkedToVillager': 'stat.minecraft.talked_to_villager',
  'stat.tradedWithVillager': 'stat.minecraft.traded_with_villager',
  'stat.cakeSlicesEaten': 'stat.minecraft.eat_cake_slice',
  'stat.cauldronFilled': 'stat.minecraft.fill_cauldron',
  'stat.cauldronUsed': 'stat.minecraft.use_cauldron',
  'stat.armorCleaned': 'stat.minecraft.clean_armor',
  'stat.bannerCleaned': 'stat.minecraft.clean_banner',
  'stat.craftingTableInteraction': 'stat.minecraft.interact_with_crafting_table',
  'stat.beaconInteraction': 'stat.minecraft.interact_with_beacon',
  'stat.dropperInspected': 'stat.minecraft.inspect_dropper',
  'stat.hopperInspected': 'stat.minecraft.inspect_hopper',
  'stat.dispenserInspected': 'stat.minecraft.inspect_dispenser',
  'stat.noteblockPlayed': 'stat.minecraft.play_noteblock',
  'stat.noteblockTuned': 'stat.minecraft.tune_noteblock',
  'stat.flowerPotted': 'stat.minecraft.pot_flower',
  'stat.trappedChestTriggered': 'stat.minecraft.trigger_trapped_chest',
  'stat.enderchestOpened': 'stat.minecraft.open_enderchest',
  'stat.itemEnchanted': 'stat.minecraft.enchant_item',
  'stat.recordPlayed': 'stat.minecraft.play_record',
  'stat.furnaceInteraction': 'stat.minecraft.interact_with_furnace',
  'stat.brewingstandInteraction': 'stat.minecraft.interact_with_brewingstand',
  'stat.chestOpened': 'stat.minecraft.open_chest',
  // 1.8 enchantment names (items.js ENCH_NAMES classic keys) -> 26.3 keys.
  'enchantment.protect.all': 'enchantment.minecraft.protection',
  'enchantment.protect.fire': 'enchantment.minecraft.fire_protection',
  'enchantment.protect.fall': 'enchantment.minecraft.feather_falling',
  'enchantment.protect.explosion': 'enchantment.minecraft.blast_protection',
  'enchantment.protect.projectile': 'enchantment.minecraft.projectile_protection',
  'enchantment.oxygen': 'enchantment.minecraft.respiration',
  'enchantment.waterWorker': 'enchantment.minecraft.aqua_affinity',
  'enchantment.waterWalker': 'enchantment.minecraft.depth_strider',
  'enchantment.damage.all': 'enchantment.minecraft.sharpness',
  'enchantment.damage.undead': 'enchantment.minecraft.smite',
  'enchantment.damage.arthropods': 'enchantment.minecraft.bane_of_arthropods',
  'enchantment.fire': 'enchantment.minecraft.fire_aspect',
  'enchantment.lootBonus': 'enchantment.minecraft.looting',
  'enchantment.digging': 'enchantment.minecraft.efficiency',
  'enchantment.untouching': 'enchantment.minecraft.silk_touch',
  'enchantment.durability': 'enchantment.minecraft.unbreaking',
  'enchantment.lootBonusDigger': 'enchantment.minecraft.fortune',
  'enchantment.arrowDamage': 'enchantment.minecraft.power',
  'enchantment.arrowKnockback': 'enchantment.minecraft.punch',
  'enchantment.arrowFire': 'enchantment.minecraft.flame',
  'enchantment.arrowInfinite': 'enchantment.minecraft.infinity',
  'enchantment.lootBonusFishing': 'enchantment.minecraft.luck_of_the_sea',
  'enchantment.fishingSpeed': 'enchantment.minecraft.lure',
  // 26.3 bare enchantment names (post-1.8 ids 70..87 in ENCH_NAMES) -> real keys.
  'enchantment.protection': 'enchantment.minecraft.protection',
  'enchantment.fire_protection': 'enchantment.minecraft.fire_protection',
  'enchantment.feather_falling': 'enchantment.minecraft.feather_falling',
  'enchantment.blast_protection': 'enchantment.minecraft.blast_protection',
  'enchantment.projectile_protection': 'enchantment.minecraft.projectile_protection',
  'enchantment.respiration': 'enchantment.minecraft.respiration',
  'enchantment.aqua_affinity': 'enchantment.minecraft.aqua_affinity',
  'enchantment.thorns': 'enchantment.minecraft.thorns',
  'enchantment.depth_strider': 'enchantment.minecraft.depth_strider',
  'enchantment.sharpness': 'enchantment.minecraft.sharpness',
  'enchantment.smite': 'enchantment.minecraft.smite',
  'enchantment.bane_of_arthropods': 'enchantment.minecraft.bane_of_arthropods',
  'enchantment.knockback': 'enchantment.minecraft.knockback',
  'enchantment.fire_aspect': 'enchantment.minecraft.fire_aspect',
  'enchantment.looting': 'enchantment.minecraft.looting',
  'enchantment.efficiency': 'enchantment.minecraft.efficiency',
  'enchantment.silk_touch': 'enchantment.minecraft.silk_touch',
  'enchantment.unbreaking': 'enchantment.minecraft.unbreaking',
  'enchantment.fortune': 'enchantment.minecraft.fortune',
  'enchantment.power': 'enchantment.minecraft.power',
  'enchantment.punch': 'enchantment.minecraft.punch',
  'enchantment.flame': 'enchantment.minecraft.flame',
  'enchantment.infinity': 'enchantment.minecraft.infinity',
  'enchantment.luck_of_the_sea': 'enchantment.minecraft.luck_of_the_sea',
  'enchantment.lure': 'enchantment.minecraft.lure',
  'enchantment.binding_curse': 'enchantment.minecraft.binding_curse',
  'enchantment.breach': 'enchantment.minecraft.breach',
  'enchantment.channeling': 'enchantment.minecraft.channeling',
  'enchantment.density': 'enchantment.minecraft.density',
  'enchantment.frost_walker': 'enchantment.minecraft.frost_walker',
  'enchantment.impaling': 'enchantment.minecraft.impaling',
  'enchantment.loyalty': 'enchantment.minecraft.loyalty',
  'enchantment.lunge': 'enchantment.minecraft.lunge',
  'enchantment.mending': 'enchantment.minecraft.mending',
  'enchantment.multishot': 'enchantment.minecraft.multishot',
  'enchantment.piercing': 'enchantment.minecraft.piercing',
  'enchantment.quick_charge': 'enchantment.minecraft.quick_charge',
  'enchantment.riptide': 'enchantment.minecraft.riptide',
  'enchantment.soul_speed': 'enchantment.minecraft.soul_speed',
  'enchantment.sweeping_edge': 'enchantment.minecraft.sweeping_edge',
  'enchantment.swift_sneak': 'enchantment.minecraft.swift_sneak',
  'enchantment.vanishing_curse': 'enchantment.minecraft.vanishing_curse',
  'enchantment.wind_burst': 'enchantment.minecraft.wind_burst',
};
import { ZipArchive } from './util/zip.js';
import { Atlas } from './render/atlas.js';
import { initBlocks } from './world/blocks.js';
import { initBiomes } from './world/biomes.js';
import { initBiomes263 } from './world/biomes263.js';
import { initItemDefaults263 } from './world/itemDefaults263.js';
import { initTint263 } from './render/tint263.js';
import { ModelStore } from './render/models.js';
import { MeshPool } from './render/mesh-service.js';
import { MINECRAFTJS_EN } from './gui/i18n.js';
import { decodeUtf8 } from './util/utf8.js';

const MC = 'assets/minecraft/';
const PACK_PREFIX = 'packs/';

export class ResourcePack {
  constructor(id, bytes) {
    this.id = id;
    this.zip = new ZipArchive(bytes);
    this.prefix = this.zip.rootPrefix();
    this.name = id.replace(/\.zip$/i, '');
    this.description = '';
    this.format = 1;
    try {
      const meta = JSON.parse(this.zip.readText(this.prefix + 'pack.mcmeta'));
      const d = meta.pack && meta.pack.description;
      this.description = typeof d === 'string' ? d : d && d.text ? d.text : '';
      this.format = meta.pack && meta.pack.pack_format;
      if (meta.language && typeof meta.language === 'object') this.languages = meta.language;
    } catch (e) { /* pack.mcmeta missing or malformed */ }
    try { const icon = this.zip.read(this.prefix + 'pack.png'); this.icon = icon ? decodePng(icon) : null; } catch (e) { this.icon = null; }
  }
  path(rel) { return this.prefix + MC + rel; }
  has(rel) { return this.zip.has(this.path(rel)); }
  read(rel) { return this.zip.read(this.path(rel)); }
  list(relPrefix) { return this.zip.list(this.path(relPrefix)).map((n) => n.slice(this.prefix.length + MC.length)); }
}

export class Assets {
  constructor() {
    this.imageLoads=new Map();
    this.images = new Map();   // rel -> decoded image | null (loading) | false (missing)
    this.textures = new Map(); // rel -> device texture
    this.rawTextures = new Map(); // key -> {width,height,data,...} for makeTexture() entries
    this.data = {};
    this.packs = [];           // active packs, highest priority first
    this.serverPack = null;    // the current server's resource pack (serverpacks.js), first in packs while set
    this.device = null;
    this.version = 0;          // bumps on every (re)load so caches elsewhere can invalidate
    this.language = 'en_US';   // selected language code (vanilla .lang naming)
    this.mipmapLevels = 4;     // terrain atlas mipmap levels (video setting)
    this.languages = {};       // code -> { name, region, bidirectional }
    this.langUnicode = false;  // language needs the unicode font (LanguageManager.isCurrentLocaleUnicode)
    this.langBidi = false;     // right-to-left language
    this.source = defaultAssetSource(); // base assets (asset-source.js)
  }

  setDevice(device) { this.device = device; }

  // Rebuild every GPU texture on a replacement device (WebGPU -> WebGL 2 in
  // place). Decoded images, the CPU atlas, models and language data stay; the
  // old device objects are dropped without calling delete on the new device.
  replaceDevice(device) {
    if (!device) return;
    this.device = device;
    this.textures.clear();
    this.atlasTexture = null;
    this.version++;
    if (this.atlas) {
      this.atlasTexture = this.device.createTexture({
        width: this.atlas.size, height: this.atlas.size, data: this.atlas.data,
        filter: 'nearest', mipmaps: this.mipmapLevels,
      });
    }
    for (const [key, r] of this.rawTextures) {
      try {
        const t = this.device.createTexture({
          width: r.width, height: r.height, data: r.data,
          filter: r.filter || 'nearest', wrap: r.wrap || 'clamp',
        });
        this.textures.set(key, t);
      } catch (e) { /* a texture that cannot be rebuilt stays absent */ }
    }
    // A few direct texture() calls may have been cached without raw data;
    // they are rebuilt lazily from the decoded image map on next use.
    this.images = new Map([...this.images].filter(([, img]) => img !== null));
  }

  // ---------------------------------------------------------------- resource packs

  async listPacks() {
    const ids = await platform().files.list(PACK_PREFIX).catch(() => []);
    const out = [];
    for (const key of ids) {
      const id = key.slice(PACK_PREFIX.length);
      try {
        const bytes = await platform().files.get(key);
        out.push(new ResourcePack(id, bytes));
      } catch (e) { console.warn('Bad resource pack', id, e.message); }
    }
    return out;
  }

  async addPack(name, bytes) {
    const pack = new ResourcePack(name, bytes); // validates that it is a zip
    if (!pack.zip.has(pack.prefix + 'pack.mcmeta')) throw new Error('Not a resource pack (pack.mcmeta missing)');
    await platform().files.put(PACK_PREFIX + name, bytes);
    return pack;
  }

  async removePack(id) { await platform().files.delete(PACK_PREFIX + id); }

  async activatePacks(ids) {
    const all = await this.listPacks();
    this.packs = ids.map((id) => all.find((p) => p.id === id)).filter(Boolean);
    if (this.serverPack) this.packs.unshift(this.serverPack); // a server's pack stays on top while connected
  }

  // ---------------------------------------------------------------- file access (pack-aware)

  async readBytes(rel) {return this.readResourceBytes('minecraft:'+rel);}
  async readText(rel) {const b=await this.readBytes(rel);return b?decodeUtf8(b):null;}
  async readResourceStack(location){return readResourceStack(this,location);}
  resourceNamespaces(){return resourceNamespaces(this);}
  async readResourceBytes(location){return readResourceBytes(this,location);}
  async resourceMetadata(location){return resourceMetadata(this,location);}
  async readJson(rel) {const t=await this.readText(rel);return t?JSON.parse(t):null;}

  async readSound(rel) {
    const colon = rel.indexOf(':'), namespace = colon < 0 ? 'minecraft' : rel.slice(0, colon), path = colon < 0 ? rel : rel.slice(colon + 1);
    return this.readResourceBytes(namespace + ':sounds/' + path);
  }

  // sounds.json: packs add events, or replace them when "replace": true
  async loadSoundDefinitions() {
    const defs={};
    for(const namespace of this.resourceNamespaces())for(const {bytes,pack} of (await this.readResourceStack(namespace+':sounds.json')).reverse())try{
      const add=JSON.parse(decodeUtf8(bytes));
      for(const [name,d]of Object.entries(add)){
        const event=(name.includes(':')?name:namespace+':'+name).replace(/^minecraft:/,'');
        if(d.replace||!defs[event])defs[event]={...d};
        else defs[event]={...defs[event],...d,sounds:[...(defs[event].sounds||[]),...(d.sounds||[])]};
      }
    }catch(e){console.warn('Bad sounds.json in',pack?.id||'default',e.message);}
    return defs;
  }

  // ---------------------------------------------------------------- images & textures

  // Decoded image or null while loading / missing. rel is relative to textures/.
  image(rel) {
    rel = legacyTextureAlias(rel);
    const cur = this.images.get(rel);
    if (cur !== undefined) return cur || null;
    this.images.set(rel, null);
    const version=this.version;this.imageAsync(rel).catch(()=>{if(this.version===version)this.images.set(rel,false);});
    return null;
  }

  async imageAsync(rel) {
    rel = legacyTextureAlias(rel);
    const cur = this.images.get(rel);
    if (cur) return cur;
    if(this.imageLoads.has(rel))return this.imageLoads.get(rel);
    const version=this.version,task=(async()=>{const bytes=await (rel.includes(':')?this.readResourceBytes(rel.replace(':',':textures/')):this.readBytes('textures/'+rel));if(!bytes)throw Error('Missing texture '+rel);const img=decodePng(bytes);if(version!==this.version)throw Error('Resource reload superseded texture '+rel);this.images.set(rel,img);return img;})();
    this.imageLoads.set(rel,task);try{return await task;}finally{if(this.imageLoads.get(rel)===task)this.imageLoads.delete(rel);}
  }

  // Device texture for a texture path (null until decoded)
  texture(rel, opts = {}) {
    const key = rel + (opts.wrap === 'repeat' ? '#r' : '')+(opts.filter==='linear'?'#linear':'');
    let t = this.textures.get(key);
    if (t) return t;
    const img = this.image(rel);
    if (!img) return null;
    t = this.device.createTexture({ width: img.width, height: img.height, data: img.data, filter: opts.filter || 'nearest', wrap: opts.wrap || 'clamp' });
    this.textures.set(key, t);
    return t;
  }

  // Background panorama fetch (fire-and-forget): fills the GPU textures when
  // the CDN delivers; the title renders its gradient meanwhile and the 3D
  // panorama cube picks the faces up as soon as each one exists.
  loadPanoramasBackground(paths) {
    const version = this.version;
    (async () => {
      await preloadTextures(this, paths, {
        budget: Infinity, concurrency: 2,
        yieldFrame: () => new Promise((r) => setTimeout(r, 0)),
      }).catch(() => {});
      if (this.version !== version) return;
      for (const p of paths) {
        try { this.texture(p, { filter: 'linear' }); }
        catch (e) { console.warn('panorama unavailable:', p); }
      }
    })().catch(() => {});
  }

  // Texture from raw RGBA data, cached by key (e.g. composed banner textures)
  makeTexture(key, width, height, data, opts = {}) {
    const old = this.textures.get(key);
    if (old) this.device.destroyTexture(old);
    const t = this.device.createTexture({ width, height, data, filter: opts.filter || 'nearest', wrap: opts.wrap || 'clamp' });
    this.textures.set(key, t);
    this.rawTextures.set(key, { width, height, data, filter: opts.filter || 'nearest', wrap: opts.wrap || 'clamp' });
    return t;
  }

  // ---------------------------------------------------------------- loading

  async load(progress) {
    const step = (msg, pct) => progress && progress(msg, pct);
    step('Checking assets...', 2);
    const meta = await this.source.bytes('pack.mcmeta');
    if (!meta) throw new Error('Game assets not found (pack.mcmeta missing from the Mojang CDN download)');
    try { this.defaultPackMeta = JSON.parse(decodeUtf8(meta)); } catch (e) { this.defaultPackMeta = {}; }
    step('Loading game data...', 5);
    const names = ['blocks', 'items', 'entities', 'blockCollisionShapes', 'biomes', 'foods', 'effects', 'enchantments', 'windows', 'particles', 'materials', 'recipes', 'recipes263', 'cooking263', 'stonecutting263', 'smithing263', 'brewing263', 'loot263', 'creative', 'mc263-blocks', 'mc263-biomes', 'mc263-item-defaults', 'mc263-render', 'mc263-shapes', 'mc263-states'];
    const datas = await Promise.all(names.map((n) => this.source.data(n)));
    names.forEach((n, i) => { this.data[n] = datas[i]; });
    // Entity and block entity models, extracted from the jar when the assets were built
    const em = await this.source.entityModels();
    if (!em) throw new Error('The assets have no entity models (bundles/entity-models.json in the Mojang CDN download)');
    setJarModels(em);
    this.itemsById = new Map();
    this.itemsByName = new Map();
    for (const b of this.data.blocks) { this.itemsById.set(b.id, b); this.itemsByName.set(b.name, b); }
    for (const it of this.data.items) { this.itemsById.set(it.id, it); this.itemsByName.set(it.name, it); }
    await this.loadResources(progress);
  }

  // Everything that resource packs can change (called on start and on pack changes)
  async loadResources(progress) {
    const step = (msg, pct) => progress && progress(msg, pct);
    this.version++;
    for (const t of this.textures.values()) this.device.destroyTexture(t);
    this.textures.clear();
    this.images.clear();this.imageLoads.clear();
    const packsLowFirst = [...this.packs].reverse();

    step('Loading block models...', 15);
    const models = await this.source.models();
    this.models = models.models;
    this.blockstates = models.blockstates;
    applyPackModels(packsLowFirst,this.models,this.blockstates,this);
    // Mod models and blockstates layer like a pack: they name models the engine
    // data never had, so they can only add entries, never replace one.
    Object.assign(this.models, modContent().models);
    Object.assign(this.blockstates, modContent().blockstates);

    step('Loading textures...', 35);
    const { files, mcmeta } = await this.source.blockTextures();
    applyPackTextures(packsLowFirst,files,mcmeta,this.models,this);
    // Mod textures join the list before the atlas decodes it. The key
    // ('block/<flat>') is exactly what the mod model refers to, so the ordinary
    // model -> texture -> atlas path builds the block faces.
    for (const [key, entry] of modContent().textures) files.set(key, () => entry.bytes);
    step('Building texture atlas...', 50);
    const textures = [];
    for (const [name, get] of files) {
      try { textures.push({ name, image: decodePng(get()) }); } catch (e) { /* undecodable texture */ }
    }
    this.atlas = new Atlas();
    this.atlas.build(textures, mcmeta);
    if (this.atlasTexture) this.device.destroyTexture(this.atlasTexture);
    this.atlasTexture = this.device.createTexture({ width: this.atlas.size, height: this.atlas.size, data: this.atlas.data, filter: 'nearest', mipmaps: this.mipmapLevels });

    step('Loading colour maps...', 65);
    const [grass, foliage] = await Promise.all([this.imageAsync('colormap/grass.png'), this.imageAsync('colormap/foliage.png')]);
    this.grassPixels = grass.data;
    this.foliagePixels = foliage.data;
    // Mod blocks join the engine data table before initBlocks walks it, and get
    // their renderer fields right after; mod items join the item maps after.
    // Every step is guarded, because loadResources runs again on a pack change.
    pushModBlockRows(this);
    initBlocks(this.data.blocks, this.data.blockCollisionShapes);
    registerModBlocks();
    mergeModItems(this);
    applyModCreative(this);
    initBiomes(this.data.biomes, this.grassPixels, this.foliagePixels);
    try { initBiomes263(this.data['mc263-biomes']); } catch {}
    try { if (this.data['mc263-item-defaults']) initItemDefaults263(this.data['mc263-item-defaults']); } catch {}
    try { initTint263(this.grassPixels, this.foliagePixels); } catch {}
    this.modelStore = new ModelStore(this.models, this.blockstates, this.atlas);

    step('Loading language...', 70);
    await this.loadLanguageList();
    await this.loadLanguage(this.language);
    this.splashes = ((await this.readText('texts/splashes.txt')) || '').split('\n').map((s) => s.trim()).filter(Boolean);

    step('Loading interface...', 75);
    await Promise.all([
      'gui/widgets.png', 'gui/icons.png', 'font/ascii.png', 'font/ascii_sga.png', 'gui/options_background.png', 'gui/title/minecraft.png',
      'gui/container/inventory.png', 'environment/sun.png', 'environment/moon_phases.png', 'environment/clouds.png',
      'misc/vignette.png', 'particle/particles.png', 'misc/shadow.png',
    ].map((p) => this.imageAsync(p).catch(() => null)));
    try { this.glyphSizes = await this.readBytes('font/glyph_sizes.bin'); } catch (e) { this.glyphSizes = null; }
    // 26.3 ships GUI as sprites, not the 1.8 icons/widgets atlases the HUD and
    // menus blit — rebuild the legacy atlases from sprites so they can draw.
    // 26.3 GUI moved to sprites; particle factories address fixed 1.8 cells
  // but 26.3 ships per-sprite files — rebuild both legacy atlases.
  await composeLegacyGuiAtlases(this).catch((e) => console.warn('gui compat', e));
  await composeLegacyParticleAtlases(this).catch((e) => console.warn('particle compat', e));
  await composeLegacySkyAtlases(this).catch((e) => console.warn('sky compat', e));

    step('Preparing title textures...',78);
    // Panoramas (~4MB from the resources CDN) load in the background AFTER
    // the title is interactive — never block the boot on them. Everything
    // else in `required` must be present or the title cannot render.
    const required=['gui/title/minecraft.png','gui/widgets.png','gui/icons.png','gui/options_background.png','font/ascii.png'];
    const panoPaths=Array.from({length:6},(_,i)=>'gui/title/background/panorama_'+i+'.png');
    this.preloadReport={required:await preloadTextures(this,required,{budget:Infinity})};
    this.loadPanoramasBackground(panoPaths);
    if(this.preloadWorldTextures!==false){
      const index=await this.source.textureIndex?.()||[],all=new Map(index.map(e=>[e[0],e]));
      for(const pack of packsLowFirst)for(const name of pack.list('textures/'))if(name.endsWith('.png')){const bytes=pack.read(name);if(bytes?.length>=24){const d=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);all.set(name.slice(9),[name.slice(9),d.getUint32(16),d.getUint32(20)]);}}
      const entries=[...all.values()].filter(([path])=>! /^(block|blocks|item|items)\//.test(path)&&!required.includes(path)&&!/^gui\/title\/background\/panorama_/.test(path)).sort(([a],[b])=>Number(a.startsWith('font/unicode_page_'))-Number(b.startsWith('font/unicode_page_')));
      this.preloadReport.world=await preloadTextures(this,entries,{yieldFrame:()=>new Promise(resolve=>platform().requestFrame(resolve)),progress:(done,total)=>step('Preloading textures...',78+6*done/Math.max(1,total))});
    }

    step('Starting mesh worker...', 85);
    await this.startMeshWorker();
    step('Ready', 100);
  }

  // Pool of mesh workers (one per spare CPU core, up to 8); re-initialised on resource reloads
  startMeshWorker() {
    if (!this.worker) {
      // The single-file build inlines the worker bundle (tools/build.js defines __MESH_WORKER_SOURCE__) as a classic
      // script in a data: URL: a file:// page has an opaque origin, and Chrome refuses blob: workers there
      const inlined = typeof __MESH_WORKER_SOURCE__ === 'string';
      // A data: URL hits Chrome's ~2 MB URL cap once the inlined wasm is large,
      // which silently fails the worker and stalls boot; use a same-origin blob
      // URL on http(s) and keep data: only for file:// pages. Bind the source
      // once so the build inlines this large string only a single time.
      const workerSrc = inlined ? __MESH_WORKER_SOURCE__ : null;
      let blobUrl = null;
      if (workerSrc && typeof Blob !== 'undefined' && typeof URL !== 'undefined' && URL.createObjectURL) {
        try { if (location.protocol !== 'file:') blobUrl = URL.createObjectURL(new Blob([workerSrc], { type: 'text/javascript' })); } catch {}
      }
      const url = inlined
        ? (blobUrl || 'data:text/javascript;charset=utf-8,' + encodeURIComponent(workerSrc))
        : new URL('./render/mesh-worker.js', import.meta.url).href;
      const cores = platform().cpuCount || 4;
      this.worker = new MeshPool(url, Math.max(1, Math.min(10, cores - 1)), { classic: inlined });
      // Worker scripts are same-origin-only (no CORS): when the page and the
      // game files are cross-origin (editor preview), the direct URL throws
      // and the pool silently degrades to one in-thread builder — so upgrade
      // to real workers booted from a same-origin blob graph (fetched with
      // CORS, like the main thread's own module graph and the gen workers).
      // The swap races nothing: no build exists before world entry, and on
      // any failure the direct pool stays in place.
      if (!inlined && new URL(url, location.href).origin !== location.origin) {
        this._meshDirectUrl = url;
        this.upgradeMeshPool(url).catch((e) => { try { console.warn('mesh blob upgrade failed, keeping in-thread pool:', e); } catch {} });
      }
    }
    return this.worker.init({
      type: 'init',
      models: this.models,
      blockstates: this.blockstates,
      atlas: this.atlas.exportLookup(),
      blocksJson: this.data.blocks,
      shapesJson: this.data.blockCollisionShapes,
      biomesJson: this.data.biomes,
      grass: this.grassPixels,
      foliage: this.foliagePixels,
      mc263: {
        blocks: this.data['mc263-blocks'],
        biomes: this.data['mc263-biomes'],
        render: this.data['mc263-render'],
        shapes: this.data['mc263-shapes'],
        states: this.data['mc263-states'],
        grassMap: this.grassPixels,
        foliageMap: this.foliagePixels,
      },
      meshJs: /[?&]mesh=js(?:&|$)/.test(typeof location !== 'undefined' ? location.search : ''),
    });
  }

  // Blob-graph upgrade for the cross-origin case above: fetch the worker
  // entry's static import closure (CORS-open), boot real workers from a
  // same-origin blob URL, init them with the same payload, and swap the
  // pool — but only if it is still the in-thread fallback (a build posted
  // meanwhile must not be orphaned).
  async upgradeMeshPool(url) {
    const direct = this.worker;
    if (!direct || !direct.workers.every((w) => w.constructor.name === 'LocalMeshWorker')) return;
    const { bundleWorkerModule } = await import('./render/worker-bundle.js');
    const blob = await bundleWorkerModule(url);
    const cores = platform().cpuCount || 4;
    const pool = new MeshPool(blob, Math.max(1, Math.min(10, cores - 1)), {});
    if (!pool.workers.length || !pool.workers.every((w) => w.constructor.name !== 'LocalMeshWorker')) {
      // No real workers (blob blocked?) — keep the direct pool.
      for (const w of pool.workers) { try { w.terminate(); } catch {} }
      return;
    }
    let ok = false;
    try {
      await Promise.race([
        pool.init({
          type: 'init',
          models: this.models,
          blockstates: this.blockstates,
          atlas: this.atlas.exportLookup(),
          blocksJson: this.data.blocks,
          shapesJson: this.data.blockCollisionShapes,
          biomesJson: this.data.biomes,
          grass: this.grassPixels,
          foliage: this.foliagePixels,
          mc263: {
            blocks: this.data['mc263-blocks'],
            biomes: this.data['mc263-biomes'],
            render: this.data['mc263-render'],
            shapes: this.data['mc263-shapes'],
            states: this.data['mc263-states'],
            grassMap: this.grassPixels,
            foliageMap: this.foliagePixels,
          },
        }),
        // Never hang boot on the upgrade: a blob module that fails to load
        // never sends 'ready' (same hazard the direct path has), so give up
        // and keep the working in-thread pool.
        new Promise((_, rej) => setTimeout(() => rej(new Error('mesh upgrade timeout')), 30000)),
      ]);
      ok = true;
    } catch {
      for (const w of pool.workers) { try { w.terminate(); } catch {} }
    }
    if (ok && this.worker === direct) this.worker = pool;
  }

  // Mipmap Levels video setting: rebuild the atlas texture with the new chain
  setMipmapLevels(n) {
    n = Math.max(0, Math.min(4, n | 0));
    if (n === this.mipmapLevels && this.atlasTexture) return;
    this.mipmapLevels = n;
    if (!this.atlas || !this.atlasTexture) return;
    this.device.destroyTexture(this.atlasTexture);
    this.atlasTexture = this.device.createTexture({ width: this.atlas.size, height: this.atlas.size, data: this.atlas.data, filter: 'nearest', mipmaps: n });
  }

  // ---------------------------------------------------------------- languages (vanilla LanguageManager)

  // All languages: the game's list plus the "language" sections of active resource packs
  async loadLanguageList() {
    const list = { ...((this.defaultPackMeta && this.defaultPackMeta.language) || {}) };
    for (const p of [...this.packs].reverse()) if (p.languages) Object.assign(list, p.languages);
    // 26.3 pack.mcmeta keys are lowercase (en_us); the client default and
    // saved settings use en_US. Keep one English entry under en_US while
    // layer() still reads lang/en_us.json.
    if (list.en_us && !list.en_US) { list.en_US = list.en_us; delete list.en_us; }
    if (!list.en_US) list.en_US = { name: 'English', region: 'US', bidirectional: false };
    this.languages = list;
    return list;
  }

  // en_US is always loaded first so untranslated keys fall back to English (vanilla Locale behaviour);
  // the selected language and every active pack's .lang files are layered on top.
  async loadLanguage(code) {
    // Resolve the en_US default to the vanilla en_us key when a pack has only
    // the lowercase key; any unknown code falls back to English.
    if (!this.languages[code]) {
      if (code === 'en_US' && this.languages.en_us) code = 'en_us';
      else if (this.languages.en_US) code = 'en_US';
      else if (this.languages.en_us) code = 'en_us';
      else { code = 'en_US'; this.languages.en_US = { name: 'English', region: 'US', bidirectional: false }; }
    }
    const packsLowFirst = [...this.packs].reverse();
    const lang = { ...MINECRAFTJS_EN };
    const own = {};
    const parse = (text, into) => {
      for (const line of text.split('\n')) {
        if (!line || line.startsWith('#')) continue;
        const i = line.indexOf('=');
        if (i > 0) into[line.slice(0, i)] = line.slice(i + 1).replace(/\r$/, '');
      }
    };
    const layer = async (c, into) => {
      for (const namespace of this.resourceNamespaces()) {
        // Modern (26.x): lang/en_us.json — flat JSON object. Legacy: lang/en_US.lang.
        const modern = c.toLowerCase() === c ? c : c.toLowerCase();
        const tries = [`lang/${modern}.json`, `lang/${c}.lang`];
        for (const t of tries) {
          let got = false;
          for (const { bytes } of (await this.readResourceStack(namespace + ':' + t)).reverse()) {
            const text = decodeUtf8(bytes);
            if (t.endsWith('.json')) {
              try { Object.assign(into, JSON.parse(text)); got = true; } catch {}
            } else parse(text, into);
            got = true;
          }
          if (got) break;
        }
      }
    };
    await layer('en_US', lang);
    this.langEn = { ...lang }; // English table, used to map English data names to keys
    // The English default was already loaded by layer('en_US'); do not load it twice.
    if (code.toLowerCase().replace('-', '_') !== 'en_us') {
      await layer(code, own);
      Object.assign(lang, own);
    } else {
      Object.assign(own, lang);
    }
    this.lang = lang;
    this.language = code;
    // Locale.checkUnicode: more than 10% of the characters are outside Latin-1
    let total = 0, wide = 0;
    for (const v of Object.values(own)) for (let i = 0; i < v.length; i++) { total++; if (v.charCodeAt(i) > 255) wide++; }
    this.langUnicode = total > 0 && wide / total > 0.1;
    this.langBidi = !!(this.languages[code] && this.languages[code].bidirectional);
    this.langVersion = (this.langVersion || 0) + 1;
    return code;
  }

  // String.format-like: %s, %d, %1$s positional arguments and %% escapes
  translate(key, args = []) {
    // Renamed lang keys (1.8 -> 26.3), verified against the modern en_us.json.
    key = LANG_ALIAS[key] || key;
    let s = this.lang[key] ?? key;
    let i = 0;
    s = s.replace(/%(%|(\d+\$)?[sd])/g, (m, spec, pos) => {
      if (spec === '%') return '%';
      const idx = pos ? parseInt(pos, 10) - 1 : i++;
      return args[idx] !== undefined ? args[idx] : '';
    });
    return s;
  }
}

// ---------------------------------------------------------------- mod content
// Modding API v1 content (app/js/modules/mod-api.js) becomes ordinary engine
// rows here, so the block table, the atlas, the model store and the mesh
// workers need no special case. loadResources runs again on a pack change or a
// mod reload, so every step skips rows that already exist instead of stacking
// duplicates.

// A mod block joins the engine data table as a plain full cube, so initBlocks
// builds it exactly like an engine block.
function pushModBlockRows(assets) {
  const m = modContent();
  if (!m || !m.blocks || !m.blocks.length) return;
  for (const b of m.blocks) {
    if (assets.data.blocks.some((r) => r && r.id === b.id)) continue;
    assets.data.blocks.push({
      id: b.id,
      name: b.name,
      displayName: b.displayName,
      hardness: b.hardness,
      modBlock: true,
      material: 'rock',
      harvestTools: null,
      variations: null,
      emitLight: b.light | 0,
      filterLight: b.opaque === false ? 0 : 15,
      boundingBox: 'block',
      modPlacement: b.modPlacement || null,
    });
  }
}

// The def initBlocks builds is engine-shaped; a registered mod block also needs
// the renderer fields a full opaque cube would get (opaque, hasModel, ...), so
// the mesher, the light pass and the selection box work unchanged. An optional
// block (opaque:false) keeps full-cube collision but stops shading its
// neighbours, which is what a glass-like mod block wants.
function registerModBlocks() {
  const m = modContent();
  if (!m || !m.blocks || !m.blocks.length) return;
  for (const b of m.blocks) {
    const opaque = b.opaque !== false;
    registerBlockDef({
      id: b.id,
      name: b.name,
      displayName: b.displayName,
      hardness: b.hardness,
      modBlock: true,
      material: 'rock',
      harvestTools: null,
      variations: null,
      emitLight: b.light | 0,
      filterLight: opaque ? 15 : 0,
      boundingBox: 'block',
      modPlacement: b.modPlacement || null,
      opaque,
      hasModel: true,
      translucent: false,
      isStairs: false,
      isFence: false,
      isFenceGate: false,
      isPane: false,
      isWall: false,
      isDoor: false,
      isLiquid: false,
      isWater: false,
      isLava: false,
      replaceable: false,
      slipperiness: 0.6,
      modelOffset: null,
      // No extracted shape data for a mod id: staticCollisionBoxes and
      // jarSelectionBox both fall back to the full cube for boundingBox 'block'.
      shapes: null,
      aoLight: opaque ? 0.2 : 1.0,
    });
  }
}

// Creative tabs come from client/data/creative.json. A mod that calls
// api.registerCreativeItem() puts its block or item into one tab (and into the
// search list), so a player can pick it without a recipe.
function applyModCreative(assets) {
  const m = modContent();
  const entries = (m && m.creative) || [];
  if (!entries.length) return;
  const tabs = assets.data && assets.data.creative && assets.data.creative.tabs;
  if (!Array.isArray(tabs)) return;
  // Old mods may carry a 1.8 tab label in their saved/installed content.
  const aliases = {
    decorations: 'functional', transportation: 'tools', misc: 'functional',
    food: 'foodAndDrink', brewing: 'ingredients', materials: 'ingredients',
  };
  for (const e of entries) {
    const label = aliases[e.tab] || e.tab;
    for (const target of [label, 'search']) {
      const t = tabs.find((x) => x && x.label === target);
      if (!t) continue;
      if (!Array.isArray(t.items)) t.items = [];
      const has = t.items.some((it) => (Array.isArray(it) ? it[0] | 0 : it && it.id | 0) === e.id &&
        ((Array.isArray(it) ? it[1] : it && it.damage) | 0) === (e.damage | 0));
      if (!has) t.items.push([e.id, e.damage | 0, null]);
    }
  }
}

// Mod items and mod blocks reach the maps load() filled from the engine data,
// so names, stack sizes and icons resolve through the ordinary item path.
function mergeModItems(assets) {
  const m = modContent();
  if (!m) return;
  for (const b of m.blocks || []) {
    if (assets.itemsById.has(b.id)) continue;
    const row = { id: b.id, name: b.name, displayName: b.displayName, hardness: b.hardness, variations: null };
    assets.itemsById.set(b.id, row);
    assets.itemsByName.set(b.name, row);
  }
  for (const it of m.items || []) {
    if (assets.itemsById.has(it.id)) continue;
    const row = { id: it.id, name: it.name, displayName: it.displayName, stackSize: it.stackSize, variations: null };
    assets.itemsById.set(it.id, row);
    assets.itemsByName.set(it.name, row);
  }
}
