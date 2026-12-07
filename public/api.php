<?php
/* SetDefter sunucusu: tek dosya, kendi veritabanı (data/setdefter.sqlite).
   Kullanıcı adı + şifre burada doğrulanır, yetkiler burada kontrol edilir. */
declare(strict_types=1);
ini_set('display_errors', '0');
header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
session_set_cookie_params(['lifetime' => 60 * 60 * 24 * 30, 'path' => '/', 'httponly' => true, 'samesite' => 'Lax', 'secure' => !empty($_SERVER['HTTPS'])]);
session_name('setdefter');
session_start();

function out($data, int $code = 200): void { http_response_code($code); echo json_encode($data, JSON_UNESCAPED_UNICODE); exit; }
function fail(string $msg, int $code = 400): void { out(['hata' => $msg], $code); }
function now(): string { return gmdate('Y-m-d\TH:i:s\Z'); }
function uid(): string { $b = random_bytes(16); $b[6] = chr((ord($b[6]) & 0x0f) | 0x40); $b[8] = chr((ord($b[8]) & 0x3f) | 0x80); return vsprintf('%s%s-%s-%s-%s-%s%s%s', str_split(bin2hex($b), 4)); }

$dir = __DIR__ . '/data';
if (!is_dir($dir)) { @mkdir($dir, 0775, true); }
if (!file_exists("$dir/.htaccess")) { @file_put_contents("$dir/.htaccess", "Require all denied\nDeny from all\n"); }
if (!file_exists("$dir/index.html")) { @file_put_contents("$dir/index.html", ''); }
try {
  $db = new PDO('sqlite:' . $dir . '/setdefter.sqlite');
  $db->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);
  $db->setAttribute(PDO::ATTR_DEFAULT_FETCH_MODE, PDO::FETCH_ASSOC);
  $db->exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;');
  $db->exec("
    CREATE TABLE IF NOT EXISTS kullanicilar (id TEXT PRIMARY KEY, u TEXT UNIQUE NOT NULL, ad TEXT NOT NULL, sifre TEXT NOT NULL, rol TEXT NOT NULL DEFAULT 'uye', created_at TEXT);
    CREATE TABLE IF NOT EXISTS filmler (id TEXT PRIMARY KEY, ad TEXT NOT NULL, tur TEXT, durum TEXT, baslangic TEXT, bitis TEXT, not_ TEXT, created_at TEXT);
    CREATE TABLE IF NOT EXISTS uyeler (film_id TEXT NOT NULL REFERENCES filmler(id) ON DELETE CASCADE, user_id TEXT NOT NULL REFERENCES kullanicilar(id) ON DELETE CASCADE, rol TEXT NOT NULL, PRIMARY KEY (film_id, user_id));
    CREATE TABLE IF NOT EXISTS kayitlar (id TEXT PRIMARY KEY, film_id TEXT NOT NULL REFERENCES filmler(id) ON DELETE CASCADE, tur TEXT NOT NULL, sahip TEXT NOT NULL, sahip_ad TEXT, rol TEXT, veri TEXT NOT NULL, created_at TEXT, updated_at TEXT);
    CREATE INDEX IF NOT EXISTS kayit_film ON kayitlar(film_id);
    CREATE TABLE IF NOT EXISTS secenekler (tur TEXT NOT NULL, deger TEXT NOT NULL, PRIMARY KEY (tur, deger));
  ");
} catch (Throwable $e) { fail('Veritabanı açılamadı. data klasörüne yazma izni verin.', 500); }

const YAZAR = ['yapim' => ['gider','personel','puantaj','cari','odeme','butce'], 'reji' => ['gider'], 'plato' => ['personel','puantaj'], 'muhasebe' => ['cari','odeme','butce']];
const FROL = ['yapim','reji','plato','muhasebe'];
const TURLER = ['gider','personel','puantaj','cari','odeme','butce'];

$a = $_GET['a'] ?? '';
$in = json_decode(file_get_contents('php://input') ?: '{}', true) ?: [];
$q = fn(string $sql, array $p = []) => (function () use ($db, $sql, $p) { $s = $db->prepare($sql); $s->execute($p); return $s; })();

function me(): ?array { global $q; if (empty($_SESSION['uid'])) return null; $u = $q('SELECT id, u AS email, ad, rol FROM kullanicilar WHERE id=?', [$_SESSION['uid']])->fetch(); if (!$u) { unset($_SESSION['uid']); return null; } return $u; }
function need(): array { $m = me(); if (!$m) fail('Oturum kapandı, tekrar giriş yap.', 401); return $m; }
function needAdmin(): array { $m = need(); if ($m['rol'] !== 'yapim') fail('Bu işlem için admin yetkisi gerekli.', 403); return $m; }
function filmRol(array $m, string $f): ?string { global $q; if ($m['rol'] === 'yapim') return 'yapim'; $r = $q('SELECT rol FROM uyeler WHERE film_id=? AND user_id=?', [$f, $m['id']])->fetchColumn(); return $r ?: null; }
function cleanU(string $u): string { $u = mb_strtolower(trim($u), 'UTF-8'); if (!preg_match('/^[\p{Ll}0-9._-]{3,30}$/u', $u)) fail('Kullanıcı adı 3-30 karakter olmalı; harf, rakam, nokta ya da tire.'); return $u; }
function rec(array $r): array { $r['veri'] = json_decode($r['veri'], true) ?: new stdClass(); return $r; }

