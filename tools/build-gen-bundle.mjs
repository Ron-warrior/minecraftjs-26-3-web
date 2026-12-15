// build-gen-bundle.mjs — bundle gen-worker.js (+ worldgen + mcrs loader) into
// app/js/local/gen-bundle.js as a classic IIFE, with the wasm inlined.
//
// Runs two ways:
//   - In execute_js (agent worker has global `fs` + esm.sh access), like
//     build-wasm.mjs: eval this file via AsyncFunction.
//   - Directly under Node: `node tools/build-gen-bundle.mjs` — uses the local
//     esbuild plus node:fs, and writes the same output file.
//
// Steps:
//   1. esbuild-wasm bundle app/js/local/gen-worker.js (IIFE, no imports
//      left; loader.js gets inlined too).
//   2. Read the Rust core app/mcrs/pkg/mcjs_core.wasm (fallback mcrs_core.wasm)
//      -> base64, so the worker's chunk light runs the Rust lights_compute.
//   3. Prepend `globalThis.__MCRS_WASM_BYTES__="<b64>";` so loader.js
//      loadMcrs() instantiates without fetch (blob:/data: workers can't
//      fetch a relative URL).
//   4. Write app/js/local/gen-bundle.js.
let fsx = (typeof fs !== "undefined") ? fs : null;
let usesNode = false;
if (!fsx && typeof process !== "undefined") {
  const nf = await import("node:fs/promises");
  const { fileURLToPath } = await import("node:url");
  usesNode = true;
  const root = fileURLToPath(new URL("..", import.meta.url));
  fsx = {
    readFile: (p) => nf.readFile(root + p),
    readTextFile: async (p) => nf.readFile(root + p, "utf8"),
    stat: (p) => nf.stat(root + p),
    writeTextFile: (p, text) => nf.writeFile(root + p, text),
  };
}
// Rust core first, the hand-written WAT build as the fallback (loader.js does
// the same when it fetches instead of reading the inlined bytes).
let wasmBytes;
try {
  wasmBytes = await fsx.readFile("app/mcrs/pkg/mcjs_core.wasm");
} catch {
  try { wasmBytes = await fsx.readFile("app/mcrs/pkg/mcjs_core.wasm"); }
  catch { wasmBytes = await fsx.readFile("app/mcrs/pkg/mcrs_core.wasm"); }
}
let b64;
{
  // base64 without spreading huge arrays onto the stack
  let s = "";
  const CH = 8192;
  for (let i = 0; i < wasmBytes.length; i += CH) {
    s += String.fromCharCode.apply(null, wasmBytes.subarray(i, i + CH));
  }
  b64 = btoa(s);
}
let esbuild;
if (usesNode) {
  ({ default: esbuild } = await import("esbuild"));
} else {
  ({ default: esbuild } = await import("https://esm.sh/esbuild-wasm@0.21.5?bundle"));
  await esbuild.initialize({ wasmURL: "https://esm.sh/esbuild-wasm@0.21.5/esbuild.wasm" });
}

// Minimal fs-backed resolver: resolve relative imports against the importer,
// fall back to bare esm.sh only for http(s) (none expected here).
const ENTRY = "app/js/local/gen-worker.js";
function dirOf(p) { const i = p.lastIndexOf("/"); return i < 0 ? "" : p.slice(0, i); }
function norm(p) {
  const parts = [];
  for (const seg of p.split("/")) {
    if (seg === "" || seg === ".") continue;
    if (seg === "..") parts.pop();
    else parts.push(seg);
  }
  return parts.join("/");
}
async function exists(p) {
  try { await fsx.stat(p); return true; } catch { return false; }
}
async function resolveImport(importer, spec) {
  if (spec.startsWith("http://") || spec.startsWith("https://")) return { external: true, path: spec };
  if (spec.startsWith("./") || spec.startsWith("../") || spec.startsWith("/")) {
    const base = spec.startsWith("/") ? spec.slice(1) : norm(dirOf(importer) + "/" + spec);
    const cands = [base, base + ".js", base + "/index.js"];
    for (const c of cands) if (await exists(c)) return { path: c };
    throw new Error("unresolved " + spec + " from " + importer + " (tried " + cands.join(",") + ")");
  }
  throw new Error("bare import not supported in bundle: " + spec + " from " + importer);
}
const fsPlugin = {
  name: "ws-fs",
  setup(build) {
    build.onResolve({ filter: /.*/ }, async (args) => {
      if (args.kind === "entry-point") return { path: "/" + norm(args.path), namespace: "ws" };
      const r = await resolveImport(args.importer.replace(/^\//, ""), args.path);
      if (r.external) return { path: r.path, external: true };
      return { path: "/" + r.path, namespace: "ws" };
    });
    build.onLoad({ filter: /.*/, namespace: "ws" }, async (args) => {
      const p = args.path.replace(/^\//, "");
      const text = await fsx.readTextFile(p);
      return { contents: text, loader: p.endsWith(".json") ? "json" : "js" };
    });
  },
};
const result = await esbuild.build({
  entryPoints: [ENTRY],
  bundle: true,
  format: "iife",
  platform: "neutral",
  target: "es2022",
  minify: false,
  plugins: [fsPlugin],
  write: false,
});
if (!result.outputFiles || !result.outputFiles.length) throw new Error("esbuild produced no output");
let code = result.outputFiles[0].text;
const header = "globalThis.__MCRS_WASM_BYTES__=\"" + b64 + "\";\n";
await fsx.writeTextFile("app/js/local/gen-bundle.js", header + code);
const doneMsg = "gen-bundle.js built: " + (header.length + code.length) + " chars, wasm b64 " + b64.length;
console.log(doneMsg);
