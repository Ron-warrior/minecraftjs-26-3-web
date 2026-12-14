# Creatures 1.2.0 (example mod)

The creature game built on our own modding API: eight species with levels and
evolution, a craftable capture ball that is used up, turn battles with the type
rule, a party of six with an on-screen panel, a PC box and a heal station.

Load it from the Modules screen (**Creatures (example)**).

## Species (eight, three lines)

| Name | Line | Type | Health | Attack | Capture | Body | Evolves at |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Mossling | grass | grass | 28 | 5 | 0.55 | pig | level 5 -> Budhorn |
| Budhorn | grass | grass | 34 | 6 | 0.32 | pig | level 10 -> Thornex |
| Thornex | grass | grass | 42 | 8 | 0.18 | cow | — |
| Tidefin | water | water | 30 | 6 | 0.50 | sheep | level 6 -> Wavecrest |
| Wavecrest | water | water | 40 | 8 | 0.28 | sheep | — |
| Emberpup | fire | fire | 26 | 7 | 0.45 | wolf | — |
| Cinderbat | fire | fire | 18 | 8 | 0.35 | chicken | — |
| Dewdrop | water | water | 22 | 4 | 0.70 | chicken | — |

## Levels and XP

- Every creature is level 1..50 with XP. Both are saved.
- Max health is `base health + (level - 1) x 6%`, attack is
  `base attack + (level - 1) / 3` rounded down.
- A win gives `40 + wild level x 5` XP. A catch gives 30 XP.
- The XP to the next level is `20 + level x 8`.
- A level up fills health to the new maximum, prints the before and after
  numbers, and shows in the party list, the HUD and `/creatures party`.

## Evolution

A creature that reaches its evolution level changes species, health and attack
and says "Mossling evolved into Budhorn (level 5, 34 max health, 6 attack)".
The new species is saved and comes back after a reload.

## Capture ball

- The ball is an item, crafted from 1 iron ingot and 4 redstone: it gives 4.
- **Each throw takes exactly one ball** through `api.consumeHeldItem(1)`, hit or
  miss. The action bar says how many are left, and "no balls left" at zero.
- The chance is `capture rate x (0.4 + 0.6 x health / max health)`, 5% to 95%.
  A hurt creature is harder to catch in this slice.
- Right-click a wild creature with the ball. An empty hand starts a battle; any
  other item in the hand says "no balls".

## Battle

Right-click a wild creature with an empty hand. One click is one turn: your
active creature hits first, then the wild one. Damage is
`attack x type multiplier`, with water > fire > grass > water at x2 (the
reverse is x0.5). A win takes the wild body out of the world and gives XP.
`/creatures end` stops the fight.

## Party and PC box

- Up to six, in capture order. `/creatures party` lists them with level and
  health; `/creatures pick <n>` sets which one fights.
- The **PC Box** block opens a screen with 30 slots. Click a party row to put
  that creature in the box; click a box slot to take it back (party cap 6).
  Both are saved.

## Party HUD

A panel at the top left shows every party member with name, level and a health
bar. It is drawn with `api.onHud` after the vanilla HUD, and it stays clear of
the hotbar and the action bar at any GUI size, including a 390x844 phone.

## Heal Station

One block. Right-click it and every creature in the party goes to full health.

## Commands

```
/creatures party            party in order with level and health, * is active
/creatures pick <1..6>      set the creature that is out
/creatures box              box contents
/creatures openbox          open the box screen (same as right-clicking the block)
/creatures deposit <n>      move party creature n into the box
/creatures withdraw <n>     move box slot n into the party
/creatures wild             list the wild creatures with level and health
/creatures spawn [species] [level]
/creatures throw            throw a ball at the nearest wild creature
/creatures end              stop the running battle
/creatures heal             heal the party
/creatures xp <n>           add XP to the active creature (a dev tool)
/creatures stats            counters
```

## Engine calls this mod uses

| Call | Added in | What it does |
| --- | --- | --- |
| `api.onUseEntity(fn)` | 1.0.0 | a right-click on an entity before the game acts |
| `api.consumeHeldItem(n)` | 1.2.0 | take n items from the stack in the hand |
| `api.onHud(fn)` | 1.2.0 | draw on screen after the HUD, before any screen |
| `api.registerScreen` / `api.openScreen` | api v2 | a module screen |
