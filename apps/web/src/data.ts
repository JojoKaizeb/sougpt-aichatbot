import { create } from "zustand";
import type { Message, Source } from "../../../packages/contracts";
export const publicAuth = Boolean(
  import.meta.env.VITE_SUPABASE_URL && import.meta.env.VITE_SUPABASE_ANON_KEY,
);
export const base = publicAuth
  ? new URL("/functions/v1/sougpt", import.meta.env.VITE_SUPABASE_URL).href
  : "";
export const store = create<{
  token: string;
  authReady: boolean;
  email: string;
  displayName: string;
  auth: (token: string, email: string, displayName: string) => void;
}>((set) => ({
  token: "",
  authReady: !publicAuth,
  email: "",
  displayName: "",
  auth: (token, email, displayName) =>
    set({ token, email, displayName, authReady: true }),
}));
export type Model = {
  id: string;
  label: string;
  thinking?: boolean;
  available: boolean;
  description: string;
  selectable: boolean;
};
export type AccountData = {
  retention: number | null;
  plan: {
    id: string;
    name: string;
    monthly_requests: number | null;
    unlimited_requests: boolean;
  };
  usage: {
    day: string;
    model: string;
    requests: number;
    input: string | null;
    output: string | null;
    verified: number;
    reserved: string;
  }[];
  lifetime: number;
  reset: string;
  instructions: string;
  admin: boolean;
  role: "owner" | "admin" | "user";
  models: Model[];
};
export type Status = {
  models: Model[];
  checkout: boolean;
  accountConfigured: boolean;
};
export type Summary = { id: string; title: string; updated_at: string };
export type Version = {
  artifact: string;
  message: string;
  version: number;
  source: Source;
  created_at: string;
};
export type Chat = {
  title: string;
  instructions: string;
  messages: Message[];
  versions: Version[];
};
export async function api<T>(
  path: string,
  method = "GET",
  body?: unknown,
): Promise<T> {
  if (!publicAuth) throw new Error("Layanan akun belum terhubung.");
  const token = store.getState().token;
  const r = await fetch(base + path, {
    method,
    headers: {
      ...(body ? { "Content-Type": "application/json" } : {}),
      ...(token ? { Authorization: "Bearer " + token } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!r.ok)
    throw new Error(
      (await r.json().catch(() => ({}))).error || "Layanan tidak tersedia",
    );
  return r.json();
}
export const client = async () => (await import("./supabase")).client;

export async function listConversations(offset: number, search: string) {
  const { data, error } = await (
    await client()
  ).rpc("sougpt_list_conversations", {
    page_offset: offset,
    search_text: search,
  });
  if (error) throw new Error("Riwayat percakapan tidak dapat dimuat.");
  return data as Summary[];
}
