# SetDefter

Film setleri için kayıt sistemi. En üstte **filmler** var, her filmin altında kendi başlıkları açılıyor. Herkes kendi kullanıcı adı ve şifresiyle giriş yapıyor ve sadece eklendiği filmde, kendi başlığına kayıt giriyor.

| Film rolü | Başlık | Görür |
|---|---|---|
| Yapımcı | Özet, Giderler, Ekip & Puantaj, Cariler & Ödemeler, Bütçe | O filmdeki her şeyi |
| Set / Reji | Giderler | Kendi girdiklerini |
| Sanat / Plato | Ekip & Puantaj | Kendi girdiklerini |
| Muhasebe | Cariler & Ödemeler | Kendi girdiklerini |

## Veriler nerede?

Her şey GitHub'da, dosya olarak:

- **Bu repo (public):** site + `kullanicilar.json`. Bu dosyada sadece kullanıcı adları ve her kullanıcının şifresiyle kilitlenmiş giriş kutusu var. Şifreler ve GitHub anahtarı açık hâlde hiçbir yerde durmaz.
- **`setdefter-veri` (private):** `kisiler.json`, `filmler.json`, `secenekler.json` ve `kayitlar/<film>/<kişi>.json`. Herkes kendi dosyasına yazar, aynı anda girişlerde birbirinin kaydını ezmez. Her kayıt GitHub'da bir commit olarak geçmişte görünür.

## Kurulum (bir kere)

1. `setdefter-veri` adında **Private** bir repo aç (README ile).
2. https://github.com/settings/personal-access-tokens/new adresinden anahtar oluştur. Repository access: **setdefter** ve **setdefter-veri**. Permissions: **Contents: Read and write**.
3. Siteyi aç; “İlk kurulum” ekranına anahtarı, adını, kullanıcı adını ve şifreni gir. Senin hesabın Yapım olur.
4. Diğer kişileri **Filmler › Kullanıcılar** ekranından açıp kullanıcı adı ve geçici şifrelerini ilet. Sonra filmin **Film ekibi** sekmesinden başlıklarını ver.

Anahtarın süresi dolunca Kullanıcılar ekranındaki “Anahtarı yenile” ile yenisini gir; kullanıcı şifreleri değişmez.

## Bilinmesi gereken

Roller ekranda uygulanır. Giriş yapabilen biri tarayıcının geliştirici araçlarıyla diğer kayıtlara erişebilir. Bu yüzden kullanıcı yalnızca güvenilen ekibe açılmalı. Gerçek sunucu tarafı yetki gerekiyorsa sistem kendi sunucusuna taşınabilir.

## Yayın

GitHub Pages: Settings › Pages › Deploy from a branch › main / (root). Alan adı alınca aynı sayfadaki Custom domain alanına yazmak yeterli.
