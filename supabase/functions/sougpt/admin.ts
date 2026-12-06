import { Hono } from "hono";
import { z } from "zod";
import { sql, fail, type Api } from "./core.ts";
import {
  baseFor,
  modelConfig,
  modelId,
  parameters,
  presets,
  providerEndpoint,
  providers,
  reasoningModes,
  resolveModel,
  type ModelRow,
  type Role,
} from "../_shared/models.ts";
import { complete } from "../_shared/provider.ts";

export const admin = new Hono<Api>();
admin.use("*", async (c, next) => {
  if (!c.get("admin")) fail(403, "Administrator access required");
  await next();
});

const whole = z.number().int().nonnegative().max(2147483647);
const tokenQuota = z
  .union([z.string().regex(/^\d{1,19}$/), z.number().int().nonnegative()])
  .transform(String)
  .refine((value) => BigInt(value) <= 9223372036854775807n);
const role = z.enum(["user", "admin"]);
const subscription = z.enum(["free", "plus", "pro"]);
const audit = (actor: string, action: string, target: string) =>
  sql`insert into sougpt.audit_logs(actor,action,target) values(${actor},${action},${target})`;

admin.get("/", async (c) => {
  const [totals] = await sql`select
    (select count(*)::int from auth.users) as users,
    (select count(distinct owner)::int from sougpt.usage_events where created_at>=now()-interval '30 days') as active`;
  const usage = await sql`select model as id,count(*)::int as requests,
    sum(input_tokens) filter(where output_tokens is not null) as input,sum(output_tokens) filter(where input_tokens is not null) as output
    from sougpt.usage_events group by model order by model`;
  const plans =
    await sql`select coalesce(s.plan,'free') as id,count(*)::int as users
    from auth.users u left join sougpt.subscriptions s on s.owner=u.id and s.expires_at>now()
    group by 1 order by 1`;
  const recent =
    await sql`select model as id,count(*)::int as requests,created_at::date as day
    from sougpt.usage_events where created_at>=current_date-6 group by 1,3 order by 3 desc,1`;
  const activity =
    await sql`select action,target,created_at from sougpt.audit_logs order by id desc limit 25`;
  return c.json({
    totals,
    usage,
    plans,
    recent,
    activity,
    role: c.get("role"),
  });
});

admin.get("/users", async (c) => {
  const page = z.coerce
    .number()
    .int()
    .min(0)
    .max(100000)
    .parse(c.req.query("page") ?? 0);
  const q = z
    .string()
    .trim()
    .max(150)
    .parse(c.req.query("q") ?? "");
  const users = await sql`select u.id,u.email,u.created_at,
    left(coalesce(u.raw_user_meta_data->>'display_name',u.raw_user_meta_data->>'full_name',''),80) as name,
    coalesce(p.role,'user') as role,coalesce(p.suspended,false) as suspended,
    p.request_override,p.token_override,coalesce(s.plan,'free') as plan,s.expires_at,
    used.requests,used.input,used.output
    from (
      select id,email,created_at,raw_user_meta_data from auth.users
      where ${q}='' or strpos(lower(concat_ws(' ',email,id::text,raw_user_meta_data->>'display_name',raw_user_meta_data->>'full_name')),lower(${q}))>0
      order by created_at desc,id limit 26 offset ${page * 25}
    ) u
    left join sougpt.profiles p on p.id=u.id
    left join sougpt.subscriptions s on s.owner=u.id and s.expires_at>now()
    left join lateral (
      select count(*)::int as requests,sum(input_tokens) filter(where output_tokens is not null) as input,sum(output_tokens) filter(where input_tokens is not null) as output
      from sougpt.usage_events e where e.owner=u.id and e.created_at>=greatest(date_trunc('month',now()),p.quota_reset_at)
    ) used on true order by u.created_at desc,u.id`;
  return c.json({ users: users.slice(0, 25), next: users.length > 25 });
});

