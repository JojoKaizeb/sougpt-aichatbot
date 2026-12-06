import { expect, test, type Page } from "@playwright/test";
import type { Source } from "../../packages/contracts";
import { unzipSync, strFromU8 } from "fflate";
import { readFile } from "node:fs/promises";

const cid = "7355897a-1d2f-406b-9a3c-b038a46a1381";
const aid = "5a60ce1e-3151-467c-90a8-78c8308612ef";
const mid = "076c4409-1450-4773-8e64-e3f42366ba24";
const html: Source = {
  title: "Sample artifact",
  type: "html",
  entrypoint: "index.html",
  files: {
    "index.html": `<!doctype html><link rel="stylesheet" href="./style.css">
    <button id="action">Count 0</button><output id="isolation"></output>
    <img alt="local" src="./logo.svg"><script src="./counter.js"></script>
    <script type="module" src="./main.js"></script>`,
    "style.css": "button{color:rgb(12, 34, 56)}",
    "counter.js":
      'let count=0; document.querySelector("#action").onclick = event => event.currentTarget.textContent = "Count " + ++count;',
    "main.js":
      'import { label } from "./label.js"; document.body.dataset.module = label;',
    "label.js": 'export const label = "module works";',
    "logo.svg":
      '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10" fill="red"/></svg>',
  },
};

async function openArtifact(page: Page, source: Source) {
  test.skip(
    !process.env.SOUGPT_AUTH_FIXTURE,
    "Requires the fixture Supabase build",
  );
  const versions = [
    {
      artifact: aid,
      message: mid,
      source,
      version: 1,
      created_at: "2026-01-01",
    },
  ];
  await page.addInitScript(() => {
    if (window.top !== window) return;
    localStorage.setItem("app-private-sentinel", "app value");
    localStorage.setItem(
      "sb-fixture-auth-token",
      JSON.stringify({
        access_token: "fixture-token",
        refresh_token: "fixture-refresh",
        expires_at: Math.floor(Date.now() / 1000) + 3600,
        user: { id: "fixture", email: "fixture@example.test" },
      }),
    );
  });
  await page.route("https://fixture.supabase.co/**", (route) => {
    const path = new URL(route.request().url()).pathname;
    const headers = {
      "access-control-allow-origin": "*",
      "access-control-allow-headers": "*",
      "access-control-allow-methods": "GET, POST, OPTIONS",
    };
    if (route.request().method() === "OPTIONS")
      return route.fulfill({ status: 204, headers });
    if (path.endsWith("/status"))
      return route.fulfill({
        headers,
        json: { accountConfigured: true, models: [] },
      });
    if (path.endsWith("/artifact/" + aid)) {
      const revision = route.request().postDataJSON();
      expect(revision.baseVersion).toBe(versions.at(-1)?.version);
      versions.push({
        ...versions[0],
        source: revision.source,
        version: versions.length + 1,
      });
      return route.fulfill({ headers, json: { ok: true } });
    }
    if (path.endsWith("/conversations/" + cid))
      return route.fulfill({
        headers,
        json: {
          title: "Test",
          instructions: "",
          versions,
          messages: [
            {
              id: mid,
              parent: null,
              role: "assistant",
              content: "Example",
              state: "complete",
            },
          ],
        },
      });
    return route.fulfill({ headers, json: [] });
  });
  await page.goto("/c/" + cid);
  await page.getByRole("button", { name: source.title }).click();
  return page
    .frameLocator('iframe[title="Preview Artifact"]')
    .frameLocator('iframe[title="Isolated Artifact"]');
}

test("local HTML, CSS, classic scripts and modules work with edits, versions and ZIP download", async ({
  page,
}) => {
  const preview = await openArtifact(page, html);
  const button = preview.getByRole("button", { name: "Count 0" });
  await expect(button).toHaveCSS("color", "rgb(12, 34, 56)");
  await expect(preview.locator("body")).toHaveAttribute(
    "data-module",
    "module works",
  );
  await expect
    .poll(() =>
      preview
        .getByAltText("local")
        .evaluate((img) => (img as HTMLImageElement).naturalWidth),
    )
    .toBe(10);
  await button.click();
  await expect(preview.getByRole("button", { name: "Count 1" })).toBeVisible();

  await page.getByRole("button", { name: "Kode", exact: true }).click();
  const content = page.locator(".cm-content");
  await content.fill("<h1>Version two</h1>");
  await page.getByRole("button", { name: "Simpan sebagai versi baru" }).click();
  await expect(page.getByText("Versi tersimpan.")).toBeVisible();
  await page.getByRole("button", { name: "Preview", exact: true }).click();
  await expect(
    preview.getByRole("heading", { name: "Version two" }),
  ).toBeVisible();
  await page.getByLabel("Riwayat versi").selectOption("1");
  await expect(button).toBeVisible();

  const downloadPromise = page.waitForEvent("download");
  await page.getByTitle("Unduh sumber ZIP").click();
  const zip = await downloadPromise;
  const files = unzipSync(new Uint8Array(await readFile((await zip.path())!)));
  expect(strFromU8(files["index.html"])).toBe(html.files["index.html"]);
});

