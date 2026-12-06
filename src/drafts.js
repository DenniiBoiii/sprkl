// ---------------------------------------------------------------------------
// Drafts — recordings you finished but didn't post, kept on the device.
//
// Why IndexedDB: a recorded clip is a Blob of tens of megabytes, which
// localStorage cannot hold (and cannot store non-strings at all). IndexedDB is
// the only browser store that fits. It's also unavailable in some
// private/incognito modes, so every call here can reject — callers surface a
// real error rather than silently dropping the user's take.
//
// Why local rather than server-side: drafts are inherently per-device (TikTok
// and Instagram keep them local too), and it means "save draft" costs the user
// no upload time and no storage on the platform.
// ---------------------------------------------------------------------------

const DB_NAME = "glint-drafts";
const DB_VERSION = 1;
const STORE = "drafts";

let dbPromise = null;

function openDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("This browser can't store drafts"));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        db.createObjectStore(STORE, { keyPath: "id" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error("couldn't open draft storage"));
  });
  // Don't cache a rejected promise — a transient failure shouldn't poison
  // every later attempt for the life of the page.
  dbPromise.catch(() => {
    dbPromise = null;
  });
  return dbPromise;
}

function store(db, mode) {
  return db.transaction(STORE, mode).objectStore(STORE);
}

function wrap(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function saveDraft({ blob, segments, mode, duration, caption, audioLabel, poster, project }) {
  const db = await openDb();
  const draft = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    createdAt: Date.now(),
    // `blob` stays for older single-clip drafts; `segments` preserves the
    // whole camera deck so a multi-clip project reopens as one timeline.
    blob: blob ?? segments?.[0]?.file ?? null,
    segments: Array.isArray(segments) ? segments : null,
    mode: mode === "circle" ? "circle" : "pulse",
    duration: Number.isFinite(duration) ? duration : 0,
    caption: caption ?? "",
    audioLabel: audioLabel ?? "",
    poster: poster ?? segments?.[0]?.poster ?? null,
    project: project ?? null,
  };
  await wrap(store(db, "readwrite").put(draft));
  return draft;
}

export async function listDrafts() {
  const db = await openDb();
  const all = await wrap(store(db, "readonly").getAll());
  return (all ?? []).slice().sort((a, b) => b.createdAt - a.createdAt);
}

export async function deleteDraft(id) {
  const db = await openDb();
  await wrap(store(db, "readwrite").delete(id));
}

export async function countDrafts() {
  const db = await openDb();
  return wrap(store(db, "readonly").count());
}
