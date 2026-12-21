import{signTextItems}from'./sign-text-layout.js';
import { signTexture } from './gen-textures.js';
// Tile entity (block entity) rendering: chests, signs, skulls, banners, enchanting book, beacon beam, end portal.
import { composeBanner, bannerLayers, buildBanner, bannerSwing } from './banner.js';
import { entityMaterial, entityMesh } from './boxmodel.js';
import { blockModel } from './entity-models.js';
import { buildTextMeshes, destroyTextMeshes } from './text-mesh.js';
import { blocks, blocksByName } from '../world/blocks.js';
import { colorParams, FORMAT } from '../gfx/device.js';
import { D2R, aabbInFrustum } from '../gfx/math.js';
import { Node, material } from '../gfx/scene.js';
import { resolveState } from '../world/blockstates.js';
import { legacyCellFromState263 } from '../world/chunk.js';
import { blockForState, describeState263 } from '../world/blocks263.js';
import { blockState263FromCell } from '../world/ids263.js';
import { Pistons } from '../game/pistons.js';
import { JavaRandom } from '../util/jrandom.js';
import { decoratedPotNode263, potTileDecorations263, potTileKey263 } from './decorated-pot263.js';
import { potWobbleAt263, potWobbleStyleName263 } from '../lib/potDecorations263.js';
import { hangingSignMesh263, hangingSignTextNodeParams263, nativeMesherDrawsHangingSign263 } from './hanging-sign263.js';
import { bookshelfSpinesNode263 } from './chiseled-bookshelf263.js';
import {
  isHangingSign263, hangingSignWood263, bookshelfOccupiedMask263,
  hangingSignFromPlainNbt263, createHangingSignData263,
  HANGING_SIGN263, hangingSignTextAngle263, hangingSignTextColor263,
} from '../world/bookshelfSigns263.js';
const FLOWER_POT = {
  'minecraft:red_flower': ['rose', 'blue_orchid', 'allium', 'houstonia', 'red_tulip', 'orange_tulip', 'white_tulip', 'pink_tulip', 'oxeye_daisy'],
  'minecraft:yellow_flower': ['dandelion'],
  'minecraft:sapling': ['oak_sapling', 'spruce_sapling', 'birch_sapling', 'jungle_sapling', 'acacia_sapling', 'dark_oak_sapling'],
  'minecraft:red_mushroom': ['mushroom_red'], 'minecraft:brown_mushroom': ['mushroom_brown'], 'minecraft:deadbush': ['dead_bush'],
  'minecraft:tallgrass': ['dead_bush', 'fern', 'fern'], 'minecraft:cactus': ['cactus'],
};
const FLOWER_POT_IDS = { 38: 'minecraft:red_flower', 37: 'minecraft:yellow_flower', 6: 'minecraft:sapling', 40: 'minecraft:red_mushroom', 39: 'minecraft:brown_mushroom', 32: 'minecraft:deadbush', 31: 'minecraft:tallgrass', 81: 'minecraft:cactus' };

const key = (x, y, z) => x + ',' + y + ',' + z;

// TileEntityEndPortalRenderer (1.8) layers: new Random(31100), three nextFloat()s each; depth 16 - i (sky 65),
// brightness 1 / (depth + 1) (sky 0.1, grey), texture scale 1/16 (sky 1/8, first portal layer 1/2)
const END_PORTAL_LAYERS = (() => {
  const r = new JavaRandom(31100), f32 = Math.fround, out = [];
  for (let i = 0; i < 16; i++) {
    let depth = 16 - i, scale = 0.0625, f6 = f32(1 / (depth + 1));
    if (i === 0) { f6 = f32(0.1); depth = 65; scale = 0.125; }
    if (i === 1) scale = 0.5;
    let c = [f32(f32(r.nextFloat() * 0.5 + 0.1) * f6), f32(f32(r.nextFloat() * 0.5 + 0.4) * f6), f32(f32(r.nextFloat() * 0.5 + 0.5) * f6)];
    if (i === 0) c = [f6, f6, f6];
    out.push({ color: c, depth, scale, angle: (i * i * 4321 + i * 9) * 2 * D2R });
  }
  return out;
})();

export class TileEntityRenderer {
  constructor(game) {
    this.game = game;
    this.r = game.renderer;
    this.device = game.device;
    this.group = new Node();
    this.r.entityRoot.add(this.group);
    this.tiles = new Map(); // key -> { x,y,z, type, data, obj, ... }
    this.signs = new Map(); // key -> lines
    this.ticks = 0;
  }

  clear() {
    for (const t of this.tiles.values()) this._dispose(t);
    this.tiles.clear();
    this.signs.clear();
  }

  removeChunk(cx, cz) {
    for (const [k, t] of this.tiles) if ((t.x >> 4) === cx && (t.z >> 4) === cz) { this._dispose(t); this.tiles.delete(k); }
    for (const k of [...this.signs.keys()]) { const [x, , z] = k.split(',').map(Number); if ((x >> 4) === cx && (z >> 4) === cz) this.signs.delete(k); }
  }

  _dispose(t) {
    if (t.obj) { this.group.remove(t.obj); t.obj = null; }
    for (const m of t.ownMeshes || []) this.device.destroyMesh(m);
    t.ownMeshes = [];
    t.mats = null;
    t.bookshelfModel = null;
    destroyTextMeshes(this.device, t.textMeshes);
    t.textMeshes = null;
    if (t.texture) { this.device.destroyTexture(t.texture); t.texture = null; }
  }

  _get(x, y, z) { return this.tiles.get(key(x, y, z)); }

  // Tile block at a position: native 26.3 chunks can hold blocks that have no
  // legacy cell (decorated_pot row 1348 maps to a stone stand-in in
  // legacyCellFromState263), so the native state is checked first.
  _tileInfoAt(x, y, z, state) {
    const w = this.game && this.game.world;
    let st263 = 0;
    try { st263 = w && typeof w.getState263 === 'function' ? (w.getState263(x, y, z) | 0) : 0; } catch { st263 = 0; }
    let b263 = null;
    if (st263) { try { b263 = blockForState(st263); } catch { b263 = null; } }
    const nativeName = b263 ? b263.name : '';
    const b = blocks[state >> 4];
    const n = (nativeName === 'decorated_pot' || nativeName === 'chiseled_bookshelf') ? nativeName : (b ? b.name : '');
    if (nativeName === 'chiseled_bookshelf' || n === 'chiseled_bookshelf') {
      let props = { facing: 'north' };
      let st = st263 || state;
      if (!st && state) { try { st = blockState263FromCell(state) | 0; } catch { st = 0; } }
      if (st) { try { const d = describeState263(st); if (d && d.props) props = d.props; } catch { /* defaults */ } }
      return { type: 'chiseled_bookshelf', name: 'chiseled_bookshelf', state263: st263 || st, props };
    }
    const hangName = isHangingSign263(nativeName) ? nativeName : (isHangingSign263(n || '') ? n : '');
    if (hangName) {
      let props = {};
      let st = st263;
      if (!st && state) { try { st = blockState263FromCell(state) | 0; } catch { st = 0; } }
      if (st) { try { const d = describeState263(st); if (d && d.props) props = d.props; } catch { /* defaults */ } }
      return { type: 'hanging_sign', name: hangName, state263: st, props };
    }
    if (n === 'decorated_pot') {
      let props = { facing: 'north', waterlogged: 'false', cracked: 'false' };
      let st = st263;
      if (!st && state) { try { st = blockState263FromCell(state) | 0; } catch { st = 0; } }
      if (st) { try { const d = describeState263(st); if (d && d.props) props = d.props; } catch { /* defaults */ } }
      return { type: 'decorated_pot', name: n, state263: st, props };
    }
    let type = null;
    if (n === 'chest' || n === 'trapped_chest' || n === 'ender_chest') type = 'chest';
    else if (n === 'standing_sign' || n === 'wall_sign') type = 'sign';
    else if (n === 'skull') type = 'skull';
    else if (n === 'standing_banner' || n === 'wall_banner') type = 'banner';
    else if (n === 'enchanting_table') type = 'book';
    else if (n === 'beacon') type = 'beacon';
    else if (n === 'end_portal') type = 'endportal';
    else if (n === 'shulker_box') type = 'shulker';
    else if (n === 'conduit') type = 'conduit';
    return { type, name: n, state263: st263, props: null };
  }

