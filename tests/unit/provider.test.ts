import { afterEach, expect, test, vi } from "vitest";
import { complete } from "../../supabase/functions/_shared/provider";

const encoder = new TextEncoder();
const frame = (data: object | "[DONE]") =>
  "data: " + (data === "[DONE]" ? data : JSON.stringify(data)) + "\n\n";

function upstream() {
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const cancelled = vi.fn();
  const body = new ReadableStream<Uint8Array>({
    start(stream) {
      controller = stream;
    },
    cancel: cancelled,
  });
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(
      new Response(body, {
        headers: { "Content-Type": "text/event-stream" },
      }),
    ),
  );
  return { controller, cancelled };
}

const provider: Parameters<typeof complete>[0] = {
  endpoint: new URL("https://api.groq.com/openai/v1/chat/completions"),
  model: "fixture-model",
  key: "fixture-only",
  provider: "groq",
  mode: "off",
  outputLimit: null,
  parameters: {},
  includeUsage: true,
};
const completion = (mode: typeof provider.mode = "off") =>
  complete(
    { ...provider, mode },
    [{ role: "user", content: "Hello" }],
    new AbortController().signal,
  );

afterEach(() => vi.unstubAllGlobals());

test("emits a split text delta before final usage and ignores reasoning and empty deltas", async () => {
  const { controller, cancelled } = upstream();
  const stream = completion();
  const first = stream.next();
  controller.enqueue(
    encoder.encode(
      frame({
        choices: [{ delta: { reasoning_content: "private", content: "" } }],
      }),
    ),
  );
  const textFrame = frame({ choices: [{ delta: { content: "Hai!" } }] });
  controller.enqueue(encoder.encode(textFrame.slice(0, 20)));
  controller.enqueue(encoder.encode(textFrame.slice(20)));
  await expect(first).resolves.toMatchObject({
    value: { type: "text", text: "Hai!" },
  });

  controller.enqueue(
    encoder.encode(
      frame({ choices: [{ delta: {}, finish_reason: "stop" }] }) +
        frame({
          choices: [],
          usage: { prompt_tokens: 21, completion_tokens: 4 },
        }) +
        frame("[DONE]"),
    ),
  );
  await expect(stream.next()).resolves.toMatchObject({
    value: { type: "usage", input: 21, output: 4 },
  });
  await expect(stream.next()).resolves.toMatchObject({
    value: { type: "finish", reason: "stop" },
  });
  await expect(stream.next()).resolves.toMatchObject({ done: true });
  expect(cancelled).toHaveBeenCalledOnce();
});

test("extracts only visible blocks and emits the missing suffix of a final message once", async () => {
  const { controller } = upstream();
  const stream = completion();
  controller.enqueue(
    encoder.encode(
      frame({
        choices: [
          {
            delta: {
              content: [
                { type: "reasoning", text: "private" },
                { type: "text", text: "Hello" },
              ],
            },
          },
        ],
      }) +
        frame({
          choices: [
            { message: { content: "Hello world!" }, finish_reason: "stop" },
          ],
        }) +
        frame({ choices: [{ message: { content: "Hello world!" } }] }) +
        frame("[DONE]"),
    ),
  );
  await expect(stream.next()).resolves.toMatchObject({
    value: { type: "text", text: "Hello" },
  });
  await expect(stream.next()).resolves.toMatchObject({
    value: { type: "text", text: " world!" },
  });
  await expect(stream.next()).resolves.toMatchObject({
    value: { type: "finish", reason: "stop" },
  });
  await expect(stream.next()).resolves.toMatchObject({ done: true });
});

test("extracts a visible final message after a reasoning-only prefix", async () => {
  const { controller } = upstream();
  controller.enqueue(
    encoder.encode(
      frame({ choices: [{ delta: { reasoning_content: "private" } }] }) +
        frame({ choices: [{ message: { content: "Final answer" } }] }) +
        frame("[DONE]"),
    ),
  );
  const stream = completion();
  await expect(stream.next()).resolves.toMatchObject({
    value: { type: "text", text: "Final answer" },
  });
  await expect(stream.next()).resolves.toMatchObject({
    value: { type: "finish", reason: "stop" },
  });
  await expect(stream.next()).resolves.toMatchObject({ done: true });
});

