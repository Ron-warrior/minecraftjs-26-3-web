// Schematic import screen: .schem, .schematic, .litematic or a vanilla
// structure .nbt -> real blocks in the loaded singleplayer world. The pick
// shows the size, a small top-down preview and every palette name this game
// cannot map before anything is placed. Rotate, mirror, paste and one undo.
import { Screen } from './manager.js';
import { Button, TextField } from '../widgets.js';
import { platform } from '../../platform/platform.js';
import { parseSchematic, mapPalette, rotateBlocks, mirrorBlocks, transformEntities, previewColumns } from '../../modules/schematic.js';
import { modContent } from '../../modules/mod-api.js';

// Small colour table for the preview. Only a guide for the eye: the real
// texture shows in the world.
const NAMED = [
  [/leaves|grass_block|moss|vine|lily|cactus|bamboo|melon|pumpkin/, [72, 140, 62]],
  [/planks|log|wood|fence|door|trapdoor|chest|barrel|bookshelf|crafting/, [156, 122, 74]],
  [/water|ice|bubble/, [63, 118, 228]],
  [/lava|fire|magma|torch|lantern|glow/, [230, 120, 40]],
  [/sand|sandstone|end_stone|quartz/, [219, 207, 163]],
  [/dirt|podzol|mud|soul/, [134, 96, 67]],
  [/stone|brick|cobble|andesite|diorite|granite|deepslate|tuff|obsidian/, [125, 125, 125]],
  [/glass/, [180, 214, 224]],
  [/wool|carpet|concrete|terracotta|shulker/, [176, 142, 142]],
  [/gold|glowstone|honey/, [230, 190, 60]],
  [/diamond|emerald|prismarine|sea_lantern/, [80, 200, 190]],
  [/redstone|nether|red_/, [160, 60, 60]],
];

function colorFor(name) {
  const n = String(name || '').replace(/^.*:/, '');
  for (const [re, c] of NAMED) if (re.test(n)) return c;
  let h = 0;
  for (let i = 0; i < n.length; i++) h = (h * 31 + n.charCodeAt(i)) | 0;
  const r = 90 + (Math.abs(h) % 110);
  const g = 90 + (Math.abs(h >> 8) % 110);
  const b = 90 + (Math.abs(h >> 16) % 110);
  return [r, g, b];
}

function modBlockMap() {
  const m = new Map();
  try {
    const reg = modContent();
    for (const b of (reg && reg.blocks) || []) if (b && b.qualified) m.set(b.qualified, b.id | 0);
  } catch { /* no mods loaded: every mod name is reported as unmapped */ }
  return m;
}

export class SchematicImportScreen extends Screen {
  constructor(game, parent) {
    super(game);
    this.parent = parent || null;
    this.background = 'dirt';
    this.status = '';
    this.busy = false;
    this.progress = '';
    this.fileName = '';
    this.parsed = null;      // { size, blocks, air, blockEntities, paletteCounts, warnings }
    this.mapped = null;      // mapPalette result, with size
    this.rotation = 0;
    this.mirror = null;      // null | 'x' | 'z'
    this.clearAir = false;
    this.showCoords = false;
    this.fields = [];
    this.scroll = 0;
  }

  init() {
    this.rebuild();
  }

  playerPos() {
    const s = this.game && this.game.localServer;
    if (s && s.pos) return { x: Math.floor(s.pos.x), y: Math.floor(s.pos.y), z: Math.floor(s.pos.z) };
    return { x: 0, y: 64, z: 0 };
  }

