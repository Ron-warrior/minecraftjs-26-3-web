import{updateWolfCollar,wolfTailAngle}from'./wolf-collar.js';
import{updateGuiEquipment,guiHandPoses}from'./gui-player-equipment.js';
import{paintingTiles,paintingTileLight}from'./painting.js';
import {isSquid,squidTentacle,squidMatrix} from '../game/squid-animation.js';
import {bedFacing} from '../game/bed-sleep.js';
import {nameUuid} from '../util/uuid-md5.js';
import {shadowGeometry} from './shadows.js';
import { EntityEffects, dragonCorpseMatrix } from './entity-effects.js';
import { poseInterval } from './lod.js';
import { SWIM_POSE, swimState } from '../game/swim-pose.js';
// Entity rendering (RenderManager + Render* classes) on the gfx scene graph.
import * as M from './entity-models.js';
import * as M263 from './entity-models263.js';
import * as OTHER from './other-entities263.js';
import { cellFromState263 } from '../world/ids263.js';
import { variantTexture263, variantInfo263, defaultVariantId263 } from '../world/entityVariants263.js';

const M_dragon = () => M.dragonParts();
import { entityMaterial, entityMesh, modelDevice } from './boxmodel.js';
import { applyTransform } from './item-renderer.js';
import { buildTextMeshes, destroyTextMeshes } from './text-mesh.js';
import { blocks } from '../world/blocks.js';
import { biomeInfoLive } from '../world/biome-live263.js';
import { resolveState } from '../world/blockstates.js';
import { FORMAT, colorParams, EntityParams } from '../gfx/device.js';
import { mat4, D2R, aabbInFrustum } from '../gfx/math.js';
import { Node, material, drawTree, toDraw, Batcher } from '../gfx/scene.js';
import { JavaRandom } from '../util/jrandom.js';
import { decodePng } from '../util/png.js';
import { decodeBase64 } from '../util/base64.js';
import { platform } from '../platform/platform.js';
// Skin downloads come from the multiplayer module (see _skinApi).
import { EntityFire } from './entity-fire.js';
import { GLOW_WIDTH_PX, glowColor, glowQuadVertices, glowVisible, makeGlowShell, syncTransforms } from './glow-outline.js';
import { decodeUtf8 } from '../util/utf8.js';

const ARMOR_MATS = ['leather', 'chainmail', 'iron', 'diamond', 'gold'];

// Vanilla 1.8.9 MapColor base colors (r, g, b). Index 0 = NONE (transparent).
const MAP_BASE_COLORS = [
  [0, 0, 0], [127, 178, 56], [247, 233, 163], [199, 199, 199], [255, 0, 0],
  [160, 160, 255], [167, 167, 167], [0, 124, 0], [255, 255, 255], [164, 168, 184],
  [151, 109, 77], [112, 112, 112], [64, 64, 255], [143, 119, 72], [255, 252, 245],
  [216, 127, 51], [178, 76, 216], [102, 153, 216], [229, 229, 51], [127, 204, 25],
  [242, 127, 165], [76, 76, 76], [153, 153, 153], [76, 127, 153], [127, 63, 178],
  [51, 76, 178], [102, 76, 51], [102, 127, 51], [153, 51, 51], [25, 25, 25],
  [250, 238, 77], [92, 219, 213], [74, 128, 255], [0, 217, 58], [129, 86, 49],
  [112, 2, 0],
];
// Shade multipliers: variant 0 = 180/255, 1 = 220/255, 2 = 255/255, 3 = 135/255
const MAP_SHADES = [180, 220, 255, 135];
// Map decoration marker pixels for the 128x128 map texture. Uses the real
// 26.3 decoration type names (red_x, woodland_mansion, player, banners...).
const MAP_DECO_COLOURS = { woodland_mansion: [128, 96, 64], ocean_monument: [64, 200, 220], ancient_city: [80, 160, 190], trial_chambers: [200, 150, 60], abandoned_camp: [180, 90, 60], mineshaft: [140, 140, 140], desert_pyramid: [230, 200, 110], jungle_temple: [70, 150, 70], swamp_hut: [110, 90, 70], warm_ocean_ruins: [100, 180, 170] };
const MAP_DYE_COLOURS = { white: [255, 255, 255], orange: [240, 150, 40], magenta: [190, 70, 190], light_blue: [110, 170, 240], yellow: [240, 230, 60], lime: [120, 220, 60], pink: [240, 140, 170], gray: [120, 120, 120], light_gray: [180, 180, 180], cyan: [60, 190, 200], purple: [130, 60, 190], blue: [60, 80, 220], brown: [120, 80, 50], green: [80, 150, 60], red: [220, 50, 50], black: [30, 30, 30] };
/** Draw one map decoration marker into a 128x128 RGBA map texture. */
export function mapMarkerPixels263(rgba, px, pz, type, direction = 0) {
  const t = String(type == null ? 'frame' : type).replace(/^minecraft:/, '');
  const cx = Math.round(Number(px) || 0), cz = Math.round(Number(pz) || 0);
  const put = (dx, dz, c, a = 255) => {
    const x = cx + dx, z = cz + dz;
    if (x < 0 || x > 127 || z < 0 || z > 127) return;
    const i = (z * 128 + x) * 4;
    rgba[i] = c[0]; rgba[i + 1] = c[1]; rgba[i + 2] = c[2]; rgba[i + 3] = a;
  };
  if (t === 'red_x' || t === 'target_x' || t === 'red_marker') {
    for (let d = -3; d <= 3; d++) { put(d, d, [220, 30, 30]); put(d, -d, [220, 30, 30]); }
    return;
  }
  if (t === 'player') {
    for (let dx = -2; dx <= 2; dx++) for (let dz = -2; dz <= 2; dz++) put(dx, dz, [245, 245, 245]);
    put(0, 0, [30, 30, 30]);
    const dir = Number(direction) & 15;
    const ox = Math.round(Math.sin((dir / 16) * Math.PI * 2) * 3), oz = Math.round(-Math.cos((dir / 16) * Math.PI * 2) * 3);
    put(ox, oz, [245, 245, 245]);
    return;
  }
  let col = MAP_DECO_COLOURS[t];
  if (!col && t.endsWith('_banner')) col = MAP_DYE_COLOURS[t.slice(0, -7)];
  if (!col) col = [230, 205, 70];
  for (let dx = -2; dx <= 2; dx++) for (let dz = -2; dz <= 2; dz++) put(dx, dz, col);
  put(0, 0, [30, 30, 30]);
}
const FLEECE = [[1, 1, 1], [0.85, 0.5, 0.2], [0.7, 0.3, 0.85], [0.4, 0.6, 0.85], [0.9, 0.9, 0.2], [0.5, 0.8, 0.1], [0.95, 0.5, 0.65], [0.3, 0.3, 0.3],
  [0.6, 0.6, 0.6], [0.3, 0.5, 0.6], [0.5, 0.25, 0.7], [0.2, 0.3, 0.7], [0.4, 0.3, 0.2], [0.4, 0.5, 0.2], [0.6, 0.2, 0.2], [0.1, 0.1, 0.1]];
const VILLAGER_TEX = ['farmer', 'librarian', 'priest', 'smith', 'butcher'];
const HORSE_COLORS = ['white', 'creamy', 'chestnut', 'brown', 'black', 'gray', 'darkbrown'];
const RABBIT_TEX = ['brown', 'white', 'black', 'white_splotched', 'gold', 'salt'];
const CAT_TEX = ['ocelot', 'black', 'red', 'siamese'];
// Modern cat skins: ocelot kept its name, tamed breeds gained a cat_ prefix.
const CAT_SKIN = { ocelot: 'ocelot', black: 'cat_black', red: 'cat_red', siamese: 'cat_siamese' };
// 26.3 cat breed skins (legacy meta order 0..10; default tabby when absent).
const CAT263_TEX = ['cat_tabby', 'cat_black', 'cat_red', 'cat_siamese', 'cat_british_shorthair',
  'cat_calico', 'cat_persian', 'cat_ragdoll', 'cat_white', 'cat_jellie', 'cat_all_black'];
const CAT263_SKINS = new Set(CAT263_TEX);
const AXOLOTL263_TEX = ['axolotl_wild', 'axolotl_lucy', 'axolotl_gold', 'axolotl_cyan', 'axolotl_blue'];
const FROG263_TEX = ['frog_temperate', 'frog_warm', 'frog_cold'];
const PANDA263_TEX = ['panda', 'panda_lazy', 'panda_worried', 'panda_playful', 'panda_aggressive', 'panda_weak', 'panda_brown'];
// 26.x farm-animal variants by climate (cold/warm/temperate). Vanilla uses
// biome tags; the 1.8 biome set has no modern biomes, so approximate with the
// 1.8 temperature the world actually stores: <=0.15 cold (snowy), >=0.95 warm
// (desert/savanna/jungle/mesa). Falls back to temperate (GUI doll, no pos).
function farmVariant(game, e) {
  try {
    const w = game && game.world;
    if (!w || e.x === undefined || e.z === undefined) return 'temperate';
    const t = (biomeInfoLive(w, Math.floor(e.x), Math.floor(e.z)) || {}).temperature;
    if (t === undefined) return 'temperate';
    if (t <= 0.15) return 'cold';
    if (t >= 0.95) return 'warm';
    return 'temperate';
  } catch { return 'temperate'; }
}
const PAINTINGS = {
  Kebab: [16, 16, 0, 0], Aztec: [16, 16, 16, 0], Alban: [16, 16, 32, 0], Aztec2: [16, 16, 48, 0], Bomb: [16, 16, 64, 0], Plant: [16, 16, 80, 0],
  Wasteland: [16, 16, 96, 0], Pool: [32, 16, 0, 32], Courbet: [32, 16, 32, 32], Sea: [32, 16, 64, 32], Sunset: [32, 16, 96, 32], Creebet: [32, 16, 128, 32],
  Wanderer: [16, 32, 0, 64], Graham: [16, 32, 16, 64], Match: [32, 32, 0, 128], Bust: [32, 32, 32, 128], Stage: [32, 32, 64, 128], Void: [32, 32, 96, 128],
  SkullAndRoses: [32, 32, 128, 128], Wither: [32, 32, 160, 128], Fighters: [64, 32, 0, 96], Pointer: [64, 64, 0, 192], Pigscene: [64, 64, 64, 192],
  BurningSkull: [64, 64, 128, 192], Skeleton: [64, 48, 192, 64], DonkeyKong: [64, 48, 192, 112],
};
const STATE_OPAQUE = { blend: 'none' };
const CULLABLE = new Set(['player', 'mob', 'armorstand', 'item', 'xp', 'arrow', 'projectile', 'falling', 'tnt', 'boat', 'minecart', 'crystal']);
const STATE_ALPHA = { blend: 'alpha', depthWrite: false };
const GLINT_PARAMS = new EntityParams().setTint(0.5 * 0.75, 0.25 * 0.75, 0.8 * 0.75, 1).setFullBright(true).setNoLighting(true).setAlphaTest(0);

// UUID.hashCode for default skin selection
function uuidHash(uuid) {
  const hex = uuid.replace(/-/g, '');
  const most = BigInt.asIntN(64, BigInt('0x' + hex.slice(0, 16)));
  const least = BigInt.asIntN(64, BigInt('0x' + hex.slice(16)));
  const hilo = most ^ least;
  return Number(BigInt.asIntN(32, hilo >> 32n)) ^ Number(BigInt.asIntN(32, hilo));
}

// Box with explicit per-face UV rectangles (in texture pixels): faces = { px, nx, py, ny, pz, nz: [u0, v0, u1, v1] }
function uvBoxMesh(w, h, d, faces, texW, texH) {
  const x0 = -w / 2, x1 = w / 2, y0 = -h / 2, y1 = h / 2, z0 = -d / 2, z1 = d / 2;
  const pos = [], uv = [], nor = [];
  const face = (pts, r, n) => {
    const t = [[r[0], r[1]], [r[0], r[3]], [r[2], r[3]], [r[2], r[1]]];
    for (let i = 0; i < 4; i++) { pos.push(...pts[i]); uv.push(t[i][0] / texW, t[i][1] / texH); nor.push(...n); }
  };
  face([[x0, y1, z1], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1]], faces.pz, [0, 0, 1]);
  face([[x1, y1, z0], [x1, y0, z0], [x0, y0, z0], [x0, y1, z0]], faces.nz, [0, 0, -1]);
  face([[x1, y1, z1], [x1, y0, z1], [x1, y0, z0], [x1, y1, z0]], faces.px, [1, 0, 0]);
  face([[x0, y1, z0], [x0, y0, z0], [x0, y0, z1], [x0, y1, z1]], faces.nx, [-1, 0, 0]);
  face([[x0, y1, z0], [x0, y1, z1], [x1, y1, z1], [x1, y1, z0]], faces.py, [0, 1, 0]);
  face([[x0, y0, z1], [x0, y0, z0], [x1, y0, z0], [x1, y0, z1]], faces.ny, [0, -1, 0]);
  return entityMesh(pos, uv, nor, null, { quads: true });
}

// Camera facing unit quad in FORMAT.color (centred), uv rect given
function spriteMesh(device, u0, v0, u1, v1, w = 1, h = 1) {
  const x = w / 2, y = h / 2;
  const data = new Float32Array([
    -x, y, 0, u0, v0, 1, 1, 1, 1,
    -x, -y, 0, u0, v1, 1, 1, 1, 1,
    x, -y, 0, u1, v1, 1, 1, 1, 1,
    x, y, 0, u1, v0, 1, 1, 1, 1,
  ]);
  return device.createMesh(FORMAT.color, data, { quads: true });
}


let _skinApi = null, _skinApiPromise = null;
async function skinApi() {
  if (_skinApi) return _skinApi;
  if (!_skinApiPromise) {
    _skinApiPromise = (async () => {
      const { loadModule } = await import('../modules/runtime.js');
      const { mod } = await loadModule('multiplayer');
      _skinApi = mod;
      return _skinApi;
    })();
  }
  return _skinApiPromise;
}

export class EntityRenderer {
  constructor(game) {
    this.game = game;
    this.r = game.renderer;
    this.device = game.device;
    this.group = game.renderer.entityRoot;
    this.visuals = new Map();
    this.skins = new Map(); // uuid -> { path, slim, texture?, legacy }
    this.resolve = (t) => (typeof t === 'function' ? t() : game.assets.texture(t));
    this.fire = new EntityFire(game);
    this.effects = new EntityEffects(game);
    this.meshCache = new Map();
    this.atlasTex = () => game.assets.atlasTexture;
    this._glowMat = null; // shared outline material (made on first glowing entity)
  }

  // Material for the outline mask pass: the posed model drawn flat, no shading,
  // no texture detail, depth on inside the mask target only (the pass clears its
  // own depth, so nothing is tested against the world). One material per colour:
  // the mask stores the entity's team colour, so two teams get two rings in one
  // pass.
  _glowMaterial(color) {
    const tex = this.device.white;
    if (!tex) return null;
    const key = color.map((v) => v.toFixed(3)).join(',');
    this._glowMats = this._glowMats || new Map();
    let m = this._glowMats.get(key);
    if (m) return m;
    m = entityMaterial(tex, { alphaTest: 0, fullBright: true, noLighting: true, cull: true, depthWrite: true });
    m.params.setTint(color[0], color[1], color[2], 1);
    m.params.setOverlay(0, 0, 0, 0);
    m.params.setAlphaTest(0);
    m.state = { blend: 'none', depthTest: true, depthWrite: true, cull: true };
    this._glowMats.set(key, m);
    return m;
  }

  // Draw every glowing entity into the outline mask target. Only those entities,
  // in a flat colour, with depth inside the target so each hides its own far side.
  drawGlowMask(device) {
    let n = 0;
    for (const v of this.visuals.values()) {
      if (!v.glow || !v.glow.on || !v.root.visible) continue;
      const mat = v.glow.mat;
      if (!mat) continue;
      v.glow.holder.visible = true;
      v.root.updateWorld(null, null);
      const parts = [];
      v.glow.holder.traverse((node) => {
        if (!node.visible) return;
        for (const d of node.drawables) if (d.mesh && d.mesh.vertexCount) parts.push({ mesh: d.mesh, world: node.world });
      });
      for (const part of parts) {
        device.draw({ mesh: part.mesh, pipeline: 'entity', textures: [device.white], params: mat.params.p, model: part.world, state: mat.state });
      }
      v.glow.holder.visible = false;
      if (parts.length) n++;
    }
    return n;
  }

  // The outline post pass: entity silhouettes into an offscreen target, then a
  // full-screen edge detect over that target, drawn over the scene with alpha
  // blend and no depth test. A ring of GLOW_WIDTH_PX pixels, closed and hollow.
  drawGlowOutline(device) {
    let any = false;
    for (const v of this.visuals.values()) if (v.glow && v.glow.on && v.root.visible) { any = true; break; }
    if (!any) { this._glowEmpty = true; return; }
    this._glowEmpty = false;
    const w = device.width, h = device.height;
    let t = this._glowTarget;
    if (!t || t.width !== w || t.height !== h) {
      if (t) device.destroyTexture(t);
      t = this._glowTarget = device.createRenderTarget(w, h);
    }
    device.setRenderTarget(t, [0, 0, 0, 0]);
    this.drawGlowMask(device);
    device.setRenderTarget(null);
    if (!this._glowQuad) this._glowQuad = device.createMesh(FORMAT.color, glowQuadVertices());
    const p = this._glowParams || (this._glowParams = new Float32Array(16));
    p[0] = 17;                     // program: glow edge detect
    p[1] = 1; p[2] = 0; p[3] = 0; p[4] = 1;  // ring alpha (colour comes from the mask)
    p[5] = GLOW_WIDTH_PX;          // ring width in pixels
    device.draw({ mesh: this._glowQuad, pipeline: 'post', textures: [t], params: p, state: { blend: 'alpha', depthTest: false, depthWrite: false } });
  }

  // Glowing (effect 24): keep an inverted-hull copy of the posed model in sync
  // and show it only while the effect lasts. Non-living visuals have no body
  // model to outline and keep the tint only.
  _updateGlow(e, v) {
    const on = glowVisible(e) || !!(e.glowing && !e.invisible);
    if (!v.yawGroup) { if (v.glow) v.glow.holder.visible = false; return; }
    if (!v.glow) {
      const shell = makeGlowShell(v.yawGroup, null);
      if (!shell) return;
      v.root.add(shell.holder);
      v.glow = shell;
    }
    // per-entity colour: white without a team, the team colour with one
    const col = glowColor(e, v.glow.color || [1, 1, 1, 1]);
    const mat = this._glowMaterial(col);
    if (!mat) return;
    if (v.glow.mat !== mat) { v.glow.mirror.setMaterial(mat); v.glow.mat = mat; }
    v.glow.color = col;
    syncTransforms(v.yawGroup, v.glow.mirror);
    // The mask copy is never part of the scene draw: drawGlowMask turns it on
    // only while the outline target is bound.
    v.glow.holder.visible = false;
    v.glow.on = on;
  }

