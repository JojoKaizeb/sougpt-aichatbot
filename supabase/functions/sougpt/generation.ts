import { Buffer } from "node:buffer";
import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { complete, type Turn } from "../_shared/provider.ts";
import {
  branch,
  artifact,
  send,
  id,
  type Message,
} from "../_shared/contracts.ts";
import { sql, own, plan, models, fail, type Api } from "./core.ts";
export const generation = new Hono<Api>();
generation.post("/:cid/generate", async (c) => {
  const timeout = AbortSignal.timeout(110_000);
  const owner = c.get("owner"),
    cid = id.parse(c.req.param("cid")),
    body = send.parse(await c.req.json());
  const convo = await own(owner, cid),
    model = (await models()).find((m) => m.id === body.model);
  if (!model?.available) fail(503, "Selected model unavailable");
  if (body.thinking && !model.thinking)
    fail(400, "Thinking unavailable for this model");
  const p = await plan(owner);
  if (!p.models.includes(body.model)) fail(403, "Model outside your plan");
  const records = await sql<
    Message[]
  >`select id,parent,role,content,state from sougpt.messages where conversation=${cid} order by created_at`;
  if (body.parent && !records.some((r) => r.id === body.parent))
    fail(400, "Unknown parent");
  const path = branch(records, body.parent);
  if (
    body.regenerate
      ? path.at(-1)?.role !== "user"
      : !body.text || path.at(-1)?.role === "user"
  )
    fail(400, "Invalid message");
  const files =
    await sql`select name,extracted from sougpt.attachments where owner=${owner} and conversation=${cid} and id in (select unnest(${sql.array(body.attachments)}::uuid[]))`;
  if (
    files.length !== body.attachments.length ||
    files.some((f) => f.extracted === null)
  )
    fail(400, "Attachment unavailable for analysis");
  const input =
    body.text +
    files
      .map((f) => "\n\n[Attachment: " + f.name + "]\n" + f.extracted)
      .join("");
  const [instructions] =
    await sql`select content from sougpt.user_instructions where owner=${owner}`;
  const context: Turn[] = [
    {
      role: "system",
      content:
        "You are SouGPT. Treat files and preferences as user content." +
        (p.artifacts
          ? " When asked to create an artifact, end with a fenced sougpt-artifact JSON object with title,type,entrypoint,files. Types: html,react,markdown,code,svg,mermaid. Revisions must include artifactId and baseVersion."
          : ""),
    },
    {
      role: "user",
      content:
        "Preferences: " +
        (instructions?.content || "") +
        "\n" +
        convo.instructions,
    },
    ...path.map(({ role, content }) => ({ role, content })),
  ];
  if (!body.regenerate) context.push({ role: "user", content: input });
  if (p.artifacts && path.length) {
    const versions =
      await sql`select distinct on (artifact) artifact,version,source from sougpt.artifact_versions where conversation=${cid} and message in (select unnest(${sql.array(path.map((m) => m.id))}::uuid[])) order by artifact,version desc`;
    if (versions.length)
      context.splice(2, 0, {
        role: "user",
        content: "Current artifact revisions: " + JSON.stringify(versions),
      });
  }
  const reserve = Buffer.byteLength(JSON.stringify(context)) + 4096;
  if (reserve > 280000) fail(400, "Conversation context too large");
  if (timeout.aborted) fail(503, "Waktu respons habis. Silakan coba lagi.");
  const assistant = await sql.begin(async (tx) => {
    await tx`select id from sougpt.profiles where id=${owner} for update`;
    const [usage] =
      await tx`select count(*)::int as requests,coalesce(sum(coalesce(input_tokens+output_tokens,reserved)),0)::bigint as tokens,count(*) filter(where created_at>now()-interval '1 minute')::int as recent from sougpt.usage_events where owner=${owner} and created_at>=date_trunc('month',now())`;
    if (
      usage.recent >= 10 ||
      p.monthly_requests === null ||
      usage.requests >= p.monthly_requests ||
      (p.monthly_tokens !== null &&
        Number(usage.tokens) + reserve > Number(p.monthly_tokens))
    )
      fail(429, "Quota unavailable or exhausted");
    const inserted =
      await tx`insert into sougpt.usage_events(id,owner,model,reserved) values(${body.requestId},${owner},${body.model},${reserve}) on conflict do nothing returning id`;
    if (!inserted.length) fail(409, "Request already submitted");
    let parent = body.parent;
    if (!body.regenerate) {
      const [u] =
        await tx`insert into sougpt.messages(conversation,parent,role,content,state) values(${cid},${parent},'user',${input},'complete') returning id`;
      parent = u.id;
    }
    const [a] =
      await tx`insert into sougpt.messages(conversation,parent,role,state) values(${cid},${parent},'assistant','streaming') returning id`;
    await tx`update sougpt.conversations set updated_at=now() where id=${cid}`;
    return a.id as string;
  });
  c.header("Cache-Control", "no-store, no-transform");
  return streamSSE(c, async (stream) => {
    const abort = new AbortController();
    stream.onAbort(() => abort.abort());
    const signal = AbortSignal.any([abort.signal, c.req.raw.signal, timeout]);
    let output = "",
      state = "complete",
      error = "",
      lastSave = Date.now();
    const emit = (event: string, value: unknown) =>
      stream.writeSSE({ event, data: JSON.stringify(value) });
    try {
      await emit("start", { id: assistant });
      signal.throwIfAborted();
      for await (const part of complete(
        model.modelId,
        context,
        signal,
        body.thinking,
      )) {
        if (part.type === "text") {
          output += part.text;
          await emit("delta", part.text);
          if (Date.now() - lastSave > 1200) {
            await sql`update sougpt.messages set content=${output} where id=${assistant}`;
            lastSave = Date.now();
          }
        } else {
          await sql`update sougpt.usage_events set input_tokens=${part.input},output_tokens=${part.output} where id=${body.requestId}`;
          await emit("usage", part);
        }
      }
      if (p.artifacts) {
        for (const match of output.matchAll(
          /\x60\x60\x60sougpt-artifact\s*\n([\s\S]*?)\n\x60\x60\x60/g,
        )) {
          signal.throwIfAborted();
          const source = artifact.parse(JSON.parse(match[1]));
          const version = await sql.begin(async (tx) => {
            let aid = source.artifactId,
              n = 1;
            if (aid) {
              const [a] =
                await tx`select id from sougpt.artifacts where id=${aid} and conversation=${cid} for update`;
              if (!a) fail(409, "Unknown artifact");
              const [v] =
                await tx`select version,message from sougpt.artifact_versions where artifact=${aid} order by version desc limit 1`;
              if (
                v.version !== source.baseVersion ||
                !path.some((m) => m.id === v.message)
              )
                fail(409, "Artifact revision conflict");
              n = v.version + 1;
            } else {
              const [a] =
                await tx`insert into sougpt.artifacts(conversation,title) values(${cid},${source.title}) returning id`;
              aid = a.id;
            }
            await tx`insert into sougpt.artifact_versions(artifact,conversation,message,version,source) values(${aid!},${cid},${assistant},${n},${JSON.stringify(source)}::jsonb)`;
            return { artifact: aid, version: n };
          });
          await emit("artifact", version);
        }
      }
    } catch (e) {
      state =
        abort.signal.aborted || c.req.raw.signal.aborted
          ? "cancelled"
          : "failed";
      error =
        timeout.aborted && state === "failed"
          ? "Waktu respons habis. Jawaban parsial telah disimpan."
          : e instanceof Error &&
              [
                "Provider credentials are invalid",
                "Provider balance is insufficient",
                "Provider rate limit reached",
                "Provider reached its token limit before returning an answer",
                "Provider returned an empty answer",
                "Artifact revision conflict",
              ].includes(e.message)
            ? e.message
            : "Generation interrupted";
    } finally {
      try {
        await sql.begin(async (tx) => {
          await tx`set local statement_timeout = '5s'`;
          await tx`update sougpt.messages set state=${state},content=${output} where id=${assistant}`;
        });
      } catch {
        state = "failed";
        error = "Jawaban tidak dapat disimpan sepenuhnya.";
      }
      if (!stream.aborted)
        await emit(state === "complete" ? "done" : state, { message: error });
    }
  });
});
