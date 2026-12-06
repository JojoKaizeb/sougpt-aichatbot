import { z } from "zod";
import { sql } from "./db.ts";
import { env } from "./env.ts";

export type Role = "owner" | "admin" | "user";
export const privileged = (role: Role) => role === "owner" || role === "admin";
export const modelId = z.enum(["vivace", "moderato"]);
export const providers = z.enum([
  "bangunweb",
  "groq",
  "openrouter",
  "compatible",
]);
export const reasoningModes = z.enum([
  "legacy",
  "off",
  "summary",
  "bangunweb",
  "effort",
]);
export const parameters = z
  .object({
    temperature: z.number().min(0).max(2).optional(),
    top_p: z.number().min(0).max(1).optional(),
    frequency_penalty: z.number().min(-2).max(2).optional(),
    presence_penalty: z.number().min(-2).max(2).optional(),
    reasoning_effort: z.enum(["low", "medium", "high"]).optional(),
    output_parameter: z
      .enum(["max_tokens", "max_completion_tokens"])
      .optional(),
  })
  .strict();
export const presets = {
  bangunweb: env.BANGUNWEB_BASE_URL,
  groq: "https://api.groq.com/openai/v1",
  openrouter: "https://openrouter.ai/api/v1",
  compatible: "",
} as const;

const trustedHosts = new Set([
  "router.bangunweb.com",
  "router-cf.bangunweb.com",
  "api.groq.com",
  "openrouter.ai",
  "api.openai.com",
  ...env.PROVIDER_ALLOWED_HOSTS.split(",")
    .map((host) => host.trim().toLowerCase())
    .filter((host) => /^(?:[a-z0-9-]+\.)+[a-z][a-z0-9-]*$/.test(host)),
]);

export function providerEndpoint(base: string) {
  let url: URL;
  try {
    url = new URL(base);
  } catch {
    return null;
  }
  if (
    url.protocol !== "https:" ||
    !trustedHosts.has(url.hostname) ||
    url.port ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  )
    return null;
  url.pathname = url.pathname.replace(/\/+$/, "") + "/chat/completions";
  return url;
}

export type ModelRow = {
  id: z.infer<typeof modelId>;
  label: string;
  description: string;
  provider: z.infer<typeof providers> | null;
  model_id: string | null;
  base_url: string | null;
  credential_id: string | null;
  enabled: boolean;
  system_prompt: string;
  generation_parameters: z.infer<typeof parameters>;
  max_output_tokens: number | null;
  context_window: number | null;
  reasoning_mode: z.infer<typeof reasoningModes>;
  include_usage: boolean;
};

export const listModels = () =>
  sql<ModelRow[]>`select * from sougpt.models order by id desc`;
export const baseFor = (row: ModelRow) =>
  row.base_url || (row.provider ? presets[row.provider] : "");

export function modelConfig(row: ModelRow) {
  const endpoint = providerEndpoint(baseFor(row));
  const upstream =
    row.model_id ||
    (row.id === "vivace" && row.provider === "bangunweb"
      ? env.BANGUNWEB_MODEL
      : "");
  const fallbackKey =
    row.provider === "bangunweb" &&
    endpoint?.origin === new URL(env.BANGUNWEB_BASE_URL).origin
      ? env.BANGUNWEB_API_KEY
      : "";
  const mode =
    row.reasoning_mode === "legacy"
      ? row.provider === "bangunweb" &&
        upstream &&
        upstream === env.BANGUNWEB_THINKING_MODEL
        ? "bangunweb"
        : "off"
      : row.reasoning_mode;
  return {
    endpoint,
    upstream,
    fallbackKey,
    mode,
    configured: !!(
      row.provider &&
      endpoint &&
      upstream &&
      (row.credential_id || fallbackKey)
    ),
  };
}

export function modelAccess(row: ModelRow, role: Role, plan?: string[]) {
  const { configured } = modelConfig(row);
  return (
    configured &&
    (row.enabled ? !plan || plan.includes(row.id) : privileged(role))
  );
}

export function publicModel(row: ModelRow, role: Role, plan?: string[]) {
  const config = modelConfig(row);
  return {
    id: row.id,
    label: row.label,
    description: row.description,
    available: row.enabled,
    selectable: modelAccess(row, role, plan),
    thinking: config.mode !== "off",
  };
}

export async function resolveModel(row: ModelRow) {
  const config = modelConfig(row);
  if (!config.configured || !config.endpoint) return null;
  let key = config.fallbackKey;
  if (row.credential_id) {
    const [secret] =
      await sql`select decrypted_secret from vault.decrypted_secrets where id=${row.credential_id}`;
    key = secret?.decrypted_secret || "";
  }
  if (!key) return null;
  return {
    endpoint: config.endpoint,
    model: config.upstream,
    key,
    provider: row.provider,
    mode: config.mode,
    outputLimit: row.max_output_tokens,
    parameters: row.generation_parameters,
    includeUsage: row.include_usage,
  };
}
