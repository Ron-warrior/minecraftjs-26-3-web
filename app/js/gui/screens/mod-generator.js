// Mod Generator screen: type a plain description, get a working mod pack.
//
// Local and offline: generator.js turns the words into a mod (blocks, items,
// effects, recipes, events, commands, config). This screen shows the preview
// (name, icon, unsupported parts), lets the user read and scroll the generated
// source and edit the name, then installs the pack and reloads the page so the
// new block or item is there at once.
//
// Styled like the other screens: dirt background, vanilla buttons, the same
// text colours.
import { Screen } from './manager.js';
import { Button, TextField } from '../widgets.js';
import { installBytes } from '../../modules/runtime.js';
import { generateMod, packBytes } from '../../modules/generator.js';

const EXAMPLES = [
  'a glowing purple block that drops apples',
  'a gem that makes you jump higher when held',
  'a recipe that turns 4 stone into a gold ingot',
];

export class ModGeneratorScreen extends Screen {
  constructor(game, parent) {
    super(game);
    this.parent = parent || null;
    this.background = 'dirt';
    this.text = '';
    this.name = '';
    this.result = null;
    this.error = '';
    this.status = '';
    this.scroll = 0;
    this.installing = false;
    this.showExamples = false;
    this.nothing = null;
  }

  init() {
    const g = this.game, cx = Math.floor(this.width / 2);
    const w = Math.min(420, this.width - 40);
    const x = cx - Math.floor(w / 2);
    this.descField = new TextField(x, 40, w, 14, { maxLength: 240, text: this.text, focused: true });
    this.descField.onChange = (v) => { this.text = v; };
    // Beside the 3x icon (which starts at x and is 48 px wide), under its label.
    this.nameField = new TextField(x + 58, 88, Math.min(200, w - 58), 14, { maxLength: 48, text: this.name });
    this.fields.push(this.descField, this.nameField);

    const by = this.height - 28;
    this.genBtn = new Button(1, cx - 206, by, 100, 20, 'Generate', () => this.generate());
    this.installBtn = new Button(2, cx - 102, by, 100, 20, 'Install', () => this.install());
    this.installBtn.enabled = false;
    this.exBtn = new Button(3, cx + 2, by, 100, 20, 'Examples', () => { this.showExamples = !this.showExamples; });
    this.buttons.push(this.genBtn, this.installBtn, this.exBtn);
    this.buttons.push(new Button(0, cx + 106, by, 100, 20, 'Back', () => this.back()));
  }

  back() {
    if (this.parent) this.game.screens.open(this.parent);
    else this.game.screens.close();
  }

  generate() {
    this.text = this.descField ? this.descField.text : this.text;
    this.scroll = 0;
    this.status = '';
    try {
      const r = generateMod(this.text);
      if (r.nothing) {
        // Text was understood in no part: say which parts, build nothing.
        this.result = null;
        this.error = '';
        this.nothing = r.unsupported;
        this.status = r.unsupported.length
          ? 'Nothing I can build. I could not do: ' + r.unsupported.map((s) => '"' + s + '"').join(', ')
          : 'Nothing I can build from that.';
        if (this.installBtn) this.installBtn.enabled = false;
        // No pack means no name to edit: hide that field.
        this.fields = this.fields.filter((f) => f !== this.nameField);
        return;
      }
      this.nothing = null;
      if (this.fields.indexOf(this.nameField) < 0) this.fields.push(this.nameField);
      this.result = r;
      this.error = '';
      this.name = r.manifest.name;
      if (this.nameField) this.nameField.text = this.name;
      this.status = r.unsupported.length
        ? 'Made it, but I could not do: ' + r.unsupported.map((s) => '"' + s + '"').join(', ')
        : 'Ready: ' + r.summary;
    } catch (e) {
      this.result = null;
      this.nothing = null;
      this.error = e.message;
    }
    if (this.installBtn) this.installBtn.enabled = !!this.result && !this.installing;
  }

  async install() {
    if (!this.result || this.installing) return;
    this.installing = true;
    this.installBtn.enabled = false;
    this.status = 'Installing…';
    try {
      // Regenerate with the (possibly edited) name so the files match what the
      // user sees on screen.
      const name = (this.nameField && this.nameField.text.trim()) || this.result.manifest.name;
      const r = generateMod(this.text, { name });
      const bytes = packBytes(r);
      await installBytes(r.manifest.id, bytes);
      this.status = 'Installed ' + r.manifest.name + '. Reloading to start it…';
      setTimeout(() => { try { location.reload(); } catch { /* headless has no reload */ } }, 900);
    } catch (e) {
      this.status = 'Install failed: ' + e.message;
      this.installing = false;
      if (this.installBtn) this.installBtn.enabled = true;
    }
  }

  sourceLines() {
    if (!this.result) return [];
    return this.result.source.split('\n');
  }

  fillExample(i) {
    const t = EXAMPLES[i];
    if (!t) return;
    this.descField.text = t;
    this.text = t;
    this.showExamples = false;
    this.generate();
  }

