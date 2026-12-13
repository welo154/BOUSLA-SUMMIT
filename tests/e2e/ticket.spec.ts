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

test.describe("two-day ticket and payment (dev preview fixture)", () => {
  test("one QR lists both days with the faculty and bus of each", async ({ page }) => {
    await page.goto("/dev/ticket-preview?variant=two-days");
    await expect(page.getByTestId("ticket-qr").locator("svg")).toBeVisible();
    const days = page.getByTestId("ticket-days");
    await expect(days.locator("li")).toHaveCount(2);
    await expect(days.locator("li").first()).toContainText("Workshop day");
    await expect(days.locator("li").first()).toContainText("Faculty: Engineering");
    await expect(days.locator("li").first()).toContainText("Maadi");
    await expect(days.locator("li").nth(1)).toContainText("Own transport");
  });

  test("an unpaid booking shows the amount, InstaPay details and no QR", async ({ page }) => {
    await page.goto("/dev/ticket-preview?variant=pending");
    await expect(page.getByTestId("ticket-qr")).toHaveCount(0);
    await expect(page.getByRole("article")).toContainText("Waiting for payment");
    await expect(page.getByText("EGP 350").first()).toBeVisible();
    await expect(page.getByText("bousla@instapay")).toBeVisible();
    const pay = page.getByTestId("instapay-link").getByRole("link", { name: "Pay EGP 350 with InstaPay" });
    await expect(pay).toHaveAttribute("href", "https://ipn.eg/S/bousla.tajan/instapay/65XG5c");
    await expect(pay).toHaveAttribute("target", "_blank");
    await expect(page.getByRole("img", { name: /scan with your phone camera/i })).toBeVisible();
    await expect(page.getByText(/left to pay/)).toBeVisible();
    await expect(page.getByRole("button", { name: /choose screenshot/i })).toBeVisible();
  });

  test("payment panel fits an Arabic phone screen", async ({ page, context }) => {
    await context.addCookies([{ name: "bousla_locale", value: "ar", url: "http://localhost:3100" }]);
    await page.setViewportSize({ width: 360, height: 800 });
    await page.goto("/dev/ticket-preview?variant=pending");
    await expect(page.getByText("350 جنيه").first()).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });
});
