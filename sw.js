// Keeps a copy of the app on the phone so it opens without internet.
// Change VERSION whenever any app file changes, or phones will keep the old copy.
const PREFIX = 'pkr-finance-tracker-';
const VERSION = '5';
const FILES = ['./', 'index.html', 'style.css', 'app.js', 'logic.js', 'db.js', 'sync.js', 'reminder.js', 'config.js', 'manifest.webmanifest', 'icon-180.png', 'icon-192.png', 'icon-512.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(PREFIX + VERSION)
    .then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' }))))
    .then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  // Other apps on the same github.io address share this storage, so only remove our own old copies.
  e.waitUntil(caches.keys()
    .then((ks) => Promise.all(ks.filter((k) => k.startsWith(PREFIX) && k !== PREFIX + VERSION).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(caches.open(PREFIX + VERSION)
    .then((c) => c.match(e.request, { ignoreSearch: true }))
    .then((hit) => hit || fetch(e.request)));
});
// The daily reminder. iPhone requires every push to show a notification.
self.addEventListener('push', (e) => {
  e.waitUntil(self.registration.showNotification('Finance Tracker', { body: 'Time to add today’s spending.', icon: 'icon-192.png', tag: 'daily-reminder' }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window' }).then((open) => (open.length ? open[0].focus() : self.clients.openWindow('./'))));
});
