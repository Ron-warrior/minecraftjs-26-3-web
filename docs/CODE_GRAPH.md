# Code graph (Graphify) — how to find code fast

The repo has ~11,000 files, so searching by hand is slow. Graphify (open-source CLI, Apache-2.0, on PyPI as `graphifyy`) turns the whole repo into one queryable graph of functions, files, calls, imports and docs. Every edge is either EXTRACTED (seen in the source) or INFERRED.

## Build it (about 2 minutes, no account, nothing leaves the machine)

```sh
python3 -m pip install --user graphifyy    # or: pip install graphifyy / uv tool install graphifyy
export PATH="$HOME/.local/bin:$PATH"
graphify extract . --code-only             # writes graphify-out/graph.json + manifest + cache
graphify cluster-only .                    # writes graphify-out/GRAPH_REPORT.md and graph.html
```

Run both from the repo root. Do not commit `graphify-out/` (it is local and about 15 MB); it is rebuilt in minutes.

## Ask the graph instead of grepping

```sh
graphify query "chunk mesh build"          # nodes near the words, with file and line
graphify explain "meshStats"               # one symbol and what connects to it
graphify path "generateChunk" "meshStats"  # how two things connect
graphify --help                            # all commands
```

Useful flags: `--budget <tokens>` for bigger results, `--graph <path>` to pick another graph.json.

## What is in the graph

- Rust crate `rustcore/src/*.rs` (d263, terrain, carver, aquifer, surface, nether, nether_cave, end, features, structures, convert, fluids, ticks, redstone, physics, mesher, light, codec, entity).
- App JS under `app/js/` (local server, vanilla26 bridges, render, world, game), tools and tests.
- Docs under `docs/`.

## Tips

- Start with `graphify query` on the words of your task, then open the file and line the node names.
- Use `graphify explain` before editing a Rust export or a bridge function, to see what calls it.
- The graph can be slightly stale: it is a snapshot. Trust the source file it points at.
- The hosted MCP server (https://api.graphify.com/mcp) gives the same tools over MCP, but needs a Graphify account and OAuth sign-in; the local CLI above needs nothing.