  renderContent(gui, mx, my) {
    const cx = this.width / 2;
    gui.textCentered('Mod Generator', cx, 8, 0xffffff, true);
    gui.textCentered('Type what you want. It builds a real mod here, offline.', cx, 22, 0xa0a0a0, false);
    const lx = this.descField.x;
    gui.text('Your idea:', lx, 32, 0xffffff, true);
    if (this.showExamples) {
      let y = 60;
      for (let i = 0; i < EXAMPLES.length; i++) {
        const t = EXAMPLES[i];
        gui.text((i + 1) + '. ' + gui.font.trimToWidth(t, this.width - 80), lx + 8, y, 0xffffa0, false);
        y += 11;
      }
      gui.textCentered('(click the Examples button again, or type your own)', cx, y + 2, 0x808080, false);
    }
    if (!this.result && this.error) {
      const lines = gui.font.wrap ? gui.font.wrap(this.error, this.width - 40) : [this.error];
      let y = 78;
      for (const line of lines) { gui.textCentered(line, cx, y, 0xff5555, false); y += 11; }
      return;
    }
    if (!this.result && this.nothing) {
      let y = 118; // below the idea field and the name field
      gui.textCentered('Nothing I can build from that description.', cx, y, 0xff5555, false);
      y += 14;
      const msg = 'Could not do: ' + this.nothing.map((s) => '"' + s + '"').join(', ');
      const lines = gui.font.wrap ? gui.font.wrap(msg, this.width - 40) : [msg];
      for (const line of lines.slice(0, 4)) { gui.textCentered(line, cx, y, 0xffaa33, false); y += 11; }
      y += 4;
      gui.textCentered('Try a block, a gem, a recipe, a command or a config value.', cx, y, 0x808080, false);
    } else if (!this.result) {
      gui.textCentered('Press Generate to see the mod before you install it.', cx, 78, 0x808080, false);
    } else {
      const r = this.result;
      // preview icon: the generated 16x16 texture, drawn at 3x
      const s = 3, ix = lx, iy = 76;
      gui.rect(ix - 3, iy - 3, ix + 16 * s + 3, iy + 16 * s + 3, 0xff555555);
      gui.rect(ix - 2, iy - 2, ix + 16 * s + 2, iy + 16 * s + 2, 0xff101010);
      for (let y = 0; y < 16; y++) {
        for (let x = 0; x < 16; x++) {
          const v = r.pixels[y * 16 + x] >>> 0;
          const a = (v >>> 24) & 0xff;
          if (!a) continue;
          const col = 0xff000000 | (v & 0x00ffffff);
          gui.rect(ix + x * s, iy + y * s, ix + (x + 1) * s, iy + (y + 1) * s, col);
        }
      }
      const rx = ix + 16 * s + 10;
      gui.text('Name:', rx, 78, 0xffffff, true);
      gui.text(r.manifest.id + '  v1.0.0', rx, 106, 0x808080, false);
      // The "Makes" line also names every part that could not be done, so
      // nothing is lost from the description without the user seeing it.
      const makes = 'Makes: ' + r.summary + (r.unsupported.length ? '  (could not do: ' + r.unsupported.join('; ') + ')' : '');
      const mLines = gui.font.wrap ? gui.font.wrap(makes, this.width - rx - 12) : [makes];
      let my = 116;
      for (const line of mLines.slice(0, 3)) { gui.text(line, rx, my, 0xffffa0, false); my += 11; }
      // source viewer
      const top = Math.max(150, my + 8), bottom = this.height - 40;
      const per = Math.max(1, Math.floor((bottom - top) / 9));
      const lines = this.sourceLines();
      const maxScroll = Math.max(0, lines.length - per);
      if (this.scroll > maxScroll) this.scroll = maxScroll;
      gui.rect(10, top - 4, this.width - 10, bottom, 0xff3f3f3f);
      gui.rect(12, top - 2, this.width - 12, bottom - 2, 0xff101010);
      gui.text('Generated source (' + lines.length + ' lines). Scroll with the mouse wheel.', 18, top - 12, 0xa0a0a0, false);
      let y = top;
      for (let i = this.scroll; i < Math.min(lines.length, this.scroll + per); i++, y += 9) {
        gui.text(gui.font.trimToWidth(lines[i], this.width - 30), 18, y, 0xd0d0d0, false);
      }
    }
    if (this.status) {
      const lines = gui.font.wrap ? gui.font.wrap(this.status, this.width - 40) : [this.status];
      let y = this.height - 62;
      for (const line of lines.slice(0, 2)) { gui.textCentered(line, cx, y, 0xffffa0, false); y += 11; }
    }
  }

  mouseDown(mx, my, button) {
    // example lines are clickable while the Examples list is open
    if (this.showExamples && button === 0) {
      const lx = this.descField.x + 8;
      let y = 60;
      for (let i = 0; i < EXAMPLES.length; i++, y += 11) {
        if (mx >= lx - 4 && mx < this.width - 30 && my >= y - 2 && my < y + 9) {
          this.fillExample(i);
          return true;
        }
      }
    }
    if (super.mouseDown(mx, my, button)) return true;
    // click the source viewer to focus it for scrolling
    if (this.result && my > 146 && my < this.height - 40) { this.viewerFocus = true; return true; }
    return false;
  }

  wheel(d) {
    if (!this.result) return false;
    this.scroll = Math.max(0, this.scroll + (d > 0 ? -3 : 3));
    const per = Math.max(1, Math.floor((this.height - 40 - 150) / 9));
    this.scroll = Math.min(Math.max(0, this.sourceLines().length - per), this.scroll);
    return true;
  }

  key(e) {
    if (this.result && (e.code === 'ArrowDown' || e.code === 'PageDown')) { this.wheel(-1); return true; }
    if (this.result && (e.code === 'ArrowUp' || e.code === 'PageUp')) { this.wheel(1); return true; }
    if (e.code === 'Enter') { this.generate(); return true; }
    return super.key(e);
  }

  close() { this.back(); }
}

export default { ModGeneratorScreen, EXAMPLES };
