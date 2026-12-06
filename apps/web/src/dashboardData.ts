import { queryOptions } from "@tanstack/react-query";
import { z } from "zod";
import { api } from "./data";

export const count = z.int().nonnegative();
export const total = z.union([count, z.string().regex(/^\d+$/)]);
export const date = z
  .string()
  .refine((value) => Number.isFinite(Date.parse(value)));
export const role = z.enum(["owner", "admin", "user"]);

const modelIdentity = z.object({
  id: z.string().min(1),
  label: z.string(),
  available: z.boolean(),
  thinking: z.boolean().optional(),
});
const currentModel = modelIdentity.extend({
  description: z.string(),
  selectable: z.boolean(),
});
const legacyModel = modelIdentity
  .extend({
    provider: z.string().nullable(),
    modelId: z.string(),
  })
  .transform(({ id, label, available, thinking }) => ({
    id,
    label,
    available,
    thinking,
    description: "",
    selectable: available,
  }));
export type Model = z.infer<typeof currentModel>;

const statusSchema = z.object({
  models: z.array(z.union([currentModel, legacyModel])),
  checkout: z.boolean().optional(),
  accountConfigured: z.boolean(),
});

const plan = z.object({
  id: z.string(),
  name: z.string(),
  monthly_requests: count.nullable(),
});
const account = z.object({
  retention: count.nullable(),
  usage: z.array(
    z
      .object({
        day: date,
        model: z.string().min(1),
        requests: count,
        input: total.nullable(),
        output: total.nullable(),
        verified: count,
        reserved: total.nullable(),
      })
      .refine(
        (row) =>
          row.verified <= row.requests &&
          (row.verified === 0 || (row.input !== null && row.output !== null)),
      ),
  ),
  lifetime: count,
  reset: date,
  instructions: z.string(),
  admin: z.boolean(),
});
const currentAccount = account.extend({
  plan: plan.extend({ unlimited_requests: z.boolean() }),
  models: z.array(currentModel),
  role,
});
const legacyAccount = account.extend({
  // The older endpoint returned the full plan and no role or model catalog.
  plan: plan.extend({
    models: z.array(z.string()),
    artifacts: z.boolean(),
    max_file_bytes: count,
  }),
  models: z.undefined().optional(),
  role: z.undefined().optional(),
});

export function decode<T>(
  schema: z.ZodType<T>,
  value: unknown,
  source: string,
): T {
  const result = schema.safeParse(value);
  if (!result.success)
    throw new Error(
      "Data " + source + " dari server tidak lengkap atau tidak valid.",
    );
  return result.data;
}

export async function dashboardRequest<T>(
  path: string,
  schema: z.ZodType<T>,
  source: string,
) {
  return decode(schema, await api<unknown>(path), source);
}

export function decodeAccount(value: unknown) {
  const current = currentAccount.safeParse(value);
  if (current.success) return { ...current.data, version: "current" as const };
  const legacy = decode(legacyAccount, value, "akun");
  const { models, id, name, monthly_requests } = legacy.plan;
  return {
    ...legacy,
    plan: { id, name, monthly_requests, unlimited_requests: false },
    version: "legacy" as const,
    entitledModels: models,
    role: legacy.admin ? ("admin" as const) : ("user" as const),
  };
}
export type AccountData = ReturnType<typeof decodeAccount>;

export const accountQuery = (email: string, token: string) =>
  queryOptions({
    queryKey: ["account", email],
    queryFn: async () => decodeAccount(await api<unknown>("/api/account")),
    enabled: !!token,
  });

export const statusQuery = queryOptions({
  queryKey: ["status"],
  queryFn: () => dashboardRequest("/status", statusSchema, "model"),
});
