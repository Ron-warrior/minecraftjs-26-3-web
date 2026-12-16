//mcjs-module {"id":"singleplayer","name":"Singleplayer","version":"1","core":"core@1","entry":"singleplayer","description":"Worlds, world generation, mobs"}
// Singleplayer module entry. The bundle that holds this file also holds the
// whole local/ tree (server, screens, worldgen) and the gen worker source.
// The core imports this module once, after which Screens below are real.
// The gen worker code is handed to the server through window.__mcGenWorkerCode,
// the same hook the single-file build already uses.
import { SingleplayerScreen, EditWorldScreen, playWorld } from '../local/screens.js';
import { RealmsNoticeScreen, ShareToLanScreen } from '../local/lan.js';
import genWorkerSource from '../local/gen-worker-src.js';
import {
  startTitleWarmup, retargetTitleWarmup, claimWarmServer, cancelTitleWarmup, warmStatus,
} from '../local/server-warm.js';
import { SpawnCache, spawnCacheSignature } from '../local/spawn-cache.js';
import { orderedChunks, spawnPregenOrder } from '../local/chunk-priority.js';

export function activate(api) {
  if (typeof window !== 'undefined' && genWorkerSource && genWorkerSource.length > 10000) {
    try { window.__mcGenWorkerCode = genWorkerSource; } catch {}
  }
  api.registerScreen('singleplayer', (game, parent) => new SingleplayerScreen(game, parent, window.MCRoot || {}));
  api.registerScreen('edit-world', (game, parent, root, entry, liveServer) => new EditWorldScreen(game, parent, root, entry, liveServer));
  api.registerScreen('realms', (game, parent) => new RealmsNoticeScreen(game, parent));
  api.registerScreen('lan', (game, parent) => new ShareToLanScreen(game, parent));
}

export {
  SingleplayerScreen, EditWorldScreen, RealmsNoticeScreen, ShareToLanScreen, playWorld,
  startTitleWarmup, retargetTitleWarmup, claimWarmServer, cancelTitleWarmup, warmStatus,
  SpawnCache, spawnCacheSignature, orderedChunks, spawnPregenOrder,
};
