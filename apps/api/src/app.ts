import { Hono } from "hono";
import { cors } from "hono/cors";
import { bodyLimit } from "hono/body-limit";
import { secureHeaders } from "hono/secure-headers";
import { HTTPException } from "hono/http-exception";
import { ZodError, z } from "zod";
import { auth, sql, env, models, fail, type Api } from "./core";
import { generation } from "./generation";
import { workspace } from "./workspace";
import { admin } from "./admin";
import { billingReady, checkout, webhook } from "./billing";
export const app = new Hono<Api>();
app.use(
  "*",
  secureHeaders(),
  cors({
    origin: env.APP_ORIGIN,
    allowHeaders: ["Authorization", "Content-Type"],
    allowMethods: ["GET", "POST", "PATCH", "PUT", "DELETE", "OPTIONS"],
  }),
  bodyLimit({ maxSize: 9 * 1024 * 1024 }),
);
app.use("*", async (c, next) => {
  c.header("Cache-Control", "no-store");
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
    runtime: env.ARTIFACT_RUNTIME_ORIGIN,
    checkout: billingReady(),
    accountConfigured: !!auth && !!env.DATABASE_URL,
  }),
);
app.post("/payment/webhook", async (c) => {
  await webhook(await c.req.text(), c.req.header("stripe-signature") || "");
  return c.json({ received: true });
});
app.use("/api/*", async (c, next) => {
  const header = c.req.header("Authorization") || "";
  if (!header.startsWith("Bearer ")) fail(401, "Sign in required");
  if (!auth || !env.DATABASE_URL)
    fail(503, "Account service is not configured");
  const { data, error } = await auth.auth.getUser(header.slice(7));
  if (error || !data.user) fail(401, "Invalid session");
  await sql`insert into profiles(id) values(${data.user.id}) on conflict do nothing`;
  const [profile] =
    await sql`select role,suspended from profiles where id=${data.user.id}`;
  if (profile.suspended) fail(403, "Account suspended");
  const limited =
    await sql`update profiles set rate_start=case when rate_start<now()-interval '1 minute' then now() else rate_start end,rate_count=case when rate_start<now()-interval '1 minute' then 1 else rate_count+1 end where id=${data.user.id} and (rate_start<now()-interval '1 minute' or rate_count<180) returning id`;
  if (!limited.length) fail(429, "Too many requests");
  c.set("owner", data.user.id);
  c.set("admin", profile.role === "admin");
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
