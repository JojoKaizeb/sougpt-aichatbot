import { app } from "./app.ts";

export function handle(request: Request) {
  const url = new URL(request.url);
  // Supabase's public gateway and local edge runtime use different prefixes.
  const prefix = ["/functions/v1/sougpt", "/sougpt"].find(
    (value) => url.pathname === value || url.pathname.startsWith(value + "/"),
  );
  if (!prefix) return app.fetch(request);
  url.pathname = url.pathname.slice(prefix.length) || "/";
  return app.fetch(new Request(url, request));
}
