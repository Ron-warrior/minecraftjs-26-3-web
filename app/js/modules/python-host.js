// Python host for .py modules, via Pyodide. Pure: no game imports.
//
// Loading: uses globalThis.__mcPyodide when the host page injects one
// (preferred: the page stays offline-capable and version-consistent).
// Otherwise it dynamically imports Pyodide from the jsDelivr CDN; when
// offline that fails with a clear error.
//
// Python module ABI:
//   # mcjs-module {json manifest}          (first line, see module-types.js)
//   from mc_api import mc                  (the host writes this shim)
//   @mc.register("mc_activate")
//   def activate(api_json):                # api_json is a JSON string
//       ...
//   api.game() in JS  <->  mc.call_host("game", "{}") in Python
//       returns a JSON string; failures return {"__error": "..."}.
//
// The host writes every pack file into the Pyodide FS under /modules/<id>/,
// writes the mc_api shim, sets the `mc` global, then runs the entry file.

import { createBridge } from './bridge.js';

export const PYODIDE_CDN = 'https://cdn.jsdelivr.net/pyodide/v0.26.4/full/pyodide.mjs';

let pyodidePromise = null;

export async function getPyodide() {
  if (globalThis.__mcPyodide) return globalThis.__mcPyodide;
  if (pyodidePromise) return pyodidePromise;
  pyodidePromise = (async () => {
    let mod;
    try {
      mod = await import(/* @vite-ignore */ PYODIDE_CDN);
    } catch (e) {
      pyodidePromise = null;
      throw new Error('Python modules need Pyodide, and it could not be loaded (' + ((e && e.message) || e) + '). Connect to the internet once, or have the page set window.__mcPyodide.');
    }
    const loadPyodide = mod.loadPyodide || mod.default;
    if (typeof loadPyodide !== 'function') throw new Error('Pyodide CDN did not export loadPyodide');
    const py = await loadPyodide({ indexURL: new URL('./', PYODIDE_CDN).href });
    globalThis.__mcPyodide = py;
    return py;
  })();
  return pyodidePromise;
}

// The Python-side shim written to /modules/<id>/mc_api.py.
// `mc` wraps host calls: mc.call_host(name, json) -> json string.
// `@mc.register("mc_activate")` stores the function into _REGISTRY; the
// host bridge reads it back through mc_dispatch(name, json).
const MC_API_SOURCE = `
import json as _json

class _MC:
    def __init__(self):
        self._registry = {}
        self._host_call = None  # set by the host: fn(name, json) -> json (async)
        self._host_call_sync = None  # sync twin for sync handlers

    def register(self, name):
        def deco(fn):
            self._registry[name] = fn
            return fn
        return deco

    def call_host(self, name, payload):
        # Synchronous: the host answers in the same tick through the
        # sync bridge (hostCallSync). Every built-in makeBridge handler
        # (chat/log/sound/storage/world/player/now/game) completes
        # immediately. If a custom handler returns a Promise, this
        # returns an __error JSON string instead of silently discarding
        # it; use await mc.call_host_async(...) for such handlers.
        if isinstance(payload, (dict, list)):
            payload = _json.dumps(payload)
        if payload is None:
            payload = "null"
        if self._host_call_sync is not None:
            return self._host_call_sync(name, payload)
        # Fallback for hosts without the sync twin: the async reply is a
        # JsPromise; unwrap it if Pyodide already resolved it, else error.
        reply = self._host_call(name, payload)
        if hasattr(reply, "then"):
            return _json.dumps({"__error": "mc.call_host: host reply pending; use await mc.call_host_async(...)"})
        return reply

    async def call_host_async(self, name, payload):
        # Awaited twin for genuinely async host handlers.
        if isinstance(payload, (dict, list)):
            payload = _json.dumps(payload)
        if payload is None:
            payload = "null"
        reply = self._host_call(name, payload)
        if hasattr(reply, "then"):
            reply = await reply
        return reply

    def host_call_json(self, name, payload):
        reply = self.call_host(name, payload)
        data = _json.loads(reply)
        if isinstance(data, dict) and "__error" in data:
            raise RuntimeError(data["__error"])
        return data

mc = _MC()

def mc_dispatch(name, json_text):
    fn = mc._registry.get(name)
    if fn is None:
        raise KeyError("no such module function: " + str(name))
    return fn(json_text)
`;