  onBlockChanged(x, y, z, oldState, newState) {
    const k = key(x, y, z);
    const t = this.tiles.get(k);
    const info = this._tileInfoAt(x, y, z, newState);
    if (t) {
      let keepBookshelf = false;
      if (t.type === 'chiseled_bookshelf' && info.type === 'chiseled_bookshelf' && (newState >> 4) === (oldState >> 4)) {
        // Occupied-slot properties changed: keep the block entity items and
        // rebuild the per-item spine models instead of dropping the tile.
        t.state = newState;
        t.state263 = info.state263;
        t.props = info.props;
        t.name = info.name;
        this._rebuild(t);
        keepBookshelf = true;
      }
      const propsChanged = (info.type === 'decorated_pot' && t.props && info.props &&
        (info.props.facing !== t.props.facing || info.props.waterlogged !== t.props.waterlogged || info.props.cracked !== t.props.cracked)) ||
        ((info.type === 'chiseled_bookshelf' || info.type === 'hanging_sign') && (info.state263 !== t.state263 || info.name !== t.name));
      if (!keepBookshelf && ((newState >> 4) !== (oldState >> 4) || !info.type || info.type !== t.type || propsChanged)) {
        this._dispose(t); this.tiles.delete(k);
      }
    }
    if (info.type) this._ensure(x, y, z, newState);
    // Neighbouring chests may need re-pairing
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const n = this._get(x + dx, y, z + dz);
      if (n && n.type === 'chest') { this._dispose(n); this.tiles.delete(key(x + dx, y, z + dz)); this._ensure(x + dx, y, z + dz, this.game.world.getState(x + dx, y, z + dz)); }
    }
  }

  // Create tile visuals for blocks that need them (chests don't always get TE packets)
  _ensure(x, y, z, state) {
    const k = key(x, y, z);
    const existing = this.tiles.get(k);
    if (existing) return existing;
    const info = this._tileInfoAt(x, y, z, state);
    if (!info.type) return null;
    const t = { x, y, z, type: info.type, name: info.name, state, state263: info.state263, props: info.props, data: null, lid: 0, prevLid: 0, open: 0 };
    this.tiles.set(k, t);
    return t;
  }

  // Use the live model (including lid/cloth transforms) for the damage pass.
  breakingModel(pos,state) {
    let t=this._ensure(pos.x,pos.y,pos.z,state);
    if(!t||!['chest','sign','skull','banner','bed','shulker','conduit','decorated_pot','chiseled_bookshelf','hanging_sign'].includes(t.type))return null;
    if(!t.built)this._build(t);
    if(t.type==='chest'&&t.secondary){
      const current=this.game.world.getBlockDef(pos.x,pos.y,pos.z).id;
      for(const [dx,dz] of [[-1,0],[0,-1]]){
        if(this.game.world.getBlockDef(pos.x+dx,pos.y,pos.z+dz).id!==current)continue;
        const other=this._ensure(pos.x+dx,pos.y,pos.z+dz,this.game.world.getState(pos.x+dx,pos.y,pos.z+dz));
        if(other&&!other.built)this._build(other);
        if(other?.obj){t=other;break;}
      }
    }
    return {root:t.obj,type:t.type};
  }

  // Scan a newly loaded chunk for tile blocks
  scanChunk(c) {
    const native = !!c.sections263;
    for (let sy = 0; sy < 24; sy++) {
      const s = native ? c.sections263[sy] : c.sections && c.sections[sy];
      if (!s || (!native && s.nonAir === 0)) continue;
      for (let i = 0; i < 4096; i++) {
        let cell;
        if (native) {
          const st263 = s[i] | 0;
          if (!st263) continue;
          let nb = null;
          try { nb = blockForState(st263); } catch { nb = null; }
          if (nb && (nb.name === 'decorated_pot' || nb.name === 'chiseled_bookshelf' || isHangingSign263(nb.name))) {
            const x = c.x * 16 + (i & 15), y = sy * 16 - 64 + (i >> 8), z = c.z * 16 + ((i >> 4) & 15);
            this._ensure(x, y, z, legacyCellFromState263(st263));
            continue;
          }
          cell = legacyCellFromState263(st263);
        } else cell = s.blocks[i];
        if (!cell) continue;
        const id = cell >> 4;
        if (id === 54 || id === 146 || id === 130 || id === 63 || id === 68 || id === 144 || id === 176 || id === 177 || id === 116 || id === 138 || id === 119 || id === 219 || id === 278 || id === 512 || (id >= 555 && id <= 580)) {
          const x = c.x * 16 + (i & 15), y = sy * 16 - 64 + (i >> 8), z = c.z * 16 + ((i >> 4) & 15);
          this._ensure(x, y, z, cell);
        }
      }
    }
  }

  setSign(pos, lines, side = 'front') {
    const s = side === 'back' ? 'back' : 'front';
    const clean = Array.isArray(lines) ? lines.slice(0, 4).map((l) => String(l ?? '')) : ['', '', '', ''];
    while (clean.length < 4) clean.push('');
    const k = key(pos.x, pos.y, pos.z);
    if (s === 'front') this.signs.set(k, clean.slice());
    const t = this._ensure(pos.x, pos.y, pos.z, this.game.world.getState(pos.x, pos.y, pos.z));
    if (t) {
      if (t.type === 'hanging_sign') {
        if (!t.hangingData) t.hangingData = createHangingSignData263({ lines: this.signs.get(k) || [] });
        t.hangingData[s].lines = clean.slice();
        if (s === 'front') {
          t.lines = clean.slice();
          this.signs.set(k, clean.slice());
        }
      } else {
        t.lines = clean.slice();
        this.signs.set(k, clean.slice());
      }
      this._rebuild(t);
    }
  }

  setTileEntity(pos, action, data) {
    const w = this.game.world;
    const st = w.getState(pos.x, pos.y, pos.z);
    if (!data) return;
    // 26.3 chiseled bookshelf block entity items (real Items list).
    if (action === 9) {
      const t = this._ensure(pos.x, pos.y, pos.z, st);
      if (t && t.type === 'chiseled_bookshelf') {
        t.data = data;
        t.bookshelfItems = Array.isArray(data.Items) ? data.Items : (Array.isArray(data.items) ? data.items : null);
        this._rebuild(t);
      }
      return;
    }
    // Flower pot contents -> mesher property override
    if ((st >> 4) === 140 || action === 5) {
      let item = data.Item;
      if (typeof item === 'number') item = FLOWER_POT_IDS[item];
      const list = item ? FLOWER_POT[item] : null;
      const contents = list ? list[data.Data || 0] || list[0] : 'empty';
      this.game.tileProps.set(pos.x + ',' + pos.y + ',' + pos.z, { contents });
      this.game.world.emit('sectionDirty', pos.x >> 4, (pos.y + 64) >> 4, pos.z >> 4);
      return;
    }
    const t = this._ensure(pos.x, pos.y, pos.z, st);
    if (!t) return;
    t.data = data;
    if (t.type === 'chiseled_bookshelf') {
      if (Array.isArray(data.Items) || Array.isArray(data.items)) t.bookshelfItems = data.Items || data.items;
      this._rebuild(t);
      return;
    }
    if (t.type === 'decorated_pot') {
      // Block entity faces changed: rebuild the pot mesh with the new sides.
      t.built = false;
      this._rebuild(t);
      return;
    }
    if (t.type === 'hanging_sign' && (data.front_text || data.back_text || data.front || data.back || data.is_waxed !== undefined)) {
      // Real 26.3 hanging sign block entity text (front/back, colour, glow).
      t.hangingData = hangingSignFromPlainNbt263(data);
      t.lines = t.hangingData.front.lines;
      this.signs.set(key(pos.x, pos.y, pos.z), t.hangingData.front.lines.slice());
      t.built = false;
      this._rebuild(t);
      return;
    }
    if (t.type === 'sign' && data.Text1 !== undefined) {
      // Signs can also arrive as tile entity NBT
    }
    this._rebuild(t);
  }

  onBlockAction(p) {
    const loc = p.location;
    // 26.3 decorated pot block event 1: data 0 = POSITIVE (7 ticks),
    // 1 = NEGATIVE (10 ticks). The tile's renderer animates the wobble.
    const pt = this.tiles.get(key(loc.x, loc.y, loc.z));
    if ((pt && pt.type === 'decorated_pot') || p.byte1 === 1) {
      let t = pt;
      if (!t) { try { t = this._ensure(loc.x, loc.y, loc.z, this.game.world.getState(loc.x, loc.y, loc.z)); } catch {} }
      if (t && t.type === 'decorated_pot' && p.byte1 === 1) {
        const style = potWobbleStyleName263(p.byte2 & 1);
        if (style) {
          t.lastWobbleStyle = style;
          t.wobbleStartedAtTick = this.ticks;
          return;
        }
      }
    }
    const b = blocks[p.blockId];
    if (!b) return;
    if (b.name === 'chest' || b.name === 'trapped_chest' || b.name === 'ender_chest') {
      const t = this._ensure(p.location.x, p.location.y, p.location.z, this.game.world.getState(p.location.x, p.location.y, p.location.z));
      if (t && p.byte1 === 1) t.open = p.byte2;
    }
  }

  // Build the 1.8 sign board sheet outside a draw. Creating and uploading a
  // GPU texture from inside a frame left it black on screen, so it is made on
  // a tick and every sign is rebuilt when the sheet is (re)made (a resource
  // reload clears all textures, so the old one would be dead).
  _ensureSignTexture() {
    const assets = this.game.assets;
    if (!assets || !assets.device) return false;
    if (this._signTex && this._signTexVersion === assets.version) return false;
    this._signTexVersion = assets.version;
    const sheet = signTexture();
    this._signTex = assets.makeTexture('entity/sign.png#generated' + assets.version, sheet.width, sheet.height, sheet.data);
    return true;
  }

  tick() {
    this.ticks++;
    const g = this.game;
    if (this._ensureSignTexture()) for (const t of this.tiles.values()) if (t.type === 'sign') this._rebuild(t);
    const beaconUpdate = (Number(g.world.worldAge) || this.ticks) % 80 === 0;
    for (const t of this.tiles.values()) {
      if (t.type === 'beacon' && beaconUpdate) this._updateBeacon(t);
      if (t.type === 'chest') {
        t.prevLid = t.lid;
        if ((t.open === 0 && t.lid > 0) || (t.open > 0 && t.lid < 1)) {
          const before = t.lid;
          t.lid = Math.max(0, Math.min(1, t.lid + (t.open > 0 ? 0.1 : -0.1)));
          void before; // chest open/close sounds come from the server's TileEntityChest
        }
      } else if (t.type === 'book') {
        // TileEntityEnchantmentTable.update
        const p = g.player;
        const dx = p.x - (t.x + 0.5), dz = p.z - (t.z + 0.5), dy = p.y - (t.y + 0.5);
        t.prevPageFlip = t.pageFlip || 0; t.prevBookSpread = t.bookSpread || 0; t.prevRot = t.bookRotation || 0;
        if (dx * dx + dy * dy + dz * dz < 9) {
          t.tRot = Math.atan2(dz, dx);
          t.bookSpread = (t.bookSpread || 0) + 0.1;
          if (Math.random() < 1 / 40) { const f = t.flipT || 0; do { t.flipT = f + Math.floor(Math.random() * 4) - Math.floor(Math.random() * 4); } while (f === t.flipT); }
        } else {
          t.tRot = (t.tRot || 0) + 0.02;
          t.bookSpread = (t.bookSpread || 0) - 0.1;
        }
        let rot = t.bookRotation || 0;
        while (rot >= Math.PI) rot -= Math.PI * 2; while (rot < -Math.PI) rot += Math.PI * 2;
        let tr = t.tRot;
        while (tr >= Math.PI) tr -= Math.PI * 2; while (tr < -Math.PI) tr += Math.PI * 2;
        let d = tr - rot;
        while (d >= Math.PI) d -= Math.PI * 2; while (d < -Math.PI) d += Math.PI * 2;
        t.bookRotation = rot + d * 0.4;
        t.bookSpread = Math.max(0, Math.min(1, t.bookSpread));
        let f1 = ((t.flipT || 0) - (t.pageFlip || 0)) * 0.4;
        f1 = Math.max(-0.2, Math.min(0.2, f1));
        t.flipA = (t.flipA || 0) + (f1 - (t.flipA || 0)) * 0.9;
        t.pageFlip = (t.pageFlip || 0) + t.flipA;
      } else if (t.type === 'conduit') {
        // B4d2: shell spins fast when active, drifts when idle; an active
        // conduit sheds bubble particles into the surrounding water
        const active = (g.world.getState(t.x, t.y, t.z) & 15) !== 0;
        t.spin = (t.spin || 0) + (active ? 0.12 : 0.01);
        t.windSpin = (t.windSpin || 0) - (active ? 0.3 : 0);
        if (active && Math.random() < 0.15) {
          g.particles.bubble(t.x + 0.2 + Math.random() * 0.6, t.y + 0.2 + Math.random() * 0.6, t.z + 0.2 + Math.random() * 0.6, 0, 0.05, 0);
        }
      }
    }
  }

  // TileEntityBeacon.updateSegmentColors: beam colour segments from stained glass above, blocked by opaque
  // blocks (bedrock excepted); levels from the pyramid of iron/gold/emerald/diamond blocks below
  _updateBeacon(t) {
    const w = this.game.world;
    const { x, y, z } = t;
    t.beamSegments = [];
    t.beamComplete = true;
    let seg = { color: [1, 1, 1], height: 1 };
    t.beamSegments.push(seg);
    let first = true;
    for (let yy = y + 1; yy < 320; yy++) {
      const st = w.getState(x, yy, z), b = blocks[st >> 4];
      let c;
      if (b && (b.name === 'stained_glass' || b.name === 'stained_glass_pane')) c = DYE_RGB[st & 15];
      else {
        if (b && b.id !== 0 && (b.filterLight >= 15) && b.name !== 'bedrock') { t.beamComplete = false; t.beamSegments = []; break; }
        seg.height++;
        continue;
      }
      if (!first) c = [(seg.color[0] + c[0]) / 2, (seg.color[1] + c[1]) / 2, (seg.color[2] + c[2]) / 2].map(Math.fround);
      if (c[0] === seg.color[0] && c[1] === seg.color[1] && c[2] === seg.color[2]) seg.height++;
      else { seg = { color: c, height: 1 }; t.beamSegments.push(seg); }
      first = false;
    }
    t.levels = 0;
    if (t.beamComplete) {
      const ok = new Set(['emerald_block', 'gold_block', 'diamond_block', 'iron_block']);
      for (let l = 1; l <= 4; t.levels = l++) {
        const yy = y - l;
        if (yy < -64) break;
        let full = true;
        for (let xx = x - l; xx <= x + l && full; xx++) for (let zz = z - l; zz <= z + l; zz++) {
          const b = blocks[w.getState(xx, yy, zz) >> 4];
          if (!b || !ok.has(b.name)) { full = false; break; }
        }
        if (!full) break;
      }
      if (t.levels === 0) t.beamComplete = false;
    }
  }

  // TileEntityBeacon.shouldBeamRender: brightness ramps up 0.025 per frame, drops while ticks are skipped
  _beamBrightness(t) {
    if (!t.beamComplete) return 0;
    const now = Number(this.game.world.worldAge) || this.ticks;
    const i = now - (t.beamCounter === undefined ? now : t.beamCounter);
    t.beamCounter = now;
    let f = t.beamFade || 0;
    if (i > 1) f = Math.max(0, f - i / 40);
    f = Math.min(1, f + 0.025);
    t.beamFade = f;
    return f;
  }

  // Fill the core / glow meshes (positions relative to the block's corner)
  _buildBeam(t, partial) {
    const f = this._beamBrightness(t);
    const segs = f > 0 ? t.beamSegments || [] : [];
    const core = [], glow = [];
    const d0 = (Number(this.game.world.worldAge) || this.ticks) + partial;
    const frac = (v) => v - Math.floor(v);
    const d1 = frac(-d0 * 0.2 - Math.floor(-d0 * 0.1));
    const rot = d0 * 0.025 * -1.5;
    const P = (a) => [0.5 + Math.cos(rot + a) * 0.2, 0.5 + Math.sin(rot + a) * 0.2];
    const [p4, p6, p8, p10] = [P(2.356194490192345), P(Math.PI / 4), P(3.9269908169872414), P(5.497787143782138)];
    let j = 0;
    const v = (out, px, py, pz, u, vv, c, a) => out.push(px, py, pz, u, vv, c[0], c[1], c[2], a);
    for (const seg of segs) {
      const k = j + seg.height, c = seg.color;
      const v0 = -1 + d1, v1 = seg.height * f * (0.5 / 0.2) + v0;
      for (const [A, B] of [[p4, p6], [p10, p8], [p6, p10], [p8, p4]]) {
        v(core, A[0], k, A[1], 1, v1, c, 1); v(core, A[0], j, A[1], 1, v0, c, 1);
        v(core, B[0], j, B[1], 0, v0, c, 1); v(core, B[0], k, B[1], 0, v1, c, 1);
      }
      const g0 = -1 + d1, g1 = seg.height * f + g0;
      const q2 = [0.2, 0.2], q4 = [0.8, 0.2], q6 = [0.2, 0.8], q8 = [0.8, 0.8];
      for (const [A, B] of [[q2, q4], [q8, q6], [q4, q8], [q6, q2]]) {
        v(glow, A[0], k, A[1], 1, g1, c, 0.125); v(glow, A[0], j, A[1], 1, g0, c, 0.125);
        v(glow, B[0], j, B[1], 0, g0, c, 0.125); v(glow, B[0], k, B[1], 0, g1, c, 0.125);
      }
      j = k;
    }
    const empty = new Float32Array(0);
    this.device.updateMesh(t.beamCore, core.length ? new Float32Array(core) : empty, { quads: true });
    this.device.updateMesh(t.beamGlow, glow.length ? new Float32Array(glow) : empty, { quads: true });
  }

  _rebuild(t) {
    this._dispose(t);
    t.built = false;
  }

  _build(t) {
    t.built = true;
    const g = this.game;
    const w = g.world;
    const st = w.getState(t.x, t.y, t.z);
    if ((st >> 4) !== (t.state >> 4)) t.state = st;
    const meta = st & 15;
    const obj = new Node();
    obj.position.set(t.x, t.y, t.z);
    t.ownMeshes = [];
    let mat;
    switch (t.type) {
      case 'chest': {
        const id = st >> 4;
        const isEnder = id === 130;
        const same = (x, z) => (w.getState(x, t.y, z) >> 4) === id && !isEnder;
        t.secondary = same(t.x - 1, t.z) || same(t.x, t.z - 1);
        if (t.secondary) { t.obj = null; return; }
        const xPos = same(t.x + 1, t.z), zPos = same(t.x, t.z + 1);
        const large = xPos || zPos;
        const texName = isEnder ? 'entity/chest/ender.png' : id === 146 ? (large ? 'entity/chest/trapped_double.png' : 'entity/chest/trapped.png') : (large ? 'entity/chest/normal_double.png' : 'entity/chest/normal.png');
        mat = entityMaterial(texName, { alphaTest: 0.1 });
        // ModelChest / ModelLargeChest
        const { lid, below, knob } = blockModel(large ? 'largeChest' : 'chest', ['lid', 'below', 'knob']);
        const model = new Node();
        for (const p of [lid, knob, below]) { model.add(p.build()); p.setMaterial(mat); }
        model.scale.set(1 / 16, 1 / 16, 1 / 16);
        // translate(x, y+1, z+1); scale(1,-1,-1); translate(.5,.5,.5); rotate; translate(-.5,-.5,-.5)
        const a = new Node(); a.position.set(0, 1, 1); a.scale.set(1, -1, -1);
        const b2 = new Node(); b2.position.set(0.5, 0.5, 0.5);
        const facing = meta;
        const rot = facing === 2 ? 180 : facing === 3 ? 0 : facing === 4 ? 90 : facing === 5 ? -90 : 0;
        const c = new Node();
        if (facing === 2 && xPos) c.position.x = 1;
        if (facing === 5 && zPos) c.position.z = -1;
        c.rotation.y = rot * D2R;
        const d = new Node(); d.position.set(-0.5, -0.5, -0.5);
        d.add(model); c.add(d); b2.add(c); a.add(b2); obj.add(a);
        t.lidParts = [lid, knob];
        break;
      }
      case 'sign': {
        // 26.3 packs have no textures/entity/sign.png (the sign is a block
        // model now). Without the board texture the sign drew only its text,
        // so the 1.8 board sheet is made on a tick and used here.
        if (!this._signTex) this._ensureSignTexture();
        mat = entityMaterial(this._signTex || g.assets.texture('blocks/oak_planks'), { alphaTest: 0.1 });
        const { board, stick } = blockModel('sign', ['board', 'stick']); // ModelSign
        const standing = (st >> 4) === 63;
        const f = 0.6666667;
        const outer = new Node();
        outer.position.set(0.5, 0.75 * f, 0.5);
        if (standing) outer.rotation.y = -(meta * 360 / 16) * D2R;
        else outer.rotation.y = -(meta === 2 ? 180 : meta === 4 ? 90 : meta === 5 ? -90 : 0) * D2R;
        const inner = new Node();
        if (!standing) inner.position.set(0, -0.3125, -0.4375);
        const sc = new Node(); sc.scale.set(f, -f, -f);
        const model = new Node(); model.scale.set(1 / 16, 1 / 16, 1 / 16);
        model.add(board.build()); board.setMaterial(mat);
        if (standing) { model.add(stick.build()); stick.setMaterial(mat); }
        sc.add(model);
        // TileEntitySignRenderer: text in the rotated frame: translate(0, 0.5f, 0.07f), scale(f3, -f3, f3), f3 = 0.015625 * f
        const lines = t.lines || this.signs.get(key(t.x, t.y, t.z)) || ['', '', '', ''];
        if (lines.some((l) => l)) {
          const font = g.gui.font;
          const items=signTextItems(font,lines,{color:0x000000});
          t.textMeshes = buildTextMeshes(this.device, font, items);
          const tn = new Node();
          const f3 = Math.fround(.015625*Math.fround(f));
          tn.position.set(0,Math.fround(.5*Math.fround(f)),Math.fround(Math.fround(.07)*Math.fround(f)));
          tn.scale.set(f3, -f3, f3);
          t.signTextParams = [];
          for (const m of t.textMeshes) {
            const params = colorParams(1, 1, 1, 1, 0.05, 1);
            t.signTextParams.push(params);
            tn.addDrawable(m.mesh, material('color', m.tex || g.gui.white, params, { blend: 'none' }));
          }
          inner.add(tn);
        }
        inner.add(sc); outer.add(inner); obj.add(outer);
        break;
      }
      case 'skull': {
        const type = t.data && t.data.SkullType !== undefined ? t.data.SkullType : 0;
        const rotN = t.data && t.data.Rot !== undefined ? t.data.Rot : 0;
        const tex = ['entity/skeleton/skeleton.png', 'entity/skeleton/wither_skeleton.png', 'entity/zombie/zombie.png', 'entity/steve.png', 'entity/creeper/creeper.png', 'entity/enderdragon/dragon.png'][type] || 'entity/skeleton/skeleton.png';
        mat = entityMaterial(type===3&&t.data?.SkullOwner?this.game.entityRenderer.skullTexture(t.data.SkullOwner):tex, { alphaTest: 0.1 });
        const model = skullModel(type, mat);
        const outer = new Node();
        if (meta === 1) { outer.position.set(0.5, 0, 0.5); outer.rotation.y = -(rotN * 360 / 16) * D2R; }
        else {
          const pos = { 2: [0.5, 0.25, 0.74, 0], 3: [0.5, 0.25, 0.26, 180], 4: [0.74, 0.25, 0.5, 270], 5: [0.26, 0.25, 0.5, 90] }[meta] || [0.5, 0.25, 0.5, 0];
          outer.position.set(pos[0], pos[1], pos[2]);
          outer.rotation.y = -pos[3] * D2R;
        }
        outer.add(model);
        obj.add(outer);
        break;
      }
      case 'banner': {
        const tex = this._bannerTexture(t);
        if (!tex) { t.built = false; return; }
        mat = entityMaterial(tex, { alphaTest: 0.1 });
        const b = buildBanner(mat, (st >> 4) === 176, meta);
        t.bannerSwing = b.swing;
        obj.add(b.node);
        break;
      }
      case 'book': {
        mat = entityMaterial('entity/enchanting_table_book.png', { alphaTest: 0.1, cull: true }); // enableCull: the zero-thickness pages show one side
        // ModelBook
        const parts = blockModel('book', ['coverRight', 'coverLeft', 'pagesRight', 'pagesLeft', 'flipRight', 'flipLeft', 'spine']);
        const model = new Node(); model.scale.set(1 / 16, 1 / 16, 1 / 16);
        for (const p of Object.values(parts)) { model.add(p.build()); p.setMaterial(mat); }
        t.bookParts = parts;
        const outer = new Node(); outer.position.set(0.5, 0.75, 0.5);
        const rotG = new Node();
        const tilt = new Node(); tilt.rotation.z = 80 * D2R;
        tilt.add(model); rotG.add(tilt); outer.add(rotG);
        t.bookOuter = outer; t.bookRot = rotG;
        obj.add(outer);
        break;
      }
      case 'beacon': {
        // TileEntityBeaconRenderer: rebuilt every frame from the client-side beam segments
        const tex = () => this.game.assets.texture('entity/beacon_beam.png', { wrap: 'repeat' });
        t.beamCore = this.device.createMesh(FORMAT.color, new Float32Array(0), { quads: true, dynamic: true });
        t.beamGlow = this.device.createMesh(FORMAT.color, new Float32Array(0), { quads: true, dynamic: true });
        t.ownMeshes.push(t.beamCore, t.beamGlow);
        const node = new Node();
        // core: no blending, alpha test 0.1, depth write; glow: alpha blend, no depth write. Neither uses fog.
        node.addDrawable(t.beamCore, material('color', tex, colorParams(1, 1, 1, 1, 0.1, 0), { blend: 'none', cull: false }), { order: 3 });
        node.addDrawable(t.beamGlow, material('color', tex, colorParams(1, 1, 1, 1, 0, 0), { blend: 'alpha', depthWrite: false, cull: false }), { order: 4 });
        t.beamNode = node;
        obj.add(node);
        break;
      }
      case 'endportal': {
        // TileEntityEndPortalRenderer (1.8): the top face at 0.75, 16 layers (the end sky blended, then end_portal.png
        // added), each a plane further below seen through the surface
        const v = [];
        for (const [x, z] of [[0, 0], [0, 1], [1, 1], [1, 0]]) v.push(x, 0.75, z, 0, 0, 1, 1, 1, 1);
        const mesh = this.device.createMesh(FORMAT.color, new Float32Array(v), { quads: true });
        t.ownMeshes.push(mesh);
        const A = this.game.assets;
        t.portalLayers = END_PORTAL_LAYERS.map((L, i) => {
          const params = new Float32Array(16);
          params.set(L.color, 0); params[3] = i;
          params[4] = L.scale; params[5] = L.angle; params[7] = L.depth;
          params[12] = t.x; params[13] = t.z; params[11] = t.y + 0.75;
          const tex = i === 0 ? () => A.texture('environment/end_sky.png') : () => A.texture('entity/end_portal.png');
          obj.addDrawable(mesh, material('endportal', tex, params, { blend: i === 0 ? 'alpha' : 'add', depthWrite: true }));
          return params;
        });
        break;
      }
      case 'shulker': {
        // Closed shulker box (lid animation deferred): base + lid shells
        // assembled to a full cube, ModelShulker UVs on the entity texture
        const sb = shulkerBoxNode(shulkerColor(meta));
        mat = sb.mat; obj.add(sb.node);
        break;
      }
      case 'conduit': {
        // B4d2: nested shell; spin/eye/wind driven per-frame in render()
        // from the live active bit (tiles cache state, so read it fresh)
        const cs = conduitShellNode();
        t.conduit = cs;
        for (const m of cs.meshes) t.ownMeshes.push(m);
        mat = cs.mat; obj.add(cs.node);
        break;
      }
      case 'decorated_pot': {
        // 26.3 DecoratedPotRenderer: real body model (decorated_pot_base) plus
        // the four 14x16 side quads textured with each side's pottery pattern
        // texture (or decorated_pot_side for brick). The native state carries
        // facing/waterlogged; the block entity data carries the four faces.
        const info = this._tileInfoAt(t.x, t.y, t.z, st);
        if (info.props) t.props = info.props;
        const dec = potTileDecorations263(t.data, null);
        const facing = (t.props && t.props.facing) || 'north';
        const built = decoratedPotNode263({ decorations: dec, facing });
        t.ownMeshes = built.meshes;
        t.mats = built.materials;
        t.potKey = potTileKey263({ decorations: dec, facing });
        mat = built.materials[0];
        // Wobble pivot (0.5, 0, 0.5) in block-local space: holder rotates,
        // the inner node offsets the geometry back to its block-local origin.
        const holder = new Node();
        holder.position.set(0.5, 0, 0.5);
        holder.rotation.order = 'XZY';
        const inner = new Node();
        inner.position.set(-0.5, 0, -0.5);
        inner.add(built.node);
        holder.add(inner);
        obj.add(holder);
        t.potWobble = holder;
        t.potWobbleInner = inner;
        break;
      }
      case 'chiseled_bookshelf': {
        // Real 26.3 chiseled bookshelf: the mesher draws the body and the
        // real empty/occupied slot textures. Stored books render in front of
        // the six real slot rectangles with per-item 3D spine models and
        // per-item atlas spine textures (book, enchanted_book, written_book,
        // writable_book, knowledge_book) from the block entity `Items` list.
        // The occupied state mask is the fallback when item data is absent.
        const info = this._tileInfoAt(t.x, t.y, t.z, st);
        if (info.props) t.props = info.props;
        const mask = bookshelfOccupiedMask263(t.props || {});
        const facing = (t.props && t.props.facing) || 'north';
        const atlas = g.assets && g.assets.atlas;
        const built = mask && atlas && typeof atlas.uv === 'function'
          ? bookshelfSpinesNode263({
              items: t.bookshelfItems || t.data || null,
              mask,
              facing,
              atlas,
              atlasTexture: () => g.assets.atlasTexture,
            })
          : null;
        if (built) {
          obj.add(built.node);
          for (const m of built.meshes) t.ownMeshes.push(m);
          t.mats = built.materials;
          mat = built.materials[0];
          t.bookshelfModel = {
            variants: built.variants.slice(), slots: built.slots.slice(),
            textures: built.textures.slice(), models: built.models.slice(), facing,
          };
          break;
        }
        // Assetless fallback (synthetic tests with no atlas): draw the
        // occupied slots as coloured spine quads.
        const palette = [[0.54, 0.23, 0.18], [0.23, 0.37, 0.54], [0.31, 0.48, 0.23], [0.54, 0.48, 0.18], [0.42, 0.23, 0.48], [0.23, 0.48, 0.48]];
        const v = [];
        for (let i = 0; i < 6; i++) {
          if (!(mask & (1 << i))) continue;
          const col = i % 3, row = i < 3 ? 0 : 1;
          const x0 = 0.08 + col * 0.28, x1 = x0 + 0.20;
          const y0 = row === 0 ? 0.56 : 0.10, y1 = y0 + 0.33;
          const z = -0.02;
          const c = palette[i];
          const quad = [
            [x0, y1, z], [x0, y0, z], [x1, y0, z], [x1, y1, z],
          ];
          for (const [px, py, pz] of quad) v.push(px, py, pz, 0, 0, c[0], c[1], c[2], 1);
        }
        if (v.length) {
          const mesh = this.device.createMesh(FORMAT.color, new Float32Array(v), { quads: true });
          t.ownMeshes.push(mesh);
          const holder = new Node(); holder.position.set(0.5, 0.5, 0.5);
          const inner = new Node(); inner.position.set(-0.5, -0.5, -0.5);
          inner.rotation.y = (facing === 'south' ? 180 : facing === 'east' ? -90 : facing === 'west' ? 90 : 0) * D2R;
          inner.addDrawable(mesh, material('color', g.gui.white, colorParams(1, 1, 1, 1, 0, 0), { blend: 'none' }));
          holder.add(inner); obj.add(holder);
        }
        break;
      }
      case 'hanging_sign': {
        // Real 26.3 hanging sign: bake the blockstate's own block model (board,
        // wall bracket, ceiling chain(s)) with its real texture, then draw
        // front/back text with HangingSignRenderer's 26.3 transforms.
        const info = this._tileInfoAt(t.x, t.y, t.z, st);
        if (info.props) t.props = info.props;
        const name = String(info.name || t.name || '').replace(/^minecraft:/, '');
        const props = t.props || {};
        t.hangModel = null;
        // Native 26.3 sections already bake the blockstate's own model into
        // the chunk mesh. Draw only the text then; keep the tile-renderer model
        // for legacy/mixed slices and assetless test worlds (the fallback).
        const nativeDrawsModel = nativeMesherDrawsHangingSign263(g.world, t.x, t.y, t.z);
        t.hangNativeMesh = nativeDrawsModel;
        if (!nativeDrawsModel) {
          const model = this._hangingSignMesh(name, props);
          if (model) {
            mat = entityMaterial(() => g.assets.atlasTexture, { alphaTest: 0.1, noLighting: true });
            obj.add(new Node().addDrawable(model.mesh, mat));
            t.hangModel = { name, props: { ...props }, model: model.model, y: model.y, quads: model.quads, texture: model.texture };
          }
        }
        const mapLines = this.signs.get(key(t.x, t.y, t.z));
        const data = t.hangingData || createHangingSignData263({ lines: t.lines || mapLines || [] });
        if (mapLines && mapLines.some((l) => l) && !data.front.lines.some((l) => l)) {
          data.front.lines = mapLines.slice(0, 4).map((l) => String(l ?? ''));
          while (data.front.lines.length < 4) data.front.lines.push('');
        }
        t.hangingData = data;
        const angle = hangingSignTextAngle263(name, props);
        const font = g.gui.font;
        const rootP = hangingSignTextNodeParams263(angle, false, HANGING_SIGN263).root;
        const textRoot = new Node();
        textRoot.position.set(rootP.position[0], rootP.position[1], rootP.position[2]);
        textRoot.rotation.y = rootP.rotationY;
        t.hangTextNodes = { root: textRoot, front: null, back: null, angle, width: HANGING_SIGN263.maxLineWidth, height: HANGING_SIGN263.lineHeight };
        const addText = (side, back) => {
          const lines = side.lines || ['', '', '', ''];
          if (!lines.some((l) => l)) return;
          const style = { color: hangingSignTextColor263(side), glow: !!side.glowing };
          const items = signTextItems(font, lines, style, HANGING_SIGN263.maxLineWidth, HANGING_SIGN263.lineHeight);
          if (!items.length) return;
          if (!t.textMeshes) t.textMeshes = [];
          const meshes = buildTextMeshes(this.device, font, items);
          t.textMeshes.push(...meshes);
          const p = hangingSignTextNodeParams263(angle, back, HANGING_SIGN263).side;
          const tn = new Node();
          tn.position.set(p.position[0], p.position[1], p.position[2]);
          tn.rotation.y = p.rotationY;
          tn.scale.set(p.scale[0], p.scale[1], p.scale[2]);
          t.signTextParams = t.signTextParams || [];
          for (const m of meshes) {
            const params = colorParams(1, 1, 1, 1, 0.05, 1);
            t.signTextParams.push(params);
            tn.addDrawable(m.mesh, material('color', m.tex || g.gui.white, params, { blend: 'none' }));
          }
          textRoot.add(tn);
          if (back) t.hangTextNodes.back = tn; else t.hangTextNodes.front = tn;
        };
        addText(data.front, false);
        addText(data.back, true);
        obj.add(textRoot);
        break;
      }
      default: break;
    }
    if (mat) t.mat = mat;
    t.obj = obj;
    this.group.add(obj);
  }

  // Composite banner texture (base + tinted pattern masks), or null while the images load
  _bannerTexture(t) {
    const data = t.data || {};
    const img = composeBanner(this.game.assets, bannerLayers(data.Base !== undefined ? data.Base : 0, data.Patterns));
    if (!img) return null;
    t.texture = this.device.createTexture({ width: img.width, height: img.height, data: img.data });
    return t.texture;
  }

  // TileEntityPistonRenderer: moving blocks drawn at their offset (block model, terrain face shading, world light)
  _renderMoving(partial) {
    const g = this.game;
    const moving = g.pistons ? g.pistons.moving : new Map();
    this.movingObjs ||= new Map();
    for (const [k, o] of this.movingObjs) if (!moving.has(k) || moving.get(k) !== o.t) { this.group.remove(o.node); this.movingObjs.delete(k); }
    for (const [k, t] of moving) {
      let o = this.movingObjs.get(k);
      if (!o) {
        const mat = entityMaterial(() => g.assets.atlasTexture, { alphaTest: 0.1, noLighting: true });
        o = { t, node: new Node(), mat, key: null };
        this.group.add(o.node);
        this.movingObjs.set(k, o);
      }
      const f = Pistons.progress(t, partial);
      if (f >= 1 || (t.state >> 4) === 0) { o.node.visible = false; continue; }
      o.node.visible = true;
      // the parts: [state, props override, moves]
      const parts = [];
      const n = blocks[t.state >> 4] ? blocks[t.state >> 4].name : '';
      if (n === 'piston_head' && f <= 0.25) parts.push([t.state, { short: true }, true]);
      else if (t.head && !t.extending) {
        // retracting base: the head slides in (short from half way), the base stays put, drawn extended
        const sticky = n === 'sticky_piston';
        parts.push([(blocksByName.piston_head.id << 4) | t.facing | (sticky ? 8 : 0), { short: f >= 0.5 }, true]);
        parts.push([t.state | 8, null, false]);
      } else parts.push([t.state, null, true]);
      const mk = parts.map((p) => p[0] + ':' + JSON.stringify(p[1])).join('|');
      if (o.key !== mk) {
        for (const c of [...o.node.children]) o.node.remove(c);
        for (const [st, props, moves] of parts) {
          const mesh = this._stateMesh(st, props);
          if (!mesh) continue;
          const c = new Node().addDrawable(mesh, o.mat);
          c.moves = moves;
          o.node.add(c);
        }
        o.key = mk;
      }
      const d = Pistons.offset(t, partial);
      for (const c of o.node.children) c.position.set(t.x + 0.5 + (c.moves ? d[0] : 0), t.y + 0.5 + (c.moves ? d[1] : 0), t.z + 0.5 + (c.moves ? d[2] : 0));
      const w = g.world;
      o.mat.params.setLight(w.getSkyLight(t.x, t.y, t.z), w.getBlockLight(t.x, t.y, t.z));
    }
  }

  // Real 26.3 hanging-sign block model (board + chain(s)) baked through the
  // 26.3 blockstate JSON. Cached per block name and property map.
  _hangingSignMesh(name, props) {
    this.hangModels ||= new Map();
    const k = name + '|' + JSON.stringify(props || {});
    if (this.hangModels.has(k)) return this.hangModels.get(k);
    let res = null;
    try { res = hangingSignMesh263(this.game.assets && this.game.assets.modelStore, name, props || {}); } catch { res = null; }
    this.hangModels.set(k, res);
    return res;
  }

  // Block model mesh with the terrain's per-face shading baked in (cached per state and property override)
  _stateMesh(st, props) {
    this.stateMeshes ||= new Map();
    const k = st + ':' + JSON.stringify(props);
    if (this.stateMeshes.has(k)) return this.stateMeshes.get(k);
    const g = this.game;
    let mesh = null;
    const rs = resolveState(st, () => 0, 0, 0, 0);
    const bm = rs && g.assets.modelStore.bakeVariant(rs.file, props ? { ...rs.props, ...props } : rs.props, props ? null : rs.variant, 0);
    if (bm && bm.quads.length) {
      const SHADE = [0.5, 1, 0.8, 0.8, 0.6, 0.6], N = [[0, -1, 0], [0, 1, 0], [0, 0, -1], [0, 0, 1], [-1, 0, 0], [1, 0, 0]];
      const tint = g.itemRenderer._defaultTint(rs.file);
      const pos = [], uv = [], nor = [], col = [];
      for (const q of bm.quads) {
        const sh = q.shade === false ? 1 : SHADE[q.dir];
        const c = q.tint >= 0 ? [((tint >> 16) & 255) / 255, ((tint >> 8) & 255) / 255, (tint & 255) / 255] : [1, 1, 1];
        for (let i = 0; i < 4; i++) {
          pos.push(q.pos[i * 3] - 0.5, q.pos[i * 3 + 1] - 0.5, q.pos[i * 3 + 2] - 0.5);
          uv.push(q.uv[i * 2], q.uv[i * 2 + 1]);
          nor.push(...N[q.dir]);
          col.push(c[0] * sh, c[1] * sh, c[2] * sh);
        }
      }
      mesh = entityMesh(pos, uv, nor, col, { quads: true });
    }
    this.stateMeshes.set(k, mesh);
    return mesh;
  }

  render(partial) {
    const g = this.game;
    this._renderMoving(partial);
    const camPos = g.renderer.camPos;
    const maxD = (g.settings.renderDistance * 16) ** 2;
    for (const t of this.tiles.values()) {
      const dx = t.x - camPos[0], dz = t.z - camPos[2];
      if (dx * dx + dz * dz > Math.min(maxD, 64 * 64) && t.type !== 'beacon') { if (t.obj) t.obj.visible = false; continue; }
      // Block entity culling: frustum + occlusion (beacon beams reach the sky, so only frustum-test their column)
      const top = t.type === 'beacon' ? 256 : t.y + 1.5;
      const seen = t.type === 'beacon' ? aabbInFrustum(g.renderer.frustum, t.x, t.y, t.z, t.x + 1, top, t.z + 1) : g.renderer.boxVisible(t.x - 0.25, t.y, t.z - 0.25, t.x + 1.25, top, t.z + 1.25);
      if (!seen) { if (t.obj) t.obj.visible = false; continue; }
      if (!t.built) this._build(t);
      if (!t.obj) continue;
      t.obj.visible = true;
      if (t.mat) {
        // Use the brightest neighbour for opaque-ish tiles
        let sky = g.world.getSkyLight(t.x, t.y, t.z), blk = g.world.getBlockLight(t.x, t.y, t.z);
        for (const [ox, oy, oz] of [[0, 1, 0], [1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1]]) {
          sky = Math.max(sky, g.world.getSkyLight(t.x + ox, t.y + oy, t.z + oz) - 1);
          blk = Math.max(blk, g.world.getBlockLight(t.x + ox, t.y + oy, t.z + oz) - 1);
        }
        t.mat.params.setLight(sky, blk);
        if (t.mats) for (const m of t.mats) if (m !== t.mat && m.params && m.params.setLight) m.params.setLight(sky, blk);
        t._lightSky = sky; t._lightBlk = blk;
        if ((t.type === 'sign' || t.type === 'hanging_sign') && t.signTextParams) {
          const index = ((Math.max(0, Math.min(15, sky)) << 4) + Math.max(0, Math.min(15, blk))) * 4;
          for (const params of t.signTextParams) for (let i = 0; i < 3; i++) params[i] = g.renderer.lightmapData[index + i] / 255;
        }
      }
      if (t.type === 'chest' && t.lidParts) {
        let f = t.prevLid + (t.lid - t.prevLid) * partial;
        f = 1 - f; f = 1 - f * f * f;
        for (const p of t.lidParts) { p.rx = -(f * Math.PI / 2); p.sync(); }
      } else if (t.type === 'book' && t.bookParts) {
        const ticks = this.ticks + partial;
        t.bookOuter.position.y = 0.75 + 0.1 + Math.sin(ticks * 0.1) * 0.01;
        const rot = (t.prevRot || 0) + ((t.bookRotation || 0) - (t.prevRot || 0)) * partial;
        t.bookRot.rotation.y = -rot;
        const flip = (t.prevPageFlip || 0) + ((t.pageFlip || 0) - (t.prevPageFlip || 0)) * partial;
        let f3 = flip + 0.25 - Math.floor(flip + 0.25), f4 = flip + 0.75 - Math.floor(flip + 0.75);
        f3 = f3 * 1.6 - 0.3; f4 = f4 * 1.6 - 0.3;
        f3 = Math.min(1, Math.max(0, f3)); f4 = Math.min(1, Math.max(0, f4));
        const spread = (t.prevBookSpread || 0) + ((t.bookSpread || 0) - (t.prevBookSpread || 0)) * partial;
        const P = t.bookParts;
        const f = (Math.sin(ticks * 0.02) * 0.1 + 1.25) * spread;
        P.coverRight.ry = Math.PI + f; P.coverLeft.ry = -f; P.pagesRight.ry = f; P.pagesLeft.ry = -f;
        P.flipRight.ry = f - f * 2 * f3; P.flipLeft.ry = f - f * 2 * f4;
        P.pagesRight.px = Math.sin(f); P.pagesLeft.px = Math.sin(f); P.flipRight.px = Math.sin(f); P.flipLeft.px = Math.sin(f);
        for (const p of Object.values(P)) p.sync();
      } else if (t.type === 'conduit' && t.conduit) {
        // B4d2: shell/wind spin from the per-tick angles; the open eye
        // shows while active and yaws toward the player, wind only then
        const c = t.conduit;
        const active = (g.world.getState(t.x, t.y, t.z) & 15) !== 0;
        c.shell.rotation.y = t.spin || 0;
        c.shell.rotation.x = (t.spin || 0) * 0.6;
        c.wind.visible = active;
        c.eyeOpen.visible = active;
        c.eyeClosed.visible = !active;
        if (active) {
          c.wind.rotation.y = t.windSpin || 0;
          c.wind.rotation.x = (t.windSpin || 0) * 0.6;
          const dx = g.player.x - (t.x + 0.5), dz = g.player.z - (t.z + 0.5);
          if (dx * dx + dz * dz > 1e-6) c.eye.rotation.y = Math.atan2(dx, dz);
        }
        if (t.mat) for (const m of c.mats) {
          if (m === t.mat) continue;
          m.params.setLight(t._lightSky || 0, t._lightBlk || 0);
        }
      } else if (t.type === 'decorated_pot' && t.potWobble) {
        const elapsed = (this.ticks + partial) - (t.wobbleStartedAtTick | 0);
        const w = potWobbleAt263(t.lastWobbleStyle || null, elapsed);
        t.potWobble.rotation.x = w.x;
        t.potWobble.rotation.y = w.y;
        t.potWobble.rotation.z = w.z;
      } else if (t.type === 'banner' && t.bannerSwing) {
        const time = Number(this.game.world.worldAge ?? this.ticks) + partial + t.x * 7 + t.y * 9 + t.z * 13;
        t.bannerSwing.rotation.x = bannerSwing(time);
      } else if (t.type === 'beacon' && t.beamNode) {
        this._buildBeam(t, partial);
      } else if (t.type === 'endportal' && t.portalLayers) {
        // the view entity's (feet) position and the texture drift (Minecraft.getSystemTime() % 700000 / 700000)
        const pl = g.player, time = (performance.now() % 700000) / 700000;
        const px = pl.prevX + (pl.x - pl.prevX) * partial, py = pl.prevY + (pl.y - pl.prevY) * partial, pz = pl.prevZ + (pl.z - pl.prevZ) * partial;
        for (const P of t.portalLayers) { P[6] = time; P[8] = px; P[9] = py; P[10] = pz; }
      }
    }
  }
}

