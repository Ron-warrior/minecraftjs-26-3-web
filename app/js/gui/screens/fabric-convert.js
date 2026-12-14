// Convert screen: a real Fabric mod jar, a Sodium/Iris jar or a shader pack
// zip goes in; a mcjs mod pack and a plain report come out.
//
// Styled like the other screens: dirt background, vanilla buttons, the same
// text colours. The conversion is local and offline (modules/fabric.js).
import { Screen } from './manager.js';
import { Button, TextField } from '../widgets.js';
import { platform } from '../../platform/platform.js';
import { convertJar, packZip, SODIUM_PROFILE, applySodiumProfile } from '../../modules/fabric.js';
import { installBytes } from '../../modules/runtime.js';
import { ShaderLibrary } from '../../render/shader-library.js';

export class FabricConvertScreen extends Screen {
  constructor(game, parent) {
    super(game);
    this.parent = parent || null;
    this.background = 'dirt';
    this.lines = [];
    this.result = null;
    this.status = '';
    this.busy = false;
    this.scroll = 0;
    this.fileName = '';
    this.installing = false;
    this.fpsBefore = null;
    this.fpsAfter = null;
  }

  init() {
    this.rebuild();
  }

  rebuild() {
    this.buttons = [];
    this.fields = this.fields || [];
    const cx = Math.floor(this.width / 2), by = this.height - 28;
    const wide = Math.min(150, Math.floor((this.width - 40) / 4) - 4);
    const start = cx - Math.floor((wide * 4 + 24) / 2);
    if (!this.result) {
      if (!this.urlField) {
        this.urlField = new TextField(cx - 150, 42, 300, 16, { maxLength: 400, text: this.url || '' });
        this.urlField.onEnter = () => this.convertFromUrl();
      }
      this.urlField.visible = true;
      this.fields = [this.urlField];
      this.buttons.push(new Button(1, start, by, wide, 20, 'Pick .jar', () => this.pick('jar')));
      this.buttons.push(new Button(2, start + wide + 8, by, wide, 20, 'From URL', () => this.convertFromUrl()));
      this.buttons.push(new Button(3, start + (wide + 8) * 2, by, wide, 20, 'Pick shader .zip', () => this.pick('zip')));
      this.buttons.push(new Button(4, start + (wide + 8) * 3, by, wide, 20, 'Back', () => this.back()));
      return;
    }
    this.fields = [];
    let i = 0;
    const add = (label, fn, enabled = true) => {
      const b = new Button(10 + i, start + i * (wide + 8), by, wide, 20, label, fn);
      b.enabled = enabled && !this.busy;
      this.buttons.push(b);
      i++;
    };
    if (this.result.kind === 'fabric' && this.result.source) add('Install', () => this.install());
    else if (this.result.kind === 'fabric') add('Install', () => {}, false);
    if (this.result.kind === 'fabric') add('Export', () => this.exportZip());
    if (this.result.kind === 'shader') add('Use pack', () => this.useShaderPack(), !!this.result.ok);
    if (this.result.special && this.result.special.sodium) add('Apply profile', () => this.applyProfile());
    add(this.result.kind === 'shader' ? 'Other file' : 'Another file', () => { this.result = null; this.lines = []; this.status = ''; this.rebuild(); });
    this.buttons.push(new Button(0, start + i * (wide + 8), by, wide, 20, 'Back', () => this.back()));
  }

  back() {
    if (this.parent) this.game.screens.open(this.parent);
    else this.game.screens.close();
  }

  async pick(kind) {
    if (this.busy) return;
    this.busy = true;
    this.status = 'Choosing a file…';
    try {
      const picked = await platform().pickFiles({ accept: kind === 'jar' ? '.jar,.zip' : '.zip', multiple: false });
      const file = picked && picked[0];
      if (!file) { this.status = ''; this.busy = false; return; }
      await this.runConvert(file.name || 'file.zip', file.bytes);
    } catch (e) {
      this.result = null;
      this.lines = [];
      this.status = 'Could not convert: ' + (e && e.message ? e.message : e);
      this.busy = false;
      this.rebuild();
    }
  }