  // Drop everything (resource reload / world change)
  reset() {
    this.effects.reset();
    for (const id of [...this.visuals.keys()]) this.remove({ id });
    for (const m of this.meshCache.values()) this.device.destroyMesh(m);
    this.meshCache.clear();
    this._guiModel = null;this._guiEquipment=null;
  }

  _cachedMesh(key, make) {
    let m = this.meshCache.get(key);
    if (m === undefined) { m = make(); this.meshCache.set(key, m); }
    return m;
  }

  remove(e) {
    this.effects.remove(e.id);
    const v = this.visuals.get(e.id);
    if (!v) return;
    this.group.remove(v.root);
    if (v.line) this.group.remove(v.line);
    for (const m of v.ownMeshes || []) this.device.destroyMesh(m);
    destroyTextMeshes(this.device, v.tagMeshes);
    this.visuals.delete(e.id);
  }

  tick() {}

  // ---------------------------------------------------------------- skins

  // The player's textures property from the tab list (null until the server sends one)
  _texturesProp(uuid) {
    const info = this.game.scoreboard.players && this.game.scoreboard.players.get(uuid);
    const prop = info && info.properties && info.properties.find((p) => p.name === 'textures');
    return prop ? prop.value : null;
  }

  // NetworkPlayerInfo / SkinManager.loadProfileTextures: skin and cape from the player's textures property. The record
  // is redone when the property arrives or changes (the model may be drawn before the tab list entry). With no textures
  // from the server, the local player falls back to its own Mojang profile when the server's UUID is the account's.
  skinFor(e) {
    // local-SP has no session UUID (updateSelf leaves it undefined); the
    // renderer draws self whenever the player sleeps, so fall back to the
    // nil UUID (same idiom as hand-renderer) instead of crashing uuidHash.
    if (!e.uuid) e.uuid = '00000000-0000-0000-0000-000000000000';
    const streamed=this.game.eaglerTextures?.request(e.uuid);if(streamed)return streamed;
    const value = this._texturesProp(e.uuid);
    let s = this.skins.get(e.uuid);
    if (s && (s.propValue === value || (value === null && s.propValue !== undefined && s.fromSession))) return s;
    const slim = (uuidHash(e.uuid) & 1) === 1;
    const fresh = { path: slim ? 'entity/alex.png' : 'entity/steve.png', slim, texture: null, propValue: value };
    if (s) this._rebuild(e.uuid);
    s = fresh;
    this.skins.set(e.uuid, s);
    if (value) this._loadTextures(s, e.uuid, value);
    else {
      skinApi().then((api) => { if (e.uuid && api.uuidSkinProxyAvailable()) this._loadSkin(s, e.uuid, null); }).catch(() => {});
      if(e.uuid&&e.uuid===this.game.playerUuid)this._sessionTextures(s,e.uuid);
    }
    return s;
  }

