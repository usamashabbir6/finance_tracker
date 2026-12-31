// The database on this device (IndexedDB). It works with or without internet.
// Next to each amount it keeps the time it was last changed, so cloud sync can tell which copy is newer.
import { defaultSettings, isCategory, FUNDS, INCOME_FIELDS } from './logic.js';

const fids = FUNDS.map((f) => f.id), isFund = (i) => fids.includes(i);
const MONTH_FIELDS = [...INCOME_FIELDS.map((f) => f.id), ...fids.flatMap((f) => ['saved_' + f, 'out_' + f])];
const GROUPS = { names: (i) => isCategory(i) || isFund(i), hidden: isCategory, budgets: isCategory, targets: isFund, opening: isFund };
const PLAIN = ['nearLimit', 'highDay'];
const amount = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1e10;

/* ---------- records <-> single fields ----------
   ids: d_2027-01-31 (a day), m_2027-01 (a month), s_main (settings). A removed field is null. */
export function toFields(kind, r) {
  const out = {};
  if (kind === 'd') for (const [c, v] of Object.entries(r?.a || {})) if (isCategory(c) && v > 0) out[c] = v;
  if (kind === 'm') for (const f of MONTH_FIELDS) if (r?.[f] > 0) out[f] = r[f];
  if (kind === 's') {
    for (const [g, known] of Object.entries(GROUPS)) for (const [i, v] of Object.entries(r?.[g] || {})) if (known(i) && v) out[`${g}_${i}`] = v;
    for (const p of PLAIN) if (r?.[p] !== undefined) out[p] = r[p];
  }
  return out;
}
function setField(kind, r, path, v) {
  const gone = v === null || v === undefined;
  const put = (o, k) => { if (gone) delete o[k]; else o[k] = v; };
  if (kind === 'd') put(r.a, path);
  else if (kind === 'm') put(r, path);
  else if (PLAIN.includes(path)) r[path] = gone ? defaultSettings()[path] : v;
  else { const i = path.indexOf('_'), g = path.slice(0, i); r[g] = { ...r[g] }; put(r[g], path.slice(i + 1)); }
}
export function validField(id, path, v) {
  if (/^d_\d{4}-\d\d-\d\d$/.test(id)) return isCategory(path) && (v === null || amount(v));
  if (/^m_\d{4}-\d\d$/.test(id)) return MONTH_FIELDS.includes(path) && (v === null || amount(v));
  if (id !== 's_main') return false;
  if (path === 'nearLimit') return v === null || (amount(v) && v >= 10 && v <= 100);
  if (path === 'highDay') return v === null || amount(v);
  const i = path.indexOf('_'), g = path.slice(0, i);
  if (!Object.hasOwn(GROUPS, g) || !GROUPS[g](path.slice(i + 1))) return false;
  return v === null || (g === 'hidden' ? v === 1 : g === 'names' ? typeof v === 'string' && v.length <= 40 : amount(v));
}
const STORE = { d: 'days', m: 'months', s: 'settings' };
const locate = (id) => ({ kind: id[0], store: STORE[id[0]], key: id.slice(2) });
const blank = (kind, key) => (kind === 'd' ? { d: key, a: {} } : kind === 'm' ? { m: key } : defaultSettings());
export const changesBetween = (kind, before, after) => {
  const a = toFields(kind, before), b = toFields(kind, after), out = {};
  for (const p of new Set([...Object.keys(a), ...Object.keys(b)])) if (a[p] !== b[p]) out[p] = b[p] ?? null;
  return out;
};

