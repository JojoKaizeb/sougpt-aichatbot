import { Buffer } from "node:buffer";
import { Hono } from "hono";
import { z } from "zod";
import { id, artifact, readArtifactSource } from "../_shared/contracts.ts";
import { sql, own, plan, fail, auth, models, type Api } from "./core.ts";
export const workspace = new Hono<Api>();
workspace.get("/conversations", async (c) => {
  const offset = z.coerce
    .number()
    .int()
    .nonnegative()
    .parse(c.req.query("offset") || 0);
  const search = z
    .string()
    .max(100)
    .parse(c.req.query("q") || "");
  return c.json(
    await sql`select id,title,updated_at from sougpt.conversations where owner=${c.get("owner")} and strpos(lower(title), lower(${search})) > 0 order by updated_at desc,id limit 40 offset ${offset}`,
  );
});
workspace.post("/conversations", async (c) => {
  const { title } = z
    .object({ title: z.string().trim().min(1).max(100).optional() })
    .parse(await c.req.json());
  const [row] =
    await sql`insert into sougpt.conversations(owner,title,title_state) values(${c.get("owner")},${title ?? "Percakapan baru"},${title ? "manual" : "pending"}) returning id,title,updated_at`;
  return c.json(row, 201);
});
workspace.get("/conversations/:cid", async (c) => {
  const cid = id.parse(c.req.param("cid")),
    convo = await own(c.get("owner"), cid);
  const messages =
    await sql`select id,parent,role,content,case when state='streaming' and created_at<now()-interval '3 minutes' then 'failed' else state end as state,reasoning_summary,reasoning_ms from sougpt.messages where conversation=${cid} order by created_at,id`;
  const versions =
    await sql`select artifact,message,version,source,created_at from sougpt.artifact_versions where conversation=${cid} order by created_at`;
  return c.json({
    title: convo.title,
    instructions: convo.instructions,
    messages,
    versions: versions.map((version) => ({
      ...version,
      source: readArtifactSource(version.source),
    })),
  });
});
workspace.patch("/conversations/:cid", async (c) => {
  const cid = id.parse(c.req.param("cid")),
    owner = c.get("owner");
  await own(owner, cid);
  const body = z
    .object({
      title: z.string().trim().min(1).max(100).optional(),
      instructions: z.string().max(8000).optional(),
    })
    .parse(await c.req.json());
  await sql`update sougpt.conversations set title=coalesce(${body.title ?? null},title),instructions=coalesce(${body.instructions ?? null},instructions),title_state=case when ${body.title !== undefined} then 'manual' else title_state end,updated_at=now() where owner=${owner} and id=${cid}`;
  return c.json({ ok: true });
});
async function removeFiles(owner: string, cid?: string) {
  const files =
    await sql`select object_key from sougpt.attachments where owner=${owner} ${cid ? sql`and conversation=${cid}` : sql``}`;
  for (let i = 0; i < files.length; i += 100) {
    const res = await auth!.storage
      .from("sougpt-private")
      .remove(files.slice(i, i + 100).map((f) => f.object_key));
    if (res.error) fail(503, "Storage unavailable");
  }
}
workspace.delete("/conversations/:cid", async (c) => {
  const cid = id.parse(c.req.param("cid")),
    owner = c.get("owner");
  await own(owner, cid);
  await removeFiles(owner, cid);
  await sql`delete from sougpt.conversations where owner=${owner} and id=${cid}`;
  return c.json({ ok: true });
});
workspace.post("/conversations/:cid/artifact/:aid", async (c) => {
  const cid = id.parse(c.req.param("cid")),
    aid = id.parse(c.req.param("aid")),
    owner = c.get("owner");
  await own(owner, cid);
  if (!(await plan(owner)).artifacts)
    fail(403, "Artifacts unavailable on plan");
  const { source, baseVersion } = z
    .object({ source: artifact, baseVersion: z.number().int().positive() })
    .parse(await c.req.json());
  await sql.begin(async (tx) => {
    await tx`select id from sougpt.artifacts where id=${aid} and conversation=${cid} for update`;
    const [v] =
      await tx`select version,message from sougpt.artifact_versions where artifact=${aid} and conversation=${cid} order by version desc limit 1`;
    if (!v) fail(404, "Artifact unavailable");
    if (v.version !== baseVersion)
      fail(409, "A newer version exists. Reopen before saving.");
    await tx`insert into sougpt.artifact_versions(artifact,conversation,message,version,source) values(${aid},${cid},${v.message},${v.version + 1},${tx.json(source)})`;
  });
  return c.json({ ok: true });
});
workspace.get("/account", async (c) => {
  const owner = c.get("owner"),
    [preferences] =
      await sql`select content from sougpt.user_instructions where owner=${owner}`;
  const entitlement = await plan(owner);
  const usage =
    await sql`select created_at::date as day,model,count(*)::int as requests,sum(input_tokens) filter(where output_tokens is not null) as input,
      sum(output_tokens) filter(where input_tokens is not null) as output,
      count(*) filter(where input_tokens is not null and output_tokens is not null)::int as verified,
      sum(reserved) filter(where input_tokens is null or output_tokens is null) as reserved from sougpt.usage_events where owner=${owner} and created_at>=${entitlement.quota_start} group by 1,2 order by 1 desc`;
  const [totals] =
    await sql`select count(*)::int as lifetime,date_trunc('month',now())+interval '1 month' as reset from sougpt.usage_events where owner=${owner}`;
  return c.json({
    retention: (
      await sql`select retention_days from sougpt.profiles where id=${owner}`
    )[0].retention_days,
    admin: c.get("admin"),
    instructions: preferences?.content || "",
    role: c.get("role"),
    plan: {
      id: entitlement.id,
      name: entitlement.name,
      monthly_requests: entitlement.monthly_requests,
      unlimited_requests: entitlement.unlimited_requests,
    },
    models: await models(c.get("role"), entitlement.models),
    usage,
    ...totals,
  });
});
workspace.put("/account/retention", async (c) => {
  const owner = c.get("owner"),
    days = z
      .union([z.literal(30), z.literal(90), z.literal(365), z.null()])
      .parse((await c.req.json()).days);
  await sql`update sougpt.profiles set retention_days=${days} where id=${owner}`;
  return c.json({ ok: true });
});
workspace.get("/files/:fid", async (c) => {
  const [row] =
    await sql`select name,object_key from sougpt.attachments where id=${id.parse(c.req.param("fid"))} and owner=${c.get("owner")}`;
  if (!row) fail(404, "File not found");
  const { data, error } = await auth!.storage
    .from("sougpt-private")
    .download(row.object_key);
  if (error || !data) fail(503, "Storage unavailable");
  return new Response(data.stream(), {
    headers: {
      "Content-Type": "application/octet-stream",
      "Cache-Control": "no-store",
      "Content-Disposition":
        "attachment; filename*=UTF-8''" + encodeURIComponent(row.name),
    },
  });
});
workspace.put("/account/instructions", async (c) => {
  const content = z
    .string()
    .max(8000)
    .parse((await c.req.json()).content);
  await sql`insert into sougpt.user_instructions(owner,content) values(${c.get("owner")},${content}) on conflict(owner) do update set content=excluded.content`;
  return c.json({ ok: true });
});
workspace.delete("/account", async (c) => {
  if (c.get("role") === "owner")
    fail(403, "Transfer ownership before deleting this account");
  const owner = c.get("owner");
  await removeFiles(owner);
  if ((await auth!.auth.admin.deleteUser(owner)).error)
    fail(503, "Account deletion failed");
  return c.json({ ok: true });
});
workspace.get("/account/export", async (c) => {
  const owner = c.get("owner");
  const chats =
    await sql`select id,title,instructions,created_at from sougpt.conversations where owner=${owner}`;
  const messages =
    await sql`select m.* from sougpt.messages m join sougpt.conversations c on c.id=m.conversation where c.owner=${owner}`;
  const versions =
    await sql`select v.* from sougpt.artifact_versions v join sougpt.conversations c on c.id=v.conversation where c.owner=${owner}`;
  return c.json({ chats, messages, versions });
});
workspace.post("/conversations/:cid/files", async (c) => {
  const owner = c.get("owner"),
    cid = id.parse(c.req.param("cid"));
  await own(owner, cid);
  const file = (await c.req.formData()).get("file"),
    p = await plan(owner);
  if (
    !(file instanceof File) ||
    file.size > Math.min(p.max_file_bytes, 8 * 1024 * 1024) ||
    !file.size
  )
    fail(400, "File exceeds plan limit");
  const name = file.name.slice(0, 180),
    ext = name.split(".").pop()?.toLowerCase() || "";
  const bytes = new Uint8Array(await file.arrayBuffer());
  const hex = Buffer.from(bytes.slice(0, 12)).toString("hex");
  let extracted: string | null = null;
  if (ext === "pdf") {
    if (!hex.startsWith("25504446")) fail(400, "Invalid PDF");
    const { getDocumentProxy } = await import("unpdf");
    const doc = await getDocumentProxy(bytes.slice(), {
      useSystemFonts: false,
    }).catch(() => fail(400, "Invalid PDF"));
    try {
      if (doc.numPages > 100) fail(400, "PDF exceeds 100 pages");
      let out = "";
      for (let i = 1; i <= doc.numPages; i++) {
        const page = await doc.getPage(i);
        out +=
          (await page.getTextContent()).items
            .map((x) => ("str" in x ? x.str : ""))
            .join(" ") + "\n";
        if (out.length > 60000) fail(400, "Extracted text too large");
      }
      extracted = out.trim();
      if (!extracted) fail(400, "Scanned PDF requires OCR");
    } finally {
      await doc.loadingTask.destroy();
    }
  } else if (["png", "jpg", "jpeg", "webp"].includes(ext)) {
    if (
      !(ext === "png"
        ? hex.startsWith("89504e470d0a1a0a")
        : ext === "webp"
          ? hex.startsWith("52494646") && hex.endsWith("57454250")
          : hex.startsWith("ffd8ff"))
    )
      fail(400, "Invalid image");
  } else if (
    /^(txt|md|csv|json|js|jsx|ts|tsx|css|html|py|java|go|rs|c|cpp|yaml|yml|sql)$/.test(
      ext,
    )
  ) {
    try {
      extracted = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      fail(400, "Invalid UTF-8");
    }
    if (extracted.includes("\0") || extracted.length > 60000)
      fail(400, "Invalid or oversized text");
  } else fail(400, "Unsupported file type");
  const fid = crypto.randomUUID(),
    key = owner + "/" + cid + "/" + fid;
  if (
    (
      await auth!.storage
        .from("sougpt-private")
        .upload(key, bytes, { contentType: "application/octet-stream" })
    ).error
  )
    fail(503, "Upload failed");
  try {
    await sql`insert into sougpt.attachments(id,owner,conversation,name,object_key,bytes,extracted) values(${fid},${owner},${cid},${name},${key},${file.size},${extracted})`;
  } catch (e) {
    await auth!.storage.from("sougpt-private").remove([key]);
    throw e;
  }
  return c.json({ id: fid, name, analyzable: extracted !== null });
});
workspace.delete("/files/:fid", async (c) => {
  const fid = id.parse(c.req.param("fid")),
    owner = c.get("owner"),
    [row] =
      await sql`select object_key from sougpt.attachments where owner=${owner} and id=${fid}`;
  if (!row) fail(404, "File not found");
  if (
    (await auth!.storage.from("sougpt-private").remove([row.object_key])).error
  )
    fail(503, "Delete failed");
  await sql`delete from sougpt.attachments where owner=${owner} and id=${fid}`;
  return c.json({ ok: true });
});
