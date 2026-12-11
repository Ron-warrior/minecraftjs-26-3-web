// capture-777.js — 777 corpus coverage runner (browser-runnable, no network).
//
// Feeds corpus samples through the exact-777 decoders and reports which
// packet ids decode, which are unknown, and which throw. Adding a decoder
// means adding its sample here first (red -> green), never asserting from
// 766 memory.

import { Reader } from "../protocol/buffer.js";
import { PLAY_CLIENT_IDS, CONFIG_CLIENT_IDS } from "../protocol/proto-modern.js";
import { decodeConfig777 } from "../protocol/config-session-777.js";
import { decodeModernPlay } from "../protocol/proto-modern.js";
import { decodePlay777, playName777 } from "../protocol/play-codec-777.js";

const hex = (s) => Uint8Array.from(s.match(/../g).map((b) => parseInt(b, 16)));

export function runCoverage(samples) {
  const playIds = new Map(Object.entries(PLAY_CLIENT_IDS).map(([n, id]) => [id, n]));
  const cfgIds = new Map(Object.entries(CONFIG_CLIENT_IDS).map(([n, id]) => [id, n]));
  const report = { play: {}, config: {}, errors: [] };
  for (const s of samples) {
    try {
      if (s.state === "play") {
        const name = playName777(s.id);
        let decoded;
        try {
          decoded = decodeModernPlay(s.id, hex(s.hex));
        } catch {
          decoded = decodePlay777(s.id, hex(s.hex));
        }
        const known = !String(decoded.name || "").startsWith("unknown");
        report.play[s.id] = { name, known, sample: s.note || "" };
        if (!known) report.errors.push("play " + s.id + " (" + name + ") has no decoder");
      } else if (s.state === "config") {
        const p = decodeConfig777(s.id, hex(s.hex));
        const known = p.name !== "unknown_config";
        report.config[s.id] = { name: p.name, known, sample: s.note || "" };
        if (!known) report.errors.push("config " + s.id + " has no decoder");
      }
    } catch (e) {
      report.errors.push(s.state + " " + s.id + ": " + (e.message || e));
    }
  }
  const missingPlay = [...playIds.entries()]
    .filter(([id]) => !(id in report.play))
    .map(([id, n]) => id + ":" + n.toLowerCase());
  const missingCfg = [...cfgIds.entries()]
    .filter(([id]) => !(id in report.config))
    .map(([id, n]) => id + ":" + n);
  return {
    playCovered: Object.keys(report.play).length,
    playTotal: playIds.size,
    configCovered: Object.keys(report.config).length,
    configTotal: cfgIds.size,
    missingPlay,
    missingConfig: missingCfg,
    errors: report.errors,
    report,
  };
}

// Seed corpus: synthetic packets built with our own exact-777 builders, so
// the runner is green before any real capture lands. Hex verified live
// against decodeModernPlay (block_update round-trips to pos [1,64,-3]).
export function seedSamples() {
  return [
    // config ping (i32 7, big-endian)
    { state: "config", id: CONFIG_CLIENT_IDS.PING, hex: "00000007", note: "synthetic ping" },
    // play keep_alive (i64 5)
    { state: "play", id: 0x2d, hex: "0000000000000005", note: "synthetic keep_alive" },
    // play block_update: pos (1,64,-3), state 4123
    { state: "play", id: 0x08, hex: "0000007fffffd0409b20", note: "synthetic block_update" },
    // real chunk/login samples land here once a 26.3 capture exists.
  ];
}