// loadPythonModule(entrySource, files, bridge)
//   entrySource: entry file text (the .py source; also written to the FS)
//   files:       Map<path, Uint8Array> of extra pack files, or null
//   bridge:      optional bridge (created when omitted)
// Returns {activate(api), call(fn,...args), dispose(), pyodide}
export async function loadPythonModule(entrySource, files, bridge) {
  const py = await getPyodide();
  const host = bridge || createBridge({
    name: 'python',
    call: async (fnName, ...args) => {
      const argJson = args.length <= 1
        ? (args[0] === undefined ? 'null' : typeof args[0] === 'string' ? args[0] : JSON.stringify(args[0]))
        : JSON.stringify(args);
      return py.globals.get('mc_dispatch')(fnName, argJson);
    },
  });

  const fs = py.FS;
  const writeFile = (path, data) => {
    const dir = path.slice(0, path.lastIndexOf('/'));
    if (dir) { try { fs.mkdirTree(dir); } catch {} }
    fs.writeFile(path, data);
  };

  // Shim first so the entry can import it, then every pack file.
  writeFile('/modules/mc_api.py', MC_API_SOURCE);
  if (files) {
    for (const [name, data] of files) {
      if (name === 'mc_api.py') continue;
      writeFile('/modules/' + name.replace(/^\.\//, ''), data);
    }
  }

  // Wire mc.call_host -> bridge.hostCall (string in, string out). The sync
  // twin runs handlers that complete immediately (all makeBridge handlers);
  // the async one is the fallback for genuinely async handlers.
  py.globals.set('__mc_host_call', (name, payload) => host.hostCall(name, payload));
  py.globals.set('__mc_host_call_sync', (name, payload) =>
    (host.hostCallSync ? host.hostCallSync(name, payload) : host.hostCall(name, payload)));
  await py.runPythonAsync(`
import sys
if "/modules" not in sys.path:
    sys.path.insert(0, "/modules")
from mc_api import mc, mc_dispatch
mc._host_call = __mc_host_call
mc._host_call_sync = __mc_host_call_sync
`);

  // The bridge dispatcher for JS -> Python calls.
  const dispatch = py.globals.get('mc_dispatch');

  const call = async (fnName, ...args) => {
    // Python helpers take one JSON text argument. The glue passes a JSON
    // string already; encoding it again would make Python's json.loads
    // yield a str and crash on .get(). Pass strings through verbatim.
    const argJson = args.length <= 1
      ? (args[0] === undefined ? 'null' : typeof args[0] === 'string' ? args[0] : JSON.stringify(args[0]))
      : JSON.stringify(args);
    const reply = dispatch(fnName, argJson);
    const v = JSON.parse(reply);
    if (v && typeof v === 'object' && '__error' in v) throw new Error(v.__error);
    return v;
  };

  host.register({
    mc_activate: (api) => call('mc_activate', api),
    // Register python functions under their names too, when present.
  });

  return {
    pyodide: py,
    bridge: host,
      async activate(api) {
      // Run the entry source in Pyodide globals. It registers functions via
      // the mc shim; the decorator style needs the module namespace, so run
      // with a dict and then copy registered names into the call table.
      py.globals.set('__mc_entry_source', entrySource);
      await py.runPythonAsync(`
import builtins
_ns = {"__name__": "__main__", "__builtins__": builtins}
exec(compile(__mc_entry_source, "main.py", "exec"), _ns)
`);
      // The entry may be a full module (it registers mc_activate itself and
      // may already be live) or a helper pack (glue loads it only to call
      // its functions, e.g. py_sun). Run its activator when present; a
      // helper without mc_activate is ready as soon as it is exec'd.
      try {
        return await call('mc_activate', api == null ? null : api);
      } catch (e) {
        if (e && /no such module function: mc_activate/.test(String(e.message || e))) return null;
        throw e;
      }
    },
    call,
    dispose() {
      try { py.globals.delete('mc_dispatch'); } catch {}
    },
  };
}
