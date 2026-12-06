import { Buffer } from "node:buffer";
import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { complete, type Turn } from "../_shared/provider.ts";
import {
  branch,
  artifact,
  readArtifactSource,
  send,
  id,
  type Message,
} from "../_shared/contracts.ts";
import { sql, own, plan, fail, type Api } from "./core.ts";
import { listModels, modelAccess, resolveModel } from "../_shared/models.ts";
import { modelInstructions } from "../_shared/prompt.ts";
import { generateTitle, hasTitleTopic } from "./title.ts";
export const generation = new Hono<Api>();
generation.post("/:cid/generate", async (c) => {
  const timeout = AbortSignal.timeout(110_000);
  const owner = c.get("owner"),
    cid = id.parse(c.req.param("cid")),
    body = send.parse(await c.req.json());
  const convo = await own(owner, cid),
    model = (await listModels()).find((m) => m.id === body.model);
  const role = c.get("role");
  if (!model || !modelAccess(model, role))
    fail(503, "Selected model unavailable");
  const p = await plan(owner);
  if (!modelAccess(model, role, p.models)) fail(403, "Model outside your plan");
  const provider = await resolveModel(model);
  if (!provider) fail(503, "Selected model unavailable");
  if (body.thinking && provider.mode === "off")
    fail(400, "Thinking unavailable for this model");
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
  const context: Turn[] = modelInstructions(
    model.system_prompt,
    model.label,
    instructions?.content || "",
    convo.instructions,
    { artifacts: p.artifacts, max_file_bytes: p.max_file_bytes },
  );
  const contextStart = context.length;
  context.push(...path.map(({ role, content }) => ({ role, content })));
  if (!body.regenerate) context.push({ role: "user", content: input });
  if (p.artifacts && path.length) {
    const versions =
      await sql`select distinct on (artifact) artifact,version,source from sougpt.artifact_versions where conversation=${cid} and message in (select unnest(${sql.array(path.map((m) => m.id))}::uuid[])) order by artifact,version desc`;
    if (versions.length)
      context.splice(contextStart, 0, {
        role: "user",
        content:
          "Current artifact revisions: " +
          JSON.stringify(
            versions.map((version) => ({
              ...version,
              source: readArtifactSource(version.source),
            })),
          ),
      });
  }
  const contextBytes = Buffer.byteLength(JSON.stringify(context));
  const reserve = contextBytes + (provider.outputLimit ?? 4096);
  if (contextBytes > 280000) fail(400, "Conversation context too large");
  if (timeout.aborted) fail(503, "Waktu respons habis. Silakan coba lagi.");
  const { assistant, user } = await sql.begin(async (tx) => {
    await tx`select id from sougpt.profiles where id=${owner} for update`;
    const [usage] =
      await tx`select count(*)::int as requests,coalesce(sum(coalesce(input_tokens::bigint+output_tokens,reserved)),0)::bigint as tokens,(select count(*)::int from sougpt.usage_events where owner=${owner} and created_at>now()-interval '1 minute') as recent from sougpt.usage_events where owner=${owner} and created_at>=greatest(date_trunc('month',now()),(select quota_reset_at from sougpt.profiles where id=${owner}))`;
    if (
      usage.recent >= 10 ||
      (!p.unlimited_requests &&
        (p.monthly_requests === null ||
          usage.requests >= p.monthly_requests)) ||
      (p.monthly_tokens !== null &&
        BigInt(usage.tokens) + BigInt(reserve) > BigInt(p.monthly_tokens))
    )
      fail(429, "Quota unavailable or exhausted");
    const inserted =
      await tx`insert into sougpt.usage_events(id,owner,model,reserved,created_at) values(${body.requestId},${owner},${body.model},${reserve},clock_timestamp()) on conflict do nothing returning id`;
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
    return { assistant: a.id as string, user: parent };
  });
  c.header("Cache-Control", "no-store, no-transform");
  return streamSSE(c, async (stream) => {
    const abort = new AbortController();
    stream.onAbort(() => abort.abort());
    const signal = AbortSignal.any([abort.signal, c.req.raw.signal, timeout]);
    let output = "",
      state = "complete",
      error = "",
      lastSave = Date.now(),
      reasoning = "",
      reasoningStarted = 0,
      reasoningMs: number | null = null,
      title: Promise<void> | undefined;
    const finishReasoning = async () => {
      if (!reasoningStarted || reasoningMs !== null) return;
      reasoningMs = Date.now() - reasoningStarted;
      await emit("reasoning-done", { duration: reasoningMs });
    };
    const emit = (event: string, value: unknown) =>
      stream.writeSSE({ event, data: JSON.stringify(value) });
    try {
      await emit("start", { id: assistant, user });
      signal.throwIfAborted();
      const generationStarted = Date.now();
      for await (const part of complete(
        provider,
        context,
        signal,
        body.thinking,
      )) {
        if (part.type === "text") {
          await finishReasoning();
          output += part.text;
          await emit("delta", part.text);
          if (
            !title &&
            !body.regenerate &&
            convo.title_state === "pending" &&
            hasTitleTopic(body.text)
          ) {
            const conversation = path
              .filter((m) => m.role === "user")
              .slice(-2)
              .map((m) => m.content.slice(0, 360))
              .join("\n");
            title = generateTitle(
              cid,
              (conversation + "\n" + body.text).trim(),
              provider,
            ).catch(() => {});
            const runtime = (
              globalThis as typeof globalThis & {
                EdgeRuntime?: { waitUntil(promise: Promise<unknown>): void };
              }
            ).EdgeRuntime;
            runtime?.waitUntil(title);
          }
        } else if (part.type === "reasoning") {
          reasoningStarted ||= generationStarted;
          reasoning += part.text;
          await emit("reasoning", {
            text: part.text,
            elapsed: Date.now() - reasoningStarted,
          });
        } else if (part.type === "usage") {
          await sql`update sougpt.usage_events set input_tokens=${part.input},output_tokens=${part.output} where id=${body.requestId}`;
          await emit("usage", part);
        } else if (part.reason !== "stop") {
          state =
            part.reason === "length" || part.reason === "max_tokens"
              ? "truncated"
              : "failed";
          error =
            state === "truncated"
              ? "Jawaban mencapai batas keluaran model."
              : "Model berhenti sebelum menyelesaikan jawaban.";
        }
        if (Date.now() - lastSave > 1200) {
          await sql`update sougpt.messages set content=${output},reasoning_summary=${reasoning || null},reasoning_ms=${reasoningMs} where id=${assistant}`;
          lastSave = Date.now();
        }
      }
      if (p.artifacts && state === "complete") {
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
            await tx`insert into sougpt.artifact_versions(artifact,conversation,message,version,source) values(${aid!},${cid},${assistant},${n},${tx.json(source)})`;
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
      await finishReasoning();
      try {
        await sql.begin(async (tx) => {
          await tx`set local statement_timeout = '5s'`;
          await tx`update sougpt.messages set state=${state},content=${output},reasoning_summary=${reasoning || null},reasoning_ms=${reasoningMs} where id=${assistant}`;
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
