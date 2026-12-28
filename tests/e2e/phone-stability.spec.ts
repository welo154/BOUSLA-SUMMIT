import { devices, expect, test, type Browser, type Page } from "@playwright/test";

/*
 * Guards against the iPhone crash ("A problem repeatedly occurred"): the home
 * page kept ~20 decorations animating forever, nearly all off screen, which
 * kept the phone's CPU and graphics busy until iOS closed the page.
 *
 * If a test here fails, a change brought endless or scroll-driven motion back.
 * Use the `motion-desk:` variant for decoration (see globals.css).
 */

const PUBLIC_PAGES = ["/", "/register", "/sign-in"];

async function openOn(browser: Browser, device: "iPhone 14" | "iPad Mini", path: string, locale = "en") {
  const { viewport, userAgent, deviceScaleFactor, isMobile, hasTouch } = devices[device];
  const context = await browser.newContext({ viewport, userAgent, deviceScaleFactor, isMobile, hasTouch });
  await context.addCookies([{ name: "bousla_locale", value: locale, domain: "localhost", path: "/" }]);
  const page = await context.newPage();
  await page.goto(path, { waitUntil: "load" });
  await expect(page.locator("main h1")).toBeVisible(); // the page itself, not its loading screen
  // Hydrated: the scroll progress bar has been given its first value.
  await expect.poll(() => page.locator(".scroll-progress").first().evaluate((el) => getComputedStyle(el).getPropertyValue("--sp"))).not.toBe("");
  return { page, context };
}

/** Endless animations now running, as "name on class", optionally only those outside the screen. */
const endless = (page: Page, offscreenOnly = false) =>
  page.evaluate((offscreen) => {
    return document
      .getAnimations()
      .filter((a) => a.playState === "running" && a.effect?.getTiming().iterations === Infinity)
      .map((a) => ({ name: (a as CSSAnimation).animationName, el: (a.effect as KeyframeEffect).target as Element }))
      .filter(({ el }) => {
        // Judge by section: the marquee's own items are wider than the screen by design.
        const r = (el.closest("main > *") ?? el).getBoundingClientRect();
        return !offscreen || r.bottom < -200 || r.top > window.innerHeight + 200;
      })
      .map(({ name, el }) => `${name} on ${el.getAttribute("class")}`);
  }, offscreenOnly);

test.describe("pages stay light on phones and tablets", () => {
  for (const device of ["iPhone 14", "iPad Mini"] as const) {
    for (const path of PUBLIC_PAGES) {
      test(`${path} has no endless animation on ${device}`, async ({ browser }) => {
        const { page, context } = await openOn(browser, device, path);
        expect(await endless(page)).toEqual([]);
        await context.close();
      });
    }
  }

  for (const locale of ["en", "ar"]) {
    test(`home page sections are never blank while scrolling (${locale})`, async ({ browser }) => {
      const { page, context } = await openOn(browser, "iPhone 14", "/", locale);
      await expect(page.locator("html")).toHaveAttribute("lang", locale);
      const hidden = await page.evaluate(() =>
        [...document.querySelectorAll("[data-reveal]")].filter((el) => getComputedStyle(el).opacity !== "1").map((el) => el.className),
      );
      expect(await page.locator("[data-reveal]").count()).toBeGreaterThan(20);
      expect(hidden).toEqual([]);
      await context.close();
    });
  }

  test("scrolling does not restyle the whole page or keep extra graphics layers", async ({ browser }) => {
    const { page, context } = await openOn(browser, "iPhone 14", "/");
    await page.evaluate(() => window.scrollTo({ top: 4000, behavior: "instant" }));
    await expect
      .poll(() => page.locator(".scroll-progress").evaluate((el) => Number(getComputedStyle(el).getPropertyValue("--sp"))))
      .toBeGreaterThan(0.1);
    // A variable on <html> is inherited by every element, so changing it per frame restyles them all.
    expect(await page.evaluate(() => document.documentElement.getAttribute("style") ?? "")).not.toContain("--s");
    const layers = await page.evaluate(
      () => [...document.querySelectorAll("main *")].filter((el) => getComputedStyle(el).willChange !== "auto").length,
    );
    expect(layers).toBe(0);
    await context.close();
  });
});

test("on computers, decorations pause while they are off screen", async ({ page }) => {
  await page.goto("/", { waitUntil: "load" });
  await expect(page.locator("main h1")).toBeVisible();
  await expect.poll(() => endless(page)).not.toEqual([]); // the lively version is still there
  await expect.poll(() => endless(page, true)).toEqual([]);
  await page.evaluate(() => window.scrollTo({ top: document.body.scrollHeight, behavior: "instant" }));
  await expect.poll(() => endless(page, true)).toEqual([]);
});
