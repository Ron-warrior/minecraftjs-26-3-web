// mc-boot.js — ownership gate -> bundled native 26.3 assets (Mojang CDN
// fallback when the bundled assets are absent) -> MinecraftJS client boot.
// The client (GPL-3.0, app/LICENSE-MinecraftJS) runs unmodified apart
// from the two-line source hook in js/main.js.

import { buildSource } from "./adapter/mojang-source.js";
import { LATEST_VERSION } from "./adapter/mc-versions.js";
import { createLocalAssetSource } from "./js/asset-source.js";

const $ = (id) => document.getElementById(id);

function setProgress(pct, label) {
  const bar = $("loading-bar"), txt = $("loading-text");
  if (bar) bar.style.width = Math.round(pct * 100) + "%";
  if (txt && label) txt.textContent = label;
}

// Single-mode: always boots the latest (built on the 1.8.9 base, no legacy
// support, no ?v switch). A stale mc-version key from the old dual-mode is
// cleared so old bookmarks do not stick.
function pickVersion() {
  try { localStorage.removeItem("mc-version"); } catch {}
  return LATEST_VERSION;
}

async function boot() {
  const root = window.MCRoot || {};
  if (!root.kv) throw new Error("kv-plugin import missing — the game cannot cache Mojang assets without it");
  const version = pickVersion();
  const showPct = (p) => {
    if (p.total) setProgress(0.02 + 0.96 * Math.min(1, p.done / p.total), p.label);
    else setProgress(0.5, p.label);
  };
  showPct({ label: `Loading bundled Minecraft ${version} assets…`, done: 0, total: 1 });
  let source = null;
  try { source = await createLocalAssetSource("assets/"); } catch (e) { console.warn("bundled assets unavailable:", e); }
  if (source) {
    showPct({ label: `Using bundled Minecraft ${version} assets`, done: 1, total: 1 });
  } else {
    showPct({ label: `Contacting Mojang CDN (Minecraft ${version})…`, done: 0, total: 1 });
    source = await buildSource(root, showPct, version);
  }
  globalThis.__mcjsAssetSource = source;
  globalThis.__mcjsVersion = version;
  // Single-mode: the modern game boots on 26.3 assets. The engine underneath
  // is the 1.8.9 base evolved to modern data (flattened states via
  // mc263-states.json, paletted chunks, -64..384 height) — no legacy path.
  setProgress(1, "Starting…");
  await import("./js/main.js");
}

if (document.readyState !== "loading") start();
else window.addEventListener("DOMContentLoaded", start);

async function start() {
  // Headless parity audit: example.com/#audit runs the checks without booting the game
  if ((location.hash || "").includes("audit")) {
    $("loading").style.display = "";
    try {
      const { runAudit } = await import("./adapter/audit.js");
      const { passed, total } = await runAudit(window.MCRoot || {}, (m) => {
        const t = $("loading-text"); if (t) t.textContent = m;
      });
      document.title = `audit ${passed}/${total}`;
    } catch (e) {
      console.error(e);
      const t = $("loading-text"); if (t) t.textContent = "audit failed: " + (e.message || e);
    }
    return;
  }
  // Ownership gate
  if (localStorage.getItem("mc-own") === "yes") {
    $("ownGate").hidden = true;
    boot().catch((e) => {
      console.error(e);
      setProgress(1, "Failed: " + (e.message || e).toString().slice(0, 220));
    });
    return;
  }
  $("loading").style.display = "none";
  $("ownGate").hidden = false;
  $("ownChk").addEventListener("change", (e) => { $("ownBtn").disabled = !e.target.checked; });
  $("ownBtn").addEventListener("click", () => {
    localStorage.setItem("mc-own", "yes");
    $("ownGate").hidden = true;
    $("loading").style.display = "";
    boot().catch((e) => {
      console.error(e);
      setProgress(1, "Failed: " + (e.message || e).toString().slice(0, 220));
    });
  });
}
