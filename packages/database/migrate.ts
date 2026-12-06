import { readFile } from "node:fs/promises";
import { sql } from "./db";
import { env } from "../config/env";
if (!env.DATABASE_URL) throw new Error("Set DATABASE_URL in apps/api/.env");
try {
  const migration = await readFile(
    new URL("./001_workspace.sql", import.meta.url),
    "utf8",
  );
  await sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(728931)`;
    await tx`create schema if not exists sougpt`;
    await tx`create table if not exists sougpt.migrations(id text primary key)`;
    if (!(await tx`select id from sougpt.migrations where id='001'`).length) {
      await tx.unsafe(migration);
      await tx`insert into sougpt.migrations values ('001')`;
    }
  });
} finally {
  await sql.end();
}
