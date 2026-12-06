import { Hono } from "hono";
import { z } from "zod";
import { sql, fail, env, type Api } from "./core.ts";
export const admin = new Hono<Api>();
admin.use("*", async (c, next) => {
  if (!c.get("admin")) fail(403, "Administrator access required");
  await next();
});
admin.get("/", async (c) =>
  c.json({
    models: await sql`select * from sougpt.models order by id`,
    plans: await sql`select * from sougpt.plans order by id`,
    users:
      await sql`select p.id,p.role,p.suspended,s.plan,s.expires_at from sougpt.profiles p left join sougpt.subscriptions s on s.owner=p.id order by p.created_at desc limit 100`,
    usage:
      await sql`select model,count(*) as requests,sum(input_tokens) as input,sum(output_tokens) as output from sougpt.usage_events group by model`,
    errors:
      await sql`select state,count(*) from sougpt.messages where state in ('cancelled','failed') group by state`,
    audit:
      await sql`select * from sougpt.audit_logs order by id desc limit 100`,
    providerConfigured: !!env.BANGUNWEB_API_KEY,
  }),
);
admin.put("/:group/:key", async (c) => {
  const group = c.req.param("group"),
    key = c.req.param("key"),
    body = await c.req.json();
  await sql.begin(async (tx) => {
    if (group === "models") {
      z.enum(["vivace", "moderato"]).parse(key);
      const m = z
        .object({
          enabled: z.boolean(),
          model_id: z.string().trim().max(150),
          provider: z.enum(["bangunweb"]).nullable(),
        })
        .parse(body);
      if (
        m.enabled &&
        (!m.provider ||
          !(m.model_id || (key === "vivace" && env.BANGUNWEB_MODEL)) ||
          !env.BANGUNWEB_API_KEY)
      )
        fail(400, "Configure provider and model first");
      await tx`update sougpt.models set enabled=${m.enabled},model_id=${m.model_id},provider=${m.provider} where id=${key}`;
    } else if (group === "plans") {
      const p = z
        .object({
          name: z.string().min(1).max(50),
          monthly_requests: z.number().int().nonnegative().nullable(),
          monthly_tokens: z.coerce.number().int().nonnegative().nullable(),
          max_file_bytes: z.number().int().min(0).max(8388608),
          artifacts: z.boolean(),
          models: z.array(z.enum(["vivace", "moderato"])),
          price_minor: z.number().int().nonnegative().nullable(),
          currency: z.string().length(3).nullable(),
          interval_months: z.number().int().positive().nullable(),
        })
        .parse(body);
      z.enum(["free", "plus", "pro"]).parse(key);
      await tx`update sougpt.plans set ${tx(p)} where id=${key}`;
    } else if (group === "users") {
      const user = z.uuid().parse(key);
      const { suspended } = z.object({ suspended: z.boolean() }).parse(body);
      if (user === c.get("owner")) fail(400, "Cannot suspend yourself");
      await tx`update sougpt.profiles set suspended=${suspended} where id=${user}`;
    } else if (group === "subscriptions") {
      const user = z.uuid().parse(key),
        s = z
          .object({
            plan: z.enum(["free", "plus", "pro"]),
            expires_at: z.iso.datetime(),
          })
          .parse(body);
      await tx`insert into sougpt.subscriptions(owner,plan,expires_at) values(${user},${s.plan},${s.expires_at}) on conflict(owner) do update set plan=excluded.plan,expires_at=excluded.expires_at,provider_subscription=null`;
    } else fail(404, "Unknown resource");
    await tx`insert into sougpt.audit_logs(actor,action,target) values(${c.get("owner")},${group + ".update"},${key})`;
  });
  return c.json({ ok: true });
});