  // Decorative player-head blocks/items carry a full GameProfile in SkullOwner.
  skullTexture(owner) {
    let url=null;
    try {
      const property=owner?.Properties?.textures?.[0];
      const value=property?.Value??property?.value;
      if(value)url=JSON.parse(decodeUtf8(decodeBase64(value))).textures?.SKIN?.url;
    }catch{ /* Malformed profiles use the default head. */ }
    if(typeof url!=='string'||!/^https?:\/\//i.test(url))return ()=>this.game.assets.texture('entity/steve.png');
    const key=nameUuid(new TextEncoder().encode('EaglercraftSkinURL:'+url));
    return ()=>{
      let skin=this.game.eaglerTextures?.requestUrl(url);
      if(!skin){skin=this.skins.get(key);if(!skin){skin={path:'entity/steve.png',slim:false,texture:null};this.skins.set(key,skin);this._loadSkin(skin,key,url);}}
      return skin.texture||this.game.assets.texture(skin.path);
    };
  }

  _sessionTextures(s, uuid) {
    const acc = this.game.accounts && this.game.accounts.active();
    if (!acc || acc.type !== 'microsoft' || !acc.uuid || acc.uuid.replace(/-/g, '') !== uuid.replace(/-/g, '')) return;
    s.fromSession = true;
    skinApi().then((api) => api.fetchSkinProfile(uuid)).then((j) => {
      const prop = (j.properties || []).find((p) => p.name === 'textures');
      if (prop && this.skins.get(uuid) === s) this._loadTextures(s, uuid, prop.value);
    }).catch(() => {});
  }

  _loadSkin(s, uuid, url) {
    skinApi().then((api) => api.fetchSkin(url, uuid)).then((bytes) => {
          if (this.skins.get(uuid) !== s) return;
          // ImageBufferDownload.parseUserSkin: 64x64 layout, opaque base layer
          const img = parseUserSkin(decodePng(bytes));
          s.legacy = false;
          s.image = img;
          s.texture = this.game.assets.makeTexture('skin:' + uuid, img.width, img.height, img.data);
          this._rebuild(uuid);
        }).catch(() => {});
  }

  _loadTextures(s, uuid, value) {
    try {
      const tj = JSON.parse(decodeUtf8(decodeBase64(value)));
      const skin = tj.textures && tj.textures.SKIN;
      if(!skin?.url) skinApi().then((api) => { if (api.uuidSkinProxyAvailable()) this._loadSkin(s, uuid, null); }).catch(() => {});
      if (skin && skin.url) {
        s.slim = !!(skin.metadata && skin.metadata.model === 'slim');
        this._loadSkin(s, uuid, skin.url);
      }
      // Mojang capes (LayerCape), used as downloaded
      const cape = tj.textures && tj.textures.CAPE;
      if (cape && cape.url) {
        skinApi().then((api) => api.fetchSkin(cape.url, uuid, 'cape')).then((bytes) => {
          const img = decodePng(bytes);
          s.cape = this.game.assets.makeTexture('cape:' + uuid, img.width, img.height, img.data);
          this._rebuild(uuid);
        }).catch(() => {});
      }
    } catch (err) { /* bad property */ }
  }

  // Texture reference for a skin (falls back to the default skin until loaded)
  skinTex(s) { return () => s.texture || this.game.assets.texture(s.path); }

  // Changing the HTTP template must also discard failed/pending downloads and the local hand skin.
  reloadSkins() {
    const known = new Set(this.skins.keys());
    for (const [id,v] of this.visuals) if (known.has(v.uuid)) this.remove({id});
    this.skins.clear(); this._guiModel = null;
    this.game.handRenderer?.invalidateSkin();
  }

  _rebuild(uuid) {
    for (const [id, v] of this.visuals) if (v.uuid === uuid) { const e = this.game.entities.get(id); if (e) this.remove(e); }
    if (uuid === this.game.playerUuid) { this._guiModel = null; if (this.game.handRenderer) this.game.handRenderer.invalidateSkin(); }
  }

  // Texture (or path) of a player's skin, for GUI drawing (tab list faces)
  skinImage(p) {
    const s = this.skinFor({ uuid: p.uuid });
    return s.texture || s.path;
  }

  // ---------------------------------------------------------------- building visuals

  _texFor(e) {
    if (e.kind === 'player') return null;
    if (e.kind === 'armorstand') return 'entity/armorstand/armorstand.png';
    const t = e.type;
    // 26.3 moved most entity skins into per-mob subdirs (and renamed a few);
    // paths below are verified against the 26.3 jar (audit-v2, 2026-11-30).
    switch (t) {
      case 50: return 'entity/creeper/creeper.png';
      case 51: return e.wither ? 'entity/skeleton/wither_skeleton.png' : 'entity/skeleton/skeleton.png';
      case 52: return 'entity/spider/spider.png';
      case 53: case 54: return e.villagerZombie ? 'entity/zombie_villager/zombie_villager.png' : 'entity/zombie/zombie.png';
      case 55: return 'entity/slime/slime.png';
      case 56: return 'entity/ghast/ghast.png';
      case 57: return 'entity/piglin/zombified_piglin.png';
      case 58: return 'entity/enderman/enderman.png';
      case 59: return 'entity/spider/cave_spider.png';
      case 60: return 'entity/silverfish/silverfish.png';
      case 61: return 'entity/blaze/blaze.png';
      case 62: return 'entity/slime/magmacube.png';
      case 64: return 'entity/wither/wither.png';
      case 65: return 'entity/bat/bat.png';
      case 66: return 'entity/witch/witch.png';
      case 67: return 'entity/endermite/endermite.png';
      case 68: return e.elder ? 'entity/guardian/guardian_elder.png' : 'entity/guardian/guardian.png';
      case 90: { const vt = variantTexture263('pig_variant', e.pigVariant263); return (vt ? vt + '.png' : 'entity/pig/pig_' + farmVariant(this.game, e) + '.png'); }
      case 91: return 'entity/sheep/sheep.png';
      case 92: { const vt = variantTexture263('cow_variant', e.cowVariant263); return (vt ? vt + '.png' : 'entity/cow/cow_' + farmVariant(this.game, e) + '.png'); }
      case 93: { const vt = variantTexture263('chicken_variant', e.chickenVariant263); return (vt ? vt + '.png' : 'entity/chicken/chicken_' + farmVariant(this.game, e) + '.png'); }
      case 94: return 'entity/squid/squid.png';
      case 95: {
        const wt = variantTexture263('wolf_variant', e.wolfVariant263 ?? defaultVariantId263('wolf_variant'), { tamed: !!e.tamed, angry: !!e.angry, baby: !!e.child });
        return (wt || (e.tamed ? 'entity/wolf/wolf_tame' : e.angry ? 'entity/wolf/wolf_angry' : 'entity/wolf/wolf')) + '.png';
      }
      case 96: return 'entity/cow/mooshroom_red.png';
      case 97: return 'entity/snow_golem/snow_golem.png';
      case 98: return 'entity/cat/' + (CAT_SKIN[CAT_TEX[e.catType || 0]] || 'ocelot') + '.png';
      case 99: return 'entity/iron_golem/iron_golem.png';
      case 100: {
        const ht = e.horseType || 0;
        if (ht === 1) return 'entity/horse/donkey.png';
        if (ht === 2) return 'entity/horse/mule.png';
        if (ht === 3) return 'entity/horse/horse_zombie.png';
        if (ht === 4) return 'entity/horse/horse_skeleton.png';
        return 'entity/horse/horse_' + (HORSE_COLORS[(e.horseVariant || 0) & 0xff] || 'white') + '.png';
      }
      case 101: return 'entity/rabbit/rabbit_' + (e.rabbitType === 99 ? 'caerbannog' : (RABBIT_TEX[e.rabbitType || 0] || 'brown')) + '.png';
      case 102: return 'entity/turtle/turtle.png';
      case 103: return 'entity/zombie/drowned.png';
      case 104: return 'entity/phantom/phantom.png';
      case 105: return 'entity/fish/cod.png';
      case 106: return 'entity/fish/salmon.png';
      case 107: return 'entity/fish/pufferfish.png';
      case 108: return (e.tropShape || 0) === 1 ? 'entity/fish/tropical_b.png' : 'entity/fish/tropical_a.png';
      case 109: return 'entity/dolphin/dolphin.png';
      case 110: return 'entity/zombie/husk.png';
      case 111: return 'entity/skeleton/stray.png';
      case 112: return 'entity/bear/polarbear.png';
      case 113: return 'entity/illager/vindicator.png';
      case 114: return 'entity/illager/evoker.png';
      case 115: return (e.vexCharge ? 'entity/illager/vex_charging.png' : 'entity/illager/vex.png');
      case 116: return 'entity/llama/llama_' + (['brown', 'creamy', 'gray', 'white'][e.llamaCoat || 0] || 'creamy') + '.png';
      case 117: return 'entity/parrot/parrot_' + (['red_blue', 'blue', 'green', 'yellow_blue', 'grey'][e.parrotVariant || 0] || 'red_blue') + '.png';
      case 120: return 'entity/villager/villager.png';
      case 121: return 'entity/allay/allay.png';
      case 122: return 'entity/armadillo/armadillo.png';
      case 123: return 'entity/axolotl/' + (AXOLOTL263_TEX[e.axolotlVariant | 0] || 'axolotl_wild') + '.png';
      case 124: return e.angry ? 'entity/bee/bee_angry.png' : e.nectar ? 'entity/bee/bee_nectar.png' : 'entity/bee/bee.png';
      case 125: return 'entity/skeleton/bogged.png';
      case 126: return 'entity/breeze/breeze.png';
      case 127: return 'entity/camel/camel.png';
      case 128: return 'entity/camel/camel_husk.png';
      case 129: {
        const ct = e.catType;
        const ctTex = variantTexture263('cat_variant', ct ?? defaultVariantId263('cat_variant'));
        if (ctTex) return ctTex + '.png';
        if (typeof ct === 'string') return 'entity/cat/' + (CAT_SKIN[ct] || (/^cat_/.test(ct) ? ct : 'ocelot')) + '.png';
        return 'entity/cat/cat_black.png';
      }
      case 130: return 'entity/copper_golem/copper_golem.png';
      case 131: return 'entity/creaking/creaking.png';
      case 132: return 'entity/guardian/guardian_elder.png';
      case 133: return e.foxType === 1 ? 'entity/fox/fox_snow.png' : 'entity/fox/fox.png';
      case 134: {
        const ft = variantTexture263('frog_variant', e.frogVariant ?? defaultVariantId263('frog_variant'));
        if (ft) return ft + '.png';
        return 'entity/frog/frog_temperate.png';
      }
      case 135: return 'entity/ghast/happy_ghast.png';
      case 136: return 'entity/squid/glow_squid.png';
      case 137: return 'entity/goat/goat.png';
      case 138: return 'entity/hoglin/hoglin.png';
      case 139: return 'entity/illager/illusioner.png';
      case 140: return 'entity/horse/mule.png';
      case 141: return 'entity/nautilus/nautilus.png';
      case 142: return 'entity/panda/' + (PANDA263_TEX[e.pandaVariant | 0] || 'panda') + '.png';
      case 143: return 'entity/skeleton/parched.png';
      case 144: return 'entity/piglin/piglin.png';
      case 145: return 'entity/piglin/piglin_brute.png';
      case 146: return 'entity/illager/pillager.png';
      case 147: return 'entity/illager/ravager.png';
      case 148: return 'entity/horse/horse_skeleton.png';
      case 149: return 'entity/sniffer/sniffer.png';
      case 150: return 'entity/strider/strider.png';
      case 151: return 'entity/sulfur_cube/sulfur_cube_outer.png';
      case 152: return 'entity/tadpole/tadpole.png';
      case 153: return 'entity/equipment/llama_body/trader_llama.png';
      case 154: return 'entity/wandering_trader/wandering_trader.png';
      case 155: return 'entity/warden/warden.png';
      case 156: return 'entity/skeleton/wither_skeleton.png';
      case 157: return 'entity/hoglin/zoglin.png';
      case 158: {
        const zt = variantTexture263('zombie_nautilus_variant', e.zombieNautilusVariant263 ?? e.metaVariant ?? defaultVariantId263('zombie_nautilus_variant'));
        if (zt) return zt + '.png';
        return 'entity/nautilus/zombie_nautilus.png';
      }
      case 159: return 'entity/zombie_villager/zombie_villager.png';
      default: return 'entity/steve.png';
    }
  }

  _modelFor(e) {
    if (e.kind === 'player') {
      const s = this.skinFor(e);
      return M.playerModel(s.slim, 64, 64);
    }
    if (e.kind === 'armorstand') return M.armorStand();
    switch (e.type) {
      case 50: return M.creeper();
      case 51: return M.skeleton();
      case 52: case 59: return M.spider();
      case 53: case 54: return M.zombie(64, 64, !!e.villagerZombie);
      case 57: return M.zombie(64, 64);
      case 55: return M.slime(false);
      case 56: return M.ghast();
      case 58: return M.enderman();
      case 60: return M.silverfish();
      case 61: return M.blaze();
      case 62: return M.magmaCube();
      case 64: return M.wither();
      case 65: return M.bat();
      case 66: return M.villager(64, 128, true);
      case 67: return M.endermite();
      case 68: return M.guardian();
      case 90: return M.pig();
      case 91: return M.sheep(false);
      case 92: case 96: return M.cow();
      case 93: return M.chicken();
      case 94: return M.squid();
      case 95: return M.wolf();
      case 97: return M.snowman();
      case 98: return M.ocelot();
      case 99: return M.ironGolem();
      case 100: return M.horse();
      case 101: return M.rabbit();
      case 102: return M.turtle();
      case 103: return M.zombie(64, 64);
      case 104: return M.phantom();
      case 105: return M.cod();
      case 106: return M.salmon();
      case 107: return M.pufferfish(e.puff || 0);
      case 108: return (e.tropShape || 0) === 1 ? M.tropicalB() : M.tropicalA();
      case 109: return M.dolphin();
      case 110: return M.zombie(64, 64);
      case 111: return M.skeleton();
      case 112: return M.polarbear();
      case 113: return M.illager(false);
      case 114: return M.illager(true);
      case 115: return M.vex();
      case 116: return M.llama();
      case 117: return M.parrot();
      case 120: return M.villager(64, 64, false);
      case 121: return M263.allay();
      case 122: return M263.armadillo();
      case 123: return M263.axolotl();
      case 124: return M263.bee();
      case 125: return M263.bogged();
      case 126: return M263.breeze();
      case 127: return M263.camel();
      case 128: return M263.camelHusk();
      case 129: return M263.cat();
      case 130: return M263.copperGolem();
      case 131: return M263.creaking();
      case 132: return M263.elderGuardian();
      case 133: return M263.fox();
      case 134: return M263.frog();
      case 135: return M263.happyGhast();
      case 136: return M263.glowSquid();
      case 137: return M263.goat();
      case 138: return M263.hoglin();
      case 139: return M263.illusioner();
      case 140: return M263.mule();
      case 141: return M263.nautilus();
      case 142: return M263.panda();
      case 143: return M263.parched();
      case 144: return M263.piglin();
      case 145: return M263.piglinBrute();
      case 146: return M263.pillager();
      case 147: return M263.ravager();
      case 148: return M263.skeletonHorse();
      case 149: return M263.sniffer();
      case 150: return M263.strider();
      case 151: return M263.sulfurCube();
      case 152: return M263.tadpole();
      case 153: return M263.traderLlama();
      case 154: return M263.wanderingTrader();
      case 155: return M263.warden();
      case 156: return M263.witherSkeleton();
      case 157: return M263.zoglin();
      case 158: return M263.zombieNautilus();
      case 159: return M263.zombieVillager();
      default: return M.biped();
    }
  }

  _makeModelObject(model, mat) {
    const g = new Node();
    const roots = model && Array.isArray(model.roots) ? model.roots : [];
    if (!roots.length) {
      console.warn('entity render: model has no roots; skipping');
      return g;
    }
    const built = [];
    for (const r of roots) {
      if (!r || typeof r.build !== 'function') {
        console.warn('entity render: skipping model root without build()');
        continue;
      }
      let obj;
      try { obj = r.build(); } catch (err) {
        console.warn('entity render: skipping model root that failed to build', err);
        continue;
      }
      if (!obj || typeof obj !== 'object') {
        console.warn('entity render: skipping model root with invalid build result');
        continue;
      }
      g.add(obj);
      built.push(r);
    }
    for (const r of built) {
      if (typeof r.setMaterial === 'function') r.setMaterial(mat);
      else console.warn('entity render: model root has no setMaterial()');
    }
    if (!built.length) console.warn('entity render: model has no usable roots; skipping');
    return g;
  }

  // LayerMooshroomMushroom: red mushroom block models, two on the back and one on the head
  _addMushrooms(v, model) {
    const bm = this.game.assets.modelStore.bakeVariant('red_mushroom', {}, 'normal', 0);
    const mesh = bm && this.game.itemRenderer.blockMesh({ baked: bm, name: 'red_mushroom' });
    if (!mesh) return;
    const mat = this._mat(v, this.atlasTex, { alphaTest: 0.1 });
    // block meshes are centred, so translate(-0.5, -0.5, 0.5) becomes (0, 0, 1) plus the block's centre offset
    const block = () => { const n = new Node(); n.position.set(0, 0, 1); n.addDrawable(mesh, mat); return n; };
    const chain = (ops, leaf) => {
      let root = null, cur = null;
      for (const [k, x, y, z] of ops) {
        const n = new Node();
        if (k === 't') n.position.set(x, y, z); else if (k === 's') n.scale.set(x, y, z); else n.rotation.set(0, x * D2R, 0);
        if (cur) cur.add(n); else root = n;
        cur = n;
      }
      cur.add(leaf);
      return root;
    };
    const back = new Node();
    back.position.set(0, -1.5078125, 0);
    back.add(chain([['s', 1, -1, 1], ['t', 0.2, 0.35, 0.5], ['r', 42]], (() => {
      const g = new Node();
      g.add(block());
      g.add(chain([['t', 0.1, 0, -0.6], ['r', 42]], block()));
      return g;
    })()));
    v.scaleGroup.add(back);
    v.mushroomBack = back;
    if (model.parts.head && model.parts.head.obj) {
      const h = new Node(); h.scale.set(16, 16, 16); // undo the 1/16 model units: head.postRender(0.0625)
      h.add(chain([['s', 1, -1, 1], ['t', 0, 0.7, -0.2], ['r', 12]], block()));
      model.parts.head.obj.add(h);
      v.mushroomHead = h;
    }
  }

  _mat(v, tex, opts) {
    const m = entityMaterial(tex, opts);
    v.materials.push(m);
    return m;
  }

  _buildLiving(e) {
    const v = { root: new Node(), materials: [], layers: [], kind: 'living', uuid: e.uuid };
    const texPath = this._texFor(e);
    const tex = e.kind === 'player' ? this.skinTex(this.skinFor(e)) : (texPath || 'entity/steve.png');
    v.texPath = texPath;
    const model = this._modelFor(e);
    // parrot 117 joins the double-sided set: the undertail-covert fin is a
    // zero-thickness plane (exact jar geometry); like vex wings it must show
    // its painted -x island from both sides.
    const mat = this._mat(v, tex, { alphaTest: 0.1, cull: !(e.kind === 'player' || e.type === 68 || e.type === 115 || e.type === 117) });
    // vex wings are zero-thickness planes (Bedrock geo): single-sided
    // culling would eat the unpainted +z island's faces (see boxmodel
    // addBox — both Java islands, only one painted). Double-sided like
    // the dragon's membranes; the discarded +z face reveals the -z
    // face's backside, i.e. the vanilla mirrored-wing look.
    v.mainMat = mat;
    v.model = model;
    // Entity space: rotate Y (180 - bodyYaw), scale(-1,-1,1), translate(0,-1.5078125,0), parts in 1/16 units
    v.yawGroup = new Node();
    v.scaleGroup = new Node();
    v.modelGroup = new Node();
    v.modelGroup.scale.set(1 / 16, 1 / 16, 1 / 16);
    v.root.add(v.yawGroup);
    v.yawGroup.add(v.scaleGroup);
    v.scaleGroup.add(v.modelGroup);
    const bodyObject = this._makeModelObject(model, mat);
    v.bodyDrawables = [];
    bodyObject.traverse(n => v.bodyDrawables.push(...n.drawables));
    v.modelGroup.add(bodyObject);
    // Overlay layers
    const addLayer = (m, tex2, opts = {}) => {
      const lm = this._mat(v, tex2, { alphaTest: 0.1, ...opts });
      const obj = this._makeModelObject(m, lm);
      v.modelGroup.add(obj);
      v.layers.push({ model: m, mat: lm, obj, ...opts });
      return v.layers[v.layers.length - 1];
    };
    if (e.kind === 'mob') {
      if(e.type===95)v.wolfCollar=addLayer(M.wolf(),'entity/wolf/wolf_collar.png',{wolfCollar:true});
      if (e.type === 91) v.wool = addLayer(M.sheep(true), 'entity/sheep/sheep_wool.png');
      if (e.type === 52 || e.type === 59) addLayer(M.spider(), 'entity/spider/spider_eyes.png', { fullBright: true, transparent: true, additive: true, depthWrite: false, eyes: true });
      if (e.type === 58) addLayer(M.enderman(), 'entity/enderman/enderman_eyes.png', { fullBright: true, transparent: true, additive: true, depthWrite: false, eyes: true });
      if (e.type === 104) addLayer(M.phantom(), 'entity/phantom/phantom_eyes.png', { fullBright: true, transparent: true, additive: true, depthWrite: false, eyes: true });
      if (e.type === 108) {
        const shape = (e.tropShape || 0) === 1 ? 'b' : 'a';
        // pattern overlay (tinted pattern color); the base coat below is the
        // main model with a body-color tint applied per-frame (vanilla
        // TropicalFishRenderer renders both layers tinted — the base
        // tropical_a/b.png files are grayscale).
        const pat = Math.max(1, Math.min(6, (e.tropPattern || 1)));
        v.tropPat = addLayer((e.tropShape || 0) === 1 ? M.tropicalB() : M.tropicalA(), 'entity/fish/tropical_' + shape + '_pattern_' + pat + '.png', { tropPat: true });
      }
      if (e.type === 55) v.slimeOuter = addLayer(M.slime(true), 'entity/slime/slime.png', { transparent: true, depthWrite: true });
      if (e.type === 90) v.saddle = addLayer(M.pig(), 'entity/equipment/pig_saddle/saddle.png');
      if (e.type === 50) v.charge = addLayer(M.creeper(), () => this.game.assets.texture('entity/creeper/creeper_armor.png', { wrap: 'repeat' }), { transparent: true, additive: true, fullBright: true, depthWrite: false, charge: true });
      if (e.type === 100) {
        const markings = ['', 'white', 'whitefield', 'whitedots', 'blackdots'][((e.horseVariant || 0) >> 8) & 0xff];
        if (markings && (e.horseType || 0) === 0) addLayer(M.horse(), 'entity/horse/horse_markings_' + markings + '.png');
        // vanilla LayerHorseArmor: full-model layer per metal (armor
        // texture carries its own transparent regions), toggled by DW22
        v.horseArmor = [1, 2, 3].map((a) => addLayer(M.horse(), ['entity/equipment/horse_body/iron.png', 'entity/equipment/horse_body/gold.png', 'entity/equipment/horse_body/diamond.png'][a - 1], { horseArmor: a }));
        // vanilla LayerChestedHorse: chest boxes only, base coat texture
        const hcm = M.horse();
        const chestRoots = [hcm.parts.muleLeftChest, hcm.parts.muleRightChest].filter(Boolean);
        if (chestRoots.length) v.horseChest = addLayer({ parts: hcm.parts, roots: chestRoots, animate() {} }, this._texFor(e), { horseChest: true });
      }
      if (e.type === 51 || e.type === 53 || e.type === 54 || e.type === 57) this._addArmorLayers(v, e);
      if (e.type === 96) v.mushroomLayer = true;
      if (e.type === 120) {
        const pl = addLayer(M.villager(64, 64, false), 'entity/villager/villager.png');
        pl.mat.tex = null; pl.obj.visible = false;
        v.villagerProfLayer = pl;
      }
    }
    if (e.kind === 'mob' && e.type === 58) {
      // 26.3 CarriedBlockLayer: DATA_CARRY_STATE block floats in front of the arms.
      const ch = new Node();
      ch.position.set(0, 1.05, -0.38);
      ch.rotation.x = 0.35;
      v.yawGroup.add(ch);
      v.carriedHolder = ch; v.carriedKey = null;
    }
    if (e.kind === 'player' || e.kind === 'armorstand') this._addArmorLayers(v, e);
    if (e.kind === 'player') {
      // LayerCape: ModelPlayer.bipedCape, translate(0, 0, 0.125) then the sway rotations (set each frame)
      const sk = this.skinFor(e);
      if (sk.cape && model.parts.cape) {
        const cmat = this._mat(v, () => sk.cape, { alphaTest: 0.1, cull: false });
        const holder = new Node();
        holder.position.z = 2;
        holder.add(model.parts.cape.build());
        model.parts.cape.setMaterial(cmat);
        v.modelGroup.add(holder);
        v.cape = { holder, part: model.parts.cape };
      }
    }
    v.atlasMat = this._mat(v, this.atlasTex, { alphaTest: 0.1, transparent: true }); // RenderItem blends
    // Held item holders: right arm (default) and left arm (player main hand LEFT).
    v.itemHolder = null; v.itemHolderR = null; v.itemHolderL = null;
    if (model.parts && model.parts.rightArm && model.parts.rightArm.obj) {
      const h = new Node();
      h.scale.set(16, 16, 16);
      model.parts.rightArm.obj.add(h);
      v.itemHolderR = h; v.itemHolder = h;
    }
    if (model.parts && model.parts.leftArm && model.parts.leftArm.obj) {
      const h = new Node();
      h.scale.set(16, 16, 16);
      model.parts.leftArm.obj.add(h);
      v.itemHolderL = h;
    }
    if (model.parts && model.parts.head && model.parts.head.obj && (e.kind === 'player' || e.kind === 'mob' || e.kind === 'armorstand')) {
      const h = new Node();
      h.scale.set(16, 16, 16);
      model.parts.head.obj.add(h);
      v.headHolder = h;
    }
    if (v.mushroomLayer) this._addMushrooms(v, model);
    this._addShadow(v);
    return v;
  }

  // RenderDragon + ModelDragon: one node tree, rendered with the dragon texture and the glowing eyes layer
  _buildDragon(e) {
    const v = { root: new Node(), materials: [], kind: 'dragon', uuid: e.uuid };
    const mat = this._mat(v, 'entity/enderdragon/dragon.png', { alphaTest: 0.1 });
    const eyes = this._mat(v, 'entity/enderdragon/dragon_eyes.png', { fullBright: true, transparent: true, additive: true, depthWrite: false });
    const M = M_dragon();
    const unit = new Node();
    unit.scale.set(1 / 16, 1 / 16, 1 / 16);
    const add = (part, parent) => { parent.add(part.build()); part.setMaterial(mat); return part; };
    v.neck = []; v.tail = [];
    for (let i = 0; i < 5; i++) v.neck.push(add(M.spine(), unit));
    v.head = add(M.head, unit);
    v.jaw = M.jaw;
    v.bodyFrame = new Node();
    unit.add(v.bodyFrame);
    add(M.body, v.bodyFrame);
    v.sides = [];
    const mirror = new Node();
    mirror.scale.set(-1, 1, 1);
    for (const holder of [v.bodyFrame, mirror]) {
      const L = M.limbs();
      for (const k of ['wing', 'frontLeg', 'rearLeg']) add(L[k], holder);
      v.sides.push(L);
    }
    v.bodyFrame.add(mirror);
    for (let i = 0; i < 12; i++) v.tail.push(add(M.spine(), unit));
    v.dragonMask = this._mat(v, 'entity/enderdragon/dragon_exploding.png', { colorWrite: false, cull: false });
    v.dragonSkin = mat; v.dragonEyes = eyes; v.dragonMaskDraws = [];
    unit.traverse(n => { for (const d of [...n.drawables]) {
      const mask = { ...d, mat: v.dragonMask, order: -1, visible: false };
      n.drawables.push(mask); v.dragonMaskDraws.push(mask);
    }});
    // LayerEnderDragonEyes: the same geometry again with the eyes texture
    unit.traverse((n) => { for (const d of [...n.drawables]) if (d.mat === mat) n.drawables.push({ ...d, mat: eyes, order: 2 }); });
    for (const m of v.materials) m.state = { ...m.state, cull: false };
    v.corpse = new Node();
    v.offset = new Node();
    v.root.add(v.corpse);
    v.corpse.add(v.offset);
    v.offset.add(unit);
    v.all = [M.head, ...v.neck, ...v.tail, M.body, ...v.sides.flatMap((L) => [L.wing, L.frontLeg, L.rearLeg])];
    return v;
  }

  _renderDragon(e, v, partial) {
    const wrap = (a) => { a %= 360; if (a >= 180) a -= 360; if (a < -180) a += 360; return a; };
    // EntityDragon.getMovementOffsets
    const off = (i) => {
      const pt = e.dead ? 0 : 1 - partial;
      const j = (e.ringIdx - i) & 63, k = (e.ringIdx - i - 1) & 63;
      const a = e.ring[j], b = e.ring[k];
      return [a[0] + wrap(b[0] - a[0]) * pt, a[1] + (b[1] - a[1]) * pt];
    };
    if (!e.ring) return;
    // RenderDragon.rotateCorpse, then RendererLivingEntity's scale(-1,-1,1) / translate(0,-1.5078125,0)
    const cm = dragonCorpseMatrix(e, partial);
    v.corpse.matrix = cm;
    const dying = e.deathTime > 0;
    for (const d of v.dragonMaskDraws) d.visible = dying;
    v.dragonMask.params.setAlphaTest((e.deathTime || 0) / 200 + 1e-6);
    v.dragonSkin.state.depthFunc = dying ? 'equal' : undefined;
    v.dragonEyes.state.depthFunc = dying ? 'equal' : undefined;
    // ModelDragon.render
    const f = e.prevAnimTime + (e.animTime - e.prevAnimTime) * partial;
    const TAU = Math.PI * 2;
    v.jaw.rx = (Math.sin(f * TAU) + 1) * 0.2;
    let f1 = Math.sin(f * TAU - 1) + 1;
    f1 = (f1 * f1 + f1 * 2) * 0.05;
    const om = mat4.create();
    mat4.translate(om, om, 0, f1 - 2, -3);
    mat4.rotateX(om, om, f1 * 2 * D2R);
    v.offset.matrix = om;
    const f5 = 1.5;
    const a6 = off(6);
    const f6 = wrap(off(5)[0] - off(10)[0]);
    const f7 = wrap(off(5)[0] + f6 / 2);
    const f8 = f * TAU;
    let y = 20, z = -12, x = 0;
    for (let i = 0; i < 5; i++) {
      const a = off(5 - i), s = v.neck[i];
      s.ry = wrap(a[0] - a6[0]) * D2R * f5;
      s.rx = Math.cos(i * 0.45 + f8) * 0.15 + (a[1] - a6[1]) * D2R * f5 * 5;
      s.rz = -wrap(a[0] - f7) * D2R * f5;
      s.px = x; s.py = y; s.pz = z;
      y += Math.sin(s.rx) * 10; z -= Math.cos(s.ry) * Math.cos(s.rx) * 10; x -= Math.sin(s.ry) * Math.cos(s.rx) * 10;
    }
    const a0 = off(0), H = v.head;
    H.px = x; H.py = y; H.pz = z;
    H.ry = wrap(a0[0] - a6[0]) * D2R;
    H.rz = -wrap(a0[0] - f7) * D2R;
    const bm = mat4.create();
    mat4.translate(bm, bm, 0, 16, 0);
    mat4.rotateZ(bm, bm, -f6 * f5 * D2R);
    mat4.translate(bm, bm, 0, -16, 0);
    v.bodyFrame.matrix = bm;
    for (const L of v.sides) {
      L.wing.rx = 0.125 - Math.cos(f8) * 0.2; L.wing.ry = 0.25; L.wing.rz = (Math.sin(f8) + 0.125) * 0.8;
      L.wingTip.rz = -(Math.sin(f8 + 2) + 0.5) * 0.75;
      L.rearLeg.rx = 1 + f1 * 0.1; L.rearLegTip.rx = 0.5 + f1 * 0.1; L.rearFoot.rx = 0.75 + f1 * 0.1;
      L.frontLeg.rx = 1.3 + f1 * 0.1; L.frontLegTip.rx = -0.5 - f1 * 0.1; L.frontFoot.rx = 0.75 + f1 * 0.1;
    }
    let f10 = 0;
    y = 10; z = 60; x = 0;
    const a11 = off(11);
    for (let k = 0; k < 12; k++) {
      const a = off(12 + k), s = v.tail[k];
      f10 += Math.sin(k * 0.45 + f8) * 0.05;
      s.ry = (wrap(a[0] - a11[0]) * f5 + 180) * D2R;
      s.rx = f10 + (a[1] - a11[1]) * D2R * f5 * 5;
      s.rz = wrap(a[0] - f7) * D2R * f5;
      s.px = x; s.py = y; s.pz = z;
      y += Math.sin(s.rx) * 10; z -= Math.cos(s.ry) * Math.cos(s.rx) * 10; x -= Math.sin(s.ry) * Math.cos(s.rx) * 10;
    }
    for (const part of v.all) part.sync();
    // hurt flash (RendererLivingEntity)
    const overlay = e.hurtTime > 0 ? 0.3 : 0;
    for (const m of v.materials) m.params.setOverlay(1, 0, 0, overlay);
  }

  _addArmorLayers(v, e) {
    v.armor = [];
    for (let slot = 1; slot <= 4; slot++) {
      const inner = slot === 2;
      const m = M.armorModel(inner ? 0.5 : 1.0);
      const mat = this._mat(v, 'models/armor/iron_layer_1.png', { alphaTest: 0.1 });
      const obj = this._makeModelObject(m, mat);
      obj.visible = false;
      v.modelGroup.add(obj);
      const overlayMat = this._mat(v, 'models/armor/leather_layer_1_overlay.png', { alphaTest: 0.1 });
      const m2 = M.armorModel(inner ? 0.5 : 1.0);
      const obj2 = this._makeModelObject(m2, overlayMat);
      obj2.visible = false;
      v.modelGroup.add(obj2);
      v.armor[slot] = { model: m, obj, mat, slot, inner, overlay: { model: m2, obj: obj2, mat: overlayMat }, key: null };
    }
    void e;
  }

  _addShadow(v) {
    const n = new Node();
    v.shadowParams = colorParams(1, 1, 1, 0.5, 0, 1);
    v.shadowMesh=this.device.createMesh(FORMAT.color,new Float32Array(0),{quads:true,dynamic:true});
    (v.ownMeshes ||= []).push(v.shadowMesh);
    n.addDrawable(v.shadowMesh, material('color', 'misc/shadow.png', v.shadowParams, { blend: 'alpha', depthWrite: false, polygonOffset: true }), { order: 3 });
    v.shadow = n;
    v.root.add(n);
  }

  _blockObject(state, mat) {
    const g = this.game;
    const rs = resolveState(state, () => 0, 0, 0, 0);
    if (!rs) return null;
    const bm = g.assets.modelStore.bakeVariant(rs.file, rs.props, rs.variant, 0);
    if (!bm) return null;
    const mesh = g.itemRenderer.blockMesh({ baked: bm, name: rs.file + '#' + state });
    if (!mesh) return null;
    return new Node().addDrawable(mesh, mat);
  }

  _itemObject(item, mat, opts = null) {
    return this.game.itemRenderer.objectFor(item, mat, opts);
  }

  _build(e) {
    let v;
    const atlasOnly = (kind) => {
      const vv = { root: new Node(), kind, materials: [] };
      vv.atlasMat = this._mat(vv, this.atlasTex, { alphaTest: 0.1, transparent: true });
      return vv;
    };
    switch (e.kind) {
      case 'player': case 'mob': case 'armorstand': v = e.kind === 'mob' && e.type === 63 ? this._buildDragon(e) : this._buildLiving(e); break;
      case 'item': {
        v = atlasOnly('item');
        v.itemKey = null;
        this._addShadow(v);
        break;
      }
      case 'xp': {
        const size = e.count >= 2477 ? 10 : e.count >= 1237 ? 9 : e.count >= 617 ? 8 : e.count >= 307 ? 7 : e.count >= 149 ? 6 : e.count >= 73 ? 5 : e.count >= 37 ? 4 : e.count >= 17 ? 3 : e.count >= 7 ? 2 : e.count >= 3 ? 1 : 0;
        const u0 = (size % 4) * 16 / 64, v0 = Math.floor(size / 4) * 16 / 64;
        const mesh = this._cachedMesh('xp' + size, () => spriteMesh(this.device, u0, v0, u0 + 0.25, v0 + 0.25));
        v = { root: new Node(), kind: 'xp', materials: [] };
        v.params = colorParams(1, 1, 1, 1, 0.01, 1);
        const sp = new Node();
        sp.billboard = true;
        sp.scale.setScalar(0.3);
        sp.addDrawable(mesh, material('color', 'entity/experience_orb.png', v.params, { blend: 'add', depthWrite: false }), { order: 4 });
        v.sprite = sp;
        v.root.add(sp);
        break;
      }
      case 'arrow': {
        v = { root: new Node(), kind: 'arrow', materials: [] };
        const mat = this._mat(v, 'entity/arrow.png', { alphaTest: 0.1 });
        v.inner = new Node();
        v.inner.addDrawable(this._cachedMesh('arrow', arrowMesh), mat);
        v.root.add(v.inner);
        break;
      }
      case 'projectile': {
        const itemId = { 61: 332, 62: 344, 65: 368, 72: 381, 73: 373, 75: 384, 64: 385, 63: 385, 66: 0, 76: 401 }[e.type];
        v = { root: new Node(), kind: 'projectile', materials: [] };
        if (itemId) {
          const ir = this.game.itemRenderer;
          const item = e.type === 73 ? { id: 373, damage: e.objectData || 0, count: 1 } : { id: itemId, damage: 0, count: 1 };
          const m = ir.modelFor(item);
          const layer = m.layers && m.layers[m.layers.length > 1 ? 1 : 0];
          const entry = layer ? this.game.assets.atlas.entries.get(layer) : null;
          if (entry) {
            const mesh = this._cachedMesh('sprite:' + layer, () => spriteMesh(this.device, entry.uv[0], entry.uv[1], entry.uv[2], entry.uv[3]));
            v.spriteParams = colorParams(1, 1, 1, 1, 0.1, 1);
            const n = new Node();
            n.billboard = true;
            const s = e.type === 63 ? 2 : 0.5;
            n.scale.setScalar(s);
            n.addDrawable(mesh, material('color', this.atlasTex, v.spriteParams, { blend: 'none' }));
            v.billboard = n;
            v.root.add(n);
            // RenderPotion draws the whole item: the liquid layer tinted with the potion's colour
            const over = e.type === 73 && m.layers.length > 1 ? this.game.assets.atlas.entries.get(m.layers[0]) : null;
            if (over) {
              const c = this.game.items.potionColor(item);
              const om = this._cachedMesh('sprite:' + m.layers[0], () => spriteMesh(this.device, over.uv[0], over.uv[1], over.uv[2], over.uv[3]));
              n.addDrawable(om, material('color', this.atlasTex, colorParams(((c >> 16) & 255) / 255, ((c >> 8) & 255) / 255, (c & 255) / 255, 1, 0.1, 1), { blend: 'none' }));
            }
          }
        } else if (e.type === 66) {
          // wither skull
          const mat = this._mat(v, 'entity/wither/wither.png');
          const { head } = M.blockModel('witherSkull', ['head']); // RenderWitherSkull's ModelSkeletonHead
          const g = new Node(); g.add(head.build()); head.setMaterial(mat);
          g.scale.set(-1 / 16, -1 / 16, 1 / 16);
          v.root.add(g);
        } else if (e.type === 74) {
          // llama spit (vanilla RenderSnowball with the spit texture)
          const mat = this._mat(v, 'entity/llama/llama_spit.png', { alphaTest: 0.1 });
          const mesh = this._cachedMesh('spit', () => spriteMesh(this.device, 0, 0, 1, 1, 0.5, 0.5));
          const n = new Node();
          n.billboard = true;
          n.addDrawable(mesh, mat);
          v.root.add(n);
          v.billboard = n;
        }
        break;
      }
      case 'falling': case 'tnt': {
        v = atlasOnly(e.kind);
        const st = e.kind === 'tnt' ? (46 << 4) : e.blockState;
        const o = this._blockObject(st, v.atlasMat);
        if (o) { v.inner = new Node(); v.inner.add(o); v.root.add(v.inner); }
        if (e.kind === 'tnt') {
          // white flash overlay while the fuse runs (RenderTNTPrimed)
          v.flashMat = this._mat(v, this.atlasTex, { alphaTest: 0.1, transparent: true, depthWrite: false });
          v.flashMat.params.setOverlay(1, 1, 1, 1);
          v.flash = this._blockObject(st, v.flashMat);
          if (v.flash && v.inner) v.inner.add(v.flash);
        }
        break;
      }
      case 'boat': case 'minecart': {
        v = atlasOnly(e.kind);
        if (e.kind === 'boat') {
          const info = OTHER.boatVisualInfo(e);
          // 26.3 jar model boat_<wood> / chest_boat_<wood>; falls back to the 1.8
          // hull if the jar model is missing. Textures: entity/boat/<wood>.png and
          // entity/chest_boat/<wood>.png (no legacy entity/boat.png in 26.3 packs).
          const model = M.boat263(info.wood, info.chest);
          const texNames = info.chest ? [info.chestTexture, info.texture, info.fallbackTexture] : [info.texture, info.fallbackTexture];
          const mat = this._mat(v, () => {
            for (const t of texNames) { const tex = this.game.assets.texture(t); if (tex) return tex; }
            return null;
          });
          v.inner = new Node();
          const mg = new Node();
          mg.scale.set(-1 / 16, -1 / 16, 1 / 16);
          mg.add(this._makeModelObject(model, mat));
          v.inner.add(mg);
          if (info.chest && !model.native) {
            // Only the 1.8 fallback hull needs a separate chest block: the 26.3
            // chest_boat model and its 128x128 texture carry the chest boxes.
            const chest = this._blockObject(54 << 4, v.atlasMat);
            if (chest) {
              chest.scale.set(0.55, 0.55, 0.55);
              chest.position.set(0, 0.3, 0.05);
              v.inner.add(chest);
            }
            v.chest = chest || null;
          }
          v.boatInfo = info;
          v.boatModel = model.name;
          if (model.parts && Array.isArray(model.parts.paddles)) {
            v.boatPaddles = model.parts.paddles.map((part) => part ? { part, rx: part.rx, ry: part.ry, rz: part.rz } : null);
          }
          v.root.add(v.inner);
        } else {
          const model = M.minecart();
          const mat = this._mat(v, () => this.game.assets.texture(OTHER.minecartTexturePath()) || this.game.assets.texture(OTHER.minecartFallbackTexturePath()));
          v.inner = new Node();
          const mg = new Node();
          mg.scale.set(-1 / 16, -1 / 16, 1 / 16);
          mg.add(this._makeModelObject(model, mat));
          v.inner.add(mg);
          v.root.add(v.inner);
          const mapCartState = (st) => { try { return cellFromState263(st); } catch { return null; } };
          const disp = OTHER.cartDisplayCell(e, mapCartState);
          v.cartDispKey = disp === null || disp === undefined ? 'none' : (disp & 0xffff);
          if (disp !== null && disp !== undefined) {
            const bo = this._blockObject(disp & 0xffff, v.atlasMat);
            if (bo) { bo.scale.set(0.75, 0.75, 0.75); bo.position.set(0, (e.displayOffset !== undefined ? e.displayOffset : 6) / 16 + 0.375 * 0.75 - 0.375 + 0.0625, 0); v.inner.add(bo); v.cartDisp = bo; }
          }
        }
        this._addShadow(v);
        break;
      }
      case 'painting': {
        v = { root: new Node(), kind: 'painting', materials: [], tiles: [] };
        const variant = OTHER.paintingVariantFor(e);
        const size = OTHER.paintingSize263(variant);
        const wPx = size.wPx, hPx = size.hPx;
        const tiles = paintingTiles(wPx, hPx, [0, 0, wPx, hPx], [wPx, hPx], [0, 0, 16, 16], [16, 16]);
        const frontTexture = OTHER.paintingTexturePath(variant);
        const backTexture = OTHER.paintingBackTexturePath();
        tiles.forEach((tile, index) => {
          const front = this._mat(v, frontTexture, { alphaTest: .1 });
          const back = this._mat(v, backTexture, { alphaTest: .1 });
          const prefix = 'painting263:' + variant.id + ':' + wPx + ':' + hPx + ':' + index + ':';
          const frontMesh = this._cachedMesh(prefix + 'front', () => this.device.createMesh(FORMAT.entity, tile.front, { quads: true }));
          const backMesh = this._cachedMesh(prefix + 'back', () => this.device.createMesh(FORMAT.entity, tile.back, { quads: true }));
          v.root.add(new Node().addDrawable(frontMesh, front).addDrawable(backMesh, back));
          v.tiles.push({ ...tile, front, back });
        });
        v.variant = variant; v.wPx = wPx; v.hPx = hPx;
        e.width = size.width; e.height = size.height;
        break;
      }
      case 'itemframe': {
        v = atlasOnly('itemframe');
        v.glow = OTHER.frameGlow(e);
        v.frameMat = v.glow ? this._mat(v, this.atlasTex, { alphaTest: 0.1, fullBright: true }) : v.atlasMat;
        const plan = OTHER.frameBakePlan(v.glow, false);
        const modelStore = this.game.assets.modelStore;
        const bm = modelStore.bakeVariant(plan.modelName, {}, plan.variant, 0) || modelStore.bakeVariant(plan.fallbackModelName, {}, plan.variant, 0);
        if (bm) {
          const mesh = this.game.itemRenderer.blockMesh({ baked: bm, name: plan.modelName + '_' + plan.variant });
          if (mesh) { v.frame = new Node().addDrawable(mesh, v.frameMat); v.root.add(v.frame); }
        }
        v.itemGroup = new Node();
        v.root.add(v.itemGroup);
        break;
      }
      case 'display': case 'item_display': case 'block_display': case 'text_display': {
        v = { root: new Node(), kind: 'display', materials: [], contentKey: null, textMeshes: [], textHolder: null };
        v.atlasMat = this._mat(v, this.atlasTex, { alphaTest: 0.1, transparent: true });
        v.transform = new Node();
        v.content = new Node();
        v.transform.add(v.content);
        v.root.add(v.transform);
        this._addShadow(v);
        break;
      }
      case 'area_cloud': case 'cloud': case 'area_effect_cloud': {
        v = { root: new Node(), kind: 'cloud', materials: [] };
        const mesh = this._cachedMesh('cloudDisc263', () => this.device.createMesh(FORMAT.color, OTHER.cloudDiscVertices263(24)));
        const mat = material('color', null, colorParams(1, 1, 1, 0.1, 0, 1), { blend: 'alpha', depthWrite: false, cull: false });
        v.cloudMat = mat;
        v.cloudNode = new Node().addDrawable(mesh, mat);
        v.cloudNode.position.y = 0.03;
        v.root.add(v.cloudNode);
        break;
      }
      case 'crystal': {
        v = { root: new Node(), kind: 'crystal', materials: [] };
        const mat = this._mat(v, 'entity/endercrystal/endercrystal.png', { fullBright: true });
        // ModelEnderCrystal (RenderEnderCrystal builds it with the base): base scaled 2, then glass, glass and cube
        const cm = M.blockModel(e.showBottom === false ? 'enderCrystalNoBase' : 'enderCrystal', ['cube', 'glass', 'base']);
        if (cm.base) {
          const bg = new Node(); bg.add(cm.base.build()); cm.base.setMaterial(mat);
          bg.scale.set(2 / 16, 2 / 16, 2 / 16); bg.position.set(0, -1, 0);
          v.root.add(bg);
        }
        v.cubes = [];
        for (const pp of [cm.glass, M.blockModel('enderCrystal', ['cube', 'glass']).glass, cm.cube]) {
          const o = pp.build(); pp.setMaterial(mat);
          const g = new Node(); g.add(o); v.cubes.push(g); v.root.add(g);
        }
        break;
      }
      case 'lightning': {
        v = { root: new Node(), kind: 'lightning', materials: [], ownMeshes: [] };
        break;
      }
      case 'fishhook': {
        v = { root: new Node(), kind: 'fishhook', materials: [], ownMeshes: [] };
        // 26.3 fishing bobber: the whole 8x8 entity/fishing/fishing_hook.png sprite
        // (the old 1.8 particle sheet does not exist in 26.3 packs).
        const mesh = this._cachedMesh('fishhook263', () => spriteMesh(this.device, 0, 0, 1, 1));
        const sp = new Node();
        sp.billboard = true;
        sp.scale.setScalar(0.5);
        const hookTex = () => this.game.assets.texture(OTHER.fishingHookTexturePath()) || this.game.assets.texture(OTHER.fishingHookFallbackTexturePath());
        sp.addDrawable(mesh, material('color', hookTex, colorParams(1, 1, 1, 1, 0.1, 1), { blend: 'none' }));
        v.root.add(sp);
        v.hookSprite = sp;
        const lineMesh = this.device.createMesh(FORMAT.color, new Float32Array(32 * 9), { dynamic: true });
        v.ownMeshes.push(lineMesh);
        v.lineMesh = lineMesh;
        v.line = new Node().addDrawable(lineMesh, material('color', null, colorParams(0, 0, 0, 1, 0, 1), { blend: 'none' }), { primitive: 'lines' });
        this.group.add(v.line);
        this.game.entities.fishingCast = e.owner === this.game.entityId;
        break;
      }
      case 'leash': {
        v = { root: new Node(), kind: 'leash', materials: [] };
        const mat = this._mat(v, () => this.game.assets.texture(OTHER.leashKnotTexturePath()) || this.game.assets.texture(OTHER.leashKnotFallbackTexturePath()));
        const p = M.blockModel('leash', ['knot']).knot; // ModelLeashKnot
        const g = new Node(); g.add(p.build()); p.setMaterial(mat); g.scale.set(-1 / 16, -1 / 16, 1 / 16); // Native knot is centred at the entity position.
        v.root.add(g);
        break;
      }
      default: v = { root: new Node(), kind: 'none', materials: [] };
    }
    this.group.add(v.root);
    this.visuals.set(e.id, v);
    return v;
  }

  // ---------------------------------------------------------------- per-frame

  render(partial) {
    const g = this.game;
    const camPos = this.r.camPos;
    const list = [...g.entities.all()];
    const self = g.entities.self;
    if (self) {
      if ((g.thirdPerson > 0 || g.sleeping) && g.cameraEntity == null) list.push(self);
      else { const sv = this.visuals.get(-1); if (sv) sv.root.visible = false; }
    }
    this.glints = [];
    this.frame = (this.frame || 0) + 1;
    const far = (g.settings.renderDistance * 16) ** 2;
    this.stats = { total: list.length-(g.entities.pickups?.length||0), culled: 0, lod: 0 };
    const burning = [];
    for (const e of list) {
      let v = this.visuals.get(e.id);
      if (v && v.kind === 'living' && e.kind === 'mob' && this._texFor(e) !== v.texPath) { this.remove(e); v = null; }
      if (v && v.kind === 'painting' && e.kind === 'painting' && OTHER.paintingVariantFor(e).id !== v.variant.id) { this.remove(e); v = null; }
      const p = g.entities.interp(e, partial);
      const dx = p.x - camPos[0], dy = p.y - camPos[1], dz = p.z - camPos[2];
      const d2 = dx * dx + dy * dy + dz * dz;
      // RenderArmorStand.canRenderName ignores invisibility: invisible stands with a visible custom name are
      // how servers (Hypixel NPCs, holograms) float text, so keep just their name tag
      const floatingTag = e.kind === 'armorstand' && e.customName && e.nameVisible;
      const living = e.kind === 'mob' && e.type !== 63 || e.kind === 'player' || e.kind === 'armorstand';
      if (dx * dx + dz * dz > far || (e.invisible && !living)) { if (v) v.root.visible = false; continue; }
      // Entity culling: frustum + sections hidden behind terrain (never the camera's own entity).
      // A glowing entity is never section-culled: its outline must show through the wall,
      // and the mask pass (glow-outline.js) is what keeps the body itself hidden.
      let tagOnly = false;
      if (CULLABLE.has(e.kind) && e.id !== -1 && !e.pickupVisual && !(glowVisible(e) || (e.glowing && !e.invisible))) {
        const hw = (e.width || 0.6) / 2 + 0.5, h = (e.height || 1.8) * (e.type === 56 ? 4.5 : 1) + 0.5;
        const visible = this.r.boxVisible(p.x - hw, p.y - 0.5, p.z - hw, p.x + hw, p.y + h, p.z + hw);
        if (!visible) {
          // Vanilla draws player name tags through walls; keep those when only occluded
          const inFrustum = aabbInFrustum(this.r.frustum, p.x - hw, p.y, p.z - hw, p.x + hw, p.y + h + 0.6, p.z + hw);
          if (inFrustum && (e.kind === 'player' || floatingTag) && !e.sneaking && d2 < 64 * 64) tagOnly = true;
          else { if (v) v.root.visible = false; this.stats.culled++; continue; }
        }
      }
      if (!v) {
        try { v = this._build(e); }
        catch (err) {
          console.warn('entity render: could not build model for', e.kind, e.type, err);
          v = { root: new Node(), kind: 'invalid', materials: [] };
          this.group.add(v.root);
          this.visuals.set(e.id, v);
        }
      }
      if (!v) continue;
      if (v.kind === 'invalid') continue;
      v.root.visible = true;
      if (v.yawGroup) v.yawGroup.visible = !tagOnly;
      if (tagOnly) {
        v.root.position.set(p.x, p.y, p.z);
        if (v.shadow) v.shadow.visible = false;
        this._updateNameTag(e, v, p);
        continue;
      }
      const interval = v.kind === 'living' && e.id !== -1 ? poseInterval(g.settings, d2) : 1;
      v.lodSkip = interval > 1 && (this.frame + e.id) % interval !== 0;
      if (v.lodSkip) this.stats.lod++;
      v.root.position.set(p.x, p.y, p.z);
      if (e.onFire) burning.push({ e, p });
      const light = this._light(p.x, p.y + (e.eyeHeight || 0.5), p.z);
      for (const m of v.materials) m.params.setLight(light[0], light[1]);
      try {
        switch (v.kind) {
          case 'living': this._renderLiving(e, v, p, partial); break;
          case 'dragon': this._renderDragon(e, v, partial); break;
          case 'item': this._renderItem(e, v, p, partial); break;
          case 'xp': this._renderXp(e, v, partial); break;
          case 'arrow': this._renderArrow(e, v, partial); break;
          case 'falling': if (v.inner) { v.inner.position.set(0, 0.5, 0);v.inner.visible=g.world.getState(Math.floor(e.x),Math.floor(e.y),Math.floor(e.z))!==e.blockState; } break;
          case 'tnt': this._renderTnt(e, v, partial); break;
          case 'boat': case 'minecart': this._renderVehicle(e, v, p, partial); break;
          case 'painting': this._renderPainting(e, v); break;
          case 'itemframe': this._renderFrame(e, v); break;
          case 'display': this._renderDisplay(e, v, p, partial); break;
          case 'cloud': this._renderCloud(e, v, partial); break;
          case 'crystal': this._renderCrystal(e, v, partial); break;
          case 'lightning': this._renderLightning(e, v); break;
          case 'fishhook': this._renderFishhook(e, v, p, partial); break;
          default: break;
        }
      } catch (err) { console.warn('entity render', e.kind, err); }
      if (v.shadow && v.kind !== 'display') this._updateShadow(e, v, p);
    }
    // RenderManager.playerViewY: the camera's yaw (front view looks back)
    let viewYaw = g.player.prevYaw + (g.player.yaw - g.player.prevYaw) * partial;
    if (g.debugCam) viewYaw = g.debugCam.yaw;
    else if (g.thirdPerson === 2) viewYaw += 180;
    this.fire.update(burning, viewYaw);
    this.effects.update(partial);
  }

  // Draw the entity tree (called by the world renderer)
  draw(device, camRot) {
    // model parts sharing a material go out as one draw (scene.js Batcher)
    if (!this.batcher) this.batcher = new Batcher(device, FORMAT.entity);
    drawTree(device, this.group, { camRot, resolve: this.resolve, batcher: this.noBatch ? null : this.batcher });
    for (const node of this.glints || []) this.drawGlint(device, node, null);
    // Glowing outline, after the entity pass (vanilla's outline post pass)
    this.drawGlowOutline(device);
  }

  // Enchantment glint (RenderItem.renderEffect): redraw the item meshes with the scrolling glint texture,
  // additive and depth-equal. node must have up-to-date world matrices.
  drawGlint(device, node) {
    const tex = this.game.assets.texture('misc/enchanted_item_glint.png', { wrap: 'repeat' });
    if (!tex) return;
    const t = platform().now();
    const p1 = new EntityParams().setTint(0.5 * 0.75, 0.25 * 0.75, 0.8 * 0.75, 1).setFullBright(true).setNoLighting(true).setAlphaTest(0);
    const state = { blend: 'add', depthWrite: false, depthFunc: 'equal' };
    const meshes = [];
    node.traverse((n) => { if (n.visible) for (const d of n.drawables) if (d.mesh && n.userData.glint) meshes.push({ mesh: d.mesh, world: n.world }); });
    // RenderItem.renderEffect: uv * 8 scrolled by one texture width per period (second pass the other way)
    for (const [period, dir] of [[3000, 1], [4873, -1]]) {
      p1.setUvTransform(dir * (t % period) / period, 0, 8);
      for (const m of meshes) device.draw({ mesh: m.mesh, pipeline: 'entity', textures: [tex], params: new Float32Array(p1.p), model: m.world, state });
    }
    void GLINT_PARAMS;
  }

  _light(x, y, z) {
    const w = this.game.world;
    const bx = Math.floor(x), by = Math.floor(y), bz = Math.floor(z);
    return [w.getSkyLight(bx, by, bz), w.getBlockLight(bx, by, bz)];
  }

  _renderLiving(e, v, p, partial) {
    const g = this.game;
    const lerpAngle = (a, b) => { let d = b - a; while (d < -180) d += 360; while (d >= 180) d -= 360; return a + d * partial; };
    let body = lerpAngle(e.prevBodyYaw, e.bodyYaw);
    const head = lerpAngle(e.prevHeadYaw, e.headYaw);
    // RenderLivingBase.doRender: riding a living mount, the body follows the mount (head within 85 degrees of it)
    const mount = e.riding >= 0 ? g.entities.get(e.riding) : null;
    if (mount && (mount.kind === 'mob' || mount.kind === 'player')) {
      body = lerpAngle(mount.prevBodyYaw, mount.bodyYaw);
      let d = head - body;
      d = ((d % 360) + 540) % 360 - 180;
      d = Math.max(-85, Math.min(85, d));
      body = head - d;
      if (d * d > 2500) body += d * 0.2;
    }
    const pitch = e.prevPitch + (e.pitch - e.prevPitch) * partial;
    const age = e.ticks + partial;
    // riders get no limb swing; children swing three times as fast
    let ls = 0, lsa = 0;
    if (e.riding < 0 && !e.sleeping) {
      lsa = Math.min(1, e.prevLimbSwingAmount + (e.limbSwingAmount - e.prevLimbSwingAmount) * partial);
      ls = e.limbSwing - e.limbSwingAmount * (1 - partial);
      if (e.child) ls *= 3;
    }
    let sd = e.swingProgress - e.prevSwingProgress;
    if (sd < 0) sd += 1; // getSwingProgress
    const swing = e.prevSwingProgress + sd * partial;
    // Death rotation (RendererLivingEntity.rotateCorpse)
    let deathRot = 0;
    if (e.deathTime > 0) {
      let f = ((e.deathTime + partial - 1) / 20) * 1.6;
      f = Math.sqrt(f);
      if (f > 1) f = 1;
      deathRot = f * 90;
    }
    v.yawGroup.rotation.set(0, (180 - body) * D2R, 0);
    v.yawGroup.position.set(0, 0, 0);
    // Legacy RenderPlayer: a sleeping model is translated -1.8 along the
    // bed before its horizontal rotation (modern LivingRenderer uses eye height).
    if(e.sleeping){
      const facing=bedFacing(g,e.bedPos),d={south:[0,1,90],west:[-1,0,0],north:[0,-1,270],east:[1,0,180]}[facing],m=mat4.create();
      if(d)mat4.translate(m,m,-d[0]*1.8,0,-d[1]*1.8);
      mat4.rotateY(m,m,(d?d[2]:body)*D2R);mat4.rotateZ(m,m,90*D2R);mat4.rotateY(m,m,270*D2R);v.yawGroup.matrix=m;
    }
    if(isSquid(e))v.yawGroup.matrix=squidMatrix(e,body,partial);
    let yOffset = 0;
    if (e.kind === 'player' && e.sneaking && !e.sleeping) yOffset = -0.125;
    v.root.position.y += yOffset;
    v.scaleGroup.rotation.set(0, 0, -deathRot * D2R * (e.kind === 'mob' && (e.type === 52 || e.type === 59) ? 2 : 1));
    // Pre-render scaling
    let sx = 1, sy = 1, sz = 1;
    const model = v.model;
    v.flash = 0;
    if (e.kind === 'mob') {
      switch (e.type) {
        case 53: sx = sy = sz = 6; break;
        case 59: sx = sy = sz = 0.7; break;
        case 56: sx = sy = sz = 4.5; break;
        case 64: sx = sy = sz = 2; break;
        case 65: sx = sy = sz = 0.35; break;
        case 55: case 62: { const s = e.size || 1; sx = sy = sz = s; break; }
        case 50: {
          // Creeper swell (RenderCreeper.preRenderCallback / getColorMultiplier)
          const st = e.creeperState || -1;
          e.swell = Math.max(0, Math.min(30, (e.swell || 0) + (st > 0 ? 1 : -1) * 0.5));
          let f = e.swell / 28;
          const f1 = 1 + Math.sin(f * 100) * f * 0.01;
          f = Math.min(1, Math.max(0, f)); f *= f; f *= f;
          sx = sz = (1 + f * 0.4) * f1; sy = (1 + f * 0.1) / f1;
          const ff = e.swell / 28;
          v.flash = (Math.floor(ff * 10) & 1) === 0 ? 0 : Math.min(1, Math.max(0, ff * 0.2 + 0.0)) * 2.5;
          if (v.flash > 0.6) v.flash = 0.6;
          break;
        }
        case 66: sx = sy = sz = 0.9375; break;
        case 120: sx = sy = sz = 0.9375; break;
        case 104: { const ps = 0.15 * (e.phantomSize || 0) + 1; sx = sy = sz = ps; break; }
        case 106: { const ss = [0.5, 1, 1.5][e.salmonSize || 1] || 1; sx = sy = sz = ss; break; }
        case 68: if (e.elder) sx = sy = sz = 2.35; break;
        case 100: if (e.horseType === 1 || e.horseType === 2) { sx = sz = sy = e.horseType === 1 ? 0.87 : 0.92; } break;
        default: break;
      }
    }
    v.scaleGroup.scale.set(-sx, -sy, sz);
    v.scaleGroup.position.set(0, 0, 0);
    v.modelGroup.position.set(0, -1.5078125, 0);
    // 1.13 swim pose: the model lies flat along the look direction and sits at
    // the water line. The state is decided by the eye immersion (swim-pose.js).
    let swimming = !!(!e.sleeping && e.swimming && (e.kind === 'player' || (e.kind === 'mob' && e.pose263 === 3)));
    if (e.kind === 'player' && !e.sleeping && e.swimming === undefined) {
      // A remote player carries no pose byte on this LAN transport; decide it
      // from the eye and the water surface, the same rule the local player uses.
      try { swimming = swimState(g.world, e.x, e.y + (e.eyeHeight || 1.62), e.z).swimming; } catch { swimming = false; }
    }
    const fallFlying = !!(!e.sleeping && e.fallFlying);
    if (swimming) {
      v.modelGroup.rotation.x = SWIM_POSE.modelPitch;
      v.modelGroup.position.y = -1.5078125 + SWIM_POSE.modelY;
    } else if (fallFlying) {
      // 26.3 fall-flying: the body lies forward like elytra flight.
      v.modelGroup.rotation.x = -Math.PI / 2 * 0.85;
      v.modelGroup.position.y = -1.5078125 + 0.35;
    } else {
      v.modelGroup.rotation.x = 0;
      v.modelGroup.position.y = -1.5078125;
    }
    if (e.child) v.scaleGroup.scale.multiplyScalar(0.5);
    // Animate
    const held = e.equipment[0];
    const mainLeft = e.kind === 'player' && e.mainHand === 0;
    const useFlag = held ? (e.usingItem && [267, 268, 272, 276, 283].includes(held.id) ? 3 : 1) : 0;
    const args = {
      ls, lsa, age, yaw: head - body, pitch, swing: swing > 0 ? swing : -9999, partial,
      sneak: !e.sleeping && !!e.sneaking, swimming, fallFlying, sprinting: !!e.sprinting, riding: e.riding >= 0,
      mainLeft, heldRight: mainLeft ? 0 : useFlag, heldLeft: mainLeft ? useFlag : 0,
      aimedBow: e.kind === 'mob' && (e.type === 51 || e.type === 111) ? !!(held && held.id === 261) : !!(e.usingItem && held && held.id === 261),
      onGround: e.onGround, eatingGrass: e.eatingGrass || 0, sitting: e.sitting, angry: e.angry, hanging: e.hanging,
      carrying: !!e.carried, screaming: e.screaming, horseType: e.horseType, saddled: !!(e.horseFlags & 4) || e.saddled,
      tailRotation: wolfTailAngle(e),
      witchDrinking: e.kind === 'mob' && e.type === 66 && e.usingItem,
      standing: !!(e.kind === 'mob' && e.type === 112 && e.standing),
       charging: !!(e.kind === 'mob' && e.type === 115 && e.vexCharge),
      dancing: !!(e.kind === 'mob' && e.type === 117 && e.dancing),
      squish: 0, tentacleAngle:isSquid(e)?squidTentacle(e,partial):undefined,
    };
    if (e.kind === 'armorstand') {
      const m = e.metadata || {};
      const r = (i) => (m[i] ? [m[i].pitch, m[i].yaw, m[i].roll] : null);
      const pose = e.armorPose || {};
      args.poses = {
        head: pose.head || r(11), body: pose.body || r(12),
        leftArm: pose.leftArm || r(13), rightArm: pose.rightArm || r(14),
        leftLeg: pose.leftLeg || r(15), rightLeg: pose.rightLeg || r(16),
      };
      const af = e.armorFlags !== undefined ? e.armorFlags : (m[10] || 0);
      args.showArms = !!(af & 4); args.noBasePlate = !!(af & 8);
      if (af & 1) v.scaleGroup.scale.multiplyScalar(0.5);
    }
    if(v.wolfCollar)updateWolfCollar(e,v.wolfCollar);
    if (v.carriedHolder) {
      const raw = e.carriedBlockState !== undefined && e.carriedBlockState !== null ? e.carriedBlockState : e.carried;
      const has = raw !== null && raw !== undefined && raw !== 0 && raw !== false;
      const key = has ? String(typeof raw === 'object' ? (raw.state !== undefined ? raw.state : JSON.stringify(raw)) : raw) : '';
      if (v.carriedKey !== key) {
        v.carriedKey = key;
        v.carriedHolder.clear();
        if (key) {
          const cell = OTHER.carriedBlockCell263(raw);
          const bo = cell !== null ? this._blockObject(cell, v.atlasMat) : null;
          if (bo) { bo.scale.setScalar(0.5); v.carriedHolder.add(bo); }
        }
      }
      v.carriedHolder.visible = !!key && !e.invisible;
    }
    if (v.lodSkip && v.posed && v.wasInvisible === !!e.invisible) {
      // Keep the previous pose; only the transforms above were updated
      this._updateHeld(e, v, held, args);
      this._updateNameTag(e, v, p);
      return;
    }
    v.posed = true;
    v.wasInvisible = !!e.invisible;
    this._animateModel(model, args);
    for (const draw of v.bodyDrawables) draw.visible = !e.invisible;
    // Player-specific visibility
    if (e.kind === 'player') {
      const pp = model.parts;
      const flags = e.skinFlags !== undefined ? e.skinFlags : 0x7f;
      if (pp.headwear) pp.headwear.obj.visible = !!(flags & 0x40);
      if (pp.bodywear) pp.bodywear.obj.visible = !!(flags & 0x02);
      if (pp.leftArmwear) pp.leftArmwear.obj.visible = !!(flags & 0x04);
      if (pp.rightArmwear) pp.rightArmwear.obj.visible = !!(flags & 0x08);
      if (pp.leftLegwear) pp.leftLegwear.obj.visible = !!(flags & 0x10);
      if (pp.rightLegwear) pp.rightLegwear.obj.visible = !!(flags & 0x20);
    }
    // Layers follow the main pose
    if (v.cape) this._poseCape(e, v, partial);
    for (const L of v.layers) {
      this._animateModel(L.model, args);
      copyPose(model, L.model);
      if(!L.wolfCollar)L.obj.visible = !e.invisible;
    }
    if (v.wool) v.wool.obj.visible = !e.sheared && !e.invisible;
    if (v.wool) { const c = FLEECE[e.fleece || 0]; v.wool.mat.params.setTint(c[0], c[1], c[2], 1); }
    if (v.villagerProfLayer) {
      const pn = e.villagerProfessionName;
      const vis = !!pn && pn !== 'none' && !e.invisible;
      v.villagerProfLayer.obj.visible = vis;
      if (vis) {
        const t = 'entity/villager/profession/' + pn + '.png';
        if (v.villagerProfLayer.mat.tex !== t) v.villagerProfLayer.mat.tex = t;
      }
    }
    // pufferfish re-inflate: swap the whole geometry when the state changes
    if (e.type === 107 && v.puffBuilt !== undefined && v.puffBuilt !== (e.puff || 0)) {
      v.modelGroup.clear();
      v.model = this._modelFor(e);
      const obj = this._makeModelObject(v.model, v.mainMat);
      v.bodyDrawables = [];
      obj.traverse(n => v.bodyDrawables.push(...n.drawables));
      v.modelGroup.add(obj);
      v.puffBuilt = e.puff || 0;
      v.posed = false;
    }
    if (e.type === 107 && v.puffBuilt === undefined) v.puffBuilt = e.puff || 0;
    // tropical fish: tint the grayscale base + pattern by the packed colors
    if (e.type === 108 && v.tropPat) {
      const bc = FLEECE[e.tropBase || 0] || FLEECE[0];
      v.mainMat.params.setTint(bc[0], bc[1], bc[2], 1);
      const pc = FLEECE[e.tropPatternColor || 0] || FLEECE[0];
      v.tropPat.mat.params.setTint(pc[0], pc[1], pc[2], 1);
      v.tropPat.obj.visible = !e.invisible;
    }
    if (v.saddle) v.saddle.obj.visible = !!e.saddled;
    if (v.horseArmor) { const ha = e.horseArmor || 0; for (const L of v.horseArmor) L.obj.visible = (ha === L.horseArmor) && !e.invisible; }
    if (v.horseChest) v.horseChest.obj.visible = !!((e.horseFlags & 8) || e.chested) && !e.invisible;
    if (v.mushroomBack) { const vis = !e.child && !e.invisible; v.mushroomBack.visible = vis; if (v.mushroomHead) v.mushroomHead.visible = vis; }
    if (v.charge) {
      v.charge.obj.visible = !!e.powered;
      if (e.powered) {
        const t = (e.ticks + partial) * 0.01;
        v.charge.mat.params.setUvTransform(t, t, 0);
        v.charge.mat.params.setTint(0.5, 0.5, 0.5, 1);
      }
    }
    if (v.armor) this._updateArmor(e, v, model, args);
    // Hurt / death red overlay, creeper flash, spectral Glowing tint
    const overlay = e.hurtTime > 0 || e.deathTime > 0 ? 0.3 : 0;
    const glowing = !!(e.effects && e.effects.has(24)); // potion id 24 = Glowing
    for (const m of v.materials) {
      if (m === v.atlasMat) continue;
      if (v.flash > 0) m.params.setOverlay(1, 1, 1, v.flash);
      else m.params.setOverlay(1, 0, 0, overlay); // Glowing draws a real outline, never a tint
    }
    v.mainMat.params.p[3] = 1;
    v.mainMat.state = { ...STATE_OPAQUE, cull: v.mainMat.state.cull };
    this._updateGlow(e, v);
    // Held item
    this._updateHeld(e, v, held, args);
    this._updateHeadItem(e, v);
    // Name tag
    this._updateNameTag(e, v, p);
  }

  _animateModel(model, args) {
    if (!model) return;
    const warn = (err) => {
      if (model && typeof model === 'object') {
        if (!this._animWarned) this._animWarned = new WeakSet();
        if (this._animWarned.has(model)) return;
        this._animWarned.add(model);
      }
      console.warn('entity render: model animate failed', err || 'missing animate()');
    };
    if (typeof model.animate === 'function') {
      try { model.animate(model, args); } catch (err) { warn(err); }
    } else warn();
    const roots = Array.isArray(model.roots) ? model.roots : [];
    for (const r of roots) if (r && typeof r.sync === 'function') r.sync();
  }

  _updateArmor(e, v, model, args) {
    for (let slot = 1; slot <= 4; slot++) {
      const A = v.armor[slot];
      const item = e.equipment[slot];
      const idx = item ? armorMaterialIndex(item.id) : -1;
      const visible = idx >= 0;
      A.obj.visible = visible;
      A.overlay.obj.visible = visible && idx === 0;
      if (!visible) continue;
      const key = idx + ':' + slot;
      if (A.key !== key) {
        A.key = key;
        const layer = slot === 2 ? 2 : 1;
        A.mat.tex = `models/armor/${ARMOR_MATS[idx]}_layer_${layer}.png`;
        A.overlay.mat.tex = `models/armor/leather_layer_${layer}_overlay.png`;
      }
      if (idx === 0) {
        const tag = this.game.items.nbt(item);
        const c = tag && tag.display && tag.display.color !== undefined ? tag.display.color : 10511680;
        A.mat.params.setTint(((c >> 16) & 255) / 255, ((c >> 8) & 255) / 255, (c & 255) / 255, 1);
      } else A.mat.params.setTint(1, 1, 1, 1);
      for (const M2 of idx===0?[A.model,A.overlay.model]:[A.model]) {
        M2.animate(M2, args);
        copyPose(model, M2);
        const pp = M2.parts;
        pp.head.visible = slot === 4; pp.headwear.visible = slot === 4;
        pp.body.visible = slot === 3 || slot === 2;
        pp.rightArm.visible = pp.leftArm.visible = slot === 3;
        pp.rightLeg.visible = pp.leftLeg.visible = slot === 2 || slot === 1;
        for (const r of M2.roots) r.sync();
      }
    }
  }

  _updateHeld(e, v, held, args) {
    // Player DATA_PLAYER_MAIN_HAND (HUMANOID_ARM): 0 = left arm, 1 = right.
    // Local equipment slot 0 is the held stack; with no offhand slot on this
    // transport the held stack moves to the chosen arm and arm pose.
    const side = args && args.mainLeft ? 'left' : 'right';
    const holder = side === 'left' ? (v.itemHolderL || v.itemHolder) : (v.itemHolderR || v.itemHolder);
    if (!holder) return;
    const key = side + ':' + (held ? held.id + ':' + held.damage + ':' + (this.game.items.isEnchanted(held) ? 1 : 0) : null);
    if (key !== v.heldKey) {
      v.heldKey = key;
      if (v.itemHolderR) v.itemHolderR.clear();
      if (v.itemHolderL) v.itemHolderL.clear();
      if (!v.itemHolderR && !v.itemHolderL && v.itemHolder) v.itemHolder.clear();
      v.itemHolder = holder;
      v.heldT1 = null; v.heldGlint = null;
      if (held) {
        const io = this._itemObject(held, v.atlasMat);
        if (io) {
          const t1 = new Node();
          t1.position.set(side === 'left' ? 0.0625 : -0.0625, 0.4375, 0.0625);
          // ItemRenderer.renderItem: x2 (3D) / preTransform x2 (flat), display transform, then renderItem x0.5
          const s2 = new Node();
          s2.scale.setScalar(2);
          const t2 = new Node();
          applyTransform(t2, io.model.display && io.model.display.thirdperson);
          const t3 = new Node();
          t3.scale.setScalar(0.5);
          t3.add(io.obj);
          t2.add(t3); s2.add(t2); t1.add(s2);
          holder.add(t1);
          v.heldT1 = t1;
          v.heldGlint = io.obj.userData.glint ? io.obj : null;
        } else v.heldKey = undefined;
      }
    }
    if (v.heldT1) v.heldT1.position.y = 0.4375 + (args.sneak ? 0.203125 : 0);
    if (v.heldGlint) this.glints.push(v.heldGlint);
  }

  _updateHeadItem(e, v) {
    if (!v.headHolder) return;
    if (e.kind === 'mob' && e.type === 97) {
      if (v.headKey === 'pumpkin') return;
      v.headKey = 'pumpkin';
      const io = this._itemObject({ id: 86, damage: 0, count: 1 }, v.atlasMat);
      if (!io) return;
      // LayerSnowmanHead: translate(0,-0.34375,0), rotate 180 Y, scale(0.625,-0.625,-0.625)
      const t = new Node();
      t.position.set(0, -0.34375, 0);
      t.rotation.y = Math.PI;
      t.scale.set(0.625, -0.625, -0.625);
      t.add(io.obj);
      v.headHolder.add(t);
      return;
    }
    const helm = e.equipment[4];
    const isBlockHead = helm && (helm.id === 86 || helm.id === 91 || helm.id === 397 || (helm.id < 256 && helm.id !== 0 && armorMaterialIndex(helm.id) < 0));
    const key = isBlockHead ? helm.id + ':' + helm.damage : null;
    if (key === v.headKey) return;
    v.headKey = key;
    v.headHolder.clear();
    if (!isBlockHead) return;
    const io = this._itemObject(helm, v.atlasMat);
    if (!io) return;
    // LayerCustomHead: translate(0,-0.25,0), rotate 180 Y, scale(0.625,-0.625,-0.625)
    const t = new Node();
    t.position.set(0, -0.25, 0);
    t.rotation.y = Math.PI;
    t.scale.set(0.625, -0.625, -0.625);
    t.add(io.obj);
    v.headHolder.add(t);
  }

  _updateNameTag(e, v, p) {
    const g = this.game;
    let name = null;
    if (e.kind === 'player') {
      // EntityPlayer.getDisplayName: team-formatted profile name; a custom name tag on a player is never shown
      if (e.invisible) name = null;
      else name = g.scoreboard.displayName ? g.scoreboard.displayName(e.uuid, e.name) : e.name;
    } else if (e.kind === 'armorstand') name = e.customName && e.nameVisible ? e.customName : null; // RenderArmorStand
    else if (e.customName && (e.nameVisible || (g.interaction.target && g.interaction.target.entity === e))) name = e.customName;
    // RendererLivingEntity.canRenderName: never the camera entity (own name in F5), not with F1, not when ridden
    if (e.id === -1 || e.id === g.entityId || g.hideGui || (e.kind !== 'armorstand' && e.passenger !== undefined && e.passenger >= 0)) name = null;
    const cam = this.r.camPos;
    const dist = Math.hypot(cam[0] - p.x, cam[1] - p.y, cam[2] - p.z);
    if (!name || dist >= 64) { if (v.tag) v.tag.visible = false; return; }
    const sneak = !!e.sneaking;
    if (!v.tag || v.tagText !== name || v.tagSneak !== sneak) {
      if (v.tag) v.root.remove(v.tag);
      destroyTextMeshes(this.device, v.tagMeshes);
      const { node, meshes } = this.makeLabel(name, sneak);
      v.tag = node; v.tagMeshes = meshes;
      v.tagText = name; v.tagSneak = sneak;
      v.root.add(v.tag);
    }
    v.tag.visible = true;
    v.tag.position.set(0, e.height + 0.5 - (sneak ? 0.25 : 0) - (v.root.position.y - p.y), 0);
  }

  // Render.renderLivingLabel: billboard text with a translucent background; non-sneaking labels are also
  // drawn faintly through walls
  makeLabel(text, sneak) {
    const font = this.game.gui.font;
    const w = font.width(text);
    const half = w / 2;
    const bg = { x0: -half - 1, y0: -1, x1: half + 1, y1: 8, color: [0, 0, 0, 0.25] };
    const meshes = buildTextMeshes(this.device, font, [{ text, x: -half, y: 0, color: 0xffffff }], [bg]);
    const node = new Node();
    node.billboard = true;
    const s = 0.016666668 * 1.6;
    node.scale.set(s, -s, s);
    const white = this.game.gui.white;
    for (const m of meshes) {
      const isBg = m.tex === null;
      const tex = m.tex || white;
      // pass 1: through walls (no depth), faint
      node.addDrawable(m.mesh, material('color', tex, colorParams(1, 1, 1, isBg || sneak ? 1 : 0.125, 0.004, 0), { blend: 'alpha', depthTest: false, depthWrite: false }), { order: 20 });
      // pass 2: normal depth tested text
      if (!isBg && !sneak) node.addDrawable(m.mesh, material('color', tex, colorParams(1, 1, 1, 1, 0.004, 0), { blend: 'alpha', depthWrite: true }), { order: 21 });
    }
    if (sneak) for (const d of node.drawables) d.mat.state = { blend: 'alpha', depthWrite: false };
    return { node, meshes };
  }

  _updateShadow(e, v, p) {
    const w = this.game.world;
    const size = (e.kind==='mob'&&(e.type===55||e.type===62)? .25*(e.size||1):e.kind==='item'?.15:Math.min(e.width,2)*.5);
    const camera=this.r.camPos||[p.x,p.y,p.z],distance=(p.x-camera[0])**2+(p.y-camera[1])**2+(p.z-camera[2])**2;
    if(e.invisible||e.deathTime>0||!this.game.settings.entityShadows||distance>=256){v.shadow.visible=false;return;}
    const vertices=shadowGeometry(w,p,size,1-distance/256);
    v.shadow.visible=vertices.length>0;if(!vertices.length)return;
    v.shadowParams[3]=1;v.shadow.scale.set(1,1,1);
    v.shadow.position.set(p.x-v.root.position.x,p.y-v.root.position.y,p.z-v.root.position.z);
    this.device.updateMesh(v.shadowMesh,vertices,{quads:true});
  }

  _renderItem(e, v, p, partial) {
    const it = e.item;
    const key = it ? this.game.itemRenderer.iconKey(it) + ':' + Math.min(5, it.count) + ':' + (this.game.items.hasEffect(it) ? 1 : 0) : null;
    if (key !== v.itemKey) {
      v.itemKey = key;
      if (v.inner) v.root.remove(v.inner);
      v.inner = null;
      v.glintNode = null;
      if (it) {
        const io = this._itemObject(it, v.atlasMat);
        if (io) {
          const copies = it.count > 40 ? 5 : it.count > 20 ? 4 : it.count > 5 ? 3 : it.count > 1 ? 2 : 1;
          v.inner = new Node();
          for (let i = 0; i < copies; i++) {
            const c = i === 0 ? io.obj : io.obj.clone();
            const holder = new Node();
            if (io.gui3d) {
              holder.scale.setScalar(0.25);
              if (i > 0) holder.position.set((Math.random() * 2 - 1) * 0.15 * 0.5, (Math.random() * 2 - 1) * 0.15 * 0.5, (Math.random() * 2 - 1) * 0.15 * 0.5);
            } else {
              holder.scale.setScalar(0.5);
              holder.position.z = i * 0.046875 * 0.5;
            }
            holder.add(c);
            v.inner.add(holder);
          }
          v.gui3d = io.gui3d;
          v.root.add(v.inner);
          if (io.obj.userData.glint) v.glintNode = v.inner;
        } else v.itemKey = null; // retry next frame (textures still loading)
      }
    }
    if (!v.inner) return;
    const age = e.ticks + partial;
    const bob = Math.sin(age / 10 + e.hoverStart) * 0.1 + 0.1;
    v.inner.position.set(0, bob + 0.25 * 0.5, 0);
    v.inner.rotation.set(0, (age / 20 + e.hoverStart), 0);
    if (v.glintNode) this.glints.push(v.glintNode);
    void p;
  }

  _renderXp(e, v, partial) {
    const t = (e.ticks + partial) / 2;
    const r = (Math.sin(t) + 1) * 0.5;
    v.params[0] = r; v.params[1] = 1; v.params[2] = (Math.sin(t + 4.1887903) + 1) * 0.1; v.params[3] = 0.5;
    v.sprite.position.y = 0.1;
  }

  _renderArrow(e, v, partial) {
    const yaw = e.prevYaw + (e.yaw - e.prevYaw) * partial;
    const pitch = e.prevPitch + (e.pitch - e.prevPitch) * partial;
    v.inner.rotation.set(Math.PI / 4, (yaw - 90) * D2R, pitch * D2R, 'YZX');
    v.inner.scale.setScalar(0.05625);
  }

  _renderTnt(e, v, partial) {
    if (!v.inner) return;
    const fuse = e.fuse - partial + 1;
    let s = 1;
    if (fuse < 10) { let f = 1 - fuse / 10; f = Math.min(1, Math.max(0, f)); f *= f; f *= f; s = 1 + f * 0.3; }
    v.inner.scale.setScalar(s);
    v.inner.position.set(0, 0.5, 0);
    if (v.flashMat) {
      const on = Math.floor(e.fuse / 5) % 2 === 0;
      v.flash.visible = on;
      v.flashMat.params.p[3] = on ? Math.min(1, Math.max(0, (1 - (e.fuse - partial + 1) / 100) * 0.8)) : 0; // GL clamps colour
    }
  }

  _renderVehicle(e, v, p, partial) {
    const yaw = e.prevYaw + (e.yaw - e.prevYaw) * partial;
    if (e.kind === 'boat') {
      // RenderBoat.doRender: up 0.25, hurt wobble around X
      v.inner.position.set(0, 0.25, 0);
      const f = (e.timeSinceHit || 0) - partial;
      const f1 = Math.max(0, (e.damageTaken || 0) - partial);
      const wob = f > 0 ? Math.sin(f) * f * f1 / 10 * (e.forwardDirection || 1) : 0;
      v.inner.rotation.set(wob * D2R, (180 - yaw) * D2R, 0, 'YXZ');
      // 26.3 ModelBoat paddles from DATA_PADDLE_LEFT / DATA_PADDLE_RIGHT.
      if (v.boatPaddles && v.boatPaddles.length) {
        const ang = OTHER.boatPaddleAngles263(e, e.ticks || 0, partial);
        if (v.boatPaddles[0] && v.boatPaddles[0].part) { const p = v.boatPaddles[0]; p.part.rx = p.rx + ang.left; p.part.sync(); }
        if (v.boatPaddles[1] && v.boatPaddles[1].part) { const p = v.boatPaddles[1]; p.part.rx = p.rx + ang.right; p.part.sync(); }
      }
    } else {
      v.inner.position.set(0, 0.375, 0);
      this._renderMinecart(e, v, p, partial, yaw);
    }
  }

  // LayerCape.doRenderLayer: hidden while invisible or with the cape skin part off; swings back with
  // the distance to the trailing chasing point, sideways with turning, and bobs while walking
  _poseCape(e, v, partial) {
    const flags = e.skinFlags !== undefined ? e.skinFlags : 0x7f;
    const show = !e.invisible && !!(flags & 1);
    v.cape.holder.visible = show;
    if (!show) return;
    const L = (a, b) => a + (b - a) * partial;
    const d0 = L(e.prevChasingX, e.chasingX) - L(e.prevX, e.x);
    const d1 = L(e.prevChasingY, e.chasingY) - L(e.prevY, e.y);
    const d2 = L(e.prevChasingZ, e.chasingZ) - L(e.prevZ, e.z);
    const f = L(e.prevBodyYaw, e.bodyYaw) * D2R;
    const d3 = Math.sin(f), d4 = -Math.cos(f);
    let f1 = Math.max(-6, Math.min(32, d1 * 10));
    const f2 = Math.max(0, (d0 * d3 + d2 * d4) * 100);
    const f3 = (d0 * d4 - d2 * d3) * 100;
    const f4 = L(e.prevCameraYaw || 0, e.cameraYaw || 0);
    f1 += Math.sin(L(e.prevDistanceWalked || 0, e.distanceWalked || 0) * 6) * 32 * f4;
    if (e.sneaking) f1 += 25;
    // rotate(6 + f2 / 2 + f1, X), rotate(f3 / 2, Z), rotate(-f3 / 2, Y), rotate(180, Y)
    v.cape.holder.rotation.set((6 + f2 / 2 + f1) * D2R, (180 - f3 / 2) * D2R, f3 / 2 * D2R, 'XZY');
    v.cape.part.py = e.sneaking ? 2 : 0; // ModelPlayer.setRotationAngles
    v.cape.part.sync();
  }

  // RenderMinecart: snapped onto the rail (EntityMinecart.getPos / getPosOffset 0.3 blocks ahead and behind), yaw and
  // pitch from the track, a tiny per-cart offset, and the hurt wobble
  _renderMinecart(e, v, p, partial, yaw) {
    const w = this.game.world;
    let pitch = e.prevPitch + (e.pitch - e.prevPitch) * partial;
    let ox = 0, oy = 0, oz = 0;
    const pos = railPos(w, p.x, p.y, p.z);
    if (pos) {
      const a = railPosOffset(w, p.x, p.y, p.z, 0.3) || pos, b = railPosOffset(w, p.x, p.y, p.z, -0.3) || pos;
      ox = pos[0] - p.x; oy = (a[1] + b[1]) / 2 - p.y; oz = pos[2] - p.z;
      const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2];
      const len = Math.hypot(dx, dy, dz);
      if (len !== 0) {
        yaw = Math.atan2(dz / len, dx / len) * 180 / Math.PI;
        pitch = Math.atan(dy / len) * 73;
      }
    }
    // long i = id * 493286711L; i = i * i * 4392167121L + i * 98761L
    if (v.jitter === undefined) {
      let i = BigInt.asIntN(64, BigInt(e.id) * 493286711n);
      i = BigInt.asIntN(64, i * i * 4392167121n + i * 98761n);
      const f = (sh) => ((Number((i >> BigInt(sh)) & 7n) + 0.5) / 8 - 0.5) * 0.004;
      v.jitter = [f(16), f(20), f(24)];
    }
    const mapCartState = (st) => { try { return cellFromState263(st); } catch { return null; } };
    const dispCell = OTHER.cartDisplayCell(e, mapCartState);
    const dkey = dispCell === null || dispCell === undefined ? 'none' : (dispCell & 0xffff);
    if (v.cartDispKey !== dkey) {
      if (v.cartDisp) { try { v.inner.remove(v.cartDisp); } catch { /* already gone */ } v.cartDisp = null; }
      if (dispCell !== null && dispCell !== undefined) {
        const bo = this._blockObject(dispCell & 0xffff, v.atlasMat);
        if (bo) { bo.scale.set(0.75, 0.75, 0.75); v.inner.add(bo); v.cartDisp = bo; }
      }
      v.cartDispKey = dkey;
    }
    if (v.cartDisp) v.cartDisp.position.set(0, (e.displayOffset !== undefined ? e.displayOffset : 6) / 16 + 0.375 * 0.75 - 0.375 + 0.0625, 0);
    v.inner.position.set(ox + v.jitter[0], oy + 0.375 + v.jitter[1], oz + v.jitter[2]);
    const f5 = (e.rollingAmplitude || 0) - partial;
    const f6 = Math.max(0, (e.cartDamage || 0) - partial);
    const roll = f5 > 0 ? Math.sin(f5) * f5 * f6 / 10 * (e.rollingDirection || 1) : 0;
    // rotate(180 - yaw, Y), rotate(-pitch, Z), rotate(roll, X)
    v.inner.rotation.set(roll * D2R, (180 - yaw) * D2R, -pitch * D2R, 'YZX');
  }

