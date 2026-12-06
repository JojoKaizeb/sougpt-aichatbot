import type { Source } from "../../../../packages/contracts";

const policy = [
  "default-src 'none'",
  "script-src 'unsafe-inline'",
  "style-src 'unsafe-inline'",
  "img-src data: blob:",
  "font-src data:",
  "media-src data: blob:",
  "connect-src 'none'",
  "frame-src 'none'",
  "worker-src 'none'",
  "object-src 'none'",
  "form-action 'none'",
  "base-uri 'none'",
].join("; ");
const csp =
  '<meta http-equiv="Content-Security-Policy" content="' + policy + '">';
const escapeHtml = (s: string) =>
  s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
const script = (s: string) =>
  "<script>" + s.replace(/<\/script/gi, "<\\/script") + "</script>";
const sandbox = 'sandbox="allow-scripts" referrerpolicy="no-referrer"';

const localName = (path: string) => path.trim().replace(/^\.\//, "");
function file(source: Source, path: string) {
  const name = localName(path);
  if (!Object.hasOwn(source.files, name))
    throw Error("Dependensi lokal tidak ditemukan: " + path);
  return source.files[name];
}

function compile(
  files: Source["files"],
  entries: string[],
  react: boolean,
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  const worker = new Worker(new URL("./compile.ts", import.meta.url), {
    type: "module",
  });
  let cleanup = () => worker.terminate();
  return new Promise<string>((resolve, reject) => {
    const abort = () => reject(signal.reason);
    const timeout = setTimeout(
      () => reject(Error("Kompilasi melebihi batas waktu.")),
      4500,
    );
    signal.addEventListener("abort", abort, { once: true });
    worker.onmessage = ({ data }) =>
      data.error ? reject(Error(data.error)) : resolve(data.code);
    worker.onerror = () => reject(Error("Kompilasi Artifact gagal."));
    cleanup = () => {
      clearTimeout(timeout);
      signal.removeEventListener("abort", abort);
      worker.terminate();
    };
    worker.postMessage({ files, entries, react });
  }).finally(() => cleanup());
}

async function vendor(name: "react.js" | "diagram.js", signal: AbortSignal) {
  const response = await fetch("/artifact-vendor/" + name, { signal });
  if (!response.ok) throw Error("Paket preview gagal dimuat.");
  return response.text();
}

const bootstrap = script(`
  for (const name of ["RTCPeerConnection", "webkitRTCPeerConnection"]) {
    if (name in window) Object.defineProperty(window, name, { value: undefined });
  }
  const notifyPreviewError = detail => parent.postMessage({kind:"error",detail:String(detail).slice(0,400)}, "*");
  addEventListener("error", event => notifyPreviewError(event.message || "Preview gagal."));
  addEventListener("unhandledrejection", event => notifyPreviewError(event.reason));
  setInterval(() => parent.postMessage({kind:"heartbeat"}, "*"), 500);
`);

async function render(source: Source, signal: AbortSignal) {
  const entry = file(source, source.entrypoint);
  if (source.type === "react") {
    const [library, code] = await Promise.all([
      vendor("react.js", signal),
      compile(source.files, [source.entrypoint], true, signal),
    ]);
    return '<div id="root"></div>' + script(library) + script(code);
  }
  if (source.type === "mermaid")
    return (
      '<pre class="mermaid">' +
      escapeHtml(entry) +
      "</pre>" +
      script(await vendor("diagram.js", signal)) +
      script(
        'mermaid.initialize({startOnLoad:false,securityLevel:"strict"});mermaid.run().catch(notifyPreviewError)',
      )
    );
  if (source.type !== "html" && source.type !== "svg")
    return '<pre style="white-space:pre-wrap">' + escapeHtml(entry) + "</pre>";

  // Template content remains inert while local references are rewritten.
  const template = document.createElement("template");
  template.innerHTML = entry;
  const nodes = template.content;
  for (const node of nodes.querySelectorAll(
    "base, meta[http-equiv], iframe, frame, object, embed, link:not([rel~=stylesheet])",
  ))
    node.remove();
  for (const link of nodes.querySelectorAll<HTMLLinkElement>(
    "link[rel~=stylesheet]",
  )) {
    const style = document.createElement("style");
    if (link.media) style.media = link.media;
    style.textContent = file(source, link.getAttribute("href") || "").replace(
      /<\/style/gi,
      "<\\/style",
    );
    link.replaceWith(style);
  }
  for (const image of nodes.querySelectorAll("img[src], image[href]")) {
    const attribute = image.hasAttribute("src") ? "src" : "href";
    const name = localName(image.getAttribute(attribute) || "");
    if (name.endsWith(".svg") && Object.hasOwn(source.files, name))
      image.setAttribute(
        attribute,
        "data:image/svg+xml;charset=utf-8," +
          encodeURIComponent(source.files[name]),
      );
  }
  const files = { ...source.files };
  const modules: string[] = [];
  for (const tag of nodes.querySelectorAll("script")) {
    const path = tag.getAttribute("src");
    const code = path === null ? tag.textContent || "" : file(source, path);
    if (tag.getAttribute("type") === "module") {
      let name =
        path === null ? "inline-" + modules.length + ".mjs" : localName(path);
      if (path === null) {
        while (Object.hasOwn(files, name)) name = "_" + name;
        files[name] = code;
      }
      modules.push(name);
      tag.remove();
    } else if (path !== null) {
      tag.removeAttribute("src");
      tag.textContent = code.replace(/<\/script/gi, "<\\/script");
    }
  }
  return (
    template.innerHTML +
    (modules.length ? script(await compile(files, modules, false, signal)) : "")
  );
}

export async function createPreview(source: Source, signal: AbortSignal) {
  const body = await render(source, signal);
  const inner =
    '<!doctype html><html><head><meta charset="utf-8">' +
    csp +
    '<meta name="referrer" content="no-referrer"></head><body>' +
    bootstrap +
    body;
  // The trusted wrapper's frame-src policy also applies to the preview frame's navigations.
  // Untrusted markup is embedded only as an escaped srcdoc attribute on the child.
  return (
    '<!doctype html><html><head><meta charset="utf-8">' +
    csp +
    "<style>html,body,iframe{border:0;margin:0;width:100%;height:100%;display:block}</style></head><body>" +
    '<iframe id="preview" title="Isolated Artifact" ' +
    sandbox +
    ' srcdoc="' +
    escapeHtml(inner) +
    '"></iframe>' +
    script(`addEventListener("message", event => {
      if (event.origin !== "null" || event.source !== document.getElementById("preview").contentWindow) return;
      if (event.data?.kind === "heartbeat") parent.postMessage({kind:"heartbeat"}, "*");
      if (event.data?.kind === "error" && typeof event.data.detail === "string")
        parent.postMessage({kind:"error",detail:event.data.detail.slice(0,400)}, "*");
    });`)
  );
}