test("React TSX compiles local modules and responds to clicks", async ({
  page,
}) => {
  const preview = await openArtifact(page, {
    title: "React artifact",
    type: "react",
    entrypoint: "App.tsx",
    files: {
      "App.tsx": `import React, {useState} from "react"; import {increment} from "./counter"; import "./style.css";
        export default function App(){const [count,setCount]=useState<number>(0);
          return <button onClick={()=>setCount(increment(count))}>Count {count}</button>}`,
      "counter.ts": "export const increment = (value: number) => value + 1;",
      "style.css": "button { color: rgb(21, 43, 65) }",
    },
  });
  await expect(preview.getByRole("button", { name: "Count 0" })).toHaveCSS(
    "color",
    "rgb(21, 43, 65)",
  );
  await preview.getByRole("button", { name: "Count 0" }).click();
  await expect(preview.getByRole("button", { name: "Count 1" })).toBeVisible();
});

test("sandbox blocks parent access, storage, network requests and external navigation", async ({
  page,
}) => {
  const requests: string[] = [];
  await page.route(/(?:artifact-probe\.invalid|\/preview-probe)/, (route) => {
    requests.push(route.request().url());
    return route.abort();
  });
  const preview = await openArtifact(page, {
    title: "Security check",
    type: "html",
    entrypoint: "index.html",
    files: {
      "index.html": `<output id="result"></output><button onclick="location.href='https://artifact-probe.invalid/nav'">Navigate</button>
      <img src="https://artifact-probe.invalid/pixel.png">
      <script>
        const check = read => { try { read(); return false; } catch { return true; } };
        const isolated = [() => top.document.body, () => parent.document.body, () => localStorage.length,
          () => sessionStorage.length, () => document.cookie, () => top.localStorage.getItem("sb-fixture-auth-token")].every(check);
        Promise.all([fetch("/preview-probe"), fetch("https://artifact-probe.invalid/api")].map(p => p.then(() => false, () => true)))
          .then(blocked => document.querySelector("#result").textContent = isolated && blocked.every(Boolean) ? "isolated" : "exposed");
      </script>`,
    },
  });
  await expect(
    page.locator('iframe[title="Preview Artifact"]'),
  ).toHaveAttribute("sandbox", "allow-scripts");
  await expect(preview.locator("#result")).toHaveText("isolated");
  const navigation = preview.getByRole("button", { name: "Navigate" });
  await navigation.click({ noWaitAfter: true });
  await expect
    .poll(() =>
      page.frames().some((frame) => frame.url().startsWith("chrome-error:")),
    )
    .toBe(true);
  expect(requests).toEqual([]);
  await expect(page).toHaveURL(new RegExp("/c/" + cid + "$"));
});

test("Mermaid remains available in the local preview", async ({ page }) => {
  const mermaid = await openArtifact(page, {
    title: "Diagram",
    type: "mermaid",
    entrypoint: "graph.mmd",
    files: { "graph.mmd": "graph TD; A[Start] --> B[Finish]" },
  });
  await expect(mermaid.locator(".mermaid svg")).toBeVisible();
});

test("SVG preview can be stopped and restarted", async ({ page }) => {
  const preview = await openArtifact(page, {
    title: "SVG artifact",
    type: "svg",
    entrypoint: "icon.svg",
    files: {
      "icon.svg":
        '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80"><title>Local icon</title><rect width="80" height="80" fill="blue"/></svg>',
    },
  });
  await expect(preview.locator("svg rect")).toBeVisible();
  await page.getByTitle("Hentikan preview").click();
  await expect(page.getByText("Preview dihentikan.")).toBeVisible();
  await expect(page.locator('iframe[title="Preview Artifact"]')).toHaveCount(0);
  await page.getByTitle("Segarkan").click();
  await expect(preview.locator("svg rect")).toBeVisible();
});