  _renderPainting(e, v) {
    const variant = OTHER.paintingVariantFor(e);
    const size = OTHER.paintingSize263(variant);
    const art = [size.wPx, size.hPx];
    const f = e.facing;
    const bp = e.blockPos;
    // EntityHanging position: block center pushed against the wall, offset for even sizes
    const dirs = [[0, 1], [-1, 0], [0, -1], [1, 0]]; // south, west, north, east
    const [fx, fz] = dirs[f] || [0, 1];
    let x = bp.x + 0.5 - fx * 0.46875, z = bp.z + 0.5 - fz * 0.46875;
    let y = bp.y + 0.5;
    const off = (sz) => (sz % 32 === 0 ? 0.5 : 0);
    const ccw = [[1, 0], [0, 1], [-1, 0], [0, -1]][f];
    x += ccw[0] * off(art[0]); z += ccw[1] * off(art[0]); // EntityHanging.updateBoundingBox: + d4 * rotateYCCW
    y += off(art[1]);
    v.root.position.set(x, y, z);
    v.root.rotation.set(0, [0, -Math.PI / 2, Math.PI, Math.PI / 2][f] || 0, 0);
    if (!e.box) { // picking box (EntityHanging.updateBoundingBox)
      const alongZ = fx === 0, hw = art[0] / 32, hh = art[1] / 32;
      e.box = [x - (alongZ ? hw : 1 / 32), y - hh, z - (alongZ ? 1 / 32 : hw), x + (alongZ ? hw : 1 / 32), y + hh, z + (alongZ ? 1 / 32 : hw)];
    }
    for (const tile of v.tiles) { const light = paintingTileLight((a, b, c) => this._light(a, b, c), x, y, z, f, tile); tile.front.params.setLight(...light); tile.back.params.setLight(...light); }
  }

