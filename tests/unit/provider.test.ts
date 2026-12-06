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
    vi
      .fn()
      .mockResolvedValue(
        new Response(body, {
          headers: { "Content-Type": "text/event-stream" },
        }),
      ),
  );
  return { controller, cancelled };
}

const completion = () =>
  complete(
    "fixture-model",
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
