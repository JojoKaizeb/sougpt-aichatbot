import { afterAll, beforeAll, expect, test, vi } from "vitest";
import EmbeddedPostgres from "embedded-postgres";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import postgres from "postgres";
import type { app as App } from "../../apps/api/src/app";
const alice: string = crypto.randomUUID(),
  bob: string = crypto.randomUUID();
const fixture = vi.hoisted(() => ({ mode: "text", removed: 0 }));
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    auth: {
      getUser: async (id: string) => ({
        data: { user: [alice, bob].includes(id) ? { id } : null },
        error: null,
      }),
    },
    storage: {
      from: () => ({
        upload: async () => ({}),
        remove: async () => {
          fixture.removed++;
          return {};
        },
      }),
    },
  }),
}));
vi.mock("../../packages/ai/provider", () => ({
  complete: async function* (
    model: string,
    context: unknown,
    signal: AbortSignal,
  ) {
    yield { type: "text", text: "Sample response" };
    if (fixture.mode === "wait") {
      if (!signal.aborted)
        await new Promise<void>((resolve) =>
          signal.addEventListener("abort", () => resolve(), { once: true }),
        );
      throw Error("aborted");
    }
    if (fixture.mode === "artifact")
      yield {
        type: "text",
        text:
          "\n" +
          String.fromCharCode(96).repeat(3) +
          "sougpt-artifact\n" +
          JSON.stringify({
            title: "Demo",
            type: "html",
            entrypoint: "index.html",
            files: { "index.html": "<b>one</b>" },
          }) +
          "\n" +
          String.fromCharCode(96).repeat(3),
      };
    yield { type: "usage", input: 9, output: 5 };
  },
}));
let pg: EmbeddedPostgres,
  db: ReturnType<typeof postgres>,
  app: typeof App,
  cid: string,
  first: string,
  user: string;
