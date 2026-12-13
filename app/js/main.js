import {ShaderLibrary} from './render/shader-library.js';
// MinecraftJS boot: pick the platform + graphics device, load assets, then start at the title screen.
import { buildCrashReport, showCrashScreen } from './crash.js';
import { setPlatform, platform } from './platform/platform.js';
import { BrowserPlatform } from './platform/browser.js';
import { Assets } from './assets.js';
import { Settings } from './game/settings.js';
import { Game } from './game/game.js';
import { initRecipes } from './game/crafting.js';
import { TitleScreen } from './gui/screens/menus.js';
import { Splash } from './render/splash.js';
import { parseAddress, parseProxyUrl } from './util/address.js';
import './modules/publish.js';
import { loadInstalledModules, preloadModData } from './modules/runtime.js';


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
  try {
    const assets = new Assets();
    // Perchance adapter: a Mojang-CDN source built after the ownership gate can
    // replace the default assets/ folder or embedded zip (set before boot).
    if (globalThis.__mcjsAssetSource) assets.source = globalThis.__mcjsAssetSource;
    const device = await P.createGraphicsDevice(settings.graphicsApi);
    // Super Potato Mode: the setting, and always with the CPU rasteriser
    if (P.setPotato) P.setPotato(!!settings.superPotato || device.name === 'Software');
    assets.setDevice(device);
    assets.preloadWorldTextures=settings.preloadTextures!==false;
    assets.language = settings.language || 'en_US';
    try { await assets.activatePacks(settings.resourcePacks || []); } catch (e) { console.warn('Resource packs unavailable', e); }
    // Vanilla startup splash (Mojang logo on white) while everything loads
    const splash = new Splash(device, settings);
    // A lost WebGPU device fails the boot promptly instead of letting the
    // splash or asset load run on a dead device (see browser.js).
    const bootLost = device.awaitLost?.() ?? null;
    await splash.load(await assets.readBytes('textures/gui/title/mojang.png').catch(() => null));
    if (bootLost) await Promise.race([bootLost, Promise.resolve()]);
    if (device.lostInfo) throw new Error('WebGPU device lost during startup');
    splash.start();
    P.hideLoading();
    await assets.load((msg, pct) => { splash.setProgress(pct); console.log('[loading]', msg); });
    if (device.lostInfo) throw new Error('WebGPU device lost during startup');
    if (assets.data.recipes) initRecipes(assets.data.recipes);
    const game = new Game(assets, settings, device,{deferStart:true});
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
    }
  } catch (e) {
    console.error(e);
    P.setLoadingError('Failed to load: ' + e.message);
    showCrashScreen(buildCrashReport(e, 'Starting the game', globalThis.game || null));
  }
}

boot();
