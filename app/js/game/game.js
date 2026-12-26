import {replaceRespawnPlayer} from './respawn-player.js';
import {PLAYER_DATA,respawnPolicy,clampMaxHealth} from './player-native.js';
import {WorldBorder} from '../world/world-border.js';
import {BorderRenderer} from '../render/world-border.js';
import {turnPlayer} from './mouse-look.js';
import {capturePerformance} from '../debug/capture-performance.js';
import {sectionKey} from '../world/section-key.js';
import {trimMeshResidency} from '../render/mesh-residency.js';
import {DirtySections} from '../render/dirty-sections.js';
import {scrollZoom} from './zoom.js';
import{markHotbarPickup,tickPickupAnimations}from'./pickup-animation.js';
import{collectDynamicLights}from'../render/dynamic-lights.js';
import {captureNetwork} from '../debug/capture-network.js';
import {resetPlayerView} from './respawn-view.js';
import {tickPortal,portalWarp} from './portal.js';
import {zoomFov,smoothCameraActive} from './zoom.js';
import {captureText} from '../debug/text-capture.js';
import {ShaderPackFinal} from '../render/shader-pack.js';
import { startSleeping, stopSleeping, sleepingCamera } from './bed-sleep.js';
import { jarSelectionBox } from '../world/blocks.js';
import { sectionLod, lodDistance } from '../render/lod.js';
// MinecraftJS game core: networking, world sync, ticking, input, camera.
import { buildCrashReport, showCrashScreen } from '../crash.js';
import { mat4 } from '../gfx/math.js';
import { DebugLines } from '../render/debug-lines.js';
import { Profiler } from './profiler.js';
import { celestialAngle } from '../render/sky.js';
import { tr } from '../gui/i18n.js';
// Connection loads lazily with the multiplayer module (see connect()).
import { isEaglerAddress } from '../util/address.js';
import { C } from '../protocol/packets.js';
import { Writer, Reader } from '../protocol/buffer.js';
import { decodeModernGamePacket, unframedMovePos, unframedMovePosRot, unframedMoveRot, unframedMoveStatus, unframedPlayerCommand } from '../protocol/modern-play.js';
import { unframedClientTickEnd, unframedPlayerAction, unframedUseItemOn, unframedSetCarriedItem, unframedSetCreativeSlot, unframedPunch, unframedSignUpdate } from '../protocol/proto-modern.js';
import { initIds263, isIds263Ready, item263Data } from '../world/ids263.js';
import { initEntities263 } from '../world/entities263.js';
import { initItemDefaults263 } from '../world/itemDefaults263.js';
import { loadStates } from '../protocol/mc-states.js';
import { simplify } from '../protocol/nbt.js';
import { World } from '../world/world.js';
import { Chunk, MIN_Y } from '../world/chunk.js';
import { blocks } from '../world/blocks.js';
import { computeVisibility } from '../render/visgraph.js';
import { resolveState } from '../world/blockstates.js';
import { biomeInfo } from '../world/biomes.js';
import { biomeInfoLive } from '../world/biome-live263.js';
import { LocalPlayer } from './physics.js';
import { Input } from './input.js';
import { Renderer } from '../render/renderer.js';
import { Gui } from '../gui/gui.js';
import { chatToLegacy, setTranslator } from '../gui/chat.js';
import { Hud } from '../gui/hud.js';
import { ScreenManager } from '../gui/screens/manager.js';
import { DownloadingTerrainScreen, DisconnectedScreen, ConnectingScreen } from '../gui/screens/menus.js';
import { ChatScreen } from '../gui/screens/chat.js';
import { PauseScreen } from '../gui/screens/pause.js';
import { DeathScreen } from '../gui/screens/death.js';
import { SignEditScreen } from '../gui/screens/sign.js';
import { openContainerScreen, InventoryScreen, CreativeScreen } from '../gui/screens/containers.js';
import { BookScreen, SleepScreen } from '../gui/screens/book.js';
import { CommandBlockScreen } from '../gui/screens/commandblock.js';
import { Inventory, ContainerWindow } from './container.js';
import { Items } from './items.js';
import { EntityManager } from './entities.js';
import { EntityRenderer } from '../render/entity-renderer.js';
import { ItemRenderer } from '../render/item-renderer.js';
import { HandRenderer } from '../render/hand-renderer.js';
import { Pistons } from './pistons.js';
import { ServerPacks } from './serverpacks.js';
import { BoatController } from './vehicle.js';
import { PostEffects, entityShaderName, SUPER_SECRET, SUPER_SECRET_SUPPORTED } from '../render/post.js';
import { TileEntityRenderer } from '../render/tile-renderer.js';
import { Particles } from '../render/particles.js';
import { Weather } from '../render/weather.js';
import { SoundManager } from '../audio/sound.js';
import { Scoreboard } from './scoreboard.js';
import { Interaction } from './interaction.js';
import { TouchControls } from './touch.js';
import { resetTouchTextures } from '../gui/touch-textures.js';
import { GamepadControls } from './gamepad.js';
import { Accounts } from './accounts.js';
import { platform } from '../platform/platform.js';
import { buildSlice } from '../world/slice.js';
import { setModelDevice } from '../render/boxmodel.js';
import { encodePng } from '../util/png.js';
import { runFrameHooks, runTickHooks, runKeyHooks, runChatHooks, runHudHooks } from '../modules/game-api.js';
import { renderHost } from '../modules/render-host.js';

const TICK_MS = 50;

function attributeValue(prop) {
  let v = prop.value;
  for (const m of prop.modifiers) if (m.operation === 0) v += m.amount;
  let base = v;
  for (const m of prop.modifiers) if (m.operation === 1) v += base * m.amount;
  for (const m of prop.modifiers) if (m.operation === 2) v *= 1 + m.amount;
  return v;
}

export class Game {
  constructor(assets, settings, device, {deferStart=false}={}) {
    this.assets = assets;
    this.settings = settings;
    this.device = device;
    setModelDevice(device);
    setTranslator((k, a) => assets.translate(k, a));

    this.input = new Input(settings);
    this.gui = new Gui(device, assets);
    this.gui.guiScaleSetting = settings.guiScale;
    this.applyLanguage();
    this.gui.resize();
    this.items = new Items(assets);
    this.accounts = new Accounts(settings);
    this.renderer = new Renderer(device, assets);
    // Modules can replace the renderer (render-host) or attach it live.
    renderHost.attach(this.renderer);
    window.__mcRenderer = this.renderer;
    globalThis.__mcRenderer = this.renderer;
    this.renderer.renderDistance = settings.renderDistance;
    this.renderer.gamma = settings.gamma;
    this.sound = new SoundManager(this);
    this.screens = new ScreenManager(this);
    this.hud = new Hud(this);
    this.touch = new TouchControls(this);
    this.gamepad = new GamepadControls(this);
    this.itemRenderer = new ItemRenderer(this);
    this.entityRenderer = new EntityRenderer(this);
    this.eaglerTextures = null; // upgraded when the multiplayer module loads
    import('../modules/runtime.js').then(({ loadModule }) => loadModule('multiplayer')).then(({ mod }) => { this.eaglerTextures = new mod.EaglerTextures(this); }).catch(() => {});
    this.handRenderer = new HandRenderer(this);
    this.tileRenderer = new TileEntityRenderer(this);
    this.renderer.breakContext=()=>({world:this.world,tileRenderer:this.tileRenderer,tileProps:this.tileProps,alternatives:this.settings.blockAlternatives!==false,fancy:!!(this.settings.fancyGraphics&&this.settings.fuzzyLeaves!==false)});
    this.commandBlocks = new Map(); // "x,y,z" -> command block tile entity data
    this.pistons = new Pistons(this);
    this.serverPacks = new ServerPacks(this);
    this.postEffects = new PostEffects(this);
    this.shaderPack = new ShaderPackFinal(this);
    this.particles = new Particles(this);
    this.debugLines = new DebugLines(this);
    this.borderRenderer = new BorderRenderer(this,{mode:'classic',fadeAtEntity:true});
    this.weather = new Weather(this);
    this.renderer.drawEntities = (d, camRot) => this.entityRenderer.draw(d, camRot);
    this.renderer.columnLoaded = (cx, cz) => !!this.world.getChunk(cx, cz);
    this.renderer.columnRevision = () => this.world._gen;
    this.renderer.opaqueAt = (x, y, z) => { const b = blocks[this.world.getState(Math.floor(x), Math.floor(y), Math.floor(z)) >> 4]; return !!(b && b.opaque); };
    platform().on('resize', () => { this.gui.resize(); this.renderer.resize(); });

    this.world = new World();
    this.world.selectionProvider = (state, x, y, z) => this.selectionBox(state, x, y, z);
    this.player = new LocalPlayer();
    this.player.onStep = (x, y, z, state) => this.sound.playStep(x, y, z, state, [this.player.x, this.player.y, this.player.z]);
    this.player.onFall = (dmg, state) => this.sound.playFall(dmg, this.player.x, this.player.y, this.player.z, state);
    this.player.onWaterEnter = () => this._waterSplash();
    this.player.onSwim = (vol) => this.sound.playAtPlayer('game.player.swim', vol, 1 + (Math.random() - Math.random()) * 0.4);
    this.entities = new EntityManager(this);
    this.scoreboard = new Scoreboard(this);
    this.inventory = new Inventory(this);
    this.interaction = new Interaction(this);
    this.conn = null;
    this.reset();

    this._setupWorker();
    this._setupWorldListeners();
    this.applyGraphicsSettings(true);
    this.input.on('key', (e) => this.onKey(e));
    this.input.on('char', (c) => this.screens.onChar(c));
    this.input.on('mouse', (e) => this.onMouse(e));
    this.input.on('wheel', (d) => this.screens.onWheel(d));
    this.input.on('lock', (l) => this.onLockChange(l));
    this.input.on('move', () => this.screens.onMove());

    this.profiler = new Profiler();
    this.frameTimes = new Float32Array(240); // lagometer (FrameTimer)
    this.frameTimeIndex = 0;
    this.showHitboxes = false;
    this.showProfiler = false;
    this.showLagometer = false;
    platform().on('blur', () => {
      // GameSettings.pauseOnLostFocus (F3+P)
      if (this.settings.pauseOnLostFocus !== false && this.inWorld && !this.screens.current) this.screens.open(new PauseScreen(this));
    });
    this.lastFrame = platform().now();
    this.tickAccumulator = 0;
    this.partial = 0;
    this.fps = 0;
    this.frames = 0;
    this.fpsTimer = platform().now();
    if(!deferStart)platform().requestFrame((t) => this.frame(t));
  }

