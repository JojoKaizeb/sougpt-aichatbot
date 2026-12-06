import { EventSourceParserStream } from "eventsource-parser/stream";
import { env } from "./env.ts";
export type Turn = { role: "system" | "user" | "assistant"; content: string };

function visibleText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((block) =>
      (block?.type === "text" || block?.type === "output_text") &&
      typeof block.text === "string"
        ? block.text
        : "",
    )
    .join("");
}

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
      ...(model === env.BANGUNWEB_THINKING_MODEL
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
  let emitted = "";
  let finishReason: string | undefined;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) throw new Error("Provider stream interrupted");
      if (value.data === "[DONE]") {
        if (!emitted.trim())
          throw new Error(
            finishReason === "length"
              ? "Provider reached its token limit before returning an answer"
              : "Provider returned an empty answer",
          );
        return;
      }
      const part = JSON.parse(value.data);
      const hasUsage =
        Number.isSafeInteger(part?.usage?.prompt_tokens) &&
        Number.isSafeInteger(part?.usage?.completion_tokens);
      if (!part || part.error || (!Array.isArray(part.choices) && !hasUsage))
        throw new Error("Invalid provider response");
      const choice = part.choices?.[0];
      finishReason = choice?.finish_reason ?? finishReason;
      let text = visibleText(choice?.delta?.content);
      if (!text && choice?.message) {
        const snapshot = visibleText(choice.message.content);
        // A full message may repeat tokens already delivered in deltas.
        if (snapshot.startsWith(emitted)) text = snapshot.slice(emitted.length);
        else if (!emitted.trim()) text = snapshot;
      }
      if (text) {
        emitted += text;
        yield { type: "text", text } as const;
      }
      if (hasUsage)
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
