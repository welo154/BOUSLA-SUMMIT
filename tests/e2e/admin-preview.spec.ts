import { expect, test } from "@playwright/test";

test.describe("admin overview (dev preview with sample data)", () => {
  test("shows the event strip, KPIs, charts and live controls", async ({ page }) => {
    await page.goto("/dev/admin-preview");
    await expect(page.getByTestId("countdown")).toHaveText(/in 50 days/i);
    await expect(page.getByTestId("registration-state")).toHaveText(/registration open/i);
    await expect(page.getByTestId("stat-registrations")).toHaveText("412");
    await expect(page.getByRole("link", { name: /checked in/i }).first()).toHaveAttribute("href", "/admin/students?checkin=yes");
    await expect(page.getByRole("progressbar", { name: /seats allocated/i })).toHaveAttribute("aria-valuenow", "85");
    await expect(page.getByRole("table", { name: /registrations per day/i }).locator("tbody tr")).toHaveCount(14);
    await expect(page.getByText(/confirmation emails failed/i)).toBeVisible();
    await expect(page.getByRole("switch", { name: /auto-refresh/i })).not.toBeChecked();
  });

  test("handles a fresh event with no registrations", async ({ page }) => {
    await page.goto("/dev/admin-preview?state=empty");
    await expect(page.getByText(/all clear/i)).toBeVisible();
    await expect(page.getByTestId("registration-state")).toHaveText(/opens/i);
    await expect(page.getByText("No one has checked in yet.")).toBeVisible();
  });

  test("renders right-to-left in Arabic", async ({ page, context }) => {
    await context.addCookies([{ name: "bousla_locale", value: "ar", url: "http://localhost:3100" }]);
    await page.goto("/dev/admin-preview");
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await expect(page.getByTestId("countdown")).toHaveText("بعد 50 يوم");
  });
});
