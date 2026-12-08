// SetDefter sunucusu (Cloudflare Worker + D1).
// Kullanıcı adı + şifre burada doğrulanır, yetkiler burada kontrol edilir.
// Veritabanı wrangler.jsonc'deki DB bağlantısıdır; ilk yayında Cloudflare kendiliğinden oluşturur.

const YAZAR = { yapim: ['gider','avans','kasa','personel','puantaj','gunluk','cari','odeme','butce'], reji: ['gider','avans','kasa'], plato: ['personel','puantaj','gunluk'], muhasebe: ['cari','odeme','butce'], yonetmen: [] };
const FROL = ['yapim','reji','plato','muhasebe','yonetmen'];
const ITER = 100000; // Cloudflare Workers PBKDF2 üst sınırı

const SCHEMA = [
  "CREATE TABLE IF NOT EXISTS kullanicilar (id TEXT PRIMARY KEY, u TEXT UNIQUE NOT NULL, ad TEXT NOT NULL, sifre TEXT NOT NULL, rol TEXT NOT NULL DEFAULT 'uye', created_at TEXT)",
  "CREATE TABLE IF NOT EXISTS oturumlar (h TEXT PRIMARY KEY, user_id TEXT NOT NULL, bitis INTEGER NOT NULL)",
  "CREATE TABLE IF NOT EXISTS filmler (id TEXT PRIMARY KEY, ad TEXT NOT NULL, tur TEXT, durum TEXT, baslangic TEXT, bitis TEXT, not_ TEXT, created_at TEXT)",
  "CREATE TABLE IF NOT EXISTS uyeler (film_id TEXT NOT NULL, user_id TEXT NOT NULL, rol TEXT NOT NULL, PRIMARY KEY (film_id, user_id))",
  "CREATE TABLE IF NOT EXISTS kayitlar (id TEXT PRIMARY KEY, film_id TEXT NOT NULL, tur TEXT NOT NULL, sahip TEXT NOT NULL, sahip_ad TEXT, rol TEXT, veri TEXT NOT NULL, created_at TEXT, updated_at TEXT)",
  "CREATE INDEX IF NOT EXISTS kayit_film ON kayitlar(film_id)",
  "CREATE TABLE IF NOT EXISTS secenekler (tur TEXT NOT NULL, deger TEXT NOT NULL, PRIMARY KEY (tur, deger))",
  "CREATE TABLE IF NOT EXISTS ayarlar (k TEXT PRIMARY KEY, v TEXT)",
  "CREATE TABLE IF NOT EXISTS dosyalar (id TEXT PRIMARY KEY, kayit_id TEXT NOT NULL, film_id TEXT, sahip TEXT, mime TEXT, boyut INTEGER, data TEXT, created_at TEXT)",
  "CREATE INDEX IF NOT EXISTS dosya_kayit ON dosyalar(kayit_id)",
  "CREATE TABLE IF NOT EXISTS islemler (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT, user_id TEXT, ad TEXT, eylem TEXT, tur TEXT, kayit_id TEXT, film_id TEXT, ozet TEXT, once TEXT, sonra TEXT)",
  "CREATE INDEX IF NOT EXISTS islem_kayit ON islemler(kayit_id)",
  "CREATE INDEX IF NOT EXISTS islem_film ON islemler(film_id, id)",
  "CREATE TABLE IF NOT EXISTS bildirimler (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT NOT NULL, at TEXT, baslik TEXT, metin TEXT, url TEXT, etiket TEXT, okundu INTEGER DEFAULT 0)",
  "CREATE INDEX IF NOT EXISTS bildirim_user ON bildirimler(user_id, id)",
  "CREATE TABLE IF NOT EXISTS abonelikler (endpoint TEXT PRIMARY KEY, user_id TEXT NOT NULL, p256dh TEXT, auth TEXT, at TEXT)",
];
const GOC = ['ALTER TABLE kayitlar ADD COLUMN onay TEXT', 'ALTER TABLE kayitlar ADD COLUMN onaylayan TEXT', 'ALTER TABLE kayitlar ADD COLUMN onay_at TEXT', 'ALTER TABLE kayitlar ADD COLUMN onay_not TEXT'];
async function gocler(db) {
  for (const g of GOC) { try { await db.prepare(g).run(); } catch (e) { /* sütun zaten var */ } }
  await db.prepare("UPDATE kayitlar SET onay='onaylandi', onaylayan='Excel arşivi' WHERE (sahip='excel' OR sahip_ad='Excel arşivi') AND onay IS NULL").run();
}
let hazir = false;
import TOHUM from './tohum.js';
// Excel verileri sisteme bir kez, kendiliğinden yüklenir (dosya yükleme yok).
async function tohumla(db) {
  if (!TOHUM || !TOHUM.films) return;
  const surum = String(TOHUM.surum || '1');
  const v = await db.prepare("SELECT v FROM ayarlar WHERE k='tohum'").first();
  if (v && v.v === surum) return;
  for (const f0 of TOHUM.films) {
    // Aynı adda film zaten açılmışsa veriler onun içine yüklenir
    const ayni = await db.prepare("SELECT id FROM filmler WHERE lower(trim(ad))=lower(trim(?)) ORDER BY created_at LIMIT 1").bind(f0.esles || f0.ad).first();
    const f = ayni ? { ...f0, id: ayni.id } : f0;
    await db.prepare('INSERT OR IGNORE INTO filmler (id, ad, tur, durum, baslangic, bitis, not_, created_at) VALUES (?,?,?,?,?,?,?,?)')
      .bind(f.id, f.ad, f.tur ?? null, f.durum ?? null, f.baslangic || null, f.bitis || null, f.not_ ?? null, f.created_at || new Date().toISOString()).run();
    const K = f.kayitlar || [];
    for (let i = 0; i < K.length; i += 400) {
      const rows = K.slice(i, i + 400).map((r) => ({ id: r.id, tur: r.tur, sahip_ad: r.sahip_ad || 'Excel arşivi', veri: JSON.stringify(r.veri || {}), created_at: r.created_at }));
      await db.prepare(`INSERT OR IGNORE INTO kayitlar (id, film_id, tur, sahip, sahip_ad, rol, veri, created_at)
        SELECT json_extract(value,'$.id'), ?, json_extract(value,'$.tur'), 'excel', json_extract(value,'$.sahip_ad'), 'yapim', json_extract(value,'$.veri'), json_extract(value,'$.created_at') FROM json_each(?)`).bind(f.id, JSON.stringify(rows)).run();
    }
  }
  await db.prepare("INSERT INTO ayarlar (k, v) VALUES ('tohum', ?) ON CONFLICT(k) DO UPDATE SET v=excluded.v").bind(surum).run();
}