  // The URL path: the page fetches the bytes itself, so a 140 MB jar never
  // meets the 25 MB file-picker cap. The download shows its own progress.
  async convertFromUrl() {
    if (this.busy) return;
    const url = ((this.urlField && this.urlField.text) || this.url || '').trim();
    if (!/^https?:\/\//i.test(url)) { this.status = 'Paste an http(s) link to a .jar first.'; this.rebuild(); return; }
    this.url = url;
    this.busy = true;
    this.status = 'Downloading…';
    this.rebuild();
    try {
      const bytes = await this.fetchBytes(url, (done, total) => {
        this.status = total
          ? 'Downloading ' + (done / 1048576).toFixed(1) + ' / ' + (total / 1048576).toFixed(1) + ' MB (' + Math.round((done / total) * 100) + '%)'
          : 'Downloading ' + (done / 1048576).toFixed(1) + ' MB…';
        this.rebuild();
      });
      const name = (url.split('/').pop() || 'mod.jar').split('?')[0];
      await this.runConvert(decodeURIComponent(name), bytes);
    } catch (e) {
      this.result = null;
      this.lines = [];
      this.status = 'Download failed: ' + (e && e.message ? e.message : e);
      this.busy = false;
      this.rebuild();
    }
  }

  async fetchBytes(url, progress) {
    const res = await fetch(url, { mode: 'cors' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const total = Number(res.headers.get('content-length')) || 0;
    if (!res.body || !res.body.getReader) {
      const buf = new Uint8Array(await res.arrayBuffer());
      progress(buf.length, total || buf.length);
      return buf;
    }
    const reader = res.body.getReader();
    const chunks = [];
    let done = 0;
    for (;;) {
      const { value, done: end } = await reader.read();
      if (end) break;
      chunks.push(value);
      done += value.length;
      progress(done, total);
      await new Promise((r) => setTimeout(r, 0));
    }
    const out = new Uint8Array(done);
    let at = 0;
    for (const c of chunks) { out.set(c, at); at += c.length; }
    return out;
  }

  async runConvert(fileName, bytes) {
    this.fileName = fileName;
    this.resultBytes = bytes;
    const sizeMb = (bytes.length / (1024 * 1024)).toFixed(1);
    this.status = 'Reading ' + fileName + ' (' + sizeMb + ' MB)…';
    let lastRepaint = 0;
    const result = await convertJar(bytes, {
      onProgress: (label, pct) => {
        this.status = label + (pct ? ' (' + Math.round(pct * 100) + '%)' : '');
        const now = Date.now();
        if (now - lastRepaint > 120) { lastRepaint = now; this.rebuild(); }
      },
    });
    this.result = result;
    this.lines = this.buildLines(result);
    this.status = result.ok
      ? (result.forge
        ? 'This is a Forge jar, not a Fabric mod. Only its shaders were imported.'
        : 'Converted ' + fileName)
      : (result.kind === 'shader' ? (result.forge ? 'Forge jar: only its shaders were imported, and this pack has no final pass.' : 'This pack has no final pass, so nothing can run.') : (result.report && result.report.error) || 'Nothing this game can run in this jar.');
    this.scroll = 0;
    this.busy = false;
    this.rebuild();
  }

  // Show the first `max` detail lines of a big list, then a count. The Export
  // report always names every file; the screen stays light for 1,000-entry jars.
  pushCapped(L, title, list, render, max = 60) {
    L.push('');
    L.push(title + ' (' + list.length + '):');
    for (const item of list.slice(0, max)) L.push('  ' + render(item));
    if (list.length > max) L.push('  … and ' + (list.length - max) + ' more; Export keeps every one in report.txt');
  }

  buildLines(r) {
    const L = [];
    if (r.kind === 'shader') {
      const s = r.shader;
      L.push((r.forge ? 'Forge jar: ' : 'Shader pack: ') + this.fileName);
      if (r.forge) {
        L.push('This is a Forge jar, not a Fabric mod. Only its shaders were imported.');
        L.push('Its Java code and its mod content cannot run in this game.');
        L.push('');
      }
      L.push(s.files + ' shader files. This game has its own shader pipeline (the same shaders/ folder Iris reads).');
      L.push('');
      L.push('Programs found: final ' + s.programs.final + ', composite ' + s.programs.composite + ', deferred ' + s.programs.deferred + ', geometry ' + s.programs.geometry + ', shadow ' + s.programs.shadow);
      L.push('Runs here: ' + (s.programs.final ? 'final, plus every composite stage our post chain can compile' : 'nothing (no final.fsh)'));
      L.push('');
      L.push('Ignored:');
      for (const i of s.ignored) L.push('  ' + i.path + ' — ' + i.reason);
      L.push('');
      L.push('Press Use pack to load it now. The Shaders screen shows what ran and what was skipped.');
      return L;
    }
    const mod = r.mod, rep = r.report || {};
    L.push('Fabric mod: ' + (mod ? mod.name + ' ' + mod.version : this.fileName));
    if (mod) {
      L.push('  id ' + mod.id + ', environment ' + mod.environment + (mod.environment === 'client' ? ' (client only: server code cannot run here)' : ''));
      const deps = Object.keys(mod.depends || {});
      if (deps.length) L.push('  depends on: ' + deps.join(', '));
    }
    L.push('');
    L.push('Came across: ' + (r.summary || 'nothing') + '.');
    if (r.summarySections && r.summarySections.length) {
      L.push('');
      L.push('What this jar cannot do here:');
      for (const sec of r.summarySections) L.push('  ' + sec.line);
    }
    if (rep.blocks && rep.blocks.length) {
      this.pushCapped(L, 'Blocks', rep.blocks, (b) => b.ns + ':' + b.name + '  (' + b.displayName + ')  <- ' + b.path);
    }
    if (rep.items && rep.items.length) {
      this.pushCapped(L, 'Items', rep.items, (i) => i.ns + ':' + i.name + '  (' + i.displayName + ')  <- ' + i.path);
    }
    if (rep.tags && rep.tags.files) {
      L.push('');
      L.push('Tags: ' + rep.tags.item + ' item tag files, ' + rep.tags.block + ' block tag files. Tag ingredients accept any item in the tag.');
    }
    if (rep.recipes && rep.recipes.length) {
      this.pushCapped(L, 'Recipes', rep.recipes, (x) => x.path + ' -> ' + (x.result.name || x.result.id) + ' x' + x.result.count);
    }
    if (rep.smelting && rep.smelting.length) {
      this.pushCapped(L, 'Smelting — put these in a furnace', rep.smelting, (x) => x.path + ' -> ' + (x.result.name || x.result.id) + ' x' + x.result.count + ' (' + x.cookTime + ' ticks)');
    }
    if (rep.loot && rep.loot.length) {
      this.pushCapped(L, 'Drops', rep.loot, (x) => x.path + ' -> ' + (x.drop.name || x.drop.id) + ' x' + x.drop.count);
    }
    if (rep.unsupported && rep.unsupported.length) {
      this.pushCapped(L, 'Not converted', rep.unsupported, (u) => u.path + ' — ' + u.reason, 100);
    }
    if (rep.ignored && rep.ignored.length) {
      L.push('');
      L.push('Ignored (' + rep.ignored.length + ' groups):');
      for (const g of rep.ignored) L.push('  ' + g.path + ' — ' + g.reason + ' (' + g.count + ' files)');
    }
    if (rep.notes && rep.notes.length) {
      L.push('');
      for (const n of rep.notes) L.push(n);
    }
    if (this.fpsBefore != null) {
      L.push('');
      L.push('FPS before the profile: ' + this.fpsBefore.toFixed(1) + (this.fpsAfter != null ? ', after: ' + this.fpsAfter.toFixed(1) : ''));
    }
    return L;
  }

  async install() {
    if (this.installing || !this.result || !this.result.source) return;
    this.installing = true;
    this.status = 'Installing…';
    this.rebuild();
    try {
      const line = '//mcjs-module ' + JSON.stringify(this.result.manifest) + '\n';
      const bytes = new TextEncoder().encode(line + this.result.source);
      await installBytes(this.result.manifest.id, bytes);
      this.status = 'Installed ' + this.result.manifest.name + '. Reloading to start it…';
      setTimeout(() => { try { location.reload(); } catch { /* headless */ } }, 900);
    } catch (e) {
      this.status = 'Install failed: ' + e.message;
      this.installing = false;
      this.rebuild();
    }
  }

  exportZip() {
    try {
      const bytes = packZip(this.result);
      const name = (this.result.manifest ? this.result.manifest.id : 'convert') + '-converted.zip';
      platform().saveFile(name, bytes, 'application/zip');
      this.status = 'Saved ' + name + ' (' + bytes.length + ' bytes).';
    } catch (e) {
      this.status = 'Export failed: ' + e.message;
    }
  }

  async useShaderPack() {
    this.busy = true;
    this.status = 'Loading the pack…';
    this.rebuild();
    try {
      const library = this.game.shaderLibrary || (this.game.shaderLibrary = new ShaderLibrary(this.game.shaderPack));
      const bytes = this.resultBytes;
      if (!bytes) throw new Error('The pack bytes are gone; pick the file again');
      await library.add(this.fileName, bytes);
      this.game.shaderPack.enabled = true;
      const report = this.game.shaderPack.pipelineReport;
      this.status = report
        ? 'Pack running. Stages: ' + (report.running.join(', ') || 'final') + (report.unsupported.length ? '; skipped ' + report.unsupported.length : '')
        : 'Pack loaded: ' + this.game.shaderPack.error;
    } catch (e) {
      this.status = 'Pack did not load: ' + (e && e.message ? e.message : e);
    }
    this.busy = false;
    this.rebuild();
  }

  applyProfile() {
    const settings = this.game.settings;
    this.fpsBefore = this.fps() || null;
    const applied = applySodiumProfile(settings);
    this.status = 'Profile on: ' + Object.entries(applied).map(([k, v]) => k + '=' + v).join(', ') + '. Walk a little, then check the FPS.';
    this.lines.push('');
    this.lines.push('Sodium-style profile applied: ' + JSON.stringify(applied));
    if (this.fpsBefore != null) this.lines.push('FPS before: ' + this.fpsBefore.toFixed(1));
    this.rebuild();
  }

  fps() {
    try {
      const g = this.game;
      if (typeof g.fps === 'number' && g.fps > 0) return g.fps;
      if (g.debug && typeof g.debug.fps === 'number') return g.debug.fps;
      const f = g.frames || g.frameCount;
      return typeof f === 'number' ? 0 : 0;
    } catch { return 0; }
  }

  renderContent(gui, mx, my) {
    const cx = this.width / 2;
    gui.textCentered('Convert a Fabric mod', cx, 8, 0xffffff, true);
    gui.textCentered('Put a real Fabric jar here. It becomes a mcjs pack, and the report says what came across.', cx, 22, 0xa0a0a0, false);
    if (!this.result) {
      let y = 52;
      const help = [
        'Pick .jar: a Fabric mod. Its blocks, items, recipes and drops are read from the jar itself.',
      'From URL: paste a link (Modrinth, CurseForge) and the page streams the jar in. No 25 MB limit.',
        'Pick shader .zip: an Iris shader pack. This game loads it through its own shader pipeline.',
        'Sodium and Iris jars are recognised: both are Java, so the report says what each one is and what can be done here.',
        'Nothing is uploaded. Everything happens in this tab, offline.',
      ];
      for (const line of help) {
        for (const wrapped of gui.font.wrap(line, this.width - 40)) { gui.text(wrapped, 20, y, 0xa0a0a0, false); y += 11; }
        y += 3;
      }
    } else {
      const top = 96, bottom = this.height - 54;
      const per = Math.max(1, Math.floor((bottom - top) / 9));
      const lx = 18;
      gui.rect(10, top - 4, this.width - 10, bottom, 0xff3f3f3f);
      gui.rect(12, top - 2, this.width - 12, bottom - 2, 0xff101010);
      const wrapped = this.lines.flatMap((line) => (line === '' ? [''] : gui.font.wrap(line, this.width - 34)));
      this.wrapped = wrapped;
      this.perLine = per;
      const maxScroll = Math.max(0, wrapped.length - per);
      if (this.scroll > maxScroll) this.scroll = maxScroll;
      let y = top;
      for (let i = this.scroll; i < Math.min(wrapped.length, this.scroll + per); i++, y += 9) {
        gui.text(wrapped[i], lx, y, 0xd0d0d0, false);
      }
    }
    if (this.status) {
      const lines = gui.font.wrap(this.status, this.width - 40);
      let y = this.height - 50;
      for (const line of lines.slice(0, 3)) { gui.textCentered(line, cx, y, 0xffffa0, false); y += 11; }
    }
  }

  mouseDown(mx, my, button) {
    if (super.mouseDown(mx, my, button)) return true;
    if (this.result && my > 92 && my < this.height - 54) { this.viewerFocus = true; return true; }
    return false;
  }

  wheel(d) {
    if (!this.result) return false;
    this.scroll = Math.max(0, this.scroll + (d > 0 ? -3 : 3));
    const per = this.perLine || Math.max(1, Math.floor((this.height - 54 - 96) / 9));
    const total = this.wrapped ? this.wrapped.length : this.lines.length;
    this.scroll = Math.min(Math.max(0, total - per), this.scroll);
    return true;
  }

  key(e) {
    if (this.result && (e.code === 'ArrowDown' || e.code === 'PageDown')) { this.wheel(-1); return true; }
    if (this.result && (e.code === 'ArrowUp' || e.code === 'PageUp')) { this.wheel(1); return true; }
    return super.key(e);
  }

  // The bytes are kept for "Use pack" (the shader library wants the zip).
  setResultBytes(bytes) { this.resultBytes = bytes; }
}

export default { FabricConvertScreen };