// TileEntitySkullRenderer's models by skull type: ModelSkeletonHead (skeleton, wither, creeper) or ModelHumanoidHead
// with its overlay (zombie, player). Returns a node in skull space (scale(-1, -1, 1), 1/16 units)
export function skullModel(type, mat) {
  const model = new Node();
  model.scale.set(-1 / 16, -1 / 16, 1 / 16);
  let parts;
  if (type === 2 || type === 3) { const h = blockModel('humanoidHead', ['head', 'overlay']); parts = [h.head, h.overlay]; }
  else parts = [blockModel('skull', ['head']).head];
  for (const p of parts) { model.add(p.build()); p.setMaterial(mat); }
  return model;
}

// EnumDyeColor names by metadata (texture file names)
export const DYE_NAMES = ['white', 'orange', 'magenta', 'light_blue', 'yellow', 'lime', 'pink', 'gray', 'silver', 'cyan', 'purple', 'blue', 'brown', 'green', 'red', 'black'];

// Shulker box color by block/item damage; entity textures use light_gray
// for the 1.8-era 'silver' name (same silver_ alias as the model store).
export function shulkerColor(meta) {
  const c = DYE_NAMES[(meta | 0) & 15] || 'white';
  return c === 'silver' ? 'light_gray' : c;
}

