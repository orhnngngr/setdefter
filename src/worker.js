import { handle } from './api.js';
// Ayrı giriş adresleri: her biri aynı uygulamayı açar, uygulama adrese göre platformu seçer.
const GIRIS = new Set(['/giderler', '/ik-personel', '/plato-maliyet', '/yonetmen', '/admin']);
export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname === '/api') return handle(request, env, ctx);
    const p = url.pathname.replace(/\/+$/, '');
    if (p !== url.pathname && GIRIS.has(p)) return Response.redirect(url.origin + p + url.search + url.hash, 301);
    if (GIRIS.has(p)) return env.ASSETS.fetch(new Request(new URL('/', url), request));
    return env.ASSETS.fetch(request);
  },
};
