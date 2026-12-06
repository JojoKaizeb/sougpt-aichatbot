import { z } from "zod";
export const id = z.uuid();
export const artifact = z
  .object({
    title: z.string().min(1).max(120),
    type: z.enum(["html", "react", "markdown", "code", "svg", "mermaid"]),
    entrypoint: z.string().max(120),
    files: z.record(z.string().regex(/^[\w.-]+$/), z.string().max(250000)),
    artifactId: id.optional(),
    baseVersion: z.number().int().positive().optional(),
  })
  .refine(
    (x) =>
      Object.hasOwn(x.files, x.entrypoint) && Object.keys(x.files).length <= 24,
    "Invalid files",
  );
export type Source = z.infer<typeof artifact>;
export function readArtifactSource(value: unknown): unknown {
  // Earlier writes could encode an Artifact's JSON object as a JSON string.
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}
export const send = z.object({
  requestId: id,
  model: z.enum(["vivace", "moderato"]),
  parent: id.nullable(),
  regenerate: z.boolean().default(false),
  thinking: z.boolean().default(false),
  text: z.string().trim().max(24000),
  attachments: z.array(id).max(5).default([]),
});
export type Message = {
  id: string;
  parent: string | null;
  role: "user" | "assistant";
  content: string;
  state: string;
  reasoning_summary?: string | null;
  reasoning_ms?: number | null;
};
export function branch<T extends { id: string; parent: string | null }>(
  messages: T[],
  leaf: string | null,
) {
  const byId = new Map(messages.map((m) => [m.id, m]));
  const seen = new Set<string>();
  const result: T[] = [];
  while (leaf) {
    const m = byId.get(leaf);
    if (!m || seen.has(leaf)) throw new Error("Invalid message ancestry");
    seen.add(leaf);
    result.push(m);
    leaf = m.parent;
  }
  return result.reverse();
}
