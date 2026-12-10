// lights-debug.mjs — first-diff between twin and original fallback.
const src = await fs.readTextFile("app/js/local/chunkio.js");
const start = src.indexOf("  // Fast path:");
const end = src.indexOf("  } catch {}");
const orig = (src.slice(0, start) + src.slice(end + "  } catch {}".length))
  .replace(/^export\s+/gm, "").replace(/^import .*$/gm, "");
const twinSrc = await fs.readTextFile("app/mcrs/loader.js");
const T = new Function(twinSrc.replace(/^export\s+/gm, "") + "\nreturn { mcrsJs };")().mcrsJs;
const M = new Function("const blockDefs = {1:{opaque:true,emitLight:0,filterLight:0},50:{opaque:false,emitLight:14,filterLight:0}};\n" + orig + "\nreturn { computeLights };")();
// tiny deterministic case: stone floor y=0 + torch (0,1,0)
const secs = new Array(16).fill(null).map(() => new Uint16Array(4096));
secs[0] = new Uint16Array(4096);
for (let x = 0; x < 16; x++) for (let z = 0; z < 16; z++) secs[0][(z << 4) | x] = 1 << 4;
secs[0][256] = 50 << 4;
const ref = M.computeLights(secs);
const flat = new Uint16Array(65536);
for (let q = 0; q < 16; q++) if (secs[q]) flat.set(secs[q], q * 4096);
const opq = new Uint8Array(4096), emi = new Uint8Array(4096), flt = new Uint8Array(4096);
opq[1] = 1; emi[50] = 14; flt.fill(15); flt[1] = 0; flt[50] = 0;
const got = T.lightsCompute(flat, opq, emi, flt);
const out = {};
for (let q = 0; q < 16; q++) {
  const rs = ref.sky[q], gs = got.sky.slice(q * 2048, q * 2048 + 2048);
  for (let i = 0; i < 2048; i++) {
    if (rs[i] !== gs[i]) { out.sky = { sec: q, i, ref: rs[i], got: gs[i] }; q = 99; break; }
  }
}
for (let q = 0; q < 16; q++) {
  const rb = ref.blk[q], gb = got.blk.slice(q * 2048, q * 2048 + 2048);
  for (let i = 0; i < 2048; i++) {
    if (rb[i] !== gb[i]) { out.blk = { sec: q, i, ref: rb[i], got: gb[i] }; q = 99; break; }
  }
}
out.refSky0 = Array.from(ref.sky[0].slice(0, 4));
out.gotSky0 = Array.from(got.sky.slice(0, 4));
out.refBlk128 = ref.blk[0][128];
out.gotBlk128 = got.blk[128];
return out;
