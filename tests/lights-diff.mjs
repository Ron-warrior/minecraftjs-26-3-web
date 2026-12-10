// lights-diff.mjs — twin (loader.js) vs original chunkio fallback body.
const src = await fs.readTextFile("app/js/local/chunkio.js");
const start = src.indexOf("  // Fast path:");
const end = src.indexOf("  } catch {}");
const orig = (src.slice(0, start) + src.slice(end + "  } catch {}".length))
  .replace(/^export\s+/gm, "").replace(/^import .*$/gm, "");
const twinSrc = await fs.readTextFile("app/mcrs/loader.js");
const tweaked = twinSrc.replace(/^export\s+/gm, "");
const T = new Function(tweaked + "\nreturn { mcrsJs };")().mcrsJs;
const M = new Function("const blockDefs = {1:{opaque:true,emitLight:0,filterLight:0},50:{opaque:false,emitLight:14,filterLight:0}};\n" + orig + "\nreturn { computeLights };")();
let s = 0x12345678;
const rnd = () => (s = (s * 1664525 + 1013904223) >>> 0);
let pass = 0, fail = 0;
const bad = [];
for (let k = 0; k < 12; k++) {
  const secs = new Array(16).fill(null).map(() => {
    const a = new Uint16Array(4096);
    for (let i = 0; i < 4096; i++) { const r = rnd() % 100; a[i] = r < 50 ? 0 : r < 88 ? (1 << 4) : (50 << 4); }
    return (rnd() % 4 === 0) ? null : a;
  });
  const ref = M.computeLights(secs);
  const flat = new Uint16Array(65536);
  for (let q = 0; q < 16; q++) if (secs[q]) flat.set(secs[q], q * 4096);
  const opq = new Uint8Array(4096), emi = new Uint8Array(4096), flt = new Uint8Array(4096);
  opq[1] = 1; emi[50] = 14; flt.fill(15); flt[1] = 0; flt[50] = 0; // match stubbed defs
  const got = T.lightsCompute(flat, opq, emi, flt);
  let ok = true;
  for (let q = 0; q < 16 && ok; q++) {
    if (ref.sky[q].join(",") !== Array.from(got.sky.slice(q * 2048, q * 2048 + 2048)).join(",")) ok = false;
    if (ref.blk[q].join(",") !== Array.from(got.blk.slice(q * 2048, q * 2048 + 2048)).join(",")) ok = false;
  }
  if (ok) pass++; else { fail++; bad.push(k); }
}
return { pass, fail, bad };
