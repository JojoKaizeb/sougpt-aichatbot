import { createHash } from "node:crypto";
import { expireConversations } from "./retention.ts";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { bodyLimit } from "hono/body-limit";
import { secureHeaders } from "hono/secure-headers";
import { HTTPException } from "hono/http-exception";
import { ZodError, z } from "zod";
import { auth, sql, env, models, fail, type Api } from "./core.ts";
import { privileged } from "../_shared/models.ts";
import { generation } from "./generation.ts";
import { workspace } from "./workspace.ts";
import { admin } from "./admin.ts";
import { billingReady, checkout, webhook } from "./billing.ts";
export const app = new Hono<Api>();
app.use(
  "*",
  secureHeaders(),
  cors({
    origin: env.APP_ORIGIN,
    allowHeaders: ["Authorization", "Content-Type", "apikey", "x-client-info"],
    allowMethods: ["GET", "POST", "PATCH", "PUT", "DELETE", "OPTIONS"],
  }),
  bodyLimit({ maxSize: 9 * 1024 * 1024 }),
);
app.use("*", async (c, next) => {
  c.header("Cache-Control", "no-store");
  const origin = c.req.header("Origin");
  if (origin && origin !== env.APP_ORIGIN)
    return c.json({ error: "Origin not allowed" }, 403);
  await next();
});
app.onError((e, c) => {
  if (e instanceof HTTPException) return c.json({ error: e.message }, e.status);
  if (e instanceof ZodError || e instanceof SyntaxError)
    return c.json({ error: "Invalid request" }, 400);
  return c.json({ error: "Service unavailable" }, 503);
});
app.get("/status", async (c) =>
  c.json({
    models: await models(),
    checkout: billingReady(),
    accountConfigured: !!auth && !!env.SUPABASE_DB_URL,
  }),
);
app.post("/payment/webhook", async (c) => {
  await webhook(await c.req.text(), c.req.header("stripe-signature") || "");
  return c.json({ received: true });
});
app.post("/maintenance/retention", async (c) => {
  const token = /^Bearer ([0-9a-f]{64})$/.exec(
    c.req.header("Authorization") || "",
  )?.[1];
  if (!token || !env.SUPABASE_DB_URL)
    fail(401, "Invalid maintenance credential");
  const digest = createHash("sha256").update(token).digest("hex");
  const [ticket] =
    await sql`delete from sougpt.retention_ticket where slot=1 and digest=${digest} and expires_at>now() returning slot`;
  if (!ticket) fail(401, "Invalid maintenance credential");
  await expireConversations(Date.now() + 100_000);
  return c.body(null, 204);
});
app.use("/api/*", async (c, next) => {
  const header = c.req.header("Authorization") || "";
  if (!header.startsWith("Bearer ")) fail(401, "Sign in required");
  if (!auth || !env.SUPABASE_DB_URL)
    fail(503, "Account service is not configured");
  const { data, error } = await auth.auth.getUser(header.slice(7));
  if (error || !data.user) fail(401, "Invalid session");
  await sql`with new_profile as (
    insert into sougpt.profiles(id) values(${data.user.id}) on conflict do nothing returning id
  )
  insert into sougpt.subscriptions(owner,plan,expires_at)
  select id,'free','9999-12-31T00:00:00Z' from new_profile on conflict(owner) do nothing`;
  const [profile] =
    await sql`select role,suspended from sougpt.profiles where id=${data.user.id}`;
  if (profile.suspended) fail(403, "Account suspended");
  const limited =
    await sql`update sougpt.profiles set rate_start=case when rate_start<now()-interval '1 minute' then now() else rate_start end,rate_count=case when rate_start<now()-interval '1 minute' then 1 else rate_count+1 end where id=${data.user.id} and (rate_start<now()-interval '1 minute' or rate_count<180) returning id`;
  if (!limited.length) fail(429, "Too many requests");
  c.set("owner", data.user.id);
  c.set("role", profile.role);
  c.set("admin", privileged(profile.role));
  await next();
});
app.route("/api", workspace);
app.route("/api/conversations", generation);
app.route("/api/admin", admin);
app.post("/api/checkout", async (c) =>
  c.json(
    await checkout(
      c.get("owner"),
      z.enum(["plus", "pro"]).parse((await c.req.json()).plan),
    ),
  ),
);