export function openStore(name) {
  let db;
  const open = () => new Promise((resolve, reject) => {
    const r = indexedDB.open(name, 2);
    r.onupgradeneeded = (e) => {
      if (e.oldVersion < 1) {
        r.result.createObjectStore('days', { keyPath: 'd' });
        r.result.createObjectStore('months', { keyPath: 'm' });
        r.result.createObjectStore('settings', { keyPath: 'id' });
      }
      if (e.oldVersion < 2) {
        r.result.createObjectStore('stamps', { keyPath: 'id' }); // { id, u: {field: time}, dirty: [fields not in the cloud yet] }
        r.result.createObjectStore('kv', { keyPath: 'k' });
      }
    };
    r.onsuccess = () => {
      db = r.result;
      db.onversionchange = () => { db.close(); db = null; };
      db.onclose = () => { db = null; };
      resolve();
    };
    r.onerror = () => reject(r.error);
    r.onblocked = () => reject(new Error('The database is in use in another tab.'));
  });
  /** Runs work(transaction) and resolves only when the browser confirms it is complete. */
  async function run(stores, mode, work) {
    if (!db) await open();
    let t;
    // A phone can close the connection while the app is in the background: reopen once.
    try { t = db.transaction(stores, mode); } catch { await open(); t = db.transaction(stores, mode); }
    return new Promise((resolve, reject) => {
      let out;
      t.oncomplete = () => resolve(typeof out === 'function' ? out() : out);
      t.onerror = t.onabort = () => reject(t.error || new Error('Database error'));
      out = work(t);
    });
  }
  const ALL = ['days', 'months', 'settings', 'stamps'];
  /** Reads one record and its stamps, then lets edit() change both, all inside one transaction. */
  function edit(t, id, change) {
    const { kind, store, key } = locate(id);
    const a = t.objectStore(store).get(key), b = t.objectStore('stamps').get(id);
    b.onsuccess = () => {
      const rec = structuredClone(a.result || blank(kind, key)), st = b.result || { id, u: {}, dirty: [] };
      if (change(rec, st, kind) === false) return;
      t.objectStore(store).put(rec); t.objectStore('stamps').put(st);
    };
  }
  const stampChange = (changes, now) => (rec, st, kind) => {
    for (const [p, v] of Object.entries(changes)) {
      setField(kind, rec, p, v);
      st.u[p] = Math.max(now, (st.u[p] || 0) + 1);
      if (!st.dirty.includes(p)) st.dirty.push(p);
    }
  };

  return {
    loadAll: () => run(ALL, 'readonly', (t) => {
      const d = t.objectStore('days').getAll(), m = t.objectStore('months').getAll(), s = t.objectStore('settings').get('main');
      return () => ({
        days: new Map(d.result.map((r) => [r.d, r])), months: new Map(m.result.map((r) => [r.m, r])),
        settings: { ...defaultSettings(), ...(s.result || {}) },
      });
    }),
    /** changes = { field: value or null }. Only these fields are touched. */
    save: (id, changes, now = Date.now()) => run(ALL, 'readwrite', (t) => { edit(t, id, stampChange(changes, now)); }),
    saveBackupDate: (day) => run(['settings'], 'readwrite', (t) => {
      const s = t.objectStore('settings'), r = s.get('main');
      r.onsuccess = () => s.put({ ...defaultSettings(), ...(r.result || {}), lastBackup: day });
    }),
    /** Restores a backup in one step. Records missing from the backup are removed, here and in the cloud. */
    replaceAll: ({ days, months, settings }, now = Date.now()) => run(ALL, 'readwrite', (t) => {
      const next = new Map([...days.map((r) => ['d_' + r.d, r]), ...months.map((r) => ['m_' + r.m, r]), ['s_main', settings]]);
      const old = new Map(), d = t.objectStore('days').getAll(), m = t.objectStore('months').getAll(), s = t.objectStore('settings').get('main');
      s.onsuccess = () => {
        for (const r of d.result) old.set('d_' + r.d, r);
        for (const r of m.result) old.set('m_' + r.m, r);
        if (s.result) old.set('s_main', s.result);
        for (const id of new Set([...old.keys(), ...next.keys()])) {
          const changes = changesBetween(id[0], old.get(id), next.get(id) || (id === 's_main' ? defaultSettings() : undefined));
          // Every restored field gets a new time, so the backup also wins over other phones.
          for (const [p, v] of Object.entries(toFields(id[0], next.get(id)))) changes[p] = v;
          edit(t, id, (rec, st, kind) => { stampChange(changes, now)(rec, st, kind); if (id === 's_main') rec.lastBackup = settings.lastBackup || ''; });
        }
      };
    }),

    /* ----- used by sync.js ----- */
    /** docs = [{ id, v: {field: value}, u: {field: time} }]. The newer copy of each field wins. */
    merge: (docs) => run(ALL, 'readwrite', (t) => {
      let changed = 0;
      for (const doc of docs) edit(t, doc.id, (rec, st, kind) => {
        const have = toFields(kind, rec);
        let touched = false;
        for (const [p, cu] of Object.entries(doc.u)) {
          const v = doc.v[p] ?? null, lu = st.u[p] || 0;
          if (!Number.isSafeInteger(cu) || cu <= 0 || !validField(doc.id, p, v)) continue;
          if (cu >= lu) {
            if ((have[p] ?? null) !== v) { setField(kind, rec, p, v); changed++; touched = true; }
            if (cu !== lu || st.dirty.includes(p)) { st.u[p] = cu; st.dirty = st.dirty.filter((x) => x !== p); touched = true; }
          } else if (!st.dirty.includes(p)) { st.dirty.push(p); touched = true; }
        }
        return touched;
      });
      return () => changed;
    }),
    /** Fields the cloud does not have yet. */
    pending: () => run(ALL, 'readonly', (t) => {
      const got = Object.fromEntries(ALL.map((s) => [s, t.objectStore(s).getAll()]));
      return () => {
        const recs = new Map([...got.days.result.map((r) => ['d_' + r.d, r]), ...got.months.result.map((r) => ['m_' + r.m, r]), ...got.settings.result.map((r) => ['s_main', r])]);
        return got.stamps.result.filter((s) => s.dirty.length).map((s) => {
          const f = toFields(s.id[0], recs.get(s.id));
          return { id: s.id, v: Object.fromEntries(s.dirty.map((p) => [p, f[p] ?? null])), u: Object.fromEntries(s.dirty.map((p) => [p, s.u[p]])) };
        });
      };
    }),
    /** After a successful upload: clear only what has not been edited again meanwhile. */
    uploaded: (sent) => run(ALL, 'readwrite', (t) => {
      for (const doc of sent) edit(t, doc.id, (rec, st) => { st.dirty = st.dirty.filter((p) => !(p in doc.u) || st.u[p] !== doc.u[p]); });
    }),
    /** First sign-in: queue everything already on this device. */
    queueAll: () => run(ALL, 'readwrite', (t) => {
      const d = t.objectStore('days').getAllKeys(), m = t.objectStore('months').getAllKeys(), s = t.objectStore('settings').getAllKeys();
      s.onsuccess = () => {
        for (const id of [...d.result.map((k) => 'd_' + k), ...m.result.map((k) => 'm_' + k), ...s.result.map(() => 's_main')]) edit(t, id, (rec, st, kind) => {
          for (const p of Object.keys(toFields(kind, rec))) st.u[p] ||= 1;
          st.dirty = Object.keys(st.u);
        });
      };
    }),
    get: (k) => run(['kv'], 'readonly', (t) => { const r = t.objectStore('kv').get(k); return () => r.result?.v; }),
    set: (k, v) => run(['kv'], 'readwrite', (t) => { t.objectStore('kv').put({ k, v }); }),
    /** Removes the records on this device only. */
    wipe: () => run(ALL, 'readwrite', (t) => { for (const s of ALL) t.objectStore(s).clear(); }),
  };
}
