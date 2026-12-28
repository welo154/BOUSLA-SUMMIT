import { expect, test } from "@playwright/test";

const WIDTHS = [360, 390, 768, 1024, 1440];

test.describe("public website", () => {
  for (const width of WIDTHS) {
    test(`landing has no horizontal overflow at ${width}px (EN + AR)`, async ({ page, context }) => {
      await page.setViewportSize({ width, height: 900 });
      for (const locale of ["en", "ar"]) {
        await context.addCookies([{ name: "bousla_locale", value: locale, url: "http://localhost:3100" }]);
        await page.goto("/");
        await expect(page.locator("h1")).toBeVisible();
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        expect(overflow, `${locale} @ ${width}`).toBeLessThanOrEqual(0);
      }
    });
  }

  test("all main sections and honest event details render", async ({ page }) => {
    await page.goto("/");
    for (const id of ["about", "programme", "workshop", "speakers", "tickets", "venue", "faq"]) await expect(page.locator(`#${id}`)).toBeVisible();
    await expect(page.getByRole("heading", { level: 1 })).toContainText(/find ur path/i);
    // Paid tickets: no "free" promise, and (with no backend) no invented prices.
    await expect(page.locator("#tickets")).toContainText("2 days");
    await expect(page.locator("#tickets")).not.toContainText(/free|0 EGP/i);
    // No venue announced: says so, with no map, directions or old venue anywhere.
    await expect(page.locator("#venue")).toContainText("To be announced");
    await expect(page.getByTestId("venue-map")).toHaveCount(0);
    await expect(page.locator("#venue").getByRole("link", { name: /directions|google maps/i })).toHaveCount(0);
    await expect(page.locator("#programme")).toContainText("To be announced");
    // Confirmed in the portfolio: 12:00 PM – 10:00 PM (Cairo).
    await expect(page.locator("#venue")).toContainText(/12:00 pm – 10:00 pm/i);
  });

  test("workshop day section: date, campus, grades, faculties, prices and a booking link", async ({ page, context }) => {
    await page.goto("/");
    const section = page.getByTestId("workshop-section");
    await expect(section.getByRole("heading", { level: 2 })).toBeVisible();
    // Co-hosted by the university and Bousla: both logos and the campus line.
    const hosts = section.getByTestId("workshop-hosts");
    await expect(hosts.getByRole("img", { name: "University of Hertfordshire" })).toBeVisible();
    await expect(hosts.getByRole("img", { name: /Bousla/ })).toBeVisible();
    await expect(hosts).toContainText("University of Hertfordshire and Bousla, held at the UH campus");
    const facts = section.getByTestId("workshop-facts");
    await expect(facts).toContainText(/30 January 2027/);
    await expect(facts).toContainText("9:30 AM – 3:30 PM");
    await expect(facts).toContainText("UH campus");
    await expect(facts).toContainText("Grades 10–12");
    await expect(section).toContainText("Pick 1 of 7 faculties");
    await expect(section.getByTestId("workshop-faculties").locator("li")).toHaveCount(7);
    await expect(section.getByTestId("workshop-faculties")).toContainText("Computer Science");
    const prices = section.getByTestId("workshop-prices");
    await expect(prices).toContainText("EGP 250");
    await expect(prices).toContainText("EGP 300");
    await expect(section.locator("a[data-register-cta]")).toHaveAttribute("href", "/register?day=workshop");
    // Header links to it.
    await page.setViewportSize({ width: 1440, height: 900 });
    await expect(page.getByRole("navigation", { name: "Main navigation" }).getByRole("link", { name: "Workshop" })).toHaveAttribute("href", "/#workshop");

    await context.addCookies([{ name: "bousla_locale", value: "ar", url: "http://localhost:3100" }]);
    await page.goto("/");
    await expect(section).toContainText("اختر كلية من 7 كليات");
    await expect(section).toContainText("الصفوف من العاشر إلى الثاني عشر");
    await expect(section.locator("a[data-register-cta]")).toContainText("احجز يوم الورش");
  });

  test("every ticket button leads to workshop booking; the summit stays one tap away", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/");
    const ctas = page.locator("main a[data-register-cta]");
    await expect(ctas).toHaveCount(4); // hero, workshop, tickets, closing banner
    for (const cta of await ctas.all()) await expect(cta).toHaveAttribute("href", "/register?day=workshop");
    await expect(page.locator("header").getByRole("link", { name: "Book workshop" }).first()).toHaveAttribute("href", "/register?day=workshop");
    await expect(page.getByRole("link", { name: "Summit tickets", exact: true })).toHaveAttribute("href", "/register?day=summit");
    // The workshop section comes before the summit's own sections.
    const top = (id: string) => page.locator(id).evaluate((el) => el.getBoundingClientRect().top);
    expect(await top("#workshop")).toBeLessThan(await top("#about"));
    // No backend, so no seat numbers are invented.
    await expect(page.getByTestId("workshop-seats")).toHaveCount(0);
  });

  test("language switch sets lang/dir and persists", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator("html")).toHaveAttribute("dir", "ltr");
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.getByRole("button", { name: "Switch to Arabic" }).click();
    await expect(page.locator("html")).toHaveAttribute("lang", "ar");
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await expect(page.getByRole("heading", { level: 1 })).toContainText("اكتشف طريقك");
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await page.getByRole("button", { name: "التبديل إلى الإنجليزية" }).click();
    await expect(page.locator("html")).toHaveAttribute("dir", "ltr");
  });

  test("mobile menu works with touch and keyboard", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/");
    const toggle = page.getByRole("button", { name: "Open menu" });
    await toggle.click();
    await expect(page.locator("#mobile-nav")).toBeVisible();
    await expect(page.getByRole("button", { name: "Close menu" })).toHaveAttribute("aria-expanded", "true");
    await page.keyboard.press("Escape");
    await expect(page.locator("#mobile-nav")).toBeHidden();
    await expect(toggle).toBeFocused();
    await toggle.click();
    await page.locator("#mobile-nav").getByRole("link", { name: "FAQ" }).click();
    await expect(page.locator("#mobile-nav")).toBeHidden();
    await expect(page).toHaveURL(/#faq$/);
  });

  test("FAQ items expand", async ({ page }) => {
    await page.goto("/");
    const first = page.locator("#faq details").first();
    await first.locator("summary").click();
    await expect(first).toHaveAttribute("open", "");
    await expect(first).toContainText("0 EGP");
  });

  test("public share QR points only to the registration page", async ({ page }) => {
    await page.goto("/");
    const qr = page.locator("footer").getByRole("img", { name: /Share registration/ });
    await expect(qr).toHaveAttribute("aria-label", /\/register$/);
    await expect(page.locator("footer")).toContainText("not a ticket");
  });

  test("keyboard users can skip to content", async ({ page }) => {
    await page.goto("/");
    await page.keyboard.press("Tab");
    const skip = page.getByRole("link", { name: "Skip to content" });
    await expect(skip).toBeFocused();
  });

  test("scroll reveals animate in as sections enter the viewport", async ({ page }) => {
    await page.goto("/");
    const card = page.locator("#about li").first();
    await expect(card).not.toHaveClass(/is-in/);
    await card.scrollIntoViewIfNeeded();
    await expect(card).toHaveClass(/is-in/);
    await expect.poll(() => card.evaluate((el) => getComputedStyle(el).opacity)).toBe("1");
  });

  test("reduced motion shows everything immediately", async ({ browser }) => {
    const context = await browser.newContext({ reducedMotion: "reduce" });
    const page = await context.newPage();
    await page.goto("/");
    const hidden = await page.evaluate(
      () => [...document.querySelectorAll("[data-reveal]")].filter((el) => getComputedStyle(el).opacity !== "1").length,
    );
    expect(hidden).toBe(0);
    await context.close();
  });

  test("content is visible without JavaScript", async ({ browser }) => {
    const context = await browser.newContext({ javaScriptEnabled: false });
    const page = await context.newPage();
    await page.goto("/");
    const opacity = await page.locator("#about h2").evaluate((el) => getComputedStyle(el).opacity);
    expect(opacity).toBe("1");
    await context.close();
  });
});
