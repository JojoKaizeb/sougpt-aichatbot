import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "./data";
type Row = Record<string, unknown>;
export default function Admin() {
  const result = useQuery({
    queryKey: ["admin"],
    queryFn: () => api<Record<string, Row[] | boolean>>("/api/admin"),
  });
  const [msg, set] = useState("");
  async function edit(group: string, row: Row) {
    const initial =
      group === "users"
        ? { suspended: row.suspended }
        : group === "subscriptions"
          ? {
              plan: row.plan || "free",
              expires_at: row.expires_at || new Date().toISOString(),
            }
          : row;
    const s = prompt("Konfigurasi " + group, JSON.stringify(initial, null, 2));
    if (!s) return;
    try {
      await api("/api/admin/" + group + "/" + row.id, "PUT", JSON.parse(s));
      await result.refetch();
      set("Tersimpan");
    } catch (e) {
      set(String(e));
    }
  }
  return (
    <div className="stack">
      {result.error?.message}
      {msg}
      {Object.entries(result.data || {}).map(([key, rows]) => (
        <section key={key}>
          <h3>{key}</h3>
          {Array.isArray(rows)
            ? rows.map((r, i) => (
                <div key={i}>
                  <pre>{JSON.stringify(r, null, 2)}</pre>
                  {["models", "plans", "users"].includes(key) && (
                    <button onClick={() => edit(key, r)}>Edit</button>
                  )}
                  {key === "users" && (
                    <button onClick={() => edit("subscriptions", r)}>
                      Langganan
                    </button>
                  )}
                </div>
              ))
            : String(rows)}
        </section>
      ))}
    </div>
  );
}