admin.put("/users/:key", async (c) => {
  const target = z.uuid().parse(c.req.param("key"));
  const body = z
    .object({
      role: role.optional(),
      suspended: z.boolean().optional(),
      reset: z.literal(true).optional(),
      request_override: whole.nullable().optional(),
      token_override: tokenQuota.nullable().optional(),
      plan: subscription.optional(),
      expires_at: z.iso.datetime().optional(),
    })
    .strict()
    .parse(await c.req.json());
  const actor = c.get("owner");
  if (target === actor)
    fail(403, "Account administrators cannot edit their own access");
  await sql.begin(async (tx) => {
    const [account] = await tx`select id from auth.users where id=${target}`;
    if (!account) fail(404, "User not found");
    await tx`insert into sougpt.profiles(id) values(${target}) on conflict do nothing`;
    const [p] =
      await tx`select role from sougpt.profiles where id=${target} for update`;
    const [a] =
      await tx`select role,suspended from sougpt.profiles where id=${actor}`;
    if (
      !a ||
      a.suspended ||
      !canManage(a.role, p.role, body.role !== undefined)
    )
      fail(403, "Insufficient authority for this account");
    const profile = {
      ...(body.role !== undefined ? { role: body.role } : {}),
      ...(body.suspended !== undefined ? { suspended: body.suspended } : {}),
      ...(body.request_override !== undefined
        ? { request_override: body.request_override }
        : {}),
      ...(body.token_override !== undefined
        ? { token_override: body.token_override }
        : {}),
    };
    if (Object.keys(profile).length)
      await tx`update sougpt.profiles set ${tx(profile)} where id=${target}`;
    if (body.reset)
      await tx`update sougpt.profiles set quota_reset_at=clock_timestamp() where id=${target}`;
    if (body.plan) {
      const expiry =
        body.expires_at ??
        (body.plan === "free" ? "9999-12-31T00:00:00.000Z" : "");
      if (!expiry || new Date(expiry) <= new Date())
        fail(400, "Select a future subscription expiration");
      await tx`insert into sougpt.subscriptions(owner,plan,expires_at) values(${target},${body.plan},${expiry})
        on conflict(owner) do update set plan=excluded.plan,expires_at=excluded.expires_at
        where sougpt.subscriptions.provider_subscription is null
        returning owner`.then((rows) => {
        if (!rows.length)
          fail(
            409,
            "Manage billing-linked subscriptions through the payment provider",
          );
      });
    }
    const actions = [
      body.role !== undefined && "user.role",
      body.suspended !== undefined &&
        (body.suspended ? "user.suspend" : "user.reactivate"),
      body.reset && "user.reset_quota",
      (body.request_override !== undefined ||
        body.token_override !== undefined) &&
        "user.quota",
      body.plan && "user.subscription",
    ].filter((action): action is string => typeof action === "string");
    for (const action of actions)
      await tx`insert into sougpt.audit_logs(actor,action,target) values(${actor},${action},${target})`;
  });
  return c.json({ ok: true });
});

export function canManage(actor: Role, target: Role, roleChange: boolean) {
  return (
    target !== "owner" &&
    (actor === "owner" ||
      (actor === "admin" && target === "user" && !roleChange))
  );
}

admin.get("/plans", async (c) =>
  c.json(await sql`select * from sougpt.plans order by id`),
);
admin.put("/plans/:key", async (c) => {
  const key = subscription.parse(c.req.param("key"));
  const p = z
    .object({
      name: z.string().trim().min(1).max(50),
      monthly_requests: whole.nullable(),
      unlimited_requests: z.boolean(),
      monthly_tokens: tokenQuota.nullable(),
      max_file_bytes: whole.max(8388608),
      artifacts: z.boolean(),
      models: z.array(modelId).max(2),
      price_minor: whole.nullable(),
      currency: z
        .string()
        .regex(/^[a-zA-Z]{3}$/)
        .nullable(),
      interval_months: whole.positive().nullable(),
    })
    .parse(await c.req.json());
  await sql.begin(async (tx) => {
    await tx`update sougpt.plans set ${tx(p)} where id=${key}`;
    await tx`insert into sougpt.audit_logs(actor,action,target) values(${c.get("owner")},'plans.update',${key})`;
  });
  return c.json({ ok: true });
});

admin.get("/models", async (c) => {
  const rows = await sql<
    ModelRow[]
  >`select * from sougpt.models order by id desc`;
  return c.json({
    presets,
    models: rows.map(({ credential_id, ...row }) => ({
      ...row,
      credential:
        credential_id || modelConfig({ ...row, credential_id }).fallbackKey
          ? "••••••••"
          : null,
    })),
  });
});

