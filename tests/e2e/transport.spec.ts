import { expect, test } from "@playwright/test";

test.describe("transport question (registration dev preview)", () => {
  test("is required, and asks for a pickup point only after 'yes'", async ({ page }) => {
    await page.goto("/dev/register-preview");
    const transport = page.getByTestId("transport-fields");
    await expect(transport).toContainText("Do you need transportation");
    await expect(page.getByLabel("Pickup point")).toHaveCount(0);

    await page.getByRole("button", { name: /get my free ticket/i }).click();
    await expect(transport).toContainText("Please tell us whether you need transportation.");

    await page.getByText("Yes, I need transportation").click();
    const select = page.getByLabel("Pickup point");
    await expect(select).toBeVisible();
    await page.getByRole("button", { name: /get my free ticket/i }).click();
    await expect(transport).toContainText("Choose your pickup point.");

    await select.selectOption({ label: "Nasr City" });
    await expect(transport).toContainText("In front of City Stars, Gate 1");
    await expect(transport).toContainText(/Pickup at 7:30/);

    await page.getByText("No, I’ll get there myself").click();
    await expect(page.getByLabel("Pickup point")).toHaveCount(0);
  });

  test("shows Arabic checkpoint names right-to-left", async ({ page, context }) => {
    await context.addCookies([{ name: "bousla_locale", value: "ar", url: "http://localhost:3100" }]);
    await page.goto("/dev/register-preview");
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await page.getByText("نعم، أحتاج إلى مواصلات").click();
    const select = page.getByLabel("نقطة التجمع");
    await expect(select.locator("option")).toContainText(["التجمع الأول", "مدينتي", "المعادي"]);
  });

  test("ticket shows the pickup point", async ({ page }) => {
    await page.goto("/dev/ticket-preview");
    await expect(page.getByTestId("ticket-transport")).toContainText("Nasr City");
  });
});
