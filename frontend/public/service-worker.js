// FULL AUTOSYNC SERVICE WORKER
// Supports: Background Sync, Online Sync, Periodic Retry

const DB_NAME = "qrAttendanceV2";
const STORE_NAME = "keyval";
const ATT_KEY = "attendance_queue_v2";
const AUTH_KEY = "auth_token";
const API_BASE = "http://localhost:8000";

self.addEventListener("install", (e) => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

/* ---------------- IndexedDB Helpers ---------------- */

function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);

    req.onupgradeneeded = (e) => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };

    req.onsuccess = () => resolve(req.result);
    req.onerror = (e) => reject(e);
  });
}

async function idbGet(key) {
  const db = await openDB();
  return new Promise((resolve) => {
    const tx = db.transaction(STORE_NAME, "readonly");
    const store = tx.objectStore(STORE_NAME);
    const req = store.get(key);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(null);
  });
}

async function idbSet(key, val) {
  const db = await openDB();
  return new Promise((resolve) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    const store = tx.objectStore(STORE_NAME);
    store.put(val, key);
    tx.oncomplete = resolve;
  });
}

/* ---------------- Sync Events ---------------- */

self.addEventListener("sync", (event) => {
  if (event.tag === "attendance-sync") {
    event.waitUntil(doSync());
  }
});

self.addEventListener("online", () => {
  console.log("SW: online event → auto-sync");
  self.registration.sync.register("attendance-sync");
  doSync(); // fallback
});

/* Fallback periodic retry every 60 seconds */
setInterval(() => {
  self.registration?.sync?.register("attendance-sync").catch(() => {});
  doSync();
}, 60000);

/* ---------------- Main Sync Logic ---------------- */

async function doSync() {
  const queue = (await idbGet(ATT_KEY)) || [];
  if (queue.length === 0) return;

  const token = await idbGet(AUTH_KEY);
  if (!token) return; // user logged out? Do NOT delete queue

  try {
    const payload = queue.map((q) => ({
      client_tx_id: q.client_tx_id,
      session_id: q.session_id,
      student_id: "ignored",
      device_id: q.device_id,
      marked_at: q.marked_at,
    }));

    const res = await fetch(`${API_BASE}/attendance/batch`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + token,
      },
      body: JSON.stringify(payload),
    });

    if (!res.ok) return;

    const json = await res.json();

    const processed = new Set(
      json.results
        .filter((r) =>
          ["accepted", "duplicate", "already_marked", "invalid_session"]
            .includes(r.status)
        )
        .map((r) => r.client_tx_id)
    );

    const remaining = queue.filter((q) => !processed.has(q.client_tx_id));
    await idbSet(ATT_KEY, remaining);

    const clients = await self.clients.matchAll();
    clients.forEach((c) => c.postMessage({ type: "SYNC_DONE" }));
  } catch (err) {
    console.warn("SW Sync Error:", err);
  }
}