  rebuild() {
    this.buttons = [];
    const p = this.playerPos();
    const prev = this.fieldTexts || {};
    this.fields = [];
    const gap = 6;
    const bw = Math.max(70, Math.floor((this.width - 20 - gap * 2) / 3));
    const rowW = 3 * bw + 2 * gap;
    const startX = Math.floor((this.width - rowW) / 2);
    const by3 = this.height - 24;
    const by2 = by3 - 22;
    const by1 = by2 - 22;

    if (!this.parsed) {
      this.buttons.push(new Button(1, startX, by3, rowW, 20, 'Pick a file', () => this.pick()));
      this.buttons.push(new Button(0, startX, by2, rowW, 20, 'Back', () => this.back()));
      return;
    }

    const size = this.mapped ? this.mapped.size : this.parsed.size;
    const s = this.game.localServer;
    // One row of three small fields just above the buttons, so a phone width
    // never pushes them over a button.
    const fx = startX, fy = by1 - 26;
    const fw = Math.floor((this.width - 20 - gap * 2) / 3);
    if (this.showCoords) {
      const mk = (i, value, label) => {
        const f = new TextField(fx + i * (fw + gap), fy, fw, 16, {
          text: value, maxLength: 6, filter: (c) => /[-0-9]/.test(c), background: true,
        });
        f.label = label;
        this.fields.push(f);
      };
      mk(0, prev.ox !== undefined ? prev.ox : String(p.x), 'X');
      mk(1, prev.oy !== undefined ? prev.oy : String(p.y), 'Y');
      mk(2, prev.oz !== undefined ? prev.oz : String(p.z), 'Z');
      this.fieldTexts = { ox: this.fields[0].text, oy: this.fields[1].text, oz: this.fields[2].text };
    }

    this.buttons.push(new Button(2, startX, by1, bw, 20, 'Rotate ' + this.rotation + '\u00b0', () => this.rotate()));
    this.buttons.push(new Button(3, startX + bw + gap, by1, bw, 20, this.mirror ? 'Mirror ' + this.mirror.toUpperCase() : 'Mirror X', () => this.mirrorX()));
    this.buttons.push(new Button(4, startX + (bw + gap) * 2, by1, bw, 20, this.mirror === 'z' ? 'Unmirror' : 'Mirror Z', () => this.mirrorZ()));

    const feet = new Button(5, startX, by2, bw, 20, 'Paste here', () => this.paste(false));
    feet.enabled = !this.busy;
    this.buttons.push(feet);
    const at = new Button(6, startX + bw + gap, by2, bw, 20, 'Paste at X/Y/Z', () => this.paste(true));
    at.enabled = !this.busy;
    this.buttons.push(at);
    this.buttons.push(new Button(7, startX + (bw + gap) * 2, by2, bw, 20, this.clearAir ? 'Air: clear' : 'Air: keep', () => this.toggleAir()));

    this.buttons.push(new Button(8, startX, by3, bw, 20, 'Another file', () => {
      this.parsed = null; this.mapped = null; this.status = ''; this.progress = ''; this.fileName = '';
      this.rotation = 0; this.mirror = null; this.rebuild();
    }));
    const undo = new Button(9, startX + bw + gap, by3, bw, 20, 'Undo', () => this.undo());
    undo.enabled = !this.busy && !!(s && s.lastPasteUndo);
    this.buttons.push(undo);
    this.buttons.push(new Button(0, startX + (bw + gap) * 2, by3, bw, 20, 'Back', () => this.back()));

    this.sizeShown = size;
    this.coordsOn = this.showCoords;
  }

  useMyPos() {
    const p = this.playerPos();
    if (this.fields.length >= 3) {
      this.fields[0].setText(String(p.x));
      this.fields[1].setText(String(p.y));
      this.fields[2].setText(String(p.z));
      this.fieldTexts = { ox: String(p.x), oy: String(p.y), oz: String(p.z) };
    }
    this.status = 'Coordinates set to your feet: ' + p.x + ', ' + p.y + ', ' + p.z;
  }

  back() {
    if (this.parent) this.game.screens.open(this.parent);
    else this.game.screens.close();
  }

  toggleAir() {
    this.clearAir = !this.clearAir;
    this.status = this.clearAir
      ? 'Air cells in the file will clear their cells in the world. Undo puts them back.'
      : 'Air cells in the file will be left alone.';
    this.rebuild();
  }

  mirrorX() {
    if (!this.parsed) return;
    this.mirror = this.mirror === 'x' ? null : 'x';
    this.remap();
    this.rebuild();
  }

  mirrorZ() {
    if (!this.parsed) return;
    this.mirror = this.mirror === 'z' ? null : 'z';
    this.remap();
    this.rebuild();
  }

  rotate() {
    if (!this.parsed) return;
    this.rotation = (this.rotation + 90) % 360;
    this.remap();
    this.rebuild();
  }

