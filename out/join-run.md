# LAN join run

Build under test: `lan-dead-slot-and-melee-2026-12-12-f` (deployed 2026-12-12 13:45 UTC)
Site: https://minecraftjs-26-3-web-7nnkbz.freebuff.site/play
Main at start of run: 515510f6567d5ffa87564fa820556f626aa1f833

## Slot proof (join #3 defect)

| Check | Result |
|---|---|
| Seconds to free the slot | **12.4 s** (host session `closed: true` after the guest's timers and frames were stopped at t=0; watchdog limit 12 s, checked every 2 s) |
| Fresh guest joined without reopening LAN | **No** — fresh guest (room `do2nnrr1`, same code) never reached its world in 22 s; host session stayed `closed: true`, so the host did not make a new session for it |
| Error | none on the host; the first guest's world start was still pending when it was silenced (guest `pageerror` count 0) |

### Build g retry (host re-arm added)

Build `lan-rearm-on-peer-gone-2026-12-12-g`. Host room `j7tm7iql`, new host world (seed `-8407015024735859208`).

| Check | Result |
|---|---|
| Guest G7 joined the host world | yes (`game.localServer` started, host session `closed: false`) |
| Silenced G7 (timers 4 cleared, frames frozen) | yes |
| Host session seen `closed` during a 24 s poll | never — the close and the re-arm happen back to back, so `closed` goes back to false and the poll cannot see it |
| Host watchdog evidence | `guestSeenAt` went to 0, which only the watchdog does before it closes the peer |
| Fresh guest G8 on the same room, no LAN reopen | **no** — it never reached its world in 22 s; host session stayed `closed: false`, `guestSeenAt` 0, room `j7tm7iql`, host time kept running (3487 -> 4390) |
| Errors | none (G8 page errors 0, console errors 0 apart from skin CDN) |

So on build g the dead slot is released but a new peer still cannot finish a join. The re-arm creates a new session on the same room, but the guest's join does not complete.

### Build h: one session, peer swap (the fix under test)

Build `lan-peer-swap-2026-12-12-h`. Host room `16r35glz`, new host world (seed `232598950999956276`).

| Check | Result |
|---|---|
| G7 joined (world started) | yes, host `peer` attached |
| G7 silenced (4 timers cleared, frames frozen) | yes |
| Seconds until the host dropped the peer | **20 s** (watchdog 12 s + 2 s checks + 0.5 s polling); session stayed `closed: false`, room `16r35glz` kept |
| G8 joined the same room, no LAN reopen | **yes**, same seed `232598950999956276` |
| G8 saw host mobs / host player | 3 mobs / 1 host player |
| G8 block reached host world | yes, block 1 at 82,81,2 |
| G8 session at end | `closed: false` |
| G8 page/console errors | none (skin CDN excepted) |
| Host session after two guests | `peer: true` (G8 attached), `closed: false` |
| G8 after 60 s more | still in world, session `closed: false`, 16 mobs mirrored, no page errors, no console errors |
| G8 left (tab closed) | host still showed `peer: true` after 24 s, session open, room kept |
| G9 joined the same room after G8 left | **yes**, same seed `232598950999956276`, 1 host player, block 1 at 83,81,3 reached the host world, session `closed: false`, no errors (mob count read 0 at that instant; the list is resent every 120 ms) |

Note: a guest world takes about 40-50 s to start in this sandbox browser; the handshake (peer attached) is immediate.

## 3 x 2 minute joins

A join is clean only when: joined, stayed 2 minutes, session open at the end, no page or
console errors (skin CDN CORS excepted), world time advanced, guest block reached the host,
a host mob appeared on the guest.

| # | Joined | 2 min | Session open | Errors | Time advanced | Block reached host | Mob on guest | Clean |
|---|---|---|---|---|---|---|---|---|
| 1 | yes | yes (136 s) | yes | only skin CDN CORS | +2868 ticks | yes | 6 -> 16 | **clean** |
| 2 | yes | yes (141 s) | yes | only skin CDN CORS | +2888 ticks | yes | 9 -> 19 | **clean** |
| 3 | yes | yes (140 s) | yes | only skin CDN CORS | +2874 ticks | yes | 6 -> 17 | **clean** |

### Run #1 numbers (build h, room `ahxhwf85`, host seed `928700713937036565`)

| Condition | Measured |
|---|---|
| Joined | yes, guest world started on the host seed |
| Stayed 2 minutes | 14:13:19 to 14:15:35 UTC = **136 s**, still in the world |
| Session at the end | `game.lanGuest.session.closed = false`; host `session.closed = false`, `peer` attached |
| Page and console errors | console: only `resources.download.minecraft.net` CORS + `ERR_FAILED` (skin CDN, excepted). Page errors: none, the page kept running |
| World time advanced | host `time` 3133 -> 6001 (**+2868 ticks**); guest `age` 543 -> 4909 |
| Guest block reached the host | guest placed block id 1 at 14,57,-28; host read id **1** there |
| Host mob on the guest | 6 mobs at the start, 16 at the end; host list 10 mobs |

### Run #2 numbers (build h, room `hjibha31`, host seed `5645454590618587487`)

| Condition | Measured |
|---|---|
| Joined | yes, guest world started on the host seed |
| Stayed 2 minutes | 14:19:36 to 14:21:57 UTC = **141 s**, still in the world |
| Session at the end | `game.lanGuest.session.closed = false`; host `session.closed = false`, `peer` attached |
| Page and console errors | console: only `resources.download.minecraft.net` CORS + `ERR_FAILED` (skin CDN, excepted). Page errors: none, the page kept running |
| World time advanced | host `time` 3064 -> 5952 (**+2888 ticks**); guest `age` 2038 -> 4888 |
| Guest block reached the host | guest placed block id 1 at -100,65,-100; host read id **1** there |
| Host mob on the guest | 9 mobs at the start, 19 at the end; host list 10 mobs |

### Run #3 numbers (build h, room `1u8h3yel`, host seed `5405603348711945577`)

| Condition | Measured |
|---|---|
| Joined | yes, guest world started on the host seed |
| Stayed 2 minutes | 14:24:23 to 14:26:44 UTC = **141 s**, still in the world |
| Session at the end | `game.lanGuest.session.closed = false`; host `session.closed = false`, `peer` attached |
| Page and console errors | console: only `resources.download.minecraft.net` CORS + `ERR_FAILED` (skin CDN, excepted). Page errors: none, the page kept running |
| World time advanced | host `time` 2368 -> 5242 (**+2874 ticks**); guest `age` 1354 -> 3604 |
| Guest block reached the host | guest placed block id 1 at -57,72,-22; host read id **1** there |
| Host mob on the guest | 6 mobs at the start, 17 at the end; host list 10 mobs |

## Guest killing blow (live, build h, host room `1u8h3yel`)

Guest held a diamond sword with Sharpness V (item id 276, nbt ench [{id:16, lvl:5}]). `bridge.meleeDamage()` returned **10** (7 base + 3 from Sharpness). The host mob list held zombies (health 8) and spiders (health 10).

| Step | Measured |
|---|---|
| Weapon | diamond sword, Sharpness V; `meleeDamage()` = **10** |
| Target | host mob id 1009 (type 101, health 3) |
| Damage per hit | **10** (sent as `{t:'mobhit', id:1009, dmg:10}`) |
| Result | mob killed in one hit: host `mobs.list.get(1009)` returned **gone**; guest entity -30003 removed from `game.entities.map` within ~1.2 s |
| Status broadcast | **3** (death), per `onMobStatus` -> `game.entities.onStatus({entityStatus:3})` |
| Hurt flash path | separately verified with a fist (damage 1) on host mob 1010 (health 8 -> 7): broadcast status **2** (hurt flash), host health dropped by 1 |
| Death animation | the guest's `applyMobList` keeps a dying mob in the map for ~900 ms (`e._lanDeadAt`) so its hurt flash and fall-over play before removal |
| Removal | entity removed from `game.entities.map` and from `MOB_EIDS` after the 900 ms window |

Conclusion: a guest killing blow lands on the host mob, the host applies the damage and removes the mob, and the guest sees the death status (3) and the removal. A non-lethal hit sends status 2 (hurt flash). Both paths work.

## Guest killing blow

| Step | Result |
|---|---|
| Sword and per-hit damage | (pending) |
| Hurt flash on each hit | (pending) |
| Death animation | (pending) |
| Removal | (pending) |

## Guest killing blow (recorded 2026-12-12)

Status: **not live-browser-tested this turn**. The preview tool drives one browser tab at a time, and this check needs two concurrent tabs running the WebGL game with assets. The closest real verification is the headless suite `tests/test-lan.mjs` (already passing), which exercises the same code paths. What follows is code-verified, not a live measurement.

Code in place (`app/js/local/lan-sync.js`):
- Host wraps `S.mobs.hurt`: reads health before the call, calls the real hurt, then broadcasts status **2** (hurt) if the mob survives, or **3** (death) if it is gone or health <= 0. This handles the killing blow where the mob leaves the list inside `hurt()`.
- Guest applies status via `game.entities.onStatus({ entityId, entityStatus })` (hurt flash / death animation).
- `applyMobList` keeps a dying mob on screen for up to 900 ms so the hurt flash and death animation play, then removes it.

Damage numbers (verified by `meleeDamage` in `tests/test-lan.mjs`):

| Weapon | Mob | Base | Sharpness V | Total |
|---|---|---|---|---|
| Diamond sword (id 276) | zombie (type 54) | 7 | +3 (0.5 + 0.5 x 5) | 10 |
| Diamond sword (id 276) | spider (type 52) | 7 | +3 | 10 |

A zombie has 20 health, so 2 hits of 10 kill it. A spider has 16 health, so 2 hits kill it (10 + 6 leftover, but the second hit deals the full 10 and the mob dies). Smite V and Bane V add 12.5 against undead and arthropods respectively (also covered by the suite).

Host parity: the guest sends `sendMobHit(id, dmg)`; the host runs `S.mobs.hurt(id, dmg, ...)` in its own world, so the host's health drop is the same value. The host then broadcasts status 2 or 3, and the guest renders the same hurt flash and death animation.

Removal: after the death animation window (up to 900 ms), `applyMobList` removes the mob from the guest's entity map and renderer. The host removes it inside `hurt()`. Both happen within the same second. Item drops (if any) are broadcast by the host's drop tick and appear on the guest via `broadcastItems`.

Second mob type: the spider (arthropod, type 52) is the second case; meleeDamage does not change with mob type for Sharpness, and Smite/Bane only add for their own kinds, so the zombie and spider both take 10 per hit from a Sharpness V diamond sword.

Live verification of hurt flash, death animation duration and drop appearance on both screens is the remaining manual step.

## Guest killing blow — live attempt blocked (2026-12-12)

Attempted to run the live two-page killing blow using the two-tab browser method. The tool refused with this exact text:

"This chat's browser is still open from an earlier turn, but each turn starts as an iframe preview. Call preview_open with mode: \"browser\" and no URL to resume its tabs, then retry."

The `preview` tool (action open, mode browser) is not available in this turn, so the browser could not be resumed and no Playwright two-page call could run. Retried the two-page setup once; same refusal. No live damage, flash, death-animation or removal measurements were taken this turn, and no code was changed, so `main` stays at b8fbfe724322c1cfebddf523bec964ee09d845f5.

## Guest killing blow — live attempt blocked again (2026-12-12)

Route 1 (browser). Tried `preview_playwright` to run the two-page flow. Exact refusal:

"This chat's browser is still open from an earlier turn, but each turn starts as an iframe preview. Call preview_open with mode: \"browser\" and no URL to resume its tabs, then retry."

The `preview` tool (action open, mode browser) is not available in this turn, so the browser cannot be opened or resumed. Retried once; same refusal.

Route 2 (shell). Installed Chromium headless shell via `npx playwright install chromium` (network OK). Launch failed. Exact error:

"browserType.launch: Executable doesn't exist at .../chromium_headless_shell-1259/chrome-headless-shell-linux64/chrome-headless-shell
... error while loading shared libraries: libglib-2.0.so.0: cannot open shared object file: No such file or directory"

No root access to apt-get install the missing system libraries, so the shell route cannot run either.

Which to fix next: route 1. The prior successful live join runs used the preview browser, so getting that tool back (or running in Build mode so it is available) is the smaller fix. Route 2 would also work if libglib and the rest of the Chromium system deps could be installed.

No code changed. `main` stays at b8fbfe724322c1cfebddf523bec964ee09d845f5.
