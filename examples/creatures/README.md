# Creatures 1.0.0 (example mod)

The first playable slice of a creature game on our own modding API: wild
creatures, a capture ball, a turn battle, a party of six and a heal station.
It is the native answer to the Cobblemon jar. That jar converts its 391 blocks
and 801 items, but its pokemon code is Java, so it cannot give us creature
behaviour. This mod can.

Load it from the Modules screen (**Creatures (example)**) or add the pack to a
world. It starts at version 1.0.0.

## What is in the slice

### Creatures
One data table, `SPECIES`, holds every species:

| Name | Type | Health | Attack | Colour | Capture rate | Body |
| --- | --- | --- | --- | --- | --- | --- |
| Emberpup | fire | 26 | 7 | `#E0662A` | 0.45 | wolf |
| Tidefin | water | 30 | 6 | `#3B7BD4` | 0.50 | sheep |
| Mossling | grass | 28 | 5 | `#5CA84A` | 0.55 | pig |
| Cinderbat | fire | 18 | 8 | `#8E3B2A` | 0.35 | chicken |

A creature is a **real world entity**. The mod API has no spawn call, so the mod
spawns the body through the engine's own mob list (`api.game().localServer.mobs`)
and keeps the species and the health in its own save data. The body walks with
the engine's normal mob code and it can be hit. Up to three wild creatures stay
near the player; the mod spawns more when the count drops.

### Capture Ball
An item. Right-click a wild creature while you hold one:

- chance = `capture rate x (0.4 + 0.6 x health / max health)`, between 5% and 95%
  — a hurt creature is harder to catch in this slice;
- the ball shakes 3 times on a catch, 1 or 2 on a break out;
- the action bar prints the roll, the chance and the shakes;
- a caught creature leaves the world and joins the party (party full = no catch).

### Battle
Right-click a wild creature with an empty hand. One click is one turn: your
active creature hits first, then the wild one hits back. Damage is
`attack x type multiplier`, with water beats fire, fire beats grass and grass
beats water at x2 (the reverse is x0.5). Every number goes to the chat and the
action bar. `/creatures end` stops the fight, and walking away does too.

### Party
Up to six, in capture order. `/creatures party` lists them with health and marks
the one that is out; `/creatures pick <n>` sets which one fights.

### Heal Station
One block. Right-click it and every creature in the party goes to full health.

### Save and reload
The party, each creature's health and the wild list live in the mod's save data,
so they come back after a page reload. The wild bodies are spawned again when
the world loads.

## Commands

```
/creatures party           party in order with health, * marks the active one
/creatures pick <1..6>     set the creature that is out
/creatures wild            list the wild creatures and their health
/creatures spawn [species] spawn one near you (species id: emberpup, tidefin, ...)
/creatures end             stop the running battle
/creatures heal            heal the party (same as the station)
/creatures stats           spawned / caught / throws / battles / wins / healed
```

## Another mod can read it

```js
const creatures = api.service('creatures');
creatures.species();                    // the table
creatures.party();                      // [{ species, hp, maxHp, active }]
creatures.wild();                       // [{ mobId, species, hp, maxHp }]
creatures.captureChance('emberpup', 26); // 0.45
creatures.typeMultiplier('water', 'fire'); // 2
creatures.spawnAt('tidefin', x, y, z);  // a wild body, returns the mob id
```

## Engine change this needed

The mod API had no right-click-on-entity hook, so v1.0.0 of this mod ships with
one small engine addition: `api.onUseEntity(fn)`. `interaction.js` calls it
before the vanilla entity interact packet, exactly like `api.onUseBlock` does for
blocks, and a `true` return consumes the click. Nothing else in the engine
changed; the mod uses the existing mob system for the bodies.
