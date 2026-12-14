// Exact target Entity.getPickRadius overrides.
// docs/entity-pick-radius-parity.md, modern row (1.12.2 through 1.19.4 and later):
//   Entity default 0, ItemFrame 0, AbstractHurtingProjectile 1.
// The 1.8.9 row's widened .1f default is not used: this client reports 26.3.
const DEFAULT_RADIUS = 0;
const FIREBALLS=new Set(['fireball','small_fireball','dragon_fireball','wither_skull']);
export function entityPickRadius(entity){
  if(entity.pickRadius!==undefined)return entity.pickRadius;
  if(entity.kind==='itemframe'||entity.entityName==='item_frame'||entity.entityName==='glow_item_frame')return 0;
  if(FIREBALLS.has(entity.entityName)||entity.kind==='projectile'&&[63,64,66,93].includes(entity.type))return 1;
  return DEFAULT_RADIUS;
}
