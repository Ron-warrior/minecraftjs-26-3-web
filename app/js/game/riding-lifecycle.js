// Entity removal must detach riders even when no dismount packet arrives first.
// Item 3 adds boats/carts with real 26.3 data, leash knots/links and display
// entities: removing any of them also clears riding links, the local boat
// controller and numeric leash holders that pointed at the removed entity.
export function detachRemovedEntitiesJs(manager, ids) {
  const g = manager.game, removed = new Set(ids || []);
  if (!g) return;
  // A removed boat the local player rides drops the client boat controller.
  if (g.vehicle && g.vehicle.e && removed.has(g.vehicle.e.id)) g._dropVehicle?.();
  if (removed.has(g.ridingEntityId) || removed.has(g.player?.ridingEntity?.id) || removed.has(g.player?.ridingEntity)) {
    if (g.vehicle && removed.has(g.vehicle.e?.id)) g._dropVehicle?.();
    g.ridingEntityId = -1;
    if (g.player) { g.player.ridingEntity = null; g.player.ridingBoat = false; }
    g._dropVehicle?.();
    if (manager.self) manager.self.riding = -1;
  }
  for (const entity of manager.map?.values?.() || []) {
    if (removed.has(entity.riding)) entity.riding = -1;
    if (removed.has(entity.passenger)) entity.passenger = -1;
    if (entity.passengerList?.some(passenger => removed.has(passenger))) {
      entity.passengerList = entity.passengerList.filter(passenger => !removed.has(passenger));
    }
    // Leash links (26.3): numeric entity holders or explicit knot/target ids.
    if (removed.has(entity.leashHolder)) entity.leashHolder = null;
    if (removed.has(entity.leashHolderId)) entity.leashHolderId = -1;
    if (removed.has(entity.leashTarget)) entity.leashTarget = -1;
  }
}
export function detachRemovedEntities(manager, ids) {
  const core = typeof globalThis !== 'undefined' ? globalThis.__mcEngineCore : null;
  if (core && core.physics) {
    const r = core.physics.detachRemoved(manager, ids);
    if (r === true) return;
  }
  detachRemovedEntitiesJs(manager, ids);
}
