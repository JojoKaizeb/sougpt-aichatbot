import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowRight,
  ChartNoAxesColumn,
  Download,
  Fingerprint,
  HardDrive,
  LogOut,
  Monitor,
  Settings2,
  SlidersHorizontal,
  UserRound,
} from "lucide-react";
import { store, api, client } from "./data";
import { accountQuery, type AccountData, type Model } from "./dashboardData";
import { DashboardError } from "./DashboardBoundary";
import { Confirm, Feedback, Select, Skeleton } from "./Controls";
import { download } from "../../../packages/utils/download";

const categories = [
  ["Umum", Settings2],
  ["Tampilan", Monitor],
  ["Personalisasi", SlidersHorizontal],
  ["Kontrol data", HardDrive],
  ["Akun", UserRound],
] as const;
const format = new Intl.NumberFormat("id-ID");
const number = (value: string | number | bigint) =>
  format.format(BigInt(value));
const date = (value: string) =>
  new Date(value).toLocaleDateString("id-ID", { dateStyle: "medium" });

function Usage({ account, models }: { account: AccountData; models: Model[] }) {
  const { usage, plan } = account;
  const used = usage.reduce((total, row) => total + row.requests, 0);
  const verified = usage.reduce((total, row) => total + row.verified, 0);
  const input = usage.reduce(
    (total, row) => total + BigInt(row.input ?? 0),
    0n,
  );
  const output = usage.reduce(
    (total, row) => total + BigInt(row.output ?? 0),
    0n,
  );
  const reserved = usage.reduce(
    (total, row) => total + BigInt(row.reserved ?? 0),
    0n,
  );
  const quota = plan.monthly_requests;
  const remaining = quota === null ? null : Math.max(0, quota - used);
  const modelUsage = Object.values(
    usage.reduce<
      Record<
        string,
        {
          id: string;
          requests: number;
          input: bigint;
          output: bigint;
          verified: number;
        }
      >
    >((totals, row) => {
      const total = (totals[row.model] ??= {
        id: row.model,
        requests: 0,
        input: 0n,
        output: 0n,
        verified: 0,
      });
      total.requests += row.requests;
      total.input += BigInt(row.input ?? 0);
      total.output += BigInt(row.output ?? 0);
      total.verified += row.verified;
      return totals;
    }, {}),
  );
  const activity = Object.entries(
    usage.reduce<Record<string, number>>((totals, row) => {
      totals[row.day] = (totals[row.day] || 0) + row.requests;
      return totals;
    }, {}),
  ).slice(0, 7);
  const busiest = Math.max(1, ...activity.map(([, requests]) => requests));

  return (
    <div className="form-stack usage-dashboard">
      <section>
        <div className="section-heading">
          <h3>Paket {plan.name}</h3>
          <span>Reset {date(account.reset)}</span>
        </div>
        <div className="stat-grid">
          <div>
            <span>Kuota permintaan</span>
            <strong>
              {plan.unlimited_requests
                ? "Tak terbatas"
                : quota === null
                  ? "Belum diatur"
                  : number(quota)}
            </strong>
          </div>
          <div>
            <span>Terpakai</span>
            <strong>{number(used)}</strong>
          </div>
          <div>
            <span>Tersisa</span>
            <strong>
              {plan.unlimited_requests
                ? "Tak terbatas"
                : remaining === null
                  ? "—"
                  : number(remaining)}
            </strong>
          </div>
        </div>
        {!plan.unlimited_requests && quota !== null && (
          <progress
            aria-label="Kuota permintaan terpakai"
            max={Math.max(1, quota)}
            value={Math.min(quota, used)}
          />
        )}
        <p className="muted">
          {number(account.lifetime)} permintaan sejak akun dibuat.
        </p>
      </section>
      <section>
        <h3>Token terverifikasi</h3>
        <div className="stat-grid">
          <div>
            <span>Input</span>
            <strong>{verified ? number(input) : "—"}</strong>
          </div>
          <div>
            <span>Output</span>
            <strong>{verified ? number(output) : "—"}</strong>
          </div>
          <div>
            <span>Total</span>
            <strong>{verified ? number(input + output) : "—"}</strong>
          </div>
        </div>
        <p className="muted">
          {number(verified)} dari {number(used)} permintaan memiliki metadata
          token.{" "}
          {reserved > 0n && (
            <>
              {number(reserved)} token dicadangkan untuk permintaan tanpa
              metadata.
            </>
          )}
        </p>
      </section>
      <section>
        <h3>Penggunaan per model</h3>
        {modelUsage.length ? (
          <div className="table-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Model</th>
                  <th>Permintaan</th>
                  <th>Input</th>
                  <th>Output</th>
                </tr>
              </thead>
              <tbody>
                {modelUsage.map((row) => (
                  <tr key={row.id}>
                    <th scope="row">
                      {models.find((model) => model.id === row.id)?.label ||
                        row.id}
                    </th>
                    <td>{number(row.requests)}</td>
                    <td>{row.verified ? number(row.input) : "—"}</td>
                    <td>{row.verified ? number(row.output) : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="muted">Belum ada penggunaan pada periode ini.</p>
        )}
      </section>
      {activity.length > 0 && (
        <section>
          <h3>Aktivitas harian terbaru</h3>
          <ul className="activity-bars">
            {activity.map(([day, requests]) => (
              <li key={day}>
                <span>{date(day)}</span>
                <progress
                  aria-label={date(day)}
                  max={busiest}
                  value={requests}
                />
                <strong>{number(requests)}</strong>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function Authentication({
  configured,
  initialMode,
  close,
}: {
  configured: boolean;
  initialMode: "Masuk" | "Daftar";
  close: () => void;
}) {
  const [mode, setMode] = useState(
    location.hash === "#reset-password" ? "Ubah sandi" : initialMode,
  );
  const [feedback, setFeedback] = useState("");
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  const signIn = mode === "Masuk" || mode === "Daftar";
  async function run(action: () => Promise<void>) {
    setBusy(true);
    setFeedback("");
    setError(false);
    try {
      await action();
    } catch (e) {
      setError(true);
      setFeedback(e instanceof Error ? e.message : "Autentikasi gagal.");
    } finally {
      setBusy(false);
    }
  }
  async function submit(form: FormData) {
    const sb = await client();
    const email = String(form.get("email") || "");
    const password = String(form.get("password") || "");
    const redirectTo = location.origin;
    const result =
      mode === "Daftar"
        ? await sb.auth.signUp({
            email,
            password,
            options: {
              emailRedirectTo: redirectTo,
              data: { display_name: String(form.get("name") || "").trim() },
            },
          })
        : mode === "Reset sandi"
          ? await sb.auth.resetPasswordForEmail(email, { redirectTo })
          : mode === "Ubah sandi"
            ? await sb.auth.updateUser({ password })
            : await sb.auth.signInWithPassword({ email, password });
    if (result.error) throw result.error;
    if (mode === "Daftar" || mode === "Reset sandi")
      setFeedback("Periksa email Anda untuk melanjutkan.");
    else {
      if (mode === "Ubah sandi")
        history.replaceState(null, "", location.pathname);
      close();
    }
  }
  return (
    <form
      className="form-stack auth-form"
      onSubmit={(e) => {
        e.preventDefault();
        const values = new FormData(e.currentTarget);
        void run(() => submit(values));
      }}
    >
      <h3>
        {mode === "Daftar"
          ? "Buat akun SouGPT"
          : mode === "Masuk"
            ? "Masuk ke SouGPT"
            : mode}
      </h3>
      {!configured && <Feedback>Layanan masuk belum terhubung.</Feedback>}
      {configured && signIn && import.meta.env.VITE_GOOGLE_OAUTH === "true" && (
        <>
          <button
            className="google-button"
            type="button"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                const result = await (
                  await client()
                ).auth.signInWithOAuth({
                  provider: "google",
                  options: { redirectTo: location.origin + "/auth/callback" },
                });
                if (result.error) throw result.error;
              })
            }
          >
            <span aria-hidden>G</span>Lanjutkan dengan Google
          </button>
          <div className="auth-divider">atau dengan email</div>
        </>
      )}
      {mode === "Daftar" && (
        <label>
          Nama tampilan
          <input
            name="name"
            autoComplete="nickname"
            maxLength={40}
            disabled={!configured}
          />
        </label>
      )}
      {mode !== "Ubah sandi" && (
        <label>
          Email
          <input
            name="email"
            type="email"
            autoComplete="email"
            disabled={!configured}
            required
          />
        </label>
      )}
      {mode !== "Reset sandi" && (
        <label>
          Kata sandi
          <input
            name="password"
            type="password"
            autoComplete={
              mode === "Masuk" ? "current-password" : "new-password"
            }
            disabled={!configured}
            minLength={6}
            required
          />
        </label>
      )}
      <button className="primary" disabled={!configured || busy}>
        {mode}
      </button>
      <div className="button-row">
        {["Masuk", "Daftar", "Reset sandi"]
          .filter((item) => item !== mode)
          .map((item) => (
            <button
              type="button"
              key={item}
              onClick={() => {
                setMode(item);
                setFeedback("");
              }}
            >
              {item}
            </button>
          ))}
      </div>
      <Feedback error={error}>{feedback}</Feedback>
    </form>
  );
}

export default function Account({
  section,
  theme,
  setTheme,
  open,
  configured,
  checkout,
  initialMode,
  publicModels,
}: {
  section: string;
  theme: string;
  setTheme: (s: string) => void;
  open: (s: string) => void;
  configured: boolean;
  checkout: boolean;
  initialMode: "Masuk" | "Daftar";
  publicModels: Model[];
}) {
  const token = store((s) => s.token),
    email = store((s) => s.email),
    displayName = store((s) => s.displayName);
  const [category, setCategory] = useState<(typeof categories)[number][0]>(
    section === "Akun" ? "Akun" : "Umum",
  );
  const [feedback, setFeedback] = useState({ message: "", error: false });
  const [busy, setBusy] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [preference, setPreference] = useState("");
  const query = useQuery(accountQuery(email, token));
  const account = query.error ? undefined : query.data;
  const accountError = query.error && (
    <DashboardError
      message={query.error.message}
      retry={() => void query.refetch()}
      busy={query.isFetching}
    />
  );
  useEffect(() => {
    setPreference(account?.instructions ?? "");
  }, [account?.instructions]);
  async function run(action: () => Promise<void>, success = "") {
    setBusy(true);
    setFeedback({ message: "", error: false });
    try {
      await action();
      setFeedback({ message: success, error: false });
    } catch (e) {
      setFeedback({
        message: e instanceof Error ? e.message : "Permintaan gagal.",
        error: true,
      });
    } finally {
      setBusy(false);
    }
  }

  if (
    location.hash === "#reset-password" ||
    (!token && section !== "Pengaturan")
  )
    return (
      <Authentication
        initialMode={initialMode}
        configured={configured}
        close={() => open("")}
      />
    );
  if (section === "Penggunaan")
    return account ? (
      <Usage
        account={account}
        models={account.version === "current" ? account.models : publicModels}
      />
    ) : (
      (accountError ?? <Skeleton label="Memuat penggunaan" />)
    );

  const signedInContent = (
    <button onClick={() => open("Akun")} className="primary">
      Masuk ke akun
    </button>
  );
  const exportData = () =>
    run(async () => {
      download(
        "SouGPT-account.json",
        JSON.stringify(await api("/api/account/export"), null, 2),
      );
    }, "Ekspor data siap.");
  return (
    <div className="settings-layout">
      <nav aria-label="Kategori pengaturan">
        {categories.map(([label, Icon]) => (
          <button
            key={label}
            aria-current={category === label ? "true" : undefined}
            onClick={() => {
              setCategory(label);
              setFeedback({ message: "", error: false });
            }}
          >
            <Icon size={17} />
            {label}
          </button>
        ))}
      </nav>
      <section
        className="settings-content form-stack"
        key={category}
        aria-label={category}
      >
        <h3>{category}</h3>
        {category === "Umum" && (
          <>
            <div className="setting-row">
              <div>
                <strong>Penggunaan</strong>
                <p>Lihat kuota dan riwayat pemakaian akun.</p>
              </div>
              <button onClick={() => open("Penggunaan")}>
                <ChartNoAxesColumn />
                Lihat penggunaan
              </button>
            </div>
            {account?.admin && (
              <div className="setting-row">
                <div>
                  <strong>Administrasi</strong>
                  <p>Kelola pengguna, paket, dan model.</p>
                </div>
                <button onClick={() => open("Admin")}>
                  Buka admin
                  <ArrowRight size={15} />
                </button>
              </div>
            )}
          </>
        )}
        {category === "Tampilan" && (
          <fieldset className="theme-options">
            <legend>Tema</legend>
            {[
              ["light", "Terang"],
              ["dark", "Gelap"],
              ["system", "Sistem"],
            ].map(([value, label]) => (
              <label key={value}>
                <input
                  type="radio"
                  name="theme"
                  value={value}
                  checked={theme === value}
                  onChange={() => setTheme(value)}
                />
                <span className={"theme-preview " + value} aria-hidden>
                  <b />
                  <i />
                  <i />
                </span>
                <span>{label}</span>
              </label>
            ))}
          </fieldset>
        )}
        {category === "Personalisasi" &&
          (!token ? (
            signedInContent
          ) : !account ? (
            (accountError ?? <Skeleton label="Memuat preferensi" />)
          ) : (
            <form
              className="form-stack"
              onSubmit={(e) => {
                e.preventDefault();
                void run(async () => {
                  await api("/api/account/instructions", "PUT", {
                    content: preference,
                  });
                  await query.refetch();
                }, "User Preference tersimpan.");
              }}
            >
              <label>
                User Preference
                <textarea
                  rows={7}
                  maxLength={8000}
                  value={preference}
                  onChange={(e) => setPreference(e.target.value)}
                  placeholder="Contoh: Jawab dalam bahasa Indonesia dan rangkum langkah penting."
                />
              </label>
              <p className="muted">
                Atur gaya respons, bahasa, format, dan preferensi lain untuk
                percakapan Anda.
              </p>
              <button
                className="primary"
                disabled={busy || preference === account.instructions}
              >
                Simpan preferensi
              </button>
            </form>
          ))}
        {category === "Kontrol data" &&
          (!token ? (
            signedInContent
          ) : !account ? (
            (accountError ?? <Skeleton label="Memuat pengaturan data" />)
          ) : (
            <>
              <label>
                Simpan percakapan setelah aktivitas terakhir
                <Select
                  value={account.retention ?? 0}
                  disabled={busy}
                  onChange={(e) => {
                    const days = Number(e.target.value) || null;
                    void run(async () => {
                      await api("/api/account/retention", "PUT", { days });
                      await query.refetch();
                    }, "Retensi tersimpan.");
                  }}
                >
                  {[0, 30, 90, 365].map((days) => (
                    <option key={days} value={days}>
                      {days ? days + " hari" : "Sampai dihapus"}
                    </option>
                  ))}
                </Select>
              </label>
              <button disabled={busy} onClick={exportData}>
                <Download size={16} />
                Ekspor data
              </button>
            </>
          ))}
        {category === "Akun" &&
          (!token ? (
            signedInContent
          ) : !account ? (
            (accountError ?? <Skeleton label="Memuat akun" />)
          ) : (
            <>
              <div className="account-identity">
                <span>
                  <UserRound size={22} />
                </span>
                <div>
                  <strong>{displayName || "Akun SouGPT"}</strong>
                  <p>{email}</p>
                </div>
              </div>
              <div className="setting-row">
                <div>
                  <strong>Paket {account.plan.name}</strong>
                  <p>Langganan saat ini</p>
                </div>
                <button onClick={() => open("Penggunaan")}>Penggunaan</button>
              </div>
              {checkout && (
                <div className="button-row">
                  {["plus", "pro"].map((plan) => (
                    <button
                      key={plan}
                      disabled={busy}
                      onClick={() =>
                        void run(async () => {
                          const { url } = await api<{ url: string }>(
                            "/api/checkout",
                            "POST",
                            { plan },
                          );
                          location.assign(url);
                        })
                      }
                    >
                      {plan === "plus" ? "Pilih Plus" : "Pilih Pro"}
                    </button>
                  ))}
                </div>
              )}
              <div className="button-row">
                <button onClick={exportData} disabled={busy}>
                  <Download size={16} />
                  Ekspor data
                </button>
                <button
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      const result = await (await client()).auth.signOut();
                      if (result.error) throw result.error;
                      location.assign("/");
                    })
                  }
                >
                  <LogOut size={16} />
                  Keluar
                </button>
              </div>
              {account.role !== "owner" && (
                <div className="setting-row destructive">
                  <div>
                    <strong>Hapus akun</strong>
                    <p>Menghapus akun dan percakapan secara permanen.</p>
                  </div>
                  <button className="danger" onClick={() => setDeleting(true)}>
                    <Fingerprint size={16} />
                    Hapus akun
                  </button>
                </div>
              )}
            </>
          ))}
        <Feedback error={feedback.error}>{feedback.message}</Feedback>
      </section>
      {deleting && (
        <Confirm
          title="Hapus akun dan percakapan?"
          label="Hapus permanen"
          busy={busy}
          close={() => setDeleting(false)}
          action={() =>
            void run(async () => {
              await api("/api/account", "DELETE");
              await (await client()).auth.signOut({ scope: "local" });
              location.assign("/");
            })
          }
        >
          <p>Data akun, percakapan, dan Artifact akan dihapus.</p>
          <Feedback error={feedback.error}>{feedback.message}</Feedback>
        </Confirm>
      )}
    </div>
  );
}
