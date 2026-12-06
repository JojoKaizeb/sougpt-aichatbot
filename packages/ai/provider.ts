import { EventSourceParserStream } from "eventsource-parser/stream";
import { env } from "../config/env";
export type Turn = { role: "system" | "user" | "assistant"; content: string };
export async function* complete(
  model: string,
  messages: Turn[],
  signal: AbortSignal,
  thinking = false,
) {
  const res = await fetch(env.BANGUNWEB_BASE_URL + "/chat/completions", {
    method: "POST",
    redirect: "error",
    signal,
    headers: {
      Authorization: "Bearer " + env.BANGUNWEB_API_KEY,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model,
      messages,
      ...(model === process.env.BANGUNWEB_THINKING_MODEL
        ? { thinking: { type: thinking ? "enabled" : "disabled" } }
        : {}),
      stream: true,
      max_tokens: 4096,
      stream_options: { include_usage: true },
    }),
  });
  if (!res.ok || !res.body)
    throw new Error(
      (
        {
          401: "Provider credentials are invalid",
          402: "Provider balance is insufficient",
          429: "Provider rate limit reached",
        } as Record<number, string>
      )[res.status] || "Provider unavailable",
    );
  const reader = res.body
    .pipeThrough(new TextDecoderStream())
    .pipeThrough(new EventSourceParserStream())
    .getReader();
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) throw new Error("Provider stream interrupted");
      if (value.data === "[DONE]") return;
      const part = JSON.parse(value.data);
      if (part.error || !Array.isArray(part.choices))
        throw new Error("Invalid provider response");
      const delta = part.choices[0]?.delta?.content;
      if (typeof delta === "string")
        yield { type: "text", text: delta } as const;
      if (
        Number.isSafeInteger(part.usage?.prompt_tokens) &&
        Number.isSafeInteger(part.usage?.completion_tokens)
      )
        yield {
          type: "usage",
          input: Number(part.usage.prompt_tokens),
          output: Number(part.usage.completion_tokens),
        } as const;
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}
