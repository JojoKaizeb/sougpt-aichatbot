import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { sql, fail, env } from "./core";
const price = (plan: string) =>
  process.env["STRIPE_PRICE_" + plan.toUpperCase()];
export const billingReady = () =>
  process.env.PAYMENT_PROVIDER === "stripe" &&
  !!process.env.PAYMENT_SECRET_KEY &&
  !!process.env.PAYMENT_WEBHOOK_SECRET;
async function stripe(path: string, data?: URLSearchParams) {
  const res = await fetch("https://api.stripe.com/v1/" + path, {
    method: data ? "POST" : "GET",
    headers: { Authorization: "Bearer " + process.env.PAYMENT_SECRET_KEY },
    body: data,
    redirect: "error",
    signal: AbortSignal.timeout(12000),
  });
  if (!res.ok) fail(503, "Payment service unavailable");
  return res.json();
}
export async function checkout(owner: string, plan: string) {
  if (!billingReady() || !price(plan)) fail(503, "Checkout unavailable");
  const params = new URLSearchParams({
    mode: "subscription",
    "line_items[0][price]": price(plan)!,
    "line_items[0][quantity]": "1",
    "subscription_data[metadata][owner]": owner,
    success_url: env.APP_ORIGIN,
    cancel_url: env.APP_ORIGIN,
  });
  return { url: (await stripe("checkout/sessions", params)).url };
}
export function verifySignature(
  raw: string,
  header: string,
  secret: string,
  now = Date.now(),
) {
  const bits = header.split(","),
    time = bits.find((s) => s.startsWith("t="))?.slice(2);
  if (!time || !/^\d+$/.test(time) || Math.abs(now / 1000 - Number(time)) > 300)
    return false;
  const digest = createHmac("sha256", secret)
    .update(time + "." + raw)
    .digest();
  return bits
    .filter((s) => /^v1=[0-9a-f]{64}$/.test(s))
    .some((s) => timingSafeEqual(digest, Buffer.from(s.slice(3), "hex")));
}
export async function webhook(raw: string, header: string) {
  if (!billingReady()) fail(503, "Payments unavailable");
  if (!verifySignature(raw, header, process.env.PAYMENT_WEBHOOK_SECRET!))
    fail(401, "Invalid webhook signature");
  const event = JSON.parse(raw);
  if (
    ![
      "customer.subscription.created",
      "customer.subscription.updated",
      "customer.subscription.deleted",
    ].includes(event.type)
  )
    return;
  const sid = z
    .string()
    .regex(/^sub_[a-zA-Z0-9]+$/)
    .parse(event.data.object.id);
  await sql.begin(async (tx) => {
    const [insert] =
      await tx`insert into payment_events(id,provider) values(${event.id},'stripe') on conflict do nothing returning id`;
    if (!insert) return;
    const owner = z.uuid().parse(event.data.object.metadata.owner);
    await tx`select id from profiles where id=${owner} for update`;
    const sub = await stripe("subscriptions/" + sid),
      item = sub.items?.data?.[0];
    if (sub.metadata?.owner !== owner) fail(400, "Invalid subscription owner");
    const plan = ["plus", "pro"].find(
      (p) => price(p) && price(p) === item?.price?.id,
    );
    if (!plan || !["active", "trialing"].includes(sub.status)) {
      await tx`delete from subscriptions where owner=${owner} and provider_subscription=${sid}`;
      return;
    }
    const end = new Date(
      (item.current_period_end ?? sub.current_period_end) * 1000,
    );
    await tx`insert into subscriptions(owner,plan,expires_at,provider_subscription) values(${owner},${plan},${end},${sid}) on conflict(owner) do update set plan=excluded.plan,expires_at=excluded.expires_at,provider_subscription=excluded.provider_subscription`;
  });
}
