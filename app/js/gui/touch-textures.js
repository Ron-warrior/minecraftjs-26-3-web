// Touch control textures (11 PNGs in app/assets/touch, from the friend client's
// textures/gui/touch/). They are app assets, not jar textures, so they load
// through fetch + decodePng + assets.makeTexture instead of assets.image().
//
// The single-file build has no assets/ folder next to the page, so
// tools/build-share.mjs also inlines every PNG as base64 in
// window.__mcTouchTextures. The dev server serves app/assets/touch/ directly.
//
// A missing icon leaves its entry undefined: touch.js then draws its flat
// plate for that button instead of crashing.
import { decodePng } from '../util/png.js';

export const TOUCH_ICONS = [
  'joystick_base', 'joystick_knob',
  'sprint', 'jump', 'sneak', 'chat', 'menu',
  'interact', 'pick_block', 'perspective', 'emote',
];

const textures = {};
let started = false;

function base64Bytes(b64) {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

// Drop cached device textures after a graphics-device switch; the next render
// loads them again on the new device.
export function resetTouchTextures() {
  for (const k of Object.keys(textures)) delete textures[k];
  started = false;
}

// Kick the loads once (first render) and hand back whatever is ready
export function touchTextures(assets) {
  if (!started && assets && assets.device) {
    started = true;
    load(assets).catch(() => { /* every icon keeps its fallback */ });
  }
  return textures;
}

async function load(assets) {
  const embedded = (typeof globalThis !== 'undefined' && globalThis.__mcTouchTextures) || null;
  await Promise.all(TOUCH_ICONS.map(async (name) => {
    try {
      let bytes;
      if (embedded && embedded[name]) {
        bytes = base64Bytes(embedded[name]);
      } else {
        const res = await fetch('assets/touch/' + name + '.png');
        if (!res || !res.ok) return;
        bytes = new Uint8Array(await res.arrayBuffer());
      }
      const img = decodePng(bytes);
      if (!img || !img.width) return;
      textures[name] = assets.makeTexture('touch:' + name, img.width, img.height, img.data, { filter: 'linear' });
    } catch (e) {
      // leave the entry undefined: the flat plate is the fallback
    }
  }));
}

// test hook: is a PNG file in the tree a real PNG? (no devices in Node tests)
export function looksLikePng(bytes) {
  return !!bytes && bytes.length > 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
}
