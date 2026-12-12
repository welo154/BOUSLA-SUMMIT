import { expect, test } from "@playwright/test";

/*
 * Live bus tracking UIs through the development previews (sample data, no
 * backend). Authorization of the real page, API and database functions is
 * covered by access.spec.ts and tests/db/bus-tracking.test.ts.
 */

test.describe("bus moderator page", () => {
  test.use({ permissions: ["geolocation"], geolocation: { latitude: 30.0561, longitude: 31.3301, accuracy: 12 } });

  test("shares the location and marks checkpoints", async ({ page }) => {
    await page.goto("/dev/bus-preview");
    const mod = page.getByTestId("bus-moderator");
    await expect(mod.getByRole("heading", { name: "Bus 1" })).toBeVisible();
    await mod.getByTestId("start-sharing").click();
    await expect(mod.getByText("Sharing live")).toBeVisible();
    await expect(mod.getByTestId("share-status")).toContainText("Last sent");
    await expect(mod.getByText("Keep this page open")).toBeVisible();
    expect(await page.evaluate(() => (window as unknown as { __busPings?: number }).__busPings ?? 0)).toBeGreaterThan(0);

    // Heliopolis is already reached; Nasr City is next.
    await expect(mod.getByTestId("mark-next")).toHaveText(/at Nasr City/);
    await mod.getByTestId("mark-next").click();
    await expect(mod.getByTestId("mark-next")).toHaveText(/at First Settlement/);
    await expect(mod.getByText("2/3 checkpoints")).toBeVisible();

    await mod.getByRole("button", { name: "Arrived at the venue" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Arrived at the venue" }).click();
    await expect(mod.getByText("Trip finished")).toBeVisible();
    await expect(mod.getByTestId("share-card")).toHaveCount(0);
  });

  test("sets up the background tracker app with a link, QR code and manual values", async ({ page }) => {
    await page.goto("/dev/bus-preview");
    const setup = page.getByTestId("tracker-setup");
    await setup.getByTestId("tracker-make-link").click();
    const open = setup.getByTestId("tracker-open-app");
    const href = await open.getAttribute("href");
    expect(href).toMatch(/^org\.traccar\.client:\/\/config\?/);
    expect(href).toContain("id=busPreviewToken_0123456789abcdef");
    expect(href).toContain(encodeURIComponent("/api/track"));
    await expect(setup.getByRole("img", { name: /QR code/ })).toBeVisible();
    await setup.getByText("Set it up by hand").click();
    await expect(setup.getByTestId("tracker-id")).toHaveText("busPreviewToken_0123456789abcdef");
    await expect(setup.getByTestId("tracker-status")).toContainText("waiting for its first location");
    // The web page becomes the backup.
    await expect(page.getByText("Or share from this page")).toBeVisible();
  });

  test("works in Arabic (RTL)", async ({ page, context }) => {
    await context.addCookies([{ name: "bousla_locale", value: "ar", url: "http://localhost:3100" }]);
    await page.goto("/dev/bus-preview");
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await expect(page.getByTestId("start-sharing")).toHaveText(/ابدأ مشاركة الموقع/);
  });
});

test.describe("admin live bus map", () => {
  test("shows every bus, flags lost signal and expands a bus's checkpoints", async ({ page }) => {
    await page.goto("/dev/buses-preview");
    const board = page.getByTestId("bus-live-board");
    await expect(page.getByTestId("bus-map").locator(".leaflet-container, .leaflet-pane").first()).toBeAttached();
    await expect(board.getByTestId("bus-card")).toHaveCount(3);
    await expect(board.getByRole("status").or(board.getByRole("alert")).filter({ hasText: "Check on these buses" })).toContainText("Bus 2");
    await expect(page.locator(".bus-pin")).toHaveCount(2);
    await expect(page.locator(".bus-pin--stale")).toHaveCount(1);

    const first = board.getByTestId("bus-card").first();
    await expect(first).toContainText("1/3 checkpoints");
    await expect(first).toContainText("Next: Nasr City");
    await expect(first).toContainText("tracker app");
    await first.getByRole("button").first().click();
    await expect(first.getByTestId("bus-timeline").locator("li")).toHaveCount(3);
    await expect(board.getByTestId("bus-card").nth(2)).toContainText("No moderator assigned");
  });
});
