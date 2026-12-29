import { expect, test } from "@playwright/test";

/*
 * Staff register themselves with a staff promo code (dev previews, no backend).
 * Server rules: tests/db/staff-tickets.test.ts.
 */
const FORM = "/dev/register-preview?as=staff";

test.describe("staff registration (dev preview)", () => {
  test("the code comes first and sets the bus price", async ({ page }) => {
    await page.goto(FORM);
    const next = page.getByTestId("staff-code-continue");
    await expect(page.locator("#fullName")).toHaveCount(0);
    await next.click();
    await expect(page.locator("#promoCode-error")).toBeVisible();
    await page.locator("#promoCode").fill("wrong-code");
    await page.locator("#promoCode").press("Enter");
    await expect(page.locator("#promoCode-error")).toHaveText("This code isn’t valid. Check it and try again.");

    await page.locator("#promoCode").fill("staff-50");
    await next.click();
    await expect(page.getByTestId("staff-code")).toContainText("free workshop, bus EGP 50");
    const total = page.getByTestId("staff-total");
    await expect(total).toHaveText("Free");
    await page.getByText("Yes, take the bus").click();
    await expect(total).toHaveText("EGP 50");
    await expect(page.getByRole("button", { name: "Reserve my seat · EGP 50" })).toBeVisible();
    await page.getByText("No, I’ll get there myself").click();
    await expect(total).toHaveText("Free");

    // Another code, another price.
    await page.getByRole("button", { name: "Change code" }).click();
    await page.locator("#promoCode").fill("STAFF-FREE");
    await next.click();
    await page.getByText("Yes, take the bus").click();
    await expect(total).toHaveText("Free");
  });

  test("a shared link fills the code in; the form shows what's missing, then confirms", async ({ page }) => {
    await page.goto(`${FORM}&promo=STAFF-50&result=done`);
    await expect(page.locator("#promoCode")).toHaveValue("STAFF-50");
    await page.getByTestId("staff-code-continue").click();
    const submit = page.getByRole("button", { name: "Get my ticket" });
    await submit.click();
    for (const id of ["fullName", "email", "workshopBus", "privacyAck"]) await expect(page.locator(`#${id}-error`)).toBeVisible();
    await page.getByText("No, I’ll get there myself").click();
    await page.locator("#email").fill("omar@example.com");
    await page.locator("#fullName").fill("Omar Hassan");
    await page.locator("input[name=privacyAck]").check();
    await submit.click();
    await expect(page.getByTestId("staff-register-done")).toContainText("omar@example.com");
  });

  test("a code used up meanwhile sends them back to the code step", async ({ page }) => {
    await page.goto(`${FORM}&promo=STAFF-50&result=used_up`);
    await page.getByTestId("staff-code-continue").click();
    await page.getByText("No, I’ll get there myself").click();
    await page.locator("#email").fill("omar@example.com");
    await page.locator("#fullName").fill("Omar Hassan");
    await page.locator("input[name=privacyAck]").check();
    await page.getByRole("button", { name: "Get my ticket" }).click();
    await expect(page.locator("#promoCode-error")).toHaveText("This code has already been used.");
  });

  test("the student form points staff to their own form", async ({ page }) => {
    await page.goto("/dev/register-preview");
    await expect(page.getByTestId("staff-code-link").getByRole("link")).toHaveAttribute("href", /as=staff/);
    await page.locator("#promoCode").fill("staff-50");
    await page.getByTestId("promo-apply").click();
    await expect(page.locator("#promoCode-error")).toHaveText("This is a staff code. Use it in the staff form.");
    await expect(page.getByTestId("promo-staff-link")).toHaveAttribute("href", "/register?as=staff&promo=STAFF-50");
  });

  test("an organiser makes a staff code with its own bus price", async ({ page }) => {
    await page.goto("/dev/promo-preview");
    const card = page.getByTestId("promo-batch").filter({ hasText: "BOUSLA-STAFF" });
    await expect(card.getByTestId("promo-discount-badge")).toHaveText("Staff · bus EGP 50");
    await expect(card).toContainText("12 of 60 staff used it");
    await expect(card.getByTestId("promo-copy-link")).toBeVisible();

    await page.getByTestId("promo-new").click();
    const editor = page.getByTestId("promo-editor");
    await expect(editor.getByLabel("Bus price for staff (EGP)")).toHaveCount(0);
    await editor.getByTestId("promo-kind").getByText("Staff", { exact: true }).click();
    await expect(editor.getByLabel("Bus price for staff (EGP)")).toHaveValue("50");
    await expect(editor.getByText("Fixed amount (EGP)")).toHaveCount(0);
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

  test("fits a phone in Arabic", async ({ page, context, baseURL }) => {
    await context.addCookies([{ name: "bousla_locale", value: "ar", url: baseURL! }]);
    await page.setViewportSize({ width: 360, height: 740 });
    const fits = async () => expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.goto(`${FORM}&promo=STAFF-50`);
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await fits();
    await page.getByTestId("staff-code-continue").click();
    await expect(page.getByTestId("staff-total")).toBeVisible();
    await fits();
    for (const url of ["/dev/admin-students-preview?as=staff&view=detail", "/dev/promo-preview"]) {
      await page.goto(url);
      await fits();
    }
  });
});
