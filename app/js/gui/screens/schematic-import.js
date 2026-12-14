// Schematic import screen: .schem, .schematic or .litematic -> real blocks in
// the loaded singleplayer world. The pick shows the size and every palette
// entry this game cannot map before anything is placed.
import { Screen } from './manager.js';
import { Button, TextField } from '../widgets.js';
import { platform } from '../../platform/platform.js';
import { parseSchematic, mapPalette, rotateBlocks } from '../../modules/schematic.js';

export class SchematicImportScreen extends Screen {
  constructor(game, parent) {
    super(game);
    this.parent = parent || null;
    this.background = 'dirt';
    this.status = '';
    this.busy = false;
    this.progress = '';
    this.fileName = '';
    this.parsed = null;      // { size, blocks, paletteCounts, warnings }
    this.mapped = null;      // mapPalette result
    this.rotation = 0;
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
    const wide = this.width < 460;
    const bw = wide ? Math.floor((this.width - 24) / 3) : 120;
    const gap = 8;
    const rowW = (n) => n * bw + (n - 1) * gap;
    const startX = (n) => Math.floor((this.width - rowW(n)) / 2);
    const by = this.height - 78;
    const by2 = by + 26;

    const mkField = (x, y, w, value, maxLength = 12) => {
      const f = new TextField(x, y, w, 16, { text: value, maxLength, background: true });
      this.fields.push(f);
      return f;
    };

    if (!this.parsed) {
      this.buttons.push(new Button(1, startX(2), by, bw, 20, 'Pick .schem', () => this.pick()));
      this.buttons.push(new Button(0, startX(2) + bw + gap, by, bw, 20, 'Back', () => this.back()));
      return;
    }

    const size = this.mapped ? this.mapped.size : this.parsed.size;
    const s = this.game.localServer;
    this.fields.push(new TextField(startX(3) + 34, by - 62, Math.max(50, bw - 34), 16, {
      text: prev.ox !== undefined ? prev.ox : String(p.x), maxLength: 6, filter: (c) => /[-0-9]/.test(c),
    }));
    this.fields.push(new TextField(startX(3) + 34, by - 42, Math.max(50, bw - 34), 16, {
      text: prev.oy !== undefined ? prev.oy : String(p.y), maxLength: 6, filter: (c) => /[-0-9]/.test(c),
    }));
    this.fields.push(new TextField(startX(3) + 34, by - 22, Math.max(50, bw - 34), 16, {
      text: prev.oz !== undefined ? prev.oz : String(p.z), maxLength: 6, filter: (c) => /[-0-9]/.test(c),
    }));
    this.fields[0].label = 'X';
    this.fields[1].label = 'Y';
    this.fields[2].label = 'Z';
    this.fieldTexts = { ox: this.fields[0].text, oy: this.fields[1].text, oz: this.fields[2].text };

    this.buttons.push(new Button(2, startX(3), by, bw, 20, 'Rotate ' + this.rotation + '\u00b0', () => this.rotate()));
    const feet = new Button(3, startX(3) + bw + gap, by, bw, 20, 'Paste at feet', () => this.paste(false));
    feet.enabled = !this.busy;
    this.buttons.push(feet);
    const at = new Button(4, startX(3) + (bw + gap) * 2, by, bw, 20, 'Paste at X/Y/Z', () => this.paste(true));
    at.enabled = !this.busy;
    this.buttons.push(at);
    this.buttons.push(new Button(5, startX(3), by2, bw, 20, 'Another file', () => {
      this.parsed = null; this.mapped = null; this.status = ''; this.progress = ''; this.fileName = ''; this.rebuild();
    }));
    this.buttons.push(new Button(0, startX(3) + bw + gap, by2, bw, 20, 'Back', () => this.back()));
    this.buttons.push(new Button(6, startX(3) + (bw + gap) * 2, by2, bw, 20, 'Use my pos', () => this.useMyPos()));
    this.sizeShown = size;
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

  rotate() {
    if (!this.parsed) return;
    this.rotation = (this.rotation + 90) % 360;
    this.remap();
    this.rebuild();
  }

  remap() {
    const rotated = rotateBlocks(this.parsed.blocks, this.parsed.size, this.rotation);
    const mapped = mapPalette(rotated.blocks);
    mapped.size = rotated.size;
    this.mapped = mapped;
  }

  async pick() {
    if (this.busy) return;
    this.busy = true;
    this.status = 'Choosing a file\u2026';
    this.progress = '';
    try {
      const picked = await platform().pickFiles({ accept: '.schem,.schematic,.litematic', multiple: false });
      const file = picked && picked[0];
      if (!file) { this.status = ''; this.busy = false; this.rebuild(); return; }
      this.fileName = file.name || 'build.schem';
      this.status = 'Reading ' + this.fileName + '\u2026';
      this.rebuild();
      await new Promise((r) => setTimeout(r, 20));
      this.parsed = await parseSchematic(file.bytes, this.fileName);
      this.rotation = 0;
      this.remap();
      const size = this.mapped.size;
      this.status = 'Read ' + this.fileName + ': ' + size.x + ' by ' + size.y + ' by ' + size.z +
        ' blocks, ' + this.mapped.placeable.length + ' placeable, ' + this.mapped.unmapped.length + ' palette name(s) unmapped.';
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
      return;
    }
    if (!this.mapped || !this.mapped.placeable.length) {
      this.status = 'Nothing to paste: no palette entry matched this block table.';
      return;
    }
    const p = this.playerPos();
    let bx = p.x, by = p.y, bz = p.z;
    if (useFields && this.fields.length >= 3) {
      const read = (f, fallback) => {
        const v = parseInt(f.text, 10);
        return Number.isFinite(v) ? v : fallback;
      };
      bx = read(this.fields[0], p.x);
      by = read(this.fields[1], p.y);
      bz = read(this.fields[2], p.z);
      this.fieldTexts = { ox: this.fields[0].text, oy: this.fields[1].text, oz: this.fields[2].text };
    } else {
      // at the player's feet: the build starts one block below the eye line
      by = p.y;
    }
    this.busy = true;
    this.progress = 'Pasting 0/' + this.mapped.placeable.length + '\u2026';
    this.rebuild();
    const list = this.mapped.placeable;
    let done = 0;
    try {
      const CHUNK = 1200;
      for (let i = 0; i < list.length; i += CHUNK) {
        const end = Math.min(list.length, i + CHUNK);
        for (; i < end; i++) {
          const b = list[i];
          server.setBlock(bx + b.x, by + b.y, bz + b.z, b.state, { noRS: true, noGravity: true, noFluid: true });
          done++;
        }
        this.progress = 'Pasting ' + done + '/' + list.length + '\u2026';
        this.rebuild();
        await new Promise((r) => setTimeout(r, 0));
      }
      this.progress = '';
      this.status = 'Pasted ' + done + ' blocks at ' + bx + ', ' + by + ', ' + bz +
        (this.mapped.unmapped.length ? '; ' + this.mapped.unmapped.reduce((n, u) => n + u.count, 0) + ' blocks skipped (unmapped palette names).' : '.');
    } catch (e) {
      this.status = 'Paste stopped after ' + done + ' blocks: ' + (e && e.message ? e.message : e);
    }
    this.busy = false;
    this.rebuild();
  }

  buildLines() {
    const L = [];
    if (!this.parsed || !this.mapped) return L;
    const size = this.mapped.size;
    L.push('File: ' + this.fileName + '  (' + this.parsed.kind + ')');
    L.push('Size: ' + size.x + ' by ' + size.y + ' by ' + size.z + ' blocks, rotation ' + this.rotation + '\u00b0');
    L.push('Blocks in the file: ' + this.parsed.blocks.length + '; placeable here: ' + this.mapped.placeable.length);
    L.push('');
    L.push('Palette (' + this.parsed.paletteCounts.length + ' entries):');
    const max = 40;
    for (const e of this.parsed.paletteCounts.slice(0, max)) L.push('  ' + e.key + ' x' + e.count);
    if (this.parsed.paletteCounts.length > max) L.push('  \u2026 and ' + (this.parsed.paletteCounts.length - max) + ' more');
    if (this.mapped.unmapped.length) {
      L.push('');
      L.push('Not in this block table (' + this.mapped.unmapped.length + ' names):');
      for (const u of this.mapped.unmapped) L.push('  ' + u.name + ' x' + u.count);
    }
    const warn = [...new Set([...(this.parsed.warnings || []), ...(this.mapped.warnings || [])])];
    if (warn.length) {
      L.push('');
      L.push('Notes:');
      for (const w of warn.slice(0, 10)) L.push('  ' + w);
      if (warn.length > 10) L.push('  \u2026 and ' + (warn.length - 10) + ' more');
    }
    return L;
  }

  renderContent(gui, mx, my) {
    const cx = this.width / 2;
    gui.textCentered('Import a schematic', cx, 8, 0xffffff, true);
    // Wrapped: on a phone (390 px) the one-line subtitle ran off the right edge
    const sub = gui.font.wrap('Sponge .schem, MCEdit .schematic or Litematica .litematic. It pastes into the world you have loaded.', this.width - 40);
    let subY = 22;
    for (const line of sub) { gui.textCentered(line, cx, subY, 0xa0a0a0, false); subY += 10; }
    if (!this.parsed) {
      let y = Math.max(52, subY + 16);
      const help = [
        'Pick .schem: Sponge schematic, versions 1, 2 and 3, gzip or plain.',
        'Pick .schematic: the old MCEdit format, gzip.',
        'Pick .litematic: a Litematica file with one or more regions.',
        'You see the size and every palette name this game cannot map before anything is placed.',
      ];
      for (const line of help) {
        for (const w of gui.font.wrap(line, this.width - 40)) { gui.text(w, 20, y, 0xa0a0a0, false); y += 11; }
        y += 3;
      }
    } else {
      const top = 40, bottom = this.height - 96;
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
        gui.text(wrapped[i], 18, y, 0xd0d0d0, false);
      }
      const size = this.mapped && this.mapped.size;
      if (size) gui.text(size.x + ' x ' + size.y + ' x ' + size.z, 18, this.height - 112, 0xffffa0, false);
      if (this.fields.length >= 3) {
        gui.text('Paste at', Math.max(2, this.fields[0].x - 48), this.fields[0].y + 4, 0xa0a0a0, false);
        gui.text('X', Math.max(2, this.fields[0].x - 10), this.fields[0].y + 4, 0xffffff, false);
        gui.text('Y', Math.max(2, this.fields[1].x - 10), this.fields[1].y + 4, 0xffffff, false);
        gui.text('Z', Math.max(2, this.fields[2].x - 10), this.fields[2].y + 4, 0xffffff, false);
      }
    }
    if (this.progress) gui.textCentered(this.progress, cx, this.height - 100, 0x80ff80, false);
    if (this.status) {
      const lines = gui.font.wrap(this.status, this.width - 40);
      let y = this.height - 50;
      for (const line of lines.slice(0, 3)) { gui.textCentered(line, cx, y, 0xffffa0, false); y += 11; }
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
