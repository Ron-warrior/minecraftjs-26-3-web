// GuiEditSign (26.3: front and back sign text, hanging-sign layout)
import { tr } from '../i18n.js';
import { Screen } from './manager.js';
import { Button } from '../widgets.js';
import { C } from '../../protocol/packets.js';
import { hangingSignWood263, hangingSignTextColor263 } from '../../world/bookshelfSigns263.js';

export class SignEditScreen extends Screen {
  constructor(game, pos, side = 'front') {
    super(game);
    this.pos = pos;
    if (side && typeof side === 'object') side = side.side || 'front';
    const requestedSide = String(side || 'front').toLowerCase() === 'back' ? 'back' : 'front';
    const key = pos.x + ',' + pos.y + ',' + pos.z;
    const mapLines = game.tileRenderer && game.tileRenderer.signs && game.tileRenderer.signs.get(key);
    const tile = game.tileRenderer && game.tileRenderer.tiles && game.tileRenderer.tiles.get(key);
    this.isHanging = !!(tile && tile.type === 'hanging_sign') || (requestedSide === 'back' && (!tile || !tile.type));
    this.side = this.isHanging && requestedSide === 'back' ? 'back' : 'front';
    this.wood = this.isHanging ? (hangingSignWood263((tile && tile.name) || '') || 'oak') : null;
    const existing = mapLines;
    const frontLines = Array.isArray(existing) ? existing.slice(0, 4).map((l) => String(l ?? '')) : null;
    let seed = frontLines;
    if (seed === null && tile && Array.isArray(tile.lines)) seed = tile.lines.slice(0, 4).map((l) => String(l ?? ''));
    if (this.isHanging && tile && tile.hangingData && tile.hangingData[this.side] && Array.isArray(tile.hangingData[this.side].lines)) {
      seed = tile.hangingData[this.side].lines.slice(0, 4).map((l) => String(l ?? ''));
    }
    this.lines = Array.isArray(seed) ? seed.slice(0, 4).map((l) => String(l ?? '')) : ['', '', '', ''];
    while (this.lines.length < 4) this.lines.push('');
    this.line = 0;
    this.counter = 0;
    this.lineLimit = this.isHanging ? 60 : 90;
    this.lineHeight = this.isHanging ? 9 : 10;
    this.textSide = this.isHanging && tile && tile.hangingData ? tile.hangingData[this.side] : null;
  }

  init() {
    this.buttons.push(new Button(0, this.width / 2 - 100, this.height / 4 + 120, 200, 20, tr('gui.done'), () => this.close()));
  }

  tick() { this.counter++; }

  // Switch the edited side (hanging signs have front and back text). Normal
  // signs keep the legacy front-only screen.
  setSide(side) {
    if (!this.isHanging) { this.side = 'front'; return false; }
    const next = String(side || 'front').toLowerCase() === 'back' ? 'back' : 'front';
    if (next === this.side) return false;
    this.side = next;
    const key = this.pos.x + ',' + this.pos.y + ',' + this.pos.z;
    const tile = this.game.tileRenderer && this.game.tileRenderer.tiles && this.game.tileRenderer.tiles.get(key);
    const data = tile && tile.hangingData && tile.hangingData[next];
    this.textSide = data || null;
    const lines = data && Array.isArray(data.lines) ? data.lines.slice(0, 4).map((l) => String(l ?? '')) : ['', '', '', ''];
    this.lines = lines;
    while (this.lines.length < 4) this.lines.push('');
    this.line = 0;
    return true;
  }

  key(e) {
    if (e.code === 'ArrowUp') { this.line = (this.line + 3) % 4; return true; }
    if (e.code === 'ArrowDown' || e.code === 'Enter' || e.code === 'NumpadEnter') { this.line = (this.line + 1) % 4; return true; }
    if (e.code === 'Backspace') { this.lines[this.line] = this.lines[this.line].slice(0, -1); return true; }
    if (e.code === 'Escape') { this.close(); return true; }
    return false;
  }

  char(c) {
    if (c < ' ' || c === '§') return false;
    const t = this.lines[this.line] + c;
    const fits = this.isHanging ? this.gui.textWidth(t) <= 60 : this.gui.textWidth(t) <= 90;
    if (fits) this.lines[this.line] = t;
    return true;
  }

  onClose() {
    if (typeof this.game.sendUpdateSign === 'function') {
      this.game.sendUpdateSign(this.pos.x, this.pos.y, this.pos.z, this.lines, this.side);
    } else {
      // Old-client fallback: legacy 1.8 update_sign (front only, four JSON lines).
      this.game.send(C.updateSign(this.pos.x, this.pos.y, this.pos.z, this.lines));
    }
    if (this.game.tileRenderer) this.game.tileRenderer.setSign(this.pos, this.lines.slice(), this.side);
  }

  renderContent(gui) {
    gui.textCentered(tr(this.isHanging ? 'hanging_sign.edit' : 'sign.edit') + ':', this.width / 2, 40, 0xffffff);
    const cx = this.width / 2;
    let x0, y0, textY, step, textColor = 0x000000;
    if (this.isHanging) {
      // HangingSignEditScreen: 16x16 gui/hanging_signs/<wood>.png scaled 4.5.
      const w = 72, h = 72;
      x0 = cx - w / 2; y0 = 78;
      const tex = gui.tex('gui/hanging_signs/' + (this.wood || 'oak') + '.png');
      if (tex) gui.drawImage(tex, 0, 0, 16, 16, x0, y0, w, h);
      else gui.rect(x0, y0, x0 + w, y0 + h, 0xff9c7c4c);
      textY = y0 + 23; step = 10;
      textColor = hangingSignTextColor263(this.textSide || {});
    } else {
      // SignEditScreen board preview
      const w = 104, h = 56;
      x0 = cx - w / 2; y0 = 70;
      const tex = gui.tex('entity/sign.png');
      if (tex) gui.drawImage(tex, 2 * tex.width / 64, 2 * tex.height / 32, 24 * tex.width / 64, 12 * tex.height / 32, x0, y0, w, h);
      else gui.rect(x0, y0, x0 + w, y0 + h, 0xff9c7c4c);
      textY = y0 + 6; step = 11;
    }
    for (let i = 0; i < 4; i++) {
      let s = this.lines[i];
      if (i === this.line && Math.floor(this.counter / 6) % 2 === 0) s = '> ' + s + ' <';
      gui.textCentered(s, cx, textY + i * step, textColor, false);
    }
  }
}