  _renderFrame(e, v) {
    const f = e.facing;
    const bx = Math.floor(e.x), by = Math.floor(e.y), bz = Math.floor(e.z);
    v.root.position.set(bx + 0.5, by + 0.5, bz + 0.5);
    v.root.rotation.set(0, [Math.PI, Math.PI / 2, 0, -Math.PI / 2][f] || 0, 0);
    const info = OTHER.frameMapInfo(e);
    const isMap = info.isMap;
    const mapId = isMap ? info.mapId : -1;
    const mapObj = isMap ? this.game.items.maps.get(mapId) : null;
    const glow = OTHER.frameGlow(e);
    const plan = OTHER.frameBakePlan(glow, isMap);
    const frameModel = plan.modelName + ':' + plan.variant;
    const frameMat = glow ? (v.frameMat || v.atlasMat) : v.atlasMat;
    if (v.frameModel !== frameModel) {
      const modelStore = this.game.assets.modelStore;
      const bm = modelStore.bakeVariant(plan.modelName, {}, plan.variant, 0) || modelStore.bakeVariant(plan.fallbackModelName, {}, plan.variant, 0);
      const mesh = bm && this.game.itemRenderer.blockMesh({ baked: bm, name: plan.modelName + '_' + plan.variant });
      if (mesh) {
        if (!v.frame) { v.frame = new Node(); v.root.add(v.frame); }
        v.frame.drawables = [];
        v.frame.addDrawable(mesh, frameMat);
        v.frameModel = frameModel;
      }
    }
    const key = (e.item ? (e.item.id + ':' + (e.item.damage || 0) + ':' + (e.item.nbt ? JSON.stringify(e.item.nbt) : '') + ':' + (e.rotation || 0)) : 'none') + ':' + (glow ? 'g' : 'n');
    if (key !== v.itemKey) {
      v.itemKey = key;
      v.itemGroup.clear();
      if (isMap && mapObj) {
        // RenderItemFrame: translate 0.4375, rotate (rotation % 4) * 90, rotate 180 around Z, scale 1/128,
        // translate (-64, -64, -1), then MapItemRenderer draws the 128x128 map (no background in frames)
        const h = new Node();
        h.position.set(0, 0, 0.4375);
        h.rotation.set(0, 0, (info.rotationStep || 0) * 2 * Math.PI / 4 + Math.PI);
        h.scale.set(1 / 128, 1 / 128, 1 / 128);
        h.addDrawable(this.mapQuadMesh(), material('color', () => this.mapTexture(mapId), colorParams(1, 1, 1, 1, 0.01, 0), { blend: 'alpha', polygonOffset: true, cull: false }));
        v.itemGroup.add(h);
      } else if (e.item) {
        const io = this._itemObject(e.item, v.atlasMat);
        if (io) {
          const h = new Node();
          h.position.set(0, 0, 0.4375);
          const s = io.gui3d ? 0.5 * 0.5 : 0.5;
          h.scale.setScalar(s);
          // RenderItemFrame: rotate(rotation * 45, Z), then flat items and skulls turn 180 around Y
          const isSkull = e.item.id === 397;
          h.rotation.set(0, 0, (e.rotation || 0) * Math.PI / 4);
          const inner = new Node();
          inner.rotation.set(0, !io.gui3d || isSkull ? Math.PI : 0, 0);
          inner.add(io.obj);
          h.add(inner);
          v.itemGroup.add(h);
        }
      }
    }
  }

