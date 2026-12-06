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
  email: string;
  displayName: string;
  auth: (token: string, email: string, displayName: string) => void;
}>((set) => ({
  token: "",
  email: "",
  displayName: "",
  auth: (token, email, displayName) => set({ token, email, displayName }),
}));
export type Model = {
  id: string;
  label: string;
  thinking?: boolean;
  available: boolean;
  provider: string | null;
  modelId: string;
};
export type Status = {
  models: Model[];
  runtime: string;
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
  const { data, error } = await (await client()).rpc("sougpt_list_conversations", {
    page_offset: offset,
    search_text: search,
  });
  if (error) throw new Error("Riwayat percakapan tidak dapat dimuat.");
  return data as Summary[];
}
