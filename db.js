// The database: IndexedDB, stored inside the browser on this device.
import { defaultSettings } from './logic.js';

const NAME = 'pkr-finance-tracker';
let db;

function open() {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(NAME, 1);
    r.onupgradeneeded = () => {
      r.result.createObjectStore('days', { keyPath: 'd' });
      r.result.createObjectStore('months', { keyPath: 'm' });
      r.result.createObjectStore('settings', { keyPath: 'id' });
    };
    r.onsuccess = () => {
      db = r.result;
      db.onversionchange = () => { db.close(); db = null; };
      db.onclose = () => { db = null; };
      resolve(db);
    };
    r.onerror = () => reject(r.error);
    r.onblocked = () => reject(new Error('The database is in use in another tab.'));
  });
}

/** Resolves only when the browser confirms the write is complete. */
async function write(stores, work) {
  if (!db) await open();
  let t;
  // A phone can close the connection while the app is in the background: reopen once.
  try { t = db.transaction(stores, 'readwrite'); } catch { await open(); t = db.transaction(stores, 'readwrite'); }
  return new Promise((resolve, reject) => {
    t.oncomplete = () => resolve();
    t.onerror = t.onabort = () => reject(t.error || new Error('Save failed'));
    work(t);
  });
}

export async function loadAll() {
  if (!db) await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction(['days', 'months', 'settings']);
    const d = t.objectStore('days').getAll(), m = t.objectStore('months').getAll(), s = t.objectStore('settings').get('main');
    t.oncomplete = () => resolve({
      days: new Map(d.result.map((r) => [r.d, r])),
      months: new Map(m.result.map((r) => [r.m, r])),
      settings: { ...defaultSettings(), ...(s.result || {}) },
    });
    t.onerror = t.onabort = () => reject(t.error);
  });
}

export const save = (store, record) => write([store], (t) => t.objectStore(store).put(record));

/** Replaces everything in one step: either all of it is restored or nothing changes. */
export const replaceAll = ({ days, months, settings }) => write(['days', 'months', 'settings'], (t) => {
  for (const s of ['days', 'months', 'settings']) t.objectStore(s).clear();
  for (const r of days) t.objectStore('days').put(r);
  for (const r of months) t.objectStore('months').put(r);
  t.objectStore('settings').put(settings);
});
