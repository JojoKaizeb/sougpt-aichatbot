import { z } from "zod";
import { auth, env, sql } from "./core";

class AdminSetupError extends Error {}

try {
  if (!auth || !env.DATABASE_URL)
    throw new AdminSetupError(
      "Hubungkan Supabase dan DATABASE_URL sebelum memberikan akses admin.",
    );
  const userId = z.uuid().safeParse(process.argv[2]);
  if (!userId.success)
    throw new AdminSetupError(
      "Jalankan pnpm admin:grant <UUID pengguna Supabase>.",
    );
  const { data, error } = await auth.auth.admin.getUserById(userId.data);
  if (error || !data.user?.email_confirmed_at)
    throw new AdminSetupError(
      "Pengguna Supabase harus ada dan emailnya harus terverifikasi.",
    );
  await sql.begin(async (tx) => {
    const [changed] =
      await tx`insert into profiles(id,role) values(${userId.data},'admin') on conflict(id) do update set role='admin' where profiles.role <> 'admin' returning id`;
    if (changed)
      await tx`insert into audit_logs(action,target) values('admin.grant',${userId.data})`;
  });
  console.log(
    "Akses admin aktif. Masuk dengan email akun Supabase, lalu buka Pengaturan.",
  );
} catch (error) {
  console.error(
    error instanceof AdminSetupError
      ? error.message
      : "Gagal mengatur akses admin.",
  );
  process.exitCode = 1;
} finally {
  await sql.end();
}
