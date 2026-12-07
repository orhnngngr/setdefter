# SetDefter

Film setleri için tek panelli kayıt sistemi. Herkes kendi hesabıyla giriş yapar ve sadece kendi başlığına kayıt girer. Yapım ofisi bütün kayıtları görür.

| Rol | Başlık | Görür |
|---|---|---|
| Yapım | Özet, Giderler, Ekip & Puantaj, Cariler & Ödemeler, Bütçe, Kullanıcılar | Her şeyi |
| Set / Reji | Giderler | Kendi girdiklerini |
| Sanat / Plato | Ekip & Puantaj | Kendi girdiklerini |
| Muhasebe | Cariler & Ödemeler | Kendi girdiklerini |

İlk açılan hesap **Yapım** olur. Sonradan kaydolanlar, Yapım onlara Kullanıcılar sekmesinden başlık atayana kadar onay bekler.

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
