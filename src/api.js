// SetDefter sunucusu (Cloudflare Worker + D1).
// Kullanıcı adı + şifre burada doğrulanır, yetkiler burada kontrol edilir.
// Veritabanı wrangler.jsonc'deki DB bağlantısıdır; ilk yayında Cloudflare kendiliğinden oluşturur.

const YAZAR = { yapim: ['gider','personel','puantaj','cari','odeme','butce'], reji: ['gider'], plato: ['personel','puantaj'], muhasebe: ['cari','odeme','butce'] };
const FROL = ['yapim','reji','plato','muhasebe'];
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
];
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

export async function handle(request, env) {
  const json = (data, status = 200, extra = {}) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extra } });
  if (!env.DB) return json({ hata: 'Veritabanı bağlı değil (DB).' }, 500);
  const db = env.DB;
  const one = (sql, ...p) => db.prepare(sql).bind(...p).first();
  const all = async (sql, ...p) => (await db.prepare(sql).bind(...p).all()).results;
  const run = (sql, ...p) => db.prepare(sql).bind(...p).run();

  try {
    if (!hazir) { await db.batch(SCHEMA.map((s) => db.prepare(s))); await tohumla(db); hazir = true; }
    const url = new URL(request.url);
    const a = url.searchParams.get('a') || '';
    let inp = {};
    if (request.method === 'POST') { try { inp = await request.json(); } catch { inp = {}; } }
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
    const oturumAc = async (userId, data) => {
      const t = hex(crypto.getRandomValues(new Uint8Array(32)));
      await run('INSERT INTO oturumlar VALUES (?,?,?)', await sha(t), userId, Date.now() + 30 * 864e5);
      await run('DELETE FROM oturumlar WHERE bitis<?', Date.now());
      return json(data, 200, { 'Set-Cookie': cookie(t, 30 * 86400) });
    };
    const say = async () => (await one('SELECT COUNT(*) AS n FROM kullanicilar')).n;

    switch (a) {
      case 'durum': return json({ kurulum: (await say()) === 0, me: await me() });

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
        return json({ ok: true });
      }

      case 'film_sil':
        await needAdmin();
        await db.batch([db.prepare('DELETE FROM kayitlar WHERE film_id=?').bind(inp.id || ''), db.prepare('DELETE FROM uyeler WHERE film_id=?').bind(inp.id || ''), db.prepare('DELETE FROM filmler WHERE id=?').bind(inp.id || '')]);
        return json({ ok: true });

      case 'uyeler': await needAdmin(); return json(await all('SELECT film_id, user_id, rol FROM uyeler WHERE film_id=?', inp.film || ''));

      case 'uye_ata':
        await needAdmin();
        const parts = [...new Set(String(inp.rol || '').split(',').filter(Boolean))];
        if (!parts.length || parts.some((x) => !FROL.includes(x))) throw new Hata('Geçersiz platform.');
        const rolStr = parts.includes('yapim') ? 'yapim' : FROL.filter((x) => parts.includes(x)).join(',');
        await run('INSERT INTO uyeler (film_id, user_id, rol) VALUES (?,?,?) ON CONFLICT(film_id, user_id) DO UPDATE SET rol=excluded.rol', inp.film || '', inp.user || '', rolStr);
        return json({ ok: true });

      case 'uye_cikar':
        await needAdmin(); await run('DELETE FROM uyeler WHERE film_id=? AND user_id=?', inp.film || '', inp.user || ''); return json({ ok: true });

      case 'kayitlar': {
        const m = await need(), f = String(inp.film || ''), r = await filmRol(m, f);
        if (!r) return json([]);
        const rows = r === 'yapim'
          ? await all('SELECT * FROM kayitlar WHERE film_id=? ORDER BY created_at DESC', f)
          : await all('SELECT * FROM kayitlar WHERE film_id=? AND sahip=? ORDER BY created_at DESC', f, m.id);
        return json(rows.map(rec));
      }

      case 'kayit_ekle': {
        const m = await need(), f = String(inp.film || ''), t = String(inp.tur || ''), r = await filmRol(m, f);
        if (!r || !String(r).split(',').some((x) => (YAZAR[x] || []).includes(t))) throw new Hata('Bu platforma yazma yetkin yok.', 403);
        await run('INSERT INTO kayitlar (id, film_id, tur, sahip, sahip_ad, rol, veri, created_at) VALUES (?,?,?,?,?,?,?,?)', uid(), f, t, m.id, m.ad, r, JSON.stringify(inp.veri || {}), now());
        return json({ ok: true });
      }

      case 'kayit_guncelle':
      case 'kayit_sil': {
        const m = await need(), x = await one('SELECT * FROM kayitlar WHERE id=?', inp.id || '');
        if (!x) throw new Hata('Kayıt bulunamadı.', 404);
        if (x.sahip !== m.id && (await filmRol(m, x.film_id)) !== 'yapim') throw new Hata('Bu kayıt senin değil.', 403);
        if (a === 'kayit_sil') await run('DELETE FROM kayitlar WHERE id=?', x.id);
        else await run('UPDATE kayitlar SET veri=?, updated_at=? WHERE id=?', JSON.stringify(inp.veri || {}), now(), x.id);
        return json({ ok: true });
      }

      case 'kullanicilar': await needAdmin(); return json(await all('SELECT id, u AS email, ad, rol, created_at FROM kullanicilar ORDER BY created_at'));

      case 'kullanici_ekle': {
        await needAdmin();
        const u = cleanU(inp.u), ad = String(inp.ad || '').trim(), pw = String(inp.pw || '');
        if (!ad || pw.length < 6) throw new Hata('Ad gerekli, şifre en az 6 karakter olmalı.');
        if (await one('SELECT 1 AS x FROM kullanicilar WHERE u=?', u)) throw new Hata('Bu kullanıcı adı zaten var.');
        await run('INSERT INTO kullanicilar VALUES (?,?,?,?,?,?)', uid(), u, ad, await hashPw(pw), inp.rol === 'yapim' ? 'yapim' : 'uye', now());
        return json({ ok: true });
      }

      case 'sifre': {
        const m = await need(), id = String(inp.id || ''), pw = String(inp.pw || '');
        if (id !== m.id && m.rol !== 'yapim') throw new Hata('Yetki yok.', 403);
        if (pw.length < 6) throw new Hata('Şifre en az 6 karakter olmalı.');
        await run('UPDATE kullanicilar SET sifre=? WHERE id=?', await hashPw(pw), id);
        if (id !== m.id) await run('DELETE FROM oturumlar WHERE user_id=?', id);
        return json({ ok: true });
      }

      case 'kullanici_sil': {
        const m = await needAdmin(), id = String(inp.id || '');
        if (id === m.id) throw new Hata('Kendini silemezsin.');
        await db.batch([db.prepare('DELETE FROM oturumlar WHERE user_id=?').bind(id), db.prepare('DELETE FROM uyeler WHERE user_id=?').bind(id), db.prepare('DELETE FROM kullanicilar WHERE id=?').bind(id)]);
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
        if (rows.length) await run(`INSERT OR IGNORE INTO kayitlar (id, film_id, tur, sahip, sahip_ad, rol, veri, created_at)
          SELECT json_extract(value,'$.id'), ?, json_extract(value,'$.tur'), ?, json_extract(value,'$.sahip_ad'), 'yapim', json_extract(value,'$.veri'), json_extract(value,'$.created_at') FROM json_each(?)`, filmId, m.id, JSON.stringify(rows));
        return json({ ok: true, film_id: filmId, n: rows.length });
      }

      default: throw new Hata('Bilinmeyen işlem.', 404);
    }
  } catch (e) {
    if (e instanceof Hata) return json({ hata: e.message }, e.kod);
    return json({ hata: 'Sunucu hatası: ' + (e && e.message || e) }, 500);
  }
}