// Closed shulker box in 0..1 block space (ModelShulker parts, lid shut:
// base shell 16x8x16 at the bottom, lid shell 16x12x16 telescoped over it).
// Shared by the world tile renderer and the item renderer (TEISR).
// gui: inventory lighting like the other builtin items.
//
// UV note: the box UVs are emitted explicitly (not via Part/boxesMesh)
// because this repo's addBox assigns the top/bottom texture regions
// swapped relative to vanilla's ModelBox — invisible for opaque textures
// (chests, mobs) but fatal here: vanilla's shulker texture keeps the lid's
// +y region transparent and the closed-box top in the -y slot (verified by
// sampling the jar texture: lid +y u[32,48]v[0,16] is ~transparent, the
// u[16,32] slot fully opaque). Sides keep the shared unfolding.
function shulkerQuads(pos, uv, nor, u, v, dx, dy, dz) {
  const x0 = u, x1 = u + dz, x2 = x1 + dx, x3 = x2 + dz, x4 = x3 + dx;
  const y0 = v, y1 = v + dz, y2 = y1 + dy;
  const X0 = 0, X1 = dz, X2 = X1 + dx, Y0 = 0, Y1 = dy;
  const faces = [
    // +x, -x, -z, +z: same unfolding as addBox
    { n: [1, 0, 0], vs: [[X2, Y0, dz], [X2, Y0, 0], [X2, Y1, 0], [X2, Y1, dz]], r: [x2, y1, x3, y2] },
    { n: [-1, 0, 0], vs: [[X0, Y0, 0], [X0, Y0, dz], [X0, Y1, dz], [X0, Y1, 0]], r: [x0, y1, x1, y2] },
    { n: [0, 0, -1], vs: [[X1, Y0, 0], [X0, Y0, 0], [X0, Y1, 0], [X1, Y1, 0]], r: [x1, y1, x2, y2] },
    { n: [0, 0, 1], vs: [[X0, Y0, dz], [X1, Y0, dz], [X1, Y1, dz], [X0, Y1, dz]], r: [x3, y1, x4, y2] },
    // +y / -y: vanilla slots (swapped vs addBox) — closed-box top is opaque
    { n: [0, 1, 0], vs: [[X1, Y1, dz], [X1, Y1, 0], [X0, Y1, 0], [X0, Y1, dz]], r: [x1, y0, x2, y1] },
    { n: [0, -1, 0], vs: [[X1, Y0, 0], [X1, Y0, dz], [X0, Y0, dz], [X0, Y0, 0]], r: [x2, y0, x3, y1] },
  ];
  for (const f of faces) {
    const [u1, vv1, u2, vv2] = f.r;
    const tuv = [[u2 / 64, vv1 / 64], [u1 / 64, vv1 / 64], [u1 / 64, vv2 / 64], [u2 / 64, vv2 / 64]];
    for (let i = 0; i < 4; i++) {
      pos.push(f.vs[i][0], f.vs[i][1], f.vs[i][2]); // pixel units; scaled below
      uv.push(tuv[i][0], tuv[i][1]);
      nor.push(f.n[0], f.n[1], f.n[2]);
    }
  }
}

