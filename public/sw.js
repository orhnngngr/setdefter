// SetDefter service worker: uygulamanın kabuğunu telefonda saklar, böylece internet yokken de açılır.
// Veriler (api) burada saklanmaz; onları uygulama kendisi cihazda tutar ve kuyruğa alır.
const KAP = 'sd-kabuk-v3';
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