switch ($a) {
  case 'durum':
    out(['kurulum' => (int)$q('SELECT COUNT(*) FROM kullanicilar')->fetchColumn() === 0, 'me' => me()]);

  case 'kurulum':
    if ((int)$q('SELECT COUNT(*) FROM kullanicilar')->fetchColumn() > 0) fail('Sistem zaten kurulmuş, giriş yap.');
    $u = cleanU($in['u'] ?? ''); $ad = trim($in['ad'] ?? ''); $pw = (string)($in['pw'] ?? '');
    if ($ad === '' || strlen($pw) < 8) fail('Ad gerekli, şifre en az 8 karakter olmalı.');
    $id = uid(); $q('INSERT INTO kullanicilar VALUES (?,?,?,?,?,?)', [$id, $u, $ad, password_hash($pw, PASSWORD_DEFAULT), 'yapim', now()]);
    session_regenerate_id(true); $_SESSION['uid'] = $id; out(['me' => me()]);

  case 'giris':
    usleep(250000);
    $u = mb_strtolower(trim((string)($in['u'] ?? '')), 'UTF-8'); $pw = (string)($in['pw'] ?? '');
    $row = $q('SELECT id, sifre FROM kullanicilar WHERE u=?', [$u])->fetch();
    if (!$row || !password_verify($pw, $row['sifre'])) fail('Kullanıcı adı ya da şifre hatalı.', 401);
    session_regenerate_id(true); $_SESSION['uid'] = $row['id']; out(['me' => me()]);

  case 'cikis':
    $_SESSION = []; session_destroy(); out(['ok' => true]);

  case 'filmler':
    $m = need();
    $rows = $m['rol'] === 'yapim'
      ? $q("SELECT f.*, 'yapim' AS rol FROM filmler f ORDER BY created_at DESC")->fetchAll()
      : $q('SELECT f.*, u.rol FROM filmler f JOIN uyeler u ON u.film_id=f.id AND u.user_id=? ORDER BY created_at DESC', [$m['id']])->fetchAll();
    $uy = $q('SELECT * FROM uyeler')->fetchAll(); $map = [];
    foreach ($uy as $x) $map[$x['film_id']][$x['user_id']] = $x['rol'];
    foreach ($rows as &$r) $r['uyeler'] = $m['rol'] === 'yapim' ? ($map[$r['id']] ?? new stdClass()) : new stdClass();
    out($rows);

  case 'film_kaydet':
    needAdmin(); $v = $in['veri'] ?? []; $ad = trim($v['ad'] ?? ''); if ($ad === '') fail('Film adı gerekli.');
    $f = [$ad, $v['tur'] ?? null, $v['durum'] ?? null, $v['baslangic'] ?? null, $v['bitis'] ?? null, $v['not_'] ?? null];
    if (!empty($in['id'])) $q('UPDATE filmler SET ad=?, tur=?, durum=?, baslangic=?, bitis=?, not_=? WHERE id=?', [...$f, $in['id']]);
    else $q('INSERT INTO filmler (ad, tur, durum, baslangic, bitis, not_, id, created_at) VALUES (?,?,?,?,?,?,?,?)', [...$f, uid(), now()]);
    out(['ok' => true]);

  case 'film_sil':
    needAdmin(); $q('DELETE FROM filmler WHERE id=?', [$in['id'] ?? '']); out(['ok' => true]);

  case 'uyeler':
    needAdmin(); out($q('SELECT film_id, user_id, rol FROM uyeler WHERE film_id=?', [$in['film'] ?? ''])->fetchAll());

  case 'uye_ata':
    needAdmin(); $parts = array_values(array_unique(array_filter(explode(',', (string)($in['rol'] ?? '')))));
    if (!$parts || array_diff($parts, FROL)) fail('Geçersiz platform.');
    $rol = in_array('yapim', $parts, true) ? 'yapim' : implode(',', array_values(array_intersect(FROL, $parts)));
    $q('INSERT INTO uyeler (film_id, user_id, rol) VALUES (?,?,?) ON CONFLICT(film_id, user_id) DO UPDATE SET rol=excluded.rol', [$in['film'] ?? '', $in['user'] ?? '', $rol]);
    out(['ok' => true]);

  case 'uye_cikar':
    needAdmin(); $q('DELETE FROM uyeler WHERE film_id=? AND user_id=?', [$in['film'] ?? '', $in['user'] ?? '']); out(['ok' => true]);

  case 'kayitlar':
    $m = need(); $f = (string)($in['film'] ?? ''); $r = filmRol($m, $f); if (!$r) out([]);
    $rows = $r === 'yapim'
      ? $q('SELECT * FROM kayitlar WHERE film_id=? ORDER BY created_at DESC', [$f])->fetchAll()
      : $q('SELECT * FROM kayitlar WHERE film_id=? AND sahip=? ORDER BY created_at DESC', [$f, $m['id']])->fetchAll();
    out(array_map('rec', $rows));

  case 'kayit_ekle':
    $m = need(); $f = (string)($in['film'] ?? ''); $t = (string)($in['tur'] ?? ''); $r = filmRol($m, $f);
    $ok = false; foreach (explode(',', (string)$r) as $x) { if (in_array($t, YAZAR[$x] ?? [], true)) $ok = true; }
    if (!$r || !$ok) fail('Bu platforma yazma yetkin yok.', 403);
    $q('INSERT INTO kayitlar (id, film_id, tur, sahip, sahip_ad, rol, veri, created_at) VALUES (?,?,?,?,?,?,?,?)',
       [uid(), $f, $t, $m['id'], $m['ad'], $r, json_encode($in['veri'] ?? [], JSON_UNESCAPED_UNICODE), now()]);
    out(['ok' => true]);

  case 'kayit_guncelle':
  case 'kayit_sil':
    $m = need(); $x = $q('SELECT * FROM kayitlar WHERE id=?', [$in['id'] ?? ''])->fetch(); if (!$x) fail('Kayıt bulunamadı.', 404);
    if ($x['sahip'] !== $m['id'] && filmRol($m, $x['film_id']) !== 'yapim') fail('Bu kayıt senin değil.', 403);
    if ($a === 'kayit_sil') { $q('DELETE FROM kayitlar WHERE id=?', [$x['id']]); out(['ok' => true]); }
    $q('UPDATE kayitlar SET veri=?, updated_at=? WHERE id=?', [json_encode($in['veri'] ?? [], JSON_UNESCAPED_UNICODE), now(), $x['id']]);
    out(['ok' => true]);

  case 'kullanicilar':
    needAdmin(); out($q('SELECT id, u AS email, ad, rol, created_at FROM kullanicilar ORDER BY created_at')->fetchAll());

  case 'kullanici_ekle':
    needAdmin(); $u = cleanU($in['u'] ?? ''); $ad = trim($in['ad'] ?? ''); $pw = (string)($in['pw'] ?? '');
    if ($ad === '' || strlen($pw) < 6) fail('Ad gerekli, şifre en az 6 karakter olmalı.');
    if ($q('SELECT 1 FROM kullanicilar WHERE u=?', [$u])->fetchColumn()) fail('Bu kullanıcı adı zaten var.');
    $q('INSERT INTO kullanicilar VALUES (?,?,?,?,?,?)', [uid(), $u, $ad, password_hash($pw, PASSWORD_DEFAULT), ($in['rol'] ?? '') === 'yapim' ? 'yapim' : 'uye', now()]);
    out(['ok' => true]);

  case 'sifre':
    $m = need(); $id = (string)($in['id'] ?? ''); $pw = (string)($in['pw'] ?? '');
    if ($id !== $m['id'] && $m['rol'] !== 'yapim') fail('Yetki yok.', 403);
    if (strlen($pw) < 6) fail('Şifre en az 6 karakter olmalı.');
    $q('UPDATE kullanicilar SET sifre=? WHERE id=?', [password_hash($pw, PASSWORD_DEFAULT), $id]); out(['ok' => true]);

  case 'kullanici_sil':
    $m = needAdmin(); if (($in['id'] ?? '') === $m['id']) fail('Kendini silemezsin.');
    $q('DELETE FROM kullanicilar WHERE id=?', [$in['id'] ?? '']); out(['ok' => true]);

  case 'rol':
    $m = needAdmin(); if (($in['id'] ?? '') === $m['id']) fail('Kendi yetkini değiştiremezsin.');
    $q('UPDATE kullanicilar SET rol=? WHERE id=?', [($in['rol'] ?? '') === 'yapim' ? 'yapim' : 'uye', $in['id'] ?? '']); out(['ok' => true]);

  case 'secenekler':
    need(); out($q('SELECT tur, deger FROM secenekler')->fetchAll());

  case 'secenek_ekle':
    need(); $t = (string)($in['tur'] ?? ''); $d = trim((string)($in['deger'] ?? ''));
    if (in_array($t, ['kat','bolum','cariad','grup'], true) && $d !== '' && mb_strlen($d) <= 80) $q('INSERT OR IGNORE INTO secenekler VALUES (?,?)', [$t, $d]);
    out(['ok' => true]);

  default:
    fail('Bilinmeyen işlem.', 404);
}
