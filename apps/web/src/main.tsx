import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import App from "./App";
import { store, client, publicAuth } from "./data";
import "./style.css";
const cache = new QueryClient({
  defaultOptions: { queries: { retry: false, staleTime: 15000 } },
});
if (publicAuth)
  void client().then((c) =>
    c.auth.onAuthStateChange((event, s) => {
      if (event === "SIGNED_OUT") cache.clear();
      const metadata = s?.user.user_metadata;
      const name: unknown =
        metadata?.display_name || metadata?.full_name || metadata?.name;
      store
        .getState()
        .auth(
          s?.access_token || "",
          s?.user.email || "",
          typeof name === "string" ? name.trim().slice(0, 40) : "",
        );
      if (event === "PASSWORD_RECOVERY") location.hash = "reset-password";
    }),
  );
createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={cache}>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </QueryClientProvider>,
);
if ("serviceWorker" in navigator && import.meta.env.PROD)
  navigator.serviceWorker.register("/sw.js").then((r) => {
    r.addEventListener("updatefound", () => {
      const worker = r.installing;
      worker?.addEventListener("statechange", () => {
        if (
          worker.state === "installed" &&
          navigator.serviceWorker.controller &&
          confirm("Pembaruan SouGPT tersedia. Muat ulang?")
        ) {
          navigator.serviceWorker.addEventListener(
            "controllerchange",
            () => location.reload(),
            { once: true },
          );
          worker.postMessage({ type: "SKIP_WAITING" });
        }
      });
    });
  });
