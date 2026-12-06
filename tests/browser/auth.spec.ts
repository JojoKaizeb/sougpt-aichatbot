import { expect, test } from "@playwright/test";

test("registers, logs in, and restores the Supabase session after reload", async ({
  page,
}) => {
  test.skip(
    !process.env.SOUGPT_AUTH_FIXTURE,
    "Requires a build using the fixture Supabase URL",
  );
  const user = {
    id: "07b032a9-d43e-4abb-9d7c-0261c662e540",
    email: "tester@example.test",
    aud: "authenticated",
    role: "authenticated",
    app_metadata: {},
    user_metadata: { display_name: "Workspace tester" },
    created_at: "2026-01-01T00:00:00Z",
  };
  const registration: Record<string, unknown>[] = [];
  const login: Record<string, unknown>[] = [];
  let historyRequests = 0;
  await page.route("https://fixture.supabase.co/**", async (route) => {
    const pathname = new URL(route.request().url()).pathname;
    const cors = {
      "access-control-allow-origin": "*",
      "access-control-allow-headers": "*",
      "access-control-allow-methods": "GET, POST, OPTIONS",
    };
    if (route.request().method() === "OPTIONS")
      return route.fulfill({ status: 204, headers: cors });
    if (pathname === "/functions/v1/sougpt/status")
      return route.fulfill({
        headers: cors,
        json: { models: [], accountConfigured: true },
      });
    if (pathname === "/auth/v1/signup") {
      registration.push(route.request().postDataJSON());
      return route.fulfill({ headers: cors, json: user });
    }
    if (pathname === "/auth/v1/token") {
      login.push(route.request().postDataJSON());
      return route.fulfill({
        headers: cors,
        json: {
          access_token: "fixture-token",
          refresh_token: "fixture-refresh",
          expires_in: 3600,
          token_type: "bearer",
          user,
        },
      });
    }
    if (pathname === "/rest/v1/rpc/sougpt_list_conversations") {
      expect(route.request().headers().authorization).toBe(
        "Bearer fixture-token",
      );
      historyRequests++;
      return route.fulfill({
        headers: cors,
        json: [
          {
            id: "d5aaede1-d2bb-4989-a68f-d624580fe480",
            title: "Saved conversation",
            updated_at: "2026-01-01T00:00:00Z",
          },
        ],
      });
    }
    return route.fulfill({ status: 404, headers: cors, json: {} });
  });

  await page.goto("/");
  await page.getByRole("button", { name: "Daftar", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Nama tampilan").fill("Workspace tester");
  await dialog.getByLabel("Email").fill(user.email);
  await dialog.getByLabel("Kata sandi").fill("fixture-password");
  await dialog.getByRole("button", { name: "Daftar", exact: true }).click();
  await expect(
    dialog.getByText("Periksa email Anda untuk melanjutkan."),
  ).toBeVisible();
  expect(registration[0]).toMatchObject({
    email: user.email,
    data: { display_name: "Workspace tester" },
  });

  await dialog.getByRole("button", { name: "Masuk", exact: true }).click();
  await dialog.getByRole("button", { name: "Masuk", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Workspace tester" }),
  ).toBeVisible();
  expect(login[0]).toMatchObject({ email: user.email });
  await expect(
    page.getByRole("button", { name: "Saved conversation" }),
  ).toBeVisible();
  await page.reload();
  await expect(
    page.getByRole("button", { name: "Workspace tester" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Saved conversation" }),
  ).toBeVisible();
  expect(historyRequests).toBeGreaterThanOrEqual(2);
});
