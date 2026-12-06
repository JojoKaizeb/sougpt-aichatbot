import process from "node:process";
import { z } from "zod";

const origin = z.url().transform((value) => new URL(value).origin);
export const env = z
  .object({
    APP_ORIGIN: origin.default("http://localhost:5173"),
    ARTIFACT_RUNTIME_ORIGIN: origin.default("http://localhost:5174"),
    BANGUNWEB_BASE_URL: z
      .enum([
        "https://router.bangunweb.com/v1",
        "https://router-cf.bangunweb.com/v1",
      ])
      .default("https://router.bangunweb.com/v1"),
    BANGUNWEB_API_KEY: z.string().default(""),
    BANGUNWEB_MODEL: z.string().default(""),
    BANGUNWEB_THINKING_MODEL: z.string().default(""),
    SUPABASE_DB_URL: z.string().default(""),
    SUPABASE_URL: z.union([z.url(), z.literal("")]).default(""),
    SUPABASE_SERVICE_ROLE_KEY: z.string().default(""),
    PAYMENT_PROVIDER: z.string().default(""),
    PAYMENT_SECRET_KEY: z.string().default(""),
    PAYMENT_WEBHOOK_SECRET: z.string().default(""),
    STRIPE_PRICE_PLUS: z.string().default(""),
    STRIPE_PRICE_PRO: z.string().default(""),
  })
  .parse(process.env);

if (env.APP_ORIGIN === env.ARTIFACT_RUNTIME_ORIGIN)
  throw new Error("Preview requires an isolated origin");