  remap() {
    const rotated = rotateBlocks(this.parsed.blocks, this.parsed.size, this.rotation);
    let blocks = rotated.blocks;
    let size = rotated.size;
    if (this.mirror) {
      const mir = mirrorBlocks(blocks, size, this.mirror);
      blocks = mir.blocks;
      size = mir.size;
    }
    const mapped = mapPalette(blocks, { modBlocks: modBlockMap() });
    mapped.size = size;
    // the block entity contents and the air cells follow the same turn
    const turn = (list) => {
      let out = transformEntities(list || [], this.parsed.size, this.rotation, null);
      if (this.mirror) out = transformEntities(out, rotated.size, 0, this.mirror);
      return out;
    };
    mapped.blockEntities = turn(this.parsed.blockEntities);
    mapped.air = turn(this.parsed.air);
    this.mapped = mapped;
  }

  async pick() {
    if (this.busy) return;
    this.busy = true;
    this.status = 'Choosing a file\u2026';
    this.progress = '';
    try {
      const picked = await platform().pickFiles({ accept: '.schem,.schematic,.litematic,.nbt', multiple: false });
      const file = picked && picked[0];
      if (!file) { this.status = ''; this.busy = false; this.rebuild(); return; }
      this.fileName = file.name || 'build.schem';
      this.status = 'Reading ' + this.fileName + '\u2026';
      this.rebuild();
      await new Promise((r) => setTimeout(r, 20));
      this.parsed = await parseSchematic(file.bytes, this.fileName);
      this.rotation = 0;
      this.mirror = null;
      this.remap();
      const size = this.mapped.size;
      const beCount = (this.parsed.blockEntities || []).length;
      const airCount = (this.parsed.air || []).length;
      this.status = 'Read ' + this.fileName + ' (' + this.parsed.kind + '): ' + size.x + ' by ' + size.y + ' by ' + size.z +
        ' blocks, ' + this.mapped.placeable.length + ' placeable, ' + this.mapped.unmapped.length + ' name(s) unmapped' +
        (beCount ? ', ' + beCount + ' block entit' + (beCount === 1 ? 'y' : 'ies') : '') +
        (airCount ? ', ' + airCount + ' air cell' + (airCount === 1 ? '' : 's') : '') + '.';
      this.scroll = 0;
    } catch (e) {
      this.parsed = null;
      this.mapped = null;
      this.status = 'Could not read the file: ' + (e && e.message ? e.message : e);
    }
    this.busy = false;
    this.rebuild();
  }

  async paste(useFields) {
    if (this.busy) return;
    const server = this.game && this.game.localServer;
    if (!server || typeof server.setBlock !== 'function') {
      this.status = 'Open a singleplayer world first: schematics paste into the loaded world.';
      this.rebuild();
      return;
    }
    if (!this.mapped || !this.mapped.placeable.length) {
      this.status = 'Nothing to paste: no palette entry matched this block table.';
      this.rebuild();
      return;
    }
    const p = this.playerPos();
    let bx = p.x, by = p.y, bz = p.z;
    if (useFields) {
      if (!this.showCoords) {
        this.showCoords = true;
        this.status = 'Set X, Y and Z, then tap Paste at X/Y/Z again.';
        this.rebuild();
        return;
      }
      if (this.fields.length >= 3) {
        const read = (f, fallback) => {
          const v = parseInt(f.text, 10);
          return Number.isFinite(v) ? v : fallback;
        };
        bx = read(this.fields[0], p.x);
        by = read(this.fields[1], p.y);
        bz = read(this.fields[2], p.z);
        this.fieldTexts = { ox: this.fields[0].text, oy: this.fields[1].text, oz: this.fields[2].text };
      }
    }
    this.busy = true;
    this.status = 'Pasting ' + this.mapped.placeable.length + ' blocks at ' + bx + ', ' + by + ', ' + bz + '\u2026';
    this.rebuild();
    await new Promise((r) => setTimeout(r, 20));
    try {
      const res = server.pasteSchematic(this.mapped, { x: bx, y: by, z: bz }, {
        name: this.fileName, clearAir: this.clearAir, air: this.mapped.air || [],
      });
      const skipped = this.mapped.unmapped.reduce((n, u) => n + u.count, 0);
      this.status = 'Pasted ' + res.placed + ' blocks at ' + bx + ', ' + by + ', ' + bz +
        (this.clearAir && this.parsed.air.length ? ' and cleared ' + this.parsed.air.length + ' air cells' : '') +
        (skipped ? '; ' + skipped + ' block(s) skipped (unmapped names).' : '.') +
        ' Undo is in this screen and in the pause menu.';
      if (res.warnings && res.warnings.length) this.pasteWarnings = res.warnings.slice(0, 8);
    } catch (e) {
      this.status = 'Paste stopped: ' + (e && e.message ? e.message : e);
    }
    this.busy = false;
    this.rebuild();
  }

