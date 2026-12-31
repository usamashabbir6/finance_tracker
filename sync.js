// Cloud saving with Firebase: Authentication (email and password) and Cloud Firestore, over their web APIs.
// Every account can read and write only users/<its own id>/records. See firestore.rules.

const AUTH = 'https://identitytoolkit.googleapis.com/v1/accounts:';
const TOKEN = 'https://securetoken.googleapis.com/v1/token';
const DATA = 'https://firestore.googleapis.com/v1/';

const MESSAGES = {
  EMAIL_EXISTS: 'This email already has an account. Tap Sign in instead.',
  INVALID_LOGIN_CREDENTIALS: 'The email or password is wrong.',
  INVALID_PASSWORD: 'The email or password is wrong.',
  EMAIL_NOT_FOUND: 'The email or password is wrong.',
  INVALID_EMAIL: 'That email address is not valid.',
  MISSING_PASSWORD: 'Type your password.',
  WEAK_PASSWORD: 'Use a password with at least 6 characters.',
  PASSWORD_DOES_NOT_MEET_REQUIREMENTS: 'Use a longer password with letters and numbers.',
  USER_DISABLED: 'This account has been turned off.',
  ADMIN_ONLY_OPERATION: 'New accounts are turned off for this app.',
  OPERATION_NOT_ALLOWED: 'Email sign-in is not turned on in Firebase.',
  TOO_MANY_ATTEMPTS_TRY_LATER: 'Too many tries. Wait a few minutes and try again.',
};
// How far this device has read. Use a new name whenever the app learns new fields: an older version skipped
// them, so everything must be read once more.
const CURSOR = 'cursor4';
class CloudError extends Error { constructor(message, code) { super(message); this.code = code; } }

const encode = (v) => (v === null ? { nullValue: null } : typeof v === 'string' ? { stringValue: v } : { doubleValue: v });
const decode = (f) => ('doubleValue' in f ? Number(f.doubleValue) : 'integerValue' in f ? Number(f.integerValue) : 'stringValue' in f ? f.stringValue : null);
const mapOf = (o, fn) => ({ mapValue: { fields: Object.fromEntries(Object.entries(o).map(([k, v]) => [k, fn(v)])) } });

