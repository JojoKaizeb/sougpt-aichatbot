import { config } from "dotenv";
import { z } from "zod";
config({
  path: new URL("../../apps/api/.env", import.meta.url).pathname,
  quiet: true,
});
export const env = z
  .object({
    PORT: z.coerce.number().int().positive().default(3001),
    APP_ORIGIN: z.url().default("http://localhost:5173"),
    ARTIFACT_RUNTIME_ORIGIN: z.url().default("http://localhost:5174"),
    BANGUNWEB_BASE_URL: z
      .enum([
        "https://router.bangunweb.com/v1",
        "https://router-cf.bangunweb.com/v1",
      ])
      .default("https://router.bangunweb.com/v1"),
    BANGUNWEB_API_KEY: z.string().default(""),
    BANGUNWEB_MODEL: z.string().default(""),
    DATABASE_URL: z.string().default(""),
    SUPABASE_URL: z.union([z.url(), z.literal("")]).default(""),
    SUPABASE_SERVICE_ROLE_KEY: z.string().default(""),
  })
  .parse(process.env);
if (
  new URL(env.APP_ORIGIN).origin === new URL(env.ARTIFACT_RUNTIME_ORIGIN).origin
)
  throw new Error("Preview requires an isolated origin");
