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
    await expect(
      page.getByRole("menuitemradio", { name: /Moderato/ }),
    ).toBeDisabled();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
  });
test("homepage shows account choices before Supabase is configured", async ({
  page,
}) => {
  await page.route("**/status", (route) =>
    route.fulfill({ json: { models: [], accountConfigured: false } }),
  );
  await page.goto("/");
  await page.getByRole("button", { name: "Daftar", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(
    dialog.getByRole("heading", { name: "Buat akun SouGPT" }),
  ).toBeVisible();
  await expect(dialog.getByLabel("Email")).toBeVisible();
  await expect(
    dialog.getByRole("button", { name: "Daftar", exact: true }),
  ).toBeDisabled();
  await dialog.getByRole("button", { name: "Masuk", exact: true }).click();
  await expect(
    dialog.getByRole("heading", { name: "Masuk ke SouGPT" }),
  ).toBeVisible();
});

test("settings categories and theme previews work at mobile width", async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await page.goto("/");
  await page.getByRole("button", { name: "Buka sidebar" }).click();
  await page.getByRole("button", { name: "Pengaturan", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Tampilan" }).click();
  await dialog.getByText("Terang", { exact: true }).click();
  await expect(dialog.getByRole("radio", { name: "Terang" })).toBeChecked();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  expect(
    await dialog.evaluate((element) => element.getBoundingClientRect().width),
  ).toBe(360);
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
});
