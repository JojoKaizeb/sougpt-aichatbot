import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { store, api, client } from "./data";
import { download } from "../../../packages/utils/download";
type Usage = {
  day: string;
  model: string;
  requests: number;
  input: string | null;
  output: string | null;
  verified: number;
  reserved: string;
};
type AccountData = {
  retention: number | null;
  plan: { name: string; monthly_requests: number | null };
  usage: Usage[];
  lifetime: number;
  reset: string;
  instructions: string;
  admin: boolean;
};
export default function Account({
  section,
  theme,
  setTheme,
  open,
  configured,
  checkout,
  initialMode,
}: {
  section: string;
  theme: string;
  setTheme: (s: string) => void;
  open: (s: string) => void;
  configured: boolean;
  checkout: boolean;
  initialMode: "Masuk" | "Daftar";
}) {
  const token = store((s) => s.token),
    email = store((s) => s.email),
    displayName = store((s) => s.displayName),
    [name, setName] = useState(""),
    [address, setAddress] = useState(""),
    [password, setPassword] = useState(""),
    [mode, setMode] = useState(
      location.hash === "#reset-password" ? "Ubah sandi" : initialMode,
    ),
    [msg, setMsg] = useState(""),
    [busy, setBusy] = useState(false),
    [instructions, setInstructions] = useState("");
  const data = useQuery({
      queryKey: ["account", email],
      queryFn: () => api<AccountData>("/api/account"),
      enabled: !!token,
    }),
    a = data.data;
  useEffect(() => {
    if (a) setInstructions(a.instructions);
  }, [a]);
  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setMsg("");
    try {
      await fn();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "Permintaan gagal");
    } finally {
      setBusy(false);
    }
  }
  async function account() {
    const sb = await client(),
      redirectTo = location.origin;
    const result =
      mode === "Daftar"
        ? await sb.auth.signUp({
            email: address,
            password,
            options: {
              emailRedirectTo: redirectTo,
              data: { display_name: name.trim() },
            },
          })
        : mode === "Reset sandi"
          ? await sb.auth.resetPasswordForEmail(address, { redirectTo })
          : mode === "Ubah sandi"
            ? await sb.auth.updateUser({ password })
            : await sb.auth.signInWithPassword({ email: address, password });
    if (result.error) throw result.error;
    if (mode === "Daftar" || mode === "Reset sandi")
      setMsg("Periksa email Anda untuk melanjutkan.");
    else {
      if (mode === "Ubah sandi")
        history.replaceState(null, "", location.pathname);
      open("");
    }
  }
  return (
    <div className="stack">
      {section === "Pengaturan" && (
        <label>
          Tema
          <select value={theme} onChange={(e) => setTheme(e.target.value)}>
            <option value="system">Sistem</option>
            <option value="dark">Gelap</option>
            <option value="light">Terang</option>
          </select>
        </label>
      )}
      {!token || mode === "Ubah sandi" ? (
        section === "Pengaturan" ? (
          <button onClick={() => open("Akun")}>
            Masuk untuk mengatur instruksi
          </button>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (configured) void run(account);
            }}
            className="stack"
          >
            <h3>
              {mode === "Daftar"
                ? "Buat akun SouGPT"
                : mode === "Masuk"
                  ? "Masuk ke SouGPT"
                  : mode}
            </h3>
            {!configured && (
              <p role="status">
                Layanan masuk belum terhubung. Anda masih bisa melihat
                workspace.
              </p>
            )}
            {mode === "Daftar" && (
              <label>
                Nama tampilan
                <input
                  type="text"
                  autoComplete="nickname"
                  maxLength={40}
                  value={name}
                  disabled={!configured}
                  onChange={(e) => setName(e.target.value)}
                />
              </label>
            )}
            {mode !== "Ubah sandi" && (
              <label>
                Email
                <input
                  type="email"
                  autoComplete="email"
                  disabled={!configured}
                  required
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                />
              </label>
            )}
            {mode !== "Reset sandi" && (
              <label>
                Kata sandi
                <input
                  type="password"
                  autoComplete={
                    mode === "Masuk" ? "current-password" : "new-password"
                  }
                  disabled={!configured}
                  minLength={6}
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </label>
            )}
            <button className="primary" disabled={busy || !configured}>
              {mode}
            </button>
            {["Masuk", "Daftar", "Reset sandi"]
              .filter((x) => x !== mode)
              .map((x) => (
                <button type="button" key={x} onClick={() => setMode(x)}>
                  {x}
                </button>
              ))}
            {configured && import.meta.env.VITE_GOOGLE_OAUTH === "true" && (
              <button
                type="button"
                onClick={() =>
                  run(async () => {
                    const res = await (
                      await client()
                    ).auth.signInWithOAuth({
                      provider: "google",
                      options: { redirectTo: location.origin },
                    });
                    if (res.error) throw res.error;
                  })
                }
              >
                Lanjutkan dengan Google
              </button>
            )}
          </form>
        )
      ) : !a ? (
        <p>{data.error?.message || "Memuat akun…"}</p>
      ) : section === "Penggunaan" ? (
        <>
          <h3>Paket {a.plan.name}</h3>
          <p>{a.lifetime} permintaan sejak akun dibuat.</p>
          <p>
            Bulan ini · {a.usage.reduce((v, x) => v + x.requests, 0)} permintaan
            · Sisa kuota{" "}
            {Math.max(
              0,
              (a.plan.monthly_requests || 0) -
                a.usage.reduce((v, x) => v + x.requests, 0),
            )}
          </p>
          <small>Reset {new Date(a.reset).toLocaleDateString("id-ID")}</small>
          {a.usage.map((x) => (
            <div key={x.day + x.model}>
              <b>
                {new Date(x.day).toLocaleDateString("id-ID")} · {x.model}
              </b>
              <p>
                {x.requests} permintaan · Token terverifikasi {x.input || 0}{" "}
                masuk / {x.output || 0} keluar · {x.reserved} token dicadangkan
                untuk permintaan tanpa metadata.
              </p>
            </div>
          ))}
        </>
      ) : section === "Pengaturan" ? (
        <>
          <label>
            Simpan percakapan setelah aktivitas terakhir
            <select
              value={a.retention || 0}
              onChange={(e) => {
                const days = Number(e.target.value) || null;
                void run(async () => {
                  await api("/api/account/retention", "PUT", { days });
                  await data.refetch();
                });
              }}
            >
              {[0, 30, 90, 365].map((v) => (
                <option key={v} value={v}>
                  {v ? v + " hari" : "Sampai dihapus"}
                </option>
              ))}
            </select>
          </label>
          <label>
            Instruksi global
            <textarea
              rows={5}
              value={instructions}
              onChange={(e) => setInstructions(e.target.value)}
              placeholder="Bahasa, gaya respons, dan format pilihan Anda"
            />
          </label>
          <button
            disabled={busy}
            onClick={() =>
              run(async () => {
                await api("/api/account/instructions", "PUT", {
                  content: instructions,
                });
                await data.refetch();
                setMsg("Instruksi tersimpan.");
              })
            }
          >
            Simpan instruksi
          </button>
          {a.admin && <button onClick={() => open("Admin")}>Buka admin</button>}
        </>
      ) : (
        <>
          {displayName && <b>{displayName}</b>}
          <p>{email}</p>
          <p>Paket {a.plan.name}</p>
          {["plus", "pro"].map((plan) => (
            <button
              disabled={!checkout || busy}
              key={plan}
              onClick={() =>
                run(async () => {
                  const r = await api<{ url: string }>(
                    "/api/checkout",
                    "POST",
                    { plan },
                  );
                  location.assign(r.url);
                })
              }
            >
              {plan.toUpperCase()} ·{" "}
              {checkout ? "Checkout" : "Pembayaran belum tersedia"}
            </button>
          ))}
          <button onClick={() => open("Penggunaan")}>Lihat penggunaan</button>
          <button
            onClick={() =>
              run(async () =>
                download(
                  "SouGPT-account.json",
                  JSON.stringify(await api("/api/account/export"), null, 2),
                ),
              )
            }
          >
            Ekspor data
          </button>
          <button
            onClick={() =>
              run(async () => {
                const r = await (await client()).auth.signOut();
                if (r.error) throw r.error;
                location.assign("/");
              })
            }
          >
            Keluar
          </button>
          <button
            onClick={() =>
              run(async () => {
                if (
                  prompt(
                    "Ketik HAPUS untuk menghapus akun dan semua percakapan.",
                  ) !== "HAPUS"
                )
                  return;
                await api("/api/account", "DELETE");
                await (await client()).auth.signOut({ scope: "local" });
                location.assign("/");
              })
            }
          >
            Hapus akun
          </button>
        </>
      )}
      {msg && <p role="status">{msg}</p>}
    </div>
  );
}
