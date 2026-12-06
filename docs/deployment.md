# Deploy SouGPT dengan Supabase dan Netlify

SouGPT memakai Netlify untuk workspace dan situs Artifact yang terpisah. Satu Supabase Edge Function menangani streaming AI, perubahan percakapan, lampiran, admin, dan webhook. Supabase Auth menangani sesi. Riwayat percakapan dibaca melalui fungsi PostgreSQL dengan Row Level Security.

## 1. Pakai proyek Supabase yang sudah ada

Buka proyek yang menyimpan data SouGPT. Di **Authentication**, aktifkan email/password dan konfirmasi email. Atur **Site URL** ke origin workspace, misalnya `https://chatbot-sougpt.netlify.app`. Tambahkan URL workspace dan `http://localhost:5173` ke daftar **Redirect URLs** jika mengaktifkan pengembangan lokal. Aktifkan dan konfigurasi Google di Supabase hanya jika diperlukan.

Di **SQL Editor**, jalankan dua berkas ini secara berurutan sebagai pemilik proyek.

1. [20261206000100_workspace.sql](../supabase/migrations/20261206000100_workspace.sql)
2. [20261206000200_read_history.sql](../supabase/migrations/20261206000200_read_history.sql)

Migrasi membuat objek yang belum ada, mempertahankan data, paket, dan konfigurasi model yang sudah tersimpan, serta menambahkan kebijakan akses riwayat dan Storage. Biarkan skema `sougpt` di luar daftar **Exposed schemas**. Frontend mengakses fungsi riwayat di skema `public`. Jika memakai CLI untuk mencatat histori migrasi, jalankan `npx supabase db push --linked` setelah `link` sebagai pengganti SQL Editor.

## 2. Siapkan situs Artifact

Jika situs Artifact sudah ada, gunakan kembali dan pastikan `VITE_APP_ORIGIN` saat build cocok dengan workspace produksi. Untuk menerbitkan build baru dari macOS, jalankan dari root repo dengan Node.js 24 dan pnpm 11.25.0. Ganti origin contoh sesuai situs Anda.

```sh
pnpm install --frozen-lockfile
VITE_APP_ORIGIN=https://chatbot-sougpt.netlify.app pnpm build:artifact
```

Unggah `apps/artifact-runtime/dist` pada halaman **Deploys** di situs Netlify khusus Artifact. Situs ini harus punya origin HTTPS berbeda dari workspace. Jika mengatur `frame-ancestors` pada server Artifact, gunakan origin workspace. Artifact tetap berjalan melalui iframe bersandbox dan memvalidasi origin pesan.

## 3. Konfigurasi Supabase Edge Function

Masukkan variabel berikut di **Supabase Dashboard → Edge Functions → Secrets**. Semua origin HTTPS ditulis tanpa path dan tanpa slash akhir.

| Nama | Sumber nilai | Sensitif | Kebutuhan |
| --- | --- | --- | --- |
| `APP_ORIGIN` | Origin workspace dari Netlify | Tidak | Wajib untuk produksi |
| `ARTIFACT_RUNTIME_ORIGIN` | Origin situs Artifact dari Netlify | Tidak | Wajib untuk preview produksi |
| `BANGUNWEB_API_KEY` | Dashboard BangunWeb | Ya | Wajib untuk chat AI |
| `BANGUNWEB_MODEL` | ID model Vivace yang valid di BangunWeb | Tidak | Wajib jika ID Vivace belum tersimpan di panel admin |
| `BANGUNWEB_BASE_URL` | Dokumentasi BangunWeb. Default `https://router.bangunweb.com/v1` | Tidak | Opsional |
| `BANGUNWEB_THINKING_MODEL` | ID model yang sudah diverifikasi mendukung parameter Thinking | Tidak | Opsional |
| `PAYMENT_PROVIDER` | Isi `stripe` untuk mengaktifkan Stripe | Tidak | Opsional |
| `PAYMENT_SECRET_KEY` | Stripe **Developers → API keys** | Ya | Hanya jika memakai Stripe |
| `PAYMENT_WEBHOOK_SECRET` | Signing secret dari endpoint webhook Stripe | Ya | Hanya jika memakai Stripe |
| `STRIPE_PRICE_PLUS`, `STRIPE_PRICE_PRO` | ID harga dari Stripe Product Catalog | Tidak | Hanya untuk paket Stripe terkait |

