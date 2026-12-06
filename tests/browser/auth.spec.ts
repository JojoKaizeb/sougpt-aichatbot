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
  let title = "Saved conversation";
  const conversationId = "d5aaede1-d2bb-4989-a68f-d624580fe480";
  await page.route("https://fixture.supabase.co/**", async (route) => {
    const pathname = new URL(route.request().url()).pathname;
    const cors = {
      "access-control-allow-origin": "*",
      "access-control-allow-headers": "*",
      "access-control-allow-methods": "GET, POST, PATCH, OPTIONS",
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
    if (
      pathname.endsWith("/conversations/" + conversationId) &&
      route.request().method() === "PATCH"
    ) {
      title = route.request().postDataJSON().title;
      return route.fulfill({ headers: cors, json: { ok: true } });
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
            id: conversationId,
            title,
            updated_at: "2026-01-01T00:00:00Z",
          },
          {
            id: "85ad44e1-f7e0-483a-a752-8af3603b96f0",
            title:
              "A considerably longer conversation title that should fit into the same space",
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
    page.getByRole("button", { name: "Saved conversation", exact: true }),
  ).toBeVisible();
  await page.reload();
  await expect(
    page.getByRole("button", { name: "Workspace tester" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Saved conversation", exact: true }),
  ).toBeVisible();
  expect(historyRequests).toBeGreaterThanOrEqual(2);
  const widths = await page
    .locator(".history-row")
    .evaluateAll((rows) =>
      rows.map((row) => row.getBoundingClientRect().width),
    );
  expect(widths).toHaveLength(2);
  expect(widths[0]).toEqual(widths[1]);
  await page
    .getByRole("button", { name: "Opsi untuk Saved conversation" })
    .click();
  await page.getByRole("menuitem", { name: "Ubah nama" }).click();
  await expect(page).toHaveURL("http://localhost:5173/");
  const rename = page.getByRole("dialog", { name: "Ubah nama percakapan" });
  await rename.getByLabel("Nama percakapan").fill("Renamed conversation");
  await rename.getByRole("button", { name: "Simpan" }).click();
  await expect(
    page.getByRole("button", { name: "Renamed conversation", exact: true }),
  ).toBeVisible();
  await expect(page).toHaveURL("http://localhost:5173/");
});

test("starts Google OAuth with the exact callback and handles cancellation", async ({
  page,
}) => {
  test.skip(
    !process.env.SOUGPT_AUTH_FIXTURE,
    "Requires a build using the fixture Supabase URL",
  );
  await page.route("https://fixture.supabase.co/**", async (route) => {
    const url = new URL(route.request().url());
    const headers = { "access-control-allow-origin": "*" };
    if (url.pathname === "/functions/v1/sougpt/status")
      return route.fulfill({
        headers,
        json: { models: [], accountConfigured: true },
      });
    if (url.pathname === "/auth/v1/authorize") {
      expect(url.searchParams.get("provider")).toBe("google");
      expect(url.searchParams.get("redirect_to")).toBe(
        "http://localhost:5173/auth/callback",
      );
      return route.fulfill({
        status: 302,
        headers: {
          location: "http://localhost:5173/auth/callback?error=access_denied",
        },
      });
    }
    return route.fulfill({ status: 404, headers, json: {} });
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Masuk", exact: true }).click();
  await page.getByRole("button", { name: "Lanjutkan dengan Google" }).click();
  await expect(page).toHaveURL("http://localhost:5173/");
  await expect(page.getByRole("alert")).toHaveText(
    /Masuk dengan Google dibatalkan atau gagal/,
  );
});

test("visiting the administration URL without a session shows an access denial", async ({
  page,
}) => {
  await page.goto("/admin");
  await expect(page.getByRole("alert")).toHaveText(
    "Akses administrator diperlukan.",
  );
  await expect(
    page.getByRole("navigation", { name: "Halaman administrasi" }),
  ).toHaveCount(0);
});

test("restores an OAuth callback session and initializes the account through the API", async ({
  page,
}) => {
  test.skip(
    !process.env.SOUGPT_AUTH_FIXTURE,
    "Requires the fixture Supabase build",
  );
  let accountLoaded = false;
  await page.route("https://fixture.supabase.co/**", (route) => {
    const path = new URL(route.request().url()).pathname;
    const headers = {
      "access-control-allow-origin": "*",
      "access-control-allow-headers": "*",
    };
    if (route.request().method() === "OPTIONS")
      return route.fulfill({ status: 204, headers });
    if (path === "/auth/v1/user")
      return route.fulfill({
        headers,
        json: {
          id: "07b032a9-d43e-4abb-9d7c-0261c662e540",
          email: "google@example.test",
          aud: "authenticated",
          user_metadata: { full_name: "Google fixture user" },
        },
      });
    if (path.endsWith("/api/account")) {
      accountLoaded = true;
      expect(route.request().headers().authorization).toBe(
        "Bearer google-fixture-token",
      );
      return route.fulfill({
        headers,
        json: { models: [], admin: false, plan: { id: "free", name: "Free" } },
      });
    }
    if (path.endsWith("/status"))
      return route.fulfill({
        headers,
        json: { models: [], accountConfigured: true },
      });
    return route.fulfill({ headers, json: [] });
  });
  await page.goto(
    "/auth/callback#access_token=google-fixture-token&refresh_token=fixture-refresh&expires_in=3600&token_type=bearer",
  );
  await expect(page).toHaveURL("http://localhost:5173/");
  await expect(
    page.getByRole("button", { name: "Google fixture user" }),
  ).toBeVisible();
  await expect.poll(() => accountLoaded).toBe(true);
});
