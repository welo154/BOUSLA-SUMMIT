import { expect, test } from "@playwright/test";

test.describe("mobile tab bar", () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
  });

  test("is shown on phones with the ticket in the middle, and hidden on desktop", async ({ page }) => {
    await page.goto("/");
    const bar = page.getByRole("navigation", { name: "Quick navigation" });
    await expect(bar).toBeVisible();
    await expect(bar.getByRole("link", { name: "Get ticket" })).toHaveAttribute("href", "/register?day=workshop");
    for (const name of ["Home", "Programme", "Venue"]) await expect(bar.getByRole("link", { name })).toBeVisible();
    // Every tab is a comfortable thumb target (>= 48px tall).
    for (const tab of await bar.locator("a, button").all()) {
      const box = await tab.boundingBox();
      expect(box!.height).toBeGreaterThanOrEqual(48);
    }
    await page.setViewportSize({ width: 1280, height: 900 });
    await expect(bar).toBeHidden();
  });

  test("highlights the section you scroll to and jumps there", async ({ page }) => {
    await page.goto("/");
    const bar = page.getByRole("navigation", { name: "Quick navigation" });
    await bar.getByRole("link", { name: "Venue" }).click();
    await expect(page).toHaveURL(/#venue$/);
    await expect(bar.getByRole("link", { name: "Venue" })).toHaveAttribute("aria-current", "location");
  });

  test("Menu opens the full menu; Escape and the backdrop close it", async ({ page }) => {
    // Wait for hydration: on a cold dev compile the tap can land before the click handler exists.
    await page.goto("/", { waitUntil: "networkidle" });
    const menuTab = page.getByRole("navigation", { name: "Quick navigation" }).getByRole("button", { name: "Menu" });
    await menuTab.click();
    await expect(page.locator("#mobile-nav")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator("#mobile-nav")).toBeHidden();
    await expect(menuTab).toBeFocused();
    await menuTab.click();
    await page.mouse.click(195, 820); // tap outside the panel
    await expect(page.locator("#mobile-nav")).toBeHidden();
  });

  test("never covers the footer and steps aside while typing", async ({ page }) => {
    await page.goto("/dev/register-preview");
    const bar = page.locator(".mobile-tabbar");
    await expect(bar).toBeVisible();
    await page.locator("#fullName").focus();
    await expect(bar).toBeHidden();
    await page.locator("#fullName").blur();
    await expect(bar).toBeVisible();

    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    const barTop = (await bar.boundingBox())!.y;
    const rights = page.locator("footer").getByText(/All rights reserved/);
    const footerBottom = await rights.evaluate((el) => el.getBoundingClientRect().bottom);
    expect(footerBottom).toBeLessThanOrEqual(barTop);
  });

  test("works in Arabic (RTL) with no sideways scrolling", async ({ page, context }) => {
    await context.addCookies([{ name: "bousla_locale", value: "ar", url: "http://localhost:3100" }]);
    await page.goto("/");
    const bar = page.getByRole("navigation", { name: "تنقل سريع" });
    await expect(bar.getByRole("link", { name: "احجز تذكرتك" })).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });
});

// The space Safari leaves on an iPhone 14, with its own bars showing.
for (const locale of ["en", "ar"]) {
  test(`the phone hero shows a big title and the booking button without scrolling (${locale})`, async ({ page, context }) => {
    await context.addCookies([{ name: "bousla_locale", value: locale, domain: "localhost", path: "/" }]);
    await page.setViewportSize({ width: 390, height: 664 });
    await page.goto("/");
    await expect(page.locator("html")).toHaveAttribute("lang", locale);
    const title = page.locator("#hero-title");
    await expect(title).toBeVisible();
    const { size, height } = await title.evaluate((el) => ({ size: parseFloat(getComputedStyle(el).fontSize), height: el.getBoundingClientRect().height }));
    expect(size).toBeGreaterThanOrEqual(40);
    expect(height).toBeLessThan(size * 2.5); // two lines, one per phrase
    // Room under the button for the second button and the seat numbers. Polled: it fades up into place.
    const button = page.locator("section[aria-labelledby=hero-title] a").first();
    const bar = (await page.locator(".mobile-tabbar").boundingBox())!;
    await expect.poll(async () => { const b = (await button.boundingBox())!; return bar.y - b.y - b.height; }).toBeGreaterThan(180);
  });
}
