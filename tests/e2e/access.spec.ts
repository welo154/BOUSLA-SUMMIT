import { expect, test } from "@playwright/test";

test.describe("access control without a session", () => {
  for (const path of ["/dashboard", "/admin", "/admin/students", "/admin/students/new", "/admin/settings", "/admin/payments", "/admin/faculties", "/admin/buses", "/staff/scan", "/staff/bus", "/staff/account", "/admin/staff"]) {
    test(`${path} redirects to sign-in with a safe return path`, async ({ page }) => {
      await page.goto(path);
      // Organiser and staff areas use the password sign-in page.
      const signIn = path.startsWith("/admin") || path.startsWith("/staff") ? "/admin-login" : "/sign-in";
      // With the instant loading screen the redirect can land just after the first load.
      await page.waitForURL((u) => u.pathname === signIn);
      const url = new URL(page.url());
      expect(url.pathname).toBe(signIn);
      expect(url.searchParams.get("next")).toBe(path);
      await expect(page.getByRole("heading").first()).toBeVisible();
    });
  }

  test("live bus API is forbidden", async ({ request }) => {
    const res = await request.get("/api/admin/buses?day=summit");
    expect(res.status()).toBe(403);
  });

  test("tracker endpoint rejects requests without a valid location", async ({ request }) => {
    expect((await request.get("/api/track?id=short&lat=30&lon=31")).status()).toBe(400);
    expect((await request.post("/api/track", { data: { device_id: "x", location: {} } })).status()).toBe(400);
  });

  test("CSV export is forbidden", async ({ request }) => {
    const res = await request.get("/admin/export");
    expect(res.status()).toBe(403);
  });

  test("staff APIs reject unauthenticated and cross-site requests", async ({ request }) => {
    for (const path of ["/api/staff/lookup", "/api/staff/approve"]) {
      const sameOrigin = await request.post(path, {
        data: { qr: "BSL1:x" },
        headers: { Origin: "http://localhost:3100", "Content-Type": "application/json" },
      });
      expect(sameOrigin.status()).toBe(403);
      const crossSite = await request.post(path, {
        data: { reference: "BSL-AAAA-BBBB" },
        headers: { Origin: "https://evil.example", "Content-Type": "application/json" },
      });
      expect(crossSite.status()).toBe(403);
      const formPost = await request.post(path, {
        form: { reference: "BSL-AAAA-BBBB" },
        headers: { Origin: "http://localhost:3100" },
      });
      expect(formPost.status()).toBe(403);
    }
  });

  test("receipt upload and receipt viewing need a signed-in owner / admin", async ({ request }) => {
    const upload = await request.post("/api/receipts", {
      multipart: { file: { name: "r.png", mimeType: "image/png", buffer: Buffer.from("89504e470d0a1a0a", "hex") } },
      headers: { Origin: "http://localhost:3100" },
    });
    expect(upload.status()).toBe(401);
    const crossSite = await request.post("/api/receipts", {
      multipart: { file: { name: "r.png", mimeType: "image/png", buffer: Buffer.from("89504e470d0a1a0a", "hex") } },
      headers: { Origin: "https://evil.example" },
    });
    expect(crossSite.status()).toBe(403);
    const view = await request.get("/api/admin/receipts/0b9f3d1c-6a3e-4b4e-9b8e-2f3c4d5e6f70");
    expect(view.status()).toBe(403);
  });

  test("cron worker requires the secret", async ({ request }) => {
    const res = await request.get("/api/cron/email-outbox");
    expect(res.status()).toBe(401);
  });

  test("open redirects are blocked on sign-in", async ({ page }) => {
    await page.goto("/sign-in?next=https://evil.example");
    await expect(page.locator('input[name="next"]')).toHaveValue("/dashboard");
    await page.goto("/sign-in?next=//evil.example");
    await expect(page.locator('input[name="next"]')).toHaveValue("/dashboard");
  });

  test("auth callback with a bad or expired link shows the expired page", async ({ page }) => {
    await page.goto("/auth/callback?code=bogus&next=/dashboard");
    await expect(page).toHaveURL(/\/auth\/expired\?next=%2Fdashboard/);
    await expect(page.getByRole("heading", { name: "This link has expired" })).toBeVisible();
  });

  test("register page is honest when the backend is not configured", async ({ page }) => {
    await page.goto("/register");
    await expect(page.getByRole("status").or(page.locator("[role=status]"))).toHaveCount(1);
    await expect(page.locator("main")).toContainText("not available yet");
    await expect(page.locator("main form")).toHaveCount(0);
  });

  test("a broken ticket link falls back to sign-in with an explanation", async ({ page }) => {
    await page.goto("/my-ticket/not-a-real-token");
    await expect(page).toHaveURL(/\/sign-in\?next=%2Fdashboard&link=invalid/);
    await expect(page.locator("main")).toContainText("That ticket link didn’t work");
  });

  test("sign-in validates email inline and reports unconfigured backend honestly", async ({ page }) => {
    await page.goto("/sign-in");
    await page.getByLabel("Email address").fill("not-an-email");
    await page.getByRole("button", { name: "Send link" }).click();
    await expect(page.getByText("Enter a valid email address.")).toBeVisible();
    await expect(page.getByLabel("Email address")).toHaveAttribute("aria-invalid", "true");
    await expect(page.getByLabel("Email address")).toHaveValue("not-an-email");
    await page.getByLabel("Email address").fill("student@example.com");
    await page.getByRole("button", { name: "Send link" }).click();
    await expect(page.getByText(/not available yet/)).toBeVisible();
    await expect(page.getByText("Enter a valid email address.")).toHaveCount(0);
    // Never a fake "check your email" success.
    await expect(page.getByText("Check your email")).toHaveCount(0);
  });

  test("development harness pages are not linked from the site", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator('a[href^="/dev"]')).toHaveCount(0);
  });
});
