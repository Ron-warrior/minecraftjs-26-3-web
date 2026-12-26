import {ShaderLibrary} from './render/shader-library.js';
// MinecraftJS boot: pick the platform + graphics device, load assets, then start at the title screen.
import { buildCrashReport, showCrashScreen } from './crash.js';
import { setPlatform, platform } from './platform/platform.js';
import { BrowserPlatform } from './platform/browser.js';
import { Assets } from './assets.js';
import { Settings } from './game/settings.js';
import { Game } from './game/game.js';
import { initRecipes, initRecipes263 } from './game/crafting.js';
import { TitleScreen } from './gui/screens/menus.js';
import { Splash } from './render/splash.js';
import { parseAddress, parseProxyUrl } from './util/address.js';
import './modules/publish.js';
import { loadInstalledModules, preloadModData } from './modules/runtime.js';


const bootLostError = () => {
  const e = new Error('WebGPU device lost during startup');
  e.code = 'webgpu-boot-lost';
  return e;
};

async function startGame(settings, proxies, preference) {
  const P = platform();
  const assets = new Assets();
  // Perchance adapter: a Mojang-CDN source built after the ownership gate can
  // replace the default assets/ folder or embedded zip (set before boot).
  if (globalThis.__mcjsAssetSource) assets.source = globalThis.__mcjsAssetSource;
  let device;
  if (preference === 'webgl2-fallback') {
    try { device = await P.createWebGL2Fallback(); }
    catch (e) {
      const err = new Error('Graphics device lost — WebGL 2 is unavailable on this device.');
      err.code = 'webgl2-unavailable';
      err.cause = e;
      throw err;
    }
  } else {
    device = await P.createGraphicsDevice(settings.graphicsApi);
  }
  // Super Potato Mode: the setting, and always with the CPU rasteriser
  if (P.setPotato) P.setPotato(!!settings.superPotato || device.name === 'Software');
  assets.setDevice(device);
  assets.preloadWorldTextures=settings.preloadTextures!==false;
  assets.language = settings.language || 'en_US';
  try { await assets.activatePacks(settings.resourcePacks || []); } catch (e) { console.warn('Resource packs unavailable', e); }
  if (device.lostInfo) throw bootLostError();
  // Vanilla startup splash (Mojang logo on white) while everything loads
  let splash = new Splash(device, settings);
  // A lost WebGPU device fails the boot promptly instead of letting the
  // splash or asset load run on a dead device (see browser.js).
  const bootLost = device.awaitLost?.() ?? null;
  try {
    await splash.load(await assets.readBytes('textures/gui/title/mojang.png').catch(() => null));
  } catch (e) { console.warn('Splash logo unavailable', e && e.message ? e.message : e); }
  if (device.lostInfo) { try { splash.stop(); } catch {} throw bootLostError(); }
  splash.start();
  P.hideLoading();
  const loadP = assets.load((msg, pct) => { splash.setProgress(pct); console.log('[loading]', msg); });
  let outcome = 'loaded';
  if (bootLost) {
    outcome = await Promise.race([loadP.then(() => 'loaded'), bootLost.then(() => 'lost')]);
  } else {
    await loadP;
  }
  if (outcome === 'lost' || (device.lostInfo && outcome !== 'loaded')) {
    // The old asset load may still settle on the dead device; keep it from
    // becoming an unhandled rejection while the retry starts fresh.
    try { loadP.catch(() => {}); } catch {}
    try { splash.stop(); } catch {}
    throw bootLostError();
  }
  if (device.lostInfo) { try { splash.stop(); } catch {} throw bootLostError(); }
  if (assets.data.recipes) initRecipes(assets.data.recipes);
  if (assets.data.recipes263) initRecipes263(assets.data.recipes263);
  const game = new Game(assets, settings, device,{deferStart:true});
  // A device loss during new Game() has no live game yet, so fail the boot
  // cleanly instead of marking a dead-device game live.
  if (device.lostInfo) { try { splash.stop(); } catch {} throw bootLostError(); }
  // Tell the platform the live game before any more async work: a device loss
  // from here on is handled in place by Game.replaceGraphicsDevice, no reload.
  P._liveGame = game;
  globalThis.__mcPlatform = P;
  game.proxies = proxies;
  // Upgrade the proxy list once the multiplayer module is in. Until then
  // the stub above answers "no proxy" (singleplayer needs none). The
  // ProxyList constructor sets the module-global selection that
  // proxyRoute()/currentProxy() read, so this must run before any join.
  (async () => {
    try {
      const { loadModule } = await import('./modules/runtime.js');
      const { mod } = await loadModule('multiplayer');
      game.proxies = new mod.ProxyList(settings);
    } catch (e) { console.warn('multiplayer module not loaded; proxies unavailable', e.message); }
  })();
  game.shaderLibrary=new ShaderLibrary(game.shaderPack);
  // Sounds stream from the resources CDN in the background — never block the
  // title on them (offline/CDN-blocked boots still reach the menu; clicks
  // simply stay silent until the buffers arrive).
  game.sound.preload().catch(()=>{});
  try { await game.shaderLibrary.load(); } catch(e) { game.shaderPack.error=e.message; console.warn('Shader pack unavailable',e.message); }
  // Start installed third-party modules (JS / Python / WASM zip packs).
  // A mod can add blocks, items, textures and recipes when it activates,
  // which happens after the first resource load. Rebuild the atlas and the
  // model store with the mod content merged in, then add its recipes. The
  // reload is skipped when no mod added content, so the boot is unchanged.
  // Mod save data must be in memory first: api.data.get() is synchronous.
  await preloadModData().catch(() => 0);
  loadInstalledModules().then(async () => {
    try {
      const [{ modContent }, craft] = await Promise.all([import('./modules/mod-api.js'), import('./game/crafting.js')]);
      const c = modContent();
      if ((c.blocks && c.blocks.length) || (c.items && c.items.length) || (c.textures && c.textures.size)) await game.reloadResources();
      for (const r of c.recipes || []) {
        if (r._added) continue;
        r._added = true;
        if (r.shape) craft.addShapedRecipe({ result: r.result, shape: r.shape, keys: r.keys });
        else if (r.ingredients) craft.addShapelessRecipe({ result: r.result, ingredients: r.ingredients });
      }
    } catch (e) { console.warn('mod content load failed', e && e.message ? e.message : e); }
  }).catch(() => {});
  splash.stop();game.lastFrame=P.now();P.requestFrame(t=>game.frame(t));
  globalThis.game = game; // debugging handle
  globalThis.__mcPlatform = P; // test handle, same reason as above
  const params = P.launchParams ? P.launchParams() : {};
  if (params.connect) {
    const a = parseAddress(params.connect);
    if (a && a.kind === 'eagler') game.connect(params.connect, 0, params.user || null);
    else game.connect(a ? a.host : 'localhost', a ? a.port : 25565, params.user || null);
  } else {
    game.screens.open(new TitleScreen(game));
    // Title-time singleplayer warmup: load the singleplayer module (its
    // screens plus local server/26.3 generator code) and prepare the likely
    // world while the menu is on screen. Best effort, never blocks the title.
    (async () => {
      try {
        const { loadModule } = await import('./modules/runtime.js');
        const { mod } = await loadModule('singleplayer');
        if (game.inWorld) return;
        const root = (typeof window !== 'undefined' && window.MCRoot) || {};
        if (mod && typeof mod.startTitleWarmup === 'function') {
          await mod.startTitleWarmup(game, { root, pregen: true, spawnRadius: 2 });
        }
      } catch (e) {
        console.warn('singleplayer warmup skipped', e && e.message ? e.message : e);
      }
    })();
  }
}

