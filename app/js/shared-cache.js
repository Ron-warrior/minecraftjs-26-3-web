// Small shared promise cache used by the Pumpkin transport so the 57 MB
// module is compiled once per page/worker even if several worlds open.
const cache = new Map();

export function sharedAsync(scope, key, fn) {
  const id = scope + ':' + key;
  let pending = cache.get(id);
  if (!pending) {
    pending = Promise.resolve().then(fn).catch((error) => {
      cache.delete(id);
      throw error;
    });
    cache.set(id, pending);
  }
  return pending;
}
