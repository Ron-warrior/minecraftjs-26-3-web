// worker-bundle.js — boot a module worker from a same-origin blob graph.
//
// Why: `new Worker(url)` is same-origin-only (no CORS mode), but the editor
// serves game files cross-origin to the page (https://perchance.org files
// vs the https://<id>.perchance.org page), so a direct worker URL throws and
// MeshPool silently falls back to the in-thread LocalMeshWorker. fetch() IS
// CORS-open, so fetch every module in the entry's static import closure,
// rewrite relative specifiers to blob: URLs, and boot from the entry blob —
// the same trick the gen workers use, generalized (recursive, cycle-safe:
// the promise cache means A->B->A resolves to a real module graph, not a
// concatenation, so circular imports keep working).
const IMPORT_RE = /(^|[^.'"`\w$])(import\s+(?:[^'"]*?\sfrom\s+)?|export\s+[^'"]*?\sfrom\s+)(['"])(\.[^'"]*)\3/g;
const PH = (i) => '__WORKERBUNDLEBLOB_' + i + '__';
const PH_RE = /__WORKERBUNDLEBLOB_(\d+)__/g;

export async function bundleWorkerModule(entryUrl) {
  const abs = (spec, base) => new URL(spec, base).href;
  const textCache = new Map();
  const blobCache = new Map();
  const getText = (url) => {
    if (!textCache.has(url)) textCache.set(url, fetch(url).then((r) => {
      if (!r.ok) throw new Error('worker-bundle fetch ' + r.status + ' ' + url);
      return r.text();
    }));
    return textCache.get(url);
  };
  async function conv(url) {
    if (blobCache.has(url)) return blobCache.get(url);
    const p = (async () => {
      const src = await getText(url);
      if (src.includes('import.meta')) throw new Error('worker-bundle: import.meta in ' + url);
      const deps = [];
      const staged = src.replace(IMPORT_RE, (m, pre, kw, q, spec) => {
        deps.push(spec);
        return pre + kw + q + PH(deps.length - 1) + q;
      });
      const urls = await Promise.all(deps.map((d) => conv(abs(d, url))));
      const out = staged.replace(PH_RE, (_, i) => urls[+i]);
      return URL.createObjectURL(new Blob([out], { type: 'text/javascript' }));
    })();
    blobCache.set(url, p);
    return p;
  }
  return conv(entryUrl);
}
