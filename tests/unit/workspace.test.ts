import { afterAll, beforeAll, expect, test, vi } from "vitest";
import EmbeddedPostgres from "embedded-postgres";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import postgres from "postgres";
import type { handle } from "../../supabase/functions/sougpt/handler";
const alice: string = crypto.randomUUID(),
  bob: string = crypto.randomUUID(),
  owner: string = crypto.randomUUID();
const fixture = vi.hoisted(() => ({ mode: "text", removed: 0 }));
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    auth: {
      getUser: async (id: string) => ({
        data: { user: [alice, bob, owner].includes(id) ? { id } : null },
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
    model: unknown,
    context: { role: string; content: string }[],
    signal: AbortSignal,
  ) {
    if (
      context[0]?.content.includes("Output only a specific conversation title")
    ) {
      const meaningful = context.at(-1)?.content.includes("diagram");
      yield {
        type: "text",
        text: meaningful ? "Diagram Architecture" : "NO_TOPIC",
      };
      yield { type: "finish", reason: "stop" };
      return;
    }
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
    yield {
      type: "finish",
      reason: fixture.mode === "length" ? "length" : "stop",
    };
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
    "create schema auth;create schema storage;create table auth.users(id uuid primary key, email text, raw_user_meta_data jsonb default '{}', created_at timestamptz default now());create table storage.buckets(id text primary key,name text,public boolean);create role anon;create role authenticated",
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
  await db.unsafe(
    await readFile(
      "supabase/migrations/20261206000300_workspace_2.sql",
      "utf8",
    ),
  );
  await db`insert into auth.users(id,email) values(${alice},'alice@example.com'),(${bob},'bob@example.com'),(${owner},'owner@example.com')`;
  await db`insert into profiles(id,role) values(${owner},'owner')`;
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
        label: "Moderato",
        description: "",
        model_id: "",
        provider: null,
        base_url: null,
        system_prompt: "Sample prompt",
        generation_parameters: {},
        max_output_tokens: null,
        context_window: null,
        reasoning_mode: "off",
        include_usage: true,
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

test("keeps model branding public and lets only entitled or privileged accounts select a model", async () => {
  await db`update models set model_id='fixture-private-upstream',provider='bangunweb',enabled=false,
    description='A public description' where id='moderato'`;
  const status = await (await edgeRequest("/status")).json();
  const publicModel = status.models.find(
    (row: { id: string }) => row.id === "moderato",
  );
  expect(publicModel).toEqual({
    id: "moderato",
    label: "Moderato",
    description: "A public description",
    available: false,
    selectable: false,
    thinking: false,
  });
  expect(JSON.stringify(status)).not.toMatch(
    /private-upstream|Sample prompt|BangunWeb|https:/i,
  );
  expect((await req("/admin/models", "GET", undefined, bob)).status).toBe(403);
  const account = await (await req("/account", "GET", undefined, owner)).json();
  expect(
    account.models.find((item: { id: string }) => item.id === "moderato"),
  ).toMatchObject({ selectable: true, available: false });
  expect((await req("/conversations", "POST", {}, bob)).status).toBe(201);
  const chat = await (await req("/conversations", "POST", {}, bob)).json();
  const body = {
    requestId: crypto.randomUUID(),
    model: "moderato",
    parent: null,
    text: "Hi",
  };
  expect(
    (await req("/conversations/" + chat.id + "/generate", "POST", body, bob))
      .status,
  ).toBe(503);
  const adminChat = await (
    await req("/conversations", "POST", {}, owner)
  ).json();
  expect(
    await (
      await req(
        "/conversations/" + adminChat.id + "/generate",
        "POST",
        body,
        owner,
      )
    ).text(),
  ).toContain("Sample response");
  await db`update models set enabled=true where id='moderato'`;
  expect(
    (
      await req(
        "/conversations/" + adminChat.id + "/generate",
        "POST",
        { ...body, requestId: crypto.randomUUID() },
        owner,
      )
    ).status,
  ).toBe(403);
  await db`update models set enabled=false where id='moderato'`;
});

test("only the owner can manage admin roles and the owner account is protected", async () => {
  expect(
    (await req("/admin/users/" + bob, "PUT", { role: "admin" }, alice)).status,
  ).toBe(403);
  expect(
    (await req("/admin/users/" + owner, "PUT", { suspended: true }, alice))
      .status,
  ).toBe(403);
  expect((await req("/account", "DELETE", undefined, owner)).status).toBe(403);
  expect(
    (await req("/admin/users/" + bob, "PUT", { role: "admin" }, owner)).status,
  ).toBe(200);
  expect((await req("/admin", "GET", undefined, bob)).status).toBe(200);
  expect(
    (await req("/admin/users/" + bob, "PUT", { role: "user" }, owner)).status,
  ).toBe(200);
  expect((await req("/admin", "GET", undefined, bob)).status).toBe(403);
  expect(
    await db`select action from audit_logs where target=${bob} and action='user.role'`,
  ).toHaveLength(2);
  const listing = await (
    await req("/admin/users?q=bob", "GET", undefined, owner)
  ).json();
  expect(listing.users).toMatchObject([
    { id: bob, email: "bob@example.com", role: "user", plan: "free" },
  ]);
  expect(await db`select plan from subscriptions where owner=${bob}`).toEqual([
    { plan: "free" },
  ]);
});

test("titles stay temporary for greetings, are generated once, and preserve manual renames", async () => {
  const chat = await (await req("/conversations", "POST", {})).json();
  const send = (text: string, parent: string | null) =>
    req("/conversations/" + chat.id + "/generate", "POST", {
      requestId: crypto.randomUUID(),
      model: "vivace",
      parent,
      text,
    });
  await (await send("Hello!", null)).text();
  expect(
    (
      await db`select title,title_attempts from conversations where id=${chat.id}`
    )[0],
  ).toEqual({
    title: "Percakapan baru",
    title_attempts: 0,
  });
  const afterGreeting = await (await req("/conversations/" + chat.id)).json();
  await (
    await send("Make an architecture diagram", afterGreeting.messages.at(-1).id)
  ).text();
  await vi.waitFor(async () => {
    expect(
      (await db`select title from conversations where id=${chat.id}`)[0].title,
    ).toBe("Diagram Architecture");
  });
  expect(
    (await req("/conversations/" + chat.id, "PATCH", { title: "Custom name" }))
      .status,
  ).toBe(200);
  const afterRename = await (await req("/conversations/" + chat.id)).json();
  await (
    await send(
      "Update the architecture diagram",
      afterRename.messages.at(-1).id,
    )
  ).text();
  expect(
    (
      await db`select title,title_state,title_attempts from conversations where id=${chat.id}`
    )[0],
  ).toEqual({
    title: "Custom name",
    title_state: "manual",
    title_attempts: 1,
  });
});

test("records output-limit termination as truncated and preserves the partial message", async () => {
  const chat = await (await req("/conversations", "POST", {})).json();
  fixture.mode = "length";
  try {
    const response = await req(
      "/conversations/" + chat.id + "/generate",
      "POST",
      {
        requestId: crypto.randomUUID(),
        model: "vivace",
        parent: null,
        text: "Hi",
      },
    );
    expect(await response.text()).toContain("event: truncated");
    const result = await (await req("/conversations/" + chat.id)).json();
    expect(result.messages.at(-1)).toMatchObject({
      state: "truncated",
      content: "Sample response",
    });
  } finally {
    fixture.mode = "text";
  }
});

test("saves arbitrary model prompts with version history and rolls them back without changing public model state", async () => {
  const endpoint = "/admin/models/moderato";
  const response = await (
    await req("/admin/models", "GET", undefined, owner)
  ).json();
  const model = response.models.find(
    (entry: { id: string }) => entry.id === "moderato",
  );
  const prompt =
    '<rules>\n  {"format": "Markdown"}\n  {{user_preference}}\n</rules>\n';
  const form = {
    ...model,
    system_prompt: prompt,
    generation_parameters: { temperature: 0.25 },
  };
  expect((await req(endpoint, "PUT", form, owner)).status).toBe(200);
  const updated = await (
    await req("/admin/models", "GET", undefined, owner)
  ).json();
  expect(
    updated.models.find((entry: { id: string }) => entry.id === "moderato"),
  ).toMatchObject({
    system_prompt: prompt,
    generation_parameters: { temperature: 0.25 },
    credential: "••••••••",
  });
  const versions = await (
    await req(endpoint + "/prompts", "GET", undefined, owner)
  ).json();
  expect(versions.length).toBeGreaterThan(1);
  expect(
    (
      await req(
        endpoint + "/prompts/" + versions[1].id + "/rollback",
        "POST",
        {},
        owner,
      )
    ).status,
  ).toBe(200);
  const [saved] =
    await db`select system_prompt,enabled from models where id='moderato'`;
  expect(saved).toMatchObject({
    system_prompt: model.system_prompt,
    enabled: false,
  });
  expect((await req(endpoint + "/test", "POST", {}, owner)).status).toBe(200);
  expect(
    (await db`select enabled from models where id='moderato'`)[0].enabled,
  ).toBe(false);
});

test("distinguishes verified token pairs from reservations and resets quota without deleting usage", async () => {
  const verified = crypto.randomUUID(),
    unverified = crypto.randomUUID();
  await db`insert into usage_events(id,owner,model,input_tokens,output_tokens,reserved) values
    (${verified},${bob},'vivace',20,10,50),(${unverified},${bob},'vivace',30,null,60)`;
  const before = await (await req("/account", "GET", undefined, bob)).json();
  expect(before.usage).toMatchObject([
    { requests: 2, input: "20", output: "10", verified: 1, reserved: "60" },
  ]);
  expect(
    (await req("/admin/users/" + bob, "PUT", { reset: true }, owner)).status,
  ).toBe(200);
  const after = await (await req("/account", "GET", undefined, bob)).json();
  expect(after.usage).toHaveLength(0);
  expect(after.lifetime).toBe(before.lifetime);
});

test("dashboard decoders consume the current Edge Function's database-backed account and Admin responses", async () => {
  const { decodeAccount } = await import("../../apps/web/src/dashboardData");
  const { decodeAdminOverview } = await import("../../apps/web/src/adminData");
  const before = await req("/account", "GET", undefined, bob);
  expect(before.status).toBe(200);
  expect(decodeAccount(await before.json())).toMatchObject({
    version: "current",
    role: "user",
    usage: [],
  });
  await db`insert into usage_events(id,owner,model,input_tokens,output_tokens,reserved) values
    (${crypto.randomUUID()},${bob},'vivace',31,19,99)`;
  const after = await req("/account", "GET", undefined, bob);
  expect(decodeAccount(await after.json())).toMatchObject({
    version: "current",
    models: expect.arrayContaining([expect.objectContaining({ id: "vivace" })]),
    usage: [
      { requests: 1, input: "31", output: "19", verified: 1, reserved: null },
    ],
  });
  const [registered] = await db`select count(*)::int as users from auth.users`;
  const [requests] = await db`select count(*) as requests from usage_events`;
  const [input] =
    await db`select sum(input_tokens) filter(where output_tokens is not null) as input from usage_events where model='vivace'`;
  const adminResponse = await req("/admin", "GET", undefined, owner);
  expect(adminResponse.status).toBe(200);
  const parsed = decodeAdminOverview(await adminResponse.json());
  expect(parsed).toMatchObject({
    version: "current",
    totals: { users: registered.users },
  });
  expect(
    parsed.usage.reduce((sum, row) => sum + BigInt(row.requests), 0n),
  ).toBe(BigInt(requests.requests));
  expect(parsed.usage.find((row) => row.id === "vivace")?.input).toBe(
    input.input,
  );
});
