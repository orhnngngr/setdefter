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

## Cloudflare'de yayın (önerilen, kurye uygulaması gibi)

1. dash.cloudflare.com › **Workers & Pages** › Create › **Pages** › Connect to Git › `setdefter` reposu › Framework: None, build komutu boş › Save and Deploy.
2. **Storage & Databases › D1** › Create › adı `setdefter`.
3. Pages projesi › **Settings › Bindings** › Add › D1 database › Variable name: `DB`, veritabanı: `setdefter` › Save.
4. **Deployments** › son yayında **Retry deployment**.
5. `setdefter.pages.dev` adresini aç › **Admin hesabını oluştur**.

Sunucu kodu `functions/api.js`. Tablolar ilk istekte kendiliğinden kurulur. GitHub'a her gönderimde site kendini günceller.

## Hostinge yükleme (alternatif)

1. PHP 8 çalışan herhangi bir hosting (cPanel / Linux paketleri olur).
2. Bu dosyaları hostingin `public_html` klasörüne (ya da bir alt klasöre) yükle.
3. Siteyi aç. İlk açılışta **Admin hesabını oluştur** ekranı gelir: ad, kullanıcı adı, şifre.
4. Kullanıcıları **Filmler › Kullanıcılar** ekranından ekle, filmin **Film ekibi** sekmesinden başlıklarını ver.

`data` klasörü dışarıdan indirilemesin diye içine otomatik `.htaccess` yazılır. Hosting izin verirse `data` klasörünü `public_html` dışına taşımak daha da güvenlidir.

## Kendi bilgisayarında denemek

PHP kuruluysa bu klasörde: `php -S localhost:8000` → tarayıcıda `http://localhost:8000`.

GitHub Pages PHP çalıştırmaz; oradaki adres sadece önizleme (veriler o tarayıcıda kalır).
