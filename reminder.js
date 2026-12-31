// Daily reminder. This device registers for notifications; a small script in the owner's Google account
// sends one at the chosen time (reminder/Code.gs). Only the notification address, time and time zone are sent.

const MESSAGES = {
  account: 'This account cannot set reminders. Sign in with the account that owns the app.',
  address: 'This browser’s notifications are not supported.',
  offline: 'No internet connection. Try again when you are online.',
};
const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Karachi';

export function createReminder({ store, config, getToken, fetch = (...a) => globalThis.fetch(...a), env = globalThis }) {
  let saved = null; // { time, endpoint, zone } while the reminder is on
  const keyBytes = () => Uint8Array.from(atob(config.key.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
  async function send(action, extra) {
    const token = await getToken();
    let j;
    try {
      // text/plain keeps this a simple request, which Apps Script needs
      const r = await fetch(config.url, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify({ action, token, ...extra }), signal: AbortSignal.timeout(30000) });
      j = await r.json();
    } catch { throw new Error(MESSAGES.offline); }
    if (!j.ok) throw new Error(MESSAGES[j.error] || `The reminder service did not accept this (${j.error}).`);
  }
  const subscription = async () => (await env.navigator.serviceWorker.ready).pushManager.getSubscription();
  async function register(time, sub) {
    const next = { time, endpoint: sub.endpoint, zone: zone() };
    await send('set', { ...next, old: saved?.endpoint });
    saved = next; await store.set('reminder', next);
  }
  return {
    state: () => saved,
    /** 'yes', 'install' (iPhone: only the Home Screen app can get notifications) or 'no' */
    support(ios, standalone) {
      if (ios && !standalone) return 'install';
      return 'serviceWorker' in env.navigator && 'PushManager' in env && 'Notification' in env ? 'yes' : 'no';
    },
    /** Loads the setting, and registers again if the phone changed its address or time zone. */
    async start() {
      saved = (await store.get('reminder')) || null;
      if (!saved || !('PushManager' in env)) return;
      const sub = await subscription();
      if (sub && (sub.endpoint !== saved.endpoint || zone() !== saved.zone)) await register(saved.time, sub);
      else if (!sub || env.Notification.permission !== 'granted') { saved = null; await store.set('reminder', null); }
    },
    async turnOn(time) {
      // Must come first: iPhone shows the question only straight after a tap.
      if ((await env.Notification.requestPermission()) !== 'granted') throw new Error('Notifications are blocked. Allow them for Finance Tracker in your phone’s Settings, then try again.');
      const push = (await env.navigator.serviceWorker.ready).pushManager;
      const sub = (await push.getSubscription()) || (await push.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes() }));
      await register(time, sub);
    },
    async setTime(time) { const sub = await subscription(); if (!sub) throw new Error('Turn the reminder on again.'); await register(time, sub); },
    test: () => send('test', { endpoint: saved.endpoint }),
    async turnOff() {
      const old = saved;
      await send('remove', { endpoint: old.endpoint });
      saved = null; await store.set('reminder', null);
      await (await subscription())?.unsubscribe();
    },
  };
}
