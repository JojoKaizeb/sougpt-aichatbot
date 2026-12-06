import { EventSourceParserStream } from "eventsource-parser/stream";
import type { resolveModel } from "./models.ts";
export type Turn = { role: "system" | "user" | "assistant"; content: string };
type Provider = NonNullable<Awaited<ReturnType<typeof resolveModel>>> & {
  strictModel?: boolean;
};
type Part =
  | { type: "text"; text: string }
  | { type: "reasoning"; text: string }
  | { type: "usage"; input: number; output: number }
  | { type: "finish"; reason: string };

function visibleText(
  content: unknown,
  types = ["text", "output_text"],
): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((block) =>
      types.includes(block?.type) && typeof block.text === "string"
        ? block.text
        : "",
    )
    .join("");
}

function displayableSummary(message: Record<string, unknown> | undefined) {
  return (
    visibleText(message?.reasoning_summary, [
      "summary_text",
      "reasoning_summary",
    ]) ||
    (Array.isArray(message?.reasoning_details)
      ? message.reasoning_details
          .filter(
            (part) =>
              part?.type === "reasoning.summary" &&
              typeof part.summary === "string",
          )
          .map((part) => part.summary)
          .join("")
      : "")
  );
}

async function* providerData(response: Response) {
  if (response.headers.get("content-type")?.includes("application/json")) {
    yield await response.text();
    return;
  }
  const reader = response
    .body!.pipeThrough(new TextDecoderStream())
    .pipeThrough(new EventSourceParserStream())
    .getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      yield value.data;
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

export async function* complete(
  provider: Provider,
  messages: Turn[],
  signal: AbortSignal,
  thinking = false,
  outputLimit = provider.outputLimit,
): AsyncGenerator<Part> {
  const { reasoning_effort, output_parameter, ...parameters } =
    provider.parameters;
  const tokenParameter =
    output_parameter ||
    (provider.provider === "groq" || provider.provider === "openrouter"
      ? "max_completion_tokens"
      : "max_tokens");
  const reasoning =
    provider.mode === "bangunweb"
      ? { thinking: { type: thinking ? "enabled" : "disabled" } }
      : provider.mode === "effort" && thinking
        ? provider.provider === "openrouter"
          ? { reasoning: { effort: reasoning_effort || "medium" } }
          : { reasoning_effort: reasoning_effort || "medium" }
        : {};
  const res = await fetch(provider.endpoint, {
    method: "POST",
    redirect: "error",
    signal,
    headers: {
      Authorization: "Bearer " + provider.key,
      "Content-Type": "application/json",
      Accept: "text/event-stream",
      ...(provider.strictModel && provider.provider === "bangunweb"
        ? { "x-bwr-substitute": "off" }
        : {}),
    },
    body: JSON.stringify({
      model: provider.model,
      messages,
      ...parameters,
      ...reasoning,
      stream: true,
      ...(outputLimit ? { [tokenParameter]: outputLimit } : {}),
      ...(provider.includeUsage
        ? { stream_options: { include_usage: true } }
        : {}),
    }),
  });
  if (!res.ok || !res.body) {
    await res.body?.cancel().catch(() => {});
    throw new Error(
      (
        {
          401: "Provider credentials are invalid",
          402: "Provider balance is insufficient",
          429: "Provider rate limit reached",
        } as Record<number, string>
      )[res.status] || "Provider unavailable",
    );
  }

  let emitted = "",
    summary = "",
    finishReason = "",
    marker = false;
  for await (const data of providerData(res)) {
    if (data === "[DONE]") {
      marker = true;
      break;
    }
    const part = JSON.parse(data);
    const usage = part?.usage || part?.x_groq?.usage;
    const input = usage?.prompt_tokens ?? usage?.input_tokens;
    const output = usage?.completion_tokens ?? usage?.output_tokens;
    const hasUsage =
      Number.isSafeInteger(input) &&
      input >= 0 &&
      input <= 2147483647 &&
      Number.isSafeInteger(output) &&
      output >= 0 &&
      output <= 2147483647;
    if (!part || part.error || (!Array.isArray(part.choices) && !hasUsage))
      throw new Error("Invalid provider response");
    const choice = part.choices?.[0];
    if (typeof choice?.finish_reason === "string")
      finishReason = choice.finish_reason;
    let text = visibleText(choice?.delta?.content);
    if (!text && choice?.message) {
      const snapshot = visibleText(choice.message.content);
      if (snapshot.startsWith(emitted)) text = snapshot.slice(emitted.length);
      else if (!emitted.trim()) text = snapshot;
    }
    // Raw chain-of-thought and encrypted provider fields are never forwarded.
    if (provider.mode !== "off") {
      const snapshot = displayableSummary(choice?.message);
      const delta =
        displayableSummary(choice?.delta) ||
        (snapshot.startsWith(summary) ? snapshot.slice(summary.length) : "");
      if (delta && summary.length < 32000) {
        const visible = delta.slice(0, 32000 - summary.length);
        summary += visible;
        yield { type: "reasoning", text: visible };
      }
    }
    if (text) {
      emitted += text;
      yield { type: "text", text };
    }
    if (hasUsage) yield { type: "usage", input, output };
  }
  signal.throwIfAborted();
  if (!marker && !finishReason) throw new Error("Provider stream interrupted");
  if (["max_tokens", "max_output_tokens", "token_limit"].includes(finishReason))
    finishReason = "length";
  if (
    ["eos", "end_turn", "stop_sequence", "complete", "completed"].includes(
      finishReason,
    )
  )
    finishReason = "stop";
  if (!emitted.trim())
    throw new Error(
      finishReason === "length"
        ? "Provider reached its token limit before returning an answer"
        : "Provider returned an empty answer",
    );
  yield { type: "finish", reason: finishReason || "stop" };
}
