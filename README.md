# SouGPT

Workspace AI berbahasa Indonesia dengan percakapan bercabang, streaming SSE, dan panel Artifact. Vivace menggunakan model DeepSeek yang dipilih operator melalui BangunWeb AI Router. Moderato tampil sebagai model tidak tersedia sampai administrator mengonfigurasinya.

## Mulai secara lokal

Gunakan Node.js 24 dan pnpm 11.25.0.

```sh
pnpm install --frozen-lockfile
cp apps/api/.env.example apps/api/.env
cp apps/web/.env.example apps/web/.env
pnpm dev
```

Web berjalan di `http://localhost:5173`, API di port 3001, dan runtime Artifact di port 5174. Shell web dapat dibuka sebelum layanan eksternal dikonfigurasi. Untuk masuk dan melakukan chat, siapkan [Supabase dan deployment](docs/deployment.md) serta [kredensial BangunWeb](docs/bangunweb.md). Jalankan `pnpm migrate` setelah mengisi koneksi database dan sebelum menggunakan akun.

## Modul dan pengujian

- `apps/web` memuat workspace React, pengaturan akun, panel penggunaan, dan admin.
- `apps/api` menangani autentikasi, kepemilikan, streaming, lampiran, kuota, dan webhook.
- `apps/artifact-runtime` mengompilasi React di worker dan menjalankan preview di iframe bersandbox pada origin terpisah.
- `packages` memuat kontrak Zod, integrasi AI, SQL dan Drizzle, konfigurasi, serta komponen yang digunakan bersama.

```sh
pnpm lint
pnpm exec tsc --noEmit
pnpm test
pnpm build
pnpm exec playwright install chromium
pnpm e2e
```

Tes Vitest mencakup PostgreSQL sementara dengan fixture autentikasi, Storage, dan provider. Pengujian browser menggunakan build produksi. Riwayat chat versi HTML lama disimpan secara lokal oleh versi tersebut dan tidak dimigrasikan otomatis. Gambar dapat dipratinjau dan disimpan secara privat. Analisis gambar dan PDF hasil pemindaian memerlukan integrasi vision atau OCR. Checkout memakai adapter Stripe hanya ketika dipilih melalui konfigurasi. Integrasi live Supabase, BangunWeb, dan pembayaran perlu diverifikasi dengan akun operator sebelum peluncuran.
