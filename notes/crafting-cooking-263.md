# Crafting and cooking parity fixes (26.3)

Base: `8840002f72dd07f37b652c750e5c27b9312d8c23`.

## Campfire block cooking
- `app/js/local/server.js`: `campfires` block entity map keyed by block position. Each entry has 4 slots and 4 cook timers. Block ids 1029 (campfire) and 1030 (soul campfire). Lit state comes from meta bit 4 (clear = lit), matching `app/js/lib/blocktable263.js`.
- `campfireRecipe(input)` reads `cooking263.json` `campfire` recipes through `ensureFull263` (9 recipes, 600 ticks each, xp kept on the drop stack).
- `campfiresTick()` runs from `tick()` near `furnacesTick()`. Each slot cooks independently; swapping or removing food resets the timer. At 600 ticks the slot clears and the cooked stack pops out above the block with `spawnDrop` (xp orb when `spawnXp` exists). Unlit campfires pause progress.
- `interactBlock` opens a `minecraft:campfire` `ContainerWindow` with 4 shared slots (`openCampfire`, window id 16). Slot edits persist in the block entity; closing keeps items in the campfire. `setBlock` creates/spills/removes the campfire entry. `packDimState`, `unpackDimState`, `packContainerMaps`, `containerState`, `chunkHasContainers`, `chunkExtras`, `persist`/load, `blockEntitySnapshot` and `applyBlockEntity` carry campfire state. Smoke particles were not added (optional).

## Campfire screen and recipe book
- `app/js/game/container.js`: `minecraft:campfire` window size 4, four input slots validated against `cooking263.json` campfire recipes through `campfireRecipes` / `campfireRecipeFor`, shift-click into the first free slot.
- `app/js/gui/screens/containers.js`: `CampfireScreen` (uses `gui/container/inventory.png`), recipe-book enabled with context `{ kind: 'campfire', inputSlots: [0,1,2,3], playerSlots: 4..39 }`.
- `app/js/game/recipe-book-actions.js`: campfire recipes apply on a campfire station (place the ingredient in the first campfire slot); still a ghost on furnace or other stations.

## Special recipes and 2x2 inventory
- `app/js/game/recipe-book.js`: `getEntryGrid` builds a shapeless grid for special recipes from `entry.requirements` when they fit. `analyzeCraftability` handles the generic `repair_item` recipe by finding two count-1 damaged stacks of the same item.
- `app/js/game/recipe-book-actions.js`: special recipes fill the real grid through `container.click`; generic repair picks the two damaged stacks and places exact-damage cells. Recipes whose grid fits 2x2 (suspicious stew, firework rocket/star/fade, banner duplicate, map cloning, repair, book cloning, transmute, dye, shield decoration, decorated pot, tipped arrow) work on the 2x2 inventory; map extending (1 map + 8 paper) stays 3x3-only with the normal crafting table. Existing 3x3 shaped/shapeless recipes still require the crafting table.
- `app/js/gui/recipe-book-ui.js` passes `game.items` into craftability checks so generic repair badge and apply agree.

## Tests
- New: `tests/test-campfire-block.mjs`, `tests/test-campfire-screen.mjs`, `tests/test-special-recipes.mjs` (added to `tests/test-263-all.sh`).
- Existing gates were also run in slices with `tests/test-263-all.sh`.
