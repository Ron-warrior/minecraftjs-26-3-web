# Pumpkin WASM source snapshot

This folder keeps the source material available from the friend repository
`MINECRAFT` (`my-work` at `0e5dcc99`) for the prebuilt
`app/pumpkin/parts/server-*.bin` files.

Included:

- `build.mjs` — clones Pumpkin `0.2.2+26.3-26.60`, applies the compat patch,
  grafts the wrapper craft and builds `wasm32-wasip1` with `--server`.
- `compat/pumpkin.patch` — 48-file compatibility patch (including the browser
  `memfs` for world-info files, WASM-safe scheduling and stub crates).
- `compat/` — stub crates and `tokio-compat`.
- `crate/` — the small protocol-only `pumpkin-wasm-tab` crate (used for the
  separate `pumpkin_core.wasm`, not the real server).
- `test-server.mjs`, `test.mjs`, `probe-tick.mjs`, `make-patch.py` — the friend
  repository's verification tools, kept for reference.

**Not included:** `tools/pumpkin-wasm/server/` (`pumpkin-wasm-server` wrapper
crate). The friend repository's `.gitignore` has a `server/` rule and no copy of
that crate exists in git history. Without it a clean rebuild of the 57 MB
`pumpkin_server.wasm` cannot be made. The runtime zip therefore ships the
prebuilt split parts and this partial source snapshot. Ask the friend/Rohan to
rename or unignore `tools/pumpkin-wasm/server/` and publish it to complete
GPL-3.0 source correspondence.

The prebuilt module imports only `wasi_snapshot_preview1` functions and exports
`pw_boot`, `pw_connect`, `pw_feed`, `pw_tick`, `pw_world_options`,
`pw_world_options_ext`, `pw_world_simulation_distance`, `pw_set_simulation_distance`,
`pw_set_pump_slice`, `pw_stat`, `pw_stat_reset`, `pw_peer_*`, `pw_flush`,
`pw_disconnect` and the memory/output helpers used by `app/js/net/pumpkin-local.js`.

License: GPL-3.0; see the repository root `LICENSE`.
