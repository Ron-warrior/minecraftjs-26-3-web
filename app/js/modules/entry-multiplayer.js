//mcjs-module {"id":"multiplayer","name":"Multiplayer","version":"1","core":"core@1","entry":"multiplayer","description":"Server connections, proxies, skins"}
// Multiplayer module entry. The bundle that holds this file also holds the
// socket stack, the protocol codecs, the proxy list and the skin helpers.
// The core loads this module on first use (Multiplayer button, proxies
// button, a server ping, or a join attempt). Loading it does not connect
// anywhere; it only makes the net/ code importable by the core.
import { Connection } from '../net/connection.js';
import { EaglerTextures } from '../net/eagler-textures.js';
import { ProxyList, proxyRoute, fetchSkin, fetchSkinProfile, uuidSkinProxyAvailable, ensureTested } from '../net/proxies.js';
import { ProxiesScreen } from '../net/proxies-screen.js';

export function activate(api) {
  api.registerScreen('proxies', (game, parent) => new ProxiesScreen(game, parent));
  api._connection = Connection;
  api._eaglerTextures = EaglerTextures;
  api._proxyList = ProxyList;
}

export { Connection, EaglerTextures, ProxyList, ProxiesScreen, proxyRoute, fetchSkin, fetchSkinProfile, uuidSkinProxyAvailable, ensureTested };
