# SetDefter

Film setleri için kayıt sistemi. Bir admin paneli var; kullanıcı adı ve şifreler sistemin kendi veritabanında duruyor. Giriş yapan kişi sadece eklendiği filmde, kendi başlığına kayıt girer ve kendi girdiğini görür. Admin her şeyi görür.

| Film rolü | Başlık | Görür |
|---|---|---|
| Yapımcı | Özet, Giderler, Ekip & Puantaj, Cariler & Ödemeler, Bütçe | O filmdeki her şeyi |
| Set / Reji | Giderler | Kendi girdiklerini |
| Sanat / Plato | Ekip & Puantaj | Kendi girdiklerini |
| Muhasebe | Cariler & Ödemeler | Kendi girdiklerini |

## Dosyalar

- `index.html` — ekranlar
- `api.php` — sunucu: giriş, yetki kontrolü, kayıtlar
- `config.js` — proje adı
- `data/setdefter.sqlite` — **veritabanı** (ilk açılışta kendiliğinden oluşur). Yedek almak = bu dosyayı kopyalamak.

Başka hiçbir servise, anahtara ya da token'a gerek yok.

## Cloudflare'de yayın (kurye uygulaması gibi)

1. dash.cloudflare.com › Workers & Pages › **Create application › From Git repository › Continue with GitHub** › `setdefter`.
2. Ayarlara dokunma (Deploy command: `npx wrangler deploy`) › **Deploy**.
3. İlk yayında Cloudflare `setdefter` adlı D1 veritabanını kendisi oluşturur ve bağlar.
4. `setdefter.<hesap>.workers.dev` adresini aç › **Admin hesabını oluştur**.

Dosyalar: `public/` ekranlar, `src/api.js` sunucu (giriş, yetki, kayıtlar), `wrangler.jsonc` ayar. GitHub'a her gönderimde site kendini günceller.

## PHP hostinge yükleme (alternatif)

`public/` klasörünün içindekileri (index.html, api.php, config.js) hostinge yükle.

1. PHP 8 çalışan herhangi bir hosting (cPanel / Linux paketleri olur).
2. Bu dosyaları hostingin `public_html` klasörüne (ya da bir alt klasöre) yükle.
3. Siteyi aç. İlk açılışta **Admin hesabını oluştur** ekranı gelir: ad, kullanıcı adı, şifre.
4. Kullanıcıları **Filmler › Kullanıcılar** ekranından ekle, filmin **Film ekibi** sekmesinden başlıklarını ver.

`data` klasörü dışarıdan indirilemesin diye içine otomatik `.htaccess` yazılır. Hosting izin verirse `data` klasörünü `public_html` dışına taşımak daha da güvenlidir.

## Kendi bilgisayarında denemek

PHP kuruluysa bu klasörde: `php -S localhost:8000` → tarayıcıda `http://localhost:8000`.

GitHub Pages PHP çalıştırmaz; oradaki adres sadece önizleme (veriler o tarayıcıda kalır).

## Yeni özellikler (Aralık 2026)
- **Fiş fotoğrafı:** gider ve ödeme kayıtlarına fotoğraf eklenir (otomatik küçültülür, kayıt başına 5 adet).
- **Bütçe ↔ gider bağlantısı:** bütçe kalemi bir masraf kalemine bağlanır; %90'da sarı, %100'de kırmızı uyarı.
- **Onay akışı:** yapım kayıtları onaylar veya gerekçeyle reddeder; düzenlenen kayıt yeniden onaya düşer.
- **Telefona yükle (PWA):** her platform ana ekrana uygulama gibi eklenir.
- **Yönetmen platformu (/yonetmen):** salt okunur özet; bölüm maliyeti, haftalık mesai, bütçe durumu.
- **Günlük puantaj:** İK'da günlük giriş; günlük ve FM ücretine göre maliyet hesaplanır.
- **Avans:** avans verilir, giderler avansa bağlanır, kalan otomatik hesaplanır.
- **Excel indir:** her listede Excel butonu.
- **Yedek ve listeler:** admin panelinden tam yedek indirme, seçenek listelerini temizleme.

## Yeni özellikler (Aralık 2026, 2. paket)
- **İnternetsiz çalışma:** uygulama bir kez açıldıktan sonra internetsiz de açılır; son görülen veriler gösterilir, yeni kayıtlar (fotoğrafıyla) telefonda bekler ve internet gelince kendiliğinden gönderilir. Aynı kayıt iki kez gitmez.
- **Fişten doldur:** fişin fotoğrafını çekip "🪄 Fişten doldur"a basınca tarih, cari, açıklama, KDV ve tutar dolar (Cloudflare Workers AI, `ai` bağlantısı; günlük 300 okuma sınırı).
- **Toplu onay:** muhasebe "Gider onayı"nda kutuları işaretleyip tek tuşla onaylar.
- **Reddedilen kayıt:** gideri giren kişi ret sebebini görür; düzeltip kaydedince tekrar onaya düşer.
- **Döviz:** giderde EUR / USD / GBP seçilebilir; kur tarihe göre TCMB'den gelir, her yerde TL karşılığı kullanılır.
- **Set kasası:** kasaya giriş, kasadan ödenen giderler ve avanslar, bakiye ve gün sonu sayım farkı.
- **Bölüm kapanış raporu:** Özet / Yönetmen ekranında "📄 Bölüm raporu" › yazdır › PDF.
- **Şirket ve marka:** admin panelinden şirket adı, logo ve renk. Her müşteriye ayrı kurulum: aynı repoyu Cloudflare'de farklı adla içe aktar, veritabanı ayrı açılır.
- **İşlem geçmişi:** kim neyi ne zaman ekledi / değiştirdi / sildi / onayladı; eski ve yeni değerleriyle.

## Yeni özellikler (Aralık 2026, 3. paket)
- **Gider ↔ cari borcu:** giderde "Nasıl ödendi: Cari hesap (sonra ödenecek)" seçilince tutar aynı isimli carinin borcuna eklenir. Kartı olmayan cariler "Cari kartı olmayan borçlar" kutusunda çıkar, tek tuşla kart açılır.
- **Bildirimler:** 🔔 zil — muhasebeye "X gider onay bekliyor", gideri girene "reddedildi (sebep)" / "onaylandı". "Bildirimleri aç" ile telefona anlık bildirim (Web Push, VAPID; ücretsiz, harici servis yok). iPhone'da önce ana ekrana eklemek gerekir.
- **Toplu ödeme:** Cariler & Ödemeler › 💸 Toplu ödeme — carileri seç, tutarları düzelt, tek seferde kaydet.
- Muhasebe artık filmin tüm cari, ödeme ve bütçe kayıtlarını görür (Excel'den gelenler dahil).
