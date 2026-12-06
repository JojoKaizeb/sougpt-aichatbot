import { test, expect } from "vitest";
import { createHmac } from "node:crypto";
import { branch, artifact, send } from "../../packages/contracts";
import { verifySignature } from "../../supabase/functions/sougpt/billing";
test("active ancestry preserves alternatives and rejects inconsistent parents", () => {
  const nodes = [
    { id: "a", parent: null },
    { id: "b", parent: "a" },
    { id: "c", parent: "a" },
  ];
  expect(branch(nodes, "c")).toEqual([nodes[0], nodes[2]]);
  expect(() => branch(nodes, "missing")).toThrow();
  expect(() => branch([{ id: "a", parent: "a" }], "a")).toThrow();
});
test("artifact rejects missing entrypoint and unsafe filenames", () => {
  const data = {
    title: "Chart",
    type: "html",
    entrypoint: "a.html",
    files: { "a.html": "<p>Hi</p>" },
  };
  expect(artifact.safeParse(data).success).toBe(true);
  expect(artifact.safeParse({ ...data, entrypoint: "b" }).success).toBe(false);
  expect(
    artifact.safeParse({ ...data, files: { "../a.html": "bad" } }).success,
  ).toBe(false);
});
test("only branded model IDs accepted", () => {
  expect(
    send.safeParse({
      requestId: crypto.randomUUID(),
      model: "unknown",
      parent: null,
      text: "Hi",
    }).success,
  ).toBe(false);
});
test("payment signatures require authentic fresh body", () => {
  const now = Date.now(),
    t = Math.floor(now / 1000),
    raw = "{}",
    key = "test-only",
    sig = createHmac("sha256", key)
      .update(t + "." + raw)
      .digest("hex"),
    header = "t=" + t + ",v1=" + sig;
  expect(verifySignature(raw, header, key, now)).toBe(true);
  expect(verifySignature(raw + " ", header, key, now)).toBe(false);
  expect(verifySignature(raw, header, key, now + 400000)).toBe(false);
});
