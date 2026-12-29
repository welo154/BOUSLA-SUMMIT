import { expect, test } from "@playwright/test";

/*
 * Free workshop tickets for staff (dev previews, no backend).
 * Server rules: tests/db/staff-tickets.test.ts.
 */
const ADD = "/dev/admin-students-preview?as=staff";

test.describe("staff workshop tickets (dev preview)", () => {
  test("free without the bus, only the bus price with it", async ({ page }) => {
    await page.goto(ADD);
    const total = page.getByTestId("staff-total");
    await expect(total).toHaveText("Free");
    await expect(page.getByTestId("staff-payment")).toHaveCount(0);

    await page.getByText("Yes, take the bus").click();
    await expect(total).toHaveText("EGP 50");
    await expect(page.getByTestId("staff-payment")).toBeVisible();

    await page.getByText("No, I’ll get there myself").click();
    await expect(total).toHaveText("Free");
  });

  test("asks for what's missing, then confirms and starts a clean form", async ({ page }) => {
    await page.goto(`${ADD}&result=done`);
    const submit = page.getByTestId("staff-ticket-form").locator("button[type=submit]");
    await submit.click();
    await expect(page.locator("#fullName-error")).toBeVisible();
    await expect(page.locator("#email-error")).toBeVisible();

    await page.locator("label", { has: page.locator("input[name=workshopBus][value=no]") }).click();
    await page.locator("#email").fill("omar@example.com");
    await page.locator("#fullName").fill("Omar Hassan");
    await submit.click();
    await expect(page.getByTestId("staff-add-done")).toContainText("Omar Hassan");
    await page.getByTestId("staff-add-done").getByRole("button").click();
    await expect(page.locator("#fullName")).toHaveValue("");
  });

  test("the ticket and the scanner say Staff", async ({ page }) => {
    await page.goto("/dev/ticket-preview?variant=staff");
    await expect(page.getByTestId("ticket-staff").first()).toBeVisible();
    await page.goto("/dev/ticket-preview");
    await expect(page.getByTestId("ticket-staff")).toHaveCount(0);

    await page.route("**/api/staff/lookup", (route) =>
      route.fulfill({ json: { outcome: "valid", fullName: "Omar Hassan", reference: "BSL-7KQ4-M2XD", isStaff: true, days: ["workshop"] } }),
    );
    await page.goto("/dev/scanner-preview");
    await page.getByPlaceholder("BSL-XXXX-XXXX").fill("BSL-7KQ4-M2XD");
    await page.getByPlaceholder("BSL-XXXX-XXXX").press("Enter");
    await expect(page.getByTestId("scan-staff")).toBeVisible();
  });

  test("the staff bus price can be edited on the payments page", async ({ page }) => {
    await page.goto("/dev/admin-students-preview?view=staff-price");
    await expect(page.getByTestId("staff-bus-price").locator("input").first()).toHaveValue("50");
  });

  test("fits a phone in Arabic", async ({ page, context, baseURL }) => {
    await context.addCookies([{ name: "bousla_locale", value: "ar", url: baseURL! }]);
    await page.setViewportSize({ width: 360, height: 740 });
    for (const url of [ADD, `${ADD}&view=detail`]) {
      await page.goto(url);
      await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    }
  });
});