admin.put("/models/:key", async (c) => {
  const key = modelId.parse(c.req.param("key"));
  const { api_key, ...form } = z
    .object({
      label: z.string().trim().min(1).max(60),
      description: z.string().trim().max(500),
      provider: providers.nullable(),
      model_id: z.string().trim().max(200).nullable(),
      base_url: z.string().trim().max(512).nullable(),
      enabled: z.boolean(),
      api_key: z.string().trim().min(1).max(4096).optional(),
      system_prompt: z.string().max(200000),
      generation_parameters: parameters,
      max_output_tokens: whole.positive().nullable(),
      context_window: whole.positive().nullable(),
      reasoning_mode: reasoningModes,
      include_usage: z.boolean(),
    })
    .parse(await c.req.json());
  const actor = c.get("owner");
  const draft = { id: key, credential_id: null, ...form };
  if (form.base_url && !providerEndpoint(form.base_url))
    fail(400, "Provider URL must use an approved HTTPS host");
  if (
    form.max_output_tokens &&
    form.context_window &&
    form.max_output_tokens >= form.context_window
  )
    fail(400, "Maximum output must fit within the context window");
  await sql.begin(async (tx) => {
    const [previous] = await tx<
      ModelRow[]
    >`select * from sougpt.models where id=${key} for update`;
    if (!previous) fail(404, "Model not found");
    let credential = previous.credential_id;
    if (baseFor(previous) !== baseFor(draft) && credential && !api_key)
      fail(
        400,
        "Enter a replacement credential when changing the provider URL",
      );
    if (api_key) {
      if (!form.provider || !providerEndpoint(baseFor(draft)))
        fail(400, "Configure the provider URL first");
      const [vault] =
        await tx`select to_regclass('vault.decrypted_secrets') as ready`;
      if (!vault.ready) fail(503, "Supabase Vault is unavailable");
      if (credential)
        await tx`select vault.update_secret(${credential}::uuid,${api_key})`;
      else {
        const [secret] = await tx`select vault.create_secret(${api_key}) as id`;
        credential = secret.id;
      }
    }
    const { generation_parameters, ...fields } = form;
    await tx`update sougpt.models set ${tx({ ...fields, credential_id: credential })},
      generation_parameters=${tx.json(generation_parameters)} where id=${key}`;
    if (previous.system_prompt !== form.system_prompt)
      await tx`insert into sougpt.prompt_versions(model,content,actor) values(${key},${form.system_prompt},${actor})`;
    await tx`insert into sougpt.audit_logs(actor,action,target) values(${actor},'models.update',${key})`;
  });
  return c.json({ ok: true });
});

admin.post("/models/:key/test", async (c) => {
  const key = modelId.parse(c.req.param("key"));
  const [row] = await sql<
    ModelRow[]
  >`select * from sougpt.models where id=${key}`;
  const config = row && (await resolveModel(row));
  if (!config)
    fail(400, "Save a working provider URL, credential and model ID first");
  try {
    for await (const part of complete(
      { ...config, strictModel: true },
      [{ role: "user", content: "Reply with OK." }],
      AbortSignal.timeout(12000),
      false,
      Math.min(32, config.outputLimit ?? 32),
    )) {
      if (part.type === "text") break;
    }
  } catch {
    fail(
      503,
      "Connection test failed. Check the saved provider configuration.",
    );
  }
  await audit(c.get("owner"), "model.test", key);
  return c.json({ ok: true });
});

admin.get("/models/:key/prompts", async (c) => {
  const key = modelId.parse(c.req.param("key"));
  const before = z.coerce
    .number()
    .int()
    .positive()
    .optional()
    .parse(c.req.query("before"));
  return c.json(
    await sql`select id,created_at,actor from sougpt.prompt_versions
    where model=${key} ${before ? sql`and id<${before}` : sql``} order by id desc limit 25`,
  );
});
admin.post("/models/:key/prompts/:version/rollback", async (c) => {
  const key = modelId.parse(c.req.param("key"));
  const version = z.coerce
    .number()
    .int()
    .positive()
    .parse(c.req.param("version"));
  const actor = c.get("owner");
  await sql.begin(async (tx) => {
    await tx`select id from sougpt.models where id=${key} for update`;
    const [v] =
      await tx`select content from sougpt.prompt_versions where model=${key} and id=${version}`;
    if (!v) fail(404, "Prompt version not found");
    await tx`update sougpt.models set system_prompt=${v.content} where id=${key}`;
    await tx`insert into sougpt.prompt_versions(model,content,actor) values(${key},${v.content},${actor})`;
    await tx`insert into sougpt.audit_logs(actor,action,target) values(${actor},'model.prompt_rollback',${key})`;
  });
  return c.json({ ok: true });
});
