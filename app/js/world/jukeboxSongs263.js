// jukeboxSongs263.js — GENERATED from 26.3 client.jar data/minecraft/jukebox_song/*.json.
// Datapack registry order (resource-location order): 22 real 26.3 jukebox songs.
// Used by LocalServer world_event 1010/1011 and the client LevelEventHandler.
export const JUKEBOX_SONGS263 = Object.freeze([{"id":0,"key":"11","name":"minecraft:11","sound":"music_disc.11","comparatorOutput":11,"lengthInSeconds":71,"description":{"translate":"jukebox_song.minecraft.11"}},{"id":1,"key":"13","name":"minecraft:13","sound":"music_disc.13","comparatorOutput":1,"lengthInSeconds":178,"description":{"translate":"jukebox_song.minecraft.13"}},{"id":2,"key":"5","name":"minecraft:5","sound":"music_disc.5","comparatorOutput":15,"lengthInSeconds":178,"description":{"translate":"jukebox_song.minecraft.5"}},{"id":3,"key":"blocks","name":"minecraft:blocks","sound":"music_disc.blocks","comparatorOutput":3,"lengthInSeconds":345,"description":{"translate":"jukebox_song.minecraft.blocks"}},{"id":4,"key":"bounce","name":"minecraft:bounce","sound":"music_disc.bounce","comparatorOutput":8,"lengthInSeconds":234,"description":{"translate":"jukebox_song.minecraft.bounce"}},{"id":5,"key":"cat","name":"minecraft:cat","sound":"music_disc.cat","comparatorOutput":2,"lengthInSeconds":185,"description":{"translate":"jukebox_song.minecraft.cat"}},{"id":6,"key":"chirp","name":"minecraft:chirp","sound":"music_disc.chirp","comparatorOutput":4,"lengthInSeconds":185,"description":{"translate":"jukebox_song.minecraft.chirp"}},{"id":7,"key":"creator","name":"minecraft:creator","sound":"music_disc.creator","comparatorOutput":12,"lengthInSeconds":176,"description":{"translate":"jukebox_song.minecraft.creator"}},{"id":8,"key":"creator_music_box","name":"minecraft:creator_music_box","sound":"music_disc.creator_music_box","comparatorOutput":11,"lengthInSeconds":73,"description":{"translate":"jukebox_song.minecraft.creator_music_box"}},{"id":9,"key":"far","name":"minecraft:far","sound":"music_disc.far","comparatorOutput":5,"lengthInSeconds":174,"description":{"translate":"jukebox_song.minecraft.far"}},{"id":10,"key":"lava_chicken","name":"minecraft:lava_chicken","sound":"music_disc.lava_chicken","comparatorOutput":9,"lengthInSeconds":134,"description":{"translate":"jukebox_song.minecraft.lava_chicken"}},{"id":11,"key":"mall","name":"minecraft:mall","sound":"music_disc.mall","comparatorOutput":6,"lengthInSeconds":197,"description":{"translate":"jukebox_song.minecraft.mall"}},{"id":12,"key":"mellohi","name":"minecraft:mellohi","sound":"music_disc.mellohi","comparatorOutput":7,"lengthInSeconds":96,"description":{"translate":"jukebox_song.minecraft.mellohi"}},{"id":13,"key":"otherside","name":"minecraft:otherside","sound":"music_disc.otherside","comparatorOutput":14,"lengthInSeconds":195,"description":{"translate":"jukebox_song.minecraft.otherside"}},{"id":14,"key":"pigstep","name":"minecraft:pigstep","sound":"music_disc.pigstep","comparatorOutput":13,"lengthInSeconds":149,"description":{"translate":"jukebox_song.minecraft.pigstep"}},{"id":15,"key":"precipice","name":"minecraft:precipice","sound":"music_disc.precipice","comparatorOutput":13,"lengthInSeconds":299,"description":{"translate":"jukebox_song.minecraft.precipice"}},{"id":16,"key":"relic","name":"minecraft:relic","sound":"music_disc.relic","comparatorOutput":14,"lengthInSeconds":218,"description":{"translate":"jukebox_song.minecraft.relic"}},{"id":17,"key":"stal","name":"minecraft:stal","sound":"music_disc.stal","comparatorOutput":8,"lengthInSeconds":150,"description":{"translate":"jukebox_song.minecraft.stal"}},{"id":18,"key":"strad","name":"minecraft:strad","sound":"music_disc.strad","comparatorOutput":9,"lengthInSeconds":188,"description":{"translate":"jukebox_song.minecraft.strad"}},{"id":19,"key":"tears","name":"minecraft:tears","sound":"music_disc.tears","comparatorOutput":10,"lengthInSeconds":175,"description":{"translate":"jukebox_song.minecraft.tears"}},{"id":20,"key":"wait","name":"minecraft:wait","sound":"music_disc.wait","comparatorOutput":12,"lengthInSeconds":238,"description":{"translate":"jukebox_song.minecraft.wait"}},{"id":21,"key":"ward","name":"minecraft:ward","sound":"music_disc.ward","comparatorOutput":10,"lengthInSeconds":251,"description":{"translate":"jukebox_song.minecraft.ward"}}]);
export const JUKEBOX_SONG_BY_ID263 = Object.freeze(Object.fromEntries(JUKEBOX_SONGS263.map((s) => [s.id, s])));
export const JUKEBOX_SONG_BY_KEY263 = Object.freeze(Object.fromEntries(JUKEBOX_SONGS263.map((s) => [s.key, s])));
// Legacy 1.8 record item ids and 26.3 item row ids -> jukebox song key.
const ITEM_SONG263 = Object.freeze({
  2256: '13', 2257: 'cat', 2258: 'blocks', 2259: 'chirp', 2260: 'far', 2261: 'mall',
  2262: 'mellohi', 2263: 'stal', 2264: 'strad', 2265: 'ward', 2266: '11', 2267: 'wait',
  6275: '13', 6276: 'cat', 6277: 'blocks', 6278: 'bounce', 6279: 'chirp', 6280: 'creator',
  6281: 'creator_music_box', 6282: 'far', 6283: 'lava_chicken', 6284: 'mall', 6285: 'mellohi',
  6286: 'stal', 6287: 'strad', 6288: 'ward', 6289: '11', 6290: 'wait', 6291: 'otherside',
  6292: 'relic', 6293: '5', 6294: 'pigstep', 6295: 'precipice', 6296: 'tears',
});
export function jukeboxSongKeyForItem263(itemId) {
  return ITEM_SONG263[itemId | 0] || null;
}
export function jukeboxSongForItem263(itemId) {
  const k = jukeboxSongKeyForItem263(itemId);
  return k ? JUKEBOX_SONG_BY_KEY263[k] : null;
}
export function jukeboxSongById263(id) {
  return JUKEBOX_SONG_BY_ID263[id | 0] || null;
}
export function isJukeboxDiscItem263(itemId) {
  return Object.hasOwn(ITEM_SONG263, itemId | 0);
}
export default JUKEBOX_SONGS263;