export function shulkerBoxNode(colorFile, gui = false) {
  const mat = entityMaterial('entity/shulker/shulker_' + colorFile + '.png', { alphaTest: 0.1, fullBright: gui, guiLighting: gui });
  const pos = [], uv = [], nor = [];
  // base shell + lid shell in pixel units (lid telescoped over the base)
  shulkerQuads(pos, uv, nor, 0, 28, 16, 8, 16);
  const lidAt = pos.length / 3;
  shulkerQuads(pos, uv, nor, 0, 0, 16, 12, 16);
  for (let i = 0; i < pos.length / 3; i++) {
    if (i >= lidAt) pos[i * 3 + 1] += 4; // lid sits 4px up
    pos[i * 3] /= 16; pos[i * 3 + 1] /= 16; pos[i * 3 + 2] /= 16;
  }
  const mesh = entityMesh(pos, uv, nor, null, { quads: true });
  const g = new Node();
  g.addDrawable(mesh, mat);
  return { node: g, mat };
}

// B4d2: conduit shell (TileEntityConduitRenderer approximation — the jar
// ships no entity models, only textures): nested textured boxes in block
// space — base core, cage frame (cage.png cutouts read as the frame),
// player-facing eye (open/closed by the active bit), wind cube while active.
function conduitCube(pos, uv, nor, hx, hy, hz, vt = 1) {
  // Full-texture quad per face (vanilla ModelBox UV layout is code-only, so
  // each face samples the whole texture — correct for the symmetric art).
  // vt scales V for animation strips (wind.png is 11 stacked 64x64 frames).
  const F = [
    { n: [1, 0, 0], vs: [[hx, -hy, -hz], [hx, -hy, hz], [hx, hy, hz], [hx, hy, -hz]] },
    { n: [-1, 0, 0], vs: [[-hx, -hy, hz], [-hx, -hy, -hz], [-hx, hy, -hz], [-hx, hy, hz]] },
    { n: [0, 1, 0], vs: [[-hx, hy, -hz], [hx, hy, -hz], [hx, hy, hz], [-hx, hy, hz]] },
    { n: [0, -1, 0], vs: [[-hx, -hy, hz], [hx, -hy, hz], [hx, -hy, -hz], [-hx, -hy, hz]] },
    { n: [0, 0, 1], vs: [[-hx, -hy, hz], [hx, -hy, hz], [hx, hy, hz], [-hx, hy, hz]] },
    { n: [0, 0, -1], vs: [[hx, -hy, -hz], [-hx, -hy, -hz], [-hx, hy, -hz], [hx, hy, -hz]] },
  ];
  for (const f of F) {
    const tuv = [[1, 0], [0, 0], [0, vt], [1, vt]];
    for (let i = 0; i < 4; i++) {
      pos.push(f.vs[i][0], f.vs[i][1], f.vs[i][2]);
      uv.push(tuv[i][0], tuv[i][1]);
      nor.push(f.n[0], f.n[1], f.n[2]);
    }
  }
}

