// sky-compat.js — rebuilds the legacy 128x64 moon_phases.png (4x2 phase grid
// the sky renderer UV-indexes) out of the 26.3 per-phase moon sprites
// (environment/celestial/moon/*.png). Same compose-through-stack pattern as
// gui-compat/particle-compat.
const PHASES = ['full_moon', 'waning_gibbous', 'third_quarter', 'waning_crescent', 'new_moon', 'waxing_crescent', 'first_quarter', 'waxing_gibbous'];

export async function composeLegacySkyAtlases(assets) {
  const dir = 'environment/celestial/moon/';
  const got = new Map();
  await Promise.all(PHASES.map(async (p) => {
    try { got.set(p, await assets.imageAsync(dir + p + '.png')); } catch { got.set(p, null); }
  }));
  try {
    const cv = document.createElement('canvas');
    cv.width = 128; cv.height = 64;
    const ctx = cv.getContext('2d');
    ctx.clearRect(0, 0, 128, 64);
    PHASES.forEach((p, i) => {
      const img = got.get(p);
      if (!img) return;
      const src = document.createElement('canvas');
      src.width = img.width; src.height = img.height;
      src.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(img.data), img.width, img.height), 0, 0);
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(src, 0, 0, img.width, img.height, (i % 4) * 32, Math.floor(i / 4) * 32, 32, 32);
    });
    const px = ctx.getImageData(0, 0, 128, 64);
    assets.images.set('environment/moon_phases.png', { width: 128, height: 64, data: new Uint8Array(px.data.buffer, px.data.byteOffset, px.data.byteLength) });
  } catch (e) { console.warn('moon compat compose failed', e); }
}