export function createSync({ store, config, fetch = (...a) => globalThis.fetch(...a), onData = () => {}, onState = () => {} }) {
  const root = `projects/${config.projectId}/databases/(default)/documents`;
  let session = null, running = null, again = false, timer;
  const state = { user: null, status: 'off', message: '' }; // off | busy | done | offline | error | signin
  const tell = (status, message = '') => { state.status = status; state.message = message; state.user = session?.email || null; onState({ ...state }); };

  async function call(url, body, token) {
    const form = body instanceof URLSearchParams;
    let r;
    try {
      r = await fetch(url, { method: 'POST', body: form ? body : JSON.stringify(body), referrerPolicy: 'strict-origin-when-cross-origin', signal: AbortSignal.timeout(25000),
        headers: { 'Content-Type': form ? 'application/x-www-form-urlencoded' : 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) } });
    } catch { throw new CloudError('No internet connection.', 'offline'); }
    const j = await r.json().catch(() => ({}));
    if (r.ok) return j;
    const e = (Array.isArray(j) ? j[0] : j)?.error || {};
    const code = String(e.message || '').split(' ')[0];
    throw new CloudError(MESSAGES[code] || (r.status === 429 ? 'The free daily limit is used up. Saving to the cloud continues tomorrow.' : `The cloud did not accept this (${r.status}).`),
      r.status >= 500 || r.status === 429 ? 'busy' : MESSAGES[code] ? code : e.status || code || String(r.status));
  }
  async function token(force) {
    if (!force && session.expires - 60000 > Date.now()) return session.idToken;
    const s = session;
    try {
      const j = await call(`${TOKEN}?key=${config.apiKey}`, new URLSearchParams({ grant_type: 'refresh_token', refresh_token: s.refreshToken }));
      const next = { ...s, idToken: j.id_token, refreshToken: j.refresh_token, expires: Date.now() + Number(j.expires_in) * 1000 };
      if (session !== s) throw new CloudError('Signed out.', 'stopped');
      session = next; await store.set('session', next);
      return next.idToken;
    } catch (e) {
      if (['offline', 'busy', 'stopped'].includes(e.code)) throw e;
      throw new CloudError('Please sign in again to keep saving to the cloud.', 'signin');
    }
  }
  async function data(path, body) {
    try { return await call(DATA + path, body, await token()); } catch (e) {
      if (e.code !== 'UNAUTHENTICATED') throw e;
      return call(DATA + path, body, await token(true));
    }
  }

  async function pull(uid) {
    const since = await store.get(CURSOR);
    const query = { from: [{ collectionId: 'records' }] };
    // Look back two extra minutes so a slow upload from another phone is never missed.
    if (since) query.where = { fieldFilter: { field: { fieldPath: 'at' }, op: 'GREATER_THAN', value: { timestampValue: new Date(Date.parse(since) - 120000).toISOString() } } };
    const rows = (await data(`${root}/users/${uid}:runQuery`, { structuredQuery: query })).filter((r) => r.document);
    const fields = (m) => m?.mapValue?.fields || {};
    const docs = rows.map(({ document: d }) => ({ id: d.name.split('/').pop(),
      v: Object.fromEntries(Object.entries(fields(d.fields?.v)).map(([k, f]) => [k, decode(f)])),
      u: Object.fromEntries(Object.entries(fields(d.fields?.u)).map(([k, f]) => [k, decode(f)])) }));
    if (session?.uid !== uid) return;
    const known = docs.filter((d) => /^(d_\d{4}-\d\d-\d\d|m_\d{4}-\d\d|s_main)$/.test(d.id));
    const changed = known.length ? await store.merge(known) : 0;
    const last = rows.map((r) => r.document.fields?.at?.timestampValue).filter(Boolean).sort().pop();
    if (last && (!since || last > since)) await store.set(CURSOR, last);
    if (changed) await onData();
  }
  async function push(uid) {
    for (;;) {
      const all = await store.pending();
      if (!all.length || session?.uid !== uid) return;
      const batch = all.slice(0, 200);
      await data(`${root}:commit`, { writes: batch.map((d) => ({
        update: { name: `${root}/users/${uid}/records/${d.id}`, fields: { v: mapOf(d.v, encode), u: mapOf(d.u, (n) => ({ integerValue: String(n) })) } },
        // Only the changed fields are sent, so two phones editing the same day do not erase each other.
        updateMask: { fieldPaths: Object.keys(d.u).flatMap((p) => [`v.${p}`, `u.${p}`]) },
        updateTransforms: [{ fieldPath: 'at', setToServerValue: 'REQUEST_TIME' }],
      })) });
      await store.uploaded(batch);
    }
  }

  function sync() {
    if (!session) return Promise.resolve();
    clearTimeout(timer);
    if (running) { again = true; return running; }
    running = (async () => {
      tell('busy');
      try {
        do { again = false; const { uid } = session; await pull(uid); if (session) await push(uid); } while (again && session);
        if (session) tell('done');
      } catch (e) {
        if (!session || e.code === 'stopped') return;
        if (e.code === 'offline' || e.code === 'busy') tell('offline', e.message);
        else if (e.code === 'signin') tell('signin', e.message);
        else { console.error(e); tell('error', e.code === 'PERMISSION_DENIED' ? 'Firebase refused access. Check the Firestore rules.' : e.message); }
      }
    })().finally(() => { running = null; });
    return running;
  }

  async function begin(kind, email, password, mayReplace) {
    const j = await call(`${AUTH}${kind}?key=${config.apiKey}`, { email, password, returnSecureToken: true });
    const owner = await store.get('owner');
    if (owner && owner !== j.localId) {
      if (!(await mayReplace())) return false;
      await store.wipe(); await store.set(CURSOR, null);
      await onData();
    }
    if (running) await running;
    if (owner !== j.localId) { await store.set(CURSOR, null); await store.queueAll(); await store.set('owner', j.localId); }
    session = { uid: j.localId, email: j.email, idToken: j.idToken, refreshToken: j.refreshToken, expires: Date.now() + Number(j.expiresIn) * 1000 };
    await store.set('session', session);
    await sync();
    return true;
  }

  return {
    state: () => ({ ...state }),
    async start() { session = (await store.get('session')) || null; tell(session ? 'busy' : 'off'); return sync(); },
    /** Call after each local change; waits for a short pause in typing. */
    soon() { if (!session) return; clearTimeout(timer); tell('busy'); timer = setTimeout(sync, 1500); },
    sync,
    /** Proves to the reminder script who is asking. */
    async idToken() { if (!session) throw new CloudError('Turn on cloud saving first.', 'signin'); return token(); },
    signIn: (email, password, mayReplace) => begin('signInWithPassword', email, password, mayReplace),
    signUp: (email, password, mayReplace) => begin('signUp', email, password, mayReplace),
    resetPassword: (email) => call(`${AUTH}sendOobCode?key=${config.apiKey}`, { requestType: 'PASSWORD_RESET', email }),
    async signOut() { await sync(); session = null; clearTimeout(timer); await store.set('session', null); tell('off'); },
  };
}
