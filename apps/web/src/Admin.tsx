import { lazy, Suspense, useEffect, useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Activity,
  CircuitBoard,
  ClipboardList,
  Search,
  Users,
} from "lucide-react";
import { Dialog } from "../../../packages/ui/Dialog";
import { api } from "./data";
import { dashboardRequest } from "./dashboardData";
import { DashboardError } from "./DashboardBoundary";
import {
  adminUsers,
  adminPlans,
  adminModels,
  promptVersions,
  getAdminOverview,
  type AdminOverview,
  type AdminModel,
  type Plan,
  type User,
} from "./adminData";
import { Confirm, Feedback, Select, Skeleton, Switch } from "./Controls";

const PromptEditor = lazy(() => import("./PromptEditor"));
const tabs = [
  ["Ringkasan", Activity],
  ["Pengguna", Users],
  ["Paket", ClipboardList],
  ["Model", CircuitBoard],
] as const;
type Role = "owner" | "admin" | "user";
const num = new Intl.NumberFormat("id-ID");
const readable = (value: string | number | bigint | null) =>
  value === null ? "—" : num.format(BigInt(value));
const date = (value: string) =>
  new Date(value).toLocaleDateString("id-ID", { dateStyle: "medium" });
const timestamp = (value: string) =>
  new Date(value).toLocaleString("id-ID", {
    dateStyle: "short",
    timeStyle: "short",
  });
const count = (form: FormData, name: string) =>
  form.get(name) === "" || !form.has(name) ? null : Number(form.get(name));
const text = (form: FormData, name: string) => String(form.get(name) || "");
const labels: Record<string, string> = {
  vivace: "Vivace",
  moderato: "Moderato",
  free: "Free",
  plus: "Plus",
  pro: "Pro",
};

function useSave() {
  const cache = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState({ message: "", error: false });
  async function save(
    action: () => Promise<unknown>,
    message = "Perubahan tersimpan.",
  ) {
    setBusy(true);
    setFeedback({ message: "", error: false });
    try {
      await action();
      await Promise.all(
        ["admin", "account", "status"].map((key) =>
          cache.invalidateQueries({ queryKey: [key] }),
        ),
      );
      setFeedback({ message, error: false });
      return true;
    } catch (e) {
      setFeedback({
        message: e instanceof Error ? e.message : "Permintaan gagal.",
        error: true,
      });
      return false;
    } finally {
      setBusy(false);
    }
  }
  return {
    busy,
    save,
    feedback: <Feedback error={feedback.error}>{feedback.message}</Feedback>,
  };
}

