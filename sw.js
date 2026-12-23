/* Lets the installed app open without a connection. Online it always asks the server first,
   so a new version shows at once and an old page never runs with new scripts. */
const NAME = 'omr-app-v1', SHELL = ['./', 'config.js', 'cloud.js', 'omr.js', 'sheet.js', 'roster.js', 'analysis.js', 'report.js', 'live.js', 'live-worker.js', 'app.js', 'manifest.webmanifest', 'icons/icon.svg', 'icons/icon-192.png'];
/* fixed versions of outside libraries, and fonts: once fetched they do not change */
const LIB = /^https:\/\/(www\.gstatic\.com\/firebasejs|cdnjs\.cloudflare\.com\/ajax\/libs|fonts\.googleapis\.com|fonts\.gstatic\.com)\//;
self.addEventListener('install', e => { self.skipWaiting(); e.waitUntil(caches.open(NAME).then(c => c.addAll(SHELL.map(u => new Request(u, { cache: 'reload' }))))); });
self.addEventListener('activate', e => e.waitUntil((async () => { for (const k of await caches.keys()) if (k.startsWith('omr-app-') && k !== NAME) await caches.delete(k); await self.clients.claim(); })()));
const keep = async (key, res) => { if (res.ok || res.type === 'opaque') { const copy = res.clone(); try { await (await caches.open(NAME)).put(key, copy); } catch { } } return res; };
self.addEventListener('fetch', e => {
  const r = e.request; if (r.method !== 'GET') return; const u = new URL(r.url);
  if (u.origin === location.origin && u.href.startsWith(self.registration.scope)) {
    const key = r.mode === 'navigate' ? './' : u.origin + u.pathname;
    e.respondWith(fetch(r.mode === 'navigate' ? r.url : r, { cache: 'no-cache' }).then(res => keep(key, res)).catch(async x => await caches.match(key) || Promise.reject(x)));
  } else if (LIB.test(r.url)) e.respondWith(caches.match(r).then(hit => hit || fetch(r).then(res => keep(r, res))));
});