async function boot() {
  setPlatform(new BrowserPlatform());
  const P = platform();
  let config = {};
  try { config = P.loadConfig ? await P.loadConfig() : {}; } catch (e) { console.warn('Config unavailable', e); }
  const settings = new Settings(config);
  // Proxy selection state lives in the multiplayer module. Until it loads
  // (background fetch after boot), this stub answers from settings only.
  const proxies = {
    current: () => { const i = settings.proxy | 0; const l = settings.proxies || []; return i >= 0 && i < l.length ? l[i] : null; },
    list: () => settings.proxies || [],
    _pending: null,
  };
  const requestedApi = settings.graphicsApi;
  const fallbackAlreadyActive = P._webgpuFallbackActive?.() === true;
  try {
    await startGame(settings, proxies, requestedApi);
    // A previous boot flagged WebGL 2 after a WebGPU loss. Persist it once
    // this reloaded WebGL 2 boot actually reached the game.
    if (fallbackAlreadyActive && (requestedApi === 'webgpu' || requestedApi === 'auto') && P.device?.name === 'WebGL 2') {
      try { P._markWebgpuFallback?.(); } catch {}
      try { settings.graphicsApi = 'webgl2'; settings.save?.(); } catch {}
    }
  } catch (e) {
    if (e && e.code === 'webgpu-boot-lost' && requestedApi !== 'webgl2' && requestedApi !== 'software') {
      // The GPU process may be gone. A synchronous WebGL 2 shader compile in
      // this page can then block the main thread forever. On the first boot
      // failure, flag WebGL 2 and reload once for a fresh GPU process; the
      // flag prevents a reload loop.
      if (fallbackAlreadyActive) {
        P.setLoadingError('Graphics device lost — WebGL 2 is unavailable on this device.');
        return;
      }
      try { P._flagWebgpuFallback?.(); } catch {}
      // Reload only when the tab flag was actually stored; otherwise the
      // retry would come back on WebGPU and could reload forever.
      if (P._webgpuFallbackActive?.() === true) {
        console.warn('WebGPU device lost during startup; reloading to start on WebGL 2');
        try {
          // Skip the app's beforeunload prompt so the automatic fallback reload
          // is not blocked; reset if the reload call itself fails.
          P._graphicsReloadPending = true;
          location.reload();
          return;
        } catch (err) {
          P._graphicsReloadPending = false;
          console.warn('WebGPU fallback reload unavailable; retrying in place', err);
        }
      }
      console.warn('WebGPU device lost during startup; retrying on WebGL 2 without a reload');
      try {
        await startGame(settings, proxies, 'webgl2-fallback');
        // Persist WebGL 2 only after the in-page retry succeeded.
        try { P._markWebgpuFallback?.(); } catch {}
        try { settings.graphicsApi = 'webgl2'; settings.save?.(); } catch {}
        return;
      } catch (e2) {
        console.error(e2);
        if (e2 && e2.code === 'webgl2-unavailable') {
          P.setLoadingError('Graphics device lost — WebGL 2 is unavailable on this device.');
          return;
        }
        P.setLoadingError('Failed to load: ' + e2.message);
        showCrashScreen(buildCrashReport(e2, 'Starting the game', globalThis.game || null));
        return;
      }
    }
    console.error(e);
    P.setLoadingError('Failed to load: ' + e.message);
    showCrashScreen(buildCrashReport(e, 'Starting the game', globalThis.game || null));
  }
}

boot();