  undo() {
    const server = this.game && this.game.localServer;
    if (!server || typeof server.undoSchematicPaste !== 'function') return;
    try {
      const res = server.undoSchematicPaste();
      this.status = res ? 'Undo done: ' + res.cells + ' cells put back to their old blocks and contents.' : 'Nothing to undo.';
    } catch (e) {
      this.status = 'Could not undo: ' + (e && e.message ? e.message : e);
    }
    this.rebuild();
  }

  buildLines() {
    const L = [];
    if (this.status) L.push(this.status, '');
    if (!this.parsed || !this.mapped) return L;
    const size = this.mapped.size;
    L.push('File: ' + this.fileName + '  (' + this.parsed.kind + ')');
    L.push('Size: ' + size.x + ' by ' + size.y + ' by ' + size.z + ' blocks, rotation ' + this.rotation + '\u00b0' +
      (this.mirror ? ', mirrored on ' + this.mirror.toUpperCase() : ''));
    L.push('Blocks in the file: ' + this.parsed.blocks.length + '; placeable here: ' + this.mapped.placeable.length +
      (this.mapped.modMapped ? ' (' + this.mapped.modMapped + ' mod block(s))' : ''));
    L.push('');
    L.push('Palette (' + this.parsed.paletteCounts.length + ' entries):');
    const max = 40;
    for (const e of this.parsed.paletteCounts.slice(0, max)) L.push('  ' + e.key + ' x' + e.count);
    if (this.parsed.paletteCounts.length > max) L.push('  \u2026 and ' + (this.parsed.paletteCounts.length - max) + ' more');
    if (this.mapped.unmapped.length) {
      L.push('');
      L.push('Not placed (' + this.mapped.unmapped.length + ' names):');
      for (const u of this.mapped.unmapped) L.push('  ' + u.name + ' x' + u.count);
    }
    const be = this.parsed.blockEntities || [];
    if (be.length) {
      L.push('');
      L.push('Contents carried: ' + be.length + ' block entit' + (be.length === 1 ? 'y' : 'ies') + '.');
      for (const e of be.slice(0, 8)) {
        const what = e.items ? (e.items.length + ' item(s)') : e.lines ? ('sign "' + (e.lines[0] || '') + '"') :
          e.patterns ? (e.patterns.length + ' banner pattern(s)') : e.record ? ('record ' + e.record) : 'data';
        L.push('  ' + (e.id || 'block entity') + ' at ' + e.x + ',' + e.y + ',' + e.z + ': ' + what);
      }
      if (be.length > 8) L.push('  \u2026 and ' + (be.length - 8) + ' more');
    }
    const warn = [...new Set([...(this.parsed.warnings || []), ...(this.mapped.warnings || []), ...(this.pasteWarnings || [])])];
    if (warn.length) {
      L.push('');
      L.push('Notes:');
      for (const w of warn.slice(0, 12)) L.push('  ' + w);
      if (warn.length > 12) L.push('  \u2026 and ' + (warn.length - 12) + ' more');
    }
    return L;
  }

  // Top-down preview: each column shows its highest block, darker when lower.
  previewLayout() {
    if (!this.mapped) return null;
    const cols = previewColumns(this.mapped, this.mapped.size);
    if (!cols.width || !cols.height) return null;
    const scale = Math.max(1, Math.floor(Math.min((this.width - 44) / cols.width, 82 / cols.height)));
    const px = cols.width * scale, py = cols.height * scale;
    return { cols, scale, px, py, x: Math.floor((this.width - px) / 2), y: 40 };
  }

