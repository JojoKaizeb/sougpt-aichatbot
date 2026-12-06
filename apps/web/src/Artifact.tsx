import { useState, useEffect, useRef, lazy, Suspense } from "react";
import { X, RotateCw, Maximize2, Download, Copy, Square } from "lucide-react";
import { api, type Version } from "./data";
import { download } from "../../../packages/utils/download";
const Editor = lazy(() => import("@uiw/react-codemirror"));
const Markdown = lazy(() => import("./Markdown"));
export default function Artifact({
  initial,
  versions,
  cid,
  runtime,
  close,
  refresh,
}: {
  initial: Version;
  versions: Version[];
  cid: string;
  runtime: string;
  close: () => void;
  refresh: () => Promise<unknown>;
}) {
  const list = versions.filter((v) => v.artifact === initial.artifact),
    latest = list.at(-1) || initial;
  const [current, setCurrent] = useState(initial),
    [source, setSource] = useState(initial.source),
    [file, setFile] = useState(initial.source.entrypoint),
    [tab, setTab] = useState("Preview"),
    [full, setFull] = useState(false),
    [width, setWidth] = useState(0),
    [key, reload] = useState(0),
    [running, setRunning] = useState(true),
    [error, setError] = useState(""),
    [baseVersion, setBase] = useState(latest.version);
  const frame = useRef<HTMLIFrameElement>(null),
    panel = useRef<HTMLElement>(null);
  const safe = runtime && new URL(runtime).origin !== location.origin;
  useEffect(() => {
    if (!running || tab !== "Preview" || !safe || source.type === "markdown")
      return;
    let beat = Date.now();
    const receive = (e: MessageEvent) => {
      if (e.origin !== runtime || e.source !== frame.current?.contentWindow)
        return;
      if (e.data?.kind === "ready")
        frame.current?.contentWindow?.postMessage(
          { kind: "render", source },
          runtime,
        );
      if (e.data?.kind === "heartbeat") beat = Date.now();
      if (e.data?.kind === "error" && typeof e.data.detail === "string")
        setError(e.data.detail);
    };
    window.addEventListener("message", receive);
    const timer = setInterval(() => {
      if (!document.hidden && Date.now() - beat > 16000) {
        setRunning(false);
        setError("Preview berhenti merespons.");
      }
      if (document.hidden) beat = Date.now();
    }, 2000);
    return () => {
      clearInterval(timer);
      window.removeEventListener("message", receive);
    };
  }, [runtime, source, key, running, tab, safe]);
  function select(v: Version) {
    setCurrent(v);
    setSource(v.source);
    setFile(v.source.entrypoint);
    setError("");
    reload((k) => k + 1);
  }
  async function save() {
    try {
      await api(
        "/api/conversations/" + cid + "/artifact/" + initial.artifact,
        "POST",
        { source, baseVersion },
      );
      setBase(baseVersion + 1);
      setCurrent((v) => ({ ...v, version: baseVersion + 1, source }));
      await refresh();
      setError("Versi tersimpan.");
    } catch (e) {
      setError(String(e));
    }
  }
  return (
    <section
      className={"artifact " + (full ? "full" : "")}
      ref={panel}
      style={width && !full ? { width } : undefined}
    >
      <div
        className="resize"
        onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
        onPointerMove={(e) => {
          if (e.currentTarget.hasPointerCapture(e.pointerId))
            setWidth(
              Math.max(300, Math.min(innerWidth - 360, innerWidth - e.clientX)),
            );
        }}
      />
      <header>
        <h2>{source.title}</h2>
        <button title="Layar penuh" onClick={() => setFull(!full)}>
          <Maximize2 />
        </button>
        <button title="Tutup Artifact" onClick={close}>
          <X />
        </button>
      </header>
      <nav>
        {["Preview", "Kode"].map((t) => (
          <button
            key={t}
            className={tab === t ? "active" : ""}
            onClick={() => setTab(t)}
          >
            {t}
          </button>
        ))}
        <button
          title="Segarkan"
          onClick={() => {
            setRunning(true);
            setError("");
            reload((k) => k + 1);
          }}
        >
          <RotateCw />
        </button>
        <button title="Hentikan preview" onClick={() => setRunning(false)}>
          <Square />
        </button>
        <button
          title="Salin file"
          onClick={() => navigator.clipboard.writeText(source.files[file])}
        >
          <Copy />
        </button>
        <button
          title="Unduh sumber ZIP"
          onClick={async () => {
            const { zipSync, strToU8 } = await import("fflate");
            download(
              "artifact.zip",
              new Blob([
                new Uint8Array(
                  zipSync(
                    Object.fromEntries(
                      Object.entries(source.files).map(([n, s]) => [
                        n,
                        strToU8(s),
                      ]),
                    ),
                  ),
                ).buffer,
              ]),
            );
          }}
        >
          <Download />
        </button>
      </nav>
      <select
        aria-label="Riwayat versi"
        value={current.version}
        onChange={(e) =>
          select(list.find((v) => v.version === Number(e.target.value))!)
        }
      >
        {list.map((v) => (
          <option key={v.version} value={v.version}>
            Versi {v.version}
          </option>
        ))}
      </select>
      {tab === "Kode" ? (
        <>
          <select value={file} onChange={(e) => setFile(e.target.value)}>
            {Object.keys(source.files).map((k) => (
              <option key={k}>{k}</option>
            ))}
          </select>
          <div className="editor">
            <Suspense fallback="Memuat editor…">
              <Editor
                value={source.files[file]}
                theme="dark"
                onChange={(v) =>
                  setSource((s) => ({ ...s, files: { ...s.files, [file]: v } }))
                }
              />
            </Suspense>
          </div>
        </>
      ) : running ? (
        source.type === "markdown" ? (
          <div className="editor">
            <Suspense>
              <Markdown text={source.files[file]} />
            </Suspense>
          </div>
        ) : safe ? (
          <iframe
            key={key}
            title="Preview Artifact"
            sandbox="allow-scripts allow-same-origin"
            referrerPolicy="no-referrer"
            ref={frame}
            src={runtime}
          />
        ) : (
          <p>Origin preview belum dikonfigurasi.</p>
        )
      ) : (
        <p>Preview dihentikan.</p>
      )}
      {(current.version !== latest.version || source !== current.source) && (
        <button onClick={save}>Simpan sebagai versi baru</button>
      )}
      {error && <p role="status">{error}</p>}
    </section>
  );
}
