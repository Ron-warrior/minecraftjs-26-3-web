# 777 corpus harness (ported method, not code)

Method ported from MinecraftJS 1.20.6 `tools/port-1.20.6/` (GPL-3.0):
`packet-builder-samples.mjs`, `packet-corpus.mjs`, `run-protocol-fixture.mjs`,
`probe-configuration.mjs`. The 766 packet bytes, schemas and registries from
that branch are NOT reused here — 777 IDs/layouts differ. What we copy is the
workflow:

1. Run a disposable vanilla 26.3 server on loopback (fresh temp world, pinned
   jar sha1 `e877b6a07acd633fb3bb475002175cec036e7b87`, own `server.properties`/
   EULA in the temp dir — never the player's worlds).
2. Join with the debug client, capture raw Play/Config frames per packet id.
3. Save them as `corpus/play-packets-777.json` samples; the browser capture
   module below replays each sample through our exact-777 decoders and reports
   coverage vs `PLAY_CLIENT_IDS` / `CONFIG_CLIENT_IDS`.

Until a human provides a 26.3 server to capture against (multiplayer 777 is
BLOCKED on server access — same status as SPEC), the corpus runs on
synthetic samples plus checked-in real captures. No fake "parity %" — the
runner prints covered / missing / failing ids, and adding a decoder means
adding its corpus sample.

## Files

- `capture-777.js` — browser-runnable: feeds samples through
  `decodeConfig777`, `decodeModernPlay`/`decodePlay777` and the session
  handlers; writes a coverage report object (no network).
- `samples-777.json` — seed corpus (synthetic packets built with our own
  builders; replaced/augmented by real captures).
- `run-coverage.js` — tiny node/browser runner (imports capture-777.js).

## Real-capture recipe (needs Java 21 + 26.3 server jar)

```sh
# 1. temp dir, never your worlds:
mkdir -p /tmp/mc777 && cd /tmp/mc777
cp <pinned-26.3-server.jar> server.jar
echo "eula=true" > eula.txt
printf "server-port=25569\nonline-mode=false\nmotd=777-corpus\n" > server.properties
java -jar server.jar --nogui
# 2. in another terminal, join via the repo proxy with loopback allowed and
#    dump frames (see capture-777.js record()): each raw frame -> samples file.
```

Frames are length-prefixed VarInt + packet id + body; store as hex with
`{state, id, name, hex}` rows. Commit real captures next to the synthetic
seeds — the runner replays both.