test.each([
  ["stop", "Provider returned an empty answer"],
  ["length", "Provider reached its token limit before returning an answer"],
])(
  "reports an empty %s completion after yielding its usage",
  async (finishReason, error) => {
    const { controller } = upstream();
    controller.enqueue(
      encoder.encode(
        frame({
          choices: [
            {
              delta: { content: null, reasoning_content: "private" },
              finish_reason: finishReason,
            },
          ],
        }) +
          frame({ usage: { prompt_tokens: 21, completion_tokens: 3394 } }) +
          frame("[DONE]"),
      ),
    );
    const stream = completion();
    await expect(stream.next()).resolves.toMatchObject({
      value: { type: "usage", input: 21, output: 3394 },
    });
    await expect(stream.next()).rejects.toThrow(error);
  },
);

test("still reports an interrupted stream when the closing marker is missing", async () => {
  const { controller } = upstream();
  controller.enqueue(
    encoder.encode(frame({ choices: [{ delta: { content: "Partial" } }] })),
  );
  controller.close();
  const stream = completion();
  await expect(stream.next()).resolves.toMatchObject({
    value: { type: "text", text: "Partial" },
  });
  await expect(stream.next()).rejects.toThrow("Provider stream interrupted");
});

test("keeps documented reasoning summaries separate and reports a truncated answer after final usage", async () => {
  const { controller } = upstream();
  const stream = completion("summary");
  controller.enqueue(
    encoder.encode(
      frame({
        choices: [
          {
            delta: {
              reasoning_content: "internal",
              reasoning_summary: "Reviewing the inputs.",
            },
          },
        ],
      }),
    ),
  );
  await expect(stream.next()).resolves.toMatchObject({
    value: { type: "reasoning", text: "Reviewing the inputs." },
  });
  controller.enqueue(
    encoder.encode(
      frame({
        choices: [
          { delta: { content: "Partial answer" }, finish_reason: "length" },
        ],
      }),
    ),
  );
  await expect(stream.next()).resolves.toMatchObject({
    value: { type: "text", text: "Partial answer" },
  });
  controller.enqueue(
    encoder.encode(
      frame({
        choices: [],
        x_groq: { usage: { prompt_tokens: 12, completion_tokens: 3 } },
      }) + frame("[DONE]"),
    ),
  );
  await expect(stream.next()).resolves.toMatchObject({
    value: { type: "usage", input: 12, output: 3 },
  });
  await expect(stream.next()).resolves.toMatchObject({
    value: { type: "finish", reason: "length" },
  });
});

test("uses configured OpenRouter generation parameters and rejects redirects", async () => {
  const fetcher = vi.fn().mockResolvedValue(
    new Response(
      JSON.stringify({
        choices: [
          { message: { content: "Buffered answer" }, finish_reason: "stop" },
        ],
      }),
      { headers: { "content-type": "application/json" } },
    ),
  );
  vi.stubGlobal("fetch", fetcher);
  const stream = complete(
    {
      ...provider,
      provider: "openrouter",
      endpoint: new URL("https://openrouter.ai/api/v1/chat/completions"),
      mode: "effort",
      outputLimit: 12000,
      parameters: { temperature: 0.5, reasoning_effort: "high" },
      includeUsage: false,
    },
    [{ role: "user", content: "Example" }],
    new AbortController().signal,
    true,
  );
  await expect(stream.next()).resolves.toMatchObject({
    value: { type: "text", text: "Buffered answer" },
  });
  await expect(stream.next()).resolves.toMatchObject({
    value: { type: "finish", reason: "stop" },
  });
  const options = fetcher.mock.calls[0][1];
  expect(options.redirect).toBe("error");
  expect(JSON.parse(options.body)).toMatchObject({
    temperature: 0.5,
    max_completion_tokens: 12000,
    reasoning: { effort: "high" },
    stream: true,
  });
  expect(JSON.parse(options.body)).not.toHaveProperty("stream_options");
});
