// Host <-> module call bridge. Pure: no imports, no game code.
//
// ABI (all languages speak this):
//   - The module exports one entry point the host calls first:
//       activate(api)   (JavaScript / glue)
//       mc_activate     (wasm glue and Python register the same name)
//     Python registers it with @mc.register("mc_activate").
//   - The module calls host functions through bridge.call / host.<name>
//     in Python:  mc.call_host("name", json) -> json string
//     in wasm glue: the JS function hostCall(name, json) -> json string.
//   - Values crossing the bridge must be structured-cloneable (strings,
//     numbers, plain objects/arrays, Uint8Array). Binary data travels as
//     base64 text inside a {__u8: "..."} wrapper (see toJSONable).

// ------------------------------------------------------------------ base64

export function bytesToBase64(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let bin = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < b.length; i += CHUNK) {
    bin += String.fromCharCode.apply(null, b.subarray(i, i + CHUNK));
  }
  return btoa(bin);
}

export function base64ToBytes(text) {
  const bin = atob(String(text));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

// toJSONable(v): Uint8Array -> {__u8: base64}; arrays and plain objects are
// walked recursively. Other structured-cloneable values pass through.
export function toJSONable(v) {
  if (v instanceof Uint8Array) return { __u8: bytesToBase64(v) };
  if (Array.isArray(v)) return v.map(toJSONable);
  if (v && typeof v === 'object') {
    const out = {};
    for (const k of Object.keys(v)) out[k] = toJSONable(v[k]);
    return out;
  }
  return v;
}

// fromJSONable(v): inverse of toJSONable. A plain object with a single
// __u8 string key becomes a Uint8Array again.
export function fromJSONable(v) {
  if (Array.isArray(v)) return v.map(fromJSONable);
  if (v && typeof v === 'object') {
    const keys = Object.keys(v);
    if (keys.length === 1 && keys[0] === '__u8' && typeof v.__u8 === 'string') {
      return base64ToBytes(v.__u8);
    }
    const out = {};
    for (const k of keys) out[k] = fromJSONable(v[k]);
    return out;
  }
  return v;
}

// ------------------------------------------------------------------ bridge
//
// createBridge({call, name}) -> bridge
//   call(fnName, ...args)  host -> module: invoke a module function.
//                          `call` is supplied by the host for the loaded
//                          language (JS exports, wasm glue, Pyodide).
//   name                   label for error messages.
//
// bridge.call(fnName, ...args) -> Promise<result>
// bridge.on(fnName, fn)        module -> host handler registration.
//                              Handlers may return a value or a Promise;
//                              errors become rejected calls, never throws
//                              across the boundary.
// bridge.register(exports)     register a plain object whose function
//                              properties become callable module functions.
// bridge.hostCall(name, json)  the string-in/string-out form the wasm glue
//                              and Python use: parses json, runs the
//                              handler, returns a JSON string (or the
//                              string 'null' results). Never throws:
//                              failures return JSON {__error: message}.
// bridge.hostCallSync(name, json)  sync twin for Pyodide's sync callbacks:
//                              handlers must complete without awaiting.
export function createBridge(opts = {}) {
  const hostCallImpl = typeof opts.call === 'function' ? opts.call : null;
  const label = opts.name || 'module';
  const handlers = new Map();   // name -> host handler (module may call)
  const functions = new Map();  // name -> module function (host may call)

  const bridge = {
    async call(fnName, ...args) {
      const fn = functions.get(fnName);
      if (fn) return await fn(...args.map(toJSONable));
      if (hostCallImpl) {
        // Language hosts expose their own dispatcher (e.g. Pyodide globals).
        const r = await hostCallImpl(fnName, ...args);
        return fromJSONable(r);
      }
      throw new Error(`${label}: no such module function: ${fnName}`);
    },

    on(fnName, fn) {
      if (typeof fn !== 'function') throw new Error(`${label}: handler ${fnName} is not a function`);
      handlers.set(fnName, fn);
      return bridge;
    },

    register(exports) {
      if (!exports || typeof exports !== 'object') throw new Error(`${label}: register() needs an exports object`);
      for (const k of Object.keys(exports)) {
        if (typeof exports[k] === 'function') functions.set(k, exports[k]);
      }
      // Common alternate entry name: treat activate and mc_activate as one.
      if (exports.activate && !exports.mc_activate) functions.set('mc_activate', exports.activate);
      if (exports.mc_activate && !exports.activate) functions.set('activate', exports.mc_activate);
      return bridge;
    },

    has(fnName) { return functions.has(fnName) || !!hostCallImpl; },
    hasHandler(fnName) { return handlers.has(fnName); },

    async hostCall(name, jsonText) {
      try {
        const fn = handlers.get(name);
        if (!fn) return JSON.stringify({ __error: `${label}: no host handler: ${name}` });
        let arg = null;
        if (jsonText != null && jsonText !== '') arg = fromJSONable(JSON.parse(jsonText));
        const result = await fn(arg);
        return JSON.stringify(toJSONable(result === undefined ? null : result));
      } catch (e) {
        return JSON.stringify({ __error: String((e && e.message) || e) });
      }
    },

    // Synchronous form for callers that cannot await (Pyodide's sync
    // Python -> JS callbacks; the mc shim calls this). Works only when
    // the handler itself completes synchronously; an async handler (one
    // returning a Promise) yields an __error reply instead of a pending
    // Promise object leaking into Python as a bogus value.
    hostCallSync(name, jsonText) {
      try {
        const fn = handlers.get(name);
        if (!fn) return JSON.stringify({ __error: `${label}: no host handler: ${name}` });
        let arg = null;
        if (jsonText != null && jsonText !== '') arg = fromJSONable(JSON.parse(jsonText));
        const result = fn(arg);
        if (result && typeof result.then === 'function') {
          return JSON.stringify({ __error: `${label}: host handler ${name} is async; Python sync calls need a sync handler` });
        }
        return JSON.stringify(toJSONable(result === undefined ? null : result));
      } catch (e) {
        return JSON.stringify({ __error: String((e && e.message) || e) });
      }
    },

    // The object handed to glue/Python as `host` / `mc`.
    hostObject() {
      // host.<name>(arg) -> Promise, for JS glue.
      const host = new Proxy({}, {
        get(_t, prop) {
          if (typeof prop !== 'string') return undefined;
          return (arg) => bridge.hostCall(
            prop,
            JSON.stringify(toJSONable(arg === undefined ? null : arg)),
          ).then((text) => {
            const v = JSON.parse(text);
            if (v && typeof v === 'object' && '__error' in v) throw new Error(v.__error);
            return fromJSONable(v);
          });
        },
      });
      return host;
    },
  };

  return bridge;
}
