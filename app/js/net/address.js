// Server addresses live in the core (util/address.js). This shim re-exports
// them through the shared link so net/ files keep their local import paths
// while module bundles still bind the single core copy.
export { parseAddress, isEaglerAddress, formatAddress, parseProxyUrl, proxyHttpBase } from '../modules/shared.js';
