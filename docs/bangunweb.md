# Menyimpan API key BangunWeb

Simpan API key sebagai `BANGUNWEB_API_KEY` di `supabase/functions/.env`. Pada deployment, masukkan variabel yang sama ke Supabase Dashboard → Edge Functions → Secrets. Salin template `supabase/functions/.env.example` untuk konfigurasi lokal.

Isi `BANGUNWEB_MODEL` dengan ID model DeepSeek yang tersedia untuk akun Anda. Gunakan `https://router.bangunweb.com/v1` sebagai `BANGUNWEB_BASE_URL`. API memanggil `POST /v1/chat/completions` dengan autentikasi Bearer. Kontrol Thinking hanya aktif jika `BANGUNWEB_THINKING_MODEL` cocok dengan model yang digunakan. Sebelum mengaktifkannya, verifikasi dukungan parameter `thinking.type` untuk model tersebut dengan gateway.

File `apps/web/.env` hanya memuat pengaturan publik dengan awalan `VITE_`. Jauhkan kunci BangunWeb, service role Supabase, URL database, serta rahasia pembayaran dari konfigurasi frontend, log, dan commit. Jika kunci terungkap, cabut melalui dashboard BangunWeb dan ganti di layanan API.

[Dokumentasi resmi BangunWeb](https://bangunweb.com/ai/docs)
