import { devices, expect, test } from "@playwright/test";

const ticket = {
  v: 1,
  holderName: "Mona Ahmed",
  reference: "BSL-7KQ4-M2XD",
  qrSvg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><path d="M0 0h4v4H0z"/></svg>',
  eventTitle: "Bousla Summit",
  dateText: "Friday 5 February 2027",
  venueText: "Seven Pillars International School",
  transportText: null,
  locale: "en",
  savedAt: "2026-12-11T20:00:00.000Z",
};

test.describe("installable app", () => {
  test("serves a manifest the browser can install from", async ({ request }) => {
    const res = await request.get("/manifest.webmanifest");
    expect(res.ok()).toBe(true);
    const m = await res.json();
    expect(m.display).toBe("standalone");
    expect(m.start_url).toBe("/dashboard?source=app");
    const purposes = m.icons.map((i: { purpose?: string }) => i.purpose);
    expect(purposes).toContain("maskable");
    for (const icon of m.icons) expect((await request.get(icon.src)).ok()).toBe(true);
  });

  test("serves the service worker uncached", async ({ request }) => {
    const res = await request.get("/sw.js");
    expect(res.ok()).toBe(true);
    expect(res.headers()["cache-control"]).toContain("no-cache");
  });

  test("offline page shows the ticket saved on this device", async ({ page }) => {
    await page.goto("/offline");
    await expect(page.getByTestId("offline-banner")).toContainText("This page needs a connection");
    await page.evaluate((v) => localStorage.setItem("bousla:offline-ticket", v), JSON.stringify(ticket));
    await page.reload();
    await expect(page.getByTestId("offline-ticket")).toContainText("BSL-7KQ4-M2XD");
    await expect(page.getByTestId("ticket-qr").locator("svg")).toBeVisible();
  });

  test("sign-out removes the saved ticket", async ({ page }) => {
    await page.goto("/offline");
    await page.evaluate((v) => localStorage.setItem("bousla:offline-ticket", v), JSON.stringify(ticket));
    await page.goto("/?signed_out=1");
    await expect.poll(() => page.evaluate(() => localStorage.getItem("bousla:offline-ticket"))).toBeNull();
  });

  test("Chrome/Android: card opens the browser's install dialog", async ({ page }) => {
    await page.addInitScript(() => {
      (window as unknown as { __prompted: number }).__prompted = 0;
      window.addEventListener("load", () => {
        const e = new Event("beforeinstallprompt") as Event & { prompt: () => Promise<void>; userChoice: Promise<unknown> };
        e.prompt = async () => {
          (window as unknown as { __prompted: number }).__prompted++;
        };
        e.userChoice = Promise.resolve({ outcome: "accepted" });
        window.dispatchEvent(e);
      });
    });
    await page.goto("/dev/ticket-preview");
    const card = page.getByTestId("install-app-card");
    await expect(card).toBeVisible();
    await card.getByRole("button", { name: "Install the app" }).click();
    await expect.poll(() => page.evaluate(() => (window as unknown as { __prompted: number }).__prompted)).toBe(1);
    await expect(card).toBeHidden(); // accepted: nothing left to offer
  });

  test("no install offer where the browser can't install", async ({ page }) => {
    await page.goto("/dev/ticket-preview");
    await expect(page.getByTestId("ticket-qr")).toBeVisible();
    await expect(page.getByTestId("install-app-card")).toHaveCount(0);
  });
});

test.describe("installable app on iPhone", () => {
  const { userAgent, viewport, deviceScaleFactor, isMobile, hasTouch } = devices["iPhone 15"];
  test.use({ userAgent, viewport, deviceScaleFactor, isMobile, hasTouch });

  test("shows Add to Home Screen steps in Arabic, and Hide remembers", async ({ page, context }) => {
    await context.addCookies([{ name: "bousla_locale", value: "ar", url: "http://localhost:3100" }]);
    await page.goto("/dev/ticket-preview");
    const card = page.getByTestId("install-app-card");
    await card.getByRole("button", { name: "طريقة التثبيت" }).click();
    const dialog = page.getByTestId("ios-install-dialog");
    await expect(dialog).toContainText("إضافة إلى الشاشة الرئيسية");
    await dialog.getByRole("button", { name: "تمام" }).click();
    await expect(dialog).toBeHidden();
    await card.getByRole("button", { name: "إخفاء" }).click();
    await expect(card).toBeHidden();
    await page.reload();
    await expect(page.getByTestId("ticket-qr")).toBeVisible();
    await expect(page.getByTestId("install-app-card")).toHaveCount(0);
  });

  test("mobile menu offers Install app", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("button", { name: /open menu/i }).click();
    await page.getByTestId("install-app-button").click();
    await expect(page.getByTestId("ios-install-dialog")).toContainText("Add to Home Screen");
  });
});
