import { z } from "zod";
import { api } from "./data";
import { count, date, decode, role, total } from "./dashboardData";

const usage = z.object({
  id: z.string(),
  requests: total,
  input: total.nullable(),
  output: total.nullable(),
});
const activity = z.object({
  action: z.string(),
  target: z.string(),
  created_at: date,
});
const overview = z.object({
  totals: z.object({ users: count, active: count }),
  usage: z.array(usage),
  plans: z.array(z.object({ id: z.string(), users: count })),
  recent: z.array(z.object({ id: z.string(), day: date, requests: count })),
  activity: z.array(activity),
});
const legacyOverview = z.object({
  totals: z.undefined().optional(),
  models: z.array(z.unknown()),
  plans: z.array(z.unknown()),
  users: z.array(z.unknown()),
  errors: z.array(z.unknown()),
  usage: z.array(usage.omit({ id: true }).extend({ model: z.string() })),
  audit: z.array(activity),
  providerConfigured: z.boolean(),
});

export function decodeAdminOverview(value: unknown) {
  const current = overview.safeParse(value);
  if (current.success) return { ...current.data, version: "current" as const };
  const legacy = decode(legacyOverview, value, "administrasi");
  return {
    version: "legacy" as const,
    usage: legacy.usage.map(({ model, ...row }) => ({ id: model, ...row })),
    activity: legacy.audit,
  };
}

export type AdminOverview = ReturnType<typeof decodeAdminOverview>;
export const getAdminOverview = async () =>
  decodeAdminOverview(await api<unknown>("/api/admin"));

const user = z.object({
  id: z.string(),
  email: z.string().nullable(),
  name: z.string(),
  created_at: date,
  role,
  suspended: z.boolean(),
  plan: z.string(),
  expires_at: date.nullable(),
  requests: count,
  input: total.nullable(),
  output: total.nullable(),
  request_override: count.nullable(),
  token_override: total.nullable(),
});
const plan = z.object({
  id: z.string(),
  name: z.string(),
  monthly_requests: count.nullable(),
  unlimited_requests: z.boolean(),
  monthly_tokens: total.nullable(),
  max_file_bytes: count,
  artifacts: z.boolean(),
  models: z.array(z.string()),
  price_minor: count.nullable(),
  currency: z.string().nullable(),
  interval_months: count.nullable(),
});
const model = z.object({
  id: z.string(),
  label: z.string(),
  description: z.string(),
  provider: z.string().nullable(),
  model_id: z.string().nullable(),
  base_url: z.string().nullable(),
  enabled: z.boolean(),
  credential: z.string().nullable(),
  system_prompt: z.string(),
  generation_parameters: z.record(
    z.string(),
    z.union([z.string(), z.number()]),
  ),
  max_output_tokens: count.nullable(),
  context_window: count.nullable(),
  reasoning_mode: z.string(),
  include_usage: z.boolean(),
});
export const adminUsers = z.object({ users: z.array(user), next: z.boolean() });
export const adminPlans = z.array(plan);
export const adminModels = z.object({
  models: z.array(model),
  presets: z.record(z.string(), z.string()),
});
export const promptVersions = z.array(
  z.object({ id: total.transform(String), created_at: date }),
);
export type User = z.infer<typeof user>;
export type Plan = z.infer<typeof plan>;
export type AdminModel = z.infer<typeof model>;
