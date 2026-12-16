// 26.3 gap placed features (JS fallback path): dispatch to group modules.
import { makeGapG1 } from './features-gap-g1-263.js';
import { makeGapG2 } from './features-gap-g2-263.js';
import { makeGapG3 } from './features-gap-g3-263.js';
import { makeGapG4 } from './features-gap-g4-263.js';

export function makeGapFeature(config, api) {
  if (!config || typeof config.type !== 'string') return null;
  return makeGapG1(config, api) || makeGapG2(config, api) || makeGapG3(config, api) || makeGapG4(config, api) || null;
}
