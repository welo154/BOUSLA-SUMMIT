import { expect, test } from "@playwright/test";

/*
 * School promo codes: the booking form's "Have a school code?" box against
 * the dev preview (sample codes, no backend), and the admin screen's preview.
 * Redeeming, limits and security are covered by tests/db/promo-codes.test.ts.
 */
test.describe("promo code in the booking form", () => {
  test("a free-entry code makes the total free and drops the InstaPay note", async ({ page }) => {
    await page.goto("/dev/register-preview");
    const total = page.getByTestId("booking-total");
    await page.getByTestId("day-summit").click();
    await page.getByTestId("bus-summit").getByText("No, I’ll get there myself").click();
    await expect(total).toHaveText("EGP 100");
    await expect(page.getByTestId("booking-summary")).toContainText("You pay by InstaPay");

    await page.locator("#promoCode").fill("nile-free-2027");
    await page.getByTestId("promo-apply").click();
    await expect(page.getByTestId("promo-applied")).toContainText(/NILE-FREE-2027.* applied: free entry\./);
    await expect(total).toHaveText("Free");
    await expect(page.getByTestId("promo-discount")).toHaveText("−EGP 100");
    await expect(page.getByTestId("promo-free-note")).toBeVisible();
    await expect(page.getByTestId("booking-summary")).not.toContainText("You pay by InstaPay");
    await expect(page.getByRole("button", { name: "Get my ticket" })).toBeVisible();

    // Removing the code brings the price back.
    await page.getByRole("button", { name: "Remove code" }).click();
    await expect(total).toHaveText("EGP 100");
    await expect(page.locator("#promoCode")).toHaveValue("");
  });

  test("percent and fixed-amount codes lower the total; Enter applies; a wrong code shows why", async ({ page }) => {
    await page.goto("/dev/register-preview");
    const total = page.getByTestId("booking-total");
    await page.getByTestId("day-workshop").click();
    await expect(total).toHaveText("EGP 250");

    await page.locator("#promoCode").fill("NOT-A-CODE");
    await page.locator("#promoCode").press("Enter");
    await expect(page.locator("#promoCode-error")).toHaveText("This code isn’t valid. Check it and try again.");
    await expect(total).toHaveText("EGP 250");

    await page.locator("#promoCode").fill("nile-half");
    await page.locator("#promoCode").press("Enter");
    await expect(page.locator("#promoCode-error")).toHaveCount(0);
    await expect(page.getByTestId("promo-applied")).toContainText(/50%.* off/);
    await expect(total).toHaveText("EGP 125");

    // Editing the code un-applies it.
    await page.locator("#promoCode").fill("SAVE-50");
    await expect(total).toHaveText("EGP 250");
    await page.getByTestId("promo-apply").click();
    await expect(total).toHaveText("EGP 200");
    await expect(page.getByRole("button", { name: "Reserve my seat · EGP 200" })).toBeVisible();
  });

  test("parents don't see the school code box", async ({ page }) => {
    await page.goto("/dev/register-preview?as=parent");
    await expect(page.getByTestId("booking-form")).toBeVisible();
    await expect(page.getByTestId("promo-field")).toHaveCount(0);
  });

  test("works in Arabic", async ({ page, context }) => {
    await context.addCookies([{ name: "bousla_locale", value: "ar", url: "http://localhost:3100" }]);
    await page.goto("/dev/register-preview?day=summit");
    await expect(page.getByText("معاك كود من مدرستك؟")).toBeVisible();
    await page.locator("#promoCode").fill("NILE-FREE-2027");
    await page.getByTestId("promo-apply").click();
    await expect(page.getByTestId("promo-applied")).toContainText("دخول مجاني");
  });
});

test.describe("admin promo codes screen (dev preview)", () => {
  test("shows each code with its discount, uses and who used it", async ({ page }) => {
    await page.goto("/dev/promo-preview");
    const lists = page.getByTestId("promo-batch");
    await expect(lists).toHaveCount(3);
    await expect(lists.nth(0)).toContainText("TAJAN-BOUSLA");
    await expect(lists.nth(0).getByTestId("promo-discount-badge")).toHaveText("Free entry");
    await expect(lists.nth(0)).toContainText("3 of 50 students used it");
    await expect(lists.nth(0)).not.toContainText("Add more codes");
    await expect(lists.nth(1).getByTestId("promo-discount-badge")).toHaveText("50%");
    // A list made before codes were typed by hand still shows its codes.
    await expect(lists.nth(2)).toContainText("40 codes");
    await expect(lists.nth(2).getByTestId("promo-discount-badge")).toHaveText("EGP 50");
    await expect(lists.nth(2)).toContainText("Switched off");

    await lists.nth(0).getByRole("button", { name: "Who used it" }).click();
    await expect(lists.nth(0).getByTestId("promo-codes-table")).toContainText("Mona Adel, Youssef Hany, Salma Tarek");
    await expect(lists.nth(0).getByRole("link", { name: "Download CSV" })).toHaveAttribute("href", /\/admin\/promo-codes\/export\?batch=/);
  });

  test("a new code is typed by the organiser, never generated", async ({ page }) => {
    await page.goto("/dev/promo-preview");
    await page.getByTestId("promo-new").click();
    const editor = page.getByTestId("promo-editor");
    const code = editor.getByLabel("Code", { exact: true });
    await code.fill("tajan bousla");
    await expect(code).toHaveValue("TAJANBOUSLA");
    await code.fill("tajan-bousla");
    await expect(code).toHaveValue("TAJAN-BOUSLA");
    await expect(editor.getByLabel("How many students can use it")).toHaveValue("50");
    await expect(editor.getByText("Make codes for me")).toHaveCount(0);
    // Free entry needs no amount.
    await expect(editor.getByLabel("How much")).toHaveCount(0);
    await editor.getByText("Fixed amount (EGP)").click();
    await expect(editor.getByLabel("How much")).toHaveValue("100");
  });

  test("editing keeps the code itself fixed", async ({ page }) => {
    await page.goto("/dev/promo-preview");
    await page.getByTestId("promo-batch").first().getByRole("button", { name: "Edit" }).click();
    await expect(page.getByTestId("promo-editor").getByLabel("Code", { exact: true })).toHaveAttribute("readonly", "");
  });

  test("the admin page itself needs an admin", async ({ page }) => {
    await page.goto("/admin/promo-codes");
    await expect(page).not.toHaveURL(/\/admin\/promo-codes$/);
  });
});
