// LivingEntity.triggerItemUseEffects: eating has food-fragment particles;
// the server now emits the real 26.3 eat/drink events, so no local audio here.
export function consumeEffect(game, item, count=5) {
  const action=game.items.useAction(item);
  if(action==='eat'){
    game.particles.itemCrack(item,game.player,count);
  }
}
