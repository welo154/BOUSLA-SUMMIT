import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";

test.describe("student ticket (dev preview fixture)", () => {
  test("shows QR, holder name and reference", async ({ page }) => {
    await page.goto("/dev/ticket-preview");
    await expect(page.getByTestId("ticket-qr").locator("svg")).toBeVisible();
    await expect(page.getByTestId("ticket-reference")).toHaveText("BSL-7KQ4-M2XD");
    await expect(page.getByRole("article")).toContainText("Mona Ahmed");
    const box = await page.getByTestId("ticket-qr").boundingBox();
    expect(box!.width).toBeGreaterThanOrEqual(240); // large enough to scan
  });

  test("downloads a PNG of the ticket", async ({ page }) => {
    await page.goto("/dev/ticket-preview");
    const [download] = await Promise.all([page.waitForEvent("download"), page.getByTestId("download-png").click()]);
    expect(download.suggestedFilename()).toBe("bousla-ticket-BSL-7KQ4-M2XD.png");
    const buf = readFileSync((await download.path())!);
    expect(buf.subarray(1, 4).toString()).toBe("PNG");
    expect(buf.readUInt32BE(16)).toBe(1080);
    expect(buf.readUInt32BE(20)).toBe(1620);
  });

  test("renders an Arabic name in the PNG without errors", async ({ page, context }) => {
    await context.addCookies([{ name: "bousla_locale", value: "ar", url: "http://localhost:3100" }]);
    await page.goto("/dev/ticket-preview");
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await expect(page.getByTestId("ticket-reference")).toHaveText("BSL-7KQ4-M2XD");
    const [download] = await Promise.all([page.waitForEvent("download"), page.getByTestId("download-png").click()]);
    expect(readFileSync((await download.path())!).length).toBeGreaterThan(20_000);
  });

  test("print layout shows only the ticket", async ({ page }) => {
    await page.goto("/dev/ticket-preview");
    await page.emulateMedia({ media: "print" });
    await expect(page.getByRole("article")).toBeVisible();
    await expect(page.locator("header").first()).toBeHidden();
    await expect(page.getByTestId("download-png")).toBeHidden();
    await expect(page.locator("footer")).toBeHidden();
    const pdf = await page.pdf({ format: "A5" });
    expect(pdf.subarray(0, 4).toString()).toBe("%PDF");
  });

  test("ticket remains readable at 360px", async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 800 });
    await page.goto("/dev/ticket-preview");
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
    const qr = await page.getByTestId("ticket-qr").boundingBox();
    expect(qr!.width).toBeGreaterThanOrEqual(230);
  });
});
