import { pgSchema, text, boolean } from "drizzle-orm/pg-core";
import { drizzle } from "drizzle-orm/postgres-js";
import { desc } from "drizzle-orm";
import { sql } from "./db.ts";
const schema = pgSchema("sougpt");
const model = schema.table("models", {
  id: text().primaryKey(),
  label: text().notNull(),
  provider: text(),
  model_id: text(),
  enabled: boolean().notNull(),
});
export const listModels = () =>
  drizzle(sql).select().from(model).orderBy(desc(model.id));
