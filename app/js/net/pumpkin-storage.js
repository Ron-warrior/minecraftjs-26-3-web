// Saves the in-tab Pumpkin world.
//
// The server writes its region files to a WASI folder that lives in memory, so
// the world would be lost when the page is closed. This keeps a copy in
// IndexedDB: one record per world, holding every file under the server's working
// folder. Opening the world again puts the files back before the server starts,
// so the terrain, the block edits and the player data come back.
//
// Each split-screen seat has its own database, so one player's saves never touch
// another player's worlds. P1 uses the normal database, keeping existing worlds.

const DB_NAME = 'gravrust-pumpkin-worlds';
const STORE = 'worlds';
const VERSION = 1;

function openDb() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') { reject(new Error('no IndexedDB')); return; }
    const request = indexedDB.open(DB_NAME, VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function done(transaction, request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    transaction.onabort = () => reject(transaction.error);
  });
}

function waitCommit(transaction) {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error);
  });
}

// Every file under `tree`, keyed by its path with forward slashes.
export function collectFiles(tree, prefix = '', out = new Map()) {
  for (const [name, entry] of tree) {
    const path = prefix ? prefix + '/' + name : name;
    if (entry && entry.contents instanceof Map) collectFiles(entry.contents, path, out);
    else if (entry && entry.data instanceof Uint8Array) out.set(path, entry.data);
  }
  return out;
}

// A content check so same-length block edits still get written to IndexedDB.
export function treeSignature(files) {
  let h = 0x811c9dc5;
  const mix = (byte) => { h ^= byte; h = Math.imul(h, 0x01000193) >>> 0; };
  const encoder = new TextEncoder();
  for (const [path, data] of files) {
    const p = encoder.encode(path);
    for (let i = 0; i < p.length; i++) mix(p[i]);
    mix(0);
    for (let i = 0; i < data.length; i++) mix(data[i]);
  }
  return (h ^ files.size) >>> 0;
}

export async function loadWorldFiles(worldId) {
  if (!worldId) return new Map();
  try {
    const db = await openDb();
    const transaction = db.transaction(STORE, 'readonly');
    const record = await done(transaction, transaction.objectStore(STORE).get(worldId));
    db.close();
    const out = new Map();
    if (record && Array.isArray(record.files)) {
      for (const [path, data] of record.files) {
        if (typeof path === 'string' && data) out.set(path, data instanceof Uint8Array ? data : new Uint8Array(data));
      }
    }
    return out;
  } catch (e) {
    return new Map();
  }
}

export async function saveWorldFiles(worldId, files) {
  if (!worldId || !files || !files.size) return false;
  try {
    const db = await openDb();
    const transaction = db.transaction(STORE, 'readwrite');
    // Copy each file, so a later server write cannot change what is stored.
    const list = [];
    for (const [path, data] of files) list.push([path, data.slice()]);
    transaction.objectStore(STORE).put({ files: list, saved: Date.now() }, worldId);
    await waitCommit(transaction);
    db.close();
    return true;
  } catch (e) {
    return false;
  }
}

export async function deleteWorldFiles(worldId) {
  if (!worldId) return false;
  try {
    const db = await openDb();
    const transaction = db.transaction(STORE, 'readwrite');
    transaction.objectStore(STORE).delete(worldId);
    await waitCommit(transaction);
    db.close();
    return true;
  } catch (e) {
    return false;
  }
}