  _applyDisplayBrightness(v, data) {
    const b = data && data.brightness;
    if (!b || !Number.isFinite(b.sky) || !Number.isFinite(b.block)) return;
    const sky = b.sky | 0, block = b.block | 0;
    // Entity-pipeline materials take the packed light override. Colour-pipeline
    // text materials have no light channel, so scale their tint by the override
    // level instead (15 = full bright, low values dim the text).
    const f = Math.max(0.15, Math.min(1, Math.max(sky, block) / 15));
    for (const m of v.materials) {
      if (!m || !m.params) continue;
      if (m.params.setLight) m.params.setLight(sky, block);
      else if (m.params.length >= 3) { m.params[0] = f; m.params[1] = f; m.params[2] = f; }
    }
  }

  // DisplayRenderer.getShadowRadius/getShadowStrength + EntityRenderer.extractShadow:
  // shadow_radius is clamped to 32, strength fades with distance^2/256, and the
  // shared shadowGeometry projects onto eligible ground below the display.
  _updateDisplayShadow(e, v, p, data) {
    if (!v.shadow) return;
    const radius = Math.max(0, Math.min(32, Number(data.shadow_radius) || 0));
    const strength = Number.isFinite(data.shadow_strength) ? data.shadow_strength : 1;
    const camera = this.r.camPos || [p.x, p.y, p.z];
    const distSq = (p.x - camera[0]) ** 2 + (p.y - camera[1]) ** 2 + (p.z - camera[2]) ** 2;
    const pow = (1 - distSq / 256) * strength;
    if (e.invisible || !this.game.settings.entityShadows || radius <= 0 || distSq >= 256 || pow <= 0) {
      v.shadow.visible = false;
      return;
    }
    const vertices = shadowGeometry(this.game.world, p, radius, pow);
    v.shadow.visible = vertices.length > 0;
    if (!vertices.length) return;
    v.shadowParams[3] = 1;
    v.shadow.scale.set(1, 1, 1);
    v.shadow.position.set(p.x - v.root.position.x, p.y - v.root.position.y, p.z - v.root.position.z);
    this.device.updateMesh(v.shadowMesh, vertices, { quads: true });
  }

