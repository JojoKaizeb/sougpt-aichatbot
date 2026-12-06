import { test, expect } from "@playwright/test";
for (const width of [320, 360, 390, 768, 1024, 1440])
  test("workspace at " + width + "px", async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto("/");
    await expect(
      page.getByRole("heading", { name: "Apa yang ingin Anda buat?" }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Menulis", exact: true }).click();
    await expect(page.getByRole("textbox", { name: "Pesan" })).toHaveValue(
      /kerangka/,
    );
    await page.getByRole("button", { name: "Vivace" }).click();
    await expect(page.getByRole("button", { name: /Moderato/ })).toBeDisabled();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
  });
test("preview executes in an opaque sandbox with network restrictions", async ({
  page,
}) => {
  await page.goto("/");
  await page.evaluate(() => {
    const frame = document.createElement("iframe");
    frame.src = "http://localhost:5174";
    frame.sandbox.add("allow-scripts", "allow-same-origin");
    document.body.append(frame);
    addEventListener("message", (e) => {
      if (e.origin === "http://localhost:5174" && e.data.kind === "ready")
        frame.contentWindow!.postMessage(
          {
            kind: "render",
            source: {
              title: "Isolated",
              type: "html",
              entrypoint: "app.html",
              files: { "app.html": "<p>Sandbox test</p>" },
            },
          },
          e.origin,
        );
    });
  });
  const inner = page.frameLocator("iframe").frameLocator("iframe");
  await expect(inner.locator("p")).toHaveText("Sandbox test");
  const node = inner.locator("p");
  expect(
    await node.evaluate(() => {
      try {
        void localStorage.length;
        return false;
      } catch {
        return true;
      }
    }),
  ).toBe(true);
  expect(
    await node.evaluate(async () => {
      try {
        await fetch("http://localhost:5173/");
        return false;
      } catch {
        return true;
      }
    }),
  ).toBe(true);
});
