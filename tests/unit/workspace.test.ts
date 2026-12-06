import { afterAll, beforeAll, expect, test, vi } from "vitest";
import EmbeddedPostgres from "embedded-postgres";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import postgres from "postgres";
import type { handle } from "../../supabase/functions/sougpt/handler";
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
vi.mock("../../supabase/functions/_shared/provider.ts", () => ({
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
  edge: typeof handle,
  cid: string,
  first: string,
  user: string;
const edgeRequest = (path: string, init?: RequestInit) =>
  edge(new Request("https://project.example/functions/v1/sougpt" + path, init));
const req = (
  path: string,
  method = "GET",
  body?: unknown,
  owner: string = alice,
  signal?: AbortSignal,
) =>
  edgeRequest("/api" + path, {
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
    SUPABASE_DB_URL: url,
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
      await readFile(
        "supabase/migrations/20261206000100_workspace.sql",
        "utf8",
      ),
    );
  });
  await db.unsafe(`grant usage on schema auth to authenticated;
    create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid$$;
    create table storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text);
    alter table storage.objects enable row level security;
    grant usage on schema storage to authenticated;
    grant select on storage.objects to authenticated;
    create policy old_storage_policy on storage.objects for select to authenticated using (true)`);
  await db.unsafe(
    await readFile(
      "supabase/migrations/20261206000200_read_history.sql",
      "utf8",
    ),
  );
  await db`insert into auth.users values(${alice}),(${bob})`;
  await db`update plans set monthly_requests=100,monthly_tokens=100000,max_file_bytes=4096,artifacts=true where id='free'`;
  edge = (await import("../../supabase/functions/sougpt/handler")).handle;
}, 60000);
afterAll(async () => {
  if (db) {
    const { sql } = await import("../../supabase/functions/_shared/db");
    await sql.end();
    await db.end();
  }
  if (pg) await pg.stop();
});
test("auth, chat creation, ownership and admin authorization", async () => {
  expect((await edgeRequest("/api/account")).status).toBe(401);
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
  const res = await edgeRequest("/api/conversations/" + cid + "/files", {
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

test("migrations preserve existing data and enforce direct read and bucket isolation", async () => {
  const baseline = await readFile(
    "supabase/migrations/20261206000100_workspace.sql",
    "utf8",
  );
  const policies = await readFile(
    "supabase/migrations/20261206000200_read_history.sql",
    "utf8",
  );
  await db.unsafe(baseline);
  await db.unsafe(policies);
  expect(
    (await db`select title from conversations where id=${cid}`)[0].title,
  ).toBe("Test");
  expect(
    (await db`select monthly_requests from plans where id='free'`)[0]
      .monthly_requests,
  ).toBeGreaterThan(0);
  await db`insert into storage.objects(bucket_id) values ('sougpt-private'), ('other')`;
  const read = (owner: string) =>
    db.begin(async (tx) => {
      await tx`select set_config('request.jwt.claim.sub', ${owner}, true)`;
      await tx`set local role authenticated`;
      return {
        conversations:
          await tx`select * from public.sougpt_list_conversations(0, 'te')`,
        objects: await tx`select bucket_id from storage.objects`,
      };
    });
  expect((await read(alice)).conversations.map((row) => row.id)).toEqual([cid]);
  expect((await read(bob)).conversations).toEqual([]);
  expect((await read(alice)).objects.map((row) => row.bucket_id)).toEqual([
    "other",
  ]);
  await db`update profiles set suspended=true where id=${alice}`;
  expect((await read(alice)).conversations).toEqual([]);
  await db`update profiles set suspended=false where id=${alice}`;
  await expect(
    db.begin(async (tx) => {
      await tx`set local role anon`;
      await tx`select * from public.sougpt_list_conversations()`;
    }),
  ).rejects.toMatchObject({ code: "42501" });
});

test("edge CORS, maintenance and admin reject unauthorized requests", async () => {
  const origin = "http://localhost:5173";
  const preflight = await edgeRequest("/api/account", {
    method: "OPTIONS",
    headers: {
      Origin: origin,
      "Access-Control-Request-Method": "GET",
      "Access-Control-Request-Headers": "authorization",
    },
  });
  expect(preflight.headers.get("Access-Control-Allow-Origin")).toBe(origin);
  expect(
    (
      await edgeRequest("/status", {
        headers: { Origin: "https://untrusted.example" },
      })
    ).status,
  ).toBe(403);
  expect(
    (await edgeRequest("/maintenance/retention", { method: "POST" })).status,
  ).toBe(401);
  const token = "ab".repeat(32);
  await db`insert into retention_ticket values (1, encode(sha256(convert_to(${token}, 'UTF8')), 'hex'), now() + interval '1 minute')`;
  const maintenance = await edgeRequest("/maintenance/retention", {
    method: "POST",
    headers: { Authorization: "Bearer " + token },
  });
  expect(maintenance.status).toBe(204);
  expect(
    (
      await edgeRequest("/maintenance/retention", {
        method: "POST",
        headers: { Authorization: "Bearer " + token },
      })
    ).status,
  ).toBe(401);
  await db`update profiles set role='admin' where id=${alice}`;
  expect((await req("/admin")).status).toBe(200);
  expect(
    (
      await req("/admin/models/moderato", "PUT", {
        enabled: false,
        model_id: "",
        provider: null,
      })
    ).status,
  ).toBe(200);
  expect(
    (await db`select action from audit_logs where actor=${alice}`)[0].action,
  ).toBe("models.update");
  expect((await req("/admin", "GET", undefined, bob)).status).toBe(403);
});

test("provider deadline returns a terminal failure and keeps partial text", async () => {
  await db`update plans set monthly_requests=100 where id='free'`;
  fixture.mode = "wait";
  const timeout = new AbortController();
  const original = AbortSignal.timeout.bind(AbortSignal);
  const spy = vi
    .spyOn(AbortSignal, "timeout")
    .mockImplementation((delay) =>
      delay === 110_000 ? timeout.signal : original(delay),
    );
  try {
    const response = await generate();
    expect(response.headers.get("Content-Type")).toContain("text/event-stream");
    const reader = response
      .body!.pipeThrough(new TextDecoderStream())
      .getReader();
    let events = "";
    while (!events.includes("Sample response")) {
      const part = await reader.read();
      if (part.done) throw Error("Streaming ended before the first delta");
      events += part.value;
    }
    const assistant = /"id":"([^"]+)"/.exec(events)?.[1];
    timeout.abort();
    for (let part = await reader.read(); !part.done; part = await reader.read())
      events += part.value;
    expect(events).toContain("event: failed");
    expect(events).toContain("Waktu respons habis");
    expect(
      (await db`select state, content from messages where id=${assistant!}`)[0],
    ).toMatchObject({ state: "failed", content: "Sample response" });
  } finally {
    spy.mockRestore();
    fixture.mode = "text";
  }
});

test("serverless PDF extraction preserves text attachments", async () => {
  const text = "BT /F1 12 Tf 12 20 Td (SouGPT sample) Tj ET";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    "<< /Length " + text.length + " >>\nstream\n" + text + "\nendstream",
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = objects.map((object, i) => {
    const offset = pdf.length;
    pdf += i + 1 + " 0 obj\n" + object + "\nendobj\n";
    return offset;
  });
  const xref = pdf.length;
  pdf +=
    "xref\n0 6\n0000000000 65535 f \n" +
    offsets.map((n) => String(n).padStart(10, "0") + " 00000 n \n").join("");
  pdf += "trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n" + xref + "\n%%EOF\n";
  const form = new FormData();
  form.append("file", new File([pdf], "sample.pdf"));
  const result = await edgeRequest("/api/conversations/" + cid + "/files", {
    method: "POST",
    headers: { Authorization: "Bearer " + alice },
    body: form,
  });
  expect(await result.json()).toMatchObject({
    name: "sample.pdf",
    analyzable: true,
  });
  expect(
    (await db`select extracted from attachments where name='sample.pdf'`)[0]
      .extracted,
  ).toBe("SouGPT sample");
});