  _renderDisplay(e, v, p, partial) {
    const tick = (this.game.ticks | 0) || 0;
    const data = OTHER.sampleDisplayData(e, tick, partial);
    const kind = OTHER.displayKindOf(e) || 'item';
    const player = this.game.player || {};
    const camYaw = (player.yaw || 0) + 180;
    const camPitch = -(player.pitch || 0);
    // interp() only returns x/y/z; fixed-billboard displays use the entity rotation.
    const ey0 = Number.isFinite(e.prevYaw) ? e.prevYaw : (e.yaw || 0);
    const ey1 = Number.isFinite(e.yaw) ? e.yaw : ey0;
    const ep0 = Number.isFinite(e.prevPitch) ? e.prevPitch : (e.pitch || 0);
    const ep1 = Number.isFinite(e.pitch) ? e.pitch : ep0;
    const entYaw = ey0 + (ey1 - ey0) * partial;
    const entPitch = ep0 + (ep1 - ep0) * partial;
    const M = OTHER.displayRenderMatrix(data, camYaw, camPitch, entYaw, entPitch);
    if (!v.transform) {
      v.transform = new Node(); v.content = new Node(); v.transform.add(v.content); v.root.add(v.transform);
    }
    v.transform.matrix = new Float32Array(M);
    const cam = this.r.camPos || [p.x, p.y, p.z];
    const dist = Math.hypot(cam[0] - p.x, cam[1] - p.y, cam[2] - p.z);
    const viewRange = (Number.isFinite(data.view_range) ? data.view_range : 1) * 64;
    const visible = dist <= Math.max(1, viewRange);
    v.content.visible = visible;
    if (!visible) { if (v.shadow) v.shadow.visible = false; return; }
    this._updateDisplayShadow(e, v, p, data);
    if (kind === 'text') {
      const font = this.game.gui && this.game.gui.font;
      if (!font) return;
      const lines = OTHER.wrapDisplayText(data, (s) => font.width(s));
      const style = OTHER.displayTextStyle(data);
      const key = 't:' + lines.join('\n') + ':' + JSON.stringify([style.opacity, style.shadow, style.seeThrough, style.alignment, style.background, style.defaultBackground, data.shadow, data.flags | 0]);
      if (v.contentKey === key) { this._applyDisplayBrightness(v, data); return; }
      if (v.textMats && v.textMats.length) {
        const old = new Set(v.textMats);
        v.materials = v.materials.filter((m) => !old.has(m));
        v.textMats = [];
      }
      v.contentKey = key;
      destroyTextMeshes(this.device, v.textMeshes);
      v.textMeshes = [];
      v.content.clear();
      // DisplayRenderer.TextDisplayRenderer.submitInner: lineHeight = 9 + 1,
      // height = lines * lineHeight - 1, rotate PI around Y, scale -0.025 on
      // every axis, translate(1 - width/2, -height, 0), then draw aligned lines.
      const lineH = 10;
      const widths = lines.map((l) => font.width(l));
      const maxW = Math.max(0, ...widths);
      const height = lines.length * lineH - 1;
      const items = [];
      for (let i = 0; i < lines.length; i++) {
        const w = widths[i];
        let x = 0;
        if (style.alignment === 'right') x = maxW - w;
        else if (style.alignment === 'center') x = maxW / 2 - w / 2;
        items.push({ text: lines[i], x, y: i * lineH, color: 0xffffff, shadow: style.shadow, alpha: style.opacity / 255 });
      }
      const rects = [];
      const bg = style.background >>> 0;
      if (bg !== 0) {
        const a = ((bg >>> 24) & 255) / 255;
        rects.push({ x0: -1, y0: -1, x1: maxW, y1: height, color: [((bg >> 16) & 255) / 255, ((bg >> 8) & 255) / 255, (bg & 255) / 255, a] });
      }
      const meshes = buildTextMeshes(this.device, font, items, rects, 0);
      v.textMeshes = meshes;
      const holder = new Node();
      holder.rotation.set(0, Math.PI, 0);
      holder.scale.set(-0.025, -0.025, -0.025);
      const shift = new Node();
      shift.position.set(1 - maxW / 2, -height, 0);
      const white = this.game.gui.white;
      const worldLight = this._light(p.x, p.y + (e.eyeHeight || 0.5), p.z);
      const mats = [];
      for (const m of meshes) {
        const isBg = m.tex === null;
        const tex = m.tex || white;
        const mat = material('color', tex, colorParams(1, 1, 1, 1, isBg ? 0 : 0.004, 0), { blend: 'alpha', depthTest: !style.seeThrough, depthWrite: !style.seeThrough, polygonOffset: !style.seeThrough });
        if (mat && mat.params && mat.params.setLight) mat.params.setLight(worldLight[0], worldLight[1]);
        if (mat) mats.push(mat);
        shift.addDrawable(m.mesh, mat, { order: isBg ? 20 : 21 });
      }
      v.textMats = mats;
      for (const mat of mats) v.materials.push(mat);
      holder.add(shift);
      v.content.add(holder);
      v.textHolder = holder;
      this._applyDisplayBrightness(v, data);
      return;
    }
    if (kind === 'block') {
      const cell = OTHER.displayBlockLegacyCell(data, (st) => { try { return cellFromState263(st); } catch { return null; } });
      const key = 'b:' + (cell === null ? 'none' : cell);
      if (v.contentKey === key) { this._applyDisplayBrightness(v, data); return; }
      v.contentKey = key;
      destroyTextMeshes(this.device, v.textMeshes);
      v.textMeshes = [];
      v.content.clear();
      if (cell !== null) {
        const bo = this._blockObject(cell, v.atlasMat);
        if (bo) v.content.add(bo);
      }
      this._applyDisplayBrightness(v, data);
      return;
    }
    const stack = OTHER.displayItemStack(data);
    const key = 'i:' + (stack ? stack.id + ':' + stack.damage + ':' + (stack.nbt ? JSON.stringify(stack.nbt) : '') + ':' + stack.count : 'none');
    if (v.contentKey === key) { this._applyDisplayBrightness(v, data); return; }
    v.contentKey = key;
    destroyTextMeshes(this.device, v.textMeshes);
    v.textMeshes = [];
    v.content.clear();
    if (stack) {
      const io = this._itemObject(stack, v.atlasMat, { noBuiltinFlip: true });
      if (io) {
        // DisplayRenderer.ItemDisplayRenderer.submitInner rotates PI around Y,
        // then ItemStackRenderState applies the ItemDisplayContext transform
        // (with left-hand fallback) before the 0.5 item render scale.
        const holder = new Node();
        holder.rotation.set(0, Math.PI, 0);
        const ctx = new Node();
        applyTransform(ctx, OTHER.displayItemContextTransform263(data, io.model && io.model.display));
        const scale = new Node();
        scale.scale.setScalar(0.5);
        scale.add(io.obj);
        ctx.add(scale);
        holder.add(ctx);
        v.content.add(holder);
      }
    }
    this._applyDisplayBrightness(v, data);
  }

