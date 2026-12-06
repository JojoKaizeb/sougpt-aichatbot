import {
  lazy,
  Suspense,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { useLocation, useNavigate } from "react-router-dom";
import {
  useInfiniteQuery,
  type InfiniteData,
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
  ArrowDown,
  Ellipsis,
  Shield,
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
import { createStore } from "zustand";
import { EventSourceParserStream } from "eventsource-parser/stream";
import { Confirm, Feedback, Skeleton } from "./Controls";
import { DashboardBoundary, DashboardError } from "./DashboardBoundary";
import { accountQuery, statusQuery } from "./dashboardData";
import { Popover } from "./Popover";
import {
  Answer,
  LiveAnswer,
  Reasoning,
  type ResponseState,
} from "./ChatResponse";
import { branch, type Message } from "../../../packages/contracts";
import { download } from "../../../packages/utils/download";
import { Dialog } from "../../../packages/ui/Dialog";
import {
  api,
  base,
  store,
  type Chat,
  type Summary,
  type Version,
  publicAuth,
  listConversations,
} from "./data";
const Account = lazy(() => import("./Account")),
  Artifact = lazy(() => import("./Artifact")),
  Admin = lazy(() => import("./Admin"));
const choices = [
  {
    id: "vivace",
    label: "Vivace",
    thinking: false,
    available: false,
    description: "",
    selectable: false,
  },
  {
    id: "moderato",
    label: "Moderato",
    thinking: false,
    available: false,
    description: "",
    selectable: false,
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
const blankResponse: ResponseState = {
  text: "",
  reasoning: "",
  started: 0,
  duration: null,
};
type Optimistic = {
  target: string;
  parent: string | null;
  text: string;
  regenerate: boolean;
};
type ChatAction = {
  kind: "rename" | "delete" | "instructions";
  id: string;
  value: string;
};
type Pending = { id: string; name: string; analyzable: boolean; url?: string };
export default function App() {
  const nav = useNavigate(),
    location = useLocation(),
    cid = location.pathname.match(/^\/c\/([\w-]+)$/)?.[1] || "",
    cache = useQueryClient(),
    token = store((s) => s.token),
    authReady = store((s) => s.authReady),
    email = store((s) => s.email),
    displayName = store((s) => s.displayName);
  const [drawer, setDrawer] = useState(() => innerWidth >= 840),
    [modal, setModal] = useState(""),
    [authMode, setAuthMode] = useState<"Masuk" | "Daftar">("Masuk"),
    [search, setSearch] = useState(""),
    [model, setModel] = useState("vivace"),
    [drafts, setDrafts] = useState<Record<string, string>>({}),
    [sel, setSel] = useState<Record<string, string>>({}),
    [error, setError] = useState(""),
    [pending, setPending] = useState(false),
    [optimistic, setOptimistic] = useState<Optimistic | null>(null),
    [showBottom, setShowBottom] = useState(false),
    [action, setAction] = useState<ChatAction | null>(null),
    [actionPending, setActionPending] = useState(false),
    [actionError, setActionError] = useState(""),
    [stream] = useState(() => createStore<ResponseState>(() => blankResponse)),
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
  const status = useQuery({ ...statusQuery, enabled: publicAuth });
  const account = useQuery(accountQuery(email, token));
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
    path = branch(records, leaf),
    active = optimistic?.target === cid ? optimistic : null,
    displayedPath = active ? branch(records, active.parent) : path;
  const draft = drafts[cid] || "",
    attached = files[cid] || [],
    publicModels = status.data?.models || choices,
    accountData = account.data,
    models =
      accountData?.version === "current"
        ? accountData.models
        : accountData?.version === "legacy"
          ? publicModels.map((model) => ({
              ...model,
              selectable:
                model.selectable &&
                accountData.entitledModels.includes(model.id),
            }))
          : publicModels;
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
    follow.current = true;
    setShowBottom(false);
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
    if (location.pathname !== "/auth/callback" || !authReady) return;
    if (!token || new URLSearchParams(location.search).has("error"))
      setError("Masuk dengan Google dibatalkan atau gagal. Silakan coba lagi.");
    nav("/", { replace: true });
  }, [location.pathname, location.search, authReady, token, nav]);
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
  }, [leaf, active]);
  const chatKey = (target: string) => ["chat", email, target];
  async function ensure() {
    if (cid) return cid;
    const chat = await api<Summary>("/api/conversations", "POST", {});
    cache.setQueryData<Chat>(chatKey(chat.id), {
      title: chat.title,
      instructions: "",
      messages: [],
      versions: [],
    });
    setOptimistic((current) =>
      current ? { ...current, target: chat.id } : current,
    );
    nav("/c/" + chat.id);
    setDrafts((d) => ({ ...d, [chat.id]: d[""] || "", "": "" }));
    void cache.invalidateQueries({ queryKey: ["history"] });
    return chat.id;
  }

  async function reconcileCancelled(target: string, id: string, attempt = 0) {
    if (store.getState().email !== email) return;
    try {
      const remote = await api<Chat>("/api/conversations/" + target);
      const saved = remote.messages.find((message) => message.id === id);
      if (saved && saved.state !== "streaming") {
        if (store.getState().email === email)
          cache.setQueryData(chatKey(target), remote);
        return;
      }
    } catch {
      // Retain the locally streamed partial answer while retrying the checkpoint.
    }
    if (attempt < 5)
      setTimeout(() => void reconcileCancelled(target, id, attempt + 1), 1000);
  }

  async function generate(regen?: Message) {
    if (busy.current || upload !== null || (!regen && !draft.trim())) return;
    if (!token) {
      setModal("Akun");
      return;
    }
    const chosenModel = models.find((item) => item.id === model);
    if (!online || !chosenModel?.selectable) {
      setError("Model belum tersedia untuk akun Anda.");
      return;
    }

    const parent = regen ? regen.parent : editParent ? editParent.id : leaf;
    const userText = draft.trim();
    const controller = new AbortController();
    abort.current = controller;
    busy.current = true;
    follow.current = true;
    setShowBottom(false);
    setPending(true);
    setOptimistic({ target: cid, parent, text: userText, regenerate: !!regen });
    if (!regen) setDraft("");
    setError("");
    stream.setState(blankResponse, true);
    area.current?.focus({ preventScroll: true });

    let target = cid,
      frame = 0,
      aid = "",
      userId = "",
      terminal = "";
    const response = { ...blankResponse };
    const publish = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        stream.setState({ ...response });
        if (follow.current) bottom.current?.scrollIntoView({ block: "end" });
        frame = 0;
      });
    };
    try {
      target = await ensure();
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
            thinking: thinking && chosenModel.thinking,
            text: regen ? "" : userText,
            attachments: regen ? [] : attached.map((file) => file.id),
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
      const reader = r.body
        .pipeThrough(new TextDecoderStream())
        .pipeThrough(new EventSourceParserStream())
        .getReader();
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          const data = JSON.parse(value.data);
          switch (value.event) {
            case "start":
              aid = data.id;
              userId = data.user;
              if (!regen) {
                setFiles((old) => ({ ...old, [target]: [] }));
                attached.forEach((file) => {
                  if (file.url) {
                    URL.revokeObjectURL(file.url);
                    urls.current.delete(file.url);
                  }
                });
                setEditParent(null);
              }
              break;
            case "delta":
              response.text += data;
              publish();
              break;
            case "reasoning":
              response.started ||= Date.now() - data.elapsed;
              response.reasoning += data.text;
              publish();
              break;
            case "reasoning-done":
              response.duration = data.duration;
              publish();
              break;
            case "done":
            case "cancelled":
            case "failed":
            case "truncated":
              terminal = value.event;
              if (data.message) setError(data.message);
              break;
          }
          if (terminal) break;
        }
        if (!terminal) throw Error("Koneksi streaming terputus.");
      } finally {
        await reader.cancel().catch(() => {});
        reader.releaseLock();
      }
    } catch (e) {
      if (!controller.signal.aborted) report(e);
    } finally {
      cancelAnimationFrame(frame);
      if (!aid && !regen && store.getState().email === email) {
        setDrafts((old) => (old[target] ? old : { ...old, [target]: draft }));
      }
      if (aid) {
        const state =
          terminal === "done"
            ? "complete"
            : terminal || (controller.signal.aborted ? "cancelled" : "failed");
        cache.setQueryData<Chat>(chatKey(target), (previous) => {
          if (!previous) return previous;
          const messages = previous.messages.filter(
            (message) => message.id !== aid && (regen || message.id !== userId),
          );
          if (!regen && userId)
            messages.push({
              id: userId,
              parent,
              role: "user",
              content: userText,
              state: "complete",
            });
          messages.push({
            id: aid,
            parent: userId || parent,
            role: "assistant",
            content: response.text,
            state,
            reasoning_summary: response.reasoning,
            reasoning_ms:
              response.duration ??
              (response.started ? Date.now() - response.started : null),
          });
          return { ...previous, messages };
        });
        setSel((old) => ({ ...old, [target]: aid }));
      }
      setOptimistic(null);
      busy.current = false;
      setPending(false);
      abort.current = null;
      if (aid && !terminal) void reconcileCancelled(target, aid);
      else if (target)
        void cache.invalidateQueries({ queryKey: chatKey(target) });
      void cache.invalidateQueries({ queryKey: ["history"] });
      void cache.invalidateQueries({ queryKey: ["account", email] });
      if (aid && !regen) {
        // Title generation runs independently and can finish after the answer.
        setTimeout(() => {
          if (store.getState().email !== email || busy.current) return;
          void cache.invalidateQueries({ queryKey: ["history"] });
          void cache.invalidateQueries({ queryKey: chatKey(target) });
        }, 8500);
      }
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
      const target = await ensure();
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
  function openAction(kind: ChatAction["kind"], id: string, value = "") {
    setActionError("");
    setAction({ kind, id, value });
  }
  async function changeChat(e?: FormEvent) {
    e?.preventDefault();
    if (!action || actionPending) return;
    setActionPending(true);
    setActionError("");
    try {
      const deleting = action.kind === "delete";
      const updated = action.value.trim();
      if (action.kind === "rename" && !updated) return;
      await api(
        "/api/conversations/" + action.id,
        deleting ? "DELETE" : "PATCH",
        action.kind === "rename"
          ? { title: updated }
          : action.kind === "instructions"
            ? { instructions: action.value }
            : undefined,
      );
      if (deleting) {
        cache.removeQueries({ queryKey: chatKey(action.id) });
        if (cid === action.id) open("");
      } else {
        cache.setQueryData<Chat>(
          chatKey(action.id),
          (previous) =>
            previous && {
              ...previous,
              ...(action.kind === "rename"
                ? { title: updated }
                : { instructions: action.value }),
            },
        );
      }
      cache.setQueriesData<InfiniteData<Summary[]>>(
        { queryKey: ["history", email] },
        (previous) =>
          previous && {
            ...previous,
            pages: previous.pages.map((page) =>
              deleting
                ? page.filter((item) => item.id !== action.id)
                : page.map((item) =>
                    item.id === action.id && action.kind === "rename"
                      ? { ...item, title: updated }
                      : item,
                  ),
            ),
          },
      );
      setAction(null);
      setModal("");
      void cache.invalidateQueries({ queryKey: ["history"] });
    } catch (e) {
      setActionError(
        e instanceof Error ? e.message : "Perubahan gagal disimpan.",
      );
    } finally {
      setActionPending(false);
    }
  }
  function openSection(value: string) {
    if (value === "Admin" && account.data?.admin) {
      setModal("");
      nav("/admin");
    } else setModal(value);
  }
  function openAuth(mode: "Masuk" | "Daftar") {
    setAuthMode(mode);
    setModal("Akun");
  }
  const hits = history.data?.pages.flat() || [];
  if (location.pathname === "/admin")
    return (
      <main className="admin-route">
        <header>
          <div className="brand">
            <img src="/icon.svg" alt="" />
            <strong>Administrasi SouGPT</strong>
          </div>
          <button onClick={() => nav("/")}>Kembali ke SouGPT</button>
        </header>
        {!authReady || (token && account.isPending) ? (
          <Skeleton label="Memeriksa akses" />
        ) : account.error ? (
          <DashboardError
            message={account.error.message}
            retry={() => void account.refetch()}
            busy={account.isFetching}
          />
        ) : account.data?.admin ? (
          <DashboardBoundary
            key={email}
            message="Dashboard administrasi tidak dapat ditampilkan."
          >
            <Suspense fallback={<Skeleton label="Memuat dashboard" />}>
              <Admin role={account.data.role} />
            </Suspense>
          </DashboardBoundary>
        ) : (
          <Feedback error>Akses administrator diperlukan.</Feedback>
        )}
      </main>
    );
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
                <div
                  className={"history-row " + (cid === h.id ? "active" : "")}
                >
                  <button
                    className="history-title"
                    aria-current={cid === h.id ? "page" : undefined}
                    onClick={() => open(h.id)}
                    title={h.title}
                  >
                    {h.title}
                  </button>
                  <Popover
                    label={"Opsi untuk " + h.title}
                    trigger={<Ellipsis size={17} />}
                  >
                    {(close) => (
                      <>
                        <button
                          role="menuitem"
                          disabled={pending}
                          onClick={() => {
                            close();
                            openAction("rename", h.id, h.title);
                          }}
                        >
                          <Pencil size={16} />
                          Ubah nama
                        </button>
                        <button
                          role="menuitem"
                          className="text-danger"
                          disabled={pending}
                          onClick={() => {
                            close();
                            openAction("delete", h.id);
                          }}
                        >
                          <Trash2 size={16} />
                          Hapus
                        </button>
                      </>
                    )}
                  </Popover>
                </div>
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
        {account.data?.admin && (
          <button onClick={() => openSection("Admin")}>
            <Shield />
            Administrasi
          </button>
        )}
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
          className={
            "conversation " + (!records.length && !active ? "empty" : "")
          }
          onScroll={(e) => {
            const el = e.currentTarget;
            follow.current =
              el.scrollHeight - el.scrollTop - el.clientHeight < 120;
            setShowBottom(!follow.current);
          }}
        >
          {!records.length && !active && !chat.isFetching && (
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
          {chat.isFetching && !chat.data && !active && (
            <Skeleton label="Memuat percakapan" />
          )}
          {chat.error && <p role="alert">{chat.error.message}</p>}
          {displayedPath.length > limit && (
            <button onClick={() => setLimit(limit + 60)}>
              Tampilkan pesan sebelumnya
            </button>
          )}
          {displayedPath.slice(-limit).map((m) => {
            const siblings = records.filter((r) => r.parent === m.parent);
            const idx = siblings.findIndex((r) => r.id === m.id);
            const text = m.content;
            return (
              <article className={"chat-turn " + m.role} key={m.id}>
                {m.role === "assistant" &&
                  (m.reasoning_summary ? (
                    <Reasoning
                      reasoning={m.reasoning_summary}
                      started={0}
                      duration={m.reasoning_ms ?? 0}
                    />
                  ) : (
                    <img
                      className="response-logo"
                      src="/icon.svg"
                      alt="SouGPT"
                    />
                  ))}
                <div className={"message " + m.role}>
                  {m.role === "user" ? text : <Answer text={text} />}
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
                  {m.state !== "complete" && (
                    <small>
                      {
                        (
                          {
                            cancelled: "Dihentikan",
                            truncated: "Batas keluaran tercapai",
                            failed: "Terputus",
                            streaming: "Sedang menjawab",
                          } as Record<string, string>
                        )[m.state]
                      }
                    </small>
                  )}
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
          {active && (
            <>
              {!active.regenerate && (
                <article className="chat-turn user optimistic-turn">
                  <div className="message user">{active.text}</div>
                </article>
              )}
              <LiveAnswer stream={stream} />
            </>
          )}
          <div ref={bottom} />
        </div>
        <div className="dock">
          {showBottom && (
            <button
              className="scroll-bottom"
              title="Ke pesan terbaru"
              aria-label="Ke pesan terbaru"
              onClick={() => {
                follow.current = true;
                bottom.current?.scrollIntoView({ block: "end" });
                setShowBottom(false);
              }}
            >
              <ArrowDown size={17} />
            </button>
          )}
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
                <Popover
                  label={
                    "Pilih model · " +
                    (models.find((item) => item.id === model)?.label ?? "")
                  }
                  placement="above"
                  trigger={
                    <>
                      <i />
                      {models.find((item) => item.id === model)?.label}
                      <ChevronDown size={13} />
                    </>
                  }
                >
                  {(close) => (
                    <>
                      {models.map((item) => (
                        <button
                          key={item.id}
                          role="menuitemradio"
                          aria-checked={item.id === model}
                          disabled={!item.selectable}
                          onClick={() => {
                            setModel(item.id);
                            close();
                          }}
                        >
                          <span>
                            <strong>{item.label}</strong>
                            <small>
                              {item.available ? "Available" : "Unavailable"}
                            </small>
                            {item.description && (
                              <small>{item.description}</small>
                            )}
                          </span>
                          {item.id === model && <Check size={17} />}
                        </button>
                      ))}
                      <button
                        role="menuitem"
                        onClick={() => {
                          close();
                          setModal("Informasi model");
                        }}
                      >
                        Informasi model
                      </button>
                    </>
                  )}
                </Popover>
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
            Periksa kembali informasi penting dari AI.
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
        <Dialog
          title={modal}
          close={() => setModal("")}
          className={
            modal === "Pengaturan" || (modal === "Akun" && token)
              ? "settings-modal"
              : modal === "Penggunaan" && token
                ? "usage-modal"
                : ""
          }
        >
          <Suspense fallback="Memuat…">
            {modal === "Informasi model" ? (
              models.map((item) => (
                <section className="model-info" key={item.id}>
                  <strong>{item.label}</strong>
                  <small>{item.available ? "Available" : "Unavailable"}</small>
                  {item.description && <p>{item.description}</p>}
                </section>
              ))
            ) : modal === "Percakapan" ? (
              <div className="form-stack">
                <div className="button-row">
                  <button
                    disabled={pending}
                    onClick={() => openAction("rename", cid, chat.data?.title)}
                  >
                    <Pencil />
                    Ubah nama
                  </button>
                  <button
                    disabled={pending}
                    onClick={() =>
                      openAction("instructions", cid, chat.data?.instructions)
                    }
                  >
                    <Settings />
                    Instruksi percakapan
                  </button>
                  <button
                    className="danger"
                    disabled={pending}
                    onClick={() => openAction("delete", cid)}
                  >
                    <Trash2 />
                    Hapus
                  </button>
                </div>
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
              <DashboardBoundary
                key={modal + authMode + email}
                message="Panel akun tidak dapat ditampilkan."
              >
                <Account
                  publicModels={publicModels}
                  initialMode={authMode}
                  section={modal}
                  theme={theme}
                  setTheme={setTheme}
                  open={openSection}
                  configured={publicAuth && !!status.data?.accountConfigured}
                  checkout={!!status.data?.checkout}
                />
              </DashboardBoundary>
            )}
          </Suspense>
        </Dialog>
      )}
      {action?.kind === "delete" && (
        <Confirm
          title="Hapus percakapan?"
          close={() => setAction(null)}
          label="Hapus"
          busy={actionPending}
          action={() => void changeChat()}
        >
          <p>Percakapan, cabang, dan Artifact di dalamnya akan dihapus.</p>
          <Feedback error>{actionError}</Feedback>
        </Confirm>
      )}
      {action && action.kind !== "delete" && (
        <Dialog
          title={
            action.kind === "rename"
              ? "Ubah nama percakapan"
              : "Instruksi percakapan"
          }
          close={() => setAction(null)}
          dismissible={!actionPending}
        >
          <form className="form-stack" onSubmit={(e) => void changeChat(e)}>
            <label>
              {action.kind === "rename" ? "Nama percakapan" : "Instruksi"}
              {action.kind === "rename" ? (
                <input
                  value={action.value}
                  maxLength={100}
                  required
                  onChange={(e) =>
                    setAction({ ...action, value: e.target.value })
                  }
                />
              ) : (
                <textarea
                  rows={6}
                  value={action.value}
                  maxLength={8000}
                  onChange={(e) =>
                    setAction({ ...action, value: e.target.value })
                  }
                />
              )}
            </label>
            <Feedback error>{actionError}</Feedback>
            <div className="button-row">
              <button
                type="button"
                disabled={actionPending}
                onClick={() => setAction(null)}
              >
                Batal
              </button>
              <button
                className="primary"
                disabled={
                  actionPending ||
                  (action.kind === "rename" && !action.value.trim())
                }
              >
                Simpan
              </button>
            </div>
          </form>
        </Dialog>
      )}
    </div>
  );
}
