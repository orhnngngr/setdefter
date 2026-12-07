/* SetDefter ayarları.
   Boş bırakılırsa uygulama DEMO modunda çalışır: veriler sadece o cihazın tarayıcısında durur.
   Veritabanı (Supabase) kurulunca iki değeri doldurmak yeterli; herkes aynı veriye bağlanır.
   Not: anon key açık anahtardır, sayfada durması normaldir. Güvenliği schema.sql'deki kurallar sağlar. */
window.SD_CONFIG = {
  supabaseUrl: "",
  supabaseKey: "",
  proje: "Plato & Set"
};
