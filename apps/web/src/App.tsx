import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import {
  useInfiniteQuery,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import {
  PanelLeft,
  SquarePen,
  Brain,
  Search,
  Settings,
  ChartNoAxesColumn,
  ChevronDown,
  ArrowUp,
  Paperclip,
  Square,
  Code2,
  Feather,
  Lightbulb,
  ChevronRight,
  ChevronLeft,
  Copy,
  RotateCcw,
  Pencil,
  Trash2,
  Download,
  Layers,
  UserRound,
  Check,
  X,
  SlidersHorizontal,
} from "lucide-react";
import { branch, type Message } from "../../../packages/contracts";
import { download } from "../../../packages/utils/download";
import { Dialog } from "../../../packages/ui/Dialog";
import {
  api,
  base,
  store,
  type Chat,
  type Status,
  type Summary,
  type Version,
  publicAuth,
  listConversations,
} from "./data";
const Markdown = lazy(() => import("./Markdown")),
  Account = lazy(() => import("./Account")),
  Artifact = lazy(() => import("./Artifact")),
  Admin = lazy(() => import("./Admin"));
const choices = [
  {
    id: "vivace",
    label: "Vivace",
    thinking: false,
    available: false,
    provider: "BangunWeb AI Router",
    modelId: "",
  },
  {
    id: "moderato",
    label: "Moderato",
    thinking: false,
    available: false,
    provider: null,
    modelId: "",
  },
];
const prompts = [
  [Feather, "Menulis", "Bantu saya menyusun kerangka tulisan."],
  [
    Code2,
    "Membuat kode",
    "Buat sebuah kalkulator interaktif sebagai Artifact.",
  ],
  [Lightbulb, "Mencari ide", "Bantu saya menjelajahi ide untuk proyek baru."],
] as const;
type Pending = { id: string; name: string; analyzable: boolean; url?: string };
export default function App() {
  const nav = useNavigate(),
    location = useLocation(),
    cid = location.pathname.match(/^\/c\/([\w-]+)$/)?.[1] || "",
    cache = useQueryClient(),
    token = store((s) => s.token),
    email = store((s) => s.email),
    displayName = store((s) => s.displayName);
  const [drawer, setDrawer] = useState(() => innerWidth >= 840),
    [modal, setModal] = useState(""),
    [authMode, setAuthMode] = useState<"Masuk" | "Daftar">("Masuk"),
    [search, setSearch] = useState(""),
    [model, setModel] = useState("vivace"),
    [menu, setMenu] = useState(false),
    [drafts, setDrafts] = useState<Record<string, string>>({}),
    [sel, setSel] = useState<Record<string, string>>({}),
    [error, setError] = useState(""),
    [pending, setPending] = useState(false),
    [live, setLive] = useState(""),
    [art, setArt] = useState<Version | null>(null),
    [files, setFiles] = useState<Record<string, Pending[]>>({}),
    [upload, setUpload] = useState<number | null>(null),
    [editParent, setEditParent] = useState<{ id: string | null } | null>(null),
    [online, setOnline] = useState(navigator.onLine),
    [theme, setTheme] = useState(
      () => localStorage.getItem("sougpt.theme") || "system",
    );
  const abort = useRef<AbortController | null>(null),
    busy = useRef(false),
    attach = useRef<HTMLInputElement>(null),
    area = useRef<HTMLTextAreaElement>(null),
    bottom = useRef<HTMLDivElement>(null),
    follow = useRef(true),
    urls = useRef(new Set<string>());
  const status = useQuery({
    queryKey: ["status"],
    queryFn: () => api<Status>("/status"),
    enabled: publicAuth,
  });
  const [submittedSearch, setSubmittedSearch] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setSubmittedSearch(search.trim()), 300);
    return () => clearTimeout(timer);
  }, [search]);
  const history = useInfiniteQuery({
    queryKey: ["history", email, submittedSearch],
    enabled: !!token,
    initialPageParam: 0,
    queryFn: ({ pageParam }) => listConversations(pageParam, submittedSearch),
    getNextPageParam: (last, all) =>
      last.length === 40 ? all.length * 40 : undefined,
  });
  const chat = useQuery({
    queryKey: ["chat", email, cid],
    enabled: !!token && !!cid,
    queryFn: () => api<Chat>("/api/conversations/" + cid),
  });
  const records = chat.data?.messages || [],
    leaf =
      sel[cid] && records.some((m) => m.id === sel[cid])
        ? sel[cid]
        : records.at(-1)?.id || null,
    path = branch(records, leaf);
  const draft = drafts[cid] || "",
    attached = files[cid] || [],
    models = status.data?.models || choices;
  const [limit, setLimit] = useState(60),
    [thinking, setThinking] = useState(false);
  function setDraft(s: string) {
    setDrafts((d) => ({ ...d, [cid]: s }));
  }
  function open(id: string) {
    if (busy.current || upload !== null) return;
    nav(id ? "/c/" + id : "/");
    setArt(null);
    setEditParent(null);
    setError("");
    setLimit(60);
    if (innerWidth < 840) setDrawer(false);
  }
  function report(e: unknown) {
    setError(e instanceof Error ? e.message : String(e));
  }
  useEffect(() => {
    const change = () => setOnline(navigator.onLine);
    window.addEventListener("online", change);
    window.addEventListener("offline", change);
    const links = urls.current;
    return () => {
      window.removeEventListener("online", change);
      window.removeEventListener("offline", change);
      abort.current?.abort();
      links.forEach((u) => URL.revokeObjectURL(u));
    };
  }, []);
  useEffect(() => {
    const media = matchMedia("(prefers-color-scheme: dark)");
    const update = () =>
      (document.documentElement.dataset.theme =
        theme === "system" ? (media.matches ? "dark" : "light") : theme);
    update();
    media.addEventListener("change", update);
    localStorage.setItem("sougpt.theme", theme);
    return () => media.removeEventListener("change", update);
  }, [theme]);
  useEffect(() => {
    if (location.hash === "#reset-password") setModal("Akun");
  }, [location.hash]);
  useEffect(() => {
    if (area.current) {
      area.current.style.height = "auto";
      area.current.style.height =
        Math.min(area.current.scrollHeight, 160) + "px";
    }
  }, [draft]);
  useEffect(() => {
    if (follow.current) bottom.current?.scrollIntoView({ block: "end" });
  }, [live, leaf]);
  async function ensure(title: string) {
    if (cid) return cid;
    const r = await api<Summary>("/api/conversations", "POST", {
      title: title.trim().slice(0, 74) || "Percakapan baru",
    });
    nav("/c/" + r.id);
    setDrafts((d) => ({ ...d, [r.id]: d[""] || "", "": "" }));
    await cache.invalidateQueries({ queryKey: ["history"] });
    return r.id;
  }
  async function generate(regen?: Message) {
    if (busy.current || upload !== null || (!regen && !draft.trim())) return;
    if (!token) {
      setModal("Akun");
      return;
    }
    if (!online || !models.find((m) => m.id === model)?.available) {
      setError(
        "Model belum tersedia. Periksa koneksi dan konfigurasi penyedia.",
      );
      return;
    }
    busy.current = true;
    setPending(true);
    setLive("");
    setError("");
    let target = cid,
      frame = 0,
      output = "",
      aid = "";
    const controller = new AbortController();
    abort.current = controller;
    try {
      target = await ensure(draft);
      const parent = regen ? regen.parent : editParent ? editParent.id : leaf;
      const r = await fetch(
        base + "/api/conversations/" + target + "/generate",
        {
          method: "POST",
          signal: controller.signal,
          headers: {
            Authorization: "Bearer " + token,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            requestId: crypto.randomUUID(),
            model,
            parent,
            thinking:
              thinking && models.some((m) => m.id === model && m.thinking),
            text: regen ? "" : draft,
            attachments: regen ? [] : attached.map((f) => f.id),
            regenerate: !!regen,
          }),
        },
      );
      if (
        !r.ok ||
        !r.body ||
        !r.headers.get("Content-Type")?.includes("text/event-stream")
      ) {
        const body = await r.json().catch(() => null);
        throw Error(body?.error || "Layanan AI tidak dapat memulai streaming.");
      }
      setDrafts((d) => ({ ...d, [target]: "" }));
      setFiles((f) => ({ ...f, [target]: [] }));
      attached.forEach((f) => {
        if (f.url) {
          URL.revokeObjectURL(f.url);
          urls.current.delete(f.url);
        }
      });
      setEditParent(null);
      const { EventSourceParserStream } =
        await import("eventsource-parser/stream");
      const reader = r.body
        .pipeThrough(new TextDecoderStream())
        .pipeThrough(new EventSourceParserStream())
        .getReader();
      let doneEvent = false;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        const data = JSON.parse(value.data);
        if (value.event === "start") {
          aid = data.id;
          await cache.invalidateQueries({ queryKey: ["chat", email, target] });
          setSel((s) => ({ ...s, [target]: aid }));
        }
        if (value.event === "delta") {
          output += data;
          if (!frame)
            frame = requestAnimationFrame(() => {
              setLive(output);
              frame = 0;
            });
        }
        if (value.event === "failed") throw Error(data.message);
        if (value.event === "done" || value.event === "cancelled")
          doneEvent = true;
      }
      if (!doneEvent) throw Error("Koneksi streaming terputus.");
    } catch (e) {
      if (!controller.signal.aborted) report(e);
    } finally {
      cancelAnimationFrame(frame);
      await cache.invalidateQueries({ queryKey: ["chat", email, target] });
      await cache.invalidateQueries({ queryKey: ["history"] });
      if (aid) setSel((s) => ({ ...s, [target]: aid }));
      setLive("");
      busy.current = false;
      setPending(false);
      abort.current = null;
    }
  }
  async function addFile(file?: File) {
    if (!file || busy.current) return;
    if (!token) {
      setModal("Akun");
      return;
    }
    busy.current = true;
    setUpload(0);
    try {
      const target = await ensure(file.name);
      const body = new FormData();
      body.append("file", file);
      const f = await new Promise<Pending>((resolve, reject) => {
        const req = new XMLHttpRequest();
        req.open("POST", base + "/api/conversations/" + target + "/files");
        req.setRequestHeader("Authorization", "Bearer " + token);
        req.upload.onprogress = (e) => {
          if (e.lengthComputable)
            setUpload(Math.round((e.loaded / e.total) * 100));
        };
        req.onload = () => {
          try {
            const data = JSON.parse(req.responseText);
            if (req.status >= 400) reject(Error(data.error));
            else resolve(data);
          } catch {
            reject(Error("Upload gagal"));
          }
        };
        req.onerror = () => reject(Error("Upload gagal"));
        req.send(body);
      });
      if (/^image\/(png|jpeg|webp)$/.test(file.type)) {
        f.url = URL.createObjectURL(file);
        urls.current.add(f.url);
      }
      setFiles((prev) => ({ ...prev, [target]: [...(prev[target] || []), f] }));
    } catch (e) {
      report(e);
    } finally {
      busy.current = false;
      setUpload(null);
      if (attach.current) attach.current.value = "";
    }
  }
  function chooseBranch(m: Message) {
    let end = m;
    while (true) {
      const next = records.findLast((r) => r.parent === end.id);
      if (!next) break;
      end = next;
    }
    setSel((s) => ({ ...s, [cid]: end.id }));
  }
  function exportChat(format: string) {
    const data =
      format === "all"
        ? chat.data
        : format === "json"
          ? path
          : path
              .map(
                (m) =>
                  (format === "md" ? "## " : "") +
                  (m.role === "user" ? "Anda" : "SouGPT") +
                  "\n\n" +
                  m.content,
              )
              .join("\n\n");
    download(
      "SouGPT." + (format === "all" ? "json" : format),
      typeof data === "string" ? data : JSON.stringify(data, null, 2),
    );
    setModal("");
  }
  async function changeChat(action: string) {
    try {
      if (action === "Hapus") {
        if (!confirm("Hapus percakapan beserta semua cabangnya?")) return;
        await api("/api/conversations/" + cid, "DELETE");
        open("");
      } else {
        const v = prompt(
          action,
          action === "Ubah judul" ? chat.data?.title : chat.data?.instructions,
        );
        if (v === null) return;
        await api(
          "/api/conversations/" + cid,
          "PATCH",
          action === "Ubah judul" ? { title: v } : { instructions: v },
        );
        await chat.refetch();
      }
      await history.refetch();
      setModal("");
    } catch (e) {
      report(e);
    }
  }
  function openAuth(mode: "Masuk" | "Daftar") {
    setAuthMode(mode);
    setModal("Akun");
  }
  const hits = history.data?.pages.flat() || [];
  return (
    <div className="workspace">
      {drawer && (
        <button
          aria-label="Tutup navigasi"
          className="scrim"
          onClick={() => setDrawer(false)}
        />
      )}
      <aside className={"sidebar " + (drawer ? "shown" : "")}>
        <div className="brand">
          <img src="/icon.svg" alt="" />
          SouGPT
          <button aria-label="Tutup sidebar" onClick={() => setDrawer(false)}>
            <PanelLeft size={17} />
          </button>
        </div>
        <button className="new" onClick={() => open("")} disabled={pending}>
          <SquarePen />
          Percakapan baru
        </button>
        <label className="search">
          <Search />
          <input
            aria-label="Cari percakapan"
            placeholder="Cari percakapan"
            value={search}
            maxLength={100}
            onChange={(e) => setSearch(e.target.value)}
          />
        </label>
        <div className="history">
          <small>RIWAYAT</small>
          {!hits.length && (
            <p>{search ? "Tidak ada hasil." : "Belum ada percakapan."}</p>
          )}
          {hits.map((h, i) => {
            const d = new Date(h.updated_at).toLocaleDateString("id-ID");
            return (
              <div key={h.id}>
                {(!i ||
                  d !==
                    new Date(hits[i - 1].updated_at).toLocaleDateString(
                      "id-ID",
                    )) && <small>{d}</small>}
                <button
                  className={cid === h.id ? "active" : ""}
                  onClick={() => open(h.id)}
                >
                  {h.title}
                </button>
              </div>
            );
          })}
          {history.hasNextPage && (
            <button onClick={() => history.fetchNextPage()}>
              Muat lainnya
            </button>
          )}
        </div>
        <button onClick={() => setModal("Penggunaan")}>
          <ChartNoAxesColumn />
          Penggunaan
        </button>
        <button onClick={() => setModal("Pengaturan")}>
          <Settings />
          Pengaturan
        </button>
        <button className="profile" onClick={() => setModal("Akun")}>
          <UserRound />
          {displayName || email || "Masuk ke akun"}
          <ChevronRight size={14} />
        </button>
      </aside>
      <main>
        <header className="top">
          {!drawer && (
            <button aria-label="Buka sidebar" onClick={() => setDrawer(true)}>
              <PanelLeft />
            </button>
          )}
          <span>Workspace</span>
          <ChevronRight size={13} />
          <strong>{chat.data?.title || "Percakapan baru"}</strong>
          {cid && (
            <button
              className="right"
              aria-label="Opsi percakapan"
              onClick={() => setModal("Percakapan")}
            >
              <SlidersHorizontal />
            </button>
          )}
        </header>
        <div
          className={"conversation " + (!records.length ? "empty" : "")}
          onScroll={(e) => {
            const el = e.currentTarget;
            follow.current =
              el.scrollHeight - el.scrollTop - el.clientHeight < 120;
          }}
        >
          {!records.length && !chat.isFetching && (
            <div className="welcome">
              <div className="wave" aria-hidden>
                {[12, 27, 45, 34, 57, 40, 29, 16].map((h, i) => (
                  <i key={i} style={{ height: h }} />
                ))}
              </div>
              <h1>Apa yang ingin Anda buat?</h1>
              <p>Mulai percakapan dengan SouGPT.</p>
              {!token && (
                <div className="welcome-auth">
                  <button className="primary" onClick={() => openAuth("Masuk")}>
                    Masuk
                  </button>
                  <button onClick={() => openAuth("Daftar")}>Daftar</button>
                </div>
              )}
              <div className="suggestions">
                {prompts.map(([Icon, label, text]) => (
                  <button
                    key={label}
                    onClick={() => {
                      setDraft(text);
                      area.current?.focus();
                    }}
                  >
                    <Icon />
                    {label}
                  </button>
                ))}
              </div>
            </div>
          )}
          {chat.isFetching && !chat.data && (
            <p className="skeleton">Memuat percakapan…</p>
          )}
          {chat.error && <p role="alert">{chat.error.message}</p>}
          {path.length > limit && (
            <button onClick={() => setLimit(limit + 60)}>
              Tampilkan pesan sebelumnya
            </button>
          )}
          {path.slice(-limit).map((m, i, arr) => {
            const siblings = records.filter((r) => r.parent === m.parent),
              idx = siblings.findIndex((r) => r.id === m.id),
              text =
                pending &&
                i === arr.length - 1 &&
                m.role === "assistant" &&
                live
                  ? live
                  : m.content;
            return (
              <article key={m.id}>
                <small>{m.role === "user" ? "ANDA" : "SOUGPT"}</small>
                <div className={"message " + m.role}>
                  {m.role === "user" ? (
                    text
                  ) : (
                    <Suspense fallback={text}>
                      <Markdown
                        text={text.replace(
                          /\x60\x60\x60sougpt-artifact\s*\n[\s\S]*?\n\x60\x60\x60/g,
                          "",
                        )}
                      />
                    </Suspense>
                  )}
                </div>
                {chat.data?.versions
                  .filter((v) => v.message === m.id)
                  .filter(
                    (v, i, a) =>
                      a.findLastIndex((w) => w.artifact === v.artifact) === i,
                  )
                  .map((v) => (
                    <button
                      className="artifactCard"
                      key={v.artifact}
                      onClick={() => setArt(v)}
                    >
                      <Layers />
                      {v.source.title}
                      <ChevronRight />
                    </button>
                  ))}
                <div className="actions">
                  <button
                    title="Salin"
                    onClick={() => navigator.clipboard.writeText(text)}
                  >
                    <Copy />
                  </button>
                  {m.role === "user" ? (
                    <button
                      title="Edit sebagai cabang"
                      disabled={pending}
                      onClick={() => {
                        setEditParent({ id: m.parent });
                        setDraft(m.content);
                        area.current?.focus();
                      }}
                    >
                      <Pencil />
                    </button>
                  ) : (
                    <button
                      title="Buat jawaban alternatif"
                      disabled={pending}
                      onClick={() => generate(m)}
                    >
                      <RotateCcw />
                    </button>
                  )}
                  {m.state !== "complete" && <small>{m.state}</small>}
                  {siblings.length > 1 && (
                    <>
                      <button
                        disabled={!idx || pending}
                        onClick={() => chooseBranch(siblings[idx - 1])}
                      >
                        <ChevronLeft />
                      </button>
                      {idx + 1}/{siblings.length}
                      <button
                        disabled={idx === siblings.length - 1 || pending}
                        onClick={() => chooseBranch(siblings[idx + 1])}
                      >
                        <ChevronRight />
                      </button>
                    </>
                  )}
                </div>
              </article>
            );
          })}
          <div ref={bottom} />
        </div>
        <div className="dock">
          {(error || !online) && (
            <p role="alert" className="notice">
              {!online ? "Offline · Generasi AI tidak tersedia." : error}
              <button onClick={() => setError("")}>
                <X size={14} />
              </button>
            </p>
          )}
          <div className="composer">
            {editParent && (
              <button onClick={() => setEditParent(null)}>
                Mengedit cabang · Batal
              </button>
            )}
            {attached.map((f) => (
              <div key={f.id} className="file">
                {f.url && <img src={f.url} alt="" />}
                {f.name}
                {!f.analyzable && " · Analisis gambar belum tersedia"}
                <button
                  aria-label="Hapus lampiran"
                  onClick={async () => {
                    try {
                      await api("/api/files/" + f.id, "DELETE");
                      setFiles((x) => ({
                        ...x,
                        [cid]: attached.filter((a) => a.id !== f.id),
                      }));
                      if (f.url) URL.revokeObjectURL(f.url);
                    } catch (e) {
                      report(e);
                    }
                  }}
                >
                  <X />
                </button>
              </div>
            ))}
            <textarea
              ref={area}
              rows={1}
              placeholder="Tulis pesan untuk SouGPT…"
              aria-label="Pesan"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (
                  e.key === "Enter" &&
                  !e.shiftKey &&
                  !e.nativeEvent.isComposing &&
                  matchMedia("(pointer:fine)").matches
                ) {
                  e.preventDefault();
                  void generate();
                }
              }}
            />
            <div className="toolbar">
              <button
                title="Lampirkan file"
                disabled={pending || upload !== null}
                onClick={() =>
                  token ? attach.current?.click() : setModal("Akun")
                }
              >
                <Paperclip />
              </button>
              <input
                ref={attach}
                hidden
                type="file"
                onChange={(e) => addFile(e.target.files?.[0])}
              />
              {upload !== null && <small>{upload}%</small>}
              {models.find((m) => m.id === model)?.thinking && (
                <button
                  title="Mode Thinking"
                  aria-pressed={thinking}
                  onClick={() => setThinking(!thinking)}
                >
                  <Brain />
                </button>
              )}
              <div className="model">
                <button aria-expanded={menu} onClick={() => setMenu(!menu)}>
                  <i />
                  {models.find((m) => m.id === model)?.label}
                  <ChevronDown size={13} />
                </button>
                {menu && (
                  <div className="modelMenu">
                    <small>MODEL</small>
                    {models.map((m) => (
                      <button
                        key={m.id}
                        disabled={!m.available}
                        onClick={() => {
                          setModel(m.id);
                          setMenu(false);
                        }}
                      >
                        <span>
                          <b>{m.label}</b>
                          <small>
                            {m.available
                              ? m.provider
                              : m.id === "moderato"
                                ? "Unavailable"
                                : "Konfigurasi diperlukan"}
                          </small>
                        </span>
                        {m.id === model && <Check />}
                      </button>
                    ))}
                    <button
                      onClick={() => {
                        setMenu(false);
                        setModal("Informasi model");
                      }}
                    >
                      Informasi model
                    </button>
                  </div>
                )}
              </div>
              <button
                className="send"
                title={pending ? "Hentikan" : "Kirim"}
                disabled={
                  !pending &&
                  (!draft.trim() ||
                    !online ||
                    upload !== null ||
                    attached.some((f) => !f.analyzable))
                }
                onClick={() => (pending ? abort.current?.abort() : generate())}
              >
                {pending ? <Square /> : <ArrowUp />}
              </button>
            </div>
          </div>
          <small className="foot">
            {pending
              ? "SouGPT sedang menjawab…"
              : "Periksa kembali informasi penting dari AI."}
          </small>
        </div>
      </main>
      {art && (
        <Suspense fallback="Memuat Artifact…">
          <Artifact
            key={art.artifact}
            initial={art}
            versions={chat.data?.versions || []}
            cid={cid}
            close={() => setArt(null)}
            refresh={() => chat.refetch()}
          />
        </Suspense>
      )}
      {modal && (
        <Dialog title={modal} close={() => setModal("")}>
          <Suspense fallback="Memuat…">
            {modal === "Admin" ? (
              <Admin />
            ) : modal === "Informasi model" ? (
              models.map((m) => (
                <p key={m.id}>
                  <strong>{m.label}</strong> ·{" "}
                  {m.provider || "Belum dikonfigurasi"} ·{" "}
                  {m.modelId || "Model belum diatur"} ·{" "}
                  {m.thinking
                    ? "Thinking tersedia"
                    : "Kontrol Thinking belum dikonfigurasi"}
                </p>
              ))
            ) : modal === "Percakapan" ? (
              <div className="stack">
                {[
                  ["Ubah judul", Pencil],
                  ["Instruksi percakapan", Settings],
                  ["Hapus", Trash2],
                ].map(([label, Icon]) => {
                  const I = Icon as typeof Pencil;
                  return (
                    <button
                      key={String(label)}
                      onClick={() => changeChat(String(label))}
                    >
                      <I />
                      {String(label)}
                    </button>
                  );
                })}
                <h3>Ekspor percakapan</h3>
                {["md", "txt", "json", "all"].map((f) => (
                  <button key={f} onClick={() => exportChat(f)}>
                    <Download />
                    {f === "all"
                      ? "JSON · semua cabang dan Artifact"
                      : f.toUpperCase()}
                  </button>
                ))}
              </div>
            ) : (
              <Account
                key={modal + authMode}
                initialMode={authMode}
                section={modal}
                theme={theme}
                setTheme={setTheme}
                open={setModal}
                configured={publicAuth && !!status.data?.accountConfigured}
                checkout={!!status.data?.checkout}
              />
            )}
          </Suspense>
        </Dialog>
      )}
    </div>
  );
}
