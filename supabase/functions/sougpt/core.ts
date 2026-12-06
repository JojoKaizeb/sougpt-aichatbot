import { listModels, publicModel, type Role } from "../_shared/models.ts";
import { createClient } from "@supabase/supabase-js";
import { HTTPException } from "hono/http-exception";
import { env } from "../_shared/env.ts";
import { sql } from "../_shared/db.ts";
export { env, sql };
export type Api = { Variables: { owner: string; admin: boolean; role: Role } };
export const auth =
  env.SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY
    ? createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
        auth: { persistSession: false, autoRefreshToken: false },
        global: {
          fetch: (input, init) => {
            const timeout = AbortSignal.timeout(15_000);
            const signal = init?.signal
              ? AbortSignal.any([init.signal, timeout])
              : timeout;
            return fetch(input, { ...init, signal });
          },
        },
      })
    : null;
export function fail(
  status: 400 | 401 | 403 | 404 | 409 | 429 | 503,
  message: string,
): never {
  throw new HTTPException(status, { message });
}
export async function own(owner: string, id: string) {
  const [row] =
    await sql`select * from sougpt.conversations where owner=${owner} and id=${id}`;
  return row ?? fail(404, "Conversation not found");
}
export async function plan(owner: string) {
  const [p] = await sql`select plans.*,
    coalesce(profiles.request_override, plans.monthly_requests) as monthly_requests,
    coalesce(profiles.token_override, plans.monthly_tokens) as monthly_tokens,
    (profiles.request_override is null and plans.unlimited_requests) as unlimited_requests,
    greatest(date_trunc('month',now()), profiles.quota_reset_at) as quota_start
    from sougpt.profiles join sougpt.plans on plans.id=coalesce(
      (select plan from sougpt.subscriptions where owner=${owner} and expires_at>now()),'free')
    where profiles.id=${owner}`;
  return p;
}
export async function models(role: Role = "user", entitled?: string[]) {
  if (env.SUPABASE_DB_URL)
    return (await listModels()).map((row) => publicModel(row, role, entitled));
  return ["vivace", "moderato"].map((id) => ({
    id,
    label: id === "vivace" ? "Vivace" : "Moderato",
    description: "",
    available: false,
    selectable: false,
    thinking: false,
  }));
}