Supabase menyuntikkan `SUPABASE_URL` (URL proyek), `SUPABASE_SERVICE_ROLE_KEY` (rahasia server) dan `SUPABASE_DB_URL` (koneksi Postgres server). Ketiganya dipakai oleh Edge Function. Jangan membuat `DATABASE_URL` tambahan atau menyalin kredensial ini ke Netlify. Kunci publishable/anon di bagian berikut adalah kunci publik yang berbeda.

Paket fungsi berbagi beberapa berkas di repo. Gunakan CLI untuk deploy bundel, dengan akun yang mempunyai akses ke proyek Supabase. Salin **Project Ref** dari dashboard lalu jalankan dari root repo di macOS.

```sh
npx supabase login
read "SUPABASE_PROJECT_REF?Masukkan Project Ref Supabase: "
npx supabase link --project-ref "$SUPABASE_PROJECT_REF"
npx supabase functions deploy sougpt --project-ref "$SUPABASE_PROJECT_REF" --use-api
```

Jika bundel melewati batas deployment server-side, gunakan Docker yang sedang berjalan dan perintah `npx supabase functions deploy sougpt --project-ref "$SUPABASE_PROJECT_REF"` untuk bundling lokal. `verify_jwt = false` di konfigurasi fungsi memberi ruang bagi endpoint status, webhook, dan pemanggilan Cron. Setiap rute `/api/*` tetap memverifikasi sesi dengan Supabase Auth dan memeriksa kepemilikan atau peran di server. Webhook dan Cron punya autentikasi masing-masing.

## 4. Terbitkan frontend

Di Netlify, hubungkan repositori ke situs workspace dan pilih branch `main`. Gunakan root repositori sebagai base directory. `netlify.toml` menetapkan build `pnpm build:web`, publish directory `apps/web/dist`, dan fallback SPA. Setelah mengisi variabel, jalankan deploy baru.

| Situs dan nama di Netlify **Environment variables** | Scope jika tersedia | Sumber nilai | Sensitif | Kebutuhan |
| --- | --- | --- | --- | --- |
| Workspace `VITE_SUPABASE_URL` | Builds | Project URL dari Supabase Dashboard | Tidak | Wajib |
| Workspace `VITE_SUPABASE_ANON_KEY` | Builds | Publishable key atau legacy anon key dari Supabase **API Keys** | Tidak | Wajib |
| Workspace `VITE_GOOGLE_OAUTH` | Builds | Isi `true` setelah mengatur Google OAuth di Supabase | Tidak | Opsional |
| Workspace `NODE_VERSION` | Builds | `24`, sudah ditetapkan di `netlify.toml` | Tidak | Wajib untuk build |
| Artifact `VITE_APP_ORIGIN` | Builds | Origin workspace produksi, atau berikan saat build manual | Tidak | Wajib untuk produksi |

## 5. Berikan akses admin pertama

Daftarkan pengguna lewat SouGPT lalu verifikasi email. Di **Supabase Dashboard → Authentication → Users**, salin UUID akun. Di **SQL Editor**, ganti nilai contoh dengan UUID tersebut dan jalankan.

```sql
with target as (
  select id from auth.users
  where id = 'GANTI-DENGAN-UUID-PENGGUNA'::uuid
    and email_confirmed_at is not null
), changed as (
  insert into sougpt.profiles(id, role)
  select id, 'admin' from target
  on conflict (id) do update set role = 'admin'
  where sougpt.profiles.role <> 'admin'
  returning id
)
insert into sougpt.audit_logs(action, target)
select 'admin.grant', id::text from changed;
```

