// All data here lives in the browser's IndexedDB, scoped to this site's origin
// on this device only. Nothing here is ever sent to a server - so even if the
// web app itself were scraped/breached, there is no video file sitting on a
// server to steal.

const DB_NAME = "video-editor-local";
const DB_VERSION = 2;
const STORE_SESSION = "session";
const STORE_VERSIONS = "versions";
const KEY = "current";

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_SESSION)) {
        db.createObjectStore(STORE_SESSION);
      }
      if (!db.objectStoreNames.contains(STORE_VERSIONS)) {
        db.createObjectStore(STORE_VERSIONS, { keyPath: "id" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export type LocalSession = {
  videoBlob?: Blob;
  videoName?: string;
  layout: Record<string, unknown>;
  updatedAt: number;
};

export async function saveLocalSession(data: LocalSession) {
  const db = await openDb();
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_SESSION, "readwrite");
    tx.objectStore(STORE_SESSION).put(data, KEY);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function loadLocalSession(): Promise<LocalSession | null> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_SESSION, "readonly");
    const req = tx.objectStore(STORE_SESSION).get(KEY);
    req.onsuccess = () => resolve(req.result ?? null);
    req.onerror = () => reject(req.error);
  });
}

export async function clearLocalSession() {
  const db = await openDb();
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_SESSION, "readwrite");
    tx.objectStore(STORE_SESSION).delete(KEY);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

// ---- Local version history (no server, no login - everything on-device) ----
export type LocalVersion = {
  id: string;
  name: string;
  layout: Record<string, unknown>;
  thumbnail: string; // dataURL snapshot of the canvas at save time
  createdAt: number;
};

const MAX_VERSIONS = 20;

export async function saveVersion(version: LocalVersion) {
  const db = await openDb();
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_VERSIONS, "readwrite");
    tx.objectStore(STORE_VERSIONS).put(version);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  }).then(() => trimVersions());
}

export async function listVersions(): Promise<LocalVersion[]> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_VERSIONS, "readonly");
    const req = tx.objectStore(STORE_VERSIONS).getAll();
    req.onsuccess = () => resolve((req.result ?? []).sort((a, b) => b.createdAt - a.createdAt));
    req.onerror = () => reject(req.error);
  });
}

export async function deleteVersion(id: string) {
  const db = await openDb();
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_VERSIONS, "readwrite");
    tx.objectStore(STORE_VERSIONS).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

// Keep only the most recent MAX_VERSIONS snapshots so IndexedDB doesn't grow forever.
async function trimVersions() {
  const versions = await listVersions();
  if (versions.length <= MAX_VERSIONS) return;
  const toDelete = versions.slice(MAX_VERSIONS);
  const db = await openDb();
  const tx = db.transaction(STORE_VERSIONS, "readwrite");
  for (const v of toDelete) tx.objectStore(STORE_VERSIONS).delete(v.id);
}