/* ---------- Web Push (VAPID + aes128gcm, RFC 8291/8292): ücretsiz, harici servis yok ---------- */
const b64u = (u8) => btoa(String.fromCharCode(...new Uint8Array(u8))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = (s) => { s = String(s).replace(/-/g, '+').replace(/_/g, '/'); const b = atob(s + '==='.slice((s.length + 3) % 4)); return Uint8Array.from(b, (c) => c.charCodeAt(0)); };
const cat = (...a) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of a) { o.set(x, i); i += x.length; } return o; };
async function vapid(db) {
  const r = await db.prepare("SELECT v FROM ayarlar WHERE k='vapid'").first();
  if (r) return JSON.parse(r.v);
  const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const o = { pub: b64u(await crypto.subtle.exportKey('raw', kp.publicKey)), jwk: await crypto.subtle.exportKey('jwk', kp.privateKey) };
  await db.prepare("INSERT OR IGNORE INTO ayarlar (k, v) VALUES ('vapid', ?)").bind(JSON.stringify(o)).run();
  return JSON.parse((await db.prepare("SELECT v FROM ayarlar WHERE k='vapid'").first()).v);
}
async function hkdf(salt, ikm, info, len) {
  const k = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, k, len * 8));
}
async function pushSifrele(p256dh, auth, metin) {
  const ua = unb64u(p256dh), sec = unb64u(auth);
  const as = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const asPub = new Uint8Array(await crypto.subtle.exportKey('raw', as.publicKey));
  const uaKey = await crypto.subtle.importKey('raw', ua, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const ecdh = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, as.privateKey, 256));
  const ikm = await hkdf(sec, ecdh, cat(enc.encode('WebPush: info\0'), ua, asPub), 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);
  const key = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, cat(enc.encode(metin), new Uint8Array([2]))));
  return cat(salt, new Uint8Array([0, 0, 16, 0]), new Uint8Array([asPub.length]), asPub, ct);
}
async function pushGonder(db, sub, veri) {
  const v = await vapid(db), aud = new URL(sub.endpoint).origin;
  const h = b64u(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' }))), p = b64u(enc.encode(JSON.stringify({ aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: 'mailto:bildirim@setdefter.app' })));
  const key = await crypto.subtle.importKey('jwk', v.jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(h + '.' + p));
  const govde = await pushSifrele(sub.p256dh, sub.auth, JSON.stringify(veri));
  const r = await fetch(sub.endpoint, { method: 'POST', headers: { Authorization: `vapid t=${h}.${p}.${b64u(sig)}, k=${v.pub}`, TTL: '86400', Urgency: 'normal', 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream' }, body: govde });
  if (r.status === 404 || r.status === 410) await db.prepare('DELETE FROM abonelikler WHERE endpoint=?').bind(sub.endpoint).run();
  return r.status;
}
export const _test = { pushSifrele, pushGonder, b64u, unb64u };

class Hata extends Error { constructor(m, k = 400) { super(m); this.kod = k; } }
const now = () => new Date().toISOString().replace(/\.\d+Z$/, 'Z');
const uid = () => crypto.randomUUID();
const enc = new TextEncoder();
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const unhex = (s) => new Uint8Array(s.match(/../g).map((h) => parseInt(h, 16)));

async function hashPw(pw, saltHex) {
  const salt = saltHex ? unhex(saltHex) : crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey('raw', enc.encode(pw), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt, iterations: ITER, hash: 'SHA-256' }, key, 256);
  return `pbkdf2$${ITER}$${hex(salt)}$${hex(bits)}`;
}
async function checkPw(pw, stored) {
  const [, , salt, want] = String(stored).split('$');
  if (!salt) return false;
  const got = (await hashPw(pw, salt)).split('$')[3];
  let d = got.length ^ want.length; for (let i = 0; i < got.length; i++) d |= got.charCodeAt(i) ^ want.charCodeAt(i);
  return d === 0;
}
const sha = async (s) => hex(await crypto.subtle.digest('SHA-256', enc.encode(s)));
function cleanU(u) {
  u = String(u || '').trim().toLocaleLowerCase('tr');
  if (!/^[\p{Ll}0-9._-]{3,30}$/u.test(u)) throw new Hata('Kullanıcı adı 3-30 karakter olmalı; harf, rakam, nokta ya da tire.');
  return u;
}
const rec = (r) => ({ ...r, veri: JSON.parse(r.veri || '{}') });

export async function handle(request, env, ctx) {
  const json = (data, status = 200, extra = {}) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extra } });
  if (!env.DB) return json({ hata: 'Veritabanı bağlı değil (DB).' }, 500);
  const db = env.DB;
  const one = (sql, ...p) => db.prepare(sql).bind(...p).first();
  const all = async (sql, ...p) => (await db.prepare(sql).bind(...p).all()).results;
  const run = (sql, ...p) => db.prepare(sql).bind(...p).run();

  try {
    if (!hazir) { await db.batch(SCHEMA.map((s) => db.prepare(s))); await gocler(db); await tohumla(db); await gocler(db); hazir = true; }
    const url = new URL(request.url);
    const a = url.searchParams.get('a') || '';
    let inp = {};
    if (request.method === 'POST') { try { inp = await request.json(); } catch { inp = {}; } }
    if (request.method === 'GET') for (const [k, v] of url.searchParams) if (k !== 'a') inp[k] = v;
    const secure = url.protocol === 'https:';
    const cookie = (v, age) => `sd=${v}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${secure ? '; Secure' : ''}`;
    const tok = (request.headers.get('Cookie') || '').match(/(?:^|;\s*)sd=([a-f0-9]{64})/)?.[1];

    let _me;
    const me = async () => {
      if (_me !== undefined) return _me;
      _me = null;
      if (!tok) return null;
      const s = await one('SELECT user_id FROM oturumlar WHERE h=? AND bitis>?', await sha(tok), Date.now());
      if (s) _me = await one('SELECT id, u AS email, ad, rol FROM kullanicilar WHERE id=?', s.user_id);
      return _me;
    };
    const need = async () => { const m = await me(); if (!m) throw new Hata('Oturum kapandı, tekrar giriş yap.', 401); return m; };
    const needAdmin = async () => { const m = await need(); if (m.rol !== 'yapim') throw new Hata('Bu işlem için admin yetkisi gerekli.', 403); return m; };
    const filmRol = async (m, f) => m.rol === 'yapim' ? 'yapim' : (await one('SELECT rol FROM uyeler WHERE film_id=? AND user_id=?', f, m.id))?.rol || null;
    const muhMi = async (m, f) => String((await one('SELECT rol FROM uyeler WHERE film_id=? AND user_id=?', f, m.id))?.rol || '').split(',').includes('muhasebe');
    const gorur = async (m, x) => x.sahip === m.id || (await filmRol(m, x.film_id)) === 'yapim' || (['gider', 'avans', 'cari', 'odeme', 'butce'].includes(x.tur) && await muhMi(m, x.film_id));
    const oturumAc = async (userId, data) => {
      const t = hex(crypto.getRandomValues(new Uint8Array(32)));
      await run('INSERT INTO oturumlar VALUES (?,?,?)', await sha(t), userId, Date.now() + 30 * 864e5);
      await run('DELETE FROM oturumlar WHERE bitis<?', Date.now());
      return json(data, 200, { 'Set-Cookie': cookie(t, 30 * 86400) });
    };
    const say = async () => (await one('SELECT COUNT(*) AS n FROM kullanicilar')).n;
    // işlem geçmişi: kim, neyi, ne zaman
    const iz = (m, eylem, o = {}) => run('INSERT INTO islemler (at, user_id, ad, eylem, tur, kayit_id, film_id, ozet, once, sonra) VALUES (?,?,?,?,?,?,?,?,?,?)',
      now(), m?.id || null, m?.ad || null, eylem, o.tur || null, o.kayit_id || null, o.film_id || null, o.ozet ? String(o.ozet).slice(0, 300) : null,
      o.once != null ? String(o.once).slice(0, 4000) : null, o.sonra != null ? String(o.sonra).slice(0, 4000) : null).catch(() => {});
    // bildirim: uygulama içi kayıt + (istenirse) telefona anlık bildirim
    const bildir = async (kimler, b) => {
      for (const u of [...new Set(kimler.filter(Boolean))]) {
        if (b.etiket) await run('DELETE FROM bildirimler WHERE user_id=? AND etiket=? AND okundu=0', u, b.etiket);
        await run('INSERT INTO bildirimler (user_id, at, baslik, metin, url, etiket) VALUES (?,?,?,?,?,?)', u, now(), b.baslik, b.metin || null, b.url || null, b.etiket || null);
        if (!b.push) continue;
        if (b.etiket) { const k = 'pushson_' + u + '_' + b.etiket, son = (await one('SELECT v FROM ayarlar WHERE k=?', k))?.v; if (son && Date.now() - Date.parse(son) < 30 * 60e3) continue; await run('INSERT INTO ayarlar (k, v) VALUES (?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v', k, now()); }
        const subs = await all('SELECT * FROM abonelikler WHERE user_id=?', u);
        const okunmamis = (await one('SELECT COUNT(*) AS n FROM bildirimler WHERE user_id=? AND okundu=0', u)).n;
        const is = Promise.all(subs.map((x) => pushGonder(db, x, { title: b.baslik, body: b.metin || '', url: b.url || '/', tag: b.etiket || undefined, badge: okunmamis }).catch(() => 0)));
        if (ctx?.waitUntil) ctx.waitUntil(is); else await is;
      }
    };
    const filmAd = async (f) => (await one('SELECT ad FROM filmler WHERE id=?', f))?.ad || '';
    const muhasebeler = async (f) => (await all("SELECT user_id, rol FROM uyeler WHERE film_id=?", f)).filter((x) => String(x.rol).split(',').includes('muhasebe')).map((x) => x.user_id);
    const bekleyenBildir = async (f) => {
      const n = (await one("SELECT COUNT(*) AS n FROM kayitlar WHERE film_id=? AND tur='gider' AND onay IS NULL", f)).n, fa = await filmAd(f);
      const mu = await muhasebeler(f);
      if (!n) { for (const u of mu) await run("DELETE FROM bildirimler WHERE user_id=? AND etiket=? AND okundu=0", u, 'bekleyen_' + f); return; }
      await bildir(mu, { baslik: `${n} gider onay bekliyor`, metin: fa, url: `/plato-maliyet#${f}/onay`, etiket: 'bekleyen_' + f, push: true });
    };
    const marka = async () => { try { return JSON.parse((await one("SELECT v FROM ayarlar WHERE k='marka'"))?.v || 'null'); } catch { return null; } };

    switch (a) {
      case 'durum': return json({ kurulum: (await say()) === 0, me: await me(), marka: await marka() });

      case 'kurulum': {
        if ((await say()) > 0) throw new Hata('Sistem zaten kurulmuş, giriş yap.');
        const u = cleanU(inp.u), ad = String(inp.ad || '').trim(), pw = String(inp.pw || '');
        if (!ad || pw.length < 8) throw new Hata('Ad gerekli, şifre en az 8 karakter olmalı.');
        const id = uid();
        await run('INSERT INTO kullanicilar VALUES (?,?,?,?,?,?)', id, u, ad, await hashPw(pw), 'yapim', now());
        return oturumAc(id, { me: { id, email: u, ad, rol: 'yapim' } });
      }

      case 'giris': {
        const u = String(inp.u || '').trim().toLocaleLowerCase('tr');
        const r = await one('SELECT id, u AS email, ad, rol, sifre FROM kullanicilar WHERE u=?', u);
        if (!r || !(await checkPw(String(inp.pw || ''), r.sifre))) { await new Promise((z) => setTimeout(z, 300)); throw new Hata('Kullanıcı adı ya da şifre hatalı.', 401); }
        const { sifre, ...m } = r;
        return oturumAc(r.id, { me: m });
      }

      case 'cikis':
        if (tok) await run('DELETE FROM oturumlar WHERE h=?', await sha(tok));
        return json({ ok: true }, 200, { 'Set-Cookie': cookie('', 0) });

      case 'filmler': {
        const m = await need();
        const rows = m.rol === 'yapim'
          ? await all("SELECT f.*, 'yapim' AS rol FROM filmler f ORDER BY created_at DESC")
          : await all('SELECT f.*, u.rol FROM filmler f JOIN uyeler u ON u.film_id=f.id AND u.user_id=? ORDER BY created_at DESC', m.id);
        const map = {};
        if (m.rol === 'yapim') for (const x of await all('SELECT * FROM uyeler')) (map[x.film_id] ||= {})[x.user_id] = x.rol;
        return json(rows.map((r) => ({ ...r, uyeler: map[r.id] || {} })));
      }

      case 'film_kaydet': {
        await needAdmin();
        const v = inp.veri || {}, ad = String(v.ad || '').trim();
        if (!ad) throw new Hata('Film adı gerekli.');
        const f = [ad, v.tur ?? null, v.durum ?? null, v.baslangic || null, v.bitis || null, v.not_ ?? null];
        if (inp.id) await run('UPDATE filmler SET ad=?, tur=?, durum=?, baslangic=?, bitis=?, not_=? WHERE id=?', ...f, inp.id);
        else await run('INSERT INTO filmler (ad, tur, durum, baslangic, bitis, not_, id, created_at) VALUES (?,?,?,?,?,?,?,?)', ...f, uid(), now());
        await iz(await me(), inp.id ? 'film_duzenle' : 'film_ekle', { film_id: inp.id || null, ozet: ad });
        return json({ ok: true });
      }

      case 'film_sil': {
        const m = await needAdmin();
        await iz(m, 'film_sil', { film_id: inp.id, ozet: (await one('SELECT ad FROM filmler WHERE id=?', inp.id || ''))?.ad || '' });
        await db.batch([db.prepare('DELETE FROM kayitlar WHERE film_id=?').bind(inp.id || ''), db.prepare('DELETE FROM uyeler WHERE film_id=?').bind(inp.id || ''), db.prepare('DELETE FROM filmler WHERE id=?').bind(inp.id || '')]);
        return json({ ok: true });
      }

      case 'uyeler': await needAdmin(); return json(await all('SELECT film_id, user_id, rol FROM uyeler WHERE film_id=?', inp.film || ''));

      case 'uye_ata':
        await needAdmin();
        const parts = [...new Set(String(inp.rol || '').split(',').filter(Boolean))];
        if (!parts.length || parts.some((x) => !FROL.includes(x))) throw new Hata('Geçersiz platform.');
        const rolStr = parts.includes('yapim') ? 'yapim' : FROL.filter((x) => parts.includes(x)).join(',');
        await run('INSERT INTO uyeler (film_id, user_id, rol) VALUES (?,?,?) ON CONFLICT(film_id, user_id) DO UPDATE SET rol=excluded.rol', inp.film || '', inp.user || '', rolStr);
        await iz(await me(), 'uye_ata', { film_id: inp.film, kayit_id: inp.user, ozet: ((await one('SELECT ad FROM kullanicilar WHERE id=?', inp.user || ''))?.ad || '') + ' → ' + rolStr });
        return json({ ok: true });

      case 'uye_cikar':
        { const m = await needAdmin(); await run('DELETE FROM uyeler WHERE film_id=? AND user_id=?', inp.film || '', inp.user || ''); await iz(m, 'uye_cikar', { film_id: inp.film, kayit_id: inp.user, ozet: (await one('SELECT ad FROM kullanicilar WHERE id=?', inp.user || ''))?.ad || '' }); return json({ ok: true }); }

      case 'kayitlar': {
        const m = await need(), f = String(inp.film || ''), r = await filmRol(m, f);
        if (!r) return json([]);
        const rows = r === 'yapim'
          ? await all('SELECT k.*, (SELECT COUNT(*) FROM dosyalar d WHERE d.kayit_id=k.id) AS dosya FROM kayitlar k WHERE film_id=? ORDER BY created_at DESC', f)
          : String(r).split(',').includes('muhasebe')
            ? await all("SELECT k.*, (SELECT COUNT(*) FROM dosyalar d WHERE d.kayit_id=k.id) AS dosya FROM kayitlar k WHERE film_id=? AND (sahip=? OR tur IN ('gider','avans','cari','odeme','butce')) ORDER BY created_at DESC", f, m.id)
            : await all('SELECT k.*, (SELECT COUNT(*) FROM dosyalar d WHERE d.kayit_id=k.id) AS dosya FROM kayitlar k WHERE film_id=? AND sahip=? ORDER BY created_at DESC', f, m.id);
        return json(rows.map(rec));
      }

      case 'kayit_ekle': {
        const m = await need(), f = String(inp.film || ''), t = String(inp.tur || ''), r = await filmRol(m, f);
        if (!r || !String(r).split(',').some((x) => (YAZAR[x] || []).includes(t))) throw new Hata('Bu platforma yazma yetkin yok.', 403);
        const yeniId = uid();
        const yv = JSON.stringify(inp.veri || {});
        if (inp.cid && await one("SELECT 1 AS x FROM islemler WHERE eylem='ekle' AND user_id=? AND ozet=?", m.id, 'cid:' + String(inp.cid))) return json({ ok: true, tekrar: true });
        await run('INSERT INTO kayitlar (id, film_id, tur, sahip, sahip_ad, rol, veri, created_at) VALUES (?,?,?,?,?,?,?,?)', yeniId, f, t, m.id, m.ad, r, yv, inp.created_at && inp.cid ? String(inp.created_at).slice(0, 25) : now());
        await iz(m, 'ekle', { tur: t, kayit_id: yeniId, film_id: f, ozet: inp.cid ? 'cid:' + String(inp.cid) : null, sonra: yv });
        if (t === 'gider') await bekleyenBildir(f);
        return json({ ok: true, id: yeniId });
      }

      case 'kayit_guncelle':
      case 'kayit_sil': {
        const m = await need(), x = await one('SELECT * FROM kayitlar WHERE id=?', inp.id || '');
        if (!x) throw new Hata('Kayıt bulunamadı.', 404);
        if (x.sahip !== m.id && (await filmRol(m, x.film_id)) !== 'yapim') throw new Hata('Bu kayıt senin değil.', 403);
        if (a === 'kayit_sil') { await run('DELETE FROM dosyalar WHERE kayit_id=?', x.id); await run('DELETE FROM kayitlar WHERE id=?', x.id); await iz(m, 'sil', { tur: x.tur, kayit_id: x.id, film_id: x.film_id, once: x.veri }); }
        else {
          const yon = (await filmRol(m, x.film_id)) === 'yapim', yv = JSON.stringify(inp.veri || {});
          await run(`UPDATE kayitlar SET veri=?, updated_at=?${yon ? '' : ', onay=NULL, onaylayan=NULL, onay_at=NULL, onay_not=NULL'} WHERE id=?`, yv, now(), x.id);
          await iz(m, 'duzenle', { tur: x.tur, kayit_id: x.id, film_id: x.film_id, once: x.veri, sonra: yv, ozet: !yon && x.onay ? 'onay sıfırlandı (' + x.onay + ')' : null });
          if (x.tur === 'gider' && !yon && x.onay) await bekleyenBildir(x.film_id);
        }
        return json({ ok: true });
      }

      case 'kullanicilar': await needAdmin(); return json(await all('SELECT id, u AS email, ad, rol, created_at FROM kullanicilar ORDER BY created_at'));

      case 'kullanici_ekle': {
        await needAdmin();
        const u = cleanU(inp.u), ad = String(inp.ad || '').trim(), pw = String(inp.pw || '');
        if (!ad || pw.length < 6) throw new Hata('Ad gerekli, şifre en az 6 karakter olmalı.');
        if (await one('SELECT 1 AS x FROM kullanicilar WHERE u=?', u)) throw new Hata('Bu kullanıcı adı zaten var.');
        const yid = uid();
        await run('INSERT INTO kullanicilar VALUES (?,?,?,?,?,?)', yid, u, ad, await hashPw(pw), inp.rol === 'yapim' ? 'yapim' : 'uye', now());
        await iz(await me(), 'kullanici_ekle', { kayit_id: yid, ozet: `${ad} (${u})${inp.rol === 'yapim' ? ' · admin' : ''}` });
        return json({ ok: true });
      }

      case 'sifre': {
        const m = await need(), id = String(inp.id || ''), pw = String(inp.pw || '');
        if (id !== m.id && m.rol !== 'yapim') throw new Hata('Yetki yok.', 403);
        if (pw.length < 6) throw new Hata('Şifre en az 6 karakter olmalı.');
        await run('UPDATE kullanicilar SET sifre=? WHERE id=?', await hashPw(pw), id);
        if (id !== m.id) await run('DELETE FROM oturumlar WHERE user_id=?', id);
        await iz(m, 'sifre', { kayit_id: id, ozet: id === m.id ? 'kendi şifresini değiştirdi' : 'şifre sıfırlandı: ' + ((await one('SELECT ad FROM kullanicilar WHERE id=?', id))?.ad || id) });
        return json({ ok: true });
      }

      case 'kullanici_sil': {
        const m = await needAdmin(), id = String(inp.id || '');
        if (id === m.id) throw new Hata('Kendini silemezsin.');
        await iz(m, 'kullanici_sil', { kayit_id: id, ozet: (await one('SELECT ad, u FROM kullanicilar WHERE id=?', id))?.ad || id });
        await db.batch([db.prepare('DELETE FROM oturumlar WHERE user_id=?').bind(id), db.prepare('DELETE FROM uyeler WHERE user_id=?').bind(id), db.prepare('DELETE FROM abonelikler WHERE user_id=?').bind(id), db.prepare('DELETE FROM bildirimler WHERE user_id=?').bind(id), db.prepare('DELETE FROM kullanicilar WHERE id=?').bind(id)]);
        return json({ ok: true });
      }

      case 'rol': {
        const m = await needAdmin();
        if (inp.id === m.id) throw new Hata('Kendi yetkini değiştiremezsin.');
        await run('UPDATE kullanicilar SET rol=? WHERE id=?', inp.rol === 'yapim' ? 'yapim' : 'uye', inp.id || '');
        return json({ ok: true });
      }

      case 'secenekler': await need(); return json(await all('SELECT tur, deger FROM secenekler'));

      case 'secenek_ekle': {
        await need();
        const t = String(inp.tur || ''), d = String(inp.deger || '').trim();
        if (['kat','bolum','cariad','grup'].includes(t) && d && d.length <= 80) await run('INSERT OR IGNORE INTO secenekler VALUES (?,?)', t, d);
        return json({ ok: true });
      }

      case 'onayla': {
        const m = await need(), x = await one('SELECT * FROM kayitlar WHERE id=?', inp.id || '');
        if (!x) throw new Hata('Kayıt bulunamadı.', 404);
        if (x.tur !== 'gider' || !(await muhMi(m, x.film_id))) throw new Hata('Onay yetkisi sadece muhasebede.', 403);
        const d = ['onaylandi', 'reddedildi'].includes(inp.durum) ? inp.durum : null;
        await run('UPDATE kayitlar SET onay=?, onaylayan=?, onay_at=?, onay_not=? WHERE id=?', d, d ? m.ad : null, d ? now() : null, d ? String(inp.not || '').slice(0, 200) : null, x.id);
        await iz(m, d || 'onay_geri', { tur: x.tur, kayit_id: x.id, film_id: x.film_id, ozet: inp.not ? String(inp.not).slice(0, 200) : null });
        if (d && x.sahip !== 'excel') {
          const v = JSON.parse(x.veri || '{}'), tl = (+v.adet || 0) * (+v.birim || 0) * (1 + (+v.kdv || 0)) * (v.pb && v.pb !== 'TRY' ? (+v.kur || 1) : 1);
          const ne = `${v.aciklama || v.tip || 'Gider'} · ${Math.round(tl).toLocaleString('tr-TR')} ₺`;
          await bildir([x.sahip], d === 'reddedildi'
            ? { baslik: 'Giderin reddedildi', metin: ne + (inp.not ? ' · Sebep: ' + String(inp.not).slice(0, 120) : ''), url: `/giderler#${x.film_id}/gider`, push: true }
            : { baslik: 'Giderin onaylandı ✓', metin: ne, url: `/giderler#${x.film_id}/gider` });
        }
        await bekleyenBildir(x.film_id);
        return json({ ok: true });
      }

      case 'onayla_toplu': {
        const m = await need(), f = String(inp.film || ''), ids = (Array.isArray(inp.ids) ? inp.ids : []).map(String).slice(0, 500);
        if (!(await muhMi(m, f))) throw new Hata('Onay yetkisi sadece muhasebede.', 403);
        if (!ids.length) return json({ ok: true, n: 0 });
        const at = now(); let n = 0;
        for (let i = 0; i < ids.length; i += 90) {
          const part = ids.slice(i, i + 90), q = part.map(() => '?').join(',');
          const r = await run(`UPDATE kayitlar SET onay='onaylandi', onaylayan=?, onay_at=?, onay_not=NULL WHERE film_id=? AND tur='gider' AND onay IS NULL AND id IN (${q})`, m.ad, at, f, ...part);
          n += r.meta?.changes || 0;
        }
        await iz(m, 'onaylandi', { tur: 'gider', film_id: f, ozet: `toplu onay: ${n} kayıt` });
        const sah = {};
        for (let i = 0; i < ids.length; i += 90) { const part = ids.slice(i, i + 90); for (const x of await all(`SELECT sahip FROM kayitlar WHERE film_id=? AND onay_at=? AND id IN (${part.map(() => '?').join(',')})`, f, at, ...part)) if (x.sahip !== 'excel') sah[x.sahip] = (sah[x.sahip] || 0) + 1; }
        for (const [u, k] of Object.entries(sah)) await bildir([u], { baslik: `${k} giderin onaylandı ✓`, metin: await filmAd(f), url: `/giderler#${f}/gider` });
        await bekleyenBildir(f);
        return json({ ok: true, n });
      }

      case 'fis_oku': {
        const m = await need();
        if (!env.AI) throw new Hata('Fiş okuma bu kurulumda açık değil.', 501);
        const data = String(inp.data || ''), mime = ['image/jpeg', 'image/png', 'image/webp'].includes(inp.mime) ? inp.mime : 'image/jpeg';
        if (!data || data.length > 1.5e6) throw new Hata('Fotoğraf çok büyük ya da boş.');
        const gun = now().slice(0, 10), say0 = +((await one("SELECT v FROM ayarlar WHERE k=?", 'fis_' + gun))?.v || 0);
        if (say0 >= 300) throw new Hata('Bugünkü fiş okuma sınırı doldu, elle gir.', 429);
        await run("INSERT INTO ayarlar (k, v) VALUES (?, '1') ON CONFLICT(k) DO UPDATE SET v=CAST(v AS INTEGER)+1", 'fis_' + gun);
        const MODEL = '@cf/meta/llama-3.2-11b-vision-instruct';
        if (!(await one("SELECT v FROM ayarlar WHERE k='ai_lisans'"))) { try { await env.AI.run(MODEL, { prompt: 'agree' }); } catch (e) { } await run("INSERT OR IGNORE INTO ayarlar (k, v) VALUES ('ai_lisans', ?)", now()); }
        const soru = 'Bu bir Türk fişi/faturası. Sadece JSON döndür, başka hiçbir şey yazma: {"tarih":"YYYY-MM-DD","cari":"satıcı firma adı","toplam":KDV dahil genel toplam sayı,"kdv_orani":0|1|10|20,"aciklama":"kısa ne alındığı","para_birimi":"TRY|EUR|USD|GBP"}. Bilmediğin alanı null yap. Sayılarda nokta ondalık ayırıcı olsun.';
        let out;
        try { out = await env.AI.run(MODEL, { messages: [{ role: 'user', content: soru }], image: `data:${mime};base64,${data}`, max_tokens: 300, temperature: 0 }); }
        catch (e) { throw new Hata('Fiş okunamadı: ' + String(e.message || e).slice(0, 120), 502); }
        const txt = String(out?.response ?? out ?? ''), js = txt.match(/\{[\s\S]*\}/)?.[0];
        let v = {}; try { v = JSON.parse(js); } catch { throw new Hata('Fiş okunamadı, elle gir.', 422); }
        const num = (x) => { if (x == null || x === '') return null; if (typeof x === 'number') return x; let t = String(x).replace(/[^0-9.,-]/g, ''); if (/,\d{1,2}$/.test(t)) t = t.replace(/\./g, '').replace(',', '.'); else t = t.replace(/,/g, ''); const n = parseFloat(t); return isFinite(n) ? n : null; };
        const tarih = /^\d{4}-\d{2}-\d{2}$/.test(String(v.tarih || '')) ? v.tarih : null;
        const k = num(v.kdv_orani), kdv = [0, 1, 10, 20].includes(k) ? String(k / 100) : null;
        return json({ tarih, cari: v.cari ? String(v.cari).slice(0, 80) : null, toplam: num(v.toplam), kdv, aciklama: v.aciklama ? String(v.aciklama).slice(0, 120) : null, pb: ['TRY', 'EUR', 'USD', 'GBP'].includes(v.para_birimi) ? v.para_birimi : null });
      }

      case 'kur': {
        await need();
        const pb = String(inp.pb || '').toUpperCase(); if (!['EUR', 'USD', 'GBP'].includes(pb)) throw new Hata('Geçersiz para birimi.');
        let t = /^\d{4}-\d{2}-\d{2}$/.test(String(inp.tarih || '')) ? inp.tarih : now().slice(0, 10);
        if (t > now().slice(0, 10)) t = now().slice(0, 10);
        const key = `kur_${pb}_${t}`, c = await one('SELECT v FROM ayarlar WHERE k=?', key);
        if (c) return json(JSON.parse(c.v));
        let d = new Date(t + 'T12:00:00Z');
        for (let i = 0; i < 8; i++) {
          const y = d.getUTCFullYear(), mo = String(d.getUTCMonth() + 1).padStart(2, '0'), g = String(d.getUTCDate()).padStart(2, '0');
          const bugun = d.toISOString().slice(0, 10) === now().slice(0, 10);
          const u = bugun ? 'https://www.tcmb.gov.tr/kurlar/today.xml' : `https://www.tcmb.gov.tr/kurlar/${y}${mo}/${g}${mo}${y}.xml`;
          try {
            const r = await fetch(u, { cf: { cacheTtl: 3600 } });
            if (r.ok) {
              const x = await r.text(), blok = x.match(new RegExp(`Kod="${pb}"[\\s\\S]*?</Currency>`))?.[0];
              const sat = blok?.match(/<ForexSelling>([\d.]+)<\/ForexSelling>/)?.[1];
              if (sat) { const o = { pb, kur: +sat, tarih: d.toISOString().slice(0, 10), kaynak: 'TCMB döviz satış' }; if (!bugun) await run('INSERT OR IGNORE INTO ayarlar (k, v) VALUES (?,?)', key, JSON.stringify(o)); return json(o); }
            }
          } catch (e) { }
          d = new Date(d.getTime() - 864e5);
        }
        throw new Hata('Kur alınamadı, elle yaz.', 502);
      }

      case 'bildirimler': {
        const m = await need();
        const L = await all('SELECT id, at, baslik, metin, url, okundu FROM bildirimler WHERE user_id=? ORDER BY id DESC LIMIT 50', m.id);
        const n = (await one('SELECT COUNT(*) AS n FROM bildirimler WHERE user_id=? AND okundu=0', m.id)).n;
        const abone = !!(await one('SELECT 1 AS x FROM abonelikler WHERE user_id=? LIMIT 1', m.id));
        return json({ liste: L, okunmamis: n, abone });
      }
      case 'bildirim_okundu': {
        const m = await need();
        if (inp.id) await run('UPDATE bildirimler SET okundu=1 WHERE user_id=? AND id=?', m.id, +inp.id); else await run('UPDATE bildirimler SET okundu=1 WHERE user_id=?', m.id);
        await run("DELETE FROM bildirimler WHERE user_id=? AND id NOT IN (SELECT id FROM bildirimler WHERE user_id=? ORDER BY id DESC LIMIT 200)", m.id, m.id);
        return json({ ok: true });
      }
      case 'push_anahtar': await need(); return json({ anahtar: (await vapid(db)).pub });
      case 'push_abone': {
        const m = await need(), sb = inp.abonelik || {}, ep = String(sb.endpoint || '');
        if (!/^https:\/\//.test(ep) || !sb.keys?.p256dh || !sb.keys?.auth) throw new Hata('Geçersiz abonelik.');
        await run('INSERT INTO abonelikler (endpoint, user_id, p256dh, auth, at) VALUES (?,?,?,?,?) ON CONFLICT(endpoint) DO UPDATE SET user_id=excluded.user_id, p256dh=excluded.p256dh, auth=excluded.auth', ep, m.id, String(sb.keys.p256dh), String(sb.keys.auth), now());
        return json({ ok: true });
      }
      case 'push_iptal': { const m = await need(); await run('DELETE FROM abonelikler WHERE user_id=? AND endpoint=?', m.id, String(inp.endpoint || '')); return json({ ok: true }); }
      case 'push_test': {
        const m = await need(), subs = await all('SELECT * FROM abonelikler WHERE user_id=?', m.id);
        const st = await Promise.all(subs.map((x) => pushGonder(db, x, { title: 'Bildirimler açık ✓', body: 'Onay ve ret haberleri buraya gelecek.', url: '/' }).catch((e) => 'hata: ' + e.message)));
        return json({ ok: true, durum: st });
      }

      case 'gecmis': {
        const m = await needAdmin();
        const w = [], p = [];
        if (inp.film) { w.push('film_id=?'); p.push(String(inp.film)); }
        if (inp.kayit) { w.push('kayit_id=?'); p.push(String(inp.kayit)); }
        if (inp.kisi) { w.push('user_id=?'); p.push(String(inp.kisi)); }
        if (inp.once_id) { w.push('id<?'); p.push(+inp.once_id); }
        const rows = await all(`SELECT * FROM islemler ${w.length ? 'WHERE ' + w.join(' AND ') : ''} ORDER BY id DESC LIMIT 200`, ...p);
        return json(rows);
      }

      case 'marka_kaydet': {
        const m = await needAdmin(), v = inp.marka || {};
        const logo = String(v.logo || ''); if (logo && (!/^data:image\/(png|jpeg|webp|svg\+xml);base64,/.test(logo) || logo.length > 300000)) throw new Hata('Logo PNG/JPG/SVG olmalı ve 200 KB altında olmalı.');
        const renk = /^#[0-9a-f]{6}$/i.test(String(v.renk || '')) ? v.renk : null;
        const o = { ad: String(v.ad || '').trim().slice(0, 60) || null, alt: String(v.alt || '').trim().slice(0, 80) || null, renk, logo: logo || null };
        await run("INSERT INTO ayarlar (k, v) VALUES ('marka', ?) ON CONFLICT(k) DO UPDATE SET v=excluded.v", JSON.stringify(o));
        await iz(m, 'marka', { ozet: o.ad || 'marka ayarları' });
        return json({ ok: true, marka: o });
      }

      case 'dosya_ekle': {
        const m = await need(), x = await one('SELECT * FROM kayitlar WHERE id=?', inp.kayit_id || '');
        if (!x) throw new Hata('Kayıt bulunamadı.', 404);
        if (x.sahip !== m.id && (await filmRol(m, x.film_id)) !== 'yapim') throw new Hata('Bu kayıt senin değil.', 403);
        const data = String(inp.data || ''), mime = String(inp.mime || '');
        if (!/^image\/(jpeg|png|webp)$/.test(mime) || !/^[A-Za-z0-9+/=]+$/.test(data)) throw new Hata('Sadece fotoğraf yüklenebilir.');
        if (data.length > 1500000) throw new Hata('Fotoğraf çok büyük.');
        if ((await one('SELECT COUNT(*) AS n FROM dosyalar WHERE kayit_id=?', x.id)).n >= 5) throw new Hata('Bir kayda en fazla 5 fotoğraf.');
        const id = uid();
        await run('INSERT INTO dosyalar (id, kayit_id, film_id, sahip, mime, boyut, data, created_at) VALUES (?,?,?,?,?,?,?,?)', id, x.id, x.film_id, m.id, mime, Math.round(data.length * 0.75), data, now());
        return json({ ok: true, id });
      }

      case 'dosyalar': {
        const m = await need(), x = await one('SELECT * FROM kayitlar WHERE id=?', inp.kayit_id || '');
        if (!x || !(await gorur(m, x))) return json([]);
        return json(await all('SELECT id, mime, boyut, created_at FROM dosyalar WHERE kayit_id=? ORDER BY created_at', x.id));
      }

      case 'dosya': {
        const m = await need(), d = await one('SELECT d.*, k.sahip AS ksahip, k.film_id AS kfilm, k.tur AS ktur FROM dosyalar d JOIN kayitlar k ON k.id=d.kayit_id WHERE d.id=?', inp.id || '');
        if (!d || !(await gorur(m, { sahip: d.ksahip, film_id: d.kfilm, tur: d.ktur }))) throw new Hata('Bulunamadı.', 404);
        const bin = Uint8Array.from(atob(d.data), (c) => c.charCodeAt(0));
        return new Response(bin, { headers: { 'Content-Type': d.mime, 'Cache-Control': 'private, max-age=86400' } });
      }

      case 'dosya_sil': {
        const m = await need(), d = await one('SELECT d.id, k.sahip AS ksahip, k.film_id AS kfilm FROM dosyalar d JOIN kayitlar k ON k.id=d.kayit_id WHERE d.id=?', inp.id || '');
        if (!d || (d.ksahip !== m.id && (await filmRol(m, d.kfilm)) !== 'yapim')) throw new Hata('Yetki yok.', 403);
        await run('DELETE FROM dosyalar WHERE id=?', d.id); return json({ ok: true });
      }

      case 'film_ozet': {
        const m = await need(), f = String(inp.film || ''), r = await filmRol(m, f);
        if (!r || !String(r).split(',').some((x) => ['yapim', 'yonetmen', 'muhasebe'].includes(x))) throw new Hata('Yetki yok.', 403);
        const G = "SUM(COALESCE(json_extract(veri,'$.adet'),0)*COALESCE(json_extract(veri,'$.birim'),0)*(1+COALESCE(json_extract(veri,'$.kdv'),0))*(CASE WHEN COALESCE(json_extract(veri,'$.pb'),'TRY') IN ('','TRY') THEN 1 ELSE COALESCE(NULLIF(json_extract(veri,'$.kur'),''),1) END))";
        const kalem = await all(`SELECT json_extract(veri,'$.tip') AS ad, ${G} AS toplam, COUNT(*) AS n FROM kayitlar WHERE film_id=? AND tur='gider' AND COALESCE(onay,'')<>'reddedildi' GROUP BY 1`, f);
        const bolum = await all(`SELECT COALESCE(NULLIF(json_extract(veri,'$.bolum'),''),'Bölümsüz') AS ad, ${G} AS toplam FROM kayitlar WHERE film_id=? AND tur='gider' AND COALESCE(onay,'')<>'reddedildi' GROUP BY 1`, f);
        const hafta = await all("SELECT json_extract(veri,'$.hafta') AS hafta, SUM(COALESCE(json_extract(veri,'$.normal'),0)) AS normal, SUM(COALESCE(json_extract(veri,'$.fm'),0)) AS fm FROM kayitlar WHERE film_id=? AND tur='puantaj' GROUP BY 1", f);
        const gunluk = (await one("SELECT SUM(COALESCE(json_extract(veri,'$.toplam'),0)) AS t FROM kayitlar WHERE film_id=? AND tur='gunluk'", f)).t || 0;
        const butce = (await all("SELECT id, veri FROM kayitlar WHERE film_id=? AND tur='butce'", f)).map(rec);
        const aktif = (await one("SELECT COUNT(*) AS n FROM kayitlar WHERE film_id=? AND tur='personel' AND json_extract(veri,'$.durum')='AKTİF'", f)).n;
        const bekleyen = (await one("SELECT COUNT(*) AS n FROM kayitlar WHERE film_id=? AND tur='gider' AND onay IS NULL", f)).n;
        return json({ kalem, bolum, hafta, gunluk, butce, aktif, bekleyen });
      }

      case 'kasa_ozet': {
        const m = await need(), f = String(inp.film || ''), r = await filmRol(m, f), rl = String(r || '').split(',');
        if (!rl.some((x) => ['yapim', 'reji', 'muhasebe'].includes(x))) throw new Hata('Yetki yok.', 403);
        const tam = rl.includes('yapim') || rl.includes('muhasebe');
        const rows = (await all("SELECT id, tur, sahip, sahip_ad, veri, onay, created_at FROM kayitlar WHERE film_id=? AND tur IN ('kasa','gider','avans')", f)).map(rec);
        const H = [];
        for (const x of rows) {
          const v = x.veri, mine = x.sahip === m.id, gor = tam || mine;
          if (x.tur === 'kasa') {
            const t = +v.tutar || 0;
            if (v.tip === 'Kasa sayımı') H.push({ id: x.id, tarih: v.tarih, tur: 'sayim', tutar: 0, sayilan: t, aciklama: v.aciklama || 'Kasa sayımı', kim: x.sahip_ad, ac: true, at: x.created_at });
            else H.push({ id: x.id, tarih: v.tarih, tur: v.tip === 'Kasadan çıkış (diğer)' ? 'cikis' : 'giris', tutar: v.tip === 'Kasadan çıkış (diğer)' ? -t : t, aciklama: v.aciklama || v.tip, kim: x.sahip_ad, ac: true, at: x.created_at });
          } else if (x.tur === 'gider' && v.odeme_sekli === 'Kasadan nakit' && !v.avans && x.onay !== 'reddedildi') {
            const tl = (+v.adet || 0) * (+v.birim || 0) * (1 + (+v.kdv || 0)) * (v.pb && v.pb !== 'TRY' ? (+v.kur || 1) : 1);
            H.push({ id: gor ? x.id : null, tarih: v.tarih, tur: 'gider', tutar: -tl, aciklama: gor ? (v.aciklama || v.tip) : 'Ekipten kasadan ödeme', kalem: gor ? v.tip : null, kim: gor ? x.sahip_ad : null, ac: gor, at: x.created_at });
          } else if (x.tur === 'avans' && (v.kaynak || 'Kasadan') === 'Kasadan') {
            H.push({ id: gor ? x.id : null, tarih: v.tarih, tur: 'avans', tutar: -(+v.tutar || 0), aciklama: gor ? 'Avans · ' + (v.kisi || '') : 'Ekibe avans', kim: gor ? x.sahip_ad : null, ac: gor, at: x.created_at });
          }
        }
        H.sort((a, b) => String(a.tarih || '').localeCompare(String(b.tarih || '')) || String(a.at || '').localeCompare(String(b.at || '')));
        let b = 0; for (const h of H) { if (h.tur === 'sayim') { h.beklenen = b; h.fark = h.sayilan - b; } else b += h.tutar; h.bakiye = b; }
        return json({ bakiye: b, hareket: H, tam });
      }

      case 'bolum_rapor': {
        const m = await need(), f = String(inp.film || ''), r = await filmRol(m, f), b = String(inp.bolum || '');
        if (!r || !String(r).split(',').some((x) => ['yapim', 'yonetmen', 'muhasebe'].includes(x))) throw new Hata('Yetki yok.', 403);
        const film = await one('SELECT ad, tur FROM filmler WHERE id=?', f);
        const rows = (await all("SELECT veri, onay, sahip_ad FROM kayitlar WHERE film_id=? AND tur='gider' AND COALESCE(NULLIF(json_extract(veri,'$.bolum'),''),'Bölümsüz')=?", f, b)).map(rec);
        const G = rows.map((x) => { const v = x.veri, yab = (+v.adet || 0) * (+v.birim || 0) * (1 + (+v.kdv || 0)), kur = v.pb && v.pb !== 'TRY' ? (+v.kur || 1) : 1;
          return { tarih: v.tarih || '', aciklama: v.aciklama || '', cari: v.cari || '', tip: v.tip || '', tutar: yab * kur, pb: v.pb || 'TRY', yab, onay: x.onay || 'bekliyor', giren: x.sahip_ad || '', odeme: v.odeme_sekli || '' }; });
        const B = "SUM(COALESCE(json_extract(veri,'$.adet'),0)*COALESCE(json_extract(veri,'$.birim'),0)*(1+COALESCE(json_extract(veri,'$.kdv'),0))*(CASE WHEN COALESCE(json_extract(veri,'$.pb'),'TRY') IN ('','TRY') THEN 1 ELSE COALESCE(NULLIF(json_extract(veri,'$.kur'),''),1) END))";
        const tum = await all(`SELECT COALESCE(NULLIF(json_extract(veri,'$.bolum'),''),'Bölümsüz') AS ad, ${B} AS t FROM kayitlar WHERE film_id=? AND tur='gider' AND COALESCE(onay,'')<>'reddedildi' GROUP BY 1`, f);
        const diger = tum.filter((x) => x.ad !== 'Bölümsüz' && x.ad !== b && !/^plato$/i.test(x.ad));
        const ort = diger.length ? diger.reduce((s, x) => s + (x.t || 0), 0) / diger.length : null;
        const kalemOrt = {};
        if (diger.length) for (const x of await all(`SELECT json_extract(veri,'$.tip') AS k, ${B} AS t FROM kayitlar WHERE film_id=? AND tur='gider' AND COALESCE(onay,'')<>'reddedildi' AND COALESCE(NULLIF(json_extract(veri,'$.bolum'),''),'Bölümsüz') NOT IN ('Bölümsüz', ?) GROUP BY 1`, f, b)) kalemOrt[x.k || '—'] = (x.t || 0) / diger.length;
        await iz(m, 'rapor', { film_id: f, ozet: 'Bölüm raporu: ' + b });
        return json({ film, bolum: b, giderler: G, ort, kalemOrt, bolumSayisi: diger.length, hazirlayan: m.ad, at: now() });
      }

      case 'personel_liste': {
        const m = await need(), f = String(inp.film || ''), r = await filmRol(m, f);
        if (!r || !String(r).split(',').some((x) => ['yapim', 'plato'].includes(x))) throw new Hata('Yetki yok.', 403);
        const rows = await all("SELECT id, veri FROM kayitlar WHERE film_id=? AND tur='personel'", f);
        return json(rows.map((x) => { const v = JSON.parse(x.veri || '{}'); return { id: x.id, ad: v.ad, bolum: v.bolum, durum: v.durum, gunluk_ucret: v.gunluk_ucret, fm_ucret: v.fm_ucret }; }));
      }

      case 'secenek_sil': {
        await needAdmin(); await run('DELETE FROM secenekler WHERE tur=? AND deger=?', String(inp.tur || ''), String(inp.deger || '')); return json({ ok: true });
      }

      case 'yedek': {
        await needAdmin();
        const out = { surum: 1, at: now() };
        for (const t of ['kullanicilar', 'filmler', 'uyeler', 'kayitlar', 'secenekler', 'islemler']) {
          out[t] = await all(`SELECT * FROM ${t}`);
          if (t === 'kullanicilar') out[t] = out[t].map(({ sifre, ...u }) => u);
        }
        out.dosyalar = await all('SELECT id, kayit_id, film_id, mime, boyut, created_at FROM dosyalar');
        await run("INSERT INTO ayarlar (k, v) VALUES ('son_yedek', ?) ON CONFLICT(k) DO UPDATE SET v=excluded.v", now());
        return json(out);
      }

      case 'ayar': {
        await needAdmin(); return json({ son_yedek: (await one("SELECT v FROM ayarlar WHERE k='son_yedek'"))?.v || null });
      }

      case 'ice_aktar': {
        const m = await needAdmin();
        const kay = Array.isArray(inp.kayitlar) ? inp.kayitlar : [];
        if (kay.length > 500) throw new Hata('Tek seferde en fazla 500 kayıt.');
        let filmId = String(inp.film_id || '');
        if (!filmId) {
          const f = inp.film || {}, ad = String(f.ad || '').trim() || 'İçe aktarılan film';
          filmId = uid();
          await run('INSERT INTO filmler (id, ad, tur, durum, baslangic, bitis, not_, created_at) VALUES (?,?,?,?,?,?,?,?)', filmId, ad, f.tur ?? null, f.durum ?? null, f.baslangic || null, f.bitis || null, f.not_ ?? null, now());
        } else if (!(await one('SELECT 1 AS x FROM filmler WHERE id=?', filmId))) throw new Hata('Film bulunamadı.');
        const uidRe = /^[0-9a-f-]{8,64}$/i;
        const rows = kay.filter((r) => (YAZAR.yapim).includes(r.tur)).map((r) => ({
          id: uidRe.test(String(r.id || '')) ? String(r.id) : uid(), tur: r.tur,
          sahip_ad: String(r.sahip_ad || m.ad).slice(0, 80), veri: JSON.stringify(r.veri || {}), created_at: String(r.created_at || now()) }));
        if (rows.length) await run(`INSERT OR IGNORE INTO kayitlar (id, film_id, tur, sahip, sahip_ad, rol, veri, created_at, onay, onaylayan)
          SELECT json_extract(value,'$.id'), ?, json_extract(value,'$.tur'), ?, json_extract(value,'$.sahip_ad'), 'yapim', json_extract(value,'$.veri'), json_extract(value,'$.created_at'), 'onaylandi', 'Excel arşivi' FROM json_each(?)`, filmId, m.id, JSON.stringify(rows));
        return json({ ok: true, film_id: filmId, n: rows.length });
      }

      default: throw new Hata('Bilinmeyen işlem.', 404);
    }
  } catch (e) {
    if (e instanceof Hata) return json({ hata: e.message }, e.kod);
    return json({ hata: 'Sunucu hatası: ' + (e && e.message || e) }, 500);
  }
}
