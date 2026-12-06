import { expect, test, type Page } from "@playwright/test";

const model = {
  id: "vivace",
  label: "Vivace",
  available: true,
  selectable: true,
  description: "",
};
const usage = [
  {
    day: "2026-12-06",
    model: "vivace",
    requests: 3,
    input: "41",
    output: "19",
    verified: 2,
    reserved: "64",
  },
];
const plan = { id: "free", name: "Free", monthly_requests: 10 };
const account = {
  retention: null,
  plan: { ...plan, unlimited_requests: false },
  usage,
  lifetime: 7,
  reset: "2027-01-01T00:00:00Z",
  instructions: "",
  admin: false,
  role: "user",
  models: [model],
};
const overview = {
  totals: { users: 12, active: 4 },
  usage: [{ id: "vivace", requests: 6, input: "71", output: "23" }],
  plans: [{ id: "free", users: 8 }],
  recent: [{ id: "vivace", day: "2026-12-06", requests: 3 }],
  activity: [],
};
const legacyAccount = {
  retention: null,
  plan: { ...plan, models: ["vivace"], max_file_bytes: 0, artifacts: true },
  usage,
  lifetime: 7,
  reset: account.reset,
  instructions: "",
  admin: true,
};
const legacyOverview = {
  models: [],
  users: [{ id: "known-profile" }],
  plans: [],
  errors: [],
  audit: [],
  usage: [{ model: "vivace", requests: "6", input: "71", output: "23" }],
  providerConfigured: true,
};
type Reply = { json: unknown; status?: number };
async function mock(
  page: Page,
  reply: (path: string) => Reply | Promise<Reply>,
) {
  await page.addInitScript(() => {
    localStorage.setItem(
      "sb-fixture-auth-token",
      JSON.stringify({
        access_token: "fixture-token",
        refresh_token: "fixture-refresh",
        expires_at: Math.floor(Date.now() / 1000) + 3600,
        user: { id: "fixture", email: "dashboard@example.test" },
      }),
    );
  });
  await page.route("https://fixture.supabase.co/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    const headers = {
      "access-control-allow-origin": "*",
      "access-control-allow-headers": "*",
    };
    if (route.request().method() === "OPTIONS")
      return route.fulfill({ status: 204, headers });
    if (path.endsWith("/status"))
      return route.fulfill({
        headers,
        json: {
          accountConfigured: true,
          models: [
            {
              id: "vivace",
              label: "Vivace",
              provider: "private",
              modelId: "private",
              available: true,
            },
          ],
        },
      });
    if (path.startsWith("/functions/v1/sougpt/api/")) {
      expect(route.request().headers().authorization).toBe(
        "Bearer fixture-token",
      );
      return route.fulfill({
        headers,
        ...(await reply(path.slice("/functions/v1/sougpt/api/".length))),
      });
    }
    return route.fulfill({ headers, json: [] });
  });
}
function gate() {
  let open!: () => void;
  const pending = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { open, pending };
}

test.beforeEach(() => {
  test.skip(
    !process.env.SOUGPT_AUTH_FIXTURE,
    "Requires the fixture Supabase build",
  );
});

test("loads Account and Usage for a regular user and preserves valid empty usage", async ({
  page,
}) => {
  const release = gate();
  await mock(page, async () => {
    await release.pending;
    return { json: { ...account, usage: [] } };
  });
  try {
    await page.goto("/");
    await expect(
      page.getByRole("button", { name: "dashboard@example.test" }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Penggunaan", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Penggunaan" });
    await expect(
      dialog.getByRole("status", { name: "Memuat penggunaan" }),
    ).toBeVisible();
    await expect(dialog.getByText("Terpakai")).toHaveCount(0);
    release.open();
    await expect(
      dialog.getByText("Belum ada penggunaan pada periode ini."),
    ).toBeVisible();
    await expect(
      dialog.getByText("7 permintaan sejak akun dibuat."),
    ).toBeVisible();
    await dialog.getByRole("button", { name: "Tutup" }).click();
    await expect(dialog).toHaveCount(0);
    await page.getByRole("button", { name: "dashboard@example.test" }).click();
    await expect(
      page.getByRole("dialog", { name: "Akun" }).getByText("Paket Free"),
    ).toBeVisible();
  } finally {
    release.open();
  }
});

