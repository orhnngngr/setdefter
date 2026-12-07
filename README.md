# SetDefter

Film setleri için kayıt sistemi. En üstte **filmler** var, her filmin altında kendi başlıkları açılıyor. Herkes kendi hesabıyla giriş yapıyor ve sadece kendisine verilen filmde, kendi başlığına kayıt giriyor.

| Film rolü | Başlık | Görür |
|---|---|---|
| Yapımcı | Özet, Giderler, Ekip & Puantaj, Cariler & Ödemeler, Bütçe | O filmdeki her şeyi |
| Set / Reji | Giderler | Kendi girdiklerini |
| Sanat / Plato | Ekip & Puantaj | Kendi girdiklerini |
| Muhasebe | Cariler & Ödemeler | Kendi girdiklerini |

İlk açılan hesap genel **Yapım** olur: film açar, her filmi görür, kişileri filmlere ekler ("Film ekibi" sekmesi). Aynı kişi farklı filmlerde farklı rollerde olabilir. Sonradan kaydolanlar bir filme eklenene kadar bekler.

## Çalışma modları

- **Demo (şu an):** `config.js` boş. Veriler sadece açan cihazın tarayıcısında durur. Ekranları ve akışı denemek içindir.
- **Bulut:** Veritabanı bağlanınca herkes aynı veriye yazar.

## Veritabanını bağlama (Supabase, ücretsiz katman yeterli)

1. supabase.com üzerinde yeni bir proje aç.
2. **SQL Editor** › New query › `schema.sql` dosyasının tamamını yapıştır › **Run**.
3. **Project Settings › API** sayfasından `Project URL` ve `anon public` anahtarını kopyala.
4. `config.js` içinde `supabaseUrl` ve `supabaseKey` alanlarını doldur, commit et.
5. İstersen **Authentication › Providers › Email** altında "Confirm email" seçeneğini kapat. Böylece kişiler e-posta onayı beklemeden girer.

Güvenlik `schema.sql` içindeki satır düzeyi kurallarla (RLS) sağlanır: herkes kendi kaydını görür, rolü yazmasına izin vermeyen başlığa kayıt atamaz, sadece Yapım rol değiştirebilir.

## Yayın

GitHub Pages: **Settings › Pages › Source: Deploy from a branch › main / (root)**. Alan adı alınca aynı sayfadaki **Custom domain** alanına yazmak yeterli.