  reset() {
    this.connected = false;
    this.inWorld = false;
    this.entityId = 0;
    this.gameMode = 0;
    this.dimension = 0;
    this.difficulty = 1;
    this.levelType = 'default';
    this.reducedDebug = false;
    this.health = 20;
    this.prevHealth = 20;
    this.food = 20;
    this.saturation = 5;
    this.xpBar = 0;
    this.xpLevel = 0;
    this.xpTotal = 0;
    this.heldSlot = 0;
    this.spawnPos = null;
    this.doneLoadingTerrain = false;
    this.lastReported = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, sneak: false, sprint: false };
    this.positionUpdateTicks = 0;
    this.thirdPerson = 0;
    this.hideGui = false;
    this.showDebug = false;
    this.effects = new Map();
    this.dead = false;
    this.ticks = 0;
    this.worldBorder = new WorldBorder(()=>Math.floor(platform().now()),{legacyTime:true,legacyBounds:true,collisionMode:'legacy'});
    if(this.world)this.world.worldBorder=this.worldBorder;
    this.cameraEntity = null;
    this.ridingEntityId = -1;
    this.pendingTeleport = false;
    this.hurtTime = 0;
    this.lastDamageTime = 0;
    this.portalTime = 0;
    this.fovModifier = 1;
    this.prevFovModifier = 1;
    this.sleeping = false;
    this.horseJumpCounter = 0;
    this.horseJump = undefined;
    this.inventoryOpen = false;
    this.window = null;
    if (this.inventory) this.inventory.reset();
    if (this.player) {
      const p = new LocalPlayer();
      p.onStep = this.player.onStep;
      p.onWaterEnter = this.player.onWaterEnter;
      p.onFall = this.player.onFall;
      p.onSwim = this.player.onSwim;
      this.player = p;
    }
  }

  // TextureCompass.updateCompass / TextureClock.updateAnimation: needle and dial follow the world, with
  // vanilla's damped swing. Returns the atlas entries that changed.
  _updateCompassClock() {
    const atlas = this.assets.atlas, out = [];
    const surface = this.dimension === 0;
    const cs = this._compass || (this._compass = { angle: 0, delta: 0, clock: 0, clockDelta: 0 });
    const n = atlas.frameCount('item/compass') || atlas.frameCount('items/compass');
    if (n) {
      let d0 = 0;
      if (this.inWorld) {
        if (surface) {
          const sp = this.spawnPos || { x: 0, z: 0 };
          const d1 = sp.x - this.player.x, d2 = sp.z - this.player.z;
          const yaw = ((this.player.yaw % 360) + 360) % 360;
          d0 = -((yaw - 90) * Math.PI / 180 - Math.atan2(d2, d1));
        } else d0 = Math.random() * Math.PI * 2;
      }
      let d3 = d0 - cs.angle;
      while (d3 < -Math.PI) d3 += Math.PI * 2;
      while (d3 >= Math.PI) d3 -= Math.PI * 2;
      d3 = Math.max(-1, Math.min(1, d3));
      cs.delta += d3 * 0.1;
      cs.delta *= 0.8;
      cs.angle += cs.delta;
      const e = atlas.setFrame(atlas.entries.has && atlas.entries.has('item/compass') ? 'item/compass' : 'items/compass', Math.floor((cs.angle / (Math.PI * 2) + 1) * n) % n);
      if (e) out.push(e);
    }
    const m = atlas.frameCount('item/clock') || atlas.frameCount('items/clock');
    if (m) {
      let d0 = 0;
      if (this.inWorld) d0 = surface ? celestialAngle(this.world.timeOfDay, 1) : Math.random();
      let d1 = d0 - cs.clock;
      while (d1 < -0.5) d1 += 1;
      while (d1 >= 0.5) d1 -= 1;
      d1 = Math.max(-1, Math.min(1, d1));
      cs.clockDelta += d1 * 0.1;
      cs.clockDelta *= 0.8;
      cs.clock += cs.clockDelta;
      const e = atlas.setFrame(atlas.entries.has && atlas.entries.has('item/clock') ? 'item/clock' : 'items/clock', Math.floor((cs.clock + 1) * m) % m);
      if (e) out.push(e);
    }
    return out;
  }

  // F3 + key combinations (Minecraft.runTick). Returns true when the key was used.
  _debugCombo(e) {
    const s = this.settings;
    switch (e.code) {
      case 'KeyA': // reload all chunks (RenderGlobal.loadRenderers)
        for (const c of this.world.chunks.values()) for (let y = 0; y < 24; y++) this._markSectionDirty(c.x,y,c.z);
        return true;
      case 'KeyB': this.showHitboxes = !this.showHitboxes; return true; // RenderManager.setDebugBoundingBox
      case 'KeyD': this.hud.clearChat(); return true;
      case 'KeyF': // render distance +1 (Shift: -1)
        s.renderDistance = Math.max(2, Math.min(32, s.renderDistance + (e.shift ? -1 : 1)));
        this.renderer.renderDistance = s.renderDistance;
        s.save();
        if (this.inWorld) this.sendSettings();
        return true;
      case 'KeyH': s.advancedItemTooltips = !s.advancedItemTooltips; s.save(); return true;
      case 'KeyP': s.pauseOnLostFocus = s.pauseOnLostFocus === false; s.save(); return true;
      case 'KeyS': case 'KeyT': this.reloadResources().catch((err) => console.error(err)); return true; // refreshResources
      default: return false;
    }
  }

  // "Super Secret Settings..." (EntityRenderer.activateNextShader): the next of shaderResourceLocations, then none.
  // Only while viewing as a player; the shaders this client cannot run (post.js) are skipped.
  cycleSuperSecret() {
    if (!this.inWorld) return;
    if (this.cameraEntity != null) { const e = this.entities.get(this.cameraEntity); if (!e || e.kind !== 'player') return; }
    const n = SUPER_SECRET.length;
    let i = this.superSecretIndex ?? n;
    do { i = (i + 1) % (n + 1); } while (i !== n && !SUPER_SECRET_SUPPORTED.includes(SUPER_SECRET[i]));
    this.superSecretIndex = i;
    this.superSecret = i === n ? null : SUPER_SECRET[i];
    this.shadersOff = false; // loadShader: useShader = true
  }

  // Font flags for the current language (LanguageManager.isCurrentLocaleUnicode / isCurrentLanguageBidirectional)
  applyLanguage() {
    const f = this.gui.font;
    f.unicode = !!(this.assets.langUnicode || this.settings.forceUnicodeFont);
    f.bidi = !!this.assets.langBidi;
    this.gui.resize(); // ScaledResolution reads the font's Unicode flag every frame
  }

  // Switch language (GuiLanguage): reload the strings, update the font and tell the server
  async setLanguage(code) {
    const c = await this.assets.loadLanguage(code);
    this.settings.language = c;
    this.settings.save();
    this.applyLanguage();
    if (this.inWorld) this.sendSettings();
    return c;
  }

  // Swap the graphics API in place (WebGPU -> WebGL 2 after a lost device).
  // The world, player, inventory, connection and screens stay; only the
  // device-bound resources and render passes are rebuilt on the new device.
  async replaceGraphicsDevice(device) {
    if (!device || device === this.device) return;
    const oldRenderer = this.renderer;
    const oldParticles = this.particles;
    const oldWeather = this.weather;
    this._graphicsSwitching = true;
    try {
      this.device = device;
      setModelDevice(device);
      this.assets?.replaceDevice(device);
      try { resetTouchTextures(); } catch {}
      this.gui = new Gui(device, this.assets);
      this.gui.guiScaleSetting = this.settings.guiScale;
      this.applyLanguage();
      this.gui.resize();
      const r = new Renderer(device, this.assets);
      r.batchPool = this.worker;
      r.renderDistance = this.settings.renderDistance;
      r.gamma = this.settings.gamma;
      if (oldRenderer) {
        r.dimension = oldRenderer.dimension;
        r.camPos = oldRenderer.camPos;
        r.fov = oldRenderer.fov;
        r.aspect = oldRenderer.aspect;
      }
      r.breakContext = () => ({ world: this.world, tileRenderer: this.tileRenderer, tileProps: this.tileProps, alternatives: this.settings.blockAlternatives !== false, fancy: !!(this.settings.fancyGraphics && this.settings.fuzzyLeaves !== false) });
      r.drawEntities = (d, camRot) => this.entityRenderer.draw(d, camRot);
      r.columnLoaded = (cx, cz) => !!this.world.getChunk(cx, cz);
      r.columnRevision = () => this.world._gen;
      r.opaqueAt = (x, y, z) => { const b = blocks[this.world.getState(Math.floor(x), Math.floor(y), Math.floor(z)) >> 4]; return !!(b && b.opaque); };
      this.renderer = r;
      renderHost.attach(r);
      window.__mcRenderer = r;
      globalThis.__mcRenderer = r;
      // The HUD keeps its chat/title state; only its cached fire mesh is GPU-bound.
      if (this.hud) { this.hud._fireMesh = null; this.hud._fireUV = null; }
      this.itemRenderer = new ItemRenderer(this);
      this.entityRenderer = new EntityRenderer(this);
      this.handRenderer = new HandRenderer(this);
      this.tileRenderer = new TileEntityRenderer(this);
      this.postEffects = new PostEffects(this);
      this.shaderPack = new ShaderPackFinal(this);
      const particleList = oldParticles?.list;
      const emitters = oldParticles?.explosionEmitters;
      this.particles = new Particles(this);
      if (particleList) this.particles.list = particleList;
      if (emitters) this.particles.explosionEmitters = emitters;
      this.debugLines = new DebugLines(this);
      this.borderRenderer = new BorderRenderer(this, { mode: 'classic', fadeAtEntity: true });
      this.weather = new Weather(this);
      if (oldWeather) {
        this.weather.updateCount = oldWeather.updateCount;
        this.weather.rainSoundCounter = oldWeather.rainSoundCounter;
      }
      this.shaderLibrary = new ShaderLibrary(this.shaderPack);
      try { await this.shaderLibrary.load(); } catch (e) { this.shaderPack.error = e.message; console.warn('Shader pack unavailable', e.message); }
      try { this.eaglerTextures?.clear(); } catch {}
      // Recreate mesh options and every loaded section on the new device.
      this._meshOptsKey = null;
      this.applyGraphicsSettings(true);
      if (this._meshUploads) this._meshUploads.length = 0;
      this.dirty?.clear();
      this.inFlight?.clear();
      this.meshedChunks?.clear();
      this._chunkWaitStart?.clear();
      for (const c of this.world?.chunks?.values() || []) {
        this.tileRenderer.scanChunk(c);
        for (let y = 0; y < 24; y++) this._markSectionDirty(c.x, y, c.z);
      }
    } finally {
      this._graphicsSwitching = false;
      this.lastFrame = platform().now();
    }
  }

  // Rebuild everything that depends on resource packs (textures, models, sounds, fonts)
  async reloadResources(progress) {
    this.assets.preloadWorldTextures=this.settings.preloadTextures!==false;
    await this.assets.loadResources(progress);
    this.eaglerTextures?.clear();
    this.applyLanguage();
    this.itemRenderer.reset();
    this.entityRenderer.reset();
    this.handRenderer.reset();
    this.tileRenderer.clear();
    this.pistons.clear();
    this.postEffects.clear();
    await this.sound.reload();await this.sound.preload();
    this.worker = this.assets.worker;
    this._setupWorker();
    this._meshOptsKey = null;
    this.applyGraphicsSettings(true);
    // Rebuild every loaded section with the new models / atlas
    this.renderer.clearSections();
    if(this._meshUploads)this._meshUploads.length=0;
    for (const c of this.world.chunks.values()) {
      for (let y = 0; y < 24; y++) this._markSectionDirty(c.x,y,c.z);
      this.tileRenderer.scanChunk(c);
    }
  }

  // ---------------------------------------------------------------- Worker / meshing

  _setupWorker() {
    this.worker = this.assets.worker;
    if (this.renderer) this.renderer.batchPool = this.worker;
    this.dirty = new DirtySections();
    this.inFlight = new Map();
    this.buildTokens = new Map(); this.buildSerial = 0;
    this.maxInFlightBase = 3 * (this.worker.size || 1) + 2;
    // High render distances queue tens of thousands of sections: raise the
    // lease ceiling so the pool stays saturated (capped at 64 to bound
    // memory + the lost-lease sweep).
    this.maxInFlight = this.maxInFlightBase;
    this._meshUploads=[];
    this.meshedChunks = new Set();
    this._chunkWaitStart = new Map();
    this.meshGen = (this.meshGen || 0) + 1;
    if (!this.tileProps) this.tileProps = new Map();
    // Extracted so a late-arriving upgraded pool (real workers replacing the
    // in-thread fallback) can share it: both pools feed the same queue and
    // both are filtered by the same gen/token checks.
    this._meshHandler = (e) => {
      const m = e.data;
      if (m.type === 'batch') {
        if (m.unsupported) this.renderer.failBatch?.(m.id, { unsupported: true });
        else if (m.failed || !m.blob) this.renderer.failBatch?.(m.id);
        else this.renderer.acceptBatch?.(m.id, m.blob);
        return;
      }
      if (m.type !== 'built') return;
      if (m.wm) this.meshWasm = m.wm;
      const key = m.x + ',' + m.y + ',' + m.z;
      if (m.gen !== this.meshGen || m.token !== this.buildTokens.get(key)) return;
      if (!this.world.getChunk(m.x,m.z) || this.dirty.has(key)){
        this.inFlight.delete(key);
        // Still dirty (re-dirtied while the build was in flight, e.g. a
        // neighbour chunk streamed in): the result is stale, but the key
        // was already popped from the build queue — re-queue it so the
        // section rebuilds instead of staying a hole until the camera moves.
        if (this.world.getChunk(m.x,m.z)) { this.dirty.delete(key); this.dirty.add(key); }
        return;
      }
      this._meshUploads.push(m);
      this._uploadsUnsorted = true;

    };
    this.worker.onmessage = (e) => this._meshHandler(e);
    this.meshStats = { builds: 0, ms: 0 };
  }

  // Adopt a real worker pool that finished booting after this world's meshing
  // already started on the in-thread fallback (cross-origin preview: the
  // direct module Worker URL throws, MeshPool degrades to LocalMeshWorker,
  // and assets.upgradeMeshPool swaps assets.worker ~seconds later — but the
  // game keeps posting every build to the main thread). The old pool keeps
  // its handler so its in-flight builds still land; new posts go to workers.
  _adoptMeshPool(pool) {
    if (!pool || pool === this.worker) return;
    this.worker = pool;
    if (this.renderer) this.renderer.batchPool = pool;
    pool.onmessage = (e) => this._meshHandler(e);
    this.maxInFlightBase = 3 * (pool.size || 1) + 2;
  }

  // Apply completed worker meshes within a per-frame upload budget. Keep each
  // lease until it is consumed so workers cannot flood the main thread queue.
  // The budget breathes with backlog: burst while catching up (bounded so a
  // 60fps frame still has headroom), 2ms steady-state to avoid stutter.
  _uploadMeshes(){
    const start=platform().now();let applied=0;
    const backlog=this._meshUploads?.length||0;
    const budget = backlog > 200 ? (this._uploadBudget ?? 4) : 2;
    // Cap sections per frame even in burst: a single GPU-heavy frame shows
    // up as a 1fps hitch in the lagometer (seen live at RD32).
    const maxApply = backlog > 200 ? (this._uploadMax ?? 16) : 64;
    // Nearest player first: with a per-frame cap and a deep backlog,
    // arrival order would apply far sections while near ones wait behind
    // them. Sort only when the cap actually binds AND new arrivals landed
    // since the last sort (a sorted queue stays sorted: shift() pops from
    // the front and nothing is reinserted) — sorting thousands of entries
    // every frame was pure overhead during flight.
    if (backlog > maxApply && this._uploadsUnsorted) {
      const c = this._lodCamera();
      const d2 = (m) => { const dx = m.x * 16 + 8 - c[0], dy = (m.y * 16 + 8 - c[1]) * 0.5, dz = m.z * 16 + 8 - c[2]; return dx * dx + dy * dy + dz * dz; };
      this._meshUploads.sort((a, b) => d2(a) - d2(b));
      this._uploadsUnsorted = false;
    }
    while(this._meshUploads?.length){
      if(applied>=maxApply||(applied&&platform().now()-start>=budget))break;
      const m=this._meshUploads.shift(),key=m.x+','+m.y+','+m.z;
      if(m.gen!==this.meshGen||m.token!==this.buildTokens.get(key))continue;
      this.inFlight.delete(key);
      if(!this.world.getChunk(m.x,m.z)||this.dirty.has(key)){
        // Same re-queue as the worker-arrival path: still dirty means it
        // needs a fresh build, and nothing else will schedule it.
        if(this.world.getChunk(m.x,m.z)){this.dirty.delete(key);this.dirty.add(key);}
        continue;
      }
      this.meshStats.builds++;this.meshStats.ms+=m.ms||0;
      this._chunkUpdatesCount=(this._chunkUpdatesCount||0)+1;
      this.renderer.setSectionMesh(m.x,m.y,m.z,m);
      // The arrival already carries its schedule-time LOD: recheck just this
      // section against the current camera (hysteresis still applies, so a
      // moving camera re-dirties it at most once per band crossing) instead
      // of invalidating the global LOD key — that forced _updateLod to
      // rescan every section on the next frame (~20ms/frame during flight).
      if ((this._lodFor(m.x, m.z, m.y) ? true : false) !== !!m.lod) this.dirty.add(key);
      applied++;
    }
  }

  // Forget all meshing state (world change)
  _resetMeshing() {
    if(this._meshUploads)this._meshUploads.length=0;
    this._uploadsUnsorted = false;
    this.renderer.clearSections();
    this.dirty.clear(); this.inFlight.clear(); this.meshedChunks.clear();
    this.buildTokens.clear();
    this.tileProps.clear();
    this.meshGen++;
  }

  _markSectionDirty(cx,sy,cz) {
    const chunk=this.world.getChunk(cx,cz);
    if(!chunk)return;
    const section=chunk.getSection?chunk.getSection(sy):chunk.sections[sy],key=cx+','+sy+','+cz;
    if(section&&section.nonAir!==0){this.dirty.add(key);return;}
    // Empty sections need no worker job, even if a light packet dirties them.
    // Cancel the old lease as well, so a late worker result cannot restore geometry.
    this.dirty.delete(key);this.inFlight.delete(key);this.buildTokens.delete(key);
    this.playerAffectedSections?.delete(key);this.renderer.removeSection(key);
  }

  // Console-only diagnostics, also reachable in bundled/offline clients.
  microprofile(options) { return capturePerformance(this,options); }

  _setupWorldListeners() {
    const w = this.world;
    w.on('chunkLoaded', (c, bitMap, groundUp) => {
      this.renderer.invalidateVisibility();
      void bitMap; void groundUp;
      for (let y = 0; y < 24; y++) this._markSectionDirty(c.x,y,c.z);
      this.tileRenderer.scanChunk(c);
      // Neighbours that were already meshed need their edges rebuilt
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nk = (c.x + dx) + ',' + (c.z + dz);
        if (this.meshedChunks.has(nk)) {
          const n = w.getChunk(c.x + dx, c.z + dz);
          if (n) for (let y = 0; y < 24; y++) if (n.getSection(y)) this.dirty.add(n.x + ',' + y + ',' + n.z);
        }
      }
    });
    w.on('chunkUnloaded', (c) => {
      this.renderer.invalidateVisibility();
      this.renderer.removeChunk(c.x, c.z);
      this.meshedChunks.delete(c.x + ',' + c.z);
      for (let y = 0; y < 24; y++) { const key=c.x+','+y+','+c.z;this.dirty.delete(key);this.inFlight.delete(key);this.buildTokens.delete(key); }
      this.tileRenderer.removeChunk(c.x, c.z);
    });
    w.on('sectionDirty', (cx, sy, cz) => {
      if (!w.getChunk(cx, cz)) return;
      this._markSectionDirty(cx,sy,cz);
    });
    // World.getCollidingBoundingBoxes' entity part: boats are solid to every mover (getCollisionBoundingBox), and a
    // moving boat also collides with every other entity (EntityBoat.getCollisionBox). The mover's vehicle and rider
    // are skipped.
    w.movingCollider = (bb, out) => this.pistons.collision(bb, out);
    w.entityCollider = (bb, mover) => {
      const out = [];
      const self = mover.entity || null; // the boat being simulated, or null for the player
      const g = [bb[0] - 0.25, bb[1] - 0.25, bb[2] - 0.25, bb[3] + 0.25, bb[4] + 0.25, bb[5] + 0.25];
      for (const e of this.entities.map.values()) {
        if (e === self || e.dead) continue;
        if (self ? e.riding === self.id : e.id === this.ridingEntityId) continue;
        if(e.kind!=='boat'&&!(self&&self.kind==='boat'))continue;
        const hw = (e.width || 0) / 2;
        if(e.kind!=='boat'&&hw<=0)continue;
        const eb = [e.x - hw, e.y, e.z - hw, e.x + hw, e.y + (e.height || 0), e.z + hw];
        if (!(eb[3] > g[0] && eb[0] < g[3] && eb[4] > g[1] && eb[1] < g[4] && eb[5] > g[2] && eb[2] < g[5])) continue;
        if (eb[3] > bb[0] && eb[0] < bb[3] && eb[4] > bb[1] && eb[1] < bb[4] && eb[5] > bb[2] && eb[2] < bb[5]) out.push(eb);
      }
      return out;
    };
    w.on('blockChanged', (x, y, z, oldState, newState) => {
      this.pistons.onBlockChanged(x, y, z);
      this.tileRenderer.onBlockChanged(x, y, z, oldState, newState);
    });
  }

  // Graphics options that affect meshing (fancy leaves, smooth lighting)
  applyGraphicsSettings(initial = false) {
    const s = this.settings;
    if(this._distantTextures===false&&s.animateDistantTextures!==false&&this.assets.atlasTexture)this.device.updateTexture(this.assets.atlasTexture,this.assets.atlas.data);
    this._distantTextures=s.animateDistantTextures!==false;
    // Minimum and Maximum smooth lighting render the same in 1.8.9 (only 'ambient occlusion on' is checked)
    const opts = { lodFastLeaves: !!s.lodFastLeaves, fancy: !!(s.fancyGraphics && s.fuzzyLeaves !== false), smooth: (s.smoothLighting | 0) > 0 ? 2 : 0, alt: s.blockAlternatives !== false };
    this.assets.setMipmapLevels(s.mipmapLevels === undefined ? 4 : s.mipmapLevels);
    platform().vsync = s.enableVsync !== false;
    const key = JSON.stringify(opts);
    if (key === this._meshOptsKey) return;
    this._meshOptsKey = key;
    this.worker.postMessage({ type: 'options', options: opts });
    if (!initial) {
      for (const c of this.world.chunks.values()) for (let y = 0; y < 24; y++) this._markSectionDirty(c.x,y,c.z);
    }
  }

  _lodCamera() {
    return this.renderer.camPos || [this.player.x, this.player.y, this.player.z];
  }

  _lodFor(cx, cz, sy = 0) {
    const previous = !!this.renderer.sections.get(sectionKey(cx,sy,cz))?.lod;
    return sectionLod(this.settings, this._lodCamera(), cx, sy, cz, previous);
  }

  // Recheck when the camera crosses a 4-block grid (not block boundaries) and
  // only on camera/settings change — never on mesh arrival (new sections get
  // correct LOD at schedule time via _lodFor). The lod flip itself carries a
  // ±4 hysteresis band, so a recheck delayed by up to 4 blocks of travel only
  // extends the previous LOD briefly: no oscillation, no pop. The old
  // per-block key re-scanned every meshed section per block moved (~16k
  // sectionLod evals × 20/s while flying ≈ 50ms/frame).
  _updateLod() {
    const camera = this._lodCamera(),distance=lodDistance(this.settings);
    if(distance===0&&this._lodKey==='disabled')return;
    const key = distance===0?'disabled':Math.floor(camera[0]/4) + ',' + Math.floor(camera[1]/4) + ',' + Math.floor(camera[2]/4) + ',' + distance;
    if (key === this._lodKey) return;
    this._lodKey = key;
    for (const section of this.renderer.sections.values()) {
      if (section.lod !== sectionLod(this.settings,camera,section.cx,section.sy,section.cz,section.lod)) this.dirty.add(section.cx + ',' + section.sy + ',' + section.cz);
    }
  }

  // Main-thread buried-section test (same predicate as the mesher fast
  // path): all-opaque section + all-opaque ±1 shell ⇒ zero faces in either
  // direction, so only the occlusion vis matters. Evaluated on raw chunk
  // data — no slice alloc, no worker roundtrip, no GPU upload. Returns the
  // vis graph, or null when the section must mesh normally.
  _buriedVis(chunk, cx, sy, cz) {
    if (chunk && chunk.sections263) return null; // native 26.3 path uses the native mesher
    const sec = chunk.getSection ? chunk.getSection(sy) : chunk.sections[sy];
    if (!sec || !sec.blocks) return null;
    const blk = sec.blocks;
    for (let i = 0; i < 4096; i++) { const b = blocks[blk[i] >> 4]; if (!b || !b.opaque) return null; }
    const layerOk = (arr, idx) => { const b = blocks[arr[idx] >> 4]; return !!b && b.opaque; };
    // vertical shell (same column; world edge ⇒ sky/void ⇒ not buried)
    if (sy >= 23) return null;
    const topS = (chunk.getSection ? chunk.getSection(sy + 1) : chunk.sections[sy + 1]);
    if (!topS || !topS.blocks) return null;
    for (let z = 0; z < 16; z++) for (let x = 0; x < 16; x++) if (!layerOk(topS.blocks, (z << 4) | x)) return null;
    if (sy <= 0) return null;
    const botS = (chunk.getSection ? chunk.getSection(sy - 1) : chunk.sections[sy - 1]);
    if (!botS || !botS.blocks) return null;
    for (let z = 0; z < 16; z++) for (let x = 0; x < 16; x++) if (!layerOk(botS.blocks, 3840 | (z << 4) | x)) return null;
    // horizontal shell (neighbour chunks are loaded: the caller checked)
    const w = this.world;
    const sides = [[1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1]];
    for (const [dx, dz] of sides) {
      const nc = w.getChunk(cx + dx, cz + dz);
      if (!nc) return null;
      const ns = nc.getSection ? nc.getSection(sy) : nc.sections[sy];
      if (!ns || !ns.blocks) return null;
      const nb = ns.blocks;
      for (let y = 0; y < 16; y++) for (let i = 0; i < 16; i++) {
        let idx;
        if (dx === 1) idx = (y << 8) | (i << 4) | 0;
        else if (dx === -1) idx = (y << 8) | (i << 4) | 15;
        else if (dz === 1) idx = (y << 8) | i;
        else idx = (y << 8) | (15 << 4) | i;
        if (!layerOk(nb, idx)) return null;
      }
    }
    return computeVisibility(blk, !!this.settings.fancyGraphics);
  }

  // Far-underground skip (RD96 rung): LOD sections entirely below the
  // heightmap on all 5 sides cannot show any face from outside — top is
  // capped by rock above, sides by neighbouring columns' rock. Caves inside
  // stay hidden until the camera comes within LOD range (sectionLod flips
  // lod off and _updateLod re-dirties the section for a full mesh). Uses
  // only heightMaps + raw blocks: no slice, no worker, no upload.
  // Returns {vis} when safely empty, null when the section must mesh.
  _farHidden(chunk, cx, sy, cz, isLod) {
    if (!isLod) return null;
    try {
      const hm = chunk && chunk.heightMap;
      if (!hm) return null;
      let mm = chunk._farMM;
      if (!mm) {
        let mn = 320, mx = -64;
        for (let i = 0; i < 256; i++) { const h = hm[i]; if (h < mn) mn = h; if (h > mx) mx = h; }
        mm = chunk._farMM = { mn, mx };
      }
      const mn = mm.mn, mx = mm.mx;
      const bot = sy * 16 + MIN_Y, top = bot + 15;
      if (bot >= mx) return null;
      if (top >= mx) return null;
      if (top >= mn) return null;
      const w = this.world;
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nc = w.getChunk(cx + dx, cz + dz);
        if (!nc || !nc.heightMap) return null;
        let nmm = nc._farMM;
        if (!nmm) {
          let nmn = 320, nmx = -64;
          const nhm0 = nc.heightMap;
          for (let i = 0; i < 256; i++) { const h = nhm0[i]; if (h < nmn) nmn = h; if (h > nmx) nmx = h; }
          nmm = nc._farMM = { mn: nmn, mx: nmx };
        }
        if (nmm.mn <= top) return null;
      }
      const sec = chunk.getSection ? chunk.getSection(sy) : chunk.sections[sy];
      if (!sec || !sec.blocks) return null;
      return { vis: computeVisibility(sec.blocks, !!this.settings.fancyGraphics) };
    } catch { return null; }
  }

  _scheduleMeshes() {
    // A real pool that finished its blob-boot after world entry replaces the
    // in-thread fallback (see _adoptMeshPool). Reference-compare is free.
    const livePool = this.assets?.worker;
    if (livePool && livePool !== this.worker && (livePool.size || 0) > (this.worker?.size || 0)) this._adoptMeshPool(livePool);
    trimMeshResidency(this,this._lodCamera());
    if(this._meshUploads?.length)this._uploadMeshes();
    // Self-tuning catch-up budgets: powerful hardware spends its headroom
    // to drain huge RD backlogs fast, weak devices stay at stutter-free
    // floors. Retuned once a second from measured fps (not from backlog
    // size, which lies during steady exploration).
    const nowT = platform().now();
    if (!this._meshTuneT || nowT - this._meshTuneT > 1000) {
      this._meshTuneT = nowT;
      const fps = this.fps || 60;
      this._postBudget = this._postBudget ?? 4;
      this._uploadMax = this._uploadMax ?? 16;
      this._uploadBudget = this._uploadBudget ?? 4;
      if (fps >= 57) {
        this._postBudget = Math.min(12, this._postBudget + 2);
        this._uploadBudget = Math.min(8, this._uploadBudget + 1);
        this._uploadMax = Math.min(48, this._uploadMax + 8);
      } else if (fps < 50) {
        this._postBudget = Math.max(2, this._postBudget - 2);
        this._uploadBudget = Math.max(2, this._uploadBudget - 1);
        this._uploadMax = Math.max(8, this._uploadMax - 8);
      } else {
        this._postBudget = Math.max(4, this._postBudget - 1);
        this._uploadMax = Math.max(16, this._uploadMax - 4);
      }
    }
    // Effective lease ceiling breathes with backlog + render distance so a
    // large RD keeps every mesh worker saturated during catch-up.
    const rdNow = this.settings.renderDistance || 8;
    const backlog = this.dirty?.size || 0;
    this.maxInFlight = Math.min(96, (this.maxInFlightBase || 8)
      + (rdNow > 32 ? 24 : rdNow > 16 ? 8 : 0)
      + (backlog > 4000 ? 24 : backlog > 1000 ? 12 : 0));
    const started=platform().now();let posted=0;
    const postBudget = backlog > 200 ? (this._postBudget ?? 4) : 2;
    // A lost lease must become dirty again, including when the pool is full.
    // (MESH LEASE FIX: the worker queue wait can far exceed 10s under backlog
    // — LocalMeshWorker drains ~1/s in heavy terrain — so a fixed lease
    // mass-expires, invalidating tokens; every arrival then drops and reposts,
    // a death spiral (builds frozen, dirty ~1200 forever). Scale with backlog;
    // lost-lease recovery still happens, just later.)
    const leaseMs=Math.max(10000,(this.dirty?.size||0)*150);
    for(const [key,time] of this.inFlight)if(started-time>leaseMs){this.inFlight.delete(key);this.buildTokens.delete(key);this.dirty.add(key);}
    this._updateLod();
    if (!this.dirty.size || this.inFlight.size >= this.maxInFlight) return;
    const camera = this._lodCamera();
    const px = camera[0] / 16, py = camera[1] / 16, pz = camera[2] / 16;
    const rd = rdNow + 1;
    const queue=this.dirty.prioritized(px,py,pz,rd),deferred=[];
    let inspected=0;
    try { for(;;){
      if(this.inFlight.size>=this.maxInFlight||inspected&&platform().now()-started>=postBudget)break;
      const entry=queue.pop();if(!entry)break;
      const [key,cx,sy,cz]=entry;inspected++;
      if(this.inFlight.has(key)){deferred.push(entry);continue;}
      const chunk=this.world.getChunk(cx,cz),sec=chunk&&(chunk.getSection?chunk.getSection(sy):chunk.sections[sy]);
      if(!sec||sec.nonAir===0){this.dirty.delete(key);this.inFlight.delete(key);this.buildTokens.delete(key);this.renderer.removeSection(key);continue;}
      let ready=true;
      for(const [dx,dz] of [[1,0],[-1,0],[0,1],[0,-1]])if(!this.world.getChunk(cx+dx,cz+dz)){
        const column=cx+','+cz,age=this._chunkWaitStart.get(column);
        if(age===undefined){this._chunkWaitStart.set(column,platform().now());ready=false;}
        else if(platform().now()-age<1500)ready=false;
        break;
      }
      if(!ready){deferred.push(entry);continue;}
      // Fully-buried sections resolve on the spot (vis-only, no slice, no
      // worker, no upload) — same predicate as the mesher fast path.
      const lodFlag = this._lodFor(cx, cz, sy);
      const buried = this._buriedVis(chunk, cx, sy, cz);
      if (buried) {
        this.dirty.delete(key);this.inFlight.delete(key);this.buildTokens.delete(key);
        this.meshedChunks.add(cx + ',' + cz);
        this.renderer.setSectionMesh(cx, sy, cz, { vis: buried, lod: lodFlag });
        this._chunkUpdatesCount=(this._chunkUpdatesCount||0)+1;
        continue;
      }
      // Far-underground sections (LOD + below heightmaps all around) are
      // invisible from outside: vis-only, no slice/worker/upload.
      const farHidden = this._farHidden(chunk, cx, sy, cz, lodFlag);
      if (farHidden) {
        this.dirty.delete(key);this.inFlight.delete(key);this.buildTokens.delete(key);
        this.meshedChunks.add(cx + ',' + cz);
        this.renderer.setSectionMesh(cx, sy, cz, { vis: farHidden.vis, lod: lodFlag });
        this._chunkUpdatesCount=(this._chunkUpdatesCount||0)+1;
        continue;
      }
      this.dirty.delete(key);
      this.inFlight.set(key, platform().now());
      this.meshedChunks.add(cx + ',' + cz);
      // LOD sections skip tile props (flower pots etc. are sub-pixel past
      // 128 blocks; avoids a full tileProps scan per far section) — the
      // section re-meshes with props on approach via _updateLod.
      const slice = buildSlice(this.world, cx, sy, cz, lodFlag ? null : this.tileProps);
      const token=++this.buildSerial;this.buildTokens.set(key,token);
      this.worker.postMessage({ type: 'build', gen: this.meshGen, token, slice, lod: lodFlag }, [slice.states.buffer, slice.light.buffer, slice.biomes.buffer]);
      posted++;
    }}finally{for(const entry of deferred)if(this.dirty.has(entry[0]))queue.add(entry);}

  }

  // ---------------------------------------------------------------- Connection

  // Connect as the active account (or as an explicit offline username)
  async connect(host, port, username = null, entry = null) {
    this.disconnect(true);
    const local = !!(entry && entry.type === 'local');
    const attempt=this.connectAttempt=(this.connectAttempt||0)+1;
    this.reset();
    this.serverAddress = { host, port };
    this.screens.open(new ConnectingScreen(this, host, port));
    let auth = null;
    if (!username) {
      let acc = this.accounts.active();
      // Eaglercraft servers log in by name only (no Mojang session check)
      if (acc.type === 'microsoft' && !local && !isEaglerAddress(host)) {
        try { acc = await this.accounts.ensureFresh(acc); } catch (e) {
          if(attempt!==this.connectAttempt)return;
          this.screens.open(new DisconnectedScreen(this, tr('disconnect.loginFailed'), e.message));
          return;
        }
        auth = { accessToken: acc.accessToken, uuid: acc.uuid };
      }
      username = acc.name;
    }
    if(attempt!==this.connectAttempt)return;
    this.username = username;
    let ConnectionClass = null;
    try {
      const { loadModule } = await import('../modules/runtime.js');
      const { mod } = await loadModule('multiplayer');
      ConnectionClass = mod.Connection;
    } catch (e) {
      if (attempt !== this.connectAttempt) return;
      this.screens.open(new DisconnectedScreen(this, tr('connect.failed'), e.message));
      return;
    }
    if (attempt !== this.connectAttempt) return;
    const conn = this.conn = new ConnectionClass(local ? { entry } : {});
    conn.on('control', (m) => this.onControl(m, conn));
    conn.on('packet', (p) => { if (this.conn === conn) this.handlePacket(p); });
    conn.on('modern_packet', (bytes) => { if (this.conn === conn) this.handleModernPacket(bytes); });
    conn.on('close', () => { if (this.conn === conn) this.onConnectionClosed(); });
    try {
      await conn.connect(host, port, username, auth);
    } catch (e) {
      if(this.conn!==conn)return;
      this.screens.open(new DisconnectedScreen(this, tr('connect.failed'), e.message));
    }
  }

  disconnect(silent = false, reason) {
    this.connectAttempt=(this.connectAttempt||0)+1;
    if (this.conn) {
      const c = this.conn;
      this.conn = null;
      c.close();
    }
    this.leaveWorld();
    if (!silent) this.screens.openMainMenu(reason);
  }

  // CommandBlockLogic.tryOpenEditCommandBlock (1.8): any creative player gets the GUI
  openCommandBlock(target) {
    if (this.gameMode !== 1) return false;
    if (target.pos) target.data = this.commandBlocks.get(target.pos.x + ',' + target.pos.y + ',' + target.pos.z) || null;
    this.screens.open(new CommandBlockScreen(this, target));
    return true;
  }

  // NetHandlerPlayClient.handleChangeGameState(5): a demo server's welcome screen (0) and control hints (101-103)
  onDemoMessage(value) {
    const s = this.settings, key = (k) => s.keyName(s.keys[k]);
    const say = (k, ...args) => this.hud.addChat(this.assets.translate(k, args), null, true);
    if (value === 0) import('../gui/screens/demo.js').then((m) => this.screens.open(new m.DemoScreen(this)));
    else if (value === 101) say('demo.help.movement', key('forward'), key('left'), key('back'), key('right'));
    else if (value === 102) say('demo.help.jump', key('jump'));
    else if (value === 103) say('demo.help.inventory', key('inventory'));
  }

  leaveWorld() {
    try { import('../modules/runtime.js').then(({ callWorldStop }) => callWorldStop()).catch(() => {}); } catch {}
    this.superSecret = null; // the next world's setRenderViewEntity drops the shader group
    this.commandBlocks.clear();
    this.eaglerTextures?.clear();
    this.inWorld = false;
    this.connected = false;
    this.world.clear();
    this._resetMeshing();
    this.entities.clear();
    this.tileRenderer.clear();
    this.pistons.clear();
    this.particles.clear();
    this.sound.stopAll();
    this.input.unlock();
    // Per-server state: tab list, teams, objectives/sidebar, header/footer, titles, action bar
    this.scoreboard.reset();
    this.hud.resetServerState();
    this.statValues = null; this.stats = null;
    if (this.serverPacks) this.serverPacks.clear();
  }

  onControl(m, conn) {
    if (this.conn !== conn) return;
    switch (m.type) {
      case 'status':
        if (this.screens.current instanceof ConnectingScreen) this.screens.current.status = m.key ? tr(m.key) : m.message;
        break;
      case 'login_success':
        this.connected = true;
        this.playerUuid = m.uuid;
        this.username = m.username;
        this.screens.open(new DownloadingTerrainScreen(this));
        break;
      case 'kicked':
        this.kickReason = chatToLegacy(m.reason);
        break;
      case 'error':
        this.lastError = m.message;
        break;
      default: break;
    }
  }

  onConnectionClosed() {
    const reason = this.kickReason || (this.lastError ? this.lastError : tr('disconnect.closed'));
    const title = this.inWorld || this.connected ? tr('disconnect.lost') : tr('connect.failed');
    this.conn = null;
    this.leaveWorld();
    this.kickReason = null;
    this.lastError = null;
    this.screens.open(new DisconnectedScreen(this, title, reason));
  }

  send(bytes) { if (this.conn) this.conn.send(bytes); }

  // 26.3 interaction packets on the modern wire; legacy 1.8 ids otherwise.
  sendBlockDig(status, x, y, z, face) {
    if (this.modernServer) this.send(unframedPlayerAction(status, x, y, z, face));
    else this.send(C.blockDig(status, x, y, z, face));
  }
  sendBlockPlace(x, y, z, face, item, cx, cy, cz) {
    if (this.modernServer) this.send(unframedUseItemOn(x, y, z, face, cx / 16, cy / 16, cz / 16));
    else this.send(C.blockPlace(x, y, z, face, item, cx, cy, cz));
  }
  sendHeldSlot(slot) {
    if (this.modernServer) this.send(unframedSetCarriedItem(slot));
    else this.send(C.heldItemSlot(slot));
  }
  sendCreativeSlot(slot, item) {
    if (!this.modernServer) { this.send(C.creativeSlot(slot, item)); return; }
    let id263 = null;
    if (item && item.id >= 0) {
      try { id263 = item263Data(item.id, item.damage || 0).id263; } catch { id263 = null; }
    }
    this.send(unframedSetCreativeSlot(slot, id263, item ? (item.count || 1) : 0));
  }
  sendArmAnimation() {
    if (this.modernServer) this.send(unframedPunch());
    else this.send(C.armAnimation());
  }
  sendUpdateSign(x, y, z, lines, side = 'front') {
    // Real 26.3 sign_update carries the SignTextSlot (0=back, 1=front);
    // old 1.8 servers/clients keep the legacy four-JSON-string packet.
    if (this.modernServer || (this.conn && this.conn.supportsSignUpdate263)) {
      this.send(unframedSignUpdate(x, y, z, lines, side));
    } else {
      this.send(C.updateSign(x, y, z, lines));
    }
  }
  // 26.3 item id for a legacy stack (needs ids263 data loaded once).
  async ensureModernIds263() {
    if (this._modernIds) return true;
    if (isIds263Ready()) { this._modernIds = true; return true; }
    if (this._modernIdsPromise) return this._modernIdsPromise;
    this._modernIdsPromise = (async () => {
      try {
        const get = async (n, file) => {
          if (this.assets && this.assets.data && this.assets.data[n]) return this.assets.data[n];
          if (typeof fetch !== 'function') return null;
          try {
            const base = (typeof document !== 'undefined' && document.baseURI) ? document.baseURI : location.href;
            const r = await fetch(new URL('data/' + file + '.json', base));
            return r.ok ? await r.json() : null;
          } catch { return null; }
        };
        const [blocks263, items263, entities263, defaults263, blocks18, items18] = await Promise.all([
          get('mc263-blocks', 'mc263-blocks'), get('mc263-items', 'mc263-items'),
          get('mc263-entities', 'mc263-entities'), get('mc263-item-defaults', 'mc263-item-defaults'),
          get('blocks', 'blocks'), get('items', 'items'),
        ]);
        if (!blocks263 || !items263) return false;
        if (defaults263) initItemDefaults263(defaults263);
        initIds263({ blocks263, items263, entities263, blocks18, items18 });
        if (entities263) initEntities263(entities263);
        this._modernIds = true;
        return true;
      } catch (e) { return false; } finally { this._modernIdsPromise = null; }
    })();
    return this._modernIdsPromise;
  }

  // ---------------------------------------------------------------- Packet handling

  handlePacket(p) {
    const h = this['on_' + p.name];
    if (h) {
      try { h.call(this, p); } catch (e) { console.error('Error handling', p.name, e); }
    }
  }

  // Single-mode 777 path: raw play bytes -> legacy-shaped events -> handlePacket.
  async handleModernPacket(bytes) {
    try {
      if (!this.modernBridge) {
        this.modernBridge = { queue: [bytes], ready: false, cache: new Map(), baseByName: null, statesData: null };
        const byName = new Map();
        for (const b of this.assets.data.blocks) byName.set(b.name, b.id);
        const [{ data }] = await Promise.all([loadStates(), this.ensureModernIds263()]);
        if (!this.modernBridge) return;
        Object.assign(this.modernBridge, { baseByName: byName, statesData: data, ready: true });
        this.modernServer = true;
        const q = this.modernBridge.queue;
        this.modernBridge.queue = null;
        for (const b of q) this.handleModernPacket(b);
        return;
      }
      if (!this.modernBridge.ready) { this.modernBridge.queue.push(bytes); return; }
      const r = new Reader(bytes);
      const id = r.varint();
      const out = decodeModernGamePacket(id, bytes.subarray(r.offset), this.modernBridge);
      if (!out) return;
      for (const s of out.send) this.send(s);
      for (const e of out.events) this.handlePacket(e);
    } catch (e) { console.warn('modern packet bridge failed', e); }
  }

  on__modern_disconnect() {
    this.onConnectionClosed();
  }

  on_keep_alive(p) { if (!this.modernServer) this.send(C.keepAlive(p.keepAliveId)); }

  on_login(p) {
    this.spawnPos=null;this.spawnAngle=0;
    this.worldBorder?.reset();
    resetPlayerView(this);
    this.interaction?.predictedDoors?.clear();
    this.eaglerTextures?.clear();
    // handleJoinGame always starts a new WorldClient (proxies may send another Join Game on server switch)
    if (this.inWorld) {
      this.world.clear();
      this._resetMeshing();
      this.entities.clear();
      this.tileRenderer.clear();
    this.pistons.clear();
    }
    this.entityId = p.entityId;
    this.selfMetadata = {};
    this.maxHealth = 20;
    if (this.gameMode !== (p.gameMode & 7)) this.previousGameMode = this.gameMode;
    this.gameMode = p.gameMode & 7;
    this.hardcore = !!(p.gameMode & 8);
    this.dimension = p.dimension;
    this.difficulty = p.difficulty;
    this.maxPlayers = p.maxPlayers;
    this.levelType = p.levelType;
    this.reducedDebug = p.reducedDebugInfo;
    this.world.setDimension(p.dimension);
    this.applyGameMode();
    this.inWorld = true;
    try { import('../modules/runtime.js').then(({ callWorldStart }) => callWorldStart()).catch(() => {}); } catch {}
    // 777 servers got client_information during config; the 1.8 settings +
    // MC|Brand packets below would be foreign ids on a modern wire.
    if (!p.modernJoin && !this.modernServer) {
      this.sendSettings();
      this.send(C.customPayload('MC|Brand', new Writer().string('vanilla').build()));
    }
  }

  sendSettings() {
    const s = this.settings;
    this.send(C.settings(this.assets.language || 'en_US', s.renderDistance, s.chatVisibility, s.chatColors, s.skinParts));
  }

  applyGameMode() {
    const gm = this.gameMode;
    const p = this.player;
    p.creative = gm === 1;
    p.spectator = gm === 3;
    p.allowFlying = gm === 1 || gm === 3;
    p.invulnerable = gm === 1 || gm === 3;
    if (gm === 3) p.flying = true;
    if (gm === 0 || gm === 2) p.flying = false;
  }

  captureNetwork(options) { return captureNetwork(this,options); }

  captureText(options) { return captureText(this,options); }


  on_chat(p) {
    this.hud.checkAchievement(p.message);
    const text = chatToLegacy(p.message);
    if (p.position === 2) this.hud.setActionBar(text);
    else {
      // Module chat hooks (api.onChat). Returning true swallows the line.
      let swallowed = false;
      try { swallowed = !!runChatHooks(text); } catch { swallowed = false; }
      if (!swallowed) this.hud.addChat(text, p.message);
    }
  }

  on_update_time(p) {
    this.world.worldAge = Number(p.age);
    let t = Number(p.time);
    this.world.doDaylightCycle = t >= 0;
    this.world.timeOfDay = Math.abs(t);
  }

  on_entity_equipment(p) { this.entities.setEquipment(p.entityId, p.slot, p.item); }

  on_spawn_position(p) { this.spawnPos = p.location; this.spawnAngle=p.angle??0; }

  on_update_health(p) {
    const wasAlive = this.health > 0;
    const healthKnown = this.player.healthInitialized !== false;
    this.player.healthInitialized = true;
    if (healthKnown && p.health < this.health) {
      this.hurtTime = 10;
      this.hud.healthFlash = this.ticks + 20;
    } else if (healthKnown && p.health > this.health) this.hud.healthFlash = this.ticks + 10;
    this.prevHealth = this.health;
    this.health = p.health;
    (this.selfMetadata??={})[PLAYER_DATA.healthIndex]=p.health;
    this.food = p.food;
    this.player.food = p.food;
    this.player.health = p.health;
    this.saturation = p.foodSaturation;
    if (this.health <= 0 && wasAlive) {
      this.dead = true;
      this.deathTick = this.ticks; // EntityLivingBase.deathTime counts from here
      this.screens.open(new DeathScreen(this, this.deathMessage));
    } else if (this.health > 0) this.dead = false;
  }

  on_respawn(p) {
    resetPlayerView(this);
    this.interaction?.predictedDoors?.clear();
    stopSleeping(this);
    if(this.screens.current instanceof SleepScreen)this.screens.close();
    if (p.dimension !== this.dimension) {
      this.worldBorder?.reset();
      this.spawnPos=null;this.spawnAngle=0;
      this.world.clear();
      this._resetMeshing();
      this.entities.clear();
      this.tileRenderer.clear();
    this.pistons.clear();
      this.doneLoadingTerrain = false;
      this.screens.open(new DownloadingTerrainScreen(this));
    }
    this.dimension = p.dimension;
    this.world.setDimension(p.dimension);
    this.difficulty = p.difficulty;
    if (this.gameMode !== (p.gamemode)) this.previousGameMode = this.gameMode;
    this.gameMode = p.gamemode;
    this.levelType = p.levelType;
    replaceRespawnPlayer(this,respawnPolicy(p));
    this.applyGameMode();
    this.dead = false;
    this.player.motionX = this.player.motionY = this.player.motionZ = 0;
    if (this.screens.current instanceof DeathScreen) this.screens.close();
  }

  on_position(p) {
    const pl = this.player;
    // NetHandlerPlayClient.handlePlayerPosLook (relative flags add to the current values, float angles)
    let x = p.x, y = p.y, z = p.z, yaw = Math.fround(p.yaw), pitch = Math.fround(p.pitch);
    if (p.flags & 1) x += pl.x; else pl.motionX = 0;
    if (p.flags & 2) y += pl.y; else pl.motionY = 0;
    if (p.flags & 4) z += pl.z; else pl.motionZ = 0;
    if (p.flags & 8) yaw = Math.fround(yaw + pl.yaw);
    if (p.flags & 16) pitch = Math.fround(pitch + pl.pitch);
    // Entity.setPositionAndRotation: setRotation keeps angle % 360
    pl.setPosition(x, y, z);
    pl.prevX = x; pl.prevY = y; pl.prevZ = z;
    pl.prevYaw = yaw; pl.prevPitch = pitch;
    pl.yaw = Math.fround(yaw % 360); pl.pitch = Math.fround(pitch % 360);
    // 777 servers get the teleport confirm from the bridge (accept_teleport);
    // the 1.8 position packet below would be a foreign id on a modern wire.
    if (!p.modern) this.send(C.positionLook(pl.x, pl.y, pl.z, pl.yaw, pl.pitch, false));
    // the last reported position stays: the next reported position is sent by _sendMovement
    if (!this.doneLoadingTerrain) {
      this.doneLoadingTerrain = true;
      pl.prevX = pl.x; pl.prevY = pl.y; pl.prevZ = pl.z;
      if (this.screens.current instanceof DownloadingTerrainScreen) this.screens.current.terrainReady = true;
    }
  }

  on_held_item_slot(p) {
    if (p.slot >= 0 && p.slot < 9) this.heldSlot = p.slot;
  }

  on_bed(p) {
    if (p.entityId === this.entityId) {
      startSleeping(this, p.location);
      this.screens.open(new SleepScreen(this));
      return;
    }
    this.entities.onBed(p);
  }

  on_animation(p) {
    if (p.entityId === this.entityId && p.animation === 2) {
      stopSleeping(this);
      if (this.screens.current instanceof SleepScreen) this.screens.close();
      return;
    }
    this.entities.onAnimation(p);
  }

  on_named_entity_spawn(p) { this.entities.spawnPlayer(p); }

  on_collect(p) { this.entities.onCollect(p); }

  on_spawn_entity(p) { this.entities.spawnObject(p); }

  on_spawn_entity_living(p) { this.entities.spawnMob(p); }

  on_spawn_entity_painting(p) { this.entities.spawnPainting(p); }

  on_spawn_entity_experience_orb(p) { this.entities.spawnXpOrb(p); }

  on_entity_velocity(p) {
    if (p.entityId === this.entityId) {
      this.player.motionX = p.velocity.x / 8000;
      this.player.motionY = p.velocity.y / 8000;
      this.player.motionZ = p.velocity.z / 8000;
    } else this.entities.setVelocity(p);
  }

  on_entity_destroy(p) { this.entities.destroy(p.entityIds); }

  on_rel_entity_move(p) { this.entities.relMove(p, true, false); }
  on_entity_look(p) { this.entities.look(p); }
  on_entity_move_look(p) { this.entities.relMove(p, true, true); }
  on_entity_teleport(p) { this.entities.teleport(p); }
  on_entity_head_rotation(p) { this.entities.headLook(p); }

  on_entity_status(p) {
    if (p.entityId === this.entityId) {
      if (p.entityStatus === 2) { this.hurtTime = 10; } // hurt sound is server-sent (entity.player.hurt)
      else if (p.entityStatus === 9) { this.interaction.finishItemUse(); this.player.usingItem = false; } // item use finished
      else if (p.entityStatus === 22) this.reducedDebug = true;
      else if (p.entityStatus === 23) this.reducedDebug = false;
    }
    this.entities.onStatus(p);
  }

  on_attach_entity(p) {
    if (p.leash) { this.entities.setLeash(p.entityId, p.vehicleId); return; }
    if (p.entityId === this.entityId) {
      this.ridingEntityId = p.vehicleId;
      this.player.ridingEntity = p.vehicleId >= 0 ? this.entities.get(p.vehicleId) : null;
      if (p.vehicleId < 0) this._dropVehicle();
      if (p.vehicleId >= 0) this.hud.setActionBar(this.assets.translate('mount.onboard', [this.settings.keyName(this.settings.keys.sneak)]));
    }
    this.entities.attach(p.entityId, p.vehicleId);
  }

  on_entity_metadata(p) {
    if (p.entityId === this.entityId) this.selfMetadata = Object.assign(this.selfMetadata || {}, p.metadata);
    this.entities.setMetadata(p.entityId, p.metadata);
  }

  on_entity_effect(p) {
    if (p.entityId === this.entityId) {
      this.effects.set(p.effectId, { amplifier: p.amplifier, duration: p.duration, hideParticles: p.hideParticles, start: this.ticks });
      this._applyEffects();
    }
    this.entities.addEffect(p);
  }

  on_remove_entity_effect(p) {
    if (p.entityId === this.entityId) { this.effects.delete(p.effectId); this._applyEffects(); }
    this.entities.removeEffect(p);
  }

  _applyEffects() {
    const jb = this.effects.get(8);
    this.player.jumpBoost = jb ? jb.amplifier : -1;
    this.player.blind = this.effects.has(15);
    this.player.dolphinsGrace = this.effects.has(30);
  }

  on_experience(p) { this.xpBar = p.experienceBar; this.xpLevel = p.level; this.xpTotal = p.totalExperience; }

  on_update_attributes(p) {
    if (p.entityId === this.entityId) {
      for (const prop of p.properties) {
        (this.player.attributes??=new Map()).set(prop.key,structuredClone(prop));
        if (prop.key === 'generic.movementSpeed') this.player.speedAttr = { base: prop.value, modifiers: prop.modifiers };
        if (prop.key === 'generic.maxHealth') this.maxHealth = clampMaxHealth(attributeValue(prop));
      }
    }
    this.entities.setAttributes(p);
  }

  on_map_chunk(p) {
    if (p.groundUp && p.bitMap === 0) { this.world.unloadChunk(p.x, p.z); return; }
    const sky = this.world.hasSky;
    if (p && p.stateFormat === 'mc263') {
      this.world.loadChunk(p.x, p.z, p.groundUp, p.bitMap, p.chunkData, 0, sky, null, 0,
        { stateFormat: 'mc263', sectionCount: p.sectionCount, minY: p.minY, height: p.height, biomes263: p.biomes263 || null });
    } else {
      this.world.loadChunk(p.x, p.z, p.groundUp, p.bitMap, p.chunkData, 0, sky, p.nativeData || null, p.nativeBitMap || 0, p.biomes263 || null);
    }
  }

  on_map_chunk_bulk(p) {
    let off = 0;
    for (const m of p.meta) {
      const size = Chunk.sizeOf(m.bitMap, true, p.skyLightSent);
      this.world.loadChunk(m.x, m.z, true, m.bitMap, p.data, off, p.skyLightSent);
      off += size;
    }
  }

  on_multi_block_change(p) {
    // Relight all changed blocks together in one pass
    this.world.beginBatch();
    try {
      for (const r of p.records) {
        const x = p.chunkX * 16 + r.x, y = r.y, z = p.chunkZ * 16 + r.z;
        if (r.state263 !== undefined) this.world.setState263(x, y, z, r.state263);
        else this.world.setState(x, y, z, r.state);
      }
      for(const r of p.records)this.interaction.onBlockChange({x:p.chunkX*16+r.x,y:r.y,z:p.chunkZ*16+r.z},r.state);
    } finally { this.world.endBatch(); }
  }

  on_block_change(p) {
    if (p.state263 !== undefined) this.world.setState263(p.location.x, p.location.y, p.location.z, p.state263);
    else this.world.setState(p.location.x, p.location.y, p.location.z, p.state);
    this.interaction.onBlockChange(p.location, p.state);
  }

  on_block_action(p) {
    // BlockPistonBase.eventReceived runs on the client too: the moving blocks start sliding right away
    const n = blocks[p.blockId] && blocks[p.blockId].name;
    if (n === 'piston' || n === 'sticky_piston') this.pistons.onBlockEvent(p.location, p.byte1, p.byte2, p.blockId);
    this.tileRenderer.onBlockAction(p);
    this.sound.onBlockAction(p);
  }

  on_block_break_animation(p) { this.interaction.setRemoteBreak(p.entityId, p.location, p.destroyStage); }

  on_explosion(p) {
    this.sound.playExplosion(p.x, p.y, p.z);
    for (const r of p.records) this.world.setState(Math.floor(p.x) + r.x, Math.floor(p.y) + r.y, Math.floor(p.z) + r.z, 0);
    this.player.motionX += p.motionX;
    this.player.motionY += p.motionY;
    this.player.motionZ += p.motionZ;
    this.particles.explosion(p.x, p.y, p.z, p.radius);
  }

  on_world_event(p) { this.sound.onWorldEvent(p); this.particles.onWorldEvent(p); }

  on_named_sound_effect(p) { this.sound.play(p.soundName, p.x, p.y, p.z, p.volume, p.pitch, {category: p.category, maxDistance263: p.range, entityId: p.entityId, global: p.global, strict263: true}); }

  on_world_particles(p) { this.particles.onPacket(p); }

  on_game_state_change(p) {
    switch (p.reason) {
      case 0: this.hud.addChat(this.assets.translate('tile.bed.notValid')); break;
      // World.setRainStrength sets the previous and current strength
      case 1: this.world.raining = true; this.world.rainStrength = this.world.prevRain = 0; break;
      case 2: this.world.raining = false; this.world.rainStrength = this.world.prevRain = 1; break;
      case 3: { const gm = Math.floor(p.value + 0.5); if (gm !== this.gameMode) this.previousGameMode = this.gameMode; this.gameMode = gm; this.applyGameMode(); break; }
      case 4: {
        const value=Math.floor(p.value+.5);
        if(value===0){this.send(C.clientCommand(0));this.screens.open(new DownloadingTerrainScreen(this));}
        else if(value===1){const conn=this.conn;import('../gui/screens/credits.js').then(m=>{if(this.conn===conn&&this.inWorld)this.screens.open(new m.CreditsScreen(this));});}
        break;
      }
      case 5: this.onDemoMessage(p.value); break;
      case 6: this.sound.playAtPlayer('random.successful_hit', 0.18, 0.45); break;
      case 7: this.world.rainStrength = p.value; this.world.prevRain = p.value; break;
      case 8: this.world.thunderStrength = p.value; break;
      case 10: this.sound.playAtPlayer('mob.guardian.curse', 1, 1); this.hud.elderGuardianTime = 60; break;
      default: break;
    }
  }

  on_spawn_entity_weather(p) {
    this.renderer.lightningTicks = 2;
    this.entities.spawnLightning(p);
    // thunder / explosion sounds arrive from the server (EntityLightningBolt plays them through playSoundEffect)
  }

  on_open_window(p) {
    const win = new ContainerWindow(this, p.windowId, p.inventoryType, chatToLegacy(p.windowTitle), p.slotCount, p.entityId);
    this.window = win;
    openContainerScreen(this, win);
  }

  on_close_window(p) {
    if (this.window && this.window.id === p.windowId) {
      this.window = null;
      this.inventory.cursor = null;
      this.screens.closeContainer();
    }
  }

  on_set_slot(p) {
    if (p.windowId === -1 && p.slot === -1) { this.inventory.cursor = p.item; return; }
    if (p.windowId === 0 || p.windowId === -2) {
      if (p.windowId === -2) this.inventory.setPlayerSlotByInventoryIndex(p.slot, p.item);
      else {if(p.slot>=36&&p.slot<45)markHotbarPickup(this.inventory.get(p.slot),p.item);this.inventory.setSlot(p.slot,p.item);}
      if (this.window && p.windowId === 0) return;
      return;
    }
    if (this.window && this.window.id === p.windowId) this.window.setSlot(p.slot, p.item);
  }

  on_window_items(p) {
    if (p.windowId === 0) this.inventory.setAll(p.items);
    else if (this.window && this.window.id === p.windowId) this.window.setAll(p.items);
  }

  on_craft_progress_bar(p) {
    if (this.window && this.window.id === p.windowId) this.window.properties[p.property] = p.value;
  }

  on_transaction(p) {
    if (!p.accepted) this.send(C.transaction(p.windowId, p.action, true));
  }

  on_update_sign(p) { this.tileRenderer.setSign(p.location, p.lines.map((l) => chatToLegacy(l)), p.side); }

  on_map(p) { this.items.updateMap(p); }

  on_tile_entity_data(p) {
    const data = simplify(p.nbtData);
    // Command block data (action 2) is kept for GuiCommandBlock
    if (p.action === 2 && data) this.commandBlocks.set(p.location.x + ',' + p.location.y + ',' + p.location.z, data);
    this.tileRenderer.setTileEntity(p.location, p.action, data, p.nbtData);
  }

  on_open_sign_entity(p) { this.screens.open(new SignEditScreen(this, p.location, p.side || 'front')); }

  // S37PacketStatistics only carries stats that changed since the last one, so keep a running copy
  // (StatFileWriter) and hand screens the whole map
  on_statistics(p) {
    if (!this.statValues) this.statValues = new Map();
    for (const e of p.entries) this.statValues.set(e.name, e.value);
    this.stats = [...this.statValues].map(([name, value]) => ({ name, value }));
    if (this.screens.current && this.screens.current.onStats) this.screens.current.onStats(this.stats);
  }

  on_player_info(p) {
    this.scoreboard.onPlayerInfo(p);
    // skins and capes follow the tab list's textures property (it can arrive after the player is first drawn)
    for (const d of p.data || []) if (d.uuid) {
      if(p.action===4)this.eaglerTextures?.drop(d.uuid);
      else if(d.properties&&!this.eaglerTextures?.active)this.entityRenderer.skinFor({uuid:d.uuid});
    }
  }

  on_abilities(p) {
    const pl = this.player;
    pl.invulnerable = !!(p.flags & 1);
    pl.flying = !!(p.flags & 2);
    pl.allowFlying = !!(p.flags & 4);
    pl.creative = !!(p.flags & 8);
    pl.flySpeed = p.flyingSpeed;
    pl.walkSpeed = p.walkingSpeed;
  }

  on_tab_complete(p) { if (this.screens.current && this.screens.current.onTabComplete) this.screens.current.onTabComplete(p.matches); }

  on_scoreboard_objective(p) { this.scoreboard.onObjective(p); }
  on_scoreboard_score(p) { this.scoreboard.onScore(p); }
  on_scoreboard_display_objective(p) { this.scoreboard.onDisplay(p); }
  on_scoreboard_team(p) { this.scoreboard.onTeam(p); }

  on_custom_payload(p) {
    this.eaglerTextures?.handle(p.channel,p.data);
    if (p.channel === 'MC|TrList') {
      if (this.screens.current && this.screens.current.onTradeList) this.screens.current.onTradeList(p.data);
      else this.pendingTrades = p.data;
    } else if (p.channel === 'MC|BOpen') {
      const held = this.inventory.held();
      if (held && held.id === 387) this.screens.open(new BookScreen(this, held, false));
    }
  }

  on_kick_disconnect(p) {
    this.kickReason = chatToLegacy(p.reason);
    if (this.conn) this.conn.close();
  }

  on_difficulty(p) { this.difficulty = p.difficulty; }

  on_combat_event(p) {
    if (p.event === 2 && p.playerId === this.entityId) {
      this.deathMessage = chatToLegacy(p.message);
      if (this.screens.current instanceof DeathScreen) this.screens.current.message = this.deathMessage;
    }
  }

  on_camera(p) {
    this.cameraEntity = p.cameraId === this.entityId ? null : p.cameraId;
    this.superSecret = null; // setRenderViewEntity: loadEntityShader replaces the group
  }

  on_world_border(p) { this.worldBorder.apply(p); }

  on_title(p) { this.hud.onTitle(p); }

  on_set_compression() { /* handled by the proxy */ }

  on_playerlist_header(p) { this.scoreboard.header = chatToLegacy(p.header); this.scoreboard.footer = chatToLegacy(p.footer); }

  on_resource_pack_send(p) {
    const conn = this.conn;
    this.serverPacks.handle(p.url, p.hash, (status) => { if (this.conn === conn) this.send(C.resourcePackStatus(p.hash, status)); });
  }

  on_update_entity_nbt() { /* unused by vanilla client */ }

  // ---------------------------------------------------------------- Selection boxes

  // Entity.resetHeight for the local player: splash sound scaled by speed, bubbles + splash particles
  _waterSplash() {
    const pl = this.player;
    const f = Math.min(1, Math.sqrt(pl.motionX * pl.motionX * 0.2 + pl.motionY * pl.motionY + pl.motionZ * pl.motionZ * 0.2) * 0.2);
    this.sound.playAtPlayer('game.player.swim.splash', f, 1 + (Math.random() - Math.random()) * 0.4);
    const y = Math.floor(pl.y) + 1, w = 0.6, n = 1 + w * 20;
    // RenderGlobal.spawnEntityFX: "decreased" drops a third of particles, "minimal" drops them all
    const show = () => { const s = this.settings.particles || 0; return s === 0 || (s === 1 && Math.random() * 3 >= 1); };
    for (let i = 0; i < n; i++) {
      if (show()) this.particles.bubble(pl.x + (Math.random() * 2 - 1) * w, y, pl.z + (Math.random() * 2 - 1) * w, pl.motionX, pl.motionY - Math.random() * 0.2, pl.motionZ);
    }
    for (let i = 0; i < n; i++) {
      if (show()) this.particles.splash(pl.x + (Math.random() * 2 - 1) * w, y, pl.z + (Math.random() * 2 - 1) * w, pl.motionX, pl.motionY, pl.motionZ);
    }
  }

  selectionBox(state, x, y, z) {
    const b = blocks[state >> 4];
    if (!b) return null;
    const n = b.name;
    if (n === 'barrier') return this.player.creative ? [0, 0, 0, 1, 1, 1] : null;
    if (n === 'fire' || n === 'nether_portal' || n === 'portal' || n === 'end_portal' || n === 'moving_piston' || n === 'piston_extension') return null;
    const extracted = jarSelectionBox(state,x,y,z);
    if (extracted !== undefined) return extracted;

    if (n === 'chest' || n === 'trapped_chest' || n === 'ender_chest') return [0.0625, 0, 0.0625, 0.9375, 0.875, 0.9375];
    if (n === 'standing_sign') return [0.25, 0, 0.25, 0.75, 1, 0.75];
    if (n === 'wall_sign') {
      const m = state & 15;
      switch (m) {
        case 2: return [0, 0.28125, 0.875, 1, 0.78125, 1];
        case 3: return [0, 0.28125, 0, 1, 0.78125, 0.125];
        case 4: return [0.875, 0.28125, 0, 1, 0.78125, 1];
        default: return [0, 0.28125, 0, 0.125, 0.78125, 1];
      }
    }
    if (n === 'skull') return [0.25, 0, 0.25, 0.75, 0.5, 0.75];
    if (n === 'standing_banner') return [0.25, 0, 0.25, 0.75, 1, 0.75];
    if (n === 'wall_banner') return [0, 0, 0, 1, 1, 1];
    if (n === 'barrier') return this.player.creative ? [0, 0, 0, 1, 1, 1] : null;
    if (n === 'tallgrass' || n === 'deadbush') return [0.1, 0, 0.1, 0.9, 0.8, 0.9];
    if (n === 'fire' || n === 'portal' || n === 'end_portal' || n === 'piston_extension') return null;
    // Blocks whose vanilla bounds (setBlockBoundsBasedOnState) differ from their (rotated/cross) models
    const m = state & 15;
    if (n === 'torch' || n === 'redstone_torch' || n === 'unlit_redstone_torch') { // BlockTorch, meta 1 E 2 W 3 S 4 N 5 up
      const f = 0.15;
      switch (m) {
        case 1: return [0, 0.2, 0.5 - f, f * 2, 0.8, 0.5 + f];
        case 2: return [1 - f * 2, 0.2, 0.5 - f, 1, 0.8, 0.5 + f];
        case 3: return [0.5 - f, 0.2, 0, 0.5 + f, 0.8, f * 2];
        case 4: return [0.5 - f, 0.2, 1 - f * 2, 0.5 + f, 0.8, 1];
        default: return [0.4, 0, 0.4, 0.6, 0.6, 0.6];
      }
    }
    if (n === 'lever') { // BlockLever, meta & 7: 0 down_x 1 E 2 W 3 S 4 N 5 up_z 6 up_x 7 down_z
      const f = 0.1875;
      switch (m & 7) {
        case 1: return [0, 0.2, 0.5 - f, f * 2, 0.8, 0.5 + f];
        case 2: return [1 - f * 2, 0.2, 0.5 - f, 1, 0.8, 0.5 + f];
        case 3: return [0.5 - f, 0.2, 0, 0.5 + f, 0.8, f * 2];
        case 4: return [0.5 - f, 0.2, 1 - f * 2, 0.5 + f, 0.8, 1];
        case 5: case 6: return [0.25, 0, 0.25, 0.75, 0.6, 0.75];
        default: return [0.25, 0.4, 0.25, 0.75, 1, 0.75];
      }
    }
    if (n === 'yellow_flower' || n === 'red_flower') return [0.3, 0, 0.3, 0.7, 0.6, 0.7]; // BlockBush
    if (n === 'sapling') return [0.1, 0, 0.1, 0.9, 0.8, 0.9];
    if (n === 'brown_mushroom' || n === 'red_mushroom') return [0.3, 0, 0.3, 0.7, 0.4, 0.7];
    if (n === 'wheat' || n === 'carrots' || n === 'potatoes' || n === 'nether_wart') return [0, 0, 0, 1, 0.25, 1];
    if (n === 'reeds') return [0.125, 0, 0.125, 0.875, 1, 0.875];
    if (b.boundingBox === 'block' && !b.isFence && !b.isPane && !b.isWall && !b.isStairs && !b.isDoor && !b.isFenceGate) {
      // Prefer model bounds, which match vanilla selection for most blocks
    }
    const rs = resolveState(state, (a, bb, c) => this.world.getState(a, bb, c), x, y, z);
    if (!rs) return [0, 0, 0, 1, 1, 1];
    const bm = this.assets.modelStore.bakeVariant(rs.file, rs.props, rs.variant, 0);
    if (!bm || !bm.bounds) return [0, 0, 0, 1, 1, 1];
    const bb = bm.bounds;
    if (b.isFence || b.isWall) return [bb[0], 0, bb[2], bb[3], 1, bb[5]];
    return [Math.max(0, bb[0]), Math.max(0, bb[1]), Math.max(0, bb[2]), Math.min(1, bb[3]), Math.min(1, bb[4]), Math.min(1, bb[5])];
  }

  // ---------------------------------------------------------------- Input

  touchMode() { return !!(this.touch && this.touch.active); }

  onLockChange(locked) {
    if (!locked && this.inWorld && !this.screens.current && !this.screens.ignoreUnlock) {
      this.screens.open(new PauseScreen(this));
    }
    this.screens.ignoreUnlock = false;
  }

  onKey(e) {
    // Module key hooks run first in-world. Returning true consumes the key.
    let consumed = false;
    try { consumed = !!runKeyHooks(e); } catch { consumed = false; }
    try { if (renderHost.dispatchInput(e)) consumed = true; } catch {}
    if (consumed) return;
    if (this.screens.current) {
      if (e.down) this.screens.onKey(e);
      else this.screens.onKeyUp(e);
      return;
    }
    // F3 is a modifier: F3+H toggles advanced tooltips, F3 alone toggles the debug screen on release
    if (e.code === 'F3' && !e.down && this.inWorld) { if (!this.f3Combo) this.showDebug = !this.showDebug; this.f3Combo = false; return; }
    if (!e.down || !this.inWorld) return;
    const k = this.settings.keys;
    if (this.input.down.has('F3') && e.code !== 'F3') {
      this.f3Combo = true;
      if (this._debugCombo(e)) return;
    }
    if (e.code === 'Escape') { this.screens.open(new PauseScreen(this)); return; }
    if (e.code === k.chat) { this.input.suppressNextChar = true; this.screens.open(new ChatScreen(this, '')); return; }
    if (e.code === k.command) { this.input.suppressNextChar = true; this.screens.open(new ChatScreen(this, '/')); return; }
    if (e.code === k.inventory) { this.input.suppressNextChar = true; this.openInventory(); return; }
    if (e.code === 'F3') {
      // Shift+F3: profiler pie chart, Alt+F3: lagometer (applied when the debug screen opens)
      this.f3Combo = false;
      this.showProfiler = !!e.shift;
      this.showLagometer = !!e.alt;
      return;
    }
    if (this.showDebug && this.showProfiler && /^Digit[0-9]$/.test(e.code)) this.profiler.navigate(+e.code.slice(5));
    if (e.code === 'F4') { this.shadersOff = !this.shadersOff; return; } // EntityRenderer.switchUseShader
    if (e.code === 'F1') { this.hideGui = !this.hideGui; return; } // not rebindable in 1.8.9
    if (e.code === k.smoothCamera) { this.smoothCamera = !this.smoothCamera; return; }
    if (e.code === k.perspective) { this.thirdPerson = (this.thirdPerson + 1) % 3; this.superSecret = null; return; } // loadEntityShader replaces the group
    if (e.code === k.screenshot) { this.takeScreenshot(); return; }
    if (e.code === k.drop) { this.interaction.dropItem(e.ctrl); return; }
    if (e.code === k.fullscreen) { platform().toggleFullscreen(); return; }
    for (let i = 1; i <= 9; i++) {
      if (e.code === k['hotbar' + i]) {
        if (this.gameMode === 3) this.hud.spectatorGui.onHotbarSelected(i - 1);
        else this.selectSlot(i - 1);
        return;
      }
    }
    // Touch play and a controller never take the pointer; a mouse does, as before
    if (!this.input.locked && this.input.wantsPointerLock(this.inWorld, !!this.screens.current)) this.input.lock();
  }

  onMouse(e) {
    if (this.screens.current) {
      this.screens.onMouse(e);
      return;
    }
    if (e.down && !this.input.locked && this.input.wantsPointerLock(this.inWorld, false)) {
      this.input.lock();
      return;
    }
    // Minecraft.runTickMouse: middle click in spectator mode goes to the spectator menu
    if (e.down && this.inWorld && this.gameMode === 3 && e.button === 1) this.hud.spectatorGui.onMiddleClick();
  }

  openInventory() {
    if (this.gameMode === 3) return;
    if (this.player.ridingEntity && this.entities.isHorse(this.ridingEntityId)) {
      this.send(C.entityAction(this.entityId, 6));
      return;
    }
    this.send(C.clientCommand(2)); // "open inventory" achievement
    // 26.3 plain inventory open is silent (no UI click).
    if (this.gameMode === 1) this.screens.open(new CreativeScreen(this));
    else this.screens.open(new InventoryScreen(this));
  }

  selectSlot(i) {
    if (i === this.heldSlot) return;
    this.heldSlot = i;
    this.sendHeldSlot(i);
    this.interaction.onSlotChanged();
  }

  takeScreenshot() {
    const d = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    const name = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}.${pad(d.getMinutes())}.${pad(d.getSeconds())}.png`;
    this.device.capture().then((img) => {
      platform().saveFile(name, encodePng(img.width, img.height, img.data), 'image/png');
      this.hud.addChat('Saved screenshot as ' + name);
    }).catch((e) => this.hud.addChat('§cCouldn\'t save screenshot: ' + e.message));
  }

  // ---------------------------------------------------------------- Tick

  tick() {
    if (this.touch) this.touch.update();
    if (this.gamepad) this.gamepad.tick();
    // Integrated server: one server tick per client tick, from this same
    // fixed-step loop. Ticked first so its packets land in this tick, and
    // while terrain is still loading (streaming depends on it). A wall-clock
    // interval here was a second clock that drifted from the client.
    if (this.localServer && this.localServer.running) this.localServer.tick();
    this.ticks++;
    this.worldBorder.tick();
    if (smoothCameraActive(this) && this._smoothCam) {
      // EntityRenderer.updateRenderer: MouseFilter.smooth(accumulated, 0.05 * f)
      const sc = this._smoothCam;
      const s = this.settings.sensitivity * 0.6 + 0.2, f = s * s * s * 8;
      const smooth = (mf, x, k) => {
        mf.target += x; x = (mf.target - mf.remaining) * k;
        mf.last += (x - mf.last) * 0.5;
        if ((x > 0 && x > mf.last) || (x < 0 && x < mf.last)) x = mf.last;
        mf.remaining += x;
        return x;
      };
      sc.mx = sc.mx || { target: 0, remaining: 0, last: 0 };
      sc.my = sc.my || { target: 0, remaining: 0, last: 0 };
      sc.fx = smooth(sc.mx, sc.yaw, 0.05 * f);
      sc.fy = smooth(sc.my, sc.pitch, 0.05 * f);
      sc.partial = 0; sc.yaw = 0; sc.pitch = 0;
    }
    this.renderer.tick();
    const A = this.assets;
    // Animated tiles advance per tick (vanilla rate), but their GPU uploads
    // flush once per rendered frame (see _flushAtlas): when ticks outnumber
    // frames (hitches, flight catch-up, background throttling), per-tick
    // uploads pile N ticks' worth of texSubImage calls into a single frame.
    // The Set dedups tiles changed by several ticks; only displayed frames
    // ever reach the GPU, so skipping invisible intermediates is free.
    if (!this._atlasDirty) this._atlasDirty = new Set();
    for (const e of A.atlas.tick()) this._atlasDirty.add(e);
    for (const e of this._updateCompassClock()) this._atlasDirty.add(e);
    this.screens.tick();
    this.hud.tick();
    if (!this.inWorld || !this.doneLoadingTerrain) { this.sound.tick(); return; } // menus still run the MusicTicker
    tickPickupAnimations(this.inventory);
    const pl = this.player;
    const world = this.world;

    // No client-side weather fade: World.updateWeather only moves the strengths on the server, which sends each
    // change (game state 7 / 8). "Begin raining" alone stays at strength 0, so nothing is visible.
    if (world.doDaylightCycle) world.timeOfDay++;
    world.worldAge++;

    if (this.hurtTime > 0) this.hurtTime--;

    scrollZoom(this);
    // Mouse wheel hotbar scroll
    if (this.input.wheel !== 0 && !this.screens.current) {
      let s = this.heldSlot + this.input.wheel;
      s = ((s % 9) + 9) % 9;
      if (this.gameMode === 3) {
        // Minecraft.runTickMouse: the spectator menu, else the flying speed (client side only)
        if (this.hud.spectatorGui.active) this.hud.spectatorGui.onMouseScroll(Math.sign(this.input.wheel));
        else this.player.flySpeed = Math.min(0.2, Math.max(0, Math.fround(this.player.flySpeed - Math.sign(this.input.wheel) * Math.fround(0.005))));
      }
      else this.selectSlot(s);
    }
    this.input.wheel = 0;

    const canMove = !this.screens.current || this.screens.current.allowsMovement;
    const inp = canMove && this.input.locked ? {
      forward: this.input.isDown('forward'), back: this.input.isDown('back'),
      left: this.input.isDown('left'), right: this.input.isDown('right'),
      jump: this.input.isDown('jump'), sneak: this.input.isDown('sneak'), sprint: this.input.isDown('sprint'),
    } : {};

    // Interaction (dig/use/attack) before movement like vanilla runTick
    const presses = this.input.consumePresses();
    if (!this.screens.current && this.input.locked && !this.dead) this.interaction.tick(presses);
    else this.interaction.tickIdle();

    // EntityPlayerSP.onUpdate: nothing at all happens (no movement, no packets) while the chunk under the player is
    // not loaded
    if (!world.isLoaded(Math.floor(pl.x), Math.floor(pl.z))) {
      // skip the player update
    } else if (this.player.ridingEntity) {
      this._tickRiding(inp);
    } else {
      // Dead or sleeping: isMovementBlocked, so the player still falls but takes no input
      const blocked = this.dead || !!this.sleeping;
      this.particles.sprint(pl);
      const res = pl.tick(world, blocked ? {} : inp);
      if (res.abilitiesChanged) this.sendAbilities();
      this._sendMovement();
    }
    // 1.13 Entity.updateSwimming: the swim pose follows the eye after the move.
    if (world.isLoaded(Math.floor(pl.x), Math.floor(pl.z))) pl.updateSwimming(world);
    else pl.swimming = false;

    this.entities.tick();
    // World.updateEntityWithOptionalForce: passengers update after their vehicle, so a server-driven vehicle
    // (minecart, pig, someone else's boat) has moved before we are put back on it (Entity.updatePassenger)
    if (this.player.ridingEntity) {
      const v = this.entities.get(this.ridingEntityId);
      if (v) this.player.setPosition(...this.entities.riderPos(v, 'player'));
    }
    this.particles.tick();
    this.weather.tick();
    this.sound.tick();
    this.tileRenderer.tick();
    this.pistons.tick();
    this.entityRenderer.tick();
    this.handRenderer.tick();
    this.portalTick();

    // FOV modifier (AbstractClientPlayer.getFovModifier)
    let f = 1;
    if (pl.flying) f *= 1.1;
    const speed = pl.aiMoveSpeed();
    const walk = pl.walkSpeed || 0.1;
    f = f * ((speed / walk + 1) / 2);
    if (walk === 0 || !isFinite(f)) f = 1;
    if (pl.usingItem) {
      const held = this.inventory.held();
      if (held && held.id === 261) {
        const ticks = this.interaction.useTicks;
        let f1 = ticks / 20;
        f1 = f1 > 1 ? 1 : f1 * f1;
        f *= 1 - f1 * 0.15;
      }
    }
    this.prevFovModifier = this.fovModifier;
    this.fovModifier += (f - this.fovModifier) * 0.5;
    if (this.fovModifier > 1.5) this.fovModifier = 1.5;
    if (this.fovModifier < 0.1) this.fovModifier = 0.1;

    let effectsExpired = false;
    for (const [id, e] of this.effects) {
      // -1 is an infinite effect on the 26.3 wire; only ticking ones expire.
      if (e.duration > 0 && --e.duration === 0) { this.effects.delete(id); effectsExpired = true; }
    }
    if (effectsExpired) this._applyEffects();
    // Module tick hooks (api.onTick), after the vanilla tick. Errors isolated.
    try { runTickHooks(); } catch {}
    try { renderHost.dispatchTick({ game: this, tick: this.ticks }); } catch {}
  }

  portalTick() { tickPortal(this); }

  // The boat the local player rides runs its own physics on the client (EntityBoat.onUpdate, isBoatEmpty false)
  _boatController(v) {
    if (!v || v.kind !== 'boat') { this._dropVehicle(); return null; }
    if (!this.vehicle || this.vehicle.e !== v) {
      this._dropVehicle();
      this.vehicle = new BoatController(this.world, v);
      v.controlled = true;
      v.onServerTeleport = (x, y, z, yaw) => this.vehicle && this.vehicle.e === v && this.vehicle.setFromServer(x, y, z, yaw);
    }
    return this.vehicle;
  }

  _dropVehicle() {
    if (!this.vehicle) return;
    this.vehicle.e.controlled = false;
    this.vehicle.e.onServerTeleport = null;
    this.vehicle = null;
  }

  // EntityPlayerSP.onUpdate while riding: the vehicle updates first (World.updateEntities), then the rider sends C05 look
  // + C0C steering input; horse jumps charge while space is held
  _tickRiding(inp) {
    const pl = this.player;
    pl.prevX = pl.x; pl.prevY = pl.y; pl.prevZ = pl.z;
    pl.prevYaw = pl.yaw; pl.prevPitch = pl.pitch;
    const v = this.entities.get(this.ridingEntityId);
    const ctl = this._boatController(v);
    if (ctl) {
      // with last tick's moveStrafing / moveForward (the rider updates after its boat)
      const [ms, mf] = this._rideMove || [0, 0];
      ctl.tick(ms, mf, pl.yaw);
      const b = ctl.body;
      v.prevX = v.x; v.prevY = v.y; v.prevZ = v.z; v.prevYaw = v.yaw;
      v.x = b.x; v.y = b.y; v.z = b.z; v.yaw = ctl.yaw;
      v.motionX = b.motionX; v.motionY = b.motionY; v.motionZ = b.motionZ;
    }
    if (v) pl.setPosition(...this.entities.riderPos(v, 'player'));
    let forward = 0, strafe = 0;
    if (inp.forward) forward++; if (inp.back) forward--;
    if (inp.left) strafe++; if (inp.right) strafe--;
    if (inp.sneak) { forward *= 0.3; strafe *= 0.3; }
    // EntityLivingBase.onLivingUpdate: moveStrafing / moveForward *= 0.98F (the boat reads them next tick)
    forward = Math.fround(Math.fround(forward) * Math.fround(0.98)); strafe = Math.fround(Math.fround(strafe) * Math.fround(0.98));
    this._rideMove = [strafe, forward];
    const jump = !!inp.jump;
    if (v && v.kind === 'mob' && v.type === 100) {
      const was = this._rideJump;
      if (this.horseJumpCounter < 0) { this.horseJumpCounter++; if (this.horseJumpCounter === 0) this.horseJump = 0; }
      if (was && !jump) {
        this.horseJumpCounter = -10;
        this.send(C.entityAction(this.entityId, 5, Math.floor(this.horseJump * 100)));
      } else if (!was && jump) { this.horseJumpCounter = 0; this.horseJump = 0; }
      else if (was) {
        this.horseJumpCounter++;
        this.horseJump = this.horseJumpCounter < 10 ? this.horseJumpCounter * 0.1 : 0.8 + 2 / (this.horseJumpCounter - 9) * 0.1;
      }
    } else this.horseJump = undefined;
    this._rideJump = jump;
    this.send(C.look(pl.yaw, pl.pitch, pl.onGround));
    this.send(C.steerVehicle(strafe, forward, (jump ? 1 : 0) | (inp.sneak ? 2 : 0)));
  }

  sendAbilities() {
    const pl = this.player;
    let flags = 0;
    if (pl.invulnerable) flags |= 1;
    if (pl.flying) flags |= 2;
    if (pl.allowFlying) flags |= 4;
    if (pl.creative) flags |= 8;
    this.send(C.abilities(flags, pl.flySpeed, pl.walkSpeed));
  }

  // EntityPlayerSP.onUpdateWalkingPlayer
  _sendMovement() {
    const pl = this.player;
    const lr = this.lastReported;
    if (pl.sprinting !== lr.sprint) {
      // 1.8 entity_action is id 0x0b, which is chunk_batch_received on 777.
      const action = pl.sprinting ? 3 : 4;
      this.send(this.modernServer ? unframedPlayerCommand(this.entityId, action) : C.entityAction(this.entityId, action));
      lr.sprint = pl.sprinting;
    }
    const sneak = pl.sneaking && !this.player.ridingEntity;
    if (pl.sneaking !== lr.sneak) {
      const action = pl.sneaking ? 0 : 1;
      this.send(this.modernServer ? unframedPlayerCommand(this.entityId, action) : C.entityAction(this.entityId, action));
      lr.sneak = pl.sneaking;
    }
    void sneak;
    if (this.cameraEntity !== null && this.cameraEntity !== undefined) return;
    const d0 = pl.x - lr.x, d1 = pl.y - lr.y, d2 = pl.z - lr.z;
    const d3 = pl.yaw - lr.yaw, d4 = pl.pitch - lr.pitch;
    let moved = d0 * d0 + d1 * d1 + d2 * d2 > 9.0e-4 || this.positionUpdateTicks >= 20;
    const rotated = d3 !== 0 || d4 !== 0;
    // Single-mode 777 wire: movement ids 0x1e-0x21 with a flags byte (bit 0 =
    // onGround). The 1.8 C.* packets below would be foreign ids — never send
    // them to a modern server.
    if (this.modernServer) {
      if (pl.ridingEntity) {
        moved = false;
      } else if (moved && rotated) this.send(unframedMovePosRot(pl.x, pl.y, pl.z, pl.yaw, pl.pitch, pl.onGround));
      else if (moved) this.send(unframedMovePos(pl.x, pl.y, pl.z, pl.onGround));
      else if (rotated) this.send(unframedMoveRot(pl.yaw, pl.pitch, pl.onGround));
      else this.send(unframedMoveStatus(pl.onGround));
      this.positionUpdateTicks++;
      if (moved) { lr.x = pl.x; lr.y = pl.y; lr.z = pl.z; this.positionUpdateTicks = 0; }
      if (rotated) { lr.yaw = pl.yaw; lr.pitch = pl.pitch; }
      // 26.3 clears the server's per-tick position flag on client_tick_end.
      this.send(unframedClientTickEnd());
      return;
    }
    if (pl.ridingEntity) {
      this.send(C.positionLook(pl.motionX, -999, pl.motionZ, pl.yaw, pl.pitch, pl.onGround));
      moved = false;
    } else if (moved && rotated) this.send(C.positionLook(pl.x, pl.y, pl.z, pl.yaw, pl.pitch, pl.onGround));
    else if (moved) this.send(C.position(pl.x, pl.y, pl.z, pl.onGround));
    else if (rotated) this.send(C.look(pl.yaw, pl.pitch, pl.onGround));
    else this.send(C.flying(pl.onGround));
    this.positionUpdateTicks++;
    if (moved) { lr.x = pl.x; lr.y = pl.y; lr.z = pl.z; this.positionUpdateTicks = 0; }
    if (rotated) { lr.yaw = pl.yaw; lr.pitch = pl.pitch; }
  }

  // ---------------------------------------------------------------- Frame

  // One frame of the game loop; an exception in it is a crash (crash.js), like vanilla's Minecraft.run catching
  // everything thrown by runGameLoop
  frame(t) {
    if (this.crashed) return;
    try { this._frame(t); } catch (e) { this.crash(e, 'Running the game loop'); }
  }

  crash(error, description) {
    if (this.crashed) return;
    this.crashed = true;
    let report;
    try { report = buildCrashReport(error, description, this); } catch (e) { report = String(error && error.stack || error); }
    try { if (this.conn) this.conn.close(); } catch (e) { /* already gone */ }
    try { this.sound.stopAll(); } catch (e) { /* no audio */ }
    showCrashScreen(report);
  }

  _frame(t) {
    platform().requestFrame((tt) => this.frame(tt));
    const now = platform().now();
    // A live WebGPU -> WebGL 2 switch rebuilds the GPU stack; skip rendering
    // on the dead device until it finishes (the world keeps ticking after).
    if (this._graphicsSwitching) { this.lastFrame = now; return; }
    const P = this.profiler;
    P.enabled = this.showDebug && this.showProfiler;
    P.start('root');
    let dt = now - this.lastFrame;
    this.lastFrame = now;
    if (dt > 1000) dt = 1000;
    this.tickAccumulator += dt;
    let n = 0;
    P.start('tick');
    while (this.tickAccumulator >= TICK_MS && n < 10) {
      this.tickAccumulator -= TICK_MS;
      this.tick();
      n++;
    }
    P.end();
    if (n >= 10) this.tickAccumulator = 0;
    this.partial = this.tickAccumulator / TICK_MS;

    // Mouse look (applied per frame like vanilla)
    const [mdx, mdy] = this.input.takeMouseDelta();
    if (this.inWorld && this.input.locked && !this.screens.current) {
      const s = this.settings.sensitivity * 0.6 + 0.2;
      const f = s * s * s * 8;
      let dx = mdx * f * 0.15, dy = mdy * f * 0.15 * (this.settings.invertMouse ? -1 : 1);
      if (smoothCameraActive(this)) {
        // EntityRenderer: accumulate input, filtered once per tick and spread over the frames of that tick
        const sc = this._smoothCam || (this._smoothCam = { yaw: 0, pitch: 0, fx: 0, fy: 0, partial: 0 });
        sc.yaw += mdx * f; sc.pitch += mdy * f * (this.settings.invertMouse ? -1 : 1);
        const step = this.partial - sc.partial;
        sc.partial = this.partial;
        dx = sc.fx * Math.max(0, step) * 0.15; dy = sc.fy * Math.max(0, step) * 0.15;
      }
      if (this.cameraEntity === null || this.cameraEntity === undefined || true) {
        // Entity.setAngles: rotations are floats
        turnPlayer(this.player,dx,dy);
      }
    }

    P.start('chunkScheduling');
    this._scheduleMeshes();
    P.end();
    const maxFps = this.settings.maxFps;
    if (maxFps > 0 && now - (this._lastRender || 0) < 1000 / maxFps - 1) { P.end(); P.endFrame(); return; }
    // VSync off runs frames from a message loop; never queue more than ~2 frames on the GPU or the
    // browser can't present them (and input starves) - frames beyond that would never be seen anyway
    if (platform().vsync === false && this.device.busy && this.device.busy()) { P.end(); P.endFrame(); return; }
    // FrameTimer: time between rendered frames, for the lagometer
    if (this._lastRender) { this.frameTimes[this.frameTimeIndex] = now - this._lastRender; this.frameTimeIndex = (this.frameTimeIndex + 1) % this.frameTimes.length; }
    this._lastRender = now;
    this._flushAtlas();
    // Module frame hooks run just before the world render. A hook may use
    // api.renderer() to draw, change the camera, or swap the renderer.
    try { runFrameHooks({ game: this, partial: this.partial }); } catch {}
    try { renderHost.dispatchFrame({ game: this, partial: this.partial, camera: null, renderer: this.renderer, device: this.device, gui: this.gui }); } catch {}
    P.start('gameRenderer');
    this.renderFrame();
    P.end();
    P.end();
    P.endFrame();

    this.frames++;
    if (now - this.fpsTimer >= 1000) {
      this.fps = this.frames;
      this.frames = 0;
      this.fpsTimer = now;
      this.chunkUpdates = this._chunkUpdatesCount || 0;
      this._chunkUpdatesCount = 0;
    }
  }

  // Interpolated camera / eye position
  eyePosition(partial = this.partial) {
    const pl = this.player;
    let x = pl.prevX + (pl.x - pl.prevX) * partial;
    let y = pl.prevY + (pl.y - pl.prevY) * partial;
    let z = pl.prevZ + (pl.z - pl.prevZ) * partial;
    if (this.cameraEntity !== null && this.cameraEntity !== undefined) {
      const e = this.entities.get(this.cameraEntity);
      if (e) { const ip = this.entities.interp(e, partial); x = ip.x; y = ip.y; z = ip.z; return [x, y + e.eyeHeight, z]; }
    }
    let eye = 1.62;
    if (pl.sneaking) eye -= 0.08; // EntityPlayer.getEyeHeight (also while flying)
    if (this.sleeping) eye = 0.2;
    return [x, y + eye, z];
  }

  lookVector(partial = this.partial) {
    const pl = this.player;
    const yaw = pl.prevYaw + (pl.yaw - pl.prevYaw) * partial;
    const pitch = pl.prevPitch + (pl.pitch - pl.prevPitch) * partial;
    const f = Math.cos(-yaw * 0.017453292 - Math.PI), f1 = Math.sin(-yaw * 0.017453292 - Math.PI);
    const f2 = -Math.cos(-pitch * 0.017453292), f3 = Math.sin(-pitch * 0.017453292);
    return [f1 * f2, f3, f * f2];
  }

  // Upload animated-tile regions changed since the last rendered frame.
  // Animation STATE still advances per tick (vanilla 20tps rate); only the
  // GPU upload is batched here, so hitches never pile duplicate uploads
  // into one frame. Mip levels refresh every 5th flush — same ~250ms lag
  // as the old every-5th-tick throttle, invisible on water/lava shimmer.
  _flushAtlas() {
    const dirty = this._atlasDirty;
    if (!dirty || !dirty.size) return;
    const A = this.assets;
    if (!A || !A.atlasTexture) { dirty.clear(); return; }
    this._atlasFlushN = (this._atlasFlushN || 0) + 1;
    const mipOpt = (this.settings.animateDistantTextures !== false && (this._atlasFlushN % 5) === 0) ? { mipmapSource: A.atlas.data } : null;
    const noMip = this.settings.animateDistantTextures === false ? null : mipOpt;
    for (const e of dirty) this.device.updateTexture(A.atlasTexture, A.atlas.region(e), e.x, e.y, e.w, e.h, noMip);
    dirty.clear();
  }

  renderFrame() {
    const r = this.renderer;    const partial = this.partial;
    const gui = this.gui;
    if (!this.inWorld || !this.doneLoadingTerrain) {
      if (this.screens.current && this.screens.current.panorama) r.renderPanorama(platform().now());
      else r.renderBlank();
      gui.begin();
      this.screens.render(gui, partial);
      gui.end();
      this.device.endFrame();
      return;
    }
    const pl = this.player;
    let [ex, ey, ez] = this.eyePosition(partial);
    const yaw = pl.prevYaw + (pl.yaw - pl.prevYaw) * partial;
    const pitch = pl.prevPitch + (pl.pitch - pl.prevPitch) * partial;
    let camYaw = yaw, camPitch = pitch, roll = 0;
    const sleepView = sleepingCamera(this, partial);
    if (sleepView) { ex=sleepView.x; ey=sleepView.y; ez=sleepView.z; camYaw=sleepView.yaw; camPitch=sleepView.pitch; }

    if (this.debugCam) { [ex, ey, ez] = [this.debugCam.x, this.debugCam.y, this.debugCam.z]; camYaw = this.debugCam.yaw; camPitch = this.debugCam.pitch; }
    // EntityRenderer.setupCameraTransform, view-space part before orientCamera:
    // hurtCameraEffect, setupViewBobbing, then the first-person 0.1 pull-back from orientCamera
    const pre = mat4.create();
    if (this.dead) {
      const dt = (this.ticks - (this.deathTick || this.ticks)) + partial;
      mat4.rotateZ(pre, pre, (40 - 8000 / (dt + 200)) * Math.PI / 180);
    }
    if (this.hurtTime > 0) {
      let f = (this.hurtTime - partial) / 10; // maxHurtTime; attackedAtYaw is always 0 on the client
      f = Math.sin(f * f * f * f * Math.PI);
      mat4.rotateZ(pre, pre, -f * 14 * Math.PI / 180);
    }
    if (this.settings.viewBobbing && !sleepView) {
      const f = pl.distanceWalked - pl.prevDistanceWalked;
      const f1 = -(pl.distanceWalked + f * partial);
      const f2 = pl.prevCameraYaw + (pl.cameraYaw - pl.prevCameraYaw) * partial;
      const f3 = pl.prevCameraPitch + (pl.cameraPitch - pl.prevCameraPitch) * partial;
      mat4.translate(pre, pre, Math.sin(f1 * Math.PI) * f2 * 0.5, -Math.abs(Math.cos(f1 * Math.PI) * f2), 0);
      mat4.rotateZ(pre, pre, Math.sin(f1 * Math.PI) * f2 * 3 * Math.PI / 180);
      mat4.rotateX(pre, pre, Math.abs(Math.cos(f1 * Math.PI - 0.2) * f2) * 5 * Math.PI / 180);
      mat4.rotateX(pre, pre, f3 * Math.PI / 180);
    }
    if (this.thirdPerson === 0 && !this.debugCam && !sleepView) mat4.translate(pre, pre, 0, 0, -0.1);
    const look = this.lookVector(partial);
    // F3 world direction axes (EntityRenderer.renderWorldDirections): identity modelview + orientCamera (no
    // bobbing / hurt shake), under the projection renderHand left behind (70 degrees, not the FOV setting)
    const showAxes = this.showDebug && !this.hideGui && !this.reducedDebug && !this.settings.reducedDebugInfo;
    if (showAxes) {
      const view = mat4.create(), D = Math.PI / 180;
      if (this.thirdPerson === 0) mat4.translate(view, view, 0, 0, -0.1);
      else {
        if (this.thirdPerson === 2) { mat4.rotateY(view, view, Math.PI); mat4.rotateX(view, view, -Math.PI); }
        mat4.translate(view, view, 0, 0, -(this._thirdPersonDist || 4));
        if (this.thirdPerson === 2) mat4.rotateX(view, view, Math.PI);
      }
      mat4.rotateX(view, view, pitch * D);
      mat4.rotateY(view, view, (yaw + 180) * D);
      let hf = 70;
      const eb = blocks[this.world.getState(Math.floor(ex), Math.floor(ey), Math.floor(ez)) >> 4];
      if (eb && eb.isWater) hf = hf * 60 / 70;
      const proj = mat4.perspective(mat4.create(), hf * D, platform().width / platform().height, 0.05, 512);
      this.debugLines.axesCam = { view, proj };
    } else this.debugLines.axesCam = null;
    if (this.thirdPerson > 0 && !sleepView) {
      let dist = 4;
      const dir = this.thirdPerson === 2 ? -1 : 1;
      const lx = -look[0] * dir, ly = -look[1] * dir, lz = -look[2] * dir;
      for (let i = 0; i < 8; i++) {
        const ox = ((i & 1) * 2 - 1) * 0.1, oy = (((i >> 1) & 1) * 2 - 1) * 0.1, oz = (((i >> 2) & 1) * 2 - 1) * 0.1;
        const hit = this.world.raycast(ex + ox, ey + oy, ez + oz, lx, ly, lz, dist);
        if (hit && hit.dist < dist) dist = hit.dist;
      }
      ex += lx * dist; ey += ly * dist; ez += lz * dist;
      this._thirdPersonDist = dist;
      if (this.thirdPerson === 2) { camYaw += 180; camPitch = -camPitch; }
    }
    let fov = this.settings.fov;
    fov *= this.prevFovModifier + (this.fovModifier - this.prevFovModifier) * partial;
    const eyeBlock = blocks[this.world.getState(Math.floor(ex), Math.floor(ey), Math.floor(ez)) >> 4];
    const underwater = eyeBlock && eyeBlock.isWater && ey < Math.floor(ey) + 1 - this._fluidPct(ex, ey, ez) + 0.11;
    const inLava = eyeBlock && eyeBlock.isLava;
    if (underwater || inLava) fov = fov * 60 / 70;
    if (this.dead) fov /= (1 - 500 / (500 + 20)) * 2 + 1;
    // Portal nausea warp
    const portal = (this.prevPortalTime||0) + ((this.portalTime||0) - (this.prevPortalTime||0)) * partial;

    fov = zoomFov(this,fov);
    r.renderDistance = this.settings.renderDistance;
    r.setCamera(ex, ey, ez, camYaw, camPitch, roll, fov, pre,portalWarp(portal,this.ticks+partial,this.effects.has(9)));
    const temp = (this.world.getBiome263 ? biomeInfoLive(this.world, Math.floor(ex), Math.floor(ez)) : biomeInfo(this.world.getBiome(Math.floor(ex), Math.floor(ez)))).temperature;
    const biome263 = this.world.getBiome263 ? this.world.getBiome263(Math.floor(ex), Math.floor(ez)) : null;
    const rain = this.world.prevRain !== undefined ? this.world.prevRain + (this.world.rainStrength - this.world.prevRain) * partial : this.world.rainStrength;
    r.updateEnvironment({
      fullBright:!!this.settings.fullBright,dynamicLights:collectDynamicLights(this,[ex,ey,ez],partial),
      worldTime: this.world.timeOfDay, partial, rain, thunder: this.world.thunderStrength * rain, temperature: temp, biome263,
      camPos: [ex, ey, ez], lookDir: look, dimension: this.dimension, underwater, inLava,
      blindness: this.effects.has(15), nightVision: (this.effects.has(16) || (underwater && this.effects.has(29))) ? 1 : 0, clouds: this.settings.clouds,
      horizon: String(this.levelType).toLowerCase() === 'flat' ? 0 : 63,
    });
    // Sky light for the world (night vision etc.) is folded into the lightmap
    this.profiler.start('culling');
    r.cull(); // frustum + occlusion + fog culling, before entities so they can use the result
    this.profiler.endStart('entities');
    this.entityRenderer.render(partial);
    this.tileRenderer.render(partial);
    this.debugLines.update(partial);
    this.profiler.endStart('particles');
    this.particles.render(partial, ex, ey, ez);
    this.weather.render(partial, ex, ey, ez);
    this.interaction.renderSelection(partial);
    const hand = this.thirdPerson === 0 && !this.hideGui && this.gameMode !== 3 ? this.handRenderer.prepare(partial, fov) : null;
    this.profiler.endStart('level');
    // EntityRenderer.loadEntityShader: spectating a creeper, spider or enderman in first person
    const viewed = this.cameraEntity != null && this.thirdPerson === 0 ? this.entities.get(this.cameraEntity) : null;
    // (theShaderGroup: the entity's shader or a Super Secret Settings one; F4 turns it off)
    const shader = viewed ? entityShaderName(viewed) : this.superSecret;
    const post = shader && !this.shadersOff && this.device.createRenderTarget ? this.postEffects.get(shader) : null;
    this.debugShaderName=post?'minecraft:shaders/post/'+shader+'.json':null;
    const packPost = !post && this.shaderPack.active ? this.shaderPack : null;
    this.shaderPack.prepareTerrain(r.camPos,this.eyePosition(partial));
    r.render(hand, post || packPost);
    if(packPost)packPost.render();
    if (post) post.render(r.lightmap, ((this.ticks + partial) % 20) / 20);
    this.profiler.endStart('gui');
    gui.begin();
    this.hud.render(gui,partial,{underwater,inLava,portal});
    // Module HUD panels (party list and the like) sit above the HUD and
    // below any screen. A throwing hook is isolated by the runner.
    try { runHudHooks(gui, this); } catch {}
    if (this.touch) this.touch.render(gui);
    this.screens.render(gui, partial);
    if (this.gamepad) this.gamepad.render(gui);
    gui.end();
    this.profiler.end();
    this.device.endFrame();
  }

  _fluidPct(x, y, z) {
    const s = this.world.getState(Math.floor(x), Math.floor(y), Math.floor(z));
    const l = s & 15;
    return ((l >= 8 ? 0 : l) + 1) / 9 - 0.11111111;
  }
}