export function conduitShellNode(gui = false) {
  const matFor = (tex, extra = {}) => entityMaterial(tex, { alphaTest: 0.1, fullBright: gui, guiLighting: gui, ...extra });
  const center = new Node();
  center.position.set(0.5, 0.5, 0.5);
  const node = new Node();
  node.add(center);
  const mats = [], meshes = [];
  const add = (hx, hy, hz, tex, extra, vt) => {
    const mat = matFor(tex, extra);
    mats.push(mat);
    const pos = [], uv = [], nor = [];
    conduitCube(pos, uv, nor, hx, hy, hz, vt);
    const mesh = entityMesh(pos, uv, nor, null, { quads: true });
    meshes.push(mesh);
    const holder = new Node();
    holder.addDrawable(mesh, mat);
    return { holder, mat };
  };
  const P16 = 1 / 16;
  const base = add(3 * P16, 3 * P16, 3 * P16, 'entity/conduit/base.png');
  center.add(base.holder);
  // shell + wind spin around the block center; the eye yaws toward the viewer
  const shellPivot = new Node(), windPivot = new Node(), eyePivot = new Node();
  center.add(shellPivot); center.add(windPivot); center.add(eyePivot);
  const shell = add(4.5 * P16, 4.5 * P16, 4.5 * P16, 'entity/conduit/cage.png');
  shellPivot.add(shell.holder);
  const eyeOpen = add(3.5 * P16, 3.5 * P16, 0.5 * P16, 'entity/conduit/open_eye.png');
  const eyeClosed = add(3.5 * P16, 3.5 * P16, 0.5 * P16, 'entity/conduit/closed_eye.png');
  eyePivot.add(eyeOpen.holder); eyePivot.add(eyeClosed.holder);
  const wind = add(6 * P16, 6 * P16, 6 * P16, 'entity/conduit/wind.png', { transparent: true, alphaTest: 0 }, 64 / 704);
  windPivot.add(wind.holder);
  return { node, mat: shell.mat, mats, meshes, shell: shellPivot, wind: windPivot, eye: eyePivot, eyeOpen: eyeOpen.holder, eyeClosed: eyeClosed.holder };
}

// EntitySheep.DYE_TO_RGB (stained glass beam colours), by dye metadata
const DYE_RGB = [[1, 1, 1], [0.85, 0.5, 0.2], [0.7, 0.3, 0.85], [0.4, 0.6, 0.85], [0.9, 0.9, 0.2], [0.5, 0.8, 0.1], [0.95, 0.5, 0.65], [0.3, 0.3, 0.3],
  [0.6, 0.6, 0.6], [0.3, 0.5, 0.6], [0.5, 0.25, 0.7], [0.2, 0.3, 0.7], [0.4, 0.3, 0.2], [0.4, 0.5, 0.2], [0.6, 0.2, 0.2], [0.1, 0.1, 0.1]].map((c) => c.map(Math.fround));