Masuk menggunakan email pengguna tersebut. Buka **Pengaturan → Buka admin**. Di **models**, periksa Vivace. Moderato dimulai dalam status nonaktif pada database baru. Di **plans**, isi kuota permintaan paket Free dan aktifkan Artifact atau lampiran sesuai kebutuhan. Kuota permintaan awal perlu diisi sebelum pengguna dapat melakukan generasi.

## 6. Jalankan retensi dan webhook

Aktifkan `pg_cron` dan `pg_net` di Supabase. Di **SQL Editor**, ganti URL proyek contoh dan jalankan perintah ini untuk menjalankan retensi tiap jam. Cron membuat tiket sekali pakai yang kedaluwarsa dalam dua menit. Database menyimpan hash tiket, sementara endpoint mengonsumsi tiket secara atomik. Jadwal diperlukan agar retensi berjalan saat situs tidak digunakan.

```sql
select cron.schedule('sougpt-retention', '0 * * * *', $job$
  with value as (
    select replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '') as token
  ), ticket as (
    insert into sougpt.retention_ticket(slot, digest, expires_at)
    select 1, encode(sha256(convert_to(token, 'UTF8')), 'hex'), now() + interval '2 minutes'
    from value
    on conflict (slot) do update
    set digest = excluded.digest, expires_at = excluded.expires_at
    returning slot
  )
  select net.http_post(
    url := 'https://GANTI-PROJECT-REF.supabase.co/functions/v1/sougpt/maintenance/retention',
    headers := jsonb_build_object('Authorization', 'Bearer ' || value.token),
    timeout_milliseconds := 115000
  ) from value cross join ticket;
$job$);
```

Jika memakai Stripe, arahkan webhook ke `https://<project-ref>.supabase.co/functions/v1/sougpt/payment/webhook` dan pilih peristiwa `customer.subscription.created`, `customer.subscription.updated`, dan `customer.subscription.deleted`. Uji test mode sebelum menyalakan checkout.

## 7. Uji produksi

1. Buka `https://<project-ref>.supabase.co/functions/v1/sougpt/status`. Periksa `accountConfigured`, origin Artifact, dan ketersediaan Vivace. Akses `/functions/v1/sougpt/api/account` tanpa sesi harus mendapat 401.
2. Daftar, konfirmasi email, masuk, lalu muat ulang halaman. Buat percakapan, periksa token tampil bertahap, klik **Hentikan**, dan verifikasi jawaban parsial setelah muat ulang.
3. Masuk dengan akun kedua dan pastikan percakapan akun pertama tidak terlihat. Uji kuota, akses admin, lampiran, preview dan revisi Artifact.
4. Verifikasi cron di **Integrations → Cron** dan periksa log Edge Function setelah jadwal pertama.

Tenggat aplikasi untuk satu generasi adalah 110 detik. Jika diputus lebih awal oleh platform atau jaringan, checkpoint yang sudah berhasil disimpan tetap tercatat. Supabase Free mendokumentasikan batas worker 150 detik, idle 150 detik, memori 256 MB, dan CPU 2 detik. PDF yang rumit dapat mencapai batas CPU, termasuk berkas yang lebih kecil dari batas unggah. Batasi ukuran unggah di paket jika diperlukan. Pengujian produksi memerlukan akses ke proyek, kredensial BangunWeb, dan deploy nyata.

## Biaya dan batas Free

Per 6 Desember 2026, Supabase Free mendokumentasikan 500.000 pemanggilan Edge Functions termasuk dalam paket, dan Netlify menyediakan paket Free untuk hosting statis dengan batas pemakaian. Arsitektur ini tidak membutuhkan langganan hosting tambahan. Persyaratan verifikasi akun mengikuti dashboard masing-masing. BangunWeb memiliki kuota dan biaya terpisah. Supabase juga membatasi pengiriman dari layanan email bawaan, sehingga pendaftaran publik melalui email memerlukan SMTP sendiri. [Paket Supabase](https://supabase.com/pricing) · [Paket Netlify](https://www.netlify.com/pricing/) · [Batas Edge Functions](https://supabase.com/docs/guides/functions/limits) · [Supabase SMTP](https://supabase.com/docs/guides/auth/auth-smtp)