test("adapts the legacy payloads and shows real usage with unavailable admin totals", async ({
  page,
}) => {
  await mock(page, (path) => ({
    json: path === "account" ? legacyAccount : legacyOverview,
  }));
  await page.goto("/");
  await page.getByRole("button", { name: "Penggunaan", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Penggunaan" });
  await expect(
    dialog.getByRole("row", { name: "Vivace 3 41 19" }),
  ).toBeVisible();
  await expect(
    dialog.getByText("64 token dicadangkan", { exact: false }),
  ).toBeVisible();
  await page.goto("/admin");
  await expect(
    page.getByText("Server masih menggunakan versi lama.", { exact: false }),
  ).toBeVisible();
  await expect(page.getByRole("row", { name: "Vivace 6 71 23" })).toBeVisible();
  await expect(
    page
      .locator(".admin-stats > div")
      .filter({ hasText: "Pengguna terdaftar" })
      .locator("strong"),
  ).toHaveText("—");
  await expect(
    page.getByRole("button", { name: "Pengguna", exact: true }),
  ).toHaveCount(0);
});

for (const role of ["owner", "admin"] as const) {
  test(
    "renders the current administrative contract for " + role,
    async ({ page }) => {
      const release = gate();
      await mock(page, async (path) => {
        if (path === "account")
          return { json: { ...account, admin: true, role } };
        if (path.startsWith("admin/users"))
          return { json: { users: [], next: false } };
        await release.pending;
        return {
          json:
            role === "owner"
              ? overview
              : { ...overview, usage: [], recent: [] },
        };
      });
      try {
        await page.goto("/admin");
        await expect(
          page.getByRole("status", { name: "Memuat ringkasan" }),
        ).toBeVisible();
        await expect(page.getByText("Pengguna terdaftar")).toHaveCount(0);
        release.open();
        await expect(
          page
            .locator(".admin-stats > div")
            .filter({ hasText: "Pengguna terdaftar" })
            .locator("strong"),
        ).toHaveText("12");
        if (role === "owner")
          await expect(
            page.getByRole("row", { name: "Vivace 6 71 23" }),
          ).toBeVisible();
        else
          await expect(page.getByText("Belum ada permintaan.")).toBeVisible();
        await page
          .getByRole("button", { name: "Pengguna", exact: true })
          .click();
        await expect(page.getByText("Pengguna tidak ditemukan.")).toBeVisible();
      } finally {
        release.open();
      }
    },
  );
}

test("rejects incomplete and failed dashboard responses and retries successfully", async ({
  page,
}) => {
  let accountReply: Reply = { json: { ...account, models: null } };
  let adminReply: Reply = { json: { ...overview, totals: undefined } };
  await mock(page, (path) => (path === "account" ? accountReply : adminReply));
  await page.goto("/");
  await page.getByRole("button", { name: "Penggunaan", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Penggunaan" });
  await expect(dialog.getByRole("alert")).toHaveText(/Data akun dari server/);
  await expect(dialog.getByText("Terpakai")).toHaveCount(0);
  accountReply = { json: null, status: 503 };
  await dialog.getByRole("button", { name: "Coba lagi" }).click();
  await expect(dialog.getByRole("alert")).toHaveText("Layanan tidak tersedia");
  accountReply = { json: { ...account, admin: true, role: "owner" } };
  await dialog.getByRole("button", { name: "Coba lagi" }).click();
  await expect(
    dialog.getByRole("row", { name: "Vivace 3 41 19" }),
  ).toBeVisible();

  await page.goto("/admin");
  await expect(page.getByRole("alert")).toHaveText(
    /Data administrasi dari server/,
  );
  await expect(page.getByText("Pengguna terdaftar")).toHaveCount(0);
  adminReply = {
    json: { error: "Layanan administrasi tidak tersedia" },
    status: 503,
  };
  await page.getByRole("button", { name: "Coba lagi" }).click();
  await expect(page.getByRole("alert")).toHaveText(
    "Layanan administrasi tidak tersedia",
  );
  adminReply = { json: overview };
  await page.getByRole("button", { name: "Coba lagi" }).click();
  await expect(page.getByRole("row", { name: "Vivace 6 71 23" })).toBeVisible();
});

test("contains unexpected render failures inside the affected dashboard", async ({
  page,
}) => {
  await mock(page, (path) => ({
    json:
      path === "account"
        ? { ...account, admin: true, role: "owner" }
        : overview,
  }));
  await page.addInitScript(() => {
    const date = Date.prototype.toLocaleDateString;
    Date.prototype.toLocaleDateString = function (
      ...args: Parameters<typeof date>
    ) {
      if (localStorage.getItem("fixture-render-error"))
        throw new Error("Fixture date rendering failure");
      return date.apply(this, args);
    };
  });
  await page.goto("/");
  await page.evaluate(() =>
    localStorage.setItem("fixture-render-error", "yes"),
  );
  await page.getByRole("button", { name: "Penggunaan", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Penggunaan" });
  await expect(dialog.getByRole("alert")).toHaveText(
    "Panel akun tidak dapat ditampilkan.",
  );
  await dialog.getByRole("button", { name: "Tutup" }).click();
  await expect(
    page.getByRole("button", { name: "Penggunaan", exact: true }),
  ).toBeVisible();
  await page.goto("/admin");
  await expect(page.getByRole("alert")).toHaveText(
    "Dashboard administrasi tidak dapat ditampilkan.",
  );
  await expect(
    page.getByRole("button", { name: "Kembali ke SouGPT" }),
  ).toBeVisible();
  await page.evaluate(() => localStorage.removeItem("fixture-render-error"));
  await page.getByRole("button", { name: "Coba lagi" }).click();
  await expect(page.getByRole("row", { name: "Vivace 6 71 23" })).toBeVisible();
});
