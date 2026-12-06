import { artifact, type Source } from "../../../packages/contracts";
const origin = new URL(
  import.meta.env.VITE_APP_ORIGIN || "http://localhost:5173",
).origin;
const policy =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'; base-uri 'none'; form-action 'none'; frame-src 'none'; object-src 'none'; worker-src 'none'";
const html = (s: string) =>
  s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const script = (s: string) =>
  "<script>" + s.replace(/<\/script/gi, "<\\/script") + "<\/script>";
const tell = (kind: string, detail = "") =>
  parent.postMessage({ kind, detail: detail.slice(0, 400) }, origin);
async function compile(source: Source): Promise<string> {
  const worker = new Worker(new URL("./compile.ts", import.meta.url), {
    type: "module",
  });
  try {
    return await new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(Error("Compilation timeout")),
        4500,
      );
      worker.onmessage = (e) => {
        clearTimeout(timer);
        if (e.data.error) reject(Error(e.data.error));
        else resolve(e.data.code);
      };
      worker.onerror = () => {
        clearTimeout(timer);
        reject(Error("Compilation failed"));
      };
      worker.postMessage(source);
    });
  } finally {
    worker.terminate();
  }
}
async function render(s: Source) {
  const entry = s.files[s.entrypoint];
  let body = "";
  if (s.type === "react") {
    const js = await compile(s);
    body =
      '<div id="root"></div>' +
      script(await (await fetch("/vendor/react.js")).text()) +
      script(js);
  } else if (s.type === "mermaid") {
    body =
      '<pre class="mermaid">' +
      html(entry) +
      "</pre>" +
      script(await (await fetch("/vendor/diagram.js")).text()) +
      script(
        'mermaid.initialize({startOnLoad:false,securityLevel:"strict"});mermaid.run().catch(e=>parent.postMessage({previewError:String(e)},"*"))',
      );
  } else if (s.type === "html" || s.type === "svg") {
    const template = document.createElement("template");
    template.innerHTML = entry;
    for (const tag of template.content.querySelectorAll(
      "script[src],link[rel=stylesheet]",
    )) {
      const src = (
        tag.getAttribute("src") ||
        tag.getAttribute("href") ||
        ""
      ).replace(/^\.\//, "");
      if (!Object.hasOwn(s.files, src))
        throw Error("External dependency unavailable: " + src);
      const inline = document.createElement(
        tag.tagName === "SCRIPT" ? "script" : "style",
      );
      inline.textContent = s.files[src];
      tag.replaceWith(inline);
    }
    body = template.innerHTML;
  } else body = '<pre style="white-space:pre-wrap">' + html(entry) + "</pre>";
  const iframe = document.createElement("iframe");
  iframe.sandbox.add("allow-scripts");
  iframe.referrerPolicy = "no-referrer";
  iframe.title = "Isolated Artifact";
  iframe.srcdoc =
    '<meta http-equiv="Content-Security-Policy" content="' +
    policy +
    '">' +
    script(
      'addEventListener("error",e=>parent.postMessage({previewError:String(e.message)},"*"));setInterval(()=>parent.postMessage({beat:true},"*"),500)',
    ) +
    body;
  document.body.replaceChildren(iframe);
}
window.addEventListener("message", (e) => {
  if (
    e.source === document.querySelector("iframe")?.contentWindow &&
    e.origin === "null"
  ) {
    if (e.data?.beat === true) tell("heartbeat");
    if (typeof e.data?.previewError === "string")
      tell("error", e.data.previewError);
    return;
  }
  if (e.source !== parent || e.origin !== origin || e.data?.kind !== "render")
    return;
  const parsed = artifact.safeParse(e.data.source);
  if (!parsed.success) {
    tell("error", "Invalid Artifact");
    return;
  }
  void render(parsed.data).catch((err) => tell("error", String(err)));
});
tell("ready");
