# Supabase dan deployment

1. Buat proyek Supabase. Aktifkan email/password, konfirmasi email, dan daftar redirect untuk origin web lokal serta produksi. Untuk Google, konfigurasi provider di Supabase dan set `VITE_GOOGLE_OAUTH=true` saat build web.
2. Isi `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, dan `DATABASE_URL` di API. Gunakan koneksi server yang memiliki skema `auth` dan `storage` serta izin migrasi. Atur TLS pada string koneksi produksi. Isi URL proyek dan anon key publik di `apps/web/.env`.
3. Jalankan `pnpm migrate`. Migrasi membuat skema privat dan bucket `sougpt-private`. API memverifikasi sesi dan kepemilikan sebelum membaca atau menyimpan data.
4. Daftarkan pengguna admin melalui Supabase Auth dan verifikasi emailnya. Jalankan `pnpm admin:grant <UUID pengguna Supabase>` di lingkungan API. Masuk dengan email pengguna tersebut lalu buka **Pengaturan → Buka admin**. Di admin, tetapkan batas permintaan paket Free, batas token, entitlements, dan ukuran lampiran sesuai kebutuhan. Paket baru mulai tanpa kuota generasi sampai diatur.
5. Isi `APP_ORIGIN` dan `ARTIFACT_RUNTIME_ORIGIN` dengan origin HTTPS tanpa path atau slash akhir. Gunakan domain terpisah untuk runtime. Set `VITE_APP_ORIGIN` pada build runtime supaya cocok dengan web dan `VITE_API_BASE_URL` pada build web supaya cocok dengan API.
6. Jalankan `pnpm build`. Sajikan `apps/web/dist` dengan fallback SPA dan `apps/artifact-runtime/dist` dari host statis terpisah. Jalankan API dengan `pnpm start`. Reverse proxy perlu meneruskan SSE tanpa buffering.
7. Terapkan CSP web yang mengizinkan script lokal, koneksi ke API dan Supabase, serta frame ke origin runtime. Gunakan `frame-ancestors` pada host runtime untuk membatasi embedding ke web. Berkas vendor React dan Mermaid disiapkan oleh build dari dependensi yang terkunci. Preview menggunakan sandbox dengan batas waktu kompilasi dan penghentian berbasis heartbeat. Pembatasan eksekusi preview tetap bergantung pada isolasi proses browser.

## Pembayaran

Biarkan `PAYMENT_PROVIDER` kosong sampai operator memilih gateway. Adapter yang tersedia mendukung `PAYMENT_PROVIDER=stripe` dengan `PAYMENT_SECRET_KEY`, `PAYMENT_WEBHOOK_SECRET`, `STRIPE_PRICE_PLUS`, dan `STRIPE_PRICE_PRO`. Konfigurasi endpoint `POST /payment/webhook` untuk peristiwa subscription created, updated, dan deleted. Status paket berasal dari webhook bertanda tangan dan status subscription yang dibaca dari Stripe. Verifikasi alur checkout, renewal, cancellation, masa berlaku, dan webhook test mode sebelum mengaktifkan penagihan. Pengaturan langganan di dashboard admin dapat digunakan untuk menerapkan paket secara manual.


## Frontend di Netlify

Jika proyek Netlify terhubung ke GitHub, `netlify.toml` mengarahkan build ke `pnpm build:web` dan menerbitkan `apps/web/dist`. Gunakan root repositori sebagai base directory. Untuk deploy manual, unggah hasil `apps/web/dist`.

Di pengaturan build Netlify, isi `VITE_API_BASE_URL` dengan URL HTTPS layanan API dan isi `VITE_SUPABASE_URL` serta `VITE_SUPABASE_ANON_KEY` dari proyek Supabase. Di layanan API, set `APP_ORIGIN` ke alamat Netlify. Gunakan origin terpisah untuk Artifact runtime dan tambahkan alamat Netlify ke daftar redirect Supabase Auth. Jalankan ulang deploy setelah mengubah variabel build.

Di panel admin, **models** mengatur provider, ID model, dan status aktif. **plans** mengatur kuota serta fitur. Kunci BangunWeb tetap disimpan sebagai secret di layanan API. Akun admin dapat menggunakan nama profil `xso` dengan email terverifikasi sebagai identitas login.
