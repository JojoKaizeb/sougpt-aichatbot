import { serve } from "@hono/node-server";
import { app } from "./app";
import { env } from "./core";
serve({ fetch: app.fetch, port: env.PORT });
import { expireConversations } from "./retention";
if (env.DATABASE_URL) {
  let cleaning = false;
  const clean = async () => {
    if (cleaning) return;
    cleaning = true;
    try {
      await expireConversations();
    } catch {
      console.warn("Retention cleanup unavailable");
    } finally {
      cleaning = false;
    }
  };
  void clean();
  setInterval(clean, 3600000).unref();
}
