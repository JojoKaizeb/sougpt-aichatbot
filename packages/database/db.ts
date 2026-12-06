import postgres from "postgres";
import { env } from "../config/env";
export const sql = postgres(env.DATABASE_URL || "postgres://localhost/sougpt", {
  max: 8,
  connection: { search_path: "sougpt,public" },
  onnotice: () => {},
});