function Overview({ data }: { data: AdminOverview }) {
  const { usage, activity } = data;
  const current = data.version === "current" ? data : null;
  const tokens = usage.reduce<bigint | null>(
    (total, row) =>
      row.input === null || row.output === null
        ? total
        : (total ?? 0n) + BigInt(row.input) + BigInt(row.output),
    null,
  );
  return (
    <div className="admin-grid">
      <div className="stat-grid admin-stats">
        {[
          ["Pengguna terdaftar", current?.totals.users ?? null],
          ["Pengguna aktif · 30 hari", current?.totals.active ?? null],
          [
            "Total permintaan",
            usage.reduce((total, row) => total + BigInt(row.requests), 0n),
          ],
          ["Token terverifikasi", tokens],
        ].map(([label, value]) => (
          <div key={String(label)}>
            <span>{label}</span>
            <strong>{readable(value)}</strong>
          </div>
        ))}
      </div>
      {current && (
        <section>
          <h2>Distribusi langganan</h2>
          {current.plans.length ? (
            <ul className="activity-bars">
              {current.plans.map((plan) => (
                <li key={plan.id}>
                  <span>{labels[plan.id] ?? plan.id}</span>
                  <progress
                    max={Math.max(1, current.totals.users)}
                    value={plan.users}
                    aria-label={labels[plan.id] ?? plan.id}
                  />
                  <strong>{readable(plan.users)}</strong>
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted">Belum ada pengguna.</p>
          )}
        </section>
      )}
      <section>
        <h2>Penggunaan model</h2>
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
              {usage.map((row) => (
                <tr key={row.id}>
                  <th scope="row">{labels[row.id] ?? row.id}</th>
                  <td>{readable(row.requests)}</td>
                  <td>{readable(row.input)}</td>
                  <td>{readable(row.output)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!usage.length && <p className="muted">Belum ada permintaan.</p>}
      </section>
      {current && (
        <section>
          <h2>Permintaan · 7 hari terakhir</h2>
          <ul className="activity-bars">
            {current.recent.map((row) => (
              <li key={row.day + row.id}>
                <span>
                  {date(row.day)} · {labels[row.id] ?? row.id}
                </span>
                <progress
                  aria-label={labels[row.id] ?? row.id}
                  max={Math.max(...current.recent.map((item) => item.requests))}
                  value={row.requests}
                />
                <strong>{row.requests}</strong>
              </li>
            ))}
          </ul>
          {!current.recent.length && (
            <p className="muted">Belum ada aktivitas baru.</p>
          )}
        </section>
      )}
      <section>
        <h2>Aktivitas administrasi</h2>
        <ul className="audit-list">
          {activity.map((row, i) => (
            <li key={i}>
              <strong>{row.action}</strong>
              <span>{row.target}</span>
              <time>{timestamp(row.created_at)}</time>
            </li>
          ))}
        </ul>
        {!activity.length && <p className="muted">Belum ada riwayat audit.</p>}
      </section>
    </div>
  );
}

function UserDetails({
  user,
  actor,
  close,
}: {
  user: User;
  actor: Role;
  close: () => void;
}) {
  const { busy, save, feedback } = useSave();
  const [pending, setPending] = useState<"reset" | "suspend" | "role" | null>(
    null,
  );
  const [plan, setPlan] = useState(user.plan);
  const [nextRole, setRole] = useState(user.role);
  const canManage =
    user.role !== "owner" && (actor === "owner" || user.role === "user");
  const endpoint = "/api/admin/users/" + user.id;
  async function update(body: Record<string, unknown>) {
    if (await save(() => api(endpoint, "PUT", body))) setPending(null);
  }
  return (
    <Dialog title={user.name || user.email || "Pengguna"} close={close}>
      <div className="form-stack">
        <dl className="account-details">
          <div>
            <dt>Email</dt>
            <dd>{user.email || "—"}</dd>
          </div>
          <div>
            <dt>ID</dt>
            <dd>{user.id}</dd>
          </div>
          <div>
            <dt>Terdaftar</dt>
            <dd>{date(user.created_at)}</dd>
          </div>
          <div>
            <dt>Peran</dt>
            <dd>{user.role}</dd>
          </div>
          <div>
            <dt>Status</dt>
            <dd>{user.suspended ? "Ditangguhkan" : "Aktif"}</dd>
          </div>
          <div>
            <dt>Paket</dt>
            <dd>{labels[user.plan] ?? user.plan}</dd>
          </div>
          <div>
            <dt>Permintaan periode ini</dt>
            <dd>{readable(user.requests)}</dd>
          </div>
          <div>
            <dt>Token input / output</dt>
            <dd>
              {readable(user.input)} / {readable(user.output)}
            </dd>
          </div>
        </dl>
        {canManage && (
          <>
            <form
              className="form-stack"
              onSubmit={(e) => {
                e.preventDefault();
                const form = new FormData(e.currentTarget);
                const expiry = text(form, "expires");
                void update({
                  plan,
                  ...(expiry
                    ? { expires_at: new Date(expiry).toISOString() }
                    : {}),
                });
              }}
            >
              <h3>Langganan</h3>
              <div className="field-grid">
                <label>
                  Paket
                  <Select
                    value={plan}
                    onChange={(e) => setPlan(e.target.value)}
                  >
                    {["free", "plus", "pro"].map((id) => (
                      <option key={id} value={id}>
                        {labels[id]}
                      </option>
                    ))}
                  </Select>
                </label>
                <label>
                  Kedaluwarsa
                  <input
                    type="datetime-local"
                    name="expires"
                    required={plan !== "free"}
                  />
                </label>
              </div>
              <button className="primary" disabled={busy}>
                Simpan langganan
              </button>
            </form>
            <form
              className="form-stack"
              onSubmit={(e) => {
                e.preventDefault();
                const form = new FormData(e.currentTarget);
                void update({
                  request_override: count(form, "requests"),
                  token_override: text(form, "tokens") || null,
                });
              }}
            >
              <h3>Kuota individu</h3>
              <div className="field-grid">
                <label>
                  Permintaan
                  <input
                    type="number"
                    name="requests"
                    min="0"
                    defaultValue={user.request_override ?? ""}
                    placeholder="Ikuti paket"
                  />
                </label>
                <label>
                  Token
                  <input
                    type="number"
                    name="tokens"
                    min="0"
                    defaultValue={user.token_override ?? ""}
                    placeholder="Ikuti paket"
                  />
                </label>
              </div>
              <button disabled={busy}>Simpan kuota</button>
            </form>
            {actor === "owner" && (
              <div className="setting-row">
                <label>
                  Peran akun
                  <Select
                    value={nextRole}
                    onChange={(e) => setRole(e.target.value as Role)}
                  >
                    <option value="user">User</option>
                    <option value="admin">Admin</option>
                  </Select>
                </label>
                <button
                  disabled={busy || nextRole === user.role}
                  onClick={() => setPending("role")}
                >
                  Ubah peran
                </button>
              </div>
            )}
            <div className="button-row destructive">
              <button className="danger" onClick={() => setPending("reset")}>
                Reset kuota
              </button>
              <button
                className="danger"
                onClick={() =>
                  user.suspended
                    ? void update({ suspended: false })
                    : setPending("suspend")
                }
              >
                {user.suspended ? "Aktifkan kembali" : "Tangguhkan akun"}
              </button>
            </div>
          </>
        )}
        {feedback}
      </div>
      {pending && (
        <Confirm
          title={
            pending === "reset"
              ? "Reset kuota periode ini?"
              : pending === "role"
                ? "Ubah peran akun?"
                : "Tangguhkan akun?"
          }
          label="Konfirmasi"
          busy={busy}
          close={() => setPending(null)}
          action={() =>
            void update(
              pending === "reset"
                ? { reset: true }
                : pending === "role"
                  ? { role: nextRole }
                  : { suspended: true },
            )
          }
        >
          <p>{user.email}</p>
          {feedback}
        </Confirm>
      )}
    </Dialog>
  );
}

function UserManagement({ role }: { role: Role }) {
  const [search, setSearch] = useState(""),
    [query, setQuery] = useState(""),
    [page, setPage] = useState(0);
  const [selected, setSelected] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => {
      setQuery(search.trim());
      setPage(0);
    }, 240);
    return () => clearTimeout(timer);
  }, [search]);
  const result = useQuery({
    queryKey: ["admin", "users", query, page],
    queryFn: () =>
      dashboardRequest(
        "/api/admin/users?" +
          new URLSearchParams({ q: query, page: String(page) }),
        adminUsers,
        "pengguna",
      ),
  });
  const active = result.data?.users.find((user) => user.id === selected);
  return (
    <section className="form-stack">
      <div className="section-heading">
        <h2>Pengguna</h2>
        <label className="search admin-search">
          <Search />
          <input
            aria-label="Cari pengguna"
            value={search}
            maxLength={150}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Nama, email, atau ID"
          />
        </label>
      </div>
      {result.error && (
        <DashboardError
          message={result.error.message}
          retry={() => void result.refetch()}
          busy={result.isFetching}
        />
      )}
      {!result.data && !result.error && <Skeleton label="Memuat pengguna" />}
      {result.data && !result.error && (
        <>
          <div className="table-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Pengguna</th>
                  <th>Terdaftar</th>
                  <th>Paket</th>
                  <th>Peran</th>
                  <th>Status</th>
                  <th>Permintaan</th>
                  <th>Aksi</th>
                </tr>
              </thead>
              <tbody>
                {result.data.users.map((user) => (
                  <tr key={user.id}>
                    <th scope="row">
                      <strong>
                        {user.name || user.email || "Akun SouGPT"}
                      </strong>
                      <small>
                        {user.email}
                        <br />
                        {user.id}
                      </small>
                    </th>
                    <td>{date(user.created_at)}</td>
                    <td>{labels[user.plan] ?? user.plan}</td>
                    <td>{user.role}</td>
                    <td>{user.suspended ? "Ditangguhkan" : "Aktif"}</td>
                    <td>{user.requests}</td>
                    <td>
                      <button onClick={() => setSelected(user.id)}>
                        Detail
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!result.data.users.length && (
            <p className="muted">Pengguna tidak ditemukan.</p>
          )}
          <div className="button-row pagination">
            <button disabled={!page} onClick={() => setPage(page - 1)}>
              Sebelumnya
            </button>
            <span>Halaman {page + 1}</span>
            <button
              disabled={!result.data.next}
              onClick={() => setPage(page + 1)}
            >
              Berikutnya
            </button>
          </div>
        </>
      )}
      {active && (
        <UserDetails
          key={active.id}
          user={active}
          actor={role}
          close={() => setSelected("")}
        />
      )}
    </section>
  );
}

function PlanEditor({
  plan,
  modelLabels,
}: {
  plan: Plan;
  modelLabels: Record<string, string>;
}) {
  const { busy, save, feedback } = useSave();
  const [unlimited, setUnlimited] = useState(plan.unlimited_requests);
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    void save(() =>
      api("/api/admin/plans/" + plan.id, "PUT", {
        name: text(form, "name"),
        monthly_requests: unlimited
          ? plan.monthly_requests
          : count(form, "requests"),
        unlimited_requests: unlimited,
        monthly_tokens: text(form, "tokens") || null,
        max_file_bytes: count(form, "files"),
        artifacts: form.has("artifacts"),
        models: form.getAll("models"),
        price_minor: count(form, "price"),
        currency: text(form, "currency") || null,
        interval_months: count(form, "interval"),
      }),
    );
  }
  return (
    <form className="form-stack" onSubmit={submit}>
      <div className="field-grid">
        <label>
          Nama paket
          <input name="name" defaultValue={plan.name} maxLength={50} required />
        </label>
        <label>
          Permintaan per bulan
          <input
            type="number"
            name="requests"
            defaultValue={plan.monthly_requests ?? ""}
            min="0"
            disabled={unlimited}
          />
        </label>
        <label>
          Token per bulan
          <input
            type="number"
            name="tokens"
            defaultValue={plan.monthly_tokens ?? ""}
            min="0"
            placeholder="Tak terbatas"
          />
        </label>
        <label>
          Unggahan maksimum (byte)
          <input
            type="number"
            name="files"
            defaultValue={plan.max_file_bytes}
            min="0"
            max="8388608"
            required
          />
        </label>
        <label>
          Harga (unit terkecil)
          <input
            type="number"
            name="price"
            defaultValue={plan.price_minor ?? ""}
            min="0"
          />
        </label>
        <label>
          Mata uang
          <input
            name="currency"
            defaultValue={plan.currency ?? ""}
            maxLength={3}
            minLength={3}
          />
        </label>
        <label>
          Interval penagihan (bulan)
          <input
            type="number"
            name="interval"
            defaultValue={plan.interval_months ?? ""}
            min="1"
          />
        </label>
      </div>
      <Switch
        checked={unlimited}
        onChange={(e) => setUnlimited(e.target.checked)}
      >
        Permintaan tak terbatas
      </Switch>
      <Switch name="artifacts" defaultChecked={plan.artifacts}>
        Akses Artifact
      </Switch>
      <fieldset className="check-group">
        <legend>Akses model</legend>
        {Object.entries(modelLabels).map(([id, label]) => (
          <label key={id}>
            <input
              type="checkbox"
              name="models"
              value={id}
              defaultChecked={plan.models.includes(id)}
            />
            {label}
          </label>
        ))}
      </fieldset>
      <button className="primary" disabled={busy}>
        Simpan paket
      </button>
      {feedback}
    </form>
  );
}

function PlanManagement() {
  const result = useQuery({
    queryKey: ["admin", "plans"],
    queryFn: () => dashboardRequest("/api/admin/plans", adminPlans, "paket"),
  });
  const models = useQuery({
    queryKey: ["admin", "models"],
    queryFn: () => dashboardRequest("/api/admin/models", adminModels, "model"),
  });
  const [selected, setSelected] = useState("free");
  const plan =
    result.data?.find((item) => item.id === selected) ?? result.data?.[0];
  const modelLabels = Object.fromEntries(
    models.data?.models.map((model) => [model.id, model.label]) ?? [],
  );
  const error = result.error ?? models.error;
  if (error)
    return (
      <DashboardError
        message={error.message}
        retry={() => {
          void result.refetch();
          void models.refetch();
        }}
        busy={result.isFetching || models.isFetching}
      />
    );
  return (
    <section className="form-stack">
      <h2>Konfigurasi paket</h2>
      {!result.data || !models.data ? (
        <Skeleton label="Memuat paket" />
      ) : !plan ? (
        <p className="muted">Belum ada paket.</p>
      ) : (
        <>
          <div className="segmented" aria-label="Paket">
            {result.data?.map((item) => (
              <button
                key={item.id}
                aria-pressed={item.id === plan.id}
                onClick={() => setSelected(item.id)}
              >
                {item.name}
              </button>
            ))}
          </div>
          <PlanEditor key={plan.id} plan={plan} modelLabels={modelLabels} />
        </>
      )}
    </section>
  );
}

function ModelEditor({
  model,
  presets,
}: {
  model: AdminModel;
  presets: Record<string, string>;
}) {
  const { busy, save, feedback } = useSave();
  const [provider, setProvider] = useState(model.provider ?? "");
  const [prompt, setPrompt] = useState(model.system_prompt);
  const [history, setHistory] = useState(false);
  const [before, setBefore] = useState<string>();
  const [version, setVersion] = useState<string>();
  const [hasKey, setHasKey] = useState(false);
  const [revision, setRevision] = useState(0);
  const endpoint = "/api/admin/models/" + model.id;
  const versions = useQuery({
    queryKey: ["admin", "prompts", model.id, before],
    enabled: history,
    queryFn: () =>
      dashboardRequest(
        endpoint + "/prompts" + (before ? "?before=" + before : ""),
        promptVersions,
        "riwayat prompt",
      ),
  });
  useEffect(() => {
    setPrompt(model.system_prompt);
  }, [model.system_prompt]);
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const generation_parameters: Record<string, string | number> = {};
    for (const key of [
      "temperature",
      "top_p",
      "frequency_penalty",
      "presence_penalty",
    ])
      if (form.get(key) !== "")
        generation_parameters[key] = Number(form.get(key));
    if (text(form, "effort"))
      generation_parameters.reasoning_effort = text(form, "effort");
    if (text(form, "output_parameter"))
      generation_parameters.output_parameter = text(form, "output_parameter");
    const key = text(form, "key").trim();
    void save(() =>
      api(endpoint, "PUT", {
        label: text(form, "label"),
        description: text(form, "description"),
        provider: provider || null,
        model_id: text(form, "model_id") || null,
        base_url: text(form, "base_url") || null,
        enabled: text(form, "availability") === "available",
        ...(key ? { api_key: key } : {}),
        system_prompt: prompt,
        generation_parameters,
        max_output_tokens: count(form, "output"),
        context_window: count(form, "context"),
        reasoning_mode: text(form, "reasoning"),
        include_usage: form.has("include_usage"),
      }),
    ).then((ok) => {
      if (ok) {
        setHasKey(false);
        setRevision((value) => value + 1);
      }
    });
  }
  return (
    <div className="form-stack">
      <form className="form-stack" onSubmit={submit}>
        <div className="field-grid">
          <label>
            Nama publik
            <input
              name="label"
              defaultValue={model.label}
              maxLength={60}
              required
            />
          </label>
          <label>
            Ketersediaan publik
            <Select
              name="availability"
              defaultValue={model.enabled ? "available" : "unavailable"}
            >
              <option value="available">Available</option>
              <option value="unavailable">Unavailable</option>
            </Select>
          </label>
        </div>
        <label>
          Deskripsi publik
          <textarea
            name="description"
            defaultValue={model.description}
            rows={2}
            maxLength={500}
          />
        </label>
        <h3>Provider API</h3>
        <div className="field-grid">
          <label>
            Provider
            <Select
              value={provider}
              onChange={(e) => setProvider(e.target.value)}
            >
              <option value="">Pilih provider</option>
              <option value="bangunweb">BangunWeb</option>
              <option value="groq">Groq</option>
              <option value="openrouter">OpenRouter</option>
              <option value="compatible">OpenAI-compatible</option>
            </Select>
          </label>
          <label>
            Model upstream
            <input
              name="model_id"
              defaultValue={model.model_id ?? ""}
              maxLength={200}
            />
          </label>
          <label>
            API Base URL
            <input
              name="base_url"
              type="url"
              defaultValue={model.base_url ?? ""}
              placeholder={presets[provider] || "https://…/v1"}
            />
          </label>
          <label>
            Ganti API key
            <input
              key={revision}
              name="key"
              type="password"
              autoComplete="new-password"
              placeholder={model.credential || "Belum tersimpan"}
              onChange={(event) => setHasKey(!!event.target.value)}
            />
          </label>
          <label>
            Token keluaran maksimum
            <input
              name="output"
              type="number"
              defaultValue={model.max_output_tokens ?? ""}
              placeholder="Bawaan provider"
              min="1"
            />
          </label>
          <label>
            Parameter batas keluaran
            <Select
              name="output_parameter"
              defaultValue={model.generation_parameters.output_parameter ?? ""}
            >
              <option value="">Bawaan provider</option>
              <option value="max_tokens">max_tokens</option>
              <option value="max_completion_tokens">
                max_completion_tokens
              </option>
            </Select>
          </label>
          <label>
            Context window (token)
            <input
              name="context"
              type="number"
              defaultValue={model.context_window ?? ""}
              min="1"
            />
          </label>
          <label>
            Reasoning
            <Select name="reasoning" defaultValue={model.reasoning_mode}>
              {[
                ["legacy", "Default lama"],
                ["off", "Nonaktif"],
                ["summary", "Ringkasan provider"],
                ["bangunweb", "BangunWeb Thinking"],
                ["effort", "Reasoning effort"],
              ].map(([id, label]) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </Select>
          </label>
          <label>
            Reasoning effort
            <Select
              name="effort"
              defaultValue={model.generation_parameters.reasoning_effort ?? ""}
            >
              <option value="">Bawaan provider</option>
              {["low", "medium", "high"].map((key) => (
                <option value={key} key={key}>
                  {key}
                </option>
              ))}
            </Select>
          </label>
        </div>
        <Switch name="include_usage" defaultChecked={model.include_usage}>
          Minta metadata token dari provider
        </Switch>
        <details>
          <summary>Parameter generasi</summary>
          <div className="field-grid">
            {[
              ["temperature", "Temperature", 0, 2],
              ["top_p", "Top P", 0, 1],
              ["frequency_penalty", "Frequency penalty", -2, 2],
              ["presence_penalty", "Presence penalty", -2, 2],
            ].map(([key, label, min, max]) => (
              <label key={key}>
                {label}
                <input
                  name={String(key)}
                  type="number"
                  step="0.01"
                  min={min}
                  max={max}
                  defaultValue={model.generation_parameters[String(key)] ?? ""}
                  placeholder="Bawaan provider"
                />
              </label>
            ))}
          </div>
        </details>
        <Suspense fallback={<Skeleton label="Memuat editor prompt" />}>
          <PromptEditor value={prompt} change={setPrompt} />
        </Suspense>
        <div className="button-row">
          <button className="primary" disabled={busy}>
            Simpan model
          </button>
          <button
            type="button"
            disabled={busy || hasKey}
            onClick={() =>
              void save(
                () => api(endpoint + "/test", "POST"),
                "Koneksi dan model terverifikasi.",
              )
            }
          >
            Uji koneksi tersimpan
          </button>
          <button
            type="button"
            onClick={() => setHistory(!history)}
            aria-expanded={history}
          >
            Riwayat prompt
          </button>
        </div>
        {feedback}
      </form>
      {history && (
        <section>
          <h3>Riwayat System Prompt</h3>
          {versions.error && (
            <Feedback error>{versions.error.message}</Feedback>
          )}
          {versions.isPending && <Skeleton label="Memuat riwayat" />}
          <ul className="audit-list">
            {versions.data?.map((item) => (
              <li key={item.id}>
                <time>{timestamp(item.created_at)}</time>
                <button onClick={() => setVersion(item.id)}>
                  Pulihkan versi
                </button>
              </li>
            ))}
          </ul>
          <div className="button-row">
            {before && (
              <button onClick={() => setBefore(undefined)}>
                Versi terbaru
              </button>
            )}
            {versions.data?.length === 25 && (
              <button onClick={() => setBefore(versions.data?.at(-1)?.id)}>
                Versi sebelumnya
              </button>
            )}
          </div>
        </section>
      )}
      {version && (
        <Confirm
          title="Pulihkan System Prompt?"
          close={() => setVersion(undefined)}
          label="Pulihkan"
          busy={busy}
          action={() =>
            void save(
              () => api(endpoint + "/prompts/" + version + "/rollback", "POST"),
              "System Prompt dipulihkan.",
            ).then((ok) => {
              if (ok) setVersion(undefined);
            })
          }
        >
          <p>Versi ini menjadi prompt aktif untuk permintaan berikutnya.</p>
          {feedback}
        </Confirm>
      )}
    </div>
  );
}

function ModelManagement() {
  const result = useQuery({
    queryKey: ["admin", "models"],
    queryFn: () => dashboardRequest("/api/admin/models", adminModels, "model"),
  });
  const [selected, setSelected] = useState("vivace");
  const model =
    result.data?.models.find((model) => model.id === selected) ??
    result.data?.models[0];
  if (result.error)
    return (
      <DashboardError
        message={result.error.message}
        retry={() => void result.refetch()}
        busy={result.isFetching}
      />
    );
  if (!result.data) return <Skeleton label="Memuat model" />;
  if (!model) return <p className="muted">Belum ada model.</p>;
  return (
    <section className="form-stack">
      <h2>Konfigurasi model</h2>
      <div className="segmented" aria-label="Model">
        {result.data.models.map((item) => (
          <button
            key={item.id}
            aria-pressed={item.id === model.id}
            onClick={() => setSelected(item.id)}
          >
            {item.label}
          </button>
        ))}
      </div>
      <ModelEditor key={model.id} model={model} presets={result.data.presets} />
    </section>
  );
}

export default function Admin({ role }: { role: Role }) {
  const [tab, setTab] = useState<(typeof tabs)[number][0]>("Ringkasan");
  const query = useQuery({
    queryKey: ["admin", "overview"],
    queryFn: getAdminOverview,
  });
  const data = query.data;
  if (query.error)
    return (
      <DashboardError
        message={query.error.message}
        retry={() => void query.refetch()}
        busy={query.isFetching}
      />
    );
  if (!data) return <Skeleton label="Memuat ringkasan" />;
  const legacy = data.version === "legacy";
  return (
    <div className="admin-layout">
      <nav aria-label="Halaman administrasi">
        {(legacy ? tabs.slice(0, 1) : tabs).map(([label, Icon]) => (
          <button
            key={label}
            aria-current={tab === label ? "page" : undefined}
            onClick={() => setTab(label)}
          >
            <Icon size={17} />
            {label}
          </button>
        ))}
      </nav>
      <div className="admin-content" key={tab}>
        {legacy && (
          <Feedback>
            Server masih menggunakan versi lama. Perbarui Supabase Edge Function
            untuk melihat statistik lengkap dan membuka pengaturan administrasi.
          </Feedback>
        )}
        {(legacy || tab === "Ringkasan") && <Overview data={data} />}
        {!legacy && tab === "Pengguna" && <UserManagement role={role} />}
        {!legacy && tab === "Paket" && <PlanManagement />}
        {!legacy && tab === "Model" && <ModelManagement />}
      </div>
    </div>
  );
}