  // MapItemRenderer: one 128x128 texture per map id, refreshed when new map data arrives
  mapTexture(mapId) {
    const m = this.game.items.maps.get(mapId);
    if (!m) return null;
    this.mapTextures = this.mapTextures || new Map();
    let t = this.mapTextures.get(mapId);
    if (!t) { t = { tex: this.device.createTexture({ width: 128, height: 128, data: new Uint8Array(128 * 128 * 4), filter: 'nearest' }), ver: -1 }; this.mapTextures.set(mapId, t); }
    if (t.ver !== m.version) {
      t.ver = m.version;
      const rgba = new Uint8Array(128 * 128 * 4);
      for (let i = 0; i < 128 * 128; i++) {
        const c = m.colors[i];
        const base = c >> 2;
        if (base === 0) { rgba[i * 4 + 3] = ((i + (i >> 7)) & 1) * 8 + 16; continue; } // MapColor.airColor: faint checker
        const col = m.rgb ? [m.rgb[i * 3], m.rgb[i * 3 + 1], m.rgb[i * 3 + 2]] : (MAP_BASE_COLORS[base] || [0, 0, 0]);
        const mul = MAP_SHADES[c & 3];
        rgba[i * 4] = (col[0] * mul / 255) | 0;
        rgba[i * 4 + 1] = (col[1] * mul / 255) | 0;
        rgba[i * 4 + 2] = (col[2] * mul / 255) | 0;
        rgba[i * 4 + 3] = 255;
      }
      for (const ic of m.icons || []) mapMarkerPixels263(rgba, ic.x, ic.z, ic.type === undefined || typeof ic.type === 'number' ? 'player' : ic.type, ic.direction);
      for (const d of m.decorations || []) mapMarkerPixels263(rgba, d.x, d.z, d.type, d.rot);
      this.device.updateTexture(t.tex, rgba);
    }
    return t.tex;
  }

  // The map quad in MapItemRenderer space (0..128 pixels, translated by -64 and z -1)
  mapQuadMesh() {
    if (!this._mapQuad) {
      this._mapQuad = this.device.createMesh(FORMAT.color, new Float32Array([
        -64, 64, -1, 0, 1, 1, 1, 1, 1,
        64, 64, -1, 1, 1, 1, 1, 1, 1,
        64, -64, -1, 1, 0, 1, 1, 1, 1,
        -64, -64, -1, 0, 0, 1, 1, 1, 1,
      ]), { quads: true });
    }
    return this._mapQuad;
  }

  _renderCrystal(e, v, partial) {
    const t = e.ticks + partial;
    const f1 = Math.sin(t * 0.2) / 2 + 0.5;
    const y = f1 * f1 + f1;
    v.cubes.forEach((c, i) => {
      c.position.set(0, y + 0.5, 0);
      c.rotation.set(Math.PI / 3 * (i + 1) * 0.3, t * 3 * D2R * (i + 1), Math.PI / 4);
      c.scale.setScalar(2 / 16 * (1 - i * 0.125));
    });
  }

  // RenderLightningBolt: 4 layers x 3 branches of jagged additive triangle strips
  _renderLightning(e, v) {
    if (v.boltSeed === e.boltVertex && v.boltNode) { v.boltNode.visible = e.lightningState >= 0; return; }
    v.boltSeed = e.boltVertex;
    for (const m of v.ownMeshes) this.device.destroyMesh(m);
    v.ownMeshes = [];
    v.root.clear();
    const seed = BigInt.asIntN(64, BigInt(e.boltVertex || 0));
    const xs = new Array(8), zs = new Array(8);
    let d0 = 0, d1 = 0;
    const random = new JavaRandom(seed);
    for (let i = 7; i >= 0; i--) { xs[i] = d0; zs[i] = d1; d0 += random.nextInt(11) - 5; d1 += random.nextInt(11) - 5; }
    const tris = [];
    const col = [0.45, 0.45, 0.5, 0.3];
    for (let k1 = 0; k1 < 4; k1++) {
      const random1 = new JavaRandom(seed);
      for (let j = 0; j < 3; j++) {
        let k = 7, l = 0;
        if (j > 0) { k = 7 - j; l = k - 2; }
        let d2 = xs[k] - d0, d3 = zs[k] - d1;
        for (let i1 = k; i1 >= l; i1--) {
          const d4 = d2, d5 = d3;
          if (j === 0) { d2 += random1.nextInt(11) - 5; d3 += random1.nextInt(11) - 5; }
          else { d2 += random1.nextInt(31) - 15; d3 += random1.nextInt(31) - 15; }
          let d6 = 0.1 + k1 * 0.2;
          if (j === 0) d6 *= i1 * 0.1 + 1;
          let d7 = 0.1 + k1 * 0.2;
          if (j === 0) d7 *= (i1 - 1) * 0.1 + 1;
          const strip = [];
          for (let j1 = 0; j1 < 5; j1++) {
            let d8 = 0.5 - d6, d9 = 0.5 - d6;
            if (j1 === 1 || j1 === 2) d8 += d6 * 2;
            if (j1 === 2 || j1 === 3) d9 += d6 * 2;
            let d10 = 0.5 - d7, d11 = 0.5 - d7;
            if (j1 === 1 || j1 === 2) d10 += d7 * 2;
            if (j1 === 2 || j1 === 3) d11 += d7 * 2;
            strip.push([d10 + d2, i1 * 16, d11 + d3], [d8 + d4, (i1 + 1) * 16, d9 + d5]);
          }
          for (let s = 0; s + 2 < strip.length; s++) tris.push(strip[s], strip[s + 1], strip[s + 2]);
        }
      }
    }
    const data = new Float32Array(tris.length * 9);
    tris.forEach((p, i) => data.set([p[0] - 0.5, p[1], p[2] - 0.5, 0, 0, col[0], col[1], col[2], col[3]], i * 9));
    const mesh = this.device.createMesh(FORMAT.color, data);
    v.ownMeshes.push(mesh);
    v.boltNode = new Node().addDrawable(mesh, material('color', null, colorParams(1, 1, 1, 1, 0, 0), { blend: 'add', depthWrite: false }), { order: 5 });
    v.boltNode.visible = e.lightningState >= 0;
    v.root.add(v.boltNode);
  }

  // 26.3 area effect cloud: faint tint disc scaled by DATA_RADIUS and tinted by
  // DATA_PARTICLE colour; DATA_WAITING clouds stay dimmer. The server also emits
  // the vanilla mobSpell particle burst for the same metadata.
  _renderCloud(e, v) {
    if (!v.cloudNode || !v.cloudMat) return;
    const info = OTHER.cloudVisualInfo263(e);
    v.cloudNode.visible = !e.invisible && info.radius >= 0.5;
    v.cloudNode.scale.set(info.radius, 1, info.radius);
    const p = v.cloudMat.params;
    p[0] = info.rgb[0]; p[1] = info.rgb[1]; p[2] = info.rgb[2]; p[3] = info.alpha;
  }

  _renderFishhook(e, v, p, partial) {
    const g = this.game;
    if (v.hookSprite) v.hookSprite.position.y = e.biting ? -0.1 : 0;
    let ox, oy, oz;
    if (e.owner === g.entityId) {
      const eye = g.eyePosition(partial);
      const look = g.lookVector(partial);
      ox = eye[0] + look[0] * 0.5 - look[2] * 0.35; oy = eye[1] - 0.45; oz = eye[2] + look[2] * 0.5 + look[0] * 0.35;
    } else {
      const o = g.entities.get(e.owner);
      if (!o) return;
      const op = g.entities.interp(o, partial);
      ox = op.x; oy = op.y + 1.2; oz = op.z;
    }
    const data = new Float32Array(32 * 9);
    let prev = null, o = 0;
    for (let i = 0; i <= 16; i++) {
      const t = i / 16;
      const pt = [p.x + (ox - p.x) * t, p.y + 0.25 + (oy - p.y - 0.25) * (t * t + t) * 0.5, p.z + (oz - p.z) * t];
      if (prev) {
        data.set([prev[0], prev[1], prev[2], 0, 0, 1, 1, 1, 1], o); o += 9;
        data.set([pt[0], pt[1], pt[2], 0, 0, 1, 1, 1, 1], o); o += 9;
      }
      prev = pt;
    }
    this.device.updateMesh(v.lineMesh, data);
  }

  // ---------------------------------------------------------------- GUI player preview (GuiInventory.drawEntityOnScreen)

  drawPlayerInGui(gui, x, y, scale, mouseDX, mouseDY) {
    const g = this.game;
    if (!this._guiModel) {
      const s = this.skinFor({ uuid: g.playerUuid || '00000000-0000-0000-0000-000000000000' });
      this._guiModel = M.playerModel(s.slim, 64, 64);
      this._guiMat = entityMaterial(this.skinTex(s), { alphaTest: 0.1, fullBright: true, inventoryLighting: true });
      const root = new Node();
      for (const r of this._guiModel.roots) root.add(r.build());
      for (const r of this._guiModel.roots) r.setMaterial(this._guiMat);
      this._guiRoot = root;
    }
    const pl = g.player;
    const body = Math.atan(mouseDX / 40) * 20;
    const yaw = Math.atan(mouseDX / 40) * 40;
    const pitch = -Math.atan(mouseDY / 40) * 20;
    const m = this._guiModel;
    const args={ls:0,lsa:0,age:g.ticks,yaw:yaw-body,pitch,swing:-9999,sneak:pl.sneaking,...guiHandPoses(g)};
    m.animate(m,args);
    for (const r of m.roots) r.sync();
    updateGuiEquipment(this,m,this._guiRoot,args);
    // translate(x, y, 50), scale(-s, s, s), rotate 180 Z, rotate X (-atan(my/40)*20), then the living renderer
    const mm = mat4.create();
    mat4.translate(mm, mm, x, y, 50);
    mat4.scale(mm, mm, -scale, scale, scale);
    mat4.rotateZ(mm, mm, Math.PI);
    mat4.rotateX(mm, mm, -Math.atan(mouseDY / 40) * 20 * D2R);
    mat4.rotateY(mm, mm, (180 - body) * D2R);
    mat4.scale(mm, mm, -1, -1, 1);
    mat4.translate(mm, mm, 0, -1.5078125 + (pl.sneaking ? 0.125 : 0), 0);
    mat4.scale(mm, mm, 1 / 16, 1 / 16, 1 / 16);
    gui.drawNode(this._guiRoot, mm);
  }
}

function copyPose(from, to) {
  for (const k of Object.keys(to.parts || {})) {
    const a = from.parts[k], b = to.parts[k];
    if (a && b && a instanceof Object && 'rx' in a && 'rx' in b) b.copyAngles(a);
  }
}

function armorMaterialIndex(id) {
  if (id >= 298 && id <= 301) return 0;
  if (id >= 302 && id <= 305) return 1;
  if (id >= 306 && id <= 309) return 2;
  if (id >= 310 && id <= 313) return 3;
  if (id >= 314 && id <= 317) return 4;
  return -1;
}

// RenderArrow geometry (in arrow pixel units; scaled by 0.05625 and offset -4 on x)
function arrowMesh() {
  const pos = [], uv = [], nor = [];
  const quad = (pts, uvs, n) => { for (let i = 0; i < 4; i++) { pos.push(pts[i][0] - 4, pts[i][1], pts[i][2]); uv.push(uvs[i][0], uvs[i][1]); nor.push(n[0], n[1], n[2]); } };
  const f = 0, f1 = 0.5, f2 = 0, f3 = 5 / 32, f4 = 0, f5 = 0.15625, f6 = 5 / 32, f7 = 10 / 32;
  quad([[-7, -2, -2], [-7, -2, 2], [-7, 2, 2], [-7, 2, -2]], [[f4, f6], [f5, f6], [f5, f7], [f4, f7]], [1, 0, 0]);
  quad([[-7, 2, -2], [-7, 2, 2], [-7, -2, 2], [-7, -2, -2]], [[f4, f6], [f5, f6], [f5, f7], [f4, f7]], [-1, 0, 0]);
  for (let j = 0; j < 4; j++) {
    const a = (j + 1) * Math.PI / 2;
    const c = Math.cos(a), s = Math.sin(a);
    const rot = (p) => [p[0], p[1] * c - p[2] * s, p[1] * s + p[2] * c];
    quad([rot([-8, -2, 0]), rot([8, -2, 0]), rot([8, 2, 0]), rot([-8, 2, 0])], [[f, f2], [f1, f2], [f1, f3], [f, f3]], rot([0, 0, 1]));
  }
  return entityMesh(pos, uv, nor, null, { quads: true });
}

export { uuidHash, modelDevice, toDraw };

// EntityMinecart.MATRIX: the two exits of each rail shape (BlockRailBase.EnumRailDirection metadata)
const RAIL_EXITS = [[[0, 0, -1], [0, 0, 1]], [[-1, 0, 0], [1, 0, 0]], [[-1, -1, 0], [1, 0, 0]], [[-1, 0, 0], [1, -1, 0]], [[0, 0, -1], [0, -1, 1]],
  [[0, -1, -1], [0, 0, 1]], [[0, 0, 1], [1, 0, 0]], [[0, 0, 1], [-1, 0, 0]], [[0, 0, -1], [-1, 0, 0]], [[0, 0, -1], [1, 0, 0]]];
const RAILS = new Set(['rail', 'golden_rail', 'detector_rail', 'activator_rail']);
// rail shape at x, y, z (or null): plain rails use the whole metadata, the others only the low 3 bits
function railShape(w, x, y, z) {
  const st = w.getState(x, y, z), b = blocks[st >> 4];
  if (!b || !RAILS.has(b.name)) return null;
  return b.name === 'rail' ? (st & 15) % 10 : (st & 7) % 6;
}

// EntityMinecart.getPos: the point on the rail nearest to the position
function railPos(w, x, y, z) {
  const i = Math.floor(x), k = Math.floor(z);
  let j = Math.floor(y);
  if (railShape(w, i, j - 1, k) !== null) j--;
  const dir = railShape(w, i, j, k);
  if (dir === null) return null;
  const a = RAIL_EXITS[dir];
  const d0 = i + 0.5 + a[0][0] * 0.5, d1 = j + 0.0625 + a[0][1] * 0.5, d2 = k + 0.5 + a[0][2] * 0.5;
  const d3 = i + 0.5 + a[1][0] * 0.5, d4 = j + 0.0625 + a[1][1] * 0.5, d5 = k + 0.5 + a[1][2] * 0.5;
  const d6 = d3 - d0, d7 = (d4 - d1) * 2, d8 = d5 - d2;
  let d9;
  if (d6 === 0) d9 = z - k;
  else if (d8 === 0) d9 = x - i;
  else d9 = ((x - d0) * d6 + (z - d2) * d8) * 2;
  let ry = d1 + d7 * d9;
  if (d7 < 0) ry += 1;
  if (d7 > 0) ry += 0.5;
  return [d0 + d6 * d9, ry, d2 + d8 * d9];
}

// EntityMinecart.getPosOffset: getPos `offset` blocks along the rail
function railPosOffset(w, x, y, z, offset) {
  const i = Math.floor(x), k = Math.floor(z);
  let j = Math.floor(y);
  if (railShape(w, i, j - 1, k) !== null) j--;
  const dir = railShape(w, i, j, k);
  if (dir === null) return null;
  y = j;
  if (dir >= 2 && dir <= 5) y = j + 1; // ascending shapes
  const a = RAIL_EXITS[dir];
  let d0 = a[1][0] - a[0][0], d1 = a[1][2] - a[0][2];
  const d2 = Math.sqrt(d0 * d0 + d1 * d1);
  d0 /= d2; d1 /= d2;
  x += d0 * offset; z += d1 * offset;
  if (a[0][1] !== 0 && Math.floor(x) - i === a[0][0] && Math.floor(z) - k === a[0][2]) y += a[0][1];
  else if (a[1][1] !== 0 && Math.floor(x) - i === a[1][0] && Math.floor(z) - k === a[1][2]) y += a[1][1];
  return railPos(w, x, y, z);
}

// ImageBufferDownload.parseUserSkin (1.8+): skins become 64x64 (times the HD factor). Legacy 64x32 skins get their
// limbs copied (mirrored) into the separate left-limb areas. The base layer is made opaque everywhere, and the hat layer
// cleared unless it already has transparency (old skins painted it solid).
export function parseUserSkin(img) {
  let W = 64, H = 64, k = 1;
  while (W < img.width || H < img.height) { W *= 2; H *= 2; k *= 2; }
  const d = new Uint8Array(W * H * 4);
  for (let y = 0; y < Math.min(img.height, H); y++) d.set(img.data.subarray(y * img.width * 4, y * img.width * 4 + Math.min(img.width, W) * 4), y * W * 4);
  if (img.height === 32 * k) {
    // Graphics.drawImage(src, dx1, dy1, dx2, dy2, sx1, sy1, sx2, sy2): dx1 > dx2 mirrors horizontally
    const draw = (dx1, dy1, dx2, dy2, sx1, sy1, sx2, sy2) => {
      const w = Math.abs(dx2 - dx1), h = dy2 - dy1, flip = dx1 > dx2, x0 = Math.min(dx1, dx2);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const sx = sx1 + (flip ? w - 1 - x : x), sy = sy1 + y;
        const si = (sy * W + sx) * 4, di = ((dy1 + y) * W + x0 + x) * 4;
        d[di] = d[si]; d[di + 1] = d[si + 1]; d[di + 2] = d[si + 2]; d[di + 3] = d[si + 3];
      }
    };
    for (const r of [[24, 48, 20, 52, 4, 16, 8, 20], [28, 48, 24, 52, 8, 16, 12, 20], [20, 52, 16, 64, 8, 20, 12, 32], [24, 52, 20, 64, 4, 20, 8, 32],
      [28, 52, 24, 64, 0, 20, 4, 32], [32, 52, 28, 64, 12, 20, 16, 32], [40, 48, 36, 52, 44, 16, 48, 20], [44, 48, 40, 52, 48, 16, 52, 20],
      [36, 52, 32, 64, 48, 20, 52, 32], [40, 52, 36, 64, 44, 20, 48, 32], [44, 52, 40, 64, 40, 20, 44, 32], [48, 52, 44, 64, 52, 20, 56, 32]]) {
      draw(...r.map((v) => v * k));
    }
  }
  const opaque = (x1, y1, x2, y2) => { for (let y = y1; y < y2; y++) for (let x = x1; x < x2; x++) d[(y * W + x) * 4 + 3] = 255; };
  const transparent = (x1, y1, x2, y2) => {
    for (let y = y1; y < y2; y++) for (let x = x1; x < x2; x++) if (d[(y * W + x) * 4 + 3] < 128) return;
    for (let y = y1; y < y2; y++) for (let x = x1; x < x2; x++) d[(y * W + x) * 4 + 3] = 0;
  };
  opaque(0, 0, 32 * k, 16 * k);
  transparent(32 * k, 0, 64 * k, 32 * k);
  opaque(0, 16 * k, 64 * k, 32 * k);
  opaque(16 * k, 48 * k, 48 * k, 64 * k);
  return { width: W, height: H, data: d };
}
