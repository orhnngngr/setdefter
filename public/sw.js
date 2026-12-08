// SetDefter service worker: uygulamanın kabuğunu telefonda saklar, böylece internet yokken de açılır.
// Veriler (api) burada saklanmaz; onları uygulama kendisi cihazda tutar ve kuyruğa alır.
const KAP = 'sd-kabuk-v4';
const KABUK = ['/', '/config.js', '/sw.js', '/icon-192.png', '/icon-512.png', '/icon-180.png',
  '/manifest-kapi.webmanifest', '/manifest-gider.webmanifest', '/manifest-ik.webmanifest', '/manifest-maliyet.webmanifest', '/manifest-yonetmen.webmanifest', '/manifest-admin.webmanifest'];
const GIRIS = ['/giderler', '/ik-personel', '/plato-maliyet', '/yonetmen', '/admin'];
self.addEventListener('install', (e) => e.waitUntil(caches.open(KAP).then((c) => c.addAll(KABUK).catch(() => {})).then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== KAP).map((k) => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || u.pathname === '/api') return;
  const sayfa = e.request.mode === 'navigate' || GIRIS.includes(u.pathname.replace(/\/+$/, ''));
  const anahtar = sayfa ? '/' : u.pathname;
  // önce internet (her zaman en yeni sürüm), olmazsa telefondaki kopya
  e.respondWith(fetch(e.request).then((r) => {
    if (r.ok && (sayfa || KABUK.includes(u.pathname))) { const k = r.clone(); caches.open(KAP).then((c) => c.put(anahtar, k)); }
    return r;
  }).catch(() => caches.match(anahtar).then((r) => r || new Response('<h1 style="font-family:sans-serif">İnternet bağlantısı yok</h1><p style="font-family:sans-serif">Uygulamayı bir kez internetle açınca internetsiz de çalışır.</p>', { headers: { 'Content-Type': 'text/html; charset=utf-8' } }))));
});

// Anlık bildirim: sunucu şifreli gönderir, burada gösterilir; dokununca ilgili ekran açılır.
self.addEventListener('push', (e) => {
  let d = {}; try { d = e.data ? e.data.json() : {}; } catch (x) { d = { title: 'SetDefter', body: e.data && e.data.text() }; }
  e.waitUntil((async () => {
    if (d.badge != null && self.navigator.setAppBadge) { try { d.badge ? await self.navigator.setAppBadge(d.badge) : await self.navigator.clearAppBadge(); } catch (x) {} }
    await self.registration.showNotification(d.title || 'SetDefter', { body: d.body || '', icon: '/icon-192.png', badge: '/icon-192.png', tag: d.tag, renotify: !!d.tag, data: { url: d.url || '/' } });
  })());
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = new URL(e.notification.data?.url || '/', self.location.origin).href;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((ws) => {
    const w = ws.find((x) => x.url.split('#')[0] === url.split('#')[0]);
    if (w) { w.navigate(url).catch(() => {}); return w.focus(); }
    return self.clients.openWindow(url);
  }));
});
