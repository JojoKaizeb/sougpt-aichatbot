import { listModels } from "../../../packages/database/models";
import { createClient } from "@supabase/supabase-js";
import { HTTPException } from "hono/http-exception";
import { env } from "../../../packages/config/env";
import { sql } from "../../../packages/database/db";
export { env, sql };
export type Api = { Variables: { owner: string; admin: boolean } };
export const auth =
  env.SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY
    ? createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
        auth: { persistSession: false, autoRefreshToken: false },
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
    await sql`select * from conversations where owner=${owner} and id=${id}`;
  return row ?? fail(404, "Conversation not found");
}
export async function plan(owner: string) {
  const [p] =
    await sql`select * from plans where id=coalesce((select plan from subscriptions where owner=${owner} and expires_at>now()),'free')`;
  return p;
}
export async function models() {
  const rows = env.DATABASE_URL
    ? await listModels()
    : [
        { id: "vivace", label: "Vivace", provider: "bangunweb", enabled: true },
        { id: "moderato", label: "Moderato", enabled: false },
      ];
  return rows.map((r) => {
    const modelId =
      ("model_id" in r ? r.model_id : "") ||
      (r.id === "vivace" ? env.BANGUNWEB_MODEL : "");
    return {
      id: r.id,
      label: r.label,
      provider: r.provider === "bangunweb" ? "BangunWeb AI Router" : null,
      modelId,
      thinking: !!modelId && modelId === process.env.BANGUNWEB_THINKING_MODEL,
      available: Boolean(
        r.enabled &&
        r.provider === "bangunweb" &&
        modelId &&
        env.BANGUNWEB_API_KEY &&
        auth &&
        env.DATABASE_URL,
      ),
    };
  });
}