  renderContent(gui, mx, my) {
    const cx = this.width / 2;
    gui.textCentered('Import a schematic', cx, 8, 0xffffff, true);
    const sub = gui.font.wrap('Sponge .schem, MCEdit .schematic, Litematica .litematic or a structure .nbt. It pastes into the world you have loaded.', this.width - 40);
    let subY = 22;
    for (const line of sub) { gui.textCentered(line, cx, subY, 0xa0a0a0, false); subY += 10; }
    if (!this.parsed) {
      let y = Math.max(52, subY + 16);
      const help = [
        'Pick a file: Sponge schematic v1, v2, v3; MCEdit .schematic; Litematica .litematic; vanilla structure .nbt. Gzip or plain.',
        'You see the size, a preview and every palette name this game cannot map before anything is placed.',
        'Rotate and mirror change the build before it goes in.',
      ];
      for (const line of help) {
        for (const w of gui.font.wrap(line, this.width - 40)) { gui.text(w, 20, y, 0xa0a0a0, false); y += 11; }
        y += 3;
      }
      return;
    }
    const preview = this.previewLayout();
    let top = 40;
    if (preview) {
      const { cols, scale, px, py, x, y } = preview;
      let maxH = 1;
      for (const h of cols.heights) maxH = Math.max(maxH, h);
      gui.rect(x - 2, y - 2, x + px + 2, y + py + 2, 0xff3f3f3f);
      gui.rect(x - 1, y - 1, x + px + 1, y + py + 1, 0xff101010);
      for (let cz = 0; cz < cols.height; cz++) {
        for (let cxi = 0; cxi < cols.width; cxi++) {
          const i = cz * cols.width + cxi;
          const b = cols.cells[i];
          if (!b) continue;
          const base = colorFor(b.name);
          const shade = 0.55 + 0.45 * (cols.heights[i] / maxH);
          const r = Math.min(255, Math.round(base[0] * shade));
          const g = Math.min(255, Math.round(base[1] * shade));
          const bl = Math.min(255, Math.round(base[2] * shade));
          gui.rect(x + cxi * scale, y + cz * scale, x + (cxi + 1) * scale, y + (cz + 1) * scale,
            (0xff000000 | (r << 16) | (g << 8) | bl) >>> 0);
        }
      }
      const top3 = cols.counts.slice(0, 3).map((c) => c.name + ' x' + c.count).join(', ');
      gui.textCentered(top3 || 'preview', cx, y + py + 3, 0xffffff, false);
      top = y + py + 14;
    }
    const bottom = this.height - (this.showCoords ? 114 : 94);
    const per = Math.max(1, Math.floor((bottom - top) / 9));
    const lines = this.lines || (this.lines = this.buildLines());
    const wrapped = lines.flatMap((line) => (line === '' ? [''] : gui.font.wrap(line, this.width - 34)));
    this.wrapped = wrapped;
    this.perLine = per;
    const maxScroll = Math.max(0, wrapped.length - per);
    if (this.scroll > maxScroll) this.scroll = maxScroll;
    gui.rect(10, top - 4, this.width - 10, bottom, 0xff3f3f3f);
    gui.rect(12, top - 2, this.width - 12, bottom - 2, 0xff101010);
    let y = top;
    for (let i = this.scroll; i < Math.min(wrapped.length, this.scroll + per); i++, y += 9) {
      const isStatus = i === 0 && !!this.status;
      gui.text(wrapped[i], 18, y, isStatus ? 0xffffa0 : 0xd0d0d0, false);
    }
    if (this.showCoords && this.fields.length >= 3) {
      gui.textCentered('Paste at', cx, this.fields[0].y - 18, 0xa0a0a0, false);
      for (const f of this.fields) gui.text(f.label, f.x + 2, f.y - 9, 0xffffff, false);
    }
  }

  onResultChanged() { this.lines = null; }

  wheel(d) {
    if (!this.parsed) return false;
    this.scroll = Math.max(0, this.scroll + (d > 0 ? -3 : 3));
    const per = this.perLine || 10;
    const total = this.wrapped ? this.wrapped.length : 0;
    this.scroll = Math.min(Math.max(0, total - per), this.scroll);
    return true;
  }
}

// keep the field texts across a rebuild (rotation, paste progress)
const origRebuild = SchematicImportScreen.prototype.rebuild;
SchematicImportScreen.prototype.rebuild = function rebuild() {
  const texts = this.fields && this.fields.length >= 3 ? this.fields.map((f) => f.text) : null;
  if (texts) this.fieldTexts = { ox: texts[0], oy: texts[1], oz: texts[2] };
  origRebuild.call(this);
  this.lines = null;
};

export default { SchematicImportScreen };
