// gui-compat.js — rebuilds the legacy 1.8 GUI atlases (gui/icons.png and
// gui/widgets.png) out of 26.3 GUI sprites, plus the other legacy GUI files
// the modern jar dropped (dirt bg, creative tabs+scroller, server/pack
// arrows, spectator icons, stats icons, achievements frame+toast, demo bg,
// Mojang splash). The HUD/menus/button code blits fixed legacy cells; the
// modern jar moved GUI to gui/sprites/... or renamed files, so without this
// those screens are invisible or flat gray. Sprites resolve through the
// resource stack (packs override vanilla), composed with canvas 2D (smoothing
// off) into the exact legacy layout, then installed in assets.images so
// texture() picks them up like any decoded PNG.
import { decodePng } from '../util/png.js';

const SPR = 'gui/sprites/';
const HUD = SPR + 'hud/';
const HEART = HUD + 'heart/';

// [dx, dy, dw, dh, sprite-Rel-under-textures/]
function iconsOps() {
  const ops = [[0, 0, 16, 16, HUD + 'crosshair.png']];
  const put = (x, y, w, h, s) => ops.push([x, y, w, h, s]);
  put(16, 9, 9, 9, HUD + 'armor_empty.png');
  put(25, 9, 9, 9, HUD + 'armor_half.png');
  put(34, 9, 9, 9, HUD + 'armor_full.png');
  for (const [y, hc] of [[0, ''], [45, 'hardcore_']]) {
    put(16, y, 9, 9, HEART + (hc ? 'container_hardcore.png' : 'container.png'));
    put(25, y, 9, 9, HEART + (hc ? 'container_hardcore_blinking.png' : 'container_blinking.png'));
    for (const [u, fam] of [[16, ''], [52, 'poisoned_'], [88, 'withered_']]) {
      put(u + 36, y, 9, 9, HEART + fam + hc + 'full.png');
      put(u + 45, y, 9, 9, HEART + fam + hc + 'half.png');
      put(u + 54, y, 9, 9, HEART + fam + hc + 'full_blinking.png');
      put(u + 63, y, 9, 9, HEART + fam + hc + 'half_blinking.png');
      put(u + 144, y, 9, 9, HEART + (hc ? 'absorbing_hardcore_full.png' : 'absorbing_full.png'));
      put(u + 153, y, 9, 9, HEART + (hc ? 'absorbing_hardcore_half.png' : 'absorbing_half.png'));
    }
  }
  put(16, 27, 9, 9, HUD + 'food_empty.png');
  put(133, 27, 9, 9, HUD + 'food_empty_hunger.png');
  put(52, 27, 9, 9, HUD + 'food_full.png');
  put(61, 27, 9, 9, HUD + 'food_half.png');
  put(88, 27, 9, 9, HUD + 'food_full_hunger.png');
  put(97, 27, 9, 9, HUD + 'food_half_hunger.png');
  put(52, 9, 9, 9, HEART + 'vehicle_container.png');
  put(88, 9, 9, 9, HEART + 'vehicle_full.png');
  put(97, 9, 9, 9, HEART + 'vehicle_half.png');
  put(16, 18, 9, 9, HUD + 'air.png');
  put(25, 18, 9, 9, HUD + 'air_bursting.png');
  put(0, 64, 182, 5, HUD + 'experience_bar_background.png');
  put(0, 69, 182, 5, HUD + 'experience_bar_progress.png');
  put(0, 84, 182, 5, HUD + 'jump_bar_background.png');
  put(0, 89, 182, 5, HUD + 'jump_bar_progress.png');
  put(0, 74, 182, 5, SPR + 'boss_bar/pink_background.png');
  put(0, 79, 182, 5, SPR + 'boss_bar/pink_progress.png');
  for (let k = 0; k < 5; k++) put(0, 176 + k * 8, 10, 8, SPR + 'icon/ping_' + (5 - k) + '.png');
  put(0, 216, 10, 8, SPR + 'icon/ping_unknown.png');
  return ops;
}

function widgetsOps() {
  return [
    [0, 0, 182, 22, HUD + 'hotbar.png'],
    [0, 22, 24, 24, HUD + 'hotbar_selection.png'],
    [0, 46, 200, 20, SPR + 'widget/button_disabled.png'],
    [0, 66, 200, 20, SPR + 'widget/button.png'],
    [0, 86, 200, 20, SPR + 'widget/button_highlighted.png'],
    [0, 106, 20, 20, SPR + 'icon/language.png'],
    [0, 126, 20, 20, SPR + 'icon/language.png'],
  ];
}

