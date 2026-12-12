import { expect, test } from "@playwright/test";

const PREVIEW = "/dev/register-nudge-preview?remaining=137&capacity=600";

test.describe("register now reminder", () => {
  test("is not shown on the public site without an open registration", async ({ page }) => {
    // E2E runs without a backend, so registration is "unavailable": no reminder.
    await page.goto("/");
    await page.mouse.wheel(0, 2000);
    await page.waitForTimeout(500);
    await expect(page.getByTestId("register-nudge")).toHaveCount(0);
  });

  test("appears only after scrolling, with real numbers, and links to registration", async ({ page }) => {
    await page.goto(PREVIEW);
    const nudge = page.getByTestId("register-nudge");
    await expect(nudge).toHaveAttribute("data-state", "closed");
    await page.mouse.wheel(0, 1200);
    await expect(nudge).toHaveAttribute("data-state", "open");
    await expect(page.getByRole("complementary", { name: "Free ticket reminder" })).toBeVisible();
    await expect(page.getByTestId("register-nudge-seats")).toHaveText("137 of 600 free seats left");
    await expect(nudge.getByRole("link", { name: "Get my free ticket" })).toHaveAttribute("href", "/register");
  });

  test("dismissal is remembered across reloads", async ({ page }) => {
    await page.goto(PREVIEW);
    await page.mouse.wheel(0, 1200);
    await page.getByRole("button", { name: "Hide this reminder" }).click();
    await expect(page.getByTestId("register-nudge")).toHaveCount(0);
    await page.reload();
    await page.mouse.wheel(0, 1200);
    await page.waitForTimeout(500);
    await expect(page.getByTestId("register-nudge")).toHaveCount(0);
  });

  test("Arabic wording, RTL placement and no overflow on a phone", async ({ page, context }) => {
    await context.addCookies([{ name: "bousla_locale", value: "ar", url: "http://localhost:3100" }]);
    await page.setViewportSize({ width: 360, height: 760 });
    await page.goto("/dev/register-nudge-preview?remaining=12&capacity=600");
    await page.mouse.wheel(0, 1200);
    await expect(page.getByTestId("register-nudge")).toHaveAttribute("data-state", "open");
    await expect(page.getByTestId("register-nudge-seats")).toHaveText("تبقّى 12 فقط من المقاعد المجانية");
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });
});
