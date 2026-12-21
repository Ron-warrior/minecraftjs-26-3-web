// particle-compat.js — rebuilds the legacy 1.8 particle atlases
// (particle/particles.png 128px 16x16 grid + entity/explosion.png 4x4 grid)
// out of 26.3 per-sprite files. Particle factories address fixed legacy
// cells; the modern jar only ships individual sprites, so without this all
// batchP/batchE particles (smoke, flame, rain, splash, notes, hearts,
// crits, spells, drips, explosions...) are invisible. Sprites resolve
// through the resource stack, composed with canvas 2D (smoothing off) into
// the exact legacy cell layout, then installed in assets.images so
// texture() picks them up like any decoded PNG. Cell -> sprite mapping is
// the 1.8 index semantics the factories use; sprite names come from the
// 26.3 particles/*.json definitions (read from the jar during V3 audit).
const P = 'particle/';

function cells() {
  const ops = [];
  const put = (idx, sprite) => ops.push([(idx % 16) * 8, Math.floor(idx / 16) * 8, sprite]);
  for (let i = 0; i < 8; i++) put(i, P + 'generic_' + i + '.png'); // smoke/poof/cloud/reddust/portal
  for (let i = 0; i < 4; i++) put(19 + i, P + 'splash_' + i + '.png'); // rain + splash
  put(32, P + 'bubble.png');
  // Real 26.3 ParticleTypes.NAUTILUS (id 85) sprite (conduit frame/target particles).
  put(85, P + 'nautilus.png');
  put(48, P + 'flame.png');
  put(49, P + 'lava.png');
  put(64, P + 'note.png');
  put(65, P + 'critical_hit.png');
  put(66, P + 'enchanted_hit.png');
  put(80, P + 'heart.png');
  put(81, P + 'angry.png');
  put(82, P + 'glint.png'); // happy_villager uses the glint sprite
  put(112, P + 'drip_fall.png');
  put(113, P + 'drip_hang.png');
  for (let i = 0; i < 8; i++) put(128 + i, P + 'spell_' + i + '.png');
  for (let i = 0; i < 8; i++) put(144 + i, P + 'effect_' + i + '.png');
  for (let i = 0; i < 8; i++) put(160 + i, P + 'spark_' + i + '.png');
  const letters = 'abcdefghijklmnopqrstuvwxyz';
  for (let i = 0; i < 26; i++) put(225 + i, P + 'sga_' + letters[i] + '.png');
  put(251, P + 'flash.png'); // firework spark (renderer points its uv here)
  return ops;
}

function explosionCells() {
  const ops = [];
  for (let i = 0; i < 16; i++) ops.push([(i % 4) * 16, Math.floor(i / 4) * 16, 16, 16, P + 'explosion_' + i + '.png']);
  return ops;
}

function blitTo(ctx, img, dx, dy, dw, dh) {
  const cv = document.createElement('canvas');
  cv.width = img.width; cv.height = img.height;
  cv.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(img.data), img.width, img.height), 0, 0);
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(cv, 0, 0, img.width, img.height, dx, dy, dw, dh);
}

// Compose both atlases and install them in assets.images. Safe to call when
// sprites are missing (leaves whatever imageAsync produced).
export async function composeLegacyParticleAtlases(assets) {
  const cache = new Map();
  const load = (rel) => {
    if (cache.has(rel)) return cache.get(rel);
    let img = null;
    try {
      const cur = assets.images.get(rel);
      if (cur && cur.width) img = cur;
    } catch { /* ignore */ }
    if (!img) {
      const task = assets.imageAsync(rel).catch(() => null);
      cache.set(rel, task);
      return task;
    }
    cache.set(rel, img);
    return img;
  };
  const need = new Set();
  for (const [, , rel] of cells()) need.add(rel);
  for (const [, , , , rel] of explosionCells()) need.add(rel);
  const got = new Map();
  await Promise.all([...need].map(async (rel) => {
    const r = load(rel);
    got.set(rel, r && r.then ? await r : r);
  }));
  const sync = (rel) => got.get(rel) || null;
  const compose = (size, ops) => {
    const cv = document.createElement('canvas');
    cv.width = cv.height = size;
    const ctx = cv.getContext('2d');
    ctx.clearRect(0, 0, size, size);
    for (const o of ops) {
      const dx = o[0], dy = o[1];
      const rel = o.length === 3 ? o[2] : o[4];
      const dw = o.length === 3 ? 8 : o[2], dh = o.length === 3 ? 8 : o[3];
      const img = sync(rel);
      if (img) { try { blitTo(ctx, img, dx, dy, dw, dh); } catch (e) { /* keep going */ } }
    }
    const px = ctx.getImageData(0, 0, size, size);
    return { width: size, height: size, data: new Uint8Array(px.data.buffer, px.data.byteOffset, px.data.byteLength) };
  };
  try {
    assets.images.set('particle/particles.png', compose(128, cells()));
  } catch (e) { console.warn('particles compat compose failed', e); }
  try {
    assets.images.set('entity/explosion.png', compose(64, explosionCells()));
  } catch (e) { console.warn('explosion compat compose failed', e); }
}