// Dirt tile (options_background 32x32 = 2x2 modern 16px menu dirt; keeps the
// /32 tiling in dirtBackground/slot-list pixel-identical to legacy).
function dirtOps() {
  const t = 'gui/menu_list_background.png';
  return [[0, 0, 16, 16, t], [16, 0, 16, 16, t], [0, 16, 16, 16, t], [16, 16, 16, 16, t]];
}

// Achievements frame+toast: modern advancements window + toast sprite at the
// legacy cells the stats screen and HUD toast sample. Modern has no frame
// icons at the legacy cells, so overlay the 26x26 advancement frames
// (normal/special) and draw the tiny connector-line direction arrows.
function achieveOps() {
  return [
    [0, 0, 256, 256, 'gui/advancements/window.png'],
    [96, 202, 160, 32, SPR + 'toast/advancement.png'],
    [0, 202, 26, 26, SPR + 'advancements/task_frame_unobtained.png'],
    [26, 202, 26, 26, SPR + 'advancements/goal_frame_unobtained.png'],
    [114, 234, 7, 11, 'tri:right'], [107, 234, 7, 11, 'tri:left'],
    [96, 234, 11, 7, 'tri:down'], [96, 241, 11, 7, 'tri:up'],
  ];
}

// Creative tabs: 7 top + 7 bottom 26.3 designs (26x32 sprites stored unstretched
// in 28px legacy cells with a 2px gap) + scrollbar strip.
function tabsOps() {
  const ops = [];
  const C = 'gui/sprites/container/creative_inventory/';
  for (let c = 0; c < 7; c++) {
    ops.push([c * 28, 0, 26, 32, `${C}tab_top_unselected_${c + 1}.png`]);
    ops.push([c * 28, 32, 26, 32, `${C}tab_top_selected_${c + 1}.png`]);
    ops.push([c * 28, 64, 26, 32, `${C}tab_bottom_unselected_${c + 1}.png`]);
    ops.push([c * 28, 96, 26, 32, `${C}tab_bottom_selected_${c + 1}.png`]);
  }
  ops.push([232, 0, 12, 15, C + 'scroller.png'], [244, 0, 12, 15, C + 'scroller_disabled.png']);
  return ops;
}

// Server list + resource-pack arrows: legacy 256x256 with normal row (y=0)
// and highlighted row (y=32); x = 0 join/select, 32 unselect, 64 move down,
// 96 move up.
function arrowOps(kind) {
  const B = kind === 'server' ? SPR + 'server_list/' : SPR + 'transferable_list/';
  const names = kind === 'server' ? ['join', null, 'move_down', 'move_up'] : ['select', 'unselect', 'move_down', 'move_up'];
  const ops = [];
  names.forEach((n, i) => {
    if (!n) return;
    ops.push([i * 32, 0, 32, 32, B + n + '.png'], [i * 32, 32, 32, 32, B + n + '_highlighted.png']);
  });
  return ops;
}

// Spectator menu icons at the legacy cells.
function spectatorOps() {
  const S = SPR + 'spectator/';
  return [
    [0, 0, 16, 16, S + 'teleport_to_player.png'], [16, 0, 16, 16, S + 'teleport_to_team.png'],
    [128, 0, 16, 16, S + 'close.png'], [144, 0, 16, 16, S + 'scroll_left.png'],
    [160, 0, 16, 16, S + 'scroll_right.png'],
  ];
}

// Stats screen icons: slot bg + header button + sort arrows + column icons.
function statsIconsOps() {
  const S = SPR + 'statistics/';
  return [
    [0, 0, 18, 18, SPR + 'container/slot.png'], [0, 18, 18, 18, S + 'header.png'],
    [18, 0, 18, 18, S + 'sort_down.png'], [36, 0, 18, 18, S + 'sort_up.png'],
    [18, 18, 18, 18, S + 'item_crafted.png'], [36, 18, 18, 18, S + 'item_used.png'],
    [54, 18, 18, 18, S + 'block_mined.png'], [72, 18, 18, 18, S + 'item_broken.png'],
  ];
}

// Demo background: legacy file is a dirt tile panel; modern dropped it.
function demoOps() {
  const t = 'gui/menu_list_background.png';
  const ops = [];
  for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) ops.push([x * 16, y * 16, 16, 16, t]);
  return ops;
}

