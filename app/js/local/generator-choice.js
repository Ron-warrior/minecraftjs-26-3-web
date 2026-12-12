// Which world generator a session runs.
//
// Rule: a new world uses the 26.3 generator; a save keeps the generator it was
// made with, so an old world is never changed under the player. Saves always
// carry the field (`generator`), written by server.persist().
export function generatorForSave(saved) {
  if (!saved) return '263';                   // new world
  if (saved.generator === '263') return '263'; // created with 26.3
  return 'legacy';                             // old save: keep 1.8
}
