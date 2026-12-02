// IndexedDB wrapper. Everything she does lives here and nowhere else:
// no network, no accounts. A photo and the entry that marks its frame complete
// are always written in ONE transaction, so a frame can never be marked done
// without its picture.

const DB_NAME = "30in30";
const DB_VERSION = 1;
const STATE_KEY = "state";

const EMPTY_STATE = { version: 1, entries: [], deferrals: {}, lastPhraseIndex: -1 };

let dbPromise = null;

function open() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains("state")) db.createObjectStore("state");
      if (!db.objectStoreNames.contains("photos")) db.createObjectStore("photos");
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error("IndexedDB blocked"));
  });
  return dbPromise;
}

function done(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = tx.onerror = () => reject(tx.error || new Error("Transaction aborted"));
  });
}

function request(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

/** The single state record, or a fresh empty one. */
export async function loadState() {
  const db = await open();
  const tx = db.transaction("state", "readonly");
  const value = await request(tx.objectStore("state").get(STATE_KEY));
  return value ? { ...EMPTY_STATE, ...value } : { ...EMPTY_STATE };
}

export async function saveState(state) {
  const db = await open();
  const tx = db.transaction("state", "readwrite");
  tx.objectStore("state").put({ ...state, version: 1 }, STATE_KEY);
  await done(tx);
}

/**
 * Adds a reveal. The plan is saved before it is ever shown, so reloading or
 * closing the app always brings back the same open plan.
 */
export async function addReveal(state, activityId, revealedAt) {
  const next = {
    ...state,
    entries: [...state.entries, { id: activityId, revealedAt, completedAt: null }],
  };
  await saveState(next);
  return next;
}

/**
 * "Not now": takes the open plan off the screen and puts that activity to
 * sleep until `untilDate`. No photo, so the frame number does not move and the
 * ten-day gap still runs from the last photo she actually took.
 */
export async function deferActivity(state, activityId, untilDate) {
  const next = {
    ...state,
    entries: state.entries.filter((e) => e.id !== activityId || e.completedAt),
    deferrals: { ...(state.deferrals || {}), [activityId]: untilDate },
  };
  await saveState(next);
  return next;
}

/**
 * "Something else instead": the open plan keeps its frame and its slot, but
 * shows what she wrote. The original activity never comes back.
 */
export async function substituteActivity(state, activityId, substitute) {
  const next = {
    ...state,
    entries: state.entries.map((e) =>
      e.id === activityId && !e.completedAt ? { ...e, substitute } : e,
    ),
  };
  await saveState(next);
  return next;
}

/**
 * Stores the photo and marks the frame complete in one transaction.
 * If either write fails, neither lands.
 */
export async function completeFrame(state, activityId, photo, completedAt) {
  const next = {
    ...state,
    entries: state.entries.map((e) => (e.id === activityId ? { ...e, completedAt } : e)),
  };
  const db = await open();
  const tx = db.transaction(["state", "photos"], "readwrite");
  tx.objectStore("photos").put({ ...photo, savedAt: new Date().toISOString() }, activityId);
  tx.objectStore("state").put({ ...next, version: 1 }, STATE_KEY);
  await done(tx);
  return next;
}

/** Removes the most recent photo and reopens that plan (admin only). */
export async function undoLastPhoto(state) {
  const completed = state.entries.filter((e) => e.completedAt);
  if (completed.length === 0) return state;
  const latest = completed.reduce((a, b) => (b.completedAt >= a.completedAt ? b : a));
  const next = {
    ...state,
    entries: state.entries.map((e) => (e.id === latest.id ? { ...e, completedAt: null } : e)),
  };
  const db = await open();
  const tx = db.transaction(["state", "photos"], "readwrite");
  tx.objectStore("photos").delete(latest.id);
  tx.objectStore("state").put({ ...next, version: 1 }, STATE_KEY);
  await done(tx);
  return next;
}

export async function getPhoto(activityId) {
  const db = await open();
  const tx = db.transaction("photos", "readonly");
  return request(tx.objectStore("photos").get(activityId));
}

/** All photos as a Map of activity id → record. */
export async function getAllPhotos() {
  const db = await open();
  const tx = db.transaction("photos", "readonly");
  const store = tx.objectStore("photos");
  const [keys, values] = await Promise.all([
    request(store.getAllKeys()),
    request(store.getAll()),
  ]);
  return new Map(keys.map((k, i) => [k, values[i]]));
}

/** Wipes everything (admin reset). */
export async function clearAll() {
  const db = await open();
  const tx = db.transaction(["state", "photos"], "readwrite");
  tx.objectStore("state").clear();
  tx.objectStore("photos").clear();
  await done(tx);
  return { ...EMPTY_STATE };
}

/** Replaces everything from a backup (admin import), in one transaction. */
export async function replaceAll(state, photos) {
  const db = await open();
  const tx = db.transaction(["state", "photos"], "readwrite");
  const stateStore = tx.objectStore("state");
  const photoStore = tx.objectStore("photos");
  stateStore.clear();
  photoStore.clear();
  stateStore.put({ ...EMPTY_STATE, ...state, version: 1 }, STATE_KEY);
  for (const [id, photo] of photos) photoStore.put(photo, id);
  await done(tx);
  return { ...EMPTY_STATE, ...state };
}

/** Rough bytes used, for the admin status panel. Best effort. */
export async function estimateUsage() {
  if (!navigator.storage?.estimate) return null;
  try {
    return await navigator.storage.estimate();
  } catch {
    return null;
  }
}

export { EMPTY_STATE };