// Mojang splash: legacy file is a red MOJANG logo for the white boot screen;
// modern ships a white MOJANG STUDIOS logo (for the red screen). Tint it red.
function mojangOps() {
  return [[0, 0, 256, 256, 'gui/title/mojangstudios.png', 'tint:#ed1c24']];
}

function blitTo(ctx, img, dx, dy, dw, dh, tint) {
  const cv = document.createElement('canvas');
  cv.width = img.width; cv.height = img.height;
  const c2 = cv.getContext('2d');
  c2.putImageData(new ImageData(new Uint8ClampedArray(img.data), img.width, img.height), 0, 0);
  if (tint) { c2.globalCompositeOperation = 'source-in'; c2.fillStyle = tint; c2.fillRect(0, 0, cv.width, cv.height); }
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(cv, 0, 0, img.width, img.height, dx, dy, dw, dh);
}

function compose(w, h, ops, load) {
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  const ctx = cv.getContext('2d');
  ctx.clearRect(0, 0, w, h);
  for (const [dx, dy, dw, dh, rel, flag] of ops) {
    if (typeof rel === 'string' && rel.startsWith('tri:')) {
      // Legacy connector-line direction arrow (white triangle).
      const dir = rel.slice(4);
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      if (dir === 'right') { ctx.moveTo(dx, dy); ctx.lineTo(dx, dy + dh); ctx.lineTo(dx + dw, dy + dh / 2); }
      else if (dir === 'left') { ctx.moveTo(dx + dw, dy); ctx.lineTo(dx + dw, dy + dh); ctx.lineTo(dx, dy + dh / 2); }
      else if (dir === 'down') { ctx.moveTo(dx, dy); ctx.lineTo(dx + dw, dy); ctx.lineTo(dx + dw / 2, dy + dh); }
      else { ctx.moveTo(dx, dy + dh); ctx.lineTo(dx + dw, dy + dh); ctx.lineTo(dx + dw / 2, dy); }
      ctx.closePath(); ctx.fill();
      continue;
    }
    const img = load(rel);
    if (img) { try { blitTo(ctx, img, dx, dy, dw, dh, flag && flag.startsWith('tint:') ? flag.slice(5) : null); } catch (e) { /* keep going */ } }
  }
  const px = ctx.getImageData(0, 0, w, h);
  return { width: w, height: h, data: new Uint8Array(px.data.buffer, px.data.byteOffset, px.data.byteLength) };
}

// [legacy path, w, h, ops()]
const EXTRA = [
  ['gui/options_background.png', 32, 32, dirtOps],
  ['gui/achievement/achievement_background.png', 256, 256, achieveOps],
  ['gui/container/creative_inventory/tabs.png', 256, 256, tabsOps],
  ['gui/server_selection.png', 256, 256, () => arrowOps('server')],
  ['gui/resource_packs.png', 256, 256, () => arrowOps('pack')],
  ['gui/spectator_widgets.png', 256, 256, spectatorOps],
  ['gui/container/stats_icons.png', 128, 128, statsIconsOps],
  ['gui/demo_background.png', 256, 256, demoOps],
  ['gui/title/mojang.png', 256, 256, mojangOps],
];

// Compose all atlases and install them in assets.images. Safe to call when
// sprites are missing (leaves whatever imageAsync produced).
export async function composeLegacyGuiAtlases(assets) {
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
  for (const [, , , , rel] of iconsOps().concat(widgetsOps())) need.add(rel);
  for (const [, , , opsFn] of EXTRA) for (const [, , , , rel] of opsFn()) if (typeof rel === 'string' && !rel.startsWith('tri:')) need.add(rel);
  const got = new Map();
  await Promise.all([...need].map(async (rel) => {
    const r = load(rel);
    got.set(rel, r && r.then ? await r : r);
  }));
  const sync = (rel) => got.get(rel) || null;
  const put = (path, w, h, ops) => {
    try {
      assets.images.set(path, compose(w, h, ops, sync));
    } catch (e) { console.warn(path + ' compat compose failed', e); }
  };
  put('gui/icons.png', 256, 256, iconsOps());
  put('gui/widgets.png', 256, 256, widgetsOps());
  for (const [path, w, h, opsFn] of EXTRA) put(path, w, h, opsFn());
}
