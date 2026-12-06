import postgres from "postgres";
import { env } from "./env.ts";

const url = new URL(env.SUPABASE_DB_URL || "postgres://localhost/sougpt");
if (url.hostname.startsWith("supabase_db_")) url.hostname = "db";

// A small pool and one in-flight query per connection suit transaction pooling.
const options = {
  max: 2,
  prepare: false,
  max_pipeline: 1,
  connect_timeout: 5,
  idle_timeout: 15,
  max_lifetime: 300,
  onnotice: () => {},
};
export const sql = postgres(url.href, options);
