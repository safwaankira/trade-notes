// Server base URL, stored in the extension's own IndexedDB (no "storage" permission needed).
const TN_DEFAULT_SERVER = 'https://trade-notes.fly.dev';

function tnDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('trade-notes', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('kv');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function tnGetServer() {
  try {
    const db = await tnDb();
    const v = await new Promise((resolve) => {
      const r = db.transaction('kv').objectStore('kv').get('server');
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => resolve(null);
    });
    return typeof v === 'string' && v ? v : TN_DEFAULT_SERVER;
  } catch {
    return TN_DEFAULT_SERVER;
  }
}

async function tnSetServer(url) {
  const db = await tnDb();
  await new Promise((resolve, reject) => {
    const tx = db.transaction('kv', 'readwrite');
    tx.objectStore('kv').put(url, 'server');
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
  });
}