const req = (
  path: string,
  method = "GET",
  body?: unknown,
  owner: string = alice,
  signal?: AbortSignal,
) =>
  app.request("/api" + path, {
    method,
    headers: {
      Authorization: "Bearer " + owner,
      "Content-Type": "application/json",
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal,
  });
const generate = (fields: Record<string, unknown> = {}, signal?: AbortSignal) =>
  req(
    "/conversations/" + cid + "/generate",
    "POST",
    {
      requestId: crypto.randomUUID(),
      model: "vivace",
      parent: null,
      text: "Hi",
      ...fields,
    },
    alice,
    signal,
  );
beforeAll(async () => {
  const port = 22300 + Math.floor(Math.random() * 8000),
    dir = await mkdtemp(join(tmpdir(), "sougpt-db-"));
  pg = new EmbeddedPostgres({
    databaseDir: dir,
    user: "postgres",
    password: "local-test",
    port,
    persistent: false,
    autoRehydrateSymlinks: true,
    onLog: () => {},
    onError: () => {},
  });
  await pg.initialise();
  await pg.start();
  const url = "postgres://postgres:local-test@127.0.0.1:" + port + "/postgres";
  Object.assign(process.env, {
    DATABASE_URL: url,
    SUPABASE_URL: "http://localhost:54321",
    SUPABASE_SERVICE_ROLE_KEY: "test-only",
    BANGUNWEB_API_KEY: "test-only",
    BANGUNWEB_MODEL: "fixture",
  });
  db = postgres(url, {
    connection: { search_path: "sougpt,public" },
    onnotice: () => {},
  });
  await db.unsafe(
    "create schema auth;create schema storage;create table auth.users(id uuid primary key);create table storage.buckets(id text primary key,name text,public boolean);create role anon;create role authenticated",
  );
  await db.begin(async (tx) => {
    await tx.unsafe(
      await readFile("packages/database/001_workspace.sql", "utf8"),
    );
  });
  await db`insert into auth.users values(${alice}),(${bob})`;
  await db`update plans set monthly_requests=100,monthly_tokens=100000,max_file_bytes=4096,artifacts=true where id='free'`;
  app = (await import("../../apps/api/src/app")).app;
}, 60000);
afterAll(async () => {
  if (db) {
    const { sql } = await import("../../packages/database/db");
    await sql.end();
    await db.end();
  }
  if (pg) await pg.stop();
});
test("auth, chat creation, ownership and admin authorization", async () => {
  expect((await app.request("/api/account")).status).toBe(401);
  expect((await req("/account", "GET", undefined, "invalid")).status).toBe(401);
  const r = await req("/conversations", "POST", { title: "Test" });
  expect(r.status).toBe(201);
  cid = (await r.json()).id;
  expect(
    (await req("/conversations/" + cid, "GET", undefined, bob)).status,
  ).toBe(404);
  expect((await req("/admin")).status).toBe(403);
});
test("disabled models and plan access fail before recording usage", async () => {
  expect((await generate({ model: "moderato" })).status).toBe(503);
  await db`update plans set models='{}' where id='free'`;
  expect((await generate()).status).toBe(403);
  await db`update plans set models='{vivace}' where id='free'`;
  expect((await db`select * from usage_events`).length).toBe(0);
});
test("SSE persists response, versions artifacts and preserves branches", async () => {
  fixture.mode = "artifact";
  const r = await generate();
  expect(r.status).toBe(200);
  const stream = await r.text();
  expect(stream).toContain("event: done");
  expect(stream).toContain("event: artifact");
  let chat = await (await req("/conversations/" + cid)).json();
  const v = chat.versions[0];
  first = v.message;
  user = chat.messages.find((m: { role: string }) => m.role === "user").id;
  const save = () =>
    req("/conversations/" + cid + "/artifact/" + v.artifact, "POST", {
      source: { ...v.source, title: "Edited" },
      baseVersion: 1,
    });
  expect((await save()).status).toBe(200);
  expect((await save()).status).toBe(409);
  fixture.mode = "text";
  await (await generate({ parent: user, regenerate: true, text: "" })).text();
  await (await generate({ parent: null, text: "Edited prompt" })).text();
  chat = await (await req("/conversations/" + cid)).json();
  expect(
    chat.messages.filter((m: { parent: string }) => m.parent === user),
  ).toHaveLength(2);
  expect(chat.versions).toHaveLength(2);
  expect(chat.messages.find((m: { id: string }) => m.id === first).state).toBe(
    "complete",
  );
});
test("attachments remain private and removable", async () => {
  const form = new FormData();
  form.append("file", new File(["example"], "demo.txt"));
  const res = await app.request("/api/conversations/" + cid + "/files", {
    method: "POST",
    headers: { Authorization: "Bearer " + alice },
    body: form,
  });
  expect(res.status).toBe(200);
  const { id } = await res.json();
  expect((await req("/files/" + id, "DELETE", undefined, bob)).status).toBe(
    404,
  );
  expect((await req("/files/" + id, "DELETE")).status).toBe(200);
  expect(fixture.removed).toBe(1);
});
test("cancellation saves partial response", async () => {
  fixture.mode = "wait";
  const ctl = new AbortController(),
    r = await generate({}, ctl.signal),
    reader = r.body!.getReader();
  let s = "";
  while (!s.includes("Sample response")) {
    s += new TextDecoder().decode((await reader.read()).value);
  }
  ctl.abort();
  while (!(await reader.read()).done) {
    /* drain until persistence completes */
  }
  fixture.mode = "text";
  expect(
    (await db`select content from messages where state='cancelled'`)[0].content,
  ).toBe("Sample response");
});
test("concurrent requests respect the last quota slot", async () => {
  const [count] = await db`select count(*)::int as n from usage_events`;
  await db`update plans set monthly_requests=${count.n + 1} where id='free'`;
  const pair = await Promise.all([generate(), generate()]);
  await Promise.all(pair.map((r) => r.text()));
  expect(pair.map((r) => r.status).sort()).toEqual([200, 429]);
});
