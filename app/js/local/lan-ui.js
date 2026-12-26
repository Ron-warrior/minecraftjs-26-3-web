// DOM panel for the LAN handshake. The codes are long, so they live in a real
// textarea (select, copy, paste) instead of the game canvas.
export function lanPanel({ title, lines = [], code = '', codeLabel = 'Code', input = '', inputLabel = '', fields = [], buttons = [], onClose = null }) {
  const old = document.getElementById('lan-panel');
  if (old) old.remove();
  let closed = false;
  const finish = () => { if (closed) return; closed = true; try { onClose && onClose(); } catch {} };
  const host = document.createElement('div');
  host.id = 'lan-panel';
  host.style.cssText = 'position:fixed;inset:0;z-index:99999;background:rgba(0,0,0,.55);display:flex;align-items:center;justify-content:center;font:14px monospace;';
  const box = document.createElement('div');
  box.style.cssText = 'background:#1d1d1d;border:2px solid #555;color:#eee;padding:16px;width:min(680px,92vw);max-height:90vh;overflow:auto;';
  host.appendChild(box);
  const h = document.createElement('div');
  h.textContent = title;
  h.style.cssText = 'font-size:18px;margin-bottom:8px;color:#fff;';
  box.appendChild(h);
  for (const line of lines) {
    const p = document.createElement('div');
    p.textContent = line;
    p.style.cssText = 'color:#aaa;margin:2px 0;line-height:1.35;';
    box.appendChild(p);
  }
  const status = document.createElement('div');
  status.style.cssText = 'margin:8px 0;color:#ffd479;min-height:18px;';
  box.appendChild(status);

  let codeArea = null;
  if (code || codeLabel) {
    if (codeLabel) {
      const l = document.createElement('div');
      l.textContent = codeLabel;
      l.style.cssText = 'margin-top:8px;color:#ccc;';
      box.appendChild(l);
    }
    codeArea = document.createElement('textarea');
    codeArea.value = code;
    codeArea.readOnly = true;
    codeArea.style.cssText = 'width:100%;height:120px;background:#0b0b0b;color:#9fe;border:1px solid #444;font:12px monospace;margin-top:4px;';
    box.appendChild(codeArea);
    const copy = document.createElement('button');
    copy.textContent = 'Copy code';
    copy.onclick = async () => {
      try { await navigator.clipboard.writeText(codeArea.value); copy.textContent = 'Copied'; }
      catch { codeArea.select(); document.execCommand && document.execCommand('copy'); copy.textContent = 'Copied'; }
      setTimeout(() => { copy.textContent = 'Copy code'; }, 1500);
    };
    box.appendChild(copy);
  }
  const fieldAreas = {};
  for (const f of Array.isArray(fields) ? fields : []) {
    if (!f || !f.key) continue;
    const l = document.createElement('div');
    l.textContent = f.label || f.key;
    l.style.cssText = 'margin-top:10px;color:#ccc;';
    box.appendChild(l);
    const area = document.createElement(f.multiline ? 'textarea' : 'input');
    if (!f.multiline) area.type = f.type || 'text';
    if (f.multiline) area.rows = f.rows || 3;
    area.value = f.value == null ? '' : String(f.value);
    if (f.placeholder) area.placeholder = f.placeholder;
    area.style.cssText = f.multiline
      ? 'width:100%;box-sizing:border-box;height:' + ((f.rows || 3) * 18) + 'px;background:#0b0b0b;color:#9fe;border:1px solid #444;font:12px monospace;margin-top:4px;'
      : 'width:100%;box-sizing:border-box;background:#0b0b0b;color:#9fe;border:1px solid #444;font:13px monospace;padding:5px;margin-top:4px;';
    area.onkeydown = (e) => { e.stopPropagation && e.stopPropagation(); };
    box.appendChild(area);
    fieldAreas[f.key] = area;
  }
  let inputArea = null;
  if (input !== null && inputLabel !== undefined) {
    const l = document.createElement('div');
    l.textContent = inputLabel;
    l.style.cssText = 'margin-top:10px;color:#ccc;';
    box.appendChild(l);
    inputArea = document.createElement('textarea');
    inputArea.value = input;
    inputArea.placeholder = 'Paste the code here';
    inputArea.style.cssText = 'width:100%;height:90px;background:#0b0b0b;color:#9fe;border:1px solid #444;font:12px monospace;margin-top:4px;';
    box.appendChild(inputArea);
  }
  const row = document.createElement('div');
  row.style.cssText = 'display:flex;gap:8px;flex-wrap:wrap;margin-top:12px;';
  box.appendChild(row);
  document.body.appendChild(host);

  const api = {
    close() { finish(); host.remove(); },
    hide() { host.remove(); },
    isOpen() { return !closed && host.isConnected; },
    setStatus(text, color) { status.textContent = text || ''; if (color) status.style.color = color; },
    setCode(text) { if (codeArea) codeArea.value = text; },
    getInput() { return inputArea ? inputArea.value : ''; },
    getField(key) { return fieldAreas[key] ? fieldAreas[key].value : ''; },
    setField(key, value) { if (fieldAreas[key]) fieldAreas[key].value = value == null ? '' : String(value); },
    addButton(label, onClick) {
      const b = document.createElement('button');
      b.textContent = label;
      b.style.cssText = 'padding:6px 12px;';
      b.onclick = () => onClick(api);
      row.appendChild(b);
      return b;
    },
  };
  for (const b of buttons) api.addButton(b.label, b.onClick);
  return api;
}
