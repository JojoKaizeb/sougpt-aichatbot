# SouGPT

Workspace AI berbahasa Indonesia dengan percakapan bercabang, streaming SSE, dan Artifact. Netlify menyajikan workspace. Browser menjalankan preview Artifact di iframe dengan origin terisolasi. Supabase menangani autentikasi, penyimpanan, PostgreSQL, dan fungsi Edge yang meneruskan generasi ke BangunWeb.

## Deployment

Ikuti [panduan deployment](docs/deployment.md) untuk memakai kembali proyek Supabase, menerapkan migrasi tanpa reset, menyiapkan Secrets, menerbitkan fungsi dan frontend, memasang jadwal retensi, serta memberi akses administrator. [Konfigurasi BangunWeb](docs/bangunweb.md) menjelaskan variabel model dan Thinking.

## Pengembangan lokal

Gunakan Node.js 24 dan pnpm 11.25.0. Workspace dapat dibuka tanpa proyek Supabase, dengan fitur akun dan AI tidak aktif.

```sh
pnpm install --frozen-lockfile
cp apps/web/.env.example apps/web/.env
pnpm dev
```

Untuk menjalankan stack lokal lengkap, buka Docker, lalu jalankan `npx supabase start` dari root repo. Isi URL dan kunci publik lokal dari output CLI di `apps/web/.env`. Salin `supabase/functions/.env.example` ke `supabase/functions/.env` dan isi konfigurasi BangunWeb untuk pengujian AI. Dari terminal terpisah, jalankan `npx supabase functions serve sougpt --env-file supabase/functions/.env`. Workspace dan preview Artifact tersedia di port 5173. Jika memakai proyek Supabase cloud saat pengembangan, origin lokal harus diizinkan oleh konfigurasi Edge dan Auth pada proyek pengembangan tersebut.

## Pemeriksaan

```sh
pnpm lint
pnpm test
pnpm build
pnpm exec playwright install chromium
pnpm e2e
```

`pnpm test` menjalankan unit test dan integrasi handler Edge dengan PostgreSQL sementara serta fixture Supabase Auth, Storage, dan BangunWeb. Tes browser menggunakan build produksi. Untuk menguji pendaftaran, login, pemulihan sesi, serta preview Artifact dengan fixture di browser, gunakan build berikut.

```sh
VITE_SUPABASE_URL=https://fixture.supabase.co VITE_SUPABASE_ANON_KEY=fixture-public-key pnpm build:web
SOUGPT_AUTH_FIXTURE=1 pnpm e2e tests/browser/auth.spec.ts tests/browser/artifact.spec.ts
```

Tes fixture tidak memerlukan proyek Supabase atau kunci model. Pengujian live memerlukan langkah verifikasi produksi di panduan deployment.
