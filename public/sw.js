// SetDefter service worker: uygulama olarak kurulabilmesi için. Veriyi önbelleğe almaz, her şey canlı gelir.
self.addEventListener('install', (e) => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).pathname === '/api') return;
  e.respondWith(fetch(e.request).catch(() => new Response('<h1 style="font-family:sans-serif">İnternet bağlantısı yok</h1><p style="font-family:sans-serif">Bağlantı gelince sayfayı yenile.</p>', { headers: { 'Content-Type': 'text/html; charset=utf-8' } })));
});
