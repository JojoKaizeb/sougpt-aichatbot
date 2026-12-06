import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, test } from "@playwright/test";

function gate() {
  let release!: () => void;
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { promise, resolve: release };
}

test("shows optimistic text and renders a network SSE delta before the reply finishes", async ({
  page,
}) => {
  test.skip(
    !process.env.SOUGPT_AUTH_FIXTURE,
    "Requires the fixture Supabase build",
  );
  const conversation = "7355897a-1d2f-406b-9a3c-b038a46a1381";
  const user = "5a60ce1e-3151-467c-90a8-78c8308612ef";
  const assistant = "076c4409-1450-4773-8e64-e3f42366ba24";
  const prompt = "Hello";
  const first = "The first paragraph.";
  const last = " Here is the rest.";
  const canStart = gate();
  const canFinish = gate();
  const server = createServer(async (req, res) => {
    res.setHeader("Access-Control-Allow-Origin", "http://localhost:5173");
    res.setHeader(
      "Access-Control-Allow-Headers",
      "authorization, content-type",
    );
    res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
    if (req.method === "OPTIONS") {
      res.writeHead(204).end();
      return;
    }
    req.resume();
    await canStart.promise;
    res.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-store",
    });
    const send = (event: string, payload: unknown) =>
      res.write(
        "event: " + event + "\ndata: " + JSON.stringify(payload) + "\n\n",
      );
    send("start", { id: assistant, user });
    send("reasoning", { text: "A visible summary.", elapsed: 1000 });
    send("reasoning-done", { duration: 1100 });
    send("delta", first);
    await canFinish.promise;
    send("delta", last);
    send("done", {});
    res.end();
  });
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
  const model = {
    id: "vivace",
    label: "Vivace",
    thinking: true,
    description: "",
    available: true,
    selectable: true,
  };
  let done = false;
  await page.addInitScript((streamUrl) => {
    localStorage.setItem(
      "sb-fixture-auth-token",
      JSON.stringify({
        access_token: "fixture-token",
        refresh_token: "fixture-refresh",
        expires_at: Math.floor(Date.now() / 1000) + 3600,
        user: { id: "fixture", email: "tester@example.test" },
      }),
    );
    const realFetch = window.fetch.bind(window);
    window.fetch = (input, init) =>
      realFetch(
        typeof input === "string" && input.endsWith("/generate")
          ? streamUrl
          : input,
        init,
      );
  }, address);
  await page.route("https://fixture.supabase.co/**", async (route) => {
    const pathname = new URL(route.request().url()).pathname;
    const headers = {
      "access-control-allow-origin": "*",
      "access-control-allow-headers": "*",
    };
    if (route.request().method() === "OPTIONS")
      return route.fulfill({ status: 204, headers });
    if (pathname.endsWith("/status"))
      return route.fulfill({
        headers,
        json: { models: [model], accountConfigured: true },
      });
    if (pathname.endsWith("/account"))
      return route.fulfill({
        headers,
        json: { models: [model], admin: false },
      });
    if (pathname.endsWith("/conversations"))
      return route.fulfill({
        status: 201,
        headers,
        json: { id: conversation, title: "Percakapan baru" },
      });
    if (pathname.endsWith("/conversations/" + conversation))
      return route.fulfill({
        headers,
        json: {
          title: "Percakapan baru",
          instructions: "",
          versions: [],
          messages: done
            ? [
                {
                  id: user,
                  parent: null,
                  role: "user",
                  content: prompt,
                  state: "complete",
                },
                {
                  id: assistant,
                  parent: user,
                  role: "assistant",
                  content: first + last,
                  state: "complete",
                  reasoning_summary: "A visible summary.",
                  reasoning_ms: 1100,
                },
              ]
            : [],
        },
      });
    return route.fulfill({ headers, json: [] });
  });
  try {
    await page.goto("/");
    await expect(
      page.getByRole("button", { name: "tester@example.test" }),
    ).toBeVisible();
    const composer = page.getByRole("textbox", { name: "Pesan" });
    await composer.fill(prompt);
    await page.getByRole("button", { name: "Kirim" }).click();
    await expect(
      page.locator(".chat-turn.user .message").filter({ hasText: /^Hello$/ }),
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Apa yang ingin Anda buat?" }),
    ).toHaveCount(0);
    await expect(page).toHaveURL("/c/" + conversation);
    canStart.resolve();
    await expect(page.getByText(first, { exact: true })).toBeVisible();
    await expect(page.getByText(/Here is the rest/)).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Hentikan" })).toBeVisible();
    await expect(composer).toBeFocused();
    done = true;
    canFinish.resolve();
    await expect(page.getByText(first + last, { exact: true })).toBeVisible();
    await expect(
      page.locator(".chat-turn.user .message").filter({ hasText: /^Hello$/ }),
    ).toHaveCount(1);
    await page.getByText("Berpikir selama 1 dtk").click();
    await expect(page.getByText("A visible summary.")).toBeVisible();
  } finally {
    canStart.resolve();
    canFinish.resolve();
    server.closeAllConnections();
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
    });
  }
});
